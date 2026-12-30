import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Radio as Antenna } from 'lucide-react'
import { useRadio, positionAt } from './useRadio'
import RecordPlayer from './RecordPlayer'
import './radio.css'

function align(audio, track) {
  if (!audio.duration) return
  const time = positionAt(track, audio.duration)
  if (Math.abs(time - audio.currentTime) > .25) audio.currentTime = time
}

export default function Radio({ admin }) {
  const audioRef = useRef(null)
  const [listening, setListening] = useState(false)
  const { track, offline } = useRadio(listening)
  const [failed, setFailed] = useState(false)
  const [position, setPosition] = useState(0)
  const [length, setLength] = useState(0)
  const [localRevision, setLocalRevision] = useState(null)
  const local = localRevision != null && localRevision === track?.updated_at_ms
  const duration = length || track?.duration || 0
  const { pathname } = useLocation()
  const url = track?.audio_url
  const live = track?.playing && url
  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 1101px)')
    function handleWidth() { if (!media.matches) setListening(false) }
    media?.addEventListener?.('change', handleWidth)
    return () => media?.removeEventListener?.('change', handleWidth)
  }, [])
  useEffect(() => {
    if (/^\/rooms\/(watch|music)\//.test(pathname) || pathname === '/live') setListening(false)
  }, [pathname])
  useEffect(() => {
    setFailed(false)
    if (!url) setListening(false)
    setPosition(0)
    setLength(0)
    setLocalRevision(null)
  }, [url])
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    if (!listening || !live) {
      if (!audio.paused) audio.pause()
      return
    }
    let active = true
    if (!local) align(audio, track)
    if (audio.paused) audio.play().catch(error => {
      if (active && error.name !== 'AbortError') {
        setFailed(true)
        setListening(false)
      }
    })
    return () => { active = false }
  }, [track, listening, live, local])
  function seek(time) {
    const audio = audioRef.current
    setLocalRevision(track.updated_at_ms)
    setPosition(time)
    audio.currentTime = time
    setListening(true)
  }

  if (!track) return null
  if (!url) return admin ? <Link className="radio-empty" to="/admin/radio"><Antenna size={16}/>设置每日一曲</Link> : (
    <section className="rail-radio" aria-label="侧栏电台">
      <RecordPlayer track={{ title: '暂无歌曲' }} status="每日一曲" position={0} duration={0} disabled />
    </section>
  )
  return (
    <section className="rail-radio" aria-label="侧栏电台">
      <audio ref={audioRef} src={url} loop preload={track.duration ? "none" : "metadata"}
        onLoadedMetadata={e => {
          setLength(e.currentTarget.duration)
          if (local) e.currentTarget.currentTime = position
          else align(e.currentTarget, track)
        }}
        onTimeUpdate={({currentTarget: a}) => setPosition(a.currentTime)}
        onError={() => { setListening(false); setFailed(true) }} />
      <RecordPlayer key={url} track={track} position={position} duration={duration}
        playing={listening && live} disabled={!live} seek={seek}
        status={failed ? '加载失败，点击重试' : offline ? '连接中断' : !live ? '已暂停' : ''}
        toggle={() => {
          if (failed) audioRef.current.load()
          setFailed(false)
          setListening(!listening)
        }} />
    </section>
  )
}
