// Test API thật: chạy app Express với MongoDB tạm (replica set 1 nút, để thao tác tiền chạy trong transaction).
// Chạy: npm test. Lần đầu mongodb-memory-server tự tải MongoDB về ~/.cache/mongodb-binaries.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryReplSet } from "mongodb-memory-server";

process.env.JWT_SECRET ||= "test-only-secret";
process.env.CLIENT_URL ||= "http://localhost:5173";
// Không gọi AI thật trong test: không có khóa Claude, Ollama trỏ vào cổng không có gì chạy
delete process.env.ANTHROPIC_API_KEY;
process.env.OLLAMA_URL = "http://127.0.0.1:9";

const { default: mongoose } = await import("mongoose");
const { default: jwt } = await import("jsonwebtoken");
const { default: bcrypt } = await import("bcryptjs");
const { default: app } = await import("../src/app.js");
const { payCode } = await import("../src/modules/finance/payCode.js");

let mongo;
let server;
let API;
const db = () => mongoose.connection.db;

// Kỳ hiện tại theo giờ Việt Nam
const vnNow = () => new Date(Date.now() + 7 * 3600e3);
const P = vnNow().toISOString().slice(0, 7);

const people = {
  khoa: ["Trần Minh Khoa", "khoa.test@example.com", "khoatest"],
  ha: ["Lê Thu Hà", "ha.test@example.com", "hatest"],
  bao: ["Phạm Quốc Bảo", "bao.test@example.com", "baotest"],
  anh: ["Võ Ngọc Anh", "anh.test@example.com", "anhtest"],
};
const PASSWORD = "mat-khau-thu-cho-test";
const users = {};
let room;

const tokenOf = (who) => jwt.sign({ id: String(users[who]._id), at: Date.now() }, process.env.JWT_SECRET, { expiresIn: "1h" });

async function call(method, path, { as, body, headers = {}, cookie } = {}) {
  const h = { "Content-Type": "application/json", ...headers };
  if (cookie) h.Cookie = cookie;
  else if (as) h.Cookie = `token=${tokenOf(as)}`;
  const r = await fetch(API + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null);
  return { status: r.status, body: j };
}
async function ok(method, path, opts) {
  const r = await call(method, path, opts);
  assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}
const fund = async () => (await db().collection("rooms").findOne({ _id: room._id })).fundBalance;
const bill = () => db().collection("bills").findOne({ room: room._id, period: P });

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(mongo.getUri("unitas"));
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  API = `http://127.0.0.1:${server.address().port}/api`;

  // Dữ liệu mẫu: 4 người, một phòng, kỳ tháng này đã chốt, Khoa và Hà đã đóng đủ, Bảo báo đóng chờ xác nhận
  const hash = await bcrypt.hash(PASSWORD, 4);
  for (const [key, [fullName, email, username]] of Object.entries(people)) {
    const { insertedId } = await db().collection("users").insertOne({
      fullName, email, username, phone: "0900000000", password: hash, avatar: "", roomJoined: null,
      roleInRoom: "NONE", showRoomActivity: true, createdAt: new Date(), updatedAt: new Date(),
    });
    users[key] = { _id: insertedId };
  }
  const created = await ok("POST", "/rooms", { as: "khoa", body: { roomName: "Phòng test" } });
  room = { ...created.room, _id: new mongoose.Types.ObjectId(created.room._id) };
  for (const who of ["ha", "bao", "anh"]) {
    await ok("POST", "/rooms/join", { as: who, body: { inviteCode: created.room.inviteCode } });
    await ok("POST", `/rooms/${room._id}/requests/${users[who]._id}/approve`, { as: "khoa" });
  }
  await ok("PUT", `/finance/bills/${P}/items`, { as: "khoa", body: { items: [
    { name: "Tiền phòng", amount: 3_600_000 },
    { name: "Điện", amount: 520_000, variable: true },
    { name: "Nước", amount: 180_000, variable: true },
    { name: "Internet", amount: 200_000 },
    { name: "Quỹ sinh hoạt", amount: 300_000, perPerson: true },
  ] } });
  await ok("PUT", `/finance/bills/${P}/schedule`, { as: "khoa", body: { dueDate: `${P}-28`, reminders: [1, 0], repeatMonthly: false } });
  await ok("POST", `/finance/bills/${P}/close`, { as: "khoa", body: {} });
  await ok("POST", `/finance/bills/${P}/payments`, { as: "khoa", body: { amount: 1_425_000, source: "ACCOUNT" } });
  await ok("POST", `/finance/bills/${P}/payments`, { as: "ha", body: { amount: 1_425_000, source: "ACCOUNT" } });
  const haPay = (await bill()).payments.find((p) => String(p.user) === String(users.ha._id));
  await ok("POST", `/finance/bills/${P}/payments/${haPay._id}/confirm`, { as: "khoa", body: { amount: 1_425_000, source: "ACCOUNT" } });
  await ok("POST", `/finance/bills/${P}/payments`, { as: "bao", body: { amount: 1_425_000, source: "ACCOUNT" } });
});

