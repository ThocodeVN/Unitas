import mongoose from "mongoose";

export const EXPENSE_CATEGORIES = [
  "Điện nước",
  "Internet",
  "Ăn uống",
  "Đồ dùng chung",
  "Sửa chữa",
  "Khác",
];

// Một món trong khoản chi (đọc từ hóa đơn / giọng nói / nhập tay)
const itemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    qty: { type: Number, min: 0, default: 1 },
    unit: { type: String, trim: true, maxlength: 20, default: "" },
    price: { type: Number, min: 0, default: 0 }, // đơn giá
    category: { type: String, enum: EXPENSE_CATEGORIES, default: "Khác" },
  },
  { _id: false },
);

const expenseSchema = new mongoose.Schema(
  {
    room: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Room",
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 100 },
    amount: { type: Number, required: true, min: 1 }, // tổng chi (đã trừ giảm giá)
    category: { type: String, enum: EXPENSE_CATEGORIES, default: "Khác" },
    date: { type: Date, required: true }, // ngày chi thực tế
    // Trả bằng phần nào của quỹ. Khoản chi cũ không có trường này = tài khoản
    source: { type: String, enum: ["CASH", "ACCOUNT"], default: "ACCOUNT" },
    items: { type: [itemSchema], default: [] },
    store: { type: String, trim: true, maxlength: 100, default: "" },
    note: { type: String, trim: true, maxlength: 200, default: "" },
    // Ảnh hóa đơn (data URL JPEG đã thu nhỏ). Không tải kèm khi lấy danh sách cho nhẹ
    receiptImage: { type: String, default: "", select: false },
    hasReceipt: { type: Boolean, default: false },
    transaction: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Transaction",
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

export default mongoose.model("Expense", expenseSchema);
