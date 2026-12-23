#pragma once

#include <array>
#include <cstdint>
#include <optional>
#include <vector>

#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>

#include "render/MeshData.h"

namespace hb::walk {

/** A person's look: their key in the asset manifest and the texture set of their body, head and hair (null when they have no hair part). */
constexpr uint32_t kPersonParts = 3;
struct PersonInfo {
  const char* key;
  const char* sets[kPersonParts];
};
uint32_t personCount();
const PersonInfo& person(uint32_t index);

/** The bones the engine moves by name, in the order scripts/homebuilder/people.py writes them. */
enum class Bone : uint32_t {
  Pelvis, Spine, Spine1, Spine2, Neck, Head, LClavicle, LUpperArm, LForearm, LHand, RClavicle, RUpperArm, RForearm, RHand,
  LThigh, LCalf, LFoot, LToe, RThigh, RCalf, RFoot, RToe, Count
};

enum class Clip : uint32_t { Idle, Walk, Run, TurnLeft, TurnRight, LookAround, Count };

/** Where the pelvis is and how each bone is turned from its parent. */
struct Pose {
  glm::vec3 pelvis{0.0f};
  std::vector<glm::quat> turns;
};

void blend(Pose& into, const Pose& other, float amount);

/** A person read from their file: skeleton, skin and movements. */
struct Person {
  struct Joint {
    int32_t parent = -1;
    glm::vec3 offset{0.0f};
    glm::mat4x3 inverseBind{1.0f};
  };
  struct SkinVertex {
    glm::vec3 position;
    glm::vec3 normal;
    glm::vec2 uv;
    std::array<uint8_t, 4> joints;
    std::array<uint8_t, 4> weights;
  };
  struct Part {
    std::vector<SkinVertex> vertices;
    std::vector<uint32_t> indices;
  };
  struct Movement {
    float seconds = 1.0f;
    /** Metres one loop covers; 0 for movements on the spot. */
    float stride = 0.0f;
    bool loops = false;
    /** Where in the loop the left foot is furthest forward, so walking and jogging blend in step. */
    float leftFoot = 0.0f;
    std::vector<Pose> frames;
  };

  std::vector<Joint> joints;
  std::array<uint32_t, static_cast<size_t>(Bone::Count)> bones{};
  std::array<Part, kPersonParts> parts;
  std::array<Movement, static_cast<size_t>(Clip::Count)> movements;

  uint32_t bone(Bone b) const { return bones[static_cast<size_t>(b)]; }
  const Movement& movement(Clip c) const { return movements[static_cast<size_t>(c)]; }
  /** The movement at `share` (0 to 1) of its length. */
  Pose sample(Clip clip, float share) const;
};

/** Reads person.bin (scripts/homebuilder/people.py). The bytes come from the network: every count and index is checked. */
std::optional<Person> parsePerson(const uint8_t* bytes, size_t size);

/** A pose worked out in the person's own frame: each bone's place and heading. */
struct Rig {
  std::vector<glm::vec3> places;
  std::vector<glm::quat> turns;

  void solve(const Person& person, const Pose& pose);
  /** Bends the two bones above `end` so that it reaches `target`, by `amount`; the bend keeps its plane. The end bone keeps its heading. */
  void reach(const Person& person, Pose& pose, Bone upper, Bone lower, Bone end, glm::vec3 target, float amount);
};

/** Writes the skinned mesh of each part. `meshes` keep their indices and UVs between frames. */
void skin(const Person& person, const Rig& rig, std::array<MeshData, kPersonParts>& meshes);

}
