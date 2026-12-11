#include "engine.h"

WeaponSpec weaponSpecs[WEAPON_COUNT];
GrenadeSpec grenadeSpec = {2.2f, 7.0f, 1.5f, 110.0f, 17.0f, 3.5f};
bool weaponsEnabled = true;
int weaponsCurrent = 1;

namespace {
constexpr int MAX_ROUNDS_PER_FRAME = 4;
constexpr float BLOOM_PER_ROUND = 0.0035f;
constexpr float BLOOM_LIMIT = 0.03f;
constexpr float BLOOM_DECAY = 0.06f;
constexpr float SWITCH_TIME = 0.32f;
constexpr float THROW_TIME = 0.5f;
constexpr float THROW_RELEASE = 0.2f;
constexpr float ZOOM_RATE = 16.0f;
constexpr float BASE_FOV = 1.15f;
constexpr float VIEW_FOV = 1.01f;
constexpr float TRACER_SPEED_LIMIT = 21.5f;

struct GunState {
  int ammo;
  float reloadLeft;
  float next;
  int burstLeft;
  bool triggerWasDown;
  float bloom;
};
GunState guns[WEAPON_COUNT];
int reserve = -1;
int grenades = 0;
float grenadeRegen = 0.0f;
float grenadeRegenClock = 0.0f;
int grenadeLimit = 0;
float switchLeft = 0.0f;
int switchFrom = -1;
float throwLeft = 0.0f;
bool throwReleased = false;
float zoomBlend = 0.0f;
bool zoomHigh = false;
float firingFor = 0.0f;
u32 tracerColors[3] = {0xFFC870, 0, 0};
int tracerCount = 0;
int tracerIndex = 0;

float kickZ = 0.0f, kickVel = 0.0f;
float kickPitch = 0.0f, kickPitchVel = 0.0f;
float swayX = 0.0f, swayY = 0.0f;
float swayRoll = 0.0f;
float idleClock = 0.0f;
float sprintBlend = 0.0f;
float aimBlend = 0.0f;
float landBlend = 0.0f;
bool fireTrigger = false;
Mat4 viewModelLocal = Mat4::identity();
Vec3 muzzleView = {0.2f, -0.2f, -0.8f};

bool usesScope(int id) { return id == 1 || id == 3; }

float zoomTarget(int id) {
  const WeaponSpec& s = weaponSpecs[id];
  if (id == 3 && zoomHigh && s.zoom2 > s.zoom) return s.zoom2;
  return s.zoom;
}

int modelFor(int id) {
  switch (id) {
    case 0: return MODEL_ASSAULT;
    case 1: return MODEL_BATTLE;
    case 2: return MODEL_PISTOL;
    default: return MODEL_SNIPER;
  }
}

u32 nextTracerColor() {
  if (tracerCount <= 0) return tracerColors[0];
  u32 c = tracerColors[tracerIndex % tracerCount];
  tracerIndex = (tracerIndex + 1) % tracerCount;
  return c;
}

void topUp(int id) {
  GunState& g = guns[id];
  int need = weaponSpecs[id].magazine - g.ammo;
  int take = reserve >= 0 ? mini(need, reserve) : need;
  g.ammo += take;
  if (reserve >= 0) reserve -= take;
}

bool startReload(int id) {
  GunState& g = guns[id];
  if (g.reloadLeft > 0.0f || g.ammo >= weaponSpecs[id].magazine || g.burstLeft > 0) return false;
  if (reserve == 0) return false;
  g.reloadLeft = weaponSpecs[id].reload;
  playSound(SND_RELOAD, id, playerEye(), 0.7f);
  return true;
}

void holster(int id) {
  GunState& g = guns[id];
  g.reloadLeft = 0.0f;
  g.burstLeft = 0;
  g.triggerWasDown = true;
}

int gunUpdate(int id, float dt, bool triggerDown) {
  GunState& g = guns[id];
  const WeaponSpec& s = weaponSpecs[id];
  bool pressed = triggerDown && !g.triggerWasDown;
  g.triggerWasDown = triggerDown;
  g.bloom = maxf(0.0f, g.bloom - BLOOM_DECAY * dt);
  g.next -= dt;
  if (g.reloadLeft > 0.0f) {
    g.reloadLeft = maxf(0.0f, g.reloadLeft - dt);
    if (g.reloadLeft <= 0.0f) topUp(id);
    if (g.next < 0.0f) g.next = 0.0f;
    return 0;
  }
  if (g.ammo <= 0 && g.burstLeft == 0) {
    if (g.next < 0.0f) g.next = 0.0f;
    if (pressed && !startReload(id)) playSound(SND_EMPTY, id, playerEye(), 0.5f);
    return 0;
  }
  if (s.mode == FIRE_AUTO) {
    if (!triggerDown) {
      if (g.next < 0.0f) g.next = 0.0f;
      return 0;
    }
  } else if (g.burstLeft == 0) {
    if (g.next < 0.0f) g.next = 0.0f;
    if (!pressed || g.next > 0.0f) return 0;
    g.burstLeft = s.mode == FIRE_BURST ? mini(s.burst, g.ammo) : 1;
  }
  int rounds = 0;
  while (g.next <= 0.0f && g.ammo > 0 && rounds < MAX_ROUNDS_PER_FRAME) {
    if (s.mode != FIRE_AUTO) {
      if (g.burstLeft == 0) break;
      g.burstLeft--;
    }
    g.ammo--;
    if (s.mode == FIRE_AUTO) g.bloom = minf(BLOOM_LIMIT, g.bloom + BLOOM_PER_ROUND);
    rounds++;
    bool lastOfBurst = s.mode == FIRE_BURST && g.burstLeft == 0;
    g.next += lastOfBurst ? maxf(s.roundInterval, s.burstDelay) : s.roundInterval;
  }
  if (g.ammo <= 0) {
    g.burstLeft = 0;
    startReload(id);
  }
  if (g.next < 0.0f) g.next = 0.0f;
  return rounds;
}

float currentSpread(int id) {
  const WeaponSpec& s = weaponSpecs[id];
  float moving = minf(1.0f, player.moving);
  float airborne = player.grounded ? 0.0f : 1.0f;
  float base = s.spread + s.moveSpread * (moving + airborne) + guns[id].bloom;
  if (zoomBlend > 0.5f) base *= s.zoomSpread;
  return base;
}

Vec3 muzzleWorld() {
  Mat4 projVm = perspective(VIEW_FOV, camera.aspect, 0.01f, 10.0f);
  Vec4 clip = projVm.apply(v4(muzzleView.x, muzzleView.y, muzzleView.z, 1.0f));
  float z = muzzleView.z;
  float ndcX = clip.w != 0.0f ? clip.x / clip.w : 0.0f;
  float ndcY = clip.w != 0.0f ? clip.y / clip.w : 0.0f;
  float x = ndcX * (-z) / camera.proj.m[0];
  float y = ndcY * (-z) / camera.proj.m[5];
  return camera.invView.point(v3(x, y, z));
}

void fireRound(int id) {
  const WeaponSpec& s = weaponSpecs[id];
  Vec3 origin = camera.eye;
  float spread = currentSpread(id);
  float angle = rng.range(0.0f, TWO_PI);
  float radius = sqrtf_(rng.uniform()) * spread;
  Vec3 dir = normalize(camera.forward + camera.right * (m_cos(angle) * radius) + camera.up * (m_sin(angle) * radius));
  RayHit world;
  bool hitWorld = raycastWorld(origin, dir, s.range, COL_SHOT, world);
  float maxT = hitWorld ? world.t : s.range;
  ActorHit actor;
  bool hitActor = raycastActors(origin, dir, maxT, actor);
  Vec3 end = origin + dir * maxT;
  Vec3 normal = hitWorld ? world.normal : -dir;
  int actorId = -1, part = 0;
  if (hitActor) {
    end = actor.point;
    normal = actor.normal;
    actorId = actor.actor;
    part = actor.part;
  }
  u32 color = nextTracerColor();
  Vec3 muzzle = muzzleWorld();
  effectsMuzzle(muzzle, dir, id, true);
  viewFlash.position = muzzleView;
  viewFlash.size = id == 3 ? 0.22f : (id == 2 ? 0.1f : 0.15f);
  viewFlash.life = 0.05f;
  viewFlash.seed = rng.uniform();
  effectsTracer(muzzle, end, color, id == 3 ? 1.6f : 1.0f);
  if (hitActor) {
    effectsImpact(end, normal, true, color);
  } else if (hitWorld) {
    effectsImpact(end, normal, false, color);
    effectsDecal(end, normal, id == 3 ? 0.11f : 0.07f, 0);
  }
  float steady = zoomBlend > 0.5f ? 0.75f : 1.0f;
  playerKick(s.recoilPitch * steady * rng.range(0.8f, 1.2f), rng.range(-1.0f, 1.0f) * s.recoilYaw * steady, s.recoilRecover);
  kickVel += s.kick * 22.0f;
  kickPitchVel += s.kick * 30.0f;
  playSound(SND_FIRE, id, origin, 1.0f);
  bool killed = false;
  bool headshot = part == 1;
  if (actorId >= 0) {
    float damage = s.damage * (headshot ? s.headMultiplier : 1.0f);
    killed = actorDamage(actorId, part, damage, end, headshot);
    effectsHitMark(actorId, end, killed ? 2 : (headshot ? 1 : 0));
  }
  float f[10] = {origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, end.x, end.y, end.z, (float)color};
  pushEvent(EV_SHOT, id, actorId, part | (killed ? 4 : 0), f, 10);
}

void releaseGrenade() {
  Vec3 eye = camera.eye;
  Vec3 origin = eye + camera.forward * 0.45f + camera.right * 0.2f - camera.up * 0.12f;
  RayHit hit;
  Vec3 offset = origin - eye;
  float offsetLen = length(offset);
  if (raycastWorld(eye, offset * (1.0f / offsetLen), offsetLen + 0.08f, COL_SHOT, hit)) origin = eye + offset * (maxf(0.0f, hit.t - 0.1f) / offsetLen);
  Vec3 velocity = camera.forward * grenadeSpec.speed + v3(0, grenadeSpec.lift, 0) + player.velocity * 0.4f;
  float speed = length(velocity);
  if (speed > TRACER_SPEED_LIMIT) velocity *= TRACER_SPEED_LIMIT / speed;
  int id = grenadeSpawn(origin, velocity, true, grenadeSpec.fuse);
  float f[7] = {origin.x, origin.y, origin.z, velocity.x, velocity.y, velocity.z, grenadeSpec.fuse};
  pushEvent(EV_GRENADE_THROW, id, 0, 0, f, 7);
  playSound(SND_THROW, 0, origin, 0.7f);
}

void buildViewModel(float dt) {
  int id = weaponsCurrent;
  const WeaponSpec& s = weaponSpecs[id];
  float k = 260.0f, d = 22.0f;
  kickVel += (-k * kickZ - d * kickVel) * dt;
  kickZ += kickVel * dt;
  kickPitchVel += (-k * 0.8f * kickPitch - d * kickPitchVel) * dt;
  kickPitch += kickPitchVel * dt;

  float lagX = clampf(player.lookDX, -0.25f, 0.25f), lagY = clampf(player.lookDY, -0.25f, 0.25f);
  player.lookDX = 0.0f;
  player.lookDY = 0.0f;
  float follow = minf(1.0f, dt * 10.0f);
  swayX += (lagX * 0.9f - swayX) * follow;
  swayY += (lagY * 0.9f - swayY) * follow;
  swayRoll += (-lagX * 1.6f - swayRoll) * follow;
  swayX *= 1.0f - minf(1.0f, dt * 6.0f);
  swayY *= 1.0f - minf(1.0f, dt * 6.0f);
  swayRoll *= 1.0f - minf(1.0f, dt * 6.0f);

  idleClock += dt;
  bool aiming = (player.keys & K_AIM) && weaponsEnabled && player.alive && !usesScope(id);
  sprintBlend += ((player.sprinting && player.grounded && firingFor <= 0.0f ? 1.0f : 0.0f) - sprintBlend) * minf(1.0f, dt * 9.0f);
  aimBlend += ((aiming ? 1.0f : 0.0f) - aimBlend) * minf(1.0f, dt * 14.0f);
  landBlend = player.landDip;

  float move = saturate(player.speed / 6.0f) * (player.grounded ? 1.0f : 0.2f);
  float bobScale = 1.0f - aimBlend * 0.8f;
  float bobX = m_sin(player.bobPhase) * 0.012f * move * bobScale;
  float bobY = -absf(m_cos(player.bobPhase)) * 0.012f * move * bobScale;
  float breathe = m_sin(idleClock * 1.6f) * 0.0025f;

  float reload = 0.0f;
  const GunState& g = guns[id];
  if (g.reloadLeft > 0.0f) {
    float t = 1.0f - g.reloadLeft / s.reload;
    reload = smoothstepf(0.0f, 0.18f, t) * (1.0f - smoothstepf(0.8f, 1.0f, t));
  }
  float lower = 0.0f;
  if (switchLeft > 0.0f) {
    float t = switchLeft / SWITCH_TIME;
    lower = t > 0.5f ? (1.0f - (t - 0.5f) * 2.0f) : t * 2.0f;
    lower = smoothstepf(0.0f, 1.0f, lower);
  }
  float throwing = 0.0f;
  if (throwLeft > 0.0f) {
    float t = 1.0f - throwLeft / THROW_TIME;
    throwing = smoothstepf(0.0f, 0.25f, t) * (1.0f - smoothstepf(0.7f, 1.0f, t));
  }
  if (!player.alive || !weaponsEnabled) lower = 1.0f;

  float x = lerpf(s.viewX, 0.0f, aimBlend) + bobX - swayX * 0.12f + sprintBlend * 0.02f;
  float y = lerpf(s.viewY, s.viewY * 0.62f, aimBlend) + bobY + breathe + swayY * 0.1f - reload * 0.06f - lower * 0.32f - throwing * 0.18f + landBlend * 0.4f - sprintBlend * 0.03f;
  float z = s.viewZ + kickZ - reload * 0.02f;
  float yaw = -HALF_PI + lerpf(0.04f, 0.0f, aimBlend) + sprintBlend * 0.55f;
  float pitchTilt = kickPitch + reload * 0.35f + lower * 0.4f + sprintBlend * -0.12f;
  float roll = swayRoll * 0.3f + reload * 0.5f + sprintBlend * 0.25f;

  Vec3 lo, hi;
  modelBounds(modelFor(id), lo, hi);
  float len = maxf(hi.x - lo.x, 0.001f);
  float scale = s.viewLength / len;
  Vec3 center = (lo + hi) * 0.5f;
  Mat4 local = translation(v3(x, y, z)) * rotationX(-pitchTilt) * rotationZ(roll) * rotationY(yaw) * scaling(v3(scale, scale, scale)) * translation(-center);
  viewModelLocal = local;
  if (models[modelFor(id)].ready) muzzleView = local.point(models[modelFor(id)].muzzle);
  else muzzleView = v3(x, y, z - s.viewLength * 0.5f);
}
}

