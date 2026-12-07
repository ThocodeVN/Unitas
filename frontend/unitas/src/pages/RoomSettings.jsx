import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import ConfirmDialog from "../components/ConfirmDialog";
import RoomMembers from "../components/RoomMembers";
import { Shell } from "../components/ProfileDialogs";
import Icon from "../components/Icon";
import QrDialog from "../components/QrDialog";
import { leaveRoom, regenerateInviteCode, renameRoom } from "../services/roomApi";
import "../styles/roomSettings.css";

// Cài đặt phòng: thành viên, mã mời, thông tin phòng, rời phòng
export default function RoomSettings() {
  const { me, room, isTreasurer, onLeft, onRoomChange } = useOutletContext();
  const [dialog, setDialog] = useState(false);
  const [newName, setNewName] = useState(null); // đang sửa tên phòng
  const [invite, setInvite] = useState(""); // hộp thoại mời: code | qr | regen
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
      <div className="rs-page">
        {error && (
          <div className="db-inline-alert" role="alert">
            {error}
          </div>
        )}

        <section className="db-card rs-hero">
          <span className="rs-hero-icon"><Icon name="home" /></span>
          <div className="rs-hero-main">
            {newName === null ? (
              <>
                <div className="rs-hero-name">
                  <h2>{room.roomName}</h2>
                  {isTreasurer && <button className="rs-edit" type="button" onClick={() => setNewName(room.roomName)}>Đổi tên</button>}
                </div>
                {room.createDate && <p>Tạo ngày {new Date(room.createDate).toLocaleDateString("vi-VN")}</p>}
              </>
            ) : (
              <form onSubmit={saveName}>
                <input className="rs-input" value={newName} maxLength={100} autoFocus aria-label="Tên phòng mới" onChange={(e) => setNewName(e.target.value)} />
                <button className="db-btn db-btn--sm" type="submit" disabled={busy}>Lưu</button>
                <button className="rs-edit" type="button" onClick={() => setNewName(null)}>Hủy</button>
              </form>
            )}
          </div>
          {newName === null && <button className="db-btn" type="button" onClick={() => setInvite("code")}>+ Mời thành viên</button>}
        </section>

        <RoomMembers />

        <section className="db-card rs-leave">
          <div>
            <strong>Rời phòng</strong>
            <p>
              {lastOne
                ? "Bạn là người cuối cùng, rời đi sẽ xóa phòng này."
                : blockedLeave
                  ? "Bạn cần chuyển quyền thủ quỹ cho người khác trước."
                  : "Muốn quay lại, bạn cần gửi yêu cầu tham gia mới."}
            </p>
          </div>
          {!blockedLeave && <button className="db-btn db-btn--outline-danger db-btn--sm" type="button" disabled={busy} onClick={() => setDialog(true)}>Rời phòng</button>}
        </section>
      </div>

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

      {invite === "code" && (
        <Shell id="rs-invite-title" title="Mời thành viên" subtitle="Gửi mã này cho bạn cùng phòng. Họ nhập mã rồi chờ thủ quỹ duyệt." onClose={() => setInvite("")}>
          <div className="pf-body rs-invite">
            <div className="db-code-box">{room.inviteCode}</div>
            <div className="rs-invite-actions">
              <button className="pf-btn" type="button" onClick={() => copy(room.inviteCode, "Đã sao chép mã mời")}>Sao chép mã</button>
              <button className="pf-btn pf-btn--ghost" type="button" onClick={() => copy(inviteLink, "Đã sao chép liên kết mời")}>Sao chép liên kết</button>
              <button className="pf-btn pf-btn--ghost" type="button" onClick={() => setInvite("qr")}>Hiện mã QR</button>
              {isTreasurer && <button className="pf-btn pf-btn--ghost" type="button" onClick={() => setInvite("regen")}>Đổi mã mời</button>}
            </div>
            <p className="rs-invite-note" role="status">{error || toast}</p>
          </div>
        </Shell>
      )}

      {invite === "regen" && (
        <ConfirmDialog
          title="Đổi mã mời mới?"
          confirmLabel="Đổi mã"
          busy={busy}
          onCancel={() => setInvite("code")}
          onConfirm={async () => {
            if (await runRoomAction(() => regenerateInviteCode(room._id), "Đã đổi mã mời mới")) setInvite("code");
          }}
        >
          Mã <strong>{room.inviteCode}</strong> và liên kết mời cũ sẽ không dùng được nữa. Dùng khi lỡ chia sẻ mã cho người lạ.
        </ConfirmDialog>
      )}

      {invite === "qr" && (
        <QrDialog
          room={room}
          link={inviteLink}
          onCopy={copy}
          onClose={() => setInvite("code")}
        />
      )}
      {toast && invite !== "code" && (
        <div className="db-toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
