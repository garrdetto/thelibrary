import type { CfRule, Workbook } from '@/lib/excel/workbook'

const scaleTypes: Record<string, string> = { colorScale: 'Colour scale', dataBar: 'Data bar', iconSet: 'Icon set' }

export function RuleSwatch({ workbook, rule }: { workbook: Workbook; rule: CfRule }) {
  if (scaleTypes[rule.type]) return <span className="xw-swatch" style={{ background: rule.type === 'colorScale' ? 'linear-gradient(90deg,#f8696b,#ffeb84,#63be7b)' : undefined }}>{scaleTypes[rule.type]}</span>
  const dxf = rule.dxfId !== null ? workbook.dxfs[rule.dxfId] : undefined
  if (!dxf) return <span className="xw-swatch">No format</span>
  return <span className="xw-swatch" style={{ background: dxf.fill ?? undefined, color: dxf.font ?? undefined, fontWeight: dxf.bold ? 700 : undefined, fontStyle: dxf.italic ? 'italic' : undefined, textDecoration: [dxf.underline ? 'underline' : '', dxf.strike ? 'line-through' : ''].join(' ').trim() || undefined }}>AaBb</span>
}
