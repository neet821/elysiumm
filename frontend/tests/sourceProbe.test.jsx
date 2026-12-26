import { afterEach, describe, expect, it, vi } from 'vitest'
import { isCatalogUrl, probeSource } from '../src/features/video/sourceProbe.js'

const hls = '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4.2,\nsegment.ts\n#EXTINF:4.2,\nnext.ts\n#EXT-X-ENDLIST\n'
const nativeCreateElement = document.createElement.bind(document)

function response(body, options = {}) {
  return new Response(body, { status: 200, ...options })
}

function mockMetadata(duration = 90) {
  vi.spyOn(document, 'createElement').mockImplementation((name) => {
    if (name !== 'video') return nativeCreateElement(name)
    const media = new EventTarget()
    Object.assign(media, { duration, removeAttribute: vi.fn(), load: vi.fn() })
    Object.defineProperty(media, 'src', {
      set() { queueMicrotask(() => media.dispatchEvent(new Event('loadedmetadata'))) },
    })
    return media
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('catalog source probe', () => {
  it('only permits configured HTTPS catalog origins', () => {
    expect(isCatalogUrl('https://ana.girigirilove.com/a.mp4')).toBe(true)
    expect(isCatalogUrl('https://play.modujx10.com/video/index.m3u8')).toBe(true)
    expect(isCatalogUrl('https://g.xlzyd.com:9999/a.ts')).toBe(true)
    expect(isCatalogUrl('https://badgirigirilove.com/a.mp4')).toBe(false)
    expect(isCatalogUrl('http://ana.girigirilove.com/a.mp4')).toBe(false)
    expect(isCatalogUrl('https://user:secret@ana.girigirilove.com/a.mp4')).toBe(false)
    expect(isCatalogUrl('https://example.com/a.mp4')).toBe(false)
  })

  it('measures a direct MP4 with native metadata and a bounded range', async () => {
    mockMetadata(1417.98)
    const fetchMock = vi.fn().mockResolvedValue(response(new Uint8Array([
      0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0, 0, 0, 0, 0,
    ])))
    vi.stubGlobal('fetch', fetchMock)
    const result = await probeSource('https://ana.girigirilove.com/video.mp4')
    expect(result.duration).toBe(1417.98)
    expect(result.mbps).toBeGreaterThan(0)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'omit', redirect: 'manual' })
    expect(fetchMock.mock.calls[0][1].headers.Range).toMatch(/^bytes=0-/)
  })

  it('follows a bounded HLS master and measures a real media segment', async () => {
    const fetchMock = vi.fn()
    fetchMock.mockResolvedValueOnce(response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=300000\nlow/index.m3u8\n'))
    fetchMock.mockResolvedValueOnce(response(hls))
    fetchMock.mockResolvedValueOnce(response(new Uint8Array([0x47, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])))
    vi.stubGlobal('fetch', fetchMock)
    const result = await probeSource('https://play.modujx10.com/master.m3u8')
    expect(result.duration).toBe(8.4)
    expect(result.latencyMs).toBeGreaterThanOrEqual(1)
    expect(result.score).toBeGreaterThan(0)
  })

  it('refuses redirect targets outside the catalog before using their content', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response('', {
      status: 302, headers: { location: 'https://example.com/private.m3u8' },
    })))
    await expect(probeSource('https://play.modujx10.com/index.m3u8')).rejects.toThrow('未验证')
  })

  it('rejects a playlist with an implausible segment', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(response(hls))
      .mockResolvedValueOnce(response('not media'))
    )
    await expect(probeSource('https://play.modujx10.com/index.m3u8')).rejects.toThrow('分片内容无效')
  })

  it('accepts an opaque encrypted HLS segment without requesting its key', async () => {
    const encrypted = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="enc.key"\n#EXTINF:5,\nsegment.ts\n#EXT-X-ENDLIST\n'
    const fetchMock = vi.fn()
    fetchMock.mockResolvedValueOnce(response(encrypted))
    fetchMock.mockResolvedValueOnce(response(new Uint8Array(32).fill(0x92)))
    vi.stubGlobal('fetch', fetchMock)
    const result = await probeSource('https://play.xluuss.com/index.m3u8')
    expect(result.duration).toBe(5)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('enc.key'))).toBe(false)
  })

  it('caps a large encrypted TS sample at 512 KiB without rejecting playback', async () => {
    const encrypted = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="enc.key"\n#EXTINF:5,\nsegment.ts\n#EXT-X-ENDLIST\n'
    const fetchMock = vi.fn()
    fetchMock.mockResolvedValueOnce(response(encrypted))
    fetchMock.mockResolvedValueOnce(response(new Uint8Array(600 * 1024).fill(0x92)))
    vi.stubGlobal('fetch', fetchMock)
    const result = await probeSource('https://play.xluuss.com/large/index.m3u8')
    expect(result.mbps).toBeGreaterThan(0)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('rejects live and oversized HLS manifests before fetching segments', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response('#EXTM3U\n#EXTINF:6,\nsegment.ts\n')))
    await expect(probeSource('https://play.modujx10.com/live.m3u8')).rejects.toThrow('点播清单')

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(`#EXTM3U\n${'x'.repeat(300 * 1024)}`)))
    await expect(probeSource('https://play.modujx10.com/large.m3u8')).rejects.toThrow('响应过大')
  })

  it('stops before any request when the caller already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(probeSource('https://ana.girigirilove.com/a.mp4', controller.signal)).rejects.toThrow('已取消')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
