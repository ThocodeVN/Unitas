import "dotenv/config";
import mongoose from "mongoose";
import app from "./src/app.js";
import { prepareMonthlyBills, sendDueReminders } from "./src/modules/finance/billController.js";
import { syncSepay } from "./src/modules/finance/sepay.js";
import { sendDutyReminders } from "./src/modules/duty/dutyController.js";

const PORT = process.env.PORT || 5000;

mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    console.log("Đã kết nối MongoDB");
    app.listen(PORT, () => console.log(`Server chạy tại cổng ${PORT}`));

    // Mỗi 30 phút (và lúc khởi động): đầu tháng tự tạo kỳ mới + nhắc thủ quỹ nhập điện nước,
    // nhắc hạn đóng tiền, và nhắc lịch trực (trước giờ + khi hết giờ chưa đánh dấu xong)
    const remind = () =>
      prepareMonthlyBills()
        .catch((err) => console.error("Lỗi tạo kỳ đầu tháng:", err.message))
        .then(() => sendDueReminders())
        .catch((err) => console.error("Lỗi gửi nhắc hạn:", err.message))
        .then(() => sendDutyReminders())
        .catch((err) => console.error("Lỗi nhắc lịch trực:", err.message))
        .then(() => syncSepay())
        .catch((err) => console.error("Lỗi quét SePay:", err.message));
    remind();
    setInterval(remind, 30 * 60 * 1000);
  })
  .catch((err) => {
    console.error("Lỗi kết nối DB:", err.message);
    process.exit(1);
  });
