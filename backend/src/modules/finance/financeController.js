import Room from "../room/roomModel.js";
import Transaction from "./transactionModel.js";
import { accountOf } from "./fundBalance.js";
import { livingView } from "./billController.js";
import { publicBank } from "../../utils/banks.js";

// Quỹ chung: số dư và các giao dịch gần đây.
// (Khoản đóng cũ "contributions" đã gỡ: mọi việc đóng tiền đi qua trang Thanh toán / billController)

// GET /api/finance/fund -> { fundBalance, breakdown, treasurer, transactions }
//   breakdown: số dư chia theo mục đích (tiền nhà đang giữ / giữ hộ thành viên / sinh hoạt)
//   treasurer: tài khoản NHẬN tiền của thủ quỹ (để chuyển tiền vào quỹ). Không bao giờ có số dư ngân hàng.
export async function getFund(req, res) {
  if (!req.user.roomJoined) return res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
  const roomId = req.user.roomJoined;

  const room = await Room.findById(roomId).select("fundBalance listMember").populate("listMember", "fullName roleInRoom bank");
  if (!room) return res.status(404).json({ message: "Không tìm thấy phòng" });

  const transactions = await Transaction.find({ room: roomId })
    .sort({ createdAt: -1 })
    .limit(50)
    .populate("member", "fullName avatar")
    .populate("createdBy", "fullName");

  return res.json({
    fundBalance: room.fundBalance,
    // Một quỹ: giữ 2 trường cũ cho tương thích (tiền mặt luôn 0)
    cashBalance: 0,
    accountBalance: accountOf(room),
    breakdown: await livingView(roomId),
    treasurer: (() => {
      const t = (room.listMember || []).find((m) => m?.roleInRoom === "TREASURER");
      return t ? { _id: t._id, fullName: t.fullName, bank: publicBank(t.bank) } : null;
    })(),
    transactions: transactions.map((t) => ({
      _id: t._id,
      type: t.type,
      amount: t.amount,
      source: t.source || "ACCOUNT",
      kind: t.kind || "NORMAL",
      description: t.description,
      voided: Boolean(t.voidedAt), // khoản chi đã xóa: tiền đã hoàn lại quỹ
      member: t.member ? { _id: t.member._id, fullName: t.member.fullName } : null,
      createdBy: t.createdBy?.fullName || "",
      createdAt: t.createdAt,
    })),
  });
}
