import { Router } from "express";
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

router.get("/fund", getFund);
router.get("/fund/history", getFundHistory);
router.post("/transfers", createTransfer);


router.get("/expenses", listExpenses);
router.post("/expenses", createExpense);
router.get("/expenses/:id", getExpense);
router.patch("/expenses/:id", updateExpense);
router.delete("/expenses/:id", deleteExpense);
router.post("/expenses/:id/restore", restoreExpense);
router.get("/ai", aiStatus);
router.post("/ai/warm", warmAi);
router.post("/receipts/scan", scanReceipt);
router.post("/speech/parse", parseSpeechAi);

router.get("/incomes", listIncomes); // tiền đóng quỹ, hiện chung ở trang Giao dịch
router.get("/categories", listCategories);
router.put("/categories", saveCategory);

// Kỳ thanh toán hàng tháng (trang Thanh toán)
router.get("/bills", getBill);
router.put("/bills/:period/schedule", saveSchedule);
router.put("/bills/:period/split", saveSplit);
router.post("/bills/:period/payments", createPayment);
router.post("/bills/:period/payments/:paymentId/confirm", confirmBillPayment);
router.post("/bills/:period/payments/:paymentId/reject", rejectPayment);
router.post("/bills/:period/close", closeBill);
router.post("/bills/:period/reopen", reopenBill);
router.put("/bills/:period/items", saveItems);
router.post("/bills/:period/convert", convertLegacyBill);
router.post("/bills/:period/scan", scanRentBill);
router.get("/bills/:period/receipt", getBillReceipt);
router.post("/bills/:period/topups", createTopup);
router.delete("/bills/:period/topups/:itemId", deleteTopup);
router.post("/bills/:period/landlord", payLandlord);
router.put("/bills/:period/fund-credit", saveFundCredit);
router.get("/bills/:period/landlord/proof", getLandlordProof);
router.put("/living-alert", saveLivingAlert);
router.get("/reimbursements", listReimbursements);
router.post("/expenses/:id/reimburse", reimburseExpense);
router.post("/expenses/:id/approve", approvePocket);
router.post("/expenses/:id/reject", rejectPocket);
router.get("/members/:userId/settlement", getSettlement);
router.post("/members/:userId/refund", refundMember);

// Tự xác nhận tiền vào qua SePay (thủ quỹ)
router.get("/sepay", getSepay);
router.put("/sepay", connectSepay);
router.delete("/sepay", disconnectSepay);
router.post("/sepay/sync", syncNow);
router.post("/sepay/tx/:id", resolveTx);

router.get("/stats", getStats);

router.get("/adjustments", listAdjustments);
router.post("/adjustments", createAdjustment);
router.post("/adjustments/:id/approve", approveAdjustment);
router.post("/adjustments/:id/reject", rejectAdjustment);
router.delete("/adjustments/:id", cancelAdjustment);

export default router;
