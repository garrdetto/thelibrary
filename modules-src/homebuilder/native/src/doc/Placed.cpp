#include "doc/Placed.h"

#include <iterator>

namespace hb::doc {

namespace {

constexpr PlacedStyle kStairStyles[] = {
  {"straight", {1.0f, 0.0f, 4.32f}, {0.7f, 0.0f, 3.2f}, {2.4f, 0.0f, 5.6f}, "oak-wide", "trim-white", "carpet-charcoal", 0x43u},
  {"l-shape", {1.0f, 0.0f, 2.96f}, {0.7f, 0.0f, 2.1f}, {1.8f, 0.0f, 4.4f}, "oak-wide", "trim-white", "carpet-charcoal", 0x43u},
  {"u-shape", {1.0f, 0.0f, 3.16f}, {0.7f, 0.0f, 2.3f}, {1.8f, 0.0f, 4.6f}, "oak-wide", "trim-white", "carpet-charcoal", 0x43u},
  {"spiral", {1.9f, 0.0f, 1.9f}, {1.4f, 0.0f, 1.4f}, {3.0f, 0.0f, 3.0f}, "walnut-boards", "metal-black", "carpet-charcoal", 0x47u},
};

constexpr PlacedStyle kBedStyles[] = {
  {"rectangle", {3.0f, 0.0f, 1.2f}, {0.4f, 0.0f, 0.4f}, {30.0f, 0.0f, 20.0f}, "mulch", "pavers-grey", "drywall-white", kBedEdging},
  {"rounded", {3.0f, 0.0f, 1.6f}, {0.4f, 0.0f, 0.4f}, {30.0f, 0.0f, 20.0f}, "mulch", "pavers-grey", "drywall-white", kBedEdging},
  {"oval", {2.6f, 0.0f, 1.8f}, {0.4f, 0.0f, 0.4f}, {30.0f, 0.0f, 20.0f}, "mulch", "stacked-stone", "drywall-white", kBedEdging},
  {"kidney", {3.6f, 0.0f, 2.0f}, {1.0f, 0.0f, 0.8f}, {30.0f, 0.0f, 20.0f}, "mulch", "stacked-stone", "drywall-white", kBedEdging},
  {"corner", {2.4f, 0.0f, 2.4f}, {0.8f, 0.0f, 0.8f}, {20.0f, 0.0f, 20.0f}, "mulch", "pavers-brick", "drywall-white", kBedEdging},
};

constexpr PlacedStyle kRugStyles[] = {
  {"rectangle", {2.4f, 0.0f, 1.7f}, {0.5f, 0.0f, 0.4f}, {8.0f, 0.0f, 8.0f}, "carpet-navy", "carpet-cream", "drywall-white", kRugBorder},
  {"round", {2.0f, 0.0f, 2.0f}, {0.6f, 0.0f, 0.6f}, {6.0f, 0.0f, 6.0f}, "loop-oatmeal", "carpet-charcoal", "drywall-white", kRugBorder},
  {"oval", {2.4f, 0.0f, 1.6f}, {0.6f, 0.0f, 0.5f}, {8.0f, 0.0f, 6.0f}, "carpet-sage", "carpet-cream", "drywall-white", kRugBorder},
  {"runner", {0.8f, 0.0f, 3.0f}, {0.5f, 0.0f, 1.0f}, {1.5f, 0.0f, 8.0f}, "carpet-burgundy", "carpet-cream", "drywall-white", kRugBorder | kRugFringe},
  {"octagon", {2.0f, 0.0f, 2.0f}, {0.6f, 0.0f, 0.6f}, {6.0f, 0.0f, 6.0f}, "weave-natural", "carpet-charcoal", "drywall-white", kRugBorder},
};

constexpr PlacedStyle kStructureStyles[] = {
  {"pergola", {3.6f, 2.6f, 3.0f}, {1.8f, 2.1f, 1.8f}, {10.0f, 4.0f, 8.0f}, "cedar-boards", "cedar-boards", "leaf-green", 0},
  {"arbor", {1.4f, 2.3f, 0.7f}, {1.0f, 2.0f, 0.4f}, {3.0f, 3.2f, 2.0f}, "trim-white", "trim-white", "leaf-green", kStructureVines},
  {"gazebo", {3.6f, 3.6f, 3.6f}, {2.4f, 2.9f, 2.4f}, {7.0f, 5.5f, 7.0f}, "trim-white", "roof-charcoal", "deck-cedar", 0},
  {"pavilion", {5.0f, 3.6f, 4.0f}, {2.6f, 2.8f, 2.4f}, {12.0f, 6.0f, 9.0f}, "cedar-boards", "roof-charcoal", "bluestone", kStructureLights},
  {"trellis", {1.2f, 1.9f, 0.1f}, {0.4f, 0.8f, 0.06f}, {4.0f, 3.0f, 0.3f}, "cedar-boards", "cedar-boards", "leaf-green", kStructureVines},
  {"raised-planter", {1.8f, 0.45f, 0.9f}, {0.4f, 0.2f, 0.3f}, {6.0f, 1.0f, 2.4f}, "cedar-boards", "garden-soil", "leaf-green", kStructureVines},
  {"fire-pit", {1.4f, 0.4f, 1.4f}, {0.8f, 0.25f, 0.8f}, {3.0f, 0.7f, 3.0f}, "stacked-stone", "bluestone", "gravel", kStructureLights},
  {"fireplace", {1.8f, 2.6f, 0.9f}, {1.2f, 1.8f, 0.7f}, {4.0f, 5.0f, 1.6f}, "stacked-stone", "bluestone", "brick-charcoal", kStructureLights},
  {"outdoor-kitchen", {3.0f, 0.92f, 0.75f}, {1.6f, 0.8f, 0.6f}, {6.0f, 1.1f, 1.2f}, "stacked-stone", "bluestone", "metal-steel", 0},
  {"pond", {3.0f, 0.5f, 2.2f}, {1.0f, 0.3f, 0.8f}, {10.0f, 1.5f, 8.0f}, "river-stones", "stacked-stone", "drywall-white", 0},
  {"fountain", {1.8f, 1.6f, 1.8f}, {0.8f, 0.9f, 0.8f}, {5.0f, 3.5f, 5.0f}, "concrete-light", "concrete-light", "drywall-white", 0},
  {"birdbath", {0.6f, 0.9f, 0.6f}, {0.4f, 0.6f, 0.4f}, {1.0f, 1.3f, 1.0f}, "concrete-light", "concrete-light", "drywall-white", 0},
  {"swing-set", {3.6f, 2.3f, 2.0f}, {2.2f, 1.8f, 1.4f}, {6.0f, 3.0f, 3.0f}, "cedar-boards", "paint-red", "metal-steel", 0},
  {"sandbox", {1.8f, 0.3f, 1.8f}, {0.9f, 0.2f, 0.9f}, {5.0f, 0.5f, 5.0f}, "cedar-boards", "play-sand", "drywall-white", 0},
  {"hot-tub", {2.1f, 0.9f, 2.1f}, {1.4f, 0.7f, 1.4f}, {3.2f, 1.1f, 3.2f}, "cedar-boards", "paint-grey", "drywall-white", kStructureLights},
  {"shed", {3.0f, 2.8f, 2.4f}, {1.4f, 2.1f, 1.2f}, {7.0f, 4.5f, 5.0f}, "siding-red", "roof-charcoal", "trim-white", 0},
  {"greenhouse", {3.0f, 2.6f, 2.2f}, {1.6f, 2.1f, 1.4f}, {8.0f, 4.0f, 5.0f}, "metal-black", "brick-red", "gravel", 0},
  {"woodpile", {1.8f, 1.3f, 0.5f}, {0.8f, 0.6f, 0.4f}, {5.0f, 2.0f, 0.9f}, "metal-black", "bark", "wood-cedar", 0},
  {"mailbox", {0.25f, 1.2f, 0.5f}, {0.2f, 1.0f, 0.4f}, {0.5f, 1.6f, 0.8f}, "trim-white", "paint-black", "paint-red", 0},
  {"lamp-post", {0.4f, 2.6f, 0.4f}, {0.25f, 1.6f, 0.25f}, {0.8f, 4.0f, 0.8f}, "metal-black", "metal-black", "drywall-white", kStructureLights},
  {"path-light", {0.16f, 0.5f, 0.16f}, {0.1f, 0.3f, 0.1f}, {0.4f, 1.0f, 0.4f}, "metal-bronze", "metal-bronze", "drywall-white", kStructureLights},
  {"footbridge", {1.2f, 1.2f, 3.0f}, {0.8f, 1.0f, 1.6f}, {2.4f, 1.6f, 8.0f}, "cedar-boards", "cedar-boards", "cedar-boards", 0},
  {"hammock", {3.4f, 1.4f, 1.2f}, {2.6f, 1.1f, 0.9f}, {4.5f, 1.8f, 1.6f}, "cedar-boards", "carpet-cream", "metal-steel", 0},
  {"hoop", {1.8f, 3.9f, 1.5f}, {1.2f, 2.6f, 1.0f}, {1.8f, 4.0f, 2.0f}, "metal-black", "paint-white", "paint-red", 0},
  {"clothesline", {3.0f, 2.0f, 1.2f}, {1.5f, 1.6f, 0.6f}, {8.0f, 2.4f, 2.0f}, "metal-steel", "carpet-cream", "paint-sky", 0},
};
static_assert(std::size(kStructureStyles) == static_cast<size_t>(StructureStyle::Clothesline) + 1);

constexpr FenceStyle kFenceStyles[] = {
  {"picket", 1.1f, 0.6f, 1.8f, "trim-white", "trim-white"},
  {"privacy", 1.8f, 1.0f, 3.0f, "cedar-boards", "cedar-boards"},
  {"shadowbox", 1.8f, 1.0f, 3.0f, "cedar-boards", "cedar-boards"},
  {"horizontal", 1.8f, 0.8f, 3.0f, "wood-cedar", "metal-black"},
  {"split-rail", 1.2f, 0.8f, 1.6f, "grey-boards", "grey-boards"},
  {"ranch", 1.3f, 0.8f, 1.8f, "trim-white", "trim-white"},
  {"iron", 1.4f, 0.8f, 2.6f, "metal-black", "metal-black"},
  {"chain-link", 1.2f, 0.9f, 3.0f, "metal-steel", "metal-steel"},
  {"lattice-top", 1.8f, 1.2f, 2.6f, "cedar-boards", "cedar-boards"},
  {"vinyl", 1.8f, 0.9f, 2.6f, "trim-white", "trim-white"},
  {"bamboo", 1.8f, 0.9f, 2.6f, "bamboo", "wood-walnut"},
  {"stone-wall", 0.8f, 0.3f, 2.4f, "stacked-stone", "bluestone"},
  {"brick-piers", 1.4f, 0.8f, 2.4f, "metal-black", "brick-red"},
  {"hedge", 1.2f, 0.4f, 3.0f, "leaf-green", "bark"},
  {"cable", 1.1f, 0.8f, 1.6f, "metal-steel", "metal-black"},
  {"gabion", 1.0f, 0.4f, 2.2f, "river-stones", "metal-steel"},
};
static_assert(std::size(kFenceStyles) == static_cast<size_t>(FenceKind::Gabion) + 1);

constexpr std::string_view kPlantings[] = {"bare", "perennials", "cottage", "shrubs", "evergreens", "grasses", "ferns", "rockery", "meadow"};
static_assert(std::size(kPlantings) == kPlantingCount);

const PlacedStyle* table(ObjectKind kind, uint32_t& count) {
  switch (kind) {
    case ObjectKind::Stairs: count = std::size(kStairStyles); return kStairStyles;
    case ObjectKind::Bed: count = std::size(kBedStyles); return kBedStyles;
    case ObjectKind::Rug: count = std::size(kRugStyles); return kRugStyles;
    default: count = std::size(kStructureStyles); return kStructureStyles;
  }
}

}

bool isPlaced(ObjectKind kind) {
  return kind == ObjectKind::Stairs || kind == ObjectKind::Bed || kind == ObjectKind::Structure || kind == ObjectKind::Rug;
}

uint32_t placedStyleCount(ObjectKind kind) {
  uint32_t count = 0;
  table(kind, count);
  return count;
}

const PlacedStyle& placedStyle(ObjectKind kind, uint32_t style) {
  uint32_t count = 0;
  const PlacedStyle* styles = table(kind, count);
  return styles[style < count ? style : 0];
}

std::optional<uint32_t> placedStyleFromKey(ObjectKind kind, std::string_view key) {
  uint32_t count = 0;
  const PlacedStyle* styles = table(kind, count);
  for (uint32_t i = 0; i < count; ++i) {
    if (styles[i].key == key) return i;
  }
  return std::nullopt;
}

uint32_t placedOptionMask(ObjectKind kind) {
  switch (kind) {
    case ObjectKind::Stairs: return 0x7Fu;
    case ObjectKind::Bed: return 0x3u;
    case ObjectKind::Rug: return 0xFu;
    default: return 0x3u;
  }
}

uint32_t fenceStyleCount() { return std::size(kFenceStyles); }
const FenceStyle& fenceStyle(uint32_t style) { return kFenceStyles[style < std::size(kFenceStyles) ? style : 0]; }

std::optional<uint32_t> fenceStyleFromKey(std::string_view key) {
  for (uint32_t i = 0; i < std::size(kFenceStyles); ++i) {
    if (kFenceStyles[i].key == key) return i;
  }
  return std::nullopt;
}

std::string_view plantingKey(uint32_t planting) { return kPlantings[planting < kPlantingCount ? planting : 0]; }

std::optional<uint32_t> plantingFromKey(std::string_view key) {
  for (uint32_t i = 0; i < kPlantingCount; ++i) {
    if (kPlantings[i] == key) return i;
  }
  return std::nullopt;
}

}
