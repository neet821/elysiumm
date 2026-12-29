import { useEffect, useLayoutEffect, useState } from 'react'

const storageKey = 'color-mode'

export function useColorMode() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)')
    const sync = () => {
      let saved
      try { saved = localStorage.getItem(storageKey) } catch { /* Private browsing */ }
      setDark(saved === 'dark' || (saved !== 'light' && Boolean(media?.matches)))
    }
    const handleStorage = event => {
      if (!event.key || event.key === storageKey) sync()
    }
    sync()
    media?.addEventListener?.('change', sync)
    window.addEventListener('storage', handleStorage)
    return () => {
      media?.removeEventListener?.('change', sync)
      window.removeEventListener('storage', handleStorage)
    }
  }, [])

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#17191c' : '#ffffff')
  }, [dark])

  const toggleTheme = () => {
    setDark(!dark)
    try { localStorage.setItem(storageKey, dark ? 'light' : 'dark') } catch { /* Session only */ }
  }
  return { dark, toggleTheme }
}
