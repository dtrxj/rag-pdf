// 文档状态 → 展示文案 / 标签样式 / 筛选分类。

import type { DocStatus } from '../types'

export const STATUS_LABEL: Record<DocStatus, string> = {
  uploading: '上传中',
  parsing: '处理中',
  ready: '可阅读',
  failed: '失败',
  warning: '有提示',
  cleaning: '清理中',
  clean_failed: '清理失败',
}

/** 状态 → 标签 class。 */
export function statusClass(status: DocStatus): string {
  switch (status) {
    case 'ready':
      return 'tag-ready'
    case 'uploading':
    case 'parsing':
      return 'tag-processing'
    case 'failed':
      return 'tag-failed'
    case 'warning':
      return 'tag-warning'
    case 'cleaning':
    case 'clean_failed':
      return 'tag-cleaning'
    default:
      return ''
  }
}

export type FilterKey =
  | 'all'
  | 'ready'
  | 'processing'
  | 'warning'
  | 'failed'
  | 'cleaning'

export interface FilterDef {
  key: FilterKey
  label: string
  match: (s: DocStatus) => boolean
}

export const FILTERS: FilterDef[] = [
  { key: 'all', label: '全部', match: () => true },
  { key: 'ready', label: '可阅读', match: (s) => s === 'ready' },
  {
    key: 'processing',
    label: '处理中',
    match: (s) => s === 'uploading' || s === 'parsing',
  },
  { key: 'warning', label: '有提示', match: (s) => s === 'warning' },
  { key: 'failed', label: '失败', match: (s) => s === 'failed' },
  { key: 'cleaning', label: '清理中', match: (s) => s === 'cleaning' },
]
