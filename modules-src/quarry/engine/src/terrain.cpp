#include "terrain.h"
#include "gpu.h"
#include "noise.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace {
constexpr float kPI = 3.14159265f;
// ---- pit design parameters (an existing benched quarry the players expand) ----
constexpr float kPitX = 12.f, kPitZ = -8.f;
constexpr float kFloorY = -14.f, kRFloor = 30.f, kBenchH = 6.f, kFaceRun = 2.2f, kBenchW = 6.5f;
constexpr float kRampHalfW = 7.f, kRampGrade = 0.10f;
constexpr int kRampSteps = 2048;
float g_rampH[kRampSteps], g_rampR[kRampSteps];
bool g_rampValid[kRampSteps];
constexpr float kRampTheta0 = 2.4f;
Terrain::Site g_site;
// distance (m, 0 inside) from the rim platform: yard disc + entry road + equipment lot (+ a free apron beside the road)
float siteDist(float x, float z, bool* inYard = nullptr) {
    const auto& S = g_site;
    glm::vec2 q(x - S.top.x, z - S.top.z);
    float u = q.x * S.side.x + q.y * S.side.z, v = q.x * S.dir.x + q.y * S.dir.z;
    auto rect = [&](float u0, float u1, float v0, float v1) {
        float du = std::max({u0 - u, u - u1, 0.f}), dv = std::max({v0 - v, v - v1, 0.f});
        return std::sqrt(du * du + dv * dv);
    };
    float dYard = std::max(0.f, glm::length(glm::vec2(u, v - 38.f)) - Terrain::kYardR);
    if (inYard) *inYard = dYard <= 0.f;
    float d = dYard;
    d = std::min(d, rect(-4.f, 62.f, -4.f, 14.f));                                                    // entry road + wash bay + lot frontage
    d = std::min(d, rect(Terrain::kLotU0, Terrain::kLotU1, Terrain::kLotV0, Terrain::kLotV1));        // equipment lot
    d = std::min(d, rect(8.f, 22.f, -48.f, -4.f));                                                    // grading apron
    return d;
}

inline float solidFrac(int8_t q) {  // approximate fraction of the voxel that is solid
    float dm = q / Terrain::kScale;     // in voxels
    return std::clamp(0.5f - dm, 0.f, 1.f);
}
inline int8_t quant(float metres) {
    float v = metres / Terrain::kVoxel * Terrain::kScale;
    return (int8_t)std::clamp((int)std::lround(v), -127, 127);
}
}  // namespace

struct Outcrop { float x, z, r, h; uint8_t mat; };
std::vector<Outcrop> g_outcrops;

float Terrain::naturalHeight(float x, float z) const {
    if (kOpenLand) return 5.f + 3.5f * noise::fbm(x / 170.f, z / 170.f, seed_, 4) + 0.35f * noise::fbm(x / 11.f, z / 11.f, seed_ + 3, 3);
    float h = 7.f + 9.f * noise::fbm(x / 150.f, z / 150.f, seed_, 5) + 0.05f * z;
    h += 4.f * (noise::ridged(x / 70.f, z / 70.f, seed_ + 7) - 0.35f);
    h += 0.6f * noise::fbm(x / 9.f, z / 9.f, seed_ + 3, 3);
    return h;
}

static float pitWallRadius(float h) { return kRFloor + (h - kFloorY) / kBenchH * (kFaceRun + kBenchW); }

