// Overhead cover map: for every 1 m column of the site, the height of the ground surface over a cavity (a tunnel or
// drive) in that column, or kOpen where the column is solid from the surface down. The lighting pass reads it to
// dim sky light under rock and to let mine lamps and headlamps light only what is underground.
#pragma once
#include <glm/glm.hpp>
#include <vector>

class Terrain;
namespace cover {
constexpr int N = 512;
constexpr float ORIGIN = -256.f, TEXEL = 1.f, kOpen = -1000.f;
struct Rect { int x0 = N, y0 = N, x1 = 0, y1 = 0; bool any() const { return x1 > x0 && y1 > y0; } };
extern std::vector<float> roof;
extern Rect dirty;
void init();
void update(const Terrain& t, glm::vec3 lo, glm::vec3 hi);   // recompute the columns an edit touched
float roofAt(float x, float z);
// 0 in the open, 1 deep under rock: the same smoothed test the lighting shader makes
float coverAt(glm::vec3 p);
void consumeDirty();
}
