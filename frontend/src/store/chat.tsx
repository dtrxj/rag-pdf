// 会话 / 消息 / 批注仓库上下文（前端 mock）。
// 会话与文档绑定，文档之间对话隔离；数据持久化到 localStorage。

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Annotation, Message, Session } from '../types'
import { lsGet, lsSet } from '../lib/storage'
import { deleteQaSessions } from '../api/qa'
import { USE_MOCK_BACKEND } from '../config'

interface ChatApi {
  sessions: Session[]
  annotations: Annotation[]
  getSessions: (docId: string) => Session[]
  getSession: (id: string) => Session | undefined
  createSession: (docId: string) => Session
  deleteSession: (id: string) => Promise<void>
  deleteSessions: (ids: string[]) => Promise<void>
  appendMessage: (sessionId: string, msg: Message) => void
  updateMessage: (sessionId: string, msgId: string, patch: Partial<Message>) => void
  getAnnotations: (docId: string) => Annotation[]
  addAnnotation: (a: Omit<Annotation, 'id' | 'createdAt'>) => void
  deleteAnnotation: (id: string) => void
  clearAll: () => void
}

const ChatContext = createContext<ChatApi | null>(null)

export function useChat(): ChatApi {
  const ctx = useContext(ChatContext)
  if (!ctx) throw new Error('useChat must be used within ChatProvider')
  return ctx
}

const SESSIONS_KEY = 'sessions'
const ANNOTATIONS_KEY = 'annotations'

function makeId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `c_${Date.now()}_${Math.random().toString(36).slice(2)}`
}

export function ChatProvider({ children, scope }: { children: ReactNode; scope?: string }) {
  const sessionsKey = scope ? `${SESSIONS_KEY}:${scope}` : SESSIONS_KEY
  const annotationsKey = scope ? `${ANNOTATIONS_KEY}:${scope}` : ANNOTATIONS_KEY
  const [sessions, setSessions] = useState<Session[]>(() =>
    lsGet<Session[]>(sessionsKey, []),
  )
  const [annotations, setAnnotations] = useState<Annotation[]>(() =>
    lsGet<Annotation[]>(annotationsKey, []),
  )

  useEffect(() => {
    lsSet(sessionsKey, sessions)
  }, [sessionsKey, sessions])

  const commitAnnotations = useCallback((next: Annotation[]) => {
    setAnnotations(next)
    lsSet(annotationsKey, next)
  }, [annotationsKey])

  const getSessions = useCallback(
    (docId: string) =>
      sessions
        .filter((s) => s.documentId === docId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [sessions],
  )

  const getSession = useCallback(
    (id: string) => sessions.find((s) => s.id === id),
    [sessions],
  )

  const createSession = useCallback(
    (docId: string): Session => {
      const s: Session = {
        id: makeId(),
        documentId: docId,
        title: '新会话',
        createdAt: new Date().toISOString(),
        messages: [],
      }
      setSessions((current) => [...current, s])
      return s
    },
    [],
  )

  const deleteSessions = useCallback(async (ids: string[]) => {
    const set = new Set(ids)
    const selected = sessions.filter((session) => set.has(session.id))
    for (let offset = 0; offset < selected.length; offset += 100) {
      const batch = selected.slice(offset, offset + 100)
      if (!USE_MOCK_BACKEND) await deleteQaSessions(batch.map((session) => ({
        document_id: session.documentId, session_id: session.id,
      })))
      const removed = new Set(batch.map((session) => session.id))
      setSessions((current) => current.filter((session) => !removed.has(session.id)))
    }
  }, [sessions])
  const deleteSession = useCallback((id: string) => deleteSessions([id]), [deleteSessions])

  const appendMessage = useCallback(
    (sessionId: string, msg: Message) => {
      setSessions((current) =>
        current.map((s) => {
          if (s.id !== sessionId) return s
          // 首个用户问题自动作为会话标题。
          const title =
            s.messages.length === 0 && msg.role === 'user'
              ? msg.content.slice(0, 24) || '新会话'
              : s.title
          return { ...s, title, messages: [...s.messages, msg] }
        }),
      )
    },
    [],
  )

  const updateMessage = useCallback(
    (sessionId: string, msgId: string, patch: Partial<Message>) => {
      setSessions((current) =>
        current.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === msgId ? { ...m, ...patch } : m,
                ),
              }
            : s,
        ),
      )
    },
    [],
  )

  const getAnnotations = useCallback(
    (docId: string) =>
      annotations
        .filter((a) => a.documentId === docId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [annotations],
  )

  const addAnnotation = useCallback(
    (a: Omit<Annotation, 'id' | 'createdAt'>) => {
      const full: Annotation = {
        ...a,
        id: makeId(),
        createdAt: new Date().toISOString(),
      }
      commitAnnotations([full, ...annotations])
    },
    [annotations, commitAnnotations],
  )

  const deleteAnnotation = useCallback(
    (id: string) => {
      commitAnnotations(annotations.filter((a) => a.id !== id))
    },
    [annotations, commitAnnotations],
  )

  const clearAll = useCallback(() => {
    setSessions([])
    commitAnnotations([])
  }, [commitAnnotations])

  const api = useMemo<ChatApi>(
    () => ({
      sessions,
      annotations,
      getSessions,
      getSession,
      createSession,
      deleteSession,
      deleteSessions,
      appendMessage,
      updateMessage,
      getAnnotations,
      addAnnotation,
      deleteAnnotation,
      clearAll,
    }),
    [
      sessions,
      annotations,
      getSessions,
      getSession,
      createSession,
      deleteSession,
      deleteSessions,
      appendMessage,
      updateMessage,
      getAnnotations,
      addAnnotation,
      deleteAnnotation,
      clearAll,
    ],
  )

  return <ChatContext.Provider value={api}>{children}</ChatContext.Provider>
}
