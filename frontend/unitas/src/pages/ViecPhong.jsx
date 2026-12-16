import { useCallback, useEffect, useMemo, useState } from "react";
import useLiveRefresh from "../utils/useLiveRefresh";
import { useOutletContext } from "react-router-dom";
import Avatar from "../components/Avatar";
import { listDuties, createDuty, createRotation, setDutyStatus, deleteDuty } from "../services/dutyApi";
import "../styles/viecPhong.css";

// Việc phòng: chỉ gồm lịch trực vệ sinh (thủ quỹ giao việc hoặc xếp xoay vòng, mỗi người tự đánh dấu xong).

const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const WEEK_HEAD = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const same = (a, b) => String(a) === String(b);

const todayVN = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
const toDate = (s) => new Date(`${s}T00:00:00Z`);
const addDays = (s, n) => {
  const d = toDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const mondayOf = (s) => addDays(s, -((toDate(s).getUTCDay() + 6) % 7));
const dayLabel = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const weekday = (s) => WEEKDAYS[toDate(s).getUTCDay()];
const monthTitle = (m) => `Tháng ${Number(m.slice(5))}, ${m.slice(0, 4)}`;
const shiftMonth = (m, n) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
};
const timeText = (t) => (t?.type === "range" ? `${t.from}–${t.to}` : "Cả ngày");