after(async () => {
  await new Promise((r) => server?.close(r));
  await mongoose.disconnect();
  await mongo?.stop();
});

test("dữ liệu mẫu: kỳ chốt chia đều, mỗi người 1.425.000 đ, quỹ có 2.850.000 đ", async () => {
  const b = await bill();
  assert.ok(b.closedAt, "kỳ phải đã chốt");
  assert.equal(await fund(), 2_850_000);
});


test("TC-CARRY-01: số dư chuyển sang kỳ sau = đã đóng được xác nhận − phần phải đóng", async () => {
  const { carryBefore } = await import("../src/modules/finance/billController.js");
  const [y, m] = P.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  const of = (bal, who) => bal[String(users[who]._id)] || 0;
  const now = await carryBefore(room._id, P);
  assert.deepEqual(["khoa", "ha", "bao", "anh"].map((w) => of(now, w)), [0, 0, 0, 0], "chưa có kỳ nào trước kỳ này");
  const after = await carryBefore(room._id, next);
  assert.equal(of(after, "khoa"), 0, "thủ quỹ tự đóng đủ");
  assert.equal(of(after, "ha"), 0, "đã đóng đủ, thủ quỹ đã xác nhận");
  assert.equal(of(after, "bao"), -1_425_000, "báo đóng nhưng chưa xác nhận thì vẫn là nợ");
  assert.equal(of(after, "anh"), -1_425_000, "chưa đóng");
});

// ---------- Xác thực và phân quyền ----------
test("TC-SEC-01: gọi API khi chưa đăng nhập -> 401", async () => {
  assert.equal((await call("GET", "/rooms/me")).status, 401);
});

test("TC-SEC-02: JWT ký bằng khóa khác -> 401", async () => {
  const fake = jwt.sign({ id: String(users.khoa._id), at: Date.now() }, "khoa-sai");
  assert.equal((await call("GET", "/rooms/me", { cookie: `token=${fake}` })).status, 401);
});

test("TC-SEC-03: thành viên đổi mức nhắc quỹ sinh hoạt -> 403", async () => {
  assert.equal((await call("PUT", "/finance/living-alert", { as: "bao", body: { amount: 50_000 } })).status, 403);
});

test("TC-SEC-04: thành viên gọi góp quỹ sinh hoạt -> 403", async () => {
  assert.equal((await call("POST", `/finance/bills/${P}/topups`, { as: "bao", body: { amount: 50_000 } })).status, 403);
});

// ---------- Quỹ và khoản chi ----------
test("TC-FUND-01: thành viên chi thẳng từ quỹ -> 403, quỹ giữ nguyên", async () => {
  const f0 = await fund();
  const r = await call("POST", "/finance/expenses", { as: "ha", body: { title: "Mua chổi", amount: 30_000, source: "ACCOUNT" } });
  assert.equal(r.status, 403);
  assert.equal(await fund(), f0);
});

test("TC-VAL-01, TC-VAL-02: số tiền 0 hoặc 2 tỷ -> 400", async () => {
  assert.equal((await call("POST", "/finance/expenses", { as: "khoa", body: { title: "Sai", amount: 0 } })).status, 400);
  assert.equal((await call("POST", "/finance/expenses", { as: "khoa", body: { title: "Quá lớn", amount: 2_000_000_000 } })).status, 400);
});

test("TC-FUND-02: chi vượt số dư -> 409, quỹ giữ nguyên", async () => {
  const f0 = await fund();
  const r = await call("POST", "/finance/expenses", { as: "khoa", body: { title: "Vượt quỹ", amount: f0 + 1000, source: "ACCOUNT" } });
  assert.equal(r.status, 409);
  assert.equal(await fund(), f0);
});

