import mongoose from "mongoose";
import Room from "../room/roomModel.js";
import Bill from "./billModel.js";
import Transaction from "./transactionModel.js";
import Expense from "./expenseModel.js";
import BankTransaction from "./bankTransactionModel.js";
import { payCode } from "./payCode.js";
import { sepayActive } from "./sepay.js";
import { creditPeriod, isApproved, openPockets, pocketCreditQuery } from "./pocket.js";
import { changeFund, parseSource } from "./fundBalance.js";
import { notify, notifyRoom, notifyTreasurer, vnd } from "../notification/notify.js";
import { publicBank } from "../../utils/banks.js";
import { aiEnabled, aiReadRentBill } from "./aiParser.js";
import { readReceiptText } from "./receiptOcr.js";
import { isStoredUrl, storeReceipt } from "./receiptStorage.js";

// Kỳ thanh toán: "đóng vào quỹ trước, chi từ quỹ sau" (xem billModel.js).
// Khoản chi tiêu KHÔNG sinh ra khoản phải đóng. Thủ quỹ đặt các khoản cần đóng.

// ======================================================================
//  Tiện ích ngày tháng (giờ Việt Nam)
// ======================================================================
const TZ = "Asia/Ho_Chi_Minh";
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REMINDER_DAYS = [7, 5, 3, 1, 0];
const MAX_ITEMS = 20;
export const MAX_PAYMENT = 100_000_000;

export const todayVN = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
const currentPeriod = () => todayVN().slice(0, 7);
const shiftPeriod = (p, n) => {
  const [y, m] = p.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
const daysInPeriod = (p) => {
  const [y, m] = p.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};
const daysBetween = (a, b) =>
  Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86_400_000);
const periodLabel = (p) => `tháng ${Number(p.slice(5))}/${p.slice(0, 4)}`;
// Date -> "YYYY-MM" theo giờ Việt Nam
// Date -> "YYYY-MM-DD" theo giờ Việt Nam
const dayVN = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(date));
const periodOfDate = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(date)).slice(0, 7);
const dateLabel = (d) => d.split("-").reverse().join("/");
const same = (a, b) => String(a) === String(b);
const sum = (list, pick = (x) => x) => list.reduce((s, x) => s + pick(x), 0);

