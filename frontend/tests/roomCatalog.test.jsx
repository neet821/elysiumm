import { expect, it, vi } from 'vitest'
import { roomCatalog } from '../src/features/player/roomCatalog.js'
import apiClient from '../src/utils/request'

vi.mock('../src/utils/request', () => ({ default: { get: vi.fn() } }))

it('maps the selected provider and converts seconds to MineRadio milliseconds', async () => {
  apiClient.get.mockResolvedValueOnce({ data: { items: [{
    title: 'Signal', duration_seconds: 61,
    providers: [{ provider: 'netease', provider_track_id: '1' }, { provider: 'qq', provider_track_id: 'q2' }],
  }] } })
  const result = await roomCatalog('/api/qq/search?keywords=Signal')
  expect(result.songs).toMatchObject([{ name: 'Signal', provider: 'qq', mid: 'q2', duration: 61000 }])
  expect(apiClient.get).toHaveBeenCalledWith(expect.stringContaining('/api/music/search'),
    expect.objectContaining({ params: { q: 'Signal', provider: 'qq', limit: 30 } }))
})

it('only returns synchronized lyrics for the current track', async () => {
  const track = { provider_track_id: 'a', lyrics: [{ time: 61.25, text: 'Signal' }] }
  expect(await roomCatalog('/api/lyric?id=b', track)).toEqual({})
  expect(await roomCatalog('/api/lyric?id=a', track)).toMatchObject({ lyric: '[01:01.250]Signal' })
})

it('passes the provider offset and keeps pagination after canonical merging', async () => {
  apiClient.get.mockResolvedValueOnce({ data: { next_offset: 60, items: [{
    title: 'Another Track', duration_seconds: 80,
    providers: [{ provider: 'netease', provider_track_id: '2' }],
  }] } })
  const result = await roomCatalog('/api/search?keywords=Artist&offset=30')
  expect(apiClient.get).toHaveBeenLastCalledWith(expect.stringContaining('/api/music/search'),
    expect.objectContaining({ params: { q: 'Artist', provider: 'netease', limit: 30, offset: 30 } }))
  expect(result).toMatchObject({ hasMore: true, nextOffset: 60 })
})
