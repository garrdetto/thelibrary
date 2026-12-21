#pragma once

#include <vector>

#include "core/Math.h"

namespace fp {

struct PathSample {
  Vec2 p;          // position (x, z)
  Vec2 t;          // unit tangent
  float s = 0;     // arc length from the start, metres
  float k = 0;     // signed curvature (1/m), positive turning left
};

/** Centripetal Catmull-Rom through control points (no cusps or self-intersections between them). */
struct CatmullRom {
  std::vector<Vec2> points;
  Vec2 eval(int segment, float t) const;
  Vec2 derivative(int segment, float t) const;
  int segments() const { return int(points.size()) - 1; }
};

Vec2 cubicBezier(Vec2 p0, Vec2 p1, Vec2 p2, Vec2 p3, float t);
Vec2 cubicBezierTangent(Vec2 p0, Vec2 p1, Vec2 p2, Vec2 p3, float t);

/** Picks Catmull-Rom control points from a dense polyline: about one every `spacing` metres, more where it bends. */
std::vector<Vec2> fitControlPoints(const std::vector<Vec2>& dense, float spacing);

/** Samples a spline evenly by arc length (`step` metres), with tangents and curvature. */
std::vector<PathSample> sampleSpline(const CatmullRom& spline, float step);

/** Samples a straight segment a → b. */
std::vector<PathSample> sampleLine(Vec2 a, Vec2 b, float step);

/** Position, tangent and curvature at arc length s on a sampled path (linear between samples). */
PathSample pathAt(const std::vector<PathSample>& path, float s);

}
