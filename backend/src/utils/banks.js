// Ngân hàng hỗ trợ chuyển khoản qua mã VietQR (NAPAS 247). bin = mã định danh ngân hàng.
// Giao diện có bản sao danh sách này ở frontend/unitas/src/utils/vietqr.js (giữ hai nơi giống nhau).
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

// Tên chủ tài khoản theo kiểu ngân hàng: IN HOA, không dấu (VD "NGUYEN VAN AN")
export const toHolderName = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toUpperCase()
    .replace(/[^A-Z ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

// Thông tin tài khoản đủ để tạo mã VietQR (null nếu người đó chưa thêm)
export function publicBank(bank) {
  const info = bankByBin(bank?.bin);
  if (!info || !bank?.account) return null;
  return { bin: info.bin, code: info.code, bankName: info.name, account: bank.account, holder: bank.holder || "" };
}
