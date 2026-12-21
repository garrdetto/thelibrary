#include "world/MeshBuilder.h"

#include <map>

#include "core/Noise.h"

namespace fp {

uint32_t packColor(Vec3 rgb, float a) {
  auto b = [](float v) { return uint32_t(clamp(v, 0.0f, 1.0f) * 255.0f + 0.5f); };
  return b(rgb.x) | (b(rgb.y) << 8) | (b(rgb.z) << 16) | (b(a) << 24);
}

Vec3 srgbToLinear(Vec3 c) {
  auto f = [](float v) { return v <= 0.04045f ? v / 12.92f : std::pow((v + 0.055f) / 1.055f, 2.4f); };
  return {f(c.x), f(c.y), f(c.z)};
}

void Mesh::append(const Mesh& other) {
  const uint32_t base = uint32_t(vertices.size());
  vertices.insert(vertices.end(), other.vertices.begin(), other.vertices.end());
  indices.reserve(indices.size() + other.indices.size());
  for (uint32_t i : other.indices) indices.push_back(base + i);
}

Aabb Mesh::bounds() const {
  Aabb box;
  for (const Vertex& v : vertices) box.add({v.px, v.py, v.pz});
  return box;
}

uint32_t Mesh::vertex(Vec3 p, Vec3 n, Vec2 uv, uint32_t color, Mat mat) {
  vertices.push_back({p.x, p.y, p.z, n.x, n.y, n.z, uv.x, uv.y, color, uint32_t(mat)});
  return uint32_t(vertices.size() - 1);
}

void Mesh::addQuad(Vec3 p0, Vec3 p1, Vec3 p2, Vec3 p3, uint32_t color, Mat mat, float uvScale) {
  const Vec3 n = normalize(cross(p1 - p0, p3 - p0));
  const float w = length(p1 - p0) * uvScale, h = length(p3 - p0) * uvScale;
  const uint32_t a = vertex(p0, n, {0, 0}, color, mat);
  const uint32_t b = vertex(p1, n, {w, 0}, color, mat);
  const uint32_t c = vertex(p2, n, {w, h}, color, mat);
  const uint32_t d = vertex(p3, n, {0, h}, color, mat);
  quad(a, b, c, d);
}

void Mesh::addQuadFacing(Vec3 p0, Vec3 p1, Vec3 p2, Vec3 p3, Vec3 outward, uint32_t color, Mat mat, Vec2 uv0, Vec2 uv1, Vec2 uv2, Vec2 uv3) {
  Vec3 n = cross(p1 - p0, p2 - p0);
  if (dot(n, n) < 1e-12f) n = cross(p2 - p0, p3 - p0);
  n = normalize(n);
  const bool flip = dot(n, outward) < 0;
  if (flip) n = -n;
  const uint32_t a = vertex(p0, n, uv0, color, mat), b = vertex(p1, n, uv1, color, mat);
  const uint32_t c = vertex(p2, n, uv2, color, mat), d = vertex(p3, n, uv3, color, mat);
  if (flip) quad(a, d, c, b);
  else quad(a, b, c, d);
}

void Mesh::addTriFacing(Vec3 p0, Vec3 p1, Vec3 p2, Vec3 outward, uint32_t color, Mat mat, Vec2 uv0, Vec2 uv1, Vec2 uv2) {
  Vec3 n = normalize(cross(p1 - p0, p2 - p0));
  const bool flip = dot(n, outward) < 0;
  if (flip) n = -n;
  const uint32_t a = vertex(p0, n, uv0, color, mat), b = vertex(p1, n, uv1, color, mat), c = vertex(p2, n, uv2, color, mat);
  if (flip) tri(a, c, b);
  else tri(a, b, c);
}

void Mesh::addBox(Vec3 c, Vec3 h, float yaw, uint32_t color, Mat mat, bool bottom) {
  const float cs = std::cos(yaw), sn = std::sin(yaw);
  const Vec3 ax{cs, 0, -sn}, az{sn, 0, cs}, ay{0, 1, 0};
  auto corner = [&](float sx, float sy, float sz) { return c + ax * (h.x * sx) + ay * (h.y * sy) + az * (h.z * sz); };
  struct Face { Vec3 n; float s[4][3]; };
  const Face faces[6] = {
    {ax, {{1, -1, 1}, {1, -1, -1}, {1, 1, -1}, {1, 1, 1}}},
    {-ax, {{-1, -1, -1}, {-1, -1, 1}, {-1, 1, 1}, {-1, 1, -1}}},
    {az, {{-1, -1, 1}, {1, -1, 1}, {1, 1, 1}, {-1, 1, 1}}},
    {-az, {{1, -1, -1}, {-1, -1, -1}, {-1, 1, -1}, {1, 1, -1}}},
    {ay, {{-1, 1, 1}, {1, 1, 1}, {1, 1, -1}, {-1, 1, -1}}},
    {-ay, {{-1, -1, -1}, {1, -1, -1}, {1, -1, 1}, {-1, -1, 1}}},
  };
  for (int f = 0; f < (bottom ? 6 : 5); ++f) {
    const Face& face = faces[f];
    uint32_t idx[4];
    for (int k = 0; k < 4; ++k) {
      const Vec3 p = corner(face.s[k][0], face.s[k][1], face.s[k][2]);
      // World-planar UVs: walls use (horizontal along the face, height), tops use (x, z).
      Vec2 uv;
      if (f >= 4) uv = {p.x, p.z};
      else {
        const Vec3 t = cross(ay, face.n);
        uv = {dot(p, t), p.y};
      }
      idx[k] = vertex(p, face.n, uv, color, mat);
    }
    quad(idx[0], idx[1], idx[2], idx[3]);
  }
}

void Mesh::addSlab(Vec2 origin, Vec2 along, float length, float width, float y0, float y1, uint32_t color, Mat mat) {
  const Vec2 a = normalize(along);
  const Vec2 mid = origin + a * (length * 0.5f) + perpLeft(a) * (width * 0.5f);
  addBox({mid.x, (y0 + y1) * 0.5f, mid.y}, {length * 0.5f, (y1 - y0) * 0.5f, width * 0.5f}, std::atan2(-a.y, a.x), color, mat);
}

void Mesh::addCylinder(Vec3 base, float r0, float r1, float height, int sides, uint32_t color, Mat mat, bool cap) {
  const uint32_t first = uint32_t(vertices.size());
  const float slope = (r0 - r1) / height;
  for (int i = 0; i <= sides; ++i) {
    const float a = 2 * kPi * i / sides;
    const Vec3 d{std::cos(a), 0, std::sin(a)};
    const Vec3 n = normalize(Vec3{d.x, slope, d.z});
    vertex(base + d * r0, n, {float(i) / sides * 2 * kPi * r0, 0}, color, mat);
    vertex(base + d * r1 + Vec3{0, height, 0}, n, {float(i) / sides * 2 * kPi * r0, height}, color, mat);
  }
  for (int i = 0; i < sides; ++i) {
    const uint32_t a = first + i * 2;
    quad(a, a + 1, a + 3, a + 2);
  }
  if (cap && r1 > 0) {
    const uint32_t centre = vertex(base + Vec3{0, height, 0}, {0, 1, 0}, {base.x, base.z}, color, mat);
    const uint32_t ring = uint32_t(vertices.size());
    for (int i = 0; i < sides; ++i) {
      const float a = 2 * kPi * i / sides;
      const Vec3 p = base + Vec3{std::cos(a) * r1, height, std::sin(a) * r1};
      vertex(p, {0, 1, 0}, {p.x, p.z}, color, mat);
    }
    for (int i = 0; i < sides; ++i) tri(centre, ring + (i + 1) % sides, ring + i);
  }
}

void Mesh::addCone(Vec3 base, float radius, float height, int sides, uint32_t color, Mat mat) {
  const float slope = radius / height;
  const uint32_t first = uint32_t(vertices.size());
  for (int i = 0; i <= sides; ++i) {
    const float a = 2 * kPi * (i + 0.5f) / sides;
    const Vec3 d{std::cos(a), 0, std::sin(a)};
    const Vec3 n = normalize(Vec3{d.x, slope, d.z});
    vertex(base + d * radius, n, {float(i) / sides * radius * 6, 0}, color, mat);
    vertex(base + Vec3{0, height, 0}, n, {float(i) / sides * radius * 6, height}, color, mat);
  }
  for (int i = 0; i < sides; ++i) {
    const uint32_t a = first + i * 2;
    tri(a, a + 1, a + 2);
  }
  const uint32_t centre = vertex(base, {0, -1, 0}, {0, 0}, color, mat);
  const uint32_t ring = uint32_t(vertices.size());
  for (int i = 0; i < sides; ++i) {
    const float a = 2 * kPi * (i + 0.5f) / sides;
    vertex(base + Vec3{std::cos(a), 0, std::sin(a)} * radius, {0, -1, 0}, {0, 0}, color, mat);
  }
  for (int i = 0; i < sides; ++i) tri(centre, ring + i, ring + (i + 1) % sides);
}

void Mesh::addBlob(Vec3 center, Vec3 radius, int level, float rough, uint32_t seed, uint32_t color, Mat mat) {
  const float t = (1.0f + std::sqrt(5.0f)) / 2.0f;
  std::vector<Vec3> pts = {{-1, t, 0}, {1, t, 0}, {-1, -t, 0}, {1, -t, 0}, {0, -1, t}, {0, 1, t}, {0, -1, -t}, {0, 1, -t}, {t, 0, -1}, {t, 0, 1}, {-t, 0, -1}, {-t, 0, 1}};
  for (Vec3& p : pts) p = normalize(p);
  std::vector<uint32_t> faces = {0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1};
  for (int l = 0; l < level; ++l) {
    std::map<uint64_t, uint32_t> mids;
    auto mid = [&](uint32_t a, uint32_t b) {
      const uint64_t key = a < b ? (uint64_t(a) << 32 | b) : (uint64_t(b) << 32 | a);
      auto it = mids.find(key);
      if (it != mids.end()) return it->second;
      pts.push_back(normalize(pts[a] + pts[b]));
      return mids[key] = uint32_t(pts.size() - 1);
    };
    std::vector<uint32_t> next;
    for (size_t i = 0; i < faces.size(); i += 3) {
      const uint32_t a = faces[i], b = faces[i + 1], c = faces[i + 2];
      const uint32_t ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.insert(next.end(), {a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca});
    }
    faces.swap(next);
  }
  const uint32_t base = uint32_t(vertices.size());
  std::vector<Vec3> pos(pts.size());
  for (size_t i = 0; i < pts.size(); ++i) {
    const Vec3 d = pts[i];
    const float n = gradientNoise(d.x * 2.1f + d.y * 0.7f + float(seed % 97), d.z * 2.1f - d.y * 1.3f, seed);
    pos[i] = center + Vec3{d.x * radius.x, d.y * radius.y, d.z * radius.z} * (1.0f + rough * n);
  }
  std::vector<Vec3> nrm(pts.size(), Vec3{0, 0, 0});
  for (size_t i = 0; i < faces.size(); i += 3) {
    const Vec3 fn = cross(pos[faces[i + 1]] - pos[faces[i]], pos[faces[i + 2]] - pos[faces[i]]);
    for (int k = 0; k < 3; ++k) nrm[faces[i + k]] += fn;
  }
  for (size_t i = 0; i < pts.size(); ++i) {
    // Foliage normals lean outward from the crown's centre so the canopy shades as a mass, not as facets.
    const Vec3 n = normalize(normalize(nrm[i]) * 0.5f + pts[i] * 0.5f);
    vertex(pos[i], n, {pos[i].x + pos[i].y * 0.5f, pos[i].z + pos[i].y * 0.5f}, color, mat);
  }
  for (size_t i = 0; i < faces.size(); i += 3) tri(base + faces[i], base + faces[i + 2], base + faces[i + 1]);
}

void Mesh::transform(size_t first, const Mat4& m) {
  for (size_t i = first; i < vertices.size(); ++i) {
    Vertex& v = vertices[i];
    const Vec3 p = m.point({v.px, v.py, v.pz});
    const Vec3 n = normalize(m.dir({v.nx, v.ny, v.nz}));
    v.px = p.x; v.py = p.y; v.pz = p.z;
    v.nx = n.x; v.ny = n.y; v.nz = n.z;
  }
}

}