test("TC-FUND-03..05: chi, xóa mềm rồi khôi phục khoản chi", async () => {
  const f0 = await fund();
  const r = await ok("POST", "/finance/expenses", { as: "khoa", body: { title: "Nước rửa chén", amount: 25_000, category: "Đồ dùng chung", source: "ACCOUNT" } });
  const id = r.expense._id;
  assert.equal(await fund(), f0 - 25_000);

  await ok("DELETE", `/finance/expenses/${id}`, { as: "khoa" });
  assert.equal(await fund(), f0);
  const saved = await db().collection("expenses").findOne({ _id: new mongoose.Types.ObjectId(id) });
  assert.ok(saved?.deletedAt, "xóa mềm: bản ghi còn và có deletedAt");

  await ok("POST", `/finance/expenses/${id}/restore`, { as: "khoa" });
  assert.equal(await fund(), f0 - 25_000);
  await ok("DELETE", `/finance/expenses/${id}`, { as: "khoa" });
});

test("TC-FUND-06: hai lệnh chi cùng lúc vượt số dư -> đúng một lệnh thành công", async () => {
  const f0 = await fund();
  const big = Math.floor(f0 * 0.6);
  const rs = await Promise.all([1, 2].map((i) =>
    call("POST", "/finance/expenses", { as: "khoa", body: { title: `Song song ${i}`, amount: big, source: "ACCOUNT" } })));
  const won = rs.filter((r) => r.status === 201);
  assert.equal(won.length, 1, `trạng thái: ${rs.map((r) => r.status)}`);
  assert.equal(await fund(), f0 - big);
  await ok("DELETE", `/finance/expenses/${won[0].body.expense._id}`, { as: "khoa" });
  assert.equal(await fund(), f0);
});

// ---------- Xác nhận đóng tiền ----------
test("TC-PAY-01..03: xác nhận theo số thực nhận, không xác nhận hai lần", async () => {
  const pend = (await bill()).payments.find((p) => p.status === "PENDING");
  assert.ok(pend, "phải có lần đóng đang chờ của Bảo");
  const path = `/finance/bills/${P}/payments/${pend._id}/confirm`;

  assert.equal((await call("POST", path, { as: "ha", body: { amount: pend.amount } })).status, 403);

  const f0 = await fund();
  await ok("POST", path, { as: "khoa", body: { amount: 1_000_000 } });
  const done = (await bill()).payments.find((p) => String(p._id) === String(pend._id));
  assert.equal(done.status, "CONFIRMED");
  assert.equal(await fund(), f0 + 1_000_000);

  assert.equal((await call("POST", path, { as: "khoa", body: { amount: 1_000_000 } })).status, 409);
  assert.equal(await fund(), f0 + 1_000_000);
});

// ---------- SePay ----------
test("TC-SEPAY-01..06: webhook SePay tự xác nhận, chống ghi trùng", async () => {
  await ok("PATCH", "/auth/me", { as: "khoa", body: { bank: { bin: "970436", account: "0011223344", holder: "TRAN MINH KHOA" } } });
  const KEY = "khoa-test-cuc-bo-1234567890";
  await ok("PUT", "/finance/sepay", { as: "khoa", body: { key: KEY } });
  const stored = await db().collection("rooms").findOne({ _id: room._id });
  assert.equal(stored.sepay.keyHash.length, 64);
  assert.ok(!JSON.stringify(stored).includes(KEY), "không lưu khóa gốc");

  const code = payCode(String(room._id), String(users.anh._id));
  const at = vnNow().toISOString().slice(0, 19).replace("T", " ");
  const tx = { transferType: "in", accountNumber: "0011223344", transferAmount: 1_425_000, content: `VO NGOC ANH CHUYEN TIEN ${code} FT01`, transactionDate: at, referenceCode: "FT0001" };
  const hook = (body, key = KEY) => call("POST", `/sepay/webhook/${room._id}`, { body, headers: { Authorization: `Apikey ${key}` } });
  const anhPays = async () => (await bill()).payments.filter((p) => String(p.user) === String(users.anh._id));

  assert.equal((await hook(tx, "khoa-sai-00000000000000")).status, 401);

  const f0 = await fund();
  assert.equal((await hook(tx)).status, 200);
  let pays = await anhPays();
  assert.equal(pays.length, 1);
  assert.equal(pays[0].status, "CONFIRMED");
  assert.equal(await fund(), f0 + 1_425_000);

  await hook(tx);
  assert.equal((await anhPays()).length, 1, "gửi lại không ghi lần hai");
  assert.equal(await fund(), f0 + 1_425_000);

  await hook({ ...tx, content: "CHUYEN TIEN PHONG", referenceCode: "FT0002", transferAmount: 200_000 });
  const noCode = await db().collection("banktransactions").findOne({ content: "CHUYEN TIEN PHONG" });
  assert.equal(noCode?.status, "UNMATCHED");
  assert.equal(await fund(), f0 + 1_425_000);

  await hook({ ...tx, accountNumber: "9999999999", referenceCode: "FT0003" });
  assert.ok((await db().collection("rooms").findOne({ _id: room._id })).sepay.lastIssue, "có cảnh báo sai tài khoản");
  assert.equal(await fund(), f0 + 1_425_000);
});

