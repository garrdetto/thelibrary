// Voxel signed-distance-field terrain: generation, editing (dig/fill), Surface Nets meshing per chunk.
#pragma once
#include <glm/glm.hpp>
#include <cstdint>
#include <vector>
#include <webgpu/webgpu_cpp.h>

// M_MARBLE and M_ORE have no scan of their own: the shader draws them from the limestone and granite layers
enum Material : uint8_t { M_TOPSOIL = 0, M_DIRT = 1, M_LIMESTONE = 2, M_GRANITE = 3, M_GRAVEL = 4, M_RUBBLE = 5, M_MARBLE = 6, M_ORE = 7, M_COUNT = 8 };
constexpr int M_TEX = 6;   // texture array layers (scanned materials)

struct TerrainVertex {
    glm::vec3 pos;
    glm::vec3 nrm;
    uint8_t w[8];   // material weights (unorm8), index = Material
};
static_assert(sizeof(TerrainVertex) == 32);

struct TerrainChunk {
    std::vector<TerrainVertex> verts;
    std::vector<uint32_t> idx;
    wgpu::Buffer vb, ib;
    uint32_t indexCount = 0;
    glm::vec3 bmin{0}, bmax{0};
    bool dirty = true;      // needs remesh
    bool gpuDirty = false;  // remeshed, needs upload
    bool physicsDirty = false;
    int cx = 0, cy = 0, cz = 0;
};

struct EditResult { float removedM3 = 0, addedM3 = 0; uint8_t dominantMat = M_DIRT; };

class Terrain {
public:
    static constexpr float kVoxel = 0.5f;
    static constexpr int NX = 1024, NY = 128, NZ = 1024, CS = 32;   // 512 x 64 x 512 m of open land
    static constexpr int CX = NX / CS, CY = NY / CS, CZ = NZ / CS;
    static constexpr float kScale = 16.f;   // sdf stored as int8 in (voxels * kScale)
    glm::vec3 origin{-256.f, -40.f, -256.f};

    void generate(uint32_t seed);
    // Natural (pre-quarry) ground height and generated design surface, used by generator and NPC planning.
    float naturalHeight(float x, float z) const;
    float designHeight(float x, float z, uint8_t* surfaceMat = nullptr) const;
    // the rock the generator put at a point (ignores digging): what a core sample reads below untouched ground
    uint8_t geology(glm::vec3 p) const;
    // the ground surface height over the first cavity (tunnel, drive) under this point, or -1000 when the column is solid
    float cavityRoof(float x, float z) const;

    float sdfAt(glm::vec3 p) const;                  // trilinear, metres (negative = solid)
    uint8_t materialAt(glm::vec3 p) const;           // nearest voxel
    glm::vec3 normalAt(glm::vec3 p) const;
    bool raycast(glm::vec3 o, glm::vec3 d, float maxDist, glm::vec3& hit, glm::vec3* n = nullptr) const;
    float groundHeight(float x, float z, float fromY = 40.f) const;   // first solid surface downward
    // Haul road centre line from the pit floor up the spiral ramp to the rim (every ~4 m), with lane-side unit vectors.
    void haulRoute(std::vector<glm::vec3>& pts, std::vector<glm::vec3>& outward) const;
    // Open land: the quarry starts as untouched ground with a few rocks barely showing; players dig it out themselves.
    static constexpr bool kOpenLand = true;
    // the deposit area where hand crews tip their wheelbarrows: the stockpile yard disc on the site pad
    static glm::vec3 depositCentre();
    static constexpr float kDepositR = 24.f;
    static glm::vec2 pitCentre();
    static float pitFloorY();
    // Rim site layout, derived from where the haul ramp tops out. Frame: u = `side` (away from the pit),
    // v = `dir` (direction a truck leaves the ramp). Everything sits on one graded platform at padY:
    //   stockpile yard   disc round yardC (trucks circle it at 12 m and tip into material bays outside that)
    //   entry road       u 0..36, v -4..12, through the wash bay to the equipment lot
    //   equipment lot    u 22..62, v -48..-4 (two rows of stalls facing a central aisle)
    struct Site {
        bool valid = false;
        glm::vec3 top{0}, dir{0, 0, 1}, side{1, 0, 0}, yardC{0};
        float padY = 0;
        glm::vec3 at(float u, float v) const { return top + side * u + dir * v; }
    };
    static const Site& site();
    static constexpr float kYardR = 30.f, kLotU0 = 22.f, kLotU1 = 62.f, kLotV0 = -48.f, kLotV1 = -4.f;