float Terrain::designHeight(float x, float z, uint8_t* surfaceMat) const {
    float nat = naturalHeight(x, z);
    if (kOpenLand) {
        float s = nat;
        uint8_t mat = 255;
        // rocks barely breaking the surface: low domes of limestone or granite
        for (const auto& o : g_outcrops) {
            float dx = x - o.x, dz = z - o.z, d2 = dx * dx + dz * dz;
            if (d2 >= o.r * o.r) continue;
            float k = 1.f - d2 / (o.r * o.r);
            float bump = o.h * k * (0.8f + 0.2f * noise::fbm(x * 1.3f, z * 1.3f, seed_ + 51, 2));
            if (nat + bump > s) { s = nat + bump; mat = o.mat; }
        }
        if (g_site.valid) {
            bool inYard = false;
            float d = siteDist(x, z, &inYard);
            if (d < 30.f) {
                float lo = g_site.padY - d * 0.5f, hi = g_site.padY + d * 0.7f;
                s = std::clamp(s, lo, hi);
                if (d <= 0.f) {
                    s = g_site.padY + 0.04f * noise::fbm(x * 0.3f, z * 0.3f, seed_ + 41, 2);
                    mat = inYard ? M_DIRT : M_GRAVEL;
                }
                if (d < 6.f && mat != M_DIRT && mat != M_GRAVEL) mat = 255;
            }
        }
        if (surfaceMat) *surfaceMat = mat;
        return s;
    }
    float dx = x - kPitX, dz = z - kPitZ;
    float ang = std::atan2(dz, dx);
    float r = std::sqrt(dx * dx + dz * dz) + 3.5f * noise::fbm(std::cos(ang) * 2 + 9, std::sin(ang) * 2 + 9, seed_ + 11, 3);
    // benched pit surface
    float pit;
    float t = r - kRFloor;
    if (t < 0) pit = kFloorY;
    else {
        float run = kFaceRun + kBenchW;
        float k = std::floor(t / run), within = t - k * run;
        pit = kFloorY + k * kBenchH + std::min(within / kFaceRun, 1.f) * kBenchH;
    }
    float s = std::min(nat, pit);
    uint8_t mat = 255;
    bool onRamp = false;
    // spiral haul ramp cut into the pit wall
    float th = ang - kRampTheta0;
    while (th < 0) th += 2 * kPI;
    int i = std::min((int)(th / (2 * kPI) * kRampSteps), kRampSteps - 1);
    if (g_rampValid[i]) {
        float rr = g_rampR[i], rh = g_rampH[i];
        float d = std::fabs(r - rr) - kRampHalfW;
        if (d <= 0) { s = rh; mat = M_GRAVEL; }
        else if (s > rh) s = std::min(s, rh + std::max(0.f, d - 1.5f) * 1.4f);   // 1.5 m flat shoulder, then the cut wall
        else s = std::max(s, rh - d * 0.7f);                  // fill embankment
        if (d <= 0.6f) mat = M_GRAVEL;
        onRamp = d <= 2.f;
    }
    // blasted muck piles at bench toes waiting to be loaded
    const glm::vec3 piles[] = {{kPitX - 19.1f, 3.2f, kPitZ - 19.1f}, {kPitX + 25.4f, 2.8f, kPitZ + 9.2f}};   // 225 deg / 20 deg, r 27 (clear of the ramp)
    for (auto p : piles) {
        float pd = glm::length(glm::vec2(x - p.x, z - p.z));
        float ph = kFloorY + p.y * std::max(0.f, 1.f - pd * pd / 80.f) + 0.4f * noise::fbm(x * 0.6f, z * 0.6f, seed_ + 5, 2);
        if (ph > s + 0.05f && pd < 9.f && !onRamp) { s = ph; mat = M_RUBBLE; }   // muck piles never bury the haul road
    }
    // rim platform: cut / fill to one level with 1:1.4 cut batters and 1:2 fill slopes, never into the pit itself
    if (g_site.valid && !onRamp) {
        bool inYard = false;
        float d = siteDist(x, z, &inYard);
        if (d < 30.f && pit >= nat - 0.05f) {
            float lo = g_site.padY - d * 0.5f, hi = g_site.padY + d * 0.7f;
            s = std::clamp(s, lo, hi);
            if (d <= 0.f) {
                s = g_site.padY + 0.04f * noise::fbm(x * 0.3f, z * 0.3f, seed_ + 41, 2);   // compacted, near-flat
                mat = inYard ? M_DIRT : M_GRAVEL;
            }
        }
    }
    if (surfaceMat) *surfaceMat = mat;
    return s;
}

glm::vec3 Terrain::depositCentre() { return g_site.yardC; }

// Deep geology. Below the dirt the ground is limestone with granite bands and granite at depth (generate); inside that,
// lenses of white marble sit in the limestone from about 9 to 30 m down, and thin dipping copper veins cut the rock
// below 14 m, richest where they cross granite. Both come from 3D noise stored on a 2 m grid so start-up stays fast.
void Terrain::buildGeology() {
    marbleF_.assign((size_t)GX * GY * GZ, 0);
    oreF_.assign((size_t)GX * GY * GZ, 0);
    for (int y = 0; y < GY; ++y)
        for (int z = 0; z < GZ; ++z)
            for (int x = 0; x < GX; ++x) {
                glm::vec3 p = origin + glm::vec3(x, y, z) * (4.f * kVoxel);
                size_t i = ((size_t)y * GZ + z) * GX + x;
                float mb = noise::perlin3(p.x / 38.f, p.y / 8.f, p.z / 38.f, seed_ + 61) + 0.35f * noise::perlin3(p.x / 13.f, p.y / 4.f, p.z / 13.f, seed_ + 62);
                marbleF_[i] = (int8_t)std::clamp(mb * 100.f, -127.f, 127.f);
                // a vein is the thin sheet where a dipping field crosses zero, inside regions where the ore body is
                glm::vec3 q(p.x + 0.6f * p.y, p.y, p.z - 0.35f * p.y);
                float sheet = std::fabs(noise::perlin3(q.x / 26.f, q.y / 30.f, q.z / 26.f, seed_ + 71));
                float region = noise::perlin3(p.x / 70.f, p.y / 40.f, p.z / 70.f, seed_ + 72);
                float o = region > 0.05f ? (0.06f - sheet) * 10.f * std::min(1.f, (region - 0.05f) * 6.f) : -1.f;
                oreF_[i] = (int8_t)std::clamp(o * 100.f, -127.f, 127.f);
            }
}
float Terrain::geoField(const std::vector<int8_t>& f, glm::vec3 p) const {
    if (f.empty()) return -1.f;
    glm::vec3 g = (p - origin) / (4.f * kVoxel);
    g = glm::clamp(g, glm::vec3(0), glm::vec3(GX - 1.001f, GY - 1.001f, GZ - 1.001f));
    int x = (int)g.x, y = (int)g.y, z = (int)g.z;
    float fx = g.x - x, fy = g.y - y, fz = g.z - z;
    auto L = [&](int a, int b, int c) { return (float)f[((size_t)(y + b) * GZ + z + c) * GX + x + a]; };
    float c00 = glm::mix(L(0, 0, 0), L(1, 0, 0), fx), c10 = glm::mix(L(0, 1, 0), L(1, 1, 0), fx);
    float c01 = glm::mix(L(0, 0, 1), L(1, 0, 1), fx), c11 = glm::mix(L(0, 1, 1), L(1, 1, 1), fx);
    return glm::mix(glm::mix(c00, c10, fy), glm::mix(c01, c11, fy), fz) / 100.f;
}
uint8_t Terrain::deepRock(uint8_t host, glm::vec3 p, float below) const {
    if (below > 14.f && geoField(oreF_, p) > (host == M_GRANITE ? 0.12f : 0.3f)) return M_ORE;
    if (host == M_LIMESTONE && below > 9.f && below < 30.f && geoField(marbleF_, p) > 0.34f) return M_MARBLE;
    return host;
}
uint8_t Terrain::geology(glm::vec3 p) const {
    float nat = naturalHeight(p.x, p.z), below = nat - p.y;
    if (below < 0) return 255;
    float soil = 0.7f + 0.3f * noise::fbm(p.x / 20, p.z / 20, seed_ + 21, 2);
    float dirt = 3.5f + 1.8f * noise::fbm(p.x / 35, p.z / 35, seed_ + 23, 3);
    if (below < soil) return M_TOPSOIL;
    if (below < dirt) return M_DIRT;
    float graniteTop = -32.f + 6.f * noise::fbm(p.x / 60, p.z / 60, seed_ + 29, 3);
    float L = p.y + 0.11f * p.x - 0.05f * p.z + 1.6f * noise::fbm(p.x / 25, p.z / 25, seed_ + 31, 2);
    int band = (int)std::floor(L / 4.5f);
    uint8_t mm = (p.y < graniteTop || ((band % 4) + 4) % 4 == 3) ? M_GRANITE : M_LIMESTONE;
    return below > 8.f ? deepRock(mm, p, below) : mm;
}

