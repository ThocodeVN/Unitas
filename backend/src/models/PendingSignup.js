import mongoose from "mongoose";

// Đơn đăng ký đang chờ nhập mã xác nhận email.
// Chỉ khi nhập đúng mã mới tạo User thật; MongoDB tự xóa đơn quá hạn (chỉ mục TTL).
const pendingSignupSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    fullName: { type: String, required: true },
    username: { type: String, required: true },
    phone: { type: String, required: true },
    password: { type: String, required: true }, // đã băm bcrypt
    codeHash: { type: String, required: true }, // HMAC của mã, không lưu mã gốc
    codeExpires: { type: Date, required: true },
    sentAt: { type: Date, required: true },
    sends: { type: Number, default: 1 },
    tries: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
  },
  { timestamps: true },
);

export default mongoose.model("PendingSignup", pendingSignupSchema);
