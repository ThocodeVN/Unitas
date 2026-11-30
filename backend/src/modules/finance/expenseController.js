import mongoose from "mongoose";
import Room from "../room/roomModel.js";
import Expense, { EXPENSE_CATEGORIES } from "./expenseModel.js";
import Transaction from "./transactionModel.js";
import { changeFund, parseSource, SOURCE_LABEL } from "./fundBalance.js";
import { notifyRoom, vnd } from "../notification/notify.js";

// Chi tiêu: MỌI thành viên trong phòng đều thêm / sửa / xóa được (đỡ việc cho thủ quỹ).
// Muốn giới hạn lại cho thủ quỹ: gọi requireRoom(req, res, true) ở create/update/delete.
function requireRoom(req, res, treasurerOnly = false) {
  const user = req.user;
  if (!user.roomJoined) {
    res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
    return false;
  }
  if (treasurerOnly && user.roleInRoom !== "TREASURER") {
    res
      .status(403)
      .json({ message: "Chỉ thủ quỹ mới được thực hiện thao tác này" });
    return false;
  }
  return true;
}

const MAX_ITEMS = 60;
const MAX_IMAGE = 900_000; // ký tự data URL (~650 KB ảnh)

const toDto = (e, withImage = false) => ({
  _id: e._id,
  title: e.title,
  amount: e.amount,
  category: e.category,
  date: e.date,
  source: e.source || e.transaction?.source || "ACCOUNT",
  items: (e.items || []).map((it) => ({
    name: it.name,
    qty: it.qty,
    unit: it.unit,
    price: it.price,
    category: it.category,
  })),
  store: e.store || "",
  note: e.note || "",
  hasReceipt: Boolean(e.hasReceipt),
  ...(withImage ? { receiptImage: e.receiptImage || "" } : {}),
  createdBy: e.createdBy?.fullName ?? "",
  createdById: e.createdBy?._id ?? e.createdBy ?? null,
  createdAt: e.createdAt,
  updatedAt: e.updatedAt,
});

const populated = (query) =>
  query.populate("createdBy", "fullName").populate("transaction", "source");

// Kiểm tra dữ liệu gửi lên. partial = true (khi sửa): trường không gửi thì giữ như cũ.
// -> { data } hoặc { error }
function readBody(body = {}, partial = false) {
  const data = {};
  const has = (k) => body[k] !== undefined;

  if (!partial || has("title")) {
    const title = String(body.title ?? "").trim();
    if (!title || title.length > 100) return { error: "Tên khoản chi từ 1 đến 100 ký tự" };
    data.title = title;
  }
  if (!partial || has("amount")) {
    const amount = Number(body.amount);
    if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000) {
      return { error: "Số tiền phải là số nguyên dương (tối đa 1 tỷ)" };
    }
    data.amount = amount;
  }
  if (!partial || has("category")) {
    const category = body.category ? String(body.category) : "Khác";
    if (!EXPENSE_CATEGORIES.includes(category)) return { error: "Danh mục chi không hợp lệ" };
    data.category = category;
  }
  if (!partial || has("date")) {
    const date = body.date ? new Date(body.date) : new Date();
    if (Number.isNaN(date.getTime())) return { error: "Ngày chi không hợp lệ" };
    if (date.getTime() > Date.now() + 86_400_000) return { error: "Ngày chi không được ở tương lai" };
    data.date = date;
  }
  if (!partial || has("source")) {
    const source = parseSource(body.source);
    if (!source) return { error: "Nguồn tiền không hợp lệ" };
    data.source = source;
  }
  if (has("store")) data.store = String(body.store ?? "").trim().slice(0, 100);
  if (has("note")) data.note = String(body.note ?? "").trim().slice(0, 200);

  if (has("items")) {
    if (!Array.isArray(body.items) || body.items.length > MAX_ITEMS) {
      return { error: `Danh sách món không hợp lệ (tối đa ${MAX_ITEMS} món)` };
    }
    const items = [];
    for (const raw of body.items) {
      const name = String(raw?.name ?? "").trim();
      const qty = Number(raw?.qty ?? 1);
      const price = Number(raw?.price ?? 0);
      if (!name || name.length > 100) return { error: "Tên món từ 1 đến 100 ký tự" };
      if (!Number.isFinite(qty) || qty <= 0 || qty > 10_000) return { error: `Số lượng của "${name}" không hợp lệ` };
      if (!Number.isInteger(price) || price < 0 || price > 1_000_000_000) return { error: `Giá của "${name}" không hợp lệ` };
      const category = EXPENSE_CATEGORIES.includes(raw?.category) ? raw.category : "Khác";
      items.push({ name, qty, unit: String(raw?.unit ?? "").trim().slice(0, 20), price, category });
    }
    data.items = items;
  }

  if (has("receiptImage")) {
    const img = body.receiptImage ? String(body.receiptImage) : "";
    if (img && !/^data:image\/(jpeg|png|webp);base64,/.test(img)) return { error: "Ảnh hóa đơn không hợp lệ" };
    if (img.length > MAX_IMAGE) return { error: "Ảnh hóa đơn quá lớn, hãy chụp lại" };
    data.receiptImage = img;
    data.hasReceipt = Boolean(img);
  }
  return { data };
}

