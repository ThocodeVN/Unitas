import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Avatar from "./Avatar";
import AvatarDialog from "./AvatarDialog";
import { ProfileDialog, PasswordDialog } from "./ProfileDialogs";
import { BankAccountDialog } from "./BankQr";
import { bankByBin } from "../utils/vietqr";
import { THEMES, getTheme, setTheme } from "../utils/theme";
import { useInstallAction } from "./InstallApp";

const ROLE_LABEL = { TREASURER: "Thủ quỹ", MEMBER: "Thành viên" };

const svgProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
};

const ChevronIcon = () => (
  <svg className="um-chevron" {...svgProps}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);
const CameraIcon = () => (
  <svg {...svgProps}>
    <path d="M4 8h3l1.5-2h7L17 8h3v11H4z" />
    <circle cx="12" cy="13" r="3.5" />
  </svg>
);
const UserIcon = () => (
  <svg {...svgProps}>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M5 20c0-3.5 3.1-6 7-6s7 2.5 7 6" />
  </svg>
);
const LockIcon = () => (
  <svg {...svgProps}>
    <rect x="5" y="11" width="14" height="9" rx="2.5" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);
const QrIcon = () => (
  <svg {...svgProps}>
    <rect x="4" y="4" width="6" height="6" rx="1" />
    <rect x="14" y="4" width="6" height="6" rx="1" />
    <rect x="4" y="14" width="6" height="6" rx="1" />
    <path d="M14 14h2v2h-2zM18 14h2M14 18h2M18 18h2v2" />
  </svg>
);
const ThemeIcon = () => (
  <svg {...svgProps}>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor" stroke="none" />
  </svg>
);
const PhoneIcon = () => (
  <svg {...svgProps}>
    <rect x="7" y="3" width="10" height="18" rx="2.5" />
    <path d="M11 18h2" />
  </svg>
);
const LogoutIcon = () => (
  <svg {...svgProps}>
    <path d="M10 5H6v14h4" />
    <path d="m14 8 4 4-4 4" />
    <path d="M18 12H9" />
  </svg>
);

export default function UserMenu({ user, role, roomName, onLogout, onUserChange }) {
  const [open, setOpen] = useState(false);
  const [theme, setThemeState] = useState(getTheme);
  const [dialog, setDialog] = useState(null); // "avatar" | "profile" | "password"
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  const { mode: installMode, install, guideEl: installGuide } = useInstallAction();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const openDialog = (name) => {
    setOpen(false);
    setDialog(name);
  };
  const openAvatar = () => openDialog("avatar");
  const closeDialog = () => setDialog(null);

  // Gộp vào user cũ để giữ các trường API không trả lại (vd hasPassword)
  const applyUser = (updated) => onUserChange({ ...user, ...updated });

  const logout = async () => {
    setBusy(true);
    await onLogout();
  };

  const bank = user.bank?.account ? bankByBin(user.bank?.bin) : null;
  const changeTheme = (value) => {
    setTheme(value);
    setThemeState(value);
  };

  return (
    <>
      <div className="um" ref={ref}>
        <button
          type="button"
          className="um-trigger"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <Avatar user={user} size={34} />
          <span className="um-name">{user.fullName}</span>
          <ChevronIcon />
        </button>

        {open && (
          <div className="um-panel" role="menu">
            <div className="um-profile">
              <div className="um-avatar-wrap">
                <Avatar user={user} size={72} />
                <button
                  type="button"
                  className="um-edit"
                  aria-label="Đổi ảnh đại diện"
                  onClick={openAvatar}
                >
                  <CameraIcon />
                </button>
              </div>
              <span className="um-fullname">{user.fullName}</span>
              <span className="um-email">{user.email}</span>
              {(role || roomName) && (
                <span className="um-meta">
                  {role && (
                    <span className={`db-badge um-role ${role === "TREASURER" ? "db-badge--gold" : ""}`}>
                      {ROLE_LABEL[role]}
                    </span>
                  )}
                  {roomName && <span className="um-room">{roomName}</span>}
                </span>
              )}
            </div>

            <div className="um-actions">
              <button type="button" className="um-item" role="menuitem" onClick={() => openDialog("profile")}>
                <UserIcon />
                <span className="um-item-text">
                  Chỉnh sửa hồ sơ
                  <small>@{user.username}{user.phone ? ` · ${user.phone}` : ""}</small>
                </span>
              </button>
              <button type="button" className="um-item" role="menuitem" onClick={() => openDialog("bank")}>
                <QrIcon />
                <span className="um-item-text">
                  Tài khoản nhận tiền
                  {bank ? (
                    <small>{bank.name} ••{user.bank.account.slice(-4)} · có mã QR</small>
                  ) : (
                    <small className={role === "TREASURER" ? "is-warn" : ""}>
                      {role === "TREASURER" ? "Chưa có: cả phòng chưa quét QR đóng tiền được" : "Chưa thêm"}
                    </small>
                  )}
                </span>
              </button>
              <button type="button" className="um-item" role="menuitem" onClick={() => openDialog("password")}>
                <LockIcon /> Đổi mật khẩu
              </button>
              {installMode && (
                <button
                  type="button"
                  className="um-item"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    install();
                  }}
                >
                  <PhoneIcon />
                  <span className="um-item-text">
                    Cài app lên máy
                    <small>Mở Unitas từ màn hình chính</small>
                  </span>
                </button>
              )}

              <div className="um-theme" role="group" aria-label="Giao diện">
                <span><ThemeIcon /> Giao diện</span>
                <div className="um-seg">
                  {THEMES.map((t) => (
                    <button
                      key={t.value}
                      type="button"
                      className={theme === t.value ? "is-on" : ""}
                      aria-pressed={theme === t.value}
                      onClick={() => changeTheme(t.value)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="um-actions um-actions--end">
              <button
                type="button"
                className="um-item um-item--danger"
                role="menuitem"
                disabled={busy}
                onClick={logout}
              >
                <LogoutIcon /> {busy ? "Đang đăng xuất…" : "Đăng xuất"}
              </button>
            </div>
          </div>
        )}
        {open && <button type="button" className="um-scrim" aria-label="Đóng menu tài khoản" onClick={() => setOpen(false)} />}
      </div>
      {installGuide}

      {dialog === "avatar" &&
        createPortal(
          <AvatarDialog
            user={user}
            onClose={closeDialog}
            onSaved={(updated) => {
              applyUser(updated);
              closeDialog();
            }}
          />,
          document.body,
        )}

      {dialog === "profile" &&
        createPortal(
          <ProfileDialog
            user={user}
            onClose={closeDialog}
            onSaved={(updated) => {
              applyUser(updated);
              closeDialog();
            }}
          />,
          document.body,
        )}

      {dialog === "bank" && (
        <BankAccountDialog
          user={user}
          onClose={closeDialog}
          onSaved={(updated) => {
            applyUser(updated);
            closeDialog();
          }}
        />
      )}

      {/* Đổi mật khẩu tự hiện màn "Đã đổi" rồi người dùng bấm Xong mới đóng */}
      {dialog === "password" &&
        createPortal(
          <PasswordDialog
            user={user}
            onClose={closeDialog}
            onSaved={applyUser}
          />,
          document.body,
        )}
    </>
  );
}
