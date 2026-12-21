# Đưa Unitas lên mạng

| Phần | Nơi chạy | Gói |
|---|---|---|
| Database | MongoDB Atlas, vùng Singapore | M0 miễn phí (512 MB) |
| Ảnh hóa đơn | Cloudinary | Miễn phí (25 GB) |
| Backend (Express) | Render, vùng Singapore | Free |
| Giao diện (React) | Vercel | Hobby (miễn phí) |

Trình duyệt chỉ nói chuyện với Vercel; Vercel chuyển `/api/*` sang Render (`frontend/unitas/vercel.json`).
Nhờ vậy cookie đăng nhập là cookie cùng trang, không bị Safari/iPhone chặn.

> Không dán mật khẩu, khóa bí mật vào chat hay commit lên GitHub. Chỉ dán trên trang cài đặt của Render.

## 1. MongoDB Atlas

1. Tạo cluster **M0 Free**, nhà cung cấp AWS, vùng **Singapore (ap-southeast-1)**.
2. *Database Access* -> tạo user (mật khẩu dài, không có ký tự `@ : / ?` cho dễ).
3. *Network Access* -> *Add IP Address* -> `0.0.0.0/0` (Render không có IP cố định).
4. *Connect* -> *Drivers* -> copy chuỗi `mongodb+srv://...`, thêm tên database trước dấu `?`, ví dụ `.../unitas?retryWrites=true&w=majority`.

## 2. Cloudinary

Đăng ký -> Dashboard -> copy dòng **API environment variable** (`cloudinary://...`).

## 3. Backend trên Render

1. Đăng nhập Render bằng GitHub -> **New -> Blueprint** -> chọn repo `Unitas`, nhánh muốn chạy.
   Render đọc `render.yaml` và tạo dịch vụ **unitas-api** (Node 22, vùng Singapore, gói Free, `JWT_SECRET` tự sinh).
2. Render hỏi các biến còn thiếu, điền:
   - `MONGO_URI`: chuỗi ở bước 1
   - `CLIENT_URL`: địa chỉ Vercel, ví dụ `https://unitas-ruddy.vercel.app` (chưa có thì điền tạm, sửa sau)
   - `PUBLIC_API_URL`: `CLIENT_URL` + `/api`
   - `MAIL_USER`, `MAIL_PASS`: Gmail + mật khẩu ứng dụng (như trong `backend/.env`)
   - `CLOUDINARY_URL`: dòng ở bước 2
   - `GOOGLE_*`, `FACEBOOK_*`: để trống nếu chưa dùng đăng nhập mạng xã hội
3. Đợi build xong, mở `https://unitas-api-18xo.onrender.com/api/health` phải thấy `"status":"ok"`.

**Nếu tên `unitas-api` đã có người dùng**, Render đặt tên khác (ví dụ `unitas-api-x1y2`):
sửa địa chỉ trong `frontend/unitas/vercel.json` cho đúng rồi push lại.

## 4. Giao diện trên Vercel

1. Đăng nhập Vercel bằng GitHub -> **Add New -> Project** -> chọn repo `Unitas`.
2. **Root Directory**: `frontend/unitas`. Framework tự nhận là Vite. **Không** thêm biến `VITE_API_URL`.
3. Deploy. Lấy địa chỉ web (ví dụ `https://unitas-ruddy.vercel.app`), quay lại Render sửa `CLIENT_URL` và `PUBLIC_API_URL` cho khớp.

## 5. Giữ backend luôn chạy

Render Free tự ngủ sau 15 phút không ai dùng: lần mở đầu chậm 30-50 giây và **việc tự tạo kỳ đầu tháng,
nhắc hạn đóng tiền, nhắc lịch trực không chạy lúc đang ngủ**.

Cách miễn phí: tạo tài khoản ở https://cron-job.org -> tạo job gọi
`https://unitas-api-18xo.onrender.com/api/health` **mỗi 10 phút**. (Gói Free có 750 giờ/tháng, đủ cho 1 dịch vụ chạy cả tháng.)

## 6. Đăng nhập Google / Facebook (nếu dùng)

- Google Cloud Console -> Credentials -> OAuth client -> thêm *Authorized redirect URI*:
  `https://<địa-chỉ-vercel>/api/auth/google/callback`
- Meta for Developers -> Facebook Login -> *Valid OAuth Redirect URIs*:
  `https://<địa-chỉ-vercel>/api/auth/facebook/callback`, rồi chuyển app sang **Live** để người khác đăng nhập được.

