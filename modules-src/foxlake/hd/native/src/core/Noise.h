#pragma once

#include "core/Math.h"

namespace fp {

/** Deterministic gradient noise in [-1, 1] and fractal sums of it. */
float gradientNoise(float x, float y, uint32_t seed);
float fbm(float x, float y, int octaves, uint32_t seed, float lacunarity = 2.0f, float gain = 0.5f);
float ridged(float x, float y, int octaves, uint32_t seed);

}
