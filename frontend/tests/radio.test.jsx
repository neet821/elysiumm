import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useRadio } from '../src/features/radio/useRadio'

afterEach(() => vi.unstubAllGlobals())

it('loads the published song and refreshes when the tab regains focus', async () => {
  const fetchTrack = vi.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({ audio_url: '/uploads/radio/track.wav' }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ audio_url: '' }) })
  vi.stubGlobal('fetch', fetchTrack)
  const { result } = renderHook(() => useRadio())
  await waitFor(() => expect(result.current.track?.audio_url).toBe('/uploads/radio/track.wav'))
  act(() => window.dispatchEvent(new Event('focus')))
  await waitFor(() => expect(result.current.track?.audio_url).toBe(''))
  expect(fetchTrack).toHaveBeenCalledTimes(2)
})
