#include "Test.h"
#include "asset/Glb.h"
#include "asset/Ktx2.h"

using namespace fp;

TEST_CASE("glb: the site's meshopt-compressed models load") {
  for (const char* name : {"vehicles/sedan.glb", "vehicles/truck.glb", "furniture/lampPost.glb", "furniture/shrub.glb"}) {
    const std::vector<uint8_t> bytes = test::readFile(std::string(FP_REPO_DIR) + "/public/models/maplestreet/" + name);
    REQUIRE(!bytes.empty());
    std::vector<GlbImageRef> refs;
    std::string error;
    REQUIRE(glbImages(bytes.data(), bytes.size(), refs, error));
    std::vector<DecodedImage> images(refs.size());
    // A grey palette stands in for the page's decoded WebP images.
    for (DecodedImage& img : images) { img.width = img.height = 4; img.rgba.assign(64, 180); }
    Mesh mesh;
    GlbInfo info;
    const bool ok = loadGlb(bytes.data(), bytes.size(), images, mesh, info, error);
    if (!ok) std::printf("  %s: %s\n", name, error.c_str());
    REQUIRE(ok);
    CHECK(info.meshoptViews > 0);
    CHECK(info.triangles > 20);
    CHECK(info.bounds.valid());
    std::printf("  %s: %u primitives, %u triangles, %.2f x %.2f x %.2f m\n", name, info.primitives, info.triangles,
      info.bounds.max.x - info.bounds.min.x, info.bounds.max.y - info.bounds.min.y, info.bounds.max.z - info.bounds.min.z);
  }
}

TEST_CASE("glb: Draco-compressed meshes decode") {
  const std::vector<uint8_t> bytes = test::readFile(std::string(FP_DRACO_TESTDATA) + "/Box/glTF_Binary/Box_Draco.glb");
  REQUIRE(!bytes.empty());
  Mesh mesh;
  GlbInfo info;
  std::string error;
  const bool ok = loadGlb(bytes.data(), bytes.size(), {}, mesh, info, error);
  if (!ok) std::printf("  %s\n", error.c_str());
  REQUIRE(ok);
  CHECK(info.dracoPrimitives == 1);
  CHECK(info.triangles == 12);
}

TEST_CASE("glb: garbage is refused") {
  const uint8_t junk[64] = {1, 2, 3};
  Mesh mesh;
  GlbInfo info;
  std::string error;
  CHECK(!loadGlb(junk, sizeof junk, {}, mesh, info, error));
  CHECK(!error.empty());
}

TEST_CASE("ktx2: the baked texture sets transcode to every GPU format") {
  const char* layers[] = {"asphalt", "concrete", "grass", "dirt", "rock", "brick", "siding", "shingle", "stucco", "wood", "bark", "leaves"};
  for (const char* layer : layers)
    for (const bool detail : {false, true}) {
      const std::string name = std::string(layer) + (detail ? "-detail.ktx2" : "-albedo.ktx2");
      const std::vector<uint8_t> bytes = test::readFile(std::string(FP_REPO_DIR) + "/public/modules/maplestreet/hd/textures/" + name);
      CHECK(!bytes.empty());
      if (bytes.empty()) { std::printf("  missing %s\n", name.c_str()); continue; }
      for (GpuTexFormat f : {GpuTexFormat::RGBA8, GpuTexFormat::BC7, GpuTexFormat::ASTC4x4, GpuTexFormat::ETC2}) {
        TexImage img;
        std::string error;
        const bool ok = transcodeKtx2(bytes.data(), bytes.size(), f, img, error);
        if (!ok) std::printf("  %s: %s\n", name.c_str(), error.c_str());
        CHECK(ok);
        if (!ok) continue;
        // Albedo 512² with 10 mips, detail 256² with 9 (Materials.h).
        CHECK(img.levels.size() >= (detail ? 9u : 10u));
        CHECK(img.levels[0].width == (detail ? 256u : 512u));
        CHECK(!img.levels[0].data.empty());
        if (f == GpuTexFormat::RGBA8 && !detail) {
          // Albedo sets are baked around a linear mean of 0.5 (sRGB ~188) so the material tint sets the average.
          double sum = 0;
          for (size_t i = 0; i < img.levels[0].data.size(); i += 4) sum += img.levels[0].data[i + 1];
          const double mean = sum / double(img.levels[0].data.size() / 4);
          CHECK(mean > 165 && mean < 205);
        }
      }
    }
  const uint8_t junk[16] = {};
  TexImage img;
  std::string error;
  CHECK(!transcodeKtx2(junk, sizeof junk, GpuTexFormat::RGBA8, img, error));
}
