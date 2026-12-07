#include "engine.h"

Player player;

namespace {
constexpr float EYE_HEIGHT = 1.7f;
constexpr float RADIUS = 0.42f;
constexpr float HEIGHT = 1.8f;
constexpr float WALK_SPEED = 6.0f;
constexpr float SPRINT_SPEED = 9.5f;
constexpr float AIM_SPEED = 4.2f;
constexpr float JUMP_SPEED = 7.5f;
constexpr float GRAVITY = -20.0f;
constexpr float GROUND_ACCEL = 62.0f;
constexpr float GROUND_DECEL = 48.0f;
constexpr float AIR_ACCEL = 16.0f;
constexpr float PITCH_LIMIT = 1.45f;
constexpr float COYOTE_TIME = 0.1f;
constexpr float JUMP_BUFFER = 0.12f;
constexpr float GROUND_SNAP = 0.14f;
constexpr float FALL_LIMIT = -30.0f;
constexpr float STEP_LENGTH = 2.3f;
constexpr float MAX_STEP = 1.0f / 120.0f;

float recoilPending = 0.0f;
float recoilYawPending = 0.0f;
float recoilRecover = 10.0f;
float landSpring = 0.0f;
bool jumpHeld = false;

void stepOnce(float dt) {
  u32 keys = player.alive ? player.keys : 0;
  float forward = ((keys & K_FORWARD) ? 1.0f : 0.0f) - ((keys & K_BACK) ? 1.0f : 0.0f);
  float strafe = ((keys & K_RIGHT) ? 1.0f : 0.0f) - ((keys & K_LEFT) ? 1.0f : 0.0f);
  float sy = m_sin(player.yaw), cy = m_cos(player.yaw);
  Vec3 wish = {sy * forward - cy * strafe, 0.0f, cy * forward + sy * strafe};
  float wishLen = length(wish);
  if (wishLen > 1.0f) wish *= 1.0f / wishLen;
  bool aiming = (keys & K_AIM) != 0;
  player.sprinting = (keys & K_SPRINT) && forward > 0.0f && !aiming;
  float top = aiming ? AIM_SPEED : (player.sprinting ? SPRINT_SPEED : WALK_SPEED);
  Vec3 target = wish * top;

  Vec3 flat = {player.velocity.x, 0.0f, player.velocity.z};
  Vec3 change = target - flat;
  float rate = player.grounded ? (wishLen > 0.01f ? GROUND_ACCEL : GROUND_DECEL) : AIR_ACCEL;
  float maxChange = rate * dt;
  float changeLen = length(change);
  if (changeLen > maxChange) change *= maxChange / changeLen;
  if (!player.grounded && wishLen < 0.01f) change = {0, 0, 0};
  player.velocity.x += change.x;
  player.velocity.z += change.z;

  player.jumpBuffer = maxf(0.0f, player.jumpBuffer - dt);
  player.sinceGrounded = player.grounded ? 0.0f : player.sinceGrounded + dt;
  if (player.alive && player.jumpBuffer > 0.0f && player.sinceGrounded <= COYOTE_TIME && player.velocity.y <= 0.5f) {
    player.velocity.y = JUMP_SPEED;
    player.grounded = false;
    player.sinceGrounded = COYOTE_TIME + 1.0f;
    player.jumpBuffer = 0.0f;
    playSound(SND_JUMP, 0, player.feet, 0.5f);
  }
  bool wasGrounded = player.grounded;
  float fallSpeed = player.velocity.y;
  player.velocity.y += GRAVITY * dt;

  player.feet += player.velocity * dt;
  bool grounded = false;
  resolveCapsule(player.feet, RADIUS, HEIGHT, player.velocity, grounded, nullptr);
  if (!grounded && wasGrounded && player.velocity.y <= 0.0f) {
    Vec3 saved = player.feet;
    Vec3 savedVelocity = player.velocity;
    player.feet.y -= GROUND_SNAP;
    bool snapped = false;
    resolveCapsule(player.feet, RADIUS, HEIGHT, player.velocity, snapped, nullptr);
    if (snapped) {
      grounded = true;
      player.velocity.y = 0.0f;
    } else {
      player.feet = saved;
      player.velocity = savedVelocity;
    }
  }
  if (grounded && !wasGrounded) {
    float impact = -fallSpeed;
    if (impact > 3.0f) {
      landSpring -= minf(impact * 0.018f, 0.16f);
      playSound(SND_LAND, 0, player.feet, saturate(impact / 14.0f));
    }
  }
  player.grounded = grounded;

  if (player.feet.y < FALL_LIMIT) playerRespawn(player.spawn, player.spawnYaw);

  float horizontal = sqrtf_(player.velocity.x * player.velocity.x + player.velocity.z * player.velocity.z);
  player.speed = horizontal;
  if (player.grounded && horizontal > 1.0f) {
    player.stepClock += horizontal * dt;
    if (player.stepClock >= STEP_LENGTH) {
      player.stepClock -= STEP_LENGTH;
      playSound(SND_STEP, (int)(rng.next() & 3), player.feet, player.sprinting ? 0.45f : 0.3f);
    }
  }
}
}

