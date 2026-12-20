// The page's interface to the engine (see hd/Engine.ts). Everything is synchronous except device creation, which
// completes from the browser's event loop; fp_state() reports when it is ready.
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>

#include <emscripten/emscripten.h>

#include "asset/Glb.h"
#include "montello/MontelloWorld.h"
#include "render/Renderer.h"

namespace {

using namespace fp;

enum class State : uint32_t { Starting = 0, Ready = 1, Failed = 2, Lost = 3 };

struct App {
  Device device;
  Renderer renderer;
  MontelloWorld world;
  float spawn[4] = {};
  Camera camera;
  State state = State::Starting;
  std::string message;
  uint32_t width = 0, height = 0;
  Quality quality = Quality::Low;
  Vec3 sun = sunForHour(10.5f);
  bool rendererReady = false;
  float stats[20] = {};
  std::vector<ChunkMesh> ready;
  std::vector<std::pair<int, int>> released;
};

App* g_app = nullptr;
App& app() {
  if (!g_app) g_app = new App();
  return *g_app;
}

void onReady() {
  App& a = app();
  std::string error;
  if (!a.renderer.create(a.device, error)) {
    a.state = State::Failed;
    a.message = error;
    return;
  }
  a.renderer.setQuality(a.quality);
  a.renderer.setSun(a.sun);
  a.renderer.setVertexSplat(true);
  if (a.width && a.height) a.renderer.resize(a.width, a.height);
  a.rendererReady = true;
  a.state = State::Ready;
}

void onError(std::string_view text) {
  App& a = app();
  a.message.assign(text.data(), text.size());
  if (a.device.state() == DeviceState::Failed) a.state = State::Failed;
  else if (a.device.state() == DeviceState::Lost) a.state = State::Lost;
  else emscripten_log(EM_LOG_WARN, "[lifesim-hd] %s", a.message.c_str());
}

}

