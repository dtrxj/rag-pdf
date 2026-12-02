// mock 问答生成器：在前端优先阶段，为问答面板提供可演示的回答与页码引用。
// 接真实后端后由 src/api/qa.ts 的 SSE 流式回答替代。

import type { Citation } from '../types'

export interface MockAnswerResult {
  answer: string
  citations: Citation[]
  rejected: boolean
}

const REJECT_MESSAGE = '文档中未找到相关信息'

/** 生成一段带 [第X页] 页码标记的模拟回答，供「溯源跳转 + 高亮」演示。 */
export function mockAnswer(question: string, pageCount: number | null): MockAnswerResult {
  const q = question.trim()
  // 命中关键词「没有/无/未」时演示拒答。
  if (/^(没有|无|未|是否没有|是否有未)/.test(q) && q.length <= 6) {
    return { answer: REJECT_MESSAGE, citations: [], rejected: true }
  }

  const maxPage = pageCount && pageCount > 0 ? pageCount : 8
  const p1 = Math.max(1, Math.min(maxPage, (q.length % maxPage) + 1))
  const p2 = Math.max(1, Math.min(maxPage, ((q.length * 3) % maxPage) + 1))

  const answer = [
    '根据文档内容，关于「' + q + '」，相关说明如下：',
    '',
    '[第' + p1 + '页] 文档中给出了相应定义与背景说明，这是定位到的原文片段（模拟）。',
    '',
    '[第' + p2 + '页] 该页进一步补充了相关要点与上下文，可作为佐证（模拟）。',
    '',
    '以上结论均来自当前文档，未引入外部知识。',
  ].join('\n')

  const citations: Citation[] = [
    {
      page: p1,
      chunk_id: 'mock-chunk-' + p1,
      snippet: '这是第 ' + p1 + ' 页的命中片段（mock 高亮定位用）',
    },
    {
      page: p2,
      chunk_id: 'mock-chunk-' + p2,
      snippet: '这是第 ' + p2 + ' 页的命中片段（mock 高亮定位用）',
    },
  ]

  return { answer, citations, rejected: false }
}
