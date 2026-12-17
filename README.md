# Phòng học thông minh · Nhóm 07

ESP32 đọc DHT20, quang trở, HC-SR04 và PIR. Node-RED kết nối Eclipse Mosquitto qua MQTT, cập nhật FlowFuse Dashboard, lưu lịch sử vào MongoDB Atlas và gửi lệnh cho LED, servo và chế độ giám sát. Khi đã bật giám sát, ESP32 xử lý PIR và buzzer tại chỗ.

## Chạy dự án

1. Cài Node.js 22 trở lên và [Eclipse Mosquitto 2.x](https://mosquitto.org/download/), gồm công cụ `mosquitto_passwd`. Trên Windows, bộ cài mặc định ở `C:/Program Files/mosquitto`. Nếu cài ở chỗ khác, thêm thư mục vào PATH hoặc điền hai đường dẫn trong `.env.example`. Chạy `npm ci` trong thư mục dự án.
2. Sao chép `.env.example` thành `.env`. Tạo mật khẩu riêng cho `NC5_OPERATOR_PASSWORD` và `NODE_RED_ADMIN_PASSWORD`. Tài khoản tự đăng ký trên dashboard có quyền xem.
3. Kết nối ESP32 với Wi-Fi 2,4 GHz có đường tới máy chạy MQTT. Điền IPv4 của máy chủ vào `CB1_MQTT_LAN_IP`. Nếu dùng Windows Mobile hotspot, chạy `ipconfig` để xác nhận IPv4 của card Wi-Fi Direct đang cấp mạng cho ESP32.
4. Chạy `npm run mqtt` ở terminal thứ nhất. Lệnh khởi động Mosquitto với hai địa chỉ nghe. Node-RED vào `127.0.0.1` và ESP32 vào địa chỉ Wi-Fi đã cấu hình, dùng tài khoản `cb1-device` với mật khẩu tại `.runtime/cb1-mqtt-password.txt`. Dự án dùng lại mật khẩu đã có. Nếu cổng MQTT đang bận, dừng broker cũ trước khi chạy. Giữ cổng MQTT trong mạng nội bộ.
5. Mở `firmware/SmartClassroom/SmartClassroom.ino` trong Arduino IDE, chọn **DOIT ESP32 DEVKIT V1**. Sao chép `classroom.example.h` thành `classroom.local.h` cạnh sketch. Điền tên và mật khẩu Wi-Fi, IPv4 máy chạy broker, và mật khẩu MQTT bước 4. Giữ hai cổng MQTT giống nhau. Nạp sketch và mở Serial Monitor ở 115200 baud.
6. Chạy `npm start` ở terminal thứ hai. Mở địa chỉ dashboard in ra trong terminal và đăng nhập bằng tài khoản điều khiển trong `.env`.

Mặc định dashboard ở [127.0.0.1:1888/dashboard](http://127.0.0.1:1888/dashboard/). Đặt `CLASSROOM_HOST` là IPv4 của máy chạy Node-RED nếu các thành viên truy cập qua Wi-Fi chung. Editor dùng đường dẫn `/editor/`, chỉ mở trên chính máy chạy Node-RED và cần tài khoản Editor riêng.

Nếu ESP32 nối trực tiếp Wi-Fi chung, mạng phải có băng tần 2,4 GHz và cho phép các thiết bị kết nối tới máy chủ. Đặt `CLASSROOM_HOST` và `CB1_MQTT_LAN_IP` trong `.env` cùng bằng IPv4 của máy chủ trên mạng này. Điền cùng địa chỉ vào `MQTT_HOST` trong `classroom.local.h`. Nếu dùng hotspot riêng, giữ `CLASSROOM_HOST` trên Wi-Fi chung và dùng địa chỉ phía hotspot cho hai biến MQTT. Khi đổi địa chỉ trong firmware, cần nạp lại mạch.

Kiểm tra Serial để xác nhận ESP32 nhận IP và broker xác nhận hai đăng ký điều khiển. Firmware thử lại sau 15 giây khi mất liên kết Wi-Fi. Nếu đã kết nối với điểm truy cập nhưng chưa nhận được IP, thời hạn thử lại là 45 giây tính từ lúc bắt đầu kết nối. Khi gặp `NO_AP_FOUND`, kiểm tra mạng 2,4 GHz tại vị trí của mạch. Mở `http://<CLASSROOM_HOST>:1888/dang-nhap` trên máy thứ hai và kiểm tra giờ nhận mẫu mới ở **Tổng quan**.

### Truy cập từ xa qua Tailscale

Đặt `CLASSROOM_HOST=127.0.0.1` và khởi động Node-RED. Kết nối máy chủ và điện thoại vào cùng tailnet được nhóm cấp quyền. Trên máy chủ, chạy lệnh sau. Dùng terminal có quyền Administrator trên Windows và thay `1888` nếu dùng cổng web khác.

```console
tailscale serve --bg --https=443 http://127.0.0.1:1888
tailscale serve status
```

Mở địa chỉ HTTPS mà lệnh in ra, thêm `/dang-nhap`, rồi đăng nhập tài khoản dashboard. Thử lại từ điện thoại dùng dữ liệu di động khi Tailscale trên điện thoại đang kết nối. ESP32 tiếp tục gửi MQTT trong mạng nội bộ. [Tài liệu Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)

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

Kiểm tra các chân, hạn dòng LED và nguồn servo trước khi chạy. Bản này dùng servo quay liên tục. Mỗi lệnh mở hoặc đóng phát xung theo một chiều trong 160 ms, phát xung trung tính trong 100 ms rồi ngắt. ESP32 khởi động ở trạng thái nghỉ. Các giá trị 0° và 50° nhận diện lệnh đóng và mở. ACK xác nhận bộ phát đã nhận lệnh. Cần quan sát vị trí thực tế, nhất là sau khi mất nguồn. Xem [thông số xung](firmware/SmartClassroom/src/window_motion.h) khi thay servo.

Mạch đang dùng DHT20 I²C cho CB1. Bản thuyết minh ban đầu ghi DHT22 trên GPIO4. Ghi rõ sự thay đổi linh kiện và sơ đồ chân trong báo cáo nghiệm thu.

## CB3 · Đo ánh sáng

Nối AO của quang trở LM393 vào GPIO34, dùng 3V3 và GND. Khi chạy [SmartClassroom](firmware/SmartClassroom/SmartClassroom.ino), ESP32 lấy trung bình 16 lần đọc ADC 12 bit mỗi 5 giây. Bản tin MQTT `classroom/sensing/telemetry` gồm `deviceId`, `seq`, `lightAdc`, `lightPercent` và `distanceCm`. Nếu bộ ADC báo lỗi, cả hai trường ánh sáng là `null`. Khoảng cách vẫn được gửi độc lập.

1. Mở **Tổng quan** hoặc **Giám sát** sau khi đăng nhập. Che rồi chiếu sáng cảm biến, giữ mỗi trạng thái ít nhất một chu kỳ. Đối chiếu dòng `Cam bien` trên Serial Monitor với bản tin MQTT, ADC, phần trăm và giờ nhận trên dashboard.
2. Ghi ADC khi sáng và khi tối. Trong `firmware/SmartClassroom/classroom.local.h`, đặt `#define CLASSROOM_LIGHT_BRIGHT_ADC 4095` và `#define CLASSROOM_LIGHT_DARK_ADC 0` trên hai dòng riêng, thay các số mặc định bằng hai số đo thực tế rồi nạp lại. Hai mốc phải khác nhau và trong khoảng 0–4095. Hỗ trợ cả hai chiều ADC. Mức sáng tương đối được giới hạn trong 0–100%, không phải lux.
3. Khi ESP32 ngoại tuyến hoặc mẫu MQTT đã cũ từ 15 giây, dashboard ghi rõ thời điểm nhận gần nhất. Nếu có lỗi đọc, dashboard báo thiếu số đo. Chân analog để hở vẫn có thể trả ADC hợp lệ nên cần kiểm tra phản ứng khi che và chiếu sáng.

### Thử riêng qua USB

- Nạp [esp32-light](firmware/esp32-light/esp32-light.ino) để kiểm tra riêng GPIO34 ở 115200 baud, hai dòng ADC mỗi giây. Đóng Serial Monitor. Đặt `CLASSROOM_HOST` thành `127.0.0.1`, chạy `npm start`, rồi `npm run light` ở terminal khác. Cần `uv` để cài pyserial và PyUSB. Nếu đổi `PORT`, đặt cùng giá trị cho hai lệnh.
- Trình đọc tự tìm một CP2102 và thử kết nối lại sau 2 giây. Có thể chọn cổng bằng `LIGHT_PORT=/dev/ttyUSB0 npm run light`. Node-RED chỉ nhận `POST /sensing/light` trực tiếp trên localhost với `X-Light-Source: usb` và một số ADC dạng `text/plain`. USB mặc định dùng mốc tối 0 và sáng 4095 như firmware. Khi hiệu chỉnh, đặt `LIGHT_BRIGHT_ADC` và `LIGHT_DARK_ADC` trong `.env` trùng hai mốc của firmware rồi khởi động lại Node-RED.
- Dashboard ưu tiên mẫu MQTT còn mới khi thiết bị trực tuyến. Mẫu USB chỉ dùng để xem thử, được ẩn ở lần cập nhật khi đã quá 3 giây và không thay đổi trạng thái kết nối, quyền điều khiển hay lịch sử MQTT. Dừng trình đọc bằng Ctrl+C và nạp lại SmartClassroom để chạy chung.

## Kiểm tra bảy thiết bị bằng Arduino IDE

Mở [esp32-device-test.ino](firmware/esp32-device-test/esp32-device-test.ino), cài thư viện DHT20 của Rob Tillaart và chọn ESP32 Dev Module. Dừng trình đọc USB trước khi nạp. Dùng chung GND và bảo đảm các tín hiệu vào ESP32 ở mức 3,3 V. Nếu dùng HC-SR04 có ECHO 5 V, cần hạ mức ECHO trước khi nối D21.

Dùng Arduino-ESP32 3.x và mở Serial Monitor ở 115200 baud sau khi nạp. ESP32 lấy nguồn USB, servo và PIR dùng adapter 5 V riêng, chung GND với ESP32. Để trống VIN. Gửi `a` để thử lần lượt còi, LED và servo một lần.

- Với PIR HC-SR501, nối OUT vào D22. Chờ ổn định rồi đối chiếu `PIR: 0` khi đứng yên và `PIR: 1` khi đi ngang.
- Gửi `r` để thử đỏ, lục, lam trên D25, D26, D27, mỗi màu qua một điện trở 330 Ω. Mặc định LED âm chung. Nếu LED dương chung, nối chân chung vào 3V3 và đặt `COMMON_ANODE` thành `true`.
- Gửi `s` để thử servo D18 với xung 1500, 1300, 1700 rồi 1500 µs. Dòng `Servo: measured` báo độ rộng xung và chu kỳ đọc tại D18. Để trống vùng quay và quan sát chuyển động vì phép đo này không xác nhận trục đã quay. Sketch ngắt PWM sau khi thử.
- Che rồi chiếu sáng quang trở AO D34 và kiểm tra ADC thay đổi rõ rệt.
- Sketch thử cả hai thứ tự SDA/SCL trên D32 và D33 cho DHT20 I²C. Kiểm tra nhiệt độ và độ ẩm. Nếu không thấy địa chỉ 0x38, kiểm tra model và dây. DHT11 và DHT22 dùng một dây dữ liệu và cần sketch khác.
- Đặt vật phẳng trước cảm biến siêu âm (TRIG D19, ECHO D21), di chuyển từ 20 đến 40 cm và đối chiếu khoảng cách.
- Gửi chữ `b` để thử còi D23 và nghe trực tiếp. Dòng báo đã phát lệnh không xác nhận còi hoạt động.

Sau khi kiểm tra, nạp lại SmartClassroom để chạy toàn bộ hệ thống. Nạp lại [esp32-light](firmware/esp32-light/esp32-light.ino) trước khi chạy lại `npm run light`.

### Kiểm tra riêng HC-SR04

Ngắt nguồn trước khi đổi dây. Với HC-SR04 tiêu chuẩn, dùng nguồn 5 V đã kiểm tra, GND chung và TRIG D19. Nối ECHO qua điện trở 10 kΩ tới D21 và nối thêm điện trở 10 kΩ từ D21 xuống GND. Không nối trực tiếp ECHO 5 V vào D21.

Nạp [esp32-sonar-test.ino](firmware/esp32-sonar-test/esp32-sonar-test.ino) và mở Serial Monitor 115200 baud. Gửi `t` để đo 10 lần với vật phẳng cách 20–40 cm. `NO_RISE` nghĩa là chưa thấy ECHO lên cao, `NO_FALL` là chưa thấy xung kết thúc trong 30 ms và `HIGH_BEFORE_TRIGGER` là ECHO đã cao trước khi phát.

Để kiểm tra hai GPIO độc lập, ngắt nguồn, tháo hoàn toàn cảm biến và mạch chia áp, nối trực tiếp D19 với D21 bằng dây jumper rồi cấp nguồn lại. Gửi chữ `l` thường. `LOOPBACK PASS` xác nhận D21 đọc được chuỗi thấp, cao, thấp từ D19. Ngắt nguồn và tháo jumper trước khi đấu lại cảm biến.

## Dịch vụ

| Chức năng | Cấu hình |
| --- | --- |
| NC1, NC2 và NC5 | Điền `NC1_MONGODB_URI` và `NC1_MONGODB_DB` cho Atlas. Máy chạy Node-RED cần có IP trong Access List. Node-RED giữ bản ghi chưa gửi trong hàng đợi cục bộ khi Atlas gián đoạn. |
| NC3 | Điền `NC3_GMAIL_USER` và `NC3_GMAIL_APP_PASSWORD`. Tài khoản điều khiển dùng trang **Lịch sử và email** để chọn địa chỉ nhận, ngưỡng và gửi thử. |
| NC6 | Trong **Điều khiển**, đặt tên kênh ntfy dài và khó đoán rồi đăng ký đúng tên kênh trên điện thoại. Có thể cấu hình `NTFY_TOKEN` nếu kênh yêu cầu xác thực. Thông báo được gửi khi ESP32 xác nhận lệnh servo. |
| NC9 | Chatbot trả số đo, đơn vị và thời điểm từ dữ liệu hệ thống. Điền `GEMINI_API_KEY` để dùng thêm Gemini. Khi thiếu dữ liệu, chatbot báo phần còn thiếu. |

Có thể chạy tạm tài khoản cục bộ bằng `NC5_LOCAL_ACCOUNTS=1` trong lúc kiểm tra trên máy. Xóa cấu hình đó khi chuyển NC5 sang Atlas. Giữ `.env`, `.runtime` và `classroom.local.h` trên máy. Node-RED tạo lại flow từ mã nguồn trong `dashboard/` mỗi lần khởi động. Để giữ thay đổi làm bằng Editor, hãy export flow riêng trước khi khởi động lại.

MQTT sử dụng `classroom/env/telemetry`, `classroom/sensing/telemetry`, `classroom/control/cmd`, `classroom/control/state`, `classroom/security/cmd`, `classroom/security/event` và `classroom/device/availability`. Lệnh điều khiển và phản hồi được đối chiếu bằng `commandId`.

Hai topic số đo dùng `deviceId`, `bootId` và `seq` để nhận diện mẫu trong mỗi lần khởi động ESP32. Khi MQTT QoS 1 gửi lại cùng một mẫu, NC1 chỉ lưu một bản và dashboard giữ giờ nhận đầu tiên. Firmware cũ thiếu `bootId` vẫn gửi được dữ liệu nhưng không có bảo đảm này.

NC9 hiểu “tối qua” và “tối nay” là từ 18 giờ đến trước 0 giờ ngày kế tiếp theo giờ Việt Nam. “Nhiệt độ hôm qua so với hiện tại?” trả thống kê hôm qua kèm số đo mới nhất và thời điểm nhận. Mẫu cũ được ghi rõ. Chạy `npm test` để kiểm tra xử lý bản tin, lịch sử và chatbot mà không cần nối mạch.

## Kiểm tra với mạch

Xem [hướng dẫn demo NC7–NC9 và kiểm thử tích hợp](docs/huong-dan-nc7-nc9.md).

- **CB3** — Che quang trở rồi chiếu sáng theo điều kiện demo. Ghi ADC tại hai vị trí ổn định và điền `CLASSROOM_LIGHT_DARK_ADC` và `CLASSROOM_LIGHT_BRIGHT_ADC` trong `classroom.local.h`. Khi hai mốc chưa hợp lệ, firmware dùng thang ADC 0–4095. Phần trăm biểu thị mức tương đối theo thang này.
- **NC4 và NC6** — Thử mở và đóng cửa, quan sát tay servo và cánh cửa, sau đó đối chiếu ACK trên dashboard và thông báo ntfy trên điện thoại. Kiểm tra nguồn 5 V nhánh servo và GND chung nếu tay servo đứng yên.
- **NC7** — Đặt vật phẳng vuông góc lần lượt cách hai mắt cảm biến 20 cm và 40 cm. Ghi 10 mẫu mỗi vị trí ở Serial Monitor 115200, rồi đối chiếu giá trị và thời gian trên dashboard và lịch sử. `NO_RISE` nghĩa là GPIO21 chưa nhận cạnh lên của ECHO. Nếu lỗi lặp lại, ngắt cả USB và nguồn ngoài trước khi kiểm tra GND chung, nguồn cảm biến, dây TRIG và cầu chia áp ECHO theo Phụ lục A của proposal. Khi đo lỗi, khoảng cách là `null` và CB3 vẫn cập nhật ánh sáng.
- **NC8** — Chờ PIR sẵn sàng rồi bật giám sát. Kiểm tra tiếng còi khi có chuyển động. Thử tắt còi lúc PIR còn HIGH và kiểm tra chỉ báo chuyển động. Giữ nguồn cho board khi ngắt MQTT để kiểm tra còi tại chỗ, sau đó kết nối lại và đối chiếu số lần phát hiện trong lúc mất mạng.
