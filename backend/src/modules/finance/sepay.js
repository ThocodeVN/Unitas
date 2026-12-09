import crypto from "node:crypto";
import mongoose from "mongoose";
import Room from "../room/roomModel.js";
import Bill from "./billModel.js";
import BankTransaction from "./bankTransactionModel.js";
import Transaction from "./transactionModel.js";
import { getOrCreateBill, MAX_PAYMENT } from "./billController.js";
import { findPayers } from "./payCode.js";
import { notify, notifyRoom, notifyTreasurer, vnd } from "../notification/notify.js";

// SePay: tiền vào tài khoản quỹ -> app tự xác nhận lần đóng của thành viên.
// Mỗi phòng có địa chỉ webhook và khóa riêng; database chỉ giữ mã băm của khóa.
// Số dư ngân hàng SePay gửi kèm (accumulated) không được đọc và không lưu.

const TZ = "Asia/Ho_Chi_Minh";
const same = (a, b) => String(a) === String(b);
const dayVN = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(date);
const label = (p) => `tháng ${Number(p.slice(5))}/${p.slice(0, 4)}`;
const digest = (value) => crypto.createHash("sha256").update(value).digest();
const hashKey = (key) => digest(key).toString("hex");

const loadRoom = (id) => Room.findById(id).select("+sepay listMember").populate("listMember", "fullName roleInRoom bank");
const treasurerOf = (room) => room.listMember.find((m) => m?.roleInRoom === "TREASURER");
// Đổi thủ quỹ thì kết nối của người cũ hết hiệu lực (tài khoản nhận tiền đã khác)
export const sepayActive = (room, treasurer) =>
  Boolean(room?.sepay?.keyHash && treasurer && same(room.sepay.by, treasurer._id) && treasurer.bank?.account);

// ---------- Nhận một giao dịch ----------
// data: { account, subAccount, amount, content, date ("YYYY-MM-DD HH:mm:ss" giờ VN), ref }
async function ingest(room, data) {
  const treasurer = treasurerOf(room);
  const clean = (v) => String(v ?? "").replace(/\s/g, "").toUpperCase();
  const mine = clean(treasurer?.bank?.account);
  const issue = async (text) => {
    await Room.updateOne({ _id: room._id }, { $set: { "sepay.lastIssue": text } });
    return null;
  };
  if (!sepayActive(room, treasurer)) return issue("Thủ quỹ chưa kết nối lại hoặc chưa có tài khoản nhận tiền.");
  if (![data.account, data.subAccount].some((a) => clean(a) === mine)) {
    return issue(`SePay báo giao dịch của số tài khoản khác với tài khoản nhận tiền trong app (…${mine.slice(-4)}).`);
  }
  const amount = Number(data.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_PAYMENT) return issue("Số tiền SePay gửi không hợp lệ hoặc quá lớn.");
  const at = new Date(`${String(data.date ?? "").trim().replace(" ", "T")}+07:00`);
  if (Number.isNaN(at.getTime())) return issue("SePay gửi ngày giao dịch không đọc được.");
  // Giao dịch trước ngày kết nối: đã xử lý thủ công rồi
  if (dayVN(at) < dayVN(room.sepay.connectedAt)) return null;

  const content = String(data.content ?? "").slice(0, 300);
  // Webhook và API lịch sử dùng id khác nhau, nên nhận diện bằng chính nội dung giao dịch
  const print = [room._id, clean(data.account), data.date, amount, data.ref || content].join("|");
  const _id = new mongoose.Types.ObjectId(digest(print).subarray(0, 12).toString("hex"));
  await BankTransaction.updateOne({ _id }, { $setOnInsert: { room: room._id, amount, content, at } }, { upsert: true }).catch((err) => {
    if (err?.code !== 11000) throw err; // hai lần gửi cùng lúc
  });
  await Room.updateOne({ _id: room._id }, { $set: { "sepay.lastIssue": "" } });
  return handle(await BankTransaction.findById(_id), room);
}

async function handle(tx, room) {
  if (tx.status === "APPLYING") return apply(tx);
  if (tx.status !== "NEW") return tx;
  const ids = room.listMember.filter(Boolean).map((m) => m._id);
  const payers = findPayers(tx.content, room._id, ids);
  if (payers.length !== 1) return park(tx, "NO_CODE");
  return match(tx, payers[0], false);
}

