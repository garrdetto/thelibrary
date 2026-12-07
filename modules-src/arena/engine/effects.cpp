#include "engine.h"

Array<ParticleVertex> particleAdd, particleAlpha;
Array<RibbonVertex> ribbonVerts;
Array<MarkVertex> markVerts;
Array<PointLight> lights;
Array<Decal> decals;
ViewFlash viewFlash;

namespace {
enum ParticleKind { PK_GLOW = 0, PK_SMOKE = 1, PK_SPARK = 2, PK_FIRE = 3, PK_DEBRIS = 4, PK_RING = 5, PK_STAR = 6 };

struct Particle {
  Vec3 position, velocity;
  float size, grow;
  Vec3 color;
  float alpha;
  float life, maxLife;
  i32 kind;
  float rotation, spin;
  float drag, gravity;
  float seed;
  bool additive;
  bool bounce;
};

struct Tracer {
  Vec3 from, dir;
  float total, travelled, length, width;
  Vec3 color;
};

struct Mark {
  i32 actor;
  Vec3 offset, point;
  i32 kind;
  float age;
};

constexpr float TRACER_SPEED = 420.0f;
constexpr float TRACER_LENGTH = 5.5f;
constexpr int MAX_DECALS = 160;
constexpr int MAX_LIGHTS = 24;
constexpr float MARK_LIFE = 0.5f;

Array<Particle> particles;
Array<Tracer> tracers;
Array<Mark> marks;

Vec3 colorOf(u32 rgb) {
  float r = (float)((rgb >> 16) & 255) / 255.0f, g = (float)((rgb >> 8) & 255) / 255.0f, b = (float)(rgb & 255) / 255.0f;
  return {r * r, g * g, b * b};
}

Vec3 neon(u32 rgb) {
  Vec3 c = colorOf(rgb);
  float peak = maxf(c.x, maxf(c.y, c.z));
  if (peak < 1e-3f) return {1, 1, 1};
  return c * (1.0f / peak);
}

Particle& spawn(i32 kind, const Vec3& at, const Vec3& velocity, float size, float life, const Vec3& color, float alpha, bool additive) {
  int cap = quality.maxParticles > 0 ? quality.maxParticles : 1200;
  if (particles.count >= cap) particles.removeSwap((int)(rng.next() % (u32)particles.count));
  Particle& p = particles.pushZero();
  p.kind = kind;
  p.position = at;
  p.velocity = velocity;
  p.size = size;
  p.life = life;
  p.maxLife = life;
  p.color = color;
  p.alpha = alpha;
  p.additive = additive;
  p.rotation = rng.range(0.0f, TWO_PI);
  p.seed = rng.uniform();
  return p;
}

Vec3 randomCone(const Vec3& axis, float spread) {
  Vec3 r = rng.unitSphere();
  return normalize(axis + r * spread);
}

Vec3 anyPerp(const Vec3& n) {
  Vec3 t = absf(n.y) < 0.9f ? cross(n, v3(0, 1, 0)) : cross(n, v3(1, 0, 0));
  return normalize(t);
}

void addRibbon(const Vec3& a, const Vec3& b, float width, const Vec3& color, float alphaA, float alphaB) {
  Vec3 axis = b - a;
  Vec3 mid = (a + b) * 0.5f;
  Vec3 side = cross(axis, camera.eye - mid);
  float len = length(side);
  if (len < 1e-6f) return;
  side *= width / len;
  RibbonVertex v[4] = {
    {a.x - side.x, a.y - side.y, a.z - side.z, -1.0f, color.x, color.y, color.z, alphaA},
    {a.x + side.x, a.y + side.y, a.z + side.z, 1.0f, color.x, color.y, color.z, alphaA},
    {b.x + side.x, b.y + side.y, b.z + side.z, 1.0f, color.x, color.y, color.z, alphaB},
    {b.x - side.x, b.y - side.y, b.z - side.z, -1.0f, color.x, color.y, color.z, alphaB},
  };
  ribbonVerts.push(v[0]); ribbonVerts.push(v[1]); ribbonVerts.push(v[2]);
  ribbonVerts.push(v[0]); ribbonVerts.push(v[2]); ribbonVerts.push(v[3]);
}

void addMarkQuad(float cx, float cy, float sx, float sy, int kind, float alpha) {
  MarkVertex q[4] = {
    {cx - sx, cy - sy, -1, -1, (float)kind, alpha},
    {cx + sx, cy - sy, 1, -1, (float)kind, alpha},
    {cx + sx, cy + sy, 1, 1, (float)kind, alpha},
    {cx - sx, cy + sy, -1, 1, (float)kind, alpha},
  };
  markVerts.push(q[0]); markVerts.push(q[1]); markVerts.push(q[2]);
  markVerts.push(q[0]); markVerts.push(q[2]); markVerts.push(q[3]);
}
}

