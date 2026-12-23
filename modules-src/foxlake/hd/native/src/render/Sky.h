#pragma once

#include "core/Math.h"

namespace fp {

/** Light and atmosphere for a sun direction: sun colour and strength, sky light scale, fog colour, exposure. */
struct SkyState {
  Vec3 sunDir{0.3f, 0.8f, 0.4f};
  Vec3 sunColor{1, 1, 1};
  float sunIlluminance = 3.0f;
  Vec3 ambient{1, 1, 1};
  Vec3 fogColor{0.6f, 0.7f, 0.85f};
  float fogDensity = 0.0016f;
  float exposure = 1.0f;
  float night = 0;
};

SkyState skyFor(Vec3 sunDir);

/** Sun direction for an hour of the day (0–24) on the town's latitude, mid-spring. */
Vec3 sunForHour(float hour);

}
