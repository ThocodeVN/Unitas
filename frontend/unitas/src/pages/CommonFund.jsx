import { useCallback, useEffect, useState } from "react";
import useLiveRefresh from "../utils/useLiveRefresh";
import { Link, useOutletContext } from "react-router-dom";
import { VietQrImage, BankAccountDialog } from "../components/BankQr";
import { Shell } from "../components/ProfileDialogs";
import { autoPayNote, bankByBin } from "../utils/vietqr";
import { formatVND } from "../utils/format";
import {
  approveAdjustment,
  cancelAdjustment,
  getFund,
  getFundHistory,
  listAdjustments,
  rejectAdjustment,
} from "../services/fundApi";
import { deleteTopup, getBill, saveLivingAlert } from "../services/billApi";
import { MoneyInput, Pill, Toast, dateTime, money, monthTitle, shortDate, thisPeriod, useNotice } from "../components/finance/kit";
import { SepayDialog } from "../components/finance/SepayDialogs";
import { ReasonDialog, TopupDialog } from "../components/finance/dialogs";
import "../styles/finance.css";

// Trang Quỹ chung trả lời: quỹ còn bao nhiêu, góp sinh hoạt ra sao, chuyển tiền vào đâu.
// Chỉ có MỘT số dư. Không bao giờ hiện số dư ngân hàng của thủ quỹ.

// Ba phần của số dư (cộng lại đúng bằng số dư; tính ở billController.livingView)
const PARTS = [
  { key: "rentHeld", label: "Tiền nhà", color: "#e3b51e" },
  { key: "memberOwed", label: "Giữ hộ", color: "#5fa8d3" },
  { key: "balance", label: "Sinh hoạt", color: "#5fb58a" },
];

