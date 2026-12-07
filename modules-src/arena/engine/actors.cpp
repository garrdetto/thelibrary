#include "engine.h"

float raiderHealthMax = 40.0f, raiderBatDamage = 20.0f, raiderReach = 1.55f, raiderWindup = 0.42f, raiderSwing = 0.2f, raiderRecover = 0.65f;

namespace {
constexpr int MAX_SOLDIERS = 16;
constexpr int MAX_TARGETS = 8;
constexpr int MAX_RAIDERS = 64;
constexpr int MAX_MELTS = 48;
constexpr int MAX_GRENADES = 24;
constexpr int TARGET_BASE = 1000;
constexpr int RAIDER_BASE = 2000;
constexpr float TARGET_HEALTH = 21.0f;
constexpr float TARGET_RISE = 0.22f;
constexpr float SOLDIER_HEIGHT = 1.8f;
constexpr float SOLDIER_RADIUS = 0.45f;
constexpr float HEAD_LINE = 1.45f;

constexpr float RAIDER_RADIUS = 0.42f;
constexpr float RAIDER_HEIGHT = 1.4f;
constexpr float WHEEL_RADIUS = 0.3f;
constexpr float SEPARATION = 1.15f;
constexpr float MELT_TIME = 1.8f;
constexpr float PUDDLE_LIFE = 6.0f;
constexpr float STUCK_CHECK = 0.45f;
constexpr float SWING_FROM = -0.35f;
constexpr float SWING_TO = 1.75f;
constexpr float GRAVITY = -20.0f;

int modelForWeapon(int id) {
  switch (id) {
    case 0: return MODEL_ASSAULT;
    case 1: return MODEL_BATTLE;
    case 2: return MODEL_PISTOL;
    default: return MODEL_SNIPER;
  }
}

bool rayAabb(const Vec3& o, const Vec3& d, const Vec3& lo, const Vec3& hi, float maxT, float& t, Vec3& n) {
  float tmin = 0.0f, tmax = maxT;
  int axis = -1;
  float sign = 0.0f;
  const float* oo = &o.x;
  const float* dd = &d.x;
  const float* l = &lo.x;
  const float* h = &hi.x;
  for (int i = 0; i < 3; i++) {
    if (absf(dd[i]) < 1e-8f) {
      if (oo[i] < l[i] || oo[i] > h[i]) return false;
      continue;
    }
    float inv = 1.0f / dd[i];
    float t0 = (l[i] - oo[i]) * inv, t1 = (h[i] - oo[i]) * inv;
    float s = -1.0f;
    if (t0 > t1) { float tmp = t0; t0 = t1; t1 = tmp; s = 1.0f; }
    if (t0 > tmin) { tmin = t0; axis = i; sign = s; }
    if (t1 < tmax) tmax = t1;
    if (tmin > tmax) return false;
  }
  if (axis < 0) return false;
  t = tmin;
  n = {0, 0, 0};
  (&n.x)[axis] = sign;
  return true;
}

bool raySphere(const Vec3& o, const Vec3& d, const Vec3& c, float r, float maxT, float& t) {
  Vec3 oc = o - c;
  float b = dot(oc, d);
  float cc = dot(oc, oc) - r * r;
  float h = b * b - cc;
  if (h < 0.0f) return false;
  float s = -b - sqrtf_(h);
  if (s < 0.0f || s > maxT) return false;
  t = s;
  return true;
}

bool rayCapsule(const Vec3& o, const Vec3& d, const Vec3& a, const Vec3& b, float r, float maxT, float& t) {
  Vec3 ba = b - a, oa = o - a;
  float baba = dot(ba, ba), bard = dot(ba, d), baoa = dot(ba, oa), rdoa = dot(d, oa), oaoa = dot(oa, oa);
  float qa = baba - bard * bard, qb = baba * rdoa - baoa * bard, qc = baba * oaoa - baoa * baoa - r * r * baba;
  float h = qb * qb - qa * qc;
  if (h >= 0.0f && qa > 1e-8f) {
    float s = (-qb - sqrtf_(h)) / qa;
    float y = baoa + s * bard;
    if (y > 0.0f && y < baba && s >= 0.0f && s <= maxT) { t = s; return true; }
  }
  float best = maxT + 1.0f, ts;
  if (raySphere(o, d, a, r, maxT, ts) && ts < best) best = ts;
  if (raySphere(o, d, b, r, maxT, ts) && ts < best) best = ts;
  if (best <= maxT) { t = best; return true; }
  return false;
}

struct SoldierPart { i32 joint, mesh, material; Mat4 local; };
enum Joint { J_ROOT, J_PELVIS, J_HIP_L, J_HIP_R, J_UPPER, J_SHOULDER_L, J_SHOULDER_R, J_HEAD, J_COUNT };
Array<SoldierPart> soldierParts;
bool soldierBuilt = false;
Vec3 jointOffset[J_COUNT];
i32 jointParent[J_COUNT];

struct Soldier {
  bool used, alive, visible;
  i32 team, action, weapon;
  Vec3 feet, previous;
  float yaw, pitch, speed, stride, noisyFor, fade;
};
Soldier soldiers[MAX_SOLDIERS];

enum TargetState { TS_IDLE = 0, TS_RISING = 1, TS_UP = 2, TS_FALLING = 3 };
struct Target {
  i32 state;
  float health, age, life, slide, yaw;
  Vec3 origin, position;
  bool headshot;
};
Target targets[MAX_TARGETS];
int targetCount = 0;
int targetMeshes[4] = {-1, -1, -1, -1};

enum RaiderPhase { RP_ROLL, RP_WINDUP, RP_SWING, RP_RECOVER };
struct Raider {
  bool alive;
  float health, speedScale;
  Vec3 feet, velocity;
  bool grounded;
  i32 phase;
  float phaseTime;
  bool struck;
  float yaw, stuckClock, sidestep, sideSign, shoulder, wheelSpin;
  Vec3 stuckFrom;
  bool lastHeadshot;
};
Raider raiders[MAX_RAIDERS];
int raiderAliveCount = 0;
float raiderSpeedNow = 2.4f;
bool raiderPlayerAlive = false;
bool raidersActive = false;
float raiderClock = 0.0f;
int puddleMesh = -1;
int fallbackRaiderMesh = -1;

struct Melt { bool used; Vec3 at; float yaw, shoulder, age, spin, puddleYaw; };
Melt melts[MAX_MELTS];

struct Grenade { bool used, local, resting; i32 id; Vec3 position, velocity; float fuse, angle, spin, life; Vec3 axis; };
Grenade grenades[MAX_GRENADES];
int grenadeIds = 1;
int grenadeFallbackMesh = -1;

u32 H_SHOULDER, H_WHEEL_L, H_WHEEL_R;

void buildSoldierParts() {
  if (soldierBuilt) return;
  soldierBuilt = true;
  jointParent[J_ROOT] = -1; jointOffset[J_ROOT] = {0, 0, 0};
  jointParent[J_PELVIS] = J_ROOT; jointOffset[J_PELVIS] = {0, 0.98f, 0};
  jointParent[J_HIP_L] = J_PELVIS; jointOffset[J_HIP_L] = {-0.13f, -0.06f, 0};
  jointParent[J_HIP_R] = J_PELVIS; jointOffset[J_HIP_R] = {0.13f, -0.06f, 0};
  jointParent[J_UPPER] = J_PELVIS; jointOffset[J_UPPER] = {0, 0.1f, 0};
  jointParent[J_SHOULDER_L] = J_UPPER; jointOffset[J_SHOULDER_L] = {-0.35f, 0.5f, 0};
  jointParent[J_SHOULDER_R] = J_UPPER; jointOffset[J_SHOULDER_R] = {0.35f, 0.5f, 0};
  jointParent[J_HEAD] = J_UPPER; jointOffset[J_HEAD] = {0, 0.78f, 0.02f};
  MeshBuilder b;
  auto boxPart = [&](int joint, int material, float w, float h, float d, float x, float y, float z, float rx) {
    b.clear();
    b.box(Mat4::identity(), v3(w, h, d), 2.0f, minf(0.03f, minf(w, minf(h, d)) * 0.3f));
    soldierParts.push({joint, b.upload(), material, translation(v3(x, y, z)) * rotationX(rx)});
  };
  auto capsulePart = [&](int joint, int material, float r, float h, float x, float y, float z, float rx) {
    b.clear();
    b.capsule(Mat4::identity(), r, h, 16);
    soldierParts.push({joint, b.upload(), material, translation(v3(x, y, z)) * rotationX(rx)});
  };
  auto spherePart = [&](int joint, int material, float d, float x, float y, float z, const Vec3& s) {
    b.clear();
    b.sphere(Mat4::identity(), d * 0.5f, 24, 16);
    soldierParts.push({joint, b.upload(), material, translation(v3(x, y, z)) * scaling(s)});
  };
  const int ARMOR = -1;
  boxPart(J_PELVIS, M_UNDERSUIT, 0.46f, 0.22f, 0.28f, 0, 0, 0, 0);
  for (int side = 0; side < 2; side++) {
    int hip = side ? J_HIP_R : J_HIP_L;
    capsulePart(hip, M_UNDERSUIT, 0.1f, 0.5f, 0, -0.22f, 0, 0);
    boxPart(hip, ARMOR, 0.2f, 0.3f, 0.08f, 0, -0.2f, 0.09f, 0);
    capsulePart(hip, ARMOR, 0.095f, 0.5f, 0, -0.66f, 0, 0);
    boxPart(hip, M_UNDERSUIT, 0.17f, 0.12f, 0.32f, 0, -0.9f, 0.05f, 0);
  }
  boxPart(J_UPPER, M_UNDERSUIT, 0.38f, 0.26f, 0.24f, 0, 0.12f, 0, 0);
  boxPart(J_UPPER, ARMOR, 0.56f, 0.36f, 0.34f, 0, 0.42f, 0.02f, 0);
  boxPart(J_UPPER, ARMOR, 0.42f, 0.2f, 0.08f, 0, 0.46f, 0.2f, -0.25f);
  boxPart(J_UPPER, M_UNDERSUIT, 0.4f, 0.4f, 0.14f, 0, 0.4f, -0.22f, 0);
  for (int side = 0; side < 2; side++) {
    float sx = side ? 1.0f : -1.0f;
    spherePart(J_UPPER, ARMOR, 0.3f, sx * 0.35f, 0.56f, 0, v3(1.1f, 0.8f, 1.0f));
    int shoulder = side ? J_SHOULDER_R : J_SHOULDER_L;
    capsulePart(shoulder, M_UNDERSUIT, 0.08f, 0.42f, 0, -0.18f, 0, 0);
    capsulePart(shoulder, ARMOR, 0.085f, 0.36f, 0, -0.5f, 0.11f, 2.47f);
  }
  spherePart(J_HEAD, ARMOR, 0.32f, 0, 0, 0, v3(0.95f, 1.0f, 1.08f));
  spherePart(J_HEAD, M_VISOR, 0.24f, 0, 0, 0.08f, v3(1.05f, 0.55f, 0.75f));
}

void drawSoldier(const Soldier& s, int index) {
  float swing = m_sin(s.stride) * minf(1.0f, s.speed / 6.0f) * 0.65f;
  Mat4 joints[J_COUNT];
  Mat4 root = translation(s.feet) * rotationY(s.yaw);
  for (int j = 0; j < J_COUNT; j++) {
    Mat4 local = translation(jointOffset[j]);
    if (j == J_HIP_L) local = local * rotationX(swing);
    else if (j == J_HIP_R) local = local * rotationX(-swing);
    else if (j == J_SHOULDER_L) local = local * eulerYXZ(-0.9f + s.pitch * 0.8f, 0.45f, 0);
    else if (j == J_SHOULDER_R) local = local * eulerYXZ(-0.9f + s.pitch * 0.8f, -0.15f, 0);
    else if (j == J_UPPER) local = local * rotationX(s.pitch * 0.6f);
    joints[j] = jointParent[j] < 0 ? root * local : joints[jointParent[j]] * local;
  }
  int armor = s.team == 0 ? M_ARMOR_BLUE : M_ARMOR_RED;
  Vec4 param = v4(0, 0, (float)index, 0);
  for (int i = 0; i < soldierParts.count; i++) {
    const SoldierPart& p = soldierParts[i];
    submit(p.mesh, p.material < 0 ? armor : p.material, joints[p.joint] * p.local, param, DF_SHADOW);
  }
  int slot = modelForWeapon(s.weapon);
  if (models[slot].ready) {
    Vec3 lo, hi;
    modelBounds(slot, lo, hi);
    float len = maxf(hi.x - lo.x, 0.001f);
    float scale = (s.weapon == 2 ? 0.32f : (s.weapon == 3 ? 1.1f : 0.82f)) / len;
    Mat4 gun = joints[J_UPPER] * translation(v3(0.12f, 0.3f, 0.36f)) * rotationY(HALF_PI) * scaling(v3(scale, scale, scale)) * translation(-(lo + hi) * 0.5f);
    drawModel(slot, gun, param, DF_SHADOW, nullptr, 0);
  }
}

Mat4 targetHinge(const Target& t) {
  float angle = 0.0f;
  if (t.state == TS_RISING) angle = -HALF_PI * (1.0f - minf(1.0f, t.age / TARGET_RISE));
  else if (t.state == TS_FALLING) angle = -HALF_PI * minf(1.0f, t.age / TARGET_RISE);
  else if (t.state == TS_IDLE) angle = -HALF_PI;
  return translation(t.position) * rotationY(t.yaw) * rotationX(angle);
}

bool targetAlive(const Target& t) { return t.state == TS_RISING || t.state == TS_UP; }

void buildTargetMeshes() {
  if (targetMeshes[0] >= 0) return;
  MeshBuilder b;
  b.box(translation(v3(0, 0.04f, 0)), v3(0.7f, 0.08f, 0.4f), 2.0f, 0.02f);
  targetMeshes[0] = b.upload();
  b.clear();
  b.cylinder(translation(v3(0, 0.42f, 0)), 0.03f, 0.75f, 12, 1.0f, true);
  targetMeshes[1] = b.upload();
  b.clear();
  b.box(translation(v3(0, 1.15f, 0)), v3(0.56f, 0.78f, 0.05f), 2.0f, 0.012f);
  targetMeshes[2] = b.upload();
  b.clear();
  b.cylinder(translation(v3(0, 1.72f, 0)) * rotationX(HALF_PI), 0.15f, 0.05f, 28, 1.0f, true);
  targetMeshes[3] = b.upload();
  b.clear();
  b.disc(Mat4::identity(), 1.0f, 40, 1.0f);
  puddleMesh = b.upload();
  b.clear();
  b.capsule(translation(v3(0, 0.7f, 0)), 0.4f, 1.4f, 16);
  fallbackRaiderMesh = b.upload();
  b.clear();
  b.sphere(Mat4::identity(), 0.06f, 16, 10);
  grenadeFallbackMesh = b.upload();
  H_SHOULDER = hashString("Prop_Shoulder", 13);
  H_WHEEL_L = hashString("Wheel_L", 7);
  H_WHEEL_R = hashString("Wheel_R", 7);
}

const ModelNode* findNode(int slot, u32 name) {
  Model& m = models[slot];
  for (int i = 0; i < m.nodes.count; i++) if (m.nodes[i].name == name) return &m.nodes[i];
  return nullptr;
}

int raiderPoses(NodePose* poses, float shoulder, float spin) {
  int n = 0;
  const ModelNode* s = findNode(MODEL_RAIDER, H_SHOULDER);
  if (s) poses[n++] = {H_SHOULDER, translation(s->t) * rotationX(shoulder) * scaling(s->s)};
  const ModelNode* wl = findNode(MODEL_RAIDER, H_WHEEL_L);
  if (wl) poses[n++] = {H_WHEEL_L, translation(wl->t) * rotationX(spin) * quatMatrix(wl->q.x, wl->q.y, wl->q.z, wl->q.w) * scaling(wl->s)};
  const ModelNode* wr = findNode(MODEL_RAIDER, H_WHEEL_R);
  if (wr) poses[n++] = {H_WHEEL_R, translation(wr->t) * rotationX(spin) * quatMatrix(wr->q.x, wr->q.y, wr->q.z, wr->q.w) * scaling(wr->s)};
  return n;
}

struct Ramp { i32 deck; Vec3 bottom, top; };
enum Level { LV_FLOOR = 0, LV_NORTH = 1, LV_SOUTH = 2, LV_CENTRE = 3 };
Ramp ramps[12];
int rampCount = 0;

void buildRamps() {
  if (rampCount) return;
  for (int si = 0; si < 2; si++) {
    float side = si ? -1.0f : 1.0f;
    int deck = si ? LV_SOUTH : LV_NORTH;
    for (int xi = 0; xi < 2; xi++) {
      float sx = xi ? -1.0f : 1.0f;
      ramps[rampCount++] = {deck, v3(sx * 8, 0, side * 29.5f), v3(sx * 8, 4, side * 42)};
      ramps[rampCount++] = {deck, v3(sx * 30.5f, 0, side * 2.5f), v3(sx * 30.5f, 4, side * 15)};
    }
  }
  for (int si = 0; si < 2; si++) {
    float side = si ? -1.0f : 1.0f;
    ramps[rampCount++] = {LV_CENTRE, v3(0, 0, side * 14), v3(0, 2, side * 4.5f)};
    ramps[rampCount++] = {LV_CENTRE, v3(side * 14, 0, 0), v3(side * 4.5f, 2, 0)};
  }
}

int levelOf(const Vec3& p) {
  if (p.y < 1.1f) return LV_FLOOR;
  if (absf(p.x) < 12.6f && absf(p.z) < 12.6f) return LV_CENTRE;
  return p.z >= 0.0f ? LV_NORTH : LV_SOUTH;
}

bool onRamp(const Vec3& p, const Ramp& r) {
  bool alongX = r.bottom.z == r.top.z;
  float along = alongX ? p.x : p.z;
  float across = alongX ? p.z - r.bottom.z : p.x - r.bottom.x;
  float from = alongX ? r.bottom.x : r.bottom.z;
  float to = alongX ? r.top.x : r.top.z;
  return absf(across) < 2.4f && along > minf(from, to) - 0.5f && along < maxf(from, to) + 0.5f;
}

const Ramp& bestRamp(int deck, const Vec3& from, const Vec3& to, bool entryBottom) {
  int best = 0;
  float cost = 1e30f;
  for (int i = 0; i < rampCount; i++) {
    if (ramps[i].deck != deck) continue;
    const Vec3& entry = entryBottom ? ramps[i].bottom : ramps[i].top;
    const Vec3& exit = entryBottom ? ramps[i].top : ramps[i].bottom;
    float total = flatDistance(from, entry) + flatDistance(exit, to);
    if (total < cost) { cost = total; best = i; }
  }
  return ramps[best];
}

Vec3 aroundPylon(const Vec3& from, const Vec3& feet, bool& direct) {
  float dx = feet.x - from.x, dz = feet.z - from.z;
  float len2 = dx * dx + dz * dz;
  if (len2 < 1e-6f) return feet;
  float t = clampf(-(from.x * dx + from.z * dz) / len2, 0.0f, 1.0f);
  float cx = from.x + dx * t, cz = from.z + dz * t;
  float clearance = sqrtf_(cx * cx + cz * cz);
  if (clearance >= 2.1f) return feet;
  if (clearance < 0.05f) {
    float len = sqrtf_(len2);
    cx = dz / len;
    cz = -dx / len;
  } else {
    cx /= clearance;
    cz /= clearance;
  }
  direct = false;
  return v3(cx * 2.7f, feet.y, cz * 2.7f);
}

Vec3 nextWaypoint(const Vec3& from, const Vec3& feet, bool& direct) {
  direct = false;
  for (int i = 0; i < rampCount; i++) {
    const Ramp& r = ramps[i];
    if (!onRamp(from, r) || from.y < 0.2f || from.y > r.top.y - 0.3f) continue;
    int target = levelOf(feet);
    if (target != r.deck && target != LV_FLOOR) return r.bottom;
    if (feet.y > from.y + 0.4f) return r.top;
    if (feet.y < from.y - 0.4f) return r.bottom;
    direct = true;
    return feet;
  }
  int mine = levelOf(from), theirs = levelOf(feet);
  if (mine == theirs) {
    direct = true;
    if (mine == LV_CENTRE) return aroundPylon(from, feet, direct);
    return feet;
  }
  if (mine == LV_FLOOR) {
    const Ramp& r = bestRamp(theirs, from, feet, true);
    if (onRamp(from, r) || flatDistance(from, r.bottom) < 1.3f) return r.top;
    return r.bottom;
  }
  const Ramp& r = bestRamp(mine, from, feet, false);
  if (onRamp(from, r) || flatDistance(from, r.top) < 1.3f) return r.bottom;
  return r.top;
}

void killRaider(int index, bool headshot) {
  Raider& r = raiders[index];
  if (!r.alive) return;
  r.alive = false;
  raiderAliveCount--;
  for (int i = 0; i < MAX_MELTS; i++) {
    if (melts[i].used) continue;
    melts[i] = {true, r.feet, r.yaw, r.shoulder, 0.0f, rng.range(-0.3f, 0.3f), rng.range(0.0f, PI)};
    break;
  }
  float f[3] = {r.feet.x, r.feet.y, r.feet.z};
  pushEvent(EV_RAIDER_KILLED, headshot ? 1 : 0, index, 0, f, 3);
  playSound(SND_MELT, 0, r.feet, 0.8f);
}

void steerRaider(Raider& r, float dt) {
  Vec3 feet = player.feet;
  bool direct = false;
  Vec3 goal = nextWaypoint(r.feet, feet, direct);
  float gx = goal.x - r.feet.x, gz = goal.z - r.feet.z;
  float distance = sqrtf_(gx * gx + gz * gz);
  float flat = flatDistance(feet, r.feet);
  float rise = feet.y - r.feet.y;
  bool alive = raiderPlayerAlive;
  bool inReach = alive && flat < raiderReach + 0.25f && rise > -1.0f && rise < 2.1f;
  r.phaseTime += dt;
  if (r.phase == RP_ROLL && inReach) {
    r.phase = RP_WINDUP; r.phaseTime = 0; r.struck = false;
  } else if (r.phase == RP_WINDUP && r.phaseTime >= raiderWindup) {
    r.phase = RP_SWING; r.phaseTime = 0;
    playSound(SND_SWING, 0, r.feet, 0.6f);
  } else if (r.phase == RP_SWING) {
    if (!r.struck && r.phaseTime >= raiderSwing * 0.6f) {
      r.struck = true;
      if (alive && flat < raiderReach + 0.45f && rise > -1.0f && rise < 2.2f) {
        float f[3] = {r.feet.x, r.feet.y, r.feet.z};
        pushEvent(EV_PLAYER_HURT, (i32)raiderBatDamage, 0, 0, f, 3);
        player.shake = maxf(player.shake, 0.5f);
        playerKick(0.03f, rng.range(-0.04f, 0.04f), 8.0f);
      }
    }
    if (r.phaseTime >= raiderSwing) { r.phase = RP_RECOVER; r.phaseTime = 0; }
  } else if (r.phase == RP_RECOVER && r.phaseTime >= raiderRecover) {
    r.phase = RP_ROLL; r.phaseTime = 0;
  }
  float t = r.phaseTime;
  if (r.phase == RP_WINDUP) r.shoulder = SWING_FROM - 0.55f * minf(1.0f, t / raiderWindup);
  else if (r.phase == RP_SWING) r.shoulder = SWING_FROM - 0.55f + (SWING_TO - SWING_FROM + 0.55f) * minf(1.0f, t / raiderSwing);
  else if (r.phase == RP_RECOVER) r.shoulder = SWING_TO + (SWING_FROM - SWING_TO) * minf(1.0f, t / raiderRecover);
  else r.shoulder = SWING_FROM + m_sin(raiderClock * 3.0f + r.speedScale * 9.0f) * 0.08f;

  bool attacking = r.phase != RP_ROLL;
  float top = raiderSpeedNow * r.speedScale * (attacking ? 0.2f : 1.0f);
  float wantX = distance > 0.01f ? gx / distance * top : 0.0f;
  float wantZ = distance > 0.01f ? gz / distance * top : 0.0f;
  if (flat < 0.9f && direct) { wantX *= 0.1f; wantZ *= 0.1f; }
  if (r.sidestep > 0.0f) {
    r.sidestep -= dt;
    float sx = -wantZ * r.sideSign, sz = wantX * r.sideSign;
    wantX = wantX * 0.25f + sx;
    wantZ = wantZ * 0.25f + sz;
  }
  float blend = minf(1.0f, dt * 5.0f);
  r.velocity.x += (wantX - r.velocity.x) * blend;
  r.velocity.z += (wantZ - r.velocity.z) * blend;
  r.velocity.y += GRAVITY * dt;
  Vec3 before = r.feet;
  bool wasGrounded = r.grounded;
  r.feet += r.velocity * dt;
  bool grounded = false;
  resolveCapsule(r.feet, RAIDER_RADIUS, RAIDER_HEIGHT, r.velocity, grounded, nullptr);
  if (!grounded && wasGrounded && r.velocity.y <= 0.0f) {
    Vec3 saved = r.feet;
    r.feet.y -= 0.14f;
    bool snapped = false;
    resolveCapsule(r.feet, RAIDER_RADIUS, RAIDER_HEIGHT, r.velocity, snapped, nullptr);
    if (snapped) { grounded = true; r.velocity.y = 0.0f; }
    else r.feet = saved;
  }
  r.grounded = grounded;
  if (r.feet.y < -20.0f) { r.feet = v3(0, 0.5f, 0); r.velocity = v3(0, 0, 0); }
  float moved = flatDistance(r.feet, before);
  r.wheelSpin += moved / WHEEL_RADIUS;
  float vlen = sqrtf_(r.velocity.x * r.velocity.x + r.velocity.z * r.velocity.z);
  float heading = vlen > 0.3f ? m_atan2(r.velocity.x, r.velocity.z) : m_atan2(feet.x - r.feet.x, feet.z - r.feet.z);
  float turn = wrapAngle(heading - r.yaw);
  r.yaw = wrapAngle(r.yaw + turn * minf(1.0f, dt * (attacking ? 10.0f : 6.0f)));
  r.stuckClock += dt;
  if (r.stuckClock >= STUCK_CHECK) {
    float progress = flatDistance(r.feet, r.stuckFrom);
    if (!attacking && progress < top * STUCK_CHECK * 0.3f && r.sidestep <= 0.0f) {
      r.sidestep = rng.range(0.6f, 1.1f);
      r.sideSign = rng.uniform() < 0.5f ? -1.0f : 1.0f;
    }
    r.stuckClock = 0.0f;
    r.stuckFrom = r.feet;
  }
}

void separateRaiders(float dt) {
  float push = minf(1.0f, dt * 6.0f);
  for (int i = 0; i < MAX_RAIDERS; i++) {
    if (!raiders[i].alive) continue;
    for (int j = i + 1; j < MAX_RAIDERS; j++) {
      if (!raiders[j].alive) continue;
      Vec3& a = raiders[i].feet;
      Vec3& b = raiders[j].feet;
      float dx = b.x - a.x, dz = b.z - a.z;
      if (absf(b.y - a.y) > 1.2f) continue;
      float d2 = dx * dx + dz * dz;
      if (d2 >= SEPARATION * SEPARATION || d2 < 1e-6f) continue;
      float d = sqrtf_(d2);
      float shove = (SEPARATION - d) / d * 0.5f * push * 4.0f;
      raiders[i].velocity.x -= dx * shove;
      raiders[i].velocity.z -= dz * shove;
      raiders[j].velocity.x += dx * shove;
      raiders[j].velocity.z += dz * shove;
    }
  }
}

void pushPlayerOut() {
  float x = 0.0f, z = 0.0f;
  for (int i = 0; i < MAX_RAIDERS; i++) {
    const Raider& r = raiders[i];
    if (!r.alive || absf(player.feet.y - r.feet.y) > 1.3f) continue;
    float dx = player.feet.x - r.feet.x, dz = player.feet.z - r.feet.z;
    float d = sqrtf_(dx * dx + dz * dz);
    float min = RAIDER_RADIUS + 0.45f;
    if (d >= min || d < 1e-4f) continue;
    x += dx / d * (min - d);
    z += dz / d * (min - d);
  }
  if (x != 0.0f || z != 0.0f) {
    player.feet.x += x;
    player.feet.z += z;
    bool grounded = player.grounded;
    resolveCapsule(player.feet, 0.42f, 1.8f, player.velocity, grounded, nullptr);
  }
}

void explodeGrenade(Grenade& g) {
  effectsExplosion(g.position);
  float f[3] = {g.position.x, g.position.y, g.position.z};
  pushEvent(EV_GRENADE_BLAST, g.id, g.local ? 1 : 0, 0, f, 3);
  actorsBlast(g.position, grenadeSpec.radius, grenadeSpec.innerRadius, grenadeSpec.damage, g.local);
  g.used = false;
}

void stepGrenade(Grenade& g, float dt) {
  if (g.resting) return;
  g.velocity.y += GRAVITY * dt;
  g.velocity *= 1.0f / (1.0f + 0.05f * dt);
  Vec3 move = g.velocity * dt;
  float len = length(move);
  if (len < 1e-6f) return;
  Vec3 dir = move * (1.0f / len);
  RayHit hit;
  const float R = 0.07f;
  if (raycastWorld(g.position, dir, len + R, COL_SHOT, hit)) {
    g.position = g.position + dir * maxf(0.0f, hit.t - R);
    Vec3 n = hit.normal;
    float into = dot(g.velocity, n);
    Vec3 normalPart = n * into;
    Vec3 tangent = g.velocity - normalPart;
    g.velocity = tangent * 0.7f - normalPart * 0.35f;
    float speed = length(g.velocity);
    if (absf(into) > 2.0f) playSound(SND_BOUNCE, 0, g.position, saturate(absf(into) / 12.0f));
    g.spin = speed * 6.0f;
    if (n.y > 0.6f && absf(into) < 1.6f && speed < 1.2f) {
      g.resting = true;
      g.velocity = {0, 0, 0};
    }
  } else {
    g.position += move;
  }
  Vec3 normal;
  resolveSphere(g.position, R, normal);
}
}

