import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { API_ENDPOINTS } from '../../config.js'
import apiClient from '../../utils/request.js'
import { isCatalogUrl, probeSource } from './sourceProbe.js'

export function rankedSources(results, duration, rejected) {
  if (!Number.isFinite(duration) || duration <= 0) return []
  return results.filter(r => !rejected.has(r.url) && r.score > 0 &&
    Math.abs(r.duration - duration) <= 0.75).sort((a, b) => b.score - a.score)
}

// Keep selection private to this player. The server item, version and selected
// subtitles stay canonical even if two members use different delivery URLs.
export function useVideoSources(roomId, item, video, latest, isHost = false) {
  const id = item?.id
  const url = item?.source_type === 'external' && isCatalogUrl(item.playback_url)
    ? item.playback_url : null
  const locked = item?.locked_source_name || null
  const key = url ? JSON.stringify([roomId, id, url, locked, isHost]) : null
  const [view, setView] = useState(null)
  const control = useRef(null)
  const duration = Number(item?.duration_seconds) || 0
  const fail = useCallback(() => control.current?.fail() ?? false, [])

  useEffect(() => {
    if (!key || !video) return undefined
    if (locked && !isHost) {
      setView({ key, active: url, name: locked, locked, probing: false, backups: 0 })
      return undefined
    }
    const abort = new AbortController()
    const { signal } = abort
    const rejected = new Set()
    let active = url
    let originalName = locked || '原线路'
    let catalog = []
    let reference = 0
    const results = []
    let probing = true
    let pendingFailure = false
    let originalLoaded = false
    let lastPosition = video.currentTime
    let frozenSince = 0
    let lastProgress = 0
    let waits = []
    const update = () => {
      const choices = rankedSources(results, reference, rejected)
      // A slow metadata probe may time out even when the native player is ready.
      if (originalLoaded && reference > 0 && !rejected.has(url) && !choices.some(r => r.url === url)) {
        choices.push({ url, name: '原线路' })
      }
      const current = results.find(r => r.url === active)
      const best = choices.find(r => !pendingFailure || r.url !== active)
      const paused = latest.current?.snapshot.state === 'paused'
      // Prefer the fastest measured equivalent before play, never interrupt
      // healthy playback just because another link was slightly faster.
      if (!locked && best && best.url !== active && (pendingFailure ||
        (!probing && paused && !rejected.size && best.score && (!current || best.score > current.score * 1.5)))) {
        if (pendingFailure) rejected.add(active)
        active = best.url
        pendingFailure = false
        frozenSince = 0
        waits = []
      }
      const selected = results.find(r => r.url === active)
      const name = locked || selected?.name || originalName
      const options = catalog.map(row => {
        const sample = results.find(r => r.url === row.url)
        const compatible = reference > 0 && Math.abs(sample?.duration - reference) <= 0.75
        return { ...row, duration: sample?.duration, restart: row.url !== url && !compatible }
      })
      if (!signal.aborted) setView({ key, active, selected, name, probing, locked, options, canonical: url,
        backups: choices.filter(r => r.url !== active && !rejected.has(r.url)).length })
    }
    const controller = {
      fail() {
        if (locked || signal.aborted) return false
        const previous = active
        if (pendingFailure) return false
        pendingFailure = true
        update()
        return active !== previous
      },
      duration(seconds) {
        if (seconds > 0 && Number.isFinite(seconds)) {
          reference = seconds
          update()
        }
      },
    }
    control.current = controller
    const metadata = () => {
      if (active === url) {
        originalLoaded = true
        controller.duration(video.duration)
      }
    }
    const waiting = () => {
      if (video.seeking || video.paused || latest.current?.snapshot.state !== 'playing') return
      const now = Date.now()
      waits = [...waits.filter(t => now - t < 30000), now]
      if (waits.length >= 3) controller.fail()
    }
    const progress = () => { lastProgress = Date.now() }
    const playing = () => { pendingFailure = false; frozenSince = 0 }
    video.addEventListener('loadedmetadata', metadata)
    video.addEventListener('progress', progress)
    video.addEventListener('waiting', waiting)
    video.addEventListener('playing', playing)
    const timer = setInterval(() => {
      if (latest.current?.snapshot.state !== 'playing' || video.paused || video.ended ||
          video.currentTime !== lastPosition || video.readyState >= 3) {
        frozenSince = 0
      } else {
        frozenSince ||= Date.now()
        // Allow a healthy seek to fill its buffer, but stop waiting on a dead
        // route once another verified cut can take over. Never chase progress forever.
        const now = Date.now()
        const hasBackup = rankedSources(results, reference, rejected).some(r => r.url !== active)
        const grace = now - lastProgress < 1500 ? 5500 : video.seeking ? 3250 : 2500
        if (!pendingFailure && hasBackup && now - frozenSince >= grace) controller.fail()
      }
      lastPosition = video.currentTime
    }, 250)

    async function measure() {
      update()
      const { data } = await apiClient.get(API_ENDPOINTS.VIDEO_ROOM(roomId) + '/items/' + id + '/sources', { signal })
      if (signal.aborted || !Array.isArray(data)) return
      catalog = data.filter(r => isCatalogUrl(r.url))
      const candidates = catalog.slice(0, 6)
      update()
      if (!candidates.some(r => r.url === url)) candidates.unshift({ name: '原线路', url })
      originalName = candidates.find(r => r.url === url)?.name || '原线路'
      const queue = [...candidates]
      const retries = []
      const probe = async () => {
        while (!signal.aborted && queue.length) {
          const row = queue.shift()
          try {
            const sample = await probeSource(row.url, signal, row.url === url ? reference : 0)
            if (signal.aborted) return
            if (row.url === url && !reference) reference = sample.duration
            results.push({ ...row, ...sample })
            update()
          } catch {
            // Retry transient failures only after all first samples have had a turn.
            if (row.url !== active && !signal.aborted) retries.push(row)
          }
        }
      }
      await Promise.all([probe(), probe(), probe()])
      if (!signal.aborted && retries.length &&
          !rankedSources(results, reference, rejected).some(r => r.url !== active)) {
        queue.push(...retries.slice(0, 2))
        await Promise.all([probe(), probe()])
      }
    }
    measure().catch(() => {}).finally(() => {
      probing = false
      update()
    })
    return () => {
      abort.abort()
      control.current = null
      clearInterval(timer)
      video.removeEventListener('loadedmetadata', metadata)
      video.removeEventListener('progress', progress)
      video.removeEventListener('waiting', waiting)
      video.removeEventListener('playing', playing)
    }
  }, [key, roomId, id, url, video, latest, locked, isHost])

  useEffect(() => { control.current?.duration(duration) }, [duration, key, video])
  const status = key && view?.key === key ? view : null
  const override = status && status.active !== url ? status.active : null
  const localItem = useMemo(() => override ? {
    ...item, playback_url: override, playback_kind: /\.m3u8($|\?)/i.test(override) ? 'hls' : 'file',
    resolution: null,
  } : item, [item, override])
  return { localItem, status, fail, switched: Boolean(override) }
}