void addLight(const Vec3& position, float radius, const Vec3& color, float life) {
  if (lights.count >= MAX_LIGHTS) {
    int weakest = 0;
    for (int i = 1; i < lights.count; i++) if (lights[i].life < lights[weakest].life) weakest = i;
    lights.removeSwap(weakest);
  }
  lights.push({position, radius, color, life, life});
}

void effectsInit() {
  particles.reserve(512);
  tracers.reserve(64);
}

void effectsClear() {
  particles.clear();
  tracers.clear();
  decals.clear();
  marks.clear();
  lights.clear();
  viewFlash.life = 0.0f;
}

void effectsClearMarks() { marks.clear(); }

void effectsMuzzle(const Vec3& at, const Vec3& dir, int weapon, bool local) {
  float big = weapon == 3 ? 1.6f : (weapon == 2 ? 0.7f : 1.0f);
  addLight(at + dir * 0.3f, 7.0f * big, v3(9.0f, 5.6f, 2.2f) * big, 0.06f);
  if (!local) {
    Particle& star = spawn(PK_STAR, at, v3(0, 0, 0), 0.32f * big, 0.06f, v3(8.0f, 5.5f, 2.4f), 1.0f, true);
    star.rotation = rng.range(0.0f, TWO_PI);
  }
  int puffs = weapon == 3 ? 4 : 1;
  for (int i = 0; i < puffs; i++) {
    Particle& s = spawn(PK_SMOKE, at + dir * (0.15f + 0.1f * i), dir * rng.range(0.6f, 1.6f) + v3(0, 0.35f, 0), 0.08f * big, rng.range(0.45f, 0.8f), v3(0.75f, 0.74f, 0.72f), weapon == 3 ? 0.16f : 0.07f, false);
    s.grow = 0.3f * big;
    s.drag = 2.4f;
  }
}

void effectsSparks(const Vec3& at, const Vec3& normal, int count, u32 color) {
  Vec3 tint = color ? neon(color) * 0.6f + v3(1.0f, 0.75f, 0.4f) * 0.4f : v3(1.0f, 0.72f, 0.36f);
  for (int i = 0; i < count; i++) {
    Vec3 d = randomCone(normal, 0.85f);
    Particle& p = spawn(PK_SPARK, at, d * rng.range(4.0f, 11.0f), rng.range(0.03f, 0.06f), rng.range(0.15f, 0.4f), tint * 7.0f, 1.0f, true);
    p.gravity = -14.0f;
    p.drag = 1.5f;
    p.bounce = true;
  }
}

void effectsImpact(const Vec3& at, const Vec3& normal, bool flesh, u32 color) {
  Vec3 n = normalize(normal);
  if (flesh) {
    effectsSparks(at, n, 7, 0x9FD8FF);
    Particle& g = spawn(PK_GLOW, at + n * 0.05f, v3(0, 0, 0), 0.32f, 0.1f, v3(2.6f, 4.2f, 6.0f), 1.0f, true);
    (void)g;
    return;
  }
  effectsSparks(at, n, 5, color);
  Particle& g = spawn(PK_GLOW, at + n * 0.04f, v3(0, 0, 0), 0.18f, 0.08f, neon(color) * 4.0f, 1.0f, true);
  (void)g;
  for (int i = 0; i < 2; i++) {
    Particle& s = spawn(PK_SMOKE, at + n * 0.08f, randomCone(n, 0.6f) * rng.range(0.6f, 1.4f), 0.08f, rng.range(0.6f, 1.1f), v3(0.62f, 0.6f, 0.56f), 0.35f, false);
    s.grow = 0.55f;
    s.drag = 3.0f;
  }
  for (int i = 0; i < 3; i++) {
    Particle& d = spawn(PK_DEBRIS, at + n * 0.03f, randomCone(n, 0.9f) * rng.range(2.0f, 4.5f), rng.range(0.012f, 0.025f), rng.range(0.4f, 0.8f), v3(0.36f, 0.35f, 0.33f), 1.0f, false);
    d.gravity = -18.0f;
    d.spin = rng.range(-20.0f, 20.0f);
    d.bounce = true;
  }
}