// ---------- SePay: thủ quỹ xử lý tay giao dịch không khớp ----------
test("TC-SEPAY-07..09: xem trạng thái, gán giao dịch thiếu mã cho thành viên, tắt tự xác nhận", async () => {
  assert.equal((await call("GET", "/finance/sepay", { as: "ha" })).status, 403);
  const st = await ok("GET", "/finance/sepay", { as: "khoa" });
  assert.equal(st.connected, true);
  const tx = st.unmatched.find((t) => t.content === "CHUYEN TIEN PHONG");
  assert.ok(tx, "giao dịch thiếu mã phải nằm trong danh sách chờ xử lý");

  const f0 = await fund();
  assert.equal((await call("POST", `/finance/sepay/tx/${tx._id}`, { as: "khoa", body: { userId: String(new mongoose.Types.ObjectId()) } })).status, 400);
  await ok("POST", `/finance/sepay/tx/${tx._id}`, { as: "khoa", body: { userId: String(users.bao._id) } });
  assert.equal(await fund(), f0 + 200_000);
  assert.equal((await call("POST", `/finance/sepay/tx/${tx._id}`, { as: "khoa", body: { userId: String(users.bao._id) } })).status, 409, "xử lý rồi thì không xử lý lại");

  assert.equal((await call("POST", "/finance/sepay/sync", { as: "khoa" })).status, 400, "chưa cài khóa đọc lịch sử thì không quét được");
  const off = await ok("DELETE", "/finance/sepay", { as: "khoa" });
  assert.equal(off.connected, false);
});

// ---------- Từ chối khoản báo đóng ----------
test("TC-PAY-04: thủ quỹ từ chối khoản báo đóng chưa nhận được, quỹ giữ nguyên", async () => {
  await ok("POST", `/finance/bills/${P}/payments`, { as: "bao", body: { amount: 225_000, source: "ACCOUNT" } });
  const pend = (await bill()).payments.find((p) => p.status === "PENDING" && p.amount === 225_000);
  const f0 = await fund();
  const path = `/finance/bills/${P}/payments/${pend._id}/reject`;
  assert.equal((await call("POST", path, { as: "bao", body: {} })).status, 403);
  await ok("POST", path, { as: "khoa", body: { note: "Chưa thấy tiền về" } });
  const done = (await bill()).payments.find((p) => String(p._id) === String(pend._id));
  assert.equal(done.status, "REJECTED");
  assert.equal(await fund(), f0);
  assert.equal((await call("POST", path, { as: "khoa", body: {} })).status, 409);
});

// ---------- Quỹ sinh hoạt: gọi góp, hủy đợt góp ----------
test("TC-LIV-01..03: gọi góp quỹ sinh hoạt rồi hủy đợt góp", async () => {
  assert.equal((await call("POST", `/finance/bills/${P}/topups`, { as: "khoa", body: { amount: 500 } })).status, 400, "dưới 1.000 đ");
  const next = new Date(Date.now() + 7 * 3600e3);
  next.setUTCMonth(next.getUTCMonth() + 1, 1);
  assert.equal((await call("POST", `/finance/bills/${next.toISOString().slice(0, 7)}/topups`, { as: "khoa", body: { amount: 50_000 } })).status, 400, "chỉ gọi góp tháng hiện tại");

  await ok("POST", `/finance/bills/${P}/topups`, { as: "khoa", body: { amount: 50_000, note: "mua gạo" } });
  const item = (await bill()).items.find((i) => i.topup);
  assert.equal(item.amount, 50_000);
  assert.equal(item.members.length, 4, "mỗi người đang ở phòng góp 50.000 đ");

  const path = `/finance/bills/${P}/topups/${item._id}`;
  assert.equal((await call("DELETE", path, { as: "khoa", body: {} })).status, 400, "hủy phải có lý do");
  await ok("DELETE", path, { as: "khoa", body: { reason: "Gọi nhầm" } });
  assert.ok(!(await bill()).items.some((i) => i.topup));
  assert.equal((await call("DELETE", path, { as: "khoa", body: { reason: "Lần hai" } })).status, 404);

  await ok("PUT", "/finance/living-alert", { as: "khoa", body: { amount: 100_000 } });
  assert.equal((await call("PUT", "/finance/living-alert", { as: "khoa", body: { amount: -1 } })).status, 400);
});

