import { createHash, createHmac } from "node:crypto";
import Room from "../room/roomModel.js";
import SePayBankTransaction from "./sepayBankTransactionModel.js";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const hashAccountNumber = (value) =>
  createHmac("sha256", process.env.JWT_SECRET).update(value).digest("hex");

function getWebhookUrl(req) {
  const override = process.env.SEPAY_WEBHOOK_URL?.trim().replace(/\/+$/, "");
  if (override) return override;

  let base = process.env.PUBLIC_API_URL?.trim().replace(/\/+$/, "");
  if (base) {
    if (!/\/api$/i.test(base)) base += "/api";
    return `${base}/webhooks/sepay/transactions`;
  }

  return `${req.protocol}://${req.get("host")}/api/webhooks/sepay/transactions`;
}

function serializeStatus(room, webhookUrl, transactions = []) {
  const link = room.sepayWebhook || {};
  return {
    status: link.status || "NOT_CONNECTED",
    webhookUrl,
    gateway: link.gateway || "",
    accountLast4: link.accountLast4 || "",
    currentBalance: Number.isFinite(link.currentBalance) ? link.currentBalance : null,
    balanceUpdatedAt: link.balanceUpdatedAt || null,
    verifiedAt: link.verifiedAt || null,
    connectedAt: link.connectedAt || null,
    lastWebhookAt: link.lastWebhookAt || null,
    lastWebhookWarning: link.lastWebhookWarning || "",
    transactions: transactions.map((item) => ({
      id: item._id,
      direction: item.direction,
      amount: item.amount,
      balanceAfter: item.balanceAfter,
      gateway: item.gateway,
      accountLast4: item.accountLast4,
      transactionDate: item.transactionDate,
      content: item.content,
      referenceCode: item.referenceCode,
    })),
  };
}

function requireTreasurer(req, res) {
  if (!req.user.roomJoined) {
    res.status(404).json({ message: "Bạn chưa ở trong phòng nào" });
    return false;
  }
  if (req.user.roleInRoom !== "TREASURER") {
    res.status(403).json({ message: "Chỉ thủ quỹ mới được quản lý liên kết ngân hàng" });
    return false;
  }
  return true;
}

export async function getSePayWebhookStatus(req, res) {
  if (!requireTreasurer(req, res)) return;
  const room = await Room.findById(req.user.roomJoined).select("sepayWebhook");
  if (!room) return res.status(404).json({ message: "Không tìm thấy phòng" });

  const link = room.sepayWebhook || {};
  const query = { room: room._id };
  if (link.accountNumberHash) query.accountNumberHash = link.accountNumberHash;
  else query._id = null;
  const transactions = await SePayBankTransaction.find(query)
    .sort({ transactionDate: -1, _id: -1 })
    .limit(20)
    .lean();

  return res.json({ bankLink: serializeStatus(room, getWebhookUrl(req), transactions) });
}

export async function saveSePayWebhookKey(req, res) {
  if (!requireTreasurer(req, res)) return;

  const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
  if (apiKey.length < 16 || apiKey.length > 1000 || /[\r\n]/.test(apiKey)) {
    return res.status(400).json({ message: "Hãy nhập API Key hợp lệ do SePay cấp" });
  }

  const room = await Room.findById(req.user.roomJoined).select("+sepayWebhook.apiKeyHash sepayWebhook");
  if (!room) return res.status(404).json({ message: "Không tìm thấy phòng" });

  const link = room.sepayWebhook || {};
  link.apiKeyHash = hash(apiKey);
  link.status = "PENDING";
  link.verifiedAt = null;
  link.connectedAt = null;
  link.lastWebhookAt = null;
  link.accountNumberHash = null;
  link.accountLast4 = "";
  link.gateway = "";
  link.currentBalance = null;
  link.balanceUpdatedAt = null;
  link.lastWebhookWarning = "";
  room.sepayWebhook = link;

  try {
    await room.save();
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({ message: "API Key này đã được liên kết với một phòng khác" });
    }
    throw error;
  }

  return res.json({ bankLink: serializeStatus(room, getWebhookUrl(req)) });
}

export async function disconnectSePayWebhook(req, res) {
  if (!requireTreasurer(req, res)) return;
  const room = await Room.findById(req.user.roomJoined).select("sepayWebhook");
  if (!room) return res.status(404).json({ message: "Không tìm thấy phòng" });

  await Room.updateOne(
    { _id: room._id },
    {
      $unset: { "sepayWebhook.apiKeyHash": 1 },
      $set: {
        "sepayWebhook.status": "NOT_CONNECTED",
        "sepayWebhook.verifiedAt": null,
        "sepayWebhook.connectedAt": null,
        "sepayWebhook.lastWebhookAt": null,
        "sepayWebhook.accountNumberHash": null,
        "sepayWebhook.accountLast4": "",
        "sepayWebhook.gateway": "",
        "sepayWebhook.currentBalance": null,
        "sepayWebhook.balanceUpdatedAt": null,
        "sepayWebhook.lastWebhookWarning": "",
      },
    },
  );
  const disconnected = await Room.findById(room._id).select("sepayWebhook");
  return res.json({ bankLink: serializeStatus(disconnected, getWebhookUrl(req)) });
}

function readWebhookKey(req) {
  const authorization = req.get("authorization") || "";
  const match = authorization.match(/^Apikey\s+(.+)$/i);
  const key = match?.[1]?.trim();
  return key && key.length <= 1000 && !/[\r\n]/.test(key) ? key : "";
}

