import { useState } from 'react'
import apiClient from '../../utils/request'
import { Button, Input } from '../../components/ui'

const resultKey = item => item.provider_track_id || item.id

export default function CatalogPicker({ busy, choose }) {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [nextOffset, setNextOffset] = useState(null)
  const [message, setMessage] = useState('')

  async function search(term, offset = 0) {
    if (!term || loading) return
    setLoading(true)
    if (!offset) {
      setSubmittedQuery(term)
      setItems([])
      setNextOffset(null)
    }
    setMessage('')
    try {
      const { data } = await apiClient.get('/api/music/search', {
        params: { provider: 'netease', q: term, limit: 30, offset },
      })
      const results = data.versions || data.items || []
      setItems(previous => [...new Map([...(offset ? previous : []), ...results].map(item => [resultKey(item), item])).values()])
      setNextOffset(data.next_offset)
      if (!offset && !results.length) setMessage('没找到这首歌')
    } catch {
      setMessage('暂时连不上网易云，请检查曲库服务')
    } finally {
      setLoading(false)
    }
  }
  return <form onSubmit={event => { event.preventDefault(); search(query.trim()) }}>
    <Input label="网易云音乐" placeholder="歌名或歌手" maxLength={100} value={query} onChange={e => setQuery(e.target.value)}/>
    <Button type="submit" disabled={loading || busy || !query.trim()}>{loading ? '搜索中…' : '搜索'}</Button>
    {message && <small role="status">{message}</small>}
    {items.map(item => <div className="station-result" key={resultKey(item)}>
      {item.artwork_url && <img src={item.artwork_url} alt="" width="42" height="42"/>}
      <div><strong>{item.title}</strong><small>{item.artist} · {item.album}</small></div>
      <Button type="button" variant="secondary" disabled={busy} onClick={() => choose(item)}>设为每日一曲</Button>
    </div>)}
    {nextOffset > 0 && nextOffset <= 1000 && (
      <Button type="button" variant="secondary" disabled={loading || busy}
        onClick={() => search(submittedQuery, nextOffset)}>更多结果</Button>
    )}
  </form>
}
