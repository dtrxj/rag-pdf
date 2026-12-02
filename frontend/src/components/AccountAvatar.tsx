import { API_BASE } from '../api/client'
import type { User } from '../types'

export function AccountAvatar({ user }: { user: User }) {
  const initial = [...(user.displayName || user.username)][0]?.toUpperCase()
  return user.avatarVersion ? (
    <img className="account-avatar" src={`${API_BASE}/auth/avatar?v=${encodeURIComponent(user.avatarVersion)}`} alt="" />
  ) : <span className="account-avatar" aria-hidden="true">{initial}</span>
}
