import { act, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import Footer from '../src/components/Footer.jsx'

it('keeps the filing link and updates elapsed time across midnight of the deployment clock', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-09-12T10:00:48+08:00'))
    const { unmount } = render(<Footer showCopyright={false} />)
    expect(screen.getByRole('link', { name: '鄂ICP备2025138890号-2' })).toHaveAttribute('href', 'https://beian.miit.gov.cn/')
    const clock = screen.getByRole('time')
    expect(clock).toHaveTextContent('网站已稳定运行 0 天 23 小时 59 分 59 秒')
    act(() => { vi.advanceTimersByTime(1000) })
    expect(clock).toHaveTextContent('网站已稳定运行 1 天 0 小时 0 分 0 秒')
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
