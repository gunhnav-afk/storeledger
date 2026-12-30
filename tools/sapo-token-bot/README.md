# Bot tự lấy token Sapo FnB (GitHub Actions)

Workflow `.github/workflows/sapo-sync.yml` chạy 02:15 sáng **thứ Hai và thứ Năm** (giờ VN): đăng nhập Sapo bằng Chrome ẩn, bắt `x-fnb-token`, lưu vào Vault qua Edge Function `sapo-sync`, rồi đồng bộ lại 8 ngày gần nhất. Lịch 03:00 hằng ngày của Supabase vẫn chạy bằng token này.

## Cài một lần

1. Nên tạo tài khoản nhân viên Sapo riêng, chỉ có quyền xem đơn hàng của quán.
2. GitHub → repo → **Settings → Secrets and variables → Actions → New repository secret**:

   | Tên | Giá trị |
   |---|---|
   | `SAPO_USERNAME` | Tài khoản Sapo |
   | `SAPO_PASSWORD` | Mật khẩu Sapo |
   | `SOXANH_EXTENSION_BUNDLE` | Chuỗi JSON từ Sổ Xanh → Doanh thu → Cấu hình & Extension → **Sao chép mã Extension** |

3. Đưa workflow lên nhánh `master` (GitHub chỉ chạy lịch trên nhánh mặc định).
4. **Actions → Sapo token & sync → Run workflow** để chạy thử lần đầu.

## Lưu ý

- Cần bù khoảng dài hơn: Run workflow và nhập từ ngày / đến ngày.
- Bấm **Đổi mã Extension mới** trên Sổ Xanh thì phải cập nhật lại `SOXANH_EXTENSION_BUNDLE`.
- Bot chỉ thử mật khẩu một lần mỗi lượt để không bị khoá tài khoản, và không vượt captcha/OTP. Nếu Sapo đòi, job báo đỏ; dùng Extension 1 chạm thay thế.
- Repo công khai không có hoạt động 60 ngày thì GitHub tự tắt lịch; vào Actions bật lại.
