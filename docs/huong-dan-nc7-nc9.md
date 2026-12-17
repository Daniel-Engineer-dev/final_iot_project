# Demo khoảng cách, giám sát và trợ lý phòng học

Dùng [SmartClassroom](../firmware/SmartClassroom/SmartClassroom.ino) cho cả ba chức năng. Cấu hình máy chủ, firmware và tài khoản theo [README](../README.md). Máy chủ chạy `npm run mqtt` trước, rồi `npm start` ở terminal khác. Mỗi người mở `http://<CLASSROOM_HOST>:1888/dang-nhap` trên Wi-Fi chung. Thay cổng nếu đã đổi `PORT`.

Để demo mà không gửi câu hỏi tới Google, khởi động dashboard bằng `GEMINI_API_KEY='' npm start` trên Linux hoặc để trống khóa trong cấu hình của tiến trình Node-RED. Đừng dán khóa, mật khẩu hoặc thông tin tài khoản vào khung chat.

## NC7 · Khoảng cách vật cản

1. Mở **Tổng quan** trên một máy và **Giám sát** trên máy thứ hai. Đặt vật phẳng trước HC-SR04 rồi thay đổi khoảng cách, giữ mỗi vị trí ít nhất 5 giây. Đối chiếu số cm và giờ nhận trên hai trang với dòng `Cam bien` trên Serial Monitor.
2. Đưa vật ra ngoài vùng đo. Firmware thử tối đa ba lần. Khi không nhận được xung hợp lệ trong khoảng 2–400 cm, bản tin `classroom/sensing/telemetry` ghi `distanceCm: null`. Cả hai trang hiện dấu gạch và giờ đọc lỗi. Che và chiếu sáng quang trở để kiểm tra CB3 vẫn cập nhật.
3. Đưa vật trở lại. Số đo mới thay thế lỗi. Sau 15 giây không có mẫu mới hoặc khi ESP32 ngoại tuyến, số hợp lệ cũ có nhãn **Số đo gần nhất lúc**. Thời gian lấy theo máy chủ và hiển thị theo giờ Việt Nam.

## NC8 · Giám sát ngoài giờ

1. Mở **Giám sát** bằng hai vai trò. Tài khoản chỉ xem theo dõi được trạng thái. Tài khoản điều khiển chờ đồng bộ rồi chọn **Bật giám sát**. Kiểm tra phản hồi xác nhận của ESP32. Lệnh và phản hồi phải trùng `commandId`. Sau 8 giây chưa có phản hồi, kiểm tra kết nối trước khi thử lại.
2. Chờ PIR ổn định 60 giây kể từ lúc khởi động mạch. Đi ngang cảm biến. Kiểm tra chuyển động và trạng thái còi trong nhật ký, đồng thời nghe còi tại chỗ. Còi tự tắt sau 1,5 giây nếu chưa có đợt chuyển động mới. **Tắt còi** giữ nguyên chế độ giám sát và trạng thái PIR. Cảm biến cần trở về mức thấp rồi lên cao để kích hoạt lại.
3. Chỉ thử mất kết nối trong phiên demo riêng. Khi đã bật giám sát, giữ nguồn ESP32 và tạm ngắt MQTT. Lặp lại chuyển động, kiểm tra còi tại chỗ. Khi kết nối lại, đợi đồng bộ rồi xem trạng thái và số lần phát hiện mà mạch chưa gửi được. Giờ trong dòng đồng bộ là giờ máy chủ nhận tổng số. Mạch không lưu từng mốc thời gian ngoại tuyến. Bộ đếm và chế độ giám sát mất khi khởi động lại mạch.
4. Chọn **Tắt giám sát**, đợi xác nhận và thử đi ngang lần nữa. Còi phải im. ESP32 gửi trạng thái khi kết nối lại và mỗi 30 giây. Dashboard tạm khóa điều khiển khi ngoại tuyến hoặc quá 45 giây chưa có trạng thái giám sát mới.

## NC9 · Trợ lý phòng học

Mở **Chatbot** sau khi đăng nhập. Cả hai vai trò đều hỏi được. Trợ lý chỉ đọc số liệu MQTT hoặc [lịch sử NC2](../HUONG_DAN_NC1.md). Bản xem thử ánh sáng USB không đi vào chatbot.

| Câu hỏi thử | Đối chiếu |
| --- | --- |
| Khoảng cách vật cản hiện tại? | Số cm và giờ nhận như trên Tổng quan, hoặc thông tin thiếu mẫu, lỗi hay mẫu cũ. |
| Ánh sáng hiện tại? | Phần trăm tương đối và ADC khi có cả hai. Hỏi riêng ADC nếu dùng sketch chỉ gửi ADC. |
| PIR và còi đang thế nào? | Trạng thái giám sát, PIR, còi và giờ cập nhật. |
| Khoảng cách lớn nhất hôm qua lúc mấy giờ? | Tổng số mẫu, thấp nhất, cao nhất, giờ nhận của từng cực trị và trung bình. |
| Ánh sáng trung bình từ 15/12/2026 đến 16/12/2026? | Chọn lại ngày có dữ liệu của nhóm. Mặc định dùng %, thêm chữ ADC để hỏi giá trị thô. |

Lịch sử dùng một số đo mỗi câu và trọn ngày theo UTC+7. Dùng `DD/MM/YYYY` hoặc `YYYY-MM-DD`. Có thể hỏi hôm nay, hôm qua, tuần này, tuần trước, tháng này, tháng trước hoặc từ 1 đến 31 ngày qua. Khi không có mẫu, hệ thống báo thiếu dữ liệu. Khi truy vấn thất bại, kiểm tra cấu hình và quyền truy cập MongoDB. Các lượt truy vấn lịch sử hoặc gọi Gemini cách nhau ít nhất 15 giây mỗi tài khoản.

Khi bật Gemini bằng `GEMINI_API_KEY`, máy chủ chỉ gửi câu hỏi và phần dữ liệu cần cho câu trả lời. Việc này có thể dùng hạn mức tính phí của nhóm. Đối chiếu lời giải thích với **Dữ liệu tham chiếu** dưới câu trả lời. Khi chưa cấu hình hoặc Gemini không phản hồi, hệ thống hiển thị trực tiếp kết quả đã tính. Mẫu cũ, thiếu hoặc lỗi được báo tại chỗ.

## Kiểm thử phần mềm

Sau `npm ci`, chạy từ thư mục dự án trên Linux. Kiểm thử trình duyệt cần Mosquitto, `uv` và Google Chrome hoặc Chromium. Hai cổng loopback 11883 và 11888 phải trống. Kịch bản tự chạy và dừng broker cùng Node-RED, dùng thư mục tạm và hai tài khoản cục bộ, tắt Atlas, email và Gemini. Các bản tin kiểm thử chỉ đi qua broker tạm.

```sh
npm test
g++ -std=c++17 -Wall -Wextra -Werror tests/window-motion.cpp -o /tmp/classroom-window-test
/tmp/classroom-window-test
uv run --script tests/dashboard-integration.py
arduino-cli compile --fqbn esp32:esp32:esp32doit-devkit-v1 firmware/SmartClassroom
```

Biên dịch không nạp mạch. Cần thử trực tiếp để xác nhận khoảng cách vật lý, PIR, còi khi mất mạng, kết nối lại với firmware và truy cập từ máy thứ hai. Kiểm tra riêng câu trả lời của Gemini khi nhóm cho phép gọi dịch vụ.
