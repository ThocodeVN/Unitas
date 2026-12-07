import crypto from "node:crypto";

// Mã chuyển khoản riêng của mỗi người trong mỗi phòng, VD "UNT7K2M9QXA".
// Tính từ id nên không cần lưu. Chỉ chữ và số: ngân hàng có bỏ khoảng trắng hay dấu câu vẫn nhận ra.
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 32 ký tự, bỏ 0 1 I O cho khỏi nhầm
export function payCode(roomId, userId) {
  const hash = crypto.createHash("sha256").update(`${roomId}:${userId}`).digest();
  return `UNT${[...hash.subarray(0, 8)].map((b) => ALPHABET[b % 32]).join("")}`;
}

// Những người có mã nằm trong nội dung chuyển khoản
export function findPayers(content, roomId, userIds) {
  const text = String(content ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return userIds.filter((id) => text.includes(payCode(roomId, id)));
}
