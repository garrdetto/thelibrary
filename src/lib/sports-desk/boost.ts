import { clamp, logit, mean, sigmoid, type Rng } from './math'

export interface Stump {
  feature: number
  threshold: number
  left: number
  right: number
}

export interface Booster {
  base: number
  stumps: Stump[]
}

export interface BoostOptions {
  rounds: number
  learningRate: number
  minLeaf: number
  lambda: number
  bins: number
}

const defaults: BoostOptions = { rounds: 180, learningRate: 0.1, minLeaf: 25, lambda: 5, bins: 12 }

function thresholdsFor(values: number[], bins: number) {
  const sorted = [...values].sort((a, b) => a - b)
  const cuts = new Set<number>()
  for (let index = 1; index < bins; index++) cuts.add(sorted[Math.floor(index * sorted.length / bins)])
  return [...cuts]
}

/**
 * Gradient-boosted decision stumps on logistic loss with second-order (Newton) leaf weights and L2 leaf regularisation,
 * the same split gain XGBoost uses, restricted to depth one so the model stays small and additive.
 */
export function trainBooster(rows: readonly number[][], labels: readonly number[], options: Partial<BoostOptions> = {}): Booster {
  const settings = { ...defaults, ...options }
  const count = rows.length
  const width = rows[0]?.length ?? 0
  const rate = clamp(mean(labels as number[]), 0.02, 0.98)
  const base = logit(rate)
  const scores = new Float64Array(count).fill(base)
  const cuts = Array.from({ length: width }, (_, feature) => thresholdsFor(rows.map(row => row[feature]), settings.bins).sort((a, b) => a - b))
  const binOf = Array.from({ length: width }, (_, feature) => {
    const list = cuts[feature]
    return Int32Array.from(rows, row => {
      let bin = 0
      while (bin < list.length && row[feature] > list[bin]) bin++
      return bin
    })
  })
  const stumps: Stump[] = []
  const grad = new Float64Array(count)
  const hess = new Float64Array(count)
  for (let round = 0; round < settings.rounds; round++) {
    let totalG = 0
    let totalH = 0
    for (let index = 0; index < count; index++) {
      const p = sigmoid(scores[index])
      grad[index] = p - labels[index]
      hess[index] = Math.max(p * (1 - p), 1e-6)
      totalG += grad[index]
      totalH += hess[index]
    }
    const parentScore = totalG * totalG / (totalH + settings.lambda)
    let best: { gain: number; stump: Stump } | null = null
    for (let feature = 0; feature < width; feature++) {
      const list = cuts[feature]
      const bins = list.length + 1
      const histG = new Float64Array(bins)
      const histH = new Float64Array(bins)
      const histN = new Int32Array(bins)
      const assign = binOf[feature]
      for (let index = 0; index < count; index++) {
        const bin = assign[index]
        histG[bin] += grad[index]
        histH[bin] += hess[index]
        histN[bin]++
      }
      let leftG = 0
      let leftH = 0
      let leftN = 0
      for (let cut = 0; cut < list.length; cut++) {
        leftG += histG[cut]
        leftH += histH[cut]
        leftN += histN[cut]
        const rightN = count - leftN
        if (leftN < settings.minLeaf || rightN < settings.minLeaf) continue
        const rightG = totalG - leftG
        const rightH = totalH - leftH
        const gain = leftG * leftG / (leftH + settings.lambda) + rightG * rightG / (rightH + settings.lambda) - parentScore
        if (!best || gain > best.gain) {
          best = { gain, stump: { feature, threshold: list[cut], left: -leftG / (leftH + settings.lambda) * settings.learningRate, right: -rightG / (rightH + settings.lambda) * settings.learningRate } }
        }
      }
    }
    if (!best || best.gain <= 1e-9) break
    stumps.push(best.stump)
    for (let index = 0; index < count; index++) scores[index] += rows[index][best.stump.feature] <= best.stump.threshold ? best.stump.left : best.stump.right
  }
  return { base, stumps }
}

export function boosterScore(model: Booster, row: readonly number[]) {
  let score = model.base
  for (const stump of model.stumps) score += row[stump.feature] <= stump.threshold ? stump.left : stump.right
  return score
}

export interface Isotonic {
  x: number[]
  y: number[]
}

