import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "../styles/cameraScan.css";

// Camera chụp hóa đơn ngay trong app: có khung canh, đèn flash, cắt đúng phần trong khung
// (bỏ mặt bàn xung quanh nên đọc chữ chuẩn hơn), và báo nếu ảnh tối hoặc mờ.
// onCapture(file): ảnh đã chụp · onFallback(): mở camera của máy / chọn ảnh khi camera trong app không dùng được

export const cameraSupported = () => Boolean(window.isSecureContext && navigator.mediaDevices?.getUserMedia);

const ERRORS = {
  NotAllowedError: "Bạn chưa cho Unitas dùng camera. Cho phép trong cài đặt trình duyệt, hoặc dùng camera của máy.",
  NotFoundError: "Không tìm thấy camera trên máy này.",
  NotReadableError: "Camera đang được ứng dụng khác dùng.",
};

// Xem ảnh có quá tối hoặc mờ không (đo trên bản thu nhỏ)
function checkQuality(canvas) {
  const k = Math.min(1, 600 / Math.max(canvas.width, canvas.height));
  const small = document.createElement("canvas");
  const w = (small.width = Math.max(3, Math.round(canvas.width * k)));
  const h = (small.height = Math.max(3, Math.round(canvas.height * k)));
  const ctx = small.getContext("2d");
  ctx.drawImage(canvas, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0; i < gray.length; i++) {
    gray[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
    sum += gray[i];
  }
  const mean = sum / gray.length;
  if (mean < 55) return "Ảnh hơi tối. Bật đèn hoặc ra chỗ sáng rồi chụp lại.";
  // Độ nét: ảnh rõ có nhiều chỗ sáng tối thay đổi gắt (mép chữ)
  let total = 0;
  let squared = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w] - 4 * gray[i];
      total += v;
      squared += v * v;
      n++;
    }
  const variance = squared / n - (total / n) ** 2;
  return variance < 25 ? "Ảnh có vẻ mờ. Giữ chắc máy, chờ lấy nét rồi chụp lại." : "";
}

export default function CameraScan({ onCapture, onFallback, onClose }) {
  const videoRef = useRef(null);
  const frameRef = useRef(null);
  const streamRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [torch, setTorch] = useState(null); // null = máy không có đèn | false | true
  const [shot, setShot] = useState(null); // { url, file, warn }
  const [run, setRun] = useState(0); // tăng lên để mở lại camera

  useEffect(() => {
    let alive = true;
    const stop = () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1440 } },
        });
        if (!alive) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        const [track] = stream.getVideoTracks();
        const caps = track.getCapabilities?.() || {};
        setTorch(caps.torch ? false : null);
        if (caps.focusMode?.includes("continuous")) track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        if (alive) {
          setError("");
          setReady(true);
        }
      } catch (err) {
        if (alive) setError(ERRORS[err.name] || "Không mở được camera trong app.");
      }
    })();
    // iPhone tắt camera khi chuyển sang app khác: quay lại thì mở lại
    const onVisible = () => {
      const track = streamRef.current?.getVideoTracks()[0];
      if (document.visibilityState === "visible" && track?.readyState === "ended") setRun((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
      stop();
    };
  }, [run]);

  const url = shot?.url;
  useEffect(() => () => url && URL.revokeObjectURL(url), [url]);

  const toggleTorch = async () => {
    const next = !torch;
    try {
      await streamRef.current.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: next }] });
      setTorch(next);
    } catch {
      setTorch(null);
    }
  };

  const capture = useCallback(async () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    // Video phủ kín màn hình (object-fit: cover): đổi vị trí khung trên màn hình sang điểm ảnh của video
    const box = video.getBoundingClientRect();
    const frame = frameRef.current.getBoundingClientRect();
    const scale = Math.max(box.width / video.videoWidth, box.height / video.videoHeight);
    const offX = (video.videoWidth * scale - box.width) / 2;
    const offY = (video.videoHeight * scale - box.height) / 2;
    const pad = 12; // chừa thêm chút mép
    const x0 = Math.max(0, (frame.left - pad - box.left + offX) / scale);
    const y0 = Math.max(0, (frame.top - pad - box.top + offY) / scale);
    const x1 = Math.min(video.videoWidth, (frame.right + pad - box.left + offX) / scale);
    const y1 = Math.min(video.videoHeight, (frame.bottom + pad - box.top + offY) / scale);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(x1 - x0);
    canvas.height = Math.round(y1 - y0);
    canvas.getContext("2d").drawImage(video, x0, y0, x1 - x0, y1 - y0, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.92));
    if (!blob) return;
    navigator.vibrate?.(30);
    setShot({ url: URL.createObjectURL(blob), file: new File([blob], "hoa-don.jpg", { type: "image/jpeg" }), warn: checkQuality(canvas) });
  }, []);

  return createPortal(
    <div className="cam" role="dialog" aria-modal="true" aria-label="Chụp hóa đơn">
      <video ref={videoRef} className="cam-video" playsInline muted autoPlay />

      {!error && !shot && (
        <div className="cam-frame" ref={frameRef} aria-hidden="true">
          <i /><i /><i /><i />
        </div>
      )}
      {shot && <img className="cam-shot" src={shot.url} alt="Ảnh vừa chụp" />}

      <header className="cam-top">
        <button type="button" className="cam-round" aria-label="Đóng camera" onClick={onClose}>✕</button>
        {!error && !shot && <span>{ready ? "Đặt cả tờ hóa đơn vào khung" : "Đang mở camera…"}</span>}
        {torch !== null && !shot ? (
          <button type="button" className={`cam-round${torch ? " on" : ""}`} aria-label={torch ? "Tắt đèn" : "Bật đèn"} aria-pressed={torch} onClick={toggleTorch}>
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M13 2 5 13.5h5.5L10 22l9-12h-6z" /></svg>
          </button>
        ) : (
          <span className="cam-gap" />
        )}
      </header>

      {error && (
        <div className="cam-error" role="alert">
          <p>{error}</p>
          <button type="button" className="cam-btn" onClick={onFallback}>Dùng camera của máy</button>
        </div>
      )}

      {!error && (
        <footer className="cam-foot">
          {shot ? (
            <>
              {shot.warn && <p role="status">{shot.warn}</p>}
              <div>
                <button type="button" className="cam-btn cam-btn--ghost" onClick={() => setShot(null)}>Chụp lại</button>
                <button type="button" className="cam-btn" onClick={() => onCapture(shot.file)}>Dùng ảnh này</button>
              </div>
            </>
          ) : (
            <button type="button" className="cam-shutter" aria-label="Chụp" disabled={!ready} onClick={capture} />
          )}
        </footer>
      )}
    </div>,
    document.body,
  );
}
