#include "doc/Document.h"
#include "doc/Terrain.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <limits>
#include <unordered_set>

#include <yyjson.h>

#include "doc/Catalog.h"
#include "doc/Finishes.h"
#include "doc/Path.h"
#include "doc/Placed.h"
#include "doc/Polygon.h"

namespace hb::doc {

namespace {

/** A photographic set worn in another colour: its light and shade kept, its own hue replaced by the finish colour. */
constexpr Material recoloured(Material material) {
  material.recolour = true;
  return material;
}

constexpr FinishInfo kFinishes[] = {
  {"drywall-white", "Drywall, white", {{0.86f, 0.85f, 0.82f}, 0.9f, 0.0f, SurfaceClass::Matte, "plaster"}},
  {"brick-red", "Brick, red", {{0.55f, 0.25f, 0.18f}, 0.9f, 0.0f, SurfaceClass::Matte, "brick"}},
  {"wood-oak", "Wood, oak", {{0.48f, 0.32f, 0.2f}, 0.8f, 0.0f, SurfaceClass::Matte, "oak"}},
  {"concrete", "Concrete", {{0.42f, 0.41f, 0.39f}, 1.0f, 0.0f, SurfaceClass::Matte, "concrete"}},
  {"siding-grey", "Lap siding, grey", {{0.52f, 0.54f, 0.55f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"paint-sage", "Painted, sage", {{0.42f, 0.5f, 0.4f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"metal-steel", "Metal, brushed steel", {{0.75f, 0.76f, 0.77f}, 0.35f, 1.0f, SurfaceClass::Glossy, "steel"}},
  {"glass-clear", "Glass, clear", {{0.02f, 0.02f, 0.025f}, 0.05f, 0.0f, SurfaceClass::Clear}},
  {"tile-white", "Tile, white", {{0.9f, 0.9f, 0.88f}, 0.3f, 0.0f, SurfaceClass::Glossy, "tile"}},
  {"roof-charcoal", "Roofing, charcoal", {{0.16f, 0.16f, 0.17f}, 0.95f, 0.0f, SurfaceClass::Matte, "shingles"}},
  {"trim-white", "Trim, white paint", {{0.88f, 0.88f, 0.86f}, 0.35f, 0.0f, SurfaceClass::Glossy}},
  {"floor-maple", "Floor, maple", {{0.66f, 0.5f, 0.34f}, 0.55f, 0.0f, SurfaceClass::Glossy, "maple"}},
  {"stucco-cream", "Stucco, cream", {{0.78f, 0.72f, 0.6f}, 0.95f, 0.0f, SurfaceClass::Matte, "stucco"}},
  {"shingle-brown", "Shingles, weathered brown", {{0.3f, 0.23f, 0.18f}, 0.95f, 0.0f, SurfaceClass::Matte, "shingles"}},
  {"deck-cedar", "Decking, cedar", {{0.56f, 0.34f, 0.21f}, 0.8f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"deck-teak", "Decking, teak oil", {{0.5f, 0.35f, 0.2f}, 0.6f, 0.0f, SurfaceClass::Glossy, "decking"}},
  {"deck-ipe", "Decking, ipe", {{0.3f, 0.18f, 0.11f}, 0.65f, 0.0f, SurfaceClass::Glossy, "decking"}},
  {"deck-grey", "Decking, weathered grey", {{0.47f, 0.45f, 0.42f}, 0.9f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"deck-composite", "Decking, composite brown", {{0.36f, 0.27f, 0.2f}, 0.75f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"lumber-treated", "Lumber, pressure-treated", {{0.46f, 0.42f, 0.31f}, 0.95f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"asphalt", "Asphalt", {{0.1f, 0.1f, 0.1f}, 0.9f, 0.0f, SurfaceClass::Matte, "asphalt"}},
  {"pavers-brick", "Pavers, red brick", {{0.5f, 0.26f, 0.2f}, 0.9f, 0.0f, SurfaceClass::Matte, "brick-pavers"}},
  {"pavers-grey", "Pavers, grey concrete", {{0.58f, 0.57f, 0.55f}, 0.9f, 0.0f, SurfaceClass::Matte, "concrete-pavers"}},
  {"pavers-sand", "Pavers, sandstone buff", {{0.74f, 0.64f, 0.5f}, 0.9f, 0.0f, SurfaceClass::Matte, "concrete-pavers"}},
  {"gravel", "Gravel", {{0.5f, 0.48f, 0.45f}, 1.0f, 0.0f, SurfaceClass::Matte, "gravel"}},
  {"flagstone", "Flagstone", {{0.5f, 0.48f, 0.45f}, 0.9f, 0.0f, SurfaceClass::Matte, "flagstone"}},
  {"concrete-light", "Concrete, light broom", {{0.68f, 0.67f, 0.64f}, 0.95f, 0.0f, SurfaceClass::Matte, "concrete"}},
  {"brick-grey", "Brick, grey", recoloured({{0.42f, 0.42f, 0.43f}, 0.9f, 0.0f, SurfaceClass::Matte, "brick"})},
  {"brick-light", "Brick, light grey", recoloured({{0.66f, 0.65f, 0.63f}, 0.9f, 0.0f, SurfaceClass::Matte, "brick"})},
  {"brick-white", "Brick, white", recoloured({{0.84f, 0.83f, 0.8f}, 0.9f, 0.0f, SurfaceClass::Matte, "brick"})},
  {"brick-buff", "Brick, buff", recoloured({{0.72f, 0.62f, 0.47f}, 0.9f, 0.0f, SurfaceClass::Matte, "brick"})},
  {"brick-tan", "Brick, tan", recoloured({{0.58f, 0.43f, 0.3f}, 0.9f, 0.0f, SurfaceClass::Matte, "brick"})},
  {"brick-charcoal", "Brick, charcoal", recoloured({{0.2f, 0.2f, 0.21f}, 0.9f, 0.0f, SurfaceClass::Matte, "brick"})},
  {"brick-brown", "Brick, chocolate brown", recoloured({{0.32f, 0.21f, 0.15f}, 0.9f, 0.0f, SurfaceClass::Matte, "brick"})},
  {"stone-grey", "Stone, grey fieldstone", recoloured({{0.48f, 0.47f, 0.45f}, 0.95f, 0.0f, SurfaceClass::Matte, "flagstone"})},
  {"stone-buff", "Stone, buff ledgestone", recoloured({{0.66f, 0.58f, 0.46f}, 0.95f, 0.0f, SurfaceClass::Matte, "flagstone"})},
  {"siding-white", "Lap siding, white", {{0.85f, 0.85f, 0.83f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-cream", "Lap siding, cream", {{0.8f, 0.75f, 0.62f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-tan", "Lap siding, tan", {{0.6f, 0.52f, 0.41f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-sage", "Lap siding, sage", {{0.45f, 0.52f, 0.43f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-blue", "Lap siding, slate blue", {{0.36f, 0.44f, 0.52f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-navy", "Lap siding, navy", {{0.16f, 0.21f, 0.31f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-charcoal", "Lap siding, charcoal", {{0.19f, 0.2f, 0.21f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-red", "Lap siding, barn red", {{0.45f, 0.14f, 0.11f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"paint-black", "Painted, black", {{0.04f, 0.04f, 0.045f}, 0.4f, 0.0f, SurfaceClass::Glossy}},
  {"paint-red", "Painted, deep red", {{0.4f, 0.07f, 0.06f}, 0.4f, 0.0f, SurfaceClass::Glossy}},
  {"paint-navy", "Painted, navy", {{0.1f, 0.15f, 0.27f}, 0.4f, 0.0f, SurfaceClass::Glossy}},
  {"paint-green", "Painted, forest green", {{0.12f, 0.26f, 0.17f}, 0.4f, 0.0f, SurfaceClass::Glossy}},
  {"paint-grey", "Painted, dove grey", {{0.56f, 0.57f, 0.57f}, 0.4f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-almond", "Painted, almond", {{0.8f, 0.74f, 0.63f}, 0.4f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"wood-walnut", "Wood, walnut stain", {{0.27f, 0.17f, 0.1f}, 0.6f, 0.0f, SurfaceClass::Glossy, "decking"}},
  {"wood-cedar", "Wood, natural cedar", {{0.6f, 0.38f, 0.22f}, 0.8f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"metal-black", "Metal, black aluminium", {{0.05f, 0.05f, 0.055f}, 0.4f, 1.0f, SurfaceClass::Glossy, "steel"}},
  {"metal-bronze", "Metal, dark bronze", {{0.2f, 0.14f, 0.09f}, 0.4f, 1.0f, SurfaceClass::Glossy, "steel"}},
  {"roof-brown", "Roofing, weathered brown", recoloured({{0.27f, 0.2f, 0.15f}, 0.95f, 0.0f, SurfaceClass::Matte, "shingles"})},
  {"roof-slate", "Roofing, slate grey", recoloured({{0.33f, 0.35f, 0.38f}, 0.95f, 0.0f, SurfaceClass::Matte, "shingles"})},
  {"roof-black", "Roofing, black", recoloured({{0.07f, 0.07f, 0.075f}, 0.95f, 0.0f, SurfaceClass::Matte, "shingles"})},
  {"roof-green", "Roofing, forest green", recoloured({{0.15f, 0.25f, 0.17f}, 0.95f, 0.0f, SurfaceClass::Matte, "shingles"})},
  {"roof-red", "Roofing, terracotta red", recoloured({{0.45f, 0.19f, 0.12f}, 0.95f, 0.0f, SurfaceClass::Matte, "shingles"})},
  {"plaster-white", "Pool plaster, white", recoloured({{0.86f, 0.87f, 0.85f}, 0.9f, 0.0f, SurfaceClass::Matte, "plaster"})},
  {"plaster-blue", "Pool plaster, light blue", recoloured({{0.56f, 0.72f, 0.82f}, 0.9f, 0.0f, SurfaceClass::Matte, "plaster"})},
  {"pebble-grey", "Pool pebble, grey", recoloured({{0.46f, 0.5f, 0.52f}, 0.95f, 0.0f, SurfaceClass::Matte, "gravel"})},
  {"pebble-blue", "Pool pebble, midnight blue", recoloured({{0.2f, 0.26f, 0.36f}, 0.95f, 0.0f, SurfaceClass::Matte, "gravel"})},
  {"tile-blue", "Tile, pool blue", recoloured({{0.12f, 0.36f, 0.6f}, 0.3f, 0.0f, SurfaceClass::Glossy, "tile"})},
  {"tile-aqua", "Tile, aqua", recoloured({{0.24f, 0.6f, 0.64f}, 0.3f, 0.0f, SurfaceClass::Glossy, "tile"})},
  {"tile-navy", "Tile, navy", recoloured({{0.08f, 0.13f, 0.3f}, 0.3f, 0.0f, SurfaceClass::Glossy, "tile"})},
  {"travertine", "Travertine", recoloured({{0.8f, 0.74f, 0.62f}, 0.9f, 0.0f, SurfaceClass::Matte, "flagstone"})},
  {"oak-wide", "Floor, wide oak boards", {{0.55f, 0.4f, 0.26f}, 0.55f, 0.0f, SurfaceClass::Glossy, "oak-wide"}},
  {"walnut-boards", "Floor, walnut", {{0.32f, 0.21f, 0.14f}, 0.55f, 0.0f, SurfaceClass::Glossy, "walnut-boards"}},
  {"hickory", "Floor, hickory", {{0.5f, 0.36f, 0.24f}, 0.55f, 0.0f, SurfaceClass::Glossy, "hickory"}},
  {"herringbone-oak", "Floor, oak herringbone", {{0.5f, 0.36f, 0.23f}, 0.55f, 0.0f, SurfaceClass::Glossy, "herringbone-oak"}},
  {"parquet", "Floor, diagonal parquet", {{0.45f, 0.3f, 0.18f}, 0.55f, 0.0f, SurfaceClass::Glossy, "parquet"}},
  {"mahogany", "Floor, mahogany", {{0.36f, 0.18f, 0.11f}, 0.55f, 0.0f, SurfaceClass::Glossy, "mahogany"}},
  {"dark-boards", "Floor, dark aged boards", {{0.2f, 0.14f, 0.1f}, 0.55f, 0.0f, SurfaceClass::Glossy, "dark-boards"}},
  {"oak-grey", "Floor, grey-washed oak", recoloured({{0.5f, 0.47f, 0.43f}, 0.6f, 0.0f, SurfaceClass::Glossy, "oak-wide"})},
  {"oak-white", "Floor, whitewashed oak", recoloured({{0.74f, 0.7f, 0.63f}, 0.6f, 0.0f, SurfaceClass::Glossy, "oak-wide"})},
  {"oak-ebony", "Floor, ebony oak", recoloured({{0.09f, 0.075f, 0.065f}, 0.6f, 0.0f, SurfaceClass::Glossy, "oak-wide"})},
  {"grey-boards", "Boards, weathered grey", {{0.42f, 0.4f, 0.37f}, 0.95f, 0.0f, SurfaceClass::Matte, "grey-boards"}},
  {"cedar-boards", "Boards, natural cedar", {{0.5f, 0.33f, 0.21f}, 0.95f, 0.0f, SurfaceClass::Matte, "cedar-boards"}},
  {"checker-marble", "Tile, checkerboard marble", {{0.45f, 0.44f, 0.42f}, 0.3f, 0.0f, SurfaceClass::Glossy, "checker-marble"}},
  {"tile-travertine", "Tile, travertine", {{0.7f, 0.62f, 0.5f}, 0.3f, 0.0f, SurfaceClass::Glossy, "travertine"}},
  {"victorian-tile", "Tile, Victorian pattern", {{0.4f, 0.35f, 0.3f}, 0.3f, 0.0f, SurfaceClass::Glossy, "victorian-tile"}},
  {"blue-pattern-tile", "Tile, blue pattern", {{0.45f, 0.52f, 0.6f}, 0.3f, 0.0f, SurfaceClass::Glossy, "blue-pattern-tile"}},
  {"marble-white", "Marble, white", {{0.8f, 0.79f, 0.77f}, 0.3f, 0.0f, SurfaceClass::Glossy, "marble-white"}},
  {"marble-black", "Marble, black", {{0.07f, 0.07f, 0.075f}, 0.3f, 0.0f, SurfaceClass::Glossy, "marble-black"}},
  {"terrazzo", "Terrazzo", {{0.68f, 0.66f, 0.62f}, 0.3f, 0.0f, SurfaceClass::Glossy, "terrazzo"}},
  {"black-slate", "Tile, black slate", {{0.1f, 0.1f, 0.11f}, 0.9f, 0.0f, SurfaceClass::Matte, "black-slate"}},
  {"slate-tile", "Tile, slate grey", {{0.33f, 0.35f, 0.37f}, 0.9f, 0.0f, SurfaceClass::Matte, "slate-tile"}},
  {"terracotta", "Tile, terracotta", recoloured({{0.6f, 0.31f, 0.2f}, 0.9f, 0.0f, SurfaceClass::Matte, "terracotta"})},
  {"square-white", "Tile, square white", {{0.88f, 0.88f, 0.86f}, 0.3f, 0.0f, SurfaceClass::Glossy, "square-tile"}},
  {"square-black", "Tile, square black", {{0.06f, 0.06f, 0.065f}, 0.3f, 0.0f, SurfaceClass::Glossy, "square-tile"}},
  {"square-sage", "Tile, square sage", {{0.45f, 0.54f, 0.45f}, 0.3f, 0.0f, SurfaceClass::Glossy, "square-tile"}},
  {"square-blue", "Tile, square blue", {{0.24f, 0.38f, 0.55f}, 0.3f, 0.0f, SurfaceClass::Glossy, "square-tile"}},
  {"square-blush", "Tile, square blush", {{0.76f, 0.56f, 0.5f}, 0.3f, 0.0f, SurfaceClass::Glossy, "square-tile"}},
  {"carpet-cream", "Carpet, plush cream", {{0.78f, 0.72f, 0.62f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-oatmeal", "Carpet, plush oatmeal", {{0.6f, 0.53f, 0.43f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-grey", "Carpet, plush grey", {{0.42f, 0.42f, 0.43f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-charcoal", "Carpet, plush charcoal", {{0.13f, 0.13f, 0.14f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-navy", "Carpet, plush navy", {{0.08f, 0.12f, 0.24f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-blue", "Carpet, plush blue", {{0.25f, 0.36f, 0.5f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-sage", "Carpet, plush sage", {{0.36f, 0.43f, 0.33f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-forest", "Carpet, plush forest", {{0.08f, 0.2f, 0.13f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-burgundy", "Carpet, plush burgundy", {{0.3f, 0.05f, 0.07f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-rust", "Carpet, plush rust", {{0.5f, 0.2f, 0.1f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-mustard", "Carpet, plush mustard", {{0.62f, 0.42f, 0.12f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-blush", "Carpet, plush blush", {{0.7f, 0.47f, 0.43f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-teal", "Carpet, plush teal", {{0.08f, 0.33f, 0.35f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"carpet-chocolate", "Carpet, plush chocolate", {{0.2f, 0.12f, 0.08f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-plush"}},
  {"loop-cream", "Carpet, loop cream", {{0.78f, 0.72f, 0.62f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-loop"}},
  {"loop-oatmeal", "Carpet, loop oatmeal", {{0.6f, 0.53f, 0.43f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-loop"}},
  {"loop-grey", "Carpet, loop grey", {{0.42f, 0.42f, 0.43f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-loop"}},
  {"loop-charcoal", "Carpet, loop charcoal", {{0.13f, 0.13f, 0.14f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-loop"}},
  {"loop-blue", "Carpet, loop blue", {{0.25f, 0.36f, 0.5f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-loop"}},
  {"loop-sage", "Carpet, loop sage", {{0.36f, 0.43f, 0.33f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-loop"}},
  {"weave-natural", "Carpet, woven natural", {{0.62f, 0.5f, 0.34f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-weave"}},
  {"weave-grey", "Carpet, woven grey", {{0.42f, 0.42f, 0.43f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-weave"}},
  {"weave-chocolate", "Carpet, woven chocolate", {{0.2f, 0.12f, 0.08f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-weave"}},
  {"carpet-grid", "Carpet, grid", {{0.4f, 0.38f, 0.36f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-grid"}},
  {"carpet-checker", "Carpet, checked", {{0.4f, 0.35f, 0.3f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-checker"}},
  {"carpet-dots", "Carpet, small squares", {{0.35f, 0.35f, 0.38f}, 1.0f, 0.0f, SurfaceClass::Matte, "carpet-dots"}},
  {"brick-herringbone", "Pavers, herringbone brick", {{0.45f, 0.25f, 0.19f}, 1.0f, 0.0f, SurfaceClass::Matte, "brick-herringbone"}},
  {"hex-pavers", "Pavers, hexagon", {{0.5f, 0.49f, 0.47f}, 1.0f, 0.0f, SurfaceClass::Matte, "hex-pavers"}},
  {"patio-tile", "Paving, sandstone tile", {{0.6f, 0.52f, 0.4f}, 1.0f, 0.0f, SurfaceClass::Matte, "patio-tile"}},
  {"bluestone", "Paving, bluestone flags", {{0.33f, 0.36f, 0.39f}, 1.0f, 0.0f, SurfaceClass::Matte, "bluestone"}},
  {"cobbles", "Cobblestones", {{0.36f, 0.34f, 0.32f}, 1.0f, 0.0f, SurfaceClass::Matte, "cobbles"}},
  {"stacked-stone", "Stone, stacked ledge", recoloured({{0.42f, 0.39f, 0.35f}, 1.0f, 0.0f, SurfaceClass::Matte, "stacked-stone"})},
  {"pea-gravel", "Pea gravel", {{0.58f, 0.52f, 0.43f}, 1.0f, 0.0f, SurfaceClass::Matte, "pea-gravel"}},
  {"river-stones", "River stones", {{0.45f, 0.43f, 0.4f}, 1.0f, 0.0f, SurfaceClass::Matte, "river-stones"}},
  {"mulch", "Bark mulch", {{0.22f, 0.14f, 0.09f}, 1.0f, 0.0f, SurfaceClass::Matte, "mulch"}},
  {"garden-soil", "Garden soil", {{0.16f, 0.11f, 0.08f}, 1.0f, 0.0f, SurfaceClass::Matte, "garden-soil"}},
  {"play-sand", "Sand", {{0.72f, 0.62f, 0.45f}, 1.0f, 0.0f, SurfaceClass::Matte, "play-sand"}},
  {"mulch-red", "Bark mulch, red", recoloured({{0.36f, 0.12f, 0.07f}, 1.0f, 0.0f, SurfaceClass::Matte, "mulch"})},
  {"mulch-black", "Bark mulch, black", recoloured({{0.05f, 0.045f, 0.04f}, 1.0f, 0.0f, SurfaceClass::Matte, "mulch"})},
  {"porch-grey", "Porch paint, battleship grey", {{0.36f, 0.38f, 0.4f}, 0.85f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"porch-green", "Porch paint, dark green", {{0.1f, 0.2f, 0.15f}, 0.85f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"porch-white", "Porch paint, white", {{0.84f, 0.84f, 0.81f}, 0.85f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"porch-blue", "Porch paint, haint blue", {{0.55f, 0.7f, 0.74f}, 0.85f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"deck-charcoal", "Decking, composite charcoal", {{0.17f, 0.17f, 0.18f}, 0.85f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"deck-redwood", "Decking, redwood", {{0.42f, 0.19f, 0.12f}, 0.85f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"deck-sand", "Decking, composite sand", {{0.62f, 0.54f, 0.42f}, 0.85f, 0.0f, SurfaceClass::Matte, "decking"}},
  {"porch-checker", "Porch, checkerboard", {{0.5f, 0.5f, 0.48f}, 0.85f, 0.0f, SurfaceClass::Matte, "checker-marble"}},
  {"paint-white", "Painted, white", {{0.9f, 0.9f, 0.88f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-ivory", "Painted, ivory", {{0.86f, 0.82f, 0.72f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-greige", "Painted, greige", {{0.68f, 0.64f, 0.57f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-sky", "Painted, sky", {{0.6f, 0.72f, 0.8f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-denim", "Painted, denim", {{0.24f, 0.35f, 0.48f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-teal", "Painted, teal", {{0.12f, 0.36f, 0.38f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-mint", "Painted, mint", {{0.66f, 0.8f, 0.7f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-olive", "Painted, olive", {{0.36f, 0.37f, 0.22f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-yellow", "Painted, yellow", {{0.86f, 0.72f, 0.38f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-terracotta", "Painted, terracotta", {{0.65f, 0.33f, 0.22f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-blush", "Painted, blush", {{0.84f, 0.66f, 0.6f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-plum", "Painted, plum", {{0.28f, 0.14f, 0.24f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"paint-charcoal", "Painted, charcoal", {{0.15f, 0.155f, 0.165f}, 0.45f, 0.0f, SurfaceClass::Glossy, "plaster"}},
  {"stucco-white", "Stucco, white", {{0.84f, 0.83f, 0.8f}, 0.95f, 0.0f, SurfaceClass::Matte, "stucco"}},
  {"stucco-sand", "Stucco, sand", {{0.68f, 0.57f, 0.42f}, 0.95f, 0.0f, SurfaceClass::Matte, "stucco"}},
  {"stucco-grey", "Stucco, grey", {{0.5f, 0.5f, 0.49f}, 0.95f, 0.0f, SurfaceClass::Matte, "stucco"}},
  {"stucco-terracotta", "Stucco, terracotta", {{0.6f, 0.34f, 0.23f}, 0.95f, 0.0f, SurfaceClass::Matte, "stucco"}},
  {"stucco-sage", "Stucco, sage", {{0.5f, 0.54f, 0.42f}, 0.95f, 0.0f, SurfaceClass::Matte, "stucco"}},
  {"siding-black", "Lap siding, black", {{0.05f, 0.05f, 0.055f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-yellow", "Lap siding, yellow", {{0.76f, 0.62f, 0.32f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-forest", "Lap siding, forest", {{0.12f, 0.22f, 0.16f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-sky", "Lap siding, sky", {{0.52f, 0.64f, 0.72f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"siding-burgundy", "Lap siding, burgundy", {{0.27f, 0.07f, 0.08f}, 0.85f, 0.0f, SurfaceClass::Matte, "siding"}},
  {"bark", "Bark", recoloured({{0.2f, 0.14f, 0.1f}, 1.0f, 0.0f, SurfaceClass::Matte, "mulch"})},
  {"leaf-green", "Leaves, green", {{0.11f, 0.2f, 0.05f}, 1.0f, 0.0f, SurfaceClass::Matte}},
  {"leaf-dark", "Leaves, dark green", {{0.05f, 0.12f, 0.04f}, 1.0f, 0.0f, SurfaceClass::Matte}},
  {"leaf-red", "Leaves, copper", {{0.28f, 0.08f, 0.06f}, 1.0f, 0.0f, SurfaceClass::Matte}},
  {"bamboo", "Bamboo", {{0.62f, 0.5f, 0.27f}, 0.9f, 0.0f, SurfaceClass::Matte}},
  {"metal-brass", "Metal, brushed brass", {{0.78f, 0.57f, 0.27f}, 0.35f, 1.0f, SurfaceClass::Glossy, "steel"}},
  {"metal-copper", "Metal, copper", {{0.72f, 0.4f, 0.27f}, 0.35f, 1.0f, SurfaceClass::Glossy, "steel"}},
  {"metal-white", "Metal, white enamel", {{0.86f, 0.86f, 0.85f}, 0.4f, 0.0f, SurfaceClass::Glossy, "plaster"}},
};

constexpr uint32_t kFinishCount = sizeof(kFinishes) / sizeof(kFinishes[0]);

bool finite(const glm::vec3& v) { return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z); }

void note(ValidationReport* report, std::string text) {
  if (!report) return;
  report->corrected++;
  if (report->notes.size() < 32) report->notes.push_back(std::move(text));
}

float clampTracked(float value, float lo, float hi, bool& changed) {
  const float out = std::isfinite(value) ? std::clamp(value, lo, hi) : lo;
  if (out != value) changed = true;
  return out;
}

double numberOr(yyjson_val* value, double fallback) {
  return value && yyjson_is_num(value) ? yyjson_get_num(value) : fallback;
}

/** An object's host from JSON: absent is no host; present, it must be a whole id in range, or the record is invalid. */
std::optional<ObjectId> hostOf(yyjson_val* value) {
  if (!value) return kNoObject;
  if (!yyjson_is_num(value)) return std::nullopt;
  const double host = yyjson_get_num(value);
  if (!(host >= 1 && host <= kMaxObjectId && host == std::floor(host))) return std::nullopt;
  return static_cast<ObjectId>(host);
}

glm::vec3 vec3Or(yyjson_val* value, glm::vec3 fallback) {
  if (!value || !yyjson_is_arr(value) || yyjson_arr_size(value) != 3) return fallback;
  return {static_cast<float>(numberOr(yyjson_arr_get(value, 0), fallback.x)), static_cast<float>(numberOr(yyjson_arr_get(value, 1), fallback.y)),
    static_cast<float>(numberOr(yyjson_arr_get(value, 2), fallback.z))};
}

glm::vec2 vec2Or(yyjson_val* value, glm::vec2 fallback) {
  if (!value || !yyjson_is_arr(value) || yyjson_arr_size(value) != 2) return fallback;
  return {static_cast<float>(numberOr(yyjson_arr_get(value, 0), fallback.x)), static_cast<float>(numberOr(yyjson_arr_get(value, 1), fallback.y))};
}

void writeVec2(yyjson_mut_doc* doc, yyjson_mut_val* object, const char* key, const glm::vec2& v) {
  yyjson_mut_val* array = yyjson_mut_arr(doc);
  yyjson_mut_arr_add_real(doc, array, v.x);
  yyjson_mut_arr_add_real(doc, array, v.y);
  yyjson_mut_obj_add_val(doc, object, key, array);
}

void writeFinish(yyjson_mut_doc* doc, yyjson_mut_val* object, const char* key, uint32_t finish) {
  const std::string_view text = finishKey(finish);
  yyjson_mut_obj_add_strn(doc, object, key, text.data(), text.size());
}

// Architecture is kept to the millimetre: it keeps saved files short and makes every stored value exact.
float mm(float value) { return std::round(value * 1000.0f) / 1000.0f; }

float clampMm(float value, float lo, float hi) { return mm(std::isfinite(value) ? std::clamp(value, lo, hi) : lo); }

bool segmentsMeet(glm::vec2 p, glm::vec2 q, glm::vec2 r, glm::vec2 s) {
  const auto cross = [](glm::vec2 o, glm::vec2 a, glm::vec2 b) { return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x); };
  const auto within = [](glm::vec2 a, glm::vec2 b, glm::vec2 c) {
    return std::min(a.x, b.x) - 1e-5f <= c.x && c.x <= std::max(a.x, b.x) + 1e-5f && std::min(a.y, b.y) - 1e-5f <= c.y && c.y <= std::max(a.y, b.y) + 1e-5f;
  };
  const float d1 = cross(r, s, p);
  const float d2 = cross(r, s, q);
  const float d3 = cross(p, q, r);
  const float d4 = cross(p, q, s);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  constexpr float kTouch = 1e-6f;
  return (std::abs(d1) < kTouch && within(r, s, p)) || (std::abs(d2) < kTouch && within(r, s, q)) || (std::abs(d3) < kTouch && within(p, q, r)) ||
    (std::abs(d4) < kTouch && within(p, q, s));
}

/** How a traced deck's outline came through cleaning. */
enum class OutlineFit { Invalid, Kept, Renumbered };

/**
 * A traced deck's outline to the millimetre, counter-clockwise, without repeated or straight-through corners, with its house edges
 * (flags) following the corners they start from. Invalid when it is not a simple polygon of 3 to kMaxDeckOutline corners, smaller
 * than a minimum deck, or reaching past the largest deck's extents from its centre. Renumbered when corners were dropped or the
 * winding turned, so edge numbers (the stairs') no longer hold.
 */
OutlineFit cleanOutline(const Object& in, std::vector<glm::vec2>& points, uint32_t& house) {
  const std::vector<glm::vec2>& source = in.outline;
  if (source.size() < 3 || source.size() > kMaxDeckOutline) return OutlineFit::Invalid;
  struct Corner {
    glm::vec2 p;
    bool house;
  };
  std::vector<Corner> corners;
  corners.reserve(source.size());
  for (size_t i = 0; i < source.size(); ++i) {
    if (!std::isfinite(source[i].x) || !std::isfinite(source[i].y)) return OutlineFit::Invalid;
    corners.push_back({{mm(source[i].x), mm(source[i].y)}, ((in.flags >> i) & 1u) != 0});
  }
  bool renumbered = false;
  for (bool again = true; again && corners.size() >= 3;) {
    again = false;
    for (size_t i = 0; i < corners.size() && corners.size() >= 3; ++i) {
      const size_t before = (i + corners.size() - 1) % corners.size();
      const size_t after = (i + 1) % corners.size();
      const glm::vec2 d1 = corners[i].p - corners[before].p;
      const glm::vec2 d2 = corners[after].p - corners[i].p;
      const float l1 = glm::length(d1);
      const float l2 = glm::length(d2);
      if (l1 < 0.002f) {
        corners[before].house = corners[i].house;
      } else if (l2 >= 0.002f && glm::dot(d1, d2) > 0.0f && std::abs(d1.x * d2.y - d1.y * d2.x) / (l1 + l2) < 0.001f) {
        corners[before].house = corners[before].house && corners[i].house;
      } else {
        continue;
      }
      corners.erase(corners.begin() + static_cast<std::ptrdiff_t>(i));
      renumbered = again = true;
      break;
    }
  }
  if (corners.size() < 3) return OutlineFit::Invalid;
  std::vector<glm::vec2> ring;
  for (const Corner& corner : corners) ring.push_back(corner.p);
  const float area = geom::signedArea(ring);
  if (std::abs(area) < kMinDeckSide * kMinDeckSide) return OutlineFit::Invalid;
  if (area < 0.0f) {
    const size_t n = corners.size();
    std::vector<Corner> turned(n);
    for (size_t k = 0; k < n; ++k) turned[k] = {corners[n - 1 - k].p, corners[(2 * n - 2 - k) % n].house};
    corners = std::move(turned);
    renumbered = true;
  }
  const size_t n = corners.size();
  for (const Corner& corner : corners) {
    if (std::abs(corner.p.x) > kMaxDeckWidth * 0.5f || std::abs(corner.p.y) > kMaxDeckDepth * 0.5f) return OutlineFit::Invalid;
  }
  for (size_t i = 0; i < n; ++i) {
    const glm::vec2 a = corners[i].p;
    const glm::vec2 b = corners[(i + 1) % n].p;
    // A corner that doubles straight back folds the outline over itself.
    const glm::vec2 c = corners[(i + 2) % n].p;
    const glm::vec2 d1 = b - a;
    const glm::vec2 d2 = c - b;
    if (std::abs(d1.x * d2.y - d1.y * d2.x) < 1e-6f && glm::dot(d1, d2) < 0.0f) return OutlineFit::Invalid;
    for (size_t j = i + 2; j < n; ++j) {
      if (i == 0 && j == n - 1) continue;
      if (segmentsMeet(a, b, corners[j].p, corners[(j + 1) % n].p)) return OutlineFit::Invalid;
    }
  }
  points.clear();
  house = 0;
  for (size_t i = 0; i < n; ++i) {
    points.push_back(corners[i].p);
    if (corners[i].house) house |= 1u << i;
  }
  return renumbered ? OutlineFit::Renumbered : OutlineFit::Kept;
}

void writeVec3(yyjson_mut_doc* doc, yyjson_mut_val* object, const char* key, const glm::vec3& v) {
  yyjson_mut_val* array = yyjson_mut_arr(doc);
  yyjson_mut_arr_add_real(doc, array, v.x);
  yyjson_mut_arr_add_real(doc, array, v.y);
  yyjson_mut_arr_add_real(doc, array, v.z);
  yyjson_mut_obj_add_val(doc, object, key, array);
}

// Control characters become spaces (they would also cost six bytes each in JSON), and the result is cut to
// kMaxNameBytes on a UTF-8 character boundary.
std::string cleanName(std::string_view text) {
  std::string out(text);
  for (char& c : out) {
    const auto byte = static_cast<unsigned char>(c);
    if (byte < 0x20 || byte == 0x7F) c = ' ';
  }
  if (out.size() > kMaxNameBytes) {
    size_t cut = kMaxNameBytes;
    while (cut > 0 && (static_cast<unsigned char>(out[cut]) & 0xC0) == 0x80) cut--;
    out.resize(cut);
  }
  return out;
}

}

const FinishInfo* finishTable(uint32_t& count) {
  count = kFinishCount;
  return kFinishes;
}

uint32_t finishCount() { return kFinishCount; }

std::string_view finishKey(uint32_t finish) { return finish < kFinishCount ? kFinishes[finish].key : kFinishes[0].key; }

std::optional<uint32_t> finishFromKey(std::string_view key) {
  for (uint32_t i = 0; i < kFinishCount; ++i) {
    if (kFinishes[i].key == key) return i;
  }
  return std::nullopt;
}

bool Object::operator==(const Object& other) const {
  return id == other.id && kind == other.kind && name == other.name && position == other.position && yawDegrees == other.yawDegrees &&
    size == other.size && finish == other.finish && finish2 == other.finish2 && level == other.level && host == other.host &&
    style == other.style && a == other.a && b == other.b && thickness == other.thickness && pitch == other.pitch && overhang == other.overhang &&
    model == other.model && finish3 == other.finish3 && flags == other.flags && outline == other.outline;
}

Object* Document::find(ObjectId id) {
  for (Object& object : objects) {
    if (object.id == id) return &object;
  }
  return nullptr;
}

const Object* Document::find(ObjectId id) const { return const_cast<Document*>(this)->find(id); }

float levelElevation(uint32_t level) { return static_cast<float>(std::min(level, kMaxLevel)) * kStoreyHeight; }

std::string_view kindKey(ObjectKind kind) {
  switch (kind) {
    case ObjectKind::Wall: return "wall";
    case ObjectKind::Door: return "door";
    case ObjectKind::Window: return "window";
    case ObjectKind::Roof: return "roof";
    case ObjectKind::Item: return "item";
    case ObjectKind::Deck: return "deck";
    case ObjectKind::Path: return "path";
    case ObjectKind::Pool: return "pool";
    case ObjectKind::Fence: return "fence";
    case ObjectKind::Room: return "room";
    case ObjectKind::Stairs: return "stairs";
    case ObjectKind::Bed: return "bed";
    case ObjectKind::Structure: return "structure";
    case ObjectKind::Rug: return "rug";
    case ObjectKind::Block: break;
  }
  return "block";
}

namespace {

constexpr std::string_view kRoofStyles[] = {"gable", "hip", "shed", "flat", "gambrel", "mansard", "saltbox", "dutch-gable", "butterfly"};
constexpr std::string_view kRoofFlagKeys[] = {"ridge-caps", "gutters", "dormer", "dormer-window"};

std::optional<ObjectKind> kindFromKey(std::string_view key) {
  for (uint32_t value = 1; value <= kLastKind; ++value) {
    const auto kind = static_cast<ObjectKind>(value);
    if (kindKey(kind) == key) return kind;
  }
  return std::nullopt;
}

uint32_t roofStyleFromKey(std::string_view key) {
  for (uint32_t i = 0; i < kRoofStyleCount; ++i) {
    if (kRoofStyles[i] == key) return i;
  }
  return 0;
}

}

std::string_view roofStyleKey(uint32_t style) { return kRoofStyles[style < kRoofStyleCount ? style : 0]; }

namespace {
constexpr std::string_view kDeckSides[] = {"front", "left", "right", "back"};
}

namespace {
constexpr std::string_view kPathEdgings[] = {"none", "border", "curb"};
}

std::string_view pathEdgingKey(uint32_t edging) { return kPathEdgings[edging < kPathEdgingCount ? edging : 0]; }

namespace {
constexpr std::string_view kPoolShapes[] = {"rectangle", "rounded", "oval", "kidney"};
constexpr std::string_view kPoolFeatureKeys[] = {"steps", "lights", "ladder"};
static_assert(sizeof(kPoolShapes) / sizeof(kPoolShapes[0]) == kPoolShapeCount);
}

std::string_view poolShapeKey(uint32_t shape) { return kPoolShapes[shape < kPoolShapeCount ? shape : 0]; }

namespace {
constexpr std::string_view kDoorStyles[] = {"flush", "panel", "half-glass", "full-glass", "french", "sliding", "dutch", "barn",
  "craftsman", "shaker", "sidelights", "bifold", "modern-slot", "louvered",
  "arched", "arched-panel", "farmhouse", "double-panel", "pivot", "transom-entry", "sidelights-transom", "pocket", "barn-glass",
  "steel-glass", "slider-wide", "folding-wall", "screen", "planks", "porthole",
  "garage-raised", "garage-carriage", "garage-flush", "garage-glass", "garage-ribbed", "garage-windows", "garage-board", "garage-plank",
  "garage-long", "garage-slat", "garage-crossbuck"};
constexpr std::string_view kWindowStyles[] = {"standard", "picture", "double-hung", "colonial", "casement", "sliding", "prairie", "transom", "awning",
  "single-hung", "hopper", "french-casement", "craftsman", "end-vent", "glass-block",
  "arched", "gothic", "round", "octagon", "diamond", "jalousie", "bay", "bow", "greenhouse", "steel-grid"};
static_assert(sizeof(kDoorStyles) / sizeof(kDoorStyles[0]) == kDoorStyleCount);
static_assert(sizeof(kWindowStyles) / sizeof(kWindowStyles[0]) == kWindowStyleCount);

uint32_t openingStyleFromKey(ObjectKind kind, std::string_view key) {
  const bool door = kind == ObjectKind::Door;
  const uint32_t count = door ? kDoorStyleCount : kWindowStyleCount;
  for (uint32_t i = 0; i < count; ++i) {
    if ((door ? kDoorStyles[i] : kWindowStyles[i]) == key) return i;
  }
  return 0;
}
}

std::string_view doorStyleKey(uint32_t style) { return kDoorStyles[style < kDoorStyleCount ? style : 0]; }
std::string_view windowStyleKey(uint32_t style) { return kWindowStyles[style < kWindowStyleCount ? style : 0]; }

std::string_view deckSideKey(DeckSide side) { return kDeckSides[static_cast<uint32_t>(side) < kDeckSideCount ? static_cast<uint32_t>(side) : 0]; }

std::optional<DeckSide> deckSideFromKey(std::string_view key) {
  for (uint32_t i = 0; i < kDeckSideCount; ++i) {
    if (kDeckSides[i] == key) return static_cast<DeckSide>(i);
  }
  return std::nullopt;
}

uint32_t defaultFinish(std::string_view key) { return finishFromKey(key).value_or(0); }

float normalizeYaw(float degrees) {
  if (!std::isfinite(degrees)) return 0.0f;
  float out = std::fmod(degrees, 360.0f);
  if (out < 0.0f) out += 360.0f;
  if (out >= 360.0f) out = 0.0f;
  return out;
}

void sanitize(Object& object, const Lot& lot, ValidationReport* report) {
  const Object before = object;
  const float halfW = lot.width * 0.5f;
  const float halfD = lot.depth * 0.5f;
  bool unused = false;
  if (static_cast<uint32_t>(object.kind) < static_cast<uint32_t>(ObjectKind::Block) || static_cast<uint32_t>(object.kind) > kLastKind) {
    object.kind = ObjectKind::Block;
  }
  if (object.finish >= kFinishCount) object.finish = 0;
  if (object.finish2 >= kFinishCount) object.finish2 = 0;
  Object clean;
  clean.id = object.id;
  clean.kind = object.kind;
  clean.finish = object.finish;
  clean.size = glm::vec3(0.0f);

  switch (object.kind) {
    case ObjectKind::Block: {
      clean.name = cleanName(object.name);
      clean.size.x = clampTracked(object.size.x, kMinSize, kMaxSize, unused);
      clean.size.y = clampTracked(object.size.y, kMinSize, kMaxSize, unused);
      clean.size.z = clampTracked(object.size.z, kMinSize, kMaxSize, unused);
      clean.position.x = clampTracked(object.position.x, -halfW, halfW, unused);
      clean.position.y = clampTracked(object.position.y, kMinElevation, kMaxElevation, unused);
      clean.position.z = clampTracked(object.position.z, -halfD, halfD, unused);
      clean.yawDegrees = normalizeYaw(object.yawDegrees);
      break;
    }
    case ObjectKind::Wall: {
      clean.level = std::min(object.level, kMaxLevel);
      clean.finish2 = object.finish2;
      clean.a = {clampMm(object.a.x, -halfW, halfW), clampMm(object.a.y, -halfD, halfD)};
      clean.b = {clampMm(object.b.x, -halfW, halfW), clampMm(object.b.y, -halfD, halfD)};
      if (glm::length(clean.b - clean.a) < kMinWallLength) {
        // Too short to be a wall: grow it from its start, back into the lot if it would leave it.
        const float step = kMinWallLength;
        clean.b = {clean.a.x + step <= halfW ? mm(clean.a.x + step) : mm(clean.a.x - step), clean.a.y};
      }
      clean.size.y = clampMm(object.size.y, kMinWallHeight, kMaxWallHeight);
      clean.thickness = clampMm(object.thickness, kMinThickness, kMaxThickness);
      clean.overhang = clampMm(object.overhang, 0.0f, std::min(kMaxWainscot, clean.size.y));
      clean.style = clean.overhang > 0.0f && object.style < kFinishCount ? object.style : 0;
      if (clean.overhang > 0.0f && object.style >= kFinishCount) clean.overhang = 0.0f;
      break;
    }
    case ObjectKind::Door:
    case ObjectKind::Window: {
      clean.host = object.host;
      clean.position.x = clampMm(object.position.x, 0.0f, 2.0f * kMaxLot);
      clean.position.y = clampMm(object.position.y, 0.0f, kMaxSill);
      clean.size.x = clampMm(object.size.x, kMinOpening, kMaxOpeningWidth);
      clean.size.y = clampMm(object.size.y, kMinOpening, kMaxOpeningHeight);
      clean.style = object.style < (object.kind == ObjectKind::Door ? kDoorStyleCount : kWindowStyleCount) ? object.style : 0;
      clean.flags = object.flags & kOpeningFlagMask;
      if (object.kind == ObjectKind::Door) clean.flags &= ~kOpeningBox;
      else clean.flags &= ~kOpeningMirror;
      if (clean.flags & (kOpeningShutters | kOpeningBox)) clean.finish2 = object.finish2;
      break;
    }
    case ObjectKind::Roof: {
      clean.level = std::min(object.level, kMaxLevel);
      clean.finish2 = object.finish2;
      clean.position.x = clampMm(object.position.x, -halfW, halfW);
      clean.position.y = clampMm(object.position.y, 0.0f, kMaxElevation);
      clean.position.z = clampMm(object.position.z, -halfD, halfD);
      clean.yawDegrees = mm(normalizeYaw(object.yawDegrees));
      if (clean.yawDegrees >= 360.0f) clean.yawDegrees = 0.0f;
      clean.size.x = clampMm(object.size.x, kMinRoofSide, kMaxRoofSide);
      clean.size.z = clampMm(object.size.z, kMinRoofSide, kMaxRoofSide);
      clean.style = object.style < kRoofStyleCount ? object.style : 0;
      clean.pitch = clampMm(object.pitch, 0.0f, kMaxPitch);
      clean.overhang = clampMm(object.overhang, 0.0f, kMaxOverhang);
      clean.finish3 = object.finish3 < kFinishCount ? object.finish3 : 0;
      clean.flags = object.flags & kRoofFlagMask;
      if (!(clean.flags & kRoofDormer)) clean.flags &= ~kRoofDormerWindow;
      break;
    }
    case ObjectKind::Item: {
      clean.finish = 0;
      clean.model = object.model < modelCount() ? object.model : 0;
      clean.level = std::min(object.level, kMaxLevel);
      const glm::vec3 native = model(clean.model).size;
      for (int axis = 0; axis < 3; ++axis) {
        const SizeRange range = itemSizeRange(clean.model, axis);
        const float requested = object.size[axis] > 0.0f ? object.size[axis] : native[axis];
        clean.size[axis] = clampMm(requested, range.lo, range.hi);
      }
      if (object.host != kNoObject) {
        clean.host = object.host;
        clean.position.x = clampMm(object.position.x, 0.0f, 2.0f * kMaxLot);
        clean.position.y = clampMm(object.position.y, 0.0f, kMaxWallHeight);
        clean.position.z = object.position.z < 0.0f ? -1.0f : 1.0f;
      } else {
        clean.position.x = clampMm(object.position.x, -halfW, halfW);
        clean.position.y = clampMm(object.position.y, 0.0f, kMaxItemElevation);
        clean.position.z = clampMm(object.position.z, -halfD, halfD);
        clean.yawDegrees = mm(normalizeYaw(object.yawDegrees));
        if (clean.yawDegrees >= 360.0f) clean.yawDegrees = 0.0f;
      }
      break;
    }
    case ObjectKind::Fence: {
      clean.finish2 = object.finish2;
      clean.style = object.style < fenceStyleCount() ? object.style : 0;
      const FenceStyle& style = fenceStyle(clean.style);
      clean.a = {clampMm(object.a.x, -halfW, halfW), clampMm(object.a.y, -halfD, halfD)};
      clean.b = {clampMm(object.b.x, -halfW, halfW), clampMm(object.b.y, -halfD, halfD)};
      if (glm::length(clean.b - clean.a) < kMinFenceLength) {
        const float step = kMinFenceLength;
        clean.b = {clean.a.x + step <= halfW ? mm(clean.a.x + step) : mm(clean.a.x - step), clean.a.y};
      }
      clean.size.y = clampMm(object.size.y, style.lo, style.hi);
      const float length = glm::length(clean.b - clean.a);
      if ((object.flags & kFenceGate) && length >= kMinGate + 0.3f) {
        clean.flags = kFenceGate;
        clean.size.x = clampMm(object.size.x, kMinGate, std::min(kMaxGate, std::floor((length - 0.3f) * 1000.0f) / 1000.0f));
        const float reach = clean.size.x * 0.5f + 0.15f;
        clean.position.x = clampMm(object.position.x, reach, std::max(reach, length - reach));
      }
      break;
    }
    case ObjectKind::Room: {
      clean.level = std::min(object.level, kMaxLevel);
      clean.position = {clampMm(object.position.x, -halfW, halfW), 0.0f, clampMm(object.position.z, -halfD, halfD)};
      clean.flags = object.flags & kRoomFlagMask;
      if (!(clean.flags & kRoomFloor)) clean.finish = 0;
      if (clean.flags & kRoomCeiling) clean.finish2 = object.finish2;
      if (clean.flags & kRoomWalls) clean.finish3 = object.finish3 < kFinishCount ? object.finish3 : 0;
      break;
    }
    case ObjectKind::Stairs:
    case ObjectKind::Bed:
    case ObjectKind::Structure:
    case ObjectKind::Rug: {
      clean.finish2 = object.finish2;
      clean.finish3 = object.finish3 < kFinishCount ? object.finish3 : 0;
      clean.style = object.style < placedStyleCount(object.kind) ? object.style : 0;
      const PlacedStyle& style = placedStyle(object.kind, clean.style);
      for (int axis = 0; axis < 3; ++axis) {
        clean.size[axis] = style.hi[axis] > 0.0f ? clampMm(object.size[axis], style.lo[axis], style.hi[axis]) : 0.0f;
      }
      clean.position = {clampMm(object.position.x, -halfW, halfW), 0.0f, clampMm(object.position.z, -halfD, halfD)};
      clean.yawDegrees = mm(normalizeYaw(object.yawDegrees));
      if (clean.yawDegrees >= 360.0f) clean.yawDegrees = 0.0f;
      clean.flags = object.flags & placedOptionMask(object.kind);
      if (object.kind == ObjectKind::Stairs) {
        clean.level = std::min(object.level, kMaxLevel - 1);
        const auto shape = static_cast<StairShape>(clean.style);
        // Every tread stays between 20 and 35 cm deep.
        if (shape == StairShape::Left) clean.size.z = clampMm(clean.size.z, clean.size.x + 1.4f, clean.size.x + 2.45f);
        if (shape == StairShape::UTurn) clean.size.z = clampMm(clean.size.z, clean.size.x + 1.6f, clean.size.x + 2.8f);
        if (shape == StairShape::Spiral) clean.size.z = clean.size.x;
      }
      if (object.kind == ObjectKind::Rug) {
        clean.level = std::min(object.level, kMaxLevel);
        const auto shape = static_cast<RugShape>(clean.style);
        if (shape == RugShape::Round || shape == RugShape::Octagon) clean.size.z = clean.size.x;
      }
      if (object.kind == ObjectKind::Bed) clean.model = object.model < kPlantingCount ? object.model : 0;
      break;
    }
    case ObjectKind::Path: {
      clean.finish2 = object.finish2;
      clean.a = {clampMm(object.a.x, -halfW, halfW), clampMm(object.a.y, -halfD, halfD)};
      clean.b = {clampMm(object.b.x, -halfW, halfW), clampMm(object.b.y, -halfD, halfD)};
      if (glm::length(clean.b - clean.a) < kMinPathLength) {
        const float step = kMinPathLength;
        clean.b = {clean.a.x + step <= halfW ? mm(clean.a.x + step) : mm(clean.a.x - step), clean.a.y};
      }
      clean.thickness = clampMm(object.thickness, kMinPathWidth, kMaxPathWidth);
      // Whole millimetres inside the limit, so a bend already in range is never moved by rounding.
      const float limit = std::floor(static_cast<double>(path::maxBend(glm::length(clean.b - clean.a), clean.thickness)) * 1000.0 + 1e-6) / 1000.0;
      clean.pitch = std::isfinite(object.pitch) ? std::clamp(mm(object.pitch), -limit, limit) : 0.0f;
      clean.style = object.style < kPathEdgingCount ? object.style : 0;
      break;
    }
    case ObjectKind::Pool: {
      clean.finish2 = object.finish2;
      clean.finish3 = object.finish3 < kFinishCount ? object.finish3 : 0;
      clean.style = object.style < kPoolShapeCount ? object.style : 0;
      const bool kidney = clean.style == static_cast<uint32_t>(PoolShape::Kidney);
      clean.size.x = clampMm(object.size.x, kidney ? kMinKidneyLength : kMinPoolLength, kMaxPoolLength);
      clean.size.z = clampMm(object.size.z, kidney ? kMinKidneyWidth : kMinPoolWidth, std::min(kMaxPoolWidth, clean.size.x));
      clean.position.x = clampMm(object.position.x, -halfW, halfW);
      clean.position.y = clampMm(object.position.y, kMinPoolElevation, kMaxPoolElevation);
      clean.position.z = clampMm(object.position.z, -halfD, halfD);
      clean.yawDegrees = mm(normalizeYaw(object.yawDegrees));
      if (clean.yawDegrees >= 360.0f) clean.yawDegrees = 0.0f;
      clean.thickness = clampMm(object.thickness, kMinPoolDepth, kMaxPoolDepth);
      // The deep end is no shallower than the shallow end, and the floor between them no steeper than 1 in 1.
      const float steepest = std::floor((static_cast<double>(clean.thickness) + clean.size.x * kPoolSlopeShare) * 1000.0 + 1e-6) / 1000.0;
      clean.pitch = clampMm(object.pitch, clean.thickness, std::min(kMaxPoolDepth, steepest));
      clean.overhang = clampMm(object.overhang, kMinCoping, kMaxCoping);
      if (clean.style == static_cast<uint32_t>(PoolShape::Rounded)) {
        const float most = std::floor(static_cast<double>(clean.size.z) * 500.0 + 1e-6) / 1000.0;
        clean.a.x = clampMm(object.a.x, kMinPoolCorner, most);
      }
      clean.flags = object.flags & kPoolFlagMask;
      if (clean.flags & kPoolSteps) clean.a.y = clampMm(object.a.y, kMinPoolSteps, clean.size.z);
      break;
    }
    case ObjectKind::Deck: {
      clean.finish2 = object.finish2;
      clean.size.x = clampMm(object.size.x, kMinDeckSide, kMaxDeckWidth);
      clean.size.z = clampMm(object.size.z, kMinDeckSide, kMaxDeckDepth);
      clean.position.y = clampMm(object.position.y, kMinDeckElevation, kMaxDeckElevation);
      float angle = std::isfinite(object.pitch) ? std::fmod(object.pitch, 180.0f) : 0.0f;
      if (angle < 0.0f) angle += 180.0f;
      clean.pitch = mm(angle);
      if (clean.pitch >= 180.0f) clean.pitch = 0.0f;
      clean.style = object.style & kDeckStyleMask;
      OutlineFit fit = OutlineFit::Invalid;
      if (object.host == kNoObject && !object.outline.empty()) fit = cleanOutline(object, clean.outline, clean.flags);
      if (fit != OutlineFit::Invalid) {
        glm::vec2 lo(1e9f), hi(-1e9f);
        for (const glm::vec2& p : clean.outline) {
          lo = glm::min(lo, p);
          hi = glm::max(hi, p);
        }
        clean.size.x = clampMm(hi.x - lo.x, kMinDeckSide, kMaxDeckWidth);
        clean.size.z = clampMm(hi.y - lo.y, kMinDeckSide, kMaxDeckDepth);
        clean.style = object.style & (1u | kDeckPostLights | kDeckStairLights);
        const uint32_t edges = static_cast<uint32_t>(clean.outline.size());
        clean.model = fit == OutlineFit::Kept && object.model <= edges ? object.model : kNoStairs;
        if (clean.model != kNoStairs && (clean.flags & (1u << (clean.model - 1)))) clean.model = kNoStairs;
        if (clean.model != kNoStairs) {
          const float edgeLength = glm::distance(clean.outline[clean.model - 1], clean.outline[clean.model % edges]);
          if (edgeLength < kMinStairWidth) clean.model = kNoStairs;
          else {
            clean.a.y = clampMm(object.a.y, kMinStairWidth, std::min(kMaxStairWidth, edgeLength));
            const float reach = std::max(0.0f, (edgeLength - clean.a.y) * 0.5f);
            clean.a.x = clampMm(object.a.x, -reach, reach);
          }
        }
        if (clean.model == kNoStairs) clean.a = glm::vec2(0.0f);
      } else {
        clean.model = object.model <= kDeckSideCount ? object.model : kNoStairs;
        // The back of a deck on a wall is the wall: no stairs there.
        if (object.host != kNoObject && clean.model == static_cast<uint32_t>(DeckSide::Back) + 1) clean.model = kNoStairs;
        if (clean.model != kNoStairs) {
          const auto side = static_cast<DeckSide>(clean.model - 1);
          const float sideLength = side == DeckSide::Front || side == DeckSide::Back ? clean.size.x : clean.size.z;
          clean.a.y = clampMm(object.a.y, kMinStairWidth, std::min(kMaxStairWidth, sideLength));
          const float reach = std::max(0.0f, (sideLength - clean.a.y) * 0.5f);
          clean.a.x = clampMm(object.a.x, -reach, reach);
        }
      }
      if (object.host != kNoObject) {
        clean.host = object.host;
        clean.level = std::min(object.level, kMaxLevel);
        clean.position.x = clampMm(object.position.x, 0.0f, 2.0f * kMaxLot);
        clean.position.z = object.position.z < 0.0f ? -1.0f : 1.0f;
      } else {
        clean.position.x = clampMm(object.position.x, -halfW - kDeckReach, halfW + kDeckReach);
        clean.position.z = clampMm(object.position.z, -halfD - kDeckReach, halfD + kDeckReach);
        clean.yawDegrees = mm(normalizeYaw(object.yawDegrees));
        if (clean.yawDegrees >= 360.0f) clean.yawDegrees = 0.0f;
      }
      break;
    }
  }
  object = std::move(clean);
  if (!(object == before)) note(report, "Object " + std::to_string(object.id) + " had out-of-range values and was corrected.");
}

bool fitToDocument(Object& object, const Document& document) {
  if (object.traced()) {
    size_t points = object.outline.size();
    for (const Object& other : document.objects) {
      if (other.id != object.id) points += other.outline.size();
    }
    if (points > kMaxOutlinePoints) return false;
  }
  // Wall models only ever hang on a wall; floor and ceiling models are never hosted.
  if (object.kind == ObjectKind::Item && (model(object.model).mount == ModelMount::Wall) != (object.host != kNoObject)) return false;
  if (object.kind == ObjectKind::Deck && object.host != kNoObject) {
    // An attached deck keeps the middle of its ledger on its wall, and stands on the wall's level.
    const Object* host = document.find(object.host);
    if (!host || host->kind != ObjectKind::Wall) return false;
    object.level = host->level;
    // Whole millimetres within the wall: an offset already on the wall is only rounded (so it never drifts on reload),
    // and one past the wall's end takes the last whole millimetre on it.
    const float room = std::floor(static_cast<double>(host->length()) * 1000.0 + 1e-6) / 1000.0;
    object.position.x = std::isfinite(object.position.x) ? std::clamp(mm(object.position.x), 0.0f, room) : 0.0f;
    return true;
  }
  if (!object.isHosted()) return true;
  const Object* host = document.find(object.host);
  if (!host || host->kind != ObjectKind::Wall) return false;
  if (object.kind == ObjectKind::Item) {
    // A wall item stays whole on its wall: narrower than the wall, lower than its top, and gone with a wall too small for it.
    const float length = host->length();
    const SizeRange width = itemSizeRange(object.model, 0);
    const SizeRange height = itemSizeRange(object.model, 1);
    const float room = std::floor(length * 1000.0f + 1e-3f) / 1000.0f;
    const float top = std::floor(host->size.y * 1000.0f + 1e-3f) / 1000.0f;
    if (room < width.lo || top < height.lo) return false;
    object.size.x = std::min(object.size.x, room);
    object.size.y = std::min(object.size.y, top);
    const float half = object.size.x * 0.5f;
    object.level = host->level;
    object.position.x = mm(std::clamp(object.position.x, half, length - half));
    object.position.y = std::floor(std::clamp(object.position.y, 0.0f, top - object.size.y) * 1000.0f + 1e-3f) / 1000.0f;
    return true;
  }
  const float length = host->length();
  const float height = host->size.y;
  constexpr float margin = 0.05f;
  object.size.x = mm(std::clamp(object.size.x, kMinOpening, std::max(kMinOpening, length - 2.0f * margin)));
  const float lo = object.size.x * 0.5f + margin;
  const float hi = length - object.size.x * 0.5f - margin;
  object.position.x = mm(lo <= hi ? std::clamp(object.position.x, lo, hi) : length * 0.5f);
  object.position.y = mm(std::clamp(object.position.y, 0.0f, std::max(0.0f, height - kMinOpening - margin)));
  object.size.y = mm(std::clamp(object.size.y, kMinOpening, std::max(kMinOpening, height - margin - object.position.y)));
  return true;
}

ValidationReport validate(Document& document) {
  ValidationReport report;
  bool lotChanged = false;
  document.lot.width = clampTracked(document.lot.width, kMinLot, kMaxLot, lotChanged);
  document.lot.depth = clampTracked(document.lot.depth, kMinLot, kMaxLot, lotChanged);
  if (lotChanged) note(&report, "The lot size was out of range and was corrected.");
  sanitizeLawn(document.lot.lawn);
  if (sanitizeTerrain(document.lot)) note(&report, "The lot's grading did not fit the lot and was corrected.");
  document.name = cleanName(document.name);
  if (document.name.empty()) document.name = "Untitled project";

  std::unordered_set<ObjectId> seen;
  std::vector<Object> kept;
  kept.reserve(std::min(document.objects.size(), kMaxObjects));
  for (Object& object : document.objects) {
    if (object.id == kNoObject || object.id > kMaxObjectId || seen.count(object.id) || kept.size() >= kMaxObjects || !finite(object.position) ||
        !finite(object.size)) {
      report.removed++;
      continue;
    }
    seen.insert(object.id);
    sanitize(object, document.lot, &report);
    kept.push_back(std::move(object));
  }
  // Traced outlines past the document's share of corners go back to plain rectangles, in document order.
  size_t outlinePoints = 0;
  for (Object& object : kept) {
    if (!object.traced()) continue;
    if (outlinePoints + object.outline.size() <= kMaxOutlinePoints) {
      outlinePoints += object.outline.size();
      continue;
    }
    object.outline.clear();
    object.flags = 0;
    sanitize(object, document.lot, &report);
  }
  // Openings need their host wall, wherever it is in the list; check them against everything that was kept.
  Document hosts;
  hosts.objects = kept;
  std::vector<Object> fitted;
  fitted.reserve(kept.size());
  ObjectId maxId = 0;
  seen.clear();
  for (Object& object : kept) {
    const Object before = object;
    if (!fitToDocument(object, hosts)) {
      report.removed++;
      continue;
    }
    if (!(object == before)) note(&report, "Object " + std::to_string(object.id) + " did not fit its wall and was corrected.");
    seen.insert(object.id);
    maxId = std::max(maxId, object.id);
    fitted.push_back(std::move(object));
  }
  document.objects = std::move(fitted);
  // Ids normally grow: a cursor at or below the largest id is repaired to follow it. Once the largest possible id
  // is in use, allocation has wrapped, so an in-range unused cursor is kept and the document reloads exactly.
  // allocateId skips ids in use either way.
  const bool wrapped = maxId >= kMaxObjectId;
  const bool invalid = document.nextId == kNoObject || document.nextId > kMaxObjectId || seen.count(document.nextId);
  if (invalid || (!wrapped && document.nextId <= maxId)) document.nextId = wrapped ? 1 : maxId + 1;
  return report;
}

ObjectId allocateId(const Document& document, const std::unordered_set<ObjectId>* reserved) {
  ObjectId candidate = document.nextId == kNoObject || document.nextId > kMaxObjectId ? 1 : document.nextId;
  if (!document.find(candidate) && !(reserved && reserved->count(candidate))) return candidate;
  std::unordered_set<ObjectId> used;
  used.reserve(document.objects.size() + (reserved ? reserved->size() : 0));
  for (const Object& object : document.objects) used.insert(object.id);
  if (reserved) used.insert(reserved->begin(), reserved->end());
  // At most objects.size() + reserved + 1 probes: the object limit counts reserved ids, so there are fewer of both than ids.
  while (used.count(candidate)) candidate = candidate >= kMaxObjectId ? 1 : candidate + 1;
  return candidate;
}

std::string toJson(const Document& document) {
  yyjson_mut_doc* doc = yyjson_mut_doc_new(nullptr);
  yyjson_mut_val* root = yyjson_mut_obj(doc);
  yyjson_mut_doc_set_root(doc, root);
  yyjson_mut_obj_add_uint(doc, root, "schema", document.schema);
  yyjson_mut_obj_add_str(doc, root, "units", "m");
  yyjson_mut_obj_add_strn(doc, root, "name", document.name.data(), document.name.size());
  yyjson_mut_val* lot = yyjson_mut_obj(doc);
  yyjson_mut_obj_add_real(doc, lot, "width", document.lot.width);
  yyjson_mut_obj_add_real(doc, lot, "depth", document.lot.depth);
  const Lawn& lawnValue = document.lot.lawn;
  yyjson_mut_val* lawn = yyjson_mut_obj(doc);
  const std::string_view pattern = lawnPatternKey(lawnValue.pattern);
  yyjson_mut_obj_add_strn(doc, lawn, "pattern", pattern.data(), pattern.size());
  yyjson_mut_obj_add_real(doc, lawn, "length", lawnValue.length);
  yyjson_mut_obj_add_real(doc, lawn, "stripe", lawnValue.stripe);
  yyjson_mut_obj_add_real(doc, lawn, "angle", lawnValue.angle);
  yyjson_mut_obj_add_val(doc, lot, "lawn", lawn);
  if (!document.lot.terrain.flat()) {
    const Terrain& terrainValue = document.lot.terrain;
    yyjson_mut_val* terrain = yyjson_mut_obj(doc);
    yyjson_mut_obj_add_uint(doc, terrain, "columns", terrainValue.columns);
    yyjson_mut_obj_add_uint(doc, terrain, "rows", terrainValue.rows);
    // Heights in whole millimetres keep the file small and exact.
    yyjson_mut_val* heights = yyjson_mut_arr(doc);
    for (const float height : terrainValue.heights) yyjson_mut_arr_add_int(doc, heights, static_cast<int64_t>(std::lround(height * 1000.0f)));
    yyjson_mut_obj_add_val(doc, terrain, "heights", heights);
    yyjson_mut_obj_add_val(doc, lot, "terrain", terrain);
  }
  yyjson_mut_obj_add_val(doc, root, "lot", lot);
  yyjson_mut_obj_add_uint(doc, root, "nextId", document.nextId);
  yyjson_mut_val* objects = yyjson_mut_arr(doc);
  for (const Object& object : document.objects) {
    yyjson_mut_val* item = yyjson_mut_obj(doc);
    yyjson_mut_obj_add_uint(doc, item, "id", object.id);
    const std::string_view kind = kindKey(object.kind);
    yyjson_mut_obj_add_strn(doc, item, "kind", kind.data(), kind.size());
    switch (object.kind) {
      case ObjectKind::Block:
        if (!object.name.empty()) yyjson_mut_obj_add_strn(doc, item, "name", object.name.data(), object.name.size());
        writeVec3(doc, item, "position", object.position);
        yyjson_mut_obj_add_real(doc, item, "yaw", object.yawDegrees);
        writeVec3(doc, item, "size", object.size);
        writeFinish(doc, item, "finish", object.finish);
        break;
      case ObjectKind::Wall:
        yyjson_mut_obj_add_uint(doc, item, "level", object.level);
        writeVec2(doc, item, "a", object.a);
        writeVec2(doc, item, "b", object.b);
        yyjson_mut_obj_add_real(doc, item, "height", object.size.y);
        yyjson_mut_obj_add_real(doc, item, "thickness", object.thickness);
        writeFinish(doc, item, "finish", object.finish);
        writeFinish(doc, item, "inside", object.finish2);
        if (object.overhang > 0.0f) {
          yyjson_mut_val* wainscot = yyjson_mut_obj(doc);
          writeFinish(doc, wainscot, "finish", object.style);
          yyjson_mut_obj_add_real(doc, wainscot, "height", object.overhang);
          yyjson_mut_obj_add_val(doc, item, "wainscot", wainscot);
        }
        break;
      case ObjectKind::Door:
      case ObjectKind::Window:
        yyjson_mut_obj_add_uint(doc, item, "host", object.host);
        yyjson_mut_obj_add_real(doc, item, "offset", object.position.x);
        yyjson_mut_obj_add_real(doc, item, "sill", object.position.y);
        yyjson_mut_obj_add_real(doc, item, "width", object.size.x);
        yyjson_mut_obj_add_real(doc, item, "height", object.size.y);
        writeFinish(doc, item, "finish", object.finish);
        if (object.style != 0) {
          const std::string_view style = object.kind == ObjectKind::Door ? doorStyleKey(object.style) : windowStyleKey(object.style);
          yyjson_mut_obj_add_strn(doc, item, "style", style.data(), style.size());
        }
        if (object.flags != 0) yyjson_mut_obj_add_uint(doc, item, "options", object.flags);
        if (object.flags & (kOpeningShutters | kOpeningBox)) writeFinish(doc, item, "accent", object.finish2);
        break;
      case ObjectKind::Fence: {
        const std::string_view style = fenceStyle(object.style).key;
        yyjson_mut_obj_add_strn(doc, item, "style", style.data(), style.size());
        writeVec2(doc, item, "a", object.a);
        writeVec2(doc, item, "b", object.b);
        yyjson_mut_obj_add_real(doc, item, "height", object.size.y);
        writeFinish(doc, item, "finish", object.finish);
        writeFinish(doc, item, "posts", object.finish2);
        if (object.flags & kFenceGate) writeVec2(doc, item, "gate", {object.position.x, object.size.x});
        break;
      }
      case ObjectKind::Room:
        yyjson_mut_obj_add_uint(doc, item, "level", object.level);
        writeVec2(doc, item, "at", {object.position.x, object.position.z});
        if (object.flags & kRoomFloor) writeFinish(doc, item, "floor", object.finish);
        if (object.flags & kRoomCeiling) writeFinish(doc, item, "ceiling", object.finish2);
        if (object.flags & kRoomWalls) writeFinish(doc, item, "walls", object.finish3);
        if (object.flags & kRoomVaulted) yyjson_mut_obj_add_bool(doc, item, "vaulted", true);
        break;
      case ObjectKind::Stairs:
      case ObjectKind::Bed:
      case ObjectKind::Structure:
      case ObjectKind::Rug: {
        const std::string_view style = placedStyle(object.kind, object.style).key;
        yyjson_mut_obj_add_strn(doc, item, "style", style.data(), style.size());
        if (object.kind == ObjectKind::Stairs || object.kind == ObjectKind::Rug) yyjson_mut_obj_add_uint(doc, item, "level", object.level);
        writeVec2(doc, item, "position", {object.position.x, object.position.z});
        yyjson_mut_obj_add_real(doc, item, "yaw", object.yawDegrees);
        writeVec3(doc, item, "size", object.size);
        if (object.kind == ObjectKind::Bed) {
          const std::string_view planting = plantingKey(object.model);
          yyjson_mut_obj_add_strn(doc, item, "planting", planting.data(), planting.size());
        }
        yyjson_mut_obj_add_uint(doc, item, "options", object.flags);
        writeFinish(doc, item, "finish", object.finish);
        writeFinish(doc, item, "edge", object.finish2);
        writeFinish(doc, item, "accent", object.finish3);
        break;
      }
      case ObjectKind::Roof: {
        yyjson_mut_obj_add_uint(doc, item, "level", object.level);
        writeVec3(doc, item, "position", object.position);
        yyjson_mut_obj_add_real(doc, item, "yaw", object.yawDegrees);
        yyjson_mut_obj_add_real(doc, item, "length", object.size.x);
        yyjson_mut_obj_add_real(doc, item, "span", object.size.z);
        const std::string_view style = roofStyleKey(object.style);
        yyjson_mut_obj_add_strn(doc, item, "style", style.data(), style.size());
        yyjson_mut_obj_add_real(doc, item, "pitch", object.pitch);
        yyjson_mut_obj_add_real(doc, item, "overhang", object.overhang);
        writeFinish(doc, item, "finish", object.finish);
        writeFinish(doc, item, "gable", object.finish2);
        writeFinish(doc, item, "trim", object.finish3);
        yyjson_mut_val* features = yyjson_mut_arr(doc);
        for (uint32_t bit = 0; bit < std::size(kRoofFlagKeys); ++bit) {
          if (object.flags & (1u << bit)) yyjson_mut_arr_add_strn(doc, features, kRoofFlagKeys[bit].data(), kRoofFlagKeys[bit].size());
        }
        yyjson_mut_obj_add_val(doc, item, "features", features);
        break;
      }
      case ObjectKind::Item: {
        const std::string_view key = model(object.model).key;
        yyjson_mut_obj_add_strn(doc, item, "model", key.data(), key.size());
        if (object.host != kNoObject) {
          yyjson_mut_obj_add_uint(doc, item, "host", object.host);
          yyjson_mut_obj_add_real(doc, item, "offset", object.position.x);
          yyjson_mut_obj_add_real(doc, item, "elevation", object.position.y);
          yyjson_mut_obj_add_int(doc, item, "side", object.position.z < 0.0f ? -1 : 1);
        } else {
          yyjson_mut_obj_add_uint(doc, item, "level", object.level);
          writeVec3(doc, item, "position", object.position);
          yyjson_mut_obj_add_real(doc, item, "yaw", object.yawDegrees);
        }
        writeVec3(doc, item, "size", object.size);
        break;
      }
      case ObjectKind::Path: {
        writeVec2(doc, item, "a", object.a);
        writeVec2(doc, item, "b", object.b);
        yyjson_mut_obj_add_real(doc, item, "width", object.thickness);
        yyjson_mut_obj_add_real(doc, item, "bend", object.pitch);
        writeFinish(doc, item, "finish", object.finish);
        const std::string_view edging = pathEdgingKey(object.style);
        yyjson_mut_obj_add_strn(doc, item, "edging", edging.data(), edging.size());
        writeFinish(doc, item, "edge", object.finish2);
        break;
      }
      case ObjectKind::Pool: {
        writeVec2(doc, item, "position", {object.position.x, object.position.z});
        yyjson_mut_obj_add_real(doc, item, "yaw", object.yawDegrees);
        yyjson_mut_obj_add_real(doc, item, "elevation", object.position.y);
        const std::string_view shape = poolShapeKey(object.style);
        yyjson_mut_obj_add_strn(doc, item, "shape", shape.data(), shape.size());
        yyjson_mut_obj_add_real(doc, item, "length", object.size.x);
        yyjson_mut_obj_add_real(doc, item, "width", object.size.z);
        if (object.style == static_cast<uint32_t>(PoolShape::Rounded)) yyjson_mut_obj_add_real(doc, item, "corner", object.a.x);
        yyjson_mut_obj_add_real(doc, item, "shallow", object.thickness);
        yyjson_mut_obj_add_real(doc, item, "deep", object.pitch);
        yyjson_mut_obj_add_real(doc, item, "coping", object.overhang);
        yyjson_mut_val* features = yyjson_mut_arr(doc);
        for (uint32_t bit = 0; bit < std::size(kPoolFeatureKeys); ++bit) {
          if (object.flags & (1u << bit)) yyjson_mut_arr_add_strn(doc, features, kPoolFeatureKeys[bit].data(), kPoolFeatureKeys[bit].size());
        }
        yyjson_mut_obj_add_val(doc, item, "features", features);
        if (object.flags & kPoolSteps) yyjson_mut_obj_add_real(doc, item, "steps", object.a.y);
        writeFinish(doc, item, "finish", object.finish);
        writeFinish(doc, item, "edge", object.finish2);
        writeFinish(doc, item, "tile", object.finish3);
        break;
      }
      case ObjectKind::Deck: {
        if (object.host != kNoObject) {
          yyjson_mut_obj_add_uint(doc, item, "host", object.host);
          yyjson_mut_obj_add_real(doc, item, "offset", object.position.x);
          yyjson_mut_obj_add_int(doc, item, "side", object.position.z < 0.0f ? -1 : 1);
        } else {
          writeVec2(doc, item, "position", {object.position.x, object.position.z});
          yyjson_mut_obj_add_real(doc, item, "yaw", object.yawDegrees);
        }
        if (object.traced()) {
          yyjson_mut_val* outline = yyjson_mut_arr(doc);
          for (const glm::vec2& p : object.outline) {
            yyjson_mut_val* point = yyjson_mut_arr(doc);
            yyjson_mut_arr_add_real(doc, point, p.x);
            yyjson_mut_arr_add_real(doc, point, p.y);
            yyjson_mut_arr_append(outline, point);
          }
          yyjson_mut_obj_add_val(doc, item, "outline", outline);
          yyjson_mut_val* house = yyjson_mut_arr(doc);
          for (uint32_t edge = 0; edge < object.outline.size(); ++edge) {
            if (object.flags & (1u << edge)) yyjson_mut_arr_add_uint(doc, house, edge);
          }
          yyjson_mut_obj_add_val(doc, item, "house", house);
        }
        yyjson_mut_obj_add_real(doc, item, "elevation", object.position.y);
        yyjson_mut_obj_add_real(doc, item, "width", object.size.x);
        yyjson_mut_obj_add_real(doc, item, "depth", object.size.z);
        yyjson_mut_obj_add_real(doc, item, "boards", object.pitch);
        yyjson_mut_val* railings = yyjson_mut_arr(doc);
        if (object.traced()) {
          if (object.style & 1u) yyjson_mut_arr_add_str(doc, railings, "open");
        } else {
          for (uint32_t side = 0; side < kDeckSideCount; ++side) {
            if (!(object.style & (1u << side))) continue;
            const std::string_view key = deckSideKey(static_cast<DeckSide>(side));
            yyjson_mut_arr_add_strn(doc, railings, key.data(), key.size());
          }
        }
        yyjson_mut_obj_add_val(doc, item, "railings", railings);
        if (object.model != kNoStairs && object.traced()) {
          yyjson_mut_val* stairs = yyjson_mut_obj(doc);
          yyjson_mut_obj_add_uint(doc, stairs, "edge", object.model - 1);
          yyjson_mut_obj_add_real(doc, stairs, "offset", object.a.x);
          yyjson_mut_obj_add_real(doc, stairs, "width", object.a.y);
          yyjson_mut_obj_add_val(doc, item, "stairs", stairs);
        } else if (object.model != kNoStairs) {
          yyjson_mut_val* stairs = yyjson_mut_obj(doc);
          const std::string_view key = deckSideKey(static_cast<DeckSide>(object.model - 1));
          yyjson_mut_obj_add_strn(doc, stairs, "side", key.data(), key.size());
          yyjson_mut_obj_add_real(doc, stairs, "offset", object.a.x);
          yyjson_mut_obj_add_real(doc, stairs, "width", object.a.y);
          yyjson_mut_obj_add_val(doc, item, "stairs", stairs);
        }
        yyjson_mut_val* lights = yyjson_mut_arr(doc);
        if (object.style & kDeckPostLights) yyjson_mut_arr_add_str(doc, lights, "posts");
        if (object.style & kDeckStairLights) yyjson_mut_arr_add_str(doc, lights, "stairs");
        yyjson_mut_obj_add_val(doc, item, "lights", lights);
        writeFinish(doc, item, "finish", object.finish);
        writeFinish(doc, item, "railing", object.finish2);
        break;
      }
    }
    yyjson_mut_arr_append(objects, item);
  }
  yyjson_mut_obj_add_val(doc, root, "objects", objects);
  size_t length = 0;
  char* text = yyjson_mut_write(doc, YYJSON_WRITE_FP_TO_FLOAT, &length);
  std::string out = text ? std::string(text, length) : std::string("{}");
  std::free(text);
  yyjson_mut_doc_free(doc);
  return out;
}

LoadResult fromJson(std::string_view json, Document& out) {
  LoadResult result;
  yyjson_read_err error{};
  yyjson_doc* doc = yyjson_read_opts(const_cast<char*>(json.data()), json.size(), YYJSON_READ_NOFLAG, nullptr, &error);
  if (!doc) {
    result.error = std::string("The project file is not valid JSON (") + (error.msg ? error.msg : "unknown error") + ").";
    return result;
  }
  yyjson_val* root = yyjson_doc_get_root(doc);
  if (!yyjson_is_obj(root)) {
    yyjson_doc_free(doc);
    result.error = "The project file has no project in it.";
    return result;
  }
  const double schema = numberOr(yyjson_obj_get(root, "schema"), 0);
  if (schema < 1 || schema != std::floor(schema)) {
    yyjson_doc_free(doc);
    result.error = "The project file has no schema version.";
    return result;
  }
  if (schema > kSchemaVersion) {
    yyjson_doc_free(doc);
    result.error = "This project was saved by a newer Home Builder. Reload the page to update, then open it again.";
    return result;
  }
  yyjson_val* units = yyjson_obj_get(root, "units");
  if (units && (!yyjson_is_str(units) || std::string_view(yyjson_get_str(units)) != "m")) {
    yyjson_doc_free(doc);
    result.error = "The project file uses units other than metres.";
    return result;
  }

  Document loaded;
  loaded.schema = kSchemaVersion;
  bool unreadableTerrain = false;
  if (yyjson_val* name = yyjson_obj_get(root, "name"); name && yyjson_is_str(name)) {
    loaded.name = cleanName(std::string_view(yyjson_get_str(name), yyjson_get_len(name)));
  }
  if (yyjson_val* lot = yyjson_obj_get(root, "lot"); lot && yyjson_is_obj(lot)) {
    loaded.lot.width = static_cast<float>(numberOr(yyjson_obj_get(lot, "width"), loaded.lot.width));
    loaded.lot.depth = static_cast<float>(numberOr(yyjson_obj_get(lot, "depth"), loaded.lot.depth));
    if (yyjson_val* lawn = yyjson_obj_get(lot, "lawn"); lawn && yyjson_is_obj(lawn)) {
      Lawn& value = loaded.lot.lawn;
      if (yyjson_val* pattern = yyjson_obj_get(lawn, "pattern"); pattern && yyjson_is_str(pattern)) {
        value.pattern = lawnPatternFromKey(std::string_view(yyjson_get_str(pattern), yyjson_get_len(pattern))).value_or(value.pattern);
      }
      value.length = static_cast<float>(numberOr(yyjson_obj_get(lawn, "length"), value.length));
      value.stripe = static_cast<float>(numberOr(yyjson_obj_get(lawn, "stripe"), value.stripe));
      value.angle = static_cast<float>(numberOr(yyjson_obj_get(lawn, "angle"), value.angle));
    }
    if (yyjson_val* terrain = yyjson_obj_get(lot, "terrain"); terrain && yyjson_is_obj(terrain)) {
      const double columns = numberOr(yyjson_obj_get(terrain, "columns"), 0);
      const double rows = numberOr(yyjson_obj_get(terrain, "rows"), 0);
      yyjson_val* heights = yyjson_obj_get(terrain, "heights");
      if (columns >= 2 && rows >= 2 && columns <= kMaxTerrainSamples && rows <= kMaxTerrainSamples && heights && yyjson_is_arr(heights) &&
          yyjson_arr_size(heights) == static_cast<size_t>(columns * rows)) {
        Terrain& value = loaded.lot.terrain;
        value.columns = static_cast<uint32_t>(columns);
        value.rows = static_cast<uint32_t>(rows);
        value.heights.reserve(yyjson_arr_size(heights));
        size_t index = 0;
        size_t count = 0;
        yyjson_val* height = nullptr;
        yyjson_arr_foreach(heights, index, count, height) value.heights.push_back(static_cast<float>(numberOr(height, 0) / 1000.0));
      } else {
        unreadableTerrain = true;
      }
    }
  }
  const double nextId = numberOr(yyjson_obj_get(root, "nextId"), 1);
  loaded.nextId = nextId >= 1 && nextId < 4294967295.0 ? static_cast<ObjectId>(nextId) : 1;

  uint32_t skipped = 0;
  uint32_t unknownFinishes = 0;
  if (yyjson_val* objects = yyjson_obj_get(root, "objects"); objects && yyjson_is_arr(objects)) {
    size_t index = 0;
    size_t count = 0;
    yyjson_val* item = nullptr;
    yyjson_arr_foreach(objects, index, count, item) {
      if (!yyjson_is_obj(item)) {
        skipped++;
        continue;
      }
      yyjson_val* kindValue = yyjson_obj_get(item, "kind");
      // Schema 1 files had only blocks and may leave the kind out.
      std::optional<ObjectKind> kind = ObjectKind::Block;
      if (kindValue) kind = yyjson_is_str(kindValue) ? kindFromKey(std::string_view(yyjson_get_str(kindValue), yyjson_get_len(kindValue))) : std::nullopt;
      if (!kind) {
        skipped++;
        continue;
      }
      const double id = numberOr(yyjson_obj_get(item, "id"), 0);
      if (id < 1 || id >= 4294967295.0 || id != std::floor(id)) {
        skipped++;
        continue;
      }
      Object object;
      object.id = static_cast<ObjectId>(id);
      object.kind = *kind;
      const auto number = [item](const char* key, double fallback) { return static_cast<float>(numberOr(yyjson_obj_get(item, key), fallback)); };
      const auto finishOf = [item, &unknownFinishes](const char* key, uint32_t fallback) {
        yyjson_val* finish = yyjson_obj_get(item, key);
        if (!finish || !yyjson_is_str(finish)) return fallback;
        const auto resolved = finishFromKey(std::string_view(yyjson_get_str(finish), yyjson_get_len(finish)));
        if (!resolved) unknownFinishes++;
        return resolved.value_or(fallback);
      };
      const auto levelOf = [item]() {
        const double level = numberOr(yyjson_obj_get(item, "level"), 0);
        return level >= 0 && level <= kMaxLevel ? static_cast<uint32_t>(level) : 0u;
      };
      const auto textOf = [item](const char* key) {
        yyjson_val* text = yyjson_obj_get(item, key);
        return text && yyjson_is_str(text) ? std::string_view(yyjson_get_str(text), yyjson_get_len(text)) : std::string_view();
      };
      const auto optionsOf = [item](uint32_t fallback) {
        const double options = numberOr(yyjson_obj_get(item, "options"), fallback);
        return options >= 0 && options <= 65535 && options == std::floor(options) ? static_cast<uint32_t>(options) : fallback;
      };
      switch (object.kind) {
        case ObjectKind::Block:
          if (yyjson_val* name = yyjson_obj_get(item, "name"); name && yyjson_is_str(name)) {
            object.name = std::string(yyjson_get_str(name), yyjson_get_len(name));
          }
          object.position = vec3Or(yyjson_obj_get(item, "position"), object.position);
          object.yawDegrees = number("yaw", 0);
          object.size = vec3Or(yyjson_obj_get(item, "size"), object.size);
          object.finish = finishOf("finish", 0);
          break;
        case ObjectKind::Wall:
          object.level = levelOf();
          object.a = vec2Or(yyjson_obj_get(item, "a"), object.a);
          object.b = vec2Or(yyjson_obj_get(item, "b"), object.b);
          object.size = {0.0f, number("height", kStoreyHeight), 0.0f};
          object.thickness = number("thickness", 0.15);
          object.finish = finishOf("finish", defaultFinish("siding-grey"));
          object.finish2 = finishOf("inside", defaultFinish("drywall-white"));
          if (yyjson_val* wainscot = yyjson_obj_get(item, "wainscot"); wainscot && yyjson_is_obj(wainscot)) {
            yyjson_val* key = yyjson_obj_get(wainscot, "finish");
            const auto found = key && yyjson_is_str(key) ? finishFromKey(std::string_view(yyjson_get_str(key), yyjson_get_len(key))) : std::nullopt;
            const float height = static_cast<float>(numberOr(yyjson_obj_get(wainscot, "height"), 0));
            if (found && std::isfinite(height) && height > 0.0f) {
              object.style = *found;
              object.overhang = height;
            }
          }
          break;
        case ObjectKind::Door:
        case ObjectKind::Window: {
          const double host = numberOr(yyjson_obj_get(item, "host"), 0);
          object.host = host >= 1 && host <= kMaxObjectId && host == std::floor(host) ? static_cast<ObjectId>(host) : kNoObject;
          object.position = {number("offset", 0), number("sill", 0), 0.0f};
          object.size = {number("width", 0.9), number("height", 2.1), 0.0f};
          object.finish = finishOf("finish", defaultFinish("trim-white"));
          if (yyjson_val* style = yyjson_obj_get(item, "style"); style && yyjson_is_str(style)) {
            object.style = openingStyleFromKey(object.kind, std::string_view(yyjson_get_str(style), yyjson_get_len(style)));
          }
          object.flags = optionsOf(0);
          if (object.flags & (kOpeningShutters | kOpeningBox)) object.finish2 = finishOf("accent", defaultFinish("paint-black"));
          break;
        }
        case ObjectKind::Fence: {
          object.style = fenceStyleFromKey(textOf("style")).value_or(0);
          const FenceStyle& style = fenceStyle(object.style);
          object.a = vec2Or(yyjson_obj_get(item, "a"), object.a);
          object.b = vec2Or(yyjson_obj_get(item, "b"), object.b);
          object.size = {0.0f, number("height", style.height), 0.0f};
          object.finish = finishOf("finish", defaultFinish(style.finish));
          object.finish2 = finishOf("posts", defaultFinish(style.posts));
          if (yyjson_val* gate = yyjson_obj_get(item, "gate"); gate && yyjson_is_arr(gate)) {
            const glm::vec2 value = vec2Or(gate, {0.0f, 1.0f});
            object.flags = kFenceGate;
            object.position.x = value.x;
            object.size.x = value.y;
          }
          break;
        }
        case ObjectKind::Room: {
          const glm::vec2 at = vec2Or(yyjson_obj_get(item, "at"), glm::vec2(0.0f));
          object.level = levelOf();
          object.position = {at.x, 0.0f, at.y};
          object.size = glm::vec3(0.0f);
          if (yyjson_obj_get(item, "floor")) object.flags |= kRoomFloor;
          if (yyjson_obj_get(item, "ceiling")) object.flags |= kRoomCeiling;
          if (yyjson_obj_get(item, "walls")) object.flags |= kRoomWalls;
          if (yyjson_val* vaulted = yyjson_obj_get(item, "vaulted"); vaulted && yyjson_is_true(vaulted)) object.flags |= kRoomVaulted;
          object.finish = finishOf("floor", defaultFinish("floor-maple"));
          object.finish2 = finishOf("ceiling", defaultFinish("drywall-white"));
          object.finish3 = finishOf("walls", defaultFinish("drywall-white"));
          break;
        }
        case ObjectKind::Stairs:
        case ObjectKind::Bed:
        case ObjectKind::Structure:
        case ObjectKind::Rug: {
          const std::optional<uint32_t> known = placedStyleFromKey(object.kind, textOf("style"));
          if (!known) {
            skipped++;
            continue;
          }
          object.style = *known;
          const PlacedStyle& style = placedStyle(object.kind, object.style);
          if (object.kind == ObjectKind::Stairs || object.kind == ObjectKind::Rug) object.level = levelOf();
          const glm::vec2 centre = vec2Or(yyjson_obj_get(item, "position"), glm::vec2(0.0f));
          object.position = {centre.x, 0.0f, centre.y};
          object.yawDegrees = number("yaw", 0);
          object.size = vec3Or(yyjson_obj_get(item, "size"), style.size);
          object.flags = optionsOf(style.options);
          if (object.kind == ObjectKind::Bed) object.model = plantingFromKey(textOf("planting")).value_or(0);
          object.finish = finishOf("finish", defaultFinish(style.finish));
          object.finish2 = finishOf("edge", defaultFinish(style.finish2));
          object.finish3 = finishOf("accent", defaultFinish(style.finish3));
          break;
        }
        case ObjectKind::Roof: {
          object.level = levelOf();
          object.position = vec3Or(yyjson_obj_get(item, "position"), object.position);
          object.yawDegrees = number("yaw", 0);
          object.size = {number("length", 8), 0.0f, number("span", 6)};
          if (yyjson_val* style = yyjson_obj_get(item, "style"); style && yyjson_is_str(style)) {
            object.style = roofStyleFromKey(std::string_view(yyjson_get_str(style), yyjson_get_len(style)));
          }
          object.pitch = number("pitch", 30);
          object.overhang = number("overhang", 0.4);
          object.finish = finishOf("finish", defaultFinish("roof-charcoal"));
          object.finish2 = finishOf("gable", defaultFinish("siding-grey"));
          object.finish3 = finishOf("trim", defaultFinish("trim-white"));
          if (yyjson_val* features = yyjson_obj_get(item, "features"); features && yyjson_is_arr(features)) {
            size_t index = 0;
            size_t count = 0;
            yyjson_val* feature = nullptr;
            yyjson_arr_foreach(features, index, count, feature) {
              if (!yyjson_is_str(feature)) continue;
              const std::string_view key(yyjson_get_str(feature), yyjson_get_len(feature));
              for (uint32_t bit = 0; bit < std::size(kRoofFlagKeys); ++bit) {
                if (kRoofFlagKeys[bit] == key) object.flags |= 1u << bit;
              }
            }
          } else if (schema < 8) {
            // Roofs from before schema 8 had no caps or gutters to choose; they open with ridge caps, as new roofs do.
            object.flags = kRoofRidgeCaps;
          }
          break;
        }
        case ObjectKind::Item: {
          yyjson_val* key = yyjson_obj_get(item, "model");
          const auto index = key && yyjson_is_str(key) ? modelFromKey(std::string_view(yyjson_get_str(key), yyjson_get_len(key))) : std::nullopt;
          if (!index) {
            skipped++;
            continue;
          }
          object.model = *index;
          object.size = vec3Or(yyjson_obj_get(item, "size"), model(*index).size);
          // A record that names a host must name a valid one: a bad host drops the record, never turns it into a free one.
          const std::optional<ObjectId> host = hostOf(yyjson_obj_get(item, "host"));
          if (!host) {
            skipped++;
            continue;
          }
          object.host = *host;
          if (object.host != kNoObject) {
            object.position = {number("offset", 0), number("elevation", 0), number("side", 1) < 0 ? -1.0f : 1.0f};
          } else {
            object.level = levelOf();
            object.position = vec3Or(yyjson_obj_get(item, "position"), object.position);
            object.yawDegrees = number("yaw", 0);
          }
          break;
        }
        case ObjectKind::Path: {
          object.a = vec2Or(yyjson_obj_get(item, "a"), object.a);
          object.b = vec2Or(yyjson_obj_get(item, "b"), object.b);
          object.thickness = number("width", 1.2);
          object.pitch = number("bend", 0);
          object.style = 0;
          if (yyjson_val* edging = yyjson_obj_get(item, "edging"); edging && yyjson_is_str(edging)) {
            const std::string_view key(yyjson_get_str(edging), yyjson_get_len(edging));
            for (uint32_t i = 0; i < kPathEdgingCount; ++i) {
              if (kPathEdgings[i] == key) object.style = i;
            }
          }
          object.finish = finishOf("finish", defaultFinish("concrete-light"));
          object.finish2 = finishOf("edge", defaultFinish("pavers-brick"));
          break;
        }
        case ObjectKind::Pool: {
          const glm::vec2 centre = vec2Or(yyjson_obj_get(item, "position"), glm::vec2(0.0f));
          object.position = {centre.x, number("elevation", 0.05), centre.y};
          object.yawDegrees = number("yaw", 0);
          if (yyjson_val* shape = yyjson_obj_get(item, "shape"); shape && yyjson_is_str(shape)) {
            const std::string_view key(yyjson_get_str(shape), yyjson_get_len(shape));
            for (uint32_t i = 0; i < kPoolShapeCount; ++i) {
              if (kPoolShapes[i] == key) object.style = i;
            }
          }
          object.size = {number("length", 8), 0.0f, number("width", 4)};
          object.a = {number("corner", 1), number("steps", 1.8)};
          object.thickness = number("shallow", 1.1);
          object.pitch = number("deep", 1.8);
          object.overhang = number("coping", 0.3);
          if (yyjson_val* features = yyjson_obj_get(item, "features"); features && yyjson_is_arr(features)) {
            size_t i = 0, n = 0;
            yyjson_val* feature = nullptr;
            yyjson_arr_foreach(features, i, n, feature) {
              if (!yyjson_is_str(feature)) continue;
              const std::string_view key(yyjson_get_str(feature), yyjson_get_len(feature));
              for (uint32_t bit = 0; bit < std::size(kPoolFeatureKeys); ++bit) {
                if (kPoolFeatureKeys[bit] == key) object.flags |= 1u << bit;
              }
            }
          }
          object.finish = finishOf("finish", defaultFinish("plaster-white"));
          object.finish2 = finishOf("edge", defaultFinish("travertine"));
          object.finish3 = finishOf("tile", defaultFinish("tile-blue"));
          break;
        }
        case ObjectKind::Deck: {
          // A record that names a host must name a valid one: a bad host drops the record, never turns it into a free one.
          const std::optional<ObjectId> host = hostOf(yyjson_obj_get(item, "host"));
          if (!host) {
            skipped++;
            continue;
          }
          object.host = *host;
          if (object.host != kNoObject) {
            object.position = {number("offset", 0), 0.0f, number("side", 1) < 0 ? -1.0f : 1.0f};
          } else {
            const glm::vec2 centre = vec2Or(yyjson_obj_get(item, "position"), glm::vec2(0.0f));
            object.position = {centre.x, 0.0f, centre.y};
            object.yawDegrees = number("yaw", 0);
            if (yyjson_val* outline = yyjson_obj_get(item, "outline"); outline && yyjson_is_arr(outline)) {
              size_t i = 0, n = 0;
              yyjson_val* entry = nullptr;
              yyjson_arr_foreach(outline, i, n, entry) {
                if (object.outline.size() > kMaxDeckOutline) break;
                const glm::vec2 nan(std::numeric_limits<float>::quiet_NaN());
                object.outline.push_back(vec2Or(entry, nan));
              }
            }
            if (yyjson_val* house = yyjson_obj_get(item, "house"); house && yyjson_is_arr(house)) {
              size_t i = 0, n = 0;
              yyjson_val* entry = nullptr;
              yyjson_arr_foreach(house, i, n, entry) {
                const double edge = numberOr(entry, -1);
                if (edge >= 0 && edge < kMaxDeckOutline && edge == std::floor(edge)) object.flags |= 1u << static_cast<uint32_t>(edge);
              }
            }
          }
          object.position.y = number("elevation", 0.6);
          object.size = {number("width", 4), 0.0f, number("depth", 3)};
          object.pitch = number("boards", 0);
          object.style = 0;
          const auto sideOf = [](yyjson_val* value) -> std::optional<DeckSide> {
            if (!value || !yyjson_is_str(value)) return std::nullopt;
            return deckSideFromKey(std::string_view(yyjson_get_str(value), yyjson_get_len(value)));
          };
          if (yyjson_val* railings = yyjson_obj_get(item, "railings"); railings && yyjson_is_arr(railings)) {
            size_t i = 0, n = 0;
            yyjson_val* entry = nullptr;
            yyjson_arr_foreach(railings, i, n, entry) {
              if (const auto side = sideOf(entry)) object.style |= 1u << static_cast<uint32_t>(*side);
              if (yyjson_is_str(entry) && std::string_view(yyjson_get_str(entry), yyjson_get_len(entry)) == "open") object.style |= 1u;
            }
          }
          if (yyjson_val* lights = yyjson_obj_get(item, "lights"); lights && yyjson_is_arr(lights)) {
            size_t i = 0, n = 0;
            yyjson_val* entry = nullptr;
            yyjson_arr_foreach(lights, i, n, entry) {
              if (!yyjson_is_str(entry)) continue;
              const std::string_view key(yyjson_get_str(entry), yyjson_get_len(entry));
              if (key == "posts") object.style |= kDeckPostLights;
              if (key == "stairs") object.style |= kDeckStairLights;
            }
          }
          if (yyjson_val* stairs = yyjson_obj_get(item, "stairs"); stairs && yyjson_is_obj(stairs)) {
            const double edge = numberOr(yyjson_obj_get(stairs, "edge"), -1);
            if (const auto side = sideOf(yyjson_obj_get(stairs, "side"))) {
              object.model = static_cast<uint32_t>(*side) + 1;
            } else if (edge >= 0 && edge < kMaxDeckOutline && edge == std::floor(edge)) {
              object.model = static_cast<uint32_t>(edge) + 1;
            }
            if (object.model != kNoStairs) {
              object.a = {static_cast<float>(numberOr(yyjson_obj_get(stairs, "offset"), 0)), static_cast<float>(numberOr(yyjson_obj_get(stairs, "width"), 1.2))};
            }
          }
          object.finish = finishOf("finish", defaultFinish("deck-cedar"));
          object.finish2 = finishOf("railing", defaultFinish("trim-white"));
          break;
        }
      }
      loaded.objects.push_back(std::move(object));
    }
  }
  yyjson_doc_free(doc);

  result.report = validate(loaded);
  result.report.removed += skipped;
  result.report.corrected += unknownFinishes;
  if (unreadableTerrain) {
    result.report.corrected++;
    result.report.notes.push_back("The lot's grading was unreadable and was left flat.");
  }
  out = std::move(loaded);
  result.ok = true;
  return result;
}

}
