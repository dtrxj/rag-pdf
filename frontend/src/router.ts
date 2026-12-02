// 轻量 hash 路由：无需额外依赖，兼容 nginx 静态托管。

import { useEffect, useState } from 'react'

/** 读取当前 hash 路径（不含 # 与查询串，恒以 / 开头）。 */
export function getHashPath(): string {
  const raw = window.location.hash.replace(/^#/, '')
  const q = raw.indexOf('?')
  const path = q >= 0 ? raw.slice(0, q) : raw
  if (!path) return '/'
  return path.startsWith('/') ? path : '/' + path
}

/** 读取当前 hash 查询串为键值对象。 */
export function getHashQuery(): Record<string, string> {
  const raw = window.location.hash.replace(/^#/, '')
  const q = raw.indexOf('?')
  if (q < 0) return {}
  const out: Record<string, string> = {}
  new URLSearchParams(raw.slice(q + 1)).forEach((v, k) => {
    out[k] = v
  })
  return out
}

/** 跳转到指定路径（形如 /documents、/reader/:id）。 */
export function navigate(to: string): void {
  window.location.hash = to
}

/** 订阅 hash 变化的 hook，返回当前路径。 */
export function useHashRoute(): string {
  const [path, setPath] = useState<string>(getHashPath)

  useEffect(() => {
    const onChange = () => setPath(getHashPath())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  return path
}

/** 订阅 hash 查询串的 hook。 */
export function useHashQuery(): Record<string, string> {
  const [query, setQuery] = useState<Record<string, string>>(getHashQuery)

  useEffect(() => {
    const onChange = () => setQuery(getHashQuery())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  return query
}

/**
 * 简单路径匹配：支持 `:param` 占位。
 * 返回匹配到的参数表；不匹配返回 null。
 */
export function matchPath(
  pattern: string,
  path: string,
): Record<string, string> | null {
  const patternSegs = pattern.split('/').filter(Boolean)
  const pathSegs = path.split('/').filter(Boolean)
  if (patternSegs.length !== pathSegs.length) return null

  const params: Record<string, string> = {}
  for (let i = 0; i < patternSegs.length; i++) {
    const p = patternSegs[i]
    const d = pathSegs[i]
    if (p.startsWith(':')) {
      params[p.slice(1)] = decodeURIComponent(d)
    } else if (p !== d) {
      return null
    }
  }
  return params
}
