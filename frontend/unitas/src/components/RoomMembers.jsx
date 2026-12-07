import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import Avatar from "./Avatar";
import { Shell } from "./ProfileDialogs";
import ConfirmDialog from "./ConfirmDialog";
import {
  approveMember,
  rejectMember,
  transferTreasurer,
  removeMember,
} from "../services/roomApi";
import { refundMember } from "../services/billApi";
import { formatVND } from "../utils/format";

const ROLE_LABEL = { TREASURER: "Thủ quỹ", MEMBER: "Thành viên" };
const same = (a, b) => String(a) === String(b);

// Bảng quyết toán của một thành viên với quỹ (trước khi mời ra)
function SettlementDetails({ settlement: s, busy, paidBack, onPaidBack }) {
  if (s.clear) return <p>Đã quyết toán xong: không nợ quỹ, quỹ không giữ tiền dư, không còn khoản nào đang chờ.</p>;
  return (
    <ul className="db-settle-list">
      {s.debt > 0 && <li><strong>Còn nợ quỹ {formatVND(s.debt)}.</strong> Nhắc người này đóng nốt ở trang Thanh toán.</li>}
      {s.credit > 0 && (
        <li>
          <strong>Quỹ đang giữ {formatVND(s.credit)} tiền đóng dư</strong> của người này.
          <label className="db-settle-check">
            <input type="checkbox" checked={paidBack} disabled={busy} onChange={(e) => onPaidBack(e.target.checked)} />
            <span>Tôi đã trả lại số này, trừ vào quỹ</span>
          </label>
        </li>
      )}
      {s.owedToMember.count > 0 && (
        <li>
          <strong>{s.owedToMember.count} khoản trả trước ({formatVND(s.owedToMember.amount)}) đang chờ duyệt.</strong>{" "}
          Duyệt hoặc từ chối ở mục "Khoản trả trước" trang Thanh toán.
        </li>
      )}
      {s.pending.count > 0 && (
        <li>
          <strong>{s.pending.count} lần báo đóng ({formatVND(s.pending.amount)}) đang chờ xác nhận.</strong> Xử lý ở trang
          Thanh toán trước khi mời ra.
        </li>
      )}
    </ul>
  );
}

