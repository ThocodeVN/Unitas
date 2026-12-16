import { useEffect, useState } from "react";
import useLiveRefresh from "../utils/useLiveRefresh";
import { useOutletContext } from "react-router-dom";
import Icon from "../components/Icon";
import { CollectionCard, FundTrendCard } from "../components/StatsMoneyCards";
import { formatVND } from "../utils/format";
import { getStats } from "../services/statsApi";
import "../styles/statistics.css";

// Màu cho từng danh mục chi (danh mục tự tạo lấy màu theo thứ tự)
const CATEGORY_COLORS = {
  "Ăn uống": "#8f9f73",
  "Điện nước": "#8b7a3c",
  Internet: "#aa8bb5",
  "Đồ dùng chung": "#77a9b5",
  "Sửa chữa": "#c0796b",
  "Tiền phòng": "#e3b51e",
  "Tiền nhà": "#e3b51e",
  Khác: "#b7b7ae",
};
const EXTRA_COLORS = ["#d08c5b", "#6f8fc9", "#c9a86f", "#7fb38f", "#b58bab", "#9a9a5f"];

function formatMonth(date) {
  return new Intl.DateTimeFormat("vi-VN", { month: "short" }).format(date).replace(" ", "\u00a0");
}

// "2026-11" -> Date ngày 1 tháng 11
const monthDate = (key) => {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1);
};

