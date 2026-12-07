#include "engine.h"

HostState host;


float weaponsFov();
float weaponsViewFov();
void weaponsAnimate(float dt);
u32 tracerColorPeek();
int targetState(int slot);
bool grenadeDetonate(int id, const Vec3& at);
void rendererBeginSubmissions();
extern float screenFlash;

namespace {
Array<Event> events;
bool ready = false;
float lastTime = 0.0f;
float hurtFlash = 0.0f;

void setQuality(int level) {
  quality.level = level;
  if (level <= 0) {
    quality.shadowSize = 1024; quality.textureSize = 512; quality.ssao = 0; quality.shafts = 0; quality.maxParticles = 700;
  } else if (level == 1) {
    quality.shadowSize = 2048; quality.textureSize = 1024; quality.ssao = 1; quality.shafts = 1; quality.maxParticles = 1600;
  } else {
    quality.shadowSize = 4096; quality.textureSize = 2048; quality.ssao = 1; quality.shafts = 1; quality.maxParticles = 2600;
  }
  quality.scale = 1.0f;
}

void updateCamera() {
  camera.eye = playerEye();
  float shake = player.shake * player.shake;
  float jitterYaw = shake > 0.0f ? rng.range(-1.0f, 1.0f) * shake * 0.012f : 0.0f;
  float jitterPitch = shake > 0.0f ? rng.range(-1.0f, 1.0f) * shake * 0.012f : 0.0f;
  float yaw = player.yaw + jitterYaw;
  float pitch = player.pitch + jitterPitch;
  camera.yaw = yaw;
  camera.pitch = pitch;
  float cp = m_cos(pitch), sp = m_sin(pitch);
  camera.forward = {m_sin(yaw) * cp, -sp, m_cos(yaw) * cp};
  camera.right = {-m_cos(yaw), 0.0f, m_sin(yaw)};
  camera.up = cross(camera.right, camera.forward);
  camera.fov = weaponsFov();
  camera.aspect = (float)maxi(host.width, 1) / (float)maxi(host.height, 1);
  camera.nearZ = 0.05f;
  camera.farZ = 1600.0f;
  camera.view = lookAt(camera.eye, camera.eye + camera.forward, camera.up);
  camera.invView = basis(camera.right, camera.up, -camera.forward, camera.eye);
  camera.proj = perspective(camera.fov, camera.aspect, camera.nearZ, camera.farZ);
  camera.viewProj = camera.proj * camera.view;
  camera.viewFov = weaponsViewFov();
  camera.viewProjVm = perspective(camera.viewFov, camera.aspect, 0.01f, 10.0f) * camera.view;
}

void fillHost() {
  host.feetX = player.feet.x; host.feetY = player.feet.y; host.feetZ = player.feet.z;
  host.yaw = player.yaw; host.pitch = player.pitch;
  host.eyeX = camera.eye.x; host.eyeY = camera.eye.y; host.eyeZ = camera.eye.z;
  host.alive = player.alive ? 1 : 0;
  host.grounded = player.grounded ? 1 : 0;
  host.moving = player.moving;
  host.speed = player.speed;
  host.frame++;
}
}

void pushEvent(i32 type, i32 a, i32 b, i32 c, const float* values, int count) {
  if (events.count >= 512) return;
  Event& e = events.pushZero();
  e.type = type; e.a = a; e.b = b; e.c = c;
  for (int i = 0; i < count && i < 10; i++) e.f[i] = values[i];
}

void playSound(i32 id, i32 variant, const Vec3& at, float volume) {
  float f[4] = {at.x, at.y, at.z, volume};
  pushEvent(EV_SOUND, id, variant, 0, f, 4);
}

EXPORT(arena_alloc) void* arena_alloc(int bytes) { return malloc((size_t)bytes); }
EXPORT(arena_free) void arena_free(void* p) { free(p); }
EXPORT(state_ptr) HostState* state_ptr() { return &host; }
EXPORT(state_size) int state_size() { return (int)sizeof(HostState); }
EXPORT(events_ptr) Event* events_ptr() { return events.data; }
EXPORT(events_count) int events_count() { return events.count; }
EXPORT(events_clear) void events_clear() { events.clear(); }

EXPORT(arena_init) int arena_init(int level, int width, int height) {
  setQuality(level);
  host.width = maxi(width, 16);
  host.height = maxi(height, 16);
  materialsInit();
  playerInit();
  weaponsInit();
  effectsInit();
  rendererInit();
  worldBuild();
  rendererResize(host.width, host.height);
  float yaw = 0.0f;
  Vec3 spawn = arenaSpawn(0, &yaw);
  playerRespawn(spawn, yaw);
  updateCamera();
  ready = true;
  return 1;
}