void weaponsInit() {
  float defaults[WEAPON_COUNT][6] = {
    {0.78f, 0.16f, -0.31f, -0.44f, 0.022f, 0},
    {0.86f, 0.16f, -0.3f, -0.46f, 0.03f, 0},
    {0.3f, 0.13f, -0.22f, -0.38f, 0.035f, 0},
    {1.12f, 0.17f, -0.3f, -0.56f, 0.05f, 0},
  };
  for (int i = 0; i < WEAPON_COUNT; i++) {
    WeaponSpec& s = weaponSpecs[i];
    if (s.magazine <= 0) {
      s.mode = FIRE_AUTO;
      s.damage = 8; s.headMultiplier = 1.5f; s.roundInterval = 0.1f; s.burst = 1; s.spread = 0.03f; s.moveSpread = 0.02f;
      s.magazine = 30; s.reload = 2.0f; s.range = 120; s.zoom = 1; s.zoom2 = 1; s.zoomSpread = 1;
      s.recoilPitch = 0.012f; s.recoilYaw = 0.006f; s.recoilRecover = 9;
    }
    s.viewLength = defaults[i][0];
    s.viewX = defaults[i][1];
    s.viewY = defaults[i][2];
    s.viewZ = defaults[i][3];
    s.kick = defaults[i][4];
    guns[i] = {};
    guns[i].ammo = s.magazine;
  }
}

