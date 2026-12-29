# TECHSPEC — YoutubeCreator / YT Inspector

## 1. Phạm vi và nguồn đối chiếu

Đặc tả hiện trạng ứng dụng local phục vụ lấy dữ liệu YouTube, xử lý kịch bản bằng Gemini và tạo ảnh minh họa bằng Gemini/ChatGPT web. Nguồn đối chiếu: `backend/main.py`, `backend/db.py`, `backend/prompts.py`, `backend/cg-server/`, `frontend/` và hai script chạy ở thư mục gốc.

Tài liệu này không coi yêu cầu trong prompt là ràng buộc đã được kiểm chứng tự động. Các quy tắc người dùng và tiêu chí kiểm tra được mô tả trong [NGHIEP_VU.md](NGHIEP_VU.md); hướng dẫn cài đặt ở [README.md](README.md).

## 2. Kiến trúc tổng thể

```mermaid
flowchart LR
    UI[Browser: HTML/CSS/JavaScript] --> API[FastAPI :8123]
    FE[Static server :5173 tùy chọn] --> UI
    API --> YT[YouTube: yt-dlp + transcript API]
    API --> GEM[Gemini API: text + image]
    API --> DB[(SQLite app.db)]
    API --> FILES[File ảnh: data/studio]
    API --> CG[Node sidecar :8224]
    CG --> CHROME[Chrome / Puppeteer :9234]
    CHROME --> GPT[ChatGPT web]
    CG --> FILES
```

- FastAPI phục vụ `/api/*` và mount frontend tại `/` sau các route API.
- Khi frontend chạy ở cổng `5173`, JavaScript gọi `http://127.0.0.1:8123`; ở cổng khác dùng cùng origin.
- Backend cấu hình CORS cho mọi origin, method và header; `allow_credentials=False`.
- Không có lớp xác thực, phân quyền hay phân tách người dùng. Settings và media dùng chung cho instance local.
- Tác vụ Gemini là request đồng bộ. ChatGPT là job nền trong sidecar, frontend polling trạng thái.

## 3. Stack và module

| Thành phần | Công nghệ / trách nhiệm |
|---|---|
| API | FastAPI `>=0.110`, Uvicorn `>=0.29`, Pydantic `>=2.0` |
| Metadata | `yt-dlp>=2024.8.6`, chỉ lấy thông tin, không tải video |
| Transcript | `youtube-transcript-api>=1.0`, có nhánh tương thích API cũ |
| Gemini | `google-genai>=1.0` |
| Database | `sqlite3` trong Python, WAL mode |
| Frontend | HTML, CSS, JavaScript thuần; không có bundler/framework |
| ChatGPT sidecar | Node.js CommonJS, HTTP chuẩn, `puppeteer-core ^23.11.1` |
| Browser automation | Chrome/Chromium cài sẵn, visible browser và profile riêng |

### Backend

- `main.py`: request model, helper, route, tích hợp YouTube/Gemini, prompt builder ảnh, proxy sidecar, media và static frontend.
- `db.py`: khởi tạo schema, đọc/ghi project, merge mapping, settings, prompt override, migrate JSON cũ.
- `prompts.py`: registry prompt, metadata hiển thị, validate, render và lấy override.
- `cg-server/server.js`: HTTP endpoint sidecar, quản lý job trong RAM, ghi ảnh và ảnh debug.
- `cg-server/chatgpt-client.js`: tìm Chrome, connect/launch, đăng nhập, đính kèm ảnh, gửi prompt và lấy ảnh kết quả.

### Frontend

- `app.js`: điều hướng Projects/Workspace/Media/Settings, extract, rewrite, analyze, export, quản lý ảnh đối tượng/cảnh. Chia sẻ trạng thái qua `window.YT`.
- `studio.js`: `window.StudioBoard`, trạng thái node/edge, kéo thả, pan/zoom, tạo board từ cảnh, chạy Gen, lưu board và ảnh chính.
- `library.js`: `window.MediaLibrary`, danh sách ảnh và picker dùng lại ảnh.
- `settings.js`: cấu hình, migrate key localStorage cũ, trạng thái/login ChatGPT và editor prompt.
- `index.html`, `styles.css`, `studio.css`: bố cục console, panel và board.

