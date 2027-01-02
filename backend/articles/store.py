from __future__ import annotations

import logging
import os
import stat as file_mode
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from yaml import YAMLError

from .markdown_renderer import (
    MARKDOWN as MARKDOWN,
    _HtmlSanitizer as _HtmlSanitizer,
    _sanitize_html as _sanitize_html,
    quote_path as quote_path,
    render_article,
)
from .note_parser import (
    CATEGORY_LABELS as CATEGORY_LABELS,
    COVER_AREA_PATTERN as COVER_AREA_PATTERN,
    EDIT_INFO_CALLOUT_PATTERN as EDIT_INFO_CALLOUT_PATTERN,
    EXCERPT_KEYS as EXCERPT_KEYS,
    FRONTMATTER_KEYS as FRONTMATTER_KEYS,
    IMAGE_WIKILINK_PATTERN as IMAGE_WIKILINK_PATTERN,
    MARKDOWN_IMAGE_PATTERN as MARKDOWN_IMAGE_PATTERN,
    TITLE_FOLLOWED_YAML_PATTERN as TITLE_FOLLOWED_YAML_PATTERN,
    _classify as _classify,
    _clean_text as _clean_text,
    _date_text as _date_text,
    _first_heading as _first_heading,
    _first_image_reference as _first_image_reference,
    _frontmatter_value as _frontmatter_value,
    _has_frontmatter_value as _has_frontmatter_value,
    _is_template_path as _is_template_path,
    _is_yes as _is_yes,
    _media_reference as _media_reference,
    _normalize_task_list as _normalize_task_list,
    _parse_note as _parse_note,
    _strip_obsidian_cover_area as _strip_obsidian_cover_area,
    _strip_obsidian_edit_panel as _strip_obsidian_edit_panel,
    _strip_obsidian_metadata_match_panel as _strip_obsidian_metadata_match_panel,
    _yaml_data as _yaml_data,
)


logger = logging.getLogger(__name__)
ABOUT_SLUG = "资源库/站点页面/关于本站"


class ArticleNotFoundError(Exception):
    pass


class ArticleForbiddenError(Exception):
    pass


def _is_inside(root: Path, candidate: Path) -> bool:
    try:
        os.path.commonpath((str(root), str(candidate)))
        return os.path.commonpath((str(root), str(candidate))) == str(root)
    except ValueError:
        return False


def _article_sort_date(item: dict[str, Any]) -> datetime:
    for text in (item["publishedAt"], item["date"], item["updatedAt"]):
        try:
            parsed = datetime.fromisoformat(text)
        except ValueError:
            continue
        return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=timezone.utc)
    return datetime.min.replace(tzinfo=timezone.utc)


@lru_cache(maxsize=256)
def _parse_file(file: Path, revision: tuple[int, ...]):
    """Reuse parsed notes while the filesystem revision stays the same."""
    return _parse_note(file.read_text(encoding="utf-8"), file.stem)


