#pragma once

#include <cstdint>

namespace hb {

enum class CommandType : uint16_t {
  SetQuality = 1,
  SetExposure = 2,
  SetSun = 3,
  CreateObject = 10,
  UpdateObject = 11,
  DeleteObject = 12,
  BeginEdit = 13,
  CommitEdit = 14,
  CancelEdit = 15,
  Undo = 16,
  Redo = 17,
  Select = 18,
  Capture = 20,
  ShowLab = 30,
};

enum class EventType : uint16_t {
  Ready = 1,
  Error = 2,
  FrameStats = 3,
  DeviceLost = 4,
  DocChanged = 10,
  ObjectState = 11,
  Created = 12,
  EditRejected = 13,
  CaptureDone = 20,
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

struct ObjectRecord {
  uint32_t id;
  uint32_t kind;
  uint32_t finish;
  float position[3];
  float yawDegrees;
  float size[3];
};

static_assert(sizeof(ObjectRecord) == 40);

struct CreateObjectCommand {
  uint32_t tag;
  ObjectRecord object;
};

struct IdCommand {
  uint32_t id;
};

struct CaptureCommand {
  uint32_t width;
  uint32_t height;
};

struct DocChangedEvent {
  uint32_t revisionLow;
  uint32_t revisionHigh;
  uint32_t objectCount;
  uint32_t canUndo;
  uint32_t canRedo;
  uint32_t inTransaction;
  uint32_t selected;
};

struct CreatedEvent {
  uint32_t tag;
  uint32_t id;
};

struct EditRejectedEvent {
  uint32_t status;
};

struct CaptureDoneEvent {
  uint32_t ok;
  uint32_t width;
  uint32_t height;
  uint32_t bytesPerRow;
  uint32_t pixels;
  uint32_t bgra;
};

struct PickResult {
  uint32_t kind;
  uint32_t id;
  float distance;
  float point[3];
  float normal[3];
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
constexpr uint32_t kQueryBlockBytes = 256;
constexpr uint32_t kProtocolVersion = 2;
constexpr uint32_t kCommandBytes = 64 * 1024;
constexpr uint32_t kEventBytes = 64 * 1024;

}
