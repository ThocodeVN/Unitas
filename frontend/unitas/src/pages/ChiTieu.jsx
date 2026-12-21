import { useEffect, useMemo, useRef, useState } from "react";
import useLiveRefresh from "../utils/useLiveRefresh";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { formatVND } from "../utils/format";
import {
  createExpense,
  deleteExpense,
  getExpense,
  listCategories,
  listExpenses,
  listDeletedExpenses,
  restoreExpense,
  listIncomes,
  saveCategory,
  aiReady,
  warmAi,
  parseSpeechAi,
  scanReceipt,
  updateExpense,
} from "../services/expenseApi";
import CameraScan, { cameraSupported } from "../components/CameraScan";
import { prepareForOcr, readImageText, warmUpOcr } from "../utils/ocr";
import { getFund } from "../services/fundApi";
import {
  CATEGORIES,
  otherLast,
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
  "Tiền nhà": { color: "#e3b51e", icon: "house" },
  Internet: { color: "#8b5cf6", icon: "wifi" },
  "Sửa chữa": { color: "#ef4444", icon: "wrench" },
  Khác: { color: "#8a8a84", icon: "dots" },
};
// Quỹ chỉ còn một số dư: khoản chi cũ ghi "tiền mặt" cũng hiện là "Quỹ"
const SOURCE_TEXT = { CASH: "Quỹ", ACCOUNT: "Quỹ", MEMBER: "Trả trước" };
const SOURCE_ICON = { CASH: "bank", ACCOUNT: "bank", MEMBER: "user" };

// Nhãn nguồn tiền của khoản chi; tiền túi thì kèm trạng thái hoàn tiền
const sourceLabel = (e) => {
  const s = e.source || "ACCOUNT";
  if (s !== "MEMBER") return SOURCE_TEXT[s];
  if (e.approval === "PENDING") return "Trả trước · chờ duyệt";
  if (e.approval === "REJECTED") return "Trả trước · bị từ chối";
  if (e.reimbursedAt) return "Trả trước · đã trả lại";
  if (e.settledAt) return "Trả trước · đã trả khi quyết toán";
  return e.refundPreference === "NOW" ? "Trả trước · chờ trả lại" : "Trả trước · trừ kỳ sau";
};
const WEEKDAY = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
const EXAMPLES = [
  "Đi chợ mua rau 25 nghìn, thịt ba chỉ 85 nghìn và 2 hộp sữa 30k",
  "Tiền điện tháng 11 1 triệu 2 chuyển khoản",
  "Hôm qua mua giấy vệ sinh 68 nghìn với nước rửa chén 39k",
  "Sửa vòi nước hết 150 nghìn",
];

const SpeechRecognition =
  typeof window !== "undefined" &&
  (window.SpeechRecognition || window.webkitSpeechRecognition);

const isIPhone = typeof navigator !== "undefined" && /iPhone|iPad|iPod/.test(navigator.userAgent);
const IPHONE_HINT = "Trên iPhone: bấm vào ô chữ bên dưới, rồi bấm biểu tượng micro trên bàn phím để nói. Nói xong bấm Phân tích.";

// Các trình duyệt nhân Chrome này có sẵn API micro nhưng không có dịch vụ chuyển giọng nói thành chữ
function unsupportedBrowser() {
  const ua = navigator.userAgent;
  if (/coc_coc_browser/i.test(ua)) return "Cốc Cốc";
  if (/\bOPR\//.test(ua)) return "Opera";
  if (/Vivaldi/i.test(ua)) return "Vivaldi";
  if (navigator.brave) return "Brave";
  return "";
}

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
const DRAFT_IMAGE_KEY = "unitas_expense_draft_image"; // ảnh hóa đơn của bản nháp (lưu riêng vì nặng)
const MEMORY_KEY = "unitas_category_memory";
const CATEGORY_SUGGESTIONS = [...CATEGORIES, "Đi lại", "Y tế", "Giải trí"];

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
  items.map((it) => {
    const remembered = store.get(MEMORY_KEY, {})[memoryKey(it.name)];
    if (categories.includes(remembered)) return { ...it, category: remembered };
    // Món do AI phân loại thì giữ nguyên, không đoán lại theo từ khóa
    return it.manualCategory ? it : { ...it, category: smartClassify(it.name, categories) };
  });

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
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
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
  house: <><path d="m3 11 9-7 9 7" /><path d="M5 10v10h14V10M10 20v-6h4v6" /></>,
  wifi: <><path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0" /><circle cx="12" cy="19.5" r="1" /></>,
  wrench: <path d="M14.5 6.5a4 4 0 0 0 5 5L21 13l-8 8-3-3 6.5-6.5-1.5-1.5L8.5 16.5l-3-3 8-8z" />,
  dots: <><circle cx="5" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="19" cy="12" r="1.3" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" /></>,
  keyboard: <><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></>,
  alert: <><path d="M12 3 2 20h20z" /><path d="M12 10v4M12 17h.01" /></>,
  user: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c0-3.5 3.1-6 7-6s7 2.5 7 6" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  store: <><path d="M3 9l2-5h14l2 5M4 9v11h16V9" /><path d="M3 9h18M9 20v-6h6v6" /></>,
  pencil: <path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />,
  draft: <><path d="M5 3h10l4 4v14H5z" /><path d="M9 12h6M9 16h4" /></>,
  filter: <path d="M4 6h16M7 12h10M10 18h4" />,
};

// Bộ lọc thu/chi và nguồn tiền: dùng chung cho ô chọn (máy tính) và bảng lọc (điện thoại)
const TYPE_OPTIONS = [
  ["", "Thu và chi"],
  ["out", "Chỉ khoản chi"],
  ["in", "Chỉ khoản thu"],
  ["deleted", "Đã xóa (khôi phục được)"],
];
const SOURCE_OPTIONS = [
  ["", "Mọi khoản"],
  ["FUND", "Chi từ quỹ"],
  ["MEMBER", "Thành viên trả trước"],
];

