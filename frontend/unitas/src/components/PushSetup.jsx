import { useEffect, useState } from "react";
import { IosInstallGuide } from "./InstallApp";
import { testPush } from "../services/notificationApi";
import { disablePush, enablePush, pushState, syncPush } from "../utils/push";

// Dòng bật / tắt thông báo trên điện thoại, nằm trong bảng chuông
export default function PushSetup({ open }) {
  const [state, setState] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [guide, setGuide] = useState(false);

  useEffect(() => {
    syncPush().catch(() => {});
  }, []);
  useEffect(() => {
    if (open) pushState().then(setState).catch(() => setState("unsupported"));
  }, [open]);

  const run = async (action) => {
    setBusy(true);
    setNote("");
    try {
      await action();
    } catch (err) {
      setNote(err.message || "Chưa làm được, hãy thử lại.");
    } finally {
      setBusy(false);
    }
  };
  const turnOn = () =>
    run(async () => {
      const next = await enablePush();
      setState(next);
      if (next === "on") {
        await testPush();
        setNote("Đã gửi một thông báo thử.");
      }
    });
  const turnOff = () =>
    run(async () => {
      await disablePush();
      setState("off");
    });
  const test = () =>
    run(async () => {
      await testPush();
      setNote("Đã gửi, chờ vài giây nhé.");
    });

  if (!state || state === "unsupported") return null;
  const text = {
    install: "Muốn nhận trên iPhone, hãy thêm Unitas vào màn hình chính trước.",
    denied: "Máy đang chặn. Vào Cài đặt → Thông báo → Unitas (hoặc trình duyệt) để cho phép.",
    off: "Nhận tin cả khi không mở app.",
    on: "Đang bật trên máy này.",
  }[state];

  return (
    <div className="nb-push">
      <span>
        <strong>Thông báo trên điện thoại</strong>
        <small role="status">{note || text}</small>
      </span>
      {state === "install" && <button type="button" onClick={() => setGuide(true)}>Cách cài</button>}
      {state === "off" && <button type="button" className="is-main" disabled={busy} onClick={turnOn}>{busy ? "Đang bật…" : "Bật"}</button>}
      {state === "on" && (
        <>
          <button type="button" disabled={busy} onClick={test}>Thử</button>
          <button type="button" disabled={busy} onClick={turnOff}>Tắt</button>
        </>
      )}
      {guide && <IosInstallGuide onClose={() => setGuide(false)} />}
    </div>
  );
}
