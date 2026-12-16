// Test các phép tính tiền quan trọng (chạy: npm test). Không cần database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { allocatePaid } from "../src/modules/finance/billController.js";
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
