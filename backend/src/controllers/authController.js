import crypto from "crypto";
import bcrypt from "bcryptjs";
import User from "../models/User.js";
import PendingSignup from "../models/PendingSignup.js";
import { setAuthCookie, cookieOptions } from "../utils/token.js";
import { sendEmail } from "../utils/sendEmail.js";
import { renderEmail } from "../utils/emailTemplate.js";
import { bankByBin, toHolderName } from "../utils/banks.js";
import { notify } from "../modules/notification/notify.js";
import { passwordProblem } from "../utils/passwordPolicy.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^(0|\+84)\d{9}$/;
const USERNAME_REGEX = /^[a-z0-9_.]{4,30}$/;

const clean = (value) => String(value ?? "").trim();
const sha256 = (value) =>
  crypto.createHash("sha256").update(value).digest("hex");

const sendAuth = (res, status, message, user) => {
  const token = setAuthCookie(res, user._id);
  return res.status(status).json({ message, user, token });
};

export const register = async (req, res) => {
  const body = req.body ?? {};
  const fullName = clean(body.fullName ?? body.name);
  const email = clean(body.email).toLowerCase();
  const phone = clean(body.phone).replace(/\s/g, "");
  const username = clean(body.username).toLowerCase();
  const password = String(body.password ?? "");
  const confirmPassword = String(body.confirmPassword ?? body.password2 ?? "");

  const errors = {};
  if (fullName.length < 2) errors.fullName = "Họ và tên tối thiểu 2 ký tự";
  if (!EMAIL_REGEX.test(email)) errors.email = "Email không đúng định dạng";
  if (!PHONE_REGEX.test(phone))
    errors.phone = "Số điện thoại không đúng định dạng";
  if (!USERNAME_REGEX.test(username))
    errors.username = "Tên đăng nhập 4-30 ký tự, chỉ gồm chữ, số, _ hoặc .";
  const weak = passwordProblem(password, { email, username, fullName });
  if (weak) errors.password = weak;
  if (confirmPassword && confirmPassword !== password)
    errors.confirmPassword = "Mật khẩu nhập lại không khớp";

  if (Object.keys(errors).length > 0) {
    return res.status(400).json({ message: Object.values(errors)[0], errors });
  }

  const existing = await User.findOne({ $or: [{ email }, { username }] });
  if (existing) {
    const field = existing.email === email ? "email" : "username";
    const text =
      field === "email"
        ? "Email đã được sử dụng"
        : "Tên đăng nhập đã được sử dụng";
    return res.status(409).json({ message: text, errors: { [field]: text } });
  }

  // Chưa tạo tài khoản ngay: lưu đơn chờ rồi gửi mã 6 số về email
  const hashed = await bcrypt.hash(password, 10);
  const data = { fullName, phone, username, password: hashed };
  const now = Date.now();
  const pending = await PendingSignup.findOne({ email });

  // Bấm "Tạo tài khoản" lại trong vòng 60 giây: cập nhật thông tin, không gửi thêm mã
  if (pending && now - pending.sentAt.getTime() < SIGNUP.RESEND_AFTER) {
    Object.assign(pending, data, { expiresAt: new Date(now + SIGNUP.TTL) });
    await pending.save();
    return res.status(202).json({
      pending: true,
      email,
      wait: waitSeconds(pending),
      message: `Mã xác nhận đã được gửi tới ${email}`,
    });
  }
  if (pending && pending.sends >= SIGNUP.MAX_SENDS) {
    return res.status(429).json({ message: "Bạn đã yêu cầu quá nhiều mã. Vui lòng thử lại sau 30 phút." });
  }

  const code = newCode();
  const doc = pending || new PendingSignup({ email, sends: 0 });
  Object.assign(doc, data, {
    codeHash: hashSignupCode(email, code),
    codeExpires: new Date(now + SIGNUP.CODE_TTL),
    sentAt: new Date(now),
    sends: doc.sends + 1,
    tries: 0,
    expiresAt: new Date(now + SIGNUP.TTL),
  });
  await doc.save();

  try {
    await sendSignupCode(email, fullName, code);
  } catch (err) {
    console.error("Gửi mã đăng ký thất bại:", err.message);
    await PendingSignup.deleteOne({ _id: doc._id });
    return res.status(502).json({ message: "Không gửi được email xác nhận, vui lòng thử lại sau." });
  }

  return res.status(202).json({
    pending: true,
    email,
    wait: Math.round(SIGNUP.RESEND_AFTER / 1000),
    message: `Đã gửi mã xác nhận tới ${email}`,
  });
};

