import { useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import Avatar from "../components/Avatar";
import Icon from "../components/Icon";
import { PayQrDialog } from "../components/BankQr";
import { formatVND } from "../utils/format";
import { callName } from "../utils/callName";
import { getDashboardSummary } from "../services/dashboardApi";
import { createPayment } from "../services/billApi";
import "../styles/overview.css";

// Trang Tổng quan: mở ra là biết ngay việc cần làm (đóng tiền, lịch trực) và tình hình quỹ.

const monthLabel = new Intl.DateTimeFormat("vi-VN", { month: "long" }).format(new Date());
const WEEK = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const CATEGORY_COLORS = {
  "Tiền nhà": "#e3b51e",
  "Ăn uống": "#8f9f73",
  "Đồ dùng chung": "#77a9b5",
  "Sửa chữa": "#c0796b",
  Khác: "#9a9a92",
};
const EXTRA_COLORS = ["#d08c5b", "#6f8fc9", "#b58bab", "#7fb38f", "#c9a86f"];
const PARTS = [
  { key: "rentHeld", label: "Tiền nhà đang giữ", color: "#e3b51e" },
  { key: "memberOwed", label: "Giữ hộ thành viên", color: "#5fa8d3" },
  { key: "balance", label: "Quỹ sinh hoạt", color: "#5fb58a" },
];
const STATE = {
  paid: { icon: "✓", label: "Đã đóng đủ" },
  pending: { icon: "⏳", label: "Chờ thủ quỹ xác nhận" },
  due: { icon: "✗", label: "Chưa đóng đủ" },
  none: { icon: "–", label: "Không phải đóng" },
};

const todayVN = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
const addDays = (s, n) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const ago = (v) => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(v)) / 60000));
  if (mins < 1) return "vừa xong";
  if (mins < 60) return `${mins} phút trước`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h} giờ trước`;
  return `${Math.round(h / 24)} ngày trước`;
};
const signedVND = (n) => (n < 0 ? `−${formatVND(-n)}` : formatVND(n));

function initials(name = "") {
  return name.trim().split(/\s+/).slice(-2).map((p) => p[0]).join("").toUpperCase();
}

function DutyTime({ time }) {
  if (time?.type === "range" || (time?.from && time?.to)) return <span className="db-time">{time.from} – {time.to}</span>;
  return <span className="db-time any">Trong ngày</span>;
}

// Vòng tròn chi tiêu theo danh mục ("Khác" luôn ở cuối)
function SpendDonut({ rows, total }) {
  const list = [...rows]
    .filter((r) => r.amount > 0)
    .sort((a, b) => (a.category === "Khác") - (b.category === "Khác") || b.amount - a.amount)
    .map((r, i) => ({ ...r, color: CATEGORY_COLORS[r.category] || EXTRA_COLORS[i % EXTRA_COLORS.length] }));
  // Mỗi danh mục một cung: từ tổng % các danh mục trước tới tổng % kể cả nó
  const pct = (r) => (total ? (r.amount / total) * 100 : 0);
  const stops = list.map((r, i) => {
    const from = list.slice(0, i).reduce((s, x) => s + pct(x), 0);
    return `${r.color} ${from}% ${from + pct(r)}%`;
  });
  const top = list.slice(0, 3);
  return (
    <div className="ov-donut-wrap">
      <div className="ov-donut" style={{ background: list.length ? `conic-gradient(${stops.join(", ")})` : undefined }} role="img" aria-label={list.map((r) => `${r.category} ${formatVND(r.amount)}`).join(", ") || "Chưa có khoản chi"}>
        <span>{list.length}<small>danh mục</small></span>
      </div>
      <ul className="ov-donut-legend">
        {top.length === 0 && <li className="ov-muted">Chưa có khoản chi nào</li>}
        {top.map((r) => (
          <li key={r.category}>
            <i style={{ background: r.color }} />
            <span>{r.category}</span>
            <b>{total ? Math.round((r.amount / total) * 100) : 0}%</b>
          </li>
        ))}
        {list.length > 3 && <li className="ov-muted">+{list.length - 3} danh mục khác</li>}
      </ul>
    </div>
  );
}

export default function Dashboard() {
  const { me, room, isTreasurer } = useOutletContext();
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [payOpen, setPayOpen] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    getDashboardSummary()
      .then((data) => {
        if (!active) return;
        setSummary(data);
        setError("");
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [attempt]);

  const today = todayVN();
  const fundBalance = summary?.fundBalance ?? room.fundBalance;
  const firstName = callName(me?.fullName);
  const collected = summary?.collected;
  const spent = summary?.spent;
  const bd = summary?.breakdown;
  const bill = summary?.bill;
  const my = bill?.my;
  const duties = Array.isArray(summary?.duties) ? summary.duties : null;
  const activity = summary?.activity || [];
  const progress = collected?.target ? Math.min(100, Math.round((collected.amount / collected.target) * 100)) : 0;
  const change = spent?.previous ? Math.round(((spent.amount - spent.previous) / spent.previous) * 100) : null;
  const positive = PARTS.map((p) => Math.max(0, bd?.[p.key] ?? 0));
  const positiveTotal = positive.reduce((s, v) => s + v, 0);
  const livingLow = bd && (bd.balance < 0 || bd.low);
  const owing = (bill?.members || []).filter((m) => !m.isMe && (m.state === "due" || m.state === "pending"));
  const weekDays = summary?.myWeek ? Array.from({ length: 7 }, (_, i) => addDays(summary.myWeek.monday, i)) : [];
  const payNote = `UNITAS ${summary?.inviteCode || room.inviteCode || ""} ${bill?.period || ""} ${me?.username || ""} ${my?.remaining || 0}`.replace(/\s+/g, " ").trim();

  const markPaid = async () => {
    setPayBusy(true);
    try {
      await createPayment(bill.period, { amount: my.remaining, source: "ACCOUNT" });
      setPayOpen(false);
      setNotice(isTreasurer ? "Đã ghi nhận bạn đóng tiền vào quỹ." : "Đã báo đóng tiền. Tiền vào quỹ khi thủ quỹ xác nhận.");
      setAttempt((n) => n + 1);
    } catch (err) {
      setNotice(err.message);
    } finally {
      setPayBusy(false);
    }
  };

  return (
    <div className="ov-page">
      <section className="db-welcome ov-welcome">
        <div>
          <p className="db-eyebrow">Tổng quan phòng</p>
          <h2 className="db-welcome-title">Xin chào, {firstName}</h2>
          <p className="db-hello">Tình hình hiện tại của <strong>{room.roomName}</strong>.</p>
        </div>
      </section>

      {/* ---------- 7. Nút nhanh ---------- */}
      <nav className={`ov-quick${isTreasurer ? "" : " is-three"}`} aria-label="Thao tác nhanh">
        {my?.remaining > 0 ? (
          <button type="button" className="ov-quick-btn is-primary" onClick={() => setPayOpen(true)}>
            <QuickText icon="wallet" title="Đóng tiền" hint={`Còn ${formatVND(my.remaining)}`} />
          </button>
        ) : (
          <Link to="/thanh-toan" className="ov-quick-btn is-gold">
            <QuickText icon="wallet" title="Thanh toán" hint="Tháng này của bạn" />
          </Link>
        )}
        <Link to="/giao-dich?them=1" className="ov-quick-btn is-green">
          {isTreasurer ? (
            <QuickText icon="receipt" title="Thêm khoản chi" hint="Chi từ quỹ chung" />
          ) : (
            <QuickText icon="receipt" title="Ghi trả trước" hint="Quỹ trả lại sau" />
          )}
        </Link>
        <Link to="/viec-phong" className="ov-quick-btn is-blue">
          <QuickText icon="calendar" title="Lịch trực" hint="Việc vệ sinh" />
        </Link>
        {isTreasurer && (
          <Link to="/thanh-toan" className="ov-quick-btn is-violet">
            <QuickText icon="users" title="Gọi góp" hint="Góp sinh hoạt" />
          </Link>
        )}
      </nav>

      {/* ---------- Phòng mới: các bước cần làm (thủ quỹ, tự ẩn khi xong hết) ---------- */}
      {summary?.setup && Object.values(summary.setup).some((v) => !v) && (
        <section className="db-card ov-setup">
          <h2 className="db-section-title">
            Bắt đầu với phòng mới
            <span className="ov-setup-count">{Object.values(summary.setup).filter(Boolean).length}/4</span>
          </h2>
          <ol>
            {[
              { key: "bank", to: "/quy-chung", title: "Thêm tài khoản nhận tiền", hint: "Để mọi người quét mã QR chuyển tiền vào quỹ" },
              { key: "members", to: "/thanh-vien", title: "Mời bạn cùng phòng", hint: `Gửi mã mời ${summary.inviteCode || ""} cho mọi người` },
              { key: "rent", to: "/thanh-toan", title: "Đặt khoản tiền nhà", hint: "Quét phiếu thu của chủ nhà hoặc nhập tay" },
              { key: "duties", to: "/viec-phong", title: "Xếp lịch trực vệ sinh", hint: "Xếp xoay vòng đổ rác, rửa chén…" },
            ].map((s) => (
              <li key={s.key} className={summary.setup[s.key] ? "is-done" : ""}>
                <Link to={s.to}>
                  <span className="ov-setup-check" aria-hidden="true">{summary.setup[s.key] ? "✓" : ""}</span>
                  <span className="ov-setup-text"><b>{s.title}</b><small>{s.hint}</small></span>
                  {!summary.setup[s.key] && <span className="ov-setup-go" aria-hidden="true">›</span>}
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}

      {notice && <div className="db-inline-alert" role="status">{notice}</div>}
      {error && (
        <div className="db-inline-alert" role="status">
          Chưa tải được bản tổng hợp mới nhất. {error}{" "}
          <button type="button" onClick={() => setAttempt((v) => v + 1)}>Thử lại</button>
        </div>
      )}

      {/* ---------- Việc cần làm: tiền của bạn + lịch trực ---------- */}
      <section className="db-grid2 ov-todo">
        {/* 4. Khoản của bạn */}
        <article className="db-card ov-mine">
          <h2 className="db-section-title">
            Tiền nhà {monthLabel} của bạn
            <Link className="db-link" to="/thanh-toan">Xem chi tiết</Link>
          </h2>
          {!bill ? (
            <div className="db-empty">Đang tải…</div>
          ) : my?.remaining > 0 ? (
            <div className="ov-mine-due">
              <div>
                <span className="ov-muted">{bill.closed ? `Còn phải đóng · hạn ${dm(bill.dueDate)}` : "Góp quỹ sinh hoạt"}</span>
                <strong className={bill.closed && bill.daysLeft < 0 ? "is-late" : ""}>{formatVND(my.remaining)}</strong>
                <small className="ov-muted">
                  {bill.closed && bill.daysLeft !== null
                    ? bill.daysLeft < 0 ? `Quá hạn ${-bill.daysLeft} ngày` : bill.daysLeft === 0 ? "Hạn là hôm nay" : `Còn ${bill.daysLeft} ngày`
                    : "Tiền nhà chưa chốt"}
                  {my.pending > 0 && ` · ${formatVND(my.pending)} chờ xác nhận`}
                </small>
              </div>
              <button type="button" className="db-btn" onClick={() => setPayOpen(true)}>Đóng tiền</button>
            </div>
          ) : my?.pending > 0 ? (
            <div className="ov-mine-ok is-wait"><b>⏳ Chờ thủ quỹ xác nhận</b><span>{formatVND(my.pending)} bạn báo đã đóng</span></div>
          ) : (
            <div className="ov-mine-ok">
              <b>✓ Tháng này bạn đã đóng đủ</b>
              <span>
                {my?.paid ? `Đã đóng ${formatVND(my.paid)}` : bill.closed ? "Không phải đóng thêm" : "Thủ quỹ chưa chốt tiền nhà"}
                {my?.creditNext > 0 && ` · ${formatVND(my.creditNext)} trừ vào tháng sau`}
              </span>
            </div>
          )}
          {my && (my.mustPay > 0 || my.paid > 0) && <MyBreakdown my={my} closed={bill.closed} />}
          {bill?.latestTopup && (
            <p className="ov-topup">
              Đợt góp gần nhất: <b>{bill.latestTopup.name}</b> · {formatVND(bill.latestTopup.unitAmount)}/người
            </p>
          )}
          {isTreasurer && owing.length > 0 && (
            <div className="ov-owing">
              <span className="ov-muted">Còn chờ tiền của</span>
              {owing.map((m) => (
                <span key={m.userId} className={`ov-owing-chip is-${m.state}`}>{m.fullName}{m.state === "pending" ? " · chờ xác nhận" : ""}</span>
              ))}
            </div>
          )}
        </article>

        {/* 5. Lịch trực hôm nay + tuần của bạn */}
        <article className="db-card">
          <h2 className="db-section-title">
            Lịch trực hôm nay
            <Link className="db-link" to="/viec-phong">Xem lịch</Link>
          </h2>
          {duties === null ? (
            <div className="db-empty">Đang tải…</div>
          ) : duties.length === 0 ? (
            <div className="db-empty">Hôm nay không có lịch trực.</div>
          ) : (
            duties.map((duty) => (
              <div className={`db-row${duty.status === "DONE" ? " ov-done" : ""}`} key={duty.id || duty._id}>
                <div className="db-av db-sm">{initials(duty.assignee)}</div>
                <div className="db-t">
                  <b>{duty.assignee}{duty.status === "DONE" ? " · ✓ xong" : ""}</b>
                  <small>{duty.title}</small>
                </div>
                <DutyTime time={duty.time} />
              </div>
            ))
          )}
          {weekDays.length > 0 && (
            <div className="ov-week">
              <span className="ov-muted">Tuần này của bạn</span>
              <div className="ov-week-days">
                {weekDays.map((d, i) => {
                  const mine = summary.myWeek.days.filter((x) => x.date === d);
                  const state = !mine.length ? "" : mine.every((x) => x.status === "DONE") ? "is-done" : d < today ? "is-late" : "is-todo";
                  return (
                    <span key={d} className={`ov-week-day ${state}${d === today ? " is-today" : ""}`} title={mine.map((x) => x.title).join(", ") || "Không có việc"}>
                      <small>{WEEK[i]}</small>
                      <b>{Number(d.slice(8))}</b>
                      <i />
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </article>
      </section>

      {/* ---------- 3 chỉ số ---------- */}
      <section className="db-grid3" aria-label="Chỉ số phòng">
        {/* 2. Quỹ + phần chia */}
        <article className={`db-card db-fund${livingLow ? " ov-fund-low" : ""}`}>
          <div className="db-lbl">Quỹ phòng hiện có</div>
          <div className="db-big">{formatVND(fundBalance)}</div>
          {bd && (
            <>
              <div className="ov-split">
                {positiveTotal > 0 ? PARTS.map((p, i) => positive[i] > 0 && <i key={p.key} style={{ width: `${(positive[i] / positiveTotal) * 100}%`, background: p.color }} />) : <i className="is-empty" />}
              </div>
              <ul className="ov-split-legend">
                {PARTS.map((p) => (
                  <li key={p.key} className={p.key === "balance" && livingLow ? (bd.balance < 0 ? "is-bad" : "is-warn") : ""}>
                    <i style={{ background: p.color }} />
                    <span>{p.label}</span>
                    <b>{signedVND(bd[p.key] ?? 0)}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
        </article>

        {/* 3. Đã thu + ai đã đóng */}
        <article className="db-card">
          <div className="db-lbl">Đã thu {monthLabel}</div>
          {collected ? (
            <>
              <div className="db-big">{formatVND(collected.amount)}</div>
              <div className="db-bar"><i style={{ width: `${progress}%` }} /></div>
              <div className="db-meta">Mục tiêu {formatVND(collected.target)} · {collected.paid}/{collected.members} người đã đóng đủ</div>
              <div className="ov-payers">
                {(bill?.members || []).map((m) => (
                  <span key={m.userId} className={`ov-payer is-${m.state}`} title={`${m.fullName}: ${STATE[m.state]?.label}`}>
                    <Avatar user={m} size={30} />
                    <i aria-hidden="true">{STATE[m.state]?.icon}</i>
                    <small>{m.isMe ? "Bạn" : callName(m.fullName, "?")}</small>
                  </span>
                ))}
              </div>
            </>
          ) : (
            <div className="db-unavailable">Thủ quỹ chưa đặt khoản tiền nhà tháng này.</div>
          )}
        </article>

        {/* 1. Đã chi + vòng tròn */}
        <article className="db-card">
          <div className="db-lbl">Đã chi {monthLabel}</div>
          <div className="db-big">{formatVND(spent?.amount || 0)}</div>
          <SpendDonut rows={spent?.byCategory || []} total={spent?.amount || 0} />
          <div className="db-meta">
            {change === null ? (
              "Chưa có số liệu tháng trước để so sánh"
            ) : (
              <span className={change > 0 ? "ov-up" : "ov-down"}>{change > 0 ? "▲" : change < 0 ? "▼" : "="} {Math.abs(change)}% so với tháng trước</span>
            )}
          </div>
        </article>
      </section>

      {/* ---------- 6. Hoạt động gần đây ---------- */}
      {activity.length > 0 && (
        <section className="db-card ov-activity">
          <h2 className="db-section-title">
            Hoạt động gần đây
            <Link className="db-link" to="/giao-dich">Xem giao dịch</Link>
          </h2>
          <ul>
            {activity.map((a) => (
              <li key={`${a.type}-${a.id}`}>
                <Link to={a.link}>
                  <span className={`ov-act-icon is-${a.type.toLowerCase()}`} aria-hidden="true">{a.type === "IN" ? "+" : a.type === "OUT" ? "−" : "✓"}</span>
                  <span className="ov-act-main">
                    <b>{a.who ? `${a.who} · ` : ""}{a.text}</b>
                    <small>{ago(a.at)}</small>
                  </span>
                  {a.amount ? <strong className={`ov-act-amount is-${a.type.toLowerCase()}`}>{a.type === "IN" ? "+" : "−"}{formatVND(a.amount)}</strong> : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {payOpen && my?.remaining > 0 && (
        <PayQrDialog
          title={`Đóng tiền ${monthLabel}`}
          subtitle="Quét mã để chuyển cho thủ quỹ, rồi bấm báo đã đóng"
          bank={bill.treasurerBank}
          amount={my.remaining}
          note={payNote}
          onClose={() => setPayOpen(false)}
        >
          <footer className="pf-foot">
            <button className="pf-btn pf-btn--ghost" type="button" disabled={payBusy} onClick={() => setPayOpen(false)}>Để sau</button>
            <button className="pf-btn" type="button" disabled={payBusy} onClick={markPaid}>
              {payBusy ? "Đang gửi…" : isTreasurer ? "Ghi nhận đã đóng" : "Tôi đã chuyển xong"}
            </button>
          </footer>
        </PayQrDialog>
      )}
    </div>
  );
}

// Nội dung một ô thao tác nhanh: biểu tượng màu, tên và một dòng gợi ý ngắn
function QuickText({ icon, title, hint }) {
  return (
    <>
      <span className="ov-quick-icon" aria-hidden="true"><Icon name={icon} /></span>
      <span className="ov-quick-text">
        <strong>{title}</strong>
        <small>{hint}</small>
      </span>
      <span className="ov-quick-arrow" aria-hidden="true">›</span>
    </>
  );
}

// Thẻ "Tiền nhà của bạn": số phải đóng gồm những gì + mấy lần đóng gần nhất
function MyBreakdown({ my, closed }) {
  const minus = (v) => `−${formatVND(v)}`;
  const lines = [];
  const rentGross = my.rentDue + my.fundCreditShare;
  if (rentGross > 0) lines.push({ label: closed ? "Tiền nhà" : "Tiền nhà (chưa chốt)", value: formatVND(rentGross) });
  if (my.fundCreditShare > 0) lines.push({ label: "Trừ quỹ dư", value: minus(my.fundCreditShare), good: true });
  if (my.topupDue > 0) lines.push({ label: "Góp sinh hoạt", value: formatVND(my.topupDue) });
  if (my.carry > 0) lines.push({ label: "Dư tháng trước", value: minus(my.carry), good: true });
  if (my.carry < 0) lines.push({ label: "Nợ tháng trước", value: formatVND(-my.carry) });

  return (
    <div className="ov-break">
      {lines.length > 0 && (
        <ul className="ov-lines">
          {lines.map((l) => (
            <li key={l.label} className={l.good ? "is-good" : ""}>
              <span>{l.label}</span>
              <b>{l.value}</b>
            </li>
          ))}
          <li className="is-total">
            <span>Phải đóng</span>
            <b>{formatVND(my.mustPay)}</b>
          </li>
        </ul>
      )}

      {my.recent?.length > 0 && (
        <div className="ov-recent">
          <span className="ov-muted">Lần đóng gần đây</span>
          <ul>
            {my.recent.map((p, i) => (
              <li key={`${p.at}-${i}`}>
                <span className="ov-recent-date">{new Date(p.at).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })}</span>
                <b>{formatVND(p.amount)}</b>
                <span className={`ov-recent-tag ${p.status === "CONFIRMED" ? "is-ok" : "is-wait"}`}>
                  {p.status === "CONFIRMED" ? "Đã nhận" : "Chờ xác nhận"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
