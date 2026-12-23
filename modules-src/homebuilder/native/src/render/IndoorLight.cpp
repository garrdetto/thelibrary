#include "render/IndoorLight.h"

#include <glm/gtc/packing.hpp>

#include "doc/Document.h"
#include "scene/Scene.h"

namespace hb {

namespace {

/** What a room without windows or lamps gets, in the units of Renderer's kRoomLight. */
constexpr float kLeastRoomLight = 0.12f;

wgpu::Texture makeTexture(const wgpu::Device& device, const char* label, wgpu::TextureDimension dimension, wgpu::Extent3D size, wgpu::TextureFormat format,
  uint32_t texelBytes, const void* data) {
  wgpu::TextureDescriptor descriptor{};
  descriptor.label = label;
  descriptor.dimension = dimension;
  descriptor.size = size;
  descriptor.format = format;
  descriptor.usage = wgpu::TextureUsage::TextureBinding | wgpu::TextureUsage::CopyDst;
  wgpu::Texture texture = device.CreateTexture(&descriptor);
  wgpu::TexelCopyTextureInfo destination{};
  destination.texture = texture;
  wgpu::TexelCopyBufferLayout layout{};
  layout.bytesPerRow = size.width * texelBytes;
  layout.rowsPerImage = size.height;
  device.GetQueue().WriteTexture(&destination, data, static_cast<size_t>(size.width) * size.height * size.depthOrArrayLayers * texelBytes, &layout, &size);
  return texture;
}

}

void IndoorLight::create(const wgpu::Device& device) {
  grid_ = light::ProbeGrid{};
  started_ = false;
  ready_ = false;
  uniforms_ = Uniforms{};
  upload(device);
}

void IndoorLight::upload(const wgpu::Device& device) {
  const light::RoomMap& map = grid_.map();
  const std::vector<uint8_t> none(light::RoomMap::kLayers * 2, 0);
  const bool mapped = !map.texels.empty() && !grid_.empty();
  rooms_ = makeTexture(device, "rooms", wgpu::TextureDimension::e2D, {mapped ? map.width : 1, mapped ? map.height : 1, light::RoomMap::kLayers},
    wgpu::TextureFormat::RG8Uint, 2, mapped ? map.texels.data() : none.data());
  wgpu::TextureViewDescriptor view{};
  view.dimension = wgpu::TextureViewDimension::e2DArray;
  roomView_ = rooms_.CreateView(&view);

  const glm::ivec3 size = mapped ? grid_.size() : glm::ivec3(1);
  const wgpu::Extent3D extent{static_cast<uint32_t>(size.x), static_cast<uint32_t>(size.y), static_cast<uint32_t>(size.z)};
  const size_t count = static_cast<size_t>(size.x) * size.y * size.z;
  std::vector<uint64_t> texels(count, 0);
  // Eyes take the colour of a room's light as white, most of the way: warm floors and green lawns tint it only a little.
  glm::vec3 mean(0.0f);
  if (mapped) {
    for (const light::Probe& probe : grid_.probes()) mean += probe.mean();
  }
  const float grey = glm::dot(mean, glm::vec3(0.2126f, 0.7152f, 0.0722f));
  const glm::vec3 balance = grey > 1e-6f ? glm::pow(glm::vec3(grey) / glm::max(mean, glm::vec3(grey * 0.2f)), glm::vec3(0.8f)) : glm::vec3(1.0f);
  for (uint32_t colour = 0; colour < 3; ++colour) {
    if (mapped) {
      for (size_t i = 0; i < count; ++i) {
        const light::Probe& probe = grid_.probes()[i];
        texels[i] = glm::packHalf4x16((colour == 0 ? probe.r : colour == 1 ? probe.g : probe.b) * balance[static_cast<int>(colour)]);
      }
    }
    probes_[colour] = makeTexture(device, "indoor light", wgpu::TextureDimension::e3D, extent, wgpu::TextureFormat::RGBA16Float, 8, texels.data());
    probeViews_[colour] = probes_[colour].CreateView();
  }
  const uint8_t zero = 0;
  probeRooms_ = makeTexture(device, "indoor light rooms", wgpu::TextureDimension::e3D, extent, wgpu::TextureFormat::R8Uint, 1, mapped ? grid_.probeRooms().data() : &zero);
  probeRoomView_ = probeRooms_.CreateView();

  ready_ = mapped;
  uniforms_.origin = glm::vec4(grid_.origin(), mapped ? 1.0f : 0.0f);
  uniforms_.cell = glm::vec4(grid_.cell(), 1.0f);
  uniforms_.size = glm::vec4(glm::vec3(size), grid_.average());
  uniforms_.rooms = glm::vec4(map.min, map.texel, light::RoomMap::kHeightStep);
  uniforms_.floors = glm::vec4(map.floors[0], map.floors[1], map.floors[2], map.floors[3]);
}

bool IndoorLight::update(const wgpu::Device& device, const Scene& scene, const light::Daylight& daylight, double milliseconds) {
  if (!started_ || version_ != scene.lightVersion() || !(daylight_ == daylight)) {
    started_ = true;
    version_ = scene.lightVersion();
    daylight_ = daylight;
    std::vector<glm::vec3> albedo;
    for (uint32_t i = 0; i < doc::finishCount(); ++i) albedo.push_back(scene.finishColour(i));
    std::vector<light::RoomLamp> lamps;
    for (const arch::Lamp& lamp : scene.itemLamps()) lamps.push_back({lamp.position, lamp.colour * lamp.intensity, lamp.range});
    for (const arch::Lamp& lamp : scene.arch().lamps) lamps.push_back({lamp.position, lamp.colour * lamp.intensity, lamp.range});
    const bool had = ready_;
    grid_.begin(scene.arch(), albedo, doc::defaultFinish("glass-clear"), daylight, lamps, kLeastRoomLight);
    if (!grid_.busy()) {
      if (had) upload(device);
      return had;
    }
  }
  if (!grid_.busy() || !grid_.step(milliseconds)) return false;
  upload(device);
  return true;
}

IndoorLight::Uniforms IndoorLight::uniforms(float gain) const {
  Uniforms out = uniforms_;
  out.cell.w = gain;
  return out;
}

}