/* ---------------- Xác nhận email khi đăng ký (mã 6 số) ---------------- */
const SIGNUP = {
  CODE_TTL: 10 * 60 * 1000, // mã có hiệu lực 10 phút
  TTL: 30 * 60 * 1000, // đơn chờ sống 30 phút
  RESEND_AFTER: 60 * 1000, // 60 giây mới gửi lại được
  MAX_TRIES: 5, // nhập sai 5 lần phải xin mã mới
  MAX_SENDS: 5, // mỗi đơn tối đa 5 mã
};
const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
// Băm kèm khóa bí mật của máy chủ: lộ database cũng không dò ra mã
const hashSignupCode = (email, code) =>
  crypto.createHmac("sha256", process.env.JWT_SECRET).update(`signup:${email}:${code}`).digest("hex");
const waitSeconds = (p) => Math.max(0, Math.ceil((SIGNUP.RESEND_AFTER - (Date.now() - p.sentAt.getTime())) / 1000));

function sendSignupCode(email, fullName, code) {
  return sendEmail({
    to: email,
    subject: `${code} là mã xác nhận Unitas của bạn`,
    text: `Chào ${fullName},\n\nMã xác nhận email của bạn là: ${code}\nMã có hiệu lực trong 10 phút.\n\nNếu bạn không đăng ký Unitas, hãy bỏ qua thư này.

Cần hỗ trợ hoặc muốn xóa tài khoản? Cứ trả lời thư này.`,
    html: renderEmail({
      preheader: `Mã xác nhận của bạn là ${code}, có hiệu lực 10 phút.`,
      title: "Xác nhận email của bạn",
      greeting: `Chào ${fullName},`,
      paragraphs: ["Cảm ơn bạn đã đăng ký Unitas. Nhập mã dưới đây vào trang đăng ký để hoàn tất tạo tài khoản."],
      code,
      note: "Mã có hiệu lực trong 10 phút. Đừng chia sẻ mã này cho ai.",
      footnote: "Không phải bạn đăng ký? Cứ bỏ qua thư này, sẽ không có tài khoản nào được tạo bằng email của bạn.",
    }),
  });
}

// POST /api/auth/register/verify { email, code } -> tạo tài khoản + đăng nhập
export const verifyRegister = async (req, res) => {
  const email = clean(req.body?.email).toLowerCase();
  const code = clean(req.body?.code).replace(/\s/g, "");
  const pending = await PendingSignup.findOne({ email });
  if (!pending || pending.expiresAt < new Date()) {
    return res.status(410).json({ message: "Phiên đăng ký đã hết hạn, vui lòng điền lại thông tin." });
  }
  if (pending.tries >= SIGNUP.MAX_TRIES) {
    return res.status(429).json({ message: "Nhập sai quá nhiều lần, hãy bấm gửi lại mã." });
  }
  if (pending.codeExpires < new Date()) {
    return res.status(400).json({ message: "Mã đã hết hạn, hãy bấm gửi lại mã." });
  }
  const ok =
    /^\d{6}$/.test(code) &&
    crypto.timingSafeEqual(Buffer.from(hashSignupCode(email, code)), Buffer.from(pending.codeHash));
  if (!ok) {
    pending.tries += 1;
    await pending.save();
    const left = SIGNUP.MAX_TRIES - pending.tries;
    return res.status(400).json({
      message: left > 0 ? `Mã không đúng (còn ${left} lần thử).` : "Nhập sai quá nhiều lần, hãy bấm gửi lại mã.",
    });
  }

  try {
    const user = await User.create({
      fullName: pending.fullName,
      email,
      phone: pending.phone,
      username: pending.username,
      password: pending.password,
    });
    await PendingSignup.deleteOne({ _id: pending._id });
    return sendAuth(res, 201, "Đăng ký thành công", user);
  } catch (err) {
    if (err.code === 11000) {
      // Trong lúc chờ mã, email / tên đăng nhập đã bị người khác dùng
      const field = err.keyPattern?.username ? "username" : "email";
      const text = field === "username" ? "Tên đăng nhập vừa có người dùng, hãy chọn tên khác" : "Email đã được sử dụng";
      return res.status(409).json({ message: text, errors: { [field]: text } });
    }
    throw err;
  }
};

