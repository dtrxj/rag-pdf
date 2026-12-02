import { useRef, useState } from 'react'
import { useDocuments } from '../store/documents'
import { useToast } from '../store/toast'
import { IconUpload } from './icons'
import { Modal } from './ui/Modal'

interface Props {
  onUploaded?: (id: string) => void
  className?: string
  label?: string
  disabled?: boolean
}

export function UploadButton({
  onUploaded,
  className = 'btn btn-primary',
  label = '上传 PDF',
  disabled,
}: Props) {
  const { upload } = useDocuments()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const [showNotice, setShowNotice] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const onFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      toast('仅支持上传 PDF 文件', 'error')
      return
    }
    setBusy(true)
    try {
      const entry = await upload(file)
      if (entry) {
        toast('上传成功，开始解析')
        onUploaded?.(entry.id)
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '上传失败，请重试', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy || disabled}
        onClick={() => setShowNotice(true)}
      >
        <IconUpload size={16} />
        {busy ? '上传中…' : label}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf,.pdf"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void onFile(file)
          e.target.value = ''
        }}
      />
      {showNotice && (
        <Modal title="上传 PDF" onClose={() => setShowNotice(false)} footer={
          <>
            <button className="btn btn-secondary" onClick={() => setShowNotice(false)}>取消</button>
            <button className="btn btn-primary" onClick={() => {
              setShowNotice(false)
              inputRef.current?.click()
            }}>选择 PDF</button>
          </>
        }>
          <p>上传后，服务器会把 PDF 的文本片段交给配置的向量服务。使用智能面板时，相关文本、问题和近期会话会交给配置的模型。</p>
          <p>每份文件最多 20 MB 或 200 页。</p>
        </Modal>
      )}
    </>
  )
}
