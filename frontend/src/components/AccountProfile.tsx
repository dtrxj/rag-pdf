import { useState, type FormEvent } from 'react'
import { saveProfile, uploadAvatar } from '../api/auth'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'
import type { User } from '../types'
import { AccountAvatar } from './AccountAvatar'

export function AccountProfile({ user }: { user: User }) {
  const { updateProfile } = useAuth()
  const { toast } = useToast()
  const [name, setName] = useState(user.displayName || user.username)
  const [bio, setBio] = useState(user.bio || '')
  const [busy, setBusy] = useState(false)
  const dirty = name !== (user.displayName || user.username) || bio !== (user.bio || '')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      const updated = await saveProfile(name.trim(), bio.trim())
      updateProfile(updated)
      setName(updated.displayName || user.username)
      setBio(updated.bio || '')
      toast('个人资料已保存', 'success')
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存失败，请重试', 'error')
    } finally {
      setBusy(false)
    }
  }

  const changeAvatar = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) return toast('头像大小不能超过 2 MB', 'error')
    setBusy(true)
    try {
      updateProfile(await uploadAvatar(file))
      toast('头像已更新', 'success')
    } catch (error) {
      toast(error instanceof Error ? error.message : '上传失败，请重试', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card settings-section account-section">
      <h2 className="settings-section-title">个人资料</h2>
      <div className="profile-avatar-row">
        <AccountAvatar user={user} />
        <div className="field">
          <label className="field-label" htmlFor="profile-avatar">更换头像</label>
          <input id="profile-avatar" className="avatar-input" type="file" accept="image/png,image/jpeg" disabled={busy}
            aria-describedby="avatar-rules" onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void changeAvatar(file)
            }} />
          <small id="avatar-rules">静态 PNG 或 JPEG，最多 2 MB，边长不超过 2048 像素。上传时移除元数据。</small>
        </div>
      </div>
      <form className="account-form" onSubmit={(event) => void submit(event)}>
        <label className="field">昵称
          <input className="input" maxLength={32} value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="field">个人简介
          <textarea className="input" rows={4} maxLength={200} value={bio} onChange={(event) => setBio(event.target.value)} />
          <small className="profile-length">{bio.length} / 200</small>
        </label>
        <div className="account-actions">
          <button className="btn btn-ghost" type="button" disabled={busy || !dirty}
            onClick={() => { setName(user.displayName || user.username); setBio(user.bio || '') }}>取消修改</button>
          <button className="btn btn-primary" disabled={busy || !dirty || !name.trim()}>保存资料</button>
        </div>
      </form>
    </section>
  )
}
