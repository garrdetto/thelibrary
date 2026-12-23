#pragma once

#include <array>

#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>

#include "walk/Person.h"
#include "walk/World.h"

namespace hb::walk {

/** What the player asks for this frame. `move` is relative to where they look: x right, y ahead, at most 1 long. */
struct Controls {
  glm::vec2 move{0.0f};
  /** Turn of the view in radians: x to the right, y up. */
  glm::vec2 look{0.0f};
  float zoom = 0.0f;
  bool jog = false;
  bool firstPerson = false;
  /** Reduced motion: no head bob, and the camera follows without swaying. */
  bool steady = false;
};

/** Someone walking round the property: where they are, how they move, and the camera that follows them. */
class Walker {
public:
  void start(const World& world, glm::vec3 near);
  void place(const World& world, glm::vec3 at, float yaw);
  void step(World& world, const Controls& controls, float dt);
  /** Poses the body for this moment: walking in step, feet on the floor, a hand on the door, eyes where the view looks. */
  void animate(const World& world, const Person& person, float dt);

  glm::vec3 position() const { return {at_.x, height_, at_.z}; }
  float heading() const { return heading_; }
  float speed() const { return speed_; }
  bool firstPerson() const { return firstPerson_; }
  /** Whether the camera is far enough back to see the body. */
  bool bodyShown() const { return !firstPerson_ && distance_ > 0.55f; }
  glm::vec3 eye() const { return eye_; }
  glm::vec3 lookDirection() const;
  const Rig& rig() const { return rig_; }
  glm::vec3 feet() const { return at_; }

private:
  void follow(const World& world, const Controls& controls, float dt);
  glm::vec3 toLocal(glm::vec3 world) const;

  glm::vec3 at_{0.0f};
  /** The height drawn: the floor's, eased over steps. */
  float height_ = 0.0f;
  glm::vec2 velocity_{0.0f};
  float speed_ = 0.0f;
  float heading_ = 0.0f;
  float turning_ = 0.0f;
  float viewYaw_ = 0.0f;
  float viewPitch_ = -0.12f;
  float wantedDistance_ = 2.9f;
  float distance_ = 2.9f;
  bool firstPerson_ = false;
  glm::vec3 eye_{0.0f};

  float phase_ = 0.0f;
  float idle_ = 0.0f;
  float moving_ = 0.0f;
  float jogging_ = 0.0f;
  float looking_ = 0.0f;
  float restless_ = 0.0f;
  std::array<float, 2> feetLift_{0.0f, 0.0f};
  float drop_ = 0.0f;
  std::array<float, 2> reach_{0.0f, 0.0f};
  std::array<glm::vec3, 2> handAt_{glm::vec3(0.0f), glm::vec3(0.0f)};
  glm::vec2 gaze_{0.0f};
  Rig rig_;
};

}
