// Imprint map checks, no GPU: ruts deepen and compact with passes, never pass the depth cap, berms stay loose, and
// shared tiles merge without losing tracks.
//   em++ -std=c++20 -O2 -I engine/src -I third_party/glm tools/tests/imprint_test.cpp engine/src/imprint.cpp -sALLOW_MEMORY_GROWTH=1 -o build-imprint-test.js && node build-imprint-test.js
#include "imprint.h"
#include <cmath>
#include <cstdio>
#include <cstring>
#include <vector>

static int failures = 0;
#define CHECK(c, ...) do { if (!(c)) { ++failures; std::printf("FAIL %s:%d ", __FILE__, __LINE__); std::printf(__VA_ARGS__); std::printf("\n"); } } while (0)

struct Stats { float depth = 0, mean = 0, berm = 0, comp = 0; int pressed = 0; };
static Stats stats(glm::vec2 lo, glm::vec2 hi) {
    Stats s;
    int x0 = (int)((lo.x - imprint::ORIGIN) / imprint::TEXEL), x1 = (int)((hi.x - imprint::ORIGIN) / imprint::TEXEL);
    int y0 = (int)((lo.y - imprint::ORIGIN) / imprint::TEXEL), y1 = (int)((hi.y - imprint::ORIGIN) / imprint::TEXEL);
    double csum = 0, dsum = 0;
    int ccount = 0;
    for (int y = y0; y <= y1; ++y)
        for (int x = x0; x <= x1; ++x) {
            float h = (imprint::heightAt(x, y) - 128) / 127.f * imprint::RANGE;
            s.depth = std::max(s.depth, -h);
            s.berm = std::max(s.berm, h);
            if (h < -0.005f) { ++s.pressed; csum += imprint::compactionAt(x, y) / 255.0; dsum -= h; ++ccount; }
        }
    s.comp = ccount ? (float)(csum / ccount) : 0.f;
    s.mean = ccount ? (float)(dsum / ccount) : 0.f;
    return s;
}

static void drive(imprint::Pattern p, float x, float width, float depth, int passes, float pass = 1.f, bool own = true) {
    for (int k = 0; k < passes; ++k) {
        float travel = 0.37f * k;
        for (float z = -10.f; z < 10.f; z += 0.4f)
            imprint::stamp({x, 0, z}, {x, 0, z + 0.4f}, width, depth, p, travel + z + 10.f, {0, 1}, pass, own);
    }
}