void weaponsSelect(int id) {
  if (id < 0 || id >= WEAPON_COUNT || !weaponsEnabled || id == weaponsCurrent) return;
  holster(weaponsCurrent);
  switchFrom = weaponsCurrent;
  weaponsCurrent = id;
  switchLeft = SWITCH_TIME;
  zoomBlend = 0.0f;
  zoomHigh = false;
  playSound(SND_SWITCH, id, playerEye(), 0.5f);
}

void weaponsCycle(int step) { weaponsSelect((weaponsCurrent + step + WEAPON_COUNT * 4) % WEAPON_COUNT); }

void weaponsReload() {
  if (!weaponsEnabled || switchLeft > 0.0f || throwLeft > 0.0f) return;
  startReload(weaponsCurrent);
}

void weaponsThrowGrenade() {
  if (!weaponsEnabled || !player.alive || grenades <= 0 || throwLeft > 0.0f || switchLeft > 0.0f) return;
  holster(weaponsCurrent);
  grenades--;
  throwLeft = THROW_TIME;
  throwReleased = false;
  zoomBlend = 0.0f;
  playSound(SND_PIN, 0, playerEye(), 0.5f);
}

void weaponsZoomStep() {
  if (weaponsCurrent != 3 || zoomBlend < 0.5f) return;
  zoomHigh = !zoomHigh;
  playSound(SND_ZOOM, zoomHigh ? 1 : 0, playerEye(), 0.4f);
}