EXPORT(arena_resize) void arena_resize(int width, int height) {
  host.width = maxi(width, 16);
  host.height = maxi(height, 16);
  if (ready) rendererResize(host.width, host.height);
}

EXPORT(arena_frame) void arena_frame(float time, float dt) {
  if (!ready) return;
  dt = clampf(dt, 0.0f, 0.05f);
  lastTime = time;
  playerUpdate(dt);
  updateCamera();
  weaponsUpdate(dt);
  actorsUpdate(dt, time);
  effectsUpdate(dt);
  worldAnimate(time, dt);
  weaponsAnimate(dt);
  hurtFlash = maxf(0.0f, hurtFlash - dt * 2.5f);
  screenFlash = hurtFlash;
  rendererBeginSubmissions();
  worldSubmit();
  actorsSubmit(time);
  weaponsSubmit(time);
  actorsContacts();
  fillHost();
  rendererFrame(time, dt);
}

EXPORT(input_keys) void input_keys(u32 keys) { player.keys = keys; }
EXPORT(input_look) void input_look(float dx, float dy) { if (player.alive) playerLook(dx, dy); }
EXPORT(input_select) void input_select(int id) { weaponsSelect(id); }
EXPORT(input_cycle) void input_cycle(int step) { weaponsCycle(step); }
EXPORT(input_reload) void input_reload() { weaponsReload(); }
EXPORT(input_grenade) void input_grenade() { weaponsThrowGrenade(); }
EXPORT(input_zoom_step) void input_zoom_step() { weaponsZoomStep(); }
EXPORT(set_sensitivity) void set_sensitivity(float scale) { player.sensitivity = clampf(scale, 0.1f, 5.0f); }

EXPORT(player_respawn) void player_respawn(float x, float y, float z, float yaw) {
  playerRespawn(v3(x, y, z), yaw);
  updateCamera();
}
EXPORT(player_alive) void player_alive(int alive) {
  player.alive = alive != 0;
  if (!alive) player.keys = 0;
}
EXPORT(player_kick) void player_kick(float pitch, float yaw, float recover) { playerKick(pitch, yaw, recover); }
EXPORT(player_hurt_flash) void player_hurt_flash(float amount) { hurtFlash = clampf(hurtFlash + amount, 0.0f, 1.0f); }

EXPORT(weapon_spec) void weapon_spec(int id, int mode, int burst, int magazine, const float* f) {
  if (id < 0 || id >= WEAPON_COUNT) return;
  WeaponSpec& s = weaponSpecs[id];
  s.mode = mode;
  s.burst = burst;
  s.magazine = magazine;
  s.damage = f[0]; s.headMultiplier = f[1]; s.roundInterval = f[2]; s.burstDelay = f[3];
  s.spread = f[4]; s.moveSpread = f[5]; s.reload = f[6]; s.range = f[7];
  s.zoom = f[8]; s.zoom2 = f[9]; s.zoomSpread = f[10];
  s.recoilPitch = f[11]; s.recoilYaw = f[12]; s.recoilRecover = f[13];
}

EXPORT(grenade_spec) void grenade_spec(float fuse, float radius, float inner, float damage, float speed, float lift) {
  grenadeSpec = {fuse, radius, inner, damage, speed, lift};
}

EXPORT(weapons_enable) void weapons_enable(int enabled) { weaponsSetEnabled(enabled != 0); }
EXPORT(weapons_refill) void weapons_refill() { weaponsRefill(); }
EXPORT(weapons_reserve) void weapons_reserve(int rounds) { weaponsSetReserve(rounds); }
EXPORT(weapons_total) int weapons_total() { return weaponsTotalAmmo(); }
EXPORT(weapons_grenades) void weapons_grenades(int count, float regen) { weaponsSetGrenades(count, regen); }
EXPORT(weapons_force) void weapons_force(int id) {
  if (id < 0 || id >= WEAPON_COUNT) return;
  weaponsCurrent = id;
}
EXPORT(set_tracers) void set_tracers(int count, u32 a, u32 b, u32 c) {
  u32 colors[3] = {a, b, c};
  setTracerColors(count, colors);
}
EXPORT(tracer_peek) u32 tracer_peek() { return tracerColorPeek(); }

