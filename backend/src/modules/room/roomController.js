import crypto from "crypto";
import mongoose from "mongoose";
import Room from "./roomModel.js";
import User from "../../models/User.js";
import { billSummary, livingView } from "../finance/billController.js";
import Expense from "../finance/expenseModel.js";
import Transaction from "../finance/transactionModel.js";
import { monthSpent } from "../finance/expenseController.js";
import { todayDuties, todayVN } from "../duty/dutyController.js";
import Duty from "../duty/dutyModel.js";
import { settlePendingAdjustments } from "../finance/adjustmentController.js";
import Adjustment from "../finance/adjustmentModel.js";
import Bill from "../finance/billModel.js";
import { describeSettlement, memberSettlement } from "../finance/settlementController.js";
import { notify, notifyRoom, notifyTreasurer } from "../notification/notify.js";

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // bỏ I, O, 0, 1 cho dễ đọc
const same = (a, b) => String(a) === String(b);

async function makeInviteCode() {
  for (let i = 0; i < 10; i++) {
    let code = "";
    for (let j = 0; j < 6; j++)
      code += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!(await Room.exists({ inviteCode: code }))) return code;
  }
  throw new Error("Không tạo được mã mời");
}

const publicUser = (u) => ({
  _id: u._id,
  fullName: u.fullName,
  username: u.username,
  avatar: u.avatar || "",
  roleInRoom: u.roleInRoom,
});

// Dữ liệu phòng trả về cho giao diện. Chỉ thủ quỹ mới thấy pendingMembers
async function loadRoom(roomId, viewerId) {
  const room = await Room.findById(roomId)
    .populate("listMember", "fullName username avatar roleInRoom")
    .populate("pendingMembers.user", "fullName username avatar");
  if (!room) return null;

  const members = room.listMember.filter(Boolean).map(publicUser);
  const viewer = members.find((m) => same(m._id, viewerId));

  const dto = {
    _id: room._id,
    roomName: room.roomName,
    inviteCode: room.inviteCode,
    createDate: room.createDate,
    fundBalance: room.fundBalance,
    listMember: members,
  };

  if (viewer?.roleInRoom === "TREASURER") {
    dto.pendingMembers = room.pendingMembers
      .filter((p) => p.user)
      .map((p) => ({
        _id: p.user._id,
        fullName: p.user.fullName,
        username: p.user.username,
        avatar: p.user.avatar || "",
        requestedAt: p.requestedAt,
      }));
  }
  return dto;
}

// Chưa ở phòng nào (hoặc phòng cũ đã bị xóa) thì được tạo hoặc tham gia phòng mới
async function isFree(user) {
  if (!user.roomJoined) return true;
  if (await Room.exists({ _id: user.roomJoined })) return false;
  user.roomJoined = null;
  user.roleInRoom = "NONE";
  await user.save();
  return true;
}

const clearPending = (userId) =>
  Room.updateMany(
    { "pendingMembers.user": userId },
    { $pull: { pendingMembers: { user: userId } } },
  );

// Kiểm tra roomId hợp lệ và người gọi là thủ quỹ của phòng. Trả về false nếu đã gửi lỗi
function requireTreasurer(req, res) {
  const { roomId } = req.params;
  if (!mongoose.isValidObjectId(roomId)) {
    res.status(400).json({ message: "Mã phòng không hợp lệ" });
    return false;
  }
  const user = req.user;
  if (!user.roomJoined || !same(user.roomJoined, roomId)) {
    res.status(403).json({ message: "Bạn không thuộc phòng này" });
    return false;
  }
  if (user.roleInRoom !== "TREASURER") {
    res
      .status(403)
      .json({ message: "Chỉ thủ quỹ mới được thực hiện thao tác này" });
    return false;
  }
  return true;
}

