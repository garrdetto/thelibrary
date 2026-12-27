/**
 * Photographed surfaces for Life Sim: tileable scans of real asphalt, concrete, grass, gravel, brick, siding, shingles
 * and the rest, up to 4096 pixels across a couple of metres. They are the CC0 scans Home Builder already serves
 * (`/modules/homebuilder/assets/sets/`, credited in its THIRD_PARTY_NOTICES.txt), so nothing is stored twice: this module
 * reads Home Builder's manifest for their addresses, real sizes and average colours. The few it lacks (the forest floor,
 * sidewalk concrete, bark) are made in Blender for Life Sim (`scripts/lifesim-surfaces.mjs`, `baked.json`).
 *
 * A set is two images: `albedo` (sRGB colour, height in alpha) and `detail` (normal X and Y, roughness, ambient occlusion).
 * Materials ask for a set when they are built and draw at once with its average colour; the scans replace that as they
 * arrive, and `setTier` swaps every set in use for another size when the graphics level changes. A set that cannot be
 * fetched leaves the painted surface that was there before.
 */
import { Constants } from '@babylonjs/core/Engines/constants'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { Scene } from '@babylonjs/core/scene'
import manifest from '../../homebuilder/shared/assets.json'
import baked from './baked.json'

export type PhotoTier = 1024 | 2048 | 4096
export type PhotoKey = 'asphalt' | 'concrete' | 'lawn' | 'gravel' | 'brick' | 'siding' | 'shingles' | 'stucco' | 'decking' | 'flagstone' | 'concrete-pavers' | 'brick-pavers' | 'plaster' | 'forest-floor' | 'broomed-concrete' | 'granite' | 'bark-oak' | 'bark-pine' | 'bark-birch'

const BASE = '/modules/homebuilder/assets/'
const versions = manifest.versions as Record<string, string>
/** Sets fetched and unpacked at once: more would hold several 4K images in memory together. */
const AT_ONCE = 2

export interface PhotoSet {
  readonly key: PhotoKey
  /** Metres one copy covers in the real world. */
  readonly metres: number
  /** The scan's average colour, linear. */
  readonly average: readonly [number, number, number]
  albedo: BaseTexture
  detail: BaseTexture
  /** 0 while only the average colour is there, then the pixels across that are loaded. */
  loaded: number
}

interface Source { metres: number; average: readonly number[]; tiers: Record<string, { albedo: string; detail: string }> }

/** Where a surface's images are, whichever of the two lists it is in. */
export function sourceOf(key: PhotoKey): Source {
  const own = (baked as Record<string, Source>)[key]
  if (own) return own
  const set = manifest.sets.find((s) => s.key === key)
  if (!set) throw new Error(`No photographed surface called ${key}`)
  const at = (path: string) => `${BASE}${path}${versions[path] ? `?v=${versions[path]}` : ''}`
  return { metres: set.metres, average: set.average, tiers: Object.fromEntries(Object.entries(set.tiers).map(([tier, f]) => [tier, { albedo: at(f.albedo), detail: at(f.detail) }])) }
}

/** The size to load a surface at: the one asked for, or the largest there is under it. */
export function sizeOf(source: Source, tier: PhotoTier): PhotoTier {
  const sizes = Object.keys(source.tiers).map(Number).sort((a, b) => a - b)
  return (sizes.filter((s) => s <= tier).pop() ?? sizes[0]) as PhotoTier
}

const gamma = (v: number) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))

export class PhotoSurfaces {
  private readonly sets = new Map<PhotoKey, PhotoSet>()
  private readonly wanted: PhotoKey[] = []
  private readonly failed = new Set<string>()
  private readonly missing = new Map<PhotoKey, (() => void)[]>()
  private busy = 0
  private gone = false

  constructor(private readonly scene: Scene, private tierNow: PhotoTier, private anisotropy = 8) {
    scene.onDisposeObservable.addOnce(() => { this.gone = true })
  }

  get tier(): PhotoTier { return this.tierNow }

  /** Every set in use and the size it is loaded at (for the measurement readout and tests). */
  get status(): Record<string, number> { return Object.fromEntries([...this.sets].map(([k, s]) => [k, s.loaded])) }

  get settled(): boolean { return this.busy === 0 && this.wanted.length === 0 }

  /** Called once if a set's first images cannot be had, so its user can go back to a painted surface. */
  onMissing(key: PhotoKey, fn: () => void): void {
    const list = this.missing.get(key)
    if (list) list.push(fn)
    else this.missing.set(key, [fn])
  }

