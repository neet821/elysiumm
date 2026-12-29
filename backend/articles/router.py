from __future__ import annotations

from functools import lru_cache
from io import BytesIO
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import unquote

from PIL import Image, ImageOps

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse, JSONResponse, Response

from .store import ArticleForbiddenError, ArticleNotFoundError, ArticleStore, CATEGORY_LABELS, media_type_for


router = APIRouter()


def _raw_suffix(request: Request, prefix: str) -> str:
    raw_path = request.scope.get("raw_path")
    prefix_bytes = prefix.encode("ascii")
    if isinstance(raw_path, bytes) and raw_path.startswith(prefix_bytes):
        return raw_path[len(prefix_bytes) :].partition(b"?")[0].decode("ascii")
    return request.url.path.removeprefix(prefix)


def _not_found() -> JSONResponse:
    return JSONResponse(status_code=404, content={"error": "not_found"})


@router.get("/api/articles")
def list_articles():
    return {"articles": ArticleStore.from_environment().list_articles()}


@router.get("/api/content")
def list_content():
    items = ArticleStore.from_environment().list_articles()
    categories = [
        {"id": content_type, "label": label, "items": [item for item in items if item["contentType"] == content_type]}
        for content_type, label in CATEGORY_LABELS.items()
    ]
    return {"categories": categories, "items": items}


@router.get("/api/content/{content_type}/{slug:path}")
def get_content(content_type: str, slug: str):
    if content_type not in CATEGORY_LABELS or not slug:
        return _not_found()
    try:
        article = ArticleStore.from_environment().get_article(slug)
    except ArticleNotFoundError:
        return _not_found()
    if article["contentType"] != content_type:
        return _not_found()
    return {"article": article, "html": article["html"]}


@router.get("/api/articles/{slug:path}")
def get_article(request: Request, slug: str):
    del slug
    try:
        article = ArticleStore.from_environment().get_article(unquote(_raw_suffix(request, "/api/articles/")))
    except ArticleNotFoundError:
        return _not_found()
    return {"article": article, "html": article["html"]}


_sizes = {"record": 180, "article": 960, "list": 480}
_image_slots = BoundedSemaphore(2)


@lru_cache(maxsize=80)
def _preview(path: Path, revision: int, size: int) -> bytes | None:
    # A changed source gets its own cache key. Always resolve access before lookup.
    try:
        with _image_slots, Image.open(path, formats=["JPEG", "PNG", "WEBP"]) as image:
            if image.width * image.height > 25_000_000 or getattr(image, "is_animated", False):
                return None
            image.thumbnail((size, size), Image.Resampling.LANCZOS)
            output = BytesIO()
            ImageOps.exif_transpose(image).save(output, "WEBP", quality=82, method=2)
            return output.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError):
        return None


@router.get("/media/{remainder:path}")
def get_media(request: Request, remainder: str):
    del remainder
    encoded_slug, separator, encoded_media_path = _raw_suffix(request, "/media/").partition("/")
    if not separator or not encoded_slug:
        return _not_found()
    try:
        path = ArticleStore.from_environment().resolve_media(unquote(encoded_slug), encoded_media_path)
    except ArticleNotFoundError:
        return _not_found()
    except ArticleForbiddenError:
        return JSONResponse(status_code=403, content={"error": "forbidden"})
    size = _sizes.get(request.query_params.get("preview"))
    if size and path.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
        stat = path.stat()
        data = _preview(path, stat.st_mtime_ns, size)
        if data and len(data) < stat.st_size:
            headers = {"Cache-Control": "public, max-age=300, s-maxage=3600",
                       "ETag": f'"{stat.st_mtime_ns:x}-{size}-{len(data)}"'}
            if request.headers.get("if-none-match") == headers["ETag"]:
                return Response(status_code=304, headers=headers)
            return Response(data, media_type="image/webp", headers=headers)
    return FileResponse(path, media_type=media_type_for(path), headers={"cache-control": "public, max-age=300"})