// GET /api/rooms/me -> { room, pending }
export async function getMyRoom(req, res) {
  const user = req.user;

  if (user.roomJoined) {
    const room = await loadRoom(user.roomJoined, user._id);
    if (room && room.listMember.some((m) => same(m._id, user._id))) {
      return res.json({ room, pending: null });
    }
    // Phòng đã bị xóa hoặc dữ liệu lệch: dọn lại
    user.roomJoined = null;
    user.roleInRoom = "NONE";
    await user.save();
  }

  const waiting = await Room.findOne({ "pendingMembers.user": user._id });
  const request = waiting?.pendingMembers.find((p) => same(p.user, user._id));
  return res.json({
    room: null,
    pending: waiting
      ? { roomName: waiting.roomName, requestedAt: request.requestedAt }
      : null,
  });
}

// GET /api/rooms/dashboard -> real dashboard totals available from the room model
// Mọi người trong phòng đều xem được; thành viên thường chỉ thấy khoản sắp hạn của mình
export async function getDashboardSummary(req, res) {
  const user = req.user;
  const isTreasurer = user.roleInRoom === "TREASURER";
  if (!user.roomJoined) {
    return res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
  }

  // "Đã thu" và "sắp đến hạn" lấy từ kỳ thanh toán tháng này (trang Thanh toán).
  // billSummary chỉ đọc nên chạy song song với loadRoom
  const [room, bill] = await Promise.all([
    loadRoom(user.roomJoined, user._id),
    billSummary(user.roomJoined, user),
  ]);
  if (!room) {
    return res.status(404).json({ message: "Không tìm thấy phòng" });
  }

  const roomId = new mongoose.Types.ObjectId(String(room._id));
  const today = todayVN();
  const month = today.slice(0, 7);
  const monthStart = (m) => new Date(`${m}-01T00:00:00+07:00`);
  const shift = (m, n) => {
    const [y, mo] = m.split("-").map(Number);
    return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
  };
  const alive = { room: roomId, deletedAt: null, approval: { $ne: "REJECTED" } };
  // Thứ Hai -> Chủ nhật của tuần này
  const d = new Date(`${today}T00:00:00Z`);
  const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
  const sunday = new Date(new Date(`${monday}T00:00:00Z`).getTime() + 6 * 86_400_000).toISOString().slice(0, 10);

  // Mọi truy vấn còn lại độc lập với nhau: chạy cùng một lượt
  const [byCategory, prev, breakdown, myWeek, txs, doneDuties, spent, duties, hasItemBill, hasDuty] = await Promise.all([
    Expense.aggregate([
      { $match: { ...alive, date: { $gte: monthStart(month), $lt: monthStart(shift(month, 1)) } } },
      { $group: { _id: "$category", amount: { $sum: "$amount" } } },
      { $sort: { amount: -1 } },
    ]),
    Expense.aggregate([
      { $match: { ...alive, date: { $gte: monthStart(shift(month, -1)), $lt: monthStart(month) } } },
      { $group: { _id: null, amount: { $sum: "$amount" } } },
    ]),
    livingView(room._id),
    Duty.find({ room: room._id, assignee: user._id, date: { $gte: monday, $lte: sunday } }).select("title date status").lean(),
    Transaction.find({ room: room._id, voidedAt: null, kind: { $ne: "TRANSFER" } })
      .sort({ createdAt: -1 })
      .limit(6)
      .populate("member", "fullName")
      .populate("createdBy", "fullName")
      .lean(),
    Duty.find({ room: room._id, status: "DONE", doneAt: { $gte: new Date(Date.now() - 7 * 86_400_000) } })
      .sort({ doneAt: -1 })
      .limit(6)
      .populate("assignee", "fullName")
      .lean(),
    monthSpent(room._id),
    todayDuties(room._id),
    isTreasurer && !bill.feeTotal
      ? Bill.exists({ room: room._id, usesItems: true, "items.0": { $exists: true } })
      : null,
    isTreasurer ? Duty.exists({ room: room._id }) : null,
  ]);

  // Hoạt động gần đây: tiền vào / ra quỹ + việc trực đã làm xong, mới nhất trước
  const activity = [
    ...txs.map((t) => ({
      id: String(t._id),
      at: t.createdAt,
      type: t.type === "IN" ? "IN" : "OUT",
      who: t.type === "IN" ? t.member?.fullName || t.createdBy?.fullName || "" : t.createdBy?.fullName || "",
      text: t.description,
      amount: t.amount,
      link: t.type === "IN" ? "/thanh-toan" : "/giao-dich",
    })),
    ...doneDuties.map((x) => ({
      id: String(x._id),
      at: x.doneAt,
      type: "DUTY",
      who: x.assignee?.fullName || "",
      text: `Đã làm xong "${x.title}"`,
      link: "/viec-phong",
    })),
  ]
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, 6);

  // Phòng mới: các bước thủ quỹ cần làm để bắt đầu dùng (trang Tổng quan hiện danh sách tới khi xong hết)
  const setup = isTreasurer
    ? {
        bank: Boolean(bill.treasurerBank?.account),
        members: room.listMember.length > 1,
        rent: Boolean(bill.feeTotal) || hasItemBill != null,
        duties: hasDuty != null,
      }
    : null;
  return res.json({
    setup,
    roomName: room.roomName,
    inviteCode: room.inviteCode,
    fundBalance: room.fundBalance,
    memberCount: room.listMember.length,
    pendingMemberCount: isTreasurer ? room.pendingMembers?.length ?? 0 : 0,
    collected: bill.feeTotal
      ? { amount: bill.collected, target: bill.feeTotal, paid: bill.paidMembers, members: bill.memberCount }
      : null,
    spent: {
      ...spent,
      previous: prev[0]?.amount ?? 0,
      byCategory: byCategory.map((c) => ({ category: c._id || "Khác", amount: c.amount })),
    },
    breakdown,
    bill: {
      period: bill.period,
      closed: bill.closed,
      dueDate: bill.dueDate,
      daysLeft: bill.daysLeft,
      members: bill.members || [],
      my: bill.my || null,
      latestTopup: bill.latestTopup || null,
      treasurerBank: bill.treasurerBank || null,
    },
    dueSoon: bill.dueSoon,
    duties,
    myWeek: { monday, days: myWeek.map((x) => ({ date: x.date, title: x.title, status: x.status })) },
    activity,
  });
}