## 4. Luồng xử lý

### 4.1 Extract video

1. Chuẩn hóa URL/ID bằng `extract_video_id`; dựng URL `watch?v=...`.
2. `yt-dlp` lấy metadata với `skip_download`, `noplaylist`, socket timeout 20 giây, retries 2.
3. Chuẩn hóa metadata: title, channel, duration, views/likes/comments, ngày đăng, description, tags, categories, chapters, thumbnail và thông tin phụ đề. Description cắt tối đa 8.000 ký tự, danh sách subtitle tối đa 60 mục.
4. Lấy transcript theo ngôn ngữ ưu tiên → `vi` → `en` → ngôn ngữ sẵn có; có nhánh direct-fetch dự phòng.
5. Ghép `full_text`, SRT và thống kê. Lỗi transcript được đặt vào `transcript_error`, vẫn trả metadata nếu bước metadata thành công.
6. Frontend gọi lưu project riêng với phần `fetch`.

### 4.2 Rewrite

- Ưu tiên `segments` để giữ mốc start/end của chunk; nếu không có thì dùng `text`.
- Ngưỡng chia chunk là 6.000 ký tự. Chia text theo câu, chia segments theo nhóm; đây là ngưỡng gom đoạn, không phải hard limit cho mọi câu/segment.
- Mode `standard` hoặc `movie`; tone: `keep`, `story`, `funny`, `drama`, `horror`, `formal`; ngôn ngữ: `vi`, `en`, `keep`.
- Movie mode trích mapping từ tối đa 15.000 ký tự đầu; prompt yêu cầu tối đa 12 tên mỗi loại. Mapping được dùng nhất quán cho các chunk, nhưng lỗi trích mapping có thể được xử lý bằng mapping rỗng.
- Sinh từng chunk tuần tự rồi ghép bằng hai dòng xuống. Response có `rewritten_text`, `chunks`, `mapping`, `model_used`, `mode`, `tone`, `llm_calls`, tổng thời gian và stats.
- Frontend tự lưu phần `rewrite`; lưu bảng mapping là thao tác riêng.

### 4.3 Analyze

1. `_split_voice`: tách câu/mệnh đề/từ và cắt cứng khi cần; mỗi đoạn không vượt quá 99 ký tự. Không gọi TTS.
2. Tạo `voice_chunks` gồm `index`, `text`, `chars`, `est_seconds`; thời lượng ước tính bằng số ký tự / 13, không lấy từ audio.
3. Chia text theo ngưỡng 6.000 ký tự để trích entities; gộp theo tên không phân biệt hoa thường và ưu tiên mô tả đầy đủ hơn.
4. Hoàn thiện ngoại hình khi thiếu, dưới 80 ký tự hoặc chứa ít nhất 3 cụm “không rõ”. LLM được yêu cầu giữ chi tiết gốc, phân biệt các nhân vật; server kiểm tra đủ ID, mô tả ít nhất 80 ký tự và không trùng toàn bộ chuỗi chuẩn hóa, tối đa hai lần thử.
5. Ngoại hình được bổ sung có `appearance_generated=true`, có thể kèm `appearance_basis`. Sau bước này, `title`, `personality`, `description` của characters được đặt rỗng để tập trung vào ngoại hình.
6. Gửi từng nhóm tối đa 20 voice cho LLM chọn nhóm `voice_ids`. Server lọc ID hợp lệ, sắp xếp/khử trùng trong mỗi cảnh, ghép `dialogue` từ voice gốc và tính thời lượng.
7. Đối chiếu tên entities của cảnh thành `cast`, có hỗ trợ đại từ ngôi thứ nhất với narrator và khớp tên từng phần.
8. Nếu có `video_id` và mapping, thử tự lưu mapping; thất bại bước này không làm hỏng toàn bộ phân tích.
9. Trả entities, scenes, voice_chunks, stats, log LLM; frontend thêm ID liên kết và tự lưu `analyze`.

