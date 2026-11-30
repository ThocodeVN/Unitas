// Tách món + giá tiền từ câu nói / chữ trên hóa đơn và tự phân loại danh mục.
// Chạy hoàn toàn trên trình duyệt, không cần máy chủ.

export const CATEGORIES = [
  "Ăn uống",
  "Đồ dùng chung",
  "Điện nước",
  "Internet",
  "Sửa chữa",
  "Khác",
];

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
    category: "Điện nước",
    accent: ["điện", "tiền nước", "nước máy", "hóa đơn nước", "bình nước", "nước bình", "gas", "bình gas"],
    plain: ["tien dien", "dien nuoc", "hoa don dien", "tien nuoc", "nuoc may", "evn", "binh nuoc", "binh gas", "gas"],
  },
  {
    category: "Internet",
    accent: ["internet", "wifi", "wi-fi", "cước mạng", "tiền mạng", "mạng", "cáp quang", "4g", "5g", "thẻ cào", "nạp điện thoại"],
    plain: ["internet", "wifi", "cuoc mang", "tien mang", "cap quang", "the cao"],
  },
  {
    category: "Sửa chữa",
    accent: ["sửa", "thay", "bóng đèn", "ổ điện", "ổ cắm", "vòi nước", "ổ khóa", "khóa cửa", "ống nước", "thợ", "keo dán", "pin"],
    plain: ["sua voi", "sua o", "sua may", "sua quat", "sua cua", "sua bon", "thay bong", "bong den", "o dien", "o cam", "voi nuoc", "o khoa", "ong nuoc", "keo dan"],
  },
  {
    category: "Đồ dùng chung",
    accent: ["giấy vệ sinh", "khăn giấy", "nước rửa chén", "rửa chén", "xà phòng", "xà bông", "bột giặt", "nước giặt", "nước xả", "dầu gội", "sữa tắm", "kem đánh răng", "bàn chải", "túi rác", "chén", "bát", "đũa", "nồi", "chảo", "chổi", "cây lau", "nước lau", "lau sàn", "màng bọc", "giấy bạc", "khẩu trang", "miếng rửa", "thảm", "móc áo"],
    plain: ["giay ve sinh", "khan giay", "nuoc rua chen", "rua chen", "xa phong", "xa bong", "bot giat", "nuoc giat", "nuoc xa", "dau goi", "sua tam", "kem danh rang", "ban chai", "tui rac", "cay lau", "nuoc lau", "lau san", "mang boc", "giay bac", "khau trang", "mieng rua", "moc ao"],
  },
  {
    category: "Ăn uống",
    accent: ["rau", "thịt", "cá", "tôm", "mực", "trứng", "gạo", "mì", "miến", "bún", "phở", "bánh", "sữa", "nước mắm", "nước tương", "dầu ăn", "muối", "đường", "bột ngọt", "hạt nêm", "tiêu", "tỏi", "hành", "ớt", "cà chua", "khoai", "đậu", "trái cây", "chuối", "táo", "cam", "xoài", "dưa", "nước ngọt", "bia", "cà phê", "trà", "cơm", "đồ ăn", "lẩu", "gà", "vịt", "heo", "bò", "xúc xích", "chợ", "nước suối", "kem", "kẹo", "snack", "cải", "bí", "bắp", "nấm", "gia vị", "sốt"],
    plain: ["rau", "thit", "ca", "tom", "muc", "trung", "gao", "mi", "mien", "bun", "pho", "banh", "sua", "nuoc mam", "nuoc tuong", "dau an", "muoi", "duong", "bot ngot", "hat nem", "tieu", "toi", "hanh", "ot", "ca chua", "khoai", "dau hu", "trai cay", "chuoi", "tao", "xoai", "dua", "nuoc ngot", "bia", "ca phe", "tra", "com", "ga", "vit", "heo", "bo", "xuc xich", "nuoc suoi", "keo", "snack", "cai", "bap", "nam", "gia vi", "sot"],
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
const MONEY_UNITS = "triệu|trieu|tr|nghìn|nghin|ngàn|ngan|k|đồng|dong|vnđ|vnd|đ";
// Số + đơn vị tiền. Đơn vị không được dính chữ phía sau ("5kg" không phải 5k).
// Nhóm 3: phần lẻ sau "triệu" ("1 triệu 2" = 1.200.000)
const MONEY_RE = new RegExp(
  `${B}(\\d+(?:[.,]\\d+)*)\\s*(?:(${MONEY_UNITS})(?!\\p{L})(?:\\s*(\\d{1,3})(?![\\d\\p{L}]))?)?(?![\\p{L}\\d])`,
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
    value: moneyValue(m[1], m[2], m[2] && /^(tr|trieu|triệu)$/i.test(m[2]) ? m[3] : null),
    index: m.index,
    length: m[2] && !/^(tr|trieu|triệu)$/i.test(m[2]) && m[3] ? m[0].length - m[3].length : m[0].length,
    hasUnit: Boolean(m[2]),
  }));
  const usable = all.filter((m) => m.value && m.value >= 500);
  if (!usable.length) return null;
  return usable.find((m) => m.hasUnit) || usable[usable.length - 1];
}