// POST /api/rooms { roomName } -> { room }
export async function createRoom(req, res) {
  const user = req.user;
  if (!(await isFree(user))) {
    return res.status(409).json({
      message:
        "Bạn đang ở trong một phòng. Hãy rời phòng trước khi tạo phòng mới",
    });
  }

  const roomName = String(req.body?.roomName ?? "").trim();
  if (!roomName || roomName.length > 100) {
    return res
      .status(400)
      .json({ message: "Tên phòng phải từ 1 đến 100 ký tự" });
  }

  await clearPending(user._id);

  const room = await Room.create({
    roomName,
    inviteCode: await makeInviteCode(),
    listMember: [user._id],
  });

  user.roomJoined = room._id;
  user.roleInRoom = "TREASURER";
  await user.save();
  await notify({
    room: room._id,
    type: "ROOM",
    message: "",
    link: "/cai-dat",
    actor: user._id,
    self: `Bạn đã tạo phòng ${roomName}. Gửi mã mời ${room.inviteCode} cho bạn cùng phòng nhé`,
  });

  return res.status(201).json({
    message: "Đã tạo phòng",
    room: await loadRoom(room._id, user._id),
  });
}

// POST /api/rooms/join { inviteCode } -> { pending }
export async function joinRoom(req, res) {
  const user = req.user;
  if (!(await isFree(user))) {
    return res.status(409).json({ message: "Bạn đang ở trong một phòng rồi" });
  }

  const code = String(req.body?.inviteCode ?? "")
    .trim()
    .toUpperCase();
  if (!code) {
    return res.status(400).json({ message: "Vui lòng nhập mã mời" });
  }

  const room = await Room.findOne({ inviteCode: code });
  if (!room) {
    return res.status(404).json({ message: "Mã mời không đúng" });
  }

  // Mỗi người chỉ chờ duyệt ở một phòng: gửi yêu cầu mới thì bỏ yêu cầu cũ
  await clearPending(user._id);
  const requestedAt = new Date();
  await Room.updateOne(
    { _id: room._id },
    { $push: { pendingMembers: { user: user._id, requestedAt } } },
  );
  await notifyTreasurer(room._id, {
    type: "ROOM",
    message: `${user.fullName} xin tham gia phòng`,
    self: `Bạn đã gửi yêu cầu tham gia phòng ${room.roomName}`,
    link: "/thanh-vien",
    actor: user._id,
  });

  return res.json({
    message: "Đã gửi yêu cầu, vui lòng chờ thủ quỹ duyệt",
    pending: { roomName: room.roomName, requestedAt },
  });
}

