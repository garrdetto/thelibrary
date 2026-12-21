#include "imprint.h"
#include "imprint_stamps.inc"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace imprint {
std::vector<uint8_t> texels;
Rect dirty;

namespace {
static_assert(sizeof(stamps::kTables) / sizeof(stamps::kTables[0]) == PATTERN_N, "imprint_stamps.inc must hold one table per Pattern");

std::vector<uint8_t> ownTiles;   // 1 = changed here, not yet sent
int tileCursor = 0;
std::vector<float> profiles[PATTERN_N][3];   // each table averaged along travel: the smeared rut a scrubbing tyre leaves

inline float smooth(float a, float b, float x) { float t = std::clamp((x - a) / (b - a), 0.f, 1.f); return t * t * (3 - 2 * t); }
inline float decode(uint8_t q) { return ((float)q - 128.f) / 127.f * RANGE; }

// cheap smooth value noise for soil firmness (0..1), ~0.8 m features
inline float hash2(int x, int y) { uint32_t h = (uint32_t)x * 374761393u + (uint32_t)y * 668265263u; h = (h ^ (h >> 13)) * 1274126177u; return (float)(h & 0xffff) / 65535.f; }
float firmNoise(glm::vec2 p) {
    p *= 1.25f;
    glm::vec2 i = glm::floor(p), f = p - i;
    f = f * f * (3.f - 2.f * f);
    float a = hash2((int)i.x, (int)i.y), b = hash2((int)i.x + 1, (int)i.y), c = hash2((int)i.x, (int)i.y + 1), d = hash2((int)i.x + 1, (int)i.y + 1);
    return glm::mix(glm::mix(a, b, f.x), glm::mix(c, d, f.x), f.y);
}

// u across the table (0..1, flat beyond), v along travel in table lengths (wraps)
float sampleTable(const stamps::Table& t, int state, float u, float v) {
    float x = u * t.w - 0.5f, y = v * t.h - 0.5f;
    if (x <= -0.5f || x >= t.w - 0.5f) return 0.f;
    int x0 = std::clamp((int)std::floor(x), 0, t.w - 2);
    float fx = std::clamp(x - x0, 0.f, 1.f);
    int y0 = (int)std::floor(y);
    float fy = y - y0;
    y0 %= t.h; if (y0 < 0) y0 += t.h;
    int y1 = (y0 + 1) % t.h;
    const uint8_t* d = t.state[state];
    float a = glm::mix(decode(d[y0 * t.w + x0]), decode(d[y0 * t.w + x0 + 1]), fx);
    float b = glm::mix(decode(d[y1 * t.w + x0]), decode(d[y1 * t.w + x0 + 1]), fx);
    return glm::mix(a, b, fy);
}

float sampleProfile(int pat, int state, float u) {
    const auto& pr = profiles[pat][state];
    float x = u * pr.size() - 0.5f;
    if (x <= -0.5f || x >= pr.size() - 0.5f) return 0.f;
    int x0 = std::clamp((int)std::floor(x), 0, (int)pr.size() - 2);
    return glm::mix(pr[x0], pr[x0 + 1], std::clamp(x - x0, 0.f, 1.f));
}

// compaction (0..1) to table state 0..2: one pass reaches light, three medium, eight heavy
float stateOf(float c) {
    if (c < 0.46f) return std::clamp((c - 0.18f) / 0.28f, 0.f, 1.f);
    return 1.f + std::clamp((c - 0.46f) / 0.33f, 0.f, 1.f);
}

float shapeAt(int pat, float st, float u, float v, float smear) {
    int s0 = std::min((int)st, 1);
    float f = st - s0;
    const auto& t = stamps::kTables[pat];
    float a = glm::mix(sampleTable(t, s0, u, v), sampleProfile(pat, s0, u), smear);
    float b = glm::mix(sampleTable(t, s0 + 1, u, v), sampleProfile(pat, s0 + 1, u), smear);
    return glm::mix(a, b, f);
}

void markRect(int x0, int y0, int x1, int y1, bool own) {
    dirty.x0 = std::min(dirty.x0, x0); dirty.y0 = std::min(dirty.y0, y0);
    dirty.x1 = std::max(dirty.x1, x1 + 1); dirty.y1 = std::max(dirty.y1, y1 + 1);
    if (!own) return;
    for (int ty = y0 / TILE; ty <= y1 / TILE; ++ty)
        for (int tx = x0 / TILE; tx <= x1 / TILE; ++tx) ownTiles[(size_t)ty * TILES + tx] = 1;
}
}

