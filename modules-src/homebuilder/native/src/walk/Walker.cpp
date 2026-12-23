#include "walk/Walker.h"

#include <algorithm>
#include <cmath>

#include <glm/gtc/constants.hpp>

namespace hb::walk {

namespace {

constexpr float kWalkSpeed = 1.4f;
constexpr float kJogSpeed = 3.2f;
constexpr float kEyeHeight = 1.64f;
constexpr float kHandleHeight = 0.95f;

/** Eases a value toward another at `rate` per second, the same at any frame rate. */
float toward(float value, float to, float rate, float dt) { return value + (to - value) * (1.0f - std::exp(-rate * dt)); }

float wrap(float angle) { return angle - glm::two_pi<float>() * std::round(angle / glm::two_pi<float>()); }

glm::vec3 ahead(float yaw) { return {std::sin(yaw), 0.0f, std::cos(yaw)}; }

float fract(float v) { return v - std::floor(v); }

/** Turns a bone about axes of the body's own frame, on top of its pose. */
void twist(const Person& person, Pose& pose, Rig& rig, Bone bone, float yaw, float pitch) {
  const uint32_t b = person.bone(bone);
  const int32_t parent = person.joints[b].parent;
  if (parent < 0) return;
  const glm::quat by = glm::angleAxis(yaw, glm::vec3(0.0f, 1.0f, 0.0f)) * glm::angleAxis(-pitch, glm::vec3(1.0f, 0.0f, 0.0f));
  pose.turns[b] = glm::normalize(glm::conjugate(rig.turns[static_cast<size_t>(parent)]) * by * rig.turns[b]);
  rig.solve(person, pose);
}

}

glm::vec3 Walker::lookDirection() const {
  const float c = std::cos(viewPitch_);
  return {std::sin(viewYaw_) * c, std::sin(viewPitch_), std::cos(viewYaw_) * c};
}

void Walker::start(const World& world, glm::vec3 near) {
  glm::vec3 at(0.0f);
  float yaw = 0.0f;
  world.start(near, at, yaw);
  place(world, at, yaw);
}

void Walker::place(const World& world, glm::vec3 at, float yaw) {
  at_ = at;
  const float floor = world.floorAt(at);
  if (floor > kNoFloor) at_.y = floor;
  height_ = at_.y;
  velocity_ = glm::vec2(0.0f);
  speed_ = 0.0f;
  heading_ = viewYaw_ = yaw;
  viewPitch_ = -0.12f;
  distance_ = wantedDistance_;
  phase_ = idle_ = moving_ = jogging_ = looking_ = restless_ = drop_ = 0.0f;
  feetLift_ = reach_ = {0.0f, 0.0f};
  gaze_ = glm::vec2(0.0f);
  follow(world, Controls{.firstPerson = firstPerson_}, 1.0f);
}

glm::vec3 Walker::toLocal(glm::vec3 world) const {
  const glm::vec3 d = world - position();
  const float c = std::cos(heading_);
  const float s = std::sin(heading_);
  return {c * d.x - s * d.z, d.y, s * d.x + c * d.z};
}

void Walker::step(World& world, const Controls& controls, float dt) {
  dt = std::clamp(dt, 0.0f, 0.1f);
  viewYaw_ = wrap(viewYaw_ - controls.look.x);
  viewPitch_ = std::clamp(viewPitch_ + controls.look.y, -1.35f, 1.2f);
  wantedDistance_ = std::clamp(wantedDistance_ * std::exp(controls.zoom), 1.2f, 7.0f);
  firstPerson_ = controls.firstPerson;

  glm::vec2 wish(0.0f);
  const float asked = std::min(glm::length(controls.move), 1.0f);
  if (asked > 0.05f) {
    const glm::vec3 forward = ahead(viewYaw_);
    const glm::vec2 f(forward.x, forward.z);
    const glm::vec2 right(-f.y, f.x);
    wish = glm::normalize(f * controls.move.y + right * controls.move.x);
    float speed = asked * (controls.jog ? kJogSpeed : kWalkSpeed);
    // Stairs are climbed slower, and a door still opening is waited for.
    const float next = world.floorAt(at_ + glm::vec3(wish.x, 0.0f, wish.y) * 0.32f);
    const float rise = std::abs(next - at_.y);
    if (rise > 0.1f && rise < 0.45f) speed *= 0.62f;
    for (const Door& door : world.doors) {
      if (door.doorway.garage || std::abs(at_.y - door.doorway.middle.y) > 0.8f) continue;
      const float away = glm::distance(glm::vec2(door.doorway.middle.x, door.doorway.middle.z), glm::vec2(at_.x, at_.z));
      if (door.wanted && !door.passable() && away < door.doorway.half + 1.1f) speed = std::min(speed, 0.6f);
      // Drawing it shut behind them.
      if (!door.wanted && !controls.jog && door.open > 0.45f && away < door.keep + 0.5f) speed = std::min(speed, 0.65f);
    }
    wish *= speed;
  }
  const float rate = glm::length(wish) > glm::length(velocity_) ? 6.0f : 9.0f;
  velocity_.x = toward(velocity_.x, wish.x, rate, dt);
  velocity_.y = toward(velocity_.y, wish.y, rate, dt);
  if (glm::length(velocity_) < 0.02f) velocity_ = glm::vec2(0.0f);

  world.stepDoors(dt, at_, asked > 0.05f ? wish : glm::vec2(0.0f));
  const glm::vec3 before = at_;
  at_ = world.walk(at_, (velocity_ + world.guide(at_, velocity_)) * dt);
  const glm::vec2 moved(at_.x - before.x, at_.z - before.z);
  if (dt > 1e-4f) speed_ = toward(speed_, glm::length(moved) / dt, 14.0f, dt);
  height_ = toward(height_, at_.y, 11.0f, dt);

  const float old = heading_;
  if (firstPerson_) {
    // The body follows the eyes, a little behind them.
    const float off = wrap(viewYaw_ - heading_);
    if (asked > 0.05f || std::abs(off) > 0.9f) heading_ = wrap(heading_ + off * (1.0f - std::exp(-9.0f * dt)));
  } else if (asked > 0.05f) {
    const float off = wrap(std::atan2(wish.x, wish.y) - heading_);
    const float most = 7.5f * dt;
    heading_ = wrap(heading_ + std::clamp(off * (1.0f - std::exp(-11.0f * dt)), -most, most));
  }
  turning_ = dt > 1e-4f ? toward(turning_, wrap(heading_ - old) / dt, 10.0f, dt) : turning_;
  follow(world, controls, dt);
}

void Walker::follow(const World& world, const Controls& controls, float dt) {
  const glm::vec3 look = lookDirection();
  if (firstPerson_) {
    const float bob = controls.steady ? 0.0f : std::sin(phase_ * glm::two_pi<float>() * 2.0f) * 0.014f * moving_;
    eye_ = position() + glm::vec3(0.0f, kEyeHeight + bob, 0.0f) + ahead(viewYaw_) * 0.06f;
    return;
  }
  // Over the shoulder, drawn in where a wall or ceiling is in the way.
  const glm::vec3 right(-std::cos(viewYaw_), 0.0f, std::sin(viewYaw_));
  const glm::vec3 up = glm::cross(right, look);
  glm::vec3 pivot = position() + glm::vec3(0.0f, 1.42f, 0.0f);
  const float shoulder = 0.34f * std::clamp(wantedDistance_ / 2.7f, 0.5f, 1.0f);
  pivot += right * std::max(world.clearance(pivot, right, shoulder + 0.15f) - 0.15f, 0.0f);
  float room = wantedDistance_;
  for (const glm::vec2 corner : {glm::vec2(0.0f), glm::vec2(1.0f, 1.0f), glm::vec2(-1.0f, 1.0f), glm::vec2(1.0f, -1.0f), glm::vec2(-1.0f, -1.0f)}) {
    const glm::vec3 end = -look * wantedDistance_ + (right * corner.x * 0.16f + up * corner.y * 0.1f);
    const float length = glm::length(end);
    room = std::min(room, world.clearance(pivot, end / length, length) / length * wantedDistance_ - 0.08f);
  }
  room = std::max(room, 0.05f);
  distance_ = room < distance_ ? toward(distance_, room, 28.0f, dt) : toward(distance_, room, 3.5f, dt);
  distance_ = std::min(distance_, room);
  eye_ = pivot - look * distance_;
}

void Walker::animate(const World& world, const Person& person, float dt) {
  dt = std::clamp(dt, 0.0f, 0.1f);
  const Person::Movement& walk = person.movement(Clip::Walk);
  const Person::Movement& run = person.movement(Clip::Run);
  const float walkPace = std::max(walk.stride / walk.seconds, 0.3f);
  const float runPace = std::max(run.stride / run.seconds, walkPace + 0.3f);
  // Turning on the spot still takes steps.
  const float shuffle = std::clamp(std::abs(turning_) / 2.5f, 0.0f, 1.0f) * 0.4f;
  moving_ = toward(moving_, std::max(std::clamp(speed_ / 0.8f, 0.0f, 1.0f), shuffle), 9.0f, dt);
  jogging_ = toward(jogging_, glm::smoothstep(walkPace * 1.25f, glm::mix(walkPace, runPace, 0.85f), speed_), 7.0f, dt);
  const float stride = std::max(glm::mix(walk.stride, run.stride, jogging_) * glm::mix(0.55f, 1.0f, std::clamp(speed_ / walkPace, 0.0f, 1.0f)), 0.3f);
  phase_ = fract(phase_ + std::max(speed_, shuffle * 1.2f) * dt / stride);

  const Person::Movement& breathe = person.movement(Clip::Idle);
  const Person::Movement& around = person.movement(Clip::LookAround);
  idle_ = fract(idle_ + dt / breathe.seconds);
  restless_ = moving_ < 0.05f ? restless_ + dt : 0.0f;
  const float since = restless_ - 7.0f;
  const float cycle = around.seconds + 11.0f;
  const float within = since > 0.0f ? std::fmod(since, cycle) : cycle;
  looking_ = toward(looking_, within < around.seconds - 0.5f ? 1.0f : 0.0f, 3.5f, dt);

  Pose pose = person.sample(Clip::Idle, idle_);
  if (looking_ > 0.01f) blend(pose, person.sample(Clip::LookAround, std::min(within / around.seconds, 1.0f)), looking_);
  if (moving_ > 0.005f) {
    Pose going = person.sample(Clip::Walk, fract(phase_ + walk.leftFoot));
    if (jogging_ > 0.01f) blend(going, person.sample(Clip::Run, fract(phase_ + run.leftFoot)), jogging_);
    blend(pose, going, moving_);
  }
  rig_.solve(person, pose);

  // Feet: each stands on the floor under it, and the hips sink so the lower one reaches.
  const glm::vec3 base = position();
  const float c = std::cos(heading_);
  const float s = std::sin(heading_);
  const auto toWorld = [&](glm::vec3 p) { return base + glm::vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); };
  constexpr Bone kFeet[2] = {Bone::LFoot, Bone::RFoot};
  constexpr Bone kToes[2] = {Bone::LToe, Bone::RToe};
  for (size_t i = 0; i < 2; ++i) {
    const glm::vec3 heel = toWorld(rig_.places[person.bone(kFeet[i])]);
    const glm::vec3 toe = toWorld(rig_.places[person.bone(kToes[i])]);
    float floor = kNoFloor;
    for (const glm::vec3 p : {heel, toe}) floor = std::max(floor, world.floorAt({p.x, at_.y, p.z}));
    const float lift = floor - height_;
    feetLift_[i] = toward(feetLift_[i], std::abs(lift) < 0.45f ? lift : 0.0f, 16.0f, dt);
  }
  drop_ = toward(drop_, std::min({feetLift_[0], feetLift_[1], 0.0f}), 14.0f, dt);
  if (std::abs(feetLift_[0]) + std::abs(feetLift_[1]) + std::abs(drop_) > 0.004f) {
    const glm::vec3 left = rig_.places[person.bone(Bone::LFoot)] + glm::vec3(0.0f, feetLift_[0], 0.0f);
    const glm::vec3 right = rig_.places[person.bone(Bone::RFoot)] + glm::vec3(0.0f, feetLift_[1], 0.0f);
    pose.pelvis.y += drop_;
    rig_.solve(person, pose);
    rig_.reach(person, pose, Bone::LThigh, Bone::LCalf, Bone::LFoot, left, 1.0f);
    rig_.reach(person, pose, Bone::RThigh, Bone::RCalf, Bone::RFoot, right, 1.0f);
  }

