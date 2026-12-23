import { Constants } from '@babylonjs/core/Engines/constants'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { Scene } from '@babylonjs/core/scene'
import { toHalf } from './sky'

const FOLDER = '/modules/shorttrack/sky/'

/** The panoramas run from the zenith to this share of the way to the nadir (`V_BOTTOM` in sky.py). */
export const PANORAMA_BOTTOM = 0.52

/** Radiance of a full-scale texel: files store sqrt(radiance / peak) in 8 bits (`PEAK` in sky.py). */
const PEAK = { day: 4, night: 0.5 }

export type SkyName = keyof typeof PEAK

/** A sky rendered by `scripts/blender/shorttrack/sky/sky.py`, decoded to linear radiance. */
export type Panorama = {
  texture: RawTexture
  /** Linear radiance towards `u` (azimuth, 0–1) and `v` (0 zenith, 1 nadir). */
  sample(u: number, v: number): [number, number, number]
}

export async function loadPanorama(scene: Scene, name: SkyName, full: boolean): Promise<Panorama> {
  const response = await fetch(`${FOLDER}${name}${full ? '' : '-low'}.webp`)
  if (!response.ok) throw new Error(`sky ${name}: ${response.status}`)
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' })
  const { width, height } = bitmap
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  const pixels = context.getImageData(0, 0, width, height).data
  const linear = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2 * PEAK[name])
  const half = Uint16Array.from(linear, toHalf), one = toHalf(1)
  const data = new Uint16Array(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = half[pixels[i]]
    data[i + 1] = half[pixels[i + 1]]
    data[i + 2] = half[pixels[i + 2]]
    data[i + 3] = one
  }
  const texture = new RawTexture(data, width, height, Constants.TEXTUREFORMAT_RGBA, scene, false, false, Texture.BILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_HALF_FLOAT)
  texture.wrapU = Texture.WRAP_ADDRESSMODE
  texture.wrapV = Texture.CLAMP_ADDRESSMODE
  texture.gammaSpace = false
  return {
    texture,
    sample(u, v) {
      const x = Math.min(width - 1, Math.floor((u - Math.floor(u)) * width)), y = Math.min(height - 1, Math.floor((v / PANORAMA_BOTTOM) * height))
      const o = (y * width + x) * 4
      return [linear[pixels[o]], linear[pixels[o + 1]], linear[pixels[o + 2]]]
    },
  }
}
