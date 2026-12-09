// Khung thư HTML dùng chung cho mọi email của Unitas.
// Gmail / Outlook không hỗ trợ CSS hiện đại: dùng bảng + style viết thẳng vào thẻ, không dùng <style>.

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const FONT = "'Be Vietnam Pro','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const GOLD = "#f5b800";

/**
 * @param {object} o
 * @param {string} o.preheader  dòng xem trước hiện trong hộp thư (ẩn trong thân thư)
 * @param {string} o.title      tiêu đề lớn
 * @param {string} o.greeting   lời chào, VD "Chào Phương,"
 * @param {string[]} o.paragraphs  các đoạn văn (chữ thường, sẽ được escape)
 * @param {{label:string,url:string}} [o.button]
 * @param {string} [o.code]     mã xác nhận hiển thị to giữa thư (dùng thay cho nút)
 * @param {string} [o.note]     dòng nhỏ dưới nút / mã (VD hiệu lực)
 * @param {string} [o.footnote] đoạn cảnh báo cuối thư
 */
export function renderEmail({ preheader, title, greeting, paragraphs = [], button, code, note, footnote }) {
  const p = (t) =>
    `<p style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:1.65;color:#3f3f3b">${esc(t)}</p>`;

  const codeBox = code
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 14px">
        <tr><td align="center" bgcolor="#121210" style="padding:20px 12px;background:#121210;border-radius:14px">
          <span style="font-family:'Courier New',Consolas,monospace;font-size:34px;font-weight:700;letter-spacing:10px;color:${GOLD}">${esc(code)}</span>
        </td></tr>
      </table>
      ${note ? `<p style="margin:0 0 8px;font-family:${FONT};font-size:13px;color:#7a7a74;text-align:center">${esc(note)}</p>` : ""}`
    : "";

  const btn = button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px">
        <tr><td align="center" bgcolor="${GOLD}" style="border-radius:12px">
          <a href="${esc(button.url)}" target="_blank"
             style="display:inline-block;padding:14px 30px;font-family:${FONT};font-size:15px;font-weight:700;color:#121210;text-decoration:none;border-radius:12px">
            ${esc(button.label)}
          </a>
        </td></tr>
      </table>
      ${note ? `<p style="margin:0 0 24px;font-family:${FONT};font-size:13px;color:#7a7a74">${esc(note)}</p>` : ""}
      <p style="margin:0 0 6px;font-family:${FONT};font-size:12.5px;color:#7a7a74">Nút không hoạt động? Sao chép liên kết sau vào trình duyệt:</p>
      <p style="margin:0 0 8px;font-family:${FONT};font-size:12.5px;line-height:1.5;word-break:break-all">
        <a href="${esc(button.url)}" style="color:#9a7400;text-decoration:underline">${esc(button.url)}</a>
      </p>`
    : "";

  const foot = footnote
    ? `<tr><td style="padding:0 36px 28px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr><td style="padding:14px 16px;background:#faf6e8;border-radius:10px;font-family:${FONT};font-size:13px;line-height:1.55;color:#5f5a45">
            ${esc(footnote)}
          </td></tr>
        </table>
      </td></tr>`
    : "";

  return `<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f1f1ec">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1f1ec">
    <tr><td align="center" style="padding:32px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border-radius:18px;overflow:hidden">
        <tr><td bgcolor="#121210" style="padding:26px 36px;background:#121210">
          <span style="font-family:${FONT};font-size:24px;font-weight:800;letter-spacing:-0.3px;color:#ffffff">Unitas</span><span style="font-family:${FONT};font-size:24px;font-weight:800;color:${GOLD}">.</span>
          <div style="margin-top:4px;font-family:${FONT};font-size:12.5px;color:#a3a39e">Ở chung, chi tiêu rõ ràng</div>
        </td></tr>
        <tr><td bgcolor="${GOLD}" style="height:4px;line-height:4px;font-size:0">&nbsp;</td></tr>
        <tr><td style="padding:34px 36px 12px">
          <h1 style="margin:0 0 18px;font-family:${FONT};font-size:22px;line-height:1.3;font-weight:800;color:#121210">${esc(title)}</h1>
          ${greeting ? p(greeting) : ""}
          ${paragraphs.map(p).join("")}
          ${codeBox}
          ${btn}
        </td></tr>
        ${foot}
      </table>
      <p style="margin:18px 0 0;font-family:${FONT};font-size:12px;line-height:1.6;color:#8a8a84;text-align:center">
        Cần hỗ trợ hoặc muốn xóa tài khoản? Cứ trả lời thư này.
      </p>
    </td></tr>
  </table>
</body></html>`;
}
