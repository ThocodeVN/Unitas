import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import authRoutes from "./routes/authRoutes.js";
import roomRoutes from "./modules/room/roomRoutes.js";
import { protect } from "./middleware/auth.js";
import financeRoutes from "./modules/finance/financeRoutes.js";
import dutyRoutes from "./modules/duty/dutyRoutes.js";
import notificationRoutes from "./modules/notification/notificationRoutes.js";
import { rateLimit, securityHeaders } from "./middleware/security.js";
import { receiveSePayWebhook } from "./modules/finance/sepayWebhookController.js";

const app = express();

// Chạy sau proxy (Render, Railway...) thì lấy đúng IP người dùng để giới hạn số lần gọi.
// TRUST_PROXY = số lớp proxy đứng trước: chỉ Render = 1; Vercel chuyển tiếp /api sang Render = 2
// (đặt sai thì mọi người dùng bị tính chung một IP của Vercel và khóa lẫn nhau).
app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);
app.disable("x-powered-by"); // không lộ là Express
app.use(securityHeaders);

// Chỉ cho đúng địa chỉ web của mình (CLIENT_URL) gọi API kèm cookie.
// Không thêm địa chỉ khác "cho tiện": ai chiếm được địa chỉ đó sẽ đọc được dữ liệu của người đang đăng nhập.
app.use(
  cors({
    origin: process.env.CLIENT_URL,
    credentials: true,
  }),
);
// 2mb: ảnh hóa đơn đã thu nhỏ được gửi kèm khoản chi
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", message: "Unitas backend đang chạy" });
});

// Chống dò mật khẩu / spam email: giới hạn số lần thử theo IP
const MIN = 60 * 1000;
app.use("/api/auth/login", rateLimit({ windowMs: 15 * MIN, max: 10, message: "Bạn đăng nhập sai quá nhiều lần." }));
app.use("/api/auth/register/verify", rateLimit({ windowMs: 15 * MIN, max: 20, message: "Thử mã xác nhận quá nhiều lần." }));
app.use("/api/auth/register/resend", rateLimit({ windowMs: 15 * MIN, max: 6, message: "Gửi lại mã quá nhiều lần." }));
// app.post (không phải app.use): chỉ tính đúng đường dẫn này, không tính /register/verify, /register/resend
app.post("/api/auth/register", rateLimit({ windowMs: 60 * MIN, max: 10, message: "Đăng ký quá nhiều tài khoản." }));
app.use("/api/auth/forgot-password", rateLimit({ windowMs: 15 * MIN, max: 5, message: "Gửi yêu cầu đặt lại mật khẩu quá nhiều lần." }));
app.use("/api/auth/reset-password", rateLimit({ windowMs: 15 * MIN, max: 10, message: "Thử đặt lại mật khẩu quá nhiều lần." }));
app.use("/api/finance/receipts/scan", rateLimit({ windowMs: 10 * MIN, max: 30, message: "Quét hóa đơn quá nhiều lần." }));
app.use("/api/finance/speech/parse", rateLimit({ windowMs: 10 * MIN, max: 60, message: "Phân tích giọng nói quá nhiều lần." }));
// Endpoint công khai do SePay gọi; dùng giới hạn riêng trước limiter API chung.
app.post(
  "/api/webhooks/sepay/transactions",
  rateLimit({ windowMs: MIN, max: 600, message: "SePay gửi quá nhiều webhook." }),
  receiveSePayWebhook,
);
// Giới hạn chung cho mọi API (rộng, chỉ để chặn gọi dồn dập bất thường)
app.use("/api", rateLimit({ windowMs: MIN, max: 300, message: "Bạn thao tác quá nhanh." }));

app.use("/api/auth", authRoutes);
app.use("/api/rooms", protect, roomRoutes);
app.use("/api/finance", protect, financeRoutes);
app.use("/api/duties", protect, dutyRoutes);
app.use("/api/notifications", protect, notificationRoutes);

app.use((req, res) => {
  res.status(404).json({ message: "Không tìm thấy đường dẫn" });
});

app.use((err, req, res, next) => {
  // Lỗi do dữ liệu gửi lên (không phải lỗi máy chủ): báo rõ để người dùng biết cách sửa
  if (err.type === "entity.too.large") {
    return res.status(413).json({ message: "Ảnh hoặc dữ liệu gửi lên quá lớn. Hãy chụp lại hoặc chọn ảnh nhỏ hơn." });
  }
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Dữ liệu gửi lên không hợp lệ" });
  }
  console.error(err);
  res.status(500).json({ message: "Lỗi máy chủ" });
});

export default app;
