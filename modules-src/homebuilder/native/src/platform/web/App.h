#pragma once

#include <cstdint>

#include <glm/glm.hpp>

#include "core/Ring.h"
#include "gpu/Device.h"
#include "render/TriangleRenderer.h"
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
  void onReady();

  RecordBuffer commands_;
  RecordBuffer events_;
  uint8_t* input_;
  Device device_;
  TriangleRenderer triangle_;
  Scene scene_;
  glm::vec3 background_{0.06f, 0.08f, 0.11f};
  bool spinning_ = true;
  bool rendererReady_ = false;
  uint32_t pendingWidth_ = 0;
  uint32_t pendingHeight_ = 0;
  uint32_t frameIndex_ = 0;
  double lastTimeMs_ = -1.0;
};

}