bool raycastActors(const Vec3& origin, const Vec3& dir, float maxT, ActorHit& out) {
  bool any = false;
  float best = maxT;
  for (int i = 0; i < MAX_SOLDIERS; i++) {
    const Soldier& s = soldiers[i];
    if (!s.used || !s.alive) continue;
    float t;
    Vec3 a = s.feet + v3(0, SOLDIER_RADIUS, 0), b = s.feet + v3(0, SOLDIER_HEIGHT - SOLDIER_RADIUS, 0);
    if (rayCapsule(origin, dir, a, b, SOLDIER_RADIUS, best, t)) {
      best = t;
      any = true;
      out.actor = i;
      out.t = t;
      out.point = origin + dir * t;
      Vec3 axis = {s.feet.x, clampf(out.point.y, a.y, b.y), s.feet.z};
      out.normal = normalize(out.point - axis);
      out.part = out.point.y - s.feet.y >= HEAD_LINE ? 1 : 0;
    }
  }
  for (int i = 0; i < targetCount; i++) {
    const Target& tg = targets[i];
    if (!targetAlive(tg)) continue;
    Mat4 inv = inverse(targetHinge(tg));
    Vec3 o = inv.point(origin), d = inv.dir(dir);
    float t;
    Vec3 n;
    if (rayAabb(o, d, v3(-0.28f, 0.76f, -0.025f), v3(0.28f, 1.54f, 0.025f), best, t, n)) {
      best = t; any = true;
      out = {TARGET_BASE + i, 0, t, origin + dir * t, normalize(targetHinge(tg).dir(n))};
    }
    if (rayAabb(o, d, v3(-0.15f, 1.57f, -0.025f), v3(0.15f, 1.87f, 0.025f), best, t, n)) {
      Vec3 p = o + d * t;
      float dx = p.x, dy = p.y - 1.72f;
      if (dx * dx + dy * dy <= 0.0225f) {
        best = t; any = true;
        out = {TARGET_BASE + i, 1, t, origin + dir * t, normalize(targetHinge(tg).dir(n))};
      }
    }
  }
  for (int i = 0; i < MAX_RAIDERS; i++) {
    const Raider& r = raiders[i];
    if (!r.alive) continue;
    if (flatDistance(r.feet, origin + dir * minf(best, dot(r.feet - origin, dir))) > 2.0f) continue;
    Mat4 world = translation(r.feet) * rotationY(r.yaw);
    Mat4 inv = inverse(world);
    Vec3 o = inv.point(origin), d = inv.dir(dir);
    float t;
    Vec3 n;
    if (raySphere(o, d, v3(0, 1.27f, 0.06f), 0.17f, best, t)) {
      best = t; any = true;
      Vec3 p = origin + dir * t;
      out = {RAIDER_BASE + i, 1, t, p, normalize(p - world.point(v3(0, 1.27f, 0.06f)))};
    }
    if (rayAabb(o, d, v3(-0.31f, 0.095f, -0.37f), v3(0.31f, 1.145f, 0.41f), best, t, n)) {
      best = t; any = true;
      out = {RAIDER_BASE + i, 0, t, origin + dir * t, normalize(world.dir(n))};
    }
  }
  return any;
}

