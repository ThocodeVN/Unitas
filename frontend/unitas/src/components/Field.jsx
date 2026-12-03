import { useState } from 'react';

// Biểu tượng nhỏ đầu ô nhập (tùy chọn: icon="mail" | "lock" | "user" | "phone" | "at")
const ICONS = {
  mail: <path d="M4 6h16v12H4zM4 7l8 6 8-6" />,
  lock: <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />,
  user: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20c0-3.5 3.1-6 7-6s7 2.5 7 6" />,
  phone: <path d="M7 3h10v18H7zM11 18h2" />,
  at: <path d="M16 12a4 4 0 1 1-1.2-2.9M16 8v5a2 2 0 0 0 4 0v-1a8 8 0 1 0-3.2 6.4" />,
};

export default function Field({ id, label, error, hint, icon, type = 'text', children, ...props }) {
  const [shown, setShown] = useState(false);
  const isPassword = type === 'password';

  return (
    <div className="ua-field">
      <label htmlFor={id}>{label}</label>
      <div className={`ua-inp${icon ? ' has-icon' : ''}`}>
        {icon && (
          <svg className="ua-inp-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {ICONS[icon]}
          </svg>
        )}
        <input
          id={id}
          type={isPassword && shown ? 'text' : type}
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
          style={isPassword ? { paddingRight: 64 } : undefined}
          {...props}
        />
        {isPassword && (
          <button type="button" className="ua-eye" onClick={() => setShown((s) => !s)}>
            {shown ? 'Ẩn' : 'Hiện'}
          </button>
        )}
      </div>
      {children}
      {error ? (
        <span id={`${id}-err`} className="ua-err" role="alert">{error}</span>
      ) : (
        hint && <span id={`${id}-hint`} className="ua-hint">{hint}</span>
      )}
    </div>
  );
}
