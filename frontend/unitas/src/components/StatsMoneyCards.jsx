import { formatVND } from "../utils/format";

// Hai thẻ của trang Thống kê: tình hình đóng tiền từng tháng, số dư quỹ qua các tháng.
const monthName = (m) => `Tháng ${Number(m.slice(5))}`;
const shortDate = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");
// 1.250.000 -> "1,25tr"; 480.000 -> "480k"
const shortVND = (n) => {
  const a = Math.abs(n);
  const s = a >= 1_000_000 ? `${(a / 1_000_000).toFixed(2).replace(/\.?0+$/, "").replace(".", ",")}tr` : a >= 1000 ? `${Math.round(a / 1000)}k` : `${a}`;
  return n < 0 ? `−${s}` : s;
};

const STATE = {
  ontime: { label: () => "Đúng hạn", tone: "ok" },
  late: { label: (m) => `Trễ ${m.lateDays} ngày`, tone: "warn" },
  owing: { label: (m) => `Quá hạn ${m.lateDays} ngày`, tone: "bad" },
  waiting: { label: () => "Chưa tới hạn", tone: "muted" },
};

// ---------- Tình hình đóng tiền: mỗi tháng thu được bao nhiêu, ai đúng hạn / trễ / còn thiếu ----------
export function CollectionCard({ rows, periodLabel }) {
  const list = [...rows].reverse(); // tháng mới nhất lên đầu
  // Mỗi người: số lần đóng đúng hạn / số tháng đã tới hạn (để thấy ai hay trễ)
  const people = {};
  for (const r of rows) {
    for (const m of r.members) {
      if (m.state === "waiting") continue;
      const p = (people[m.userId] ||= { name: m.fullName, ontime: 0, total: 0 });
      p.total += 1;
      if (m.state === "ontime") p.ontime += 1;
    }
  }
  const ranking = Object.values(people).sort((a, b) => b.ontime / b.total - a.ontime / a.total || b.total - a.total);
  return (
    <section className="st-card st-col-card">
      <header className="st-card-heading">
        <div>
          <h3>Tình hình đóng tiền</h3>
          <p>Mỗi tháng thu được bao nhiêu, ai đóng đúng hạn trong {periodLabel}.</p>
        </div>
      </header>

      {ranking.length > 1 && (
        <ul className="st-col-rank" aria-label="Số lần đóng đúng hạn của từng người">
          {ranking.map((p) => (
            <li key={p.name}>
              <span>{p.name}</span>
              <b className={p.ontime === p.total ? "is-ok" : p.ontime === 0 ? "is-bad" : "is-warn"}>
                {p.ontime}/{p.total} lần đúng hạn
              </b>
            </li>
          ))}
        </ul>
      )}

      <div className="st-col-months">
        {list.map((r, i) => {
          const pct = r.target ? Math.min(100, Math.round((r.collected / r.target) * 100)) : 0;
          const count = (s) => r.members.filter((m) => m.state === s).length;
          const late = count("late");
          const owing = count("owing");
          const waiting = count("waiting");
          return (
            <details className="st-col-month" key={r.month} open={i === 0}>
              <summary>
                <span className="st-col-title">
                  <strong>{monthName(r.month)}</strong>
                  <small>{r.dueDate ? `hạn ${shortDate(r.dueDate)}` : ""}{r.closed ? "" : " · chưa gửi tiền nhà"}</small>
                </span>
                <span className="st-col-sum">
                  <strong>{formatVND(r.collected)}</strong>
                  <small>/ {formatVND(r.target)}</small>
                </span>
                <span className="st-col-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
                <span className="st-col-tags">
                  <em className="is-ok">{count("ontime")} đúng hạn</em>
                  {late > 0 && <em className="is-warn">{late} trễ</em>}
                  {owing > 0 && <em className="is-bad">{owing} quá hạn</em>}
                  {waiting > 0 && <em className="is-muted">{waiting} chưa đủ</em>}
                </span>
              </summary>
              <ul className="st-col-people">
                {r.members.map((m) => {
                  const s = STATE[m.state];
                  const left = m.mustPay - m.paid;
                  return (
                    <li key={m.userId}>
                      <span className="st-col-name">{m.fullName}</span>
                      <span className="st-col-amount">
                        {formatVND(m.paid)} / {formatVND(m.mustPay)}
                        {left > 0 && <small> · còn {formatVND(left)}</small>}
                      </span>
                      <em className={`st-col-pill is-${s.tone}`}>{s.label(m)}</em>
                    </li>
                  );
                })}
              </ul>
            </details>
          );
        })}
      </div>
    </section>
  );
}