Prompt yêu cầu voice liên tiếp, mỗi voice đúng một cảnh và thời lượng khoảng 10–20 giây; server hiện chưa xác minh đầy đủ các điều kiện đó trên toàn bộ kết quả. Thoại được ghép nguyên văn theo ID, còn độ bao phủ và cách nhóm vẫn cần kiểm tra.

### 4.4 Studio và tạo ảnh

Loại node lưu trên board:

| `type` | Ý nghĩa |
|---|---|
| `char` | Mô tả đối tượng, phân biệt `character`, `place`, `object`, narrator theo data |
| `txt` | Ghi chú / nội dung custom |
| `ref` | Ảnh tham chiếu |
| `gen` | Tạo ảnh nhân vật |
| `bg` | Tạo bối cảnh |
| `obj` | Tạo vật phẩm |
| `sc` | Tạo một khung hình phân cảnh |

- Edge truyền `desc` hoặc `image`; card cảnh có cổng thành viên `cast_<i>`, voice, context, layout, custom và ref. Dữ liệu nối dây ghi đè phần tương ứng trong snapshot cảnh.
- Style có `anime`, `realistic`, `3d`, `comic`, `ink`, `reference`; card hỗ trợ các tỷ lệ như `1:1`, `3:4`, `9:16`, `16:9`. Tỷ lệ được đưa vào prompt, không có hậu xử lý ép kích thước.
- API công khai gom ảnh ref, bỏ rỗng/trùng, giữ thứ tự, tối đa 5 ảnh. Style `reference` bắt buộc có ref.
- Với bối cảnh/cảnh nhiều ref ở chế độ reference, ảnh đầu là chuẩn style, các ảnh sau là thành phần. Với nhân vật/vật phẩm, ref style không định nghĩa chủ thể mới.
- Prompt nhân vật/vật phẩm yêu cầu nền trắng dễ tách, không thực hiện tách nền hay bảo đảm alpha trong ảnh kết quả.
- **Gemini:** request đồng bộ; tạo contents từ ảnh và prompt, yêu cầu response TEXT/IMAGE, thử model dự phòng, trả base64 và metadata; thử ghi file vào `studio/`. Lỗi ghi file trong nhánh Gemini đang được bỏ qua nên `file` trong response chưa phải xác nhận file tồn tại.
- **ChatGPT:** FastAPI dựng prompt rồi gửi sidecar; response có `job_id`, frontend poll mỗi 5 giây, dừng chờ sau hơn 8 phút.
- Sinh ảnh thành công cập nhật card và lên lịch lưu board. Gán ảnh chính vào entity/cảnh cần nút lưu tương ứng; người dùng cũng có thể chọn ảnh từ Library.

### 4.5 Vòng đời job ChatGPT

```text
POST generate → queued → running → done
                                └→ error
```

- `jobs` là `Map` trong RAM, chỉ cho một job `queued`/`running`; request mới khi bận trả 409, không có hàng đợi nhiều job.
- Job mở hoặc kết nối Chrome qua remote debugging, vào ChatGPT, kiểm tra đăng nhập, upload từng ref, gửi prompt, đợi ảnh rồi tải bytes trong browser context.
- `GET /status` chỉ suy ra `logged_in` từ thư mục profile có dữ liệu; không bảo đảm session còn hiệu lực.
- Tạo ảnh thành công: ghi file, trả base64/mime/thời gian, đóng Chrome automation. Lỗi: cố chụp ảnh debug và detach browser để có thể kiểm tra. File ref tạm được dọn ở `finally`.
- Sidecar khởi động lại sẽ mất trạng thái job; file ảnh đã ghi vẫn còn. Chưa có cơ chế khôi phục job hoặc tự dọn lịch sử job trong RAM.

## 5. Lưu trữ và contract dữ liệu

### 5.1 SQLite

`backend/data/app.db` được khởi tạo khi import backend. Kết nối ngắn hạn, timeout 30 giây, thử bật WAL và `busy_timeout=10000`; thao tác ghi được khóa bằng lock trong tiến trình Python.

