import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { IconSearch } from './icons'

interface Props {
  pdf: PDFDocumentProxy
  page: number
  onSelect: (page: number, snippet?: string) => void
}

interface Match { page: number; excerpt: string }

function Thumbnail({ pdf, page }: { pdf: PDFDocumentProxy; page: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let task: RenderTask | undefined
    let cancelled = false
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      void pdf.getPage(page).then((pdfPage) => {
        if (cancelled) return
        const size = pdfPage.getViewport({ scale: 1 })
        const viewport = pdfPage.getViewport({ scale: Math.min(88 / size.width, 112 / size.height) })
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        task = pdfPage.render({ canvas, viewport })
        return task.promise
      }).catch(() => undefined)
    }, { rootMargin: '96px' })
    observer.observe(canvas)
    return () => {
      cancelled = true
      observer.disconnect()
      task?.cancel()
    }
  }, [page, pdf])
  return <canvas ref={ref} width={78} height={108} aria-hidden="true" />
}

export function PageNavigator({ pdf, page, onSelect }: Props) {
  const [mode, setMode] = useState<'pages' | 'search'>('pages')
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<Match[] | null>(null)
  const [searchedTerm, setSearchedTerm] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  const search = async (event: FormEvent) => {
    event.preventDefault()
    const term = query.replace(/\s+/g, ' ').trim()
    if (!term || searching) return
    const request = new AbortController()
    pending.current = request
    setSearching(true)
    setSearchFailed(false)
    setMatches(null)
    setSearchedTerm(term)
    const results: Match[] = []
    try {
      for (let number = 1; number <= pdf.numPages && !request.signal.aborted; number++) {
        const text = await (await pdf.getPage(number)).getTextContent()
        const haystack = text.items.map((item) => 'str' in item ? `${item.str}${item.hasEOL ? ' ' : ''}` : '')
          .join('').replace(/\s+/g, ' ')
        const at = haystack.toLocaleLowerCase().indexOf(term.toLocaleLowerCase())
        if (at >= 0) results.push({ page: number, excerpt: haystack.slice(Math.max(0, at - 18), at + term.length + 25) })
      }
      if (!request.signal.aborted) setMatches(results)
    } catch {
      if (!request.signal.aborted) setSearchFailed(true)
    } finally {
      if (!request.signal.aborted) setSearching(false)
    }
  }

  return (
    <aside className="pdf-navigator" aria-label="PDF 页面导航">
      <div className="pdf-navigator-switch">
        <button aria-pressed={mode === 'pages'} onClick={() => setMode('pages')}>缩略图</button>
        <button aria-pressed={mode === 'search'} onClick={() => setMode('search')}>查找</button>
      </div>
      {mode === 'pages' ? (
        <div className="pdf-thumbnails">
          {Array.from({ length: pdf.numPages }, (_, index) => index + 1).map((number) => (
            <button key={number} className="pdf-thumbnail" aria-current={number === page ? 'page' : undefined}
              onClick={() => onSelect(number)}>
              <Thumbnail pdf={pdf} page={number} />
              <span>第 {number} 页</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="pdf-search">
          <form onSubmit={(event) => void search(event)}>
            <input className="input" aria-label="全文查找" placeholder="查找文字" value={query} maxLength={80}
              onChange={(event) => setQuery(event.target.value)} />
            <button className="icon-btn" aria-label="搜索" disabled={searching || !query.trim()}><IconSearch size={18} /></button>
          </form>
          {searching && <p role="status">正在查找…</p>}
          {searchFailed && <p role="alert">查找失败，请重试。</p>}
          {matches?.length === 0 && <p>没有找到匹配的文字。</p>}
          {matches?.map((match) => (
            <button className="pdf-match" key={match.page} onClick={() => onSelect(match.page, searchedTerm)}>
              <strong>第 {match.page} 页</strong><span>{match.excerpt}</span>
            </button>
          ))}
        </div>
      )}
    </aside>
  )
}