function isValidDate(s) {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// ======================================================================
//  Chia tiền: tổng mỗi người luôn cộng lại đúng bằng tổng (không lệch 1 đồng)
// ======================================================================
// Chia total theo tỷ lệ weights, phần lẻ cộng dần cho từng người
export function buildShares(total, weights) {
  if (!weights.length) return [];
  const weightTotal = weights.reduce((s, v) => s + v, 0);
  const safe = weightTotal > 0 ? weights : weights.map(() => 1);
  const safeTotal = safe.reduce((s, v) => s + v, 0);
  const shares = safe.map((v) => Math.floor((total * v) / safeTotal));
  let remainder = total - shares.reduce((s, v) => s + v, 0);
  for (let i = 0; remainder > 0; i = (i + 1) % shares.length) {
    shares[i] += 1;
    remainder -= 1;
  }
  return shares;
}

// Chia từng khoản cho các thành viên sao cho tổng mỗi người đúng bằng memberTotals
function allocateFees(fees, memberTotals) {
  const allocations = {};
  let remainingAmounts = [...memberTotals];
  let remainingTotal = memberTotals.reduce((s, v) => s + v, 0);
  fees.forEach((fee, feeIndex) => {
    if (feeIndex === fees.length - 1) {
      allocations[fee.id] = remainingAmounts;
      return;
    }
    const exact = remainingAmounts.map((a) => (remainingTotal ? (fee.amount * a) / remainingTotal : 0));
    const amounts = exact.map(Math.floor);
    let remainder = fee.amount - amounts.reduce((s, v) => s + v, 0);
    const order = exact
      .map((a, index) => ({ index, fraction: a - amounts[index] }))
      .sort((x, y) => y.fraction - x.fraction)
      .map(({ index }) => index);
    for (let guard = 0, c = 0; remainder > 0 && guard < order.length * 4; c = (c + 1) % order.length, guard++) {
      const i = order[c];
      if (amounts[i] < remainingAmounts[i]) {
        amounts[i] += 1;
        remainder -= 1;
      }
    }
    allocations[fee.id] = amounts;
    remainingAmounts = remainingAmounts.map((a, i) => a - amounts[i]);
    remainingTotal -= fee.amount;
  });
  return allocations;
}

// Phần phải đóng của từng người trong một kỳ.
// memberIds: danh sách id (chuỗi) -> { [userId]: { due, perFee: { [itemId]: số tiền } } }
export function computeDues(bill, memberIds) {
  const items = bill.items || [];
  const shared = items.filter((i) => !i.perPerson);
  const sharedTotal = sum(shared, (i) => i.amount);
  const weights =
    bill.splitMode === "manual"
      ? memberIds.map((id) => bill.shares.find((s) => same(s.user, id))?.amount ?? 0)
      : memberIds.map(() => 1);
  const totals = buildShares(sharedTotal, weights);
  const alloc = allocateFees(shared.map((i) => ({ id: String(i._id), amount: i.amount })), totals);

  // Dùng quỹ dư trừ tiền nhà: chia số trừ theo đúng cách chia khoản chung, không quá phần chung
  const credit = Math.min(Math.max(0, bill.fundCredit?.amount || 0), sharedTotal);
  const creditShares = credit ? buildShares(credit, totals.some((t) => t > 0) ? totals : weights) : [];

  const result = {};
  memberIds.forEach((id, index) => {
    const perFee = {};
    for (const item of items) {
      perFee[String(item._id)] = item.perPerson ? item.amount : alloc[String(item._id)]?.[index] ?? 0;
    }
    const creditShare = creditShares[index] || 0;
    result[id] = { perFee, creditShare, due: sum(Object.values(perFee)) - creditShare };
  });
  return result;
}

// Thành viên có nghĩa vụ trong kỳ: đã chốt thì theo danh sách lúc chốt, chưa chốt thì người đang ở phòng
const obligatedIds = (bill, currentIds) =>
  bill.closedAt && bill.snapshot?.members?.length ? bill.snapshot.members.map((m) => String(m.user)) : currentIds;

// Khoản tiền nhà (thủ quỹ đặt, phải chốt) và các đợt góp quỹ sinh hoạt (có hiệu lực ngay)
const rentItems = (bill) => (bill.items || []).filter((i) => !i.topup);
const topupItems = (bill) => (bill.items || []).filter((i) => i.topup);
const rentPart = (bill) => ({ items: rentItems(bill), splitMode: bill.splitMode, shares: bill.shares || [], fundCredit: bill.fundCredit });
const inTopup = (item, id) => (item.members || []).some((m) => same(m, id));

// Nghĩa vụ đã phát sinh của kỳ -> { [userId]: số tiền }:
//   tiền nhà: chỉ khi đã chốt, chia cho những người có trong danh sách lúc chốt
//   đợt góp: ngay khi thủ quỹ gọi, mỗi người có trong đợt đóng đúng số tiền của đợt
function obligations(bill) {
  const out = {};
  const add = (id, v) => {
    out[String(id)] = (out[String(id)] || 0) + v;
  };
  if (bill.closedAt && bill.snapshot?.members?.length) {
    const ids = bill.snapshot.members.map((m) => String(m.user));
    const dues = computeDues(rentPart(bill), ids);
    for (const id of ids) add(id, dues[id].due);
  }
  for (const t of topupItems(bill)) for (const m of t.members || []) add(m, t.amount);
  return out;
}

// Tiền dư (+) / nợ (−) của từng người chuyển tới kỳ `period`, cộng dồn từ mọi kỳ trước:
//   + số tiền thủ quỹ đã xác nhận nhận được
//   − phần phải đóng của các kỳ ĐÃ CHỐT
// Kỳ cũ (tính phí theo khoản chi, không có usesItems) không tính vào.
export async function carryBefore(roomId, period) {
  const prev = await Bill.find({ room: roomId, period: { $lt: period }, usesItems: true });
  const balance = {};
  const add = (id, v) => {
    balance[String(id)] = (balance[String(id)] || 0) + v;
  };
  // Tiền dư quỹ đã trả lại cho thành viên thì không còn là "đóng dư" nữa
  const refunds = await Transaction.find({ room: roomId, kind: "REFUND", voidedAt: null }).select("member amount createdAt").lean();
  for (const t of refunds) if (periodOfDate(t.createdAt) < period) add(t.member, -t.amount);
  // Khoản trả trước đã duyệt mà quỹ chưa trả lại: quỹ nợ người đó, trừ vào các kỳ SAU kỳ được duyệt
  const pockets = await Expense.find(pocketCreditQuery(roomId)).select("createdBy amount approvedAt createdAt").lean();
  for (const e of pockets) if (creditPeriod(e) < period) add(e.createdBy, e.amount);
  for (const b of prev) {
    for (const p of b.payments) if (p.status === "CONFIRMED") add(p.user, p.amount);
    for (const [id, due] of Object.entries(obligations(b))) add(id, -due);
  }
  return balance;
}

// ======================================================================
//  Tạo kỳ (tự tạo khi xem lần đầu) và dựng số liệu
// ======================================================================
export async function getOrCreateBill(roomId, period) {
  const existing = await Bill.findOne({ room: roomId, period });
  if (existing) return existing;
  const draft = await draftBill(roomId, period);
  try {
    return await Bill.create(draft.toObject());
  } catch (err) {
    if (err?.code === 11000) return Bill.findOne({ room: roomId, period }); // hai người mở cùng lúc
    throw err;
  }
}

// Kỳ chưa có trong dữ liệu: dựng sẵn (CHƯA lưu). Xem trước tháng xa không tạo kỳ rỗng,
// và các tháng ở giữa chưa có thì vẫn chép "lặp lại hàng tháng" qua từng tháng (tối đa 24 tháng).
async function draftBill(roomId, period, depth = 0) {
  // "Lặp lại hàng tháng": chép lịch, cách chia và các khoản đóng từ kỳ trước (chưa chốt)
  const prevPeriod = shiftPeriod(period, -1);
  let prev = await Bill.findOne({ room: roomId, period: prevPeriod });
  if (!prev && prevPeriod >= currentPeriod() && depth < 24) prev = await draftBill(roomId, prevPeriod, depth + 1);
  const defaults = {
    dueDate: `${period}-10`,
    reminders: [7, 3, 1, 0],
    repeatMonthly: true,
    splitMode: "equal",
    shares: [],
    items: [],
    usesItems: true,
  };
  if (prev?.repeatMonthly) {
    const day = Math.min(Number(prev.dueDate.slice(8)), daysInPeriod(period));
    Object.assign(defaults, {
      dueDate: `${period}-${String(day).padStart(2, "0")}`,
      reminders: prev.reminders,
      splitMode: prev.splitMode,
      shares: prev.shares,
      // Khoản cố định chép nguyên số tiền; khoản thay đổi (điện, nước) giữ tên, để trống số tiền chờ nhập.
      // Đợt góp sinh hoạt không chép: tháng sau quỹ còn dư thì dùng tiếp, hết mới gọi góp.
      items: rentItems(prev).map((i) => ({ name: i.name, amount: i.variable ? 0 : i.amount, perPerson: i.perPerson, variable: Boolean(i.variable) })),
    });
  }
  return new Bill({ room: roomId, period, ...defaults });
}

// Trạng thái từng dòng (nợ cũ + từng khoản) theo thứ tự: tiền đã xác nhận trả trước, rồi tiền đang chờ
// Chia tiền một người đã đóng vào 3 phần { carry: nợ tháng trước, topup: góp sinh hoạt, rent: tiền nhà }.
// Lần đóng có chọn khoản (purpose) vào đúng khoản đó trước, phần thừa mới chia như đóng chung.
// Tiền đóng chung (và tiền dư tháng trước `start`) trừ theo thứ tự nợ cũ -> góp sinh hoạt -> tiền nhà.
// caps: số tối đa mỗi phần nhận được. Trả về số đã vào từng phần và phần thừa (extra).
export function allocatePaid(payments, caps, start = 0) {
  const fill = { carry: 0, topup: 0, rent: 0 };
  let free = start;
  for (const p of payments) {
    const key = p.purpose === "RENT" ? "rent" : p.purpose === "LIVING" ? "topup" : null;
    if (!key) {
      free += p.amount;
      continue;
    }
    const take = Math.max(0, Math.min(p.amount, (caps[key] || 0) - fill[key]));
    fill[key] += take;
    free += p.amount - take;
  }
  for (const key of ["carry", "topup", "rent"]) {
    const take = Math.max(0, Math.min(free, (caps[key] || 0) - fill[key]));
    fill[key] += take;
    free -= take;
  }
  return { ...fill, extra: free };
}

function lineStatuses(lines, confirmed, pending) {
  let conf = confirmed;
  let pend = pending;
  const out = {};
  for (const line of lines) {
    const a = Math.min(conf, line.amount);
    conf -= a;
    const b = Math.min(pend, line.amount - a);
    pend -= b;
    out[line.id] =
      line.amount === 0
        ? "na"
        : a >= line.amount
          ? "paid"
          : a + b >= line.amount
            ? "pending"
            : a + b > 0
              ? "partial"
              : "due";
  }
  return out;
}

// Kỳ đã trả chủ nhà chưa: chỉ tính khi khoản chi tương ứng còn (xóa khoản chi = chưa trả)
async function landlordView(bill) {
  const l = bill.landlord;
  if (!l?.expense) return null;
  const e = await Expense.findOne({ _id: l.expense, deletedAt: null }).select("amount source hasReceipt date reimbursedAt").lean();
  if (!e) return null;
  return {
    expenseId: String(e._id),
    amount: e.amount,
    source: e.source,
    paidAt: e.date || l.paidAt,
    byName: l.byName || "Thủ quỹ",
    hasProof: Boolean(e.hasReceipt),
    // Thủ quỹ ứng tiền túi mà quỹ chưa trả lại: quỹ vẫn đang giữ khoản tiền nhà đó cho thủ quỹ
    owedToTreasurer: e.source === "MEMBER" && !e.reimbursedAt,
  };
}

// Tiền nhà đang giữ (đã thu nhưng chưa trả chủ nhà) của kỳ này và kỳ trước
async function rentHeld(roomId) {
  const cur = currentPeriod();
  const bills = await Bill.find({ room: roomId, usesItems: true, period: { $in: [shiftPeriod(cur, -1), cur] } });
  let held = 0;
  for (const b of bills) {
    // Đã trả chủ nhà (kể cả thủ quỹ ứng tiền túi: khoản đó tính vào "quỹ giữ hộ thành viên")
    if (await landlordView(b)) continue;
    // Phần quỹ dư đã dùng để trừ tiền nhà: giữ lại để đủ trả chủ nhà (kể cả kỳ chưa chốt)
    held += b.fundCredit?.amount || 0;
    if (!b.closedAt) continue;
    const ids = b.snapshot?.members?.map((m) => String(m.user)) || [];
    const dues = computeDues(rentPart(b), ids);
    // Tiền mỗi người đóng trừ vào các đợt góp sinh hoạt trước (thường đóng giữa tháng), phần còn lại mới là tiền nhà
    // (lần đóng có chọn "tiền nhà" thì vào tiền nhà trước, xem allocatePaid)
    for (const id of ids) {
      const paid = b.payments.filter((p) => p.status === "CONFIRMED" && same(p.user, id));
      const topupDue = sum(topupItems(b).filter((t) => inTopup(t, id)), (t) => t.amount);
      held += allocatePaid(paid, { topup: topupDue, rent: dues[id].due }).rent;
    }
  }
  return held;
}

// Số dư quỹ chia làm 3 phần (cộng lại đúng bằng số dư):
//   rentHeld:   tiền nhà đã thu, chờ trả chủ trọ
//   memberOwed: quỹ giữ hộ thành viên (đóng dư + khoản trả trước chưa trả lại / chưa trừ, kể cả đang chờ duyệt)
//   pocketTodo: khoản trả trước thủ quỹ cần duyệt hoặc trả lại ngay { count, amount }
//   balance:    quỹ sinh hoạt còn dùng được = phần còn lại. Âm = đã tiêu lấn sang tiền nhà / tiền của người khác.
// Không reset theo tháng: cuối tháng còn dư thì tháng sau dùng tiếp.
export async function livingView(roomId) {
  const room = await Room.findById(roomId).select("fundBalance livingAlert").lean();
  if (!room) return null;
  const held = await rentHeld(roomId);
  const [carry, pockets] = await Promise.all([carryBefore(roomId, "9999-12"), openPockets(roomId)]);
  // Khoản trả trước luôn tính đủ, không bị tiền nhà người đó còn nợ che mất:
  // tách ra khỏi phần dư / nợ (carryBefore đã cộng khoản đã duyệt), rồi cộng lại nguyên số
  const owedBy = {};
  for (const e of pockets) if (isApproved(e)) carry[String(e.createdBy)] = (carry[String(e.createdBy)] || 0) - e.amount;
  for (const [id, v] of Object.entries(carry)) if (v > 0) owedBy[id] = v;
  for (const e of pockets) owedBy[String(e.createdBy)] = (owedBy[String(e.createdBy)] || 0) + e.amount;
  const owedList = Object.values(owedBy);
  const owed = sum(owedList);
  const todo = pockets.filter((e) => !isApproved(e) || e.refundPreference === "NOW");
  const pocketTodo = { count: todo.length, amount: sum(todo, (e) => e.amount) };
  const fund = room.fundBalance ?? 0;
  const balance = fund - held - owed;
  const alertAt = room.livingAlert ?? 100_000;
  return { fund, balance, rentHeld: held, memberOwed: owed, memberOwedCount: owedList.length, pocketTodo, alertAt, low: balance < alertAt };
}

// Dựng toàn bộ số liệu của kỳ cho giao diện
async function buildView(bill, viewer) {
  const room = await Room.findById(bill.room).select("+sepay").populate("listMember", "fullName username avatar roleInRoom bank");
  const current = (room?.listMember || []).filter(Boolean);
  const closed = Boolean(bill.closedAt);
  const ids = obligatedIds(bill, current.map((m) => String(m._id)));
  const members = ids.map(
    (id) =>
      current.find((m) => same(m._id, id)) || {
        _id: id,
        fullName: `${bill.snapshot?.members?.find((s) => same(s.user, id))?.fullName || "Thành viên"} (đã rời phòng)`,
        username: "",
        avatar: "",
        roleInRoom: "MEMBER",
      },
  );

  const legacy = !bill.usesItems;
  const items = legacy ? [] : bill.items || [];
  const rent = legacy ? [] : rentItems(bill);
  const topups = legacy ? [] : topupItems(bill);
  // Người góp đợt sinh hoạt mà không có trong danh sách (VD vào phòng sau khi chốt) vẫn hiện
  for (const t of topups) for (const m of t.members || []) if (!ids.includes(String(m))) ids.push(String(m));
  for (const id of ids) {
    if (members.some((m) => same(m._id, id))) continue;
    members.push(current.find((m) => same(m._id, id)) || { _id: id, fullName: "Thành viên (đã rời phòng)", username: "", avatar: "", roleInRoom: "MEMBER" });
  }
  // Tiền nhà chia cho người có nghĩa vụ (danh sách lúc chốt / người đang ở); đợt góp theo danh sách của đợt
  const rentIds = obligatedIds(bill, current.map((m) => String(m._id)));
  const rentDues = computeDues(legacy ? { items: [], shares: [], splitMode: "equal" } : rentPart(bill), rentIds);
  const dues = Object.fromEntries(
    ids.map((id) => {
      const perFee = { ...(rentDues[id]?.perFee || Object.fromEntries(rent.map((i) => [String(i._id), 0]))) };
      for (const t of topups) perFee[String(t._id)] = inTopup(t, id) ? t.amount : 0;
      const rentDue = rentDues[id]?.due ?? 0;
      const topupDue = sum(topups.filter((t) => inTopup(t, id)), (t) => t.amount);
      // Chưa chốt: tiền nhà mới là dự kiến, chỉ đợt góp là phải đóng
      const creditShare = rentDues[id]?.creditShare ?? 0;
      return [id, { perFee, rentDue, topupDue, creditShare, due: (closed ? rentDue : 0) + topupDue, preview: rentDue + topupDue }];
    }),
  );
  const carry = legacy ? {} : await carryBefore(bill.room, bill.period);

  const fees = items.map((i) => ({
    id: String(i._id),
    name: i.name,
    perPerson: i.perPerson,
    variable: Boolean(i.variable),
    topup: Boolean(i.topup),
    note: i.note || "",
    addedAt: i.addedAt || null,
    memberCount: i.topup ? (i.members || []).length : undefined,
    unitAmount: i.amount,
    // tổng của cả phòng
    amount: i.topup ? i.amount * (i.members || []).length : i.perPerson ? i.amount * rentIds.length : i.amount,
  }));
  const rentTotal = sum(fees.filter((f) => !f.topup), (f) => f.amount);
  const topupTotal = sum(fees.filter((f) => f.topup), (f) => f.amount);
  const feeTotal = rentTotal + topupTotal;
  const sharedTotal = sum(fees.filter((f) => !f.perPerson && !f.topup), (f) => f.amount);

  const paidOf = (id, status) => sum(bill.payments.filter((p) => same(p.user, id) && p.status === status), (p) => p.amount);
  // Khoản trả trước được duyệt TRONG kỳ này (chưa trả lại): sẽ trừ vào kỳ sau
  const pocketsNow = legacy
    ? []
    : (await Expense.find(pocketCreditQuery(bill.room)).select("createdBy amount approvedAt createdAt").lean()).filter(
        (e) => creditPeriod(e) === bill.period,
      );
  const pocketOf = (id) => sum(pocketsNow.filter((e) => same(e.createdBy, id)), (e) => e.amount);

  const memberRows = members.map((m) => {
    const id = String(m._id);
    const c = carry[id] || 0; // + đóng dư tháng trước, − còn nợ tháng trước
    const due = dues[id]?.due ?? 0;
    const paid = paidOf(id, "CONFIRMED");
    const pending = paidOf(id, "PENDING");
    const mustPay = Math.max(0, due - c);
    // Thứ tự trừ tiền: nợ cũ -> các đợt góp (thường đóng trước, giữa tháng) -> tiền nhà (chưa chốt thì chưa tính).
    // Lần đóng có chọn khoản thì vào khoản đó trước (allocatePaid). Phần được trừ từ quỹ dư chỉ dùng cho tiền nhà.
    const carryLines = c < 0 ? [{ id: "carry", amount: -c }] : [];
    const topupLines = fees.filter((f) => f.topup).map((f) => ({ id: f.id, amount: dues[id]?.perFee[f.id] ?? 0 }));
    const rentLines = fees.filter((f) => !f.topup).map((f) => ({ id: f.id, amount: closed ? dues[id]?.perFee[f.id] ?? 0 : 0 }));
    const creditShare = closed ? dues[id]?.creditShare ?? 0 : 0;
    const caps = {
      carry: sum(carryLines, (l) => l.amount),
      topup: sum(topupLines, (l) => l.amount),
      rent: Math.max(0, sum(rentLines, (l) => l.amount) - creditShare),
    };
    const mine = (status) => bill.payments.filter((p) => same(p.user, id) && p.status === status);
    const confFill = allocatePaid(mine("CONFIRMED"), caps, Math.max(0, c));
    const pendFill = allocatePaid(mine("PENDING"), {
      carry: caps.carry - confFill.carry,
      topup: caps.topup - confFill.topup,
      rent: caps.rent - confFill.rent,
    });
    const status = {
      ...lineStatuses(carryLines, confFill.carry, pendFill.carry),
      ...lineStatuses(topupLines, confFill.topup, pendFill.topup),
      ...lineStatuses(rentLines, confFill.rent + creditShare, pendFill.rent),
    };
    // Còn phải đóng của từng phần (để chọn đóng riêng tiền nhà / góp sinh hoạt)
    const left = (key) => Math.max(0, caps[key] - confFill[key] - pendFill[key]);
    return {
      userId: m._id,
      fullName: m.fullName,
      username: m.username,
      avatar: m.avatar || "",
      role: m.roleInRoom,
      isMe: same(m._id, viewer?._id),
      due, // phần đã thành nghĩa vụ của tháng này
      rentDue: dues[id]?.rentDue ?? 0,
      fundCreditShare: dues[id]?.creditShare ?? 0, // phần tiền nhà được trừ từ quỹ dư
      topupDue: dues[id]?.topupDue ?? 0,
      // Dự kiến cả tháng (kể cả tiền nhà chưa chốt), đã trừ tiền dư / cộng nợ tháng trước
      previewMustPay: Math.max(0, (dues[id]?.preview ?? 0) - c),
      carry: c,
      mustPay, // tháng này cần đóng (đã trừ tiền dư / cộng nợ tháng trước)
      total: mustPay,
      perFee: dues[id]?.perFee ?? {},
      feeStatus: status,
      paid,
      pending,
      remaining: Math.max(0, mustPay - paid - pending),
      remainingParts: { carry: left("carry"), topup: left("topup"), rent: left("rent") },
      // Sang tháng sau được trừ: phần đóng dư + khoản trả trước được duyệt trong kỳ này
      // (chưa chốt: so với số dự kiến cả tháng, để ai đóng sớm tiền nhà không bị hiện là "đóng dư")
      creditNext: Math.max(0, paid + c - (closed ? due : dues[id]?.preview ?? due) + pocketOf(id)),
      pocketNext: pocketOf(id),
    };
  });

  const isTreasurer = viewer?.roleInRoom === "TREASURER";
  const names = Object.fromEntries(members.map((m) => [String(m._id), m.fullName]));
  // Minh bạch: khoản ĐÃ XÁC NHẬN thì ai cũng xem được; khoản đang chờ / bị từ chối
  // chỉ thủ quỹ và chính người đóng xem
  const payments = bill.payments
    .filter((p) => isTreasurer || same(p.user, viewer?._id) || p.status === "CONFIRMED")
    .map((p) => ({
      _id: p._id,
      user: { _id: p.user, fullName: names[String(p.user)] || "Thành viên đã rời phòng" },
      amount: p.amount,
      reportedAmount: p.reportedAmount ?? null,
      purpose: p.purpose || null,
      fees: p.fees,
      status: p.status,
      source: p.source,
      note: p.note,
      createdAt: p.createdAt,
      resolvedAt: p.resolvedAt,
    }))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  return {
    period: bill.period,
    legacy,
    dueDate: bill.dueDate,
    reminders: bill.reminders,
    repeatMonthly: bill.repeatMonthly,
    splitMode: bill.splitMode,
    manualShares: Object.fromEntries(bill.shares.map((s) => [String(s.user), s.amount])),
    // Chỉ khoản tiền nhà (để sửa); đợt góp nằm trong `fees` với topup = true
    items: rent.map((i) => ({ id: String(i._id), name: i.name, amount: i.amount, perPerson: i.perPerson, variable: Boolean(i.variable) })),
    // Khoản thay đổi theo tháng chưa nhập số tiền (điện, nước)
    blankVariable: rent.filter((i) => i.variable && !i.amount).map((i) => i.name),
    hasReceipt: Boolean(bill.hasReceipt),
    fees,
    feeTotal,
    rentTotal,
    topupTotal,
    // Quỹ dư đã dùng để trừ tiền nhà kỳ này
    fundCredit: !legacy && bill.fundCredit?.amount ? { amount: bill.fundCredit.amount, at: bill.fundCredit.at, byName: bill.fundCredit.byName || "Thủ quỹ" } : null,
    sharedTotal,
    landlord: legacy ? null : await landlordView(bill),
    living: await livingView(bill.room),
    members: memberRows,
    payments,
    isTreasurer,
    // Tài khoản nhận tiền của thủ quỹ: mọi người trong phòng dùng để tạo mã VietQR khi đóng tiền
    treasurerBank: publicBank(current.find((m) => m.roleInRoom === "TREASURER")?.bank),
    // Đã nối SePay: chuyển khoản kèm mã riêng payCode thì app tự xác nhận
    autoPay: sepayActive(room, current.find((m) => m.roleInRoom === "TREASURER")),
    payCode: viewer ? payCode(bill.room, viewer._id) : "",
    closed,
    closedAt: closed ? bill.closedAt : null,
    closedBy: closed ? current.find((m) => same(m._id, bill.closedBy))?.fullName || "Thủ quỹ" : "",
    // Đã chốt mà chưa ai đóng tiền: thủ quỹ được mở lại để sửa
    canReopen: closed && canReopen(bill),
    // Lần đóng theo cách cũ chưa được tính vào khoản nào (VD đặt khoản mới trước khi chuyển kỳ cũ)
    oldFeesMissing: bill.usesItems ? oldFees(bill).missing : [],
    changes: (bill.changes || [])
      .map((c) => ({ at: c.at, byName: c.byName, reason: c.reason, from: c.from, to: c.to, summary: c.summary }))
      .reverse(),
  };
}

// ======================================================================
//  Tóm tắt kỳ cho Tổng quan và Thống kê (không tạo kỳ mới nếu chưa có)
// ======================================================================
// Tình hình đóng tiền từng tháng (trang Thống kê):
//   mỗi tháng: phải thu, đã thu, và từng người đóng đúng hạn / trễ / còn thiếu.
//   "Đóng đủ lúc nào" = lúc tổng các lần đóng (đã xác nhận, tính theo lúc báo đóng) đạt số phải đóng.
// -> [{ month, closed, dueDate, target, collected, members: [{ userId, fullName, mustPay, paid, state, lateDays }] }]
//    state: ontime | late | owing (quá hạn còn thiếu) | waiting (chưa tới hạn)
export async function collectionHistory(roomId, months, viewer) {
  const bills = await Bill.find({ room: roomId, usesItems: true, period: { $in: months } }).sort({ period: 1 });
  const today = todayVN();
  const out = [];
  for (const bill of bills) {
    const view = await buildView(bill, viewer);
    const rows = view.members.filter((m) => m.mustPay > 0);
    if (!rows.length) continue;
    const dueDate = view.dueDate;
    const members = rows.map((m) => {
      const pays = bill.payments
        .filter((p) => p.status === "CONFIRMED" && same(p.user, m.userId))
        .sort((a, b) => a.createdAt - b.createdAt);
      let sumPaid = 0;
      let doneAt = null;
      for (const p of pays) {
        sumPaid += p.amount;
        if (sumPaid >= m.mustPay) {
          doneAt = dayVN(p.createdAt);
          break;
        }
      }
      let state;
      let lateDays = 0;
      if (doneAt) {
        lateDays = dueDate ? Math.max(0, daysBetween(dueDate, doneAt)) : 0;
        state = lateDays > 0 ? "late" : "ontime";
      } else {
        lateDays = dueDate ? Math.max(0, daysBetween(dueDate, today)) : 0;
        state = lateDays > 0 ? "owing" : "waiting";
      }
      return { userId: m.userId, fullName: m.fullName, mustPay: m.mustPay, paid: Math.min(m.paid, m.mustPay), state, lateDays };
    });
    out.push({
      month: bill.period,
      closed: view.closed,
      dueDate,
      target: sum(members, (m) => m.mustPay),
      collected: sum(members, (m) => m.paid),
      members,
    });
  }
  return out;
}

export async function billSummary(roomId, viewer, period = currentPeriod()) {
  const bill = await Bill.findOne({ room: roomId, period });
  if (!bill) {
    return { period, dueDate: null, daysLeft: null, feeTotal: 0, collected: 0, pending: 0, paidMembers: 0, memberCount: 0, dueSoon: [], closed: false };
  }
  const view = await buildView(bill, viewer);
  const daysLeft = daysBetween(todayVN(), view.dueDate);
  const isTreasurer = viewer?.roleInRoom === "TREASURER";

  // Ai còn phải đóng, khi kỳ đã chốt và hạn còn <= 7 ngày hoặc đã quá hạn. Thành viên chỉ thấy phần của mình
  const dueSoon =
    view.closed && daysLeft <= 7
      ? view.members
          .filter((m) => m.remaining > 0 && (isTreasurer || m.isMe))
          .map((m) => ({
            id: `${period}-${m.userId}`,
            name: m.fullName,
            item: `Đóng tiền ${periodLabel(period)}`,
            amount: m.remaining,
            dueDate: view.dueDate,
            daysLeft,
          }))
      : [];

  return {
    period,
    dueDate: view.dueDate,
    daysLeft,
    feeTotal: view.feeTotal,
    collected: sum(view.members, (m) => m.paid),
    pending: sum(view.members, (m) => m.pending),
    paidMembers: view.members.filter((m) => m.mustPay > 0 && m.paid >= m.mustPay).length,
    memberCount: view.members.length,
    dueSoon,
    closed: view.closed,
    // Trang Tổng quan: ai đã đóng, phần của người xem, tài khoản nhận tiền
    members: view.members.map((m) => ({
      userId: m.userId,
      fullName: m.fullName,
      avatar: m.avatar,
      isMe: m.isMe,
      state: m.mustPay === 0 ? "none" : m.remaining === 0 && m.pending === 0 ? "paid" : m.remaining === 0 ? "pending" : "due",
    })),
    my: (() => {
      const me = view.members.find((m) => m.isMe);
      if (!me) return null;
      return {
        mustPay: me.mustPay,
        remaining: me.remaining,
        remainingParts: me.remainingParts,
        pending: me.pending,
        paid: me.paid,
        creditNext: me.creditNext,
        // 5 lần đóng gần nhất (thẻ "Tiền nhà của bạn" ở Tổng quan)
        recent: view.payments
          .filter((p) => same(p.user._id, me.userId) && p.status !== "REJECTED")
          .slice(0, 5)
          .map((p) => ({ amount: p.amount, status: p.status, at: p.resolvedAt || p.createdAt })),
      };
    })(),
    treasurerBank: view.treasurerBank,
    autoPay: view.autoPay,
    payCode: view.payCode,
  };
}

// ======================================================================
//  API
// ======================================================================
function requireRoom(req, res, treasurerOnly = false) {
  if (!req.user.roomJoined) {
    res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
    return false;
  }
  if (treasurerOnly && req.user.roleInRoom !== "TREASURER") {
    res.status(403).json({ message: "Chỉ thủ quỹ mới được thực hiện thao tác này" });
    return false;
  }
  return true;
}

function readPeriod(req, res) {
  const period = req.params.period || (req.query.period ? String(req.query.period) : currentPeriod());
  if (!PERIOD_RE.test(period)) {
    res.status(400).json({ message: "Kỳ không hợp lệ (YYYY-MM)" });
    return null;
  }
  return period;
}

// Sau khi chốt, mọi thay đổi về số tiền phải có lý do
function readReason(req, res, bill) {
  const reason = String(req.body?.reason ?? "").trim().slice(0, 200);
  if (bill.closedAt && !reason) {
    res.status(400).json({ message: "Kỳ đã chốt: hãy ghi lý do điều chỉnh để cả phòng biết" });
    return null;
  }
  return reason;
}

// Kỳ đã chốt bị khóa. Chỉ mở lại được khi chưa ai báo / đóng tiền và chưa trả chủ nhà.
const LOCKED = "Tiền nhà kỳ này đã chốt nên không sửa được nữa";
const hasPaid = (bill) => (bill.payments || []).some((p) => p.status !== "REJECTED");
const canReopen = (bill) => Boolean(bill.closedAt) && bill.usesItems && !hasPaid(bill) && !bill.landlord?.expense;
function lockedMessage(bill) {
  return canReopen(bill) ? `${LOCKED}. Chưa ai đóng tiền: bấm "Mở lại để sửa" rồi chốt lại` : `${LOCKED} (đã có người đóng tiền)`;
}

// GET /api/finance/bills?period=YYYY-MM -> { bill }
export async function getBill(req, res) {
  if (!requireRoom(req, res)) return;
  const period = readPeriod(req, res);
  if (!period) return;
  // Chỉ lưu kỳ hiện tại; tháng khác chưa có thì chỉ dựng để xem (thủ quỹ sửa / chốt mới lưu)
  const bill = period === currentPeriod()
    ? await getOrCreateBill(req.user.roomJoined, period)
    : (await Bill.findOne({ room: req.user.roomJoined, period })) || (await draftBill(req.user.roomJoined, period));
  return res.json({ bill: await buildView(bill, req.user) });
}

// PUT /api/finance/bills/:period/items { items: [{ name, amount, perPerson }], reason? } -> { bill }
// Thủ quỹ đặt / điều chỉnh các khoản cần đóng. Đã chốt thì phải có lý do, được ghi vào lịch sử và báo cả phòng.
export async function saveItems(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;

  const raw = Array.isArray(req.body?.items) ? req.body.items : null;
  if (!raw || raw.length > MAX_ITEMS) {
    return res.status(400).json({ message: `Danh sách khoản đóng không hợp lệ (tối đa ${MAX_ITEMS} khoản)` });
  }
  const items = [];
  const seen = new Set();
  for (const r of raw) {
    const name = String(r?.name ?? "").trim();
    const amount = Number(r?.amount);
    if (!name || name.length > 40) return res.status(400).json({ message: "Tên khoản đóng từ 1 đến 40 ký tự" });
    if (seen.has(name.toLowerCase())) return res.status(400).json({ message: `Khoản "${name}" bị trùng tên` });
    seen.add(name.toLowerCase());
    if (!Number.isInteger(amount) || amount < 0 || amount > 1_000_000_000) {
      return res.status(400).json({ message: `Số tiền của "${name}" phải là số nguyên không âm` });
    }
    items.push({ name, amount, perPerson: Boolean(r?.perPerson), variable: Boolean(r?.variable) });
  }

  const bill = await getOrCreateBill(req.user.roomJoined, period);
  const reason = readReason(req, res, bill);
  if (reason === null) return;
  // Đã chốt: chỉ còn được thêm ảnh phiếu thu / đánh dấu khoản thay đổi theo tháng, không đổi số tiền
  if (bill.closedAt) {
    const key = (list) => JSON.stringify(list.map((i) => [i.name.toLowerCase(), i.amount, Boolean(i.perPerson)]).sort());
    if (key(items) !== key(rentItems(bill))) return res.status(409).json({ message: lockedMessage(bill) });
  }

  // Ảnh phiếu thu của chủ nhà (tùy chọn): lưu kèm kỳ để cả phòng đối chiếu
  const img = req.body?.receiptImage ? String(req.body.receiptImage) : "";
  if (img) {
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(img) && !isStoredUrl(img)) {
      return res.status(400).json({ message: "Ảnh phiếu thu không hợp lệ" });
    }
    if (img.length > 900_000) return res.status(400).json({ message: "Ảnh phiếu thu quá lớn, hãy chụp lại" });
    bill.receiptImage = await storeReceipt(img, req.user.roomJoined);
    bill.hasReceipt = true;
  }

  const before = await buildView(bill, req.user);
  // Giữ nguyên các đợt góp sinh hoạt (sửa riêng bằng nút của đợt)
  const keptTopups = topupItems(bill);
  if (keptTopups.some((t) => seen.has(t.name.toLowerCase()))) {
    return res.status(400).json({ message: "Tên khoản trùng với một đợt góp sinh hoạt, hãy đặt tên khác" });
  }
  if (items.length + keptTopups.length > MAX_ITEMS + 10) return res.status(400).json({ message: "Kỳ này có quá nhiều khoản" });
  bill.items = [...items, ...keptTopups];
  bill.usesItems = true;
  // Đổi khoản thì cách chia thủ công cũ không còn khớp tổng: quay về chia đều
  const newShared = sum(items.filter((i) => !i.perPerson), (i) => i.amount);
  if (bill.splitMode === "manual" && sum(bill.shares, (s) => s.amount) !== newShared) {
    bill.splitMode = "equal";
    bill.shares = [];
  }

  let summary = "";
  if (bill.closedAt) {
    const after = await buildView(bill, req.user);
    const label = (f) => `${f.name} ${vnd(f.amount)}`;
    const parts = [];
    for (const f of after.fees) {
      const old = before.fees.find((o) => o.name === f.name);
      if (!old) parts.push(`thêm ${label(f)}`);
      else if (old.amount !== f.amount) parts.push(`${f.name} ${vnd(old.amount)} → ${vnd(f.amount)}`);
    }
    for (const o of before.fees) if (!after.fees.some((f) => f.name === o.name)) parts.push(`bỏ ${o.name}`);
    if (!parts.length) {
      // Không đổi số tiền (VD chỉ đánh dấu khoản thay đổi theo tháng, hoặc thêm ảnh phiếu thu): lưu, không báo
      await bill.save();
      return res.json({ bill: await buildView(bill, req.user) });
    }
    summary = parts.join("; ").slice(0, 400);
    bill.changes.push({
      by: req.user._id,
      byName: req.user.fullName,
      reason,
      from: before.feeTotal,
      to: after.feeTotal,
      summary,
    });
  }
  await bill.save();

  const fresh = await buildView(bill, req.user);
  if (summary) {
    // Điều chỉnh là THAY số tiền (không cộng thêm khoản mới): báo riêng từng người phải đóng thêm / được giảm
    // bao nhiêu, đã tính số tiền họ đã đóng
    const told = [];
    for (const m of fresh.members) {
      const old = before.members.find((x) => same(x.userId, m.userId));
      const diff = m.mustPay - (old?.mustPay ?? 0);
      if (!diff) continue;
      told.push(m.userId);
      const what =
        diff > 0
          ? `bạn cần đóng thêm ${vnd(diff)}${m.paid ? ` (đã tính ${vnd(m.paid)} bạn đã đóng)` : ""}, còn lại ${vnd(m.remaining)}`
          : `phần của bạn giảm ${vnd(-diff)}${m.creditNext ? `, ${vnd(m.creditNext)} bạn đã đóng dư sẽ trừ vào tháng sau` : ""}`;
      await notify({
        users: [m.userId],
        room: bill.room,
        type: "FUND",
        message: `${req.user.fullName} đã điều chỉnh khoản đóng ${periodLabel(period)}: ${summary} (${reason}). Với bạn: ${what}`,
        link: "/thanh-toan",
        actor: req.user._id,
      });
    }
    await notifyRoom(bill.room, {
      type: "FUND",
      message: `${req.user.fullName} đã điều chỉnh khoản đóng ${periodLabel(period)}: ${summary} (${reason}). Vào Thanh toán để xem phần của bạn`,
      self: `Bạn đã điều chỉnh khoản đóng ${periodLabel(period)}: ${summary}`,
      link: "/thanh-toan",
      actor: req.user._id,
      skip: told,
    });
  }
  return res.json({ bill: fresh });
}

