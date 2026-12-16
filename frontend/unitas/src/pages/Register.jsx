import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Field from '../components/Field';
import SpamTip from '../components/SpamTip';
import { validateRegister } from '../utils/validators';
import { passwordProblem } from '../utils/passwordPolicy';
import { register, verifyRegister, resendRegisterCode } from '../services/authApi';

const LEVELS = ['', 'Yếu', 'Tạm được', 'Khá', 'Mạnh'];

// 1–4: chưa đạt quy tắc = Yếu; sau đó cộng điểm theo độ dài và độ đa dạng ký tự
function strengthOf(password, info) {
  if (!password) return 0;
  if (passwordProblem(password, info)) return 1;
  let s = 2;
  if (password.length >= 12) s += 1;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (kinds >= 3 || password.length >= 16) s += 1;
  return Math.min(4, s);
}

export default function Register() {
  const navigate = useNavigate();
  const [values, setValues] = useState({ name: '', email: '', phone: '', username: '', password: '', password2: '' });
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);
  // Bước 2: đã gửi mã 6 số về email, chờ người dùng nhập
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (seconds <= 0) return undefined;
    const t = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [seconds]);

  const change = (e) => {
    const { name, value } = e.target;
    setValues((v) => ({ ...v, [name]: value }));
    setErrors((er) => ({ ...er, [name]: '' }));
  };

  const submit = async (e) => {
    e.preventDefault();
    const errs = validateRegister(values);
    setErrors(errs);
    setServerError('');
    if (Object.keys(errs).length) return;

    setLoading(true);
    try {
      const data = await register({
        name: values.name.trim(),
        email: values.email.trim(),
        phone: values.phone.replace(/\s/g, ''),
        username: values.username.trim(),
        password: values.password,
      });
      // Chưa có tài khoản: máy chủ vừa gửi mã 6 số về email
      setSentTo(data.email);
      setCode('');
      setCodeError('');
      setSeconds(data.wait ?? 60);
    } catch (err) {
      setServerError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const submitCode = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setCodeError('Mã gồm 6 chữ số');
    setLoading(true);
    setServerError('');
    try {
      await verifyRegister({ email: sentTo, code });
      // Tài khoản đã tạo và đăng nhập sẵn (cookie): vào thẳng app để tạo / tham gia phòng
      navigate('/', { replace: true });
    } catch (err) {
      // Trong lúc chờ mã, tên đăng nhập / email bị người khác dùng: quay lại form để sửa
      if (/Tên đăng nhập/.test(err.message)) {
        setSentTo('');
        setErrors({ username: err.message });
      } else if (/Phiên đăng ký đã hết hạn|Email đã được sử dụng/.test(err.message)) {
        setSentTo('');
        setServerError(err.message);
      } else {
        setServerError(err.message);
      }
      setLoading(false);
    }
  };

  const resend = async () => {
    setLoading(true);
    setServerError('');
    try {
      const data = await resendRegisterCode(sentTo);
      setCode('');
      setSeconds(data.wait ?? 60);
    } catch (err) {
      setServerError(err.message);
      const wait = /chờ (\d+) giây/.exec(err.message);
      if (wait) setSeconds(Number(wait[1]));
      if (/hết hạn/.test(err.message)) setSentTo('');
    } finally {
      setLoading(false);
    }
  };

  if (sentTo) {
    return (
      <form onSubmit={submitCode} noValidate className="ua-verify">
        <div className="ua-verify-head">
          <span className="ua-verify-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h16v12H4zM4 7l8 6 8-6" /></svg>
          </span>
          <p>
            Chúng tôi vừa gửi mã 6 số tới <strong>{sentTo}</strong>. Nhập mã để hoàn tất tạo tài khoản.
          </p>
        </div>

        <SpamTip />

        <Field id="r-code" name="code" label="Mã xác nhận" inputMode="numeric" autoComplete="one-time-code"
          maxLength={6} placeholder="000000" className="ua-code" value={code} error={codeError}
          hint="Mã có hiệu lực 10 phút."
          onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setCodeError(''); }} />

        {serverError && <div className="ua-alert" role="alert">{serverError}</div>}
        <button className="ua-btn" type="submit" disabled={loading}>
          {loading ? 'Đang xác nhận…' : 'Xác nhận và tạo tài khoản'}
        </button>

        <div className="ua-verify-actions">
          <button type="button" className="ua-link" disabled={loading || seconds > 0} onClick={resend}>
            {seconds > 0 ? `Gửi lại mã sau ${seconds}s` : 'Gửi lại mã'}
          </button>
          <button type="button" className="ua-link" onClick={() => { setSentTo(''); setServerError(''); }}>
            Sửa thông tin
          </button>
        </div>
      </form>
    );
  }

  const strength = strengthOf(values.password, { email: values.email, username: values.username, fullName: values.name });

  return (
      <form onSubmit={submit} noValidate>
        <Field id="r-name" name="name" label="Họ và tên" autoComplete="name" icon="user"
          placeholder="Nguyễn Văn A" value={values.name} onChange={change} error={errors.name} />
        <Field id="r-email" name="email" label="Email" type="email" autoComplete="email" icon="mail"
          placeholder="ten@email.com" value={values.email} onChange={change} error={errors.email} />
        <div className="ua-row">
          <Field id="r-phone" name="phone" label="Số điện thoại" type="tel" autoComplete="tel" icon="phone"
            inputMode="tel" placeholder="09xx xxx xxx" value={values.phone} onChange={change} error={errors.phone} />
          <Field id="r-user" name="username" label="Tên đăng nhập" autoComplete="username" icon="at"
            autoCapitalize="none" placeholder="nguyenvana" value={values.username} onChange={change} error={errors.username} />
        </div>
        <Field id="r-pass" name="password" label="Mật khẩu" type="password" autoComplete="new-password" icon="lock"
          placeholder="8–64 ký tự" value={values.password} onChange={change} error={errors.password}
          hint="Nên dùng một câu dễ nhớ, VD: Hoa sen trắng 2026. Tránh mật khẩu phổ biến hay tên của bạn.">
          {values.password && (
            <div className="ua-strength" data-level={strength}>
              <span className="ua-strength-bar" aria-hidden="true"><i /><i /><i /><i /></span>
              <span className="ua-strength-label">{LEVELS[strength]}</span>
            </div>
          )}
        </Field>
        <Field id="r-pass2" name="password2" label="Nhập lại mật khẩu" type="password" autoComplete="new-password" icon="lock"
          placeholder="Nhập lại mật khẩu" value={values.password2} onChange={change} error={errors.password2} />

        {serverError && <div className="ua-alert" role="alert">{serverError}</div>}
        <button className="ua-btn" type="submit" disabled={loading}>
          {loading ? 'Đang gửi mã…' : 'Tiếp tục'}
        </button>
      </form>
  );
}
