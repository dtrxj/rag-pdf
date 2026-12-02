import { useAuth } from '../../store/auth'
import { useToast } from '../../store/toast'
import { navigate, useHashRoute } from '../../router'
import { UploadButton } from '../UploadButton'
import { AccountAvatar } from '../AccountAvatar'
import { IconClock, IconDoc, IconFileText, IconLogout, IconSettings } from '../icons'

const links = [
  { path: '/documents', label: '我的文档', Icon: IconFileText },
  { path: '/history', label: '问答历史', Icon: IconClock },
  { path: '/settings', label: '个人中心', Icon: IconSettings },
]

export function TopNav() {
  const { user, isGuest, logout } = useAuth()
  const { toast } = useToast()
  const path = useHashRoute()

  const signOut = async () => {
    try {
      await logout()
      navigate('/login')
    } catch {
      toast('退出失败，请重试', 'error')
    }
  }

  return (
    <aside className="workspace-nav">
      <a className="workspace-brand" href="#/documents" aria-label="页舟 · 我的文档">
        <span className="entry-symbol"><IconDoc size={21} /></span>
        <span>页舟</span>
      </a>
      <UploadButton className="btn btn-primary workspace-upload" onUploaded={(id) => navigate(`/reader/${id}`)} />
      <nav className="workspace-links" aria-label="工作区">
        {links.map(({ path: destination, label, Icon }) => {
          const active = destination === path || (destination === '/documents' && path.startsWith('/reader/'))
          return (
            <a key={destination} href={'#' + destination}
              className={active ? 'nav-link active' : 'nav-link'} aria-current={active ? 'page' : undefined}>
              <Icon size={17} />{label}
            </a>
          )
        })}
      </nav>
      <div className="workspace-account">
        {user && <span className="account-name"><AccountAvatar user={user} />
          <span>{isGuest ? '游客' : user.displayName || user.username}</span>
        </span>}
        <button className="btn btn-ghost btn-sm" onClick={() => void signOut()}><IconLogout size={16} />退出</button>
      </div>
    </aside>
  )
}

