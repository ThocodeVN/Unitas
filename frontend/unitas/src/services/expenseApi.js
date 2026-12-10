const BASE_URL = import.meta.env.VITE_API_URL || "/api";

async function request(method, path, body, fallback, timeout) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    credentials: "include",
    ...(timeout ? { signal: AbortSignal.timeout(timeout) } : {}),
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

// -> { expenses, categories }  (không kèm ảnh hóa đơn)
// month "YYYY-MM": chỉ tải tháng đó và tháng trước (để so sánh); bỏ trống = tất cả
export const listExpenses = (month) =>
  request("GET", `/finance/expenses${month ? `?month=${month}` : ""}`, null, "Không tải được danh sách chi tiêu");

// Các khoản chi đã xóa (xóa mềm), mới xóa trước -> { expenses }
export const listDeletedExpenses = () =>
  request("GET", "/finance/expenses?deleted=1", null, "Không tải được các khoản đã xóa");

// Khôi phục khoản chi đã xóa (khoản chi từ quỹ thì quỹ bị trừ lại) -> { expense, fundBalance }
export const restoreExpense = (id) =>
  request("POST", `/finance/expenses/${id}/restore`, null, "Không khôi phục được khoản chi");

// -> { expense }  (kèm ảnh hóa đơn nếu có)
export const getExpense = (id) =>
  request("GET", `/finance/expenses/${id}`, null, "Không tải được khoản chi");

// { title, amount, category, date, source, store?, note?, receiptImage?, items?: [{ name, qty, unit, price, category }] }
// -> { expense, fundBalance }
export const createExpense = (payload) =>
  request("POST", "/finance/expenses", payload, "Không lưu được khoản chi");

// Sửa khoản chi (gửi trường nào sửa trường đó): máy chủ hoàn số tiền cũ rồi trừ số mới
export const updateExpense = (id, payload) =>
  request("PATCH", `/finance/expenses/${id}`, payload, "Không sửa được khoản chi");

export const deleteExpense = (id) =>
  request("DELETE", `/finance/expenses/${id}`, null, "Không xóa được khoản chi");

// Gửi ảnh hóa đơn để đọc. image: ảnh màu đã thu nhỏ (AI đọc); ocrImage: ảnh đã làm rõ (Tesseract đọc)
// -> { ai: { store, date, source, title, items, discount, total, readable } } nếu máy chủ có AI
//    { text } nếu đọc bằng Tesseract (giao diện tự tách món)
export const scanReceipt = (image, ocrImage, aiOnly = false) =>
  request("POST", "/finance/receipts/scan", { image, ocrImage, aiOnly }, "Không đọc được hóa đơn", aiOnly ? 60_000 : 0);

// Hiểu câu nói bằng AI -> { store, date, source, title, items, ... } hoặc null nếu máy chủ chưa bật AI
export const parseSpeechAi = async (text) => {
  if (!(await aiReady())) return null;
  return request("POST", "/finance/speech/parse", { text }, "Không phân tích được câu nói", 15_000)
    .then((d) => d.ai || null)
    .catch(() => null);
};

// Nhờ máy chủ nạp sẵn AI trong lúc người dùng chụp ảnh (không cần chờ, lỗi thì thôi)
export const warmAi = () => request("POST", "/finance/ai/warm", null, "", 8_000).catch(() => {});

// Máy chủ có AI không (nhớ 5 phút). Hỏi không được thì coi như không có, máy người dùng tự đọc.
let aiCheck = { at: 0, promise: null };
export function aiReady() {
  if (!aiCheck.promise || Date.now() - aiCheck.at > 300_000) {
    const promise = request("GET", "/finance/ai", null, "", 8_000)
      .then((d) => d.ai === true)
      .catch(() => {
        if (aiCheck.promise === promise) aiCheck = { at: 0, promise: null };
        return false;
      });
    aiCheck = { at: Date.now(), promise };
  }
  return aiCheck.promise;
}

// Danh mục chi của phòng (có sẵn + tự tạo) kèm hạn mức mỗi tháng
// -> { categories: [{ name, budget, builtIn }] }
export const listCategories = () =>
  request("GET", "/finance/categories", null, "Không tải được danh mục");

// Thêm danh mục mới hoặc đổi hạn mức: { name, budget } -> { categories }
export const saveCategory = (name, budget) =>
  request("PUT", "/finance/categories", { name, budget }, "Không lưu được danh mục");

// Tiền thành viên đóng vào quỹ (đã được xác nhận), để trang Giao dịch hiện chung với khoản chi
// -> { incomes: [{ _id, title, amount, date, source, member, recordedBy, fees, period, from }] }
// month "YYYY-MM": chỉ tải tháng đó và tháng trước
export const listIncomes = (month) =>
  request("GET", `/finance/incomes${month ? `?month=${month}` : ""}`, null, "Không tải được các khoản thu");