void playerInit() {
  memset(&player, 0, sizeof(player));
  player.alive = true;
  player.sensitivity = 1.0f;
  player.spawn = {0, 0, -45};
}

void playerRespawn(const Vec3& feet, float yaw) {
  player.spawn = feet;
  player.spawnYaw = yaw;
  player.feet = feet;
  player.velocity = {0, 0, 0};
  player.yaw = yaw;
  player.pitch = 0.0f;
  player.recoilTarget = 0.0f;
  recoilPending = 0.0f;
  recoilYawPending = 0.0f;
  player.grounded = false;
  player.landDip = 0.0f;
  landSpring = 0.0f;
  player.shake = 0.0f;
}

void playerLook(float dx, float dy) {
  float zoom = maxf(1.0f, host.zoom);
  float scale = 0.0022f * player.sensitivity / zoom;
  player.yaw = wrapAngle(player.yaw - dx * scale);
  float before = player.pitch;
  player.pitch = clampf(player.pitch + dy * scale, -PITCH_LIMIT, PITCH_LIMIT);
  if (dy > 0.0f) player.recoilTarget = maxf(0.0f, player.recoilTarget - (player.pitch - before));
  player.lookDX += dx * scale;
  player.lookDY += dy * scale;
}

void playerKick(float pitch, float yaw, float recover) {
  recoilPending += pitch;
  recoilYawPending += yaw;
  recoilRecover = recover;
}

void playerUpdate(float dt) {
  if ((player.keys & K_JUMP) && !jumpHeld) player.jumpBuffer = JUMP_BUFFER;
  jumpHeld = (player.keys & K_JUMP) != 0;

  float applied = recoilPending * minf(1.0f, dt * 38.0f);
  recoilPending -= applied;
  player.pitch = clampf(player.pitch - applied, -PITCH_LIMIT, PITCH_LIMIT);
  player.recoilTarget += applied;
  float yawApplied = recoilYawPending * minf(1.0f, dt * 38.0f);
  recoilYawPending -= yawApplied;
  player.yaw = wrapAngle(player.yaw + yawApplied);
  if (recoilPending < 0.002f && player.recoilTarget > 0.0f) {
    float back = minf(player.recoilTarget, player.recoilTarget * minf(1.0f, recoilRecover * dt) + 0.0003f);
    player.pitch = clampf(player.pitch + back, -PITCH_LIMIT, PITCH_LIMIT);
    player.recoilTarget -= back;
  }

  int steps = (int)ceilf_(dt / MAX_STEP);
  if (steps < 1) steps = 1;
  if (steps > 12) steps = 12;
  float sub = dt / (float)steps;
  for (int i = 0; i < steps; i++) stepOnce(sub);

  float stiffness = 140.0f, damping = 18.0f;
  float accel = -stiffness * player.landDip - damping * landSpring;
  landSpring += accel * dt;
  player.landDip += landSpring * dt;

  float moving = player.alive ? saturate(player.speed / WALK_SPEED) : 0.0f;
  player.moving = player.grounded ? moving * (player.sprinting ? 1.4f : 1.0f) : 0.4f;
  if (player.grounded) player.bobPhase += player.speed * dt * 1.25f;
  player.shake = maxf(0.0f, player.shake - dt * 3.0f);
}

Vec3 playerEye() {
  float bob = m_sin(player.bobPhase * 2.0f) * 0.022f * saturate(player.speed / WALK_SPEED);
  return player.feet + v3(0, EYE_HEIGHT + player.landDip + bob, 0);
}
