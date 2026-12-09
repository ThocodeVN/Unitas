import { useEffect, useState } from "react";
import { formatVND } from "../../utils/format";

// Bộ thành phần nhỏ dùng chung cho các trang Tài chính (Thanh toán, Quỹ chung)

const TZ = "Asia/Ho_Chi_Minh";

// Tháng hiện tại theo giờ Việt Nam: "YYYY-MM"
export const thisPeriod = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date()).slice(0, 7);

// "2026-11" + n tháng
export function shiftPeriod(period, n) {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

// "2026-11" -> "Tháng 11/2026"
export const monthTitle = (period) => (period ? `Tháng ${Number(period.slice(5))}/${period.slice(0, 4)}` : "");

// "2026-12-10" -> "10/12"
export const shortDate = (value) => {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value.slice(8)}/${value.slice(5, 7)}`;
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit" }).format(new Date(value));
};

export const dateTime = (value) =>
  new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value));

// Số ngày từ hôm nay tới "YYYY-MM-DD" (âm = đã quá)
export function daysUntil(value) {
  if (!value) return null;
  const [y, m, d] = value.split("-").map(Number);
  const due = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((due - today) / 86_400_000);
}

export const dueText = (days) =>
  days === null ? "" : days < 0 ? `quá hạn ${-days} ngày` : days === 0 ? "hạn hôm nay" : `còn ${days} ngày`;

// Số tiền có dấu (âm hiện dấu trừ thật)
export const money = (n) => (n < 0 ? `−${formatVND(-n)}` : formatVND(n));

// Nhãn trạng thái nhỏ: tone = ok | wait | due | muted | bad
export function Pill({ tone = "muted", children }) {
  return <span className={`fn-pill is-${tone}`}>{children}</span>;
}

// Ô nhập tiền có dấu chấm nghìn. value là chuỗi chữ số ("" = trống)
export function MoneyInput({ id, value, onChange, autoFocus, placeholder = "0", label }) {
  return (
    <label className="fn-money" htmlFor={id}>
      {label && <span className="fn-sr">{label}</span>}
      <input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={value === "" || value === undefined ? "" : Number(value).toLocaleString("vi-VN")}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 12))}
      />
      <span aria-hidden="true">đ</span>
    </label>
  );
}

// Thông báo nổi tự tắt sau 4 giây
export function useNotice() {
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (!notice) return undefined;
    const t = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);
  return [notice, setNotice];
}

export function Toast({ text }) {
  if (!text) return null;
  return (
    <div className="fn-toast" role="status">
      {text}
    </div>
  );
}

// Ảnh chụp -> JPEG thu nhỏ (gửi đi đọc / lưu kèm kỳ)
export function shrinkImage(file, maxSide = 1600, quality = 0.8) {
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

// Ảnh vừa chọn, thu nhỏ để gửi lên (tối đa ~850KB)
export async function pickImage(file) {
  let img = await shrinkImage(file);
  if (img.length > 850_000) img = await shrinkImage(file, 1200, 0.6);
  return img;
}

// Trạng thái đóng tiền của một người trong kỳ (dùng cho danh sách cả phòng)
export function memberState(row, closed) {
  if (!row) return { tone: "muted", label: "—" };
  if (row.mustPay === 0) {
    if (!closed && row.previewMustPay > 0) return { tone: "muted", label: "Chưa gửi" };
    return { tone: "muted", label: "Không phải đóng" };
  }
  if (row.remaining === 0 && row.pending === 0) return { tone: "ok", label: "Đã đóng đủ" };
  if (row.remaining === 0) return { tone: "wait", label: "Chờ xác nhận" };
  if (row.paid + row.pending > 0) return { tone: "wait", label: "Đóng một phần" };
  return { tone: "due", label: "Chưa đóng" };
}
