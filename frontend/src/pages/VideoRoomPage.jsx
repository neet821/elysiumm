import { ArrowLeft, Copy, ListVideo, LogOut, MessageCircle, RefreshCw, Settings, Users } from 'lucide-react'
import { useState } from 'react'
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

export default function VideoRoomPage({ isDark = false }) {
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
        <div
          role="toolbar"
          aria-label="观影房工具栏"
          className="video-room-toolbar mb-4 flex min-h-16 max-w-[1600px] flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={leave} className={mobile ? 'mobile-back' : 'rounded-lg p-2'} aria-label="退出房间">{mobile ? <ArrowLeft size={17} /> : <LogOut size={18} />}</button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold">{room.room_name}</h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <button type="button" className="inline-flex items-center gap-1 rounded-md border border-sky-700 bg-sky-600 px-2 py-1 font-semibold text-white shadow-sm hover:bg-sky-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-700" aria-label="复制分享链接" onClick={copyShareLink}><Copy size={13} /><span className="video-share-label">复制分享链接</span></button>
                <span className="video-room-permission">{room.control_mode === 'host_only' ? '房主控制' : '全员控制'}</span>
              </div>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
            {!mobile && <span className="flex items-center gap-1 text-sm"><Users size={16} />{online}</span>}
            <span role="status" className="video-sync-state rounded-full bg-slate-200 px-3 py-1 text-xs dark:bg-slate-800">
              {STATUS_LABELS[syncStatus] || STATUS_LABELS.connecting}
            </span>
            <button type="button" onClick={resync} className="rounded-lg p-2" aria-label="重新同步"><RefreshCw size={17} /></button>
          </div>
        </div>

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