void Terrain::generate(uint32_t seed) {
    seed_ = seed;
    sdf_.assign((size_t)NX * NY * NZ, 127);
    mat_.assign((size_t)NX * NY * NZ, M_DIRT);
    // ramp centre line: climbs at kRampGrade from the floor following the wall radius
    {
        float h = kFloorY, th = 0;
        for (int i = 0; i < kRampSteps; ++i) {
            float target = (float)i / kRampSteps * 2 * kPI;
            while (th < target) {
                float rr = pitWallRadius(h) + 5.f;
                float ds = 0.25f;
                th += ds / rr;
                // a flat 14 m run-in at floor level cuts a clean mouth through the toe of the wall before the climb
                if (th * rr > 14.f) h += ds * kRampGrade;
            }
            float rr = pitWallRadius(h) + 5.f;
            float wx = kPitX + std::cos(th + kRampTheta0) * rr, wz = kPitZ + std::sin(th + kRampTheta0) * rr;
            g_rampR[i] = rr; g_rampH[i] = h;
            g_rampValid[i] = h < naturalHeight(wx, wz) + 1.0f && i > 1;
        }
        // once the ramp tops out, stay invalid (no second revolution)
        bool ended = false;
        for (int i = 2; i < kRampSteps; ++i) { if (!g_rampValid[i]) ended = true; if (ended) g_rampValid[i] = false; }
    }
    if (kOpenLand) {
        // site compound on open ground: lot, dispatch, office and the deposit yard, laid out along +x / +z
        g_site.top = glm::vec3(-40.f, 0.f, -30.f);
        g_site.dir = glm::vec3(0, 0, 1); g_site.side = glm::vec3(1, 0, 0);
        float sum = 0; int n = 0;
        for (float u = -4.f; u <= 62.f; u += 6.f)
            for (float v = -48.f; v <= 68.f; v += 6.f) { glm::vec3 q = g_site.at(u, v); sum += naturalHeight(q.x, q.z); ++n; }
        g_site.padY = sum / n;
        g_site.top.y = g_site.padY;
        g_site.yardC = g_site.top + g_site.dir * 38.f;
        g_site.valid = true;
        // a few dozen rocks scattered over the open land, clear of the compound
        g_outcrops.clear();
        uint32_t h = seed * 2654435761u + 977u;
        auto rnd = [&]() { h ^= h << 13; h ^= h >> 17; h ^= h << 5; return (h & 0xffffff) / float(0x1000000); };
        while (g_outcrops.size() < 180) {
            float x = origin.x + 14.f + rnd() * (NX * kVoxel - 28.f), z = origin.z + 14.f + rnd() * (NZ * kVoxel - 28.f);
            if (siteDist(x, z) < 10.f) continue;
            g_outcrops.push_back({x, z, 0.7f + rnd() * 1.6f, 0.12f + rnd() * 0.33f, rnd() < 0.7f ? (uint8_t)M_LIMESTONE : (uint8_t)M_GRANITE});
        }
    } else
    // rim site frame from the top of the ramp (same construction the haul loop uses)
    {
        g_site.valid = false;
        std::vector<glm::vec3> route, out;
        haulRoute(route, out);
        if (route.size() > 4) {
            glm::vec3 top = route.back(), d = top - route[route.size() - 3];
            d.y = 0;
            g_site.top = top; g_site.dir = glm::normalize(d);
            glm::vec3 sd = out.back() - g_site.dir * glm::dot(out.back(), g_site.dir);   // square the frame to the road
            g_site.side = glm::normalize(sd);
            g_site.yardC = top + g_site.dir * 38.f;
            g_site.padY = top.y;
            g_site.valid = true;
        }
    }
    buildGeology();
    std::vector<float> H((size_t)NX * NZ), NAT((size_t)NX * NZ);
    std::vector<uint8_t> SM((size_t)NX * NZ);
    for (int z = 0; z < NZ; ++z)
        for (int x = 0; x < NX; ++x) {
            float wx = origin.x + x * kVoxel, wz = origin.z + z * kVoxel;
            H[z * NX + x] = designHeight(wx, wz, &SM[z * NX + x]);
            NAT[z * NX + x] = naturalHeight(wx, wz);
        }
    for (int z = 0; z < NZ; ++z)
        for (int x = 0; x < NX; ++x) {
            auto at = [&](int xx, int zz) { return H[std::clamp(zz, 0, NZ - 1) * NX + std::clamp(xx, 0, NX - 1)]; };
            float gx = (at(x + 1, z) - at(x - 1, z)) / (2 * kVoxel), gz = (at(x, z + 1) - at(x, z - 1)) / (2 * kVoxel);
            float inv = 1.f / std::sqrt(1 + gx * gx + gz * gz);
            float h = H[z * NX + x], nat = NAT[z * NX + x];
            uint8_t smat = SM[z * NX + x];
            float wx = origin.x + x * kVoxel, wz = origin.z + z * kVoxel;
            float soil = 0.7f + 0.3f * noise::fbm(wx / 20, wz / 20, seed_ + 21, 2);
            float dirt = 3.5f + 1.8f * noise::fbm(wx / 35, wz / 35, seed_ + 23, 3);
            float graniteTop = -32.f + 6.f * noise::fbm(wx / 60, wz / 60, seed_ + 29, 3);
            for (int y = 0; y < NY; ++y) {
                float wy = origin.y + y * kVoxel;
                float d = (wy - h) * inv;
                v(x, y, z) = quant(d);
                if (d > 1.5f) continue;
                float below = nat - wy;
                uint8_t mm;
                if (smat != 255 && h - wy < (smat == M_GRAVEL ? 0.6f : 3.f)) mm = smat;
                else if (h < kFloorY + 0.3f && h - wy < 0.35f) mm = M_DIRT;   // pit floor: a skin of traffic-crushed fines over the rock
                else if (below < soil) mm = M_TOPSOIL;
                else if (below < dirt) mm = M_DIRT;
                else {
                    float L = wy + 0.11f * wx - 0.05f * wz + 1.6f * noise::fbm(wx / 25, wz / 25, seed_ + 31, 2);
                    int band = (int)std::floor(L / 4.5f);
                    mm = (wy < graniteTop || ((band % 4) + 4) % 4 == 3) ? M_GRANITE : M_LIMESTONE;
                    if (below > 8.f) mm = deepRock(mm, glm::vec3(wx, wy, wz), below);
                }
                m(x, y, z) = mm;
            }
        }
    chunks_.clear();
    chunks_.resize(CX * CY * CZ);
    for (int cy = 0; cy < CY; ++cy)
        for (int cz = 0; cz < CZ; ++cz)
            for (int cx = 0; cx < CX; ++cx) {
                auto& c = chunks_[(cy * CZ + cz) * CX + cx];
                c.cx = cx; c.cy = cy; c.cz = cz; c.dirty = true;
            }
}

