#include "engine.h"

namespace {
struct BvhNode {
  Vec3 min, max;
  i32 left, right, start, count;
};

Array<Tri> tris;
Array<i32> order;
Array<BvhNode> nodes;
Array<i32> scratch;

Vec3 triMin(const Tri& t) { return min3(t.a, min3(t.b, t.c)); }
Vec3 triMax(const Tri& t) { return max3(t.a, max3(t.b, t.c)); }
Vec3 triCenter(const Tri& t) { return (t.a + t.b + t.c) * (1.0f / 3.0f); }

int buildNode(int start, int count) {
  BvhNode node = {};
  node.min = {1e9f, 1e9f, 1e9f};
  node.max = {-1e9f, -1e9f, -1e9f};
  for (int i = start; i < start + count; i++) {
    node.min = min3(node.min, triMin(tris[order[i]]));
    node.max = max3(node.max, triMax(tris[order[i]]));
  }
  node.left = node.right = -1;
  node.start = start;
  node.count = count;
  nodes.push(node);
  int index = nodes.count - 1;
  if (count <= 4) return index;
  Vec3 size = node.max - node.min;
  int axis = size.x > size.y ? (size.x > size.z ? 0 : 2) : (size.y > size.z ? 1 : 2);
  float split = axis == 0 ? (node.min.x + node.max.x) * 0.5f : axis == 1 ? (node.min.y + node.max.y) * 0.5f : (node.min.z + node.max.z) * 0.5f;
  int mid = start;
  for (int i = start; i < start + count; i++) {
    Vec3 c = triCenter(tris[order[i]]);
    float v = axis == 0 ? c.x : axis == 1 ? c.y : c.z;
    if (v < split) {
      int tmp = order[i]; order[i] = order[mid]; order[mid] = tmp;
      mid++;
    }
  }
  if (mid == start || mid == start + count) mid = start + count / 2;
  int left = buildNode(start, mid - start);
  int right = buildNode(mid, start + count - mid);
  nodes[index].left = left;
  nodes[index].right = right;
  nodes[index].count = 0;
  return index;
}

bool rayBox(const Vec3& o, const Vec3& inv, const Vec3& lo, const Vec3& hi, float maxT) {
  float t1 = (lo.x - o.x) * inv.x, t2 = (hi.x - o.x) * inv.x;
  float tmin = minf(t1, t2), tmax = maxf(t1, t2);
  t1 = (lo.y - o.y) * inv.y; t2 = (hi.y - o.y) * inv.y;
  tmin = maxf(tmin, minf(t1, t2)); tmax = minf(tmax, maxf(t1, t2));
  t1 = (lo.z - o.z) * inv.z; t2 = (hi.z - o.z) * inv.z;
  tmin = maxf(tmin, minf(t1, t2)); tmax = minf(tmax, maxf(t1, t2));
  return tmax >= maxf(tmin, 0.0f) && tmin <= maxT;
}

bool rayTri(const Vec3& o, const Vec3& d, const Tri& t, float& out) {
  Vec3 e1 = t.b - t.a, e2 = t.c - t.a;
  Vec3 p = cross(d, e2);
  float det = dot(e1, p);
  if (absf(det) < 1e-9f) return false;
  float inv = 1.0f / det;
  Vec3 s = o - t.a;
  float u = dot(s, p) * inv;
  if (u < 0.0f || u > 1.0f) return false;
  Vec3 q = cross(s, e1);
  float v = dot(d, q) * inv;
  if (v < 0.0f || u + v > 1.0f) return false;
  float hit = dot(e2, q) * inv;
  if (hit < 0.0f) return false;
  out = hit;
  return true;
}

void overlap(const Vec3& lo, const Vec3& hi, u32 mask) {
  scratch.clear();
  if (!nodes.count) return;
  int stack[64];
  int top = 0;
  stack[top++] = 0;
  while (top) {
    const BvhNode& node = nodes[stack[--top]];
    if (node.max.x < lo.x || node.min.x > hi.x || node.max.y < lo.y || node.min.y > hi.y || node.max.z < lo.z || node.min.z > hi.z) continue;
    if (node.left < 0) {
      for (int i = node.start; i < node.start + node.count; i++) {
        const Tri& t = tris[order[i]];
        if (!(t.mask & mask)) continue;
        Vec3 a = triMin(t), b = triMax(t);
        if (b.x < lo.x || a.x > hi.x || b.y < lo.y || a.y > hi.y || b.z < lo.z || a.z > hi.z) continue;
        scratch.push(order[i]);
      }
    } else if (top < 62) {
      stack[top++] = node.left;
      stack[top++] = node.right;
    }
  }
}

Vec3 closestOnTri(const Vec3& p, const Vec3& a, const Vec3& b, const Vec3& c) {
  Vec3 ab = b - a, ac = c - a, ap = p - a;
  float d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0.0f && d2 <= 0.0f) return a;
  Vec3 bp = p - b;
  float d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0.0f && d4 <= d3) return b;
  float vc = d1 * d4 - d3 * d2;
  if (vc <= 0.0f && d1 >= 0.0f && d3 <= 0.0f) return a + ab * (d1 / (d1 - d3));
  Vec3 cp = p - c;
  float d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0.0f && d5 <= d6) return c;
  float vb = d5 * d2 - d1 * d6;
  if (vb <= 0.0f && d2 >= 0.0f && d6 <= 0.0f) return a + ac * (d2 / (d2 - d6));
  float va = d3 * d6 - d5 * d4;
  if (va <= 0.0f && (d4 - d3) >= 0.0f && (d5 - d6) >= 0.0f) return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)));
  float denom = 1.0f / (va + vb + vc);
  return a + ab * (vb * denom) + ac * (vc * denom);
}

