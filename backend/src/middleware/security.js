// Bảo mật cơ bản, không cần thư viện ngoài.

// Header an toàn cho mọi phản hồi API
export function securityHeaders(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff"); // không đoán kiểu file
  res.setHeader("X-Frame-Options", "DENY"); // không cho nhúng API vào iframe
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  next();
}

// Giới hạn số lần gọi trong một khoảng thời gian theo địa chỉ IP.
// Dùng cho đăng nhập / quên mật khẩu để chống dò mật khẩu.
// Lưu trong bộ nhớ: đủ cho một máy chủ; chạy nhiều máy chủ thì nên chuyển sang Redis.
export function rateLimit({ windowMs, max, message }) {
  const hits = new Map(); // ip -> { count, resetAt }

  // Dọn các IP đã hết hạn để bộ nhớ không phình ra
  setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of hits) if (entry.resetAt <= now) hits.delete(ip);
  }, windowMs).unref();

  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();
    let entry = hits.get(ip);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(ip, entry);
    }
    entry.count += 1;

    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, max - entry.count)));
    if (entry.count > max) {
      const retry = Math.ceil((entry.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retry));
      const minutes = Math.max(1, Math.ceil(retry / 60));
      return res.status(429).json({ message: `${message} Hãy thử lại sau khoảng ${minutes} phút.` });
    }
    next();
  };
}