float Terrain::sdfAt(glm::vec3 p) const {
    glm::vec3 g = (p - origin) / kVoxel;
    int x = (int)std::floor(g.x), y = (int)std::floor(g.y), z = (int)std::floor(g.z);
    if (x < 0 || y < 0 || z < 0 || x >= NX - 1 || y >= NY - 1 || z >= NZ - 1) return y >= NY - 1 ? 4.f : (y < 0 ? -4.f : 4.f);
    float fx = g.x - x, fy = g.y - y, fz = g.z - z;
    auto L = [&](int a, int b, int c) { return (float)v(a, b, c); };
    float c00 = glm::mix(L(x, y, z), L(x + 1, y, z), fx), c10 = glm::mix(L(x, y + 1, z), L(x + 1, y + 1, z), fx);
    float c01 = glm::mix(L(x, y, z + 1), L(x + 1, y, z + 1), fx), c11 = glm::mix(L(x, y + 1, z + 1), L(x + 1, y + 1, z + 1), fx);
    float r = glm::mix(glm::mix(c00, c10, fy), glm::mix(c01, c11, fy), fz);
    return r / kScale * kVoxel;
}

uint8_t Terrain::materialAt(glm::vec3 p) const {
    glm::ivec3 g = glm::ivec3(glm::floor((p - origin) / kVoxel + 0.5f));
    g = glm::clamp(g, glm::ivec3(0), glm::ivec3(NX - 1, NY - 1, NZ - 1));
    // search the 3x3x3 neighbourhood for the most solid voxel
    int best = 127; uint8_t mm = m(g.x, g.y, g.z);
    for (int dy = -1; dy <= 1; ++dy) for (int dz = -1; dz <= 1; ++dz) for (int dx = -1; dx <= 1; ++dx) {
        glm::ivec3 q = glm::clamp(g + glm::ivec3(dx, dy, dz), glm::ivec3(0), glm::ivec3(NX - 1, NY - 1, NZ - 1));
        if (v(q.x, q.y, q.z) < best) { best = v(q.x, q.y, q.z); mm = m(q.x, q.y, q.z); }
    }
    return mm;
}

glm::vec3 Terrain::normalAt(glm::vec3 p) const {
    const float e = kVoxel * 0.75f;
    glm::vec3 g(sdfAt(p + glm::vec3(e, 0, 0)) - sdfAt(p - glm::vec3(e, 0, 0)),
                sdfAt(p + glm::vec3(0, e, 0)) - sdfAt(p - glm::vec3(0, e, 0)),
                sdfAt(p + glm::vec3(0, 0, e)) - sdfAt(p - glm::vec3(0, 0, e)));
    float l = glm::length(g);
    return l > 1e-6f ? g / l : glm::vec3(0, 1, 0);
}

