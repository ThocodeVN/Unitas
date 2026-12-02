// Khoảng thời gian theo tháng (giờ Việt Nam) cho các danh sách tải theo tháng.
// ?month=YYYY-MM -> { from: đầu tháng TRƯỚC, to: đầu tháng SAU } (kèm tháng trước để giao diện so sánh)
// Không gửi month -> null (tải tất cả, giữ tương thích với giao diện cũ)
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const shift = (month, n) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
const startOf = (month) => new Date(`${month}-01T00:00:00+07:00`);

export function monthRange(value) {
  const month = String(value ?? "");
  if (!MONTH_RE.test(month)) return null;
  return { from: startOf(shift(month, -1)), to: startOf(shift(month, 1)) };
}
