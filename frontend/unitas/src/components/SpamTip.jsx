import '../styles/spamTip.css';

// Khung nhắc xem thư mục Spam: thư gửi từ Gmail của app hay bị lọc nhầm vào thư rác.
// Bấm "Không phải thư rác" giúp những thư sau vào thẳng hộp thư đến.
export default function SpamTip() {
  return (
    <div className="spam-tip" role="note">
      <svg className="spam-tip-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v5M12 16.5v.01" />
      </svg>
      <p>
        <strong>Không thấy thư?</strong> Mở mục <strong>Spam / Thư rác</strong>. Nếu thư nằm ở đó, bấm{' '}
        <strong>“Không phải thư rác”</strong> để lần sau thư vào thẳng hộp thư đến.
      </p>
    </div>
  );
}
