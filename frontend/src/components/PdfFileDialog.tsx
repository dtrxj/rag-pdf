import { useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { exportDocument, type PdfExportFormat, type PdfExportPage } from '../api/documents'
import { downloadBlob } from '../lib/download'
import { Modal } from './ui/Modal'

const IMAGE_PAGE_LIMIT = 20
export type PdfFileMode = 'edit' | 'convert'

interface Props {
  pdf: PDFDocumentProxy
  mode: PdfFileMode
  docId: string
  filename: string
  currentPage: number
  onClose: () => void
}

function PagePreview({ pdf, page }: { pdf: PDFDocumentProxy; page: PdfExportPage }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const { number, rotation = 0 } = page

  useEffect(() => {
    let cancelled = false
    let task: RenderTask | undefined
    setStatus('loading')
    const render = async () => {
      const source = await pdf.getPage(number)
      const canvas = canvasRef.current
      if (!canvas || cancelled) return
      const angle = (source.rotate + rotation) % 360
      const size = source.getViewport({ scale: 1, rotation: angle })
      const scale = Math.min(440 / size.width, 480 / size.height)
      const viewport = source.getViewport({ scale, rotation: angle })
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      task = source.render({ canvas, viewport })
      await task.promise
      if (!cancelled) setStatus('ready')
    }
    void render().catch(() => { if (!cancelled) setStatus('error') })
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pdf, number, rotation])

  return (
    <div className="file-preview">
      {status !== 'ready' && <p role="status">{status === 'loading' ? '正在加载页面预览…' : '页面预览暂不可用'}</p>}
      <figure className="file-page-preview" hidden={status !== 'ready'}>
        <canvas ref={canvasRef} aria-label={`原第 ${number} 页预览`} />
        {page.label && <span className={`file-label-preview is-${page.position ?? 'top'}`}>{page.label}</span>}
      </figure>
    </div>
  )
}

export function PdfFileDialog({ pdf, mode, docId, filename, currentPage, onClose }: Props) {
  const startPage = Math.min(pdf.numPages, currentPage)
  const allPages = () => Array.from({ length: pdf.numPages }, (_, index) => ({ number: index + 1 }))
  const [pages, setPages] = useState<PdfExportPage[]>(allPages)
  const [selected, setSelected] = useState(startPage - 1)
  const [format, setFormat] = useState<Exclude<PdfExportFormat, 'pdf'>>('png')
  const [from, setFrom] = useState(pdf.numPages > IMAGE_PAGE_LIMIT ? String(startPage) : '1')
  const [to, setTo] = useState(pdf.numPages > IMAGE_PAGE_LIMIT ? String(startPage) : String(pdf.numPages))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const edit = mode === 'edit'
  const page = pages[selected]
  const first = Number(from)
  const last = Number(to)
  const validRange = Number.isInteger(first) && Number.isInteger(last) && first >= 1 && last >= first && last <= pdf.numPages
  const imageFormat = format === 'png' || format === 'jpg'
  const tooManyImages = validRange && imageFormat && last - first + 1 > IMAGE_PAGE_LIMIT

  const download = async (type: PdfExportFormat, selection: PdfExportPage[]) => {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const blob = await exportDocument(docId, type, selection)
      const extension = blob.type === 'application/zip' ? 'zip' : type
      const stem = filename.replace(/\.pdf$/i, '')
      const suffix = type === 'pdf'
        ? selection.length === 1 && pdf.numPages > 1 ? `第${selection[0].number}页` : '编辑版'
        : `${first === last ? first : `${first}-${last}`}页${extension === 'zip' ? `-${type.toUpperCase()}` : ''}`
      downloadBlob(blob, `${stem}-${suffix}.${extension}`)
      setMessage('文件已生成，下载已开始。')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '导出失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const updatePage = (changes: Partial<PdfExportPage>) =>
    setPages((previous) => previous.map((item, index) => index === selected ? { ...item, ...changes } : item))

  const movePage = (offset: number) => {
    const target = selected + offset
    const next = [...pages]
    next[selected] = pages[target]
    next[target] = pages[selected]
    setPages(next)
    setSelected(target)
  }

  const removePage = () => {
    setPages(pages.filter((_, index) => index !== selected))
    setSelected(Math.min(selected, pages.length - 2))
  }

  const resetPages = () => {
    setPages(allPages())
    setSelected(startPage - 1)
    setMessage('')
  }

  return (
    <Modal title={edit ? '编辑 PDF' : '转换导出'} width={edit ? 840 : 480} onClose={() => { if (!busy) onClose() }}
      footer={
        edit ? (
          <>
            <button className="btn btn-ghost" disabled={busy} onClick={resetPages}>重置修改</button>
            <button className="btn btn-secondary" disabled={busy} onClick={() => void download('pdf', [page])}>
              提取选中页
            </button>
            <button className="btn btn-primary file-export-action" disabled={busy} onClick={() => void download('pdf', pages)}>
              {busy ? '正在生成…' : '下载 PDF 副本'}
            </button>
          </>
        ) : (
          <button className="btn btn-primary" disabled={busy || !validRange || tooManyImages} onClick={() => {
            const selection = Array.from({ length: last - first + 1 }, (_, index) => ({ number: first + index }))
            void download(format, selection)
          }}>{busy ? '正在生成…' : '下载文件'}</button>
        )
      }>
      <div className="file-tool-body">
        {edit ? (
          <>
            <p className="file-tool-hint">调整页面并下载副本。原 PDF 和问答记录会保留。</p>
            <div className="file-edit-grid">
              <PagePreview pdf={pdf} page={page} />
              <div className="file-tool-fields">
                <label className="field">新页序（{pages.length} 页）
                  <select className="input file-page-list" size={Math.min(Math.max(pages.length, 2), 5)} disabled={busy}
                    value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
                    {pages.map(({ number, rotation, label }, index) => (
                      <option key={number} value={index}>
                        {index + 1} · 原第 {number} 页{rotation ? ` · ${rotation}°` : ''}{label ? ' · 有文字标记' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="file-page-actions">
                  <button className="btn btn-secondary btn-sm" disabled={busy || selected === 0} onClick={() => movePage(-1)}>上移</button>
                  <button className="btn btn-secondary btn-sm" disabled={busy || selected === pages.length - 1} onClick={() => movePage(1)}>下移</button>
                  <button className="btn btn-secondary btn-sm" disabled={busy}
                    onClick={() => updatePage({ rotation: ((page.rotation ?? 0) + 90) % 360 })}>顺时针 90°</button>
                  <button className="btn btn-ghost btn-sm" disabled={busy || pages.length === 1} onClick={removePage}>移除本页</button>
                </div>
                <label className="field">本页文字标记
                  <input className="input" placeholder="例如：已审核" maxLength={44} disabled={busy}
                    value={page.label ?? ''} onChange={(event) => updatePage({ label: event.target.value })} />
                </label>
                <label className="field">文字位置
                  <select className="input" disabled={busy || !page.label?.trim()} value={page.position ?? 'top'}
                    onChange={(event) => updatePage({ position: event.target.value === 'top' ? 'top' : 'bottom' })}>
                    <option value="top">左上角</option>
                    <option value="bottom">左下角</option>
                  </select>
                </label>
              </div>
            </div>
          </>
        ) : (
          <div className="file-tool-fields">
            <label className="field">导出格式
              <select className="input" value={format} disabled={busy}
                onChange={(event) => setFormat(event.target.value as Exclude<PdfExportFormat, 'pdf'>)}>
                <option value="png">PNG 图片</option>
                <option value="jpg">JPG 图片</option>
                <option value="txt">TXT 纯文本</option>
                <option value="docx">Word 文档（.docx）</option>
              </select>
            </label>
            <div className="file-range">
              <label className="field">起始页
                <input className="input" type="number" min={1} max={pdf.numPages} disabled={busy} value={from}
                  onChange={(event) => setFrom(event.target.value)} />
              </label>
              <label className="field">结束页
                <input className="input" type="number" min={1} max={pdf.numPages} disabled={busy} value={to}
                  onChange={(event) => setTo(event.target.value)} />
              </label>
            </div>
            <div className="file-page-actions">
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => { setFrom('1'); setTo(String(pdf.numPages)) }}>全部 {pdf.numPages} 页</button>
              <button className="btn btn-secondary btn-sm" disabled={busy}
                onClick={() => { setFrom(String(startPage)); setTo(String(startPage)) }}>仅当前页</button>
            </div>
            <p className="file-tool-hint">
              {imageFormat ? '单页下载图片，多页下载 ZIP。图片单次最多导出 20 页。'
                : format === 'docx' ? '将所选页的文字导出为可编辑文档。图片和版式会省略。'
                : '提取 PDF 自带的文本。纯扫描页可导出为图片。'}
            </p>
            {!validRange && <p className="reader-tool-error" role="alert">请输入 1 到 {pdf.numPages} 内的有效页码范围。</p>}
            {tooManyImages && <p className="reader-tool-error" role="alert">请将导出范围缩小到 20 页以内。</p>}
          </div>
        )}
        {message && <p className="account-notice" role="status">{message}</p>}
      </div>
    </Modal>
  )
}
