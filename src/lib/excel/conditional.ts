import { isError, type Matrix, type Scalar } from './calc'

export function wildcard(pattern: string) {
  return new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/~~/g, '~').replace(/\*/g, '[\\s\\S]*').replace(/\?/g, '[\\s\\S]').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?')}$`, 'i')
}

const numberIn = (value: Scalar) => typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null

/** The test a SUMIF-style criterion stands for: 5, ">=5", "<>x", "wild*", "" (blank), "<>" (not blank), without regard to case. */
export function criterionTest(criterion: Scalar): (value: Scalar) => boolean {
  if (isError(criterion)) return value => isError(value) && value.error === criterion.error
  if (criterion === null) return value => value === 0
  if (typeof criterion === 'boolean') return value => value === criterion
  if (typeof criterion === 'number') return value => numberIn(value) === criterion
  const match = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(criterion)!
  const op = match[1] ?? '', rest = match[2]
  if (rest === '') return op === '=' ? value => value === null : op === '<>' ? value => value !== null : op ? () => false : value => value === null || value === ''
  const number = numberIn(rest)
  if (op && op !== '=' && op !== '<>') {
    if (number !== null) return value => typeof value === 'number' && (op === '<' ? value < number : op === '>' ? value > number : op === '<=' ? value <= number : value >= number)
    const text = rest.toLowerCase()
    return value => { if (typeof value !== 'string') return false; const order = value.toLowerCase().localeCompare(text); return op === '<' ? order < 0 : op === '>' ? order > 0 : op === '<=' ? order <= 0 : order >= 0 }
  }
  let same: (value: Scalar) => boolean
  if (number !== null) same = value => numberIn(value) === number
  else if (/^(true|false)$/i.test(rest)) { const wanted = /^true$/i.test(rest); same = value => value === wanted }
  else if (rest.startsWith('#')) same = value => isError(value) ? value.error === rest.toUpperCase() : typeof value === 'string' && value.toLowerCase() === rest.toLowerCase()
  else if (/[*?~]/.test(rest)) { const pattern = wildcard(rest); same = value => typeof value === 'string' && pattern.test(value) }
  else { const text = rest.toLowerCase(); same = value => typeof value === 'string' && value.length === rest.length && value.toLowerCase() === text }
  return op === '<>' ? value => !same(value) : same
}

const at = (matrix: Matrix | Scalar, row: number, col: number): Scalar => Array.isArray(matrix) ? matrix[row]?.[col] ?? null : row === 0 && col === 0 ? matrix : null

/** SUMIF, COUNTIF, AVERAGEIF and the …IFS functions over already evaluated arguments. */
export function conditionalTotal(name: string, args: (Matrix | Scalar)[]): Scalar {
  const several = name.endsWith('IFS')
  const kind = name.replace(/IFS?$/, '')
  const pairs: [Matrix | Scalar, Scalar][] = []
  let values: Matrix | Scalar | null = null
  if (several) {
    const from = kind === 'COUNT' ? 0 : 1
    if (from) values = args[0]
    for (let index = from; index + 1 < args.length; index += 2) pairs.push([args[index], at(args[index + 1], 0, 0)])
  } else {
    pairs.push([args[0], at(args[1], 0, 0)])
    if (kind !== 'COUNT') values = args.length > 2 && args[2] !== null ? args[2] : args[0]
  }
  if (!pairs.length) return { error: '#VALUE!' }
  const tests = pairs.map(([range, criterion]) => ({ range, test: criterionTest(criterion) }))
  const rows = Math.max(...pairs.map(([range]) => Array.isArray(range) ? range.length : 1)), cols = Math.max(...pairs.map(([range]) => Array.isArray(range) ? range[0]?.length ?? 1 : 1))
  let count = 0, numbers = 0, sum = 0, best: number | null = null
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    if (!tests.every(item => item.test(at(item.range, row, col)))) continue
    count++
    if (values === null) continue
    const value = at(values, row, col)
    if (isError(value)) return value
    if (typeof value !== 'number') continue
    numbers++
    sum += value
    best = best === null ? value : kind === 'MIN' ? Math.min(best, value) : Math.max(best, value)
  }
  if (kind === 'COUNT') return count
  if (kind === 'SUM') return sum
  if (kind === 'AVERAGE') return numbers ? sum / numbers : { error: '#DIV/0!' }
  return best ?? 0
}
