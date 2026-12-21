#pragma once

#include <cstdint>
#include <functional>
#include <string>
#include <string_view>

#include <webgpu/webgpu_cpp.h>

namespace fp {

enum class DeviceState { Idle, Requesting, Ready, Failed, Lost };

enum DeviceFeature : uint32_t { FeatureBC = 1, FeatureASTC = 2, FeatureETC2 = 4, FeatureFloat32Filterable = 8 };

/** Adapter, device and the canvas surface (emdawnwebgpu: webgpu.h on top of the browser's WebGPU). */
class Device {
 public:
  void start(const char* canvasSelector, std::function<void()> onReady, std::function<void(std::string_view)> onError);
  /** Native builds: no canvas; frames render into an offscreen texture that can be read back (see readback). */
  bool startHeadless(std::function<void(std::string_view)> onError);
  const wgpu::Texture& offscreen() const { return offscreen_; }
  const wgpu::Instance& instance() const { return instance_; }
  bool configure(uint32_t width, uint32_t height);
  bool acquire(wgpu::TextureView& view);

  DeviceState state() const { return state_; }
  const wgpu::Device& device() const { return device_; }
  const wgpu::Queue& queue() const { return queue_; }
  wgpu::TextureFormat format() const { return format_; }
  uint32_t width() const { return width_; }
  uint32_t height() const { return height_; }
  uint32_t features() const { return features_; }
  uint32_t maxTexture() const { return maxTexture_; }
  bool owns(WGPUDevice handle) const { return device_ && device_.Get() == handle; }
  void fail(std::string_view message);
  void lost(std::string_view message);

 private:
  void onAdapter(wgpu::RequestAdapterStatus status, wgpu::Adapter adapter, wgpu::StringView message);
  void onDevice(wgpu::RequestDeviceStatus status, wgpu::Device device, wgpu::StringView message);

  DeviceState state_ = DeviceState::Idle;
  std::function<void()> onReady_;
  std::function<void(std::string_view)> onError_;
  const char* canvas_ = nullptr;
  wgpu::Instance instance_;
  wgpu::Adapter adapter_;
  wgpu::Device device_;
  wgpu::Queue queue_;
  wgpu::Surface surface_;
  wgpu::Texture offscreen_;
  bool headless_ = false;
  wgpu::TextureFormat format_ = wgpu::TextureFormat::Undefined;
  uint32_t width_ = 0, height_ = 0;
  uint32_t features_ = 0;
  uint32_t maxTexture_ = 8192;
};

std::string_view toStringView(wgpu::StringView text);

}
