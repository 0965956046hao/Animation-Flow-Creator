"""SQLite storage thay cho file JSON rời rạc.

- DB: backend/data/app.db (WAL mode, kết nối ngắn hạn mỗi thao tác -> thread-safe)
- Bảng projects: fetch/rewrite/analyze/studio lưu dạng JSON TEXT
- Bảng mappings: bảng đổi tên nhân vật/địa danh
- Bảng settings: cấu hình chung (key/value), có defaults
- Migrate 1 lần duy nhất từ data/projects/*.json + data/mappings/*.json vào DB.
  File JSON cũ GIỮ NGUYÊN làm backup, không xoá.
- Assets/media (ảnh studio, browser-profile...) VẪN LƯU FILE như cũ.
"""
import json as _json
import sqlite3 as _sq
import threading as _th
from datetime import datetime as _dt
from pathlib import Path as _Path

DATA_DIR = _Path(__file__).parent / "data"
DB_PATH = DATA_DIR / "app.db"
PROJECTS_JSON_DIR = DATA_DIR / "projects"
MAPPINGS_JSON_DIR = DATA_DIR / "mappings"

_lock = _th.Lock()

SETTING_DEFAULTS = {
    "gemini_api_key": "",    # key dùng chung cho rewrite/analyze/gen ảnh
    "text_model": "",        # "" = auto (fallback code cũ)
    "image_model": "",       # "" = auto
    "studio_engine": "gemini",  # gemini | chatgpt
    "transcript_lang": "",   # "" = AUTO
}
SETTING_KEYS = set(SETTING_DEFAULTS)


def _now() -> str:
    return _dt.now().isoformat(timespec="seconds")


def _connect():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    cx = _sq.connect(str(DB_PATH), timeout=30)
    cx.row_factory = _sq.Row
    try:
        cx.execute("PRAGMA journal_mode=WAL")
        cx.execute("PRAGMA busy_timeout=10000")
    except Exception:
        pass
    return cx


def init_db():
    with _lock, _connect() as cx:
        cx.execute("""CREATE TABLE IF NOT EXISTS projects(
            video_id TEXT PRIMARY KEY, fetch TEXT, rewrite TEXT,
            analyze TEXT, studio TEXT, updated TEXT)""")
        cx.execute("""CREATE TABLE IF NOT EXISTS mappings(
            video_id TEXT PRIMARY KEY, mapping TEXT, note TEXT, updated TEXT)""")
        cx.execute("""CREATE TABLE IF NOT EXISTS settings(
            key TEXT PRIMARY KEY, value TEXT, updated TEXT)""")
        cx.execute("""CREATE TABLE IF NOT EXISTS prompts(
            key TEXT PRIMARY KEY, template TEXT, updated TEXT)""")
        cx.commit()
    _migrate_json_once()


def _get_setting_raw(cx, key: str):
    r = cx.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return r["value"] if r else None


def _migrate_json_once():
    """Migrate JSON cũ -> DB đúng 1 lần (cờ _migrated_json_v1 trong settings)."""
    with _lock, _connect() as cx:
        if _get_setting_raw(cx, "_migrated_json_v1") == "1":
            return
        # projects
        if PROJECTS_JSON_DIR.exists():
            for f in PROJECTS_JSON_DIR.glob("*.json"):
                try:
                    d = _json.loads(f.read_text(encoding="utf-8"))
                except Exception:
                    continue
                vid = d.get("video_id") or f.stem
                cx.execute(
                    """INSERT INTO projects(video_id,fetch,rewrite,analyze,studio,updated)
                       VALUES(?,?,?,?,?,?)
                       ON CONFLICT(video_id) DO NOTHING""",
                    (vid, _j(d.get("fetch")), _j(d.get("rewrite")),
                     _j(d.get("analyze")), _j(d.get("studio")),
                     d.get("updated") or _now()))
        # mappings (file dạng {"video_id","mapping":{...},"note","updated"})
        if MAPPINGS_JSON_DIR.exists():
            for f in MAPPINGS_JSON_DIR.glob("*.json"):
                try:
                    d = _json.loads(f.read_text(encoding="utf-8"))
                except Exception:
                    continue
                vid = d.get("video_id") or f.stem
                cx.execute(
                    """INSERT INTO mappings(video_id,mapping,note,updated)
                       VALUES(?,?,?,?)
                       ON CONFLICT(video_id) DO NOTHING""",
                    (vid, _j(d.get("mapping") or {}),
                     d.get("note") or "", d.get("updated") or _now()))
        cx.execute("INSERT OR REPLACE INTO settings(key,value,updated) VALUES(?,?,?)",
                   ("_migrated_json_v1", "1", _now()))
        cx.commit()


def _j(obj) -> str:
    return _json.dumps(obj, ensure_ascii=False) if obj is not None else None


def _p(s):
    if s is None:
        return None
    try:
        return _json.loads(s)
    except Exception:
        return None


