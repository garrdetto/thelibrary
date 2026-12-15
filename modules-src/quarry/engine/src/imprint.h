// Ground imprint map: tyre / track ruts stamped from real wheel contacts, sampled by the terrain shader
// as micro-displacement (normal + albedo + roughness). 4096^2 over the 512 m site = 12.5 cm texels, two bytes a texel:
// height (128 = undisturbed, ±0.1 m) and compaction (0 = loose, 255 = ironed flat by many passes).
// Tread shapes come from Blender-baked stamp tables (imprint_stamps.inc, made by tools/build_ground_fx.py) in three
// states (1, 3 and 8 passes). Each texel takes the state its compaction has reached, so ruts deepen and smooth out
// with traffic, never past maxDepth(). A shared world trades 64 x 64-texel (8 m) tiles through the server.
#pragma once
#include <glm/glm.hpp>
#include <cstdint>
#include <vector>

namespace imprint {
constexpr int N = 4096;
constexpr float ORIGIN = -256.f, SIZE = 512.f, TEXEL = SIZE / N, RANGE = 0.1f;   // ±0.1 m encoded around 128
constexpr int TILE = 64, TILES = N / TILE, TILE_BYTES = TILE * TILE * 2, TILE_RECORD = 4 + TILE_BYTES;
// one per tread table, in the order build_ground_fx.py writes them
enum Pattern { HAUL_CHEVRON = 0, SKID_BAR, LOADER_BLOCK, TRACK_SINGLE, TRACK_TRIPLE, PATTERN_N };
struct Rect { int x0 = N, y0 = N, x1 = 0, y1 = 0; bool any() const { return x1 > x0 && y1 > y0; } };

extern std::vector<uint8_t> texels;   // N x N, two bytes each: height, compaction
extern Rect dirty;                    // texels the GPU copy still needs
void init();
float maxDepth();                     // deepest a rut ever gets, metres
inline uint8_t heightAt(int x, int y) { return texels[((size_t)y * N + x) * 2]; }
inline uint8_t compactionAt(int x, int y) { return texels[((size_t)y * N + x) * 2 + 1]; }
// Sweep a contact patch from a to b. width: across travel; depth: how hard this load presses (metres, ~0.06 nominal);
// travel: distance rolled at a; heading: where the tyre / track points (differs from b - a when it scrubs sideways);
// pass: how much of one full pass over the ground this sweep is (a track re-sweeps its whole length every frame);
// own: this client's simulation counts for the machine, so the change goes out to the shared world.
void stamp(glm::vec3 a, glm::vec3 b, float width, float depth, Pattern p, float travel, glm::vec2 heading, float pass, bool own);
void clear(glm::vec2 lo, glm::vec2 hi, bool own);   // after digging / filling, the surface is fresh
void consumeDirty();
// shared world: records of tiles this client changed (int32 index, TILE_BYTES texels), and tiles from the server.
// A tile that still has local changes waiting to go out is merged (deeper rut, higher berm, more compaction) instead of
// replaced, so neither side loses tracks.
int takeTiles(uint8_t* out, int maxTiles);
int pendingTiles();
void putTile(int idx, const uint8_t* data);
}