## 7. Kiểm tra sau khi deploy

- Đăng ký tài khoản mới (nhận được mã qua Gmail), tạo phòng, mời người khác bằng mã.
- Quên mật khẩu: link trong thư phải mở đúng địa chỉ Vercel.
- Thử trên điện thoại (Safari/Chrome) để chắc cookie đăng nhập giữ được.

## 8. Cập nhật bản đang chạy (CI/CD)

Workflow `.github/workflows/ci.yml` chạy trên GitHub Actions:

| Khi nào | Làm gì |
|---|---|
| Mỗi lần push / mở pull request | **Frontend**: `npm run lint`, `npm run build`. **Backend**: `npm run check` (cú pháp + nạp app), `npm run test:coverage` (test tính tiền + test API với MongoDB tạm, in độ phủ) |
| Push lên `main` và kiểm tra qua hết | Tự deploy web lên Vercel (cần secret `VERCEL_TOKEN`) |
| Push lên `main` có sửa `backend/` và kiểm tra qua hết | Gọi Deploy Hook để Render deploy máy chủ (cần secret `RENDER_DEPLOY_HOOK`) |

Bật một lần:

1. **Vercel token**: https://vercel.com/account/tokens -> **Create Token** (Scope: team chứa project `unitas`) -> chép token.
2. **GitHub**: repo -> **Settings -> Secrets and variables -> Actions -> New repository secret**,
   tên `VERCEL_TOKEN`, dán token. (Chưa có secret thì bước deploy web chỉ báo "bỏ qua", CI vẫn chạy.)
3. **Render**: unitas-api -> **Settings -> Build & Deploy**: **Branch** `main`, **Auto-Deploy** chọn **Off**.
   Chép link **Deploy Hook** (cùng trang) vào secret `RENDER_DEPLOY_HOOK` trên GitHub. Link này ai có cũng ra lệnh deploy được:
   lộ thì bấm **Regenerate hook** rồi cập nhật lại secret.

Xem kết quả ở tab **Actions** của repo; commit lỗi có dấu ❌ và không được deploy.
Vẫn deploy tay được như cũ: `npx vercel --prod` trong `frontend/unitas`, Render bấm **Manual Deploy**.

## 8b. Sao lưu database

Workflow `.github/workflows/backup.yml` chạy **mỗi ngày lúc 3 giờ sáng** (giờ Việt Nam): xuất mọi collection,
nén, mã hóa AES-256 bằng mật khẩu riêng, lưu ở **Artifacts** của lần chạy trong **30 ngày**.

Bật một lần (repo -> Settings -> Secrets and variables -> Actions -> New repository secret):

- `MONGO_URI`: chuỗi kết nối Atlas (giống trên Render).
- `BACKUP_PASSPHRASE`: một mật khẩu dài tự đặt. **Lưu lại ở nơi an toàn**: mất mật khẩu là không mở được file sao lưu.

Atlas -> Network Access phải cho phép `0.0.0.0/0` (Render Free cũng cần vậy nên thường đã có).
Chạy thử ngay: tab **Actions -> Sao lưu database -> Run workflow**.
GitHub tạm dừng lịch chạy nếu repo không có commit nào trong 60 ngày: vào tab Actions bật lại.

Khôi phục (trong thư mục `backend`, tải file `.backup` từ Artifacts về):

```
# Chỉ xem dữ liệu
BACKUP_PASSPHRASE=... node scripts/restore.mjs unitas-2026-12-16.backup --json ra.json
# Nạp vào database (XÓA rồi ghi lại các collection có trong file). Nên nạp thử vào database trống trước.
MONGO_URI=... BACKUP_PASSPHRASE=... node scripts/restore.mjs unitas-2026-12-16.backup --yes
```

## 9. Cài như app trên điện thoại (PWA)

- Android (Chrome): mở web -> thẻ "Cài Unitas lên điện thoại" hoặc menu tài khoản -> **Cài app lên máy**.
- iPhone (Safari): Chia sẻ -> **Thêm vào MH chính** (app có hướng dẫn từng bước).
- Service worker (`frontend/unitas/public/sw.js`) chỉ lưu giao diện, **không lưu dữ liệu `/api`**. Deploy bản mới thì
  lần mở sau app tự lấy bản mới. Sửa cách lưu trong `sw.js` thì tăng `VERSION` để xóa bộ nhớ cũ.
- Đổi logo: chạy lại tạo biểu tượng trong `frontend/unitas/public/icons/` (192, 512, maskable 512, apple-touch 180, favicon 64).
