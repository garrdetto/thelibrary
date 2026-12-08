export const hostActions = ['start', 'restart', 'open-pulse'] as const
export type HostAction = (typeof hostActions)[number]

export const hostActionLabels: Record<HostAction, string> = {
  start: 'Turn on',
  restart: 'Restart',
  'open-pulse': 'Open Pulse',
}

export type HostApp = { name: string; status: string; uptimeMs: number; restarts: number; memoryMb: number | null }

/** What the watchdog on the tracker's PC reports to the site every few seconds. */
export type HostReport = {
  at: number
  host: string
  daemon: boolean
  probeAnswered: boolean
  apps: HostApp[]
  lastAction: { at: number; reason: string; outcome: string } | null
}

export type HostCommandStatus = 'pending' | 'running' | 'done' | 'failed' | 'expired'

export type HostCommand = {
  id: string
  action: HostAction
  openPulse: boolean
  requestedAt: number
  status: HostCommandStatus
  startedAt: number | null
  finishedAt: number | null
  output: string | null
}

export type HostComponent = { component: string; status: string; detail: string | null; updatedAt: number }

export type HostView = {
  now: number
  online: boolean
  reportedAt: number | null
  report: HostReport | null
  command: HostCommand | null
  feed: { at: number | null; coins: number; components: HostComponent[] }
}

/** A command the PC has not picked up within this long is dropped, so an old click never fires hours later. */
export const hostCommandLifetimeMs = 5 * 60_000
/** The watchdog checks in every 5 seconds while it runs and starts again every 2 minutes, so 3 minutes of silence means it is not running. */
export const hostOnlineWindowMs = 3 * 60_000

/** Whether the tracker is reading Axiom Pulse, from its `extension-intake` heartbeat. */
export function pulseFeeding(components: HostComponent[], now = Date.now()) {
  const intake = components.find(entry => entry.component === 'extension-intake')
  return Boolean(intake && intake.status === 'ok' && now - intake.updatedAt < 2 * 60_000)
}

/** The command to hand the PC: a pending one that is still fresh. */
export function pendingCommand(command: HostCommand | null, now = Date.now()) {
  if (!command || command.status !== 'pending') return null
  return now - command.requestedAt <= hostCommandLifetimeMs ? command : null
}

/** The stored command as the page should show it, with a stale unclaimed one marked expired. */
export function shownCommand(command: HostCommand | null, now = Date.now()): HostCommand | null {
  if (!command) return null
  if (command.status === 'pending' && now - command.requestedAt > hostCommandLifetimeMs) return { ...command, status: 'expired' }
  return command
}

export type HostHealth = { tone: 'good' | 'warn' | 'bad'; label: string; hint: string }

const feedStaleMs = 60_000

/** One verdict on the tracker PC for the buttons that control it: whether it checks in, runs the tracker, sends data and reads Pulse. */
export function hostHealth(view: HostView): HostHealth {
  const tracker = view.report?.apps.find(app => app.name === 'axiom-worker')
  const feedAge = view.feed.at === null ? Infinity : view.now - view.feed.at
  if (!view.online) return { tone: 'bad', label: 'PC not checking in', hint: 'The tracker PC has not checked in for a few minutes. It may be asleep, off, or offline; buttons here work again once it is back.' }
  if (!tracker || tracker.status !== 'online') return { tone: 'bad', label: 'Tracker off', hint: 'The tracker is not running. Turn on starts it and opens Axiom Pulse if it is not open.' }
  if (feedAge > feedStaleMs || !view.report?.probeAnswered) return { tone: 'bad', label: 'Tracker stuck', hint: 'The tracker is running but not answering or not sending to the site. Restart it; a hung PM2 is repaired too.' }
  if (!pulseFeeding(view.feed.components, view.now)) return { tone: 'warn', label: 'Waiting for Axiom Pulse', hint: 'The tracker is running but no Axiom Pulse tab is open on that PC, so it has no coins. Open Pulse fixes it.' }
  return { tone: 'good', label: 'Running', hint: 'Every PC that opens the Radar sees this same live feed.' }
}

export const hostCommandStatus: Record<HostCommandStatus, string> = {
  pending: 'waiting for the PC to pick it up (up to 20 s)',
  running: 'running on the PC',
  done: 'done',
  failed: 'failed',
  expired: 'never picked up: the PC was not checking in',
}

export function agoText(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`
}
