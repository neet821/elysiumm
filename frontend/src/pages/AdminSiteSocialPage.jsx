import { useCallback, useEffect, useState } from 'react'

import { API_ENDPOINTS } from '../config.js'
import { SOCIAL_PLATFORMS } from '../components/site/socialPlatforms.js'
import { Button, Card, Input, Skeleton } from '../components/ui/index.js'
import apiClient from '../utils/request.js'

const aboutNote = 'obsidian://open?vault=Obsidian%20Vault&file=' + encodeURIComponent('资源库/站点页面/关于本站.md')

const emptyLinks = () => Object.fromEntries(SOCIAL_PLATFORMS.map(({ id }) => [id, '']))

const errorDetail = (error, fallback) => {
  const detail = error?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) return detail.map((item) => item.msg || String(item)).join(', ')
  return fallback
}

export default function AdminSiteSocialPage() {
  const [links, setLinks] = useState(emptyLinks)
  const [homepageSettings, setHomepageSettings] = useState(null)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const response = await apiClient.get(API_ENDPOINTS.ADMIN_HOMEPAGE)
      const data = response.data || {}
      setHomepageSettings(data)
      setRevision(data.revision || 0)
      setLinks({ ...emptyLinks(), ...(data.social_links || {}) })
    } catch (requestError) {
      setError(errorDetail(requestError, '社交链接暂时无法载入。'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const save = async (event) => {
    event.preventDefault()
    if (!homepageSettings || saving) return
    setError('')
    setSuccess('')
    const settings = Object.fromEntries(
      Object.entries(homepageSettings).filter(([key]) => !['revision', 'updated_at'].includes(key)),
    )
    settings.social_links = Object.fromEntries(
      SOCIAL_PLATFORMS.map(({ id }) => [id, links[id]?.trim() || '']),
    )
    setSaving(true)
    try {
      const response = await apiClient.put(API_ENDPOINTS.ADMIN_HOMEPAGE, { revision, settings })
      const data = response.data || {}
      setHomepageSettings(data)
      setRevision(data.revision || 0)
      setLinks({ ...emptyLinks(), ...(data.social_links || {}) })
      setSuccess('社交链接已保存。')
    } catch (requestError) {
      setError(errorDetail(requestError, '社交链接保存失败，请重新载入后再试。'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <Skeleton className="admin-homepage__loading" label="正在载入社交链接" />

  return (
    <section className="admin-homepage route-shell">
      <header className="admin-homepage__intro">
        <h1>站点资料</h1>
      </header>
      <section className="admin-homepage__section">
        <h2>关于本站</h2>
        <p>在 Obsidian 修改正文，笔记同步后会更新网站。</p>
        <a href={aboutNote}>在 Obsidian 中编辑</a>
      </section>
      <form className="admin-homepage__form" onSubmit={save}>
        <Card as="fieldset" className="admin-homepage__section" disabled={!homepageSettings || saving}>
          <legend>社交平台</legend>
          <p>填写链接后，页脚会显示对应平台的图标。清空链接即可隐藏。</p>
          {SOCIAL_PLATFORMS.map(({ id, label }) => (
            <Input
              key={id}
              label={label}
              type="url"
              value={links[id] || ''}
              maxLength={500}
              placeholder="https://"
              onChange={(event) => {
                setLinks((current) => ({ ...current, [id]: event.target.value }))
                setSuccess('')
              }}
            />
          ))}
        </Card>
        {error && <p className="admin-homepage__message admin-homepage__message--error" role="alert">{error}</p>}
        {success && <p className="admin-homepage__message admin-homepage__message--success" role="status">{success}</p>}
        <footer className="admin-homepage__actions">
          {homepageSettings
            ? <Button type="submit" isLoading={saving}>保存社交链接</Button>
            : <Button type="button" onClick={load}>重新载入</Button>}
        </footer>
      </form>
    </section>
  )
}
