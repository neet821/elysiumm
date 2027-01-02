import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { API_ENDPOINTS, isTransferHost } from '../../config.js'

const VISITOR_KEY = 'elysium.site-visitor'
const TRAFFIC_UPDATED = 'elysium:site-traffic-updated'
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
function visitorId() {
  const saved = localStorage.getItem(VISITOR_KEY)
  if (UUID_V4.test(saved ?? '')) return saved

  const id = crypto.randomUUID()
  localStorage.setItem(VISITOR_KEY, id)
  return id
}

export async function recordSiteView() {
  if (isTransferHost()) return

  try {
    const body = JSON.stringify({ visitor_id: visitorId(), view_id: crypto.randomUUID() })
    const headers = { 'Content-Type': 'application/json' }
    const token = localStorage.getItem('token')
    if (token) headers.Authorization = `Bearer ${token}`
    const response = await fetch(API_ENDPOINTS.SITE_TRAFFIC, {
      method: 'POST',
      headers,
      body,
      credentials: 'omit',
      keepalive: true,
    })
    if (response.ok) window.dispatchEvent(new Event(TRAFFIC_UPDATED))
  } catch {
    // Storage or network unavailability should never interrupt reading.
  }
}

export function useRecordContentView(ready = true) {
  const { key } = useLocation()
  const recorded = useRef()
  useEffect(() => {
    if (!ready || recorded.current === key) return
    recorded.current = key
    void recordSiteView()
  }, [key, ready])
}

export function subscribeToSiteTraffic(onUpdate) {
  window.addEventListener(TRAFFIC_UPDATED, onUpdate)
  return () => window.removeEventListener(TRAFFIC_UPDATED, onUpdate)
}
