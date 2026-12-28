"""Fixed video catalogs. Only explicit episode matches are offered for local failover."""
import asyncio
from collections import OrderedDict
import re
from time import monotonic

import httpx

import kazumi_source as kazumi
from config import config
from external_media_security import resolve_public_dns_with_fallback

PROVIDERS = {
    "modu": ("魔都", "https://caiji.moduapi.cc/api.php/provide/vod/", "play.modujx10.com"),
    "sina": ("新浪", "https://api.xinlangapi.me/xinlangapi.php/provide/vod/", "play.xluuss.com"),
}
_cache = OrderedDict()
_pending = {}


async def _cached(key, load):
    cached = _cache.get(key)
    if cached and cached[0] > monotonic():
        return cached[1]
    if key not in _pending:
        async def run():
            try:
                async with asyncio.timeout(8):
                    result = await load()
                _cache[key] = (monotonic() + 300, result)
                if len(_cache) > 96:
                    _cache.popitem(last=False)
                return result
            finally:
                _pending.pop(key, None)
        _pending[key] = asyncio.create_task(run())
    return await asyncio.shield(_pending[key])


async def _catalog_json(client, endpoint, params):
    req = client.build_request("GET", endpoint, params={"ac": "detail", **params})
    response = await client.send(req, stream=True)
    data = await kazumi._read_json(response)
    if not isinstance(data, dict) or not isinstance(data.get("list"), list):
        raise kazumi.KazumiSourceError("片源返回的数据格式有误")
    return data


async def _sina_json(client, endpoint, params):
    # The publisher lists .me as primary and .com as backup. Bound each
    # attempt so a broken resolver cannot consume the entire shared deadline.
    backup = "https://api.xinlangapi.com/xinlangapi.php/provide/vod/"
    for url, seconds in ((endpoint, 3), (backup, 1.5)):
        try:
            async with asyncio.timeout(seconds):
                return await _catalog_json(client, url, params)
        except (TimeoutError, httpx.HTTPError, ValueError, kazumi.KazumiSourceError):
            continue
    return await _catalog_json(client, endpoint, params)


async def _fetch(provider, params):
    _, endpoint, _ = PROVIDERS[provider]
    async with httpx.AsyncClient(timeout=httpx.Timeout(5, connect=2), follow_redirects=False) as client:
        if provider == "sina":
            data = await _sina_json(client, endpoint, params)
        else:
            req = client.build_request("GET", endpoint, params={"ac": "detail", **params})
            try:
                response = await client.send(req, stream=True)
            except (httpx.ConnectTimeout, httpx.ConnectError):
                # A stale local resolver can leave a catalog unreachable. Keep TLS verification.
                host = req.url.host
                addresses = await _cached(("dns", host), lambda: resolve_public_dns_with_fallback(
                    host, endpoints=("https://doh.pub/dns-query", *config.EXTERNAL_MEDIA_DOH_URLS)))
                # A connection reset can be transient even with one catalog address.
                for address in (sorted(addresses) * 4)[:4]:
                    try:
                        candidate = client.build_request("GET", req.url.copy_with(host=address),
                            headers={"Host": host}, extensions={"sni_hostname": host})
                        response = await client.send(candidate, stream=True)
                        break
                    except (httpx.ConnectTimeout, httpx.ConnectError):
                        continue
                else:
                    raise
            data = await kazumi._read_json(response)
    if not isinstance(data, dict) or not isinstance(data.get("list"), list):
        raise kazumi.KazumiSourceError("片源返回的数据格式有误")
    result = []
    for row in data["list"][:24]:
        if not isinstance(row, dict):
            continue
        title = row.get("vod_name")
        vid = str(row.get("vod_id"))
        kind = str(row.get("type_name") or "")
        if not isinstance(title, str) or not title.strip() or not re.fullmatch(r"[0-9]{1,16}", vid):
            continue
        if not re.search("动漫|动画|番剧", kind):
            continue
        episodes = []
        for line in str(row.get("vod_play_url") or "").split("$$$"):
            for entry in line.split("#")[:500]:
                label, _, url = entry.partition("$")
                url = url.strip()
                if (label.strip() and url.startswith("https://" + PROVIDERS[provider][2] + "/")
                        and kazumi.direct_playback_url(url)):
                    episodes.append({"title": label.strip()[:80], "url": url})
            if episodes:
                break
        if episodes:
            result.append({"id": provider + ":" + vid, "title": title.strip()[:200],
                           "year": str(row.get("vod_year") or "")[:4], "episodes": episodes})
    return result


