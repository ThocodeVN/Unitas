import { useEffect, useState } from "react";
import { Shell } from "../ProfileDialogs";
import { VietQrImage, BankLine } from "../BankQr";
import Icon from "../Icon";
import { formatVND } from "../../utils/format";
import {
  createPayment,
  createTopup,
  payLandlord,
  saveFundCredit,
  saveSchedule,
  saveSplit,
} from "../../services/billApi";
import { useAutoPaid } from "../../utils/useAutoPaid";
import { MoneyInput, monthTitle, pickImage } from "./kit";
import { PayParts, usePayChoice } from "./PayParts";

// Các hộp thoại của trang Tài chính. Dùng chung khung Shell (nền tối) như mọi hộp thoại khác của app.

function Foot({ busy, onClose, submitLabel, busyLabel = "Đang lưu…", disabled, cancelLabel = "Hủy" }) {
  return (
    <footer className="pf-foot">
      <button className="pf-btn pf-btn--ghost" type="button" disabled={busy} onClick={onClose}>
        {cancelLabel}
      </button>
      <button className="pf-btn" type="submit" disabled={busy || disabled}>
        {busy ? busyLabel : submitLabel}
      </button>
    </footer>
  );
}

const Err = ({ text }) => (text ? <p className="fn-dlg-error" role="alert">{text}</p> : null);

// Chạy một thao tác gửi lên máy chủ: bật busy, bắt lỗi
function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

// ---------- Đóng tiền: nhập số tiền, quét mã QR của thủ quỹ, báo đã chuyển ----------
// Thủ quỹ tự đóng thì ghi nhận luôn (không cần xác nhận)
// parts: phần còn phải đóng { carry, topup, rent } (còn cả hai khoản thì cho chọn đóng khoản nào).
// transferCode: chuỗi, hoặc hàm (tag) => chuỗi để chèn "TIEN NHA" / "SINH HOAT" khi chỉ đóng một khoản.
export function PayDialog({ period, remaining, parts, bank, transferCode, autoPay, isTreasurer, onClose, onDone, onPaid }) {
  const choice = usePayChoice(parts, remaining);
  const [amount, setAmount] = useState(String(choice.amount || ""));
  const { busy, error, setError, run } = useSubmit();
  const value = Number(amount) || 0;
  const code = typeof transferCode === "function" ? transferCode(choice.tag) : transferCode;
  const note = autoPay ? code : `${code} ${value || ""}`.trim();
  const purpose = choice.choosable ? choice.purpose : undefined;
  useAutoPaid(Boolean(autoPay) && !busy, period, onPaid);
  // Đã bật tự xác nhận: chuyển khoản xong là app tự ghi nhận, không có nút báo.
  // Chỉ còn đường báo khi đưa tiền mặt (SePay không thấy được tiền mặt).
  const waiting = Boolean(autoPay) && !isTreasurer;
  const send = (cash) => {
    if (!value) return setError("Nhập số tiền bạn đóng.");
    run(async () => {
      const { bill, auto } = await createPayment(period, { amount: value, purpose, ...(cash ? { source: "CASH", note: "Đưa tiền mặt" } : { source: "ACCOUNT" }) });
      if (auto) onPaid(bill, value);
      else onDone(bill, value);
    });
  };
  const submit = (e) => {
    e.preventDefault();
    if (!waiting) send(false);
  };
  return (
    <Shell id="fn-pay-title" title={`Đóng tiền ${monthTitle(period).toLowerCase()}`} subtitle={isTreasurer ? "Bạn là thủ quỹ: tiền được ghi vào quỹ ngay." : autoPay ? "Quét mã và chuyển khoản, app tự ghi nhận." : "Chuyển khoản cho thủ quỹ rồi bấm “Tôi đã chuyển”."} busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={submit} noValidate>
        <PayParts choice={choice} monthLabel={monthTitle(period).toLowerCase()} disabled={busy} onAmount={(v) => setAmount(String(v))} />
        <label className="fn-dlg-label" htmlFor="fn-pay-amount">Số tiền đóng</label>
        <MoneyInput id="fn-pay-amount" value={amount} onChange={setAmount} />
        {value > remaining && remaining > 0 && <p className="fn-dlg-hint">Đóng dư {formatVND(value - remaining)}: phần dư tự trừ vào tháng sau.</p>}
        {value > 0 && value < remaining && <p className="fn-dlg-hint">Đóng trước một phần, còn {formatVND(remaining - value)} đóng sau.</p>}

        {!isTreasurer && (
          bank ? (
            <div className="fn-qr">
              <VietQrImage bank={bank} amount={value} note={note} size={176} />
              <div className="fn-qr-info">
                <BankLine bank={bank} />
                <span>Nội dung: <b>{note}</b></span>
                <small>Mở app ngân hàng, quét mã là đủ số tài khoản, số tiền và nội dung.</small>
              </div>
            </div>
          ) : (
            <p className="fn-dlg-note">
              Thủ quỹ chưa thêm tài khoản nhận tiền. Hãy chuyển khoản hoặc đưa tiền mặt trực tiếp cho thủ quỹ, rồi bấm “Tôi đã chuyển”.
            </p>
          )
        )}
        {waiting && (
          <>
            <p className="fn-dlg-wait" role="status">Chuyển khoản xong là app tự ghi nhận, không cần báo. Nhớ giữ nguyên nội dung.</p>
            <p className="fn-cash">
              Đưa tiền mặt cho thủ quỹ?{" "}
              <button type="button" disabled={busy || !value} onClick={() => send(true)}>{busy ? "Đang gửi…" : `Báo đã đưa ${value ? formatVND(value) : ""} tiền mặt`}</button>
            </p>
          </>
        )}
        {!isTreasurer && !autoPay && <p className="fn-dlg-hint">Tiền vào quỹ sau khi thủ quỹ xác nhận đã nhận đúng số tiền.</p>}
        <Err text={error} />
        {waiting ? (
          <footer className="pf-foot">
            <button className="pf-btn pf-btn--ghost" type="button" disabled={busy} onClick={onClose}>Đóng</button>
          </footer>
        ) : (
          <Foot busy={busy} onClose={onClose} disabled={!value} submitLabel={isTreasurer ? "Ghi vào quỹ" : "Tôi đã chuyển"} busyLabel="Đang gửi…" />
        )}
      </form>
    </Shell>
  );
}