| Bảng | Cột |
|---|---|
| `projects` | `video_id TEXT PRIMARY KEY`, `fetch TEXT`, `rewrite TEXT`, `analyze TEXT`, `studio TEXT`, `updated TEXT` |
| `mappings` | `video_id TEXT PRIMARY KEY`, `mapping TEXT`, `note TEXT`, `updated TEXT` |
| `settings` | `key TEXT PRIMARY KEY`, `value TEXT`, `updated TEXT` |
| `prompts` | `key TEXT PRIMARY KEY`, `template TEXT`, `updated TEXT` |

Các phần dữ liệu lớn được serialize JSON vào TEXT; không có foreign key, bảng media hay bảng job.

- **Project patch:** bỏ qua trường `null`/không gửi; trường có dữ liệu thay thế toàn bộ JSON của phần đó, không deep-merge. Xóa phân tích dùng endpoint riêng.
- **Mapping:** merge từ điển `characters`/`places`; key mới ghi đè key cũ tương ứng, bỏ một key trong request không xóa key cũ.
- **Delete project:** chỉ xóa bản ghi `projects`, không cascade sang mapping, ảnh hoặc browser profile.
- **Migration:** đọc JSON cũ trong `data/projects` và `data/mappings`, `INSERT OR IGNORE`, đặt cờ `_migrated_json_v1`; giữ file cũ. File không đọc được bị bỏ qua.

### 5.2 Các object chính

| Object | Trường chính |
|---|---|
| Project | `video_id`, `fetch`, `rewrite`, `analyze`, `studio`, `updated` |
| Fetch result | `video_id`, `url`, `embed_url`, `info`, `transcript`, `transcript_meta`, `transcript_error`, `full_text`, `srt`, `stats` |
| Segment | `start`, `duration`, `text` |
| Entities | `narrator`, `characters[]`, `places[]`, `objects[]` |
| Character | `name`, `gender`, `age`, `appearance`, các trường mô tả; có thể có cờ thiết kế ngoại hình |
| Scene | `index`, `voice_ids`, `voice_range`, `dialogue`, `summary`, `entities`, `cast`, `interaction`, `layout`, `visual_vi`, `image_prompt`, `est_seconds`, `chars` |
| Voice | `index`, `text`, `chars`, `est_seconds` |
| Studio | `nodes[]` (`id`, `type`, `x`, `y`, `data`), `edges[]` (`id`, `from`, `to`, `kind`), `seq` |
| Media item | `name`, `video_id`, `size`, `mtime`, `url` |

Frontend bổ sung `entity_id`, liên kết cast và `image`/`image_meta` cho đối tượng hoặc cảnh. Ảnh có thể được lưu dưới dạng data URL trong JSON; cùng lúc file ảnh nằm riêng trong media. Điều này có thể làm database/response lớn.

Phân tích lại cố giữ ảnh entity bằng tên chuẩn hóa duy nhất, ảnh cảnh bằng `voice_range` hoặc độ giao nhau tập voice ít nhất 0,5. Đây là đối chiếu gần đúng, không phải versioning dữ liệu.

### 5.3 Media và board

- File ảnh đặt trong `backend/data/studio/`, nhóm project theo tiền tố `{video_id}__...`; không có tiền tố thì `nogroup`.
- Liệt kê `.png`, `.jpg`, `.jpeg`, `.webp`, sort theo mtime mới nhất. Upload chọn extension theo MIME và đặt tên mới.
- `_media_safe_name` loại separator, kiểm tra nằm trong Studio và whitelist extension; file không tồn tại trả 404.
- Upload qua JSON base64/data URL; UI Library xử lý tối đa 10 file mỗi lượt và không gửi video ID, nên thường thuộc nhóm `upload`. API có nhận `video_id` để gắn nhóm.
- Xóa media chỉ unlink file, không đồng bộ xóa data URL/tham chiếu đang nằm trong project/board.
- Board tự lưu debounce 1.200 ms; chỉ serialize nodes/edges/seq, không lưu pan/zoom. Khôi phục board loại edge trỏ tới node không còn tồn tại.
- localStorage lưu tùy chọn giao diện Studio; key Gemini cũ `yt_gem_key` được trang Settings chuyển vào SQLite nếu cấu hình còn trống.

