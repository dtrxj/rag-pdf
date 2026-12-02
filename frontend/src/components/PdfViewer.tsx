import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PageNavigator } from './PageNavigator'
import { PdfFileDialog, type PdfFileMode } from './PdfFileDialog'
import { Modal } from './ui/Modal'
import {
  IconBookmark,
  IconChevronLeft,
  IconChevronRight,
  IconDoc,
  IconZoomIn,
  IconZoomOut,
} from './icons'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

interface Props {
  src: string | { url: string; withCredentials: boolean } | null
  emptyMessage?: string
  page: number
  highlightText: string | null
  markedText: string[]
  showNavigator: boolean
  onPageChange: (page: number, snippet?: string) => void
  onSelectText?: (snippet: string, page: number) => void
  fileTools?: { mode: PdfFileMode; docId: string; filename: string; onClose: () => void }
}

interface SelectionPop {
  x: number
  y: number
  snippet: string
}

export function PdfViewer({
  src,
  emptyMessage,
  page,
  highlightText,
  markedText,
  showNavigator,
  onPageChange,
  onSelectText,
  fileTools,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const textLayerRef = useRef<HTMLDivElement | null>(null)
  const highlightLayerRef = useRef<HTMLDivElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [pdf, setPdf] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [numPages, setNumPages] = useState(0)
  const [scale, setScale] = useState(1.25)
  const [jump, setJump] = useState('')
  const [pop, setPop] = useState<SelectionPop | null>(null)

  // 加载 PDF 文档。
  useEffect(() => {
    setPdf(null)
    setNumPages(0)
    setLoadFailed(false)
    if (!src) return

    let cancelled = false
    const source = typeof src === 'string' ? { url: src } : src
    const loading = pdfjsLib.getDocument({ ...source, useWasm: false })
    loading.promise
      .then((doc) => {
        if (cancelled) return
        setPdf(doc)
        setNumPages(doc.numPages)
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true)
      })

    return () => {
      cancelled = true
      void loading.destroy().catch(() => undefined)
    }
  }, [src])

  // 渲染当前页：canvas + 可选中文本层 + 高亮。
  useEffect(() => {
    if (!pdf || !canvasRef.current) return
    let cancelled = false
    let task: pdfjsLib.RenderTask | undefined
    const render = async () => {
      const pageNum = Math.min(Math.max(page, 1), pdf.numPages)
      const pdfPage = await pdf.getPage(pageNum)
      const canvas = canvasRef.current
      if (!canvas || cancelled) return

      const viewport = pdfPage.getViewport({ scale })
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.floor(viewport.width * dpr)
      canvas.height = Math.floor(viewport.height * dpr)
      canvas.style.width = `${viewport.width}px`
      canvas.style.height = `${viewport.height}px`

      const ctx = canvas.getContext('2d')
      if (!ctx) return
      task = pdfPage.render({ canvas, canvasContext: ctx, viewport, transform: [dpr, 0, 0, dpr, 0, 0] })
      await task.promise
      const content = await pdfPage.getTextContent()
      if (cancelled) return
      buildTextLayer(content, viewport, textLayerRef.current)
      drawHighlights(content, viewport, markedText, highlightText, highlightLayerRef.current)
    }

    void render().catch(() => undefined)
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pdf, page, scale, highlightText, markedText])

  useEffect(() => {
    wrapRef.current?.scrollTo(0, 0)
    setPop(null)
  }, [page])

  const zoom = (delta: number) =>
    setScale((s) => Math.min(3, Math.max(0.25, +(s + delta).toFixed(2))))

  const fitWidth = async () => {
    if (!pdf || !wrapRef.current) return
    const current = await pdf.getPage(page)
    const wrap = wrapRef.current
    if (!wrap) return
    const padding = getComputedStyle(wrap)
    const available = wrap.clientWidth - parseFloat(padding.paddingLeft) - parseFloat(padding.paddingRight) - 2
    setScale(Math.min(3, Math.max(0.25, available / current.getViewport({ scale: 1 }).width)))
  }

  const doJump = () => {
    const n = parseInt(jump, 10)
    if (!Number.isNaN(n) && n >= 1 && n <= numPages) {
      onPageChange(n)
      setJump('')
    }
  }

  // 文本选中 → 浮层「添加批注」。
  const onMouseUp = () => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) {
      setPop(null)
      return
    }
    const snippet = sel.toString().trim()
    if (!snippet) {
      setPop(null)
      return
    }
    // 仅当选区落在文本层内才处理。
    const node = sel.anchorNode
    const container = textLayerRef.current
    if (!node || !container || !container.contains(node)) {
      setPop(null)
      return
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect()
    const wrapRect = wrapRef.current?.getBoundingClientRect()
    if (!rect || !wrapRect) return
    setPop({
      x: rect.left - wrapRect.left + wrapRef.current!.scrollLeft,
      y: rect.top - wrapRect.top + wrapRef.current!.scrollTop - 44,
      snippet,
    })
  }

  return (
    <div className="pdf-viewer">
      <div className="pdf-toolbar">
        <div className="pdf-toolbar-left">
          <button
            className="icon-btn"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="上一页"
          >
            <IconChevronLeft size={18} />
          </button>
          <span className="page-indicator">
            {numPages ? `${page} / ${numPages}` : '—'}
          </span>
          <button
            className="icon-btn"
            disabled={page >= numPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="下一页"
          >
            <IconChevronRight size={18} />
          </button>
        </div>

        <div className="pdf-toolbar-center">
          <input
            className="page-jump"
            value={jump}
            placeholder={String(page)}
            onChange={(e) => setJump(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && doJump()}
            onBlur={doJump}
            title="跳转页码"
          />
        </div>

        <div className="pdf-toolbar-right">
          <button className="btn btn-ghost btn-sm" disabled={!pdf} onClick={() => void fitWidth().catch(() => undefined)}>适宽</button>
          <button
            className="icon-btn"
            onClick={() => zoom(-0.2)}
            title="缩小"
          >
            <IconZoomOut size={17} />
          </button>
          <span className="page-indicator" style={{ minWidth: 48, textAlign: 'center' }}>
            {Math.round(scale * 100)}%
          </span>
          <button
            className="icon-btn"
            onClick={() => zoom(0.2)}
            title="放大"
          >
            <IconZoomIn size={17} />
          </button>
        </div>
      </div>

      {pdf ? (
        <div className="pdf-reader-body">
          {showNavigator && <PageNavigator pdf={pdf} page={page} onSelect={onPageChange} />}
          <div className="pdf-canvas-wrap" ref={wrapRef}>
          <div className="pdf-page">
            <canvas ref={canvasRef} />
            <div
              className="pdf-text-layer"
              ref={textLayerRef}
              onMouseUp={onMouseUp}
            />
            <div className="pdf-highlight-layer" ref={highlightLayerRef} />
          </div>

          {pop && (
            <div
              className="selection-pop"
              style={{ left: pop.x, top: pop.y }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <button
                className="btn"
                onClick={() => {
                  onSelectText?.(pop.snippet, page)
                  setPop(null)
                  window.getSelection()?.removeAllRanges()
                }}
              >
                <IconBookmark size={14} />
                添加批注
              </button>
            </div>
          )}
          </div>
        </div>
      ) : (
        <div className="empty-state">
          <div className="empty-icon">
            <IconDoc size={26} />
          </div>
          <p>
            {!src
              ? emptyMessage ?? 'PDF 预览不可用，请重新上传。'
              : loadFailed
                ? 'PDF 加载失败，请刷新重试。'
                : '正在加载 PDF…'}
          </p>
        </div>
      )}
      {fileTools && createPortal(
        pdf ? <PdfFileDialog key={fileTools.mode} {...fileTools} pdf={pdf} currentPage={page} />
          : <Modal title={fileTools.mode === 'edit' ? '编辑 PDF' : '转换导出'} onClose={fileTools.onClose}>
            <p role="status">{loadFailed ? 'PDF 加载失败，请刷新重试。' : '正在加载 PDF…'}</p>
          </Modal>,
        document.body,
      )}
    </div>
  )
}

/** 构造可选中文本层：按 textContent 逐项绝对定位透明 span。 */
type PageText = Awaited<ReturnType<pdfjsLib.PDFPageProxy['getTextContent']>>

function buildTextLayer(
  content: PageText,
  viewport: pdfjsLib.PageViewport,
  container: HTMLDivElement | null,
): void {
  if (!container) return
  container.innerHTML = ''
  for (const raw of content.items) {
    const item = raw as {
      str: string
      transform: number[]
      width?: number
      height?: number
    }
    if (!item.str) continue
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform)
    const height = (item.height || 12) * viewport.scale
    const width = Math.max((item.width || 1) * viewport.scale, 1)
    const x = tx[4]
    const y = tx[5] - height

    const span = document.createElement('span')
    span.textContent = item.str
    span.style.left = `${x}px`
    span.style.top = `${y}px`
    span.style.width = `${width}px`
    span.style.height = `${height}px`
    span.style.fontSize = `${height}px`
    span.style.lineHeight = `${height}px`
    container.appendChild(span)
  }
}

/** 按 snippet 文本在页面上定位并绘制高亮。 */
function drawHighlights(
  content: PageText,
  viewport: pdfjsLib.PageViewport,
  markedText: string[],
  selectedText: string | null,
  overlay: HTMLDivElement | null,
): void {
  if (!overlay) return
  overlay.innerHTML = ''
  const normalize = (value: string) => value.replace(/\s+/g, '').toLocaleLowerCase()
  const saved = markedText.map(normalize).filter(Boolean)
  const active = normalize(selectedText ?? '')
  if (!saved.length && !active) return

  const items = content.items.filter(
    (it) => typeof (it as { str?: string }).str === 'string',
  )

  for (const item of items) {
    const it = item as { str: string; transform: number[]; width?: number; height?: number }
    const norm = normalize(it.str)
    if (!norm) continue
    const matches = (target: string) => target.includes(norm) || norm.includes(target)
    const selected = active && matches(active)
    if (!selected && !saved.some(matches)) continue

    const tx = pdfjsLib.Util.transform(viewport.transform, it.transform)
    const x = tx[4]
    const height = (it.height || 12) * viewport.scale
    const y = tx[5] - height
    const width = Math.max((it.width || 1) * viewport.scale, 4)

    const div = document.createElement('div')
    div.className = selected ? 'pdf-highlight is-selected' : 'pdf-highlight'
    div.style.left = `${x}px`
    div.style.top = `${y}px`
    div.style.width = `${width}px`
    div.style.height = `${height}px`
    overlay.appendChild(div)
  }
}
