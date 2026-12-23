#pragma once

#include <array>
#include <cstdint>
#include <vector>

#include <glm/glm.hpp>
#include <webgpu/webgpu_cpp.h>

#include "light/ProbeGrid.h"

namespace hb {

class Scene;

/** Keeps the light inside the building in step with the scene, a few milliseconds a frame, and on the graphics card. */
class IndoorLight {
public:
  struct Uniforms {
    /** First point; w 1 once there is light to use. */
    glm::vec4 origin{0.0f};
    /** Spacing; w how much brighter rooms are drawn than they are. */
    glm::vec4 cell{1.0f};
    /** Points each way; w the mean light in every room. */
    glm::vec4 size{1.0f};
    /** The room map's corner, square size, and the height one step of its ceilings stands for. */
    glm::vec4 rooms{0.0f};
    glm::vec4 floors{0.0f};
  };

  void create(const wgpu::Device& device);
  /** Works up to `milliseconds` (0: until done). True when the textures were made anew and groups must be bound again. */
  bool update(const wgpu::Device& device, const Scene& scene, const light::Daylight& daylight, double milliseconds);

  const light::ProbeGrid& grid() const { return grid_; }
  bool ready() const { return ready_; }
  Uniforms uniforms(float gain) const;
  const wgpu::TextureView& roomView() const { return roomView_; }
  const wgpu::TextureView& probeView(uint32_t colour) const { return probeViews_[colour]; }
  const wgpu::TextureView& probeRoomView() const { return probeRoomView_; }

private:
  void upload(const wgpu::Device& device);

  light::ProbeGrid grid_;
  uint64_t version_ = 0;
  light::Daylight daylight_;
  bool started_ = false;
  bool ready_ = false;
  /** What the textures hold: the grid itself starts over while the last result stays in use. */
  Uniforms uniforms_;
  wgpu::Texture rooms_;
  wgpu::TextureView roomView_;
  std::array<wgpu::Texture, 3> probes_;
  std::array<wgpu::TextureView, 3> probeViews_;
  wgpu::Texture probeRooms_;
  wgpu::TextureView probeRoomView_;
};

}
