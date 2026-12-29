# YoutubeCreator — YT Inspector

Ứng dụng web chạy local hỗ trợ quy trình chuẩn bị nội dung YouTube: lấy metadata và phụ đề, viết lại kịch bản, phân tích nhân vật/phân cảnh/đoạn voice, sau đó tạo và quản lý ảnh minh họa trên Studio dạng node board.

## Tài liệu

| Tài liệu | Nội dung |
|---|---|
| [HUONG_DAN_SU_DUNG.md](HUONG_DAN_SU_DUNG.md) | Hướng dẫn từng bước cho người dùng: thiết lập, extract, viết lại, phân tích, Studio và xuất kết quả |
| [TECHSPEC.md](TECHSPEC.md) | Kiến trúc, công nghệ, dữ liệu, API, tích hợp AI và vận hành |
| [NGHIEP_VU.md](NGHIEP_VU.md) | Quy trình sử dụng, chức năng, quy tắc nghiệp vụ và tình huống kiểm tra |

Tài liệu mô tả chức năng đang có trong mã nguồn. Đầu ra hiện tại là văn bản, dữ liệu phân tích và ảnh; ứng dụng chưa tổng hợp giọng nói, dựng video hoặc đăng video lên YouTube.

## Chức năng chính

- **Projects:** lưu project theo video ID, mở lại kết quả, chạy lại extract, xóa phân tích hoặc xóa project.
- **Workspace:** xem video nhúng, metadata, transcript theo timestamp, lọc/gộp đoạn, sao chép và xuất TXT/SRT/JSON.
- **Viết lại AI:** dùng Gemini, chọn giọng điệu và ngôn ngữ; chế độ Phim tạo bảng đổi tên nhân vật/địa danh dùng chung cho các chunk.
- **Phân tích:** tách đoạn voice dưới 100 ký tự, trích xuất nhân vật/địa điểm/vật phẩm, bổ sung ngoại hình còn thiếu, gộp voice thành phân cảnh và tạo prompt ảnh.
- **Studio:** board kéo thả, nối mô tả/ảnh tham chiếu, tạo ảnh nhân vật, bối cảnh, vật phẩm và phân cảnh qua Gemini hoặc ChatGPT web; lưu ảnh vào đối tượng/cảnh.
- **Media Library:** xem, tìm/lọc, upload, tải, sao chép, xóa và tái sử dụng ảnh.
- **Cấu hình:** API key, model mặc định, engine ảnh, ngôn ngữ phụ đề; chỉnh sửa/reset template prompt.

## Yêu cầu môi trường

- Python 3 có `venv` và `pip`; khuyến nghị Python 3.10 trở lên.
- Kết nối Internet để gọi YouTube, Gemini hoặc ChatGPT.
- Gemini API key cho viết lại, phân tích và tạo ảnh bằng Gemini.
- Nếu dùng ChatGPT web: Node.js + npm, Chrome/Chromium và tài khoản có quyền tạo ảnh. Khuyến nghị Node.js 18 trở lên; Chrome phải chạy được với giao diện đồ họa.
- Script chạy dùng Bash; `run-all.sh` còn dùng `lsof`, `curl` và tự mở trình duyệt trên macOS.

Frontend dùng HTML/CSS/JavaScript thuần, không cần bước build hay cài npm cho frontend. Các phiên bản khuyến nghị ở trên chưa được bảo đảm bằng ma trận CI.

## Chạy nhanh

Từ thư mục gốc project:

```bash
bash run.sh
```

Mở **http://127.0.0.1:8123**.

Script tự tạo `.venv`, cài thư viện Python, chạy FastAPI kèm frontend với chế độ reload. Nếu có Node.js, script cài dependency sidecar khi chưa có `node_modules` và chạy dịch vụ ChatGPT ở cổng `8224`. Nhấn `Ctrl+C` để dừng.

### Chạy backend và frontend ở hai cổng

