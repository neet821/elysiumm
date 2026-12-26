const PROBE_TIMEOUT_MS = 10_000
const MAX_REDIRECTS = 2
const MAX_MANIFEST_BYTES = 256 * 1024
const MAX_SAMPLE_BYTES = 512 * 1024

function validPort(url) {
  return url.port === '' || url.port === '443' || (url.hostname.endsWith('.xlzyd.com') && url.port === '9999')
}

export function isCatalogUrl(value) {
  try {
    const url = new URL(value)
    const host = url.hostname.toLowerCase()
    const allowedHost = host.endsWith('.girigirilove.com')
      || host.endsWith('.girigirilove.net')
      || host === 'play.modujx10.com'
      || host === 'play.xluuss.com'
      || host === 'g.xlzyd.com'
      || host.endsWith('.xlzyd.com')
    return url.protocol === 'https:'
      && !url.username
      && !url.password
      && allowedHost
      && validPort(url)
  } catch {
    return false
  }
}

function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function probeError(message) {
  return new Error(`片源测速失败：${message}`)
}

function abortAfter(signal) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  return {
    signal: controller.signal,
    done() {
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    },
  }
}

async function readBounded(response, maximum, { rejectOversize = false } = {}) {
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (rejectOversize && bytes.length > maximum) throw probeError('响应过大')
    return bytes.slice(0, maximum)
  }
  const reader = response.body.getReader()
  const pieces = []
  let size = 0
  try {
    while (size < maximum) {
      const { done, value } = await reader.read()
      if (done) break
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value)
      const remaining = maximum - size
      pieces.push(bytes.slice(0, remaining))
      size += Math.min(bytes.length, remaining)
      if (bytes.length > remaining) {
        if (rejectOversize) throw probeError('响应过大')
        break
      }
    }
    if (rejectOversize && size === maximum) {
      const { done } = await reader.read()
      if (!done) throw probeError('响应过大')
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  const output = new Uint8Array(size)
  let offset = 0
  for (const bytes of pieces) {
    output.set(bytes, offset)
    offset += bytes.length
  }
  return output
}

async function fetchCatalog(url, options, signal) {
  let current = new URL(url)
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    if (!isCatalogUrl(current.href)) throw probeError('跳转到了未验证的站点')
    const response = await fetch(current.href, {
      ...options,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'manual',
      signal,
    })
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, url: current }
    const location = response.headers.get('location')
    if (!location || redirects === MAX_REDIRECTS) throw probeError('跳转无效')
    current = new URL(location, current)
  }
  throw probeError('跳转次数过多')
}

function mediaSignature(bytes, { allowEncrypted = false } = {}) {
  if (bytes.length < 16) return false
  const text = new TextDecoder().decode(bytes.slice(4, 12))
  if (text.includes('ftyp') || bytes[0] === 0x47 || new TextDecoder().decode(bytes.slice(4, 8)) === 'moof') return true
  if (!allowEncrypted) return false
  // AES-128 HLS segments are intentionally opaque until the player applies
  // the playlist key. The probe validates transport, without fetching keys.
  const prefix = new TextDecoder().decode(bytes.slice(0, Math.min(bytes.length, 64))).trimStart().toLowerCase()
  return !prefix.startsWith('<!doctype') && !prefix.startsWith('<html') && !prefix.startsWith('{')
}

async function nativeDuration(url, signal) {
  if (typeof document === 'undefined') throw probeError('当前浏览器不能读取视频元数据')
  const media = document.createElement('video')
  media.preload = 'metadata'
  media.crossOrigin = 'anonymous'
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      media.removeEventListener('loadedmetadata', loaded)
      media.removeEventListener('error', failed)
      signal.removeEventListener('abort', failed)
      media.removeAttribute('src')
      media.load()
    }
    const loaded = () => {
      const duration = finite(media.duration)
      cleanup()
      duration > 0 ? resolve(duration) : reject(probeError('视频时长无效'))
    }
    const failed = () => {
      cleanup()
      reject(probeError('无法读取视频元数据'))
    }
    media.addEventListener('loadedmetadata', loaded, { once: true })
    media.addEventListener('error', failed, { once: true })
    signal.addEventListener('abort', failed, { once: true })
    media.src = url
  })
}

