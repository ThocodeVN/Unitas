import mongoose from "mongoose";

// Một dòng = một điện thoại / trình duyệt đã bật thông báo của một người
const pushSubscriptionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    endpoint: { type: String, required: true, unique: true, maxlength: 1000 },
    keys: {
      p256dh: { type: String, required: true, maxlength: 200 },
      auth: { type: String, required: true, maxlength: 100 },
    },
  },
  { timestamps: true },
);

// Cặp khóa để máy chủ ký thông báo: tự tạo một lần rồi giữ nguyên (đổi khóa là mọi máy phải bật lại)
const pushKeySchema = new mongoose.Schema({
  _id: { type: String, default: "vapid" },
  publicKey: { type: String, required: true },
  privateKey: { type: String, required: true },
});

export const PushSubscription = mongoose.model("PushSubscription", pushSubscriptionSchema);
export const PushKey = mongoose.model("PushKey", pushKeySchema);
