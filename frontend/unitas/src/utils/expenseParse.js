// Tách món + giá tiền từ câu nói / chữ trên hóa đơn và tự phân loại danh mục.
// Chạy hoàn toàn trên trình duyệt, không cần máy chủ.

// Điện nước, internet đã nằm trong "Tiền nhà" (trả chủ trọ ở trang Thanh toán). "Khác" luôn ở cuối.
export const CATEGORIES = [
  "Ăn uống",
  "Đồ dùng chung",
  "Sửa chữa",
  "Tiền nhà",
  "Khác",
];

// Đưa "Khác" xuống cuối danh sách tên danh mục
export const otherLast = (list) => [...list.filter((c) => c !== "Khác"), ...(list.includes("Khác") ? ["Khác"] : [])];

// Bỏ dấu tiếng Việt: "Thịt bò" -> "thit bo"
export const plain = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d");

// Ranh giới từ cho tiếng Việt (\b của JavaScript không hiểu chữ có dấu)
const B = "(?<![\\p{L}\\d])";
const E = "(?![\\p{L}\\d])";
const words = (list, flags = "giu") =>
  new RegExp(`${B}(?:${list.join("|")})${E}`, flags);

// ---------- Phân loại ----------
// Thứ tự quan trọng: khớp đầu tiên thắng.
// accent: so với chữ CÓ dấu (câu nói); plain: so với chữ KHÔNG dấu (hóa đơn in không dấu)
const RULES = [
  {
    category: "Tiền nhà",
    accent: ["tiền (?:nhà|phòng|trọ|điện|nước|mạng|net|internet|wifi)"],
    plain: ["tien (?:nha|phong|tro|dien|nuoc|mang|net|internet|wifi)"],
  },
  {
    // Bình nước uống, gas nấu ăn: mua chung trong tháng (điện, nước, mạng thì đã nằm trong tiền nhà)
    category: "Đồ dùng chung",
    accent: ["bình nước", "nước bình", "gas", "bình gas"],
    plain: ["binh nuoc", "binh gas", "gas"],
  },
  {
    category: "Sửa chữa",
    accent: ["sửa", "thay", "bóng đèn", "ổ điện", "ổ cắm", "vòi nước", "ổ khóa", "khóa cửa", "ống nước", "thợ", "keo dán", "pin"],
    plain: ["sua voi", "sua o", "sua may", "sua quat", "sua cua", "sua bon", "thay bong", "bong den", "o dien", "o cam", "voi nuoc", "o khoa", "ong nuoc", "keo dan"],
  },
  {
    category: "Đồ dùng chung",
    accent: ["giấy vệ sinh", "băng vệ sinh", "bvs", "tã", "bỉm", "nước giặt", "dầu xả", "nước lau sàn", "khăn giấy", "nước rửa chén", "rửa chén", "xà phòng", "xà bông", "bột giặt", "nước giặt", "nước xả", "dầu gội", "sữa tắm", "kem đánh răng", "bàn chải", "túi rác", "chén", "bát", "đũa", "nồi", "chảo", "chổi", "cây lau", "nước lau", "lau sàn", "màng bọc", "giấy bạc", "khẩu trang", "miếng rửa", "thảm", "móc áo"],
    plain: ["giay ve sinh", "bang ve sinh", "bvs", "bim", "khan giay", "nuoc rua chen", "rua chen", "xa phong", "xa bong", "bot giat", "nuoc giat", "nuoc xa", "dau goi", "sua tam", "kem danh rang", "ban chai", "tui rac", "cay lau", "nuoc lau", "lau san", "mang boc", "giay bac", "khau trang", "mieng rua", "moc ao"],
  },
  {
    category: "Ăn uống",
    accent: ["rau", "chanh", "thịt", "cá", "tôm", "mực", "trứng", "gạo", "mì", "miến", "bún", "phở", "bánh", "sữa", "nước mắm", "nước tương", "dầu ăn", "muối", "đường", "bột ngọt", "hạt nêm", "tiêu", "tỏi", "hành", "ớt", "cà chua", "khoai", "đậu", "trái cây", "chuối", "táo", "cam", "xoài", "dưa", "nước ngọt", "bia", "cà phê", "trà", "cơm", "đồ ăn", "lẩu", "gà", "vịt", "heo", "bò", "xúc xích", "chợ", "nước suối", "kem", "kẹo", "snack", "cải", "bí", "bắp", "nấm", "gia vị", "sốt"],
    plain: ["rau", "chanh", "thit", "ca", "tom", "muc", "trung", "gao", "mi", "mien", "bun", "pho", "banh", "sua", "nuoc mam", "nuoc tuong", "dau an", "muoi", "duong", "bot ngot", "hat nem", "tieu", "toi", "hanh", "ot", "ca chua", "khoai", "dau hu", "trai cay", "chuoi", "tao", "xoai", "dua", "nuoc ngot", "bia", "ca phe", "tra", "com", "ga", "vit", "heo", "bo", "xuc xich", "nuoc suoi", "keo", "snack", "cai", "bap", "nam", "gia vi", "sot"],
  },
];
const ACCENT_RE = RULES.map((r) => [r.category, words(r.accent, "iu")]);
const PLAIN_RE = RULES.map((r) => [r.category, words(r.plain, "iu")]);

