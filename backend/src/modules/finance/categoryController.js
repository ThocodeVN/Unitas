import Room from "../room/roomModel.js";
import { EXPENSE_CATEGORIES } from "./expenseModel.js";
import { notifyRoom, vnd } from "../notification/notify.js";

// Danh mục chi của phòng = các danh mục có sẵn + danh mục phòng tự tạo.
// Mỗi danh mục có thể đặt hạn mức chi mỗi tháng. Mọi thành viên đều thêm / đặt hạn mức được.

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

  if (existing) existing.budget = budget;
  else room.expenseCategories.push({ name: canonical, budget });
  await room.save();

  const what = budget > 0 ? ` với hạn mức ${vnd(budget)}/tháng` : "";
  await notifyRoom(room._id, {
    type: "FUND",
    quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
    message: isNew
      ? `${user.fullName} đã thêm danh mục chi "${canonical}"${what}`
      : `${user.fullName} đã đặt hạn mức "${canonical}": ${vnd(budget)}/tháng`,
    self: isNew
      ? `Bạn đã thêm danh mục chi "${canonical}"${what}`
      : `Bạn đã đặt hạn mức "${canonical}": ${vnd(budget)}/tháng`,
    link: "/giao-dich",
    actor: user._id,
  });

  return res.json({ categories: roomCategories(room) });
}
