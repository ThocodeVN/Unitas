import { useEffect, useState } from "react";
import { NavLink, useLocation, useNavigationType } from "react-router-dom";
import Icon from "./Icon";
import "../styles/bottomNav.css";

// Thanh tab cố định dưới màn hình (chỉ hiện trên điện thoại / máy tính bảng, xem bottomNav.css).
// 4 trang dùng nhiều nhất bấm một chạm; các trang còn lại nằm trong "Thêm" (mở menu bên).
const TABS = [
  { to: "/", label: "Tổng quan", icon: "home", end: true },
  { to: "/giao-dich", label: "Giao dịch", icon: "receipt" },
  { to: "/thanh-toan", label: "Thanh toán", icon: "wallet" },
  { to: "/viec-phong", label: "Việc phòng", icon: "task" },
];

const EDGE = 48; // cách đầu / cuối trang chừng này (px) thì hiện thanh
const MIN_SCROLL = 160; // trang ngắn, hầu như không phải lướt: luôn hiện

// true khi đang lướt ở giữa trang. Trang dài ra / ngắn lại (tải thêm dữ liệu) cũng tính lại.
function useMidPage() {
  const [mid, setMid] = useState(false);

  useEffect(() => {
    const check = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const y = window.scrollY;
      setMid(max >= MIN_SCROLL && y > EDGE && max - y > EDGE);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(document.body);
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
    };
  }, []);

  return mid;
}

export default function BottomNav({ onMore, moreOpen }) {
  const { pathname } = useLocation();
  const navType = useNavigationType();
  const midPage = useMidPage();

  // Sang trang khác thì về đầu trang (kẻo rơi vào giữa trang mới, không thấy thanh tab).
  // Bấm quay lại (POP) thì để trình duyệt tự khôi phục chỗ đang xem.
  useEffect(() => {
    if (navType !== "POP") window.scrollTo(0, 0);
  }, [pathname, navType]);

  const inTabs = TABS.some((t) => (t.end ? pathname === t.to : pathname.startsWith(t.to)));

  return (
    <nav className={`db-tabbar${midPage && !moreOpen ? " is-away" : ""}`} aria-label="Điều hướng nhanh">
      {TABS.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={!!t.end}
          className={({ isActive }) => `db-tab${isActive && !moreOpen ? " on" : ""}`}
        >
          <Icon name={t.icon} />
          <span>{t.label}</span>
        </NavLink>
      ))}
      <button
        type="button"
        className={`db-tab${moreOpen || !inTabs ? " on" : ""}`}
        aria-expanded={moreOpen}
        onClick={onMore}
      >
        <Icon name="menu" />
        <span>Thêm</span>
      </button>
    </nav>
  );
}
