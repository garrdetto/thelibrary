#pragma once
#include <stdint.h>
#include <stddef.h>

typedef uint8_t u8;
typedef uint16_t u16;
typedef uint32_t u32;
typedef int32_t i32;
typedef uint64_t u64;

#define EXPORT(name) extern "C" __attribute__((export_name(#name)))
#define IMPORT(name) extern "C" __attribute__((import_module("env"), import_name(#name)))

extern "C" void* memcpy(void* dst, const void* src, size_t n);
extern "C" void* memmove(void* dst, const void* src, size_t n);
extern "C" void* memset(void* dst, int value, size_t n);
extern "C" void* malloc(size_t n);
extern "C" void free(void* p);
void* zalloc(size_t n);

inline void* operator new(size_t, void* where) noexcept { return where; }

template <typename T> T* make() { return new (zalloc(sizeof(T))) T(); }
template <typename T> T* makeArray(size_t count) { return (T*)zalloc(sizeof(T) * (count ? count : 1)); }

constexpr float PI = 3.14159265358979f;
constexpr float TWO_PI = 6.28318530717959f;
constexpr float HALF_PI = 1.57079632679490f;

inline float sqrtf_(float v) { return __builtin_sqrtf(v); }
inline float absf(float v) { return __builtin_fabsf(v); }
inline float floorf_(float v) { return __builtin_floorf(v); }
inline float ceilf_(float v) { return __builtin_ceilf(v); }
inline float minf(float a, float b) { return a < b ? a : b; }
inline float maxf(float a, float b) { return a > b ? a : b; }
inline int mini(int a, int b) { return a < b ? a : b; }
inline int maxi(int a, int b) { return a > b ? a : b; }
inline float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }
inline float saturate(float v) { return clampf(v, 0.0f, 1.0f); }
inline float lerpf(float a, float b, float t) { return a + (b - a) * t; }
inline float fractf(float v) { return v - floorf_(v); }
inline float smoothstepf(float e0, float e1, float v) {
  float t = saturate((v - e0) / (e1 - e0));
  return t * t * (3.0f - 2.0f * t);
}

inline float m_sin(float x) {
  float k = floorf_(x * (1.0f / TWO_PI) + 0.5f);
  x -= k * TWO_PI;
  if (x > HALF_PI) x = PI - x;
  else if (x < -HALF_PI) x = -PI - x;
  float x2 = x * x;
  return x * (1.0f + x2 * (-1.6666667e-1f + x2 * (8.3333310e-3f + x2 * (-1.9840874e-4f + x2 * (2.7525562e-6f - x2 * 2.3889859e-8f)))));
}
inline float m_cos(float x) { return m_sin(x + HALF_PI); }
inline float m_tan(float x) { return m_sin(x) / m_cos(x); }

inline float m_atanUnit(float z) {
  float z2 = z * z;
  return z * (0.99997726f + z2 * (-0.33262347f + z2 * (0.19354346f + z2 * (-0.11643287f + z2 * (0.05265332f + z2 * (-0.01172120f))))));
}
inline float m_atan2(float y, float x) {
  float ax = absf(x), ay = absf(y);
  if (ax == 0.0f && ay == 0.0f) return 0.0f;
  float a = ax >= ay ? m_atanUnit(ay / ax) : HALF_PI - m_atanUnit(ax / ay);
  if (x < 0.0f) a = PI - a;
  return y < 0.0f ? -a : a;
}
inline float m_asin(float x) { x = clampf(x, -1.0f, 1.0f); return m_atan2(x, sqrtf_(maxf(0.0f, 1.0f - x * x))); }
inline float m_acos(float x) { x = clampf(x, -1.0f, 1.0f); return m_atan2(sqrtf_(maxf(0.0f, 1.0f - x * x)), x); }

inline float bitsToFloat(u32 bits) { float f; __builtin_memcpy(&f, &bits, 4); return f; }
inline u32 floatToBits(float f) { u32 b; __builtin_memcpy(&b, &f, 4); return b; }

inline float m_exp2(float t) {
  if (t < -126.0f) return 0.0f;
  if (t > 127.0f) t = 127.0f;
  float n = floorf_(t);
  float f = t - n;
  float p = 1.0f + f * (0.69314718f + f * (0.24022651f + f * (0.05550411f + f * (0.00961813f + f * 0.00133336f))));
  return p * bitsToFloat((u32)((int)n + 127) << 23);
}
inline float m_log2(float x) {
  if (x <= 0.0f) return -126.0f;
  u32 bits = floatToBits(x);
  int e = (int)((bits >> 23) & 255) - 127;
  float m = bitsToFloat((bits & 0x007FFFFFu) | 0x3F800000u);
  float t = (m - 1.0f) / (m + 1.0f);
  float t2 = t * t;
  float ln = 2.0f * t * (1.0f + t2 * (1.0f / 3.0f + t2 * (1.0f / 5.0f + t2 * (1.0f / 7.0f + t2 * (1.0f / 9.0f)))));
  return (float)e + ln * 1.44269504f;
}
inline float m_exp(float x) { return m_exp2(x * 1.44269504f); }
inline float m_log(float x) { return m_log2(x) * 0.69314718f; }
inline float m_pow(float x, float y) { return x <= 0.0f ? 0.0f : m_exp2(y * m_log2(x)); }
inline float wrapAngle(float a) { return m_atan2(m_sin(a), m_cos(a)); }

