import { useEffect, useState } from 'react'
import { API_ENDPOINTS } from '../../config.js'
import { SOCIAL_PLATFORMS } from './socialPlatforms.js'
import './siteIdentity.css'

let pendingLinks

function requestLinks() {
  if (!pendingLinks) {
    pendingLinks = fetch(API_ENDPOINTS.SITE_SOCIAL)
      .then((response) => {
        if (!response.ok) throw new Error('无法读取社交链接')
        return response.json()
      })
      .then((data) => data.social_links)
      .finally(() => { pendingLinks = undefined })
  }
  return pendingLinks
}

export default function SocialLinks() {
  const [links, setLinks] = useState(null)

  useEffect(() => {
    let active = true
    requestLinks()
      .then((data) => { if (active) setLinks(data) })
      .catch(() => {})
    return () => { active = false }
  }, [])

  const platforms = SOCIAL_PLATFORMS.filter(({ id }) => /^https:\/\//i.test(links?.[id] ?? ''))
  if (!platforms.length) return null

  return (
    <ul className="site-social" aria-label="neet821 的社交主页">
      {platforms.map(({ id, label, icon, color }) => (
        <li key={id}>
          <a href={links[id]} aria-label={label} title={label} target="_blank" rel="noopener noreferrer">
            <span aria-hidden="true" style={{ '--social-image': 'url(/brand/social/' + icon + '.svg)', '--social-color': color }} />
          </a>
        </li>
      ))}
    </ul>
  )
}
