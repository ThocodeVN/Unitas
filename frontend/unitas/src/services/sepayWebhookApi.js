const BASE_URL = import.meta.env.VITE_API_URL || "/api";

async function request(method, path, body, fallback) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.message || fallback);
    error.status = res.status;
    throw error;
  }
  return data;
}

export const getSePayWebhookStatus = () =>
  request("GET", "/finance/sepay-webhook", null, "Không tải được trạng thái liên kết SePay");

export const saveSePayWebhookKey = (apiKey) =>
  request("PUT", "/finance/sepay-webhook", { apiKey }, "Không lưu được API Key SePay");

export const disconnectSePayWebhook = () =>
  request("DELETE", "/finance/sepay-webhook", null, "Không ngắt được liên kết SePay");
