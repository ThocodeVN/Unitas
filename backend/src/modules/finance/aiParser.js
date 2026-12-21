import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

// Dùng AI để đọc ảnh hóa đơn và hiểu câu nói khi nhập khoản chi. Thứ tự ưu tiên:
//   1. Claude, nếu backend/.env có ANTHROPIC_API_KEY (trả phí)
//   2. AI chạy ngay trên máy bằng Ollama (miễn phí, không cần mạng), nếu Ollama đang chạy và đã tải model
//   3. Không có AI: app dùng Tesseract cho ảnh, bộ quy tắc cho câu nói

// Haiku: nhanh và rẻ nhất, đủ cho việc đọc hóa đơn. Muốn chính xác hơn thì đặt AI_MODEL=claude-sonnet-5-5
const MODEL = process.env.AI_MODEL || "claude-haiku-5-5";
const OLLAMA_URL = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
// Phải dùng bản "instruct" (trả lời thẳng). Bản mặc định "qwen3-vl:4b" là loại suy nghĩ dài,
// không trả được JSON. Máy mạnh (card >= 12 GB) có thể dùng qwen3-vl:8b-instruct cho chính xác hơn.
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "qwen3-vl:4b-instruct";

const claudeEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);

// Kiểm tra Ollama có chạy và có model không (nhớ kết quả 1 phút cho đỡ hỏi nhiều)
let localCheck = { at: 0, ok: false };
async function localEnabled() {
  if (Date.now() - localCheck.at < 60_000) return localCheck.ok;
  let ok = false;
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2000) });
    const { models = [] } = await res.json();
    ok = models.some((m) => m.name === OLLAMA_MODEL || m.model === OLLAMA_MODEL);
    if (!ok) console.warn(`Ollama đang chạy nhưng chưa có model ${OLLAMA_MODEL} (chạy: ollama pull ${OLLAMA_MODEL})`);
  } catch {
    ok = false; // Ollama chưa bật: bình thường
  }
  localCheck = { at: Date.now(), ok };
  return ok;
}

export const aiEnabled = async () => claudeEnabled() || (await localEnabled());