// PUT /api/finance/bills/:period/schedule { dueDate, reminders, repeatMonthly } -> { bill }
export async function saveSchedule(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;

  const dueDate = String(req.body?.dueDate ?? "");
  const reminders = Array.isArray(req.body?.reminders) ? [...new Set(req.body.reminders.map(Number))] : null;
  if (!isValidDate(dueDate)) return res.status(400).json({ message: "Hạn thanh toán không hợp lệ" });
  if (!reminders || !reminders.every((d) => REMINDER_DAYS.includes(d))) {
    return res.status(400).json({ message: "Mốc nhắc chỉ được chọn trong 7, 5, 3, 1 ngày hoặc đúng hạn" });
  }

  const bill = await getOrCreateBill(req.user.roomJoined, period);
  if (bill.dueDate !== dueDate) bill.remindersSent = []; // đổi hạn thì nhắc lại từ đầu
  bill.dueDate = dueDate;
  bill.reminders = reminders.sort((a, b) => b - a);
  bill.repeatMonthly = Boolean(req.body?.repeatMonthly);
  await bill.save();
  return res.json({ bill: await buildView(bill, req.user) });
}

// PUT /api/finance/bills/:period/split { splitMode, shares: [{ userId, amount }], reason? } -> { bill }
// Cách chia các khoản CHUNG (khoản "theo người" luôn mỗi người đóng đúng số đó)
export async function saveSplit(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;

  const splitMode = req.body?.splitMode === "manual" ? "manual" : "equal";
  const bill = await getOrCreateBill(req.user.roomJoined, period);
  if (bill.closedAt) return res.status(409).json({ message: lockedMessage(bill) });
  const reason = readReason(req, res, bill);
  if (reason === null) return;
  const before = bill.closedAt ? await buildView(bill, req.user) : null;

  if (splitMode === "manual") {
    const allowed = before ? before.members.map((m) => String(m.userId)) : (await Room.findById(req.user.roomJoined).select("listMember")).listMember.map(String);
    const raw = Array.isArray(req.body?.shares) ? req.body.shares : [];
    const shares = [];
    for (const s of raw) {
      const amount = Number(s?.amount);
      if (!allowed.includes(String(s?.userId))) {
        return res.status(400).json({ message: "Có người không thuộc kỳ này trong cách chia" });
      }
      if (!Number.isInteger(amount) || amount < 0) {
        return res.status(400).json({ message: "Số tiền của mỗi người phải là số nguyên không âm" });
      }
      shares.push({ user: s.userId, amount });
    }
    const sharedTotal = sum(bill.items.filter((i) => !i.perPerson), (i) => i.amount);
    const total = sum(shares, (s) => s.amount);
    if (total !== sharedTotal) {
      return res.status(400).json({
        message: `Tổng tiền các thành viên (${vnd(total)}) phải bằng tổng các khoản chung (${vnd(sharedTotal)})`,
      });
    }
    bill.shares = shares;
  }
  bill.splitMode = splitMode;
  if (before) {
    bill.changes.push({
      by: req.user._id,
      byName: req.user.fullName,
      reason,
      from: before.feeTotal,
      to: before.feeTotal,
      summary: `Đổi cách chia: ${splitMode === "manual" ? "nhập thủ công" : "chia đều"}`,
    });
  }
  await bill.save();
  if (before) {
    await notifyRoom(bill.room, {
      type: "FUND",
      message: `${req.user.fullName} đã đổi cách chia tiền ${periodLabel(period)} (${reason}). Vào Thanh toán để xem phần của bạn`,
      self: `Bạn đã đổi cách chia tiền ${periodLabel(period)}`,
      link: "/thanh-toan",
      actor: req.user._id,
    });
  }
  return res.json({ bill: await buildView(bill, req.user) });
}