float maxDepth() { return stamps::kMaxDepth; }

void init() {
    texels.assign((size_t)N * N * 2, 0);
    for (size_t i = 0; i < texels.size(); i += 2) texels[i] = 128;
    ownTiles.assign((size_t)TILES * TILES, 0);
    dirty = {0, 0, N, N};
    for (int p = 0; p < PATTERN_N; ++p) {
        const auto& t = stamps::kTables[p];
        for (int s = 0; s < 3; ++s) {
            auto& pr = profiles[p][s];
            pr.assign(t.w, 0.f);
            for (int y = 0; y < t.h; ++y)
                for (int x = 0; x < t.w; ++x) pr[x] += decode(t.state[s][y * t.w + x]) / t.h;
        }
    }
}

void stamp(glm::vec3 a, glm::vec3 b, float width, float depth, Pattern pat, float travel, glm::vec2 heading, float pass, bool own) {
    if (texels.empty() || pat < 0 || pat >= PATTERN_N) return;
    glm::vec2 A(a.x, a.z), B(b.x, b.z);
    glm::vec2 d = B - A;
    float len = glm::length(d);
    if (len > 12.f || len <= 1e-4f) return;        // teleport / reset, don't smear
    glm::vec2 f = d / len;                          // direction the patch actually moved
    glm::vec2 h = glm::length(heading) > 0.1f ? glm::normalize(heading) : f;
    if (glm::dot(h, f) < 0) h = -h;                 // reversing: same tread, other way
    glm::vec2 r(-f.y, f.x), hr(-h.y, h.x);
    // scrub: the tyre moving sideways to where it points (tight turns, skid steering) smears the tread and churns the soil
    float scrub = std::fabs(f.x * h.y - f.y * h.x);
    float smear = smooth(0.08f, 0.3f, scrub);
    const auto& T = stamps::kTables[pat];
    float k = T.tread / std::max(width, 0.1f);      // table metres per ground metre: the tread scales to the real tyre
    float reach = 0.5f * T.width / k + scrub * 0.25f;
    float load = std::clamp(depth / 0.08f, 0.45f, 1.15f);   // the tables are baked for a laden machine
    pass = std::clamp(pass, 0.f, 1.f);
    const float maxD = stamps::kMaxDepth;
    glm::vec2 lo = glm::min(A, B) - reach, hi = glm::max(A, B) + reach;
    int x0 = std::max(0, (int)((lo.x - ORIGIN) / TEXEL)), x1 = std::min(N - 1, (int)((hi.x - ORIGIN) / TEXEL) + 1);
    int y0 = std::max(0, (int)((lo.y - ORIGIN) / TEXEL)), y1 = std::min(N - 1, (int)((hi.y - ORIGIN) / TEXEL) + 1);
    if (x0 >= x1 || y0 >= y1) return;
    bool changed = false;
    int cx0 = N, cy0 = N, cx1 = -1, cy1 = -1;
    for (int y = y0; y <= y1; ++y)
        for (int x = x0; x <= x1; ++x) {
            glm::vec2 p(ORIGIN + (x + 0.5f) * TEXEL, ORIGIN + (y + 0.5f) * TEXEL);
            glm::vec2 q = p - A;
            float along = glm::dot(q, f), across = glm::dot(q, r);
            if (along < -0.04f || along > len + 0.04f || std::fabs(across) > reach) continue;   // square ends, overlapping the next stroke a little
            uint8_t* px = &texels[((size_t)y * N + x) * 2];
            float c = px[1] / 255.f;
            float cNew = std::clamp(c + (1.f - c) * 0.18f * pass * load - smear * 0.25f * pass, 0.f, 1.f);
            float st = stateOf(cNew);
            // 2 x 2 samples inside the texel: lugs finer than a texel average out instead of aliasing
            float v = 0.f;
            for (int sy = 0; sy < 2; ++sy)
                for (int sx = 0; sx < 2; ++sx) {
                    glm::vec2 wp = q + glm::vec2((sx - 0.5f) * 0.5f, (sy - 0.5f) * 0.5f) * TEXEL;
                    float s = travel + glm::dot(wp, h), ac = glm::dot(wp, hr);
                    v += 0.25f * shapeAt(pat, st, 0.5f + ac * k / T.width, s * k / T.length, smear);
                }
            float old = decode(px[0]);
            float nv;
            if (v < -0.001f) {
                v *= load * (0.85f + 0.3f * firmNoise(p));                // soft and hard spots in the fill
                v = std::max(v, -maxD);
                // a deeper old groove is filled in part by the soil this pass squeezes about; the floor only goes down
                nv = old > v ? v : old + (v - old) * std::min(1.f, 0.35f * pass);
                nv = std::max(nv, -maxD);
            } else if (v > 0.0005f) {
                v *= load * (0.6f + 0.8f * firmNoise(p * 3.1f));
                if (old < -0.0015f || v <= old) continue;                 // berms only on undisturbed ground
                nv = std::min(v, RANGE * 0.98f);
                cNew = c * 0.5f;                                          // squeezed-out soil is loose
            } else continue;
            uint8_t qh = (uint8_t)std::clamp((int)std::lround(128.f + nv / RANGE * 127.f), 0, 255);
            uint8_t qc = (uint8_t)std::clamp((int)std::lround(cNew * 255.f), 0, 255);
            if (qh == px[0] && qc == px[1]) continue;
            px[0] = qh; px[1] = qc;
            changed = true;
            cx0 = std::min(cx0, x); cy0 = std::min(cy0, y); cx1 = std::max(cx1, x); cy1 = std::max(cy1, y);
        }
    if (changed) markRect(cx0, cy0, cx1, cy1, own);
}

