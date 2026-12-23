type Rgb = [number, number, number]

/** The light of a scene in one place: what the sun, the sky, the haze and the grade do by day and by night. */
export type Look = {
  sun: number
  sunColor: Rgb
  /** Strength of the sky's light on every surface, and of its reflection in car paint. */
  ambient: number
  paint: number
  exposure: number
  contrast: number
  saturation: number
  shadowHue: number
  shadowTint: number
  highlightHue: number
  highlightTint: number
  vignette: number
  fog: Rgb
  fogStart: number
  fogEnd: number
  towers: number
}

/**
 * Day: afternoon sun about five times as strong as the light of the open sky, as outdoors, so shadows read and
 * surfaces keep their own colour. Night: the floodlights as one shadow-casting key from above, their bounce as fill.
 */
export const LOOKS: Record<'day' | 'night', Look> = {
  day: { sun: 6.4, sunColor: [1, 0.86, 0.68], ambient: 0.62, paint: 0.5, exposure: 0.76, contrast: 1.12, saturation: 12, shadowHue: 222, shadowTint: 6, highlightHue: 38, highlightTint: 8, vignette: 1.1, fog: [0.62, 0.78, 0.95], fogStart: 60, fogEnd: 3400, towers: 0 },
  night: { sun: 3.1, sunColor: [0.95, 0.98, 1], ambient: 0.62, paint: 0.7, exposure: 1.15, contrast: 1.12, saturation: 10, shadowHue: 226, shadowTint: 10, highlightHue: 44, highlightTint: 6, vignette: 1.8, fog: [0.012, 0.014, 0.024], fogStart: 120, fogEnd: 3000, towers: 2500 },
}
