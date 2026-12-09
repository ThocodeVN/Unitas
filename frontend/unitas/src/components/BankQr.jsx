import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toQrDataURL } from "../utils/qr";
import { Shell, Field, Footer } from "./ProfileDialogs";
import { updateProfile } from "../services/profileApi";
import { BANKS, bankByBin, buildVietQR, toHolderName } from "../utils/vietqr";
import { formatVND } from "../utils/format";
import "../styles/bankQr.css";

// ---------------------------------------------------------------------------
// Ảnh mã VietQR cho một tài khoản (kèm số tiền, nội dung nếu có)
// ---------------------------------------------------------------------------
export function VietQrImage({ bank, amount, note, size = 260 }) {
  const payload = bank?.bin && bank?.account ? buildVietQR({ bin: bank.bin, account: bank.account, amount, note }) : "";
  const [qr, setQr] = useState({ payload: "", src: "" });

  useEffect(() => {
    if (!payload) return undefined;
    let alive = true;
    toQrDataURL(payload, { width: 640, margin: 2, errorCorrectionLevel: "M", color: { dark: "#111111", light: "#ffffff" } })
      .then((src) => alive && setQr({ payload, src }))
      .catch(() => alive && setQr({ payload, src: "" }));
    return () => {
      alive = false;
    };
  }, [payload]);

  if (!payload) return null;
  const ready = qr.payload === payload && qr.src;
  return (
    <div className="bq-qr" style={{ width: size, height: size }}>
      {ready ? <img src={qr.src} alt={`Mã VietQR ${bankByBin(bank.bin)?.name || ""} ${bank.account}`} /> : <span>Đang tạo mã QR…</span>}
    </div>
  );
}

// Dòng thông tin tài khoản dưới mã QR
export function BankLine({ bank }) {
  const info = bankByBin(bank?.bin);
  if (!info) return null;
  return (
    <div className="bq-line">
      <strong>{bank.holder || "—"}</strong>
      <span>
        {info.name} · {bank.account}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Hồ sơ: thêm / sửa / xóa tài khoản nhận tiền, xem và tải mã QR cá nhân
// ---------------------------------------------------------------------------
export function BankAccountDialog({ user, onSaved, onClose }) {
  const saved = user.bank?.bin && user.bank?.account ? user.bank : null;
  const [form, setForm] = useState({
    bin: saved?.bin || "",
    account: saved?.account || "",
    holder: saved?.holder || toHolderName(user.fullName),
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const account = form.account.replace(/\s/g, "");
  const holder = toHolderName(form.holder);
  const valid = Boolean(bankByBin(form.bin)) && /^[0-9A-Za-z]{4,19}$/.test(account) && holder.length >= 2;
  const changed = !saved || saved.bin !== form.bin || saved.account !== account || saved.holder !== holder;

  const save = async (e) => {
    e.preventDefault();
    if (!valid) {
      setError("Chọn ngân hàng, nhập số tài khoản (4–19 ký tự) và tên chủ tài khoản.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      onSaved(await updateProfile({ bank: { bin: form.bin, account, holder } }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm("Xóa tài khoản nhận tiền? Thủ quỹ sẽ không quét mã QR để trả tiền cho bạn được nữa.")) return;
    setBusy(true);
    try {
      onSaved(await updateProfile({ bank: null }));
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const download = async () => {
    const src = await toQrDataURL(buildVietQR({ bin: form.bin, account }), { width: 1024, margin: 3 });
    const a = document.createElement("a");
    a.href = src;
    a.download = `ma-qr-${account}.png`;
    a.click();
  };

  return createPortal(
    <Shell
      id="bq-title"
      title="Tài khoản nhận tiền"
      subtitle="Dùng để thủ quỹ quét mã QR trả lại tiền bạn đã trả trước. Chỉ thủ quỹ xem được số tài khoản của bạn."
      busy={busy}
      onClose={onClose}
    >
      <form className="pf-body" onSubmit={save} noValidate>
        <div className="pf-field">
          <label htmlFor="bq-bank">Ngân hàng</label>
          <div className="pf-input">
            <select id="bq-bank" value={form.bin} onChange={(e) => setForm({ ...form, bin: e.target.value })}>
              <option value="">Chọn ngân hàng…</option>
              {BANKS.map((b) => (
                <option key={b.bin} value={b.bin}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <Field
          id="bq-account"
          label="Số tài khoản"
          inputMode="numeric"
          value={form.account}
          onChange={(e) => setForm({ ...form, account: e.target.value })}
          maxLength={24}
          placeholder="VD 0123456789"
          autoComplete="off"
        />
        <Field
          id="bq-holder"
          label="Tên chủ tài khoản (không dấu)"
          value={form.holder}
          onChange={(e) => setForm({ ...form, holder: e.target.value })}
          onBlur={() => setForm((f) => ({ ...f, holder: toHolderName(f.holder) }))}
          maxLength={50}
        />

        {valid && (
          <div className="bq-preview">
            <VietQrImage bank={{ bin: form.bin, account }} size={200} />
            <BankLine bank={{ bin: form.bin, account, holder }} />
            <p className="pf-sub">Quét thử bằng app ngân hàng của bạn để chắc chắn đúng tài khoản trước khi lưu.</p>
            <button className="pf-btn pf-btn--ghost" type="button" onClick={download}>
              Tải mã QR
            </button>
          </div>
        )}

        {error && (
          <div className="pf-alert" role="alert">
            {error}
          </div>
        )}
        {saved && (
          <button className="bq-remove" type="button" disabled={busy} onClick={remove}>
            Xóa tài khoản nhận tiền
          </button>
        )}
        <Footer busy={busy} disabled={!valid || !changed} label={saved ? "Lưu thay đổi" : "Lưu tài khoản"} busyLabel="Đang lưu…" onClose={onClose} />
      </form>
    </Shell>,
    document.body,
  );
}

// ---------------------------------------------------------------------------
// Mở mã QR để chuyển tiền cho một người (đã có sẵn số tiền + nội dung)
// ---------------------------------------------------------------------------
export function PayQrDialog({ title, subtitle, bank, amount, note, onClose, top, children }) {
  return createPortal(
    <Shell id="bq-pay-title" title={title} subtitle={subtitle} onClose={onClose}>
      <div className="pf-body bq-pay">
        {top}
        {bank ? (
          <>
            <VietQrImage bank={bank} amount={amount} note={note} size={240} />
            {amount > 0 && <div className="bq-amount">{formatVND(amount)}</div>}
            <BankLine bank={bank} />
            {note && <p className="pf-sub">Nội dung: {note}</p>}
            <p className="pf-sub">Mở app ngân hàng, chọn quét mã QR: số tài khoản, số tiền và nội dung được điền sẵn.</p>
          </>
        ) : (
          <div className="pf-alert" role="alert">
            Người này chưa thêm tài khoản nhận tiền. Nhắc họ vào menu tài khoản (góc trên bên phải) → "Tài khoản nhận tiền".
          </div>
        )}
        {children}
      </div>
    </Shell>,
    document.body,
  );
}
