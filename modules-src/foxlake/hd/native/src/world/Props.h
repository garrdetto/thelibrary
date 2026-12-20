#pragma once

#include <array>
#include <vector>

#include "world/MeshBuilder.h"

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

}
