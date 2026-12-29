# Đặc tả nghiệp vụ — YoutubeCreator / YT Inspector

## 1. Mục tiêu sản phẩm

Hỗ trợ người làm nội dung chuyển một video YouTube thành bộ tài liệu và tài sản hình ảnh phục vụ biên tập: metadata, phụ đề, kịch bản viết lại, danh sách đối tượng, phân cảnh, đoạn voice và ảnh minh họa nhất quán.

Tài liệu mô tả hành vi hiện có; quy tắc yêu cầu AI thực hiện được phân biệt với điều kiện chương trình kiểm tra cứng. Cách cài đặt ở [README.md](README.md), thiết kế API/dữ liệu ở [TECHSPEC.md](TECHSPEC.md).

## 2. Người sử dụng và thuật ngữ

Ứng dụng hiện có một không gian làm việc local dùng chung, chưa chia tài khoản hoặc vai trò bằng quyền truy cập. Các vai trò dưới đây mô tả công việc:

| Vai trò sử dụng | Công việc |
|---|---|
| Người làm nội dung / biên kịch | Extract video, kiểm tra phụ đề, viết lại, lưu mapping và phân tích kịch bản |
| Người tạo hình / biên tập hình ảnh | Thiết kế nhân vật, bối cảnh, vật phẩm và cảnh trong Studio; chọn ảnh chính |
| Người vận hành | Chạy dịch vụ, cấu hình key/model, đăng nhập ChatGPT, chỉnh prompt và sao lưu |

| Thuật ngữ | Ý nghĩa |
|---|---|
| Project | Hồ sơ làm việc gắn với một `video_id`; cùng ID cập nhật cùng project |
| Extract | Lấy metadata và transcript, không tải file video |
| Transcript | Phụ đề gồm text, thời điểm bắt đầu và thời lượng |
| Rewrite | Bản kịch bản đổi cách diễn đạt theo chế độ/giọng điệu/ngôn ngữ |
| Mapping | Bảng tên nhân vật/địa điểm cũ → mới trong chế độ Phim |
| Entity | Nhân vật, địa điểm hoặc vật phẩm; narrator là thông tin người kể riêng |
| Voice chunk | Đoạn văn ngắn để chuẩn bị tạo giọng đọc ở bước ngoài ứng dụng |
| Scene / phân cảnh | Nhóm voice có tóm tắt, tương tác, bố cục và mô tả một khung hình |
| Cast | Các đối tượng xuất hiện/được nhắc trong cảnh, kèm mô tả đối chiếu |
| Board | Các card/node và dây nối dữ liệu trong Studio |
| Ref | Ảnh tham chiếu cho phong cách hoặc thành phần của ảnh mới |
| Ảnh chính | Ảnh được người dùng lưu/gán vào entity hoặc phân cảnh |

## 3. Phạm vi chức năng

| Phân hệ | Kết quả người dùng nhận được |
|---|---|
| Projects | Danh sách công việc đã lưu và khả năng tiếp tục làm việc |
| Workspace / Extract | Metadata, video nhúng, transcript, full text, SRT và thống kê |
| Viết lại AI | Kịch bản viết lại, các chunk và mapping nếu dùng Phim |
| Phân tích | Nhân vật/địa điểm/vật phẩm, voice, phân cảnh, prompt ảnh |
| Studio | Board thiết kế và ảnh minh họa từng đối tượng/cảnh |
| Media Library | Kho ảnh tạo ra/upload và công cụ tái sử dụng |
| Cấu hình / Prompt | Thiết lập dùng chung và template áp dụng cho lần xử lý tiếp theo |

Chưa có chức năng phát sinh audio từ voice chunk, dựng timeline/render video hay đăng YouTube. Video trong Workspace là embed của YouTube.

## 4. Quy trình nghiệp vụ tổng thể