// ---------- Kỳ tháng sau: chia thủ công, trừ quỹ dư, chốt và mở lại, quét phiếu thu ----------
test("TC-BILL-01..07: kỳ mới từ nhập khoản đến chốt, mở lại", async () => {
  const d = new Date(Date.now() + 7 * 3600e3);
  d.setUTCMonth(d.getUTCMonth() + 1, 1);
  const P2 = d.toISOString().slice(0, 7);
  const base = `/finance/bills/${P2}`;

  assert.equal((await call("PUT", "/finance/bills/2026-13/items", { as: "khoa", body: { items: [] } })).status, 400, "kỳ sai định dạng");
  await ok("PUT", `${base}/items`, { as: "khoa", body: { items: [
    { name: "Tiền phòng", amount: 3_600_000 },
    { name: "Điện", amount: 0, variable: true },
  ] } });
  assert.equal((await call("POST", `${base}/close`, { as: "khoa", body: {} })).status, 400, "còn khoản điện chưa nhập");

  // Quét phiếu thu khi máy chủ không có AI: tách khoản từ chữ điện thoại đã đọc
  const scan = await ok("POST", `${base}/scan`, { as: "khoa", body: {
    image: "data:image/png;base64,iVBORw0KGgo=",
    text: "PHIẾU THU TIỀN PHÒNG\nTiền phòng: 3.600.000\nTiền điện (1250 -> 1370): 420.000\nTổng cộng: 4.020.000",
  } });
  assert.equal(scan.engine, "ocr");
  assert.deepEqual(scan.items.map((i) => [i.name, i.amount, i.variable]), [["Tiền phòng", 3_600_000, false], ["Tiền điện", 420_000, true]]);
  assert.equal(scan.total, 4_020_000);
  assert.equal((await call("POST", `${base}/scan`, { as: "khoa", body: { image: "khong-phai-anh" } })).status, 400);

  await ok("PUT", `${base}/items`, { as: "khoa", body: { items: [
    { name: "Tiền phòng", amount: 3_600_000 },
    { name: "Điện", amount: 420_000, variable: true },
  ] } });

  // Chia thủ công: tổng phải bằng tổng khoản chung
  const ids = ["khoa", "ha", "bao", "anh"].map((w) => String(users[w]._id));
  const wrong = ids.map((userId) => ({ userId, amount: 1_000_000 }));
  assert.equal((await call("PUT", `${base}/split`, { as: "khoa", body: { splitMode: "manual", shares: wrong } })).status, 400);
  const right = ids.map((userId, i) => ({ userId, amount: i === 0 ? 1_020_000 : 1_000_000 }));
  await ok("PUT", `${base}/split`, { as: "khoa", body: { splitMode: "manual", shares: right } });
  await ok("PUT", `${base}/split`, { as: "khoa", body: { splitMode: "equal" } });

  // Trừ quỹ dư vào tiền nhà: không vượt phần tiền nhà chung, bỏ trừ bằng 0
  assert.equal((await call("PUT", `${base}/fund-credit`, { as: "khoa", body: { amount: 5_000_000 } })).status, 400);
  const { living } = await ok("PUT", "/finance/living-alert", { as: "khoa", body: { amount: 100_000 } });
  const spare = living?.balance ?? 0;
  if (spare >= 1_000) {
    await ok("PUT", `${base}/fund-credit`, { as: "khoa", body: { amount: 1_000 } });
    assert.equal((await db().collection("bills").findOne({ room: room._id, period: P2 })).fundCredit.amount, 1_000);
  } else {
    const r = await call("PUT", `${base}/fund-credit`, { as: "khoa", body: { amount: spare + 1_000 } });
    assert.equal(r.status, 400, "không trừ quá số quỹ dư đang có");
    assert.match(r.body.message, /Quỹ dư hiện chỉ dùng được/);
  }
  await ok("PUT", `${base}/fund-credit`, { as: "khoa", body: { amount: 0 } });

  await ok("POST", `${base}/close`, { as: "khoa", body: {} });
  assert.equal((await call("POST", `${base}/close`, { as: "khoa", body: {} })).status, 409, "không chốt hai lần");
  assert.equal((await call("PUT", `${base}/fund-credit`, { as: "khoa", body: { amount: 1_000 } })).status, 409, "đã chốt thì khóa");
  assert.equal((await call("PUT", `${base}/split`, { as: "khoa", body: { splitMode: "equal", reason: "thử" } })).status, 409);

  assert.equal((await call("POST", `${base}/reopen`, { as: "khoa", body: {} })).status, 400, "mở lại phải có lý do");
  assert.equal((await call("POST", `${base}/reopen`, { as: "ha", body: { reason: "x" } })).status, 403);
  await ok("POST", `${base}/reopen`, { as: "khoa", body: { reason: "Chủ nhà báo sai tiền điện" } });
  const reopened = await db().collection("bills").findOne({ room: room._id, period: P2 });
  assert.equal(reopened.closedAt, null);
  assert.equal(reopened.changes.at(-1).reason, "Chủ nhà báo sai tiền điện");
  assert.equal((await call("POST", `${base}/reopen`, { as: "khoa", body: { reason: "lần hai" } })).status, 409, "chưa chốt thì không mở lại");

  // Kỳ tháng này đã có người đóng: không mở lại được
  assert.equal((await call("POST", `/finance/bills/${P}/reopen`, { as: "khoa", body: { reason: "thử" } })).status, 409);
});