// GET /api/finance/expenses -> { expenses, categories }  (không kèm ảnh cho nhẹ)
export async function listExpenses(req, res) {
  if (!requireRoom(req, res)) return;
  const list = await populated(
    Expense.find({ room: req.user.roomJoined }).sort({ date: -1, createdAt: -1 }),
  );
  return res.json({
    expenses: list.map((e) => toDto(e)),
    categories: EXPENSE_CATEGORIES,
  });
}

// GET /api/finance/expenses/:id -> { expense }  (kèm ảnh hóa đơn)
export async function getExpense(req, res) {
  if (!requireRoom(req, res)) return;
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    return res.status(400).json({ message: "Mã không hợp lệ" });
  }
  const expense = await populated(
    Expense.findOne({ _id: id, room: req.user.roomJoined }).select("+receiptImage"),
  );
  if (!expense) return res.status(404).json({ message: "Không tìm thấy khoản chi" });
  return res.json({ expense: toDto(expense, true) });
}

// POST /api/finance/expenses
// { title, amount, category?, date?, source?, items?, store?, note?, receiptImage? } -> { expense, fundBalance }
export async function createExpense(req, res) {
  if (!requireRoom(req, res)) return;
  const user = req.user;

  const { data, error } = readBody(req.body);
  if (error) return res.status(400).json({ message: error });

  // Trừ quỹ trong một lệnh có điều kiện: không bao giờ âm, không trừ hai lần
  const room = await changeFund(user.roomJoined, data.source, -data.amount);
  if (!room) {
    const exists = await Room.exists({ _id: user.roomJoined });
    if (!exists) return res.status(404).json({ message: "Không tìm thấy phòng" });
    return res.status(409).json({
      message: `${SOURCE_LABEL[data.source]} của quỹ không đủ cho khoản chi này`,
    });
  }

  let tx = null;
  let expense = null;
  try {
    tx = await Transaction.create({
      room: room._id,
      type: "OUT",
      amount: data.amount,
      source: data.source,
      description: data.title,
      createdBy: user._id,
    });
    expense = await Expense.create({
      ...data,
      room: room._id,
      transaction: tx._id,
      createdBy: user._id,
    });
    await Room.updateOne({ _id: room._id }, { $push: { transactionHistory: tx._id } });
  } catch (err) {
    // Ghi lỗi giữa chừng thì hoàn tiền và dọn bản ghi đã tạo
    await changeFund(room._id, data.source, data.amount);
    if (tx) await Transaction.deleteOne({ _id: tx._id });
    if (expense) await Expense.deleteOne({ _id: expense._id });
    throw err;
  }

  const how = SOURCE_LABEL[data.source].toLowerCase();
  await notifyRoom(room._id, {
    type: "FUND",
    message: `${user.fullName} đã chi ${vnd(data.amount)} cho "${data.title}" (${how})`,
    self: `Bạn đã chi ${vnd(data.amount)} cho "${data.title}" (${how})`,
    link: "/chi-tieu",
    actor: user._id,
  });

  const full = await populated(Expense.findById(expense._id));
  return res.status(201).json({ expense: toDto(full), fundBalance: room.fundBalance });
}

