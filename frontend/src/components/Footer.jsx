import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { API_ENDPOINTS } from '../config.js'
import SocialLinks from './site/SocialLinks.jsx'
import { subscribeToSiteTraffic } from './site/siteTraffic.js'

// The production Nginx site was enabled at this time, independent of later releases.
const deployedAt = Date.parse('2026-09-11T10:00:49+08:00')

function DeploymentAge() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const seconds = Math.max(0, Math.floor((now - deployedAt) / 1000))
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor(seconds / 3600) % 24
  const minutes = Math.floor(seconds / 60) % 60
  return (
    <time dateTime={`PT${seconds}S`} title="部署于 2026 年 9 月 11 日 10:00:49（北京时间）">
      网站已运行 <b>{days}</b> 天 <b>{hours}</b> 小时<span className="app-footer__clock-tail"> <b>{minutes}</b> 分 <b>{seconds % 60}</b> 秒</span>
    </time>
  )
}

const formatCount = new Intl.NumberFormat('zh-CN')

function SiteTraffic() {
  const [totals, setTotals] = useState(null)

  useEffect(() => {
    let controller
    const load = async () => {
      controller?.abort()
      const request = new AbortController()
      controller = request
      try {
        const response = await fetch(API_ENDPOINTS.SITE_TRAFFIC, { signal: request.signal, credentials: 'omit' })
        if (!response.ok) return
        const data = await response.json()
        if (!request.signal.aborted && Number.isSafeInteger(data.visitors) && Number.isSafeInteger(data.views)) {
          setTotals(data)
        }
      } catch {
        // Keep the last successful totals during temporary outages.
      }
    }
    const unsubscribe = subscribeToSiteTraffic(load)
    void load()
    return () => {
      unsubscribe()
      controller?.abort()
    }
  }, [])

  return (
    <span className="app-footer__counts">
      <span title="上线后按浏览器去重，包含未登录访客"><span className="app-footer__count-prefix">累计</span>访客 <b>{totals ? formatCount.format(totals.visitors) : '—'}</b></span>
      <span title="统计上线后的首页与内容浏览，包括照片"><span className="app-footer__count-prefix">累计</span>浏览 <b>{totals ? formatCount.format(totals.views) : '—'}</b></span>
    </span>
  )
}

export function Footer({ showCopyright = true, showOwner = true }) {
  return (
    <footer className="app-footer">
      <div className="app-footer__inner">
        <div className="app-footer__owner">
          {showCopyright && <span className="app-footer__copyright">© 2026</span>}
          {showOwner && <>
            <span>neet821 的个人网站</span>
            <Link to="/about">关于本站</Link>
          </>}
        </div>
        <div className="app-footer__details">
          <div className="app-footer__stats">
            <DeploymentAge />
            <SiteTraffic />
          </div>
          <div className="app-footer__links">
            {showOwner && <SocialLinks />}
            <a className="app-footer__filing" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
              鄂ICP备2025138890号-2
            </a>
          </div>
        </div>
      </div>
    </footer>
  )
}

export default Footer
