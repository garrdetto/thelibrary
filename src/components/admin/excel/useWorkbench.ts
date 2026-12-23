import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { analyze, type Analysis } from '@/lib/excel/analyze'
import { readWorkbook, type Parts, type Workbook } from '@/lib/excel/workbook'
import { openInWorker } from './openInWorker'
import { saveWorkbook } from '@/lib/excel/edits'
import { blankWorkbook, workbookFromDelimited } from '@/lib/excel/new-book'

export type Selection = { sheet: string; row: number; col: number; endRow: number; endCol: number }
type FileHandle = { name: string; getFile: () => Promise<File>; createWritable?: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }> }
type HistoryEntry = { parts: Parts; label: string }

const HISTORY_LIMIT = 200
const HISTORY_CHARACTERS = 300_000_000

/** Keeps up to 200 steps, fewer when a large workbook would make the history itself large. */
function trimHistory(items: HistoryEntry[]) {
  let size = 0, from = items.length
  while (from > 0 && items.length - from < HISTORY_LIMIT) {
    const older = items[from - 1].parts, newer = items[from]?.parts
    if (newer) for (const [path, part] of older) if (newer.get(path) !== part) size += part.length
    if (size > HISTORY_CHARACTERS && items.length - from >= 5) break
    from--
  }
  return from ? items.slice(from) : items
}

