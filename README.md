# Phòng học thông minh · Nhóm 07

ESP32 đọc DHT20, quang trở, HC-SR04 và PIR. Node-RED nhận bản tin MQTT, cập nhật FlowFuse Dashboard, lưu lịch sử vào MongoDB Atlas và gửi các lệnh LED, servo, giám sát. Khi đã bật giám sát, ESP32 xử lý PIR và buzzer tại chỗ.

## Chạy dự án

1. Cài Node.js 22 trở lên. Chạy `npm ci` trong thư mục dự án.
2. Sao chép `.env.example` thành `.env`. Tạo mật khẩu riêng cho `NC5_OPERATOR_PASSWORD` và `NODE_RED_ADMIN_PASSWORD`. Tài khoản tự đăng ký trên dashboard có quyền xem.
3. Kết nối ESP32 với Wi-Fi 2,4 GHz có đường tới máy chạy MQTT. Điền IPv4 của máy chủ vào `CB1_MQTT_LAN_IP`. Nếu dùng Windows Mobile hotspot, chạy `ipconfig` để xác nhận IPv4 của card Wi-Fi Direct đang cấp mạng cho ESP32.
4. Chạy `npm run mqtt` ở terminal thứ nhất. Broker MQTT cục bộ sẽ tạo mật khẩu thiết bị tại `.runtime/cb1-mqtt-password.txt`.
5. Mở `firmware/SmartClassroom/SmartClassroom.ino` trong Arduino IDE, chọn **DOIT ESP32 DEVKIT V1**. Sao chép `classroom.example.h` thành `classroom.local.h` cạnh sketch. Điền tên và mật khẩu Wi-Fi, IPv4 máy chạy broker, và mật khẩu MQTT bước 4. Giữ hai cổng MQTT giống nhau. Nạp sketch và mở Serial Monitor ở 115200 baud.
6. Chạy `npm start` ở terminal thứ hai. Mở địa chỉ dashboard in ra trong terminal và đăng nhập bằng tài khoản điều khiển trong `.env`.

Mặc định dashboard ở [127.0.0.1:1888/dashboard](http://127.0.0.1:1888/dashboard/). Đặt `CLASSROOM_HOST` là IPv4 của mạng mà các máy truy cập dùng chung nếu cần mở dashboard trên mạng đó. Editor dùng đường dẫn `/editor/`, chỉ mở trên chính máy chạy Node-RED và cần tài khoản Editor riêng. Muốn dùng Tailscale Serve qua HTTPS, cấu hình Node-RED lắng nghe tại `127.0.0.1` và dùng tài khoản thuộc tailnet được nhóm cấp quyền.

## Chân firmware

| Thiết bị | Chân tín hiệu trên ESP32 |
| --- | --- |
| DHT20 I²C | SDA GPIO32, SCL GPIO33 |
| LED RGB âm chung | R GPIO25, G GPIO26, B GPIO27, mỗi chân có điện trở hạn dòng |
| Quang trở | AO GPIO34 |
| SG90 | PWM GPIO18, nguồn servo 5 V nhánh riêng và nối chung GND |
| HC-SR04 | TRIG GPIO19, ECHO vào GPIO21 qua mạch chia áp |
| PIR HC-SR501 | OUT GPIO22 |
| Module buzzer | IN GPIO23 |

Kiểm tra các chân, hạn dòng LED và nguồn servo trước khi chạy. Góc servo trong firmware là giá trị đặt để thử cơ cấu. Dashboard hiển thị xác nhận ESP32 đã xuất lệnh PWM vì SG90 chưa có cảm biến phản hồi vị trí.

## Dịch vụ

| Chức năng | Cấu hình |
| --- | --- |
| NC1, NC2 và NC5 | Điền `NC1_MONGODB_URI` và `NC1_MONGODB_DB` cho Atlas. Máy chạy Node-RED cần có IP trong Access List. Node-RED giữ bản ghi chưa gửi trong hàng đợi cục bộ khi Atlas gián đoạn. |
| NC3 | Điền `NC3_GMAIL_USER` và `NC3_GMAIL_APP_PASSWORD`. Tài khoản điều khiển dùng trang **Lịch sử và email** để chọn địa chỉ nhận, ngưỡng và gửi thử. |
| NC6 | Trong **Điều khiển**, đặt tên kênh ntfy dài và khó đoán rồi đăng ký đúng tên kênh trên điện thoại. Có thể cấu hình `NTFY_TOKEN` nếu kênh yêu cầu xác thực. Thông báo được gửi khi ESP32 xác nhận lệnh servo. |
| NC9 | Điền `GEMINI_API_KEY`. Chatbot dùng số đo và thời điểm đã nhận hoặc lịch sử truy vấn được; giao diện báo khi thiếu dữ liệu. |

Có thể chạy tạm tài khoản cục bộ bằng `NC5_LOCAL_ACCOUNTS=1` trong lúc kiểm tra trên máy. Xóa cấu hình đó khi chuyển NC5 sang Atlas. Giữ `.env`, `.runtime` và `classroom.local.h` trên máy. Node-RED tạo lại flow từ mã nguồn trong `dashboard/` mỗi lần khởi động. Để giữ thay đổi làm bằng Editor, hãy export flow riêng trước khi khởi động lại.

MQTT sử dụng `classroom/env/telemetry`, `classroom/sensing/telemetry`, `classroom/control/cmd`, `classroom/control/state`, `classroom/security/cmd`, `classroom/security/event` và `classroom/device/availability`. Lệnh điều khiển và phản hồi được đối chiếu bằng `commandId`.
