import { useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import Icon from "../components/Icon";
import { VietQrImage, BankAccountDialog } from "../components/BankQr";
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
import "../styles/commonFund.css";

// Trang Quỹ chung trả lời 3 câu: quỹ còn bao nhiêu, tiền đó dành cho việc gì, chuyển tiền vào đâu.
// Chỉ có MỘT số dư (không tách tiền mặt / tài khoản) và không bao giờ hiện số dư ngân hàng của thủ quỹ.

// Đối soát: thủ quỹ cộng toàn bộ tiền quỹ đang thật sự giữ (tiền mặt + tiền quỹ trong tài khoản), so với sổ.
// Khớp: báo khớp. Lệch: gửi đề nghị điều chỉnh để cả phòng duyệt.
function AdjustmentDialog({ balance, onClose, onSubmit, onMatched }) {
  const [counted, setCounted] = useState({ account: "" });
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const book = { account: balance };

  const parsed = Object.fromEntries(
    Object.entries(counted).map(([k, v]) => [k, v === "" ? null : Number(v)]),
  );
  const diffs = Object.keys(book)
    .filter((k) => parsed[k] !== null && Number.isInteger(parsed[k]) && parsed[k] >= 0)
    .map((k) => ({ key: k, diff: parsed[k] - book[k] }));
  const mismatched = diffs.filter((d) => d.diff !== 0);

  const submit = async (event) => {
    event.preventDefault();
    if (Object.values(parsed).some((v) => v !== null && (!Number.isInteger(v) || v < 0))) {
      setError("Số tiền phải là số nguyên không âm.");
      return;
    }
    if (!diffs.length) {
      setError("Nhập số tiền quỹ thực tế để đối soát.");
      return;
    }
    if (!mismatched.length) {
      onMatched("Đối soát xong: số dư quỹ khớp sổ.");
      return;
    }
    if (!reason.trim()) {
      setError("Ghi lý do lệch (ví dụ: quên ghi khoản chi, phí ngân hàng...) để cả phòng hiểu khi duyệt.");
      return;
    }
    setBusy(true);
    try {
      await onSubmit(
        mismatched.map((d) => ({
          source: "ACCOUNT",
          newBalance: parsed[d.key],
          reason: `Đối soát: thực tế ${d.diff > 0 ? "dư" : "thiếu"} ${formatVND(Math.abs(d.diff))}. ${reason.trim()}`.slice(0, 240),
        })),
      );
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="cf-overlay" onMouseDown={onClose}>
      <section
        className="cf-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cf-adjust-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="cf-dialog-head">
          <div className="cf-dialog-icon"><Icon name="sliders" /></div>
          <button className="cf-icon-button" type="button" aria-label="Đóng" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>
        <h2 id="cf-adjust-title">Đối soát số dư</h2>
        <p className="cf-dialog-copy">
          Cộng tất cả tiền quỹ bạn đang thật sự giữ (tiền mặt và tiền quỹ trong tài khoản), rồi nhập vào đây để so với sổ của app.
        </p>

        <form className="cf-form" onSubmit={submit}>
          {[
            { key: "account", label: "Tiền quỹ thực tế đang giữ", hint: "Theo sổ" },
          ].map(({ key, label, hint }) => {
            const d = diffs.find((x) => x.key === key);
            return (
              <div key={key}>
                <label className="cf-field-label" htmlFor={`cf-count-${key}`}>
                  {label} <small className="cf-muted">· {hint}: {formatVND(book[key])}</small>
                </label>
                <div className="cf-input-wrap">
                  <input
                    id={`cf-count-${key}`}
                    inputMode="numeric"
                    min="0"
                    placeholder="VD: 3.883.334"
                    type="number"
                    value={counted[key]}
                    onChange={(event) => { setCounted((c) => ({ ...c, [key]: event.target.value })); setError(""); }}
                  />
                  <span>₫</span>
                </div>
                {d && (
                  <div className={`cf-reconcile-diff${d.diff === 0 ? " is-ok" : " is-bad"}`}>
                    {d.diff === 0 ? "✓ Khớp sổ" : `Lệch ${d.diff > 0 ? "+" : "−"}${formatVND(Math.abs(d.diff))} so với sổ`}
                  </div>
                )}
              </div>
            );
          })}

          {mismatched.length > 0 && (
            <>
              <label className="cf-field-label" htmlFor="cf-reason">Lý do lệch</label>
              <textarea
                id="cf-reason"
                maxLength="180"
                placeholder="VD: quên ghi khoản mua nước rửa chén, phí chuyển khoản..."
                rows="3"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </>
          )}

          {error && <div className="cf-form-error" role="alert">{error}</div>}

          {mismatched.length > 0 && (
            <div className="cf-approval-note">
              <span className="cf-note-icon"><Icon name="users" /></span>
              <span>Số dư chỉ được sửa theo số thực tế sau khi <strong>tất cả thành viên</strong> duyệt.</span>
            </div>
          )}
          <div className="cf-dialog-actions">
            <button className="cf-btn cf-btn-quiet" type="button" onClick={onClose}>Hủy</button>
            <button className="cf-btn cf-btn-primary" type="submit" disabled={busy}>
              {busy ? "Đang gửi…" : mismatched.length ? "Gửi đề nghị điều chỉnh" : "Xác nhận khớp sổ"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

// Ba phần của số dư quỹ (cộng lại đúng bằng số dư, tính ở billController.livingView)
const PARTS = [
  { key: "rentHeld", label: "Tiền nhà đang giữ", hint: "Đã thu, chờ thủ quỹ trả chủ trọ", color: "#e3b51e" },
  { key: "memberOwed", label: "Giữ hộ thành viên", hint: "Đóng dư, khoản trả trước chưa hoàn", color: "#5fa8d3" },
  { key: "balance", label: "Quỹ sinh hoạt còn", hint: "Dùng cho đi chợ, đồ dùng chung…", color: "#5fb58a" },
];
const dayTime = (v) => new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(v));

export default function CommonFund() {
  const { isTreasurer, me } = useOutletContext();
  const [dialog, setDialog] = useState("");
  const [busyId, setBusyId] = useState(""); // yêu cầu đang được duyệt/từ chối/hủy
  const [timeScale, setTimeScale] = useState("month");
  const [selectedPeriodId, setSelectedPeriodId] = useState("");
  const [pendingRequests, setPendingRequests] = useState([]);
  const [fund, setFund] = useState(null); // { balance, breakdown, treasurer, transactions }
  const [history, setHistory] = useState(null); // { periods, period }
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0); // tăng lên để tải lại số dư và biểu đồ
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);

  // Số dư, phần chia, tài khoản nhận tiền và các yêu cầu điều chỉnh đang chờ
  useEffect(() => {
    let active = true;
    Promise.all([getFund(), listAdjustments()])
      .then(([f, a]) => {
        if (!active) return;
        setFund({ balance: f.fundBalance ?? 0, breakdown: f.breakdown, treasurer: f.treasurer, transactions: f.transactions || [] });
        setPendingRequests(a.adjustments.filter((x) => x.status === "PENDING"));
        setError("");
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload]);

  // Biểu đồ theo tuần/tháng đang chọn
  useEffect(() => {
    let active = true;
    getFundHistory(timeScale, selectedPeriodId)
      .then((data) => active && setHistory(data))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [timeScale, selectedPeriodId, reload]);

  const total = fund?.balance ?? 0;
  const bd = fund?.breakdown;
  const treasurer = fund?.treasurer;
  const bank = treasurer?.bank;
  const bankInfo = bankByBin(bank?.bin);
  const recent = (fund?.transactions || []).filter((t) => !t.voided && t.kind !== "TRANSFER").slice(0, 6);
  // Thanh tỷ lệ: chỉ vẽ phần dương
  const positive = PARTS.map((p) => Math.max(0, bd?.[p.key] ?? 0));
  const positiveTotal = positive.reduce((s, v) => s + v, 0);

  const periods = history?.periods ?? [];
  const selectedPeriod = history?.period ?? { id: "", label: "", points: [] };
  const pointValue = (point) => point.balance ?? point.account ?? 0;
  const largestPoint = Math.max(0, ...selectedPeriod.points.map(pointValue));
  const chartMax = Math.max(1_000_000, Math.ceil((largestPoint * 1.1) / 5_000_000) * 5_000_000);
  const chartTicks = [chartMax, (chartMax * 2) / 3, chartMax / 3, 0];
  const formatChartAxis = (value) => value === 0
    ? "0"
    : `${(value / 1_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} tr`;

  // Ném lỗi ra để hộp thoại hiện thông báo dưới form
  const submitAdjustment = async (payloads) => {
    let applied = false;
    for (const payload of payloads) {
      const { adjustment } = await createAdjustment(payload);
      // Phòng chỉ có một người thì được áp dụng ngay
      if (adjustment.status === "PENDING") setPendingRequests((current) => [adjustment, ...current]);
      else applied = true;
    }
    setDialog("");
    if (applied) setReload((n) => n + 1);
  };

  // Hủy (thủ quỹ), duyệt hoặc từ chối (thành viên) một yêu cầu đang chờ
  const actOnRequest = async (id, action) => {
    setBusyId(id);
    try {
      const { adjustment } = await action(id);
      if (adjustment.status === "PENDING") {
        setPendingRequests((current) => current.map((item) => (item._id === id ? adjustment : item)));
      } else {
        setPendingRequests((current) => current.filter((item) => item._id !== id));
        if (adjustment.status === "APPROVED") setReload((n) => n + 1);
      }
    } catch (err) {
      setError(err.message);
      setReload((n) => n + 1);
    } finally {
      setBusyId("");
    }
  };

  const changeScale = (scale) => {
    setTimeScale(scale);
    setSelectedPeriodId("");
  };

  const copyAccount = async () => {
    try {
      await navigator.clipboard.writeText(bank.account);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setNotice(`Số tài khoản: ${bank.account}`);
    }
  };

  return (
    <div className="cf-page">
      {error && (
        <div className="cf-form-error" role="alert">
          {error}{" "}
          <button className="cf-btn cf-btn-quiet" type="button" onClick={() => { setError(""); setReload((n) => n + 1); }}>
            Thử lại
          </button>
        </div>
      )}

      {notice && (
        <section className="cf-pending cf-notice" role="status">
          <span className="cf-pending-icon"><Icon name="shield" /></span>
          <div className="cf-pending-copy"><strong>{notice}</strong></div>
          <button className="cf-btn cf-btn-quiet" type="button" onClick={() => setNotice("")}>Đóng</button>
        </section>
      )}

      {pendingRequests.map((pendingRequest) => (
        <section className="cf-pending" role="status" key={pendingRequest._id}>
          <span className="cf-pending-icon"><Icon name="clock" /></span>
          <div className="cf-pending-copy">
            <strong>
              {isTreasurer
                ? "Yêu cầu điều chỉnh đang chờ duyệt"
                : `${pendingRequest.requestedBy?.fullName || "Thủ quỹ"} đề nghị điều chỉnh số dư`}
            </strong>
            <span>
              Số dư: {formatVND(pendingRequest.oldBalance)} → {formatVND(pendingRequest.newBalance)} · {pendingRequest.reason} · Gửi lúc {new Date(pendingRequest.createdAt).toLocaleString("vi-VN")}
            </span>
          </div>
          <span className="cf-pending-status">
            Đã duyệt {pendingRequest.approvedCount}/{pendingRequest.memberCount} thành viên
          </span>
          {isTreasurer ? (
            <button
              className="cf-btn cf-btn-quiet"
              type="button"
              disabled={busyId === pendingRequest._id}
              onClick={() => actOnRequest(pendingRequest._id, cancelAdjustment)}
            >
              Hủy
            </button>
          ) : pendingRequest.myApproved ? (
            <span className="cf-pending-status">Bạn đã duyệt</span>
          ) : (
            <>
              <button
                className="cf-btn cf-btn-quiet"
                type="button"
                disabled={busyId === pendingRequest._id}
                onClick={() => actOnRequest(pendingRequest._id, rejectAdjustment)}
              >
                Từ chối
              </button>
              <button
                className="cf-btn cf-btn-primary"
                type="button"
                disabled={busyId === pendingRequest._id}
                onClick={() => actOnRequest(pendingRequest._id, approveAdjustment)}
              >
                Duyệt
              </button>
            </>
          )}
        </section>
      ))}

      <section className="cf-overview-grid">
        {/* ---------- 1 + 2. Số dư và tiền đang dành cho việc gì ---------- */}
        <article className="cf-balance-card">
          <div className="cf-balance-top">
            <div>
              <span className="cf-overline">Tổng số dư quỹ</span>
              <h3>{formatVND(total)}</h3>
            </div>
            <span className="cf-balance-mark"><Icon name="wallet" /></span>
          </div>
          <div className="cf-balance-divider" />

          <span className="cf-overline">Tiền trong quỹ dành cho</span>
          <div className="cf-split-bar" role="img" aria-label={PARTS.map((p) => `${p.label} ${formatVND(bd?.[p.key] ?? 0)}`).join(", ")}>
            {positiveTotal > 0
              ? PARTS.map((p, i) => positive[i] > 0 && <i key={p.key} style={{ width: `${(positive[i] / positiveTotal) * 100}%`, background: p.color }} />)
              : <i className="is-empty" />}
          </div>
          <ul className="cf-split-list">
            {PARTS.map((p) => {
              const v = bd?.[p.key] ?? 0;
              const isLiving = p.key === "balance";
              const warn = isLiving && bd && (v < 0 || bd.low);
              return (
                <li key={p.key} className={warn ? (v < 0 ? "is-bad" : "is-warn") : ""}>
                  <span className="cf-split-name"><i style={{ background: p.color }} />{p.label}</span>
                  <strong>{v < 0 ? `−${formatVND(-v)}` : formatVND(v)}</strong>
                  <small>
                    {isLiving && v < 0
                      ? `Đã tiêu lấn ${formatVND(-v)} sang tiền nhà / tiền giữ hộ`
                      : isLiving && bd?.low
                        ? `Sắp hết (dưới ${formatVND(bd.alertAt)}), nên gọi góp thêm`
                        : p.key === "memberOwed" && bd?.memberOwedCount
                          ? `${bd.memberOwedCount} người · ${p.hint.toLowerCase()}`
                          : p.hint}
                  </small>
                </li>
              );
            })}
          </ul>
          <div className="cf-balance-actions">
            <Link className="cf-btn cf-btn-quiet cf-adjust-button" to="/thanh-toan">
              <Icon name="receipt" /> {isTreasurer ? "Gọi góp / trả chủ nhà" : "Xem khoản cần đóng"}
            </Link>
            {isTreasurer && (
              <button className="cf-btn cf-btn-quiet cf-adjust-button" type="button" onClick={() => setDialog("adjust")}>
                <Icon name="sliders" /> Đối soát số dư
              </button>
            )}
          </div>
        </article>

        {/* ---------- 3. Chuyển tiền vào quỹ (chỉ thông tin NHẬN tiền, không có số dư ngân hàng) ---------- */}
        <article className="cf-wallet-card">
          <header className="cf-section-heading">
            <div>
              <span className="cf-section-icon"><Icon name="qr" /></span>
              <div>
                <h3>Chuyển tiền vào quỹ</h3>
                <p>Tài khoản nhận tiền của thủ quỹ{treasurer ? ` ${treasurer.fullName}` : ""}</p>
              </div>
            </div>
          </header>

          {bank?.account && bankInfo ? (
            <div className="cf-receive">
              <VietQrImage bank={bank} size={168} />
              <div className="cf-receive-info">
                <span className="cf-receive-bank">{bankInfo.name}</span>
                <strong className="cf-receive-account">{bank.account}</strong>
                <span className="cf-receive-holder">{bank.holder}</span>
                <button className="cf-btn cf-btn-quiet" type="button" onClick={copyAccount}>
                  <Icon name={copied ? "shield" : "receipt"} /> {copied ? "Đã chép" : "Chép số tài khoản"}
                </button>
                <small>Đóng tiền nhà, góp sinh hoạt: vào trang Thanh toán để có mã QR kèm đúng số tiền và nội dung.</small>
              </div>
            </div>
          ) : (
            <div className="cf-receive-empty">
              <Icon name="info" />
              <span>
                {isTreasurer
                  ? "Bạn chưa thêm tài khoản nhận tiền. Thêm vào để mọi người quét mã QR chuyển tiền vào quỹ."
                  : "Thủ quỹ chưa thêm tài khoản nhận tiền. Bạn có thể đưa tiền mặt trực tiếp cho thủ quỹ."}
              </span>
            </div>
          )}

          {isTreasurer && (
            <button className="cf-add-account" type="button" onClick={() => setDialog("bank")}>
              <span><Icon name={bank?.account ? "sliders" : "plus"} /> {bank?.account ? "Sửa tài khoản nhận tiền" : "Thêm tài khoản nhận tiền"}</span>
              <Icon name="chevron-right" />
            </button>
          )}
          <div className="cf-wallet-empty-hint">
            <Icon name="shield" /> App chỉ hiện thông tin để nhận tiền, không xem được số dư ngân hàng.
          </div>
        </article>
      </section>

      <section className="cf-history-card">
        <header className="cf-history-header">
          <div>
            <h3>Lịch sử biến động</h3>
            <p>Số dư quỹ theo thời gian.</p>
          </div>
          <div className="cf-history-controls">
            <div className="cf-period-tabs" role="group" aria-label="Khoảng thời gian">
              <button
                className={timeScale === "week" ? "active" : ""}
                type="button"
                aria-pressed={timeScale === "week"}
                onClick={() => changeScale("week")}
              >
                Tuần
              </button>
              <button
                className={timeScale === "month" ? "active" : ""}
                type="button"
                aria-pressed={timeScale === "month"}
                onClick={() => changeScale("month")}
              >
                Tháng
              </button>
            </div>
            <label className="cf-month-picker">
              <Icon name="calendar" />
              <select
                aria-label={timeScale === "week" ? "Chọn tuần" : "Chọn tháng"}
                value={selectedPeriod.id}
                onChange={(event) => setSelectedPeriodId(event.target.value)}
              >
                {periods.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
              <Icon name="chevron" />
            </label>
          </div>
        </header>
        <div className="cf-chart-legend" aria-label="Chú giải">
          <span><i className="cf-dot account" />Số dư quỹ</span>
        </div>
        <div
          className="cf-column-chart"
          role="img"
          aria-label={`${selectedPeriod.label}. ${selectedPeriod.points.map((point) => `${point.label}: ${formatVND(pointValue(point))}`).join("; ")}`}
        >
          <div className="cf-y-axis" aria-hidden="true">
            {chartTicks.map((tick) => <span key={tick}>{formatChartAxis(tick)}</span>)}
          </div>
          <div className="cf-chart-plot">
            <div className="cf-chart-gridlines" aria-hidden="true">
              {chartTicks.map((tick) => <i key={tick} />)}
            </div>
            <div
              className={`cf-columns cf-columns-${timeScale}`}
              style={{ gridTemplateColumns: `repeat(${selectedPeriod.points.length}, minmax(0, 1fr))` }}
            >
              {selectedPeriod.points.map((point) => (
                <div className="cf-time-group" key={point.label} title={point.label}>
                  <div className="cf-time-bars">
                    <div
                      className="cf-time-bar account-bar"
                      title={`${point.label} · Số dư ${formatVND(pointValue(point))}`}
                      style={{ height: `${(pointValue(point) / chartMax) * 100}%` }}
                    />
                  </div>
                  <span className="cf-time-label">{point.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Giao dịch gần nhất ---------- */}
      {recent.length > 0 && (
        <section className="cf-history-card cf-recent">
          <header className="cf-history-header">
            <div>
              <h3>Giao dịch gần nhất</h3>
              <p>Tiền vào và ra khỏi quỹ mới nhất.</p>
            </div>
            <Link className="cf-btn cf-btn-quiet" to="/giao-dich">Xem tất cả</Link>
          </header>
          <ul className="cf-recent-list">
            {recent.map((t) => (
              <li key={t._id}>
                <span className={`cf-recent-icon ${t.type === "IN" ? "is-in" : "is-out"}`}>{t.type === "IN" ? "+" : "−"}</span>
                <span className="cf-recent-main">
                  <strong>{t.type === "IN" && t.member ? `${t.member.fullName} · ${t.description}` : t.description}</strong>
                  <small>{dayTime(t.createdAt)}{t.createdBy ? ` · ${t.createdBy}` : ""}{t.kind === "ADJUSTMENT" ? " · điều chỉnh số dư" : ""}</small>
                </span>
                <strong className={`cf-recent-amount ${t.type === "IN" ? "is-in" : "is-out"}`}>
                  {t.type === "IN" ? "+" : "−"}{formatVND(t.amount)}
                </strong>
              </li>
            ))}
          </ul>
        </section>
      )}

      {dialog === "adjust" && (
        <AdjustmentDialog
          balance={total}
          onClose={() => setDialog("")}
          onSubmit={submitAdjustment}
          onMatched={(message) => { setDialog(""); setNotice(message); }}
        />
      )}
      {dialog === "bank" && me && (
        <BankAccountDialog
          user={{ ...me, bank: bank ? { ...me.bank, ...bank } : me.bank }}
          onClose={() => setDialog("")}
          onSaved={() => {
            setDialog("");
            setReload((n) => n + 1);
            setNotice("Đã lưu tài khoản nhận tiền.");
          }}
        />
      )}
    </div>
  );
}
