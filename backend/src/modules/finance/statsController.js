import mongoose from "mongoose";
import Room from "../room/roomModel.js";
import { billSummary, carryBefore, collectionHistory, livingView } from "./billController.js";
import Expense from "./expenseModel.js";
import Transaction from "./transactionModel.js";
import Bill from "./billModel.js";
import User from "../../models/User.js";

const TZ = "Asia/Ho_Chi_Minh";
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// Tháng hiện tại theo giờ Việt Nam, dạng "YYYY-MM"
const currentMonthVN = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ })
    .format(new Date())
    .slice(0, 7);

// Cộng/trừ n tháng cho "YYYY-MM"
function shiftMonth(month, n) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

// Mốc đầu tháng theo giờ Việt Nam (UTC+7)
const monthStart = (month) => new Date(`${month}-01T00:00:00+07:00`);

// Tổng tiền theo tháng của một collection: { "YYYY-MM": { amount, count } }
async function sumByMonth(Model, match, dateField, from, to) {
  const rows = await Model.aggregate([
    { $match: { ...match, [dateField]: { $gte: from, $lt: to } } },
    {
      $group: {
        _id: {
          $dateToString: { format: "%Y-%m", date: `$${dateField}`, timezone: TZ },
        },
        amount: { $sum: "$amount" },
        count: { $sum: 1 },
      },
    },
  ]);
  return Object.fromEntries(rows.map((r) => [r._id, r]));
}

// "Tiền điện" / "điện" / "Tien dien" -> "dien": gộp cùng một khoản qua các tháng
const itemKey = (name) =>
  String(name)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/^tien\s+/, "")
    .replace(/\s+/g, " ")
    .trim();

// Tiền nhà theo tháng (từ các kỳ thanh toán): từng khoản, tổng, mỗi người, các đợt góp sinh hoạt
//   -> { months: [{ month, closed, members, rentTotal, perPerson, topupPerPerson, items: { key: amount } }],
//        items: [{ key, name, variable, total, avg }] }
async function billHistory(roomId, monthsList, memberCountNow) {
  const bills = await Bill.find({ room: roomId, period: { $in: monthsList }, usesItems: true }).lean();
  const names = {};
  const months = monthsList.map((m) => {
    const b = bills.find((x) => x.period === m);
    if (!b) return { month: m, closed: false, members: 0, rentTotal: 0, perPerson: 0, topupPerPerson: 0, items: {} };
    const members = b.snapshot?.members?.length || memberCountNow || 1;
    const items = {};
    let rentTotal = 0;
    let topupPerPerson = 0;
    for (const i of b.items || []) {
      if (i.topup) {
        topupPerPerson += i.amount;
        continue;
      }
      const amount = i.perPerson ? i.amount * members : i.amount;
      const key = itemKey(i.name);
      if (!names[key]) names[key] = { key, name: i.name, variable: Boolean(i.variable) };
      if (i.variable) names[key].variable = true;
      items[key] = (items[key] || 0) + amount;
      rentTotal += amount;
    }
    return { month: m, closed: Boolean(b.closedAt), members, rentTotal, perPerson: Math.round(rentTotal / members), topupPerPerson, items };
  });
  const items = Object.values(names)
    .map((n) => {
      const values = months.map((m) => m.items[n.key]).filter((v) => v > 0);
      const total = values.reduce((s, v) => s + v, 0);
      return { ...n, total, avg: values.length ? Math.round(total / values.length) : 0 };
    })
    // Khoản thay đổi theo tháng (điện, nước) lên đầu, rồi khoản lớn
    .sort((a, b) => Number(b.variable) - Number(a.variable) || b.total - a.total);
  return { months, items };
}

