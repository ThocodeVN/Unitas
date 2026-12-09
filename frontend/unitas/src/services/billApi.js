const BASE_URL = import.meta.env.VITE_API_URL || "/api";

async function request(method, path, body, fallback) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || fallback);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Kỳ thanh toán của tháng (bỏ trống = tháng hiện tại)
// -> { bill: { period, legacy, dueDate, reminders, repeatMonthly, splitMode, manualShares, closed, closedAt, closedBy,
//              items: [{ id, name, amount, perPerson }], fees: [{ id, name, amount, unitAmount, perPerson }],
//              feeTotal, sharedTotal, changes: [{ at, byName, reason, from, to, summary }],
//              members: [{ userId, fullName, role, isMe, due, carry, mustPay, perFee, feeStatus,
//                          paid, pending, remaining, creditNext }],
//              payments: [{ _id, user, amount, reportedAmount, status, source, note, createdAt }], isTreasurer } }
export const getBill = (period) =>
  request("GET", `/finance/bills${period ? `?period=${period}` : ""}`, null, "Không tải được kỳ thanh toán");

// Thủ quỹ: { dueDate: "YYYY-MM-DD", reminders: [7, 3, 1, 0], repeatMonthly }
export const saveSchedule = (period, payload) =>
  request("PUT", `/finance/bills/${period}/schedule`, payload, "Không lưu được lịch thanh toán");

// Thủ quỹ: { splitMode: "equal" | "manual", shares: [{ userId, amount }] }
export const saveSplit = (period, payload) =>
  request("PUT", `/finance/bills/${period}/split`, payload, "Không lưu được cách chia");

// Thành viên báo đã đóng: { amount, source?, note? } (đóng dư được, phần dư trừ vào tháng sau)
export const createPayment = (period, payload) =>
  request("POST", `/finance/bills/${period}/payments`, payload, "Không ghi nhận được thanh toán");

// Thủ quỹ xác nhận đã nhận tiền. source: "CASH" | "ACCOUNT"; amount: số tiền THẬT đã nhận
export const confirmPayment = (period, paymentId, source, amount) =>
  request("POST", `/finance/bills/${period}/payments/${paymentId}/confirm`, { source, amount }, "Không xác nhận được");

export const rejectPayment = (period, paymentId, note) =>
  request("POST", `/finance/bills/${period}/payments/${paymentId}/reject`, { note }, "Không từ chối được");

// Thủ quỹ "Chốt và gửi": khoản đóng thành nghĩa vụ, báo từng người số tiền của họ
export const closeBill = (period) =>
  request("POST", `/finance/bills/${period}/close`, null, "Không chốt được kỳ");

// Thủ quỹ mở lại kỳ đã chốt để sửa (chỉ khi chưa ai đóng tiền): { reason }
export const reopenBill = (period, reason) =>
  request("POST", `/finance/bills/${period}/reopen`, { reason }, "Không mở lại được kỳ");

// Thủ quỹ đặt / điều chỉnh khoản cần đóng: { items: [{ name, amount, perPerson }], reason? }
// Kỳ đã chốt thì reason bắt buộc (được ghi lịch sử và báo cả phòng)
export const saveItems = (period, payload) =>
  request("PUT", `/finance/bills/${period}/items`, payload, "Không lưu được khoản đóng");

// Khoản chi bằng tiền túi chờ quỹ hoàn: { owed: [...], recent: [...], totalOwed, isTreasurer }
export const listReimbursements = () =>
  request("GET", "/finance/reimbursements", null, "Không tải được danh sách hoàn tiền");

// Quyết toán của một thành viên với quỹ
// -> { settlement: { balance, debt, credit, pending: { count, amount }, owedToMember: { count, amount }, clear } }
export const getSettlement = (userId) =>
  request("GET", `/finance/members/${userId}/settlement`, null, "Không tải được quyết toán");

// Thủ quỹ trả lại tiền đóng dư cho thành viên (mặc định trả hết phần dư)
export const refundMember = (userId, source, amount) =>
  request("POST", `/finance/members/${userId}/refund`, { source, amount }, "Không trả lại được tiền dư");

