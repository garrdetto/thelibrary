#pragma once
// Montello's buildings from their real footprints: walls round each footprint from the lowest ground at the walls up
// to the measured eave behind each wall, with windows, doors, shop fronts and overhead doors cut into them by kind;
// the lidar-measured roof on each covering rectangle (gable along either axis, hip, single slope or flat with a
// parapet) in the aerial photo's roof colour; posts and a slab for fuel canopies. Three levels of detail.
#include "montello/MontelloMap.h"
#include "world/MeshBuilder.h"

namespace fp {

void buildMontelloBuilding(const MBuilding& b, int lod, Mesh& out);

}
