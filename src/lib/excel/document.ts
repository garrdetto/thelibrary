import { formulaPatterns, type Analysis } from './analyze'
import { areaName } from './refs'
import { outline } from './vba-tools'
import type { Workbook } from './workbook'

const escape = (text: string) => text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]!)
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')

type Section = { title: string; intro?: string; table?: { head: string[]; rows: string[][]; code?: number[] }; code?: { label: string; text: string }[] }

function sections(workbook: Workbook, analysis: Analysis, options: { includeCode: boolean }): Section[] {
  const out: Section[] = []
  out.push({
    title: 'Sheets',
    table: { head: ['Sheet', 'Used range', 'Formulas', 'Distinct formulas', 'Cond. formats', 'Drop-downs', 'Tables', 'Visible'], rows: workbook.sheets.map(sheet => [sheet.name, sheet.maxRow ? areaName({ r1: 1, c1: 1, r2: sheet.maxRow, c2: sheet.maxCol }) : 'empty', String(sheet.formulaCells.length), String(formulaPatterns(sheet).length), String(sheet.cf.length), String(sheet.validations.length), sheet.tables.join(', ') || '–', sheet.state === 'visible' ? 'yes' : sheet.state]) },
  })
  if (analysis.links.length) out.push({ title: 'How the sheets link', intro: 'Each row is a sheet that reads from another sheet.', table: { head: ['Sheet', 'Reads from', 'References', 'Through'], rows: analysis.links.map(link => [link.from, link.to, String(link.count), link.kinds.join(', ')]) } })
  if (workbook.externalBooks.size) out.push({ title: 'Other workbooks this file links to', table: { head: ['Link', 'File'], rows: [...workbook.externalBooks].map(([index, target]) => [`[${index}]`, target]) } })
  for (const sheet of workbook.sheets) {
    const patterns = formulaPatterns(sheet).sort((a, b) => b.count - a.count).slice(0, 60)
    if (patterns.length) out.push({ title: `${sheet.name}: formulas`, intro: patterns.length === 60 ? 'The 60 most-used formulas, each shown as written in its first cell.' : 'Every formula, each shown as written in its first cell.', table: { head: ['Cells', 'Count', 'Formula'], rows: patterns.map(pattern => [pattern.range.length > 80 ? `${pattern.range.slice(0, 80)}…` : pattern.range, String(pattern.count), `=${pattern.formula}`]), code: [2] } })
    if (sheet.cf.length) out.push({ title: `${sheet.name}: conditional formats`, intro: 'In priority order.', table: { head: ['#', 'Applies to', 'Rule', 'Formula', 'Format', 'Stop if true'], rows: [...sheet.cf].sort((a, b) => a.priority - b.priority).map((rule, index) => { const dxf = rule.dxfId !== null ? workbook.dxfs[rule.dxfId] : undefined; return [String(index + 1), rule.sqref, `${rule.type}${rule.operator ? ` ${rule.operator}` : ''}`, rule.formulas.map(formula => `=${formula}`).join(' ; ') || '–', dxf ? [dxf.fill && `fill ${dxf.fill}`, dxf.font && `text ${dxf.font}`, dxf.bold && 'bold'].filter(Boolean).join(', ') || 'format' : rule.type, rule.stopIfTrue ? 'yes' : ''] }), code: [3] } })
    if (sheet.validations.length) out.push({ title: `${sheet.name}: drop-downs and validation`, table: { head: ['Cells', 'Type', 'Rule'], rows: sheet.validations.map(item => [item.sqref, `${item.type}${item.operator ? ` ${item.operator}` : ''}`, item.formulas.map(formula => `=${formula}`).join(' ; ')]), code: [2] } })
  }
  if (workbook.names.length) out.push({ title: 'Named ranges', table: { head: ['Name', 'Scope', 'Refers to'], rows: workbook.names.filter(name => !name.name.startsWith('_xlnm._FilterDatabase')).map(name => [name.name, name.scope ?? 'Workbook', `=${name.refersTo}`]), code: [2] } })
  if (workbook.vba) {
    out.push({ title: 'Macros', table: { head: ['Module', 'Kind', 'Lines', 'Procedures'], rows: workbook.vba.modules.map(module => [module.name, module.kind, String(module.code ? module.code.split(/\r?\n/).length : 0), outline(module.code).map(proc => `${proc.kind} ${proc.name}`).join(', ') || '–']) } })
    if (options.includeCode) out.push({ title: 'Macro code', code: workbook.vba.modules.filter(module => module.code.trim()).map(module => ({ label: module.name, text: module.code })) })
  }
  if (analysis.insights.length) out.push({ title: 'Findings', table: { head: ['Severity', 'Sheet', 'Finding', 'Where'], rows: analysis.insights.map(item => [item.severity, item.sheet ?? '–', item.title, item.refs.join(', ')]) } })
  return out
}

