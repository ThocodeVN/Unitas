export const NAV = [
  { label: "Tổng quan", to: "/", icon: "home", end: true },
  {
    label: "Tài chính",
    icon: "wallet",
    children: [
      { label: "Quỹ chung", to: "/quy-chung" },
      { label: "Thanh toán", to: "/thanh-toan" },
      { label: "Giao dịch", to: "/giao-dich" },
      { label: "Thống kê", to: "/thong-ke" },
    ],
  },
  { label: "Việc phòng", to: "/viec-phong", icon: "task" },
  { label: "Thành viên", to: "/thanh-vien", icon: "users" },
  { label: "Cài đặt phòng", to: "/cai-dat", icon: "gear" },
];

// Trang không có trong menu nhưng cần tiêu đề (hồ sơ, đổi mật khẩu đã chuyển thành hộp thoại ở menu tài khoản)
const EXTRA = {};

export function findTitle(pathname) {
  if (EXTRA[pathname]) return EXTRA[pathname];
  for (const item of NAV) {
    if (item.to && (item.end ? pathname === item.to : pathname.startsWith(item.to))) {
      return item.label;
    }
    for (const child of item.children || []) {
      if (pathname.startsWith(child.to)) return child.label;
    }
  }
  return "Unitas";
}