// ---------- Trả chủ nhà ----------
test("TC-LAND-01..04: trả chủ nhà từ quỹ kèm ảnh, chỉ một lần mỗi kỳ", async () => {
  const path = `/finance/bills/${P}/landlord`;
  const image = "data:image/png;base64,iVBORw0KGgo=";
  assert.equal((await call("POST", path, { as: "khoa", body: { amount: 4_000_000 } })).status, 400, "thiếu ảnh hóa đơn");
  assert.equal((await call("POST", path, { as: "ha", body: { amount: 4_000_000, image } })).status, 403);
  const f0 = await fund();
  assert.equal((await call("POST", path, { as: "khoa", body: { amount: f0 + 1_000, image } })).status, 409, "quỹ không đủ");
  assert.equal(await fund(), f0);

  const r = await ok("POST", path, { as: "khoa", body: { amount: 4_000_000, image, note: "Chuyển khoản cho chủ nhà" } });
  assert.equal(r.fundBalance, f0 - 4_000_000);
  assert.equal(await fund(), f0 - 4_000_000);
  assert.equal((await call("POST", path, { as: "khoa", body: { amount: 4_000_000, image } })).status, 409, "không ghi hai lần");
  assert.equal(await fund(), f0 - 4_000_000);

  const proof = await ok("GET", `${path}/proof`, { as: "bao" });
  assert.equal(proof.image, image);
  assert.equal((await call("PUT", `/finance/bills/${P}/fund-credit`, { as: "khoa", body: { amount: 1_000 } })).status, 409, "đã trả chủ nhà thì không trừ quỹ dư");
});

// ---------- Khoản "Tôi trả trước" ----------
test("TC-POCKET-01..03: thành viên ghi khoản tự trả, thủ quỹ duyệt trừ tháng sau hoặc từ chối", async () => {
  const f0 = await fund();
  const a = await ok("POST", "/finance/expenses", { as: "ha", body: { title: "Bóng đèn", amount: 45_000, category: "Đồ dùng chung", source: "MEMBER" } });
  assert.equal(a.expense.approval, "PENDING");
  assert.equal(await fund(), f0, "chờ duyệt thì quỹ chưa bị trừ");
  assert.equal((await call("POST", `/finance/expenses/${a.expense._id}/approve`, { as: "ha", body: { mode: "offset" } })).status, 403);
  await ok("POST", `/finance/expenses/${a.expense._id}/approve`, { as: "khoa", body: { mode: "offset" } });
  assert.equal(await fund(), f0, "trừ tháng sau: quỹ chưa đổi");
  assert.equal((await call("POST", `/finance/expenses/${a.expense._id}/approve`, { as: "khoa", body: { mode: "offset" } })).status, 409);

  const b = await ok("POST", "/finance/expenses", { as: "bao", body: { title: "Ổ khóa", amount: 80_000, source: "MEMBER" } });
  await ok("POST", `/finance/expenses/${b.expense._id}/reject`, { as: "khoa", body: { note: "Không phải đồ chung" } });
  const saved = await db().collection("expenses").findOne({ _id: new mongoose.Types.ObjectId(b.expense._id) });
  assert.equal(saved.approval, "REJECTED");
  assert.equal(await fund(), f0);
  await ok("GET", "/finance/reimbursements", { as: "khoa" });
});


