// Sao lưu toàn bộ database ra 1 file đã nén + mã hóa (AES-256-GCM).
//   MONGO_URI=... BACKUP_PASSPHRASE=... node scripts/backup.mjs [thư-mục-ra]
// Không có mật khẩu thì không giải mã được: giữ BACKUP_PASSPHRASE ở nơi an toàn (trình quản lý mật khẩu).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import mongoose from "mongoose";
import { encrypt } from "./backupCrypto.mjs";

const { MONGO_URI, BACKUP_PASSPHRASE } = process.env;
if (!MONGO_URI || !BACKUP_PASSPHRASE) {
  console.error("Thiếu MONGO_URI hoặc BACKUP_PASSPHRASE");
  process.exit(1);
}
const outDir = process.argv[2] || "backups";
const { EJSON } = mongoose.mongo.BSON;

await mongoose.connect(MONGO_URI);
const db = mongoose.connection.db;
const data = { database: db.databaseName, createdAt: new Date().toISOString(), collections: {} };
const indexes = {};
for (const { name, type } of await db.listCollections().toArray()) {
  if (type !== "collection" || name.startsWith("system.")) continue;
  data.collections[name] = await db.collection(name).find().toArray();
  indexes[name] = await db.collection(name).indexes();
  console.log(`${name}: ${data.collections[name].length} bản ghi`);
}
data.indexes = indexes;
await mongoose.disconnect();

const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
mkdirSync(outDir, { recursive: true });
const file = join(outDir, `unitas-${day}.backup`);
writeFileSync(file, encrypt(EJSON.stringify(data, { relaxed: false }), BACKUP_PASSPHRASE));
console.log(`Đã sao lưu: ${file}`);
