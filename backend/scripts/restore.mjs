// Khôi phục từ file sao lưu.
//   Chỉ xem / xuất JSON:   BACKUP_PASSPHRASE=... node scripts/restore.mjs <file> --json out.json
//   Nạp vào database:      MONGO_URI=... BACKUP_PASSPHRASE=... node scripts/restore.mjs <file> --yes
// Khi nạp, các collection có trong file sẽ bị XÓA rồi ghi lại theo file. Nên nạp thử vào 1 database
// trống trước (đổi tên database trong MONGO_URI), kiểm tra xong mới nạp vào database thật.
import { readFileSync, writeFileSync } from "node:fs";
import mongoose from "mongoose";
import { decrypt } from "./backupCrypto.mjs";

const [file, flag, out] = process.argv.slice(2);
const { MONGO_URI, BACKUP_PASSPHRASE } = process.env;
if (!file || !BACKUP_PASSPHRASE || !["--json", "--yes"].includes(flag)) {
  console.error("Cách dùng: node scripts/restore.mjs <file> --json <out.json> | --yes  (cần BACKUP_PASSPHRASE)");
  process.exit(1);
}
const { EJSON } = mongoose.mongo.BSON;
let text;
try {
  text = decrypt(readFileSync(file), BACKUP_PASSPHRASE);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const data = EJSON.parse(text, { relaxed: false });
console.log(`File sao lưu lúc ${data.createdAt}, database "${data.database}"`);

if (flag === "--json") {
  writeFileSync(out || "backup.json", JSON.stringify(JSON.parse(text), null, 2));
  console.log(`Đã xuất ra ${out || "backup.json"}`);
  process.exit(0);
}

if (!MONGO_URI) {
  console.error("Thiếu MONGO_URI");
  process.exit(1);
}
await mongoose.connect(MONGO_URI);
const db = mongoose.connection.db;
console.log(`Nạp vào database "${db.databaseName}"`);
for (const [name, docs] of Object.entries(data.collections)) {
  const col = db.collection(name);
  await col.deleteMany({});
  if (docs.length) await col.insertMany(docs, { ordered: false });
  for (const ix of data.indexes?.[name] || []) {
    if (ix.name === "_id_") continue;
    const { key, v: _v, ns: _ns, ...opts } = ix; // bỏ v, ns: MongoDB tự đặt
    await col.createIndex(key, opts).catch((e) => console.warn(`  index ${ix.name}: ${e.message}`));
  }
  console.log(`${name}: ${docs.length} bản ghi`);
}
await mongoose.disconnect();
console.log("Khôi phục xong");
