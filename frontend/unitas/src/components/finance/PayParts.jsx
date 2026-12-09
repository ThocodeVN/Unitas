import { useState } from "react";
import { formatVND } from "../../utils/format";
import "../../styles/payParts.css";

// Chọn khoản muốn đóng khi cùng lúc còn tiền nhà và góp sinh hoạt.
// parts = { carry, topup, rent }: số còn phải đóng của từng phần (máy chủ tính, xem remainingParts).
// Nợ tháng trước (carry) luôn được cộng vào, không bỏ chọn được.
export function usePayChoice(parts, remaining) {
  const [pick, setPick] = useState({ rent: true, topup: true });
  const rent = parts?.rent || 0;
  const topup = parts?.topup || 0;
  const carry = parts?.carry || 0;
  const choosable = rent > 0 && topup > 0;
  const amountFor = (p) => carry + (p.rent ? rent : 0) + (p.topup ? topup : 0);
  if (!choosable) return { choosable, amount: remaining || 0, purpose: undefined, tag: "", pick, setPick, amountFor, parts: { rent, topup, carry } };
  const amount = amountFor(pick);
  const purpose = pick.rent && !pick.topup ? "RENT" : pick.topup && !pick.rent ? "LIVING" : undefined;
  return { choosable, amount, purpose, tag: purpose === "RENT" ? "TIEN NHA" : purpose === "LIVING" ? "SINH HOAT" : "", pick, setPick, amountFor, parts: { rent, topup, carry } };
}

// onAmount(số tiền mới): gọi khi đổi lựa chọn (hộp có ô nhập số tiền thì cập nhật theo)
export function PayParts({ choice, monthLabel, disabled, onAmount }) {
  if (!choice.choosable) return null;
  const { pick, setPick, parts, amountFor } = choice;
  // Luôn phải còn ít nhất một khoản được chọn
  const toggle = (key) => {
    const other = key === "rent" ? "topup" : "rent";
    if (pick[key] && !pick[other]) return;
    const next = { ...pick, [key]: !pick[key] };
    setPick(next);
    onAmount?.(amountFor(next));
  };
  const rows = [
    { key: "rent", title: `Tiền nhà ${monthLabel}`, hint: "Phần tiền phòng, điện nước của bạn", amount: parts.rent },
    { key: "topup", title: "Góp sinh hoạt", hint: "Các đợt thủ quỹ gọi góp", amount: parts.topup },
  ];
  return (
    <fieldset className="pp" disabled={disabled}>
      <legend className="pp-legend">Chọn khoản muốn đóng</legend>
      {rows.map((r) => (
        <label key={r.key} className={`pp-row${pick[r.key] ? " is-on" : ""}`}>
          <input type="checkbox" checked={pick[r.key]} onChange={() => toggle(r.key)} />
          <span className="pp-box" aria-hidden="true">
            <svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" /></svg>
          </span>
          <span className="pp-text">
            <strong>{r.title}</strong>
            <small>{r.hint}</small>
          </span>
          <b className="pp-amount">{formatVND(r.amount)}</b>
        </label>
      ))}
      {parts.carry > 0 && <p className="pp-carry">Đã cộng nợ tháng trước {formatVND(parts.carry)}.</p>}
    </fieldset>
  );
}
