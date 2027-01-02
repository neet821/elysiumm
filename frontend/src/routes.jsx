import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Navigate, Route, Routes, useMatch, useLocation, useParams } from 'react-router-dom'

import { useAuth } from './contexts/AuthContext.jsx'
import ProtectedRoute from './components/ProtectedRoute'
import { THEME } from './theme'
import { API_ENDPOINTS, isTransferHost } from './config.js'
import apiClient from './utils/request'
import LoginPage from './pages/LoginPage'
import RegisterPage from './pages/RegisterPage'

const LIGHT_STYLES = THEME.light
const ContentHomePage = lazy(() => import('./pages/ContentHomePage.jsx'))
const ArticleFlowHome = lazy(() => import('./pages/ContentHomePage.jsx').then((module) => ({ default: module.ArticleFlowHome })))
const LegacyArticlePage = lazy(() => import('./pages/ContentHomePage.jsx').then((module) => ({ default: module.LegacyArticlePage })))
const AboutSitePage = lazy(() => import('./pages/AboutSitePage.jsx'))
const AdminSiteSocialPage = lazy(() => import('./pages/AdminSiteSocialPage.jsx'))
const AdminShell = lazy(() => import('./components/admin/AdminShell'))
const AccountPage = lazy(() => import('./pages/AccountPage'))
const AdminUsersPage = lazy(() => import('./pages/AdminUsersPage'))
const MusicProvidersAdminPage = lazy(() => import('./pages/MusicProvidersAdminPage'))
const RadioAdmin = lazy(() => import('./features/radio/RadioAdmin.jsx'))
const AdminFilesPage = lazy(() => import('./pages/AdminFilesPage'))
const AgentConsolePage = lazy(() => import('./pages/AgentConsolePage'))
const SyncRoomList = lazy(() => import('./pages/SyncRoomList'))
const SyncRoomPlayer = lazy(() => import('./pages/SyncRoomPlayer'))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'))
const MineradioPage = lazy(() => import('./pages/MineradioPage'))
const MusicLobbyPage = lazy(() => import('./pages/MusicLobbyPage'))
const LivePage = lazy(() => import('./pages/LivePage'))
const TransferPage = lazy(() => import('./pages/TransferPage'))

export const RouteLoadingFallback = () => <div className="route-loading" role="status" aria-label="正在载入页面" aria-live="polite" aria-busy="true"><span className="route-loading__spinner" aria-hidden="true" /><span>正在载入页面…</span></div>
export const RouteSuspense = ({ children }) => <Suspense fallback={<RouteLoadingFallback />}>{children}</Suspense>
const withUserProps = (Component) => <Component styles={LIGHT_STYLES} />
const withAuth = (children, requireAdmin = false) => <ProtectedRoute requireAdmin={requireAdmin}>{children}</ProtectedRoute>

function LegacyRoomRedirect({ mode }) {
  const { id } = useParams()
  return <Navigate replace to={`${mode === 'music' ? '/rooms/music' : '/rooms/watch'}${id ? `/${id}` : ''}`} />
}

function SharedRoomListRedirect() {
  const location = useLocation()
  return <Navigate replace to={{ pathname: '/rooms/watch', search: location.search }} />
}

function TransferTokenRoute() {
  return isTransferHost() ? <TransferPage /> : <NotFoundPage styles={LIGHT_STYLES} />
}

