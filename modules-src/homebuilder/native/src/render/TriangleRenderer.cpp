#include "render/TriangleRenderer.h"

#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/type_ptr.hpp>

#include "Shaders.inc"
#include "gpu/Device.h"
#include "scene/Scene.h"

namespace hb {

namespace {

struct FrameUniforms {
  float transform[16];
  float tint[4];
};

static_assert(sizeof(FrameUniforms) == 80);

}

bool TriangleRenderer::create(const Device& device) {
  const wgpu::Device& gpu = device.device();

  wgpu::ShaderSourceWGSL source{};
  source.code = shaders::k_triangle;
  wgpu::ShaderModuleDescriptor moduleDescriptor{};
  moduleDescriptor.nextInChain = &source;
  moduleDescriptor.label = "triangle";
  wgpu::ShaderModule module = gpu.CreateShaderModule(&moduleDescriptor);

  wgpu::ColorTargetState colorTarget{};
  colorTarget.format = device.format();

  wgpu::FragmentState fragment{};
  fragment.module = module;
  fragment.entryPoint = "fs_main";
  fragment.targetCount = 1;
  fragment.targets = &colorTarget;

  wgpu::RenderPipelineDescriptor pipelineDescriptor{};
  pipelineDescriptor.label = "triangle";
  pipelineDescriptor.vertex.module = module;
  pipelineDescriptor.vertex.entryPoint = "vs_main";
  pipelineDescriptor.fragment = &fragment;
  pipelineDescriptor.primitive.topology = wgpu::PrimitiveTopology::TriangleList;
  pipeline_ = gpu.CreateRenderPipeline(&pipelineDescriptor);

  wgpu::BufferDescriptor bufferDescriptor{};
  bufferDescriptor.label = "frame uniforms";
  bufferDescriptor.size = sizeof(FrameUniforms);
  bufferDescriptor.usage = wgpu::BufferUsage::Uniform | wgpu::BufferUsage::CopyDst;
  uniforms_ = gpu.CreateBuffer(&bufferDescriptor);

  wgpu::BindGroupEntry entry{};
  entry.binding = 0;
  entry.buffer = uniforms_;
  entry.size = sizeof(FrameUniforms);
  wgpu::BindGroupDescriptor bindGroupDescriptor{};
  bindGroupDescriptor.layout = pipeline_.GetBindGroupLayout(0);
  bindGroupDescriptor.entryCount = 1;
  bindGroupDescriptor.entries = &entry;
  bindGroup_ = gpu.CreateBindGroup(&bindGroupDescriptor);

  return pipeline_ && uniforms_ && bindGroup_;
}

void TriangleRenderer::render(const Device& device, Scene& scene, const wgpu::TextureView& target, const glm::vec3& background) {
  const auto& transform = scene.registry().get<Transform2D>(scene.hero());
  const auto& tint = scene.registry().get<Tint>(scene.hero());

  const float aspect = device.height() ? static_cast<float>(device.width()) / static_cast<float>(device.height()) : 1.0f;
  glm::mat4 matrix(1.0f);
  matrix = glm::scale(matrix, glm::vec3(aspect > 1.0f ? 1.0f / aspect : 1.0f, aspect < 1.0f ? aspect : 1.0f, 1.0f));
  matrix = glm::translate(matrix, glm::vec3(transform.position, 0.0f));
  matrix = glm::rotate(matrix, transform.angle, glm::vec3(0.0f, 0.0f, 1.0f));
  matrix = glm::scale(matrix, glm::vec3(transform.scale));

  FrameUniforms uniforms{};
  const float* source = glm::value_ptr(matrix);
  for (int i = 0; i < 16; ++i) uniforms.transform[i] = source[i];
  for (int i = 0; i < 4; ++i) uniforms.tint[i] = tint.color[i];
  device.queue().WriteBuffer(uniforms_, 0, &uniforms, sizeof(uniforms));

  wgpu::RenderPassColorAttachment color{};
  color.view = target;
  color.loadOp = wgpu::LoadOp::Clear;
  color.storeOp = wgpu::StoreOp::Store;
  color.clearValue = {background.r, background.g, background.b, 1.0};

  wgpu::RenderPassDescriptor passDescriptor{};
  passDescriptor.colorAttachmentCount = 1;
  passDescriptor.colorAttachments = &color;

  wgpu::CommandEncoder encoder = device.device().CreateCommandEncoder();
  wgpu::RenderPassEncoder pass = encoder.BeginRenderPass(&passDescriptor);
  pass.SetPipeline(pipeline_);
  pass.SetBindGroup(0, bindGroup_);
  pass.Draw(3);
  pass.End();
  wgpu::CommandBuffer commands = encoder.Finish();
  device.queue().Submit(1, &commands);
}

}
