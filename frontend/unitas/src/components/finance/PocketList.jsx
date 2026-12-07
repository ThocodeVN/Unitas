import { useEffect, useState } from "react";
import { PayQrDialog } from "../BankQr";
import { formatVND } from "../../utils/format";
import { approvePocket, listReimbursements, reimburseExpense, rejectPocket } from "../../services/billApi";
import { Shell } from "../ProfileDialogs";
import { Pill, shortDate } from "./kit";
import { ReasonDialog } from "./dialogs";

// Khoản thành viên tự trả tiền túi cho việc chung (ghi ở trang Giao dịch).
// Thủ quỹ: duyệt rồi trả lại ngay, hoặc duyệt để tự trừ vào tiền đóng tháng sau.
// Thành viên: xem khoản của mình đang ở bước nào.
// Trên trang chỉ hiện một thẻ tóm tắt (không có khoản nào thì ẩn); bấm vào mở cửa sổ có danh sách để xử lý.
export default function PocketList({ isTreasurer, open, onOpen, onClose, reload, onNotice, onCount, onChanged }) {
  const [data, setData] = useState(null);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [qrFor, setQrFor] = useState(null); // { item, mode: "approve" | "pay" }
  const [rejecting, setRejecting] = useState(null);

  useEffect(() => {
    let active = true;
    listReimbursements()
      .then((d) => {
        if (!active) return;
        setData(d);
        onCount?.(isTreasurer ? (d.pending?.length || 0) + (d.toRefund?.length || 0) : 0);
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [reload, isTreasurer, onCount]);

  const pending = data?.pending || [];
  const toRefund = data?.toRefund || [];
  const rejected = data?.rejected || [];
  const offsetting = data?.offsetting || [];
  const total = pending.length + toRefund.length + rejected.length + offsetting.length;
  if (!open && !total) return null;

  const act = async (item, fn, message) => {
    setBusyId(item._id);
    setError("");
    try {
      await fn();
      onNotice(message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId("");
      onChanged();
    }
  };
  const finishTransfer = () => {
    const { item, mode } = qrFor;
    setQrFor(null);
    if (mode === "approve") {
      act(item, () => approvePocket(item._id, "refund", "ACCOUNT"), `Đã duyệt và trả lại ${formatVND(item.amount)} cho ${item.paidBy.fullName}`);
    } else {
      act(item, () => reimburseExpense(item._id, "ACCOUNT"), `Đã trả lại ${formatVND(item.amount)} cho ${item.paidBy.fullName}`);
    }
  };
  const title = (item) => (isTreasurer ? `${item.paidBy.fullName} · ${item.title}` : item.title);
  const wantsNow = (item) => item.refundPreference === "NOW";

  const waiting = [...pending, ...toRefund];
  const summary = [
    pending.length && `${pending.length} chờ duyệt`,
    toRefund.length && `${toRefund.length} chờ trả lại`,
    offsetting.length && `${offsetting.length} trừ tháng sau`,
    rejected.length && `${rejected.length} bị từ chối`,
  ].filter(Boolean).join(" · ");

  return (
    <>
      {/* Thủ quỹ có khoản cần xử lý thì đã có nút ở đầu trang, không lặp lại ở đây */}
      {total > 0 && !(isTreasurer && waiting.length > 0) && (
        <section className="fn-card fn-row-card">
          <div>
            <h3>{isTreasurer ? "Khoản thành viên trả trước" : "Khoản bạn trả trước"}</h3>
            <p>{summary}</p>
          </div>
          {waiting.length > 0 && <strong>{formatVND(waiting.reduce((s, x) => s + x.amount, 0))}</strong>}
          <button className="fn-btn fn-btn--sm fn-btn--ghost" type="button" onClick={onOpen}>Xem</button>
        </section>
      )}

      {open && !qrFor && !rejecting && (
        <Shell
          id="fn-pockets-title"
          title={isTreasurer ? "Khoản thành viên trả trước" : "Khoản bạn trả trước"}
          subtitle={isTreasurer ? "Trả lại ngay, hoặc để tự trừ vào tiền đóng tháng sau." : "Thủ quỹ duyệt rồi trả lại, hoặc trừ vào tiền đóng tháng sau."}
          busy={Boolean(busyId)}
          onClose={onClose}
        >
          <div className="pf-body fn-pop">
            {error && <p className="fn-error" role="alert">{error}</p>}
            {!data && !error && <p className="fn-muted">Đang tải…</p>}
            {data && !total && <p className="fn-muted">✓ Không còn khoản nào cần xử lý.</p>}
            <ul className="fn-list">
        {pending.map((item) => (
          <li key={item._id} className="fn-item">
            <div className="fn-item-main">
              <strong>{title(item)}</strong>
              <small>
                {formatVND(item.amount)} · {item.category} · {shortDate(item.date)} · muốn {wantsNow(item) ? "trả lại ngay" : "trừ tháng sau"}
                {item.hasReceipt ? " · có ảnh" : ""}
              </small>
            </div>
            {isTreasurer ? (
              <div className="fn-item-actions">
                <button className="fn-btn fn-btn--ghost fn-btn--sm" type="button" disabled={busyId === item._id} onClick={() => setRejecting(item)}>Từ chối</button>
                <button className={`fn-btn fn-btn--sm ${wantsNow(item) ? "fn-btn--ghost" : "fn-btn--primary"}`} type="button" disabled={busyId === item._id} onClick={() => act(item, () => approvePocket(item._id, "offset"), `Đã duyệt, ${formatVND(item.amount)} trừ vào tháng sau của ${item.paidBy.fullName}`)}>
                  Trừ tháng sau
                </button>
                <button className={`fn-btn fn-btn--sm ${wantsNow(item) ? "fn-btn--primary" : "fn-btn--ghost"}`} type="button" disabled={busyId === item._id} onClick={() => setQrFor({ item, mode: "approve" })}>
                  Trả lại ngay
                </button>
              </div>
            ) : (
              <Pill tone="wait">Chờ duyệt</Pill>
            )}
          </li>
        ))}
        {toRefund.map((item) => (
          <li key={item._id} className="fn-item">
            <div className="fn-item-main">
              <strong>{title(item)}</strong>
              <small>{formatVND(item.amount)} · đã duyệt, chờ trả lại</small>
            </div>
            {isTreasurer ? (
              <button className="fn-btn fn-btn--primary fn-btn--sm" type="button" disabled={busyId === item._id} onClick={() => setQrFor({ item, mode: "pay" })}>Trả lại</button>
            ) : (
              <Pill tone="wait">Chờ trả lại</Pill>
            )}
          </li>
        ))}
        {rejected.map((item) => (
          <li key={item._id} className="fn-item">
            <div className="fn-item-main">
              <strong>{title(item)}</strong>
              <small>{formatVND(item.amount)} · chưa duyệt: {item.rejectNote || "không rõ lý do"}</small>
            </div>
            <Pill tone="bad">Bị từ chối</Pill>
          </li>
        ))}
        {offsetting.map((item) => (
          <li key={item._id} className="fn-item is-done">
            <div className="fn-item-main">
              <strong>{title(item)}</strong>
              <small>{formatVND(item.amount)} · tự trừ vào tiền đóng tháng sau</small>
            </div>
            {isTreasurer ? (
              <button className="fn-btn fn-btn--ghost fn-btn--sm" type="button" disabled={busyId === item._id} onClick={() => setQrFor({ item, mode: "pay" })}>Trả lại ngay</button>
            ) : (
              <Pill tone="ok">Trừ tháng sau</Pill>
            )}
          </li>
        ))}
      </ul>
          </div>
        </Shell>
      )}

      {qrFor && (
        <PayQrDialog
          title={`Chuyển trả ${qrFor.item.paidBy.fullName}`}
          subtitle={`Khoản trả trước "${qrFor.item.title}"`}
          bank={qrFor.item.paidBy.bank}
          amount={qrFor.item.amount}
          note={`Unitas tra lai ${qrFor.item.title}`}
          onClose={() => setQrFor(null)}
        >
          <div className="pf-foot">
            <button className="pf-btn pf-btn--ghost" type="button" onClick={() => setQrFor(null)}>Để sau</button>
            <button className="pf-btn" type="button" onClick={finishTransfer}>
              {qrFor.item.paidBy.bank ? "Tôi đã chuyển xong" : "Đã trả bằng cách khác"}
            </button>
          </div>
        </PayQrDialog>
      )}
      {rejecting && (
        <ReasonDialog
          title="Chưa duyệt khoản trả trước"
          subtitle={`${rejecting.paidBy.fullName} · ${rejecting.title} · ${formatVND(rejecting.amount)}`}
          placeholder="VD: thiếu ảnh hóa đơn, ghi sai số tiền"
          submitLabel="Báo lại cho người ghi"
          onClose={() => setRejecting(null)}
          onSubmit={async (note) => {
            const item = rejecting;
            await rejectPocket(item._id, note);
            setRejecting(null);
            onNotice(`Đã báo ${item.paidBy.fullName} sửa lại khoản "${item.title}"`);
            onChanged();
          }}
        />
      )}
    </>
  );
}
