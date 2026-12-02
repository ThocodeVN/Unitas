import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import ConfirmDialog from "../components/ConfirmDialog";
import QrDialog from "../components/QrDialog";
import { leaveRoom, regenerateInviteCode, renameRoom } from "../services/roomApi";
import { formatVND } from "../utils/format";

export default function RoomSettings() {
  const { me, room, isTreasurer, onLeft, onRoomChange } = useOutletContext();
  const [dialog, setDialog] = useState(false);
  const [newName, setNewName] = useState(null); // đang sửa tên phòng
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const inviteLink = `${window.location.origin}/?join=${room.inviteCode}`;
  const members = room.listMember || [];
  const hasOtherMembers = members.some(
    (member) => String(member._id) !== String(me._id),
  );
  // Thủ quỹ phải chuyển quyền trước; thành viên thường rời lúc nào cũng được
  const blockedLeave = isTreasurer && hasOtherMembers;
  const lastOne = !hasOtherMembers;

  const copy = async (value, message) => {
    try {
      await navigator.clipboard.writeText(value);
      setError("");
      setToast(message);
      window.setTimeout(() => setToast(""), 2200);
    } catch {
      setError("Không sao chép được. Hãy chọn và sao chép mã mời thủ công.");
    }
  };

  // Đổi tên phòng / đổi mã mời (chỉ thủ quỹ)
  const runRoomAction = async (action, message) => {
    setBusy(true);
    setError("");
    try {
      onRoomChange(await action());
      setToast(message);
      window.setTimeout(() => setToast(""), 2200);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveName = async (event) => {
    event.preventDefault();
    const name = (newName || "").trim();
    if (!name || name === room.roomName) {
      setNewName(null);
      return;
    }
    if (await runRoomAction(() => renameRoom(room._id, name), "Đã đổi tên phòng")) setNewName(null);
  };

  const leave = async () => {
    setBusy(true);
    setError("");
    try {
      await leaveRoom();
      onLeft();
    } catch (err) {
      setError(err.message);
      setBusy(false);
      setDialog(false);
    }
  };

  return (
    <>
      <section className="db-welcome">
        <div>
          <p className="db-eyebrow">{isTreasurer ? "Quản lý" : "Phòng của bạn"}</p>
          <h2 className="db-welcome-title">Cài đặt phòng</h2>
          <p className="db-hello">Thông tin và mã mời của {room.roomName}.</p>
        </div>
      </section>

      {error && (
        <div className="db-inline-alert" role="alert">
          {error}
        </div>
      )}

      <div className="db-grid2">
        <section className="db-card">
          <h2>Thông tin phòng</h2>
          <dl className="db-settings-list">
            <div>
              <dt>Tên phòng</dt>
              <dd>
                {newName === null ? (
                  <>
                    {room.roomName}
                    {isTreasurer && (
                      <button className="db-btn db-btn--ghost db-btn--sm" type="button" style={{ marginLeft: 8 }} onClick={() => setNewName(room.roomName)}>
                        Đổi tên
                      </button>
                    )}
                  </>
                ) : (
                  <form onSubmit={saveName} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <input
                      id="room-name"
                      className="db-input"
                      value={newName}
                      maxLength={100}
                      autoFocus
                      aria-label="Tên phòng mới"
                      onChange={(e) => setNewName(e.target.value)}
                    />
                    <button className="db-btn db-btn--sm" type="submit" disabled={busy}>Lưu</button>
                    <button className="db-btn db-btn--ghost db-btn--sm" type="button" onClick={() => setNewName(null)}>Hủy</button>
                  </form>
                )}
              </dd>
            </div>
            <div>
              <dt>Ngày tạo</dt>
              <dd>
                {room.createDate
                  ? new Date(room.createDate).toLocaleDateString("vi-VN")
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Số dư quỹ</dt>
              <dd>{formatVND(room.fundBalance)}</dd>
            </div>
            <div>
              <dt>Thành viên</dt>
              <dd>{members.length}</dd>
            </div>
          </dl>
        </section>

        <section className="db-card">
          <h2>Mời thành viên</h2>
          <p className="db-card-copy">
            Người dùng gửi yêu cầu bằng mã này sẽ được đưa vào danh sách chờ
            duyệt.
          </p>
          <div className="db-code-box">{room.inviteCode}</div>
          <div className="db-btn-row">
            <button
              className="db-btn db-btn--sm"
              type="button"
              onClick={() => copy(room.inviteCode, "Đã sao chép mã mời")}
            >
              Sao chép mã
            </button>
            <button
              className="db-btn db-btn--ghost db-btn--sm"
              type="button"
              onClick={() => setShowQr(true)}
            >
              Hiện mã QR
            </button>
            <button
              className="db-btn db-btn--ghost db-btn--sm"
              type="button"
              onClick={() => copy(inviteLink, "Đã sao chép liên kết mời")}
            >
              Sao chép liên kết
            </button>
            {isTreasurer && (
              <button
                className="db-btn db-btn--ghost db-btn--sm"
                type="button"
                disabled={busy}
                onClick={() => setConfirmRegen(true)}
              >
                Đổi mã mời
              </button>
            )}
          </div>
        </section>
      </div>

      <section className="db-card db-danger">
        <div>
          <h2>Rời phòng</h2>
          <p className="db-card-copy">
            {lastOne
              ? "Bạn là người cuối cùng trong phòng. Rời đi sẽ xóa phòng này."
              : blockedLeave
                ? "Hãy chuyển quyền thủ quỹ cho thành viên khác trước khi rời phòng."
                : "Bạn có thể rời phòng bất cứ lúc nào. Muốn quay lại cần gửi yêu cầu tham gia mới."}
          </p>
        </div>
        <button
          className="db-btn db-btn--outline-danger"
          type="button"
          disabled={blockedLeave || busy}
          onClick={() => setDialog(true)}
        >
          Rời phòng
        </button>
      </section>

      {dialog && (
        <ConfirmDialog
          title="Rời phòng?"
          confirmLabel="Rời phòng"
          danger
          busy={busy}
          onCancel={() => setDialog(false)}
          onConfirm={leave}
        >
          {lastOne
            ? "Phòng sẽ bị xóa vì bạn là thành viên cuối cùng."
            : "Các lịch trực chưa làm của bạn sẽ bị xóa. Muốn quay lại bạn cần gửi yêu cầu tham gia mới."}
        </ConfirmDialog>
      )}

      {confirmRegen && (
        <ConfirmDialog
          title="Đổi mã mời mới?"
          confirmLabel="Đổi mã"
          busy={busy}
          onCancel={() => setConfirmRegen(false)}
          onConfirm={async () => {
            if (await runRoomAction(() => regenerateInviteCode(room._id), "Đã đổi mã mời mới")) setConfirmRegen(false);
          }}
        >
          Mã <strong>{room.inviteCode}</strong> và liên kết mời cũ sẽ không dùng được nữa. Dùng khi lỡ chia sẻ mã cho người lạ.
        </ConfirmDialog>
      )}

      {showQr && (
        <QrDialog
          room={room}
          link={inviteLink}
          onCopy={copy}
          onClose={() => setShowQr(false)}
        />
      )}
      {toast && (
        <div className="db-toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