bool actorDamage(int actor, int part, float damage, const Vec3&, bool headshot) {
  if (actor >= RAIDER_BASE) {
    Raider& r = raiders[actor - RAIDER_BASE];
    if (!r.alive) return false;
    r.health -= damage;
    r.lastHeadshot = headshot;
    pushEvent(EV_LOCAL_HIT, AK_RAIDER, part, 0, nullptr, 0);
    if (r.health > 0.0f) return false;
    killRaider(actor - RAIDER_BASE, headshot);
    return true;
  }
  if (actor >= TARGET_BASE) {
    int slot = actor - TARGET_BASE;
    Target& t = targets[slot];
    if (!targetAlive(t)) return false;
    t.health -= damage;
    if (part == 1) t.headshot = true;
    pushEvent(EV_LOCAL_HIT, AK_TARGET, part, 0, nullptr, 0);
    if (t.health > 0.0f) return false;
    float f[5] = {t.age, t.life, t.slide, t.position.x, t.position.z};
    pushEvent(EV_TARGET_DROPPED, slot, t.headshot ? 1 : 0, 0, f, 5);
    t.state = TS_FALLING;
    t.age = 0.0f;
    return true;
  }
  return false;
}

Vec3 actorPosition(int actor, bool* exists) {
  if (actor >= RAIDER_BASE && actor < RAIDER_BASE + MAX_RAIDERS) {
    const Raider& r = raiders[actor - RAIDER_BASE];
    if (exists) *exists = r.alive;
    return r.feet;
  }
  if (actor >= TARGET_BASE && actor < TARGET_BASE + MAX_TARGETS) {
    const Target& t = targets[actor - TARGET_BASE];
    if (exists) *exists = t.state != TS_IDLE;
    return t.position;
  }
  if (actor >= 0 && actor < MAX_SOLDIERS) {
    if (exists) *exists = soldiers[actor].used;
    return soldiers[actor].feet;
  }
  if (exists) *exists = false;
  return {0, 0, 0};
}