void effectsTracer(const Vec3& from, const Vec3& to, u32 color, float width) {
  Vec3 d = to - from;
  float total = length(d);
  if (total < 0.3f) return;
  Tracer& t = tracers.pushZero();
  t.from = from;
  t.dir = d * (1.0f / total);
  t.total = total;
  t.travelled = 0.0f;
  t.length = TRACER_LENGTH;
  t.width = width;
  t.color = neon(color);
}

void effectsSmokePuff(const Vec3& at, const Vec3& velocity, float size, float life) {
  Particle& s = spawn(PK_SMOKE, at, velocity, size, life, v3(0.5f, 0.49f, 0.47f), 0.6f, false);
  s.grow = size * 1.4f;
  s.drag = 1.2f;
}

void effectsExplosion(const Vec3& at) {
  addLight(at + v3(0, 0.6f, 0), 20.0f, v3(60.0f, 34.0f, 12.0f), 0.45f);
  for (int i = 0; i < 16; i++) {
    Vec3 d = rng.unitSphere();
    if (d.y < -0.2f) d.y = -d.y * 0.4f;
    Particle& f = spawn(PK_FIRE, at + d * 0.3f, d * rng.range(3.0f, 8.0f) + v3(0, 1.5f, 0), rng.range(0.5f, 0.9f), rng.range(0.35f, 0.65f), v3(5.0f, 2.4f, 0.7f), 1.0f, true);
    f.grow = 2.2f;
    f.drag = 4.0f;
    f.gravity = 2.0f;
  }
  for (int i = 0; i < 18; i++) {
    Vec3 d = rng.unitSphere();
    if (d.y < 0.0f) d.y = -d.y * 0.3f;
    Particle& s = spawn(PK_SMOKE, at + d * 0.5f, d * rng.range(1.5f, 5.0f) + v3(0, 1.2f, 0), rng.range(0.7f, 1.2f), rng.range(2.4f, 4.2f), v3(0.24f, 0.23f, 0.22f), 0.75f, false);
    s.grow = 1.6f;
    s.drag = 1.8f;
    s.gravity = 0.6f;
  }
  for (int i = 0; i < 40; i++) {
    Vec3 d = rng.unitSphere();
    if (d.y < 0.0f) d.y = -d.y;
    Particle& p = spawn(PK_SPARK, at, d * rng.range(8.0f, 22.0f), rng.range(0.04f, 0.08f), rng.range(0.4f, 1.1f), v3(7.0f, 4.0f, 1.4f), 1.0f, true);
    p.gravity = -12.0f;
    p.drag = 0.9f;
    p.bounce = true;
  }
  for (int i = 0; i < 12; i++) {
    Vec3 d = rng.unitSphere();
    if (d.y < 0.0f) d.y = -d.y;
    Particle& p = spawn(PK_DEBRIS, at + v3(0, 0.2f, 0), d * rng.range(4.0f, 11.0f), rng.range(0.03f, 0.07f), rng.range(1.0f, 1.8f), v3(0.2f, 0.19f, 0.18f), 1.0f, false);
    p.gravity = -20.0f;
    p.spin = rng.range(-16.0f, 16.0f);
    p.bounce = true;
  }
  Particle& ring = spawn(PK_RING, at + v3(0, 0.3f, 0), v3(0, 0, 0), 0.5f, 0.35f, v3(3.0f, 2.6f, 2.2f), 0.6f, true);
  ring.grow = 26.0f;
  Particle& flash = spawn(PK_GLOW, at + v3(0, 0.5f, 0), v3(0, 0, 0), 3.2f, 0.16f, v3(16.0f, 9.0f, 3.5f), 1.0f, true);
  (void)flash;
  RayHit hit;
  if (raycastWorld(at + v3(0, 0.4f, 0), v3(0, -1, 0), 2.5f, COL_SHOT, hit)) effectsDecal(hit.point, hit.normal, 2.2f, 1);
  float distance = length(camera.eye - at);
  player.shake = maxf(player.shake, saturate(1.2f - distance / 22.0f));
  playSound(SND_EXPLOSION, 0, at, 1.0f);
}

