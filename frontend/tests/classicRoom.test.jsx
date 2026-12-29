import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import ClassicRoom from '../src/features/player/ClassicRoom.jsx'

it('accepts boot failures only from the current MineRadio frame', () => {
  const onUnavailable = vi.fn()
  render(<ClassicRoom roomId="2" roomState={{ inRoom: true }} onUnavailable={onUnavailable} />)
  const frame = screen.getByTitle('Mineradio 原版房间播放器')
  const notify = (source, origin) => fireEvent(window, new MessageEvent('message', {
    source, origin, data: { source: 'blue-album-mineradio', type: 'boot-error' },
  }))
  notify(window, window.location.origin)
  notify(frame.contentWindow, 'https://example.org')
  expect(onUnavailable).not.toHaveBeenCalled()
  notify(frame.contentWindow, window.location.origin)
  expect(onUnavailable).toHaveBeenCalledOnce()
})
