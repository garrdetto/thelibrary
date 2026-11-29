import type { VehicleModel } from '../sim/world'

/**
 * PeerJS room protocol for Short Track Showdown (host relay, peer ids `sts-oval-race-<CODE>`). A guest's `hello`
 * carries `pv` and `ph` (the vehicle model, `classic` when missing); the host refuses any other version or model with
 * `{t:'version', pv, ph}` and closes the connection, so peers running different physics never share a race. Bump this
 * whenever the wire format or the simulation changes.
 */
export const PROTOCOL_VERSION = 5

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