```mermaid
flowchart TD
    A[Cấu hình key/model hoặc đăng nhập ChatGPT] --> B[Dán link / RUN EXTRACT]
    B --> C[Kiểm tra metadata và transcript]
    C --> D[Viết lại AI nếu cần]
    D --> E[Xem và lưu mapping nếu có]
    C --> F[Phân tích bản gốc]
    E --> G[Phân tích bản viết lại]
    F --> H[Kiểm tra entities / voice / scenes]
    G --> H
    H --> I[Studio: tạo hình đối tượng và cảnh]
    I --> J[Lưu ảnh chính / dùng lại Library]
    H --> K[Xuất JSON / Markdown / voice TXT]
    J --> L[Mở lại project để tiếp tục]
```

Các bước viết lại, lưu mapping và tạo ảnh là tùy chọn. Người dùng có thể phân tích bản gốc trực tiếp hoặc chỉ extract và xuất phụ đề.

## 5. Chức năng chi tiết

### NV-01 — Thiết lập hệ thống

**Điều kiện:** backend đã chạy; có Internet khi kiểm tra key/đăng nhập.

1. Mở **Cấu hình**, nhập Gemini key và kiểm tra.
2. Chọn model text, model ảnh, engine Studio và ngôn ngữ phụ đề mặc định.
3. Bấm **LƯU CẤU HÌNH**. Các project dùng chung cấu hình này.
4. Khi dùng ChatGPT web, mở đăng nhập trong Chrome và đăng nhập thủ công.

**Kết quả:** cấu hình lưu SQLite, được đọc lại sau khi mở ứng dụng; engine mặc định áp dụng cho card Gen mới. Kiểm tra key thành công chỉ xác nhận truy cập danh sách model, không xác nhận quota tạo ảnh.

**Ngoại lệ:** thiếu key, key lỗi, sidecar chưa chạy, không tìm thấy Chrome hoặc phiên đăng nhập hết hạn. Trạng thái “đã login” sơ bộ có thể chỉ phản ánh profile đã tồn tại; job thực tế vẫn có thể yêu cầu đăng nhập lại.

### NV-02 — Tạo project và lấy nội dung nguồn

**Đầu vào:** URL `watch`, `youtu.be`, `shorts`, `live`, `embed` hoặc ID YouTube 11 ký tự; ngôn ngữ phụ đề tùy chọn.

1. Dán URL/ID trên thanh đầu trang, chọn ngôn ngữ và bấm **RUN EXTRACT**.
2. Ứng dụng lấy metadata, sau đó transcript.
3. Hiển thị Workspace và tự gửi lưu kết quả theo video ID.

**Đầu ra:** thông tin video, transcript có timestamp, full text, SRT, số đoạn/từ/ký tự và WPM ước tính theo thời lượng video.

**Ngoại lệ:**

- URL thiếu/không nhận diện được: báo lỗi, không xử lý tiếp.
- Metadata không lấy được: thao tác thất bại.
- Metadata thành công nhưng transcript lỗi: vẫn hiển thị metadata và cảnh báo; văn bản/phụ đề rỗng.
- Ngôn ngữ ưu tiên không có: thử các lựa chọn dự phòng, không cam kết dịch phụ đề sang ngôn ngữ đã chọn.

**Quy tắc:** cùng video ID không sinh nhiều phiên bản project. Chạy lại extract cập nhật phần nguồn; kết quả viết lại/phân tích/board đã có được giữ và không tự tính lại theo nguồn mới.

### NV-03 — Kiểm tra và xuất transcript

- Xem metadata, tags, description, chapters và video nhúng.
- Lọc transcript bằng nội dung, bật/tắt gộp đoạn và sử dụng timestamp để nhảy video.
- Sao chép text có timestamp hoặc full text.
- Tải TXT, SRT hoặc JSON chứa dữ liệu nguồn.

**Quy tắc:** SRT dựa trên timestamp phụ đề nguồn. Xuất file là tải về trình duyệt, không phải chức năng sao lưu toàn bộ project/ảnh/cấu hình.

