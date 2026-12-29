import { API_ENDPOINTS } from '../../config'
import apiClient from '../../utils/request'
import { normalizeLyrics } from './playerTrack.js'

// MineRadio uses LRC timestamps. Keep access to the authenticated catalog
// in the shell and expose only search and the current room track's lyrics.
export async function roomCatalog(path, current, signal) {
  const { pathname, searchParams } = new URL(path, window.location.origin)
  if (pathname === '/api/search' || pathname === '/api/qq/search') {
    const provider = pathname.includes('/qq/') ? 'qq' : 'netease'
    const q = searchParams.get('keywords')?.trim()
    const offset = Math.max(0, Number(searchParams.get('offset')) || 0)
    if (!q || (offset && provider !== 'netease')) return { songs: [] }
    const { data } = await apiClient.get(API_ENDPOINTS.MUSIC_SEARCH, {
      params: { q, provider, limit: 30, ...(offset ? { offset } : {}) }, signal,
    })
    const songs = (data.versions || data.items || []).flatMap(item => {
      const candidate = item.provider === provider ? item : item.providers?.find(entry => entry.provider === provider)
      if (!candidate) return []
      const id = candidate.provider_track_id
      return [{
        id, mid: id, mediaMid: candidate.media_mid, provider, source: provider,
        catalogVersion: Boolean(item.provider_track_id),
        name: item.title, artist: item.artist, album: item.album,
        cover: item.artwork_url, duration: item.duration_seconds * 1000,
      }]
    })
    return { songs, hasMore: Number(data.next_offset) > offset, nextOffset: data.next_offset }
  }
  if (pathname.endsWith('/lyric') && current) {
    const id = searchParams.get('mid') || searchParams.get('id')
    if (id !== String(current.provider_track_id)) return {}
    let lines = normalizeLyrics(current.lyrics)
    if (!lines.length && current.canonical_track_id) {
      const { data } = await apiClient.get(API_ENDPOINTS.MUSIC_LYRICS(current.canonical_track_id), {
        params: { provider: current.provider, provider_track_id: id }, signal,
      })
      lines = normalizeLyrics(data.lines)
    }
    const lyric = lines.map(({ time, text }) => {
      const ms = Math.round(time * 1000)
      return '[' + String(Math.floor(ms / 60000)).padStart(2, '0') + ':' +
        (ms % 60000 / 1000).toFixed(3).padStart(6, '0') + ']' + text
    }).join('\n')
    return { lyric, lrc: { lyric } }
  }
  return {}
}
