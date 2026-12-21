import { buildFairBoard, type BoardInput } from './board'
import { parseSackmannCsv, type Tour } from './tennis'

type Message = { id: number; type: 'price'; input: BoardInput } | { id: number; type: 'parse'; texts: string[]; tour: Tour }

const scope = self as unknown as { onmessage: ((event: MessageEvent<Message>) => void) | null; postMessage: (message: unknown) => void }

scope.onmessage = event => {
  const message = event.data
  try {
    const result = message.type === 'parse' ? message.texts.flatMap(text => parseSackmannCsv(text, message.tour)) : buildFairBoard(message.input)
    scope.postMessage({ id: message.id, result })
  } catch (error) {
    scope.postMessage({ id: message.id, error: error instanceof Error ? error.message : 'The pricing engine stopped.' })
  }
}
