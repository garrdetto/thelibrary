export type WeaponId = 'assault' | 'battle' | 'pistol' | 'sniper'
export type FireMode = 'auto' | 'burst' | 'semi'

export interface WeaponSpec {
  id: WeaponId
  name: string
  mode: FireMode
  damage: number
  headMultiplier: number
  roundInterval: number
  burst: number
  burstDelay: number
  spread: number
  moveSpread: number
  magazine: number
  reload: number
  range: number
  zoom: number
  zoom2: number
  zoomSpread: number
  recoil: { pitch: number; yaw: number; recover: number }
}

export interface GrenadeSpec {
  fuse: number
  radius: number
  innerRadius: number
  damage: number
  perLife: number
  speed: number
  lift: number
  maxSpeed: number
}

export declare const WEAPON_IDS: readonly WeaponId[]
export declare const WEAPONS: Readonly<Record<WeaponId, WeaponSpec>>
export declare const GRENADE: Readonly<GrenadeSpec>
export declare function roundsPerSecond(weapon: WeaponSpec): number
export declare function grenadeDamage(distance: number): number