export function useWorkbench() {
  const [workbook, setWorkbook] = useState<Workbook | null>(null)
  const [past, setPast] = useState<HistoryEntry[]>([])
  const [future, setFuture] = useState<HistoryEntry[]>([])
  const [savedParts, setSavedParts] = useState<Parts | null>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const handle = useRef<FileHandle | null>(null)
  const analysisCache = useRef<{ workbook: Workbook; analysis: Analysis } | null>(null)

  const dirty = Boolean(workbook && savedParts && workbook.parts !== savedParts)

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const show = useCallback((opened: Workbook, saved: Parts | null) => {
    setWorkbook(opened)
    setSavedParts(saved)
    setPast([])
    setFuture([])
    const first = opened.sheets.find(sheet => sheet.state === 'visible') ?? opened.sheets[0]
    setSelection(first ? { sheet: first.name, row: 1, col: 1, endRow: 1, endCol: 1 } : null)
  }, [])

  const create = useCallback(() => {
    handle.current = null
    const parts = blankWorkbook()
    show(readWorkbook(parts, 'New workbook.xlsx'), parts)
    setMessage(null)
  }, [show])

  const load = useCallback(async (file: File, fileHandle: FileHandle | null = null) => {
    if (/\.(csv|tsv|tab|txt)$/i.test(file.name)) {
      setBusy('Reading the file…')
      await new Promise(resolve => setTimeout(resolve, 20))
      try {
        const base = file.name.replace(/\.[^.]+$/, '')
        const bytes = new Uint8Array(await file.arrayBuffer())
        let text: string
        try { text = new TextDecoder(bytes[0] === 0xFF && bytes[1] === 0xFE ? 'utf-16le' : 'utf-8', { fatal: true }).decode(bytes) } catch { text = new TextDecoder('windows-1252').decode(bytes) }
        handle.current = null
        show(readWorkbook(workbookFromDelimited(text, base), `${base}.xlsx`), new Map())
        setMessage({ tone: 'ok', text: 'Opened without Excel’s rewriting: codes keep their leading zeros and all their digits, and nothing was turned into a date. Save a copy to keep it as .xlsx.' })
      } catch (error) {
        setMessage({ tone: 'error', text: error instanceof Error ? error.message : 'That file could not be opened.' })
      } finally { setBusy(null) }
      return
    }
    if (!/\.(xlsx|xlsm|xltx|xltm)$/i.test(file.name)) { setMessage({ tone: 'error', text: 'Open an .xlsx, .xlsm, .xltx, .xltm, .csv or .tsv file. Older .xls and binary .xlsb files can be saved as .xlsx or .xlsm from Excel first.' }); return }
    setBusy('Opening the workbook…')
    await new Promise(resolve => setTimeout(resolve, 20))
    try {
      const opened = await openInWorker(await file.arrayBuffer(), file.name)
      handle.current = fileHandle
      show(opened, opened.parts)
      setMessage(opened.warnings.length ? { tone: 'error', text: opened.warnings.join(' ') } : null)
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : 'That file could not be opened.' })
    } finally { setBusy(null) }
  }, [show])

  /** Makes a change and returns why it couldn't be made, or null. */
  const attempt = useCallback((label: string, change: (current: Workbook) => Parts): string | null => {
    if (!workbook) return 'Open a workbook first.'
    try {
      const parts = change(workbook)
      if (parts === workbook.parts) return null
      const next = readWorkbook(parts, workbook.fileName, workbook)
      setPast(items => trimHistory([...items, { parts: workbook.parts, label }]))
      setFuture([])
      setWorkbook(next)
      setMessage({ tone: 'ok', text: `${label}. Undo with Ctrl+Z.` })
      return null
    } catch (error) {
      return error instanceof Error ? error.message : 'That change could not be made.'
    }
  }, [workbook])

  const apply = useCallback((label: string, change: (current: Workbook) => Parts) => {
    let changed = false
    const problem = attempt(label, current => { const parts = change(current); changed = parts !== current.parts; return parts })
    if (problem) setMessage({ tone: 'error', text: problem })
    return changed && !problem
  }, [attempt])

  const undo = useCallback(() => {
    if (!workbook || !past.length) return
    const last = past[past.length - 1]
    setPast(items => items.slice(0, -1))
    setFuture(items => [{ parts: workbook.parts, label: last.label }, ...items])
    setWorkbook(readWorkbook(last.parts, workbook.fileName, workbook))
    setMessage({ tone: 'ok', text: `Undid: ${last.label}.` })
  }, [workbook, past])

  const redo = useCallback(() => {
    if (!workbook || !future.length) return
    const [next, ...rest] = future
    setFuture(rest)
    setPast(items => [...items, { parts: workbook.parts, label: next.label }])
    setWorkbook(readWorkbook(next.parts, workbook.fileName, workbook))
    setMessage({ tone: 'ok', text: `Redid: ${next.label}.` })
  }, [workbook, future])

  /** Goes straight to a step of the history: 0 is the file as opened, each later number one more change. */
  const jump = useCallback((step: number) => {
    if (!workbook || step === past.length) return
    const states = [...past.map(item => item.parts), workbook.parts, ...future.map(item => item.parts)]
    const labels = [...past.map(item => item.label), ...future.map(item => item.label)]
    if (!states[step]) return
    setPast(states.slice(0, step).map((parts, index) => ({ parts, label: labels[index] })))
    setFuture(states.slice(step + 1).map((parts, index) => ({ parts, label: labels[step + index] })))
    setWorkbook(readWorkbook(states[step], workbook.fileName, workbook))
    setMessage({ tone: 'ok', text: step ? `Went to: ${labels[step - 1]}.` : 'Went back to the file as opened.' })
  }, [workbook, past, future])

  const analysis = useCallback(() => {
    if (!workbook) return null
    if (analysisCache.current?.workbook === workbook) return analysisCache.current.analysis
    const result = analyze(workbook)
    analysisCache.current = { workbook, analysis: result }
    return result
  }, [workbook])

  const copyName = useMemo(() => {
    if (!workbook) return 'workbook.xlsx'
    const dot = workbook.fileName.lastIndexOf('.')
    if (!handle.current && workbook.fileName === 'New workbook.xlsx') return workbook.fileName
    return `${workbook.fileName.slice(0, dot)} (edited)${workbook.fileName.slice(dot)}`
  }, [workbook])

  const blob = useCallback(() => {
    if (!workbook) return null
    const type = /\.xlsm$/i.test(workbook.fileName) ? 'application/vnd.ms-excel.sheet.macroEnabled.12' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    return new Blob([saveWorkbook(workbook.parts)], { type })
  }, [workbook])

  const download = useCallback(() => {
    const data = blob()
    if (!data || !workbook) return
    const url = URL.createObjectURL(data)
    const link = document.createElement('a')
    link.href = url
    link.download = copyName
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
    setSavedParts(workbook.parts)
    setMessage({ tone: 'ok', text: `Saved a copy as ${copyName}.` })
  }, [blob, copyName, workbook])

  const saveOver = useCallback(async () => {
    const data = blob()
    if (!data || !workbook || !handle.current?.createWritable) return
    if (!window.confirm(`Replace ${handle.current.name} on your computer with this edited version? Close it in Excel first. This can’t be undone from here.`)) return
    setBusy('Saving…')
    try {
      const writable = await handle.current.createWritable()
      await writable.write(data)
      await writable.close()
      setSavedParts(workbook.parts)
      setMessage({ tone: 'ok', text: `Saved over ${handle.current.name}.` })
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error && /lock|busy|in use/i.test(error.message) ? 'The file is open in another program. Close it in Excel and try again.' : 'The file could not be saved there. Save a copy instead.' })
    } finally { setBusy(null) }
  }, [blob, workbook])

  const close = useCallback(() => {
    if (dirty && !window.confirm('Close without saving your changes?')) return
    setWorkbook(null)
    setSavedParts(null)
    setPast([])
    setFuture([])
    setSelection(null)
    handle.current = null
    analysisCache.current = null
  }, [dirty])

  return {
    workbook, selection, setSelection, message, setMessage, busy, setBusy, load, create, apply, attempt, undo, redo, jump, steps: { done: past.map(item => item.label), undone: future.map(item => item.label) }, canUndo: past.length > 0, canRedo: future.length > 0,
    undoLabel: past.at(-1)?.label ?? null, dirty, analysis, download, saveOver, canSaveOver: Boolean(handle.current?.createWritable), copyName, close,
  }
}

export type Workbench = ReturnType<typeof useWorkbench>