  get(key: PhotoKey): PhotoSet {
    let set = this.sets.get(key)
    if (set) return set
    const entry = sourceOf(key)
    const [r, g, b] = entry.average
    const flat = (name: string, px: number[]) => {
      const t = new RawTexture(Uint8Array.from(px), 1, 1, Constants.TEXTUREFORMAT_RGBA, this.scene, false, false, Texture.BILINEAR_SAMPLINGMODE)
      t.name = `photo-${key}-${name}`
      return t
    }
    set = { key, metres: entry.metres, average: [r, g, b], albedo: flat('albedo', [gamma(r), gamma(g), gamma(b), 128]), detail: flat('detail', [128, 128, 230, 255]), loaded: 0 }
    this.sets.set(key, set)
    this.wanted.push(key)
    this.pump()
    return set
  }

  setTier(tier: PhotoTier, anisotropy = this.anisotropy): void {
    if (tier === this.tierNow && anisotropy === this.anisotropy) return
    this.tierNow = tier
    this.anisotropy = anisotropy
    for (const [key, set] of this.sets) {
      set.albedo.anisotropicFilteringLevel = set.detail.anisotropicFilteringLevel = anisotropy
      if (set.loaded !== sizeOf(sourceOf(key), tier) && !this.wanted.includes(key)) this.wanted.push(key)
    }
    this.pump()
  }

  private pump(): void {
    while (this.busy < AT_ONCE && this.wanted.length && !this.gone) {
      const key = this.wanted.shift()!
      this.busy++
      void this.load(key).finally(() => {
        this.busy--
        this.pump()
      })
    }
  }

  private async load(key: PhotoKey): Promise<void> {
    const set = this.sets.get(key)!
    const source = sourceOf(key)
    const tier = sizeOf(source, this.tierNow)
    const id = `${key}/${tier}`
    if (set.loaded === tier || this.failed.has(id)) return
    const files = source.tiers[tier]
    try {
      const [albedo, detail] = await Promise.all([this.texture(files.albedo, `photo-${key}-albedo`), this.texture(files.detail, `photo-${key}-detail`)])
      if (this.gone || sizeOf(source, this.tierNow) !== tier) {
        albedo.dispose()
        detail.dispose()
        if (!this.gone && !this.wanted.includes(key)) this.wanted.push(key)
        return
      }
      const before = [set.albedo, set.detail]
      set.albedo = albedo
      set.detail = detail
      set.loaded = tier
      this.missing.delete(key)
      // The frame being drawn may still hold the old pair.
      this.scene.onAfterRenderObservable.addOnce(() => this.scene.onAfterRenderObservable.addOnce(() => { for (const t of before) t.dispose() }))
    } catch (error) {
      this.failed.add(id)
      console.warn(`Surface ${id} did not load; the one before it stays`, error)
      if (set.loaded === 0) for (const fn of this.missing.get(key) ?? []) fn()
      this.missing.delete(key)
    }
  }

  private async texture(address: string, name: string): Promise<Texture> {
    const response = await fetch(address)
    if (!response.ok) throw new Error(`${address}: ${response.status}`)
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    try {
      return await new Promise<Texture>((resolve, reject) => {
        const t: Texture = new Texture(url, this.scene, {
          noMipmap: false,
          invertY: false,
          samplingMode: Texture.TRILINEAR_SAMPLINGMODE,
          mimeType: 'image/avif',
          forcedExtension: '.avif',
          onLoad: () => queueMicrotask(() => resolve(t)),
          onError: (message) => reject(new Error(message ?? address)),
        })
        t.name = name
        t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE
        t.anisotropicFilteringLevel = this.anisotropy
      })
    } finally {
      URL.revokeObjectURL(url)
    }
  }
}

const libraries = new WeakMap<Scene, PhotoSurfaces>()

/** Turns photographed surfaces on for a scene. Worlds that never call this keep their painted ones. */
export function usePhotoSurfaces(scene: Scene, tier: PhotoTier, anisotropy = 8): PhotoSurfaces {
  let lib = libraries.get(scene)
  if (lib) lib.setTier(tier, anisotropy)
  else libraries.set(scene, (lib = new PhotoSurfaces(scene, tier, anisotropy)))
  return lib
}

export function photoSurfaces(scene: Scene): PhotoSurfaces | null {
  return libraries.get(scene) ?? null
}