### NV-04 — Viết lại kịch bản

**Điều kiện:** có nội dung nguồn và Gemini key được lưu trong Cấu hình khi dùng giao diện.

1. Mở tab **VIẾT LẠI AI**.
2. Chọn `standard` hoặc `movie`, tone và ngôn ngữ đầu ra.
3. Chạy viết lại; ứng dụng xử lý lần lượt từng chunk để hỗ trợ nội dung dài.
4. Kiểm tra bản viết lại, mapping và log thời gian; kết quả được tự gửi lưu project.

**Giọng điệu:** giữ nguyên, kể chuyện, hài hước, kịch tính, kinh dị, trang trọng. **Ngôn ngữ:** Việt, Anh hoặc giữ ngôn ngữ gốc.

**Yêu cầu đối với AI:** giữ sự kiện/nội dung/thứ tự, chỉ đổi cách diễn đạt, độ dài khoảng ±20%, không thêm bình luận. Đây là yêu cầu prompt, chưa có bước xác minh nội dung tương đương hoặc tỷ lệ độ dài bằng chương trình.

**Chế độ Phim:** lập bảng đổi tên trước khi viết các chunk. Bảng lấy từ mẫu đầu kịch bản, có thể thiếu nhân vật xuất hiện muộn; lỗi trích bảng có thể cho bảng rỗng. Người dùng cần xem lại tên thay thế và độ nhất quán.

### NV-05 — Lưu bảng đổi tên

**Điều kiện:** có video ID và bảng tên cần lưu.

- Bấm lưu bảng để ghi mapping nhân vật/địa điểm theo project.
- Khi lưu lại, các mục mới được merge vào bảng cũ; tên cũ trùng nhau lấy giá trị mới.
- Gửi thiếu một tên không có nghĩa xóa tên đã lưu.
- Khi phân tích có kèm mapping/video ID, backend thử tự lưu bảng và trả cờ kết quả.

**Giới hạn:** mapping gửi vào analyze chủ yếu phục vụ lưu kèm; pipeline phân tích đọc text đã chọn, không có bước thay tên bằng mapping trước khi phân tích. Việc lưu mapping không chạy lại rewrite đã có.

### NV-06 — Phân tích kịch bản

**Điều kiện:** chọn được bản gốc hoặc bản viết lại có nội dung, có Gemini key.

1. Chọn nguồn kịch bản và lựa chọn mapping.
2. Chạy phân tích: tách voice → trích entities → hoàn thiện ngoại hình → gộp phân cảnh → đối chiếu cast.
3. Xem các tab nhân vật, địa điểm, vật phẩm, cảnh và voice; kết quả tự gửi lưu project, có nút lưu thủ công.
4. Sao chép prompt/voice hoặc xuất các định dạng báo cáo.

**Đầu ra theo nhóm:**

- **Nhân vật:** tên, giới tính, độ tuổi, ngoại hình; narrator có thông tin người kể nếu nhận diện ngôi thứ nhất.
- **Địa điểm/vật phẩm:** tên và mô tả.
- **Voice:** đoạn text đánh số, số ký tự và thời lượng ước tính.
- **Phân cảnh:** thoại, voice IDs, tóm tắt, tương tác, đối tượng/cast, bố cục, mô tả ảnh tiếng Việt và prompt tiếng Anh.

**Quy tắc ngoại hình:** ưu tiên chi tiết gốc; phần còn thiếu có thể được AI thiết kế thêm để phục vụ hình ảnh, không phải dữ kiện xác thực từ video. Nội dung thiết kế được đánh dấu trong dữ liệu. Mô tả nhân vật tập trung đặc điểm nhìn thấy, không dùng tính cách/tiểu sử thay ngoại hình.

**Quy tắc voice:** dưới 100 ký tự (hard maximum 99), giữ thứ tự văn bản khi tách; thời lượng dựa trên 13 ký tự/giây, không phải thời lượng giọng đọc đã tạo.

