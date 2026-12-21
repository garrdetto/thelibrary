// Native (desktop) build of the HD renderer: the same engine on wgpu-native or Dawn instead of the browser, rendering
// offscreen. It streams the town around a camera, renders a frame and writes it as a PNG, so the renderer can be
// checked without a browser:
//   lifesim_headless <montello.flm> <out.png> [x y z yaw pitch] [--hour H] [--quality low|high|ultra] [--size WxH]
//                      [--textures DIR] [--models DIR]
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <fstream>
#include <string>
#include <vector>

#include "asset/Glb.h"
#include "platform/native/Png.h"
#include "montello/MontelloWorld.h"
#include "render/Renderer.h"

extern "C" WGPUBool wgpuDevicePoll(WGPUDevice device, WGPUBool wait, const void* submissionIndex) __attribute__((weak));

namespace {

using namespace fp;

std::vector<uint8_t> readFile(const std::string& path) {
  std::ifstream in(path, std::ios::binary);
  return std::vector<uint8_t>((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
}

void poll(Device& d) {
  if (wgpuDevicePoll) wgpuDevicePoll(d.device().Get(), true, nullptr);
  d.instance().ProcessEvents();
}

}

int main(int argc, char** argv) {
  if (argc < 3) {
    std::fprintf(stderr, "usage: %s montello.flm out.png [x y z yaw pitch] [--hour H] [--quality low|high|ultra] [--size WxH] [--textures DIR] [--models DIR]\n", argv[0]);
    return 2;
  }
  Camera cam;
  cam.position = {-112, 1.7f, 9};
  float hour = 10.5f;
  Quality quality = Quality::High;
  uint32_t width = 1920, height = 1080;
  std::string texDir, modelDir;
  int positional = 0;
  float pos[5] = {0, 0, 0, 0, 0};
  for (int i = 3; i < argc; ++i) {
    const std::string a = argv[i];
    if (a == "--hour" && i + 1 < argc) hour = std::strtof(argv[++i], nullptr);
    else if (a == "--quality" && i + 1 < argc) { const std::string q = argv[++i]; quality = q == "low" ? Quality::Low : q == "ultra" ? Quality::Ultra : Quality::High; }
    else if (a == "--size" && i + 1 < argc) std::sscanf(argv[++i], "%ux%u", &width, &height);
    else if (a == "--textures" && i + 1 < argc) texDir = argv[++i];
    else if (a == "--models" && i + 1 < argc) modelDir = argv[++i];
    else if (positional < 5) pos[positional++] = std::strtof(a.c_str(), nullptr);
  }
  if (positional == 5) { cam.position = {pos[0], pos[1], pos[2]}; cam.yaw = pos[3]; cam.pitch = pos[4]; }

  std::vector<std::string> errors;
  Device device;
  if (!device.startHeadless([&](std::string_view m) { errors.emplace_back(m); std::fprintf(stderr, "webgpu: %.*s\n", int(m.size()), m.data()); })) {
    std::fprintf(stderr, "no WebGPU device\n");
    return 1;
  }
  Renderer renderer;
  std::string error;
  if (!renderer.create(device, error)) { std::fprintf(stderr, "%s\n", error.c_str()); return 1; }
  renderer.setQuality(quality);
  renderer.setSun(sunForHour(hour));
  renderer.resize(width, height);

  if (!texDir.empty()) {
    int loaded = 0;
    for (int32_t layer = 0; layer < kLayerCount; ++layer)
      for (int detail = 0; detail < 2; ++detail) {
        const std::vector<uint8_t> bytes = readFile(texDir + "/" + layerName(layer) + (detail ? "-detail.ktx2" : "-albedo.ktx2"));
        if (bytes.empty()) continue;
        if (renderer.uploadTexture(layer, detail != 0, bytes.data(), bytes.size(), error)) ++loaded;
        else std::fprintf(stderr, "texture %s: %s\n", layerName(layer), error.c_str());
      }
    std::printf("textures: %d\n", loaded);
  }
  if (!modelDir.empty()) {
    const std::pair<PropKind, const char*> models[] = {{PropCarSedan, "vehicles/sedan.glb"}, {PropCarCoupe, "vehicles/coupe.glb"}, {PropCarTruck, "vehicles/truck.glb"}, {PropShrub, "furniture/shrub.glb"}};
    for (const auto& [kind, file] : models) {
      const std::vector<uint8_t> bytes = readFile(modelDir + "/" + file);
      std::vector<GlbImageRef> refs;
      glbImages(bytes.data(), bytes.size(), refs, error);
      std::vector<DecodedImage> images(refs.size());
      for (DecodedImage& img : images) { img.width = img.height = 2; img.rgba.assign(16, 200); }
      Mesh mesh;
      GlbInfo info;
      if (loadGlb(bytes.data(), bytes.size(), images, mesh, info, error)) renderer.setPropMesh(kind, 0, mesh);
      else std::fprintf(stderr, "model %s: %s\n", file, error.c_str());
    }
  }

  const std::vector<uint8_t> packBytes = readFile(argv[1]);
  MontelloSections sections;
  auto map = std::make_unique<MontelloMap>();
  if (!readMontelloFile(packBytes, sections, error) || !map->load(sections, false, error)) { std::fprintf(stderr, "pack: %s\n", error.c_str()); return 1; }
  if (positional != 5) {
    cam.position = map->spawn + Vec3{0, 1.7f, 0};
    cam.yaw = map->spawnYaw;
    cam.pitch = -0.05f;
  }
  MontelloWorld world;
  if (!world.load(std::move(map), error)) { std::fprintf(stderr, "world: %s\n", error.c_str()); return 1; }
  renderer.setVertexSplat(true);
  std::printf("camera %.1f %.1f %.1f yaw %.2f\n", cam.position.x, cam.position.y, cam.position.z, cam.yaw);
  std::vector<ChunkMesh> ready;
  std::vector<std::pair<int, int>> released;
  const auto t0 = std::chrono::steady_clock::now();
  for (int i = 0; i < 4000 && (world.stats().pending > 0 || i == 0); ++i) {
    ready.clear();
    released.clear();
    world.update(cam.position, 50.0, ready, released);
    for (auto& [c, l] : released) renderer.releaseChunk(c, l);
    for (ChunkMesh& cm : ready) renderer.uploadChunk(cm);
  }
  const double streamMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
  // A few frames so the IBL and streaming settle.
  for (int f = 0; f < 3; ++f) {
    renderer.render(world, cam, 12.0f + f * 0.016f);
    poll(device);
  }
  const RenderStats& st = renderer.stats();
  std::printf("streamed in %.0f ms; draws %u, triangles %u, chunks %u, instances %u, gpu %.1f MB\n", streamMs, st.draws, st.triangles, st.chunksDrawn, st.instances, st.gpuBytes / 1048576.0);

  // Read the frame back.
  const uint32_t rowBytes = (width * 4 + 255) / 256 * 256;
  wgpu::BufferDescriptor bd{};
  bd.size = uint64_t(rowBytes) * height;
  bd.usage = wgpu::BufferUsage::CopyDst | wgpu::BufferUsage::MapRead;
  wgpu::Buffer readback = device.device().CreateBuffer(&bd);
  wgpu::CommandEncoder enc = device.device().CreateCommandEncoder();
  wgpu::TexelCopyTextureInfo src{};
  src.texture = device.offscreen();
  wgpu::TexelCopyBufferInfo dst{};
  dst.buffer = readback;
  dst.layout.bytesPerRow = rowBytes;
  dst.layout.rowsPerImage = height;
  wgpu::Extent3D extent{width, height, 1};
  enc.CopyTextureToBuffer(&src, &dst, &extent);
  wgpu::CommandBuffer cb = enc.Finish();
  device.queue().Submit(1, &cb);
  bool mapped = false;
  readback.MapAsync(wgpu::MapMode::Read, 0, bd.size, wgpu::CallbackMode::AllowProcessEvents, [&](wgpu::MapAsyncStatus status, wgpu::StringView) { mapped = status == wgpu::MapAsyncStatus::Success; });
  for (int i = 0; i < 200 && !mapped; ++i) poll(device);
  if (!mapped) { std::fprintf(stderr, "readback failed\n"); return 1; }
  const uint8_t* data = static_cast<const uint8_t*>(readback.GetConstMappedRange(0, bd.size));
  std::vector<uint8_t> rgba(size_t(width) * height * 4);
  for (uint32_t y = 0; y < height; ++y) std::memcpy(&rgba[size_t(y) * width * 4], data + size_t(y) * rowBytes, width * 4);
  readback.Unmap();
  writePng(argv[2], width, height, rgba);
  std::printf("wrote %s (%ux%u), %zu WebGPU errors\n", argv[2], width, height, errors.size());
  return errors.empty() ? 0 : 3;
}
