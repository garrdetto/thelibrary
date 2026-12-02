import type { VehicleModel } from '../sim/world'

/**
 * PeerJS room protocol for Short Track Showdown (host relay, peer ids `sts-oval-race-<CODE>`). A guest's `hello`
 * carries `pv` and `ph` (the vehicle model, `classic` when missing); the host refuses any other version or model with
 * `{t:'version', pv, ph}` and closes the connection, so peers running different physics never share a race. Bump this
 * whenever the wire format or the simulation changes.
 *
 * Loading (version 6). A page is usable before its track has finished loading, so a driver can be in the lobby while
 * their race is still being built. Each driver tells the host when their page is ready (`rd` in `hello`, then
 * `{t:'rd'}`), the lobby list carries it, and START waits for everyone (`stillLoading`). A guest whose page has to
 * load another track says `{t:'away'}` first and keeps their place for `AWAY_MS`; they come back under a new peer id
 * with the same `sid`. After `start` every page builds the grid and answers `{t:'ld'}`; the host holds the field on
 * the grid (`r.h` in the world messages) until all have, or `LOAD_HOLD_MS` has passed (`holdOver`).
 */
export const PROTOCOL_VERSION = 6

/** How long the field waits on the grid for a driver whose page is still building the race, before it rolls without them. */
export const LOAD_HOLD_MS = 25_000
/** How long a driver who left the lobby to load the room's track keeps their place. */
export const AWAY_MS = 30_000

export type LobbyDriver = { id: string; rd?: boolean | number | null; away?: number | null }

/** The drivers in a lobby whose pages are not ready to race yet. */
export function stillLoading<T extends LobbyDriver>(drivers: Iterable<T>): T[] {
  return [...drivers].filter((d) => !d.rd)
}

/** Whether the field may leave the grid: everyone has built the race, or the wait has run out. */
export function holdOver(waiting: number, heldMs: number): boolean {
  return waiting <= 0 || heldMs >= LOAD_HOLD_MS
}

/** Whether a driver who left to load the track has been gone too long to keep their place. */
export function awayExpired(away: number | null | undefined, now: number): boolean {
  return away != null && now - away >= AWAY_MS
}

/** A page's id for one visit to a room, kept across the reload onto the room's track: 8 to 40 letters, digits or dashes. */
export function cleanSid(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z0-9-]{8,40}$/.test(value) ? value : ''
}

export const ROOM_PREFIX = 'sts-oval-race-'

export function helloAccepted(message: unknown, physics: VehicleModel = 'classic'): boolean {
  if (typeof message !== 'object' || message === null) return false
  const m = message as { pv?: unknown; ph?: unknown }
  return m.pv === PROTOCOL_VERSION && (m.ph ?? 'classic') === physics
}

/** The views a driver can race from. */
export const RACE_CAMERAS = ['chase', 'far', 'hood', 'incar'] as const
export type RaceCamera = (typeof RACE_CAMERAS)[number]
export const isRaceCamera = (v: unknown): v is RaceCamera => RACE_CAMERAS.includes(v as RaceCamera)

/**
 * A race runs on its host's choices (`set.veh` and `set.cam` in the lobby and start messages). Every car on the grid,
 * the other drivers' included, is the host's vehicle: each keeps its own paint, name and number.
 */
export function hostVehicle<T extends object>(livery: T, hostVeh: string): T & { veh: string } {
  return { ...livery, veh: hostVeh }
}

/** The camera a driver starts from: the host's in a race, the driver's own in time attack (their own session). */
export function raceCamera(hostCam: unknown, own: RaceCamera, attack: boolean): RaceCamera {
  return !attack && isRaceCamera(hostCam) ? hostCam : own
}

/** Whether a driver may change camera on the track: not in an online race, where the host's camera is everyone's. */
export function cameraLocked(mode: string, online: boolean): boolean {
  return online && mode === 'multiplayer'
}

export const VERSION_MISMATCH = 'That room is running a different version of Short Track Showdown. Reload both pages to race together.'

export const PHYSICS_MISMATCH = 'That room is using the other vehicle physics. Open both pages with the same link to race together.'
