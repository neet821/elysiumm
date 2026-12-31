import { useEffect, useState } from 'react'

export function useRadio() {
  const [track, setTrack] = useState(null)
  const [offline, setOffline] = useState(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let request
    async function load() {
      request?.abort()
      const controller = new AbortController()
      request = controller
      const { signal } = controller
      const timeout = setTimeout(() => controller.abort(), 8000)
      try {
        const response = await fetch('/api/radio', { cache: 'no-store', signal })
        if (!response.ok) throw new Error('Radio unavailable')
        const next = await response.json()
        if (request === controller && !signal.aborted) {
          setTrack(next)
          setOffline(false)
        }
      } catch {
        if (request === controller) setOffline(true)
      } finally {
        clearTimeout(timeout)
      }
    }

    load()
    window.addEventListener('focus', load)
    return () => {
      const pending = request
      request = null
      pending?.abort()
      window.removeEventListener('focus', load)
    }
  }, [revision])

  return { track, offline, refresh: () => setRevision(value => value + 1) }
}
