import { openWorkbook, type Workbook } from '@/lib/excel/workbook'

let worker: Worker | null = null
let next = 0

/** Unzips and reads the workbook in a background thread so large files don't freeze the page; falls back to this thread when workers aren't available. */
export async function openInWorker(bytes: ArrayBuffer, fileName: string): Promise<Workbook> {
  if (typeof Worker === 'undefined' || bytes.byteLength < 400_000) return openWorkbook(new Uint8Array(bytes), fileName)
  try {
    worker ??= new Worker(new URL('../../../lib/excel/workbook.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return openWorkbook(new Uint8Array(bytes), fileName)
  }
  const id = ++next
  const current = worker
  return new Promise<Workbook>((resolve, reject) => {
    const onMessage = (event: MessageEvent<{ id: number; workbook?: Workbook; error?: string }>) => {
      if (event.data.id !== id) return
      current.removeEventListener('message', onMessage)
      current.removeEventListener('error', onError)
      if (event.data.workbook) resolve(event.data.workbook)
      else reject(new Error(event.data.error ?? 'That file could not be opened.'))
    }
    const onError = () => {
      current.removeEventListener('message', onMessage)
      current.removeEventListener('error', onError)
      worker = null
      try { resolve(openWorkbook(new Uint8Array(bytes), fileName)) } catch (error) { reject(error) }
    }
    current.addEventListener('message', onMessage)
    current.addEventListener('error', onError)
    current.postMessage({ id, bytes: bytes.slice(0), fileName })
  })
}
