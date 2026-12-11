#include "imprint.h"
#include <algorithm>
#include <cmath>

namespace imprint {
std::vector<uint8_t> height;
Rect dirty;

void init() { height.assign((size_t)N * N, 128); dirty = {0, 0, N, N}; }

static inline float smooth(float a, float b, float x) { float t = std::clamp((x - a) / (b - a), 0.f, 1.f); return t * t * (3 - 2 * t); }

// cheap smooth value noise for soil firmness (0..1), ~0.8 m features
static inline float hash2(int x, int y) { uint32_t h = (uint32_t)x * 374761393u + (uint32_t)y * 668265263u; h = (h ^ (h >> 13)) * 1274126177u; return (float)(h & 0xffff) / 65535.f; }
static float firmNoise(glm::vec2 p) {
    p *= 1.25f;
    glm::vec2 i = glm::floor(p), f = p - i;
    f = f * f * (3.f - 2.f * f);
    float a = hash2((int)i.x, (int)i.y), b = hash2((int)i.x + 1, (int)i.y), c = hash2((int)i.x, (int)i.y + 1), d = hash2((int)i.x + 1, (int)i.y + 1);
    return glm::mix(glm::mix(a, b, f.x), glm::mix(c, d, f.x), f.y);
}

void stamp(glm::vec3 a, glm::vec3 b, float width, float depth, Pattern pat, float travel, glm::vec2 heading) {
    glm::vec2 A(a.x, a.z), B(b.x, b.z);
    glm::vec2 d = B - A;
    float len = glm::length(d);
    if (len > 3.f || len <= 1e-4f) return;        // teleport / reset, don't smear
    glm::vec2 f = d / len;                          // direction the patch actually moved
    glm::vec2 h = glm::length(heading) > 0.1f ? glm::normalize(heading) : f;
    if (glm::dot(h, f) < 0) h = -h;                 // reversing: same tread, other way
    glm::vec2 r(-f.y, f.x);
    // scrub: the tyre moving sideways to where it points (tight turns, skidding) smears the tread
    float scrub = std::fabs(f.x * h.y - f.y * h.x);                 // sin of the slip angle
    float smear = smooth(0.08f, 0.3f, scrub);
    float hw = width * 0.5f + scrub * 0.25f, berm = std::min(0.16f, width * 0.2f) * (1.f + smear);
    float reach = hw + berm + 0.1f;
    glm::vec2 lo = glm::min(A, B) - reach, hi = glm::max(A, B) + reach;
    int x0 = std::max(0, (int)((lo.x - ORIGIN) / TEXEL)), x1 = std::min(N - 1, (int)((hi.x - ORIGIN) / TEXEL) + 1);
    int y0 = std::max(0, (int)((lo.y - ORIGIN) / TEXEL)), y1 = std::min(N - 1, (int)((hi.y - ORIGIN) / TEXEL) + 1);
    if (x0 >= x1 || y0 >= y1) return;
    glm::vec2 hr(-h.y, h.x);
    for (int y = y0; y <= y1; ++y)
        for (int x = x0; x <= x1; ++x) {
            glm::vec2 p(ORIGIN + (x + 0.5f) * TEXEL, ORIGIN + (y + 0.5f) * TEXEL);
            glm::vec2 q = p - A;
            float along = glm::dot(q, f), across = glm::dot(q, r);
            if (along < -0.04f || along > len + 0.04f) continue;   // square ends, overlapping the next stroke a little
            float aa = std::fabs(across);
            if (aa > hw + berm) continue;
            float firm = firmNoise(p);                                   // soft and hard spots in the fill
            float dep = depth * (0.7f + 0.6f * firm);
            // tread coordinates in the tyre's own frame, so lugs keep their angle to the tyre through a turn
            glm::vec2 wp = p - A;
            float s = travel + glm::dot(wp, h);
            float ac = glm::dot(wp, hr);
            float v;   // signed metres
            if (aa <= hw) {
                float edge = 1.f - smooth(hw - 0.05f, hw, aa);
                edge *= 0.85f + 0.15f * smooth(0.f, hw * 0.5f, hw - aa);   // slightly deeper at the shoulders
                float lug = 0.f;
                if (pat == TYRE_CHEVRON) {
                    float ph = s / 0.36f + std::fabs(ac) * 1.6f; ph -= std::floor(ph);
                    lug = smooth(0.06f, 0.14f, ph) * (1.f - smooth(0.42f, 0.5f, ph));
                    lug *= std::fabs(ac) > hw * 0.12f ? 1.f : 0.3f;   // centre rib
                } else if (pat == TRACK_GROUSER) {
                    float ph = s / 0.215f; ph -= std::floor(ph);
                    lug = smooth(0.02f, 0.06f, ph) * (1.f - smooth(0.24f, 0.3f, ph));
                }
                lug *= 1.f - smear;
                v = -dep * (0.7f + 0.3f * lug - 0.1f * smear) * edge;
            } else {
                // displaced soil squeezed up along the rut edges; more of it where the tyre scrubbed sideways
                float t = (aa - hw) / berm;
                v = dep * (0.3f + 0.25f * smear) * std::sin(t * 3.14159f) * (0.6f + 0.8f * firmNoise(p * 3.1f));
            }
            int q8 = (int)std::lround(128.f + v / RANGE * 127.f);
            q8 = std::clamp(q8, 0, 255);
            uint8_t& hh = height[(size_t)y * N + x];
            if (v < 0) {
                if (q8 < hh) hh = (uint8_t)q8;
            }
            else if (hh >= 126 && q8 > hh) hh = (uint8_t)q8;              // berms only on undisturbed ground
        }
    dirty.x0 = std::min(dirty.x0, x0); dirty.y0 = std::min(dirty.y0, y0);
    dirty.x1 = std::max(dirty.x1, x1 + 1); dirty.y1 = std::max(dirty.y1, y1 + 1);
}

void clear(glm::vec2 lo, glm::vec2 hi) {
    if (height.empty()) return;
    int x0 = std::max(0, (int)((lo.x - ORIGIN) / TEXEL)), x1 = std::min(N - 1, (int)((hi.x - ORIGIN) / TEXEL) + 1);
    int y0 = std::max(0, (int)((lo.y - ORIGIN) / TEXEL)), y1 = std::min(N - 1, (int)((hi.y - ORIGIN) / TEXEL) + 1);
    if (x0 >= x1 || y0 >= y1) return;
    for (int y = y0; y <= y1; ++y) std::fill(height.begin() + (size_t)y * N + x0, height.begin() + (size_t)y * N + x1 + 1, 128);
    dirty.x0 = std::min(dirty.x0, x0); dirty.y0 = std::min(dirty.y0, y0);
    dirty.x1 = std::max(dirty.x1, x1 + 1); dirty.y1 = std::max(dirty.y1, y1 + 1);
}
void consumeDirty() { dirty = Rect{}; }
}
