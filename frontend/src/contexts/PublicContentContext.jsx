import { createContext, useContext, useState } from 'react'

const PublicContentContext = createContext(null)

function createContentCache() {
  const entries = new Map()
  return {
    read(key) {
      return entries.get(key)?.value
    },
    request(key, load, { freshness = 15000, refresh = false } = {}) {
      const existing = entries.get(key)
      if (existing?.pending) return existing.pending
      if (!refresh && existing && Date.now() - existing.updatedAt < freshness) {
        return Promise.resolve(existing.value)
      }
      const entry = { ...existing }
      entry.pending = Promise.resolve().then(load).then(value => {
        entry.value = value
        entry.updatedAt = Date.now()
        return value
      }).finally(() => { entry.pending = null })
      entries.delete(key)
      entries.set(key, entry)
      if (entries.size > 100) entries.delete(entries.keys().next().value)
      return entry.pending
    },
  }
}

export function PublicContentProvider({ children }) {
  const [cache] = useState(createContentCache)
  return <PublicContentContext.Provider value={cache}>{children}</PublicContentContext.Provider>
}

export function usePublicContent() {
  const shared = useContext(PublicContentContext)
  const [local] = useState(createContentCache)
  return shared || local
}
