"""Small shared radio state used by the site rail.

The state is deliberately kept outside the database.  A radio track is a
runtime concern and a JSON file keeps it available across API workers without
adding a migration to the application's content schema.
"""

from __future__ import annotations

import json
import mimetypes
import os
import re
import secrets
import tempfile
import time
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from pydantic import BaseModel, Field, field_validator

from config import config
from dependencies import get_current_admin
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, RedirectResponse
from database import get_db
import audio_resolver
import catalog_repository
from music_provider_runtime import music_provider_registry
from radio_metadata import read_tags
from video_files import video_file_response


PUBLIC_PREFIX = "/uploads/radio/"
ALLOWED_AUDIO_EXTENSIONS = {".mp3", ".m4a", ".aac", ".wav", ".ogg", ".flac", ".webm"}
ALLOWED_AUDIO_TYPES = {
    "audio/aac", "audio/flac", "audio/m4a", "audio/mp4", "audio/mpeg",
    "audio/ogg", "audio/wav", "audio/webm", "application/ogg",
}
MAX_RADIO_FILE_SIZE = min(int(getattr(config, "MAX_ADMIN_FILE_SIZE", 100 * 1024 * 1024)), 200 * 1024 * 1024)
MAX_RADIO_POSITION_SECONDS = 365 * 24 * 60 * 60
MAX_RADIO_LYRICS_SIZE = 128 * 1024
RADIO_FILE_NAME = re.compile(r"^[a-f0-9]{32}(?:" + "|".join(re.escape(ext) for ext in sorted(ALLOWED_AUDIO_EXTENSIONS)) + r")$")
RADIO_KEY = re.compile(r"^[a-f0-9]{32}$")

router = APIRouter(tags=["radio"])


def _root() -> Path:
    root = Path(config.PRIVATE_STORAGE_DIR).expanduser().resolve() / "radio"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _upload_root() -> Path:
    root = Path(config.UPLOAD_DIR).expanduser().resolve() / "radio"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _state_path() -> Path:
    return _root() / "state.json"


def _now_ms() -> int:
    return time.time_ns() // 1_000_000


def _read_state() -> dict:
    try:
        state = json.loads(_state_path().read_text(encoding="utf-8"))
        if not isinstance(state, dict):
            raise ValueError
    except (OSError, ValueError, json.JSONDecodeError):
        state = {}
    try:
        position = max(0.0, float(state.get("position") or 0.0))
    except (TypeError, ValueError):
        position = 0.0
    try:
        updated_at_ms = int(state.get("updated_at_ms") or _now_ms())
    except (TypeError, ValueError):
        updated_at_ms = _now_ms()
    return {
        "title": str(state.get("title") or ""),
        "artist": str(state.get("artist") or ""),
        "album": str(state.get("album") or ""),
        "duration": float(state.get("duration") or 0),
        "artwork": str(state.get("artwork") or ""),
        "audio_url": str(state.get("audio_url") or ""),
        "playing": bool(state.get("playing", False)),
        "position": position,
        "updated_at_ms": updated_at_ms,
    }


def _write_state(state: dict) -> dict:
    path = _state_path()
    payload = json.dumps(state, ensure_ascii=False, separators=(",", ":"))
    fd, temporary = tempfile.mkstemp(prefix="state-", suffix=".json", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)
    return state


def _public_state() -> dict:
    state = _read_state()
    return _public_state_from_state(state)


class RadioUpdate(BaseModel):
    title: str = Field(default="", max_length=160)
    album: str = Field(default="", max_length=160)
    duration: float = Field(default=0, ge=0, le=86400)
    artist: str = Field(default="", max_length=160)
    audio_url: str = Field(default="", max_length=500)
    playing: bool = False
    position: float = Field(default=0.0, ge=0, le=MAX_RADIO_POSITION_SECONDS)

    @field_validator("title", "artist", "audio_url")
    @classmethod
    def trim_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("audio_url")
    @classmethod
    def local_audio_only(cls, value: str) -> str:
        if re.fullmatch(r"/api/radio/netease/[1-9][0-9]{0,17}(?:\?version=[0-9]{1,32})?", value):
            if _read_state()["audio_url"] != value:
                raise ValueError("请重新选歌")
            return value
        if value:
            filename = value.removeprefix(PUBLIC_PREFIX)
            if not value.startswith(PUBLIC_PREFIX) or not RADIO_FILE_NAME.fullmatch(filename):
                raise ValueError("音频必须使用站内上传地址")
            if not (_upload_root() / filename).is_file():
                raise ValueError("音频文件不存在")
        return value


