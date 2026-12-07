#pragma once

#include <glm/glm.hpp>
#include <webgpu/webgpu_cpp.h>

namespace hb {

class Device;
class Scene;

class TriangleRenderer {
public:
  bool create(const Device& device);
  void render(const Device& device, Scene& scene, const wgpu::TextureView& target, const glm::vec3& background);

private:
  wgpu::RenderPipeline pipeline_;
  wgpu::Buffer uniforms_;
  wgpu::BindGroup bindGroup_;
};

}
