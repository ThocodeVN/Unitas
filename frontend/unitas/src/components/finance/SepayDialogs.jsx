import { useEffect, useState } from "react";
import { Shell } from "../ProfileDialogs";
import ConfirmDialog from "../ConfirmDialog";
import { formatVND } from "../../utils/format";
import { connectSepay, disconnectSepay, getSepay, resolveBankTx, syncSepay } from "../../services/billApi";
import { dateTime } from "./kit";

// Khóa ngẫu nhiên để dán vào SePay. Chỉ hiện lúc tạo: máy chủ chỉ giữ mã băm.
const newKey = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");

function CopyRow({ label, value }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* trình duyệt chặn: người dùng tự bôi đen để chép */
    }
  };
  return (
    <div className="fn-copy">
      <span className="fn-dlg-label">{label}</span>
      <div>
        <code>{value}</code>
        <button className="pf-btn pf-btn--ghost" type="button" onClick={copy}>{copied ? "✓ Đã chép" : "Chép"}</button>
      </div>
    </div>
  );
}

function useSepay() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    getSepay()
      .then((d) => active && setData(d))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, []);
  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      const d = await fn();
      setData(d);
      return d;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { data, error, busy, run };
}

// ---------- Thủ quỹ bật / xem / tắt tự xác nhận ----------
export function SepayDialog({ onClose, onNotice }) {
  const { data, error, busy, run } = useSepay();
  const [key, setKey] = useState("");
  const [asking, setAsking] = useState(false);

  const connect = async (e) => {
    e.preventDefault();
    if (await run(() => connectSepay(key.trim()))) {
      setKey("");
      onNotice("Đã bật tự xác nhận đóng tiền.");
    }
  };
  const off = async () => {
    setAsking(false);
    if (await run(disconnectSepay)) onNotice("Đã tắt tự xác nhận.");
  };
  const localUrl = data && !/^https:/.test(data.webhookUrl);

  if (asking) {
    return (
      <ConfirmDialog title="Tắt tự xác nhận?" confirmLabel="Tắt" busy={busy} onConfirm={off} onCancel={() => setAsking(false)}>
        Thành viên sẽ phải báo đã chuyển và bạn xác nhận tay như trước. Nhớ tắt cả webhook bên SePay.
      </ConfirmDialog>
    );
  }
  return (
    <Shell id="fn-sepay-title" title="Tự xác nhận đóng tiền" subtitle="SePay báo khi có tiền vào tài khoản, app tự ghi nhận đúng người." busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={connect} noValidate>
        {!data ? (
          !error && <p className="fn-dlg-hint">Đang tải…</p>
        ) : key ? (
          <>
            <ol className="fn-guide">
              <li>Vào <b>my.sepay.vn</b>, liên kết đúng tài khoản ngân hàng đang nhận tiền của quỹ.</li>
              <li>Vào <b>Webhooks → Thêm webhook</b>: chọn <b>Có tiền vào</b>, kiểu dữ liệu <b>application/json</b>, bật <b>tự gửi lại khi lỗi</b>, không bật “chỉ gửi khi có mã thanh toán”.</li>
              <li>Dán địa chỉ bên dưới. Phần chứng thực chọn <b>API Key</b> rồi dán khóa.</li>
            </ol>
            <CopyRow label="Địa chỉ webhook" value={data.webhookUrl} />
            {localUrl && <p className="fn-dlg-hint is-bad">Địa chỉ này chỉ dùng thử trên máy, SePay không gọi tới được.</p>}
            <CopyRow label="Khóa API Key" value={key} />
            <details className="fn-more">
              <summary>SePay tự cấp khóa khác?</summary>
              <input className="fn-dlg-input" type="text" autoComplete="off" spellCheck="false" aria-label="Khóa SePay cấp" value={key} onChange={(e) => e.target.value && setKey(e.target.value)} />
            </details>
            <p className="fn-dlg-hint">Khóa chỉ hiện lần này. Chép xong rồi hãy bấm Lưu, và đừng gửi cho ai.</p>
          </>
        ) : data.connected ? (
          <>
            <p className={`fn-dlg-hint ${data.lastEventAt ? "is-ok" : ""}`}>
              {data.lastEventAt ? `✓ Đang hoạt động · tín hiệu gần nhất ${dateTime(data.lastEventAt)}` : "Đã lưu khóa, đang chờ tín hiệu đầu tiên từ SePay. Hãy chuyển thử một khoản nhỏ."}
            </p>
            {data.lastIssue && <p className="fn-dlg-error" role="alert">{data.lastIssue}</p>}
            <CopyRow label="Địa chỉ webhook" value={data.webhookUrl} />
            <div className="fn-dlg-links">
              {data.canSync && <button className="fn-link" type="button" disabled={busy} onClick={async () => (await run(syncSepay)) && onNotice("Đã quét lịch sử SePay.")}>Quét lại lịch sử</button>}
              <button className="fn-link" type="button" onClick={() => setKey(newKey())}>Đổi khóa</button>
              <button className="fn-link" type="button" onClick={() => setAsking(true)}>Tắt tự xác nhận</button>
            </div>
          </>
        ) : (
          <>
            <ul className="fn-guide">
              <li>Thành viên quét mã QR và chuyển khoản, quỹ tự cộng tiền.</li>
              <li>Chuyển thiếu mã thì app hỏi bạn khoản đó của ai.</li>
              <li>Nên dùng tài khoản riêng cho quỹ. App chỉ đọc tiền vào, không đọc số dư.</li>
            </ul>
            {!data.hasBank && <p className="fn-dlg-error">Hãy thêm tài khoản nhận tiền trước.</p>}
          </>
        )}
        {error && <p className="fn-dlg-error" role="alert">{error}</p>}
        <footer className="pf-foot">
          <button className="pf-btn pf-btn--ghost" type="button" disabled={busy} onClick={key ? () => setKey("") : onClose}>{key ? "Quay lại" : "Đóng"}</button>
          {data && key && <button className="pf-btn" type="submit" disabled={busy}>{busy ? "Đang lưu…" : "Lưu"}</button>}
          {data && !key && !data.connected && <button className="pf-btn" type="button" disabled={!data.hasBank} onClick={() => setKey(newKey())}>Bắt đầu</button>}
        </footer>
      </form>
    </Shell>
  );
}

