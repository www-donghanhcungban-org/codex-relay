# Codex Relay

Cổng HTTP cục bộ cho tác vụ văn bản trên Windows và WSL Ubuntu. Hai môi trường dùng cùng một tiến trình Windows và cùng danh sách hồ sơ. Mỗi phiên giữ một tài khoản đến khi hết hạn mức 5 giờ hoặc tuần.

## Cài đặt

Dùng PowerShell 7, Node.js 22 trở lên, Codex CLI cài qua npm trên Windows và WSL Ubuntu có Windows interop. Đã thử với Codex CLI 0.180.0. Nếu dùng bản cài khác, đặt CODEX_RELAY_BIN thành đường dẫn tuyệt đối đến codex.exe trước khi khởi động dịch vụ.

Hồ sơ mặc định nằm ở ~/.codex trên Windows. Các hồ sơ bổ sung nằm ở ~/.codex-account/profiles/<tên>. Đăng nhập hợp lệ riêng cho từng hồ sơ, chỉ dùng tài khoản được phép và tránh tạo nhiều bản sao cùng danh tính. Không lưu thông tin đăng nhập trong repo.

    node --test
    ./install.ps1
    codex-relay status
    codex-relay quota
    codex-relay report
    codex-relay ask --session du-an-a "Tóm tắt sự khác biệt giữa HTTP và HTTPS"

Đặt ~/.local/bin vào PATH của cả hai môi trường. Có thể chạy trực tiếp node relay.js thay cho codex-relay. Dịch vụ tự chạy khi gọi CLI lần đầu. Chạy node relay.js serve để chạy ở foreground nếu chưa có tiến trình nền. Dịch vụ lắng nghe tại 127.0.0.1 cổng 8317. WSL gọi node.exe qua interop nên không cần mở cổng LAN.

## Tích hợp lệnh codex

Trên máy đã có bộ chọn ~/.codex-account/account.js tương thích, đặt repo tại ~/codex-relay rồi chạy **node connect.cjs** trên Windows. Bản trước khi tích hợp được lưu với đuôi .before-relay. Trình kết nối chỉ dùng được với bộ chọn hiện có trên máy này. Có thể dùng relay độc lập mà không cần bộ chọn.

- Lệnh codex mới trên Windows và WSL đăng ký một phiên với relay, giữ hồ sơ cho tiến trình CLI và trả chỗ khi thoát. Phiên mở từ trước và các lệnh resume, fork hoặc đã đặt CODEX_HOME không được tự chuyển sang relay. Đặt CODEX_RELAY_DISABLED=1 để dùng lại cách chọn cũ.
- Phiên CLI gốc duy trì đăng ký mỗi 5 phút. Sau 30 phút không có tín hiệu, tài khoản được coi là rảnh để phân bổ. Việc này cũng áp dụng cho một phiên API không hoạt động. Dùng codex-relay release du-an-a để trả chỗ ngay và xóa liên kết. Gọi lại mã cũ sau thời gian rảnh vẫn ưu tiên hồ sơ trước đó nếu chưa release.
- Khi CLI gốc hết hạn mức, mở phiên mới để nhận tài khoản khác. Không thay thông tin đăng nhập trong tiến trình đang chạy.

## Phiên và hạn mức