void actorsBlast(const Vec3& at, float radius, float inner, float damage, bool local) {
  if (!local) return;
  auto falloff = [&](float d) { return d <= inner ? damage : damage * saturate(1.0f - (d - inner) / (radius - inner)); };
  for (int i = 0; i < MAX_RAIDERS; i++) {
    Raider& r = raiders[i];
    if (!r.alive) continue;
    Vec3 center = r.feet + v3(0, 0.7f, 0);
    float d = length(center - at);
    if (d > radius || !lineOfSight(at + v3(0, 0.2f, 0), center)) continue;
    r.health -= falloff(d);
    if (r.health <= 0.0f) killRaider(i, false);
  }
  for (int i = 0; i < targetCount; i++) {
    Target& t = targets[i];
    if (!targetAlive(t)) continue;
    Vec3 center = t.position + v3(0, 1.2f, 0);
    float d = length(center - at);
    if (d > radius || !lineOfSight(at + v3(0, 0.2f, 0), center)) continue;
    t.health -= falloff(d);
    if (t.health <= 0.0f) {
      float f[5] = {t.age, t.life, t.slide, t.position.x, t.position.z};
      pushEvent(EV_TARGET_DROPPED, i, 0, 0, f, 5);
      t.state = TS_FALLING;
      t.age = 0.0f;
    }
  }
  if (player.alive) {
    Vec3 center = player.feet + v3(0, 0.9f, 0);
    float d = length(center - at);
    if (d <= radius && lineOfSight(at + v3(0, 0.2f, 0), center)) {
      float f[3] = {at.x, at.y, at.z};
      pushEvent(EV_BLAST_HIT, (i32)(falloff(d) + 0.5f), 0, 0, f, 3);
    }
  }
}