// Theo từng thành viên trong khoảng: đã đóng vào quỹ bao nhiêu, đã trả trước giúp phòng bao nhiêu
async function memberHistory(roomId, monthsList, from, to, currentIds) {
  const bills = await Bill.find({ room: roomId, period: { $in: monthsList } }).select("payments").lean();
  const paid = {};
  for (const b of bills) {
    for (const p of b.payments || []) {
      if (p.status !== "CONFIRMED") continue;
      paid[String(p.user)] = (paid[String(p.user)] || 0) + p.amount;
    }
  }
  const pockets = await Expense.aggregate([
    { $match: { room: roomId, source: "MEMBER", deletedAt: null, approval: { $ne: "REJECTED" }, date: { $gte: from, $lt: to } } },
    { $group: { _id: "$createdBy", amount: { $sum: "$amount" }, count: { $sum: 1 } } },
  ]);
  const ids = [...new Set([...currentIds.map(String), ...Object.keys(paid), ...pockets.map((p) => String(p._id))])];
  const users = await User.find({ _id: { $in: ids } }).select("fullName").lean();
  return ids
    .map((id) => {
      const pk = pockets.find((p) => String(p._id) === id);
      return {
        userId: id,
        fullName: users.find((u) => String(u._id) === id)?.fullName || "Thành viên đã rời phòng",
        paid: paid[id] || 0,
        pocket: pk?.amount || 0,
        pocketCount: pk?.count || 0,
        current: currentIds.some((c) => String(c) === id),
      };
    })
    .sort((a, b) => b.paid + b.pocket - (a.paid + a.pocket));
}

// Dòng tiền thật của quỹ trong tháng + kiểm tra sổ sách:
//   cashflow: đầu kỳ + thu − chi từ quỹ ± điều chỉnh = cuối kỳ (theo giao dịch)
//   ledger:   tổng mọi giao dịch từ trước tới nay phải đúng bằng số dư quỹ hiện tại
//             Lệch = có tiền ra/vào mà không có giao dịch.
//   memberOwed: quỹ đang nợ thành viên (đóng dư + trả trước đã duyệt chưa trả lại), memberOwedCount: số người
async function cashflowOf(room, month, monthsList) {
  const txs = await Transaction.find({ room: room._id, voidedAt: null }).select("type amount source kind createdAt").lean();
  const signed = (t) => (t.type === "IN" ? t.amount : -t.amount);
  const from = monthStart(month);
  const to = new Date(Math.min(monthStart(shiftMonth(month, 1)).getTime(), Date.now()));
  const fundNow = room.fundBalance ?? 0;

  let ledger = 0; // tổng mọi giao dịch từ trước tới nay
  let after = 0; // thay đổi sau khi tháng kết thúc
  const flow = { income: 0, spent: 0, adjustments: 0 };
  for (const t of txs) {
    ledger += signed(t);
    if (t.createdAt >= to) after += signed(t);
    else if (t.createdAt >= from) {
      if (t.kind === "ADJUSTMENT") flow.adjustments += signed(t);
      else if (t.kind === "TRANSFER") continue; // chuyển tiền mặt <-> tài khoản: tổng quỹ không đổi
      else if (t.type === "IN") flow.income += t.amount;
      else flow.spent += t.amount;
    }
  }
  const closing = fundNow - after;
  const opening = closing - flow.income + flow.spent - flow.adjustments;

  // Quỹ đang nợ thành viên = tổng số dư DƯƠNG của từng người
  // (đóng dư + khoản trả trước đã duyệt mà chưa trả lại / chưa trừ)
  const balances = Object.values(await carryBefore(room._id, "9999-12"));
  const positives = balances.filter((v) => v > 0);
  const owed = { amount: positives.reduce((s, v) => s + v, 0), count: positives.length };


  // Số dư cuối mỗi tháng (đi ngược từ số dư hiện tại, nên vẫn đúng cả khi quỹ có số dư ban đầu không có giao dịch)
  // + thu / chi trong tháng. Chuyển tiền mặt <-> tài khoản không tính.
  const fundByMonth = (monthsList || []).map((m) => {
    const start = monthStart(m);
    const end = monthStart(shiftMonth(m, 1));
    let afterEnd = 0;
    const inMonth = { income: 0, spent: 0 };
    for (const t of txs) {
      if (t.createdAt >= end) afterEnd += signed(t);
      else if (t.createdAt >= start && t.kind !== "TRANSFER") {
        if (t.type === "IN") inMonth.income += t.amount;
        else inMonth.spent += t.amount;
      }
    }
    return { month: m, closing: fundNow - afterEnd, ...inMonth };
  });

  return {
    fundByMonth,
    cashflow: {
      opening,
      ...flow,
      closing,
      memberOwed: owed?.amount ?? 0,
      memberOwedCount: owed?.count ?? 0,
    },
    ledger: {
      // Một quỹ: tổng mọi giao dịch phải đúng bằng số dư quỹ
      ok: ledger === fundNow,
      balance: fundNow,
      fromTransactions: ledger,
    },
  };
}