// POST /api/finance/bills/:period/close -> { bill }
// "Chốt và gửi": khoản đóng thành nghĩa vụ của từng người, mỗi người được báo số tiền của mình
export async function closeBill(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;

  const bill = await getOrCreateBill(req.user.roomJoined, period);
  if (bill.closedAt) return res.status(409).json({ message: "Kỳ này đã chốt rồi" });
  if (!bill.usesItems) return res.status(400).json({ message: "Kỳ cũ không chốt được theo cách mới" });
  const view = await buildView(bill, req.user);
  if (!view.rentTotal) return res.status(400).json({ message: "Hãy thêm ít nhất một khoản cần đóng trước khi chốt" });
  const blank = rentItems(bill).filter((i) => i.variable && !i.amount).map((i) => i.name);
  if (blank.length) {
    return res.status(400).json({ message: `Chưa nhập số tiền tháng này cho: ${blank.join(", ")}. Nhập (hoặc quét phiếu thu) rồi chốt` });
  }

  const updated = await Bill.findOneAndUpdate(
    { _id: bill._id, closedAt: null },
    {
      $set: {
        closedAt: new Date(),
        closedBy: req.user._id,
        // Người đang ở phòng lúc chốt (không tính người đã rời chỉ còn trong đợt góp cũ)
        snapshot: { members: view.members.filter((m) => !String(m.fullName).endsWith("(đã rời phòng)")).map((m) => ({ user: m.userId, fullName: m.fullName })) },
      },
    },
    { returnDocument: "after" },
  );
  if (!updated) return res.status(409).json({ message: "Kỳ này đã chốt rồi" });

  // Báo riêng từng người số tiền của họ (tính lại sau khi chốt: tiền nhà giờ mới thành nghĩa vụ)
  const after = await buildView(updated, req.user);
  for (const m of after.members.filter((x) => x.rentDue > 0)) {
    const extra = m.carry > 0 ? ` (đã trừ ${vnd(m.carry)} đóng dư tháng trước)` : m.carry < 0 ? ` (gồm ${vnd(-m.carry)} còn nợ tháng trước)` : "";
    await notify({
      users: [m.userId],
      room: bill.room,
      type: "FUND",
      message: `Khoản đóng ${periodLabel(period)}: bạn cần đóng ${vnd(m.mustPay)}${extra}, hạn ${dateLabel(view.dueDate)}`,
      link: "/thanh-toan",
      actor: req.user._id,
      self: `Bạn đã chốt và gửi khoản đóng ${periodLabel(period)} (tổng ${vnd(after.rentTotal)}). Phần của bạn: ${vnd(m.mustPay)}`,
    });
  }
  return res.json({ bill: after });
}

