import { Clock3, LogIn, RefreshCw, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'

import LiveMessageBoard from '../features/live/LiveMessageBoard'
import Standby from '../features/live/Standby'
import LivePlayer from '../features/live/LivePlayer'
import useLiveSession from '../features/live/useLiveSession'
import AdminLivePage from './AdminLivePage'
import { useOptionalAuth } from '../contexts/AuthContext'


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


function MinimalWatchPage({ isLoading, isLive, liveSessionId, mediaUrl, retry, showMessages, state, status }) {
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
        <div className={showMessages ? 'broadcast-stage with-chat' : 'broadcast-stage'}>
          {isLive ? <LivePlayer mediaUrl={mediaUrl} minimal onRefresh={retry} /> : <Standby />}
          {showMessages && <LiveMessageBoard key={liveSessionId ?? 'standby'} liveSessionId={liveSessionId} />}
        </div>
      </section>
    </main>
  )
}

function PublicLivePage({ showMessages = true }) {
  const { liveSessionId, mediaUrl, retry, state, status } = useLiveSession()
  const isLoading = state === 'loading' || state === 'authorizing'
  const isLive = state === 'live' && mediaUrl
  return <MinimalWatchPage isLoading={isLoading} isLive={isLive} liveSessionId={liveSessionId} mediaUrl={mediaUrl} retry={retry} showMessages={showMessages} state={state} status={status} />
}

export default function LivePage() {
  const { isAdmin, loading } = useOptionalAuth()
  const isWatchPage = new URLSearchParams(window.location.search).get('watch') === '1'

  if (loading) {
    return <section className="live-state" role="status" aria-live="polite"><p>正在确认账户…</p></section>
  }

  return isAdmin && !isWatchPage ? <AdminLivePage /> : <PublicLivePage showMessages={!isWatchPage} />
}