```bash
bash run-all.sh
```

| Thành phần | Địa chỉ |
|---|---|
| Frontend riêng | http://127.0.0.1:5173 |
| FastAPI + frontend cùng origin | http://127.0.0.1:8123 |
| ChatGPT sidecar (nếu có Node.js) | http://127.0.0.1:8224 |
| Swagger API | http://127.0.0.1:8123/docs |

`run-all.sh` dừng tiến trình đang chiếm các cổng `8123`, `5173`, `8224` trước khi khởi động, chờ health check và ghi log vào `.logs/`. Frontend nhận diện cổng `5173` để gọi backend tại `8123`.

### Chạy thủ công

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8123 --reload
```

Để dùng ChatGPT web, chạy thêm trong terminal khác:

```bash
npm --prefix backend/cg-server install
node backend/cg-server/server.js
```

## Thiết lập lần đầu

1. Mở **⚙ Cấu hình**.
2. Nhập Gemini API key từ https://aistudio.google.com/apikey, bấm **KIỂM TRA**, rồi **LƯU CẤU HÌNH**.
3. Để model ở **Auto** hoặc chọn model phù hợp với tài khoản. Danh sách fallback nằm trong mã nguồn; khả năng sử dụng thực tế tùy dịch vụ.
4. Chọn engine ảnh mặc định và ngôn ngữ phụ đề ưu tiên.
5. Nếu chọn **ChatGPT web**, bấm **ĐĂNG NHẬP CHATGPT**, đăng nhập trong cửa sổ Chrome được mở rồi quay lại ứng dụng. Profile được giữ cho lần sau.

Backend cũng hỗ trợ `GEMINI_API_KEY` từ biến môi trường:

```bash
export GEMINI_API_KEY="your-api-key"
bash run.sh
```

API chọn key theo thứ tự: key trong request → key trong SQLite → biến môi trường. Giao diện viết lại/phân tích hiện kiểm tra key trong cấu hình trước khi gửi request, vì vậy khi dùng giao diện hãy lưu key tại trang Cấu hình. Project không tự nạp file `.env`.

## Quy trình sử dụng

Người dùng mới xem [hướng dẫn sử dụng chi tiết](HUONG_DAN_SU_DUNG.md), gồm ví dụ nối card Studio, lưu ảnh chính, quản lý project và xử lý lỗi thường gặp.

1. Dán link YouTube hoặc video ID và bấm **RUN EXTRACT**. Hỗ trợ `watch`, `youtu.be`, `shorts`, `live`, `embed` và ID 11 ký tự.
2. Xem metadata và transcript tại **Workspace**; click timestamp để nhảy video, sao chép hoặc tải bản TXT/SRT/JSON.
3. Vào **VIẾT LẠI AI**, chọn chế độ, giọng điệu, ngôn ngữ rồi chạy. Với chế độ Phim, xem và lưu bảng đổi tên khi cần.
4. Vào **Phân tích**, chọn kịch bản gốc hoặc bản viết lại. Kiểm tra các tab nhân vật, địa điểm, vật phẩm, phân cảnh và voice.
5. Mở **Studio**, kéo đối tượng hoặc dựng board từ phân cảnh; nối các card mô tả/ảnh tham chiếu vào card Gen, chọn engine rồi tạo ảnh.
6. Bấm nút lưu ảnh vào đối tượng/phân cảnh nếu muốn dùng ảnh đó làm ảnh chính. Board tự lưu sau thay đổi và có nút lưu thủ công.
7. Vào **Media** để quản lý và dùng lại ảnh; xuất kết quả phân tích thành JSON, báo cáo Markdown, danh sách cảnh hoặc voice TXT.

Extract, rewrite và analyze được frontend tự gửi lưu về project sau khi chạy thành công. Các API xử lý riêng lẻ không tự lưu toàn bộ kết quả project; client tích hợp cần gọi `/api/projects/save`.

## Cấu trúc mã nguồn

```text
YoutubeCreator/
├── backend/
│   ├── main.py                 # FastAPI, YouTube, Gemini, Studio, media, proxy ChatGPT
│   ├── db.py                   # SQLite và migrate JSON cũ
│   ├── prompts.py              # Registry template prompt và override
│   ├── requirements.txt
│   ├── cg-server/
│   │   ├── server.js           # HTTP sidecar, job ảnh ChatGPT
│   │   ├── chatgpt-client.js   # Puppeteer + Chrome profile riêng
│   │   ├── package.json
│   │   └── package-lock.json
│   └── data/                   # Runtime: SQLite, ảnh, browser profile (gitignored)
├── frontend/
│   ├── index.html
│   ├── app.js                  # Projects, Workspace, rewrite, analyze
│   ├── studio.js               # Node board và luồng tạo/lưu ảnh
│   ├── library.js              # Media Library và picker
│   ├── settings.js             # Cấu hình và editor prompt
│   ├── styles.css
│   └── studio.css
├── run.sh
├── run-all.sh
├── HUONG_DAN_SU_DUNG.md
├── TECHSPEC.md
└── NGHIEP_VU.md
```

## Lưu trữ và sao lưu

- Database: `backend/data/app.db`, chứa projects, mappings, settings và prompt override.
- Ảnh: `backend/data/studio/`.
- Phiên Chrome: `backend/data/browser-profile/` mặc định.
- Dữ liệu JSON cũ trong `backend/data/projects/` và `backend/data/mappings/` được migrate một lần, file cũ được giữ lại.
- `.gitignore` loại trừ dữ liệu runtime, log, `.venv`, `node_modules`, cache và file `.env`.

Để sao lưu đầy đủ, dừng ứng dụng/sidecar và Chrome automation trước, rồi sao chép toàn bộ `backend/data/`. Nếu sao lưu khi SQLite còn đang chạy ở WAL mode, dùng cơ chế SQLite backup thay vì chỉ chép riêng `app.db`. API key và phiên đăng nhập cũng thuộc dữ liệu local này.

## Kiểm tra kết nối

```bash
curl http://127.0.0.1:8123/api/health
curl http://127.0.0.1:8123/api/chatgpt/status
```

Health API trả `{"ok":true}` khi FastAPI phản hồi; đây không phải kiểm tra kết nối YouTube/Gemini/Chrome.

## Xử lý lỗi thường gặp

| Hiện tượng | Kiểm tra/cách xử lý |
|---|---|
| Không nối được API | Kiểm tra backend ở `8123`; nếu chạy `run-all.sh`, xem `.logs/backend.log` |
| Có metadata nhưng không có transcript | Đọc `transcript_error`; video có thể tắt CC, không có phụ đề hoặc YouTube chặn IP |
| Không lấy được metadata | Kiểm tra video private/deleted, mạng và phiên bản `yt-dlp` |
| Gemini báo key/quota/model | Kiểm tra key ở Cấu hình, quyền truy cập model và quota tài khoản |
| Không nối được `cg-server` | Kiểm tra Node.js, dependency và `.logs/cg-server.log`; thử chạy sidecar thủ công |
| Không tìm thấy Chrome | Cài Chrome/Chromium hoặc đặt `CHROME_PATH` trỏ tới executable |
| ChatGPT yêu cầu login dù trạng thái có vẻ đã login | Đăng nhập lại; trạng thái sơ bộ dựa trên profile, job mới kiểm tra trang thực tế |
| ChatGPT báo đang bận | Sidecar chỉ nhận một job đang chờ/chạy tại một thời điểm |
| Không copy được ảnh/text | Cấp quyền clipboard hoặc tải file/copy thủ công |

Chi tiết API, biến môi trường, giới hạn và quy trình kiểm tra nằm trong [TECHSPEC.md](TECHSPEC.md) và [NGHIEP_VU.md](NGHIEP_VU.md).
