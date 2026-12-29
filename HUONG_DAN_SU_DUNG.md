# Hướng dẫn sử dụng YoutubeCreator — YT Inspector

Tài liệu dành cho người trực tiếp sử dụng ứng dụng, từ lần mở đầu tiên đến khi có bộ kịch bản, phân cảnh và ảnh minh họa để bàn giao.

## Mục lục

1. [Bắt đầu nhanh](#1-bắt-đầu-nhanh)
2. [Làm quen giao diện](#2-làm-quen-giao-diện)
3. [Cấu hình lần đầu](#3-cấu-hình-lần-đầu)
4. [Tạo project và lấy nội dung YouTube](#4-tạo-project-và-lấy-nội-dung-youtube)
5. [Xem và xuất phụ đề](#5-xem-và-xuất-phụ-đề)
6. [Viết lại kịch bản bằng AI](#6-viết-lại-kịch-bản-bằng-ai)
7. [Phân tích kịch bản](#7-phân-tích-kịch-bản)
8. [Tạo ảnh trong Studio](#8-tạo-ảnh-trong-studio)
9. [Quản lý Media Library](#9-quản-lý-media-library)
10. [Lưu và tiếp tục project](#10-lưu-và-tiếp-tục-project)
11. [Chỉnh sửa prompt](#11-chỉnh-sửa-prompt)
12. [Ví dụ một quy trình hoàn chỉnh](#12-ví-dụ-một-quy-trình-hoàn-chỉnh)
13. [Xử lý lỗi thường gặp](#13-xử-lý-lỗi-thường-gặp)

## 1. Bắt đầu nhanh

### Chuẩn bị

- Python 3, `pip`, `venv` và kết nối Internet.
- Gemini API key để viết lại, phân tích hoặc tạo ảnh bằng Gemini.
- Nếu tạo ảnh bằng ChatGPT web: Node.js, npm, Chrome/Chromium và tài khoản ChatGPT có quyền tạo ảnh.

Chạy tại thư mục gốc project:

```bash
bash run.sh
```

Mở **http://127.0.0.1:8123** và giữ terminal đang chạy. Lần đầu có thể cần chờ cài thư viện. Nhấn `Ctrl+C` trong terminal để dừng khi dùng xong.

Nếu muốn chạy frontend ở cổng riêng, dùng `bash run-all.sh` rồi mở **http://127.0.0.1:5173**. Script này dừng tiến trình đang chiếm các cổng `8123`, `5173`, `8224` trước khi chạy. Chỉ chọn một cách chạy tại một thời điểm.

Chi tiết cài đặt và cách chạy thủ công: [README.md](README.md#chạy-nhanh).

### Lần sử dụng đầu tiên

```text
Cấu hình key → RUN EXTRACT → chọn bản gốc để PHÂN TÍCH
→ mở Studio → tạo một ảnh nhân vật → lưu ảnh vào nhân vật
```

Nên bắt đầu bằng một video ngắn có phụ đề để làm quen. Có thể bỏ qua viết lại nếu chỉ cần phân tích bản gốc.

## 2. Làm quen giao diện

| Khu vực | Dùng để làm gì? |
|---|---|
| Thanh đầu trang | Dán link, chọn ngôn ngữ phụ đề, chạy extract, xem trạng thái |
| **Projects** | Mở công việc đã lưu, tạo công việc mới, chạy lại hoặc xóa dữ liệu |
| **Workspace** | Xem video/metadata, transcript và các tab FULL TEXT / VIẾT LẠI AI / PHÂN TÍCH |
| **Studio** | Kéo card, nối dữ liệu, tạo ảnh đối tượng và phân cảnh |
| **Media** | Quản lý ảnh đã tạo hoặc upload |
| **Cấu hình** | Lưu key/model, chọn engine, đăng nhập ChatGPT và sửa prompt |
| **RUNTIME LOG** | Xem thông báo thao tác, lỗi và thời gian gọi AI |

Workspace bố trí thành ba cột: video/metadata ở trái, transcript ở giữa, văn bản và AI ở phải. Nội dung cuộn trong từng panel; nếu chưa thấy nút cuối panel, hãy cuộn bên trong panel đó.

## 3. Cấu hình lần đầu

### 3.1. Gemini API

1. Bấm **⚙ Cấu hình** trên thanh đầu hoặc menu trái.
2. Lấy key từ https://aistudio.google.com/apikey.
3. Dán vào ô **API KEY**.
4. Bấm **KIỂM TRA**. Nếu hợp lệ, ứng dụng hiển thị thông tin model tìm thấy.
5. Để model viết/phân tích và model ảnh ở **Auto**, hoặc chọn model bạn có quyền sử dụng.
6. Chọn **ENGINE GEN ẢNH MẶC ĐỊNH** và **NGÔN NGỮ PHỤ ĐỀ ƯU TIÊN**.
7. Bấm **LƯU CẤU HÌNH**.

**Kết quả cần thấy:** thông báo đã lưu; mở lại Cấu hình vẫn thấy giá trị vừa nhập. Key dùng chung cho các project. Kiểm tra key thành công không đồng nghĩa còn quota tạo ảnh.

Khi dùng giao diện, hãy lưu key ở Cấu hình. Chỉ đặt biến môi trường cho backend có thể chưa đủ vì giao diện kiểm tra key cấu hình trước khi chạy viết lại/phân tích.

### 3.2. Đăng nhập ChatGPT web

Thực hiện khi muốn chọn engine ChatGPT cho ảnh; viết lại/phân tích kịch bản vẫn dùng Gemini.

1. Kiểm tra sidecar đã chạy. `run.sh` và `run-all.sh` sẽ thử chạy sidecar nếu máy có Node.js.
2. Trong Cấu hình, tìm phần **CHATGPT WEB (PLUS)**.
3. Bấm **ĐĂNG NHẬP CHATGPT**.
4. Đăng nhập trong cửa sổ Chrome được mở, hoàn thành các bước xác minh của tài khoản nếu có.
5. Quay lại ứng dụng và kiểm tra trạng thái.

Nếu sidecar chưa chạy, mở terminal khác tại thư mục gốc:

```bash
npm --prefix backend/cg-server install
node backend/cg-server/server.js
```

Profile Chrome được lưu để dùng lại. Khi tạo ảnh vẫn báo cần login, hãy mở đăng nhập lại dù trạng thái ban đầu có vẻ đã đăng nhập.

## 4. Tạo project và lấy nội dung YouTube

1. Dán link video vào ô ở thanh đầu trang. Có thể dán link `watch`, `youtu.be`, `shorts`, `live`, `embed` hoặc ID video 11 ký tự.
2. Chọn ngôn ngữ phụ đề: **AUTO**, **VI**, **EN**, **JA** hoặc **KO**.
3. Bấm **RUN EXTRACT** hoặc nhấn `Enter` khi đang ở ô URL.
4. Chờ trạng thái hoàn tất và Workspace hiện dữ liệu.

**Kết quả cần thấy:** tiêu đề, thumbnail/video, thông tin kênh, transcript và số từ/đoạn. Kết quả được tự gửi lưu thành project theo video ID.

- Ngôn ngữ là ưu tiên tìm phụ đề, không phải lệnh dịch. Nếu không tìm được, hệ thống thử các ngôn ngữ dự phòng.
- Nếu video có metadata nhưng không lấy được CC, ứng dụng vẫn hiện metadata và cảnh báo transcript lỗi.
- **+ NEW PROJECT** giúp đưa bạn về thao tác dán URL; không tạo sẵn một project rỗng.
- Extract lại cùng video cập nhật cùng project. Các bản viết lại/phân tích cũ không tự được chạy lại theo nguồn mới.

## 5. Xem và xuất phụ đề

### Xem transcript

1. Trong cột **TRANSCRIPT · TIMESTAMPED**, nhập từ khóa để lọc.
2. Bật **gộp đoạn** nếu muốn xem các đoạn dài hơn.
3. Click dòng phụ đề để nhảy video đến timestamp tương ứng.
4. Dùng **copy timestamped** để sao chép phụ đề có mốc thời gian.

### Chọn định dạng xuất

| Nút / định dạng | Khi nào dùng |
|---|---|
| **FULL TEXT → COPY FULL** | Sao chép toàn bộ lời thoại thành văn bản liền |
| **FULL TEXT → .txt** | Lưu văn bản để đọc hoặc biên tập |
| **Transcript → .srt** | Dùng phụ đề theo timestamp nguồn |
| **Transcript → .json** | Lưu metadata và transcript dạng có cấu trúc |

Nếu clipboard không hoạt động, dùng tải file hoặc chọn văn bản rồi copy thủ công. SRT này thuộc video nguồn, không phải phụ đề đã đồng bộ với một bản voice mới.

## 6. Viết lại kịch bản bằng AI

1. Trong cột bên phải của Workspace, mở **VIẾT LẠI AI**.
2. Chọn **CHẾ ĐỘ**:
   - **Chuẩn — chỉ đổi câu từ:** thay cách diễn đạt.
   - **Phim — đổi tên NV + địa danh:** tạo bảng tên thay thế trước khi viết lại.
3. Chọn **GIỌNG ĐIỆU**: giữ nguyên, kể chuyện, hài hước, drama, kinh dị hoặc tài liệu.
4. Chọn **NGÔN NGỮ RA**: Việt, Anh hoặc theo bản gốc.
5. Bấm **CHẠY VIẾT LẠI** và chờ hoàn thành.
6. Đọc lại kết quả; dùng **COPY BẢN VIẾT LẠI** hoặc **.txt** để xuất.

Video dài được chia thành các chunk xử lý tuần tự. Xem RUNTIME LOG để biết số lần gọi và thời gian khi kết quả trả về.

### Với chế độ Phim

- Xem bảng **BẢNG ĐỔI TÊN** được tạo cùng kết quả.
- Bấm **LƯU BẢNG** để lưu mapping theo video.
- Kiểm tra tên xuất hiện ở cuối kịch bản, vì bảng ban đầu được trích từ phần đầu nội dung.
- Lưu bảng không tự thay lại tên trong một kết quả đã tạo; muốn có bản mới cần chạy lại tác vụ phù hợp.

Prompt yêu cầu giữ ý và thứ tự bản gốc, nhưng bạn vẫn cần kiểm tra sự kiện, số liệu, tên riêng và độ đầy đủ trước khi dùng. Ô kết quả viết lại hiện là chỉ đọc; có thể tải/copy sang công cụ biên tập ngoài ứng dụng.

## 7. Phân tích kịch bản

1. Mở tab **PHÂN TÍCH**.
2. Chọn **NGUỒN PHÂN TÍCH**:
   - **Bản viết lại** nếu đã chạy bước viết lại.
   - **Bản gốc** nếu muốn phân tích trực tiếp transcript.
3. Chọn **BẢNG ĐỔI TÊN** nếu cần lưu kèm bảng đang dùng.
4. Bấm **PHÂN TÍCH KỊCH BẢN**.
5. Chờ kết quả và xem từng tab:

| Tab | Nội dung cần kiểm tra |
|---|---|
| **NHÂN VẬT** | Tên, giới tính/độ tuổi, ngoại hình; thông tin người kể nếu có |
| **ĐỊA ĐIỂM** | Danh sách địa điểm và mô tả |
| **VẬT PHẨM** | Đồ vật quan trọng trong nội dung |
| **PHÂN CẢNH** | Voice thuộc cảnh, thoại, cast, tương tác, bố cục và prompt ảnh |
| **VOICE** | Các đoạn văn ngắn đã đánh số để chuẩn bị giọng đọc |

**Kết quả cần thấy:** số lượng trên các tab được cập nhật; có thể mở Studio và xuất báo cáo. Kết quả tự gửi lưu project; dùng **LƯU PHÂN TÍCH** để lưu lại khi cần.

### Những điểm cần đọc kỹ

- Voice chunk tối đa 99 ký tự. Số giây là ước tính theo độ dài văn bản, chưa có file audio được tạo.
- Ngoại hình thiếu có thể được AI thiết kế thêm cho mục đích minh họa; phần sáng tạo không phải thông tin chắc chắn từ video.
- Rà soát cảnh có thiếu/lặp đoạn voice hay không, tên thành viên và bố cục có đúng nội dung không.
- Mapping không tự thay tên trong bản gốc trước khi analyze. Nếu muốn phân tích nội dung đã đổi tên, chọn **Bản viết lại** tương ứng.

### Xuất kết quả phân tích

| Nút | Kết quả |
|---|---|
| **.json** | Toàn bộ dữ liệu phân tích có cấu trúc |
| **full .md** | Báo cáo gồm đối tượng, cảnh và voice |
| **scenes .md** | Danh sách cảnh và prompt ảnh |
| **voice .txt** | Các đoạn văn để chuyển sang công cụ tạo giọng đọc |

## 8. Tạo ảnh trong Studio

Mở bằng **STUDIO** trên thanh đầu hoặc **MỞ STUDIO** dưới kết quả phân tích.

### 8.1. Thao tác board

| Thao tác | Cách thực hiện |
|---|---|
| Thêm đối tượng | Kéo từ tab **ĐỐI TƯỢNG** ra board |
| Thêm module | Mở **MODULE**, kéo hoặc click module cần dùng |
| Di chuyển card | Kéo phần tiêu đề card |
| Nối dây | Kéo từ cổng ra bên phải tới cổng vào bên trái của card nhận |
| Xóa dây | Click trực tiếp dây nối |
| Di chuyển vùng nhìn | Kéo nền board hoặc cuộn chuột/trackpad |
| Phóng/thu | Nút **+ / −**, hoặc `Ctrl` + cuộn / pinch trên trackpad |
| Về vùng nhìn mặc định | Bấm **100%** |
| Lưu ngay | Bấm **lưu board** |
| Xóa toàn board | Bấm **clear**, xác nhận xóa node/dây |

Dây mô tả nối vào cổng nhận mô tả; dây ảnh nối vào cổng ref. Không nối hai loại dữ liệu khác nhau. Board tự lưu sau khoảng 1,2 giây ngừng thay đổi; trước khi rời có thể bấm **lưu board** để chủ động lưu ngay.

### 8.2. Tạo ảnh nhân vật đầu tiên

1. Từ **ĐỐI TƯỢNG**, kéo một nhân vật ra board để có card mô tả gắn với nhân vật đó.
2. Từ **MODULE**, thêm **Gen nhân vật**.
3. Nối cổng `desc` của card mô tả vào `desc` của card Gen.
4. Trong card Gen, chọn engine **Gemini API** hoặc **ChatGPT web**.
5. Chọn style và tỷ lệ ảnh, thêm yêu cầu nếu có.
6. Bấm **GEN ẢNH**.
7. Khi ảnh hiện, kiểm tra và bấm **LƯU VÀO NHÂN VẬT** để gán làm ảnh chính.

```text
Card mô tả nhân vật ── desc ──→ Gen nhân vật ──→ ảnh kết quả
                                                   │
                                         LƯU VÀO NHÂN VẬT
```

Ví dụ yêu cầu thêm: “Đứng thẳng, toàn thân, hai tay thả tự nhiên, áo khoác xanh đậm, nền trắng.”

Gen lại thay kết quả trên card; ảnh chính chỉ đổi khi bạn lưu/gán ảnh mới. Ảnh nền trắng không đồng nghĩa đã có nền trong suốt.

### 8.3. Giữ phong cách của ảnh mẫu

1. Thêm module **Ảnh mẫu** và upload ảnh.
2. Nối cổng ảnh vào `ref` của card Gen.
3. Chọn tùy chọn giữ phong cách ảnh mẫu (`reference`).
4. Giữ mô tả nhân vật/vật thể mục tiêu ở card mô tả.
5. Gen và kiểm tra cả phong cách lẫn đặc điểm đối tượng mới.

```text
Card mô tả ── desc ──→ Gen nhân vật
Ảnh mẫu   ── image ──→ ref
```

Trong chế độ này, ảnh mẫu hướng dẫn nét vẽ/render; ngoại hình mục tiêu vẫn theo card mô tả. Nếu muốn thay một đặc điểm, ghi rõ trong yêu cầu thêm.

### 8.4. Tạo bối cảnh hoặc vật phẩm

- Kéo địa điểm/vật phẩm từ danh sách đối tượng để có card mô tả.
- Thêm **Gen bối cảnh** hoặc **Gen vật**, nối mô tả vào `desc`.
- Chọn style, tỷ lệ và tạo ảnh; dùng nút lưu tương ứng để gán ảnh chính.
- Với bối cảnh, có thể nối nhiều ảnh vào `ref`, tối đa 5 dây. Khi chọn reference và có nhiều ảnh: nối ảnh chuẩn phong cách trước, ảnh thành phần sau.
- Card nhân vật/vật phẩm nhận một dây ref; nối ref mới vào sẽ thay dây cũ.

Ví dụ bối cảnh: mô tả một khu chợ, ảnh đầu làm chuẩn nét vẽ, các ảnh sau là gian hàng/kiến trúc cần xuất hiện.

### 8.5. Dựng một ảnh phân cảnh

1. Mở tab **PHÂN CẢNH** ở sidebar Studio.
2. Kéo một cảnh ra board hoặc dùng thao tác dựng cảnh trong danh sách.
3. Xem gói card vừa dựng: card Gen phân cảnh, mô tả các thành viên và nội dung cảnh.
4. Nối/kiểm tra card mô tả ở cổng mang tên từng thành viên.
5. Khi cần sửa thoại, ngữ cảnh hoặc bố cục, dùng **Card text** và nối vào cổng tương ứng.
6. Nối ảnh chính nhân vật/bối cảnh/vật phẩm vào `ref` để hướng dẫn nhận diện hình ảnh.
7. Chọn engine/style/tỷ lệ và bấm **GEN ẢNH**.
8. Bấm **LƯU VÀO PHÂN CẢNH** nếu ảnh phù hợp.

Dữ liệu nối dây ghi đè phần tương ứng trong snapshot cảnh. Kiểm tra đúng tên ở các cổng thành viên để tránh lấy mô tả người này cho người khác. Thoại được dùng làm ngữ cảnh cảm xúc; ảnh hướng tới một khung hình, không vẽ chữ thoại.

### 8.6. Khi dùng engine ChatGPT

- Mỗi lần chỉ có một job chờ/chạy trên sidecar; đợi job xong rồi tạo tiếp.
- Giữ cửa sổ Chrome automation mở trong khi đang tạo ảnh.
- Card hiển thị bước như upload ref, gửi prompt hoặc chờ ảnh. Thời gian có thể kéo dài vài phút.
- Nếu gặp lỗi đăng nhập, vào Cấu hình mở login lại; nếu lỗi quá thời gian, kiểm tra Chrome và trạng thái dịch vụ trước khi chạy lại.

### 8.7. Phân biệt các thao tác lưu

| Thao tác | Lưu gì? |
|---|---|
| Tạo ảnh thành công | Kết quả trên card; hệ thống ghi hoặc thử ghi file ảnh vào kho tùy engine |
| **lưu board** | Node, dây và dữ liệu card trong project |
| **LƯU VÀO NHÂN VẬT/BỐI CẢNH/VẬT/PHÂN CẢNH** | Gán ảnh vào đối tượng/cảnh đích |
| Tải ảnh từ Media | Tạo bản sao file trên máy theo thao tác tải của trình duyệt |

Để kiểm tra ảnh đã gán bền vững, quay lại project và mở lại tab đối tượng/cảnh sau khi lưu.

## 9. Quản lý Media Library

1. Bấm **Media** ở menu trái.
2. Dùng ô tìm kiếm theo tên/project hoặc dropdown lọc project.
3. Click ảnh hoặc **XEM** để phóng xem.
4. Dùng **TẢI VỀ** hoặc nút mũi tên tải; **COPY ẢNH** để copy vào clipboard.
5. Bấm **+ UPLOAD** để đưa ảnh ngoài vào kho; mỗi lượt xử lý tối đa 10 file.
6. Bấm làm mới nếu ảnh mới chưa xuất hiện.

Ảnh upload từ trang Media thường thuộc nhóm `upload`. Khi một đối tượng có thao tác chọn ảnh từ Library, mở picker, tìm ảnh rồi click để gán. Có thể dùng lại ảnh đã có thay vì gen lại.

**Xóa ảnh** xóa file trong Media, nhưng ảnh nhúng đã lưu trong project/board có thể vẫn còn. Ngược lại, xóa project cũng không tự xóa toàn bộ file ảnh liên quan.

## 10. Lưu và tiếp tục project

### Tiếp tục lần làm việc sau

1. Chạy lại ứng dụng.
2. Mở **Projects**.
3. Chọn project để khôi phục Workspace.
4. Mở Studio để tải board đã lưu.
5. Kiểm tra nguồn, ảnh chính và phân cảnh rồi tiếp tục.

### Chọn đúng thao tác quản lý

| Thao tác | Ảnh hưởng |
|---|---|
| Chạy lại extract | Cập nhật metadata/transcript; giữ rewrite, analyze và board cũ |
| Xóa phân tích | Xóa dữ liệu entities/cảnh/voice trong phần phân tích; giữ nguồn, rewrite, board và file media |
| Xóa project | Xóa hồ sơ project; media và mapping không tự bị xóa theo |
| Clear board | Xóa node/dây trên board; không phải xóa project |

Khi nguồn thay đổi, chủ động chạy lại rewrite/analyze nếu cần và rà soát ảnh giữ lại. Ứng dụng chưa có lịch sử phiên bản/undo để khôi phục kết quả đã ghi đè.

### Sao lưu công việc

1. Dừng ứng dụng/sidecar và đóng Chrome automation.
2. Sao chép toàn bộ thư mục `backend/data/` sang nơi lưu trữ khác.
3. Khi khôi phục, dừng ứng dụng trước rồi thay dữ liệu từ bản sao lưu.

Thư mục này gồm database, media, cấu hình và browser profile mặc định. Nếu đã đổi `CHATGPT_PROFILE_DIR`, sao lưu thêm vị trí đó khi cần giữ phiên đăng nhập. File xuất JSON/Markdown chỉ là đầu ra từng phần, không thay thế bản sao lưu đầy đủ.

## 11. Chỉnh sửa prompt

Thực hiện khi bạn đã có kết quả thử và muốn tinh chỉnh cách AI xử lý.

1. Mở **Cấu hình**, cuộn tới **PROMPTS — TINH CHỈNH CÂU LỆNH**.
2. Tìm prompt theo tên.
3. Sửa nội dung template, giữ các biến `$ten_bien` cần dùng.
4. Với prompt phân tích, giữ các tên trường/schema JSON mà backend đang đọc.
5. Lưu prompt và chạy lại trên một nội dung ngắn để xem kết quả.
6. Dùng nút reset nếu muốn quay về mặc định trong mã nguồn.

Prompt mới chỉ áp dụng cho lần chạy tiếp theo. Lưu template không tự cập nhật bản viết lại, phân tích hoặc ảnh đã có.

## 12. Ví dụ một quy trình hoàn chỉnh

Mục tiêu: tạo bộ tài liệu và ảnh minh họa cho một video kể chuyện có phụ đề.

1. **Thiết lập:** lưu Gemini key, để model Auto, chọn engine ảnh có thể sử dụng.
2. **Lấy nguồn:** dán link video, chọn VI/AUTO và RUN EXTRACT.
3. **Kiểm tra:** đọc FULL TEXT, xem một vài timestamp, tải TXT hoặc SRT nếu cần.
4. **Viết lại:** chọn Chuẩn hoặc Phim, giọng kể chuyện, tiếng Việt; chạy và kiểm tra tên/sự kiện.
5. **Lưu bảng:** nếu dùng Phim, xem mapping rồi LƯU BẢNG.
6. **Phân tích:** chọn Bản viết lại, chạy, kiểm tra nhân vật và voice của vài cảnh đầu/cuối.
7. **Tạo hình:** mở Studio, gen ảnh nhân vật chính, bối cảnh và vật phẩm quan trọng; lưu từng ảnh chính.
8. **Tạo cảnh:** dựng board từ cảnh, dùng ảnh đối tượng làm ref, điều chỉnh layout, gen và lưu ảnh cảnh.
9. **Bàn giao:** tải full Markdown, scenes Markdown, voice TXT và các ảnh cần dùng.
10. **Lưu phiên làm việc:** bấm lưu board, mở lại kiểm tra rồi sao lưu dữ liệu khi hoàn tất.

**Đầu ra:** kịch bản, báo cáo phân tích, prompt, voice text và ảnh. Việc tạo giọng đọc thật, đồng bộ timeline và render video được thực hiện bằng công cụ bên ngoài.

## 13. Xử lý lỗi thường gặp

| Vấn đề | Cách xử lý |
|---|---|
| Trang hiện nhưng không kết nối API | Kiểm tra terminal backend; mở `http://127.0.0.1:8123/api/health`; nếu dùng frontend riêng, giữ backend chạy ở 8123 |
| Không có transcript | Xem lỗi CC trong RUNTIME LOG; thử video có phụ đề, ngôn ngữ khác hoặc kiểm tra mạng/IP |
| Bấm phân tích báo chưa có bản viết lại | Chạy viết lại trước hoặc đổi nguồn phân tích sang **Bản gốc** |
| Báo chưa có API key | Nhập và **LƯU CẤU HÌNH**, sau đó quay lại chạy |
| Key kiểm tra OK nhưng gen ảnh lỗi | Kiểm tra quyền model, quota tạo ảnh và thông báo chi tiết |
| Không tìm thấy Chrome | Cài Chrome/Chromium hoặc cấu hình `CHROME_PATH` theo README/TECHSPEC |
| ChatGPT báo `need_login` | Vào Cấu hình đăng nhập lại trong Chrome automation |
| ChatGPT báo bận | Đợi job đang chạy kết thúc; sidecar không nhận nhiều job đồng thời |
| Gen bị yêu cầu nối mô tả | Nối card đối tượng vào `desc` của Gen đúng loại |
| Style reference không chạy | Upload ảnh mẫu, nối vào `ref`, rồi tạo ảnh lại |
| Lưu ảnh báo sai project/đối tượng không còn | Mở đúng project, kéo lại card từ danh sách hiện tại và kiểm tra cảnh đích |
| Không thấy ảnh mới trong Media | Bấm làm mới; kiểm tra lỗi lưu file và log nếu vẫn thiếu |
| Copy không hoạt động | Cấp quyền clipboard hoặc tải file/copy thủ công |

Nếu chạy `run-all.sh`, xem thêm `.logs/backend.log` và `.logs/cg-server.log`. Khi báo lỗi, ghi lại thao tác, thông báo trên card/RUNTIME LOG và thời điểm xảy ra để dễ đối chiếu.

Tài liệu liên quan: [README](README.md) · [Đặc tả kỹ thuật](TECHSPEC.md) · [Đặc tả nghiệp vụ](NGHIEP_VU.md).
