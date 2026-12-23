#pragma once

#include <cstdint>
#include <vector>

#include "core/Math.h"

namespace fp {

/**
 * Surface materials. The renderer's material table (render/Materials.cpp) gives each one its texture layer, tiling,
 * roughness, metalness and specular share (the site's gloss rule: matte surfaces get no specular highlight, glossy ones
 * about 15 %), so the order here is the GPU's order too.
 */
enum Mat : uint32_t {
  MatAsphalt, MatJunction, MatConcrete, MatCurb, MatPaint, MatGrass, MatTerrain, MatDirt, MatRock, MatGravel,
  MatBrick, MatSiding, MatShingle, MatStucco, MatTrim, MatWood, MatMetal, MatGlass, MatGlassDark, MatBark, MatLeaves,
  MatConifer, MatStone, MatRoofFlat, MatAwning, MatLampGlow, MatSignRed, MatSignWhite, MatCarPaint, MatChrome,
  MatRubber, MatPlastic, MatWater, MatCount
};

struct Vertex {
  float px, py, pz;
  float nx, ny, nz;
  float u, v;
  uint32_t color;     // RGBA8 tint; road surfaces keep the lane-marking strength in alpha
  uint32_t material;  // Mat
};
static_assert(sizeof(Vertex) == 40);

uint32_t packColor(Vec3 rgb, float a = 1.0f);
Vec3 srgbToLinear(Vec3 c);

struct Mesh {
  std::vector<Vertex> vertices;
  std::vector<uint32_t> indices;

  bool empty() const { return indices.empty(); }
  size_t triangles() const { return indices.size() / 3; }
  void clear() { vertices.clear(); indices.clear(); }
  void append(const Mesh& other);
  Aabb bounds() const;

  uint32_t vertex(Vec3 p, Vec3 n, Vec2 uv, uint32_t color, Mat mat);
  void tri(uint32_t a, uint32_t b, uint32_t c) { indices.insert(indices.end(), {a, b, c}); }
  void quad(uint32_t a, uint32_t b, uint32_t c, uint32_t d) { tri(a, b, c); tri(a, c, d); }

  /** A flat quad p0 p1 p2 p3 (counter-clockwise seen from the front), UVs in metres along its edges. */
  void addQuad(Vec3 p0, Vec3 p1, Vec3 p2, Vec3 p3, uint32_t color, Mat mat, float uvScale = 1.0f);
  /** An oriented box: centre, half extents, yaw about +y. World-planar UVs in metres on every face. */
  void addBox(Vec3 center, Vec3 half, float yaw, uint32_t color, Mat mat, bool bottom = false);
  /** A box between two y levels over a footprint rectangle in the frame (origin, along, across). */
  void addSlab(Vec2 origin, Vec2 along, float length, float width, float y0, float y1, uint32_t color, Mat mat);
  /** A tapered cylinder along +y. */
  void addCylinder(Vec3 base, float r0, float r1, float height, int sides, uint32_t color, Mat mat, bool cap = true);
  /** A lumpy sphere (icosphere subdivided `level` times, displaced by `rough`). */
  void addBlob(Vec3 center, Vec3 radius, int level, float rough, uint32_t seed, uint32_t color, Mat mat);
  void addCone(Vec3 base, float radius, float height, int sides, uint32_t color, Mat mat);

  /** A quad or triangle wound so its face points along `outward` (winding is fixed up from the corners). */
  void addQuadFacing(Vec3 p0, Vec3 p1, Vec3 p2, Vec3 p3, Vec3 outward, uint32_t color, Mat mat, Vec2 uv0, Vec2 uv1, Vec2 uv2, Vec2 uv3);
  void addTriFacing(Vec3 p0, Vec3 p1, Vec3 p2, Vec3 outward, uint32_t color, Mat mat, Vec2 uv0, Vec2 uv1, Vec2 uv2);

  /** Applies yaw then translation to vertices [first, end). */
  void transform(size_t first, const Mat4& m);
};

}
