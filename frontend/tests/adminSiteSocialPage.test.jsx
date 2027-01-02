import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/utils/request.js', () => ({
  default: {
    get: vi.fn(),
    put: vi.fn(),
  },
}))

import { API_ENDPOINTS } from '../src/config.js'
import AdminSiteSocialPage from '../src/pages/AdminSiteSocialPage.jsx'
import apiClient from '../src/utils/request.js'

const settings = {
  hero_prefix: 'Hello',
  hero_title: 'Blue Album.',
  german_line: 'A line.',
  introduction: 'Intro',
  short_quote: '',
  featured_post_ids: [],
  featured_photo_ids: [],
  featured_collection_ids: [],
  featured_track_ids: [],
  show_messages: true,
  show_history: true,
  background_mode: 'auto',
  cards: [{ id: 'index', size: 'small', theme: 'archive' }],
  social_links: {
    xiaohongshu: '',
    netease: '',
    douyin: '',
    bilibili: '',
    github: 'https://github.com/old',
    steam: '',
  },
  revision: 3,
}

describe('administrator social links', () => {
  beforeEach(() => {
    apiClient.get.mockReset().mockResolvedValue({ data: settings })
    apiClient.put.mockReset().mockResolvedValue({ data: { ...settings, revision: 4 } })
  })

  it('loads the six platform fields and persists the edited links', async () => {
    const user = userEvent.setup()
    render(<AdminSiteSocialPage />)
    await screen.findByDisplayValue('https://github.com/old')

    expect(screen.getByRole('link', { name: '在 Obsidian 中编辑' }).getAttribute('href'))
      .toContain(encodeURIComponent('资源库/站点页面/关于本站.md'))

    const douyin = screen.getByLabelText('抖音')
    await user.type(douyin, 'https://www.douyin.com/user/123')
    await user.click(screen.getByRole('button', { name: '保存社交链接' }))

    await act(async () => {})
    expect(apiClient.get).toHaveBeenCalledWith(API_ENDPOINTS.ADMIN_HOMEPAGE)
    expect(apiClient.put).toHaveBeenCalledWith(
      API_ENDPOINTS.ADMIN_HOMEPAGE,
      expect.objectContaining({
        revision: 3,
        settings: expect.objectContaining({
          social_links: expect.objectContaining({
            github: 'https://github.com/old',
            douyin: 'https://www.douyin.com/user/123',
          }),
        }),
      }),
    )
  })
})
