const BASE_URL = import.meta.env.VITE_API_URL || "/api";

async function request(method, path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    credentials: "include",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || "Không tải được thông báo");
    err.status = res.status;
    throw err;
  }
  return data;
}

// -> { notifications: [{ _id, type, message, link, read, createdAt, actor }], unread }
export const listNotifications = (limit = 20) =>
  request("GET", `/notifications?limit=${limit}`);

// -> { unread }
export const markRead = (id) => request("PATCH", `/notifications/${id}/read`);

export const markAllRead = () => request("POST", "/notifications/read-all");

// Ẩn / hiện hoạt động thường ngày của người khác trong chuông -> { showRoomActivity }
export const saveNotificationSettings = (showRoomActivity) =>
  fetch(`${BASE_URL}/notifications/settings`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ showRoomActivity }),
  }).then((r) => r.json());

// ---------- Thông báo đẩy ra điện thoại ----------
export const getPushKey = () => request("GET", "/notifications/push").then((d) => d.publicKey);
export const savePush = (subscription) => request("POST", "/notifications/push", subscription);
export const removePush = (endpoint) => request("POST", "/notifications/push/remove", { endpoint });
export const testPush = () => request("POST", "/notifications/push/test");
