# CB1 · Đo nhiệt độ và độ ẩm bằng ESP32

CB1 hiển thị số đo DHT20 trên trang **Tổng quan**. Trong Node-RED Editor, điểm nhận số đo nằm ở tab **Quốc Việt · CB1, NC1–NC3**. NC1 lưu số đo vào MongoDB để xem lại trên trang **Lịch sử và email** qua NC2. [Hướng dẫn NC1 và NC2](HUONG_DAN_NC1.md)

## 1. Kiểm tra dây

Giữ hai dây tín hiệu như lúc chạy sketch test DHT20. Rút USB trước khi chỉnh dây và đối chiếu chữ in trên module, vì màu dây nối có thể đổi qua mỗi giắc. Với module MKE-S11 trong ảnh, MakerEdu quy định nguồn cấp `5V` và hỗ trợ tín hiệu I²C `3,3V` của ESP32. Nếu rail `+` hiện đang cấp `3V3` cho các linh kiện khác, hãy dùng một đường `5V` riêng cho module và nối GND chung. Chỉ lấy nguồn từ `VIN` nếu đã xác nhận chân đó có khoảng `5V` khi cấp USB trên board đang dùng. [Hướng dẫn MKE-S11 của MakerEdu](https://github.com/makereduvn/MKE-S11-DHT20-I2C-TEMPERATURE-HUMIDITY-SENSOR#c%C3%A1c-ch%C3%A2n-t%C3%ADn-hi%E1%BB%87u)

| DHT20 | ESP32 DOIT DEVKIT V1 |
| --- | --- |
| `5V` | Nguồn `5V` đã xác nhận |
| `GND` | `GND` hoặc rail `−` đang nối với `GND` |
| `SDA` | `D32` (`GPIO32`) |
| `SCL` | `D33` (`GPIO33`) |

## 2. Chạy firmware tích hợp

1. Làm theo phần [chạy dự án trong README](README.md#chạy-dự-án) để cấu hình Wi-Fi 2,4 GHz, địa chỉ máy chủ và mật khẩu MQTT. Mở sketch [SmartClassroom](firmware/SmartClassroom/SmartClassroom.ino) trong Arduino IDE, chọn **DOIT ESP32 DEVKIT V1** và đúng cổng COM. Nếu cần nạp cấu hình mạng mới, dùng tệp riêng `firmware/SmartClassroom/classroom.local.h`.
2. Giữ hai terminal chạy `npm.cmd run mqtt` và `npm.cmd start`. Đăng nhập Dashboard rồi mở **Tổng quan**. Trong Editor của máy chủ, tab **Quốc Việt · CB1, NC1–NC3** chứa node **CB1 · Nhận số đo DHT20**.
3. Mở Serial Monitor ở **115200 baud**. Dòng `DHT20: {...}` cho biết giá trị ESP32 đọc được. So sánh nhiệt độ, độ ẩm và giờ cập nhật trên Tổng quan. Xem thêm [cách chẩn đoán trên SmartClassroom](README.md#chẩn-đoán-trên-smartclassroom).

## 3. Luồng xử lý

- **Cảm biến.** ESP32 dùng SDA GPIO32 và SCL GPIO33 để tiếp cận DHT20 tại địa chỉ I²C `0x38`. Firmware kích đo theo chu kỳ khoảng 5 giây, rồi đọc và kiểm tra kết quả khi cảm biến sẵn sàng. Lỗi đo gửi cặp giá trị `null`.
- **MQTT.** ESP32 gửi `deviceId`, `bootId`, `seq`, `temperature` và `humidity` đến Mosquitto trên `classroom/env/telemetry`. Firmware gửi với QoS 1, còn node CB1 đăng ký QoS 0. Telemetry dùng `retain=false`.
- **Node-RED và FlowFuse.** Node-RED kiểm tra dữ liệu và thêm giờ nhận. Tổng quan lấy mẫu mới từ trạng thái dùng chung. NC1 lưu mẫu hợp lệ và NC3 xét ngưỡng cảnh báo. Hai ô CB1 hiện dấu gạch nếu chưa có mẫu hoặc mẫu báo lỗi. Khi mẫu cũ từ 15 giây hoặc bo ngoại tuyến, giao diện ghi **Số đo gần nhất lúc** cho giá trị còn hiển thị.

## 4. Chẩn đoán nhanh

| Dấu hiệu | Điểm kiểm tra |
| --- | --- |
| Serial không có mẫu hợp lệ | Nguồn, GND chung, dây SDA/SCL và cổng COM 115200 baud. |
| Serial có số đo, ESP32 chưa có địa chỉ IP | SSID, mật khẩu và băng tần Wi-Fi trong firmware đang chạy. |
| ESP32 có IP, MQTT lỗi | Địa chỉ broker, cổng, tài khoản thiết bị và quyền truy cập qua mạng nội bộ. |
| MQTT có bản tin, dashboard chưa đổi | Node nhận đang kết nối, topic đúng, dữ liệu hợp lệ và thời gian cập nhật. |
