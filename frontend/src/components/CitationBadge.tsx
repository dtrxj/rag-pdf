import { useMemo } from 'react'
import type { Citation } from '../types'

interface Props {
  text: string
  citations: Citation[]
  onCitationClick: (page: number, snippet: string | null) => void
}

// 匹配回答中的 [第X页] 标记。
const PAGE_MARK_RE = /\[第(\d+)页\]/g

type Part = { kind: 'text'; value: string } | { kind: 'badge'; value: string; page: number }

/** 将回答文本中的 [第X页] 渲染为可点击引用角标。 */
export function CitationBadges({ text, citations, onCitationClick }: Props) {
  const parts = useMemo<Part[]>(() => {
    const result: Part[] = []
    let last = 0
    for (const m of text.matchAll(PAGE_MARK_RE)) {
      const index = m.index ?? 0
      if (index > last) result.push({ kind: 'text', value: text.slice(last, index) })
      result.push({ kind: 'badge', value: m[0], page: Number(m[1]) })
      last = index + m[0].length
    }
    if (last < text.length) result.push({ kind: 'text', value: text.slice(last) })
    return result
  }, [text])

  const snippetFor = (page: number): string | null =>
    citations.find((c) => c.page === page)?.snippet ?? null

  return (
    <span className="answer-text">
      {parts.map((p, i) =>
        p.kind === 'badge' ? (
          <button
            key={i}
            className="citation-badge"
            onClick={() => onCitationClick(p.page, snippetFor(p.page))}
          >
            {p.value}
          </button>
        ) : (
          <span key={i}>{p.value}</span>
        ),
      )}
    </span>
  )
}
