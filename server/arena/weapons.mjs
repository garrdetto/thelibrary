export const WEAPON_IDS = Object.freeze(['assault', 'battle', 'pistol', 'sniper'])

export const WEAPONS = Object.freeze({
  assault: Object.freeze({
    id: 'assault',
    name: 'Assault Rifle',
    mode: 'auto',
    damage: 8,
    headMultiplier: 1.5,
    roundInterval: 0.1,
    burst: 1,
    burstDelay: 0,
    spread: 0.032,
    moveSpread: 0.02,
    magazine: 32,
    reload: 2.0,
    range: 120,
    zoom: 1,
    zoom2: 1,
    zoomSpread: 0.8,
    recoil: Object.freeze({ pitch: 0.012, yaw: 0.006, recover: 9 }),
  }),
  battle: Object.freeze({
    id: 'battle',
    name: 'Battle Rifle',
    mode: 'burst',
    damage: 7,
    headMultiplier: 2,
    roundInterval: 0.07,
    burst: 3,
    burstDelay: 0.36,
    spread: 0.006,
    moveSpread: 0.006,
    magazine: 36,
    reload: 2.2,
    range: 200,
    zoom: 2,
    zoom2: 2,
    zoomSpread: 0.55,
    recoil: Object.freeze({ pitch: 0.009, yaw: 0.003, recover: 11 }),
  }),
  pistol: Object.freeze({
    id: 'pistol',
    name: 'Sidearm',
    mode: 'semi',
    damage: 15,
    headMultiplier: 2.5,
    roundInterval: 0.16,
    burst: 1,
    burstDelay: 0,
    spread: 0.008,
    moveSpread: 0.01,
    magazine: 12,
    reload: 1.4,
    range: 90,
    zoom: 1.6,
    zoom2: 1.6,
    zoomSpread: 0.7,
    recoil: Object.freeze({ pitch: 0.022, yaw: 0.008, recover: 10 }),
  }),
  sniper: Object.freeze({
    id: 'sniper',
    name: 'Sniper Rifle',
    mode: 'semi',
    damage: 55,
    headMultiplier: 2,
    roundInterval: 1.05,
    burst: 1,
    burstDelay: 0,
    spread: 0.05,
    moveSpread: 0.03,
    magazine: 4,
    reload: 2.8,
    range: 400,
    zoom: 5,
    zoom2: 10,
    zoomSpread: 0.02,
    recoil: Object.freeze({ pitch: 0.055, yaw: 0.012, recover: 6 }),
  }),
})

export const GRENADE = Object.freeze({
  fuse: 2.2,
  radius: 7,
  innerRadius: 1.5,
  damage: 110,
  perLife: 2,
  speed: 17,
  lift: 3.5,
  maxSpeed: 22,
})

export function roundsPerSecond(weapon) {
  return weapon.burst / ((weapon.burst - 1) * weapon.roundInterval + Math.max(weapon.roundInterval, weapon.burstDelay))
}

export function grenadeDamage(distance) {
  if (distance >= GRENADE.radius) return 0
  if (distance <= GRENADE.innerRadius) return GRENADE.damage
  return Math.round(GRENADE.damage * (1 - (distance - GRENADE.innerRadius) / (GRENADE.radius - GRENADE.innerRadius)))
}
