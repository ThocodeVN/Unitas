import { getPushKey, savePush, removePush } from "../services/notificationApi";
import { isIos, isStandalone } from "./pwa";

// Thông báo đẩy ra màn hình khóa điện thoại (Web Push).
// iPhone: chỉ chạy khi đã thêm Unitas vào màn hình chính (iOS 16.4 trở lên) và mở từ biểu tượng đó.

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const toBytes = (base64) => {
  const raw = atob((base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

// Đăng ký service worker có thể chưa xong lúc mở app; bản `npm run dev` không có thì thôi
const registration = () =>
  Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => setTimeout(() => no(new Error("Ứng dụng chưa sẵn sàng, hãy tải lại trang rồi thử lại.")), 8000))]);

// "install": iPhone chưa cài ra màn hình chính | "unsupported" | "denied": đã chặn | "off" | "on"
export async function pushState() {
  if (!supported()) return isIos() && !isStandalone() ? "install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission !== "granted") return "off";
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ? "on" : "off";
}

async function subscribe() {
  const [reg, key] = await Promise.all([registration(), getPushKey()]);
  const options = { userVisibleOnly: true, applicationServerKey: toBytes(key) };
  let sub;
  try {
    sub = await reg.pushManager.subscribe(options);
  } catch (err) {
    // Đăng ký cũ dùng khóa khác: bỏ rồi đăng ký lại
    const old = await reg.pushManager.getSubscription();
    if (!old) throw err;
    await old.unsubscribe();
    sub = await reg.pushManager.subscribe(options);
  }
  await savePush(sub.toJSON());
}

// Phải gọi thẳng từ thao tác bấm (trình duyệt mới cho hỏi quyền)
export async function enablePush() {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return pushState();
  await subscribe();
  return "on";
}

// Bỏ đăng ký trên máy này (tắt, hoặc đăng xuất để người sau không nhận nhầm)
export async function disablePush() {
  if (!supported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await removePush(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
}

// Mỗi lần mở app: đã bật rồi thì gửi lại đăng ký, phòng khi máy chủ hoặc điện thoại đổi địa chỉ nhận
let synced = false;
export async function syncPush() {
  if (synced) return;
  synced = true;
  if ((await pushState()) === "on") await subscribe();
}

// Số đỏ trên biểu tượng app
export function setBadge(count) {
  if (count > 0) navigator.setAppBadge?.(count)?.catch?.(() => {});
  else navigator.clearAppBadge?.()?.catch?.(() => {});
}
