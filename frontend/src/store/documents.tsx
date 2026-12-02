// 文档仓库上下文。
// - PDF 二进制存 IndexedDB（按 document_id），供刷新后恢复预览。
// - USE_MOCK_BACKEND=false（真实后端）：
//     · 列表来自 GET /documents，状态来自 GET /documents/{id} 轮询；
//     · 删除 / 重新索引走真实接口；size 从本地 blob 推导。
// - USE_MOCK_BACKEND=true（本地 mock）：元数据存 localStorage，解析状态本地模拟。

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { DocEntry } from '../types'
import { blobDelete, blobGet, blobPut, lsGet, lsSet } from '../lib/storage'
import {
  deleteDocument,
  getDocument,
  listDocuments,
  reindexDocument,
  uploadDocument,
  type BackendDocument,
} from '../api/documents'
import { USE_MOCK_BACKEND } from '../config'

type DocMeta = Omit<DocEntry, 'fileUrl'>

interface DocumentsApi {
  docs: DocEntry[]
  uploading: boolean
  upload: (file: File) => Promise<DocEntry | null>
  getById: (id: string) => DocEntry | undefined
  deleteDoc: (id: string) => Promise<void>
  reindex: (id: string) => Promise<void>
  clearAll: () => Promise<void>
  storageUsed: number
}

const DocumentsContext = createContext<DocumentsApi | null>(null)

export function useDocuments(): DocumentsApi {
  const ctx = useContext(DocumentsContext)
  if (!ctx) throw new Error('useDocuments must be used within DocumentsProvider')
  return ctx
}

const DOCS_KEY = 'documents'

function makeId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `d_${Date.now()}_${Math.random().toString(36).slice(2)}`
}

function stripFileUrl(d: DocEntry): DocMeta {
  const { fileUrl: _fu, ...meta } = d
  return meta
}

// mock：是否「有提示」。
function hasWarning(filename: string): boolean {
  let sum = 0
  for (let i = 0; i < filename.length; i++) sum += filename.charCodeAt(i)
  return sum % 5 === 0
}

// mock：模拟解析出的页数。
function mockPageCount(filename: string): number {
  let sum = 0
  for (let i = 0; i < filename.length; i++) sum += filename.charCodeAt(i)
  return 4 + (sum % 37)
}

function documentStatus(doc: BackendDocument): Pick<DocEntry, 'status' | 'error' | 'page_count' | 'fileAvailable'> {
  return {
    status: doc.file_available === false ? 'failed' : doc.status,
    error: doc.file_available === false ? '服务器上找不到 PDF 原件，请重新上传。' : doc.error,
    page_count: doc.page_count,
    fileAvailable: doc.file_available,
  }
}

/** 线上文件由阅读器按权限从服务端加载。 */
async function hydrateReal(): Promise<DocEntry[]> {
  const backendDocs = await listDocuments()
  return backendDocs.map((b) => ({
    id: b.id,
    filename: b.filename,
    size: b.size_bytes,
    ...documentStatus(b),
    warning: null,
    fileUrl: null,
    created_at: b.created_at,
  }))
}

