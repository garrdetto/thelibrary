/**
 * Loads Take Flight's surface textures (made by `tools/textures/generate.mjs`, served from `/modules/takeflight/textures/`) into
 * 2D array textures: `ground` (pasture, crop rows, ploughed soil, forest canopy, rock, snow, beach sand, meadow) and `urban`
 * (asphalt, concrete slabs, shingles, roof gravel, brick, siding, concrete panels, corrugated metal), each as an sRGB albedo array
 * and a normal array (R, G = tangent-space normal, B = height), plus the water's wave normals. Layers are scaled to the quality
 * tier's size on the way in. Every renderer works without it (tests, missing files, no canvas): it just falls back to its flat
 * colours.
 */
import { Constants } from '@babylonjs/core/Engines/constants'
import { Material } from '@babylonjs/core/Materials/material'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { RawTexture2DArray } from '@babylonjs/core/Materials/Textures/rawTexture2DArray'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { Scene } from '@babylonjs/core/scene'
import type { QualityTier } from './Quality'

const BASE = '/modules/takeflight/textures/'
export const GROUND_LAYERS = 8
export const URBAN_LAYERS = 8

/** Ground layer indices (match the generator's order). */
export const GROUND = { pasture: 0, crop: 1, soil: 2, canopy: 3, rock: 4, snow: 5, sand: 6, meadow: 7 } as const
/** Urban layer indices. */
export const URBAN = { asphalt: 0, concrete: 1, shingles: 2, gravel: 3, brick: 4, siding: 5, panels: 6, metal: 7 } as const

const SIZES: Record<QualityTier, number> = { low: 512, medium: 1024, high: 1024, ultra: 1024 }

async function pixels(url: string, size: number, layers: number): Promise<Uint8Array> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  const bitmap = await createImageBitmap(await response.blob())
  const canvas = new OffscreenCanvas(size, size * layers)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('no 2d context')
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, 0, 0, size, size * layers)
  bitmap.close()
  return new Uint8Array(context.getImageData(0, 0, size, size * layers).data.buffer)
}

function arrayTexture(scene: Scene, name: string, data: Uint8Array, size: number, layers: number): RawTexture2DArray {
  const texture = new RawTexture2DArray(data, size, size, layers, Constants.TEXTUREFORMAT_RGBA, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE)
  texture.name = name
  texture.wrapU = Texture.WRAP_ADDRESSMODE
  texture.wrapV = Texture.WRAP_ADDRESSMODE
  texture.anisotropicFilteringLevel = 8
  return texture
}

interface Sets {
  groundAlbedo: RawTexture2DArray
  groundNormal: RawTexture2DArray
  urbanAlbedo: RawTexture2DArray
  urbanNormal: RawTexture2DArray
  water: RawTexture
}

async function loadSets(scene: Scene, size: number): Promise<Sets> {
  const [ga, gn, ua, un, wn] = await Promise.all([
    pixels(`${BASE}terrain-albedo.webp`, size, GROUND_LAYERS),
    pixels(`${BASE}terrain-normal.webp`, size, GROUND_LAYERS),
    pixels(`${BASE}urban-albedo.webp`, size, URBAN_LAYERS),
    pixels(`${BASE}urban-normal.webp`, size, URBAN_LAYERS),
    pixels(`${BASE}water-normal.webp`, Math.min(size * 2, 1024), 1),
  ])
  const waterSize = Math.min(size * 2, 1024)
  const water = new RawTexture(wn, waterSize, waterSize, Constants.TEXTUREFORMAT_RGBA, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE)
  water.name = 'takeflight-water-normal'
  water.wrapU = Texture.WRAP_ADDRESSMODE
  water.wrapV = Texture.WRAP_ADDRESSMODE
  water.anisotropicFilteringLevel = 8
  return {
    groundAlbedo: arrayTexture(scene, 'takeflight-ground-albedo', ga, size, GROUND_LAYERS),
    groundNormal: arrayTexture(scene, 'takeflight-ground-normal', gn, size, GROUND_LAYERS),
    urbanAlbedo: arrayTexture(scene, 'takeflight-urban-albedo', ua, size, URBAN_LAYERS),
    urbanNormal: arrayTexture(scene, 'takeflight-urban-normal', un, size, URBAN_LAYERS),
    water,
  }
}

/** The loaded sets. Materials read the textures from here at every bind, so `setTier` can swap them for another size in place. */
export class TextureLibrary implements Sets {
  groundAlbedo!: RawTexture2DArray
  groundNormal!: RawTexture2DArray
  urbanAlbedo!: RawTexture2DArray
  urbanNormal!: RawTexture2DArray
  water!: RawTexture
  private size = 0
  private disposed = false
  private loading: Promise<void> | null = null

  private constructor(private readonly scene: Scene) {}

  /** Loads every set, or resolves null where textures cannot be made (no fetch, canvas or image decoding, or missing files). */
  static async load(scene: Scene, tier: QualityTier): Promise<TextureLibrary | null> {
    if (typeof fetch === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null
    const library = new TextureLibrary(scene)
    try {
      library.assign(await loadSets(scene, SIZES[tier]), SIZES[tier])
      return library
    } catch (error) {
      console.warn('Take Flight: surface textures unavailable', error)
      return null
    }
  }

  /** Reloads the sets at the tier's size when it differs (in the background; the old textures stay until the new ones are in). */
  setTier(tier: QualityTier): void {
    const size = SIZES[tier]
    if (size === this.size || this.disposed) return
    const loading = loadSets(this.scene, size)
      .then((sets) => {
        if (this.disposed || this.loading !== current) {
          for (const texture of Object.values(sets)) texture.dispose()
          return
        }
        this.assign(sets, size)
      })
      .catch((error) => console.warn('Take Flight: surface textures could not be resized', error))
    const current = loading
    this.loading = loading
  }

  private assign(sets: Sets, size: number): void {
    const old = this.size > 0 ? [this.groundAlbedo, this.groundNormal, this.urbanAlbedo, this.urbanNormal, this.water] : []
    this.groundAlbedo = sets.groundAlbedo
    this.groundNormal = sets.groundNormal
    this.urbanAlbedo = sets.urbanAlbedo
    this.urbanNormal = sets.urbanNormal
    this.water = sets.water
    this.size = size
    for (const material of this.scene.materials) material.markAsDirty(Material.TextureDirtyFlag)
    for (const texture of old) texture.dispose()
  }

  dispose(): void {
    this.disposed = true
    if (this.size === 0) return
    this.groundAlbedo.dispose()
    this.groundNormal.dispose()
    this.urbanAlbedo.dispose()
    this.urbanNormal.dispose()
    this.water.dispose()
  }
}
