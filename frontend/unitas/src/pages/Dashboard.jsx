import { useEffect, useState } from "react";
import useLiveRefresh from "../utils/useLiveRefresh";
import { Link, useOutletContext } from "react-router-dom";
import Avatar from "../components/Avatar";
import Icon from "../components/Icon";
import { PayQrDialog } from "../components/BankQr";
import { PayParts, usePayChoice } from "../components/finance/PayParts";
import { formatVND } from "../utils/format";
import { autoPayNote } from "../utils/vietqr";
import { getDashboardSummary } from "../services/dashboardApi";
import { createPayment } from "../services/billApi";
import { useAutoPaid } from "../utils/useAutoPaid";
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
  { key: "rentHeld", label: "Tiền nhà", color: "#e3b51e" },
  { key: "memberOwed", label: "Giữ hộ", color: "#5fa8d3" },
  { key: "balance", label: "Sinh hoạt", color: "#5fb58a" },
];
const STATE = {
  paid: { icon: "✓", label: "Đã đóng đủ" },
  pending: { icon: "…", label: "Chờ thủ quỹ xác nhận" },
  due: { icon: "✗", label: "Chưa đóng đủ" },
  none: { icon: "–", label: "Không phải đóng" },
};

const signedVND = (n) => (n < 0 ? `−${formatVND(-n)}` : formatVND(n));
const todayVN = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
const addDays = (s, n) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;

function initials(name = "") {
  return name.trim().split(/\s+/).slice(-2).map((p) => p[0]).join("").toUpperCase();
}

function DutyTime({ time }) {
  if (time?.type === "range" || (time?.from && time?.to)) return <span className="db-time">{time.from} – {time.to}</span>;
  return <span className="db-time any">Trong ngày</span>;
}

