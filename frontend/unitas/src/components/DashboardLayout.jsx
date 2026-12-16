import { Suspense, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import AccountMenu from "./UserMenu";
import BottomNav from "./BottomNav";
import Icon from "./Icon";
import { InstallBanner, OfflineBanner } from "./InstallApp";
import NotificationBell from "./NotificationBell";
import ScrollTopButton from "./ScrollTopButton";
import Sidebar from "./Sidebar";
import { findTitle } from "../utils/nav";
import "../styles/dashboardShell.css";
import "../styles/colorSystem.css";

// "Thứ Tư, 9 tháng 12"
const TODAY_FMT = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Ho_Chi_Minh" });

export default function DashboardLayout({
  me,
  room,
  role,
  onLogout,
  onUserChange,
  onRoomChange,
  onLeft,
}) {
  const { pathname } = useLocation();
  const [sideOpen, setSideOpen] = useState(false);

  return (
    <div className="db-app">
      <Sidebar
        open={sideOpen}
        room={room}
        role={role}
        onNavigate={() => setSideOpen(false)}
      />
      {sideOpen && (
        <button
          className="db-scrim show"
          type="button"
          aria-label="Đóng menu"
          onClick={() => setSideOpen(false)}
        />
      )}

      <div className="db-main">
        <header className="db-top">
          <button
            type="button"
            className="db-burger"
            aria-label="Mở menu"
            onClick={() => setSideOpen(true)}
          >
            <Icon name="menu" />
          </button>
          {pathname === "/" ? (
            // Tổng quan: tên phòng + hôm nay, không chào hỏi
            <div className="db-greet">
              <h1>{room?.roomName || "Tổng quan"}</h1>
              <p>{TODAY_FMT.format(new Date())}</p>
            </div>
          ) : (
            <h1>{findTitle(pathname)}</h1>
          )}
          <span className="db-sp" />
          <NotificationBell />
          <AccountMenu
            user={me}
            role={role}
            roomName={room?.roomName}
            onLogout={onLogout}
            onUserChange={onUserChange}
          />
        </header>

        <main className="db-view">
          <OfflineBanner />
          <InstallBanner />
          {/* Trang được tải theo nhu cầu: trong lúc tải vẫn giữ menu và thanh trên */}
          <Suspense fallback={<div className="db-page-loading" role="status" aria-live="polite">Đang tải…</div>}>
            <Outlet
              context={{
                me,
                room,
                role,
                isTreasurer: role === "TREASURER",
                onRoomChange,
                onLeft,
              }}
            />
          </Suspense>
        </main>
      </div>

      <ScrollTopButton />
      <BottomNav moreOpen={sideOpen} onMore={() => setSideOpen((v) => !v)} />
    </div>
  );
}