bool Terrain::raycast(glm::vec3 o, glm::vec3 d, float maxDist, glm::vec3& hit, glm::vec3* n) const {
    float t = 0, prevT = 0;
    float prev = sdfAt(o);
    if (prev < 0) { hit = o; if (n) *n = normalAt(o); return true; }
    while (t < maxDist) {
        float step = std::clamp(prev * 0.8f, 0.1f, 2.f);
        prevT = t; t += step;
        float s = sdfAt(o + d * t);
        if (s < 0) {
            float a = prevT, b = t;
            for (int i = 0; i < 10; ++i) { float mid = 0.5f * (a + b); (sdfAt(o + d * mid) < 0 ? b : a) = mid; }
            hit = o + d * b;
            if (n) *n = normalAt(hit);
            return true;
        }
        prev = s;
    }
    return false;
}

float Terrain::groundHeight(float x, float z, float fromY) const {
    glm::vec3 h;
    if (raycast({x, fromY, z}, {0, -1, 0}, fromY - origin.y, h)) return h.y;
    return origin.y;
}

void Terrain::markDirty(glm::ivec3 lo, glm::ivec3 hi) {
    // A voxel change affects cells of this chunk and the chunk on the min side (cells start at -1)
    glm::ivec3 c0 = glm::max((lo - 2) / CS, glm::ivec3(0));
    glm::ivec3 c1 = glm::min((hi + 2) / CS, glm::ivec3(CX - 1, CY - 1, CZ - 1));
    for (int cy = c0.y; cy <= c1.y; ++cy)
        for (int cz = c0.z; cz <= c1.z; ++cz)
            for (int cx = c0.x; cx <= c1.x; ++cx) chunks_[(cy * CZ + cz) * CX + cx].dirty = true;
}

template <class F>
EditResult Terrain::apply(glm::vec3 lo, glm::vec3 hi, F&& f) {
    glm::ivec3 a = glm::max(glm::ivec3(glm::floor((lo - origin) / kVoxel)) - 1, glm::ivec3(1));
    glm::ivec3 b = glm::min(glm::ivec3(glm::ceil((hi - origin) / kVoxel)) + 1, glm::ivec3(NX - 2, NY - 2, NZ - 2));
    EditResult r;
    glm::ivec3 cLo(1 << 30), cHi(-1);
    float matVol[M_COUNT] = {};
    const float vv = kVoxel * kVoxel * kVoxel;
    for (int y = a.y; y <= b.y; ++y)
        for (int z = a.z; z <= b.z; ++z)
            for (int x = a.x; x <= b.x; ++x) {
                glm::vec3 p = origin + glm::vec3(x, y, z) * kVoxel;
                int8_t old = v(x, y, z);
                uint8_t om = m(x, y, z);
                float oldM = old / kScale * kVoxel;
                uint8_t nm = om;
                float nv = f(p, oldM, nm);
                int8_t q = quant(nv);
                if (q == old && nm == om) continue;
                float df = solidFrac(q) - solidFrac(old);
                if (df < 0) { r.removedM3 -= df * vv; matVol[om] -= df; }
                else r.addedM3 += df * vv;
                v(x, y, z) = q;
                m(x, y, z) = nm;
                cLo = glm::min(cLo, glm::ivec3(x, y, z)); cHi = glm::max(cHi, glm::ivec3(x, y, z));
            }
    if (record && cHi.x >= 0) queueBricks(cLo, cHi);
    r.dominantMat = (uint8_t)(std::max_element(matVol, matVol + M_COUNT) - matVol);
    markDirty(a, b);
    if (onEdit && (r.removedM3 > 0 || r.addedM3 > 0)) onEdit(origin + glm::vec3(a) * kVoxel, origin + glm::vec3(b) * kVoxel);
    return r;
}

EditResult Terrain::digSphere(glm::vec3 c, float rad) {
    return apply(c - rad, c + rad, [&](glm::vec3 p, float old, uint8_t&) {
        float d = glm::length(p - c) - rad;
        return std::max(old, -d);
    });
}

EditResult Terrain::fillSphere(glm::vec3 c, float rad, uint8_t mat) {
    return apply(c - rad, c + rad, [&](glm::vec3 p, float old, uint8_t& mm) {
        float d = glm::length(p - c) - rad;
        float n = std::min(old, d);
        if (old > 0 && n <= kVoxel) mm = mat;
        return n;
    });
}

static float vnoise3(glm::vec3 p, uint32_t seed) {
    glm::vec3 i = glm::floor(p), f = p - i;
    glm::vec3 u = f * f * (3.f - 2.f * f);
    auto h = [&](int x, int y, int z) { return noise::rand01(noise::hash3((int)i.x + x, (int)i.y + y, (int)i.z + z, seed)); };
    float a = glm::mix(glm::mix(h(0, 0, 0), h(1, 0, 0), u.x), glm::mix(h(0, 1, 0), h(1, 1, 0), u.x), u.y);
    float b = glm::mix(glm::mix(h(0, 0, 1), h(1, 0, 1), u.x), glm::mix(h(0, 1, 1), h(1, 1, 1), u.x), u.y);
    return glm::mix(a, b, u.z);
}

void (*Terrain::onEdit)(glm::vec3, glm::vec3) = nullptr;

float Terrain::cavityRoof(float x, float z) const {
    int ix = (int)std::floor((x - origin.x) / kVoxel), iz = (int)std::floor((z - origin.z) / kVoxel);
    if (ix < 0 || iz < 0 || ix >= NX || iz >= NZ || sdf_.empty()) return -1000.f;
    int y = NY - 1;
    while (y >= 0 && v(ix, y, iz) >= 0) --y;
    if (y < 0) return -1000.f;
    float top = origin.y + (y + 0.5f) * kVoxel;
    int run = 0;
    for (--y; y >= 0; --y) {
        if (v(ix, y, iz) > 0) { if (++run >= 3) return top; }
        else run = 0;
    }
    return -1000.f;
}