// ---------- Số dư quỹ qua các tháng + quỹ hiện đang chia mấy phần ----------
export function FundTrendCard({ months, parts }) {
  const max = Math.max(...months.map((m) => Math.abs(m.closing)), 1);
  const last = months[months.length - 1];
  const prev = months[months.length - 2];
  const change = prev ? last.closing - prev.closing : null;
  const pieces = parts
    ? [
        { key: "rent", label: "Tiền nhà chờ trả chủ", value: parts.rentHeld },
        { key: "owed", label: "Giữ hộ thành viên", value: parts.memberOwed },
        { key: "living", label: "Sinh hoạt", value: parts.living },
      ]
    : [];
  const positive = pieces.reduce((s, p) => s + Math.max(0, p.value), 0) || 1;
  return (
    <section className="st-card st-fund-card">
      <header className="st-card-heading">
        <div>
          <h3>Số dư quỹ qua các tháng</h3>
          <p>Số dư cuối mỗi tháng (tháng này: tới hôm nay).</p>
        </div>
        {change !== null && change !== 0 && (
          <span className={`st-fund-change ${change > 0 ? "is-ok" : "is-bad"}`}>
            {change > 0 ? "▲" : "▼"} {formatVND(Math.abs(change))} so với tháng trước
          </span>
        )}
      </header>

      <div className="st-fund-plot" style={{ "--st-column-count": months.length }} role="img" aria-label={`Số dư quỹ: ${months.map((m) => `${monthName(m.month)} ${formatVND(m.closing)}`).join(", ")}`}>
        {months.map((m, i) => (
          <div className={`st-fund-col${i === months.length - 1 ? " is-now" : ""}`} key={m.month} title={`${monthName(m.month)}: thu ${formatVND(m.income)}, chi ${formatVND(m.spent)}`}>
            <span className="st-fund-val">{shortVND(m.closing)}</span>
            <span className="st-fund-bar-wrap">
              <i className={`st-fund-bar${m.closing < 0 ? " is-neg" : ""}`} style={{ height: `${Math.max(2, (Math.abs(m.closing) / max) * 100)}%` }} />
            </span>
            <small>{monthName(m.month).replace("Tháng ", "T")}</small>
          </div>
        ))}
      </div>

      {pieces.length > 0 && (
        <div className="st-fund-parts">
          <p className="st-fund-parts-title">Quỹ hiện có {formatVND(last?.closing ?? 0)}, gồm:</p>
          <div className="st-fund-split" aria-hidden="true">
            {pieces.map((p) => p.value > 0 && <i key={p.key} className={`is-${p.key}`} style={{ width: `${(p.value / positive) * 100}%` }} />)}
          </div>
          <ul>
            {pieces.map((p) => (
              <li key={p.key}>
                <span><i className={`is-${p.key}`} />{p.label}</span>
                <b className={p.value < 0 ? "is-bad" : ""}>{p.value < 0 ? `−${formatVND(-p.value)}` : formatVND(p.value)}</b>
              </li>
            ))}
          </ul>
          {parts.living < 0 && <p className="st-fund-warn">Sinh hoạt đang âm: đã chi lấn sang tiền nhà hoặc tiền giữ hộ, nên gọi góp thêm.</p>}
        </div>
      )}
    </section>
  );
}