export default function ViecPhong() {
  const { me, room, isTreasurer } = useOutletContext();
  const today = todayVN();

  const [view, setView] = useState("month"); // "month" | "week"
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [weekFrom, setWeekFrom] = useState(() => mondayOf(today));
  const [mine, setMine] = useState(false);
  const [selected, setSelected] = useState(today);
  const [data, setData] = useState({ key: "", cal: null });
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [dialog, setDialog] = useState(null); // "assign" | "rotate" | { type: "delete", item }
  const [reload, setReload] = useState(0);
  const load = useCallback(() => setReload((n) => n + 1), []);

  // Ô lịch: tháng = 6 tuần từ thứ Hai đầu tiên; tuần = 7 ngày
  const days = useMemo(() => {
    if (view === "week") return Array.from({ length: 7 }, (_, i) => addDays(weekFrom, i));
    const start = mondayOf(`${month}-01`);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [view, month, weekFrom]);
  const from = days[0];
  const to = days[days.length - 1];
  // Khóa theo khoảng ngày (không gồm reload): tải lại cùng khoảng thì giữ lịch cũ, không nháy "đang tải"
  const key = `${from}|${to}`;
  const cal = data.key === key ? data.cal : null;

  useEffect(() => {
    let active = true;
    listDuties({ from, to })
      .then((list) => {
        if (!active) return;
        setData({ key, cal: { duties: list } });
        setError("");
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [key, from, to, reload]);
  useLiveRefresh(load, { paused: !!dialog });

  const duties = useMemo(
    () => (cal?.duties || []).filter((d) => !mine || same(d.assigneeId, me._id)),
    [cal, mine, me._id],
  );
  const itemsOn = (date) => ({ duties: duties.filter((d) => d.date === date) });
  // Trạng thái một lượt trực: xong / quá ngày chưa xong / sắp tới
  const stateOf = (d) => (d.status === "DONE" ? "done" : d.date < today ? "late" : "todo");

  // ----- Số liệu tổng quan -----
  const todayItems = itemsOn(today);
  const todayDone = todayItems.duties.filter((d) => d.status === "DONE").length;
  const myOpen = (cal?.duties || []).filter((d) => same(d.assigneeId, me._id) && d.status === "TODO" && d.date >= today);
  const myNext = myOpen[0];
  const myLate = (cal?.duties || []).filter((d) => same(d.assigneeId, me._id) && d.status === "TODO" && d.date < today).length;
  const inMonth = (cal?.duties || []).filter((d) => (view === "month" ? d.date.startsWith(month) : true) && d.date <= today);
  const rate = inMonth.length ? Math.round((inMonth.filter((d) => d.status === "DONE").length / inMonth.length) * 100) : null;
  // Cả phòng: các lượt đã qua ngày mà chưa đánh dấu xong
  const roomLate = (cal?.duties || []).filter((d) => d.status === "TODO" && d.date < today);

  // Phân công: mỗi người bao nhiêu lượt, xong bao nhiêu (trong khoảng đang xem)
  const fairness = useMemo(() => {
    const map = new Map((room?.listMember || []).map((m) => [String(m._id), { member: m, total: 0, done: 0, late: 0 }]));
    for (const d of cal?.duties || []) {
      if (view === "month" && !d.date.startsWith(month)) continue;
      const row = map.get(String(d.assigneeId));
      if (!row) continue;
      row.total += 1;
      if (d.status === "DONE") row.done += 1;
      else if (d.date < today) row.late += 1;
    }
    return [...map.values()];
  }, [cal, room, view, month, today]);
  const maxTurns = Math.max(1, ...fairness.map((f) => f.total));

  // ----- Thao tác -----
  const patchDuty = (updated) =>
    setData((cur) => ({ ...cur, cal: { ...cur.cal, duties: cur.cal.duties.map((d) => (same(d._id, updated._id) ? { ...d, ...updated } : d)) } }));
  const toggle = async (duty) => {
    setBusyId(duty._id);
    setError("");
    try {
      patchDuty(await setDutyStatus(duty._id, duty.status === "DONE" ? "TODO" : "DONE"));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId("");
    }
  };
  const remove = async ({ item }) => {
    setBusyId(item._id);
    try {
      await deleteDuty(item._id);
      setDialog(null);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId("");
    }
  };

  const goToday = () => {
    setMonth(today.slice(0, 7));
    setWeekFrom(mondayOf(today));
    setSelected(today);
  };
  const step = (n) => {
    if (view === "month") setMonth((m) => shiftMonth(m, n));
    else setWeekFrom((w) => addDays(w, 7 * n));
  };
  const isCurrent = view === "month" ? month === today.slice(0, 7) : weekFrom === mondayOf(today);
  const title = view === "month" ? monthTitle(month) : `${dayLabel(from)} – ${dayLabel(to)}`;
  const sel = itemsOn(selected);

  return (
    <div className="vp-page">
      <section className="db-welcome vp-welcome">
        <div>
          <p className="db-hello">
            Hôm nay {weekday(today)} {dayLabel(today)} ·{" "}
            {todayItems.duties.length ? `${todayItems.duties.length} việc, ${todayDone} đã xong` : "không có việc trực nào"}
          </p>
        </div>
        {isTreasurer && (
          <div className="vp-actions">
            <button className="db-btn db-btn--ghost" type="button" onClick={() => setDialog("rotate")}>
              Xếp lịch xoay vòng
            </button>
            <button className="db-btn" type="button" onClick={() => setDialog("assign")}>
              + Giao việc
            </button>
          </div>
        )}
      </section>

      {error && (
        <div className="db-inline-alert" role="alert">
          {error}{" "}
          <button type="button" onClick={load}>Thử lại</button>
        </div>
      )}

      {/* ---------- Tổng quan ---------- */}
      <section className="vp-stats">
        <article className="vp-stat vp-stat--main">
          <span className="vp-stat-label">Hôm nay</span>
          <strong>{todayItems.duties.length ? `${todayDone}/${todayItems.duties.length} việc xong` : "Rảnh"}</strong>
          <span className="vp-stat-sub">
            {todayItems.duties.length
              ? todayItems.duties.map((d) => `${d.title} (${same(d.assigneeId, me._id) ? "bạn" : d.assignee})`).join(" · ")
              : "Không có việc trực nào hôm nay"}
          </span>
        </article>
        <article className="vp-stat">
          <span className="vp-stat-label">Việc của bạn</span>
          <strong>{myOpen.length ? `${myOpen.length} việc sắp tới` : "Không có việc"}</strong>
          <span className={`vp-stat-sub${myLate ? " is-late" : ""}`}>
            {myLate ? `${myLate} việc đã quá ngày chưa đánh dấu xong` : myNext ? `Gần nhất: ${myNext.title} · ${weekday(myNext.date)} ${dayLabel(myNext.date)}` : "Thoải mái nhé"}
          </span>
        </article>
        <article className="vp-stat">
          <span className="vp-stat-label">Hoàn thành {view === "month" ? "tháng này" : "tuần này"}</span>
          <strong>{rate === null ? "—" : `${rate}%`}</strong>
          <div className="vp-meter"><i style={{ width: `${rate ?? 0}%` }} /></div>
        </article>
        <article className="vp-stat">
          <span className="vp-stat-label">Quá ngày chưa xong</span>
          <strong>{roomLate.length ? `${roomLate.length} lượt` : "Không có"}</strong>
          <span className={`vp-stat-sub${roomLate.length ? " is-late" : ""}`}>
            {roomLate.length
              ? [...new Set(roomLate.map((d) => (same(d.assigneeId, me._id) ? "bạn" : d.assignee)))].join(", ")
              : "Cả phòng làm đúng lịch"}
          </span>
        </article>
      </section>

      <div className={`vp-layout${view === "week" ? " is-week" : ""}`}>
        {/* ---------- Lịch ---------- */}
        <section className="db-card vp-cal-card">
          <div className="vp-toolbar">
            <div className="vp-nav">
              <button type="button" className="vp-icon-btn" aria-label={view === "month" ? "Tháng trước" : "Tuần trước"} onClick={() => step(-1)}>‹</button>
              <h3 className="vp-title">{title}</h3>
              <button type="button" className="vp-icon-btn" aria-label={view === "month" ? "Tháng sau" : "Tuần sau"} onClick={() => step(1)}>›</button>
              {!isCurrent && (
                <button type="button" className="db-btn db-btn--ghost db-btn--sm" onClick={goToday}>Hôm nay</button>
              )}
            </div>
            <div className="vp-toolbar-right">
              <div className="vp-tabs" role="tablist" aria-label="Kiểu xem">
                <button type="button" role="tab" aria-selected={view === "month"} className={`vp-tab ${view === "month" ? "is-active" : ""}`} onClick={() => setView("month")}>Tháng</button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "week"}
                  className={`vp-tab ${view === "week" ? "is-active" : ""}`}
                  onClick={() => {
                    setView("week");
                    setWeekFrom(mondayOf(selected));
                  }}
                >
                  Tuần
                </button>
              </div>
              <div className="vp-tabs" role="tablist" aria-label="Lọc việc">
                <button type="button" role="tab" aria-selected={!mine} className={`vp-tab ${!mine ? "is-active" : ""}`} onClick={() => setMine(false)}>Cả phòng</button>
                <button type="button" role="tab" aria-selected={mine} className={`vp-tab ${mine ? "is-active" : ""}`} onClick={() => setMine(true)}>Của tôi</button>
              </div>
            </div>
          </div>

          <div className="vp-legend">
            <span><i className="vp-dot vp-dot--todo-duty" />Chưa làm</span>
            <span><i className="vp-dot vp-dot--done" />Đã xong</span>
            <span><i className="vp-dot vp-dot--late" />Quá ngày chưa xong</span>
          </div>

          {!cal && !error ? (
            <p className="db-empty">Đang tải lịch…</p>
          ) : view === "month" ? (
            <div className="vp-month" role="grid" aria-label={title}>
              {WEEK_HEAD.map((w) => <div key={w} className="vp-month-head" role="columnheader">{w}</div>)}
              {days.map((date) => {
                const it = itemsOn(date);
                const chips = it.duties.map((d) => ({
                  id: d._id,
                  cls: `duty is-${stateOf(d)}${same(d.assigneeId, me._id) ? " is-mine" : ""}`,
                  text: `${d.title} · ${same(d.assigneeId, me._id) ? "bạn" : d.assignee.split(" ").at(-1)}`,
                }));
                const outside = !date.startsWith(month);
                return (
                  <button
                    key={date}
                    type="button"
                    role="gridcell"
                    aria-selected={selected === date}
                    aria-label={`${weekday(date)} ${dayLabel(date)}: ${chips.length} mục`}
                    className={`vp-cell${outside ? " is-outside" : ""}${date === today ? " is-today" : ""}${selected === date ? " is-selected" : ""}${date < today ? " is-past" : ""}`}
                    onClick={() => setSelected(date)}
                  >
                    <span className="vp-cell-num">{Number(date.slice(8))}</span>
                    <span className="vp-cell-chips">
                      {chips.slice(0, 3).map((c) => <span key={c.id} className={`vp-chip vp-chip--${c.cls}`}>{c.text}</span>)}
                      {chips.length > 3 && <span className="vp-chip-more">+{chips.length - 3}</span>}
                    </span>
                    {/* Điện thoại: chỉ hiện chấm màu */}
                    <span className="vp-cell-dots" aria-hidden="true">
                      {it.duties.map((d) => <i key={d._id} className={`vp-dot vp-dot--${stateOf(d) === "todo" ? "todo-duty" : stateOf(d)}`} />)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="vp-week">
              {days.map((date) => {
                const it = itemsOn(date);
                return (
                  <div key={date} className={`vp-week-day${date === today ? " is-today" : ""}${date < today ? " is-past" : ""}${selected === date ? " is-selected" : ""}`}>
                    <button type="button" className="vp-week-head" onClick={() => setSelected(date)}>
                      <span>{weekday(date)}</span>
                      <strong>{Number(date.slice(8))}</strong>
                    </button>
                    {it.duties.map((d) => (
                      <DutyRow
                        key={d._id}
                        duty={d}
                        compact
                        isMine={same(d.assigneeId, me._id)}
                        canToggle={(isTreasurer || same(d.assigneeId, me._id)) && (d.status === "DONE" || d.date <= today)}
                        busy={busyId === d._id}
                        late={stateOf(d) === "late"}
                        onToggle={() => toggle(d)}
                        onDelete={isTreasurer ? () => setDialog({ type: "delete", item: d }) : null}
                      />
                    ))}
                    {!it.duties.length && <p className="vp-week-empty">Trống</p>}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* ---------- Chi tiết ngày đang chọn (chỉ ở lịch tháng: lịch tuần đã hiện đủ từng ngày) ---------- */}
        {view === "month" && (
        <aside className="db-card vp-day-panel" aria-live="polite">
          <header className="vp-day-panel-head">
            <div>
              <span className="vp-stat-label">{selected === today ? "Hôm nay" : weekday(selected)}</span>
              <h3>{dayLabel(selected)}/{selected.slice(0, 4)}</h3>
            </div>
            <div className="vp-day-panel-actions">
              {isTreasurer && <button type="button" className="db-btn db-btn--sm" onClick={() => setDialog("assign")}>+ Giao việc</button>}
            </div>
          </header>

          {!sel.duties.length ? (
            <p className="vp-day-empty">Ngày này chưa có việc nào.{isTreasurer ? " Bấm \"+ Giao việc\" để giao cho ai đó." : ""}</p>
          ) : (
            <div className="vp-day-list">
              <div className="vp-group">
                <h4>Việc vệ sinh</h4>
                {sel.duties.map((d) => (
                  <DutyRow
                    key={d._id}
                    duty={d}
                    isMine={same(d.assigneeId, me._id)}
                    canToggle={(isTreasurer || same(d.assigneeId, me._id)) && (d.status === "DONE" || d.date <= today)}
                    busy={busyId === d._id}
                    late={stateOf(d) === "late"}
                    onToggle={() => toggle(d)}
                    onDelete={isTreasurer ? () => setDialog({ type: "delete", item: d }) : null}
                  />
                ))}
              </div>
            </div>
          )}
        </aside>
        )}
      </div>

      {/* ---------- Phân công từng người ---------- */}
      {fairness.some((f) => f.total > 0) && (
        <section className="db-card vp-fair">
          <header className="vp-fair-head">
            <h3>Phân công {view === "month" ? monthTitle(month).toLowerCase() : "tuần này"}</h3>
            <p>Số lượt trực của từng người, để chia việc cho công bằng.</p>
          </header>
          <ul className="vp-fair-list">
            {fairness.map((f) => (
              <li key={f.member._id}>
                <span className="vp-fair-who">
                  <Avatar user={f.member} size={28} />
                  <strong>{same(f.member._id, me._id) ? `${f.member.fullName} (bạn)` : f.member.fullName}</strong>
                </span>
                <div className="vp-fair-bar" title={`${f.done}/${f.total} lượt đã xong`}>
                  <i className="is-done" style={{ width: `${(f.done / maxTurns) * 100}%` }} />
                  <i className="is-late" style={{ width: `${(f.late / maxTurns) * 100}%` }} />
                  <i className="is-todo" style={{ width: `${((f.total - f.done - f.late) / maxTurns) * 100}%` }} />
                </div>
                <span className="vp-fair-num">
                  <strong>{f.total} lượt</strong>
                  <small>{f.done} xong{f.late ? ` · ${f.late} trễ` : ""}</small>
                </span>
              </li>
            ))}
          </ul>
          <div className="vp-legend">
            <span><i className="vp-dot vp-dot--done" />Đã xong</span>
            <span><i className="vp-dot vp-dot--late" />Quá ngày chưa xong</span>
            <span><i className="vp-dot vp-dot--todo" />Sắp tới</span>
          </div>
        </section>
      )}

      {dialog === "assign" && (
        <AssignDialog members={room.listMember || []} defaultDate={selected} onCancel={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />
      )}
      {dialog === "rotate" && (
        <RotationDialog
          members={room.listMember || []}
          defaultDate={selected >= today ? selected : today}
          onCancel={() => setDialog(null)}
          onDone={(created) => {
            setDialog(null);
            if (created[0]) {
              setMonth(created[0].date.slice(0, 7));
              setWeekFrom(mondayOf(created[0].date));
              setSelected(created[0].date);
            }
            load();
          }}
        />
      )}
      {dialog?.type === "delete" && (
        <Dialog title="Xóa công việc?" onCancel={() => setDialog(null)}>
          <p className="db-dialog-body">
            <strong>{dialog.item.title}</strong> của {dialog.item.assignee} ngày {dayLabel(dialog.item.date)} sẽ bị xóa.
          </p>
          <div className="db-dialog-actions">
            <button className="db-btn db-btn--ghost db-btn--sm" type="button" onClick={() => setDialog(null)}>Hủy</button>
            <button className="db-btn db-btn--danger db-btn--sm" type="button" disabled={busyId === dialog.item._id} onClick={() => remove(dialog)}>Xóa</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

// ---------- Các dòng trong lịch ----------
function DutyRow({ duty, isMine, canToggle, busy, compact, late, onToggle, onDelete }) {
  const done = duty.status === "DONE";
  return (
    <article className={`vp-item vp-item--duty${done ? " is-done" : ""}${late ? " is-late" : ""}${isMine ? " is-mine" : ""}${compact ? " is-compact" : ""}`}>
      <label className="vp-check">
        <input type="checkbox" checked={done} disabled={!canToggle || busy} onChange={onToggle} aria-label={done ? "Đánh dấu chưa xong" : "Đánh dấu đã xong"} />
        <span className="vp-item-title">{duty.title}</span>
      </label>
      <div className="vp-item-meta">
        <Avatar user={{ fullName: duty.assignee, avatar: duty.avatar }} size={compact ? 18 : 22} />
        <span>{isMine ? "Bạn" : duty.assignee}</span>
        <span className="vp-item-time">{late ? "Quá ngày" : timeText(duty.time)}</span>
      </div>
      {!compact && duty.note && <p className="vp-item-note">{duty.note}</p>}
      {onDelete && <button type="button" className="vp-icon-btn vp-icon-btn--sm vp-item-del" aria-label="Xóa công việc" onClick={onDelete}>×</button>}
    </article>
  );
}

// ---------- Hộp thoại ----------
function Dialog({ title, children, onCancel }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="db-overlay" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="db-dialog vp-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <h3 className="db-dialog-title">{title}</h3>
        {children}
      </div>
    </div>
  );
}

// Khung giờ: để trống cả hai = cả ngày
function TimeFields({ value, onChange }) {
  return (
    <div className="vp-field-row">
      <label className="vp-field">
        <span>Từ giờ</span>
        <input type="time" value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} />
      </label>
      <label className="vp-field">
        <span>Đến giờ</span>
        <input type="time" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} />
      </label>
    </div>
  );
}

function useSubmit(action, onDone) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onDone(await action());
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

// Việc vệ sinh hay gặp trong phòng trọ
const DUTY_SUGGESTIONS = ["Đổ rác", "Quét nhà", "Lau nhà", "Rửa chén", "Dọn nhà vệ sinh", "Lau bếp", "Dọn ban công"];

function AssignDialog({ members, defaultDate, onCancel, onDone }) {
  const [form, setForm] = useState({ title: "", assigneeId: members[0]?._id ?? "", date: defaultDate, note: "" });
  const [time, setTime] = useState({ from: "", to: "" });
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const { busy, error, submit } = useSubmit(() => createDuty({ ...form, ...time }), onDone);

  return (
    <Dialog title="Giao việc" onCancel={onCancel}>
      <form className="vp-form" onSubmit={submit}>
        <label className="vp-field">
          <span>Tên công việc</span>
          <input value={form.title} onChange={set("title")} placeholder="VD: Đổ rác" maxLength={100} required autoFocus />
        </label>
        <div className="vp-suggest">
          {DUTY_SUGGESTIONS.map((s) => (
            <button key={s} type="button" className={`vp-suggest-chip${form.title === s ? " is-on" : ""}`} onClick={() => setForm({ ...form, title: s })}>{s}</button>
          ))}
        </div>
        <div className="vp-field-row">
          <label className="vp-field">
            <span>Người làm</span>
            <select value={form.assigneeId} onChange={set("assigneeId")}>
              {members.map((m) => <option key={m._id} value={m._id}>{m.fullName}</option>)}
            </select>
          </label>
          <label className="vp-field">
            <span>Ngày</span>
            <input type="date" value={form.date} onChange={set("date")} required />
          </label>
        </div>
        <TimeFields value={time} onChange={setTime} />
        <label className="vp-field">
          <span>Ghi chú (không bắt buộc)</span>
          <input value={form.note} onChange={set("note")} maxLength={300} />
        </label>
        {error && <p className="vp-form-error">{error}</p>}
        <div className="db-dialog-actions">
          <button className="db-btn db-btn--ghost db-btn--sm" type="button" onClick={onCancel}>Hủy</button>
          <button className="db-btn db-btn--sm" type="submit" disabled={busy}>{busy ? "Đang lưu…" : "Giao việc"}</button>
        </div>
      </form>
    </Dialog>
  );
}

function RotationDialog({ members, defaultDate, onCancel, onDone }) {
  const [form, setForm] = useState({ title: "", startDate: defaultDate, days: 7 });
  const [time, setTime] = useState({ from: "", to: "" });
  const [picked, setPicked] = useState(() => members.map((m) => m._id));
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  // Giữ thứ tự theo danh sách thành viên
  const order = members.filter((m) => picked.includes(m._id));
  const togglePick = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const n = Math.max(0, Math.min(31, Number(form.days) || 0));
  // Xem trước ai trực ngày nào
  const preview = order.length && form.startDate ? Array.from({ length: Math.min(n, 7) }, (_, i) => ({ date: addDays(form.startDate, i), who: order[i % order.length] })) : [];

  const { busy, error, submit } = useSubmit(
    () => createRotation({ ...form, ...time, days: Number(form.days), memberIds: order.map((m) => m._id) }),
    onDone,
  );

  return (
    <Dialog title="Xếp lịch xoay vòng" onCancel={onCancel}>
      <form className="vp-form" onSubmit={submit}>
        <label className="vp-field">
          <span>Tên công việc</span>
          <input value={form.title} onChange={set("title")} placeholder="VD: Rửa chén" maxLength={100} required autoFocus />
        </label>
        <div className="vp-suggest">
          {DUTY_SUGGESTIONS.map((s) => (
            <button key={s} type="button" className={`vp-suggest-chip${form.title === s ? " is-on" : ""}`} onClick={() => setForm({ ...form, title: s })}>{s}</button>
          ))}
        </div>
        <div className="vp-field-row">
          <label className="vp-field">
            <span>Bắt đầu từ</span>
            <input type="date" value={form.startDate} onChange={set("startDate")} required />
          </label>
          <label className="vp-field">
            <span>Số ngày</span>
            <input type="number" min={1} max={31} value={form.days} onChange={set("days")} required />
          </label>
        </div>
        <TimeFields value={time} onChange={setTime} />
        <fieldset className="vp-field vp-pick">
          <span>Người trực (lần lượt theo thứ tự)</span>
          {members.map((m) => (
            <label key={m._id} className="vp-pick-item">
              <input type="checkbox" checked={picked.includes(m._id)} onChange={() => togglePick(m._id)} />
              <Avatar user={m} size={24} />
              {m.fullName}
              {picked.includes(m._id) && <span className="vp-pick-order">{order.findIndex((o) => o._id === m._id) + 1}</span>}
            </label>
          ))}
        </fieldset>
        {preview.length > 0 && (
          <div className="vp-preview">
            {preview.map((p) => (
              <span key={p.date}><b>{weekday(p.date)} {dayLabel(p.date)}</b>{p.who.fullName.split(" ").at(-1)}</span>
            ))}
            {n > 7 && <span className="vp-preview-more">… và {n - 7} ngày nữa</span>}
          </div>
        )}
        {error && <p className="vp-form-error">{error}</p>}
        <div className="db-dialog-actions">
          <button className="db-btn db-btn--ghost db-btn--sm" type="button" onClick={onCancel}>Hủy</button>
          <button className="db-btn db-btn--sm" type="submit" disabled={busy || order.length === 0}>{busy ? "Đang tạo…" : `Tạo ${n} ngày`}</button>
        </div>
      </form>
    </Dialog>
  );
}
