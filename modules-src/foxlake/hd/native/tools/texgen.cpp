// Bakes the HD renderer's tiling texture sets as PNGs, ready for basisu to turn into KTX2:
//   fp_texgen <out dir>
// For each layer it writes <name>-albedo.png (sRGB colour variation around a linear mean of 0.5; the shader multiplies
// it by the material tint, so one set serves every colour of brick or siding) and <name>-detail.png (linear: normal X
// and Y, roughness relative to the material's (0.5 = as set), ambient occlusion). Everything tiles at 512 px.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

#include "core/Math.h"
#include "platform/native/Png.h"

namespace {

constexpr int N = 512;

float hashf(int x, int y, uint32_t seed) {
  uint32_t h = uint32_t(x) * 0x8da6b343u ^ uint32_t(y) * 0xd8163841u ^ seed * 0xcb1ab31fu;
  h ^= h >> 13; h *= 0x5bd1e995u; h ^= h >> 15;
  return float(h & 0xffffff) / float(0xffffff);
}

/** Value noise that tiles every `px` by `py` lattice cells (u, v in cells). */
float vnoise2(float u, float v, int px, int py, uint32_t seed) {
  const int x0 = int(std::floor(u)), y0 = int(std::floor(v));
  const float fx = u - float(x0), fy = v - float(y0);
  auto at = [&](int x, int y) { return hashf(((x % px) + px) % px, ((y % py) + py) % py, seed); };
  const float sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const float a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
  const float b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
  return a + (b - a) * sy;
}

/** Value noise with `period` cells per tile on both axes; `u` and `v` must span whole multiples of their period. */
float vnoise(float u, float v, int period, uint32_t seed) { return vnoise2(u, v, period, period, seed); }

/** Anisotropic tiling fBm: `fx` by `fy` cells per tile at the first octave. */
float fbm2(float x, float y, int fx, int fy, int octaves, uint32_t seed) {
  float sum = 0, amp = 1, norm = 0;
  for (int o = 0; o < octaves; ++o) {
    sum += amp * vnoise2(x * float(fx), y * float(fy), fx, fy, seed + uint32_t(o) * 101u);
    norm += amp;
    amp *= 0.5f;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

/** Tiling fBm over the unit square (x, y in 0..1), starting at `freq` cells per tile. */
float fbm(float x, float y, int freq, int octaves, uint32_t seed, float gain = 0.5f) {
  float sum = 0, amp = 1, norm = 0;
  for (int o = 0; o < octaves; ++o) {
    sum += amp * vnoise(x * float(freq), y * float(freq), freq, seed + uint32_t(o) * 101u);
    norm += amp;
    amp *= gain;
    freq *= 2;
  }
  return sum / norm;
}

/** Distance to the nearest of a tiling grid of jittered points (Worley), x, y in 0..1. */
float worley(float x, float y, int cells, uint32_t seed) {
  const float u = x * float(cells), v = y * float(cells);
  const int cx = int(std::floor(u)), cy = int(std::floor(v));
  float best = 9;
  for (int j = -1; j <= 1; ++j)
    for (int i = -1; i <= 1; ++i) {
      const int gx = cx + i, gy = cy + j;
      const int wx = ((gx % cells) + cells) % cells, wy = ((gy % cells) + cells) % cells;
      const float px = float(gx) + hashf(wx, wy, seed), py = float(gy) + hashf(wx, wy, seed + 7);
      best = std::min(best, std::hypot(px - u, py - v));
    }
  return best;
}

struct Texel {
  fp::Vec3 color{1, 1, 1};  // relative linear colour; 1 = the material's tint
  float height = 0;         // metres-ish, for normals and occlusion
  float rough = 1;          // relative roughness
};

struct Layer {
  const char* name;
  float normalStrength;  // height units per texel to normal slope
  std::function<Texel(float, float)> fn;
};

float srgbEncode(float c) {
  c = std::clamp(c, 0.0f, 1.0f);
  return c <= 0.0031308f ? c * 12.92f : 1.055f * std::pow(c, 1 / 2.4f) - 0.055f;
}

uint8_t u8(float v) { return uint8_t(std::clamp(std::lround(v * 255.0f), 0L, 255L)); }

void bake(const Layer& layer, const std::string& dir) {
  std::vector<Texel> t(size_t(N) * N);
  for (int y = 0; y < N; ++y)
    for (int x = 0; x < N; ++x) t[size_t(y) * N + x] = layer.fn((float(x) + 0.5f) / N, (float(y) + 0.5f) / N);
  // Normalise the colour so its mean is exactly 1 per channel: the tint alone decides the average.
  fp::Vec3 mean{0, 0, 0};
  for (const Texel& e : t) mean = mean + e.color;
  mean = mean * (1.0f / float(t.size()));
  auto h = [&](int x, int y) { return t[size_t((y + N) % N) * N + size_t((x + N) % N)].height; };
  // Occlusion from a blurred height (cavities darken).
  std::vector<float> blur(size_t(N) * N);
  constexpr int R = 4;
  for (int y = 0; y < N; ++y)
    for (int x = 0; x < N; ++x) {
      float s = 0;
      for (int j = -R; j <= R; j += 2)
        for (int i = -R; i <= R; i += 2) s += h(x + i, y + j);
      blur[size_t(y) * N + x] = s / 25.0f;
    }
  std::vector<uint8_t> albedo(size_t(N) * N * 4), detail(size_t(N) * N * 4);
  for (int y = 0; y < N; ++y)
    for (int x = 0; x < N; ++x) {
      const size_t i = size_t(y) * N + x;
      const Texel& e = t[i];
      albedo[i * 4 + 0] = u8(srgbEncode(0.5f * e.color.x / mean.x));
      albedo[i * 4 + 1] = u8(srgbEncode(0.5f * e.color.y / mean.y));
      albedo[i * 4 + 2] = u8(srgbEncode(0.5f * e.color.z / mean.z));
      albedo[i * 4 + 3] = 255;
      // Tangent space: +u right, +v down the image (the shader's UV derivatives follow the same convention).
      const float dx = (h(x + 1, y) - h(x - 1, y)) * layer.normalStrength;
      const float dy = (h(x, y + 1) - h(x, y - 1)) * layer.normalStrength;
      fp::Vec3 n = fp::normalize(fp::Vec3{-dx, -dy, 1.0f});
      const float ao = std::clamp(1.0f - (blur[i] - e.height) * layer.normalStrength * 1.5f, 0.35f, 1.0f);
      detail[i * 4 + 0] = u8(n.x * 0.5f + 0.5f);
      detail[i * 4 + 1] = u8(n.y * 0.5f + 0.5f);
      detail[i * 4 + 2] = u8(std::clamp(0.5f * e.rough, 0.02f, 1.0f));
      detail[i * 4 + 3] = u8(ao);
    }
  fp::writePng(dir + "/" + layer.name + "-albedo.png", N, N, albedo);
  fp::writePng(dir + "/" + layer.name + "-detail.png", N, N, detail);
  std::printf("%s\n", layer.name);
}

fp::Vec3 tint(float r, float g, float b) { return {r, g, b}; }

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::fprintf(stderr, "usage: %s <out dir>\n", argv[0]);
    return 2;
  }
  const std::string dir = argv[1];
  using fp::Vec3;
  const std::array<Layer, 12> layers = {{
    // Asphalt: dark binder with lighter aggregate chips. 4 m tile.
    {"asphalt", 60.0f, [](float x, float y) {
      Texel e;
      const float base = fbm(x, y, 8, 5, 11);
      const float chips = worley(x, y, 180, 12);
      const float chip = chips < 0.32f ? 1.0f : 0.0f;
      const float v = (0.85f + 0.3f * base) * (1.0f + 0.45f * chip * (0.5f + hashf(int(x * 180), int(y * 180), 14)));
      e.color = Vec3{v, v, v * 1.03f};
      e.height = 0.02f * base + 0.012f * chip - 0.006f * fbm(x, y, 64, 2, 15);
      e.rough = 1.0f - 0.1f * chip;
      return e;
    }},
    // Concrete: broom-finished, mottled, with pores. 3 m tile.
    {"concrete", 40.0f, [](float x, float y) {
      Texel e;
      const float mott = fbm(x, y, 4, 5, 21);
      const float broom = vnoise2(x * 3.0f, y * 512.0f, 3, 512, 22) * 0.5f + vnoise2(x * 6.0f, y * 256.0f, 6, 256, 23) * 0.5f;
      const float pore = worley(x, y, 140, 24) < 0.12f ? 1.0f : 0.0f;
      const float v = (0.88f + 0.24f * mott) * (1.0f - 0.25f * pore) * (0.97f + 0.06f * broom);
      e.color = Vec3{v, v * 0.99f, v * 0.96f};
      e.height = 0.006f * broom + 0.01f * mott - 0.01f * pore;
      e.rough = 1.0f + 0.1f * broom;
      return e;
    }},
    // Grass: dense blades, yellower and greener tufts, some clover. 3 m tile.
    {"grass", 25.0f, [](float x, float y) {
      Texel e;
      const float tuft = fbm(x, y, 6, 4, 31);
      const float blades = vnoise2(x * 256.0f, y * 64.0f, 256, 64, 32) * 0.6f + vnoise2(x * 64.0f, y * 256.0f, 64, 256, 33) * 0.4f;
      const float dry = std::clamp((fbm(x, y, 3, 3, 34) - 0.5f) * 3.0f, 0.0f, 1.0f);
      const float v = 0.7f + 0.6f * blades;
      e.color = Vec3{v * (1.0f + 0.45f * dry), v * (1.0f + 0.12f * dry + 0.1f * tuft), v * (1.0f - 0.35f * dry)} * (0.85f + 0.3f * tuft);
      e.height = 0.03f * blades + 0.02f * tuft;
      e.rough = 1.0f;
      return e;
    }},
    // Dirt: packed soil with pebbles. 4 m tile.
    {"dirt", 45.0f, [](float x, float y) {
      Texel e;
      const float soil = fbm(x, y, 6, 6, 41);
      const float pebble = std::max(0.0f, 0.3f - worley(x, y, 60, 42)) / 0.3f;
      const float v = 0.75f + 0.5f * soil;
      const float stone = pebble > 0.2f ? 1.0f : 0.0f;
      e.color = Vec3{v * (1.0f + 0.25f * stone), v * (1.0f + 0.3f * stone), v * (1.0f + 0.45f * stone)};
      e.height = 0.02f * soil + 0.03f * pebble;
      e.rough = 1.0f - 0.1f * stone;
      return e;
    }},
    // Rock: layered, ridged stone with cracks and lichen. 7 m tile.
    {"rock", 35.0f, [](float x, float y) {
      Texel e;
      const float ridge = 1.0f - std::fabs(fbm2(x, y + 0.25f * fbm(x, y, 4, 3, 51), 4, 2, 6, 52) * 2.0f - 1.0f);
      const float crack = worley(x, y, 10, 53);
      const float lichen = std::clamp((fbm(x, y, 8, 4, 54) - 0.6f) * 5.0f, 0.0f, 1.0f);
      const float v = 0.7f + 0.6f * ridge;
      e.color = Vec3{v * (1.0f - 0.1f * lichen), v * (1.0f + 0.15f * lichen), v * (1.0f - 0.2f * lichen)} * (crack < 0.06f ? 0.6f : 1.0f);
      e.height = 0.3f * ridge - (crack < 0.06f ? 0.08f : 0.0f);
      e.rough = 0.95f;
      return e;
    }},
    // Brick: running bond, 10 bricks by 36 courses over a 2.4 m tile, recessed mortar.
    {"brick", 30.0f, [](float x, float y) {
      Texel e;
      const int row = int(y * 36.0f);
      const float bx = x * 10.0f + (row % 2 ? 0.5f : 0.0f);
      const int col = int(std::floor(bx));
      const float fx = bx - float(col), fy = y * 36.0f - float(row);
      const float mortarX = 0.035f, mortarY = 0.12f;
      const bool mortar = fx < mortarX || fx > 1 - mortarX || fy < mortarY || fy > 1 - mortarY;
      const float brickShade = 0.8f + 0.4f * hashf((col + 10) % 10, row, 61);
      const float grain = fbm(x, y, 32, 3, 62);
      if (mortar) {
        e.color = Vec3{1.45f, 1.45f, 1.4f} * (0.9f + 0.2f * grain);
        e.height = -0.006f;
        e.rough = 1.1f;
      } else {
        e.color = Vec3{brickShade, brickShade * (0.95f + 0.1f * hashf(col % 10, row, 63)), brickShade} * (0.9f + 0.2f * grain);
        e.height = 0.002f * grain;
        e.rough = 0.95f;
      }
      return e;
    }},
    // Siding: 12 lap boards over a 2.4 m tile, shadow line under each lap, faint wood grain.
    {"siding", 30.0f, [](float x, float y) {
      Texel e;
      const float by = y * 12.0f;
      const float f = by - std::floor(by);
      const float grain = vnoise2(x * 4.0f, y * 384.0f, 4, 384, 71);
      e.height = 0.02f * f;
      const float shadow = f < 0.06f ? 0.7f : 1.0f;
      const float v = (0.96f + 0.06f * grain) * shadow;
      e.color = Vec3{v, v, v};
      e.rough = 1.0f;
      return e;
    }},
    // Asphalt shingles: 20 courses of 3-tab shingles, staggered, with granule colour blend. 3 m tile.
    {"shingle", 40.0f, [](float x, float y) {
      Texel e;
      const int row = int(y * 20.0f);
      const float fy = y * 20.0f - float(row);
      const float bx = x * 10.0f + 0.5f * float(row % 2);
      const int tab = int(std::floor(bx));
      const float fx = bx - float(tab);
      const float granule = hashf(int(x * 512), int(y * 512), 81);
      const float shade = 0.8f + 0.4f * hashf((tab + 20) % 10, row, 82);
      const bool slot = fx < 0.02f && fy > 0.45f;
      e.color = Vec3{shade, shade, shade * 1.02f} * (0.8f + 0.4f * granule) * (slot ? 0.4f : 1.0f) * (fy > 0.92f ? 0.6f : 1.0f);
      e.height = 0.01f * (1.0f - fy) + 0.002f * granule - (slot ? 0.01f : 0.0f);
      e.rough = 1.05f;
      return e;
    }},
    // Stucco: trowelled lumps. 3 m tile.
    {"stucco", 30.0f, [](float x, float y) {
      Texel e;
      const float lumps = fbm(x, y, 24, 4, 91);
      const float fine = fbm(x, y, 128, 2, 92);
      const float v = 0.9f + 0.15f * lumps + 0.05f * fine;
      e.color = Vec3{v, v, v};
      e.height = 0.01f * lumps + 0.003f * fine;
      e.rough = 1.0f;
      return e;
    }},
    // Wood: painted boards with grain running along U. 2 m tile.
    {"wood", 25.0f, [](float x, float y) {
      Texel e;
      const float warp = fbm(x, y, 2, 3, 101);
      const float rings = std::sin((y * 40.0f + warp * 6.0f) * 6.2831853f) * 0.5f + 0.5f;
      const float fibre = vnoise2(x * 8.0f, y * 512.0f, 8, 512, 102);
      const float v = 0.9f + 0.12f * rings + 0.08f * fibre;
      e.color = Vec3{v, v * 0.98f, v * 0.95f};
      e.height = 0.004f * rings + 0.003f * fibre;
      e.rough = 1.0f - 0.1f * rings;
      return e;
    }},
    // Bark: vertical furrows. 1.5 m tile.
    {"bark", 60.0f, [](float x, float y) {
      Texel e;
      const float furrow = 1.0f - std::fabs(fbm2(x, y, 12, 3, 4, 111) * 2.0f - 1.0f);
      const float v = 0.6f + 0.8f * furrow;
      e.color = Vec3{v, v * 0.95f, v * 0.9f};
      e.height = 0.04f * furrow;
      e.rough = 1.0f;
      return e;
    }},
    // Leaves: overlapping leaf clusters with lighter tips and dark gaps.
    {"leaves", 30.0f, [](float x, float y) {
      Texel e;
      const float cell = worley(x, y, 40, 121);
      const float leaf = std::clamp(1.0f - cell * 1.6f, 0.0f, 1.0f);
      const float hue = hashf(int(x * 40), int(y * 40), 122);
      const float v = 0.45f + 1.1f * leaf;
      e.color = Vec3{v * (0.9f + 0.3f * hue), v * (1.0f + 0.1f * hue), v * 0.85f};
      e.height = 0.05f * leaf;
      e.rough = 0.9f;
      return e;
    }},
  }};
  for (const Layer& l : layers) bake(l, dir);
  return 0;
}
