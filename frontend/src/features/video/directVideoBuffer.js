// Leave native HLS, protected streams, uploads and local files to their own loaders.
export function isDirectMp4(item) {
  if (item?.source_type !== 'external' || item.playback_kind === 'hls') return false
  try {
    const url = new URL(item.playback_url)
    return url.protocol === 'https:' && !url.port && /\.girigirilove\.(com|net)$/.test(url.hostname)
      && /\.mp4$/i.test(url.pathname)
  } catch {
    return false
  }
}

// A slow but progressing download is better than starting a new range request.
// Only retry a frozen player once, then require sustained playback before rearming.
export function watchDirectBuffer(video, reconnect) {
  let timer
  let retriedAt = null
  const clear = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const check = () => {
    clear()
    if (video.paused || video.ended || video.error || video.readyState >= 3 || retriedAt !== null) return
    const position = video.currentTime
    timer = setTimeout(() => {
      timer = undefined
      if (video.paused || video.ended || video.error || video.readyState >= 3 || video.currentTime !== position) return
      retriedAt = position
      reconnect(position)
    }, 12000)
  }
  const progress = () => {
    if (timer !== undefined) check()
  }
  const advanced = () => {
    if (retriedAt !== null && Math.abs(video.currentTime - retriedAt) >= 30 && video.readyState >= 3) {
      retriedAt = null
    }
  }
  const handlers = { waiting: check, stalled: check, progress, timeupdate: advanced,
    playing: clear, pause: clear, ended: clear, emptied: clear, seeking: check }
  for (const [name, handler] of Object.entries(handlers)) video.addEventListener(name, handler)
  if (!video.paused) check()
  return () => {
    clear()
    for (const [name, handler] of Object.entries(handlers)) video.removeEventListener(name, handler)
  }
}

// The first decoded frame often arrives before the projected room position
// is buffered. Wait for continuous data before issuing the one local seek.
export function rejoinBufferedPlayback(media, target, correct) {
  if (media.paused || media.seeking || media.readyState < 3 ||
      Math.abs(target - media.currentTime) <= 0.5) return
  for (let i = 0; i < media.buffered.length; i++) {
    if (media.buffered.start(i) <= target && media.buffered.end(i) >= target + 0.5) {
      correct()
      return
    }
  }
}
