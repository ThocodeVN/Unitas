# Unitas
Hệ thống phần mềm hỗ trợ quản lý tài chính và công việc chung cho những người ở trọ ghép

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
