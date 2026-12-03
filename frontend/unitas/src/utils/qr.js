// Thư viện qrcode chỉ được tải khi thật sự cần vẽ mã QR (không nằm trong file tải lúc mở app)
export async function toQrDataURL(text, options) {
  const mod = await import("qrcode");
  return (mod.default ?? mod).toDataURL(text, options);
}