int soldierCreate(int team) {
  buildSoldierParts();
  for (int i = 0; i < MAX_SOLDIERS; i++) {
    if (soldiers[i].used) continue;
    soldiers[i] = {};
    soldiers[i].used = true;
    soldiers[i].alive = true;
    soldiers[i].team = team;
    soldiers[i].weapon = 1;
    return i;
  }
  return -1;
}

void soldierRemove(int id) { if (id >= 0 && id < MAX_SOLDIERS) soldiers[id].used = false; }

void soldierPose(int id, const Vec3& feet, float yaw, float pitch, int action, int weapon) {
  if (id < 0 || id >= MAX_SOLDIERS || !soldiers[id].used) return;
  Soldier& s = soldiers[id];
  s.feet = feet;
  s.yaw = yaw;
  s.pitch = pitch;
  s.action = action;
  s.weapon = weapon;
}

void soldierAlive(int id, bool alive) { if (id >= 0 && id < MAX_SOLDIERS) soldiers[id].alive = alive; }

void soldierTeleport(int id, const Vec3& feet) {
  if (id < 0 || id >= MAX_SOLDIERS) return;
  soldiers[id].feet = feet;
  soldiers[id].previous = feet;
}

void soldiersClear() { for (int i = 0; i < MAX_SOLDIERS; i++) soldiers[i].used = false; }

