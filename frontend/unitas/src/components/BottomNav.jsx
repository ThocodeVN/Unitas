import { NavLink, useLocation } from "react-router-dom";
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

export default function BottomNav({ onMore, moreOpen }) {
  const { pathname } = useLocation();
  const inTabs = TABS.some((t) => (t.end ? pathname === t.to : pathname.startsWith(t.to)));

  return (
    <nav className="db-tabbar" aria-label="Điều hướng nhanh">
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
