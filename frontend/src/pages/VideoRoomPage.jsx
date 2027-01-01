import { usePageTitle } from '../components/layout/PageTitle.jsx'
import { ArrowLeft, Copy, ListVideo, LogOut, MessageCircle, RefreshCw, Settings, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useMobileLayout } from '../contexts/useMobileLayout.js'
import { useParams, useNavigate } from 'react-router-dom'

import { useAuth } from '../contexts/AuthContext.jsx'
import VideoRoomSidebar from '../features/video/VideoRoomSidebar.jsx'
import VideoRoomCommunity from '../features/video/VideoRoomCommunity.jsx'
import VideoStage from '../features/video/VideoStage.jsx'
import { useVideoRoom } from '../features/video/useVideoRoom.js'
import { buildRoomShareUrl, copyText } from './roomShareUtils.js'


const STATUS_LABELS = {
  connecting: '正在连接…',
  error: '同步暂时失败',
  reconnecting: '连接中断，正在恢复…',
  synced: '已与服务器同步',
  syncing: '正在同步…',
}

export default function VideoRoomPage({ isDark = false, onRoomJoined }) {
  const { id } = useParams()
  const mobile = useMobileLayout()
  const [panel, setPanel] = useState(null)
  const navigate = useNavigate()
  const { user, loading: authLoading } = useAuth()
  const roomState = useVideoRoom({ navigate, roomId: id, user })
  const { leave, loading, members, notice, resync, room, syncStatus } = roomState
  const online = members.filter((member) => member.is_online !== false).length
  const copyShareLink = async () => {
    try {
      await copyText(buildRoomShareUrl({ ...window.location, pathname: `/rooms/watch/${id}`, search: '', hash: '' }))
    } catch {
      // Clipboard access is optional; the URL remains visible in the browser.
    }
  }

  usePageTitle(room?.room_name || '观影房')
  const joined = !loading && Boolean(room) && String(room.id) === id
  useEffect(() => {
    if (joined) onRoomJoined?.()
  }, [joined, onRoomJoined])

  if (authLoading || loading || !room) {
    return (
      <section className="video-room-page flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">
        <p role="status">正在进入视频房…</p>
      </section>
    )
  }

  return (
    <section className={`video-room-page ${isDark ? 'bg-slate-950 text-slate-100' : 'bg-slate-100 text-slate-900'} min-h-screen`}>
      <div className="video-room-layout mx-auto max-w-[1600px] p-4">
        <header className="video-room-toolbar" role="toolbar" aria-label="观影房工具栏">
          <div className="video-room-toolbar__leading">
            <button type="button" onClick={leave} aria-label="退出房间" title="退出房间">
              {mobile ? <ArrowLeft size={19} /> : <LogOut size={19} />}
            </button>
            <h1 title={room.room_name}>{room.room_name}</h1>
            <button type="button" aria-label="复制分享链接" title="复制分享链接" onClick={copyShareLink}>
              <Copy size={17} /><span className="video-share-label">复制分享链接</span>
            </button>
            <span className={mobile ? 'sr-only' : 'video-room-permission'}>{room.control_mode === 'host_only' ? '房主控制' : '全员控制'}</span>
          </div>
          <div className="video-room-toolbar__status" role="group" aria-label="观影房同步状态">
            {!mobile && <span className="video-room-online"><Users size={16} />{online}</span>}
            <span role="status" className="video-sync-state">{STATUS_LABELS[syncStatus] || STATUS_LABELS.connecting}</span>
            <button type="button" onClick={resync} aria-label="重新同步" title="重新同步"><RefreshCw size={19} /></button>
          </div>
        </header>

        {notice && (
          <div className="mb-4">
            <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">{notice}</p>
          </div>
        )}

        <div className="video-room-content grid content-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem] xl:grid-rows-[auto_1fr]">
          <div className="video-room-stage-wrap min-w-0 xl:col-start-1 xl:row-start-1">
            <VideoStage roomState={roomState} mobile={mobile} />
          </div>
          {mobile && (
            <div className="video-room-actions" role="group" aria-label="观影房功能">
              {[
                ['queue', '片单', ListVideo],
                ['chat', '聊天', MessageCircle],
                ['members', `成员 ${online}`, Users],
                ...(roomState.isHost ? [['settings', '设置', Settings]] : []),
              ].map(([id, label, Icon]) => (
                <button key={id} type="button" aria-pressed={panel === id}
                  onClick={() => setPanel((current) => current === id ? null : id)}>
                  <Icon size={16} aria-hidden="true" />{label}
                </button>
              ))}
            </div>
          )}
          <div data-testid="video-room-community" hidden={mobile && panel !== 'members' && panel !== 'chat'} className="video-community-wrap order-3 min-w-0 xl:col-start-1 xl:row-start-2">
            <VideoRoomCommunity roomState={roomState} panel={mobile ? panel || 'closed' : undefined} />
          </div>
          <div hidden={mobile && panel !== 'queue' && panel !== 'settings'} className="video-sidebar-wrap order-2 min-w-0 xl:col-start-2 xl:row-start-1 xl:row-span-2">
            <VideoRoomSidebar roomState={roomState} panel={mobile ? panel || 'closed' : undefined} />
          </div>
        </div>
      </div>
    </section>
  )
}