void targetsSetup(int count) {
  buildTargetMeshes();
  targetCount = mini(count, MAX_TARGETS);
  for (int i = 0; i < MAX_TARGETS; i++) targets[i] = {};
}

void targetRaise(int slot, const Vec3& at, float facingYaw, float life, float slide) {
  if (slot < 0 || slot >= targetCount) return;
  Target& t = targets[slot];
  t.origin = at;
  t.position = at;
  t.yaw = facingYaw;
  t.health = TARGET_HEALTH;
  t.age = 0.0f;
  t.life = life;
  t.slide = slide;
  t.state = TS_RISING;
  t.headshot = false;
  playSound(SND_TARGET_UP, 0, at, 0.6f);
}

void targetsClear() { targetCount = 0; }

int targetState(int slot) { return slot >= 0 && slot < targetCount ? targets[slot].state : 0; }

void raidersClear() {
  for (int i = 0; i < MAX_RAIDERS; i++) raiders[i].alive = false;
  for (int i = 0; i < MAX_MELTS; i++) melts[i].used = false;
  raiderAliveCount = 0;
}

void raiderSpawn(const Vec3& at, float speedScale) {
  buildTargetMeshes();
  buildRamps();
  for (int i = 0; i < MAX_RAIDERS; i++) {
    if (raiders[i].alive) continue;
    Raider& r = raiders[i];
    r = {};
    r.alive = true;
    r.health = raiderHealthMax;
    r.speedScale = speedScale;
    r.feet = at;
    r.stuckFrom = at;
    r.yaw = m_atan2(player.feet.x - at.x, player.feet.z - at.z);
    r.shoulder = SWING_FROM;
    r.sideSign = 1.0f;
    raiderAliveCount++;
    return;
  }
}

