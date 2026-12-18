/**
 * Materials and models every town, farm and airport building shares, made once per page: the building material (unit boxes and
 * gable roofs drawn by `BuildingSurface.ts`), the street material, the tree models from `Trees.ts`, and the street-lamp glow.
 * `update` lights windows and lamps by `night` and tints glass reflections with the sky. Without the texture library the same
 * materials draw plain matte colours, as before.
 */
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Scene } from '@babylonjs/core/scene'
import { BuildingSurfacePlugin } from './BuildingSurface'
import type { TextureLibrary } from './TextureLibrary'
import { buildBroadleaf, buildConifer } from './Trees'

function matte(name: string, scene: Scene): PBRMaterial {
  const material = new PBRMaterial(name, scene)
  material.albedoColor = new Color3(1, 1, 1)
  material.metallic = 0
  material.roughness = 1
  material.metallicF0Factor = 0
  material.environmentIntensity = 0.55
  material.maxSimultaneousLights = 2
  return material
}

export class TownKit {
  readonly building: PBRMaterial
  readonly street: PBRMaterial
  /** Airport pavement: runway and taxiway asphalt, apron concrete (textured when the library loaded). */
  readonly asphalt: PBRMaterial
  readonly concrete: PBRMaterial
  readonly trees: PBRMaterial
  readonly lamp: StandardMaterial
  /** Conifer and broadleaf templates (disabled; towns clone them for thin instances). */
  readonly treeTemplates: Mesh[]
  private readonly plugins: BuildingSurfacePlugin[] = []
  private nightShown = -1

  constructor(scene: Scene, library: TextureLibrary | null) {
    this.building = matte('takeflight-buildings', scene)
    this.street = matte('takeflight-streets', scene)
    this.street.albedoColor = new Color3(0.17, 0.175, 0.18)
    this.street.backFaceCulling = false
    if (library) {
      this.street.albedoColor = new Color3(1, 1, 1)
      for (const [material, mode] of [[this.building, 'building'], [this.street, 'street']] as const) {
        const plugin = new BuildingSurfacePlugin(material, library, mode)
        this.plugins.push(plugin)
        material.onError = (_effect, errors) => {
          console.warn(`Take Flight: ${mode} shading unavailable`, errors)
          plugin.disable()
          if (mode === 'street') material.albedoColor = new Color3(0.17, 0.175, 0.18)
        }
      }
    }
    this.asphalt = matte('takeflight-airport-asphalt', scene)
    this.asphalt.albedoColor = new Color3(0.085, 0.087, 0.09)
    this.concrete = matte('takeflight-airport-concrete', scene)
    this.concrete.albedoColor = new Color3(0.2, 0.2, 0.19)
    if (library) {
      for (const [material, layer, plain] of [[this.asphalt, 0, new Color3(0.085, 0.087, 0.09)], [this.concrete, 1, new Color3(0.2, 0.2, 0.19)]] as const) {
        const plugin = new BuildingSurfacePlugin(material, library, 'pave')
        plugin.layer = layer
        material.albedoColor = layer === 0 ? new Color3(0.82, 0.82, 0.84) : new Color3(0.95, 0.94, 0.9)
        material.onError = (_effect, errors) => {
          console.warn('Take Flight: pavement shading unavailable', errors)
          plugin.disable()
          material.albedoColor = plain.clone()
        }
      }
    }
    for (const material of [this.asphalt, this.concrete]) material.zOffset = -1
    this.trees = matte('takeflight-town-trees', scene)
    this.trees.environmentIntensity = 0.45
    this.treeTemplates = [buildConifer(scene, this.trees), buildBroadleaf(scene, this.trees)]
    this.lamp = new StandardMaterial('takeflight-street-lamps', scene)
    this.lamp.disableLighting = true
    this.lamp.emissiveColor = new Color3(0, 0, 0)
    this.lamp.diffuseColor = Color3.Black()
    this.lamp.specularColor = Color3.Black()
  }

  /** Per frame: window and lamp glow by `night` (0 day .. 1 dark) and the sky the glass reflects. */
  update(night: number): void {
    const glow = Math.max(0, (night - 0.25) / 0.75)
    const day = 1 - Math.min(1, night * 1.2)
    for (const plugin of this.plugins) {
      plugin.night = glow
      plugin.daylight = 0.15 + day * 0.85
      const h = plugin.sky.horizon
      const z = plugin.sky.zenith
      h[0] = 0.08 + day * 0.56
      h[1] = 0.09 + day * 0.62
      h[2] = 0.14 + day * 0.68
      z[0] = 0.02 + day * 0.22
      z[1] = 0.03 + day * 0.36
      z[2] = 0.07 + day * 0.58
    }
    const shown = Math.round(glow * 50) / 50
    if (shown !== this.nightShown) {
      this.nightShown = shown
      this.lamp.emissiveColor.set(5 * shown, 3.6 * shown, 1.9 * shown)
    }
  }

  dispose(): void {
    for (const template of this.treeTemplates) template.dispose()
    this.building.dispose()
    this.street.dispose()
    this.asphalt.dispose()
    this.concrete.dispose()
    this.trees.dispose()
    this.lamp.dispose()
  }
}
