import mongoose from "mongoose";

const transactionSchema = new mongoose.Schema(
  {
    room: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Room",
      required: true,
      index: true,
    },
    type: { type: String, enum: ["IN", "OUT"], required: true },
    amount: { type: Number, required: true, min: 1 },
    // Tiền vào/ra từ phần nào của quỹ. Giao dịch cũ không có trường này = tài khoản
    source: { type: String, enum: ["CASH", "ACCOUNT"], default: "ACCOUNT" },
    // ADJUSTMENT = điều chỉnh số dư đã được cả phòng duyệt
    // TRANSFER = chuyển giữa tiền mặt và tài khoản (một cặp OUT + IN)
    // Hai loại này không tính là thu/chi
    // REFUND = quỹ trả lại tiền đóng dư cho một thành viên (thường khi người đó rời phòng)
    kind: {
      type: String,
      enum: ["NORMAL", "ADJUSTMENT", "TRANSFER", "REFUND"],
      default: "NORMAL",
    },
    description: { type: String, trim: true, maxlength: 200, default: "" },
    // Giao dịch của khoản chi đã bị xóa (mềm): tiền đã hoàn lại quỹ, giao dịch không còn tính
    // vào số dư / thống kê nhưng vẫn giữ lại để tra cứu. Khôi phục khoản chi thì bỏ đánh dấu.
    voidedAt: { type: Date, default: null },
    contribution: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Contribution",
      default: null,
    },
    member: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true },
);

// Chỉ mục: lịch sử / thống kê theo thời gian, và lọc theo loại (khoản thu, trả lại tiền dư)
transactionSchema.index({ room: 1, createdAt: -1 });
transactionSchema.index({ room: 1, type: 1, kind: 1, createdAt: -1 });

export default mongoose.model("Transaction", transactionSchema);
