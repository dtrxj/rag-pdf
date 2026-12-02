import { useState, type FormEvent } from 'react'
import { IconKey, IconTrash } from '../components/icons'
import { AccountAvatar } from '../components/AccountAvatar'
import { AccountEmail } from '../components/AccountEmail'
import { AccountProfile } from '../components/AccountProfile'
import { PasswordField } from '../components/PasswordField'
import { QUOTA, USE_MOCK_BACKEND } from '../config'
import { formatBytes } from '../lib/format'
import { passwordHint, validatePassword } from '../lib/validate'
import { useAuth } from '../store/auth'
import { useChat } from '../store/chat'
import { useDocuments } from '../store/documents'
import { useToast } from '../store/toast'

const ACCOUNT_SECTIONS = { profile: '个人资料', security: '登录与安全', email: '邮箱绑定', data: '存储与数据' } as const
type AccountSection = keyof typeof ACCOUNT_SECTIONS

export function SettingsPage() {
  const { user, isGuest, inviteRequired, passwordMinimum, changePassword } = useAuth()
  const { docs, storageUsed, clearAll: clearDocs } = useDocuments()
  const { clearAll: clearChat } = useChat()
  const { toast } = useToast()
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [section, setSection] = useState<AccountSection>(inviteRequired && !user?.email ? 'email' : 'profile')
  const limits = isGuest ? QUOTA.guest : QUOTA.user

  const onChangePassword = async (event: FormEvent) => {
    event.preventDefault()
    const message = validatePassword(newPassword, passwordMinimum)
      ?? (newPassword !== confirmation ? '两次输入的密码不一致' : null)
    if (message) {
      toast(message, 'error')
      return
    }
    setBusy(true)
    try {
      await changePassword(oldPassword, newPassword)
      setOldPassword('')
      setNewPassword('')
      setConfirmation('')
      toast('密码已修改，其他会话已退出', 'success')
    } catch (error) {
      toast(error instanceof Error ? error.message : '修改失败，请重试', 'error')
    } finally {
      setBusy(false)
    }
  }

  const onClearAll = async () => {
    if (!window.confirm('确定清空当前账号的文档、索引和会话？此操作不可恢复。')) return
    setBusy(true)
    try {
      await clearDocs()
      clearChat()
      toast('已清空文档与会话', 'success')
    } catch (error) {
      toast(error instanceof Error ? error.message : '清空失败，请重试', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page account-page">
      <div className="page-header"><h1 className="page-title">个人中心</h1></div>
      {user && (
        <header className="account-identity">
          <AccountAvatar user={user} />
          <div>
            <strong>{user.displayName || user.username}</strong>
            <small>{isGuest ? '游客会话' : `@${user.username}`}</small>
          </div>
          {isGuest && !USE_MOCK_BACKEND && <a className="btn btn-primary" href="#/register">注册并保留资料</a>}
        </header>
      )}
      {!isGuest && (
        <nav className="account-sections" aria-label="个人中心栏目">
          {(Object.keys(ACCOUNT_SECTIONS) as AccountSection[]).map((key) => (
            <button key={key} type="button" className="btn btn-ghost" disabled={busy}
              aria-pressed={section === key} onClick={() => setSection(key)}>{ACCOUNT_SECTIONS[key]}</button>
          ))}
        </nav>
      )}
      {isGuest && <p className="account-notice">游客会话有效期为 8 小时。请在退出前注册，以保留当前资料。</p>}
      {section === 'profile' && user && !isGuest && <AccountProfile user={user} />}
      {section === 'security' && (
        <section className="card settings-section account-section">
          <h2 className="settings-section-title">修改密码</h2>
          <form onSubmit={(event) => void onChangePassword(event)} className="account-form">
            <div className="field">
              <label htmlFor="account-password">原密码</label>
              <PasswordField id="account-password" className="input" autoComplete="current-password"
                value={oldPassword} onChange={(event) => setOldPassword(event.target.value)} maxLength={128} required />
            </div>
            <div className="field">
              <label htmlFor="account-new-password">新密码</label>
              <PasswordField id="account-new-password" className="input" autoComplete="new-password"
                value={newPassword} onChange={(event) => setNewPassword(event.target.value)} maxLength={128} required />
              <small>{passwordHint(passwordMinimum)}</small>
            </div>
            <div className="field">
              <label htmlFor="account-confirmation">确认新密码</label>
              <PasswordField id="account-confirmation" className="input" autoComplete="new-password"
                value={confirmation} onChange={(event) => setConfirmation(event.target.value)} maxLength={128} required />
            </div>
            <button className="btn btn-primary" disabled={busy}><IconKey size={15} /> 更新密码</button>
          </form>
        </section>
      )}
      {section === 'email' && <AccountEmail />}
      {(isGuest || section === 'data') && (
        <>
          <section className="card settings-section">
            <h2 className="settings-section-title">存储用量</h2>
            <div className="capacity-panel" style={{ padding: 0 }}>
              <div className="capacity-item">文档<strong>{docs.length} / {limits.fileLimit}</strong></div>
              <div className="capacity-item">存储<strong>{formatBytes(storageUsed)} / {formatBytes(limits.storageLimit)}</strong></div>
            </div>
          </section>
          <section className="card settings-section">
            <h2 className="settings-section-title">数据管理</h2>
            <p className="settings-section-desc">删除当前账号下的文件、索引和历史会话。</p>
            <button className="btn btn-danger" disabled={busy || docs.length === 0}
              onClick={() => void onClearAll()}><IconTrash size={16} /> 清空文档与会话</button>
          </section>
        </>
      )}
    </div>
  )
}

