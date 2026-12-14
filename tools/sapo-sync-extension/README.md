# Extension 1 chạm: Sapo FnB → Sổ Xanh

Extension nhỏ chạy trên **Microsoft Edge** hoặc **Google Chrome** để tự bắt `x-fnb-token` khi bạn mở `https://fnb.mysapo.vn/admin/orders` và gửi vào **Supabase Vault** của Sổ Xanh chỉ với 1 bấm (phục vụ lịch tự động 03:00 sáng và đồng bộ bù).

---

## 1. Cài trên máy này hoặc gửi cho máy khác dùng

1. Nén thư mục `tools/sapo-sync-extension/` thành file `.zip` (hoặc copy nguyên thư mục qua máy khác).
   - **An toàn**: Không có bất kỳ mật khẩu hay secret nào nằm cứng trong mã nguồn Extension, nên gửi thư mục này cho máy thu ngân/quản lý hoàn toàn an toàn.
2. Trên máy cần cài (Chrome hoặc Edge):
   - Mở `edge://extensions` (nếu dùng Edge) hoặc `chrome://extensions` (nếu dùng Chrome).
   - Bật **Developer mode** (Chế độ nhà phát triển).
   - Bấm **Load unpacked** (Tải tiện ích đã giải nén) → chọn thư mục `sapo-sync-extension`.

## 2. Kết nối máy đó với Sổ Xanh (làm 1 lần duy nhất)

1. Trên **Sổ Xanh** (tài khoản Admin ở cửa hàng **Bún đậu**), vào trang **Doanh thu** → mở **Cấu hình & Extension** → bấm **Lấy mã kết nối Extension** → **Sao chép mã Extension**.
2. Gửi chuỗi JSON đó cho máy kia dán vào ô **Dán nhanh Mã kết nối** trong popup của Extension → bấm **Lưu cài đặt**.
3. Nếu sau này muốn thu hồi quyền của máy cũ, chỉ cần bấm **Đổi mã Extension mới** trên Sổ Xanh — mọi máy dùng mã cũ sẽ bị chặn ngay lập tức.

## 3. Sử dụng hàng tuần

1. Mở `https://fnb.mysapo.vn/admin/orders` (đã đăng nhập sẵn).
2. Bấm icon Extension trên thanh công cụ → bấm **Cập nhật Token sang Sổ Xanh** (nếu chưa thấy token, bấm **Tải lại tab Sapo để bắt token** trước).
3. Có thể bấm **Đồng bộ hôm qua ngay** hoặc chọn khoảng ngày (ví dụ `2026-11-01` → hôm nay) để đồng bộ bù ngay lập tức.
