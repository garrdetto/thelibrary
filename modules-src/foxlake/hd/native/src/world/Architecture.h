#pragma once
// Wall, opening and roof pieces shared by the building generators: walls with real holes, recessed windows and doors
// with reveals, frames, mullions, sills and heads, and pitched roofs with eaves, fascia, soffits and rake boards.
#include <vector>

#include "world/MeshBuilder.h"

namespace fp::arch {

inline const Vec3 kUp{0, 1, 0};

/** A wall face: origin at its bottom-left seen from outside, `a` to the right (unit), `n` out (unit). */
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

/** Glass colour for one opening: white, with a per-window random in alpha (the shader lights some panes at night). */
uint32_t paneColor(const Face& f, const Opening& o);
void wallPanel(Mesh& m, const Face& f, float x0, float y0, float x1, float y1, Mat mat, uint32_t color, float out = 0);
/** A box in face coordinates: [x0,x1] along the face, [y0,y1] up, [d0,d1] out from the wall plane. */
void faceBox(Mesh& m, const Face& f, float x0, float x1, float y0, float y1, float d0, float d1, Mat mat, uint32_t color);
/** The wall with rectangular holes, split into the grid of panels around them. */
void wallWithOpenings(Mesh& m, const Face& f, const std::vector<Opening>& open, Mat mat, uint32_t color);
/** Reveals, glass, frame, mullions, sill and head for one opening (lod 0 everything, lod 1 glass and reveals). */
void detailOpening(Mesh& m, const Face& f, const Opening& o, const Style& s, int lod);
/** Pitched roof over the local rectangle [x0,x1]x[z0,z1] at wall top `y`: gable (ridge along x, or z) or hip. */
void pitchedRoof(Mesh& m, float x0, float x1, float z0, float z1, float y, float pitchDeg, bool hip, bool ridgeAlongZ,
                 Mat roofMat, uint32_t roofColor, uint32_t trimColor, Mat gableMat, uint32_t gableColor, int lod);

}