// POST /api/auth/register/resend { email }
export const resendRegisterCode = async (req, res) => {
  const email = clean(req.body?.email).toLowerCase();
  const pending = await PendingSignup.findOne({ email });
  if (!pending || pending.expiresAt < new Date()) {
    return res.status(410).json({ message: "Phiên đăng ký đã hết hạn, vui lòng điền lại thông tin." });
  }
  const wait = waitSeconds(pending);
  if (wait > 0) {
    return res.status(429).json({ message: `Vui lòng chờ ${wait} giây rồi gửi lại.`, wait });
  }
  if (pending.sends >= SIGNUP.MAX_SENDS) {
    return res.status(429).json({ message: "Bạn đã yêu cầu quá nhiều mã. Vui lòng thử lại sau 30 phút." });
  }
  const code = newCode();
  const now = Date.now();
  Object.assign(pending, {
    codeHash: hashSignupCode(email, code),
    codeExpires: new Date(now + SIGNUP.CODE_TTL),
    sentAt: new Date(now),
    sends: pending.sends + 1,
    tries: 0,
    expiresAt: new Date(now + SIGNUP.TTL),
  });
  await pending.save();
  try {
    await sendSignupCode(email, pending.fullName, code);
  } catch (err) {
    console.error("Gửi lại mã đăng ký thất bại:", err.message);
    return res.status(502).json({ message: "Không gửi được email, vui lòng thử lại sau." });
  }
  return res.json({ message: `Đã gửi lại mã tới ${email}`, wait: Math.round(SIGNUP.RESEND_AFTER / 1000) });
};

export const login = async (req, res) => {
  const email = clean(req.body?.email).toLowerCase();
  const password = String(req.body?.password ?? "");

  if (!email || !password) {
    return res.status(400).json({ message: "Vui lòng nhập email và mật khẩu" });
  }

  const user = await User.findOne({ email }).select("+password");
  // Tài khoản tạo bằng Google/Facebook có thể chưa có mật khẩu
  const ok =
    user && user.password && (await bcrypt.compare(password, user.password));

  if (!ok) {
    return res.status(401).json({ message: "Email hoặc mật khẩu không đúng" });
  }

  return sendAuth(res, 200, "Đăng nhập thành công", user);
};

export const logout = (req, res) => {
  res.clearCookie("token", cookieOptions);
  res.json({ message: "Đã đăng xuất" });
};

// hasPassword: false với tài khoản Google/Facebook chưa đặt mật khẩu,
// để giao diện đổi mật khẩu biết có cần hỏi mật khẩu hiện tại hay không
export const getMe = async (req, res) => {
  const hasPassword = Boolean(
    await User.exists({ _id: req.user._id, password: { $type: "string" } }),
  );
  res.json({ user: { ...req.user.toJSON(), hasPassword } });
};

export const forgotPassword = async (req, res) => {
  const email = clean(req.body?.email).toLowerCase();
  if (!EMAIL_REGEX.test(email)) {
    return res.status(400).json({ message: "Email không đúng định dạng" });
  }

  // Luôn trả cùng một thông báo dù email có tồn tại hay không
  const message =
    "Nếu email đã đăng ký, chúng tôi đã gửi hướng dẫn đặt lại mật khẩu";

  const user = await User.findOne({ email });
  if (user) {
    const rawToken = crypto.randomBytes(32).toString("hex");
    user.resetPasswordToken = sha256(rawToken);
    user.resetPasswordExpires = new Date(Date.now() + 15 * 60 * 1000);
    await user.save();

    const link = `${process.env.CLIENT_URL}/reset-password?token=${rawToken}`;
    try {
      await sendEmail({
        to: user.email,
        subject: "Đặt lại mật khẩu Unitas",
        text: `Chào ${user.fullName},\n\nBạn vừa yêu cầu đặt lại mật khẩu Unitas. Mở liên kết sau trong vòng 15 phút:\n${link}\n\nNếu không phải bạn, hãy bỏ qua email này. Mật khẩu hiện tại vẫn giữ nguyên.

Cần hỗ trợ hoặc muốn xóa tài khoản? Cứ trả lời thư này.`,
        html: renderEmail({
          preheader: "Liên kết đặt lại mật khẩu, có hiệu lực trong 15 phút.",
          title: "Đặt lại mật khẩu",
          greeting: `Chào ${user.fullName},`,
          paragraphs: [
            "Chúng tôi vừa nhận được yêu cầu đặt lại mật khẩu cho tài khoản Unitas của bạn. Bấm nút bên dưới để tạo mật khẩu mới.",
          ],
          button: { label: "Đặt mật khẩu mới", url: link },
          note: "Liên kết chỉ dùng được một lần và hết hạn sau 15 phút.",
          footnote:
            "Không phải bạn yêu cầu? Cứ bỏ qua thư này, mật khẩu hiện tại vẫn giữ nguyên và không ai đổi được nếu không mở liên kết trên.",
        }),
      });
    } catch (err) {
      console.error("Gửi email thất bại:", err.message);
      user.resetPasswordToken = undefined;
      user.resetPasswordExpires = undefined;
      await user.save();
    }
  }

  return res.json({ message });
};

