import Bill from "./billModel.js";
import Expense from "./expenseModel.js";

// Khoản "trả trước" (Expense.source = "MEMBER"): thành viên tự trả tiền túi cho việc chung.
// Quy tắc chung cho cả app:
//  - Thành viên ghi -> CHỜ DUYỆT. Thủ quỹ duyệt mới tính là quỹ nợ người đó (thủ quỹ tự ghi thì duyệt luôn).
//  - Sau khi duyệt, nhận lại theo 1 trong 2 cách:
//      * quỹ TRẢ LẠI NGAY (reimbursedAt) -> quỹ bị trừ, hết nợ;
//      * chưa trả lại -> được TRỪ vào tiền đóng của kỳ SAU kỳ được duyệt (tự động khi kỳ đó chốt).
//  - Đã được trừ vào một kỳ đã chốt thì không trả lại được nữa (tránh nhận 2 lần).

const TZ = "Asia/Ho_Chi_Minh";
const periodOf = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(date)).slice(0, 7);

// Khoản trả trước đang được tính là quỹ nợ (đã duyệt, chưa trả lại, chưa xóa).
// Khoản cũ chưa có trường approval coi như đã duyệt.
export const pocketCreditQuery = (roomId) => ({
  room: roomId,
  source: "MEMBER",
  deletedAt: null,
  reimbursedAt: null,
  approval: { $nin: ["PENDING", "REJECTED"] },
});

// Kỳ mà khoản được duyệt; từ kỳ SAU kỳ này nó được trừ vào tiền đóng
export const creditPeriod = (expense) => periodOf(expense.approvedAt || expense.createdAt);

export const isApproved = (expense) => expense.approval !== "PENDING" && expense.approval !== "REJECTED";

// Mọi khoản trả trước quỹ chưa trả lại (kể cả đang chờ duyệt, trừ khoản bị từ chối)
// và chưa được trừ vào một kỳ đã chốt: tiền quỹ đang giữ hộ người trả trước.
export async function openPockets(roomId) {
  const [list, last] = await Promise.all([
    Expense.find({ room: roomId, source: "MEMBER", deletedAt: null, reimbursedAt: null, settledAt: null, approval: { $ne: "REJECTED" } })
      .select("createdBy amount approval refundPreference approvedAt createdAt")
      .lean(),
    Bill.findOne({ room: roomId, usesItems: true, closedAt: { $ne: null } }).sort({ period: -1 }).select("period").lean(),
  ]);
  return list.filter((e) => !isApproved(e) || !last || last.period <= creditPeriod(e));
}

// Đã được trừ vào tiền đóng của một kỳ đã chốt (hoặc đã trả lại khi quyết toán) chưa
export async function isApplied(roomId, expense) {
  if (!isApproved(expense) || expense.reimbursedAt) return false;
  if (expense.settledAt) return true;
  return Boolean(
    await Bill.exists({ room: roomId, usesItems: true, closedAt: { $ne: null }, period: { $gt: creditPeriod(expense) } }),
  );
}