export function classify(name) {
  const text = String(name || "").toLowerCase();
  for (const [category, re] of ACCENT_RE) if (re.test(text)) return category;
  const p = plain(text);
  for (const [category, re] of PLAIN_RE) if (re.test(p)) return category;
  return "Khác";
}

// ---------- Tiền ----------
const SMALL_UNITS = "nghìn|nghin|ngàn|ngan|k|đồng|dong|vnđ|vnd|đ";
// Số + đơn vị tiền. Đơn vị không được dính chữ phía sau ("5kg" không phải 5k).
// Nhóm 1: số · nhóm 2: "triệu" · nhóm 3: phần lẻ sau triệu ("1 triệu 2" = 1.200.000)
// · nhóm 4: đơn vị nhỏ (nghìn, k, đồng...). Phần lẻ CHỈ đi sau "triệu", để "85 nghìn 2 hộp" không bị nuốt số 2.
const MONEY_RE = new RegExp(
  `${B}(\\d+(?:[.,]\\d+)*)\\s*(?:(triệu|trieu|tr)(?!\\p{L})(?:\\s*(\\d{1,3})(?![\\d\\p{L}.,]))?|(${SMALL_UNITS})(?!\\p{L}))?(?![\\p{L}\\d])`,
  "giu",
);

function toNumber(raw) {
  // "150.000" / "150,000" = phân cách hàng nghìn; "1,5" / "2.5" = số thập phân
  if (/^\d{1,3}([.,]\d{3})+$/.test(raw)) return Number(raw.replace(/[.,]/g, ""));
  return Number(String(raw).replace(",", "."));
}

// "25k", "25 nghìn", "1 triệu 2", "1tr5", "150.000đ", "25" (nói số nhỏ = nghìn)
function moneyValue(numRaw, unit, tail) {
  const n = toNumber(numRaw);
  if (!Number.isFinite(n)) return null;
  const u = plain(unit || "");
  if (u === "trieu" || u === "tr") {
    const extra = tail ? Number(tail) * 10 ** (6 - tail.length) : 0;
    return Math.round(n * 1_000_000 + extra);
  }
  if (["nghin", "ngan", "k"].includes(u)) return Math.round(n * 1000);
  if (["dong", "vnd", "d"].includes(u)) return Math.round(n);
  return n < 1000 ? Math.round(n * 1000) : Math.round(n);
}

// Cụm tiền đáng tin nhất trong một đoạn: ưu tiên cụm có đơn vị tiền, rồi tới số cuối cùng
function findMoney(text) {
  const all = [...text.matchAll(MONEY_RE)].map((m) => ({
    value: moneyValue(m[1], m[2] || m[4], m[2] ? m[3] : null),
    index: m.index,
    length: m[0].length,
    hasUnit: Boolean(m[2] || m[4]),
  }));
  const usable = all.filter((m) => m.value && m.value >= 500);
  if (!usable.length) return null;
  return usable.find((m) => m.hasUnit) || usable[usable.length - 1];
}

