import { useEffect, useRef, useState, type ReactNode } from 'react'
import { getReaderInsight, type InsightKind, type ReaderInsight, type TranslationLanguage } from '../api/documents'
import { USE_MOCK_BACKEND } from '../config'
import { formatBytes } from '../lib/format'
import type { Annotation, DocEntry } from '../types'
import { CitationBadges } from './CitationBadge'
import { IconBookmark, IconPlus, IconSparkles, IconTrash } from './icons'
import { MindMapDiagram } from './MindMapDiagram'
import { EmptyState } from './ui/EmptyState'
import { StatusTag } from './ui/StatusTag'

const TAB_LABELS = { overview: '概览', chat: '问答', translation: '翻译', mindmap: '思维导图', annotations: '注释' } as const
type Tab = keyof typeof TAB_LABELS
const LANGUAGES = { en: '英语', zh: '简体中文', ja: '日语' } as const

interface Props {
  doc: DocEntry
  page: number
  showAnnotations: number
  annotations: Annotation[]
  asking: boolean
  onSelectPage: (page: number, snippet: string | null) => void
  onAddNote: () => void
  onDeleteNote: (id: string) => void
  children: ReactNode
}

export function ReaderToolsPanel({ doc, page, showAnnotations, annotations, asking,
  onSelectPage, onAddNote, onDeleteNote, children }: Props) {
  const [tab, setTab] = useState<Tab>('chat')
  const [language, setLanguage] = useState<TranslationLanguage>('en')
  const [results, setResults] = useState<Record<string, ReaderInsight>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => { if (showAnnotations) setTab('annotations') }, [showAnnotations])

  const activeKey = tab === 'translation' ? `${tab}:${page}:${language}` : tab
  const result = results[activeKey]
  const error = errors[activeKey]
  const isReady = doc.status === 'ready'
  const canGenerate = isReady && !USE_MOCK_BACKEND && !pending && !asking

  const generate = async (kind: InsightKind) => {
    if (!canGenerate || request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(activeKey)
    setErrors((current) => ({ ...current, [activeKey]: '' }))
    try {
      const insight = await getReaderInsight(doc.id, kind === 'translation' ? { kind, page, language } : { kind }, controller.signal)
      setResults((current) => ({ ...current, [activeKey]: insight }))
    } catch (cause) {
      if (!controller.signal.aborted) setErrors((current) => ({ ...current, [activeKey]: cause instanceof Error ? cause.message : '生成失败，请重试' }))
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setPending(null)
    }
  }

  const navigateCitation = (targetPage: number, snippet: string | null) => {
    if (result?.pages.includes(targetPage)) onSelectPage(targetPage, snippet)
  }

  return (
    <>
      <nav className="reader-tools-tabs" aria-label="智能面板">
        {(Object.keys(TAB_LABELS) as Tab[]).map((key) => (
          <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
            {TAB_LABELS[key]}{key === 'annotations' && annotations.length > 0 && <sup>{annotations.length}</sup>}
          </button>
        ))}
      </nav>
      <div className="reader-chat-pane" hidden={tab !== 'chat'}>{children}</div>

      {tab === 'annotations' && (
        <section className="reader-tool-content" aria-label="注释">
          <div className="reader-tool-heading">
            <h2>阅读注释</h2>
            <button className="btn btn-secondary btn-sm" onClick={onAddNote}><IconPlus size={15} />本页注释</button>
          </div>
          {annotations.length === 0 ? (
            <EmptyState icon={<IconBookmark size={22} />} title="还没有注释">选中 PDF 文字可高亮，也可以为本页直接记一条注释。</EmptyState>
          ) : (
            <ul className="reader-note-list">
              {annotations.map((note) => (
                <li key={note.id}>
                  <div className="reader-tool-heading">
                    <button className="btn btn-ghost btn-sm" onClick={() => onSelectPage(note.page, note.snippet || null)}>第 {note.page} 页</button>
                    <button className="icon-btn" onClick={() => onDeleteNote(note.id)} aria-label="删除注释"><IconTrash size={16} /></button>
                  </div>
                  {note.snippet && <blockquote>{note.snippet}</blockquote>}
                  {note.note && <p>{note.note}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab !== 'chat' && tab !== 'annotations' && (
        <section className="reader-tool-content" aria-label={TAB_LABELS[tab]}>
          {tab === 'overview' && (
            <>
              <div className="reader-tool-heading"><h2>文档概览</h2><StatusTag status={doc.status} /></div>
              <dl className="reader-overview-meta">
                <div><dt>页数</dt><dd>{doc.page_count ?? '—'}</dd></div>
                <div><dt>文件大小</dt><dd>{formatBytes(doc.size)}</dd></div>
              </dl>
              <p className="reader-tool-hint">从文档不同页提取主题与关键事实。长文档会选取代表性页面。</p>
            </>
          )}
          {tab === 'translation' && (
            <>
              <div className="reader-tool-heading"><h2>翻译当前页</h2><span className="reader-page-chip">第 {page} 页</span></div>
              <label className="reader-tool-language">目标语言
                <select className="input" value={language} onChange={(event) => setLanguage(event.target.value as TranslationLanguage)}>
                  {(Object.keys(LANGUAGES) as TranslationLanguage[]).map((key) => <option key={key} value={key}>{LANGUAGES[key]}</option>)}
                </select>
              </label>
            </>
          )}
          {tab === 'mindmap' && (
            <>
              <div className="reader-tool-heading"><h2>文档思维导图</h2></div>
              <p className="reader-tool-hint">围绕文档主题归纳层级要点，点击分支可展开或收起。</p>
            </>
          )}
          <button className="btn btn-primary reader-generate" disabled={!canGenerate} onClick={() => void generate(tab)}>
            <IconSparkles size={16} />{pending === activeKey ? '正在生成…' : result ? '重新生成' : tab === 'translation' ? '翻译本页' : `生成${TAB_LABELS[tab]}`}
          </button>
          {!isReady && <p className="reader-tool-hint">文档处理完成后可使用此功能。</p>}
          {asking && <p className="reader-tool-hint">正在回答问题，完成后可继续使用其他工具。</p>}
          {pending && pending !== activeKey && <p className="reader-tool-hint">另一项 AI 任务正在进行。</p>}
          {USE_MOCK_BACKEND && <p className="reader-tool-hint">连接服务端后可使用 AI 工具。</p>}
          {error && <p className="reader-tool-error" role="alert">{error}</p>}
          {result?.text && (
            <article className="reader-insight-result" aria-live="polite">
              {tab === 'overview'
                ? <CitationBadges text={result.text} citations={[]} onCitationClick={navigateCitation} />
                : result.text}
            </article>
          )}
          {result?.mindmap && (
            <MindMapDiagram key={JSON.stringify(result.mindmap)} map={result.mindmap} filename={doc.filename} />
          )}
          {result && tab !== 'translation' && <p className="reader-tool-hint">依据 {result.pages.length} 个有文字的页面归纳。</p>}
        </section>
      )}
    </>
  )
}
