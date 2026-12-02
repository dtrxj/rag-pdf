import { useState, type FormEvent } from 'react'
import { startPasswordReset, verifyPasswordReset } from '../api/auth'
import { PasswordField } from '../components/PasswordField'
import { passwordHint, validateConfirm, validatePassword } from '../lib/validate'
import { navigate } from '../router'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'

export function ResetPasswordPage() {
  const { emailEnabled, passwordMinimum } = useAuth()
  const { toast } = useToast()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const error = sent ? validatePassword(password, passwordMinimum) ?? validateConfirm(password, confirmation) : null
    if (error) return toast(error, 'error')
    setBusy(true)
    try {
      if (sent) {
        await verifyPasswordReset(email, code, password)
        toast('密码已重置，请重新登录', 'success')
        navigate('/login')
      } else {
        await startPasswordReset(email)
        setSent(true)
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '请求失败，请重试', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="reset-page">
      <section className="entry-form-card">
        <h1>重置密码</h1>
        {emailEnabled ? (
          <form className="entry-form" onSubmit={(event) => void submit(event)}>
            <label className="field">已绑定的邮箱
              <input className="input" type="email" autoComplete="email" maxLength={254} value={email}
                onChange={(event) => setEmail(event.target.value)} readOnly={sent} required />
            </label>
            {sent && (
              <>
                <p className="account-notice" role="status">如果此邮箱已绑定账号，你将收到一封验证码邮件。</p>
                <label className="field">邮件验证码
                  <input className="input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}"
                    maxLength={8} value={code} onChange={(event) => setCode(event.target.value)} required />
                </label>
                <div className="field">
                  <label htmlFor="reset-password">新密码</label>
                  <PasswordField id="reset-password" className="input" autoComplete="new-password" maxLength={128}
                    value={password} onChange={(event) => setPassword(event.target.value)} required />
                  <small>{passwordHint(passwordMinimum)}</small>
                </div>
                <div className="field">
                  <label htmlFor="reset-confirmation">确认新密码</label>
                  <PasswordField id="reset-confirmation" className="input" autoComplete="new-password" maxLength={128}
                    value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
                </div>
              </>
            )}
            <button className="btn btn-primary btn-block" disabled={busy}>
              {busy ? '请稍候…' : sent ? '更新密码' : '发送验证码'}
            </button>
            {sent && <button className="btn btn-ghost btn-block" type="button" disabled={busy}
              onClick={() => { setSent(false); setCode('') }}>返回发送验证码</button>}
          </form>
        ) : <p className="account-notice">当前环境尚未配置邮件服务。</p>}
        <a className="entry-recovery" href="#/login">返回登录</a>
      </section>
    </main>
  )
}
