import type { DocStatus } from '../../types'
import { STATUS_LABEL, statusClass } from '../../lib/status'

export function StatusTag({ status }: { status: DocStatus }) {
  return (
    <span className={`tag ${statusClass(status)}`}>{STATUS_LABEL[status]}</span>
  )
}
