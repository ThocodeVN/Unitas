import { useEffect, useRef } from "react";

// Tự tải lại dữ liệu để thấy thao tác của người khác trong phòng mà không cần tải lại trang:
//  - cứ `every` mili giây khi trang đang hiện (tab ẩn thì thôi, đỡ tốn pin và mạng)
//  - ngay khi quay lại tab / mở app lên (nếu đã quá 3 giây từ lần trước)
// paused: đang nhập form, mở hộp thoại... thì tạm dừng để không làm mất chữ đang gõ.
export default function useLiveRefresh(refresh, { paused = false, every = 15_000 } = {}) {
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  });

  useEffect(() => {
    if (paused) return undefined;
    let last = Date.now();
    const run = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      last = Date.now();
      latest.current();
    };
    const timer = window.setInterval(run, every);
    const onBack = () => {
      if (Date.now() - last > 3000) run();
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    window.addEventListener("online", onBack);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
      window.removeEventListener("online", onBack);
    };
  }, [paused, every]);
}
