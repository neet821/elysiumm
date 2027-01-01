import { createPortal } from 'react-dom'
import { useEffect, useId, useRef, useState } from 'react'
import { Captions, Disc3, Ellipsis, ListMusic, LogOut, Maximize, Minimize, Search, Users, Volume2, VolumeX, X } from 'lucide-react'
import { LyricPlayer } from '@applemusic-like-lyrics/core'
import lyricCss from '@applemusic-like-lyrics/core/style.css?inline'
import { normalizeLyrics } from './playerTrack.js'
import { API_ENDPOINTS } from '../../config'
import apiClient from '../../utils/request'

function clock(value) {
  const seconds = Math.floor(Math.max(0, value || 0))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

function lyricLines(data, duration) {
  const translations = new Map(normalizeLyrics(data.translation).map(line => [Math.round(line.time * 1000), line.text]))
  const lines = normalizeLyrics(data.lines)
  return lines.map(({ time, text }, index) => {
    const startTime = Math.round(time * 1000)
    const endTime = Math.max(startTime + 1, Math.round((lines[index + 1]?.time ?? (duration || time + 5)) * 1000))
    return {
      startTime, endTime, words: [{ startTime, endTime, word: text }],
      translatedLyric: translations.get(startTime) || '', romanLyric: '', isBG: false, isDuet: false,
    }
  })
}

function Lyrics({ track, frame }) {
  const host = useRef(null)
  const [status, setStatus] = useState('')
  const { canonical_track_id: id, provider, provider_track_id: version, duration_seconds: duration, lyrics, translation } = track

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let player
    let observer
    let animation
    let last
    let paused
    function render(now) {
      const audio = frame.audio
      if (paused !== audio?.paused) {
        paused = audio?.paused
        if (paused) player.pause()
        else player.resume()
      }
      player.setCurrentTime(Math.round((audio?.currentTime || 0) * 1000), last == null)
      player.update(last == null ? 0 : now - last)
      last = now
      animation = requestAnimationFrame(render)
    }
    async function load() {
      setStatus('')
      let data = { lines: lyrics, translation }
      if (!normalizeLyrics(lyrics).length && id && provider !== 'upload') {
        const response = await apiClient.get(API_ENDPOINTS.MUSIC_LYRICS(id), {
          params: { provider, provider_track_id: version }, signal,
        })
        data = response.data
      }
      if (signal.aborted) return
      const lines = lyricLines(data, duration)
      if (!lines.length) return setStatus('暂无歌词')
      // AMLL virtualizes its rows. A zero-sized viewport discards their measurements.
      // Keep the fetched lines, but only mount a renderer while the panel has a size.
      const element = host.current
      observer = new ResizeObserver(([{ contentRect }]) => {
        if (signal.aborted) return
        if (!contentRect.width || !contentRect.height) {
          disposePlayer()
          return
        }
        if (player) return
        player = new LyricPlayer()
        element.appendChild(player.getElement())
        if (frame.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          player.setEnableScale(false)
          player.setEnableSpring(false)
          player.setEnableBlur(false)
        }
        player.setAlignPosition(.39)
        player.setLyricLines(lines, Math.round((frame.audio?.currentTime || 0) * 1000))
        animation = requestAnimationFrame(render)
      })
      observer.observe(element)
    }
    function disposePlayer() {
      cancelAnimationFrame(animation)
      player?.getElement().remove()
      player?.dispose()
      player = undefined
      last = undefined
      paused = undefined
    }
    load().catch(() => {
      if (!signal.aborted) setStatus('歌词暂时无法加载')
    })
    return () => {
      controller.abort()
      observer?.disconnect()
      disposePlayer()
    }
  }, [frame, id, version, duration, provider, lyrics, translation])

  return <div ref={host} className="amll-lines" aria-label="歌词">{status && <p>{status}</p>}</div>
}

