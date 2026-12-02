// 通用 fetch 封装：统一拼接 API 前缀并解析后端 ErrorResponse。

export const API_BASE = import.meta.env.VITE_API_BASE ?? '/api'

export function requestHeaders(init?: HeadersInit, method = 'GET'): Headers {
  const headers = new Headers(init)
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())) headers.set('X-RAG-Request', '1')
  return headers
}

export async function apiRequest(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
    headers: requestHeaders(init?.headers, init?.method),
  })
  if (!res.ok) {
    let message = `请求失败 (${res.status})`
    try {
      const data = (await res.json()) as { message?: string; detail?: string }
      message = data.message ?? data.detail ?? message
    } catch {
      // 忽略无法解析的错误体
    }
    throw new Error(message)
  }
  return res
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiRequest(path, init)
  return response.json() as Promise<T>
}
