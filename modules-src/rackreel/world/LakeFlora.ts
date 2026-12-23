/**
 * The standalone lake country's trees and plants: which models each kind is planted as, their detail levels, and the scanned textures they
 * wear at each Graphics preset. The models come from `scripts/rackreel/trees.mjs` and `props.py`, the leaves and bark from `plants.mjs`.
 */
import type { Material } from '@babylonjs/core/Materials/material'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Scene } from '@babylonjs/core/scene'
import { loadModel } from '../core/ModelLibrary'
import type { LakeModelName, ModelTemplate } from '../core/ModelLibrary'
import { hash } from './FoliagePlacement'
import type { Rgb, TreeKind } from './FoliagePlacement'
import type { FoliageLook, FoliageMaterial, FoliageShading } from './FoliageShader'
import type { LakeTier, ScanSize } from './LakeTier'
import { scanTexture } from './ScanTextures'

export type Species = 'fir' | 'maple' | 'oak' | 'birch'
const SPECIES: readonly Species[] = ['fir', 'maple', 'oak', 'birch']
export const LAKE_TREES: Record<TreeKind, readonly string[]> = {
  pine: ['fir-a', 'fir-b', 'fir-c'],
  hardwood: ['maple-a', 'maple-b', 'oak-a', 'maple-a', 'oak-b'],
  birch: ['birch-a', 'birch-b'],
}
export const LAKE_LEVELS = ['', '-mid', '-lo'] as const
const PROPS = ['rock-a', 'rock-b', 'rock-c', 'rock-d', 'log-a', 'stump-a'] as const
const PROP_SCANS: Record<string, string> = { rock: 'rock', log: 'log', stump: 'stump', timber: 'timber' }

const TINTS: Record<Species, readonly Rgb[]> = {
  fir: [[1.16, 1.16, 1.12], [1.04, 1.12, 1.14], [1.22, 1.18, 1.02]],
  maple: [[0.93, 0.47, 0.13], [0.8, 0.2, 0.1], [0.97, 0.7, 0.2], [0.9, 0.36, 0.11], [0.62, 0.68, 0.27], [0.5, 0.6, 0.25], [0.98, 0.58, 0.17]],
  oak: [[0.66, 0.36, 0.17], [0.6, 0.25, 0.14], [0.56, 0.55, 0.24], [0.72, 0.48, 0.2], [0.48, 0.53, 0.23]],
  birch: [[1.0, 0.8, 0.26], [0.94, 0.84, 0.32], [0.76, 0.76, 0.3]],
}

/** The leaf colour of the tree in cell (cx, cz), early October. */
export function leafTint(species: Species, cx: number, cz: number): Rgb {
  const colors = TINTS[species]
  return colors[Math.floor(hash(cx, cz, 10) * colors.length)]
}

export const speciesOf = (model: string): Species => model.split('-')[0] as Species

export class LakeFlora {
  readonly models = new Map<string, ModelTemplate>()
  private readonly textures = new Map<string, Texture>()
  private readonly scans = new Map<string, StandardMaterial>()
  private size: { color: ScanSize; surface: ScanSize } = { color: '1k', surface: '1k' }

  private constructor(private readonly scene: Scene, private readonly shading: FoliageShading) {}

  static async load(scene: Scene, shading: FoliageShading, tier: LakeTier): Promise<LakeFlora> {
    const flora = new LakeFlora(scene, shading)
    const trees = new Set(Object.values(LAKE_TREES).flat())
    const names = [...[...trees].flatMap((tree) => LAKE_LEVELS.map((level) => tree + level)), ...PROPS, 'bracken', 'turf'] as LakeModelName[]
    await flora.dress(tier)
    await Promise.all(names.map(async (name) => {
      flora.models.set(name, await loadModel(scene, name, () => flora.scan(name)))
    }))
    return flora
  }

  mesh(model: string, part: string): Mesh {
    return this.models.get(model)!.parts.get(part)!.mesh
  }

  /** Loads the preset's textures and hands them to every material already made. */
  async dress(tier: LakeTier): Promise<void> {
    const { color, surface } = tier.ground
    if (this.textures.size && color === this.size.color && surface === this.size.surface) return
    this.size = { color, surface }
    const small = color === '4k' ? '2k' : color
    const files: [string, string][] = []
    for (const s of SPECIES) {
      files.push([`${s}-leaves`, `plants/${s}-color-${color}.webp`], [`${s}-leaves-normal`, `plants/${s}-normal-${surface}.webp`])
      files.push([`${s}-bark`, `bark/${s}-color-${color}.avif`], [`${s}-bark-normal`, `bark/${s}-normal-${surface}.avif`])
    }
    files.push(['frond', `plants/frond-color-${small}.webp`], ['frond-normal', `plants/frond-normal-${surface}.webp`])
    for (const s of Object.values(PROP_SCANS)) files.push([s, `props/${s}-color-${s === 'rock' || s === 'timber' ? color : small}.avif`], [`${s}-normal`, `props/${s}-normal-${surface}.avif`])
    const loaded = await Promise.all(files.map(async ([key, file]) => [key, await scanTexture(this.scene, file, { anisotropy: Math.min(8, tier.anisotropy) })] as const))
    if (this.size.color !== color || this.size.surface !== surface) {
      for (const [, texture] of loaded) texture.dispose()
      return
    }
    const old = [...this.textures.values()]
    for (const [key, texture] of loaded) {
      texture.hasAlpha = files.some(([k, file]) => k === key && file.includes('plants/') && file.includes('-color-'))
      this.textures.set(key, texture)
    }
    this.shading.retexture((key) => this.textures.get(key))
    for (const [key, material] of this.scans) this.wrap(material, key)
    if (old.length) this.scene.onAfterRenderObservable.addOnce(() => { for (const texture of old) texture.dispose() })
  }

  /** A swaying plant's material wearing the scan `key`. */
  plant(name: string, key: string, look: FoliageLook): FoliageMaterial {
    return this.shading.material(name, { ...look, texture: this.textures.get(key), normal: this.textures.get(`${key}-normal`), scan: key })
  }

  private scan(model: string): Material {
    const key = PROP_SCANS[model.split('-')[0]]
    return key ? this.worn(key) : this.scene.defaultMaterial
  }

  private worn(key: string): StandardMaterial {
    let material = this.scans.get(key)
    if (!material) {
      material = new StandardMaterial(`rr-scan-${key}`, this.scene)
      material.specularColor.set(0, 0, 0)
      this.wrap(material, key)
      this.scans.set(key, material)
    }
    return material
  }

  /** Weathered boards and logs, shaded by the mesh's own colors (`timberUv` lays the grain). */
  timber(): StandardMaterial {
    const material = this.worn('timber')
    material.backFaceCulling = false
    material.twoSidedLighting = true
    return material
  }

  /** Fir bark for trunks that aren't part of the woods. */
  bark(): StandardMaterial { return this.worn('fir-bark') }

  private wrap(material: StandardMaterial, key: string): void {
    const frozen = material.isFrozen
    if (frozen) material.unfreeze()
    material.diffuseTexture = this.textures.get(key)!
    material.bumpTexture = this.textures.get(`${key}-normal`)!
    if (frozen) material.freeze()
  }
}
