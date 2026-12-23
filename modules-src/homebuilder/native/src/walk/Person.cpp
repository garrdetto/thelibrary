#include "walk/Person.h"

#include <algorithm>
#include <cmath>
#include <cstring>

#include <glm/gtc/matrix_access.hpp>

namespace hb::walk {

namespace {

#include "walk/People.inc"

constexpr uint32_t kMagic = 0x31504248;
constexpr uint32_t kMaxBones = 128;
constexpr uint32_t kMaxVertices = 60000;
constexpr uint32_t kMaxIndices = 240000;
constexpr uint32_t kMaxFrames = 1200;

/** Reads values off the end of a byte range; once it runs short every read is zero and `ok` is false. */
class Reader {
public:
  Reader(const uint8_t* bytes, size_t size) : at_(bytes), left_(size) {}

  template <typename T>
  T take() {
    T value{};
    if (left_ < sizeof(T)) {
      left_ = 0;
      ok = false;
      return value;
    }
    std::memcpy(&value, at_, sizeof(T));
    at_ += sizeof(T);
    left_ -= sizeof(T);
    return value;
  }

  bool has(size_t bytes) const { return ok && left_ >= bytes; }
  size_t left() const { return left_; }
  bool ok = true;

private:
  const uint8_t* at_;
  size_t left_;
};

bool finite(glm::vec3 v) { return std::isfinite(v.x) && std::isfinite(v.y) && std::isfinite(v.z) && glm::dot(v, v) < 1e4f; }

/** The shortest turn from one direction to another. */
glm::quat between(glm::vec3 from, glm::vec3 to) {
  const float a = glm::length(from);
  const float b = glm::length(to);
  if (a < 1e-6f || b < 1e-6f) return glm::quat(1.0f, 0.0f, 0.0f, 0.0f);
  from /= a;
  to /= b;
  const float c = glm::dot(from, to);
  if (c > 0.99999f) return glm::quat(1.0f, 0.0f, 0.0f, 0.0f);
  if (c < -0.9999f) {
    const glm::vec3 side = std::abs(from.x) < 0.9f ? glm::vec3(1.0f, 0.0f, 0.0f) : glm::vec3(0.0f, 1.0f, 0.0f);
    return glm::angleAxis(3.14159265f, glm::normalize(glm::cross(from, side)));
  }
  const glm::vec3 axis = glm::cross(from, to);
  return glm::normalize(glm::quat(1.0f + c, axis.x, axis.y, axis.z));
}

}

uint32_t personCount() { return static_cast<uint32_t>(std::size(kPeople)); }

const PersonInfo& person(uint32_t index) { return kPeople[std::min(index, personCount() - 1)]; }

void blend(Pose& into, const Pose& other, float amount) {
  if (amount <= 0.0f) return;
  into.pelvis = glm::mix(into.pelvis, other.pelvis, amount);
  for (size_t i = 0; i < into.turns.size() && i < other.turns.size(); ++i) {
    glm::quat to = other.turns[i];
    if (glm::dot(into.turns[i], to) < 0.0f) to = -to;
    into.turns[i] = glm::normalize(into.turns[i] * (1.0f - amount) + to * amount);
  }
}

Pose Person::sample(Clip clip, float share) const {
  const Movement& move = movement(clip);
  const float last = static_cast<float>(move.frames.size() - 1);
  const float at = std::clamp(share, 0.0f, 1.0f) * last;
  const size_t i = std::min(static_cast<size_t>(at), move.frames.size() - 1);
  const size_t j = std::min(i + 1, move.frames.size() - 1);
  Pose pose = move.frames[i];
  blend(pose, move.frames[j], at - static_cast<float>(i));
  return pose;
}

std::optional<Person> parsePerson(const uint8_t* bytes, size_t size) {
  Reader in(bytes, size);
  Person out;
  if (in.take<uint32_t>() != kMagic) return std::nullopt;
  const uint32_t bones = in.take<uint32_t>();
  const uint32_t parts = in.take<uint32_t>();
  const uint32_t clips = in.take<uint32_t>();
  const uint32_t roles = in.take<uint32_t>();
  if (!in.ok || bones == 0 || bones > kMaxBones || parts != kPersonParts || clips != out.movements.size() || roles != out.bones.size()) return std::nullopt;
  for (uint32_t& role : out.bones) {
    role = in.take<uint32_t>();
    if (role >= bones) return std::nullopt;
  }
  out.joints.resize(bones);
  for (uint32_t b = 0; b < bones; ++b) {
    Person::Joint& joint = out.joints[b];
    joint.parent = in.take<int32_t>();
    // Parents come first, so one pass down the list places every bone.
    if (joint.parent >= static_cast<int32_t>(b) || joint.parent < -1 || (joint.parent < 0) != (b == 0)) return std::nullopt;
    for (int k = 0; k < 3; ++k) joint.offset[k] = in.take<float>();
    for (int row = 0; row < 3; ++row) {
      for (int column = 0; column < 4; ++column) joint.inverseBind[column][row] = in.take<float>();
    }
    if (!finite(joint.offset)) return std::nullopt;
    for (int column = 0; column < 4; ++column) {
      if (!finite(joint.inverseBind[column])) return std::nullopt;
    }
  }
  std::array<std::pair<uint32_t, uint32_t>, kPersonParts> counts;
  for (auto& [vertices, indices] : counts) {
    vertices = in.take<uint32_t>();
    indices = in.take<uint32_t>();
    if (vertices > kMaxVertices || indices > kMaxIndices || indices % 3 != 0) return std::nullopt;
  }
  std::array<uint32_t, static_cast<size_t>(Clip::Count)> frames{};
  for (size_t c = 0; c < frames.size(); ++c) {
    Person::Movement& move = out.movements[c];
    frames[c] = in.take<uint32_t>();
    const float rate = in.take<float>();
    move.stride = in.take<float>();
    move.loops = in.take<uint32_t>() != 0;
    if (frames[c] < 2 || frames[c] > kMaxFrames || !(rate >= 1.0f && rate <= 240.0f) || !(move.stride >= 0.0f && move.stride < 20.0f)) return std::nullopt;
    move.seconds = static_cast<float>(frames[c] - 1) / rate;
  }
  if (!in.ok) return std::nullopt;
  for (uint32_t p = 0; p < kPersonParts; ++p) {
    const auto [vertices, indices] = counts[p];
    if (!in.has(static_cast<size_t>(vertices) * 40u + static_cast<size_t>(indices) * 4u)) return std::nullopt;
    Person::Part& part = out.parts[p];
    part.vertices.resize(vertices);
    for (Person::SkinVertex& v : part.vertices) {
      v = in.take<Person::SkinVertex>();
      if (!finite(v.position) || !finite(v.normal) || !std::isfinite(v.uv.x) || !std::isfinite(v.uv.y)) return std::nullopt;
      for (const uint8_t joint : v.joints) {
        if (joint >= bones) return std::nullopt;
      }
    }
    part.indices.resize(indices);
    for (uint32_t& index : part.indices) {
      index = in.take<uint32_t>();
      if (index >= vertices) return std::nullopt;
    }
  }
  for (size_t c = 0; c < frames.size(); ++c) {
    if (!in.has(static_cast<size_t>(frames[c]) * (12u + 8u * bones))) return std::nullopt;
    out.movements[c].frames.resize(frames[c]);
    for (Pose& pose : out.movements[c].frames) {
      for (int k = 0; k < 3; ++k) pose.pelvis[k] = in.take<float>();
      if (!finite(pose.pelvis)) return std::nullopt;
      pose.turns.resize(bones);
      for (glm::quat& turn : pose.turns) {
        std::array<float, 4> v{};
        for (float& value : v) value = static_cast<float>(in.take<int16_t>()) / 32767.0f;
        turn = glm::quat(v[3], v[0], v[1], v[2]);
        const float length = glm::length(turn);
        turn = length > 1e-3f ? turn / length : glm::quat(1.0f, 0.0f, 0.0f, 0.0f);
      }
    }
  }
  if (!in.ok || in.left() != 0) return std::nullopt;

  Rig rig;
  for (Person::Movement& move : out.movements) {
    if (!move.loops || move.stride <= 0.0f) continue;
    float best = -1e9f;
    for (size_t f = 0; f + 1 < move.frames.size(); ++f) {
      rig.solve(out, move.frames[f]);
      const float ahead = rig.places[out.bone(Bone::LFoot)].z - rig.places[out.bone(Bone::RFoot)].z;
      if (ahead <= best) continue;
      best = ahead;
      move.leftFoot = static_cast<float>(f) / static_cast<float>(move.frames.size() - 1);
    }
  }
  return out;
}

void Rig::solve(const Person& person, const Pose& pose) {
  const size_t count = person.joints.size();
  places.resize(count);
  turns.resize(count);
  for (size_t b = 0; b < count; ++b) {
    const Person::Joint& joint = person.joints[b];
    if (joint.parent < 0) {
      places[b] = pose.pelvis;
      turns[b] = pose.turns[b];
      continue;
    }
    const size_t parent = static_cast<size_t>(joint.parent);
    places[b] = places[parent] + turns[parent] * joint.offset;
    turns[b] = turns[parent] * pose.turns[b];
  }
}

void Rig::reach(const Person& person, Pose& pose, Bone upper, Bone lower, Bone end, glm::vec3 target, float amount) {
  if (amount <= 0.0f) return;
  const uint32_t a = person.bone(upper);
  const uint32_t b = person.bone(lower);
  const uint32_t c = person.bone(end);
  const glm::vec3 pa = places[a];
  const glm::vec3 pb = places[b];
  const glm::vec3 pc = places[c];
  const glm::vec3 goal = glm::mix(pc, target, std::min(amount, 1.0f));
  const float lab = glm::length(pb - pa);
  const float lbc = glm::length(pc - pb);
  const glm::vec3 to = goal - pa;
  const float span = glm::length(to);
  if (lab < 1e-4f || lbc < 1e-4f || span < 1e-4f) return;
  const glm::vec3 direction = to / span;
  const float distance = std::clamp(span, std::abs(lab - lbc) + 1e-3f, (lab + lbc) * 0.999f);
  // The middle joint stays on the side of the line it already bends to.
  glm::vec3 side = pb - pa;
  side -= direction * glm::dot(side, direction);
  const float bend = glm::length(side);
  if (bend < 1e-4f) return;
  side /= bend;
  const float along = (lab * lab + distance * distance - lbc * lbc) / (2.0f * distance);
  const float out = std::sqrt(std::max(lab * lab - along * along, 0.0f));
  const glm::vec3 elbow = pa + direction * along + side * out;
  const glm::vec3 hand = pa + direction * distance;

  const glm::quat endTurn = turns[c];
  const glm::quat upperTurn = between(pb - pa, elbow - pa) * turns[a];
  const glm::quat lowerTurn = between(upperTurn * glm::conjugate(turns[a]) * (pc - pb), hand - elbow) * upperTurn * glm::conjugate(turns[a]) * turns[b];
  const int32_t parent = person.joints[a].parent;
  pose.turns[a] = glm::normalize(glm::conjugate(parent >= 0 ? turns[static_cast<size_t>(parent)] : glm::quat(1.0f, 0.0f, 0.0f, 0.0f)) * upperTurn);
  // Bones between the named ones (twist bones) hang off these, so the pose is solved again from the top.
  pose.turns[b] = glm::normalize(glm::conjugate(upperTurn) * lowerTurn);
  pose.turns[c] = glm::normalize(glm::conjugate(lowerTurn) * endTurn);
  solve(person, pose);
}

void skin(const Person& person, const Rig& rig, std::array<MeshData, kPersonParts>& meshes) {
  std::vector<glm::mat4x3> bones(person.joints.size());
  for (size_t b = 0; b < bones.size(); ++b) {
    const glm::mat3 turn = glm::mat3_cast(rig.turns[b]);
    const glm::mat4x3& bind = person.joints[b].inverseBind;
    for (int column = 0; column < 4; ++column) bones[b][column] = turn * bind[column];
    bones[b][3] += rig.places[b];
  }
  for (uint32_t p = 0; p < kPersonParts; ++p) {
    const Person::Part& part = person.parts[p];
    MeshData& mesh = meshes[p];
    if (mesh.vertices.size() != part.vertices.size() || mesh.indices.size() != part.indices.size()) {
      mesh.vertices.resize(part.vertices.size());
      for (size_t i = 0; i < part.vertices.size(); ++i) mesh.vertices[i].uv = part.vertices[i].uv;
      mesh.indices = part.indices;
    }
    for (size_t i = 0; i < part.vertices.size(); ++i) {
      const Person::SkinVertex& v = part.vertices[i];
      glm::vec3 position(0.0f);
      glm::vec3 normal(0.0f);
      for (int k = 0; k < 4; ++k) {
        if (v.weights[static_cast<size_t>(k)] == 0) continue;
        const float w = static_cast<float>(v.weights[static_cast<size_t>(k)]) / 255.0f;
        const glm::mat4x3& m = bones[v.joints[static_cast<size_t>(k)]];
        position += (m[0] * v.position.x + m[1] * v.position.y + m[2] * v.position.z + m[3]) * w;
        normal += (m[0] * v.normal.x + m[1] * v.normal.y + m[2] * v.normal.z) * w;
      }
      const float length = glm::length(normal);
      mesh.vertices[i].position = position;
      mesh.vertices[i].normal = length > 1e-6f ? normal / length : v.normal;
    }
  }
}

}
