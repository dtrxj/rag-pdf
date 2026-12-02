import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { apiFetch } from '../api/client'
import { authPost } from '../api/auth'
import { USE_MOCK_BACKEND } from '../config'
import { lsRemove } from '../lib/storage'
import type { User } from '../types'

interface AuthState {
  user: User | null
  guest_allowed: boolean
  password_minimum: number
  email_enabled: boolean
  registration_open: boolean
  invite_required: boolean
}

interface AuthApi {
  user: User | null
  isGuest: boolean
  initialized: boolean
  guestAllowed: boolean
  passwordMinimum: number
  emailEnabled: boolean
  registrationOpen: boolean
  inviteRequired: boolean
  updateProfile: (profile: User) => void
  login: (username: string, password: string) => Promise<void>
  register: (username: string, password: string, inviteCode: string) => Promise<void>
  loginAsGuest: () => Promise<void>
  logout: () => Promise<void>
  changePassword: (oldPassword: string, newPassword: string) => Promise<void>
}

const AuthContext = createContext<AuthApi | null>(null)

export function useAuth(): AuthApi {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    user: null, guest_allowed: USE_MOCK_BACKEND, password_minimum: 6, email_enabled: false,
    registration_open: false, invite_required: false,
  })
  const [initialized, setInitialized] = useState(USE_MOCK_BACKEND)

  useEffect(() => {
    lsRemove('modelConfig')
    lsRemove('users')
    lsRemove('currentUserId')
    if (USE_MOCK_BACKEND) return
    const controller = new AbortController()
    void apiFetch<AuthState>('/auth/me', { signal: controller.signal })
      .then(setState)
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setInitialized(true)
      })
    return () => controller.abort()
  }, [])

  const updateUser = (user: User | null) => setState((current) => ({ ...current, user }))
  const authorize = async (path: string, username: string, password: string) => {
    updateUser(await authPost<User>(path, { username, password }))
  }

  return (
    <AuthContext.Provider value={{
      user: state.user,
      isGuest: state.user?.isGuest ?? false,
      initialized,
      guestAllowed: state.guest_allowed,
      passwordMinimum: state.password_minimum,
      emailEnabled: state.email_enabled,
      registrationOpen: state.registration_open,
      inviteRequired: state.invite_required,
      updateProfile: (profile) => setState((current) =>
        current.user?.id === profile.id ? { ...current, user: profile } : current),
      login: (username, password) => authorize('/login', username, password),
      register: async (username, password, inviteCode) => {
        updateUser(await authPost<User>('/register', {
          username, password, invite_code: inviteCode, upgrade_guest: state.user?.isGuest ?? false,
        }))
      },
      loginAsGuest: async () => {
        const user = USE_MOCK_BACKEND
          ? { id: 'offline', username: '游客', isGuest: true, createdAt: new Date().toISOString() }
          : await authPost<User>('/guest')
        updateUser(user)
      },
      logout: async () => {
        if (!USE_MOCK_BACKEND) await authPost('/logout')
        updateUser(null)
      },
      changePassword: async (oldPassword, newPassword) => {
        await authPost('/password', { old_password: oldPassword, new_password: newPassword })
      },
    }}>
      {children}
    </AuthContext.Provider>
  )
}

