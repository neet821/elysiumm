import { expect, it } from 'vitest'
import { positionAt } from '../src/features/radio/useRadio'

it('includes clock correction, loops and holds the station position when paused', () => {
  const track = { playing: true, position: 13, offset: 1200, updated_at_ms: 5000 }
  expect(positionAt(track, 15, 6800)).toBe(1)
  expect(positionAt(track, undefined, 6800)).toBe(16)
  expect(positionAt({ ...track, playing: false }, 15, 6800)).toBe(13)
  expect(positionAt(track, 15, 100)).toBe(13)
})