void effectsDecal(const Vec3& at, const Vec3& normal, float size, int kind) {
  if (decals.count >= MAX_DECALS) {
    int oldest = 0;
    for (int i = 1; i < decals.count; i++) if (decals[i].age > decals[oldest].age) oldest = i;
    decals.removeSwap(oldest);
  }
  Decal d;
  d.normal = normalize(normal);
  Vec3 t = anyPerp(d.normal);
  float a = rng.range(0.0f, TWO_PI);
  Vec3 b = cross(d.normal, t);
  d.tangent = t * m_cos(a) + b * m_sin(a);
  d.position = at;
  d.size = size;
  d.age = 0.0f;
  d.kind = kind;
  decals.push(d);
}

void effectsHitMark(int actor, const Vec3& point, int kind) {
  bool exists = false;
  Vec3 base = actorPosition(actor, &exists);
  Mark m;
  m.actor = exists ? actor : -1;
  m.offset = exists ? point - base : v3(0, 0, 0);
  m.point = point;
  m.kind = kind;
  m.age = 0.0f;
  if (marks.count > 24) marks.removeSwap(0);
  marks.push(m);
}

void effectsUpgradeMark(bool kill, bool headshot) {
  if (!marks.count) return;
  Mark& m = marks.last();
  if (kill) m.kind = 2;
  else if (headshot && m.kind < 1) m.kind = 1;
  m.age = 0.0f;
}

void effectsUpdate(float dt) {
  for (int i = particles.count - 1; i >= 0; i--) {
    Particle& p = particles[i];
    p.life -= dt;
    if (p.life <= 0.0f) { particles.removeSwap(i); continue; }
    p.velocity.y += p.gravity * dt;
    if (p.drag > 0.0f) p.velocity *= 1.0f / (1.0f + p.drag * dt);
    Vec3 next = p.position + p.velocity * dt;
    if (p.bounce) {
      Vec3 step = next - p.position;
      float len = length(step);
      RayHit hit;
      if (len > 1e-5f && raycastWorld(p.position, step * (1.0f / len), len, COL_SHOT, hit)) {
        Vec3 v = p.velocity;
        float into = dot(v, hit.normal);
        p.velocity = (v - hit.normal * (2.0f * into)) * 0.35f;
        next = hit.point + hit.normal * 0.01f;
      }
    }
    p.position = next;
    p.size += p.grow * dt;
    p.rotation += p.spin * dt;
  }
  for (int i = tracers.count - 1; i >= 0; i--) {
    Tracer& t = tracers[i];
    t.travelled += TRACER_SPEED * dt;
    if (t.travelled - t.length >= t.total) tracers.removeSwap(i);
  }
  for (int i = decals.count - 1; i >= 0; i--) {
    decals[i].age += dt;
    if (decals[i].age > (decals[i].kind == 0 ? 40.0f : 30.0f)) decals.removeSwap(i);
  }
  for (int i = marks.count - 1; i >= 0; i--) {
    marks[i].age += dt;
    if (marks[i].age > MARK_LIFE) marks.removeSwap(i);
  }
  for (int i = lights.count - 1; i >= 0; i--) {
    lights[i].life -= dt;
    if (lights[i].life <= 0.0f) lights.removeSwap(i);
  }
  if (viewFlash.life > 0.0f) viewFlash.life -= dt;
}

