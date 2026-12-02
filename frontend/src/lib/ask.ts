// 问答数据源统一封装：mock 或真实后端 SSE，对外暴露一致的流式回调。

import { askStream } from '../api/qa'
import { mockAnswer } from './mockAnswer'
import { USE_MOCK_BACKEND } from '../config'
import type { Citation, HistoryTurn } from '../types'

export interface AskHandlers {
  onChunk: (text: string) => void
  onCitations: (citations: Citation[]) => void
  onDone: (answer: string, citations: Citation[], rejected: boolean) => void
  onError: (message: string) => void
}

export function askDocument(
  documentId: string,
  question: string,
  history: HistoryTurn[] | null,
  pageCount: number | null,
  handlers: AskHandlers,
  signal?: AbortSignal,
  sessionId?: string,
): void {
  if (!USE_MOCK_BACKEND) {
    void askStream(
      documentId,
      question,
      history,
      {
        onEvent: (event) => {
          if (signal?.aborted) return
          switch (event.type) {
            case 'chunk':
              handlers.onChunk(event.text)
              break
            case 'citation':
              handlers.onCitations(event.citations)
              break
            case 'done':
              handlers.onDone(event.answer, event.citations, event.rejected)
              break
            case 'error':
              handlers.onError(event.message)
              break
            default:
              break
          }
        },
        onError: (message) => {
          if (!signal?.aborted) handlers.onError(message)
        },
      },
      signal,
      sessionId,
    )
    return
  }

  // mock：逐段揭示，模拟流式。
  const { answer, citations, rejected } = mockAnswer(question, pageCount)
  let sent = 0
  const step = () => {
    if (signal?.aborted) return
    const next = Math.min(sent + 8, answer.length)
    handlers.onChunk(answer.slice(sent, next))
    sent = next
    if (sent < answer.length) {
      window.setTimeout(step, 18)
    } else {
      handlers.onCitations(citations)
      handlers.onDone(answer, citations, rejected)
    }
  }
  window.setTimeout(step, 0)
}