**Quy tắc phân cảnh:** prompt yêu cầu nhóm voice liên tiếp, không bỏ/không lặp và hướng tới một khung hình khoảng 10–20 giây. Server ghép thoại từ voice IDs, nhưng chưa kiểm tra toàn bộ độ bao phủ, tính liên tiếp và thời lượng; người dùng cần rà soát.

### NV-07 — Thiết kế ảnh trong Studio

**Điều kiện:** mở project để lưu board; tạo ảnh Gemini cần key, tạo ảnh ChatGPT cần sidecar và phiên đăng nhập có quyền tạo ảnh.

1. Mở **Studio** từ project.
2. Kéo đối tượng từ danh sách hoặc thêm card mô tả, ghi chú và ảnh mẫu.
3. Nối mô tả tới card Gen đúng loại: nhân vật, bối cảnh hoặc vật phẩm.
4. Chọn engine, style, tỷ lệ và yêu cầu thêm. Nếu giữ phong cách ảnh mẫu, phải nối ref.
5. Bấm **GEN ẢNH** và kiểm tra kết quả.
6. Bấm lưu vào nhân vật/bối cảnh/vật phẩm để gán ảnh chính, hoặc dùng ảnh làm ref cho bước sau.

**Quy tắc ảnh:**

- Nhân vật/vật phẩm hướng tới nền trắng dễ tách; bối cảnh hướng tới cảnh không có người; không có bước tách nền tự động.
- Ref style định nghĩa nét vẽ/render, không mặc định sao chép chủ thể của ảnh mẫu.
- API nhận tối đa 5 ảnh tham chiếu sau loại trùng; ref được dùng theo thứ tự nối.
- Ảnh tạo xong trên card và ảnh chính của entity là hai trạng thái riêng. Chỉ lưu board không đồng nghĩa đã gán ảnh chính.
- Gán ảnh phải đúng project đích; entity có ID đã bị xóa không được tự gán vào entity khác cùng tên.
- Card mô tả custom chưa có entity có thể tạo entity mới khi lưu ảnh nếu tên hợp lệ và không mơ hồ.

### NV-08 — Dựng ảnh phân cảnh

1. Chọn cảnh đã phân tích và dựng gói card từ cảnh, hoặc tạo card Gen phân cảnh rồi chọn cảnh.
2. Rà soát các thành viên, voice, context và layout; nối card vào cổng mang tên thành viên tương ứng.
3. Thêm ảnh nhân vật/bối cảnh/vật phẩm vào ref để giữ nét nhận diện; có thể nối yêu cầu custom.
4. Tạo ảnh và lưu vào phân cảnh đã chọn.

**Ưu tiên nội dung:** dữ liệu nối dây thay thế phần tương ứng của snapshot cảnh; custom direction có ưu tiên trong prompt về chủ thể/bố cục. Thoại dùng làm ngữ cảnh/cảm xúc, prompt yêu cầu không vẽ chữ thoại lên ảnh.

**Ngoại lệ:** không có nội dung cảnh/custom, thiếu ref khi chọn reference, cảnh nguồn không còn tồn tại hoặc đang mở project khác. Gen cảnh custom có thể thực hiện khi đủ mô tả, nhưng lưu ảnh vào một cảnh của project cần cảnh đó đang tồn tại trong phân tích.

### NV-09 — Tạo ảnh bằng ChatGPT web

1. Chọn engine **ChatGPT web** trong card Gen.
2. Gửi job; Chrome được mở hoặc tái kết nối, upload ref và gửi prompt.
3. Giao diện cập nhật bước xử lý sau mỗi lần polling.
4. Thành công: ảnh hiện ở card và được ghi file trong media; lỗi: hiển thị thông báo để xử lý đăng nhập, quota hoặc browser.

