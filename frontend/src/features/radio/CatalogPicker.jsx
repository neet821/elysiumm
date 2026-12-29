import { useState } from 'react'
import apiClient from '../../utils/request'
import { Button, Input } from '../../components/ui'

export default function CatalogPicker({ busy, choose }) {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')

  async function search(event) {
    event.preventDefault()
    if (!query.trim() || loading) return
    setLoading(true)
    setItems([])
    setMessage('')
    try {
      const { data } = await apiClient.get('/api/music/search', {
        params: { provider: 'netease', q: query.trim(), limit: 8 },
      })
      setItems(data.items)
      if (!data.items.length) setMessage('没找到这首歌')
    } catch {
      setMessage('暂时连不上网易云，请检查曲库服务')
    } finally {
      setLoading(false)
    }
  }
  return <form onSubmit={search}>
    <Input label="网易云音乐" placeholder="歌名或歌手" maxLength={100} value={query} onChange={e => setQuery(e.target.value)}/>
    <Button type="submit" disabled={loading || busy || !query.trim()}>{loading ? '搜索中…' : '搜索'}</Button>
    {message && <small role="status">{message}</small>}
    {items.map(item => <div className="station-result" key={item.id}>
      {item.artwork_url && <img src={item.artwork_url} alt="" width="42" height="42"/>}
      <div><strong>{item.title}</strong><small>{item.artist} · {item.album}</small></div>
      <Button type="button" variant="secondary" disabled={busy} onClick={() => choose(item.id)}>切换播放</Button>
    </div>)}
  </form>
}