function toCategories(rows = []) {
  let extra = 0;
  return rows
    .filter((row) => row.amount > 0)
    .sort((a, b) => (a.category === "Khác") - (b.category === "Khác") || b.amount - a.amount) // "Khác" ở cuối
    .map((row) => ({
      id: row.category,
      label: row.category,
      amount: row.amount,
      count: row.count,
      color: CATEGORY_COLORS[row.category] || EXTRA_COLORS[extra++ % EXTRA_COLORS.length],
    }));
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
  // "Từ đầu năm" = số tháng từ tháng 1 tới tháng hiện tại
  const monthCount = period === "year" ? today.getMonth() + 1 : Number(period);
  const [stats, setStats] = useState({ key: 0, data: null });
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    getStats(monthCount)
      .then((data) => {
        if (!active) return;
        setStats({ key: monthCount, data });
        setError("");
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [monthCount, reload]);
  useLiveRefresh(() => setReload((n) => n + 1), { every: 30_000 });

  const loading = stats.key !== monthCount && !error;
  // Bỏ các tháng chưa có thu chi ở đầu (phòng mới dùng app), giữ ít nhất tháng này
  const byMonth = stats.data?.byMonth || [];
  const firstActive = byMonth.findIndex((m) => m.income || m.expense);
  const visibleMonths = byMonth.slice(firstActive < 0 ? Math.max(0, byMonth.length - 1) : firstActive).map((m) => ({
    date: monthDate(m.month),
    income: m.income,
    spending: m.expense,
  }));
  const totalIncome = visibleMonths.reduce((sum, month) => sum + month.income, 0);
  const totalSpending = visibleMonths.reduce((sum, month) => sum + month.spending, 0);
  const topList = stats.data?.topExpenses || [];
  const categories = toCategories(stats.data?.byCategoryRange);
  const donutGradient = buildDonutGradient(categories, totalSpending);
  const periodLabel = period === "year" ? "từ đầu năm đến nay" : period + " tháng gần nhất";
  // Trung bình mỗi tháng (chỉ tính các tháng có số liệu)
  const rentMonths = (stats.data?.rent?.months || []).filter((m) => m.rentTotal > 0);
  const rentAvg = rentMonths.length ? Math.round(rentMonths.reduce((s, m) => s + m.rentTotal, 0) / rentMonths.length) : 0;
  const rentPerPersonAvg = rentMonths.length ? Math.round(rentMonths.reduce((s, m) => s + m.perPerson, 0) / rentMonths.length) : 0;
  const fundMonths = (stats.data?.fundByMonth || []).slice(firstActive < 0 ? Math.max(0, byMonth.length - 1) : firstActive);
  const livingMonths = (stats.data?.byMonth || []).filter((m) => m.living > 0);
  const livingAvg = livingMonths.length ? Math.round(livingMonths.reduce((s, m) => s + m.living, 0) / livingMonths.length) : 0;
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
            <option value="12">12 tháng gần nhất</option>
            <option value="year">Từ đầu năm đến nay</option>
          </select>
        </label>
      </header>

      {error && (
        <div className="st-demo-note" role="alert">
          <span /> {error}{" "}
          <button type="button" onClick={() => setReload((n) => n + 1)}>Thử lại</button>
        </div>
      )}
      {loading && <div className="st-demo-note"><span /> Đang tải số liệu…</div>}

      <section className="st-summary-grid" aria-label="Tổng quan tài chính">
        <SummaryCard icon="arrow-down" label="Tổng thu" value={formatVND(totalIncome)} detail={`Tiền đóng quỹ · ${periodLabel}`} tone="income" />
        <SummaryCard icon="arrow-up" label="Tổng chi" value={formatVND(totalSpending)} detail={`Các khoản chi · ${periodLabel}`} tone="expense" />
        <SummaryCard icon="home" label="Tiền nhà trung bình" value={formatVND(rentAvg)} detail={rentPerPersonAvg ? `≈ ${formatVND(rentPerPersonAvg)}/người mỗi tháng` : "Chưa có kỳ nào"} />
        <SummaryCard icon="receipt" label="Chi sinh hoạt trung bình" value={formatVND(livingAvg)} detail="Mỗi tháng, không tính tiền nhà" />
      </section>

      {stats.data?.collectionByMonth?.length > 0 && <CollectionCard rows={stats.data.collectionByMonth} periodLabel={periodLabel} />}

      {/* Bỏ các tháng trước khi phòng có thu chi (giống biểu đồ so sánh) */}
      {fundMonths.length > 0 && <FundTrendCard months={fundMonths} parts={stats.data?.fundParts} />}

      {stats.data?.rent && <CompareCard rent={stats.data.rent} byMonth={stats.data.byMonth || []} periodLabel={periodLabel} />}

      {stats.data?.rent && <MonthCompare rent={stats.data.rent} byMonth={stats.data.byMonth || []} />}

      {/* Thu chi theo tháng chỉ có ý nghĩa khi có từ 2 tháng; cơ cấu chi chỉ khi đã có khoản chi */}
      {/* Cơ cấu khoản chi + khoản chi lớn nhất (thu chi theo tháng đã nằm trong "So sánh theo tháng") */}
      {categories.length > 0 && (
      <section className={`st-chart-grid${topList.length > 0 ? " st-chart-grid--even" : " st-chart-grid--single"}`}>
        {categories.length > 0 && (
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
              {categories.length === 0 && (
                <p className="st-empty">Chưa có khoản chi nào trong kỳ này.</p>
              )}
              {categories.map((category) => (
                <div className="st-category-row" key={category.id}>
                  <span className="st-category-name"><i style={{ background: category.color }} />{category.label}</span>
                  <span className="st-category-value"><strong>{formatVND(category.amount)}</strong><small>{totalSpending ? Math.round((category.amount / totalSpending) * 100) : 0}%</small></span>
                </div>
              ))}
            </div>
          </div>
        </article>
        )}
        {/* Chưa đủ 2 tháng: khoản chi lớn nhất nằm cạnh cơ cấu chi */}
        {topList.length > 0 && <TopExpenses rows={topList} periodLabel={periodLabel} />}
      </section>
      )}

      {stats.data?.members?.some((m) => m.paid || m.pocket) && <MembersCard rows={stats.data.members} periodLabel={periodLabel} />}

      {stats.data?.cashflow && <CashflowCard cashflow={stats.data.cashflow} ledger={stats.data.ledger} />}
    </div>
  );
}

