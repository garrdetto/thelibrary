#include <cstdint>
#include <cstdlib>

#include <emscripten/emscripten.h>

#include <glm/glm.hpp>

#include "core/Protocol.h"
#include "platform/web/App.h"

namespace {

hb::App* g_app = nullptr;

hb::App& app() {
  if (!g_app) g_app = new hb::App();
  return *g_app;
}

}

extern "C" {

EMSCRIPTEN_KEEPALIVE uint32_t hb_init(uint32_t width, uint32_t height) { return app().init(width, height); }

EMSCRIPTEN_KEEPALIVE void hb_resize(uint32_t width, uint32_t height) { app().resize(width, height); }

EMSCRIPTEN_KEEPALIVE void hb_frame(double timeMs) { app().frame(timeMs); }

EMSCRIPTEN_KEEPALIVE void hb_shutdown() {
  delete g_app;
  g_app = nullptr;
}

EMSCRIPTEN_KEEPALIVE uint8_t* hb_command_ring() { return app().commands().base(); }

EMSCRIPTEN_KEEPALIVE uint8_t* hb_event_ring() { return app().events().base(); }

EMSCRIPTEN_KEEPALIVE uint8_t* hb_input_block() { return app().inputBlock(); }

EMSCRIPTEN_KEEPALIVE uint8_t* hb_query_block() { return app().queryBlock(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_protocol_version() { return hb::kProtocolVersion; }

EMSCRIPTEN_KEEPALIVE void hb_flush() { app().flush(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_restart() { return app().restart(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_pick(float ndcX, float ndcY, uint32_t flags, uint32_t exclude) { return app().pick(ndcX, ndcY, flags, exclude); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_pick_plane(float ndcX, float ndcY, float height) { return app().pickPlane(ndcX, ndcY, height); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_view_proj() { return app().viewProj(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_rooms() { return app().rooms(); }
EMSCRIPTEN_KEEPALIVE float hb_ceiling(uint32_t level, float x, float z) { return app().ceiling(level, x, z); }
EMSCRIPTEN_KEEPALIVE float hb_ground(float x, float z) { return app().ground(x, z); }

EMSCRIPTEN_KEEPALIVE int32_t hb_room_at(uint32_t level, float x, float z) { return app().roomAt(level, x, z); }

EMSCRIPTEN_KEEPALIVE const float* hb_room_data() { return app().roomData(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_auto_roof(uint32_t level, uint32_t style) { return app().autoRoof(level, style); }

EMSCRIPTEN_KEEPALIVE const hb::ObjectRecord* hb_auto_roof_data() { return app().autoRoofData(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_doc_serialize() { return app().serialize(); }

EMSCRIPTEN_KEEPALIVE const char* hb_doc_text() { return app().documentText(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_doc_load(const char* text, uint32_t length) { return app().load(text, length); }

EMSCRIPTEN_KEEPALIVE void hb_doc_new(float width, float depth) { app().newDocument(width, depth); }

EMSCRIPTEN_KEEPALIVE void hb_doc_set_name(const char* text, uint32_t length) { app().setName(text, length); }

EMSCRIPTEN_KEEPALIVE const char* hb_message() { return app().message(); }

EMSCRIPTEN_KEEPALIVE const char* hb_history(uint32_t count) { return app().history(count); }

EMSCRIPTEN_KEEPALIVE void hb_capture_release() { app().releaseCapture(); }

EMSCRIPTEN_KEEPALIVE void hb_debug_lose_device() { app().simulateDeviceLoss(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_texture_define(uint32_t index, const char* key, uint32_t keyLength, float metres, uint32_t paint, float height,
  float r, float g, float b) {
  hb::TextureSetInfo info;
  info.metres = metres;
  info.paint = paint != 0;
  info.height = height;
  info.average = glm::vec3(r, g, b);
  return app().defineTexture(index, key, keyLength, info);
}

EMSCRIPTEN_KEEPALIVE uint32_t hb_texture_upload(uint32_t index, uint32_t kind, int bitmap, uint32_t width, uint32_t height) {
  return app().uploadTexture(index, kind, bitmap, width, height);
}

/** One 32-bit word of the wanted texture sets (bit b of word w is set index 32 w + b). */
EMSCRIPTEN_KEEPALIVE uint32_t hb_texture_wanted(uint32_t word) { return app().wantedTextures(word); }

/** One 32-bit word of the catalog models whose meshes the document needs (bit b of word w is model 32 w + b). */
EMSCRIPTEN_KEEPALIVE uint32_t hb_model_wanted(uint32_t word) { return app().wantedModels(word); }

/** Takes a model's mesh file from a buffer the page allocated with hb_alloc (the page frees it). */
EMSCRIPTEN_KEEPALIVE uint32_t hb_model_upload(uint32_t model, const uint8_t* bytes, uint32_t size) { return app().uploadModel(model, bytes, size); }

/** values: sun direction (3), sun irradiance (3), ground radiance (3), log low (3), log high (3), lowest elevation in degrees, the sky's own light on level ground. */
EMSCRIPTEN_KEEPALIVE void hb_sky_define(const float* values) {
  if (!values) return;
  hb::SkyDefinition sky;
  sky.sunDirection = glm::normalize(glm::vec3(values[0], values[1], values[2]));
  sky.sunIrradiance = glm::vec3(values[3], values[4], values[5]);
  sky.groundRadiance = glm::vec3(values[6], values[7], values[8]);
  sky.logLo = glm::vec3(values[9], values[10], values[11]);
  sky.logHi = glm::vec3(values[12], values[13], values[14]);
  sky.lowElevationDegrees = values[15];
  sky.skyIrradiance = values[16];
  app().defineSky(sky);
}

EMSCRIPTEN_KEEPALIVE uint32_t hb_sky_upload(int bitmap, uint32_t width, uint32_t height) { return app().uploadSky(bitmap, width, height); }

EMSCRIPTEN_KEEPALIVE void hb_sky_clear() { app().clearSky(); }

EMSCRIPTEN_KEEPALIVE void hb_set_camera(float yaw, float pitch, float distance, float x, float y, float z) {
  app().setCamera(yaw, pitch, distance, x, y, z);
}

EMSCRIPTEN_KEEPALIVE uint32_t hb_walk_start(uint32_t person) { return app().startWalk(person); }

EMSCRIPTEN_KEEPALIVE void hb_walk_stop() { app().stopWalk(); }

EMSCRIPTEN_KEEPALIVE void hb_walk_input(float moveX, float moveY, float lookX, float lookY, float zoom, uint32_t flags) {
  app().walkInput(moveX, moveY, lookX, lookY, zoom, flags);
}

EMSCRIPTEN_KEEPALIVE void hb_walk_place(float x, float y, float z, float yaw) { app().placeWalker(x, y, z, yaw); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_walk_state() { return app().walkState(); }

EMSCRIPTEN_KEEPALIVE int32_t hb_person_wanted() { return app().wantedPerson(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_person_upload(uint32_t person, const uint8_t* bytes, uint32_t size) { return app().uploadPerson(person, bytes, size); }

EMSCRIPTEN_KEEPALIVE void* hb_alloc(uint32_t bytes) { return std::malloc(bytes ? bytes : 1); }

EMSCRIPTEN_KEEPALIVE void hb_free(void* pointer) { std::free(pointer); }

}

int main() { return 0; }
