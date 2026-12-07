import mongoose from "mongoose";
import Room from "../room/roomModel.js";
import User from "../../models/User.js";
import Bill from "./billModel.js";
import Expense from "./expenseModel.js";
import Transaction from "./transactionModel.js";
import { carryBefore } from "./billController.js";
import { pocketCreditQuery } from "./pocket.js";
import { changeFund, parseSource } from "./fundBalance.js";
import { notify, notifyRoom, vnd } from "../notification/notify.js";
import { publicBank } from "../../utils/banks.js";

// Quyết toán một thành viên với quỹ (giống "settle up" của Splitwise: số dư phải về 0
// trước khi rời nhóm).
//   balance > 0: quỹ đang giữ tiền đóng dư của người này (cần trả lại)
//   balance < 0: người này còn nợ quỹ
//   pending: các lần báo đóng chưa được thủ quỹ xác nhận / từ chối
//   owedToMember: khoản trả trước của người này đang CHỜ thủ quỹ duyệt
//   (khoản đã duyệt mà chưa trả lại thì đã nằm trong balance: quỹ nợ người đó)
export async function memberSettlement(roomId, userId) {
  const id = String(userId);
  const balance = (await carryBefore(roomId, "9999-12"))[id] || 0;

  const bills = await Bill.find({ room: roomId, "payments.user": userId }).select("payments").lean();
  const pendingList = bills.flatMap((b) => b.payments.filter((p) => String(p.user) === id && p.status === "PENDING"));

  const owed = await Expense.find({ room: roomId, createdBy: userId, source: "MEMBER", approval: "PENDING", deletedAt: null })
    .select("amount")
    .lean();

  const result = {
    balance,
    debt: Math.max(0, -balance),
    credit: Math.max(0, balance),
    pending: { count: pendingList.length, amount: pendingList.reduce((s, p) => s + p.amount, 0) },
    owedToMember: { count: owed.length, amount: owed.reduce((s, e) => s + e.amount, 0) },
  };
  result.clear = !result.debt && !result.credit && !result.pending.count && !result.owedToMember.count;
  return result;
}

// Câu mô tả những gì còn chưa xong, để hiện cho người dùng
export function describeSettlement(s, name = "Người này") {
  const parts = [];
  if (s.debt) parts.push(`${name} còn nợ quỹ ${vnd(s.debt)}`);
  if (s.credit) parts.push(`quỹ còn giữ ${vnd(s.credit)} tiền đóng dư của ${name.toLowerCase() === "bạn" ? "bạn" : name}`);
  if (s.owedToMember.count) parts.push(`${s.owedToMember.count} khoản trả trước đang chờ thủ quỹ duyệt (${vnd(s.owedToMember.amount)})`);
  if (s.pending.count) parts.push(`${s.pending.count} lần báo đóng (${vnd(s.pending.amount)}) đang chờ thủ quỹ xác nhận`);
  return parts.join("; ");
}

function canSee(req, userId) {
  return req.user.roleInRoom === "TREASURER" || String(req.user._id) === String(userId);
}

// GET /api/finance/members/:userId/settlement -> { settlement }
export async function getSettlement(req, res) {
  const { userId } = req.params;
  if (!req.user.roomJoined) return res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
  if (!mongoose.isValidObjectId(userId)) return res.status(400).json({ message: "Mã không hợp lệ" });
  if (!canSee(req, userId)) return res.status(403).json({ message: "Bạn chỉ xem được quyết toán của chính mình" });
  const member = await User.findById(userId).select("bank");
  return res.json({ settlement: await memberSettlement(req.user.roomJoined, userId), bank: publicBank(member?.bank) });
}

// POST /api/finance/members/:userId/refund { amount, source } -> { settlement, fundBalance }
// Thủ quỹ trả lại tiền đóng dư cho thành viên (tối đa bằng số dư của người đó)
export async function refundMember(req, res) {
  const user = req.user;
  if (!user.roomJoined) return res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
  if (user.roleInRoom !== "TREASURER") return res.status(403).json({ message: "Chỉ thủ quỹ mới trả lại tiền được" });
  const { userId } = req.params;
  if (!mongoose.isValidObjectId(userId)) return res.status(400).json({ message: "Mã không hợp lệ" });
  const source = parseSource(req.body?.source);
  if (!source) return res.status(400).json({ message: "Chọn trả bằng tiền mặt hay chuyển khoản" });

  const before = await memberSettlement(user.roomJoined, userId);
  const amount = req.body?.amount === undefined ? before.credit : Number(req.body.amount);
  if (!Number.isInteger(amount) || amount <= 0) return res.status(400).json({ message: "Số tiền trả lại không hợp lệ" });
  if (amount > before.credit) {
    return res.status(400).json({ message: `Quỹ chỉ đang giữ ${vnd(before.credit)} tiền đóng dư của người này` });
  }

  const room = await changeFund(user.roomJoined, source, -amount);
  if (!room) return res.status(409).json({ message: `Quỹ không đủ tiền để trả ${vnd(amount)}` });

  const member = await User.findById(userId).select("fullName");
  const name = member?.fullName || "thành viên";
  try {
    const tx = await Transaction.create({
      room: room._id,
      type: "OUT",
      kind: "REFUND",
      amount,
      source,
      description: `Trả lại tiền đóng dư cho ${name}`,
      member: userId,
      createdBy: user._id,
    });
    await Room.updateOne({ _id: room._id }, { $push: { transactionHistory: tx._id } });
    // Trả hết tiền dư là đã gồm các khoản trả trước của người này: đánh dấu xong để không trả lần nữa
    if (amount === before.credit) {
      await Expense.updateMany({ ...pocketCreditQuery(room._id), createdBy: userId, settledAt: null }, { $set: { settledAt: new Date() } });
    }
  } catch (err) {
    await changeFund(user.roomJoined, source, amount);
    throw err;
  }

  await notify({
    users: [userId],
    room: room._id,
    type: "FUND",
    message: `Thủ quỹ đã trả lại bạn ${vnd(amount)} tiền đóng dư`,
    link: "/thanh-toan",
    actor: user._id,
    self: `Bạn đã trả lại ${vnd(amount)} tiền đóng dư cho ${name}`,
  });
  await notifyRoom(room._id, {
    type: "FUND",
    quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
    message: `Quỹ đã trả lại ${vnd(amount)} tiền đóng dư cho ${name}`,
    link: "/thanh-toan",
    actor: user._id,
    skip: [userId],
  });

  return res.json({ settlement: await memberSettlement(user.roomJoined, userId), fundBalance: room.fundBalance });
}