// Nạp sẵn AI trên máy vào card đồ họa (lần đầu mất ~10 giây) trong lúc người dùng còn đang chụp ảnh.
// Không chờ kết quả; gọi dồn dập thì chỉ nạp một lần mỗi phút. Dùng Claude thì không cần.
let warmedAt = 0;
export async function warmLocalAi() {
  if (claudeEnabled() || Date.now() - warmedAt < 60_000 || !(await localEnabled())) return;
  warmedAt = Date.now();
  fetch(`${OLLAMA_URL}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // Không có prompt: Ollama chỉ nạp model rồi giữ lại 30 phút
    body: JSON.stringify({ model: OLLAMA_MODEL, keep_alive: "30m" }),
    signal: AbortSignal.timeout(120_000),
  }).catch(() => {
    warmedAt = 0;
  });
}

let client = null;
const getClient = () => (client ||= new Anthropic({ maxRetries: 1 }));

// ---------- Kết quả Claude phải trả về (được kiểm tra đúng cấu trúc) ----------
const ItemSchema = z.object({
  name: z.string(), // tên món, viết lại cho dễ đọc
  qty: z.number(), // số lượng (số nguyên); hàng cân thì để 1
  unit: z.string(), // đơn vị đếm: "hộp", "chai"... hoặc ""
  unitPrice: z.number(), // đơn giá (VND)
  amount: z.number(), // thành tiền của dòng (VND, đã trừ khuyến mãi của dòng)
  category: z.string(), // một trong các danh mục của phòng
});

const ExpenseSchema = z.object({
  store: z.string(), // tên cửa hàng, "" nếu không rõ
  date: z.string(), // YYYY-MM-DD, "" nếu không rõ
  source: z.enum(["CASH", "ACCOUNT", "UNKNOWN"]), // trả tiền mặt / chuyển khoản
  title: z.string(), // tên ngắn cho khoản chi
  items: z.array(ItemSchema),
  discount: z.number(), // giảm giá chung cho cả hóa đơn (VND), 0 nếu không có
  total: z.number(), // tổng phải trả in trên hóa đơn (VND), 0 nếu không có
  readable: z.boolean(), // false nếu ảnh/câu nói không đọc được
});

const rules = (categories) => `Quy tắc:
- Mọi số tiền là ĐỒNG VIỆT NAM, số nguyên, viết liền không dấu chấm. Hóa đơn Việt Nam dùng dấu chấm phân cách hàng nghìn: "33.500" -> 33500, "37.000" -> 37000 (không phải 37).
- Chỉ liệt kê các MÓN HÀNG. Bỏ qua: tên/địa chỉ cửa hàng, mã số thuế, số hóa đơn, số chứng từ, ngày giờ, tên thu ngân,
  dòng tiêu đề cột, tổng tiền, tiền khách đưa, tiền thối lại, lời cảm ơn, mã vạch.
- Hàng cân (có "(KG)" hoặc số lượng lẻ như 0,416): qty = 1, unit = "", ghi khối lượng vào tên, ví dụ "Hành lá (0,416 kg)";
  unitPrice = amount = thành tiền của dòng.
- Dòng có giá gốc bị gạch và giá khuyến mãi: amount là thành tiền SAU khuyến mãi.
- Hàng đếm được: qty là số lượng (số nguyên), unitPrice × qty phải bằng amount; nếu không chia hết thì qty = 1, unitPrice = amount và ghi số lượng vào tên.
- category phải là đúng một trong các giá trị: ${categories.map((c) => `"${c}"`).join(", ")}. Không chắc thì chọn "Khác".
  Gợi ý: đồ ăn, thức uống, gia vị -> "Ăn uống"; nước rửa chén, nước giặt, xà phòng, giấy vệ sinh, băng vệ sinh,
  túi rác, đồ vệ sinh nhà cửa -> "Đồ dùng chung" (nếu phòng có danh mục này).
- Viết tên món có dấu tiếng Việt, dễ đọc (sửa lỗi viết tắt rõ ràng, ví dụ "bvs" -> "Băng vệ sinh"), không bịa món không có.
- source: có dòng "Tiền chuyển khoản", "Chuyển khoản", "Thẻ", "QR", "Ví điện tử" -> "ACCOUNT";
  có dòng "Tiền mặt", "Tiền khách đưa", "Tiền thối lại" -> "CASH"; không thấy dòng nào như vậy -> "UNKNOWN".
- Không đọc được chữ nào hoặc không có món nào thì readable = false và items = [].`;

const systemPrompt = (categories) =>
  "Bạn trích xuất khoản chi từ hóa đơn hoặc lời nói của sinh viên ở trọ tại Việt Nam, " +
  "để nhập vào sổ quỹ chung của phòng.\n" +
  rules(categories);

// Gọi AI (Claude nếu có khóa, không thì Ollama) -> object đã kiểm tra cấu trúc
async function ask(content, categories, effort) {
  return clean(await askRaw(content, ExpenseSchema, systemPrompt(categories), effort), categories);
}

// Dùng chung cho mọi kiểu đọc: schema (zod) quy định kết quả, system là hướng dẫn cho AI
async function askRaw(content, schema, system, effort = "low") {
  return claudeEnabled() ? askClaude(content, schema, system, effort) : askLocal(content, schema, system);
}

// Ollama: chạy trên máy, ép trả JSON đúng cấu trúc schema
async function askLocal(content, schema, system) {
  const text = content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
  const images = content.filter((c) => c.type === "image").map((c) => c.source.data);
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      stream: false,
      think: false, // trả lời thẳng, nhanh hơn
      keep_alive: "30m", // giữ model trong bộ nhớ card đồ họa để lần sau nhanh
      format: z.toJSONSchema(schema),
      // 4096 đủ cho 1 ảnh và giữ model vừa trong card đồ họa; giới hạn độ dài để không chạy mãi
      options: { temperature: 0, num_ctx: 4096, num_predict: 2500 },
      messages: [
        { role: "system", content: system },
        { role: "user", content: text, ...(images.length ? { images } : {}) },
      ],
    }),
    signal: AbortSignal.timeout(180_000), // máy không có card rời có thể chậm
  });
  if (!res.ok) throw new Error(`Ollama trả lỗi ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  try {
    return schema.parse(JSON.parse(data.message?.content ?? ""));
  } catch {
    throw new Error("AI trên máy trả về kết quả không đúng định dạng");
  }
}

async function askClaude(content, schema, system, effort) {
  const response = await getClient().messages.parse(
    {
      model: MODEL,
      max_tokens: 8000,
      system,
      messages: [{ role: "user", content }],
      output_config: { effort, format: zodOutputFormat(schema) },
    },
    { timeout: 40_000 },
  );

  if (response.stop_reason === "refusal") throw new Error("AI từ chối xử lý nội dung này");
  const out = response.parsed_output;
  if (!out) throw new Error("AI trả về kết quả không đúng định dạng");
  return out;
}

// ---------- Phiếu thu tiền phòng của chủ nhà (tiền phòng, điện, nước, rác, wifi...) ----------
const RentItemSchema = z.object({
  name: z.string(), // VD "Tiền phòng", "Tiền điện", "Tiền nước", "Internet", "Rác"
  amount: z.number(), // số tiền của khoản (VND) — điện nước lấy THÀNH TIỀN chủ nhà đã tính
  variable: z.boolean(), // true = thay đổi theo tháng (điện, nước, gas); false = cố định
});
const RentBillSchema = z.object({
  items: z.array(RentItemSchema),
  total: z.number(), // tổng cộng ghi trên phiếu, 0 nếu không có
  readable: z.boolean(),
});

const RENT_SYSTEM = `Bạn đọc phiếu thu tiền phòng trọ (ảnh chụp tờ phiếu, hóa đơn chủ nhà hoặc tin nhắn Zalo) ở Việt Nam.
Quy tắc:
- Mọi số tiền là ĐỒNG VIỆT NAM, số nguyên. "3.500.000" hoặc "3tr5" = 3500000; "350k" = 350000.
- Liệt kê từng KHOẢN PHẢI TRẢ: tiền phòng/tiền nhà, tiền điện, tiền nước, internet/wifi, rác/vệ sinh, gửi xe, các phí khác.
- Điện, nước: chủ nhà đã tính sẵn, chỉ lấy THÀNH TIỀN của khoản đó (không lấy chỉ số công tơ, không lấy đơn giá).
- variable = true cho khoản thay đổi theo tháng (điện, nước, gas); false cho khoản cố định (tiền phòng, internet, rác, gửi xe...).
- Không đưa vào items: dòng tổng cộng, tên chủ nhà, số phòng, ngày tháng, số tài khoản, chỉ số công tơ, đơn giá.
- Tên khoản viết ngắn gọn, có dấu: "Tiền phòng", "Tiền điện", "Tiền nước", "Internet", "Phí vệ sinh"...
- total: tổng cộng ghi trên phiếu (0 nếu không có).
- Không đọc được thì readable = false và items = [].`;

// dataUrl ảnh phiếu thu -> { items: [{ name, amount, variable }], total, readable }
export async function aiReadRentBill(dataUrl) {
  const [, mediaType, data] = String(dataUrl).match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/) || [];
  if (!data) throw new Error("Ảnh phiếu thu không hợp lệ");
  const out = await askRaw(
    [
      { type: "image", source: { type: "base64", media_type: mediaType, data } },
      { type: "text", text: "Đây là phiếu thu tiền phòng tháng này. Hãy liệt kê các khoản theo quy tắc." },
    ],
    RentBillSchema,
    RENT_SYSTEM,
  );
  const money = (n) => (Number.isFinite(n) && n >= 0 && n <= 1_000_000_000 ? Math.round(n) : 0);
  const items = (out.items || [])
    .map((it) => {
      const name = String(it.name || "").trim().slice(0, 40);
      // Không tin hoàn toàn AI: điện, nước, gas luôn là khoản thay đổi theo tháng
      return { name, amount: money(it.amount), variable: Boolean(it.variable) || /điện|nước|gas/i.test(name) };
    })
    .filter((it) => it.name && it.amount > 0)
    .slice(0, 20);
  return { items, total: money(out.total) || null, readable: Boolean(out.readable) && items.length > 0 };
}