async def _search(provider, keyword):
    if provider == "giri":
        return await _cached((provider, "search", keyword), lambda: kazumi.search(keyword))
    return await _cached((provider, "search", keyword), lambda: _fetch(provider, {"wd": keyword}))


async def search(keyword):
    groups = await asyncio.gather(*(_search(p, keyword) for p in ("giri", *PROVIDERS)),
                                  return_exceptions=True)
    if all(isinstance(group, Exception) for group in groups):
        raise kazumi.KazumiSourceError("片源暂时无法连接，请稍后重试")
    return [{k: v for k, v in row.items() if k != "episodes"}
            for group in groups if isinstance(group, list) for row in group]


async def episodes(source_id):
    try:
        if ":" not in source_id:
            return await _cached(("giri", "detail", source_id), lambda: kazumi.episodes(source_id))
        provider, vid = source_id.split(":")
        # Search already supplied the complete playlist. Reuse it without extending its TTL.
        for key, (expiry, entries) in reversed(_cache.items()):
            if key[:2] == (provider, "search") and expiry > monotonic():
                rows = [row for row in entries if row["id"] == source_id]
                if rows:
                    break
        else:
            rows = await _cached((provider, "detail", vid), lambda: _fetch(provider, {"ids": vid}))
        return [{"name": PROVIDERS[provider][0], "episodes": r["episodes"]}
                for r in rows if r["id"] == source_id]
    except (TimeoutError, httpx.HTTPError, ValueError, OSError) as exc:
        raise kazumi.KazumiSourceError("暂时无法读取分集") from exc


def _number(label):
    match = re.fullmatch(r"第?([0-9]{1,4})[集话話]?", label.strip())
    return int(match[1]) if match else None


def _key(value):
    return "".join(value.casefold().split())


def _feature(label):
    return bool(re.fullmatch(r"(?:480p|720p|1080p|2160p|4k|正片|全集|高清|HD|BD)", label.strip(), re.I))


async def _matching(provider, title, number):
    rows = [row for row in await _search(provider, title) if _key(row["title"]) == _key(title)]
    if len(rows) != 1:
        return []
    row = rows[0]
    roads = await episodes(row["id"]) if provider == "giri" else [
        {"name": PROVIDERS[provider][0], "episodes": row["episodes"]}]
    result = []
    for road in roads[:6]:
        entries = road["episodes"]
        matches = [e for e in entries if _number(e["title"]) == number]
        if number == 1 and len(entries) == 1 and _feature(entries[0]["title"]):
            matches = entries
        if len(matches) == 1 and kazumi.direct_playback_url(matches[0]["url"]):
            name = ("giriGiriLove · " if provider == "giri" else "") + road["name"]
            result.append({"url": matches[0]["url"], "name": name, "year": row.get("year"),
                           "label": matches[0]["title"], "single": len(entries) == 1})
    return result


async def alternatives(item_title, url):
    title, sep, label = item_title.rpartition(" · ")
    number = 1 if _feature(label) else _number(label)
    if not sep or not title or len(title) > 100 or not number or not kazumi.direct_playback_url(url):
        return []
    groups = await asyncio.gather(*(_matching(p, title, number) for p in ("giri", *PROVIDERS)),
                                  return_exceptions=True)
    found = {r["url"]: r for group in groups if isinstance(group, list) for r in group}
    # A user-supplied title alone cannot authorize pairing unrelated URLs.
    if url not in found:
        return []
    original = found[url]
    if _feature(label) and (not original["single"] or original["label"].casefold() != label.casefold()):
        return []
    year = original["year"]
    return [r for r in found.values()
            if (not year or not r["year"] or r["year"] == year)
            and (not (_feature(original["label"]) or _feature(r["label"])) or
                 (original["single"] and r["single"]))]
