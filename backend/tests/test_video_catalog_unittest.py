import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

os.environ.setdefault("SECRET_KEY", "video-catalog-isolated-tests")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import video_catalog as catalog  # noqa: E402

ORIGINAL = "https://ana.girigirilove.com/a.mp4"
ALT = "https://play.xluuss.com/play/a/index.m3u8"


class CatalogTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        catalog._cache.clear()
        self.addCleanup(catalog._cache.clear)

    async def test_partial_outage_and_ambiguous_matches(self):
        async def search(provider, keyword):
            if provider == "modu":
                raise TimeoutError()
            if provider == "giri":
                return [{"id": "1", "title": "示例"}]
            return [{"id": "sina:3", "title": "示例", "year": "2005",
                     "episodes": [{"title": "第01集", "url": ALT}, {"title": "第02集", "url": ALT + "?2"}]}]
        roads = [{"name": "简体", "episodes": [{"title": "01", "url": ORIGINAL}]}]
        with patch.object(catalog, "_search", search), patch.object(catalog, "episodes", AsyncMock(return_value=roads)):
            results = await catalog.search("示例")
            self.assertEqual([r["id"] for r in results], ["1", "sina:3"])
            self.assertNotIn("episodes", results[1])
            rows = await catalog.alternatives("示例 · 01", ORIGINAL)
            self.assertEqual([r["url"] for r in rows], [ORIGINAL, ALT])
            for title in ("示例 · 02", "示例 第二季 · 01", "示例 · 特别篇", "示例"):
                self.assertEqual(await catalog.alternatives(title, ORIGINAL), [])
            self.assertEqual(await catalog.alternatives("示例 · 01", ORIGINAL + "?unknown"), [])
            with patch.object(catalog, "_search", AsyncMock(return_value=results)):
                self.assertEqual(await catalog.alternatives("示例 · 01", ORIGINAL), [])

    async def test_single_feature_matches_in_both_directions_but_not_a_series(self):
        episodes = [{"title": "第1集", "url": ALT}]
        async def search(provider, keyword):
            if provider == "giri":
                return [{"id": "1", "title": keyword}]
            if provider == "sina":
                return [{"id": "sina:2", "title": keyword, "episodes": episodes}]
            return []
        roads = [{"name": "简体", "episodes": [{"title": "1080P", "url": ORIGINAL}]}]
        with patch.object(catalog, "_search", search), patch.object(catalog, "episodes", AsyncMock(return_value=roads)):
            for label, source in [("1080P", ORIGINAL), ("第1集", ALT)]:
                rows = await catalog.alternatives("电影 · " + label, source)
                self.assertEqual([row["url"] for row in rows], [ORIGINAL, ALT])
            episodes.append({"title": "第2集", "url": ALT+"?2"})
            self.assertEqual([r["url"] for r in await catalog.alternatives("电影 · 1080P", ORIGINAL)], [ORIGINAL])

    async def test_untrusted_hosts_and_catalog_data_are_not_returned(self):
        for url in (ALT.replace(".com/", ".com.invalid/"), ALT.replace("https:", "http:"),
                    ALT.replace(".com/", ".com:8080/"), ALT.replace("play.", "user@play.")):
            self.assertIsNone(catalog.kazumi.direct_playback_url(url))
        data = {"list": [
            {"vod_id": 4, "vod_name": "示例", "type_name": "电影", "vod_play_url": "01$" + ALT},
            {"vod_id": 5, "vod_name": "示例", "type_name": "日本动漫",
             "vod_play_url": "01$https://bad.example/a.m3u8$$$第01集$" + ALT},
        ]}
        with patch("httpx.AsyncClient.send", new_callable=AsyncMock) as send, patch.object(
                catalog.kazumi, "_read_json", AsyncMock(return_value=data)):
            result = await catalog.episodes("sina:5")
            self.assertEqual(result, [{"name": "新浪", "episodes": [{"title": "第01集", "url": ALT}]}])
            self.assertEqual(await catalog.episodes("sina:5"), result)
            self.assertEqual(send.await_count, 1)

    async def test_sina_uses_primary_then_official_backup_and_recovers(self):
        for failures in range(3):
            with patch("httpx.AsyncClient.send", AsyncMock(side_effect=[
                *[catalog.httpx.ConnectError("reset") for _ in range(failures)], object(),
            ])) as send, patch.object(catalog.kazumi, "_read_json", AsyncMock(return_value={"list": []})):
                self.assertEqual(await catalog._fetch("sina", {"wd": "示例"}), [])
                self.assertEqual([c.args[0].url.host for c in send.await_args_list],
                                 ["api.xinlangapi.me", "api.xinlangapi.com", "api.xinlangapi.me"][:failures + 1])
                self.assertTrue(all(c.args[0].url.params["wd"] == "示例" for c in send.await_args_list))

    async def test_catalog_retries_connection_reset_with_verified_hostname(self):
        with patch.object(catalog, "resolve_public_dns_with_fallback",
                          AsyncMock(return_value={"185.34.144.65"})) as resolve, patch(
                "httpx.AsyncClient.send", AsyncMock(side_effect=[
                    catalog.httpx.ConnectTimeout("timeout"), catalog.httpx.ConnectError("reset"), object(),
                ])) as send, patch.object(catalog.kazumi, "_read_json", AsyncMock(return_value={"list": []})):
            self.assertEqual(await catalog._fetch("modu", {"wd": "示例"}), [])
            resolve.assert_awaited_once()
            request = send.await_args.args[0]
            self.assertEqual(request.url.scheme, "https")
            self.assertEqual(request.headers["Host"], "caiji.moduapi.cc")
            self.assertEqual(request.extensions["sni_hostname"], "caiji.moduapi.cc")

    async def test_search_playlist_reused_for_selected_catalog_id(self):
        rows = [{"id": "sina:2", "episodes": [{"url": ALT, "title": "02"}]}]
        with patch.object(catalog, "_fetch", AsyncMock(return_value=rows)) as fetch:
            await catalog._search("sina", "示例")
            self.assertEqual((await catalog.episodes("sina:2"))[0]["episodes"], rows[0]["episodes"])
            fetch.assert_awaited_once()
            self.assertEqual(await catalog.episodes("sina:3"), [])
            self.assertEqual(fetch.await_count, 2)
