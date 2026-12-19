#pragma once

#include <array>
#include <vector>

#include "world/MeshBuilder.h"
#include "world/Roads.h"
#include "world/Terrain.h"
#include "world/WorldPack.h"

namespace fp {

/** Repeated props, drawn with GPU instancing. The glTF kinds come from the page's own .glb models when they load. */
enum PropKind : uint32_t {
  PropOak, PropMaple, PropConifer, PropStreetLamp, PropStopSign, PropHydrant, PropMailbox, PropFence, PropBench,
  PropCarSedan, PropCarCoupe, PropCarTruck, PropShrub, PropCount
};
constexpr uint32_t kFirstModelProp = PropCarSedan;
constexpr int kPropLods = 3;

struct Instance {
  float x, y, z, yaw;
  float scale;
  uint32_t tint;
  float sway;
  float pad;
};
static_assert(sizeof(Instance) == 32);

/** Distance (m) up to which each level of detail of a prop is drawn. */
float propLodDistance(PropKind kind, int lod);

/** Procedural prop mesh (kinds below kFirstModelProp), pivot at the base, facing +z. */
void buildPropMesh(PropKind kind, int lod, Mesh& out);

struct PropSet {
  std::array<std::vector<Instance>, PropCount> byKind;
};

/** Street lamps (from the curb sweep), hydrants beside some of them, and stop signs. */
void scatterStreetProps(const RoadNetwork& roads, const std::vector<SignSpot>& lamps, PropSet& out);
/** Yard trees, foundation shrubs, mailbox, fences and a parked car for one lot. */
void scatterLotProps(const WorldPack& pack, const RoadNetwork& roads, const PackLot& lot, PropSet& out);
/** Trees and benches around the town square. */
void scatterSquareProps(const WorldPack& pack, PropSet& out);
/** Woodland over [x0, x0+size]² (jittered grid, density from the forest noise, kept off everything built). */
void scatterWoods(const WorldPack& pack, const RoadNetwork& roads, const Terrain& terrain, float x0, float z0, float size, PropSet& out);
/** Everything above over the whole town (tests). */
void scatterProps(const WorldPack& pack, const RoadNetwork& roads, const std::vector<SignSpot>& lamps, const Terrain& terrain, PropSet& out);

}