## 6. API công khai

Base URL mặc định: `http://127.0.0.1:8123`. Request body JSON; lỗi FastAPI thường có `detail`. Schema tương tác tại `/docs`, OpenAPI tại `/openapi.json`.

| Method | Path | Input / kết quả chính |
|---|---|---|
| GET | `/api/health` | `{ok:true}` |
| POST | `/api/fetch` | `{url, lang?}` → fetch result |
| POST | `/api/rewrite` | `{text?, segments?, mode?, tone?, out_lang?, model?, api_key?}` → rewrite result |
| POST | `/api/mapping` | `{video_id, mapping, note?}` → ok và thống kê |
| GET | `/api/mapping/{video_id}` | Mapping đã lưu |
| POST | `/api/analyze` | `{text, mapping?, video_id?, model?, api_key?}` → analyze result |
| POST | `/api/studio/generate-character` | Payload ảnh Gemini → base64, mime, model, prompt, file, thời gian |
| GET | `/api/chatgpt/status` | installed, logged_in và thông tin trạng thái |
| POST | `/api/chatgpt/login` | Mở Chrome đăng nhập |
| POST | `/api/chatgpt/generate` | Payload ảnh ChatGPT → `{ok, job_id, prompt_used}` |
| GET | `/api/chatgpt/job/{job_id}` | Job đang chờ/chạy/xong/lỗi; khi xong có base64 và file |
| POST | `/api/projects/save` | `{video_id, fetch?, rewrite?, analyze?, studio?}` → lưu patch |
| GET | `/api/projects` | `{projects, total}`, danh sách rút gọn và sort theo updated |
| GET | `/api/projects/{video_id}` | Toàn bộ project |
| DELETE | `/api/projects/{video_id}` | Xóa bản ghi project |
| POST | `/api/projects/{video_id}/clear-analysis` | Đặt analyze thành NULL |
| GET | `/api/settings` | Cấu hình hiện tại và defaults |
| PUT | `/api/settings` | `{key, value}` → cấu hình mới |
| POST | `/api/settings/test-key` | `{api_key?}` → list một số model, không gọi sinh nội dung |
| GET | `/api/prompts` | Registry, mặc định, override, groups |
| PUT | `/api/prompts/{key}` | `{template}` → lưu override |
| POST | `/api/prompts/{key}/reset` | Xóa override, trả template mặc định |
| GET | `/api/media` | `{items, total, total_size}` |
| GET | `/api/media/file/{name}` | File ảnh |
| DELETE | `/api/media/{name}` | Xóa file ảnh |
| POST | `/api/media/upload` | `{image, filename?, video_id?}` → `{ok, name, url, size}` |

### Payload ảnh

Hai endpoint tạo ảnh nhận `video_id?`, `character` (dùng cả khi kind là background/object), `scene`, `kind`, `style`, `aspect`, `extra_prompt`, `ref_image?`, `ref_images?`, `ref_labels?`.

- `kind`: `character`, `background`, `object`, `scene`.
- Ngoài scene: cần ít nhất một trong name/appearance/description.
- Scene: cần nội dung summary/interaction/dialogue/layout/custom_direction hoặc cast.
- Chỉ nhánh Gemini nhận thêm `model?`, `api_key?`.
- `ref_labels` được căn theo thứ tự ref để prompt nhận diện ảnh đính kèm.

Ví dụ gọi lưu kết quả của một client tích hợp:

```json
{
  "video_id": "demo_project",
  "studio": {"nodes": [], "edges": [], "seq": 1}
}
```

API chấp nhận ID nội bộ 1–64 ký tự theo regex `[\w-]`; URL/ID đầu vào extract có logic nhận diện YouTube riêng. UI mở project dựa trên `fetch`, nên client tích hợp nên tạo phần fetch trước khi mong mở đầy đủ Workspace.

### Mã lỗi chính