/** Pool-adjacent-violators isotonic regression of outcomes on scores; prediction interpolates between block centres. */
export function fitIsotonic(scores: readonly number[], labels: readonly number[]): Isotonic {
  const order = scores.map((score, index) => ({ score, label: labels[index] })).sort((a, b) => a.score - b.score)
  const blocks: { sumX: number; sumY: number; n: number }[] = []
  for (const item of order) {
    blocks.push({ sumX: item.score, sumY: item.label, n: 1 })
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1]
      const prev = blocks[blocks.length - 2]
      if (prev.sumY / prev.n <= last.sumY / last.n) break
      blocks.splice(blocks.length - 2, 2, { sumX: prev.sumX + last.sumX, sumY: prev.sumY + last.sumY, n: prev.n + last.n })
    }
  }
  const prior = 1.5
  const overall = mean(labels as number[])
  return {
    x: blocks.map(block => block.sumX / block.n),
    y: blocks.map(block => (block.sumY + prior * overall) / (block.n + prior)),
  }
}

export function isotonicPredict(model: Isotonic, score: number) {
  const { x, y } = model
  if (!x.length) return 0.5
  if (score <= x[0]) return y[0]
  if (score >= x[x.length - 1]) return y[y.length - 1]
  let low = 0
  let high = x.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (x[middle] <= score) low = middle
    else high = middle
  }
  const t = (score - x[low]) / Math.max(x[high] - x[low], 1e-12)
  return y[low] + (y[high] - y[low]) * t
}

export function bootstrap<T>(items: readonly T[], rng: Rng) {
  return Array.from({ length: items.length }, () => items[Math.floor(rng() * items.length)])
}

export interface Platt { a: number; b: number }

/** Two-parameter logistic recalibration p = σ(a·x + b), fitted by Newton's method with a small ridge toward a = 1, b = 0. */
export function fitPlatt(x: readonly number[], y: readonly number[], ridge = 2): Platt {
  let a = 1
  let b = 0
  for (let step = 0; step < 30; step++) {
    let ga = ridge * (a - 1)
    let gb = ridge * b
    let haa = ridge
    let hab = 0
    let hbb = ridge
    for (let index = 0; index < x.length; index++) {
      const p = sigmoid(a * x[index] + b)
      const r = p - y[index]
      const w = Math.max(p * (1 - p), 1e-6)
      ga += r * x[index]
      gb += r
      haa += w * x[index] * x[index]
      hab += w * x[index]
      hbb += w
    }
    const det = haa * hbb - hab * hab
    if (Math.abs(det) < 1e-12) break
    const da = (hbb * ga - hab * gb) / det
    const db = (haa * gb - hab * ga) / det
    a -= da
    b -= db
    if (Math.abs(da) + Math.abs(db) < 1e-8) break
  }
  return { a, b }
}

/** Ridge logistic regression by Newton's method on a few columns plus an intercept; used to stack the model and the prior. */
export function fitLogistic(rows: readonly number[][], y: readonly number[], ridge = 1): number[] {
  const width = (rows[0]?.length ?? 0) + 1
  const weights = new Array(width).fill(0)
  for (let step = 0; step < 40; step++) {
    const gradient = new Array(width).fill(0)
    const hessian = Array.from({ length: width }, (_, row) => Array.from({ length: width }, (_, column) => row === column && row < width - 1 ? ridge : 0))
    for (let row = 0; row < width - 1; row++) gradient[row] = ridge * weights[row]
    rows.forEach((values, index) => {
      const x = [...values, 1]
      const p = sigmoid(x.reduce((sum, value, column) => sum + value * weights[column], 0))
      const w = Math.max(p * (1 - p), 1e-6)
      for (let a = 0; a < width; a++) {
        gradient[a] += (p - y[index]) * x[a]
        for (let b = 0; b < width; b++) hessian[a][b] += w * x[a] * x[b]
      }
    })
    const delta = solve(hessian, gradient)
    if (!delta) break
    let change = 0
    for (let column = 0; column < width; column++) { weights[column] -= delta[column]; change += Math.abs(delta[column]) }
    if (change < 1e-8) break
  }
  return weights
}

function solve(matrix: number[][], vector: number[]) {
  const size = vector.length
  const a = matrix.map((row, index) => [...row, vector[index]])
  for (let column = 0; column < size; column++) {
    let pivot = column
    for (let row = column + 1; row < size; row++) if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row
    if (Math.abs(a[pivot][column]) < 1e-12) return null
    ;[a[column], a[pivot]] = [a[pivot], a[column]]
    for (let row = 0; row < size; row++) {
      if (row === column) continue
      const factor = a[row][column] / a[column][column]
      for (let k = column; k <= size; k++) a[row][k] -= factor * a[column][k]
    }
  }
  return a.map((row, index) => row[size] / row[index])
}
