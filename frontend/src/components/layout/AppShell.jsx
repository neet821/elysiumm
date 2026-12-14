import Footer from '../Footer.jsx'
import { ToastProvider } from '../ui/index.js'
import { ArrowLeft } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { HomeNavigationContext, HomeSidebarContext } from '../../contexts/HomeSidebarContext.jsx'
import HomeNavigation from './HomeNavigation.jsx'
import './appShell.css'
import './plainService.css'
import './homeNavigation.css'
import { isTransferHost } from '../../config.js'

function homeNavigationView(pathname) {
  if (pathname === '/') return 'home'
  if (pathname === '/rooms/music' || pathname.startsWith('/rooms/music/')) return 'music'
  if (pathname === '/live') return 'live'
  if (pathname === '/rooms' || pathname.startsWith('/rooms/watch') || pathname.startsWith('/tools/sync-room')) return 'watch'
  return ''
}

export function AppShell({ children }) {
  const location = useLocation()
  const isHome = location.pathname === '/'
  const isToolbox = location.pathname === '/tools'
  const isArticleReader = location.pathname.startsWith('/article/')
  const isAdminRoute = location.pathname === '/admin' || location.pathname.startsWith('/admin/')
  const isAccount = location.pathname === '/account'
  const isRoom = location.pathname === '/rooms' || location.pathname.startsWith('/rooms/')
    || location.pathname === '/music'
    || location.pathname.startsWith('/music/')
    || location.pathname.startsWith('/tools/sync-room')
  const isLive = location.pathname === '/live'
  const isTransferDomain = isTransferHost()
  const isAuthPage = location.pathname === '/login' || location.pathname === '/register'
  const hasWideNavigation = !isTransferDomain && !isAuthPage && !isArticleReader
  const auth = useAuth()
  const showFooter = !isTransferDomain && !isToolbox && !isArticleReader && !isRoom && !isLive && !isAdminRoute
  const [homeSidebarOpen, setHomeSidebarOpen] = useState(false)

  useEffect(() => {
    setHomeSidebarOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!isHome || !homeSidebarOpen) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setHomeSidebarOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [homeSidebarOpen, isHome])

  const sidebarContext = {
    isOpen: homeSidebarOpen,
    toggle: () => setHomeSidebarOpen((open) => !open),
    close: () => setHomeSidebarOpen(false),
  }

  return (
    <ToastProvider>
      <HomeNavigationContext.Provider value={auth}>
        <HomeSidebarContext.Provider value={sidebarContext}>
          <div className={`app-background app-shell service-shell${isHome ? ' app-shell--home' : ''}${isToolbox ? ' app-shell--toolbox' : ''}${hasWideNavigation ? ' app-shell--wide-navigation' : ''}`}>
            <a className="skip-link" href="#main-content">跳到主要内容</a>
            {hasWideNavigation && !isHome && <HomeNavigation activeView={isAccount || isAdminRoute ? '' : homeNavigationView(location.pathname)} className="home-nav--global" />}
            {(isAccount || isRoom || isLive) && <Link className="route-back-button" to="/" aria-label="返回首页" title="返回首页"><ArrowLeft size={19} aria-hidden="true" /></Link>}
            <main className="app-shell__main" id="main-content" tabIndex={-1}>
              {children}
            </main>
            {showFooter && <Footer showCopyright={!isHome} />}
          </div>
        </HomeSidebarContext.Provider>
      </HomeNavigationContext.Provider>
    </ToastProvider>
  )
}
