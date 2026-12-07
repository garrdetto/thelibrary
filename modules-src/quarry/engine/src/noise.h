// Deterministic gradient noise + fBm (identical results on client and server).
#pragma once
#include <glm/glm.hpp>
#include <cmath>
#include <cstdint>

namespace noise {

inline uint32_t hash(uint32_t x) {
    x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x;
}
inline uint32_t hash3(int x, int y, int z, uint32_t seed) {
    return hash((uint32_t)x * 0x8da6b343U ^ (uint32_t)y * 0xd8163841U ^ (uint32_t)z * 0xcb1ab31fU ^ seed * 0x9e3779b9U);
}
inline float rand01(uint32_t h) { return (h & 0xffffff) / 16777216.f; }

inline float grad2(uint32_t h, float x, float y) {
    float a = rand01(h) * 6.2831853f;
    return std::cos(a) * x + std::sin(a) * y;
}
inline float fade(float t) { return t * t * t * (t * (t * 6 - 15) + 10); }

// 2D Perlin noise in [-~0.7, ~0.7]
inline float perlin(float x, float y, uint32_t seed) {
    int xi = (int)std::floor(x), yi = (int)std::floor(y);
    float xf = x - xi, yf = y - yi;
    float n00 = grad2(hash3(xi, yi, 0, seed), xf, yf);
    float n10 = grad2(hash3(xi + 1, yi, 0, seed), xf - 1, yf);
    float n01 = grad2(hash3(xi, yi + 1, 0, seed), xf, yf - 1);
    float n11 = grad2(hash3(xi + 1, yi + 1, 0, seed), xf - 1, yf - 1);
    float u = fade(xf), v = fade(yf);
    return glm::mix(glm::mix(n00, n10, u), glm::mix(n01, n11, u), v);
}

inline float fbm(float x, float y, uint32_t seed, int oct = 5, float lac = 2.03f, float gain = 0.5f) {
    float s = 0, a = 1, n = 0;
    for (int i = 0; i < oct; ++i) { s += a * perlin(x, y, seed + i * 101); n += a; x *= lac; y *= lac; a *= gain; }
    return s / n;
}

// Ridged noise for rocky outcrops
inline float ridged(float x, float y, uint32_t seed, int oct = 4) {
    float s = 0, a = 0.5f;
    for (int i = 0; i < oct; ++i) { float n = 1 - std::fabs(perlin(x, y, seed + i * 37) * 1.4f); s += a * n * n; x *= 2.1f; y *= 2.1f; a *= 0.5f; }
    return s;
}

}  // namespace noise
