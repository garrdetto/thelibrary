#include "doc/Deck.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>

#include <glm/gtc/constants.hpp>

#include "doc/Polygon.h"
#include "doc/Terrain.h"

namespace hb::deck {

using doc::DeckSide;
using doc::Object;

namespace {

constexpr glm::vec3 kUp(0.0f, 1.0f, 0.0f);
constexpr float kFasciaThickness = 0.025f;
constexpr float kBoardOverhang = 0.02f;
constexpr float kRailPostSize = 0.089f;
constexpr float kRailCap = 0.14f;
constexpr float kRailBoard = 0.038f;
constexpr float kRailDepth = 0.089f;
constexpr float kButtGap = 0.003f;
constexpr float kFootingTop = 0.05f;
constexpr glm::vec3 kWarmLight(1.0f, 0.74f, 0.45f);

uint32_t hash(uint32_t x) {
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  x ^= x >> 16;
  return x;
}

float unit(uint32_t seed) { return static_cast<float>(hash(seed) & 0xFFFFu) / 65535.0f; }

/** Triangles with flat normals and UVs in metres: u along the grain, v across it. */
class Mesher {
public:
  explicit Mesher(MeshData& mesh) : mesh_(mesh) {}

  void triangle(glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 outward, glm::vec3 grain, glm::vec2 shift) {
    const glm::vec3 face = glm::cross(b - a, c - a);
    const float area = glm::length(face);
    if (area < 1e-9f) return;
    glm::vec3 normal = face / area;
    if (glm::dot(normal, outward) < 0.0f) {
      std::swap(b, c);
      normal = -normal;
    }
    // Grain runs along `grain` where the face allows it; on end grain the texture runs up the face instead.
    glm::vec3 along = grain - normal * glm::dot(grain, normal);
    if (glm::dot(along, along) < 0.04f) along = kUp - normal * glm::dot(kUp, normal);
    if (glm::dot(along, along) < 1e-6f) along = glm::vec3(1.0f, 0.0f, 0.0f) - normal * normal.x;
    along = glm::normalize(along);
    const glm::vec3 across = glm::cross(normal, along);
    const uint32_t base = static_cast<uint32_t>(mesh_.vertices.size());
    for (const glm::vec3& p : {a, b, c}) mesh_.vertices.push_back({p, normal, glm::vec2(glm::dot(p, along), glm::dot(p, across)) + shift});
    mesh_.indices.insert(mesh_.indices.end(), {base, base + 1, base + 2});
  }

  void quad(glm::vec3 a, glm::vec3 b, glm::vec3 c, glm::vec3 d, glm::vec3 outward, glm::vec3 grain, glm::vec2 shift) {
    triangle(a, b, c, outward, grain, shift);
    triangle(a, c, d, outward, grain, shift);
  }

  /** A solid from 8 corners: [bottom 0-3, top 4-7], each ring in order. Faces wind away from the solid's centre. */
  void solid(const std::array<glm::vec3, 8>& p, glm::vec3 grain, glm::vec2 shift) {
    glm::vec3 centre(0.0f);
    for (const glm::vec3& q : p) centre += q * 0.125f;
    const auto face = [&](int a, int b, int c, int d) {
      const glm::vec3 mid = (p[a] + p[b] + p[c] + p[d]) * 0.25f;
      quad(p[a], p[b], p[c], p[d], mid - centre, grain, shift);
    };
    face(0, 1, 2, 3);
    face(4, 5, 6, 7);
    for (int i = 0; i < 4; ++i) face(i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i);
  }

  /** A prism: a convex outline (world points at one height) raised by `height`. */
  void prism(const std::vector<glm::vec3>& outline, float height, glm::vec3 grain, glm::vec2 shift) {
    if (outline.size() < 3) return;
    glm::vec3 centre(0.0f);
    for (const glm::vec3& q : outline) centre += q / static_cast<float>(outline.size());
    for (size_t i = 1; i + 1 < outline.size(); ++i) {
      triangle(outline[0] + kUp * height, outline[i] + kUp * height, outline[i + 1] + kUp * height, kUp, grain, shift);
      triangle(outline[0], outline[i], outline[i + 1], -kUp, grain, shift);
    }
    for (size_t i = 0; i < outline.size(); ++i) {
      const glm::vec3 a = outline[i];
      const glm::vec3 b = outline[(i + 1) % outline.size()];
      glm::vec3 out = glm::cross(b - a, kUp);
      if (glm::dot(out, (a + b) * 0.5f - centre) < 0.0f) out = -out;
      quad(a, b, b + kUp * height, a + kUp * height, out, grain, shift);
    }
  }

private:
  MeshData& mesh_;
};

/** Collects meshes by finish. */
struct Meshes {
  std::map<uint32_t, MeshData> byFinish;
  Mesher operator[](uint32_t finish) { return Mesher(byFinish[finish]); }
};

struct Context {
  const Object& deck;
  const Frame& f;
  const doc::Lot& lot;
  Meshes meshes;
  std::vector<Light> lights;
  uint32_t boards;
  uint32_t trim;
  uint32_t framing = doc::defaultFinish("lumber-treated");
  uint32_t concrete = doc::defaultFinish("concrete");
  uint32_t seed = 0;

  glm::vec3 axisX() const { return {f.x.x, 0.0f, f.x.y}; }
  glm::vec3 axisZ() const { return {f.z.x, 0.0f, f.z.y}; }
  glm::vec2 shift() { return {unit(++seed) * 7.0f, unit(++seed) * 3.0f}; }

  /** An upright box in the deck's frame: u across, w out, lo ≤ (u, y, w) ≤ hi. */
  void box(uint32_t finish, glm::vec3 lo, glm::vec3 hi, glm::vec3 grain) {
    if (hi.x - lo.x < 1e-4f || hi.y - lo.y < 1e-4f || hi.z - lo.z < 1e-4f) return;
    std::array<glm::vec3, 8> p;
    const float us[4] = {lo.x, hi.x, hi.x, lo.x};
    const float ws[4] = {lo.z, lo.z, hi.z, hi.z};
    for (int i = 0; i < 4; ++i) {
      p[i] = f.world(us[i], lo.y, ws[i]);
      p[4 + i] = f.world(us[i], hi.y, ws[i]);
    }
    meshes[finish].solid(p, grain, shift());
  }

  /** A timber from a to b (world), `width` across and `depth` deep in its vertical plane; ends stay plumb. */
  void sloped(uint32_t finish, glm::vec3 a, glm::vec3 b, float width, float depth) {
    glm::vec3 flat = b - a;
    flat.y = 0.0f;
    if (glm::dot(flat, flat) < 1e-8f) return;
    const glm::vec3 side = glm::normalize(glm::cross(flat, kUp)) * (width * 0.5f);
    const std::array<glm::vec3, 8> p = {a - side - kUp * depth, b - side - kUp * depth, b + side - kUp * depth, a + side - kUp * depth,
                                        a - side, b - side, b + side, a + side};
    meshes[finish].solid(p, glm::normalize(b - a), shift());
  }