void weaponsSetEnabled(bool enabled) {
  weaponsEnabled = enabled;
  if (!enabled) {
    for (int i = 0; i < WEAPON_COUNT; i++) holster(i);
    throwLeft = 0.0f;
    zoomBlend = 0.0f;
  }
}

void weaponsRefill() {
  for (int i = 0; i < WEAPON_COUNT; i++) {
    holster(i);
    guns[i].ammo = weaponSpecs[i].magazine;
    guns[i].bloom = 0.0f;
    guns[i].next = 0.0f;
  }
  grenades = grenadeLimit;
  grenadeRegenClock = 0.0f;
}

void weaponsSetReserve(int rounds) { reserve = rounds; }

int weaponsTotalAmmo() {
  int total = reserve > 0 ? reserve : 0;
  for (int i = 0; i < WEAPON_COUNT; i++) total += guns[i].ammo;
  return total;
}

void weaponsSetGrenades(int count, float regen) {
  grenadeLimit = count;
  grenades = count;
  grenadeRegen = regen;
  grenadeRegenClock = 0.0f;
}

void setTracerColors(int count, const u32* colors) {
  tracerCount = mini(maxi(count, 0), 3);
  for (int i = 0; i < tracerCount; i++) tracerColors[i] = colors[i] & 0xFFFFFF;
  if (tracerCount == 0) tracerColors[0] = 0xFFC870;
  tracerIndex = 0;
}