function decodeText(bytes) {
  return new TextDecoder().decode(bytes).replace(/^\uFEFF/, '')
}

function playlistLinks(text, base) {
  return text.split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => new URL(line, base).href)
}

function playlistDuration(text) {
  return [...text.matchAll(/^#EXTINF:([0-9.]+)/gm)]
    .reduce((total, match) => total + finite(match[1]), 0)
}

async function probeHls(url, signal) {
  let manifestUrl = url
  let manifest
  for (let depth = 0; depth < 3; depth += 1) {
    const { response, url: resolved } = await fetchCatalog(manifestUrl, {}, signal)
    if (!response.ok) throw probeError(`清单返回 ${response.status}`)
    manifest = decodeText(await readBounded(response, MAX_MANIFEST_BYTES, { rejectOversize: true }))
    if (!manifest.startsWith('#EXTM3U')) throw probeError('不是 HLS 清单')
    const duration = playlistDuration(manifest)
    const links = playlistLinks(manifest, resolved)
    if (duration > 0 && links.length) {
      if (!/^#EXT-X-ENDLIST\s*$/m.test(manifest)) throw probeError('不是可测速的点播清单')
      const started = performance.now()
      const { response: segment } = await fetchCatalog(links[0], {}, signal)
      if (!segment.ok) throw probeError(`分片返回 ${segment.status}`)
      const bytes = await readBounded(segment, MAX_SAMPLE_BYTES)
      const encrypted = /^#EXT-X-KEY:METHOD=AES-128(?:,|$)/m.test(manifest)
      if (!mediaSignature(bytes, { allowEncrypted: encrypted })) throw probeError('分片内容无效')
      const elapsed = Math.max(1, performance.now() - started)
      return { duration, latencyMs: elapsed, bytes: bytes.length, mbps: bytes.length * 8 / elapsed / 1000 }
    }
    if (!links.length) throw probeError('清单没有可播放线路')
    manifestUrl = links[0]
  }
  throw probeError('HLS 清单层级过深')
}

async function probeMp4(url, signal, knownDuration) {
  const duration = knownDuration || await nativeDuration(url, signal)
  const started = performance.now()
  const { response } = await fetchCatalog(url, { headers: { Range: `bytes=0-${MAX_SAMPLE_BYTES - 1}` } }, signal)
  if (![200, 206].includes(response.status)) throw probeError(`视频返回 ${response.status}`)
  const bytes = await readBounded(response, MAX_SAMPLE_BYTES)
  if (!mediaSignature(bytes)) throw probeError('视频内容无效')
  const elapsed = Math.max(1, performance.now() - started)
  return { duration, latencyMs: elapsed, bytes: bytes.length, mbps: bytes.length * 8 / elapsed / 1000 }
}

export async function probeSource(value, signal, knownDuration = 0) {
  if (signal?.aborted) throw probeError('请求已取消')
  if (!isCatalogUrl(value)) throw probeError('地址不在可信片源列表中')
  const timeout = abortAfter(signal)
  try {
    const url = new URL(value)
    const result = url.pathname.toLowerCase().endsWith('.mp4')
      ? await probeMp4(url.href, timeout.signal, knownDuration)
      : await probeHls(url.href, timeout.signal)
    return {
      duration: Math.round(result.duration * 100) / 100,
      latencyMs: Math.round(result.latencyMs),
      mbps: Math.round(result.mbps * 100) / 100,
      score: Math.round(result.mbps * 1000 / (1 + result.latencyMs / 1000)),
    }
  } catch (error) {
    if (timeout.signal.aborted) throw probeError('请求超时或已取消')
    throw error instanceof Error ? error : probeError('网络异常')
  } finally {
    timeout.done()
  }
}
