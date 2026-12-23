#include "render/Sky.h"

namespace fp {

SkyState skyFor(Vec3 sunDir) {
  SkyState s;
  s.sunDir = normalize(sunDir);
  const float h = s.sunDir.y;
  const float day = smoothstep(-0.1f, 0.3f, h);
  const float low = 1.0f - smoothstep(0.02f, 0.4f, h);
  // Warmer and dimmer toward the horizon (longer path through the air).
  s.sunColor = lerp(Vec3{1.0f, 0.97f, 0.92f}, Vec3{1.0f, 0.55f, 0.28f}, low);
  s.sunIlluminance = 3.2f * smoothstep(-0.04f, 0.12f, h);
  s.night = 1.0f - smoothstep(-0.06f, 0.1f, h);
  s.ambient = lerp(Vec3{0.32f, 0.36f, 0.5f}, Vec3{1, 1, 1}, day);
  s.fogColor = lerp(Vec3{0.012f, 0.015f, 0.03f}, lerp(Vec3{0.62f, 0.72f, 0.88f}, Vec3{0.9f, 0.62f, 0.45f}, low * day), day) * 1.4f;
  s.fogDensity = lerp(0.0012f, 0.00045f, day);
  s.exposure = lerp(5.5f, 1.0f, day);
  return s;
}

Vec3 sunForHour(float hour) {
  // A simple solar arc: sunrise at 6, sunset at 19:30, noon elevation about 62°, rising in the east (+x).
  const float t = (hour - 6.0f) / 13.5f;
  const float elevation = std::sin(t * kPi) * 1.08f - 0.08f;
  const float azimuth = (t - 0.5f) * kPi * 1.1f;
  const float y = std::sin(elevation);
  const float horizontal = std::cos(elevation);
  return normalize(Vec3{std::cos(azimuth) * horizontal * 0.92f + 0.08f, y, std::sin(azimuth) * horizontal * 0.6f + 0.35f * horizontal});
}

}
