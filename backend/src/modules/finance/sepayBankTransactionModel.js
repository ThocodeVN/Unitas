import mongoose from "mongoose";

const sepayBankTransactionSchema = new mongoose.Schema(
  {
    room: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Room",
      required: true,
      index: true,
    },
    sepayId: { type: String, required: true },
    accountNumberHash: { type: String, required: true },
    accountLast4: { type: String, default: "" },
    gateway: { type: String, default: "" },
    direction: { type: String, enum: ["IN", "OUT"], required: true },
    amount: { type: Number, required: true, min: 1 },
    balanceAfter: { type: Number, default: null, min: 0 },
    transactionDate: { type: Date, required: true },
    content: { type: String, default: "", maxlength: 500 },
    referenceCode: { type: String, default: "", maxlength: 160 },
  },
  { timestamps: true },
);

// SePay có thể gửi lại webhook khi timeout; mỗi mã giao dịch chỉ ghi một lần.
sepayBankTransactionSchema.index({ room: 1, sepayId: 1 }, { unique: true });
sepayBankTransactionSchema.index({ room: 1, accountNumberHash: 1, transactionDate: -1 });

export default mongoose.model("SePayBankTransaction", sepayBankTransactionSchema);
