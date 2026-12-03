// Quy tắc mật khẩu mới (đăng ký, đổi, đặt lại). Theo NIST SP 800-63B:
// đủ dài, không quá phổ biến, không đoán được từ thông tin tài khoản.
// KHÔNG bắt buộc chữ hoa / số / ký tự đặc biệt và KHÔNG bắt đổi định kỳ.
// Bản giống hệt ở backend: backend/src/utils/passwordPolicy.js (sửa thì sửa cả hai; máy chủ là nơi kiểm tra cuối).
// Đăng nhập không dùng quy tắc này, để tài khoản cũ vẫn vào được.

export const PASSWORD_MIN = 8;
// bcrypt chỉ đọc 72 byte đầu; chữ có dấu chiếm 2–3 byte, nên chặn ở 64 ký tự cho chắc
export const PASSWORD_MAX = 64;

// Những mật khẩu bị dò đầu tiên (danh sách rò rỉ phổ biến + kiểu hay gặp ở Việt Nam)
const COMMON = new Set([
  "12345678", "123456789", "1234567890", "0123456789", "87654321", "11111111", "00000000",
  "88888888", "66666666", "12341234", "11223344", "12121212", "123123123", "147258369",
  "123456789a", "12345678a", "1234567a", "a12345678", "abc12345", "abcd1234", "abc123456",
  "password", "password1", "password123", "passw0rd", "p@ssw0rd", "p@ssword", "pass1234",
  "qwerty123", "qwertyui", "qwertyuiop", "asdfghjk", "asdf1234", "zxcvbnm1", "1qaz2wsx",
  "iloveyou", "iloveyou1", "sunshine", "princess", "football", "baseball", "superman",
  "welcome1", "welcome123", "letmein1", "admin123", "administrator", "trustno1", "dragon12",
  "matkhau", "matkhau1", "matkhau123", "matkhaumoi", "anhyeuem", "anhyeuem1", "emyeuanh",
  "yeuemnhieu", "toiyeuban", "vietnam1", "vietnam123", "hanoi123", "saigon123", "hcmute123",
  "unitas123", "unitas2026", "phongtro", "phongtro1", "phongtro123",
]);

// Bỏ dấu tiếng Việt, viết thường: để so tên với mật khẩu
const plain = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();

// 8 ký tự giống nhau, hoặc chuỗi liền như 12345678 / abcdefgh / 98765432
function isTrivial(p) {
  if (/^(.)\1+$/.test(p)) return true;
  let up = true;
  let down = true;
  for (let i = 1; i < p.length; i += 1) {
    const d = p.charCodeAt(i) - p.charCodeAt(i - 1);
    if (d !== 1) up = false;
    if (d !== -1) down = false;
  }
  return up || down;
}

/**
 * Trả về câu báo lỗi (tiếng Việt) nếu mật khẩu không đạt, hoặc "" nếu đạt.
 * info: { email, username, fullName } của tài khoản (có gì đưa nấy).
 */
export function passwordProblem(password, info = {}) {
  const p = String(password ?? "");
  if (p.length < PASSWORD_MIN) return `Mật khẩu tối thiểu ${PASSWORD_MIN} ký tự`;
  if (p.length > PASSWORD_MAX) return `Mật khẩu tối đa ${PASSWORD_MAX} ký tự`;

  const low = plain(p);
  const compact = low.replace(/[\s._\-@!#$%^&*]+/g, "");
  if (COMMON.has(low) || COMMON.has(compact) || isTrivial(low)) {
    return "Mật khẩu này quá phổ biến, rất dễ bị đoán. Hãy chọn mật khẩu khác";
  }

  // Không chứa tên đăng nhập, phần trước @ của email, họ tên viết liền hay tên gọi (từ cuối)
  const nameWords = plain(info.fullName).trim().split(/\s+/);
  const words = [
    info.username,
    String(info.email || "").split("@")[0],
    nameWords.join(""),
    nameWords[nameWords.length - 1],
    "unitas",
  ]
    .map(plain)
    .filter((w) => w && w.length >= 4);
  if (words.some((w) => compact.includes(w))) {
    return "Mật khẩu không được chứa tên, tên đăng nhập hoặc email của bạn";
  }
  return "";
}
