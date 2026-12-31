import CatalogPicker from './CatalogPicker'
import { useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import apiClient from '../../utils/request'
import { useRadio } from './useRadio'
import { Button, Input } from '../../components/ui'

export default function RadioAdmin() {
  const { track, offline, refresh } = useRadio()
  const lyrics = useRef(null)
  const cover = useRef(null)
  const [file, setFile] = useState(null)
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const picker = useRef(null)

  async function save(action, target) {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'catalog') {
        await apiClient.post('/api/admin/radio/netease/' + target.id, null, {
          params: { version: target.provider_track_id },
        })
        refresh()
        return
      }
      let next
      if (action === 'replace') {
        const data = new FormData()
        data.append('file', file)
        if (lyrics.current.files[0]) data.append('lyrics', lyrics.current.files[0])
        if (cover.current.files[0]) data.append('cover', cover.current.files[0])
        const response = await apiClient.post('/api/admin/radio/audio', data, { timeout: 180000 })
        const tags = response.data
        next = { audio_url: tags.audio_url, title: title.trim() || tags.title || file.name.replace(/\.[^.]+$/, '').slice(0,160),
          artist: artist.trim() || tags.artist || '', album: tags.album || '', duration: tags.duration || 0 }
      } else {
        next = { audio_url: '' }
      }
      await apiClient.put('/api/admin/radio', next)
      if (action === 'replace') {
        picker.current.value = ''
        lyrics.current.value = ''
        cover.current.value = ''
        setFile(null)
        setTitle('')
        setArtist('')
      }
      refresh()
    } catch (error) {
      const detail = error.response?.data?.detail
      setMessage(typeof detail === 'string' ? detail : '电台更新失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="radio-admin">
      <header className="admin-page-heading"><h2>每日一曲</h2></header>
      {offline && <p role="alert">暂时连不上电台</p>}
      {track?.audio_url ? (
        <div className="radio-current">
          <h3>{track.title}</h3>
          <p>{[track.artist, track.album].filter(Boolean).join(' · ')}</p>
          <Button variant="secondary" disabled={busy} onClick={() => {
            if (window.confirm('撤回这首歌？')) save('clear')
          }}>撤回</Button>
        </div>
      ) : track && <p>今天还没有选曲</p>}
      {message && <p role="alert">{message}</p>}
      <CatalogPicker busy={busy} choose={item => save('catalog', item)} />
      <details className="daily-song-upload"><summary>上传音频</summary>
      <form onSubmit={e => { e.preventDefault(); if (file) save('replace') }}>
        <label>{track?.audio_url ? '更换歌曲' : '选择歌曲'}
          <input ref={picker} type="file" required accept="audio/*" disabled={busy} onChange={e => {
            const selected = e.target.files[0]
            setFile(selected)
            setTitle('')
            setArtist('')
          }}/>
        </label>
        <label>专辑封面<input ref={cover} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy}/></label>
        <label>歌词文件（可选）<input ref={lyrics} type="file" accept=".lrc" disabled={busy}/></label>
        <Input label="歌名" placeholder="默认读取歌曲信息" value={title} maxLength={160} onChange={e => setTitle(e.target.value)} />
        <Input label="音乐人" value={artist} maxLength={160} onChange={e => setArtist(e.target.value)} />
        <Button type="submit" disabled={!file || busy}><Upload size={16}/>{busy ? '更新中…' : '上架'}</Button>
      </form>
      </details>
    </section>
  )
}