float segSeg(const Vec3& p1, const Vec3& q1, const Vec3& p2, const Vec3& q2, Vec3& c1, Vec3& c2) {
  Vec3 d1 = q1 - p1, d2 = q2 - p2, r = p1 - p2;
  float a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  float s, t;
  if (a <= 1e-9f && e <= 1e-9f) { c1 = p1; c2 = p2; return lengthSq(c1 - c2); }
  if (a <= 1e-9f) { s = 0.0f; t = saturate(f / e); }
  else {
    float c = dot(d1, r);
    if (e <= 1e-9f) { t = 0.0f; s = saturate(-c / a); }
    else {
      float b = dot(d1, d2);
      float denom = a * e - b * b;
      s = denom != 0.0f ? saturate((b * f - c * e) / denom) : 0.0f;
      t = (b * s + f) / e;
      if (t < 0.0f) { t = 0.0f; s = saturate(-c / a); }
      else if (t > 1.0f) { t = 1.0f; s = saturate((b - c) / a); }
    }
  }
  c1 = p1 + d1 * s;
  c2 = p2 + d2 * t;
  return lengthSq(c1 - c2);
}

float segTri(const Vec3& p, const Vec3& q, const Tri& t, Vec3& onSeg, Vec3& onTri) {
  float best = 1e30f;
  Vec3 d = q - p;
  float dp = dot(t.n, p - t.a), dq = dot(t.n, q - t.a);
  if ((dp <= 0.0f && dq >= 0.0f) || (dp >= 0.0f && dq <= 0.0f)) {
    float denom = dp - dq;
    if (absf(denom) > 1e-9f) {
      Vec3 x = p + d * (dp / denom);
      Vec3 c = closestOnTri(x, t.a, t.b, t.c);
      if (lengthSq(c - x) < 1e-10f) { onSeg = x; onTri = x; return 0.0f; }
    }
  }
  const Vec3 ends[2] = {p, q};
  for (int i = 0; i < 2; i++) {
    Vec3 c = closestOnTri(ends[i], t.a, t.b, t.c);
    float dd = lengthSq(c - ends[i]);
    if (dd < best) { best = dd; onSeg = ends[i]; onTri = c; }
  }
  const Vec3 ea[3] = {t.a, t.b, t.c};
  const Vec3 eb[3] = {t.b, t.c, t.a};
  for (int i = 0; i < 3; i++) {
    Vec3 c1, c2;
    float dd = segSeg(p, q, ea[i], eb[i], c1, c2);
    if (dd < best) { best = dd; onSeg = c1; onTri = c2; }
  }
  return best;
}

struct Contact { Vec3 normal; float depth; };

bool deepest(const Vec3& p, const Vec3& q, float radius, u32 mask, Contact& out) {
  Vec3 lo = min3(p, q) - v3(radius, radius, radius);
  Vec3 hi = max3(p, q) + v3(radius, radius, radius);
  overlap(lo, hi, mask);
  bool found = false;
  out.depth = 0.0f;
  Vec3 center = (p + q) * 0.5f;
  for (int i = 0; i < scratch.count; i++) {
    const Tri& t = tris[scratch[i]];
    Vec3 s, c;
    float d2 = segTri(p, q, t, s, c);
    if (d2 >= radius * radius) continue;
    float dist = sqrtf_(d2);
    Vec3 n;
    if (dist > 1e-5f) n = (s - c) * (1.0f / dist);
    else n = dot(center - t.a, t.n) >= 0.0f ? t.n : -t.n;
    float depth = radius - dist;
    if (depth > out.depth) {
      out.depth = depth;
      out.normal = n;
      found = true;
    }
  }
  return found;
}
}