// ---------- So sánh theo tháng: tiền điện, tiền nước, khoản thu, khoản chi (biểu đồ cột nhóm) ----------
const ITEM_COLORS = { dien: "#e3b51e", nuoc: "#5fa8d3", phong: "#8f9f73", internet: "#aa8bb5" };
const itemColor = (key, index) => ITEM_COLORS[key] || EXTRA_COLORS[index % EXTRA_COLORS.length];
const SERIES = [
  { key: "dien", label: "Tiền điện", color: "#e3b51e" },
  { key: "nuoc", label: "Tiền nước", color: "#5fa8d3" },
  { key: "income", label: "Khoản thu", color: "#5fb58a" },
  { key: "expense", label: "Khoản chi", color: "#d0674f" },
];

function CompareCard({ rent, byMonth, periodLabel }) {
  const [hidden, setHidden] = useState([]); // các loại đang tắt
  // Khoản điện / nước trong tiền nhà (tên khác nhau giữa các tháng đã được gộp theo khóa "dien", "nuoc")
  const keyOf = (re) => rent.items.find((it) => re.test(it.key))?.key;
  const dienKey = keyOf(/^dien/);
  const nuocKey = keyOf(/^nuoc/);
  const all = byMonth.map((m) => {
    const r = rent.months.find((x) => x.month === m.month);
    return {
      month: m.month,
      dien: (dienKey && r?.items[dienKey]) || 0,
      nuoc: (nuocKey && r?.items[nuocKey]) || 0,
      income: m.income || 0,
      expense: m.expense || 0,
      rent: r,
    };
  });
  // Bỏ các tháng trống ở đầu (phòng mới dùng app), giữ ít nhất tháng này
  const first = all.findIndex((m) => SERIES.some((s) => m[s.key] > 0));
  const months = all.slice(first < 0 ? Math.max(0, all.length - 1) : first);
  const shown = SERIES.filter((s) => !hidden.includes(s.key));
  const max = Math.max(1, ...months.flatMap((m) => shown.map((s) => m[s.key])));
  const toggle = (key) => setHidden((h) => (h.includes(key) ? h.filter((k) => k !== key) : [...h, key]));
  const withLabels = months.length <= 6;

  const items = rent.items.map((it, i) => ({ ...it, color: itemColor(it.key, i) }));
  const tableMonths = [...rent.months].reverse().filter((m) => m.rentTotal || m.topupPerPerson);
  const hasTopup = tableMonths.some((m) => m.topupPerPerson > 0);

  return (
    <section className="st-card st-rent-card">
      <header className="st-card-heading">
        <div>
          <h3>So sánh theo tháng</h3>
          <p>Tiền điện, tiền nước, khoản thu và khoản chi ({periodLabel}). Bấm vào từng loại để ẩn / hiện.</p>
        </div>
      </header>

      <div className="st-chips" role="group" aria-label="Chọn loại để so sánh">
        {SERIES.map((s) => (
          <button
            key={s.key}
            type="button"
            aria-pressed={!hidden.includes(s.key)}
            className={`st-chip${hidden.includes(s.key) ? "" : " is-on"}`}
            onClick={() => toggle(s.key)}
          >
            <i style={{ background: s.color }} />{s.label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="st-empty">Chọn ít nhất một loại để xem biểu đồ.</p>
      ) : (
        <div className="st-group-plot" style={{ "--st-column-count": months.length }} role="img" aria-label={`Biểu đồ so sánh ${shown.map((s) => s.label).join(", ")} theo tháng`}>
          {months.map((m) => (
            <div className="st-group-col" key={m.month}>
              <div className="st-group-bars">
                {shown.map((s) => (
                  <div className="st-group-bar-wrap" key={s.key}>
                    {withLabels && <span className="st-group-val">{m[s.key] ? shortVND(m[s.key]) : ""}</span>}
                    <i
                      className="st-group-bar"
                      style={{ height: `${m[s.key] ? Math.max(2, (m[s.key] / max) * 100) : 0}%`, background: s.color }}
                      title={`${s.label} ${formatMonth(monthDate(m.month))}: ${formatVND(m[s.key])}`}
                    />
                  </div>
                ))}
              </div>
              <small>{formatMonth(monthDate(m.month))}</small>
            </div>
          ))}
        </div>
      )}

      {tableMonths.length > 0 && (
        <details className="st-rent-details">
          <summary>Bảng tiền nhà từng tháng</summary>
          <div className="st-table-wrap">
            <table className="st-table">
              <thead>
                <tr>
                  <th>Tháng</th>
                  {items.map((it) => <th key={it.key}><i style={{ background: it.color }} />{it.name}</th>)}
                  <th>Tổng</th>
                  <th>Mỗi người</th>
                  {hasTopup && <th>Góp sinh hoạt</th>}
                </tr>
              </thead>
              <tbody>
                {tableMonths.map((m) => (
                  <tr key={m.month}>
                    <td>{formatMonth(monthDate(m.month))}{!m.closed && <em> · chưa chốt</em>}</td>
                    {items.map((it) => <td key={it.key}>{m.items[it.key] ? formatVND(m.items[it.key]) : "—"}</td>)}
                    <td><strong>{formatVND(m.rentTotal)}</strong></td>
                    <td>{formatVND(m.perPerson)}</td>
                    {hasTopup && <td>{m.topupPerPerson ? `${formatVND(m.topupPerPerson)}/người` : "—"}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}

// 1.250.000 -> "1,25tr"; 480.000 -> "480k"
function shortVND(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 2 })}tr`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

// ---------- So sánh 2 tháng bất kỳ: từng khoản tiền nhà, thu chi của quỹ, chi theo danh mục ----------
const monthName = (key) => `Tháng ${Number(key.slice(5))}/${key.slice(0, 4)}`;
const monthShort = (key) => `T${Number(key.slice(5))}/${key.slice(2, 4)}`;

function MonthCompare({ rent, byMonth }) {
  // Chỉ cho chọn các tháng đã có số liệu
  const options = byMonth
    .filter((m) => {
      const r = rent.months.find((x) => x.month === m.month);
      return m.income || m.expense || r?.rentTotal;
    })
    .map((m) => m.month);
  const [pick, setPick] = useState({ a: "", b: "" });
  if (options.length < 2) return null;
  // Mặc định: tháng gần nhất so với tháng trước nó
  const b = options.includes(pick.b) ? pick.b : options[options.length - 1];
  const a = options.includes(pick.a) && pick.a !== b ? pick.a : options.filter((m) => m !== b).at(-1);

  const monthOf = (key) => byMonth.find((m) => m.month === key) || {};
  const rentOf = (key) => rent.months.find((m) => m.month === key) || { items: {} };
  const A = { m: monthOf(a), r: rentOf(a) };
  const B = { m: monthOf(b), r: rentOf(b) };

  const categories = [...new Set([...Object.keys(A.m.categories || {}), ...Object.keys(B.m.categories || {})])]
    .filter((c) => c !== "Tiền nhà") // tiền trả chủ nhà đã có ở nhóm Tiền nhà
    .sort((x, y) => (x === "Khác") - (y === "Khác") || (B.m.categories?.[y] || 0) - (B.m.categories?.[x] || 0));

  // cost = true: tăng là tốn hơn (đỏ), giảm là đỡ hơn (xanh)
  const groups = [
    {
      title: "Tiền nhà",
      rows: [
        ...rent.items.map((it) => ({ label: it.name, a: A.r.items[it.key] || 0, b: B.r.items[it.key] || 0, cost: true })),
        { label: "Tổng tiền nhà", a: A.r.rentTotal || 0, b: B.r.rentTotal || 0, cost: true, strong: true },
        { label: "Mỗi người", a: A.r.perPerson || 0, b: B.r.perPerson || 0, cost: true, strong: true },
      ],
    },
    {
      title: "Quỹ chung",
      rows: [
        { label: "Góp sinh hoạt mỗi người", a: A.r.topupPerPerson || 0, b: B.r.topupPerPerson || 0, cost: true },
        { label: "Khoản thu", a: A.m.income || 0, b: B.m.income || 0 },
        { label: "Khoản chi", a: A.m.expense || 0, b: B.m.expense || 0, cost: true },
        { label: "Chi sinh hoạt", a: A.m.living || 0, b: B.m.living || 0, cost: true, strong: true },
      ],
    },
    {
      title: "Chi sinh hoạt theo danh mục",
      rows: categories.map((c) => ({ label: c, a: A.m.categories?.[c] || 0, b: B.m.categories?.[c] || 0, cost: true })),
    },
  ].map((g) => ({ ...g, rows: g.rows.filter((r) => r.a || r.b) }));

  const swap = () => setPick({ a: b, b: a });
  return (
    <section className="st-card st-mc">
      <header className="st-card-heading">
        <div>
          <h3>So sánh 2 tháng</h3>
          <p>Chọn hai tháng bất kỳ để xem từng khoản tăng hay giảm.</p>
        </div>
      </header>

      <div className="st-mc-pick">
        <label>
          <span>Tháng</span>
          <select value={b} onChange={(e) => setPick({ a: e.target.value === a ? b : a, b: e.target.value })}>
            {options.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        </label>
        <button type="button" className="st-mc-swap" onClick={swap} aria-label="Đổi chỗ hai tháng" title="Đổi chỗ hai tháng">⇄</button>
        <label>
          <span>so với</span>
          <select value={a} onChange={(e) => setPick({ a: e.target.value, b: e.target.value === b ? a : b })}>
            {options.filter((m) => m !== b).map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
        </label>
      </div>

      <div className="st-mc-table" role="table" aria-label={`${monthName(b)} so với ${monthName(a)}`}>
        <div className="st-mc-row st-mc-head" role="row">
          <span role="columnheader">Khoản</span>
          <span role="columnheader">{monthShort(a)}</span>
          <span role="columnheader">{monthShort(b)}</span>
          <span role="columnheader">Chênh lệch</span>
        </div>
        {groups.filter((g) => g.rows.length).map((g) => (
          <div role="rowgroup" key={g.title}>
            <div className="st-mc-group" role="row"><span role="cell">{g.title}</span></div>
            {g.rows.map((r) => {
              const diff = r.b - r.a;
              const pct = r.a ? Math.round((diff / r.a) * 100) : null;
              const tone = !diff || !r.cost ? "" : diff > 0 ? " is-up" : " is-down";
              return (
                <div className={`st-mc-row${r.strong ? " is-strong" : ""}`} role="row" key={r.label}>
                  <span className="st-mc-label" role="rowheader">{r.label}</span>
                  <span className="st-mc-a" role="cell">{r.a ? formatVND(r.a) : "—"}</span>
                  <span className="st-mc-b" role="cell">{r.b ? formatVND(r.b) : "—"}</span>
                  <span className={`st-mc-diff${tone}`} role="cell">
                    {!diff ? "Không đổi" : `${diff > 0 ? "▲" : "▼"} ${shortVND(Math.abs(diff))}${pct !== null ? ` · ${Math.abs(pct)}%` : " · mới"}`}
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p className="st-mc-note">▲ đỏ: tốn hơn · ▼ xanh: đỡ hơn so với {monthName(a).toLowerCase()}.</p>
    </section>
  );
}

// ---------- Khoản chi lớn nhất ----------
function TopExpenses({ rows, periodLabel }) {
  const dateFmt = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit" });
  return (
    <article className="st-card">
      <header className="st-card-heading">
        <div>
          <h3>Khoản chi lớn nhất</h3>
          <p>5 khoản chi nhiều tiền nhất trong {periodLabel}.</p>
        </div>
      </header>
      {rows.length === 0 ? (
        <p className="st-empty">Chưa có khoản chi nào.</p>
      ) : (
        <ol className="st-top-list">
          {rows.map((e, i) => (
            <li key={e.id}>
              <span className="st-top-rank">{i + 1}</span>
              <span className="st-top-main">
                <strong>{e.title}</strong>
                <small>{e.category} · {dateFmt.format(new Date(e.date))} · {e.source === "MEMBER" ? `${e.by} trả trước` : e.by}</small>
              </span>
              <strong className="st-top-amount">{formatVND(e.amount)}</strong>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

// ---------- Theo thành viên ----------
function MembersCard({ rows, periodLabel }) {
  const max = Math.max(...rows.map((r) => r.paid + r.pocket), 1);
  return (
    <section className="st-card">
      <header className="st-card-heading">
        <div>
          <h3>Theo từng thành viên</h3>
          <p>Đã đóng vào quỹ và đã trả trước giúp phòng trong {periodLabel}.</p>
        </div>
      </header>
      <ul className="st-members">
        {rows.map((r) => (
          <li key={r.userId}>
            <span className="st-member-name">
              <strong>{r.fullName}</strong>
              {!r.current && <small>đã rời phòng</small>}
            </span>
            <div className="st-member-bar">
              <i className="is-paid" style={{ width: `${(r.paid / max) * 100}%` }} title={`Đã đóng ${formatVND(r.paid)}`} />
              <i className="is-pocket" style={{ width: `${(r.pocket / max) * 100}%` }} title={`Trả trước ${formatVND(r.pocket)}`} />
            </div>
            <span className="st-member-values">
              <strong>{formatVND(r.paid)}</strong>
              {r.pocket > 0 && <small>+ trả trước {formatVND(r.pocket)} ({r.pocketCount} lần)</small>}
            </span>
          </li>
        ))}
      </ul>
      <div className="st-chart-legend">
        <span><i className="st-legend-income" /> Đã đóng vào quỹ</span>
        <span><i className="st-legend-pocket" /> Trả trước giúp phòng</span>
      </div>
    </section>
  );
}

// Dòng tiền thật của quỹ trong tháng này + kiểm tra sổ sách
function CashflowCard({ cashflow, ledger }) {
  const monthName = new Intl.DateTimeFormat("vi-VN", { month: "long" }).format(new Date());
  const rows = [
    { label: "Số dư đầu tháng", value: cashflow.opening, strong: true },
    { label: "+ Tiền thu vào quỹ", value: cashflow.income, tone: "income" },
    { label: "− Tiền chi từ quỹ (gồm hoàn tiền túi)", value: -cashflow.spent, tone: "expense" },
    ...(cashflow.adjustments ? [{ label: "± Điều chỉnh số dư (cả phòng đã duyệt)", value: cashflow.adjustments }] : []),
    { label: "= Số dư hiện tại", value: cashflow.closing, strong: true },
  ];
  const fmt = (n) => (n < 0 ? `−${formatVND(-n)}` : formatVND(n));
  return (
    <section className="st-card st-cashflow-card">
      <header className="st-card-heading">
        <div>
          <h3>Dòng tiền của quỹ · {monthName}</h3>
          <p>Tiền thật đi vào và đi ra khỏi quỹ, theo từng giao dịch.</p>
        </div>
      </header>
      <dl className="st-cashflow-list">
        {rows.map((r) => (
          <div className={`st-cashflow-row${r.strong ? " is-strong" : ""}${r.tone ? ` is-${r.tone}` : ""}`} key={r.label}>
            <dt>{r.label}</dt>
            <dd>{fmt(r.value)}</dd>
          </div>
        ))}
      </dl>
      {cashflow.memberOwed > 0 && (
        <p className="st-cashflow-note">
          Quỹ còn nợ thành viên {formatVND(cashflow.memberOwed)} ({cashflow.memberOwedCount} khoản chi bằng tiền túi chưa hoàn).
          Khoản này đã tính vào "Tổng chi" nhưng chưa trừ khỏi quỹ.
        </p>
      )}
      <div className={`st-ledger${ledger?.ok ? " is-ok" : " is-bad"}`} role="status">
        <strong>{ledger?.ok ? "✓ Sổ sách khớp" : "Sổ sách bị lệch"}</strong>
        <span>
          {ledger?.ok
            ? "Tổng mọi giao dịch từ trước tới nay đúng bằng số dư quỹ."
            : `Theo giao dịch quỹ phải còn ${formatVND(ledger?.fromTransactions)}, nhưng số dư đang ghi là ${formatVND(ledger?.balance)}. ` +
              "Thủ quỹ nên kiểm tra lại các giao dịch."}
        </span>
      </div>
    </section>
  );
}
