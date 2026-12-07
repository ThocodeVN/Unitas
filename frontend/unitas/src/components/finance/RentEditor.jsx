import { useEffect, useRef, useState } from "react";
import Icon from "../Icon";
import { formatVND } from "../../utils/format";
import { noAccent } from "../../utils/vietqr";
import { saveItems, scanRentBill } from "../../services/billApi";
import { aiReady } from "../../services/expenseApi";
import { prepareForOcr, readImageText } from "../../utils/ocr";
import { shrinkImage } from "./kit";

// Thủ quỹ nhập / điều chỉnh các khoản tiền nhà của kỳ.
// "Hằng tháng" (điện, nước): tháng sau giữ tên nhưng để trống số tiền chờ nhập.
// "Mỗi người": ai cũng đóng đúng số đó; còn lại là tổng cả phòng, chia theo cách chia.

const TEMPLATES = [
  { name: "Tiền phòng", amount: 0 },
  { name: "Tiền điện", amount: 0, variable: true },
  { name: "Tiền nước", amount: 0, variable: true },
  { name: "Internet", amount: 0 },
  { name: "Phí vệ sinh", amount: 0 },
];
let seq = 0;
const toRow = (item) => ({
  key: `r${++seq}`,
  name: item.name,
  amount: item.amount ? String(item.amount) : "",
  perPerson: Boolean(item.perPerson),
  variable: Boolean(item.variable),
});
const looseName = (s) => noAccent(s).toLowerCase().replace(/^tien\s+/, "").replace(/\s+/g, " ").trim();
const group = (v) => (v === "" ? "" : Number(v).toLocaleString("vi-VN"));

