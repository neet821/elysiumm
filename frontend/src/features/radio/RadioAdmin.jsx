import CatalogPicker from './CatalogPicker'
import { useEffect, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, Upload } from 'lucide-react'
import apiClient from '../../utils/request'
import { positionAt, useRadio } from './useRadio'
import { Sleeve, Timeline } from './Deck'
import { Button, Input } from '../../components/ui'

export default function RadioAdmin() {
  const { track, offline } = useRadio()
  const [now, setNow] = useState(Date.now)
  const [length, setLength] = useState(0)
  const duration = track?.duration || length
  const current = positionAt(track, duration, now)
  useEffect(() => {
    if (!track?.playing) return
    const id = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(id)
  }, [track?.playing])
  const lyrics = useRef(null)
  const cover = useRef(null)
  const [file, setFile] = useState(null)
  const [title, setTitle] = useState('')
  const [artist, setArtist] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [monitor, setMonitor] = useState(false)
  const preview = useRef(null)
  useEffect(() => {
    const audio = preview.current
    if (!audio) return
    if (!monitor || !track?.playing) { audio.pause(); return }
    const target = positionAt(track, duration)
    if (audio.paused || Math.abs(audio.currentTime - target) > 0.5) audio.currentTime = target
    audio.play().catch(error => {
      if (error.name !== 'AbortError') { setMonitor(false); setMessage('无法监听这首歌') }
    })
  }, [monitor, track, duration])
  const picker = useRef(null)

  async function save(action, target) {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'catalog') {
        await apiClient.post('/api/admin/radio/netease/' + target.id, null, {
          params: { version: target.provider_track_id },
        })
        window.dispatchEvent(new Event('radio-change'))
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
          artist: artist.trim() || tags.artist || '', album: tags.album || '', duration: tags.duration || 0, playing: true, position: 0 }
      } else if (action === 'clear') {
        next = { title: '', artist: '', audio_url: '', playing: false, position: 0 }
      } else {
        next = {
          title: track.title, artist: track.artist, audio_url: track.audio_url, album: track.album, duration,
          playing: action === 'seek' ? track.playing : action !== 'toggle' || !track.playing,
          position: action === 'seek' ? target : action === 'restart' ? 0 : positionAt(track, duration),
        }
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
      if (action === 'clear') setMonitor(false)
      window.dispatchEvent(new Event('radio-change'))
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
          <div className="radio-console">
            <Sleeve track={track} playing={track.playing} progress={duration ? current/duration : 0} />
            <div>
              <small>{track.playing ? '正在播放' : '已暂停'}</small>
              <h3>{track.title}</h3>
              <p>{[track.artist, track.album].filter(Boolean).join(' · ')}</p>
              <Timeline duration={duration} position={current} disabled={busy} label="歌曲进度" onSeek={time => save('seek', time)} />
            </div>
          </div>
          <audio loop ref={preview} src={track.audio_url} preload="metadata" onLoadedMetadata={e => setLength(e.currentTarget.duration)} />
          <div>
            <Button disabled={busy} onClick={() => save('toggle')}>
              {track.playing ? <Pause size={15}/> : <Play size={15}/>}{track.playing ? '暂停播放' : '继续播放'}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => save('restart')}><RotateCcw size={15}/>从头播放</Button>
            <Button variant="secondary" aria-pressed={monitor} onClick={() => setMonitor(!monitor)}>{monitor ? '停止监听' : '监听'}</Button>
            <Button variant="ghost"  disabled={busy} onClick={() => { if (window.confirm('从侧栏撤下这首歌？')) save('clear') }}>撤下</Button>
          </div>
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
        <label>同步歌词（可选）<input ref={lyrics} type="file" accept=".lrc" disabled={busy}/></label>
        <Input label="歌名" placeholder="默认读取歌曲信息" value={title} maxLength={160} onChange={e => setTitle(e.target.value)} />
        <Input label="音乐人" value={artist} maxLength={160} onChange={e => setArtist(e.target.value)} />
        <Button type="submit" disabled={!file || busy}><Upload size={16}/>{busy ? '更新中…' : '设为每日一曲'}</Button>
      </form>
      </details>
    </section>
  )
}
