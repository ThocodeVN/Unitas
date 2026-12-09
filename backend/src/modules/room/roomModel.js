import mongoose from "mongoose";

const roomSchema = new mongoose.Schema({
  roomName: {
    type: String,
    required: [true, "Room name is required"],
    maxlength: [100, "Room name cannot exceed 100 characters"],
    trim: true,
  },
  inviteCode: {
    type: String,
    required: true,
    unique: true,
    uppercase: true,
    trim: true,
  },
  createDate: { type: Date, default: Date.now },
  listMember: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  // Người đã nhập mã mời, đang chờ thủ quỹ duyệt
  pendingMembers: [
    {
      _id: false,
      user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true,
      },
      requestedAt: { type: Date, default: Date.now },
    },
  ],
  // Danh mục chi tự tạo và hạn mức chi mỗi tháng (cả danh mục có sẵn cũng đặt hạn mức được)
  expenseCategories: [
    {
      _id: false,
      name: { type: String, required: true, trim: true, maxlength: 40 },
      budget: { type: Number, min: 0, default: 0 },
    },
  ],
  // Đã báo cả phòng "chi vượt hạn mức" cho danh mục nào, tháng nào, ở mức nào (mỗi lần chỉ báo một lần).
  // Thủ quỹ đổi hạn mức mà vẫn vượt thì báo lại theo mức mới.
  budgetAlerts: [
    {
      _id: false,
      category: { type: String, required: true },
      month: { type: String, required: true }, // YYYY-MM theo giờ Việt Nam
      budget: { type: Number, required: true },
    },
  ],
  transactionHistory: [
    { type: mongoose.Schema.Types.ObjectId, ref: "Transaction" },
  ],
  fundBalance: {
    type: Number,
    default: 0,
    min: [0, "Fund balance cannot be negative"],
  },
  // Phần tiền mặt trong quỹ. Tiền tài khoản = fundBalance - cashBalance
  cashBalance: {
    type: Number,
    default: 0,
    min: [0, "Cash balance cannot be negative"],
  },
  // Quỹ sinh hoạt (tiền quỹ không tính phần tiền nhà đang giữ) dưới mức này thì nhắc thủ quỹ gọi góp thêm
  // Tự xác nhận đóng tiền qua SePay (finance/sepay.js). Chỉ giữ mã băm của khóa, không tải kèm phòng.
  sepay: {
    type: new mongoose.Schema(
      {
        keyHash: String,
        by: mongoose.Schema.Types.ObjectId, // thủ quỹ đã kết nối
        connectedAt: Date,
        lastEventAt: Date,
        lastIssue: String,
      },
      { _id: false },
    ),
    select: false,
  },
  livingAlert: { type: Number, default: 100_000, min: 0 },
});

export default mongoose.model("Room", roomSchema);
