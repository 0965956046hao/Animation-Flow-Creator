"""
YouTube Inspector API
- POST /api/fetch { url, lang } -> full video info + transcript
- POST /api/rewrite { text|segments, mode, tone, out_lang, model, api_key } -> Gemini rewrite
- GET  /api/health
Uses yt-dlp for metadata, youtube-transcript-api for transcript, Gemini for rewrite.
"""
import re
import traceback
from typing import Optional, List, Dict, Any
from urllib.parse import urlparse, parse_qs

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
import yt_dlp

from pathlib import Path

# ---------- App ----------
app = FastAPI(title="YT Inspector API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

FRONTEND_DIR = Path(__file__).parent.parent / "frontend"

# ---------- SQLite storage (thay file JSON; assets/media vẫn lưu file) ----------
try:
    from backend import db as _db
except ImportError:
    import db as _db
_db.init_db()

# Registry prompt LLM/ảnh (template sửa ở tab Prompt — trang Cấu hình)
try:
    from backend import prompts as _prompts
except ImportError:
    import prompts as _prompts

# ---------- Models ----------
class FetchRequest(BaseModel):
    url: str
    lang: Optional[str] = None  # e.g. "vi", "en". None = auto best


class TranscriptSegment(BaseModel):
    start: float
    duration: float
    text: str


# ---------- Helpers ----------
VIDEO_ID_RE = [
    r"(?:v=|/v/|youtu\.be/|/shorts/|/embed/|/live/)([A-Za-z0-9_-]{11})",
    r"^([A-Za-z0-9_-]{11})$",
]

def extract_video_id(url_or_id: str) -> Optional[str]:
    s = (url_or_id or "").strip()
    if not s:
        return None
    # direct id
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", s):
        return s
    # url parse
    try:
        u = urlparse(s)
        if "youtu.be" in u.netloc:
            cand = u.path.strip("/").split("/")[0]
            if len(cand) >= 11:
                return cand[:11]
        qs = parse_qs(u.query)
        if "v" in qs and qs["v"]:
            return qs["v"][0][:11] if len(qs["v"][0]) >= 11 else qs["v"][0]
    except Exception:
        pass
    for pat in VIDEO_ID_RE:
        m = re.search(pat, s)
        if m:
            return m.group(1)
    return None


def fetch_info_yt_dlp(video_url: str) -> Dict[str, Any]:
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
        "socket_timeout": 20,
        "retries": 2,
        "extractor_args": {"youtube": {"player_client": ["android", "web"]}},
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(video_url, download=False)
    if info is None:
        raise ValueError("Không lấy được info (yt-dlp trả về None). Video có thể private/deleted.")
    return info


def normalize_info(info: Dict[str, Any]) -> Dict[str, Any]:
    chapters = []
    for c in (info.get("chapters") or []):
        chapters.append({
            "title": c.get("title"),
            "start": c.get("start_time"),
            "end": c.get("end_time"),
        })
    subtitles = []
    # info['subtitles'] = {lang: [{ext, url...}]}, automatic_captions similar
    for key in ("subtitles", "automatic_captions"):
        langs = info.get(key) or {}
        for lang, tracks in langs.items():
            subtitles.append({"lang": lang, "kind": "manual" if key == "subtitles" else "auto", "count": len(tracks or [])})
    # thumbnails: pick best
    thumbs = info.get("thumbnails") or []
    thumbnail = info.get("thumbnail")
    if thumbs:
        # last usually highest res
        thumbnail = thumbs[-1].get("url", thumbnail)

    heatmap = info.get("heatmap")  # yt-dlp sometimes has
    return {
        "id": info.get("id"),
        "title": info.get("title"),
        "channel": info.get("channel") or info.get("uploader"),
        "channel_id": info.get("channel_id"),
        "uploader": info.get("uploader"),
        "uploader_url": info.get("uploader_url"),
        "duration": info.get("duration"),
        "duration_string": info.get("duration_string"),
        "view_count": info.get("view_count"),
        "like_count": info.get("like_count"),
        "comment_count": info.get("comment_count"),
        "upload_date": info.get("upload_date"),  # YYYYMMDD
        "description": (info.get("description") or "")[:8000],
        "description_full_len": len(info.get("description") or ""),
        "tags": info.get("tags") or [],
        "categories": info.get("categories") or [],
        "thumbnail": thumbnail,
        "webpage_url": info.get("webpage_url"),
        "is_live": info.get("is_live"),
        "was_live": info.get("was_live"),
        "chapters": chapters,
        "subtitle_langs": subtitles[:60],
        "formats_note": f"{len(info.get('formats') or [])} formats available",
    }


def fetch_transcript(video_id: str, prefer_lang: Optional[str] = None):
    """
    Returns (segments: [{start,duration,text}], meta: {lang, is_generated, langs_available})
    Compatible with youtube-transcript-api >=1.0 and older.
    """
    try:
        from youtube_transcript_api import YouTubeTranscriptApi
    except ImportError as e:
        raise HTTPException(status_code=500, detail=f"Chưa cài youtube-transcript-api: {e}")

    langs_available: List[Dict[str, Any]] = []
    # --- list transcripts (new API: YouTubeTranscriptApi().list / old: .list_transcripts) ---
    transcript_list = None
    list_error = None
    try:
        # new API (>=1.0): instance method .list()
        if hasattr(YouTubeTranscriptApi, "list_transcripts"):
            # old API
            transcript_list = YouTubeTranscriptApi.list_transcripts(video_id)
            # build langs_available
            try:
                for t in transcript_list:
                    langs_available.append({
                        "lang": getattr(t, "language_code", "?"),
                        "name": getattr(t, "language", "?"),
                        "generated": getattr(t, "is_generated", False),
                    })
            except Exception:
                pass
        else:
            api = YouTubeTranscriptApi()
            transcript_list = api.list(video_id)
            try:
                for t in transcript_list:
                    langs_available.append({
                        "lang": getattr(t, "language_code", getattr(t, "lang", "?")),
                        "name": getattr(t, "language", "?"),
                        "generated": getattr(t, "is_generated", False),
                    })
            except Exception:
                pass
    except Exception as e:
        list_error = str(e)
        transcript_list = None

    # --- try fetch ---
    # order: prefer_lang -> vi -> en -> first available
    candidates: List[str] = []
    if prefer_lang:
        candidates.append(prefer_lang)
    for l in ("vi", "en"):
        if l not in candidates:
            candidates.append(l)

    last_err = None

    def _to_segments(raw) -> List[Dict[str, Any]]:
        segs = []
        for r in raw:
            if isinstance(r, dict):
                segs.append({
                    "start": float(r.get("start", 0)),
                    "duration": float(r.get("duration", 0)),
                    "text": (r.get("text") or "").strip(),
                })
            else:
                # FetchedTranscriptSnippet object
                segs.append({
                    "start": float(getattr(r, "start", 0)),
                    "duration": float(getattr(r, "duration", 0)),
                    "text": (getattr(r, "text", "") or "").strip(),
                })
        return segs

    # 1) try with transcript_list if we have it
    if transcript_list is not None:
        # try preferred langs first
        tried = []
        try:
            # build language list for find_transcript
            langs_to_try = candidates.copy()
            # also add all available to fallback
            for l in langs_available:
                if l["lang"] not in langs_to_try:
                    langs_to_try.append(l["lang"])
            # find_transcript exists on old TranscriptList; new one has find_transcript too? handle both
            t = None
            errors = []
            for lg in langs_to_try:
                try:
                    if hasattr(transcript_list, "find_transcript"):
                        t = transcript_list.find_transcript([lg])
                    elif hasattr(transcript_list, "find_generated_transcript"):
                        # shouldn't happen
                        continue
                    else:
                        t = None
                    if t is not None:
                        break
                except Exception as e:
                    errors.append(str(e))
                    continue
            if t is None:
                # fallback: find_generated_transcript for candidates
                for lg in langs_to_try:
                    try:
                        if hasattr(transcript_list, "find_generated_transcript"):
                            t = transcript_list.find_generated_transcript([lg])
                            if t is not None:
                                break
                    except Exception:
                        continue
            if t is None:
                # last resort: first transcript (old API iterable / new API?)
                try:
                    # TranscriptList is iterable
                    first = next(iter(transcript_list))
                    t = first
                except Exception:
                    t = None
            if t is not None:
                raw = t.fetch()
                segs = _to_segments(raw)
                meta_lang = getattr(t, "language_code", getattr(t, "language", "unknown"))
                return segs, {
                    "lang": meta_lang,
                    "is_generated": bool(getattr(t, "is_generated", False)),
                    "langs_available": langs_available,
                }
            last_err = "; ".join(errors) if errors else "no transcript found in list"
        except Exception as e:
            last_err = str(e)

    # 2) direct fetch (new API: api.fetch(video_id, languages=[...]) / old: get_transcript)
    try:
        from youtube_transcript_api import YouTubeTranscriptApi as YTA
        raw = None
        used_lang = None
        if hasattr(YTA, "get_transcript"):
            # old static API
            for lg in candidates:
                try:
                    raw = YTA.get_transcript(video_id, languages=[lg])
                    used_lang = lg
                    break
                except Exception as e:
                    last_err = str(e)
                    continue
            if raw is None:
                # try without lang filter
                raw = YTA.get_transcript(video_id)
                used_lang = "auto"
        else:
            api = YTA()
            for lg in candidates:
                try:
                    fetched = api.fetch(video_id, languages=[lg])
                    # fetched is FetchedTranscript object (iterable of snippets)
                    raw = list(fetched) if not isinstance(fetched, list) else fetched
                    # try to get language attr
                    used_lang = getattr(fetched, "language_code", lg)
                    break
                except Exception as e:
                    last_err = str(e)
                    continue
            if raw is None:
                fetched = api.fetch(video_id)
                raw = list(fetched) if not isinstance(fetched, list) else fetched
                used_lang = getattr(fetched, "language_code", "auto")
        segs = _to_segments(raw)
        return segs, {"lang": used_lang, "is_generated": False, "langs_available": langs_available}
    except Exception as e:
        msg = str(e)
        # common: no transcript / IP blocked / disabled
        detail = msg or (last_err or list_error or "unknown")
        raise HTTPException(
            status_code=422,
            detail=f"Không lấy được transcript: {detail}. Gợi ý: video không có phụ đề / tắt CC, hoặc YouTube chặn IP.",
        )


def build_full_text(segments: List[Dict[str, Any]]) -> str:
    return " ".join(s["text"] for s in segments if s.get("text")).strip()


def build_srt(segments: List[Dict[str, Any]]) -> str:
    def fmt(t: float) -> str:
        h = int(t // 3600); m = int((t % 3600) // 60); s = int(t % 60); ms = int((t % 1) * 1000)
        return f"{h:02}:{m:02}:{s:02},{ms:03}"
    out = []
    for i, sg in enumerate(segments, 1):
        out.append(str(i))
        out.append(f"{fmt(sg['start'])} --> {fmt(sg['start']+sg['duration'])}")
        out.append(sg["text"])
        out.append("")
    return "\n".join(out)


# ---------- Gemini rewrite ----------
import json as _json
import os as _os

try:
    from google import genai as _genai
    from google.genai import types as _genai_types
except ImportError:
    _genai = None
    _genai_types = None


class RewriteRequest(BaseModel):
    text: str = ""                                  # full text (bắt buộc nếu không có segments)
    segments: Optional[List[Dict[str, Any]]] = None  # [{start,duration,text}] -> giữ mốc thời gian
    mode: str = "standard"                          # standard | movie
    tone: str = "keep"                              # keep | story | funny | drama | horror | formal
    out_lang: str = "vi"                            # vi | en | keep
    model: Optional[str] = None
    api_key: Optional[str] = None                   # fallback: env GEMINI_API_KEY


GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite"
GEMINI_FALLBACKS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash"]
REWRITE_CHUNK_CHARS = 6000

TONES = {
    "keep": "giữ đúng giọng điệu của bản gốc",
    "story": "giọng kể chuyện cuốn hút, lôi cuốn người nghe",
    "funny": "hài hước, dí dỏm nhưng không lố",
    "drama": "giật gân, kịch tính như phim",
    "horror": "giọng kinh dị, rùng rợn, ám ảnh (vẫn giữ đúng sự kiện gốc, không bịa thêm chi tiết máu me)",
    "formal": "trang trọng, mạch lạc như phim tài liệu",
}

LANG_LABELS = {"vi": "tiếng Việt", "en": "tiếng Anh"}


def _gemini_client(api_key: Optional[str]):
    if _genai is None:
        raise HTTPException(status_code=500, detail="Chưa cài thư viện google-genai. Chạy: pip install -r backend/requirements.txt")
    key = (api_key or "").strip()
    if not key:
        try:
            key = (_db.settings_all().get("gemini_api_key") or "").strip()
        except Exception:
            key = ""
    if not key:
        key = _os.environ.get("GEMINI_API_KEY", "").strip()
    if not key:
        raise HTTPException(
            status_code=400,
            detail="Thiếu Gemini API key. Vào trang Cấu hình (⚙) để nhập key, hoặc set env GEMINI_API_KEY. Lấy key miễn phí tại https://aistudio.google.com/apikey",
        )
    return _genai.Client(api_key=key)


def _pick_models(explicit: Optional[str], fallbacks: List[str], setting_key: str) -> List[str]:
    """Ưu tiên: model chọn trực tiếp > model mặc định ở Cấu hình > fallback code."""
    models = []
    if (explicit or "").strip():
        models.append(explicit.strip())
    try:
        cfg = (_db.settings_all().get(setting_key) or "").strip()
    except Exception:
        cfg = ""
    if cfg and cfg not in models:
        models.append(cfg)
    for m in fallbacks:
        if m not in models:
            models.append(m)
    return models


def _gen_config():
    try:
        if _genai_types is not None:
            return _genai_types.GenerateContentConfig(temperature=0.8, max_output_tokens=8192)
    except Exception:
        pass
    return None


def _gen_json_config():
    """Config cho các call cần JSON: ép model trả JSON chuẩn + temperature thấp cho ổn định."""
    try:
        if _genai_types is not None:
            return _genai_types.GenerateContentConfig(
                temperature=0.3, max_output_tokens=8192,
                response_mime_type="application/json")
    except Exception:
        pass
    return None


def _gemini_generate(client, models: List[str], prompt: str, json_mode: bool = False):
    """Thử từng model cho tới khi thành công. Lỗi auth/quota thì fail fast."""
    last = "unknown"
    for m in models:
        try:
            cfg = _gen_json_config() if json_mode else _gen_config()
            if cfg is not None:
                resp = client.models.generate_content(model=m, contents=prompt, config=cfg)
            else:
                resp = client.models.generate_content(model=m, contents=prompt)
            t = (getattr(resp, "text", "") or "").strip()
            if t:
                return t, m
            last = f"{m}: empty response"
        except Exception as e:
            last = f"{m}: {e}"
            msg = str(e).lower()
            if any(k in msg for k in ("api key", "api_key", "invalid key", "permission", "unauthorized",
                                      "quota", "resource_exhausted", "429", "expired")):
                raise HTTPException(status_code=502, detail=f"Gemini lỗi key/quota: {e}")
    raise HTTPException(status_code=502, detail=f"Gemini lỗi (đã thử {models}): {last}")


def _timed_generate(client, models: List[str], prompt: str, calls_log: list, step: str,
                    json_mode: bool = False):
    """Gọi Gemini + đo thời gian, ghi 1 dòng vào calls_log để hiện ở RUNTIME LOG."""
    import time as _time
    t0 = _time.perf_counter()
    rec = {"seq": len(calls_log) + 1, "step": step, "model": "", "seconds": 0.0,
           "in_chars": len(prompt), "out_chars": 0, "ok": False}
    try:
        text, used = _gemini_generate(client, models, prompt, json_mode=json_mode)
        rec.update(model=used, seconds=round(_time.perf_counter() - t0, 2),
                   out_chars=len(text), ok=True)
        calls_log.append(rec)
        return text, used
    except Exception as e:
        rec.update(seconds=round(_time.perf_counter() - t0, 2), error=str(e)[:300])
        calls_log.append(rec)
        raise


def _split_sentences(text: str) -> List[str]:
    parts = re.split(r"(?<=[.!?…\"”])\s+", text.strip())
    return [p for p in (s.strip() for s in parts) if p]


def _chunk_text(text: str, max_chars: int = REWRITE_CHUNK_CHARS) -> List[str]:
    sents, chunks, buf = _split_sentences(text), [], ""
    for s in sents:
        if buf and len(buf) + len(s) + 1 > max_chars:
            chunks.append(buf)
            buf = s
        else:
            buf = (buf + " " + s).strip()
    if buf:
        chunks.append(buf)
    return chunks


def _chunk_segments(segments: List[Dict[str, Any]], max_chars: int = REWRITE_CHUNK_CHARS):
    """Gộp segments thành chunk, giữ start/end để dựng lại timestamp."""
    chunks, buf, n = [], [], 0
    for s in segments:
        t = (s.get("text") or "").strip()
        if not t:
            continue
        buf.append(s)
        n += len(t) + 1
        if n >= max_chars:
            chunks.append(buf)
            buf, n = [], 0
    if buf:
        chunks.append(buf)
    out = []
    for grp in chunks:
        txt = " ".join(g.get("text", "").strip() for g in grp)
        out.append({"start": float(grp[0].get("start", 0)),
                    "end": float(grp[-1].get("start", 0)) + float(grp[-1].get("duration", 0)),
                    "text": txt})
    return out


def _rewrite_prompt(chunk_text: str, mode: str, tone: str, out_lang: str,
                    mapping: Optional[Dict[str, Dict[str, str]]] = None) -> str:
    # Template sửa ở tab Prompt (Cấu hình) — key rewrite_base / rewrite_movie_addon
    lang_label = LANG_LABELS.get(out_lang, "ngôn ngữ của văn bản gốc")
    tone_label = TONES.get(tone, TONES["keep"])
    movie_block = ""
    if mode == "movie" and mapping:
        chars = mapping.get("characters") or {}
        places = mapping.get("places") or {}
        movie_block = _prompts.render("rewrite_movie_addon", {
            "characters_json": _json.dumps(chars, ensure_ascii=False),
            "places_json": _json.dumps(places, ensure_ascii=False),
        })
    base = _prompts.render("rewrite_base", {
        "lang_label": lang_label, "tone_label": tone_label, "movie_block": movie_block,
    })
    return base + "\nĐOẠN GỐC:\n" + chunk_text


def _extract_movie_mapping(client, models: List[str], sample: str, out_lang: str,
                           calls_log: list = None) -> Dict[str, Dict[str, str]]:
    lang_label = LANG_LABELS.get(out_lang, "ngôn ngữ của văn bản gốc")
    prompt = _prompts.render("mapping_extract", {
        "lang_label": lang_label, "sample": sample[:15000],
    })
    if calls_log is not None:
        try:
            data, _ = _generate_json_retry(client, models, prompt, calls_log, "mapping")
        except Exception:
            return {"characters": {}, "places": {}}
    else:
        try:
            raw, _ = _gemini_generate(client, models, prompt, json_mode=True)
            data = _parse_json(raw)
        except Exception:
            return {"characters": {}, "places": {}}
    try:
        return {"characters": dict(data.get("characters") or {}),
                "places": dict(data.get("places") or {})}
    except Exception:
        return {"characters": {}, "places": {}}


# ---------- Routes ----------
@app.get("/api/health")
def health():
    return {"ok": True}


@app.post("/api/fetch")
def fetch_video(payload: FetchRequest):
    url = (payload.url or "").strip()
    if not url:
        raise HTTPException(status_code=400, detail="Thiếu URL YouTube.")
    video_id = extract_video_id(url)
    if not video_id:
        raise HTTPException(status_code=400, detail="URL không hợp lệ. Dán link youtube.com/watch?v=... / youtu.be/... / shorts/...")
    canonical = f"https://www.youtube.com/watch?v={video_id}"

    # 1) info
    try:
        raw_info = fetch_info_yt_dlp(canonical)
        info = normalize_info(raw_info)
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=422, detail=f"Không lấy được info video: {e}")

    # 2) transcript (không fail cả request nếu transcript lỗi? — nhưng user cần transcript nên trả kèm lỗi rõ)
    segments: List[Dict[str, Any]] = []
    transcript_meta: Dict[str, Any] = {}
    transcript_error: Optional[str] = None
    try:
        segments, transcript_meta = fetch_transcript(video_id, payload.lang)
    except HTTPException as e:
        transcript_error = e.detail if isinstance(e.detail, str) else str(e.detail)
    except Exception as e:
        transcript_error = str(e)

    full_text = build_full_text(segments)
    words = len(full_text.split()) if full_text else 0
    duration = info.get("duration") or 0
    wpm = round(words / (duration / 60), 1) if duration and words else 0

    return {
        "video_id": video_id,
        "url": canonical,
        "embed_url": f"https://www.youtube.com/embed/{video_id}",
        "info": info,
        "transcript": segments,
        "transcript_meta": transcript_meta,
        "transcript_error": transcript_error,
        "full_text": full_text,
        "srt": build_srt(segments) if segments else "",
        "stats": {
            "segments": len(segments),
            "chars": len(full_text),
            "words": words,
            "wpm": wpm,
        },
    }


@app.post("/api/rewrite")
def rewrite_script(payload: RewriteRequest):
    """
    Viết lại kịch bản bằng Gemini:
    - mode=standard: giữ đúng nội dung, chỉ đổi câu từ/giọng điệu.
    - mode=movie: + đổi tên nhân vật & địa danh nhất quán toàn video.
    Video dài -> tự chia chunk, viết từng chunk rồi ghép lại.
    """
    client = _gemini_client(payload.api_key)
    models = _pick_models(payload.model, GEMINI_FALLBACKS, "text_model")

    mode = payload.mode if payload.mode in ("standard", "movie") else "standard"
    tone = payload.tone if payload.tone in TONES else "keep"
    out_lang = payload.out_lang if payload.out_lang in ("vi", "en", "keep") else "vi"

    # chuẩn bị chunk (ưu tiên segments để giữ timestamp)
    chunks_in = []
    if payload.segments:
        chunks_in = _chunk_segments(payload.segments)
    if not chunks_in:
        text = (payload.text or "").strip()
        if not text:
            raise HTTPException(status_code=400, detail="Thiếu nội dung: cần text hoặc segments.")
        chunks_in = [{"start": 0.0, "end": 0.0, "text": c} for c in _chunk_text(text)]
    if not chunks_in:
        raise HTTPException(status_code=400, detail="Nội dung rỗng, không có gì để viết lại.")

    full_src = " ".join(c["text"] for c in chunks_in)
    llm_calls: list = []

    # movie mode: bước 1 — lập bảng đổi tên từ mẫu đầu video
    mapping: Dict[str, Dict[str, str]] = {"characters": {}, "places": {}}
    if mode == "movie":
        try:
            mapping = _extract_movie_mapping(client, models, full_src, out_lang, llm_calls)
        except HTTPException:
            raise
        except Exception as e:
            traceback.print_exc()
            mapping = {"characters": {}, "places": {}, "warning": str(e)}

    # bước 2 — viết lại từng chunk
    chunks_out = []
    n_chunks = len(chunks_in)
    for i, c in enumerate(chunks_in, 1):
        prompt = _rewrite_prompt(c["text"], mode, tone, out_lang, mapping if mode == "movie" else None)
        try:
            new_text, used = _timed_generate(client, models, prompt, llm_calls, f"rewrite chunk {i}/{n_chunks}")
        except HTTPException:
            raise
        except Exception as e:
            traceback.print_exc()
            raise HTTPException(status_code=502, detail=f"Gemini lỗi khi viết chunk: {e}")
        chunks_out.append({"start": c["start"], "end": c["end"], "text": new_text})

    rewritten = "\n\n".join(c["text"] for c in chunks_out).strip()
    in_chars = len(full_src)
    return {
        "rewritten_text": rewritten,
        "chunks": chunks_out,
        "mapping": mapping,
        "model_used": used,
        "mode": mode,
        "tone": tone,
        "llm_calls": llm_calls,
        "llm_total_seconds": round(sum(c.get("seconds", 0) for c in llm_calls), 2),
        "stats": {
            "chunks": len(chunks_out),
            "in_chars": in_chars,
            "out_chars": len(rewritten),
            "in_words": len(full_src.split()),
            "out_words": len(rewritten.split()),
        },
    }


class MappingSave(BaseModel):
    video_id: str
    mapping: Dict[str, Any] = {}   # {"characters": {old: new}, "places": {old: new}}
    note: str = ""


class AnalyzeRequest(BaseModel):
    text: str = ""                  # kịch bản cần phân tích (bản viết lại hoặc gốc)
    mapping: Optional[Dict[str, Any]] = None
    video_id: Optional[str] = None  # có -> tự lưu mapping kèm theo
    model: Optional[str] = None
    api_key: Optional[str] = None


ANALYZE_CHUNK_CHARS = 6000   # cho trích xuất nhân vật
SCENE_VOICE_PER_CALL = 20    # số đoạn voice gửi cho Gemini mỗi lần phân cảnh (~8-10 cảnh)
VI_CHARS_PER_SEC = 13.0      # ước lượng độ dài voice tiếng Việt


def _extract_json_block(text: str):
    """Cắt khối JSON ngoài cùng (cân bằng ngoặc, tôn trọng string) cho cả { } và [ ]."""
    for opener, closer in (("{", "}"), ("[", "]")):
        s = text.find(opener)
        if s < 0:
            continue
        depth, end = 0, -1
        in_str, esc = False, False
        for i in range(s, len(text)):
            ch = text[i]
            if in_str:
                if esc:
                    esc = False
                elif ch == "\\":
                    esc = True
                elif ch == '"':
                    in_str = False
            else:
                if ch == '"':
                    in_str = True
                elif ch == opener:
                    depth += 1
                elif ch == closer:
                    depth -= 1
                    if depth == 0:
                        end = i + 1
                        break
        if end > s:
            return text[s:end]
    return None


def _parse_json(raw: str):
    """Parse JSON trả về từ Gemini, chịu lỗi: fence markdown, chữ giải thích kèm,
    dấu phẩy thừa, ký tự điều khiển."""
    text = re.sub(r"```(?:json)?", "", (raw or ""),
                  flags=re.IGNORECASE).replace("```", "").strip()
    candidates = [text]
    block = _extract_json_block(text)
    if block and block != text:
        candidates.append(block)
    last_err = None
    for cand in candidates:
        fixed = re.sub(r",\s*([}\]])", r"\1", cand)  # dấu phẩy thừa trước } ]
        fixed = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", fixed)  # ký tự điều khiển
        for attempt in (fixed, cand):
            try:
                return _json.loads(attempt, strict=False)
            except Exception as e:
                last_err = e
    raise ValueError(f"Gemini không trả về JSON hợp lệ ({last_err})")


def _generate_json_retry(client, models: List[str], prompt: str, calls_log: list,
                         step: str, max_tries: int = 2):
    """Gọi LLM lấy JSON: parse lỗi thì gọi lại kèm câu nhắc trả JSON thuần (tối đa max_tries)."""
    last_err, raw, used = None, "", (models[0] if models else "")
    p = prompt
    for attempt in range(1, max_tries + 1):
        raw, used = _timed_generate(
            client, models, p, calls_log,
            step if attempt == 1 else f"{step} (thử lại {attempt})",
            json_mode=True)
        try:
            return _parse_json(raw), used
        except HTTPException:
            raise
        except Exception as e:
            last_err = e
            p = (prompt + "\n\nLƯU Ý QUAN TRỌNG: chỉ trả về JSON thuần hợp lệ đúng schema đã cho, "
                 "không giải thích, không bọc markdown, không thêm dấu phẩy thừa.")
    raise ValueError(f"{last_err} | raw: {(raw or '')[:300]}")


def _sanitize_video_id(vid: str) -> str:
    vid = (vid or "").strip()
    if not re.fullmatch(r"[\w-]{1,64}", vid):
        raise HTTPException(status_code=400, detail="video_id không hợp lệ.")
    return vid


def _save_mapping_file(video_id: str, mapping: Dict[str, Any], note: str = "") -> dict:
    """Lưu chốt bảng đổi tên vào SQLite (merge với bảng cũ)."""
    return _db.mapping_save(video_id, mapping, note)


# NOTE: ENTITY_PROMPT_TMPL / SCENE_PROMPT_TMPL cũ đã chuyển vào backend/prompts.py
# (key entity_extract / scene_group) để sửa ở tab Prompt — trang Cấu hình.


def _norm_name(s: str) -> str:
    return re.sub(r"\s+", " ", str(s or "").strip().lower())


FIRST_PERSON_PRONOUNS = {"tôi", "tao", "mình", "tớ", "tui"}


def _name_includes(longer: str, shorter: str) -> bool:
    """shorter có nằm trong longer không. Tên 2 ký tự (mẹ, bố, em...) chỉ khớp khi
    là tiền tố nguyên từ (VD 'mẹ' khớp 'mẹ già', nhưng 'an' không khớp 'lan')."""
    if shorter not in longer:
        return False
    if len(shorter) >= 3:
        return True
    if len(shorter) == 2 and longer.startswith(shorter):
        rest = longer[2:]
        return rest == "" or rest[0] in (" ", "-", "_")
    return False


def _resolve_scene_cast(scenes: List[Dict[str, Any]], entities: Dict[str, Any]):
    """Đối chiếu entities (tên string) của từng cảnh với tab Nhân vật -> cast đầy đủ mô tả."""
    pool = []  # (norm_name, kind, data)
    n = entities.get("narrator") if isinstance(entities, dict) else None
    narrator_entry = None
    if isinstance(n, dict) and (n.get("title") or n.get("description")):
        nm = str(n.get("title") or "Người kể chuyện")
        narrator_entry = (_norm_name(nm), "narrator",
                          {"name": nm, "title": "", "appearance": "",
                           "personality": "", "description": str(n.get("description") or "")})
        pool.append(narrator_entry)
    for kind, key in (("character", "characters"), ("place", "places"), ("object", "objects")):
        for e in (entities.get(key) or []):
            if isinstance(e, dict) and str(e.get("name") or "").strip():
                pool.append((_norm_name(e.get("name")), kind, e))
    for s in scenes:
        cast, used = [], set()
        for raw in (s.get("entities") or []):
            q = _norm_name(raw)
            if not q:
                continue
            best = None
            if q in FIRST_PERSON_PRONOUNS and narrator_entry is not None:
                best = (narrator_entry[1], narrator_entry[2])  # tôi/mình/... -> người kể chuyện
            if best is None:
                for norm, kind, data in pool:  # khớp tuyệt đối trước
                    if q == norm:
                        best = (kind, data)
                        break
            if best is None:  # khớp từng phần (VD cảnh ghi "Lan", tab ghi "Bà Lan")
                cands = [(len(norm), kind, data) for norm, kind, data in pool
                         if _name_includes(norm, q) or _name_includes(q, norm)]
                if cands:
                    cands.sort(key=lambda x: -x[0])
                    _, kind, data = cands[0]
                    best = (kind, data)
            if best is None:
                cast.append({"name": str(raw).strip(), "kind": "unknown"})
            else:
                kind, data = best
                key = (kind, _norm_name(data.get("name")))
                if key not in used:
                    used.add(key)
                    cast.append({"name": str(data.get("name")),
                                 "kind": kind,
                                 "title": str(data.get("title") or ""),
                                 "gender": str(data.get("gender") or ""),
                                 "age": str(data.get("age") or ""),
                                 "appearance": str(data.get("appearance") or ""),
                                 "personality": str(data.get("personality") or ""),
                                 "description": str(data.get("description") or "")})
        s["cast"] = cast
    return scenes


def _build_scenes_from_voices(items: List[Dict[str, Any]], voice_by_idx: Dict[int, str],
                              voice_est: Dict[int, float], start_index: int = 1):
    """Dựng scenes từ voice_ids do Gemini trả về. Thoại ghép server-side từ voice gốc -> nguyên văn 100%."""
    scenes = []
    for s in items:
        if not isinstance(s, dict):
            continue
        try:
            ids = sorted({int(x) for x in (s.get("voice_ids") or []) if int(x) in voice_by_idx})
        except Exception:
            continue
        if not ids:
            continue
        dlg = " ".join(voice_by_idx[i] for i in ids)
        secs = round(sum(voice_est.get(i, len(voice_by_idx[i]) / VI_CHARS_PER_SEC) for i in ids), 1)
        vrange = f"{ids[0]}" if len(ids) == 1 else f"{ids[0]}-{ids[-1]}"
        scenes.append({
            "index": start_index + len(scenes),
            "voice_ids": ids,
            "voice_range": vrange,
            "dialogue": dlg,
            "summary": str(s.get("summary") or ""),
            "entities": list(s.get("entities") or []),
            "interaction": str(s.get("interaction") or ""),
            "layout": str(s.get("layout") or ""),
            "visual_vi": str(s.get("visual_vi") or ""),
            "image_prompt": str(s.get("image_prompt") or ""),
            "est_seconds": secs,
            "chars": len(dlg),
        })
    return scenes


def _merge_entities(per_chunk: List[Dict[str, Any]]) -> Dict[str, Any]:
    chars: Dict[str, Dict[str, str]] = {}
    places: Dict[str, Dict[str, str]] = {}
    objects: Dict[str, Dict[str, str]] = {}
    narrator = None

    def _is_unknown(v: str) -> bool:
        return norm_blank(v) in ("không rõ", "khong ro", "n/a", "-", "?")

    def norm_blank(v) -> str:
        return str(v or "").strip().lower()

    def put(store: Dict[str, Dict[str, str]], item: Dict[str, Any]):
        name = str(item.get("name") or "").strip()
        if not name:
            return
        key = name.lower()
        cur = store.get(key, {"name": name})
        for f in ("title", "gender", "age", "appearance", "personality", "description"):
            v = str(item.get(f) or "").strip()
            if not v:
                continue
            old = str(cur.get(f) or "").strip()
            if not old:
                cur[f] = v
            elif _is_unknown(old) and not _is_unknown(v):
                cur[f] = v  # giá trị thật đè "không rõ"
            elif not _is_unknown(v) and len(v) > len(old):
                cur[f] = v  # giữ mô tả đầy đủ nhất
        store[key] = cur

    for e in per_chunk:
        if not isinstance(e, dict):
            continue
        n = e.get("narrator")
        if isinstance(n, dict) and (n.get("title") or n.get("description")) and narrator is None:
            narrator = {"title": str(n.get("title") or ""), "description": str(n.get("description") or "")}
        for c in (e.get("characters") or []):
            if isinstance(c, dict):
                put(chars, c)
        for p in (e.get("places") or []):
            if isinstance(p, dict):
                put(places, p)
        for o in (e.get("objects") or []):
            if isinstance(o, dict):
                put(objects, o)
    # Giữ danh xưng tạm để thiết kế ngoại hình còn thiếu sau khi gộp hết các chunk.
    for c in chars.values():
        c.update(personality="", description="")
    return {"narrator": narrator, "characters": list(chars.values()),
            "places": list(places.values()), "objects": list(objects.values())}


APPEARANCE_THIN_CHARS = 80  # mô tả ngắn hơn -> cụt, cần bổ sung
APPEARANCE_GAPPY_MARKS = 3  # từ 3 mảng "không rõ" trở lên -> thiếu, cần bổ sung


def _appearance_need(c: Dict[str, Any]) -> str:
    """Phân loại ngoại hình: '' = đủ dùng | 'missing' | 'thin' (cụt) | 'gappy' (nhiều mảng không rõ)."""
    t = str(c.get("appearance") or "").strip()
    if not t:
        return "missing"
    if len(t) < APPEARANCE_THIN_CHARS:
        return "thin"
    if t.lower().count("không rõ") >= APPEARANCE_GAPPY_MARKS:
        return "gappy"
    return ""


def _complete_character_appearances(client, models: List[str], entities: Dict[str, Any],
                                    calls_log: list):
    """Thiết kế NV chưa có ngoại hình + bổ sung NV mô tả cụt (giữ chi tiết gốc),
    đối chiếu toàn bộ dàn nhân vật để phân biệt."""
    chars = entities.get("characters") or []
    needs = {i: _appearance_need(c) for i, c in enumerate(chars)}
    needs = {i: k for i, k in needs.items() if k}
    used = None
    if needs:
        roster = [{"id": i, "name": c["name"], "title": c.get("title", ""),
                   "gender": c.get("gender", ""), "age": c.get("age", ""),
                   "appearance": c.get("appearance", "")} for i, c in enumerate(chars)]

        def _brief(i: int) -> str:
            c = chars[i]
            nm = c.get("name") or f"#{i}"
            ga = " · ".join(x for x in (
                ("giới tính: " + c.get("gender")) if (c.get("gender") or "").strip().lower() not in ("", "không rõ") else "",
                ("độ tuổi: " + c.get("age")) if (c.get("age") or "").strip().lower() not in ("", "không rõ") else "") if x)
            ga = f" [{ga}]" if ga else ""
            if needs[i] == "missing":
                return f"- id {i} ({nm}){ga}: chưa có ngoại hình — SÁNG TẠO toàn bộ theo tên gọi và danh xưng."
            basis = str(c.get("appearance") or "").strip()
            return (f"- id {i} ({nm}){ga}: đã có chi tiết gốc \"{basis}\" — BẮT BUỘC giữ nguyên, "
                    "bổ sung các mảng còn thiếu thành mô tả hoàn chỉnh.")

        def _render(retry_note: str = ""):
            return _prompts.render("appearance_design", {
                "ids": str(sorted(needs)),
                "briefs": "\n".join(_brief(i) for i in sorted(needs)),
                "roster": _json.dumps(roster, ensure_ascii=False),
                "retry_note": retry_note,
            })

        prompt = _render()
        for attempt in range(2):
            raw, used = _timed_generate(client, models, prompt, calls_log,
                                        f"character appearance design {attempt + 1}",
                                        json_mode=True)
            try:
                data = _parse_json(raw)
                designs = {}
                seen = {_norm_name(c.get("appearance")) for i, c in enumerate(chars) if i not in needs}
                for item in data["characters"]:
                    idx, appearance = item["id"], item["appearance"]
                    if (type(idx) is not int or idx not in needs or idx in designs
                            or not isinstance(appearance, str) or not appearance.strip()):
                        raise ValueError("id không hợp lệ hoặc mô tả rỗng")
                    if len(appearance.strip()) < APPEARANCE_THIN_CHARS:
                        raise ValueError(f"mô tả id {idx} vẫn cụt (< {APPEARANCE_THIN_CHARS} ký tự)")
                    key = _norm_name(appearance)
                    if key in seen:
                        raise ValueError("ngoại hình bị trùng lặp")
                    seen.add(key)
                    designs[idx] = appearance.strip()
                if set(designs) != set(needs):
                    raise ValueError("thiếu nhân vật cần thiết kế")
            except (ValueError, TypeError, KeyError) as e:
                if attempt == 1:
                    raise HTTPException(status_code=502, detail=f"Không tạo được ngoại hình đầy đủ, khác biệt: {e}")
                prompt = _render(f"\nLần trước không hợp lệ ({e}). Hãy tạo lại đủ các id, mô tả khác nhau.")
                continue
            for idx, appearance in designs.items():
                if needs[idx] == "missing":
                    chars[idx].update(appearance=appearance, appearance_generated=True)
                else:
                    chars[idx].update(appearance=appearance, appearance_generated=True,
                                      appearance_basis=str(chars[idx].get("appearance") or "").strip())
            break
    # Danh xưng chỉ là gợi ý nội bộ; card và prompt gen ảnh chỉ nhận ngoại hình.
    for c in chars:
        c.update(title="", personality="", description="")
    return used


def _split_voice(text: str, target: int = 85, hard_max: int = 99) -> List[str]:
    """Tách kịch bản thành đoạn ngắn DƯỚI 100 ký tự để gen voice (đảm bảo cứng <= hard_max).
    Ưu tiên ngắt câu, rồi ngắt mệnh đề, rồi ngắt từ; bí quá thì cắt cứng."""
    out: List[str] = []

    def flush(piece: str):
        piece = piece.strip()
        if piece:
            out.append(piece)

    for sent in _split_sentences(text):
        parts = [sent]
        if len(sent) > hard_max:
            parts = [p.strip() for p in re.split(r"(?<=[,;:—–…])\s+", sent) if p.strip()]
        buf = ""
        for p in parts:
            if buf and len(p) > hard_max:
                flush(buf)  # xả buf trước để giữ đúng thứ tự
                buf = ""
            while len(p) > hard_max:
                cut = p.rfind(" ", 0, hard_max)
                if cut < target // 2:
                    cut = hard_max - 1  # không có khoảng trắng đẹp -> cắt cứng
                flush(p[:cut])
                p = p[cut:].strip()
            if buf and len(buf) + len(p) + 1 > hard_max:
                flush(buf)
                buf = ""
            buf = (buf + " " + p).strip() if buf else p
        if buf:
            flush(buf)
    return [s for s in out if s]


@app.post("/api/mapping")
def save_mapping(payload: MappingSave):
    """Lưu chốt bảng đổi tên nhân vật/địa danh của 1 video."""
    vid = _sanitize_video_id(payload.video_id)
    mapping = payload.mapping or {}
    _save_mapping_file(vid, {"characters": mapping.get("characters") or {},
                             "places": mapping.get("places") or {}}, payload.note)
    chars = (mapping.get("characters") or {})
    places = (mapping.get("places") or {})
    return {"ok": True, "video_id": vid,
            "stats": {"characters": len(chars), "places": len(places)}}


@app.get("/api/mapping/{video_id}")
def load_mapping(video_id: str):
    d = _db.mapping_get(_sanitize_video_id(video_id))
    if not d:
        raise HTTPException(status_code=404, detail="Chưa lưu bảng đổi tên cho video này.")
    return d


@app.post("/api/analyze")
def analyze_script(payload: AnalyzeRequest):
    """
    Phân tích kịch bản bằng Gemini (thứ tự pipeline):
    1) voice_chunks: tách kịch bản thành đoạn ~100 ký tự để gen voice (thuần Python, không tốn LLM)
    2) entities: narrator (nếu xưng tôi) + characters + places + objects (mô tả đầy đủ)
    3) scenes: gộp các đoạn voice liên tiếp thành phân cảnh 10-20s, mỗi cảnh 1 khung hình
       + prompt vẽ ảnh EN + ghi rõ cảnh gồm voice nào
    """
    text = (payload.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Thiếu kịch bản (text rỗng).")
    client = _gemini_client(payload.api_key)
    models = _pick_models(payload.model, GEMINI_FALLBACKS, "text_model")

    # 1) tách voice TRƯỚC (~100 ký tự/đoạn — thuần Python, không tốn LLM)
    voice_texts = _split_voice(text)
    if not voice_texts:
        raise HTTPException(status_code=400, detail="Không tách được đoạn voice từ kịch bản.")
    voice_chunks = [{"index": i + 1, "text": t, "chars": len(t),
                     "est_seconds": round(len(t) / VI_CHARS_PER_SEC, 1)}
                    for i, t in enumerate(voice_texts)]
    voice_by_idx = {v["index"]: v["text"] for v in voice_chunks}
    voice_est = {v["index"]: v["est_seconds"] for v in voice_chunks}

    # 2) entities theo từng chunk rồi gộp (bao phủ cả video dài)
    llm_calls: list = []
    ent_chunks = _chunk_text(text, ANALYZE_CHUNK_CHARS)
    per_chunk_entities = []
    used = models[0]
    n_ent = len(ent_chunks)
    for i, c in enumerate(ent_chunks, 1):
        try:
            data, used = _generate_json_retry(
                client, models, _prompts.render("entity_extract", {"chunk": c}),
                llm_calls, f"entities chunk {i}/{n_ent}")
            if not isinstance(data, dict):
                raise ValueError(f"JSON trích xuất không phải object (nhận {type(data).__name__})")
            per_chunk_entities.append(data)
        except HTTPException:
            raise
        except Exception as e:
            traceback.print_exc()
            raise HTTPException(status_code=502, detail=f"Gemini lỗi khi trích xuất nhân vật: {e}")
    entities = _merge_entities(per_chunk_entities)
    used = _complete_character_appearances(client, models, entities, llm_calls) or used

    # 3) phân cảnh từ các đoạn voice đã tách: Gemini chỉ việc GỘP số thứ tự,
    #    thoại ghép server-side từ voice gốc -> nguyên văn 100%, biết rõ cảnh gồm voice nào
    scenes: List[Dict[str, Any]] = []
    voice_groups = [voice_chunks[i:i + SCENE_VOICE_PER_CALL]
                    for i in range(0, len(voice_chunks), SCENE_VOICE_PER_CALL)]
    n_grp = len(voice_groups)
    for gi, g in enumerate(voice_groups, 1):
        numbered = "\n".join(f"[{v['index']}] {v['text']}" for v in g)
        try:
            data, used = _generate_json_retry(
                client, models, _prompts.render("scene_group", {"voices": numbered}),
                llm_calls, f"scenes group {gi}/{n_grp}")
            items = data if isinstance(data, list) else (data.get("scenes", []) if isinstance(data, dict) else [])
            scenes.extend(_build_scenes_from_voices(items, voice_by_idx, voice_est,
                                                    start_index=len(scenes) + 1))
        except HTTPException:
            raise
        except Exception as e:
            traceback.print_exc()
            raise HTTPException(status_code=502, detail=f"Gemini lỗi khi phân cảnh: {e}")

    # 3b) đối chiếu cast từng cảnh với tab nhân vật (giàu mô tả, khớp tên)
    scenes = _resolve_scene_cast(scenes, entities)

    # 4) tiện tay lưu mapping nếu gửi kèm video_id
    mapping_saved = False
    if payload.video_id and payload.mapping:
        try:
            _save_mapping_file(_sanitize_video_id(payload.video_id), payload.mapping, note="auto-save khi phân tích")
            mapping_saved = True
        except Exception:
            pass

    return {
        "entities": entities,
        "scenes": scenes,
        "voice_chunks": voice_chunks,
        "mapping_saved": mapping_saved,
        "model_used": used,
        "llm_calls": llm_calls,
        "llm_total_seconds": round(sum(c.get("seconds", 0) for c in llm_calls), 2),
        "stats": {
            "in_chars": len(text),
            "entity_chunks": len(ent_chunks),
            "characters": len(entities["characters"]),
            "places": len(entities["places"]),
            "objects": len(entities["objects"]),
            "scenes": len(scenes),
            "voice_chunks": len(voice_chunks),
            "est_total_min": round(sum(v["est_seconds"] for v in voice_chunks) / 60, 1),
        },
    }


# ---------- Studio: character design (Gemini image) ----------
STUDIO_DIR = Path(__file__).parent / "data" / "studio"
STUDIO_IMAGE_MODEL = "gemini-2.5-flash-image"
STUDIO_IMAGE_FALLBACKS = ["gemini-2.5-flash-image", "gemini-2.0-flash-preview-image-generation"]


class CharGenRequest(BaseModel):
    video_id: Optional[str] = None
    character: Dict[str, Any] = {}   # {name,title,appearance,personality,description}
    scene: Dict[str, Any] = {}       # snapshot phân cảnh cho kind=scene (index/summary/interaction/dialogue/layout/cast/custom_direction)
    kind: str = "character"          # character | background | object | scene
    style: str = "anime"
    aspect: str = "1:1"
    extra_prompt: str = ""
    ref_image: Optional[str] = None  # dataURL base64 (data:image/...;base64,...) hoặc base64 thuần
    ref_images: Optional[List[str]] = None  # nhiều ảnh ref (card Bối cảnh): [0]=chuẩn style, [1:]=thành phần
    ref_labels: Optional[List[str]] = None  # nhãn từng ảnh, song song ref_images (VD: "Lan (nhân vật)")
    model: Optional[str] = None
    api_key: Optional[str] = None


def _parse_data_url(s: str):
    """Trả về (mime, bytes). Nhận dataURL hoặc base64 thuần."""
    import base64 as _b64
    s = (s or "").strip()
    if not s:
        return None, None
    mime = "image/png"
    if s.startswith("data:"):
        try:
            head, b64 = s.split(",", 1)
            m = re.search(r"data:([^;]+)", head)
            if m:
                mime = m.group(1)
            return mime, _b64.b64decode(b64)
        except Exception:
            raise HTTPException(status_code=400, detail="ref_image không phải dataURL hợp lệ.")
    try:
        return mime, _b64.b64decode(s)
    except Exception:
        raise HTTPException(status_code=400, detail="ref_image base64 không hợp lệ.")


MAX_GEN_REFS = 5  # tối đa ảnh tham chiếu cho 1 lần gen (card Bối cảnh nối nhiều dây)


def _align_labels(ref_labels, n_refs: int) -> List[str]:
    """Căn nhãn từng ảnh đính kèm theo thứ tự nối dây. Thiếu nhãn -> 'image N'."""
    labels = [str(x or "").strip() for x in (ref_labels or [])]
    labels += [""] * max(0, n_refs - len(labels))
    return [labels[i] if labels[i] else f"image {i + 1}" for i in range(n_refs)]


def _image_map_lines(ref_labels, n_refs: int, first_is_style: bool, role: str) -> List[str]:
    """Khối liệt kê ảnh đính kèm để prompt biết ảnh nào là đối tượng nào.

    first_is_style: IMAGE 1 chỉ định phong cách, các ảnh sau mang vai trò `role`.
    """
    labels = _align_labels(ref_labels, n_refs)
    out = ["ATTACHED IMAGES (in connection order):"]
    for i, lb in enumerate(labels, 1):
        if first_is_style and i == 1:
            out.append(f"- IMAGE 1 = {lb}: STYLE REFERENCE ONLY — defines rendering style, not subject.")
        else:
            out.append(f"- IMAGE {i} = {lb}: {role}.")
    return out


def _collect_refs(ref_image, ref_images=None, limit: int = MAX_GEN_REFS) -> List[str]:
    """Gộp ảnh ref đơn + danh sách ảnh: bỏ rỗng/trùng, giữ thứ tự nối dây, giới hạn số lượng."""
    out: List[str] = []
    seen = set()
    for s in ([ref_image] if ref_image else []) + list(ref_images or []):
        s = (s or "").strip()
        if not s or s in seen:
            continue
        seen.add(s)
        out.append(s)
    if len(out) > limit:
        raise HTTPException(status_code=400,
                            detail=f"Tối đa {limit} ảnh tham chiếu cho 1 lần gen (đang gửi {len(out)}).")
    return out


def _char_design_prompt(ch: Dict[str, Any], style: str, aspect: str, extra: str,
                        n_refs: int = 0) -> str:
    # Template sửa ở tab Prompt (Cấu hình) — key img_character / img_character_ref
    if style == "reference":
        appearance = str(ch.get("appearance") or ch.get("description") or "").strip()
        if appearance:
            target = ("TARGET CHARACTER (required physical design; use only visual traits, clothing "
                      "and accessories, not narrative or personality): " + appearance)
        else:
            name = str(ch.get("name") or "nhân vật").strip()
            title = str(ch.get("title") or "").strip()
            target = (f"TARGET CHARACTER: {name}. Designation: {title or 'unspecified'}. "
                      "No physical description was supplied. Invent a coherent fictional appearance "
                      "with its own face, hairstyle, build, clothing and accessories; do not reuse "
                      "the reference character as the default design.")
        return _prompts.render("img_character_ref", {
            "target_block": target, "aspect": aspect,
            "extra_block": ("ADDITIONAL REQUIREMENTS: " + extra.strip() + "\n" if (extra or "").strip() else ""),
        })
    name = str(ch.get("name") or "nhân vật").strip()
    fields = ""
    for k, label in (("title", "Danh xưng"), ("gender", "Giới tính"), ("age", "Độ tuổi"),
                     ("appearance", "Ngoại hình"),
                     ("personality", "Tính cách"), ("description", "Mô tả")):
        v = str(ch.get(k) or "").strip()
        if v and v.lower() not in ("không rõ", "khong ro"):
            fields += f"{label}: {v}.\n"
    style_map = {
        "anime": "Style: anime, clean lineart, vibrant colors.",
        "realistic": "Style: realistic, cinematic photo, detailed skin texture.",
        "3d": "Style: 3D pixar-like render, soft lighting.",
        "comic": "Style: comic book, bold outlines.",
        "ink": "Style: ink sketch, monochrome concept art.",
    }
    return _prompts.render("img_character", {
        "name": name, "fields": fields,
        "style_line": style_map.get(style, style_map["anime"]),
        "aspect": aspect,
        "extra_block": ("Yêu cầu thêm: " + extra.strip() + "\n" if (extra or "").strip() else ""),
    })


def _background_design_prompt(subj: Dict[str, Any], style: str, aspect: str, extra: str,
                              n_refs: int = 0, ref_labels=None) -> str:
    """Prompt gen bối cảnh: chỉ không gian/khung cảnh, không người, không chữ.

    n_refs>1 (style reference): ảnh đầu = chuẩn phong cách, các ảnh sau = thành phần
    ghép vào cảnh (gian hàng, nhà cửa…). Style thường + có ảnh: ảnh đính kèm là
    thành phần ghép vào bối cảnh. Mọi ảnh thành phần đều thuộc về địa điểm nêu tên.
    """
    loc_name = str(subj.get("name") or "bối cảnh").strip()
    if style == "reference":
        desc = str(subj.get("description") or subj.get("appearance") or "").strip()
        image_map = ""
        if n_refs >= 1:
            image_map = "\n".join(_image_map_lines(ref_labels, n_refs, n_refs > 1,
                                                   f"component of {loc_name}, must appear in the scene")) + "\n"
        components = ""
        if n_refs > 1:
            components = (f"SCENE COMPONENTS: place each component image naturally into {loc_name} "
                          "(VD: stalls and shops inside a market), preserving its recognizable appearance, "
                          "colors and details. Arrange all elements coherently with consistent perspective, "
                          "scale and lighting; blend contact shadows so components sit inside the scene "
                          "instead of floating on top.\n")
        if desc:
            target = f"TARGET LOCATION: {loc_name}. DESCRIPTION (spatial traits only): " + desc
        else:
            target = (f"TARGET LOCATION: {loc_name}. "
                      "No description supplied — invent a coherent fitting environment, "
                      "do not reuse the reference scene as the default.")
        return _prompts.render("img_background_ref", {
            "target_block": target, "aspect": aspect,
            "image_map": image_map, "components_block": components,
            "extra_block": ("ADDITIONAL REQUIREMENTS: " + extra.strip() + "\n" if (extra or "").strip() else ""),
        })
    name = loc_name
    fields = ""
    for k, label in (("description", "Mô tả bối cảnh"), ("appearance", "Chi tiết nhìn thấy")):
        v = str(subj.get(k) or "").strip()
        if v:
            fields += f"{label}: {v}.\n"
    style_map = {
        "anime": "Style: anime background art, clean shapes, vibrant colors.",
        "realistic": "Style: realistic, cinematic photo, natural light.",
        "3d": "Style: 3D render environment, soft lighting.",
        "comic": "Style: comic book background, bold shapes.",
        "ink": "Style: ink sketch environment, monochrome concept art.",
    }
    components = ""
    if n_refs >= 1:
        components = "\n".join(_image_map_lines(ref_labels, n_refs, False,
                                                f"component of {name}, must appear in the scene")) + "\n"
        components += (f"SCENE COMPONENTS: place each component image naturally into {name} as parts "
                       "of the scene (VD: stalls and shops inside a market), preserving each component's "
                       "recognizable appearance, colors and details. Arrange all elements coherently with "
                       "consistent perspective, scale and lighting; blend contact shadows so components sit "
                       "inside the scene instead of floating on top.\n")
    return _prompts.render("img_background", {
        "name": name, "fields": fields,
        "style_line": style_map.get(style, style_map["anime"]),
        "aspect": aspect, "components_block": components,
        "extra_block": ("Yêu cầu thêm: " + extra.strip() + "\n" if (extra or "").strip() else ""),
    })


def _object_design_prompt(subj: Dict[str, Any], style: str, aspect: str, extra: str,
                          n_refs: int = 0) -> str:
    """Prompt gen vật phẩm: một vật duy nhất, không nền, dễ tách."""
    if style == "reference":
        desc = str(subj.get("appearance") or subj.get("description") or "").strip()
        if desc:
            target = "TARGET OBJECT (required physical design): " + desc
        else:
            target = ("TARGET OBJECT: " + str(subj.get("name") or "vật phẩm").strip()
                      + ". No description supplied — invent a coherent fitting object, "
                      "do not reuse the reference subject as the default.")
        return _prompts.render("img_object_ref", {
            "target_block": target, "aspect": aspect,
            "extra_block": ("ADDITIONAL REQUIREMENTS: " + extra.strip() + "\n" if (extra or "").strip() else ""),
        })
    name = str(subj.get("name") or "vật phẩm").strip()
    fields = ""
    for k, label in (("appearance", "Ngoại hình"), ("description", "Mô tả")):
        v = str(subj.get(k) or "").strip()
        if v:
            fields += f"{label}: {v}.\n"
    style_map = {
        "anime": "Style: anime, clean lineart, vibrant colors.",
        "realistic": "Style: realistic product photo, detailed material texture.",
        "3d": "Style: 3D render, soft studio lighting.",
        "comic": "Style: comic book, bold outlines.",
        "ink": "Style: ink sketch, monochrome concept art.",
    }
    return _prompts.render("img_object", {
        "name": name, "fields": fields,
        "style_line": style_map.get(style, style_map["anime"]),
        "aspect": aspect,
        "extra_block": ("Yêu cầu thêm: " + extra.strip() + "\n" if (extra or "").strip() else ""),
    })


def _scene_design_prompt(sc: Dict[str, Any], style: str, aspect: str, extra: str,
                         n_refs: int = 0, ref_labels=None) -> str:
    """Prompt gen phân cảnh: dựng MỘT khung hình từ phân cảnh đã phân tích.

    Dùng ngữ cảnh/tình huống (summary+interaction), thoại (mood, không render chữ),
    dàn cast kèm ngoại hình, bố cục layout. Ảnh đính kèm: style reference (ảnh đầu,
    khi style=reference) + các thành phần phải xuất hiện (giữ nét nhận diện).
    """
    sc = sc or {}
    idx = sc.get("index", "?")
    ctx = " ".join(str(sc.get(k) or "").strip() for k in ("summary", "interaction")).strip()
    context_block = ("CONTEXT & SITUATION: " + ctx + "\n") if ctx else ""
    cast = [c for c in (sc.get("cast") or []) if isinstance(c, dict) and str(c.get("name") or "").strip()]
    if not cast:
        for name in (sc.get("entities") or []):
            if str(name or "").strip():
                cast.append({"name": str(name).strip(), "kind": "unknown"})
    cast_block = ""
    if cast:
        role_vi = {"character": "nhân vật", "place": "bối cảnh", "object": "vật phẩm"}
        rows = []
        for c in cast:
            bits = [str(c.get("name") or "").strip()]
            role = role_vi.get(c.get("kind"), "")
            if role:
                bits.append(f"({role})")
            ga = [str(c.get(k) or "").strip() for k in ("gender", "age")]
            ga = [x for x in ga if x and x.lower() not in ("không rõ", "khong ro")]
            if ga:
                bits.append("(" + ", ".join(ga) + ")")
            for k in ("appearance", "description"):
                v = str(c.get(k) or "").strip()
                if v:
                    bits.append(v)
            rows.append("- " + " — ".join(bits) + ".")
        cast_block = "CHARACTERS & ELEMENTS IN FRAME:\n" + "\n".join(rows) + "\n"
    layout = str(sc.get("layout") or "").strip()
    layout_line = "LAYOUT / BLOCKING: " + (layout if layout else
                 "arrange elements naturally for a clear cinematic composition.")
    dlg = str(sc.get("dialogue") or "").strip()
    dialogue_block = ("DIALOGUE CONTEXT (mood only — do NOT render any text, subtitles or speech bubbles): " + dlg + "\n") if dlg else ""
    custom = str(sc.get("custom_direction") or "").strip()
    custom_block = ("CUSTOM DIRECTION (highest priority for subject and composition): " + custom + "\n") if custom else ""
    style_map = {
        "anime": "Style: anime film still, clean lineart, vibrant cinematic colors.",
        "realistic": "Style: realistic cinematic film still, natural light, photographic detail.",
        "3d": "Style: 3D animated film still, soft cinematic lighting.",
        "comic": "Style: comic book panel, bold outlines, dramatic shading.",
        "ink": "Style: ink storyboard frame, monochrome, expressive strokes.",
    }
    refs_block = ""
    if n_refs >= 1:
        if style == "reference" and n_refs > 1:
            refs_block = "\n".join(_image_map_lines(ref_labels, n_refs, True,
                "element of this frame, must appear (preserve likeness, colors and details)")) + "\n"
            refs_block += ("SCENE COMPONENTS: place each element image into the frame following LAYOUT — "
                           "especially faces and outfits of characters. Keep consistent perspective, "
                           "scale and lighting.\n")
        elif style != "reference":
            refs_block = "\n".join(_image_map_lines(ref_labels, n_refs, False,
                "element of this scene (a character, the background, or an object), must appear")) + "\n"
            refs_block += ("ATTACHED ELEMENTS: preserve each element's recognizable appearance — especially "
                           "faces and outfits of characters — colors and details. Follow LAYOUT for placement; "
                           "keep consistent perspective, scale and lighting.\n")
        else:
            labels = _align_labels(ref_labels, n_refs)
            refs_block = f"ATTACHED IMAGE 1 = {labels[0]}: style reference only.\n"
    return _prompts.render("img_scene", {
        "scene_idx": str(idx), "context_block": context_block, "cast_block": cast_block,
        "layout_line": layout_line, "dialogue_block": dialogue_block, "custom_block": custom_block,
        "style_line": style_map.get(style, style_map["anime"]),
        "refs_block": refs_block, "aspect": aspect,
        "extra_block": ("ADDITIONAL REQUIREMENTS: " + extra.strip() + "\n" if (extra or "").strip() else ""),
    })


GEN_KINDS = ("character", "background", "object", "scene")


@app.post("/api/studio/generate-character")
def studio_generate_character(payload: CharGenRequest):
    """Gen ảnh studio: kind=character (không nền) | background (khung cảnh) | object (vật, không nền)."""
    import base64 as _b64
    import time as _time
    kind = (getattr(payload, "kind", None) or "character").strip().lower()
    if kind not in GEN_KINDS:
        raise HTTPException(status_code=400, detail=f"kind không hợp lệ: {getattr(payload, 'kind', None)}")
    refs = _collect_refs(payload.ref_image, getattr(payload, "ref_images", None))
    if payload.style == "reference" and not refs:
        raise HTTPException(status_code=400, detail="Giữ phong cách ảnh mẫu cần có ảnh nối vào cổng ref.")
    client = _gemini_client(payload.api_key)
    models = _pick_models(payload.model, STUDIO_IMAGE_FALLBACKS, "image_model")
    ch = payload.character or {}
    sc = getattr(payload, "scene", None) or {}
    if kind == "scene":
        has_scene = any(str(sc.get(k) or "").strip() for k in ("summary", "interaction", "dialogue", "layout", "custom_direction")) \
            or bool(sc.get("cast"))
        if not has_scene:
            raise HTTPException(status_code=400,
                                detail="Thiếu phân cảnh (chọn phân cảnh trên card hoặc nối card mô tả custom).")
        prompt = _scene_design_prompt(sc, payload.style or "anime",
                                      payload.aspect or "1:1", payload.extra_prompt or "", len(refs),
                                      getattr(payload, "ref_labels", None))
    else:
        if not any(str(ch.get(k) or "").strip() for k in ("name", "appearance", "description")):
            kind_labels = {"character": "nhân vật (cần ít nhất tên/ngoại hình)",
                           "background": "bối cảnh (cần ít nhất tên/mô tả)",
                           "object": "vật phẩm (cần ít nhất tên/mô tả)"}
            raise HTTPException(status_code=400, detail=f"Thiếu mô tả {kind_labels[kind]}.")
        if kind == "background":
            prompt = _background_design_prompt(ch, payload.style or "anime",
                                               payload.aspect or "1:1", payload.extra_prompt or "",
                                               len(refs), getattr(payload, "ref_labels", None))
        else:
            builders = {"character": _char_design_prompt, "object": _object_design_prompt}
            prompt = builders[kind](ch, payload.style or "anime",
                                    payload.aspect or "1:1", payload.extra_prompt or "", len(refs))
    contents: list = []
    for s in refs:
        mime, raw = _parse_data_url(s)
        if not raw:
            raise HTTPException(status_code=400, detail="Ảnh mẫu rỗng hoặc không hợp lệ. Hãy upload lại ảnh mẫu.")
        if raw and _genai_types is not None:
            try:
                contents.append(_genai_types.Part.from_bytes(data=raw, mime_type=mime or "image/png"))
            except Exception:
                contents.append({"mime_type": mime, "data": raw})
        elif raw:
            contents.append({"mime_type": mime, "data": raw})
    contents.append(prompt)

    last_err, used, img_b64, img_mime, txt = "", "", None, "image/png", ""
    errs: list = []
    t0 = _time.perf_counter()
    for m in models:
        try:
            cfg = None
            if _genai_types is not None:
                try:
                    cfg = _genai_types.GenerateContentConfig(
                        response_modalities=["TEXT", "IMAGE"])
                except Exception:
                    cfg = None
            if cfg is not None:
                resp = client.models.generate_content(model=m, contents=contents, config=cfg)
            else:
                resp = client.models.generate_content(model=m, contents=contents)
            cands = getattr(resp, "candidates", None) or []
            parts = []
            if cands:
                content = getattr(cands[0], "content", None)
                parts = getattr(content, "parts", None) or []
            if not parts and getattr(resp, "parts", None):
                parts = resp.parts
            for p in parts:
                inline = getattr(p, "inline_data", None)
                if inline is not None and getattr(inline, "data", None):
                    data = inline.data
                    img_mime = getattr(inline, "mime_type", None) or "image/png"
                    img_b64 = _b64.b64encode(data).decode() if isinstance(data, bytes) else str(data)
                t = getattr(p, "text", None)
                if t:
                    txt += t
            # SDK mới đôi khi trả text kèm inline bytes dạng dict
            if img_b64 is None and parts:
                for p in parts:
                    d = p if isinstance(p, dict) else None
                    blob = (d or {}).get("inlineData") or (d or {}).get("inline_data")
                    if blob and blob.get("data"):
                        img_b64 = blob["data"]
                        img_mime = blob.get("mimeType", img_mime)
            if img_b64:
                used = m
                break
            last_err = f"{m}: không trả về ảnh (chỉ text: {(txt or '')[:200]})"
        except Exception as e:
            msg = str(e).lower()
            # key sai/hết hạn thì fail fast (đổi model cũng lỗi y vậy)
            if any(k in msg for k in ("api key", "api_key", "invalid key", "permission",
                                      "unauthorized", "expired", "invalid_argument")):
                raise HTTPException(status_code=502, detail=f"Gemini lỗi key: {e}")
            # quota/429/retry: ghi nhận rồi thử model kế tiếp (mỗi model quota riêng)
            errs.append(f"{m}: {str(e)[:300]}")
            last_err = errs[-1]
            continue
    if not img_b64:
        hint = ("Hết quota free-tier cho gen ảnh (429). Cách xử lý: "
                "1) đợi vài phút rồi GEN lại · "
                "2) tạo key mới tại aistudio.google.com/apikey · "
                "3) bật billing cho project Google Cloud của key.")
        raise HTTPException(status_code=502,
                            detail=f"Gen ảnh thất bại (đã thử {models}). {hint} Chi tiết: {' | '.join(errs)}")
    secs = round(_time.perf_counter() - t0, 2)

    # lưu file
    vid = "nogroup"
    try:
        if payload.video_id:
            vid = _sanitize_video_id(payload.video_id)
    except Exception:
        vid = "nogroup"
    STUDIO_DIR.mkdir(parents=True, exist_ok=True)
    import base64 as _b64d
    fname = f"{vid}__char_{int(_time.time())}.png"
    try:
        (STUDIO_DIR / fname).write_bytes(_b64d.b64decode(img_b64))
    except Exception:
        pass
    return {
        "ok": True,
        "image_b64": img_b64,
        "mime": img_mime,
        "model_used": used,
        "seconds": secs,
        "prompt_used": prompt,
        "file": fname,
        "text": txt[:500],
    }


# ---------- Studio: gen ảnh qua ChatGPT web (Chrome automation, dùng suất Plus) ----------
class ChatGenRequest(BaseModel):
    video_id: Optional[str] = None
    character: Dict[str, Any] = {}
    style: str = "anime"
    aspect: str = "1:1"
    extra_prompt: str = ""
    ref_image: Optional[str] = None  # dataURL base64 (optional, sẽ upload kèm)


# ---------- Studio: gen ảnh qua ChatGPT web (sidecar Node puppeteer-core) ----------
# Sidecar chạy ở CG_PORT, FastAPI chỉ proxy để giữ nguyên contract cho frontend.
import os as _os
CG_SIDECAR = _os.environ.get("CG_PORT", "8224")
CG_SIDECAR_URL = f"http://127.0.0.1:{CG_SIDECAR}"


def _cg_call(method: str, path: str, body: Optional[Dict[str, Any]] = None,
             timeout: int = 20) -> Dict[str, Any]:
    import json as _j
    import urllib.request as _u
    data = _j.dumps(body or {}).encode() if body is not None else None
    req = _u.Request(CG_SIDECAR_URL + path, data=data, method=method,
                     headers={"Content-Type": "application/json"})
    try:
        with _u.urlopen(req, timeout=timeout) as r:
            return {"status": r.status, "data": _j.loads(r.read().decode() or "{}")}
    except Exception as e:
        # urllib gom HTTPError vào đây — moi body JSON lỗi ra
        try:
            import urllib.error as _e
            if isinstance(e, _e.HTTPError):
                return {"status": e.code,
                        "data": _j.loads(e.read().decode() or "{}")}
        except Exception:
            pass
        raise HTTPException(
            status_code=502,
            detail="Không nối được cg-server (Node/puppeteer). Chạy: node backend/cg-server/server.js")


class ChatGenRequest(BaseModel):
    video_id: Optional[str] = None
    character: Dict[str, Any] = {}
    scene: Dict[str, Any] = {}
    kind: str = "character"          # character | background | object | scene
    style: str = "anime"
    aspect: str = "1:1"
    extra_prompt: str = ""
    ref_image: Optional[str] = None  # dataURL base64 (optional, sẽ upload kèm)
    ref_images: Optional[List[str]] = None  # nhiều ảnh ref (card Bối cảnh)
    ref_labels: Optional[List[str]] = None  # nhãn từng ảnh, song song ref_images


def _chatgpt_prompt(ch: Dict[str, Any], style: str, aspect: str, extra: str,
                    kind: str = "character", n_refs: int = 0, ref_labels=None) -> str:
    """Prompt đầy đủ để paste vào ChatGPT (cũng dùng cho nút copy)."""
    builders = {"character": _char_design_prompt, "background": _background_design_prompt,
                "object": _object_design_prompt, "scene": _scene_design_prompt}
    if kind == "scene":
        return builders["scene"](ch, style, aspect, extra, n_refs, ref_labels)
    if kind == "background":
        base = builders["background"](ch, style, aspect, extra, n_refs, ref_labels)
    else:
        base = builders.get(kind, _char_design_prompt)(ch, style, aspect, extra, n_refs)
    if style == "reference":
        return base
    ratio_hint = {"1:1": "square 1:1", "3:4": "vertical portrait 3:4",
                  "9:16": "vertical 9:16 story format", "16:9": "wide 16:9"}.get(aspect, aspect)
    ref_instructions = {
        "character": "If I attached a reference image, keep the same character identity/outfit from it.",
        "background": "If I attached a reference image, use it as style reference for the location.",
        "object": "If I attached a reference image, keep the same object identity/details from it.",
    }
    return _prompts.render("chatgpt_wrap", {
        "ratio_hint": ratio_hint,
        "ref_instruction": ref_instructions.get(kind, ref_instructions["character"]),
        "base": base,
    })


@app.get("/api/chatgpt/status")
def chatgpt_status():
    try:
        r = _cg_call("GET", "/status")
    except HTTPException as e:
        return {"installed": False, "logged_in": False, "login_running": False,
                "error": e.detail}
    d = r["data"]
    return {"installed": True, "logged_in": bool(d.get("logged_in")),
            "login_running": False, "login_done": bool(d.get("logged_in")),
            "login_error": ""}


@app.post("/api/chatgpt/login")
def chatgpt_login():
    """Mở Chrome cho user đăng nhập ChatGPT thủ công."""
    r = _cg_call("POST", "/login", {}, timeout=60)
    if r["status"] != 200:
        raise HTTPException(status_code=r["status"],
                            detail=r["data"].get("detail", "cg-server lỗi"))
    return {"ok": True, "msg": r["data"].get("msg", "Đã mở Chrome.")}


@app.post("/api/chatgpt/generate")
def chatgpt_generate(payload: ChatGenRequest):
    kind = (getattr(payload, "kind", None) or "character").strip().lower()
    if kind not in GEN_KINDS:
        raise HTTPException(status_code=400, detail=f"kind không hợp lệ: {getattr(payload, 'kind', None)}")
    refs = _collect_refs(payload.ref_image, getattr(payload, "ref_images", None))
    if payload.style == "reference" and not refs:
        raise HTTPException(status_code=400, detail="Giữ phong cách ảnh mẫu cần có ảnh nối vào cổng ref.")
    for s in refs:
        _, raw = _parse_data_url(s)
        if not raw:
            raise HTTPException(status_code=400, detail="Ảnh mẫu rỗng hoặc không hợp lệ. Hãy upload lại ảnh mẫu.")
    ch = payload.character or {}
    sc = getattr(payload, "scene", None) or {}
    if kind == "scene":
        has_scene = any(str(sc.get(k) or "").strip() for k in ("summary", "interaction", "dialogue", "layout", "custom_direction")) \
            or bool(sc.get("cast"))
        if not has_scene:
            raise HTTPException(status_code=400,
                                detail="Thiếu phân cảnh (chọn phân cảnh trên card hoặc nối card mô tả custom).")
        prompt = _chatgpt_prompt(sc, payload.style or "anime",
                                 payload.aspect or "1:1", payload.extra_prompt or "", kind, len(refs),
                                 getattr(payload, "ref_labels", None))
    else:
        if not any(str(ch.get(k) or "").strip() for k in ("name", "appearance", "description")):
            labels = {"character": "nhân vật.", "background": "bối cảnh.", "object": "vật phẩm."}
            raise HTTPException(status_code=400, detail=f"Thiếu mô tả {labels[kind]}")
        prompt = _chatgpt_prompt(ch, payload.style or "anime",
                                 payload.aspect or "1:1", payload.extra_prompt or "", kind, len(refs),
                                 getattr(payload, "ref_labels", None))
    vid = payload.video_id or "nogroup"
    try:
        vid = _sanitize_video_id(vid) if payload.video_id else "nogroup"
    except Exception:
        vid = "nogroup"
    r = _cg_call("POST", "/generate",
                 {"prompt": prompt,
                  "ref_b64": refs[0] if refs else None,
                  "ref_b64_list": refs or None,
                  "video_id": vid}, timeout=30)
    if r["status"] == 409:
        raise HTTPException(status_code=409,
                            detail=r["data"].get("detail", "Đang bận job khác."))
    if r["status"] != 200:
        raise HTTPException(status_code=r["status"],
                            detail=r["data"].get("detail", "cg-server lỗi"))
    return {"ok": True, "job_id": r["data"]["job_id"], "prompt_used": prompt}


@app.get("/api/chatgpt/job/{job_id}")
def chatgpt_job(job_id: str):
    # job_id chỉ là text ngắn — không cần sanitize sâu
    r = _cg_call("GET", f"/job/{job_id}", timeout=20)
    if r["status"] == 404:
        raise HTTPException(status_code=404, detail="Job không tồn tại.")
    if r["status"] != 200:
        raise HTTPException(status_code=r["status"],
                            detail=r["data"].get("detail", "cg-server lỗi"))
    return r["data"]


class ProjectSave(BaseModel):
    video_id: str
    fetch: Optional[Dict[str, Any]] = None      # full response của /api/fetch
    rewrite: Optional[Dict[str, Any]] = None    # response của /api/rewrite
    analyze: Optional[Dict[str, Any]] = None    # response của /api/analyze
    studio: Optional[Dict[str, Any]] = None     # board node studio (nodes/edges/assets)


@app.post("/api/projects/save")
def project_save(payload: ProjectSave):
    """Lưu/cập nhật 1 project vào SQLite (merge từng phần fetch/rewrite/analyze/studio)."""
    vid = _sanitize_video_id(payload.video_id)
    _db.project_upsert(vid, {k: getattr(payload, k) for k in ("fetch", "rewrite", "analyze", "studio")})
    return {"ok": True, "video_id": vid}


@app.get("/api/projects")
def project_list():
    """Danh sách project (gọn nhẹ cho màn hình Projects)."""
    out = []
    for d in _db.project_list_all():
        info = (d.get("fetch") or {}).get("info") or {}
        stats = (d.get("fetch") or {}).get("stats") or {}
        an_stats = (d.get("analyze") or {}).get("stats") or {}
        out.append({
            "video_id": d.get("video_id"),
            "title": info.get("title") or "(không tên)",
            "channel": info.get("channel") or "",
            "thumbnail": info.get("thumbnail") or "",
            "duration": info.get("duration") or 0,
            "duration_string": info.get("duration_string") or "",
            "upload_date": info.get("upload_date") or "",
            "segments": stats.get("segments", 0),
            "words": stats.get("words", 0),
            "has_rewrite": bool(d.get("rewrite")),
            "scenes": an_stats.get("scenes", 0),
            "voice_chunks": an_stats.get("voice_chunks", 0),
            "updated": d.get("updated") or "",
        })
    out.sort(key=lambda x: x["updated"], reverse=True)
    return {"projects": out, "total": len(out)}


@app.get("/api/projects/{video_id}")
def project_get(video_id: str):
    d = _db.project_get(_sanitize_video_id(video_id))
    if not d:
        raise HTTPException(status_code=404, detail="Project không tồn tại.")
    return d


@app.delete("/api/projects/{video_id}")
def project_delete(video_id: str):
    vid = _sanitize_video_id(video_id)
    _db.project_delete(vid)
    return {"ok": True, "video_id": vid}


@app.post("/api/projects/{video_id}/clear-analysis")
def project_clear_analysis(video_id: str):
    """Xoá kết quả phân tích (scenes/voice/entities) của project, giữ extract + viết lại + board."""
    vid = _sanitize_video_id(video_id)
    if not _db.project_clear_analysis(vid):
        raise HTTPException(status_code=404, detail="Project không tồn tại.")
    return {"ok": True, "video_id": vid}


class SettingPut(BaseModel):
    key: str
    value: str = ""


class TestKeyRequest(BaseModel):
    api_key: str = ""


@app.get("/api/settings")
def settings_get():
    """Toàn bộ cấu hình (kèm defaults)."""
    return _db.settings_all()


@app.put("/api/settings")
def settings_put(payload: SettingPut):
    """Lưu 1 key cấu hình (whitelist trong db.SETTING_KEYS)."""
    key = (payload.key or "").strip()
    try:
        return _db.settings_set(key, payload.value or "")
    except KeyError:
        raise HTTPException(status_code=400, detail=f"Cấu hình không hợp lệ: {key}")


@app.post("/api/settings/test-key")
def settings_test_key(payload: TestKeyRequest):
    """Kiểm tra key bằng cách list models (rẻ, không tốn quota gen)."""
    key = (payload.api_key or "").strip()
    if not key:
        try:
            key = (_db.settings_all().get("gemini_api_key") or "").strip()
        except Exception:
            key = ""
    if not key:
        raise HTTPException(status_code=400, detail="Chưa có key để kiểm tra.")
    if _genai is None:
        raise HTTPException(status_code=500, detail="Chưa cài thư viện google-genai.")
    try:
        client = _genai.Client(api_key=key)
        names = []
        for m in client.models.list(config={"page_size": 20}):
            n = getattr(m, "name", "") or ""
            if "flash" in n or "pro" in n:
                names.append(n.replace("models/", ""))
            if len(names) >= 8:
                break
        return {"ok": True, "models": names}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Key lỗi: {e}")


# ---------- Prompts: xem/sửa toàn bộ prompt LLM + gen ảnh ----------
@app.get("/api/prompts")
def prompts_list():
    """Toàn bộ prompt trong registry (kèm bản đang tùy chỉnh + mặc định)."""
    items = _prompts.describe_all()
    groups = {}
    for it in items:
        groups[it["group"]] = groups.get(it["group"], 0) + 1
    return {"prompts": items, "total": len(items), "groups": groups,
            "group_titles": _prompts.GROUP_TITLES}


class PromptPut(BaseModel):
    template: str = ""


@app.put("/api/prompts/{key}")
def prompt_update(key: str, payload: PromptPut):
    """Ghi đè template của 1 prompt (lưu override vào SQLite)."""
    k = (key or "").strip()
    try:
        _prompts.validate(k, payload.template or "")
    except KeyError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    _db.prompt_override_set(k, payload.template)
    return {"ok": True, "key": k}


@app.post("/api/prompts/{key}/reset")
def prompt_reset(key: str):
    """Xoá override → dùng lại template mặc định trong code."""
    k = (key or "").strip()
    if k not in _prompts.PROMPT_DEFS:
        raise HTTPException(status_code=400, detail=f"prompt chưa đăng ký: {k}")
    _db.prompt_override_reset(k)
    return {"ok": True, "key": k, "template": _prompts.get_default(k)}


# ---------- Media Library: quản lý ảnh studio (file trong backend/data/studio) ----------
MEDIA_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def _media_safe_name(name: str) -> str:
    name = (name or "").strip().replace("/", "").replace("\\", "")
    if not name or name in (".", ".."):
        raise HTTPException(status_code=400, detail="Tên file không hợp lệ.")
    p = STUDIO_DIR / name
    try:
        p.resolve().relative_to(STUDIO_DIR.resolve())
    except Exception:
        raise HTTPException(status_code=400, detail="Tên file không hợp lệ.")
    if p.suffix.lower() not in MEDIA_EXTS:
        raise HTTPException(status_code=400, detail="Chỉ hỗ trợ ảnh png/jpg/webp.")
    return name


@app.get("/api/media")
def media_list():
    """Liệt kê toàn bộ ảnh trong thư viện media (mới nhất trước)."""
    STUDIO_DIR.mkdir(parents=True, exist_ok=True)
    items = []
    for f in STUDIO_DIR.iterdir():
        if not f.is_file() or f.suffix.lower() not in MEDIA_EXTS:
            continue
        try:
            st = f.stat()
        except Exception:
            continue
        # quy ước tên file: {video_id}__{rest}.png -> tách project
        video_id = f.stem.split("__")[0] if "__" in f.name else "nogroup"
        items.append({
            "name": f.name,
            "video_id": video_id,
            "size": st.st_size,
            "mtime": st.st_mtime,
            "url": f"/api/media/file/{f.name}",
        })
    items.sort(key=lambda x: x["mtime"], reverse=True)
    total_size = sum(x["size"] for x in items)
    return {"items": items, "total": len(items), "total_size": total_size}


@app.get("/api/media/file/{name}")
def media_file(name: str):
    safe = _media_safe_name(name)
    p = STUDIO_DIR / safe
    if not p.exists():
        raise HTTPException(status_code=404, detail="File không tồn tại.")
    return FileResponse(str(p))


@app.delete("/api/media/{name}")
def media_delete(name: str):
    safe = _media_safe_name(name)
    p = STUDIO_DIR / safe
    if not p.exists():
        raise HTTPException(status_code=404, detail="File không tồn tại.")
    try:
        p.unlink()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Không xoá được file: {e}")
    return {"ok": True, "name": safe}


class MediaUpload(BaseModel):
    filename: Optional[str] = None
    image: str = ""  # dataURL hoặc base64 thuần
    video_id: Optional[str] = None


@app.post("/api/media/upload")
def media_upload(payload: MediaUpload):
    """Upload 1 ảnh ngoài vào thư viện (để làm ref / dùng lại)."""
    import base64 as _b64u
    import time as _tu
    s = (payload.image or "").strip()
    if not s:
        raise HTTPException(status_code=400, detail="Thiếu dữ liệu ảnh.")
    mime = "image/png"
    try:
        if s.startswith("data:"):
            head, b64 = s.split(",", 1)
            m = re.search(r"data:([^;]+)", head)
            if m:
                mime = m.group(1)
            raw = _b64u.b64decode(b64)
        else:
            raw = _b64u.b64decode(s)
    except Exception:
        raise HTTPException(status_code=400, detail="Ảnh base64 không hợp lệ.")
    if not raw:
        raise HTTPException(status_code=400, detail="Ảnh rỗng.")
    ext = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" }.get(mime, ".png")
    vid = "upload"
    try:
        if payload.video_id:
            vid = _sanitize_video_id(payload.video_id)
    except Exception:
        vid = "upload"
    base = re.sub(r"[^\w\-]+", "_", (payload.filename or "").strip().rsplit(".", 1)[0])[:40] or "img"
    STUDIO_DIR.mkdir(parents=True, exist_ok=True)
    fname = f"{vid}__upload_{base}_{int(_tu.time())}{ext}"
    try:
        (STUDIO_DIR / fname).write_bytes(raw)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Không lưu được file: {e}")
    return {"ok": True, "name": fname, "url": f"/api/media/file/{fname}", "size": len(raw)}


# serve frontend (must be after api routes)
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