extern "C" {

EMSCRIPTEN_KEEPALIVE uint32_t fp_version() { return 1; }
EMSCRIPTEN_KEEPALIVE void* fp_alloc(uint32_t bytes) { return std::malloc(bytes ? bytes : 1); }
EMSCRIPTEN_KEEPALIVE void fp_free(void* p) { std::free(p); }

EMSCRIPTEN_KEEPALIVE uint32_t fp_init(uint32_t width, uint32_t height) {
  App& a = app();
  a.width = width;
  a.height = height;
  a.device.start("#fp-canvas", onReady, onError);
  return a.state == State::Failed ? 0 : 1;
}

EMSCRIPTEN_KEEPALIVE void fp_resize(uint32_t width, uint32_t height) {
  App& a = app();
  a.width = width;
  a.height = height;
  if (a.rendererReady) a.renderer.resize(width, height);
}

EMSCRIPTEN_KEEPALIVE void fp_set_quality(uint32_t q) {
  App& a = app();
  a.quality = Quality(std::min(q, 2u));
  if (a.rendererReady) {
    a.renderer.setQuality(a.quality);
    a.renderer.resize(a.width, a.height);
  }
}

EMSCRIPTEN_KEEPALIVE void fp_set_camera(float x, float y, float z, float yaw, float pitch, float fov) {
  Camera& c = app().camera;
  c.position = {x, y, z};
  c.yaw = yaw;
  c.pitch = clamp(pitch, -1.5f, 1.5f);
  c.fovY = clamp(fov, 0.3f, 2.0f);
}

EMSCRIPTEN_KEEPALIVE void fp_set_sun(float x, float y, float z) {
  App& a = app();
  a.sun = normalize(Vec3{x, y, z});
  if (a.rendererReady) a.renderer.setSun(a.sun);
}

/** Places the sun for a time of day (hours, 0-24) on the town's simple solar arc. */
EMSCRIPTEN_KEEPALIVE void fp_set_hour(float hour) {
  const Vec3 s = sunForHour(hour);
  fp_set_sun(s.x, s.y, s.z);
}

/**
 * Montello's map pack (see foxlake/hd/MontelloPack.ts), each section malloc'd with fp_alloc. The ground, water and
 * surface grids are kept by the engine (it frees them); the page frees the header, roads, buildings and trees.
 */
EMSCRIPTEN_KEEPALIVE uint32_t fp_montello_load(const uint32_t* header, const int16_t* ground, const int16_t* water, const uint8_t* surface,
                                               const float* roads, const float* buildings, const float* trees) {
  App& a = app();
  MontelloSections s{header, ground, water, surface, roads, buildings, trees};
  auto map = std::make_unique<MontelloMap>();
  if (!map->load(s, true, a.message)) return 0;
  a.spawn[0] = map->spawn.x;
  a.spawn[1] = map->spawn.y;
  a.spawn[2] = map->spawn.z;
  a.spawn[3] = map->spawnYaw;
  if (!a.world.load(std::move(map), a.message)) return 0;
  return 1;
}

/** Ground height (town frame), for keeping the camera above it. */
EMSCRIPTEN_KEEPALIVE float fp_ground_at(float x, float z) {
  App& a = app();
  return a.world.loaded() ? a.world.map().groundAt(x, z) : 0.0f;
}

/** Where the map pack says to start: x, y, z (town frame) and yaw. */
EMSCRIPTEN_KEEPALIVE const float* fp_spawn() { return app().spawn; }

EMSCRIPTEN_KEEPALIVE uint32_t fp_texture_upload(int32_t layer, uint32_t detail, const uint8_t* data, uint32_t size) {
  App& a = app();
  if (!a.rendererReady) { a.message = "The renderer is not ready."; return 0; }
  return a.renderer.uploadTexture(layer, detail != 0, data, size, a.message) ? 1 : 0;
}

/** images: u32 count, then per image u32 width, u32 height and width*height*4 bytes of RGBA. */
EMSCRIPTEN_KEEPALIVE uint32_t fp_model_upload(uint32_t kind, const uint8_t* glb, uint32_t glbSize, const uint8_t* images, uint32_t imagesSize) {
  App& a = app();
  if (!a.rendererReady || kind < kFirstModelProp || kind >= PropCount) { a.message = "The model slot is not available."; return 0; }
  std::vector<DecodedImage> decoded;
  if (images && imagesSize >= 4) {
    uint32_t count, at = 4;
    std::memcpy(&count, images, 4);
    for (uint32_t i = 0; i < count && at + 8 <= imagesSize; ++i) {
      DecodedImage img;
      std::memcpy(&img.width, images + at, 4);
      std::memcpy(&img.height, images + at + 4, 4);
      at += 8;
      const size_t bytes = size_t(img.width) * img.height * 4;
      if (at + bytes > imagesSize) break;
      img.rgba.assign(images + at, images + at + bytes);
      at += uint32_t(bytes);
      decoded.push_back(std::move(img));
    }
  }
  Mesh mesh;
  GlbInfo info;
  if (!loadGlb(glb, glbSize, decoded, mesh, info, a.message)) return 0;
  a.renderer.setPropMesh(PropKind(kind), 0, mesh);
  return 1;
}

/** Image byte ranges inside a .glb for the page to decode: u32 count, then per image u32 offset and u32 length. */
EMSCRIPTEN_KEEPALIVE const uint32_t* fp_glb_images(const uint8_t* glb, uint32_t size) {
  static std::vector<uint32_t> out;
  out.clear();
  std::vector<GlbImageRef> refs;
  std::string error;
  if (!glbImages(glb, size, refs, error)) { out.push_back(0); return out.data(); }
  out.push_back(uint32_t(refs.size()));
  for (const GlbImageRef& r : refs) { out.push_back(r.offset); out.push_back(r.length); }
  return out.data();
}

EMSCRIPTEN_KEEPALIVE void fp_frame(double timeMs) {
  App& a = app();
  if (!a.rendererReady || a.state != State::Ready) return;
  if (a.world.loaded()) {
    // Boot: a bigger budget until the coarse pass is drawn; then a few milliseconds a frame.
    const bool booting = !a.world.coarseReady();
    a.ready.clear();
    a.released.clear();
    a.world.update(a.camera.position, booting ? 24.0 : 5.0, a.ready, a.released);
    for (auto& [chunk, lod] : a.released) a.renderer.releaseChunk(chunk, lod);
    for (ChunkMesh& cm : a.ready) a.renderer.uploadChunk(cm);
    a.renderer.render(a.world, a.camera, float(timeMs * 0.001));
  }
}

EMSCRIPTEN_KEEPALIVE const float* fp_stats() {
  App& a = app();
  const RenderStats& r = a.renderer.stats();
  const StreamStats& s = a.world.stats();
  float* o = a.stats;
  o[0] = float(r.draws);
  o[1] = float(r.triangles);
  o[2] = float(r.chunksDrawn);
  o[3] = float(r.instances);
  o[4] = float(r.gpuMeshes);
  o[5] = float(r.gpuBytes / (1024.0 * 1024.0));
  o[6] = float(s.pending);
  o[7] = float(s.jobsDone);
  o[8] = float(s.chunksReady[0]);
  o[9] = float(s.chunksReady[1]);
  o[10] = float(s.chunksReady[2]);
  o[11] = float(s.lastStepMs);
  o[12] = float(a.rendererReady ? 1 + a.renderer.textureFormat() : 0);  // 0 none, then GpuTexFormat + 1
  o[13] = a.world.coarseReady() ? 1.0f : 0.0f;
  o[14] = float(a.world.loaded() ? a.world.tileCount() : 0);
  return o;
}

EMSCRIPTEN_KEEPALIVE uint32_t fp_state() { return uint32_t(app().state); }
EMSCRIPTEN_KEEPALIVE const char* fp_message() { return app().message.c_str(); }

}
