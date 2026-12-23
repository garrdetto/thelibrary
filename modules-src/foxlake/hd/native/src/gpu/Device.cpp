#include "gpu/Device.h"

#include <cstring>
#include <vector>

namespace fp {

namespace {
Device* g_device = nullptr;
}

std::string_view toStringView(wgpu::StringView text) {
  if (!text.data) return {};
  if (text.length == WGPU_STRLEN) return std::string_view(text.data, std::strlen(text.data));
  return std::string_view(text.data, text.length);
}

void Device::start(const char* canvasSelector, std::function<void()> onReady, std::function<void(std::string_view)> onError) {
  g_device = this;
  canvas_ = canvasSelector;
  onReady_ = std::move(onReady);
  onError_ = std::move(onError);
  state_ = DeviceState::Requesting;
  instance_ = wgpu::CreateInstance(nullptr);
  if (!instance_) { fail("WebGPU is not available in this browser."); return; }
  wgpu::RequestAdapterOptions options{};
  options.powerPreference = wgpu::PowerPreference::HighPerformance;
  instance_.RequestAdapter(&options, wgpu::CallbackMode::AllowSpontaneous,
    [](wgpu::RequestAdapterStatus status, wgpu::Adapter adapter, wgpu::StringView message) {
      if (g_device) g_device->onAdapter(status, std::move(adapter), message);
    });
}

void Device::onAdapter(wgpu::RequestAdapterStatus status, wgpu::Adapter adapter, wgpu::StringView message) {
  if (status != wgpu::RequestAdapterStatus::Success || !adapter) { fail(toStringView(message)); return; }
  adapter_ = std::move(adapter);
  std::vector<wgpu::FeatureName> required;
  const std::pair<wgpu::FeatureName, uint32_t> optional[] = {
    {wgpu::FeatureName::TextureCompressionBC, FeatureBC},
    {wgpu::FeatureName::TextureCompressionASTC, FeatureASTC},
    {wgpu::FeatureName::TextureCompressionETC2, FeatureETC2},
    {wgpu::FeatureName::Float32Filterable, FeatureFloat32Filterable},
  };
  for (const auto& [name, bit] : optional)
    if (adapter_.HasFeature(name)) { required.push_back(name); features_ |= bit; }
  wgpu::Limits limits{};
  adapter_.GetLimits(&limits);
  maxTexture_ = limits.maxTextureDimension2D;
  wgpu::DeviceDescriptor descriptor{};
  descriptor.label = "lifesim-hd";
  descriptor.requiredFeatureCount = required.size();
  descriptor.requiredFeatures = required.data();
  descriptor.requiredLimits = &limits;
  const wgpu::CallbackMode mode = headless_ ? wgpu::CallbackMode::AllowProcessEvents : wgpu::CallbackMode::AllowSpontaneous;
  descriptor.SetUncapturedErrorCallback([](const wgpu::Device& device, wgpu::ErrorType, wgpu::StringView text) {
    if (g_device && g_device->owns(device.Get()) && g_device->onError_) g_device->onError_(toStringView(text));
  });
  descriptor.SetDeviceLostCallback(mode, [](const wgpu::Device& device, wgpu::DeviceLostReason reason, wgpu::StringView text) {
    if (!g_device || !g_device->owns(device.Get()) || reason == wgpu::DeviceLostReason::Destroyed) return;
    g_device->lost(toStringView(text));
  });
  adapter_.RequestDevice(&descriptor, mode,
    [](wgpu::RequestDeviceStatus status, wgpu::Device device, wgpu::StringView text) {
      if (g_device) g_device->onDevice(status, std::move(device), text);
    });
}

bool Device::startHeadless(std::function<void(std::string_view)> onError) {
  g_device = this;
  headless_ = true;
  onError_ = std::move(onError);
  state_ = DeviceState::Requesting;
  instance_ = wgpu::CreateInstance(nullptr);
  if (!instance_) { fail("No WebGPU implementation."); return false; }
  wgpu::RequestAdapterOptions options{};
  options.powerPreference = wgpu::PowerPreference::HighPerformance;
  instance_.RequestAdapter(&options, wgpu::CallbackMode::AllowProcessEvents,
    [](wgpu::RequestAdapterStatus status, wgpu::Adapter adapter, wgpu::StringView message) {
      if (g_device) g_device->onAdapter(status, std::move(adapter), message);
    });
  for (int i = 0; i < 1000 && state_ == DeviceState::Requesting; ++i) instance_.ProcessEvents();
  return state_ == DeviceState::Ready;
}

void Device::onDevice(wgpu::RequestDeviceStatus status, wgpu::Device device, wgpu::StringView message) {
  if (status != wgpu::RequestDeviceStatus::Success || !device) { fail(toStringView(message)); return; }
  device_ = std::move(device);
  queue_ = device_.GetQueue();
  if (headless_) {
    format_ = wgpu::TextureFormat::RGBA8Unorm;
    state_ = DeviceState::Ready;
    return;
  }
#ifdef __EMSCRIPTEN__
  wgpu::EmscriptenSurfaceSourceCanvasHTMLSelector canvas{};
  canvas.selector = canvas_;
  wgpu::SurfaceDescriptor surfaceDescriptor{};
  surfaceDescriptor.nextInChain = &canvas;
  surface_ = instance_.CreateSurface(&surfaceDescriptor);
  if (!surface_) { fail("Could not attach WebGPU to the page's canvas."); return; }
  wgpu::SurfaceCapabilities caps{};
  surface_.GetCapabilities(adapter_, &caps);
  if (caps.formatCount == 0) { fail("The canvas offers no WebGPU formats."); return; }
  format_ = caps.formats[0];
  state_ = DeviceState::Ready;
  if (onReady_) onReady_();
#endif
}

bool Device::configure(uint32_t width, uint32_t height) {
  if (state_ != DeviceState::Ready || width == 0 || height == 0) return false;
  width = std::min(width, maxTexture_);
  height = std::min(height, maxTexture_);
  if (width == width_ && height == height_) return true;
  if (headless_) {
    wgpu::TextureDescriptor d{};
    d.label = "offscreen";
    d.size = {width, height, 1};
    d.format = format_;
    d.usage = wgpu::TextureUsage::RenderAttachment | wgpu::TextureUsage::CopySrc;
    offscreen_ = device_.CreateTexture(&d);
    width_ = width;
    height_ = height;
    return true;
  }
  wgpu::SurfaceConfiguration config{};
  config.device = device_;
  config.format = format_;
  config.usage = wgpu::TextureUsage::RenderAttachment;
  config.width = width;
  config.height = height;
  config.alphaMode = wgpu::CompositeAlphaMode::Opaque;
  config.presentMode = wgpu::PresentMode::Fifo;
  surface_.Configure(&config);
  width_ = width;
  height_ = height;
  return true;
}

bool Device::acquire(wgpu::TextureView& view) {
  if (state_ != DeviceState::Ready || width_ == 0) return false;
  if (headless_) {
    view = offscreen_.CreateView();
    return true;
  }
  wgpu::SurfaceTexture texture{};
  surface_.GetCurrentTexture(&texture);
  if (texture.status != wgpu::SurfaceGetCurrentTextureStatus::SuccessOptimal && texture.status != wgpu::SurfaceGetCurrentTextureStatus::SuccessSuboptimal) {
    const uint32_t w = width_, h = height_;
    width_ = height_ = 0;
    configure(w, h);
    return false;
  }
  view = texture.texture.CreateView();
  return bool(view);
}

void Device::fail(std::string_view message) {
  state_ = DeviceState::Failed;
  if (onError_) onError_(message.empty() ? std::string_view("WebGPU could not start.") : message);
}

void Device::lost(std::string_view message) {
  state_ = DeviceState::Lost;
  if (onError_) onError_(message.empty() ? std::string_view("The graphics device was lost.") : message);
}

}
