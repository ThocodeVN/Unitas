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
  livingAlert: { type: Number, default: 100_000, min: 0 },
  // Cấu hình nhận webhook biến động tài khoản SePay. Chỉ lưu hash API Key.
  sepayWebhook: {
    apiKeyHash: { type: String, select: false },
    status: {
      type: String,
      enum: ["NOT_CONNECTED", "PENDING", "CONNECTED"],
      default: "NOT_CONNECTED",
    },
    verifiedAt: { type: Date, default: null },
    connectedAt: { type: Date, default: null },
    lastWebhookAt: { type: Date, default: null },
    accountNumberHash: { type: String, default: null },
    accountLast4: { type: String, default: "" },
    gateway: { type: String, default: "" },
    currentBalance: { type: Number, default: null },
    balanceUpdatedAt: { type: Date, default: null },
    lastWebhookWarning: { type: String, default: "" },
  },
});

roomSchema.index({ "sepayWebhook.apiKeyHash": 1 }, { unique: true, sparse: true });

export default mongoose.model("Room", roomSchema);
