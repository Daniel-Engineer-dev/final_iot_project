# Demo khoảng cách, giám sát và trợ lý phòng học

Dùng [SmartClassroom](../firmware/SmartClassroom/SmartClassroom.ino) cho cả ba chức năng. Cấu hình máy chủ, firmware và tài khoản theo [README](../README.md). Máy chủ chạy `npm run mqtt` trước, rồi `npm start` ở terminal khác. Mỗi người mở `http://<CLASSROOM_HOST>:1888/dang-nhap` trên Wi-Fi chung. Thay cổng nếu đã đổi `PORT`.

Để demo mà không gửi câu hỏi tới Google, khởi động dashboard bằng `GEMINI_API_KEY='' npm start` trên Linux hoặc để trống khóa trong cấu hình của tiến trình Node-RED. Đừng dán khóa, mật khẩu hoặc thông tin tài khoản vào khung chat.

## NC7 · Khoảng cách vật cản

1. Mở **Tổng quan** trên một máy và cùng trang trên máy thứ hai. Đặt vật phẳng trước HC-SR04 rồi thay đổi khoảng cách, giữ mỗi vị trí ít nhất 5 giây. Đối chiếu số cm và giờ nhận trên hai trang với dòng `Cam bien` trên Serial Monitor.
2. Đưa vật ra ngoài vùng đo. Firmware thử tối đa ba lần. Khi không nhận được xung hợp lệ trong khoảng 2–400 cm, bản tin `classroom/sensing/telemetry` ghi `distanceCm: null`. Cả hai trang hiện lỗi và giờ đọc. Che và chiếu sáng quang trở để kiểm tra CB3 vẫn cập nhật.
3. Đưa vật trở lại. Số đo mới thay thế lỗi. Sau 15 giây không có mẫu mới hoặc khi ESP32 ngoại tuyến, số hợp lệ cũ có nhãn **dữ liệu cũ**. Thời gian lấy theo máy chủ và hiển thị theo giờ Việt Nam.

## NC8 · Giám sát ngoài giờ

1. Mở **Điều khiển** sau khi đăng nhập, chờ đồng bộ rồi chọn **Bật giám sát**. Kiểm tra phản hồi xác nhận của ESP32. Lệnh và phản hồi phải trùng `commandId`. Sau 8 giây chưa có phản hồi, kiểm tra kết nối trước khi thử lại.
2. Chờ PIR ổn định 60 giây kể từ lúc khởi động mạch. Đi ngang cảm biến. Kiểm tra chuyển động và trạng thái còi trong nhật ký, đồng thời nghe còi tại chỗ. Còi tự tắt sau 1,5 giây nếu chưa có đợt chuyển động mới. **Tắt còi** giữ nguyên chế độ giám sát và trạng thái PIR. Cảm biến cần trở về mức thấp rồi lên cao để kích hoạt lại.
3. Chỉ thử mất kết nối trong phiên demo riêng. Khi đã bật giám sát, giữ nguồn ESP32 và tạm ngắt MQTT. Lặp lại chuyển động, kiểm tra còi tại chỗ. Khi kết nối lại, đợi đồng bộ rồi xem trạng thái và số lần phát hiện mà mạch chưa gửi được. Giờ trong dòng đồng bộ là giờ máy chủ nhận tổng số. Mạch không lưu từng mốc thời gian ngoại tuyến. Bộ đếm và chế độ giám sát mất khi khởi động lại mạch.
4. Chọn **Tắt giám sát**, đợi xác nhận và thử đi ngang lần nữa. Còi phải im. ESP32 gửi trạng thái khi kết nối lại và mỗi 30 giây. Dashboard tạm khóa điều khiển khi ngoại tuyến hoặc quá 45 giây chưa có trạng thái giám sát mới.

## NC9 · Trợ lý phòng học

Mở **Chatbot**. Nhập câu hỏi về nhiệt độ hoặc trạng thái thiết bị. So sánh thời điểm và số đo với Tổng quan. Bật **Hỏi dữ liệu lịch sử**, chọn đại lượng, ngày đầu và ngày cuối. Hỏi giá trị trung bình rồi đối chiếu với Atlas. Nếu thiếu khóa Gemini, trang trả lại số liệu đã có. Thử ngày trống để kiểm tra thông báo thiếu dữ liệu.

## Kiểm thử phần mềm

Chạy npm test. Dùng uv run --script tests/dashboard-integration.py để thử hai phiên với Chrome (đặt CHROME_BIN nếu cần), Mosquitto và tài khoản tạm. Nếu đã có broker thử trên 127.0.0.1 cổng 11883, đặt TEST_EXTERNAL_BROKER=1. Kiểm thử dùng cổng web 11888 và dữ liệu giả lập.
