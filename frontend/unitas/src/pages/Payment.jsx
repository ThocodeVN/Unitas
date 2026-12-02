import { useEffect, useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import QRCode from "qrcode";
import Icon from "../components/Icon";
import { formatVND } from "../utils/format";
import {
  closeBill,
  confirmPayment,
  createPayment,
  getBill,
  listReimbursements,
  reimburseExpense,
  rejectPayment,
  approvePocket,
  rejectPocket,
  convertBill,
  scanRentBill,
  getBillReceipt,
  saveItems,
  saveSchedule,
  saveSplit,
  createTopup,
  deleteTopup,
  saveLivingAlert,
  payLandlord,
  getLandlordProof,
} from "../services/billApi";
import "../styles/payment.css";
import { PayQrDialog, VietQrImage, BankLine } from "../components/BankQr";
import { Shell } from "../components/ProfileDialogs";
import { noAccent } from "../utils/vietqr";

// Trang Thanh toán: "đóng vào quỹ trước, chi từ quỹ sau" (thủ quỹ đặt khoản cần đóng)

const REMINDER_OPTIONS = [
  { value: 7, label: "Trước 7 ngày" },
  { value: 5, label: "Trước 5 ngày" },
  { value: 3, label: "Trước 3 ngày" },
  { value: 1, label: "Trước 1 ngày" },
  { value: 0, label: "Đúng hạn" },
];

// "2026-11" -> "tháng 11 năm 2026"
function getMonthLabel(period) {
  if (!period) return "";
  const [year, month] = period.split("-").map(Number);
  return new Intl.DateTimeFormat("vi-VN", { month: "long", year: "numeric" }).format(new Date(year, month - 1, 1));
}

function getDateLabel(value) {
  if (!value) return "Chưa đặt hạn";
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("vi-VN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(year, month - 1, day));
}

function getDaysLeft(value) {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  const due = new Date(year, month - 1, day);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  due.setHours(0, 0, 0, 0);
  return Math.round((due - today) / 86_400_000);
}

// Chia đều tổng tiền, phần lẻ cộng dần cho từng người (giống cách máy chủ tính)
function getEqualAmounts(total, count) {
  if (!count) return [];
  const base = Math.floor(total / count);
  let remainder = total - base * count;
  return Array.from({ length: count }, () => {
    const extra = remainder > 0 ? 1 : 0;
    remainder -= extra;
    return base + extra;
  });
}

const timeLabel = (value) =>
  new Date(value).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });

// Trạng thái một dòng (khoản đóng / nợ tháng trước) của người đang xem
const LINE_STATUS = {
  paid: { cls: "is-paid", label: "Đã đóng" },
  pending: { cls: "is-partial", label: "Chờ xác nhận" },
  partial: { cls: "is-partial", label: "Đóng một phần" },
  due: { cls: "is-pending", label: "Chờ đóng" },
  na: { cls: "is-na", label: "Không áp dụng" },
};

