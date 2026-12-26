import { useState } from 'react'
import { API_ENDPOINTS } from '../../config.js'
import apiClient from '../../utils/request.js'
import { formatVideoRoomError } from './videoRoomShared.js'

const providerName = id => ({ modu: '魔都', sina: '新浪' }[id.split(':')[0]] || 'giriGiriLove')

const fieldClass = 'min-w-0 w-full rounded-lg border border-slate-300 bg-transparent px-2 py-2 text-sm dark:border-slate-600'
const buttonClass = 'rounded-lg bg-sky-600 px-3 py-2 text-sm text-white disabled:opacity-40'

export default function VideoKazumiSource({ roomId, busy, addUrl }) {
  const [keyword, setKeyword] = useState('')
  const [results, setResults] = useState(null)
  const [show, setShow] = useState(null)
  const [roads, setRoads] = useState(null)
  const [roadIndex, setRoadIndex] = useState(0)
  const [episodeIndex, setEpisodeIndex] = useState(0)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const disabled = pending || busy
  const road = roads?.[roadIndex]
  const episode = road?.episodes[episodeIndex]

  async function load(endpoint, params, accept, fallback) {
    setError('')
    setPending(true)
    try {
      const { data } = await apiClient.get(endpoint, { params })
      accept(data)
    } catch (failure) {
      setError(formatVideoRoomError(failure, fallback))
    } finally {
      setPending(false)
    }
  }

  function search(event) {
    event.preventDefault()
    if (disabled || !keyword.trim()) return
    setShow(null)
    setRoads(null)
    setResults(null)
    void load(API_ENDPOINTS.VIDEO_KAZUMI_SEARCH(roomId), { q: keyword.trim() }, setResults, '搜番失败')
  }

  function selectShow(value) {
    setShow(value)
    setRoads(null)
    setRoadIndex(0)
    setEpisodeIndex(0)
    if (value) {
      void load(API_ENDPOINTS.VIDEO_KAZUMI_EPISODES(roomId), { source_id: value.id }, setRoads, '选集加载失败')
    }
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 text-sm">
      <span className="text-xs text-slate-500 dark:text-slate-400">giriGiriLove · 魔都 · 新浪</span>
      <form onSubmit={search} className="flex gap-2">
        <input disabled={pending} className={fieldClass} aria-label="番剧名称" placeholder="输入番剧名" value={keyword} maxLength={100}
          onChange={(event) => setKeyword(event.target.value)} />
        <button className={`${buttonClass} shrink-0`} disabled={disabled || !keyword.trim()}>搜索</button>
      </form>
      {pending && <span role="status">加载中…</span>}
      {error && <span role="alert">{error}</span>}
      {results?.length === 0 && <span role="status">没找到番剧</span>}
      {results?.length > 0 && (
        <select className={fieldClass} aria-label="搜索结果" disabled={disabled} value={show?.id ?? ''}
          onChange={(event) => selectShow(results.find((item) => item.id === event.target.value) || null)}>
          <option value="">选择番剧</option>
          {results.map((item) => <option key={item.id} value={item.id}>{item.title} · {providerName(item.id)}{item.year ? ' ' + item.year : ''}</option>)}
        </select>
      )}
      {roads?.length === 0 && <span role="status">这部番剧暂无可播剧集</span>}
      {road && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <select className={fieldClass} aria-label="播放线路" disabled={disabled} value={roadIndex}
              onChange={(event) => {
                setRoadIndex(Number(event.target.value))
                setEpisodeIndex(0)
              }}>
              {roads.map((item, index) => <option key={index} value={index}>{item.name || `线路 ${index + 1}`}</option>)}
            </select>
            <select className={fieldClass} aria-label="剧集" disabled={disabled} value={episodeIndex}
              onChange={(event) => setEpisodeIndex(Number(event.target.value))}>
              {road.episodes.map((item, index) => <option key={index} value={index}>{item.title}</option>)}
            </select>
          </div>
          <button type="button" className={buttonClass} disabled={disabled || !episode}
            onClick={() => addUrl(episode.url, `${show.title} · ${episode.title}`.slice(0, 255), show.id.includes(':') ? show.id : undefined)}>替换当前视频</button>
        </>
      )}
    </div>
  )
}
