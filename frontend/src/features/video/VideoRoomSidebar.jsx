import { useEffect, useState } from 'react'
import { Film, Link2, Monitor, Search, Settings, Upload } from 'lucide-react'
import VideoQueue, { AddToQueue } from './VideoQueue.jsx'
import VideoKazumiSource from './VideoKazumiSource.jsx'


function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0)
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}


function RoomSourcePicker({ status, busy, choose }) {
  const current = status.locked ? status.canonical : ''
  const [value, setValue] = useState(current)
  const options = status.options || []
  if (!options.length && !status.locked) return null
  const choice = options.find(row => row.url === value)
  const restart = choice?.restart && !status.probing
  const measuring = choice?.restart && status.probing
  return (
    <div className="mb-3 grid min-w-0 gap-2 text-xs">
      <label className="grid min-w-0 gap-1">
        房间片源
        <select aria-label="房间片源" className="w-full min-w-0 rounded-lg border border-slate-300 bg-transparent px-2 py-2 dark:border-slate-600"
          value={value} disabled={busy} onChange={event => setValue(event.target.value)}>
          <option value="">自动（每人独立测速）</option>
          {current && !options.some(row => row.url === current) && <option value={current}>{status.locked}</option>}
          {options.map(row => <option key={row.url} value={row.url}>
            {row.name}{row.duration ? ' · ' + Math.floor(row.duration / 60) + '分' + Math.floor(row.duration % 60) + '秒' : ''}
          </option>)}
        </select>
      </label>
      {value !== current && (
        <>
          <p className="leading-5 text-slate-500 dark:text-slate-400">
            {!value ? '每个人可按自己的网速自动换源。' : measuring ? '正在核对视频时长…'
              : restart ? '时长不一致或无法核实。切换后全房会暂停，进度归零。'
                : '全房将使用这条线路，保留播放进度，停止自动换源。'}
          </p>
          <button type="button" className="rounded-lg border px-2 py-2 disabled:opacity-40"
            disabled={busy || Boolean(measuring) || Boolean(value && !choice)}
            onClick={() => choose(choice)}>
            {!value ? '恢复自动选源' : restart ? '确认切换并从头开始' : '全房切换片源'}
          </button>
        </>
      )}
    </div>
  )
}

