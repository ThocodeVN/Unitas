import { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import AuthLayout from "./components/AuthLayout";
import Login from "./pages/Login";
import Register from "./pages/Register";
import Home from "./pages/Home";

// Tải theo trang: mở tới trang nào mới tải code của trang đó (lần đầu vào app nhẹ hơn nhiều)
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const RoomSettings = lazy(() => import("./pages/RoomSettings"));
const CommonFund = lazy(() => import("./pages/CommonFund"));
const ViecPhong = lazy(() => import("./pages/ViecPhong"));
const ChiTieu = lazy(() => import("./pages/ChiTieu"));
const Payment = lazy(() => import("./pages/Payment"));
const Statistics = lazy(() => import("./pages/Statistics"));

const PageLoading = () => (
  <div className="db-page-loading" role="status" aria-live="polite">
    Đang tải…
  </div>
);

export default function App() {
  return (
    <Suspense fallback={<PageLoading />}>
    <Routes>
      {/* Đăng nhập / Đăng ký dùng chung khung AuthLayout (có hai tab) */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
      </Route>

      {/* Quên mật khẩu / Đặt lại mật khẩu: trang riêng, tự có bố cục hai nửa */}
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      {/* Công khai, không cần đăng nhập (Google yêu cầu link này) */}
      <Route path="/chinh-sach-rieng-tu" element={<PrivacyPolicy />} />

      <Route path="/" element={<Home />}>
        <Route index element={<Dashboard />} />
        <Route path="quy-chung" element={<CommonFund />} />
        <Route path="thanh-toan" element={<Payment />} />
        <Route path="khoan-chung" element={<Navigate to="/thanh-toan" replace />} />
        <Route path="khoan-dong" element={<Navigate to="/thanh-toan" replace />} />
        <Route path="giao-dich" element={<ChiTieu />} />
        <Route path="chi-tieu" element={<Navigate to="/giao-dich" replace />} />
        <Route path="thong-ke" element={<Statistics />} />
        <Route path="viec-phong" element={<ViecPhong />} />
        <Route path="thanh-vien" element={<Navigate to="/cai-dat" replace />} />
        <Route path="cai-dat" element={<RoomSettings />} />
      </Route>
      {/* Đường dẫn sai: về Tổng quan (chưa đăng nhập thì Tổng quan tự chuyển sang trang đăng nhập) */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  );
}
