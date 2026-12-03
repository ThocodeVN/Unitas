// Service worker của Unitas: cho cài ra màn hình chính như app và mở nhanh hơn.
//
// Nguyên tắc:
// - KHÔNG lưu /api: số tiền, lịch trực... luôn lấy mới từ máy chủ, không bao giờ hiện số cũ.
// - Trang (index.html): lấy mạng trước, mất mạng mới dùng bản đã lưu -> deploy mới là thấy ngay.
// - /assets/*: tên file có mã băm, nội dung không bao giờ đổi -> lưu lại, lần sau mở tức thì.
// Đổi VERSION khi sửa file này để xóa bộ nhớ cũ.

const VERSION = "v1";
const SHELL = `unitas-shell-${VERSION}`;
const ASSETS = `unitas-assets-${VERSION}`;
const MAX_ASSETS = 80; // đủ cho vài bản deploy, cũ hơn thì xóa bớt

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(["/", "/manifest.webmanifest", "/icons/icon-192.png"]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_ASSETS; i++) await cache.delete(keys[i]);
}

// Trang: mạng trước, mất mạng thì bản đã lưu
async function page(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put("/", res.clone());
    return res;
  } catch {
    return (await cache.match("/")) || Response.error();
  }
}

// File build có mã băm: có sẵn thì dùng luôn
async function asset(request) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  // Vercel trả index.html cho file không còn tồn tại: không lưu nhầm trang HTML thành file JS/CSS
  if (res.ok && !(res.headers.get("content-type") || "").includes("text/html")) {
    await cache.put(request, res.clone());
    trim(cache);
  }
  return res;
}

// Biểu tượng, manifest: dùng bản đã lưu cho nhanh, đồng thời tải bản mới cho lần sau
async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request);
  const fresh = fetch(request)
    .then((res) => {
      if (res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(() => hit);
  return hit || fresh;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // dữ liệu: luôn đi thẳng máy chủ

  if (request.mode === "navigate") event.respondWith(page(request));
  else if (url.pathname.startsWith("/assets/")) event.respondWith(asset(request));
  else if (url.pathname.startsWith("/icons/") || url.pathname === "/manifest.webmanifest")
    event.respondWith(staleWhileRevalidate(request));
});
