# Bot tự lấy token Sapo FnB (GitHub Actions)

Workflow `.github/workflows/sapo-sync.yml` chạy 02:15 sáng **thứ Hai và thứ Năm** (giờ VN): đăng nhập Sapo bằng Chrome ẩn, bắt `x-fnb-token`, lưu vào Vault qua Edge Function `sapo-sync`, rồi đồng bộ lại 8 ngày gần nhất. Lịch 03:00 hằng ngày của Supabase vẫn chạy bằng token này.

## Cài một lần

1. Sapo → **Thêm nhân viên**: tạo tài khoản riêng cho bot, chỉ cần quyền xem đơn hàng. Không dùng tài khoản chủ cửa hàng: đường SSO của chủ có lớp chống bot.
2. Supabase → **Edge Functions → Secrets**: thêm `SAPO_OWNER_PHONE` (SĐT chủ cửa hàng, ô đầu tiên ở tab Nhân viên), `SAPO_USERNAME` và `SAPO_PASSWORD` của nhân viên bot. GitHub không giữ secret nào: mỗi lượt chạy, bot dùng thẻ định danh do GitHub ký (OIDC), Edge Function kiểm tra đúng repo / workflow / nhánh (`isAllowedGithubRun` trong `sapo-sync/lib.ts`) rồi mới cấp tài khoản.
3. Đưa workflow lên nhánh `master` (GitHub chỉ chạy lịch trên nhánh mặc định).
4. **Actions → Sapo token & sync → Run workflow** để chạy thử lần đầu.

## Lưu ý

- Cần bù khoảng dài hơn: Run workflow và nhập từ ngày / đến ngày.
- Đổi mật khẩu Sapo thì chỉ cần sửa `SAPO_PASSWORD` trên Supabase.
- Bot chỉ thử mật khẩu một lần mỗi lượt để không bị khoá tài khoản, và không vượt captcha/OTP. Nếu Sapo đòi, job báo đỏ; dùng Extension 1 chạm thay thế.
- Repo công khai không có hoạt động 60 ngày thì GitHub tự tắt lịch; vào Actions bật lại.