  float ground(float u, float w) const { return doc::groundHeight(lot, f.world(u, w)); }
};

/** One side of the deck as a line in its frame: from `start` along `dir` for `length`, `out` pointing away from the deck. */
struct Edge {
  glm::vec2 start;
  glm::vec2 dir;
  glm::vec2 out;
  float length;
};

Edge edgeOf(const Object& deck, DeckSide side) {
  const float hw = deck.size.x * 0.5f;
  const float hd = deck.size.z * 0.5f;
  switch (side) {
    case DeckSide::Front: return {{-hw, hd}, {1.0f, 0.0f}, {0.0f, 1.0f}, deck.size.x};
    case DeckSide::Back: return {{hw, -hd}, {-1.0f, 0.0f}, {0.0f, -1.0f}, deck.size.x};
    case DeckSide::Left: return {{-hw, -hd}, {0.0f, 1.0f}, {-1.0f, 0.0f}, deck.size.z};
    case DeckSide::Right: return {{hw, hd}, {0.0f, -1.0f}, {1.0f, 0.0f}, deck.size.z};
  }
  return {{-hw, hd}, {1.0f, 0.0f}, {0.0f, 1.0f}, deck.size.x};
}

/** Where along an edge the stairs leave it (distance from its start), or nothing. */
struct Gap {
  float from = 0.0f;
  float to = 0.0f;
  bool open = false;
};

Gap stairGap(const Object& deck, DeckSide side, const Edge& edge) {
  if (deck.model == doc::kNoStairs || static_cast<DeckSide>(deck.model - 1) != side) return {};
  // Offsets run left to right as seen from outside the side; the edge runs the same way.
  const float middle = edge.length * 0.5f + deck.a.x;
  return {middle - deck.a.y * 0.5f, middle + deck.a.y * 0.5f, true};
}

bool attached(const Object& deck) { return deck.host != doc::kNoObject; }

/** Edge i of a traced deck's outline, from corner i to corner i + 1 (the outline runs counter-clockwise, so out is to the right). */
Edge tracedEdge(const Object& deck, size_t i) {
  const glm::vec2 a = deck.outline[i];
  const glm::vec2 b = deck.outline[(i + 1) % deck.outline.size()];
  const float length = glm::distance(a, b);
  const glm::vec2 dir = length > 1e-6f ? (b - a) / length : glm::vec2(1.0f, 0.0f);
  return {a, dir, {dir.y, -dir.x}, length};
}

bool againstHouse(const Object& deck, size_t edge) { return deck.traced() && edge < 32 && (deck.flags & (1u << edge)); }

/** The side or edge the stairs leave from, and where along it; false for none. */
bool stairRun(const Object& deck, Edge& edge, Gap& gap) {
  if (deck.model == doc::kNoStairs) return false;
  if (deck.traced()) {
    if (deck.model > deck.outline.size()) return false;
    edge = tracedEdge(deck, deck.model - 1);
    const float middle = edge.length * 0.5f + deck.a.x;
    gap = {middle - deck.a.y * 0.5f, middle + deck.a.y * 0.5f, true};
    return true;
  }
  const auto side = static_cast<DeckSide>(deck.model - 1);
  edge = edgeOf(deck, side);
  gap = stairGap(deck, side, edge);
  return gap.open;
}

/** Whether the stairs' side or edge has a railing along the rest of it. */
bool stairSideRailed(const Object& deck) {
  if (deck.traced()) return (deck.style & 1u) && !againstHouse(deck, deck.model - 1);
  return deck.style & (1u << (deck.model - 1));
}

/**
 * The outline moved in by a distance per edge (0 keeps an edge where it is), corners mitred where the moved edges meet. Very
 * sharp corners would mitre far past the outline; they are cut back to the corner moved square to its first edge.
 */
std::vector<glm::vec2> insetRing(const std::vector<glm::vec2>& ring, const std::vector<float>& distance) {
  const size_t n = ring.size();
  std::vector<glm::vec2> out(n);
  float largest = 0.0f;
  for (const float d : distance) largest = std::max(largest, d);
  for (size_t i = 0; i < n; ++i) {
    const size_t before = (i + n - 1) % n;
    const glm::vec2 d0 = glm::normalize(ring[i] - ring[before]);
    const glm::vec2 d1 = glm::normalize(ring[(i + 1) % n] - ring[i]);
    const glm::vec2 in0(-d0.y, d0.x);
    const glm::vec2 in1(-d1.y, d1.x);
    const glm::vec2 p0 = ring[before] + in0 * distance[before];
    const glm::vec2 p1 = ring[i] + in1 * distance[i];
    glm::vec2 corner;
    if (!geom::intersectLines(p0, d0, p1, d1, corner) || glm::distance(corner, ring[i]) > 4.0f * largest + 0.01f) corner = ring[i] + in1 * distance[i];
    out[i] = corner;
  }
  return out;
}

/** Where a line through the outline at `across` (measured along `normal`) runs inside it, as spans along `axis`. */
std::vector<glm::vec2> spans(const std::vector<glm::vec2>& ring, glm::vec2 axis, glm::vec2 normal, float across) {
  std::vector<float> hits;
  const size_t n = ring.size();
  for (size_t i = 0; i < n; ++i) {
    const glm::vec2 a = ring[i];
    const glm::vec2 b = ring[(i + 1) % n];
    const float sa = glm::dot(a, normal) - across;
    const float sb = glm::dot(b, normal) - across;
    if ((sa < 0.0f) == (sb < 0.0f)) continue;
    const float t = sa / (sa - sb);
    hits.push_back(glm::dot(a + (b - a) * t, axis));
  }
  std::sort(hits.begin(), hits.end());
  std::vector<glm::vec2> out;
  for (size_t i = 0; i + 1 < hits.size(); i += 2) {
    if (hits[i + 1] - hits[i] > 1e-4f) out.push_back({hits[i], hits[i + 1]});
  }
  return out;
}

/** The spans of a timber `width` wide centred on `across`: only where all of it is inside the outline. */
std::vector<glm::vec2> fullSpans(const std::vector<glm::vec2>& ring, glm::vec2 axis, glm::vec2 normal, float across, float width) {
  std::vector<glm::vec2> out = spans(ring, axis, normal, across);
  for (const float side : {across - width * 0.5f, across + width * 0.5f}) {
    const std::vector<glm::vec2> edge = spans(ring, axis, normal, side);
    std::vector<glm::vec2> kept;
    for (const glm::vec2 span : out) {
      for (const glm::vec2 other : edge) {
        const glm::vec2 both(std::max(span.x, other.x), std::min(span.y, other.y));
        if (both.y - both.x > 0.02f) kept.push_back(both);
      }
    }
    out = std::move(kept);
  }
  return out;
}

/** A timber or trim run between two rings of an outline (corner i to i + 1 on each), from y0 to y1 in the deck's frame. */
void ringPiece(Context& c, uint32_t finish, const std::vector<glm::vec2>& outer, const std::vector<glm::vec2>& inner, size_t i, float y0, float y1) {
  const size_t j = (i + 1) % outer.size();
  const glm::vec2 ring[4] = {outer[i], outer[j], inner[j], inner[i]};
  // Skip runs folded over by a sharp corner (their inner side would cross the outer one).
  const glm::vec2 along = outer[j] - outer[i];
  if (glm::dot(along, inner[j] - inner[i]) <= 0.0f || glm::dot(along, along) < 1e-6f) return;
  std::array<glm::vec3, 8> p;
  for (int k = 0; k < 4; ++k) {
    p[k] = c.f.world(ring[k].x, y0, ring[k].y);
    p[4 + k] = c.f.world(ring[k].x, y1, ring[k].y);
  }
  const glm::vec2 dir = glm::normalize(along);
  c.meshes[finish].solid(p, c.axisX() * dir.x + c.axisZ() * dir.y, c.shift());
}

void buildTracedBoards(Context& c) {
  const Object& d = c.deck;
  const std::vector<glm::vec2>& outline = d.outline;
  const float top = c.f.elevation;
  const float angle = glm::radians(d.pitch);
  const glm::vec2 along(std::cos(angle), std::sin(angle));
  const glm::vec2 across(-along.y, along.x);
  const std::vector<std::array<uint32_t, 3>> triangles = geom::triangulate(outline);
  float lo = 1e9f, hi = -1e9f, tlo = 1e9f, thi = -1e9f;
  for (const glm::vec2& p : outline) {
    lo = std::min(lo, glm::dot(p, across));
    hi = std::max(hi, glm::dot(p, across));
    tlo = std::min(tlo, glm::dot(p, along));
    thi = std::max(thi, glm::dot(p, along));
  }
  const float pitch = kBoardWidth + kBoardGap;
  const int count = static_cast<int>(std::ceil((hi - lo) / pitch));
  const float first = (lo + hi) * 0.5f - (static_cast<float>(count) * pitch - kBoardGap) * 0.5f;
  const glm::vec3 grain = c.axisX() * along.x + c.axisZ() * along.y;
  for (int i = 0; i < count; ++i) {
    const float a = first + static_cast<float>(i) * pitch;
    const float b = a + kBoardWidth;
    const float stagger = static_cast<float>(i % 3) * kMaxBoardLength / 3.0f;
    std::vector<float> cuts;
    for (float t = tlo - stagger + kMaxBoardLength; t < thi - 0.3f; t += kMaxBoardLength) {
      if (t > tlo + 0.3f) cuts.push_back(t);
    }
    float start = tlo - 1.0f;
    for (size_t k = 0; k <= cuts.size(); ++k) {
      const float end = k < cuts.size() ? cuts[k] - kButtGap * 0.5f : thi + 1.0f;
      // One board length across every triangle of the outline it crosses, its grain continuous from piece to piece.
      const glm::vec2 shift = c.shift();
      for (const auto& triangle : triangles) {
        std::vector<glm::vec2> piece = {outline[triangle[0]], outline[triangle[1]], outline[triangle[2]]};
        piece = geom::clipHalfPlane(piece, across * a, across);
        piece = geom::clipHalfPlane(piece, across * b, -across);
        piece = geom::clipHalfPlane(piece, along * start, along);
        piece = geom::clipHalfPlane(piece, along * end, -along);
        if (piece.size() < 3) continue;
        std::vector<glm::vec3> world;
        world.reserve(piece.size());
        for (const glm::vec2& p : piece) world.push_back(c.f.world(p.x, top - kBoardThickness, p.y));
        c.meshes[c.boards].prism(world, kBoardThickness, grain, shift);
      }
      start = k < cuts.size() ? cuts[k] + kButtGap * 0.5f : start;
    }
  }
}

void buildTracedFrame(Context& c) {
  const Object& d = c.deck;
  const std::vector<glm::vec2>& outline = d.outline;
  const size_t n = outline.size();
  const float top = c.f.elevation - kBoardThickness;
  const float bottom = top - kJoistDepth;
  const float rimOut = kBoardOverhang + kFasciaThickness;
  std::vector<float> fasciaOuter(n), fasciaInner(n), rimOuter(n), rimInner(n);
  for (size_t i = 0; i < n; ++i) {
    const bool house = againstHouse(d, i);
    fasciaOuter[i] = house ? 0.0f : kBoardOverhang;
    fasciaInner[i] = house ? 0.0f : rimOut;
    rimOuter[i] = house ? 0.0f : rimOut;
    rimInner[i] = rimOuter[i] + kJoistWidth;
  }
  // Fascia dresses every open edge; against the house a ledger board takes the rim's place.
  const std::vector<glm::vec2> fo = insetRing(outline, fasciaOuter);
  const std::vector<glm::vec2> fi = insetRing(outline, fasciaInner);
  const std::vector<glm::vec2> ro = insetRing(outline, rimOuter);
  const std::vector<glm::vec2> ri = insetRing(outline, rimInner);
  for (size_t i = 0; i < n; ++i) {
    if (!againstHouse(d, i)) ringPiece(c, c.trim, fo, fi, i, bottom - 0.02f, top);
    ringPiece(c, c.framing, ro, ri, i, bottom, top);
  }

  const float angle = std::fmod(d.pitch, 180.0f);
  const bool diagonal = std::abs(angle) > 1.0f && std::abs(angle - 90.0f) > 1.0f && std::abs(angle - 180.0f) > 1.0f;
  const bool boardsAcross = std::abs(std::cos(glm::radians(d.pitch))) >= std::abs(std::sin(glm::radians(d.pitch)));
  const bool joistsOut = boardsAcross || diagonal;
  const float spacing = diagonal ? 0.3f : kJoistSpacing;
  // Joists run along `run`, set out across `step`; beams run along `step` under them.
  const glm::vec2 run = joistsOut ? glm::vec2(0.0f, 1.0f) : glm::vec2(1.0f, 0.0f);
  const glm::vec2 step = joistsOut ? glm::vec2(1.0f, 0.0f) : glm::vec2(0.0f, 1.0f);
  float slo = 1e9f, shi = -1e9f, rlo = 1e9f, rhi = -1e9f;
  for (const glm::vec2& p : ri) {
    slo = std::min(slo, glm::dot(p, step));
    shi = std::max(shi, glm::dot(p, step));
    rlo = std::min(rlo, glm::dot(p, run));
    rhi = std::max(rhi, glm::dot(p, run));
  }
  const auto timber = [&](uint32_t finish, glm::vec2 axis, float at, float from, float to, float width, float y0, float y1) {
    const glm::vec2 side(axis.y, axis.x);
    const glm::vec2 lo = axis * from + side * (at - width * 0.5f);
    const glm::vec2 hi = axis * to + side * (at + width * 0.5f);
    c.box(finish, {std::min(lo.x, hi.x), y0, std::min(lo.y, hi.y)}, {std::max(lo.x, hi.x), y1, std::max(lo.y, hi.y)}, c.axisX() * axis.x + c.axisZ() * axis.y);
  };
  const int joists = std::max(0, static_cast<int>(std::ceil((shi - slo - kJoistWidth) / spacing)) - 1);
  for (int i = 1; i <= joists; ++i) {
    const float t = slo + (shi - slo) * static_cast<float>(i) / static_cast<float>(joists + 1);
    for (const glm::vec2 span : fullSpans(ri, run, step, t, kJoistWidth)) timber(c.framing, run, t, span.x, span.y, kJoistWidth, bottom, top);
  }

  const float beamTop = bottom;
  const float beamBottom = beamTop - kBeamDepth;
  const float inset = std::min(0.45f, (rhi - rlo) * 0.25f);
  const float firstBeam = rlo + inset;
  const float lastBeam = rhi - inset;
  const int gaps = std::max(1, static_cast<int>(std::ceil((lastBeam - firstBeam) / 3.0f)));
  for (int i = 0; i <= gaps; ++i) {
    const float t = firstBeam + (lastBeam - firstBeam) * static_cast<float>(i) / static_cast<float>(gaps);
    for (const glm::vec2 span : fullSpans(ri, step, run, t, 0.09f)) {
      if (span.y - span.x < 0.3f) continue;
      timber(c.framing, step, t, span.x, span.y, 0.09f, beamBottom, beamTop);
      const float pin = kPostSize * 0.5f + 0.05f;
      const float length = span.y - span.x - 2.0f * pin;
      const int bays = length > 0.0f ? std::max(1, static_cast<int>(std::ceil(length / kMaxPostSpacing))) : 0;
      for (int k = 0; k <= bays; ++k) {
        const float r = bays ? span.x + pin + length * static_cast<float>(k) / static_cast<float>(bays) : (span.x + span.y) * 0.5f;
        const glm::vec2 at = step * r + run * t;
        const float ground = c.ground(at.x, at.y);
        const float foot = ground + kFootingTop;
        if (foot > beamBottom - 0.05f) continue;
        const float h = kPostSize * 0.5f;
        c.box(c.framing, {at.x - h, foot, at.y - h}, {at.x + h, beamBottom, at.y + h}, kUp);
        const float g = kFootingSize * 0.5f;
        c.box(c.concrete, {at.x - g, ground - 0.3f, at.y - g}, {at.x + g, foot, at.y + g}, c.axisX());
        if (!bays) break;
      }
    }
  }
}

void buildBoards(Context& c) {
  const Object& d = c.deck;
  const float top = c.f.elevation;
  const float hw = d.size.x * 0.5f;
  const float hd = d.size.z * 0.5f;
  const float angle = glm::radians(d.pitch);
  const glm::vec2 along(std::cos(angle), std::sin(angle));
  const glm::vec2 across(-along.y, along.x);
  const std::vector<glm::vec2> outline = {{-hw, -hd}, {hw, -hd}, {hw, hd}, {-hw, hd}};
  float lo = 1e9f, hi = -1e9f, tlo = 1e9f, thi = -1e9f;
  for (const glm::vec2& p : outline) {
    lo = std::min(lo, glm::dot(p, across));
    hi = std::max(hi, glm::dot(p, across));
    tlo = std::min(tlo, glm::dot(p, along));
    thi = std::max(thi, glm::dot(p, along));
  }
  const float pitch = kBoardWidth + kBoardGap;
  const int count = static_cast<int>(std::ceil((hi - lo) / pitch));
  // Centre the run of boards, so the cut boards at both edges are the same width.
  const float first = (lo + hi) * 0.5f - (static_cast<float>(count) * pitch - kBoardGap) * 0.5f;
  const glm::vec3 grain = c.axisX() * along.x + c.axisZ() * along.y;
  for (int i = 0; i < count; ++i) {
    const float a = first + static_cast<float>(i) * pitch;
    const float b = a + kBoardWidth;
    std::vector<glm::vec2> strip = geom::clipHalfPlane(outline, across * a, across);
    strip = geom::clipHalfPlane(strip, across * b, -across);
    if (strip.size() < 3) continue;
    // Butt joints every kMaxBoardLength at most, staggered board to board over three positions.
    const float stagger = static_cast<float>(i % 3) * kMaxBoardLength / 3.0f;
    std::vector<float> cuts;
    for (float t = tlo - stagger + kMaxBoardLength; t < thi - 0.3f; t += kMaxBoardLength) {
      if (t > tlo + 0.3f) cuts.push_back(t);
    }
    float start = tlo - 1.0f;
    for (size_t k = 0; k <= cuts.size(); ++k) {
      const float end = k < cuts.size() ? cuts[k] - kButtGap * 0.5f : thi + 1.0f;
      std::vector<glm::vec2> piece = geom::clipHalfPlane(strip, along * start, along);
      piece = geom::clipHalfPlane(piece, along * end, -along);
      start = k < cuts.size() ? cuts[k] + kButtGap * 0.5f : start;
      if (piece.size() < 3) continue;
      std::vector<glm::vec3> world;
      world.reserve(piece.size());
      for (const glm::vec2& p : piece) world.push_back(c.f.world(p.x, top - kBoardThickness, p.y));
      c.meshes[c.boards].prism(world, kBoardThickness, grain, c.shift());
    }
  }
}

/** Joists run square to the boards (or along the deck's depth for diagonal boards); beams carry them on posts. */
void buildFrame(Context& c) {
  const Object& d = c.deck;
  const float top = c.f.elevation - kBoardThickness;
  const float hw = d.size.x * 0.5f;
  const float hd = d.size.z * 0.5f;
  const float rimOut = kBoardOverhang + kFasciaThickness;
  const float bottom = top - kJoistDepth;
  const glm::vec3 X = c.axisX();
  const glm::vec3 Z = c.axisZ();

  // Fascia boards dress the rim on every open side (an attached deck's ledger side is against the wall). Front and back run
  // the full width; the sides butt into them.
  const float fo = hw - kBoardOverhang;
  const float fi = fo - kFasciaThickness;
  const float zo = hd - kBoardOverhang;
  const float zi = zo - kFasciaThickness;
  const bool backFascia = !attached(d);
  c.box(c.trim, {-fo, bottom - 0.02f, zi}, {fo, top, zo}, X);
  if (backFascia) c.box(c.trim, {-fo, bottom - 0.02f, -zo}, {fo, top, -zi}, X);
  const float sideBack = backFascia ? -zi : -hd;
  c.box(c.trim, {-fo, bottom - 0.02f, sideBack}, {-fi, top, zi}, Z);
  c.box(c.trim, {fi, bottom - 0.02f, sideBack}, {fo, top, zi}, Z);

  // Rim joists inside the fascia, then the field joists between them.
  const float rhw = hw - rimOut;
  const float rhd = hd - (attached(d) ? 0.0f : rimOut);
  const float back = -hd;
  const float rfront = hd - rimOut;
  const float rback = attached(d) ? back : -rhd;
  if (rhw <= kJoistWidth * 2.0f || rfront - rback <= kJoistWidth * 2.0f) return;
  c.box(c.framing, {-rhw, bottom, rback}, {rhw, top, rback + kJoistWidth}, X);
  c.box(c.framing, {-rhw, bottom, rfront - kJoistWidth}, {rhw, top, rfront}, X);
  c.box(c.framing, {-rhw, bottom, rback}, {-rhw + kJoistWidth, top, rfront}, Z);
  c.box(c.framing, {rhw - kJoistWidth, bottom, rback}, {rhw, top, rfront}, Z);

  const float angle = std::fmod(d.pitch, 180.0f);
  const bool diagonal = std::abs(angle) > 1.0f && std::abs(angle - 90.0f) > 1.0f && std::abs(angle - 180.0f) > 1.0f;
  const bool boardsAcross = std::abs(std::cos(glm::radians(d.pitch))) >= std::abs(std::sin(glm::radians(d.pitch)));
  // joistsOut: joists run out from the ledger (along w); otherwise they run across (along u).
  const bool joistsOut = boardsAcross || diagonal;
  const float spacing = diagonal ? 0.3f : kJoistSpacing;
  const float span = joistsOut ? 2.0f * rhw : rfront - rback;
  const int joists = std::max(0, static_cast<int>(std::ceil((span - kJoistWidth) / spacing)) - 1);
  for (int i = 1; i <= joists; ++i) {
    const float t = (joistsOut ? -rhw : rback) + span * static_cast<float>(i) / static_cast<float>(joists + 1);
    if (joistsOut) c.box(c.framing, {t - kJoistWidth * 0.5f, bottom, rback + kJoistWidth}, {t + kJoistWidth * 0.5f, top, rfront - kJoistWidth}, Z);
    else c.box(c.framing, {-rhw + kJoistWidth, bottom, t - kJoistWidth * 0.5f}, {rhw - kJoistWidth, top, t + kJoistWidth * 0.5f}, X);
  }

  // Beams square to the joists: one in from each free end (the ledger carries an attached deck's back), more for long spans.
  const float beamTop = bottom;
  const float beamBottom = beamTop - kBeamDepth;
  const float jlo = joistsOut ? rback : -rhw;
  const float jhi = joistsOut ? rfront : rhw;
  const bool ledgerEnd = attached(d) && joistsOut;
  std::vector<float> beams;
  const float inset = std::min(0.45f, (jhi - jlo) * 0.25f);
  const float firstBeam = ledgerEnd ? jlo : jlo + inset;
  const float lastBeam = jhi - inset;
  const int gaps = std::max(1, static_cast<int>(std::ceil((lastBeam - firstBeam) / 3.0f)));
  for (int i = ledgerEnd ? 1 : 0; i <= gaps; ++i) beams.push_back(firstBeam + (lastBeam - firstBeam) * static_cast<float>(i) / static_cast<float>(gaps));
  const float clo = joistsOut ? -rhw : rback;
  const float chi = joistsOut ? rhw : rfront;
  for (const float t : beams) {
    if (joistsOut) c.box(c.framing, {clo, beamBottom, t - 0.045f}, {chi, beamTop, t + 0.045f}, X);
    else c.box(c.framing, {t - 0.045f, beamBottom, clo}, {t + 0.045f, beamTop, chi}, Z);
    // Posts under each beam, down to concrete footings at the graded ground.
    const float pin = kPostSize * 0.5f + 0.05f;
    const int bays = std::max(1, static_cast<int>(std::ceil((chi - clo - 2.0f * pin) / kMaxPostSpacing)));
    for (int k = 0; k <= bays; ++k) {
      const float r = clo + pin + (chi - clo - 2.0f * pin) * static_cast<float>(k) / static_cast<float>(bays);
      const float u = joistsOut ? r : t;
      const float w = joistsOut ? t : r;
      const float ground = c.ground(u, w);
      const float foot = ground + kFootingTop;
      if (foot > beamBottom - 0.05f) continue;
      const float h = kPostSize * 0.5f;
      c.box(c.framing, {u - h, foot, w - h}, {u + h, beamBottom, w + h}, kUp);
      const float g = kFootingSize * 0.5f;
      c.box(c.concrete, {u - g, ground - 0.3f, w - g}, {u + g, foot, w + g}, X);
    }
  }
}

/** A guard along a run from a to b (deck frame, u/w): posts no more than kMaxRailPostSpacing apart, and in each bay a cap rail,
 * an upper and a bottom rail and balusters no further apart than a 10 cm sphere can pass. */
void buildGuard(Context& c, glm::vec2 a, glm::vec2 b, float base, std::vector<glm::vec2>& posts) {
  const float length = glm::distance(a, b);
  if (length < 0.05f) return;
  const glm::vec2 dir = (b - a) / length;
  const glm::vec3 grain = c.axisX() * dir.x + c.axisZ() * dir.y;
  const glm::vec2 side(-dir.y, dir.x);
  const auto rail = [&](float y0, float y1, float width, float from, float to) {
    if (to - from < 1e-3f) return;
    const glm::vec2 p0 = a + dir * from;
    const glm::vec2 p1 = a + dir * to;
    const glm::vec2 h = side * (width * 0.5f);
    const std::array<glm::vec2, 4> ring = {p0 - h, p1 - h, p1 + h, p0 + h};
    std::array<glm::vec3, 8> p;
    for (int i = 0; i < 4; ++i) {
      p[i] = c.f.world(ring[i].x, y0, ring[i].y);
      p[4 + i] = c.f.world(ring[i].x, y1, ring[i].y);
    }
    c.meshes[c.trim].solid(p, grain, c.shift());
  };
  const float top = base + kRailHeight;
  const float half = kRailPostSize * 0.5f;
  const float lowRail = base + 0.075f;
  const int bays = std::max(1, static_cast<int>(std::ceil(length / kMaxRailPostSpacing)));
  const float bay = length / static_cast<float>(bays);
  for (int k = 0; k <= bays; ++k) posts.push_back(a + dir * (bay * static_cast<float>(k)));
  for (int k = 0; k < bays; ++k) {
    const float from = bay * static_cast<float>(k) + half;
    const float to = bay * static_cast<float>(k + 1) - half;
    rail(top - kRailBoard, top, kRailCap, from, to);
    rail(top - kRailBoard - kRailDepth, top - kRailBoard, kRailBoard, from, to);
    rail(lowRail, lowRail + kRailDepth, kRailBoard, from, to);
    // Equal gaps, the ones beside the posts included.
    const float clear = to - from;
    const int count = std::max(0, static_cast<int>(std::ceil((clear - kBalusterGap) / (kBalusterSize + kBalusterGap) - 1e-4f)));
    const float gapWidth = (clear - static_cast<float>(count) * kBalusterSize) / static_cast<float>(count + 1);
    for (int i = 1; i <= count; ++i) {
      const float t = from + gapWidth * static_cast<float>(i) + kBalusterSize * (static_cast<float>(i) - 0.5f);
      rail(lowRail + kRailDepth, top - kRailBoard - kRailDepth, kBalusterSize, t - kBalusterSize * 0.5f, t + kBalusterSize * 0.5f);
    }
  }
}

void railPost(Context& c, glm::vec2 p, float bottom, float top, bool light) {
  const float h = kRailPostSize * 0.5f;
  c.box(c.trim, {p.x - h, bottom, p.y - h}, {p.x + h, top, p.y + h}, kUp);
  // A post cap, with a lamp under its lip when the deck has post lights.
  const float cap = 0.065f;
  c.box(c.trim, {p.x - cap, top, p.y - cap}, {p.x + cap, top + 0.03f, p.y + cap}, c.axisX());
  if (!light) return;
  c.box(kLampFinish, {p.x - h - 0.004f, top - 0.035f, p.y - h - 0.004f}, {p.x + h + 0.004f, top - 0.01f, p.y + h + 0.004f}, c.axisX());
  c.lights.push_back({c.f.world(p.x, top - 0.05f, p.y), kWarmLight, 0.12f, 4.0f});
}

/** The guard along one deck edge from a to b (posts at both), opened where the stairs leave it. */
void guardAlong(Context& c, const Edge& e, bool stairsHere, glm::vec2 a, float length, std::vector<glm::vec2>& posts) {
  const float base = c.f.elevation;
  if (length < 0.1f) return;
  Edge stairEdge;
  Gap gap;
  if (stairsHere && stairRun(c.deck, stairEdge, gap) && stairs(c.deck, c.f, c.lot).risers > 0) {
    const float s0 = glm::dot(a - e.start, e.dir);
    const float g0 = std::clamp(gap.from - s0, 0.0f, length);
    const float g1 = std::clamp(gap.to - s0, 0.0f, length);
    if (g0 > 0.05f) buildGuard(c, a, a + e.dir * g0, base, posts);
    else posts.push_back(a);
    if (length - g1 > 0.05f) buildGuard(c, a + e.dir * g1, a + e.dir * length, base, posts);
    else posts.push_back(a + e.dir * length);
  } else {
    buildGuard(c, a, a + e.dir * length, base, posts);
  }
}

void placeRailPosts(Context& c, const std::vector<glm::vec2>& posts) {
  const float base = c.f.elevation;
  std::vector<glm::vec2> unique;
  for (const glm::vec2& p : posts) {
    if (std::none_of(unique.begin(), unique.end(), [&](glm::vec2 q) { return glm::distance(p, q) < 0.05f; })) unique.push_back(p);
  }
  const float bottom = base - kBoardThickness - kJoistDepth * 0.6f;
  for (const glm::vec2& p : unique) railPost(c, p, bottom, base + kRailHeight + 0.06f, c.deck.style & doc::kDeckPostLights);
}

void buildTracedRailings(Context& c) {
  const Object& d = c.deck;
  if (!(d.style & 1u)) return;
  const size_t n = d.outline.size();
  // The guard stands on the boards, its posts square in the corners; next to the house its end post stands just off the wall.
  std::vector<float> inset(n);
  for (size_t i = 0; i < n; ++i) inset[i] = againstHouse(d, i) ? kRailPostSize * 0.5f + 0.01f : kBoardOverhang + kRailPostSize * 0.5f;
  const std::vector<glm::vec2> ring = insetRing(d.outline, inset);
  std::vector<glm::vec2> posts;
  for (size_t i = 0; i < n; ++i) {
    if (againstHouse(d, i)) continue;
    const Edge e = tracedEdge(d, i);
    const glm::vec2 a = ring[i];
    const glm::vec2 b = ring[(i + 1) % n];
    if (glm::dot(b - a, e.dir) <= 0.0f) continue;
    guardAlong(c, e, d.model == i + 1, a, glm::distance(a, b), posts);
  }
  placeRailPosts(c, posts);
}

void buildRailings(Context& c) {
  if (c.deck.traced()) {
    buildTracedRailings(c);
    return;
  }
  const Object& d = c.deck;
  const float base = c.f.elevation;
  const bool lights = d.style & doc::kDeckPostLights;
  const float inset = kBoardOverhang + kRailPostSize * 0.5f;
  std::vector<glm::vec2> posts;
  for (uint32_t s = 0; s < doc::kDeckSideCount; ++s) {
    const auto side = static_cast<DeckSide>(s);
    if (!(d.style & (1u << s))) continue;
    if (side == DeckSide::Back && attached(d)) continue;
    const Edge e = edgeOf(d, side);
    // The run sits on the deck, its posts square to the corners.
    const glm::vec2 a = e.start - e.out * inset + e.dir * inset;
    const float length = e.length - 2.0f * inset;
    if (length < 0.1f) continue;
    // The guard opens only where stairs can actually be built; otherwise it runs on unbroken.
    const Gap gap = stairGap(d, side, e);
    if (gap.open && stairs(d, c.f, c.lot).risers > 0) {
      const float g0 = std::clamp(gap.from - inset, 0.0f, length);
      const float g1 = std::clamp(gap.to - inset, 0.0f, length);
      if (g0 > 0.05f) buildGuard(c, a, a + e.dir * g0, base, posts);
      else posts.push_back(a);
      if (length - g1 > 0.05f) buildGuard(c, a + e.dir * g1, a + e.dir * length, base, posts);
      else posts.push_back(a + e.dir * length);
    } else {
      buildGuard(c, a, a + e.dir * length, base, posts);
    }
  }
  // Shared corner posts once each.
  std::vector<glm::vec2> unique;
  for (const glm::vec2& p : posts) {
    if (std::none_of(unique.begin(), unique.end(), [&](glm::vec2 q) { return glm::distance(p, q) < 0.05f; })) unique.push_back(p);
  }
  const float bottom = base - kBoardThickness - kJoistDepth * 0.6f;
  for (const glm::vec2& p : unique) railPost(c, p, bottom, base + kRailHeight + 0.06f, lights);
}

void buildStairs(Context& c) {
  const Object& d = c.deck;
  if (d.model == doc::kNoStairs) return;
  const Stairs run = stairs(d, c.f, c.lot);
  if (run.risers < 1) return;
  Edge e;
  Gap gap;
  if (!stairRun(d, e, gap)) return;
  const glm::vec2 left = e.start + e.dir * gap.from;
  const glm::vec2 right = e.start + e.dir * gap.to;
  const glm::vec3 out3 = c.axisX() * e.out.x + c.axisZ() * e.out.y;
  const glm::vec3 dir3 = c.axisX() * e.dir.x + c.axisZ() * e.dir.y;
  const float top = c.f.elevation;
  const float width = gap.to - gap.from;
  const auto riser = [&](float near, float y0, float y1, bool lamp) {
    const glm::vec2 r0 = left + e.out * near;
    const glm::vec2 ring[4] = {r0, r0 + e.dir * width, r0 + e.dir * width + e.out * 0.02f, r0 + e.out * 0.02f};
    std::array<glm::vec3, 8> p;
    for (int i = 0; i < 4; ++i) {
      p[i] = c.f.world(ring[i].x, y0, ring[i].y);
      p[4 + i] = c.f.world(ring[i].x, y1, ring[i].y);
    }
    c.meshes[c.trim].solid(p, dir3, c.shift());
    if (!lamp) return;
    // A small recessed step light in the riser, centred.
    const glm::vec2 m = r0 + e.dir * (width * 0.5f) + e.out * 0.02f;
    const glm::vec3 centre = c.f.world(m.x, (y0 + y1) * 0.5f, m.y);
    const glm::vec3 u = dir3 * 0.05f;
    const glm::vec3 v = kUp * 0.012f;
    const glm::vec3 o = out3 * 0.004f;
    const std::array<glm::vec3, 8> q = {centre - u - v - o, centre + u - v - o, centre + u - v + o, centre - u - v + o,
                                        centre - u + v - o, centre + u + v - o, centre + u + v + o, centre - u + v + o};
    c.meshes[kLampFinish].solid(q, dir3, {0.0f, 0.0f});
    c.lights.push_back({centre + out3 * 0.08f, kWarmLight, 0.04f, 1.6f});
  };
  const bool stepLights = d.style & doc::kDeckStairLights;
  // Treads: two boards each, the outer one with a 25 mm nosing past the riser below.
  for (int k = 1; k < run.risers; ++k) {
    const float y = top - static_cast<float>(k) * run.rise;
    const float near = static_cast<float>(k - 1) * run.run;
    for (int b = 0; b < 2; ++b) {
      const float w0 = near + static_cast<float>(b) * (run.run * 0.5f);
      const float w1 = near + static_cast<float>(b + 1) * (run.run * 0.5f) - kBoardGap + (b == 1 ? kNosing : 0.0f);
      const glm::vec2 p0 = left + e.out * w0;
      const glm::vec2 p1 = left + e.out * w1;
      const std::vector<glm::vec3> outline = {c.f.world(p0.x, y - kBoardThickness, p0.y), c.f.world(p1.x, y - kBoardThickness, p1.y),
                                              c.f.world(p1.x + e.dir.x * width, y - kBoardThickness, p1.y + e.dir.y * width),
                                              c.f.world(p0.x + e.dir.x * width, y - kBoardThickness, p0.y + e.dir.y * width)};
      c.meshes[c.boards].prism(outline, kBoardThickness, dir3, c.shift());
    }
    riser(near, y, y + run.rise - kBoardThickness, stepLights);
  }
  // The last riser stands on the landing.
  const float length = static_cast<float>(run.risers - 1) * run.run;
  riser(length, run.foot, run.foot + run.rise - kBoardThickness, false);
  // Stringers: closed ones at the sides, rising a little past the nosings; cut ones every 40 cm between, under the treads.
  const int count = std::max(2, static_cast<int>(std::ceil(width / 0.4f)) + 1);
  const float slope = run.rise / run.run;
  for (int i = 0; i < count; ++i) {
    const bool outer = i == 0 || i == count - 1;
    const float t = outer ? (i == 0 ? 0.02f : width - 0.02f) : width * static_cast<float>(i) / static_cast<float>(count - 1);
    const glm::vec2 s0 = left + e.dir * t;
    const glm::vec2 s1 = s0 + e.out * (length + (outer ? 0.03f : 0.0f));
    const float lift = outer ? 0.04f : -run.rise;
    const float y0 = top - kBoardThickness + lift;
    const float y1 = y0 - slope * glm::distance(s0, s1);
    c.sloped(outer ? c.trim : c.framing, c.f.world(s0.x, y0, s0.y), c.f.world(s1.x, y1, s1.y), 0.04f, outer ? 0.3f : 0.24f);
  }
  // A concrete pad at the foot.
  {
    const float near = length - 0.05f;
    const glm::vec2 lo = left - e.dir * kPadMargin + e.out * near;
    std::vector<glm::vec3> outline;
    // Level on top at the foot, deep enough to meet the lowest ground under it.
    const float depth = std::max(0.12f, run.foot - run.padBottom + 0.12f);
    for (const glm::vec2 q : {lo, lo + e.dir * (width + 2.0f * kPadMargin), lo + e.dir * (width + 2.0f * kPadMargin) + e.out * kPadDepth,
                              lo + e.out * kPadDepth}) {
      outline.push_back(c.f.world(q.x, run.foot + 0.02f - depth, q.y));
    }
    c.meshes[c.concrete].prism(outline, depth, dir3, c.shift());
  }
  // Handrails on both sides of a run with more than a few risers.
  if (run.risers <= kHandrailRisers) return;
  const float railLength = length + 0.1f;
  for (const glm::vec2 edgePoint : {left, right}) {
    const glm::vec2 inward = edgePoint == left ? e.dir : -e.dir;
    const glm::vec2 s0 = edgePoint + inward * (kRailPostSize * 0.5f + 0.01f);
    const glm::vec2 s1 = s0 + e.out * (railLength - 0.1f);
    const float y1 = run.foot + run.rise;
    const float h = kRailPostSize * 0.5f;
    c.box(c.trim, {s1.x - h, run.foot + 0.02f, s1.y - h}, {s1.x + h, y1 + 0.95f, s1.y + h}, kUp);
    const glm::vec3 a = c.f.world(s0.x, top + 0.9f, s0.y);
    const glm::vec3 b = c.f.world(s1.x, y1 + 0.9f, s1.y);
    c.sloped(c.trim, a, b, kRailBoard * 1.4f, kRailBoard * 1.2f);
    const glm::vec3 a2 = c.f.world(s0.x, top + 0.18f, s0.y);
    const glm::vec3 b2 = c.f.world(s1.x, y1 + 0.18f, s1.y);
    c.sloped(c.trim, a2, b2, kRailBoard, kRailDepth * 0.8f);
    const float horizontal = glm::distance(s0, s1);
    const int count2 = std::max(0, static_cast<int>(std::floor(horizontal / (kBalusterSize + kBalusterGap))));
    for (int i = 1; i <= count2; ++i) {
      const float f = static_cast<float>(i) / static_cast<float>(count2 + 1);
      const glm::vec2 q = s0 + (s1 - s0) * f;
      const float y = glm::mix(top, y1, f);
      const float hb = kBalusterSize * 0.5f;
      c.box(c.trim, {q.x - hb, y + 0.18f, q.y - hb}, {q.x + hb, y + 0.9f - kRailBoard * 1.2f, q.y + hb}, kUp);
    }
    if (!stairSideRailed(c.deck)) {
      c.box(c.trim, {s0.x - h, top - kBoardThickness - kJoistDepth * 0.6f, s0.y - h}, {s0.x + h, top + 0.95f, s0.y + h}, kUp);
    }
  }
}

}

Frame frame(const Object& deck, const Object* wall) {
  Frame f;
  f.elevation = deck.position.y;
  if (attached(deck) && wall) {
    const float length = wall->length();
    const glm::vec2 d = length > 1e-6f ? (wall->b - wall->a) / length : glm::vec2(1.0f, 0.0f);
    const glm::vec2 n(-d.y, d.x);
    const glm::vec2 out = n * (deck.position.z < 0.0f ? -1.0f : 1.0f);
    const glm::vec2 ledger = wall->a + d * deck.position.x + out * (wall->thickness * 0.5f);
    f.z = out;
    f.x = {out.y, -out.x};
    f.centre = ledger + out * (deck.size.z * 0.5f);
    f.yawDegrees = glm::degrees(std::atan2(out.x, out.y));
  } else {
    const float yaw = glm::radians(deck.yawDegrees);
    f.x = {std::cos(yaw), -std::sin(yaw)};
    f.z = {std::sin(yaw), std::cos(yaw)};
    f.centre = {deck.position.x, deck.position.z};
    f.yawDegrees = deck.yawDegrees;
  }
  return f;
}

std::array<glm::vec2, 4> corners(const Object& deck, const Frame& f) {
  const float hw = deck.size.x * 0.5f;
  const float hd = deck.size.z * 0.5f;
  return {f.world(-hw, -hd), f.world(hw, -hd), f.world(hw, hd), f.world(-hw, hd)};
}

Object detached(const Object& deck, const Object& wall) {
  const Frame f = frame(deck, &wall);
  Object out = deck;
  out.host = doc::kNoObject;
  out.level = 0;
  out.position = {f.centre.x, deck.position.y, f.centre.y};
  out.yawDegrees = doc::normalizeYaw(f.yawDegrees);
  return out;
}

namespace {

/** The highest and lowest ground under a rectangle beside a deck side: `width` along the side from `from`, and `near` to `far`
 * out from it. Sampled at least every 5 cm each way, corners included: the ground is flat between its 0.5 m grid samples
 * within each triangle, so this is within millimetres of the true extremes. */
glm::vec2 groundUnder(const doc::Lot& lot, const Frame& f, const Edge& e, float from, float width, float near, float far) {
  const int across = std::max(1, static_cast<int>(std::ceil(width / 0.05f)));
  const int along = std::max(1, static_cast<int>(std::ceil((far - near) / 0.05f)));
  glm::vec2 range(1e9f, -1e9f);
  for (int i = 0; i <= across; ++i) {
    const glm::vec2 base = e.start + e.dir * (from + width * static_cast<float>(i) / static_cast<float>(across));
    for (int j = 0; j <= along; ++j) {
      const glm::vec2 p = base + e.out * (near + (far - near) * static_cast<float>(j) / static_cast<float>(along));
      const float h = doc::groundHeight(lot, f.world(p.x, p.y));
      range.x = std::min(range.x, h);
      range.y = std::max(range.y, h);
    }
  }
  return range;
}

}

Stairs stairs(const Object& deck, const Frame& f, const doc::Lot& lot) {
  Stairs out;
  Edge e;
  Gap gap;
  if (!stairRun(deck, e, gap)) return out;
  const float width = gap.to - gap.from;
  // Try each riser count from the fewest: the first whose landing pad lies low enough for risers of at most kMaxRise, with no
  // part of any tread (nosing included) in the ground on the way down, is the run a builder would choose. The foot is the
  // highest ground under the pad, so the pad is never buried; ground too steep for any run within kMaxRisers gets no stairs.
  for (int risers = 1; risers <= kMaxRisers; ++risers) {
    const float length = static_cast<float>(risers - 1) * kTread;
    const glm::vec2 pad = groundUnder(lot, f, e, gap.from - kPadMargin, width + 2.0f * kPadMargin, length - 0.05f, length + kPadDepth);
    const float foot = pad.y;
    const float height = f.elevation - foot;
    if (risers == 1 && height < 0.05f) return out;
    if (height < 0.05f || height > static_cast<float>(risers) * kMaxRise + 1e-5f) continue;
    const float rise = std::min(kMaxRise, height / static_cast<float>(risers));
    bool clear = true;
    for (int tread = 1; tread < risers && clear; ++tread) {
      const float near = static_cast<float>(tread - 1) * kTread;
      const float underside = f.elevation - rise * static_cast<float>(tread) - kBoardThickness;
      clear = groundUnder(lot, f, e, gap.from, width, near, near + kTread + kNosing).y <= underside;
    }
    if (!clear) continue;
    out.risers = risers;
    out.rise = height / static_cast<float>(risers);
    out.run = kTread;
    out.foot = foot;
    out.padBottom = pad.x;
    return out;
  }
  return out;
}

Geometry build(const Object& deck, const Object* wall, const doc::Lot& lot) {
  Geometry out;
  const Frame f = frame(deck, wall);
  Context c{deck, f, lot, {}, {}, deck.finish, deck.finish2};
  c.seed = hash(deck.id * 7919u + 17u);
  if (deck.traced()) {
    buildTracedBoards(c);
    buildTracedFrame(c);
  } else {
    buildBoards(c);
    buildFrame(c);
  }
  buildRailings(c);
  buildStairs(c);
  for (auto& [finish, mesh] : c.meshes.byFinish) {
    if (!mesh.empty()) out.meshes.emplace_back(finish, std::move(mesh));
  }
  out.lights = std::move(c.lights);
  return out;
}

Geometry buildSimple(const Object& deck, const Object* wall) {
  Geometry out;
  const Frame f = frame(deck, wall);
  const doc::Lot flat{};
  Context c{deck, f, flat, {}, {}, deck.finish, deck.finish2};
  const float hw = deck.size.x * 0.5f;
  const float hd = deck.size.z * 0.5f;
  if (deck.traced()) {
    const float y0 = f.elevation - kBoardThickness - kJoistDepth;
    const float y1 = f.elevation;
    Mesher mesher = c.meshes[c.boards];
    const glm::vec3 grain = c.axisX();
    for (const auto& t : geom::triangulate(deck.outline)) {
      const glm::vec2 p[3] = {deck.outline[t[0]], deck.outline[t[1]], deck.outline[t[2]]};
      mesher.triangle(f.world(p[0].x, y1, p[0].y), f.world(p[1].x, y1, p[1].y), f.world(p[2].x, y1, p[2].y), kUp, grain, {0.0f, 0.0f});
      mesher.triangle(f.world(p[0].x, y0, p[0].y), f.world(p[1].x, y0, p[1].y), f.world(p[2].x, y0, p[2].y), -kUp, grain, {0.0f, 0.0f});
    }
    for (size_t i = 0; i < deck.outline.size(); ++i) {
      const Edge e = tracedEdge(deck, i);
      const glm::vec2 b = e.start + e.dir * e.length;
      mesher.quad(f.world(e.start.x, y0, e.start.y), f.world(b.x, y0, b.y), f.world(b.x, y1, b.y), f.world(e.start.x, y1, e.start.y),
                  c.axisX() * e.out.x + c.axisZ() * e.out.y, grain, {0.0f, 0.0f});
    }
  } else {
    c.box(c.boards, {-hw, f.elevation - kBoardThickness - kJoistDepth, -hd}, {hw, f.elevation, hd}, c.axisX());
  }
  for (auto& [finish, mesh] : c.meshes.byFinish) {
    if (!mesh.empty()) out.meshes.emplace_back(finish, std::move(mesh));
  }
  return out;
}

}