void effectsBuildDraw() {
  particleAdd.clear();
  particleAlpha.clear();
  ribbonVerts.clear();
  markVerts.clear();
  for (int i = 0; i < particles.count; i++) {
    const Particle& p = particles[i];
    float t = 1.0f - p.life / p.maxLife;
    float fade;
    switch (p.kind) {
      case PK_SMOKE: fade = smoothstepf(0.0f, 0.12f, t) * (1.0f - smoothstepf(0.45f, 1.0f, t)); break;
      case PK_FIRE: fade = 1.0f - smoothstepf(0.3f, 1.0f, t); break;
      case PK_DEBRIS: fade = 1.0f - smoothstepf(0.8f, 1.0f, t); break;
      default: fade = 1.0f - t;
    }
    ParticleVertex v;
    v.x = p.position.x; v.y = p.position.y; v.z = p.position.z; v.size = p.size;
    float a = p.alpha * fade;
    if (p.additive) { v.r = p.color.x * fade; v.g = p.color.y * fade; v.b = p.color.z * fade; v.a = 1.0f; }
    else { v.r = p.color.x; v.g = p.color.y; v.b = p.color.z; v.a = a; }
    if (p.kind == PK_FIRE) {
      float cool = smoothstepf(0.2f, 0.8f, t);
      v.r *= lerpf(1.0f, 0.5f, cool); v.g *= lerpf(1.0f, 0.3f, cool); v.b *= lerpf(1.0f, 0.2f, cool);
    }
    v.vx = p.velocity.x; v.vy = p.velocity.y; v.vz = p.velocity.z; v.rotation = p.rotation;
    v.kind = (float)p.kind; v.age = p.maxLife - p.life; v.seed = p.seed; v.pad = 0.0f;
    if (p.additive) particleAdd.push(v);
    else particleAlpha.push(v);
  }
  for (int i = 1; i < particleAlpha.count; i++) {
    ParticleVertex key = particleAlpha[i];
    float dk = lengthSq(v3(key.x, key.y, key.z) - camera.eye);
    int j = i - 1;
    while (j >= 0 && lengthSq(v3(particleAlpha[j].x, particleAlpha[j].y, particleAlpha[j].z) - camera.eye) < dk) {
      particleAlpha[j + 1] = particleAlpha[j];
      j--;
    }
    particleAlpha[j + 1] = key;
  }
  for (int i = 0; i < tracers.count; i++) {
    const Tracer& t = tracers[i];
    float head = minf(t.travelled, t.total);
    float tail = maxf(0.0f, t.travelled - t.length);
    if (head - tail < 0.05f) continue;
    Vec3 a = t.from + t.dir * tail;
    Vec3 b = t.from + t.dir * head;
    float near = length(a - camera.eye);
    float far = length(b - camera.eye);
    float width = maxf(0.024f * t.width, near * 0.0036f * t.width);
    addRibbon(a, b, width, t.color * 7.0f, 0.1f, 1.0f);
    ParticleVertex g = {};
    g.x = b.x; g.y = b.y; g.z = b.z; g.size = maxf(0.09f * t.width, far * 0.011f * t.width);
    g.r = t.color.x * 3.0f; g.g = t.color.y * 3.0f; g.b = t.color.z * 3.0f; g.a = 1.0f;
    particleAdd.push(g);
  }
  float aspect = camera.aspect;
  float size = 0.034f;
  for (int i = 0; i < marks.count; i++) {
    const Mark& m = marks[i];
    Vec3 at = m.point;
    if (m.actor >= 0) {
      bool exists = false;
      Vec3 base = actorPosition(m.actor, &exists);
      if (exists) at = base + m.offset;
    }
    Vec4 clip = camera.viewProj.apply(v4(at.x, at.y, at.z, 1.0f));
    if (clip.w <= 0.05f) continue;
    float x = clip.x / clip.w, y = clip.y / clip.w;
    float t = m.age / MARK_LIFE;
    float alpha = 1.0f - smoothstepf(0.55f, 1.0f, t);
    float s = size * (m.kind == 2 ? 1.35f : 1.0f) * (1.0f + (1.0f - smoothstepf(0.0f, 0.15f, t)) * 0.4f);
    addMarkQuad(x, y, s / aspect, s, m.kind, alpha);
  }
}
