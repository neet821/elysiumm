import { Camera, Film, Headphones, Home, LayoutDashboard, Menu, Radio, UserRound, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'

import { useHomeNavigation, useHomeSidebar } from '../../contexts/HomeSidebarContext.jsx'
import { useHomeLiveStatus } from '../../contexts/useHomeLiveStatus.js'
import ThemeToggle from '../ThemeToggle.jsx'
import { Avatar, Drawer } from '../ui/index.js'

const destinations = [
  { id: 'photos', path: '/photos', label: '照片', Icon: Camera },
  { id: 'watch', path: '/rooms/watch', label: '观影房', Icon: Film },
  { id: 'music', path: '/rooms/music', label: '听歌房', Icon: Headphones },
  { id: 'live', path: '/live', label: '直播', Icon: Radio },
]

export default function MobileNavigation({ activeView }) {
  const location = useLocation()
  const { isOpen, toggle } = useHomeSidebar()
  const { user, isAdmin, isAuthenticated } = useHomeNavigation()
  const [menuOpen, setMenuOpen] = useState(false)
  const isLive = useHomeLiveStatus()
  const onHome = location.pathname === '/'
  const avatar = user?.avatar || user?.avatar_url
  const showMenu = onHome ? isOpen : menuOpen
  const closeMenu = () => setMenuOpen(false)

  useEffect(() => setMenuOpen(false), [location.pathname])

  return (
    <>
      <nav className="mobile-site-nav" aria-label="移动站点导航">
        <Link className="mobile-site-nav__avatar" to={isAuthenticated ? '/account' : '/login'}
          aria-label={isAuthenticated ? '个人主页' : '登录'} aria-current={location.pathname === '/account' ? 'page' : undefined}>
          {isAuthenticated ? <Avatar name={user?.username || '用户'} src={avatar && !/^(?:https?:|data:|\/)/i.test(avatar) ? `/${avatar}` : avatar} size="sm" />
            : <UserRound size={19} aria-hidden="true" />}
        </Link>
        <Link to={{ pathname: '/', search: location.state?.homeSearch || '' }} aria-label="首页"
          aria-current={activeView === 'home' ? 'page' : undefined}><Home size={19} aria-hidden="true" /></Link>
        {destinations.map(({ id, path, label, Icon }) => (
          <Link key={id} to={path} aria-label={label} className={id === 'live' && isLive ? 'mobile-site-nav__live' : undefined}
            title={id === 'live' && isLive ? '正在直播' : undefined} aria-current={activeView === id ? 'page' : undefined}
            state={id === 'photos' ? { homeSearch: onHome ? location.search : location.state?.homeSearch } : undefined}>
            <Icon size={19} aria-hidden="true" />
          </Link>
        ))}
        <div className="mobile-site-nav__controls">
          <ThemeToggle />
          <button type="button" aria-expanded={showMenu} aria-controls={onHome ? 'home-sidebar' : undefined}
            aria-label={onHome ? (isOpen ? '收起记录和随笔' : '展开记录和随笔') : '展开侧栏'}
            onClick={onHome ? toggle : () => setMenuOpen(true)}>
            {showMenu ? <X size={19} aria-hidden="true" /> : <Menu size={19} aria-hidden="true" />}
          </button>
        </div>
      </nav>
      <Drawer slideOnClose side="right" open={menuOpen} onOpenChange={setMenuOpen} title="站点菜单" className="mobile-site-menu">
        <Link to="/" state={{ openHomeFeed: true }} onClick={closeMenu}><Menu size={17} aria-hidden="true" />最近和随笔</Link>
        <Link to={isAuthenticated ? '/account' : '/login'} onClick={closeMenu}><UserRound size={17} aria-hidden="true" />{isAuthenticated ? '个人账户' : '登录'}</Link>
        {isAdmin && <Link to="/admin/radio" onClick={closeMenu}><LayoutDashboard size={17} aria-hidden="true" />管理后台</Link>}
      </Drawer>
    </>
  )
}