struct Vec2 { float x, y; };

struct Vec3 {
  float x, y, z;
  Vec3 operator+(const Vec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
  Vec3 operator-(const Vec3& o) const { return {x - o.x, y - o.y, z - o.z}; }
  Vec3 operator*(float s) const { return {x * s, y * s, z * s}; }
  Vec3 operator*(const Vec3& o) const { return {x * o.x, y * o.y, z * o.z}; }
  Vec3 operator-() const { return {-x, -y, -z}; }
  Vec3& operator+=(const Vec3& o) { x += o.x; y += o.y; z += o.z; return *this; }
  Vec3& operator-=(const Vec3& o) { x -= o.x; y -= o.y; z -= o.z; return *this; }
  Vec3& operator*=(float s) { x *= s; y *= s; z *= s; return *this; }
};
inline Vec3 v3(float x, float y, float z) { return {x, y, z}; }
inline float dot(const Vec3& a, const Vec3& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
inline Vec3 cross(const Vec3& a, const Vec3& b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
inline float length(const Vec3& v) { return sqrtf_(dot(v, v)); }
inline float lengthSq(const Vec3& v) { return dot(v, v); }
inline Vec3 normalize(const Vec3& v) { float l = length(v); return l > 1e-8f ? v * (1.0f / l) : v3(0, 1, 0); }
inline Vec3 lerp3(const Vec3& a, const Vec3& b, float t) { return a + (b - a) * t; }
inline Vec3 min3(const Vec3& a, const Vec3& b) { return {minf(a.x, b.x), minf(a.y, b.y), minf(a.z, b.z)}; }
inline Vec3 max3(const Vec3& a, const Vec3& b) { return {maxf(a.x, b.x), maxf(a.y, b.y), maxf(a.z, b.z)}; }
inline float flatDistance(const Vec3& a, const Vec3& b) { float dx = a.x - b.x, dz = a.z - b.z; return sqrtf_(dx * dx + dz * dz); }

struct Vec4 { float x, y, z, w; };
inline Vec4 v4(float x, float y, float z, float w) { return {x, y, z, w}; }

struct Mat4 {
  float m[16];
  static Mat4 identity() { Mat4 r = {}; r.m[0] = r.m[5] = r.m[10] = r.m[15] = 1.0f; return r; }
  Vec3 point(const Vec3& p) const { return {m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12], m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13], m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14]}; }
  Vec3 dir(const Vec3& p) const { return {m[0] * p.x + m[4] * p.y + m[8] * p.z, m[1] * p.x + m[5] * p.y + m[9] * p.z, m[2] * p.x + m[6] * p.y + m[10] * p.z}; }
  Vec4 apply(const Vec4& p) const {
    return {m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12] * p.w, m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13] * p.w,
            m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14] * p.w, m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15] * p.w};
  }
  Vec3 translation() const { return {m[12], m[13], m[14]}; }
};

