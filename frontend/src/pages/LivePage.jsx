import { Clock3, Link2, LogIn, RefreshCw, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { copyText } from './roomShareUtils.js'

import LiveMessageBoard from '../features/live/LiveMessageBoard'
import Standby from '../features/live/Standby'
import LivePlayer from '../features/live/LivePlayer'
import useLiveSession from '../features/live/useLiveSession'
import AdminLivePage from './AdminLivePage'
import { useOptionalAuth } from '../contexts/AuthContext'
import { usePublicContent } from '../contexts/PublicContentContext.jsx'


const stateMessages = {
  waiting: {
    title: '等待开播',
    description: '主播上线后，画面会自动出现在这里。',
  },
  ended: {
    title: '直播已结束',
    description: '感谢观看，下一次开播时这里会出现新的画面。',
  },
  invite_invalid: {
    title: '邀请链接已失效',
    description: '请向直播间管理员获取新的邀请链接。',
  },
  login_required: {
    title: '登录后即可观看',
    description: '这个直播间只向指定用户开放。',
  },
  forbidden: {
    title: '你没有观看权限',
    description: '当前直播间没有向这个账号开放。',
  },
  service_unavailable: {
    title: '直播服务暂时不可用',
    description: '连接没有建立，请稍后再试。',
  },
}


function StatePanel({ state, retry }) {
  const message = stateMessages[state]
  if (!message) return null
  const isWaiting = state === 'waiting'
  const isEnded = state === 'ended'
  const isLogin = state === 'login_required'
  return (
    <section className="live-state" role={isWaiting || isEnded ? 'status' : 'alert'}>
      <span className="live-state__icon" aria-hidden="true">
        {isWaiting ? <Clock3 /> : <ShieldCheck />}
      </span>
      <p className="live-state__eyebrow">直播</p>
      <h2>{message.title}</h2>
      <p>{message.description}</p>
      {isEnded ? null : isLogin ? (
        <Link className="live-state__action" to={`/login?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`}>
          <LogIn aria-hidden="true" />
          前往登录
        </Link>
      ) : (
        <button className="live-state__action" type="button" onClick={retry}>
          <RefreshCw aria-hidden="true" />
          {isWaiting ? '立即检查' : '重新连接'}
        </button>
      )}
    </section>
  )
}


const liveAccessLabels = { public: '公开观看', allowlist: '限指定用户观看', invite: '凭邀请观看' }

const recentWritingKey = 'live:recent-writing'

async function loadRecentWriting() {
  const response = await fetch('/api/articles')
  if (!response.ok) return []
  const { articles } = await response.json()
  if (!Array.isArray(articles)) return []
  const published = item => Date.parse(item.publishedAt || item.date || item.createdAt || '') || 0
  return articles
    .filter(item => item?.title && item.slug && ['article', 'essay'].includes(item.contentType || item.type))
    .sort((a, b) => published(b) - published(a))
    .slice(0, 3)
}

function RecentWriting() {
  const cache = usePublicContent()
  const [articles, setArticles] = useState(() => cache.read(recentWritingKey) || [])

  useEffect(() => {
    let active = true
    cache.request(recentWritingKey, loadRecentWriting, { freshness: 60000 })
      .then(items => { if (active) setArticles(items) })
      .catch(() => {})
    return () => { active = false }
  }, [cache])

  if (!articles.length) return null
  return (
    <div className="broadcast-details__recent">
      <h2>最近更新</h2>
      <ul>
        {articles.map(item => (
          <li key={item.slug}><Link to={`/article/${encodeURIComponent(item.slug)}`}>{item.title}</Link></li>
        ))}
      </ul>
    </div>
  )
}


function LiveRoomDetails({ isLive, state, status }) {
  const [shareFeedback, setShareFeedback] = useState('')
  const accessLabel = liveAccessLabels[status?.access_mode]
  const description = status?.description?.trim()
  const started = status?.started_at ? new Date(status.started_at) : null
  const startedLabel = started && Number.isFinite(started.getTime())
    ? started.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : null
  const broadcastLabel = isLive ? '已开播' : state === 'ended' ? '已结束' : '待开播'

  async function share() {
    try {
      await copyText(new URL('/live?watch=1', window.location.origin).href)
      setShareFeedback('已复制')
    } catch {
      setShareFeedback('复制失败')
    }
  }

  return (
    <section className="broadcast-details" aria-label="直播间信息">
      <div className="broadcast-details__bar">
        <span className="broadcast-details__state" data-live={Boolean(isLive)}>{broadcastLabel}</span>
        {accessLabel && <span>{accessLabel}</span>}
        {startedLabel && <time dateTime={started.toISOString()}>{isLive ? '开播于' : '上次开播'} {startedLabel}</time>}
        {status?.access_mode === 'public' && (
          <button type="button" className="broadcast-details__share" onClick={share}>
            <Link2 size={16} aria-hidden="true" />分享直播间
          </button>
        )}
        {shareFeedback && <span role="status">{shareFeedback}</span>}
      </div>
      {description && <p className="broadcast-details__description">{description}</p>}
      <RecentWriting />
    </section>
  )
}


function MinimalWatchPage({ isLoading, isLive, liveSessionId, mediaUrl, retry, state, status }) {
  if (isLoading) {
    return <main className="live-watch-page"><div className="live-watch-page__status" role="status">正在连接直播间…</div></main>
  }

  if (!isLive && !['waiting', 'ended'].includes(state)) {
    return <main className="live-watch-page"><StatePanel state={state} retry={retry} /></main>
  }

  return (
    <main className="live-watch-page broadcast">
      <section className="broadcast-content">
        <header className="broadcast-heading">
          <h1>{status?.title || '直播'}</h1>
          {!isLive && <button type="button" aria-label="刷新直播" onClick={retry}><RefreshCw size={17} /></button>}
        </header>
        <div className="broadcast-stage with-chat">
          <div className="broadcast-video-column">
            {isLive ? <LivePlayer mediaUrl={mediaUrl} minimal onRefresh={retry} /> : <Standby />}
            <LiveRoomDetails isLive={isLive} state={state} status={status} />
          </div>
          <LiveMessageBoard key={liveSessionId ?? 'standby'} liveSessionId={liveSessionId} />
        </div>
      </section>
    </main>
  )
}

function PublicLivePage() {
  const { liveSessionId, mediaUrl, retry, state, status } = useLiveSession()
  const isLoading = state === 'loading' || state === 'authorizing'
  const isLive = state === 'live' && mediaUrl
  return <MinimalWatchPage isLoading={isLoading} isLive={isLive} liveSessionId={liveSessionId} mediaUrl={mediaUrl} retry={retry} state={state} status={status} />
}

export default function LivePage() {
  const { isAdmin, loading } = useOptionalAuth()
  const isWatchPage = new URLSearchParams(window.location.search).get('watch') === '1'

  if (loading) {
    return <section className="live-state" role="status" aria-live="polite"><p>正在确认账户…</p></section>
  }

  return isAdmin && !isWatchPage ? <AdminLivePage /> : <PublicLivePage />
}
