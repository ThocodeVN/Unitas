import { Router } from "express";
import { moneyTx } from "../../utils/moneyTx.js";
import { getFund } from "./financeController.js";
import {
  listExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense,
  restoreExpense,
  aiStatus,
  warmAi,
  scanReceipt,
  parseSpeechAi,
} from "./expenseController.js";
import { getStats } from "./statsController.js";
import { getFundHistory } from "./historyController.js";
import { createTransfer } from "./transferController.js";
import { listCategories, saveCategory } from "./categoryController.js";
import { listIncomes } from "./incomeController.js";
import { approvePocket, listReimbursements, reimburseExpense, rejectPocket } from "./reimburseController.js";
import { getSettlement, refundMember } from "./settlementController.js";
import {
  getBill,
  saveSchedule,
  saveSplit,
  createPayment,
  confirmPayment as confirmBillPayment,
  rejectPayment,
  closeBill,
  reopenBill,
  saveItems,
  convertLegacyBill,
  scanRentBill,
  getBillReceipt,
  createTopup,
  deleteTopup,
  saveLivingAlert,
  payLandlord,
  getLandlordProof,
  saveFundCredit,
} from "./billController.js";
import {
  listAdjustments,
  createAdjustment,
  approveAdjustment,
  rejectAdjustment,
  cancelAdjustment,
} from "./adjustmentController.js";

import { connectSepay, disconnectSepay, getSepay, resolveTx, syncNow } from "./sepay.js";

const router = Router();
// moneyTx: thao tác có đụng tới tiền chạy trọn trong một transaction (xem utils/moneyTx.js).
// Không gói: đọc dữ liệu, đọc ảnh bằng AI (lâu), SePay (đã tự làm lại được từng bước).

router.get("/fund", getFund);
router.get("/fund/history", getFundHistory);
router.post("/transfers", moneyTx(createTransfer));


router.get("/expenses", listExpenses);
router.post("/expenses", moneyTx(createExpense));
router.get("/expenses/:id", getExpense);
router.patch("/expenses/:id", moneyTx(updateExpense));
router.delete("/expenses/:id", moneyTx(deleteExpense));
router.post("/expenses/:id/restore", moneyTx(restoreExpense));
router.get("/ai", aiStatus);
router.post("/ai/warm", warmAi);
router.post("/receipts/scan", scanReceipt);
router.post("/speech/parse", parseSpeechAi);

router.get("/incomes", listIncomes); // tiền đóng quỹ, hiện chung ở trang Giao dịch
router.get("/categories", listCategories);
router.put("/categories", saveCategory);

// Kỳ thanh toán hàng tháng (trang Thanh toán)
router.get("/bills", getBill);
router.put("/bills/:period/schedule", moneyTx(saveSchedule));
router.put("/bills/:period/split", moneyTx(saveSplit));
router.post("/bills/:period/payments", moneyTx(createPayment));
router.post("/bills/:period/payments/:paymentId/confirm", moneyTx(confirmBillPayment));
router.post("/bills/:period/payments/:paymentId/reject", moneyTx(rejectPayment));
router.post("/bills/:period/close", moneyTx(closeBill));
router.post("/bills/:period/reopen", moneyTx(reopenBill));
router.put("/bills/:period/items", moneyTx(saveItems));
router.post("/bills/:period/convert", moneyTx(convertLegacyBill));
router.post("/bills/:period/scan", scanRentBill);
router.get("/bills/:period/receipt", getBillReceipt);
router.post("/bills/:period/topups", moneyTx(createTopup));
router.delete("/bills/:period/topups/:itemId", moneyTx(deleteTopup));
router.post("/bills/:period/landlord", moneyTx(payLandlord));
router.put("/bills/:period/fund-credit", moneyTx(saveFundCredit));
router.get("/bills/:period/landlord/proof", getLandlordProof);
router.put("/living-alert", saveLivingAlert);
router.get("/reimbursements", listReimbursements);
router.post("/expenses/:id/reimburse", moneyTx(reimburseExpense));
router.post("/expenses/:id/approve", moneyTx(approvePocket));
router.post("/expenses/:id/reject", moneyTx(rejectPocket));
router.get("/members/:userId/settlement", getSettlement);
router.post("/members/:userId/refund", moneyTx(refundMember));

// Tự xác nhận tiền vào qua SePay (thủ quỹ)
router.get("/sepay", getSepay);
router.put("/sepay", connectSepay);
router.delete("/sepay", disconnectSepay);
router.post("/sepay/sync", syncNow);
router.post("/sepay/tx/:id", resolveTx);

router.get("/stats", getStats);

router.get("/adjustments", listAdjustments);
router.post("/adjustments", moneyTx(createAdjustment));
router.post("/adjustments/:id/approve", moneyTx(approveAdjustment));
router.post("/adjustments/:id/reject", moneyTx(rejectAdjustment));
router.delete("/adjustments/:id", moneyTx(cancelAdjustment));

export default router;
