import { useEffect, useMemo, useRef, useState } from 'react'
import { documentPdfSource } from '../api/documents'
import { deleteQaSessions } from '../api/qa'
import { USE_MOCK_BACKEND } from '../config'
import { useDocuments } from '../store/documents'
import { useChat } from '../store/chat'
import { useToast } from '../store/toast'
import { askDocument } from '../lib/ask'
import type { HistoryTurn, Message } from '../types'
import { PdfViewer } from '../components/PdfViewer'
import type { PdfFileMode } from '../components/PdfFileDialog'
import { ChatPanel } from '../components/ChatPanel'
import { ReaderToolsPanel } from '../components/ReaderToolsPanel'
import { Modal } from '../components/ui/Modal'
import { EmptyState } from '../components/ui/EmptyState'
import { StatusTag } from '../components/ui/StatusTag'
import { IconDoc, IconGrid, IconSparkles } from '../components/icons'

function makeId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `m_${Date.now()}_${Math.random().toString(36).slice(2)}`
}

export function ReaderPage({
  docId,
  sessionId,
}: {
  docId: string
  sessionId?: string
}) {
  const { getById } = useDocuments()
  const {
    getSessions,
    getSession,
    createSession,
    appendMessage,
    updateMessage,
    deleteSession,
    getAnnotations,
    addAnnotation,
    deleteAnnotation,
  } = useChat()
  const { toast } = useToast()

  const doc = getById(docId)
  const loadedDocId = doc?.id
  const localPdfUrl = doc?.fileUrl
  const fileAvailable = doc?.fileAvailable
  const pdfSource = useMemo(() => {
    if (localPdfUrl) return localPdfUrl
    return loadedDocId && !USE_MOCK_BACKEND && fileAvailable !== false
      ? documentPdfSource(loadedDocId)
      : null
  }, [loadedDocId, localPdfUrl, fileAvailable])

  const [page, setPage] = useState(1)
  const [highlight, setHighlight] = useState<string | null>(null)
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const [streaming, setStreaming] = useState(false)
  const [streamingAnswer, setStreamingAnswer] = useState('')
  const [annotTarget, setAnnotTarget] = useState<{
    snippet: string
    page: number
  } | null>(null)
  const [annotNote, setAnnotNote] = useState('')
  const [showNavigator, setShowNavigator] = useState(false)
  const [showPanel, setShowPanel] = useState(true)
  const [fileTool, setFileTool] = useState<{ mode: PdfFileMode; documentId: string } | null>(null)
  const [annotationFocus, setAnnotationFocus] = useState(0)
  const streamToken = useRef(0)
  const abortRef = useRef<AbortController | null>(null)

  const docSessions = doc ? getSessions(doc.id) : []
  const session = currentSessionId ? getSession(currentSessionId) ?? null : null
  const annotations = useMemo(() => getAnnotations(docId), [docId, getAnnotations])
  const markedText = useMemo(() => annotations.filter((note) => note.page === page).map((note) => note.snippet), [annotations, page])

  // 切换文档时，优先选中 URL 指定的会话，否则选最近一个。
  useEffect(() => {
    setPage(1)
    setHighlight(null)
    setCurrentSessionId(null)
    setStreaming(false)
    setStreamingAnswer('')
    streamToken.current++
    abortRef.current?.abort()
    if (loadedDocId) {
      const list = getSessions(loadedDocId)
      const target = sessionId
        ? list.find((s) => s.id === sessionId)
        : undefined
      setCurrentSessionId(target?.id ?? list[0]?.id ?? null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, loadedDocId, sessionId])

  if (!doc) {
    return (
      <div className="page">
        <div className="card">
          <EmptyState icon={<IconDoc size={26} />} title="文档不存在">
            该文档可能已被删除
          </EmptyState>
        </div>
      </div>
    )
  }

  const onCitationClick = (p: number, snippet: string | null) => {
    if (p < 1 || (doc.page_count !== null && p > doc.page_count)) return
    setPage(p)
    setHighlight(snippet)
  }

  const ask = (question: string) => {
    let sid = currentSessionId
    if (!sid) {
      sid = createSession(doc.id).id
      setCurrentSessionId(sid)
    }

    // 多轮历史取自当前会话（在追加本轮问题之前）。
    const history: HistoryTurn[] = (session?.messages ?? [])
      .filter((message) => message.content.trim())
      .slice(-10)
      .map((message) => ({ role: message.role, content: message.content.slice(0, 3000) }))

    const userMsg: Message = {
      id: makeId(),
      role: 'user',
      content: question,
      citations: null,
      rejected: false,
      favorite: false,
      createdAt: new Date().toISOString(),
    }
    appendMessage(sid, userMsg)

    const token = ++streamToken.current
    const controller = new AbortController()
    abortRef.current = controller
    setStreaming(true)
    setStreamingAnswer('')

    let partial = ''
    const finish = (answer: string, citations: Message['citations'], rejected: boolean) => {
      if (answer) {
        appendMessage(sid, {
          id: makeId(),
          role: 'assistant',
          content: answer,
          citations,
          rejected,
          favorite: false,
          createdAt: new Date().toISOString(),
        })
      }
      partial = ''
      setStreaming(false)
      setStreamingAnswer('')
    }

    askDocument(
      doc.id,
      question,
      history,
      doc.page_count,
      {
        onChunk: (text) => {
          if (token === streamToken.current) {
            partial += text
            setStreamingAnswer(partial)
          }
        },
        onCitations: () => {},
        onDone: (answer, c, rejected) => {
          if (token !== streamToken.current) return
          finish(answer || partial, c, rejected)
        },
        onError: (msg) => {
          if (token !== streamToken.current) return
          const notice = partial ? `${msg}。已保留生成的内容。` : msg
          finish(partial, null, false)
          toast(notice, 'error')
        },
      },
      controller.signal,
      sid,
    )
  }

  const stop = () => {
    abortRef.current?.abort()
    const partial = streamingAnswer
    streamToken.current++
    setStreaming(false)
    setStreamingAnswer('')
    // 保留已生成的部分为助手消息（无引用）。
    if (partial && currentSessionId) {
      appendMessage(currentSessionId, {
        id: makeId(),
        role: 'assistant',
        content: partial,
        citations: null,
        rejected: false,
        favorite: false,
        createdAt: new Date().toISOString(),
      })
    }
  }

  const saveAnnotation = () => {
    if (!annotTarget || (!annotTarget.snippet && !annotNote.trim())) return
    addAnnotation({
      documentId: doc.id,
      page: annotTarget.page,
      snippet: annotTarget.snippet,
      note: annotNote.trim(),
    })
    toast('批注已保存', 'success')
    setAnnotTarget(null)
    setAnnotNote('')
    setShowPanel(true)
    setAnnotationFocus((current) => current + 1)
  }

  const missingPdfMessage = fileAvailable === false ? doc.error ?? undefined : undefined

  return (
    <div className={showPanel ? 'reader-layout' : 'reader-layout reader-panel-closed'}>
      <header className="reader-toolbar">
        <div className="reader-doc-heading">
          <a href="#/documents">我的文档</a>
          <h1 title={doc.filename}>{doc.filename}</h1>
          <StatusTag status={doc.status} />
        </div>
        <div className="reader-toolbar-actions">
          {!USE_MOCK_BACKEND && (
            <>
              <button className="btn btn-secondary btn-sm" disabled={!pdfSource}
                onClick={() => setFileTool({ mode: 'convert', documentId: doc.id })}>转换导出</button>
              <button className="btn btn-secondary btn-sm" disabled={!pdfSource}
                onClick={() => setFileTool({ mode: 'edit', documentId: doc.id })}>编辑 PDF</button>
            </>
          )}
          <button className="btn btn-secondary btn-sm" aria-pressed={showNavigator} onClick={() => setShowNavigator(!showNavigator)}>
            <IconGrid size={16} />页面与查找
          </button>
          <button className="btn btn-secondary btn-sm" aria-pressed={showPanel} onClick={() => setShowPanel(!showPanel)}>
            <IconSparkles size={16} />智能面板
          </button>
        </div>
      </header>
      <div className="reader-left">
        <PdfViewer
          key={doc.id}
          src={pdfSource}
          emptyMessage={missingPdfMessage}
          page={page}
          highlightText={highlight}
          markedText={markedText}
          showNavigator={showNavigator}
          fileTools={fileTool?.documentId === doc.id && pdfSource
            ? { mode: fileTool.mode, docId: doc.id, filename: doc.filename, onClose: () => setFileTool(null) }
            : undefined}
          onPageChange={(number, snippet) => onCitationClick(number, snippet ?? null)}
          onSelectText={(snippet, p) => {
            setAnnotTarget({ snippet, page: p })
            setAnnotNote('')
          }}
        />
      </div>

      <div className="reader-right" hidden={!showPanel}>
        <ReaderToolsPanel
          key={doc.id}
          doc={doc}
          page={page}
          asking={streaming}
          showAnnotations={annotationFocus}
          annotations={annotations}
          onSelectPage={onCitationClick}
          onAddNote={() => { setAnnotTarget({ snippet: '', page }); setAnnotNote('') }}
          onDeleteNote={deleteAnnotation}
        >
        <ChatPanel
          status={doc.status}
          unavailableMessage={missingPdfMessage}
          session={session}
          sessions={docSessions}
          streaming={streaming}
          streamingAnswer={streamingAnswer}
          onAsk={ask}
          onStop={stop}
          onNewSession={() => {
            const s = createSession(doc.id)
            setCurrentSessionId(s.id)
          }}
          onSwitchSession={(id) => {
            abortRef.current?.abort()
            streamToken.current++
            setStreaming(false)
            setStreamingAnswer('')
            setCurrentSessionId(id)
          }}
          onDeleteSession={(id) => {
            if (!window.confirm('确认删除该会话及其关联的服务端记录？')) return
            if (streaming && currentSessionId === id) stop()
            void deleteSession(id).then(() => {
              setCurrentSessionId((current) => current === id
                ? getSessions(doc.id).find((item) => item.id !== id)?.id ?? null : current)
            }).catch((error: unknown) => toast(error instanceof Error ? error.message : '删除失败，请重试', 'error'))
          }}
          onClearLegacy={USE_MOCK_BACKEND ? undefined : () => {
            if (!window.confirm('删除当前 PDF 的全部旧版服务端问答？这些记录是在加入会话关联前生成的。')) return
            void deleteQaSessions([{ document_id: doc.id, session_id: null }])
              .then(() => toast('已清理旧版服务端问答', 'success'))
              .catch((error: unknown) => toast(error instanceof Error ? error.message : '删除失败，请重试', 'error'))
          }}
          onCitationClick={onCitationClick}
          onToggleFavorite={(messageId) => {
            if (session) {
              const msg = session.messages.find((m) => m.id === messageId)
              if (msg) updateMessage(session.id, messageId, { favorite: !msg.favorite })
            }
          }}
        />
        </ReaderToolsPanel>
      </div>

      {/* 添加批注弹窗 */}
      {annotTarget && (
        <Modal
          title={`添加批注 · 第 ${annotTarget.page} 页`}
          onClose={() => setAnnotTarget(null)}
          footer={
            <>
              <button className="btn btn-secondary" onClick={() => setAnnotTarget(null)}>
                取消
              </button>
              <button className="btn btn-primary" disabled={!annotTarget.snippet && !annotNote.trim()} onClick={saveAnnotation}>
                保存批注
              </button>
            </>
          }
        >
          {annotTarget.snippet && <div className="field">
            <label className="field-label">选中文本</label>
            <div
              style={{
                padding: '10px 12px',
                background: 'var(--surface-3)',
                borderRadius: 'var(--radius-sm)',
                fontSize: 13,
                color: 'var(--text-soft)',
                maxHeight: 120,
                overflow: 'auto',
              }}
            >
              {annotTarget.snippet}
            </div>
          </div>}
          <div className="field" style={{ marginTop: 12 }}>
            <label className="field-label">批注内容</label>
            <textarea
              className="textarea"
              value={annotNote}
              placeholder="记录你的想法…"
              onChange={(e) => setAnnotNote(e.target.value)}
              autoFocus
            />
          </div>
        </Modal>
      )}

    </div>
  )
}