// ---------- Câu nói ----------
const UNITS = "kg|g|gam|lạng|lang|bó|bo|hộp|hop|chai|gói|goi|quả|qua|trái|trai|cái|cai|lon|túi|tui|thùng|thung|cuộn|cuon|lít|lit|vỉ|vi|cây|cay|bịch|bich|ký|ky|con|hũ|hu|lốc|loc|ly|cốc|coc|bình|binh";
const WEIGHT_UNITS = /^(kg|g|gam|lạng|lang|ký|ky|lít|lit)$/i;
// "2 hộp sữa" (đầu tên) hoặc "gạo 5kg" (cuối tên)
const QTY_HEAD = new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(${UNITS})(?!\\p{L})\\s*`, "iu");
const QTY_TAIL = new RegExp(`\\s*(\\d+(?:[.,]\\d+)?)\\s*(${UNITS})(?!\\p{L})\\s*$`, "iu");

// Từ đệm khi nói, bỏ khỏi tên món
const FILLER = words(["mua", "hết", "giá", "là", "cho", "thêm", "được", "rồi", "nữa", "tổng", "cộng", "khoảng", "thì", "lại", "nhé", "nha", "ạ", "à", "ờ", "ừ", "nè", "đấy", "luôn", "còn"]);
const SPLIT_RE = new RegExp(`\\s*(?:[,;]|\\.\\s|${B}(?:với lại|và|với|thêm|rồi|xong|còn)${E})\\s*`, "iu");
const PAY_RE = words(["(?:bằng|trả|thanh toán)?\\s*(?:tiền mặt|chuyển khoản|tài khoản|ck|quét mã|momo|zalopay)"]);
const DAY_RE = words(["hôm nay", "hôm qua", "hôm kia"]);
const PLACE_RE = new RegExp(`${B}(?:ở|tại)\\s+([^,.;0-9]+?)(?=\\s+(?:mua|hết|bằng|hôm|trả)${E}|[,.;]|\\s*$)`, "iu");
const GO_RE = words(["đi chợ", "đi siêu thị"]);

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const tidy = (s) => s.replace(FILLER, " ").replace(/\s+/g, " ").trim();
const toISO = (d) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};

let seq = 0;
export const newItem = (fields = {}) => ({
  id: `i${Date.now().toString(36)}${(seq++).toString(36)}`,
  name: "",
  qty: 1,
  unit: "",
  price: 0,
  category: "Khác",
  ...fields,
});

// Tạo món sao cho SL × đơn giá đúng bằng thành tiền.
// Không chia hết (3 chai 122.000 -> 40.666,67) thì để SL 1, ghi số lượng vào tên, để không lệch 1 đồng.
function itemWithTotal(name, qty, unit, amount) {
  if (qty > 0 && Number.isInteger(qty) && amount % qty === 0) {
    return newItem({ name, qty, unit, price: amount / qty, category: classify(name) });
  }
  const label = qty && qty !== 1 ? `${name} (${qty}${unit ? ` ${unit}` : ""})` : name;
  return newItem({ name: label, qty: 1, unit: "", price: Math.round(amount), category: classify(name) });
}

// ---------- Số đọc bằng chữ -> chữ số ----------
// "hai mươi lăm nghìn" -> "25 nghìn", "một triệu hai" -> "1 triệu 2", "trăm rưỡi nghìn" -> "150 nghìn"
// Chỉ đổi khi chắc là số (có mươi/trăm, hoặc đứng ngay trước đơn vị tiền / đơn vị đếm),
// để không đổi nhầm "thịt ba chỉ", "năm nay"...
const NUM_WORDS = {
  không: 0, một: 1, mốt: 1, hai: 2, ba: 3, bốn: 4, tư: 4, năm: 5, lăm: 5,
  sáu: 6, bảy: 7, bẩy: 7, tám: 8, chín: 9,
};
const NUM_PARTS = new Set(["mười", "mươi", "chục", "trăm", "linh", "lẻ", "rưỡi"]);
const MONEY_WORDS = new Set(["nghìn", "ngàn", "triệu", "đồng", "k", "tr"]);
const COUNT_WORDS = new Set(UNITS_LIST());
function UNITS_LIST() {
  return "kg|g|gam|lạng|bó|hộp|chai|gói|quả|trái|cái|lon|túi|thùng|cuộn|lít|vỉ|cây|bịch|ký|con|hũ|lốc|ly|cốc|bình|tờ|hộp".split("|");
}

function readNumberWords(words) {
  let hundreds = 0;
  let tens = 0;
  let pending = null;
  let sawTens = false;
  let sawHundred = false;
  for (const w of words) {
    if (w in NUM_WORDS) {
      // "hai lăm" (nói tắt của hai mươi lăm): chữ số thứ hai liền sau là hàng đơn vị
      if (pending !== null && !sawTens) {
        tens = pending;
        sawTens = true;
      }
      pending = NUM_WORDS[w];
    } else if (w === "trăm") {
      hundreds = pending ?? 1;
      sawHundred = true;
      pending = null;
    } else if (w === "mươi" || w === "chục") {
      tens = pending ?? 1;
      pending = null;
      sawTens = true;
    } else if (w === "mười") {
      tens = 1;
      sawTens = true;
    } else if (w === "linh" || w === "lẻ") {
      sawTens = true;
    } else if (w === "rưỡi") {
      tens = 5; // "trăm rưỡi" = 150
      sawTens = true;
    }
  }
  // "trăm hai" = 120, "hai trăm mốt" = 210 (khác "trăm linh hai" = 102)
  if (sawHundred && !sawTens && pending) return hundreds * 100 + pending * 10;
  return hundreds * 100 + tens * 10 + (pending ?? 0);
}

export function spokenNumbersToDigits(text) {
  const tokens = String(text).split(/(\s+)/);
  const lower = tokens.map((t) => t.toLowerCase());
  const isNum = (w) => w in NUM_WORDS || NUM_PARTS.has(w);
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!isNum(lower[i])) {
      out.push(tokens[i]);
      continue;
    }
    // Gom cả cụm số liền nhau
    let j = i;
    const words = [];
    while (j < tokens.length && (isNum(lower[j]) || /^\s+$/.test(tokens[j]))) {
      if (!/^\s+$/.test(tokens[j])) words.push(lower[j]);
      j++;
    }
    while (j > i && /^\s+$/.test(tokens[j - 1])) j--; // trả lại khoảng trắng cuối
    let k = j;
    while (k < tokens.length && /^\s+$/.test(tokens[k])) k++;
    const next = lower[k] || "";
    let prev = out.length - 1;
    while (prev >= 0 && /^\s+$/.test(out[prev])) prev--;
    const before = (out[prev] || "").toLowerCase();

    // "một triệu rưỡi" -> "1 triệu 5"
    if (words.length === 1 && words[0] === "rưỡi" && (before === "triệu" || before === "tr")) {
      out.push("5");
      i = j - 1;
      continue;
    }
    const sure =
      words.some((w) => w === "mươi" || w === "mười" || w === "trăm" || w === "chục") ||
      MONEY_WORDS.has(next) ||
      COUNT_WORDS.has(next) ||
      before === "triệu" ||
      before === "nghìn" ||
      before === "ngàn";
    if (!sure || words.every((w) => NUM_PARTS.has(w) && w !== "mười" && w !== "trăm" && w !== "chục")) {
      out.push(tokens.slice(i, j).join(""));
    } else {
      out.push(String(readNumberWords(words)));
    }
    i = j - 1;
  }
  return out.join("");
}

// Đổi các cách nói tiền về số: "3 trăm 50 nghìn" -> "350 nghìn", "3 chục" -> "30 nghìn",
// "1 củ 2" -> "1 triệu 2", "2 xị" -> "200 nghìn", "25 nghìn 500" / "12 nghìn rưỡi" -> số đồng
const NOT_COUNT = `(?!\\s*(?:${UNITS}|gram|ml)(?!\\p{L}))`;
const re = (source) => new RegExp(source, "giu");
function spokenMoney(text) {
  const t = text
    .replace(re(`${B}(\\d)\\s+trăm\\s+rưỡi${E}`), "$150")
    .replace(re(`${B}(\\d)\\s+trăm\\s+(\\d{2})${E}${NOT_COUNT}`), "$1$2")
    .replace(re(`${B}(\\d)\\s+trăm(?=\\s+(?:nghìn|ngàn|k)${E}|\\s*[,.;]|\\s*$)`), "$100")
    .replace(re(`${B}(\\d{1,2})\\s+chục(?:\\s+(?:nghìn|ngàn|k))?${E}`), (_, n) => `${n}0 nghìn`);
  return spokenNumbersToDigits(t)
    .replace(re(`${B}(\\d{1,2})\\s+chục(?:\\s+(?:nghìn|ngàn|k))?${E}`), (_, n) => `${n}0 nghìn`)
    .replace(re(`${B}(\\d)\\s+xị${E}`), "$100 nghìn")
    .replace(re(`${B}(\\d{1,2})\\s+củ(?=\\s+(?:rưỡi|\\d)|\\s*[,.;]|\\s*$)`), "$1 triệu")
    .replace(re(`triệu\\s+rưỡi${E}`), "triệu 5")
    .replace(re(`${B}(\\d{1,3})\\s*triệu\\s+(\\d{1,3})\\s*(?:nghìn|ngàn|k)${E}`), (_, a, b) => `${Number(a) * 1_000_000 + Number(b) * 1000} đồng`)
    .replace(re(`${B}(\\d{1,3})\\s*(?:nghìn|ngàn|k)\\s+(?:rưỡi|(\\d)00)${E}${NOT_COUNT}`), (_, n, h) => `${Number(n) * 1000 + (h ? Number(h) : 5) * 100} đồng`);
}

// Ngày trong câu nói: "hôm qua", "tối qua", "3 ngày trước", "thứ bảy tuần trước", "ngày 5 tháng 12"…
// -> { date, text đã bỏ phần ngày }
const WORD_NUM = { một: 1, hai: 2, ba: 3, tư: 4, bốn: 4, năm: 5, sáu: 6, bảy: 7, bẩy: 7, tám: 8, chín: 9, mười: 10 };
const NUM = `(\\d{1,2}|${Object.keys(WORD_NUM).join("|")})`;
const numOf = (v) => WORD_NUM[v.toLowerCase()] ?? Number(v);
function takeDate(text, today) {
  const back = (n) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - n, 12);
  const cut = (m) => `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`.replace(/\s+/g, " ").trim();
  const find = (source) => text.match(new RegExp(`${B}(?:hồi\\s+|vào\\s+|bữa\\s+)?(?:${source})${E}`, "iu"));
  let m;
  if ((m = find("hôm kia|hôm kìa"))) return { date: back(2), text: cut(m) };
  if ((m = find("(?:hôm|sáng|trưa|chiều|tối|đêm) qua"))) return { date: back(1), text: cut(m) };
  if ((m = find("(?:hôm|sáng|trưa|chiều|tối|đêm) nay"))) return { date: back(0), text: cut(m) };
  if ((m = find(`(?:cách đây\\s+)?${NUM} ngày trước`))) return { date: back(Math.min(60, numOf(m[1]))), text: cut(m) };
  if ((m = find("(?:thứ\\s+(hai|ba|tư|năm|sáu|bảy|bẩy|[2-7])|chủ nhật)(\\s+(?:tuần trước|tuần rồi))?(?:\\s+vừa rồi)?"))) {
    const target = m[1] ? numOf(m[1]) - 1 : 7; // thứ Hai = 1 … chủ nhật = 7
    const now = today.getDay() || 7;
    const ago = m[2] ? now - target + 7 : (now - target + 7) % 7;
    return { date: back(ago), text: cut(m) };
  }
  if ((m = find(`(?:ngày|mùng|mồng)(?:\\s+(?:mùng|mồng))?\\s+${NUM}(?!\\s*(?:nghìn|ngàn|k|triệu|tr|đồng|đ)${E})(?:\\s+tháng\\s+${NUM})?`))) {
    const day = numOf(m[1]);
    const month = m[2] ? numOf(m[2]) - 1 : today.getMonth();
    let date = new Date(today.getFullYear(), month, day, 12);
    if (date > back(0)) date = m[2] ? new Date(today.getFullYear() - 1, month, day, 12) : new Date(today.getFullYear(), month - 1, day, 12);
    if (date.getDate() === day) return { date, text: cut(m) };
  }
  return { date: back(0), text };
}

// Câu nói thật thường không có dấu phẩy: "rau 15.000 thịt 85.000 trứng 32.000".
// Tách một đoạn thành nhiều món theo từng số tiền "chắc chắn" (có đơn vị, hoặc >= 4 chữ số).
function splitByMoney(segment) {
  const strong = [...segment.matchAll(MONEY_RE)].filter((m) => {
    const after = segment.slice(m.index + m[0].length).trim().split(/\s+/)[0]?.toLowerCase() || "";
    if (COUNT_WORDS.has(after)) return false; // "2 hộp" là số lượng, không phải tiền
    const digits = m[1].replace(/[.,]/g, "");
    return Boolean(m[2] || m[4]) || digits.length >= 4;
  });
  if (strong.length === 0) {
    // Nói tắt "rau 25 thịt 85 trứng 30": mỗi số sau tên món là giá (nghìn đồng)
    const bare = [...segment.matchAll(/(\p{L}[\p{L}\s]*?)\s+(\d{2,3})(?=\s+\p{L}|\s*$)/gu)].filter((m) => {
      const after = segment.slice(m.index + m[0].length).trim().split(/\s+/)[0]?.toLowerCase() || "";
      return !COUNT_WORDS.has(after);
    });
    if (bare.length >= 2 && /\d\s*$/.test(segment)) return bare.map((m) => m[0].trim());
  }
  if (strong.length < 2) return [segment];

  // Câu bắt đầu bằng số tiền ("25 nghìn tiền rau 80 nghìn tiền thịt"): cắt TRƯỚC mỗi số tiền
  const head = tidy(segment.slice(0, strong[0].index));
  const cutBefore = !head;
  const pieces = [];
  let start = 0;
  strong.forEach((m, idx) => {
    if (cutBefore) {
      if (idx > 0) {
        pieces.push(segment.slice(start, m.index));
        start = m.index;
      }
    } else {
      const end = m.index + m[0].length;
      pieces.push(segment.slice(start, end));
      start = end;
    }
  });
  pieces.push(segment.slice(start));
  return pieces.map((p) => p.trim()).filter(Boolean);
}

// "Tiền rau" -> "Rau" (nhưng giữ "Tiền điện", "Tiền nước", "Tiền phòng"...)
const KEEP_TIEN = /^tiền\s+(điện|nước|nhà|phòng|trọ|mạng|net|internet|wifi|gas|rác|ga)(?!\p{L})/iu;
// "nay tôi mua…", "em mới mua…", "mua giùm…": bỏ phần thừa đầu câu
const LEAD_RE = /^(?:(?:bữa nay|hồi nãy|nãy|nay|giùm|dùm|giúp|hộ|mới|vừa|đã)|(?:tôi|mình|tui|tao|em|anh|chị)(?=\s+(?:mới|vừa|đã|có|đi|bó|hộp|cái|chai|gói|kg)(?!\p{L}))|(?:tôi|mình|tui))\s+/iu;
const EACH_RE = new RegExp(`${B}(?:mỗi|từng)\\s+(?:${UNITS})${E}|(?<=(?:nghìn|ngàn|k|đồng|đ|\\d)\\s+)(?:1|một|mỗi)\\s+(?:${UNITS})\\s*$`, "giu");
function cleanItemName(name) {
  let n = name.replace(/^(nghìn|ngàn|đồng|đ)\s+/iu, "").replace(/\s+(nghìn|ngàn|đồng|đ)$/iu, "").trim();
  for (let m = n.match(LEAD_RE); m; m = n.match(LEAD_RE)) n = n.slice(m[0].length).trim();
  if (/^tiền\s+/iu.test(n) && !KEEP_TIEN.test(n)) n = n.replace(/^tiền\s+/iu, "");
  return n.trim();
}

// "đi chợ mua rau 25 nghìn, 2 hộp sữa 30k với thịt ba chỉ 85 nghìn bằng tiền mặt hôm qua"
// "rau muống 15.000 thịt ba chỉ 85.000 trứng 32.000 trả tiền mặt"  (không dấu phẩy)
// "hai mươi lăm nghìn tiền rau với tám mươi nghìn tiền thịt"        (số đọc bằng chữ)
// -> { items, source, date, title, place }
export function parseSpeech(sentence, today = new Date()) {
  const when = takeDate(String(sentence || "").normalize("NFC").trim(), today);
  let text = spokenMoney(when.text);
  const p = plain(text);

  let source = null;
  if (/tien mat|\bcash\b/.test(p)) source = "CASH";
  else if (/chuyen khoan|tai khoan|\bck\b|quet ma|\bqr\b|momo|zalopay/.test(p)) source = "ACCOUNT";

  const date = toISO(when.date);

  const placeMatch = text.match(PLACE_RE);
  const place = placeMatch ? cap(placeMatch[1].trim()) : "";
  const wentShopping = GO_RE.test(text);

  text = text
    .replace(PAY_RE, " ")
    .replace(DAY_RE, " ")
    .replace(new RegExp(PLACE_RE.source, "giu"), " ")
    .replace(new RegExp(GO_RE.source, "giu"), " ");

  const items = [];
  let pendingName = "";
  const segments = text.split(SPLIT_RE).flatMap((seg) => splitByMoney((seg || "").trim()));
  for (const seg of segments) {
    let s = (seg || "").trim();
    if (!s) continue;
    // "3 lon bia mỗi lon 15 nghìn", "2 chai nước 10 nghìn một chai": giá của MỘT cái
    const each = s.replace(EACH_RE, " ");
    const perOne = each !== s;
    if (perOne) s = each.replace(/\s+/g, " ").trim();
    const money = findMoney(s);
    if (!money) {
      // Đoạn chỉ có tên ("rau" trong "rau và thịt 100k") -> gộp vào món có giá ngay sau
      const t = tidy(s);
      if (t) pendingName = pendingName ? `${pendingName}, ${t}` : t;
      continue;
    }
    let name = tidy(`${s.slice(0, money.index)} ${s.slice(money.index + money.length)}`);
    let qty = 1;
    let unit = "";
    const q = name.match(QTY_HEAD) || name.match(QTY_TAIL);
    if (q) {
      name = name.replace(q[0], " ");
      if (WEIGHT_UNITS.test(q[2])) {
        name = `${tidy(name)} ${q[1]}${q[2].toLowerCase()}`; // hàng cân: giữ trong tên
      } else {
        qty = toNumber(q[1]) || 1;
        unit = q[2].toLowerCase();
      }
    }
    name = cleanItemName(tidy(name));
    if (pendingName) {
      name = name ? `${pendingName} và ${name}` : pendingName;
      pendingName = "";
    }
    name = cap(name) || "Khoản chi";
    items.push(itemWithTotal(name, qty, unit, perOne ? money.value * qty : money.value));
  }

  const title =
    items.length === 0
      ? ""
      : items.length === 1
        ? items[0].name
        : place
          ? `Mua sắm ở ${place.toLowerCase()}`
          : wentShopping || items.every((i) => i.category === "Ăn uống")
            ? "Đi chợ"
            : items.slice(0, 2).map((i) => i.name).join(", ");

  return { items, source, date, title, place };
}

// ---------- Chữ trên hóa đơn (kết quả OCR) ----------
// Hiểu được 2 kiểu hóa đơn:
//  1 dòng:  "Rau muong   2 x 12.000   24.000"
//  2 dòng:  "sữa chua ăn vnm dâu hộp 100g lốc 4"      <- tên
//           "1  33.500  33.500"                       <- SL, đơn giá, thành tiền
//           "3  61.000  40.667  122.000"              <- có giá gốc bị gạch (khuyến mãi)
// Dòng có số nhưng không phải món (tổng, tiền khách đưa, ngày giờ, mã số thuế...)
const SKIP_LINE = /(tong|cong|thanh toan|tien mat|chuyen khoan|tien khach|tien thua|tra lai|thoi lai|vat|thue|hoa don|mst|hotline|dia chi|ngay|gio|thu ngan|cam on|so luong|don gia|thanh tien|ma hd|quay|ban:|dt:|sdt|gia ban|quy khach|ban sao|hddt|www|http|phieu)/;
// Dòng chỉ có chữ mà là tiêu đề / chân hóa đơn (không dùng "ngày" để khỏi bỏ nhầm "băng vệ sinh hằng ngày")
const HEADER_LINE = /(^sl\b|\bsl\s|t\.? ?tien|hoa don|phieu|quy khach|cam on|hotline|dia chi|mst|thu ngan|so luong|don gia|thanh tien|gia ban|ban sao|hddt|hdt\b|www|http|\bcom\b|ten hang|mat hang)/;
const PRICE_RE = /\d{1,3}(?:[.,]\d{3})+|\d{4,}/g;
// Nhận ra chuỗi cửa hàng kể cả khi OCR viết sai ("bachhoaxarnh")
const STORES = [
  [/bach ?hoa ?x/, "Bách Hóa Xanh"],
  [/win ?mart|vin ?mart/, "WinMart"],
  [/co\.? ?op ?(mart|food|xtra)?/, "Co.op"],
  [/lotte/, "Lotte Mart"],
  [/big ?c\b|\bgo!/, "GO!"],
  [/aeon/, "AEON"],
  [/circle ?k/, "Circle K"],
  [/family ?mart/, "FamilyMart"],
  [/ministop/, "Ministop"],
  [/7-? ?eleven/, "7-Eleven"],
  [/guardian/, "Guardian"],
  [/pharmacity/, "Pharmacity"],
  [/kingfood/, "Kingfoodmart"],
  [/mm mega/, "MM Mega Market"],
  [/emart/, "Emart"],
];
const findStore = (lines) => {
  for (const l of lines) {
    const p = plain(l);
    const hit = STORES.find(([re]) => re.test(p));
    if (hit) return hit[1];
  }
  return "";
};

const letterCount = (s) => (s.match(/\p{L}/gu) || []).length;

// Chữ OCR hay đọc dấu chấm hàng nghìn thành dấu cách ("33 500") hoặc dấu phẩy lẻ: chuẩn hóa lại.
// Chỉ ghép khi cách nhau đúng MỘT dấu cách, để không dính số lượng ở cột khác ("1      33 500").
function normalizeOcr(text) {
  return String(text || "")
    .replace(/(?<![\d.,])(\d{1,3}) (\d{3})(?![\d.,])/g, "$1.$2")
    .replace(/(?<![\d.,])(\d{1,3}\.\d{3}) (\d{3})(?![\d.,])/g, "$1.$2")
    .replace(/[|]/g, " ");
}

// Giá một dòng hàng tạp hóa không vượt quá mức này: số lớn hơn là mã hóa đơn / mã số thuế đọc nhầm
const MAX_LINE_AMOUNT = 50_000_000;
// Dòng tiêu đề bảng ("SL  Giá bán  T.Tiền"): các món nằm sau dòng này
const TABLE_HEADER = /(\bsl\b.*(gia|tien))|(ten hang)|(mat hang)|(don gia.*thanh tien)/;
// Dòng tổng: các món kết thúc ở đây, sau đó là tiền khách đưa, tiền thối, lời cảm ơn...
const TOTAL_LINE = /(tong cong|tong tien|tong thanh toan|can thanh toan|phai thanh toan|khach phai tra|^tong\b)/;

// Ngày in trên hóa đơn (05/12/2026, 5-12-26): chỉ nhận ngày trong vòng 1 năm, không ở tương lai
function receiptDate(lines, today = new Date()) {
  for (const l of lines) {
    const m = l.match(/(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2}|\d{2})(?!\d)/);
    if (!m) continue;
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const d = new Date(year, Number(m[2]) - 1, Number(m[1]), 12);
    const days = (today - d) / 86400000;
    if (d.getDate() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && days < 366 && toISO(d) <= toISO(today)) return toISO(d);
  }
  return "";
}

export function parseReceiptText(raw) {
  let lines = normalizeOcr(raw).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // Chỉ đọc phần bảng món: từ sau dòng tiêu đề cột (nếu có) tới hết dòng tổng đầu tiên
  const headerAt = lines.findIndex((l) => TABLE_HEADER.test(plain(l)));
  const storeLines = lines;
  // Cách trả tiền nằm sau dòng tổng ("Tiền mặt: 522.000", "Tiền chuyển khoản: ...") nên dò trên cả hóa đơn
  const paidBy = (() => {
    const payLines = storeLines.map(plain).filter((p) => /\d/.test(p));
    if (payLines.some((p) => /(chuyen khoan|the ngan hang|\bqr\b|momo|zalopay|vnpay)/.test(p))) return "ACCOUNT";
    if (payLines.some((p) => /tien mat|tien khach dua/.test(p))) return "CASH";
    return null;
  })();
  if (headerAt >= 0) lines = lines.slice(headerAt + 1);
  const totalAt = lines.findIndex((l) => TOTAL_LINE.test(plain(l)) && /\d/.test(l));
  if (totalAt >= 0) lines = lines.slice(0, totalAt + 1);
  const items = [];
  let total = null;
  let discount = 0;
  let source = null;
  const hasLetters = (l) => letterCount(l.replace(PRICE_RE, " ").replace(/\d+(?:[.,]\d+)?/g, " ")) >= 3;
  // Hóa đơn kiểu 2 dòng: có nhiều dòng chỉ toàn số (SL, đơn giá, thành tiền)
  const twoLine = lines.filter((l) => !hasLetters(l) && [...l.matchAll(PRICE_RE)].length >= 2).length >= 2;
  const store = findStore(storeLines) || (twoLine || headerAt >= 0 ? "" : lines[0] || "");
  let pendingName = ""; // dòng chỉ có tên, chờ dòng số ngay sau
  // Tên món mà không tìm thấy dòng giá (OCR đọc sót): vẫn đưa vào với giá 0 để người dùng điền
  const flushPending = () => {
    if (pendingName && letterCount(pendingName) >= 3) items.push(itemWithTotal(cap(pendingName), 1, "", 0));
    pendingName = "";
  };

  for (const rawLine of lines) {
    const p = plain(rawLine);
    // Dòng có chuỗi số dài (mã hóa đơn, mã vạch, số tài khoản) không phải món
    if (/\d{9,}/.test(rawLine) && !TOTAL_LINE.test(p)) {
      pendingName = "";
      continue;
    }
    const rawNums = [...rawLine.matchAll(PRICE_RE)]
      .map((m) => toNumber(m[0]))
      .filter((n) => n <= MAX_LINE_AMOUNT);
    // Kiểu 2 dòng: giá chỉ nằm ở dòng số, nên số trên dòng tên ("gói 120gr" đọc thành "12007",
    // "3.2kg" đọc thành "3.269") là một phần của tên, không phải giá.
    // Riêng dòng tổng / giảm giá / tiền khách trả vẫn giữ số.
    const keepNums = /(tong|thanh toan|giam gia|chiet khau|khuyen mai|voucher|tien mat|chuyen khoan|tien khach|tra lai)/.test(p);
    const nameOnly = twoLine && hasLetters(rawLine) && !keepNums;
    const line = rawLine;
    const nums = nameOnly ? [] : rawNums;
    if (/(tong cong|tong tien|tong thanh toan|can thanh toan|phai thanh toan|khach phai tra|^tong\b)/.test(p) && nums.length) {
      total = nums[nums.length - 1];
      pendingName = "";
      continue;
    }
    if (/(giam gia|chiet khau|khuyen mai|voucher)/.test(p) && nums.length) {
      discount += nums[nums.length - 1];
      continue;
    }
    if (nums.length && /(chuyen khoan|the ngan hang|\bqr\b|momo|zalopay|vnpay)/.test(p)) source = "ACCOUNT";
    else if (nums.length && /tien mat/.test(p) && !source) source = "CASH";
    if (nums.length ? SKIP_LINE.test(p) : HEADER_LINE.test(p)) {
      pendingName = "";
      continue;
    }

    // Phần chữ của dòng sau khi bỏ hết các số
    const textPart = line.replace(PRICE_RE, " ").replace(/\d+(?:[.,]\d+)?/g, " ").replace(/[x×*:._-]/gi, " ");
    const hasName = letterCount(textPart) >= 3;

    if (!nums.length) {
      if (!hasName) continue;
      // Đã có một tên đủ dài đang chờ mà lại gặp tên mới: tên trước bị sót dòng giá
      if (pendingName && letterCount(pendingName) >= 12 && letterCount(line) >= 12) flushPending();
      // Tên ngắn có thể bị xuống dòng: ghép tiếp
      pendingName = pendingName ? pendingName + " " + rawLine : rawLine;
      continue;
    }

    const amount = nums[nums.length - 1];
    let qty = 1;
    let name;
    if (!hasName && !pendingName && twoLine) {
      // Dòng giá mà OCR đọc sót mất dòng tên: vẫn giữ số tiền để người dùng điền tên
      pendingName = "Món chưa đọc được tên";
    }
    if (!hasName && pendingName) {
      // Kiểu 2 dòng: số lượng là số nhỏ đứng đầu dòng số
      // Ở vị trí số lượng, "2.516" / "0,416" là số lẻ (hàng cân), không phải 2516
      const lead = line.match(/^\s*(\d{1,3}(?:[.,]\d+)?)\s+(?=\d)/);
      const leadQty = lead ? Number(lead[1].replace(",", ".")) : 0;
      if (leadQty > 0 && leadQty < 100) qty = leadQty;
      name = pendingName;
    } else {
      const qtyMatch = line.match(/(\d+(?:[.,]\d+)?)\s*(?:x|×|\*)\s*\d/i);
      if (qtyMatch) qty = toNumber(qtyMatch[1]);
      name = line
        .replace(PRICE_RE, " ")
        .replace(/(\d+(?:[.,]\d+)?)\s*(?:x|×|\*)/gi, " ")
        .replace(/[.:_-]{2,}/g, " ");
    }
    pendingName = "";
    name = String(name).replace(/\s+/g, " ").replace(/^[^\p{L}\d]+|[^\p{L}\d)%]+$/gu, "").trim();
    if (!name || letterCount(name) < 2 || amount < 500) continue;
    items.push(itemWithTotal(cap(name), qty, "", amount));
  }
  flushPending();
  // Không nhận ra dòng tổng (đọc sai chữ "Tổng"): món cuối bằng đúng tổng các món trước thì đó là dòng tổng
  if (!total && items.length > 2) {
    const last = items[items.length - 1];
    const rest = items.slice(0, -1).reduce((n, it) => n + it.qty * it.price, 0);
    if (rest > 0 && last.qty * last.price === rest - discount) {
      total = rest - discount;
      items.pop();
    }
  }
  return { store, items, total, discount, source: source || paidBy, date: receiptDate(storeLines) };
}

// Tổng tiền từng danh mục: [{ category, amount, count }] lớn trước
export function byCategory(items) {
  const map = new Map();
  for (const it of items) {
    const amount = Math.round((Number(it.qty) || 0) * (Number(it.price) || 0));
    const row = map.get(it.category) || { category: it.category, amount: 0, count: 0 };
    row.amount += amount;
    row.count += 1;
    map.set(it.category, row);
  }
  return [...map.values()].sort((a, b) => (a.category === "Khác") - (b.category === "Khác") || b.amount - a.amount);
}
