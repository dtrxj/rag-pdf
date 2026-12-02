import { useEffect, useRef, useState } from 'react'
import { CitationBadges } from './CitationBadge'
import {
  IconAlert,
  IconBot,
  IconPlus,
  IconSend,
  IconStar,
  IconStop,
  IconUser,
  IconX,
} from './icons'
import type { DocStatus, Session } from '../types'

interface Props {
  status: DocStatus
  unavailableMessage?: string
  session: Session | null
  sessions: Session[]
  streaming: boolean
  streamingAnswer: string
  onAsk: (question: string) => void
  onStop: () => void
  onNewSession: () => void
  onSwitchSession: (id: string) => void
  onDeleteSession: (id: string) => void
  onClearLegacy?: () => void
  onCitationClick: (page: number, snippet: string | null) => void
  onToggleFavorite: (messageId: string) => void
}

export function ChatPanel(props: Props) {
  const [question, setQuestion] = useState('')
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const ready = props.status === 'ready' || props.status === 'warning'

  const submit = () => {
    const q = question.trim()
    if (!q || !ready || props.streaming) return
    props.onAsk(q)
    setQuestion('')
  }

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [props.session?.messages, props.streamingAnswer, props.streaming])

  const messages = props.session?.messages ?? []

  const statusHint = props.unavailableMessage ?? (
    props.status === 'failed'
      ? '文档解析失败，请返回列表重新索引'
      : props.status === 'cleaning' || props.status === 'clean_failed'
        ? '文档正在清理中，暂不可问答'
        : !ready
          ? '文档解析中，完成后即可问答…'
          : null
  )

  return (
    <div className="chat-panel">
      <div className="chat-header">
        <div className="chat-header-top">
          <h2 className="panel-title" style={{ margin: 0, fontSize: 14 }}>
            问答
          </h2>
          {props.onClearLegacy && (
            <button className="btn btn-ghost btn-sm" onClick={props.onClearLegacy}>清理旧版服务端问答</button>
          )}
          <button
            className="btn btn-ghost btn-sm"
            onClick={props.onNewSession}
            disabled={!ready}
          >
            <IconPlus size={15} />
            新会话
          </button>
        </div>

        {props.sessions.length > 0 && (
          <div className="chat-session-bar">
            {props.sessions.map((s) => (
              <div
                key={s.id}
                className={`chip ${s.id === props.session?.id ? 'active' : ''}`}
                style={{ padding: '4px 10px', fontSize: 12, cursor: 'pointer' }}
                onClick={() => props.onSwitchSession(s.id)}
                title={s.title}
              >
                <span
                  style={{
                    maxWidth: 120,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {s.title}
                </span>
                <span
                  onClick={(e) => {
                    e.stopPropagation()
                    props.onDeleteSession(s.id)
                  }}
                  style={{ display: 'inline-flex', opacity: 0.6 }}
                >
                  <IconX size={12} />
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="chat-messages" ref={scrollRef}>
        {!ready && (
          <div className="empty-state">
            <div className="empty-icon">
              <IconBot size={26} />
            </div>
            <p>{statusHint ?? '等待文档解析…'}</p>
          </div>
        )}

        {ready && messages.length === 0 && !props.streaming && (
          <div className="msg-empty">
            <p className="hint">输入问题，我会基于这份文档为你解答</p>
          </div>
        )}

        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="msg msg-user">
              <div className="msg-avatar">
                <IconUser size={16} />
              </div>
              <div className="msg-bubble">{m.content}</div>
            </div>
          ) : (
            <div key={m.id} className="msg msg-assistant">
              <div className="msg-avatar">
                <IconBot size={16} />
              </div>
              <div style={{ maxWidth: '88%' }}>
                <div className="msg-bubble">
                  {m.rejected ? (
                    <span className="answer-text">{m.content}</span>
                  ) : (
                    <CitationBadges
                      text={m.content}
                      citations={m.citations ?? []}
                      onCitationClick={props.onCitationClick}
                    />
                  )}
                </div>
                <div className="msg-meta">
                  {m.rejected && (
                    <span className="rejected" style={{ padding: '2px 8px' }}>
                      <IconAlert size={13} />
                      无证据拒答
                    </span>
                  )}
                  <button
                    className={`msg-fav ${m.favorite ? 'on' : ''}`}
                    onClick={() => props.onToggleFavorite(m.id)}
                    title="收藏"
                  >
                    <IconStar size={14} />
                    {m.favorite ? '已收藏' : '收藏'}
                  </button>
                </div>
              </div>
            </div>
          ),
        )}

        {props.streaming && (
          <div className="msg msg-assistant">
            <div className="msg-avatar">
              <IconBot size={16} />
            </div>
            <div className="msg-bubble">
              {props.streamingAnswer ? (
                <span className="answer-text">{props.streamingAnswer}</span>
              ) : (
                <span className="typing">
                  <span />
                  <span />
                  <span />
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="chat-input">
        <div className="chat-input-box">
          <textarea
            value={question}
            maxLength={1200}
            disabled={!ready || props.streaming}
            placeholder={
              ready
                ? '就文档内容提问…'
                : props.unavailableMessage
                  ? 'PDF 原件缺失，无法问答'
                  : props.status === 'failed'
                  ? '文档解析失败，无法问答'
                  : '等待文档解析…'
            }
            rows={1}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                submit()
              }
            }}
          />
          {props.streaming ? (
            <button
              className="send-btn"
              onClick={props.onStop}
              aria-label="停止"
              title="停止生成"
            >
              <IconStop size={18} />
            </button>
          ) : (
            <button
              className="send-btn"
              disabled={!ready || !question.trim()}
              onClick={submit}
              aria-label="发送"
              title="发送"
            >
              <IconSend size={17} />
            </button>
          )}
        </div>
        <div className="chat-input-hint">
          {ready
            ? '回答均来自当前文档 · Enter 发送 · Shift+Enter 换行'
            : '仅基于文档内容回答，无证据时明确拒答'}
        </div>
      </div>
    </div>
  )
}