// DELETE /api/rooms/join -> hủy yêu cầu tham gia
export async function cancelJoin(req, res) {
  await clearPending(req.user._id);
  return res.json({ message: "Đã hủy yêu cầu" });
}

// POST /api/rooms/leave
export async function leaveRoom(req, res) {
  const user = req.user;
  if (!user.roomJoined) {
    return res.status(400).json({ message: "Bạn chưa ở trong phòng nào" });
  }

  const room = await Room.findById(user.roomJoined);
  if (room) {
    const others = room.listMember.filter((id) => !same(id, user._id));

    if (user.roleInRoom === "TREASURER" && others.length > 0) {
      return res.status(400).json({
        message:
          "Bạn đang là thủ quỹ. Hãy chuyển quyền thủ quỹ cho người khác trước khi rời phòng",
      });
    }

    // Như Splitwise: phải quyết toán xong với quỹ (không nợ, không còn tiền dư, không còn khoản chờ) mới được rời
    if (others.length > 0) {
      const settlement = await memberSettlement(room._id, user._id);
      if (!settlement.clear) {
        return res.status(409).json({
          message: `Bạn chưa quyết toán xong với quỹ: ${describeSettlement(settlement, "Bạn")}. Hãy nhờ thủ quỹ xử lý trước khi rời phòng.`,
          settlement,
        });
      }
    }

    if (others.length === 0) {
      await room.deleteOne(); // người cuối cùng rời đi thì xóa phòng
      await Duty.deleteMany({ room: room._id });
      await Adjustment.deleteMany({ room: room._id });
      await Bill.deleteMany({ room: room._id });
    } else {
      room.listMember = others;
      await room.save();
      // Bỏ các việc chưa làm từ hôm nay trở đi của người rời phòng
      await Duty.deleteMany({
        room: room._id,
        assignee: user._id,
        status: "TODO",
        date: { $gte: todayVN() },
      });
      // Người rời đi có thể là người duy nhất chưa duyệt điều chỉnh số dư
      await settlePendingAdjustments(room._id);
      await notifyRoom(room._id, {
        type: "ROOM",
        message: `${user.fullName} đã rời phòng`,
        self: `Bạn đã rời phòng ${room.roomName}`,
        link: "/thanh-vien",
        actor: user._id,
      });
    }
  }

  user.roomJoined = null;
  user.roleInRoom = "NONE";
  await user.save();
  return res.json({ message: "Đã rời phòng" });
}

// POST /api/rooms/:roomId/requests/:userId/approve -> { room }
export async function approveMember(req, res) {
  if (!requireTreasurer(req, res)) return;
  const { roomId, userId } = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    return res.status(400).json({ message: "Mã người dùng không hợp lệ" });
  }

  const room = await Room.findById(roomId);
  if (!room) return res.status(404).json({ message: "Không tìm thấy phòng" });
  if (!room.pendingMembers.some((p) => same(p.user, userId))) {
    return res.status(404).json({ message: "Không tìm thấy yêu cầu này" });
  }

  const dropRequest = () =>
    Room.updateOne(
      { _id: roomId },
      { $pull: { pendingMembers: { user: userId } } },
    );

  const target = await User.findById(userId);
  if (!target) {
    await dropRequest();
    return res.status(404).json({ message: "Tài khoản này không còn tồn tại" });
  }
  if (!(await isFree(target))) {
    await dropRequest();
    return res
      .status(409)
      .json({ message: "Người này đã ở trong một phòng khác" });
  }

  await Room.updateOne(
    { _id: roomId },
    {
      $pull: { pendingMembers: { user: userId } },
      $addToSet: { listMember: userId },
    },
  );
  await User.updateOne(
    { _id: userId },
    { roomJoined: roomId, roleInRoom: "MEMBER" },
  );
  await notify({
    users: [userId],
    room: roomId,
    type: "ROOM",
    message: `Bạn đã được duyệt vào phòng ${room.roomName}`,
    link: "/",
    actor: req.user._id,
  });
  await notifyRoom(roomId, {
    type: "ROOM",
    message: `${target.fullName} đã vào phòng`,
    self: `Bạn đã duyệt ${target.fullName} vào phòng`,
    link: "/thanh-vien",
    actor: req.user._id,
    skip: [userId], // người mới vào đã có tin riêng
  });

  return res.json({
    message: "Đã duyệt thành viên",
    room: await loadRoom(roomId, req.user._id),
  });
}

