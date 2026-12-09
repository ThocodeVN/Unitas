import mongoose from "mongoose";

// Kỳ thanh toán của phòng trong một tháng (mô hình "đóng vào quỹ trước, chi từ quỹ sau").
//
// - Thủ quỹ đặt các KHOẢN CẦN ĐÓNG (tiền phòng, điện nước, quỹ sinh hoạt...). Khoản chi tiêu
//   ở trang Giao dịch KHÔNG sinh ra khoản phải đóng (tiền đó đã lấy từ quỹ mọi người đóng).
// - Thủ quỹ bấm "Chốt và gửi" thì khoản đóng mới thành nghĩa vụ của từng người và bị KHÓA:
//   không sửa tiền nhà / cách chia được nữa. Chưa ai đóng tiền kỳ đó thì thủ quỹ được "mở lại để sửa"
//   (ghi lý do, lưu trong `changes`, báo cả phòng) rồi chốt lại.
// - Thành viên báo đã đóng; thủ quỹ xác nhận theo SỐ TIỀN THẬT nhận được thì tiền mới vào quỹ.
// - Đóng dư / đóng thiếu tự chuyển sang tháng sau (tính từ các kỳ trước, không lưu riêng).

const itemSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 40 },
  // perPerson = false: tổng của cả phòng, chia theo cách chia của kỳ
  // perPerson = true: mỗi người đóng đúng `amount` (VD quỹ sinh hoạt 300.000/người)
  amount: { type: Number, required: true, min: 0, max: 1_000_000_000 },
  perPerson: { type: Boolean, default: false },
  // true = thay đổi theo tháng (điện, nước): sang tháng sau giữ tên nhưng để trống số tiền chờ nhập.
  // false = cố định (tiền phòng, internet, vệ sinh...): tự chép nguyên số tiền sang tháng sau.
  variable: { type: Boolean, default: false },
  // Đợt góp quỹ sinh hoạt (thủ quỹ "Gọi góp thêm" giữa tháng): thành nghĩa vụ NGAY, không cần chốt kỳ,
  // chỉ những người có trong `members` (người ở phòng lúc gọi) phải góp. Không chép sang tháng sau.
  topup: { type: Boolean, default: undefined },
  members: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
  addedAt: { type: Date, default: undefined },
  note: { type: String, trim: true, maxlength: 100, default: undefined },
});

const paymentSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // Số tiền thành viên báo đã đóng; khi thủ quỹ xác nhận thì là số tiền THẬT đã nhận
    amount: { type: Number, required: true, min: 1 },
    reportedAmount: { type: Number, default: null }, // số báo ban đầu nếu thủ quỹ sửa khi xác nhận
    // Người đóng chọn đóng riêng một khoản: RENT = tiền nhà, LIVING = góp sinh hoạt.
    // Không có = đóng chung, trừ theo thứ tự nợ cũ -> góp sinh hoạt -> tiền nhà (xem allocatePaid)
    purpose: { type: String, enum: ["RENT", "LIVING"], default: undefined },
    // Kỳ cũ: đóng cho khoản nào bao nhiêu (giữ để đọc dữ liệu cũ)
    fees: [
      {
        _id: false,
        name: { type: String, required: true, maxlength: 40 },
        amount: { type: Number, required: true, min: 1 },
      },
    ],
    // PENDING: thành viên báo đã đóng, chờ thủ quỹ kiểm tra
    status: {
      type: String,
      enum: ["PENDING", "CONFIRMED", "REJECTED"],
      default: "PENDING",
    },
    source: { type: String, enum: ["CASH", "ACCOUNT"], default: "ACCOUNT" },
    note: { type: String, trim: true, maxlength: 200, default: "" },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    transaction: { type: mongoose.Schema.Types.ObjectId, ref: "Transaction", default: null },
    bankTx: { type: mongoose.Schema.Types.ObjectId, default: undefined }, // SePay tự xác nhận (bankTransactionModel.js)
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

const billSchema = new mongoose.Schema(
  {
    room: { type: mongoose.Schema.Types.ObjectId, ref: "Room", required: true },
    period: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ }, // "YYYY-MM"
    dueDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // hạn đóng
    // Nhắc trước hạn bao nhiêu ngày (0 = đúng ngày hạn)
    reminders: { type: [Number], default: [7, 3, 1, 0] },
    // Tháng sau tự chép lịch, cách chia và các khoản đóng của tháng này
    repeatMonthly: { type: Boolean, default: true },
    // Đã gửi nhắc nào rồi, dạng "YYYY-MM-DD:số ngày" để không nhắc trùng
    remindersSent: { type: [String], default: [] },
    items: { type: [itemSchema], default: [] },
    // true = kỳ theo mô hình khoản đóng do thủ quỹ đặt. Kỳ cũ (tính phí từ khoản chi) không có
    // trường này và không được tính vào tiền dư / nợ chuyển sang tháng sau.
    usesItems: { type: Boolean },
    // Đã gộp các lần đóng theo cách cũ vào khoản đóng: không gợi ý gộp lại nữa
    // (kể cả khi thủ quỹ đổi tên khoản, VD "Khác" -> "Tiền phòng")
    oldFeesMerged: { type: Boolean },
    // Ảnh phiếu thu tiền phòng của chủ nhà (link Cloudinary hoặc data URL), để cả phòng đối chiếu.
    // Không tải kèm khi xem kỳ cho nhẹ: lấy riêng qua GET /bills/:period/receipt
    receiptImage: { type: String, default: "", select: false },
    hasReceipt: { type: Boolean, default: false },
    // Cách chia các khoản chung (perPerson = false)
    splitMode: { type: String, enum: ["equal", "manual"], default: "equal" },
    // Khi chia thủ công: mỗi người đóng bao nhiêu trong tổng các khoản chung
    shares: [
      {
        _id: false,
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        amount: { type: Number, min: 0, required: true },
      },
    ],
    payments: { type: [paymentSchema], default: [] },
    // "Chốt và gửi": từ lúc này khoản đóng thành nghĩa vụ của các thành viên có trong danh sách
    closedAt: { type: Date, default: null },
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    snapshot: {
      members: [
        {
          _id: false,
          user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
          fullName: String,
        },
      ],
    },
    // Thủ quỹ đã trả tiền nhà cho chủ trọ (kèm ảnh hóa đơn / chuyển khoản). Là một khoản chi từ quỹ
    // (Expense): xóa khoản chi đó ở trang Giao dịch thì kỳ quay về "chưa trả".
    // Dùng quỹ dư (quỹ sinh hoạt còn) để trừ bớt tiền nhà kỳ này: chia theo cách chia khoản chung
    fundCredit: {
      amount: { type: Number, default: 0, min: 0 },
      at: Date,
      byName: String,
    },
    landlord: {
      expense: { type: mongoose.Schema.Types.ObjectId, ref: "Expense", default: null },
      amount: Number,
      source: String,
      paidAt: Date,
      byName: String,
    },
    // Lịch sử điều chỉnh sau khi đã chốt (minh bạch: ai sửa, sửa gì, vì sao)
    changes: [
      {
        _id: false,
        at: { type: Date, default: Date.now },
        by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        byName: String,
        reason: { type: String, maxlength: 200 },
        from: Number, // tổng cả phòng trước khi sửa
        to: Number, // tổng cả phòng sau khi sửa
        summary: { type: String, maxlength: 400 }, // VD "Tiền phòng 3.000.000đ → 3.300.000đ"
      },
    ],
  },
  { timestamps: true },
);

billSchema.index({ room: 1, period: 1 }, { unique: true });

export default mongoose.model("Bill", billSchema);
