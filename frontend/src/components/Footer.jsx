import { useEffect, useState } from 'react'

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
      网站已稳定运行 <b>{days}</b> 天 <b>{hours}</b> 小时 <b>{minutes}</b> 分 <b>{seconds % 60}</b> 秒
    </time>
  )
}

export function Footer({ showCopyright = true }) {
  return (
    <footer className="app-footer">
      <div className="app-footer__inner">
        {showCopyright && <span>© 2026</span>}
        <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
          鄂ICP备2025138890号-2
        </a>
        <DeploymentAge />
      </div>
    </footer>
  )
}

export default Footer
