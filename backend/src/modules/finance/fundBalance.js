import Room from "../room/roomModel.js";

// Quỹ phòng là MỘT số dư duy nhất (fundBalance). Trước đây tách tiền mặt / tài khoản (cashBalance);
// đã gộp lại cho đơn giản: mọi thao tác chỉ kiểm tra và cộng/trừ tổng quỹ.
// cashBalance cũ trong database được giữ nguyên, không đọc và không ghi nữa.
// `source` vẫn được nhận ở các API cũ nhưng luôn quy về "ACCOUNT" (một quỹ).

// Luôn là một quỹ: giá trị gửi lên (CASH / ACCOUNT / trống) đều thành "ACCOUNT"
export function parseSource() {
  return "ACCOUNT";
}

// Số dư quỹ (giữ tên cũ cho các chỗ đang gọi)
export const accountOf = (room) => room?.fundBalance ?? 0;

// Cộng/trừ quỹ trong MỘT lệnh có điều kiện: trừ thì không bao giờ để âm.
// Trả về phòng sau khi cập nhật, hoặc null nếu không đủ tiền / không có phòng.
export function changeFund(roomId, _source, delta, extra = {}) {
  const filter = { _id: roomId };
  if (delta < 0) filter.fundBalance = { $gte: -delta };
  return Room.findOneAndUpdate(
    filter,
    { ...extra, $inc: { fundBalance: delta, ...extra.$inc } },
    { returnDocument: "after" },
  );
}
