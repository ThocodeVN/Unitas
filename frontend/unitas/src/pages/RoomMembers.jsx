import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import Avatar from "../components/Avatar";
import ConfirmDialog from "../components/ConfirmDialog";
import {
  approveMember,
  rejectMember,
  transferTreasurer,
  removeMember,
} from "../services/roomApi";
import { getSettlement, refundMember } from "../services/billApi";
import { PayQrDialog } from "../components/BankQr";
import { formatVND } from "../utils/format";

const ROLE_LABEL = { TREASURER: "Thủ quỹ", MEMBER: "Thành viên" };
const same = (a, b) => String(a) === String(b);

// Bảng quyết toán của một thành viên với quỹ (trước khi mời ra)
function SettlementDetails({ settlement: s, busy, onRefund }) {
  if (s.clear) return <p>Đã quyết toán xong: không nợ quỹ, quỹ không giữ tiền dư, không còn khoản nào đang chờ.</p>;
  return (
    <ul className="db-settle-list">
      {s.debt > 0 && <li><strong>Còn nợ quỹ {formatVND(s.debt)}.</strong> Nhắc người này đóng nốt ở trang Thanh toán.</li>}
      {s.credit > 0 && (
        <li>
          <strong>Quỹ đang giữ {formatVND(s.credit)} tiền đóng dư</strong> của người này.
          <span className="db-settle-actions">
            <button className="db-btn db-btn--sm" type="button" disabled={busy} onClick={() => onRefund("ACCOUNT")}>
              Trả lại từ quỹ
            </button>
          </span>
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

export default function RoomMembers() {
  const { me, room, isTreasurer, onRoomChange } = useOutletContext();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState(null);
  const members = room.listMember || [];
  const requests = room.pendingMembers || [];

  const [settleReason, setSettleReason] = useState("");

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
        setDialog({ type: "settle", member, settlement: err.data.settlement });
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  };

  // Trả lại tiền đóng dư rồi tải lại bảng quyết toán
  // Trả lại chuyển khoản: mở mã VietQR của thành viên (có sẵn số tiền), chuyển xong mới ghi nhận
  const [refundQr, setRefundQr] = useState(null); // { member, amount, bank }
  const openRefundQr = async (member, settlement) => {
    setBusy(true);
    try {
      const { bank } = await getSettlement(member._id);
      setRefundQr({ member, amount: settlement.credit, bank });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const refund = async (member, source) => {
    setBusy(true);
    setError("");
    try {
      const { settlement } = await refundMember(member._id, source);
      setDialog({ type: "settle", member, settlement });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="db-welcome">
        <div>
          <p className="db-eyebrow">Phòng của bạn</p>
          <h2 className="db-welcome-title">Thành viên</h2>
          <p className="db-hello">
            {members.length} thành viên trong {room.roomName}.
          </p>
        </div>
      </section>

      {error && (
        <div className="db-inline-alert" role="alert">
          {error}
        </div>
      )}

      <div className={isTreasurer ? "db-grid2 db-member-panels" : undefined}>
        <section className="db-card">
          <div className="db-card-heading">
            <h2>Danh sách thành viên</h2>
            <span className="db-status">{members.length} người</span>
          </div>
          <ul className="db-members">
            {members.map((member) => {
              const isMe = same(member._id, me._id);
              return (
                <li className="db-member" key={member._id}>
                  <Avatar
                    user={
                      isMe
                        ? { ...member, avatar: me.avatar, fullName: me.fullName }
                        : member
                    }
                    size={40}
                  />
                  <div className="db-member-info">
                    <span className="db-member-name">
                      {member.fullName}
                      {isMe && <span className="db-you">Bạn</span>}
                    </span>
                    <span className="db-member-sub">@{member.username}</span>
                  </div>
                  <span
                    className={`db-badge ${member.roleInRoom === "TREASURER" ? "db-badge--gold" : ""}`}
                  >
                    {ROLE_LABEL[member.roleInRoom] || "Thành viên"}
                  </span>
                  {isTreasurer && !isMe && (
                    <>
                      <button
                        className="db-btn db-btn--ghost db-btn--sm"
                        type="button"
                        disabled={busy}
                        onClick={() => setDialog({ type: "transfer", member })}
                      >
                        Chuyển quyền
                      </button>
                      <button
                        className="db-btn db-btn--outline-danger db-btn--sm"
                        type="button"
                        disabled={busy}
                        onClick={() => setDialog({ type: "remove", member })}
                      >
                        Mời ra
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        {isTreasurer && (
        <section className="db-card">
          <div className="db-card-heading">
            <h2>Yêu cầu tham gia</h2>
            <span className="db-status">{requests.length} đang chờ</span>
          </div>
          {requests.length === 0 ? (
            <p className="db-empty">Không có yêu cầu nào đang chờ duyệt.</p>
          ) : (
            <ul className="db-members">
              {requests.map((request) => (
                <li className="db-member" key={request._id}>
                  <Avatar user={request} size={38} />
                  <div className="db-member-info">
                    <span className="db-member-name">{request.fullName}</span>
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
          )}
        </section>
        )}
      </div>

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
          confirmLabel={dialog.settlement.clear ? "Mời ra" : "Vẫn mời ra"}
          danger
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            const s = dialog.settlement;
            if (s.clear) return run(() => removeMember(room._id, dialog.member._id));
            if (s.pending.count) return setError("Hãy xác nhận hoặc từ chối các lần báo đóng đang chờ ở trang Thanh toán trước.");
            if (!settleReason.trim()) return setError("Ghi lý do để cả phòng biết vì sao vẫn mời ra khi chưa quyết toán xong.");
            run(() => removeMember(room._id, dialog.member._id, { force: true, reason: settleReason.trim() }));
          }}
        >
          <SettlementDetails
            settlement={dialog.settlement}
            busy={busy}
            onRefund={(source) => (source === "ACCOUNT" ? openRefundQr(dialog.member, dialog.settlement) : refund(dialog.member, source))}
          />
          {!dialog.settlement.clear && !dialog.settlement.pending.count && (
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
        </ConfirmDialog>
      )}

      {refundQr && (
        <PayQrDialog
          title={`Trả lại tiền dư cho ${refundQr.member.fullName}`}
          subtitle="Quét mã bằng app ngân hàng của bạn rồi bấm đã chuyển."
          bank={refundQr.bank}
          amount={refundQr.amount}
          note="Unitas tra lai tien dong du"
          onClose={() => setRefundQr(null)}
        >
          <div className="pf-foot">
            <button className="pf-btn pf-btn--ghost" type="button" onClick={() => setRefundQr(null)}>
              Để sau
            </button>
            <button
              className="pf-btn"
              type="button"
              disabled={busy}
              onClick={async () => {
                const { member } = refundQr;
                setRefundQr(null);
                await refund(member, "ACCOUNT");
              }}
            >
              {refundQr.bank ? "Tôi đã chuyển xong" : "Đã chuyển bằng cách khác"}
            </button>
          </div>
        </PayQrDialog>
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
