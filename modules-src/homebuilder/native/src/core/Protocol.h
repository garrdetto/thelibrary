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
  SetView = 19,
  Capture = 20,
  Grade = 21,
  SetLawn = 22,
  SetGroundOverlay = 23,
  SetGhost = 24,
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

// The first 40 bytes are the protocol 2 block record; walls, openings, roofs and items use the fields after them.
struct ObjectRecord {
  uint32_t id;
  uint32_t kind;
  uint32_t finish;
  float position[3];
  float yawDegrees;
  float size[3];
  uint32_t finish2;
  uint32_t level;
  uint32_t host;
  uint32_t style;
  float a[2];
  float b[2];
  float thickness;
  float pitch;
  float overhang;
  uint32_t model;
  uint32_t finish3;
  uint32_t flags;
};

static_assert(sizeof(ObjectRecord) == 96);

// CreateObject and UpdateObject may follow the record with a traced deck's outline: u32 count, then count × (f32 u, f32 w).
// ObjectState events always carry it (count 0 for none) between the record and the name.
constexpr uint32_t kMaxOutlineWire = 64;

struct SetViewCommand {
  uint32_t view;
  uint32_t level;
};

struct CreateObjectCommand {
  uint32_t tag;
  ObjectRecord object;
};

struct IdCommand {
  uint32_t id;
};

struct GradeCommand {
  uint32_t mode;
  float from[2];
  float to[2];
  float fromHeight;
  float toHeight;
  float radius;
  float strength;
};

static_assert(sizeof(GradeCommand) == 36);

struct LawnCommand {
  uint32_t pattern;
  float length;
  float stripe;
  float angleDegrees;
};

/** Contour lines on the ground, and the grading brush's ring (radius 0 hides it). */
struct GroundOverlayCommand {
  uint32_t contours;
  float brush[2];
  float radius;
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

/** What the walking controls carry besides movement (hb_walk_input's flags). */
constexpr uint32_t kWalkJog = 1u << 0;
constexpr uint32_t kWalkFirstPerson = 1u << 1;
constexpr uint32_t kWalkSteady = 1u << 2;

/** The walk as hb_walk_state reports it. room indexes hb_rooms, −1 outdoors. */
struct WalkState {
  float position[3];
  float heading;
  float speed;
  uint32_t person;
  uint32_t ready;
  int32_t room;
  uint32_t doorsOpen;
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
constexpr uint32_t kProtocolVersion = 14;
constexpr uint32_t kCommandBytes = 64 * 1024;
constexpr uint32_t kEventBytes = 64 * 1024;

}
