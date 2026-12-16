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

## 2. Chạy broker và Node-RED

Mở PowerShell trong thư mục `final_iot_project`. Cài Eclipse Mosquitto và chạy `npm.cmd ci` để cài đúng phiên bản thư viện. Xem [README](README.md) để khai báo đường dẫn Mosquitto nếu cài ngoài vị trí mặc định.

**Terminal 1:** Chạy broker MQTT. Dùng `ipconfig` để xem `IPv4 Address` ở mục Wi-Fi. Thay IP ví dụ bằng IP máy đang chạy broker. ESP32 và máy chạy broker cần ở cùng mạng nội bộ có thể liên lạc. ESP32 dùng Wi-Fi 2,4 GHz.

```powershell
$env:CB1_MQTT_LAN_IP = '192.168.8.218'
npm.cmd run mqtt:cb1
```

Broker nghe trên `127.0.0.1:1883` cho Node-RED và trên IP Wi-Fi đã chỉ định cho ESP32. Khi khởi động với IP Wi-Fi, broker tạo mật khẩu thiết bị tại `.runtime/cb1-mqtt-password.txt` và dùng lại ở các lần sau. MQTT trong bản thử nghiệm này chạy bằng TCP trên mạng nội bộ.

**Terminal 2:** Dừng tiến trình `npm start` cũ bằng `Ctrl+C` nếu đang chạy, rồi khởi động lại để Node-RED nạp flow mới.

```powershell
npm.cmd start
```

