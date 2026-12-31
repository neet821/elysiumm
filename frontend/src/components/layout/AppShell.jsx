import { useColorMode } from '../../contexts/useColorMode.js'
import Header from '../Header.jsx'
import ThemeToggle from '../ThemeToggle.jsx'
import Footer from '../Footer.jsx'
import { ToastProvider } from '../ui/index.js'
import { ArrowLeft } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext.jsx'
import { HomeNavigationContext, HomeSidebarContext } from '../../contexts/HomeSidebarContext.jsx'
import HomeNavigation from './HomeNavigation.jsx'
import { isTransferHost } from '../../config.js'
import { useMobileLayout } from '../../contexts/useMobileLayout.js'
import MobileNavigation from './MobileNavigation.jsx'
import { PublicContentProvider } from '../../contexts/PublicContentContext.jsx'

function homeNavigationView(pathname) {
  if (pathname === '/' || pathname.startsWith('/article/')) return 'home'
  if (pathname === '/photos') return 'photos'
  if (pathname === '/rooms/music' || pathname.startsWith('/rooms/music/')) return 'music'
  if (pathname === '/live') return 'live'
  if (pathname === '/rooms' || pathname.startsWith('/rooms/watch')) return 'watch'
  return undefined
}

export function AppShell({ children, musicRoomTarget, musicRoomJoined }) {
  const location = useLocation()
  const isHome = location.pathname === '/' || location.pathname === '/photos'
  const isToolbox = location.pathname === '/tools'
  const isArticleReader = location.pathname.startsWith('/article/')
  const isReading = isArticleReader || /^\/content\/[^/]+\/[^/]+/.test(location.pathname)
  const isRoomDetail = /^\/rooms\/(watch|music)\/[^/]+/.test(location.pathname)
  const isMusicRoom = /^\/rooms\/music\/[^/]+/.test(location.pathname)
  const isAdminRoute = location.pathname === '/admin' || location.pathname.startsWith('/admin/')
  const isAccount = location.pathname === '/account'
  const isRoom = location.pathname === '/rooms' || location.pathname.startsWith('/rooms/')
    || location.pathname === '/music'
    || location.pathname.startsWith('/music/')
    || location.pathname.startsWith('/tools/sync-room')
  const isLive = location.pathname === '/live'
  const isTransferDomain = isTransferHost()
  const mobile = useMobileLayout() && !isTransferDomain && !location.pathname.startsWith('/transfer/')
  const mobileNav = mobile && !isReading && !isRoomDetail
  const hasWideNavigation = !isTransferDomain && (isHome || isRoom || isLive || (isAccount && musicRoomJoined))
  const isAuthPage = location.pathname === '/login' || location.pathname === '/register'
  const auth = useAuth()
  const showHeader = !isTransferDomain && !isAuthPage && !isHome && !isArticleReader && !isRoom && !isLive && !isAccount && !isAdminRoute
  const showFooter = !isTransferDomain && !isToolbox && !isArticleReader && !isRoom && !isLive && !isAdminRoute
  const [homeSidebarOpen, setHomeSidebarOpen] = useState(false)

  useEffect(() => {
    setHomeSidebarOpen(location.pathname === '/' && Boolean(location.state?.openHomeFeed))
    if (isMusicRoom || (mobile && !isHome)) window.scrollTo(0, 0)
  }, [location.pathname, location.state?.openHomeFeed, mobile, isHome, isMusicRoom])

  const closeHomeSidebar = useCallback(() => setHomeSidebarOpen(false), [])

  const colorMode = useColorMode()
  const sidebarContext = {
    ...colorMode,
    isOpen: homeSidebarOpen,
    toggle: () => setHomeSidebarOpen((open) => !open),
    close: closeHomeSidebar,
  }

  const header = showHeader ? <Header /> : null

  return (
    <ToastProvider>
      <HomeNavigationContext.Provider value={auth}>
        <HomeSidebarContext.Provider value={sidebarContext}>
          <PublicContentProvider>
            <div className={`app-background app-shell service-shell${isHome ? ' app-shell--home' : ''}${isAuthPage || isAccount ? ' app-shell--account-flow' : ''}${isToolbox ? ' app-shell--toolbox' : ''}${hasWideNavigation ? ' app-shell--wide-navigation' : ''}${isMusicRoom ? ' app-shell--music-room' : ''}${mobile ? ' app-shell--mobile' : ''}${mobileNav ? ' app-shell--mobile-navigation' : ''}`}>
              <a className="skip-link" href="#main-content">跳到主要内容</a>
              {mobileNav && <MobileNavigation activeView={homeNavigationView(location.pathname)} musicRoomTarget={musicRoomTarget} musicRoomJoined={musicRoomJoined} />}
              {hasWideNavigation && !mobile && <HomeNavigation label={isHome ? undefined : ''} activeView={homeNavigationView(location.pathname)} className="home-nav--global" compact={isMusicRoom} musicRoomTarget={musicRoomTarget} musicRoomJoined={musicRoomJoined} />}
              {hasWideNavigation && !mobile && !isMusicRoom && (
                <div className="desktop-theme-control"><ThemeToggle /></div>
              )}
              {!mobile && header}
              {!mobile && !isMusicRoom && (isAccount || isRoom || isLive) && <Link className="route-back-button" to="/" aria-label="返回首页" title="返回首页"><ArrowLeft size={19} aria-hidden="true" /></Link>}
              <main className="app-shell__main" id="main-content" tabIndex={-1}>
                {children}
              </main>
              {showFooter && <Footer showCopyright={!isHome && !isAuthPage && !isAccount} />}
            </div>
          </PublicContentProvider>
        </HomeSidebarContext.Provider>
      </HomeNavigationContext.Provider>
    </ToastProvider>
  )
}
