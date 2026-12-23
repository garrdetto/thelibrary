/**
 * Everything people share: the library of bodies and patterns, pictures and materials. Pictures and materials are counted, and freed when
 * the last person wearing them changes.
 */
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Material } from '@babylonjs/core/Materials/material'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Scene } from '@babylonjs/core/scene'
import type { SkinnedTemplate } from '../core/SkinnedModel'
import { PEOPLE_BASE, PeopleLibrary } from './PeopleData'
import { PersonSurface } from './Surface'
import type { SurfaceLook } from './Surface'

type Size = '1k' | '2k'
/** Pictures that also come at 2k: all of these but four small haircuts. */
const SHARP = /^(skin|fold|strands-hair)-(?!(bangs|messy|shaggy|waves)$)/

interface Held<T> { value: Promise<T>; users: number; free: () => void }

/** Values made once per key, shared, and freed with their last user. */
class Shelf<T> {
  private readonly held = new Map<string, Held<T>>()

  take(key: string, make: () => { value: Promise<T>; free: () => void }): Promise<T> {
    let entry = this.held.get(key)
    if (!entry) {
      entry = { ...make(), users: 0 }
      this.held.set(key, entry)
    }
    entry.users++
    return entry.value
  }

  give(key: string): void {
    const entry = this.held.get(key)
    if (!entry || --entry.users > 0) return
    this.held.delete(key)
    entry.free()
  }
}

export interface MaterialSpec {
  key: string
  name: string
  look?: Omit<SurfaceLook, 'map' | 'weave' | 'print'>
  /** File names without their size. */
  map?: string
  weave?: string
  print?: string
  /** A plain picture instead: hair strands, eyes, teeth, glasses, shoes. */
  picture?: string
  tint?: readonly [number, number, number]
  hair?: boolean
  twoSided?: boolean
}

export class PeopleStudio {
  private readonly pictures = new Shelf<Texture>()
  private readonly materials = new Shelf<StandardMaterial>()

  private constructor(readonly scene: Scene, readonly library: PeopleLibrary, readonly template: SkinnedTemplate, readonly anisotropy: number) {}

  static async open(scene: Scene, template: SkinnedTemplate, anisotropy = 8): Promise<PeopleStudio> {
    return new PeopleStudio(scene, await PeopleLibrary.open(), template, anisotropy)
  }

  /** Called when somebody's meshes are replaced by others. */
  onChange: (() => void) | null = null
  onMesh: ((mesh: AbstractMesh) => void) | null = null

  private picture(name: string, size: Size): Promise<Texture> {
    const file = `${name}-${SHARP.test(name) ? size : '1k'}`
    return this.pictures.take(file, () => {
      let texture: Texture
      const value = new Promise<Texture>((resolve, reject) => {
        texture = new Texture(`${PEOPLE_BASE}${file}.webp`, this.scene, { invertY: false, samplingMode: Texture.TRILINEAR_SAMPLINGMODE, onLoad: () => resolve(texture), onError: () => reject(new Error(`Missing ${file}`)) })
        texture.anisotropicFilteringLevel = this.anisotropy
      })
      return { value, free: () => texture.dispose() }
    })
  }

  /** The key to give back with `release`, and the material once its pictures are in. */
  material(spec: MaterialSpec, size: Size): { key: string; ready: Promise<StandardMaterial> } {
    const key = `${spec.key}@${size}`
    const names = [spec.map, spec.weave, spec.print, spec.picture]
    const ready = this.materials.take(key, () => {
      let made: StandardMaterial | null = null
      let freed = false
      const value = Promise.all(names.map((name) => (name ? this.picture(name, size) : null))).then(([map, weave, print, picture]) => {
        const material = (made = new StandardMaterial(spec.name, this.scene))
        material.specularColor = Color3.Black()
        if (spec.tint) material.diffuseColor = new Color3(...spec.tint)
        if (picture) {
          material.diffuseTexture = picture
          if (spec.hair) {
            picture.hasAlpha = true
            material.useAlphaFromDiffuseTexture = true
            material.transparencyMode = Material.MATERIAL_ALPHATESTANDBLEND
            material.alphaCutOff = 0.42
          }
        }
        if (spec.twoSided || spec.hair) {
          material.backFaceCulling = false
          material.twoSidedLighting = true
        }
        if (spec.look) new PersonSurface(material, { ...spec.look, map, weave, print })
        if (freed) material.dispose()
        return material
      })
      const free = () => {
        freed = true
        made?.dispose()
        for (const name of names) if (name) this.pictures.give(`${name}-${SHARP.test(name) ? size : '1k'}`)
      }
      return { value, free }
    })
    return { key, ready }
  }

  release(key: string): void {
    this.materials.give(key)
  }
}
