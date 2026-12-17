export const MAX_ROW = 1_048_576
export const MAX_COL = 16_384

export type Area = { r1: number; c1: number; r2: number; c2: number }

export function colToIndex(letters: string) {
  let index = 0
  for (const char of letters.toUpperCase()) index = index * 26 + (char.charCodeAt(0) - 64)
  return index
}

export function indexToCol(index: number) {
  let letters = ''
  for (let value = index; value > 0; value = Math.floor((value - 1) / 26)) letters = String.fromCharCode(65 + ((value - 1) % 26)) + letters
  return letters
}

export function cellName(row: number, col: number) {
  return `${indexToCol(col)}${row}`
}

export function parseCell(ref: string): { row: number; col: number } | null {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(ref.trim())
  if (!match) return null
  const col = colToIndex(match[1])
  const row = Number(match[2])
  if (col < 1 || col > MAX_COL || row < 1 || row > MAX_ROW) return null
  return { row, col }
}

export function parseArea(ref: string): Area | null {
  const text = ref.trim().replace(/\$/g, '')
  const [left, right = left] = text.split(':')
  const a = parseCell(left), b = parseCell(right)
  if (a && b) return normalize({ r1: a.row, c1: a.col, r2: b.row, c2: b.col })
  if (/^[A-Za-z]{1,3}$/.test(left) && /^[A-Za-z]{1,3}$/.test(right)) return normalize({ r1: 1, c1: colToIndex(left), r2: MAX_ROW, c2: colToIndex(right) })
  if (/^\d+$/.test(left) && /^\d+$/.test(right)) return normalize({ r1: Number(left), c1: 1, r2: Number(right), c2: MAX_COL })
  return null
}

export function normalize(area: Area): Area {
  return { r1: Math.min(area.r1, area.r2), c1: Math.min(area.c1, area.c2), r2: Math.max(area.r1, area.r2), c2: Math.max(area.c1, area.c2) }
}

export function areaName(area: Area) {
  if (area.r1 === 1 && area.r2 === MAX_ROW) return `${indexToCol(area.c1)}:${indexToCol(area.c2)}`
  if (area.c1 === 1 && area.c2 === MAX_COL) return `${area.r1}:${area.r2}`
  const first = cellName(area.r1, area.c1)
  return area.r1 === area.r2 && area.c1 === area.c2 ? first : `${first}:${cellName(area.r2, area.c2)}`
}

export function parseSqref(sqref: string): Area[] {
  return sqref.split(/\s+/).filter(Boolean).map(parseArea).filter((area): area is Area => Boolean(area))
}

export function sqrefText(areas: Area[]) {
  return areas.map(areaName).join(' ')
}

export const contains = (area: Area, row: number, col: number) => row >= area.r1 && row <= area.r2 && col >= area.c1 && col <= area.c2
export const overlaps = (a: Area, b: Area) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2
export const areaCells = (area: Area) => (area.r2 - area.r1 + 1) * (area.c2 - area.c1 + 1)

export function anchorOf(areas: Area[]) {
  const first = areas[0]
  return first ? { row: first.r1, col: first.c1 } : { row: 1, col: 1 }
}

export function compressAreas(input: Area[]): Area[] {
  let areas = input.map(normalize)
  const key = (area: Area) => `${area.r1},${area.c1},${area.r2},${area.c2}`
  areas = [...new Map(areas.map(area => [key(area), area])).values()]
  if (areas.length <= 400) areas = areas.filter(area => !areas.some(other => other !== area && other.r1 <= area.r1 && other.c1 <= area.c1 && other.r2 >= area.r2 && other.c2 >= area.c2))
  for (let before = Infinity; areas.length < before;) {
    before = areas.length
    for (const vertical of [true, false]) {
      areas.sort((a, b) => vertical ? a.c1 - b.c1 || a.c2 - b.c2 || a.r1 - b.r1 : a.r1 - b.r1 || a.r2 - b.r2 || a.c1 - b.c1)
      const merged: Area[] = []
      for (const area of areas) {
        const last = merged[merged.length - 1]
        if (last && vertical && last.c1 === area.c1 && last.c2 === area.c2 && area.r1 <= last.r2 + 1) { last.r2 = Math.max(last.r2, area.r2); continue }
        if (last && !vertical && last.r1 === area.r1 && last.r2 === area.r2 && area.c1 <= last.c2 + 1) { last.c2 = Math.max(last.c2, area.c2); continue }
        merged.push({ ...area })
      }
      areas = merged
    }
  }
  return areas.sort((a, b) => a.r1 - b.r1 || a.c1 - b.c1)
}
