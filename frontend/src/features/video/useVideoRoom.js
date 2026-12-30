import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { io } from 'socket.io-client'

import { API_ENDPOINTS, WS_BASE_URL } from '../../config.js'
import apiClient from '../../utils/request.js'
import { createRoomSyncState, projectSnapshotPosition } from '../player/roomSyncEngine.js'
import {
  applyVideoSnapshot,
  createVideoPlayerAdapter,
  videoItemToAdapterTrack,
} from './VideoPlayerAdapter.js'
import { useVideoSources } from './useVideoSources.js'
import { isDirectMp4, watchDirectBuffer, rejoinBufferedPlayback } from './directVideoBuffer.js'
import { fingerprintLocalVideo, localFileMatches } from './localVideo.js'


const REMOTE_MEDIA_EVENT_GRACE_MS = 350
const PRESENCE_HEARTBEAT_INTERVAL_MS = 10_000
const CONTROL_PENDING_MS = 3000
const TRANSIENT_NOTICE_TIMEOUT_MS = 4_000

function sameUserId(left, right) {
  return left != null && right != null && String(left) === String(right)
}

function detailMessage(error, fallback) {
  const detail = error?.response?.data?.detail
  if (typeof detail === 'string') return detail
  if (detail?.message) return detail.message
  return error?.message || fallback
}

function titleFromUrl(value) {
  try {
    const url = new URL(value)
    const name = url.pathname.split('/').pop()
    return (decodeURIComponent(name).trim() || url.hostname).slice(0, 255)
  } catch {
    return '网络视频'
  }
}

