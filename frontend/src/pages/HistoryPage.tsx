import { useMemo, useState } from 'react'
import { useChat } from '../store/chat'
import { useDocuments } from '../store/documents'
import { useToast } from '../store/toast'
import { navigate } from '../router'
import { formatTime } from '../lib/format'
import { EmptyState } from '../components/ui/EmptyState'
import { IconClock, IconFileText, IconSearch, IconTrash } from '../components/icons'

export function HistoryPage() {
  const { sessions, deleteSession, deleteSessions } = useChat()
  const { docs } = useDocuments()
  const { toast } = useToast()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)

  const docName = (docId: string) =>
    docs.find((d) => d.id === docId)?.filename ?? '已删除文档'

  const sorted = useMemo(
    () =>
      [...sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [sessions],
  )

  const filtered = useMemo(() => {
    const kw = search.trim().toLowerCase()
    if (!kw) return sorted
    return sorted.filter((s) => {
      if (s.title.toLowerCase().includes(kw)) return true
      return s.messages.some(
        (m) =>
          m.content.toLowerCase().includes(kw) ||
          docName(s.documentId).toLowerCase().includes(kw),
      )
    })
  }, [sorted, search, docs])

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const allChecked = filtered.length > 0 && filtered.every((s) => selected.has(s.id))

  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (allChecked) filtered.forEach((s) => next.delete(s.id))
      else filtered.forEach((s) => next.add(s.id))
      return next
    })
  }

  const onDeleteOne = async (id: string) => {
    if (deleting || !window.confirm('确认删除该会话？此操作会同时删除与该会话关联的服务端记录。')) return
    setDeleting(true)
    try {
      await deleteSession(id)
      setSelected((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
      toast('已删除会话', 'success')
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除失败，请重试', 'error')
    } finally {
      setDeleting(false)
    }
  }

  const onBatchDelete = async () => {
    if (deleting || selected.size === 0 || !window.confirm(`确认删除选中的 ${selected.size} 个会话及其服务端记录？`)) return
    setDeleting(true)
    try {
      await deleteSessions([...selected])
      setSelected(new Set())
      toast('已批量删除', 'success')
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除失败，请重试', 'error')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">问答历史</h1>
          <div className="page-subtitle">按时间倒序展示你的会话，点击跳转到对应文档</div>
        </div>
      </div>

      <div className="history-toolbar">
        <div className="search" style={{ flex: 1, maxWidth: 360 }}>
          <span className="search-icon">
            <IconSearch size={16} />
          </span>
          <input
            className="input"
            value={search}
            placeholder="搜索问答内容…"
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <button
          className="btn btn-secondary btn-sm"
          disabled={deleting || selected.size === 0}
          onClick={onBatchDelete}
        >
          <IconTrash size={15} />
          批量删除{selected.size > 0 ? `（${selected.size}）` : ''}
        </button>
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<IconClock size={26} />}
            title={sessions.length === 0 ? '还没有问答记录' : '没有匹配的会话'}
          >
            {sessions.length === 0 ? '上传文档并提问后，会话会出现在这里' : '试试其它关键词'}
          </EmptyState>
        </div>
      ) : (
        <div className="history-list">
          <div
            className="history-item"
            style={{ border: 'none', boxShadow: 'none', padding: '0 18px 4px' }}
          >
            <input
              type="checkbox"
              className="check"
              checked={allChecked}
              onChange={toggleAll}
            />
            <span
              className="text-soft"
              style={{ fontSize: 13, cursor: 'pointer' }}
              onClick={toggleAll}
            >
              全选
            </span>
          </div>
          {filtered.map((s) => (
            <div key={s.id} className="history-item">
              <input
                type="checkbox"
                className="check"
                checked={selected.has(s.id)}
                onChange={() => toggle(s.id)}
                onClick={(e) => e.stopPropagation()}
              />
              <div className="body" onClick={() => navigate(`/reader/${s.documentId}?session=${s.id}`)}>
                <div className="title">{s.title}</div>
                <div className="meta">
                  <IconFileText size={13} />
                  <span>{docName(s.documentId)}</span>
                  <span>·</span>
                  <span>{s.messages.length} 条消息</span>
                  <span>·</span>
                  <span>{formatTime(s.createdAt)}</span>
                </div>
              </div>
              <button
                className="icon-btn"
                title="删除会话"
                disabled={deleting}
                onClick={() => void onDeleteOne(s.id)}
              >
                <IconTrash size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
