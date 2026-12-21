#include "doc/Roof.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <iterator>
#include <limits>
#include <map>
#include <utility>

#include <clipper2/clipper.h>
#include <glm/gtc/constants.hpp>
#include <mapbox/earcut.hpp>

#include "doc/ArchMesh.h"
#include "doc/Terrain.h"

namespace hb::arch {

namespace {

using namespace mesh;
using doc::Object;
using doc::ObjectKind;
using doc::RoofStyle;
using glm::dvec2;
using glm::dvec3;

constexpr double kRoofThickness = 0.14;
constexpr double kFlatThickness = 0.22;
// Other solids are shrunk by this much before cutting, so a face that only touches one keeps its edge; seams overlap by it.
constexpr double kShrink = 1e-4;
constexpr double kOnPlane = 2e-3;
constexpr double kClipperScale = 1e5;
// Leftover pieces thinner than twice this (in Clipper units, 0.1 mm) are dropped.
constexpr double kSliver = 10.0;
constexpr double kFar = 1000.0;
constexpr double kHullDepth = 50.0;
constexpr double kInfinity = std::numeric_limits<double>::infinity();
const dvec3 kUpD(0.0, 1.0, 0.0);

/** The roof's frame: x along the ridge, y up from the eaves' base, z across. */
struct Frame {
  dvec3 origin{0.0};
  dvec3 X{1.0, 0.0, 0.0};
  dvec3 Z{0.0, 0.0, 1.0};