export default function RentEditor({ bill, memberCount, initialFile, onSaved, onCancel }) {
  const [rows, setRows] = useState(() => (bill.items.length ? bill.items : TEMPLATES.slice(0, 3)).map(toRow));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scan, setScan] = useState({ busy: false, note: "", image: "" });

  const setRow = (key, patch) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const unused = TEMPLATES.filter((t) => !rows.some((r) => looseName(r.name) === looseName(t.name)));
  const total = rows.reduce((s, r) => s + (Number(r.amount) || 0) * (r.perPerson ? memberCount : 1), 0);

  // Quét phiếu thu chủ nhà: điền số vào khoản cùng tên, khoản mới thì thêm dòng
  const scanBill = async (file) => {
    if (!file) return;
    setScan({ busy: true, note: "", image: "" });
    setError("");
    try {
      let image = await shrinkImage(file);
      if (image.length > 850_000) image = await shrinkImage(file, 1200, 0.6);
      // Máy chủ có AI thì chỉ cần gửi ảnh; không thì điện thoại tự đọc chữ rồi gửi kèm
      const extra = {};
      if (!(await aiReady())) {
        const ocrImage = await prepareForOcr(file).catch(() => image);
        extra.text = await readImageText(ocrImage).catch(() => "");
        if (!extra.text && ocrImage.length < 1_000_000) extra.ocrImage = ocrImage;
      }
      const { items, total: printed } = await scanRentBill(bill.period, image, extra);
      setRows((list) => {
        const next = [...list];
        for (const it of items) {
          const i = next.findIndex((r) => looseName(r.name) === looseName(it.name));
          if (i >= 0) next[i] = { ...next[i], amount: String(it.amount), variable: next[i].variable || it.variable };
          else next.push(toRow({ name: it.name, amount: it.amount, variable: it.variable }));
        }
        return next;
      });
      const read = items.reduce((s, it) => s + it.amount, 0);
      const off = printed && Math.abs(printed - read) >= 1000;
      setScan({
        busy: false,
        image,
        note: `Đã đọc ${items.length} khoản, cộng ${formatVND(read)}${printed ? `; phiếu ghi ${formatVND(printed)}` : ""}${off ? ". Bị lệch, hãy so lại từng khoản!" : ". Kiểm tra lại rồi lưu."}`,
      });
    } catch (err) {
      setScan({ busy: false, note: "", image: "" });
      setError(err.message);
    }
  };

  // Bấm "Quét phiếu thu" ở ngoài: mở khung nhập và đọc ảnh luôn
  const scanned = useRef(null);
  useEffect(() => {
    if (!initialFile || scanned.current === initialFile) return;
    scanned.current = initialFile;
    scanBill(initialFile);
  });

  const save = async () => {
    setError("");
    const items = rows
      .filter((r) => r.name.trim() || r.amount !== "")
      .map((r) => ({ name: r.name.trim(), amount: Number(r.amount || 0), perPerson: r.perPerson, variable: r.variable }));
    if (items.some((i) => !i.name)) return setError("Khoản nào cũng cần có tên.");
    if (bill.closed && !reason.trim()) return setError("Kỳ đã gửi: ghi lý do điều chỉnh để cả phòng biết.");
    setBusy(true);
    try {
      const { bill: data } = await saveItems(bill.period, { items, reason: reason.trim(), ...(scan.image ? { receiptImage: scan.image } : {}) });
      onSaved(data);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="fn-editor">
      <label className={`fn-scan${scan.busy ? " is-busy" : ""}`}>
        {scan.image ? <img src={scan.image} alt="Phiếu thu vừa quét" /> : <span className="fn-scan-icon"><Icon name="receipt" /></span>}
        <span>
          <strong>{scan.busy ? "Đang đọc phiếu thu…" : scan.image ? "Quét phiếu khác" : "Quét phiếu thu của chủ nhà"}</strong>
          <small>{scan.note || "Chụp phiếu hoặc tin nhắn của chủ nhà, app tự điền số tiền."}</small>
        </span>
        <input type="file" accept="image/*" hidden disabled={scan.busy} onChange={(e) => scanBill(e.target.files?.[0])} />
      </label>

      <ul className="fn-editor-rows">
        {rows.map((r) => (
          <li key={r.key} className={r.variable && !Number(r.amount) ? "is-blank" : ""}>
            <input className="fn-editor-name" value={r.name} maxLength={40} placeholder="Tên khoản" aria-label="Tên khoản" onChange={(e) => setRow(r.key, { name: e.target.value })} />
            <label className="fn-editor-amount">
              <span className="fn-sr">Số tiền {r.name}</span>
              <input
                inputMode="numeric"
                value={group(r.amount)}
                placeholder="Nhập số tiền"
                onChange={(e) => setRow(r.key, { amount: e.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 12) })}
              />
              <span aria-hidden="true">₫</span>
            </label>
            <span className="fn-editor-tags">
              <button type="button" className={`fn-tag${r.variable ? " is-on" : ""}`} aria-pressed={r.variable} title="Tháng sau để trống số tiền chờ nhập lại" onClick={() => setRow(r.key, { variable: !r.variable })}>
                Đổi hằng tháng
              </button>
              <button type="button" className={`fn-tag${r.perPerson ? " is-on" : ""}`} aria-pressed={r.perPerson} title="Mỗi người đóng đúng số này" onClick={() => setRow(r.key, { perPerson: !r.perPerson })}>
                Mỗi người
              </button>
            </span>
            <button className="fn-icon-btn" type="button" aria-label={`Bỏ khoản ${r.name}`} onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}>
              <Icon name="close" />
            </button>
          </li>
        ))}
      </ul>

      <div className="fn-chips">
        {unused.map((t) => (
          <button key={t.name} type="button" className="fn-chip" onClick={() => setRows((list) => [...list, toRow(t)])}>
            + {t.name}
          </button>
        ))}
        <button type="button" className="fn-chip" onClick={() => setRows((list) => [...list, toRow({ name: "", amount: "" })])}>
          + Khoản khác
        </button>
      </div>

      <div className="fn-editor-total">
        <span>Tổng tiền nhà</span>
        <strong>{formatVND(total)}</strong>
      </div>

      {bill.closed && (
        <>
          <p className="fn-note">Kỳ đã gửi: sửa là thay số cũ, ai đã đóng chỉ đóng thêm phần chênh lệch. Cả phòng sẽ được báo.</p>
          <label className="fn-label" htmlFor="fn-rent-reason">Lý do điều chỉnh</label>
          <input id="fn-rent-reason" className="fn-input" maxLength={200} placeholder="VD: chủ nhà tính lại tiền điện" value={reason} onChange={(e) => setReason(e.target.value)} />
        </>
      )}
      {error && <p className="fn-error" role="alert">{error}</p>}
      <div className="fn-actions">
        <button className="fn-btn fn-btn--ghost" type="button" onClick={onCancel}>Hủy</button>
        <button className="fn-btn fn-btn--primary" type="button" disabled={busy} onClick={save}>
          {busy ? "Đang lưu…" : bill.closed ? "Lưu và báo cả phòng" : "Lưu"}
        </button>
      </div>
    </div>
  );
}