void collisionAddBox(const Mat4& m, const Vec3& size, u32 mask) {
  Vec3 h = size * 0.5f;
  Vec3 c[8];
  for (int i = 0; i < 8; i++) c[i] = m.point(v3((i & 1) ? h.x : -h.x, (i & 2) ? h.y : -h.y, (i & 4) ? h.z : -h.z));
  static const int faces[6][4] = {{0, 2, 6, 4}, {1, 5, 7, 3}, {0, 4, 5, 1}, {2, 3, 7, 6}, {0, 1, 3, 2}, {4, 6, 7, 5}};
  Vec3 center = m.point(v3(0, 0, 0));
  for (int f = 0; f < 6; f++) {
    Vec3 a = c[faces[f][0]], b = c[faces[f][1]], cc = c[faces[f][2]], d = c[faces[f][3]];
    Vec3 n = normalize(cross(b - a, cc - a));
    if (dot(n, a - center) < 0.0f) {
      n = -n;
      Vec3 tmp = b; b = d; d = tmp;
    }
    Tri t1 = {a, b, cc, n, mask};
    Tri t2 = {a, cc, d, n, mask};
    tris.push(t1);
    tris.push(t2);
  }
}

void collisionBuild() {
  order.resize(tris.count);
  for (int i = 0; i < tris.count; i++) order[i] = i;
  nodes.clear();
  if (tris.count) buildNode(0, tris.count);
}

bool raycastWorld(const Vec3& origin, const Vec3& dir, float maxT, u32 mask, RayHit& hit) {
  if (!nodes.count) return false;
  Vec3 inv = {1.0f / (absf(dir.x) > 1e-9f ? dir.x : 1e-9f), 1.0f / (absf(dir.y) > 1e-9f ? dir.y : 1e-9f), 1.0f / (absf(dir.z) > 1e-9f ? dir.z : 1e-9f)};
  float best = maxT;
  int bestTri = -1;
  int stack[64];
  int top = 0;
  stack[top++] = 0;
  while (top) {
    const BvhNode& node = nodes[stack[--top]];
    if (!rayBox(origin, inv, node.min, node.max, best)) continue;
    if (node.left < 0) {
      for (int i = node.start; i < node.start + node.count; i++) {
        const Tri& t = tris[order[i]];
        if (!(t.mask & mask)) continue;
        float th;
        if (rayTri(origin, dir, t, th) && th < best) { best = th; bestTri = order[i]; }
      }
    } else if (top < 62) {
      stack[top++] = node.left;
      stack[top++] = node.right;
    }
  }
  if (bestTri < 0) return false;
  hit.t = best;
  hit.point = origin + dir * best;
  hit.normal = dot(tris[bestTri].n, dir) > 0.0f ? -tris[bestTri].n : tris[bestTri].n;
  hit.tri = bestTri;
  return true;
}

bool resolveCapsule(Vec3& feet, float radius, float height, Vec3& velocity, bool& grounded, Vec3* groundNormal) {
  bool touched = false;
  for (int iteration = 0; iteration < 8; iteration++) {
    Vec3 p = feet + v3(0, radius, 0);
    Vec3 q = feet + v3(0, height - radius, 0);
    Contact contact;
    if (!deepest(p, q, radius, COL_MOVE, contact)) break;
    touched = true;
    Vec3 n = contact.normal;
    float depth = contact.depth + 0.0005f;
    if (n.y > 0.64f) {
      grounded = true;
      if (groundNormal) *groundNormal = n;
      feet.y += minf(depth / n.y, depth * 3.0f);
      if (velocity.y < 0.0f) velocity.y = 0.0f;
    } else if (n.y < -0.5f) {
      feet += n * depth;
      if (velocity.y > 0.0f) velocity.y = 0.0f;
    } else {
      Vec3 flat = normalize(v3(n.x, 0.0f, n.z));
      float along = dot(flat, n);
      feet += flat * (depth / maxf(along, 0.3f));
      float into = velocity.x * flat.x + velocity.z * flat.z;
      if (into < 0.0f) { velocity.x -= flat.x * into; velocity.z -= flat.z * into; }
    }
  }
  return touched;
}

bool resolveSphere(Vec3& center, float radius, Vec3& normal) {
  bool touched = false;
  Vec3 sum = {0, 0, 0};
  for (int iteration = 0; iteration < 4; iteration++) {
    Contact contact;
    if (!deepest(center, center, radius, COL_SHOT, contact)) break;
    touched = true;
    center += contact.normal * (contact.depth + 0.0005f);
    sum += contact.normal;
  }
  if (touched) normal = normalize(sum);
  return touched;
}

bool lineOfSight(const Vec3& a, const Vec3& b) {
  Vec3 d = b - a;
  float len = length(d);
  if (len < 1e-4f) return true;
  RayHit hit;
  return !raycastWorld(a, d * (1.0f / len), len - 0.05f, COL_SHOT, hit);
}
