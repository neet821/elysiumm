from io import BytesIO
from PIL import Image
import os
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient


BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
os.environ.setdefault("SECRET_KEY", "radio-test-secret")

import routers.radio as radio  # noqa: E402
from dependencies import get_current_admin  # noqa: E402


class RadioRouterTest(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.TemporaryDirectory()
        base = Path(self.root.name)
        for key in ("PRIVATE_STORAGE_DIR", "UPLOAD_DIR"):
            self.addCleanup(setattr, radio.config, key, getattr(radio.config, key))
        radio.config.PRIVATE_STORAGE_DIR = base / "private"
        radio.config.UPLOAD_DIR = base / "uploads"
        self.app = FastAPI()
        self.app.include_router(radio.router)
        self.client = TestClient(self.app)

    def tearDown(self):
        self.app.dependency_overrides.clear()
        self.root.cleanup()

    def authorize_admin(self):
        self.app.dependency_overrides[get_current_admin] = lambda: object()

    def test_public_state_defaults_and_preserves_saved_position(self):
        self.assertEqual(self.client.get("/api/radio").status_code, 200)
        initial = self.client.get("/api/radio").json()
        self.assertEqual(initial["position"], 0.0)
        self.authorize_admin()
        response = self.client.put(
            "/api/admin/radio",
            json={"title": "夜间电台", "artist": "测试", "playing": True, "position": 90001},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["position"], 90001.0)
        self.assertEqual(self.client.get("/api/radio").json()["position"], 90001.0)

    def test_admin_mutation_requires_authentication(self):
        response = self.client.put("/api/admin/radio", json={"title": "blocked"})
        self.assertEqual(response.status_code, 401)

    def test_upload_returns_exact_generated_filename_and_update_accepts_it(self):
        self.authorize_admin()
        wav = b"RIFF" + (b"\x00" * 4) + b"WAVEfmt " + (b"\x00" * 24)
        response = self.client.post(
            "/api/admin/radio/audio",
            files={"file": ("track.wav", wav, "audio/wav")},
        )
        self.assertEqual(response.status_code, 201)
        audio_url = response.json()["audio_url"]
        filename = audio_url.removeprefix(radio.PUBLIC_PREFIX)
        self.assertRegex(filename, r"^[a-f0-9]{32}\.wav$")
        self.assertTrue((Path(radio.config.UPLOAD_DIR) / "radio" / filename).is_file())
        partial = self.client.get(audio_url, headers={"Range": "bytes=8-11"})
        self.assertEqual(partial.status_code, 206)
        self.assertEqual(partial.content, b"WAVE")
        self.assertEqual(partial.headers["content-range"], f"bytes 8-11/{len(wav)}")
        self.assertEqual(self.client.get(audio_url, headers={"Range": "bytes=500-"}).status_code, 416)
        updated = self.client.put(
            "/api/admin/radio",
            json={"audio_url": audio_url, "position": 90_001},
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json()["audio_url"], audio_url)

    def test_custom_cover_published_as_resized_jpeg(self):
        self.authorize_admin()
        image = BytesIO()
        Image.new("RGB", (900, 450)).save(image, "PNG")
        wav = b"RIFF" + bytes(4) + b"WAVEfmt " + bytes(24)
        uploaded = self.client.post("/api/admin/radio/audio", files={
            "file": ("track.wav", wav, "audio/wav"),
            "cover": ("album.png", image.getvalue(), "image/png"),
        })
        self.assertEqual(uploaded.status_code, 201)
        state = self.client.put("/api/admin/radio", json={
            "audio_url": uploaded.json()["audio_url"], "album": "专辑", "duration": 198,
        })
        self.assertEqual(state.status_code, 200)
        public = self.client.get("/api/radio").json()
        self.assertEqual((public["album"], public["duration"]), ("专辑", 198))
        response = self.client.get(public["cover_url"])
        self.assertEqual(response.headers["content-type"], "image/jpeg")
        with Image.open(BytesIO(response.content)) as thumb:
            self.assertEqual(thumb.size, (640, 320))

    def test_lrc_upload_is_published_as_utf8_text(self):
        self.authorize_admin()
        wav = b"RIFF" + bytes(4) + b"WAVEfmt " + bytes(24)
        lyrics = "[00:01.20]第一句\n[00:04.50]第二句\n".encode("utf-8")
        uploaded = self.client.post("/api/admin/radio/audio", files={
            "file": ("track.wav", wav, "audio/wav"),
            "lyrics": ("track.lrc", lyrics, "text/plain"),
        })
        self.assertEqual(uploaded.status_code, 201)
        audio_url = uploaded.json()["audio_url"]
        updated = self.client.put("/api/admin/radio", json={"audio_url": audio_url})
        self.assertEqual(updated.status_code, 200)
        lyrics_url = updated.json()["lyrics_url"]
        response = self.client.get(lyrics_url)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["content-type"].startswith("text/plain"))
        self.assertEqual(response.content, lyrics)

    def test_lrc_upload_rejects_wrong_encoding_extension_and_size(self):
        self.authorize_admin()
        wav = b"RIFF" + bytes(4) + b"WAVEfmt " + bytes(24)
        cases = (
            ("track.txt", b"[00:01]line", 415),
            ("track.lrc", b"\xff\xfe", 415),
            ("track.lrc", b"x" * (radio.MAX_RADIO_LYRICS_SIZE + 1), 413),
        )
        for filename, lyrics, expected in cases:
            with self.subTest(filename=filename, expected=expected):
                response = self.client.post("/api/admin/radio/audio", files={
                    "file": ("track.wav", wav, "audio/wav"),
                    "lyrics": (filename, lyrics, "text/plain"),
                })
                self.assertEqual(response.status_code, expected)

    def test_station_switch_checks_source_before_replacing_and_only_serves_current(self):
        path = "/api/admin/radio/netease/42"
        self.assertEqual(self.client.post(path).status_code, 401)
        self.authorize_admin()
        self.app.dependency_overrides[radio.get_db] = lambda: object()
        self.client.put("/api/admin/radio", json={"title": "原曲"})
        item = dict(title="曲目", artist="歌手", album="专辑", duration_seconds=164,
                    artwork_url="https://example.org/cover.jpg", providers=[{"provider":"netease"}])
        with patch.object(radio.catalog_repository, "canonical_payload", return_value=item), \
                patch.object(radio.audio_resolver, "resolve_audio") as resolve:
            resolve.return_value = {"playback_url": None}
            self.assertEqual(self.client.post(path).status_code, 409)
            self.assertEqual(self.client.get("/api/radio").json()["title"], "原曲")
            resolve.return_value = {"provider":"netease", "playback_url":"https://example.org/audio"}
            state = self.client.post(path).json()
            self.assertEqual(state["audio_url"], "/api/radio/netease/42")
            self.assertEqual(state["cover_url"], item["artwork_url"])
            self.assertNotIn("https://example.org/audio", str(state))
            self.assertEqual(self.client.get("/api/radio/netease/41").status_code, 404)
            self.assertEqual(self.client.get(state["audio_url"], follow_redirects=False).status_code, 307)
            state["position"] = 22
            self.assertEqual(self.client.put("/api/admin/radio", json=state).json()["position"], 22)

    def test_station_switch_preserves_explicit_provider_recording(self):
        from types import SimpleNamespace

        self.authorize_admin()
        self.app.dependency_overrides[radio.get_db] = lambda: object()
        item = dict(title="Song", artist="Band", album="Live", duration_seconds=300,
                    artwork_url=None, providers=[{"provider": "netease"}])
        mapping = SimpleNamespace(canonical_track_id=42, metadata_json='{"album":"Studio"}')
        resolved = {"provider": "netease", "playback_url": "https://example.org/audio"}
        with patch.object(radio.catalog_repository, "canonical_payload", return_value=item), \
                patch.object(radio.catalog_repository, "provider_mapping", return_value=mapping), \
                patch.object(radio.audio_resolver, "resolve_audio", return_value=resolved) as resolve:
            result = self.client.post("/api/admin/radio/netease/42?version=123")
            self.assertEqual(result.status_code, 200)
            state = result.json()
            self.assertEqual(state["album"], "Studio")
            self.assertEqual(state["audio_url"], "/api/radio/netease/42?version=123")
            self.assertEqual(self.client.get("/api/radio/netease/42?version=999").status_code, 404)
            self.assertEqual(self.client.get(state["audio_url"], follow_redirects=False).status_code, 307)
            self.assertEqual(resolve.call_args.kwargs["provider_track_id"], "123")

    def test_audio_url_rejects_non_generated_or_missing_file(self):
        self.authorize_admin()
        for audio_url in ("/uploads/radio/abc.wav", "/uploads/radio/" + "a" * 32 + ".wav"):
            with self.subTest(audio_url=audio_url):
                response = self.client.put("/api/admin/radio", json={"audio_url": audio_url})
                self.assertEqual(response.status_code, 422)


if __name__ == "__main__":
    unittest.main()