  dvec3 at(double x, double y, double z) const { return origin + X * x + kUpD * y + Z * z; }
};

/** A roof face in the roof's frame: y <= a + bx·x + bz·z. */
struct Top {
  double a = 0.0;
  double bx = 0.0;
  double bz = 0.0;
};

struct Rect {
  double x0 = 0.0, x1 = 0.0, z0 = 0.0, z1 = 0.0;
};

struct LocalPiece {
  std::vector<Top> tops;
  Rect core;
  Rect shell;
};

struct Shape {
  Frame frame;
  double halfLength = 0.0;
  double halfSpan = 0.0;
  std::vector<LocalPiece> pieces;
};

HalfSpace worldHalf(const Frame& frame, dvec3 normal, double d) {
  const double length = glm::length(normal);
  normal /= length;
  d /= length;
  const dvec3 n = frame.X * normal.x + kUpD * normal.y + frame.Z * normal.z;
  return {n, d + glm::dot(n, frame.origin)};
}

double side(const HalfSpace& h, dvec3 p) { return glm::dot(h.n, p) - h.d; }

/** Keeps the part of a convex polygon where side(h, p) <= slack. */
std::vector<dvec3> clip(const std::vector<dvec3>& polygon, const HalfSpace& h, double slack) {
  std::vector<dvec3> out;
  for (size_t i = 0; i < polygon.size(); ++i) {
    const dvec3 p = polygon[i];
    const dvec3 q = polygon[(i + 1) % polygon.size()];
    const double sp = side(h, p) - slack;
    const double sq = side(h, q) - slack;
    if (sp <= 0.0) out.push_back(p);
    if ((sp < 0.0 && sq > 0.0) || (sp > 0.0 && sq < 0.0)) out.push_back(p + (q - p) * (sp / (sp - sq)));
  }
  return out;
}

double polygonArea(const std::vector<dvec3>& polygon, dvec3 normal) {
  dvec3 sum(0.0);
  for (size_t i = 0; i < polygon.size(); ++i) sum += glm::cross(polygon[i], polygon[(i + 1) % polygon.size()]);
  return 0.5 * std::abs(glm::dot(sum, normal));
}

dvec3 centroidOf(const std::vector<dvec3>& polygon) {
  dvec3 sum(0.0);
  for (const dvec3& p : polygon) sum += p;
  return polygon.empty() ? sum : sum / static_cast<double>(polygon.size());
}

/** The face of a convex volume on half-space `index`, as a convex polygon; empty when the volume only touches the plane. */
std::vector<dvec3> facePolygon(const ConvexVolume& volume, size_t index) {
  const HalfSpace& h = volume[index];
  const dvec3 u = glm::normalize(std::abs(h.n.y) < 0.9 ? glm::cross(kUpD, h.n) : glm::cross(dvec3(1.0, 0.0, 0.0), h.n));
  const dvec3 w = glm::cross(h.n, u);
  const dvec3 c = h.n * h.d;
  std::vector<dvec3> polygon{c - u * kFar - w * kFar, c + u * kFar - w * kFar, c + u * kFar + w * kFar, c - u * kFar + w * kFar};
  for (size_t i = 0; i < volume.size() && polygon.size() >= 3; ++i) {
    if (i != index) polygon = clip(polygon, volume[i], 0.0);
  }
  if (polygon.size() < 3 || polygonArea(polygon, h.n) < 1e-6) return {};
  return polygon;
}

ConvexVolume localVolume(const Frame& frame, const std::vector<Top>& tops, const Rect& rect, double bottom) {
  ConvexVolume volume;
  for (const Top& top : tops) volume.push_back(worldHalf(frame, {-top.bx, 1.0, -top.bz}, top.a));
  volume.push_back(worldHalf(frame, {1.0, 0.0, 0.0}, rect.x1));
  volume.push_back(worldHalf(frame, {-1.0, 0.0, 0.0}, -rect.x0));
  volume.push_back(worldHalf(frame, {0.0, 0.0, 1.0}, rect.z1));
  volume.push_back(worldHalf(frame, {0.0, 0.0, -1.0}, -rect.z0));
  volume.push_back(worldHalf(frame, {0.0, -1.0, 0.0}, -bottom));
  return volume;
}

/** The roofing under a face: between the face and the face lowered by `thickness`, inside the face's outline seen from above. */
ConvexVolume slabUnder(const std::vector<dvec3>& face, const HalfSpace& top, double thickness) {
  ConvexVolume volume{top, {-top.n, -(top.d - top.n.y * thickness)}};
  const dvec3 centre = centroidOf(face);
  for (size_t i = 0; i < face.size(); ++i) {
    const dvec3 a = face[i];
    const dvec3 b = face[(i + 1) % face.size()];
    dvec3 m = glm::cross(b - a, kUpD);
    if (glm::dot(m, m) < 1e-12) continue;
    m = glm::normalize(m);
    if (glm::dot(m, centre - a) > 0.0) m = -m;
    volume.push_back({m, glm::dot(m, a)});
  }
  return volume;
}

bool hipLike(RoofStyle style) { return style == RoofStyle::Hip || style == RoofStyle::Mansard || style == RoofStyle::DutchGable; }

Shape shapeOf(const Object& roof) {
  Shape shape;
  const auto style = static_cast<RoofStyle>(roof.style < doc::kRoofStyleCount ? roof.style : 0);
  double length = roof.size.x;
  double span = roof.size.z;
  double yaw = glm::radians(static_cast<double>(roof.yawDegrees));
  // Hipped styles run their ridge along the longer side.
  if (hipLike(style) && span > length) {
    std::swap(length, span);
    yaw += glm::half_pi<double>();
  }
  shape.frame.origin = dvec3(roof.position);
  shape.frame.X = dvec3(std::cos(yaw), 0.0, -std::sin(yaw));
  shape.frame.Z = dvec3(std::sin(yaw), 0.0, std::cos(yaw));
  const double hl = length * 0.5;
  const double hs = span * 0.5;
  shape.halfLength = hl;
  shape.halfSpan = hs;
  const double o = roof.overhang;
  const double pitch = std::clamp(static_cast<double>(roof.pitch), 0.0, static_cast<double>(doc::kMaxPitch));
  const double s = std::tan(glm::radians(pitch));
  const Rect core{-hl, hl, -hs, hs};
  const Rect shell{-hl - o, hl + o, -hs - o, hs + o};
  const std::vector<Top> gable{{hs * s, 0.0, -s}, {hs * s, 0.0, s}};
  switch (style) {
    case RoofStyle::Gable:
      shape.pieces.push_back({gable, core, shell});
      break;
    case RoofStyle::Hip:
      shape.pieces.push_back({{gable[0], gable[1], {hl * s, -s, 0.0}, {hl * s, s, 0.0}}, core, shell});
      break;
    case RoofStyle::Shed:
      shape.pieces.push_back({{{hs * s, 0.0, -s}}, core, shell});
      break;
    case RoofStyle::Flat:
      shape.pieces.push_back({{{kFlatThickness, 0.0, 0.0}}, core, shell});
      break;
    case RoofStyle::Gambrel:
    case RoofStyle::Mansard: {
      // A steep lower slope over the outer quarter of the span on each side, then the chosen pitch up to the ridge.
      const double steep = std::tan(glm::radians(std::min(pitch + 30.0, 75.0)));
      const double inset = hs * 0.5;
      const double knee = inset * steep;
      std::vector<Top> tops{{hs * steep, 0.0, -steep}, {hs * steep, 0.0, steep}, {knee + inset * s, 0.0, -s}, {knee + inset * s, 0.0, s}};
      if (style == RoofStyle::Mansard) {
        tops.insert(tops.end(), {{hl * steep, -steep, 0.0}, {hl * steep, steep, 0.0}, {knee + (hl - inset) * s, -s, 0.0}, {knee + (hl - inset) * s, s, 0.0}});
      }
      shape.pieces.push_back({tops, core, shell});
      break;
    }
    case RoofStyle::Saltbox: {
      // The ridge a third of the span towards the front (+z): the long back slope at the chosen pitch, the short front one steeper.
      const double ridge = hs / 3.0;
      const double front = 2.0 * s;
      const double height = (hs + ridge) * s;
      shape.pieces.push_back({{{height + front * ridge, 0.0, -front}, {height - s * ridge, 0.0, s}}, core, shell});
      break;
    }
    case RoofStyle::DutchGable: {
      // A hip roof whose ends stop at a small gable: a gable block between the gablets on a full-length hip.
      const double inset = std::min(hs * 0.5, hl * 0.45);
      shape.pieces.push_back({gable, {-(hl - inset), hl - inset, -hs, hs}, {-(hl - inset), hl - inset, -hs - o, hs + o}});
      shape.pieces.push_back({{gable[0], gable[1], {hl * s, -s, 0.0}, {hl * s, s, 0.0}}, core, shell});
      break;
    }
    case RoofStyle::Butterfly:
      // Two sheds falling to a valley along the middle.
      shape.pieces.push_back({{{0.0, 0.0, -s}}, {-hl, hl, -hs, 0.0}, {-hl - o, hl + o, -hs - o, 0.0}});
      shape.pieces.push_back({{{0.0, 0.0, s}}, {-hl, hl, 0.0, hs}, {-hl - o, hl + o, 0.0, hs + o}});
      break;
  }
  return shape;
}

/** Whether (x, z) is inside the volume's vertical sides. */
bool overFootprint(const ConvexVolume& volume, dvec2 point) {
  for (const HalfSpace& h : volume) {
    if (std::abs(h.n.y) > 1e-9) continue;
    if (h.n.x * point.x + h.n.z * point.y > h.d + 1e-9) return false;
  }
  return true;
}

/** Height of the volume's top over (x, z), or -infinity when the point is outside its footprint. */
double topOver(const ConvexVolume& volume, dvec2 point) {
  if (!overFootprint(volume, point)) return -kInfinity;
  double top = kInfinity;
  for (const HalfSpace& h : volume) {
    if (h.n.y > 1e-9) top = std::min(top, (h.d - h.n.x * point.x - h.n.z * point.y) / h.n.y);
  }
  return top;
}

RoofPiece makePiece(const Frame& frame, const LocalPiece& local, double footLocal, double thickness) {
  RoofPiece piece;
  piece.topCount = local.tops.size();
  piece.core = localVolume(frame, local.tops, local.core, footLocal);
  piece.hull = localVolume(frame, local.tops, local.shell, -kHullDepth);
  for (size_t i = 0; i < piece.topCount; ++i) {
    std::vector<dvec3> face = facePolygon(piece.hull, i);
    if (face.empty()) continue;
    piece.slabs.push_back(slabUnder(face, piece.hull[i], thickness + 0.01));
    piece.faces.push_back(std::move(face));
    piece.faceOf.push_back(i);
  }
  return piece;
}

/** Where the window goes in a dormer's front wall: as wide as suits the dormer, from just above the roof below to under the eaves. */
std::vector<dvec3> dormerWindow(const RoofSolid& solid, const Shape& shape, const std::vector<RoofSolid>& solids) {
  const LocalPiece& front = shape.pieces.front();
  const double hl = front.core.x1;
  const double span = front.core.z1 - front.core.z0;
  const double width = std::min(std::clamp(span * 0.55, 0.45, 1.4), span - 0.3);
  if (width < 0.45) return {};
  const double base = solid.object->position.y;
  double sill = solid.foot;
  double room = kInfinity;
  for (const double z : {-width * 0.5, 0.0, width * 0.5}) {
    const dvec3 p = shape.frame.at(hl + 0.02, 0.0, z);
    sill = std::max(sill, roofSurfaceAt(solids, {p.x, p.z}, solid.object));
    if (z == 0.0) continue;
    double top = kInfinity;
    for (const Top& t : front.tops) top = std::min(top, t.a + t.bx * hl + t.bz * z);
    room = std::min(room, base + top - 0.1);
  }
  sill += 0.12;
  const double top = std::min(sill + 1.2, room);
  if (top - sill < 0.35) return {};
  return {shape.frame.at(hl, sill - base, -width * 0.5), shape.frame.at(hl, sill - base, width * 0.5), shape.frame.at(hl, top - base, width * 0.5),
    shape.frame.at(hl, top - base, -width * 0.5)};
}

// ---- Cutting faces against other solids ----

struct Blocker {
  size_t roof = 0;
  size_t piece = 0;
  bool core = false;
  const ConvexVolume* volume = nullptr;
  const RoofPiece* owner = nullptr;
};

/**
 * The part of a convex polygon on plane `plane` inside `volume`. A face lying on one of the volume's own faces (the same plane, the same
 * way up) is inside when the other wins (`keep` false) and outside when this one does, so coplanar faces are drawn once.
 */
std::vector<dvec3> insidePart(const std::vector<dvec3>& polygon, const HalfSpace& plane, const ConvexVolume& volume, bool keep) {
  std::vector<dvec3> out = polygon;
  for (const HalfSpace& h : volume) {
    double slack = -kShrink;
    if (glm::length(h.n - plane.n) < 1e-5 && std::abs(h.d - plane.d) < 1e-4) slack = keep ? -kShrink : kShrink;
    out = clip(out, h, slack);
    if (out.size() < 3) return {};
  }
  return out;
}

std::vector<std::vector<dvec3>> overhangParts(const std::vector<dvec3>& face, const RoofPiece& piece) {
  std::vector<std::vector<dvec3>> parts;
  std::vector<dvec3> rest = face;
  for (size_t v = piece.topCount; v < piece.topCount + 4 && rest.size() >= 3; ++v) {
    const HalfSpace& inner = piece.core[v];
    std::vector<dvec3> out = clip(rest, HalfSpace{-inner.n, -inner.d}, 0.0);
    if (out.size() >= 3) parts.push_back(std::move(out));
    rest = clip(rest, inner, 0.0);
  }
  return parts;
}

/** Above a piece's footprint, overhang included, and under its roof surface. */
ConvexVolume underRoof(const RoofPiece& piece) {
  return ConvexVolume(piece.hull.begin(), piece.hull.begin() + static_cast<std::ptrdiff_t>(piece.topCount + 4));
}

/** Plane coordinates for a face, so Clipper2 and earcut work in 2D. */
struct Basis {
  dvec3 origin{0.0};
  dvec3 u{1.0, 0.0, 0.0};
  dvec3 w{0.0, 0.0, 1.0};

