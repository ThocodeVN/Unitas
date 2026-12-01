import { useLocation } from "react-router-dom";
import { findTitle } from "../utils/nav";

export default function FeaturePlaceholder() {
  const { pathname } = useLocation();
  const title = findTitle(pathname);
  const description =
    title === "Thanh toán"
      ? "Khoản chung và khoản đóng sẽ được tập trung trong mục Thanh toán."
      : "Backend hiện chưa có dữ liệu và API cho mục này. Trang sẽ hiển thị thông tin thật khi mô-đun tương ứng được triển khai.";

  return (
    <section className="db-card db-placeholder">
      <span className="db-feature-kicker">Đang hoàn thiện</span>
      <h2>{title}</h2>
      <p className="db-card-copy">{description}</p>
    </section>
  );
}
