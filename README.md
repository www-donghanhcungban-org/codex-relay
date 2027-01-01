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
- Các phiên tương tác mới tự theo dõi lỗi hết hạn mức. Đặt CODEX_RELAY_AUTO=0 trước khi chạy codex để tắt tính năng này.

## Tự tiếp tục khi hết hạn mức

Trên Windows và WSL Ubuntu có Windows Terminal (wt.exe), trình khởi chạy theo dõi nhật ký JSONL của phiên CLI trong thư mục làm việc. Khi lượt gần nhất kết thúc với usage_limit_exceeded, relay giữ chỗ trên hồ sơ còn hạn mức và mở tab mới đúng thư mục. Phiên mới tự nhận yêu cầu đọc bản bàn giao, kiểm tra trạng thái dự án rồi tiếp tục việc còn dở. Cửa sổ cũ vẫn mở. Tránh tiếp tục cùng việc ở cả hai tab.

- Chỉ dùng với các tài khoản được phép chia sẻ nội dung dự án. Bản bàn giao lưu ở ~/.codex-relay/handoffs của môi trường chạy CLI, chứa tin nhắn văn bản của người dùng và trợ lý, có thể chứa dữ liệu nhạy cảm. Các tệp này được giữ lại cho những lần chuyển tiếp sau. Khi công việc đã xong, có thể tự xóa bản bàn giao.
- Phiên mới có ID riêng, dùng cấu hình của hồ sơ đích. Không sao chép thông tin đăng nhập, nhật ký công cụ hoặc tiến trình đang chạy. Lần đầu dùng một thư mục trên hồ sơ đích, Codex có thể yêu cầu xác nhận tin cậy.
- Kiểm tra khoảng 4 giây một lần. Nếu chưa cấp được hồ sơ, thử lại sau khoảng 30 giây khi phiên cũ còn mở. Hủy chuyển nếu đã có lượt khác trước lúc cấp xong. Một lỗi chỉ tạo một tệp bàn giao. Nếu không xác định được duy nhất một nhật ký mới cùng thư mục, relay không đoán phiên.
- Chỉ áp dụng cho CLI tương tác chạy qua bộ chọn, không áp dụng cho codex exec, resume, fork, CLI chỉ định CODEX_HOME hay API /ask. Không tự gửi lại nguyên lệnh đã chạy. Dịch vụ HTTP không cần khởi động lại khi cập nhật trình khởi chạy.

## Phiên và hạn mức

- Dùng cùng giá trị --session trên Windows và WSL để giữ cùng tài khoản. Đổi mã khi bắt đầu việc mới. Có thể dùng CODEX_RELAY_SESSION. Nếu không có mã, trình khởi chạy WSL dùng tiến trình shell, Windows dùng WT_SESSION nếu có. Nếu không có cả hai, mỗi yêu cầu nhận một UUID mới.
- Ưu tiên hồ sơ chưa có phiên. Nếu tất cả đã có phiên, cho phép dùng chung. Trong mỗi nhóm, chọn hồ sơ có min(5 giờ, tuần) cao nhất. Khi bằng nhau, ưu tiên tổng hai tỷ lệ rồi tới hồ sơ đang chọn. Số phần trăm thuộc về từng tài khoản, không cộng thành token.
- Những lần sau giữ hồ sơ cũ dù còn 1%. Chỉ chọn lại trước một yêu cầu mới nếu một trong hai cửa sổ về 0%. Mất kết nối, thiếu hồ sơ hoặc số liệu lỗi sẽ giữ nguyên liên kết. Không gửi lại yêu cầu đã chạy.
- Mỗi lần gọi là một codex exec độc lập trong thư mục tạm, chế độ read-only, không lưu hội thoại để chuyển giữa các tài khoản. Mã phiên chỉ giữ liên kết tài khoản. Không chuyển lịch sử hoặc tự phát lại thao tác.
- Chỉ dùng với nội dung tin cậy. Đây là tiến trình CLI có thể dùng công cụ đọc trên máy. Không đưa cổng ra Internet. Kiểm tra quy định về dữ liệu và quyền sử dụng của từng workspace trước khi gửi nội dung.
- Thư mục ~/.codex-relay trên Windows chứa khóa cục bộ và liên kết phiên theo mã băm. Không ghi nội dung yêu cầu vào nhật ký của relay. Codex và nhà cung cấp có thể có chính sách lưu trữ riêng.

## Giờ reset

Dùng `codex-relay report` để xem dữ liệu đã lưu. Khi chọn tài khoản hoặc chạy `codex-relay quota`, Relay kiểm tra trực tiếp cả hạn mức 5 giờ và tuần. Các hồ sơ có cùng tài khoản và người dùng được tính chung khi phân phiên và chuyển việc.

Chạy lại `node connect.cjs` trên Windows để cập nhật bộ chọn dùng chung với WSL. TK5 dùng chung đăng nhập với Windows khi tạo liên kết mới. Nếu WSL đã có tệp đăng nhập riêng, hãy sao lưu và kiểm tra liên kết trước khi sử dụng. Trình kết nối giữ nguyên các tệp đăng nhập hiện có.

Giao thức tham khảo [Codex App Server](https://learn.chatgpt.com/docs/app-server) và [Codex non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode).

## Kích hoạt khung 5 giờ cách nhau ít nhất 15 phút

    codex-relay stagger on
    codex-relay stagger status
    codex-relay stagger off

Lịch chạy trong dịch vụ Windows, WSL dùng chung. Lệnh on bật lịch cho tất cả hồ sơ hiện có và lưu lựa chọn qua các lần khởi động. Lệnh off ngừng lên lịch mới. Lệnh status đọc lịch dự kiến theo dữ liệu đã lưu, giờ Việt Nam. Khi cập nhật từ phiên bản cũ cần khởi động lại dịch vụ một lần.

Khi đến lượt, relay kiểm tra lại quota và chỉ gửi một yêu cầu trả lời OK bằng codex exec tạm thời nếu khung 5 giờ còn 100%, tuần còn hạn mức và hồ sơ không bị chặn. Lượt này tiêu hao hạn mức, không dùng nội dung dự án. Relay tự chạy tiếp các chu kỳ khi dịch vụ hoạt động, kể cả lúc không mở tab Codex. Máy ngủ hoặc mất mạng có thể làm lịch trễ. Giờ reset thực tế do máy chủ ghi nhận.

Các lần tự kích hoạt cách nhau ít nhất 900 giây. Lượt dùng thủ công không phải chờ. Nếu khung đã được dùng, relay chờ đến mốc reset tiếp theo. Nếu lệnh kích hoạt gặp lỗi chưa rõ đã tính lượt hay chưa, relay ghi failed và tránh gửi lại trong 5 giờ. Tệp ~/.codex-relay/stagger.json lưu thời gian và kết quả từng hồ sơ. Trạng thái sent cho biết lệnh hoàn tất, dùng codex-relay quota để xem hạn mức thực tế.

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
