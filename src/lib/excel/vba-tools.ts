export type Procedure = { name: string; kind: string; line: number; scope: string }
export type VbaIssue = { line: number; level: 'error' | 'warning' | 'info'; message: string }
export type VbaSpan = { text: string; kind: 'keyword' | 'string' | 'comment' | 'number' | 'plain' }

const keywords = new Set('and as boolean byref byte byval call case const currency date debug declare dim do double each else elseif empty end enum eqv erase error event exit explicit false for friend function get global gosub goto if imp implements in integer is let lib like long loop lset me mod new next not nothing null object on option optional or paramarray preserve print private property public raiseevent redim rem resume return rset select set single static step stop string sub then to true type typeof until variant wend while with withevents xor longlong longptr ptrsafe'.split(' '))

function stripComment(line: string) {
  let quoted = false
  for (let index = 0; index < line.length; index++) {
    if (line[index] === '"') quoted = !quoted
    if (!quoted && line[index] === "'") return line.slice(0, index)
  }
  return /^\s*Rem\b/i.test(line) ? '' : line
}

function logicalLines(code: string) {
  const raw = code.split(/\r?\n/)
  const lines: { text: string; line: number }[] = []
  let buffer = '', start = 0
  raw.forEach((text, index) => {
    if (!buffer) start = index + 1
    const clean = stripComment(text)
    if (/\s_\s*$/.test(clean)) { buffer += `${clean.replace(/\s_\s*$/, '')} `; return }
    buffer += clean
    for (const part of buffer.split(/:(?=(?:[^"]*"[^"]*")*[^"]*$)(?!=)/)) lines.push({ text: part.trim(), line: start })
    buffer = ''
  })
  return lines
}

const procPattern = /^(?:(Public|Private|Friend)\s+)?(?:Static\s+)?(Sub|Function|Property\s+(?:Get|Let|Set))\s+([A-Za-z_]\w*)/i

export function outline(code: string): Procedure[] {
  return code.split(/\r?\n/).flatMap((text, index) => {
    const match = procPattern.exec(text.trim())
    return match ? [{ name: match[3], kind: match[2].replace(/\s+/, ' '), line: index + 1, scope: match[1] ?? 'Public' }] : []
  })
}

export function lintVba(code: string): VbaIssue[] {
  const issues: VbaIssue[] = []
  const lines = logicalLines(code)
  const stack: { kind: string; line: number }[] = []
  const open = (kind: string, line: number) => stack.push({ kind, line })
  const close = (kind: string, line: number, label: string) => {
    const top = stack[stack.length - 1]
    if (!top) { issues.push({ line, level: 'error', message: `${label} has no matching start.` }); return }
    if (top.kind !== kind) { issues.push({ line, level: 'error', message: `${label} closes a block started as ${top.kind} on line ${top.line}.` }); return }
    stack.pop()
  }
  const explicit = lines.some(item => /^Option\s+Explicit\b/i.test(item.text))
  const moduleLevel = new Set<string>()
  let inProc = false
  let resumeNext: number | null = null
  const assigned: { name: string; line: number; scope: Set<string> }[] = []
  let procScope = new Set<string>()
  const declare = (list: string, into: Set<string>) => {
    for (const piece of list.split(',')) { const name = /^\s*(?:ByVal\s+|ByRef\s+|Optional\s+|ParamArray\s+|WithEvents\s+)*([A-Za-z_]\w*)/i.exec(piece)?.[1]; if (name) into.add(name.toLowerCase()) }
  }
  for (const { text, line } of lines) {
    if (!text) continue
    const lower = text.toLowerCase()
    const proc = procPattern.exec(text)
    if (proc) {
      open(proc[2].toLowerCase().startsWith('property') ? 'property' : proc[2].toLowerCase(), line)
      inProc = true
      procScope = new Set<string>([proc[3].toLowerCase()])
      const params = /\(([^)]*)\)/.exec(text)?.[1]
      if (params) declare(params, procScope)
      resumeNext = null
      continue
    }
    if (/^end\s+(sub|function|property)\b/.test(lower)) {
      const kind = /^end\s+(\w+)/.exec(lower)![1]
      close(kind, line, `End ${kind[0].toUpperCase()}${kind.slice(1)}`)
      if (resumeNext !== null) issues.push({ line: resumeNext, level: 'warning', message: 'On Error Resume Next stays on until the end of the procedure; add On Error GoTo 0 after the risky line so later errors aren’t hidden.' })
      inProc = false
      resumeNext = null
      continue
    }
    if (/^(private\s+|public\s+)?(type|enum)\s+\w+/.test(lower)) { open(/(type|enum)/.exec(lower)![1], line); continue }
    if (/^end\s+(type|enum)\b/.test(lower)) { const kind = /^end\s+(\w+)/.exec(lower)![1]; close(kind, line, `End ${kind}`); continue }
    if (/^(dim|private|public|static|global|const|redim(\s+preserve)?)\s+/.test(lower) && !proc) {
      const rest = text.replace(/^(Dim|Private|Public|Static|Global|Const|ReDim(\s+Preserve)?)\s+(Const\s+)?/i, '').replace(/\([^)]*\)/g, '')
      declare(rest.replace(/=\s*[^,]+/g, ''), inProc ? procScope : moduleLevel)
      continue
    }
    if (/^if\b/.test(lower)) { if (/\bthen\s*$/.test(lower)) open('if', line); continue }
    if (/^end\s+if\b/.test(lower)) { close('if', line, 'End If'); continue }
    if (/^with\b/.test(lower)) { open('with', line); continue }
    if (/^end\s+with\b/.test(lower)) { close('with', line, 'End With'); continue }
    if (/^select\s+case\b/.test(lower)) { open('select', line); continue }
    if (/^end\s+select\b/.test(lower)) { close('select', line, 'End Select'); continue }
    const forMatch = /^for\s+(each\s+)?([A-Za-z_]\w*)/i.exec(text)
    if (forMatch) { open('for', line); assigned.push({ name: forMatch[2], line, scope: procScope }); continue }
    if (/^next\b/.test(lower)) { close('for', line, 'Next'); continue }
    if (/^do\b/.test(lower)) { open('do', line); continue }
    if (/^loop\b/.test(lower)) { close('do', line, 'Loop'); continue }
    if (/^while\b/.test(lower)) { open('while', line); continue }
    if (/^wend\b/.test(lower)) { close('while', line, 'Wend'); continue }
    if (/^on\s+error\s+resume\s+next\b/.test(lower)) resumeNext = line
    if (/^on\s+error\s+goto\s+(0|-1|\w+)/.test(lower)) resumeNext = null
    if (/\.(select|activate)\b/.test(lower) || /^selection\./.test(lower)) issues.push({ line, level: 'info', message: 'Select/Activate slows macros and depends on what is on screen; work with the range directly.' })
    const assignment = /^(?:set\s+|let\s+)?([A-Za-z_]\w*)\s*=(?!=)/i.exec(text)
    if (assignment && inProc) assigned.push({ name: assignment[1], line, scope: procScope })
  }
  for (const open of stack) issues.push({ line: open.line, level: 'error', message: `This ${open.kind === 'select' ? 'Select Case' : open.kind[0].toUpperCase() + open.kind.slice(1)} block is never closed.` })
  if (!explicit && code.trim()) issues.push({ line: 1, level: 'warning', message: 'Option Explicit is missing, so misspelled variable names silently become new variables.' })
  if (explicit) {
    const reported = new Set<string>()
    for (const item of assigned) {
      const name = item.name.toLowerCase()
      if (item.scope.has(name) || moduleLevel.has(name) || keywords.has(name) || reported.has(`${name}:${item.line}`)) continue
      reported.add(`${name}:${item.line}`)
      issues.push({ line: item.line, level: 'warning', message: `“${item.name}” may not be declared (no Dim for it in this procedure or module).` })
    }
  }
  return issues.sort((a, b) => a.line - b.line)
}

export function highlightLine(line: string): VbaSpan[] {
  const spans: VbaSpan[] = []
  let index = 0
  const push = (text: string, kind: VbaSpan['kind']) => {
    if (!text) return
    const last = spans[spans.length - 1]
    if (last && last.kind === kind && kind === 'plain') last.text += text
    else spans.push({ text, kind })
  }
  while (index < line.length) {
    const char = line[index]
    if (char === "'" || (/^Rem\b/i.test(line.slice(index)) && !line.slice(0, index).trim())) { push(line.slice(index), 'comment'); break }
    if (char === '"') {
      let end = index + 1
      while (end < line.length) { if (line[end] === '"') { if (line[end + 1] === '"') { end += 2; continue } end++; break } end++ }
      push(line.slice(index, end), 'string')
      index = end
      continue
    }
    const word = /^[A-Za-z_]\w*/.exec(line.slice(index))
    if (word) { push(word[0], keywords.has(word[0].toLowerCase()) ? 'keyword' : 'plain'); index += word[0].length; continue }
    const number = /^(&H[0-9A-F]+|\d+(\.\d+)?)/i.exec(line.slice(index))
    if (number) { push(number[0], 'number'); index += number[0].length; continue }
    push(char, 'plain')
    index++
  }
  return spans
}