  dvec2 to(dvec3 p) const { return {glm::dot(p - origin, u), glm::dot(p - origin, w)}; }
  dvec3 from(dvec2 q) const { return origin + u * q.x + w * q.y; }
};

Basis basisOf(const HalfSpace& h, dvec3 origin) {
  Basis basis;
  basis.origin = origin;
  basis.u = glm::normalize(std::abs(h.n.y) < 0.9 ? glm::cross(kUpD, h.n) : glm::cross(dvec3(1.0, 0.0, 0.0), h.n));
  basis.w = glm::cross(h.n, basis.u);
  return basis;
}

/** An outline and its holes, in plane coordinates. */
using Region = std::vector<std::vector<dvec2>>;

Clipper2Lib::Path64 toPath(const std::vector<dvec2>& points) {
  Clipper2Lib::Path64 path;
  path.reserve(points.size());
  for (const dvec2 p : points) path.emplace_back(std::llround(p.x * kClipperScale), std::llround(p.y * kClipperScale));
  return path;
}

std::vector<dvec2> fromPath(const Clipper2Lib::Path64& path) {
  std::vector<dvec2> points;
  points.reserve(path.size());
  for (const auto& p : path) points.emplace_back(static_cast<double>(p.x) / kClipperScale, static_cast<double>(p.y) / kClipperScale);
  return points;
}

void collectRegions(const Clipper2Lib::PolyPath64& node, std::vector<Region>& out) {
  for (const auto& outer : node) {
    if (std::abs(Clipper2Lib::Area(outer->Polygon())) < 1e-6 * kClipperScale * kClipperScale) continue;
    Region region{fromPath(outer->Polygon())};
    for (const auto& hole : *outer) {
      region.push_back(fromPath(hole->Polygon()));
      collectRegions(*hole, out);
    }
    out.push_back(std::move(region));
  }
}

std::vector<Region> subtract(const std::vector<dvec2>& subject, const std::vector<std::vector<dvec2>>& cutters) {
  if (cutters.empty()) return {Region{subject}};
  Clipper2Lib::Paths64 clips;
  for (const auto& cutter : cutters) clips.push_back(toPath(cutter));
  Clipper2Lib::Paths64 left = Clipper2Lib::Difference({toPath(subject)}, clips, Clipper2Lib::FillRule::NonZero);
  // Where a cut runs along the face's own edge, the difference can join the pieces left over by zero-width bridges, which earcut
  // would fill across. Shrinking by a hair and growing back (an opening) drops bridges and slivers and keeps every real corner.
  left = Clipper2Lib::InflatePaths(left, -kSliver, Clipper2Lib::JoinType::Miter, Clipper2Lib::EndType::Polygon, 10.0);
  left = Clipper2Lib::InflatePaths(left, kSliver, Clipper2Lib::JoinType::Miter, Clipper2Lib::EndType::Polygon, 10.0);
  Clipper2Lib::Clipper64 clipper;
  clipper.AddSubject(left);
  Clipper2Lib::PolyTree64 tree;
  clipper.Execute(Clipper2Lib::ClipType::Union, Clipper2Lib::FillRule::NonZero, tree);
  std::vector<Region> out;
  collectRegions(tree, out);
  return out;
}

glm::vec3 f3(dvec3 p) { return glm::vec3(p); }

/** Triangulates a region (holes and all) with earcut, lifted onto the plane and moved by `offset`. */
void fillRegion(Builder builder, const Basis& basis, const Region& region, dvec3 normal, dvec3 offset = dvec3(0.0)) {
  using Point = std::array<double, 2>;
  std::vector<std::vector<Point>> rings;
  std::vector<dvec2> flat;
  for (const auto& loop : region) {
    std::vector<Point> ring;
    for (const dvec2 p : loop) {
      ring.push_back({p.x, p.y});
      flat.push_back(p);
    }
    rings.push_back(std::move(ring));
  }
  const std::vector<uint32_t> indices = mapbox::earcut<uint32_t>(rings);
  for (size_t i = 0; i + 2 < indices.size(); i += 3) {
    builder.triangle(f3(basis.from(flat[indices[i]]) + offset), f3(basis.from(flat[indices[i + 1]]) + offset), f3(basis.from(flat[indices[i + 2]]) + offset),
      f3(normal));
  }
}

/** Parameter range [t0, t1] of p → q inside the (shrunk) volume; false when it misses. */
bool segmentInside(dvec3 p, dvec3 q, const ConvexVolume& volume, double& t0, double& t1) {
  t0 = 0.0;
  t1 = 1.0;
  for (const HalfSpace& h : volume) {
    const double sp = side(h, p) + kShrink;
    const double sq = side(h, q) + kShrink;
    if (sp > 0.0 && sq > 0.0) return false;
    if (sp > 0.0 || sq > 0.0) {
      const double t = sp / (sp - sq);
      if (sp > 0.0) t0 = std::max(t0, t);
      else t1 = std::min(t1, t);
    }
  }
  return t1 - t0 > 1e-9;
}

/** [0, 1] less the given ranges. */
std::vector<std::pair<double, double>> remaining(std::vector<std::pair<double, double>> cuts) {
  std::sort(cuts.begin(), cuts.end());
  std::vector<std::pair<double, double>> out;
  double at = 0.0;
  for (const auto& [a, b] : cuts) {
    if (a > at) out.emplace_back(at, std::min(a, 1.0));
    at = std::max(at, b);
    if (at >= 1.0) break;
  }
  if (at < 1.0) out.emplace_back(at, 1.0);
  return out;
}

// ---- Trim ----

/** A box gutter hung off the fascia along a → b, with a downspout to the ground at the b end (and the a end on long runs). */
void gutter(Builder builder, const doc::Document& document, dvec3 a, dvec3 b, dvec3 out, bool downspouts) {
  constexpr double kWidth = 0.13;
  constexpr double kTop = 0.02;
  constexpr double kDepth = 0.11;
  const dvec3 along = b - a;
  const double length = glm::length(along);
  if (length < 0.1) return;
  const dvec3 e = along / length;
  const dvec3 floor = a - kUpD * (kTop + kDepth);
  const auto twoSided = [&](dvec3 p, dvec3 u, dvec3 v, dvec3 n) {
    builder.quad(f3(p), f3(u), f3(v), f3(n));
    builder.quad(f3(p), f3(u), f3(v), f3(-n));
  };
  twoSided(floor, along, out * kWidth, kUpD);
  twoSided(floor + out * kWidth, along, kUpD * kDepth, out);
  twoSided(floor, out * kWidth, kUpD * kDepth, -e);
  twoSided(floor + along, out * kWidth, kUpD * kDepth, e);
  if (!downspouts) return;
  std::vector<dvec3> spots{b - e * 0.12 + out * (kWidth * 0.5)};
  if (length > 12.0) spots.push_back(a + e * 0.12 + out * (kWidth * 0.5));
  for (const dvec3 spot : spots) {
    const double ground = doc::groundHeight(document.lot, glm::vec2(static_cast<float>(spot.x), static_cast<float>(spot.z)));
    const double top = floor.y;
    if (top - ground < 0.3) continue;
    builder.box(glm::vec3(static_cast<float>(spot.x), 0.0f, static_cast<float>(spot.z)), f3(e), f3(out), glm::vec3(-0.035f, static_cast<float>(ground), -0.035f),
      glm::vec3(0.035f, static_cast<float>(top), 0.035f));
  }
}

/** A ridge or hip cap along p → q, bent over the two faces it covers (normals n, downslope directions w into each face). */
void ridgeCap(Builder builder, dvec3 p, dvec3 q, dvec3 nF, dvec3 wF, dvec3 nG, dvec3 wG) {
  constexpr double kWidth = 0.15;
  constexpr double kRise = 0.035;
  constexpr double kLip = 0.015;
  const dvec3 along = q - p;
  const dvec3 e = glm::normalize(along);
  const dvec3 crown = glm::normalize(nF + nG) * kRise;
  for (const auto& [n, w] : {std::pair{nF, wF}, std::pair{nG, wG}}) {
    const dvec3 edge = w * kWidth + n * kLip;
    const dvec3 foot = w * kWidth + n * 0.002;
    dvec3 normal = glm::cross(e, edge - crown);
    if (glm::dot(normal, n) < 0.0) normal = -normal;
    builder.quad(f3(p + crown), f3(along), f3(edge - crown), f3(glm::normalize(normal)));
    builder.quad(f3(p + edge), f3(along), f3(foot - edge), f3(w));
  }
  const dvec3 fEdge = wF * kWidth + nF * kLip;
  const dvec3 gEdge = wG * kWidth + nG * kLip;
  const dvec3 fFoot = wF * kWidth + nF * 0.002;
  const dvec3 gFoot = wG * kWidth + nG * 0.002;
  for (const auto& [at, facing] : {std::pair{p, -e}, std::pair{q, e}}) {
    builder.polygon({f3(at + fFoot), f3(at + fEdge), f3(at + crown), f3(at + gEdge), f3(at + gFoot)}, f3(facing));
  }
}

/** A window in a dormer's front wall (whose outward normal is `out`): glass set back, reveals, frame, mullion and sill. */
void dormerWindowParts(PartSet& set, const std::vector<dvec3>& corners, dvec3 out, uint32_t trimFinish, uint32_t glassFinish) {
  constexpr double kInset = 0.06;
  const dvec3 lo = corners[0];
  const dvec3 across = corners[1] - corners[0];
  const dvec3 up = corners[3] - corners[0];
  const double width = glm::length(across);
  const double height = glm::length(up);
  const dvec3 e = across / width;
  const dvec3 back = -out * kInset;
  Builder glass = set[glassFinish];
  glass.quad(f3(lo + back), f3(across), f3(up), f3(out));
  glass.quad(f3(lo + back), f3(across), f3(up), f3(-out));
  Builder trim = set[trimFinish];
  trim.quad(f3(lo), f3(back), f3(across), f3(kUpD));
  trim.quad(f3(lo + up), f3(back), f3(across), f3(-kUpD));
  trim.quad(f3(lo), f3(back), f3(up), f3(e));
  trim.quad(f3(lo + across), f3(back), f3(up), f3(-e));
  const dvec3 centre = lo + across * 0.5;
  const glm::vec3 origin = f3(dvec3(centre.x, 0.0, centre.z));
  const float y0 = static_cast<float>(lo.y);
  const float y1 = static_cast<float>(lo.y + height);
  const float hw = static_cast<float>(width * 0.5);
  constexpr float kBar = 0.06f;
  trim.box(origin, f3(e), f3(out), {-hw - kBar, y1, 0.0f}, {hw + kBar, y1 + kBar, 0.035f});
  trim.box(origin, f3(e), f3(out), {-hw - kBar, y0 - kBar, 0.0f}, {hw + kBar, y0, 0.035f});
  trim.box(origin, f3(e), f3(out), {-hw - kBar, y0, 0.0f}, {-hw, y1, 0.035f});
  trim.box(origin, f3(e), f3(out), {hw, y0, 0.0f}, {hw + kBar, y1, 0.035f});
  trim.box(origin, f3(e), f3(out), {-hw - 0.09f, y0 - kBar - 0.035f, -0.02f}, {hw + 0.09f, y0 - kBar, 0.07f});
  if (width > 0.7) trim.box(origin, f3(e), f3(out), {-0.025f, y0, -static_cast<float>(kInset)}, {0.025f, y1, -static_cast<float>(kInset) + 0.03f});
}

struct PlaneRecord {
  HalfSpace h;
  dvec3 centre{0.0};
};

struct CapLine {
  dvec3 origin{0.0};
  dvec3 direction{0.0};
  std::vector<std::pair<double, double>> spans;
};

void buildRoof(Model& model, const doc::Document& document, const std::vector<RoofSolid>& solids, const std::vector<Blocker>& blockers, size_t r) {
  const RoofSolid& solid = solids[r];
  const Object& roof = *solid.object;
  const double t = solid.thickness;
  const bool dormer = (roof.flags & doc::kRoofDormer) != 0;
  PartSet set;
  Builder roofing = set[roof.finish];
  Builder trim = set[roof.finish3];
  Builder walls = set[roof.finish2];

  std::vector<PlaneRecord> planes;
  const auto planeIndex = [&planes](const HalfSpace& h, dvec3 centre) {
    for (size_t i = 0; i < planes.size(); ++i) {
      if (glm::length(planes[i].h.n - h.n) < 1e-5 && std::abs(planes[i].h.d - h.d) < 1e-4) return i;
    }
    planes.push_back({h, centre});
    return planes.size() - 1;
  };
  struct Edge {
    size_t plane;
    dvec3 a, b;
  };
  std::vector<Edge> edges;

  for (size_t p = 0; p < solid.pieces.size(); ++p) {
    const RoofPiece& piece = solid.pieces[p];
    for (size_t k = 0; k < piece.faces.size(); ++k) {
      const std::vector<dvec3>& face = piece.faces[k];
      const HalfSpace& h = piece.hull[piece.faceOf[k]];
      const size_t id = planeIndex(h, centroidOf(face));
      const Basis basis = basisOf(h, face[0]);
      std::vector<std::vector<dvec2>> cutters;
      for (const Blocker& blocker : blockers) {
        if (blocker.roof == r && blocker.piece == p) continue;
        const bool keep = std::pair(r, p) < std::pair(blocker.roof, blocker.piece);
        const std::vector<dvec3> inside = insidePart(face, h, *blocker.volume, keep);
        if (inside.size() < 3) continue;
        std::vector<dvec2> flat;
        for (const dvec3 q : inside) flat.push_back(basis.to(q));
        cutters.push_back(std::move(flat));
      }
      // Overhang tucked under another roof's overhang gives way to it, so an eave never runs along beneath another roof's rake.
      for (const std::vector<dvec3>& band : overhangParts(face, piece)) {
        for (size_t o = 0; o < solids.size(); ++o) {
          if (o == r) continue;
          for (size_t q = 0; q < solids[o].pieces.size(); ++q) {
            const bool keep = std::pair(r, p) < std::pair(o, q);
            const std::vector<dvec3> inside = insidePart(band, h, underRoof(solids[o].pieces[q]), keep);
            if (inside.size() < 3) continue;
            std::vector<dvec2> flat;
            for (const dvec3 point : inside) flat.push_back(basis.to(point));
            cutters.push_back(std::move(flat));
          }
        }
      }
      std::vector<dvec2> subject;
      for (const dvec3 q : face) subject.push_back(basis.to(q));
      const dvec3 horizontal(h.n.x, 0.0, h.n.z);
      for (const Region& region : subtract(subject, cutters)) {
        fillRegion(roofing, basis, region, h.n);
        fillRegion(trim, basis, region, -h.n, -kUpD * t);
        for (const auto& loop : region) {
          for (size_t i = 0; i < loop.size(); ++i) {
            const dvec3 a = basis.from(loop[i]);
            const dvec3 b = basis.from(loop[(i + 1) % loop.size()]);
            if (glm::distance(a, b) < 1e-4) continue;
            edges.push_back({id, a, b});
            for (size_t v = piece.topCount; v < piece.topCount + 4; ++v) {
              const HalfSpace& sideHalf = piece.hull[v];
              if (std::abs(side(sideHalf, a)) > kOnPlane || std::abs(side(sideHalf, b)) > kOnPlane) continue;
              const dvec3 out = sideHalf.n;
              // Edges where another piece of this roof carries on are inside the roof, not along its edge.
              const dvec3 probe = out * 0.01 - kUpD * (t * 0.5);
              std::vector<std::pair<double, double>> cuts;
              for (const Blocker& blocker : blockers) {
                if (blocker.roof != r || blocker.piece == p) continue;
                double t0 = 0.0, t1 = 0.0;
                if (segmentInside(a + probe, b + probe, *blocker.volume, t0, t1)) cuts.emplace_back(t0, t1);
              }
              for (const auto& [s0, s1] : remaining(cuts)) {
                const dvec3 from = a + (b - a) * s0;
                const dvec3 to = a + (b - a) * s1;
                if (glm::distance(from, to) < 0.01) continue;
                trim.quad(f3(from), f3(to - from), f3(-kUpD * t), f3(out));
                if ((roof.flags & doc::kRoofGutters) && std::abs(from.y - to.y) < 1e-3 && glm::dot(horizontal, out) > 0.05) {
                  gutter(trim, document, from - kUpD * t * 0.25, to - kUpD * t * 0.25, out, !dormer);
                }
              }
              break;
            }
          }
        }
      }
    }
  }

  if (solid.walls) {
    for (size_t p = 0; p < solid.pieces.size(); ++p) {
      const RoofPiece& piece = solid.pieces[p];
      for (size_t v = piece.topCount; v < piece.topCount + 4; ++v) {
        const std::vector<dvec3> face = facePolygon(piece.core, v);
        if (face.empty() || polygonArea(face, piece.core[v].n) < 1e-4) continue;
        const HalfSpace& h = piece.core[v];
        const Basis basis = basisOf(h, face[0]);
        std::vector<std::vector<dvec2>> cutters;
        for (const Blocker& blocker : blockers) {
          if (blocker.roof == r && (blocker.piece == p || !blocker.core)) continue;
          const bool keep = std::pair(r, p) < std::pair(blocker.roof, blocker.piece);
          // Another roof's overhang never cuts these walls: only its slabs over its own footprint do.
          ConvexVolume volume = *blocker.volume;
          if (!blocker.core) volume.insert(volume.end(), blocker.owner->core.begin() + static_cast<std::ptrdiff_t>(blocker.owner->topCount),
            blocker.owner->core.begin() + static_cast<std::ptrdiff_t>(blocker.owner->topCount + 4));
          const std::vector<dvec3> inside = insidePart(face, h, volume, keep);
          if (inside.size() < 3) continue;
          std::vector<dvec2> flat;
          for (const dvec3 q : inside) flat.push_back(basis.to(q));
          cutters.push_back(std::move(flat));
        }
        const bool window = p == 0 && v == piece.topCount && !solid.window.empty();
        if (window) {
          std::vector<dvec2> hole;
          for (const dvec3 q : solid.window) hole.push_back(basis.to(q));
          cutters.push_back(std::move(hole));
        }
        std::vector<dvec2> subject;
        for (const dvec3 q : face) subject.push_back(basis.to(q));
        for (const Region& region : subtract(subject, cutters)) {
          fillRegion(walls, basis, region, h.n);
          fillRegion(walls, basis, region, -h.n);
        }
        if (window) dormerWindowParts(set, solid.window, h.n, roof.finish3, doc::defaultFinish("glass-clear"));
      }
    }
  }

  if (roof.flags & doc::kRoofRidgeCaps) {
    std::map<std::pair<size_t, size_t>, CapLine> lines;
    for (const Edge& edge : edges) {
      for (size_t j = 0; j < planes.size(); ++j) {
        if (j == edge.plane) continue;
        const HalfSpace& g = planes[j].h;
        if (std::abs(side(g, edge.a)) > kOnPlane || std::abs(side(g, edge.b)) > kOnPlane) continue;
        // A ridge or hip, not a valley: this face's side of the line is under the other face's plane.
        if (side(g, planes[edge.plane].centre) > -1e-6) continue;
        CapLine& line = lines[std::minmax(edge.plane, j)];
        if (line.spans.empty()) {
          line.origin = edge.a;
          line.direction = glm::normalize(edge.b - edge.a);
        }
        const double s0 = glm::dot(edge.a - line.origin, line.direction);
        const double s1 = glm::dot(edge.b - line.origin, line.direction);
        line.spans.emplace_back(std::min(s0, s1), std::max(s0, s1));
      }
    }
    for (auto& [key, line] : lines) {
      // Clipping leaves collinear vertices along a ridge; merge the pieces so the cap runs unbroken.
      std::sort(line.spans.begin(), line.spans.end());
      std::vector<std::pair<double, double>> merged;
      for (const auto& span : line.spans) {
        if (!merged.empty() && span.first <= merged.back().second + kOnPlane) merged.back().second = std::max(merged.back().second, span.second);
        else merged.push_back(span);
      }
      const PlaneRecord& f = planes[key.first];
      const PlaneRecord& g = planes[key.second];
      for (const auto& [s0, s1] : merged) {
        if (s1 - s0 < 0.05) continue;
        const dvec3 p = line.origin + line.direction * s0;
        const dvec3 q = line.origin + line.direction * s1;
        const dvec3 mid = (p + q) * 0.5;
        const auto into = [&](const PlaneRecord& plane) {
          dvec3 w = glm::normalize(glm::cross(plane.h.n, line.direction));
          if (glm::dot(w, plane.centre - mid) < 0.0) w = -w;
          return w;
        };
        ridgeCap(roofing, p, q, f.h.n, into(f), g.h.n, into(g));
      }
    }
  }

  Part prototype;
  prototype.owner = roof.id;
  prototype.level = roof.level;
  prototype.role = Role::Roof;
  set.flush(model, prototype);
}

// ---- Roofs over a floor ----

struct Cell {
  size_t i0 = 0, i1 = 0, j0 = 0, j1 = 0;  // [i0, i1) × [j0, j1) in grid cells
};

struct Grid {
  std::vector<double> us;
  std::vector<double> ws;
  std::vector<uint8_t> inside;
  size_t nu() const { return us.size() - 1; }
  size_t nw() const { return ws.size() - 1; }
  size_t at(size_t i, size_t j) const { return i * nw() + j; }
  double area(size_t i, size_t j) const { return (us[i + 1] - us[i]) * (ws[j + 1] - ws[j]); }
};

std::vector<double> gridLines(std::vector<double> values) {
  std::sort(values.begin(), values.end());
  std::vector<double> out;
  for (const double v : values) {
    if (out.empty() || v - out.back() > 0.05) out.push_back(v);
  }
  return out;
}

struct PlannedRoof {
  double u0, u1, w0, w1;
  bool alongU;
};

}  // namespace

std::vector<RoofSolid> roofSolids(const doc::Document& document) {
  std::vector<RoofSolid> solids;
  std::vector<Shape> shapes;
  for (const Object& object : document.objects) {
    if (object.kind != ObjectKind::Roof) continue;
    RoofSolid solid;
    solid.object = &object;
    const bool flat = object.style == static_cast<uint32_t>(RoofStyle::Flat);
    solid.thickness = flat ? kFlatThickness : kRoofThickness;
    solid.walls = !flat;
    solid.foot = object.position.y;
    Shape shape = shapeOf(object);
    for (const LocalPiece& local : shape.pieces) solid.pieces.push_back(makePiece(shape.frame, local, 0.0, solid.thickness));
    solids.push_back(std::move(solid));
    shapes.push_back(std::move(shape));
  }
  // A dormer's walls reach down to the base of the roof it stands on, so they close the hole it cuts in that roof.
  for (size_t i = 0; i < solids.size(); ++i) {
    RoofSolid& solid = solids[i];
    const Object& object = *solid.object;
    if (!(object.flags & doc::kRoofDormer)) continue;
    double foot = -kInfinity;
    const dvec2 centre(object.position.x, object.position.z);
    for (const RoofSolid& other : solids) {
      if (&other == &solid || (other.object->flags & doc::kRoofDormer) || other.object->position.y >= object.position.y) continue;
      for (const RoofPiece& piece : other.pieces) {
        if (overFootprint(piece.core, centre)) foot = std::max(foot, static_cast<double>(other.object->position.y));
      }
    }
    if (foot == -kInfinity) continue;
    solid.foot = foot;
    solid.pieces.clear();
    for (const LocalPiece& local : shapes[i].pieces) solid.pieces.push_back(makePiece(shapes[i].frame, local, foot - object.position.y, solid.thickness));
  }
  for (size_t i = 0; i < solids.size(); ++i) {
    const Object& object = *solids[i].object;
    if ((object.flags & doc::kRoofDormer) && (object.flags & doc::kRoofDormerWindow) && solids[i].walls) {
      solids[i].window = dormerWindow(solids[i], shapes[i], solids);
    }
  }
  return solids;
}

double roofSurfaceAt(const std::vector<RoofSolid>& solids, glm::dvec2 point, const doc::Object* skip) {
  double best = -kInfinity;
  for (const RoofSolid& solid : solids) {
    if (solid.object == skip) continue;
    for (const RoofPiece& piece : solid.pieces) best = std::max(best, topOver(piece.hull, point));
  }
  return best;
}

void buildRoofs(Model& model, const doc::Document& document) {
  const std::vector<RoofSolid> solids = roofSolids(document);
  std::vector<Blocker> blockers;
  for (size_t r = 0; r < solids.size(); ++r) {
    for (size_t p = 0; p < solids[r].pieces.size(); ++p) {
      const RoofPiece& piece = solids[r].pieces[p];
      blockers.push_back({r, p, true, &piece.core, &piece});
      for (const ConvexVolume& slab : piece.slabs) blockers.push_back({r, p, false, &slab, &piece});
    }
  }
  for (size_t r = 0; r < solids.size(); ++r) buildRoof(model, document, solids, blockers, r);
}

std::vector<doc::Object> autoRoofs(const doc::Document& document, const Model& model, uint32_t level, uint32_t style) {
  std::vector<const Object*> walls;
  for (const Object& object : document.objects) {
    if (object.kind == ObjectKind::Wall && object.level == level) walls.push_back(&object);
  }
  if (walls.empty()) return {};
  if (style >= doc::kRoofStyleCount) style = 0;

  // Line the grid up with the longest wall.
  const Object* longest = walls.front();
  double height = 0.0;
  double thickness = 0.0;
  std::map<uint32_t, int> outsides;
  for (const Object* wall : walls) {
    if (wall->length() > longest->length()) longest = wall;
    height = std::max(height, static_cast<double>(wall->size.y));
    thickness = std::max(thickness, static_cast<double>(wall->thickness));
    outsides[wall->finish]++;
  }
  const glm::vec2 d = longest->b - longest->a;
  double angle = std::atan2(-static_cast<double>(d.y), static_cast<double>(d.x));
  angle = std::fmod(angle, glm::half_pi<double>());
  if (angle < 0.0) angle += glm::half_pi<double>();
  if (glm::half_pi<double>() - angle < 1e-6) angle = 0.0;
  const dvec2 U(std::cos(angle), -std::sin(angle));
  const dvec2 W(std::sin(angle), std::cos(angle));
  const auto toFrame = [&](glm::vec2 p) { return dvec2(glm::dot(dvec2(p), U), glm::dot(dvec2(p), W)); };

  Clipper2Lib::Paths64 outline;
  for (const Room& room : model.rooms) {
    if (room.level != level) continue;
    std::vector<dvec2> points;
    for (const glm::vec2 p : room.polygon) points.push_back(toFrame(p));
    outline.push_back(toPath(points));
  }
  if (outline.empty()) {
    dvec2 lo(kInfinity);
    dvec2 hi(-kInfinity);
    for (const Object* wall : walls) {
      for (const glm::vec2 end : {wall->a, wall->b}) {
        lo = glm::min(lo, toFrame(end));
        hi = glm::max(hi, toFrame(end));
      }
    }
    outline.push_back(toPath({lo, {hi.x, lo.y}, hi, {lo.x, hi.y}}));
  }
  outline = Clipper2Lib::Union(outline, Clipper2Lib::FillRule::NonZero);
  outline = Clipper2Lib::InflatePaths(outline, thickness * 0.5 * kClipperScale, Clipper2Lib::JoinType::Miter, Clipper2Lib::EndType::Polygon, 4.0);
  if (outline.empty()) return {};

  Grid grid;
  std::vector<double> us;
  std::vector<double> ws;
  for (const auto& path : outline) {
    for (const dvec2 p : fromPath(path)) {
      us.push_back(p.x);
      ws.push_back(p.y);
    }
  }
  grid.us = gridLines(us);
  grid.ws = gridLines(ws);
  if (grid.us.size() < 2 || grid.ws.size() < 2) return {};

  // Too many corners to split sensibly (curved or jagged outlines): one roof over the whole.
  if (grid.us.size() > 41 || grid.ws.size() > 41) {
    grid.us = {grid.us.front(), grid.us.back()};
    grid.ws = {grid.ws.front(), grid.ws.back()};
  }
  grid.inside.assign(grid.nu() * grid.nw(), 0);
  for (size_t i = 0; i < grid.nu(); ++i) {
    for (size_t j = 0; j < grid.nw(); ++j) {
      const dvec2 centre((grid.us[i] + grid.us[i + 1]) * 0.5, (grid.ws[j] + grid.ws[j + 1]) * 0.5);
      const Clipper2Lib::Point64 point(std::llround(centre.x * kClipperScale), std::llround(centre.y * kClipperScale));
      int crossings = 0;
      for (const auto& path : outline) {
        if (Clipper2Lib::PointInPolygon(point, path) != Clipper2Lib::PointInPolygonResult::IsOutside) crossings++;
      }
      grid.inside[grid.at(i, j)] = (crossings % 2) == 1 || (grid.us.size() == 2 && grid.ws.size() == 2);
    }
  }

  // Greedy cover: each step takes the all-inside rectangle that covers the most area not yet roofed.
  std::vector<uint8_t> covered(grid.inside.size(), 0);
  std::vector<PlannedRoof> planned;
  std::vector<int> owner(grid.inside.size(), -1);
  while (planned.size() < kMaxAutoRoofs) {
    double bestScore = 0.0;
    double bestArea = 0.0;
    Cell best;
    // Prefix sums of cell area and of area not yet roofed, so each rectangle scores in constant time.
    const size_t nu = grid.nu();
    const size_t nw = grid.nw();
    std::vector<double> total((nu + 1) * (nw + 1), 0.0);
    std::vector<double> open((nu + 1) * (nw + 1), 0.0);
    const auto cornerAt = [nw](size_t i, size_t j) { return i * (nw + 1) + j; };
    for (size_t i = 0; i < nu; ++i) {
      for (size_t j = 0; j < nw; ++j) {
        const double a = grid.area(i, j);
        const double o = covered[grid.at(i, j)] ? 0.0 : a;
        total[cornerAt(i + 1, j + 1)] = a + total[cornerAt(i, j + 1)] + total[cornerAt(i + 1, j)] - total[cornerAt(i, j)];
        open[cornerAt(i + 1, j + 1)] = o + open[cornerAt(i, j + 1)] + open[cornerAt(i + 1, j)] - open[cornerAt(i, j)];
      }
    }
    const auto sum = [&](const std::vector<double>& table, size_t i0, size_t i1, size_t j0, size_t j1) {
      return table[cornerAt(i1, j1)] - table[cornerAt(i0, j1)] - table[cornerAt(i1, j0)] + table[cornerAt(i0, j0)];
    };
    for (size_t i0 = 0; i0 < nu; ++i0) {
      for (size_t j0 = 0; j0 < nw; ++j0) {
        if (!grid.inside[grid.at(i0, j0)]) continue;
        size_t jLimit = nw;
        for (size_t i1 = i0 + 1; i1 <= nu; ++i1) {
          size_t j = j0;
          while (j < jLimit && grid.inside[grid.at(i1 - 1, j)]) ++j;
          jLimit = j;
          if (jLimit == j0) break;
          for (size_t j1 = j0 + 1; j1 <= jLimit; ++j1) {
            const double du = grid.us[i1] - grid.us[i0];
            const double dw = grid.ws[j1] - grid.ws[j0];
            if (!planned.empty() && std::min(du, dw) < 1.0) continue;
            const double score = sum(open, i0, i1, j0, j1);
            const double area = sum(total, i0, i1, j0, j1);
            if (score > bestScore + 1e-6 || (std::abs(score - bestScore) <= 1e-6 && area > bestArea)) {
              bestScore = score;
              bestArea = area;
              best = {i0, i1, j0, j1};
            }
          }
        }
      }
    }
    if (bestScore < 0.25) break;
    // The new roof covers what was not yet roofed; it then reaches into the roof it adjoins.
    Cell fresh{grid.nu(), 0, grid.nw(), 0};
    for (size_t i = best.i0; i < best.i1; ++i) {
      for (size_t j = best.j0; j < best.j1; ++j) {
        if (covered[grid.at(i, j)]) continue;
        fresh.i0 = std::min(fresh.i0, i);
        fresh.i1 = std::max(fresh.i1, i + 1);
        fresh.j0 = std::min(fresh.j0, j);
        fresh.j1 = std::max(fresh.j1, j + 1);
      }
    }
    PlannedRoof roof{grid.us[fresh.i0], grid.us[fresh.i1], grid.ws[fresh.j0], grid.ws[fresh.j1], true};
    const double du = roof.u1 - roof.u0;
    const double dw = roof.w1 - roof.w0;
    roof.alongU = du >= dw;
    if (!planned.empty()) {
      // Which side touches roofs already placed the most: 0 −u, 1 +u, 2 −w, 3 +w.
      std::array<double, 4> contact{};
      std::array<int, 4> neighbour{-1, -1, -1, -1};
      const auto touch = [&](size_t sideIndex, size_t i, size_t j, double len) {
        const int who = owner[grid.at(i, j)];
        if (who < 0) return;
        contact[sideIndex] += len;
        neighbour[sideIndex] = who;
      };
      for (size_t j = fresh.j0; j < fresh.j1; ++j) {
        const double len = grid.ws[j + 1] - grid.ws[j];
        if (fresh.i0 > 0) touch(0, fresh.i0 - 1, j, len);
        if (fresh.i1 < grid.nu()) touch(1, fresh.i1, j, len);
      }
      for (size_t i = fresh.i0; i < fresh.i1; ++i) {
        const double len = grid.us[i + 1] - grid.us[i];
        if (fresh.j0 > 0) touch(2, i, fresh.j0 - 1, len);
        if (fresh.j1 < grid.nw()) touch(3, i, fresh.j1, len);
      }
      const size_t sideIndex = static_cast<size_t>(std::max_element(contact.begin(), contact.end()) - contact.begin());
      if (contact[sideIndex] > 0.0 && neighbour[sideIndex] >= 0) {
        const PlannedRoof& other = planned[static_cast<size_t>(neighbour[sideIndex])];
        const bool acrossU = sideIndex < 2;
        const double depth = acrossU ? du : dw;
        const double breadth = acrossU ? dw : du;
        // A wide, shallow addition along a roof is a widening with its own ridge alongside; anything else runs its ridge into it.
        if (breadth <= 1.5 * depth) roof.alongU = acrossU;
        // A butterfly's eaves are its high edges, so a wing tucks under the roof it meets instead of running its valley into it.
        if (breadth <= 1.5 * depth && static_cast<RoofStyle>(style) != RoofStyle::Butterfly) {
          const double otherSpan = other.alongU ? other.w1 - other.w0 : other.u1 - other.u0;
          const bool crossing = other.alongU != roof.alongU;
          const double lo = acrossU ? other.u0 : other.w0;
          const double hi = acrossU ? other.u1 : other.w1;
          double target;
          // The other roof's highest line, which the wing runs to: the middle, except a saltbox's ridge a third of the half-span towards
          // its local +z and a shed's high eave at its local -z (local +z is the planner's axis either way).
          const auto planStyle = static_cast<RoofStyle>(style);
          const double ridgeOffset = planStyle == RoofStyle::Saltbox ? (hi - lo) / 6.0 : planStyle == RoofStyle::Shed ? (lo - hi) * 0.5 : 0.0;
          if (crossing && breadth <= otherSpan + 1e-6) target = (lo + hi) * 0.5 + ridgeOffset;
          else if (crossing) target = sideIndex % 2 == 0 ? lo : hi;
          else target = sideIndex % 2 == 0 ? std::max(lo, hi - breadth * 0.5) : std::min(hi, lo + breadth * 0.5);
          switch (sideIndex) {
            case 0: roof.u0 = std::min(roof.u0, target); break;
            case 1: roof.u1 = std::max(roof.u1, target); break;
            case 2: roof.w0 = std::min(roof.w0, target); break;
            default: roof.w1 = std::max(roof.w1, target); break;
          }
        }
      }
    }
    for (size_t i = best.i0; i < best.i1; ++i) {
      for (size_t j = best.j0; j < best.j1; ++j) {
        if (!covered[grid.at(i, j)]) owner[grid.at(i, j)] = static_cast<int>(planned.size());
        covered[grid.at(i, j)] = 1;
      }
    }
    planned.push_back(roof);
  }

  uint32_t gableFinish = doc::defaultFinish("siding-grey");
  int most = 0;
  for (const auto& [finish, count] : outsides) {
    if (count > most) {
      most = count;
      gableFinish = finish;
    }
  }
  const auto roofStyle = static_cast<RoofStyle>(style);
  const float pitch = roofStyle == RoofStyle::Flat ? 0.0f : roofStyle == RoofStyle::Butterfly ? 10.0f : roofStyle == RoofStyle::Shed ? 15.0f : 30.0f;
  const double yaw = glm::degrees(angle);
  std::vector<doc::Object> out;
  for (const PlannedRoof& roof : planned) {
    Object object;
    object.kind = ObjectKind::Roof;
    object.level = level;
    const dvec2 centre((roof.u0 + roof.u1) * 0.5, (roof.w0 + roof.w1) * 0.5);
    const dvec2 world = U * centre.x + W * centre.y;
    object.position = glm::vec3(static_cast<float>(world.x), doc::levelElevation(level) + static_cast<float>(height), static_cast<float>(world.y));
    object.yawDegrees = static_cast<float>(roof.alongU ? yaw : yaw + 90.0);
    const double du = roof.u1 - roof.u0;
    const double dw = roof.w1 - roof.w0;
    object.size = glm::vec3(static_cast<float>(roof.alongU ? du : dw), 0.0f, static_cast<float>(roof.alongU ? dw : du));
    object.style = style;
    object.pitch = pitch;
    object.overhang = roofStyle == RoofStyle::Flat ? 0.3f : 0.4f;
    object.finish = doc::defaultFinish("roof-charcoal");
    object.finish2 = gableFinish;
    object.finish3 = doc::defaultFinish("trim-white");
    object.flags = doc::kRoofRidgeCaps | doc::kRoofGutters;
    out.push_back(object);
  }
  return out;
}

}