export const resetPassword = async (req, res) => {
  const token = clean(req.body?.token);
  const password = String(req.body?.password ?? "");

  if (!token) {
    return res
      .status(400)
      .json({ message: "Liên kết đặt lại mật khẩu không hợp lệ" });
  }
  const user = await User.findOne({
    resetPasswordToken: sha256(token),
    resetPasswordExpires: { $gt: new Date() },
  });
  if (!user) {
    return res.status(400).json({
      message: "Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn",
    });
  }
  const weak = passwordProblem(password, user);
  if (weak) return res.status(400).json({ message: weak });

  user.password = await bcrypt.hash(password, 10);
  user.resetPasswordToken = undefined;
  user.resetPasswordExpires = undefined;
  // Quên mật khẩu = có thể đã bị lộ: đăng xuất mọi thiết bị đang đăng nhập
  user.passwordChangedAt = new Date();
  await user.save();

  return res.json({
    message: "Đặt lại mật khẩu thành công, hãy đăng nhập lại",
  });
};
const AVATAR_REGEX = /^data:image\/(jpeg|png|webp|svg\+xml)[;,]/;

// PATCH /api/auth/me { fullName?, phone?, username?, avatar? } -> { user }
// Chỉ cập nhật những trường được gửi lên; trường không gửi giữ nguyên.
// Email không đổi ở đây (cần xác minh email riêng).
export const updateMe = async (req, res) => {
  const user = req.user;
  const body = req.body ?? {};
  const errors = {};
  const updates = {};

  if (body.fullName !== undefined) {
    const fullName = clean(body.fullName);
    if (fullName.length < 2 || fullName.length > 100)
      errors.fullName = "Họ và tên từ 2 đến 100 ký tự";
    else updates.fullName = fullName;
  }

  if (body.phone !== undefined) {
    // Tài khoản Google/Facebook có thể chưa có số điện thoại nên cho phép để trống
    const phone = clean(body.phone).replace(/\s/g, "");
    if (phone !== "" && !PHONE_REGEX.test(phone))
      errors.phone = "Số điện thoại không đúng định dạng";
    else updates.phone = phone;
  }

  if (body.username !== undefined) {
    const username = clean(body.username).toLowerCase();
    if (!USERNAME_REGEX.test(username))
      errors.username = "Tên đăng nhập 4-30 ký tự, chỉ gồm chữ, số, _ hoặc .";
    else if (username !== user.username) updates.username = username;
  }

  if (body.avatar !== undefined) {
    const avatar = String(body.avatar ?? "");
    if (avatar !== "" && !AVATAR_REGEX.test(avatar))
      errors.avatar = "Ảnh đại diện không hợp lệ";
    else if (avatar.length > 300000) errors.avatar = "Ảnh đại diện quá lớn";
    else updates.avatar = avatar;
  }

  // Tài khoản nhận tiền (mã VietQR): { bin, account, holder } hoặc null để xóa
  if (body.bank !== undefined) {
    if (body.bank === null) {
      updates.bank = { bin: "", account: "", holder: "" };
    } else {
      const bin = String(body.bank?.bin ?? "");
      const account = String(body.bank?.account ?? "").replace(/\s/g, "");
      const holder = toHolderName(body.bank?.holder);
      if (!bankByBin(bin)) errors.bank = "Chọn ngân hàng trong danh sách";
      else if (!/^[0-9A-Za-z]{4,19}$/.test(account)) errors.bank = "Số tài khoản 4–19 ký tự, chỉ gồm chữ và số";
      else if (holder.length < 2 || holder.length > 50) errors.bank = "Tên chủ tài khoản từ 2 đến 50 ký tự (không dấu)";
      else updates.bank = { bin, account, holder };
    }
  }

  if (Object.keys(errors).length > 0) {
    return res.status(400).json({ message: Object.values(errors)[0], errors });
  }
  if (Object.keys(updates).length === 0) {
    return res.json({ message: "Không có thay đổi nào", user });
  }

  if (
    updates.username &&
    (await User.exists({ username: updates.username, _id: { $ne: user._id } }))
  ) {
    const text = "Tên đăng nhập đã được sử dụng";
    return res.status(409).json({ message: text, errors: { username: text } });
  }

  Object.assign(user, updates);
  try {
    await user.save();
  } catch (err) {
    // Hai người cùng lấy một username trong cùng lúc: index unique chặn lại
    if (err?.code === 11000 && err?.keyPattern?.username) {
      const text = "Tên đăng nhập đã được sử dụng";
      return res.status(409).json({ message: text, errors: { username: text } });
    }
    throw err;
  }

  const onlyAvatar = Object.keys(updates).every((k) => k === "avatar");
  await notify({
    type: "ACCOUNT",
    message: "",
    actor: req.user._id,
    self: onlyAvatar ? "Bạn đã đổi ảnh đại diện" : "Bạn đã cập nhật hồ sơ",
  });
  return res.json({
    message: onlyAvatar ? "Đã cập nhật ảnh đại diện" : "Đã cập nhật hồ sơ",
    user,
  });
};
// Nhập sai mật khẩu hiện tại: tối đa 5 lần / 15 phút cho mỗi tài khoản.
// Chặn người cầm máy đang đăng nhập sẵn dò mật khẩu. Lưu trong bộ nhớ (một máy chủ là đủ).
const PW_FAIL_MAX = 5;
const PW_FAIL_WINDOW = 15 * 60 * 1000;
const pwFails = new Map(); // userId -> { count, resetAt }
setInterval(() => {
  const now = Date.now();
  for (const [id, e] of pwFails) if (e.resetAt <= now) pwFails.delete(id);
}, PW_FAIL_WINDOW).unref();

