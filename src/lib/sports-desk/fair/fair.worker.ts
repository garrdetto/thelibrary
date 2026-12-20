import { buildFairBoard, type BoardInput } from './board'

const scope = self as unknown as { onmessage: ((event: MessageEvent<{ id: number; input: BoardInput }>) => void) | null; postMessage: (message: unknown) => void }

scope.onmessage = event => {
  const { id, input } = event.data
  try {
    scope.postMessage({ id, board: buildFairBoard(input) })
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : 'The pricing engine stopped.' })
  }
}
