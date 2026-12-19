export type Rng = () => number

export function mulberry32(seed: number): Rng {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashSeed(text: string) {
  let hash = 2166136261
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function normal(rng: Rng) {
  let u = 0
  while (u <= 1e-12) u = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng())
}

export function gamma(rng: Rng, shape: number): number {
  if (shape < 1) return gamma(rng, shape + 1) * Math.pow(Math.max(rng(), 1e-12), 1 / shape)
  const d = shape - 1 / 3
  const c = 1 / Math.sqrt(9 * d)
  for (;;) {
    let x = 0
    let v = 0
    do {
      x = normal(rng)
      v = 1 + c * x
    } while (v <= 0)
    v = v * v * v
    const u = rng()
    if (u < 1 - 0.0331 * x ** 4) return d * v
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v
  }
}

export function beta(rng: Rng, a: number, b: number) {
  const x = gamma(rng, a)
  const y = gamma(rng, b)
  return x / (x + y)
}

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))
export const logit = (p: number) => {
  const q = clamp(p, 1e-6, 1 - 1e-6)
  return Math.log(q / (1 - q))
}

export function erf(x: number) {
  const sign = x < 0 ? -1 : 1
  const t = 1 / (1 + 0.3275911 * Math.abs(x))
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
  return sign * y
}

export const normalCdf = (x: number) => 0.5 * (1 + erf(x / Math.SQRT2))

export function normalInv(p: number) {
  const q = clamp(p, 1e-9, 1 - 1e-9)
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239]
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const low = 0.02425
  if (q < low) {
    const r = Math.sqrt(-2 * Math.log(q))
    return (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1)
  }
  if (q > 1 - low) {
    const r = Math.sqrt(-2 * Math.log(1 - q))
    return -(((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1)
  }
  const r = q - 0.5
  const s = r * r
  return (((((a[0] * s + a[1]) * s + a[2]) * s + a[3]) * s + a[4]) * s + a[5]) * r / (((((b[0] * s + b[1]) * s + b[2]) * s + b[3]) * s + b[4]) * s + 1)
}

export const mean = (values: readonly number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0

export function stdev(values: readonly number[]) {
  if (values.length < 2) return 0
  const average = mean(values)
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1))
}

export function quantile(sorted: readonly number[], q: number) {
  if (!sorted.length) return 0
  const position = clamp(q, 0, 1) * (sorted.length - 1)
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
}

/** Weights for an exponentially weighted mean over values ordered oldest first: the newest value gets alpha, each older one (1 - alpha) times the next. */
export function ewmaWeights(count: number, alpha: number) {
  const raw = Array.from({ length: count }, (_, index) => alpha * (1 - alpha) ** (count - 1 - index))
  const total = raw.reduce((sum, value) => sum + value, 0) || 1
  return raw.map(value => value / total)
}

export function ewma(values: readonly number[], alpha: number) {
  const weights = ewmaWeights(values.length, alpha)
  return values.reduce((sum, value, index) => sum + value * weights[index], 0)
}

/** Beta parameters whose mean is `center` and whose central 90% interval is about [low, high] (method of moments on the interval width). */
export function betaFromInterval(center: number, low: number, high: number) {
  const m = clamp(center, 0.005, 0.995)
  const sd = Math.max((high - low) / (2 * 1.645), 0.004)
  const variance = Math.min(sd * sd, m * (1 - m) * 0.95)
  const common = m * (1 - m) / variance - 1
  return { a: Math.max(m * common, 0.5), b: Math.max((1 - m) * common, 0.5) }
}
