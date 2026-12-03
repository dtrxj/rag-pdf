import { API_BASE, apiFetch, apiRequest } from './client'
import type { QaRecord } from '../types'

export interface UploadResponse {
  document_id: string
}

/** 后端返回的文档元数据（不含前端扩展的 warning / cleaning 等字段）。 */
export interface BackendDocument {
  id: string
  filename: string
  status: 'uploading' | 'parsing' | 'ready' | 'failed'
  file_available?: boolean
  size_bytes: number
  page_count: number | null
  error: string | null
  created_at: string
}

export function uploadDocument(file: File): Promise<UploadResponse> {
  const form = new FormData()
  form.append('file', file)
  return apiFetch<UploadResponse>('/documents', { method: 'POST', body: form })
}

export function listDocuments(): Promise<BackendDocument[]> {
  return apiFetch<BackendDocument[]>('/documents')
}

export function getDocument(id: string): Promise<BackendDocument> {
  return apiFetch<BackendDocument>(`/documents/${id}`)
}

export function documentPdfSource(id: string) {
  return {
    url: `${API_BASE}/documents/${id}/file`,
    withCredentials: true,
  }
}

export type PdfExportFormat = 'pdf' | 'png' | 'jpg' | 'txt' | 'docx'

export interface PdfExportPage {
  number: number
  rotation?: number
  label?: string
  position?: 'top' | 'bottom'
}

export async function exportDocument(id: string, format: PdfExportFormat, pages: PdfExportPage[]) {
  const response = await apiRequest(`/documents/${id}/export`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format, pages }),
  })
  return response.blob()
}

export function deleteDocument(
  id: string,
): Promise<{ document_id: string; deleted: boolean }> {
  return apiFetch(`/documents/${id}`, { method: 'DELETE' })
}

export function reindexDocument(id: string): Promise<UploadResponse> {
  return apiFetch<UploadResponse>(`/documents/${id}/reindex`, {
    method: 'POST',
  })
}

export function getPageText(
  id: string,
  page: number,
): Promise<{ document_id: string; page_number: number; content: string }> {
  return apiFetch(`/documents/${id}/pages/${page}`)
}

export function listQa(id: string): Promise<QaRecord[]> {
  return apiFetch<QaRecord[]>(`/documents/${id}/qa`)
}

export type InsightKind = 'overview' | 'translation' | 'mindmap'
export type TranslationLanguage = 'en' | 'zh' | 'ja'

export interface ReaderInsight {
  text: string
  mindmap: { title: string; branches: { title: string; items: string[] }[] } | null
  pages: number[]
}

export function getReaderInsight(
  id: string, request: { kind: InsightKind; page?: number; language?: TranslationLanguage }, signal: AbortSignal,
): Promise<ReaderInsight> {
  return apiFetch(`/documents/${id}/insights`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal,
  })
}