void Terrain::queueBricks(glm::ivec3 lo, glm::ivec3 hi) {
    if (brickFlag_.empty()) brickFlag_.assign((size_t)BX * BY * BZ, 0);
    glm::ivec3 b0 = lo / BS, b1 = hi / BS;
    for (int by = b0.y; by <= b1.y; ++by)
        for (int bz = b0.z; bz <= b1.z; ++bz)
            for (int bx = b0.x; bx <= b1.x; ++bx) {
                int i = (by * BZ + bz) * BX + bx;
                if (!brickFlag_[i]) { brickFlag_[i] = 1; brickList_.push_back(i); }
            }
}

int Terrain::takeBricks(uint8_t* out, int maxBricks) {
    int n = std::min(maxBricks, (int)brickList_.size());
    for (int k = 0; k < n; ++k) {
        int i = brickList_[k];
        brickFlag_[i] = 0;
        int bx = i % BX, bz = (i / BX) % BZ, by = i / (BX * BZ);
        uint8_t* o = out + (size_t)k * (4 + kBrickBytes);
        std::memcpy(o, &i, 4);
        int8_t* sd = (int8_t*)(o + 4);
        uint8_t* md = o + 4 + BS * BS * BS;
        for (int y = 0; y < BS; ++y)
            for (int z = 0; z < BS; ++z)
                for (int x = 0; x < BS; ++x) {
                    int j = (y * BS + z) * BS + x;
                    sd[j] = v(bx * BS + x, by * BS + y, bz * BS + z);
                    md[j] = m(bx * BS + x, by * BS + y, bz * BS + z);
                }
    }
    brickList_.erase(brickList_.begin(), brickList_.begin() + n);
    return n;
}

void Terrain::putBrick(int i, const uint8_t* data) {
    if (i < 0 || i >= BX * BY * BZ) return;
    if (record && i < (int)brickFlag_.size() && brickFlag_[i]) return;
    int bx = i % BX, bz = (i / BX) % BZ, by = i / (BX * BZ);
    const int8_t* sd = (const int8_t*)data;
    const uint8_t* md = data + BS * BS * BS;
    for (int y = 0; y < BS; ++y)
        for (int z = 0; z < BS; ++z)
            for (int x = 0; x < BS; ++x) {
                int j = (y * BS + z) * BS + x;
                v(bx * BS + x, by * BS + y, bz * BS + z) = sd[j];
                m(bx * BS + x, by * BS + y, bz * BS + z) = md[j];
            }
    glm::ivec3 lo(bx * BS, by * BS, bz * BS), hi = lo + BS - 1;
    markDirty(lo, hi);
    if (onEdit) onEdit(origin + glm::vec3(lo) * kVoxel, origin + glm::vec3(hi) * kVoxel);
}

EditResult Terrain::digBox(glm::vec3 c, glm::vec3 half, glm::mat3 rot, float rough, uint32_t seed) {
    float rad = glm::length(half) + rough;
    glm::mat3 inv = glm::transpose(rot);
    return apply(c - rad, c + rad, [&](glm::vec3 p, float old, uint8_t&) {
        glm::vec3 q = glm::abs(inv * (p - c)) - half;
        float d = glm::length(glm::max(q, 0.f)) + std::min(std::max(q.x, std::max(q.y, q.z)), 0.f);
        if (rough > 0) d += rough * (vnoise3(p * 1.7f, seed) * 1.4f + vnoise3(p * 4.1f, seed + 7) * 0.6f - 1.0f);
        return std::max(old, -d);
    });
}

EditResult Terrain::digDrive(glm::vec3 a, glm::vec3 fwd, float grade, float t0, float t1, float hw, float wall, uint32_t seed) {
    glm::vec3 side(fwd.z, 0, -fwd.x);
    glm::vec3 p0 = a + fwd * t0, p1 = a + fwd * t1;
    p0.y = a.y - grade * t0; p1.y = a.y - grade * t1;
    float r = hw + 0.6f;
    glm::vec3 lo = glm::min(p0, p1) - glm::vec3(r, 0.6f, r), hi = glm::max(p0, p1) + glm::vec3(r, wall + hw + 0.6f, r);
    return apply(lo, hi, [&](glm::vec3 p, float old, uint8_t&) {
        glm::vec3 q = p - a;
        float t = q.x * fwd.x + q.z * fwd.z, u = q.x * side.x + q.z * side.z, v = p.y - (a.y - grade * t);
        glm::vec2 bd(std::fabs(u) - hw, std::fabs(v - wall * 0.5f) - wall * 0.5f);
        float rect = glm::length(glm::max(bd, 0.f)) + std::min(std::max(bd.x, bd.y), 0.f);
        float crown = glm::length(glm::vec2(u, v - wall)) - hw;
        float d = std::max(std::min(rect, crown), std::max(t0 - t, t - t1));
        if (v > 0.35f) d += 0.07f * (vnoise3(p * 1.6f, seed) * 1.4f + vnoise3(p * 4.3f, seed + 5) * 0.6f - 1.0f);
        return std::max(old, -d);
    });
}

