import { useState } from 'react'
import { ListPlus, Play, Trash2 } from 'lucide-react'
import { videoSourceLabel } from './videoRoomShared.js'

export function AddToQueue({ disabled, onClick }) {
  return (
    <button type="button" className="queue-add" disabled={disabled} onClick={onClick}>
      <ListPlus size={16} aria-hidden="true" />加入队列
    </button>
  )
}

export default function VideoQueue({ roomState }) {
  const { session, canControl, busy, selectItem, deleteItem } = roomState
  const [removing, setRemoving] = useState(null)
  return (
    <section className="video-queue" aria-label="视频队列">
      <h2 className="mb-2 flex items-center justify-between font-semibold">
        视频队列 <span className="text-xs font-normal text-slate-500">{session.playlist.length}</span>
      </h2>
      {!session.playlist.length && <p className="text-sm text-slate-500">队列为空</p>}
      <ol>
        {session.playlist.map((item, index) => {
          const current = item.id === session.current_item_id
          const unavailable = item.availability && item.availability !== 'available'
          const info = (
            <>
              <span className="queue-position">{current ? <Play size={13} fill="currentColor" aria-label="当前视频" /> : index + 1}</span>
              <span className="truncate" title={item.title}>{item.title}</span>
              <span className="queue-origin">{videoSourceLabel(item)}</span>
            </>
          )
          return (
            <li key={item.id} aria-current={current ? 'true' : undefined}>
              {canControl && !current && !unavailable ? (
                <button type="button" className="queue-item" aria-label={`播放 ${item.title}`} disabled={busy}
                  onClick={() => { setRemoving(null); selectItem(item.id, item.source_type !== 'legacy_local') }}>
                  {info}
                </button>
              ) : <div className="queue-item">{info}</div>}
              {canControl && (
                <button className="queue-remove" type="button" disabled={busy} aria-label={`移除 ${item.title}`}
                  onClick={() => setRemoving(item.id)}>
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              )}
              {unavailable && <span className="col-span-full text-xs text-red-700">暂不可用</span>}
              {canControl && removing === item.id && (
                <div className="queue-confirm">
                  <span>{current ? '移除后全房将暂停。' : '从全房队列移除？'}{item.source_type === 'upload' && '服务器上的视频也会删除。'}</span>
                  <button type="button" disabled={busy} onClick={() => setRemoving(null)}>取消</button>
                  <button type="button" disabled={busy} onClick={async () => {
                    if (await deleteItem(item.id)) setRemoving(null)
                  }}>确认移除</button>
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
