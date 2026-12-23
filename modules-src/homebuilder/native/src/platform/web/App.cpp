#include "platform/web/App.h"

#include "doc/Roof.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>

#include <emscripten/emscripten.h>

#include "core/Protocol.h"
#include "doc/Pick.h"
#include "doc/Terrain.h"

namespace hb {

namespace {

App* g_app = nullptr;

constexpr uint32_t kMaxCaptureEdge = 8192;
constexpr uint32_t kCaptureSamples = 16;

doc::Object fromRecord(const ObjectRecord& record) {
  doc::Object object;
  object.id = record.id;
  object.kind = record.kind >= 1 && record.kind <= doc::kLastKind ? static_cast<doc::ObjectKind>(record.kind) : doc::ObjectKind::Block;
  object.finish = record.finish;
  object.position = {record.position[0], record.position[1], record.position[2]};
  object.yawDegrees = record.yawDegrees;
  object.size = {record.size[0], record.size[1], record.size[2]};
  object.finish2 = record.finish2;
  object.level = record.level;
  object.host = record.host;
  object.style = record.style;
  object.a = {record.a[0], record.a[1]};
  object.b = {record.b[0], record.b[1]};
  object.thickness = record.thickness;
  object.pitch = record.pitch;
  object.overhang = record.overhang;
  object.model = record.model;
  object.finish3 = record.finish3;
  object.flags = record.flags;
  return object;
}

ObjectRecord toRecord(const doc::Object& object) {
  ObjectRecord record{};
  record.id = object.id;
  record.kind = static_cast<uint32_t>(object.kind);
  record.finish = object.finish;
  for (int i = 0; i < 3; ++i) {
    record.position[i] = object.position[i];
    record.size[i] = object.size[i];
  }
  record.yawDegrees = object.yawDegrees;
  record.finish2 = object.finish2;
  record.level = object.level;
  record.host = object.host;
  record.style = object.style;
  record.a[0] = object.a.x;
  record.a[1] = object.a.y;
  record.b[0] = object.b.x;
  record.b[1] = object.b.y;
  record.thickness = object.thickness;
  record.pitch = object.pitch;
  record.overhang = object.overhang;
  record.model = object.model;
  record.finish3 = object.finish3;
  record.flags = object.flags;
  return record;
}

template <typename T>
bool readPayload(const RecordView& record, T& out) {
  if (record.size < sizeof(T)) return false;
  std::memcpy(&out, record.payload, sizeof(T));
  return true;
}

/** The traced outline after a command's fixed part, if it carries one. */
std::vector<glm::vec2> readOutline(const RecordView& record, size_t offset) {
  std::vector<glm::vec2> outline;
  if (record.size < offset + 4) return outline;
  uint32_t count = 0;
  std::memcpy(&count, record.payload + offset, 4);
  if (count > kMaxOutlineWire || record.size < offset + 4 + count * 8u) return outline;
  outline.resize(count);
  for (uint32_t i = 0; i < count; ++i) std::memcpy(&outline[i], record.payload + offset + 4 + i * 8u, 8);
  return outline;
}

}

App::App() : commands_(kCommandBytes), events_(kEventBytes) {
  g_app = this;
  input_ = static_cast<uint8_t*>(std::calloc(1, kInputBlockBytes));
  query_ = static_cast<uint8_t*>(std::calloc(1, kQueryBlockBytes));
}

App::~App() {
  if (g_app == this) g_app = nullptr;
  std::free(input_);
  std::free(query_);
  std::free(capturePixels_);
}

uint32_t App::init(uint32_t width, uint32_t height) {
  if (device_.state() != DeviceState::Idle) return 0;
  pendingWidth_ = width;
  pendingHeight_ = height;
  DeviceCallbacks callbacks;
  callbacks.onReady = [this] { onReady(); };
  callbacks.onError = [this](uint32_t code, std::string_view message) {
    ErrorEvent event{code};
    events_.pushWithText(static_cast<uint16_t>(EventType::Error), &event, sizeof(event), message);
  };
  callbacks.onLost = [this](std::string_view message) {
    rendererReady_ = false;
    if (captureBusy_ || captureRequested_) finishCapture(false, "The graphics device was reset during the capture.");
    events_.pushWithText(static_cast<uint16_t>(EventType::DeviceLost), nullptr, 0, message);
  };
  device_.start("#view", std::move(callbacks));
  return 1;
}

uint32_t App::restart() {
  const DeviceState state = device_.state();
  if (state != DeviceState::Lost && state != DeviceState::Failed) return 0;
  rendererReady_ = false;
  renderer_ = Renderer{};
  captureTexture_ = nullptr;
  captureReadback_ = nullptr;
  captureBusy_ = false;
  captureRequested_ = false;
  captureGeneration_++;
  device_.reset();
  return init(pendingWidth_, pendingHeight_);
}

void App::onReady() {
  device_.configure(pendingWidth_, pendingHeight_);
  rendererReady_ = renderer_.create(device_, scene_);
  if (!rendererReady_) {
    ErrorEvent event{static_cast<uint32_t>(ErrorCode::Internal)};
    events_.pushWithText(static_cast<uint16_t>(EventType::Error), &event, sizeof(event), "Could not build the render pipelines.");
    return;
  }
  renderer_.setQuality(device_, quality_);
  ReadyEvent ready{device_.features(), device_.maxTextureDimension2D()};
  events_.push(static_cast<uint16_t>(EventType::Ready), &ready, sizeof(ready));
  emitDocState(true);
}

void App::resize(uint32_t width, uint32_t height) {
  pendingWidth_ = width;
  pendingHeight_ = height;
  if (device_.state() == DeviceState::Ready) device_.configure(width, height);
}

namespace {

const char* refusal(uint32_t kind) {
  if (kind == static_cast<uint32_t>(doc::ObjectKind::Item)) return "That does not fit there: wall pieces need a wall long and tall enough for them.";
  if (kind == static_cast<uint32_t>(doc::ObjectKind::Deck)) return "A deck's ledger goes on a wall.";
  if (kind == static_cast<uint32_t>(doc::ObjectKind::Door) || kind == static_cast<uint32_t>(doc::ObjectKind::Window)) return "Doors and windows go in a wall.";
  return "That does not fit there.";
}

}

void App::reportRejected(doc::EditStatus status, std::string_view message) {
  EditRejectedEvent event{static_cast<uint32_t>(status)};
  events_.pushWithText(static_cast<uint16_t>(EventType::EditRejected), &event, sizeof(event), message);
}

void App::select(doc::ObjectId id) {
  if (id != doc::kNoObject && !editor_.document().find(id)) id = doc::kNoObject;
  scene_.setSelected(id);
}

void App::applyCommands() {
  commands_.drain([this](const RecordView& record) {
    switch (static_cast<CommandType>(record.type)) {
      case CommandType::SetQuality: {
        SetQualityCommand command;
        if (!readPayload(record, command)) return;
        quality_ = static_cast<Quality>(std::min<uint32_t>(command.quality, 2));
        if (rendererReady_) renderer_.setQuality(device_, quality_);
        break;
      }
      case CommandType::SetExposure: {
        SetExposureCommand command;
        if (!readPayload(record, command)) return;
        renderer_.setExposure(std::clamp(command.ev, -6.0f, 6.0f));
        break;
      }
      case CommandType::SetSun: {
        SetSunCommand command;
        if (!readPayload(record, command)) return;
        scene_.sun().azimuth = command.azimuthRadians;
        scene_.sun().elevation = renderer_.hasSky() ? std::asin(std::clamp(renderer_.sky().sunDirection.y, -1.0f, 1.0f))
                                                    : std::clamp(command.elevationRadians, -0.1f, 1.55f);
        break;
      }
      case CommandType::CreateObject: {
        CreateObjectCommand command;
        if (!readPayload(record, command)) return;
        doc::EditStatus status = doc::EditStatus::Ok;
        doc::Object object = fromRecord(command.object);
        object.outline = readOutline(record, sizeof(CreateObjectCommand));
        const doc::ObjectId id = editor_.create(object, &status);
        if (status != doc::EditStatus::Ok) {
          reportRejected(status, status == doc::EditStatus::Full ? "The project has reached its object limit."
                                 : object.outline.empty()             ? refusal(command.object.kind)
                                                                      : "The project has too many traced deck corners.");
          return;
        }
        CreatedEvent created{command.tag, id};
        events_.push(static_cast<uint16_t>(EventType::Created), &created, sizeof(created));
        break;
      }
      case CommandType::UpdateObject: {
        ObjectRecord command;
        if (!readPayload(record, command)) return;
        doc::Object object = fromRecord(command);
        object.outline = readOutline(record, sizeof(ObjectRecord));
        if (const doc::Object* current = editor_.document().find(object.id)) object.name = current->name;
        const doc::EditStatus status = editor_.update(object);
        if (status != doc::EditStatus::Ok) {
          reportRejected(status, status != doc::EditStatus::Rejected ? "That object no longer exists."
                                 : object.outline.empty()               ? refusal(command.kind)
                                                                        : "The project has too many traced deck corners.");
        }
        break;
      }
      case CommandType::DeleteObject: {
        IdCommand command;
        if (!readPayload(record, command)) return;
        const doc::EditStatus status = editor_.remove(command.id);
        if (status != doc::EditStatus::Ok) reportRejected(status, "That object no longer exists.");
        break;
      }
      case CommandType::BeginEdit:
        if (editor_.begin("Edit") != doc::EditStatus::Ok) reportRejected(doc::EditStatus::Busy, "Another edit is still open.");
        break;
      case CommandType::CommitEdit:
        editor_.commit();
        break;
      case CommandType::CancelEdit:
        editor_.cancel();
        break;
      case CommandType::Undo:
        editor_.undo();
        break;
      case CommandType::Redo:
        editor_.redo();
        break;
      case CommandType::Select: {
        IdCommand command;
        if (!readPayload(record, command)) return;
        select(command.id);
        break;
      }
      case CommandType::SetView: {
        SetViewCommand command;
        if (!readPayload(record, command)) return;
        scene_.setView(static_cast<WallView>(std::min<uint32_t>(command.view, 3)), command.level);
        break;
      }
      case CommandType::Capture: {
        CaptureCommand command;
        if (!readPayload(record, command)) return;
        if (captureBusy_ || captureRequested_) {
          finishCapture(false, "A capture is already running.");
          return;
        }
        if (command.width == 0 || command.height == 0 || command.width > kMaxCaptureEdge || command.height > kMaxCaptureEdge ||
            (device_.maxTextureDimension2D() && (command.width > device_.maxTextureDimension2D() || command.height > device_.maxTextureDimension2D()))) {
          finishCapture(false, "This graphics card cannot render an image that large.");
          return;
        }
        captureWidth_ = command.width;
        captureHeight_ = command.height;
        captureRequested_ = true;
        break;
      }
      case CommandType::Grade: {
        GradeCommand command;
        if (!readPayload(record, command)) return;
        doc::GradeStroke stroke;
        stroke.mode = static_cast<doc::GradeMode>(command.mode);
        stroke.from = {command.from[0], command.from[1]};
        stroke.to = {command.to[0], command.to[1]};
        stroke.fromHeight = command.fromHeight;
        stroke.toHeight = command.toHeight;
        stroke.radius = command.radius;
        stroke.strength = command.strength;
        editor_.grade(stroke);
        break;
      }
      case CommandType::SetLawn: {
        LawnCommand command;
        if (!readPayload(record, command)) return;
        doc::Lawn lawn;
        lawn.pattern = static_cast<doc::LawnPattern>(command.pattern);
        lawn.length = command.length;
        lawn.stripe = command.stripe;
        lawn.angle = command.angleDegrees;
        editor_.setLawn(lawn);
        break;
      }
      case CommandType::SetGroundOverlay: {
        GroundOverlayCommand command;
        if (!readPayload(record, command)) return;
        scene_.setGroundOverlay(command.contours != 0, glm::vec2(command.brush[0], command.brush[1]), command.radius);
        break;
      }
      case CommandType::SetGhost: {
        IdCommand command;
        if (!readPayload(record, command)) return;
        scene_.setGhost(command.id);
        break;
      }
      case CommandType::ShowLab: {
        IdCommand command;
        if (!readPayload(record, command)) return;
        scene_.showLab(command.id != 0);
        break;
      }
    }
  });
  syncScene();
}

void App::syncScene() {
  std::unordered_set<doc::ObjectId> dirty;
  bool all = false;
  if (editor_.takeLotDirty()) scene_.syncLot(editor_.document());
  if (editor_.takeDirty(dirty, all)) {
    scene_.syncDocument(editor_.document(), dirty, all);
    if (scene_.selected() != doc::kNoObject && !editor_.document().find(scene_.selected())) scene_.setSelected(doc::kNoObject);
    else scene_.setSelected(scene_.selected());
    if (dirty.count(scene_.selected())) sentSelected_ = ~0u;
  }
  emitDocState(false);
}

void App::emitDocState(bool force) {
  const doc::ObjectId selected = scene_.selected();
  if (!force && editor_.revision() == sentRevision_ && selected == sentSelected_) return;
  const bool selectionChanged = force || selected != sentSelected_ || editor_.revision() != sentRevision_;
  sentRevision_ = editor_.revision();
  sentSelected_ = selected;
  const uint64_t revision = editor_.revision();
  DocChangedEvent event{static_cast<uint32_t>(revision & 0xffffffffu), static_cast<uint32_t>(revision >> 32),
    static_cast<uint32_t>(editor_.document().objects.size()), editor_.canUndo() ? 1u : 0u, editor_.canRedo() ? 1u : 0u,
    editor_.inTransaction() ? 1u : 0u, selected};
  events_.push(static_cast<uint16_t>(EventType::DocChanged), &event, sizeof(event));
  if (selectionChanged && selected != doc::kNoObject) emitObject(selected);
}

void App::emitObject(doc::ObjectId id) {
  const doc::Object* object = editor_.document().find(id);
  if (!object) return;
  const ObjectRecord record = toRecord(*object);
  const uint32_t count = static_cast<uint32_t>(std::min<size_t>(object->outline.size(), kMaxOutlineWire));
  std::vector<uint8_t> fixed(sizeof(record) + 4 + count * 8u);
  std::memcpy(fixed.data(), &record, sizeof(record));
  std::memcpy(fixed.data() + sizeof(record), &count, 4);
  if (count) std::memcpy(fixed.data() + sizeof(record) + 4, object->outline.data(), count * 8u);
  events_.pushWithText(static_cast<uint16_t>(EventType::ObjectState), fixed.data(), static_cast<uint16_t>(fixed.size()), object->name);
}

void App::flush() {
  applyCommands();
}

glm::mat4 App::viewProjection() const {
  const float width = static_cast<float>(std::max(device_.width() ? device_.width() : pendingWidth_, 1u));
  const float height = static_cast<float>(std::max(device_.height() ? device_.height() : pendingHeight_, 1u));
  const OrbitCamera& camera = scene_.camera();
  return camera.projection(width / height) * camera.view();
}

uint32_t App::pick(float ndcX, float ndcY, uint32_t flags, uint32_t exclude) {
  flush();
  scene_.updateVisibility();
  const doc::Ray ray = doc::rayFromNdc(glm::inverse(viewProjection()), ndcX, ndcY);
  const doc::PickHit hit = doc::pick(editor_.document(), ray, flags, exclude, &scene_.arch(), &scene_.partVisible(), &scene_.hiddenItems(), &scene_.digMap());
  return writePick(hit);
}

uint32_t App::pickPlane(float ndcX, float ndcY, float height) {
  flush();
  const doc::Ray ray = doc::rayFromNdc(glm::inverse(viewProjection()), ndcX, ndcY);
  return writePick(doc::pickPlane(ray, height));
}

uint32_t App::viewProj() {
  flush();
  const glm::mat4 matrix = viewProjection();
  std::memcpy(query_, &matrix, sizeof(matrix));
  return 1;
}

uint32_t App::rooms() {
  flush();
  roomData_.clear();
  for (const arch::Room& room : scene_.arch().rooms) {
    roomData_.insert(roomData_.end(), {static_cast<float>(room.level), room.area, room.label.x, room.label.y});
  }
  return static_cast<uint32_t>(scene_.arch().rooms.size());
}

uint32_t App::autoRoof(uint32_t level, uint32_t style) {
  flush();
  autoRoofData_.clear();
  for (doc::Object roof : arch::autoRoofs(editor_.document(), scene_.arch(), std::min(level, doc::kMaxLevel), style)) {
    doc::sanitize(roof, editor_.document().lot, nullptr);
    autoRoofData_.push_back(toRecord(roof));
  }
  return static_cast<uint32_t>(autoRoofData_.size());
}

int32_t App::roomAt(uint32_t level, float x, float z) {
  flush();
  const std::vector<arch::Room>& rooms = scene_.arch().rooms;
  const arch::Room* room = arch::roomAt(rooms, level, glm::vec2(x, z));
  return room ? static_cast<int32_t>(room - rooms.data()) : -1;
}

float App::ground(float x, float z) {
  flush();
  return doc::groundHeight(editor_.document().lot, glm::vec2(x, z));
}

float App::ceiling(uint32_t level, float x, float z) {
  flush();
  return arch::ceilingAt(scene_.arch(), level, glm::vec2(x, z));
}

uint32_t App::writePick(const doc::PickHit& hit) {
  PickResult result{};
  result.kind = static_cast<uint32_t>(hit.kind);
  result.id = hit.id;
  result.distance = hit.distance;
  for (int i = 0; i < 3; ++i) {
    result.point[i] = hit.point[i];
    result.normal[i] = hit.normal[i];
  }
  std::memcpy(query_, &result, sizeof(result));
  return result.kind;
}

const char* App::history(uint32_t count) {
  flush();
  historyText_.clear();
  for (const std::string& line : editor_.history(count)) {
    if (!historyText_.empty()) historyText_ += '\n';
    historyText_ += line;
  }
  return historyText_.c_str();
}

uint32_t App::serialize() {
  flush();
  documentText_ = doc::toJson(editor_.document());
  return static_cast<uint32_t>(documentText_.size());
}

uint32_t App::load(const char* text, uint32_t length) {
  flush();
  doc::Document loaded;
  const doc::LoadResult result = doc::fromJson(std::string_view(text, length), loaded);
  if (!result.ok) {
    message_ = result.error;
    return 0;
  }
  message_.clear();
  if (!result.report.clean()) {
    message_ = "Opened with " + std::to_string(result.report.corrected) + " value(s) corrected and " + std::to_string(result.report.removed) +
      " item(s) skipped.";
  }
  const doc::Lot lot = loaded.lot;
  editor_.replace(std::move(loaded));
  scene_.setSelected(doc::kNoObject);
  scene_.frameLot(lot);
  syncScene();
  return 1;
}

void App::newDocument(float width, float depth) {
  flush();
  doc::Document fresh;
  fresh.lot.width = width;
  fresh.lot.depth = depth;
  editor_.replace(std::move(fresh));
  scene_.setSelected(doc::kNoObject);
  scene_.frameLot(editor_.document().lot);
  syncScene();
}

void App::setName(const char* text, uint32_t length) {
  flush();
  editor_.setName(std::string(text, length));
  syncScene();
}

void App::applyInput() {
  InputBlock input;
  std::memcpy(&input, input_, sizeof(input));
  OrbitCamera& camera = scene_.camera();
  if (input.orbitX != 0.0f || input.orbitY != 0.0f) camera.orbit(input.orbitX, input.orbitY);
  if (input.panX != 0.0f || input.panY != 0.0f) camera.pan(input.panX, input.panY);
  if (input.zoom != 0.0f) camera.zoom(input.zoom);
  std::memset(input_, 0, sizeof(InputBlock));
}

uint32_t App::startWalk(uint32_t person) {
  flush();
  if (editor_.inTransaction()) return 0;
  const bool fresh = !scene_.walking();
  scene_.setSelected(doc::kNoObject);
  if (fresh) walkControls_ = {};
  scene_.startWalk(editor_.document(), person, scene_.camera().target);
  if (fresh) renderer_.resetHistory();
  return 1;
}

void App::stopWalk() {
  if (!scene_.walking()) return;
  scene_.stopWalk();
  renderer_.resetHistory();
}

void App::walkInput(float moveX, float moveY, float lookX, float lookY, float zoom, uint32_t flags) {
  const auto safe = [](float v, float most) { return std::isfinite(v) ? std::clamp(v, -most, most) : 0.0f; };
  walkControls_.move = {safe(moveX, 1.0f), safe(moveY, 1.0f)};
  walkControls_.look += glm::vec2(safe(lookX, 3.0f), safe(lookY, 3.0f));
  walkControls_.zoom += safe(zoom, 2.0f);
  walkControls_.jog = flags & kWalkJog;
  walkControls_.firstPerson = flags & kWalkFirstPerson;
  walkControls_.steady = flags & kWalkSteady;
}

void App::placeWalker(float x, float y, float z, float yaw) {
  if (!scene_.walking() || !std::isfinite(x + y + z + yaw)) return;
  scene_.walker().place(scene_.walkWorld(), {x, y, z}, yaw);
  renderer_.resetHistory();
}

uint32_t App::walkState() {
  if (!scene_.walking()) return 0;
  walk::Walker& walker = scene_.walker();
  WalkState state{};
  const glm::vec3 at = walker.position();
  for (int i = 0; i < 3; ++i) state.position[i] = at[i];
  state.heading = walker.heading();
  state.speed = walker.speed();
  state.person = scene_.walkPerson();
  state.ready = scene_.wantedPerson() < 0 ? 1u : 0u;
  state.room = scene_.walkWorld().roomAt(at);
  for (const walk::Door& door : scene_.walkWorld().doors) {
    if (door.open > 0.01f) state.doorsOpen++;
  }
  std::memcpy(query_, &state, sizeof(state));
  return 1;
}

void App::finishCapture(bool ok, std::string_view message) {
  CaptureDoneEvent event{};
  event.ok = ok ? 1u : 0u;
  if (ok) {
    event.width = captureWidth_;
    event.height = captureHeight_;
    event.bytesPerRow = captureBytesPerRow_;
    event.pixels = static_cast<uint32_t>(reinterpret_cast<uintptr_t>(capturePixels_));
    event.bgra = device_.format() == wgpu::TextureFormat::BGRA8Unorm || device_.format() == wgpu::TextureFormat::BGRA8UnormSrgb ? 1u : 0u;
  }
  captureGeneration_++;
  captureBusy_ = false;
  captureRequested_ = false;
  captureTexture_ = nullptr;
  captureReadback_ = nullptr;
  events_.pushWithText(static_cast<uint16_t>(EventType::CaptureDone), &event, sizeof(event), message);
}

void App::releaseCapture() {
  std::free(capturePixels_);
  capturePixels_ = nullptr;
}

void App::runCapture() {
  captureRequested_ = false;
  captureBusy_ = true;
  captureGeneration_++;
  releaseCapture();
  const wgpu::Device& gpu = device_.device();
  captureBytesPerRow_ = (captureWidth_ * 4 + 255u) & ~255u;
  const uint64_t bytes = static_cast<uint64_t>(captureBytesPerRow_) * captureHeight_;

  wgpu::TextureDescriptor texture{};
  texture.label = "capture";
  texture.size = {captureWidth_, captureHeight_, 1};
  texture.format = device_.format();
  texture.usage = wgpu::TextureUsage::RenderAttachment | wgpu::TextureUsage::CopySrc;
  captureTexture_ = gpu.CreateTexture(&texture);
  wgpu::BufferDescriptor buffer{};
  buffer.label = "capture readback";
  buffer.size = bytes;
  buffer.usage = wgpu::BufferUsage::MapRead | wgpu::BufferUsage::CopyDst;
  captureReadback_ = gpu.CreateBuffer(&buffer);
  if (!captureTexture_ || !captureReadback_) {
    finishCapture(false, "Not enough graphics memory for the capture.");
    return;
  }

  const Quality previous = renderer_.quality();
  renderer_.setQuality(device_, Quality::Ultra);
  renderer_.renderOffscreen(device_, scene_, captureTexture_.CreateView(), captureWidth_, captureHeight_, kCaptureSamples);
  renderer_.setQuality(device_, previous);

  wgpu::CommandEncoder encoder = gpu.CreateCommandEncoder();
  wgpu::TexelCopyTextureInfo source{};
  source.texture = captureTexture_;
  wgpu::TexelCopyBufferInfo destination{};
  destination.buffer = captureReadback_;
  destination.layout.bytesPerRow = captureBytesPerRow_;
  destination.layout.rowsPerImage = captureHeight_;
  const wgpu::Extent3D extent{captureWidth_, captureHeight_, 1};
  encoder.CopyTextureToBuffer(&source, &destination, &extent);
  wgpu::CommandBuffer commands = encoder.Finish();
  device_.queue().Submit(1, &commands);

  captureReadback_.MapAsync(wgpu::MapMode::Read, 0, bytes, wgpu::CallbackMode::AllowSpontaneous,
    [](wgpu::MapAsyncStatus status, wgpu::StringView, void* generation) {
      App* app = g_app;
      if (!app || !app->captureBusy_ || !app->captureReadback_) return;
      if (static_cast<uint32_t>(reinterpret_cast<uintptr_t>(generation)) != app->captureGeneration_) return;
      if (status != wgpu::MapAsyncStatus::Success) {
        app->finishCapture(false, "The capture could not be read back from the graphics card.");
        return;
      }
      const size_t size = static_cast<size_t>(app->captureBytesPerRow_) * app->captureHeight_;
      const void* mapped = app->captureReadback_.GetConstMappedRange(0, size);
      app->capturePixels_ = mapped ? static_cast<uint8_t*>(std::malloc(size)) : nullptr;
      if (!app->capturePixels_) {
        app->captureReadback_.Unmap();
        app->finishCapture(false, "Not enough memory to hold the capture.");
        return;
      }
      std::memcpy(app->capturePixels_, mapped, size);
      app->captureReadback_.Unmap();
      app->finishCapture(true, {});
    },
    reinterpret_cast<void*>(static_cast<uintptr_t>(captureGeneration_)));
}

void App::frame(double timeMs) {
  const double started = emscripten_get_now();
  applyCommands();
  const float elapsed = lastFrameMs_ > 0.0 ? static_cast<float>(std::clamp((timeMs - lastFrameMs_) * 0.001, 0.0, 0.1)) : 0.0f;
  lastFrameMs_ = timeMs;
  if (scene_.walking()) {
    scene_.stepWalk(walkControls_, elapsed);
    walkControls_.look = glm::vec2(0.0f);
    walkControls_.zoom = 0.0f;
    std::memset(input_, 0, sizeof(InputBlock));
  } else {
    applyInput();
  }
  scene_.updateVisibility();
  if (!rendererReady_ || device_.state() != DeviceState::Ready) return;
  if (captureRequested_ && !captureBusy_) runCapture();
  wgpu::TextureView target;
  if (!device_.acquire(target)) return;
  renderer_.setTime(static_cast<float>(std::fmod(timeMs * 0.001, 3600.0)));
  const RenderStats stats = renderer_.render(device_, scene_, target);
  device_.present();

  FrameStatsEvent event{frameIndex_++, device_.width(), device_.height(), static_cast<float>(emscripten_get_now() - started),
    stats.draws, stats.triangles};
  events_.push(static_cast<uint16_t>(EventType::FrameStats), &event, sizeof(event));
}

uint32_t App::defineTexture(uint32_t index, const char* key, uint32_t keyLength, const TextureSetInfo& info) {
  if (!key || keyLength == 0 || keyLength > 64 || index >= TextureSets::kMaxSets) return 0;
  renderer_.textures().define(index, std::string(key, keyLength), info);
  return 1;
}

uint32_t App::uploadTexture(uint32_t index, uint32_t kind, int bitmap, uint32_t width, uint32_t height) {
  if (!rendererReady_ || device_.state() != DeviceState::Ready) return 0;
  return renderer_.textures().upload(device_.device(), index, kind, bitmap, width, height) ? 1 : 0;
}

uint32_t App::wantedTextures(uint32_t word) const {
  if (!rendererReady_) return 0;
  return renderer_.wantedTextures(word);
}

uint32_t App::wantedModels(uint32_t word) const {
  if (!rendererReady_) return 0;
  return renderer_.wantedModels(scene_, word);
}

uint32_t App::uploadModel(uint32_t model, const uint8_t* bytes, uint32_t size) {
  if (!rendererReady_ || device_.state() != DeviceState::Ready) return 0;
  return renderer_.uploadModel(device_, model, bytes, size) ? 1 : 0;
}

void App::defineSky(const SkyDefinition& sky) {
  renderer_.defineSky(sky);
}

uint32_t App::uploadSky(int bitmap, uint32_t width, uint32_t height) {
  if (!rendererReady_ || device_.state() != DeviceState::Ready) return 0;
  if (!renderer_.setSkyPanorama(device_, bitmap, width, height)) return 0;
  scene_.sun().elevation = std::asin(std::clamp(renderer_.sky().sunDirection.y, -1.0f, 1.0f));
  return 1;
}

void App::clearSky() { renderer_.clearSky(); }

void App::setCamera(float yaw, float pitch, float distance, float x, float y, float z) {
  OrbitCamera& camera = scene_.camera();
  camera.yaw = yaw;
  camera.pitch = std::clamp(pitch, -0.15f, 1.45f);
  camera.distance = std::clamp(distance, 1.2f, 120.0f);
  camera.target = glm::vec3(x, std::max(y, 0.0f), z);
}

}
