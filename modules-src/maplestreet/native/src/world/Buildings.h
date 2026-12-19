#pragma once

#include "world/MeshBuilder.h"
#include "world/WorldPack.h"

namespace fp {

/**
 * Procedural modular architecture. Downtown blocks get a stone plinth, storefronts with recessed display windows and
 * doors, upper floors with recessed windows (reveals, frames, sills, lintels), cornices, parapets with coping and roof
 * plant; offices get curtain walls, civic buildings pitched roofs with pediments, the fire station apparatus bays.
 * Houses on the residential lots get foundations, lap siding, brick or stucco, gabled, cross-gabled or hipped roofs with
 * eaves, fascia, soffits and rake trim, recessed trimmed windows with sills and shutters, porches, chimneys and an
 * attached garage at the end of the lot's driveway. lod 0: everything, 1: massing with flat windows, 2: blocks.
 */
void buildCommercial(const PackBuilding& b, int lod, Mesh& out);
void buildHouse(const PackLot& lot, int lod, Mesh& out);
void buildGasStation(const GasStation& gas, int lod, Mesh& out);

/** Footprint (world rectangle) the generated house on a lot occupies, for keeping props off it. */
RectXZ houseFootprint(const PackLot& lot);

}
