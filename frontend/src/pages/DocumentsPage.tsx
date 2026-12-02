import { useMemo, useState } from 'react'
import { useDocuments } from '../store/documents'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'
import { navigate } from '../router'
import { QUOTA } from '../config'
import { formatBytes, formatTime } from '../lib/format'
import { FILTERS, type FilterKey } from '../lib/status'
import type { DocEntry, DocStatus } from '../types'
import { StatusTag } from '../components/ui/StatusTag'
import { EmptyState } from '../components/ui/EmptyState'
import { UploadButton } from '../components/UploadButton'
import {
  IconFile,
  IconFileText,
  IconGrid,
  IconList,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconWarning,
} from '../components/icons'

type ViewMode = 'grid' | 'list'

export function DocumentsPage() {
  const { docs, deleteDoc, reindex, storageUsed } = useDocuments()
  const { isGuest } = useAuth()
  const { toast } = useToast()
  const [filter, setFilter] = useState<FilterKey>('all')
  const [search, setSearch] = useState('')
  const [view, setView] = useState<ViewMode>('grid')

  const limits = isGuest ? QUOTA.guest : QUOTA.user

  const filtered = useMemo(() => {
    const def = FILTERS.find((f) => f.key === filter) ?? FILTERS[0]
    const kw = search.trim().toLowerCase()
    return docs.filter((d) => {
      if (!def.match(d.status)) return false
      if (kw && !d.filename.toLowerCase().includes(kw)) return false
      return true
    })
  }, [docs, filter, search])

  const countFor = (key: FilterKey) => {
    const def = FILTERS.find((f) => f.key === key)
    return def ? docs.filter((d) => def.match(d.status)).length : 0
  }

  const onDelete = async (d: DocEntry) => {
    if (window.confirm(`确认删除「${d.filename}」？此操作不可恢复。`)) {
      try {
        await deleteDoc(d.id)
        toast('已删除文档', 'success')
      } catch (err) {
        toast(err instanceof Error ? err.message : '删除失败，请重试', 'error')
      }
    }
  }

  const onReindex = async (d: DocEntry) => {
    try {
      await reindex(d.id)
      toast('已重新提交解析', 'success')
    } catch (err) {
      toast(err instanceof Error ? err.message : '重新索引失败，请重试', 'error')
    }
  }

  const storageRatio = limits.storageLimit
    ? storageUsed / limits.storageLimit
    : 0

  const renderActions = (d: DocEntry) => {
    const canReindex = d.fileAvailable !== false && (d.status === 'failed' || d.status === 'warning')
    const canDelete = d.status !== 'cleaning'
    if (d.status === 'cleaning') return null
    return (
      <div className="doc-actions" onClick={(e) => e.stopPropagation()}>
        {canReindex && (
          <button
            className="icon-btn"
            title="重新索引"
            onClick={() => void onReindex(d)}
          >
            <IconRefresh size={16} />
          </button>
        )}
        {canDelete && (
          <button
            className="icon-btn"
            title="删除"
            onClick={() => void onDelete(d)}
          >
            <IconTrash size={16} />
          </button>
        )}
      </div>
    )
  }

  const renderStatusHint = (d: DocEntry) => {
    if (d.status === 'failed' && d.error) return d.error
    if (d.status === 'warning' && d.warning) return d.warning
    if (d.status === 'clean_failed') return '清理失败，请重试'
    return null
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">我的文档</h1>
          <div className="page-subtitle">
            {isGuest ? '此游客会话中的 PDF' : '在这里整理资料，继续上次的阅读。'}
          </div>
        </div>
        <UploadButton onUploaded={(id) => navigate(`/reader/${id}`)} />
      </div>

      {/* 容量面板 */}
      <div className="card capacity-panel" style={{ marginBottom: 16 }}>
        <div className="capacity-item">
          文档数量
          <strong>
            {docs.length} / {limits.fileLimit}
          </strong>
        </div>
        <div className="capacity-item">
          已用存储
          <strong>
            {formatBytes(storageUsed)} / {formatBytes(limits.storageLimit)}
          </strong>
        </div>
        <div className="capacity-bar" title="存储占用">
            <div
              className={`capacity-bar-fill ${storageRatio > 0.9 ? 'danger' : ''}`}
              style={{ width: `${Math.min(100, storageRatio * 100)}%` }}
            />
        </div>
      </div>

      {/* 筛选标签 */}
      <div className="toolbar" style={{ marginBottom: 14 }}>
        {FILTERS.map((f) => (
          <button
            key={f.key}
            className={`chip ${filter === f.key ? 'active' : ''}`}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
            <span className="chip-count">{countFor(f.key)}</span>
          </button>
        ))}
      </div>

      {/* 搜索 + 视图切换 */}
      <div className="toolbar" style={{ marginBottom: 16 }}>
        <div className="search">
          <span className="search-icon">
            <IconSearch size={16} />
          </span>
          <input
            className="input"
            value={search}
            placeholder="按文件名搜索…"
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="view-toggle">
          <button
            className={`icon-btn ${view === 'grid' ? 'active' : ''}`}
            onClick={() => setView('grid')}
            title="网格视图"
          >
            <IconGrid size={16} />
          </button>
          <button
            className={`icon-btn ${view === 'list' ? 'active' : ''}`}
            onClick={() => setView('list')}
            title="列表视图"
          >
            <IconList size={16} />
          </button>
        </div>
      </div>

      {/* 文档列表 */}
      {filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<IconFileText size={26} />}
            title={docs.length === 0 ? '还没有文档' : '没有匹配的文档'}
          >
            {docs.length === 0 ? '点击右上角「上传 PDF」开始' : '试试调整筛选或搜索条件'}
          </EmptyState>
        </div>
      ) : view === 'grid' ? (
        <div className="doc-grid">
          {filtered.map((d) => (
            <div
              key={d.id}
              className="doc-card"
              onClick={() => navigate(`/reader/${d.id}`)}
            >
              <div className="doc-card-icon">
                <IconFile size={20} />
              </div>
              <div className="doc-card-name" title={d.filename}>
                {d.filename}
              </div>
              <div className="doc-card-meta">
                <span>{formatBytes(d.size)}</span>
                <span>
                  {d.page_count != null ? `${d.page_count} 页` : '—'} ·{' '}
                  {formatTime(d.created_at)}
                </span>
              </div>
              {renderStatusHint(d) && (
                <div className="alert alert-warning">
                  <IconWarning size={14} />
                  <span>{renderStatusHint(d)}</span>
                </div>
              )}
              <div className="doc-card-foot">
                <StatusTag status={d.status as DocStatus} />
                {renderActions(d)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="card">
          {filtered.map((d) => (
            <div
              key={d.id}
              className="doc-row"
              onClick={() => navigate(`/reader/${d.id}`)}
            >
              <div className="cell cell-name">
                <span className="doc-card-icon" style={{ width: 34, height: 34 }}>
                  <IconFile size={16} />
                </span>
                <span title={d.filename}>{d.filename}</span>
              </div>
              <div className="cell cell-head">
                <StatusTag status={d.status as DocStatus} />
              </div>
              <div className="cell">{formatBytes(d.size)}</div>
              <div className="cell">{d.page_count != null ? `${d.page_count} 页` : '—'}</div>
              <div className="cell">{formatTime(d.created_at)}</div>
              <div className="cell">{renderActions(d)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