function AppRoutes({ Layout }) {
  const requestedRoomId = useMatch('/rooms/music/:roomId')?.params.roomId
  const { isAuthenticated, loading } = useAuth()
  const [retainedRoomId, setRetainedRoomId] = useState(null)
  const activeRoomId = isAuthenticated ? requestedRoomId ?? retainedRoomId : null
  const roomTarget = activeRoomId ? `/rooms/music/${encodeURIComponent(activeRoomId)}` : '/rooms/music'
  const roomVisible = Boolean(isAuthenticated && requestedRoomId)
  const mountedRoomIds = isAuthenticated ? [...new Set([retainedRoomId, requestedRoomId].filter(Boolean))] : []

  useEffect(() => {
    if (!isAuthenticated) setRetainedRoomId(null)
  }, [isAuthenticated])

  const joinMusicRoom = useCallback((roomId) => {
    if (retainedRoomId && retainedRoomId !== roomId) {
      void apiClient.post(API_ENDPOINTS.SYNC_ROOM_LEAVE(retainedRoomId)).catch(() => {})
    }
    setRetainedRoomId(roomId)
  }, [retainedRoomId])

  const stopMusicForVideo = useCallback(() => {
    if (!retainedRoomId) return
    setRetainedRoomId(null)
    void apiClient.post(API_ENDPOINTS.SYNC_ROOM_LEAVE(retainedRoomId)).catch(() => {})
  }, [retainedRoomId])

  const pages = <>
    {!loading && mountedRoomIds.map(roomId => (
      <div key={roomId} hidden={roomId !== requestedRoomId} className="retained-music-room">
        <RouteSuspense>
          <MineradioPage sessionRoomId={roomId} visible={roomId === requestedRoomId}
            onRoomEnd={() => setRetainedRoomId(current => current === roomId ? null : current)}
            onRoomJoined={joinMusicRoom} />
        </RouteSuspense>
      </div>
    ))}
    <RouteSuspense>
      <Routes>
        <Route path="/" element={isTransferHost() ? withAuth(<AdminFilesPage />, true) : <ArticleFlowHome />} />
        {!isTransferHost() && <Route path="/photos" element={<ArticleFlowHome />} />}
        {!isTransferHost() && <Route path="/about" element={<AboutSitePage />} />}
        <Route path="/article/*" element={<LegacyArticlePage />} />
        <Route path="/content/*" element={<ContentHomePage />} />
        <Route path="/login" element={withUserProps(LoginPage)} />
        <Route path="/register" element={withUserProps(RegisterPage)} />
        <Route path="/rooms/music" element={withAuth(<MusicLobbyPage />)} />
        <Route path="/rooms/music/:roomId" element={withAuth(roomVisible ? null : <Navigate replace to={roomTarget} />)} />
        <Route path="/rooms/watch" element={withAuth(withUserProps(SyncRoomList))} />
        <Route path="/rooms/watch/:id" element={withAuth(<SyncRoomPlayer styles={LIGHT_STYLES} onRoomJoined={stopMusicForVideo} />)} />
        <Route path="/live" element={<LivePage />} />
        <Route path="/account" element={withAuth(withUserProps(AccountPage))} />
        <Route path="/transfer/:token" element={<TransferPage />} />
        <Route path="/:token" element={<TransferTokenRoute />} />

        <Route path="/admin/*" element={withAuth(<AdminShell />, true)}>
          <Route index element={<Navigate replace to="radio" />} />
          <Route path="site-social" element={<AdminSiteSocialPage />} />
          <Route path="users" element={<AdminUsersPage />} />
          <Route path="rooms" element={<SharedRoomListRedirect />} />
          <Route path="files" element={<AdminFilesPage />} />
          <Route path="radio" element={<RadioAdmin />} />
          <Route path="music" element={<MusicProvidersAdminPage />} />
          <Route path="services" element={withUserProps(AgentConsolePage)} />
        </Route>

        <Route path="/music" element={<LegacyRoomRedirect mode="music" />} />
        <Route path="/music/rooms/:id" element={<LegacyRoomRedirect mode="music" />} />
        <Route path="/tools/sync-room" element={<LegacyRoomRedirect mode="watch" />} />
        <Route path="/tools/sync-room/:id" element={<LegacyRoomRedirect mode="watch" />} />
        <Route path="*" element={withUserProps(NotFoundPage)} />
      </Routes>
    </RouteSuspense>
  </>

  return Layout ? <Layout musicRoomTarget={roomTarget} musicRoomJoined={Boolean(retainedRoomId)}>{pages}</Layout> : pages
}

export default AppRoutes