// POST /api/finance/bills/:period/reopen { reason } -> { bill }
// Thủ quỹ mở lại kỳ đã chốt để sửa tiền nhà. Chỉ được khi chưa ai báo / đóng tiền và chưa trả chủ nhà.
export async function reopenBill(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;
  const reason = String(req.body?.reason ?? "").trim().slice(0, 200);
  if (!reason) return res.status(400).json({ message: "Hãy ghi lý do mở lại để cả phòng biết" });

  const bill = await getOrCreateBill(req.user.roomJoined, period);
  if (!bill.closedAt) return res.status(409).json({ message: "Kỳ này chưa chốt, cứ sửa bình thường" });
  if (!canReopen(bill)) return res.status(409).json({ message: `${LOCKED}: đã có người đóng tiền hoặc đã trả chủ nhà` });

  // Một lệnh có điều kiện: ai vừa báo đóng tiền cùng lúc thì không mở lại được
  const updated = await Bill.findOneAndUpdate(
    {
      _id: bill._id,
      closedAt: { $ne: null },
      "payments.status": { $nin: ["PENDING", "CONFIRMED"] },
      $or: [{ "landlord.expense": null }, { "landlord.expense": { $exists: false } }],
    },
    {
      $set: { closedAt: null, closedBy: null, snapshot: { members: [] }, remindersSent: [] },
      $push: { changes: { by: req.user._id, byName: req.user.fullName, reason, from: sum(rentItems(bill), (i) => i.amount), to: sum(rentItems(bill), (i) => i.amount), summary: "Mở lại để sửa tiền nhà" } },
    },
    { returnDocument: "after" },
  );
  if (!updated) return res.status(409).json({ message: `${LOCKED}: vừa có người đóng tiền` });

  await notifyRoom(bill.room, {
    type: "FUND",
    message: `Thủ quỹ ${req.user.fullName} đã mở lại tiền nhà ${periodLabel(period)} để sửa (${reason}). Chờ thủ quỹ gửi lại số tiền rồi hãy đóng`,
    self: `Bạn đã mở lại tiền nhà ${periodLabel(period)} để sửa`,
    link: "/thanh-toan",
    actor: req.user._id,
  });
  return res.json({ bill: await buildView(updated, req.user) });
}

// ======================================================================
//  Phiếu thu tiền phòng của chủ nhà
// ======================================================================
// Đọc phiếu không có AI: mỗi dòng "tên ... số tiền" -> một khoản (bỏ dòng tổng cộng)
function parseRentText(text) {
  const items = [];
  let total = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    const m = line.match(/^(.*?)[\s:.-]*([\d][\d.,\s]{2,})\s*(đ|d|vnd|vnđ)?\s*$/i);
    if (!m) continue;
    // Bỏ ghi chú trong ngoặc (chỉ số công tơ, đơn giá...): "Tiền điện (1.250 -> 1.390 ...)" -> "Tiền điện"
    const name = m[1].replace(/\s*\(.*$/, "").replace(/[:.\-–/]+$/, "").trim();
    const token = m[2].trim();
    const amount = Number(token.replace(/[^\d]/g, ""));
    // Số tiền thật thường có dấu phân cách nghìn hoặc >= 10.000 (tránh nhầm "Tháng 12/2026", "P.203")
    const looksLikeMoney = /[.,]\d{3}/.test(token) || amount >= 10_000;
    if (!name || !looksLikeMoney || !Number.isFinite(amount) || amount < 1000 || amount > 1_000_000_000) continue;
    if (/t[oổ]ng/i.test(name)) {
      total = amount;
      continue;
    }
    items.push({ name: name.slice(0, 40), amount, variable: /điện|đien|dien|nước|nuoc|gas/i.test(name) });
  }
  // Đọc sai chữ "Tổng": khoản bằng đúng tổng các khoản còn lại thì là dòng tổng, không phải khoản phải đóng
  if (total === null && items.length > 2) {
    const all = items.reduce((s, it) => s + it.amount, 0);
    const at = items.findIndex((it) => it.amount * 2 === all);
    if (at >= 0) total = items.splice(at, 1)[0].amount;
  }
  return { items: items.slice(0, 20), total };
}