void raidersConfigure(float speed, bool playerAlive, bool active) {
  raiderSpeedNow = speed;
  raiderPlayerAlive = playerAlive;
  raidersActive = active;
}

int raidersAlive() { return raiderAliveCount; }

int grenadeSpawn(const Vec3& origin, const Vec3& velocity, bool local, float fuse) {
  buildTargetMeshes();
  int slot = -1;
  for (int i = 0; i < MAX_GRENADES; i++) if (!grenades[i].used) { slot = i; break; }
  if (slot < 0) slot = 0;
  Grenade& g = grenades[slot];
  g = {};
  g.used = true;
  g.local = local;
  g.id = grenadeIds++;
  g.position = origin;
  g.velocity = velocity;
  g.fuse = local ? fuse : fuse + 3.0f;
  g.axis = normalize(rng.unitSphere());
  g.spin = 12.0f;
  return g.id;
}

bool grenadeDetonate(int id, const Vec3& at) {
  for (int i = 0; i < MAX_GRENADES; i++) {
    Grenade& g = grenades[i];
    if (!g.used || g.id != id) continue;
    g.position = at;
    explodeGrenade(g);
    return true;
  }
  return false;
}

void grenadesClear() { for (int i = 0; i < MAX_GRENADES; i++) grenades[i].used = false; }

void grenadesUpdate(float dt) {
  for (int i = 0; i < MAX_GRENADES; i++) {
    Grenade& g = grenades[i];
    if (!g.used) continue;
    int steps = (int)ceilf_(dt / (1.0f / 120.0f));
    if (steps < 1) steps = 1;
    if (steps > 8) steps = 8;
    for (int k = 0; k < steps; k++) stepGrenade(g, dt / (float)steps);
    g.angle += g.spin * dt;
    g.spin *= 1.0f / (1.0f + 2.0f * dt);
    g.fuse -= dt;
    if (g.fuse <= 0.0f) explodeGrenade(g);
  }
}

void grenadesSubmit() {
  for (int i = 0; i < MAX_GRENADES; i++) {
    const Grenade& g = grenades[i];
    if (!g.used) continue;
    Mat4 spin = Mat4::identity();
    Vec3 a = g.axis;
    float c = m_cos(g.angle * 0.5f), s = m_sin(g.angle * 0.5f);
    spin = quatMatrix(a.x * s, a.y * s, a.z * s, c);
    if (models[MODEL_GRENADE].ready) {
      Vec3 lo, hi;
      modelBounds(MODEL_GRENADE, lo, hi);
      float size = maxf(hi.y - lo.y, 0.001f);
      float scale = 0.12f / size;
      drawModel(MODEL_GRENADE, translation(g.position) * spin * scaling(v3(scale, scale, scale)) * translation(-(lo + hi) * 0.5f), v4(0, 0, 0, 0), DF_SHADOW, nullptr, 0);
    } else {
      submit(grenadeFallbackMesh, M_GUNMETAL, translation(g.position) * spin, v4(0, 0, 0, 0), DF_SHADOW);
    }
    float blink = g.local ? (fractf(g.fuse * (g.fuse < 0.8f ? 6.0f : 2.0f)) < 0.5f ? 1.0f : 0.0f) : 0.0f;
    if (blink > 0.0f) addLight(g.position + v3(0, 0.1f, 0), 1.6f, v3(4.0f, 0.6f, 0.3f), 0.02f);
  }
}