  // A hand for the nearest door that is moving: pushing it open, then drawing it shut behind.
  std::array<float, 2> wanted{0.0f, 0.0f};
  bool attending = false;
  glm::vec3 attend(0.0f);
  float nearest = 1.0f;
  for (const Door& door : world.doors) {
    if (door.doorway.garage) continue;
    const glm::vec2 normal2(-door.doorway.along.y, door.doorway.along.x);
    const float side = glm::dot(glm::vec2(at_.x - door.doorway.middle.x, at_.z - door.doorway.middle.z), normal2) >= 0.0f ? 1.0f : -1.0f;
    const bool opening = door.wanted && door.open < 0.92f;
    const bool passing = door.wanted && side == door.swing;
    const bool closing = !door.wanted && door.open > 0.02f;
    if (!opening && !passing && !closing) continue;
    for (const uint32_t index : door.leaves) {
      const arch::Leaf& leaf = world.leaves()[index];
      if (leaf.motion == arch::LeafMotion::Roll || leaf.width < 0.25f) continue;
      const glm::vec3 grip = leaf.pivot + leaf.along * (leaf.width - 0.09f) + glm::vec3(0.0f, kHandleHeight, 0.0f) + leaf.normal * (side * 0.08f);
      const glm::vec3 local = toLocal(glm::vec3(arch::leafPose(leaf, door.eased(), door.swing) * glm::vec4(grip, 1.0f)));
      const size_t hand = local.x > 0.0f ? 0 : 1;
      const glm::vec3 shoulder = rig_.places[person.bone(hand == 0 ? Bone::LUpperArm : Bone::RUpperArm)];
      const float away = glm::distance(local, shoulder);
      if (away > nearest || local.z < -0.35f) continue;
      nearest = away;
      const float strength = 1.0f - glm::smoothstep(0.7f, 0.92f, away);
      wanted = {0.0f, 0.0f};
      wanted[hand] = strength;
      // The wrist stops a palm short of the handle.
      const glm::vec3 target = local + (shoulder - local) / std::max(away, 0.05f) * 0.1f;
      handAt_[hand] = reach_[hand] < 0.05f ? target : glm::mix(handAt_[hand], target, 1.0f - std::exp(-24.0f * dt));
      attending = strength > 0.2f;
      attend = local;
    }
  }
  for (size_t i = 0; i < 2; ++i) {
    reach_[i] = toward(reach_[i], wanted[i], wanted[i] > reach_[i] ? 11.0f : 6.0f, dt);
    if (reach_[i] < 0.01f) continue;
    const float amount = reach_[i] * reach_[i] * (3.0f - 2.0f * reach_[i]);
    if (i == 0) rig_.reach(person, pose, Bone::LUpperArm, Bone::LForearm, Bone::LHand, handAt_[0], amount);
    else rig_.reach(person, pose, Bone::RUpperArm, Bone::RForearm, Bone::RHand, handAt_[1], amount);
  }

  // Eyes on the door in hand, else where the view points when that is ahead of them.
  glm::vec2 gaze(0.0f);
  if (attending) {
    gaze = {std::atan2(attend.x, std::max(attend.z, 0.15f)) * 0.6f, -0.22f};
  } else {
    const float off = wrap(viewYaw_ - heading_);
    if (std::abs(off) < 1.9f) gaze = {off, viewPitch_ * 0.6f};
  }
  gaze.x = std::clamp(gaze.x, -0.95f, 0.95f);
  gaze.y = std::clamp(gaze.y, -0.45f, 0.4f);
  gaze_.x = toward(gaze_.x, gaze.x, 5.0f, dt);
  gaze_.y = toward(gaze_.y, gaze.y, 5.0f, dt);
  if (glm::length(gaze_) > 0.01f) {
    twist(person, pose, rig_, Bone::Neck, gaze_.x * 0.4f, gaze_.y * 0.4f);
    twist(person, pose, rig_, Bone::Head, gaze_.x * 0.45f, gaze_.y * 0.5f);
  }
}

}