@router.get("/api/radio")
def radio_state():
    return _public_state()


@router.put("/api/admin/radio")
def update_radio(payload: RadioUpdate, _admin=Depends(get_current_admin)):
    state = payload.model_dump()
    if state["audio_url"].startswith("/api/radio/netease/"):
        current = _read_state()
        if state["audio_url"] != current["audio_url"]:
            raise HTTPException(409, "歌曲已更换")
        state["artwork"] = current["artwork"]
    state["updated_at_ms"] = _now_ms()
    return _public_state_from_state(_write_state(state))


def _public_state_from_state(state: dict) -> dict:
    now = _now_ms()
    name = Path(state["audio_url"]).name
    cover = state.get("artwork", "")
    lyrics = ""
    if RADIO_FILE_NAME.fullmatch(name):
        key = Path(name).stem
        if (_upload_root() / name).with_suffix(".jpg").is_file():
            cover = f"/api/radio/cover/{key}"
        if (_upload_root() / name).with_suffix(".lrc").is_file():
            lyrics = f"/api/radio/lyrics/{key}"
    return {**state, "cover_url": cover, "lyrics_url": lyrics, "position": round(state["position"], 3), "server_now_ms": now}


async def _catalog_url(db, track_id: int, version: str | None = None):
    try:
        result = await audio_resolver.resolve_audio(
            db, track_id, music_provider_registry, provider="netease", provider_track_id=version,
        )
    except audio_resolver.CanonicalTrackNotFound as exc:
        raise HTTPException(404, "曲目不存在") from exc
    if result.get("resolution_status") == "temporary_failure":
        raise HTTPException(503, "网易云连接失败，请稍后再试")
    if not result.get("playback_url") or result.get("provider") != "netease":
        raise HTTPException(409, "当前曲库账号无法播放这首歌，请换一个版本")
    return result["playback_url"]


def _netease_station_url(track_id: int, version: str | None) -> str:
    base = f"/api/radio/netease/{track_id}"
    return f"{base}?version={version}" if version else base


@router.post("/api/admin/radio/netease/{track_id}")
async def choose_netease(
    track_id: int, version: str | None = Query(None, pattern=r"^[0-9]{1,32}$"),
    _admin=Depends(get_current_admin), db=Depends(get_db),
):
    item = catalog_repository.canonical_payload(db, track_id)
    if not item or not any(p["provider"] == "netease" for p in item["providers"]):
        raise HTTPException(404, "网易云曲目不存在")
    selected = item
    if version:
        mapping = catalog_repository.provider_mapping(db, "netease", version)
        if not mapping or mapping.canonical_track_id != track_id:
            raise HTTPException(404, "网易云曲目版本不存在")
        selected = {**item, **json.loads(mapping.metadata_json or "{}")}
    await _catalog_url(db, track_id, version)
    state = {
        "title": (selected["title"] or "")[:160], "artist": (selected["artist"] or "")[:160],
        "album": (selected["album"] or "")[:160], "duration": selected["duration_seconds"] or 0,
        "artwork": catalog_repository.safe_artwork_url(selected["artwork_url"]) or "",
        "playing": True, "position": 0, "audio_url": _netease_station_url(track_id, version),
        "updated_at_ms": _now_ms(),
    }
    return _public_state_from_state(_write_state(state))


@router.get("/api/radio/netease/{track_id}")
async def station_stream(
    track_id: int, version: str | None = Query(None, pattern=r"^[0-9]{1,32}$"),
    db=Depends(get_db),
):
    if _read_state()["audio_url"] != _netease_station_url(track_id, version):
        raise HTTPException(404, "当前没有播放这首歌")
    return RedirectResponse(await _catalog_url(db, track_id, version), headers={"Cache-Control": "no-store"})


@router.get("/api/radio/cover/{key}")
def radio_cover(key: str):
    path = _upload_root() / f"{key}.jpg"
    if not RADIO_KEY.fullmatch(key) or not path.is_file() or path.is_symlink():
        raise HTTPException(404, "没有封面")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=86400"})


@router.get("/api/radio/lyrics/{key}")
def radio_lyrics(key: str):
    path = _upload_root() / f"{key}.lrc"
    if not RADIO_KEY.fullmatch(key) or not path.is_file() or path.is_symlink():
        raise HTTPException(404, "没有歌词")
    return FileResponse(path, media_type="text/plain; charset=utf-8", headers={"Cache-Control": "public, max-age=86400"})


