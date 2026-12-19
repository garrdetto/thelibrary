#include "world/Buildings.h"

#include <algorithm>

namespace fp {

namespace {

const Vec3 kUp{0, 1, 0};

/** A wall face in the building's local frame: origin at its bottom-left seen from outside, `a` to the right, `n` out. */
struct Face {
  Vec3 o, a, n;
  float w, h;
  Vec3 at(float x, float y, float out = 0) const { return o + a * x + kUp * y + n * out; }
};

enum class OpenKind { Window, Door, Shop, Garage, Curtain, Bay };

struct Opening {
  float x0, x1, y0, y1;
  OpenKind kind;
};

/** Glass colour for one opening: white, with a per-window random in alpha (the shader lights some panes at night). */
uint32_t paneColor(const Face& f, const Opening& o) {
  const Vec3 c = f.at((o.x0 + o.x1) * 0.5f, (o.y0 + o.y1) * 0.5f);
  const uint32_t h = hash32(uint32_t(int32_t(std::lround(c.x * 4))) * 73856093u ^ uint32_t(int32_t(std::lround(c.y * 4))) * 19349663u ^ uint32_t(int32_t(std::lround(c.z * 4))) * 83492791u);
  return packColor({1, 1, 1}, float(h & 0xff) / 255.0f);
}

struct Style {
  Mat wall = MatBrick;
  uint32_t wallColor = 0xffffffff;
  uint32_t trimColor = 0xffffffff;
  uint32_t frameColor = 0xffffffff;
  uint32_t doorColor = 0xffffffff;
  float recess = 0.2f;
  bool shutters = false;
  uint32_t shutterColor = 0xff333333;
};

Vec3 hexish(Vec3 c, float shift) { return {saturate(c.x * shift), saturate(c.y * shift), saturate(c.z * shift)}; }

void wallPanel(Mesh& m, const Face& f, float x0, float y0, float x1, float y1, Mat mat, uint32_t color, float out = 0) {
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

/** Window grid of one wall: storefront on the ground floor when `shop`, punched windows above. */
std::vector<Opening> commercialOpenings(const Face& f, float groundTop, float floorH, int floors, bool front, bool shop, bool curtain, bool lite, uint32_t seed) {
  std::vector<Opening> out;
  const int bays = std::max(1, int(std::floor(f.w / 3.4f)));
  const float bay = f.w / bays;
  if (front && shop) {
    const int door = bays / 2;
    for (int i = 0; i < bays; ++i) {
      const float x0 = i * bay + 0.35f, x1 = (i + 1) * bay - 0.35f;
      if (i == door) out.push_back({x0 + bay * 0.18f, x1 - bay * 0.18f, 0.55f, 3.1f, OpenKind::Door});
      else out.push_back({x0, x1, 1.0f, groundTop - 0.7f, OpenKind::Shop});
    }
  } else if (front || !lite) {
    for (int i = 0; i < bays; ++i) {
      if ((hash32(seed + uint32_t(i)) & 3) == 0 && !front) continue;
      const float cx = (i + 0.5f) * bay;
      out.push_back({cx - 0.75f, cx + 0.75f, 1.5f, 3.4f, OpenKind::Window});
    }
  }
  for (int fl = 0; fl < floors; ++fl) {
    const float y0 = groundTop + fl * floorH;
    for (int i = 0; i < bays; ++i) {
      if (lite && !front && (hash32(seed * 31u + uint32_t(fl * 17 + i)) & 1)) continue;
      const float cx = (i + 0.5f) * bay;
      if (curtain) out.push_back({i * bay + 0.12f, (i + 1) * bay - 0.12f, y0 + 0.45f, y0 + floorH - 0.25f, OpenKind::Curtain});
      else out.push_back({cx - 0.72f, cx + 0.72f, y0 + 0.9f, y0 + 2.7f, OpenKind::Window});
    }
  }
  return out;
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

Style styleFor(const PackBuilding& b) {
  Style s;
  const Vec3 base = srgbToLinear(b.color);
  s.wallColor = packColor(b.color);
  s.trimColor = packColor({0.86f, 0.84f, 0.78f});
  s.frameColor = packColor({0.18f, 0.2f, 0.22f});
  s.doorColor = packColor(hexish(b.color, 0.45f));
  (void)base;
  switch (b.kind) {
    case BuildingKind::Bank: case BuildingKind::Townhall: case BuildingKind::Library: case BuildingKind::Police:
      s.wall = MatStucco; s.trimColor = packColor({0.92f, 0.9f, 0.84f}); break;
    case BuildingKind::Office: case BuildingKind::Hotel:
      s.wall = MatStucco; s.frameColor = packColor({0.35f, 0.37f, 0.4f}); break;
    case BuildingKind::Dealer: case BuildingKind::Cinema:
      s.wall = MatStucco; break;
    default:
      s.wall = (hash32(b.seed) % 5) == 0 ? MatStucco : MatBrick;
  }
  return s;
}

bool isShop(BuildingKind k) { return uint32_t(k) <= uint32_t(BuildingKind::Bar) || k == BuildingKind::Retail || k == BuildingKind::Hotel || k == BuildingKind::Cinema; }

}

void buildCommercial(const PackBuilding& b, int lod, Mesh& out) {
  const size_t first = out.vertices.size();
  Mesh& m = out;
  const Style s = styleFor(b);
  const float W = b.w, D = b.d, H = b.h;
  const bool tall = H >= 18 || b.kind == BuildingKind::Office;
  const bool civic = b.kind == BuildingKind::Townhall || b.kind == BuildingKind::Library;
  const bool pitched = civic;
  const float plinth = 0.5f;
  const float wallTop = pitched ? H * 0.72f : H - 0.8f;
  const float groundTop = std::min(4.4f, wallTop - 0.5f);
  const float floorH = 3.3f;
  const int floors = std::max(0, int(std::floor((wallTop - groundTop - 0.6f) / floorH)));

  // Plinth.
  m.addBox({0, plinth * 0.5f, 0}, {W * 0.5f + 0.06f, plinth * 0.5f, D * 0.5f + 0.06f}, 0, s.trimColor, MatStone);

  // Four walls: front (+z), right (+x), back (-z), left (-x).
  const Face faces[4] = {
    {{-W * 0.5f, plinth, D * 0.5f}, {1, 0, 0}, {0, 0, 1}, W, wallTop - plinth},
    {{W * 0.5f, plinth, D * 0.5f}, {0, 0, -1}, {1, 0, 0}, D, wallTop - plinth},
    {{W * 0.5f, plinth, -D * 0.5f}, {-1, 0, 0}, {0, 0, -1}, W, wallTop - plinth},
    {{-W * 0.5f, plinth, -D * 0.5f}, {0, 0, 1}, {-1, 0, 0}, D, wallTop - plinth},
  };
  const bool shop = isShop(b.kind);
  for (int i = 0; i < 4; ++i) {
    const Face& f = faces[i];
    const bool front = i == 0;
    if (lod >= 2) {
      wallPanel(m, f, 0, 0, f.w, f.h, s.wall, s.wallColor);
      continue;
    }
    std::vector<Opening> open;
    if (b.kind == BuildingKind::Fire && front) {
      const int bays = 3;
      const float bw = std::min(4.2f, f.w / (bays + 1));
      for (int k = 0; k < bays; ++k) {
        const float cx = f.w * (k + 1) / (bays + 1.5f);
        open.push_back({cx - bw * 0.5f, cx + bw * 0.5f, 0.0f, 4.3f, OpenKind::Garage});
      }
      open.push_back({f.w - 2.4f, f.w - 1.2f, 0.0f, 2.4f, OpenKind::Door});
    } else {
      open = commercialOpenings(f, groundTop - plinth, floorH, floors, front, shop && front, tall, b.lite && !front, b.seed + uint32_t(i) * 977u);
    }
    if (lod == 1) {
      wallPanel(m, f, 0, 0, f.w, f.h, s.wall, s.wallColor);
      for (const Opening& o : open) {
        const Mat pane = o.kind == OpenKind::Door ? MatWood : o.kind == OpenKind::Garage ? MatTrim : o.kind == OpenKind::Curtain ? MatGlassDark : MatGlass;
        wallPanel(m, f, o.x0, o.y0, o.x1, o.y1, pane, o.kind == OpenKind::Door || o.kind == OpenKind::Garage ? s.doorColor : paneColor(f, o), 0.012f);
      }
      continue;
    }
    wallWithOpenings(m, f, open, s.wall, s.wallColor);
    Style st = s;
    if (b.kind == BuildingKind::Fire) st.doorColor = packColor({0.75f, 0.12f, 0.1f});
    for (const Opening& o : open) detailOpening(m, f, o, st, lod);
    if (lod == 0) {
      // String course between the ground floor and the floors above, and pilasters on civic fronts.
      faceBox(m, f, -0.05f, f.w + 0.05f, groundTop - plinth - 0.05f, groundTop - plinth + 0.2f, 0, 0.08f, MatStone, s.trimColor);
      if (front && (b.kind == BuildingKind::Bank || civic)) {
        const int bays = std::max(2, int(f.w / 3.4f));
        for (int k = 0; k <= bays; ++k) {
          const float x = f.w * k / bays;
          faceBox(m, f, x - 0.25f, x + 0.25f, 0, f.h, 0, 0.18f, MatStone, s.trimColor);
        }
      }
      if (front && shop) {
        // Sign band and awning over the storefront.
        faceBox(m, f, 0.2f, f.w - 0.2f, groundTop - plinth + 0.25f, groundTop - plinth + 0.85f, 0, 0.12f, MatTrim, packColor(hexish(b.color, 0.35f)));
        faceBox(m, f, f.w * 0.3f, f.w * 0.7f, groundTop - plinth + 0.33f, groundTop - plinth + 0.77f, 0.12f, 0.16f, MatSignWhite, packColor({1, 1, 1}));
        if (b.kind == BuildingKind::Diner || b.kind == BuildingKind::Cafe || b.kind == BuildingKind::Grocery || b.kind == BuildingKind::Clothing ||
            b.kind == BuildingKind::Hardware || b.kind == BuildingKind::Retail) {
          const Vec3 awn = (hash32(b.seed) & 1) ? Vec3{0.62f, 0.13f, 0.12f} : Vec3{0.12f, 0.33f, 0.24f};
          const float y0 = groundTop - plinth - 0.05f;
          const Vec3 p0 = f.at(0.3f, y0, 0), p1 = f.at(f.w - 0.3f, y0, 0);
          const Vec3 p2 = f.at(f.w - 0.3f, y0 - 0.6f, 1.5f), p3 = f.at(0.3f, y0 - 0.6f, 1.5f);
          m.addQuadFacing(p0, p1, p2, p3, normalize(f.n + kUp), packColor(awn), MatAwning, {0, 0}, {f.w, 0}, {f.w, 1.6f}, {0, 1.6f});
          m.addQuadFacing(p0, p3, p2, p1, -normalize(f.n + kUp), packColor(awn * 0.8f), MatAwning, {0, 0}, {1.6f, 0}, {1.6f, f.w}, {0, f.w});
          faceBox(m, f, 0.3f, f.w - 0.3f, y0 - 0.85f, y0 - 0.6f, 1.48f, 1.52f, MatAwning, packColor(awn));
        }
        if (b.kind == BuildingKind::Cinema) faceBox(m, f, f.w * 0.15f, f.w * 0.85f, groundTop - plinth - 0.2f, groundTop - plinth + 0.9f, 0.1f, 1.8f, MatLampGlow, packColor({1.0f, 0.85f, 0.55f}));
      }
    }
  }

  // Roof.
  if (pitched) {
    const float overhang = 0.1f;
    pitchedRoof(m, -W * 0.5f - overhang, W * 0.5f + overhang, -D * 0.5f - overhang, D * 0.5f + overhang, wallTop, 28, b.kind == BuildingKind::Library, W < D,
      MatShingle, packColor({0.42f, 0.46f, 0.44f}), s.trimColor, s.wall, s.wallColor, lod);
    if (lod == 0) {
      // Entrance portico: columns and a pediment-like canopy.
      const int cols = 4;
      for (int k = 0; k < cols; ++k) {
        const float x = -W * 0.3f + W * 0.6f * k / (cols - 1);
        m.addCylinder({x, plinth, D * 0.5f + 1.6f}, 0.28f, 0.24f, groundTop - plinth + 1.2f, 12, s.trimColor, MatStone);
      }
      m.addBox({0, groundTop + 1.35f, D * 0.5f + 1.0f}, {W * 0.34f, 0.25f, 1.1f}, 0, s.trimColor, MatStone);
      for (int st = 0; st < 3; ++st) m.addBox({0, plinth - 0.12f - st * 0.15f, D * 0.5f + 1.7f + st * 0.35f}, {W * 0.36f + st * 0.2f, 0.08f, 1.2f + st * 0.0f}, 0, s.trimColor, MatStone);
    }
  } else {
    m.addQuadFacing({-W * 0.5f, wallTop, -D * 0.5f}, {W * 0.5f, wallTop, -D * 0.5f}, {W * 0.5f, wallTop, D * 0.5f}, {-W * 0.5f, wallTop, D * 0.5f}, kUp,
      packColor({0.5f, 0.5f, 0.52f}), MatRoofFlat, {-W * 0.5f, -D * 0.5f}, {W * 0.5f, -D * 0.5f}, {W * 0.5f, D * 0.5f}, {-W * 0.5f, D * 0.5f});
    if (lod <= 1) {
      // Cornice, parapet and coping.
      const float c = 0.35f;
      m.addBox({0, wallTop - 0.25f, 0}, {W * 0.5f + c, 0.22f, D * 0.5f + c}, 0, s.trimColor, MatStone);
      const float pt = 0.25f, ph = H - wallTop;
      for (int i = 0; i < 4; ++i) {
        const bool alongX = i % 2 == 0;
        const float sign = i < 2 ? 1.0f : -1.0f;
        const Vec3 cpos = alongX ? Vec3{0, wallTop + ph * 0.5f, sign * (D * 0.5f - pt * 0.5f)} : Vec3{sign * (W * 0.5f - pt * 0.5f), wallTop + ph * 0.5f, 0};
        const Vec3 half = alongX ? Vec3{W * 0.5f, ph * 0.5f, pt * 0.5f} : Vec3{pt * 0.5f, ph * 0.5f, D * 0.5f - pt};
        m.addBox(cpos, half, 0, s.wallColor, s.wall);
        m.addBox(cpos + Vec3{0, ph * 0.5f + 0.04f, 0}, half + Vec3{0.05f, -ph * 0.5f + 0.04f, 0.05f}, 0, s.trimColor, MatStone);
      }
      if (lod == 0) {
        Rng rng(b.seed * 7 + 3);
        const int units = 1 + int(W * D / 220);
        for (int k = 0; k < units; ++k) {
          const float x = rng.range(-W * 0.32f, W * 0.32f), z = rng.range(-D * 0.32f, D * 0.32f);
          m.addBox({x, wallTop + 0.6f, z}, {rng.range(0.7f, 1.4f), 0.6f, rng.range(0.6f, 1.1f)}, 0, packColor({0.7f, 0.71f, 0.7f}), MatMetal);
        }
        if (tall) m.addBox({W * 0.2f, wallTop + 1.4f, -D * 0.15f}, {1.6f, 1.4f, 1.6f}, 0, s.wallColor, s.wall);
      }
    }
  }
  const float yaw = b.facing > 0 ? 0.0f : kPi;
  m.transform(first, Mat4::translation({b.x, 0, b.z}) * Mat4::rotationY(yaw));
}

namespace {

struct HouseShape {
  float x0, x1, v0, v1;  // main block, lot-local: x from the lot's left edge, v from the front edge back
  float gx0, gx1, gv0, gv1;
  int storeys;
  int roof;              // 0 side gable, 1 front gable, 2 hip, 3 cross gable
  float pitch;
  bool garage;
};

HouseShape shapeFor(const PackLot& lot) {
  Rng rng(lot.seed * 2654435761u + 17);
  HouseShape h{};
  const float setback = (lot.setback > 0 ? lot.setback : 0) + rng.range(9.0f, 11.5f);
  const float w = clamp(lot.w * rng.range(0.4f, 0.5f), 9.5f, std::min(18.0f, lot.w - 10.0f));
  const float d = clamp(lot.d * rng.range(0.24f, 0.3f), 8.5f, 13.0f);
  h.x0 = 7.6f;
  h.x1 = std::min(lot.w - 1.5f, h.x0 + w);
  h.v0 = setback;
  h.v1 = setback + d;
  h.garage = lot.w >= 26;
  h.gx0 = 1.6f; h.gx1 = 7.6f;
  h.gv0 = 12.4f + (lot.setback > 0 ? lot.setback : 0); h.gv1 = h.gv0 + 6.6f;
  h.storeys = rng.uniform() < 0.45f ? 2 : 1;
  h.roof = rng.below(4);
  h.pitch = rng.range(26.0f, 38.0f);
  return h;
}

}

RectXZ houseFootprint(const PackLot& lot) {
  const HouseShape h = shapeFor(lot);
  const float x0 = lot.x + (h.garage ? h.gx0 : h.x0), x1 = lot.x + h.x1;
  const float v0 = h.v0 - 2.4f, v1 = std::max(h.v1, h.garage ? h.gv1 : 0.0f) + 0.6f;
  const float z0 = lot.front > 0 ? lot.z + lot.d - v1 : lot.z + v0;
  const float z1 = lot.front > 0 ? lot.z + lot.d - v0 : lot.z + v1;
  return {(x0 + x1) * 0.5f, (z0 + z1) * 0.5f, x1 - x0, z1 - z0};
}

void buildHouse(const PackLot& lot, int lod, Mesh& out) {
  const size_t first = out.vertices.size();
  Mesh& m = out;
  HouseShape h = shapeFor(lot);
  if (lot.front < 0) {
    // Lots facing -z are built turned around; mirror the plan so the garage still lands on the driveway (lot.x + 4).
    const float x0 = lot.w - h.x1, x1 = lot.w - h.x0, gx0 = lot.w - h.gx1, gx1 = lot.w - h.gx0;
    h.x0 = x0; h.x1 = x1; h.gx0 = gx0; h.gx1 = gx1;
  }
  Rng rng(lot.seed * 40503u + 5);
  static const Vec3 sidings[] = {{0.86f, 0.84f, 0.78f}, {0.62f, 0.7f, 0.74f}, {0.74f, 0.69f, 0.56f}, {0.55f, 0.6f, 0.5f}, {0.8f, 0.76f, 0.7f}, {0.48f, 0.52f, 0.58f}};
  static const Vec3 roofs[] = {{0.28f, 0.28f, 0.3f}, {0.36f, 0.27f, 0.22f}, {0.3f, 0.34f, 0.32f}, {0.42f, 0.4f, 0.38f}};
  static const Vec3 doors[] = {{0.52f, 0.1f, 0.1f}, {0.12f, 0.2f, 0.36f}, {0.16f, 0.3f, 0.2f}, {0.2f, 0.16f, 0.12f}};
  Style s;
  const int clad = rng.below(5);
  s.wall = clad == 0 ? MatBrick : clad == 1 ? MatStucco : MatSiding;
  const Vec3 wallRgb = s.wall == MatBrick ? Vec3{0.78f, 0.6f, 0.52f} : sidings[rng.below(6)];
  s.wallColor = packColor(wallRgb);
  s.trimColor = packColor({0.93f, 0.92f, 0.88f});
  s.frameColor = s.trimColor;
  s.doorColor = packColor(doors[rng.below(4)]);
  s.recess = 0.12f;
  s.shutters = s.wall != MatStucco && rng.uniform() < 0.5f;
  s.shutterColor = packColor(rng.uniform() < 0.5f ? Vec3{0.12f, 0.14f, 0.16f} : Vec3{0.2f, 0.28f, 0.22f});
  const uint32_t roofColor = packColor(roofs[rng.below(4)]);

  // Lot-local frame: x from the lot's left edge (as the lot faces its street), v back from the front edge.
  // Build in local coordinates with +z toward the street, then place.
  const float found = 0.45f, storeyH = 2.85f;
  const float wallTop = found + h.storeys * storeyH;
  auto local = [&](float x, float v) { return Vec2{x, -v}; };
  const Vec2 a = local(h.x0, h.v1), b = local(h.x1, h.v0);
  const float X0 = a.x, X1 = b.x, Z0 = a.y, Z1 = b.y;  // Z1 is the front (toward the street)
  const float W = X1 - X0, D = Z1 - Z0;

  m.addBox({(X0 + X1) * 0.5f, found * 0.5f, (Z0 + Z1) * 0.5f}, {W * 0.5f + 0.05f, found * 0.5f, D * 0.5f + 0.05f}, 0, packColor({0.66f, 0.65f, 0.62f}), MatConcrete);
  const Face faces[4] = {
    {{X0, found, Z1}, {1, 0, 0}, {0, 0, 1}, W, wallTop - found},
    {{X1, found, Z1}, {0, 0, -1}, {1, 0, 0}, D, wallTop - found},
    {{X1, found, Z0}, {-1, 0, 0}, {0, 0, -1}, W, wallTop - found},
    {{X0, found, Z0}, {0, 0, 1}, {-1, 0, 0}, D, wallTop - found},
  };
  for (int i = 0; i < 4; ++i) {
    const Face& f = faces[i];
    if (lod >= 2) { wallPanel(m, f, 0, 0, f.w, f.h, s.wall, s.wallColor); continue; }
    std::vector<Opening> open;
    const int bays = std::max(1, int(f.w / 3.0f));
    for (int st = 0; st < h.storeys; ++st) {
      const float y0 = st * storeyH;
      for (int k = 0; k < bays; ++k) {
        const float cx = f.w * (k + 0.5f) / bays;
        if (i == 0 && st == 0 && k == bays / 2) { open.push_back({cx - 0.48f, cx + 0.48f, 0.02f, 2.15f, OpenKind::Door}); continue; }
        if (i != 0 && (hash32(lot.seed + uint32_t(i * 31 + st * 7 + k)) % 3) == 0) continue;
        const bool bay = i == 0 && st == 0 && bays >= 3 && k == 0 && (lot.seed & 4);
        if (bay) open.push_back({cx - 1.1f, cx + 1.1f, 0.6f, 2.2f, OpenKind::Bay});
        else open.push_back({cx - 0.5f, cx + 0.5f, y0 + 0.85f, y0 + 2.25f, OpenKind::Window});
      }
    }
    if (lod == 1) {
      wallPanel(m, f, 0, 0, f.w, f.h, s.wall, s.wallColor);
      for (const Opening& o : open) wallPanel(m, f, o.x0, o.y0, o.x1, o.y1, o.kind == OpenKind::Door ? MatWood : MatGlass, o.kind == OpenKind::Door ? s.doorColor : paneColor(f, o), 0.012f);
      continue;
    }
    wallWithOpenings(m, f, open, s.wall, s.wallColor);
    for (const Opening& o : open) detailOpening(m, f, o, s, lod);
    if (lod == 0) {
      // Corner boards on clapboard, a water table at the foundation line.
      if (s.wall == MatSiding) {
        faceBox(m, f, -0.02f, 0.14f, 0, f.h, 0, 0.03f, MatTrim, s.trimColor);
        faceBox(m, f, f.w - 0.14f, f.w + 0.02f, 0, f.h, 0, 0.03f, MatTrim, s.trimColor);
      }
      faceBox(m, f, -0.04f, f.w + 0.04f, 0, 0.16f, 0, 0.04f, MatTrim, s.trimColor);
      if (h.storeys == 2) faceBox(m, f, -0.03f, f.w + 0.03f, storeyH - 0.05f, storeyH + 0.07f, 0, 0.03f, MatTrim, s.trimColor);
    }
  }

  // Roof.
  const Mat gableMat = s.wall;
  switch (h.roof) {
    case 0: pitchedRoof(m, X0, X1, Z0, Z1, wallTop, h.pitch, false, false, MatShingle, roofColor, s.trimColor, gableMat, s.wallColor, lod); break;
    case 1: pitchedRoof(m, X0, X1, Z0, Z1, wallTop, h.pitch, false, true, MatShingle, roofColor, s.trimColor, gableMat, s.wallColor, lod); break;
    case 2: pitchedRoof(m, X0, X1, Z0, Z1, wallTop, h.pitch * 0.85f, true, false, MatShingle, roofColor, s.trimColor, gableMat, s.wallColor, lod); break;
    default: {
      pitchedRoof(m, X0, X1, Z0, Z1, wallTop, h.pitch, false, false, MatShingle, roofColor, s.trimColor, gableMat, s.wallColor, lod);
      // Front-facing cross gable over the middle third.
      const float cw = W * 0.38f, cx = (X0 + X1) * 0.5f + W * 0.12f;
      const float tanP = std::tan(h.pitch * kPi / 180.0f);
      if (lod <= 1 && cw * 0.5f * tanP < D * 0.5f * tanP) {
        pitchedRoof(m, cx - cw * 0.5f, cx + cw * 0.5f, Z1 - D * 0.5f, Z1 + 0.02f, wallTop, h.pitch, false, true, MatShingle, roofColor, s.trimColor, gableMat, s.wallColor, lod);
      }
    }
  }

  if (lod <= 1) {
    // Front porch with a shed roof on posts.
    const float pw = std::min(W * 0.55f, 6.0f), pd = 2.2f;
    const float px = (X0 + X1) * 0.5f;
    m.addBox({px, found * 0.5f, Z1 + pd * 0.5f}, {pw * 0.5f, found * 0.5f, pd * 0.5f}, 0, packColor({0.68f, 0.67f, 0.64f}), MatConcrete);
    m.addBox({px, found * 0.3f, Z1 + pd + 0.35f}, {0.75f, found * 0.3f, 0.35f}, 0, packColor({0.68f, 0.67f, 0.64f}), MatConcrete);
    const float py = found + 2.7f;
    for (int k = 0; k < 2 + (pw > 4 ? 1 : 0); ++k) {
      const float x = px - pw * 0.5f + 0.2f + (pw - 0.4f) * k / (1 + (pw > 4 ? 1 : 0));
      m.addBox({x, (found + py) * 0.5f, Z1 + pd - 0.2f}, {0.09f, (py - found) * 0.5f, 0.09f}, 0, s.trimColor, MatTrim);
    }
    const Vec3 r0{px - pw * 0.5f - 0.2f, py + 0.45f, Z1}, r1{px + pw * 0.5f + 0.2f, py + 0.45f, Z1};
    const Vec3 r2{px + pw * 0.5f + 0.2f, py, Z1 + pd + 0.25f}, r3{px - pw * 0.5f - 0.2f, py, Z1 + pd + 0.25f};
    m.addQuadFacing(r0, r1, r2, r3, normalize(Vec3{0, 1, 0.2f}), roofColor, MatShingle, {r0.x, 0}, {r1.x, 0}, {r1.x, pd}, {r0.x, pd});
    m.addQuadFacing(r0 + Vec3{0, -0.1f, 0}, r1 + Vec3{0, -0.1f, 0}, r2 + Vec3{0, -0.1f, 0}, r3 + Vec3{0, -0.1f, 0}, normalize(Vec3{0, -1, -0.2f}), s.trimColor, MatTrim, {0, 0}, {1, 0}, {1, 1}, {0, 1});
    m.addBox({px, py - 0.08f, Z1 + pd + 0.2f}, {pw * 0.5f + 0.2f, 0.12f, 0.06f}, 0, s.trimColor, MatTrim);
    if (lod == 0 && (lot.seed & 2)) {
      const float tanP = std::tan(h.pitch * kPi / 180.0f);
      const float top = wallTop + (h.roof == 1 ? W : D) * 0.5f * tanP + 0.6f;
      m.addBox({X0 + W * 0.18f, (found + top) * 0.5f + 1.0f, (Z0 + Z1) * 0.5f - D * 0.12f}, {0.45f, (top - found) * 0.5f - 1.0f, 0.6f}, 0, packColor({0.7f, 0.48f, 0.4f}), MatBrick);
    }
  }

  if (h.garage) {
    const Vec2 ga = local(h.gx0, h.gv1), gb = local(h.gx1, h.gv0);
    const float gX0 = ga.x, gX1 = gb.x, gZ0 = ga.y, gZ1 = gb.y;
    const float gTop = found * 0.3f + 2.9f;
    m.addBox({(gX0 + gX1) * 0.5f, 0.07f, (gZ0 + gZ1) * 0.5f}, {(gX1 - gX0) * 0.5f, 0.07f, (gZ1 - gZ0) * 0.5f}, 0, packColor({0.66f, 0.65f, 0.62f}), MatConcrete);
    const float gw = gX1 - gX0, gd = gZ1 - gZ0;
    const Face gf[3] = {
      {{gX0, 0.14f, gZ1}, {1, 0, 0}, {0, 0, 1}, gw, gTop - 0.14f},
      {{gX1, 0.14f, gZ0}, {-1, 0, 0}, {0, 0, -1}, gw, gTop - 0.14f},
      {{gX0, 0.14f, gZ0}, {0, 0, 1}, {-1, 0, 0}, gd, gTop - 0.14f},
    };
    for (int i = 0; i < 3; ++i) {
      std::vector<Opening> open;
      if (i == 0) open.push_back({0.5f, gw - 0.5f, 0.0f, 2.25f, OpenKind::Garage});
      if (lod >= 1) {
        wallPanel(m, gf[i], 0, 0, gf[i].w, gf[i].h, s.wall, s.wallColor);
        for (const Opening& o : open) wallPanel(m, gf[i], o.x0, o.y0, o.x1, o.y1, MatTrim, s.trimColor, 0.012f);
        continue;
      }
      wallWithOpenings(m, gf[i], open, s.wall, s.wallColor);
      for (const Opening& o : open) detailOpening(m, gf[i], o, s, lod);
    }
    // The garage's inner side wall is the house when they touch; otherwise close it.
    {
      const bool right = gX0 >= X1 - 0.05f;
      const Face inner = right ? Face{{gX0, 0.14f, gZ0}, {0, 0, 1}, {-1, 0, 0}, gd, gTop - 0.14f} : Face{{gX1, 0.14f, gZ1}, {0, 0, -1}, {1, 0, 0}, gd, gTop - 0.14f};
      wallPanel(m, inner, 0, 0, inner.w, inner.h, s.wall, s.wallColor);
    }
    if (gX0 >= X1 - 0.05f) {
      // Mirrored plan: the third outer wall is on the garage's +x side.
      const Face outer{{gX1, 0.14f, gZ1}, {0, 0, -1}, {1, 0, 0}, gd, gTop - 0.14f};
      wallPanel(m, outer, 0, 0, outer.w, outer.h, s.wall, s.wallColor);
    }
    pitchedRoof(m, gX0, gX1, gZ0, gZ1, gTop, 24, false, true, MatShingle, roofColor, s.trimColor, gableMat, s.wallColor, lod);
  }

  // Place: local +z is toward the street. Lots facing +z keep the orientation; lots facing -z are turned around.
  Mat4 place;
  if (lot.front > 0) place = Mat4::translation({lot.x, 0, lot.z + lot.d});
  else place = Mat4::translation({lot.x + lot.w, 0, lot.z}) * Mat4::rotationY(kPi);
  m.transform(first, place);
}

void buildGasStation(const GasStation& gas, int lod, Mesh& out) {
  const RectXZ& c = gas.canopy;
  const float top = 5.2f, thick = 0.75f;
  const uint32_t white = packColor({0.93f, 0.93f, 0.92f});
  out.addBox({c.cx, top + thick * 0.5f, c.cz}, {c.sx * 0.5f, thick * 0.5f, c.sz * 0.5f}, 0, white, MatTrim, true);
  if (lod <= 1) {
    out.addBox({c.cx, top + thick * 0.62f, c.cz}, {c.sx * 0.5f + 0.02f, 0.12f, c.sz * 0.5f + 0.02f}, 0, packColor({0.7f, 0.12f, 0.1f}), MatSignRed);
    for (int i = 0; i < 4; ++i) {
      const float x = c.cx + (i % 2 ? 1 : -1) * c.sx * 0.32f, z = c.cz + (i / 2 ? 1 : -1) * c.sz * 0.25f;
      out.addBox({x, top - 0.02f, z}, {1.2f, 0.03f, 0.3f}, 0, packColor({1, 0.97f, 0.9f}), MatLampGlow);
    }
  }
  for (Vec2 p : gas.pumps) {
    out.addBox({p.x, 0.12f, p.y}, {0.9f, 0.12f, 2.4f}, 0, packColor({0.7f, 0.7f, 0.68f}), MatConcrete);
    out.addBox({p.x, 0.24f + 0.85f, p.y}, {0.32f, 0.85f, 0.55f}, 0, white, MatPlastic);
    if (lod == 0) {
      out.addBox({p.x, 1.55f, p.y}, {0.34f, 0.18f, 0.4f}, 0, packColor({0.1f, 0.12f, 0.14f}), MatGlassDark);
      out.addBox({p.x, 0.24f + 1.95f, p.y}, {0.36f, 0.12f, 0.58f}, 0, packColor({0.72f, 0.12f, 0.1f}), MatSignRed);
    }
    out.addBox({p.x, top * 0.5f, p.y + (p.y > c.cz ? 1.5f : -1.5f)}, {0.22f, top * 0.5f, 0.22f}, 0, white, MatMetal);
  }
  PackBuilding store;
  store.x = gas.store.cx;
  store.z = gas.store.cz;
  store.w = gas.store.sx;
  store.d = gas.store.sz;
  store.h = 4.6f;
  store.facing = -1;
  store.color = {0.88f, 0.86f, 0.8f};
  store.kind = BuildingKind::Gas;
  store.seed = 99;
  buildCommercial(store, lod, out);
}

}
