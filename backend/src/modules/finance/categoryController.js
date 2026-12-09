import mongoose from "mongoose";
import Room from "../room/roomModel.js";
import Expense, { EXPENSE_CATEGORIES } from "./expenseModel.js";
import { notifyRoom, vnd } from "../notification/notify.js";

// Danh mục chi của phòng = các danh mục có sẵn + danh mục phòng tự tạo.
// Mỗi danh mục có thể đặt hạn mức chi mỗi tháng. Ai cũng thêm được danh mục,
// nhưng chỉ thủ quỹ đặt / sửa hạn mức. Chi vượt hạn mức thì cả phòng được báo.

const clean = (s) => String(s ?? "").trim().replace(/\s+/g, " ");
const sameName = (a, b) => a.toLocaleLowerCase("vi") === b.toLocaleLowerCase("vi");

// [{ name, budget, builtIn }] : danh mục có sẵn trước, rồi tới danh mục tự tạo
export function roomCategories(room) {
  const saved = room?.expenseCategories || [];
  const builtIn = EXPENSE_CATEGORIES.map((name) => ({
    name,
    budget: saved.find((c) => sameName(c.name, name))?.budget ?? 0,
    builtIn: true,
  }));
  const custom = saved
    .filter((c) => !EXPENSE_CATEGORIES.some((b) => sameName(b, c.name)))
    .map((c) => ({ name: c.name, budget: c.budget ?? 0, builtIn: false }));
  // Danh mục tự tạo chen trước "Khác" để "Khác" luôn ở cuối
  const other = builtIn.filter((c) => c.name === "Khác");
  return [...builtIn.filter((c) => c.name !== "Khác"), ...custom, ...other];
}

// Tên danh mục hợp lệ của phòng (để kiểm tra khi lưu khoản chi)
export async function categoryNames(roomId) {
  const room = await Room.findById(roomId).select("expenseCategories");
  return roomCategories(room).map((c) => c.name);
}

// GET /api/finance/categories -> { categories }
export async function listCategories(req, res) {
  if (!req.user.roomJoined) {
    return res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
  }
  const room = await Room.findById(req.user.roomJoined).select("expenseCategories");
  if (!room) return res.status(404).json({ message: "Không tìm thấy phòng" });
  return res.json({ categories: roomCategories(room) });
}

// PUT /api/finance/categories { name, budget } -> { categories }
// Tạo danh mục mới hoặc đổi hạn mức của danh mục đã có (kể cả danh mục có sẵn)
export async function saveCategory(req, res) {
  const user = req.user;
  if (!user.roomJoined) {
    return res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
  }

  const name = clean(req.body?.name);
  const budget = Number(req.body?.budget ?? 0);
  if (!name || name.length > 40) {
    return res.status(400).json({ message: "Tên danh mục từ 1 đến 40 ký tự" });
  }
  if (!Number.isInteger(budget) || budget < 0 || budget > 1_000_000_000) {
    return res.status(400).json({ message: "Hạn mức phải là số nguyên không âm" });
  }

  const room = await Room.findById(user.roomJoined).select("expenseCategories");
  if (!room) return res.status(404).json({ message: "Không tìm thấy phòng" });

  // Danh mục có sẵn giữ đúng cách viết gốc
  const canonical = EXPENSE_CATEGORIES.find((b) => sameName(b, name)) || name;
  const existing = room.expenseCategories.find((c) => sameName(c.name, canonical));
  const isNew = !existing && !EXPENSE_CATEGORIES.includes(canonical);
  if (isNew && room.expenseCategories.length >= 30) {
    return res.status(400).json({ message: "Mỗi phòng tối đa 30 danh mục tự tạo" });
  }
  const oldBudget = roomCategories(room).find((c) => sameName(c.name, canonical))?.budget ?? 0;
  if (user.roleInRoom !== "TREASURER" && budget !== (isNew ? 0 : oldBudget)) {
    return res.status(403).json({ message: "Chỉ thủ quỹ đặt hoặc sửa hạn mức chi" });
  }
  if (!isNew && budget === oldBudget) return res.json({ categories: roomCategories(room) });

  if (existing) existing.budget = budget;
  else room.expenseCategories.push({ name: canonical, budget });
  await room.save();

  const what = budget > 0 ? ` với hạn mức ${vnd(budget)}/tháng` : "";
  const changed = !budget
    ? `đã bỏ hạn mức "${canonical}"`
    : oldBudget
      ? `đã đổi hạn mức "${canonical}" từ ${vnd(oldBudget)} thành ${vnd(budget)}/tháng`
      : `đã đặt hạn mức "${canonical}": ${vnd(budget)}/tháng`;
  await notifyRoom(room._id, {
    type: "FUND",
    quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
    message: isNew
      ? `${user.fullName} đã thêm danh mục chi "${canonical}"${what}`
      : `${user.fullName} ${changed}`,
    self: isNew
      ? `Bạn đã thêm danh mục chi "${canonical}"${what}`
      : `Bạn ${changed}`,
    link: "/giao-dich",
    actor: user._id,
  });
  // Hạn mức mới thấp hơn số đã chi tháng này: báo luôn
  if (budget > 0) await checkBudget(room._id, canonical);

  return res.json({ categories: roomCategories(room) });
}

const TZ = "Asia/Ho_Chi_Minh";
const vnMonth = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(date).slice(0, 7);

// Gọi sau khi một khoản chi được ghi / sửa / khôi phục: tổng chi tháng đó của danh mục
// vượt hạn mức thì báo cả phòng (mỗi danh mục, mỗi tháng, mỗi mức hạn chỉ báo một lần).
// Không bao giờ ném lỗi: thao tác chính vẫn thành công.
export async function checkBudget(roomId, category, date = new Date()) {
  try {
    const room = await Room.findById(roomId).select("expenseCategories");
    const budget = roomCategories(room).find((c) => sameName(c.name, String(category || "")))?.budget ?? 0;
    if (!room || !budget) return;

    const month = vnMonth(new Date(date));
    const [y, m] = month.split("-").map(Number);
    const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
    const [row] = await Expense.aggregate([
      {
        $match: {
          room: new mongoose.Types.ObjectId(String(roomId)),
          deletedAt: null,
          approval: { $ne: "REJECTED" }, // giống cách tính "Đã chi" trên giao diện
          category: { $regex: `^${category.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
          date: { $gte: new Date(`${month}-01T00:00:00+07:00`), $lt: new Date(`${next}-01T00:00:00+07:00`) },
        },
      },
      { $group: { _id: null, amount: { $sum: "$amount" } } },
    ]);
    const spent = row?.amount ?? 0;
    if (spent <= budget) return;

    // Giữ chỗ trước khi gửi: hai khoản chi lưu cùng lúc cũng chỉ báo một lần
    const name = roomCategories(room).find((c) => sameName(c.name, category)).name;
    const claimed = await Room.updateOne(
      { _id: roomId, budgetAlerts: { $not: { $elemMatch: { category: name, month, budget } } } },
      { $push: { budgetAlerts: { category: name, month, budget } } },
    );
    if (!claimed.modifiedCount) return;

    await notifyRoom(roomId, {
      type: "FUND",
      message: `Chi "${name}" tháng ${m}/${y} đã vượt hạn mức: ${vnd(spent)} / ${vnd(budget)} (vượt ${vnd(spent - budget)})`,
      link: "/giao-dich",
    });
  } catch (err) {
    console.error("Không kiểm tra được hạn mức:", err.message);
  }
}
