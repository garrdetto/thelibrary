/**
 * A token bucket: `perMinute` requests a minute, refilled continuously, with a burst of at most `burst`. `pause` blocks
 * every request until a time (used after a 429 or a CAPTCHA page, which loc.gov answers with a one-hour block).
 */
export class TokenBucket {
  private tokens: number
  private updated: number
  private blockedUntil = 0

  constructor(readonly perMinute: number, readonly burst: number, private readonly clock: () => number = Date.now) {
    this.tokens = burst
    this.updated = clock()
  }

  private refill() {
    const now = this.clock()
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.updated) * this.perMinute) / 60_000)
    this.updated = now
    return now
  }

  /** Takes a token and returns 0, or returns how many milliseconds to wait before one is free (taking nothing). */
  take() {
    const now = this.refill()
    if (now < this.blockedUntil) return this.blockedUntil - now
    if (this.tokens >= 1) { this.tokens -= 1; return 0 }
    return Math.ceil(((1 - this.tokens) * 60_000) / this.perMinute)
  }

  pause(untilMs: number) {
    this.blockedUntil = Math.max(this.blockedUntil, untilMs)
  }

  get pausedUntil() {
    return this.blockedUntil
  }
}

/** Rates at about 80% of each published limit: WikiTree 200 a minute, loc.gov 20 a minute for search and 150 for text, GeoNames 1,000 an hour (free account), Brave 1 a second (free plan). */
export const RATES = {
  wikitree: { perMinute: 160, burst: 10 },
  locgov: { perMinute: 16, burst: 2 },
  loctext: { perMinute: 120, burst: 5 },
  wikidata: { perMinute: 30, burst: 3 },
  geonames: { perMinute: 13, burst: 2 },
  brave: { perMinute: 48, burst: 1 },
} as const

export type Provider = keyof typeof RATES

export const LOC_BLOCK_MS = 3_600_000

export function makeLimiters(clock: () => number = Date.now) {
  return Object.fromEntries(Object.entries(RATES).map(([name, rate]) => [name, new TokenBucket(rate.perMinute, rate.burst, clock)])) as Record<Provider, TokenBucket>
}

/** Thrown when a job must wait (a rate limit or a spent budget); it is retried later without counting as a failed attempt. */
export class Deferred extends Error {
  constructor(readonly waitMs: number, message = 'deferred') {
    super(message)
  }
}

/** Thrown when a source asks us to slow down. */
export class RateLimited extends Deferred {
  constructor(readonly provider: Provider, waitMs: number) {
    super(waitMs, `${provider} rate limit`)
  }
}
