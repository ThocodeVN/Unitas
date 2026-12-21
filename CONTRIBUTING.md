# Quy ước làm việc của nhóm Unitas

## Nhánh

| Nhánh | Dùng để | Ghi chú |
|---|---|---|
| `main` | Bản đang chạy thật | Push vào `main` mà CI qua là **tự deploy** (Vercel + Render). Không push thẳng, chỉ merge qua Pull Request. |
| `Unitas-1.0` | Nhánh tích hợp trước khi lên `main` | |
| `feature/<việc>` | Mỗi việc một nhánh, ví dụ `feature/quet-hoa-don` | Tạo từ `main` mới nhất, xong thì mở Pull Request vào `main`. |

## Commit

- Viết **tiếng Việt có dấu**, một dòng tóm tắt (không quá khoảng 72 ký tự), nói **thay đổi gì cho người dùng hoặc cho hệ thống**, không chỉ “sửa lỗi”.
  - Tốt: `Sửa thanh tab dưới che nút Đăng xuất trên điện thoại`
  - Tốt: `CI: chạy test bằng mẫu đường dẫn để Node 22 nhận được`
  - Tránh: `fix`, `update`, `all`
- Có thể thêm tiền tố phạm vi khi cần: `CI:`, `Sao lưu:`, `Quét hóa đơn:`…
- Cần giải thích lý do thì để dòng trống rồi viết thêm phần thân.
- Mỗi commit là một thay đổi trọn vẹn: chạy được, test qua.

## Trước khi mở Pull Request

Chạy trong máy, tất cả phải qua (CI chạy đúng các lệnh này):

```bash
# Máy chủ
cd backend
npm run lint          # oxlint
npm run check         # cú pháp + nạp app
npm test              # unit test + test API (MongoDB tạm, không cần .env)

# Giao diện
cd frontend/unitas
npm run lint
npm run build
```

Sửa giao diện thì xem thêm trên khổ điện thoại (khoảng 375 px).

## Pull Request và review

- Mỗi Pull Request có **ít nhất một thành viên khác review** và bấm Approve trước khi merge.
- Mô tả: làm gì, vì sao, đã kiểm tra thế nào (ảnh chụp nếu có sửa giao diện).
- CI phải xanh cả 3 phần: Frontend, Backend, Quét bảo mật.
- Thay đổi về tiền (quỹ, kỳ thu, khoản chi) phải có test đi kèm trong `backend/test/`.

## Secret và dữ liệu

- **Không bao giờ commit** `.env`, khóa API, mật khẩu, file sao lưu database. Mẫu biến môi trường để ở `backend/.env.example` với giá trị giả.
- Secret thật đặt trong Render, Vercel và GitHub Secrets (xem `DEPLOY.md`).
- CI có gitleaks quét secret ở mỗi lần push. Nếu lỡ commit secret: **đổi khóa đó ngay** (xóa commit không đủ vì repo công khai), rồi báo cả nhóm.
