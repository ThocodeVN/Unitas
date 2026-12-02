import mongoose from "mongoose";
import Room from "../room/roomModel.js";
import Expense from "./expenseModel.js";
import Transaction from "./transactionModel.js";
import { changeFund, parseSource } from "./fundBalance.js";
import { notify, notifyRoom, vnd } from "../notification/notify.js";
import { isApplied, isApproved } from "./pocket.js";
import { publicBank } from "../../utils/banks.js";

// Khoản TRẢ TRƯỚC (Expense.source = "MEMBER"): thành viên tự trả tiền túi cho việc chung.
// Quy trình (xem pocket.js):
//   thành viên ghi -> CHỜ DUYỆT -> thủ quỹ: "Duyệt & trả lại" (quỹ trả ngay)
//                                         | "Duyệt, trừ tháng sau" (tự trừ khi chốt kỳ sau)
//                                         | "Từ chối" (kèm lý do, người ghi sửa lại để gửi duyệt lại)

const same = (a, b) => String(a) === String(b);

const dto = (e, extra = {}) => ({
  _id: e._id,
  title: e.title,
  amount: e.amount,
  category: e.category,
  date: e.date,
  hasReceipt: Boolean(e.hasReceipt),
  // bank: tài khoản nhận tiền của người trả trước (chỉ thủ quỹ và chính người đó thấy danh sách này)
  paidBy: { _id: e.createdBy?._id ?? e.createdBy, fullName: e.createdBy?.fullName ?? "Thành viên đã rời phòng", bank: publicBank(e.createdBy?.bank) },
  approval: e.approval || "APPROVED",
  rejectNote: e.rejectNote || "",
  refundPreference: e.refundPreference || "OFFSET",
  reimbursedAt: e.reimbursedAt,
  reimburseSource: e.reimburseSource,
  ...extra,
});

// GET /api/finance/reimbursements
// -> { pending, toRefund, offsetting, rejected, recent, totalOwed, isTreasurer }
//   pending:    chờ thủ quỹ duyệt
//   toRefund:   đã duyệt, người trả trước muốn được trả lại ngay, quỹ chưa trả
//   offsetting: đã duyệt, sẽ trừ vào tiền đóng kỳ sau (chưa chốt kỳ đó)
//   rejected:   bị từ chối (người ghi sửa lại để gửi duyệt lại)
//   recent:     đã trả lại gần đây
// Thủ quỹ thấy của cả phòng; thành viên chỉ thấy của mình
export async function listReimbursements(req, res) {
  const user = req.user;
  if (!user.roomJoined) return res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
  const isTreasurer = user.roleInRoom === "TREASURER";
  const scope = { room: user.roomJoined, source: "MEMBER", deletedAt: null, ...(isTreasurer ? {} : { createdBy: user._id }) };

  const [open, recent] = await Promise.all([
    Expense.find({ ...scope, reimbursedAt: null }).sort({ date: 1 }).populate("createdBy", "fullName bank").lean(),
    Expense.find({ ...scope, reimbursedAt: { $ne: null } }).sort({ reimbursedAt: -1 }).limit(20).populate("createdBy", "fullName").lean(),
  ]);

  const pending = [];
  const toRefund = [];
  const offsetting = [];
  const rejected = [];
  for (const e of open) {
    if (e.approval === "PENDING") pending.push(dto(e));
    else if (e.approval === "REJECTED") rejected.push(dto(e));
    else if (await isApplied(user.roomJoined, e)) continue; // đã trừ vào kỳ đã chốt: xong
    else if ((e.refundPreference || "OFFSET") === "NOW") toRefund.push(dto(e));
    else offsetting.push(dto(e));
  }

  return res.json({
    pending,
    toRefund,
    offsetting,
    rejected,
    recent: recent.map((e) => dto(e)),
    totalOwed: [...toRefund, ...offsetting].reduce((s, e) => s + e.amount, 0),
    isTreasurer,
  });
}

