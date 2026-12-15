# Cấu hình MongoDB Atlas cho Node-RED

Tài liệu này dùng để kết nối Node-RED với MongoDB Atlas của nhóm và thử đọc, ghi dữ liệu trước khi nối vào chức năng đồ án.

## 1. Thông số kết nối

| Mục trong Node-RED | Giá trị |
| --- | --- |
| Cluster | `Cluster0` |
| Protocol | `mongodb+srv` |
| Hostname | `cluster0.dcx1id2.mongodb.net` |
| Port | Để trống |
| Database cho NC5 | `smart_classroom` |
| AuthSource | `admin` |
| Username cho NC5 | `nodered_app` |
| Password | Lấy trong nhóm Zalo của đồ án |

**Mật khẩu để đăng nhập vào user MongoDB `nodered_app` đã được cung cấp trong nhóm Zalo.** Đây là tài khoản để Node-RED kết nối Atlas. Tài khoản đăng nhập dashboard là `viewer_test` hoặc `operator_test`, với mật khẩu riêng.

Nhập mật khẩu trong cửa sổ cấu hình kết nối trên máy mình. Không ghi mật khẩu hoặc chuỗi kết nối có mật khẩu vào Git, file Markdown hay JSON export. Giữ thư mục `.runtime` trên máy.

## 2. Cho phép máy kết nối Atlas

1. Trong project Atlas, vào **Database & Network Access → IP Access List → Add IP Address**.
2. Thêm IP công cộng của mạng mà **máy chạy Node-RED** đang dùng. Nếu Atlas đang mở trên cùng máy và qua cùng đường mạng, có thể dùng **Add Current IP Address**.
3. Chờ trạng thái **Active**. Nếu đổi Wi-Fi hoặc VPN, kiểm tra lại IP. Nhờ người quản lý Atlas thêm IP nếu bạn không có quyền chỉnh danh sách.

## 3. Cấu hình trong Node-RED Editor

1. Mở Node-RED Editor. Vào **Menu → Manage palette → Install**, tìm `node-red-contrib-mongodb4` và cài nếu Palette chưa có node `mongodb4`.
2. Kéo **mongodb4** vào một flow thử. Nhấp đúp vào node. Ở mục **Connection**, chọn kết nối có sẵn hoặc nhấn **+** để tạo.
3. Chọn **Simple Connection URI**. Điền **Protocol**, **Hostname**, **Database**, **AuthSource**, **Username** và **Password** theo bảng. Giữ xác minh TLS và để trống **Port** khi dùng `mongodb+srv`.
4. Nhấn **Add** khi tạo kết nối, hoặc **Update** khi sửa. Nhấn **Done** để lưu node.
5. Nếu đang cấu hình NC5 trên phiên bản đã có flow đăng nhập, hãy sửa kết nối có sẵn **Atlas - smart_classroom**. Runtime của NC5 gọi cấu hình này qua ID đã lưu trong flow.

## 4. Thử kết nối cho NC5

Nếu flow **Kiểm tra đọc MongoDB** đã có, bạn có thể dùng lại. Nếu tự dựng, nối **Inject → mongodb4 → Debug** và đặt:

- **Inject → msg.payload** có kiểu **JSON**, giá trị `[{}]`.
- **mongodb4 → Mode** là `collection operation`, **Collection** là `users` và **Operation** là `countDocuments`.
- **Debug → Output** là `msg.payload`.

Nhấn **Deploy**, mở **Debug messages** rồi bấm nút bên trái node Inject. Kết quả là số bản ghi tài khoản. Dùng phép đếm để bản băm mật khẩu không xuất hiện trong Debug. Nếu có lỗi, kiểm tra username, mật khẩu, hostname và danh sách IP trước khi nối chức năng đăng nhập.

## 5. Thử ghi và đọc lịch sử

Để chạy luồng NC1 hiện tại với DHT20, xem [hướng dẫn NC1](HUONG_DAN_NC1.md). Các bước dưới đây là một phép thử riêng qua Palette.

Phần lịch sử của Quốc Việt có thể dùng một database phát triển riêng, ví dụ `smart_classroom_telemetry_dev`, với collection `dht22_readings`. Đây là tên đề xuất. Nhờ người quản lý Atlas tạo tài khoản riêng và cấp `readWrite` giới hạn trong database đó. Tạo **Connection** riêng trong Editor với database, username và mật khẩu được cấp.

- **Ghi mẫu:** dùng **Inject → mongodb4 → Debug**, chọn operation `insertOne` và đặt payload JSON thành `[{"deviceId":"dht22-demo","temperature":26.5,"humidity":61}]`. Kết quả thành công có `insertedId`.
- **Đọc lại:** tạo nhánh thứ hai với operation `find`, output `toArray` và payload JSON `[{"deviceId":"dht22-demo"},{"limit":5}]`. Debug sẽ hiển thị các bản ghi khớp bộ lọc.
- **Nối cảm biến:** khi đọc và ghi đã chạy, thay Inject bằng dữ liệu đến từ DHT22 và thêm `recordedAt` lúc Node-RED nhận số đo. Sau đó nối kết quả đọc vào trang lịch sử.

Nếu sửa flow trực tiếp trong Editor, dùng **Menu → Export** để lưu flow. Trong phiên bản dự án tạo lại flow lúc khởi động, hãy cập nhật cả định nghĩa flow trong mã nguồn để giữ thay đổi.

- [Tài khoản MongoDB Atlas](https://www.mongodb.com/docs/atlas/security-add-mongodb-users/)
- [Danh sách IP Atlas](https://www.mongodb.com/docs/atlas/security/ip-access-list/)
- [Node mongodb4](https://flows.nodered.org/node/node-red-contrib-mongodb4)
