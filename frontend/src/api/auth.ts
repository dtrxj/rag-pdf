import { apiFetch } from './client'
import type { User } from '../types'

export function authPost<T>(path: string, body?: object, method = 'POST') {
  return apiFetch<T>(`/auth${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
}

export const saveProfile = (displayName: string, bio: string) =>
  authPost<User>('/profile', { displayName, bio }, 'PATCH')

export function uploadAvatar(file: File) {
  const body = new FormData()
  body.set('file', file)
  return apiFetch<User>('/auth/avatar', { method: 'POST', body })
}

export const startEmailBinding = (email: string, password: string) =>
  authPost('/email/bind/start', { email, password })
export const verifyEmailBinding = (email: string, code: string) =>
  authPost<User>('/email/bind/verify', { email, code })
export const startPasswordReset = (email: string) => authPost('/email/reset/start', { email })
export const verifyPasswordReset = (email: string, code: string, newPassword: string) =>
  authPost('/email/reset/verify', { email, code, new_password: newPassword })