int main() {
    imprint::init();
    CHECK(imprint::maxDepth() > 0.03f && imprint::maxDepth() < imprint::RANGE, "max depth %.3f", imprint::maxDepth());

    // a laden haul truck: one pass, then three, then eight; ruts deepen and pack, but stop at the cap
    drive(imprint::HAUL_CHEVRON, 0.f, 0.8f, 0.09f, 1);
    Stats one = stats({-1.2f, -8.f}, {1.2f, 8.f});
    drive(imprint::HAUL_CHEVRON, 0.f, 0.8f, 0.09f, 2);
    Stats three = stats({-1.2f, -8.f}, {1.2f, 8.f});
    drive(imprint::HAUL_CHEVRON, 0.f, 0.8f, 0.09f, 20);
    Stats many = stats({-1.2f, -8.f}, {1.2f, 8.f});
    std::printf("haul chevron (mean / deepest): 1 pass %.3f / %.3f m comp %.2f | 3 passes %.3f / %.3f m comp %.2f | 23 passes %.3f / %.3f m comp %.2f, berm %.3f m\n",
                one.mean, one.depth, one.comp, three.mean, three.depth, three.comp, many.mean, many.depth, many.comp, many.berm);
    CHECK(one.depth > 0.02f, "one pass leaves a rut (%.3f)", one.depth);
    CHECK(three.mean > one.mean + 0.004f, "traffic deepens the rut (%.3f -> %.3f)", one.mean, three.mean);
    CHECK(many.mean > three.mean, "and keeps deepening (%.3f -> %.3f)", three.mean, many.mean);
    CHECK(one.depth < imprint::maxDepth() - 0.005f, "one pass leaves room to deepen (%.3f)", one.depth);
    CHECK(three.comp > one.comp + 0.1f, "passes compact the soil (%.2f -> %.2f)", one.comp, three.comp);
    CHECK(many.depth <= imprint::maxDepth() + 0.001f, "ruts stop at the cap (%.3f > %.3f)", many.depth, imprint::maxDepth());
    CHECK(many.comp > 0.75f, "heavy traffic packs it hard (%.2f)", many.comp);
    CHECK(many.berm > 0.003f, "soil is squeezed out into berms (%.3f)", many.berm);

    // every pattern, pressed as hard as it goes, stays within the cap
    for (int p = 0; p < imprint::PATTERN_N; ++p) {
        float x = 20.f + p * 6.f;
        drive((imprint::Pattern)p, x, 0.6f, 0.2f, 30);
        Stats s = stats({x - 1.5f, -8.f}, {x + 1.5f, 8.f});
        std::printf("pattern %d: mean %.3f m, deepest %.3f m, berm %.3f m, compaction %.2f\n", p, s.mean, s.depth, s.berm, s.comp);
        CHECK(s.depth > 0.02f && s.depth <= imprint::maxDepth() + 0.001f, "pattern %d depth %.3f", p, s.depth);
    }

    // a track sweeps its whole length each frame: tiny pass fractions must add up slowly, not one full pass per frame
    drive(imprint::TRACK_TRIPLE, -40.f, 0.6f, 0.07f, 1, 0.05f);
    Stats sliver = stats({-41.5f, -8.f}, {-38.5f, 8.f});
    CHECK(sliver.comp < one.comp, "a sliver of a pass compacts less than a full pass (%.2f vs %.2f)", sliver.comp, one.comp);

    // tiles: everything above was this client's own, so it is all waiting to go out
    int pending = imprint::pendingTiles();
    CHECK(pending > 0, "own stamps queue tiles");
    std::vector<uint8_t> buf((size_t)pending * imprint::TILE_RECORD);
    int taken = imprint::takeTiles(buf.data(), pending);
    CHECK(taken == pending && imprint::pendingTiles() == 0, "take drains the queue (%d of %d)", taken, pending);

    // a remote machine's track doesn't queue anything here
    drive(imprint::SKID_BAR, 60.f, 0.3f, 0.05f, 2, 1.f, false);
    CHECK(imprint::pendingTiles() == 0, "remote stamps aren't re-sent (%d)", imprint::pendingTiles());

    // merging: a tile from the server replaces a quiet tile, but merges into one with unsent local ruts
    int32_t idx;
    std::memcpy(&idx, buf.data(), 4);
    std::vector<uint8_t> flat(imprint::TILE_BYTES);
    for (int i = 0; i < imprint::TILE_BYTES; i += 2) { flat[i] = 128; flat[i + 1] = 0; }
    int tx = idx % imprint::TILES, ty = idx / imprint::TILES;
    int x = tx * imprint::TILE + 10, y = ty * imprint::TILE + 10;
    uint8_t before = imprint::heightAt(x, y);
    imprint::putTile(idx, flat.data());
    CHECK(imprint::heightAt(x, y) == 128, "a quiet tile takes the server's copy");
    imprint::clear({-200.f, -200.f}, {-199.f, -199.f}, true);   // queue some own change elsewhere, then dirty this tile
    float wx = imprint::ORIGIN + (x + 0.5f) * imprint::TEXEL, wz = imprint::ORIGIN + (y + 0.5f) * imprint::TEXEL;
    imprint::stamp({wx, 0, wz - 0.2f}, {wx, 0, wz + 0.2f}, 0.3f, 0.05f, imprint::SKID_BAR, 0.f, {0, 1}, 1.f, true);
    uint8_t mine = imprint::heightAt(x, y);
    std::vector<uint8_t> theirs = flat;
    theirs[(10 * imprint::TILE + 12) * 2] = 100;
    imprint::putTile(idx, theirs.data());
    CHECK(imprint::heightAt(x, y) == mine, "a merge keeps the local rut (%d vs %d)", imprint::heightAt(x, y), mine);
    CHECK(imprint::heightAt(x + 2, y) <= 100, "and takes the remote one (%d)", imprint::heightAt(x + 2, y));
    (void)before;

    // a dig wipes the surface
    imprint::clear({-1.f, -1.f}, {1.f, 1.f}, true);
    CHECK(stats({-0.9f, -0.9f}, {0.9f, 0.9f}).pressed == 0, "clear resets the ground");

    std::printf(failures ? "%d imprint check(s) failed\n" : "imprint checks passed\n", failures);
    return failures ? 1 : 0;
}
