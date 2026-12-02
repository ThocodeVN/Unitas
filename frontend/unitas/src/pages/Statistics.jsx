import { useEffect, useState } from "react";
import { useOutletContext } from "react-router-dom";
import Icon from "../components/Icon";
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
  const showCompare = (stats.data?.categoryCompare || []).some((r) => r.previous > 0);
  const categories = toCategories(stats.data?.byCategoryRange);
  const donutGradient = buildDonutGradient(categories, totalSpending);
  const periodLabel = period === "year" ? "từ đầu năm đến nay" : period + " tháng gần nhất";
  // Trung bình mỗi tháng (chỉ tính các tháng có số liệu)
  const rentMonths = (stats.data?.rent?.months || []).filter((m) => m.rentTotal > 0);
  const rentAvg = rentMonths.length ? Math.round(rentMonths.reduce((s, m) => s + m.rentTotal, 0) / rentMonths.length) : 0;
  const rentPerPersonAvg = rentMonths.length ? Math.round(rentMonths.reduce((s, m) => s + m.perPerson, 0) / rentMonths.length) : 0;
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

      {stats.data?.rent && <CompareCard rent={stats.data.rent} byMonth={stats.data.byMonth || []} periodLabel={periodLabel} />}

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

      {/* So sánh danh mục chỉ khi tháng trước cũng có chi */}
      {showCompare && (
        <section className="st-chart-grid st-chart-grid--single">
          {showCompare && <CategoryCompare rows={stats.data.categoryCompare} />}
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
const signed = (n) => (n < 0 ? `−${formatVND(-n)}` : `+${formatVND(n)}`);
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
  const last = months[months.length - 1];
  const prev = months[months.length - 2];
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

      {/* Tháng này so với tháng trước, từng loại */}
      {last && (
        <div className="st-compare-strip">
          {shown.map((s) => {
            const v = last[s.key];
            const p = prev?.[s.key] || 0;
            const diff = v - p;
            const pct = p ? Math.round((diff / p) * 100) : null;
            return (
              <div key={s.key}>
                <small><i style={{ background: s.color }} />{s.label} tháng này</small>
                <strong>{formatVND(v)}</strong>
                <span className={pct === null ? "" : diff > 0 ? "is-up" : diff < 0 ? "is-down" : ""}>
                  {pct === null ? "Chưa có tháng trước để so" : `${diff > 0 ? "▲" : diff < 0 ? "▼" : "="} ${signed(diff)} (${pct > 0 ? "+" : ""}${pct}%)`}
                </span>
              </div>
            );
          })}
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

// ---------- Chi theo danh mục: tháng này so với tháng trước ----------
function CategoryCompare({ rows }) {
  const max = Math.max(...rows.flatMap((r) => [r.current, r.previous]), 1);
  return (
    <article className="st-card">
      <header className="st-card-heading">
        <div>
          <h3>Khoản chi: tháng này so với tháng trước</h3>
          <p>Theo từng danh mục ở trang Giao dịch.</p>
        </div>
      </header>
      {rows.length === 0 ? (
        <p className="st-empty">Hai tháng gần đây chưa có khoản chi nào.</p>
      ) : (
        <ul className="st-compare">
          {rows.map((r) => {
            const diff = r.current - r.previous;
            return (
              <li key={r.category}>
                <div className="st-compare-head">
                  <span>{r.category}</span>
                  <span className={diff > 0 ? "is-up" : diff < 0 ? "is-down" : ""}>
                    {formatVND(r.current)}
                    {r.previous > 0 && <small> {diff > 0 ? "▲" : diff < 0 ? "▼" : "="} {Math.abs(Math.round((diff / r.previous) * 100))}%</small>}
                    {r.previous === 0 && r.current > 0 && <small> mới</small>}
                  </span>
                </div>
                <div className="st-compare-bars">
                  <i className="is-now" style={{ width: `${(r.current / max) * 100}%` }} />
                  <i className="is-prev" style={{ width: `${(r.previous / max) * 100}%` }} title={`Tháng trước: ${formatVND(r.previous)}`} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="st-chart-legend">
        <span><i className="st-legend-income" /> Tháng này</span>
        <span><i className="st-legend-prev" /> Tháng trước</span>
      </div>
    </article>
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
        <strong>{ledger?.ok ? "✓ Sổ sách khớp" : "⚠ Sổ sách bị lệch"}</strong>
        <span>
          {ledger?.ok
            ? "Tổng mọi giao dịch từ trước tới nay đúng bằng số dư quỹ."
            : `Theo giao dịch quỹ phải còn ${formatVND(ledger?.fromTransactions)}, nhưng số dư đang ghi là ${formatVND(ledger?.balance)}. ` +
              "Thủ quỹ nên đối soát lại ở trang Quỹ chung."}
        </span>
      </div>
    </section>
  );
}