// Quỹ trả lại tiền cho một khoản trả trước đã duyệt. -> { room } hoặc { error, code }
async function payBack(user, expenseId, source) {
  const found = await Expense.findOne({ _id: expenseId, room: user.roomJoined, source: "MEMBER", deletedAt: null });
  if (!found) return { code: 404, error: "Không tìm thấy khoản trả trước" };
  if (!isApproved(found)) return { code: 409, error: "Khoản này chưa được duyệt" };
  if (found.reimbursedAt) return { code: 409, error: "Khoản này quỹ đã trả lại rồi" };
  if (await isApplied(user.roomJoined, found)) {
    return { code: 409, error: "Khoản này đã được trừ vào tiền đóng của kỳ đã chốt, không trả lại nữa (tránh nhận 2 lần)" };
  }

  // Giữ chỗ trước: hai lần bấm cùng lúc chỉ một lần được trả
  const expense = await Expense.findOneAndUpdate(
    { _id: expenseId, room: user.roomJoined, source: "MEMBER", reimbursedAt: null, deletedAt: null },
    { $set: { reimbursedAt: new Date(), reimbursedBy: user._id, reimburseSource: source } },
    { returnDocument: "after" },
  ).populate("createdBy", "fullName");
  if (!expense) return { code: 409, error: "Khoản này quỹ đã trả lại rồi" };

  const unclaim = () =>
    Expense.updateOne({ _id: expense._id }, { $set: { reimbursedAt: null, reimbursedBy: null, reimburseSource: null } });

  const room = await changeFund(user.roomJoined, source, -expense.amount);
  if (!room) {
    await unclaim();
    return { code: 409, error: `Quỹ không đủ tiền để trả lại ${vnd(expense.amount)}` };
  }

  const payee = expense.createdBy?.fullName ?? "thành viên";
  try {
    const tx = await Transaction.create({
      room: room._id,
      type: "OUT",
      amount: expense.amount,
      source,
      description: `Trả lại cho ${payee}: ${expense.title}`,
      member: expense.createdBy?._id ?? expense.createdBy,
      createdBy: user._id,
    });
    await Expense.updateOne({ _id: expense._id }, { $set: { transaction: tx._id } });
    await Room.updateOne({ _id: room._id }, { $push: { transactionHistory: tx._id } });
  } catch (err) {
    await changeFund(user.roomJoined, source, expense.amount);
    await unclaim();
    throw err;
  }

  const payeeId = expense.createdBy?._id ?? expense.createdBy;
  await notify({
    users: [payeeId],
    room: room._id,
    type: "FUND",
    message: `Thủ quỹ đã trả lại bạn ${vnd(expense.amount)} cho khoản "${expense.title}" bạn trả trước`,
    link: "/thanh-toan",
    actor: user._id,
    self: `Bạn đã trả lại ${vnd(expense.amount)} cho ${payee} (${expense.title})`,
  });
  // Minh bạch: tiền ra khỏi quỹ thì cả phòng đều được báo (kể cả thủ quỹ tự trả cho mình)
  await notifyRoom(room._id, {
    type: "FUND",
    quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
    message: same(payeeId, user._id)
      ? `Thủ quỹ ${user.fullName} đã tự trả lại cho mình ${vnd(expense.amount)} từ quỹ (khoản trả trước "${expense.title}")`
      : `Quỹ đã trả lại ${vnd(expense.amount)} cho ${payee} (khoản trả trước "${expense.title}")`,
    link: "/thanh-toan",
    actor: user._id,
    skip: [payeeId],
  });
  return { room };
}

function treasurerOnly(req, res) {
  if (!req.user.roomJoined) {
    res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
    return false;
  }
  if (req.user.roleInRoom !== "TREASURER") {
    res.status(403).json({ message: "Chỉ thủ quỹ mới làm được việc này" });
    return false;
  }
  if (!mongoose.isValidObjectId(req.params.id)) {
    res.status(400).json({ message: "Mã không hợp lệ" });
    return false;
  }
  return true;
}