// ---------- Hỏi lý do (thay cho window.prompt) ----------
export function ReasonDialog({ title, subtitle, label = "Lý do", placeholder, submitLabel = "Gửi", required = true, onClose, onSubmit }) {
  const [reason, setReason] = useState("");
  const { busy, error, setError, run } = useSubmit();
  const submit = (e) => {
    e.preventDefault();
    if (required && !reason.trim()) return setError("Hãy ghi lý do để cả phòng hiểu.");
    run(() => onSubmit(reason.trim()));
  };
  return (
    <Shell id="fn-reason-title" title={title} subtitle={subtitle} busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={submit} noValidate>
        <label className="fn-dlg-label" htmlFor="fn-reason">{label}</label>
        <textarea id="fn-reason" className="fn-dlg-input" rows="3" maxLength={200} autoFocus placeholder={placeholder} value={reason} onChange={(e) => setReason(e.target.value)} />
        <Err text={error} />
        <Foot busy={busy} onClose={onClose} submitLabel={submitLabel} busyLabel="Đang gửi…" />
      </form>
    </Shell>
  );
}

// ---------- Gọi góp quỹ sinh hoạt ----------
const TOPUP_QUICK = [100_000, 200_000, 300_000, 500_000];
export function TopupDialog({ period, memberCount, round, onClose, onDone }) {
  const [amount, setAmount] = useState("300000");
  const [note, setNote] = useState("");
  const { busy, error, setError, run } = useSubmit();
  const value = Number(amount) || 0;
  const submit = (e) => {
    e.preventDefault();
    if (!value) return setError("Nhập số tiền mỗi người góp.");
    run(async () => {
      const { bill } = await createTopup(period, value, note.trim());
      onDone(bill, value);
    });
  };
  return (
    <Shell id="fn-topup-title" title={`Gọi góp sinh hoạt · đợt ${round}`} subtitle="Cả phòng được báo ngay. Mỗi người thấy khoản này trong phần cần đóng của mình." busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={submit} noValidate>
        <label className="fn-dlg-label" htmlFor="fn-topup-amount">Mỗi người góp</label>
        <MoneyInput id="fn-topup-amount" value={amount} onChange={setAmount} autoFocus />
        <div className="fn-chips">
          {TOPUP_QUICK.map((v) => (
            <button key={v} type="button" className={`fn-chip${value === v ? " is-on" : ""}`} onClick={() => setAmount(String(v))}>
              {formatVND(v)}
            </button>
          ))}
        </div>
        <label className="fn-dlg-label" htmlFor="fn-topup-note">Ghi chú <small>· không bắt buộc</small></label>
        <input id="fn-topup-note" className="fn-dlg-input" maxLength={100} placeholder="VD: đi chợ tuần 2" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="fn-dlg-sum"><span>Cả phòng ({memberCount} người)</span><strong>{formatVND(value * memberCount)}</strong></div>
        <Err text={error} />
        <Foot busy={busy} onClose={onClose} disabled={!value} submitLabel="Gọi góp" busyLabel="Đang gửi…" />
      </form>
    </Shell>
  );
}

