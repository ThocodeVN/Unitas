// Nén + mã hóa file sao lưu. Định dạng: "UNITASB1" | salt(16) | iv(12) | tag(16) | dữ liệu.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

const MAGIC = Buffer.from("UNITASB1");
const key = (pass, salt) => scryptSync(pass, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export function encrypt(text, pass) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(pass, salt), iv);
  const body = Buffer.concat([c.update(gzipSync(text)), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

export function decrypt(buf, pass) {
  if (!buf.subarray(0, 8).equals(MAGIC)) throw new Error("Không phải file sao lưu Unitas");
  const salt = buf.subarray(8, 24);
  const iv = buf.subarray(24, 36);
  const d = createDecipheriv("aes-256-gcm", key(pass, salt), iv);
  d.setAuthTag(buf.subarray(36, 52));
  try {
    return gunzipSync(Buffer.concat([d.update(buf.subarray(52)), d.final()])).toString("utf8");
  } catch {
    throw new Error("Sai mật khẩu hoặc file đã bị hỏng");
  }
}
