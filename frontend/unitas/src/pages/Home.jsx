import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import logo from "../assets/unitas-logo-white.png";
import PendingView from "../components/PendingView";
import RoomSetup from "../components/RoomSetup";
import UserMenu from "../components/UserMenu";
import DashboardLayout from "../components/DashboardLayout";
import { getMe, logout } from "../services/authApi";
import { disablePush } from "../utils/push";
import { getMyRoom } from "../services/roomApi";
import useLiveRefresh from "../utils/useLiveRefresh";
import "../styles/dashboard.css";

const JOIN_KEY = "unitas_join_code";

// Liên kết mời có dạng /?join=ABC123. Lưu mã lại để dùng sau khi đăng nhập
function captureInviteCode() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get("join");
  if (!code) return;

  const clean = code
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
  if (clean) sessionStorage.setItem(JOIN_KEY, clean);

  params.delete("join");
  const rest = params.toString();
  window.history.replaceState(
    null,
    "",
    window.location.pathname + (rest ? `?${rest}` : ""),
  );
}

export default function Home() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [user, setUser] = useState(null);
  const [room, setRoom] = useState(null);
  const [pending, setPending] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [connError, setConnError] = useState(false);

  useEffect(() => {
    captureInviteCode();
    let alive = true;

    (async () => {
      let me;
      try {
        me = await getMe();
      } catch (err) {
        if (!alive) return;
        if (err.status === 401) {
          // Chưa đăng nhập hoặc phiên đã hết hạn
          navigate("/login", { replace: true });
        } else {
          // Mất mạng / máy chủ lỗi: giữ nguyên đăng nhập, cho thử lại
          setConnError(true);
          setLoading(false);
        }
        return;
      }

      try {
        const data = await getMyRoom();
        if (alive) {
          setRoom(data.room);
          setPending(data.pending);
        }
      } catch (err) {
        // Keep the current error visible if room state could not be loaded.
        if (alive)
          setError({ message: err.message, unavailable: err.status === 404 });
      }

      if (alive) {
        setUser(me);
        setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [navigate, attempt]);

  // Thành viên mới, người xin vào, được thủ quỹ duyệt: tự cập nhật (lỗi thì giữ nguyên, lần sau thử lại)
  useLiveRefresh(
    () =>
      getMyRoom()
        .then((data) => {
          setRoom(data.room);
          setPending(data.pending);
        })
        .catch(() => {}),
    { paused: loading || !user },
  );

  // Đã có phòng hoặc đang chờ duyệt thì bỏ mã mời đã lưu
  useEffect(() => {
    if (room || pending) sessionStorage.removeItem(JOIN_KEY);
  }, [room, pending]);

  const retry = () => {
    setError(null);
    setConnError(false);
    setLoading(true);
    setAttempt((n) => n + 1);
  };

  // Có mạng lại thì tự thử lại
  useEffect(() => {
    if (!connError) return undefined;
    const again = () => {
      setConnError(false);
      setLoading(true);
      setAttempt((n) => n + 1);
    };
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [connError]);

  const handleLogout = async () => {
    try {
      await disablePush().catch(() => {}); // người đăng nhập sau trên máy này không nhận nhầm tin
      await logout();
    } catch {
      // Dù lỗi vẫn đưa về trang đăng nhập
    }
    navigate("/login", { replace: true });
  };

  const applyResult = (result) => {
    setRoom(result.room);
    setPending(result.pending);
  };

  const handleLeft = () => {
    setRoom(null);
    setPending(null);
    navigate("/", { replace: true });
  };

  if (connError) {
    return (
      <div className="db-page db-center pwa-conn">
        <div className="db-card db-pending">
          <h1 className="db-card-title db-card-title--lg">Không kết nối được</h1>
          <p className="db-card-sub">
            {navigator.onLine
              ? "Máy chủ đang khởi động hoặc tạm lỗi. Đợi vài giây rồi thử lại."
              : "Điện thoại đang mất mạng. Có mạng lại, Unitas sẽ tự tải tiếp."}
          </p>
          <button className="db-btn" type="button" onClick={retry}>
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  if (loading || !user) {
    return <div className="db-page db-center">Đang tải…</div>;
  }

  const myRole =
    room?.listMember?.find((m) => String(m._id) === String(user._id))
      ?.roleInRoom || null;

  if (pathname !== "/" && !room) {
    return <Navigate to="/" replace />;
  }

  // Thủ quỹ và thành viên dùng chung giao diện, mỗi trang tự ẩn nút theo vai trò
  if (room && myRole) {
    return (
      <DashboardLayout
        me={user}
        room={room}
        role={myRole}
        onLogout={handleLogout}
        onUserChange={setUser}
        onRoomChange={setRoom}
        onLeft={handleLeft}
      />
    );
  }

  let content;
  if (error?.unavailable) {
    content = (
      <div className="db-card db-pending">
        <h1 className="db-card-title db-card-title--lg">
          Không tìm thấy thông tin phòng
        </h1>
        <p className="db-card-sub">
          Không thể tải trạng thái phòng hiện tại. Vui lòng thử tải lại trước
          khi tiếp tục.
        </p>
        <button className="db-btn" type="button" onClick={retry}>
          Thử lại
        </button>
      </div>
    );
  } else if (error) {
    content = (
      <div className="db-card">
        <h2 className="db-card-title">Không tải được thông tin phòng</h2>
        <div className="db-alert" role="alert">
          {error.message}
        </div>
        <button className="db-btn" type="button" onClick={retry}>
          Thử lại
        </button>
      </div>
    );
  } else if (pending) {
    content = (
      <PendingView
        pending={pending}
        onCancelled={() => setPending(null)}
        onApproved={(approvedRoom) =>
          applyResult({ room: approvedRoom, pending: null })
        }
      />
    );
  } else {
    content = <RoomSetup user={user} onResult={applyResult} />;
  }

  return (
    <div className="db-page">
      <header className="db-header">
        <div className="db-header-inner">
          <div className="db-brand">
            <img src={logo} alt="" />
            <span>Unitas</span>
          </div>
          <UserMenu
            user={user}
            role={myRole}
            onLogout={handleLogout}
            onUserChange={setUser}
          />
        </div>
      </header>

      <main className="db-main">{content}</main>
    </div>
  );
}
