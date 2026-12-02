import crypto from "node:crypto";

// Lưu ảnh hóa đơn lên Cloudinary (gói miễn phí ~25 GB) thay vì nhét vào MongoDB.
// Bật bằng biến môi trường CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>
// (lấy ở trang Dashboard của Cloudinary). Không có biến này thì ảnh vẫn lưu trong MongoDB như cũ,
// nên app chạy bình thường trong lúc chưa tạo tài khoản.

function config() {
  const raw = process.env.CLOUDINARY_URL || "";
  const m = raw.match(/^cloudinary:\/\/([^:]+):([^@]+)@([\w-]+)/);
  return m ? { apiKey: m[1], apiSecret: m[2], cloud: m[3] } : null;
}

export const storageEnabled = () => Boolean(config());

// URL ảnh đã lưu trên Cloudinary của chính app (được phép gửi lại khi sửa khoản chi)
export function isStoredUrl(value) {
  const c = config();
  return Boolean(c) && typeof value === "string" && value.startsWith(`https://res.cloudinary.com/${c.cloud}/image/upload/`);
}

// Chữ ký theo quy định của Cloudinary: sha1("param1=a&param2=b" + api_secret), tham số xếp theo tên
export function signParams(params, apiSecret) {
  const text = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return crypto.createHash("sha1").update(text + apiSecret).digest("hex");
}

// dataUrl ("data:image/jpeg;base64,...") -> URL ảnh trên Cloudinary.
// Lỗi (mất mạng, sai khóa...) thì trả lại chính dataUrl để vẫn lưu được khoản chi.
export async function storeReceipt(dataUrl, roomId) {
  const c = config();
  if (!c || !String(dataUrl).startsWith("data:image/")) return dataUrl;
  const params = { folder: `unitas/${roomId}`, timestamp: Math.floor(Date.now() / 1000) };
  const body = new URLSearchParams({
    ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
    file: dataUrl,
    api_key: c.apiKey,
    signature: signParams(params, c.apiSecret),
  });
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${c.cloud}/image/upload`, {
      method: "POST",
      body,
      signal: AbortSignal.timeout(30_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.secure_url) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return data.secure_url;
  } catch (err) {
    console.error("Không tải được ảnh hóa đơn lên Cloudinary, lưu tạm trong MongoDB:", err.message);
    return dataUrl;
  }
}
