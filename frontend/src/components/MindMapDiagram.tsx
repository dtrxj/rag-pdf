import { useRef, useState } from 'react'
import type { ReaderInsight } from '../api/documents'
import { downloadBlob } from '../lib/download'
import { useToast } from '../store/toast'

const WIDTH = 320
const COLORS = {
  root: { fill: '#135e54', stroke: '#135e54', text: '#ffffff' },
  branch: { fill: '#e1f2ec', stroke: '#619989', text: '#17483e' },
  item: { fill: '#ffffff', stroke: '#aac9be', text: '#243833' },
}

function wrapLabel(label: string, available: number) {
  const lines: string[] = []
  let line = ''
  let width = 0
  for (const character of label.replace(/\s+/g, ' ').trim()) {
    const size = /^[\x00-\x7f]$/.test(character) ? 8 : 14
    if (width + size > available) {
      lines.push(line.trim())
      line = ''
      width = 0
    }
    line += character
    width += size
  }
  lines.push(line.trim())
  return lines
}

function diagramNode(kind: keyof typeof COLORS, label: string, x: number, y: number, width: number) {
  const lines = wrapLabel(label, width - (kind === 'branch' ? 46 : 24))
  return { kind, label, x, y, width, lines, height: Math.max(34, lines.length * 18 + 14) }
}

async function toPng(source: Blob, height: number) {
  const url = URL.createObjectURL(source)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = WIDTH * 2
    canvas.height = height * 2
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas unavailable')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) =>
      blob ? resolve(blob) : reject(new Error('PNG unavailable')), 'image/png'))
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function MindMapDiagram({ map, filename }: { map: NonNullable<ReaderInsight['mindmap']>; filename: string }) {
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set())
  const [exporting, setExporting] = useState(false)
  const svg = useRef<SVGSVGElement>(null)
  const { toast } = useToast()
  const root = diagramNode('root', map.title, 18, 16, WIDTH - 36)
  let y = root.y + root.height + 18
  const branches = map.branches.map((branch, index) => {
    const header = diagramNode('branch', branch.title, 45, y, WIDTH - 61)
    y += header.height + 9
    const items = (collapsed.has(index) ? [] : branch.items).map((label) => {
      const item = diagramNode('item', label, 73, y, WIDTH - 89)
      y += item.height + 7
      return item
    })
    y += 7
    return { header, items }
  })
  const height = y
  const count = 1 + map.branches.reduce((sum, branch) => sum + 1 + branch.items.length, 0)

  const toggle = (index: number) => setCollapsed((current) => {
    const next = new Set(current)
    if (next.has(index)) next.delete(index)
    else next.add(index)
    return next
  })

  const exportMap = async (format: 'svg' | 'png') => {
    if (!svg.current) return
    setExporting(true)
    try {
      const source = new Blob([new XMLSerializer().serializeToString(svg.current)], { type: 'image/svg+xml;charset=utf-8' })
      const blob = format === 'svg' ? source : await toPng(source, height)
      downloadBlob(blob, `${filename.replace(/\.pdf$/i, '')}-思维导图.${format}`)
    } catch {
      toast('导出失败，请重试', 'error')
    } finally {
      setExporting(false)
    }
  }

  const renderNode = ({ kind, label, x, y, width, height, lines }: ReturnType<typeof diagramNode>) => {
    const color = COLORS[kind]
    return (
      <>
        <title>{label}</title>
        <rect x={x} y={y} width={width} height={height} rx={kind === 'item' ? 6 : 9}
          fill={color.fill} stroke={color.stroke} />
        <text x={x + 12} y={y + 21} fill={color.text} fontWeight={kind === 'item' ? 400 : 650}>
          {lines.map((line, index) => <tspan x={x + 12} dy={index === 0 ? 0 : 18} key={index}>{line}</tspan>)}
        </text>
      </>
    )
  }

  return (
    <div className="reader-mindmap">
      <div className="mindmap-actions">
        <span>{count} 个节点</span>
        <button type="button" className="btn btn-secondary btn-sm" disabled={exporting}
          onClick={() => void exportMap('png')}>导出 PNG</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={exporting}
          onClick={() => void exportMap('svg')}>导出 SVG</button>
      </div>
      <div className="mindmap-scroll" tabIndex={0} aria-label="思维导图，可滚动">
        <svg ref={svg} width={WIDTH} height={height} viewBox={`0 0 ${WIDTH} ${height}`}
          fontFamily="system-ui, sans-serif" fontSize={13} role="group" aria-label={map.title}>
          <rect width={WIDTH} height={height} rx={12} fill="#f1f7f4" />
          {renderNode(root)}
          {branches.map(({ header, items }, index) => {
            const middle = header.y + header.height / 2
            const expanded = !collapsed.has(index)
            return (
              <g key={index}>
                <path d={`M30 ${root.y + root.height} V${middle} H${header.x}`}
                  stroke="#6b9d8b" fill="none" />
                <g className="mindmap-branch" tabIndex={0} role="button" aria-expanded={expanded}
                  aria-label={header.label} onClick={() => toggle(index)} onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      toggle(index)
                    }
                  }}>
                  {renderNode(header)}
                  <text x={header.x + header.width - 18} y={middle + 4} textAnchor="middle"
                    aria-hidden="true" fill="#17483e">{expanded ? '−' : '+'}</text>
                </g>
                {items.map((item, itemIndex) => (
                  <g key={itemIndex}>
                    <path d={`M57 ${header.y + header.height} V${item.y + item.height / 2} H${item.x}`}
                      stroke="#6b9d8b" fill="none" />
                    {renderNode(item)}
                  </g>
                ))}
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