u32 tracerColorPeek() { return tracerCount > 0 ? tracerColors[tracerIndex % tracerCount] : tracerColors[0]; }

void weaponsUpdate(float dt) {
  int id = weaponsCurrent;
  const WeaponSpec& s = weaponSpecs[id];
  bool live = weaponsEnabled && player.alive;
  fireTrigger = (player.keys & K_FIRE) != 0;

  if (grenadeRegen > 0.0f && grenades < grenadeLimit) {
    grenadeRegenClock += dt;
    if (grenadeRegenClock >= grenadeRegen) {
      grenadeRegenClock = 0.0f;
      grenades++;
    }
  }

  if (switchLeft > 0.0f) switchLeft = maxf(0.0f, switchLeft - dt);
  if (throwLeft > 0.0f) {
    throwLeft = maxf(0.0f, throwLeft - dt);
    if (!throwReleased && THROW_TIME - throwLeft >= THROW_RELEASE) {
      throwReleased = true;
      if (live) releaseGrenade();
    }
  }
  bool busy = switchLeft > 0.0f || throwLeft > 0.0f;

  bool wantZoom = live && (player.keys & K_AIM) && s.zoom > 1.0f && guns[id].reloadLeft <= 0.0f && !busy;
  float step = minf(1.0f, dt * ZOOM_RATE);
  zoomBlend += ((wantZoom ? 1.0f : 0.0f) - zoomBlend) * step;
  if (!wantZoom && zoomBlend < 0.01f) zoomBlend = 0.0f;
  if (wantZoom && zoomBlend > 0.99f) zoomBlend = 1.0f;
  if (!wantZoom) zoomHigh = false;

  int rounds = gunUpdate(id, dt, live && !busy && fireTrigger);
  for (int r = 0; r < rounds; r++) fireRound(id);
  if (rounds > 0) firingFor = 0.35f;
  else firingFor = maxf(0.0f, firingFor - dt);

  float zoom = 1.0f + (zoomTarget(id) - 1.0f) * zoomBlend;
  host.zoom = zoom;
  host.scoped = usesScope(id) && zoomBlend > 0.5f ? (id == 3 ? 2 : 1) : 0;
  host.weapon = id;
  host.ammo = guns[id].ammo;
  host.magazine = s.magazine;
  host.reserve = reserve;
  host.reloading = guns[id].reloadLeft > 0.0f;
  host.reloadProgress = guns[id].reloadLeft > 0.0f ? 1.0f - guns[id].reloadLeft / s.reload : 1.0f;
  host.spread = currentSpread(id);
  host.grenades = grenades;
  host.ready = models[modelFor(id)].ready;
  host.action = throwLeft > 0.0f ? 4 : (switchLeft > 0.0f ? 3 : (guns[id].reloadLeft > 0.0f ? 2 : (firingFor > 0.0f ? 1 : 0)));
}