# ---------- projects ----------
def project_upsert(video_id: str, patch: dict) -> dict:
    with _lock, _connect() as cx:
        r = cx.execute("SELECT * FROM projects WHERE video_id=?", (video_id,)).fetchone()
        cur = dict(r) if r else {}
        for k in ("fetch", "rewrite", "analyze", "studio"):
            if patch.get(k) is not None:
                cur[k] = _j(patch[k])
        cur["video_id"] = video_id
        cur["updated"] = _now()
        cx.execute(
            """INSERT INTO projects(video_id,fetch,rewrite,analyze,studio,updated)
               VALUES(:video_id,:fetch,:rewrite,:analyze,:studio,:updated)
               ON CONFLICT(video_id) DO UPDATE SET
               fetch=excluded.fetch, rewrite=excluded.rewrite,
               analyze=excluded.analyze, studio=excluded.studio,
               updated=excluded.updated""",
            {"video_id": video_id, "fetch": cur.get("fetch"), "rewrite": cur.get("rewrite"),
             "analyze": cur.get("analyze"), "studio": cur.get("studio"),
             "updated": cur["updated"]})
        cx.commit()
        return {"video_id": video_id, "fetch": _p(cur.get("fetch")),
                "rewrite": _p(cur.get("rewrite")), "analyze": _p(cur.get("analyze")),
                "studio": _p(cur.get("studio")), "updated": cur["updated"]}


def project_get(video_id: str):
    with _connect() as cx:
        r = cx.execute("SELECT * FROM projects WHERE video_id=?", (video_id,)).fetchone()
        if not r:
            return None
        return {"video_id": r["video_id"], "fetch": _p(r["fetch"]),
                "rewrite": _p(r["rewrite"]), "analyze": _p(r["analyze"]),
                "studio": _p(r["studio"]), "updated": r["updated"]}


def project_list_all():
    with _connect() as cx:
        rows = cx.execute("SELECT * FROM projects ORDER BY updated DESC").fetchall()
        return [{"video_id": r["video_id"], "fetch": _p(r["fetch"]),
                 "rewrite": _p(r["rewrite"]), "analyze": _p(r["analyze"]),
                 "studio": _p(r["studio"]), "updated": r["updated"]} for r in rows]


def project_delete(video_id: str):
    with _lock, _connect() as cx:
        cx.execute("DELETE FROM projects WHERE video_id=?", (video_id,))
        cx.commit()


def project_clear_analysis(video_id: str) -> bool:
    """Xoá kết quả phân tích của project (giữ fetch/rewrite/studio). Trả về True nếu có project."""
    with _lock, _connect() as cx:
        cur = cx.execute("UPDATE projects SET analyze=NULL, updated=? WHERE video_id=?",
                         (_now(), video_id))
        cx.commit()
        return (cur.rowcount or 0) > 0


# ---------- mappings ----------
def mapping_save(video_id: str, mapping: dict, note: str = "") -> dict:
    mapping = mapping or {}
    with _lock, _connect() as cx:
        r = cx.execute("SELECT * FROM mappings WHERE video_id=?", (video_id,)).fetchone()
        old = _p(r["mapping"]) if r and r["mapping"] else {}
        old = old if isinstance(old, dict) else {}
        merged = {
            "video_id": video_id,
            "characters": {**(old.get("characters") or {}),
                           **(mapping.get("characters") or {})},
            "places": {**(old.get("places") or {}),
                       **(mapping.get("places") or {})},
            "note": note or old.get("note", ""),
        }
        cx.execute(
            """INSERT INTO mappings(video_id,mapping,note,updated) VALUES(?,?,?,?)
               ON CONFLICT(video_id) DO UPDATE SET
               mapping=excluded.mapping, note=excluded.note, updated=excluded.updated""",
            (video_id, _j(merged), merged["note"], _now()))
        cx.commit()
        return {"video_id": video_id, "mapping": merged, "updated": _now()}


def mapping_get(video_id: str):
    with _connect() as cx:
        r = cx.execute("SELECT * FROM mappings WHERE video_id=?", (video_id,)).fetchone()
        if not r:
            return None
        return {"video_id": r["video_id"], "mapping": _p(r["mapping"]) or {},
                "note": r["note"] or "", "updated": r["updated"]}


# ---------- prompts (override template LLM/ảnh, mặc định nằm ở backend/prompts.py) ----------
def prompt_override_get(key: str):
    with _connect() as cx:
        r = cx.execute("SELECT template FROM prompts WHERE key=?", (key,)).fetchone()
        return r["template"] if r and r["template"] else None


def prompt_overrides_all() -> dict:
    with _connect() as cx:
        out = {}
        for r in cx.execute("SELECT key,template,updated FROM prompts"):
            out[r["key"]] = r["template"]
            out[r["key"] + "__updated"] = r["updated"] or ""
        return out


def prompt_override_set(key: str, template: str):
    with _lock, _connect() as cx:
        cx.execute("INSERT OR REPLACE INTO prompts(key,template,updated) VALUES(?,?,?)",
                   (key, template, _now()))
        cx.commit()


def prompt_override_reset(key: str):
    with _lock, _connect() as cx:
        cx.execute("DELETE FROM prompts WHERE key=?", (key,))
        cx.commit()


# ---------- settings ----------
def settings_all() -> dict:
    out = dict(SETTING_DEFAULTS)
    with _connect() as cx:
        for r in cx.execute("SELECT key,value FROM settings"):
            if r["key"] in SETTING_KEYS:
                out[r["key"]] = r["value"] if r["value"] is not None else ""
    return out


def settings_set(key: str, value: str) -> dict:
    if key not in SETTING_KEYS:
        raise KeyError(f"unknown setting: {key}")
    with _lock, _connect() as cx:
        cx.execute("INSERT OR REPLACE INTO settings(key,value,updated) VALUES(?,?,?)",
                   (key, value or "", _now()))
        cx.commit()
    return settings_all()
