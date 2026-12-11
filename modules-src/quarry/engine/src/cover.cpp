#include "cover.h"
#include "terrain.h"
#include <algorithm>
#include <cmath>

namespace cover {
std::vector<float> roof;
Rect dirty;

void init() { roof.assign((size_t)N * N, kOpen); dirty = {0, 0, N, N}; }

void update(const Terrain& t, glm::vec3 lo, glm::vec3 hi) {
    if (roof.empty()) return;
    int x0 = std::max(0, (int)std::floor((lo.x - ORIGIN) / TEXEL) - 1), x1 = std::min(N - 1, (int)std::floor((hi.x - ORIGIN) / TEXEL) + 1);
    int z0 = std::max(0, (int)std::floor((lo.z - ORIGIN) / TEXEL) - 1), z1 = std::min(N - 1, (int)std::floor((hi.z - ORIGIN) / TEXEL) + 1);
    if (x0 > x1 || z0 > z1) return;
    for (int z = z0; z <= z1; ++z)
        for (int x = x0; x <= x1; ++x) roof[(size_t)z * N + x] = t.cavityRoof(ORIGIN + (x + 0.5f) * TEXEL, ORIGIN + (z + 0.5f) * TEXEL);
    dirty.x0 = std::min(dirty.x0, x0); dirty.y0 = std::min(dirty.y0, z0);
    dirty.x1 = std::max(dirty.x1, x1 + 1); dirty.y1 = std::max(dirty.y1, z1 + 1);
}

float roofAt(float x, float z) {
    int ix = (int)std::floor((x - ORIGIN) / TEXEL), iz = (int)std::floor((z - ORIGIN) / TEXEL);
    if (roof.empty() || ix < 0 || iz < 0 || ix >= N || iz >= N) return kOpen;
    return roof[(size_t)iz * N + ix];
}

float coverAt(glm::vec3 p) {
    if (roofAt(p.x, p.z) - p.y < 0.75f) return 0.f;
    float s = 0;
    for (int dz = -2; dz <= 2; ++dz)
        for (int dx = -2; dx <= 2; ++dx) s += roofAt(p.x + dx * TEXEL, p.z + dz * TEXEL) - p.y >= 0.75f ? 1.f : 0.f;
    return s / 25.f;
}
void consumeDirty() { dirty = Rect{}; }
}
