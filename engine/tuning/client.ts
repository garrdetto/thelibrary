/**
 * Loads the administrator's tuning for a module from `/api/module-tuning?module=<id>` and applies it before the module boots: closes the
 * page for players while the module is closed (administrators get a banner and carry on), writes every value into the module's own config
 * objects with `applyTuning`, and hands the graphics limits to `resolveQuality` and the Graphics menu. Falls back to the module as built
 * when the request fails or takes longer than `timeoutMs`. An administrator can open `?tuning=off` to compare against the built defaults.
 */
import { setQualityBounds } from '../render/Quality'
import { accessOf, applyTuning, graphicsBoundsOf, isClosedToPlayers, sanitizeTuning, tuningSpec, type ApplyReport, type ModuleAccess, type TuningValues } from './spec'

export interface ModuleTuningResult {
  /** False when the page was replaced by the closed message; stop booting. */
  open: boolean
  admin: boolean
  values: TuningValues
  access: ModuleAccess
  report: ApplyReport
}

declare global {
  interface Window {
    __tlTuning?: { module: string; values: TuningValues; report: ApplyReport; admin: boolean; skipped: boolean }
  }
}

async function fetchTuning(id: string, timeoutMs: number): Promise<{ values: unknown; admin: boolean }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`/api/module-tuning?module=${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
    if (!response.ok) return { values: null, admin: false }
    const data = (await response.json()) as { values?: unknown; admin?: unknown }
    return { values: data.values ?? null, admin: data.admin === true }
  } catch {
    return { values: null, admin: false }
  } finally {
    clearTimeout(timer)
  }
}

function card(message: string, admin: boolean): HTMLElement {
  const box = document.createElement('div')
  box.setAttribute('role', admin ? 'status' : 'alert')
  box.className = admin ? 'tl-tuning-banner' : 'tl-tuning-closed'
  box.style.cssText = admin
    ? 'position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:2147483000;padding:6px 14px;border-radius:999px;background:rgba(20,22,30,.88);color:#ffd27a;font:600 13px/1.4 system-ui,sans-serif;pointer-events:none'
    : 'position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;padding:24px;background:#0d1018;color:#f3f4f8;font:500 17px/1.5 system-ui,sans-serif;text-align:center'
  const text = document.createElement(admin ? 'span' : 'p')
  text.textContent = admin ? `Closed to players: ${message}` : message
  if (!admin) text.style.cssText = 'max-width:32em;margin:0'
  box.append(text)
  return box
}

export async function prepareModuleTuning(id: string, roots: Readonly<Record<string, unknown>>, timeoutMs = 2500): Promise<ModuleTuningResult> {
  const spec = tuningSpec(id)
  const loaded = await fetchTuning(id, timeoutMs)
  const skipped = loaded.admin && new URLSearchParams(location.search).get('tuning') === 'off'
  const values = sanitizeTuning(spec, skipped ? null : loaded.values)
  const access = accessOf(values)
  const empty: ApplyReport = { applied: 0, missing: [] }
  if (isClosedToPlayers(access) && !loaded.admin) {
    document.body.append(card(access.message, false))
    return { open: false, admin: false, values, access, report: empty }
  }
  if (isClosedToPlayers(access)) document.body.append(card(access.message, true))
  const report = applyTuning(spec, values, roots)
  if (spec.engine) {
    const bounds = graphicsBoundsOf(values)
    setQualityBounds({ min: bounds.min, max: bounds.max, locked: bounds.locked })
  }
  window.__tlTuning = { module: id, values, report, admin: loaded.admin, skipped }
  return { open: true, admin: loaded.admin, values, access, report }
}