export function DocumentsProvider({ children, scope }: { children: ReactNode; scope?: string }) {
  const storageKey = scope ? `${DOCS_KEY}:${scope}` : DOCS_KEY
  const [docs, setDocs] = useState<DocEntry[]>(() =>
    USE_MOCK_BACKEND
      ? lsGet<DocMeta[]>(storageKey, []).map((m) => ({ ...m, fileUrl: null }))
      : [],
  )
  const [uploading, setUploading] = useState(false)
  const timers = useRef<Map<string, number[]>>(new Map())
  const mounted = useRef(false)

  const persist = (docs: DocEntry[]) => {
    if (USE_MOCK_BACKEND) lsSet(storageKey, docs.map(stripFileUrl))
  }

  const patch = (id: string, part: Partial<DocEntry>) => {
    setDocs((prev) => {
      const next = prev.map((d) => (d.id === id ? { ...d, ...part } : d))
      persist(next)
      return next
    })
  }

  const addTimer = (id: string, t: number) => {
    if (!mounted.current) {
      window.clearTimeout(t)
      return
    }
    const list = timers.current.get(id) ?? []
    list.push(t)
    timers.current.set(id, list)
  }

  const clearTimer = (id: string) => {
    const list = timers.current.get(id)
    if (list) {
      list.forEach((t) => window.clearTimeout(t))
      timers.current.delete(id)
    }
  }

  // mock：解析完成。
  const finishParseMock = (id: string, filename: string) => {
    const warning = hasWarning(filename)
    patch(id, {
      status: warning ? 'warning' : 'ready',
      page_count: mockPageCount(filename),
      warning: warning ? '部分页面为扫描件，无法提取文字' : null,
      error: null,
    })
  }

  // 真实后端：轮询解析状态直到 ready / failed。
  const pollStatus = (id: string) => {
    if (!mounted.current) return
    void (async () => {
      try {
        const d = await getDocument(id)
        patch(id, {
          ...documentStatus(d),
          warning: null,
        })
        if (d.status === 'uploading' || d.status === 'parsing') {
          addTimer(id, window.setTimeout(() => pollStatus(id), 1500))
        }
      } catch {
        addTimer(id, window.setTimeout(() => pollStatus(id), 2500))
      }
    })()
  }

  const startProgress = (id: string, filename: string) => {
    if (USE_MOCK_BACKEND) {
      addTimer(
        id,
        window.setTimeout(() => patch(id, { status: 'parsing' }), 700),
      )
      addTimer(
        id,
        window.setTimeout(() => finishParseMock(id, filename), 2600),
      )
    } else {
      pollStatus(id)
    }
  }

  const upload = async (file: File): Promise<DocEntry | null> => {
    if (!file.name.toLowerCase().endsWith('.pdf')) return null
    setUploading(true)
    try {
      let id: string
      if (USE_MOCK_BACKEND) {
        id = makeId()
      } else {
        const res = await uploadDocument(file)
        id = res.document_id
      }

      const fileUrl = USE_MOCK_BACKEND ? URL.createObjectURL(file) : null
      const entry: DocEntry = {
        id,
        filename: file.name,
        size: file.size,
        page_count: null,
        status: 'uploading',
        error: null,
        warning: null,
        fileUrl,
        created_at: new Date().toISOString(),
      }
      setDocs((prev) => {
        const next = [entry, ...prev]
        persist(next)
        return next
      })
      if (USE_MOCK_BACKEND) await blobPut(id, file)
      startProgress(id, file.name)
      return entry
    } finally {
      setUploading(false)
    }
  }

  const getById = (id: string) => docs.find((d) => d.id === id)

  const deleteDoc = async (id: string) => {
    if (!USE_MOCK_BACKEND) {
      await deleteDocument(id)
    }
    clearTimer(id)
    setDocs((prev) => {
      const next = prev.filter((d) => d.id !== id)
      persist(next)
      return next
    })
    if (USE_MOCK_BACKEND) await blobDelete(id).catch(() => undefined)
  }

  const reindex = async (id: string) => {
    const d = docs.find((x) => x.id === id)
    if (!d) return
    clearTimer(id)
    if (USE_MOCK_BACKEND) {
      patch(id, { status: 'parsing', error: null, warning: null })
      addTimer(id, window.setTimeout(() => finishParseMock(id, d.filename), 1800))
    } else {
      await reindexDocument(id)
      patch(id, {
        status: 'uploading',
        page_count: null,
        error: null,
        warning: null,
      })
      pollStatus(id)
    }
  }

  const clearAll = async () => {
    let failed = 0
    for (const doc of docs) {
      try {
        await deleteDoc(doc.id)
      } catch {
        failed += 1
      }
    }
    if (failed) throw new Error(`有 ${failed} 份文档未删除，请重试。`)
  }

  const storageUsed = docs.reduce((sum, d) => sum + (d.size || 0), 0)

  // 挂载：真实后端下拉取列表 + 续轮询；mock 下恢复本地预览。
  useEffect(() => {
    let cancelled = false
    mounted.current = true

    if (USE_MOCK_BACKEND) {
      docs.forEach((d) => {
        if (d.fileUrl) return
        void blobGet(d.id)
          .then((blob) => {
            if (cancelled || !blob) return
            const url = URL.createObjectURL(blob)
            setDocs((prev) =>
              prev.map((x) => (x.id === d.id ? { ...x, fileUrl: url } : x)),
            )
          })
          .catch(() => undefined)
      })
    } else {
      void hydrateReal()
        .then((entries) => {
          if (cancelled) return
          // 合并：保留 hydration 期间新上传、尚未包含在快照里的本地文档。
          setDocs((prev) => {
            const ids = new Set(entries.map((e) => e.id))
            const localOnly = prev.filter((d) => !ids.has(d.id))
            return [...localOnly, ...entries]
          })
          entries.forEach((d) => {
            if (d.status === 'uploading' || d.status === 'parsing') {
              pollStatus(d.id)
            }
          })
        })
        .catch(() => {
          // 后端不可达：保持空列表，登录后上传时再重试。
        })
    }

    return () => {
      cancelled = true
      mounted.current = false
      timers.current.forEach((_, id) => clearTimer(id))
    }
    // 仅在挂载时执行一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const api: DocumentsApi = {
    docs,
    uploading,
    upload,
    getById,
    deleteDoc,
    reindex,
    clearAll,
    storageUsed,
  }

  return (
    <DocumentsContext.Provider value={api}>{children}</DocumentsContext.Provider>
  )
}