**Quy tắc:** chỉ một job chờ/chạy trên sidecar tại một thời điểm; job mới khi bận trả lỗi chứ không xếp hàng chờ. Không đóng Chrome khi job đang chạy. Job mất khi sidecar khởi động lại; ảnh đã ghi không mất theo job.

### NV-10 — Quản lý Media Library

- Xem ảnh mới nhất trước, dung lượng và nhóm project theo tên file.
- Tìm theo tên/project, lọc theo project, preview và tải về.
- Copy ảnh; nếu browser không hỗ trợ có thể fallback sang URL.
- Upload ảnh ngoài; giao diện xử lý tối đa 10 file mỗi lượt. Ảnh upload từ trang Library mặc định vào nhóm `upload`.
- Chọn ảnh cũ từ picker để gán cho đối tượng, hoặc dùng trong thiết kế.
- Xóa ảnh sau xác nhận sẽ xóa file trong kho; không xóa mọi bản sao ảnh/data URL đã lưu trong project hoặc board.

### NV-11 — Quản lý project và tiếp tục công việc

- Projects hiển thị tiêu đề, thumbnail, kênh, thời lượng, số đoạn/từ, dấu đã rewrite và số cảnh/voice.
- Mở project khôi phục dữ liệu extract, rewrite, analyze; Studio tải board của project khi mở.
- **Chạy lại extract:** thay phần dữ liệu nguồn, giữ các phần xử lý khác.
- **Xóa phân tích:** xóa entities/scenes/voice và ảnh nằm trong JSON phân tích; giữ extract, rewrite, Studio, mapping và file ảnh media.
- **Xóa project:** xóa hồ sơ project; không tự xóa mapping và ảnh trên ổ đĩa.
- Không có chức năng undo/khôi phục bản cũ trong ứng dụng. Dữ liệu khôi phục dựa trên bản sao lưu ngoài ứng dụng.

### NV-12 — Chỉnh sửa prompt

1. Vào **Cấu hình → PROMPTS**, tìm prompt theo tên/nhóm.
2. Sửa template, giữ cú pháp `$ten_bien` phù hợp và bấm lưu từng prompt.
3. Chạy lại tác vụ để dùng template mới; bấm reset để quay về mặc định trong code.

**Quy tắc:** chỉ sửa key đã có registry; template không được rỗng. Đổi cấu trúc JSON yêu cầu trong prompt có thể làm phân tích không xử lý được, vì backend vẫn đọc các trường theo contract hiện tại. Lưu template không tự sửa các kết quả cũ.

## 6. Quy tắc dữ liệu và trạng thái

### 6.1 Trạng thái công việc

Project không có một trường workflow status chính thức. Giao diện suy ra tiến độ từ dữ liệu đang có:

| Mốc | Dấu hiệu dữ liệu |
|---|---|
| Đã extract | Có phần `fetch`, có thể vẫn thiếu transcript |
| Đã viết lại | Có phần `rewrite` |
| Đã phân tích | Có phần `analyze`; số cảnh/voice phụ thuộc kết quả |
| Đã thiết kế board | Có phần `studio` |
| Đã gán ảnh | Entity/scene có `image` và metadata tương ứng |

Nhãn `RUNNING`, `DONE`, lỗi và runtime log phản ánh thao tác trên UI, không phải job history bền vững trong database. Riêng ChatGPT có trạng thái job `queued`, `running`, `done`, `error` trong RAM sidecar.

### 6.2 Lưu và liên kết

