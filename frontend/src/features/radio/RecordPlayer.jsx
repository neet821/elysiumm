import { useEffect, useState } from 'react'
import { Disc3, Pause, Play } from 'lucide-react'

export function parseLrc(text) {
  const lines = []
  for (const row of text.split(/\r?\n/)) {
    const tags = [...row.matchAll(/\[(\d+):(\d{2}(?:\.\d+)?)\]/g)]
    const words = row.slice(row.lastIndexOf(']') + 1).trim()
    for (const match of tags) lines.push({ time: Number(match[1])*60 + Number(match[2]), text: words })
  }
  return lines.sort((a,b) => a.time-b.time)
}

const clock = t => Math.floor(t/60) + ':' + String(Math.floor(t%60)).padStart(2,'0')

export default function RecordPlayer({ track, position, duration, playing, disabled, toggle, seek, status }) {
  const [draft, setDraft] = useState(null)
  const [lines, setLines] = useState([])
  useEffect(() => {
    setLines([])
    if (!track.lyrics_url) return
    const abort = new AbortController()
    fetch(track.lyrics_url, { signal: abort.signal }).then(r => r.ok ? r.text() : '')
      .then(text => { if (!abort.signal.aborted) setLines(parseLrc(text)) }).catch(() => {})
    return () => abort.abort()
  }, [track.lyrics_url])
  const time = draft ?? position
  const progress = duration ? Math.min(1, time/duration) : 0
  const line = lines.findLast(item => item.time <= time)?.text
  const enabled = duration > 0 && !disabled
  const subtitle = status || (playing && line) || track.artist || track.album
  return <>
    <div className="station-cover">
      {track.cover_url ? <img src={track.cover_url} alt={track.album || track.title}/> : <Disc3 size={30}/>}
    </div>
    <div className="station-info">
      <div className="station-info__text">
        <strong title={track.title}>{track.title}</strong>
        <small title={subtitle}>{subtitle}</small>
      </div>
      <button type="button" disabled={disabled} aria-label={playing ? '暂停收听':'收听电台'} aria-pressed={playing} onClick={toggle}>
        {playing ? <Pause size={13} fill="currentColor"/> : <Play size={13} fill="currentColor"/>}
      </button>
    </div>
    <div className="station-wave" title={clock(time)+' / '+clock(duration)}>
      {Array.from({length:48}, (_,i) => {
        const height = 27 + Math.abs(Math.sin(i*.29)*24) + Math.abs(Math.cos(i*1.43)*20) + 23*Math.abs(Math.sin(i*.11))
        return <i key={i} aria-hidden="true" style={{"--level":height+"%"}} className={i < progress*48 ? 'played':''}/>
      })}
      <input type="range" min="0" max={duration || 1} step=".1" disabled={!enabled}
        aria-label="收听进度" aria-valuetext={clock(time)} value={time}
        onChange={e => setDraft(e.currentTarget.valueAsNumber)}
        onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerUp={e => { seek(e.currentTarget.valueAsNumber); setDraft(null) }}
        onPointerCancel={() => setDraft(null)}
        onKeyUp={e => { if (draft !== null) { seek(e.currentTarget.valueAsNumber); setDraft(null) } }}
        onBlur={() => setDraft(null)}/>
    </div>
    <div className="radio-times station-times" aria-label="播放进度" role="group">
      <span>{clock(time)}</span>
      <span>{clock(duration)}</span>
    </div>
  </>
}
