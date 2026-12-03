import { useState, type FormEvent } from 'react'
import { startEmailBinding, verifyEmailBinding } from '../api/auth'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'
import { PasswordField } from './PasswordField'

export function AccountEmail() {
  const { emailEnabled, user, updateProfile } = useAuth()
  const { toast } = useToast()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      if (sent) {
        updateProfile(await verifyEmailBinding(email, code))
        setSent(false)
        setEmail('')
        setCode('')
        toast('邮箱已验证', 'success')
      } else {
        await startEmailBinding(email, password)
        setSent(true)
        setPassword('')
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '验证失败，请重试', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card settings-section account-section">
      <h2 className="settings-section-title">邮箱绑定</h2>
      <p className="settings-section-desc">{user?.email ? `已验证 ${user.email}` : '邮箱可选绑定，绑定后可用验证码重置密码。'}</p>
      {emailEnabled ? (
        <form className="account-form" onSubmit={(event) => void submit(event)}>
          <label className="field">{user?.email ? '新邮箱' : '邮箱地址'}
            <input className="input" type="email" autoComplete="email" value={email} maxLength={254} readOnly={sent}
              onChange={(event) => setEmail(event.target.value)} required />
          </label>
          {sent ? (
            <>
              <p className="account-notice" role="status">验证码请求已提交，有效期 10 分钟。请查看邮箱。</p>
              <label className="field">邮件验证码
                <input className="input" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{8}" maxLength={8}
                  value={code} onChange={(event) => setCode(event.target.value)} required />
              </label>
            </>
          ) : (
            <div className="field">
              <label htmlFor="bind-password">当前密码</label>
              <PasswordField id="bind-password" className="input" autoComplete="current-password" maxLength={128}
                value={password} onChange={(event) => setPassword(event.target.value)} required />
            </div>
          )}
          <div className="account-actions">
            {sent && <button type="button" className="btn btn-ghost" disabled={busy}
              onClick={() => { setSent(false); setCode('') }}>返回发送验证码</button>}
            <button className="btn btn-primary" disabled={busy}>{sent ? '验证并绑定' : '发送验证码'}</button>
          </div>
        </form>
      ) : <p className="account-notice">当前环境尚未配置邮件服务。</p>}
    </section>
  )
}