// PATCH /api/auth/password { currentPassword, newPassword }
export const changePassword = async (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? "");
  const newPassword = String(req.body?.newPassword ?? "");
  const key = String(req.user._id);

  const fails = pwFails.get(key);
  if (fails && fails.resetAt > Date.now() && fails.count >= PW_FAIL_MAX) {
    const minutes = Math.max(1, Math.ceil((fails.resetAt - Date.now()) / 60000));
    return res.status(429).json({
      message: `Bạn nhập sai mật khẩu hiện tại quá nhiều lần. Hãy thử lại sau khoảng ${minutes} phút.`,
    });
  }

  const user = await User.findById(req.user._id).select("+password");

  // Tài khoản Google/Facebook chưa có mật khẩu thì được đặt luôn
  if (user.password) {
    const ok =
      currentPassword && (await bcrypt.compare(currentPassword, user.password));
    if (!ok) {
      const now = Date.now();
      const entry = fails && fails.resetAt > now ? fails : { count: 0, resetAt: now + PW_FAIL_WINDOW };
      entry.count += 1;
      pwFails.set(key, entry);
      const left = PW_FAIL_MAX - entry.count;
      return res.status(400).json({
        message:
          left > 0
            ? `Mật khẩu hiện tại không đúng (còn ${left} lần thử)`
            : "Mật khẩu hiện tại không đúng. Bạn đã hết lượt thử, hãy đợi 15 phút",
      });
    }
    pwFails.delete(key);
    if (currentPassword === newPassword) {
      return res
        .status(400)
        .json({ message: "Mật khẩu mới phải khác mật khẩu cũ" });
    }
  }

  const weak = passwordProblem(newPassword, user);
  if (weak) return res.status(400).json({ message: weak });

  const hadPassword = Boolean(user.password);
  user.password = await bcrypt.hash(newPassword, 10);
  // Mọi phiên đăng nhập cũ (máy khác) hết hiệu lực; máy đang dùng nhận phiên mới ngay dưới đây
  user.passwordChangedAt = new Date();
  await user.save();
  setAuthCookie(res, user._id);
  // Thông báo bảo mật: để ở trạng thái chưa đọc cho chủ tài khoản thấy
  await notify({
    users: [user._id],
    type: "ACCOUNT",
    message: hadPassword
      ? "Mật khẩu tài khoản vừa được thay đổi. Nếu không phải bạn, hãy đặt lại mật khẩu ngay"
      : "Bạn đã đặt mật khẩu cho tài khoản",
  });
  return res.json({ message: "Đã đổi mật khẩu" });
};
