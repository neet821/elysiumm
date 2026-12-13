"""Safe inspection and streaming helpers for public external video media."""

from __future__ import annotations

import asyncio
from contextlib import AsyncExitStack
from dataclasses import dataclass
import re
import socket
from urllib.parse import urljoin, urlsplit

import httpx

from external_media_security import (
    BLOCKED_SERVICE_PORTS as BLOCKED_SERVICE_PORTS,
    ExternalMediaError as ExternalMediaError,
    _public_ip as _public_ip,
    _validate_request_target as _validate_request_target,
    resolve_public_dns as resolve_public_dns,
    resolve_public_dns_with_fallback as resolve_public_dns_with_fallback,
    validate_public_media_url as validate_public_media_url,
)


MAX_REDIRECTS = 5
PROBE_BYTES = 4096
FILE_CONTENT_TYPES = {
    "video/mp4",
    "video/webm",
    "video/ogg",
    "video/quicktime",
    "application/ogg",
}
HLS_CONTENT_TYPES = {
    "application/vnd.apple.mpegurl",
    "application/x-mpegurl",
    "audio/mpegurl",
    "audio/x-mpegurl",
}
FILE_SUFFIXES = (".mp4", ".m4v", ".webm", ".mov", ".ogv")


@dataclass(frozen=True)
class ExternalVideoProbe:
    resolved_url: str
    content_type: str
    playback_kind: str
    file_size: int | None = None


class ExternalStream:
    def __init__(self, response: httpx.Response, resources: AsyncExitStack, *, url: str):
        self._response = response
        self._resources = resources
        self.status_code = response.status_code
        self.headers = response.headers
        self.url = url

    def aiter_bytes(self):
        return self._response.aiter_bytes()

    async def aclose(self):
        await self._resources.aclose()


def _is_kazumi_cdn(url: httpx.URL) -> bool:
    return (
        url.scheme == "https"
        and url.port in {None, 443}
        and url.host.endswith((".girigirilove.com", ".girigirilove.net"))
    )


async def send_via_public_cdn(client: httpx.AsyncClient, request: httpx.Request):
    """Try public DNS candidates without changing the original HTTPS identity."""
    url = request.url
    nodes = await asyncio.get_running_loop().getaddrinfo(
        url.host, url.port or 443, type=socket.SOCK_STREAM
    )
    addresses = dict.fromkeys(node[4][0] for node in nodes)
    public_addresses = [address for address in addresses if _public_ip(address)]
    headers = httpx.Headers(request.headers)
    headers["Host"] = url.host
    for address in public_addresses[:5]:
        candidate = client.build_request(
            request.method,
            url.copy_with(host=address),
            headers=headers,
            extensions={"sni_hostname": url.host},
        )
        try:
            return await client.send(candidate, stream=True)
        except (httpx.ConnectTimeout, httpx.ConnectError):
            continue
    raise ExternalMediaError("无法连接到视频来源")


def _content_type(response: httpx.Response) -> str:
    return response.headers.get("content-type", "").split(";", 1)[0].strip().lower()


def _file_size(response: httpx.Response) -> int | None:
    content_range = response.headers.get("content-range", "")
    if "/" in content_range:
        total = content_range.rsplit("/", 1)[-1]
        if total.isdigit():
            return int(total)
    length = response.headers.get("content-length")
    return int(length) if length and length.isdigit() else None


def _classify(url: str, content_type: str, prefix: bytes) -> str:
    path = urlsplit(url).path.lower()
    if content_type in HLS_CONTENT_TYPES or path.endswith(".m3u8") and prefix.lstrip().startswith(b"#EXTM3U"):
        if not prefix.lstrip().startswith(b"#EXTM3U"):
            raise ExternalMediaError("HLS 地址没有有效的 m3u8 清单")
        return "hls"
    expects_file = content_type in FILE_CONTENT_TYPES or (
        content_type in {"", "application/octet-stream"} and path.endswith(FILE_SUFFIXES)
    )
    if expects_file:
        is_iso_media = len(prefix) >= 12 and prefix[4:8] == b"ftyp"
        is_webm = prefix.startswith(b"\x1aE\xdf\xa3")
        is_ogg = prefix.startswith(b"OggS")
        if not (is_iso_media or is_webm or is_ogg):
            raise ExternalMediaError("视频地址声明的格式与实际内容不符")
        return "file"
    raise ExternalMediaError("该地址不是可直接播放的视频文件或 m3u8 清单")


async def _read_prefix(response: httpx.Response) -> bytes:
    output = bytearray()
    async for chunk in response.aiter_bytes():
        remaining = PROBE_BYTES - len(output)
        if remaining <= 0:
            break
        output.extend(chunk[:remaining])
        if len(output) >= PROBE_BYTES:
            break
    return bytes(output)


