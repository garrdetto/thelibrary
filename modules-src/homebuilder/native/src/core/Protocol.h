#pragma once

#include <cstdint>

namespace hb {

enum class CommandType : uint16_t {
  SetBackground = 1,
  SetSpin = 2,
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

struct SetBackgroundCommand {
  float r, g, b;
};

struct SetSpinCommand {
  uint32_t on;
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
};

constexpr uint32_t kInputBlockBytes = 256;
constexpr uint32_t kCommandBytes = 64 * 1024;
constexpr uint32_t kEventBytes = 64 * 1024;

}
