import { useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { formatVND } from "../utils/format";
import {
  createExpense,
  deleteExpense,
  getExpense,
  listExpenses,
  scanReceipt,
  updateExpense,
} from "../services/expenseApi";
import { getFund } from "../services/fundApi";
import {
  CATEGORIES,
  byCategory,
  classify,
  newItem,
  parseReceiptText,
  parseSpeech,
  plain,
} from "../utils/expenseParse";
import "../styles/chiTieu.css";

// ---------- Hằng số & tiện ích ----------
const CAT = {
  "Ăn uống": { color: "#f59e0b", icon: "food" },
  "Đồ dùng chung": { color: "#3b82f6", icon: "box" },
  "Điện nước": { color: "#06b6d4", icon: "bolt" },
  Internet: { color: "#8b5cf6", icon: "wifi" },
  "Sửa chữa": { color: "#ef4444", icon: "wrench" },
  Khác: { color: "#8a8a84", icon: "dots" },
};
const SOURCE_TEXT = { CASH: "Tiền mặt", ACCOUNT: "Tài khoản" };
const WEEKDAY = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
const EXAMPLES = [
  "Đi chợ mua rau 25 nghìn, thịt ba chỉ 85 nghìn và 2 hộp sữa 30k bằng tiền mặt",
  "Tiền điện tháng 11 1 triệu 2 chuyển khoản",
  "Hôm qua mua giấy vệ sinh 68 nghìn với nước rửa chén 39k",
  "Sửa vòi nước hết 150 nghìn",
];

const SpeechRecognition =
  typeof window !== "undefined" &&
  (window.SpeechRecognition || window.webkitSpeechRecognition);

const pad = (n) => String(n).padStart(2, "0");
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthKey = (d) => isoDay(new Date(d)).slice(0, 7);
const shiftMonth = (key, n) => {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};
const monthLabel = (key) => `Tháng ${Number(key.slice(5))}, ${key.slice(0, 4)}`;
const lineTotal = (it) => Math.round((Number(it.qty) || 0) * (Number(it.price) || 0));
const short = (n) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}tr`
    : `${Math.round(n / 1000).toLocaleString("vi-VN")}k`;

// ---------- Lưu trên máy (localStorage): luôn bọc try/catch vì có thể bị chặn ----------
const store = {
  get(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Hết chỗ hoặc bị chặn: bỏ qua, không ảnh hưởng thao tác chính
    }
  },
};
const DRAFT_KEY = "unitas_expense_draft";
const MEMORY_KEY = "unitas_category_memory";
const CATEGORY_BUDGET_KEY = "unitas_category_budgets";
const CATEGORY_SUGGESTIONS = [...CATEGORIES, "Đi lại", "Y tế", "Giải trí", "Tiền phòng"];

// Ghi nhớ danh mục người dùng tự sửa: lần sau gặp đúng món đó sẽ chọn sẵn
const memoryKey = (name) =>
  plain(name)
    .replace(/\d+([.,]\d+)?\s*(kg|g|l|ml|cuon|qua|goi|hop|chai)?/g, " ")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
function rememberCategory(name, category) {
  const key = memoryKey(name);
  if (!key) return;
  const memory = store.get(MEMORY_KEY, {});
  memory[key] = category;
  store.set(MEMORY_KEY, memory);
}
function smartClassify(name, categories = CATEGORIES) {
  const key = memoryKey(name);
  const memory = store.get(MEMORY_KEY, {});
  const remembered = key && memory[key];
  return categories.includes(remembered) ? remembered : classify(name);
}
const withMemory = (items, categories = CATEGORIES) =>
  items.map((it) => ({ ...it, category: smartClassify(it.name, categories) }));

// Ảnh điện thoại 3–5 MB -> JPEG cạnh dài tối đa 1600px (~200–400 KB)
async function compressImage(file, maxSide = 1600, quality = 0.8) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    return {
      file: new File([blob], "hoa-don.jpg", { type: "image/jpeg" }),
      dataUrl: canvas.toDataURL("image/jpeg", quality),
      before: file.size,
      after: blob.size,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
const kb = (n) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

// Ô tiền tự chia dấu chấm hàng nghìn và mở bàn phím số trên điện thoại
function MoneyInput({ value, onChange, ...rest }) {
  const text = Number(value) ? Number(value).toLocaleString("vi-VN") : "";
  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={text}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, "").slice(0, 10);
        onChange(digits ? Number(digits) : 0);
      }}
    />
  );
}

function dayHeading(day) {
  const today = isoDay(new Date());
  const yesterday = isoDay(new Date(Date.now() - 86400000));
  const d = new Date(`${day}T00:00:00`);
  const date = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
  if (day === today) return `Hôm nay · ${date}`;
  if (day === yesterday) return `Hôm qua · ${date}`;
  return `${WEEKDAY[d.getDay()]} · ${date}`;
}

// ---------- Biểu tượng ----------
const PATHS = {
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  camera: <><path d="M4 8h3l1.5-2h7L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  search: <><circle cx="11" cy="11" r="6" /><path d="m20 20-4.2-4.2" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  receipt: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  check: <path d="m5 12 5 5 9-10" />,
  cash: <><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></>,
  bank: <><path d="m3 9 9-6 9 6" /><path d="M5 10v8m4-8v8m6-8v8m4-8v8M3 21h18" /></>,
  chevL: <path d="m15 6-6 6 6 6" />,
  chevR: <path d="m9 6 6 6-6 6" />,
  spark: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z" />,
  food: <><path d="M5 3v8a3 3 0 0 0 6 0V3M8 3v18" /><path d="M16 3c-1.7 1.5-2 4-2 7h4V3zM18 10v11" /></>,
  box: <><path d="m3 7 9-4 9 4-9 4z" /><path d="M3 7v10l9 4 9-4V7M12 11v10" /></>,
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  wifi: <><path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0" /><circle cx="12" cy="19.5" r="1" /></>,
  wrench: <path d="M14.5 6.5a4 4 0 0 0 5 5L21 13l-8 8-3-3 6.5-6.5-1.5-1.5L8.5 16.5l-3-3 8-8z" />,
  dots: <><circle cx="5" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="19" cy="12" r="1.3" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" /></>,
  keyboard: <><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></>,
  alert: <><path d="M12 3 2 20h20z" /><path d="M12 10v4M12 17h.01" /></>,
  user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c0-3.5 3.1-6 7-6s7 2.5 7 6" /></>,
  store: <><path d="M3 9l2-5h14l2 5M4 9v11h16V9" /><path d="M3 9h18M9 20v-6h6v6" /></>,
  pencil: <path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />,
  draft: <><path d="M5 3h10l4 4v14H5z" /><path d="M9 12h6M9 16h4" /></>,
};
function I({ name, size = 18 }) {
  return (
    <svg className="ct-i" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

function CatIcon({ category, size = 38 }) {
  const meta = CAT[category] || CAT.Khác;
  return (
    <span className="ct-cat-icon" style={{ "--cat": meta.color, width: size, height: size }}>
      <I name={meta.icon} size={Math.round(size * 0.47)} />
    </span>
  );
}

// ======================================================================
//  TRANG CHI TIÊU
// ======================================================================
export default function ChiTieu() {
  const { room } = useOutletContext();
  // Mọi thành viên đều thêm, sửa, xóa được khoản chi (đỡ việc cho thủ quỹ).
  // Muốn giới hạn lại thì đổi thành: const canManage = isTreasurer;
  const canManage = true;
  const [expenses, setExpenses] = useState(null);
  const [fund, setFund] = useState({ cash: 0, account: 0 });
  const [error, setError] = useState("");
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [detail, setDetail] = useState(null);
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [categoryBudgets, setCategoryBudgets] = useState(() => {
    const saved = store.get(CATEGORY_BUDGET_KEY, {});
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  });
  const availableCategories = useMemo(
    () => [...new Set([...CATEGORIES, ...Object.keys(categoryBudgets)])],
    [categoryBudgets],
  );
  const [adding, setAdding] = useState(null); // "scan" | "voice" | "manual"
  const [editing, setEditing] = useState(null); // khoản chi đang sửa
  const [reload, setReload] = useState(0);
  const [toast, setToast] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([listExpenses(), getFund()])
      .then(([e, f]) => {
        if (!active) return;
        setExpenses(e.expenses);
        setFund({ cash: f.cashBalance, account: f.accountBalance });
        setError("");
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload]);

  const showToast = (text) => {
    setToast(text);
    window.setTimeout(() => setToast(""), 2600);
  };

  // ----- Số liệu tháng đang xem -----
  const inMonth = useMemo(
    () => (expenses || []).filter((e) => monthKey(e.date) === month),
    [expenses, month],
  );
  const lastMonth = useMemo(
    () => (expenses || []).filter((e) => monthKey(e.date) === shiftMonth(month, -1)),
    [expenses, month],
  );
  const total = inMonth.reduce((s, e) => s + e.amount, 0);
  const lastTotal = lastMonth.reduce((s, e) => s + e.amount, 0);
  const change = lastTotal ? Math.round(((total - lastTotal) / lastTotal) * 100) : null;
  const cashTotal = inMonth.filter((e) => e.source === "CASH").reduce((s, e) => s + e.amount, 0);
  const isThisMonth = month === monthKey(new Date());
  const daysPassed = isThisMonth ? new Date().getDate() : Number(new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate());

  const categories = useMemo(() => {
    const map = new Map(CATEGORIES.map((c) => [c, { category: c, amount: 0, count: 0 }]));
    for (const [category, budget] of Object.entries(categoryBudgets)) {
      const current = map.get(category) || { category, amount: 0, count: 0 };
      map.set(category, { ...current, budget: Number(budget) || 0 });
    }
    for (const e of inMonth) {
      const row = map.get(e.category) || map.get("Khác");
      row.amount += e.amount;
      row.count += 1;
    }
    return [...map.values()].filter((r) => r.count || Number(r.budget) > 0).sort((a, b) => b.amount - a.amount);
  }, [categoryBudgets, inMonth]);

  // ----- Lọc & nhóm theo ngày -----
  const shown = inMonth.filter((e) => {
    if (catFilter && e.category !== catFilter) return false;
    if (sourceFilter && e.source !== sourceFilter) return false;
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      e.title.toLowerCase().includes(q) ||
      (e.store || "").toLowerCase().includes(q) ||
      (e.items || []).some((it) => it.name.toLowerCase().includes(q))
    );
  });
  const groups = [];
  for (const e of [...shown].sort((a, b) => new Date(b.date) - new Date(a.date))) {
    const day = isoDay(new Date(e.date));
    let g = groups.find((x) => x.day === day);
    if (!g) groups.push((g = { day, items: [], total: 0 }));
    g.items.push(e);
    g.total += e.amount;
  }

  const remove = async (expense) => {
    await deleteExpense(expense._id);
    setDetail(null);
    setReload((n) => n + 1);
    showToast(`Đã xóa "${expense.title}" và hoàn ${formatVND(expense.amount)} vào quỹ`);
  };

  const saveCategoryBudget = (category, budget) => {
    const next = { ...categoryBudgets, [category]: budget };
    store.set(CATEGORY_BUDGET_KEY, next);
    setCategoryBudgets(next);
    setCategoryModalOpen(false);
    showToast(`Đã lưu danh mục ${category} với hạn mức ${formatVND(budget)}.`);
  };

  return (
    <div className="ct-page">
      <section className="db-welcome ct-welcome">
        <div>
          <p className="db-hello">
            {monthLabel(month)} · {inMonth.length} khoản chi
          </p>
        </div>
        {canManage && <AddButton onClick={() => setAdding("manual")} />}
      </section>

      {error && (
        <div className="db-inline-alert" role="alert">
          {error}{" "}
          <button type="button" onClick={() => setReload((n) => n + 1)}>Thử lại</button>
        </div>
      )}

      {/* ---------- Tổng quan tháng ---------- */}
      <section className="ct-stats">
        <article className="ct-stat ct-stat--main">
          <span className="ct-stat-label">Tổng chi {monthLabel(month).toLowerCase()}</span>
          <strong className="ct-stat-big">{formatVND(total)}</strong>
          <div className="ct-stat-meta">
            {change !== null && (
              <span className={`ct-trend ${change > 0 ? "up" : "down"}`}>
                {change > 0 ? "▲" : "▼"} {Math.abs(change)}%
              </span>
            )}
            <span>
              {change !== null ? `so với ${monthLabel(shiftMonth(month, -1)).toLowerCase()}` : "Chưa có dữ liệu tháng trước"}
            </span>
          </div>
        </article>
        <article className="ct-stat">
          <span className="ct-stat-label">Trung bình mỗi ngày</span>
          <strong>{formatVND(daysPassed ? Math.round(total / daysPassed) : 0)}</strong>
          <span className="ct-stat-sub">{daysPassed} ngày {isThisMonth ? "đã qua" : "trong tháng"}</span>
        </article>
        <article className="ct-stat">
          <span className="ct-stat-label">Số dư quỹ</span>
          <strong>{formatVND(fund.cash + fund.account)}</strong>
          <span className="ct-stat-sub">
            <b className="ct-dot cash" /> Tiền mặt {short(fund.cash)} · <b className="ct-dot account" /> Tài khoản {short(fund.account)}
          </span>
        </article>
        <article className="ct-stat">
          <span className="ct-stat-label">Chi theo nguồn</span>
          <div className="ct-source-bar">
            <i style={{ width: `${total ? (cashTotal / total) * 100 : 0}%` }} />
          </div>
          <span className="ct-stat-sub">
            <b className="ct-dot cash" /> Tiền mặt {short(cashTotal)} · <b className="ct-dot account" /> Tài khoản {short(total - cashTotal)}
          </span>
        </article>
      </section>

      <div className="ct-layout">
        {/* ---------- Danh sách ---------- */}
        <section className="db-card ct-list-card">
          <div className="ct-toolbar">
            <div className="ct-month">
              <button type="button" aria-label="Tháng trước" onClick={() => setMonth(shiftMonth(month, -1))}><I name="chevL" /></button>
              <span>{monthLabel(month)}</span>
              <button type="button" aria-label="Tháng sau" disabled={isThisMonth} onClick={() => setMonth(shiftMonth(month, 1))}><I name="chevR" /></button>
            </div>
            <label className="ct-search">
              <I name="search" size={16} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tìm khoản chi, món, cửa hàng…" />
            </label>
            <select className="ct-select" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} aria-label="Lọc theo nguồn tiền">
              <option value="">Mọi nguồn</option>
              <option value="CASH">Tiền mặt</option>
              <option value="ACCOUNT">Tài khoản</option>
            </select>
          </div>

          <div className="ct-chips" role="group" aria-label="Lọc theo danh mục">
            <button type="button" className={`ct-chip${!catFilter ? " on" : ""}`} onClick={() => setCatFilter("")}>Tất cả</button>
            {availableCategories.map((c) => (
              <button key={c} type="button" className={`ct-chip${catFilter === c ? " on" : ""}`} style={{ "--cat": CAT[c]?.color || CAT.Khác.color }} onClick={() => setCatFilter(catFilter === c ? "" : c)}>
                <i /> {c}
              </button>
            ))}
          </div>

          {expenses === null && !error ? (
            <div className="ct-empty">Đang tải khoản chi…</div>
          ) : groups.length === 0 ? (
            <div className="ct-empty">
              <span className="ct-empty-icon"><I name="receipt" size={22} /></span>
              {inMonth.length ? "Không có khoản chi nào khớp bộ lọc." : "Tháng này chưa có khoản chi nào."}
              {canManage && !inMonth.length && (
                <button className="db-btn db-btn--sm" type="button" onClick={() => setAdding("scan")}>Quét hóa đơn đầu tiên</button>
              )}
            </div>
          ) : (
            groups.map((g) => (
              <div className="ct-day" key={g.day}>
                <div className="ct-day-head">
                  <span>{dayHeading(g.day)}</span>
                  <span>{formatVND(g.total)}</span>
                </div>
                {g.items.map((e) => (
                  <button type="button" className="ct-row" key={e._id} onClick={() => setDetail(e)}>
                    <CatIcon category={e.category} />
                    <span className="ct-row-main">
                      <b>{e.title}</b>
                      <small>
                        {e.category}
                        {e.items?.length > 1 && ` · ${e.items.length} món`}
                        {e.store && ` · ${e.store}`}
                      </small>
                    </span>
                    <span className="ct-row-tags">
                      {e.receiptImage && <span className="ct-tag" title="Có ảnh hóa đơn"><I name="receipt" size={13} /></span>}
                      <span className={`ct-tag ct-tag--${(e.source || "ACCOUNT").toLowerCase()}`}>{SOURCE_TEXT[e.source || "ACCOUNT"]}</span>
                    </span>
                    <span className="ct-row-amount">−{formatVND(e.amount)}</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </section>

        {/* ---------- Theo danh mục ---------- */}
        <aside className="db-card ct-side">
          <h3>Theo danh mục</h3>
          {categories.length === 0 ? (
            <p className="ct-muted">Chưa có dữ liệu.</p>
          ) : (
            <>
              <div className="ct-stack" aria-hidden="true">
                {categories.map((c) => (
                  <i key={c.category} style={{ width: `${total ? (c.amount / total) * 100 : 0}%`, background: CAT[c.category]?.color || CAT.Khác.color }} />
                ))}
              </div>
              <ul className="ct-cats">
                {categories.map((c) => (
                  <li key={c.category}>
                    <button type="button" className={catFilter === c.category ? "on" : ""} onClick={() => setCatFilter(catFilter === c.category ? "" : c.category)}>
                      <CatIcon category={c.category} size={32} />
                      <span className="ct-cats-main">
                        <b>{c.category}</b>
                        <small>
                          {c.count ? `${c.count} khoản · ${total ? Math.round((c.amount / total) * 100) : 0}%` : "Chưa có khoản chi"}
                          {Number(c.budget) > 0 && ` · Hạn mức ${formatVND(c.budget)}`}
                        </small>
                      </span>
                      <strong>{formatVND(c.amount)}</strong>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <button className="ct-add-category" type="button" onClick={() => setCategoryModalOpen(true)}>
            <I name="plus" size={16} /> Thêm danh mục
          </button>
        </aside>
      </div>

      {detail && (
        <DetailSheet
          expense={detail}
          canEdit={canManage}
          onClose={() => setDetail(null)}
          onDelete={remove}
          onEdit={(expense) => {
            setDetail(null);
            setEditing(expense);
          }}
        />
      )}

      {(adding || editing) && (
        <AddSheet
          initialMode={editing ? "manual" : adding}
          editing={editing}
          fund={fund}
          categories={availableCategories}
          onClose={() => {
            setAdding(null);
            setEditing(null);
          }}
          onSaved={(count, sum) => {
            const wasEditing = Boolean(editing);
            setAdding(null);
            setEditing(null);
            setReload((n) => n + 1);
            showToast(
              wasEditing
                ? `Đã cập nhật khoản chi ${formatVND(sum)}`
                : count > 1
                  ? `Đã lưu ${count} khoản chi, tổng ${formatVND(sum)}`
                  : `Đã lưu khoản chi ${formatVND(sum)}`,
            );
          }}
        />
      )}

      {categoryModalOpen && (
        <CategoryModal
          suggestions={[...new Set([...CATEGORY_SUGGESTIONS, ...Object.keys(categoryBudgets)])]}
          budgets={categoryBudgets}
          onClose={() => setCategoryModalOpen(false)}
          onSave={saveCategoryBudget}
        />
      )}

      {canManage && !adding && !editing && !detail && <Fab onClick={() => setAdding("manual")} />}

      {toast && <div className="ct-toast" role="status"><I name="check" size={16} /> {toast}</div>}
    </div>
  );
}

// Nút vàng "Thêm khoản chi": bấm vào thẳng bảng thêm (tab Nhập tay).
// Trong bảng vẫn có tab Quét hóa đơn / Giọng nói để đổi cách nhập.
function AddButton({ onClick }) {
  return (
    <button className="ct-add-btn" type="button" onClick={onClick}>
      <I name="plus" size={18} /> Thêm khoản chi
    </button>
  );
}

function CategoryModal({ suggestions, budgets, onClose, onSave }) {
  const [name, setName] = useState("");
  const [limit, setLimit] = useState(0);
  const [error, setError] = useState("");
  useEscape(onClose);

  const chooseSuggestion = (suggestion) => {
    setName(suggestion);
    setLimit(Number(budgets[suggestion]) || 0);
    setError("");
  };

  const submit = (event) => {
    event.preventDefault();
    const category = name.trim().replace(/\s+/g, " ");
    const amount = Number(limit);
    if (!category) {
      setError("Nhập tên danh mục trước khi lưu.");
      return;
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      setError("Hạn mức phải lớn hơn 0.");
      return;
    }
    onSave(category, amount);
  };

  return (
    <div className="ct-overlay ct-category-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="ct-category-dialog" role="dialog" aria-modal="true" aria-labelledby="ct-category-title">
        <header className="ct-category-head">
          <span className="ct-category-icon"><I name="box" size={19} /></span>
          <div>
            <h3 id="ct-category-title">Thêm danh mục</h3>
            <p>Tạo danh mục và đặt hạn mức chi hàng tháng.</p>
          </div>
          <button className="ct-icon-btn" type="button" aria-label="Đóng" onClick={onClose}><I name="close" /></button>
        </header>

        <form className="ct-category-form" onSubmit={submit}>
          <div className="ct-category-suggestions">
            <span>Gợi ý danh mục</span>
            <div>
              {suggestions.map((suggestion) => (
                <button
                  className={name === suggestion ? "on" : ""}
                  type="button"
                  key={suggestion}
                  aria-pressed={name === suggestion}
                  onClick={() => chooseSuggestion(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>

          <label className="ct-field">
            <span>Tên danh mục</span>
            <input
              type="text"
              value={name}
              onChange={(event) => { setName(event.target.value); setError(""); }}
              placeholder="VD: Đi lại, y tế, giải trí…"
              maxLength={40}
              required
              autoFocus
            />
          </label>

          <label className="ct-field">
            <span>Hạn mức hàng tháng</span>
            <span className="ct-category-money">
              <MoneyInput className="ct-num" value={limit} onChange={setLimit} placeholder="0" aria-label="Hạn mức hàng tháng" />
              <b>₫ / tháng</b>
            </span>
          </label>

          {error && <div className="ct-error" role="alert"><I name="alert" size={16} /> {error}</div>}

          <footer className="ct-category-foot">
            <button className="ct-category-cancel" type="button" onClick={onClose}>Hủy</button>
            <button className="db-btn db-btn--sm" type="submit">Lưu danh mục</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

// Nút tròn nổi góc dưới (chỉ hiện trên điện thoại): bấm vào thẳng bảng thêm
function Fab({ onClick }) {
  return (
    <div className="ct-fab">
      <button className="ct-fab-main" type="button" aria-label="Thêm khoản chi" onClick={onClick}>
        <I name="plus" size={26} />
      </button>
    </div>
  );
}

// ======================================================================
//  CHI TIẾT MỘT KHOẢN CHI
// ======================================================================
function DetailSheet({ expense: summary, canEdit, onClose, onDelete, onEdit }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(false);
  // Danh sách không kèm ảnh cho nhẹ: mở chi tiết thì tải thêm ảnh hóa đơn
  const [full, setFull] = useState(null);
  const expense = full || summary;

  useEffect(() => {
    if (!summary.hasReceipt || summary.receiptImage) return undefined;
    let active = true;
    getExpense(summary._id)
      .then((d) => active && setFull(d.expense))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [summary]);
  const items = expense.items?.length
    ? expense.items
    : [{ name: expense.title, qty: 1, price: expense.amount, category: expense.category }];
  const cats = byCategory(items);
  const itemsTotal = items.reduce((s, it) => s + lineTotal(it), 0);
  const discount = Math.max(0, itemsTotal - expense.amount);
  useEscape(onClose);

  return (
    <div className="ct-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="ct-drawer" role="dialog" aria-modal="true" aria-label={expense.title}>
        <header className="ct-drawer-head">
          <CatIcon category={expense.category} size={44} />
          <div>
            <h3>{expense.title}</h3>
            <p>{new Date(expense.date).toLocaleDateString("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" })}</p>
          </div>
          <button className="ct-icon-btn" type="button" aria-label="Đóng" onClick={onClose}><I name="close" /></button>
        </header>

        <div className="ct-drawer-body">
          <div className="ct-detail-amount">−{formatVND(expense.amount)}</div>
          <div className="ct-detail-tags">
            <span className="ct-tag" style={{ "--cat": CAT[expense.category]?.color || CAT.Khác.color }}><i className="ct-tag-dot" /> {expense.category}</span>
            <span className={`ct-tag ct-tag--${(expense.source || "ACCOUNT").toLowerCase()}`}>
              <I name={expense.source === "CASH" ? "cash" : "bank"} size={13} /> {SOURCE_TEXT[expense.source || "ACCOUNT"]}
            </span>
            {expense.store && <span className="ct-tag"><I name="store" size={13} /> {expense.store}</span>}
          </div>

          {expense.receiptImage && (
            <button type="button" className="ct-receipt-thumb" onClick={() => setZoom(true)}>
              <img src={expense.receiptImage} alt="Ảnh hóa đơn" />
              <span><I name="image" size={14} /> Xem ảnh hóa đơn</span>
            </button>
          )}

          <h4>Chi tiết {items.length} món</h4>
          <ul className="ct-items-view">
            {items.map((it, idx) => (
              <li key={idx}>
                <i style={{ background: CAT[it.category]?.color || CAT.Khác.color }} />
                <span className="ct-iv-name">
                  {it.name}
                  <small>{it.qty} {it.unit || "×"} {formatVND(it.price)}</small>
                </span>
                <b>{formatVND(lineTotal(it))}</b>
              </li>
            ))}
          </ul>
          <dl className="ct-sum">
            {discount > 0 && (
              <>
                <div><dt>Tạm tính</dt><dd>{formatVND(itemsTotal)}</dd></div>
                <div><dt>Giảm giá</dt><dd>−{formatVND(discount)}</dd></div>
              </>
            )}
            <div className="total"><dt>Tổng chi</dt><dd>{formatVND(expense.amount)}</dd></div>
          </dl>

          {cats.length > 1 && (
            <>
              <h4>Phân theo danh mục</h4>
              <ul className="ct-mini-cats">
                {cats.map((c) => (
                  <li key={c.category}>
                    <span><i style={{ background: CAT[c.category]?.color || CAT.Khác.color }} /> {c.category}</span>
                    <div className="ct-mini-bar"><i style={{ width: `${(c.amount / itemsTotal) * 100}%`, background: CAT[c.category]?.color || CAT.Khác.color }} /></div>
                    <b>{formatVND(c.amount)}</b>
                  </li>
                ))}
              </ul>
            </>
          )}

          {expense.note && <p className="ct-note">{expense.note}</p>}
          <p className="ct-muted ct-recorded">
            <I name="user" size={14} /> Ghi bởi {expense.createdBy || "thủ quỹ"}
            {expense.createdAt && ` lúc ${new Date(expense.createdAt).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}`}
          </p>
        </div>

        {canEdit && (
          <footer className="ct-drawer-foot">
            {confirming ? (
              <>
                <span className="ct-muted">Xóa và hoàn {formatVND(expense.amount)} vào quỹ?</span>
                <button className="db-btn db-btn--ghost db-btn--sm" type="button" onClick={() => setConfirming(false)}>Không</button>
                <button className="db-btn db-btn--danger db-btn--sm" type="button" disabled={busy} onClick={async () => { setBusy(true); await onDelete(expense).catch(() => setBusy(false)); }}>
                  {busy ? "Đang xóa…" : "Xóa khoản chi"}
                </button>
              </>
            ) : (
              <>
                <button className="ct-delete" type="button" onClick={() => setConfirming(true)}><I name="trash" size={16} /> Xóa</button>
                <button className="db-btn db-btn--sm ct-edit" type="button" onClick={() => onEdit(expense)}><I name="pencil" size={15} /> Sửa khoản chi</button>
              </>
            )}
          </footer>
        )}
      </section>

      {zoom && (
        <div className="ct-zoom" onClick={() => setZoom(false)}>
          <img src={expense.receiptImage} alt="Ảnh hóa đơn" />
        </div>
      )}
    </div>
  );
}

function useEscape(onClose) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

// ======================================================================
//  THÊM KHOẢN CHI: QUÉT HÓA ĐƠN / GIỌNG NÓI / NHẬP TAY
// ======================================================================
// Khoản chi đã lưu -> bản nháp để sửa
const draftFromExpense = (e) =>
  emptyDraft({
    title: e.title,
    store: e.store || "",
    date: isoDay(new Date(e.date)),
    source: e.source || "ACCOUNT",
    note: e.note || "",
    image: e.receiptImage || "",
    items: (e.items?.length
      ? e.items
      : [{ name: e.title, qty: 1, price: e.amount, category: e.category }]
    ).map((it) => newItem({ ...it, manualCategory: true })),
    discount: Math.max(
      0,
      (e.items || []).reduce((s, it) => s + lineTotal(it), 0) - e.amount,
    ),
  });

const hasContent = (d) =>
  d && (d.title.trim() || d.items.some((it) => it.name.trim() || Number(it.price)));

function AddSheet({ initialMode, editing, fund, categories = CATEGORIES, onClose, onSaved }) {
  const [mode, setMode] = useState(initialMode);
  const [draft, setDraft] = useState(() =>
    editing
      ? draftFromExpense(editing)
      : initialMode === "manual"
        ? emptyDraft({ items: [newItem()] })
        : null,
  );
  // Bản nháp còn dở từ lần trước (không áp dụng khi đang sửa khoản cũ)
  const [saved, setSaved] = useState(() => (editing ? null : store.get(DRAFT_KEY, null)));
  useEscape(onClose);

  // Tự lưu nháp mỗi khi sửa (không lưu ảnh vì quá nặng)
  useEffect(() => {
    if (editing || saved) return;
    if (hasContent(draft)) store.set(DRAFT_KEY, { mode, draft: { ...draft, image: "" }, at: Date.now() });
  }, [draft, mode, editing, saved]);

  const switchMode = (m) => {
    setMode(m);
    setDraft(m === "manual" ? emptyDraft({ items: [newItem()] }) : null);
  };
  const resume = () => {
    setMode(saved.mode === "scan" || saved.mode === "voice" ? saved.mode : "manual");
    setDraft(saved.draft);
    setSaved(null);
  };
  const discardSaved = () => {
    store.set(DRAFT_KEY, null);
    setSaved(null);
  };
  // Hủy hẳn thì bỏ nháp; đóng bằng nút X / bấm ra ngoài thì giữ để lần sau tiếp tục
  const cancel = () => {
    if (!editing) store.set(DRAFT_KEY, null);
    onClose();
  };
  const done = (count, sum) => {
    if (!editing) store.set(DRAFT_KEY, null);
    onSaved(count, sum);
  };

  return (
    <div className="ct-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="ct-sheet" role="dialog" aria-modal="true" aria-label={editing ? "Sửa khoản chi" : "Thêm khoản chi"}>
        <header className="ct-sheet-head">
          <h3>{editing ? "Sửa khoản chi" : "Thêm khoản chi"}</h3>
          {editing ? <span className="ct-sp" /> : (
          <div className="ct-tabs" role="tablist">
            {[
              ["scan", "camera", "Quét hóa đơn"],
              ["voice", "mic", "Giọng nói"],
              ["manual", "keyboard", "Nhập tay"],
            ].map(([key, icon, label]) => (
              <button key={key} type="button" role="tab" aria-selected={mode === key} className={`ct-tab${mode === key ? " on" : ""}`} onClick={() => switchMode(key)}>
                <I name={icon} size={16} /> <span>{label}</span>
              </button>
            ))}
          </div>
          )}
          <button className="ct-icon-btn" type="button" aria-label="Đóng" onClick={onClose}><I name="close" /></button>
        </header>

        {saved && (
          <div className="ct-resume">
            <I name="draft" size={18} />
            <span>
              Bạn đang nhập dở <b>{saved.draft.title || "một khoản chi"}</b> ({saved.draft.items.length} món,{" "}
              {formatVND(saved.draft.items.reduce((s, it) => s + lineTotal(it), 0))})
            </span>
            <button className="db-btn db-btn--ghost db-btn--sm" type="button" onClick={discardSaved}>Bỏ</button>
            <button className="db-btn db-btn--sm" type="button" onClick={resume}>Tiếp tục</button>
          </div>
        )}

        {!draft && mode === "scan" && <ScanStep onResult={(d) => setDraft({ ...d, items: withMemory(d.items, categories) })} />}
        {!draft && mode === "voice" && <VoiceStep onResult={(d) => setDraft({ ...d, items: withMemory(d.items, categories) })} categories={categories} />}
        {draft && (
          <ReviewForm
            draft={draft}
            setDraft={setDraft}
            fund={fund}
            categories={categories}
            editing={editing}
            onBack={mode === "manual" || editing ? null : () => setDraft(null)}
            onCancel={cancel}
            onSaved={done}
          />
        )}
      </section>
    </div>
  );
}

const emptyDraft = (fields = {}) => ({
  title: "",
  store: "",
  date: isoDay(new Date()),
  source: "CASH",
  items: [],
  discount: 0,
  receiptTotal: null,
  image: "",
  transcript: "",
  note: "",
  ...fields,
});

// ---------- Quét hóa đơn ----------
function ScanStep({ onResult }) {
  const [image, setImage] = useState("");
  const [status, setStatus] = useState("idle"); // idle | reading | error
  const [size, setSize] = useState("");
  const [error, setError] = useState("");
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const [drag, setDrag] = useState(false);

  const read = async (file) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Hãy chọn một tệp ảnh (JPG, PNG…)");
      return;
    }
    setStatus("reading");
    setError("");
    let url = "";
    try {
      // Thu nhỏ ảnh trước khi gửi: nhanh hơn và đỡ tốn 4G
      const small = await compressImage(file).catch(() => null);
      url = small?.dataUrl || (await toDataUrl(file));
      setImage(url);
      setSize(small ? `${kb(small.before)} → ${kb(small.after)}` : "");
      const { text } = await scanReceipt(url);
      const r = parseReceiptText(text);
      if (!r.items.length) throw new Error("Không tìm thấy món nào trên hóa đơn. Hãy chụp rõ hơn hoặc nhập tay.");
      onResult(
        emptyDraft({
          title: r.store ? `Mua ở ${titleCase(r.store)}` : "Hóa đơn",
          store: titleCase(r.store),
          items: r.items,
          discount: r.discount || 0,
          receiptTotal: r.total,
          image: url,
          source: "CASH",
        }),
      );
    } catch (err) {
      // Máy chủ chưa bật đọc ảnh tự động: vẫn giữ ảnh làm chứng từ và cho nhập món
      if (err.status === 501 && url) {
        onResult(emptyDraft({ title: "Hóa đơn", image: url, items: [newItem()], ocrOff: true }));
        return;
      }
      setStatus("error");
      setError(err.message);
    }
  };

  return (
    <div className="ct-step">
      {status === "reading" ? (
        <div className="ct-scanning">
          <div className="ct-scan-img">
            {image && <img src={image} alt="Hóa đơn đang đọc" />}
            <span className="ct-scan-line" />
          </div>
          <p><I name="spark" size={16} /> {image ? "Đang đọc hóa đơn và phân loại từng món…" : "Đang chuẩn bị ảnh…"}</p>
          {size && <small className="ct-muted">Đã thu nhỏ ảnh: {size}</small>}
        </div>
      ) : (
        <>
          <div
            className={`ct-drop${drag ? " drag" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); read(e.dataTransfer.files[0]); }}
          >
            <span className="ct-drop-icon"><I name="receipt" size={28} /></span>
            <b>Chụp hoặc tải ảnh hóa đơn</b>
            <p>App sẽ tự đọc tên món, số lượng, giá tiền và chia vào từng danh mục.</p>
            <div className="ct-drop-actions">
              <button className="db-btn" type="button" onClick={() => cameraRef.current?.click()}><I name="camera" size={16} /> Chụp ảnh</button>
              <button className="db-btn db-btn--ghost" type="button" onClick={() => fileRef.current?.click()}><I name="image" size={16} /> Chọn ảnh</button>
            </div>
            <small>hoặc kéo thả ảnh vào đây</small>
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => read(e.target.files[0])} />
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => read(e.target.files[0])} />
          </div>
          {error && <div className="ct-error"><I name="alert" size={16} /> {error}</div>}
          <ul className="ct-tips">
            <li>Đặt hóa đơn trên nền phẳng, đủ sáng, chụp thẳng và thấy hết dòng <b>Tổng cộng</b>.</li>
            <li>Sau khi đọc xong bạn vẫn sửa được từng món trước khi lưu.</li>
          </ul>
        </>
      )}
    </div>
  );
}

const toDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
const titleCase = (s) =>
  String(s || "").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

// ---------- Giọng nói ----------
function VoiceStep({ onResult, categories = CATEGORIES }) {
  const [listening, setListening] = useState(false);
  const [text, setText] = useState("");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState("");
  const recRef = useRef(null);

  useEffect(() => () => recRef.current?.abort(), []);

  const analyze = (sentence = text) => {
    const r = parseSpeech(sentence);
    if (!r.items.length) {
      setError("Chưa nghe thấy số tiền nào. Hãy nói kèm giá, ví dụ: \"rau 25 nghìn\".");
      return;
    }
    onResult(
      emptyDraft({
        title: r.title,
        store: r.place,
        date: r.date,
        source: r.source || "CASH",
        items: r.items,
        transcript: sentence,
      }),
    );
  };

  const start = () => {
    setError("");
    if (!window.isSecureContext) {
      setError("Micro chỉ dùng được khi trang mở bằng HTTPS (bản đã deploy). Tạm thời hãy gõ câu vào ô bên dưới.");
      return;
    }
    if (!SpeechRecognition) {
      setError("Trình duyệt này chưa hỗ trợ nhận giọng nói. Hãy dùng Chrome/Edge, hoặc gõ câu vào ô bên dưới.");
      return;
    }
    const rec = new SpeechRecognition();
    rec.lang = "vi-VN";
    rec.interimResults = true;
    rec.continuous = true;
    let finalText = text ? `${text} ` : "";
    rec.onresult = (e) => {
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += `${t} `;
        else live += t;
      }
      setText(finalText.trim());
      setInterim(live);
    };
    rec.onerror = (e) => {
      setError(
        e.error === "not-allowed"
          ? "Bạn chưa cho phép dùng micro. Hãy bấm biểu tượng ổ khóa cạnh địa chỉ trang để bật."
          : e.error === "no-speech"
            ? "Không nghe thấy gì. Thử nói to và gần micro hơn."
            : "Không nhận được giọng nói, hãy thử lại.",
      );
    };
    rec.onend = () => {
      setListening(false);
      setInterim("");
    };
    recRef.current = rec;
    rec.start();
    setListening(true);
  };

  const stop = () => recRef.current?.stop();
  const preview = useMemo(() => {
    if (!text.trim()) return null;
    const r = parseSpeech(text);
    return { ...r, items: withMemory(r.items, categories) };
  }, [categories, text]);

  return (
    <div className="ct-step ct-voice">
      <button type="button" className={`ct-mic${listening ? " on" : ""}`} onClick={listening ? stop : start} aria-label={listening ? "Dừng nghe" : "Bắt đầu nói"}>
        <I name="mic" size={34} />
      </button>
      <p className="ct-voice-hint">
        {listening ? "Đang nghe… bấm lần nữa để dừng" : "Bấm micro rồi đọc các khoản đã chi, kèm giá tiền"}
      </p>

      <div className="ct-transcript">
        <textarea
          rows={3}
          value={text + (interim ? ` ${interim}` : "")}
          onChange={(e) => setText(e.target.value)}
          placeholder="Hoặc gõ vào đây, ví dụ: rau 25 nghìn, thịt 85k bằng tiền mặt"
        />
      </div>

      {!text && (
        <div className="ct-examples">
          <span>Thử nói:</span>
          {EXAMPLES.map((ex) => (
            <button key={ex} type="button" onClick={() => setText(ex)}>“{ex}”</button>
          ))}
        </div>
      )}

      {preview?.items.length > 0 && (
        <div className="ct-voice-preview">
          <span className="ct-muted">Nhận ra {preview.items.length} món:</span>
          {preview.items.map((it) => (
            <span key={it.id} className="ct-pill" style={{ "--cat": CAT[it.category]?.color || CAT.Khác.color }}>
              <i /> {it.name} · {formatVND(lineTotal(it))}
            </span>
          ))}
          {preview.source && <span className="ct-pill">{SOURCE_TEXT[preview.source]}</span>}
        </div>
      )}

      {error && <div className="ct-error"><I name="alert" size={16} /> {error}</div>}

      <div className="ct-step-foot">
        <span className="ct-muted">Mẹo: nói “bằng tiền mặt” hoặc “chuyển khoản”, “hôm qua”… app sẽ tự điền.</span>
        <button className="db-btn" type="button" disabled={!text.trim()} onClick={() => { stop(); analyze(); }}>
          <I name="spark" size={16} /> Phân tích
        </button>
      </div>
    </div>
  );
}

