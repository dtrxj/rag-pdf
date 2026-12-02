import { useState, type FormEvent } from 'react'
import { IconDoc, IconFileText, IconQuote } from '../components/icons'
import { PasswordField } from '../components/PasswordField'
import { USE_MOCK_BACKEND } from '../config'
import { passwordHint, validateConfirm, validatePassword, validateUsername } from '../lib/validate'
import { navigate } from '../router'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'

export function LoginPage({ registering }: { registering: boolean }) {
  const auth = useAuth()
  const { toast } = useToast()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [busy, setBusy] = useState(false)

  const start = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
      navigate(registering && auth.inviteRequired ? '/settings' : '/documents')
    } catch (error) {
      toast(error instanceof Error ? error.message : '请求失败，请重试', 'error')
    } finally {
      setBusy(false)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const error = validateUsername(username) ?? (registering
      ? validatePassword(password, auth.passwordMinimum) ?? validateConfirm(password, confirmation)
      : (!password ? '请输入密码' : null))
    if (error) {
      toast(error, 'error')
      return
    }
    void start(() => registering ? auth.register(username, password, inviteCode.trim()) : auth.login(username, password))
  }

  return (
    <div className="entry-page">
      <header className="entry-top">
        <span className="entry-symbol"><IconDoc size={21} /></span>
        <span className="entry-wordmark">页舟</span>
        <span className="entry-product">文档阅读与问答</span>
      </header>
      <main className="entry-main">
        <section className="entry-intro">
          <h1>边读 PDF，<br />边追问细节。</h1>
          <p>上传资料、追问细节，点击回答中的页码回到原文。</p>
          <div className="entry-example" aria-hidden="true">
            <div className="entry-paper">
              <div><IconFileText size={20} /> 阅读清单.pdf</div>
              <span /><span /><span className="entry-mark" /><span />
            </div>
            <div className="entry-reference"><IconQuote size={18} /> 查看原文 <span>第 3 页</span></div>
          </div>
        </section>
        <section className="entry-form-card">
          <h2>{registering ? auth.isGuest ? '保存游客工作区' : '创建账号' : '进入工作区'}</h2>
          {registering && auth.isGuest && <p className="account-notice">注册后会保留当前的文档、批注和问答记录。</p>}
          {registering && !auth.registrationOpen && (
            <p className="account-notice">暂未开放注册。<a href="#/login">返回登录</a></p>
          )}
          {!USE_MOCK_BACKEND && (!registering || auth.registrationOpen) && (
            <form onSubmit={submit} className="entry-form">
              <div className="field">
                <label className="field-label" htmlFor="username">用户名</label>
                <input id="username" className="input" autoComplete="username" maxLength={24}
                  value={username} onChange={(event) => setUsername(event.target.value)} placeholder="请输入用户名"
                  aria-describedby={registering ? 'username-rules' : undefined} required />
                {registering && <small id="username-rules">4–24 位英文字母、数字或下划线，注册后不可修改。</small>}
              </div>
              <div className="field">
                <label className="field-label" htmlFor="password">密码</label>
                <PasswordField id="password" className="input" maxLength={128}
                  autoComplete={registering ? 'new-password' : 'current-password'}
                  value={password} onChange={(event) => setPassword(event.target.value)}
                  placeholder="请输入密码" aria-describedby={registering ? 'password-rules' : undefined} required />
                {registering && <small id="password-rules">
                  {password && !validatePassword(password, auth.passwordMinimum) ? '密码符合要求' : passwordHint(auth.passwordMinimum)}
                </small>}
              </div>
              {registering && (
                <div className="field">
                  <label className="field-label" htmlFor="confirmation">确认密码</label>
                  <PasswordField id="confirmation" className="input" autoComplete="new-password" maxLength={128}
                    value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
                </div>
              )}
              {registering && auth.inviteRequired && (
                <div className="field">
                  <label className="field-label" htmlFor="invite-code">邀请码</label>
                  <input id="invite-code" className="input" value={inviteCode} maxLength={128}
                    onChange={(event) => setInviteCode(event.target.value)} required />
                </div>
              )}
              <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
                {busy ? '请稍候…' : registering ? '注册账号' : '登录'}
              </button>
              {(registering || auth.registrationOpen) && <button className="btn btn-ghost btn-block" type="button" disabled={busy}
                onClick={() => navigate(registering ? auth.isGuest ? '/settings' : '/login' : '/register')}>
                {registering ? auth.isGuest ? '返回个人中心' : '返回登录' : '注册账号'}
              </button>}
              {!registering && auth.emailEnabled && <a className="entry-recovery" href="#/reset-password">忘记密码</a>}
            </form>
          )}
          {auth.guestAllowed && !registering && (
            <button className="btn btn-secondary btn-block entry-guest" disabled={busy}
              onClick={() => void start(auth.loginAsGuest)}>以游客身份开始</button>
          )}
        </section>
      </main>
    </div>
  )
}

