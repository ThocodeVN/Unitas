// Tên gọi ngắn cho lời chào / nhãn nhỏ.
// Họ tên thật ("Nguyễn Thanh Phương") -> lấy tên ("Phương").
// Biệt danh ("Tí quạo", "Tí cô nương", "Tộc trưởng Phương") -> giữ nguyên, chỉ viết hoa chữ đầu.
const SURNAMES = new Set(
  [
    "nguyễn", "trần", "lê", "phạm", "hoàng", "huỳnh", "phan", "vũ", "võ", "đặng", "bùi", "đỗ",
    "hồ", "ngô", "dương", "lý", "lương", "đinh", "trịnh", "đoàn", "mai", "cao", "tô", "lâm",
    "hà", "tạ", "châu", "quách", "thái", "trương", "lưu", "văn", "kiều", "tăng", "la", "từ",
    "đào", "triệu", "phùng", "khổng", "mạc", "tôn", "nghiêm", "lã", "lò", "vương", "chu", "giang",
    "hứa", "kim", "thân", "doãn", "tiêu", "khúc", "âu", "đàm", "quan", "ông", "thạch", "trịnh",
  ].map((s) => s.normalize("NFC")),
);

const capFirst = (s) => (s ? s.charAt(0).toLocaleUpperCase("vi") + s.slice(1) : s);

export function callName(fullName, fallback = "bạn") {
  const words = String(fullName ?? "").normalize("NFC").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return fallback;
  const isRealName = words.length >= 2 && SURNAMES.has(words[0].toLocaleLowerCase("vi"));
  return capFirst(isRealName ? words.at(-1) : words.join(" "));
}
