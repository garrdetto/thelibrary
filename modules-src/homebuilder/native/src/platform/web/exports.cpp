#include <cstdint>

#include <emscripten/emscripten.h>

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

}

int main() { return 0; }