function AudioMeter({ frame, duration }) {
  const canvas = useRef(null)
  const [time, setTime] = useState(0)
  useEffect(() => {
    const context = canvas.current.getContext('2d')
    let bins
    let animation
    let last = 0
    function paint(now) {
      animation = requestAnimationFrame(paint)
      if (now - last < 40) return
      last = now
      const audio = frame.audio
      setTime(Math.floor(audio?.currentTime || 0))
      const analyser = frame.analyser
      let active = Boolean(analyser && audio && !audio.paused && !audio.muted && audio.volume > 0)
      if (active) {
        if (bins?.length !== analyser.frequencyBinCount) bins = new Uint8Array(analyser.frequencyBinCount)
        analyser.getByteFrequencyData(bins)
        active = bins.some(level => level > 4)
      }
      context.clearRect(0, 0, 640, 50)
      if (!active) return
      context.fillStyle = '#ffffffd9'
      for (let i = 0; i < 64; i++) {
        const level = bins[Math.floor((i / 64) ** 2 * bins.length * .65)] / 255
        if (level < .016) continue
        const height = 3 + 46 * level ** 2
        context.fillRect(i * 10, 50 - height, 4, height)
      }
    }
    animation = requestAnimationFrame(paint)
    return () => cancelAnimationFrame(animation)
  }, [frame])
  return <>
    <progress aria-label="房间播放进度" max={duration || 1} value={time} />
    <div className="amll-times"><span>{clock(time)}</span><span>−{clock(duration - time)}</span></div>
    <canvas ref={canvas} width="640" height="50" aria-hidden="true" />
  </>
}

function Setting({ label, min, max, step, value, display, change, reset, automatic }) {
  const inputId = useId()
  return <div className="amll-setting">
    <div className="amll-setting__heading">
      <label htmlFor={inputId}>{label}</label>
      <span aria-hidden="true">{display}</span>
      {reset && <button type="button" aria-label={label + '自动'} aria-pressed={automatic} onClick={reset}>自动</button>}
    </div>
    <input id={inputId} type="range" min={min} max={max} step={step} value={value}
      style={{ '--fill': ((value - min) / (max - min)) * 100 + '%' }}
      onChange={event => change(event.currentTarget.valueAsNumber)} />
  </div>
}

