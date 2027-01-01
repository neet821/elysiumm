import ThemeToggle from '../ThemeToggle.jsx'
import { Camera, Film, Headphones, Home, Menu, Radio, UserRound, X } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'

import { useHomeNavigation, useHomeSidebar } from '../../contexts/HomeSidebarContext.jsx'
import { useHomeLiveStatus } from '../../contexts/useHomeLiveStatus.js'
import { Avatar } from '../ui/index.js'

const MobileHomeFeedOverlay = lazy(() => import('../../pages/ContentHomePage.jsx')
  .then(module => ({ default: module.MobileHomeFeedOverlay })))

const destinations = [
  { id: 'photos', path: '/photos', label: '照片', Icon: Camera },
  { id: 'watch', path: '/rooms/watch', label: '观影房', Icon: Film },
  { id: 'music', path: '/rooms/music', label: '听歌房', Icon: Headphones },
  { id: 'live', path: '/live', label: '直播', Icon: Radio },
]

export default function MobileNavigation({ activeView, musicRoomTarget = '/rooms/music', musicRoomJoined = false }) {
  const location = useLocation()
  const { isOpen, toggle } = useHomeSidebar()
  const { user, isAuthenticated } = useHomeNavigation()
  const [requestedFeed, setRequestedFeed] = useState(false)
  const isLive = useHomeLiveStatus()
  const onHome = location.pathname === '/'
  const avatar = user?.avatar || user?.avatar_url

  function toggleFeed() {
    if (!onHome && !isOpen) setRequestedFeed(true)
    toggle()
  }

  return (
    <>
      <nav className="mobile-site-nav" aria-label="移动站点导航">
        <div className="mobile-site-nav__inner">
          <div className="mobile-site-nav__links">
            <Link to={{ pathname: '/', search: location.state?.homeSearch || '' }} aria-label="首页"
              aria-current={activeView === 'home' ? 'page' : undefined}><Home size={18} aria-hidden="true" /></Link>
            {destinations.map(({ id, path, label, Icon }) => (
              <Link key={id} to={id === 'music' ? musicRoomTarget : path} data-music-room-joined={id === 'music' && musicRoomJoined || undefined} aria-label={label} aria-description={id === 'music' && musicRoomJoined ? '返回当前房间' : undefined} className={id === 'live' && isLive ? 'mobile-site-nav__live' : undefined}
                title={id === 'live' && isLive ? '正在直播' : id === 'music' && musicRoomJoined ? '返回正在参与的听歌房' : undefined} aria-current={activeView === id ? 'page' : undefined}
                state={id === 'photos' ? { homeSearch: onHome ? location.search : location.state?.homeSearch } : undefined}>
                <Icon size={18} aria-hidden="true" />
              </Link>
            ))}
          </div>
          <div className="mobile-site-nav__controls">
            <ThemeToggle />
            <Link className="mobile-site-nav__avatar" to={isAuthenticated ? '/account' : '/login'}
              aria-label={isAuthenticated ? '个人主页' : '登录'} aria-current={location.pathname === '/account' ? 'page' : undefined}>
              {isAuthenticated ? <Avatar name={user?.username || '用户'} src={avatar && !/^(?:https?:|data:|\/)/i.test(avatar) ? `/${avatar}` : avatar} size="sm" />
                : <UserRound size={18} aria-hidden="true" />}
            </Link>
            <button type="button" aria-expanded={isOpen} aria-controls={onHome || requestedFeed ? 'home-sidebar' : undefined}
              aria-label={isOpen ? '收起记录和随笔' : '展开记录和随笔'} onClick={toggleFeed}>
              {isOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </nav>
      {!onHome && isOpen && <Suspense fallback={null}><MobileHomeFeedOverlay /></Suspense>}
    </>
  )
}
