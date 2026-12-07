import { useEffect, useRef } from "react";
import { getBill } from "../services/billApi";

// Phòng đã nối SePay (autoPay): chờ tiền về, app tự ghi nhận, không cần bấm gì
export function useAutoPaid(active, period, onPaid) {
  const latest = useRef(onPaid);
  useEffect(() => {
    latest.current = onPaid;
  });
  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    let start = null;
    const check = async () => {
      if (document.hidden) return; // đang ở app ngân hàng: quay lại thì kiểm tra ngay
      try {
        const { bill } = await getBill(period);
        const paid = bill.members.find((m) => m.isMe)?.paid ?? 0;
        if (!alive) return;
        if (start === null) start = paid;
        else if (paid > start) {
          alive = false;
          latest.current(bill, paid - start);
        }
      } catch {
        /* mất mạng: lần sau thử lại */
      }
    };
    check();
    const timer = window.setInterval(check, 5000);
    document.addEventListener("visibilitychange", check);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [active, period]);
}
