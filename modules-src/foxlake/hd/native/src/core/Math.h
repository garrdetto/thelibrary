#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace fp {

constexpr float kPi = 3.14159265358979f;

struct Vec2 {
  float x = 0, y = 0;
  constexpr Vec2() = default;
  constexpr Vec2(float x_, float y_) : x(x_), y(y_) {}
  constexpr Vec2 operator+(Vec2 o) const { return {x + o.x, y + o.y}; }
  constexpr Vec2 operator-(Vec2 o) const { return {x - o.x, y - o.y}; }
  constexpr Vec2 operator*(float s) const { return {x * s, y * s}; }
  constexpr Vec2 operator-() const { return {-x, -y}; }
  Vec2& operator+=(Vec2 o) { x += o.x; y += o.y; return *this; }
};

struct Vec3 {
  float x = 0, y = 0, z = 0;
  constexpr Vec3() = default;
  constexpr Vec3(float x_, float y_, float z_) : x(x_), y(y_), z(z_) {}
  constexpr Vec3 operator+(Vec3 o) const { return {x + o.x, y + o.y, z + o.z}; }
  constexpr Vec3 operator-(Vec3 o) const { return {x - o.x, y - o.y, z - o.z}; }
  constexpr Vec3 operator*(float s) const { return {x * s, y * s, z * s}; }
  constexpr Vec3 operator*(Vec3 o) const { return {x * o.x, y * o.y, z * o.z}; }
  constexpr Vec3 operator/(float s) const { return {x / s, y / s, z / s}; }
  constexpr Vec3 operator-() const { return {-x, -y, -z}; }
  Vec3& operator+=(Vec3 o) { x += o.x; y += o.y; z += o.z; return *this; }
  Vec3& operator-=(Vec3 o) { x -= o.x; y -= o.y; z -= o.z; return *this; }
  Vec3& operator*=(float s) { x *= s; y *= s; z *= s; return *this; }
  float operator[](int i) const { return i == 0 ? x : i == 1 ? y : z; }
};

struct Vec4 {
  float x = 0, y = 0, z = 0, w = 0;
  constexpr Vec4() = default;
  constexpr Vec4(float x_, float y_, float z_, float w_) : x(x_), y(y_), z(z_), w(w_) {}
  constexpr Vec4(Vec3 v, float w_) : x(v.x), y(v.y), z(v.z), w(w_) {}
  constexpr Vec3 xyz() const { return {x, y, z}; }
};

