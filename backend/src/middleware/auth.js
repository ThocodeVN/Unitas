import jwt from "jsonwebtoken";
import User from "../models/User.js";

export const protect = async (req, res, next) => {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : req.cookies?.token;

  if (!token) {
    return res.status(401).json({ message: "Chưa đăng nhập" });
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.id).select("+passwordChangedAt");
    if (!user) {
      return res.status(401).json({ message: "Tài khoản không tồn tại" });
    }
    // Phiên cấp trước lần đổi mật khẩu gần nhất thì không dùng được nữa.
    // Token mới có "at" (mili-giây); token cũ chỉ có iat (giây)
    const issuedAt = typeof payload.at === "number" ? payload.at : payload.iat * 1000;
    if (user.passwordChangedAt && issuedAt < user.passwordChangedAt.getTime()) {
      return res.status(401).json({ message: "Mật khẩu đã được đổi, vui lòng đăng nhập lại" });
    }
    req.user = user;
    next();
  } catch {
    res
      .status(401)
      .json({ message: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn" });
  }
};
