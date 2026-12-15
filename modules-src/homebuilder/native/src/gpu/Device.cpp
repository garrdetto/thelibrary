#include "gpu/Device.h"

#include <cstring>
#include <vector>

#include "core/Protocol.h"

namespace hb {

namespace {

Device* g_device = nullptr;

struct OptionalFeature {
  wgpu::FeatureName name;
  uint32_t bit;
};

constexpr OptionalFeature kOptionalFeatures[] = {
  {wgpu::FeatureName::TextureCompressionBC, FeatureBC},
  {wgpu::FeatureName::TextureCompressionASTC, FeatureASTC},
  {wgpu::FeatureName::TextureCompressionETC2, FeatureETC2},
  {wgpu::FeatureName::TimestampQuery, FeatureTimestamp},
  {wgpu::FeatureName::Float32Filterable, FeatureFloat32Filterable},
  {wgpu::FeatureName::RG11B10UfloatRenderable, FeatureRG11B10Renderable},
};

}

std::string_view toStringView(wgpu::StringView text) {
  if (!text.data) return {};
  if (text.length == WGPU_STRLEN) return std::string_view(text.data, std::strlen(text.data));
  return std::string_view(text.data, text.length);
}

Device::~Device() {
  if (g_device == this) g_device = nullptr;
}

void Device::reset() {
  if (surface_) surface_.Unconfigure();
  surface_ = nullptr;
  queue_ = nullptr;
  device_ = nullptr;
  adapter_ = nullptr;
  instance_ = nullptr;
  state_ = DeviceState::Idle;
  format_ = wgpu::TextureFormat::Undefined;
  width_ = height_ = 0;
  features_ = 0;
  maxTexture2D_ = 0;
  simulatedLoss_ = false;
}

void Device::simulateLoss() {
  if (state_ != DeviceState::Ready || !device_) return;
  simulatedLoss_ = true;
  device_.Destroy();
}

void Device::start(const char* canvasSelector, DeviceCallbacks callbacks) {
  g_device = this;
  canvasSelector_ = canvasSelector;
  callbacks_ = std::move(callbacks);
  state_ = DeviceState::Requesting;

  instance_ = wgpu::CreateInstance(nullptr);
  if (!instance_) {
    reportError(static_cast<uint32_t>(ErrorCode::NoAdapter), "WebGPU is not available in this browser.");
    return;
  }

  wgpu::RequestAdapterOptions options{};
  options.powerPreference = wgpu::PowerPreference::HighPerformance;
  instance_.RequestAdapter(&options, wgpu::CallbackMode::AllowSpontaneous,
    [](wgpu::RequestAdapterStatus status, wgpu::Adapter adapter, wgpu::StringView message) {
      if (g_device) g_device->onAdapter(status, std::move(adapter), message);
    });
}

void Device::onAdapter(wgpu::RequestAdapterStatus status, wgpu::Adapter adapter, wgpu::StringView message) {
  if (state_ != DeviceState::Requesting) return;
  if (status != wgpu::RequestAdapterStatus::Success || !adapter) {
    reportError(static_cast<uint32_t>(ErrorCode::NoAdapter), toStringView(message));
    return;
  }
  adapter_ = std::move(adapter);

  std::vector<wgpu::FeatureName> required;
  for (const OptionalFeature& feature : kOptionalFeatures) {
    if (adapter_.HasFeature(feature.name)) {
      required.push_back(feature.name);
      features_ |= feature.bit;
    }
  }

  wgpu::Limits limits{};
  adapter_.GetLimits(&limits);
  maxTexture2D_ = limits.maxTextureDimension2D;

  wgpu::DeviceDescriptor descriptor{};
  descriptor.label = "homebuilder";
  descriptor.requiredFeatureCount = required.size();
  descriptor.requiredFeatures = required.data();
  descriptor.requiredLimits = &limits;
  descriptor.SetUncapturedErrorCallback(
    [](const wgpu::Device& device, wgpu::ErrorType type, wgpu::StringView text) {
      if (!g_device || !g_device->owns(device.Get())) return;
      const ErrorCode code = type == wgpu::ErrorType::OutOfMemory ? ErrorCode::OutOfMemory
        : type == wgpu::ErrorType::Validation ? ErrorCode::Validation : ErrorCode::Internal;
      g_device->reportError(static_cast<uint32_t>(code), toStringView(text));
    });
  descriptor.SetDeviceLostCallback(wgpu::CallbackMode::AllowSpontaneous,
    [](const wgpu::Device& device, wgpu::DeviceLostReason reason, wgpu::StringView text) {
      if (!g_device || !g_device->owns(device.Get())) return;
      if (reason == wgpu::DeviceLostReason::Destroyed && !g_device->simulatedLoss_) return;
      g_device->reportLost(g_device->simulatedLoss_ ? std::string_view("Simulated device loss (test).") : toStringView(text));
    });

  adapter_.RequestDevice(&descriptor, wgpu::CallbackMode::AllowSpontaneous,
    [](wgpu::RequestDeviceStatus status, wgpu::Device device, wgpu::StringView text) {
      if (g_device) g_device->onDevice(status, std::move(device), text);
    });
}

void Device::onDevice(wgpu::RequestDeviceStatus status, wgpu::Device device, wgpu::StringView message) {
  if (state_ != DeviceState::Requesting) return;
  if (status != wgpu::RequestDeviceStatus::Success || !device) {
    reportError(static_cast<uint32_t>(ErrorCode::NoDevice), toStringView(message));
    return;
  }
  device_ = std::move(device);
  queue_ = device_.GetQueue();

  wgpu::EmscriptenSurfaceSourceCanvasHTMLSelector canvas{};
  canvas.selector = canvasSelector_;
  wgpu::SurfaceDescriptor surfaceDescriptor{};
  surfaceDescriptor.nextInChain = &canvas;
  surface_ = instance_.CreateSurface(&surfaceDescriptor);
  if (!surface_) {
    reportError(static_cast<uint32_t>(ErrorCode::Surface), "Could not attach WebGPU to the page's canvas.");
    return;
  }

  wgpu::SurfaceCapabilities capabilities{};
  surface_.GetCapabilities(adapter_, &capabilities);
  if (capabilities.formatCount == 0) {
    reportError(static_cast<uint32_t>(ErrorCode::Surface), "The canvas offers no WebGPU formats.");
    return;
  }
  format_ = capabilities.formats[0];

  state_ = DeviceState::Ready;
  if (callbacks_.onReady) callbacks_.onReady();
}

bool Device::configure(uint32_t width, uint32_t height) {
  if (state_ != DeviceState::Ready || width == 0 || height == 0) return false;
  if (maxTexture2D_) {
    if (width > maxTexture2D_) width = maxTexture2D_;
    if (height > maxTexture2D_) height = maxTexture2D_;
  }
  if (width == width_ && height == height_) return true;
  wgpu::SurfaceConfiguration configuration{};
  configuration.device = device_;
  configuration.format = format_;
  configuration.usage = wgpu::TextureUsage::RenderAttachment;
  configuration.width = width;
  configuration.height = height;
  configuration.alphaMode = wgpu::CompositeAlphaMode::Opaque;
  configuration.presentMode = wgpu::PresentMode::Fifo;
  surface_.Configure(&configuration);
  width_ = width;
  height_ = height;
  return true;
}

bool Device::acquire(wgpu::TextureView& view) {
  if (state_ != DeviceState::Ready || width_ == 0) return false;
  wgpu::SurfaceTexture surfaceTexture{};
  surface_.GetCurrentTexture(&surfaceTexture);
  if (surfaceTexture.status != wgpu::SurfaceGetCurrentTextureStatus::SuccessOptimal &&
      surfaceTexture.status != wgpu::SurfaceGetCurrentTextureStatus::SuccessSuboptimal) {
    const uint32_t width = width_;
    const uint32_t height = height_;
    width_ = height_ = 0;
    configure(width, height);
    return false;
  }
  view = surfaceTexture.texture.CreateView();
  return static_cast<bool>(view);
}

void Device::present() {}

void Device::reportError(uint32_t code, std::string_view message) {
  if (code == static_cast<uint32_t>(ErrorCode::NoAdapter) || code == static_cast<uint32_t>(ErrorCode::NoDevice) ||
      code == static_cast<uint32_t>(ErrorCode::Surface)) {
    state_ = DeviceState::Failed;
  }
  if (callbacks_.onError) callbacks_.onError(code, message);
}

void Device::reportLost(std::string_view message) {
  state_ = DeviceState::Lost;
  if (callbacks_.onLost) callbacks_.onLost(message);
}

}
