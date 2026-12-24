function words(value: string) {
  return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

export function similar(a: string, b: string) {
  const left = words(a)
  const right = words(b)
  const first = left.join(' ')
  const second = right.join(' ')
  if (first === second) return true
  if (Math.min(left.length, right.length) < 3) return false
  if ((' ' + first + ' ').includes(' ' + second + ' ') || (' ' + second + ' ').includes(' ' + first + ' ')) return true
  const pairs = new Set(left.slice(1).map((word, i) => left[i] + ' ' + word))
  const common = right.slice(1).filter((word, i) => pairs.has(right[i] + ' ' + word)).length
  return common / (Math.max(left.length, right.length) - 1) >= 0.65
}

export function alternatives(source: string, candidates: string[], previous: string[] = []) {
  const accepted: string[] = []
  const tokens = (value: string) => (value.match(/\[\[\d+\]\]/g) ?? []).join()
  for (const value of candidates) {
    const candidate = value.trim()
    if (!candidate || tokens(source) !== tokens(candidate)) continue
    if ([source, ...previous, ...accepted].some(other => similar(candidate, other))) continue
    accepted.push(candidate)
  }
  return accepted
}