// GET /api/finance/stats?month=YYYY-MM&months=6
// -> { month, fundBalance, summary, byMonth, byCategory, byCategoryRange, collection }
// byCategory: chi theo danh mục của tháng `month`; byCategoryRange: của cả `months` tháng
// Mọi thành viên trong phòng đều xem được
export async function getStats(req, res) {
  const user = req.user;
  if (!user.roomJoined) {
    return res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
  }

  const month = req.query.month ? String(req.query.month) : currentMonthVN();
  const months = req.query.months ? Number(req.query.months) : 6;
  if (!MONTH_RE.test(month)) {
    return res.status(400).json({ message: "Tháng không hợp lệ (YYYY-MM)" });
  }
  if (!Number.isInteger(months) || months < 1 || months > 12) {
    return res.status(400).json({ message: "Số tháng phải từ 1 đến 12" });
  }

  const room = await Room.findById(user.roomJoined).select("fundBalance listMember");
  if (!room) return res.status(404).json({ message: "Không tìm thấy phòng" });
  const roomId = new mongoose.Types.ObjectId(String(room._id));

  const firstMonth = shiftMonth(month, -(months - 1));
  const rangeFrom = monthStart(firstMonth);
  const rangeTo = monthStart(shiftMonth(month, 1));
  const thisFrom = monthStart(month);

  // Thu = giao dịch IN (xác nhận đóng tiền), theo ngày ghi nhận.
  // Chi = khoản chi, theo ngày chi thực tế.
  const [incomeMap, expenseMap, categories, categoriesRange, bill] = await Promise.all([
    sumByMonth(
      Transaction,
      // Điều chỉnh số dư và chuyển tiền mặt/tài khoản không phải tiền thu
      { room: roomId, type: "IN", kind: { $nin: ["ADJUSTMENT", "TRANSFER"] }, voidedAt: null },
      "createdAt",
      rangeFrom,
      rangeTo,
    ),
    sumByMonth(Expense, { room: roomId, deletedAt: null, approval: { $ne: "REJECTED" } }, "date", rangeFrom, rangeTo),
    Expense.aggregate([
      { $match: { room: roomId, deletedAt: null, approval: { $ne: "REJECTED" }, date: { $gte: thisFrom, $lt: rangeTo } } },
      { $group: { _id: "$category", amount: { $sum: "$amount" }, count: { $sum: 1 } } },
      { $sort: { amount: -1 } },
    ]),
    // Chi theo danh mục trong CẢ khoảng thời gian (cho biểu đồ cơ cấu chi của trang Thống kê)
    Expense.aggregate([
      { $match: { room: roomId, deletedAt: null, approval: { $ne: "REJECTED" }, date: { $gte: rangeFrom, $lt: rangeTo } } },
      { $group: { _id: "$category", amount: { $sum: "$amount" }, count: { $sum: 1 } } },
      { $sort: { amount: -1 } },
    ]),
    // Tiến độ thu của kỳ thanh toán tháng đang xem (trang Thanh toán)
    billSummary(roomId, user, month),
  ]);
  const monthsList = Array.from({ length: months }, (_, i) => shiftMonth(firstMonth, i));
  const prevFrom = monthStart(shiftMonth(month, -1));
  const [rent, members, categoriesPrev, topExpenses, livingByMonth, categoryMonthRows] = await Promise.all([
    billHistory(roomId, monthsList, (room.listMember || []).length),
    memberHistory(roomId, monthsList, rangeFrom, rangeTo, room.listMember || []),
    Expense.aggregate([
      { $match: { room: roomId, deletedAt: null, approval: { $ne: "REJECTED" }, date: { $gte: prevFrom, $lt: thisFrom } } },
      { $group: { _id: "$category", amount: { $sum: "$amount" }, count: { $sum: 1 } } },
    ]),
    Expense.find({ room: roomId, deletedAt: null, approval: { $ne: "REJECTED" }, date: { $gte: rangeFrom, $lt: rangeTo } })
      .sort({ amount: -1 })
      .limit(5)
      .populate("createdBy", "fullName")
      .select("title amount category date createdBy source")
      .lean(),
    // Chi sinh hoạt (mọi khoản chi trừ tiền nhà trả chủ trọ) theo tháng
    sumByMonth(Expense, { room: roomId, deletedAt: null, approval: { $ne: "REJECTED" }, category: { $ne: "Tiền nhà" } }, "date", rangeFrom, rangeTo),
    // Chi theo danh mục của TỪNG tháng (để chọn 2 tháng bất kỳ so với nhau)
    Expense.aggregate([
      { $match: { room: roomId, deletedAt: null, approval: { $ne: "REJECTED" }, date: { $gte: rangeFrom, $lt: rangeTo } } },
      {
        $group: {
          _id: { month: { $dateToString: { format: "%Y-%m", date: "$date", timezone: TZ } }, category: "$category" },
          amount: { $sum: "$amount" },
        },
      },
    ]),
  ]);
  const categoriesByMonth = {};
  for (const r of categoryMonthRows) {
    const m = (categoriesByMonth[r._id.month] ||= {});
    const c = r._id.category || "Khác";
    m[c] = (m[c] || 0) + r.amount;
  }

  const byMonth = Array.from({ length: months }, (_, i) => {
    const m = shiftMonth(firstMonth, i);
    return {
      month: m,
      income: incomeMap[m]?.amount ?? 0,
      expense: expenseMap[m]?.amount ?? 0,
      living: livingByMonth[m]?.amount ?? 0,
      categories: categoriesByMonth[m] || {},
    };
  });

  const income = incomeMap[month]?.amount ?? 0;
  const expense = expenseMap[month]?.amount ?? 0;
  const [{ cashflow, ledger, fundByMonth }, collection, breakdown] = await Promise.all([
    cashflowOf(room, month, monthsList),
    collectionHistory(room._id, monthsList, user),
    livingView(room._id),
  ]);


  return res.json({
    month,
    fundBalance: room.fundBalance,
    summary: {
      income,
      expense,
      net: income - expense,
      incomeCount: incomeMap[month]?.count ?? 0,
      expenseCount: expenseMap[month]?.count ?? 0,
    },
    byMonth,
    byCategory: categories.map((c) => ({
      category: c._id,
      amount: c.amount,
      count: c.count,
    })),
    byCategoryRange: categoriesRange.map((c) => ({
      category: c._id || "Khác",
      amount: c.amount,
      count: c.count,
    })),
    cashflow,
    ledger,
    // Số dư quỹ cuối mỗi tháng (tháng này: tới hiện tại) và quỹ đang chia thành mấy phần
    fundByMonth,
    fundParts: breakdown ? { rentHeld: breakdown.rentHeld, memberOwed: breakdown.memberOwed, living: breakdown.balance } : null,
    // Tình hình đóng tiền từng tháng: ai đúng hạn / trễ / còn thiếu
    collectionByMonth: collection,
    // Tiền nhà từng tháng (so sánh điện, nước, phòng...) và đợt góp sinh hoạt
    rent,
    // So với tháng trước theo danh mục chi
    categoryCompare: (() => {
      const keys = [...new Set([...categories.map((c) => c._id || "Khác"), ...categoriesPrev.map((c) => c._id || "Khác")])];
      return keys
        .map((k) => ({
          category: k,
          current: categories.find((c) => (c._id || "Khác") === k)?.amount ?? 0,
          previous: categoriesPrev.find((c) => (c._id || "Khác") === k)?.amount ?? 0,
        }))
        .sort((a, b) => b.current - a.current || b.previous - a.previous);
    })(),
    topExpenses: topExpenses.map((e) => ({
      id: String(e._id),
      title: e.title,
      amount: e.amount,
      category: e.category,
      date: e.date,
      by: e.createdBy?.fullName || "",
      source: e.source,
    })),
    members,
    collection: {
      expected: bill.feeTotal,
      collected: bill.collected,
      pending: bill.pending,
      paid: bill.paidMembers,
      total: bill.memberCount,
    },
  });
}
