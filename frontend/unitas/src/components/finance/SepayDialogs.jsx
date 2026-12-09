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

// ---------- Hướng dẫn từng bước (theo tài liệu docs.sepay.vn) ----------
const SEPAY = "https://my.sepay.vn";

function Ext({ href, children }) {
  return <a className="fn-ext" href={href} target="_blank" rel="noopener noreferrer">{children} <span aria-hidden="true">↗</span></a>;
}

// Các bước làm trên SePay. Bước 3 cần địa chỉ webhook + khóa nên nhận thêm `copy`.
const STEPS = [
  {
    title: "Tạo tài khoản SePay",
    body: () => (
      <>
        <ol className="fn-guide">
          <li>Mở trang đăng ký, điền họ tên, số điện thoại, email, mật khẩu rồi bấm <b>Tạo tài khoản</b>.</li>
          <li>Nhập mã OTP gửi qua <b>Zalo</b> (hoặc SMS) để xác thực số điện thoại.</li>
          <li>Chọn gói dịch vụ. SePay tính theo <b>số giao dịch tiền vào mỗi tháng</b>; phòng trọ thường chỉ vài chục lần đóng tiền một tháng nên chọn gói nhỏ nhất là đủ.</li>
        </ol>
        <Ext href={`${SEPAY}/register`}>Mở trang đăng ký SePay</Ext>
        <p className="fn-dlg-hint">Đã có tài khoản SePay thì bấm Tiếp.</p>
      </>
    ),
  },
  {
    title: "Kết nối tài khoản ngân hàng của quỹ",
    body: () => (
      <>
        <ol className="fn-guide">
          <li>Vào menu <b>Ngân hàng</b>, bấm <b>+ Kết nối tài khoản</b>.</li>
          <li>Chọn <b>đúng tài khoản nhận tiền quỹ</b> bạn đã khai trong Unitas (cùng ngân hàng, cùng số tài khoản).</li>
          <li>Ngân hàng có kết nối API (VietinBank, BIDV, MB, ACB, TPBank, VPBank…) thì làm theo hướng dẫn SePay hiện ra. Ngân hàng khác chọn thẻ <b>SMS</b> và đăng ký số điện thoại SePay đưa làm số nhận tin biến động số dư.</li>
          <li>Chuyển thử 1.000đ vào tài khoản, rồi xem ở menu <b>Giao dịch</b> của SePay đã hiện chưa.</li>
        </ol>
        <Ext href={`${SEPAY}/bankaccount`}>Mở mục Ngân hàng</Ext>
        <p className="fn-dlg-hint">SePay không cần mật khẩu ngân hàng của bạn. Unitas chỉ nhận tiền vào, không xem số dư.</p>
      </>
    ),
  },
  {
    title: "Thêm webhook gửi về Unitas",
    body: ({ copy }) => (
      <>
        <ol className="fn-guide">
          <li>Vào menu <b>Webhooks</b>, bấm <b>+ Thêm webhook</b>.</li>
          <li><b>Thông tin cơ bản:</b> tên tùy ý (VD “Unitas”), sự kiện chọn <b>Có tiền vào</b>, dán <b>địa chỉ webhook</b> bên dưới, định dạng dữ liệu để <b>JSON</b>.</li>
          <li><b>Tài khoản và bộ lọc:</b> chọn tài khoản quỹ vừa kết nối. Không lọc theo mã thanh toán.</li>
          <li><b>Bảo mật:</b> chọn <b>API Key</b> rồi dán <b>khóa</b> bên dưới.</li>
          <li>Bật <b>Tự động gửi lại khi server trả lỗi</b> nếu thấy, rồi bấm <b>Thêm</b>.</li>
        </ol>
        {copy}
        <Ext href={`${SEPAY}/webhooks`}>Mở mục Webhooks</Ext>
      </>
    ),
  },
  {
    title: "Lưu và chuyển thử",
    body: () => (
      <>
        <ol className="fn-guide">
          <li>Bấm <b>Lưu</b> bên dưới để Unitas nhận khóa.</li>
          <li>Vào <b>Thanh toán → Đóng tiền</b>, quét mã QR và chuyển thử. Giữ nguyên nội dung chuyển khoản app điền sẵn.</li>
          <li>Vài giây sau tiền tự vào quỹ và cả phòng được báo. Mở lại mục này sẽ thấy <b>Đang hoạt động</b>.</li>
        </ol>
        <p className="fn-dlg-hint">Từ giờ thành viên chỉ cần quét mã và chuyển khoản, không phải bấm báo nữa.</p>
      </>
    ),
  },
];

