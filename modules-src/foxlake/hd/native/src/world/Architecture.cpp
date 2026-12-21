#include "world/Architecture.h"

#include <algorithm>
#include <cmath>

namespace fp::arch {





/** Glass colour for one opening: white, with a per-window random in alpha (the shader lights some panes at night). */
uint32_t paneColor(const Face& f, const Opening& o) {
  const Vec3 c = f.at((o.x0 + o.x1) * 0.5f, (o.y0 + o.y1) * 0.5f);
  const uint32_t h = hash32(uint32_t(int32_t(std::lround(c.x * 4))) * 73856093u ^ uint32_t(int32_t(std::lround(c.y * 4))) * 19349663u ^ uint32_t(int32_t(std::lround(c.z * 4))) * 83492791u);
  return packColor({1, 1, 1}, float(h & 0xff) / 255.0f);
}


Vec3 hexish(Vec3 c, float shift) { return {saturate(c.x * shift), saturate(c.y * shift), saturate(c.z * shift)}; }

void wallPanel(Mesh& m, const Face& f, float x0, float y0, float x1, float y1, Mat mat, uint32_t color, float out) {
  const Vec3 p0 = f.at(x0, y0, out), p1 = f.at(x1, y0, out), p2 = f.at(x1, y1, out), p3 = f.at(x0, y1, out);
  const float u0 = dot(f.o, f.a) + x0, u1 = dot(f.o, f.a) + x1;
  m.addQuadFacing(p0, p1, p2, p3, f.n, color, mat, {u0, f.o.y + y0}, {u1, f.o.y + y0}, {u1, f.o.y + y1}, {u0, f.o.y + y1});
}

/** A box in face coordinates: [x0,x1] along the face, [y0,y1] up, [d0,d1] out from the wall plane. */
void faceBox(Mesh& m, const Face& f, float x0, float x1, float y0, float y1, float d0, float d1, Mat mat, uint32_t color) {
  const Vec3 c = f.at((x0 + x1) * 0.5f, (y0 + y1) * 0.5f, (d0 + d1) * 0.5f);
  const float yaw = std::atan2(-f.a.z, f.a.x);
  m.addBox(c, {(x1 - x0) * 0.5f, (y1 - y0) * 0.5f, (d1 - d0) * 0.5f}, yaw, color, mat);
}

/** The wall with rectangular holes, split into the grid of panels around them. */
void wallWithOpenings(Mesh& m, const Face& f, const std::vector<Opening>& open, Mat mat, uint32_t color) {
  std::vector<float> xs = {0, f.w}, ys = {0, f.h};
  for (const Opening& o : open) { xs.push_back(o.x0); xs.push_back(o.x1); ys.push_back(o.y0); ys.push_back(o.y1); }
  std::sort(xs.begin(), xs.end());
  std::sort(ys.begin(), ys.end());
  xs.erase(std::unique(xs.begin(), xs.end(), [](float a, float b) { return std::fabs(a - b) < 1e-4f; }), xs.end());
  ys.erase(std::unique(ys.begin(), ys.end(), [](float a, float b) { return std::fabs(a - b) < 1e-4f; }), ys.end());
  for (size_t j = 0; j + 1 < ys.size(); ++j) {
    // Merge runs of solid cells along a row into one panel.
    size_t i = 0;
    while (i + 1 < xs.size()) {
      auto solid = [&](size_t c) {
        const float cx = (xs[c] + xs[c + 1]) * 0.5f, cy = (ys[j] + ys[j + 1]) * 0.5f;
        for (const Opening& o : open) if (cx > o.x0 && cx < o.x1 && cy > o.y0 && cy < o.y1) return false;
        return true;
      };
      if (!solid(i)) { ++i; continue; }
      size_t k = i;
      while (k + 2 < xs.size() && solid(k + 1)) ++k;
      wallPanel(m, f, xs[i], ys[j], xs[k + 1], ys[j + 1], mat, color);
      i = k + 1;
    }
  }
}

/** Reveals, glass, frame, mullions, sill and head for one opening. */
void detailOpening(Mesh& m, const Face& f, const Opening& o, const Style& s, int lod) {
  const float r = o.kind == OpenKind::Curtain ? 0.08f : o.kind == OpenKind::Window ? s.recess : 0.3f;
  const Vec3 in = -f.n;
  // Reveals (the opening's jambs, head and sill faces), wall material.
  auto reveal = [&](Vec3 a, Vec3 b, Vec3 outward, float len) {
    const Vec3 a2 = a + in * r, b2 = b + in * r;
    m.addQuadFacing(a, b, b2, a2, outward, s.wallColor, s.wall, {0, 0}, {len, 0}, {len, r}, {0, r});
  };
  const Vec3 bl = f.at(o.x0, o.y0), br = f.at(o.x1, o.y0), tr = f.at(o.x1, o.y1), tl = f.at(o.x0, o.y1);
  reveal(bl, tl, f.a, o.y1 - o.y0);
  reveal(br, tr, -f.a, o.y1 - o.y0);
  reveal(tl, tr, -kUp, o.x1 - o.x0);
  reveal(bl, br, kUp, o.x1 - o.x0);
  const bool door = o.kind == OpenKind::Door || o.kind == OpenKind::Garage;
  const Mat pane = o.kind == OpenKind::Curtain ? MatGlassDark : MatGlass;
  const float depth = -r;
  if (o.kind == OpenKind::Garage) {
    wallPanel(m, f, o.x0, o.y0, o.x1, o.y1, MatTrim, s.doorColor, depth);
    if (lod == 0)
      for (float y = o.y0 + 0.5f; y < o.y1 - 0.1f; y += 0.53f) faceBox(m, f, o.x0 + 0.05f, o.x1 - 0.05f, y - 0.02f, y + 0.02f, depth, depth + 0.025f, MatTrim, s.trimColor);
    return;
  }
  if (o.kind == OpenKind::Door) {
    wallPanel(m, f, o.x0, o.y0, o.x1, o.y1, MatWood, s.doorColor, depth);
    if (lod == 0) {
      const float w = o.x1 - o.x0, h = o.y1 - o.y0;
      faceBox(m, f, o.x0 + w * 0.15f, o.x1 - w * 0.15f, o.y0 + h * 0.58f, o.y1 - h * 0.08f, depth, depth + 0.02f, MatGlass, paneColor(f, o));
      faceBox(m, f, o.x0 + w * 0.15f, o.x1 - w * 0.15f, o.y0 + h * 0.1f, o.y0 + h * 0.48f, depth, depth + 0.03f, MatWood, s.doorColor);
      faceBox(m, f, o.x1 - w * 0.16f, o.x1 - w * 0.1f, o.y0 + h * 0.47f, o.y0 + h * 0.5f, depth, depth + 0.07f, MatChrome, packColor({1, 1, 1}));
    }
  } else {
    wallPanel(m, f, o.x0, o.y0, o.x1, o.y1, pane, paneColor(f, o), depth + 0.03f);
  }
  if (lod > 0) return;
  // Frame inside the reveal, then mullions.
  const float fw = o.kind == OpenKind::Curtain ? 0.05f : 0.07f, fd = 0.08f;
  const Mat frame = o.kind == OpenKind::Curtain || o.kind == OpenKind::Shop ? MatMetal : MatTrim;
  faceBox(m, f, o.x0, o.x0 + fw, o.y0, o.y1, depth, depth + fd, frame, s.frameColor);
  faceBox(m, f, o.x1 - fw, o.x1, o.y0, o.y1, depth, depth + fd, frame, s.frameColor);
  faceBox(m, f, o.x0, o.x1, o.y1 - fw, o.y1, depth, depth + fd, frame, s.frameColor);
  if (!door) faceBox(m, f, o.x0, o.x1, o.y0, o.y0 + fw, depth, depth + fd, frame, s.frameColor);
  const float w = o.x1 - o.x0, h = o.y1 - o.y0;
  if (o.kind == OpenKind::Window) {
    faceBox(m, f, o.x0 + w * 0.5f - 0.025f, o.x0 + w * 0.5f + 0.025f, o.y0, o.y1, depth + 0.01f, depth + 0.07f, frame, s.frameColor);
    faceBox(m, f, o.x0, o.x1, o.y0 + h * 0.5f - 0.03f, o.y0 + h * 0.5f + 0.03f, depth + 0.01f, depth + 0.07f, frame, s.frameColor);
    // Sill and head.
    faceBox(m, f, o.x0 - 0.08f, o.x1 + 0.08f, o.y0 - 0.06f, o.y0, -0.02f, 0.07f, MatStone, s.trimColor);
    faceBox(m, f, o.x0 - 0.06f, o.x1 + 0.06f, o.y1, o.y1 + 0.12f, 0, 0.025f, s.wall == MatBrick ? MatStone : MatTrim, s.trimColor);
    if (s.shutters) {
      faceBox(m, f, o.x0 - 0.5f, o.x0 - 0.08f, o.y0, o.y1, 0, 0.04f, MatWood, s.shutterColor);
      faceBox(m, f, o.x1 + 0.08f, o.x1 + 0.5f, o.y0, o.y1, 0, 0.04f, MatWood, s.shutterColor);
    }
  } else if (o.kind == OpenKind::Shop || o.kind == OpenKind::Bay) {
    const int panes = std::max(1, int(std::round(w / 1.6f)));
    for (int i = 1; i < panes; ++i) {
      const float x = o.x0 + w * i / panes;
      faceBox(m, f, x - 0.035f, x + 0.035f, o.y0, o.y1, depth + 0.01f, depth + 0.09f, frame, s.frameColor);
    }
    faceBox(m, f, o.x0, o.x1, o.y1 - h * 0.22f - 0.035f, o.y1 - h * 0.22f + 0.035f, depth + 0.01f, depth + 0.09f, frame, s.frameColor);
    if (o.kind == OpenKind::Shop) faceBox(m, f, o.x0 - 0.05f, o.x1 + 0.05f, o.y0 - 0.45f, o.y0, 0, 0.06f, MatStone, s.trimColor);
  } else if (o.kind == OpenKind::Curtain) {
    faceBox(m, f, o.x0 + w * 0.5f - 0.03f, o.x0 + w * 0.5f + 0.03f, o.y0, o.y1, depth, depth + 0.1f, MatMetal, s.frameColor);
  }
}


/** Pitched roof over the local rectangle [x0,x1]×[z0,z1] at wall top `y`: gable (ridge along x) or hip. */
void pitchedRoof(Mesh& m, float x0, float x1, float z0, float z1, float y, float pitchDeg, bool hip, bool ridgeAlongZ,
                 Mat roofMat, uint32_t roofColor, uint32_t trimColor, Mat gableMat, uint32_t gableColor, int lod) {
  if (ridgeAlongZ) {
    // Build with the ridge along x in a rotated frame and turn it a quarter.
    const size_t first = m.vertices.size();
    const float cx = (x0 + x1) * 0.5f, cz = (z0 + z1) * 0.5f;
    const float hx = (x1 - x0) * 0.5f, hz = (z1 - z0) * 0.5f;
    pitchedRoof(m, -hz, hz, -hx, hx, y, pitchDeg, hip, false, roofMat, roofColor, trimColor, gableMat, gableColor, lod);
    m.transform(first, Mat4::translation({cx, 0, cz}) * Mat4::rotationY(kPi * 0.5f));
    return;
  }
  const float eave = 0.45f, rake = 0.32f, thick = 0.14f;
  const float tanP = std::tan(pitchDeg * kPi / 180.0f);
  const float zc = (z0 + z1) * 0.5f, halfSpan = (z1 - z0) * 0.5f;
  const float rise = halfSpan * tanP;
  const float yEave = y - eave * tanP;
  const float ridgeY = y + rise;
  const float ex0 = hip ? x0 - eave : x0 - rake, ex1 = hip ? x1 + eave : x1 + rake;
  // Hip ridge shortened so all four slopes share the pitch.
  const float hipIn = hip ? std::min(halfSpan + eave, (x1 - x0) * 0.5f + eave) : 0;
  const float rx0 = hip ? std::min(ex0 + hipIn, (x0 + x1) * 0.5f) : ex0, rx1 = hip ? std::max(ex1 - hipIn, (x0 + x1) * 0.5f) : ex1;
  const float slopeLen = std::sqrt((halfSpan + eave) * (halfSpan + eave) + (ridgeY - yEave) * (ridgeY - yEave));
  for (int side : {1, -1}) {
    const float ze = zc + side * (halfSpan + eave);
    const Vec3 a{ex0, yEave, ze}, b{ex1, yEave, ze}, c{rx1, ridgeY, zc}, d{rx0, ridgeY, zc};
    const Vec3 outward = normalize(Vec3{0, halfSpan + eave, side * (ridgeY - yEave)});
    m.addQuadFacing(a, b, c, d, outward, roofColor, roofMat, {ex0, 0}, {ex1, 0}, {rx1, slopeLen}, {rx0, slopeLen});
    // Underside (soffit plane following the rafters) and fascia.
    const Vec3 down{0, -thick, 0};
    m.addQuadFacing(a + down, b + down, c + down, d + down, -outward, trimColor, MatTrim, {ex0, 0}, {ex1, 0}, {rx1, slopeLen}, {rx0, slopeLen});
    m.addQuadFacing(a + down, b + down, b, a, Vec3{0, 0, float(side)}, trimColor, MatTrim, {ex0, 0}, {ex1, 0}, {ex1, thick}, {ex0, thick});
  }
  if (hip) {
    for (int side : {1, -1}) {
      const float xe = side > 0 ? ex1 : ex0, xr = side > 0 ? rx1 : rx0;
      const Vec3 a{xe, yEave, zc - halfSpan - eave}, b{xe, yEave, zc + halfSpan + eave}, c{xr, ridgeY, zc};
      const Vec3 outward = normalize(Vec3{side * (ridgeY - yEave), std::fabs(xe - xr), 0});
      m.addTriFacing(a, b, c, outward, roofColor, roofMat, {a.z, 0}, {b.z, 0}, {zc, std::fabs(xe - xr)});
      const Vec3 down{0, -thick, 0};
      m.addTriFacing(a + down, b + down, c + down, -outward, trimColor, MatTrim, {a.z, 0}, {b.z, 0}, {zc, 1});
      m.addQuadFacing(a + down, b + down, b, a, Vec3{float(side), 0, 0}, trimColor, MatTrim, {a.z, 0}, {b.z, 0}, {b.z, thick}, {a.z, thick});
    }
  } else {
    // Gable walls up to the ridge, and rake boards along the gable edges.
    for (int side : {1, -1}) {
      const float xw = side > 0 ? x1 : x0;
      const Vec3 a{xw, y, z0}, b{xw, y, z1}, c{xw, ridgeY, zc};
      m.addTriFacing(a, b, c, Vec3{float(side), 0, 0}, gableColor, gableMat, {z0, y}, {z1, y}, {zc, ridgeY});
      const float xr = side > 0 ? ex1 : ex0;
      const Vec3 e0{xr, yEave, z0 - eave}, e1{xr, yEave, z1 + eave}, top{xr, ridgeY, zc};
      const Vec3 down{0, -thick - 0.06f, 0};
      m.addQuadFacing(e0 + down, top + down, top, e0, Vec3{float(side), 0, 0}, trimColor, MatTrim, {0, 0}, {1, 0}, {1, 1}, {0, 1});
      m.addQuadFacing(top + down, e1 + down, e1, top, Vec3{float(side), 0, 0}, trimColor, MatTrim, {0, 0}, {1, 0}, {1, 1}, {0, 1});
      // Underside of the overhang at the rake.
      const float xin = side > 0 ? x1 : x0;
      m.addQuadFacing(Vec3{xin, yEave - thick, z0 - eave}, Vec3{xr, yEave - thick, z0 - eave}, Vec3{xr, ridgeY - thick, zc}, Vec3{xin, ridgeY - thick, zc}, -kUp, trimColor, MatTrim, {0, 0}, {1, 0}, {1, 1}, {0, 1});
      m.addQuadFacing(Vec3{xin, ridgeY - thick, zc}, Vec3{xr, ridgeY - thick, zc}, Vec3{xr, yEave - thick, z1 + eave}, Vec3{xin, yEave - thick, z1 + eave}, -kUp, trimColor, MatTrim, {0, 0}, {1, 0}, {1, 1}, {0, 1});
    }
  }
  if (lod == 0 && rx1 - rx0 > 0.2f) {
    const float cap = 0.09f;
    m.addBox({(rx0 + rx1) * 0.5f, ridgeY + 0.02f, zc}, {(rx1 - rx0) * 0.5f, 0.05f, cap * 1.4f}, 0, roofColor, roofMat);
  }
}


}
