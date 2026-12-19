#include "world/Roads.h"

#include <algorithm>
#include <functional>

namespace fp {

namespace {

constexpr float kRoadTop = 0.020f;
constexpr float kFilletTop = 0.018f;
constexpr float kPaintLift = 0.004f;
constexpr float kMaxBankDeg = 1.25f;

Vec2 perp(Vec2 d) { return {-d.y, d.x}; }

float wrapAngle(float a) {
  while (a > kPi) a -= 2 * kPi;
  while (a <= -kPi) a += 2 * kPi;
  return a;
}

bool segmentIntersect(Vec2 a, Vec2 b, Vec2 c, Vec2 d, float& t, float& u) {
  const Vec2 r = b - a, s = d - c;
  const float den = cross(r, s);
  if (std::fabs(den) < 1e-9f) return false;
  t = cross(c - a, s) / den;
  u = cross(c - a, r) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

bool lineIntersect(Vec2 p, Vec2 d, Vec2 q, Vec2 e, Vec2& out) {
  const float den = cross(d, e);
  if (std::fabs(den) < 1e-6f) return false;
  const float a = cross(q - p, e) / den;
  out = p + d * a;
  return true;
}

bool pointInPolygon(const std::vector<Vec2>& poly, Vec2 p) {
  bool inside = false;
  for (size_t i = 0, j = poly.size() - 1; i < poly.size(); j = i++) {
    const Vec2 a = poly[i], b = poly[j];
    if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** How far a ray from p along n runs inside an axis-aligned rectangle (0 if p is outside). */
float exitDistance(const RectXZ& r, Vec2 p, Vec2 n) {
  if (!r.contains(p.x, p.y, 0.001f)) return 0;
  float t = 1e9f;
  if (std::fabs(n.x) > 1e-4f) t = std::min(t, ((n.x > 0 ? r.x1() : r.x0()) - p.x) / n.x);
  if (std::fabs(n.y) > 1e-4f) t = std::min(t, ((n.y > 0 ? r.z1() : r.z0()) - p.y) / n.y);
  return std::max(0.0f, t);
}

void subtractIntervals(std::vector<std::pair<float, float>>& keep, const std::vector<std::pair<float, float>>& cuts) {
  for (const auto& [c0, c1] : cuts) {
    std::vector<std::pair<float, float>> next;
    for (const auto& [s0, s1] : keep) {
      if (c1 <= s0 || c0 >= s1) { next.push_back({s0, s1}); continue; }
      if (c0 > s0) next.push_back({s0, c0});
      if (c1 < s1) next.push_back({c1, s1});
    }
    keep.swap(next);
  }
  keep.erase(std::remove_if(keep.begin(), keep.end(), [](auto& iv) { return iv.second - iv.first < 0.05f; }), keep.end());
}

bool inside(const std::vector<std::pair<float, float>>& ivs, float s) {
  for (const auto& [a, b] : ivs) if (s >= a && s <= b) return true;
  return false;
}

}

void RoadNetwork::build(const WorldPack& pack) {
  roads_.clear();
  junctions_.clear();
  fillets_.clear();
  stopSigns.clear();

  // Straight streets: one centreline per street line, overlapping rectangles merged.
  struct Line { bool alongX; float c, w, a0, a1; bool major; };
  std::vector<Line> lines;
  for (const PackRoad& r : pack.roads) {
    const bool alongX = r.rect.sx >= r.rect.sz;
    lines.push_back({alongX, alongX ? r.rect.cz : r.rect.cx, alongX ? r.rect.sz : r.rect.sx,
      alongX ? r.rect.x0() : r.rect.z0(), alongX ? r.rect.x1() : r.rect.z1(), r.major});
  }
  std::sort(lines.begin(), lines.end(), [](const Line& a, const Line& b) {
    if (a.alongX != b.alongX) return a.alongX < b.alongX;
    if (std::fabs(a.c - b.c) > 0.01f) return a.c < b.c;
    if (std::fabs(a.w - b.w) > 0.01f) return a.w < b.w;
    return a.a0 < b.a0;
  });
  std::vector<Line> merged;
  for (const Line& l : lines) {
    if (!merged.empty()) {
      Line& m = merged.back();
      if (m.alongX == l.alongX && std::fabs(m.c - l.c) < 0.01f && std::fabs(m.w - l.w) < 0.01f && l.a0 <= m.a1 + 0.01f) {
        m.a1 = std::max(m.a1, l.a1);
        m.major = m.major || l.major;
        continue;
      }
    }
    merged.push_back(l);
  }
  for (const Line& l : merged) {
    RoadDef road;
    const Vec2 a = l.alongX ? Vec2{l.a0, l.c} : Vec2{l.c, l.a0};
    const Vec2 b = l.alongX ? Vec2{l.a1, l.c} : Vec2{l.c, l.a1};
    road.path = sampleLine(a, b, 4.0f);
    road.half = l.w * 0.5f;
    road.major = l.major;
    roads_.push_back(std::move(road));
  }

  // Curved streets: chain the layout's polylines end to end, then fit one Catmull-Rom spline per chain.
  std::vector<std::vector<Vec2>> chains;
  std::vector<float> widths;
  for (const PackCurve& c : pack.curves) { chains.push_back(c.points); widths.push_back(c.width); }
  bool joined = true;
  while (joined) {
    joined = false;
    for (size_t i = 0; i < chains.size() && !joined; ++i)
      for (size_t j = 0; j < chains.size() && !joined; ++j) {
        if (i == j) continue;
        std::vector<Vec2>& a = chains[i];
        std::vector<Vec2>& b = chains[j];
        const float eps = 0.6f;
        if (length(a.back() - b.front()) < eps) { a.insert(a.end(), b.begin() + 1, b.end()); }
        else if (length(a.back() - b.back()) < eps) { a.insert(a.end(), b.rbegin() + 1, b.rend()); }
        else continue;
        chains.erase(chains.begin() + long(j));
        widths.erase(widths.begin() + long(j));
        joined = true;
      }
  }
  for (size_t i = 0; i < chains.size(); ++i) {
    CatmullRom spline;
    spline.points = fitControlPoints(chains[i], 10.0f);
    if (spline.points.size() < 2) continue;
    RoadDef road;
    road.path = sampleSpline(spline, 1.0f);
    road.half = widths[i] * 0.5f;
    road.curved = true;
    roads_.push_back(std::move(road));
  }

  cuts_.assign(roads_.size(), {});
  unmarked_.assign(roads_.size(), {});
  junctionS_.assign(roads_.size(), {});
  index();
  findJunctions();
  makeFillets();
}

void RoadNetwork::index() {
  grid_.assign(size_t(gridW_) * gridW_, {});
  for (int r = 0; r < int(roads_.size()); ++r) {
    const RoadDef& road = roads_[r];
    for (int i = 0; i + 1 < int(road.path.size()); ++i) {
      const Vec2 a = road.path[i].p, b = road.path[i + 1].p;
      const float pad = road.half + 1.0f;
      const int x0 = int(std::floor((std::min(a.x, b.x) - pad - origin_.x) / cell_));
      const int x1 = int(std::floor((std::max(a.x, b.x) + pad - origin_.x) / cell_));
      const int z0 = int(std::floor((std::min(a.y, b.y) - pad - origin_.y) / cell_));
      const int z1 = int(std::floor((std::max(a.y, b.y) + pad - origin_.y) / cell_));
      for (int z = std::max(0, z0); z <= std::min(gridW_ - 1, z1); ++z)
        for (int x = std::max(0, x0); x <= std::min(gridW_ - 1, x1); ++x) grid_[size_t(z) * gridW_ + x].push_back({r, i});
    }
  }
}

template <typename Fn>
void RoadNetwork::nearSegments(Vec2 p, float radius, Fn&& fn) const {
  const int x0 = int(std::floor((p.x - radius - origin_.x) / cell_)), x1 = int(std::floor((p.x + radius - origin_.x) / cell_));
  const int z0 = int(std::floor((p.y - radius - origin_.y) / cell_)), z1 = int(std::floor((p.y + radius - origin_.y) / cell_));
  for (int z = std::max(0, z0); z <= std::min(gridW_ - 1, z1); ++z)
    for (int x = std::max(0, x0); x <= std::min(gridW_ - 1, x1); ++x)
      for (const Segment& seg : grid_[size_t(z) * gridW_ + x]) fn(seg);
}

void RoadNetwork::findJunctions() {
  auto project = [&](int r, Vec2 p, float& sOut, float& distOut) {
    distOut = 1e9f;
    const RoadDef& road = roads_[r];
    for (int i = 0; i + 1 < int(road.path.size()); ++i) {
      const Vec2 a = road.path[i].p, b = road.path[i + 1].p;
      const Vec2 ab = b - a;
      const float t = clamp(dot(p - a, ab) / std::max(1e-9f, dot(ab, ab)), 0.0f, 1.0f);
      const float d = length(p - (a + ab * t));
      if (d < distOut) { distOut = d; sOut = lerp(road.path[i].s, road.path[i + 1].s, t); }
    }
  };
  auto addJunction = [&](int a, float sA, int b, float sB, Vec2 p) {
    for (const JunctionDef& j : junctions_)
      if (((j.a == a && j.b == b) || (j.a == b && j.b == a)) && length(j.p - p) < 3.0f) return;
    JunctionDef j;
    j.p = p;
    j.a = a; j.b = b; j.sA = sA; j.sB = sB;
    junctions_.push_back(j);
  };

  const int n = int(roads_.size());
  for (int a = 0; a < n; ++a)
    for (int b = a + 1; b < n; ++b) {
      const RoadDef& ra = roads_[a];
      const RoadDef& rb = roads_[b];
      // Centreline crossings (bounding boxes first).
      Aabb boxA, boxB;
      for (const PathSample& s : ra.path) boxA.add({s.p.x, 0, s.p.y});
      for (const PathSample& s : rb.path) boxB.add({s.p.x, 0, s.p.y});
      const float pad = ra.half + rb.half + 1;
      if (boxA.min.x > boxB.max.x + pad || boxB.min.x > boxA.max.x + pad || boxA.min.z > boxB.max.z + pad || boxB.min.z > boxA.max.z + pad) continue;
      for (int i = 0; i + 1 < int(ra.path.size()); ++i)
        for (int k = 0; k + 1 < int(rb.path.size()); ++k) {
          float t, u;
          if (!segmentIntersect(ra.path[i].p, ra.path[i + 1].p, rb.path[k].p, rb.path[k + 1].p, t, u)) continue;
          const Vec2 p = lerp(ra.path[i].p, ra.path[i + 1].p, t);
          addJunction(a, lerp(ra.path[i].s, ra.path[i + 1].s, t), b, lerp(rb.path[k].s, rb.path[k + 1].s, u), p);
        }
      // A street that ends on another street's surface.
      for (int pass = 0; pass < 2; ++pass) {
        const int x = pass == 0 ? a : b, y = pass == 0 ? b : a;
        for (int end = 0; end < 2; ++end) {
          const PathSample& e = end == 0 ? roads_[x].path.front() : roads_[x].path.back();
          float s, d;
          project(y, e.p, s, d);
          if (d > roads_[y].half + 0.6f) continue;
          const float sy = s;
          const Vec2 p = pathAt(roads_[y].path, sy).p;
          if (pass == 0) addJunction(x, e.s, y, sy, p);
          else addJunction(y, sy, x, e.s, p);
        }
      }
    }

  for (JunctionDef& j : junctions_) {
    const RoadDef& ra = roads_[j.a];
    const RoadDef& rb = roads_[j.b];
    const PathSample pa = pathAt(ra.path, j.sA), pb = pathAt(rb.path, j.sB);
    const float sinT = std::max(0.2f, std::fabs(cross(pa.t, pb.t)));
    auto armsOf = [&](int r, float s, Vec2 t, float otherHalf, std::vector<ArmDef>& out) {
      const RoadDef& road = roads_[r];
      const float need = otherHalf / sinT + 0.5f;
      int count = 0;
      if (road.length() - s > need) { out.push_back({r, s, +1, t, road.half, road.length() - s}); ++count; }
      if (s > need) { out.push_back({r, s, -1, -t, road.half, s}); ++count; }
      return count;
    };
    std::vector<ArmDef> armsA, armsB;
    const int na = armsOf(j.a, j.sA, pa.t, rb.half, armsA);
    const int nb = armsOf(j.b, j.sB, pb.t, ra.half, armsB);
    auto score = [&](int n_, const RoadDef& r) { return n_ * 100.0f + (r.major ? 20.0f : 0.0f) + (r.curved ? 10.0f : 0.0f) + r.length() * 0.001f; };
    j.through = score(na, ra) >= score(nb, rb) ? j.a : j.b;
    j.arms = armsA;
    j.arms.insert(j.arms.end(), armsB.begin(), armsB.end());

    const int other = j.through == j.a ? j.b : j.a;
    const float sT = j.through == j.a ? j.sA : j.sB, sO = j.through == j.a ? j.sB : j.sA;
    const float spanO = roads_[j.through].half / sinT, spanT = roads_[other].half / sinT;
    cuts_[other].push_back({sO - spanO, sO + spanO});
    unmarked_[other].push_back({sO - spanO - 4.5f, sO + spanO + 4.5f});
    unmarked_[j.through].push_back({sT - spanT - 4.5f, sT + spanT + 4.5f});
    junctionS_[j.a].push_back(j.sA);
    junctionS_[j.b].push_back(j.sB);
  }
}

void RoadNetwork::makeFillets() {
  filletGrid_.assign(size_t(gridW_) * gridW_, {});
  for (const JunctionDef& j : junctions_) {
    std::vector<ArmDef> arms = j.arms;
    if (arms.size() < 2) continue;
    std::sort(arms.begin(), arms.end(), [](const ArmDef& a, const ArmDef& b) { return std::atan2(a.d.y, a.d.x) < std::atan2(b.d.y, b.d.x); });
    for (size_t i = 0; i < arms.size(); ++i) {
      const ArmDef& A = arms[i];
      const ArmDef& B = arms[(i + 1) % arms.size()];
      float gap = std::atan2(B.d.y, B.d.x) - std::atan2(A.d.y, A.d.x);
      if (gap <= 0) gap += 2 * kPi;
      if (gap < 0.25f || gap > kPi - 0.17f) continue;
      const Vec2 pa = j.p + perp(A.d) * A.half, pb = j.p - perp(B.d) * B.half;
      Vec2 q;
      if (!lineIntersect(pa, A.d, pb, B.d, q)) continue;
      const bool bothMajor = roads_[A.road].major && roads_[B.road].major;
      float r = bothMajor ? 5.0f : 4.5f;
      const float tanHalf = std::tan(gap * 0.5f);
      float t = r / tanHalf;
      const float qa = dot(q - j.p, A.d), qb = dot(q - j.p, B.d);
      const float room = std::min(A.reach - qa, B.reach - qb) - 1.0f;
      if (t > room) { t = std::max(0.0f, room); r = t * tanHalf; }
      if (r < 0.75f) continue;
      FilletDef f;
      f.q = q; f.da = A.d; f.db = B.d; f.r = r;
      f.ta = q + A.d * t;
      f.tb = q + B.d * t;
      f.c = q + normalize(A.d + B.d) * (r / std::sin(gap * 0.5f));
      const float a0 = std::atan2(f.ta.y - f.c.y, f.ta.x - f.c.x);
      const float a1 = std::atan2(f.tb.y - f.c.y, f.tb.x - f.c.x);
      const float sweep = wrapAngle(a1 - a0);
      const int steps = std::max(6, int(std::ceil(std::fabs(sweep) * r / 0.4f)));
      for (int k = 0; k <= steps; ++k) {
        const float a = a0 + sweep * float(k) / steps;
        f.arc.push_back(f.c + Vec2{std::cos(a), std::sin(a)} * r);
      }
      f.arc.front() = f.ta;
      f.arc.back() = f.tb;
      const int id = int(fillets_.size());
      fillets_.push_back(std::move(f));
      const FilletDef& ref = fillets_.back();
      Aabb box;
      box.add({ref.q.x, 0, ref.q.y});
      for (Vec2 p : ref.arc) box.add({p.x, 0, p.y});
      for (int z = std::max(0, int((box.min.z - 1 - origin_.y) / cell_)); z <= std::min(gridW_ - 1, int((box.max.z + 1 - origin_.y) / cell_)); ++z)
        for (int x = std::max(0, int((box.min.x - 1 - origin_.x) / cell_)); x <= std::min(gridW_ - 1, int((box.max.x + 1 - origin_.x) / cell_)); ++x)
          filletGrid_[size_t(z) * gridW_ + x].push_back(id);
    }
    // Stop signs on the approaches of the street that yields, at three- and four-way junctions.
    if (arms.size() >= 3)
      for (const ArmDef& arm : arms) {
        if (arm.road == j.through && roads_[j.through].major) continue;
        if (arm.road == j.through && arms.size() == 3) continue;
        const float otherHalf = arm.road == j.a ? roads_[j.b].half : roads_[j.a].half;
        const Vec2 at = j.p + arm.d * (otherHalf + 5.2f) - perp(arm.d) * (arm.half + 1.1f);
        stopSigns.push_back({at, std::atan2(arm.d.x, arm.d.y)});
      }
  }
}

bool RoadNetwork::inFillet(const FilletDef& f, Vec2 p) const {
  std::vector<Vec2> poly;
  poly.reserve(f.arc.size() + 1);
  poly.push_back(f.q);
  poly.insert(poly.end(), f.arc.begin(), f.arc.end());
  return pointInPolygon(poly, p);
}

bool RoadNetwork::onAsphalt(Vec2 p, float pad) const {
  bool hit = false;
  nearSegments(p, 1.0f, [&](const Segment& seg) {
    if (hit) return;
    const RoadDef& road = roads_[seg.road];
    const Vec2 a = road.path[seg.i].p, b = road.path[seg.i + 1].p, ab = b - a;
    const float t = dot(p - a, ab) / std::max(1e-9f, dot(ab, ab));
    if (seg.i == 0 && t < 0) return;
    if (seg.i + 2 == int(road.path.size()) && t > 1) return;
    const float tc = clamp(t, 0.0f, 1.0f);
    if (length(p - (a + ab * tc)) <= road.half + pad) hit = true;
  });
  if (hit) return true;
  const int x = int(std::floor((p.x - origin_.x) / cell_)), z = int(std::floor((p.y - origin_.y) / cell_));
  if (x < 0 || z < 0 || x >= gridW_ || z >= gridW_) return false;
  for (int id : filletGrid_[size_t(z) * gridW_ + x])
    if (inFillet(fillets_[id], p)) return true;
  return false;
}

float RoadNetwork::distanceToAsphalt(Vec2 p, float cap) const {
  float best = cap;
  nearSegments(p, cap, [&](const Segment& seg) {
    const RoadDef& road = roads_[seg.road];
    const Vec2 a = road.path[seg.i].p, b = road.path[seg.i + 1].p, ab = b - a;
    const float t = clamp(dot(p - a, ab) / std::max(1e-9f, dot(ab, ab)), 0.0f, 1.0f);
    best = std::min(best, std::max(0.0f, length(p - (a + ab * t)) - road.half));
  });
  return best;
}

float RoadNetwork::bankAt(int road, float s) const {
  const RoadDef& r = roads_[road];
  if (!r.curved) return 0;
  float nearest = std::min(s, r.length() - s);
  for (float js : junctionS_[road]) nearest = std::min(nearest, std::fabs(s - js));
  const float fade = smoothstep(10.0f, 30.0f, nearest);
  const float k = pathAt(r.path, s).k;
  const float deg = clamp(std::fabs(k) * 90.0f, 0.0f, kMaxBankDeg) * fade;
  return (k >= 0 ? 1.0f : -1.0f) * deg * kPi / 180.0f;
}

float RoadNetwork::heightAt(int road, float s, float offset) const {
  const float bank = bankAt(road, s);
  if (bank == 0) return kRoadTop;
  const float half = roads_[road].half;
  // Pivot on the inner edge (the side the street turns toward, +perp for a left-positive curvature) so no part of the
  // carriageway dips below the flat town ground.
  const float fromInner = bank > 0 ? half - offset : half + offset;
  return kRoadTop + std::sin(std::fabs(bank)) * fromInner;
}

float RoadNetwork::surfaceHeight(Vec2 p) const {
  float best = 1e9f, y = 0;
  nearSegments(p, 1.0f, [&](const Segment& seg) {
    const RoadDef& road = roads_[seg.road];
    const Vec2 a = road.path[seg.i].p, b = road.path[seg.i + 1].p, ab = b - a;
    const float t = clamp(dot(p - a, ab) / std::max(1e-9f, dot(ab, ab)), 0.0f, 1.0f);
    const Vec2 c = a + ab * t;
    const float d = length(p - c);
    if (d <= road.half && d < best) {
      best = d;
      const float s = lerp(road.path[seg.i].s, road.path[seg.i + 1].s, t);
      const float offset = dot(p - c, perp(road.path[seg.i].t));
      y = heightAt(seg.road, s, offset);
    }
  });
  return y;
}

void RoadNetwork::buildMesh(const WorldPack& pack, int lod, Mesh& out, std::vector<SignSpot>* lamps, int part, int parts) const {
  auto mine = [&](int index) { return index % parts == part; };
  // --- Street surfaces --------------------------------------------------------------------------------------------
  for (int r = 0; r < int(roads_.size()); ++r) {
    if (!mine(r)) continue;
    const RoadDef& road = roads_[r];
    std::vector<std::pair<float, float>> keep = {{0, road.length()}};
    subtractIntervals(keep, cuts_[r]);
    const uint8_t marking = road.major ? 255 : 110;
    const float wear = 0.9f + 0.1f * hashFloat(uint32_t(r) * 7919u);
    for (const auto& [a, b] : keep) {
      std::vector<float> ss;
      const float step = road.curved ? (lod == 0 ? 1.0f : 3.0f) : (lod == 0 ? 4.0f : 16.0f);
      for (float s = a; s < b; s += step) ss.push_back(s);
      ss.push_back(b);
      for (const auto& [u0, u1] : unmarked_[r])
        for (float e : {u0 - 0.02f, u0 + 0.02f, u1 - 0.02f, u1 + 0.02f})
          if (e > a && e < b) ss.push_back(e);
      std::sort(ss.begin(), ss.end());
      ss.erase(std::unique(ss.begin(), ss.end(), [](float x, float y) { return std::fabs(x - y) < 0.005f; }), ss.end());
      uint32_t prevL = 0, prevR = 0;
      for (size_t i = 0; i < ss.size(); ++i) {
        const float s = ss[i];
        const PathSample ps = pathAt(road.path, s);
        const Vec2 side = perp(ps.t);
        const Vec2 pl = ps.p - side * road.half, pr = ps.p + side * road.half;
        const float yl = heightAt(r, s, -road.half), yr = heightAt(r, s, road.half);
        const Vec3 across = normalize(Vec3{side.x * 2 * road.half, yr - yl, side.y * 2 * road.half});
        const Vec3 n = normalize(cross(across, Vec3{ps.t.x, 0, ps.t.y}));
        const bool marked = !inside(unmarked_[r], s);
        const uint32_t color = packColor({wear, wear, wear}, marked ? marking / 255.0f : 0.0f);
        const uint32_t vl = out.vertex({pl.x, yl, pl.y}, n, {s, -road.half}, color, MatAsphalt);
        const uint32_t vr = out.vertex({pr.x, yr, pr.y}, n, {s, road.half}, color, MatAsphalt);
        if (i > 0) out.quad(prevL, prevR, vr, vl);
        prevL = vl;
        prevR = vr;
      }
    }
  }

  // --- Curb returns -----------------------------------------------------------------------------------------------
  for (int fi = 0; fi < int(fillets_.size()); ++fi) {
    if (!mine(fi)) continue;
    const FilletDef& f = fillets_[fi];
    const uint32_t color = packColor({0.95f, 0.95f, 0.95f}, 0);
    const uint32_t centre = out.vertex({f.q.x, kFilletTop, f.q.y}, {0, 1, 0}, {f.q.x, f.q.y}, color, MatJunction);
    const uint32_t first = uint32_t(out.vertices.size());
    for (Vec2 p : f.arc) out.vertex({p.x, kFilletTop, p.y}, {0, 1, 0}, {p.x, p.y}, color, MatJunction);
    for (size_t k = 0; k + 1 < f.arc.size(); ++k) {
      const Vec2 e1 = f.arc[k] - f.q, e2 = f.arc[k + 1] - f.q;
      // cross(b - a, c - a) must point up (+y): in x-z that is a negative 2D cross product.
      if (cross(e1, e2) < 0) out.tri(centre, first + uint32_t(k), first + uint32_t(k) + 1);
      else out.tri(centre, first + uint32_t(k) + 1, first + uint32_t(k));
    }
  }
  if (lod >= 2) return;

  // --- Crosswalks and stop bars -----------------------------------------------------------------------------------
  auto paintQuad = [&](Vec2 c, Vec2 along, float lenAlong, float lenAcross, float y) {
    const Vec2 a = normalize(along), s = perp(a);
    const Vec2 p0 = c - a * (lenAlong * 0.5f) - s * (lenAcross * 0.5f);
    const Vec2 p1 = c + a * (lenAlong * 0.5f) - s * (lenAcross * 0.5f);
    const Vec2 p2 = c + a * (lenAlong * 0.5f) + s * (lenAcross * 0.5f);
    const Vec2 p3 = c - a * (lenAlong * 0.5f) + s * (lenAcross * 0.5f);
    const uint32_t color = packColor({0.92f, 0.92f, 0.9f});
    const uint32_t i0 = out.vertex({p0.x, y, p0.y}, {0, 1, 0}, {0, 0}, color, MatPaint);
    const uint32_t i1 = out.vertex({p1.x, y, p1.y}, {0, 1, 0}, {lenAlong, 0}, color, MatPaint);
    const uint32_t i2 = out.vertex({p2.x, y, p2.y}, {0, 1, 0}, {lenAlong, lenAcross}, color, MatPaint);
    const uint32_t i3 = out.vertex({p3.x, y, p3.y}, {0, 1, 0}, {0, lenAcross}, color, MatPaint);
    if (cross(p1 - p0, p2 - p0) < 0) out.quad(i0, i1, i2, i3);
    else out.quad(i0, i3, i2, i1);
  };
  for (int ji = 0; ji < int(junctions_.size()); ++ji) {
    const JunctionDef& j = junctions_[ji];
    if (j.arms.size() < 3 || !mine(ji)) continue;
    for (const ArmDef& arm : j.arms) {
      const float otherHalf = arm.road == j.a ? roads_[j.b].half : roads_[j.a].half;
      const float d0 = otherHalf + 0.8f;
      const Vec2 side = perp(arm.d);
      for (float o = -arm.half + 0.7f; o <= arm.half - 0.6f; o += 1.1f)
        paintQuad(j.p + arm.d * (d0 + 1.5f) + side * o, arm.d, 3.0f, 0.5f, kRoadTop + kPaintLift);
      // Stop bar across the approach lane (traffic drives on the right: the lane on -perp of the arm direction).
      const Vec2 bar = j.p + arm.d * (d0 + 3.0f + 0.6f) - side * (arm.half * 0.5f);
      paintQuad(bar, arm.d, 0.45f, arm.half - 0.4f, kRoadTop + kPaintLift);
    }
  }

  // --- Curbs, gutters and sidewalks -------------------------------------------------------------------------------
  struct EdgePoint { Vec2 p, n; float y; };
  struct EdgeSource { std::function<EdgePoint(float)> at; float length; int road = -1; bool side = false; const FilletDef* fillet = nullptr; };
  std::vector<EdgeSource> sources;
  for (int r = 0; r < int(roads_.size()); ++r) {
    if (!mine(r)) continue;
    const RoadDef& road = roads_[r];
    for (int sign : {-1, 1}) {
      EdgeSource src;
      src.length = road.length();
      src.road = r;
      src.side = true;
      src.at = [this, r, sign](float s) {
        const RoadDef& rd = roads_[r];
        const PathSample ps = pathAt(rd.path, s);
        const Vec2 n = perp(ps.t) * float(sign);
        return EdgePoint{ps.p + n * rd.half, n, heightAt(r, s, rd.half * sign)};
      };
      sources.push_back(std::move(src));
    }
    for (int end : {0, 1}) {
      EdgeSource src;
      src.length = road.half * 2;
      src.road = r;
      src.at = [this, r, end](float u) {
        const RoadDef& rd = roads_[r];
        const PathSample ps = end == 0 ? rd.path.front() : rd.path.back();
        const Vec2 side = perp(ps.t);
        const float o = -rd.half + u;
        return EdgePoint{ps.p + side * o, end == 0 ? -ps.t : ps.t, heightAt(r, ps.s, o)};
      };
      sources.push_back(std::move(src));
    }
  }
  for (int fi = 0; fi < int(fillets_.size()); ++fi) {
    if (!mine(fi)) continue;
    const FilletDef& f = fillets_[fi];
    EdgeSource src;
    float len = 0;
    for (size_t k = 1; k < f.arc.size(); ++k) len += length(f.arc[k] - f.arc[k - 1]);
    src.length = len;
    src.fillet = &f;
    src.at = [&f, len](float u) {
      const float t = clamp(u / std::max(1e-4f, len), 0.0f, 1.0f);
      const float a0 = std::atan2(f.ta.y - f.c.y, f.ta.x - f.c.x);
      const float a1 = std::atan2(f.tb.y - f.c.y, f.tb.x - f.c.x);
      const float a = a0 + wrapAngle(a1 - a0) * t;
      const Vec2 p = f.c + Vec2{std::cos(a), std::sin(a)} * f.r;
      return EdgePoint{p, normalize(f.c - p), kFilletTop};
    };
    sources.push_back(std::move(src));
  }

  auto keepAt = [&](const EdgePoint& e) { return !onAsphalt(e.p + e.n * 0.3f) && onAsphalt(e.p - e.n * 0.3f); };
  auto sidewalkWidth = [&](Vec2 p, Vec2 n) {
    const Vec2 start = p + n * 0.5f, probe = p + n * 0.65f;
    float w = 0;
    for (const RectXZ& r : pack.sidewalks)
      if (r.contains(probe.x, probe.y)) w = std::max(w, exitDistance(r, start, n));
    return w < 0.3f ? 0.0f : std::min(w, 8.0f);
  };
  auto dropped = [&](Vec2 p, Vec2 n) {
    const Vec2 probe = p + n * 0.9f;
    for (const RectXZ& r : pack.driveways) if (r.contains(probe.x, probe.y, 0.2f)) return true;
    for (const RectXZ& r : pack.curbCuts) if (r.contains(probe.x, probe.y, 0.2f)) return true;
    return false;
  };

  const float step = lod == 0 ? 1.0f : 4.0f;
  for (const EdgeSource& src : sources) {
    if (src.length < 0.05f) continue;
    const int count = std::max(1, int(std::ceil(src.length / (src.fillet ? std::min(step, 0.5f) : step))));
    std::vector<float> us;
    for (int i = 0; i <= count; ++i) us.push_back(src.length * float(i) / count);
    std::vector<bool> keep(us.size());
    for (size_t i = 0; i < us.size(); ++i) keep[i] = keepAt(src.at(us[i]));
    // Runs of kept samples, with their ends found by bisection so curbs meet the curb returns exactly.
    size_t i = 0;
    while (i < us.size()) {
      if (!keep[i]) { ++i; continue; }
      size_t j = i;
      while (j + 1 < us.size() && keep[j + 1]) ++j;
      std::vector<float> run(us.begin() + long(i), us.begin() + long(j) + 1);
      auto refine = [&](float in, float outU) {
        for (int it = 0; it < 12; ++it) {
          const float m = (in + outU) * 0.5f;
          (keepAt(src.at(m)) ? in : outU) = m;
        }
        return in;
      };
      if (i > 0) run.insert(run.begin(), refine(us[i], us[i - 1]));
      if (j + 1 < us.size()) run.push_back(refine(us[j], us[j + 1]));
      i = j + 1;
      if (run.size() < 2 || run.back() - run.front() < 0.05f) continue;

      // Profile per point: lateral offset outward from the asphalt edge and height above the edge.
      std::vector<EdgePoint> pts;
      std::vector<float> widths, curbs, walks;
      float filletWidth = -1;
      if (src.fillet) {
        const FilletDef& f = *src.fillet;
        const float wa = sidewalkWidth(f.ta + f.da * 1.0f, perp(f.da));
        const float wb = sidewalkWidth(f.tb + f.db * 1.0f, -perp(f.db));
        filletWidth = wa > 0 && wb > 0 ? std::min(wa, wb) : 0;
      }
      for (float u : run) {
        const EdgePoint e = src.at(u);
        pts.push_back(e);
        const bool drop = !src.fillet && dropped(e.p, e.n);
        widths.push_back(src.fillet ? filletWidth : sidewalkWidth(e.p, e.n));
        curbs.push_back(drop ? 0.04f : 0.15f);
        walks.push_back(drop ? 0.05f : 0.15f);
      }
      struct P { float o, h; Mat mat; };
      auto profile = [&](size_t k) {
        std::vector<P> prof;
        const float h = curbs[k], w = widths[k], hs = walks[k];
        if (lod == 0) {
          prof = {{0.0f, 0.002f, MatCurb}, {0.32f, 0.012f, MatCurb}, {0.35f, 0.016f, MatCurb}, {0.38f, h - 0.025f, MatCurb}, {0.42f, h, MatCurb}, {0.5f, h, MatConcrete}};
        } else {
          prof = {{0.0f, 0.002f, MatCurb}, {0.35f, 0.016f, MatCurb}, {0.38f, h, MatCurb}, {0.5f, h, MatConcrete}};
        }
        if (w > 0) {
          prof.push_back({0.5f + w, hs, MatConcrete});
          prof.push_back({0.5f + w + 0.03f, hs - 0.03f, MatConcrete});
          prof.push_back({0.5f + w + 0.03f, -0.03f, MatConcrete});
        } else {
          prof.push_back({0.55f, h - 0.03f, MatCurb});
          prof.push_back({0.58f, -0.03f, MatCurb});
        }
        return prof;
      };
      // Corner sidewalks: when the sidewalk is wider than the curb return's radius, the outer edge meets in the block's
      // square corner instead of folding through the return's centre.
      Vec2 blockCorner{0, 0};
      if (src.fillet && filletWidth > 0) {
        const FilletDef& f = *src.fillet;
        const float off = 0.5f + filletWidth + 0.03f;
        Vec2 qc;
        if (lineIntersect(f.ta + perp(f.da) * off, f.da, f.tb - perp(f.db) * off, f.db, qc)) blockCorner = qc;
      }
      auto place = [&](size_t k, float o) {
        const EdgePoint& e = pts[k];
        if (src.fillet && o > 0.5f) {
          const FilletDef& f = *src.fillet;
          const float rr = f.r - o;
          if (rr <= 0.05f) return filletWidth > 0 ? blockCorner : f.c + (e.p - f.c) * (0.05f / f.r);
          return f.c + (e.p - f.c) * (rr / f.r);
        }
        return e.p + e.n * o;
      };
      std::vector<float> along(pts.size(), 0);
      for (size_t k = 1; k < pts.size(); ++k) along[k] = along[k - 1] + length(pts[k].p - pts[k - 1].p);
      std::vector<uint32_t> prevIdx;
      for (size_t k = 0; k < pts.size(); ++k) {
        const std::vector<P> prof = profile(k);
        const Vec2 t2 = k + 1 < pts.size() ? normalize(pts[k + 1].p - pts[k].p) : normalize(pts[k].p - pts[k - 1].p);
        std::vector<uint32_t> idx;
        // Each profile segment gets its own pair of vertices so creases stay sharp.
        for (size_t s = 0; s + 1 < prof.size(); ++s) {
          const P& a = prof[s];
          const P& b = prof[s + 1];
          const Vec2 pa = place(k, a.o), pb = place(k, b.o);
          const Vec3 A{pa.x, pts[k].y + a.h, pa.y}, B{pb.x, pts[k].y + b.h, pb.y};
          // Normal of the profile segment in its cross-section: the segment direction turned toward the open side.
          const float dO = b.o - a.o, dH = b.h - a.h;
          const Vec3 n = normalize(Vec3{pts[k].n.x, 0, pts[k].n.y} * -dH + Vec3{0, 1, 0} * dO);
          const uint32_t color = packColor({1, 1, 1});
          const Mat m = b.mat;
          idx.push_back(out.vertex(A, n, {along[k], a.o}, color, m));
          idx.push_back(out.vertex(B, n, {along[k], b.o}, color, m));
        }
        if (!prevIdx.empty() && prevIdx.size() == idx.size()) {
          for (size_t s = 0; s < idx.size(); s += 2) {
            const uint32_t a0 = prevIdx[s], b0 = prevIdx[s + 1], a1 = idx[s], b1 = idx[s + 1];
            const Vec3 pa0{out.vertices[a0].px, out.vertices[a0].py, out.vertices[a0].pz};
            const Vec3 pb0{out.vertices[b0].px, out.vertices[b0].py, out.vertices[b0].pz};
            const Vec3 pa1{out.vertices[a1].px, out.vertices[a1].py, out.vertices[a1].pz};
            const Vec3 nn{out.vertices[a0].nx, out.vertices[a0].ny, out.vertices[a0].nz};
            if (dot(cross(pb0 - pa0, pa1 - pa0), nn) >= 0) out.quad(a0, b0, b1, a1);
            else out.quad(a0, a1, b1, b0);
          }
        }
        prevIdx = std::move(idx);
      }

      // Street lamps along long straight curb runs.
      if (lamps && lod == 0 && src.side && !roads_[src.road].curved && pts.size() > 1) {
        const float total = along.back();
        for (float d = 14.0f; d < total - 10.0f; d += 32.0f) {
          size_t k = 0;
          while (k + 1 < along.size() && along[k + 1] < d) ++k;
          const EdgePoint& e = pts[k];
          if (curbs[k] < 0.1f) continue;
          const float w = widths[k];
          const Vec2 at = e.p + e.n * (w > 0 ? 0.5f + w - 0.45f : 0.95f);
          lamps->push_back({at, std::atan2(-e.n.x, -e.n.y)});
        }
      }
    }
  }
}

}
