// SSE 流式问答：POST 用 fetch + ReadableStream 消费（EventSource 不支持 POST）。

import type { HistoryTurn, SseEvent } from '../types'
import { API_BASE, apiFetch, requestHeaders } from './client'

export interface AskStreamCallbacks {
  onEvent: (event: SseEvent) => void
  onError: (message: string) => void
}

export async function askStream(
  documentId: string,
  question: string,
  history: HistoryTurn[] | null,
  callbacks: AskStreamCallbacks,
  signal?: AbortSignal,
  sessionId?: string,
): Promise<void> {
  let finished = false
  try {
    const res = await fetch(`${API_BASE}/documents/${documentId}/ask`, {
      method: 'POST',
      credentials: 'include',
      headers: requestHeaders({ 'Content-Type': 'application/json' }, 'POST'),
      body: JSON.stringify({ question, history, session_id: sessionId }),
      signal,
    })

    if (!res.ok) {
      // 优先透出后端业务文案（如 409「文档尚未解析完成，请稍后再试」）。
      let message = `请求失败 (${res.status})`
      try {
        const data = (await res.json()) as { message?: string; detail?: string }
        message = data.message ?? data.detail ?? message
      } catch {
        // 忽略无法解析的错误体
      }
      if (!signal?.aborted) callbacks.onError(message)
      return
    }

    const reader = res.body?.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''

    const processLine = (line: string) => {
      if (signal?.aborted || !line.startsWith('data:')) return
      const payload = line.slice(5).trim()
      if (!payload) return
      try {
        const event = JSON.parse(payload) as SseEvent
        if (event.type === 'done' || event.type === 'error') finished = true
        callbacks.onEvent(event)
      } catch {
        // 忽略无法解析的片段
      }
    }

    while (reader && !signal?.aborted) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) processLine(line)
    }
    processLine(buffer.trim())
  } catch {
    // 请求失败和读取失败都按连接中断处理。
  }

  if (!finished && !signal?.aborted) {
    callbacks.onError('问答连接中断，请重试')
  }
}

export function deleteQaSessions(sessions: { document_id: string; session_id: string | null }[]) {
  return apiFetch<{ ok: boolean }>('/documents/qa/delete', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessions }),
  })
}
