#pragma once

#include <array>
#include <cstdint>
#include <map>
#include <vector>

#include <glm/glm.hpp>

#include "doc/Deck.h"
#include "render/MeshData.h"

namespace hb::kit {

/** A catalog plant (or other model) standing somewhere as part of another object: a flower bed's planting. */
struct Scatter {
  uint32_t model = 0;
  glm::vec3 position{0.0f};
  float yaw = 0.0f;
  float scale = 1.0f;
};

/** Whether a finish is wood or boards, whose grain runs along a piece's length. */
bool hasGrain(uint32_t finish);
/** A repeatable number from 0 to 1 for a whole number. */
float chance(uint32_t seed);

/**
 * Builds the meshes of one object out of simple solids, in the object's own frame (x right, y up, z forward; turned by `yaw` about
 * the origin, counter-clockwise from above). UVs are in metres: along the length of a wooden piece, else upright on the surface.
 */
class Kit {
public:
  Kit() = default;
  Kit(glm::vec3 origin, float yawDegrees);

  std::map<uint32_t, MeshData> meshes;
  /** Open water (ponds, fountains, hot tubs): drawn with the pools' water, uv.x its depth. */
  MeshData water;
  std::vector<deck::Light> lights;
  std::vector<Scatter> plants;

  /** Takes over everything another kit built (both already in world space). */
  void add(const Kit& other);

  glm::vec3 world(glm::vec3 local) const { return origin_ + turn(local); }
  glm::vec3 turn(glm::vec3 local) const { return x_ * local.x + glm::vec3(0.0f, local.y, 0.0f) + z_ * local.z; }
  size_t vertexCount() const;

  void box(uint32_t finish, glm::vec3 lo, glm::vec3 hi);
  /** A box from its centre and three half axes. */
  void solid(uint32_t finish, glm::vec3 centre, glm::vec3 u, glm::vec3 v, glm::vec3 w);
  /** A straight timber or bar from a to b, `width` across and `depth` toward `up`. */
  void beam(uint32_t finish, glm::vec3 a, glm::vec3 b, float width, float depth, glm::vec3 up = {0.0f, 1.0f, 0.0f});
  void cylinder(uint32_t finish, glm::vec3 a, glm::vec3 b, float r0, float r1, int sides = 12, bool caps = true);
  /** A turned shape: (radius, height) points from the bottom up, around the vertical through `base`. */
  void lathe(uint32_t finish, glm::vec3 base, const std::vector<glm::vec2>& profile, int sides = 20);
  void ball(uint32_t finish, glm::vec3 centre, glm::vec3 radii, int sides = 14);
  /** An upright prism on an outline of (x, z) corners, open below. */
  void prism(uint32_t finish, const std::vector<glm::vec2>& outline, float y0, float y1);
  /** A flat face on an outline of (x, z) corners, seen from below. */
  void underside(uint32_t finish, const std::vector<glm::vec2>& outline, float y);
  /** A thin flat panel seen from both sides. */
  void sheet(uint32_t finish, glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 d);
  /** A round bar bent through points. */
  void rod(uint32_t finish, const std::vector<glm::vec3>& points, float radius, int sides = 8);
  void face(uint32_t finish, glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 d, glm::vec3 normal, glm::vec2 uvA, glm::vec2 uvB, glm::vec2 uvC, glm::vec2 uvD);
  void triangle(uint32_t finish, const std::array<glm::vec3, 3>& points, const std::array<glm::vec3, 3>& normals, const std::array<glm::vec2, 3>& uvs);
  /** Small leaves over a rounded box, as on a clipped hedge or a vine: `perSquareMetre` of them, each about `size` long. */
  void leaves(uint32_t finish, glm::vec3 lo, glm::vec3 hi, float perSquareMetre, float size, uint32_t seed);
  void pool(const std::vector<glm::vec2>& outline, float y, float depth);
  void light(glm::vec3 at, float intensity, float range, glm::vec3 colour = {1.0f, 0.72f, 0.42f});

private:
  glm::vec3 origin_{0.0f};
  glm::vec3 x_{1.0f, 0.0f, 0.0f};
  glm::vec3 z_{0.0f, 0.0f, 1.0f};
};

/** An ellipse's outline, counter-clockwise from above in (x, z). */
std::vector<glm::vec2> ellipse(glm::vec2 centre, glm::vec2 radii, int sides, float turnRadians = 0.0f);

}