export function workbookDocument(workbook: Workbook, analysis: Analysis, format: 'html' | 'md', options = { includeCode: true }) {
  const title = `Workbook documentation: ${workbook.fileName}`
  const parts = sections(workbook, analysis, options)
  const summary = `${workbook.sheets.length} sheets · ${analysis.stats.formulas} formulas (${analysis.stats.patterns} distinct) · ${analysis.stats.rules} conditional formats · ${analysis.stats.validations} drop-downs · ${analysis.stats.names} names${workbook.vba ? ` · ${workbook.vba.modules.length} macro modules` : ''}`
  const note = 'Generated from the workbook’s structure only: formulas, rules, names and macros. Cell values are not included.'
  if (format === 'md') {
    const lines = [`# ${title}`, '', summary, '', `_${note}_`, '']
    for (const section of parts) {
      lines.push(`## ${section.title}`, '')
      if (section.intro) lines.push(section.intro, '')
      if (section.table) {
        lines.push(`| ${section.table.head.join(' | ')} |`, `| ${section.table.head.map(() => '---').join(' | ')} |`)
        for (const row of section.table.rows) lines.push(`| ${row.map((item, index) => section.table!.code?.includes(index) ? `\`${cell(item).replace(/`/g, '\\`')}\`` : cell(item)).join(' | ')} |`)
        lines.push('')
      }
      for (const block of section.code ?? []) lines.push(`### ${block.label}`, '', '```vb', block.text.replace(/\r\n/g, '\n'), '```', '')
    }
    return lines.join('\n')
  }
  const body = parts.map(section => `<section><h2>${escape(section.title)}</h2>${section.intro ? `<p>${escape(section.intro)}</p>` : ''}${section.table ? `<table><thead><tr>${section.table.head.map(item => `<th>${escape(item)}</th>`).join('')}</tr></thead><tbody>${section.table.rows.map(row => `<tr>${row.map((item, index) => `<td${section.table!.code?.includes(index) ? ' class="code"' : ''}>${escape(item)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : ''}${(section.code ?? []).map(block => `<details open><summary>${escape(block.label)}</summary><pre>${escape(block.text)}</pre></details>`).join('')}</section>`).join('')
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>body{font:15px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;color:#1d2433;margin:32px auto;max-width:1100px;padding:0 20px}h1{font-size:26px;margin:0 0 6px}h2{font-size:19px;margin:32px 0 10px;border-bottom:1px solid #d7dbe3;padding-bottom:6px}p{margin:6px 0}.note{color:#5b6475;font-size:14px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{border:1px solid #d7dbe3;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f2f4f8}td.code,pre{font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}pre{background:#f6f8fa;border:1px solid #d7dbe3;border-radius:6px;padding:10px;white-space:pre-wrap}summary{cursor:pointer;font-weight:600;margin:8px 0}@media print{details{break-inside:avoid}section{break-inside:auto}}</style></head><body><h1>${escape(title)}</h1><p>${escape(summary)}</p><p class="note">${escape(note)}</p>${body}</body></html>`
}
