// Tạo mã VietQR (chuẩn EMVCo của NAPAS 247) ngay trong trình duyệt, không cần dịch vụ ngoài.
// Quét bằng app của mọi ngân hàng Việt Nam: tự điền ngân hàng, số tài khoản, số tiền và nội dung.

// Giữ giống backend/src/utils/banks.js
export const BANKS = [
  { bin: "970436", code: "VCB", name: "Vietcombank" },
  { bin: "970415", code: "ICB", name: "VietinBank" },
  { bin: "970418", code: "BIDV", name: "BIDV" },
  { bin: "970405", code: "VBA", name: "Agribank" },
  { bin: "970407", code: "TCB", name: "Techcombank" },
  { bin: "970422", code: "MB", name: "MB Bank" },
  { bin: "970416", code: "ACB", name: "ACB" },
  { bin: "970432", code: "VPB", name: "VPBank" },
  { bin: "970423", code: "TPB", name: "TPBank" },
  { bin: "970403", code: "STB", name: "Sacombank" },
  { bin: "970437", code: "HDB", name: "HDBank" },
  { bin: "970441", code: "VIB", name: "VIB" },
  { bin: "970443", code: "SHB", name: "SHB" },
  { bin: "970426", code: "MSB", name: "MSB" },
  { bin: "970448", code: "OCB", name: "OCB" },
  { bin: "970440", code: "SEAB", name: "SeABank" },
  { bin: "970431", code: "EIB", name: "Eximbank" },
  { bin: "970449", code: "LPB", name: "LPBank" },
  { bin: "970428", code: "NAB", name: "Nam A Bank" },
  { bin: "970409", code: "BAB", name: "Bac A Bank" },
  { bin: "970425", code: "ABB", name: "ABBANK" },
  { bin: "970454", code: "BVB", name: "BVBank (Bản Việt)" },
  { bin: "970412", code: "PVCB", name: "PVcomBank" },
  { bin: "970452", code: "KLB", name: "KienlongBank" },
  { bin: "970419", code: "NCB", name: "NCB" },
  { bin: "970429", code: "SCB", name: "SCB" },
  { bin: "970427", code: "VAB", name: "VietABank" },
  { bin: "970433", code: "VIETBANK", name: "VietBank" },
  { bin: "970400", code: "SGICB", name: "Saigonbank" },
  { bin: "970430", code: "PGB", name: "PGBank" },
  { bin: "970438", code: "BVBANK", name: "BaoViet Bank" },
  { bin: "546034", code: "CAKE", name: "CAKE by VPBank" },
  { bin: "546035", code: "UBANK", name: "Ubank by VPBank" },
  { bin: "963388", code: "TIMO", name: "Timo" },
];

export const bankByBin = (bin) => BANKS.find((b) => b.bin === String(bin)) || null;

// Bỏ dấu tiếng Việt: nội dung chuyển khoản và tên chủ tài khoản chỉ nên có chữ không dấu
export const noAccent = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");

export const toHolderName = (value) =>
  noAccent(value).toUpperCase().replace(/[^A-Z ]/g, "").replace(/\s+/g, " ").trim();

// Nội dung chuyển khoản: không dấu, chỉ chữ số và khoảng trắng, tối đa 50 ký tự
export const toTransferNote = (value) =>
  noAccent(value).replace(/[^A-Za-z0-9 ]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);

// Nội dung chuyển khoản khi phòng đã nối SePay: mã riêng của người đóng.
// VietinBank chỉ báo cho SePay các giao dịch có nội dung bắt đầu bằng SEVQR.
// tag: "TIEN NHA" / "SINH HOAT" khi chỉ đóng một khoản (máy chủ đọc để ghi đúng khoản), đặt trước tên cho khỏi bị cắt
export const autoPayNote = (bank, payCode, username = "", tag = "") =>
  toTransferNote(`${String(bank?.bin) === "970415" ? "SEVQR " : ""}${payCode} ${tag} ${username}`);

// Một trường EMV: mã 2 số + độ dài 2 số + giá trị
const tlv = (id, value) => `${id}${String(value.length).padStart(2, "0")}${value}`;

// CRC16-CCITT (đa thức 0x1021, khởi tạo 0xFFFF) theo chuẩn EMVCo
function crc16(text) {
  let crc = 0xffff;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

// -> chuỗi để vẽ thành mã QR. amount (VND, số nguyên) và note là tùy chọn
export function buildVietQR({ bin, account, amount, note }) {
  const consumer = tlv("00", String(bin)) + tlv("01", String(account));
  const merchant = tlv("00", "A000000727") + tlv("01", consumer) + tlv("02", "QRIBFTTA");
  const money = Number.isInteger(amount) && amount > 0 ? tlv("54", String(amount)) : "";
  const info = note ? tlv("62", tlv("08", toTransferNote(note))) : "";
  const body =
    tlv("00", "01") +
    tlv("01", money ? "12" : "11") + // 12 = mã dùng một lần (có số tiền), 11 = mã tĩnh
    tlv("38", merchant) +
    tlv("53", "704") + // VND
    money +
    tlv("58", "VN") +
    info +
    "6304";
  return body + crc16(body);
}