inline Mat4 operator*(const Mat4& a, const Mat4& b) {
  Mat4 r;
  for (int c = 0; c < 4; c++)
    for (int row = 0; row < 4; row++)
      r.m[c * 4 + row] = a.m[row] * b.m[c * 4] + a.m[4 + row] * b.m[c * 4 + 1] + a.m[8 + row] * b.m[c * 4 + 2] + a.m[12 + row] * b.m[c * 4 + 3];
  return r;
}
inline Mat4 translation(const Vec3& t) { Mat4 r = Mat4::identity(); r.m[12] = t.x; r.m[13] = t.y; r.m[14] = t.z; return r; }
inline Mat4 scaling(const Vec3& s) { Mat4 r = Mat4::identity(); r.m[0] = s.x; r.m[5] = s.y; r.m[10] = s.z; return r; }
inline Mat4 rotationX(float a) { Mat4 r = Mat4::identity(); float c = m_cos(a), s = m_sin(a); r.m[5] = c; r.m[6] = s; r.m[9] = -s; r.m[10] = c; return r; }
inline Mat4 rotationY(float a) { Mat4 r = Mat4::identity(); float c = m_cos(a), s = m_sin(a); r.m[0] = c; r.m[2] = -s; r.m[8] = s; r.m[10] = c; return r; }
inline Mat4 rotationZ(float a) { Mat4 r = Mat4::identity(); float c = m_cos(a), s = m_sin(a); r.m[0] = c; r.m[1] = s; r.m[4] = -s; r.m[5] = c; return r; }
inline Mat4 eulerYXZ(float x, float y, float z) { return rotationY(y) * rotationX(x) * rotationZ(z); }
inline Mat4 quatMatrix(float x, float y, float z, float w) {
  Mat4 r = Mat4::identity();
  r.m[0] = 1 - 2 * (y * y + z * z); r.m[1] = 2 * (x * y + z * w); r.m[2] = 2 * (x * z - y * w);
  r.m[4] = 2 * (x * y - z * w); r.m[5] = 1 - 2 * (x * x + z * z); r.m[6] = 2 * (y * z + x * w);
  r.m[8] = 2 * (x * z + y * w); r.m[9] = 2 * (y * z - x * w); r.m[10] = 1 - 2 * (x * x + y * y);
  return r;
}
inline Mat4 perspective(float fovY, float aspect, float zNear, float zFar) {
  Mat4 r = {};
  float f = 1.0f / m_tan(fovY * 0.5f);
  r.m[0] = f / aspect; r.m[5] = f;
  r.m[10] = (zFar + zNear) / (zNear - zFar); r.m[11] = -1.0f;
  r.m[14] = 2.0f * zFar * zNear / (zNear - zFar);
  return r;
}
inline Mat4 orthographic(float l, float r_, float b, float t, float n, float f) {
  Mat4 r = Mat4::identity();
  r.m[0] = 2.0f / (r_ - l); r.m[5] = 2.0f / (t - b); r.m[10] = -2.0f / (f - n);
  r.m[12] = -(r_ + l) / (r_ - l); r.m[13] = -(t + b) / (t - b); r.m[14] = -(f + n) / (f - n);
  return r;
}
inline Mat4 lookAt(const Vec3& eye, const Vec3& target, const Vec3& up) {
  Vec3 f = normalize(target - eye);
  Vec3 s = normalize(cross(f, up));
  Vec3 u = cross(s, f);
  Mat4 r = Mat4::identity();
  r.m[0] = s.x; r.m[4] = s.y; r.m[8] = s.z;
  r.m[1] = u.x; r.m[5] = u.y; r.m[9] = u.z;
  r.m[2] = -f.x; r.m[6] = -f.y; r.m[10] = -f.z;
  r.m[12] = -dot(s, eye); r.m[13] = -dot(u, eye); r.m[14] = dot(f, eye);
  return r;
}
Mat4 inverse(const Mat4& a);
inline Mat4 basis(const Vec3& right, const Vec3& up, const Vec3& back, const Vec3& origin) {
  Mat4 r = Mat4::identity();
  r.m[0] = right.x; r.m[1] = right.y; r.m[2] = right.z;
  r.m[4] = up.x; r.m[5] = up.y; r.m[6] = up.z;
  r.m[8] = back.x; r.m[9] = back.y; r.m[10] = back.z;
  r.m[12] = origin.x; r.m[13] = origin.y; r.m[14] = origin.z;
  return r;
}

struct Rng {
  u32 state;
  u32 next() { u32 x = state; x ^= x << 13; x ^= x >> 17; x ^= x << 5; state = x ? x : 0x9E3779B9u; return state; }
  float uniform() { return (float)(next() >> 8) * (1.0f / 16777216.0f); }
  float range(float a, float b) { return a + (b - a) * uniform(); }
  Vec3 unitSphere() {
    float z = range(-1.0f, 1.0f), a = range(0.0f, TWO_PI), r = sqrtf_(maxf(0.0f, 1.0f - z * z));
    return {r * m_cos(a), z, r * m_sin(a)};
  }
};
extern Rng rng;

template <typename T>
struct Array {
  T* data = nullptr;
  int count = 0;
  int capacity = 0;
  void reserve(int n) {
    if (n <= capacity) return;
    int next = capacity ? capacity * 2 : 16;
    while (next < n) next *= 2;
    T* fresh = (T*)malloc(sizeof(T) * (size_t)next);
    if (data) { memcpy(fresh, data, sizeof(T) * (size_t)count); free(data); }
    data = fresh;
    capacity = next;
  }
  T& push(const T& v) { reserve(count + 1); data[count] = v; return data[count++]; }
  T& pushZero() { reserve(count + 1); memset(&data[count], 0, sizeof(T)); return data[count++]; }
  void resize(int n) { reserve(n); if (n > count) memset(data + count, 0, sizeof(T) * (size_t)(n - count)); count = n; }
  void clear() { count = 0; }
  void removeSwap(int i) { data[i] = data[count - 1]; count--; }
  void release() { if (data) free(data); data = nullptr; count = capacity = 0; }
  T& operator[](int i) { return data[i]; }
  const T& operator[](int i) const { return data[i]; }
  T& last() { return data[count - 1]; }
};

u32 hashString(const char* s, int len);
int textLength(const char* s);