export default function VideoRoomSidebar({ roomState, panel }) {
  const {
    addUrl,
    addLocalVideo,
    busy,
    canControl,
    currentItem,
    chooseLocalVideo,
    deleteSubtitle,
    isHost,
    session,
    uploadSubtitle,
    uploadVideo,
    updateRoomSettings,
    uploadProgress,
  } = roomState
  const [url, setUrl] = useState('')
  const [subtitleLabel, setSubtitleLabel] = useState('中文')
  const [subtitleLanguage, setSubtitleLanguage] = useState('zh-CN')
  const [sourceMode, setSourceMode] = useState('url')
  const [roomName, setRoomName] = useState(roomState.room?.room_name || '')
  const [files, setFiles] = useState([])
  const [localFile, setLocalFile] = useState(null)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    setRoomName(roomState.room?.room_name || '')
  }, [roomState.room?.room_name])

  const addFiles = async () => {
    setAdding(true)
    try {
      if (sourceMode === 'local') {
        if (await addLocalVideo(localFile)) setLocalFile(null)
        return
      }
      for (const file of files) {
        if (!await uploadVideo(file)) break
        setFiles((pending) => pending.slice(1))
      }
    } finally {
      setAdding(false)
    }
  }

  return (
    <aside className="video-sidebar grid min-w-0 grid-cols-1 gap-4 xl:grid-rows-[auto_auto_1fr]">
      <section hidden={Boolean(panel && panel !== 'queue')} className="video-sidebar-library rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <div className="video-source-tools">
          {canControl && <h2 className="mb-3 flex items-center gap-2 font-semibold"><Film size={18} />添加视频</h2>}
          {canControl && (
            <div className="mb-4 grid grid-cols-1 gap-2">
              <div className="source-modes" role="group" aria-label="视频来源方式">
                {[["url", "网络地址", Link2], ["kazumi", "网络搜索", Search], ["upload", "上传视频", Upload], ["local", "本地同步", Monitor]].map(([value, label, Icon]) => (
                  <button key={value} disabled={adding || busy} aria-pressed={sourceMode === value} type="button" onClick={() => setSourceMode(value)}>
                    <Icon size={16} aria-hidden="true" />{label}
                  </button>
                ))}
              </div>
              {sourceMode === 'kazumi' && <VideoKazumiSource
                key={roomState.room.id}
                roomId={roomState.room.id}
                busy={busy}
                addUrl={addUrl}
              />}
              {sourceMode === 'url' && <label className="text-xs text-slate-600 dark:text-slate-300">
                <input
                  aria-label="视频网址"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="https://…"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-600"
                />
                <span className="mt-1 block text-[11px] leading-5 text-slate-500 dark:text-slate-400">
                  支持 MP4、WebM、MOV、Ogg 和 HLS 文件直链，不支持普通视频网页。
                </span>
              </label>}
              {sourceMode === 'url' && <AddToQueue disabled={busy || !url.trim()} onClick={async () => {
                if (await addUrl(url.trim())) setUrl('')
              }} />}
              {['upload', 'local'].includes(sourceMode) && (
                <>
                  <label className="queue-file">
                    <Upload size={16} aria-hidden="true" />
                    <span className="min-w-0 truncate">{sourceMode === 'upload'
                      ? files[0]?.name || '选择视频（可多选）' : localFile?.name || '选择本地视频'}</span>
                    {sourceMode === 'upload' && files.length > 1 && <span className="shrink-0">共 {files.length} 个</span>}
                    <input key={sourceMode} className="sr-only" type="file" multiple={sourceMode === 'upload'}
                      aria-label={sourceMode === 'upload' ? '上传视频' : '登记本地视频'}
                      accept={sourceMode === 'upload' ? 'video/mp4,video/webm,video/quicktime,video/ogg,.m4v' : 'video/*,.mkv,.m4v,.mov,.ogv'}
                      disabled={busy || adding}
                      onChange={(event) => {
                        const picked = Array.from(event.target.files || [])
                        if (picked.length && sourceMode === 'upload') setFiles(picked)
                        else if (picked.length) setLocalFile(picked[0])
                        event.target.value = ''
                      }} />
                  </label>
                  <p className="text-xs leading-5 text-slate-500">{sourceMode === 'upload'
                    ? '上传到服务器，房间成员可直接播放。' : '每个人选择同一份视频。只上传文件指纹，视频留在本机。'}</p>
                  <AddToQueue disabled={busy || adding || (sourceMode === 'upload' ? !files.length : !localFile)} onClick={addFiles} />
                </>
              )}
              {uploadProgress?.active && (
                <div className="grid gap-1" aria-live="polite">
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                    <span>正在上传视频</span>
                    <span>{uploadProgress.percent}%</span>
                  </div>
                  <progress
                    aria-label="视频上传进度"
                    aria-valuemax="100"
                    aria-valuemin="0"
                    aria-valuenow={uploadProgress.percent}
                    className="h-2 w-full accent-sky-600"
                    max="100"
                    value={uploadProgress.percent}
                  />
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {formatBytes(uploadProgress.loaded)} / {formatBytes(uploadProgress.total)}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
        <VideoQueue roomState={roomState} />
        <div className="video-source-tools">
          {isHost && roomState.sourceStatus && (
            <RoomSourcePicker key={roomState.sourceStatus.key} status={roomState.sourceStatus}
              busy={busy} choose={roomState.chooseRoomSource} />
          )}
          {currentItem?.source_type === 'legacy_local' && !currentItem.playback_url && (
            <label className="mb-4 flex cursor-pointer items-center justify-center gap-2 border border-amber-400 bg-amber-50 px-3 py-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
              选择房间要求的本地视频
              <input className="sr-only" type="file" accept="video/*,.mkv,.m4v,.mov,.ogv" disabled={busy} onChange={(event) => event.target.files?.[0] && chooseLocalVideo(currentItem, event.target.files[0])} />
            </label>
          )}
          {canControl && currentItem && (
            <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-700">
              <p className="mb-2 text-xs font-medium">添加字幕</p>
              <div className="grid grid-cols-2 gap-2">
                <input aria-label="字幕名称" value={subtitleLabel} onChange={(event) => setSubtitleLabel(event.target.value)} className="rounded-lg border border-slate-300 bg-transparent px-2 py-1 text-xs dark:border-slate-600" />
                <input aria-label="字幕语言" value={subtitleLanguage} onChange={(event) => setSubtitleLanguage(event.target.value)} className="rounded-lg border border-slate-300 bg-transparent px-2 py-1 text-xs dark:border-slate-600" />
              </div>
              <label className="mt-2 flex cursor-pointer items-center justify-center rounded-lg border border-slate-300 px-2 py-2 text-xs dark:border-slate-600">
                选择 SRT / VTT
                <input
                  className="sr-only"
                  type="file"
                  accept=".srt,.vtt,text/vtt,application/x-subrip"
                  onChange={(event) => event.target.files?.[0] && uploadSubtitle(
                    currentItem.id,
                    event.target.files[0],
                    subtitleLabel,
                    subtitleLanguage,
                  )}
                />
              </label>
              {session.selected_subtitle_id && (
                <button type="button" onClick={() => deleteSubtitle(session.selected_subtitle_id)} className="mt-2 w-full rounded-lg px-2 py-1 text-xs text-rose-600">
                  删除当前字幕
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {isHost && (
        <section hidden={Boolean(panel && panel !== 'settings')} className="border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <h2 className="mb-3 flex items-center gap-2 font-semibold"><Settings size={18} />房间设置</h2>
          <label className="mb-3 grid gap-2 text-sm">
            房间名称
            <span className="flex gap-2">
              <input className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-600" maxLength={100} value={roomName} onChange={(event) => setRoomName(event.target.value)} />
              <button type="button" className="border border-slate-300 px-3 py-2 text-xs dark:border-slate-600" disabled={busy || !roomName.trim() || roomName.trim() === roomState.room?.room_name} onClick={() => updateRoomSettings({ room_name: roomName.trim() })}>保存</button>
            </span>
          </label>
          <label className="grid gap-2 text-sm">
            控制权限
            <select className="rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-600" value={roomState.room?.control_mode || 'host_only'} onChange={(event) => updateRoomSettings({ control_mode: event.target.value })}>
              <option value="host_only">仅房主控制</option>
              <option value="all_members">所有成员控制</option>
            </select>
          </label>
        </section>
      )}

    </aside>
  )
}
