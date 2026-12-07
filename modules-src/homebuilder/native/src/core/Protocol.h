#pragma once

#include <cstdint>

namespace hb {

enum class CommandType : uint16_t {
  SetQuality = 1,
  SetExposure = 2,
  SetSun = 3,
};

enum class EventType : uint16_t {
  Ready = 1,
  Error = 2,
  FrameStats = 3,
  DeviceLost = 4,
};

enum class ErrorCode : uint32_t {
  NoAdapter = 1,
  NoDevice = 2,
  Surface = 3,
  Validation = 4,
  OutOfMemory = 5,
  Internal = 6,
};

enum FeatureBits : uint32_t {
  FeatureBC = 1u << 0,
  FeatureASTC = 1u << 1,
  FeatureETC2 = 1u << 2,
  FeatureTimestamp = 1u << 3,
  FeatureFloat32Filterable = 1u << 4,
  FeatureRG11B10Renderable = 1u << 5,
};

struct SetQualityCommand {
  uint32_t quality;
};

struct SetExposureCommand {
  float ev;
};

struct SetSunCommand {
  float azimuthRadians;
  float elevationRadians;
};

struct InputBlock {
  float orbitX;
  float orbitY;
  float panX;
  float panY;
  float zoom;
};

struct ReadyEvent {
  uint32_t features;
  uint32_t maxTextureDimension2D;
};

struct ErrorEvent {
  uint32_t code;
};

struct FrameStatsEvent {
  uint32_t frame;
  uint32_t width;
  uint32_t height;
  float cpuMs;
  uint32_t draws;
  uint32_t triangles;
};

constexpr uint32_t kInputBlockBytes = 256;
constexpr uint32_t kCommandBytes = 64 * 1024;
constexpr uint32_t kEventBytes = 64 * 1024;

}
