import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { rankedSources, useVideoSources } from '../src/features/video/useVideoSources.js'

const { get, probe } = vi.hoisted(() => ({ get: vi.fn(), probe: vi.fn() }))
vi.mock('../src/utils/request.js', () => ({ default: { get } }))
vi.mock('../src/features/video/sourceProbe.js', () => ({
  isCatalogUrl: value => Boolean(value?.startsWith('https://')), probeSource: probe,
}))

const original = 'https://ana.girigirilove.com/test.mp4'
const backup = 'https://play.xluuss.com/play/test/index.m3u8'
const other = 'https://play.modujx10.com/test/index.m3u8'
const rows = [
  { url: original, duration: 1400, score: 300 },
  { url: backup, duration: 1400.1, score: 100 },
  { url: other, duration: 1505, score: 900 },
]
const item = { id: 9, playback_url: original, source_type: 'external', playback_kind: 'file', duration_seconds: 1400 }
const room = { current: { snapshot: { state: 'playing', version: 42, media_id: 9 } } }

function setup(video = document.createElement('video')) {
  get.mockResolvedValue({ data: rows.map(({ url }) => ({ url })) })
  probe.mockImplementation(async url => rows.find(r => r.url === url))
  return renderHook(media => useVideoSources(3, media, video, room), { initialProps: item })
}

afterEach(() => vi.resetAllMocks())

describe('per-client video sources', () => {
  it('rejects different cuts, unknown durations and failed routes', () => {
    expect(rankedSources(rows, 1400, new Set([original]))).toEqual([rows[1]])
    expect(rankedSources(rows, 0, new Set())).toEqual([])
    expect(rankedSources(rows, NaN, new Set())).toEqual([])
  })

  it('switches away from a failed top-ranked URL without changing the room or looping', async () => {
    const { result, unmount } = setup()
    await waitFor(() => expect(result.current.status?.backups).toBe(1))
    expect(result.current.localItem).toBe(item)
    act(() => { expect(result.current.fail()).toBe(true) })
    expect(result.current.localItem).toMatchObject({ id: 9, playback_url: backup, playback_kind: 'hls' })
    expect(result.current.status.backups).toBe(0)
    act(() => { expect(result.current.fail()).toBe(false) })
    expect(result.current.localItem.playback_url).toBe(backup)
    expect(room.current.snapshot.version).toBe(42)
    expect(item.playback_url).toBe(original)
    unmount()
  })

  it('retrieves a backup after a transient segment failure without retrying forever', async () => {
    const { result, unmount } = setup()
    let attempts = 0
    probe.mockImplementation(async url => {
      if (url === backup && ++attempts === 1) throw new Error('network reset')
      return rows.find(r => r.url === url)
    })
    await waitFor(() => expect(result.current.status?.backups).toBe(1))
    expect(attempts).toBe(2)
    expect(result.current.localItem).toBe(item)
    unmount()
  })

  it('allows a short seek, then switches a frozen client without a room command', async () => {
    const video = document.createElement('video')
    Object.defineProperties(video, { paused: { value: false }, seeking: { value: true } })
    vi.useFakeTimers()
    const { result, unmount } = setup(video)
    try {
      await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
      expect(result.current.localItem).toBe(item)
      act(() => { video.dispatchEvent(new Event('progress')); vi.advanceTimersByTime(750) })
      expect(result.current.localItem).toBe(item)
      act(() => vi.advanceTimersByTime(1000))
      expect(result.current.localItem.playback_url).toBe(backup)
      expect(room.current.snapshot.version).toBe(42)
    } finally {
      unmount()
      vi.useRealTimers()
    }
  })

  it('offers different cuts to the host only as restarts and never auto-switches a pinned route', async () => {
    const video = document.createElement('video')
    get.mockResolvedValue({ data: rows.map(({ url }) => ({ url })) })
    probe.mockImplementation(async url => rows.find(row => row.url === url))
    const locked = { ...item, locked_source_name: '房主线路' }
    const { result, rerender, unmount } = renderHook(({ media, host }) => useVideoSources(3, media, video, room, host),
      { initialProps: { media: locked, host: false } })
    expect(result.current.status.name).toBe('房主线路')
    expect(get).not.toHaveBeenCalled()
    rerender({ media: locked, host: true })
    await waitFor(() => expect(result.current.status?.probing).toBe(false))
    expect(result.current.status.options.map(row => row.restart)).toEqual([false, false, true])
    act(() => { expect(result.current.fail()).toBe(false) })
    expect(result.current.localItem.playback_url).toBe(original)
    rerender({ media: item, host: true })
    await waitFor(() => expect(result.current.status?.backups).toBe(1))
    act(() => { expect(result.current.fail()).toBe(true) })
    expect(result.current.localItem.playback_url).toBe(backup)
    rerender({ media: locked, host: false })
    expect(result.current.localItem.playback_url).toBe(original)
    unmount()
  })

  it('cancels stale probes on a media change and leaves uploaded items alone', async () => {
    const { result, rerender, unmount } = setup()
    await waitFor(() => expect(probe).toHaveBeenCalled())
    const signal = probe.mock.calls[0][1]
    const upload = { ...item, id: 10, source_type: 'upload', playback_url: '/api/video/items/10/stream' }
    rerender(upload)
    expect(signal.aborted).toBe(true)
    expect(result.current.localItem).toBe(upload)
    expect(result.current.fail()).toBe(false)
    expect(get).toHaveBeenCalledTimes(1)
    unmount()
  })
})
