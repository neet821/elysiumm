import { useEffect, useState } from 'react'

export function positionAt(track, duration, now = Date.now()) {
  if (!track) return 0
  const elapsed = track.playing ? Math.max(0, now + track.offset - track.updated_at_ms) / 1000 : 0
  const seconds = track.position + elapsed
  return duration > 0 && Number.isFinite(duration) ? seconds % duration : seconds
}

export function useRadio(listening = false) {
  const [track, setTrack] = useState(null)
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    let controller
    let timer
    let active = true
    async function refresh() {
      clearTimeout(timer)
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      const start = Date.now()
      const request = controller
      const timeout = setTimeout(() => request.abort(), 8000)
      try {
        const response = await fetch('/api/radio', { cache: 'no-store', signal })
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (!active || signal.aborted) return
        const offset = data.server_now_ms - (start + Date.now()) / 2
        setTrack({ ...data, offset })
        setOffline(false)
      } catch {
        if (active && controller.signal === signal) setOffline(true)
      } finally {
        clearTimeout(timeout)
        if (active && controller.signal === signal) timer = setTimeout(refresh, listening ? 2000 : 10000)
      }
    }
    refresh()
    window.addEventListener('radio-change', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      clearTimeout(timer)
      controller?.abort()
      window.removeEventListener('radio-change', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [listening])
  return { track, offline }
}
