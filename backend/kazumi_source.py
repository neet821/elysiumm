"""The giriGiriLove source from the KazumiRules repository."""

import asyncio
import ipaddress
import json
import socket
from urllib.parse import urlsplit

import httpx

from external_media import FILE_SUFFIXES


# https://github.com/Predidit/KazumiRules/blob/main/giriGiriLove.json
API_BASE = "https://m3u8.girigirilove.com/api.php/Vod"
MAX_RESPONSE_BYTES = 1024 * 1024
ROAD_LABELS = {"cht": "繁体", "chs": "简体"}


class KazumiSourceError(Exception):
    pass


async def _read_json(client, url, params, **request_options):
    async with client.stream("GET", url, params=params, **request_options) as response:
        response.raise_for_status()
        data = bytearray()
        async for chunk in response.aiter_bytes():
            if len(data) + len(chunk) > MAX_RESPONSE_BYTES:
                raise KazumiSourceError("Kazumi 片源返回的数据过大")
            data.extend(chunk)
    return json.loads(data)


async def _retry_cdn_nodes(url, params):
    nodes = await asyncio.get_running_loop().getaddrinfo(
        url.host, 443, type=socket.SOCK_STREAM
    )
    addresses = dict.fromkeys(node[4][0] for node in nodes)
    public_addresses = [address for address in addresses if ipaddress.ip_address(address).is_global]
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(5, connect=2),
        follow_redirects=False,
        trust_env=False,
    ) as client:
        for address in public_addresses[:5]:
            try:
                # Connect to another DNS answer while verifying the original TLS identity.
                return await _read_json(
                    client, url.copy_with(host=address), params,
                    headers={"Host": url.host},
                    extensions={"sni_hostname": url.host},
                )
            except (httpx.ConnectTimeout, httpx.ConnectError):
                continue
    raise KazumiSourceError("暂时无法连接 Kazumi 片源")


async def _get_info(endpoint, params):
    url = httpx.URL(f"{API_BASE}/{endpoint}")
    try:
        async with asyncio.timeout(22):
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(6, connect=3),
                follow_redirects=False,
            ) as client:
                try:
                    payload = await _read_json(client, url, params)
                except (httpx.ConnectTimeout, httpx.ConnectError):
                    payload = await _retry_cdn_nodes(url, params)
    except (httpx.HTTPError, OSError, ValueError) as exc:
        raise KazumiSourceError("暂时无法读取 Kazumi 片源") from exc
    info = payload.get("info") if isinstance(payload, dict) else None
    if not isinstance(info, dict):
        raise KazumiSourceError("Kazumi 片源返回的数据格式有误")
    return info


async def search(keyword):
    info = await _get_info("get_list", {"vod_name": keyword, "offset": 0, "limit": 24})
    rows = info.get("rows")
    if not isinstance(rows, list):
        raise KazumiSourceError("Kazumi 片源返回的搜索结果格式有误")
    results = []
    for row in rows[:24]:
        if not isinstance(row, dict):
            continue
        source_id = str(row.get("vod_id", ""))
        title = row.get("vod_name")
        if (
            source_id.isascii()
            and source_id.isdecimal()
            and len(source_id) <= 16
            and isinstance(title, str)
            and title.strip()
        ):
            results.append({"id": source_id, "title": title.strip()[:200]})
    return results


def _is_direct_video(url):
    try:
        parsed = urlsplit(url)
        return (
            parsed.scheme == "https"
            and parsed.hostname
            and parsed.username is None
            and parsed.password is None
            and parsed.path.lower().endswith((*FILE_SUFFIXES, ".m3u8"))
            and len(url) <= 2000
        )
    except ValueError:
        return False


async def episodes(source_id):
    info = await _get_info("get_detail", {"vod_id": source_id})
    road_names = info.get("vod_play_from")
    road_episodes = info.get("vod_play_url")
    if not isinstance(road_names, str) or not isinstance(road_episodes, str):
        raise KazumiSourceError("Kazumi 片源返回的分集格式有误")

    roads = []
    for name, entries in zip(road_names.split("$$$"), road_episodes.split("$$$")):
        values = []
        for entry in entries.split("#"):
            title, _, url = entry.partition("$")
            if title.strip() and _is_direct_video(url.strip()):
                values.append({"title": title.strip()[:80], "url": url.strip()})
        if values:
            roads.append({"name": ROAD_LABELS.get(name, name)[:40], "episodes": values})
    return roads
