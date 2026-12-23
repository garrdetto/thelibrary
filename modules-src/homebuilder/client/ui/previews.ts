import atlas from '../../shared/previews.json'
import type { Entry } from '../editor/library'

const BASE = '/modules/homebuilder/previews/'
const places = atlas.cards as Record<string, number[]>

/** Where a card's picture sits in the preview sheets (scripts/homebuilder-previews.mjs), as background styles; null when it has none. */
export function previewOf(entry: Entry): Partial<CSSStyleDeclaration> | null {
  const id = entry.id.startsWith('paint:') ? `finish:${entry.id.split(':')[2]}` : entry.id
  const place = places[id]
  if (!place) return null
  const [sheet, column, row] = place
  const { columns, rows, file } = atlas.sheets[sheet]
  return {
    backgroundImage: `url("${BASE}${file}")`,
    backgroundSize: `${columns * 100}% ${rows * 100}%`,
    backgroundPosition: `${columns > 1 ? (column / (columns - 1)) * 100 : 0}% ${rows > 1 ? (row / (rows - 1)) * 100 : 0}%`,
  }
}
