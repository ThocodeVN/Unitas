// Đọc chữ trên ảnh hóa đơn NGAY TRÊN MÁY người dùng (tesseract.js), miễn phí.
// Trước đây đọc trên máy chủ Render gói Free: rất yếu nên chậm và dễ hết bộ nhớ.
// Lần đầu tải khoảng vài MB (bộ đọc + gói tiếng Việt), các lần sau dùng lại bản đã lưu.

const IDLE_MS = 90_000; // không quét nữa thì trả lại bộ nhớ cho điện thoại
let workerPromise = null;
let idleTimer = 0;

async function createReader() {
  const { createWorker } = await import("tesseract.js");
  return createWorker("vie", 1);
}

// Gọi trước khi người dùng chọn ảnh để lúc chọn xong là đọc được luôn
export function warmUpOcr() {
  workerPromise ||= createReader().catch((err) => {
    workerPromise = null;
    throw err;
  });
  clearTimeout(idleTimer);
  idleTimer = setTimeout(closeReader, IDLE_MS);
  return workerPromise;
}

function closeReader() {
  clearTimeout(idleTimer);
  workerPromise?.then((w) => w.terminate()).catch(() => {});
  workerPromise = null;
}

function loadImage(file) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Không mở được ảnh này"));
    el.src = url;
  }).finally(() => setTimeout(() => URL.revokeObjectURL(url), 5000));
}

// Làm rõ ảnh để đọc chữ: đưa về ~2000px, xám, và xóa bóng đổ.
// Xóa bóng: ước lượng độ sáng nền giấy ở từng ô nhỏ rồi chia cho nó, nên chỗ tối chỗ sáng đều thành nền trắng.
export async function prepareForOcr(file) {
  const img = await loadImage(file);
  const scale = Math.min(4, 2000 / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h);
  const px = data.data;

  const gray = new Float32Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = px[p] * 0.299 + px[p + 1] * 0.587 + px[p + 2] * 0.114;

  // Khử nhiễu hạt (ảnh chụp thiếu sáng): lấy trung bình 3×3 điểm
  const raw = gray.slice();
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      gray[i] =
        (raw[i - w - 1] + raw[i - w] + raw[i - w + 1] + raw[i - 1] + raw[i] + raw[i + 1] + raw[i + w - 1] + raw[i + w] + raw[i + w + 1]) / 9;
    }

  // Độ sáng nền của từng ô 40px = mức sáng của 15% điểm sáng nhất trong ô (chữ chỉ chiếm phần nhỏ)
  const CELL = 40;
  const gw = Math.ceil(w / CELL);
  const gh = Math.ceil(h / CELL);
  let bg = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const list = [];
      for (let y = gy * CELL; y < Math.min(h, (gy + 1) * CELL); y += 2)
        for (let x = gx * CELL; x < Math.min(w, (gx + 1) * CELL); x += 2) list.push(gray[y * w + x]);
      list.sort((a, b) => a - b);
      bg[gy * gw + gx] = list[Math.floor(list.length * 0.85)] || 255;
    }
  }
  const paper = [...bg].sort((a, b) => a - b)[Math.floor(bg.length * 0.95)];
  const floor = Math.max(24, paper * 0.22); // tối hơn mức này là mặt bàn, không phải giấy
  // Làm mượt giữa các ô
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(bg.length);
    for (let gy = 0; gy < gh; gy++)
      for (let gx = 0; gx < gw; gx++) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const xx = gx + dx;
            const yy = gy + dy;
            if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue;
            sum += bg[yy * gw + xx];
            n++;
          }
        next[gy * gw + gx] = sum / n;
      }
    bg = next;
  }
  const at = (x, y) => bg[Math.min(gh - 1, Math.max(0, y)) * gw + Math.min(gw - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) {
    const fy = y / CELL - 0.5;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = x / CELL - 0.5;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const base =
        (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
      const ratio = gray[y * w + x] / Math.max(24, base);
      const v = base < floor ? 255 : Math.max(0, Math.min(255, ((ratio - 0.35) / 0.55) * 255));
      const p = (y * w + x) * 4;
      px[p] = px[p + 1] = px[p + 2] = v;
    }
  }
  ctx.putImageData(data, 0, 0);
  return straighten(canvas).toDataURL("image/jpeg", 0.8);
}

