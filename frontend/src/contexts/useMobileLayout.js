import { useSyncExternalStore } from 'react'

const mobileQuery = '(max-width: 900px), (max-width: 1100px) and (pointer: coarse)'

function subscribe(callback) {
  const media = window.matchMedia?.(mobileQuery)
  media?.addEventListener('change', callback)
  return () => media?.removeEventListener('change', callback)
}

function read() {
  return window.matchMedia?.(mobileQuery)?.matches ?? false
}

export function useMobileLayout() {
  return useSyncExternalStore(subscribe, read, () => false)
}