constexpr float dot(Vec2 a, Vec2 b) { return a.x * b.x + a.y * b.y; }
constexpr float dot(Vec3 a, Vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
constexpr float cross(Vec2 a, Vec2 b) { return a.x * b.y - a.y * b.x; }
constexpr Vec3 cross(Vec3 a, Vec3 b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline float length(Vec2 v) { return std::sqrt(dot(v, v)); }
inline float length(Vec3 v) { return std::sqrt(dot(v, v)); }
inline Vec2 normalize(Vec2 v) { const float l = length(v); return l > 1e-12f ? v * (1.0f / l) : Vec2{1, 0}; }
inline Vec3 normalize(Vec3 v) { const float l = length(v); return l > 1e-12f ? v * (1.0f / l) : Vec3{0, 1, 0}; }
constexpr Vec2 perpLeft(Vec2 v) { return {-v.y, v.x}; }
constexpr float lerp(float a, float b, float t) { return a + (b - a) * t; }
constexpr Vec2 lerp(Vec2 a, Vec2 b, float t) { return a + (b - a) * t; }
constexpr Vec3 lerp(Vec3 a, Vec3 b, float t) { return a + (b - a) * t; }
constexpr float clamp(float v, float lo, float hi) { return v < lo ? lo : v > hi ? hi : v; }
constexpr float saturate(float v) { return clamp(v, 0.0f, 1.0f); }
inline float smoothstep(float e0, float e1, float x) { const float t = saturate((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); }
inline Vec3 vmin(Vec3 a, Vec3 b) { return {std::min(a.x, b.x), std::min(a.y, b.y), std::min(a.z, b.z)}; }
inline Vec3 vmax(Vec3 a, Vec3 b) { return {std::max(a.x, b.x), std::max(a.y, b.y), std::max(a.z, b.z)}; }

struct Aabb {
  Vec3 min{1e30f, 1e30f, 1e30f};
  Vec3 max{-1e30f, -1e30f, -1e30f};
  void add(Vec3 p) { min = vmin(min, p); max = vmax(max, p); }
  void add(const Aabb& b) { if (b.valid()) { add(b.min); add(b.max); } }
  bool valid() const { return min.x <= max.x; }
  Vec3 center() const { return (min + max) * 0.5f; }
  Vec3 extent() const { return (max - min) * 0.5f; }
};

/** Column-major 4×4 matrix (m[column][row]), the layout WGSL's mat4x4f expects. */
struct Mat4 {
  float m[4][4] = {{1, 0, 0, 0}, {0, 1, 0, 0}, {0, 0, 1, 0}, {0, 0, 0, 1}};

  static Mat4 identity() { return {}; }

  Mat4 operator*(const Mat4& b) const {
    Mat4 r;
    for (int c = 0; c < 4; ++c)
      for (int row = 0; row < 4; ++row) {
        float s = 0;
        for (int k = 0; k < 4; ++k) s += m[k][row] * b.m[c][k];
        r.m[c][row] = s;
      }
    return r;
  }

  Vec4 operator*(Vec4 v) const {
    return {m[0][0] * v.x + m[1][0] * v.y + m[2][0] * v.z + m[3][0] * v.w,
            m[0][1] * v.x + m[1][1] * v.y + m[2][1] * v.z + m[3][1] * v.w,
            m[0][2] * v.x + m[1][2] * v.y + m[2][2] * v.z + m[3][2] * v.w,
            m[0][3] * v.x + m[1][3] * v.y + m[2][3] * v.z + m[3][3] * v.w};
  }

  Vec3 point(Vec3 p) const { const Vec4 r = *this * Vec4(p, 1); return r.xyz() / r.w; }
  Vec3 dir(Vec3 d) const { return (*this * Vec4(d, 0)).xyz(); }

  static Mat4 translation(Vec3 t) { Mat4 r; r.m[3][0] = t.x; r.m[3][1] = t.y; r.m[3][2] = t.z; return r; }
  static Mat4 scale(Vec3 s) { Mat4 r; r.m[0][0] = s.x; r.m[1][1] = s.y; r.m[2][2] = s.z; return r; }
  static Mat4 rotationY(float a) {
    Mat4 r;
    const float c = std::cos(a), s = std::sin(a);
    r.m[0][0] = c; r.m[0][2] = -s; r.m[2][0] = s; r.m[2][2] = c;
    return r;
  }

  static Mat4 lookAt(Vec3 eye, Vec3 target, Vec3 up) {
    const Vec3 f = normalize(target - eye);
    Vec3 s = cross(f, up);
    if (dot(s, s) < 1e-8f) s = cross(f, Vec3{1, 0, 0});
    s = normalize(s);
    const Vec3 u = cross(s, f);
    Mat4 r;
    r.m[0][0] = s.x; r.m[1][0] = s.y; r.m[2][0] = s.z;
    r.m[0][1] = u.x; r.m[1][1] = u.y; r.m[2][1] = u.z;
    r.m[0][2] = -f.x; r.m[1][2] = -f.y; r.m[2][2] = -f.z;
    r.m[3][0] = -dot(s, eye); r.m[3][1] = -dot(u, eye); r.m[3][2] = dot(f, eye);
    return r;
  }

  /** Reverse-Z perspective (near → depth 1, far → depth 0), right-handed view space. */
  static Mat4 perspectiveReverseZ(float fovY, float aspect, float zNear, float zFar) {
    const float f = 1.0f / std::tan(fovY * 0.5f);
    Mat4 r;
    r.m[0][0] = f / aspect;
    r.m[1][1] = f;
    r.m[2][2] = zNear / (zFar - zNear);
    r.m[2][3] = -1;
    r.m[3][2] = zFar * zNear / (zFar - zNear);
    r.m[3][3] = 0;
    return r;
  }

  /** Orthographic projection to depth 0..1 (near → 0). */
  static Mat4 ortho(float l, float r_, float b, float t, float n, float f) {
    Mat4 r;
    r.m[0][0] = 2 / (r_ - l);
    r.m[1][1] = 2 / (t - b);
    r.m[2][2] = -1 / (f - n);
    r.m[3][0] = -(r_ + l) / (r_ - l);
    r.m[3][1] = -(t + b) / (t - b);
    r.m[3][2] = -n / (f - n);
    return r;
  }

  Mat4 inverse() const;
};

/** Frustum planes (a, b, c, d) with normals pointing inside. */
struct Frustum {
  Vec4 planes[6];
  static Frustum fromViewProj(const Mat4& vp, bool reverseZ);
  bool intersects(const Aabb& box) const {
    const Vec3 c = box.center(), e = box.extent();
    for (const Vec4& p : planes) {
      const float r = e.x * std::fabs(p.x) + e.y * std::fabs(p.y) + e.z * std::fabs(p.z);
      if (p.x * c.x + p.y * c.y + p.z * c.z + p.w + r < 0) return false;
    }
    return true;
  }
};

inline uint32_t hash32(uint32_t x) {
  x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16;
  return x;
}
inline float hashFloat(uint32_t x) { return (hash32(x) & 0xffffff) / float(0x1000000); }

/** Small deterministic generator: the world must come out the same on every page. */
struct Rng {
  uint32_t state;
  explicit Rng(uint32_t seed) : state(hash32(seed ^ 0x9e3779b9U) | 1u) {}
  uint32_t next() { state ^= state << 13; state ^= state >> 17; state ^= state << 5; return state; }
  float uniform() { return (next() & 0xffffff) / float(0x1000000); }
  float range(float a, float b) { return a + (b - a) * uniform(); }
  int below(int n) { return int(next() % uint32_t(n)); }
};

uint32_t hashString(const char* s);

}
