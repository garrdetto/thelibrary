#pragma once

#include <cstdint>

#include "core/Ring.h"
#include "gpu/Device.h"
#include "render/Renderer.h"
#include "scene/Scene.h"

namespace hb {

class App {
public:
  App();
  uint32_t init(uint32_t width, uint32_t height);
  void resize(uint32_t width, uint32_t height);
  void frame(double timeMs);

  RecordBuffer& commands() { return commands_; }
  RecordBuffer& events() { return events_; }
  uint8_t* inputBlock() { return input_; }

private:
  void applyCommands();
  void applyInput();
  void onReady();

  RecordBuffer commands_;
  RecordBuffer events_;
  uint8_t* input_;
  Device device_;
  Renderer renderer_;
  Scene scene_;
  Quality quality_ = Quality::High;
  bool rendererReady_ = false;
  uint32_t pendingWidth_ = 0;
  uint32_t pendingHeight_ = 0;
  uint32_t frameIndex_ = 0;
};

}