// PATCH /api/finance/expenses/:id  (gửi trường nào sửa trường đó) -> { expense }
// Đổi số tiền / nguồn tiền: hoàn số cũ về đúng phần quỹ cũ rồi trừ số mới
export async function updateExpense(req, res) {
  if (!requireRoom(req, res)) return;
  const user = req.user;
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    return res.status(400).json({ message: "Mã không hợp lệ" });
  }

  const { data, error } = readBody(req.body, true);
  if (error) return res.status(400).json({ message: error });

  const expense = await Expense.findOne({ _id: id, room: user.roomJoined }).populate("transaction", "source");
  if (!expense) return res.status(404).json({ message: "Không tìm thấy khoản chi" });

  const oldAmount = expense.amount;
  const oldSource = expense.source || expense.transaction?.source || "ACCOUNT";
  const newAmount = data.amount ?? oldAmount;
  const newSource = data.source ?? oldSource;
  const moneyChanged = newAmount !== oldAmount || newSource !== oldSource;

  if (moneyChanged) {
    await changeFund(user.roomJoined, oldSource, oldAmount); // hoàn số cũ
    const ok = await changeFund(user.roomJoined, newSource, -newAmount);
    if (!ok) {
      await changeFund(user.roomJoined, oldSource, -oldAmount); // trả lại như trước
      return res.status(409).json({
        message: `${SOURCE_LABEL[newSource]} của quỹ không đủ cho số tiền mới`,
      });
    }
  }

  try {
    Object.assign(expense, data, { source: newSource, updatedBy: user._id });
    await expense.save();
    if (expense.transaction) {
      await Transaction.updateOne(
        { _id: expense.transaction._id ?? expense.transaction },
        { $set: { amount: newAmount, source: newSource, description: expense.title } },
      );
    }
  } catch (err) {
    if (moneyChanged) {
      await changeFund(user.roomJoined, newSource, newAmount);
      await changeFund(user.roomJoined, oldSource, -oldAmount);
    }
    throw err;
  }

  await notifyRoom(user.roomJoined, {
    type: "FUND",
    message:
      newAmount !== oldAmount
        ? `${user.fullName} đã sửa khoản chi "${expense.title}": ${vnd(oldAmount)} → ${vnd(newAmount)}`
        : `${user.fullName} đã sửa khoản chi "${expense.title}"`,
    self: `Bạn đã sửa khoản chi "${expense.title}"`,
    link: "/chi-tieu",
    actor: user._id,
  });

  const full = await populated(Expense.findById(expense._id));
  return res.json({ expense: toDto(full) });
}

// DELETE /api/finance/expenses/:id -> { message, fundBalance }
export async function deleteExpense(req, res) {
  if (!requireRoom(req, res)) return;
  const user = req.user;
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    return res.status(400).json({ message: "Mã không hợp lệ" });
  }

  // Xóa trước rồi mới hoàn tiền: hai người cùng bấm xóa chỉ một người hoàn được
  const expense = await Expense.findOneAndDelete({ _id: id, room: user.roomJoined });
  if (!expense) return res.status(404).json({ message: "Không tìm thấy khoản chi" });

  // Hoàn về đúng phần quỹ đã chi (tiền mặt hoặc tài khoản)
  const tx = expense.transaction
    ? await Transaction.findOneAndDelete({ _id: expense.transaction })
    : null;
  const room = await changeFund(
    user.roomJoined,
    expense.source || tx?.source || "ACCOUNT",
    expense.amount,
    { $pull: { transactionHistory: expense.transaction } },
  );

  await notifyRoom(user.roomJoined, {
    type: "FUND",
    message: `${user.fullName} đã xóa khoản chi "${expense.title}" và hoàn ${vnd(expense.amount)} vào quỹ`,
    self: `Bạn đã xóa khoản chi "${expense.title}" và hoàn ${vnd(expense.amount)} vào quỹ`,
    link: "/chi-tieu",
    actor: user._id,
  });

  return res.json({
    message: "Đã xóa khoản chi và hoàn tiền vào quỹ",
    fundBalance: room?.fundBalance ?? null,
  });
}

// POST /api/finance/receipts/scan { image } -> { text }
// Đọc chữ trên ảnh hóa đơn cần một dịch vụ OCR bên ngoài (Google Vision, AI đọc ảnh...).
// Chưa cấu hình thì trả 501: giao diện vẫn giữ ảnh và cho người dùng nhập món.
export async function scanReceipt(req, res) {
  if (!requireRoom(req, res)) return;
  return res.status(501).json({
    message: "Chưa bật dịch vụ đọc hóa đơn tự động. Ảnh vẫn được lưu kèm, bạn nhập các món giúp nhé.",
  });
}

// Tổng chi trong tháng hiện tại, dùng cho Dashboard
export async function monthSpent(roomId) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const [row] = await Expense.aggregate([
    {
      $match: {
        room: new mongoose.Types.ObjectId(String(roomId)),
        date: { $gte: start, $lt: end },
      },
    },
    { $group: { _id: null, amount: { $sum: "$amount" }, count: { $sum: 1 } } },
  ]);
  return { amount: row?.amount ?? 0, count: row?.count ?? 0 };
}