def _has_audio_header(path: Path, extension: str) -> bool:
    """Reject renamed text/HTML files while keeping common audio containers."""
    with path.open("rb") as stream:
        header = stream.read(32)
    if extension == ".wav":
        return header[:4] == b"RIFF" and header[8:12] == b"WAVE"
    if extension == ".ogg":
        return header.startswith(b"OggS")
    if extension == ".flac":
        return header.startswith(b"fLaC")
    if extension in {".m4a", ".aac"}:
        return header.startswith(b"ID3") or header[4:8] == b"ftyp" or header[:2] in {b"\xff\xf1", b"\xff\xf9"}
    if extension == ".webm":
        return header.startswith(b"\x1a\x45\xdf\xa3")
    # MP3 files may start with an ID3 tag or an MPEG frame sync.
    return header.startswith(b"ID3") or len(header) >= 2 and header[0] == 0xFF and header[1] & 0xE0 == 0xE0


@router.post("/api/admin/radio/audio", status_code=status.HTTP_201_CREATED)
async def upload_radio_audio(file: UploadFile = File(...), cover: UploadFile | None = File(None), lyrics: UploadFile | None = File(None), _admin=Depends(get_current_admin)):
    filename = Path(file.filename or "").name
    extension = Path(filename).suffix.lower()
    if extension not in ALLOWED_AUDIO_EXTENSIONS or (file.content_type and file.content_type.lower() not in ALLOWED_AUDIO_TYPES):
        raise HTTPException(status_code=415, detail="仅支持常见音频文件")
    image = await cover.read(12 * 1024 * 1024 + 1) if cover else None
    if image and len(image) > 12 * 1024 * 1024:
        raise HTTPException(413, "封面不能超过 12 MB")
    lyric_bytes = None
    if lyrics:
        if Path(lyrics.filename or "").suffix.lower() != ".lrc":
            raise HTTPException(415, "歌词文件必须是 .lrc 格式")
        lyric_bytes = await lyrics.read(MAX_RADIO_LYRICS_SIZE + 1)
        if len(lyric_bytes) > MAX_RADIO_LYRICS_SIZE:
            raise HTTPException(413, "歌词文件不能超过 128 KB")
        try:
            lyric_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise HTTPException(415, "歌词文件必须使用 UTF-8 编码") from exc
    target = _upload_root() / f"{secrets.token_hex(16)}{extension}"
    total = 0
    try:
        with target.open("xb") as output:
            while chunk := await file.read(1024 * 1024):
                total += len(chunk)
                if total > MAX_RADIO_FILE_SIZE:
                    raise HTTPException(status_code=413, detail="音频文件超过大小限制")
                output.write(chunk)
        if not _has_audio_header(target, extension):
            raise HTTPException(status_code=415, detail="音频文件格式无法识别")
    except HTTPException:
        target.unlink(missing_ok=True)
        raise
    except Exception as exc:
        target.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="音频上传失败") from exc
    tags = await run_in_threadpool(read_tags, target, image)
    if cover and not target.with_suffix(".jpg").is_file():
        target.unlink(missing_ok=True)
        raise HTTPException(415, "无法读取封面，请换一张 JPG、PNG 或 WebP 图片")
    if lyric_bytes is not None:
        try:
            target.with_suffix(".lrc").write_bytes(lyric_bytes)
        except Exception as exc:
            target.unlink(missing_ok=True)
            target.with_suffix(".jpg").unlink(missing_ok=True)
            raise HTTPException(status_code=500, detail="歌词上传失败") from exc
    return {**tags, "audio_url": f"{PUBLIC_PREFIX}{target.name}", "size": total, "content_type": file.content_type or ""}

# Serve before the generic uploads mount. Browsers need byte ranges to join
# a broadcast partway through a song, even on older Starlette versions.
@router.api_route("/uploads/radio/{filename}", methods=["GET", "HEAD"])
def radio_audio(filename: str, request: Request):
    path = _upload_root() / filename
    if not RADIO_FILE_NAME.fullmatch(filename) or not path.is_file() or path.is_symlink():
        raise HTTPException(status_code=404, detail="找不到音频")
    return video_file_response(
        request, path, filename=filename, chunk_size=128 * 1024,
        media_type=mimetypes.guess_type(filename)[0] or "application/octet-stream",
    )
