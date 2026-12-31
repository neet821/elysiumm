import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useRadio } from './useRadio'
import RecordPlayer from './RecordPlayer'
import './radio.css'

function Station({ track, offline }) {
  const audioRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [length, setLength] = useState(0)
  const [failed, setFailed] = useState(false)
  const { pathname } = useLocation()
  const url = track.audio_url

  useEffect(() => {
    if (/^\/rooms\/(watch|music)\//.test(pathname) || pathname === '/live') audioRef.current?.pause()
  }, [pathname])

  async function toggle() {
    const audio = audioRef.current
    if (!audio.paused) {
      audio.pause()
      return
    }
    if (failed) audio.load()
    setFailed(false)
    try {
      await audio.play()
    } catch (error) {
      if (error.name !== 'AbortError') setFailed(true)
    }
  }

  function seek(time) {
    const audio = audioRef.current
    if (!Number.isFinite(audio.duration) || !Number.isFinite(time)) return
    audio.currentTime = Math.max(0, Math.min(time, audio.duration))
    setPosition(audio.currentTime)
  }

  const controls = (
    <RecordPlayer track={track} position={position} duration={length || track.duration || 0}
      playing={playing} disabled={!url} seekDisabled={!length} seek={seek} toggle={toggle}
      status={failed ? '加载失败，点击播放重试' : offline ? '暂时无法更新选曲' : !url ? '每日一曲' : ''} />
  )
  return (
    <section className="rail-radio" aria-label="每日电台">
      {url && <audio ref={audioRef} src={url} preload="metadata"
        onDurationChange={({ currentTarget }) => setLength(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0)}
        onTimeUpdate={({ currentTarget }) => setPosition(currentTarget.currentTime)}
        onPlaying={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => { setPlaying(false); setFailed(true) }} />}
      {controls}
    </section>
  )
}

const emptyTrack = { title: '暂无歌曲' }

export default function Radio({ admin }) {
  const { track, offline } = useRadio()
  if (!track) return null
  if (!track.audio_url && admin) return <Link className="radio-empty" to="/admin/radio">设置每日一曲</Link>
  return <Station key={track.audio_url || 'empty'} track={track.audio_url ? track : emptyTrack} offline={offline} />
}
