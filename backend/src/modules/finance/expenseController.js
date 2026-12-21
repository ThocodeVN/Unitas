import mongoose from "mongoose";
import Room from "../room/roomModel.js";
import Expense from "./expenseModel.js";
import { categoryNames, checkBudget } from "./categoryController.js";
import { readReceiptText } from "./receiptOcr.js";
import { aiEnabled, aiParseSpeech, aiReadReceipt, warmLocalAi } from "./aiParser.js";
import Transaction from "./transactionModel.js";
import { changeFund, parseSource } from "./fundBalance.js";
import { notifyRoom, notifyTreasurer, vnd } from "../notification/notify.js";
import { isApplied } from "./pocket.js";
import { monthRange } from "./monthRange.js";
import { isStoredUrl, storeReceipt } from "./receiptStorage.js";

// Chi tiêu: MỌI thành viên trong phòng đều thêm được (đỡ việc cho thủ quỹ).
// Sửa / xóa: chỉ người tạo khoản chi hoặc thủ quỹ.
const canEdit = (user, expense) =>
  user.roleInRoom === "TREASURER" || String(expense.createdBy?._id ?? expense.createdBy) === String(user._id);
const EDIT_DENIED = "Chỉ người tạo khoản chi hoặc thủ quỹ mới được sửa / xóa";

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
  // Chi bằng tiền túi: đã được quỹ hoàn tiền chưa
  reimbursedAt: e.source === "MEMBER" ? e.reimbursedAt || null : undefined,
  // Đã được trả gộp trong tiền dư khi thủ quỹ quyết toán lúc mời thành viên ra (refundMember)
  settledAt: e.source === "MEMBER" ? e.settledAt || null : undefined,
  // Khoản trả trước: PENDING (chờ duyệt) | APPROVED | REJECTED; khoản cũ không có = đã duyệt
  approval: e.source === "MEMBER" ? e.approval || "APPROVED" : undefined,
  rejectNote: e.source === "MEMBER" ? e.rejectNote || "" : undefined,
  refundPreference: e.source === "MEMBER" ? e.refundPreference || "OFFSET" : undefined,
  ...(withImage ? { receiptImage: e.receiptImage || "" } : {}),
  createdBy: e.createdBy?.fullName ?? "",
  createdById: e.createdBy?._id ?? e.createdBy ?? null,
  createdAt: e.createdAt,
  updatedAt: e.updatedAt,
  deletedAt: e.deletedAt || null,
  deletedBy: e.deletedAt ? e.deletedBy?.fullName ?? "" : undefined,
});

// Thêm cho giao diện: canEdit = người xem được sửa / xóa khoản chi này
const withAccess = (dto, expense, user) => ({ ...dto, canEdit: canEdit(user, expense) });

const populated = (query) =>
  query.populate("createdBy", "fullName").populate("deletedBy", "fullName").populate("transaction", "source");

// Khoản chi còn hiệu lực (chưa bị xóa mềm)
const ALIVE = { deletedAt: null };

// Số dư quỹ hiện tại (để báo khi không đủ tiền)
const fundLeft = async (roomId) => (await Room.findById(roomId).select("fundBalance").lean())?.fundBalance ?? 0;

// Kiểm tra dữ liệu gửi lên. partial = true (khi sửa): trường không gửi thì giữ như cũ.
// categories: tên danh mục hợp lệ của phòng (có sẵn + tự tạo). -> { data } hoặc { error }
function readBody(body = {}, partial = false, categories = []) {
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
    if (!categories.includes(category)) {
      return { error: `Danh mục "${category}" chưa có trong phòng, hãy thêm danh mục trước` };
    }
    data.category = category;
  }
  if (!partial || has("date")) {
    const date = body.date ? new Date(body.date) : new Date();
    if (Number.isNaN(date.getTime())) return { error: "Ngày chi không hợp lệ" };
    if (date.getTime() > Date.now() + 86_400_000) return { error: "Ngày chi không được ở tương lai" };
    data.date = date;
  }
  if (!partial || has("source")) {
    const source = String(body.source ?? "").toUpperCase() === "MEMBER" ? "MEMBER" : parseSource(body.source);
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
      const category = categories.includes(raw?.category) ? raw.category : "Khác";
      items.push({ name, qty, unit: String(raw?.unit ?? "").trim().slice(0, 20), price, category });
    }
    data.items = items;
  }

  if (has("receiptImage")) {
    const img = body.receiptImage ? String(body.receiptImage) : "";
    // Ảnh mới (data URL) hoặc ảnh đã lưu trên Cloudinary của app (gửi lại khi sửa khoản chi)
    if (img && !/^data:image\/(jpeg|png|webp);base64,/.test(img) && !isStoredUrl(img)) {
      return { error: "Ảnh hóa đơn không hợp lệ" };
    }
    if (img.length > MAX_IMAGE) return { error: "Ảnh hóa đơn quá lớn, hãy chụp lại" };
    data.receiptImage = img;
    data.hasReceipt = Boolean(img);
  }
  return { data };
}

