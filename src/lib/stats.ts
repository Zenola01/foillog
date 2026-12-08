// Small statistics for the candles and violins: quartiles, a density, and the best and worst of a row.

/** The value below which a share `p` (0..1) of the values lie, read between neighbours. NaN for none. */
export function quantile(xs: number[], p: number): number {
  if (!xs.length) return NaN
  const s = [...xs].sort((a, b) => a - b)
  const k = (s.length - 1) * p
  const i = Math.floor(k)
  return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (k - i)
}

/** How a set of values spreads: what a candle draws. */
export interface Spread {
  n: number
  min: number
  q1: number
  median: number
  q3: number
  max: number
  mean: number
}

/** The spread of the finite values, or null without any. */
export function spread(xs: number[]): Spread | null {
  const v = xs.filter(Number.isFinite)
  if (!v.length) return null
  return {
    n: v.length,
    min: Math.min(...v),
    q1: quantile(v, 0.25),
    median: quantile(v, 0.5),
    q3: quantile(v, 0.75),
    max: Math.max(...v),
    mean: v.reduce((s, x) => s + x, 0) / v.length,
  }
}

/**
 * How dense the values are around each point of `at`, from a Gaussian kernel with Silverman's width:
 * the outline of a violin. The total under the curve is 1.
 */
export function density(xs: number[], at: number[]): number[] {
  const n = xs.length
  if (!n) return at.map(() => 0)
  const mean = xs.reduce((s, x) => s + x, 0) / n
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, n - 1))
  const iqr = quantile(xs, 0.75) - quantile(xs, 0.25)
  // A few equal values have no spread at all: a narrow bump rather than a division by zero.
  const width = Math.min(sd, iqr / 1.34) || sd || Math.abs(mean) * 0.05 || 1
  const h = 0.9 * width * n ** -0.2
  const k = 1 / (n * h * Math.sqrt(2 * Math.PI))
  return at.map((y) => xs.reduce((s, x) => s + Math.exp(-0.5 * ((y - x) / h) ** 2), 0) * k)
}

export type Rank = 'best' | 'worst'

/**
 * The best and the worst of a row of values, as the map colours them: only with two values or more
 * that differ, ties sharing the mark. Round the values as they are shown first, so that two numbers
 * that read the same never get different colours.
 */
export function rankValues(values: (number | null | undefined)[], better: 'max' | 'min'): (Rank | undefined)[] {
  const finite = values.filter((v): v is number => v != null && Number.isFinite(v))
  const hi = Math.max(...finite)
  const lo = Math.min(...finite)
  if (finite.length < 2 || hi === lo) return values.map(() => undefined)
  const best = better === 'max' ? hi : lo
  const worst = better === 'max' ? lo : hi
  return values.map((v) => (v == null || !Number.isFinite(v) ? undefined : v === best ? 'best' : v === worst ? 'worst' : undefined))
}

/**
 * Round numbers for an axis from `lo` to `hi`: about `count` steps of 1, 2 or 5 times a power of ten,
 * whichever comes closest, and never finer than `minStep`.
 */
export function niceTicks(lo: number, hi: number, count = 4, minStep = 0): number[] {
  if (!(hi > lo)) return [lo]
  const raw = (hi - lo) / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const near = [1, 2, 5, 10].map((m) => m * mag).reduce((a, b) => (Math.abs(Math.log(b / raw)) < Math.abs(Math.log(a / raw)) ? b : a))
  const step = Math.max(near, minStep)
  const out: number[] = []
  for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++) out.push(Number((k * step).toFixed(10)))
  return out
}