void clear(glm::vec2 lo, glm::vec2 hi, bool own) {
    if (texels.empty()) return;
    int x0 = std::max(0, (int)((lo.x - ORIGIN) / TEXEL)), x1 = std::min(N - 1, (int)((hi.x - ORIGIN) / TEXEL) + 1);
    int y0 = std::max(0, (int)((lo.y - ORIGIN) / TEXEL)), y1 = std::min(N - 1, (int)((hi.y - ORIGIN) / TEXEL) + 1);
    if (x0 >= x1 || y0 >= y1) return;
    for (int y = y0; y <= y1; ++y)
        for (int x = x0; x <= x1; ++x) { uint8_t* px = &texels[((size_t)y * N + x) * 2]; px[0] = 128; px[1] = 0; }
    markRect(x0, y0, x1, y1, own);
}

void consumeDirty() { dirty = Rect{}; }

int pendingTiles() { return (int)std::count(ownTiles.begin(), ownTiles.end(), (uint8_t)1); }

int takeTiles(uint8_t* out, int maxTiles) {
    int n = 0;
    const int total = TILES * TILES, start = tileCursor;
    for (int scanned = 0; scanned < total && n < maxTiles; ++scanned) {
        int idx = (start + scanned) % total;
        if (!ownTiles[idx]) continue;
        ownTiles[idx] = 0;
        uint8_t* rec = out + (size_t)n * TILE_RECORD;
        int32_t id = idx;
        std::memcpy(rec, &id, 4);
        int tx = idx % TILES, ty = idx / TILES;
        for (int row = 0; row < TILE; ++row)
            std::memcpy(rec + 4 + (size_t)row * TILE * 2, &texels[(((size_t)ty * TILE + row) * N + (size_t)tx * TILE) * 2], TILE * 2);
        ++n;
        tileCursor = (idx + 1) % total;
    }
    return n;
}

void putTile(int idx, const uint8_t* data) {
    if (texels.empty() || idx < 0 || idx >= TILES * TILES) return;
    int tx = idx % TILES, ty = idx / TILES;
    bool merge = ownTiles[idx] != 0;
    for (int row = 0; row < TILE; ++row) {
        uint8_t* dst = &texels[(((size_t)ty * TILE + row) * N + (size_t)tx * TILE) * 2];
        const uint8_t* src = data + (size_t)row * TILE * 2;
        if (!merge) { std::memcpy(dst, src, TILE * 2); continue; }
        for (int i = 0; i < TILE; ++i) {
            uint8_t a = dst[i * 2], b = src[i * 2];
            dst[i * 2] = (a < 128 || b < 128) ? std::min(a, b) : std::max(a, b);
            dst[i * 2 + 1] = std::max(dst[i * 2 + 1], src[i * 2 + 1]);
        }
    }
    markRect(tx * TILE, ty * TILE, tx * TILE + TILE - 1, ty * TILE + TILE - 1, false);
}
}
