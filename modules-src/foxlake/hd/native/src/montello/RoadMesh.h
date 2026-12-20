#pragma once
// Montello's roads as smooth ribbons: every mapped road, drive, walk and trail, eased through a centripetal
// Catmull-Rom spline and laid at the height Life Sim drives on (bridge decks included). Highways carry painted lines;
// walks are raised concrete with curb faces; bridges get a deck edge and railings; ends get a rounded cap so
// junctions close up.
#include "montello/MontelloMap.h"
#include "world/MeshBuilder.h"

namespace fp {

/** Whether a road is drawn at a level of detail (the coarse level keeps highways, streets and gravel roads). */
bool roadAtLod(const MRoad& road, int lod);

/**
 * Appends a stretch of one road (points `first`..`last`) at a level of detail (0 finest). `index` staggers coplanar
 * layers so crossings never flicker; the rounded caps go only on the road's real ends.
 */
void buildRoad(const MontelloMap& map, const MRoad& road, int index, int lod, Mesh& out, size_t first = 0, size_t last = ~size_t(0));

}