export default function AmllRoom({ membersOpen, onOpenMembers, onToggleFullscreen, fullscreen, onLeave, frame, track, roomState }) {
  const [showLyrics, setShowLyrics] = useState(false)
  const volumeSlider = frame.document.getElementById('volume-slider')
  const [volume, setVolume] = useState(() => Number(volumeSlider?.value ?? 1))
  const previous = useRef(volume || .8)
  const [settings, setSettings] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const searchButton = useRef(null)
  const searchStack = frame.document.getElementById('search-stack')
  useEffect(() => {
    if (!searchOpen) return
    frame.document.getElementById('search-input')?.focus()
    const close = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setSearchOpen(false)
      searchButton.current?.focus()
    }
    frame.document.addEventListener('keydown', close, true)
    return () => frame.document.removeEventListener('keydown', close, true)
  }, [frame, searchOpen])
  const [fontSize, setFontSize] = useState(null)
  const portrait = frame.matchMedia('(orientation: portrait)').matches
  const defaultFontSize = Math.max(24, Math.min(portrait ? 40 : 62, Math.round(frame.innerWidth * (portrait ? .06 : .031))))
  const [spacing, setSpacing] = useState(null)
  const [coverFailed, setCoverFailed] = useState(false)
  const current = track || roomState.queue?.find(item => item.status === 'playing')
  const cover = current?.artwork_url
  useEffect(() => setCoverFailed(false), [cover])
  useEffect(() => {
    if (!membersOpen) return
    setSettings(false)
    setSearchOpen(false)
    frame.document.querySelector('#blue-room-panel.show [data-action="close"]')?.click()
  }, [membersOpen, frame])

  function changeVolume(value) {
    if (value > 0) previous.current = value
    setVolume(value)
    if (volumeSlider) {
      volumeSlider.value = String(value)
      volumeSlider.dispatchEvent(new frame.Event('input', { bubbles: true }))
    }
  }
  function togglePanel(next) {
    const panel = frame.document.getElementById('blue-room-panel')
    if (next === 'queue' || panel?.classList.contains('show')) {
      frame.document.getElementById('blue-room-btn')?.click()
    }
    setSettings(next === 'settings' && !settings)
    setSearchOpen(next === 'search' && !searchOpen)
  }
  return <main className={'amll-stage' + (showLyrics && current ? ' show-lyrics' : '')}
    data-empty={!current}
    data-settings-open={settings}
    data-members-open={Boolean(membersOpen)}
    data-search-open={searchOpen}
    style={{ '--room-font': fontSize ? fontSize + 'px' : undefined, '--room-leading': spacing ?? undefined }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !settings) return
      event.preventDefault()
      setSettings(false)
    }}>
    <style>{lyricCss}</style>
    {cover && !coverFailed && <img className="amll-ambient" alt="" src={cover} />}
    <div className="amll-deck">
      <div className="amll-cover">
        {cover && !coverFailed ? <img src={cover} alt="" onError={() => setCoverFailed(true)} /> : <Disc3 size="34%" />}
      </div>
      <div className="amll-meta">
        <div><strong>{current?.title || '等待点歌'}</strong><span>{current?.artist || roomState.room?.room_name}</span></div>
      </div>
      {current && <AudioMeter key={current.id} frame={frame} duration={Number(current.duration_seconds) || 0} />}
      {roomState.currentUnavailableReason && <small>{roomState.currentUnavailableReason}</small>}
    </div>
    {current && <Lyrics key={current.id} frame={frame} track={current} />}
    {searchStack && createPortal(<div className="amll-search-heading">
      <h2>点歌</h2>
      <button type="button" aria-label="关闭点歌" onClick={() => {
        setSearchOpen(false)
        searchButton.current?.focus()
      }}><X size={18} /></button>
    </div>, searchStack)}
    {settings && <section className="amll-settings" aria-label="播放设置">
      <div className="amll-search-heading">
        <h2>播放设置</h2>
        <button type="button" aria-label="完成" onClick={() => setSettings(false)}><X size={18} /></button>
      </div>
      <div className="amll-room-menu" role="group" aria-label="房间操作">
        <button type="button" onClick={() => { setSettings(false); onOpenMembers() }}><Users size={17} />成员</button>
        <button type="button" onClick={() => { setSettings(false); onToggleFullscreen() }}>
          {fullscreen ? <Minimize size={17} /> : <Maximize size={17} />}{fullscreen ? '退出全屏' : '全屏'}
        </button>
        <button type="button" onClick={onLeave}><LogOut size={17} />退出房间</button>
      </div>
      <Setting label="音量" min={0} max={1} step={.01} value={volume} display={Math.round(volume * 100) + '%'} change={changeVolume} />
      <Setting label="歌词字号" min={16} max={62} step={1}
        value={fontSize ?? defaultFontSize} display={fontSize ?? defaultFontSize}
        change={setFontSize} reset={() => setFontSize(null)} automatic={fontSize === null} />
      <Setting label="行距" min={1.1} max={2} step={.05} value={spacing ?? 1.2} display={(spacing ?? 1.2) + '×'}
        change={setSpacing} reset={() => setSpacing(null)} automatic={spacing === null} />
    </section>}
    <nav aria-label="听歌房操作">
      <button ref={searchButton} type="button" onClick={() => togglePanel('search')} aria-label="搜索点歌" aria-expanded={searchOpen}><Search /></button>
      {current && <button className="amll-toggle" type="button" aria-label="切换歌词" aria-pressed={showLyrics}
        onClick={() => setShowLyrics(value => !value)}><Captions aria-hidden="true" /></button>}
      <div className="amll-volume">
        <button type="button" onClick={() => changeVolume(volume ? 0 : previous.current)} aria-label={volume ? '静音' : '取消静音'}>
          {volume ? <Volume2 /> : <VolumeX />}
        </button>
        <input type="range" min="0" max="1" step=".01" value={volume}
          aria-label="音量" aria-valuetext={Math.round(volume * 100) + '%'}
          onChange={event => changeVolume(event.currentTarget.valueAsNumber)} />
      </div>
      <button type="button" onClick={() => togglePanel('queue')} aria-label="打开听歌房歌单"><ListMusic /></button>
      <button type="button" aria-label="播放设置" aria-expanded={settings}
        onClick={() => togglePanel('settings')}><Ellipsis /></button>
    </nav>
  </main>
}
