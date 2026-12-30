import { useEffect, useState } from 'react'

let pending

function fetchStatus() {
  if (!pending) pending = fetch('/api/live/status', { cache: 'no-store' })
    .then(response => response.ok ? response.json() : null)
    .finally(() => { pending = null })
  return pending
}

export function useHomeLiveStatus() {
  const [isLive, setIsLive] = useState(false)

  useEffect(() => {
    let active = true
    const refresh = async () => {
      try {
        const data = await fetchStatus()
        if (active && data) setIsLive(data.status === 'live')
      } catch {
        // Keep the normal navigation state when live status is unavailable.
      }
    }

    void refresh()
    const intervalId = window.setInterval(refresh, 15000)
    return () => {
      active = false
      window.clearInterval(intervalId)
    }
  }, [])

  return isLive
}
