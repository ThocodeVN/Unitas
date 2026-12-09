import nodemailer from "nodemailer";

// Gửi mail từ tài khoản Gmail MAIL_USER, theo một trong hai đường:
// 1. Gmail API qua HTTPS (khi có GMAIL_REFRESH_TOKEN): dùng trên Render bản miễn phí,
//    vì Render chặn mọi cổng SMTP (25, 465, 587). Thư vẫn gửi từ đúng hộp Gmail đó.
// 2. SMTP với mật khẩu ứng dụng (MAIL_PASS): chạy trên máy, hoặc máy chủ không chặn SMTP.
// Không có cấu hình nào thì in thư ra console (chạy thử trên máy).

// Ghép thư thành dạng thô (MIME) bằng nodemailer, không gửi đi
const composer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });

// Access token sống 1 giờ: giữ lại dùng tiếp, gần hết hạn mới xin cái mới
let cached = { token: "", until: 0 };
async function gmailToken() {
  if (cached.token && Date.now() < cached.until) return cached.token;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID || process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GMAIL_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: process.env.GMAIL_REFRESH_TOKEN,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    // invalid_grant: refresh token bị thu hồi / hết hạn (ứng dụng Google còn ở chế độ "Testing" thì hết hạn sau 7 ngày)
    throw new Error(`Gmail không cấp quyền gửi thư (${body.error || res.status})`);
  }
  cached = { token: body.access_token, until: Date.now() + ((body.expires_in || 3600) - 120) * 1000 };
  return cached.token;
}

async function sendWithGmailApi(mail) {
  const { message } = await composer.sendMail(mail);
  const raw = Buffer.from(message).toString("base64url");
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${await gmailToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    if (res.status === 401) cached = { token: "", until: 0 };
    const body = await res.json().catch(() => ({}));
    throw new Error(`Gmail API từ chối gửi thư (${res.status}${body.error?.message ? `: ${body.error.message}` : ""})`);
  }
}

export const sendEmail = async ({ to, subject, text, html }) => {
  const from = process.env.MAIL_USER;
  const mail = { from: `"Unitas" <${from}>`, to, subject, text, html };

  if (from && process.env.GMAIL_REFRESH_TOKEN) return sendWithGmailApi(mail);

  if (!from || !process.env.MAIL_PASS) {
    console.log(`\n[EMAIL - chưa cấu hình gửi thư]\nTới: ${to}\nChủ đề: ${subject}\n${text}\n`);
    return;
  }

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: from, pass: process.env.MAIL_PASS },
  });
  await transporter.sendMail(mail);
};
