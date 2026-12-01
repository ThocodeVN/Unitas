import { useMemo, useState } from "react";
import { useOutletContext } from "react-router-dom";
import Icon from "../components/Icon";
import { formatVND } from "../utils/format";
import "../styles/statistics.css";

const MONTHLY_INCOME = [10_800_000, 11_600_000, 10_950_000, 12_100_000, 12_400_000, 11_300_000, 11_850_000, 12_700_000, 11_450_000, 12_050_000, 12_300_000, 12_850_000];
const MONTHLY_SPENDING = [10_250_000, 10_900_000, 10_600_000, 11_450_000, 11_800_000, 10_950_000, 11_200_000, 12_050_000, 11_100_000, 11_500_000, 11_900_000, 12_100_000];
const CATEGORY_WEIGHTS = [
  { id: "rent", label: "Tiền phòng", share: 30, color: "#e3b51e" },
  { id: "electricity", label: "Tiền điện", share: 23, color: "#8b7a3c" },
  { id: "water", label: "Tiền nước", share: 15, color: "#77a9b5" },
  { id: "food", label: "Ăn uống", share: 14, color: "#8f9f73" },
  { id: "internet", label: "Internet", share: 8, color: "#aa8bb5" },
  { id: "other", label: "Khác", share: 10, color: "#b7b7ae" },
];

function formatMonth(date) {
  return new Intl.DateTimeFormat("vi-VN", { month: "short" }).format(date).replace(" ", "\u00a0");
}

function makeMonthlyData(year, throughMonth) {
  return Array.from({ length: throughMonth + 1 }, (_, month) => {
    return {
      date: new Date(year, month, 1),
      income: MONTHLY_INCOME[month],
      spending: MONTHLY_SPENDING[month],
    };
  });
}

function makeCategories(total) {
  let allocated = 0;
  return CATEGORY_WEIGHTS.map((category, index) => {
    const amount = index === CATEGORY_WEIGHTS.length - 1
      ? total - allocated
      : Math.round((total * category.share) / 100);
    allocated += amount;
    return { ...category, amount };
  });
}

function buildDonutGradient(categories, total) {
  let current = 0;
  const stops = categories.map((category) => {
    const start = current;
    current += total > 0 ? (category.amount / total) * 100 : 0;
    return category.color + " " + start + "% " + current + "%";
  });
  return "conic-gradient(" + stops.join(", ") + ")";
}

function SummaryCard({ icon, label, value, detail, tone = "" }) {
  return (
    <article className={"st-summary-card" + (tone ? " st-summary-card--" + tone : "")}>
      <div className="st-summary-top">
        <span className="st-summary-icon"><Icon name={icon} /></span>
        <span className="st-summary-label">{label}</span>
      </div>
      <strong className="st-summary-value">{value}</strong>
      <span className="st-summary-detail">{detail}</span>
    </article>
  );
}

export default function Statistics() {
  const { room } = useOutletContext();
  const [period, setPeriod] = useState("6");
  const today = new Date();
  const months = useMemo(
    () => makeMonthlyData(today.getFullYear(), today.getMonth()),
    [today.getFullYear(), today.getMonth()],
  );
  const visibleMonths = period === "year" ? months : months.slice(-Number(period));
  const totalIncome = visibleMonths.reduce((sum, month) => sum + month.income, 0);
  const totalSpending = visibleMonths.reduce((sum, month) => sum + month.spending, 0);
  const maxAmount = Math.max(...visibleMonths.flatMap((month) => [month.income, month.spending]), 1);
  const categories = makeCategories(totalSpending);
  const donutGradient = buildDonutGradient(categories, totalSpending);
  const periodLabel = period === "year" ? "từ đầu năm đến nay" : period + " tháng gần nhất";
  return (
    <div className="st-page">
      <header className="st-heading">
        <div>
          <p className="st-subtitle">Theo dõi thu, chi và khoản đóng của {room?.roomName || "phòng bạn"}.</p>
        </div>
        <label className="st-period-control">
          <span>Kỳ thống kê</span>
          <select value={period} onChange={(event) => setPeriod(event.target.value)}>
            <option value="3">3 tháng gần nhất</option>
            <option value="6">6 tháng gần nhất</option>
            <option value="year">Từ đầu năm đến nay</option>
          </select>
        </label>
      </header>

      <div className="st-demo-note"><span /> Số liệu minh họa cho giao diện</div>

      <section className="st-summary-grid" aria-label="Tổng quan tài chính">
        <SummaryCard icon="arrow-down" label="Tổng thu" value={formatVND(totalIncome)} detail={periodLabel} tone="income" />
        <SummaryCard icon="arrow-up" label="Tổng chi" value={formatVND(totalSpending)} detail="Các khoản chi trong kỳ" tone="expense" />
      </section>

      <section className="st-chart-grid">
        <article className="st-card st-trend-card">
          <header className="st-card-heading">
            <div>
              <h3>Thu và chi theo tháng</h3>
              <p>So sánh dòng tiền trong {periodLabel}.</p>
            </div>
          </header>
          <div className="st-chart-legend">
            <span><i className="st-legend-income" /> Tiền thu</span>
            <span><i className="st-legend-expense" /> Tiền chi</span>
          </div>
          <div className="st-chart-plot" role="img" aria-label={"Biểu đồ thu chi, " + periodLabel}>
            <div className="st-chart-guides"><i /><i /><i /><i /></div>
            <div className="st-chart-columns" style={{ "--st-column-count": visibleMonths.length }}>
              {visibleMonths.map((month) => (
                <div className="st-chart-column" key={month.date.toISOString()}>
                  <div className="st-bar-pair">
                    <span className="st-bar st-bar--income" style={{ height: Math.max(3, (month.income / maxAmount) * 100) + "%" }} title={"Thu " + formatVND(month.income)} />
                    <span className="st-bar st-bar--expense" style={{ height: Math.max(3, (month.spending / maxAmount) * 100) + "%" }} title={"Chi " + formatVND(month.spending)} />
                  </div>
                  <small>{formatMonth(month.date)}</small>
                </div>
              ))}
            </div>
          </div>
          <footer className="st-chart-foot">
            <span>{visibleMonths[0] ? formatMonth(visibleMonths[0].date) : ""} – {formatMonth(today)}</span>
            <span>Đơn vị: VNĐ</span>
          </footer>
        </article>

        <article className="st-card st-category-card">
          <header className="st-card-heading">
            <div>
              <h3>Cơ cấu khoản chi</h3>
              <p>Tỷ trọng theo nhóm trong kỳ đã chọn.</p>
            </div>
          </header>
          <div className="st-donut-layout">
            <div className="st-donut" style={{ background: donutGradient }} role="img" aria-label="Biểu đồ cơ cấu khoản chi">
              <div><small>Tổng chi</small><strong>{formatVND(totalSpending)}</strong></div>
            </div>
            <div className="st-category-list">
              {categories.map((category) => (
                <div className="st-category-row" key={category.id}>
                  <span className="st-category-name"><i style={{ background: category.color }} />{category.label}</span>
                  <span className="st-category-value"><strong>{formatVND(category.amount)}</strong><small>{totalSpending ? Math.round((category.amount / totalSpending) * 100) : 0}%</small></span>
                </div>
              ))}
            </div>
          </div>
        </article>
      </section>
    </div>
  );
}
