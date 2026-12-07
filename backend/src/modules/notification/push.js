import { generateVAPIDKeys, sendNotification } from "web-push";
import Notification from "./notificationModel.js";
import { PushKey, PushSubscription } from "./pushModel.js";

// Đẩy thông báo ra màn hình khóa điện thoại (Web Push).
// Máy chủ gửi tới dịch vụ của Apple / Google / Mozilla / Microsoft, dịch vụ đó báo cho điện thoại.

const MAX_DEVICES = 10; // số máy tối đa mỗi người

// Chỉ gửi tới các dịch vụ thông báo thật. Địa chỉ do trình duyệt gửi lên nên phải kiểm tra,
// nếu không kẻ xấu có thể bắt máy chủ gọi tới địa chỉ nội bộ bất kỳ.
const ALLOWED_HOST = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;
function validEndpoint(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username && ALLOWED_HOST.test(url.hostname);
  } catch {
    return false;
  }
}

let keysPromise = null;
function getKeys() {
  keysPromise ||= (async () => {
    const found = await PushKey.findById("vapid").lean();
    if (found) return found;
    // Hai máy chủ cùng tạo một lúc thì chỉ bản ghi đầu tiên được giữ
    await PushKey.updateOne({ _id: "vapid" }, { $setOnInsert: generateVAPIDKeys() }, { upsert: true }).catch((err) => {
      if (err.code !== 11000) throw err;
    });
    return PushKey.findById("vapid").lean();
  })().catch((err) => {
    keysPromise = null;
    throw err;
  });
  return keysPromise;
}

const subject = () => (process.env.CLIENT_URL?.startsWith("https://") ? process.env.CLIENT_URL : "https://unitas-ruddy.vercel.app");

// Gửi tới mọi máy của một người. Máy đã gỡ app hoặc tắt thông báo (404, 410) thì xóa khỏi danh sách.
async function sendToUser(userId, payload) {
  const devices = await PushSubscription.find({ user: userId }).lean();
  if (!devices.length) return 0;
  const keys = await getKeys();
  const body = JSON.stringify(payload);
  const results = await Promise.all(
    devices.map(async (d) => {
      try {
        await sendNotification({ endpoint: d.endpoint, keys: d.keys }, body, {
          vapidDetails: { subject: subject(), publicKey: keys.publicKey, privateKey: keys.privateKey },
          TTL: 24 * 3600, // máy tắt nguồn thì giữ lại tối đa 1 ngày
          urgency: "high",
          timeout: 10_000,
        });
        return 1;
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) await PushSubscription.deleteOne({ _id: d._id });
        else console.error("Không đẩy được thông báo:", err.statusCode || err.message);
        return 0;
      }
    }),
  );
  return results.reduce((a, b) => a + b, 0);
}

// Gọi sau khi ghi thông báo vào chuông. Chỉ đẩy tin cần chú ý:
// bỏ hoạt động thường ngày (quiet) và dòng "Bạn đã ..." (own). Không bao giờ ném lỗi.
export async function pushNotifications(docs) {
  try {
    await Promise.all(
      docs
        .filter((d) => !d.quiet && !d.own)
        .map(async (d) => {
          if (!(await PushSubscription.exists({ user: d.user }))) return;
          const unread = await Notification.countDocuments({ user: d.user, read: false });
          await sendToUser(d.user, { title: "Unitas", body: d.message, link: d.link || "/", unread });
        }),
    );
  } catch (err) {
    console.error("Không đẩy được thông báo:", err.message);
  }
}

// GET /api/notifications/push -> { publicKey }
export async function pushKey(req, res) {
  return res.json({ publicKey: (await getKeys()).publicKey });
}

// POST /api/notifications/push { endpoint, keys: { p256dh, auth } }
// Máy đổi người đăng nhập thì chuyển sang người mới, người cũ không nhận trên máy này nữa
export async function savePush(req, res) {
  const endpoint = String(req.body?.endpoint ?? "");
  const p256dh = String(req.body?.keys?.p256dh ?? "");
  const auth = String(req.body?.keys?.auth ?? "");
  if (!validEndpoint(endpoint) || endpoint.length > 1000 || !/^[\w-]{80,100}=*$/.test(p256dh) || !/^[\w-]{16,40}=*$/.test(auth)) {
    return res.status(400).json({ message: "Trình duyệt này chưa hỗ trợ nhận thông báo" });
  }
  await PushSubscription.updateOne({ endpoint }, { $set: { user: req.user._id, keys: { p256dh, auth } } }, { upsert: true });
  const extra = await PushSubscription.find({ user: req.user._id }).sort({ updatedAt: -1 }).skip(MAX_DEVICES).select("_id").lean();
  if (extra.length) await PushSubscription.deleteMany({ _id: { $in: extra.map((d) => d._id) } });
  return res.json({ ok: true });
}

// POST /api/notifications/push/remove { endpoint }
export async function removePush(req, res) {
  await PushSubscription.deleteOne({ endpoint: String(req.body?.endpoint ?? ""), user: req.user._id });
  return res.json({ ok: true });
}

// POST /api/notifications/push/test: gửi một tin thử tới các máy của chính mình
export async function testPush(req, res) {
  const unread = await Notification.countDocuments({ user: req.user._id, read: false });
  const sent = await sendToUser(req.user._id, { title: "Unitas", body: "Thông báo đã bật. Tin quan trọng của phòng sẽ hiện ở đây.", link: "/", unread });
  if (!sent) return res.status(502).json({ message: "Chưa gửi được thông báo thử. Hãy tắt rồi bật lại." });
  return res.json({ sent });
}