EditResult Terrain::fillPile(glm::vec3 g, float volume, uint8_t mat, uint32_t seed, float reposeDeg) {
    float tanA = std::tan(glm::radians(reposeDeg));
    float r = std::cbrt(3.f * volume / (3.14159f * tanA));
    float h = r * tanA;
    glm::vec3 lo(g.x - r * 1.3f, g.y - 2.f, g.z - r * 1.3f), hi(g.x + r * 1.3f, g.y + h + 1.f, g.z + r * 1.3f);
    return apply(lo, hi, [&](glm::vec3 p, float old, uint8_t& mm) {
        float hd = glm::length(glm::vec2(p.x - g.x, p.z - g.z));
        // lumpy, slumped cone: noise on both the radius and the surface
        float ang = std::atan2(p.z - g.z, p.x - g.x);
        float rr = r * (0.85f + 0.3f * vnoise3(glm::vec3(std::cos(ang) * 2.f, std::sin(ang) * 2.f, 0.5f), seed));
        float surf = g.y + h * (1.f - hd / rr) + 0.22f * (vnoise3(p * 1.3f, seed + 3) - 0.5f) * h;
        float d = (p.y - surf) * 0.8f;
        float n = std::min(old, d);
        if (old > 0 && n <= kVoxel) mm = mat;
        return n;
    });
}

EditResult Terrain::flattenDisk(glm::vec3 c, float rad, float targetY, float maxDelta, int mode, uint8_t fillMat) {
    glm::vec3 lo(c.x - rad, std::min(targetY, c.y) - 3.f, c.z - rad), hi(c.x + rad, std::max(targetY, c.y) + 3.f, c.z + rad);
    return apply(lo, hi, [&](glm::vec3 p, float old, uint8_t& mm) {
        float hd = glm::length(glm::vec2(p.x - c.x, p.z - c.z));
        if (hd > rad) return old;
        float w = std::clamp((rad - hd) / (rad * 0.35f), 0.f, 1.f);
        float target = p.y - targetY;
        float delta = std::clamp(target - old, -maxDelta, maxDelta) * w;
        if (mode == 1) delta = std::max(delta, 0.f);
        if (mode == 2) delta = std::min(delta, 0.f);
        float n = old + delta;
        if (old > 0 && n <= kVoxel) mm = fillMat;   // placed fill
        return n;
    });
}

// ------------------------------------------------------------------ Surface Nets
void Terrain::meshChunk(TerrainChunk& c) {
    c.verts.clear(); c.idx.clear();
    const int x0 = c.cx * CS, y0 = c.cy * CS, z0 = c.cz * CS;
    // quick reject: all one sign in the region we touch
    {
        bool anyNeg = false, anyPos = false;
        for (int y = std::max(y0 - 1, 0); y <= std::min(y0 + CS, NY - 1) && !(anyNeg && anyPos); ++y)
            for (int z = std::max(z0 - 1, 0); z <= std::min(z0 + CS, NZ - 1); ++z) {
                const int8_t* row = &sdf_[((size_t)y * NZ + z) * NX];
                for (int x = std::max(x0 - 1, 0); x <= std::min(x0 + CS, NX - 1); ++x) {
                    if (row[x] < 0) anyNeg = true; else anyPos = true;
                }
            }
        if (!(anyNeg && anyPos)) { c.indexCount = 0; return; }
    }
    constexpr int N = CS + 1;
    static std::vector<int> cellIdx;
    cellIdx.assign(N * N * N, -1);
    auto CI = [&](int x, int y, int z) -> int& { return cellIdx[((z + 1) * N + (y + 1)) * N + (x + 1)]; };
    static const int E[12][2] = {{0, 1}, {2, 3}, {4, 5}, {6, 7}, {0, 2}, {1, 3}, {4, 6}, {5, 7}, {0, 4}, {1, 5}, {2, 6}, {3, 7}};
    glm::vec3 bmin(1e9f), bmax(-1e9f);
    for (int z = -1; z < CS; ++z)
        for (int y = -1; y < CS; ++y)
            for (int x = -1; x < CS; ++x) {
                int gx = x0 + x, gy = y0 + y, gz = z0 + z;
                if (gx < 0 || gy < 0 || gz < 0 || gx + 1 >= NX || gy + 1 >= NY || gz + 1 >= NZ) continue;
                float cv[8]; int mask = 0;
                for (int i = 0; i < 8; ++i) {
                    cv[i] = v(gx + (i & 1), gy + ((i >> 1) & 1), gz + ((i >> 2) & 1));
                    if (cv[i] < 0) mask |= 1 << i;
                }
                if (mask == 0 || mask == 255) continue;
                glm::vec3 acc(0); int cnt = 0;
                for (auto& e : E) {
                    float a = cv[e[0]], b = cv[e[1]];
                    if ((a < 0) == (b < 0)) continue;
                    float t = a / (a - b);
                    glm::vec3 pa((e[0] & 1), ((e[0] >> 1) & 1), ((e[0] >> 2) & 1));
                    glm::vec3 pb((e[1] & 1), ((e[1] >> 1) & 1), ((e[1] >> 2) & 1));
                    acc += pa + t * (pb - pa); ++cnt;
                }
                glm::vec3 wp = origin + (glm::vec3(gx, gy, gz) + acc / (float)cnt) * kVoxel;
                TerrainVertex tv{};
                tv.pos = wp;
                tv.nrm = normalAt(wp);
                // material from the most solid corner, softly mixed with the second
                int best = 0;
                for (int i = 1; i < 8; ++i) if (cv[i] < cv[best]) best = i;
                uint8_t mm = m(gx + (best & 1), gy + ((best >> 1) & 1), gz + ((best >> 2) & 1));
                tv.w[mm] = 255;
                CI(x, y, z) = (int)c.verts.size();
                c.verts.push_back(tv);
                bmin = glm::min(bmin, wp); bmax = glm::max(bmax, wp);
            }
    auto emit = [&](int a, int b, int cc, int d, glm::vec3 expected) {
        const glm::vec3 &A = c.verts[a].pos, &Bp = c.verts[b].pos, &C = c.verts[cc].pos, &D = c.verts[d].pos;
        bool flip = glm::dot(glm::cross(Bp - A, C - A), expected) < 0;
        // split along the shorter diagonal
        if (glm::length(A - C) < glm::length(Bp - D)) {
            if (!flip) c.idx.insert(c.idx.end(), {(uint32_t)a, (uint32_t)b, (uint32_t)cc, (uint32_t)a, (uint32_t)cc, (uint32_t)d});
            else c.idx.insert(c.idx.end(), {(uint32_t)a, (uint32_t)cc, (uint32_t)b, (uint32_t)a, (uint32_t)d, (uint32_t)cc});
        } else {
            if (!flip) c.idx.insert(c.idx.end(), {(uint32_t)b, (uint32_t)cc, (uint32_t)d, (uint32_t)b, (uint32_t)d, (uint32_t)a});
            else c.idx.insert(c.idx.end(), {(uint32_t)b, (uint32_t)d, (uint32_t)cc, (uint32_t)b, (uint32_t)a, (uint32_t)d});
        }
    };
    for (int z = 0; z < CS; ++z)
        for (int y = 0; y < CS; ++y)
            for (int x = 0; x < CS; ++x) {
                int gx = x0 + x, gy = y0 + y, gz = z0 + z;
                if (gx + 1 >= NX || gy + 1 >= NY || gz + 1 >= NZ) continue;
                bool s0 = v(gx, gy, gz) < 0;
                if (y > -1 && z > -1 && s0 != (v(gx + 1, gy, gz) < 0)) {          // X edge
                    int a = CI(x, y, z), b = CI(x, y - 1, z), cc = CI(x, y - 1, z - 1), d = CI(x, y, z - 1);
                    if (a >= 0 && b >= 0 && cc >= 0 && d >= 0) emit(a, b, cc, d, glm::vec3(s0 ? 1 : -1, 0, 0));
                }
                if (s0 != (v(gx, gy + 1, gz) < 0)) {                              // Y edge
                    int a = CI(x, y, z), b = CI(x - 1, y, z), cc = CI(x - 1, y, z - 1), d = CI(x, y, z - 1);
                    if (a >= 0 && b >= 0 && cc >= 0 && d >= 0) emit(a, b, cc, d, glm::vec3(0, s0 ? 1 : -1, 0));
                }
                if (s0 != (v(gx, gy, gz + 1) < 0)) {                              // Z edge
                    int a = CI(x, y, z), b = CI(x - 1, y, z), cc = CI(x - 1, y - 1, z), d = CI(x, y - 1, z);
                    if (a >= 0 && b >= 0 && cc >= 0 && d >= 0) emit(a, b, cc, d, glm::vec3(0, 0, s0 ? 1 : -1));
                }
            }
    c.bmin = bmin; c.bmax = bmax;
}