- Mỗi video ID là một project; các phần fetch/rewrite/analyze/studio lưu độc lập.
- Lưu một phần thay toàn bộ phần đó; không trộn sâu từng entity/node. Trường không gửi hoặc `null` được giữ nguyên.
- Frontend tự gửi lưu sau các lần chạy extract/rewrite/analyze thành công. Lỗi mạng hoặc lỗi lưu vẫn có thể khiến kết quả trên màn hình chưa bền vững; có nút lưu bổ sung cho phân tích/board.
- Board lưu tự động sau khoảng 1,2 giây không có thay đổi mới; node/edge được lưu, vị trí pan/zoom hiện không được lưu.
- Phân tích lại cố giữ ảnh entity trùng tên duy nhất và ảnh cảnh theo voice gần nhau; cần kiểm tra ảnh còn đúng sau khi nội dung thay đổi.
- Tên file media chỉ giúp nhóm project, không tạo quan hệ cascade trong database.

## 7. Đầu ra và bàn giao

| Đầu ra | Dùng cho |
|---|---|
| Transcript TXT | Đọc, biên tập văn bản |
| SRT | Phụ đề theo timestamp nguồn |
| JSON dữ liệu nguồn | Tích hợp metadata/transcript |
| Bản viết lại / mapping | Biên tập kịch bản và thống nhất tên |
| Analyze JSON | Xử lý tiếp entities/scenes/voice và metadata |
| Full report Markdown | Báo cáo nhân vật, cảnh và voice |
| Scenes Markdown | Bàn giao phân cảnh và prompt vẽ |
| Voice TXT | Đầu vào chuẩn bị cho công cụ giọng đọc bên ngoài |
| Ảnh minh họa | Tài sản hình ảnh cho bước biên tập ngoài ứng dụng |

Xuất báo cáo hoặc tải ảnh không thay thế sao lưu đầy đủ. Sao lưu project, cấu hình, template tùy chỉnh, ảnh và profile cần thực hiện theo hướng dẫn trong README.

## 8. Xử lý ngoại lệ nghiệp vụ

| Tình huống | Hành vi hiện tại / thao tác người dùng |
|---|---|
| Video không có CC hoặc IP bị chặn | Giữ metadata, báo transcript lỗi; chọn video/phụ đề khác hoặc kiểm tra kết nối |
| Thiếu văn bản nguồn | Không chạy rewrite/analyze; extract hoặc chọn đúng nguồn trước |
| Thiếu key trong Cấu hình | UI chặn viết lại/phân tích; nhập và lưu key |
| AI trả JSON sai | Backend thử parse/sửa định dạng và retry giới hạn; không được thì báo lỗi |
| Key/quota/model không dùng được | Đọc lỗi, kiểm tra cấu hình/quyền/quota; không coi kiểm tra key là bảo đảm mọi tính năng hoạt động |
| ChatGPT bận/chưa login/timeout | Chờ job xong, đăng nhập lại hoặc kiểm tra cửa sổ Chrome và sidecar |
| Đã đổi project khi tác vụ ảnh trả về | Luồng có kiểm tra project/đối tượng đích để tránh gán nhầm; mở đúng project khi lưu |
| Không copy được | Tải file hoặc copy thủ công |
| Xóa ảnh nhưng preview project vẫn còn | Ảnh có thể còn được nhúng trong JSON; file và ảnh chính có vòng đời độc lập |
| Nguồn mới khác nguồn cũ | Chủ động chạy lại rewrite/analyze và rà soát ảnh/board, không có tự động invalidation |

## 9. Giới hạn nghiệp vụ cần biết

- Nội dung AI, mapping và ngoại hình thiết kế cần được người dùng kiểm tra trước khi bàn giao.
- Số giây voice/cảnh là ước tính, không đồng bộ với một file audio đã thu.
- Quy tắc mỗi voice thuộc đúng một cảnh và độ dài rewrite không được chương trình kiểm chứng đầy đủ.
- Chưa có quản lý phiên bản, cộng tác nhiều người, phê duyệt nhiều cấp, quản lý chi phí/quota tập trung hoặc khôi phục bản đã xóa.
- File media độc lập với project; xóa project không giải phóng toàn bộ ảnh liên quan.
- ChatGPT web phụ thuộc tài khoản và giao diện dịch vụ bên ngoài; phiên đăng nhập lưu local cần được duy trì.

