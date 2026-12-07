// Ground imprint map: tyre / track ruts stamped from real wheel contacts, sampled by the terrain shader
// as micro-displacement (normal + albedo + roughness). 4096^2 over the 256 m site = 6.25 cm texels.
#pragma once
#include <glm/glm.hpp>
#include <cstdint>
#include <vector>

namespace imprint {
constexpr int N = 4096;
constexpr float ORIGIN = -128.f, SIZE = 256.f, TEXEL = SIZE / N, RANGE = 0.1f;   // ±0.1 m encoded around 128
enum Pattern { TYRE_CHEVRON = 0, TRACK_GROUSER = 1, BOOT = 2 };
struct Rect { int x0 = N, y0 = N, x1 = 0, y1 = 0; bool any() const { return x1 > x0 && y1 > y0; } };

extern std::vector<uint8_t> height;
extern Rect dirty;
void init();
// sweep a contact patch from a to b. width across travel, depth in metres, travel = distance rolled at a
// heading: direction the tyre / track points (xz); differs from b - a when it scrubs sideways
void stamp(glm::vec3 a, glm::vec3 b, float width, float depth, Pattern p, float travel, glm::vec2 heading);
void clear(glm::vec2 lo, glm::vec2 hi);   // after digging / filling, the surface is fresh
void consumeDirty();
}
