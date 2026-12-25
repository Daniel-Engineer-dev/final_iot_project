# NC1 · Lưu lịch sử thiết bị lên MongoDB

NC1 nằm trong tab [Quốc Việt · CB1, NC1–NC3](http://127.0.0.1:1888/editor/#flow/viet). Node nhận MQTT chuyển bản tin vào **NC1 · Kiểm tra dữ liệu và thêm giờ nhận**. Mẫu DHT20 hợp lệ cập nhật **Tổng quan** ngay, đồng thời đi vào **NC1 · Lưu lịch sử MongoDB**. NC2 truy vấn các bản ghi này trên trang **Lịch sử và email**.

## Kích hoạt ghi Atlas

1. Nhờ người quản lý Atlas cấp tài khoản riêng có quyền `readWrite` trên database dành cho lịch sử, ví dụ `smart_classroom_telemetry_dev`. Cho phép IP công cộng của máy chạy Node-RED trong IP Access List. Xem [hướng dẫn MongoDB của nhóm](HUONG_DAN_MONGODB.md).
2. Mở `.env.nc1` ở thư mục có `package.json` hoặc tạo tệp nếu chưa có. Điền URI của tài khoản lịch sử và bỏ dấu `#` trước `NC1_MONGODB_URI` nếu dùng mẫu đã tạo. `.gitignore` đã bỏ qua tệp này. Dùng đúng tên database quản trị viên đã cấp. Với URI Atlas, dùng URI `mongodb+srv` từ mục **Connect → Drivers** và mã hóa URL cho ký tự đặc biệt trong tài khoản nếu cần.

   ```dotenv
   NC1_MONGODB_URI="mongodb+srv://<user>:<password>@<cluster>/?retryWrites=true"
   NC1_MONGODB_DB=smart_classroom_telemetry_dev
   ```

3. Dùng `npm.cmd ci` nếu máy chưa cài dependency mới, rồi khởi động lại broker `npm.cmd run mqtt` và Node-RED `npm.cmd start`. Nếu thử với ESP32, đặt `CB1_MQTT_LAN_IP` như trong [hướng dẫn CB1](HUONG_DAN_CB1.md). Node-RED đọc `.env.nc1` lúc khởi động và ghi vào collection **`device_history`** trong database cấu hình. NC1 và NC5 dùng driver `mongodb` với các collection riêng.
4. Để ESP32 gửi vài mẫu. Trong Editor, kiểm tra node ghi hiện **Đã lưu phiên này** tăng lên và số **chờ** về 0. Trong Atlas **Browse Collections**, lọc `{"kind":"environment","deviceId":"<mã thiết bị>"}`, sắp xếp `{"recordedAt":-1}` và đối chiếu ít nhất hai mẫu với Serial và dashboard. `recordedAt` lưu kiểu BSON Date theo UTC. Khi hiển thị, dashboard có thể đổi sang giờ Việt Nam.

## Dữ liệu được nhận

Mỗi bản tin cần `deviceId`. `seq` của CB1 là bắt buộc, còn các nguồn khác có thể gửi nếu firmware đã có bộ đếm. Bảng là định dạng hiện tại của bên nhận NC1. CB3, NC7 và các phần sự kiện cần đối chiếu tên trường với firmware của nhóm khi ghép mạch.

| MQTT topic | Các trường ngoài `deviceId` | Giá trị `kind` |
| --- | --- | --- |
| `classroom/env/telemetry` | `seq`, `temperature` (°C), `humidity` (%RH) | `environment` |
| `classroom/sensing/telemetry` | Một hoặc nhiều trong `lightAdc`, `lightPercent`, `distanceCm`. Có thể gửi `null` cho phép đo lỗi. | `sensing` |
| `classroom/control/state` | `commandId`, `device` (`led` hoặc `window`), `applied` (boolean), mã `error` nếu có | `control` |
| `classroom/security/event` | `armed`, `motion`, `buzzer` (boolean) | `security` |
| `classroom/device/availability` | `status` là `online` hoặc `offline` | `availability` |

Node-RED thêm `topic`, `kind` và `recordedAt`. Bản tin retained được phát lại khi đăng ký và các mẫu sai định dạng bị bỏ qua. Các lượt mô phỏng trên dashboard đi qua một luồng riêng.

## Kiểm tra khi MongoDB lỗi

- Bản ghi được ghi vào `.runtime/classroom/nc1-outbox` trước theo cấu hình mặc định. Nếu MongoDB gián đoạn, node hiển thị số mẫu chờ và thử lại. Giữ thư mục `.runtime` để tiếp tục ghi sau khi khởi động lại.
- Mỗi bản ghi có `_id` cố định trong hàng đợi. Nếu ghi thành công nhưng Node-RED chưa kịp xóa tệp cục bộ, lần thử lại dùng cùng `_id` và giữ bản ghi đầu tiên. Hai mẫu ESP32 gửi riêng vẫn là hai bản ghi.
- Hàng đợi tối đa 2.000 mẫu. Nếu đầy hoặc đĩa lỗi, Editor báo lỗi. Nếu chưa cấu hình URI, node hiện **Chưa cấu hình MongoDB** và CB1 vẫn hiển thị số đo hiện tại.

## NC2 · Xem lại lịch sử theo ngày

1. Mở [Lịch sử và email](http://127.0.0.1:1888/dashboard/lich-su) bằng tài khoản xem trước có quyền xem. Chọn số đo DHT20, ánh sáng hoặc khoảng cách, điền **Từ ngày**, **Đến ngày**, rồi chọn **Xem biểu đồ**.
2. NC2 dùng cùng database và collection với NC1. Node-RED nhận ba tham số `metric`, `from`, `to`, chỉ truy vấn trường hợp lệ và lấy trọn các ngày đã chọn theo giờ Việt Nam. Ví dụ ngày 14/12 tính từ `00:00` ngày 14 đến trước `00:00` ngày 15 theo UTC+7.
3. Giao diện ghi lựa chọn vào URL. Tải lại trang để gửi lại truy vấn, rồi đối chiếu số mẫu và khoảng giờ với Atlas. Nếu khoảng ngày rỗng, giao diện hiện thông báo. Giá trị `null` của phép đo lỗi được bỏ qua, còn số `0` hợp lệ vẫn hiện trên biểu đồ.
4. Với tối đa 360 mẫu, biểu đồ vẽ từng mẫu theo thời điểm nhận. Với nhiều mẫu hơn, MongoDB nhóm theo tối đa 360 khoảng thời gian và tính giá trị trung bình để vẽ. Tổng số mẫu, thấp nhất và cao nhất vẫn tính từ tất cả bản ghi được lọc. [Tài liệu MongoDB về `$bucket`](https://www.mongodb.com/docs/manual/reference/operator/aggregation/bucket/)

Trong Editor, luồng NC2 là **Yêu cầu lịch sử → Truy vấn MongoDB theo ngày → Trả số đo cho biểu đồ**. `ui-template` gửi yêu cầu HTTP và vẽ dữ liệu vừa nhận.

## NC3 · Cảnh báo nhiệt độ

1. Tạo `.env.nc3` cạnh `package.json`, điền tài khoản Gmail gửi cảnh báo và mật khẩu ứng dụng vào tệp này. `.gitignore` bỏ qua tệp. Nếu tài khoản dùng được mật khẩu ứng dụng, bật xác minh hai bước và tạo mật khẩu ứng dụng trong Google Account. [Hướng dẫn Google](https://support.google.com/accounts/answer/185833)

   ```dotenv
   NC3_GMAIL_USER="tai-khoan-gui@gmail.com"
   NC3_GMAIL_APP_PASSWORD="mat-khau-ung-dung"
   ```

2. Khởi động lại Node-RED. Trong **Lịch sử và email**, vào vai điều khiển, nhập địa chỉ người nhận và ngưỡng rồi chọn **Lưu cấu hình**. Dùng **Thử gửi email** để xác nhận Gmail nhận thư và kiểm tra hộp thư người nhận.
3. Node **NC3 · Cảnh báo nhiệt độ qua Gmail** chỉ xử lý mẫu nhiệt độ CB1 đã qua kiểm tra. Một đợt bắt đầu khi nhiệt độ vượt ngưỡng. Các mẫu tiếp theo trên ngưỡng thuộc cùng đợt. Đợt nóng kết thúc khi nhiệt độ xuống thấp hơn ngưỡng ít nhất 1 °C. Các lần thử tự động cách nhau tối thiểu 5 phút nếu giữ nguyên cấu hình.
4. Trạng thái đợt cảnh báo, cấu hình người nhận và nhật ký nằm trong `.runtime/classroom/nc3-alerts.json`. Node-RED lưu thời điểm thử trước khi gọi SMTP và ghi nhận trạng thái nóng khi SMTP chấp nhận thư. Nếu SMTP lỗi, xem trạng thái trong nhật ký và dùng nút thử gửi sau khi kiểm tra cấu hình.

NC3 lấy số đo trực tiếp từ luồng CB1. MongoDB lưu số đo cho NC1–NC2 nên kết nối Atlas và cấu hình Gmail được kiểm tra riêng.