void actorsUpdate(float dt, float) {
  raiderClock += dt;
  for (int i = 0; i < MAX_SOLDIERS; i++) {
    Soldier& s = soldiers[i];
    if (!s.used) continue;
    float moved = flatDistance(s.feet, s.previous);
    s.previous = s.feet;
    float speed = dt > 0.0f ? moved / dt : 0.0f;
    if (speed > 30.0f) speed = 0.0f;
    s.speed += (speed - s.speed) * minf(1.0f, dt * 8.0f);
    s.noisyFor = s.speed > 3.5f || s.action == 1 ? 0.6f : maxf(0.0f, s.noisyFor - dt);
    s.stride += s.speed * dt * 1.6f;
  }
  for (int i = 0; i < targetCount; i++) {
    Target& t = targets[i];
    if (t.state == TS_IDLE) continue;
    t.age += dt;
    if (t.state == TS_RISING) {
      if (t.age >= TARGET_RISE) t.state = TS_UP;
    } else if (t.state == TS_UP) {
      if (t.slide > 0.0f) {
        Vec3 right = {m_cos(t.yaw), 0.0f, -m_sin(t.yaw)};
        t.position = t.origin + right * (m_sin(t.age * 1.7f) * t.slide);
      }
      if (t.age >= t.life) {
        t.state = TS_FALLING;
        t.age = 0.0f;
        pushEvent(EV_TARGET_MISSED, i, 0, 0, nullptr, 0);
      }
    } else if (t.state == TS_FALLING) {
      if (t.age >= TARGET_RISE + 0.25f) t.state = TS_IDLE;
    }
  }
  if (raidersActive || raiderAliveCount > 0) {
    for (int i = 0; i < MAX_RAIDERS; i++) if (raiders[i].alive) steerRaider(raiders[i], dt);
    separateRaiders(dt);
    if (raiderPlayerAlive) pushPlayerOut();
  }
  for (int i = 0; i < MAX_MELTS; i++) {
    Melt& m = melts[i];
    if (!m.used) continue;
    m.age += dt;
    if (m.age >= PUDDLE_LIFE) m.used = false;
  }
  grenadesUpdate(dt);
}

void actorsSubmit(float) {
  for (int i = 0; i < MAX_SOLDIERS; i++) if (soldiers[i].used && soldiers[i].alive) drawSoldier(soldiers[i], i);
  for (int i = 0; i < targetCount; i++) {
    const Target& t = targets[i];
    if (t.state == TS_IDLE) continue;
    Mat4 base = translation(t.position) * rotationY(t.yaw);
    Mat4 hinge = targetHinge(t);
    submit(targetMeshes[0], M_TARGET_POST, base, v4(0, 0, 0, 0), DF_SHADOW);
    submit(targetMeshes[1], M_TARGET_POST, hinge, v4(0, 0, 0, 0), DF_SHADOW);
    submit(targetMeshes[2], M_TARGET_BODY, hinge, v4(0, 0, 0, 0), DF_SHADOW);
    submit(targetMeshes[3], M_TARGET_HEAD, hinge, v4(0, 0, 0, 0), DF_SHADOW);
  }
  NodePose poses[3];
  for (int i = 0; i < MAX_RAIDERS; i++) {
    const Raider& r = raiders[i];
    if (!r.alive) continue;
    Mat4 world = translation(r.feet) * rotationY(r.yaw);
    if (models[MODEL_RAIDER].ready) {
      int n = raiderPoses(poses, r.shoulder, r.wheelSpin);
      drawModel(MODEL_RAIDER, world, v4(0, 0, 0, 0), DF_SHADOW, poses, n);
    } else {
      submit(fallbackRaiderMesh, M_ARMOR_RED, world, v4(0, 0, 0, 0), DF_SHADOW);
    }
  }
  for (int i = 0; i < MAX_MELTS; i++) {
    const Melt& m = melts[i];
    if (!m.used) continue;
    float t = minf(1.0f, m.age / MELT_TIME);
    float ease = t * t * (3.0f - 2.0f * t);
    if (t < 1.0f && models[MODEL_RAIDER].ready) {
      Mat4 world = translation(m.at) * rotationY(m.yaw + m.spin * m.age) * scaling(v3(1.0f + ease * 0.7f, maxf(0.02f, 1.0f - ease * 0.98f), 1.0f + ease * 0.7f));
      int n = raiderPoses(poses, m.shoulder, 0.0f);
      drawModel(MODEL_RAIDER, world, v4(0.55f, 1.0f, 0, 0), DF_SHADOW, poses, n);
    }
    float grow = minf(1.0f, m.age / (MELT_TIME * 1.2f));
    float fade = m.age > PUDDLE_LIFE - 1.5f ? maxf(0.0f, (PUDDLE_LIFE - m.age) / 1.5f) : 1.0f;
    float radius = (0.15f + grow * 0.95f) * fade;
    if (radius > 0.01f) submit(puddleMesh, M_PUDDLE, translation(m.at + v3(0, 0.012f, 0)) * rotationY(m.puddleYaw) * scaling(v3(radius, 1.0f, radius * 0.85f)), v4(0, 0, 0, 0), DF_NO_PREPASS);
  }
  grenadesSubmit();
}

void actorsContacts() {
  int n = 0;
  auto add = [&](float x, float z, int team, bool noisy) {
    if (n >= MAX_CONTACTS) return;
    host.contacts[n * 4] = x;
    host.contacts[n * 4 + 1] = z;
    host.contacts[n * 4 + 2] = (float)team;
    host.contacts[n * 4 + 3] = noisy ? 1.0f : 0.0f;
    n++;
  };
  for (int i = 0; i < MAX_SOLDIERS; i++) if (soldiers[i].used && soldiers[i].alive) add(soldiers[i].feet.x, soldiers[i].feet.z, soldiers[i].team, soldiers[i].noisyFor > 0.0f);
  for (int i = 0; i < targetCount; i++) if (targetAlive(targets[i])) add(targets[i].position.x, targets[i].position.z, 1, true);
  for (int i = 0; i < MAX_RAIDERS; i++) if (raiders[i].alive) add(raiders[i].feet.x, raiders[i].feet.z, 1, true);
  host.contactCount = n;
}