// GET /api/finance/expenses -> { expenses, categories }  (không kèm ảnh cho nhẹ)
// ?deleted=1 -> các khoản đã xóa (mới xóa trước), để xem lại và khôi phục
export async function listExpenses(req, res) {
  if (!requireRoom(req, res)) return;
  const deleted = req.query?.deleted === "1";
  // ?month=YYYY-MM: chỉ tải tháng đó và tháng trước (để so sánh), không tải cả lịch sử
  const range = deleted ? null : monthRange(req.query?.month);
  const list = await populated(
    Expense.find({
      room: req.user.roomJoined,
      deletedAt: deleted ? { $ne: null } : null,
      ...(range ? { date: { $gte: range.from, $lt: range.to } } : {}),
    })
      .sort(deleted ? { deletedAt: -1 } : { date: -1, createdAt: -1 })
      .limit(deleted ? 100 : 2000),
  );
  return res.json({
    expenses: list.map((e) => withAccess(toDto(e), e, req.user)),
    categories: await categoryNames(req.user.roomJoined),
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
  return res.json({ expense: withAccess(toDto(expense, true), expense, req.user) });
}

// POST /api/finance/expenses
// { title, amount, category?, date?, source?, items?, store?, note?, receiptImage? } -> { expense, fundBalance }
export async function createExpense(req, res) {
  if (!requireRoom(req, res)) return;
  const user = req.user;

  const { data, error } = readBody(req.body, false, await categoryNames(user.roomJoined));
  if (error) return res.status(400).json({ message: error });
  if (data.receiptImage) data.receiptImage = await storeReceipt(data.receiptImage, user.roomJoined);

  // Thực tế chỉ thủ quỹ giữ tiền quỹ: thành viên chi tiêu là "trả trước" bằng tiền của mình
  const isTreasurer = user.roleInRoom === "TREASURER";
  if (!isTreasurer && data.source !== "MEMBER") {
    return res.status(403).json({
      message: "Chỉ thủ quỹ chi trực tiếp từ quỹ. Bạn hãy ghi là \"Tôi trả trước\", thủ quỹ duyệt rồi trả lại hoặc trừ vào tháng sau",
    });
  }

  // Trả trước bằng tiền túi: chưa đụng tới quỹ. Thành viên ghi thì chờ thủ quỹ duyệt; thủ quỹ ghi thì duyệt luôn
  if (data.source === "MEMBER") {
    const expense = await Expense.create({
      ...data,
      room: user.roomJoined,
      createdBy: user._id,
      refundPreference: req.body?.refundPreference === "NOW" ? "NOW" : "OFFSET",
      approval: isTreasurer ? "APPROVED" : "PENDING",
      approvedAt: isTreasurer ? new Date() : null,
      approvedBy: isTreasurer ? user._id : null,
    });
    const want = expense.refundPreference === "NOW" ? "muốn được trả lại ngay" : "trừ vào tiền đóng tháng sau";
    if (isTreasurer) {
      await notifyRoom(user.roomJoined, {
        type: "FUND",
        quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
        message: `Thủ quỹ ${user.fullName} đã trả trước ${vnd(data.amount)} cho "${data.title}" (quỹ nợ lại thủ quỹ)`,
        self: `Bạn đã ghi khoản trả trước ${vnd(data.amount)} cho "${data.title}"`,
        link: "/giao-dich",
        actor: user._id,
      });
    } else {
      await notifyTreasurer(user.roomJoined, {
        type: "FUND",
        message: `${user.fullName} đã trả trước ${vnd(data.amount)} cho "${data.title}" (${want}). Vào Thanh toán để duyệt`,
        self: `Bạn đã ghi khoản trả trước ${vnd(data.amount)} cho "${data.title}", chờ thủ quỹ duyệt`,
        link: "/thanh-toan?mo=tra-truoc",
        actor: user._id,
      });
    }
    await checkBudget(user.roomJoined, expense.category, expense.date);
    const full = await populated(Expense.findById(expense._id));
    return res.status(201).json({ expense: { ...toDto(full), canEdit: true } });
  }

  // Trừ quỹ trong một lệnh có điều kiện: không bao giờ âm, không trừ hai lần
  const room = await changeFund(user.roomJoined, data.source, -data.amount);
  if (!room) {
    const exists = await Room.exists({ _id: user.roomJoined });
    if (!exists) return res.status(404).json({ message: "Không tìm thấy phòng" });
    return res.status(409).json({
      message: `Quỹ không đủ tiền cho khoản chi này (còn ${vnd(await fundLeft(user.roomJoined))})`,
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

  await notifyRoom(room._id, {
    type: "FUND",
    quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
    message: `${user.fullName} đã chi ${vnd(data.amount)} cho "${data.title}"`,
    self: `Bạn đã chi ${vnd(data.amount)} cho "${data.title}"`,
    link: "/giao-dich",
    actor: user._id,
  });

  await checkBudget(room._id, expense.category, expense.date);
  const full = await populated(Expense.findById(expense._id));
  return res.status(201).json({ expense: { ...toDto(full), canEdit: true }, fundBalance: room.fundBalance });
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

  const { data, error } = readBody(req.body, true, await categoryNames(user.roomJoined));
  if (error) return res.status(400).json({ message: error });
  if (data.receiptImage) data.receiptImage = await storeReceipt(data.receiptImage, user.roomJoined);

  const expense = await Expense.findOne({ _id: id, room: user.roomJoined, ...ALIVE }).populate("transaction", "source");
  if (!expense) return res.status(404).json({ message: "Không tìm thấy khoản chi" });
  if (!canEdit(user, expense)) return res.status(403).json({ message: EDIT_DENIED });

  const oldAmount = expense.amount;
  const oldSource = expense.source || expense.transaction?.source || "ACCOUNT";
  const newAmount = data.amount ?? oldAmount;
  const newSource = data.source ?? oldSource;

  // Tiền túi <-> quỹ là hai cách ghi sổ khác nhau: không đổi qua lại khi sửa
  if ((oldSource === "MEMBER") !== (newSource === "MEMBER")) {
    return res.status(400).json({
      message: "Không đổi được giữa \"tiền túi\" và tiền quỹ. Hãy xóa khoản chi này rồi tạo lại",
    });
  }
  if (oldSource === "MEMBER" && expense.reimbursedAt && newAmount !== oldAmount) {
    return res.status(409).json({ message: "Khoản này quỹ đã hoàn tiền nên không đổi số tiền được" });
  }
  // Khoản trả trước đã được trừ vào tiền đóng một kỳ đã chốt: không đổi số tiền được nữa
  if (oldSource === "MEMBER" && newAmount !== oldAmount && (await isApplied(user.roomJoined, expense))) {
    return res.status(409).json({ message: "Khoản này đã được trừ vào tiền đóng của kỳ đã chốt nên không đổi số tiền được" });
  }
  // Thành viên đổi số tiền khoản trả trước, hoặc sửa lại khoản bị từ chối -> gửi duyệt lại
  let resubmitted = false;
  if (oldSource === "MEMBER") {
    if (["NOW", "OFFSET"].includes(req.body?.refundPreference)) data.refundPreference = req.body.refundPreference;
    const needsReview = user.roleInRoom !== "TREASURER" && (newAmount !== oldAmount || expense.approval === "REJECTED");
    if (needsReview) {
      Object.assign(data, { approval: "PENDING", approvedAt: null, approvedBy: null, rejectNote: "" });
      resubmitted = true;
    }
  }
  // Khoản tiền túi chưa hoàn: chưa đụng tới quỹ nên sửa số tiền thoải mái
  const moneyChanged = oldSource !== "MEMBER" && (newAmount !== oldAmount || newSource !== oldSource);

  if (moneyChanged) {
    await changeFund(user.roomJoined, oldSource, oldAmount); // hoàn số cũ
    const ok = await changeFund(user.roomJoined, newSource, -newAmount);
    if (!ok) {
      await changeFund(user.roomJoined, oldSource, -oldAmount); // trả lại như trước
      return res.status(409).json({
        message: "Quỹ không đủ tiền cho số tiền mới",
      });
    }
  }

  try {
    Object.assign(expense, data, { source: newSource, updatedBy: user._id });
    await expense.save();
    if (expense.transaction && newSource !== "MEMBER") {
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

  await checkBudget(user.roomJoined, expense.category, expense.date);
  const onlyImage = Object.keys(data).every((k) => k === "receiptImage" || k === "hasReceipt");
  if (onlyImage && data.receiptImage) {
    // Một hóa đơn bị tách thành nhiều khoản (theo danh mục): gắn luôn ảnh cho các khoản cùng hóa đơn
    // còn thiếu ảnh (cùng người ghi, cùng cửa hàng, lưu cách nhau không quá 1 phút)
    let alsoApplied = 0;
    if (expense.store) {
      const at = expense.createdAt.getTime();
      const result = await Expense.updateMany(
        {
          room: user.roomJoined,
          _id: { $ne: expense._id },
          createdBy: expense.createdBy,
          store: expense.store,
          hasReceipt: { $ne: true },
          deletedAt: null,
          createdAt: { $gte: new Date(at - 60_000), $lte: new Date(at + 60_000) },
        },
        { $set: { receiptImage: data.receiptImage, hasReceipt: true } },
      );
      alsoApplied = result.modifiedCount || 0;
    }
    const extra = alsoApplied ? ` (và ${alsoApplied} khoản khác cùng hóa đơn)` : "";
    await notifyRoom(user.roomJoined, {
      type: "FUND",
      quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
      message: `${user.fullName} đã thêm ảnh hóa đơn cho khoản chi "${expense.title}"${extra}`,
      self: `Bạn đã thêm ảnh hóa đơn cho "${expense.title}"${extra}`,
      link: "/giao-dich",
      actor: user._id,
    });
    const full = await populated(Expense.findById(expense._id));
    return res.json({ expense: { ...toDto(full), canEdit: true }, alsoApplied });
  }

  await notifyRoom(user.roomJoined, {
    type: "FUND",
    quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
    message:
      newAmount !== oldAmount
        ? `${user.fullName} đã sửa khoản chi "${expense.title}": ${vnd(oldAmount)} → ${vnd(newAmount)}`
        : `${user.fullName} đã sửa khoản chi "${expense.title}"`,
    self: resubmitted
      ? `Bạn đã sửa khoản trả trước "${expense.title}", chờ thủ quỹ duyệt lại`
      : `Bạn đã sửa khoản chi "${expense.title}"`,
    link: "/giao-dich",
    actor: user._id,
  });
  if (resubmitted) {
    await notifyTreasurer(user.roomJoined, {
      type: "FUND",
      message: `${user.fullName} đã sửa khoản trả trước "${expense.title}" (${vnd(newAmount)}), cần duyệt lại. Vào Thanh toán để duyệt`,
      link: "/thanh-toan?mo=tra-truoc",
      actor: user._id,
    });
  }

  const full = await populated(Expense.findById(expense._id));
  return res.json({ expense: { ...toDto(full), canEdit: true } });
}

// DELETE /api/finance/expenses/:id -> { message, fundBalance }
export async function deleteExpense(req, res) {
  if (!requireRoom(req, res)) return;
  const user = req.user;
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    return res.status(400).json({ message: "Mã không hợp lệ" });
  }

  const found = await Expense.findOne({ _id: id, room: user.roomJoined, ...ALIVE }).select("createdBy date source reimbursedAt title amount approval approvedAt createdAt");
  if (!found) return res.status(404).json({ message: "Không tìm thấy khoản chi" });
  if (!canEdit(user, found)) return res.status(403).json({ message: EDIT_DENIED });
  if (found.source === "MEMBER" && found.reimbursedAt) {
    return res.status(409).json({ message: "Khoản này quỹ đã hoàn tiền nên không xóa được" });
  }
  if (found.source === "MEMBER" && (await isApplied(user.roomJoined, found))) {
    return res.status(409).json({ message: "Khoản này đã được trừ vào tiền đóng của kỳ đã chốt nên không xóa được" });
  }

  // Xóa MỀM: đánh dấu trước (hai người cùng bấm thì chỉ một người xóa được), giữ lại dấu vết
  const expense = await Expense.findOneAndUpdate(
    { _id: id, room: user.roomJoined, ...ALIVE, ...(found.source === "MEMBER" ? { reimbursedAt: null } : {}) },
    { $set: { deletedAt: new Date(), deletedBy: user._id } },
    { returnDocument: "after" },
  );
  if (!expense) return res.status(409).json({ message: "Khoản chi này vừa được xóa hoặc thay đổi, hãy tải lại" });

  // Tiền túi chưa hoàn: quỹ chưa bị trừ nên không phải hoàn gì
  if (expense.source === "MEMBER") {
    await notifyRoom(user.roomJoined, {
      type: "FUND",
      quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
      message: `${user.fullName} đã xóa khoản chi tiền túi "${expense.title}" (${vnd(expense.amount)}). Xem lại ở mục "Đã xóa" trong Giao dịch`,
      self: `Bạn đã xóa khoản chi tiền túi "${expense.title}"`,
      link: "/giao-dich",
      actor: user._id,
    });
    return res.json({ message: "Đã xóa khoản chi", fundBalance: null });
  }

  // Hoàn về đúng phần quỹ đã chi; giao dịch được đánh dấu "đã hủy" chứ không xóa
  const tx = expense.transaction
    ? await Transaction.findOneAndUpdate({ _id: expense.transaction }, { $set: { voidedAt: new Date() } })
    : null;
  const room = await changeFund(user.roomJoined, expense.source || tx?.source || "ACCOUNT", expense.amount);

  await notifyRoom(user.roomJoined, {
    type: "FUND",
    quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
    message: `${user.fullName} đã xóa khoản chi "${expense.title}" và hoàn ${vnd(expense.amount)} vào quỹ. Xem lại ở mục "Đã xóa" trong Giao dịch`,
    self: `Bạn đã xóa khoản chi "${expense.title}" và hoàn ${vnd(expense.amount)} vào quỹ`,
    link: "/giao-dich",
    actor: user._id,
  });

  return res.json({
    message: "Đã xóa khoản chi và hoàn tiền vào quỹ",
    fundBalance: room?.fundBalance ?? null,
  });
}

// POST /api/finance/expenses/:id/restore -> { expense, fundBalance }
// Khôi phục khoản chi đã xóa (người ghi hoặc thủ quỹ). Khoản chi từ quỹ thì trừ quỹ lại.
export async function restoreExpense(req, res) {
  if (!requireRoom(req, res)) return;
  const user = req.user;
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: "Mã không hợp lệ" });

  const found = await Expense.findOne({ _id: id, room: user.roomJoined, deletedAt: { $ne: null } }).select("createdBy");
  if (!found) return res.status(404).json({ message: "Không tìm thấy khoản chi đã xóa" });
  if (!canEdit(user, found)) return res.status(403).json({ message: "Chỉ người ghi khoản chi hoặc thủ quỹ mới khôi phục được" });

  const expense = await Expense.findOneAndUpdate(
    { _id: id, room: user.roomJoined, deletedAt: { $ne: null } },
    { $set: { deletedAt: null, deletedBy: null, updatedBy: user._id } },
    { returnDocument: "after" },
  );
  if (!expense) return res.status(409).json({ message: "Khoản chi này vừa được khôi phục" });

  let fundBalance = null;
  if (expense.source !== "MEMBER") {
    const source = expense.source || "ACCOUNT";
    const room = await changeFund(user.roomJoined, source, -expense.amount);
    if (!room) {
      await Expense.updateOne({ _id: id }, { $set: { deletedAt: new Date(), deletedBy: user._id } });
      return res.status(409).json({ message: "Quỹ không đủ tiền để khôi phục khoản chi này" });
    }
    fundBalance = room.fundBalance;
    if (expense.transaction) await Transaction.updateOne({ _id: expense.transaction }, { $set: { voidedAt: null } });
  }

  await notifyRoom(user.roomJoined, {
    type: "FUND",
    quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
    message: `${user.fullName} đã khôi phục khoản chi "${expense.title}" (${vnd(expense.amount)})`,
    self: `Bạn đã khôi phục khoản chi "${expense.title}"`,
    link: "/giao-dich",
    actor: user._id,
  });
  await checkBudget(user.roomJoined, expense.category, expense.date);
  const full = await populated(Expense.findById(expense._id));
  return res.json({ expense: withAccess(toDto(full), full, user), fundBalance });
}

// POST /api/finance/receipts/scan { image: "data:image/jpeg;base64,..." } -> { text }
// Đọc chữ trên ảnh hóa đơn (Tesseract). Giao diện tự tách món từ chữ đọc được.
export async function scanReceipt(req, res) {
  if (!requireRoom(req, res)) return;
  const image = String(req.body?.image ?? "");
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(image)) {
    return res.status(400).json({ message: "Ảnh hóa đơn không hợp lệ" });
  }
  if (image.length > MAX_IMAGE * 2) {
    return res.status(400).json({ message: "Ảnh quá lớn, hãy chụp lại" });
  }

  // aiOnly: máy người dùng tự đọc chữ được, chỉ cần AI. Có AI (Claude hoặc Ollama trên máy): đọc ảnh và trả thẳng danh sách món (chính xác hơn nhiều với ảnh chụp)
  if (await aiEnabled()) {
    try {
      const ai = await aiReadReceipt(image, await categoryNames(req.user.roomJoined));
      if (ai.readable) return res.json({ ai, engine: "ai" });
    } catch (err) {
      console.error("AI đọc hóa đơn lỗi, chuyển sang OCR:", err.message);
    }
  }
  if (req.body?.aiOnly) return res.json({ ai: null });

  try {
    // Ảnh đã phóng to + làm rõ (giao diện gửi kèm) đọc tốt hơn với Tesseract
    const ocrImage = /^data:image\/(jpeg|png|webp);base64,/.test(String(req.body?.ocrImage ?? ""))
      ? String(req.body.ocrImage)
      : image;
    const text = await readReceiptText(ocrImage);
    if (!text.trim()) {
      return res.status(422).json({ message: "Không đọc được chữ nào trên ảnh. Hãy chụp thẳng, đủ sáng và rõ nét hơn." });
    }
    return res.json({ text, engine: "tesseract" });
  } catch (err) {
    console.error("Lỗi đọc hóa đơn:", err.message);
    return res.status(503).json({
      message: "Chưa đọc được hóa đơn lúc này (lần đầu cần Internet để tải gói tiếng Việt). Bạn thử lại hoặc nhập tay nhé.",
    });
  }
}

// GET /api/finance/ai -> { ai: true | false }  máy chủ có AI đọc hóa đơn / giọng nói không
export async function aiStatus(req, res) {
  return res.json({ ai: await aiEnabled() });
}

// POST /api/finance/ai/warm -> 204: nạp sẵn AI trên máy khi người dùng mở màn hình quét hóa đơn
export async function warmAi(req, res) {
  await warmLocalAi().catch(() => {});
  return res.status(204).end();
}

// POST /api/finance/speech/parse { text } -> { ai } | 204 khi chưa bật AI
// Hiểu câu nói bằng Claude; chưa có khóa AI thì giao diện tự tách bằng bộ quy tắc.
export async function parseSpeechAi(req, res) {
  if (!requireRoom(req, res)) return;
  const text = String(req.body?.text ?? "").trim().slice(0, 1000);
  if (!text) return res.status(400).json({ message: "Chưa có nội dung để phân tích" });
  if (!(await aiEnabled())) return res.status(204).end();
  try {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    const ai = await aiParseSpeech(text, await categoryNames(req.user.roomJoined), today);
    return res.json({ ai });
  } catch (err) {
    console.error("AI hiểu câu nói lỗi:", err.message);
    return res.status(204).end(); // giao diện dùng bộ quy tắc thay thế
  }
}

// Tổng chi trong tháng hiện tại (theo giờ Việt Nam, kể cả khi máy chủ đặt ở nước ngoài), dùng cho Dashboard
export async function monthSpent(roomId) {
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date()).slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  const start = new Date(`${month}-01T00:00:00+07:00`);
  const end = new Date(`${next}-01T00:00:00+07:00`);
  const [row] = await Expense.aggregate([
    {
      $match: {
        deletedAt: null,
        approval: { $ne: "REJECTED" }, // khoản trả trước bị từ chối không tính là đã chi
        room: new mongoose.Types.ObjectId(String(roomId)),
        date: { $gte: start, $lt: end },
      },
    },
    { $group: { _id: null, amount: { $sum: "$amount" }, count: { $sum: 1 } } },
  ]);
  return { amount: row?.amount ?? 0, count: row?.count ?? 0 };
}