export default function CommonFund() {
  const { isTreasurer, me } = useOutletContext();
  const [fund, setFund] = useState(null);
  const [bill, setBill] = useState(null);
  const [requests, setRequests] = useState([]);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useNotice();
  const [dialog, setDialog] = useState(""); // topup | alert | bank
  const [cancelling, setCancelling] = useState(null); // đợt góp đang hủy
  const [busyId, setBusyId] = useState("");
  const period = thisPeriod();

  useEffect(() => {
    let active = true;
    Promise.all([getFund(), listAdjustments(), getBill(period)])
      .then(([f, a, b]) => {
        if (!active) return;
        setFund(f);
        setRequests(a.adjustments.filter((x) => x.status === "PENDING"));
        setBill(b.bill);
        setError("");
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload, period]);
  useLiveRefresh(() => setReload((n) => n + 1), { paused: !!dialog || !!cancelling });

  const close = useCallback(() => setDialog(""), []);
  const refresh = (message) => {
    setDialog("");
    if (message) setNotice(message);
    setReload((n) => n + 1);
  };

  if (!fund) {
    return (
      <div className="fn-page">
        <section className="fn-card fn-empty-card">
          {error ? (
            <>
              <p>{error}</p>
              <button className="fn-btn fn-btn--ghost" type="button" onClick={() => setReload((n) => n + 1)}>Thử lại</button>
            </>
          ) : (
            <p>Đang tải…</p>
          )}
        </section>
      </div>
    );
  }

  const total = fund.fundBalance ?? 0;
  const bd = fund.breakdown || {};
  const living = bd.balance ?? 0;
  const topups = (bill?.fees || []).filter((f) => f.topup);
  const memberCount = bill?.members?.length || 0;
  const paidCount = (fee) => (bill?.members || []).filter((m) => (m.perFee?.[fee.id] || 0) > 0 && m.feeStatus?.[fee.id] === "paid").length;
  const livingState = living < 0 ? "bad" : bd.low ? "warn" : "ok";

  const act = async (id, fn) => {
    setBusyId(id);
    try {
      const { adjustment } = await fn(id);
      if (adjustment.status === "PENDING") setRequests((list) => list.map((x) => (x._id === id ? adjustment : x)));
      else {
        setRequests((list) => list.filter((x) => x._id !== id));
        if (adjustment.status === "APPROVED") setReload((n) => n + 1);
      }
    } catch (err) {
      setNotice(err.message);
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="fn-page">
      <Toast text={notice} />
      {error && <p className="fn-error" role="alert">{error}</p>}

      {/* Đề nghị điều chỉnh số dư cũ còn chờ duyệt (nay không tạo mới nữa) */}
      {requests.map((r) => (
        <section className="fn-banner" key={r._id}>
          <span>
            <b>{isTreasurer ? "Đề nghị điều chỉnh số dư đang chờ duyệt" : `${r.requestedBy?.fullName || "Thủ quỹ"} đề nghị điều chỉnh số dư`}</b>
            {` · ${formatVND(r.oldBalance)} → ${formatVND(r.newBalance)} · ${r.reason} · đã duyệt ${r.approvedCount}/${r.memberCount}`}
          </span>
          {isTreasurer ? (
            <button className="fn-btn fn-btn--ghost fn-btn--sm" type="button" disabled={busyId === r._id} onClick={() => act(r._id, cancelAdjustment)}>Hủy</button>
          ) : r.myApproved ? (
            <Pill tone="ok">Bạn đã duyệt</Pill>
          ) : (
            <span className="fn-banner-actions">
              <button className="fn-btn fn-btn--ghost fn-btn--sm" type="button" disabled={busyId === r._id} onClick={() => act(r._id, rejectAdjustment)}>Từ chối</button>
              <button className="fn-btn fn-btn--primary fn-btn--sm" type="button" disabled={busyId === r._id} onClick={() => act(r._id, approveAdjustment)}>Duyệt</button>
            </span>
          )}
        </section>
      ))}

      <div className="fn-grid fn-grid--even fn-grid--fill">
        <div className="fn-col">
          {/* ---------- Quỹ đang có ---------- */}
          <section className="fn-card fn-hero">
            <div className="fn-hero-head">
              <span className="fn-mine-label">Quỹ đang có</span>
              {isTreasurer && bd.pocketTodo?.count > 0 && (
                <Link className="fn-btn fn-btn--primary fn-btn--sm" to="/thanh-toan?mo=tra-truoc">Trả lại {formatVND(bd.pocketTodo.amount)} ›</Link>
              )}
            </div>
            <strong className="fn-hero-amount">{formatVND(total)}</strong>
            <div className="fn-split" aria-hidden="true">
              {PARTS.map((p) => bd[p.key] > 0 && <i key={p.key} style={{ flexGrow: bd[p.key], background: p.color }} />)}
            </div>
            <ul className="fn-parts">
              {PARTS.map((p) => (
                <li key={p.key} className={p.key === "balance" && living < 0 ? "is-bad" : ""}>
                  <span><i style={{ background: p.color }} />{p.label}</span>
                  <b>{money(bd[p.key] ?? 0)}</b>
                </li>
              ))}
            </ul>
          </section>

          {/* ---------- Quỹ sinh hoạt: góp từng đợt, dư thì dùng tiếp tháng sau ---------- */}
          <section className={`fn-card fn-living is-${livingState}`} id="fn-living">
            <header className="fn-card-head">
              <div>
                <h3>Quỹ sinh hoạt</h3>
                <p>
                  {living < 0
                    ? `Đã tiêu lấn ${formatVND(-living)} vào tiền nhà. ${isTreasurer ? "Gọi góp thêm để đủ trả chủ nhà." : "Thủ quỹ sẽ gọi góp thêm."}`
                    : bd.low
                      ? `Sắp hết (dưới ${formatVND(bd.alertAt)}). ${isTreasurer ? "Nên gọi góp thêm." : ""}`
                      : "Còn dư cuối tháng thì dùng tiếp tháng sau."}
                </p>
              </div>
              <strong className={`fn-card-total is-${livingState}`}>{money(living)}</strong>
            </header>

            {topups.length > 0 ? (
              <>
                <span className="fn-label">Các đợt góp {monthTitle(period).toLowerCase()}</span>
                <ul className="fn-list">
                  {topups.map((t) => {
                    const n = paidCount(t);
                    return (
                      <li key={t.id} className="fn-item">
                        <div className="fn-item-main">
                          <strong>{t.name} · {formatVND(t.unitAmount)}/người</strong>
                          <small>{shortDate(t.addedAt)}{t.note ? ` · ${t.note}` : ""}</small>
                        </div>
                        <Pill tone={n >= t.memberCount ? "ok" : n > 0 ? "wait" : "due"}>{n}/{t.memberCount} đã góp</Pill>
                        {isTreasurer && (
                          <button className="fn-link fn-link--danger" type="button" onClick={() => setCancelling(t)}>Hủy</button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : (
              <p className="fn-muted">Tháng này chưa gọi góp đợt nào.</p>
            )}

            {isTreasurer ? (
              <div className="fn-actions fn-actions--split">
                <button className="fn-link" type="button" onClick={() => setDialog("alert")}>Nhắc khi dưới {formatVND(bd.alertAt ?? 100_000)}</button>
                <button className={`fn-btn ${livingState === "ok" ? "fn-btn--call" : "fn-btn--primary"}`} type="button" onClick={() => setDialog("topup")}>
                  + Gọi góp
                </button>
              </div>
            ) : (
              topups.length > 0 && (
                <p className="fn-foot-note">Phần góp của bạn nằm trong <Link to="/thanh-toan">Thanh toán</Link>.</p>
              )
            )}
          </section>
          <ReceiveCard treasurer={fund.treasurer} isTreasurer={isTreasurer} autoPay={bill?.autoPay} note={bill?.autoPay ? autoPayNote(fund.treasurer?.bank, bill.payCode, me?.username) : ""} onEdit={() => setDialog("bank")} onSepay={() => setDialog("sepay")} onNotice={setNotice} />
        </div>

        <div className="fn-col">
          <HistoryCard reload={reload} transactions={fund.transactions || []} />
        </div>
      </div>

      {dialog === "topup" && (
        <TopupDialog
          period={period}
          memberCount={memberCount}
          round={topups.length + 1}
          onClose={close}
          onDone={(_, v) => refresh(`Đã gọi góp ${formatVND(v)}/người và báo cả phòng.`)}
        />
      )}
      {dialog === "alert" && <AlertDialog current={bd.alertAt ?? 100_000} onClose={close} onDone={(v) => refresh(`Sẽ nhắc khi quỹ sinh hoạt dưới ${formatVND(v)}.`)} />}
      {dialog === "sepay" && <SepayDialog onClose={() => refresh()} onNotice={setNotice} />}
      {dialog === "bank" && me && (
        <BankAccountDialog
          user={{ ...me, bank: fund.treasurer?.bank ? { ...me.bank, ...fund.treasurer.bank } : me.bank }}
          onClose={close}
          onSaved={() => refresh("Đã lưu tài khoản nhận tiền.")}
        />
      )}
      {cancelling && (
        <ReasonDialog
          title={`Hủy ${cancelling.name.toLowerCase()}?`}
          subtitle="Ai đã góp đợt này thì tiền đó thành tiền dư, tự trừ vào lần đóng sau."
          placeholder="VD: gọi nhầm số tiền"
          submitLabel="Hủy đợt góp"
          onClose={() => setCancelling(null)}
          onSubmit={async (reason) => {
            await deleteTopup(period, cancelling.id, reason);
            setCancelling(null);
            refresh(`Đã hủy ${cancelling.name.toLowerCase()} và báo cả phòng.`);
          }}
        />
      )}
    </div>
  );
}

// ---------- Chuyển tiền vào quỹ: tài khoản NHẬN tiền của thủ quỹ ----------
function ReceiveCard({ treasurer, isTreasurer, autoPay, note, onEdit, onSepay, onNotice }) {
  const [copied, setCopied] = useState(false);
  const bank = treasurer?.bank;
  const info = bankByBin(bank?.bin);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bank.account);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotice(`Số tài khoản: ${bank.account}`);
    }
  };
  return (
    <section className="fn-card">
      <header className="fn-card-head">
        <div>
          <h3>Chuyển tiền vào quỹ</h3>
          <p>Tài khoản của thủ quỹ{treasurer ? ` ${treasurer.fullName}` : ""}</p>
        </div>
      </header>
      {bank?.account && info ? (
        <div className="fn-receive">
          <VietQrImage bank={bank} note={note} size={148} />
          <div className="fn-receive-info">
            <small>{info.name}</small>
            <strong>{bank.account}</strong>
            <span>{bank.holder}</span>
            {note && <small>Nội dung: {note}</small>}
            <button className="fn-btn fn-btn--ghost fn-btn--sm" type="button" onClick={copy}>{copied ? "✓ Đã chép" : "Chép số tài khoản"}</button>
          </div>
        </div>
      ) : (
        <p className="fn-muted">
          {isTreasurer ? "Bạn chưa thêm tài khoản nhận tiền. Thêm vào để mọi người quét mã QR đóng tiền." : "Thủ quỹ chưa thêm tài khoản nhận tiền. Bạn có thể đưa tiền mặt cho thủ quỹ."}
        </p>
      )}
      <p className="fn-hint">Đóng tiền nhà hay góp sinh hoạt thì vào Thanh toán để có mã QR kèm đúng số tiền. App không xem được số dư ngân hàng.</p>
      {isTreasurer && (
        <div className="fn-actions">
          {bank?.account && <button className={`fn-btn ${autoPay ? "fn-btn--ghost" : "fn-btn--primary"}`} type="button" onClick={onSepay}>{autoPay ? "✓ Đang tự xác nhận" : "Bật tự xác nhận"}</button>}
          <button className="fn-btn fn-btn--ghost" type="button" onClick={onEdit}>{bank?.account ? "Sửa tài khoản" : "Thêm tài khoản nhận tiền"}</button>
        </div>
      )}
    </section>
  );
}

// ---------- Biến động số dư + giao dịch gần nhất ----------
function HistoryCard({ reload, transactions }) {
  const [scale, setScale] = useState("month");
  const [periodId, setPeriodId] = useState("");
  const [history, setHistory] = useState(null);
  useEffect(() => {
    let active = true;
    getFundHistory(scale, periodId)
      .then((d) => active && setHistory(d))
      .catch(() => active && setHistory(null));
    return () => {
      active = false;
    };
  }, [scale, periodId, reload]);

  const points = history?.period?.points || [];
  const value = (p) => p.balance ?? p.account ?? 0;
  const max = Math.max(1, ...points.map(value));
  const recent = transactions.filter((t) => !t.voided && t.kind !== "TRANSFER").slice(0, 6);
  // Phòng mới: chưa có đồng nào vào / ra quỹ thì khỏi vẽ cột rỗng
  const empty = history !== null && recent.length === 0 && points.every((p) => !value(p));

  return (
    <section className="fn-card">
      <header className="fn-card-head">
        <div>
          <h3>Biến động quỹ</h3>
          <p>Số dư quỹ theo thời gian</p>
        </div>
        {!empty && <div className="fn-seg" role="group" aria-label="Khoảng thời gian">
          {[
            ["week", "Tuần"],
            ["month", "Tháng"],
          ].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={scale === k} className={scale === k ? "is-on" : ""} onClick={() => { setScale(k); setPeriodId(""); }}>
              {l}
            </button>
          ))}
        </div>}
      </header>
      {empty && (
        <div className="fn-history-empty">
          <strong>Chưa có dữ liệu</strong>
          <p className="fn-hint">Khi có người đóng tiền hay quỹ chi khoản nào, số dư theo từng tuần, từng tháng sẽ hiện ở đây.</p>
        </div>
      )}
      {!empty && history?.periods?.length > 0 && (
        <select className="fn-select" aria-label="Chọn khoảng" value={history.period?.id || ""} onChange={(e) => setPeriodId(e.target.value)}>
          {history.periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      )}
      {!empty && <div className="fn-bars" role="img" aria-label={points.map((p) => `${p.label}: ${formatVND(value(p))}`).join("; ")}>
        {points.map((p) => (
          <div key={p.label} className="fn-bar" title={`${p.label}: ${formatVND(value(p))}`}>
            <i style={{ height: `${Math.max(value(p) > 0 ? 3 : 0, (value(p) / max) * 100)}%` }} />
            <small>{p.label}</small>
          </div>
        ))}
      </div>}

      {recent.length > 0 && (
        <>
          <span className="fn-label">Giao dịch gần nhất</span>
          <ul className="fn-list">
            {recent.map((t) => (
              <li key={t._id} className="fn-item">
                <div className="fn-item-main">
                  <strong>{t.type === "IN" && t.member ? `${t.member.fullName} · ${t.description}` : t.description}</strong>
                  <small>{dateTime(t.createdAt)}{t.kind === "ADJUSTMENT" ? " · điều chỉnh số dư" : ""}</small>
                </div>
                <strong className={`fn-amount ${t.type === "IN" ? "is-in" : "is-out"}`}>{t.type === "IN" ? "+" : "−"}{formatVND(t.amount)}</strong>
              </li>
            ))}
          </ul>
          <div className="fn-actions">
            <Link className="fn-btn fn-btn--ghost" to="/giao-dich">Xem tất cả giao dịch</Link>
          </div>
        </>
      )}
    </section>
  );
}

// ---------- Mức nhắc gọi góp ----------
function AlertDialog({ current, onClose, onDone }) {
  const [amount, setAmount] = useState(String(current));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const v = Number(amount) || 0;
      await saveLivingAlert(v);
      onDone(v);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Shell id="fn-alert-title" title="Mức nhắc gọi góp" subtitle="Quỹ sinh hoạt xuống dưới mức này thì app nhắc thủ quỹ gọi góp thêm." busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={submit} noValidate>
        <label className="fn-dlg-label" htmlFor="fn-alert">Nhắc khi dưới</label>
        <MoneyInput id="fn-alert" value={amount} onChange={setAmount} autoFocus />
        {error && <p className="fn-dlg-error">{error}</p>}
        <footer className="pf-foot">
          <button className="pf-btn pf-btn--ghost" type="button" disabled={busy} onClick={onClose}>Hủy</button>
          <button className="pf-btn" type="submit" disabled={busy}>{busy ? "Đang lưu…" : "Lưu"}</button>
        </footer>
      </form>
    </Shell>
  );
}
