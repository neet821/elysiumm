"""Read local audio tags once on upload. Only publish a resized JPEG."""
from io import BytesIO
from pathlib import Path

import mutagen
from PIL import Image, ImageOps


def read_tags(path: Path, cover: bytes | None = None) -> dict:
    tags = {}
    try:
        audio = mutagen.File(path)
        if audio is not None:
            tags["duration"] = float(audio.info.length)
            easy = mutagen.File(path, easy=True)
            for key in ("title", "artist", "album"):
                values = easy.get(key) if easy else None
                if values:
                    tags[key] = str(values[0])[:160]
            if not cover:
                pictures = getattr(audio, "pictures", None)
                if pictures:
                    cover = next((pic for pic in pictures if pic.type == 3), pictures[0]).data
                elif audio.tags and hasattr(audio.tags, "getall"):
                    images = audio.tags.getall("APIC")
                    if images:
                        cover = next((pic for pic in images if pic.type == 3), images[0]).data
                elif audio.get("covr"):
                    cover = audio["covr"][0]
    except (mutagen.MutagenError, OSError, ValueError, TypeError, KeyError):
        pass
    if cover and len(cover) <= 12 * 1024 * 1024:
        try:
            with Image.open(BytesIO(cover), formats=["JPEG", "PNG", "WEBP"]) as image:
                if image.width * image.height <= 25_000_000:
                    image.thumbnail((640, 640))
                    ImageOps.exif_transpose(image).convert("RGB").save(path.with_suffix(".jpg"), quality=88)
        except (OSError, ValueError, Image.DecompressionBombError):
            pass
    return tags
