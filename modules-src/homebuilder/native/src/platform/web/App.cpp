#include "platform/web/App.h"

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
  rendererReady_ = triangle_.create(device_);
  if (!rendererReady_) {
    ErrorEvent event{static_cast<uint32_t>(ErrorCode::Internal)};
    events_.pushWithText(static_cast<uint16_t>(EventType::Error), &event, sizeof(event), "Could not build the render pipeline.");
    return;
  }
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
      case CommandType::SetBackground: {
        if (record.size < sizeof(SetBackgroundCommand)) return;
        SetBackgroundCommand command;
        std::memcpy(&command, record.payload, sizeof(command));
        background_ = glm::clamp(glm::vec3(command.r, command.g, command.b), glm::vec3(0.0f), glm::vec3(1.0f));
        break;
      }
      case CommandType::SetSpin: {
        if (record.size < sizeof(SetSpinCommand)) return;
        SetSpinCommand command;
        std::memcpy(&command, record.payload, sizeof(command));
        spinning_ = command.on != 0;
        break;
      }
    }
  });
}

void App::frame(double timeMs) {
  const double started = emscripten_get_now();
  applyCommands();
  const float seconds = lastTimeMs_ < 0.0 ? 0.0f : static_cast<float>((timeMs - lastTimeMs_) / 1000.0);
  lastTimeMs_ = timeMs;
  scene_.update(seconds > 0.1f ? 0.1f : seconds, spinning_);

  if (!rendererReady_ || device_.state() != DeviceState::Ready) return;
  wgpu::TextureView target;
  if (!device_.acquire(target)) return;
  triangle_.render(device_, scene_, target, background_);
  device_.present();

  FrameStatsEvent stats{frameIndex_++, device_.width(), device_.height(), static_cast<float>(emscripten_get_now() - started)};
  events_.push(static_cast<uint16_t>(EventType::FrameStats), &stats, sizeof(stats));
}

}