// Không tin hoàn toàn: chặn số âm, số quá lớn, danh mục lạ
function clean(out, categories) {
  // AI nhỏ hay đọc "37.000" thành số thập phân 37: giá hàng không có mức dưới 1.000đ, nên nhân lại 1.000
  const money = (n) => {
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000) return 0;
    return Math.round(n > 0 && n < 1000 ? n * 1000 : n);
  };
  const items = (out.items || [])
    .map((it) => {
      const amount = money(it.amount);
      let qty = Number.isInteger(it.qty) && it.qty > 0 && it.qty <= 1000 ? it.qty : 1;
      let unitPrice = money(it.unitPrice);
      let name = String(it.name || "").trim().slice(0, 100) || "Món chưa rõ tên";
      if (qty * unitPrice !== amount) {
        // Đơn giá lẻ (VD 3 × 40.667 = 122.000): giữ thành tiền, ghi số lượng vào tên
        if (qty > 1) name = `${name} (×${qty})`;
        qty = 1;
        unitPrice = amount;
      }
      return {
        name,
        qty,
        unit: qty > 1 ? String(it.unit || "").trim().slice(0, 20) : "",
        price: unitPrice,
        category: categories.includes(it.category) ? it.category : "Khác",
      };
    })
    .slice(0, 60);
  return {
    store: String(out.store || "").trim().slice(0, 100),
    date: /^\d{4}-\d{2}-\d{2}$/.test(out.date) ? out.date : "",
    source: out.source === "CASH" || out.source === "ACCOUNT" ? out.source : null,
    title: String(out.title || "").trim().slice(0, 100),
    items,
    discount: money(out.discount),
    total: money(out.total) || null,
    readable: Boolean(out.readable) && items.length > 0,
  };
}