// POST /api/rooms/:roomId/requests/:userId/reject -> { room }
export async function rejectMember(req, res) {
  if (!requireTreasurer(req, res)) return;
  const { roomId, userId } = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    return res.status(400).json({ message: "Mã người dùng không hợp lệ" });
  }

  const before = await Room.findOneAndUpdate(
    { _id: roomId, "pendingMembers.user": userId },
    { $pull: { pendingMembers: { user: userId } } },
  );
  if (before) {
    const who = await User.findById(userId).select("fullName");
    await notify({
      users: [userId],
      room: roomId,
      type: "ROOM",
      message: `Yêu cầu tham gia phòng ${before.roomName} đã bị từ chối`,
      link: "/thanh-vien",
      actor: req.user._id,
      self: `Bạn đã từ chối yêu cầu tham gia của ${who?.fullName || "một người"}`,
    });
  }
  return res.json({
    message: "Đã từ chối yêu cầu",
    room: await loadRoom(roomId, req.user._id),
  });
}

// PATCH /api/rooms/:roomId/treasurer { userId } -> { room }
export async function transferTreasurer(req, res) {
  if (!requireTreasurer(req, res)) return;
  const { roomId } = req.params;
  const userId = String(req.body?.userId ?? "");

  if (!mongoose.isValidObjectId(userId) || same(userId, req.user._id)) {
    return res.status(400).json({ message: "Người nhận quyền không hợp lệ" });
  }

  const room = await Room.findById(roomId);
  if (!room || !room.listMember.some((id) => same(id, userId))) {
    return res.status(400).json({ message: "Người này không thuộc phòng" });
  }

  await User.updateOne({ _id: userId }, { roleInRoom: "TREASURER" });
  await User.updateOne({ _id: req.user._id }, { roleInRoom: "MEMBER" });
  const next = await User.findById(userId).select("fullName");
  await notify({
    users: [userId],
    room: roomId,
    type: "ROOM",
    message: `${req.user.fullName} đã chuyển quyền thủ quỹ cho bạn`,
    link: "/quy-chung",
    actor: req.user._id,
  });
  await notifyRoom(roomId, {
    type: "ROOM",
    message: `${next?.fullName || "Một thành viên"} là thủ quỹ mới của phòng`,
    self: `Bạn đã chuyển quyền thủ quỹ cho ${next?.fullName || "thành viên khác"}`,
    link: "/thanh-vien",
    actor: req.user._id,
    skip: [userId],
  });

  return res.json({
    message: "Đã chuyển quyền thủ quỹ",
    room: await loadRoom(roomId, req.user._id),
  });
}