async def probe_external_video(
    value: str,
    *,
    client: httpx.AsyncClient | None = None,
    resolver=None,
) -> ExternalVideoProbe:
    owns_client = client is None
    if client is None:
        client = httpx.AsyncClient(
            follow_redirects=False,
            timeout=httpx.Timeout(10.0, connect=5.0),
            trust_env=True,
        )
    current = value
    try:
        for redirect_count in range(MAX_REDIRECTS + 1):
            current = await _validate_request_target(current, resolver=resolver)
            try:
                async with client.stream(
                    "GET",
                    current,
                    headers={
                        "Accept": "video/*,application/vnd.apple.mpegurl,application/x-mpegURL;q=0.9,*/*;q=0.1",
                        "Range": f"bytes=0-{PROBE_BYTES - 1}",
                    },
                ) as response:
                    if response.status_code in {301, 302, 303, 307, 308}:
                        location = response.headers.get("location")
                        if not location or redirect_count >= MAX_REDIRECTS:
                            raise ExternalMediaError("视频地址重定向次数过多")
                        current = urljoin(current, location)
                        continue
                    if response.status_code >= 400:
                        raise ExternalMediaError(f"视频地址返回了错误状态 {response.status_code}")
                    prefix = await _read_prefix(response)
                    media_type = _content_type(response)
                    kind = _classify(current, media_type, prefix)
                    return ExternalVideoProbe(
                        resolved_url=current,
                        content_type=media_type or (
                            "application/vnd.apple.mpegurl" if kind == "hls" else "application/octet-stream"
                        ),
                        playback_kind=kind,
                        file_size=_file_size(response) if kind == "file" else None,
                    )
            except httpx.HTTPError as exc:
                raise ExternalMediaError("无法连接到视频地址") from exc
        raise ExternalMediaError("视频地址重定向次数过多")
    finally:
        if owns_client:
            await client.aclose()


async def open_external_stream(
    value: str,
    *,
    headers: dict[str, str] | None = None,
    client: httpx.AsyncClient | None = None,
    resolver=None,
) -> ExternalStream:
    current = value
    safe_headers = {
        "Accept": "video/*,application/vnd.apple.mpegurl,application/x-mpegURL;q=0.9,*/*;q=0.1",
    }
    if headers and headers.get("Range"):
        safe_headers["Range"] = headers["Range"]
    owns_client = client is None
    async with AsyncExitStack() as resources:
        if client is None:
            client = await resources.enter_async_context(httpx.AsyncClient(
                follow_redirects=False,
                timeout=httpx.Timeout(30.0, connect=4.0),
                trust_env=True,
            ))
        direct_client = None
        for redirect_count in range(MAX_REDIRECTS + 1):
            current = await _validate_request_target(current, resolver=resolver)
            request = client.build_request("GET", current, headers=safe_headers)
            try:
                try:
                    response = await client.send(request, stream=True)
                except (httpx.ConnectError, httpx.ConnectTimeout):
                    if not owns_client or not _is_kazumi_cdn(request.url):
                        raise
                    if direct_client is None:
                        direct_client = await resources.enter_async_context(httpx.AsyncClient(
                            follow_redirects=False,
                            timeout=httpx.Timeout(30.0, connect=2.0),
                            trust_env=False,
                        ))
                    response = await send_via_public_cdn(direct_client, request)
            except (httpx.HTTPError, OSError) as exc:
                raise ExternalMediaError("无法连接到视频地址") from exc
            if response.status_code in {301, 302, 303, 307, 308}:
                location = response.headers.get("location")
                await response.aclose()
                if not location or redirect_count >= MAX_REDIRECTS:
                    raise ExternalMediaError("视频地址重定向次数过多")
                current = urljoin(current, location)
                continue
            if response.status_code >= 400:
                status = response.status_code
                await response.aclose()
                raise ExternalMediaError(f"视频地址返回了错误状态 {status}")
            resources.push_async_callback(response.aclose)
            return ExternalStream(response, resources.pop_all(), url=current)
    raise ExternalMediaError("视频地址重定向次数过多")


_HLS_URI_ATTRIBUTE = re.compile(r'URI="([^"]+)"')


def rewrite_hls_playlist(text: str, base_url: str, make_protected_url) -> str:
    output = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            output.append(raw_line)
            continue
        if line.startswith("#"):
            def replace_uri(match):
                absolute = urljoin(base_url, match.group(1))
                return f'URI="{make_protected_url(absolute)}"'

            output.append(_HLS_URI_ATTRIBUTE.sub(replace_uri, raw_line))
            continue
        output.append(make_protected_url(urljoin(base_url, line)))
    return "\n".join(output) + "\n"