Mở [Tổng quan](http://127.0.0.1:1888/dashboard/tong-quan). Nếu muốn xem luồng, mở [tab Quốc Việt trong Editor](http://127.0.0.1:1888/editor/#flow/viet). Node `CB1 · Nhận số đo DHT20` có trạng thái `connected` khi Node-RED đã vào broker. Hai ô số đo ở **Tổng quan** sẽ để `—` cho đến khi có mẫu hợp lệ. Giữ cả hai terminal chạy trong lúc test.

## 3. Nạp firmware CB1

1. Trong `firmware/CB1_DHT20_MQTT`, nếu chưa có `cb1.local.h`, sao chép `cb1.example.h` thành `cb1.local.h`.
2. Trong `cb1.local.h`, điền `WIFI_SSID`, `WIFI_PASSWORD`, `MQTT_HOST` bằng IPv4 Wi-Fi của laptop, và `MQTT_PASSWORD` bằng mật khẩu ở `.runtime/cb1-mqtt-password.txt`. Giữ `MQTT_USERNAME = "cb1-device"` và `MQTT_PORT = 1883`. `cb1.local.h` đã nằm trong `.gitignore`.
3. Mở `CB1_DHT20_MQTT.ino` trong Arduino IDE. Cắm USB, chọn **DOIT ESP32 DEVKIT V1** và cổng COM của board, rồi bấm **Upload**.
4. Mở **Serial Monitor** ở `115200 baud`. Dòng `DHT20: ... C | ... %RH` kiểm tra riêng đường dây và cảm biến, kể cả khi chưa cấu hình Wi-Fi. Dòng `MQTT publish: {...}` xuất hiện khi firmware đã kết nối broker và gửi mẫu. Vào **Tổng quan** đối chiếu nhiệt độ, độ ẩm và giờ cập nhật. Khi cần chẩn đoán mã thiết bị hoặc số thứ tự mẫu, xem bản tin trong Serial hoặc Node-RED Editor.
5. Rút USB nếu USB đang cấp nguồn duy nhất cho board. Sau khoảng 15–20 giây, dashboard giữ giá trị cuối và hiện **Số đo gần nhất lúc**. Cắm lại, kiểm tra thời điểm **Cập nhật lúc** tăng theo số đo mới.

### Thử thêm ánh sáng và khoảng cách

Trên mạch dùng cảm biến ánh sáng ở `D34` và HC-SR04 với `TRIG → D19`, `ECHO → mạch chia áp → D21`, có thể đặt `#define ENABLE_ROOM_SENSORS 1` trong `cb1.local.h` trước khi nạp. Sketch sẽ đọc cả hai cảm biến và gửi bản tin `classroom/sensing/telemetry` cùng với bản tin CB1. [Đấu chân ECHO trên thiết bị 3,3 V](https://learn.adafruit.com/distance-measurement-ultrasound-hcsr04/connect-the-sensor)

Ánh sáng được gửi dưới dạng số đếm ADC. Dashboard hiện đơn vị `ADC`, hoặc `%` nếu firmware gửi trường `lightPercent` đã chuẩn hóa. Khi HC-SR04 thiếu xung phản hồi hoặc khoảng cách nằm ngoài dải đo của sketch, trường `distanceCm` là `null` và dashboard báo **Không đọc được số đo**. Nếu nhóm đang dùng một sketch chung để điều khiển servo, LED hoặc buzzer, ghép phần gửi MQTT vào sketch đó để giữ các chức năng hiện có.

| Serial Monitor | Kiểm tra |
| --- | --- |
| `Che do Serial.` | Có thể dùng Serial để thử mạch ngay. Điền thông tin mạng trong `cb1.local.h` rồi nạp lại để gửi lên dashboard. |
| `Dang cho Wi-Fi.` | Tên mạng, mật khẩu và mạng Wi-Fi 2,4 GHz. |
| `Dang cho MQTT. IP ESP32: ...` | IP `MQTT_HOST`, broker đã nghe ở IP Wi-Fi, mật khẩu MQTT, mạng có cho hai thiết bị liên lạc và Windows có cho phép kết nối TCP 1883 từ mạng thử nghiệm hay chưa. |
| `Loi doc DHT20, ma: ...` | Nguồn, GND chung, dây SDA/SCL và giắc trắng của DHT20. |
| Có `MQTT publish: {...}`, nhưng dashboard báo chờ | Tiến trình Node-RED đã khởi động lại bằng code mới và node MQTT trong tab Quốc Việt hiện `connected`. |

## 4. Giải thích khi vấn đáp

**DHT20 → ESP32.** DHT20 đo nhiệt độ theo °C và độ ẩm tương đối theo `%RH`. `54 %RH` nghĩa là áp suất hơi nước hiện tại bằng khoảng 54% mức bão hòa ở nhiệt độ đó. ESP32 giao tiếp với cảm biến qua I²C. `SDA` mang dữ liệu, `SCL` mang xung đồng hồ và `0x38` là địa chỉ của DHT20. `Wire.begin(32, 33)` khai báo hai chân mà nhóm đã đấu dây.

**ESP32 → MQTT.** Vòng lặp dùng `millis()` để đọc khoảng mỗi 5 giây, kể cả khi mất kết nối. `dht20.read()` kiểm tra giao tiếp và checksum trước khi firmware dùng hai giá trị. Khi Wi-Fi và MQTT sẵn sàng, firmware gửi mẫu hiện tại lên topic `classroom/env/telemetry`. Ví dụ một bản tin có dạng `{"deviceId":"nhom07-cb1-000012345678","seq":8,"temperature":30.4,"humidity":54.0}`. `deviceId` lấy từ MAC, còn `seq` đếm mẫu được firmware gửi trong phiên khởi động hiện tại.

**Broker → Node-RED.** Broker nhận bản tin từ ESP32 và chuyển cho node `mqtt in` đã đăng ký topic. Node này chuyển JSON thành object `msg.payload`. `link out` chuyển object tới tab dùng chung. Function kiểm tra tên thiết bị, số thứ tự và miền giá trị, rồi ghi giờ nhận và số đo vào `state.cb1`. `QoS 0` gửi mẫu theo khả năng của kết nối. `retain` tắt để tránh lấy bản tin cũ của broker làm mẫu mới khi Node-RED đăng ký lại.

**Node-RED → FlowFuse.** Function gửi trạng thái dùng chung tới các trang. `ui-template` của **Tổng quan** lấy `state.cb1` để vẽ hai ô DHT20. Trước mẫu đầu tiên, giao diện hiện `—`. Khi mẫu cuối cũ từ 15 giây trở lên, trạng thái đổi ở lần cập nhật tiếp theo, tối đa khoảng một nhịp 5 giây. State này nằm trong bộ nhớ Node-RED và sẽ khởi tạo lại khi restart. Phần lưu lịch sử thật vào cơ sở dữ liệu thuộc NC1.

**USB và `115200 baud`.** USB dùng để cấp nguồn, nạp chương trình và xem log. `115200` trên Serial Monitor phải khớp `Serial.begin(115200)` trong firmware. Bản tin lên dashboard đi qua Wi-Fi và MQTT.