test("TC-POCKET-04: duyệt kèm trả lại ngay thì quỹ trừ đúng một lần", async () => {
  const f0 = await fund();
  const e = await ok("POST", "/finance/expenses", { as: "anh", body: { title: "Bình nước", amount: 60_000, source: "MEMBER", refundPreference: "NOW" } });
  await ok("POST", `/finance/expenses/${e.expense._id}/approve`, { as: "khoa", body: { mode: "refund", source: "ACCOUNT" } });
  assert.equal(await fund(), f0 - 60_000);
  const saved = await db().collection("expenses").findOne({ _id: new mongoose.Types.ObjectId(e.expense._id) });
  assert.ok(saved.reimbursedAt, "ghi lúc quỹ trả lại");
  assert.equal((await call("POST", `/finance/expenses/${e.expense._id}/reimburse`, { as: "khoa", body: { source: "ACCOUNT" } })).status, 409);
  assert.equal(await fund(), f0 - 60_000, "không trả hai lần");
  const r = await ok("GET", "/finance/reimbursements", { as: "anh" });
  assert.ok(r.recent.some((x) => String(x._id) === e.expense._id), "hiện trong mục đã trả lại");
});

// ---------- Trang tổng quan, thống kê, nhắc hạn ----------
test("TC-STAT-01: API của trang Tổng quan, Thống kê, lịch sử quỹ và thu tiền trả về 200", async () => {
  const me = await ok("GET", "/rooms/me", { as: "khoa" });
  assert.ok(me);
  const s = await ok("GET", `/finance/stats?month=${P}&months=3`, { as: "ha" });
  assert.ok(s);
  await ok("GET", "/finance/fund/history", { as: "bao" });
  await ok("GET", "/finance/incomes", { as: "khoa" });
});

test("TC-REMIND-01: nhắc hạn đóng tiền chỉ gửi một lần cho người còn thiếu", async () => {
  const { sendDueReminders } = await import("../src/modules/finance/billController.js");
  const today = vnNow().toISOString().slice(0, 10);
  await db().collection("bills").updateOne({ room: room._id, period: P }, { $set: { dueDate: today, reminders: [0], remindersSent: [] } });
  const count = () => db().collection("notifications").countDocuments({ message: { $regex: "^Hôm nay là hạn đóng tiền" } });
  await sendDueReminders();
  const n1 = await count();
  assert.ok(n1 >= 1, "người còn thiếu tiền phải được nhắc");
  assert.deepEqual((await bill()).remindersSent, [`${today}:0`]);
  await sendDueReminders();
  assert.equal(await count(), n1, "chạy lại không nhắc trùng");
});

test("TC-SETTLE-01: trả hết tiền dư khi quyết toán thì khoản trả trước hiện là đã trả, không trả lần nữa", async () => {
  const { memberSettlement } = await import("../src/modules/finance/settlementController.js");
  const pocket = await db().collection("expenses").findOne({ room: room._id, createdBy: users.ha._id, source: "MEMBER", approval: "APPROVED" });
  assert.ok(pocket, "Hà có khoản trả trước đã duyệt (TC-POCKET-01)");
  const before = await memberSettlement(room._id, users.ha._id);
  assert.ok(before.credit >= pocket.amount, "quỹ đang giữ tiền dư của Hà");
  const f0 = await fund();

  const r = await ok("POST", `/finance/members/${users.ha._id}/refund`, { as: "khoa", body: { source: "ACCOUNT" } });
  assert.equal(r.settlement.credit, 0);
  assert.equal(await fund(), f0 - before.credit);

  const list = await ok("GET", `/finance/expenses?month=${P}`, { as: "khoa" });
  const dto = list.expenses.find((e) => e._id === String(pocket._id));
  assert.ok(dto.settledAt, "giao diện nhận được settledAt để không hiện “chờ trả lại”");
  const open = await ok("GET", "/finance/reimbursements", { as: "khoa" });
  assert.ok(![...open.toRefund, ...open.offsetting].some((e) => String(e._id) === String(pocket._id)), "không còn trong danh sách chờ trả");
  assert.equal((await call("POST", `/finance/expenses/${pocket._id}/reimburse`, { as: "khoa", body: { source: "ACCOUNT" } })).status, 409);
  assert.equal(await fund(), f0 - before.credit, "không bị trừ quỹ lần hai");
});


