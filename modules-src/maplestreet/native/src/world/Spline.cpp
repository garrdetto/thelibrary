#include "world/Spline.h"

namespace fp {

namespace {

// Centripetal knot spacing (alpha = 0.5), Barry–Goldman pyramid evaluated by its closed form.
struct Segment {
  Vec2 p0, p1, p2, p3;
  float t0, t1, t2, t3;
};

Segment segmentOf(const std::vector<Vec2>& pts, int i) {
  const int n = int(pts.size());
  const Vec2 p1 = pts[i], p2 = pts[i + 1];
  const Vec2 p0 = i > 0 ? pts[i - 1] : p1 * 2.0f - p2;
  const Vec2 p3 = i + 2 < n ? pts[i + 2] : p2 * 2.0f - p1;
  auto knot = [](Vec2 a, Vec2 b) { return std::max(1e-4f, std::sqrt(length(b - a))); };
  Segment s{p0, p1, p2, p3, 0, 0, 0, 0};
  s.t1 = knot(p0, p1);
  s.t2 = s.t1 + knot(p1, p2);
  s.t3 = s.t2 + knot(p2, p3);
  return s;
}

Vec2 evalSegment(const Segment& s, float u) {
  const float t = lerp(s.t1, s.t2, u);
  const Vec2 a1 = s.p0 * ((s.t1 - t) / (s.t1 - s.t0)) + s.p1 * ((t - s.t0) / (s.t1 - s.t0));
  const Vec2 a2 = s.p1 * ((s.t2 - t) / (s.t2 - s.t1)) + s.p2 * ((t - s.t1) / (s.t2 - s.t1));
  const Vec2 a3 = s.p2 * ((s.t3 - t) / (s.t3 - s.t2)) + s.p3 * ((t - s.t2) / (s.t3 - s.t2));
  const Vec2 b1 = a1 * ((s.t2 - t) / (s.t2 - s.t0)) + a2 * ((t - s.t0) / (s.t2 - s.t0));
  const Vec2 b2 = a2 * ((s.t3 - t) / (s.t3 - s.t1)) + a3 * ((t - s.t1) / (s.t3 - s.t1));
  return b1 * ((s.t2 - t) / (s.t2 - s.t1)) + b2 * ((t - s.t1) / (s.t2 - s.t1));
}

}

Vec2 CatmullRom::eval(int segment, float t) const { return evalSegment(segmentOf(points, segment), t); }

Vec2 CatmullRom::derivative(int segment, float t) const {
  const Segment s = segmentOf(points, segment);
  const float h = 1e-3f;
  const float a = std::max(0.0f, t - h), b = std::min(1.0f, t + h);
  return (evalSegment(s, b) - evalSegment(s, a)) * (1.0f / (b - a));
}

Vec2 cubicBezier(Vec2 p0, Vec2 p1, Vec2 p2, Vec2 p3, float t) {
  const float u = 1 - t;
  return p0 * (u * u * u) + p1 * (3 * u * u * t) + p2 * (3 * u * t * t) + p3 * (t * t * t);
}

Vec2 cubicBezierTangent(Vec2 p0, Vec2 p1, Vec2 p2, Vec2 p3, float t) {
  const float u = 1 - t;
  return normalize((p1 - p0) * (3 * u * u) + (p2 - p1) * (6 * u * t) + (p3 - p2) * (3 * t * t));
}

std::vector<Vec2> fitControlPoints(const std::vector<Vec2>& dense, float spacing) {
  std::vector<Vec2> out;
  if (dense.empty()) return out;
  out.push_back(dense.front());
  float run = 0;
  for (size_t i = 1; i + 1 < dense.size(); ++i) {
    run += length(dense[i] - dense[i - 1]);
    const Vec2 a = normalize(dense[i] - dense[i - 1]), b = normalize(dense[i + 1] - dense[i]);
    const float turn = std::fabs(cross(a, b));
    // Tighter bends get control points closer together so the fitted curve stays within a few centimetres.
    const float want = spacing / (1.0f + turn * 40.0f);
    if (run >= want) {
      out.push_back(dense[i]);
      run = 0;
    }
  }
  if (length(dense.back() - out.back()) > spacing * 0.25f || out.size() == 1) out.push_back(dense.back());
  else out.back() = dense.back();
  return out;
}

namespace {

void finishSamples(std::vector<PathSample>& out) {
  const size_t n = out.size();
  for (size_t i = 0; i < n; ++i) {
    const Vec2 a = out[i > 0 ? i - 1 : 0].p, b = out[i + 1 < n ? i + 1 : n - 1].p;
    out[i].t = normalize(b - a);
  }
  for (size_t i = 0; i < n; ++i) {
    if (i == 0 || i + 1 == n) continue;
    const float ds = out[i + 1].s - out[i - 1].s;
    out[i].k = ds > 1e-5f ? cross(out[i - 1].t, out[i + 1].t) / ds : 0;
  }
  if (n >= 2) {
    out[0].k = out[1].k;
    out[n - 1].k = out[n - 2].k;
  }
}

}

std::vector<PathSample> sampleSpline(const CatmullRom& spline, float step) {
  // Dense pass first (arc length table), then even resampling.
  std::vector<Vec2> dense;
  std::vector<float> lengths;
  const int perSegment = 24;
  float total = 0;
  for (int i = 0; i < spline.segments(); ++i)
    for (int k = (i == 0 ? 0 : 1); k <= perSegment; ++k) {
      const Vec2 p = spline.eval(i, float(k) / perSegment);
      if (!dense.empty()) total += length(p - dense.back());
      dense.push_back(p);
      lengths.push_back(total);
    }
  std::vector<PathSample> out;
  if (dense.size() < 2) return out;
  const int count = std::max(1, int(std::ceil(total / step)));
  size_t j = 0;
  for (int i = 0; i <= count; ++i) {
    const float s = total * float(i) / float(count);
    while (j + 2 < lengths.size() && lengths[j + 1] < s) ++j;
    const float span = lengths[j + 1] - lengths[j];
    const float u = span > 1e-6f ? (s - lengths[j]) / span : 0;
    PathSample sample;
    sample.p = lerp(dense[j], dense[j + 1], clamp(u, 0.0f, 1.0f));
    sample.s = s;
    out.push_back(sample);
  }
  finishSamples(out);
  return out;
}

std::vector<PathSample> sampleLine(Vec2 a, Vec2 b, float step) {
  std::vector<PathSample> out;
  const float total = length(b - a);
  const int count = std::max(1, int(std::ceil(total / step)));
  const Vec2 t = normalize(b - a);
  for (int i = 0; i <= count; ++i) {
    const float f = float(i) / count;
    out.push_back({lerp(a, b, f), t, total * f, 0});
  }
  return out;
}

PathSample pathAt(const std::vector<PathSample>& path, float s) {
  if (path.empty()) return {};
  if (s <= path.front().s) return path.front();
  if (s >= path.back().s) return path.back();
  size_t lo = 0, hi = path.size() - 1;
  while (hi - lo > 1) {
    const size_t mid = (lo + hi) / 2;
    (path[mid].s < s ? lo : hi) = mid;
  }
  const float u = (s - path[lo].s) / std::max(1e-6f, path[hi].s - path[lo].s);
  PathSample r;
  r.p = lerp(path[lo].p, path[hi].p, u);
  r.t = normalize(lerp(path[lo].t, path[hi].t, u));
  r.s = s;
  r.k = lerp(path[lo].k, path[hi].k, u);
  return r;
}

}