// ---------- Câu nói ----------
const UNITS = "kg|g|gam|lạng|lang|bó|bo|hộp|hop|chai|gói|goi|quả|qua|trái|trai|cái|cai|lon|túi|tui|thùng|thung|cuộn|cuon|lít|lit|vỉ|vi|cây|cay|bịch|bich|ký|ky|con|hũ|hu|lốc|loc";
const WEIGHT_UNITS = /^(kg|g|gam|lạng|lang|ký|ky|lít|lit)$/i;
// "2 hộp sữa" (đầu tên) hoặc "gạo 5kg" (cuối tên)
const QTY_HEAD = new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(${UNITS})(?!\\p{L})\\s*`, "iu");
const QTY_TAIL = new RegExp(`\\s*(\\d+(?:[.,]\\d+)?)\\s*(${UNITS})(?!\\p{L})\\s*$`, "iu");

const FILLER = words(["mua", "hết", "giá", "là", "cho", "thêm", "được", "rồi", "nữa", "tổng", "cộng", "khoảng"]);
const SPLIT_RE = new RegExp(`\\s*(?:[,;]|${B}(?:và|với|thêm|rồi|xong)${E})\\s*`, "iu");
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

// "đi chợ mua rau 25 nghìn, 2 hộp sữa 30k với thịt ba chỉ 85 nghìn bằng tiền mặt hôm qua"
// -> { items, source, date, title, place }
export function parseSpeech(sentence, today = new Date()) {
  let text = String(sentence || "").trim();
  const p = plain(text);

  let source = null;
  if (/tien mat|\bcash\b/.test(p)) source = "CASH";
  else if (/chuyen khoan|tai khoan|\bck\b|quet ma|\bqr\b|momo|zalopay/.test(p)) source = "ACCOUNT";

  let date = toISO(today);
  if (/hom kia/.test(p)) date = toISO(new Date(today.getTime() - 2 * 86400000));
  else if (/hom qua/.test(p)) date = toISO(new Date(today.getTime() - 86400000));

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
  for (const seg of text.split(SPLIT_RE)) {
    const s = (seg || "").trim();
    if (!s) continue;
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
    name = tidy(name);
    if (pendingName) {
      name = name ? `${pendingName} và ${name}` : pendingName;
      pendingName = "";
    }
    name = cap(name) || "Khoản chi";
    items.push(
      newItem({ name, qty, unit, price: Math.round(money.value / qty), category: classify(name) }),
    );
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
// Mỗi dòng dạng "Tên món   SL x Đơn giá   Thành tiền" hoặc "Tên món ..... 25.000"
const SKIP_LINE = /(tong|cong|thanh toan|tien mat|tien thua|thoi lai|vat|thue|hoa don|mst|hotline|dia chi|ngay|gio|thu ngan|cam on|so luong|don gia|thanh tien|ma hd|quay|ban:|dt:|sdt)/;
const PRICE_RE = /\d{1,3}(?:[.,]\d{3})+|\d{4,}/g;

export function parseReceiptText(raw) {
  const lines = String(raw || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const items = [];
  let total = null;
  let discount = 0;
  const store = lines[0] || "";

  for (const line of lines.slice(1)) {
    const nums = [...line.matchAll(PRICE_RE)].map((m) => toNumber(m[0]));
    const p = plain(line);
    if (/tong cong|tong tien|tong thanh toan|can thanh toan|^tong\b/.test(p) && nums.length) {
      total = nums[nums.length - 1];
      continue;
    }
    if (/giam gia|chiet khau|khuyen mai|voucher/.test(p) && nums.length) {
      discount = nums[nums.length - 1];
      continue;
    }
    if (SKIP_LINE.test(p) || !nums.length) continue;

    const amount = nums[nums.length - 1];
    const qtyMatch = line.match(/(\d+(?:[.,]\d+)?)\s*(?:x|×|\*)\s*\d/i);
    const qty = qtyMatch ? toNumber(qtyMatch[1]) : 1;
    const name = line
      .replace(PRICE_RE, " ")
      .replace(/(\d+(?:[.,]\d+)?)\s*(?:x|×|\*)/gi, " ")
      .replace(/[.:_-]{2,}/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!name || amount < 500) continue;
    items.push(
      newItem({ name: cap(name), qty, price: Math.round(amount / qty), category: classify(name) }),
    );
  }
  return { store, items, total, discount };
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
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}
