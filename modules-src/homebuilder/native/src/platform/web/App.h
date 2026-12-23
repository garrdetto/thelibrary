#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include <webgpu/webgpu_cpp.h>

#include "core/Protocol.h"
#include "core/Ring.h"
#include "doc/Editor.h"
#include "doc/Pick.h"
#include "gpu/Device.h"
#include "render/Renderer.h"
#include "scene/Scene.h"

namespace hb {

class App {
public:
  App();
  ~App();
  uint32_t init(uint32_t width, uint32_t height);
  uint32_t restart();
  void resize(uint32_t width, uint32_t height);
  void frame(double timeMs);
  void flush();

  uint32_t pick(float ndcX, float ndcY, uint32_t flags, uint32_t exclude);
  uint32_t pickPlane(float ndcX, float ndcY, float height);
  /** Writes the camera's view-projection matrix (16 floats, column-major) to the query block. */
  uint32_t viewProj();
  /** Rooms as four floats each (level, area, label x, label z); returns the count. */
  uint32_t rooms();
  float ceiling(uint32_t level, float x, float z);
  /** The graded ground's height at (x, z). */
  float ground(float x, float z);
  /** Which of rooms() the point lies in, or -1. */
  int32_t roomAt(uint32_t level, float x, float z);
  const float* roomData() const { return roomData_.data(); }
  /** Roofs that would cover `level` (arch::autoRoofs) as object records; returns the count. Nothing is added to the document. */
  uint32_t autoRoof(uint32_t level, uint32_t style);
  const ObjectRecord* autoRoofData() const { return autoRoofData_.data(); }
  uint32_t serialize();
  const char* documentText() const { return documentText_.c_str(); }
  uint32_t load(const char* text, uint32_t length);
  void newDocument(float width, float depth);
  void setName(const char* text, uint32_t length);
  const char* message() const { return message_.c_str(); }
  /** The newest `count` undo steps described in words, one per line, newest first. */
  const char* history(uint32_t count);
  void releaseCapture();
  void simulateDeviceLoss() { device_.simulateLoss(); }

  /** Names photographic texture set `index` (the page's manifest order); returns 1 when stored. */
  uint32_t defineTexture(uint32_t index, const char* key, uint32_t keyLength, const TextureSetInfo& info);
  /** Copies a decoded image (Module.hbBitmaps id) into set `index`: kind 0 albedo, 1 detail. */
  uint32_t uploadTexture(uint32_t index, uint32_t kind, int bitmap, uint32_t width, uint32_t height);
  /** Sets the scene uses that are not on the GPU yet, one bit per index. */
  uint32_t wantedTextures(uint32_t word) const;
  uint32_t wantedModels(uint32_t word) const;
  uint32_t uploadModel(uint32_t model, const uint8_t* bytes, uint32_t size);
  void defineSky(const SkyDefinition& sky);
  uint32_t uploadSky(int bitmap, uint32_t width, uint32_t height);
  void clearSky();
  /** Places the orbit camera directly (tests and screenshots). */
  void setCamera(float yaw, float pitch, float distance, float x, float y, float z);

  RecordBuffer& commands() { return commands_; }
  RecordBuffer& events() { return events_; }
  uint8_t* inputBlock() { return input_; }
  uint8_t* queryBlock() { return query_; }

  /** Starts walking the property as `person` (or changes who walks); false while an edit is open. */
  uint32_t startWalk(uint32_t person);
  void stopWalk();
  void walkInput(float moveX, float moveY, float lookX, float lookY, float zoom, uint32_t flags);
  /** Puts the walker down at a spot, heading `yaw`. */
  void placeWalker(float x, float y, float z, float yaw);
  /** Writes the walk's state (WalkState) to the query block; 0 when nobody walks. */
  uint32_t walkState();
  int32_t wantedPerson() const { return rendererReady_ ? scene_.wantedPerson() : -1; }
  uint32_t uploadPerson(uint32_t index, const uint8_t* bytes, uint32_t size) { return scene_.givePerson(index, bytes, size) ? 1 : 0; }

private:
  void applyCommands();
  void applyInput();
  void onReady();
  void syncScene();
  void emitDocState(bool force);
  void emitObject(doc::ObjectId id);
  void select(doc::ObjectId id);
  void runCapture();
  void finishCapture(bool ok, std::string_view message);
  void reportRejected(doc::EditStatus status, std::string_view message);
  glm::mat4 viewProjection() const;
  uint32_t writePick(const doc::PickHit& hit);

  RecordBuffer commands_;
  RecordBuffer events_;
  uint8_t* input_;
  uint8_t* query_;
  Device device_;
  Renderer renderer_;
  Scene scene_;
  doc::Editor editor_;
  Quality quality_ = Quality::High;
  bool rendererReady_ = false;
  uint32_t pendingWidth_ = 0;
  uint32_t pendingHeight_ = 0;
  uint32_t frameIndex_ = 0;
  walk::Controls walkControls_;
  double lastFrameMs_ = 0.0;
  uint64_t sentRevision_ = ~0ull;
  doc::ObjectId sentSelected_ = ~0u;
  std::string documentText_;
  std::string message_;
  std::string historyText_;
  std::vector<float> roomData_;
  std::vector<ObjectRecord> autoRoofData_;

  uint32_t captureWidth_ = 0;
  uint32_t captureHeight_ = 0;
  bool captureRequested_ = false;
  bool captureBusy_ = false;
  // Bumped on every capture start and finish (including device resets) so a late map callback from an earlier
  // capture is ignored.
  uint32_t captureGeneration_ = 0;
  uint32_t captureBytesPerRow_ = 0;
  wgpu::Texture captureTexture_;
  wgpu::Buffer captureReadback_;
  uint8_t* capturePixels_ = nullptr;
};

}
