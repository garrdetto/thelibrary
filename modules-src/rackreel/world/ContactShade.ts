/** Soft dark patches where people, animals and vehicles meet the ground. They hold things down at every Graphics preset, Low (which has no sun shadows) included. */
import '@babylonjs/core/Meshes/thinInstanceMesh'
import { Constants } from '@babylonjs/core/Engines/constants'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'

const MOST = 40
const PIXELS = 64
const LIFT = 0.025

/** Darkness at `r`, 0 in the middle and 1 at the rim. */
export const contactFade = (r: number): number => { const t = Math.max(0, 1 - r); return t * t * (3 - 2 * t) }

export class ContactShade {
  private readonly mesh: Mesh
  private readonly material: StandardMaterial
  private readonly matrices = new Float32Array(MOST * 16)
  private count = 0

  constructor(scene: Scene, private readonly heightAt: (x: number, z: number) => number) {
    const pixels = new Uint8Array(PIXELS * PIXELS * 4)
    for (let y = 0; y < PIXELS; y++) for (let x = 0; x < PIXELS; x++) {
      const r = Math.hypot(x + 0.5 - PIXELS / 2, y + 0.5 - PIXELS / 2) / (PIXELS / 2 - 1)
      pixels[(y * PIXELS + x) * 4 + 3] = Math.round(255 * contactFade(r))
    }
    const fade = RawTexture.CreateRGBATexture(pixels, PIXELS, PIXELS, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE)
    fade.hasAlpha = true
    fade.wrapU = fade.wrapV = Texture.CLAMP_ADDRESSMODE
    const material = this.material = new StandardMaterial('contact-shadow', scene)
    material.disableLighting = true
    material.diffuseColor = material.specularColor = material.emissiveColor = Color3.Black()
    material.opacityTexture = fade
    material.alpha = 0.86
    material.alphaMode = Constants.ALPHA_COMBINE
    material.disableDepthWrite = true
    material.backFaceCulling = false
    material.zOffset = -2
    const data = new VertexData()
    data.positions = [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]
    data.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]
    data.uvs = [0, 0, 1, 0, 1, 1, 0, 1]
    data.indices = [0, 1, 2, 0, 2, 3]
    const mesh = this.mesh = new Mesh('contact-shadow', scene)
    data.applyToMesh(mesh)
    mesh.material = material
    mesh.isPickable = false
    mesh.alwaysSelectAsActiveMesh = true
    mesh.thinInstanceSetBuffer('matrix', this.matrices, 16, false)
    mesh.thinInstanceCount = 0
    mesh.setEnabled(false)
  }

  begin(): void { this.count = 0 }

  /** A patch `wide` by `long` metres (half sizes) under something at (x, z) whose foot is at `foot`; it fades as the thing leaves the ground. */
  add(x: number, z: number, heading: number, wide: number, long: number, foot: number): void {
    if (this.count >= MOST) return
    const ground = this.heightAt(x, z)
    const raised = foot > ground + 0.3
    const base = raised ? foot : ground
    const s = Math.sin(heading), c = Math.cos(heading)
    const rise = raised ? 0 : (this.heightAt(x + s * long, z + c * long) - this.heightAt(x - s * long, z - c * long)) / (2 * long)
    const bank = raised ? 0 : (this.heightAt(x + c * wide, z - s * wide) - this.heightAt(x - c * wide, z + s * wide)) / (2 * wide)
    const m = this.matrices, o = this.count++ * 16
    m[o] = c * wide; m[o + 1] = bank * wide; m[o + 2] = -s * wide; m[o + 3] = 0
    m[o + 4] = -c * bank - s * rise; m[o + 5] = 1; m[o + 6] = s * bank - c * rise; m[o + 7] = 0
    m[o + 8] = s * long; m[o + 9] = rise * long; m[o + 10] = c * long; m[o + 11] = 0
    m[o + 12] = x; m[o + 13] = base + LIFT; m[o + 14] = z; m[o + 15] = 1
  }

  /** `night` 0..1 thins the patches out after dark. */
  end(night: number): void {
    this.material.alpha = 0.86 - 0.45 * night
    this.mesh.setEnabled(this.count > 0)
    this.mesh.thinInstanceCount = this.count
    if (this.count) this.mesh.thinInstanceBufferUpdated('matrix')
  }
}
