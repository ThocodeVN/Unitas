import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useOutletContext } from "react-router-dom";
import { VietQrImage, BankAccountDialog } from "../components/BankQr";
import { Field, Footer, Shell } from "../components/ProfileDialogs";
import { bankByBin } from "../utils/vietqr";
import { formatVND } from "../utils/format";
import {
  approveAdjustment,
  cancelAdjustment,
  createAdjustment,
  getFund,
  getFundHistory,
  listAdjustments,
  rejectAdjustment,
} from "../services/fundApi";
import { deleteTopup, getBill, saveLivingAlert } from "../services/billApi";
import { disconnectSePayWebhook, getSePayWebhookStatus, saveSePayWebhookKey } from "../services/sepayWebhookApi";
import { MoneyInput, Pill, Toast, dateTime, money, monthTitle, shortDate, thisPeriod, useNotice } from "../components/finance/kit";
import { ReasonDialog, TopupDialog } from "../components/finance/dialogs";
import "../styles/finance.css";

// Trang Quỹ chung trả lời: quỹ còn bao nhiêu, tiền đó dành cho việc gì, góp sinh hoạt ra sao, chuyển tiền vào đâu.
// Số dư tài khoản SePay hiển thị riêng, không cộng vào sổ quỹ Unitas.

// Ba phần của số dư (cộng lại đúng bằng số dư; tính ở billController.livingView)
const PARTS = [
  { key: "rentHeld", label: "Tiền nhà đang giữ", hint: "Đã thu, chờ trả chủ nhà", color: "#e3b51e" },
  { key: "memberOwed", label: "Giữ hộ thành viên", hint: "Đóng dư, khoản trả trước chưa trả lại", color: "#5fa8d3" },
  { key: "balance", label: "Sinh hoạt còn dùng được", hint: "Đi chợ, đồ dùng chung, sửa chữa…", color: "#5fb58a" },
];

export default function CommonFund() {
  const { isTreasurer, me } = useOutletContext();
  const [fund, setFund] = useState(null);
  const [bill, setBill] = useState(null);
  const [requests, setRequests] = useState([]);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useNotice();
  const [dialog, setDialog] = useState(""); // topup | alert | adjust | bank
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
  const positive = PARTS.map((p) => Math.max(0, bd[p.key] ?? 0));
  const positiveSum = positive.reduce((s, v) => s + v, 0);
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

      {/* Đề nghị điều chỉnh số dư đang chờ cả phòng duyệt */}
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

      <div className="fn-grid">
        <div className="fn-col">
          {/* ---------- Quỹ đang có và dành cho việc gì ---------- */}
          <section className="fn-card fn-hero">
            <span className="fn-mine-label">Quỹ đang có</span>
            <strong className="fn-hero-amount">{formatVND(total)}</strong>
            <div className="fn-split" role="img" aria-label={PARTS.map((p) => `${p.label} ${formatVND(bd[p.key] ?? 0)}`).join(", ")}>
              {positiveSum > 0 ? PARTS.map((p, i) => positive[i] > 0 && <i key={p.key} style={{ width: `${(positive[i] / positiveSum) * 100}%`, background: p.color }} />) : <i className="is-empty" />}
            </div>
            <ul className="fn-parts">
              {PARTS.map((p) => {
                const v = bd[p.key] ?? 0;
                return (
                  <li key={p.key} className={p.key === "balance" && v < 0 ? "is-bad" : ""}>
                    <i style={{ background: p.color }} />
                    <span>
                      <strong>{p.label}</strong>
                      <small>{p.key === "memberOwed" && bd.memberOwedCount ? `${bd.memberOwedCount} người · ` : ""}{p.hint}</small>
                    </span>
                    <b>{money(v)}</b>
                  </li>
                );
              })}
            </ul>
            {isTreasurer && (
              <div className="fn-actions">
                <button className="fn-btn fn-btn--ghost" type="button" onClick={() => setDialog("adjust")}>Đối soát số dư</button>
              </div>
            )}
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
                <button className={`fn-btn ${livingState === "ok" ? "fn-btn--ghost" : "fn-btn--primary"}`} type="button" onClick={() => setDialog("topup")}>
                  + Gọi góp
                </button>
              </div>
            ) : (
              topups.length > 0 && (
                <p className="fn-foot-note">Phần góp của bạn nằm trong <Link to="/thanh-toan">Thanh toán</Link>.</p>
              )
            )}
          </section>
        </div>

        <div className="fn-col">
          {isTreasurer && <SePayBankCard />}
          <ReceiveCard treasurer={fund.treasurer} isTreasurer={isTreasurer} onEdit={() => setDialog("bank")} onNotice={setNotice} />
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
      {dialog === "adjust" && (
        <AdjustDialog
          balance={total}
          onClose={close}
          onMatched={() => refresh("Đối soát xong: số dư khớp sổ.")}
          onSent={(applied) => refresh(applied ? "Đã điều chỉnh số dư." : "Đã gửi đề nghị, chờ cả phòng duyệt.")}
        />
      )}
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