export function useVideoRoom({ navigate, roomId, user }) {
  const numericRoomId = Number(roomId)
  const [loading, setLoading] = useState(true)
  const [room, setRoom] = useState(null)
  const [members, setMembers] = useState([])
  const [messages, setMessages] = useState([])
  const [session, setSession] = useState({
    current_item_id: null,
    playlist: [],
    selected_subtitle_id: null,
  })
  const [snapshotRecord, setSnapshotRecord] = useState(null)
  const [syncStatus, setSyncStatus] = useState('connecting')
  const [notice, setNotice] = useState('')
  const [needsUserGesture, setNeedsUserGesture] = useState(false)
  const [buffers, setBuffers] = useState({})
  const [localReady, setLocalReady] = useState({})
  const [localUrls, setLocalUrls] = useState({})
  const localFilesRef = useRef({})
  const [busy, setBusy] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(null)
  const [videoElement, setVideoElement] = useState(null)
  const [mediaReload, setMediaReload] = useState(null)
  const socketRef = useRef(null)
  const adapterRef = useRef(null)
  const syncStateRef = useRef(createRoomSyncState())
  const latestSnapshotRef = useRef(null)
  const pendingControlRef = useRef(null)
  const remoteApplyRef = useRef(0)
  const remoteApplyUntilRef = useRef(0)
  const bufferReportedRef = useRef(false)
  const endedKeyRef = useRef(null)
  const metadataKeyRef = useRef(null)
  const presenceTimerRef = useRef(null)
  const presenceJoinedRef = useRef(false)
  const playbackUnlockedRef = useRef(false)
  const appliedVideoRef = useRef(null)
  const rejoinRef = useRef(null)
  const mediaRefreshRef = useRef(null)
  const transientNoticeTimerRef = useRef(null)

  const showTransientNotice = useCallback((message) => {
    if (transientNoticeTimerRef.current !== null) {
      window.clearTimeout(transientNoticeTimerRef.current)
    }
    setNotice(message)
    transientNoticeTimerRef.current = window.setTimeout(() => {
      setNotice((current) => current === message ? '' : current)
      transientNoticeTimerRef.current = null
    }, TRANSIENT_NOTICE_TIMEOUT_MS)
  }, [])

  const beginRemoteApply = useCallback(() => {
    remoteApplyRef.current += 1
    let released = false
    return () => {
      if (released) return
      released = true
      remoteApplyRef.current = Math.max(0, remoteApplyRef.current - 1)
      remoteApplyUntilRef.current = Date.now() + REMOTE_MEDIA_EVENT_GRACE_MS
    }
  }, [])

  const isRemotePlaybackEvent = useCallback(() => (
    remoteApplyRef.current > 0 || Date.now() < remoteApplyUntilRef.current
  ), [])

  const runPlaybackCorrection = useCallback((operation) => {
    const release = beginRemoteApply()
    try {
      Promise.resolve(operation()).catch(() => null).finally(release)
    } catch {
      release()
    }
  }, [beginRemoteApply])

  const roomItem = useMemo(() => {
    const item = session.playlist.find((entry) => entry.id === session.current_item_id) || null
    if (!item || item.source_type !== 'legacy_local') return item
    return { ...item, playback_url: localUrls[item.id] || null }
  }, [localUrls, session])
  const isHost = Boolean(room && user && sameUserId(room.host_user_id, user.id))
  const { localItem: currentItem, status: sourceStatus, fail: tryAlternative, switched } =
    useVideoSources(numericRoomId, roomItem, videoElement, latestSnapshotRef, isHost)
  const directMp4 = isDirectMp4(currentItem)
  useEffect(() => {
    if (!videoElement || !directMp4) return undefined
    return watchDirectBuffer(videoElement, (position) => {
      if (latestSnapshotRef.current?.snapshot.state !== 'playing' || tryAlternative()) return
      runPlaybackCorrection(async () => {
        const rate = videoElement.playbackRate
        videoElement.load()
        videoElement.currentTime = position
        videoElement.playbackRate = rate
        try {
          await videoElement.play()
        } catch (error) {
          if (error.name === 'NotAllowedError') setNeedsUserGesture(true)
        }
      })
    })
  }, [videoElement, directMp4, currentItem?.id, runPlaybackCorrection, tryAlternative])

  const canControl = Boolean(room && user && (
    room.control_mode === 'all_members' || isHost || user.role === 'admin'
  ))

  const sendControl = useCallback((action, extra, snapshot) => {
    pendingControlRef.current = {
      action, version: snapshot.version, mediaId: snapshot.media_id, sentAt: Date.now(),
    }
    socketRef.current.emit('playback_control', {
      action, playback_version: snapshot.version, room_id: numericRoomId, ...extra,
    })
  }, [numericRoomId])

  const acceptSnapshot = useCallback((value, { conflict = false } = {}) => {
    const empty = value?.media_kind === null && value.media_id === null && value.state === 'paused'
    if (!value || (!empty && value.media_kind !== 'video') || Number(value.room_id) !== numericRoomId) {
      return false
    }
    const version = Number(value.version)
    const serverNow = Number(value.server_now_ms)
    const latest = latestSnapshotRef.current
    if (
      !Number.isInteger(version)
      || version < 0
      || !Number.isFinite(serverNow)
      || (latest && version < latest.snapshot.version)
      || (latest && version === latest.snapshot.version && serverNow < latest.snapshot.server_now_ms)
    ) return false
    const record = { receivedAtMs: Date.now(), snapshot: value }
    if (latest?.snapshot.media_id !== value.media_id) setBuffers({})
    latestSnapshotRef.current = record
    setSnapshotRecord(record)
    setRoom((previous) => previous ? {
      ...previous,
      current_time: Number(value.position) || 0,
      is_playing: value.state === 'playing',
      playback_rate: Number(value.playback_rate) || 1,
      playback_version: version,
    } : previous)
    setSyncStatus('synced')
    const pending = pendingControlRef.current
    if (pending && version > pending.version) {
      pendingControlRef.current = null
      if (!conflict && pending.nextSeek && pending.mediaId === value.media_id && socketRef.current
        && Date.now() - pending.sentAt < CONTROL_PENDING_MS) {
        sendControl('seek', pending.nextSeek, value)
      }
    }
    // A duplicate response for an already applied version requires no user action.
    if (conflict && version !== latest?.snapshot.version) showTransientNotice('操作与房间新状态冲突，已重新同步')
    return true
  }, [numericRoomId, sendControl, showTransientNotice])

  const applyVideoDetail = useCallback((data) => {
    if (!data) return
    if (data.room) setRoom((previous) => ({ ...previous, ...data.room }))
    if (data.session) setSession(data.session)
    if (data.snapshot) acceptSnapshot(data.snapshot)
  }, [acceptSnapshot])

  const announceLocalReady = useCallback((item) => {
    if (!item || item.source_type !== 'legacy_local' || !socketRef.current) return false
    const localFile = localFilesRef.current[item.id]
    const ready = Boolean(localFile && localFileMatches(item, localFile.file, localFile.fingerprint))
    socketRef.current.emit('video_local_ready', {
      ...(ready ? { fingerprint: localFile.fingerprint } : {}),
      item_id: item.id,
      ready,
      room_id: numericRoomId,
    })
    return ready
  }, [numericRoomId])

  const refreshVideoDetail = useCallback(async ({ quiet = false } = {}) => {
    try {
      const response = await apiClient.get(API_ENDPOINTS.VIDEO_ROOM(numericRoomId))
      applyVideoDetail(response.data)
      return response.data
    } catch (error) {
      if (!quiet) {
        setNotice(detailMessage(error, '视频房状态暂时无法载入'))
        setSyncStatus('error')
      }
      return null
    }
  }, [applyVideoDetail, numericRoomId])

  const requestSnapshot = useCallback(() => {
    if (!socketRef.current) return false
    setSyncStatus('syncing')
    socketRef.current.emit('request_snapshot', { room_id: numericRoomId })
    return true
  }, [numericRoomId])

  const stopPresenceHeartbeat = useCallback(() => {
    if (presenceTimerRef.current !== null) {
      window.clearInterval(presenceTimerRef.current)
      presenceTimerRef.current = null
    }
  }, [])

  const sendPresenceHeartbeat = useCallback(() => {
    if (
      !socketRef.current
      || !presenceJoinedRef.current
      || document.visibilityState !== 'visible'
    ) return false
    socketRef.current.emit('presence_heartbeat', { room_id: numericRoomId })
    return true
  }, [numericRoomId])

  const startPresenceHeartbeat = useCallback(() => {
    stopPresenceHeartbeat()
    presenceJoinedRef.current = true
    sendPresenceHeartbeat()
    presenceTimerRef.current = window.setInterval(
      sendPresenceHeartbeat,
      PRESENCE_HEARTBEAT_INTERVAL_MS,
    )
  }, [sendPresenceHeartbeat, stopPresenceHeartbeat])

  useEffect(() => {
    if (!videoElement) return undefined
    const adapter = createVideoPlayerAdapter(videoElement, { onSourceFailure: tryAlternative })
    const syncState = syncStateRef.current
    adapterRef.current = adapter
    appliedVideoRef.current = null
    return () => {
      adapter.destroy({ syncState })
      if (adapterRef.current === adapter) adapterRef.current = null
    }
  }, [videoElement, tryAlternative])

  useEffect(() => {
    const adapter = adapterRef.current
    const record = snapshotRecord
    const revision = mediaReload?.itemId === currentItem?.id ? mediaReload?.revision : 0
    const adapterTrack = videoItemToAdapterTrack(currentItem, session.selected_subtitle_id, revision)
    if (!adapter || !videoElement || !record?.snapshot || !adapterTrack) return
    if (record.snapshot.media_id == null || Number(record.snapshot.media_id) !== adapterTrack.mediaId) return
    const { state, version } = record.snapshot
    const applied = appliedVideoRef.current
    const samePlayback = applied?.trackId === adapterTrack.id && applied.version === version
    const buffering = videoElement.seeking || videoElement.readyState < videoElement.HAVE_FUTURE_DATA
    // Chasing a moving clock during a stall can cancel the request that would end it.
    // The host's actual media position drives heartbeats once frames are available.
    if (state === 'playing' && samePlayback && (isHost || buffering)) return
    if (applied?.mediaId === adapterTrack.mediaId && applied.url !== adapterTrack.playbackUrl &&
        applied.version === version && state === 'playing') {
      rejoinRef.current = { mediaId: adapterTrack.mediaId, version }
    }
    appliedVideoRef.current = { trackId: adapterTrack.id, version,
      mediaId: adapterTrack.mediaId, url: adapterTrack.playbackUrl }
    let active = true
    applyVideoSnapshot(adapter, record.snapshot, adapterTrack, {
      allowPlay: playbackUnlockedRef.current,
      beginRemoteApply,
      receivedAtMs: record.receivedAtMs,
      syncState: syncStateRef.current,
    }).then((result) => {
      if (!active) return
      if (!result.applied && result.reason === 'track-unavailable') {
        setNotice('当前视频没有可用的播放地址')
      }
      if (result.playbackBlocked) {
        setNeedsUserGesture(true)
        setNotice('房间正在播放，请点击播放按钮开始')
      } else if (record.snapshot.state === 'paused') {
        setNeedsUserGesture(false)
      }
    }).catch((error) => {
      if (!active || error?.name === 'AbortError' || tryAlternative()) return
      setNotice(detailMessage(error, '视频播放被浏览器阻止，请手动重试'))
      setSyncStatus('error')
    })
    return () => { active = false }
  }, [beginRemoteApply, currentItem, isHost, mediaReload, session.selected_subtitle_id, snapshotRecord, videoElement, tryAlternative])

  useEffect(() => {
    if (!numericRoomId || !user?.id) return undefined
    let active = true

    const initialize = async () => {
      setLoading(true)
      try {
        let detail = await apiClient.get(API_ENDPOINTS.SYNC_ROOM_DETAIL(numericRoomId))
        if (detail.data.type !== 'video' || detail.data.mode === 'music') {
          throw new Error('这不是视频房')
        }
        if (!detail.data.members?.some((member) => sameUserId(member.user_id, user.id))) {
          await apiClient.post(API_ENDPOINTS.SYNC_ROOM_JOIN(numericRoomId))
          detail = await apiClient.get(API_ENDPOINTS.SYNC_ROOM_DETAIL(numericRoomId))
        }
        const [videoDetail, history] = await Promise.all([
          apiClient.get(API_ENDPOINTS.VIDEO_ROOM(numericRoomId)).catch(() => null),
          apiClient.get(API_ENDPOINTS.SYNC_ROOM_MESSAGES(numericRoomId)).catch(() => ({ data: [] })),
        ])
        if (!active) return
        setRoom({ ...detail.data, ...(videoDetail?.data?.room || {}) })
        setMembers(detail.data.members || [])
        setMessages((history.data || []).slice().reverse())
        if (videoDetail) applyVideoDetail(videoDetail.data)
        else {
          setNotice('房间状态暂时无法同步，实时连接恢复后会自动重试')
          setSyncStatus('error')
        }
      } catch (error) {
        if (!active) return
        setNotice(detailMessage(error, '视频房无法进入'))
        setSyncStatus('error')
        navigate('/rooms/watch', { replace: true })
      } finally {
        if (active) setLoading(false)
      }
    }
    initialize()

    const socket = io(WS_BASE_URL, {
      auth: { token: localStorage.getItem('token') },
      path: '/ws/socket.io',
      reconnection: true,
      transports: ['websocket', 'polling'],
    })
    socketRef.current = socket
    socket.on('connect', () => {
      if (!active) return
      setSyncStatus(latestSnapshotRef.current ? 'syncing' : 'connecting')
      socket.emit('join_room', { room_id: numericRoomId })
    })
    socket.on('disconnect', () => {
      pendingControlRef.current = null
      presenceJoinedRef.current = false
      stopPresenceHeartbeat()
      if (active) setSyncStatus('reconnecting')
    })
    socket.on('connect_error', () => active && setSyncStatus('error'))
    socket.on('join_success', (data) => {
      if (!active) return
      if (data.room) setRoom((previous) => ({ ...previous, ...data.room }))
      if (data.members) setMembers(data.members)
      if (data.snapshot) acceptSnapshot(data.snapshot)
      startPresenceHeartbeat()
      const mediaId = latestSnapshotRef.current?.snapshot.media_id
      if (Array.isArray(data.video_buffers) && data.snapshot?.media_id === mediaId) {
        setBuffers(Object.fromEntries(data.video_buffers
          .filter(entry => entry.item_id === mediaId)
          .map(entry => [entry.user_id, Boolean(entry.buffering)])))
      }
      if (Array.isArray(data.video_local_ready)) {
        setLocalReady(Object.fromEntries(data.video_local_ready.map((entry) => [entry.user_id, entry])))
      }
      const joinedCurrentId = data.video_session?.current_item_id
      const joinedCurrent = data.video_session?.playlist?.find((item) => item.id === joinedCurrentId)
      if (joinedCurrent?.source_type === 'legacy_local') {
        announceLocalReady(joinedCurrent)
      }
      else socket.emit('request_snapshot', { room_id: numericRoomId })
      refreshVideoDetail({ quiet: true })
    })
    socket.on('room_snapshot', (data) => active && acceptSnapshot(data))
    socket.on('time_heartbeat', (data) => {
      if (!active || Number(data?.room_id) !== numericRoomId) return
      const latest = latestSnapshotRef.current?.snapshot
      if (!latest || Number(data?.version) !== Number(latest.version)) return
      const serverNow = Number(data.server_now_ms) || Date.now()
      acceptSnapshot({
        ...latest,
        position: Number(data.position) || 0,
        server_now_ms: serverNow,
        started_at_server_ms: serverNow,
      })
    })
    socket.on('playback_conflict', (data) => {
      if (!active) return
      if (data?.snapshot) acceptSnapshot(data.snapshot, { conflict: true })
      else showTransientNotice('房间状态发生冲突，正在重新同步')
    })
    socket.on('video_session_updated', () => {
      if (active) refreshVideoDetail({ quiet: true })
    })
    socket.on('video_buffer_status', (data) => {
      if (!active || Number(data?.room_id) !== numericRoomId) return
      if (data.item_id !== latestSnapshotRef.current?.snapshot.media_id) return
      setBuffers((previous) => ({
        ...previous,
        [data.user_id]: Boolean(data.buffering),
      }))
    })
    socket.on('video_local_ready', (data) => {
      if (!active || Number(data?.room_id) !== numericRoomId) return
      setLocalReady((previous) => ({ ...previous, [String(data.user_id)]: data }))
    })
    socket.on('room_presence', (data) => {
      if (!active || Number(data?.room_id) !== numericRoomId || !Array.isArray(data.members)) return
      setMembers(data.members)
    })
    socket.on('member_joined', (member) => {
      if (!active) return
      setMembers((items) => items.some((item) => sameUserId(item.user_id, member.user_id))
        ? items.map((item) => sameUserId(item.user_id, member.user_id) ? { ...item, is_online: true } : item)
        : [...items, { ...member, is_online: true }])
    })
    socket.on('member_left', (data) => {
      if (!active) return
      setMembers((items) => items.map((item) => (
        sameUserId(item.user_id, data.user_id) ? { ...item, is_online: false } : item
      )))
      setBuffers((previous) => ({ ...previous, [String(data.user_id)]: false }))
    })
    const isRoomEvent = data => active && Number(data?.room_id) === numericRoomId
    socket.on('host_changed', (data) => {
      if (!isRoomEvent(data)) return
      setRoom((previous) => previous ? {
        ...previous, control_mode: data.control_mode, host_user_id: data.new_host_id,
      } : previous)
    })
    socket.on('room_settings_updated', data => {
      if (isRoomEvent(data)) setRoom(previous => previous ? { ...previous, ...data.settings } : previous)
    })
    socket.on('member_kicked', data => {
      if (!isRoomEvent(data)) return
      setMembers(items => items.filter(item => !sameUserId(item.user_id, data.user_id)))
      if (sameUserId(data.user_id, user.id)) navigate('/rooms/watch', { replace: true })
    })
    socket.on('new_message', (data) => {
      if (!active) return
      setMessages((items) => items.some((item) => item.id === data.id) ? items : [...items, data])
    })
    socket.on('error', (data) => {
      pendingControlRef.current = null
      if (active) setNotice(data?.message || '实时操作暂时失败')
    })

    return () => {
      active = false
      presenceJoinedRef.current = false
      stopPresenceHeartbeat()
      pendingControlRef.current = null
      socket.disconnect()
      if (socketRef.current === socket) socketRef.current = null
    }
  }, [
    acceptSnapshot,
    announceLocalReady,
    applyVideoDetail,
    navigate,
    numericRoomId,
    refreshVideoDetail,
    showTransientNotice,
    startPresenceHeartbeat,
    stopPresenceHeartbeat,
    user?.id,
  ])

  useEffect(() => {
    const ids = new Set(session.playlist.map(item => String(item.id)))
    for (const [id, local] of Object.entries(localFilesRef.current)) {
      if (ids.has(id)) continue
      URL.revokeObjectURL(local.url)
      delete localFilesRef.current[id]
      setLocalUrls(previous => {
        const next = { ...previous }
        delete next[id]
        return next
      })
    }
  }, [session.playlist])

  useEffect(() => () => {
    Object.values(localFilesRef.current).forEach(({ url }) => URL.revokeObjectURL(url))
  }, [])

  useEffect(() => () => {
    if (transientNoticeTimerRef.current !== null) {
      window.clearTimeout(transientNoticeTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (currentItem?.source_type === 'legacy_local') announceLocalReady(currentItem)
  }, [announceLocalReady, currentItem])

  useEffect(() => {
    const restore = () => {
      if (document.visibilityState !== 'visible') {
        stopPresenceHeartbeat()
        return
      }
      requestSnapshot()
      refreshVideoDetail({ quiet: true })
      if (presenceJoinedRef.current) startPresenceHeartbeat()
    }
    document.addEventListener('visibilitychange', restore)
    window.addEventListener('pageshow', restore)
    return () => {
      document.removeEventListener('visibilitychange', restore)
      window.removeEventListener('pageshow', restore)
    }
  }, [refreshVideoDetail, requestSnapshot, startPresenceHeartbeat, stopPresenceHeartbeat])

  useEffect(() => {
    if (!isHost || snapshotRecord?.snapshot?.state !== 'playing') return undefined
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      if (!videoElement || videoElement.paused || videoElement.seeking || videoElement.readyState < videoElement.HAVE_FUTURE_DATA) return
      socketRef.current?.emit('time_heartbeat', {
        playback_version: snapshotRecord.snapshot.version,
        position: videoElement.currentTime,
        room_id: numericRoomId,
      })
    }, 5_000)
    return () => window.clearInterval(timer)
  }, [isHost, numericRoomId, snapshotRecord, videoElement])

  useEffect(() => {
    bufferReportedRef.current = false
    endedKeyRef.current = null
    metadataKeyRef.current = null
    mediaRefreshRef.current = null
  }, [currentItem?.id])

  const refreshMediaSource = useCallback(async ({ manual = false } = {}) => {
    if (!currentItem) return false
    const previousAttempt = mediaRefreshRef.current
    if (previousAttempt?.itemId === currentItem.id) {
      if (previousAttempt.pending) return false
      if (!manual) {
        setNeedsUserGesture(true)
        setNotice('视频源加载失败，请点击重新同步')
        return false
      }
    }
    const attempt = { itemId: currentItem.id, pending: true }
    mediaRefreshRef.current = attempt
    setNotice('视频源加载失败，正在刷新播放凭据…')
    const refreshed = await refreshVideoDetail({ quiet: true })
    if (mediaRefreshRef.current !== attempt) return false
    attempt.pending = false
    setNeedsUserGesture(true)
    if (refreshed) {
      setMediaReload((previous) => ({ itemId: attempt.itemId, revision: (previous?.revision ?? 0) + 1 }))
      setNotice('视频源已刷新，请再次点击播放')
      return true
    }
    setNotice('视频源刷新失败，请点击重新同步')
    return false
  }, [currentItem, refreshVideoDetail])

  const resync = useCallback(() => {
    requestSnapshot()
    if (videoElement?.error) void refreshMediaSource({ manual: true })
  }, [refreshMediaSource, requestSnapshot, videoElement])

  const emitControl = useCallback((action, extra = {}) => {
    if (!canControl || !latestSnapshotRef.current || !socketRef.current) return false
    const snapshot = latestSnapshotRef.current.snapshot
    const pending = pendingControlRef.current
    // Coalesce rapid drags until the previous control advances the room version.
    if (pending?.version === snapshot.version && Date.now() - pending.sentAt < CONTROL_PENDING_MS) {
      if (action === 'seek') {
        pending.nextSeek = extra
        return true
      }
      if (pending.action === action && (action === 'play' || action === 'pause')) return true
    }
    sendControl(action, extra, snapshot)
    return true
  }, [canControl, sendControl])

  const togglePlayback = useCallback(() => {
    const state = latestSnapshotRef.current?.snapshot?.state
    const adapter = adapterRef.current
    const time = adapter?.snapshot().currentTime || 0
    if (videoElement?.error) {
      void refreshMediaSource({ manual: true })
      return
    }
    if (state === 'playing' && !needsUserGesture) {
      runPlaybackCorrection(() => adapter?.pause())
      emitControl('pause', { time })
      return
    }

    // Start in the click handler so browsers treat this as a user-initiated
    // playback. Waiting for the socket round-trip loses that permission.
    const release = beginRemoteApply()
    playbackUnlockedRef.current = true
    const localPlay = adapter?.play()
    Promise.resolve(localPlay).then(() => {
      playbackUnlockedRef.current = true
      setNeedsUserGesture(false)
      setNotice((current) => current === '房间正在播放，请点击播放按钮开始' ? '' : current)
    }).catch((error) => {
      if (error?.name === 'AbortError') return
      if (error?.name === 'NotAllowedError') {
        playbackUnlockedRef.current = false
        setNeedsUserGesture(true)
        setNotice('浏览器阻止了播放，请再次点击播放按钮')
        return
      }
      setNeedsUserGesture(false)
      if (!tryAlternative()) refreshMediaSource()
    }).finally(release)
    if (state !== 'playing') emitControl('play', { time })
  }, [beginRemoteApply, emitControl, needsUserGesture, refreshMediaSource, runPlaybackCorrection, videoElement, tryAlternative])

  const seek = useCallback((time) => {
    const target = Math.max(0, Number(time) || 0)
    if (!emitControl('seek', { time: target })) return
    // Explicit small seeks must not be mistaken for clock drift by the sync engine.
    runPlaybackCorrection(() => adapterRef.current?.seek(target))
  }, [emitControl, runPlaybackCorrection])

  const setRate = useCallback((rate) => {
    emitControl('rate', { rate: Number(rate) })
  }, [emitControl])

  const setVolume = useCallback((volume) => {
    adapterRef.current?.setVolume(Number(volume))
  }, [])

  // Only the room button sends a shared pause. Mobile audio interruptions,
  // background tabs and source replacement also emit native pause events.
  useEffect(() => {
    if (!videoElement || !currentItem?.playback_url) return undefined
    let timer
    let disposed = false
    let lastRetry = -Infinity
    const onPause = () => {
      const snapshot = latestSnapshotRef.current?.snapshot
      if (snapshot?.state !== 'playing' || snapshot.media_id !== currentItem.id) return
      const interrupted = () => {
        const latest = latestSnapshotRef.current?.snapshot
        const pending = pendingControlRef.current
        return !disposed && latest?.state === 'playing' && latest.version === snapshot.version &&
          latest.media_id === snapshot.media_id && videoElement.paused && !videoElement.error &&
          !videoElement.ended && !(pending?.action === 'pause' && pending.version === snapshot.version)
      }
      const waitForGesture = () => {
        if (!interrupted()) return
        playbackUnlockedRef.current = false
        setNeedsUserGesture(true)
      }
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (!interrupted()) return
        // Two devices signed in as host both skip ordinary follower corrections.
        // Rejoin the buffered room position once local playback actually resumes.
        rejoinRef.current = { mediaId: snapshot.media_id, version: snapshot.version }
        if (!playbackUnlockedRef.current || document.visibilityState !== 'visible' ||
            Date.now() - lastRetry < 10000) {
          waitForGesture()
          return
        }
        lastRetry = Date.now()
        runPlaybackCorrection(async () => {
          try {
            await adapterRef.current?.play()
          } catch {
            waitForGesture()
          }
        })
      }, 180)
    }
    videoElement.addEventListener('pause', onPause)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      videoElement.removeEventListener('pause', onPause)
    }
  }, [currentItem?.id, currentItem?.playback_url, runPlaybackCorrection, videoElement])

  const handleNativePlaybackControl = useCallback((action) => {
    if (isRemotePlaybackEvent()) return
    const snapshot = latestSnapshotRef.current?.snapshot
    const adapter = adapterRef.current
    const currentTime = adapter?.snapshot().currentTime || 0

    // Native events may arrive after the remote-apply grace period, especially
    // when a temporary sync rate is restored. These are not user controls.
    if (action === 'play' && snapshot?.state === 'playing') return
    if (action === 'rate' && adapter?.snapshot().playbackRate === snapshot?.playback_rate) return

    if (!canControl) {
      if (action === 'play' && needsUserGesture) {
        setNeedsUserGesture(false)
        return
      }
      showTransientNotice('当前房间仅房主可以控制播放')
      if (action === 'play') runPlaybackCorrection(() => adapter?.pause())
      if (action === 'seek') runPlaybackCorrection(() => adapter?.seek(snapshot?.position || 0))
      if (action === 'rate') runPlaybackCorrection(() => adapter?.setPlaybackRate(snapshot?.playback_rate || 1))
      requestSnapshot()
      return
    }

    const payload = action === 'rate'
      ? { rate: adapter?.snapshot().playbackRate || 1 }
      : { time: currentTime }
    if (!emitControl(action, payload)) {
      setNotice('实时连接暂不可用，正在重新同步')
      requestSnapshot()
    }
  }, [canControl, emitControl, isRemotePlaybackEvent, needsUserGesture, requestSnapshot, runPlaybackCorrection, showTransientNotice])

  const reportBuffering = useCallback((buffering) => {
    if (!currentItem || !socketRef.current || bufferReportedRef.current === buffering) return
    bufferReportedRef.current = buffering
    socketRef.current.emit('video_buffer_status', {
      buffering,
      item_id: currentItem.id,
      room_id: numericRoomId,
    })
  }, [currentItem, numericRoomId])

  const checkRejoin = useCallback((media) => {
    const pending = rejoinRef.current
    if (!pending?.until) return
    const record = latestSnapshotRef.current
    if (!record || record.snapshot.state !== 'playing' || pending.mediaId !== record.snapshot.media_id ||
        pending.version !== record.snapshot.version || Date.now() >= pending.until) {
      rejoinRef.current = null
      return
    }
    const target = projectSnapshotPosition(record.snapshot, Date.now(),
      record.snapshot.server_now_ms - record.receivedAtMs)
    rejoinBufferedPlayback(media, target, () => {
      rejoinRef.current = null
      runPlaybackCorrection(() => adapterRef.current?.seek(target))
    })
  }, [runPlaybackCorrection])

  const onVideoEvent = useMemo(() => ({
    onCanPlay: () => reportBuffering(false),
    onTimeUpdate: checkRejoin,
    onPlay: () => handleNativePlaybackControl('play'),
    onRateChange: () => handleNativePlaybackControl('rate'),
    onSeeking: (event) => {
      // HLS also emits seeking when repairing a gap. Only native player controls
      // need forwarding here; our own seek bar already submits the user action.
      const media = event.currentTarget
      if (media.controls || media.webkitDisplayingFullscreen || document.fullscreenElement === media) {
        handleNativePlaybackControl('seek')
      }
    },
    onEnded: () => {
      const version = latestSnapshotRef.current?.snapshot?.version
      if (!canControl || !currentItem || !Number.isInteger(version)) return
      const key = `${currentItem.id}:${version}`
      if (endedKeyRef.current === key) return
      endedKeyRef.current = key
      socketRef.current?.emit('video_ended', {
        expected_version: version,
        item_id: currentItem.id,
        room_id: numericRoomId,
      })
    },
    onError: () => {
      reportBuffering(false)
      if (!tryAlternative()) void refreshMediaSource()
    },
    onLoadedMetadata: (event) => {
      if (!canControl || !currentItem || switched) return
      const duration = Number(event.currentTarget.duration)
      const width = Number(event.currentTarget.videoWidth)
      const height = Number(event.currentTarget.videoHeight)
      if (!Number.isFinite(duration) || duration < 0 || width <= 0 || height <= 0) return
      const savedDuration = Number(currentItem.duration_seconds)
      const savedWidth = Number(currentItem.resolution?.width)
      const savedHeight = Number(currentItem.resolution?.height)
      if (
        Number.isFinite(savedDuration)
        && Math.abs(savedDuration - duration) <= 0.25
        && savedWidth === width
        && savedHeight === height
      ) return
      const key = `${currentItem.id}:${duration}:${width}:${height}`
      if (metadataKeyRef.current === key) return
      metadataKeyRef.current = key
      apiClient.put(API_ENDPOINTS.VIDEO_METADATA(numericRoomId, currentItem.id), {
        duration_seconds: duration,
        height,
        width,
      }).catch(() => setNotice('视频信息暂时无法保存'))
    },
    onPlaying: (event) => {
      if (rejoinRef.current) {
        rejoinRef.current.until ??= Date.now() + 12000
        checkRejoin(event.currentTarget)
      }
      playbackUnlockedRef.current = true
      if (!mediaRefreshRef.current?.pending) mediaRefreshRef.current = null
      setNeedsUserGesture(false)
      setNotice((current) => current === '视频源已刷新，请再次点击播放' ? '' : current)
      reportBuffering(false)
    },
    onStalled: (event) => {
      const media = event.currentTarget
      if (!media.paused && media.readyState < media.HAVE_FUTURE_DATA) reportBuffering(true)
    },
    onWaiting: () => reportBuffering(true),
  }), [canControl, currentItem, handleNativePlaybackControl, numericRoomId, refreshMediaSource, reportBuffering, checkRejoin, switched, tryAlternative])

  const runMutation = useCallback(async (operation, fallback) => {
    setBusy(true)
    setNotice('')
    try {
      const result = await operation()
      await refreshVideoDetail({ quiet: true })
      return result
    } catch (error) {
      setNotice(detailMessage(error, fallback))
      return null
    } finally {
      setBusy(false)
    }
  }, [refreshVideoDetail])

  const chooseRoomSource = useCallback((choice) => {
    const snapshot = latestSnapshotRef.current?.snapshot
    if (!isHost || !roomItem || snapshot?.media_id !== roomItem.id) return
    return runMutation(() => apiClient.put(
      API_ENDPOINTS.VIDEO_ROOM(numericRoomId) + '/items/' + roomItem.id + '/sources',
      { expected_version: snapshot.version, source_url: choice?.url ?? null, restart: Boolean(choice?.restart) },
    ), '切换房间片源失败')
  }, [isHost, roomItem, numericRoomId, runMutation])

  const addUrl = useCallback((sourceUrl, title = titleFromUrl(sourceUrl), catalogId) => runMutation(
    () => apiClient.post(API_ENDPOINTS.VIDEO_URL_ITEM(numericRoomId), {
      source_url: sourceUrl,
      append_to_queue: true,
      ...(catalogId ? { catalog_id: catalogId } : {}),
      title,
    }),
    '视频网址添加失败',
  ), [numericRoomId, runMutation])

  const uploadVideo = useCallback((file) => {
    const form = new FormData()
    form.append('file', file)
    form.append('title', file.name)
    form.append('append_to_queue', 'true')
    setUploadProgress({ active: true, loaded: 0, percent: 0, total: file.size })
    return runMutation(
      () => apiClient.post(API_ENDPOINTS.VIDEO_UPLOAD(numericRoomId), form, {
        timeout: 0,
        onUploadProgress: (event) => {
          const loaded = Math.max(0, Number(event?.loaded) || 0)
          const total = Math.max(loaded, Number(event?.total) || file.size || 0)
          const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0
          setUploadProgress({ active: true, loaded, percent, total })
        },
      }),
      '视频上传失败',
    ).finally(() => setUploadProgress(null))
  }, [numericRoomId, runMutation])

  const addLocalVideo = useCallback(async (file) => {
    setBusy(true)
    setNotice('正在核对本地视频…')
    try {
      const fingerprint = await fingerprintLocalVideo(file)
      const response = await apiClient.post(API_ENDPOINTS.VIDEO_LOCAL_ITEM(numericRoomId), {
        append_to_queue: true,
        file_size: file.size,
        filename: file.name,
        fingerprint,
        title: file.name,
      })
      const item = response.data.item
      const url = URL.createObjectURL(file)
      if (localFilesRef.current[item.id]?.url) URL.revokeObjectURL(localFilesRef.current[item.id].url)
      localFilesRef.current[item.id] = { file, fingerprint, url }
      setLocalUrls((previous) => ({ ...previous, [item.id]: url }))
      await refreshVideoDetail({ quiet: true })
      setNotice('')
      return item
    } catch (error) {
      setNotice(detailMessage(error, '本地视频登记失败'))
      return null
    } finally {
      setBusy(false)
    }
  }, [numericRoomId, refreshVideoDetail])

  const chooseLocalVideo = useCallback(async (item, file) => {
    setBusy(true)
    setNotice('正在核对本地视频…')
    try {
      const fingerprint = await fingerprintLocalVideo(file)
      if (!localFileMatches(item, file, fingerprint)) throw new Error('所选文件与房间要求的本地视频不一致')
      const url = URL.createObjectURL(file)
      if (localFilesRef.current[item.id]?.url) URL.revokeObjectURL(localFilesRef.current[item.id].url)
      localFilesRef.current[item.id] = { file, fingerprint, url }
      setLocalUrls((previous) => ({ ...previous, [item.id]: url }))
      announceLocalReady(item)
      setNotice('本地视频已准备，可以同步播放')
      return true
    } catch (error) {
      socketRef.current?.emit('video_local_ready', { item_id: item.id, ready: false, room_id: numericRoomId })
      setNotice(error.message || '本地视频核对失败')
      return false
    } finally {
      setBusy(false)
    }
  }, [announceLocalReady, numericRoomId])

  const updateRoomSettings = useCallback((values) => runMutation(
    () => apiClient.put(API_ENDPOINTS.SYNC_ROOM_DETAIL(numericRoomId), values),
    '房间设置保存失败',
  ).then((response) => {
    if (response?.data) setRoom((previous) => ({ ...previous, ...response.data }))
    return response
  }), [numericRoomId, runMutation])

  const selectItem = useCallback((itemId, autoplay = false) => {
    // The user explicitly requested playback from the queue. The browser
    // still has final say and can reject play() after the server round trip.
    if (autoplay) playbackUnlockedRef.current = true
    return runMutation(
      () => apiClient.post(API_ENDPOINTS.VIDEO_SELECT(numericRoomId, itemId), {
        autoplay,
        expected_version: latestSnapshotRef.current?.snapshot?.version || 0,
      }),
      '视频切换失败',
    )
  }, [numericRoomId, runMutation])

  const deleteItem = useCallback((itemId) => runMutation(
    () => apiClient.delete(API_ENDPOINTS.VIDEO_ITEM(numericRoomId, itemId), {
      params: { expected_version: latestSnapshotRef.current?.snapshot?.version || 0 },
    }),
    '视频删除失败',
  ), [numericRoomId, runMutation])

  const advance = useCallback(() => runMutation(
    () => apiClient.post(API_ENDPOINTS.VIDEO_ADVANCE(numericRoomId), {
      autoplay: true,
      expected_version: latestSnapshotRef.current?.snapshot?.version || 0,
    }),
    '无法切换到下一项',
  ), [numericRoomId, runMutation])

  const reorder = useCallback((itemIds) => runMutation(
    () => apiClient.put(API_ENDPOINTS.VIDEO_PLAYLIST(numericRoomId), { item_ids: itemIds }),
    '片单排序失败',
  ), [numericRoomId, runMutation])

  const uploadSubtitle = useCallback((itemId, file, label, language) => {
    const form = new FormData()
    form.append('file', file)
    form.append('label', label)
    form.append('language', language)
    return runMutation(
      () => apiClient.post(API_ENDPOINTS.VIDEO_SUBTITLES(numericRoomId, itemId), form),
      '字幕上传失败',
    )
  }, [numericRoomId, runMutation])

  const selectSubtitle = useCallback((subtitleId) => runMutation(
    () => apiClient.put(API_ENDPOINTS.VIDEO_SUBTITLE_SELECT(numericRoomId, subtitleId)),
    '字幕切换失败',
  ), [numericRoomId, runMutation])

  const deleteSubtitle = useCallback((subtitleId) => runMutation(
    () => apiClient.delete(API_ENDPOINTS.VIDEO_SUBTITLE(numericRoomId, subtitleId)),
    '字幕删除失败',
  ), [numericRoomId, runMutation])

  const sendMessage = useCallback((message, targetUserId = null) => {
    const value = String(message || '').trim()
    if (!value || !socketRef.current) return false
    socketRef.current.emit('send_message', {
      is_private: Boolean(targetUserId),
      message: value,
      room_id: numericRoomId,
      target_user_id: targetUserId || null,
    })
    return true
  }, [numericRoomId])

  const transferHost = useCallback((targetUserId) => runMutation(
    () => apiClient.post(`${API_ENDPOINTS.SYNC_ROOMS}/${numericRoomId}/transfer-host`, {
      new_host_user_id: targetUserId,
    }),
    '房主转让失败',
  ), [numericRoomId, runMutation])

  const kickMember = useCallback((targetUserId) => runMutation(
    () => apiClient.post(`${API_ENDPOINTS.SYNC_ROOMS}/${numericRoomId}/kick`, {
      target_user_id: targetUserId,
    }),
    '成员移出失败',
  ), [numericRoomId, runMutation])

  const leave = useCallback(async () => {
    await apiClient.post(API_ENDPOINTS.SYNC_ROOM_LEAVE(numericRoomId)).catch(() => null)
    socketRef.current?.disconnect()
    navigate('/rooms/watch')
  }, [navigate, numericRoomId])

  return {
    addLocalVideo,
    addUrl,
    advance,
    buffers,
    busy,
    canControl,
    canModerate: isHost || user?.role === 'admin',
    currentItem,
    deleteSubtitle,
    deleteItem,
    isHost,
    localReady,
    kickMember,
    leave,
    loading,
    members,
    messages,
    needsUserGesture,
    notice,
    onVideoEvent,
    refreshVideoDetail,
    reorder,
    resync,
    room,
    seek,
    selectItem,
    selectSubtitle,
    sendMessage,
    session,
    setNotice,
    setRate,
    setVideoElement,
    setVolume,
    snapshot: snapshotRecord?.snapshot || null,
    syncStatus,
    sourceStatus,
    togglePlayback,
    transferHost,
    uploadProgress,
    uploadSubtitle,
    uploadVideo,
    chooseLocalVideo,
    chooseRoomSource,
    updateRoomSettings,
    userId: user?.id,
  }
}
