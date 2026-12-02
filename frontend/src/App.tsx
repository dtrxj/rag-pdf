import { useEffect, type ReactNode } from 'react'
import { matchPath, navigate, useHashQuery, useHashRoute } from './router'
import { AuthProvider, useAuth } from './store/auth'
import { DocumentsProvider } from './store/documents'
import { ChatProvider } from './store/chat'
import { ToastProvider } from './store/toast'
import { TopNav } from './components/layout/TopNav'
import { LoginPage } from './pages/LoginPage'
import { DocumentsPage } from './pages/DocumentsPage'
import { ReaderPage } from './pages/ReaderPage'
import { HistoryPage } from './pages/HistoryPage'
import { SettingsPage } from './pages/SettingsPage'
import { ResetPasswordPage } from './pages/ResetPasswordPage'

function Root() {
  const path = useHashRoute()
  const query = useHashQuery()
  const { user, initialized } = useAuth()

  const isEntry = ['/login', '/register', '/reset-password'].includes(path)
  useEffect(() => {
    if (!initialized) return
    if (!user && !isEntry) navigate('/login')
    else if (user && isEntry && !(user.isGuest && path === '/register')) navigate('/documents')
  }, [initialized, user, path, isEntry])

  if (!initialized) return <div className="workspace-loading" role="status">正在检查登录状态…</div>
  if (!user && path === '/reset-password') return <ResetPasswordPage />
  if (!user || (user.isGuest && path === '/register')) {
    return <LoginPage key={path === '/register' ? 'register' : 'login'} registering={path === '/register'} />
  }
  if (isEntry) return null

  let page: ReactNode
  const readerMatch = matchPath('/reader/:id', path)
  if (readerMatch) {
    page = <ReaderPage docId={readerMatch.id} sessionId={query.session} />
  } else if (path === '/history') {
    page = <HistoryPage />
  } else if (path === '/settings') {
    page = <SettingsPage />
  } else {
    page = <DocumentsPage />
  }

  return (
    <div className="app-shell">
      <TopNav />
      <main className="workspace-main">{page}</main>
    </div>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
      <Workspace />
      </AuthProvider>
    </ToastProvider>
  )
}

function Workspace() {
  const { user } = useAuth()
  if (!user) return <Root />
  const scope = user.id
  return (
    <ChatProvider key={user.id} scope={scope}>
      <DocumentsProvider scope={scope}>
        <Root />
      </DocumentsProvider>
    </ChatProvider>
  )
}
