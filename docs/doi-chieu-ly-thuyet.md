# Đối chiếu firmware với bài thực hành IoT

Mở SmartClassroom.ino trong Arduino IDE. setup() khởi tạo board. loop() duy trì kết nối, đọc lệnh MQTT, kiểm tra PIR, đồng bộ trạng thái rồi lấy số đo.

| Bài học | Vị trí và cách dùng trong dự án |
| --- | --- |
| 1.2 LED, trang 8 và 10–11 | writeRgb() trong classroom_hardware.cpp đặt PWM 8 bit cho ba kênh RGB. ledcWrite() dùng thang 0–255 như analogWrite() trong bài. |
| 1.5 Buzzer, trang 4–6 và 1.8 PIR, trang 8–11 | pirDetected() đọc chân OUT bằng digitalRead(). Khi đã bật giám sát và PIR đổi từ LOW sang HIGH, monitorMotion() bật module còi chủ động bằng digitalWrite() rồi tắt sau 1,5 giây. |
| 1.6 HC-SR04, trang 3–6 | readDistance() phát xung TRIG 10 µs và dùng pulseIn() đo ECHO. Quãng đường bằng thời gian nhân tốc độ âm rồi chia hai. Giới hạn chờ 26 ms. Lỗi cho khoảng cách null, còn số đo ánh sáng vẫn được gửi. |
| 1.7 Quang trở, trang 10 | readLightAdc() đọc AO bằng analogRead(). ESP32 lấy trung bình 16 lần. lightPercent() dùng map() và hai mốc đo thực tế. |
| 1.9 Nhiệt độ và độ ẩm, trang 7–8 | Bài dùng DHT11. Mạch nhóm dùng DHT20 I²C. Hiểu thao tác yêu cầu mẫu, đợi cảm biến sẵn sàng và đọc hai giá trị. |
| 1.11 Servo, trang 3–5 | Cùng dùng xung điều khiển. Servo của mô hình quay liên tục, nên writeWindow() phát xung theo chiều đã chọn trong thời gian ngắn, sau đó dừng. |
| 3.5 Node-RED, trang 4–5 và 3.6 MQTT, trang 4–15 | ESP32 publish số đo và subscribe lệnh. Node-RED dùng MQTT In và MQTT Out. Bật Debug “Xem bản tin ESP32” và “Xem lệnh gửi ESP32” trong tab Số đo để xem luồng thật. |
| 4.2 ESP32 Simulator MQTT, trang 7–17 | Cùng dùng broker, mã thiết bị, topic và JSON. classroom_network.cpp dùng thư viện MQTT của Espressif để gửi bản tin QoS 1 và xử lý kết nối riêng với vòng lặp đọc PIR. |

Đọc classroom.cpp khi cần xem logic thiết bị, classroom_hardware.cpp khi cần xem chân và lệnh Arduino. classroom_network.cpp chứa phần Wi-Fi và giao tiếp MQTT. Các topic dùng chung nằm trong classroom_topics.h. Cấu hình, chân nối và hướng dẫn nạp nằm trong README.
