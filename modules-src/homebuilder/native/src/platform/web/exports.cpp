#include <cstdint>
#include <cstdlib>

#include <emscripten/emscripten.h>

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

EMSCRIPTEN_KEEPALIVE const float* hb_room_data() { return app().roomData(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_doc_serialize() { return app().serialize(); }

EMSCRIPTEN_KEEPALIVE const char* hb_doc_text() { return app().documentText(); }

EMSCRIPTEN_KEEPALIVE uint32_t hb_doc_load(const char* text, uint32_t length) { return app().load(text, length); }

EMSCRIPTEN_KEEPALIVE void hb_doc_new(float width, float depth) { app().newDocument(width, depth); }

EMSCRIPTEN_KEEPALIVE void hb_doc_set_name(const char* text, uint32_t length) { app().setName(text, length); }

EMSCRIPTEN_KEEPALIVE const char* hb_message() { return app().message(); }

EMSCRIPTEN_KEEPALIVE void hb_capture_release() { app().releaseCapture(); }

EMSCRIPTEN_KEEPALIVE void hb_debug_lose_device() { app().simulateDeviceLoss(); }

EMSCRIPTEN_KEEPALIVE void* hb_alloc(uint32_t bytes) { return std::malloc(bytes ? bytes : 1); }

EMSCRIPTEN_KEEPALIVE void hb_free(void* pointer) { std::free(pointer); }

}

int main() { return 0; }
