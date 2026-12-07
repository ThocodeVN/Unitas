import mongoose from "mongoose";

// Tiền VÀO tài khoản quỹ do SePay báo về (webhook hoặc quét lại lịch sử).
// _id được tính từ chính giao dịch (xem sepay.js): SePay gửi lại bao nhiêu lần cũng chỉ có một bản ghi.
//   NEW -> APPLYING (đã biết của ai, đang ghi vào quỹ) -> MATCHED
//   NEW -> UNMATCHED (chưa rõ của ai, chờ thủ quỹ chọn) -> APPLYING -> MATCHED | DISMISSED (không phải tiền quỹ)
const schema = new mongoose.Schema(
  {
    room: { type: mongoose.Schema.Types.ObjectId, ref: "Room", required: true },
    amount: { type: Number, required: true, min: 1 },
    content: { type: String, default: "", maxlength: 300 },
    at: { type: Date, required: true }, // giờ giao dịch ở ngân hàng
    status: { type: String, enum: ["NEW", "UNMATCHED", "APPLYING", "MATCHED", "DISMISSED"], default: "NEW" },
    reason: { type: String, default: "" }, // vì sao chưa rõ: NO_CODE | DUPLICATE | TREASURER
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    bill: { type: mongoose.Schema.Types.ObjectId, ref: "Bill", default: null },
    payment: { type: mongoose.Schema.Types.ObjectId, default: null },
    // true = tự tạo lần đóng mới; false = xác nhận lần thành viên đã báo
    created: { type: Boolean, default: false },
    // Thành viên bấm "Tôi đã chuyển" sau khi tiền đã tự ghi nhận: chỉ bỏ qua một lần
    reported: { type: Boolean, default: false },
  },
  { timestamps: true },
);
schema.index({ room: 1, status: 1, at: -1 });

export default mongoose.model("BankTransaction", schema);