int Terrain::remesh(int maxChunks) {
    int n = 0;
    for (auto& c : chunks_) {
        if (!c.dirty) continue;
        c.dirty = false;
        meshChunk(c);
        c.gpuDirty = true;
        c.physicsDirty = true;
        if (++n >= maxChunks) break;
    }
    return n;
}

void Terrain::upload() {
    for (auto& c : chunks_) {
        if (!c.gpuDirty) continue;
        c.gpuDirty = false;
        c.indexCount = (uint32_t)c.idx.size();
        if (!c.indexCount) continue;
        uint64_t vbs = c.verts.size() * sizeof(TerrainVertex), ibs = c.idx.size() * 4;
        if (!c.vb || c.vb.GetSize() < vbs)
            c.vb = gpu::buffer(vbs + vbs / 4, wgpu::BufferUsage::Vertex | wgpu::BufferUsage::CopyDst, "terrain vb");
        if (!c.ib || c.ib.GetSize() < ibs)
            c.ib = gpu::buffer(ibs + ibs / 4, wgpu::BufferUsage::Index | wgpu::BufferUsage::CopyDst, "terrain ib");
        gpu::queue.WriteBuffer(c.vb, 0, c.verts.data(), vbs);
        gpu::queue.WriteBuffer(c.ib, 0, c.idx.data(), ibs);
    }
}

size_t Terrain::triangleCount() const {
    size_t t = 0;
    for (auto& c : chunks_) t += c.indexCount / 3;
    return t;
}

const Terrain::Site& Terrain::site() { return g_site; }
glm::vec2 Terrain::pitCentre() { return {kPitX, kPitZ}; }
float Terrain::pitFloorY() { return kFloorY; }

void Terrain::haulRoute(std::vector<glm::vec3>& pts, std::vector<glm::vec3>& outward) const {
    pts.clear(); outward.clear();
    glm::vec3 last(1e9f);
    for (int i = 0; i < kRampSteps; ++i) {
        if (!g_rampValid[i] && i > 8) { if (!pts.empty()) break; continue; }
        if (i <= 8) continue;
        float th = (float)i / kRampSteps * 2 * kPI + kRampTheta0;
        float rr = g_rampR[i];
        glm::vec3 p(kPitX + std::cos(th) * rr, g_rampH[i], kPitZ + std::sin(th) * rr);
        if (glm::length(p - last) < 4.f) continue;
        last = p;
        pts.push_back(p);
        outward.push_back(glm::vec3(std::cos(th), 0, std::sin(th)));
    }
}