export async function receiveSePayWebhook(req, res) {
  const apiKey = readWebhookKey(req);
  if (!apiKey) return res.status(401).json({ success: false, message: "Unauthorized" });

  const room = await Room.findOne({ "sepayWebhook.apiKeyHash": hash(apiKey) })
    .select("+sepayWebhook.apiKeyHash sepayWebhook");
  if (!room) return res.status(401).json({ success: false, message: "Unauthorized" });

  const payload = req.body;
  const sepayId = String(payload?.id ?? "").trim();
  if (!/^\d{1,30}$/.test(sepayId)) {
    return res.status(400).json({ success: false, message: "Invalid transaction id" });
  }

  const now = new Date();
  const link = room.sepayWebhook || {};

  // SePay gửi id=0 khi bấm “Gửi thử”. Xác nhận API Key nhưng không lưu số liệu mẫu.
  if (sepayId === "0") {
    link.status = "CONNECTED";
    link.verifiedAt = now;
    link.connectedAt = link.connectedAt || now;
    link.lastWebhookAt = now;
    link.lastWebhookWarning = "";
    room.sepayWebhook = link;
    await room.save();
    return res.status(200).json({ success: true });
  }

  const accountNumber = String(payload?.accountNumber ?? "").trim();
  const transferType = String(payload?.transferType ?? "").toLowerCase();
  const amount = Number(payload?.transferAmount);
  const transactionDate = new Date(payload?.transactionDate);
  const balanceAfter = Number(payload?.accumulated);
  const gateway = String(payload?.gateway ?? "").trim().slice(0, 100);

  if (
    !accountNumber || accountNumber.length > 64 ||
    !["in", "out"].includes(transferType) ||
    !Number.isSafeInteger(amount) || amount < 1 || amount > 1_000_000_000_000 ||
    Number.isNaN(transactionDate.getTime())
  ) {
    return res.status(400).json({ success: false, message: "Invalid transaction payload" });
  }

  const accountNumberHash = hashAccountNumber(accountNumber);
  if (link.accountNumberHash && link.accountNumberHash !== accountNumberHash) {
    await Room.updateOne(
      { _id: room._id, "sepayWebhook.apiKeyHash": hash(apiKey) },
      { $set: { "sepayWebhook.lastWebhookAt": now, "sepayWebhook.lastWebhookWarning": "Webhook nhận được từ tài khoản khác với tài khoản đang theo dõi. Hãy kiểm tra cấu hình tài khoản trong SePay." } },
    );
    return res.status(200).json({ success: true, ignored: true });
  }

  const numericBalance = Number.isFinite(balanceAfter) && balanceAfter >= 0 ? balanceAfter : null;
  const accountLast4 = accountNumber.slice(-4);
  const claimed = await Room.updateOne(
    {
      _id: room._id,
      "sepayWebhook.apiKeyHash": hash(apiKey),
      $or: [
        { "sepayWebhook.accountNumberHash": { $exists: false } },
        { "sepayWebhook.accountNumberHash": null },
        { "sepayWebhook.accountNumberHash": accountNumberHash },
      ],
    },
    {
      $set: {
        "sepayWebhook.status": "CONNECTED",
        "sepayWebhook.connectedAt": link.connectedAt || now,
        "sepayWebhook.verifiedAt": link.verifiedAt || now,
        "sepayWebhook.lastWebhookAt": now,
        "sepayWebhook.accountNumberHash": accountNumberHash,
        "sepayWebhook.accountLast4": accountLast4,
        "sepayWebhook.gateway": gateway,
        "sepayWebhook.lastWebhookWarning": "",
      },
    },
  );

  if (!claimed.matchedCount) {
    await Room.updateOne(
      { _id: room._id, "sepayWebhook.apiKeyHash": hash(apiKey) },
      { $set: { "sepayWebhook.lastWebhookAt": now, "sepayWebhook.lastWebhookWarning": "Webhook nhận được từ tài khoản khác với tài khoản đang theo dõi. Hãy kiểm tra cấu hình tài khoản trong SePay." } },
    );
    return res.status(200).json({ success: true, ignored: true });
  }

  try {
    await SePayBankTransaction.create({
      room: room._id,
      sepayId,
      accountNumberHash,
      accountLast4,
      gateway,
      direction: transferType === "in" ? "IN" : "OUT",
      amount,
      balanceAfter: numericBalance,
      transactionDate,
      content: String(payload?.transferContent ?? "").slice(0, 500),
      referenceCode: String(payload?.referenceCode ?? "").slice(0, 160),
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }

  const balanceFilter = {
    _id: room._id,
    "sepayWebhook.apiKeyHash": hash(apiKey),
    $or: [
      { "sepayWebhook.balanceUpdatedAt": { $exists: false } },
      { "sepayWebhook.balanceUpdatedAt": null },
      { "sepayWebhook.balanceUpdatedAt": { $lte: transactionDate } },
    ],
  };
  const balanceUpdate = {
    $set: { "sepayWebhook.lastWebhookAt": now },
  };
  // SePay có thể trả accumulated=0 nếu ngân hàng không cung cấp số dư.
  if (numericBalance !== null && numericBalance > 0) {
    balanceUpdate.$set["sepayWebhook.currentBalance"] = numericBalance;
    balanceUpdate.$set["sepayWebhook.balanceUpdatedAt"] = transactionDate;
  }
  await Room.updateOne(balanceFilter, balanceUpdate);

  return res.status(200).json({ success: true });
}
