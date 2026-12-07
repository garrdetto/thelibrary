#include "platform/web/App.h"

#include <algorithm>
#include <cstdlib>
#include <cstring>

#include <emscripten/emscripten.h>

#include "core/Protocol.h"

namespace hb {

App::App() : commands_(kCommandBytes), events_(kEventBytes) {
  input_ = static_cast<uint8_t*>(std::calloc(1, kInputBlockBytes));
}

uint32_t App::init(uint32_t width, uint32_t height) {
  if (device_.state() != DeviceState::Idle) return 0;
  pendingWidth_ = width;
  pendingHeight_ = height;
  DeviceCallbacks callbacks;
  callbacks.onReady = [this] { onReady(); };
  callbacks.onError = [this](uint32_t code, std::string_view message) {
    ErrorEvent event{code};
    events_.pushWithText(static_cast<uint16_t>(EventType::Error), &event, sizeof(event), message);
  };
  callbacks.onLost = [this](std::string_view message) {
    rendererReady_ = false;
    events_.pushWithText(static_cast<uint16_t>(EventType::DeviceLost), nullptr, 0, message);
  };
  device_.start("#view", std::move(callbacks));
  return 1;
}

void App::onReady() {
  device_.configure(pendingWidth_, pendingHeight_);
  rendererReady_ = renderer_.create(device_, scene_);
  if (!rendererReady_) {
    ErrorEvent event{static_cast<uint32_t>(ErrorCode::Internal)};
    events_.pushWithText(static_cast<uint16_t>(EventType::Error), &event, sizeof(event), "Could not build the render pipelines.");
    return;
  }
  renderer_.setQuality(device_, quality_);
  ReadyEvent ready{device_.features(), device_.maxTextureDimension2D()};
  events_.push(static_cast<uint16_t>(EventType::Ready), &ready, sizeof(ready));
}

void App::resize(uint32_t width, uint32_t height) {
  pendingWidth_ = width;
  pendingHeight_ = height;
  if (device_.state() == DeviceState::Ready) device_.configure(width, height);
}

void App::applyCommands() {
  commands_.drain([this](const RecordView& record) {
    switch (static_cast<CommandType>(record.type)) {
      case CommandType::SetQuality: {
        if (record.size < sizeof(SetQualityCommand)) return;
        SetQualityCommand command;
        std::memcpy(&command, record.payload, sizeof(command));
        quality_ = static_cast<Quality>(std::min<uint32_t>(command.quality, 2));
        if (rendererReady_) renderer_.setQuality(device_, quality_);
        break;
      }
      case CommandType::SetExposure: {
        if (record.size < sizeof(SetExposureCommand)) return;
        SetExposureCommand command;
        std::memcpy(&command, record.payload, sizeof(command));
        renderer_.setExposure(std::clamp(command.ev, -6.0f, 6.0f));
        break;
      }
      case CommandType::SetSun: {
        if (record.size < sizeof(SetSunCommand)) return;
        SetSunCommand command;
        std::memcpy(&command, record.payload, sizeof(command));
        scene_.sun().azimuth = command.azimuthRadians;
        scene_.sun().elevation = std::clamp(command.elevationRadians, -0.1f, 1.55f);
        break;
      }
    }
  });
}

void App::applyInput() {
  InputBlock input;
  std::memcpy(&input, input_, sizeof(input));
  OrbitCamera& camera = scene_.camera();
  if (input.orbitX != 0.0f || input.orbitY != 0.0f) camera.orbit(input.orbitX, input.orbitY);
  if (input.panX != 0.0f || input.panY != 0.0f) camera.pan(input.panX, input.panY);
  if (input.zoom != 0.0f) camera.zoom(input.zoom);
  std::memset(input_, 0, sizeof(InputBlock));
}

void App::frame(double timeMs) {
  const double started = emscripten_get_now();
  applyCommands();
  applyInput();
  if (!rendererReady_ || device_.state() != DeviceState::Ready) return;
  wgpu::TextureView target;
  if (!device_.acquire(target)) return;
  const RenderStats stats = renderer_.render(device_, scene_, target);
  device_.present();

  FrameStatsEvent event{frameIndex_++, device_.width(), device_.height(), static_cast<float>(emscripten_get_now() - started),
    stats.draws, stats.triangles};
  events_.push(static_cast<uint16_t>(EventType::FrameStats), &event, sizeof(event));
}

}