// POST /api/finance/expenses/:id/reimburse { source } -> { fundBalance }
// Trả lại cho khoản trả trước đã duyệt (kể cả khoản chọn "trừ tháng sau" nếu kỳ sau chưa chốt)
export async function reimburseExpense(req, res) {
  if (!treasurerOnly(req, res)) return;
  const source = parseSource(req.body?.source);
  if (!source) return res.status(400).json({ message: "Chọn trả bằng tiền mặt hay chuyển khoản" });
  const result = await payBack(req.user, req.params.id, source);
  if (result.error) return res.status(result.code).json({ message: result.error });
  return res.json({ fundBalance: result.room.fundBalance });
}

// POST /api/finance/expenses/:id/approve { mode: "refund" | "offset", source? } -> { fundBalance? }
//   refund: duyệt & quỹ trả lại ngay (source: CASH | ACCOUNT)
//   offset: duyệt, trừ vào tiền đóng kỳ sau
export async function approvePocket(req, res) {
  if (!treasurerOnly(req, res)) return;
  const user = req.user;
  const mode = req.body?.mode === "refund" ? "refund" : "offset";
  const source = parseSource(req.body?.source);
  if (mode === "refund" && !source) return res.status(400).json({ message: "Chọn trả lại bằng tiền mặt hay chuyển khoản" });

  const expense = await Expense.findOneAndUpdate(
    { _id: req.params.id, room: user.roomJoined, source: "MEMBER", approval: "PENDING", deletedAt: null },
    { $set: { approval: "APPROVED", approvedAt: new Date(), approvedBy: user._id, rejectNote: "" } },
    { returnDocument: "after" },
  ).populate("createdBy", "fullName");
  if (!expense) return res.status(409).json({ message: "Khoản này không còn chờ duyệt" });

  if (mode === "refund") {
    const result = await payBack(user, expense._id, source);
    if (result.error) {
      // Không trả được (VD quỹ không đủ): vẫn giữ đã duyệt, sẽ trừ vào tháng sau
      return res.status(result.code).json({
        message: `Đã duyệt nhưng chưa trả lại được: ${result.error}. Khoản này sẽ được trừ vào tiền đóng tháng sau nếu không trả lại.`,
      });
    }
    return res.json({ fundBalance: result.room.fundBalance });
  }

  await notify({
    users: [expense.createdBy?._id ?? expense.createdBy],
    room: user.roomJoined,
    type: "FUND",
    message: `Thủ quỹ đã duyệt ${vnd(expense.amount)} bạn trả trước cho "${expense.title}". Số tiền này sẽ được trừ vào tiền đóng tháng sau`,
    link: "/thanh-toan",
    actor: user._id,
    self: `Bạn đã duyệt khoản trả trước "${expense.title}" (trừ vào tháng sau)`,
  });
  return res.json({ fundBalance: null });
}

// POST /api/finance/expenses/:id/reject { note } -> {}
export async function rejectPocket(req, res) {
  if (!treasurerOnly(req, res)) return;
  const note = String(req.body?.note ?? "").trim().slice(0, 200);
  if (!note) return res.status(400).json({ message: "Ghi lý do từ chối để người ghi biết cần sửa gì" });

  const expense = await Expense.findOneAndUpdate(
    { _id: req.params.id, room: req.user.roomJoined, source: "MEMBER", approval: "PENDING", deletedAt: null },
    { $set: { approval: "REJECTED", rejectNote: note } },
    { returnDocument: "after" },
  );
  if (!expense) return res.status(409).json({ message: "Khoản này không còn chờ duyệt" });

  await notify({
    users: [expense.createdBy],
    room: req.user.roomJoined,
    type: "FUND",
    message: `Thủ quỹ chưa duyệt khoản trả trước "${expense.title}" (${vnd(expense.amount)}): ${note}. Bạn sửa lại để gửi duyệt lại`,
    link: "/giao-dich",
    actor: req.user._id,
    self: `Bạn đã từ chối khoản trả trước "${expense.title}"`,
  });
  return res.json({ ok: true });
}
