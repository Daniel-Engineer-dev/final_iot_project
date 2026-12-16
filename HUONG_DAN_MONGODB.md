# Cấu hình MongoDB Atlas cho Node-RED

NC1 ghi số đo và sự kiện vào `device_history`. NC2 đọc lịch sử từ collection đó. NC5 lưu tài khoản vào `accounts`, gồm tên, quyền và mật khẩu đã băm. Dự án kết nối Atlas bằng driver MongoDB trong Node.js. Các flow Node-RED gọi phần kết nối này khi chạy bằng `npm start`.

## 1. Chuẩn bị Atlas

1. Trong project Atlas của nhóm, lấy chuỗi kết nối của cluster tại **Connect → Drivers**. Dùng tài khoản cơ sở dữ liệu được nhóm cấp quyền `readWrite` cho database cần dùng.
2. Vào **Database & Network Access → IP Access List** và thêm IP công cộng của mạng mà máy chạy Node-RED sử dụng. Chờ trạng thái **Active**. Kiểm tra lại IP khi đổi Wi-Fi hoặc VPN.

## 2. Cấu hình máy chạy Node-RED

Điền `NC1_MONGODB_URI` và `NC1_MONGODB_DB` trong `.env`. NC5 dùng chung kết nối nếu không đặt `NC5_MONGODB_URI`. Có thể đặt thêm `NC5_MONGODB_URI` và `NC5_MONGODB_DB` nếu tài khoản dashboard ở kho riêng. Giữ chuỗi kết nối và mật khẩu trong cấu hình cục bộ.

Chạy lại `npm start`. Xem [README](README.md) để khởi động Eclipse Mosquitto và cấu hình ESP32. Xem [hướng dẫn NC1](HUONG_DAN_NC1.md) để kiểm tra hàng đợi khi Atlas gián đoạn.

## 3. Kiểm tra từ dashboard

- **NC1 và NC2** — Đợi ESP32 gửi mẫu. Vào **Lịch sử và email**, kiểm tra giờ đồng bộ, rồi chọn ngày và số đo để đối chiếu với `device_history` trong Atlas.
- **NC5** — Mở `/dang-nhap`, thử đăng ký tài khoản có quyền xem. Đăng xuất rồi đăng nhập lại để xác nhận tài khoản đã được lưu. Dùng tài khoản điều khiển riêng đã cấu hình trong `.env` để kiểm tra thao tác điều khiển. Trong Atlas, xác nhận tên và quyền tài khoản trong `accounts` mà không sao chép trường mật khẩu đã băm.

`NC5_LOCAL_ACCOUNTS=1` dành cho lượt thử riêng dùng tệp cục bộ. Bỏ tùy chọn đó khi thử tài khoản Atlas.

- [Tài khoản cơ sở dữ liệu Atlas](https://www.mongodb.com/docs/atlas/security-add-mongodb-users/)
- [Danh sách IP Atlas](https://www.mongodb.com/docs/atlas/security/ip-access-list/)
