# Codex Relay

Cổng HTTP cục bộ cho tác vụ văn bản trên Windows và WSL Ubuntu. Hai môi trường dùng cùng một tiến trình Windows và cùng danh sách hồ sơ. Mỗi phiên giữ một tài khoản đến khi hết hạn mức 5 giờ hoặc tuần.

## Cài đặt

Dùng PowerShell 7, Node.js 22 trở lên, Codex CLI cài qua npm trên Windows và WSL Ubuntu có Windows interop. Đã thử với Codex CLI 0.180.0. Nếu dùng bản cài khác, đặt CODEX_RELAY_BIN thành đường dẫn tuyệt đối đến codex.exe trước khi khởi động dịch vụ.

Hồ sơ mặc định nằm ở ~/.codex trên Windows. Các hồ sơ bổ sung nằm ở ~/.codex-account/profiles/<tên>. Đăng nhập hợp lệ riêng cho từng hồ sơ, chỉ dùng tài khoản được phép và tránh tạo nhiều bản sao cùng danh tính. Không lưu thông tin đăng nhập trong repo.

    node --test
    ./install.ps1
    codex-relay status
    codex-relay quota
    codex-relay ask --session du-an-a "Tóm tắt sự khác biệt giữa HTTP và HTTPS"

Đặt ~/.local/bin vào PATH của cả hai môi trường. Có thể chạy trực tiếp node relay.js thay cho codex-relay. Dịch vụ tự chạy khi gọi CLI lần đầu. Chạy node relay.js serve để chạy ở foreground nếu chưa có tiến trình nền. Dịch vụ lắng nghe tại 127.0.0.1 cổng 8317. WSL gọi node.exe qua interop nên không cần mở cổng LAN.

## Phiên và hạn mức

- Dùng cùng giá trị --session trên Windows và WSL để giữ cùng tài khoản. Đổi mã khi bắt đầu việc mới. Có thể dùng CODEX_RELAY_SESSION. Nếu không có mã, trình khởi chạy WSL dùng tiến trình shell, Windows dùng WT_SESSION nếu có. Nếu không có cả hai, mỗi yêu cầu nhận một UUID mới.
- Lần đầu chọn hồ sơ có giá trị nhỏ nhất giữa hai tỷ lệ còn lại cao nhất. Khi bằng nhau, ưu tiên tổng hai tỷ lệ rồi tới hồ sơ đang chọn. Số phần trăm thuộc về từng tài khoản, không cộng thành token.
- Những lần sau giữ hồ sơ cũ dù còn 1%. Chỉ chọn lại trước một yêu cầu mới nếu một trong hai cửa sổ về 0%. Mất kết nối, thiếu hồ sơ hoặc số liệu lỗi sẽ giữ nguyên liên kết. Không gửi lại yêu cầu đã chạy.
- Mỗi lần gọi là một codex exec độc lập trong thư mục tạm, chế độ read-only, không lưu hội thoại để chuyển giữa các tài khoản. Mã phiên chỉ giữ liên kết tài khoản. Lệnh codex gốc và phiên tương tác đang chạy không bị thay đổi.
- Chỉ dùng với nội dung tin cậy. Đây là tiến trình CLI có thể dùng công cụ đọc trên máy. Không đưa cổng ra Internet. Kiểm tra quy định về dữ liệu và quyền sử dụng của từng workspace trước khi gửi nội dung.
- Thư mục ~/.codex-relay trên Windows chứa khóa cục bộ và liên kết phiên theo mã băm. Không ghi nội dung yêu cầu vào nhật ký của relay. Codex và nhà cung cấp có thể có chính sách lưu trữ riêng.

## HTTP

Gửi Authorization dạng Bearer với khóa trong ~/.codex-relay/relay.key. Không chia sẻ khóa. Chặn yêu cầu có Origin. Các endpoint trả JSON.

| Phương thức | Đường dẫn | Kết quả |
|---|---|---|
| GET | /health | Trạng thái dịch vụ |
| GET | /quota | Tỷ lệ còn lại và thời gian reset Unix theo hồ sơ, ứng viên cho phiên mới |
| POST | /ask | Nhận input, session và model tùy chọn. Trả text, session, account, switched |

Ví dụ nội dung POST /ask

    {"input":"Trả lời ngắn gọn 2 + 2 bằng bao nhiêu?","session":"du-an-a"}

Mỗi lần chạy một tác vụ. Giới hạn 128 KiB và 180 giây. HTTP 429 khi hết hạn mức, retryAt là thời điểm dự kiến nếu có dữ liệu. HTTP 503 khi bận hoặc thiếu dữ liệu. HTTP 502 khi CLI lỗi, 504 khi quá giờ. Dùng CODEX_RELAY_MODEL trên Windows để chỉ định model được tài khoản hỗ trợ, hoặc để mặc định của CLI.