// Nội dung chuyển khoản có "TIEN NHA" / "SINH HOAT" (app tự thêm khi người đóng chọn một khoản):
// ghi lần đóng cho đúng khoản đó. Không có thì đóng chung.
export function purposeOf(content) {
  const text = String(content ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (text.includes("TIENNHA")) return { purpose: "RENT" };
  if (text.includes("SINHHOAT")) return { purpose: "LIVING" };
  return {};
}

async function park(tx, reason, user = null) {
  const parked = await BankTransaction.findOneAndUpdate(
    { _id: tx._id, status: { $in: ["NEW", "APPLYING"] } },
    { $set: { status: "UNMATCHED", reason, user, bill: null, payment: null } },
    { returnDocument: "after" },
  );
  if (!parked) return tx;
  await notifyTreasurer(tx.room, {
    type: "FUND",
    message:
      reason === "DUPLICATE"
        ? `Tài khoản quỹ nhận ${vnd(tx.amount)}, có thể bạn đã ghi nhận rồi. Vào kiểm tra`
        : `Tài khoản quỹ nhận ${vnd(tx.amount)} nhưng chưa rõ của ai. Vào chọn người đóng`,
    link: "/thanh-toan?mo=chua-ro",
  });
  return parked;
}

// Chọn lần đóng sẽ ghi (lần đã báo cùng số tiền, hoặc tạo mới) rồi ghi vào quỹ.
// force: thủ quỹ đã tự chọn, không hỏi lại chuyện trùng
async function match(tx, userId, force) {
  const bills = await Bill.find({ room: tx.room }).sort({ period: -1 }).limit(6).select("payments period");
  const all = bills.flatMap((b) => b.payments.filter((p) => same(p.user, userId) && p.amount === tx.amount).map((p) => ({ bill: b, p })));
  const waiting = all.filter((x) => x.p.status === "PENDING").sort((a, b) => a.p.createdAt - b.p.createdAt)[0];
  if (!waiting && !force) {
    // Thủ quỹ vừa xác nhận tay đúng số tiền này: không tự cộng lần nữa, để thủ quỹ quyết định
    const since = tx.at.getTime() - 3_600_000;
    const manual = all.some((x) => x.p.status === "CONFIRMED" && !x.p.bankTx && (x.p.resolvedAt || x.p.createdAt).getTime() >= since);
    if (manual) return park(tx, "DUPLICATE", userId);
  }
  const bill = waiting ? waiting.bill : await getOrCreateBill(tx.room, dayVN(tx.at).slice(0, 7));
  const claimed = await BankTransaction.findOneAndUpdate(
    { _id: tx._id, status: { $in: ["NEW", "UNMATCHED"] } },
    { $set: { status: "APPLYING", user: userId, bill: bill._id, payment: waiting ? waiting.p._id : tx._id, created: !waiting } },
    { returnDocument: "after" },
  );
  return claimed ? apply(claimed) : null;
}

// Mọi bước đều làm lại được mà không cộng quỹ hai lần (máy chủ tắt giữa chừng thì lần sau làm tiếp)
async function apply(tx) {
  if (tx.created) {
    await Bill.updateOne(
      { _id: tx.bill, "payments._id": { $ne: tx.payment } },
      { $push: { payments: { _id: tx.payment, user: tx.user, amount: tx.amount, ...purposeOf(tx.content), source: "ACCOUNT", status: "CONFIRMED", note: "Tự xác nhận qua SePay", resolvedAt: new Date(), bankTx: tx._id, transaction: tx._id } } },
    );
  } else {
    await Bill.updateOne(
      { _id: tx.bill, payments: { $elemMatch: { _id: tx.payment, status: "PENDING" } } },
      { $set: { "payments.$.status": "CONFIRMED", "payments.$.resolvedAt": new Date(), "payments.$.bankTx": tx._id, "payments.$.transaction": tx._id } },
    );
  }
  const bill = await Bill.findById(tx.bill);
  const payment = bill?.payments.id(tx.payment);
  // Thủ quỹ vừa xác nhận / từ chối tay đúng lúc đó
  if (!payment || !same(payment.bankTx, tx._id)) return park(tx, "DUPLICATE", tx.user);

  await Transaction.updateOne(
    { _id: tx._id },
    { $setOnInsert: { room: tx.room, type: "IN", amount: tx.amount, source: "ACCOUNT", description: `Đóng tiền ${label(bill.period)}`, member: tx.user, createdBy: tx.user } },
    { upsert: true },
  ).catch((err) => {
    if (err?.code !== 11000) throw err;
  });
  await Room.updateOne(
    { _id: tx.room, transactionHistory: { $ne: tx._id } },
    { $inc: { fundBalance: tx.amount }, $push: { transactionHistory: tx._id } },
  );
  const done = await BankTransaction.findOneAndUpdate(
    { _id: tx._id, status: "APPLYING" },
    { $set: { status: "MATCHED", reason: "" } },
    { returnDocument: "after" },
  );
  if (!done) return tx; // lượt khác vừa làm xong và đã báo
  await notify({
    users: [tx.user],
    room: tx.room,
    type: "FUND",
    message: `Quỹ đã nhận ${vnd(tx.amount)} bạn đóng tiền ${label(bill.period)}`,
    link: "/thanh-toan",
  });
  const room = await loadRoom(tx.room);
  const name = room?.listMember.find((m) => same(m?._id, tx.user))?.fullName || "một thành viên";
  await notifyRoom(tx.room, {
    type: "FUND",
    quiet: true,
    message: `Quỹ nhận ${vnd(tx.amount)} tiền ${label(bill.period)} từ ${name} (tự xác nhận qua SePay)`,
    link: "/thanh-toan",
    skip: [tx.user],
  });
  return done;
}

// ---------- POST /api/sepay/webhook/:roomId (SePay gọi, không đăng nhập) ----------
export async function webhook(req, res) {
  const key = /^Apikey\s+(.+)$/i.exec(req.headers.authorization || "")?.[1]?.trim();
  const room = key && mongoose.isValidObjectId(req.params.roomId) ? await loadRoom(req.params.roomId) : null;
  const saved = room?.sepay?.keyHash;
  if (!saved || !crypto.timingSafeEqual(Buffer.from(saved, "hex"), digest(key))) {
    return res.status(401).json({ success: false });
  }
  await Room.updateOne({ _id: room._id }, { $set: { "sepay.lastEventAt": new Date() } });
  const b = req.body || {};
  if (b.transferType === "in") {
    await ingest(room, { account: b.accountNumber, subAccount: b.subAccount, amount: b.transferAmount, content: b.content, date: b.transactionDate, ref: b.referenceCode });
  } else if (!b.transferType) {
    await Room.updateOne({ _id: room._id }, { $set: { "sepay.lastIssue": "SePay gửi sai kiểu dữ liệu. Trong webhook hãy chọn application/json." } });
  }
  return res.json({ success: true });
}

// ---------- Quét lại lịch sử: bù các lần SePay gọi lúc máy chủ ngủ ----------
// Cần SEPAY_API_TOKEN và SEPAY_ROOM_ID (phần cuối của địa chỉ webhook) trong biến môi trường.
const canSync = (roomId) => Boolean(process.env.SEPAY_API_TOKEN && same(process.env.SEPAY_ROOM_ID, roomId));

export async function syncSepay() {
  // Việc dở dang từ lần máy chủ tắt giữa chừng
  const stuck = await BankTransaction.find({ status: { $in: ["NEW", "APPLYING"] }, updatedAt: { $lt: new Date(Date.now() - 60_000) } }).limit(50);
  for (const tx of stuck) {
    const room = await loadRoom(tx.room);
    if (room) await handle(tx, room);
  }

  const { SEPAY_API_TOKEN: token, SEPAY_ROOM_ID: roomId } = process.env;
  if (!token || !mongoose.isValidObjectId(roomId)) return 0;
  const room = await loadRoom(roomId);
  if (!room || !sepayActive(room, treasurerOf(room))) return 0;
  let count = 0;
  for (let page = 1; page <= 5; page++) {
    const q = new URLSearchParams({
      transfer_type: "in",
      transaction_date_from: `${dayVN(new Date(Date.now() - 3 * 86_400_000))} 00:00:00`,
      transaction_date_sort: "asc",
      per_page: "100",
      page: String(page),
    });
    const r = await fetch(`https://userapi.sepay.vn/v2/transactions?${q}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`SePay trả lỗi ${r.status}`);
    const body = await r.json();
    for (const t of body.data || []) {
      if (Number(t.webhook_success) === 1) continue; // webhook đã tới app rồi
      await ingest(room, { account: t.account_number, subAccount: t.va, amount: t.amount_in, content: t.transaction_content, date: t.transaction_date, ref: t.reference_number });
      count++;
    }
    if (!body.meta?.pagination?.has_more) break;
  }
  return count;
}

// ======================================================================
//  API cho thủ quỹ
// ======================================================================
async function treasurerRoom(req, res) {
  if (!req.user.roomJoined || req.user.roleInRoom !== "TREASURER") {
    res.status(403).json({ message: "Chỉ thủ quỹ mới dùng được mục này" });
    return null;
  }
  const room = await loadRoom(req.user.roomJoined);
  if (!room) res.status(404).json({ message: "Không tìm thấy phòng" });
  return room;
}

async function status(room) {
  const list = await BankTransaction.find({ room: room._id, status: "UNMATCHED" }).sort({ at: -1 }).limit(50);
  const base = (process.env.RENDER_EXTERNAL_URL ? `${process.env.RENDER_EXTERNAL_URL}/api` : process.env.PUBLIC_API_URL || "").replace(/\/$/, "");
  return {
    connected: sepayActive(room, treasurerOf(room)),
    hasBank: Boolean(treasurerOf(room)?.bank?.account),
    lastEventAt: room.sepay?.lastEventAt || null,
    lastIssue: room.sepay?.lastIssue || "",
    webhookUrl: `${base}/sepay/webhook/${room._id}`,
    canSync: canSync(room._id),
    members: room.listMember.filter(Boolean).map((m) => ({ _id: m._id, fullName: m.fullName })),
    unmatched: list.map((t) => ({ _id: t._id, amount: t.amount, content: t.content, at: t.at, reason: t.reason, user: t.user })),
  };
}
const fresh = async (room) => status(await loadRoom(room._id));

// GET /api/finance/sepay
export async function getSepay(req, res) {
  const room = await treasurerRoom(req, res);
  if (room) res.json(await status(room));
}

// PUT /api/finance/sepay { key }: bật tự xác nhận (hoặc đổi khóa)
export async function connectSepay(req, res) {
  const room = await treasurerRoom(req, res);
  if (!room) return;
  const key = String(req.body?.key ?? "").trim();
  if (!/^[\x21-\x7e]{16,200}$/.test(key)) return res.status(400).json({ message: "Khóa phải có từ 16 ký tự, không dấu và không có khoảng trắng" });
  if (!treasurerOf(room)?.bank?.account) return res.status(400).json({ message: "Hãy thêm tài khoản nhận tiền trước" });
  const keep = sepayActive(room, req.user);
  await Room.updateOne(
    { _id: room._id },
    { $set: { sepay: { keyHash: hashKey(key), by: req.user._id, connectedAt: keep ? room.sepay.connectedAt : new Date(), lastEventAt: null, lastIssue: "" } } },
  );
  if (!keep) {
    await notifyRoom(room._id, {
      type: "FUND",
      message: "Phòng đã bật tự xác nhận đóng tiền: quét mã QR trong app rồi chuyển khoản là xong",
      self: "Bạn đã bật tự xác nhận đóng tiền qua SePay",
      link: "/thanh-toan",
      actor: req.user._id,
    });
  }
  return res.json(await fresh(room));
}

// DELETE /api/finance/sepay
export async function disconnectSepay(req, res) {
  const room = await treasurerRoom(req, res);
  if (!room) return;
  await Room.updateOne({ _id: room._id }, { $unset: { sepay: 1 } });
  await notifyRoom(room._id, {
    type: "FUND",
    message: "Phòng đã tắt tự xác nhận đóng tiền. Chuyển xong nhớ bấm “Tôi đã chuyển”",
    self: "Bạn đã tắt tự xác nhận đóng tiền qua SePay",
    link: "/thanh-toan",
    actor: req.user._id,
  });
  return res.json(await fresh(room));
}

// POST /api/finance/sepay/sync
export async function syncNow(req, res) {
  const room = await treasurerRoom(req, res);
  if (!room) return;
  if (!canSync(room._id)) return res.status(400).json({ message: "Chưa cài khóa đọc lịch sử SePay trên máy chủ" });
  try {
    await syncSepay();
  } catch (err) {
    console.error("Lỗi quét SePay:", err.message);
    return res.status(502).json({ message: "Không đọc được lịch sử SePay. Thử lại sau." });
  }
  return res.json(await fresh(room));
}

// POST /api/finance/sepay/tx/:id { userId } (của người này) hoặc {} (không phải tiền quỹ)
export async function resolveTx(req, res) {
  const room = await treasurerRoom(req, res);
  if (!room) return;
  const { userId } = req.body || {};
  const tx = mongoose.isValidObjectId(req.params.id) ? await BankTransaction.findOne({ _id: req.params.id, room: room._id, status: "UNMATCHED" }) : null;
  if (!tx) return res.status(409).json({ message: "Khoản này đã được xử lý" });
  if (!userId) {
    // Giao dịch riêng của thủ quỹ: xóa luôn nội dung
    await BankTransaction.updateOne({ _id: tx._id, status: "UNMATCHED" }, { $set: { status: "DISMISSED", content: "", user: null } });
  } else {
    const member = room.listMember.find((m) => same(m?._id, userId));
    if (!member) return res.status(400).json({ message: "Người này không có trong phòng" });
    await match(tx, member._id, true);
  }
  return res.json(await fresh(room));
}
