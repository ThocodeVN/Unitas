import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Icon from "./Icon";
import { installMode, promptInstall, subscribeInstall } from "../utils/pwa";
import "../styles/pwa.css";

// "prompt" | "ios" | null (xem utils/pwa.js). Tự cập nhật khi trình duyệt báo cài được / đã cài.
export function useInstallMode() {
  return useSyncExternalStore(subscribeInstall, installMode, () => null);
}

const ShareIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v12M8 7l4-4 4 4" />
    <path d="M6 11H5v10h14V11h-1" />
  </svg>
);
const PlusBoxIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <rect x="4" y="4" width="16" height="16" rx="4" />
    <path d="M12 8v8M8 12h8" />
  </svg>
);

// Hướng dẫn cài trên iPhone / iPad (Safari không có nút cài tự động)
export function IosInstallGuide({ onClose }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Gắn vào khung .db-app (không phải trong thanh trên có backdrop-filter) để phủ kín màn hình và theo màu sáng/tối
  return createPortal(
    <div className="db-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="db-dialog pwa-guide" role="dialog" aria-modal="true" aria-labelledby="pwa-guide-title">
        <h3 id="pwa-guide-title" className="db-dialog-title">Cài Unitas lên iPhone</h3>
        <ol className="pwa-steps">
          <li>
            <span className="pwa-step-ico"><ShareIcon /></span>
            <span>Bấm nút <strong>Chia sẻ</strong> ở thanh dưới (hoặc trên) của Safari.</span>
          </li>
          <li>
            <span className="pwa-step-ico"><PlusBoxIcon /></span>
            <span>Kéo xuống, chọn <strong>Thêm vào MH chính</strong>.</span>
          </li>
          <li>
            <span className="pwa-step-ico pwa-step-ico--logo"><img src="/icons/icon-192.png" alt="" /></span>
            <span>Bấm <strong>Thêm</strong>. Biểu tượng Unitas sẽ nằm trên màn hình chính.</span>
          </li>
        </ol>
        <p className="pwa-note">Mở bằng Safari. Nếu đang mở trong Zalo hay Messenger, chọn “Mở bằng trình duyệt” trước.</p>
        <div className="db-dialog-actions">
          <button className="db-btn db-btn--sm" type="button" onClick={onClose}>Đã hiểu</button>
        </div>
      </div>
    </div>,
    document.querySelector(".db-app") || document.body,
  );
}

// Mở hộp cài của trình duyệt, hoặc hướng dẫn trên iPhone
export function useInstallAction() {
  const mode = useInstallMode();
  const [guide, setGuide] = useState(false);
  const install = () => (mode === "ios" ? setGuide(true) : promptInstall());
  const guideEl = guide ? <IosInstallGuide onClose={() => setGuide(false)} /> : null;
  return { mode, install, guideEl };
}

const HIDE_KEY = "unitas-install-hidden-at";
const HIDE_DAYS = 14;
const hiddenRecently = () => {
  try {
    return Date.now() - (Number(localStorage.getItem(HIDE_KEY)) || 0) < HIDE_DAYS * 864e5;
  } catch {
    return false;
  }
};
const touchScreen = () => window.matchMedia("(pointer: coarse)").matches;

// Thẻ nhỏ gợi ý cài app, chỉ hiện trên điện thoại / máy tính bảng. Ẩn thì 14 ngày sau mới hiện lại.
export function InstallBanner() {
  const { mode, install, guideEl } = useInstallAction();
  const [hidden, setHidden] = useState(() => hiddenRecently() || !touchScreen());

  if (guideEl) return guideEl;
  if (!mode || hidden) return null;

  const hide = () => {
    try {
      localStorage.setItem(HIDE_KEY, String(Date.now()));
    } catch {
      /* không lưu được thì chỉ ẩn lần này */
    }
    setHidden(true);
  };

  return (
    <div className="pwa-banner" role="region" aria-label="Cài ứng dụng">
      <img className="pwa-banner-logo" src="/icons/icon-192.png" alt="" />
      <div className="pwa-banner-text">
        <strong>Cài Unitas lên điện thoại</strong>
        <span>Mở nhanh từ màn hình chính, như một app.</span>
      </div>
      <button className="db-btn db-btn--sm" type="button" onClick={install}>
        {mode === "ios" ? "Xem cách cài" : "Cài app"}
      </button>
      <button className="pwa-banner-close" type="button" aria-label="Ẩn gợi ý cài app" onClick={hide}>
        <Icon name="close" />
      </button>
    </div>
  );
}

// Báo mất mạng: app vẫn mở được nhưng không lấy được số liệu mới
export function OfflineBanner() {
  const online = useSyncExternalStore(
    (fn) => {
      window.addEventListener("online", fn);
      window.addEventListener("offline", fn);
      return () => {
        window.removeEventListener("online", fn);
        window.removeEventListener("offline", fn);
      };
    },
    () => navigator.onLine,
    () => true,
  );
  if (online) return null;
  return (
    <div className="pwa-offline" role="status">
      Đang mất kết nối mạng. Số liệu có thể chưa cập nhật, thao tác sẽ không lưu được.
    </div>
  );
}