| Mã | Tình huống |
|---|---|
| 400 | URL/nội dung/key thiếu, ID/kind/ref/prompt/settings không hợp lệ |
| 404 | Project, mapping, media hoặc job không tồn tại |
| 409 | Sidecar ChatGPT đang có job chờ/chạy |
| 422 | Pydantic validation hoặc không lấy được metadata YouTube |
| 500 | Thiếu SDK, lỗi ghi/xóa file hoặc lỗi sidecar nội bộ |
| 502 | Lỗi Gemini, JSON LLM không xử lý được hoặc không nối được sidecar |

Transcript lỗi trong `/api/fetch` thường nằm trong response thành công thay vì làm toàn request trả 422. `/api/chatgpt/status` có thể trả thành công với `installed:false` khi sidecar không phản hồi.

### API sidecar nội bộ

`GET /status`, `POST /login`, `POST /generate`, `GET /job/:id`. `/generate` nhận prompt đã dựng, ref base64 và video ID. Sidecar giới hạn body khoảng 48 MiB theo độ dài chuỗi và lấy tối đa 6 ref; API FastAPI phía trước vẫn áp dụng giới hạn 5 ref. Client giao diện dùng API FastAPI thay vì gọi sidecar trực tiếp.

## 7. Gemini và prompt registry

### Key và model

- API key: request → `settings.gemini_api_key` → `GEMINI_API_KEY`.
- Model: model explicit → settings tương ứng → danh sách fallback, bỏ trùng.
- Text fallback hiện có: `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`, `gemini-2.5-flash`, `gemini-2.0-flash`.
- Image fallback: `gemini-2.5-flash-image`, `gemini-2.0-flash-preview-image-generation`.
- Text config: temperature 0,8, max output 8.192 token; JSON: temperature 0,3, max output 8.192, MIME JSON.
- Text generation dừng sớm với lỗi auth/quota. Image generation thử model tiếp theo khi quota/429, dừng sớm với một số lỗi key/quyền/argument.
- JSON parser bỏ fence, thử lấy block JSON cân bằng ngoặc, xử lý dấu phẩy thừa/ký tự điều khiển. JSON không parse được được gọi lại tối đa hai lần trong helper retry.
- `llm_calls` ghi step, model, seconds, số ký tự vào/ra, trạng thái; không phải báo cáo token hay chi phí tiền.

Tên model là cấu hình trong mã nguồn, không cam kết provider luôn cung cấp hoặc tài khoản luôn có quyền sử dụng.

### Registry prompt

14 key chia ba nhóm:

- Rewrite: `rewrite_base`, `rewrite_movie_addon`, `mapping_extract`.
- Analyze: `entity_extract`, `scene_group`, `appearance_design`.
- Image: `img_character`, `img_character_ref`, `img_background`, `img_background_ref`, `img_object`, `img_object_ref`, `img_scene`, `chatgpt_wrap`.

Template dùng `string.Template` với `$variable`, tránh xung đột JSON. Override trong SQLite có ưu tiên hơn template code. API từ chối key chưa đăng ký, template rỗng và một số lỗi cú pháp `$`; không bắt buộc giữ tất cả biến hoặc JSON schema trong prompt. Biến khai báo được điền rỗng nếu thiếu giá trị; placeholder không biết có thể còn nguyên do `safe_substitute`.

Khi bổ sung prompt: khai báo key/nhóm/mô tả/variables/template trong `PROMPT_DEFS`, gọi `_prompts.render(...)` ở nơi sử dụng. API và editor tự nhận entry mới. Đổi prompt ảnh hưởng lần chạy sau, không cập nhật ngược dữ liệu đã lưu.

## 8. Cấu hình và vận hành

### Settings trong SQLite

| Key | Mặc định | Ý nghĩa |
|---|---|---|
| `gemini_api_key` | rỗng | Key dùng chung |
| `text_model` | rỗng | Auto fallback cho rewrite/analyze |
| `image_model` | rỗng | Auto fallback cho ảnh Gemini |
| `studio_engine` | `gemini` | Engine cho card Gen mới |
| `transcript_lang` | rỗng | Ngôn ngữ phụ đề ưu tiên |

