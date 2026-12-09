import { Link } from "react-router-dom";
import logoBlack from "../assets/unitas-logo-black.png";
import logoWhite from "../assets/unitas-logo-white.png";
import "../styles/legal.css";

// Trang công khai (không cần đăng nhập): Google yêu cầu link này để cho app đăng nhập Google / gửi mail ra "In production".
// Sửa nội dung: giữ đúng với những gì backend thật sự lưu và gửi đi (models/User.js, modules/finance/*).
const UPDATED = "09/12/2026";

const SECTIONS = [
  {
    title: "Unitas lưu những gì",
    items: [
      "Thông tin tài khoản: họ tên, email, tên đăng nhập, số điện thoại (nếu bạn nhập), ảnh đại diện. Mật khẩu chỉ lưu ở dạng đã băm, không ai đọc lại được.",
      "Khi đăng nhập bằng Google hoặc Facebook: Unitas chỉ nhận tên, email, ảnh đại diện và mã định danh tài khoản để nhận ra bạn lần sau. Unitas không đọc danh bạ, bài viết hay thư của bạn.",
      "Dữ liệu của phòng: các khoản đóng quỹ, tiền nhà, khoản chi, ảnh hóa đơn bạn chụp, lịch trực vệ sinh và thông báo trong phòng.",
      "Tài khoản nhận tiền (nếu bạn thêm): tên ngân hàng, số tài khoản, tên chủ tài khoản, để người khác quét mã QR chuyển tiền cho bạn. Unitas không giữ tiền và không xem được số dư của bạn.",
    ],
  },
  {
    title: "Dùng để làm gì",
    items: [
      "Cho bạn đăng nhập và cho các thành viên cùng phòng thấy thu chi chung.",
      "Gửi email cần thiết: mã xác nhận khi đăng ký và liên kết đặt lại mật khẩu. Unitas không gửi quảng cáo.",
      "Gửi thông báo trong app (và thông báo đẩy nếu bạn cho phép) về khoản cần đóng, khoản chi mới, lịch trực.",
    ],
  },
  {
    title: "Ai thấy dữ liệu của bạn",
    items: [
      "Chỉ các thành viên cùng phòng thấy tên, ảnh và các khoản thu chi của phòng. Người ngoài phòng không xem được.",
      "Unitas không bán, không cho thuê và không chia sẻ dữ liệu của bạn để quảng cáo.",
      "Một số dịch vụ giúp app chạy được: máy chủ và cơ sở dữ liệu (Render, MongoDB Atlas), nơi lưu ảnh hóa đơn (Cloudinary), gửi email (Gmail), và dịch vụ AI đọc hóa đơn khi bạn dùng tính năng quét. Nếu phòng bật tự xác nhận tiền, SePay gửi cho Unitas nội dung các giao dịch tiền vào tài khoản của thủ quỹ. Các dịch vụ này chỉ nhận phần dữ liệu cần cho việc của chúng.",
    ],
  },
  {
    title: "Quyền của bạn",
    items: [
      "Bạn sửa được thông tin cá nhân và tài khoản nhận tiền bất cứ lúc nào trong mục Hồ sơ.",
      "Muốn xóa tài khoản và dữ liệu cá nhân: trả lời bất kỳ email nào Unitas đã gửi cho bạn (ví dụ thư mã xác nhận), ghi rõ yêu cầu xóa. Yêu cầu được xử lý trong vòng 30 ngày. Các khoản thu chi chung đã ghi của phòng có thể được giữ lại ở dạng không kèm tên bạn để sổ sách của phòng không bị lệch.",
    ],
  },
  {
    title: "Bảo mật",
    items: [
      "Kết nối tới Unitas luôn được mã hóa (HTTPS). Mã xác nhận và liên kết đặt lại mật khẩu có hạn ngắn và chỉ dùng được một lần.",
    ],
  },
];

export default function PrivacyPolicy() {
  return (
    <main className="lg-page">
      <div className="lg-wrap">
        <Link to="/" className="lg-logo" aria-label="Về trang chủ Unitas">
          <img className="lg-logo-light" src={logoBlack} alt="Unitas" />
          <img className="lg-logo-dark" src={logoWhite} alt="" aria-hidden="true" />
        </Link>

        <article className="lg-card">
          <h1>Chính sách quyền riêng tư</h1>
          <p className="lg-meta">Cập nhật ngày {UPDATED}</p>
          <p className="lg-lead">
            Unitas là ứng dụng giúp các bạn ở chung phòng trọ quản lý quỹ chung, tiền nhà và lịch trực.
            Trang này nói rõ app lưu dữ liệu gì của bạn, dùng để làm gì và bạn có quyền gì.
          </p>

          {SECTIONS.map((s) => (
            <section key={s.title}>
              <h2>{s.title}</h2>
              <ul>
                {s.items.map((t) => <li key={t}>{t}</li>)}
              </ul>
            </section>
          ))}

          <section>
            <h2>Thay đổi chính sách</h2>
            <p>Khi chính sách thay đổi, ngày cập nhật ở đầu trang sẽ đổi theo. Bạn tiếp tục dùng Unitas nghĩa là đồng ý với bản mới.</p>
          </section>
        </article>

        <p className="lg-back"><Link to="/">← Về Unitas</Link></p>
      </div>
    </main>
  );
}
