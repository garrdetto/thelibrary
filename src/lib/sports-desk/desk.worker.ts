import { generateCombos, swapWeakestLeg } from './combos'
import { buildSportBook } from './engine'
import { hashSeed } from './math'
import { SPORT_IDS } from './sports'
import type { Combo, ComboRequest, Leg } from './types'

type Message =
  | { id: number; type: 'books'; seed: number }
  | { id: number; type: 'combos'; legs: Leg[]; request: ComboRequest }
  | { id: number; type: 'swap'; combo: Combo; legs: Leg[]; request: ComboRequest }

const scope = self as unknown as { onmessage: ((event: MessageEvent<Message>) => void) | null; postMessage: (message: unknown) => void }

scope.onmessage = event => {
  const message = event.data
  try {
    if (message.type === 'books') {
      const books: Record<string, unknown> = {}
      SPORT_IDS.forEach((sport, position) => {
        books[sport] = buildSportBook(sport, hashSeed(`${message.seed}:${sport}`))
        scope.postMessage({ id: message.id, progress: (position + 1) / SPORT_IDS.length, label: sport })
      })
      scope.postMessage({ id: message.id, done: true, books })
    } else if (message.type === 'combos') {
      const result = generateCombos(message.legs, message.request, share => scope.postMessage({ id: message.id, progress: share }))
      scope.postMessage({ id: message.id, done: true, result })
    } else {
      scope.postMessage({ id: message.id, done: true, combo: swapWeakestLeg(message.combo, message.legs, message.request) })
    }
  } catch (error) {
    scope.postMessage({ id: message.id, done: true, error: error instanceof Error ? error.message : 'The desk could not finish that.' })
  }
}