EXPORT(soldier_create) int soldier_create(int team) { return soldierCreate(team); }
EXPORT(soldier_remove) void soldier_remove(int id) { soldierRemove(id); }
EXPORT(soldier_pose) void soldier_pose(int id, float x, float y, float z, float yaw, float pitch, int action, int weapon) {
  soldierPose(id, v3(x, y, z), yaw, pitch, action, weapon);
}
EXPORT(soldier_alive) void soldier_alive(int id, int alive) { soldierAlive(id, alive != 0); }
EXPORT(soldier_teleport) void soldier_teleport(int id, float x, float y, float z) { soldierTeleport(id, v3(x, y, z)); }
EXPORT(soldiers_clear) void soldiers_clear() { soldiersClear(); }

EXPORT(remote_shot) void remote_shot(int weapon, float ox, float oy, float oz, float ex, float ey, float ez, u32 color, int hitPlayer) {
  Vec3 origin = {ox, oy, oz}, end = {ex, ey, ez};
  Vec3 d = end - origin;
  float len = length(d);
  if (len < 0.01f) return;
  Vec3 dir = d * (1.0f / len);
  Vec3 right = normalize(cross(dir, v3(0, 1, 0)));
  Vec3 muzzle = origin + dir * 0.7f + right * 0.22f - v3(0, 0.2f, 0);
  effectsMuzzle(muzzle, dir, weapon, false);
  effectsTracer(muzzle, end, color, weapon == 3 ? 1.6f : 1.0f);
  if (len < 399.0f) {
    if (hitPlayer) effectsImpact(end, -dir, true, color);
    else {
      RayHit hit;
      if (raycastWorld(origin, dir, len + 0.2f, COL_SHOT, hit)) {
        effectsImpact(hit.point, hit.normal, false, color);
        effectsDecal(hit.point, hit.normal, weapon == 3 ? 0.11f : 0.07f, 0);
      }
    }
  }
  playSound(SND_REMOTE_FIRE, weapon, origin, 1.0f);
}

EXPORT(grenade_remote) int grenade_remote(float x, float y, float z, float vx, float vy, float vz, float fuse) {
  return grenadeSpawn(v3(x, y, z), v3(vx, vy, vz), false, fuse);
}
EXPORT(grenade_detonate) int grenade_detonate(int id, float x, float y, float z) { return grenadeDetonate(id, v3(x, y, z)) ? 1 : 0; }
EXPORT(fx_explosion) void fx_explosion(float x, float y, float z) { effectsExplosion(v3(x, y, z)); }
EXPORT(grenades_clear) void grenades_clear() { grenadesClear(); }

EXPORT(targets_setup) void targets_setup(int count) { targetsSetup(count); }
EXPORT(target_raise) void target_raise(int slot, float x, float y, float z, float yaw, float life, float slide) {
  targetRaise(slot, v3(x, y, z), yaw, life, slide);
}
EXPORT(target_state) int target_state(int slot) { return targetState(slot); }
EXPORT(targets_clear) void targets_clear() { targetsClear(); }

EXPORT(raiders_clear) void raiders_clear() { raidersClear(); }
EXPORT(raider_spawn) void raider_spawn(float x, float y, float z, float scale) { raiderSpawn(v3(x, y, z), scale); }
EXPORT(raiders_configure) void raiders_configure(float speed, int playerAlive, int active) { raidersConfigure(speed, playerAlive != 0, active != 0); }
EXPORT(raiders_alive) int raiders_alive() { return raidersAlive(); }
EXPORT(raider_tuning) void raider_tuning(float health, float bat, float reach, float windup, float swing, float recover) {
  raiderHealthMax = health; raiderBatDamage = bat; raiderReach = reach; raiderWindup = windup; raiderSwing = swing; raiderRecover = recover;
}

EXPORT(line_of_sight) int line_of_sight(float ax, float ay, float az, float bx, float by, float bz) { return lineOfSight(v3(ax, ay, az), v3(bx, by, bz)) ? 1 : 0; }
EXPORT(arena_spawn) void arena_spawn(int team, float* out) {
  float yaw = 0.0f;
  Vec3 p = arenaSpawn(team, &yaw);
  out[0] = p.x; out[1] = p.y; out[2] = p.z; out[3] = yaw;
}
EXPORT(effects_clear) void effects_clear() { effectsClear(); }
EXPORT(marks_upgrade) void marks_upgrade(int kill, int headshot) { effectsUpgradeMark(kill != 0, headshot != 0); }
EXPORT(marks_clear) void marks_clear() { effectsClearMarks(); }
