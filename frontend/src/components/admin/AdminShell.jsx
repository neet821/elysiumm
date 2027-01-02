import { Activity, ArrowLeft, Files, Link2, Menu, RadioTower, Music2, Radio, Users, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'

import ThemeToggle from '../ThemeToggle.jsx'
import '../../adminPolish.css'

const navigation = [
  { label: '侧栏电台', to: '/admin/radio', icon: Radio },
  { label: '直播管理', to: '/live', icon: RadioTower },
  { label: '用户', to: '/admin/users', icon: Users },
  { label: '文件', to: '/admin/files', icon: Files },
  { label: '曲库账户', to: '/admin/music', icon: Music2 },
  { label: '社交链接', to: '/admin/site-social', icon: Link2 },
  { label: '服务器状态', to: '/admin/services', icon: Activity },
]

function Navigation({ mobile = false, open = false, onNavigate }) {
  return (
    <nav className={`admin-shell__navigation${mobile ? ' admin-shell__navigation--mobile' : ''}${open ? ' admin-shell__navigation--open' : ''}`} aria-label={mobile ? '移动管理控制台导航' : '管理控制台导航'}>
      {navigation.map(({ label, to, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={onNavigate}
          className={({ isActive }) => `admin-shell__link${isActive ? ' admin-shell__link--active' : ''}`}
        >
          <Icon size={17} aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  )
}

export default function AdminShell() {
  const [navigationOpen, setNavigationOpen] = useState(false)
  const toggleRef = useRef(null)
  const closeNavigation = () => setNavigationOpen(false)

  useEffect(() => {
    if (!navigationOpen) return undefined
    const handleEscape = (event) => {
      if (event.key !== 'Escape') return
      setNavigationOpen(false)
      toggleRef.current?.focus()
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [navigationOpen])

  return (
    <div className="admin-shell">
      <aside className="admin-shell__rail">
        <div className="admin-shell__identity">
          <NavLink className="admin-shell__brand" to="/admin/radio">
            <strong>管理控制台</strong>
          </NavLink>
          <ThemeToggle />
        </div>
        <Navigation onNavigate={closeNavigation} />
        <NavLink className="admin-shell__home-link" to="/"><ArrowLeft size={15} aria-hidden="true" />返回首页</NavLink>
      </aside>

      <div className="admin-shell__workspace">
        <header className="admin-shell__mobile-header">
          <div><strong>管理控制台</strong></div>
          <div className="admin-shell__mobile-tools"><ThemeToggle />
          <button
            className="admin-shell__menu-toggle"
            type="button"
            ref={toggleRef}
            aria-controls="admin-mobile-navigation"
            aria-expanded={navigationOpen}
            aria-label={navigationOpen ? '关闭管理导航' : '打开管理导航'}
            onClick={() => setNavigationOpen((open) => !open)}
          >
            {navigationOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
          </button></div>
        </header>
        <div id="admin-mobile-navigation" className={`admin-shell__mobile-navigation${navigationOpen ? ' admin-shell__mobile-navigation--open' : ''}`}>
          <Navigation mobile open={navigationOpen} onNavigate={closeNavigation} />
          <NavLink className="admin-shell__home-link" to="/" onClick={closeNavigation}><ArrowLeft size={15} aria-hidden="true" />返回首页</NavLink>
        </div>
        <div className="admin-shell__content"><Outlet /></div>
      </div>
    </div>
  )
}