// dataUrl: "data:image/jpeg;base64,..." -> { store, date, source, title, items, discount, total, readable }
export async function aiReadReceipt(dataUrl, categories) {
  const [, mediaType, data] = String(dataUrl).match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/) || [];
  if (!data) throw new Error("Ảnh hóa đơn không hợp lệ");
  const content = [
    { type: "image", source: { type: "base64", media_type: mediaType, data } },
    {
      type: "text",
      text:
        "Đây là ảnh một hóa đơn mua hàng. Hãy trích xuất các món theo quy tắc. " +
        "Tổng thành tiền các món trừ giảm giá phải khớp tổng in trên hóa đơn; chưa khớp thì xem lại món bị sót hoặc đọc sai số.",
    },
  ];
  const first = await ask(content, categories);
  if (!claudeEnabled() || gap(first) < 1000) return first;
  // Cộng các món không khớp tổng trên hóa đơn: đọc lại kỹ hơn một lần, lấy bản khớp hơn
  const second = await ask(content, categories, "medium").catch(() => first);
  return gap(second) < gap(first) ? second : first;
}

// Số tiền lệch giữa các món và tổng in trên hóa đơn
const gap = (r) => (r.total ? Math.abs(r.items.reduce((s, it) => s + it.qty * it.price, 0) - r.discount - r.total) : 0);

// Câu người dùng nói (đã chuyển thành chữ, có thể sai chính tả, không có dấu câu)
export async function aiParseSpeech(text, categories, today) {
  const out = await ask(
    [
      {
        type: "text",
        text:
          `Hôm nay là ${today}. Người dùng vừa nói (chữ do máy nghe chép lại, có thể sai chính tả, thiếu dấu câu, ` +
          `số có thể đọc bằng chữ như "hai mươi lăm nghìn"):\n"""${text}"""\n` +
          `Hãy trích xuất các khoản đã chi. "hôm qua"/"hôm kia" thì tính ra date; "tiền mặt" -> CASH, ` +
          `"chuyển khoản"/"tài khoản"/"quét mã" -> ACCOUNT; nơi mua (nếu có) ghi vào store.\n` +
          `Cách nói tiền: "chục" = 10 nghìn, "xị" = 100 nghìn, "củ" = 1 triệu, "trăm rưỡi" = 150 nghìn, ` +
          `"một triệu hai" = 1.200.000; số trần dưới 1000 ("rau 25") là nghìn đồng. ` +
          `"3 lon bia mỗi lon 15 nghìn" -> qty 3, unitPrice 15000; "3 lon bia 45 nghìn" -> thành tiền 45000.`,
      },
    ],
    categories,
  );
  // AI nhỏ hay tự lùi một ngày khi câu không nói ngày nào (thử 21/12/2026: 6/9 câu).
  // Câu không nhắc tới ngày thì là hôm nay; có nhắc ("hôm qua", "thứ bảy", "ngày 5") mới dùng ngày AI tính.
  return { ...out, date: speechDate(text, today, out.date) };
}

const MENTIONS_DAY = /(?<!\p{L})(?:qua|kia|kìa|trước|rồi|ngày|mùng|mồng|thứ|chủ nhật|tháng)(?!\p{L})/iu;
export function speechDate(text, today, aiDate) {
  if (!MENTIONS_DAY.test(String(text))) return today;
  // Ngày chi không thể ở tương lai
  return aiDate && aiDate <= today ? aiDate : today;
}
