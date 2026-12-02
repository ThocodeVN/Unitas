const BASE_URL = import.meta.env.VITE_API_URL || "/api";

// months: số tháng tính lùi từ tháng hiện tại (1..12)
// -> { month, fundBalance, summary, byMonth: [{ month, income, expense }],
//      byCategory, byCategoryRange: [{ category, amount, count }], collection }
export async function getStats(months) {
  const res = await fetch(`${BASE_URL}/finance/stats?months=${months}`, {
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || "Không tải được số liệu thống kê");
    err.status = res.status;
    throw err;
  }
  return data;
}
