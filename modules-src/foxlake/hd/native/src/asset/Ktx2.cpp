#include "asset/Ktx2.h"

#include <basisu_transcoder.h>

#include <cstring>

namespace fp {

namespace {

bool initialised = false;

basist::transcoder_texture_format toBasis(GpuTexFormat f) {
  switch (f) {
    case GpuTexFormat::BC7: return basist::transcoder_texture_format::cTFBC7_RGBA;
    case GpuTexFormat::ASTC4x4: return basist::transcoder_texture_format::cTFASTC_4x4_RGBA;
    case GpuTexFormat::ETC2: return basist::transcoder_texture_format::cTFETC2_RGBA;
    default: return basist::transcoder_texture_format::cTFRGBA32;
  }
}

}

bool isKtx2(const uint8_t* data, size_t size) {
  static const uint8_t magic[12] = {0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A};
  return size >= 12 && std::memcmp(data, magic, 12) == 0;
}

bool transcodeKtx2(const uint8_t* data, size_t size, GpuTexFormat want, TexImage& out, std::string& error) {
  out = TexImage{};
  if (!isKtx2(data, size)) { error = "The texture is not a KTX2 file."; return false; }
  if (!initialised) {
    basist::basisu_transcoder_init();
    initialised = true;
  }
  basist::ktx2_transcoder ktx;
  if (!ktx.init(data, uint32_t(size))) { error = "The KTX2 texture header is damaged."; return false; }
  if (!ktx.is_etc1s() && !ktx.is_uastc()) { error = "The KTX2 texture is not ETC1S or UASTC."; return false; }
  if (!ktx.start_transcoding()) { error = "The KTX2 texture could not be decoded."; return false; }
  const basist::transcoder_texture_format fmt = toBasis(want);
  const bool raw = want == GpuTexFormat::RGBA8;
  const uint32_t unit = basist::basis_get_bytes_per_block_or_pixel(fmt);
  out.format = want;
  out.srgb = ktx.is_srgb();
  for (uint32_t level = 0; level < ktx.get_levels(); ++level) {
    basist::ktx2_image_level_info info;
    if (!ktx.get_image_level_info(info, level, 0, 0)) { error = "A KTX2 mip level is missing."; return false; }
    TexLevel tl;
    tl.width = info.m_orig_width;
    tl.height = info.m_orig_height;
    const uint32_t units = raw ? info.m_orig_width * info.m_orig_height : info.m_total_blocks;
    tl.bytesPerRow = raw ? info.m_orig_width * unit : info.m_num_blocks_x * unit;
    tl.rows = raw ? info.m_orig_height : info.m_num_blocks_y;
    tl.data.resize(size_t(units) * unit);
    if (!ktx.transcode_image_level(level, 0, 0, tl.data.data(), units, fmt)) { error = "A KTX2 mip level could not be transcoded."; return false; }
    out.levels.push_back(std::move(tl));
  }
  return !out.levels.empty();
}

}
