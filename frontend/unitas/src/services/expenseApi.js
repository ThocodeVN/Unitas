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

// -> { expenses, categories }  (không kèm ảnh hóa đơn)
export const listExpenses = () =>
  request("GET", "/finance/expenses", null, "Không tải được danh sách chi tiêu");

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

// Gửi ảnh hóa đơn (data URL đã thu nhỏ) để đọc chữ -> { text }
// Máy chủ chưa bật dịch vụ đọc ảnh thì trả lỗi 501
export const scanReceipt = (image) =>
  request("POST", "/finance/receipts/scan", { image }, "Không đọc được hóa đơn");
