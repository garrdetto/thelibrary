/**
 * The standalone lake country's picture as a whole: the scanned sky, the shading every surface shares (`LakeShading.ts`), the scanned
 * ground, the cube that paint and metal mirror, the lake's mirror picture and what each Graphics preset turns on (`LakeTier.ts`).
 * A host world creates one only when it asks for the scanned picture (`GameOptions.scanned`), and keeps its own ground.
 */
import { Plane } from '@babylonjs/core/Maths/math.plane'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Constants } from '@babylonjs/core/Engines/constants'
import type { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial'
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { StandardMaterial as Matte } from '@babylonjs/core/Materials/standardMaterial'
import { MirrorTexture } from '@babylonjs/core/Materials/Textures/mirrorTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { ReflectionProbe } from '@babylonjs/core/Probes/reflectionProbe'
import type { EngineContext } from '../core/EngineSetup'
import type { SkyState } from '../systems/TimeOfDay'
import type { GroundWear } from './GroundWear'
import { LakeShading } from './LakeShading'
import type { LakeTier } from './LakeTier'
import { ScannedGround } from './ScannedGround'
import { scanTexture } from './ScanTextures'

const CUBE_SIZE = 256
const CUBE_AT = 90
const EYE = 1.4
/** Stand-ins round the cube's eye: the clearing, then ragged trees. */
const RINGS: readonly { radius: number; top: number; color: readonly [number, number, number] }[] = [
  { radius: 34, top: 2.2, color: [0.4, 0.4, 0.24] },
  { radius: 60, top: 13, color: [0.27, 0.27, 0.15] },
  { radius: 90, top: 24, color: [0.2, 0.23, 0.13] },
]

export class LakeLook {
  readonly shading: LakeShading
  /** The fog and horizon colour in linear light, shared with the sky and lake shaders. */
  readonly haze = new Color3()
  private ground: ScannedGround | null = null
  private sky: Texture | null = null
  private skySize = ''
  private probe: ReflectionProbe | null = null
  private mirror: MirrorTexture | null = null
  private mirrorList: (() => AbstractMesh[]) | null = null
  private mirrorTurn = 0

  constructor(private readonly ctx: EngineContext, private readonly skyMat: ShaderMaterial, private readonly waterMat: ShaderMaterial, private readonly skyMesh: AbstractMesh, private tier: LakeTier) {
    this.shading = new LakeShading(ctx.scene)
    ctx.sky.setEnabled(false)
    for (const mat of [skyMat, waterMat]) mat.setColor3('hazeColor', this.haze)
    waterMat.setFloat('mirrorOn', 0)
    ctx.pipeline.samples = tier.samples
    ctx.pipeline.imageProcessing.contrast = 1
    ctx.pipeline.imageProcessing.vignetteWeight = 0.5
  }

  /** Puts the scans on the ground and the sky up. Resolves once both can be drawn. */
  async load(groundMaterial: StandardMaterial | null, wear: GroundWear): Promise<void> {
    if (groundMaterial) this.ground = new ScannedGround(groundMaterial, wear)
    await Promise.all([this.loadSky(), this.ground?.load(this.ctx.scene, this.tier)])
    this.buildCube()
  }

  private async loadSky(): Promise<void> {
    const size = this.tier.sky
    if (size === this.skySize) return
    this.skySize = size
    const next = await scanTexture(this.ctx.scene, `sky-${size}.avif`, { mipmaps: false, clampV: true })
    const old = this.sky
    this.sky = next
    for (const mat of [this.skyMat, this.waterMat]) mat.setTexture('skyMap', next)
    if (!this.mirror) this.waterMat.setTexture('mirrorMap', next)
    if (old) this.ctx.scene.onAfterRenderObservable.addOnce(() => old.dispose())
  }

  setTier(tier: LakeTier): void {
    if (tier === this.tier) return
    this.tier = tier
    this.ctx.pipeline.samples = tier.samples
    void Promise.all([this.loadSky(), this.ground?.load(this.ctx.scene, tier)]).catch((error) => console.warn('Rack & Reel: a texture size could not be loaded', error))
    this.buildMirror()
  }

  /** What the lake mirrors, asked again every few frames. A world that never says so has the sky alone in its water. */
  reflect(list: () => AbstractMesh[]): void {
    this.mirrorList = list
    this.buildMirror()
  }

  private buildMirror(): void {
    const { scene } = this.ctx
    this.mirror?.dispose()
    this.mirror = null
    this.waterMat.setFloat('mirrorOn', 0)
    if (this.sky) this.waterMat.setTexture('mirrorMap', this.sky)
    const list = this.mirrorList
    if (!this.tier.mirror || !list) return
    const height = this.tier.mirror
    const mirror = new MirrorTexture('lake-mirror', { width: Math.round(height * 1.78), height }, scene, false, Constants.TEXTURETYPE_HALF_FLOAT, Texture.BILINEAR_SAMPLINGMODE, true)
    mirror.mirrorPlane = new Plane(0, -1, 0, 0.02)
    mirror.renderList = []
    mirror.onBeforeRenderObservable.add(() => {
      if (this.mirrorTurn++ % 20 === 0) mirror.renderList = list()
    })
    this.mirror = mirror
    scene.customRenderTargets.push(mirror)
    mirror.onDisposeObservable.addOnce(() => {
      const at = scene.customRenderTargets.indexOf(mirror)
      if (at >= 0) scene.customRenderTargets.splice(at, 1)
    })
    this.waterMat.setTexture('mirrorMap', mirror)
    this.waterMat.setFloat('mirrorOn', 1)
  }

  private buildCube(): void {
    const { scene } = this.ctx
    const probe = new ReflectionProbe('lake-cube', CUBE_SIZE, scene, true, true, true)
    probe.position.set(0, CUBE_AT, 0)
    probe.refreshRate = 0
    const props: Mesh[] = []
    const add = (mesh: Mesh, color: readonly [number, number, number]) => {
      const mat = new Matte(`${mesh.name}-mat`, scene)
      mat.diffuseColor.set(color[0], color[1], color[2])
      mat.specularColor.set(0, 0, 0)
      mat.backFaceCulling = false
      mat.fogEnabled = false
      mesh.material = mat
      mesh.isPickable = false
      mesh.alwaysSelectAsActiveMesh = true
      mesh.setEnabled(false)
      props.push(mesh)
    }
    const floor = CreateDisc('lake-cube-floor', { radius: 300, tessellation: 40 }, scene)
    floor.rotation.x = Math.PI / 2
    floor.position.set(0, CUBE_AT - EYE, 0)
    add(floor, [0.42, 0.39, 0.25])
    for (const ring of RINGS) {
      const mesh = CreateCylinder('lake-cube-ring', { height: ring.top + EYE, diameter: ring.radius * 2, tessellation: 180, cap: Mesh.NO_CAP, sideOrientation: Mesh.DOUBLESIDE, updatable: true }, scene)
      const p = mesh.getVerticesData('position')!
      for (let i = 0; i < p.length; i += 3) if (p[i + 1] > 0) p[i + 1] -= ring.top * 0.45 * Math.abs(Math.sin(Math.atan2(p[i + 2], p[i]) * 23 + ring.radius) * Math.sin(Math.atan2(p[i + 2], p[i]) * 57))
      mesh.setVerticesData('position', p)
      mesh.position.set(0, CUBE_AT + (ring.top - EYE) / 2, 0)
      add(mesh, ring.color)
    }
    probe.renderList!.push(this.skyMesh, ...props)
    const cube = probe.cubeTexture
    cube.onBeforeBindObservable.add(() => { for (const mesh of props) mesh.setEnabled(true) })
    cube.onAfterUnbindObservable.add(() => { for (const mesh of props) mesh.setEnabled(false) })
    this.probe = probe
    this.shading.light.axis.z = Math.log2(CUBE_SIZE) - 1
    this.shading.setCube(cube)
  }

  private lastNight = 0

  /** Follows the clock: called with every light update. */
  setSky(state: SkyState, key: Vector3, fog: Color3): void {
    fog.toLinearSpaceToRef(this.haze)
    this.shading.setSky(state.night, state.glow, key.x, key.z)
    if (Math.abs(state.night - this.lastNight) < 0.04) return
    this.lastNight = state.night
    this.probe?.cubeTexture.resetRefreshCounter()
  }
}