function SePayBankCard() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await getSePayWebhookStatus();
      setStatus(data.bankLink);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 12000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const connected = status?.status === "CONNECTED";
  const pending = status?.status === "PENDING";
  const transactions = status?.transactions || [];
  const openSePay = () => {
    window.open("https://my.sepay.vn/", "_blank", "noopener,noreferrer");
    setDialog(true);
  };

  return (
    <>
      <section className="fn-card sp-card">
        <header className="fn-card-head">
          <div>
            <h3>Tài khoản ngân hàng qua SePay</h3>
            <p>Theo dõi biến động và số dư tài khoản thủ quỹ</p>
          </div>
          <span className={`sp-status ${connected ? "is-connected" : pending ? "is-pending" : "is-idle"}`}>
            {connected ? "Đã kết nối" : pending ? "Chờ xác nhận" : "Chưa liên kết"}
          </span>
        </header>

        {status?.currentBalance !== null && status?.currentBalance !== undefined ? (
          <div className="sp-balance">
            <span>Số dư tài khoản</span>
            <strong>{formatVND(status.currentBalance)}</strong>
            <small>
              {status.gateway ? `${status.gateway} · ` : ""}
              {status.accountLast4 ? `•••• ${status.accountLast4} · ` : ""}
              {status.balanceUpdatedAt ? `Cập nhật ${new Date(status.balanceUpdatedAt).toLocaleString("vi-VN")}` : ""}
            </small>
          </div>
        ) : (
          <p className="fn-muted">
            {pending
              ? "Đã lưu API Key. Hãy cấu hình URL webhook trên SePay và gửi webhook thử để xác nhận kết nối."
              : connected
                ? "Đã xác nhận webhook. SePay chưa cung cấp số dư trong giao dịch gần nhất."
                : "Liên kết SePay để tự động nhận biến động tài khoản ngân hàng của thủ quỹ."}
          </p>
        )}

        {status?.lastWebhookWarning && <p className="sp-warning" role="status">{status.lastWebhookWarning}</p>}
        {error && <p className="sp-warning" role="alert">{error}</p>}

        {connected && transactions.length > 0 && (
          <div className="sp-transactions">
            <span className="fn-label">Biến động gần đây</span>
            <ul>
              {transactions.slice(0, 5).map((item) => (
                <li key={item.id}>
                  <span className={`sp-direction ${item.direction === "IN" ? "is-in" : "is-out"}`}>
                    {item.direction === "IN" ? "Tiền vào" : "Tiền ra"}
                  </span>
                  <span className="sp-transaction-main">
                    <strong>{item.content || item.referenceCode || "Giao dịch ngân hàng"}</strong>
                    <small>{new Date(item.transactionDate).toLocaleString("vi-VN")}</small>
                  </span>
                  <b className={item.direction === "IN" ? "is-in" : "is-out"}>
                    {item.direction === "IN" ? "+" : "−"}{formatVND(item.amount)}
                  </b>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="fn-hint">Dữ liệu tài khoản được theo dõi riêng, không tự cộng vào số dư sổ quỹ Unitas.</p>
        <div className="fn-actions">
          <button className="fn-btn fn-btn--primary" type="button" onClick={openSePay}>
            {connected ? "Quản lý liên kết" : pending ? "Tiếp tục thiết lập" : "Liên kết ngân hàng"}
          </button>
          {error && <button className="fn-btn fn-btn--ghost" type="button" onClick={refresh}>Thử lại</button>}
        </div>
      </section>

      {dialog && (
        <SePaySetupDialog
          status={status}
          onStatus={setStatus}
          onClose={() => setDialog(false)}
        />
      )}
    </>
  );
}

function SePaySetupDialog({ status, onStatus, onClose }) {
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const localUrl = /localhost|127\.0\.0\.1/i.test(status?.webhookUrl || "");

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(status.webhookUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Không sao chép được URL. Hãy chọn và sao chép URL thủ công.");
    }
  };

  const save = async (event) => {
    event.preventDefault();
    const value = apiKey.trim();
    if (!value) {
      setError("Hãy nhập API Key do SePay cấp.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await saveSePayWebhookKey(value);
      onStatus(data.bankLink);
      setApiKey("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm("Xóa API Key khỏi Unitas? Hãy tắt webhook tương ứng trong SePay để ngừng gửi giao dịch.")) return;
    setBusy(true);
    setError("");
    try {
      const data = await disconnectSePayWebhook();
      onStatus(data.bankLink);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <Shell
      id="sp-setup-title"
      className="sp-dialog"
      title="Liên kết tài khoản ngân hàng"
      subtitle="SePay chuyển các giao dịch ngân hàng đến Unitas qua webhook."
      busy={busy}
      onClose={onClose}
    >
      <form className="pf-body sp-setup" onSubmit={save}>
        <a className="sp-open-sepay" href="https://my.sepay.vn/" target="_blank" rel="noreferrer">
          Mở SePay để đăng ký hoặc thiết lập webhook <span aria-hidden="true">↗</span>
        </a>

        <ol className="sp-steps">
          <li>Trong SePay, liên kết tài khoản ngân hàng và tạo webhook giao dịch.</li>
          <li>Dán URL bên dưới vào cấu hình webhook; chọn xác thực bằng <b>API Key</b>.</li>
          <li>Nhập cùng API Key ở đây, sau đó bấm “Gửi thử” trong SePay. Unitas sẽ xác nhận webhook tự động.</li>
        </ol>

        <div className="sp-url-field">
          <label htmlFor="sp-webhook-url">URL webhook của Unitas</label>
          <div className="sp-url-row">
            <input id="sp-webhook-url" readOnly value={status?.webhookUrl || "Đang tải URL…"} onFocus={(e) => e.target.select()} />
            <button className="pf-btn pf-btn--ghost" type="button" disabled={!status?.webhookUrl} onClick={copyUrl}>
              {copied ? "Đã chép" : "Sao chép"}
            </button>
          </div>
        </div>

        {localUrl && (
          <p className="sp-warning" role="note">
            URL hiện là localhost nên SePay không thể gọi tới. Hãy dùng URL HTTPS đã triển khai hoặc cấu hình SEPAY_WEBHOOK_URL qua một tunnel công khai.
          </p>
        )}

        <Field
          id="sp-api-key"
          label="API Key SePay"
          type="password"
          autoComplete="new-password"
          placeholder="Dán API Key, không kèm chữ Apikey"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
        />
        <p className="sp-secure-note">Unitas chỉ lưu bản băm của khóa. Khóa không được hiển thị lại sau khi lưu.</p>

        {status?.status === "PENDING" && <p className="sp-pending-note">Đang chờ webhook thử từ SePay. Hãy bấm “Gửi thử” trên trang cấu hình SePay.</p>}
        {status?.status === "CONNECTED" && (
          <p className="sp-connected-note">
            Đã xác nhận lúc {status.verifiedAt ? new Date(status.verifiedAt).toLocaleString("vi-VN") : "vừa xong"}.
            {status.lastWebhookAt ? ` Webhook gần nhất: ${new Date(status.lastWebhookAt).toLocaleString("vi-VN")}.` : ""}
          </p>
        )}

        {error && <div className="pf-alert" role="alert">{error}</div>}
        {status?.status !== "NOT_CONNECTED" && (
          <button className="sp-disconnect" type="button" disabled={busy} onClick={disconnect}>Xóa API Key khỏi Unitas</button>
        )}
        <Footer busy={busy} disabled={!apiKey.trim()} label="Lưu API Key" busyLabel="Đang lưu…" onClose={onClose} />
      </form>
    </Shell>,
    document.body,
  );
}

// ---------- Chuyển tiền vào quỹ: tài khoản NHẬN tiền của thủ quỹ ----------
function ReceiveCard({ treasurer, isTreasurer, onEdit, onNotice }) {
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
          <VietQrImage bank={bank} size={148} />
          <div className="fn-receive-info">
            <small>{info.name}</small>
            <strong>{bank.account}</strong>
            <span>{bank.holder}</span>
            <button className="fn-btn fn-btn--ghost fn-btn--sm" type="button" onClick={copy}>{copied ? "✓ Đã chép" : "Chép số tài khoản"}</button>
          </div>
        </div>
      ) : (
        <p className="fn-muted">
          {isTreasurer ? "Bạn chưa thêm tài khoản nhận tiền. Thêm vào để mọi người quét mã QR đóng tiền." : "Thủ quỹ chưa thêm tài khoản nhận tiền. Bạn có thể đưa tiền mặt cho thủ quỹ."}
        </p>
      )}
      <p className="fn-hint">Đóng tiền nhà hay góp sinh hoạt thì vào Thanh toán để có mã QR kèm đúng số tiền. Số dư đồng bộ qua SePay hiển thị riêng ở mục trên.</p>
      {isTreasurer && (
        <div className="fn-actions">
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

  return (
    <section className="fn-card">
      <header className="fn-card-head">
        <div>
          <h3>Biến động quỹ</h3>
          <p>Số dư quỹ theo thời gian</p>
        </div>
        <div className="fn-seg" role="group" aria-label="Khoảng thời gian">
          {[
            ["week", "Tuần"],
            ["month", "Tháng"],
          ].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={scale === k} className={scale === k ? "is-on" : ""} onClick={() => { setScale(k); setPeriodId(""); }}>
              {l}
            </button>
          ))}
        </div>
      </header>
      {history?.periods?.length > 0 && (
        <select className="fn-select" aria-label="Chọn khoảng" value={history.period?.id || ""} onChange={(e) => setPeriodId(e.target.value)}>
          {history.periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
      )}
      <div className="fn-bars" role="img" aria-label={points.map((p) => `${p.label}: ${formatVND(value(p))}`).join("; ")}>
        {points.map((p) => (
          <div key={p.label} className="fn-bar" title={`${p.label}: ${formatVND(value(p))}`}>
            <i style={{ height: `${Math.max(value(p) > 0 ? 3 : 0, (value(p) / max) * 100)}%` }} />
            <small>{p.label}</small>
          </div>
        ))}
      </div>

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

// ---------- Đối soát: thủ quỹ đếm tiền quỹ thật đang giữ, so với sổ ----------
function AdjustDialog({ balance, onClose, onMatched, onSent }) {
  const [counted, setCounted] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = counted === "" ? null : Number(counted);
  const diff = value === null ? null : value - balance;
  const submit = async (e) => {
    e.preventDefault();
    if (value === null) return setError("Nhập số tiền quỹ thực tế bạn đang giữ.");
    if (diff === 0) return onMatched();
    if (!reason.trim()) return setError("Ghi lý do lệch để cả phòng hiểu khi duyệt.");
    setBusy(true);
    try {
      const { adjustment } = await createAdjustment({
        source: "ACCOUNT",
        newBalance: value,
        reason: `Đối soát: thực tế ${diff > 0 ? "dư" : "thiếu"} ${formatVND(Math.abs(diff))}. ${reason.trim()}`.slice(0, 240),
      });
      onSent(adjustment.status !== "PENDING");
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Shell id="fn-adjust-title" title="Đối soát số dư" subtitle={`Theo sổ, quỹ đang có ${formatVND(balance)}. Cộng tiền mặt và tiền quỹ trong tài khoản bạn đang giữ rồi nhập vào.`} busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={submit} noValidate>
        <label className="fn-dlg-label" htmlFor="fn-counted">Tiền quỹ thực tế</label>
        <MoneyInput id="fn-counted" value={counted} onChange={(v) => { setCounted(v); setError(""); }} autoFocus />
        {diff !== null && <p className={`fn-dlg-hint${diff === 0 ? " is-ok" : " is-bad"}`}>{diff === 0 ? "✓ Khớp sổ" : `Lệch ${diff > 0 ? "+" : "−"}${formatVND(Math.abs(diff))} so với sổ`}</p>}
        {diff !== null && diff !== 0 && (
          <>
            <label className="fn-dlg-label" htmlFor="fn-adjust-reason">Lý do lệch</label>
            <textarea id="fn-adjust-reason" className="fn-dlg-input" rows="2" maxLength={180} placeholder="VD: quên ghi khoản mua nước rửa chén" value={reason} onChange={(e) => setReason(e.target.value)} />
            <p className="fn-dlg-hint">Số dư chỉ được sửa sau khi tất cả thành viên duyệt.</p>
          </>
        )}
        {error && <p className="fn-dlg-error">{error}</p>}
        <footer className="pf-foot">
          <button className="pf-btn pf-btn--ghost" type="button" disabled={busy} onClick={onClose}>Hủy</button>
          <button className="pf-btn" type="submit" disabled={busy}>{busy ? "Đang gửi…" : diff ? "Gửi đề nghị điều chỉnh" : "Xác nhận khớp sổ"}</button>
        </footer>
      </form>
    </Shell>
  );
}
