import { Suspense, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import AccountMenu from "./UserMenu";
import BottomNav from "./BottomNav";
import Icon from "./Icon";
import { InstallBanner, OfflineBanner } from "./InstallApp";
import NotificationBell from "./NotificationBell";
import Sidebar from "./Sidebar";
import { callName } from "../utils/callName";
import { findTitle } from "../utils/nav";
import "../styles/dashboardShell.css";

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
            // Tổng quan: lời chào nằm luôn trên thanh đầu trang, không tốn thêm một khối riêng
            <div className="db-greet">
              <h1>Xin chào, {callName(me?.fullName)}</h1>
              <p>{room?.roomName}</p>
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

      <BottomNav moreOpen={sideOpen} onMore={() => setSideOpen((v) => !v)} />
    </div>
  );
}
