import path from "node:path";
import { createWorker } from "tesseract.js";

// Đọc chữ trên ảnh hóa đơn bằng Tesseract (miễn phí, chạy ngay trên máy chủ).
// Chỉ dùng khi không có AI (xem aiParser.js) và máy người dùng không tự đọc được (xem frontend utils/ocr.js).
// Lần đầu sẽ tải gói tiếng Việt + tiếng Anh (vài MB) và lưu vào backend/.tesseract-cache,
// các lần sau dùng lại nên nhanh hơn.

const CACHE_DIR = path.resolve(process.cwd(), ".tesseract-cache");
const TIMEOUT_MS = 60_000;

let workerPromise = null;

function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const worker = await createWorker("vie", 1, {
        cachePath: CACHE_DIR,
        // Không có dòng này thì một ảnh hỏng làm sập cả máy chủ
        errorHandler: (err) => console.error("Tesseract:", err),
      });
      // 4 = một cột chữ, dòng dài ngắn khác nhau: hợp với hóa đơn
      await worker.setParameters({ tessedit_pageseg_mode: "4", preserve_interword_spaces: "1" });
      return worker;
    })().catch((err) => {
      workerPromise = null; // lần sau thử tạo lại
      throw err;
    });
  }
  return workerPromise;
}

const withTimeout = (promise, ms) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("Đọc hóa đơn quá lâu")), ms)),
  ]);

// dataUrl: "data:image/jpeg;base64,..." (nên là ảnh đã phóng to + làm rõ) -> chữ đọc được (nhiều dòng)
export async function readReceiptText(dataUrl) {
  const base64 = String(dataUrl).split(",")[1] || "";
  const image = Buffer.from(base64, "base64");
  const worker = await withTimeout(getWorker(), TIMEOUT_MS);
  try {
    const { data } = await withTimeout(worker.recognize(image), TIMEOUT_MS);
    return data.text || "";
  } catch (err) {
    // Bộ đọc có thể đang kẹt: bỏ đi, lần sau tạo cái mới
    workerPromise = null;
    worker.terminate().catch(() => {});
    throw err instanceof Error ? err : new Error(String(err));
  }
}