// POST /api/finance/bills/:period/scan { image, text?, ocrImage? } -> { items: [{ name, amount, variable }], total, engine }
// Chỉ đọc và trả kết quả để thủ quỹ xem lại; lưu khi thủ quỹ bấm "Lưu khoản đóng"
export async function scanRentBill(req, res) {
  if (!requireRoom(req, res, true)) return;
  const image = String(req.body?.image ?? "");
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(image)) return res.status(400).json({ message: "Ảnh phiếu thu không hợp lệ" });
  if (image.length > 3_000_000) return res.status(400).json({ message: "Ảnh quá lớn, hãy chụp lại" });

  if (await aiEnabled()) {
    try {
      const ai = await aiReadRentBill(image);
      if (ai.readable) return res.json({ items: ai.items, total: ai.total, engine: "ai" });
    } catch (err) {
      console.error("AI đọc phiếu thu lỗi, chuyển sang OCR:", err.message);
    }
  }
  try {
    const ocr = String(req.body?.ocrImage ?? "").startsWith("data:image/") ? String(req.body.ocrImage) : image;
    // text: chữ máy người dùng đã tự đọc được; đọc không ra khoản nào thì máy chủ đọc lại
    let read = parseRentText(String(req.body?.text ?? "").slice(0, 10_000));
    if (!read.items.length) read = parseRentText(await readReceiptText(ocr));
    const { items, total } = read;
    if (!items.length) {
      return res.status(422).json({ message: "Chưa đọc được khoản nào trên phiếu. Hãy chụp thẳng, rõ chữ, hoặc nhập tay." });
    }
    return res.json({ items, total, engine: "ocr" });
  } catch (err) {
    console.error("Đọc phiếu thu lỗi:", err.message);
    return res.status(503).json({ message: "Chưa đọc được phiếu thu lúc này, hãy nhập tay." });
  }
}

// GET /api/finance/bills/:period/receipt -> { image }  (mọi người trong phòng xem được)
export async function getBillReceipt(req, res) {
  if (!requireRoom(req, res)) return;
  const period = readPeriod(req, res);
  if (!period) return;
  const bill = await Bill.findOne({ room: req.user.roomJoined, period }).select("+receiptImage");
  if (!bill?.receiptImage) return res.status(404).json({ message: "Kỳ này chưa có ảnh phiếu thu" });
  return res.json({ image: bill.receiptImage });
}

// Đầu tháng: phòng nào tháng trước có "lặp lại hàng tháng" thì tự tạo kỳ mới (khoản cố định chép sẵn,
// điện nước để trống) và nhắc thủ quỹ nhập. Gọi định kỳ từ server.js; mỗi phòng chỉ tạo/nhắc một lần.
export async function prepareMonthlyBills() {
  const period = currentPeriod();
  const prevBills = await Bill.find({ period: shiftPeriod(period, -1), repeatMonthly: true, usesItems: true, "items.0": { $exists: true } }).select("room");
  for (const prev of prevBills) {
    if (await Bill.exists({ room: prev.room, period })) continue;
    const room = await Room.exists({ _id: prev.room });
    if (!room) continue;
    const bill = await getOrCreateBill(prev.room, period);
    const blank = bill.items.filter((i) => i.variable && !i.amount).map((i) => i.name);
    await notifyTreasurer(prev.room, {
      type: "FUND",
      message: blank.length
        ? `Kỳ ${periodLabel(period)} đã tạo sẵn (khoản cố định giữ nguyên). Nhập số tiền ${blank.join(", ")} (hoặc quét phiếu thu) rồi bấm Chốt và gửi`
        : `Kỳ ${periodLabel(period)} đã tạo sẵn với các khoản như tháng trước. Kiểm tra rồi bấm Chốt và gửi`,
      link: "/thanh-toan",
    });
  }
}

// POST /api/finance/bills/:period/convert -> { bill }
// Chuyển kỳ tạo theo cách cũ (chia lại khoản chi) sang cách mới: tạo "khoản cần đóng" từ chính
// các lần mọi người đã đóng, giữ đúng số từng người đã đóng -> ai đóng đủ thì hiện "Đã đóng",
// không còn bị hiểu nhầm thành "đóng dư". Thủ quỹ đổi tên khoản cho dễ hiểu sau (VD "Khác" -> "Tiền phòng").
export async function convertLegacyBill(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;
  const bill = await Bill.findOne({ room: req.user.roomJoined, period });
  if (!bill) return res.status(404).json({ message: "Chưa có kỳ này" });

  const wasLegacy = !bill.usesItems;
  const { missing, perMemberOld } = oldFees(bill);
  if (!wasLegacy && !missing.length) {
    return res.status(409).json({ message: "Các lần đóng của kỳ này đã được tính đủ, không có gì để gộp" });
  }

  const room = await Room.findById(bill.room).populate("listMember", "fullName");
  const memberIds = room.listMember.map((m) => String(m._id));
  const payers = Object.keys(perMemberOld).filter((id) => memberIds.includes(id));
  const everyonePaid = memberIds.length > 0 && memberIds.every((id) => perMemberOld[id] > 0);

  // Khoản cũ chưa có trong danh sách: thêm vào (giữ các khoản thủ quỹ đã đặt)
  const added = missing.map(({ name, total }) => ({
    name: name.slice(0, 40),
    // Có người chưa đóng: ước theo phần trung bình của người đã đóng
    amount: everyonePaid || !payers.length ? total : Math.round((total / payers.length) * memberIds.length),
    perPerson: false,
  }));
  const kept = wasLegacy ? [] : (bill.items || []).map((i) => ({ name: i.name, amount: i.amount, perPerson: i.perPerson }));
  bill.items = [...kept, ...added];
  bill.usesItems = true;
  bill.oldFeesMerged = true;

  if (everyonePaid) {
    // Giữ đúng số từng người đã đóng cho các khoản cũ (tránh lệch 1đ do làm tròn);
    // các khoản chung thủ quỹ đặt thêm thì chia đều
    const keptShared = kept.filter((i) => !i.perPerson).reduce((s, i) => s + i.amount, 0);
    const equal = buildShares(keptShared, memberIds.map(() => 1));
    bill.splitMode = "manual";
    bill.shares = memberIds.map((id, i) => ({ user: id, amount: perMemberOld[id] + (equal[i] || 0) }));
  } else {
    bill.splitMode = "equal";
    bill.shares = [];
  }

  const before = kept.reduce((s, i) => s + i.amount * (i.perPerson ? memberIds.length : 1), 0);
  const after = before + added.reduce((s, i) => s + i.amount, 0);
  if (wasLegacy && bill.items.length) {
    // Kỳ cũ: mọi người đã đóng theo các khoản này rồi, coi như đã chốt
    bill.closedAt = new Date();
    bill.closedBy = req.user._id;
    bill.snapshot = { members: room.listMember.map((m) => ({ user: m._id, fullName: m.fullName })) };
  }
  bill.changes.push({
    by: req.user._id,
    byName: req.user.fullName,
    reason: "Gộp các lần đóng theo cách tính cũ vào kỳ",
    from: before,
    to: after,
    summary: `Thêm khoản từ các lần đã đóng: ${added.map((i) => `${i.name} ${vnd(i.amount)}`).join("; ")}`.slice(0, 400),
  });
  await bill.save();
  return res.json({ bill: await buildView(bill, req.user) });
}

// Các lần đóng theo cách cũ (có ghi đóng cho khoản nào) mà khoản đó chưa có trong danh sách khoản đóng
// -> { missing: [{ name, total }], perMemberOld: { userId: tổng đã đóng cho các khoản cũ đó } }
function oldFees(bill) {
  if (bill.oldFeesMerged) return { missing: [], perMemberOld: {} };
  const have = new Set((bill.usesItems ? bill.items || [] : []).map((i) => i.name.trim().toLowerCase()));
  const totals = {};
  const perMemberOld = {};
  for (const p of bill.payments) {
    if (p.status === "REJECTED") continue;
    for (const f of p.fees || []) {
      if (have.has(f.name.trim().toLowerCase())) continue;
      totals[f.name] = (totals[f.name] || 0) + f.amount;
      perMemberOld[String(p.user)] = (perMemberOld[String(p.user)] || 0) + f.amount;
    }
  }
  return { missing: Object.entries(totals).map(([name, total]) => ({ name, total })), perMemberOld };
}

// Ghi tiền vào quỹ cho một lần đóng (đã chuyển sang CONFIRMED trước khi gọi)
async function creditFund(bill, payment, source, actor) {
  const tx = await Transaction.create({
    room: bill.room,
    type: "IN",
    amount: payment.amount,
    source,
    description: `Đóng tiền ${periodLabel(bill.period)}`,
    member: payment.user,
    createdBy: actor._id,
  });
  await changeFund(bill.room, source, payment.amount, { $push: { transactionHistory: tx._id } });
  await Bill.updateOne(
    { _id: bill._id, "payments._id": payment._id },
    { $set: { "payments.$.transaction": tx._id } },
  );
}

const readAmount = (value) => {
  const amount = Number(value);
  return Number.isInteger(amount) && amount > 0 && amount <= MAX_PAYMENT ? amount : null;
};

// POST /api/finance/bills/:period/payments { amount, source?, note? } -> { bill }
// Thành viên báo đã đóng. Đóng nhiều hơn phần của mình cũng được: phần dư trừ vào tháng sau.
// Thủ quỹ tự đóng thì xác nhận luôn.
export async function createPayment(req, res) {
  if (!requireRoom(req, res)) return;
  const user = req.user;
  const period = readPeriod(req, res);
  if (!period) return;

  // Chỉ đóng cho kỳ hiện tại, hoặc kỳ khác đã có trong dữ liệu (kỳ tương lai thì phải đã chốt)
  const found = await Bill.findOne({ room: user.roomJoined, period });
  if (period !== currentPeriod() && (!found || (period > currentPeriod() && !found.closedAt))) {
    return res.status(400).json({ message: "Kỳ này chưa có khoản nào cần đóng" });
  }
  const bill = found || (await getOrCreateBill(user.roomJoined, period));
  const view = await buildView(bill, user);
  if (!view.members.some((m) => m.isMe)) return res.status(403).json({ message: "Bạn không có trong kỳ thanh toán này" });

  // Dữ liệu cũ gửi theo từng khoản: cộng lại thành tổng
  const amount = readAmount(req.body?.amount ?? sum(Array.isArray(req.body?.fees) ? req.body.fees : [], (f) => Number(f?.amount) || 0));
  if (!amount) return res.status(400).json({ message: "Số tiền đóng phải là số nguyên lớn hơn 0" });

  // Tiền này SePay vừa tự ghi nhận rồi (bấm báo sau khi đã chuyển): không ghi lần hai
  const auto = await BankTransaction.findOneAndUpdate(
    { room: bill.room, user: user._id, amount, status: "MATCHED", created: true, reported: false, createdAt: { $gte: new Date(Date.now() - 86_400_000) } },
    { $set: { reported: true } },
  );
  if (auto) return res.json({ bill: view, auto: true });

  const isTreasurer = user.roleInRoom === "TREASURER";
  const source = parseSource(req.body?.source) || "ACCOUNT";
  const purpose = ["RENT", "LIVING"].includes(req.body?.purpose) ? req.body.purpose : undefined;
  const payment = {
    _id: new mongoose.Types.ObjectId(),
    user: user._id,
    amount,
    ...(purpose ? { purpose } : {}),
    source,
    note: String(req.body?.note ?? "").trim().slice(0, 200),
    status: isTreasurer ? "CONFIRMED" : "PENDING",
    resolvedAt: isTreasurer ? new Date() : null,
    resolvedBy: isTreasurer ? user._id : null,
  };
  // Mỗi người chỉ có MỘT lần báo đang chờ: bấm hai lần / mạng chậm bấm lại không thành hai khoản
  const pushed = await Bill.updateOne(
    { _id: bill._id, ...(isTreasurer ? {} : { payments: { $not: { $elemMatch: { user: user._id, status: "PENDING" } } } }) },
    { $push: { payments: payment } },
  );
  if (!pushed.modifiedCount) {
    const waiting = bill.payments.find((p) => same(p.user, user._id) && p.status === "PENDING");
    return res.status(409).json({
      message: `Bạn đã báo đóng${waiting ? ` ${vnd(waiting.amount)}` : ""}, đang chờ thủ quỹ xác nhận. Thủ quỹ xử lý xong mới báo thêm được`,
    });
  }

  if (isTreasurer) {
    await creditFund(bill, payment, source, user);
    // Thủ quỹ tự ghi nhận tiền của mình: báo cả phòng để ai cũng kiểm tra được
    await notifyRoom(bill.room, {
      type: "FUND",
      quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
      message: `Thủ quỹ ${user.fullName} đã tự ghi nhận đóng ${vnd(amount)} tiền ${periodLabel(period)} vào quỹ`,
      link: "/thanh-toan",
      actor: user._id,
      self: `Bạn đã đóng ${vnd(amount)} tiền ${periodLabel(period)} vào quỹ`,
    });
  } else {
    await notifyTreasurer(bill.room, {
      type: "FUND",
      message: `${user.fullName} báo đã đóng ${vnd(amount)} tiền ${periodLabel(period)}. Vào Thanh toán để xác nhận`,
      self: `Bạn đã báo đóng ${vnd(amount)} tiền ${periodLabel(period)}, chờ thủ quỹ xác nhận`,
      link: "/thanh-toan",
      actor: user._id,
    });
  }

  const fresh = await Bill.findById(bill._id);
  return res.status(201).json({ bill: await buildView(fresh, user) });
}