function PaymentModal({
  flow,
  amount,
  rows,
  carry,
  roomName,
  transferText,
  monthLabel,
  dueDateLabel,
  daysLeft,
  paymentStatus,
  mustPay,
  outstandingTotal,
  payAmount,
  busy,
  error,
  onClose,
  onContinue,
  onPaid,
  onPayAmountChange,
  treasurerBank,
}) {
  const [qr, setQr] = useState({ text: "", url: "", error: "" });

  useEffect(() => {
    if (flow !== "qr") return undefined;
    let active = true;
    QRCode.toDataURL(transferText, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#171714", light: "#ffffff" },
    })
      .then((dataUrl) => {
        if (active) setQr({ text: transferText, url: dataUrl, error: "" });
      })
      .catch(() => {
        if (active) setQr({ text: transferText, url: "", error: "Chưa tạo được mã QR. Hãy thử lại." });
      });
    return () => {
      active = false;
    };
  }, [flow, transferText]);

  useEffect(() => {
    if (!flow) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [flow, onClose]);

  if (!flow) return null;
  const isBill = flow === "bill";
  const qrReady = qr.text === transferText;
  const payValue = Number(payAmount) || 0;
  const extra = Math.max(0, payValue - outstandingTotal);

  return (
    <div
      className="pay-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className={`pay-dialog${isBill ? " pay-dialog--bill" : " pay-dialog--qr"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pay-dialog-title"
      >
        <header className="pay-dialog-head">
          <span className="pay-dialog-icon"><Icon name={isBill ? "receipt" : "qr"} /></span>
          <button className="pay-close" type="button" aria-label="Đóng" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>

        {isBill ? (
          <>
            <p className="pay-overline">Hóa đơn cá nhân</p>
            <h2 id="pay-dialog-title">{monthLabel}</h2>
            <div className="pay-bill-meta">
              <span className={`pay-status pay-status--${outstandingTotal ? "pending" : "paid"}`}>
                <i />{paymentStatus}
              </span>
              <span>Hạn {dueDateLabel}</span>
              <span>{daysLeft === null ? "Chưa đặt hạn" : daysLeft < 0 ? `Quá hạn ${Math.abs(daysLeft)} ngày` : daysLeft === 0 ? "Đến hạn hôm nay" : `Còn ${daysLeft} ngày`}</span>
            </div>
            <div className="pay-bill-list">
              {rows.length === 0 && <p className="pay-dialog-copy">Thủ quỹ chưa đặt khoản cần đóng cho tháng này.</p>}
              {carry < 0 && (
                <div className="pay-bill-row">
                  <span className="pay-bill-name">
                    <strong>Còn nợ các tháng trước</strong>
                    <small>Chuyển sang từ kỳ trước</small>
                  </span>
                  <span className="pay-bill-paid">{formatVND(-carry)}</span>
                </div>
              )}
              {rows.map((row) => (
                <div className={`pay-bill-row${row.status === "paid" ? " is-paid" : ""}`} key={row.id}>
                  <span className="pay-bill-name">
                    <strong>{row.name}</strong>
                    <small>{row.detail}</small>
                  </span>
                  <span className="pay-bill-paid">
                    {formatVND(row.amount)} · {LINE_STATUS[row.status]?.label || ""}
                  </span>
                </div>
              ))}
              {carry > 0 && (
                <div className="pay-bill-row is-paid">
                  <span className="pay-bill-name">
                    <strong>Đóng dư tháng trước</strong>
                    <small>Được trừ vào tháng này</small>
                  </span>
                  <span className="pay-bill-paid">−{formatVND(carry)}</span>
                </div>
              )}
            </div>
            <div className="pay-modal-total">
              <div><span>Tháng này cần đóng</span><strong>{formatVND(mustPay)}</strong></div>
              <div><span>Còn phải thanh toán</span><strong>{formatVND(outstandingTotal)}</strong></div>
            </div>
            <label className="pay-field-label" htmlFor="pay-amount">Số tiền đóng đợt này</label>
            <div className="pay-bill-amount pay-bill-amount--wide">
              <input
                id="pay-amount"
                type="number"
                min="1"
                step="1"
                value={payAmount}
                onChange={(event) => onPayAmountChange(event.target.value)}
              />
              <span>₫</span>
            </div>
            <p className="pay-dialog-copy">
              {extra > 0
                ? `Bạn đóng dư ${formatVND(extra)}: phần dư sẽ được trừ vào tháng sau.`
                : payValue > 0 && payValue < outstandingTotal
                  ? `Đóng trước một phần, còn lại ${formatVND(outstandingTotal - payValue)} đóng sau.`
                  : "Có thể đóng một phần hoặc đóng dư; phần dư được trừ vào tháng sau."}
            </p>
            <div className="pay-dialog-actions">
              <button className="pay-button pay-button--quiet" type="button" onClick={onClose}>Đóng</button>
              <button className="pay-button pay-button--primary" type="button" disabled={payValue <= 0} onClick={onContinue}>
                Tiếp tục thanh toán
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="pay-overline">Thanh toán cho thủ quỹ</p>
            <h2 id="pay-dialog-title">Quét mã QR để thanh toán</h2>
            <p className="pay-dialog-copy">Hạn thanh toán: {dueDateLabel}</p>
            <div className="pay-qr-amount">{formatVND(amount)}</div>
            {treasurerBank ? (
              <>
                {/* Mã VietQR thật của thủ quỹ: quét bằng app ngân hàng là đủ số tài khoản, số tiền, nội dung */}
                <div className="pay-qr-frame">
                  <VietQrImage bank={treasurerBank} amount={amount} note={transferText} size={186} />
                </div>
                <div className="pay-qr-caption">
                  <BankLine bank={treasurerBank} />
                  <span>Nội dung: {transferText}</span>
                </div>
                <div className="pay-demo-warning">
                  Mở app ngân hàng, quét mã để chuyển, rồi bấm “Tôi đã thanh toán”. Tiền vào quỹ sau khi thủ quỹ xác nhận số tiền thật đã nhận.
                </div>
              </>
            ) : (
              <>
                <div className="pay-qr-frame">
                  {qrReady && qr.url ? <img src={qr.url} alt="Mã QR nội dung thanh toán" /> : <span>{(qrReady && qr.error) || "Đang tạo mã QR…"}</span>}
                </div>
                <div className="pay-qr-caption">
                  <strong>{roomName}</strong>
                  <span>Nội dung: {transferText}</span>
                </div>
                <div className="pay-demo-warning">
                  Thủ quỹ chưa thêm tài khoản nhận tiền nên mã QR chỉ có nội dung chuyển khoản. Hãy chuyển khoản hoặc đưa tiền mặt
                  cho thủ quỹ, rồi bấm “Tôi đã thanh toán”. (Thủ quỹ thêm tài khoản ở menu tài khoản → “Tài khoản nhận tiền”.)
                </div>
              </>
            )}
            {error && <div className="pay-demo-warning" role="alert">{error}</div>}
            <div className="pay-dialog-actions">
              <button className="pay-button pay-button--quiet" type="button" onClick={onClose}>Đóng</button>
              <button className="pay-button pay-button--primary" type="button" disabled={busy} onClick={onPaid}>
                {busy ? "Đang gửi…" : "Tôi đã thanh toán"}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}


function ScheduleModal({
  open,
  deadline,
  reminders,
  repeatMonthly,
  busy,
  error,
  onDeadlineChange,
  onToggleReminder,
  onRepeatChange,
  onSave,
  onClose,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="pay-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="pay-dialog pay-dialog--schedule"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pay-schedule-title"
      >
        <header className="pay-dialog-head">
          <span className="pay-dialog-icon"><Icon name="calendar" /></span>
          <button className="pay-close" type="button" aria-label="Đóng" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>

        <p className="pay-overline">Cài đặt nhắc phí</p>
        <h2 id="pay-schedule-title">Lịch hẹn thanh toán</h2>
        <p className="pay-dialog-copy">Đặt hạn đóng và chọn thời điểm nhắc các thành viên trong phòng.</p>

        <div className="pay-schedule-settings">
          <div className="pay-deadline-row">
            <label className="pay-field-label" htmlFor="pay-deadline">Hạn thanh toán</label>
            <input
              className="pay-date-input"
              id="pay-deadline"
              type="date"
              value={deadline}
              onChange={(event) => onDeadlineChange(event.target.value)}
            />
          </div>

          <div className="pay-schedule-reminders">
            <div className="pay-reminder-label">
              <span>Nhắc thành viên</span>
              <small>Người chưa đóng nhận thông báo trên chuông vào các mốc đã chọn</small>
            </div>
            <div className="pay-reminder-options">
              {REMINDER_OPTIONS.map((option) => (
                <button
                  className={`pay-reminder-chip${reminders.includes(option.value) ? " is-selected" : ""}`}
                  type="button"
                  key={option.value}
                  aria-pressed={reminders.includes(option.value)}
                  onClick={() => onToggleReminder(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <label className="pay-repeat-row">
            <span className="pay-repeat-copy">
              <strong>Lặp lại hàng tháng</strong>
              <small>Tự tạo lịch cho kỳ thanh toán tiếp theo.</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={repeatMonthly}
              onChange={(event) => onRepeatChange(event.target.checked)}
            />
          </label>
        </div>

        {error && <div className="pay-demo-warning" role="alert">{error}</div>}

        <div className="pay-schedule-footer">
          <button className="pay-button pay-button--primary" type="button" disabled={busy} onClick={onSave}>
            {busy ? "Đang lưu…" : "Lưu lịch thanh toán"}
          </button>
        </div>
      </section>
    </div>
  );
}

// Thủ quỹ xác nhận / từ chối các lần thành viên báo đã đóng.
// Xác nhận theo SỐ TIỀN THẬT đã nhận (sửa được nếu khác số thành viên báo)
function PendingPayments({ payments, period, onUpdated, onNotice }) {
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [actual, setActual] = useState({}); // paymentId -> số tiền thực nhận đang nhập
  const pending = payments.filter((p) => p.status === "PENDING");
  if (!pending.length) return null;

  const act = async (id, action, message) => {
    setBusyId(id);
    setError("");
    try {
      const { bill } = await action();
      onUpdated(bill);
      onNotice(message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId("");
    }
  };

  const confirm = (p, source) => {
    const value = actual[p._id] === undefined || actual[p._id] === "" ? p.amount : Number(actual[p._id]);
    if (!Number.isInteger(value) || value <= 0) {
      setError("Số tiền thực nhận phải là số nguyên lớn hơn 0.");
      return;
    }
    act(p._id, () => confirmPayment(period, p._id, source, value), `Đã nhận ${formatVND(value)} từ ${p.user.fullName}, tiền đã vào quỹ`);
  };

  return (
    <section className="pay-card pay-confirm-card">
      <header className="pay-section-head">
        <span className="pay-section-icon"><Icon name="clock" /></span>
        <div>
          <h3>Chờ xác nhận ({pending.length})</h3>
          <p>Kiểm tra số tiền thật đã nhận (sửa nếu khác số thành viên báo), rồi xác nhận để cộng vào quỹ.</p>
        </div>
      </header>
      {error && <div className="pay-demo-warning" role="alert">{error}</div>}
      <ul className="pay-confirm-list">
        {pending.map((p) => (
          <li className="pay-confirm-row" key={p._id}>
            <span className="pay-confirm-who">
              <strong>{p.user.fullName}</strong>
              <small>Báo đóng {formatVND(p.amount)} lúc {timeLabel(p.createdAt)}{p.note ? ` · ${p.note}` : ""}</small>
            </span>
            <label className="pay-bill-amount pay-confirm-actual">
              <span className="pay-sr-only">Số tiền thực nhận từ {p.user.fullName}</span>
              <input
                type="number"
                min="1"
                step="1"
                value={actual[p._id] ?? p.amount}
                onChange={(event) => setActual((a) => ({ ...a, [p._id]: event.target.value }))}
              />
              <span>₫</span>
            </label>
            <span className="pay-confirm-actions">
              <button
                className="pay-button pay-button--quiet"
                type="button"
                disabled={busyId === p._id}
                onClick={() => act(p._id, () => rejectPayment(period, p._id), `Đã báo ${p.user.fullName} là chưa nhận được tiền`)}
              >
                Chưa nhận
              </button>
              <button className="pay-button pay-button--primary" type="button" disabled={busyId === p._id} onClick={() => confirm(p, "ACCOUNT")}>
                Đã nhận
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// Thủ quỹ đặt / điều chỉnh các khoản cần đóng của kỳ
// Khoản cố định tự chép sang tháng sau; khoản "thay đổi hằng tháng" (điện, nước) để trống chờ nhập
const ITEM_TEMPLATES = [
  { name: "Tiền phòng", amount: 0 },
  { name: "Tiền điện", amount: 0, variable: true },
  { name: "Tiền nước", amount: 0, variable: true },
  { name: "Internet", amount: 0 },
  { name: "Phí vệ sinh", amount: 0 },
];
let draftSeq = 0;
const draftRow = (item) => ({
  key: `r${++draftSeq}`,
  name: item.name,
  amount: item.variable && !item.amount ? "" : String(item.amount ?? ""),
  perPerson: Boolean(item.perPerson),
  variable: Boolean(item.variable),
});
const looseName = (s) => noAccent(s).toLowerCase().replace(/^tien\s+/, "").replace(/\s+/g, " ").trim();

// Ảnh chụp -> JPEG thu nhỏ (gửi đi đọc và lưu kèm kỳ)
function shrinkImage(file, maxSide = 1600, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Không đọc được ảnh này"));
    };
    img.src = url;
  });
}

function ItemsEditor({ bill, memberCount, onSaved, onCancel }) {
  const [rows, setRows] = useState(() => (bill.items.length ? bill.items : []).map(draftRow));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scan, setScan] = useState({ busy: false, note: "", image: "" }); // ảnh phiếu thu vừa quét (lưu kèm kỳ)

  // Quét phiếu thu của chủ nhà: điền số tiền vào khoản cùng tên, khoản mới thì thêm dòng
  const scanBill = async (file) => {
    if (!file) return;
    setScan({ busy: true, note: "", image: "" });
    setError("");
    try {
      let image = await shrinkImage(file);
      if (image.length > 850_000) image = await shrinkImage(file, 1200, 0.6);
      const ocrImage = await shrinkImage(file, 2200, 0.9).catch(() => image);
      const { items, total, engine } = await scanRentBill(bill.period, image, ocrImage);
      setRows((list) => {
        const next = [...list];
        for (const it of items) {
          const i = next.findIndex((r) => looseName(r.name) === looseName(it.name));
          if (i >= 0) next[i] = { ...next[i], amount: String(it.amount), variable: next[i].variable || it.variable };
          else next.push(draftRow({ name: it.name, amount: it.amount, variable: it.variable }));
        }
        return next;
      });
      const sumRead = items.reduce((s, it) => s + it.amount, 0);
      const mismatch = total && Math.abs(total - sumRead) >= 1000;
      setScan({
        busy: false,
        image,
        note:
          `${engine === "ai" ? "AI" : "Chế độ miễn phí"} đã đọc ${items.length} khoản, cộng lại ${formatVND(sumRead)}` +
          (total ? `; phiếu ghi tổng ${formatVND(total)}` : "") +
          (mismatch ? ". Lệch với tổng trên phiếu, hãy so lại từng khoản!" : ". Kiểm tra lại rồi lưu. Ảnh phiếu sẽ được lưu kèm kỳ."),
      });
    } catch (err) {
      setScan({ busy: false, note: "", image: "" });
      setError(err.message);
    }
  };

  const total = rows.reduce((s, r) => s + (Number(r.amount) || 0) * (r.perPerson ? memberCount : 1), 0);
  const setRow = (key, patch) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const unused = ITEM_TEMPLATES.filter((t) => !rows.some((r) => r.name.trim().toLowerCase() === t.name.toLowerCase()));

  const save = async () => {
    setError("");
    const items = rows
      .filter((r) => r.name.trim() || r.amount !== "")
      .map((r) => ({ name: r.name.trim(), amount: Number(r.amount || 0), perPerson: r.perPerson, variable: r.variable }));
    if (items.some((i) => !i.name)) return setError("Khoản nào cũng cần có tên.");
    if (items.some((i) => !Number.isInteger(i.amount) || i.amount < 0)) return setError("Số tiền phải là số nguyên không âm.");
    if (bill.closed && !reason.trim()) return setError("Kỳ đã chốt: hãy ghi lý do điều chỉnh để cả phòng biết.");
    setBusy(true);
    try {
      const { bill: data } = await saveItems(bill.period, {
        items,
        reason: reason.trim(),
        ...(scan.image ? { receiptImage: scan.image } : {}),
      });
      onSaved(data, bill.closed);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const groupDigits = (v) => (v === "" ? "" : Number(v).toLocaleString("vi-VN"));

  return (
    <div className="pay-items-editor ie">
      <label className={`ie-scan${scan.busy ? " is-busy" : ""}${scan.image ? " has-image" : ""}`}>
        {scan.image ? (
          <img className="ie-scan-thumb" src={scan.image} alt="Phiếu thu vừa quét" />
        ) : (
          <span className="ie-scan-icon"><Icon name="receipt" /></span>
        )}
        <span className="ie-scan-text">
          <strong>{scan.busy ? "Đang đọc phiếu thu…" : scan.image ? "Quét lại phiếu khác" : "Quét phiếu thu của chủ nhà"}</strong>
          <small>{scan.note || "Chụp phiếu hoặc ảnh tin nhắn chủ nhà, app tự điền từng khoản."}</small>
        </span>
        <input type="file" accept="image/*" hidden disabled={scan.busy} onChange={(e) => scanBill(e.target.files?.[0])} />
      </label>

      <div className="ie-list">
        {rows.length === 0 && <p className="ie-empty">Chưa có khoản nào. Quét phiếu thu hoặc thêm nhanh bên dưới.</p>}
        {rows.map((r) => (
          <div className={`ie-row${r.variable && !Number(r.amount) ? " is-blank" : ""}`} key={r.key}>
            <input
              className="ie-name"
              value={r.name}
              maxLength={40}
              placeholder="Tên khoản"
              aria-label="Tên khoản"
              onChange={(e) => setRow(r.key, { name: e.target.value })}
            />
            <label className="ie-amount">
              <span className="pay-sr-only">Số tiền {r.name}</span>
              <input
                inputMode="numeric"
                value={groupDigits(r.amount)}
                placeholder={r.variable ? "Nhập tháng này" : "0"}
                onChange={(e) => setRow(r.key, { amount: e.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "") })}
              />
              <span>₫</span>
            </label>
            <div className="ie-tags">
              <button
                type="button"
                className={`ie-tag${r.variable ? " is-on" : ""}`}
                aria-pressed={r.variable}
                title="Tháng sau giữ tên khoản nhưng để trống số tiền để nhập lại (điện, nước)"
                onClick={() => setRow(r.key, { variable: !r.variable })}
              >
                Hằng tháng
              </button>
              <button
                type="button"
                className={`ie-tag${r.perPerson ? " is-on" : ""}`}
                aria-pressed={r.perPerson}
                title="Mỗi thành viên đóng đúng số này"
                onClick={() => setRow(r.key, { perPerson: !r.perPerson })}
              >
                Mỗi người
              </button>
            </div>
            <button className="ie-remove" type="button" aria-label={`Bỏ khoản ${r.name}`} onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}>
              <Icon name="close" />
            </button>
          </div>
        ))}
      </div>

      <div className="ie-quick">
        {unused.map((t) => (
          <button key={t.name} className="ie-chip" type="button" onClick={() => setRows((list) => [...list, draftRow(t)])}>
            <Icon name="plus" /> {t.name}
          </button>
        ))}
        <button className="ie-chip" type="button" onClick={() => setRows((list) => [...list, draftRow({ name: "", amount: "" })])}>
          <Icon name="plus" /> Khoản khác
        </button>
      </div>

      <div className="ie-total">
        <span>Tổng cả phòng</span>
        <strong>{formatVND(total)}</strong>
      </div>
      <p className="ie-hint">
        <b>Hằng tháng</b>: tháng sau chỉ cần nhập lại số tiền (điện, nước). <b>Mỗi người</b>: ai cũng đóng đúng số đó.
        Các khoản khác là tổng cả phòng, chia theo cách chia bên dưới.
      </p>
      {bill.closed && (
        <div className="pay-close-note">
          <Icon name="info" />
          <span>
            Sửa số tiền là <b>thay số cũ</b>: ai đã đóng chỉ đóng thêm <b>phần chênh lệch</b> (150.000 → 400.000 thì đóng thêm 250.000).
          </span>
        </div>
      )}
      {bill.closed && (
        <>
          <label className="pay-field-label" htmlFor="pay-items-reason">Lý do điều chỉnh (bắt buộc vì kỳ đã chốt)</label>
          <textarea
            id="pay-items-reason"
            className="pay-items-reason"
            rows="2"
            maxLength={200}
            placeholder="VD: Chủ nhà tăng giá phòng từ tháng này"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </>
      )}
      {error && <div className="pay-demo-warning" role="alert">{error}</div>}
      <div className="pay-dialog-actions">
        <button className="pay-button pay-button--quiet" type="button" onClick={onCancel}>Hủy</button>
        <button className="pay-button pay-button--primary" type="button" disabled={busy} onClick={save}>
          {busy ? "Đang lưu…" : bill.closed ? "Lưu điều chỉnh và báo cả phòng" : "Lưu khoản đóng"}
        </button>
      </div>
    </div>
  );
}

// Ô nhập số tiền có dấu chấm nghìn (giá trị là chuỗi chữ số)
function MoneyInput({ id, value, onChange, autoFocus }) {
  return (
    <label className="ie-amount pay2-money">
      <input
        id={id}
        inputMode="numeric"
        autoFocus={autoFocus}
        value={value === "" ? "" : Number(value).toLocaleString("vi-VN")}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, ""))}
      />
      <span>₫</span>
    </label>
  );
}

// Thủ quỹ gọi góp quỹ sinh hoạt: mỗi người góp bao nhiêu (có hiệu lực ngay, mọi người được báo)
const TOPUP_QUICK = [100_000, 200_000, 300_000, 500_000];
function TopupDialog({ period, memberCount, round, onClose, onDone }) {
  const [amount, setAmount] = useState("200000");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = Number(amount) || 0;
  const submit = async (e) => {
    e.preventDefault();
    if (!value) return setError("Nhập số tiền mỗi người góp.");
    setBusy(true);
    setError("");
    try {
      const { bill } = await createTopup(period, value, note.trim());
      onDone(bill, value);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Shell id="pay-topup-title" title={`Gọi góp quỹ sinh hoạt · đợt ${round}`} subtitle="Mọi người được báo ngay và đóng như tiền nhà (có mã QR)." busy={busy} onClose={onClose}>
      <form className="pf-body" onSubmit={submit} noValidate>
        <div className="pay2-dialog">
          <label className="pay2-dialog-label" htmlFor="pay-topup-amount">Mỗi người góp</label>
          <MoneyInput id="pay-topup-amount" value={amount} onChange={setAmount} autoFocus />
          <div className="ie-quick">
            {TOPUP_QUICK.map((v) => (
              <button key={v} type="button" className={`ie-tag${value === v ? " is-on" : ""}`} onClick={() => setAmount(String(v))}>
                {formatVND(v)}
              </button>
            ))}
          </div>
          <label className="pay2-dialog-label" htmlFor="pay-topup-note">Ghi chú <span>· không bắt buộc</span></label>
          <input id="pay-topup-note" className="pay2-dialog-input" maxLength={100} placeholder="VD: đi chợ tuần 2" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="ie-total">
            <span>Cả phòng ({memberCount} người)</span>
            <strong>{formatVND(value * memberCount)}</strong>
          </div>
          {error && <div className="pay-demo-warning" role="alert">{error}</div>}
        </div>
        <footer className="pf-foot">
          <button className="pf-btn pf-btn--ghost" type="button" disabled={busy} onClick={onClose}>Hủy</button>
          <button className="pf-btn" type="submit" disabled={busy || !value}>{busy ? "Đang gửi…" : "Gọi góp và báo cả phòng"}</button>
        </footer>
      </form>
    </Shell>
  );
}

// Thủ quỹ ghi đã trả tiền nhà cho chủ trọ, kèm ảnh hóa đơn / chuyển khoản để cả phòng xem
const LANDLORD_SOURCES = [
  { value: "ACCOUNT", label: "Tiền quỹ", hint: "Quỹ chung trừ ngay" },
  { value: "MEMBER", label: "Tiền túi của tôi", hint: "Bạn ứng trước, quỹ trả lại sau" },
];
function LandlordDialog({ period, monthLabel, rentTotal, onClose, onDone }) {
  const [amount, setAmount] = useState(String(rentTotal || ""));
  const [source, setSource] = useState("ACCOUNT");
  const [image, setImage] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value = Number(amount) || 0;
  const pick = async (file) => {
    if (!file) return;
    setError("");
    try {
      let img = await shrinkImage(file);
      if (img.length > 850_000) img = await shrinkImage(file, 1200, 0.6);
      setImage(img);
    } catch (err) {
      setError(err.message);
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    if (!value) return setError("Nhập số tiền đã trả chủ nhà.");
    if (!image) return setError("Chụp hóa đơn hoặc ảnh chuyển khoản để cả phòng xem.");
    setBusy(true);
    setError("");
    try {
      const { bill } = await payLandlord(period, { amount: value, source, image, note: note.trim() });
      onDone(bill);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Shell id="pay-landlord-title" title={`Đã trả chủ nhà · ${monthLabel}`} subtitle="Quỹ tự trừ số tiền này, cả phòng được báo và xem được hóa đơn." busy={busy} onClose={onClose}>
      <form className="pf-body" onSubmit={submit} noValidate>
        <div className="pay2-dialog">
          <label className={`ie-scan${image ? " has-image" : ""}`}>
            {image ? <img className="ie-scan-thumb" src={image} alt="Hóa đơn trả chủ nhà" /> : <span className="ie-scan-icon"><Icon name="receipt" /></span>}
            <span className="ie-scan-text">
              <strong>{image ? "Đổi ảnh khác" : "Chụp hóa đơn / ảnh chuyển khoản"}</strong>
              <small>{image ? "Ảnh này sẽ hiện cho cả phòng xem." : "Bắt buộc, để mọi người biết tiền nhà đã được trả."}</small>
            </span>
            <input type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
          </label>
          <label className="pay2-dialog-label" htmlFor="pay-landlord-amount">Số tiền đã trả</label>
          <MoneyInput id="pay-landlord-amount" value={amount} onChange={setAmount} />
          {value > 0 && value !== rentTotal && (
            <small className="pay2-dialog-hint">Khác tổng tiền nhà {formatVND(rentTotal)}, ghi chú lý do bên dưới cho cả phòng hiểu.</small>
          )}
          <span className="pay2-dialog-label">Trả bằng</span>
          <div className="pay2-choices pay2-choices--two" role="radiogroup">
            {LANDLORD_SOURCES.map((s) => (
              <button
                key={s.value}
                type="button"
                role="radio"
                aria-checked={source === s.value}
                className={`pay2-choice${source === s.value ? " is-on" : ""}`}
                onClick={() => setSource(s.value)}
              >
                <strong>{s.label}</strong>
                <small>{s.hint}</small>
              </button>
            ))}
          </div>
          <label className="pay2-dialog-label" htmlFor="pay-landlord-note">Ghi chú <span>· không bắt buộc</span></label>
          <input id="pay-landlord-note" className="pay2-dialog-input" maxLength={200} placeholder="VD: chủ nhà giảm 50k tiền nước" value={note} onChange={(e) => setNote(e.target.value)} />
          {error && <div className="pay-demo-warning" role="alert">{error}</div>}
        </div>
        <footer className="pf-foot">
          <button className="pf-btn pf-btn--ghost" type="button" disabled={busy} onClick={onClose}>Hủy</button>
          <button className="pf-btn" type="submit" disabled={busy || !value || !image}>{busy ? "Đang lưu…" : "Xác nhận đã trả"}</button>
        </footer>
      </form>
    </Shell>
  );
}

// "2026-11" + n tháng -> "YYYY-MM"
function shiftPeriod(period, n) {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const thisPeriod = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date()).slice(0, 7);
const dayLabel = (value) => new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit" }).format(new Date(value));

// Khoản chi bằng tiền túi mà quỹ chưa hoàn. Thủ quỹ thấy cả phòng và bấm hoàn; thành viên thấy của mình
function Reimbursements({ isTreasurer, reload, onNotice, onCount }) {
  const [qrFor, setQrFor] = useState(null); // { item, mode: "approve" | "pay" } khi đang mở mã QR để chuyển khoản
  const [data, setData] = useState(null);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    listReimbursements()
      .then((d) => {
        if (!active) return;
        setData(d);
        // Báo cho trang số khoản thủ quỹ còn phải xử lý (chờ duyệt + chờ trả lại)
        onCount?.(isTreasurer ? (d.pending?.length || 0) + (d.toRefund?.length || 0) : 0);
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload, tick, isTreasurer, onCount]);

  const pending = data?.pending || [];
  const toRefund = data?.toRefund || [];
  const offsetting = data?.offsetting || [];
  const rejected = data?.rejected || [];
  const recent = data?.recent || [];
  const hasWork = pending.length || toRefund.length;
  if (!data || (!hasWork && !offsetting.length && !rejected.length && !recent.length)) return null;

  const act = async (item, action, message) => {
    setBusyId(item._id);
    setError("");
    try {
      await action();
      onNotice(message);
      setTick((n) => n + 1);
    } catch (err) {
      setError(err.message);
      setTick((n) => n + 1);
    } finally {
      setBusyId("");
    }
  };
  const approve = (item, mode, source) =>
    act(
      item,
      () => approvePocket(item._id, mode, source),
      mode === "refund"
        ? `Đã duyệt và trả lại ${formatVND(item.amount)} cho ${item.paidBy.fullName}`
        : `Đã duyệt ${formatVND(item.amount)} của ${item.paidBy.fullName}, trừ vào tháng sau`,
    );
  const reject = (item) => {
    const note = window.prompt(`Lý do chưa duyệt khoản "${item.title}" (${formatVND(item.amount)})?`) || "";
    if (!note.trim()) return;
    act(item, () => rejectPocket(item._id, note.trim()), `Đã báo ${item.paidBy.fullName} sửa lại khoản "${item.title}"`);
  };
  const payBack = (item, source) =>
    act(item, () => reimburseExpense(item._id, source), `Đã trả lại ${formatVND(item.amount)} cho ${item.paidBy.fullName}`);

  const who = (item) => (isTreasurer ? item.paidBy.fullName : item.title);
  // Sau khi thủ quỹ quét mã QR và chuyển xong: ghi nhận (duyệt & trả lại, hoặc trả lại)
  const finishTransfer = () => {
    const { item, mode } = qrFor;
    setQrFor(null);
    if (mode === "approve") approve(item, "refund", "ACCOUNT");
    else payBack(item, "ACCOUNT");
  };
  const meta = (item, text) => `${isTreasurer ? `${item.title} · ` : ""}${text}`;
  const wantsNow = (item) => item.refundPreference === "NOW";

  return (
    <section className="pay-card pay-confirm-card">
      <header className="pay-section-head">
        <span className="pay-section-icon"><Icon name="swap" /></span>
        <div>
          <h3>
            {isTreasurer ? "Khoản trả trước của thành viên" : "Khoản bạn trả trước"}
            {data.totalOwed > 0 && ` · quỹ đang nợ ${formatVND(data.totalOwed)}`}
          </h3>
          <p>
            {isTreasurer
              ? "Thành viên tự trả tiền cho việc chung. Duyệt rồi trả lại ngay, hoặc để tự trừ vào tiền đóng tháng sau."
              : "Thủ quỹ duyệt rồi trả lại cho bạn, hoặc tự trừ vào tiền đóng tháng sau."}
          </p>
        </div>
      </header>
      {error && <div className="pay-demo-warning" role="alert">{error}</div>}
      <ul className="pay-confirm-list">
        {pending.map((item) => (
          <li className="pay-confirm-row" key={item._id}>
            <span className="pay-confirm-who">
              <strong>{who(item)}</strong>
              <small>
                {meta(item, `${item.category} · chi ngày ${dayLabel(item.date)}`)} · muốn {wantsNow(item) ? "được trả lại ngay" : "trừ tháng sau"}
                {item.hasReceipt ? " · có ảnh hóa đơn" : " · không có ảnh hóa đơn"}
              </small>
            </span>
            <strong className="pay-confirm-amount">{formatVND(item.amount)}</strong>
            {isTreasurer ? (
              <span className="pay-confirm-actions">
                <button className="pay-button pay-button--quiet" type="button" disabled={busyId === item._id} onClick={() => reject(item)}>
                  Từ chối
                </button>
                <button
                  className={`pay-button ${wantsNow(item) ? "pay-button--quiet" : "pay-button--primary"}`}
                  type="button"
                  disabled={busyId === item._id}
                  onClick={() => approve(item, "offset")}
                >
                  Duyệt, trừ tháng sau
                </button>
                <button
                  className={`pay-button ${wantsNow(item) ? "pay-button--primary" : "pay-button--quiet"}`}
                  type="button"
                  disabled={busyId === item._id}
                  onClick={() => setQrFor({ item, mode: "approve" })}
                >
                  Duyệt & trả lại ngay
                </button>
              </span>
            ) : (
              <span className="pay-member-status is-partial"><i />Chờ duyệt</span>
            )}
          </li>
        ))}
        {toRefund.map((item) => (
          <li className="pay-confirm-row" key={item._id}>
            <span className="pay-confirm-who">
              <strong>{who(item)}</strong>
              <small>{meta(item, "đã duyệt · muốn được trả lại ngay")}</small>
            </span>
            <strong className="pay-confirm-amount">{formatVND(item.amount)}</strong>
            {isTreasurer ? (
              <span className="pay-confirm-actions">
                <button className="pay-button pay-button--primary" type="button" disabled={busyId === item._id} onClick={() => setQrFor({ item, mode: "pay" })}>
                  Trả lại
                </button>
              </span>
            ) : (
              <span className="pay-member-status is-partial"><i />Chờ trả lại</span>
            )}
          </li>
        ))}
        {rejected.map((item) => (
          <li className="pay-confirm-row" key={item._id}>
            <span className="pay-confirm-who">
              <strong>{who(item)}</strong>
              <small>{meta(item, `chưa được duyệt: ${item.rejectNote || "không rõ lý do"}`)}</small>
            </span>
            <strong className="pay-confirm-amount">{formatVND(item.amount)}</strong>
            <span className="pay-member-status is-pending"><i />Bị từ chối</span>
          </li>
        ))}
      </ul>

      {qrFor && (
        <PayQrDialog
          title={`Chuyển trả ${qrFor.item.paidBy.fullName}`}
          subtitle={`Khoản trả trước "${qrFor.item.title}"`}
          bank={qrFor.item.paidBy.bank}
          amount={qrFor.item.amount}
          note={`Unitas tra lai ${qrFor.item.title}`}
          onClose={() => setQrFor(null)}
        >
          <div className="pf-foot">
            <button className="pf-btn pf-btn--ghost" type="button" onClick={() => setQrFor(null)}>
              Để sau
            </button>
            <button className="pf-btn" type="button" onClick={finishTransfer}>
              {qrFor.item.paidBy.bank ? "Tôi đã chuyển xong" : "Đã chuyển bằng cách khác"}
            </button>
          </div>
        </PayQrDialog>
      )}

      {(offsetting.length > 0 || recent.length > 0) && (
        <details className="pay-history">
          <summary>
            Đã xử lý: {offsetting.length} khoản sẽ trừ tháng sau · {recent.length} khoản đã trả lại
          </summary>
          <ul className="pay-confirm-list">
            {offsetting.map((item) => (
              <li className="pay-confirm-row is-done" key={item._id}>
                <span className="pay-confirm-who">
                  <strong>{who(item)}</strong>
                  <small>{meta(item, "đã duyệt · tự trừ vào tiền đóng tháng sau")}</small>
                </span>
                <strong className="pay-confirm-amount">{formatVND(item.amount)}</strong>
                {isTreasurer ? (
                  <span className="pay-confirm-actions">
                    <button className="pay-button pay-button--quiet" type="button" disabled={busyId === item._id} onClick={() => setQrFor({ item, mode: "pay" })}>
                      Trả lại ngay
                    </button>
                  </span>
                ) : (
                  <span className="pay-member-status is-paid"><i />Trừ tháng sau</span>
                )}
              </li>
            ))}
            {recent.slice(0, 10).map((item) => (
              <li className="pay-confirm-row is-done" key={item._id}>
                <span className="pay-confirm-who">
                  <strong>{who(item)}</strong>
                  <small>{meta(item, `trả lại ngày ${dayLabel(item.reimbursedAt)}`)}</small>
                </span>
                <strong className="pay-confirm-amount">{formatVND(item.amount)}</strong>
                <span className="pay-member-status is-paid"><i />Đã trả lại</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export default function Payment() {
  const { me, room, isTreasurer } = useOutletContext();
  const [bill, setBill] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState("");
  const [viewPeriod, setViewPeriod] = useState(thisPeriod);
  const [closeBusy, setCloseBusy] = useState(false);
  const [editingItems, setEditingItems] = useState(false);
  const [receiptView, setReceiptView] = useState(""); // ảnh phiếu thu đang mở xem
  const [receiptTitle, setReceiptTitle] = useState({ title: "", subtitle: "" });
  const [topupOpen, setTopupOpen] = useState(false); // hộp "Gọi góp thêm"
  const [landlordOpen, setLandlordOpen] = useState(false); // hộp "Đã trả chủ nhà"
  const [pocketCount, setPocketCount] = useState(0); // khoản trả trước thủ quỹ còn phải duyệt / trả lại
  const [scheduleDraft, setScheduleDraft] = useState(null); // { dueDate, reminders, repeatMonthly }
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduleError, setScheduleError] = useState("");

  const [splitDraft, setSplitDraft] = useState(null); // { mode, amounts: { userId: value } } khi đang sửa
  const [splitBusy, setSplitBusy] = useState(false);

  const [paymentFlow, setPaymentFlow] = useState(null);
  const [payAmount, setPayAmount] = useState("");
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState("");

  useEffect(() => {
    let active = true;
    getBill(viewPeriod)
      .then(({ bill: data }) => {
        if (!active) return;
        setBill(data);
        setSplitDraft(null);
        setEditingItems(false);
        setLoadError("");
      })
      .catch((err) => active && setLoadError(err.message));
    return () => {
      active = false;
    };
  }, [reload, viewPeriod]);

  useEffect(() => {
    if (!notice) return undefined;
    const timeout = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const members = useMemo(
    () => (bill?.members || []).map((m) => ({
      id: String(m.userId),
      name: m.fullName || m.username || "Thành viên",
      role: m.role,
      isCurrent: m.isMe,
      row: m,
    })),
    [bill],
  );
  const fees = useMemo(
    () => (bill?.fees || []).map((f) => ({
      ...f,
      detail: f.perPerson ? `${formatVND(f.unitAmount)} mỗi người` : "Chia cho cả phòng",
    })),
    [bill],
  );
  const feeTotal = bill?.feeTotal || 0;
  const sharedTotal = bill?.sharedTotal || 0;
  const period = bill?.period;
  const monthLabel = getMonthLabel(period);
  const currentMember = members.find((m) => m.isCurrent);

  // ----- Cách chia (chỉ cho các khoản chung) -----
  const splitMode = splitDraft?.mode ?? bill?.splitMode ?? "equal";
  const defaultAmounts = useMemo(() => getEqualAmounts(sharedTotal, members.length), [sharedTotal, members.length]);
  const manualValue = (member, index) =>
    splitDraft?.amounts?.[member.id] ?? bill?.manualShares?.[member.id] ?? defaultAmounts[index] ?? 0;
  const contributionValues = members.map((member, index) => {
    const value = manualValue(member, index);
    if (String(value).trim() === "") return null;
    const amount = Number(value);
    return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
  });
  const contributionTotal = contributionValues.reduce((sum, value) => sum + (value ?? 0), 0);
  const contributionTotalValid = contributionValues.every((value) => value !== null) && contributionTotal === sharedTotal;
  const hasInvalidContribution = contributionValues.some((value) => value === null);

  // ----- Hóa đơn của người đang xem -----
  const myRow = currentMember?.row;
  const invoiceRows = fees
    .map((fee) => ({
      ...fee,
      amount: myRow?.perFee?.[fee.id] || 0,
      status: myRow?.feeStatus?.[fee.id] || "due",
    }))
    .filter((row) => row.amount > 0);
  const amountDue = myRow?.remaining || 0;
  const pendingTotal = myRow?.pending || 0;
  const mustPay = myRow?.mustPay || 0;
  const daysLeft = getDaysLeft(bill?.dueDate);
  const dueDateLabel = getDateLabel(bill?.dueDate);
  const paymentStatus = !bill?.closed
    ? "Chưa chốt"
    : amountDue === 0 && pendingTotal === 0
      ? "Đã thanh toán"
      : amountDue === 0
        ? "Chờ thủ quỹ xác nhận"
        : (myRow?.paid || 0) + pendingTotal > 0
          ? "Đã đóng một phần"
          : "Chưa thanh toán";
  const payValue = Number(payAmount) || 0;
  const transferText = `UNITAS ${room?.inviteCode || ""} ${period || ""} ${me?.username || ""} ${payValue}`.replace(/\s+/g, " ").trim();
  const dueDate = scheduleDraft?.dueDate ?? bill?.dueDate ?? "";

  // ----- Lịch hẹn -----
  const openSchedule = () => {
    setScheduleDraft({ dueDate: bill.dueDate, reminders: bill.reminders, repeatMonthly: bill.repeatMonthly });
    setScheduleError("");
  };
  const toggleReminder = (value) => {
    setScheduleDraft((current) => ({
      ...current,
      reminders: current.reminders.includes(value)
        ? current.reminders.filter((item) => item !== value)
        : [...current.reminders, value].sort((a, b) => b - a),
    }));
  };
  const submitSchedule = async () => {
    setScheduleBusy(true);
    setScheduleError("");
    try {
      const { bill: data } = await saveSchedule(period, scheduleDraft);
      setBill(data);
      setScheduleDraft(null);
      setNotice("Đã lưu lịch thanh toán. Người chưa đóng sẽ được nhắc trên chuông.");
    } catch (err) {
      setScheduleError(err.message);
    } finally {
      setScheduleBusy(false);
    }
  };

  // ----- Lưu cách chia -----
  const submitSplit = async () => {
    if (splitMode === "manual" && !contributionTotalValid) return;
    let reason = "";
    if (bill.closed) {
      reason = window.prompt("Kỳ đã chốt: ghi lý do đổi cách chia để cả phòng biết") || "";
      if (!reason.trim()) return;
    }
    setSplitBusy(true);
    try {
      const { bill: data } = await saveSplit(period, {
        splitMode,
        shares: members.map((member, index) => ({ userId: member.id, amount: contributionValues[index] ?? 0 })),
        reason,
      });
      setBill(data);
      setSplitDraft(null);
      setNotice(bill.closed ? "Đã đổi cách chia và báo cả phòng." : "Đã lưu cách chia.");
    } catch (err) {
      setNotice(err.message);
    } finally {
      setSplitBusy(false);
    }
  };

  // ----- Chốt và gửi -----
  const publish = async () => {
    const ok = window.confirm(
      `Chốt và gửi tiền nhà ${monthLabel} (tổng ${formatVND(bill.rentTotal ?? feeTotal)}, hạn ${dueDateLabel})?\n\n` +
        "Mỗi thành viên sẽ được báo số tiền của mình. Sau khi chốt vẫn điều chỉnh được nhưng phải ghi lý do.",
    );
    if (!ok) return;
    setCloseBusy(true);
    try {
      const { bill: data } = await closeBill(period);
      setBill(data);
      setNotice(`Đã chốt và gửi khoản đóng ${monthLabel} cho cả phòng.`);
    } catch (err) {
      setNotice(err.message);
    } finally {
      setCloseBusy(false);
    }
  };

  // ----- Thanh toán -----
  const openBill = () => {
    setPayAmount(String(amountDue || ""));
    setPayError("");
    setPaymentFlow("bill");
  };

  const markCurrentMemberPaid = async () => {
    if (!payValue) return;
    setPayBusy(true);
    setPayError("");
    try {
      const { bill: data } = await createPayment(period, { amount: payValue, source: "ACCOUNT" });
      setBill(data);
      setPaymentFlow(null);
      setNotice(
        isTreasurer
          ? `Đã ghi nhận bạn đóng ${formatVND(payValue)} vào quỹ.`
          : `Đã báo đóng ${formatVND(payValue)}. Tiền vào quỹ sau khi thủ quỹ xác nhận.`,
      );
    } catch (err) {
      setPayError(err.message);
    } finally {
      setPayBusy(false);
    }
  };

  if (!bill) {
    return (
      <div className="pay-page">
        <section className="pay-card pay-access-note">
          <span className="pay-section-icon"><Icon name={loadError ? "info" : "clock"} /></span>
          <div>
            <h2>{loadError ? "Chưa tải được kỳ thanh toán" : "Đang tải kỳ thanh toán…"}</h2>
            {loadError && (
              <p>
                {loadError}{" "}
                <button className="pay-button pay-button--quiet" type="button" onClick={() => setReload((n) => n + 1)}>Thử lại</button>
              </p>
            )}
          </div>
        </section>
      </div>
    );
  }

  const myPayments = bill.payments.filter((p) => String(p.user._id) === String(me?._id));
  // Minh bạch: mọi lần đóng ĐÃ XÁC NHẬN của cả phòng (ai cũng xem được)
  const roomPayments = bill.payments.filter((p) => p.status === "CONFIRMED");
  const roomCollected = roomPayments.reduce((s, p) => s + p.amount, 0);
  const statusCell = (status, amount) => {
    const s = LINE_STATUS[status] || LINE_STATUS.due;
    return (
      <span className={`pay-member-status ${s.cls}`} title={amount ? `Phần đóng: ${formatVND(amount)}` : undefined}>
        <i />{s.label}
      </span>
    );
  };

  // ----- Số liệu cho bố cục mới -----
  const blankVariable = bill.blankVariable || [];
  const owing = members.filter((m) => m.row.mustPay > 0);
  const doneCount = owing.filter((m) => m.row.remaining === 0 && m.row.pending === 0).length;
  const expectedTotal = members.reduce((s, m) => s + m.row.mustPay, 0);
  const collectedTotal = members.reduce((s, m) => s + Math.min(m.row.paid, m.row.mustPay), 0);
  const progress = expectedTotal ? Math.round((collectedTotal / expectedTotal) * 100) : 0;
  // Tiền nhà (thủ quỹ đặt, phải chốt) và các đợt góp quỹ sinh hoạt (có hiệu lực ngay)
  const rentFees = fees.filter((f) => !f.topup);
  const topupFees = fees.filter((f) => f.topup);
  const rentTotal = bill.rentTotal ?? feeTotal;
  const landlord = bill.landlord;
  const living = bill.living;
  const isThisMonth = period === thisPeriod();
  // Bước "Thu tiền" chỉ tính tiền nhà (đợt góp sinh hoạt xem ở thẻ Quỹ sinh hoạt)
  const rentOwing = members.filter((m) => (m.row.rentDue || 0) > 0);
  const rentDone = rentOwing.filter((m) => rentFees.every((f) => !(m.row.perFee?.[f.id] > 0) || m.row.feeStatus?.[f.id] === "paid")).length;
  const allCollected = bill.closed && rentOwing.length > 0 && rentDone === rentOwing.length;
  const steps = [
    { key: "set", label: "Đặt khoản", done: rentTotal > 0 && blankVariable.length === 0 },
    { key: "close", label: "Chốt & gửi", done: bill.closed },
    { key: "collect", label: rentOwing.length && bill.closed ? `Thu tiền ${rentDone}/${rentOwing.length}` : "Thu tiền", done: allCollected || Boolean(landlord) },
    { key: "landlord", label: "Trả chủ nhà", done: Boolean(landlord) },
  ];
  const currentStep = steps.findIndex((s) => !s.done);
  const dueText =
    daysLeft === null ? "" : daysLeft < 0 ? `quá hạn ${Math.abs(daysLeft)} ngày` : daysLeft === 0 ? "hạn hôm nay" : `còn ${daysLeft} ngày`;
  const showImage = async (load, title, subtitle) => {
    try {
      const { image } = await load(period);
      setReceiptTitle({ title, subtitle });
      setReceiptView(image);
    } catch (err) {
      setNotice(err.message);
    }
  };
  const openReceipt = () => showImage(getBillReceipt, `Phiếu thu ${monthLabel}`, "Ảnh phiếu thu tiền phòng của chủ nhà");
  const openLandlordProof = () => showImage(getLandlordProof, `Trả chủ nhà ${monthLabel}`, "Hóa đơn / ảnh chuyển khoản thủ quỹ đã gửi");
  // Mỗi đợt góp: bao nhiêu người đã góp đủ
  const roundPaid = (fee) => members.filter((m) => (m.row.perFee?.[fee.id] || 0) > 0 && m.row.feeStatus?.[fee.id] === "paid").length;
  const cancelTopup = async (fee) => {
    const reason = window.prompt(`Hủy ${fee.name.toLowerCase()}? Ai đã góp thì được trừ vào lần đóng sau.\nGhi lý do để cả phòng biết:`) || "";
    if (!reason.trim()) return;
    try {
      const { bill: data } = await deleteTopup(period, fee.id, reason.trim());
      setBill(data);
      setNotice(`Đã hủy ${fee.name.toLowerCase()} và báo cả phòng.`);
    } catch (err) {
      setNotice(err.message);
    }
  };
  const editAlert = async () => {
    const raw = window.prompt("Quỹ sinh hoạt dưới bao nhiêu thì nhắc gọi góp thêm? (đồng)", String(living?.alertAt ?? 100000));
    if (raw === null) return;
    const amount = Number(String(raw).replace(/\D/g, ""));
    try {
      const { living: data } = await saveLivingAlert(amount);
      setBill((b) => ({ ...b, living: data }));
      setNotice(`Sẽ nhắc khi quỹ sinh hoạt dưới ${formatVND(amount)}.`);
    } catch (err) {
      setNotice(err.message);
    }
  };
  const mergeOld = async () => {
    setCloseBusy(true);
    try {
      const { bill: data } = await convertBill(period);
      setBill(data);
      setNotice("Đã gộp các lần đóng cũ vào kỳ. Bạn có thể đổi tên khoản ở \"Điều chỉnh khoản\".");
    } catch (err) {
      setNotice(err.message);
    } finally {
      setCloseBusy(false);
    }
  };
  const memberState = (row) =>
    row.mustPay === 0
      ? { cls: "is-na", label: "Không phải đóng" }
      : row.remaining === 0 && row.pending === 0
        ? { cls: "is-paid", label: "Đã đóng đủ" }
        : row.remaining === 0
          ? { cls: "is-partial", label: "Chờ xác nhận" }
          : row.paid + row.pending > 0
            ? { cls: "is-partial", label: "Đóng một phần" }
            : { cls: "is-pending", label: "Chưa đóng" };

  return (
    <div className="pay-page pay2">
      {notice && <div className="pay-toast" role="status"><Icon name="shield" />{notice}</div>}

      {/* ---------- Thanh trên: chọn tháng + trạng thái ---------- */}
      <header className="pay2-top">
        <div className="pay2-month">
          <button className="pay2-icon-btn" type="button" aria-label="Tháng trước" onClick={() => setViewPeriod(shiftPeriod(period, -1))}>‹</button>
          <strong>{monthLabel.replace(/^tháng/, "Tháng")}</strong>
          <button
            className="pay2-icon-btn"
            type="button"
            aria-label="Tháng sau"
            disabled={period >= shiftPeriod(thisPeriod(), 1)}
            onClick={() => setViewPeriod(shiftPeriod(period, 1))}
          >
            ›
          </button>
        </div>
        <span className={`pay-period-badge${bill.closed ? " is-closed" : ""}`}>
          <Icon name={bill.closed ? "lock" : "clock"} />
          {bill.closed ? `Đã chốt ${dayLabel(bill.closedAt)}` : "Chưa chốt"}
        </span>
        {isTreasurer && (
          <button className="pay-button pay-button--quiet pay2-top-action" type="button" onClick={openSchedule}>
            <Icon name="calendar" /> Hạn đóng & nhắc
          </button>
        )}
      </header>

      {/* ---------- Tiến trình của kỳ ---------- */}
      <ol className="pay2-steps" aria-label="Tiến trình kỳ thanh toán">
        {steps.map((s, i) => (
          <li key={s.key} className={s.done ? "is-done" : i === currentStep ? "is-current" : ""}>
            <span className="pay2-step-dot">{s.done ? "✓" : i + 1}</span>
            <span>{s.label}</span>
          </li>
        ))}
      </ol>

      {(bill.legacy || bill.oldFeesMissing?.length > 0) && (
        <div className="pay-close-note">
          <Icon name="info" />
          <span>
            {bill.legacy
              ? "Kỳ này tạo theo cách tính cũ, số tiền mọi người đã đóng đang bị hiểu nhầm thành \"đóng dư\"."
              : `Có lần đóng trước đây cho ${bill.oldFeesMissing.map((f) => `${f.name} (${formatVND(f.total)})`).join(", ")} chưa được tính vào khoản nào.`}
            {isTreasurer ? " Bấm gộp để thêm vào kỳ." : " Chờ thủ quỹ gộp vào kỳ."}
          </span>
          {isTreasurer && (
            <button className="pay-button pay-button--primary" type="button" disabled={closeBusy} onClick={mergeOld}>
              {closeBusy ? "Đang gộp…" : "Gộp vào kỳ"}
            </button>
          )}
        </div>
      )}

      {/* ---------- Thủ quỹ: gom mọi việc đang chờ mình xử lý lên đầu ---------- */}
      {isTreasurer && (() => {
        const waiting = bill.payments.filter((p) => p.status === "PENDING").length;
        const landlordTodo = bill.closed && rentTotal > 0 && !landlord && allCollected;
        const tasks = [
          waiting && `${waiting} lần báo đóng chờ xác nhận`,
          pocketCount && `${pocketCount} khoản trả trước chờ duyệt / trả lại`,
          landlordTodo && "đã thu đủ tiền nhà, chờ trả chủ nhà",
        ].filter(Boolean);
        return (
          <>
            {tasks.length > 0 && (
              <div className="pay2-tasks" role="status">
                <strong>Việc cần xử lý · {tasks.length}</strong>
                <span>{tasks.join(" · ")}</span>
              </div>
            )}
            <PendingPayments payments={bill.payments} period={period} onUpdated={setBill} onNotice={setNotice} />
            <Reimbursements isTreasurer reload={reload} onNotice={setNotice} onCount={setPocketCount} />
          </>
        );
      })()}

      {/* ---------- Ô chính: phần của bạn / việc tiếp theo của thủ quỹ ---------- */}
      <section className="pay2-hero">
        {isTreasurer && !bill.closed ? (
          <>
            <div className="pay2-hero-main">
              <span className="pay2-hero-label">Việc tiếp theo · tiền nhà</span>
              <strong className="pay2-hero-title">
                {!rentTotal
                  ? "Đặt các khoản tiền nhà tháng này"
                  : blankVariable.length
                    ? `Nhập số tiền ${blankVariable.join(", ")}`
                    : "Kiểm tra rồi chốt và gửi cho cả phòng"}
              </strong>
              <span className="pay2-hero-sub">
                {!rentTotal || blankVariable.length
                  ? "Quét phiếu thu của chủ nhà hoặc nhập tay. Khoản cố định tháng sau tự điền sẵn."
                  : `Tổng ${formatVND(rentTotal)}. Chốt xong mỗi người nhận thông báo số tiền của mình kèm mã QR để đóng.`}
                {amountDue > 0 && ` · Phần góp sinh hoạt của bạn: ${formatVND(amountDue)}`}
              </span>
            </div>
            <div className="pay2-hero-actions">
              {!rentTotal || blankVariable.length ? (
                <button className="pay-button pay-button--primary pay2-hero-btn" type="button" onClick={() => setEditingItems(true)}>
                  {rentTotal ? "Nhập / quét phiếu thu" : "Đặt khoản tiền nhà"}
                </button>
              ) : (
                <button className="pay-button pay-button--primary pay2-hero-btn" type="button" disabled={closeBusy} onClick={publish}>
                  {closeBusy ? "Đang gửi…" : "Chốt và gửi"}
                </button>
              )}
              {amountDue > 0 && (
                <button className="pay-button pay-button--quiet pay2-hero-btn" type="button" onClick={openBill}>Đóng phần của bạn</button>
              )}
            </div>
          </>
        ) : myRow && myRow.mustPay > 0 ? (
          amountDue === 0 && pendingTotal === 0 ? (
            <>
              <div className="pay2-hero-main">
                <span className="pay2-hero-label">Tháng này của bạn</span>
                <strong className="pay2-hero-amount is-paid">✓ Đã đóng đủ</strong>
                <span className="pay2-hero-sub">
                  Đã đóng {formatVND(myRow.paid)}
                  {!bill.closed && " · tiền nhà chưa chốt"}
                  {myRow.creditNext > 0 && ` · ${formatVND(myRow.creditNext)} sẽ trừ vào tháng sau`}
                </span>
              </div>
              <button className="pay-button pay-button--quiet" type="button" onClick={openBill}>Xem hóa đơn</button>
            </>
          ) : (
            <>
              <div className="pay2-hero-main">
                <span className="pay2-hero-label">
                  {bill.closed ? `Bạn cần đóng · hạn ${dueDateLabel}${dueText ? ` (${dueText})` : ""}` : "Bạn cần góp quỹ sinh hoạt"}
                </span>
                <strong className={`pay2-hero-amount${bill.closed && daysLeft !== null && daysLeft < 0 && amountDue ? " is-late" : ""}`}>{formatVND(amountDue)}</strong>
                <span className="pay2-hero-sub">
                  {bill.closed
                    ? `Tiền nhà ${formatVND(myRow.rentDue || 0)}${myRow.topupDue ? ` + góp sinh hoạt ${formatVND(myRow.topupDue)}` : ""}`
                    : `Tiền nhà chưa chốt (dự kiến ${formatVND(myRow.rentDue || 0)})`}
                  {myRow.paid > 0 && ` · đã đóng ${formatVND(myRow.paid)}`}
                  {pendingTotal > 0 && ` · ${formatVND(pendingTotal)} chờ thủ quỹ xác nhận`}
                  {myRow.carry > 0 && ` · đã trừ ${formatVND(myRow.carry)} tháng trước`}
                  {myRow.carry < 0 && ` · gồm ${formatVND(-myRow.carry)} còn nợ tháng trước`}
                </span>
              </div>
              <button className="pay-button pay-button--primary pay2-hero-btn" type="button" disabled={!currentMember || amountDue === 0} onClick={openBill}>
                {amountDue === 0 ? "Chờ xác nhận" : "Đóng tiền"}
              </button>
            </>
          )
        ) : bill.closed ? (
          <div className="pay2-hero-main">
            <span className="pay2-hero-label">Tháng này của bạn</span>
            <strong className="pay2-hero-title">Bạn không phải đóng thêm</strong>
            <span className="pay2-hero-sub">
              {myRow?.creditNext > 0 ? `${formatVND(myRow.creditNext)} đóng dư sẽ trừ vào tháng sau` : "Tiền dư tháng trước đã đủ cho tháng này."}
            </span>
          </div>
        ) : (
          <div className="pay2-hero-main">
            <span className="pay2-hero-label">Tháng này của bạn</span>
            <strong className="pay2-hero-title">Thủ quỹ chưa chốt tiền nhà</strong>
            <span className="pay2-hero-sub">
              {rentTotal ? `Dự kiến phần của bạn: ${formatVND(myRow?.previewMustPay || 0)}. Số tiền còn có thể thay đổi tới khi chốt.` : "Khi thủ quỹ chốt, bạn sẽ nhận thông báo số tiền cần đóng."}
            </span>
          </div>
        )}
      </section>

      {/* ---------- Trả chủ nhà: thủ quỹ đăng hóa đơn để cả phòng xem ---------- */}
      {bill.closed && rentTotal > 0 && (
        <section className={`pay-card pay2-landlord${landlord ? " is-done" : ""}`}>
          <span className="pay2-landlord-icon"><Icon name={landlord ? "shield" : "home"} /></span>
          <div className="pay2-landlord-main">
            {landlord ? (
              <>
                <strong>Đã trả chủ nhà {formatVND(landlord.amount)}</strong>
                <small>
                  {dayLabel(landlord.paidAt)} · {landlord.byName} ·{" "}
                  {landlord.source === "MEMBER" ? "thủ quỹ ứng tiền túi, quỹ sẽ trả lại" : "trả từ quỹ"}
                </small>
              </>
            ) : (
              <>
                <strong>{isTreasurer ? "Trả tiền nhà cho chủ trọ" : "Thủ quỹ chưa trả chủ nhà tháng này"}</strong>
                <small>
                  Tiền nhà {formatVND(rentTotal)}
                  {living?.rentHeld > 0 && ` · quỹ đang giữ ${formatVND(living.rentHeld)} tiền nhà đã thu`}
                  {isTreasurer && " · trả xong chụp hóa đơn để cả phòng xem"}
                </small>
              </>
            )}
          </div>
          {landlord ? (
            landlord.hasProof && (
              <button className="pay-button pay-button--quiet" type="button" onClick={openLandlordProof}>
                <Icon name="receipt" /> Xem hóa đơn
              </button>
            )
          ) : (
            isTreasurer && (
              <button className="pay-button pay-button--primary" type="button" onClick={() => setLandlordOpen(true)}>
                Đã trả chủ nhà
              </button>
            )
          )}
        </section>
      )}

      {/* ---------- Quỹ sinh hoạt: góp từng đợt, hết thì gọi góp tiếp, dư để tháng sau ---------- */}
      {living && !bill.legacy && (
        <section className={`pay-card pay2-living${living.low ? " is-low" : ""}`}>
          <header className="pay2-living-head">
            <div>
              <span className="pay2-hero-label">Quỹ sinh hoạt còn</span>
              <strong className="pay2-living-amount">{living.balance < 0 ? `−${formatVND(-living.balance)}` : formatVND(living.balance)}</strong>
              <small>
                {living.balance < 0
                  ? `Đã tiêu lấn ${formatVND(-living.balance)} vào tiền nhà${isTreasurer ? ", gọi góp thêm để đủ trả chủ nhà" : ""}`
                  : living.low
                    ? `Sắp hết (dưới ${formatVND(living.alertAt)})${isTreasurer ? ", nên gọi góp thêm" : ""}`
                    : "Còn dư cuối tháng thì tự dùng tiếp tháng sau"}
                {living.rentHeld > 0 && ` · không tính ${formatVND(living.rentHeld)} tiền nhà đang giữ`}
                {living.memberOwed > 0 && ` · không tính ${formatVND(living.memberOwed)} giữ hộ thành viên`}
              </small>
            </div>
            {isTreasurer && (
              <div className="pay2-living-actions">
                {isThisMonth && (
                  <button className={`pay-button ${living.low ? "pay-button--primary" : "pay-button--quiet"}`} type="button" onClick={() => setTopupOpen(true)}>
                    <Icon name="plus" /> Gọi góp thêm
                  </button>
                )}
                <button className="pay2-link" type="button" onClick={editAlert}>Nhắc khi dưới {formatVND(living.alertAt)}</button>
              </div>
            )}
          </header>
          {topupFees.length > 0 && (
            <ul className="pay2-rounds">
              {topupFees.map((fee) => {
                const done = roundPaid(fee);
                return (
                  <li key={fee.id}>
                    <span className="pay2-round-main">
                      <strong>{fee.name}</strong>
                      <small>
                        {formatVND(fee.unitAmount)}/người · {dayLabel(fee.addedAt)}
                        {fee.note && ` · ${fee.note}`}
                      </small>
                    </span>
                    <span className={`pay-member-status ${done >= fee.memberCount ? "is-paid" : done > 0 ? "is-partial" : "is-pending"}`}>
                      <i />{done}/{fee.memberCount} đã góp
                    </span>
                    {isTreasurer && (
                      <button className="ie-remove" type="button" aria-label={`Hủy ${fee.name}`} title="Hủy đợt góp" onClick={() => cancelTopup(fee)}>
                        <Icon name="close" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* ---------- Việc cần làm (chỉ hiện khi có) ---------- */}
      {/* Thành viên: khoản trả trước của mình (thủ quỹ thấy ở hộp "Việc cần xử lý" phía trên) */}
      {!isTreasurer && <Reimbursements isTreasurer={false} reload={reload} onNotice={setNotice} />}

      {myPayments.some((p) => p.status !== "CONFIRMED") && (
        <section className="pay-card pay-confirm-card">
          <header className="pay-section-head">
            <span className="pay-section-icon"><Icon name="clock" /></span>
            <div>
              <h3>Lần bạn báo đóng đang chờ</h3>
              <p>Tiền vào quỹ sau khi thủ quỹ xác nhận đã nhận.</p>
            </div>
          </header>
          <ul className="pay-confirm-list">
            {myPayments.filter((p) => p.status !== "CONFIRMED").map((p) => (
              <li className="pay-confirm-row" key={p._id}>
                <span className="pay-confirm-who">
                  <strong>{formatVND(p.amount)}</strong>
                  <small>{timeLabel(p.createdAt)}{p.note ? ` · ${p.note}` : ""}</small>
                </span>
                <span className={`pay-member-status ${p.status === "REJECTED" ? "is-pending" : "is-partial"}`}>
                  <i />{p.status === "REJECTED" ? "Thủ quỹ chưa nhận được" : "Chờ xác nhận"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ---------- Hai cột: khoản cần đóng | tình trạng từng người ---------- */}
      <div className="pay2-grid">
        <section className="pay-card pay2-card">
          <header className="pay2-card-head">
            <div>
              <h3>Tiền nhà</h3>
              <p>Tổng cả phòng <strong>{formatVND(rentTotal)}</strong></p>
            </div>
            <div className="pay2-card-actions">
              {bill.hasReceipt && (
                <button className="pay-button pay-button--quiet" type="button" onClick={openReceipt}>
                  <Icon name="receipt" /> Phiếu thu
                </button>
              )}
              {isTreasurer && !editingItems && (
                <button className="pay-button pay-button--quiet" type="button" onClick={() => setEditingItems(true)}>
                  {bill.closed ? "Điều chỉnh" : "Sửa"}
                </button>
              )}
            </div>
          </header>

          {editingItems ? (
            <ItemsEditor
              bill={bill}
              memberCount={members.length}
              onCancel={() => setEditingItems(false)}
              onSaved={(data, wasClosed) => {
                setBill(data);
                setEditingItems(false);
                setNotice(wasClosed ? "Đã điều chỉnh khoản đóng và báo cả phòng." : "Đã lưu khoản đóng.");
              }}
            />
          ) : rentFees.length === 0 ? (
            <p className="pay2-empty">
              {isTreasurer ? "Chưa có khoản nào. Bấm \"Sửa\" để thêm hoặc quét phiếu thu của chủ nhà." : "Thủ quỹ chưa đặt tiền nhà tháng này."}
            </p>
          ) : (
            <ul className="pay2-fee-list">
              {rentFees.map((fee) => (
                <li key={fee.id}>
                  <span className="pay2-fee-name">
                    {fee.name}
                    <span className="pay2-tags">
                      {fee.variable && <em className="pay2-tag pay2-tag--var">thay đổi hằng tháng</em>}
                      {fee.perPerson && <em className="pay2-tag">mỗi người</em>}
                    </span>
                  </span>
                  <span className="pay2-fee-amount">
                    {fee.variable && !fee.unitAmount ? (
                      <em className="pay2-missing">chưa nhập</em>
                    ) : fee.perPerson ? (
                      <>
                        {formatVND(fee.unitAmount)}<small>/người · {formatVND(fee.amount)}</small>
                      </>
                    ) : (
                      formatVND(fee.amount)
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {rentFees.length > 0 && !editingItems && (
            <p className="pay2-card-foot">
              Khoản chung {bill.splitMode === "manual" ? "chia theo số nhập tay" : `chia đều cho ${members.length} người`}
              {bill.closed && bill.changes?.length > 0 && ` · đã điều chỉnh ${bill.changes.length} lần`}
            </p>
          )}
        </section>

        <section className="pay-card pay2-card">
          <header className="pay2-card-head">
            <div>
              <h3>Tình trạng đóng</h3>
              <p>
                {bill.closed || expectedTotal > 0
                  ? `${doneCount}/${owing.length} người đã đóng đủ · đã thu ${formatVND(collectedTotal)}/${formatVND(expectedTotal)}${bill.closed ? "" : " (góp sinh hoạt)"}`
                  : "Xem trước, chưa chốt"}
              </p>
            </div>
          </header>
          {expectedTotal > 0 && (
            <div className="pay2-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${progress}%` }} />
            </div>
          )}
          <ul className="pay2-members">
            {members.map((m) => {
              const st = memberState(m.row);
              return (
                <li key={m.id}>
                  <details>
                    <summary>
                      <span className={`pay-avatar${m.isCurrent ? " is-current" : ""}`}>{(m.name || "?").trim().slice(0, 1).toLocaleUpperCase("vi-VN")}</span>
                      <span className="pay2-member-main">
                        <strong>{m.isCurrent ? `${m.name} (bạn)` : m.name}</strong>
                        <small>
                          {bill.closed || m.row.mustPay > 0 ? `Phải đóng ${formatVND(m.row.mustPay)}` : `Dự kiến ${formatVND(m.row.previewMustPay || 0)}`}
                          {m.row.paid > 0 && ` · đã đóng ${formatVND(m.row.paid)}`}
                          {m.row.remaining > 0 && <b className="pay2-due"> · còn {formatVND(m.row.remaining)}</b>}
                        </small>
                      </span>
                      <span className={`pay-member-status ${st.cls}`}><i />{st.label}</span>
                    </summary>
                    <div className="pay2-member-detail">
                      {m.row.carry !== 0 && (
                        <div>
                          <span>{m.row.carry > 0 ? "Đóng dư tháng trước (được trừ)" : "Còn nợ tháng trước"}</span>
                          <span>{m.row.carry > 0 ? `−${formatVND(m.row.carry)}` : formatVND(-m.row.carry)}</span>
                        </div>
                      )}
                      {fees.map((fee) => (
                        <div key={fee.id}>
                          <span>{fee.name}</span>
                          <span>
                            {formatVND(m.row.perFee?.[fee.id] || 0)} {statusCell(m.row.feeStatus?.[fee.id], m.row.perFee?.[fee.id])}
                          </span>
                        </div>
                      ))}
                      {m.row.pending > 0 && <div><span>Chờ thủ quỹ xác nhận</span><span>{formatVND(m.row.pending)}</span></div>}
                      {m.row.creditNext > 0 && <div><span>Sẽ trừ vào tháng sau</span><span>{formatVND(m.row.creditNext)}</span></div>}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      {/* ---------- Phần phụ, thu gọn ---------- */}
      {roomPayments.length > 0 && (
        <details className="pay-card pay2-more">
          <summary>Quỹ đã nhận trong kỳ · {roomPayments.length} lần · {formatVND(roomCollected)}</summary>
          <ul className="pay-confirm-list">
            {roomPayments.map((p) => (
              <li className="pay-confirm-row" key={p._id}>
                <span className="pay-confirm-who">
                  <strong>{String(p.user._id) === String(me?._id) ? "Bạn" : p.user.fullName}</strong>
                  <small>
                    {timeLabel(p.resolvedAt || p.createdAt)}
                    {p.reportedAmount ? ` · báo ${formatVND(p.reportedAmount)}, nhận thực tế ${formatVND(p.amount)}` : ""}
                  </small>
                </span>
                <strong className="pay-confirm-amount">{formatVND(p.amount)}</strong>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Cách chia: chỉ thủ quỹ chỉnh (thành viên đã thấy phần của mình ở ô chính và bảng tình trạng) */}
      {isTreasurer && sharedTotal > 0 && (
        <details className="pay-card pay2-more">
          <summary>Cách chia khoản chung · {bill.splitMode === "manual" ? "nhập tay" : "chia đều"}</summary>
          <div className="pay-split-workspace">
            <div className="pay-split-controls">
              <div className="pay-split-options" role="group" aria-label="Cách chia khoản chung">
                <button
                  className={`pay-split-option${splitMode === "equal" ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={splitMode === "equal"}
                  disabled={!isTreasurer}
                  onClick={() => setSplitDraft((d) => ({ amounts: d?.amounts || {}, mode: "equal" }))}
                >
                  <span className="pay-radio-dot" />
                  <span><strong>Chia đều</strong><small>Mỗi người một phần bằng nhau.</small></span>
                </button>
                <button
                  className={`pay-split-option${splitMode === "manual" ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={splitMode === "manual"}
                  disabled={!isTreasurer}
                  onClick={() => setSplitDraft((d) => ({ amounts: d?.amounts || {}, mode: "manual" }))}
                >
                  <span className="pay-radio-dot" />
                  <span><strong>Nhập tay</strong><small>VD phòng to đóng nhiều hơn.</small></span>
                </button>
              </div>
              <div className={`pay-contribution-note${splitMode === "manual" && !contributionTotalValid ? " is-invalid" : ""}`} aria-live="polite">
                {splitMode === "equal"
                  ? `Chia đều ${formatVND(sharedTotal)} cho ${members.length} người.`
                  : hasInvalidContribution
                    ? `Nhập số tiền hợp lệ cho từng người. Tổng khoản chung: ${formatVND(sharedTotal)}.`
                    : `Đã nhập ${formatVND(contributionTotal)} / ${formatVND(sharedTotal)}.${contributionTotalValid ? " Đã khớp." : contributionTotal < sharedTotal ? ` Còn thiếu ${formatVND(sharedTotal - contributionTotal)}.` : ` Đang vượt ${formatVND(contributionTotal - sharedTotal)}.`}`}
              </div>
            </div>
            <div className="pay-contribution-list">
              {members.map((member, memberIndex) => (
                <div className="pay-contribution-row" key={member.id}>
                  <div className="pay-contribution-member">
                    <span className={`pay-avatar${member.isCurrent ? " is-current" : ""}`}>
                      {(member.name || "?").trim().slice(0, 1).toLocaleUpperCase("vi-VN")}
                    </span>
                    <span><strong>{member.isCurrent ? "Bạn" : member.name}</strong><small>{member.role === "TREASURER" ? "Thủ quỹ" : "Thành viên"}</small></span>
                  </div>
                  <label className="pay-contribution-input-wrap">
                    <span className="pay-sr-only">Số tiền khoản chung của {member.name}</span>
                    <input
                      type="number"
                      min="0"
                      max={sharedTotal}
                      step="1"
                      value={splitMode === "equal" ? defaultAmounts[memberIndex] ?? 0 : manualValue(member, memberIndex)}
                      disabled={splitMode === "equal" || !isTreasurer}
                      onChange={(event) => setSplitDraft((d) => ({
                        mode: "manual",
                        amounts: { ...(d?.amounts || {}), [member.id]: event.target.value },
                      }))}
                    />
                    <span>₫</span>
                  </label>
                </div>
              ))}
            </div>
          </div>
          {isTreasurer && (
            <footer className="pay-split-footer">
              <span>{splitDraft ? "Có thay đổi chưa lưu." : `Đang dùng: ${bill.splitMode === "manual" ? "nhập tay" : "chia đều"}.`}</span>
              <button
                className="pay-button pay-button--primary"
                type="button"
                disabled={!splitDraft || splitBusy || (splitMode === "manual" && !contributionTotalValid)}
                onClick={submitSplit}
              >
                {splitBusy ? "Đang lưu…" : "Lưu cách chia"}
              </button>
            </footer>
          )}
        </details>
      )}

      {bill.changes?.length > 0 && (
        <details className="pay-card pay2-more">
          <summary>Lịch sử điều chỉnh · {bill.changes.length} lần</summary>
          <ul className="pay-confirm-list">
            {bill.changes.map((c, i) => (
              <li className="pay-confirm-row" key={i}>
                <span className="pay-confirm-who">
                  <strong>{c.summary}</strong>
                  <small>{c.byName} · {timeLabel(c.at)} · Lý do: {c.reason}</small>
                </span>
                {c.from !== c.to && <strong className="pay-confirm-amount">{formatVND(c.from)} → {formatVND(c.to)}</strong>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {receiptView && (
        <Shell id="pay-receipt-title" title={receiptTitle.title} subtitle={receiptTitle.subtitle} onClose={() => setReceiptView("")}>
          <div className="pf-body">
            <a href={receiptView} target="_blank" rel="noreferrer" title="Mở ảnh cỡ lớn">
              <img className="pay-receipt-img" src={receiptView} alt={receiptTitle.title} />
            </a>
          </div>
        </Shell>
      )}
      {topupOpen && (
        <TopupDialog
          period={period}
          memberCount={members.length}
          round={topupFees.length + 1}
          onClose={() => setTopupOpen(false)}
          onDone={(data, amount) => {
            setBill(data);
            setTopupOpen(false);
            setNotice(`Đã gọi góp ${formatVND(amount)}/người và báo cả phòng.`);
          }}
        />
      )}
      {landlordOpen && (
        <LandlordDialog
          period={period}
          monthLabel={monthLabel}
          rentTotal={rentTotal}
          onClose={() => setLandlordOpen(false)}
          onDone={(data) => {
            setBill(data);
            setLandlordOpen(false);
            setNotice("Đã ghi trả chủ nhà. Cả phòng đã được báo và xem được hóa đơn.");
          }}
        />
      )}
      <PaymentModal
        flow={paymentFlow}
        amount={payValue}
        rows={invoiceRows}
        carry={myRow?.carry || 0}
        roomName={room?.roomName || "Phòng Unitas"}
        transferText={transferText}
        monthLabel={monthLabel}
        dueDateLabel={dueDateLabel}
        daysLeft={daysLeft}
        paymentStatus={paymentStatus}
        mustPay={mustPay}
        outstandingTotal={amountDue}
        payAmount={payAmount}
        busy={payBusy}
        error={payError}
        onClose={() => setPaymentFlow(null)}
        onContinue={() => payValue > 0 && setPaymentFlow("qr")}
        onPaid={markCurrentMemberPaid}
        onPayAmountChange={setPayAmount}
        treasurerBank={bill.treasurerBank}
      />
      <ScheduleModal
        open={Boolean(scheduleDraft)}
        deadline={dueDate}
        reminders={scheduleDraft?.reminders || []}
        repeatMonthly={scheduleDraft?.repeatMonthly ?? true}
        busy={scheduleBusy}
        error={scheduleError}
        onDeadlineChange={(value) => setScheduleDraft((d) => ({ ...d, dueDate: value }))}
        onToggleReminder={toggleReminder}
        onRepeatChange={(value) => setScheduleDraft((d) => ({ ...d, repeatMonthly: value }))}
        onSave={submitSchedule}
        onClose={() => setScheduleDraft(null)}
      />
    </div>
  );
}