float weaponsFov() {
  float zoom = maxf(1.0f, host.zoom);
  return 2.0f * m_atan2(m_tan(BASE_FOV * 0.5f), zoom);
}

float weaponsViewFov() { return VIEW_FOV; }

void weaponsAnimate(float dt) { buildViewModel(dt); }

void weaponsSubmit(float) {
  int id = weaponsCurrent;
  if (host.scoped || !player.alive) return;
  Mat4 world = camera.invView * viewModelLocal;
  drawModel(modelFor(id), world, v4(0, 0, 0, 0), DF_VIEW, nullptr, 0);
  if (throwLeft > 0.0f && models[MODEL_GRENADE].ready) {
    float t = 1.0f - throwLeft / THROW_TIME;
    float up = smoothstepf(0.0f, 0.3f, t);
    if (t < THROW_RELEASE / THROW_TIME + 0.02f) {
      Vec3 lo, hi;
      modelBounds(MODEL_GRENADE, lo, hi);
      float size = maxf(hi.y - lo.y, 0.001f);
      float scale = 0.1f / size;
      Mat4 local = translation(v3(-0.12f + t * 0.3f, -0.32f + up * 0.16f, -0.36f)) * rotationX(t * 3.0f) * scaling(v3(scale, scale, scale)) * translation(-(lo + hi) * 0.5f);
      drawModel(MODEL_GRENADE, camera.invView * local, v4(0, 0, 0, 0), DF_VIEW, nullptr, 0);
    }
  }
}