// ---------- Ghi đã trả chủ nhà (bắt buộc ảnh hóa đơn) ----------
export function LandlordDialog({ period, amountDue, fund, onClose, onDone }) {
  const [amount, setAmount] = useState(String(amountDue || ""));
  const [image, setImage] = useState("");
  const [note, setNote] = useState("");
  const { busy, error, setError, run } = useSubmit();
  const value = Number(amount) || 0;
  const short = value - fund; // > 0: quỹ không đủ trả
  const pick = async (file) => {
    if (!file) return;
    try {
      setImage(await pickImage(file));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    if (!value) return setError("Nhập số tiền đã trả chủ nhà.");
    if (short > 0) return setError(`Quỹ còn thiếu ${formatVND(short)}, chưa đủ để trả chủ nhà.`);
    if (!image) return setError("Chụp hóa đơn hoặc ảnh chuyển khoản để cả phòng xem.");
    run(async () => {
      const { bill } = await payLandlord(period, { amount: value, source: "ACCOUNT", image, note: note.trim() });
      onDone(bill);
    });
  };
  return (
    <Shell id="fn-landlord-title" title={`Trả chủ nhà · ${monthTitle(period).toLowerCase()}`} subtitle="Quỹ tự trừ số tiền này thành một khoản chi “Tiền nhà”. Cả phòng xem được hóa đơn." busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={submit} noValidate>
        <label className={`fn-photo${image ? " has-image" : ""}`}>
          {image ? <img src={image} alt="Hóa đơn trả chủ nhà" /> : <span className="fn-photo-icon"><Icon name="receipt" /></span>}
          <span>
            <strong>{image ? "Đổi ảnh khác" : "Chụp hóa đơn / ảnh chuyển khoản"}</strong>
            <small>{image ? "Ảnh này hiện cho cả phòng xem." : "Bắt buộc, để mọi người biết tiền nhà đã trả."}</small>
          </span>
          <input type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />
        </label>
        <label className="fn-dlg-label" htmlFor="fn-landlord-amount">Số tiền đã trả</label>
        <MoneyInput id="fn-landlord-amount" value={amount} onChange={setAmount} />
        {value > 0 && value !== amountDue && <p className="fn-dlg-hint">Khác tiền nhà {formatVND(amountDue)}: ghi chú lý do bên dưới.</p>}
        <div className="fn-dlg-sum"><span>Quỹ còn</span><strong>{formatVND(fund)}</strong></div>
        {short > 0 && <p className="fn-dlg-hint is-bad">Quỹ còn thiếu {formatVND(short)}, chưa đủ để trả chủ nhà.</p>}
        <label className="fn-dlg-label" htmlFor="fn-landlord-note">Ghi chú <small>· không bắt buộc</small></label>
        <input id="fn-landlord-note" className="fn-dlg-input" maxLength={200} placeholder="VD: chủ nhà giảm 50k tiền nước" value={note} onChange={(e) => setNote(e.target.value)} />
        <Err text={error} />
        <Foot busy={busy} onClose={onClose} disabled={!value || !image || short > 0} submitLabel="Xác nhận đã trả" />
      </form>
    </Shell>
  );
}

// ---------- Dùng quỹ dư trừ vào tiền nhà ----------
// available = quỹ sinh hoạt còn + số đang trừ của kỳ này; tối đa bằng phần tiền nhà chung
export function FundCreditDialog({ period, current, available, sharedTotal, alertAt, memberCount, closed, onClose, onDone }) {
  const cap = Math.max(0, Math.min(available, sharedTotal));
  const keep = Math.max(0, Math.min(cap, available - alertAt));
  const options = [
    { key: "none", label: "Không trừ", amount: 0 },
    ...(keep > 0 && keep < cap ? [{ key: "keep", label: `Trừ ${formatVND(keep)}`, hint: `chừa lại ${formatVND(alertAt)} để chi tiêu`, amount: keep }] : []),
    ...(cap > 0 ? [{ key: "all", label: `Trừ hết ${formatVND(cap)}`, hint: "dùng toàn bộ quỹ dư", amount: cap }] : []),
  ];
  const initial = options.find((o) => o.amount === current)?.key || (current ? "custom" : "none");
  const [pick, setPick] = useState(initial);
  const [custom, setCustom] = useState(current ? String(current) : "");
  const { busy, error, setError, run } = useSubmit();
  const value = pick === "custom" ? Number(custom) || 0 : options.find((o) => o.key === pick)?.amount || 0;
  const submit = (e) => {
    e.preventDefault();
    if (value > cap) return setError(`Tối đa ${formatVND(cap)}.`);
    run(async () => {
      const { bill } = await saveFundCredit(period, value);
      onDone(bill, value);
    });
  };
  return (
    <Shell id="fn-credit-title" title="Dùng quỹ dư trừ tiền nhà" subtitle={`Quỹ sinh hoạt còn dư dùng được ${formatVND(available)}. Mọi người đóng ít đi, lúc trả chủ nhà phần còn lại lấy từ quỹ.`} busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={submit} noValidate>
        <div className="fn-choices fn-choices--list" role="radiogroup">
          {options.map((o) => (
            <button key={o.key} type="button" role="radio" aria-checked={pick === o.key} className={`fn-choice${pick === o.key ? " is-on" : ""}`} onClick={() => setPick(o.key)}>
              <strong>{o.label}</strong>
              {o.hint && <small>{o.hint}</small>}
            </button>
          ))}
          <button type="button" role="radio" aria-checked={pick === "custom"} className={`fn-choice${pick === "custom" ? " is-on" : ""}`} onClick={() => setPick("custom")}>
            <strong>Số khác</strong>
          </button>
        </div>
        {pick === "custom" && <MoneyInput id="fn-credit-amount" value={custom} onChange={setCustom} autoFocus label="Số tiền trừ" />}
        {value > 0 && memberCount > 0 && <p className="fn-dlg-hint">Mỗi người bớt khoảng {formatVND(Math.round(value / memberCount))}.</p>}
        {closed && <p className="fn-dlg-hint">Kỳ đã gửi: thay đổi được ghi vào lịch sử điều chỉnh và báo cả phòng.</p>}
        <Err text={error} />
        <Foot busy={busy} onClose={onClose} disabled={value === current} submitLabel="Lưu" />
      </form>
    </Shell>
  );
}

// ---------- Cách chia khoản chung ----------
function equalShares(total, count) {
  if (!count) return [];
  const base = Math.floor(total / count);
  let rest = total - base * count;
  return Array.from({ length: count }, () => {
    const extra = rest > 0 ? 1 : 0;
    rest -= extra;
    return base + extra;
  });
}
export function SplitDialog({ period, sharedTotal, members, splitMode, manualShares, closed, onClose, onDone }) {
  const equal = equalShares(sharedTotal, members.length);
  const [mode, setMode] = useState(splitMode || "equal");
  const [amounts, setAmounts] = useState(() =>
    Object.fromEntries(members.map((m, i) => [m.id, String(manualShares?.[m.id] ?? equal[i] ?? 0)])),
  );
  const [reason, setReason] = useState("");
  const { busy, error, setError, run } = useSubmit();
  const total = members.reduce((s, m) => s + (Number(amounts[m.id]) || 0), 0);
  const matched = mode === "equal" || total === sharedTotal;
  const submit = (e) => {
    e.preventDefault();
    if (!matched) return setError(`Tổng phải đúng ${formatVND(sharedTotal)}.`);
    if (closed && !reason.trim()) return setError("Kỳ đã gửi: ghi lý do đổi cách chia.");
    run(async () => {
      const { bill } = await saveSplit(period, {
        splitMode: mode,
        shares: members.map((m) => ({ userId: m.id, amount: Number(amounts[m.id]) || 0 })),
        reason: reason.trim(),
      });
      onDone(bill);
    });
  };
  return (
    <Shell id="fn-split-title" title="Cách chia tiền nhà" subtitle={`Các khoản chung, tổng ${formatVND(sharedTotal)}. Khoản “mỗi người” không bị ảnh hưởng.`} busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={submit} noValidate>
        <div className="fn-choices" role="radiogroup">
          <button type="button" role="radio" aria-checked={mode === "equal"} className={`fn-choice${mode === "equal" ? " is-on" : ""}`} onClick={() => setMode("equal")}>
            <strong>Chia đều</strong>
            <small>Mỗi người {formatVND(equal[0] || 0)}</small>
          </button>
          <button type="button" role="radio" aria-checked={mode === "manual"} className={`fn-choice${mode === "manual" ? " is-on" : ""}`} onClick={() => setMode("manual")}>
            <strong>Nhập tay</strong>
            <small>VD phòng to đóng nhiều hơn</small>
          </button>
        </div>
        {mode === "manual" && (
          <>
            <ul className="fn-dlg-rows">
              {members.map((m) => (
                <li key={m.id}>
                  <span>{m.name}</span>
                  <MoneyInput id={`fn-split-${m.id}`} label={`Phần của ${m.name}`} value={amounts[m.id]} onChange={(v) => setAmounts((a) => ({ ...a, [m.id]: v }))} />
                </li>
              ))}
            </ul>
            <p className={`fn-dlg-hint${matched ? "" : " is-bad"}`}>
              Đã nhập {formatVND(total)} / {formatVND(sharedTotal)}
              {matched ? " · khớp" : total < sharedTotal ? ` · thiếu ${formatVND(sharedTotal - total)}` : ` · thừa ${formatVND(total - sharedTotal)}`}
            </p>
          </>
        )}
        {closed && (
          <>
            <label className="fn-dlg-label" htmlFor="fn-split-reason">Lý do (kỳ đã gửi)</label>
            <input id="fn-split-reason" className="fn-dlg-input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
          </>
        )}
        <Err text={error} />
        <Foot busy={busy} onClose={onClose} disabled={!matched} submitLabel="Lưu cách chia" />
      </form>
    </Shell>
  );
}

// ---------- Hạn đóng và nhắc ----------
const REMINDERS = [
  { value: 7, label: "Trước 7 ngày" },
  { value: 3, label: "Trước 3 ngày" },
  { value: 1, label: "Trước 1 ngày" },
  { value: 0, label: "Đúng hạn" },
];
export function ScheduleDialog({ period, dueDate, reminders, repeatMonthly, onClose, onDone }) {
  const [date, setDate] = useState(dueDate || "");
  const [picked, setPicked] = useState(reminders || []);
  const { busy, error, setError, run } = useSubmit();
  const toggle = (v) => setPicked((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v].sort((a, b) => b - a)));
  const submit = (e) => {
    e.preventDefault();
    if (!date) return setError("Chọn hạn đóng.");
    run(async () => {
      const { bill } = await saveSchedule(period, { dueDate: date, reminders: picked, repeatMonthly });
      onDone(bill);
    });
  };
  return (
    <Shell id="fn-schedule-title" title="Hạn đóng và nhắc" subtitle="Ai chưa đóng sẽ nhận thông báo vào các mốc đã chọn." busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={submit} noValidate>
        <label className="fn-dlg-label" htmlFor="fn-due">Hạn đóng</label>
        <input id="fn-due" type="date" className="fn-dlg-input" value={date} onChange={(e) => setDate(e.target.value)} />
        <span className="fn-dlg-label">Nhắc người chưa đóng</span>
        <div className="fn-chips">
          {REMINDERS.map((r) => (
            <button key={r.value} type="button" aria-pressed={picked.includes(r.value)} className={`fn-chip${picked.includes(r.value) ? " is-on" : ""}`} onClick={() => toggle(r.value)}>
              {r.label}
            </button>
          ))}
        </div>
        <Err text={error} />
        <Foot busy={busy} onClose={onClose} submitLabel="Lưu" />
      </form>
    </Shell>
  );
}

// ---------- Xem ảnh (phiếu thu, hóa đơn trả chủ nhà) ----------
export function ImageDialog({ title, subtitle, load, onClose }) {
  const [state, setState] = useState({ image: "", error: "" });
  useEffect(() => {
    let active = true;
    load()
      .then(({ image }) => active && setState({ image, error: "" }))
      .catch((err) => active && setState({ image: "", error: err.message }));
    return () => {
      active = false;
    };
  }, [load]);
  return (
    <Shell id="fn-image-title" title={title} subtitle={subtitle} onClose={onClose}>
      <div className="pf-body fn-dlg fn-dlg--image">
        {state.error ? (
          <p className="fn-dlg-error">{state.error}</p>
        ) : state.image ? (
          <a href={state.image} target="_blank" rel="noreferrer" title="Mở ảnh cỡ lớn">
            <img className="fn-image" src={state.image} alt={title} />
          </a>
        ) : (
          <p className="fn-dlg-hint">Đang tải ảnh…</p>
        )}
      </div>
    </Shell>
  );
}
