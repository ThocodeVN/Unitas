import Transaction from "./transactionModel.js";
import { monthRange } from "./monthRange.js";
import Contribution from "./contributionModel.js";
import Bill from "./billModel.js";

// Các khoản THU của quỹ (tiền thành viên đóng), để trang Giao dịch hiện chung với khoản chi.
// Lấy từ sổ quỹ (Transaction): IN + NORMAL = tiền đóng quỹ đã được xác nhận.
// Không gồm điều chỉnh số dư và chuyển tiền mặt <-> tài khoản (tổng quỹ không thật sự tăng).

// GET /api/finance/incomes -> { incomes: [{ _id, title, amount, date, source, member, recordedBy, fees, from }] }
export async function listIncomes(req, res) {
  const roomId = req.user.roomJoined;
  if (!roomId) return res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });

  // ?month=YYYY-MM: chỉ tải tháng đó và tháng trước
  const range = monthRange(req.query?.month);
  const txs = await Transaction.find({
    room: roomId,
    type: "IN",
    kind: { $nin: ["ADJUSTMENT", "TRANSFER"] },
    voidedAt: null,
    ...(range ? { createdAt: { $gte: range.from, $lt: range.to } } : {}),
  })
    .sort({ createdAt: -1 })
    .limit(2000)
    .populate("member", "fullName avatar")
    .populate("createdBy", "fullName")
    .lean();

  // Chi tiết đi kèm: đóng theo kỳ thanh toán (từng khoản phí) hoặc theo khoản đóng cũ
  const txIds = txs.map((t) => t._id);
  const bills = await Bill.find({ room: roomId, "payments.transaction": { $in: txIds } })
    .select("period payments.transaction payments.fees payments.note")
    .lean();
  const billInfo = new Map();
  for (const b of bills) {
    for (const p of b.payments) {
      if (p.transaction) billInfo.set(String(p.transaction), { period: b.period, fees: p.fees, note: p.note });
    }
  }
  const contributionIds = txs.map((t) => t.contribution).filter(Boolean);
  const contributions = await Contribution.find({ _id: { $in: contributionIds } }).select("title").lean();
  const contributionTitle = new Map(contributions.map((c) => [String(c._id), c.title]));

  const incomes = txs.map((t) => {
    const bill = billInfo.get(String(t._id));
    const contribution = t.contribution ? contributionTitle.get(String(t.contribution)) : null;
    return {
      _id: t._id,
      title: t.description || contribution || "Đóng tiền vào quỹ",
      amount: t.amount,
      date: t.createdAt,
      source: t.source || "ACCOUNT",
      member: t.member ? { _id: t.member._id, fullName: t.member.fullName, avatar: t.member.avatar || "" } : null,
      recordedBy: t.createdBy?.fullName || "",
      fees: bill?.fees || [],
      period: bill?.period || null,
      from: bill ? "BILL" : t.contribution ? "CONTRIBUTION" : "OTHER",
    };
  });

  return res.json({ incomes });
}