// Đã chi vào đâu: một thanh màu + 3 danh mục lớn nhất ("Khác" luôn ở cuối)
function SpendBar({ rows, total }) {
  const list = [...rows]
    .filter((r) => r.amount > 0)
    .sort((a, b) => (a.category === "Khác") - (b.category === "Khác") || b.amount - a.amount)
    .map((r, i) => ({ ...r, color: CATEGORY_COLORS[r.category] || EXTRA_COLORS[i % EXTRA_COLORS.length] }));
  const pct = (r) => (total ? (r.amount / total) * 100 : 0);
  return (
    <>
      <div className="db-bar ov-cash-bar" role="img" aria-label={list.map((r) => `${r.category} ${formatVND(r.amount)}`).join(", ") || "Chưa có khoản chi"}>
        {list.map((r) => <i key={r.category} style={{ width: `${pct(r)}%`, background: r.color }} />)}
      </div>
      <ul className="ov-cash-cats">
        {list.length === 0 && <li>Chưa có khoản chi nào</li>}
        {list.slice(0, 3).map((r) => (
          <li key={r.category}><i style={{ background: r.color }} />{r.category} <b>{Math.round(pct(r))}%</b></li>
        ))}
        {list.length > 3 && <li>+{list.length - 3}</li>}
      </ul>
    </>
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
  // Người khác đóng tiền, thêm khoản chi, xong việc trực: tự cập nhật
  useLiveRefresh(() => setAttempt((n) => n + 1), { paused: payOpen || payBusy });

  const today = todayVN();
  const fundBalance = summary?.fundBalance ?? room.fundBalance;
  const collected = summary?.collected;
  const spent = summary?.spent;
  const bd = summary?.breakdown;
  const bill = summary?.bill;
  const my = bill?.my;
  const duties = Array.isArray(summary?.duties) ? summary.duties : null;
  const progress = collected?.target ? Math.min(100, Math.round((collected.amount / collected.target) * 100)) : 0;
  const change = spent?.previous ? Math.round(((spent.amount - spent.previous) / spent.previous) * 100) : null;
  const livingLow = bd && (bd.balance < 0 || bd.low);
  const owing = (bill?.members || []).filter((m) => !m.isMe && (m.state === "due" || m.state === "pending"));
  const weekDays = summary?.myWeek ? Array.from({ length: 7 }, (_, i) => addDays(summary.myWeek.monday, i)) : [];
  const autoPay = Boolean(bill?.autoPay && !isTreasurer);
  // Còn cả tiền nhà và góp sinh hoạt: chọn đóng khoản nào (mặc định cả hai)
  const choice = usePayChoice(my?.remainingParts, my?.remaining);
  const payNote = bill?.autoPay ? autoPayNote(bill.treasurerBank, bill.payCode, me?.username, choice.tag) : `UNITAS ${summary?.inviteCode || room.inviteCode || ""} ${bill?.period || ""} ${choice.tag} ${me?.username || ""} ${choice.amount}`.replace(/\s+/g, " ").trim();

  const paidDone = (message) => {
    setPayOpen(false);
    setNotice(message);
    setAttempt((n) => n + 1);
  };
  useAutoPaid(autoPay && payOpen && !payBusy, bill?.period, (_, v) => paidDone(`Quỹ đã nhận ${formatVND(v)} của bạn.`));

  // cash: đưa tiền mặt (phòng đã bật tự xác nhận chỉ còn đường báo này)
  const markPaid = async (cash = false) => {
    setPayBusy(true);
    try {
      const payload = { amount: choice.amount, purpose: choice.purpose, ...(cash ? { source: "CASH", note: "Đưa tiền mặt" } : { source: "ACCOUNT" }) };
      const { auto } = await createPayment(bill.period, payload);
      paidDone(auto ? "Tiền này đã được tự ghi nhận rồi." : isTreasurer ? "Đã ghi nhận bạn đóng tiền vào quỹ." : "Đã báo đóng tiền. Tiền vào quỹ khi thủ quỹ xác nhận.");
    } catch (err) {
      setNotice(err.message);
    } finally {
      setPayBusy(false);
    }
  };

  return (
    <div className="ov-page">
      {/* ---------- Quỹ phòng: số quan trọng nhất, đặt đầu trang (lời chào nằm ở thanh trên) ---------- */}
      <div className="ov-top">
        <section className={`db-card db-fund ov-fund${livingLow ? " ov-fund-low" : ""}`} aria-label="Quỹ phòng">
          <div className="ov-fund-head">
            <div className="db-lbl">Quỹ phòng hiện có</div>
            {isTreasurer && bd?.pocketTodo?.count > 0 && (
              <Link className="ov-refund" to="/thanh-toan?mo=tra-truoc" title={`${bd.pocketTodo.count} khoản thành viên trả trước`}>
                Trả lại {formatVND(bd.pocketTodo.amount)} <span aria-hidden="true">›</span>
              </Link>
            )}
          </div>
          <div className="db-big"><Money value={fundBalance} /></div>
          {bd && (
            <div className="ov-split" aria-hidden="true">
              {PARTS.map((p) => bd[p.key] > 0 && <i key={p.key} style={{ flexGrow: bd[p.key], background: p.color }} />)}
            </div>
          )}
          {bd && (
            <ul className="ov-parts">
              {PARTS.map((p) => (
                <li key={p.key} className={p.key === "balance" && bd.balance < 0 ? "is-bad" : ""}>
                  <span><i style={{ background: p.color }} />{p.label}</span>
                  <b>{signedVND(bd[p.key] ?? 0)}</b>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ---------- 7. Nút nhanh ---------- */}
        <nav className={`ov-quick${isTreasurer ? "" : " is-three"}`} aria-label="Thao tác nhanh">
          {my?.remaining > 0 && !my?.pending ? (
            <button type="button" className="ov-quick-btn is-primary" onClick={() => setPayOpen(true)}>
              <QuickText icon="wallet" title="Đóng tiền" hint={`Còn ${formatVND(my.remaining)}`} />
            </button>
          ) : (
            <Link to="/thanh-toan" className="ov-quick-btn is-gold">
              <QuickText icon="wallet" title="Thanh toán" hint="Tháng này của bạn" />
            </Link>
          )}
          {/* Không còn phải đóng: nút "thêm khoản chi" thành nút chính, trang luôn có một điểm nhấn */}
          <Link to="/giao-dich?them=1" className={`ov-quick-btn is-green${my?.remaining > 0 && !my?.pending ? "" : " is-primary"}`}>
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
            <Link to="/thanh-toan" className="ov-quick-btn is-violet is-call">
              <QuickText icon="users" title="Gọi góp" hint="Góp sinh hoạt" />
            </Link>
          )}
        </nav>
      </div>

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
              { key: "members", to: "/cai-dat", title: "Mời bạn cùng phòng", hint: `Gửi mã mời ${summary.inviteCode || ""} cho mọi người` },
              { key: "rent", to: "/thanh-toan", title: "Đặt khoản tiền nhà", hint: "Quét phiếu thu của chủ nhà hoặc nhập tay" },
              { key: "duties", to: "/viec-phong", title: "Xếp lịch trực vệ sinh", hint: "Xếp xoay vòng đổ rác, rửa chén…" },
            ].map((s) => (
              <li key={s.key} className={summary.setup[s.key] ? "is-done" : ""}>
                <Link to={s.to}>
                  <span className="ov-setup-check" aria-hidden="true">{summary.setup[s.key] ? "✓" : ""}</span>
                  <span className="ov-setup-text"><b>{s.title}</b>{summary.setup[s.key] ? <small className="ov-setup-ok">Đã xong</small> : <small>{s.hint}</small>}</span>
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
          ) : (
            <MyPayments my={my} bill={bill} onPay={() => setPayOpen(true)} />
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

      {/* ---------- Thu chi tháng này: một thẻ, hai nửa ---------- */}
      <section className="db-card ov-cash" aria-label={`Thu chi ${monthLabel}`}>
        <div className="ov-cash-half">
          <div className="db-lbl">Đã thu {monthLabel}</div>
          {collected && bill && !bill.closed ? (
            // Thủ quỹ chưa chốt và gửi: chưa ai phải đóng, chỉ báo số dự kiến
            <>
              <div className="ov-cash-amount">
                <strong>{formatVND(collected.amount)}</strong>
              </div>
              <span className="db-meta">Tiền nhà chưa gửi{collected.target ? ` · dự kiến ${formatVND(collected.target)}` : ""}</span>
            </>
          ) : collected ? (
            <>
              <div className="ov-cash-amount">
                <strong>{formatVND(collected.amount)}</strong>
                <small>/ {formatVND(collected.target)}</small>
              </div>
              <div className="db-bar"><i style={{ width: `${progress}%` }} /></div>
              <div className="ov-cash-foot">
                <span className="db-meta">{collected.paid}/{collected.members} người đã đóng đủ</span>
                <span className="ov-payers">
                  {(bill?.members || []).map((m) => (
                    <span key={m.userId} className={`ov-payer is-${m.state}`} role="img" aria-label={`${m.fullName}: ${STATE[m.state]?.label}`} title={`${m.fullName}: ${STATE[m.state]?.label}`}>
                      <Avatar user={m} size={26} />
                      <i aria-hidden="true">{STATE[m.state]?.icon}</i>
                    </span>
                  ))}
                </span>
              </div>
            </>
          ) : (
            <div className="db-unavailable">Thủ quỹ chưa đặt khoản tiền nhà tháng này.</div>
          )}
        </div>
        <div className="ov-cash-half">
          <div className="db-lbl">Đã chi {monthLabel}</div>
          <div className="ov-cash-amount">
            <strong>{formatVND(spent?.amount || 0)}</strong>
            {change !== null && (
              <small className={change > 0 ? "ov-up" : "ov-down"}>{change > 0 ? "▲" : change < 0 ? "▼" : "="} {Math.abs(change)}% so với tháng trước</small>
            )}
          </div>
          <SpendBar rows={spent?.byCategory || []} total={spent?.amount || 0} />
        </div>
      </section>

      {payOpen && my?.remaining > 0 && (
        <PayQrDialog
          title={`Đóng tiền ${monthLabel}`}
          subtitle={autoPay ? "Quét mã và chuyển khoản, app tự ghi nhận" : "Quét mã để chuyển cho thủ quỹ, rồi bấm báo đã đóng"}
          bank={bill.treasurerBank}
          amount={choice.amount}
          note={payNote}
          onClose={() => setPayOpen(false)}
          top={<PayParts choice={choice} monthLabel={monthLabel} disabled={payBusy} />}
        >
          {autoPay && (
            <>
              <p className="fn-dlg-wait" role="status">Chuyển khoản xong là app tự ghi nhận, không cần báo. Nhớ giữ nguyên nội dung.</p>
              <p className="fn-cash">
                Đưa tiền mặt cho thủ quỹ?{" "}
                <button type="button" disabled={payBusy} onClick={() => markPaid(true)}>{payBusy ? "Đang gửi…" : "Báo đã đưa tiền mặt"}</button>
              </p>
            </>
          )}
          <footer className="pf-foot">
            <button className="pf-btn pf-btn--ghost" type="button" disabled={payBusy} onClick={() => setPayOpen(false)}>{autoPay ? "Đóng" : "Để sau"}</button>
            {!autoPay && (
              <button className="pf-btn" type="button" disabled={payBusy} onClick={() => markPaid()}>
                {payBusy ? "Đang gửi…" : isTreasurer ? "Ghi nhận đã đóng" : "Tôi đã chuyển xong"}
              </button>
            )}
          </footer>
        </PayQrDialog>
      )}
    </div>
  );
}

// Nút nhanh: biểu tượng một màu + tên; dòng gợi ý chỉ hiện ở nút chính (số tiền còn phải đóng)
function QuickText({ icon, title, hint }) {
  return (
    <>
      <span className="ov-quick-icon" aria-hidden="true"><Icon name={icon} /></span>
      <span className="ov-quick-text">
        <strong>{title}</strong>
        <small>{hint}</small>
      </span>
    </>
  );
}

// Số tiền kiểu sổ sách: số đậm, chữ "đ" nhỏ và nhạt
function Money({ value }) {
  return (
    <>
      {Number(value || 0).toLocaleString("vi-VN")}
      <span className="ov-cur">đ</span>
    </>
  );
}

// Thẻ "Tiền nhà của bạn": đã đóng bao nhiêu, còn bao nhiêu, các lần đóng trong tháng
function MyPayments({ my, bill, onPay }) {
  const paid = my?.paid || 0;
  const left = my?.remaining || 0;
  const pending = my?.pending || 0;
  const late = left > 0 && bill.closed && bill.daysLeft < 0;
  const leftNote =
    left > 0
      ? !bill.closed || bill.daysLeft === null
        ? "Góp quỹ sinh hoạt"
        : late
          ? `Quá hạn ${-bill.daysLeft} ngày`
          : bill.daysLeft === 0
            ? "Hạn là hôm nay"
            : `Hạn ${dm(bill.dueDate)} (${bill.daysLeft} ngày)`
      : pending > 0
        ? "Chờ thủ quỹ xác nhận"
        : bill.closed
          ? "✓ Đã đóng đủ"
          : "Tiền nhà chưa chốt";
  const recent = my?.recent || [];

  return (
    <div className="ov-pay">
      <div className={`ov-pay-due${late ? " is-late" : left > 0 ? " is-due" : pending === 0 && bill.closed ? " is-ok" : ""}`}>
        <div>
          <span className="ov-pay-label">{left > 0 ? "Còn phải đóng" : "Tháng này"}</span>
          <strong className="ov-pay-amount">{left > 0 ? <Money value={left} /> : leftNote}</strong>
          <small>
            {left > 0 ? leftNote : null}
            {left > 0 && paid > 0 ? " · " : ""}
            {paid > 0 ? `đã đóng ${formatVND(paid)}` : ""}
            {my?.creditNext > 0 ? ` · dư ${formatVND(my.creditNext)} cho tháng sau` : pending > 0 && left > 0 ? ` · ${formatVND(pending)} chờ xác nhận` : ""}
          </small>
        </div>
        {left > 0 && pending === 0 && (
          <button type="button" className="db-btn ov-pay-btn" onClick={onPay}>Đóng tiền</button>
        )}
      </div>

      {recent.length > 0 ? (
        <ul className="ov-pay-list" aria-label="Các lần đóng gần đây">
          {recent.map((p, i) => {
            const ok = p.status === "CONFIRMED";
            return (
              <li key={`${p.at}-${i}`} className={ok ? "is-ok" : "is-wait"}>
                <i aria-hidden="true">{ok ? "✓" : "…"}</i>
                <span>
                  <b>{ok ? "Đã nhận" : "Chờ xác nhận"}</b>
                  <small>{new Date(p.at).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" }).replace("-", "/")}</small>
                </span>
                <strong>{formatVND(p.amount)}</strong>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="ov-pay-none">Tháng này bạn chưa đóng lần nào.</p>
      )}
    </div>
  );
}
