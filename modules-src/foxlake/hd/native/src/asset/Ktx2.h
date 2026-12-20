#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace fp {

/** GPU formats a KTX2 / Basis Universal texture can be transcoded to, best first. */
enum class GpuTexFormat : uint32_t { RGBA8 = 0, BC7 = 1, ASTC4x4 = 2, ETC2 = 3 };

struct TexLevel {
  uint32_t width = 0, height = 0;
  uint32_t bytesPerRow = 0, rows = 0;  // rows of blocks (or pixels for RGBA8)
  std::vector<uint8_t> data;
};

struct TexImage {
  GpuTexFormat format = GpuTexFormat::RGBA8;
  bool srgb = false;
  std::vector<TexLevel> levels;
};

/** Transcodes every mip level of a KTX2 (ETC1S or UASTC, optionally Zstandard-supercompressed) to `want`. */
bool transcodeKtx2(const uint8_t* data, size_t size, GpuTexFormat want, TexImage& out, std::string& error);

/** True when the bytes start with the KTX2 identifier. */
bool isKtx2(const uint8_t* data, size_t size);

}
