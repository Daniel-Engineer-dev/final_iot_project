# Phòng học thông minh · Dashboard Nhóm 07

Bản xem trước dùng Node-RED và FlowFuse. Cảm biến, phản hồi ESP32, email, ntfy và chatbot đều được mô phỏng trên máy. NC5 đọc tài khoản từ MongoDB Atlas và kiểm tra quyền cho từng phiên.

## Chạy trên máy

Cần Node.js 22 trở lên. Mở terminal trong thư mục này rồi chạy `npm ci` và `npm start`.

- Đăng nhập dashboard tại http://127.0.0.1:1888/login. Chế độ này chỉ phục vụ dashboard.
- Để xem và sửa flow trên máy phát triển, bật bản thử riêng trong PowerShell bằng `$env:NC5_PREVIEW='1'; $env:PORT='1889'; npm start`, rồi mở http://127.0.0.1:1889/editor/. Editor của bản thử dành cho người phát triển trên máy này và có toàn quyền sửa flow.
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

## Kiểm tra kết nối MongoDB

Flow thử trong tab Trí Đức đọc tối đa hai bản ghi với tên đăng nhập, vai trò và trạng thái. Có thể bật node Debug và nhấn **Kiểm tra đọc MongoDB** để xem kết quả.

Cấu hình kết nối chứa địa chỉ cluster và database, không chứa mật khẩu. Node-RED lưu thông tin đăng nhập riêng trong `.runtime` trên máy này; giữ nguyên thư mục đó và ID cấu hình trong flow để tiếp tục dùng thông tin đã nhập. Không commit hoặc chia sẻ `.runtime`, file credentials hay mật khẩu. Sau `npm ci`, `npm start`, flow được tạo lại từ mã nguồn; nếu thông tin đăng nhập không còn, mở node MongoDB, sửa cấu hình kết nối và nhập lại trên máy. Mỗi thành viên cần cấu hình thông tin kết nối riêng và IP được Atlas cho phép. Không đưa mật khẩu vào flow, mã nguồn hoặc Git.

Trong Editor, tab **NC5 · Đăng nhập và phân quyền** nhận yêu cầu đăng nhập, xem phiên và đăng xuất. Mở **On Message** ở node **Xác thực và tạo phiên** để xem hoặc sửa phần tra tài khoản và đối chiếu mật khẩu scrypt. Bản lúc khởi động được tạo từ `nc5-flow.cjs` và `auth.cjs`. Runtime quản lý cookie, lưu phiên trong bộ nhớ và nối phiên với Socket.IO. Phiên hết hạn sau hai giờ hoặc khi khởi động lại.

Node **NC5 · Kiểm tra quyền phiên** trong tab dùng chung tra quyền trước khi chuyển lệnh tới bộ giả lập. `viewer_test` xem trạng thái và hỏi chatbot, `operator_test` còn có quyền điều khiển. Chạy `node --test test/*.test.cjs` để thử trên Node-RED với dữ liệu MongoDB giả lập. Để xác nhận với Atlas, đăng nhập hai tài khoản thật trong hai hồ sơ hoặc hai phiên trình duyệt, rồi kiểm tra cùng một nút mở cửa sổ.

## Kết nối thiết bị sau khi duyệt

- Nhiệt độ và độ ẩm dùng `classroom/env/telemetry`. Ánh sáng và khoảng cách dùng `classroom/sensing/telemetry`.
- LED và servo dùng `classroom/control/cmd` và `classroom/control/state`. Ghép lệnh và phản hồi bằng `commandId`.
- Giám sát dùng `classroom/security/cmd` và `classroom/security/event`. Trạng thái kết nối dùng `classroom/device/availability`.

Để thử ntfy, lưu kênh mẫu rồi mở cửa sổ. Để thử email, lưu cấu hình và bấm Thử gửi email. Cả hai kết quả được ghi vào nhật ký giả lập. Để thử hết thời gian chờ, bật Thử mất phản hồi rồi gửi một lệnh LED hoặc cửa sổ.
