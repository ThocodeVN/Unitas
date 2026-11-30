import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import authRoutes from "./routes/authRoutes.js";
import roomRoutes from "./modules/room/roomRoutes.js";
import { protect } from "./middleware/auth.js";
import financeRoutes from "./modules/finance/financeRoutes.js";
import dutyRoutes from "./modules/duty/dutyRoutes.js";
import notificationRoutes from "./modules/notification/notificationRoutes.js";

const app = express();

app.use(
  cors({
    origin: [process.env.CLIENT_URL, "https://unitas-sigma.vercel.app"],
    credentials: true,
  }),
);
// 2mb: ảnh hóa đơn đã thu nhỏ được gửi kèm khoản chi
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", message: "Unitas backend đang chạy" });
});

app.use("/api/auth", authRoutes);
app.use("/api/rooms", protect, roomRoutes);
app.use("/api/finance", protect, financeRoutes);
app.use("/api/duties", protect, dutyRoutes);
app.use("/api/notifications", protect, notificationRoutes);

app.use((req, res) => {
  res.status(404).json({ message: "Không tìm thấy đường dẫn" });
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ message: "Lỗi máy chủ" });
});

export default app;