// Bảng lọc trượt từ dưới lên (chỉ dùng trên điện thoại): nút to, bấm một chạm
function FilterSheet({ typeFilter, sourceFilter, onType, onSource, onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const group = (title, options, value, onChange) => (
    <fieldset className="ct-fsheet-group">
      <legend>{title}</legend>
      <div className="ct-fsheet-options">
        {options.map(([v, label]) => (
          <button key={v || "all"} type="button" className={value === v ? "on" : ""} aria-pressed={value === v} onClick={() => onChange(v)}>
            {value === v && <I name="check" size={15} />} {label}
          </button>
        ))}
      </div>
    </fieldset>
  );

  return (
    <div className="ct-fsheet-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ct-fsheet" role="dialog" aria-modal="true" aria-label="Lọc giao dịch">
        <span className="ct-fsheet-grip" aria-hidden="true" />
        <div className="ct-fsheet-head">
          <h3>Lọc giao dịch</h3>
          {(typeFilter || sourceFilter) && (
            <button type="button" className="ct-fsheet-reset" onClick={() => { onType(""); onSource(""); }}>Đặt lại</button>
          )}
        </div>
        {group("Loại", TYPE_OPTIONS, typeFilter, onType)}
        {typeFilter !== "in" && typeFilter !== "deleted" && group("Nguồn tiền", SOURCE_OPTIONS, sourceFilter, onSource)}
        <button className="db-btn ct-fsheet-done" type="button" onClick={onClose}>Xong</button>
      </div>
    </div>
  );
}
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
const isCounted = (e) => e.approval !== "REJECTED";

export default function ChiTieu() {
  // Mọi thành viên đều thêm, sửa, xóa được khoản chi (đỡ việc cho thủ quỹ).
  // Muốn giới hạn lại thì đổi thành: const canManage = isTreasurer;
  const canManage = true;
  // Chỉ thủ quỹ giữ tiền quỹ: thành viên chi tiêu là "trả trước" (thủ quỹ duyệt rồi trả lại / trừ tháng sau)
  const { isTreasurer } = useOutletContext() || {};
  const [expenses, setExpenses] = useState(null);
  const [fund, setFund] = useState({ cash: 0, account: 0 });
  const [error, setError] = useState("");
  const [month, setMonth] = useState(() => monthKey(new Date()));
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [detail, setDetail] = useState(null);
  // Khoản thu = tiền thành viên đóng vào quỹ (đã được thủ quỹ xác nhận)
  const [incomes, setIncomes] = useState([]);
  const [incomeDetail, setIncomeDetail] = useState(null);
  const [typeFilter, setTypeFilter] = useState(""); // "" = cả thu và chi | "out" | "in"
  const [filterOpen, setFilterOpen] = useState(false);
  const filterCount = (typeFilter ? 1 : 0) + (sourceFilter ? 1 : 0);
  const [categoryModalOpen, setCategoryModalOpen] = useState(false); // true = thêm mới, "tên" = sửa hạn mức danh mục đó
  // Danh mục và hạn mức lưu trên máy chủ theo phòng: cả phòng dùng chung
  const [roomCategories, setRoomCategories] = useState([]);
  const categoryBudgets = useMemo(
    () => Object.fromEntries(roomCategories.filter((c) => c.budget > 0).map((c) => [c.name, c.budget])),
    [roomCategories],
  );
  const availableCategories = useMemo(
    () => otherLast([...new Set([...CATEGORIES, ...roomCategories.map((c) => c.name)])]),
    [roomCategories],
  );
  // Mở thẳng form từ nơi khác (VD nút nhanh ở Tổng quan): /giao-dich?them=1 (hoặc ?them=quet, ?them=noi)
  const [searchParams, setSearchParams] = useSearchParams();
  const [adding, setAdding] = useState(() => {
    const want = searchParams.get("them");
    return !want ? null : want === "quet" ? "scan" : want === "noi" ? "voice" : "manual";
  }); // "scan" | "voice" | "manual"
  // Bỏ ?them= khỏi địa chỉ để tải lại trang không tự mở form lần nữa
  useEffect(() => {
    if (searchParams.get("them")) setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);
  const [editing, setEditing] = useState(null); // khoản chi đang sửa
  const [reload, setReload] = useState(0);
  const [toast, setToast] = useState("");

  useEffect(() => {
    let active = true;
    // Chỉ tải tháng đang xem (kèm tháng trước để so sánh), không tải cả lịch sử
    Promise.all([listExpenses(month), getFund(), listCategories(), listIncomes(month)])
      .then(([e, f, c, inc]) => {
        if (!active) return;
        setExpenses(e.expenses);
        setIncomes(inc.incomes);
        setFund({ cash: 0, account: f.fundBalance ?? 0, living: f.breakdown?.balance ?? null }); // một quỹ
        setRoomCategories(c.categories);
        setError("");
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload, month]);
  // Thành viên khác thêm / sửa khoản chi: tự hiện ra (dừng khi đang nhập form)
  useLiveRefresh(() => setReload((n) => n + 1), { paused: !!adding || !!editing || !!categoryModalOpen });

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
  // Khoản trả trước bị từ chối vẫn hiện trong danh sách nhưng không cộng vào tổng
  const total = inMonth.filter(isCounted).reduce((s, e) => s + e.amount, 0);
  const lastTotal = lastMonth.filter(isCounted).reduce((s, e) => s + e.amount, 0);
  const change = lastTotal ? Math.round(((total - lastTotal) / lastTotal) * 100) : null;
  const memberTotal = inMonth.filter((e) => e.source === "MEMBER" && isCounted(e)).reduce((s, e) => s + e.amount, 0);
  const incomeInMonth = useMemo(
    () => incomes.filter((i) => monthKey(i.date) === month),
    [incomes, month],
  );
  const incomeTotal = incomeInMonth.reduce((s, i) => s + i.amount, 0);
  const isThisMonth = month === monthKey(new Date());
  const daysPassed = isThisMonth ? new Date().getDate() : Number(new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate());

  const categories = useMemo(() => {
    const map = new Map(CATEGORIES.map((c) => [c, { category: c, amount: 0, count: 0 }]));
    for (const [category, budget] of Object.entries(categoryBudgets)) {
      const current = map.get(category) || { category, amount: 0, count: 0 };
      map.set(category, { ...current, budget: Number(budget) || 0 });
    }
    for (const e of inMonth.filter(isCounted)) {
      const row = map.get(e.category) || map.get("Khác");
      row.amount += e.amount;
      row.count += 1;
    }
    // Nhiều tiền trước, riêng "Khác" luôn ở cuối
    return [...map.values()]
      .filter((r) => r.count || Number(r.budget) > 0)
      .sort((a, b) => (a.category === "Khác") - (b.category === "Khác") || b.amount - a.amount);
  }, [categoryBudgets, inMonth]);

  // ----- Lọc & nhóm theo ngày -----
  const q = query.trim().toLowerCase();
  const shownOut = typeFilter === "in" ? [] : inMonth.filter((e) => {
    if (catFilter && e.category !== catFilter) return false;
    if (sourceFilter && (sourceFilter === "MEMBER") !== (e.source === "MEMBER")) return false;
    if (!q) return true;
    return (
      e.title.toLowerCase().includes(q) ||
      (e.store || "").toLowerCase().includes(q) ||
      (e.items || []).some((it) => it.name.toLowerCase().includes(q))
    );
  });
  // Khoản thu không có danh mục chi: đang lọc danh mục thì ẩn
  const shownIn = typeFilter === "out" || catFilter ? [] : incomeInMonth.filter((i) => {
    if (sourceFilter === "MEMBER") return false; // khoản thu luôn vào quỹ
    if (!q) return true;
    return (
      i.title.toLowerCase().includes(q) ||
      (i.member?.fullName || "").toLowerCase().includes(q) ||
      i.fees.some((f) => f.name.toLowerCase().includes(q))
    );
  });
  const shown = [
    ...shownOut.map((e) => ({ ...e, kind: "out" })),
    ...shownIn.map((i) => ({ ...i, kind: "in" })),
  ];
  const groups = [];
  for (const e of shown.sort((a, b) => new Date(b.date) - new Date(a.date))) {
    const day = isoDay(new Date(e.date));
    let g = groups.find((x) => x.day === day);
    if (!g) groups.push((g = { day, items: [], out: 0, in: 0 }));
    g.items.push(e);
    if (isCounted(e)) g[e.kind] += e.amount;
  }

  const remove = async (expense) => {
    await deleteExpense(expense._id);
    setDetail(null);
    setReload((n) => n + 1);
    showToast(`Đã xóa "${expense.title}" và hoàn ${formatVND(expense.amount)} vào quỹ`);
  };

  // Ném lỗi ra để hộp thoại hiện thông báo dưới form
  const saveCategoryBudget = async (category, budget) => {
    const { categories: next } = await saveCategory(category, budget);
    setRoomCategories(next);
    setCategoryModalOpen(false);
    showToast(budget > 0 ? `Đã lưu hạn mức ${category}: ${formatVND(budget)} / tháng.` : isTreasurer && categoryBudgets[category] ? `Đã bỏ hạn mức ${category}.` : `Đã lưu danh mục ${category}.`);
  };

  return (
    <div className="ct-page">
      <section className="db-welcome ct-welcome">
        <div>
          <p className="db-hello">
            {monthLabel(month)} · {inMonth.length} khoản chi · {incomeInMonth.length} khoản thu
          </p>
        </div>
        {canManage && <AddButton isTreasurer={isTreasurer} onClick={() => setAdding("manual")} />}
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
        {/* Trên điện thoại 3 thẻ dưới thu gọn thành một hàng trong cùng thẻ: ẩn tên tháng và dòng giải thích */}
        <article className="ct-stat">
          <span className="ct-stat-label">Tổng thu<span className="ct-stat-month"> {monthLabel(month).toLowerCase()}</span></span>
          <strong className="ct-in">+{formatVND(incomeTotal)}</strong>
          <span className="ct-stat-sub">
            {incomeInMonth.length} lần đóng quỹ · chi TB {formatVND(daysPassed ? Math.round(total / daysPassed) : 0)}/ngày
          </span>
        </article>
        <article className="ct-stat">
          <span className="ct-stat-label">Số dư quỹ</span>
          <strong>{formatVND(fund.cash + fund.account)}</strong>
          <span className="ct-stat-sub">Tiền chung của cả phòng, cập nhật theo mọi lần thu chi</span>
        </article>
        <article className="ct-stat">
          <span className="ct-stat-label">Chi từ quỹ<span className="ct-stat-month"> {monthLabel(month).toLowerCase()}</span></span>
          <strong>{formatVND(total - memberTotal)}</strong>
          <span className="ct-stat-sub">
            {memberTotal > 0 ? `+ ${short(memberTotal)} thành viên trả trước (quỹ trả lại sau)` : "Không có khoản trả trước nào"}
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
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tìm khoản chi, món, cửa hàng, người đóng…" />
            </label>
            {/* Điện thoại: hai ô chọn bên cạnh bị ẩn, gom vào bảng lọc trượt từ dưới lên */}
            <button
              type="button"
              className={`ct-filter-btn${filterCount ? " on" : ""}`}
              aria-haspopup="dialog"
              onClick={() => setFilterOpen(true)}
            >
              <I name="filter" size={16} /> Lọc{filterCount > 0 && <span className="ct-filter-count">{filterCount}</span>}
            </button>
            <select className="ct-select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Lọc thu hay chi">
              {TYPE_OPTIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
            <select className="ct-select" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} aria-label="Lọc theo nguồn tiền">
              {SOURCE_OPTIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </div>
          {filterOpen && (
            <FilterSheet
              typeFilter={typeFilter}
              sourceFilter={sourceFilter}
              onType={setTypeFilter}
              onSource={setSourceFilter}
              onClose={() => setFilterOpen(false)}
            />
          )}

          <div className="ct-chips" role="group" aria-label="Lọc theo danh mục">
            <button type="button" className={`ct-chip${!catFilter ? " on" : ""}`} onClick={() => setCatFilter("")}>Tất cả</button>
            {availableCategories.map((c) => (
              <button key={c} type="button" className={`ct-chip${catFilter === c ? " on" : ""}`} style={{ "--cat": CAT[c]?.color || CAT.Khác.color }} onClick={() => setCatFilter(catFilter === c ? "" : c)}>
                <i /> {c}
              </button>
            ))}
          </div>

          {typeFilter === "deleted" ? (
            <DeletedExpenses
              reload={reload}
              onRestored={(expense) => {
                setReload((n) => n + 1);
                showToast(`Đã khôi phục "${expense.title}"`);
              }}
            />
          ) : expenses === null && !error ? (
            <div className="ct-empty">Đang tải khoản chi…</div>
          ) : groups.length === 0 ? (
            <div className="ct-empty">
              <span className="ct-empty-icon"><I name="receipt" size={22} /></span>
              {inMonth.length || incomeInMonth.length ? "Không có giao dịch nào khớp bộ lọc." : "Tháng này chưa có khoản thu chi nào."}
              {canManage && !inMonth.length && typeFilter !== "in" && (
                <button className="db-btn db-btn--sm" type="button" onClick={() => setAdding("scan")}>Quét hóa đơn đầu tiên</button>
              )}
            </div>
          ) : (
            groups.map((g) => (
              <div className="ct-day" key={g.day}>
                <div className="ct-day-head">
                  <span>{dayHeading(g.day)}</span>
                  <span>
                    {g.in > 0 && <span className="ct-in">+{formatVND(g.in)}</span>}
                    {g.in > 0 && g.out > 0 && " · "}
                    {g.out > 0 && `−${formatVND(g.out)}`}
                  </span>
                </div>
                {g.items.map((e) => e.kind === "in" ? (
                  <button type="button" className="ct-row" key={`in-${e._id}`} onClick={() => setIncomeDetail(e)}>
                    <span className="ct-cat-icon ct-in-icon" style={{ width: 38, height: 38 }}><I name="cash" size={18} /></span>
                    <span className="ct-row-main">
                      <b>{e.member?.fullName || "Thành viên"} đóng quỹ</b>
                      <small>
                        {e.title}
                        {e.fees.length > 0 && ` · ${e.fees.map((f) => f.name).join(", ")}`}
                      </small>
                    </span>
                    <span className="ct-row-tags">
                      <span className={`ct-tag ct-tag--${(e.source || "ACCOUNT").toLowerCase()}`}>{SOURCE_TEXT[e.source || "ACCOUNT"]}</span>
                    </span>
                    <span className="ct-row-amount ct-in">+{formatVND(e.amount)}</span>
                  </button>
                ) : (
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
                      {(e.hasReceipt || e.receiptImage) && <span className="ct-tag" title="Có ảnh hóa đơn"><I name="receipt" size={13} /></span>}
                      <span className={`ct-tag ct-tag--${(e.source || "ACCOUNT").toLowerCase()}`}>{sourceLabel(e)}</span>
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
                {categories.map((c) => {
                  const budget = Number(c.budget) || 0;
                  const over = budget > 0 && c.amount > budget;
                  return (
                    <li key={c.category} className={over ? "is-over" : ""}>
                      <button type="button" className={catFilter === c.category ? "on" : ""} onClick={() => setCatFilter(catFilter === c.category ? "" : c.category)}>
                        <CatIcon category={c.category} size={32} />
                        <span className="ct-cats-main">
                          <b>{c.category}</b>
                          <small>
                            {over
                              ? `Vượt ${formatVND(c.amount - budget)} · hạn mức ${formatVND(budget)}`
                              : budget > 0
                                ? `Hạn mức ${formatVND(budget)} · còn ${formatVND(budget - c.amount)}`
                                : c.count ? `${c.count} khoản · ${total ? Math.round((c.amount / total) * 100) : 0}%` : "Chưa có khoản chi"}
                          </small>
                          {budget > 0 && (
                            <span className="ct-cats-meter" aria-hidden="true">
                              <i style={{ width: `${Math.min(100, (c.amount / budget) * 100)}%` }} />
                            </span>
                          )}
                        </span>
                        <strong>{formatVND(c.amount)}</strong>
                      </button>
                      {isTreasurer && (
                        <button type="button" className="ct-cats-edit" aria-label={`Sửa hạn mức ${c.category}`} title="Sửa hạn mức" onClick={() => setCategoryModalOpen(c.category)}>
                          <I name="pencil" size={15} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <button className="ct-add-category" type="button" onClick={() => setCategoryModalOpen(true)}>
            <I name="plus" size={16} /> {isTreasurer ? "Thêm danh mục / hạn mức" : "Thêm danh mục"}
          </button>
          {!isTreasurer && <p className="ct-muted ct-cats-note">Thủ quỹ đặt hạn mức chi. Chi vượt thì cả phòng được báo.</p>}
        </aside>
      </div>

      {detail && (
        <DetailSheet
          expense={detail}
          canEdit={canManage && detail.canEdit !== false}
          onClose={() => setDetail(null)}
          onDelete={remove}
          onUpdated={(saved, alsoApplied) => {
            // Cập nhật dấu "có ảnh hóa đơn" trong danh sách (danh sách không giữ ảnh cho nhẹ)
            setExpenses((list) => list.map((x) => (x._id === saved._id ? { ...x, ...saved, receiptImage: undefined, hasReceipt: true } : x)));
            if (alsoApplied) {
              setReload((n) => n + 1); // các khoản cùng hóa đơn cũng vừa có ảnh
              showToast(`Đã gắn ảnh cho cả ${alsoApplied + 1} khoản cùng hóa đơn`);
            }
          }}
          onEdit={(expense) => {
            setDetail(null);
            setEditing(expense);
          }}
        />
      )}

      {incomeDetail && <IncomeSheet income={incomeDetail} onClose={() => setIncomeDetail(null)} />}

      {(adding || editing) && (
        <AddSheet
          initialMode={editing ? "manual" : adding}
          editing={editing}
          isTreasurer={Boolean(isTreasurer)}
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
          canBudget={isTreasurer}
          initial={typeof categoryModalOpen === "string" ? categoryModalOpen : ""}
          onClose={() => setCategoryModalOpen(false)}
          onSave={saveCategoryBudget}
        />
      )}

      {canManage && !adding && !editing && !detail && <Fab label={isTreasurer ? "Thêm khoản chi" : "Ghi khoản tôi trả trước"} onClick={() => setAdding("manual")} />}

      {toast && <div className="ct-toast" role="status"><I name="check" size={16} /> {toast}</div>}
    </div>
  );
}

// Chi tiết một khoản thu (tiền đóng quỹ). Chỉ xem: muốn hủy thì xử lý ở trang Thanh toán / Quỹ chung
function IncomeSheet({ income, onClose }) {
  useEscape(onClose);
  const fromText = {
    BILL: "Đóng theo kỳ thanh toán",
    CONTRIBUTION: "Đóng theo khoản đóng",
    OTHER: "Tiền vào quỹ",
  }[income.from];

  return (
    <div className="ct-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="ct-drawer" role="dialog" aria-modal="true" aria-label={income.title}>
        <header className="ct-drawer-head">
          <span className="ct-cat-icon ct-in-icon" style={{ width: 44, height: 44 }}><I name="cash" size={21} /></span>
          <div>
            <h3>{income.member?.fullName || "Thành viên"} đóng quỹ</h3>
            <p>{new Date(income.date).toLocaleDateString("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" })}</p>
          </div>
          <button className="ct-icon-btn" type="button" aria-label="Đóng" onClick={onClose}><I name="close" /></button>
        </header>

        <div className="ct-drawer-body">
          <div className="ct-detail-amount ct-in">+{formatVND(income.amount)}</div>
          <div className="ct-detail-tags">
            <span className="ct-tag">{fromText}</span>
            <span className={`ct-tag ct-tag--${(income.source || "ACCOUNT").toLowerCase()}`}>
              <I name="bank" size={13} /> {SOURCE_TEXT[income.source || "ACCOUNT"]}
            </span>
          </div>

          <h4>Nội dung</h4>
          <p className="ct-note">{income.title}{income.period ? ` (kỳ ${income.period.slice(5)}/${income.period.slice(0, 4)})` : ""}</p>

          {income.fees.length > 0 && (
            <>
              <h4>Đóng cho các khoản</h4>
              <ul className="ct-items-view">
                {income.fees.map((f) => (
                  <li key={f.name}>
                    <i style={{ background: CAT[f.name]?.color || CAT.Khác.color }} />
                    <span className="ct-iv-name">{f.name}</span>
                    <b>{formatVND(f.amount)}</b>
                  </li>
                ))}
              </ul>
            </>
          )}

          <p className="ct-muted ct-recorded">
            <I name="user" size={14} /> {income.recordedBy ? `Thủ quỹ ${income.recordedBy} đã xác nhận` : "Đã ghi vào quỹ"}
          </p>
        </div>
      </section>
    </div>
  );
}

// Nút vàng "Thêm khoản chi": bấm vào thẳng bảng thêm (tab Nhập tay).
// Trong bảng vẫn có tab Quét hóa đơn / Giọng nói để đổi cách nhập.
// Thành viên không chi trực tiếp từ quỹ: khoản họ ghi luôn là "tôi trả trước", thủ quỹ duyệt rồi trả lại
function AddButton({ onClick, isTreasurer }) {
  return (
    <button
      className="ct-add-btn"
      type="button"
      onClick={onClick}
      title={isTreasurer ? undefined : "Bạn ứng tiền riêng ra trả; thủ quỹ duyệt rồi trả lại hoặc trừ vào tháng sau"}
    >
      <I name="plus" size={18} /> {isTreasurer ? "Thêm khoản chi" : "Ghi khoản tôi trả trước"}
    </button>
  );
}

// canBudget: chỉ thủ quỹ đặt / sửa hạn mức. initial: tên danh mục đang sửa hạn mức
function CategoryModal({ suggestions, budgets, canBudget, initial = "", onClose, onSave }) {
  const [name, setName] = useState(initial);
  const [limit, setLimit] = useState(() => Number(budgets[initial]) || 0);
  const editing = Boolean(initial);
  const [error, setError] = useState("");
  useEscape(onClose);

  const chooseSuggestion = (suggestion) => {
    setName(suggestion);
    setLimit(Number(budgets[suggestion]) || 0);
    setError("");
  };

  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    const category = name.trim().replace(/\s+/g, " ");
    // Thành viên không đổi hạn mức: gửi lại đúng mức đang có
    const amount = canBudget ? Number(limit) || 0 : Number(budgets[category]) || 0;
    if (!category) {
      setError("Nhập tên danh mục trước khi lưu.");
      return;
    }
    if (!Number.isSafeInteger(amount) || amount < 0) {
      setError("Hạn mức không hợp lệ.");
      return;
    }
    setBusy(true);
    try {
      await onSave(category, amount);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="ct-overlay ct-category-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="ct-category-dialog" role="dialog" aria-modal="true" aria-labelledby="ct-category-title">
        <header className="ct-category-head">
          <span className="ct-category-icon"><I name="box" size={19} /></span>
          <div>
            <h3 id="ct-category-title">{editing ? `Hạn mức ${initial}` : "Thêm danh mục"}</h3>
            <p>{!canBudget ? "Thủ quỹ sẽ đặt hạn mức chi cho danh mục." : editing ? "Chi vượt hạn mức trong tháng thì cả phòng được báo." : "Tạo danh mục và đặt hạn mức chi hàng tháng."}</p>
          </div>
          <button className="ct-icon-btn" type="button" aria-label="Đóng" onClick={onClose}><I name="close" /></button>
        </header>

        <form className="ct-category-form" onSubmit={submit}>
          {!editing && (<>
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
          </>)}

          {canBudget && (
            <label className="ct-field">
              <span>Hạn mức hàng tháng <small>· để 0 nếu không cần hạn mức</small></span>
              <span className="ct-category-money">
                <MoneyInput className="ct-num" value={limit} onChange={setLimit} placeholder="0" aria-label="Hạn mức hàng tháng" autoFocus={editing} />
                <b>đ / tháng</b>
              </span>
            </label>
          )}

          {error && <div className="ct-error" role="alert"><I name="alert" size={16} /> {error}</div>}

          <footer className="ct-category-foot">
            <button className="ct-category-cancel" type="button" onClick={onClose}>Hủy</button>
            <button className="db-btn db-btn--sm" type="submit" disabled={busy}>{busy ? "Đang lưu…" : editing ? "Lưu hạn mức" : "Lưu danh mục"}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

// Nút tròn nổi góc dưới (chỉ hiện trên điện thoại): bấm vào thẳng bảng thêm
function Fab({ onClick, label = "Thêm khoản chi" }) {
  return (
    <div className="ct-fab">
      <button className="ct-fab-main" type="button" aria-label={label} onClick={onClick}>
        <I name="plus" size={26} />
      </button>
    </div>
  );
}

// ======================================================================
//  CHI TIẾT MỘT KHOẢN CHI
// ======================================================================
// Các khoản chi đã xóa (xóa mềm): ai xóa, lúc nào; người ghi hoặc thủ quỹ khôi phục được
function DeletedExpenses({ reload, onRestored }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    listDeletedExpenses()
      .then((d) => active && setList(d.expenses))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload, tick]);

  const restore = async (e) => {
    setBusyId(e._id);
    setError("");
    try {
      await restoreExpense(e._id);
      setTick((n) => n + 1);
      onRestored(e);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId("");
    }
  };

  if (error) return <div className="ct-error"><I name="alert" size={16} /> {error}</div>;
  if (list === null) return <div className="ct-empty">Đang tải các khoản đã xóa…</div>;
  if (!list.length) return <div className="ct-empty">Chưa có khoản chi nào bị xóa.</div>;
  const when = (d) => new Date(d).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
  return (
    <div className="ct-day">
      <p className="ct-muted ct-deleted-note">
        Khoản chi bị xóa không còn tính vào quỹ và thống kê (tiền đã hoàn lại quỹ), nhưng vẫn được giữ ở đây để cả phòng xem lại.
      </p>
      {list.map((e) => (
        <div className="ct-row ct-row--deleted" key={e._id}>
          <CatIcon category={e.category} />
          <span className="ct-row-main">
            <b>{e.title}</b>
            <small>
              Chi ngày {new Date(e.date).toLocaleDateString("vi-VN")} · ghi bởi {e.createdBy || "?"} · xóa bởi {e.deletedBy || "?"} lúc {when(e.deletedAt)}
            </small>
          </span>
          <span className="ct-row-amount">{formatVND(e.amount)}</span>
          {e.canEdit && (
            <button className="db-btn db-btn--ghost db-btn--sm" type="button" disabled={busyId === e._id} onClick={() => restore(e)}>
              {busyId === e._id ? "Đang khôi phục…" : "Khôi phục"}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function DetailSheet({ expense: summary, canEdit, onClose, onDelete, onEdit, onUpdated }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");

  // Bổ sung / đổi ảnh hóa đơn cho khoản chi đã lưu (người ghi hoặc thủ quỹ)
  const attachReceipt = async (file) => {
    if (!file) return;
    setUploading(true);
    setUploadError("");
    try {
      let small = await compressImage(file);
      if (small.dataUrl.length > 850_000) small = await compressImage(file, 1400, 0.7);
      if (small.dataUrl.length > 850_000) small = await compressImage(file, 1200, 0.6);
      const { expense: saved, alsoApplied } = await updateExpense(summary._id, { receiptImage: small.dataUrl });
      const next = { ...saved, receiptImage: small.dataUrl, hasReceipt: true };
      setFull(next);
      onUpdated?.(next, alsoApplied || 0);
    } catch (err) {
      setUploadError(err.message || "Không tải ảnh lên được");
    } finally {
      setUploading(false);
    }
  };
  // Danh sách không kèm ảnh cho nhẹ: mở chi tiết thì tải thêm ảnh hóa đơn
  const [full, setFull] = useState(null);
  const [imageError, setImageError] = useState(false);
  const [imageTry, setImageTry] = useState(0);
  const expense = full || summary;

  useEffect(() => {
    if (!summary.hasReceipt || summary.receiptImage) return undefined;
    let active = true;
    getExpense(summary._id)
      .then((d) => active && setFull(d.expense))
      .catch(() => active && setImageError(true));
    return () => {
      active = false;
    };
  }, [summary, imageTry]);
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
              <I name={SOURCE_ICON[expense.source || "ACCOUNT"]} size={13} /> {sourceLabel(expense)}
            </span>
            {expense.store && <span className="ct-tag"><I name="store" size={13} /> {expense.store}</span>}
          </div>

          {/* Ảnh hóa đơn: hiện luôn nguyên ảnh để cả phòng đối chiếu (minh bạch) */}
          {expense.source === "MEMBER" && expense.approval === "REJECTED" && (
            <div className="ct-error">
              <I name="alert" size={16} /> Thủ quỹ chưa duyệt: {expense.rejectNote || "không rõ lý do"}. Sửa lại khoản chi để gửi duyệt lại.
            </div>
          )}
          {expense.source === "MEMBER" && expense.approval === "PENDING" && (
            <div className="ct-receipt-attach is-missing">
              <span><I name="clock" size={15} /> Đang chờ thủ quỹ duyệt khoản trả trước này.</span>
            </div>
          )}

          <h4>Hóa đơn</h4>
          {expense.receiptImage ? (
            <figure className="ct-receipt-full">
              <button type="button" onClick={() => setZoom(true)} title="Bấm để phóng to">
                <img src={expense.receiptImage} alt={`Ảnh hóa đơn: ${expense.title}`} />
              </button>
              <figcaption>
                <span className="ct-muted">Bấm vào ảnh để phóng to</span>
                {canEdit && (
                  <label className="db-btn db-btn--ghost db-btn--sm ct-receipt-change">
                    {uploading ? "Đang tải lên…" : "Đổi ảnh"}
                    <input type="file" accept="image/*" hidden disabled={uploading} onChange={(e) => attachReceipt(e.target.files?.[0])} />
                  </label>
                )}
              </figcaption>
            </figure>
          ) : summary.hasReceipt && !uploadError ? (
            <div className="ct-receipt-empty" role="status">
              {imageError ? (
                <>
                  <span className="ct-muted">Chưa tải được ảnh hóa đơn.</span>
                  <button className="db-btn db-btn--ghost db-btn--sm" type="button" onClick={() => { setImageError(false); setImageTry((n) => n + 1); }}>Thử lại</button>
                </>
              ) : (
                <span className="ct-muted"><I name="image" size={14} /> Đang tải ảnh hóa đơn…</span>
              )}
            </div>
          ) : (
            <div className="ct-receipt-empty">
              <span className="ct-muted"><I name="receipt" size={15} /> Khoản chi này chưa có ảnh hóa đơn.</span>
              {canEdit && (
                <label className="db-btn db-btn--sm">
                  <I name="camera" size={15} /> {uploading ? "Đang tải lên…" : "Thêm ảnh hóa đơn"}
                  <input type="file" accept="image/*" capture="environment" hidden disabled={uploading} onChange={(e) => attachReceipt(e.target.files?.[0])} />
                </label>
              )}
            </div>
          )}
          {uploadError && <div className="ct-error"><I name="alert" size={16} /> {uploadError}</div>}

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

        {!canEdit && (
          <footer className="ct-drawer-foot">
            <span className="ct-muted">
              <I name="lock" size={14} />{" "}
              Chỉ người ghi khoản chi này hoặc thủ quỹ mới sửa / xóa được.
            </span>
          </footer>
        )}
        {canEdit && (
          <footer className="ct-drawer-foot">
            {confirming ? (
              <>
                <span className="ct-muted">
                  {expense.source === "MEMBER" ? "Xóa khoản chi tiền túi này?" : `Xóa và hoàn ${formatVND(expense.amount)} vào quỹ?`} Có thể khôi phục ở mục "Đã xóa".
                </span>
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

      {zoom && <ReceiptViewer src={expense.receiptImage} onClose={() => setZoom(false)} />}
    </div>
  );
}

// Xem ảnh hóa đơn cỡ lớn: vừa chiều ngang, cuộn dọc (hóa đơn dài vẫn đọc rõ chữ).
// Bấm "Phóng to" để xem ảnh đúng kích thước gốc
function ReceiptViewer({ src, onClose }) {
  const [actual, setActual] = useState(false);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && (e.stopPropagation(), onClose());
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div className="ct-zoom" role="dialog" aria-modal="true" aria-label="Ảnh hóa đơn" onClick={onClose}>
      <div className="ct-zoom-bar" onClick={(e) => e.stopPropagation()}>
        <button className="db-btn db-btn--ghost db-btn--sm" type="button" onClick={() => setActual((v) => !v)}>
          {actual ? "Vừa màn hình" : "Phóng to"}
        </button>
        <button className="ct-icon-btn" type="button" aria-label="Đóng" onClick={onClose}><I name="close" /></button>
      </div>
      <div className="ct-zoom-scroll">
        <img
          className={actual ? "is-actual" : ""}
          src={src}
          alt="Ảnh hóa đơn"
          onClick={(e) => { e.stopPropagation(); setActual((v) => !v); }}
        />
      </div>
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

// Chỉ lưu nháp khi đã có món được nhập (tên tự điền như "Hóa đơn" không tính)
const hasContent = (d) =>
  d && d.items.some((it) => it.name.trim() || Number(it.price));

function AddSheet({ initialMode, editing, isTreasurer, fund, categories = CATEGORIES, onClose, onSaved }) {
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

  // Tự lưu nháp mỗi khi sửa. Ảnh hóa đơn lưu riêng và chỉ ghi khi ảnh đổi (ảnh nặng, không ghi lại mỗi lần gõ),
  // để bấm "Tiếp tục" vẫn còn ảnh đã quét
  useEffect(() => {
    if (editing || saved) return;
    if (hasContent(draft)) store.set(DRAFT_KEY, { mode, draft: { ...draft, image: "" }, at: Date.now() });
  }, [draft, mode, editing, saved]);
  const draftImage = draft?.image || "";
  useEffect(() => {
    if (editing || saved) return;
    // Bản nháp không còn ảnh (VD chuyển sang nhập tay) thì xóa ảnh cũ để không gắn nhầm
    store.set(DRAFT_IMAGE_KEY, draftImage || null);
  }, [draftImage, editing, saved]);

  const clearSaved = () => {
    store.set(DRAFT_KEY, null);
    store.set(DRAFT_IMAGE_KEY, null);
  };
  const switchMode = (m) => {
    setMode(m);
    setDraft(m === "manual" ? emptyDraft({ items: [newItem()] }) : null);
  };
  const resume = () => {
    setMode(saved.mode === "scan" || saved.mode === "voice" ? saved.mode : "manual");
    setDraft({ ...saved.draft, image: saved.draft.image || store.get(DRAFT_IMAGE_KEY, "") || "" });
    setSaved(null);
  };
  const discardSaved = () => {
    clearSaved();
    setSaved(null);
  };
  // Hủy hẳn thì bỏ nháp; đóng bằng nút X / bấm ra ngoài thì giữ để lần sau tiếp tục
  const cancel = () => {
    if (!editing) clearSaved();
    onClose();
  };
  const done = (count, sum) => {
    if (!editing) clearSaved();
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
            isTreasurer={isTreasurer}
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
  source: "ACCOUNT", // một quỹ (thành viên luôn là "Tôi trả trước")
  items: [],
  discount: 0,
  receiptTotal: null,
  image: "",
  transcript: "",
  note: "",
  ...fields,
});

// ---------- Quét hóa đơn ----------
// Chấm điểm chữ đọc được từ hóa đơn: 1 = cộng các món khớp tổng, 0 = không ra món nào
function receiptScore(text) {
  const r = parseReceiptText(text);
  const priced = r.items.filter((it) => lineTotal(it) > 0);
  if (!priced.length) return 0;
  const sum = priced.reduce((n, it) => n + lineTotal(it), 0) - (r.discount || 0);
  if (r.total) return Math.abs(sum - r.total) < 1000 ? 1 : 0.5 * Math.max(0, 1 - Math.abs(sum - r.total) / Math.max(sum, r.total));
  return 0.4 * (priced.length / r.items.length);
}

// Đọc hóa đơn: AI trên máy chủ (nếu có) -> máy người dùng tự đọc -> máy chủ đọc hộ
async function readReceipt(file, image) {
  if (await aiReady()) {
    const res = await scanReceipt(image, undefined, true).catch(() => null);
    if (res?.ai) return res;
  }
  const ocrImage = await prepareForOcr(file).catch(() => image);
  let text = "";
  try {
    text = await readImageText(ocrImage, receiptScore);
  } catch {
    // Không tải được bộ đọc (mạng chặn, máy cũ): nhờ máy chủ, ảnh quá nặng thì gửi bản thu nhỏ
    return scanReceipt(image, ocrImage.length < 1_000_000 ? ocrImage : undefined);
  }
  return { text };
}

function ScanStep({ onResult }) {
  useEffect(() => {
    // Mở sẵn bộ đọc trong lúc người dùng chụp ảnh: có AI thì nạp sẵn AI, không thì tải bộ đọc chữ
    aiReady().then((ai) => (ai ? warmAi() : warmUpOcr())).catch(() => {});
  }, []);
  const [image, setImage] = useState("");
  const [status, setStatus] = useState("idle"); // idle | reading | error
  const [size, setSize] = useState("");
  const [error, setError] = useState("");
  const cameraRef = useRef(null);
  const fileRef = useRef(null);
  const [drag, setDrag] = useState(false);
  const [camera, setCamera] = useState(false);
  const [failedImage, setFailedImage] = useState(""); // ảnh không đọc được: cho giữ lại và tự nhập món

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
      // Máy chủ nhận ảnh hóa đơn tối đa ~900 nghìn ký tự: ảnh chi tiết quá thì nén mạnh hơn
      let small = await compressImage(file).catch(() => null);
      if (small && small.dataUrl.length > 850_000) small = await compressImage(file, 1400, 0.7).catch(() => small);
      if (small && small.dataUrl.length > 850_000) small = await compressImage(file, 1200, 0.6).catch(() => small);
      url = small?.dataUrl || (await toDataUrl(file));
      setImage(url);
      setSize(small ? `${kb(small.before)} → ${kb(small.after)}` : "");
      const res = await readReceipt(file, url);
      // Máy chủ có AI: nhận thẳng danh sách món. Không có: tự tách từ chữ Tesseract đọc được
      const r = res.ai
        ? { ...res.ai, items: res.ai.items.map((it) => newItem({ ...it, manualCategory: true })) }
        : parseReceiptText(res.text);
      if (!r.items.length) throw new Error("Không tìm thấy món nào trên hóa đơn. Hãy chụp thẳng, đủ sáng, thấy rõ chữ, hoặc nhập tay.");
      onResult(
        emptyDraft({
          title: r.title || (r.store ? `Mua ở ${r.store}` : "Hóa đơn"),
          store: r.store,
          date: r.date || isoDay(new Date()),
          items: r.items,
          discount: r.discount || 0,
          receiptTotal: r.total,
          image: url,
          fromScan: true, // khoản này có ảnh hóa đơn: phải lưu kèm ảnh
          source: "ACCOUNT",
          readBy: res.ai ? "ai" : "ocr",
        }),
      );
    } catch (err) {
      // Máy chủ chưa bật đọc ảnh tự động: vẫn giữ ảnh làm chứng từ và cho nhập món
      if (err.status === 501 && url) {
        onResult(emptyDraft({ title: "Hóa đơn", image: url, fromScan: true, items: [newItem()], ocrOff: true }));
        return;
      }
      setStatus("error");
      setError(err.message);
      setFailedImage(url);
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
              <button className="db-btn" type="button" onClick={() => (cameraSupported() ? setCamera(true) : cameraRef.current?.click())}><I name="camera" size={16} /> Chụp ảnh</button>
              <button className="db-btn db-btn--ghost" type="button" onClick={() => fileRef.current?.click()}><I name="image" size={16} /> Chọn ảnh</button>
            </div>
            <small>hoặc kéo thả ảnh vào đây</small>
            <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => read(e.target.files[0])} />
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => read(e.target.files[0])} />
          </div>
          {error && <div className="ct-error"><I name="alert" size={16} /> {error}</div>}
          {camera && (
            <CameraScan
              onCapture={(file) => {
                setCamera(false);
                read(file);
              }}
              onFallback={() => {
                cameraRef.current?.click();
                setCamera(false);
              }}
              onClose={() => setCamera(false)}
            />
          )}
          {error && failedImage && (
            <button
              className="db-btn db-btn--ghost"
              type="button"
              onClick={() => onResult(emptyDraft({ title: "Hóa đơn", image: failedImage, fromScan: true, items: [newItem()], ocrOff: true }))}
            >
              Giữ ảnh, tự nhập món
            </button>
          )}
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

// ---------- Giọng nói ----------
function VoiceStep({ onResult, categories = CATEGORIES }) {
  const [listening, setListening] = useState(false);
  const [text, setText] = useState("");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState("");
  const recRef = useRef(null);

  const textRef = useRef(null);
  useEffect(() => () => {
    const rec = recRef.current;
    recRef.current = null; // đóng giữa chừng: không phân tích nữa
    rec?.abort();
  }, []);

  const [analyzing, setAnalyzing] = useState(false);
  // Ưu tiên AI trên máy chủ (hiểu câu nói tự nhiên tốt hơn); chưa bật AI thì dùng bộ quy tắc
  const working = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    aiReady();
    return () => { gone.current = true; };
  }, []);
  const analyze = async (sentence = text) => {
    if (working.current || !sentence.trim()) return;
    working.current = true;
    setError("");
    setAnalyzing(true);
    const ai = await parseSpeechAi(sentence);
    working.current = false;
    if (gone.current) return; // đã đóng trong lúc chờ
    setAnalyzing(false);
    const r = ai?.readable
      ? {
          title: ai.title || (ai.store ? `Mua ở ${ai.store}` : ""),
          place: ai.store,
          // Ngày lấy từ bộ quy tắc trên máy (hiểu "hôm qua", "thứ bảy tuần trước"… theo ngày của điện thoại);
          // AI nhỏ hay tự lùi một ngày khi câu không nói ngày nào
          date: parseSpeech(sentence).date,
          source: ai.source,
          items: ai.items.map((it) => newItem({ ...it, manualCategory: true })),
        }
      : parseSpeech(sentence);
    if (!r.items.length) {
      setError("Chưa nghe thấy số tiền nào. Hãy nói kèm giá, ví dụ: \"rau 25 nghìn\".");
      return;
    }
    onResult(
      emptyDraft({
        title: r.title || r.items[0].name,
        store: r.place,
        date: r.date || isoDay(new Date()),
        source: "ACCOUNT",
        items: r.items,
        transcript: sentence,
        readBy: ai?.readable ? "ai" : "rules",
      }),
    );
  };

  const start = () => {
    setError("");
    if (!window.isSecureContext) {
      setError("Micro chỉ dùng được khi trang mở bằng HTTPS (bản đã deploy). Tạm thời hãy gõ câu vào ô bên dưới.");
      return;
    }
    if (!SpeechRecognition && isIPhone) {
      setError(IPHONE_HINT);
      textRef.current?.focus();
      return;
    }
    if (!SpeechRecognition) {
      setError("Trình duyệt này chưa hỗ trợ nhận giọng nói. Hãy dùng Google Chrome hoặc Microsoft Edge, hoặc gõ câu vào ô bên dưới.");
      return;
    }
    const browser = unsupportedBrowser();
    if (browser) {
      setError(`${browser} có nút micro nhưng thường không chuyển giọng nói thành chữ được. Hãy mở trang bằng Google Chrome hoặc Microsoft Edge, hoặc gõ câu vào ô bên dưới.`);
      return;
    }
    const rec = new SpeechRecognition();
    rec.lang = "vi-VN";
    rec.interimResults = true;
    rec.continuous = true;
    const before = text.trim();
    let heard = ""; // cả câu đã nghe, gồm phần đang nói dở
    let silence = 0;
    let failed = false;
    rec.onresult = (e) => {
      const done = [];
      let live = "";
      for (const result of e.results) {
        const t = result[0].transcript.trim();
        if (!t) continue;
        if (!result.isFinal) {
          live += `${t} `;
          continue;
        }
        // Chrome trên Android trả lặp: "rau", "rau 25", "rau 25 nghìn" -> chỉ giữ câu dài nhất
        const last = done[done.length - 1];
        if (last && t.toLowerCase().startsWith(last.toLowerCase())) done[done.length - 1] = t;
        else if (!last?.toLowerCase().startsWith(t.toLowerCase())) done.push(t);
      }
      const finalText = [before, ...done].filter(Boolean).join(" ");
      live = live.trim();
      heard = [finalText, live].filter(Boolean).join(" ");
      setText(finalText);
      setInterim(live);
      // Ngừng nói 3 giây thì tự dừng
      clearTimeout(silence);
      silence = setTimeout(() => rec.stop(), 3000);
    };
    rec.onerror = (e) => {
      // Báo đúng nguyên nhân để người dùng tự sửa được
      const reasons = {
        "not-allowed": "Bạn chưa cho phép dùng micro. Bấm biểu tượng ổ khóa cạnh địa chỉ trang → Micro → Cho phép, rồi tải lại trang.",
        "service-not-allowed": "Trình duyệt đang chặn dịch vụ nhận giọng nói. Hãy dùng Google Chrome hoặc Microsoft Edge bản mới.",
        "no-speech": "Không nghe thấy gì. Thử nói to, gần micro hơn, và kiểm tra micro chưa bị tắt tiếng.",
        "audio-capture": "Không tìm thấy micro. Kiểm tra micro đã cắm, chưa bị ứng dụng khác chiếm (Zoom, Meet…) và đã chọn đúng micro trong cài đặt Windows.",
        network: "Không kết nối được dịch vụ nhận giọng nói (cần Internet). Kiểm tra mạng, tắt VPN/chặn quảng cáo, hoặc thử bằng Google Chrome.",
        "language-not-supported": "Trình duyệt này chưa hỗ trợ nhận giọng nói tiếng Việt. Hãy dùng Google Chrome.",
        aborted: "",
      };
      const message = e.error in reasons ? reasons[e.error] : `Không nhận được giọng nói (mã lỗi: ${e.error}). Hãy thử lại hoặc gõ câu vào ô bên dưới.`;
      failed = true;
      if (isIPhone && ["service-not-allowed", "not-allowed", "network", "language-not-supported"].includes(e.error)) setError(IPHONE_HINT);
      else if (message) setError(message);
    };
    rec.onend = () => {
      clearTimeout(silence);
      setListening(false);
      setInterim("");
      if (recRef.current !== rec) return;
      recRef.current = null;
      if (!heard) return;
      setText(heard);
      if (!failed) analyze(heard); // nói xong là phân tích luôn, khỏi bấm thêm
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setError("Không bật được micro, hãy thử lại.");
    }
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
        {listening ? "Đang nghe… nói xong app tự điền, hoặc bấm để dừng" : "Bấm micro rồi đọc các khoản đã chi, kèm giá tiền"}
      </p>

      <div className="ct-transcript">
        <textarea
          ref={textRef}
          rows={3}
          readOnly={listening}
          value={text + (interim ? ` ${interim}` : "")}
          onChange={(e) => setText(e.target.value)}
          placeholder="Hoặc gõ vào đây, ví dụ: rau 25 nghìn, thịt 85k"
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
        </div>
      )}

      {error && <div className="ct-error"><I name="alert" size={16} /> {error}</div>}

      <div className="ct-step-foot">
        <span className="ct-muted">Mẹo: nói “hôm qua”, “ở chợ Bà Chiểu”… app sẽ tự điền.</span>
        <button className="db-btn" type="button" disabled={!(text.trim() || interim) || analyzing} onClick={() => (listening ? stop() : analyze())}>
          <I name="spark" size={16} /> {analyzing ? "Đang phân tích…" : "Phân tích"}
        </button>
      </div>
    </div>
  );
}

// ---------- Xem lại & sửa trước khi lưu ----------
const QUICK = [5000, 10000, 20000, 50000, 100000];

const PHONE_QUERY = "(max-width: 600px)";
function usePhone() {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const onChange = () => setPhone(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return phone;
}

// Một dòng lựa chọn hai nút trên điện thoại
function PhoneToggle({ label, value, options, onChange }) {
  return (
    <div className="ct-ph-row">
      <span>{label}</span>
      <div className="ct-ph-toggle" role="group" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{text}</button>
        ))}
      </div>
    </div>
  );
}

// Các ô nhập khoản chi trên điện thoại.
// simple: một món -> chỉ số tiền + mua gì; nhiều món (hoặc quét hóa đơn / giọng nói) -> danh sách món.
function PhoneFields({ draft, set, setDraft, setItem, categories, simple, sourceChoices, source, refundPreference, fundLeft, onMulti }) {
  const one = draft.items[0];
  const pickCategory = (it, category) => {
    setItem(it.id, { category, manualCategory: true });
    rememberCategory(it.name, category);
  };
  const removeItem = (id) => setDraft((d) => ({ ...d, items: d.items.filter((x) => x.id !== id) }));
  const today = isoDay(new Date());
  const dateText = draft.date === today ? "Hôm nay" : draft.date.split("-").reverse().join("/");

  return (
    <>
      {simple ? (
        <div className="ct-ph-main">
          <label className="ct-ph-amount">
            <span>Số tiền</span>
            <div>
              <MoneyInput value={one.price} onChange={(v) => setItem(one.id, { price: v })} placeholder="0" aria-label="Số tiền" style={{ width: `${Math.max(1, (Number(one.price) || 0).toLocaleString("vi-VN").length) + 0.4}ch`, fontSize: one.price >= 100_000_000 ? 32 : undefined }} />
              <b>đ</b>
            </div>
          </label>
          <input
            className="ct-ph-name"
            value={one.name}
            onChange={(e) => {
              if (draft.title) set({ title: "" }); // tên khoản chi lấy theo tên món
              setItem(one.id, { name: e.target.value });
            }}
            placeholder="Mua gì? VD: Đi chợ"
            aria-label="Mua gì"
            maxLength={100}
          />
        </div>
      ) : (
        <div className="ct-ph-card">
          {draft.items.map((it) => (
            <div className="ct-ph-item" key={it.id}>
              <select
                className="ct-cat-select"
                value={it.category}
                style={{ "--cat": CAT[it.category]?.color || CAT.Khác.color }}
                onChange={(e) => pickCategory(it, e.target.value)}
                aria-label="Danh mục"
              >
                {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input className="ct-ph-item-name" value={it.name} onChange={(e) => setItem(it.id, { name: e.target.value })} placeholder="Tên món" aria-label="Tên món" />
              <MoneyInput className="ct-ph-item-price" value={it.price} onChange={(v) => setItem(it.id, { price: v })} placeholder="Giá" aria-label="Đơn giá" />
              <label className="ct-ph-qty">
                Số lượng
                <input
                  type="text"
                  inputMode="decimal"
                  value={it.qty}
                  onChange={(e) => setItem(it.id, { qty: e.target.value.replace(/[^\d.,]/g, "").replace(",", ".") })}
                  aria-label="Số lượng"
                />
                {Number(it.qty) !== 1 && Number(it.price) > 0 && <b>= {formatVND(lineTotal(it))}</b>}
              </label>
              <button className="ct-ph-del" type="button" aria-label={`Xóa ${it.name || "món"}`} onClick={() => removeItem(it.id)}>Xóa</button>
            </div>
          ))}
          <button className="ct-ph-add" type="button" onClick={onMulti}><I name="plus" size={16} /> Thêm món</button>
        </div>
      )}

      <div className="ct-ph-card">
        {simple ? (
          <label className="ct-ph-row">
            <span>Danh mục</span>
            <span className="ct-ph-value">
              <i style={{ background: CAT[one.category]?.color || CAT.Khác.color }} /> {one.category} ›
              <select value={one.category} onChange={(e) => pickCategory(one, e.target.value)} aria-label="Danh mục">
                {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </span>
          </label>
        ) : (
          <label className="ct-ph-row">
            <span>Tên khoản</span>
            <input className="ct-ph-input" value={draft.title} onChange={(e) => set({ title: e.target.value })} placeholder="VD: Đi chợ" maxLength={100} />
          </label>
        )}
        <label className="ct-ph-row">
          <span>Ngày chi</span>
          <span className="ct-ph-value">
            {dateText} ›
            <input
              type="date"
              value={draft.date}
              max={today}
              required
              onClick={(e) => { try { e.currentTarget.showPicker?.(); } catch { /* trình duyệt tự mở lịch */ } }}
              onChange={(e) => e.target.value && set({ date: e.target.value })}
              aria-label="Ngày chi"
            />
          </span>
        </label>
        {sourceChoices.length > 1 && (
          <PhoneToggle label="Trả bằng" value={source} options={[["ACCOUNT", "Tiền quỹ"], ["MEMBER", "Tôi trả trước"]]} onChange={(v) => set({ source: v })} />
        )}
        {source === "MEMBER" && (
          <PhoneToggle label="Nhận lại" value={refundPreference} options={[["OFFSET", "Trừ tháng sau"], ["NOW", "Trả lại ngay"]]} onChange={(v) => set({ refundPreference: v })} />
        )}
        {!simple && (
          <label className="ct-ph-row">
            <span>Giảm giá</span>
            <MoneyInput className="ct-ph-input" value={draft.discount} placeholder="0" onChange={(v) => set({ discount: v })} />
          </label>
        )}
        <label className="ct-ph-row">
          <span>Ghi chú</span>
          <input className="ct-ph-input" value={draft.note} onChange={(e) => set({ note: e.target.value })} placeholder="Không bắt buộc" maxLength={200} />
        </label>
      </div>

      <p className="ct-ph-hint">
        {source === "MEMBER" ? "Bạn trả bằng tiền của mình, thủ quỹ duyệt rồi quỹ trả lại." : `Quỹ còn ${formatVND(fundLeft)}.`}
      </p>
      {simple && <button className="ct-ph-multi" type="button" onClick={onMulti}>+ Nhập nhiều món</button>}
    </>
  );
}

function ReviewForm({ draft, setDraft, fund, categories = CATEGORIES, editing, isTreasurer, onBack, onCancel, onSaved }) {
  const [splitMode, setSplitMode] = useState("single"); // single | split
  const [activeId, setActiveId] = useState(null); // món đang nhập giá -> hiện nút cộng nhanh
  const [viewReceipt, setViewReceipt] = useState(false);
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
  const refund = editing && editing.source !== "MEMBER" ? editing.amount : 0;
  // Một quỹ: số dư có thể dùng = số dư quỹ (+ số cũ khi đang sửa)
  const availableOf = () => fund.account + refund;
  // Thành viên không giữ tiền quỹ: khoản mới của thành viên luôn là "Tôi trả trước"
  const source = !isTreasurer && !editing ? "MEMBER" : draft.source === "MEMBER" ? "MEMBER" : "ACCOUNT";
  // Trả trước không trừ quỹ nên không giới hạn theo số dư
  const available = source === "MEMBER" ? Infinity : availableOf(source);
  // Quỹ sinh hoạt còn (phần quỹ không phải tiền nhà / tiền giữ hộ). Chi vượt thì vẫn cho lưu nhưng nhắc trước
  const livingLeft = fund.living == null ? null : fund.living + refund;
  const overLiving =
    source !== "MEMBER" && livingLeft !== null && total > 0 && total <= available && total > livingLeft && mainCat !== "Tiền nhà";
  // Khi sửa: không đổi qua lại giữa trả trước và tiền quỹ (máy chủ cũng chặn)
  const sourceChoices = editing
    ? editing.source === "MEMBER" ? ["MEMBER"] : ["ACCOUNT"]
    : isTreasurer ? ["ACCOUNT", "MEMBER"] : ["MEMBER"];
  const refundPreference = draft.refundPreference || editing?.refundPreference || "OFFSET";
  const mismatch = draft.receiptTotal && Math.abs(draft.receiptTotal - total) >= 1000;
  const canSplit = cats.length > 1 && !editing;
  const phone = usePhone();
  const [multi, setMulti] = useState(false); // điện thoại: đã bấm "Nhập nhiều món"
  const one = draft.items[0];
  // Một món, không quét ảnh / giọng nói: chỉ cần số tiền và tên
  const simple =
    phone && !multi && draft.items.length === 1 && !draft.image && !draft.transcript && !discount &&
    Number(one.qty) === 1 && (!draft.title || draft.title === one.name);
  const activeItem = draft.items.find((it) => it.id === activeId);

  const save = async () => {
    setError("");
    const items = draft.items.filter((it) => it.name.trim() && lineTotal(it) > 0);
    if (!items.length) return setError(simple ? "Nhập số tiền và mua gì nhé." : "Thêm ít nhất một món có tên và giá tiền.");
    if (total > available) return setError(`Quỹ chỉ còn ${formatVND(available)}, không đủ cho khoản chi này.`);
    const clean = (list) => list.map(({ name, qty, unit, price, category }) => ({ name: name.trim(), qty: Number(qty), unit, price: Number(price), category }));
    const base = {
      date: draft.date,
      source,
      store: draft.store,
      note: draft.note,
      receiptImage: draft.image || undefined,
      ...(source === "MEMBER" ? { refundPreference } : {}),
    };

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
            <button type="button" className="ct-review-img" onClick={() => setViewReceipt(true)} title="Bấm để xem hóa đơn cỡ lớn">
              <img src={draft.image} alt="Ảnh hóa đơn" />
              <span><I name="image" size={13} /> Xem hóa đơn</span>
            </button>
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
              : draft.readBy === "ai"
                ? `AI đã đọc ${draft.items.length} món và phân loại. Kiểm tra lại trước khi lưu nhé.`
                : draft.readBy === "ocr"
                  ? `Đã đọc ${draft.items.length} món. Hãy so với hóa đơn trước khi lưu nhé.`
                  : `Đã tự điền ${draft.items.length} món và phân loại. Kiểm tra lại trước khi lưu nhé.`}
          </div>
        )}

        {/* Ảnh hóa đơn đi kèm: báo rõ sẽ lưu, hoặc cảnh báo nếu ảnh đã mất (VD bản nháp cũ) */}
        {draft.image ? (
          <div className="ct-receipt-attach is-ok">
            <I name="receipt" size={15} /> Ảnh hóa đơn sẽ được lưu kèm khoản chi để cả phòng xem lại.
          </div>
        ) : draft.fromScan && (
          <div className="ct-receipt-attach is-missing">
            <span><I name="alert" size={15} /> Bản nháp này không còn ảnh hóa đơn. Chọn lại ảnh để lưu kèm.</span>
            <label className="db-btn db-btn--sm">
              <I name="camera" size={15} /> Chọn lại ảnh
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  let small = await compressImage(file).catch(() => null);
                  if (small && small.dataUrl.length > 850_000) small = await compressImage(file, 1200, 0.6).catch(() => small);
                  if (small) set({ image: small.dataUrl });
                }}
              />
            </label>
          </div>
        )}

        {phone ? (
          <PhoneFields
            {...{ draft, set, setDraft, setItem, categories, simple, sourceChoices, source, refundPreference }}
            fundLeft={availableOf()}
            onMulti={() => {
              setMulti(true);
              setDraft((d) => ({ ...d, items: [...d.items, newItem()] }));
            }}
          />
        ) : (
        <>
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
          {sourceChoices.length > 1 ? (
            <div className="ct-seg">
              {sourceChoices.map((s) => (
                <button key={s} type="button" className={source === s ? "on" : ""} onClick={() => set({ source: s })}>
                  <I name={SOURCE_ICON[s]} size={16} />
                  <span>
                    {s === "MEMBER" ? "Tôi trả trước" : "Tiền quỹ"}
                    <small>{s === "MEMBER" ? "tiền của tôi, quỹ trả lại sau" : `còn ${formatVND(availableOf(s))}`}</small>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="ct-pocket-note">
              <I name="user" size={16} />
              <span>
                <b>Tôi trả trước</b> bằng tiền của mình. Thủ quỹ duyệt rồi trả lại cho bạn, hoặc trừ vào tiền đóng tháng sau.
              </span>
            </div>
          )}
        </div>

        {source === "MEMBER" && (
          <div className="ct-field">
            <span>Bạn muốn nhận lại thế nào?</span>
            <div className="ct-seg">
              {[
                { v: "OFFSET", label: "Trừ vào tiền đóng tháng sau", hint: "không ai phải chuyển tiền" },
                { v: "NOW", label: "Trả lại cho tôi", hint: "thủ quỹ chuyển lại ngay" },
              ].map((o) => (
                <button key={o.v} type="button" className={refundPreference === o.v ? "on" : ""} onClick={() => set({ refundPreference: o.v })}>
                  <span>{o.label}<small>{o.hint}</small></span>
                </button>
              ))}
            </div>
          </div>
        )}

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
              <input className="ct-num" type="text" inputMode="decimal" value={it.qty} onFocus={() => setActiveId(it.id)} onChange={(e) => setItem(it.id, { qty: e.target.value.replace(/[^\d.,]/g, "").replace(",", ".") })} aria-label="Số lượng" />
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
        </>
        )}

        {mismatch && (
          <div className="ct-warn"><I name="alert" size={16} />
            Tổng các món ({formatVND(total)}) khác tổng trên hóa đơn ({formatVND(draft.receiptTotal)}), lệch {formatVND(Math.abs(draft.receiptTotal - total))}. Kiểm tra lại các dòng nhé.
          </div>
        )}

        {cats.length > (phone ? 1 : 0) && (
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

        {!phone && (
        <label className="ct-field">
          <span>Ghi chú (không bắt buộc)</span>
          <input value={draft.note} onChange={(e) => set({ note: e.target.value })} placeholder="VD: Mua cho bữa lẩu cuối tuần" maxLength={200} />
        </label>
        )}

        {total > available && (
          <div className="ct-warn"><I name="alert" size={16} /> Quỹ chỉ còn {formatVND(available)}. Nếu bạn ứng tiền riêng ra trả, hãy chọn "Tôi trả trước".</div>
        )}
        {overLiving && (
          <div className="ct-warn">
            <I name="alert" size={16} />{" "}
            {livingLeft > 0 ? `Quỹ sinh hoạt chỉ còn ${formatVND(livingLeft)}.` : "Quỹ sinh hoạt đã hết."} Khoản này sẽ lấn sang tiền nhà hoặc tiền giữ hộ thành viên, nên gọi góp thêm.
          </div>
        )}
        {error && <div className="ct-error"><I name="alert" size={16} /> {error}</div>}
      </div>

      <footer className={`ct-sheet-foot${simple ? " is-simple" : ""}`}>
        <div className="ct-foot-total">
          <span>Tổng chi</span>
          <b>{formatVND(total)}</b>
        </div>
        {!phone && <button className="db-btn db-btn--ghost" type="button" onClick={onCancel}>Hủy</button>}
        <button className="db-btn" type="button" disabled={busy || total <= 0} onClick={save}>
          {busy ? "Đang lưu…" : editing ? "Lưu thay đổi" : splitMode === "split" && canSplit ? `Lưu ${cats.length} khoản` : "Lưu khoản chi"}
        </button>
      </footer>
      {viewReceipt && draft.image && <ReceiptViewer src={draft.image} onClose={() => setViewReceipt(false)} />}
    </div>
  );
}
