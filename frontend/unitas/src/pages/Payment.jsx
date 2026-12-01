import { useEffect, useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import QRCode from "qrcode";
import Icon from "../components/Icon";
import { formatVND } from "../utils/format";
import "../styles/payment.css";

const MOCK_FEES = [
  { id: "electricity", name: "Tiền điện", amount: 1_240_000, detail: "Điện tháng này" },
  { id: "water", name: "Tiền nước", amount: 480_000, detail: "Nước sinh hoạt" },
  { id: "internet", name: "Internet", amount: 320_000, detail: "Gói internet tháng" },
  { id: "supplies", name: "Đồ dùng chung", amount: 240_000, detail: "Nước rửa chén, túi rác…" },
];

const MOCK_NAMES = ["Minh Anh", "Hà My", "Quốc Bảo", "Lan Chi"];
const REMINDER_OPTIONS = [
  { value: 7, label: "Trước 7 ngày" },
  { value: 5, label: "Trước 5 ngày" },
  { value: 3, label: "Trước 3 ngày" },
  { value: 1, label: "Trước 1 ngày" },
  { value: 0, label: "Đúng hạn" },
];

function getDefaultDeadline() {
  const today = new Date();
  const thisMonthDeadline = new Date(today.getFullYear(), today.getMonth(), 25);
  const deadline = thisMonthDeadline > today
    ? thisMonthDeadline
    : new Date(today.getFullYear(), today.getMonth() + 1, 5);
  return `${deadline.getFullYear()}-${String(deadline.getMonth() + 1).padStart(2, "0")}-${String(deadline.getDate()).padStart(2, "0")}`;
}

function getMembers(room, me) {
  const roomMembers = (room?.listMember || []).map((member) => ({
    id: String(member._id),
    name: member.fullName || member.username || "Thành viên",
    role: member.roleInRoom,
  }));

  if (!roomMembers.length) {
    roomMembers.push({
      id: String(me?._id || "demo-you"),
      name: me?.fullName || "Bạn",
      role: "TREASURER",
    });
  }

  const currentId = String(me?._id || roomMembers[0].id);
  const hasCurrentUser = roomMembers.some((member) => member.id === currentId);
  if (!hasCurrentUser) {
    roomMembers[0] = {
      ...roomMembers[0],
      id: currentId,
      name: me?.fullName || roomMembers[0].name,
      role: "TREASURER",
    };
  }

  for (let index = 0; roomMembers.length < 4; index += 1) {
    roomMembers.push({
      id: `demo-member-${index + 1}`,
      name: MOCK_NAMES[roomMembers.length % MOCK_NAMES.length],
      role: "MEMBER",
      mock: true,
    });
  }

  return roomMembers.map((member, index) => ({
    ...member,
    isCurrent: member.id === currentId || (!hasCurrentUser && index === 0),
  }));
}

function getMonthLabel(date = new Date()) {
  return new Intl.DateTimeFormat("vi-VN", { month: "long", year: "numeric" }).format(date);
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

function buildShares(total, weights) {
  if (!weights.length) return [];
  const weightTotal = weights.reduce((sum, value) => sum + value, 0);
  const safeWeights = weightTotal > 0 ? weights : weights.map(() => 1);
  const safeTotal = safeWeights.reduce((sum, value) => sum + value, 0);
  const shares = safeWeights.map((value) => Math.floor((total * value) / safeTotal));
  let remainder = total - shares.reduce((sum, value) => sum + value, 0);
  for (let index = 0; remainder > 0; index = (index + 1) % shares.length) {
    shares[index] += 1;
    remainder -= 1;
  }
  return shares;
}

function getEqualAmounts(total, count) {
  return buildShares(total, Array.from({ length: count }, () => 1));
}

function allocateFees(fees, memberTotals) {
  const allocations = {};
  let remainingAmounts = [...memberTotals];
  let remainingTotal = memberTotals.reduce((sum, amount) => sum + amount, 0);

  fees.forEach((fee, feeIndex) => {
    if (feeIndex === fees.length - 1) {
      allocations[fee.id] = remainingAmounts;
      return;
    }

    const exactAmounts = remainingAmounts.map((amount) => (fee.amount * amount) / remainingTotal);
    const amounts = exactAmounts.map(Math.floor);
    let remainder = fee.amount - amounts.reduce((sum, amount) => sum + amount, 0);
    const memberOrder = exactAmounts
      .map((amount, index) => ({ index, fraction: amount - amounts[index] }))
      .sort((a, b) => b.fraction - a.fraction)
      .map(({ index }) => index);

    for (let cursor = 0; remainder > 0; cursor = (cursor + 1) % memberOrder.length) {
      const memberIndex = memberOrder[cursor];
      if (amounts[memberIndex] < remainingAmounts[memberIndex]) {
        amounts[memberIndex] += 1;
        remainder -= 1;
      }
    }

    allocations[fee.id] = amounts;
    remainingAmounts = remainingAmounts.map((amount, index) => amount - amounts[index]);
    remainingTotal -= fee.amount;
  });

  return allocations;
}

function PaymentModal({
  flow,
  amount,
  rows,
  roomName,
  monthLabel,
  dueDateLabel,
  daysLeft,
  paymentStatus,
  invoiceTotal,
  outstandingTotal,
  selectedTotal,
  selections,
  onClose,
  onContinue,
  onPaid,
  onToggleSelection,
  onAmountChange,
}) {
  const [qr, setQr] = useState("");
  const [qrError, setQrError] = useState("");
  const transferText = `UNITAS-DEMO|${roomName}|${monthLabel}|${amount}`;

  useEffect(() => {
    if (flow !== "qr") return undefined;
    let active = true;
    setQr("");
    setQrError("");
    QRCode.toDataURL(transferText, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#171714", light: "#ffffff" },
    })
      .then((dataUrl) => {
        if (active) setQr(dataUrl);
      })
      .catch(() => {
        if (active) setQrError("Chưa tạo được mã QR. Hãy thử lại.");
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
            <p className="pay-dialog-copy">Chọn khoản muốn đóng và chỉnh số tiền cho từng khoản.</p>
            <div className="pay-bill-list">
              {rows.map((row) => {
                const selection = selections[row.id] || { selected: !row.paid, amount: row.remainingAmount };
                return (
                  <div className={`pay-bill-row${row.paid ? " is-paid" : ""}`} key={row.id}>
                    <span className="pay-bill-name">
                      <strong>{row.name}</strong>
                      <small>
                        {row.paid
                          ? "Đã thanh toán"
                          : row.partial
                            ? `Đã đóng ${formatVND(row.paidAmount)} · còn ${formatVND(row.remainingAmount)}`
                            : `Còn cần đóng ${formatVND(row.remainingAmount)}`}
                      </small>
                    </span>
                    {row.paid ? (
                      <span className="pay-bill-paid">Đã đóng</span>
                    ) : (
                      <div className="pay-bill-controls">
                        <label className="pay-bill-select">
                          <input
                            type="checkbox"
                            checked={selection.selected}
                            onChange={(event) => onToggleSelection(row.id, event.target.checked)}
                          />
                          <span>Chọn</span>
                        </label>
                        <label className="pay-bill-amount">
                          <span className="pay-sr-only">Số tiền đóng cho {row.name}</span>
                          <input
                            type="number"
                            min="0"
                            max={row.remainingAmount}
                            step="1"
                            value={selection.amount}
                            disabled={!selection.selected}
                            onChange={(event) => onAmountChange(row.id, event.target.value)}
                          />
                          <span>₫</span>
                        </label>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="pay-modal-total">
              <div><span>Tổng hóa đơn</span><strong>{formatVND(invoiceTotal)}</strong></div>
              <div><span>Còn phải thanh toán</span><strong>{formatVND(outstandingTotal)}</strong></div>
              <div className="pay-modal-selected"><span>Thanh toán đợt này</span><strong>{formatVND(selectedTotal)}</strong></div>
            </div>
            <div className="pay-dialog-actions">
              <button className="pay-button pay-button--quiet" type="button" onClick={onClose}>Đóng</button>
              <button className="pay-button pay-button--primary" type="button" disabled={!selectedTotal} onClick={onContinue}>
                Tiếp tục thanh toán <Icon name="arrow-right" />
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="pay-overline">Thanh toán mô phỏng</p>
            <h2 id="pay-dialog-title">Quét mã QR để thanh toán</h2>
            <p className="pay-dialog-copy">Hạn thanh toán: {dueDateLabel}</p>
            <div className="pay-qr-amount">{formatVND(amount)}</div>
            <div className="pay-qr-frame">
              {qr ? <img src={qr} alt="Mã QR thanh toán mô phỏng" /> : <span>{qrError || "Đang tạo mã QR…"}</span>}
            </div>
            <div className="pay-qr-caption">
              <strong>{roomName}</strong>
              <span>Nội dung: {transferText}</span>
            </div>
            <div className="pay-demo-warning">
              Đây là mã QR mẫu để xem giao diện, chưa liên kết ngân hàng và không dùng để chuyển tiền thật.
            </div>
            <div className="pay-dialog-actions">
              <button className="pay-button pay-button--quiet" type="button" onClick={onClose}>Đóng</button>
              <button className="pay-button pay-button--primary" type="button" onClick={onPaid}>Tôi đã thanh toán</button>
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
  saved,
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
              <small>Chọn một hoặc nhiều mốc</small>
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

        <div className="pay-schedule-footer">
          {saved && <span><Icon name="shield" /> Đã lưu lịch mẫu</span>}
          <button className="pay-button pay-button--primary" type="button" onClick={onSave}>
            Lưu lịch thanh toán
          </button>
        </div>
      </section>
    </div>
  );
}

export default function Payment() {
  const { me, room, isTreasurer } = useOutletContext();
  const members = useMemo(() => getMembers(room, me), [room, me]);
  const currentMemberIndex = Math.max(0, members.findIndex((member) => member.isCurrent));
  const currentMember = members[currentMemberIndex];
  const monthLabel = getMonthLabel();
  const [deadline, setDeadline] = useState(getDefaultDeadline);
  const [reminders, setReminders] = useState([7, 3, 1, 0]);
  const [repeatMonthly, setRepeatMonthly] = useState(true);
  const [savedSchedule, setSavedSchedule] = useState(false);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [splitMode, setSplitMode] = useState("equal");
  const [contributions, setContributions] = useState({});
  const feeTotal = MOCK_FEES.reduce((sum, fee) => sum + fee.amount, 0);
  const defaultAmounts = useMemo(() => getEqualAmounts(feeTotal, members.length), [feeTotal, members.length]);
  const contributionValues = useMemo(() => members.map((member, index) => {
    const value = contributions[member.id] ?? defaultAmounts[index];
    if (String(value).trim() === "") return null;
    const amount = Number(value);
    return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
  }), [contributions, defaultAmounts, members]);
  const contributionTotal = contributionValues.reduce((sum, value) => sum + (value ?? 0), 0);
  const contributionTotalValid = contributionValues.every((value) => value !== null) && contributionTotal === feeTotal;
  const hasInvalidContribution = contributionValues.some((value) => value === null);
  const [savedSplit, setSavedSplit] = useState(false);
  const [notice, setNotice] = useState("");
  const [paymentFlow, setPaymentFlow] = useState(null);
  const [paymentAmount, setPaymentAmount] = useState(0);
  const [paidAmounts, setPaidAmounts] = useState({});
  const [billSelections, setBillSelections] = useState({});
  const [paidKeys, setPaidKeys] = useState(() => {
    const paid = new Set();
    MOCK_FEES.forEach((fee, feeIndex) => {
      members.forEach((member, memberIndex) => {
        if ((feeIndex + memberIndex) % 3 !== 0) paid.add(`${fee.id}:${member.id}`);
      });
    });
    return paid;
  });

  const feeShares = useMemo(() => {
    const memberTotals = splitMode === "manual" && contributionTotalValid
      ? contributionValues
      : defaultAmounts;
    return allocateFees(MOCK_FEES, memberTotals);
  }, [contributionTotalValid, contributionValues, defaultAmounts, splitMode]);
  const invoiceRows = MOCK_FEES.map((fee) => {
    const amount = feeShares[fee.id]?.[currentMemberIndex] || 0;
    const key = `${fee.id}:${currentMember.id}`;
    const paidAmount = paidKeys.has(key) ? amount : Math.min(amount, Number(paidAmounts[key]) || 0);
    const remainingAmount = Math.max(0, amount - paidAmount);
    return {
      ...fee,
      amount,
      paidAmount,
      remainingAmount,
      paid: remainingAmount === 0,
      partial: paidAmount > 0 && remainingAmount > 0,
    };
  });
  const amountDue = invoiceRows.reduce((sum, row) => sum + row.remainingAmount, 0);
  const personalTotal = invoiceRows.reduce((sum, row) => sum + row.amount, 0);
  const hasAnyPaidAmount = invoiceRows.some((row) => row.paidAmount > 0);
  const billRows = invoiceRows.map((row) => {
    const selection = billSelections[row.id];
    const enteredAmount = selection?.amount === undefined ? row.remainingAmount : Number(selection.amount) || 0;
    const selected = !row.paid && (selection?.selected ?? true);
    return {
      ...row,
      selected,
      selectedAmount: selected ? Math.min(row.remainingAmount, Math.max(0, enteredAmount)) : 0,
    };
  });
  const selectedBillTotal = billRows.reduce((sum, row) => sum + row.selectedAmount, 0);
  const daysLeft = getDaysLeft(deadline);
  const dueDateLabel = getDateLabel(deadline);
  const paymentStatus = amountDue === 0
    ? "Đã thanh toán"
    : hasAnyPaidAmount
      ? "Đã đóng một phần"
      : "Chưa thanh toán";

  useEffect(() => {
    if (!notice) return undefined;
    const timeout = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const toggleReminder = (value) => {
    setSavedSchedule(false);
    setReminders((current) => (
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value].sort((a, b) => b - a)
    ));
  };

  const saveSchedule = () => {
    setSavedSchedule(true);
    setNotice("Lịch thanh toán đã được lưu trong bản xem thử.");
    setScheduleModalOpen(false);
  };

  const openQr = (amount) => {
    if (!amount) return;
    setPaymentAmount(amount);
    setPaymentFlow("qr");
  };

  const openBill = () => {
    setBillSelections(Object.fromEntries(
      invoiceRows
        .filter((row) => row.remainingAmount > 0)
        .map((row) => [row.id, { selected: true, amount: row.remainingAmount }]),
    ));
    setPaymentFlow("bill");
  };

  const toggleBillSelection = (feeId, selected) => {
    const row = invoiceRows.find((item) => item.id === feeId);
    if (!row) return;
    setBillSelections((current) => ({
      ...current,
      [feeId]: {
        selected,
        amount: current[feeId]?.amount ?? row.remainingAmount,
      },
    }));
  };

  const updateBillAmount = (feeId, value) => {
    const row = invoiceRows.find((item) => item.id === feeId);
    if (!row) return;
    const amount = value === ""
      ? ""
      : Math.min(row.remainingAmount, Math.max(0, Math.floor(Number(value) || 0)));
    setBillSelections((current) => ({
      ...current,
      [feeId]: {
        selected: current[feeId]?.selected ?? true,
        amount,
      },
    }));
  };

  const markCurrentMemberPaid = () => {
    if (!selectedBillTotal) return;
    setPaidAmounts((current) => {
      const next = { ...current };
      billRows.forEach((row) => {
        if (!row.selectedAmount) return;
        const key = `${row.id}:${currentMember.id}`;
        next[key] = Math.min(row.amount, (Number(current[key]) || 0) + row.selectedAmount);
      });
      return next;
    });
    setPaymentFlow(null);
    setNotice(`Đã ghi nhận thanh toán mô phỏng ${formatVND(selectedBillTotal)}.`);
  };

  if (!isTreasurer) {
    return (
      <div className="pay-page">
        <section className="pay-card pay-access-note">
          <span className="pay-section-icon"><Icon name="lock" /></span>
          <div>
            <h2>Khu vực dành cho thủ quỹ</h2>
            <p>Giao diện thành viên sẽ được hoàn thiện sau.</p>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="pay-page">
      {notice && <div className="pay-toast" role="status"><Icon name="shield" />{notice}</div>}

      <section className="pay-card pay-fees-card">
        <header className="pay-section-head pay-fees-head">
          <div className="pay-section-title-wrap">
            <span className="pay-section-icon pay-section-icon--green"><Icon name="wallet" /></span>
            <div>
              <h3>Tổng phí của phòng</h3>
              <p>Các khoản đã chi và tình trạng đóng của từng thành viên · {monthLabel}</p>
            </div>
          </div>
          <div className="pay-fees-total">
            <small>Tổng đã chi</small>
            <strong>{formatVND(feeTotal)}</strong>
          </div>
        </header>

        <div className="pay-table-scroll">
          <table className="pay-fees-table">
            <thead>
              <tr>
                <th scope="col">Khoản phí</th>
                <th scope="col">Đã chi</th>
                {members.map((member, memberIndex) => (
                  <th className={memberIndex === 0 ? "pay-table-section-start" : undefined} scope="col" key={member.id}>
                    <span className="pay-member-heading">{member.isCurrent ? "Bạn" : member.name}</span>
                    {member.isCurrent && <small>Thủ quỹ</small>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {MOCK_FEES.map((fee) => (
                <tr key={fee.id}>
                  <th scope="row">
                    <span className="pay-fee-cell-name">{fee.name}</span>
                    <small>{fee.detail}</small>
                  </th>
                  <td className="pay-table-amount">{formatVND(fee.amount)}</td>
                  {members.map((member, memberIndex) => {
                    const share = feeShares[fee.id]?.[memberIndex] || 0;
                    const key = `${fee.id}:${member.id}`;
                    const paidAmount = paidKeys.has(key)
                      ? share
                      : member.isCurrent
                        ? Math.min(share, Number(paidAmounts[key]) || 0)
                        : 0;
                    const status = share === 0
                      ? "is-na"
                      : paidAmount >= share
                        ? "is-paid"
                        : paidAmount > 0
                          ? "is-partial"
                          : "is-pending";
                    return (
                      <td className={memberIndex === 0 ? "pay-table-section-start" : undefined} key={member.id}>
                        <span className={`pay-member-status ${status}`}>
                          <i />{share === 0 ? "Không áp dụng" : status === "is-paid" ? "Đã đóng" : status === "is-partial" ? "Đóng một phần" : "Chờ đóng"}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Tổng phí tháng</th>
                <td>{formatVND(feeTotal)}</td>
                {members.map((member, memberIndex) => {
                  const totalShare = MOCK_FEES.reduce((sum, fee) => sum + (feeShares[fee.id]?.[memberIndex] || 0), 0);
                  return <td className={memberIndex === 0 ? "pay-table-section-start" : undefined} key={member.id}>{formatVND(totalShare)}</td>;
                })}
              </tr>
            </tfoot>
          </table>
        </div>

        <footer className="pay-fees-footer">
          <div>
            <span className="pay-footer-icon"><Icon name="receipt" /></span>
            <div>
              <strong>Khoản đóng của bạn</strong>
              <small className="pay-fees-due">Còn <strong>{formatVND(amountDue)}</strong> chưa thanh toán</small>
            </div>
          </div>
          <button
            className="pay-button pay-button--primary"
            type="button"
            onClick={openBill}
          >
            Xem hóa đơn và thanh toán <Icon name="arrow-right" />
          </button>
        </footer>
      </section>

      <section className="pay-card pay-split-card">
        <header className="pay-section-head pay-split-head">
          <span className="pay-section-icon pay-section-icon--violet"><Icon name="users" /></span>
          <div>
            <h3>Các khoản đóng của thành viên</h3>
            <p>Thiết lập cách phân bổ tổng phí phòng cho từng thành viên.</p>
          </div>
          <button
            className="pay-button pay-button--quiet pay-schedule-trigger"
            type="button"
            onClick={() => setScheduleModalOpen(true)}
          >
            <Icon name="calendar" /> Lịch hẹn thanh toán
          </button>
        </header>

        <div className="pay-split-workspace">
          <div className="pay-split-controls">
            <div className="pay-split-options" role="group" aria-label="Cách chia khoản đóng">
              <button
                className={`pay-split-option${splitMode === "equal" ? " is-active" : ""}`}
                type="button"
                aria-pressed={splitMode === "equal"}
                onClick={() => { setSplitMode("equal"); setSavedSplit(false); }}
              >
                <span className="pay-radio-dot" />
                <span><strong>Chia đều tự động</strong><small>Mỗi thành viên đóng một phần bằng nhau.</small></span>
              </button>
              <button
                className={`pay-split-option${splitMode === "manual" ? " is-active" : ""}`}
                type="button"
                aria-pressed={splitMode === "manual"}
                onClick={() => { setSplitMode("manual"); setSavedSplit(false); }}
              >
                <span className="pay-radio-dot" />
                <span><strong>Nhập số tiền thủ công</strong><small>Tổng tiền các thành viên phải bằng tổng phí phòng.</small></span>
              </button>
            </div>

            <div className={`pay-contribution-note${splitMode === "manual" && !contributionTotalValid ? " is-invalid" : ""}`} aria-live="polite">
              {splitMode === "equal"
                ? `Đang chia đều cho ${members.length} thành viên.`
                : hasInvalidContribution
                  ? `Hãy nhập số tiền hợp lệ cho từng thành viên. Tổng phí phòng: ${formatVND(feeTotal)}. Chưa áp dụng vào bảng phí.`
                  : `Tổng đã nhập: ${formatVND(contributionTotal)} / ${formatVND(feeTotal)}.${contributionTotalValid ? " Đã khớp tổng phí phòng." : contributionTotal < feeTotal ? ` Còn thiếu ${formatVND(feeTotal - contributionTotal)}. Chưa áp dụng vào bảng phí.` : ` Đang vượt ${formatVND(contributionTotal - feeTotal)}. Chưa áp dụng vào bảng phí.`}`}
            </div>
          </div>

          <div className="pay-contribution-list">
            {members.map((member, memberIndex) => (
              <div className="pay-contribution-row" key={member.id}>
                <div className="pay-contribution-member">
                  <span className={`pay-avatar${member.isCurrent ? " is-current" : ""}`}>
                    {(member.name || "?").trim().slice(0, 1).toLocaleUpperCase("vi-VN")}
                  </span>
                  <span><strong>{member.isCurrent ? "Bạn" : member.name}</strong><small>{member.isCurrent ? "Thủ quỹ" : "Thành viên"}</small></span>
                </div>
                <label className="pay-contribution-input-wrap">
                  <span className="pay-sr-only">Số tiền đóng của {member.name}</span>
                  <input
                    type="number"
                    min="0"
                    max={feeTotal}
                    step="1"
                    value={splitMode === "equal" ? defaultAmounts[memberIndex] : contributions[member.id] ?? defaultAmounts[memberIndex]}
                    disabled={splitMode === "equal"}
                    onChange={(event) => {
                      setContributions((current) => ({ ...current, [member.id]: event.target.value }));
                      setSavedSplit(false);
                    }}
                  />
                  <span>₫</span>
                </label>
              </div>
            ))}
          </div>
        </div>

        <footer className="pay-split-footer">
          <span>{savedSplit ? <><Icon name="shield" /> Đã lưu cách chia mẫu</> : "Thay đổi chỉ được lưu trong bản xem thử."}</span>
          <button
            className="pay-button pay-button--primary"
            type="button"
            disabled={splitMode === "manual" && !contributionTotalValid}
            onClick={() => {
              if (splitMode === "manual" && !contributionTotalValid) return;
              setSavedSplit(true);
              setNotice("Cách chia khoản đóng đã được lưu trong bản xem thử.");
            }}
          >
            Lưu cách chia
          </button>
        </footer>
      </section>

      <PaymentModal
        flow={paymentFlow}
        amount={paymentFlow === "bill" ? selectedBillTotal : paymentAmount}
        rows={invoiceRows}
        roomName={room?.roomName || "Phòng Unitas"}
        monthLabel={monthLabel}
        dueDateLabel={dueDateLabel}
        daysLeft={daysLeft}
        paymentStatus={paymentStatus}
        invoiceTotal={personalTotal}
        outstandingTotal={amountDue}
        selectedTotal={selectedBillTotal}
        selections={billSelections}
        onClose={() => setPaymentFlow(null)}
        onContinue={() => openQr(selectedBillTotal)}
        onPaid={markCurrentMemberPaid}
        onToggleSelection={toggleBillSelection}
        onAmountChange={updateBillAmount}
      />
      <ScheduleModal
        open={scheduleModalOpen}
        deadline={deadline}
        reminders={reminders}
        repeatMonthly={repeatMonthly}
        saved={savedSchedule}
        onDeadlineChange={(value) => { setDeadline(value); setSavedSchedule(false); }}
        onToggleReminder={toggleReminder}
        onRepeatChange={(value) => { setRepeatMonthly(value); setSavedSchedule(false); }}
        onSave={saveSchedule}
        onClose={() => setScheduleModalOpen(false)}
      />
    </div>
  );
}