// DELETE /api/rooms/:roomId/members/:userId -> { room }
// Thủ quỹ mời một thành viên ra khỏi phòng (dọn giống như khi người đó tự rời phòng)
export async function removeMember(req, res) {
  if (!requireTreasurer(req, res)) return;
  const { roomId, userId } = req.params;
  if (!mongoose.isValidObjectId(userId)) {
    return res.status(400).json({ message: "Mã người dùng không hợp lệ" });
  }
  if (same(userId, req.user._id)) {
    return res.status(400).json({ message: "Bạn không thể tự mời mình ra. Hãy chuyển quyền thủ quỹ rồi dùng Rời phòng" });
  }

  // Chưa quyết toán xong thì chặn; thủ quỹ vẫn có thể mời ra nếu ghi lý do (xóa nợ / bỏ qua),
  // việc này được báo cả phòng kèm số tiền để minh bạch. Khoản báo đóng đang chờ thì phải xử lý trước.
  const settlement = await memberSettlement(roomId, userId);
  const force = req.body?.force === true || req.query?.force === "1";
  const reason = String(req.body?.reason ?? req.query?.reason ?? "").trim().slice(0, 200);
  const settlementNote = settlement.clear ? "" : describeSettlement(settlement, "Người này");
  if (!settlement.clear) {
    if (settlement.pending.count) {
      return res.status(409).json({
        message: `Còn ${settlement.pending.count} lần báo đóng của người này đang chờ xác nhận. Hãy xác nhận hoặc từ chối trước.`,
        settlement,
      });
    }
    if (!force || !reason) {
      return res.status(409).json({
        message: `Chưa quyết toán xong: ${settlementNote}. Hãy xử lý trước, hoặc ghi lý do để vẫn mời ra.`,
        settlement,
        needsReason: true,
      });
    }
  }

  const room = await Room.findOneAndUpdate(
    { _id: roomId, listMember: userId },
    { $pull: { listMember: userId } },
    { returnDocument: "after" },
  );
  if (!room) return res.status(404).json({ message: "Người này không còn trong phòng" });

  const target = await User.findOneAndUpdate(
    { _id: userId },
    { roomJoined: null, roleInRoom: "NONE" },
    { returnDocument: "after" },
  );
  // Bỏ các việc chưa làm từ hôm nay của người đó; yêu cầu điều chỉnh có thể đủ người duyệt
  await Duty.deleteMany({ room: room._id, assignee: userId, status: "TODO", date: { $gte: todayVN() } });
  await settlePendingAdjustments(room._id);

  await notify({
    users: [userId],
    room: room._id,
    type: "ROOM",
    message: `Bạn đã được mời ra khỏi phòng ${room.roomName}`,
    actor: req.user._id,
  });
  const writeOff = settlementNote ? ` khi chưa quyết toán xong (${settlementNote}). Lý do: ${reason}` : "";
  await notifyRoom(room._id, {
    type: settlementNote ? "FUND" : "ROOM",
    message: `${target?.fullName || "Một thành viên"} không còn ở trong phòng${writeOff}`,
    self: `Bạn đã mời ${target?.fullName || "một thành viên"} ra khỏi phòng${writeOff}`,
    link: "/thanh-vien",
    actor: req.user._id,
  });

  return res.json({ message: "Đã mời thành viên ra khỏi phòng", room: await loadRoom(roomId, req.user._id) });
}

// PATCH /api/rooms/:roomId { roomName } -> { room }
export async function renameRoom(req, res) {
  if (!requireTreasurer(req, res)) return;
  const roomName = String(req.body?.roomName ?? "").trim().replace(/\s+/g, " ");
  if (!roomName || roomName.length > 100) {
    return res.status(400).json({ message: "Tên phòng phải từ 1 đến 100 ký tự" });
  }
  const room = await Room.findByIdAndUpdate(req.params.roomId, { roomName }, { returnDocument: "after" });
  if (!room) return res.status(404).json({ message: "Không tìm thấy phòng" });

  await notifyRoom(room._id, {
    type: "ROOM",
    message: `Thủ quỹ đã đổi tên phòng thành "${roomName}"`,
    self: `Bạn đã đổi tên phòng thành "${roomName}"`,
    link: "/cai-dat",
    actor: req.user._id,
  });
  return res.json({ room: await loadRoom(room._id, req.user._id) });
}

// POST /api/rooms/:roomId/invite-code -> { room }
// Đổi mã mời mới: mã cũ (lỡ chia sẻ ra ngoài) không dùng được nữa
export async function regenerateInviteCode(req, res) {
  if (!requireTreasurer(req, res)) return;
  const inviteCode = await makeInviteCode();
  const room = await Room.findByIdAndUpdate(req.params.roomId, { inviteCode }, { returnDocument: "after" });
  if (!room) return res.status(404).json({ message: "Không tìm thấy phòng" });

  await notify({
    room: room._id,
    type: "ROOM",
    message: "",
    link: "/cai-dat",
    actor: req.user._id,
    self: `Bạn đã đổi mã mời phòng thành ${inviteCode}. Mã cũ không dùng được nữa`,
  });
  return res.json({ room: await loadRoom(room._id, req.user._id) });
}
