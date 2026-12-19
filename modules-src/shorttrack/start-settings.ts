/** What the setup screen and graphics menu start on (admin console → Module settings → Control center, `engine/tuning/spec.ts`). `index.ts` fills it from the administrator's tuning before the page script loads; the values here are the module as built. */
export type StartQuality = 'low' | 'med' | 'high'

export const START = {
  quality: 'low' as StartQuality,
  maxQuality: 'high' as StartQuality,
  lockQuality: false,
  cam: 'chase',
  laps: 25,
  ai: 11,
  diff: 'medium',
  night: false,
}

const ORDER: readonly StartQuality[] = ['low', 'med', 'high']

/** The quality tiers players may pick, lowest first. */
export function offeredQualities(): StartQuality[] {
  if (START.lockQuality) return [START.quality]
  return ORDER.slice(0, ORDER.indexOf(START.maxQuality) + 1)
}

/** A saved or chosen quality held to what is offered. */
export function allowedQuality(value: unknown): StartQuality {
  const offered = offeredQualities()
  if (START.lockQuality) return START.quality
  return offered.includes(value as StartQuality) ? value as StartQuality : offered[offered.length - 1]
}
