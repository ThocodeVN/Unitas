import jwt from "jsonwebtoken";

const isProd = process.env.NODE_ENV === "production";

// sameSite "lax": web gọi API qua cùng địa chỉ (Vercel chuyển tiếp /api sang Render, máy nhà thì Vite proxy),
// nên trang của người khác không gửi kèm được cookie đăng nhập để thao tác thay người dùng.
export const cookieOptions = {
  httpOnly: true,
  secure: isProd,
  sameSite: "lax",
};

// at: lúc cấp tính bằng mili-giây (iat chỉ tới giây), để so chính xác với lần đổi mật khẩu
export const signToken = (userId) =>
  jwt.sign({ id: userId, at: Date.now() }, process.env.JWT_SECRET, { expiresIn: "7d" });

// Gắn cookie đăng nhập vào response và trả về token
export const setAuthCookie = (res, userId) => {
  const token = signToken(userId);
  res.cookie("token", token, {
    ...cookieOptions,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return token;
};