class ArticleStore:
    def __init__(self, root_dir: str | Path, media_root: str | Path | None = None, include_root_files: bool = True):
        self.article_root = Path(root_dir).expanduser().resolve()
        self.asset_root = Path(media_root or self.article_root).expanduser().resolve()
        self.include_root_files = include_root_files
        self.cache: dict[str, dict[str, Any]] = {}

    @classmethod
    def from_environment(cls) -> "ArticleStore":
        # Articles are served by FastAPI now.  The default deliberately stays
        # inside the shared root so a release never falls back to a deleted
        # workstation/archive checkout.  Production may still override these
        # roots while the data-to-shared migration is being completed.
        from config import config

        article_root = Path(
            os.getenv("ARTICLE_ROOT", str(config.PUBLIC_SYNC_STORAGE_DIR / "articles"))
        )
        media_root = Path(
            os.getenv("MEDIA_ROOT", str(config.PUBLIC_SYNC_STORAGE_DIR / "media"))
        )
        return cls(article_root, media_root, include_root_files=False)

    def _markdown_files(self) -> list[Path]:
        files: list[Path] = []
        for directory, dirnames, filenames in os.walk(self.article_root):
            dirnames[:] = [name for name in dirnames if not name.startswith(".")]
            for filename in filenames:
                if not filename.startswith(".") and Path(filename).suffix.lower() == ".md":
                    files.append(Path(directory) / filename)
        return files

    def _read_record(self, file: Path, *, about_page: bool = False) -> dict[str, Any] | None:
        relative_path = file.relative_to(self.article_root).as_posix()
        if (Path(relative_path).with_suffix("").as_posix() == ABOUT_SLUG) != about_page:
            return None
        if not self.include_root_files and "/" not in relative_path:
            return None
        if _is_template_path(relative_path):
            return None
        try:
            stat = file.lstat()
            if not file_mode.S_ISREG(stat.st_mode):
                return None
            revision = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
            data, body, parsed_title, cover, excerpt = _parse_file(file, revision)
        except (OSError, ValueError, YAMLError):
            logger.warning("跳过无法读取或解析的笔记 %s", relative_path)
            return None
        if about_page and data.get("type") != "site-page":
            return None
        classification = ("article", "article") if about_page else _classify(relative_path, data)
        if not classification:
            return None
        content_type, type_name = classification
        raw_type = _clean_text(data.get("type") or data.get("kind") or data.get("content_type")).lower()
        parts = [part.lower() for part in Path(relative_path).parts]
        managed_title = content_type in {"article", "essay", "record"} and (
            raw_type in {"article", "essay", "movie", "album", "book", "game"}
            or any(part in {"文章", "随笔", "记录", "articles", "essays", "records"} for part in parts)
        )
        sync_keys = ("同步到网站", "sync_to_site", "syncToSite")
        sync_value = _frontmatter_value(data, sync_keys)
        legacy_published = data.get("published")
        if isinstance(legacy_published, bool):
            legacy_published = None
        published_at = (
            data.get("published_at") or data.get("publishedAt") or legacy_published
            or data.get("created_at") or data.get("createdAt") or data.get("date") or data.get("created")
        )
        item: dict[str, Any] = {
            "slug": str(Path(relative_path).with_suffix("")).replace(os.sep, "/"),
            "title": file.stem if managed_title else parsed_title,
            "excerpt": excerpt,
            "cover": cover,
            "date": _date_text(data.get("date") or legacy_published or data.get("created") or data.get("taken_at") or data.get("watched_at") or data.get("listened_at") or data.get("read_at") or data.get("played_at")),
            "tags": [_clean_text(value) for value in data.get("tags", [])] if isinstance(data.get("tags"), list) else [],
            "category": _clean_text(data.get("category") or data.get("type") or data.get("content_type")),
            "type": type_name,
            "contentType": content_type,
            "categoryLabel": CATEGORY_LABELS[content_type],
            "published": _is_yes(sync_value) if about_page else (
                content_type not in {"article", "essay"}
                or not _has_frontmatter_value(data, sync_keys)
                or _is_yes(sync_value)
            ),
            "link": data.get("link") is not False,
            "publishedAt": published_at.isoformat() if isinstance(published_at, datetime) else _date_text(published_at),
            "createdAt": _date_text(data.get("created_at") or data.get("createdAt")),
            "updatedAt": _date_text(data.get("updated_at") or data.get("updatedAt")) or datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat().replace("+00:00", "Z"),
            "location": _clean_text(data.get("location") or data.get("地点")),
            "author": _clean_text(data.get("author") or data.get("creator") or data.get("作者") or data.get("director") or data.get("导演")),
            "year": _clean_text(data.get("year") or data.get("年份")),
            "country": _clean_text(data.get("country") or data.get("国家")),
            "language": _clean_text(data.get("language") or data.get("语言")),
            "review": _clean_text(data.get("review") or data.get("个人评论")),
        }
        if not item["cover"] and content_type == "photo":
            image = IMAGE_WIKILINK_PATTERN.search(body)
            if image:
                item["cover"] = image.group(1).strip()
        if item["published"]:
            self.cache[item["slug"]] = {**item, "file": file, "body": body, "directory": file.parent}
        return item

    def list_articles(self) -> list[dict[str, Any]]:
        self.cache.clear()
        items = [item for file in self._markdown_files() if (item := self._read_record(file)) and item["published"]]
        return sorted(items, key=_article_sort_date, reverse=True)

    def _find_record(self, slug: str, *, about_page: bool = False) -> dict[str, Any]:
        # Slugs are paths relative to the article root. Match the same visible
        # directories and case-insensitive extension as the public listing.
        parts = slug.split("/")
        if any(not part or part.startswith(".") for part in parts):
            raise ArticleNotFoundError()
        parent = self.article_root.joinpath(*parts[:-1])
        try:
            if parent.resolve(strict=True) != parent:
                raise ArticleNotFoundError()
            for file in parent.iterdir():
                if file.stem == parts[-1] and file.suffix.lower() == ".md":
                    item = self._read_record(file, about_page=about_page)
                    if item and item["published"]:
                        return self.cache[slug]
        except (OSError, RuntimeError, ValueError):
            pass
        raise ArticleNotFoundError()

    def get_article(self, slug: str) -> dict[str, Any]:
        return render_article(self._find_record(slug))

    def get_about_page(self) -> dict[str, Any]:
        return render_article(self._find_record(ABOUT_SLUG, about_page=True))

    def _find_by_name(self, name: str) -> Path | None:
        for directory, dirnames, filenames in os.walk(self.article_root):
            dirnames[:] = [item for item in dirnames if not item.startswith(".")]
            if name in filenames:
                return Path(directory) / name
        return None

    def resolve_media(self, slug: str, relative_path: str) -> Path:
        record = self._find_record(slug, about_page=slug == ABOUT_SLUG)
        decoded = unquote(relative_path)
        if Path(decoded).suffix.lower() == ".md":
            raise ArticleForbiddenError()
        for candidate, root in ((Path(record["directory"]) / decoded, Path(record["directory"])), (self.asset_root / decoded, self.asset_root)):
            candidate = candidate.resolve(strict=False)
            root = root.resolve()
            if _is_inside(root, candidate):
                if candidate.suffix.lower() != ".md" and candidate.is_file():
                    return candidate
                fallback = self._find_by_name(Path(decoded).name)
                if fallback:
                    fallback = fallback.resolve(strict=False)
                    if fallback.suffix.lower() != ".md" and (
                        _is_inside(self.article_root, fallback) or _is_inside(self.asset_root, fallback)
                    ):
                        return fallback
        raise ArticleForbiddenError()


def media_type_for(path: Path) -> str:
    node_types = {
        ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".pdf": "application/pdf",
    }
    return node_types.get(path.suffix.lower(), "application/octet-stream")