// Thủ quỹ duyệt khoản trả trước: mode "refund" (trả lại ngay, cần source) | "offset" (trừ tháng sau)
export const approvePocket = (expenseId, mode, source) =>
  request("POST", `/finance/expenses/${expenseId}/approve`, { mode, source }, "Không duyệt được");

// Thủ quỹ từ chối khoản trả trước (bắt buộc ghi lý do)
export const rejectPocket = (expenseId, note) =>
  request("POST", `/finance/expenses/${expenseId}/reject`, { note }, "Không từ chối được");

// Thủ quỹ quét phiếu thu tiền phòng của chủ nhà -> { items: [{ name, amount, variable }], total, engine }
export const scanRentBill = (period, image, { text, ocrImage } = {}) =>
  request("POST", `/finance/bills/${period}/scan`, { image, text, ocrImage }, "Không đọc được phiếu thu");

// Ảnh phiếu thu đã lưu kèm kỳ -> { image }
export const getBillReceipt = (period) =>
  request("GET", `/finance/bills/${period}/receipt`, null, "Không tải được ảnh phiếu thu");

// Thủ quỹ chuyển kỳ tạo theo cách cũ sang cách mới -> { bill }
export const convertBill = (period) =>
  request("POST", `/finance/bills/${period}/convert`, null, "Không chuyển được kỳ");

// Thủ quỹ hoàn tiền: source "CASH" | "ACCOUNT"
export const reimburseExpense = (expenseId, source) =>
  request("POST", `/finance/expenses/${expenseId}/reimburse`, { source }, "Không hoàn tiền được");

// Thủ quỹ gọi góp quỹ sinh hoạt (có hiệu lực ngay, không cần chốt): { amount (mỗi người), note? }
export const createTopup = (period, amount, note) =>
  request("POST", `/finance/bills/${period}/topups`, { amount, note }, "Không gọi góp được");

// Thủ quỹ hủy một đợt góp (gọi nhầm), phải có lý do
export const deleteTopup = (period, itemId, reason) =>
  request("DELETE", `/finance/bills/${period}/topups/${itemId}`, { reason }, "Không hủy được đợt góp");

// Thủ quỹ đặt mức nhắc: quỹ sinh hoạt dưới mức này thì nhắc gọi góp thêm -> { living }
export const saveLivingAlert = (amount) =>
  request("PUT", "/finance/living-alert", { amount }, "Không lưu được mức nhắc");

// Thủ quỹ ghi đã trả chủ nhà: { amount, source: CASH|ACCOUNT|MEMBER, image (bắt buộc), note? } -> { bill, fundBalance }
export const payLandlord = (period, payload) =>
  request("POST", `/finance/bills/${period}/landlord`, payload, "Không ghi được lần trả chủ nhà");

// Ảnh hóa đơn trả chủ nhà (mọi người trong phòng xem được) -> { image }
export const getLandlordProof = (period) =>
  request("GET", `/finance/bills/${period}/landlord/proof`, null, "Không tải được hóa đơn");
// Thủ quỹ dùng quỹ dư để trừ bớt tiền nhà kỳ này: { amount } (0 = bỏ trừ) -> { bill }
export const saveFundCredit = (period, amount) =>
  request("PUT", `/finance/bills/${period}/fund-credit`, { amount }, "Không lưu được số trừ quỹ dư");

// ---------- Tự xác nhận tiền vào qua SePay (thủ quỹ) ----------
// -> { connected, hasBank, lastEventAt, lastIssue, webhookUrl, canSync, members, unmatched: [{ _id, amount, content, at, reason, user }] }
export const getSepay = () => request("GET", "/finance/sepay", null, "Không tải được kết nối SePay");
export const connectSepay = (key) => request("PUT", "/finance/sepay", { key }, "Không kết nối được SePay");
export const disconnectSepay = () => request("DELETE", "/finance/sepay", null, "Không tắt được SePay");
export const syncSepay = () => request("POST", "/finance/sepay/sync", null, "Không quét được lịch sử SePay");
// userId trống = không phải tiền quỹ (hoặc đã ghi rồi)
export const resolveBankTx = (id, userId) => request("POST", `/finance/sepay/tx/${id}`, { userId }, "Không lưu được");