## 10. Kịch bản kiểm tra nghiệp vụ

Các trường hợp dưới đây là checklist kiểm tra thủ công và tiêu chí kỳ vọng, không phải báo cáo đã chạy test tích hợp với dịch vụ ngoài.

| ID | Thao tác | Kết quả kỳ vọng |
|---|---|---|
| KT-01 | Chạy app và mở trang | API kết nối, Projects hiển thị, mở được Cấu hình/Media |
| KT-02 | Lưu key/model rồi mở lại | Cấu hình được giữ qua lần tải lại |
| KT-03 | Extract video có phụ đề | Có metadata, transcript, full text/SRT và project được lưu |
| KT-04 | Extract video lấy được metadata nhưng CC lỗi | Metadata vẫn hiển thị, cảnh báo rõ, không giả lập transcript |
| KT-05 | Dán URL không hợp lệ | Báo lỗi, giao diện cho phép sửa và chạy lại |
| KT-06 | Mở project đã lưu | Khôi phục đúng nguồn, bản viết lại và phân tích đã có |
| KT-07 | Rewrite standard | Có bản viết lại và thống kê; rà soát giữ nghĩa/thứ tự/độ dài |
| KT-08 | Rewrite movie và lưu mapping | Có bảng tên hoặc bảng rỗng rõ ràng; lưu và đọc lại mapping được |
| KT-09 | Analyze bản gốc hoặc rewrite | Có entities/voice/scenes; voice không quá 99 ký tự |
| KT-10 | Kiểm tra cảnh sau analyze | Thoại ghép đúng voice IDs; rà soát thiếu/lặp voice, bố cục và cast |
| KT-11 | Nhân vật thiếu ngoại hình | Có thiết kế bổ sung và đánh dấu trong dữ liệu; giữ chi tiết gốc đã biết |
| KT-12 | Gen ảnh Gemini và lưu vào entity | Card có ảnh; entity đúng project có ảnh chính sau mở lại |
| KT-13 | Chọn reference nhưng không nối ảnh | Bị yêu cầu thêm ref trước khi tạo ảnh |
| KT-14 | Gửi hơn 5 ref khác nhau qua API | API từ chối với lỗi giới hạn số ảnh |
| KT-15 | Gen ChatGPT khi đã login | Có job, cập nhật bước, kết thúc done và có ảnh hoặc thông báo lỗi cụ thể |
| KT-16 | Gửi thêm job ChatGPT khi đang bận | Request thứ hai bị từ chối 409 |
| KT-17 | Dựng board từ cảnh, đổi card cast/layout rồi gen | Prompt/request nhận dữ liệu ghi đè đúng cổng; lưu ảnh vào đúng cảnh |
| KT-18 | Thêm/nối/di chuyển node rồi mở lại | Board khôi phục node, tọa độ và dây đã lưu |
| KT-19 | Upload, lọc, chọn lại và tải ảnh | Ảnh xuất hiện trong Library, picker dùng được và tải được file |
| KT-20 | Xóa file trong Library | File biến mất khỏi kho; không kỳ vọng xóa mọi bản sao nhúng |
| KT-21 | Xóa phân tích | Analyze bị xóa, extract/rewrite/board và media vẫn còn |
| KT-22 | Chạy lại extract | Nguồn cập nhật, các phần xử lý khác giữ lại để chủ động rà soát |
| KT-23 | Xóa project | Không còn trên Projects; mapping/media không bị cascade xóa |
| KT-24 | Sửa prompt, chạy lại rồi reset | Lần chạy mới dùng override; reset trả về template code |
| KT-25 | Xuất JSON/MD/voice TXT/SRT | Tải được file với dữ liệu tương ứng, định dạng đọc được |
| KT-26 | Dừng app, sao lưu/khôi phục data rồi chạy lại | Projects, cấu hình và media khôi phục; không kỳ vọng khôi phục job trong RAM |
