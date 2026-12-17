import { openWorkbook } from './workbook'

type Request = { id: number; bytes: ArrayBuffer; fileName: string }
const scope = self as unknown as { onmessage: ((event: MessageEvent<Request>) => void) | null; postMessage: (message: unknown) => void }

scope.onmessage = event => {
  const { id, bytes, fileName } = event.data
  try {
    scope.postMessage({ id, workbook: openWorkbook(new Uint8Array(bytes), fileName) })
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : 'That file could not be opened.' })
  }
}