// ---------- Tiền vào chưa rõ của ai ----------
export function UnmatchedDialog({ onClose, onNotice, onChanged }) {
  const { data, error, busy, run } = useSepay();
  const [picked, setPicked] = useState({});
  const list = data?.unmatched || [];
  const save = async (tx, userId) => {
    const d = await run(() => resolveBankTx(tx._id, userId));
    if (!d) return;
    onNotice(userId ? `Đã ghi ${formatVND(tx.amount)} vào quỹ.` : "Đã bỏ qua khoản này.");
    onChanged();
    if (!d.unmatched.length) onClose();
  };
  return (
    <Shell id="fn-unmatched-title" title="Tiền vào chưa rõ của ai" subtitle="Chọn người đóng để ghi vào quỹ. Không phải tiền quỹ thì bỏ qua." busy={busy} onClose={onClose}>
      <div className="pf-body fn-dlg">
        {!data && !error && <p className="fn-dlg-hint">Đang tải…</p>}
        {data && !list.length && <p className="fn-dlg-hint is-ok">Không còn khoản nào.</p>}
        <ul className="fn-unmatched">
          {list.map((tx) => {
            const user = picked[tx._id] ?? tx.user ?? "";
            return (
              <li key={tx._id}>
                <div className="fn-unmatched-head"><strong>+{formatVND(tx.amount)}</strong><small>{dateTime(tx.at)}</small></div>
                <p>{tx.content || "Không có nội dung"}</p>
                {tx.reason === "DUPLICATE" && <p className="fn-dlg-hint is-bad">Số tiền này đã được ghi nhận tay gần đây. Nếu là cùng một lần chuyển, bấm “Đã ghi rồi”.</p>}
                <select className="fn-dlg-input" aria-label="Người đóng" value={user} onChange={(e) => setPicked({ ...picked, [tx._id]: e.target.value })}>
                  <option value="">Chọn người đóng…</option>
                  {data.members.map((m) => <option key={m._id} value={m._id}>{m.fullName}</option>)}
                </select>
                <div className="fn-unmatched-actions">
                  <button className="pf-btn pf-btn--ghost" type="button" disabled={busy} onClick={() => save(tx)}>{tx.reason === "DUPLICATE" ? "Đã ghi rồi" : "Bỏ qua"}</button>
                  <button className="pf-btn" type="button" disabled={busy || !user} onClick={() => save(tx, user)}>Ghi vào quỹ</button>
                </div>
              </li>
            );
          })}
        </ul>
        {error && <p className="fn-dlg-error" role="alert">{error}</p>}
      </div>
    </Shell>
  );
}