// POST /api/finance/bills/:period/payments/:paymentId/confirm { source?, amount? } -> { bill }
// amount: số tiền THẬT thủ quỹ nhận được (khác số thành viên báo thì ghi theo số thật)
export async function confirmPayment(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;
  const { paymentId } = req.params;
  if (!mongoose.isValidObjectId(paymentId)) return res.status(400).json({ message: "Mã không hợp lệ" });
  const source = parseSource(req.body?.source) || "ACCOUNT";

  const current = await Bill.findOne({ room: req.user.roomJoined, period, "payments._id": paymentId }).select("payments");
  const original = current?.payments.id(paymentId);
  if (!original || original.status !== "PENDING") return res.status(409).json({ message: "Khoản này không còn chờ xác nhận" });
  let actual = original.amount;
  if (req.body?.amount !== undefined && req.body?.amount !== null && req.body?.amount !== "") {
    actual = readAmount(req.body.amount);
    if (!actual) return res.status(400).json({ message: "Số tiền thực nhận phải là số nguyên lớn hơn 0" });
  }

  // Chỉ đổi PENDING -> CONFIRMED một lần: bấm hai lần không cộng quỹ hai lần
  const bill = await Bill.findOneAndUpdate(
    { room: req.user.roomJoined, period, payments: { $elemMatch: { _id: paymentId, status: "PENDING" } } },
    {
      $set: {
        "payments.$.status": "CONFIRMED",
        "payments.$.source": source,
        "payments.$.amount": actual,
        "payments.$.reportedAmount": actual !== original.amount ? original.amount : null,
        "payments.$.resolvedAt": new Date(),
        "payments.$.resolvedBy": req.user._id,
      },
    },
    { returnDocument: "after" },
  );
  if (!bill) return res.status(409).json({ message: "Khoản này không còn chờ xác nhận" });
  const payment = bill.payments.id(paymentId);

  try {
    await creditFund(bill, payment, source, req.user);
  } catch (err) {
    await Bill.updateOne(
      { _id: bill._id, "payments._id": payment._id },
      {
        $set: {
          "payments.$.status": "PENDING",
          "payments.$.amount": original.amount,
          "payments.$.reportedAmount": null,
          "payments.$.resolvedAt": null,
          "payments.$.resolvedBy": null,
        },
      },
    );
    throw err;
  }

  const diff =
    actual !== original.amount ? ` (bạn báo ${vnd(original.amount)}, thủ quỹ nhận thực tế ${vnd(actual)})` : "";
  await notify({
    users: [payment.user],
    room: bill.room,
    type: "FUND",
    message: `Thủ quỹ đã xác nhận nhận ${vnd(actual)} tiền ${periodLabel(period)}${diff}`,
    link: "/thanh-toan",
    actor: req.user._id,
    self: `Bạn đã xác nhận nhận ${vnd(actual)} tiền ${periodLabel(period)}`,
  });
  // Cả phòng cùng thấy tiền vào quỹ
  const payerName = (await Room.findById(bill.room).populate("listMember", "fullName")).listMember
    .find((m) => same(m._id, payment.user))?.fullName || "một thành viên";
  await notifyRoom(bill.room, {
    type: "FUND",
    quiet: true, // hoạt động thường ngày: ghi vào chuông nhưng không tăng số chưa đọc
    message: `Quỹ nhận ${vnd(actual)} tiền ${periodLabel(period)} từ ${payerName} (thủ quỹ đã xác nhận)`,
    link: "/thanh-toan",
    actor: req.user._id,
    skip: [payment.user],
  });
  return res.json({ bill: await buildView(await Bill.findById(bill._id), req.user) });
}

// POST /api/finance/bills/:period/payments/:paymentId/reject { note? } -> { bill }
export async function rejectPayment(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;
  const { paymentId } = req.params;
  if (!mongoose.isValidObjectId(paymentId)) return res.status(400).json({ message: "Mã không hợp lệ" });

  const note = String(req.body?.note ?? "").trim().slice(0, 200);
  const bill = await Bill.findOneAndUpdate(
    { room: req.user.roomJoined, period, payments: { $elemMatch: { _id: paymentId, status: "PENDING" } } },
    {
      $set: {
        "payments.$.status": "REJECTED",
        "payments.$.resolvedAt": new Date(),
        "payments.$.resolvedBy": req.user._id,
        ...(note ? { "payments.$.note": note } : {}),
      },
    },
    { returnDocument: "after" },
  );
  if (!bill) return res.status(409).json({ message: "Khoản này không còn chờ xác nhận" });
  const payment = bill.payments.id(paymentId);

  await notify({
    users: [payment.user],
    room: bill.room,
    type: "FUND",
    message: `Thủ quỹ chưa nhận được ${vnd(payment.amount)} bạn báo đóng tiền ${periodLabel(period)}${note ? `: ${note}` : ""}`,
    link: "/thanh-toan",
    actor: req.user._id,
    self: `Bạn đã từ chối khoản báo đóng ${vnd(payment.amount)}`,
  });
  return res.json({ bill: await buildView(bill, req.user) });
}

// ======================================================================
//  Quỹ sinh hoạt: góp từng đợt nhỏ, hết thì gọi góp tiếp, dư thì để tháng sau
// ======================================================================
const MIN_TOPUP = 1_000;
const MAX_TOPUP = 10_000_000;

// POST /api/finance/bills/:period/topups { amount, note? } -> { bill }
// Thủ quỹ gọi góp quỹ sinh hoạt: mỗi người đang ở phòng góp `amount`. Có hiệu lực ngay (không cần chốt kỳ).
export async function createTopup(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;
  if (period !== currentPeriod()) return res.status(400).json({ message: "Chỉ gọi góp được cho tháng hiện tại" });
  const amount = Number(req.body?.amount);
  if (!Number.isInteger(amount) || amount < MIN_TOPUP || amount > MAX_TOPUP) {
    return res.status(400).json({ message: `Số tiền mỗi người góp từ ${vnd(MIN_TOPUP)} đến ${vnd(MAX_TOPUP)}` });
  }
  const note = String(req.body?.note ?? "").trim().slice(0, 100);

  const room = await Room.findById(req.user.roomJoined).select("listMember");
  const members = (room?.listMember || []).filter(Boolean);
  if (!members.length) return res.status(400).json({ message: "Phòng chưa có thành viên" });

  const bill = await getOrCreateBill(req.user.roomJoined, period);
  if (!bill.usesItems) return res.status(400).json({ message: "Kỳ cũ chưa chuyển sang cách mới, hãy gộp kỳ trước" });
  const round = topupItems(bill).length + 1;
  if (round > 10) return res.status(400).json({ message: "Tháng này đã gọi góp 10 đợt, không gọi thêm được" });
  let name = `Góp sinh hoạt đợt ${round}`;
  while (bill.items.some((i) => i.name.toLowerCase() === name.toLowerCase())) name += "*";
  bill.items.push({ name, amount, perPerson: true, variable: false, topup: true, members, addedAt: new Date(), ...(note ? { note } : {}) });
  await bill.save();

  const what = `${vnd(amount)}/người${note ? ` (${note})` : ""}`;
  await notifyRoom(bill.room, {
    type: "FUND",
    message: `Thủ quỹ ${req.user.fullName} gọi góp quỹ sinh hoạt đợt ${round}: ${what}. Vào Thanh toán để đóng`,
    self: `Bạn đã gọi góp quỹ sinh hoạt đợt ${round}: ${what}`,
    link: "/thanh-toan",
    actor: req.user._id,
  });
  return res.status(201).json({ bill: await buildView(bill, req.user) });
}

