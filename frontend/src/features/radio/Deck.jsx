import { Disc3 } from 'lucide-react'
import { useState } from 'react'

function clock(t) {
  return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0')
}

export function Sleeve({ track, playing, progress }) {
  return (
    <div className={'radio-sleeve' + (playing ? ' spinning' : '')} title={track.album}>
      <div className="radio-vinyl" aria-hidden="true"><Disc3 size={22} /></div>
      {track.cover_url ? <img src={track.cover_url} alt={track.album || track.title} /> : <Disc3 size={45} />}
      <div className="radio-edge" style={{ transform: 'scaleX(' + progress + ')' }} />
    </div>
  )
}

export function Timeline({ duration, position, onSeek, disabled, label }) {
  const [draft, setDraft] = useState(null)
  const value = draft ?? position
  const total = duration || 0
  return (
    <div className="radio-timeline">
      <div className="rail-radio__meter">
        {Array.from({ length: 57 }, (_, i) => <i aria-hidden="true" key={i}
          style={{ height: (4 + Math.abs(Math.sin(i*.63)*Math.cos(i*.17))*20)+'px' }}
          className={total && i < value / total * 57 ? 'elapsed' : ''}/>)}
        <input aria-label={label} type="range" min="0" max={total || 1} step=".1"
          aria-valuetext={clock(value)} value={value} disabled={disabled || !total}
          onInput={e => setDraft(e.target.valueAsNumber)}
          onPointerUp={e => { setDraft(null); onSeek(e.currentTarget.valueAsNumber) }}
          onPointerCancel={() => setDraft(null)}
          onKeyUp={e => {
            if (draft !== null) { setDraft(null); onSeek(e.currentTarget.valueAsNumber) }
          }}
          onBlur={() => setDraft(null)}
          onChange={e => setDraft(e.target.valueAsNumber)} />
      </div>
      <div className="radio-times"><span>{clock(value)}</span><span>{clock(total)}</span></div>
    </div>
  )
}
