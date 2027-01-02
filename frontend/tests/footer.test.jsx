import { act, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

import Footer from '../src/components/Footer.jsx'

it('keeps the filing link and updates elapsed time across midnight of the deployment clock', () => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
  try {
    vi.setSystemTime(new Date('2026-09-12T10:00:48+08:00'))
    const { unmount } = render(<Footer showCopyright={false} />, { wrapper: MemoryRouter })
    expect(screen.getByRole('link', { name: '鄂ICP备2025138890号-2' })).toHaveAttribute('href', 'https://beian.miit.gov.cn/')
    const clock = screen.getByRole('time')
    expect(clock).toHaveTextContent('网站已运行 0 天 23 小时 59 分 59 秒')
    act(() => { vi.advanceTimersByTime(1000) })
    expect(clock).toHaveTextContent('网站已运行 1 天 0 小时 0 分 0 秒')
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

it('shows totals beside the clock and only links configured social profiles', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url) => ({
    ok: true,
    json: async () => String(url).endsWith('/site-traffic')
      ? { visitors: 12, views: 345 }
      : { social_links: { github: 'https://github.com/example', steam: '' } },
  })))
  try {
    render(<Footer />, { wrapper: MemoryRouter })
    expect(await screen.findByText('345')).toBeInTheDocument()
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '关于本站' })).toHaveAttribute('href', '/about')
    expect(await screen.findByRole('link', { name: 'GitHub' })).toHaveAttribute('href', 'https://github.com/example')
    expect(screen.queryByRole('link', { name: 'Steam' })).not.toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
  }
})
