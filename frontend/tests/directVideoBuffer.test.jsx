import { afterEach, describe, expect, it, vi } from 'vitest'
import { isDirectMp4, watchDirectBuffer, rejoinBufferedPlayback } from '../src/features/video/directVideoBuffer.js'

function stalledVideo() {
  vi.useFakeTimers()
  const video = Object.assign(new EventTarget(), { currentTime: 274, readyState: 1, paused: false })
  const reconnect = vi.fn()
  const stop = watchDirectBuffer(video, reconnect)
  const emit = name => video.dispatchEvent(new Event(name))
  return { video, reconnect, stop, emit }
}

afterEach(() => vi.useRealTimers())

describe('direct video buffering', () => {
  it('only handles Kazumi direct MP4 files', () => {
    const item = { source_type: 'external', playback_url: 'https://ana.girigirilove.com/video.mp4?q=1' }
    expect(isDirectMp4(item)).toBe(true)
    expect(isDirectMp4({ ...item, playback_kind: 'hls' })).toBe(false)
    expect(isDirectMp4({ ...item, playback_url: '/api/video/items/7/stream' })).toBe(false)
    expect(isDirectMp4({ ...item, playback_url: 'https://badgirigirilove.com/video.mp4' })).toBe(false)
    expect(isDirectMp4({ ...item, source_type: 'upload' })).toBe(false)
  })

  it('keeps progressing downloads and retries a frozen range only once at its position', () => {
    const { video, reconnect, stop, emit } = stalledVideo()
    vi.advanceTimersByTime(10000)
    emit('progress')
    vi.advanceTimersByTime(10000)
    expect(reconnect).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2000)
    expect(reconnect).toHaveBeenCalledWith(274)
    emit('waiting')
    vi.advanceTimersByTime(60000)
    expect(reconnect).toHaveBeenCalledTimes(1)
    video.currentTime += 35
    video.readyState = 4
    emit('timeupdate')
    video.readyState = 1
    emit('waiting')
    vi.advanceTimersByTime(12000)
    expect(reconnect).toHaveBeenLastCalledWith(309)
    stop()
  })

  it.each(['pause', 'playing', 'emptied', 'ended', 'dispose'])('cancels recovery on %s', name => {
    const { reconnect, emit, stop } = stalledVideo()
    if (name === 'dispose') stop()
    else emit(name)
    vi.advanceTimersByTime(15000)
    expect(reconnect).not.toHaveBeenCalled()
    stop()
  })
})

it('waits for the room position to be buffered after the first replacement frame', () => {
  const seek = vi.fn()
  let end = 169
  const media = { currentTime: 168, readyState: 4, buffered: { length: 1, start: () => 165, end: () => end } }
  rejoinBufferedPlayback(media, 170, seek)
  expect(seek).not.toHaveBeenCalled()
  end = 174
  rejoinBufferedPlayback(media, 170.25, seek)
  rejoinBufferedPlayback({ ...media, seeking: true }, 171, seek)
  rejoinBufferedPlayback({ ...media, currentTime: 170 }, 170.25, seek)
  expect(seek).toHaveBeenCalledTimes(1)
})
