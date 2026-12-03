// Cài Unitas ra màn hình chính như app (PWA).
// - Android / máy tính (Chrome, Edge...): trình duyệt bắn sự kiện "beforeinstallprompt",
//   giữ lại để bấm nút "Cài app" thì hiện hộp cài đặt của trình duyệt.
// - iPhone / iPad: Safari không có sự kiện này, phải tự vào Chia sẻ -> Thêm vào MH chính,
//   nên chỉ hiện hướng dẫn.

let deferred = null;
const listeners = new Set();
const emit = () => listeners.forEach((fn) => fn());

export function initPwa() {
  if (typeof window === "undefined") return;

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // tự hiện nút của mình thay cho thanh mặc định
    deferred = e;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    emit();
  });

  // Deploy bản mới xong, file code cũ bị xóa: trang đang mở tải trang con sẽ lỗi -> tải lại 1 lần
  window.addEventListener("vite:preloadError", (e) => {
    const KEY = "unitas-reloaded-at";
    const last = Number(sessionStorage.getItem(KEY)) || 0;
    if (Date.now() - last > 10_000) {
      e.preventDefault();
      sessionStorage.setItem(KEY, String(Date.now()));
      window.location.reload();
    }
  });

  // Chỉ bản build mới đăng ký (lúc chạy `npm run dev` không có service worker, tránh lưu nhầm code cũ)
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {});
    });
  }
}

export function subscribeInstall(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Đang mở dạng app đã cài (không có thanh địa chỉ)
export const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;

const ua = () => window.navigator.userAgent || "";
// iPadOS 13+ tự xưng là Mac: nhận ra nhờ màn hình cảm ứng
export const isIos = () =>
  /iPhone|iPad|iPod/.test(ua()) || (/Macintosh/.test(ua()) && navigator.maxTouchPoints > 1);

// "prompt": có hộp cài của trình duyệt | "ios": cần hướng dẫn thủ công | null: không cần / không cài được
export function installMode() {
  if (isStandalone()) return null;
  if (deferred) return "prompt";
  if (isIos()) return "ios";
  return null;
}

// Hiện hộp cài đặt của trình duyệt. Trả về true nếu người dùng đồng ý cài.
export async function promptInstall() {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  e.prompt();
  const { outcome } = await e.userChoice;
  emit();
  return outcome === "accepted";
}