function Trouble() {
  return (
    <details className="fn-more">
      <summary>Tiền chuyển rồi mà app chưa ghi nhận?</summary>
      <ul className="fn-guide">
        <li>Đợi vài phút: máy chủ đang ngủ thì SePay tự gửi lại (tối đa 7 lần trong khoảng nửa giờ).</li>
        <li>Xem <Ext href={`${SEPAY}/webhookslog`}>Nhật ký webhooks</Ext> của SePay: dòng lỗi thì bấm vào xem chi tiết và gửi lại.</li>
        <li>Lỗi xác thực (401): khóa bên SePay khác khóa trong app. Bấm <b>Đổi khóa</b> rồi dán khóa mới vào webhook.</li>
        <li>Người chuyển xóa mất nội dung chuyển khoản: tiền vẫn vào nhưng app không biết của ai, sẽ hiện ở <b>Tiền vào chưa rõ</b> trong Thanh toán để bạn chọn người.</li>
      </ul>
    </details>
  );
}

// ---------- Thủ quỹ bật / xem / tắt tự xác nhận ----------
export function SepayDialog({ onClose, onNotice }) {
  const { data, error, busy, run } = useSepay();
  const [key, setKey] = useState("");
  const [step, setStep] = useState(0);
  const [asking, setAsking] = useState(false);

  const start = () => {
    setKey(newKey());
    setStep(data?.connected ? 2 : 0); // đổi khóa: chỉ cần làm lại bước webhook
  };
  const connect = async (e) => {
    e.preventDefault();
    if (step < STEPS.length - 1) return setStep(step + 1);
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
  const last = step === STEPS.length - 1;

  if (asking) {
    return (
      <ConfirmDialog title="Tắt tự xác nhận?" confirmLabel="Tắt" busy={busy} onConfirm={off} onCancel={() => setAsking(false)}>
        Thành viên sẽ phải báo đã chuyển và bạn xác nhận tay như trước. Nhớ xóa cả webhook bên SePay.
      </ConfirmDialog>
    );
  }

  const copy = data && (
    <>
      <CopyRow label="Địa chỉ webhook" value={data.webhookUrl} />
      {localUrl && <p className="fn-dlg-hint is-bad">Địa chỉ này chỉ dùng thử trên máy, SePay không gọi tới được.</p>}
      <CopyRow label="Khóa API Key" value={key} />
      <details className="fn-more">
        <summary>SePay tự cấp khóa khác?</summary>
        <input className="fn-dlg-input" type="text" autoComplete="off" spellCheck="false" aria-label="Khóa SePay cấp" value={key} onChange={(e) => e.target.value && setKey(e.target.value)} />
      </details>
      <p className="fn-dlg-hint">Khóa chỉ hiện lần này, đừng gửi cho ai.</p>
    </>
  );
  const Body = STEPS[step].body;

  return (
    <Shell id="fn-sepay-title" title="Tự xác nhận đóng tiền" subtitle="SePay báo khi có tiền vào tài khoản, app tự ghi nhận đúng người." busy={busy} onClose={onClose}>
      <form className="pf-body fn-dlg" onSubmit={connect} noValidate>
        {!data ? (
          !error && <p className="fn-dlg-hint">Đang tải…</p>
        ) : key ? (
          <>
            <ol className="fn-steps" aria-label="Các bước">
              {STEPS.map((s, i) => (
                <li key={s.title} className={i === step ? "is-on" : i < step ? "is-done" : ""}>
                  <button type="button" onClick={() => setStep(i)} aria-current={i === step ? "step" : undefined} aria-label={`Bước ${i + 1}: ${s.title}`}>
                    {i < step ? "✓" : i + 1}
                  </button>
                </li>
              ))}
            </ol>
            <h3 className="fn-step-title">Bước {step + 1}. {STEPS[step].title}</h3>
            <Body copy={copy} />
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
              <button className="fn-link" type="button" onClick={start}>Đổi khóa</button>
              <button className="fn-link" type="button" onClick={() => setAsking(true)}>Tắt tự xác nhận</button>
            </div>
            <Trouble />
          </>
        ) : (
          <>
            <ul className="fn-guide">
              <li>Thành viên quét mã QR và chuyển khoản, quỹ tự cộng tiền. Không ai phải bấm báo hay xác nhận.</li>
              <li>Cần một tài khoản <b>SePay</b> (dịch vụ báo biến động số dư) nối với tài khoản nhận tiền quỹ. Làm một lần, khoảng 10 phút, theo 4 bước.</li>
              <li>Nên dùng tài khoản riêng cho quỹ. App chỉ nhận tiền vào, không đọc số dư.</li>
            </ul>
            {!data.hasBank && <p className="fn-dlg-error">Hãy thêm tài khoản nhận tiền trước.</p>}
          </>
        )}
        {error && <p className="fn-dlg-error" role="alert">{error}</p>}
        <footer className="pf-foot">
          <button
            className="pf-btn pf-btn--ghost"
            type="button"
            disabled={busy}
            onClick={!key ? onClose : step > 0 && !data?.connected ? () => setStep(step - 1) : () => setKey("")}
          >
            {!key ? "Đóng" : step > 0 && !data?.connected ? "Quay lại" : "Hủy"}
          </button>
          {data && key && <button className="pf-btn" type="submit" disabled={busy}>{busy ? "Đang lưu…" : last ? "Lưu" : "Tiếp"}</button>}
          {data && !key && !data.connected && <button className="pf-btn" type="button" disabled={!data.hasBank} onClick={start}>Bắt đầu</button>}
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