// PUT /api/finance/bills/:period/fund-credit { amount } -> { bill }
// Thủ quỹ dùng quỹ dư (quỹ sinh hoạt còn) để trừ bớt tiền nhà kỳ này. amount = 0 là bỏ trừ.
// Tiền thật không di chuyển: mọi người đóng ít đi, lúc trả chủ nhà phần thiếu lấy từ quỹ dư.
export async function saveFundCredit(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;
  const amount = Number(req.body?.amount);
  if (!Number.isInteger(amount) || amount < 0) return res.status(400).json({ message: "Số tiền trừ không hợp lệ" });

  const bill = await getOrCreateBill(req.user.roomJoined, period);
  if (!bill.usesItems) return res.status(400).json({ message: "Kỳ cũ chưa chuyển sang cách mới, hãy gộp kỳ trước" });
  if (await landlordView(bill)) return res.status(409).json({ message: "Kỳ này đã trả chủ nhà rồi, không trừ thêm được" });
  // Trừ quỹ dư làm đổi số mỗi người phải đóng: đã chốt thì khóa như các khoản tiền nhà
  if (bill.closedAt) return res.status(409).json({ message: lockedMessage(bill) });
  const shared = sum(rentItems(bill).filter((i) => !i.perPerson), (i) => i.amount);
  if (amount > shared) {
    return res.status(400).json({ message: `Chỉ trừ được tối đa bằng phần tiền nhà chung (${vnd(shared)})` });
  }
  // Được dùng: quỹ sinh hoạt còn + số đang trừ của chính kỳ này (số đó đang được giữ riêng)
  const living = await livingView(bill.room);
  const current = bill.fundCredit?.amount || 0;
  const available = Math.max(0, (living?.balance ?? 0) + current);
  if (amount > available) {
    return res.status(400).json({ message: `Quỹ dư hiện chỉ dùng được ${vnd(available)}` });
  }
  if (amount === current) return res.json({ bill: await buildView(bill, req.user) });

  bill.fundCredit = { amount, at: new Date(), byName: req.user.fullName };
  await bill.save();
  const fresh = await buildView(bill, req.user);
  const per = fresh.members.length ? Math.round(amount / fresh.members.length) : 0;
  await notifyRoom(bill.room, {
    type: "FUND",
    message: amount
      ? `Thủ quỹ ${req.user.fullName} dùng ${vnd(amount)} quỹ dư để giảm tiền nhà ${periodLabel(period)} (mỗi người bớt khoảng ${vnd(per)})`
      : `Thủ quỹ ${req.user.fullName} bỏ trừ quỹ dư vào tiền nhà ${periodLabel(period)}`,
    self: amount ? `Bạn đã dùng ${vnd(amount)} quỹ dư để giảm tiền nhà ${periodLabel(period)}` : `Bạn đã bỏ trừ quỹ dư vào tiền nhà ${periodLabel(period)}`,
    link: "/thanh-toan",
    actor: req.user._id,
  });
  return res.json({ bill: fresh });
}

// DELETE /api/finance/bills/:period/topups/:itemId { reason } -> { bill }
// Hủy một đợt góp (gọi nhầm). Ai đã góp thì tiền đó thành tiền dư, tự trừ vào lần đóng sau.
export async function deleteTopup(req, res) {
  if (!requireRoom(req, res, true)) return;
  const period = readPeriod(req, res);
  if (!period) return;
  const { itemId } = req.params;
  if (!mongoose.isValidObjectId(itemId)) return res.status(400).json({ message: "Mã không hợp lệ" });
  const reason = String(req.body?.reason ?? "").trim().slice(0, 200);
  if (!reason) return res.status(400).json({ message: "Hãy ghi lý do hủy đợt góp để cả phòng biết" });

  const bill = await Bill.findOne({ room: req.user.roomJoined, period });
  const item = bill?.items.id(itemId);
  if (!item?.topup) return res.status(404).json({ message: "Không tìm thấy đợt góp này" });
  const total = item.amount * (item.members || []).length;
  bill.items.pull(item._id);
  bill.changes.push({
    by: req.user._id,
    byName: req.user.fullName,
    reason,
    from: total,
    to: 0,
    summary: `Hủy ${item.name} (${vnd(item.amount)}/người)`,
  });
  await bill.save();
  await notifyRoom(bill.room, {
    type: "FUND",
    message: `Thủ quỹ ${req.user.fullName} đã hủy ${item.name.toLowerCase()} (${reason}). Ai đã góp thì được trừ vào lần đóng sau`,
    self: `Bạn đã hủy ${item.name.toLowerCase()}`,
    link: "/thanh-toan",
    actor: req.user._id,
  });
  return res.json({ bill: await buildView(bill, req.user) });
}

// PUT /api/finance/living-alert { amount } -> { living }
// Quỹ sinh hoạt dưới mức này thì trang Thanh toán nhắc thủ quỹ gọi góp thêm
export async function saveLivingAlert(req, res) {
  if (!requireRoom(req, res, true)) return;
  const amount = Number(req.body?.amount);
  if (!Number.isInteger(amount) || amount < 0 || amount > MAX_TOPUP) {
    return res.status(400).json({ message: "Mức nhắc không hợp lệ" });
  }
  await Room.updateOne({ _id: req.user.roomJoined }, { $set: { livingAlert: amount } });
  return res.json({ living: await livingView(req.user.roomJoined) });
}

// ======================================================================
//  Thủ quỹ trả tiền nhà cho chủ trọ (kèm hóa đơn để cả phòng xem)
// ======================================================================
// POST /api/finance/bills/:period/landlord { amount, image, note? } -> { bill, fundBalance }
// Ghi một khoản chi "Tiền nhà", luôn trả từ quỹ.
export async function payLandlord(req, res) {
  if (!requireRoom(req, res, true)) return;
  const user = req.user;
  const period = readPeriod(req, res);
  if (!period) return;

  const amount = Number(req.body?.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000) {
    return res.status(400).json({ message: "Số tiền đã trả chủ nhà không hợp lệ" });
  }
  // Bản web cũ còn mở có thể vẫn gửi "tiền túi": từ chối để không trừ nhầm quỹ
  if (String(req.body?.source ?? "").toUpperCase() === "MEMBER") {
    return res.status(400).json({ message: "Tiền nhà chỉ trả từ quỹ. Hãy tải lại trang" });
  }
  const source = parseSource();
  const image = String(req.body?.image ?? "");
  if (!image) return res.status(400).json({ message: "Hãy chụp hóa đơn hoặc ảnh chuyển khoản để cả phòng xem" });
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(image) && !isStoredUrl(image)) {
    return res.status(400).json({ message: "Ảnh hóa đơn không hợp lệ" });
  }
  if (image.length > 900_000) return res.status(400).json({ message: "Ảnh hóa đơn quá lớn, hãy chụp lại" });
  const note = String(req.body?.note ?? "").trim().slice(0, 200);

  const bill = await Bill.findOne({ room: user.roomJoined, period });
  if (!bill?.usesItems || !rentItems(bill).length) return res.status(400).json({ message: "Kỳ này chưa có khoản tiền nhà nào" });
  if (!bill.closedAt) return res.status(400).json({ message: "Hãy chốt và gửi tiền nhà kỳ này trước khi ghi trả chủ nhà" });
  if (await landlordView(bill)) return res.status(409).json({ message: "Kỳ này đã ghi trả chủ nhà rồi" });

  const title = `Trả chủ nhà tiền nhà ${periodLabel(period)}`.slice(0, 100);
  const receiptImage = await storeReceipt(image, user.roomJoined);
  const base = {
    room: user.roomJoined,
    title,
    amount,
    category: "Tiền nhà",
    date: new Date(),
    source,
    note,
    store: "Chủ nhà",
    receiptImage,
    hasReceipt: true,
    createdBy: user._id,
  };

  let expense;
  const room = await changeFund(user.roomJoined, source, -amount);
  if (!room) {
    const r = await Room.findById(user.roomJoined).select("fundBalance").lean();
    const have = r?.fundBalance ?? 0;
    return res.status(409).json({
      message: `Quỹ chỉ còn ${vnd(have)}, chưa đủ ${vnd(amount)}.`,
    });
  }
  let tx = null;
  try {
    tx = await Transaction.create({ room: room._id, type: "OUT", amount, source, description: title, createdBy: user._id });
    expense = await Expense.create({ ...base, transaction: tx._id });
    await Room.updateOne({ _id: room._id }, { $push: { transactionHistory: tx._id } });
  } catch (err) {
    await changeFund(room._id, source, amount);
    if (tx) await Transaction.deleteOne({ _id: tx._id });
    if (expense) await Expense.deleteOne({ _id: expense._id });
    throw err;
  }
  const fundBalance = room.fundBalance;

  // Chỉ một lần cho mỗi kỳ (hai lần bấm cùng lúc: lần sau hoàn lại)
  const claimed = await Bill.findOneAndUpdate(
    { _id: bill._id, $or: [{ "landlord.expense": null }, { "landlord.expense": { $exists: false } }, { "landlord.expense": bill.landlord?.expense ?? null }] },
    { $set: { landlord: { expense: expense._id, amount, source, paidAt: new Date(), byName: user.fullName } } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    await changeFund(user.roomJoined, source, amount);
    if (expense.transaction) await Transaction.deleteOne({ _id: expense.transaction });
    await Expense.deleteOne({ _id: expense._id });
    return res.status(409).json({ message: "Kỳ này đã ghi trả chủ nhà rồi" });
  }

  await notifyRoom(user.roomJoined, {
    type: "FUND",
    message: `Thủ quỹ ${user.fullName} đã trả chủ nhà ${vnd(amount)} tiền nhà ${periodLabel(period)} (từ quỹ), kèm ảnh hóa đơn. Vào Thanh toán để xem`,
    self: `Bạn đã ghi trả chủ nhà ${vnd(amount)} tiền nhà ${periodLabel(period)}`,
    link: "/thanh-toan",
    actor: user._id,
  });
  return res.status(201).json({ bill: await buildView(claimed, user), fundBalance });
}

// GET /api/finance/bills/:period/landlord/proof -> { image }  (mọi người trong phòng xem được)
export async function getLandlordProof(req, res) {
  if (!requireRoom(req, res)) return;
  const period = readPeriod(req, res);
  if (!period) return;
  const bill = await Bill.findOne({ room: req.user.roomJoined, period }).select("landlord");
  const id = bill?.landlord?.expense;
  const e = id ? await Expense.findOne({ _id: id, deletedAt: null }).select("+receiptImage").lean() : null;
  if (!e?.receiptImage) return res.status(404).json({ message: "Kỳ này chưa có hóa đơn trả chủ nhà" });
  return res.json({ image: e.receiptImage });
}

// ======================================================================
//  Nhắc hạn tự động: gọi định kỳ từ server.js (chỉ nhắc kỳ đã chốt)
// ======================================================================
export async function sendDueReminders() {
  const today = todayVN();
  const until = new Date(`${today}T00:00:00Z`);
  until.setUTCDate(until.getUTCDate() + 7);
  const bills = await Bill.find({
    closedAt: { $ne: null },
    dueDate: { $gte: today, $lte: until.toISOString().slice(0, 10) },
    "reminders.0": { $exists: true },
  });

  for (const bill of bills) {
    const daysLeft = daysBetween(today, bill.dueDate);
    const key = `${bill.dueDate}:${daysLeft}`;
    if (!bill.reminders.includes(daysLeft) || bill.remindersSent.includes(key)) continue;

    // Đánh dấu trước để hai lần chạy chồng nhau không gửi trùng
    const claimed = await Bill.findOneAndUpdate(
      { _id: bill._id, remindersSent: { $ne: key } },
      { $push: { remindersSent: key } },
    );
    if (!claimed) continue;

    const view = await buildView(bill, null);
    const when = daysLeft === 0 ? "Hôm nay là hạn" : `Còn ${daysLeft} ngày tới hạn`;
    for (const m of view.members.filter((x) => x.remaining > 0)) {
      await notify({
        users: [m.userId],
        room: bill.room,
        type: "FUND",
        message: `${when} đóng tiền ${periodLabel(bill.period)}: bạn còn ${vnd(m.remaining)} cần đóng`,
        link: "/thanh-toan",
      });
    }
  }
}
