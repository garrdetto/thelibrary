import { defaultQuarryTuning, normalizeQuarryTuning, type QuarryTuning } from '../lib/quarry-tuning.js'
import type { Env } from './env.js'

export const TUNING_KEY = 'tuning'

export async function readQuarryTuning(env: Env): Promise<{ tuning: QuarryTuning; isDefault: boolean }> {
  const row = await env.DB.prepare('SELECT value FROM quarry_settings WHERE key = ?').bind(TUNING_KEY).first<{ value: string }>()
  if (!row?.value) return { tuning: defaultQuarryTuning, isDefault: true }
  try {
    const parsed = normalizeQuarryTuning(JSON.parse(row.value))
    return parsed.success ? { tuning: parsed.data, isDefault: false } : { tuning: defaultQuarryTuning, isDefault: true }
  } catch {
    return { tuning: defaultQuarryTuning, isDefault: true }
  }
}