- Dùng cùng giá trị --session trên Windows và WSL để giữ cùng tài khoản. Đổi mã khi bắt đầu việc mới. Có thể dùng CODEX_RELAY_SESSION. Nếu không có mã, trình khởi chạy WSL dùng tiến trình shell, Windows dùng WT_SESSION nếu có. Nếu không có cả hai, mỗi yêu cầu nhận một UUID mới.
- Ưu tiên hồ sơ chưa có phiên. Nếu tất cả đã có phiên, cho phép dùng chung. Trong mỗi nhóm, chọn hồ sơ có min(5 giờ, tuần) cao nhất. Khi bằng nhau, ưu tiên tổng hai tỷ lệ rồi tới hồ sơ đang chọn. Số phần trăm thuộc về từng tài khoản, không cộng thành token.
- Những lần sau giữ hồ sơ cũ dù còn 1%. Chỉ chọn lại trước một yêu cầu mới nếu một trong hai cửa sổ về 0%. Mất kết nối, thiếu hồ sơ hoặc số liệu lỗi sẽ giữ nguyên liên kết. Không gửi lại yêu cầu đã chạy.
- Mỗi lần gọi là một codex exec độc lập trong thư mục tạm, chế độ read-only, không lưu hội thoại để chuyển giữa các tài khoản. Mã phiên chỉ giữ liên kết tài khoản. Không chuyển lịch sử hoặc tự phát lại thao tác.
- Chỉ dùng với nội dung tin cậy. Đây là tiến trình CLI có thể dùng công cụ đọc trên máy. Không đưa cổng ra Internet. Kiểm tra quy định về dữ liệu và quyền sử dụng của từng workspace trước khi gửi nội dung.
- Thư mục ~/.codex-relay trên Windows chứa khóa cục bộ và liên kết phiên theo mã băm. Không ghi nội dung yêu cầu vào nhật ký của relay. Codex và nhà cung cấp có thể có chính sách lưu trữ riêng.

## Giờ reset

Dùng codex-relay report để đọc số phiên và quota đã lưu theo giờ Việt Nam mà không gọi mạng. Dùng codex-relay quota để kiểm tra lại hồ sơ đủ điều kiện. Relay lưu dữ liệu dưới ~/.codex-relay/quota và bỏ qua tài khoản hết hạn mức tới thời điểm resetsAt. Nếu cả hai cửa sổ hết thì chờ mốc muộn hơn. Khi thiếu mốc tin cậy, chờ 60 giây trước khi kiểm tra quota. Sau giờ reset, chỉ sử dụng khi lần kiểm tra kế tiếp xác nhận còn hạn mức. Không có tác vụ thăm dò định kỳ.

Giao thức tham khảo [Codex App Server](https://learn.chatgpt.com/docs/app-server) và [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode).

## HTTP

Gửi Authorization dạng Bearer với khóa trong ~/.codex-relay/relay.key. Không chia sẻ khóa. Chặn yêu cầu có Origin. Các endpoint trả JSON.

| Phương thức | Đường dẫn | Kết quả |
|---|---|---|
| GET | /health | Trạng thái dịch vụ |
| GET | /quota | Tỷ lệ còn lại và thời gian reset Unix theo hồ sơ, ứng viên cho phiên mới |
| POST | /lease | Đặt chỗ bằng session, không gọi model |
| POST | /touch | Gia hạn chỗ của session |
| POST | /release | Trả chỗ của session |
| POST | /ask | Nhận input, session và model tùy chọn. Trả text, session, account, switched |

Ví dụ nội dung POST /ask

    {"input":"Trả lời ngắn gọn 2 + 2 bằng bao nhiêu?","session":"du-an-a"}

Các phiên khác nhau có thể chạy đồng thời. Yêu cầu trùng phiên đang chạy trả 409. Giới hạn 128 KiB và 180 giây. HTTP 429 khi hết hạn mức, retryAt là thời điểm dự kiến nếu có dữ liệu. HTTP 503 khi thiếu dữ liệu. HTTP 502 khi CLI lỗi, 504 khi quá giờ. Dùng CODEX_RELAY_MODEL trên Windows để chỉ định model được tài khoản hỗ trợ, hoặc để mặc định của CLI.

## Tự khởi động khi đăng nhập Windows

Trong PowerShell, chạy từ thư mục repo. Tính năng này chỉ áp dụng cho người dùng hiện tại. WSL dùng chung tiến trình Windows.

    ./startup.ps1 Enable
    ./startup.ps1 Status
    ./startup.ps1 Disable

Enable tạo lối tắt trong thư mục Startup và kiểm tra relay ngay. Chạy lại lệnh này vẫn giữ một lối tắt duy nhất. Status chỉ đọc trạng thái cài đặt. Disable gỡ lối tắt và giữ các phiên đang chạy. Nếu cần chuyển thư mục repo hoặc đổi đường dẫn Node.js, hãy chạy Disable trước. Script từ chối ghi đè hoặc xóa lối tắt khác trùng tên.