// Danh sách thành viên + yêu cầu tham gia, nằm trong trang Cài đặt phòng
export default function RoomMembers() {
  const { me, room, isTreasurer, onRoomChange } = useOutletContext();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState(null);
  const members = room.listMember || [];
  const requests = room.pendingMembers || [];

  const [settleReason, setSettleReason] = useState("");
  const [paidBack, setPaidBack] = useState(false);
  // Còn việc chưa xong (ngoài phần tiền dư vừa trả lại) thì phải ghi lý do
  const open = dialog?.settlement;
  const needReason = Boolean(open && (open.debt > 0 || open.owedToMember.count > 0 || (open.credit > 0 && !paidBack)));

  const run = async (action) => {
    setBusy(true);
    setError("");
    try {
      onRoomChange(await action());
      setDialog(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Mời ra: chưa quyết toán xong thì máy chủ trả về bảng quyết toán để thủ quỹ xử lý
  const removeOrSettle = async (member) => {
    setBusy(true);
    setError("");
    try {
      onRoomChange(await removeMember(room._id, member._id));
      setDialog(null);
    } catch (err) {
      if (err.status === 409 && err.data?.settlement) {
        setSettleReason("");
        setPaidBack(false);
        setDialog({ type: "settle", member, settlement: err.data.settlement });
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  };

  // Mời ra sau khi xem quyết toán. paidBack: thủ quỹ đã tự trả lại tiền dư -> trừ quỹ trước rồi mới mời ra
  const removeSettled = () => {
    const { member, settlement: s } = dialog;
    if (s.pending.count) return setError("Hãy xác nhận hoặc từ chối các lần báo đóng đang chờ ở trang Thanh toán trước.");
    if (needReason && !settleReason.trim()) return setError("Ghi lý do để cả phòng biết vì sao vẫn mời ra khi chưa quyết toán xong.");
    run(async () => {
      if (paidBack && s.credit > 0) {
        const { settlement } = await refundMember(member._id, "ACCOUNT");
        setPaidBack(false);
        setDialog({ type: "settle", member, settlement }); // lỡ bước sau lỗi thì không trừ quỹ hai lần
      }
      return removeMember(room._id, member._id, needReason ? { force: true, reason: settleReason.trim() } : undefined);
    });
  };

  return (
    <>
      {error && (
        <div className="db-inline-alert" role="alert">
          {error}
        </div>
      )}

        {isTreasurer && requests.length > 0 && (
        <section className="db-card rs-requests">
          <div className="db-card-heading">
            <h2>Yêu cầu tham gia</h2>
            <span className="db-status">{requests.length} đang chờ</span>
          </div>
            <ul className="db-members">
              {requests.map((request) => (
                <li className="db-member" key={request._id}>
                  <Avatar user={request} size={38} />
                  <div className="db-member-info">
                    <span className="db-member-name"><span>{request.fullName}</span></span>
                    <span className="db-member-sub">@{request.username}</span>
                  </div>
                  <div className="db-request-actions">
                    <button
                      className="db-btn db-btn--outline-danger db-btn--sm"
                      type="button"
                      disabled={busy}
                      onClick={() => setDialog({ type: "reject", member: request })}
                    >
                      Từ chối
                    </button>
                    <button
                      className="db-btn db-btn--sm"
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        run(() => approveMember(room._id, request._id))
                      }
                    >
                      Duyệt
                    </button>
                  </div>
                </li>
              ))}
            </ul>
        </section>
        )}

      <section className="db-card">
        <div className="db-card-heading">
          <h2>Thành viên <small className="rs-count">{members.length} người</small></h2>
        </div>
        <ul className="rs-people">
          {members.map((member) => {
            const isMe = same(member._id, me._id);
            return (
              <li className="rs-person" key={member._id}>
                <Avatar user={isMe ? { ...member, avatar: me.avatar, fullName: me.fullName } : member} size={64} />
                <div className="rs-person-info">
                  <strong>{member.fullName}{isMe ? " (bạn)" : ""}</strong>
                  <small>@{member.username}</small>
                </div>
                <span className={`rs-role${member.roleInRoom === "TREASURER" ? " is-gold" : ""}`}>{ROLE_LABEL[member.roleInRoom] || "Thành viên"}</span>
                {isTreasurer && !isMe && (
                  <button className="rs-more" type="button" aria-label={`Tùy chọn cho ${member.fullName}`} disabled={busy} onClick={() => setDialog({ type: "menu", member })}>⋯</button>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {dialog?.type === "menu" && (
        <Shell id="rs-menu-title" title={dialog.member.fullName} subtitle={`@${dialog.member.username}`} onClose={() => setDialog(null)}>
          <div className="pf-body rs-sheet">
            <button className="pf-btn pf-btn--ghost" type="button" onClick={() => setDialog({ type: "transfer", member: dialog.member })}>Chuyển quyền thủ quỹ</button>
            <button className="pf-btn pf-btn--ghost is-danger" type="button" onClick={() => setDialog({ type: "remove", member: dialog.member })}>Mời ra khỏi phòng</button>
          </div>
        </Shell>
      )}

      {dialog?.type === "remove" && (
        <ConfirmDialog
          title="Mời thành viên ra khỏi phòng?"
          confirmLabel="Mời ra"
          danger
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={() => removeOrSettle(dialog.member)}
        >
          <strong>{dialog.member.fullName}</strong> sẽ không còn ở trong phòng. Các việc phòng chưa làm của
          người này sẽ bị bỏ; các khoản đã đóng và đã chi vẫn được giữ trong lịch sử.
        </ConfirmDialog>
      )}

      {dialog?.type === "settle" && (
        <ConfirmDialog
          title={`Quyết toán với ${dialog.member.fullName}`}
          confirmLabel={needReason ? "Vẫn mời ra" : "Mời ra"}
          danger
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={removeSettled}
        >
          <SettlementDetails settlement={dialog.settlement} busy={busy} paidBack={paidBack} onPaidBack={setPaidBack} />
          {needReason && !dialog.settlement.pending.count && (
            <label className="db-settle-reason">
              <span>Lý do vẫn mời ra (được báo cả phòng kèm số tiền)</span>
              <textarea
                rows="2"
                maxLength={200}
                value={settleReason}
                placeholder="VD: Bạn ấy đã trả tiền mặt trực tiếp cho thủ quỹ"
                onChange={(e) => setSettleReason(e.target.value)}
              />
            </label>
          )}
          {error && <p className="db-settle-error" role="alert">{error}</p>}
        </ConfirmDialog>
      )}

      {dialog?.type === "transfer" && (
        <ConfirmDialog
          title="Chuyển quyền thủ quỹ?"
          confirmLabel="Chuyển quyền"
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            run(() => transferTreasurer(room._id, dialog.member._id))
          }
        >
          Bạn sẽ trở thành thành viên thường, còn{" "}
          <strong>{dialog.member.fullName}</strong> sẽ quản lý phòng.
        </ConfirmDialog>
      )}

      {dialog?.type === "reject" && (
        <ConfirmDialog
          title="Từ chối yêu cầu?"
          confirmLabel="Từ chối"
          danger
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={() => run(() => rejectMember(room._id, dialog.member._id))}
        >
          <strong>{dialog.member.fullName}</strong> sẽ không được tham gia phòng.
        </ConfirmDialog>
      )}
    </>
  );
}
