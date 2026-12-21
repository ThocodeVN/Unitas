# Unitas
Hệ thống phần mềm hỗ trợ quản lý tài chính và công việc chung cho những người ở trọ ghép

- Bản đang chạy: https://unitas-ruddy.vercel.app
- Công nghệ: React 19 + Vite (thư mục `frontend/unitas`), Node.js + Express 5 + MongoDB/Mongoose (thư mục `backend`)
- Triển khai: Vercel (web), Render (máy chủ), MongoDB Atlas; GitHub Actions kiểm tra và tự deploy (xem [DEPLOY.md](DEPLOY.md))

## Chạy trên máy

Cần: Node.js 22 trở lên, Git, và một cơ sở dữ liệu MongoDB (tạo miễn phí trên [MongoDB Atlas](https://www.mongodb.com/atlas) hoặc cài MongoDB Community trên máy).

**1. Lấy mã nguồn và cài thư viện**

```powershell
git clone https://github.com/ThocodeVN/Unitas.git
cd Unitas
npm ci --prefix backend
npm ci --prefix frontend/unitas
```

**2. Tạo file cấu hình cho backend**

```powershell
Copy-Item backend/.env.example backend/.env
```

Mở `backend/.env` và điền tối thiểu hai dòng (các dòng khác để trống app vẫn chạy):

```
MONGO_URI=mongodb://127.0.0.1:27017/unitas     # hoặc chuỗi kết nối Atlas
JWT_SECRET=mot-chuoi-ngau-nhien-dai-bat-ky
```

Không điền `MAIL_USER` / `GMAIL_REFRESH_TOKEN` thì thư không được gửi thật: **mã xác nhận khi đăng ký và đặt lại mật khẩu được in ra cửa sổ chạy backend**.

**3. Chạy (mở hai cửa sổ dòng lệnh)**

```powershell
npm run dev --prefix backend
```

```powershell
npm run dev --prefix frontend/unitas
```

Mở http://localhost:5173, đăng ký tài khoản (lấy mã ở cửa sổ backend), tạo phòng rồi mời thêm thành viên bằng mã phòng.

**Kiểm tra**

```powershell
npm test --prefix backend          # kiểm thử tự động (tiền, chia hóa đơn, API)
npm run check --prefix backend     # kiểm tra cú pháp và nạp app
npm run lint --prefix frontend/unitas
npm run build --prefix frontend/unitas
```

## Quét hóa đơn và nhập bằng giọng nói

Backend thử lần lượt, cái nào có thì dùng; không có gì thì app vẫn chạy:

| Thứ tự | Cách đọc | Cần gì | Chất lượng |
|---|---|---|---|
| 1 | Claude API | `ANTHROPIC_API_KEY` trong `backend/.env` (trả phí) | Tốt nhất |
| 2 | AI trên máy (Ollama) | Cài Ollama + model `qwen3-vl:4b-instruct` | Rất tốt, miễn phí, ~6–10 giây/ảnh |
| 3 | Tesseract + bộ quy tắc | Không cần gì | Tạm được với ảnh rõ nét |

### Cài AI trên máy (khuyên dùng, làm một lần)

Cần card đồ họa NVIDIA khoảng 6 GB trở lên để nhanh; không có card vẫn chạy nhưng mất 30–60 giây/ảnh.

```powershell
winget install Ollama.Ollama
ollama pull qwen3-vl:4b-instruct
```

Ollama tự chạy nền sau khi cài, backend tự nhận ra, không cần cấu hình thêm.
Phải dùng đúng bản `-instruct`: bản `qwen3-vl:4b` mặc định là loại "suy nghĩ dài", không trả được kết quả.