// ---------- Việc phòng (lịch trực vệ sinh) ----------
test("TC-DUTY-01: chỉ thủ quỹ xếp lịch xoay vòng; mỗi ngày một người theo thứ tự", async () => {
  const today = vnNow().toISOString().slice(0, 10);
  const body = { title: "Đổ rác", startDate: today, days: 4, memberIds: [String(users.ha._id), String(users.bao._id)] };
  assert.equal((await call("POST", "/duties/rotation", { as: "ha", body })).status, 403);
  assert.equal((await call("POST", "/duties/rotation", { as: "khoa", body: { ...body, days: 0 } })).status, 400);
  assert.equal((await call("POST", "/duties/rotation", { as: "khoa", body: { ...body, memberIds: [String(new mongoose.Types.ObjectId())] } })).status, 400);
  const r = await ok("POST", "/duties/rotation", { as: "khoa", body });
  assert.equal(r.duties.length, 4);
  const saved = await db().collection("duties").find({ room: room._id, title: "Đổ rác" }).sort({ date: 1 }).toArray();
  assert.deepEqual(saved.map((d) => String(d.assignee)), [users.ha._id, users.bao._id, users.ha._id, users.bao._id].map(String));
  const day = (i) => new Date(Date.parse(`${today}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10);
  assert.deepEqual(r.duties.map((d) => d.date), [0, 1, 2, 3].map(day));
});

test("TC-DUTY-02: chỉ người được giao (hoặc thủ quỹ) đánh dấu xong, chưa tới ngày thì không được", async () => {
  const list = await db().collection("duties").find({ room: room._id, title: "Đổ rác" }).sort({ date: 1 }).toArray();
  const [first, second, third] = list;
  assert.equal((await call("PATCH", `/duties/${first._id}/status`, { as: "bao", body: { status: "DONE" } })).status, 403);
  assert.equal((await call("PATCH", `/duties/${first._id}/status`, { as: "ha", body: { status: "XONG" } })).status, 400);
  await ok("PATCH", `/duties/${first._id}/status`, { as: "ha", body: { status: "DONE" } });
  const done = await db().collection("duties").findOne({ _id: first._id });
  assert.equal(done.status, "DONE");
  assert.ok(done.doneAt);
  assert.equal((await call("PATCH", `/duties/${third._id}/status`, { as: "ha", body: { status: "DONE" } })).status, 400, "lượt ngày kia chưa tới");
  await ok("PATCH", `/duties/${first._id}/status`, { as: "ha", body: { status: "TODO" } });
  assert.equal((await db().collection("duties").findOne({ _id: first._id })).doneAt, null, "bỏ đánh dấu thì xóa mốc xong");
  assert.equal(second.assignee.toString(), String(users.bao._id));
});

// ---------- Đăng ký, đăng nhập ----------
test("TC-AUTH-01: đăng ký với mật khẩu phổ biến -> 400", async () => {
  const r = await call("POST", "/auth/register", { body: { fullName: "Người Thử", username: "nguoithu01", email: "nguoithu01@example.com", phone: "0900000001", password: "12345678" } });
  assert.equal(r.status, 400);
});

test("đăng nhập đúng mật khẩu -> cookie httpOnly", async () => {
  const r = await fetch(`${API}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: people.ha[1], password: PASSWORD }) });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("set-cookie") || "", /token=.+HttpOnly/i);
});

test("TC-AUTH-02: đăng nhập sai liên tiếp -> bị chặn (429) trước lần thứ 12", async () => {
  // Bộ đếm theo IP tính mọi lần gọi /login (kể cả lần đúng ở test trước): 10 lần mỗi 15 phút
  const codes = [];
  for (let i = 1; i <= 11; i++) {
    codes.push((await call("POST", "/auth/login", { body: { email: people.anh[1], password: `sai-${i}` } })).status);
  }
  assert.deepEqual(codes.slice(0, 9), Array(9).fill(401));
  assert.ok(codes.slice(9).every((c) => c === 429), `trạng thái: ${codes}`);
});