API chỉ whitelist key, chưa validate enum của value. Giao diện lưu từng trường bằng từng request PUT, không phải một transaction cho toàn form. Endpoint test-key dùng key request hoặc SQLite, không fallback env như helper sinh nội dung.

### Biến môi trường

| Biến | Mặc định | Thành phần đọc |
|---|---|---|
| `GEMINI_API_KEY` | rỗng | FastAPI |
| `CG_PORT` | `8224` | FastAPI proxy và Node sidecar |
| `CHATGPT_URL` | `https://chatgpt.com/` | Browser client |
| `CHATGPT_PORT` | `9234` | Cổng remote debugging Chrome |
| `CHATGPT_PROFILE_DIR` | `backend/data/browser-profile` | Browser client |
| `CHATGPT_GENERATE_TIMEOUT` | `420000` ms | Chờ ảnh ChatGPT |
| `CHROME_PATH` | tự tìm executable macOS/Linux | Browser client |

Script dùng backend `8123`; `run-all.sh` dùng frontend `5173` và giá trị sidecar `8224` trong script. Nếu đổi cổng, cần đồng bộ cấu hình/script/frontend tương ứng; không có cơ chế tự cấu hình base URL tổng quát. Không có dotenv loader.

### Khởi động, log và backup

- `run.sh`: tạo venv/cài Python deps, chạy sidecar nếu có Node, Uvicorn reload; log sidecar tại `.logs/cg-server.log`.
- `run-all.sh`: dọn ba cổng, chạy backend/static frontend/sidecar nền, health check, mở trình duyệt macOS và stream backend log. Log: `.logs/backend.log`, `.logs/client.log`, `.logs/cg-server.log`.
- Health chỉ kiểm tra API sống; runtime log trên UI hiển thị các thao tác và thời gian LLM.
- Sao lưu khi đã dừng process và browser: toàn bộ `backend/data/`; nếu live backup SQLite, dùng SQLite backup API để lấy snapshot nhất quán. Không chỉ sao chép `app.db` khi WAL còn hoạt động.
- Khôi phục: dừng ứng dụng, thay dữ liệu từ bản sao lưu, khởi động lại, kiểm tra Projects/Media/Settings. Job ChatGPT trong RAM không khôi phục.

## 9. Giới hạn hiện trạng và kiểm tra kỹ thuật

- Chưa có bộ test tự động/CI trong cây mã nguồn đang khảo sát. Chưa có versioning project, optimistic locking, pagination hay tìm kiếm server-side.
- Request Gemini dài không có progress streaming/hủy tác vụ hoặc durable background queue. Nhiều client sửa cùng phần JSON có thể ghi đè nhau.
- UI có chốt kiểm tra project đích khi lưu/gán ảnh và một số luồng phân tích, nhưng không có isolation nhiều người dùng.
- `GET /api/settings` trả cả key cho frontend, key lưu plaintext trong SQLite; browser profile giữ phiên đăng nhập. Thiết kế phục vụ chạy local trên loopback như script hiện tại.
- ChatGPT automation phụ thuộc DOM/selector của dịch vụ web, session, quyền tài khoản và timeout; trạng thái profile chỉ là chỉ báo ban đầu.
- File ảnh và JSON trong DB có vòng đời độc lập; hiện không có garbage collection hay cascade đồng bộ.
- Prompt rewrite yêu cầu giữ nội dung và độ dài ±20%, prompt phân cảnh yêu cầu bao phủ voice, nhưng chưa có validator ngữ nghĩa/độ bao phủ toàn cục.
- Chưa có audio synthesis, timeline dựng phim, render video hoặc upload YouTube.

Kiểm tra sau thay đổi: health + Swagger; extract có/không có phụ đề; rewrite hai mode; phân tích và mở lại project; Gen Gemini/ChatGPT; lưu ảnh entity/cảnh; reload board; upload/download/delete media; save/reset prompt và khởi động lại. Các tình huống cùng kết quả kỳ vọng được liệt kê trong [NGHIEP_VU.md](NGHIEP_VU.md#10-kịch-bản-kiểm-tra-nghiệp-vụ).