// ---------- Xem lại & sửa trước khi lưu ----------
const QUICK = [5000, 10000, 20000, 50000, 100000];

function ReviewForm({ draft, setDraft, fund, categories = CATEGORIES, editing, onBack, onCancel, onSaved }) {
  const [splitMode, setSplitMode] = useState("single"); // single | split
  const [activeId, setActiveId] = useState(null); // món đang nhập giá -> hiện nút cộng nhanh
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (fields) => setDraft((d) => ({ ...d, ...fields }));
  const setItem = (id, fields) =>
    setDraft((d) => ({
      ...d,
      items: d.items.map((it) =>
        it.id !== id
          ? it
          : {
              ...it,
              ...fields,
              // Đổi tên mà chưa tự chọn danh mục thì phân loại lại
              ...(fields.name !== undefined && !it.manualCategory ? { category: smartClassify(fields.name, categories) } : {}),
            },
      ),
    }));

  const subtotal = draft.items.reduce((s, it) => s + lineTotal(it), 0);
  const discount = Number(draft.discount) || 0;
  const total = Math.max(0, subtotal - discount);
  const cats = byCategory(draft.items.filter((it) => lineTotal(it) > 0));
  const mainCat = cats[0]?.category || "Khác";
  // Đang sửa: số tiền cũ sẽ được hoàn lại trước, nên được tính vào số dư có thể dùng
  const refund = (s) => (editing && (editing.source || "ACCOUNT") === s ? editing.amount : 0);
  const availableOf = (s) => (s === "CASH" ? fund.cash : fund.account) + refund(s);
  const available = availableOf(draft.source);
  const mismatch = draft.receiptTotal && Math.abs(draft.receiptTotal - total) >= 1000;
  const canSplit = cats.length > 1 && !editing;
  const activeItem = draft.items.find((it) => it.id === activeId);

  const save = async () => {
    setError("");
    const items = draft.items.filter((it) => it.name.trim() && lineTotal(it) > 0);
    if (!items.length) return setError("Thêm ít nhất một món có tên và giá tiền.");
    if (total > available) return setError(`${SOURCE_TEXT[draft.source]} chỉ còn ${formatVND(available)}, không đủ cho khoản chi này.`);
    const clean = (list) => list.map(({ name, qty, unit, price, category }) => ({ name: name.trim(), qty: Number(qty), unit, price: Number(price), category }));
    const base = { date: draft.date, source: draft.source, store: draft.store, note: draft.note, receiptImage: draft.image || undefined };

    setBusy(true);
    try {
      if (editing) {
        await updateExpense(editing._id, { ...base, title: draft.title || items[0].name, amount: total, category: mainCat, items: clean(items) });
        onSaved(1, total);
      } else if (splitMode === "split" && canSplit) {
        // Tách thành nhiều khoản theo danh mục; giảm giá chia theo tỷ lệ
        let left = total;
        for (const [i, c] of cats.entries()) {
          const part = i === cats.length - 1 ? left : Math.round((c.amount / subtotal) * total);
          left -= part;
          await createExpense({
            ...base,
            title: `${draft.title || "Khoản chi"} · ${c.category}`,
            amount: part,
            category: c.category,
            items: clean(items.filter((it) => it.category === c.category)),
          });
        }
        onSaved(cats.length, total);
      } else {
        await createExpense({ ...base, title: draft.title || items[0].name, amount: total, category: mainCat, items: clean(items) });
        onSaved(1, total);
      }
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="ct-review">
      {(draft.image || draft.transcript) && (
        <div className="ct-review-source">
          {draft.image ? (
            <img src={draft.image} alt="Ảnh hóa đơn" />
          ) : (
            <blockquote><I name="mic" size={15} /> “{draft.transcript}”</blockquote>
          )}
          {onBack && <button className="db-btn db-btn--ghost db-btn--sm" type="button" onClick={onBack}>{draft.image ? "Quét ảnh khác" : "Nói lại"}</button>}
        </div>
      )}

      <div className="ct-review-form">
        {(draft.image || draft.transcript) && (
          <div className="ct-ai-note">
            <I name="spark" size={15} />{" "}
            {draft.ocrOff
              ? "Chưa đọc tự động được hóa đơn. Ảnh đã được giữ lại, bạn nhập các món bên dưới nhé (danh mục tự chọn theo tên món)."
              : `Đã tự điền ${draft.items.length} món và phân loại. Kiểm tra lại trước khi lưu nhé.`}
          </div>
        )}

        <div className="ct-grid2">
          <label className="ct-field">
            <span>Tên khoản chi</span>
            <input value={draft.title} onChange={(e) => set({ title: e.target.value })} placeholder="VD: Đi chợ cuối tuần" maxLength={100} />
          </label>
          <label className="ct-field">
            <span>Ngày chi</span>
            <input type="date" value={draft.date} max={isoDay(new Date())} onChange={(e) => set({ date: e.target.value })} />
          </label>
        </div>

        <div className="ct-field">
          <span>Trả bằng</span>
          <div className="ct-seg">
            {["CASH", "ACCOUNT"].map((s) => (
              <button key={s} type="button" className={draft.source === s ? "on" : ""} onClick={() => set({ source: s })}>
                <I name={s === "CASH" ? "cash" : "bank"} size={16} />
                <span>{SOURCE_TEXT[s]}<small>còn {formatVND(availableOf(s))}</small></span>
              </button>
            ))}
          </div>
        </div>

        {/* Bảng món */}
        <div className="ct-items">
          <div className="ct-items-head">
            <span>Món</span><span>SL</span><span>Đơn giá</span><span>Thành tiền</span><span />
          </div>
          {draft.items.map((it) => (
            <div className="ct-item" key={it.id}>
              <div className="ct-item-name">
                <select
                  className="ct-cat-select"
                  value={it.category}
                  style={{ "--cat": CAT[it.category]?.color || CAT.Khác.color }}
                  onChange={(e) => {
                    setItem(it.id, { category: e.target.value, manualCategory: true });
                    rememberCategory(it.name, e.target.value); // lần sau tự chọn đúng
                  }}
                  aria-label="Danh mục"
                  title={it.category}
                >
                  {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <input value={it.name} onChange={(e) => setItem(it.id, { name: e.target.value })} placeholder="Tên món" aria-label="Tên món" />
              </div>
              <input className="ct-num" type="text" inputMode="decimal" value={it.qty} onFocus={() => setActiveId(it.id)} onChange={(e) => setItem(it.id, { qty: e.target.value.replace(/[^d.,]/g, "").replace(",", ".") })} aria-label="Số lượng" />
              <MoneyInput className="ct-num" value={it.price} onFocus={() => setActiveId(it.id)} onChange={(v) => setItem(it.id, { price: v })} placeholder="0" aria-label="Đơn giá" />
              <b className="ct-line-total">{formatVND(lineTotal(it))}</b>
              <button className="ct-icon-btn sm" type="button" aria-label="Xóa món" onClick={() => setDraft((d) => ({ ...d, items: d.items.filter((x) => x.id !== it.id) }))}>
                <I name="close" size={15} />
              </button>
              <span className="ct-item-cat" style={{ color: CAT[it.category]?.color || CAT.Khác.color }}>{it.category}</span>
            </div>
          ))}
          {activeItem && (
            <div className="ct-quick">
              <span>Cộng nhanh vào giá “{activeItem.name || "món này"}”:</span>
              {QUICK.map((v) => (
                <button key={v} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setItem(activeItem.id, { price: (Number(activeItem.price) || 0) + v })}>
                  +{v / 1000}k
                </button>
              ))}
              {Number(activeItem.price) > 0 && (
                <button type="button" className="clear" onMouseDown={(e) => e.preventDefault()} onClick={() => setItem(activeItem.id, { price: 0 })}>Xóa</button>
              )}
            </div>
          )}
          <button className="ct-add-item" type="button" onClick={() => {
            const item = newItem();
            setDraft((d) => ({ ...d, items: [...d.items, item] }));
            setActiveId(item.id);
          }}>
            <I name="plus" size={15} /> Thêm món
          </button>
        </div>

        <dl className="ct-sum">
          <div><dt>Tạm tính ({draft.items.length} món)</dt><dd>{formatVND(subtotal)}</dd></div>
          <div>
            <dt>Giảm giá</dt>
            <dd><MoneyInput className="ct-num ct-discount" value={draft.discount} placeholder="0" onChange={(v) => set({ discount: v })} aria-label="Giảm giá" /></dd>
          </div>
          <div className="total"><dt>Tổng chi</dt><dd>{formatVND(total)}</dd></div>
        </dl>

        {mismatch && (
          <div className="ct-warn"><I name="alert" size={16} />
            Tổng các món ({formatVND(total)}) khác tổng trên hóa đơn ({formatVND(draft.receiptTotal)}), lệch {formatVND(Math.abs(draft.receiptTotal - total))}. Kiểm tra lại các dòng nhé.
          </div>
        )}

        {cats.length > 0 && (
          <div className="ct-breakdown">
            <div className="ct-stack sm">
              {cats.map((c) => <i key={c.category} style={{ width: `${(c.amount / subtotal) * 100}%`, background: CAT[c.category]?.color || CAT.Khác.color }} />)}
            </div>
            <div className="ct-breakdown-list">
              {cats.map((c) => (
                <span key={c.category}><i style={{ background: CAT[c.category]?.color || CAT.Khác.color }} /> {c.category} <b>{formatVND(c.amount)}</b></span>
              ))}
            </div>
          </div>
        )}

        {canSplit && (
          <div className="ct-split">
            <label className={splitMode === "single" ? "on" : ""}>
              <input type="radio" name="split" checked={splitMode === "single"} onChange={() => setSplitMode("single")} />
              <span><b>Lưu thành 1 khoản</b><small>Danh mục chính: {mainCat}</small></span>
            </label>
            <label className={splitMode === "split" ? "on" : ""}>
              <input type="radio" name="split" checked={splitMode === "split"} onChange={() => setSplitMode("split")} />
              <span><b>Tách theo danh mục</b><small>{cats.length} khoản: {cats.map((c) => c.category).join(", ")}</small></span>
            </label>
          </div>
        )}

        <label className="ct-field">
          <span>Ghi chú (không bắt buộc)</span>
          <input value={draft.note} onChange={(e) => set({ note: e.target.value })} placeholder="VD: Mua cho bữa lẩu cuối tuần" maxLength={200} />
        </label>

        {total > available && (
          <div className="ct-warn"><I name="alert" size={16} /> {SOURCE_TEXT[draft.source]} chỉ còn {formatVND(available)}. Chọn nguồn khác hoặc chuyển đổi tiền ở trang Quỹ chung.</div>
        )}
        {error && <div className="ct-error"><I name="alert" size={16} /> {error}</div>}
      </div>

      <footer className="ct-sheet-foot">
        <div className="ct-foot-total">
          <span>Tổng chi</span>
          <b>{formatVND(total)}</b>
        </div>
        <button className="db-btn db-btn--ghost" type="button" onClick={onCancel}>Hủy</button>
        <button className="db-btn" type="button" disabled={busy || total <= 0} onClick={save}>
          {busy ? "Đang lưu…" : editing ? "Lưu thay đổi" : splitMode === "split" && canSplit ? `Lưu ${cats.length} khoản` : "Lưu khoản chi"}
        </button>
      </footer>
    </div>
  );
}
