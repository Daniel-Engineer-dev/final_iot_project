# Phòng học thông minh · Dashboard Nhóm 07

Bản xem trước dùng Node-RED và FlowFuse. Ánh sáng lấy từ ESP32 qua USB. Các cảm biến khác, phản hồi điều khiển, email, ntfy và chatbot được mô phỏng trên máy. Vai trò mẫu dùng chung trong một tiến trình xem trước. NC5 thật sẽ cần đăng nhập, phiên và kiểm tra quyền phía máy chủ.

## Chạy trên máy

Cần Node.js 22 trở lên. Mở terminal trong thư mục này rồi chạy `npm ci` và `npm start`.

- Dashboard: http://127.0.0.1:1888/dashboard/
- Node-RED Editor: http://127.0.0.1:1888/editor/
- Nếu cổng 1888 bận, đặt biến môi trường `PORT` trước khi chạy.
- Mỗi lần khởi động, mã nguồn tạo lại `.runtime/flows.json` và đặt lại trạng thái giả lập. Nếu sửa trong Editor, export luồng thành JSON riêng trước khi dừng. Mã chuẩn nằm trong `dashboard/`. Không commit `.runtime`, `node_modules` hay thông tin đăng nhập.

## Đo ánh sáng qua USB

1. Nối LM393 với 3V3, GND và AO vào GPIO34. Nạp [sketch ESP32](firmware/esp32-light/esp32-light.ino) nếu board chưa chạy chương trình này. Mỗi dòng Serial là trung bình 16 mẫu ADC, hai dòng mỗi giây ở 115200 baud.
2. Chạy `npm start` rồi mở terminal thứ hai chạy `npm run light`. Cần `uv` để chạy Python và cài pyserial, PyUSB. Nếu đổi `PORT`, đặt cùng giá trị cho cả hai lệnh. Đóng Serial Monitor trước khi chạy và dừng bằng Ctrl+C trước khi nạp lại.
3. Chương trình tự tìm một CP2102. Dùng `LIGHT_PORT=/dev/ttyUSB0 npm run light` để chọn cổng cụ thể. Trên Linux khi thiếu driver cp210x, có thể đọc trực tiếp qua libusb nếu tài khoản có quyền truy cập USB và chỉ có một CP2102.
4. Xem ADC và thời điểm đo ở [Giám sát](http://127.0.0.1:1888/dashboard/giam-sat) và [Tổng quan](http://127.0.0.1:1888/dashboard/tong-quan). Giá trị % là độ sáng tương đối, không phải lux. Mặc định ADC 0 là sáng nhất và 4095 là tối nhất. Để hiệu chỉnh, đo hai mốc thực tế rồi đặt `LIGHT_BRIGHT_ADC` và `LIGHT_DARK_ADC` khi chạy `npm start`. Dùng hai số nguyên khác nhau trong khoảng 0–4095. Giá trị ngoài hai mốc được giới hạn ở 0% và 100%.
5. Node-RED nhận `POST /sensing/light` trên localhost, với header `X-Light-Source: usb` và nội dung `text/plain` gồm một số ADC. Cứ 5 giây dashboard kiểm tra tuổi mẫu và ẩn dữ liệu cũ hơn 3 giây. Khi cắm lại, trình đọc thử kết nối lại mỗi 2 giây. Nút giả lập mất kết nối chỉ tác động lên phần mô phỏng.

## Phát triển song song

| Thành viên | File trong dashboard/widgets | Phụ trách |
| --- | --- | --- |
| Trí Đức | control.vue, account.vue | LED RGB, servo, phân quyền và ntfy |
| Quốc Việt | history.vue | DHT22, lịch sử và cảnh báo email |
| Xuân Trí | security.vue, chat.vue | Ánh sáng, khoảng cách, PIR/còi và chatbot |
| Dùng chung | overview.vue, style.css | Tổng quan và giao diện chung |

Editor có một tab flow cho mỗi thành viên và một tab dùng chung. Mỗi thành viên làm trên nhánh riêng và thử trên máy mình. Khi sửa trực tiếp trong Editor, export các node hoặc tab đã sửa để review. Khi ghép, đưa thay đổi đã duyệt về nguồn chuẩn để khởi động lại được từ Git. Cấu hình các trang nằm trong `dashboard/flows.cjs`. Nguồn dữ liệu giả nằm trong `dashboard/simulator.js`.

## Kết nối thiết bị sau khi duyệt

- Nhiệt độ và độ ẩm dùng `classroom/env/telemetry`. Khi chuyển sang MQTT, ánh sáng và khoảng cách dự kiến dùng `classroom/sensing/telemetry`.
- LED và servo dùng `classroom/control/cmd` và `classroom/control/state`. Ghép lệnh và phản hồi bằng `commandId`.
- Giám sát dùng `classroom/security/cmd` và `classroom/security/event`. Trạng thái kết nối dùng `classroom/device/availability`.

Để thử ntfy, lưu kênh mẫu rồi mở cửa sổ. Để thử email, lưu cấu hình và bấm Thử gửi email. Cả hai kết quả được ghi vào nhật ký giả lập. Để thử hết thời gian chờ, bật Thử mất phản hồi rồi gửi một lệnh LED hoặc cửa sổ.
