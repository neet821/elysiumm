import { useCallback, useEffect, useState } from 'react'

import { API_ENDPOINTS } from '../../config'
import apiClient from '../../utils/request'


const formatTime = (value) => (
  value ? new Date(value).toLocaleTimeString('zh-CN', { hour12: false }) : '刚刚'
)


export default function LiveMessageBoard({ readOnly = false }) {
  const [content, setContent] = useState('')
  const [messages, setMessages] = useState([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')

  const reload = useCallback(async () => {
    const response = await apiClient.get(API_ENDPOINTS.LIVE_MESSAGES, { skipAuthRedirect: true })
    setMessages(Array.isArray(response.data) ? response.data : [])
  }, [])

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        await reload()
        if (!cancelled) setLoadError('')
      } catch (requestError) {
        if (!cancelled && requestError?.response?.status !== 401) {
          setLoadError(requestError?.response?.status === 403 ? '当前没有留言权限。' : '留言加载失败，请稍后重试。')
        }
      }
    }
    load()
    const timer = window.setInterval(load, 4000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [reload])

  const submit = async (event) => {
    event.preventDefault()
    const trimmedContent = content.trim()
    if (!trimmedContent) {
      setError('请填写留言内容。')
      return
    }
    setSending(true)
    setError('')
    try {
      await apiClient.post(API_ENDPOINTS.LIVE_MESSAGES, {
        content: trimmedContent,
      }, { skipAuthRedirect: true })
      setContent('')
      await reload()
    } catch (requestError) {
      setError(
        requestError?.response?.status === 429
          ? '发送太快了，请稍后再试。'
          : requestError?.response?.status === 403 ? '当前没有留言权限。' : '留言发送失败，请稍后重试。',
      )
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="live-message-board" aria-label="直播留言">
      <header>
        <h2>留言区</h2>
      </header>
      {(error || loadError) && <p className="live-message-board__error" role="alert">{error || loadError}</p>}
      <ul tabIndex={readOnly ? 0 : undefined} aria-label={readOnly ? '留言记录' : undefined}>
        {messages.map((message) => (
          <li key={message.id}>
            <div>
              <strong>{message.nickname}</strong>
              <time>{formatTime(message.created_at)}</time>
            </div>
            <p>{message.content}</p>
          </li>
        ))}
        {!messages.length && <li className="live-message-board__empty">还没有留言。</li>}
      </ul>
      {!readOnly && (
        <form onSubmit={submit}>
          <textarea
            aria-label="留言内容"
            maxLength={300}
            placeholder="说点什么…"
            value={content}
            onChange={(event) => setContent(event.target.value)}
          />
          <button type="submit" disabled={sending}>
            {sending ? '发送中…' : '发送留言'}
          </button>
        </form>
      )}
    </section>
  )
}