    EditResult digSphere(glm::vec3 c, float r);
    EditResult fillSphere(glm::vec3 c, float r, uint8_t mat);
    // oriented box (bucket cut). rough > 0 breaks the cut edges up with 3D noise so no two cuts match.
    EditResult digBox(glm::vec3 c, glm::vec3 half, glm::mat3 rot, float rough = 0.f, uint32_t seed = 0);
    // a hand-driven drive (tunnel) from axial t0 to t1 along fwd (horizontal unit) from a, the floor falling `grade` per
    // metre: flat floor halfW either side, walls wallH high and a round crown on top; the walls are broken up by noise
    EditResult digDrive(glm::vec3 a, glm::vec3 fwd, float grade, float t0, float t1, float halfW, float wallH, uint32_t seed);
    // tipped / dumped material: a noisy cone at the angle of repose, sitting on whatever is below it
    EditResult fillPile(glm::vec3 groundCentre, float volume, uint8_t mat, uint32_t seed, float reposeDeg = 36.f);
    static void (*onEdit)(glm::vec3 lo, glm::vec3 hi);   // e.g. wipe tyre imprints where the ground changed
    EditResult flattenDisk(glm::vec3 c, float r, float targetY, float maxDelta, int mode = 0, uint8_t fillMat = M_DIRT);  // grading: mode 0 cut+fill, 1 cut only, 2 fill only

    // network sync: 8x8x8-voxel bricks (sdf then material, 1 KB). While `record` is on, every brick an edit changes
    // is queued; takeBricks drains the queue as [u32 index][512 sdf][512 mat] records, putBrick writes one received
    // from another client (without re-queueing it).
    static constexpr int BS = 8, BX = NX / BS, BY = NY / BS, BZ = NZ / BS, kBrickBytes = BS * BS * BS * 2;
    bool record = false;
    int takeBricks(uint8_t* out, int maxBricks);
    void putBrick(int index, const uint8_t* data);
    int pendingBricks() const { return (int)brickList_.size(); }

    int remesh(int maxChunks);                       // returns chunks processed
    void upload();                                   // push remeshed chunks to GPU
    std::vector<TerrainChunk>& chunks() { return chunks_; }
    size_t triangleCount() const;

private:
    int8_t& v(int x, int y, int z) { return sdf_[((size_t)y * NZ + z) * NX + x]; }
    int8_t v(int x, int y, int z) const { return sdf_[((size_t)y * NZ + z) * NX + x]; }
    uint8_t& m(int x, int y, int z) { return mat_[((size_t)y * NZ + z) * NX + x]; }
    uint8_t m(int x, int y, int z) const { return mat_[((size_t)y * NZ + z) * NX + x]; }
    void meshChunk(TerrainChunk& c);
    void markDirty(glm::ivec3 lo, glm::ivec3 hi);
    template <class F> EditResult apply(glm::vec3 lo, glm::vec3 hi, F&& f);

    std::vector<int8_t> sdf_;
    std::vector<uint8_t> mat_;
    std::vector<TerrainChunk> chunks_;
    std::vector<uint8_t> brickFlag_;
    std::vector<int> brickList_;
    void queueBricks(glm::ivec3 lo, glm::ivec3 hi);
    uint32_t seed_ = 1;
    // deep geology on a 2 m grid (marble lenses, copper veins), sampled trilinearly
    static constexpr int GX = NX / 4 + 1, GY = NY / 4 + 1, GZ = NZ / 4 + 1;
    std::vector<int8_t> marbleF_, oreF_;
    void buildGeology();
    float geoField(const std::vector<int8_t>& f, glm::vec3 p) const;
    uint8_t deepRock(uint8_t host, glm::vec3 p, float below) const;
};
