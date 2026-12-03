// Giao diện Sáng / Tối / Theo máy.
// CSS đổi màu theo class "theme-dark" trên <html> (xem các khối `:root.theme-dark { ... }`).
// index.html gắn class này trước khi vẽ trang; file này dùng khi người dùng đổi lựa chọn.

const KEY = "unitas-theme";
const media = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null;

export const THEMES = [
  { value: "system", label: "Theo máy" },
  { value: "light", label: "Sáng" },
  { value: "dark", label: "Tối" },
];

export function getTheme() {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function apply(pref) {
  const dark = pref === "dark" || (pref === "system" && Boolean(media?.matches));
  document.documentElement.classList.toggle("theme-dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  // Màu thanh trạng thái điện thoại khi mở như app (khớp nền --db-bg)
  const bar = document.querySelector('meta[name="theme-color"]');
  if (bar) bar.content = dark ? "#0b0b0b" : "#f4f4f1";
}

export function setTheme(pref) {
  try {
    if (pref === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* trình duyệt chặn lưu: vẫn đổi cho lần xem này */
  }
  apply(pref);
}

// Đang "Theo máy" mà máy đổi sáng/tối thì đổi theo
media?.addEventListener("change", () => {
  if (getTheme() === "system") apply("system");
});
