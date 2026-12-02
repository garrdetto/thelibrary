const NAME_MAX = 60

/**
 * The name a setup is saved under after a track test: the name given when the test started, or, when a setup of that
 * name is already saved, the same name with a number added (or the number it ends in raised) until it is free.
 */
export function nextSetupName(name: string, taken: readonly string[]): string {
  const want = name.trim().slice(0, NAME_MAX) || 'Setup'
  const used = new Set(taken.map(n => n.trim().toLowerCase()))
  if (!used.has(want.toLowerCase())) return want
  const m = /^(.*?)\s+(\d+)$/.exec(want)
  const stem = (m ? m[1] : want).trim()
  let n = m ? Number(m[2]) + 1 : 2
  for (;;) {
    const tail = ` ${n}`
    const next = stem.slice(0, NAME_MAX - tail.length).trimEnd() + tail
    if (!used.has(next.toLowerCase())) return next
    n++
  }
}
