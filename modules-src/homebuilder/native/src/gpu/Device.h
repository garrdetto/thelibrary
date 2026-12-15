#pragma once

#include <cstdint>
#include <functional>
#include <string_view>

#include <webgpu/webgpu_cpp.h>

namespace hb {

enum class DeviceState { Idle, Requesting, Ready, Failed, Lost };

struct DeviceCallbacks {
  std::function<void()> onReady;
  std::function<void(uint32_t code, std::string_view message)> onError;
  std::function<void(std::string_view message)> onLost;
};

class Device {
public:
  Device() = default;
  ~Device();
  Device(const Device&) = delete;
  Device& operator=(const Device&) = delete;

  void start(const char* canvasSelector, DeviceCallbacks callbacks);
  void reset();
  void simulateLoss();
  bool owns(WGPUDevice handle) const { return device_ && device_.Get() == handle; }
  bool configure(uint32_t width, uint32_t height);
  bool acquire(wgpu::TextureView& view);
  void present();

  DeviceState state() const { return state_; }
  const wgpu::Device& device() const { return device_; }
  const wgpu::Queue& queue() const { return queue_; }
  wgpu::TextureFormat format() const { return format_; }
  uint32_t width() const { return width_; }
  uint32_t height() const { return height_; }
  uint32_t features() const { return features_; }
  uint32_t maxTextureDimension2D() const { return maxTexture2D_; }

  void reportError(uint32_t code, std::string_view message);
  void reportLost(std::string_view message);

private:
  void onAdapter(wgpu::RequestAdapterStatus status, wgpu::Adapter adapter, wgpu::StringView message);
  void onDevice(wgpu::RequestDeviceStatus status, wgpu::Device device, wgpu::StringView message);

  DeviceState state_ = DeviceState::Idle;
  DeviceCallbacks callbacks_;
  const char* canvasSelector_ = nullptr;
  wgpu::Instance instance_;
  wgpu::Adapter adapter_;
  wgpu::Device device_;
  wgpu::Queue queue_;
  wgpu::Surface surface_;
  wgpu::TextureFormat format_ = wgpu::TextureFormat::Undefined;
  uint32_t width_ = 0;
  uint32_t height_ = 0;
  uint32_t features_ = 0;
  uint32_t maxTexture2D_ = 0;
  bool simulatedLoss_ = false;
};

std::string_view toStringView(wgpu::StringView text);

}
