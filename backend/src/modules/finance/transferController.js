// Chuyển tiền giữa tiền mặt và tài khoản: KHÔNG còn dùng vì quỹ đã gộp thành một số dư.
// Giữ route để bản giao diện cũ nhận được thông báo rõ ràng thay vì lỗi 404.

// POST /api/finance/transfers -> 410
export async function createTransfer(_req, res) {
  return res.status(410).json({ message: "Quỹ giờ chỉ còn một số dư, không cần chuyển tiền mặt ↔ tài khoản nữa" });
}
