import mongoose from "mongoose";

// Danh mục có sẵn của mọi phòng. Phòng có thể tự tạo thêm (Room.expenseCategories)
// Điện nước, internet nằm trong "Tiền nhà" (thủ quỹ trả chủ trọ ở trang Thanh toán) nên không còn danh mục riêng.
// "Khác" luôn đứng cuối.
export const EXPENSE_CATEGORIES = [
  "Ăn uống",
  "Đồ dùng chung",
  "Sửa chữa",
  "Tiền nhà",
  "Khác",
];

// Một món trong khoản chi (đọc từ hóa đơn / giọng nói / nhập tay)
const itemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    qty: { type: Number, min: 0, default: 1 },
    unit: { type: String, trim: true, maxlength: 20, default: "" },
    price: { type: Number, min: 0, default: 0 }, // đơn giá
    category: { type: String, trim: true, maxlength: 40, default: "Khác" },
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
    category: { type: String, trim: true, maxlength: 40, default: "Khác" },
    date: { type: Date, required: true }, // ngày chi thực tế
    // Trả bằng phần nào của quỹ. Khoản chi cũ không có trường này = tài khoản
    // MEMBER = người tạo tự trả bằng tiền túi: quỹ chưa bị trừ, quỹ "nợ" người đó
    // cho tới khi thủ quỹ hoàn tiền (lúc đó mới trừ quỹ và tạo giao dịch).
    source: { type: String, enum: ["CASH", "ACCOUNT", "MEMBER"], default: "ACCOUNT" },
    // Khoản trả trước (MEMBER) của thành viên phải được thủ quỹ duyệt mới tính là quỹ nợ người đó
    // (giống MoMo: yêu cầu rút quỹ phải chủ quỹ duyệt). Khoản cũ không có trường này = đã duyệt.
    approval: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"] },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    rejectNote: { type: String, trim: true, maxlength: 200, default: "" },
    // Người trả trước muốn: NOW = quỹ trả lại ngay; OFFSET = trừ vào tiền đóng tháng sau
    refundPreference: { type: String, enum: ["NOW", "OFFSET"], default: "OFFSET" },
    reimbursedAt: { type: Date, default: null },
    reimbursedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reimburseSource: { type: String, enum: ["CASH", "ACCOUNT", null], default: null },
    // Đã tính xong khi quyết toán (trả lại tiền dư lúc mời ra): không trả lại lần nữa
    settledAt: { type: Date, default: null },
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
    // Xóa mềm: khoản chi bị ẩn khỏi danh sách và thống kê, tiền đã hoàn lại quỹ,
    // nhưng vẫn còn dấu vết (ai xóa, lúc nào) và khôi phục được
    deletedAt: { type: Date, default: null },
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

// Chỉ mục cho các truy vấn hay dùng:
//  - danh sách / thống kê theo tháng: phòng + chưa xóa + ngày chi
//  - khoản tiền túi chờ hoàn: phòng + nguồn + đã hoàn chưa
expenseSchema.index({ room: 1, deletedAt: 1, date: -1 });
expenseSchema.index({ room: 1, source: 1, reimbursedAt: 1 });

export default mongoose.model("Expense", expenseSchema);
