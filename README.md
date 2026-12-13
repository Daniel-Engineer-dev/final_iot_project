# Phòng học thông minh · Dashboard Nhóm 07

Bản xem trước dùng Node-RED và FlowFuse. Cảm biến, phản hồi ESP32, email, ntfy và chatbot đều được mô phỏng trên máy. Vai trò mẫu dùng chung trong một tiến trình xem trước. NC5 thật sẽ cần đăng nhập, phiên và kiểm tra quyền phía máy chủ.

## Chạy trên máy

Cần Node.js 22 trở lên. Mở terminal trong thư mục này rồi chạy `npm ci` và `npm start`.

- Dashboard: http://127.0.0.1:1888/dashboard/
- Node-RED Editor: http://127.0.0.1:1888/editor/
- Nếu cổng 1888 bận, đặt biến môi trường `PORT` trước khi chạy.
- Mỗi lần khởi động, mã nguồn tạo lại `.runtime/flows.json` và đặt lại trạng thái giả lập. Nếu sửa trong Editor, export luồng thành JSON riêng trước khi dừng. Mã chuẩn nằm trong `dashboard/`. Không commit `.runtime`, `node_modules` hay thông tin đăng nhập.

## Phát triển song song

| Thành viên | File trong dashboard/widgets | Phụ trách |
| --- | --- | --- |
| Trí Đức | control.vue, account.vue | LED RGB, servo, phân quyền và ntfy |
| Quốc Việt | history.vue | DHT22, lịch sử và cảnh báo email |
| Xuân Trí | security.vue, chat.vue | Ánh sáng, khoảng cách, PIR/còi và chatbot |
| Dùng chung | overview.vue, style.css | Tổng quan và giao diện chung |

Editor có một tab flow cho mỗi thành viên và một tab dùng chung. Mỗi thành viên làm trên nhánh riêng và thử trên máy mình. Khi sửa trực tiếp trong Editor, export các node hoặc tab đã sửa để review. Khi ghép, đưa thay đổi đã duyệt về nguồn chuẩn để khởi động lại được từ Git. Cấu hình các trang nằm trong `dashboard/flows.cjs`. Nguồn dữ liệu giả nằm trong `dashboard/simulator.js`.

## Kết nối thiết bị sau khi duyệt

- Nhiệt độ và độ ẩm dùng `classroom/env/telemetry`. Ánh sáng và khoảng cách dùng `classroom/sensing/telemetry`.
- LED và servo dùng `classroom/control/cmd` và `classroom/control/state`. Ghép lệnh và phản hồi bằng `commandId`.
- Giám sát dùng `classroom/security/cmd` và `classroom/security/event`. Trạng thái kết nối dùng `classroom/device/availability`.

Để thử ntfy, lưu kênh mẫu rồi mở cửa sổ. Để thử email, lưu cấu hình và bấm Thử gửi email. Cả hai kết quả được ghi vào nhật ký giả lập. Để thử hết thời gian chờ, bật Thử mất phản hồi rồi gửi một lệnh LED hoặc cửa sổ.
