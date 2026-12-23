#include "core/Noise.h"

namespace fp {

namespace {

Vec2 gradient(int ix, int iy, uint32_t seed) {
  const uint32_t h = hash32(uint32_t(ix) * 0x8da6b343U ^ uint32_t(iy) * 0xd8163841U ^ seed * 0xcb1ab31fU);
  const float a = (h & 0xffff) * (2.0f * kPi / 65536.0f);
  return {std::cos(a), std::sin(a)};
}

float fade(float t) { return t * t * t * (t * (t * 6 - 15) + 10); }

}

float gradientNoise(float x, float y, uint32_t seed) {
  const float fx = std::floor(x), fy = std::floor(y);
  const int ix = int(fx), iy = int(fy);
  const float tx = x - fx, ty = y - fy;
  const float n00 = dot(gradient(ix, iy, seed), Vec2{tx, ty});
  const float n10 = dot(gradient(ix + 1, iy, seed), Vec2{tx - 1, ty});
  const float n01 = dot(gradient(ix, iy + 1, seed), Vec2{tx, ty - 1});
  const float n11 = dot(gradient(ix + 1, iy + 1, seed), Vec2{tx - 1, ty - 1});
  const float u = fade(tx), v = fade(ty);
  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 1.41421356f;
}

float fbm(float x, float y, int octaves, uint32_t seed, float lacunarity, float gain) {
  float sum = 0, amp = 1, norm = 0;
  for (int i = 0; i < octaves; ++i) {
    sum += gradientNoise(x, y, seed + uint32_t(i) * 101u) * amp;
    norm += amp;
    amp *= gain;
    x *= lacunarity;
    y *= lacunarity;
  }
  return sum / norm;
}

float ridged(float x, float y, int octaves, uint32_t seed) {
  float sum = 0, amp = 0.5f, norm = 0;
  for (int i = 0; i < octaves; ++i) {
    const float n = 1.0f - std::fabs(gradientNoise(x, y, seed + uint32_t(i) * 131u));
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5f;
    x *= 2.0f;
    y *= 2.0f;
  }
  return sum / norm;
}

uint32_t hashString(const char* s) {
  uint32_t h = 2166136261u;
  for (; *s; ++s) h = (h ^ uint8_t(*s)) * 16777619u;
  return h;
}

Mat4 Mat4::inverse() const {
  const float* a = &m[0][0];
  float inv[16];
  inv[0] = a[5] * a[10] * a[15] - a[5] * a[11] * a[14] - a[9] * a[6] * a[15] + a[9] * a[7] * a[14] + a[13] * a[6] * a[11] - a[13] * a[7] * a[10];
  inv[4] = -a[4] * a[10] * a[15] + a[4] * a[11] * a[14] + a[8] * a[6] * a[15] - a[8] * a[7] * a[14] - a[12] * a[6] * a[11] + a[12] * a[7] * a[10];
  inv[8] = a[4] * a[9] * a[15] - a[4] * a[11] * a[13] - a[8] * a[5] * a[15] + a[8] * a[7] * a[13] + a[12] * a[5] * a[11] - a[12] * a[7] * a[9];
  inv[12] = -a[4] * a[9] * a[14] + a[4] * a[10] * a[13] + a[8] * a[5] * a[14] - a[8] * a[6] * a[13] - a[12] * a[5] * a[10] + a[12] * a[6] * a[9];
  inv[1] = -a[1] * a[10] * a[15] + a[1] * a[11] * a[14] + a[9] * a[2] * a[15] - a[9] * a[3] * a[14] - a[13] * a[2] * a[11] + a[13] * a[3] * a[10];
  inv[5] = a[0] * a[10] * a[15] - a[0] * a[11] * a[14] - a[8] * a[2] * a[15] + a[8] * a[3] * a[14] + a[12] * a[2] * a[11] - a[12] * a[3] * a[10];
  inv[9] = -a[0] * a[9] * a[15] + a[0] * a[11] * a[13] + a[8] * a[1] * a[15] - a[8] * a[3] * a[13] - a[12] * a[1] * a[11] + a[12] * a[3] * a[9];
  inv[13] = a[0] * a[9] * a[14] - a[0] * a[10] * a[13] - a[8] * a[1] * a[14] + a[8] * a[2] * a[13] + a[12] * a[1] * a[10] - a[12] * a[2] * a[9];
  inv[2] = a[1] * a[6] * a[15] - a[1] * a[7] * a[14] - a[5] * a[2] * a[15] + a[5] * a[3] * a[14] + a[13] * a[2] * a[7] - a[13] * a[3] * a[6];
  inv[6] = -a[0] * a[6] * a[15] + a[0] * a[7] * a[14] + a[4] * a[2] * a[15] - a[4] * a[3] * a[14] - a[12] * a[2] * a[7] + a[12] * a[3] * a[6];
  inv[10] = a[0] * a[5] * a[15] - a[0] * a[7] * a[13] - a[4] * a[1] * a[15] + a[4] * a[3] * a[13] + a[12] * a[1] * a[7] - a[12] * a[3] * a[5];
  inv[14] = -a[0] * a[5] * a[14] + a[0] * a[6] * a[13] + a[4] * a[1] * a[14] - a[4] * a[2] * a[13] - a[12] * a[1] * a[6] + a[12] * a[2] * a[5];
  inv[3] = -a[1] * a[6] * a[11] + a[1] * a[7] * a[10] + a[5] * a[2] * a[11] - a[5] * a[3] * a[10] - a[9] * a[2] * a[7] + a[9] * a[3] * a[6];
  inv[7] = a[0] * a[6] * a[11] - a[0] * a[7] * a[10] - a[4] * a[2] * a[11] + a[4] * a[3] * a[10] + a[8] * a[2] * a[7] - a[8] * a[3] * a[6];
  inv[11] = -a[0] * a[5] * a[11] + a[0] * a[7] * a[9] + a[4] * a[1] * a[11] - a[4] * a[3] * a[9] - a[8] * a[1] * a[7] + a[8] * a[3] * a[5];
  inv[15] = a[0] * a[5] * a[10] - a[0] * a[6] * a[9] - a[4] * a[1] * a[10] + a[4] * a[2] * a[9] + a[8] * a[1] * a[6] - a[8] * a[2] * a[5];
  float det = a[0] * inv[0] + a[1] * inv[4] + a[2] * inv[8] + a[3] * inv[12];
  Mat4 r;
  if (std::fabs(det) < 1e-30f) return r;
  det = 1.0f / det;
  float* o = &r.m[0][0];
  for (int i = 0; i < 16; ++i) o[i] = inv[i] * det;
  return r;
}

Frustum Frustum::fromViewProj(const Mat4& vp, bool reverseZ) {
  auto row = [&](int r) { return Vec4{vp.m[0][r], vp.m[1][r], vp.m[2][r], vp.m[3][r]}; };
  const Vec4 r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
  auto add = [](Vec4 a, Vec4 b) { return Vec4{a.x + b.x, a.y + b.y, a.z + b.z, a.w + b.w}; };
  auto sub = [](Vec4 a, Vec4 b) { return Vec4{a.x - b.x, a.y - b.y, a.z - b.z, a.w - b.w}; };
  Frustum f;
  f.planes[0] = add(r3, r0);
  f.planes[1] = sub(r3, r0);
  f.planes[2] = add(r3, r1);
  f.planes[3] = sub(r3, r1);
  // Depth range 0..1: near is z >= 0 (or z <= w with reverse Z), far is z <= w (or z >= 0).
  f.planes[4] = r2;
  f.planes[5] = sub(r3, r2);
  if (reverseZ) std::swap(f.planes[4], f.planes[5]);
  for (Vec4& p : f.planes) {
    const float l = std::sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
    p = {p.x / l, p.y / l, p.z / l, p.w / l};
  }
  return f;
}

}
