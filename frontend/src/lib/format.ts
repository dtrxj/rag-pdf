// 展示格式化工具。

/** 字节 → 可读体积（B / KB / MB / GB）。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes
  let i = -1
  do {
    value /= 1024
    i++
  } while (value >= 1024 && i < units.length - 1)
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[i]}`
}

/** ISO 时间 → 本地可读时间。 */
export function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`
}

/** 距离现在的相对时间（用于 7 天清理提示等）。 */
export function daysUntil(iso: string, days: number): number {
  const d = new Date(iso).getTime()
  if (Number.isNaN(d)) return days
  const expiry = d + days * 86400_000
  return Math.max(0, Math.ceil((expiry - Date.now()) / 86400_000))
}
