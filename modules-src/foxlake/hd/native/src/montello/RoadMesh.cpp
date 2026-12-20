#include "montello/RoadMesh.h"

#include <algorithm>
#include <cmath>

#include "world/Spline.h"

namespace fp {

namespace {

struct Look {
  Mat mat;
  float lift;
  float marking;  // vertex alpha: 1 = lined highway, 0 = none
};

Look lookOf(RoadKind k) {
  switch (k) {
    case RoadKind::Highway: return {MatAsphalt, 0.06f, 1.0f};
    case RoadKind::Street: return {MatAsphalt, 0.05f, 0.0f};
    case RoadKind::Lane: return {MatJunction, 0.045f, 0.0f};
    case RoadKind::Gravel: return {MatGravel, 0.04f, 0.0f};
    case RoadKind::Walk: return {MatConcrete, 0.14f, 0.0f};
    case RoadKind::Trail: return {MatDirt, 0.035f, 0.0f};
  }
  return {MatAsphalt, 0.05f, 0.0f};
}

}

bool roadAtLod(const MRoad& road, int lod) {
  if (lod < 2) return true;
  return road.kind == RoadKind::Highway || road.kind == RoadKind::Street || road.kind == RoadKind::Gravel;
}

void buildRoad(const MontelloMap& map, const MRoad& whole, int index, int lod, Mesh& out, size_t firstPoint, size_t lastPoint) {
  if (!roadAtLod(whole, lod) || whole.points.size() < 2) return;
  lastPoint = std::min(lastPoint, whole.points.size() - 1);
  if (firstPoint >= lastPoint) return;
  const bool capStart = firstPoint == 0, capEnd = lastPoint == whole.points.size() - 1;
  MRoad road{whole.kind, whole.width, std::vector<Vec3>(whole.points.begin() + long(firstPoint), whole.points.begin() + long(lastPoint) + 1)};
  const Look look = lookOf(road.kind);
  // Arc length along the packed points, for heights.
  std::vector<float> along(road.points.size(), 0);
  for (size_t k = 1; k < road.points.size(); ++k) {
    const Vec3 d = road.points[k] - road.points[k - 1];
    along[k] = along[k - 1] + std::sqrt(d.x * d.x + d.z * d.z);
  }
  const float total = along.back();
  if (total < 0.5f) return;
  CatmullRom spline;
  spline.points.reserve(road.points.size());
  for (const Vec3& p : road.points) {
    const Vec2 q{p.x, p.z};
    if (spline.points.empty() || length(q - spline.points.back()) > 0.05f) spline.points.push_back(q);
  }
  if (spline.points.size() < 2) return;
  const float step = lod == 0 ? 2.0f : lod == 1 ? 4.0f : 10.0f;
  const std::vector<PathSample> path = sampleSpline(spline, step);
  if (path.size() < 2) return;
  const float splineLen = path.back().s;
  size_t seg = 0;
  auto heightAt = [&](float s) {
    const float d = s * total / std::max(splineLen, 1e-3f);
    while (seg + 1 < along.size() - 1 && along[seg + 1] < d) ++seg;
    while (seg > 0 && along[seg] > d) --seg;
    const float t = saturate((d - along[seg]) / std::max(1e-4f, along[seg + 1] - along[seg]));
    return road.points[seg].y + (road.points[seg + 1].y - road.points[seg].y) * t;
  };
  const float half = road.width * 0.5f;
  const float lift = look.lift + float(index % 5) * 0.002f;
  // Lane-marking space: the shader paints the edge lines at |across| = 4.55, so the lateral coordinate is scaled to put
  // them 0.25 m inside this road's edges.
  const float across = look.marking > 0 ? 4.55f / std::max(1.0f, half - 0.25f) : 1.0f;
  const uint32_t color = packColor({1, 1, 1}, look.marking);
  const Vec3 up{0, 1, 0};
  std::vector<float> ys(path.size());
  std::vector<bool> bridge(path.size());
  for (size_t k = 0; k < path.size(); ++k) {
    ys[k] = heightAt(path[k].s) + lift;
    bridge[k] = ys[k] - map.groundAt(path[k].p.x, path[k].p.y) > 1.6f;
  }
  const uint32_t first = uint32_t(out.vertices.size());
  for (size_t k = 0; k < path.size(); ++k) {
    const Vec2 n{-path[k].t.y, path[k].t.x};
    const Vec2 l = path[k].p + n * half, r = path[k].p - n * half;
    out.vertex({l.x, ys[k], l.y}, up, {path[k].s, half * across}, color, look.mat);
    out.vertex({r.x, ys[k], r.y}, up, {path[k].s, -half * across}, color, look.mat);
  }
  for (uint32_t k = 0; k + 1 < uint32_t(path.size()); ++k) {
    const uint32_t a = first + k * 2;
    // Left of travel is +n; with z south that winds counter-clockwise from above in this order.
    const Vertex& A = out.vertices[a];
    const Vertex& B = out.vertices[a + 1];
    const Vertex& C = out.vertices[a + 2];
    const Vec3 pa{A.px, A.py, A.pz}, pb{B.px, B.py, B.pz}, pc{C.px, C.py, C.pz};
    if (cross(pb - pa, pc - pa).y >= 0) { out.tri(a, a + 1, a + 2); out.tri(a + 2, a + 1, a + 3); }
    else { out.tri(a, a + 2, a + 1); out.tri(a + 2, a + 3, a + 1); }
  }
  // Walks: curb faces down to the ground.
  if (road.kind == RoadKind::Walk && lod < 2) {
    for (int side : {1, -1}) {
      for (size_t k = 0; k + 1 < path.size(); ++k) {
        const Vec2 n0{-path[k].t.y, path[k].t.x}, n1{-path[k + 1].t.y, path[k + 1].t.x};
        const Vec2 a = path[k].p + n0 * (half * float(side)), b = path[k + 1].p + n1 * (half * float(side));
        const Vec3 outward = normalize(Vec3{n0.x * float(side), 0, n0.y * float(side)});
        out.addQuadFacing({a.x, ys[k], a.y}, {b.x, ys[k + 1], b.y}, {b.x, ys[k + 1] - 0.3f, b.y}, {a.x, ys[k] - 0.3f, a.y}, outward,
                          packColor({1, 1, 1}), MatCurb, {path[k].s, 0}, {path[k + 1].s, 0}, {path[k + 1].s, 0.3f}, {path[k].s, 0.3f});
      }
    }
  }
  // Bridges: deck edges and railings where the road stands clear of the ground.
  if (lod < 2) {
    for (size_t k = 0; k + 1 < path.size(); ++k) {
      if (!bridge[k] && !bridge[k + 1]) continue;
      const Vec2 n0{-path[k].t.y, path[k].t.x}, n1{-path[k + 1].t.y, path[k + 1].t.x};
      for (int side : {1, -1}) {
        const Vec2 a = path[k].p + n0 * ((half + 0.3f) * float(side)), b = path[k + 1].p + n1 * ((half + 0.3f) * float(side));
        const Vec3 outward = normalize(Vec3{n0.x * float(side), 0, n0.y * float(side)});
        const uint32_t stone = packColor({0.78f, 0.76f, 0.72f});
        out.addQuadFacing({a.x, ys[k] + 0.25f, a.y}, {b.x, ys[k + 1] + 0.25f, b.y}, {b.x, ys[k + 1] - 0.9f, b.y}, {a.x, ys[k] - 0.9f, a.y}, outward,
                          stone, MatConcrete, {path[k].s, 0}, {path[k + 1].s, 0}, {path[k + 1].s, 1.15f}, {path[k].s, 1.15f});
        if (lod == 0) {
          const Vec3 mid{(a.x + b.x) * 0.5f, (ys[k] + ys[k + 1]) * 0.5f + 0.95f, (a.y + b.y) * 0.5f};
          const float yaw = std::atan2(-(b.y - a.y), b.x - a.x);
          out.addBox(mid, {length(b - a) * 0.5f + 0.02f, 0.05f, 0.05f}, yaw, packColor({0.55f, 0.57f, 0.6f}), MatMetal);
          out.addBox({a.x, ys[k] + 0.6f, a.y}, {0.06f, 0.4f, 0.06f}, yaw, packColor({0.55f, 0.57f, 0.6f}), MatMetal);
        }
      }
      // Deck underside.
      const Vec2 l0 = path[k].p + n0 * (half + 0.3f), r0 = path[k].p - n0 * (half + 0.3f);
      const Vec2 l1 = path[k + 1].p + n1 * (half + 0.3f), r1 = path[k + 1].p - n1 * (half + 0.3f);
      out.addQuadFacing({l0.x, ys[k] - 0.9f, l0.y}, {r0.x, ys[k] - 0.9f, r0.y}, {r1.x, ys[k + 1] - 0.9f, r1.y}, {l1.x, ys[k + 1] - 0.9f, l1.y}, {0, -1, 0},
                        packColor({0.6f, 0.6f, 0.58f}), MatConcrete, {0, 0}, {1, 0}, {1, 1}, {0, 1});
    }
  }
  // Rounded ends close junctions and dead ends.
  if (road.kind != RoadKind::Walk && road.kind != RoadKind::Trail) {
    const int segs = lod == 0 ? 8 : 4;
    for (int end : {0, 1}) {
      if (end ? !capEnd : !capStart) continue;
      const PathSample& p = end ? path.back() : path.front();
      const float y = end ? ys.back() : ys.front();
      const Vec2 dir = end ? p.t : -p.t;
      const Vec2 n{-dir.y, dir.x};
      const uint32_t c = out.vertex({p.p.x, y - 0.002f, p.p.y}, up, {p.s, 0}, color, look.mat);
      uint32_t prev = 0;
      for (int i = 0; i <= segs; ++i) {
        const float a = kPi * float(i) / float(segs);
        const Vec2 q = p.p + n * (std::cos(a) * half) + dir * (std::sin(a) * half);
        const uint32_t v = out.vertex({q.x, y - 0.002f, q.y}, up, {p.s, std::cos(a) * half * across}, color, look.mat);
        if (i > 0) {
          const Vertex& A = out.vertices[c];
          const Vertex& B = out.vertices[prev];
          const Vertex& C = out.vertices[v];
          if (cross(Vec3{B.px - A.px, 0, B.pz - A.pz}, Vec3{C.px - A.px, 0, C.pz - A.pz}).y >= 0) out.tri(c, prev, v);
          else out.tri(c, v, prev);
        }
        prev = v;
      }
    }
  }
}

}