// Xoay thẳng ảnh chụp nghiêng (tối đa 10 độ): góc nào làm các dòng chữ tách nhau rõ nhất là góc đúng
function straighten(canvas) {
  const k = 700 / Math.max(canvas.width, canvas.height);
  const small = document.createElement("canvas");
  const w = (small.width = Math.max(1, Math.round(canvas.width * k)));
  const h = (small.height = Math.max(1, Math.round(canvas.height * k)));
  const sctx = small.getContext("2d");
  sctx.drawImage(canvas, 0, 0, w, h);
  const px = sctx.getImageData(0, 0, w, h).data;
  const dots = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4] < 150) dots.push([x - w / 2, y - h / 2]);
  if (dots.length < 200) return canvas;
  const sharpness = (deg) => {
    const t = Math.tan((deg * Math.PI) / 180);
    const rows = new Float64Array(h * 2);
    for (const [x, y] of dots) rows[Math.round(y - x * t + h)] += 1;
    let sum = 0;
    for (let i = 1; i < rows.length; i++) sum += (rows[i] - rows[i - 1]) ** 2;
    return sum;
  };
  let angle = 0;
  let best = sharpness(0) * 1.05; // phải rõ hơn hẳn mới xoay
  for (let d = -10; d <= 10; d += 0.25) {
    const v = sharpness(d);
    if (v > best) {
      best = v;
      angle = d;
    }
  }
  if (Math.abs(angle) < 0.3) return canvas;
  const out = document.createElement("canvas");
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((-angle * Math.PI) / 180);
  ctx.drawImage(canvas, -out.width / 2, -out.height / 2);
  return out;
}

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] || 0;

// Ghép các chữ cùng hàng thành một dòng theo vị trí trên ảnh (hóa đơn có cột tên và cột tiền
// cách xa nhau, bộ đọc hay tách thành hai khối riêng). Ảnh chụp hơi nghiêng cũng ghép đúng.
function rowsFromBlocks(blocks) {
  const lines = (blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
  const words = lines
    .flatMap((l) => l.words)
    .filter((w) => w.text.trim() && w.confidence > 25)
    .map((w) => ({ text: w.text.trim(), x0: w.bbox.x0, x1: w.bbox.x1, y: (w.bbox.y0 + w.bbox.y1) / 2, h: w.bbox.y1 - w.bbox.y0 }));
  if (!words.length) return "";
  const slopes = lines
    .filter((l) => l.words.length > 1 && l.baseline && l.baseline.x1 - l.baseline.x0 > 120)
    .map((l) => (l.baseline.y1 - l.baseline.y0) / (l.baseline.x1 - l.baseline.x0))
    .filter((s) => Math.abs(s) < 0.2);
  const slope = median(slopes);
  for (const w of words) w.row = w.y - slope * ((w.x0 + w.x1) / 2);
  const height = median(words.map((w) => w.h)) || 20;
  words.sort((a, b) => a.row - b.row);
  const rows = [];
  for (const w of words) {
    const last = rows[rows.length - 1];
    if (last && w.row - last.y < height * 0.55) {
      last.words.push(w);
      last.y = last.words.reduce((s, x) => s + x.row, 0) / last.words.length;
    } else rows.push({ y: w.row, words: [w] });
  }
  return rows
    .map((r) =>
      r.words
        .sort((a, b) => a.x0 - b.x0)
        // Cách xa nhau (khác cột) thì để nhiều dấu cách, để "1   33.500" không dính thành một số
        .map((w, i, all) => (i && w.x0 - all[i - 1].x1 > height * 1.2 ? "   " : i ? " " : "") + w.text)
        .join(""),
    )
    .join("\n");
}

const withTimeout = (promise, ms) =>
  Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error("Đọc ảnh quá lâu")), ms))]);

// Ảnh đã làm rõ -> chữ. score(text): điểm 0..1 xem kết quả có hợp lý không; chưa tốt thì đọc lại kiểu khác và lấy bản tốt hơn.
export async function readImageText(dataUrl, score) {
  try {
    const worker = await withTimeout(warmUpOcr(), 45_000);
    let best = { text: "", points: -1 };
    // 6 = một khối chữ đều; 4 = một cột chữ dài ngắn khác nhau; 11 = chữ rải rác
    for (const mode of ["6", "4", "11"]) {
      await worker.setParameters({ tessedit_pageseg_mode: mode, preserve_interword_spaces: "1" });
      const { data } = await withTimeout(worker.recognize(dataUrl, {}, { text: true, blocks: true }), 45_000);
      const text = rowsFromBlocks(data.blocks) || data.text || "";
      const points = score ? score(text) : 1;
      if (points > best.points) best = { text, points };
      if (best.points >= 1) break;
    }
    warmUpOcr(); // tính lại thời gian nghỉ
    return best.text;
  } catch (err) {
    closeReader();
    throw err;
  }
}
