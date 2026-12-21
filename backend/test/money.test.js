// Test các phép tính tiền quan trọng (chạy: npm test). Không cần database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { allocatePaid, buildShares, computeDues } from "../src/modules/finance/billController.js";
import { speechDate } from "../src/modules/finance/aiParser.js";
import { purposeOf } from "../src/modules/finance/sepay.js";

const caps = { carry: 50_000, topup: 100_000, rent: 1_500_000 };

test("đóng chung: trừ nợ cũ -> góp sinh hoạt -> tiền nhà, thừa thì vào extra", () => {
  assert.deepEqual(allocatePaid([{ amount: 120_000 }], caps), { carry: 50_000, topup: 70_000, rent: 0, extra: 0 });
  assert.deepEqual(allocatePaid([{ amount: 2_000_000 }], caps), { carry: 50_000, topup: 100_000, rent: 1_500_000, extra: 350_000 });
});

test("đóng có chọn khoản: vào đúng khoản trước, không bị nợ cũ ăn mất", () => {
  assert.deepEqual(allocatePaid([{ amount: 300_000, purpose: "RENT" }], caps), { carry: 0, topup: 0, rent: 300_000, extra: 0 });
  assert.deepEqual(allocatePaid([{ amount: 100_000, purpose: "LIVING" }], caps), { carry: 0, topup: 100_000, rent: 0, extra: 0 });
});

test("chọn khoản mà đóng dư: phần thừa chia như đóng chung", () => {
  assert.deepEqual(allocatePaid([{ amount: 180_000, purpose: "LIVING" }], caps), { carry: 50_000, topup: 100_000, rent: 30_000, extra: 0 });
});

test("tiền dư tháng trước (start) được dùng như tiền đóng chung", () => {
  assert.deepEqual(allocatePaid([], caps, 60_000), { carry: 50_000, topup: 10_000, rent: 0, extra: 0 });
});

test("không bao giờ vượt mức tối đa của từng phần", () => {
  const r = allocatePaid([{ amount: 5_000_000, purpose: "RENT" }, { amount: 1, purpose: "LIVING" }], caps);
  assert.ok(r.rent <= caps.rent && r.topup <= caps.topup && r.carry <= caps.carry);
  assert.equal(r.carry + r.topup + r.rent + r.extra, 5_000_001);
});

test("nội dung chuyển khoản SePay nhận ra khoản đóng", () => {
  assert.deepEqual(purposeOf("SEVQR AB12CD TIEN NHA an"), { purpose: "RENT" });
  assert.deepEqual(purposeOf("ab12cd sinh hoat binh"), { purpose: "LIVING" });
  assert.deepEqual(purposeOf("ab12cd binh"), {});
  assert.deepEqual(purposeOf(null), {});
});

const total = (a) => a.reduce((s, v) => s + v, 0);

test("UT-MONEY-07: buildShares chia không lệch đồng nào, phần lẻ cộng lần lượt từ người đầu", () => {
  assert.deepEqual(buildShares(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(buildShares(1000, [1, 3]), [250, 750]);
  assert.deepEqual(buildShares(10, [0, 0]), [5, 5], "trọng số đều bằng 0 thì chia đều");
  assert.deepEqual(buildShares(500, []), []);
  for (const [t, w] of [[1_234_567, [3, 5, 7]], [99, [1, 1, 1, 1]], [5_700_000, [2, 1, 1]]]) assert.equal(total(buildShares(t, w)), t);
});

test("UT-MONEY-08: computeDues chia đều, khoản theo đầu người cộng nguyên cho từng người", () => {
  const bill = { items: [{ _id: "a", amount: 1000 }, { _id: "b", amount: 501 }, { _id: "c", amount: 300, perPerson: true }] };
  const d = computeDues(bill, ["x", "y", "z"]);
  assert.equal(total(Object.values(d).map((v) => v.due)), 1501 + 3 * 300);
  for (const id of ["x", "y", "z"]) {
    assert.equal(d[id].perFee.c, 300);
    assert.equal(d[id].due, total(Object.values(d[id].perFee)));
  }
  assert.equal(total(["x", "y", "z"].map((id) => d[id].perFee.a)), 1000, "mỗi khoản chung chia ra vẫn đủ");
  assert.equal(total(["x", "y", "z"].map((id) => d[id].perFee.b)), 501);
});

test("UT-MONEY-09: computeDues chia thủ công theo tỷ lệ và trừ quỹ dư không quá phần chung", () => {
  const bill = { splitMode: "manual", shares: [{ user: "x", amount: 2 }, { user: "y", amount: 1 }], items: [{ _id: "a", amount: 1501 }], fundCredit: { amount: 300 } };
  const d = computeDues(bill, ["x", "y"]);
  assert.deepEqual([d.x.perFee.a, d.y.perFee.a], [1001, 500]);
  assert.deepEqual([d.x.creditShare, d.y.creditShare], [201, 99]);
  assert.deepEqual([d.x.due, d.y.due], [800, 401]);
  const capped = computeDues({ items: [{ _id: "a", amount: 1000 }], fundCredit: { amount: 5000 } }, ["x", "y"]);
  assert.deepEqual([capped.x.due, capped.y.due], [0, 0], "quỹ dư lớn hơn phần chung thì chỉ trừ tới 0");
});

test("UT-AI-01: ngày của câu nói không nhắc ngày là hôm nay, không lấy ngày AI đoán", () => {
  const today = "2026-12-21";
  assert.equal(speechDate("sáng nay mua bánh mì 20 nghìn", today, "2026-12-20"), today);
  assert.equal(speechDate("trả tiền gas 380 nghìn", today, "2026-12-20"), today);
  assert.equal(speechDate("hôm qua mua 3 ký gạo", today, "2026-12-20"), "2026-12-20");
  assert.equal(speechDate("thứ bảy tuần trước mua chổi", today, "2026-12-12"), "2026-12-12");
  assert.equal(speechDate("ngày 5 mua nước rửa chén", today, ""), today, "AI không tính được thì dùng hôm nay");
  assert.equal(speechDate("hôm qua mua rau", today, "2026-12-25"), today, "không nhận ngày ở tương lai");
});
