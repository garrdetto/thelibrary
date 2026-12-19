#pragma once

#include <vector>

#include "world/MeshBuilder.h"
#include "world/Spline.h"
#include "world/WorldPack.h"

namespace fp {

/**
 * The street network as splines. Straight streets from the layout's rectangles are merged into one centreline per
 * street; the curved streets (Willow Bend, Hollow Bend, Lakeview Dr) are chained into one centripetal Catmull-Rom
 * spline fitted to the layout's points. Junctions are found where centrelines cross or end on another street, and
 * every corner between two arms gets a curb return (a circular fillet tangent to both curb lines). Curbs, gutters and
 * sidewalks are swept along the boundary of the asphalt (every road edge, end and fillet, kept only where asphalt is on
 * one side and not the other), so they wrap corners and stop at openings without special cases. Lane markings are
 * drawn in the shader from the surface UVs (u: metres along the street, v: metres across), so they never seam.
 */
struct RoadDef {
  std::vector<PathSample> path;
  float half = 5;
  bool major = false;
  bool curved = false;
  float length() const { return path.empty() ? 0 : path.back().s; }
};

struct ArmDef {
  int road;
  float s;      // where the arm leaves the junction, along its road
  int dir;      // +1 along the road, -1 against it
  Vec2 d;       // unit direction away from the junction
  float half;
  float reach;  // how far the arm runs before it ends
};

struct JunctionDef {
  Vec2 p;
  int a = -1, b = -1;  // the two roads; `through` is the one whose surface covers the junction box
  int through = -1;
  float sA = 0, sB = 0;
  std::vector<ArmDef> arms;
};

struct FilletDef {
  Vec2 q, ta, tb, c;
  Vec2 da, db;
  float r = 0;
  std::vector<Vec2> arc;  // ta → tb
};

struct SignSpot {
  Vec2 p;
  float yaw;
};

class RoadNetwork {
 public:
  void build(const WorldPack& pack);

  const std::vector<RoadDef>& roads() const { return roads_; }
  const std::vector<JunctionDef>& junctions() const { return junctions_; }
  const std::vector<FilletDef>& fillets() const { return fillets_; }

  /** True when (x, z) is on asphalt (a street, its junction boxes or a curb return), `pad` metres out. */
  bool onAsphalt(Vec2 p, float pad = 0) const;
  /** Distance from (x, z) to the nearest asphalt edge (0 on asphalt), capped at `cap`. */
  float distanceToAsphalt(Vec2 p, float cap) const;
  /** Height of the asphalt at (x, z) (banked curves), or 0 off the road. */
  float surfaceHeight(Vec2 p) const;

  /** Street surfaces, curbs, gutters, sidewalks, crosswalks and stop bars. lod 0: full detail, 1: simple curbs, 2: surfaces only.
   *  `part` of `parts` builds every parts-th street (and curb return and junction), so the work can be spread over frames. */
  void buildMesh(const WorldPack& pack, int lod, Mesh& out, std::vector<SignSpot>* lamps = nullptr, int part = 0, int parts = 1) const;

  std::vector<SignSpot> stopSigns;

 private:
  struct Segment { int road; int i; };
  void index();
  void findJunctions();
  void makeFillets();
  float bankAt(int road, float s) const;
  float heightAt(int road, float s, float offset) const;
  bool inFillet(const FilletDef& f, Vec2 p) const;
  template <typename Fn> void nearSegments(Vec2 p, float radius, Fn&& fn) const;

  std::vector<RoadDef> roads_;
  std::vector<JunctionDef> junctions_;
  std::vector<FilletDef> fillets_;
  std::vector<std::vector<std::pair<float, float>>> cuts_;      // per road: s intervals inside another road's box
  std::vector<std::vector<std::pair<float, float>>> unmarked_;  // per road: s intervals without lane markings
  std::vector<std::vector<float>> junctionS_;                   // per road: s of each junction on it
  // Spatial hash of centreline segments and fillets, 8 m cells.
  float cell_ = 8;
  Vec2 origin_{-2048, -2048};
  int gridW_ = 512;
  std::vector<std::vector<Segment>> grid_;
  std::vector<std::vector<int>> filletGrid_;
};

}
