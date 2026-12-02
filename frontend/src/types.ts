// 前端全局类型定义。
// 说明：后端原始状态仅 uploading / parsing / ready / failed；
// 规范新增「有提示 / 清理中 / 清理失败」为前端扩展状态（后端就绪前由 mock 驱动）。

export type BackendStatus = 'uploading' | 'parsing' | 'ready' | 'failed'

export type DocStatus =
  | BackendStatus
  | 'warning' // 有提示：解析成功但部分页面无法提取文字
  | 'cleaning' // 清理中：后台清理文件/向量/会话
  | 'clean_failed' // 清理失败：需展示提示

// 后端状态 → 前端状态映射（保留后端原始值，扩展状态仅由 mock 产生）。
export interface DocumentMeta {
  id: string
  filename: string
  status: DocStatus
  page_count: number | null
  error: string | null
  warning: string | null
  created_at: string
}

// 前端文档条目：除后端元数据外，额外携带本地预览所需的文件信息与体积。
export interface DocEntry extends DocumentMeta {
  size: number // 字节
  fileUrl: string | null // PDF 预览 object URL（会话内 / IndexedDB 恢复后有效）
  fileAvailable?: boolean // 后端有可用于预览的 PDF 原件
}

export interface Citation {
  page: number
  chunk_id: string
  snippet: string | null
}

export interface HistoryTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface QaRecord {
  id: string
  document_id: string
  question: string
  answer: string
  citations: Citation[] | null
  rejected: boolean
  created_at: string
}

// ---------------------------------------------------------------------------
// 用户与权限
// ---------------------------------------------------------------------------

export interface User {
  id: string
  username: string
  isGuest: boolean
  createdAt: string
  displayName?: string | null
  bio?: string
  email?: string | null
  avatarVersion?: string | null
}


// ---------------------------------------------------------------------------
// 会话 / 消息 / 批注
// ---------------------------------------------------------------------------

export interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  citations: Citation[] | null
  rejected: boolean
  favorite: boolean
  createdAt: string
}

export interface Session {
  id: string
  documentId: string
  title: string
  createdAt: string
  messages: Message[]
}

export interface Annotation {
  id: string
  documentId: string
  page: number
  snippet: string
  note: string
  createdAt: string
}

// ---------------------------------------------------------------------------
// 模型配置 / 配额
// ---------------------------------------------------------------------------

export interface Quota {
  fileCount: number
  fileLimit: number
  storageUsed: number // 字节
  storageLimit: number // 字节
}

// ---------------------------------------------------------------------------
// SSE 事件（按 type 分流）
// ---------------------------------------------------------------------------

export type SseEvent =
  | { type: 'meta'; document_id: string; rejected_hint: boolean }
  | { type: 'chunk'; text: string }
  | { type: 'citation'; citations: Citation[] }
  | { type: 'done'; answer: string; citations: Citation[]; rejected: boolean }
  | { type: 'error'; message: string }
