import { Camera } from '@babylonjs/core/Cameras/camera'
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import { Constants } from '@babylonjs/core/Engines/constants'
import '@babylonjs/core/Engines/Extensions/engine.multiRender'
import '@babylonjs/core/Engines/WebGPU/Extensions/engine.multiRender'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { ClusteredLightContainer } from '@babylonjs/core/Lights/Clustered/clusteredLightContainer'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import { SpotLight } from '@babylonjs/core/Lights/spotLight'
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent'
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration'
import { Material } from '@babylonjs/core/Materials/material'
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import '@babylonjs/core/Materials/Textures/baseTexture.polynomial'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
import { Frustum } from '@babylonjs/core/Maths/math.frustum'
import type { Plane } from '@babylonjs/core/Maths/math.plane'
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { SphericalHarmonics, SphericalPolynomial } from '@babylonjs/core/Maths/sphericalPolynomial'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import { MotionBlurPostProcess } from '@babylonjs/core/PostProcesses/motionBlurPostProcess'
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline'
import { SSAO2RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline'
import { TAARenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/taaRenderingPipeline'
import '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent'
import '@babylonjs/core/Rendering/geometryBufferRendererSceneComponent'
import '@babylonjs/core/Rendering/prePassRendererSceneComponent'
import { Scene } from '@babylonjs/core/scene'
import type * as THREE from 'three'
import { createEngine, createPhysics } from '../boot'
import type { NextStatus } from '../boot'
import { ThreeBridge } from './bridge'
import { TIERS, settingsOf, tierOf, toneMapOf } from './quality'
import type { Tier, TierSettings } from './quality'
import { CrowdPlugin, SurfaceDetail, crowdPhases } from './surface'
import { Debris } from './debris'
import { SparkStreaks } from './sparks'
import type { SparkField } from './sparkField'
import { bakeEnvironmentCube, bakeSky, directionAt, makeSkyFunction, skyDome } from './sky'
import { ReflectionProbe } from '@babylonjs/core/Probes/reflectionProbe'
import type { SkyParams } from './sky'
import { LOOKS } from './look'
import type { Look } from './look'
import { PANORAMA_BOTTOM, loadPanorama } from './panorama'
import type { Panorama } from './panorama'
import { ColorCurves } from '@babylonjs/core/Materials/colorCurves'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'

const MAX_PIXEL_RATIO = 2

/**
 * three's conventions in Babylon's terms, fitted to the classic reference screenshots (all five tracks, day and
 * night): three's ACES pre-scales exposure by 1/0.6; its lights and image-based light land at the factors below of
 * Babylon's for the same intensity; car paint reflects the night environment at `nightPaint`.
 */
/** How far the sky's light on surfaces is pulled to grey: bounce from the ground and stands, which no probe sees. */
const SKY_GREY = 0.4
/** Share of the sun that glints off paint and metal (the gloss rule: about 15 % of the usual shine). */
const SUN_GLINT = 0.15
/** Far enough to hold the sky dome; the mirror's own three camera stops short of it. */
const SKY_FAR = 2000
/** The clouds as seen, against the light they give: a camera exposed for the track clips a bright sky. */
const SKY_SEEN = 0.72
const SCENE_LAYER = 0x0fffffff
const WEBGPU_FIRST_FRAME_MS = 6000

/**
 * Replaces a render target's list only when its contents changed: a new list marks every material dirty while the
 * pre-pass renderer (SSAO, motion blur) is on, which would rebuild shaders every frame.
 */
function setRenderList(target: RenderTargetTexture, list: AbstractMesh[]): void {
  const old = target.renderList
  if (old && old.length === list.length && old.every((m, i) => m === list[i])) return
  target.renderList = list
}

/** A Babylon camera whose view comes straight from a three.js camera's world matrix. */
class ThreeCamera extends Camera {
  private readonly view = Matrix.Identity()

  copyFrom(cam: THREE.PerspectiveCamera): void {
    Matrix.FromArrayToRef(cam.matrixWorldInverse.elements, 0, this.view)
    const e = cam.matrixWorld.elements
    this.position.set(e[12], e[13], e[14])
    this.fov = (cam.fov * Math.PI) / 180
    this.minZ = cam.near
    this.maxZ = cam.far
  }

  override _getViewMatrix(): Matrix {
    return this.view
  }

  override _isSynchronizedViewMatrix(): boolean {
    return false
  }
}

export type FrameOptions = {
  /** The module's Graphics quality setting (low/med/high); `?quality=` overrides it. */
  quality: string
  exposure: number
  bloom: { enabled: boolean; strength: number; threshold: number; radius: number }
  shadows: boolean
  shadowSize: number
  night: boolean
  /** The rear-view mirror rectangle in CSS pixels from the top left, or null when it is hidden. */
  mirror: { x: number; y: number; w: number; h: number } | null
  /** Extra views drawn over the main one (CSS pixels from the top left), e.g. the track test's replay angles. */
  views?: { camera: THREE.PerspectiveCamera; x: number; y: number; w: number; h: number }[]
}

export type ThreeInputs = {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  mirrorCam: THREE.PerspectiveCamera
  sun: THREE.DirectionalLight
  hemi: THREE.HemisphereLight
  skyDay: THREE.Object3D
  sky: SkyParams
  /** The colour of the ground the classic day reflection map was rendered with (linear). */
  ground: [number, number, number]
  /** The night light tower glows: Phase 3 hangs a spot light at each one. */
  towers: THREE.Object3D[]
  /** Contact sparks, simulated by the module and drawn here as streaks. */
  sparks?: SparkField
}

/** Parts whose reach is under this share of their distance are left out of the main view (a few pixels at 720p). */
const VIEW_DETAIL = 0.005
/** The same for the rear-view mirror, which is 128 pixels tall. */
const MIRROR_DETAIL = 0.025
/** Beyond SHADOW_DETAIL_RANGE metres from the camera, casters with a smaller radius (metres) are left out of the shadow map: trim, lenses and wheel pieces whose shadow falls inside the body's. */
const SHADOW_SMALL = 0.7
const SHADOW_DETAIL_RANGE = 8

type CrowdUniforms = { uTime: { value: number }; uLift: { value: number } }

/**
 * Runs the classic module's three.js scene on Babylon (`?engine=next`, Phase 2 of docs/shorttrack/PLAN.md): WebGPU
 * with a WebGL2 fallback, an HDR pipeline with ACES and bloom, a baked Preetham sky with matching image-based light,
 * the sun's shadow map, fog and the rear-view mirror. `window.__stNext` reports the backend, Havok and frames.
 */
export class Presenter {
  readonly scene: Scene
  /** Havok body debris for hard hits; set once Havok is running. */
  debris: Debris | null = null
  readonly status: NextStatus
  private readonly camera: ThreeCamera
  private readonly mirrorCamera: ThreeCamera
  private readonly sun: DirectionalLight
  private readonly hemi: HemisphericLight
  private readonly pipeline: DefaultRenderingPipeline
  private shadows: ShadowGenerator | CascadedShadowGenerator | null = null
  private tier: Tier | null = null
  private settings: TierSettings = TIERS.medium
  private ssao: SSAO2RenderingPipeline | null = null
  private taa: TAARenderingPipeline | null = null
  private motionBlur: MotionBlurPostProcess | null = null
  private towerLights: SpotLight[] = []
  private towerCluster: ClusteredLightContainer | null = null
  private readonly surface: SurfaceDetail
  private readonly materialIp: ImageProcessingConfiguration
  private readonly crowd: { plugin: CrowdPlugin; u: CrowdUniforms }[] = []
  private readonly cheering = new WeakSet<Material>()
  private readonly bridge: ThreeBridge
  private readonly mirror: RenderTargetTexture
  private readonly mirrorQuad: Mesh
  private readonly sparks: SparkStreaks
  private inputs: ThreeInputs | null = null
  private dome: Mesh | null = null
  private pixelRatio = 1
  private mirrorOn = false
  private mirrorDrawn = -2
  private envIntensity = 1
  private envScale = 1
  private skies: { day: Panorama; night: Panorama } | null = null
  private readonly skyFiles: Promise<{ day: Panorama; night: Panorama } | null>
  private nightDome: Mesh | null = null
  private sunDisc: Mesh | null = null
  private backdrop: Mesh | null = null
  private dayEnv: BaseTexture | null = null
  private nightEnv: BaseTexture | null = null
  private night: boolean | null = null

  constructor(readonly engine: AbstractEngine, status: NextStatus, classicQuality = 'low') {
    this.status = status
    const scene = new Scene(engine)
    this.scene = scene
    scene.skipPointerMovePicking = true
    scene.skipPointerDownPicking = true
    scene.skipPointerUpPicking = true
    scene.detachControl()
    scene.useRightHandedSystem = true
    scene.clearColor = new Color4(0, 0, 0, 1)
    scene.ambientColor = new Color3(0, 0, 0)
    this.camera = new ThreeCamera('main', Vector3.Zero(), scene)
    this.camera.layerMask = SCENE_LAYER
    this.mirrorCamera = new ThreeCamera('mirror', Vector3.Zero(), scene)
    this.mirrorCamera.layerMask = SCENE_LAYER
    scene.activeCameras = [this.camera]

    this.sun = new DirectionalLight('sun', new Vector3(-0.5, -1, -0.3), scene)
    this.sun.autoUpdateExtends = false
    this.sun.autoCalcShadowZBounds = false
    this.hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene)

    this.pipeline = new DefaultRenderingPipeline('main', true, scene, [this.camera])
    this.pipeline.samples = 4
    this.pipeline.fxaaEnabled = false
    this.pipeline.imageProcessingEnabled = true
    const ip = this.pipeline.imageProcessing
    ip.toneMappingEnabled = true
    ip.toneMappingType = toneMapOf(location.search) === 'aces' ? ImageProcessingConfiguration.TONEMAPPING_ACES : ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL
    ip.contrast = 1
    this.pipeline.bloomKernel = 64
    this.pipeline.bloomScale = 0.5

    this.surface = new SurfaceDetail(scene)
    const curves = new ColorCurves()
    ip.colorCurves = curves
    ip.vignetteEnabled = true
    ip.vignetteStretch = 0.4
    ip.vignetteColor = new Color4(0, 0, 0, 0)
    ip.vignetteBlendMode = ImageProcessingConfiguration.VIGNETTEMODE_MULTIPLY
    const full = tierOf(location.search, classicQuality) !== 'low'
    this.skyFiles = new URLSearchParams(location.search).get('sky') === 'classic' ? Promise.resolve(null)
      : Promise.all([loadPanorama(scene, 'day', full), loadPanorama(scene, 'night', full)]).then(([day, night]) => ({ day, night })).catch((error) => {
        console.warn('Sky pictures unavailable, painting the sky instead', error)
        return null
      })
    const materialIp = new ImageProcessingConfiguration()
    materialIp.applyByPostProcess = true
    this.materialIp = materialIp
    this.bridge = new ThreeBridge(scene, () => ({ intensity: this.envIntensity, scale: this.envScale }), {
      imageProcessing: materialIp,
      material: (mat, m) => this.surface.apply(mat, m, this.settings.surfaceDetail),
      instanced: (mesh, o, mats) => {
        const material = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.Material
        const u = material.userData?.crowd as CrowdUniforms | undefined
        if (!u) return
        mesh.thinInstanceSetBuffer('crowdPhase', crowdPhases(o.instanceMatrix.count), 1, true)
        for (const mat of mats) {
          if (this.cheering.has(mat)) continue
          this.cheering.add(mat)
          const plugin = new CrowdPlugin(mat)
          plugin.isEnabled = this.settings.crowdMotion
          this.crowd.push({ plugin, u })
        }
      },
    })

    this.mirror = new RenderTargetTexture('mirror', { width: 512, height: 128 }, scene, false, true, Constants.TEXTURETYPE_HALF_FLOAT)
    this.mirror.activeCamera = this.mirrorCamera
    this.mirror.samples = 2
    this.mirror.gammaSpace = false
    this.mirror.refreshRate = 2
    this.mirror.onAfterRenderObservable.add(() => {
      this.mirrorDrawn = this.status.frames
    })
    this.mirrorQuad = this.makeQuad('mirror-quad', this.mirror, true)
    this.sparks = new SparkStreaks(scene, materialIp, SCENE_LAYER)
  }

  /**
   * The rear-view mirror is a quad in the main view, just inside the near plane and sized to the mirror frame, so its
   * linear HDR image goes through the same pipeline (tone mapping, TAA) as the rest of the frame.
   */
  private makeQuad(name: string, texture: RenderTargetTexture, flip: boolean): Mesh {
    const quad = new Mesh(name, this.scene)
    const data = new VertexData()
    data.positions = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]
    data.normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
    data.uvs = flip ? [1, 0, 0, 0, 0, 1, 1, 1] : [0, 0, 1, 0, 1, 1, 0, 1]
    data.indices = [0, 1, 2, 0, 2, 3]
    data.applyToMesh(quad)
    const mat = new PBRMaterial(name, this.scene)
    mat.unlit = true
    mat.albedoTexture = texture
    mat.albedoColor = new Color3(1, 1, 1)
    mat.imageProcessingConfiguration = this.materialIp
    mat.backFaceCulling = false
    mat.fogEnabled = false
    mat.depthFunction = Constants.ALWAYS
    mat.sideOrientation = Material.CounterClockWiseSideOrientation
    quad.material = mat
    quad.layerMask = SCENE_LAYER
    quad.renderingGroupId = 3
    quad.rotationQuaternion = new Quaternion()
    quad.alwaysSelectAsActiveMesh = true
    quad.isPickable = false
    quad.isVisible = false
    return quad
  }

  /** Hooks up the classic module's three.js objects and bakes the day sky and its lighting. */
  /**
   * Takes the page's scene and bakes the sky and its light. The bakes are long, so `pause` is awaited between them:
   * the page passes one that lets it answer a tap while the track loads.
   */
  async attach(inputs: ThreeInputs, pause: () => Promise<void> = () => Promise.resolve()): Promise<void> {
    this.inputs = inputs
    this.skies = await this.skyFiles
    await pause()
    const texture = this.skies?.day.texture ?? bakeSky(this.scene, inputs.sky)
    await pause()
    const bottom = this.skies ? PANORAMA_BOTTOM : 1
    this.dome = this.makeDome(texture, bottom)
    if (this.skies) (this.dome.material as PBRMaterial).albedoColor.set(SKY_SEEN, SKY_SEEN, SKY_SEEN)
    // the sun disc carries radiance in the tens of thousands; an unfiltered cube would smear it over whole mip
    // texels and every glossy surface would reflect a blown-out sky, so the reflection copy leaves it out
    const reflected = this.skies ? texture : bakeSky(this.scene, inputs.sky, 12)
    await pause()
    this.dayEnv = this.makeProbe(this.dome, reflected, inputs, this.irradiance(inputs))
    if (this.skies) {
      this.nightDome = this.makeDome(this.skies.night.texture, bottom)
      this.nightDome.isVisible = false
      this.nightEnv = this.makeProbe(this.nightDome, this.skies.night.texture, inputs, this.floodlitAmbient())
      this.sunDisc = this.makeSunDisc(inputs.sky.sun)
    }
    this.scene.environmentTexture = this.dayEnv
    this.makeBackdrop()
    this.makeTowerLights(inputs.towers)
  }

  /** Whether the pictures from `sky/` are up (the module then leaves its own cloud deck and night sphere out). */
  get panoramic(): boolean {
    return !!this.skies
  }

  private makeDome(texture: RawTexture, bottom: number): Mesh {
    const dome = skyDome(this.scene, texture, 1500, bottom)
    ;(dome.material as PBRMaterial).imageProcessingConfiguration = this.materialIp
    dome.layerMask = SCENE_LAYER
    return dome
  }

  /**
   * Babylon renders the environment from the dome itself (so cube faces follow its own convention). While it does,
   * the dome draws with a copy of its material whose reflection slot holds a tiny dummy cube, so WebGPU never samples
   * the cube it is writing.
   */
  private makeProbe(dome: Mesh, texture: RawTexture, inputs: ThreeInputs, light: SphericalPolynomial): BaseTexture {
    const probe = new ReflectionProbe(`${dome.name}-env`, 128, this.scene, true, true, true)
    probe.renderList!.push(dome)
    probe.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE
    const material = (dome.material as PBRMaterial).clone(`${dome.name}-probe`)
    material.reflectionTexture = bakeEnvironmentCube(this.scene, inputs.sky, inputs.ground, 4)
    material.albedoTexture = texture
    material.albedoColor.set(1, 1, 1)
    probe.cubeTexture.setMaterialForRendering(dome, material)
    probe.cubeTexture.sphericalPolynomial = light
    return probe.cubeTexture
  }

  /** A shell in front of the sky that draws no colour, only depth: ambient occlusion reads empty depth as a wall right in front of the lens. */
  private makeBackdrop(): void {
    const shell = this.dome!.clone('backdrop'), mat = new PBRMaterial('backdrop', this.scene)
    mat.unlit = true
    mat.disableColorWrite = true
    mat.backFaceCulling = false
    mat.fogEnabled = false
    mat.imageProcessingConfiguration = this.materialIp
    shell.material = mat
    shell.layerMask = SCENE_LAYER
    shell.isVisible = true
    shell.alphaIndex = 2
    this.backdrop = shell
  }

  /** A bright disc with a soft halo where the sun stands; bloom spreads it on the tiers that have bloom. */
  private makeSunDisc(sun: [number, number, number]): Mesh {
    const N = 128, data = new Uint8Array(N * N * 4)
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const r = Math.hypot(x + 0.5 - N / 2, y + 0.5 - N / 2) / (N / 2), core = Math.min(1, Math.max(0, (0.075 - r) * 40)), halo = Math.max(0, 1 - r) ** 5 * 0.16
      const v = Math.min(255, (core + halo) * 255)
      data.set([v, v * 0.95, v * 0.84, 255], (y * N + x) * 4)
    }
    const texture = new RawTexture(data, N, N, Constants.TEXTUREFORMAT_RGBA, this.scene, false)
    texture.gammaSpace = false
    const quad = new Mesh('sun-disc', this.scene), shape = new VertexData(), k = 210
    shape.positions = [-k, -k, 0, k, -k, 0, k, k, 0, -k, k, 0]
    shape.normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]
    shape.uvs = [0, 0, 1, 0, 1, 1, 0, 1]
    shape.indices = [0, 1, 2, 0, 2, 3]
    shape.applyToMesh(quad)
    const mat = new PBRMaterial('sun-disc', this.scene)
    mat.unlit = true
    mat.albedoTexture = texture
    mat.albedoColor = new Color3(9, 9, 9)
    mat.alphaMode = Constants.ALPHA_ADD
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND
    mat.alpha = 0.999
    mat.backFaceCulling = false
    mat.disableDepthWrite = true
    mat.fogEnabled = false
    mat.imageProcessingConfiguration = this.materialIp
    quad.material = mat
    quad.layerMask = SCENE_LAYER
    quad.renderingGroupId = 0
    quad.alphaIndex = 1
    quad.infiniteDistance = true
    quad.isPickable = false
    const l = Math.hypot(...sun)
    quad.position.set((sun[0] / l) * 1400, (sun[1] / l) * 1400, (sun[2] / l) * 1400)
    quad.billboardMode = Mesh.BILLBOARDMODE_ALL
    return quad
  }

  /** Night's fill: ten banks of floodlights bouncing off the track and the stands, a little sky from above. */
  private floodlitAmbient(): SphericalPolynomial {
    const sh = new SphericalHarmonics(), N = 400, direction = new Vector3(), colour = new Color3()
    for (let i = 0; i < N; i++) {
      const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), a = i * 2.399963
      direction.set(r * Math.cos(a), y, r * Math.sin(a))
      const side = Math.exp(-((y - 0.25) ** 2) * 7), up = Math.max(0, y)
      colour.set(0.10 + side * 0.62 + up * 0.10, 0.10 + side * 0.64 + up * 0.13, 0.105 + side * 0.66 + up * 0.22)
      sh.addLight(direction, colour, (4 * Math.PI) / N)
    }
    sh.convertIncidentRadianceToIrradiance()
    sh.convertIrradianceToLambertianRadiance()
    return SphericalPolynomial.FromHarmonics(sh)
  }

  /** Spot lights at the light towers, aimed at the track; clustered so all ten light every material. */
  private makeTowerLights(towers: THREE.Object3D[]): void {
    const cluster = new ClusteredLightContainer('towers', [], this.scene)
    if (!cluster.isSupported) {
      cluster.dispose()
      return
    }
    this.towerCluster = cluster
    for (const [i, t] of towers.entries()) {
      const p = t.position, from = new Vector3(p.x, p.y, p.z)
      const at = new Vector3(-p.x, 0, -p.z).normalize().scaleInPlace(45).addInPlace(new Vector3(p.x, 0, p.z))
      const light = new SpotLight(`tower${i}`, from, at.subtract(from).normalize(), 1.3, 2, this.scene)
      light.diffuse = new Color3(1, 0.95, 0.86)
      light.specular = light.diffuse.clone()
      light.intensity = 0
      light.range = 220
      cluster.addLight(light)
      this.towerLights.push(light)
    }
    cluster.setEnabled(false)
  }

  /** Turns the quality tier's features on and off. */
  private applyTier(tier: Tier): void {
    if (tier === this.tier) return
    this.tier = tier
    const s = settingsOf(tier, location.search)
    // SSAO and motion blur add per-pixel position and velocity outputs; below 24 inter-stage variables (the WebGPU
    // default is 16) the PBR shaders with cascaded shadows no longer fit, so those two step aside
    const limits = (this.engine as AbstractEngine & { currentLimits?: { maxInterStageShaderVariables?: number } }).currentLimits
    if (limits && (limits.maxInterStageShaderVariables ?? 16) < 24) s.ssao = s.motionBlur = false
    this.settings = s
    ;(this.status as NextStatus & { tier?: Tier }).tier = tier
    this.pipeline.samples = s.msaa
    this.pipeline.fxaaEnabled = s.fxaa
    this.shadows?.dispose()
    this.shadows = null
    if (s.shadows === 'single') {
      const g = new ShadowGenerator(s.shadowSize, this.sun)
      g.usePercentageCloserFiltering = true
      g.filteringQuality = ShadowGenerator.QUALITY_MEDIUM
      this.shadows = g
    } else if (s.shadows === 'cascaded') {
      const g = new CascadedShadowGenerator(s.shadowSize, this.sun)
      g.numCascades = 4
      g.lambda = 0.85
      g.shadowMaxZ = 180
      g.stabilizeCascades = true
      g.useContactHardeningShadow = true
      g.contactHardeningLightSizeUVRatio = 0.03
      g.filteringQuality = ShadowGenerator.QUALITY_HIGH
      g.bias = 0.002
      g.normalBias = 0.02
      this.shadows = g
    }
    this.ssao?.dispose()
    this.ssao = null
    if (s.ssao) {
      const ssao = new SSAO2RenderingPipeline('ssao', this.scene, { ssaoRatio: 0.5, blurRatio: 1 }, [this.camera], true)
      ssao.radius = 1.6
      ssao.totalStrength = 1.15
      ssao.base = 0.05
      ssao.samples = 16
      ssao.epsilon = 0.06
      ssao.expensiveBlur = true
      ssao.maxZ = 250
      this.ssao = ssao
    }
    this.taa?.dispose()
    this.taa = null
    if (s.taa) {
      this.taa = new TAARenderingPipeline('taa', this.scene, [this.camera])
      this.taa.samples = 8
    }
    this.motionBlur?.dispose(this.camera)
    this.motionBlur = null
    if (s.motionBlur) {
      this.motionBlur = new MotionBlurPostProcess('motion', this.scene, 1, this.camera)
      this.motionBlur.motionStrength = 0.35
      this.motionBlur.motionBlurSamples = this.tier === 'ultra' ? 16 : 8
      // camera motion from depth: no per-object velocity pass (object-based blur on ultra)
      this.motionBlur.isObjectBased = this.tier === 'ultra'
    }
    for (const c of this.crowd) c.plugin.isEnabled = s.crowdMotion
    this.bridge.refreshMaterials()
  }

  /** Diffuse light of the day sky above the horizon and the ground below, as Babylon's spherical polynomial. */
  private irradiance(inputs: ThreeInputs): SphericalPolynomial {
    const radiance = makeSkyFunction(inputs.sky), sh = new SphericalHarmonics(), W = 64, H = 32
    let total = 0
    const dir = new Vector3(), col = new Color3()
    for (let r = 0; r < H; r++) {
      const v = (r + 0.5) / H, solid = ((Math.PI * 2) / W) * (Math.PI / H) * Math.sin(v * Math.PI)
      for (let c = 0; c < W; c++) {
        const d = directionAt((c + 0.5) / W, v)
        const L = d[1] < 0 ? inputs.ground : this.skies ? this.skies.day.sample((c + 0.5) / W, v) : radiance(d)
        dir.set(d[0], d[1], d[2])
        const grey = L[0] * 0.3 + L[1] * 0.5 + L[2] * 0.2
        col.set(L[0] + (grey - L[0]) * SKY_GREY, L[1] + (grey - L[1]) * SKY_GREY, L[2] + (grey - L[2]) * SKY_GREY)
        sh.addLight(dir, col, solid)
        total += solid
      }
    }
    if (this.skies) {
      sh.scaleInPlace((4 * Math.PI) / total)
      sh.convertIncidentRadianceToIrradiance()
      sh.convertIrradianceToLambertianRadiance()
      return SphericalPolynomial.FromHarmonics(sh)
    }
    // the sun disc is far smaller than a sample but carries much of the sky's light; add it on its own
    const sl = Math.hypot(...inputs.sky.sun), sd: [number, number, number] = [inputs.sky.sun[0] / sl, inputs.sky.sun[1] / sl, inputs.sky.sun[2] / sl]
    const disc = radiance(sd), discSolid = 2 * Math.PI * (1 - 0.9999566769464484) * 0.6
    sh.addLight(dir.set(sd[0], sd[1], sd[2]), col.set(disc[0], disc[1], disc[2]), discSolid)
    total += discSolid
    sh.scaleInPlace((4 * Math.PI) / total)
    sh.convertIncidentRadianceToIrradiance()
    sh.convertIrradianceToLambertianRadiance()
    return SphericalPolynomial.FromHarmonics(sh)
  }

  /** Render pixels per CSS pixel, like three's setPixelRatio; Babylon's scaling level is the inverse (CSS pixels per render pixel), capped at 2. */
  setPixelRatio(ratio: number): void {
    this.pixelRatio = Math.min(Math.max(ratio, 0.25), MAX_PIXEL_RATIO)
    this.engine.setHardwareScalingLevel(1 / this.pixelRatio)
  }

  getPixelRatio(): number {
    return this.pixelRatio
  }

  resize(): void {
    this.engine.resize()
  }

  /** Draws one frame of the three.js scene. */
  frame(o: FrameOptions): void {
    const t = this.inputs
    if (!t) return
    this.applyTier(tierOf(location.search, o.quality))
    t.scene.updateMatrixWorld()
    t.camera.updateMatrixWorld()
    t.mirrorCam.updateMatrixWorld()
    const look: Look = LOOKS[o.night ? 'night' : 'day']
    this.envIntensity = look.ambient
    this.envScale = look.paint
    if (o.night !== this.night) {
      this.night = o.night
      this.scene.environmentTexture = o.night ? this.nightEnv ?? this.dayEnv : this.dayEnv
      const ip = this.pipeline.imageProcessing
      ip.contrast = look.contrast
      ip.colorCurves!.globalSaturation = look.saturation
      ip.colorCurves!.shadowsHue = look.shadowHue
      ip.colorCurves!.shadowsDensity = look.shadowTint
      ip.colorCurves!.highlightsHue = look.highlightHue
      ip.colorCurves!.highlightsDensity = look.highlightTint
      ip.colorCurvesEnabled = true
      ip.vignetteWeight = look.vignette
    }
    const eye = t.camera.matrixWorld.elements
    this.bridge.viewer.set(eye[12], eye[13], eye[14])
    this.bridge.detail = (this.tier === 'ultra' ? VIEW_DETAIL / 2 : VIEW_DETAIL) * Math.tan((t.camera.fov * Math.PI) / 360) / Math.tan(Math.PI / 6)
    this.bridge.sync(t.scene)
    this.debris?.update()
    if (t.sparks) this.sparks.draw(t.sparks, t.camera, this.engine.getRenderHeight())
    this.camera.copyFrom(t.camera)
    this.syncLights(t, look, o)
    this.syncFog(t, look)
    if (this.dome) this.dome.isVisible = t.skyDay.visible
    if (this.nightDome) this.nightDome.isVisible = !t.skyDay.visible
    if (this.sunDisc) this.sunDisc.isVisible = t.skyDay.visible
    if (this.backdrop) this.backdrop.isVisible = !!this.ssao
    const ip = this.pipeline.imageProcessing
    ip.exposure = look.exposure
    const towersOn = o.night && this.settings.nightLights && !!this.towerCluster
    if (this.towerCluster && this.towerCluster.isEnabled() !== towersOn) this.towerCluster.setEnabled(towersOn)
    if (towersOn) for (const l of this.towerLights) l.intensity = look.towers
    for (const c of this.crowd) {
      c.plugin.time = c.u.uTime.value
      c.plugin.lift = c.u.uLift.value
    }
    this.pipeline.bloomEnabled = o.bloom.enabled
    this.pipeline.bloomThreshold = o.bloom.threshold
    this.pipeline.bloomWeight = o.bloom.strength
    this.syncMirror(t, o)
    this.syncViews(t, o)
    this.engine.beginFrame()
    this.scene.render()
    this.engine.endFrame()
    this.status.frames += 1
    if (this.status.frames % 30 === 0) this.status.fps = Math.round(this.engine.getFps())
  }

  private syncLights(t: ThreeInputs, look: Look, o: FrameOptions): void {
    const s = t.sun, p = s.position, q = s.target.position
    this.sun.position.set(p.x, p.y, p.z)
    this.sun.direction.set(q.x - p.x, q.y - p.y, q.z - p.z).normalize()
    this.sun.diffuse.set(...look.sunColor)
    this.sun.diffuse.scaleToRef(SUN_GLINT, this.sun.specular)
    this.sun.intensity = look.sun
    const sc = s.shadow.camera
    this.sun.orthoLeft = sc.left
    this.sun.orthoRight = sc.right
    this.sun.orthoTop = sc.top
    this.sun.orthoBottom = sc.bottom
    this.sun.shadowMinZ = sc.near
    this.sun.shadowMaxZ = sc.far
    this.sun.shadowEnabled = !!this.shadows && o.shadows && s.castShadow
    const map = this.shadows?.getShadowMap()
    if (map && this.shadows instanceof CascadedShadowGenerator) setRenderList(map, this.sun.shadowEnabled ? this.nearCamera(this.shadows.shadowMaxZ) : [])
    else if (map && this.shadows) {
      const size = Math.max(o.shadowSize, this.settings.shadowSize)
      if (map.getSize().width !== size) map.resize(size)
      this.shadows.bias = Math.abs(s.shadow.bias) * 2
      this.shadows.normalBias = s.shadow.normalBias
      setRenderList(map, this.sun.shadowEnabled ? this.inShadowBox(sc) : [])
    }
    this.hemi.intensity = 0
  }

  private readonly lightView = Matrix.Identity()
  private readonly lightTarget = new Vector3()
  private readonly local = new Vector3()

  /** Casters inside the sun's shadow box, as three culls its shadow camera; the rest would only cost draws. */
  private inShadowBox(sc: THREE.OrthographicCamera): Mesh[] {
    this.lightTarget.copyFrom(this.sun.position).addInPlace(this.sun.direction)
    Matrix.LookAtRHToRef(this.sun.position, this.lightTarget, Vector3.Up(), this.lightView)
    const out: Mesh[] = []
    for (const mesh of this.bridge.casters) {
      if (mesh.alwaysSelectAsActiveMesh) {
        out.push(mesh)
        continue
      }
      const sphere = mesh.getBoundingInfo().boundingSphere, r = sphere.radiusWorld
      if (r < SHADOW_SMALL && Vector3.DistanceSquared(sphere.centerWorld, this.camera.position) > SHADOW_DETAIL_RANGE * SHADOW_DETAIL_RANGE) continue
      Vector3.TransformCoordinatesToRef(sphere.centerWorld, this.lightView, this.local)
      const depth = -this.local.z
      if (this.local.x + r < sc.left || this.local.x - r > sc.right || this.local.y + r < sc.bottom || this.local.y - r > sc.top || depth + r < sc.near || depth - r > sc.far) continue
      out.push(mesh)
    }
    return out
  }

  /** Casters within `range` of the camera: the cascades only reach that far, so anything beyond is wasted draws. */
  private nearCamera(range: number): Mesh[] {
    const out: Mesh[] = [], c = this.camera.position
    for (const mesh of this.bridge.casters) {
      const sphere = mesh.getBoundingInfo().boundingSphere
      const distance = Vector3.Distance(sphere.centerWorld, c)
      if (mesh.alwaysSelectAsActiveMesh || (distance - sphere.radiusWorld < range && (sphere.radiusWorld >= SHADOW_SMALL || distance <= SHADOW_DETAIL_RANGE))) out.push(mesh)
    }
    return out
  }

  private mirrorPlanes: Plane[] = []

  /** Visible meshes inside a camera's view (a render list is drawn without the scene's culling). */
  private inView(camera: ThreeCamera, detail: number): Mesh[] {
    this.mirrorPlanes = Frustum.GetPlanes(camera.getTransformationMatrix())
    const out: Mesh[] = []
    for (const m of this.scene.meshes) {
      if (!(m.layerMask & SCENE_LAYER) || !m.isVisible || !m.isEnabled() || m === this.mirrorQuad || m === this.backdrop || this.tiles.some((tile) => tile.quad === m)) continue
      if (m.alwaysSelectAsActiveMesh || m.infiniteDistance) out.push(m as Mesh)
      else if (m.isInFrustum(this.mirrorPlanes)) {
        const sphere = m.getBoundingInfo().boundingSphere
        if (sphere.radiusWorld >= detail * Vector3.Distance(sphere.centerWorld, camera.position)) out.push(m as Mesh)
      }
    }
    return out
  }

  private syncFog(t: ThreeInputs, look: Look): void {
    const fog = t.scene.fog as THREE.Fog | null
    if (!fog) {
      this.scene.fogMode = Scene.FOGMODE_NONE
      return
    }
    this.scene.fogMode = Scene.FOGMODE_LINEAR
    this.scene.fogStart = look.fogStart
    this.scene.fogEnd = look.fogEnd
    this.scene.fogColor.set(...look.fog)
  }

  private readonly tiles: { camera: ThreeCamera; target: RenderTargetTexture; quad: Mesh; on: boolean }[] = []

  /** Extra cameras (the Garage preview, replay angles), each drawn into a picture that hangs in the main view like the mirror, so it gets the same exposure and grade. */
  private syncViews(t: ThreeInputs, o: FrameOptions): void {
    const list = o.views ?? [], canvas = this.engine.getRenderingCanvas()!
    const scale = this.engine.getRenderWidth() / (canvas.clientWidth || 1)
    while (this.tiles.length < list.length) {
      const n = this.tiles.length, camera = new ThreeCamera(`view${n}`, Vector3.Zero(), this.scene)
      camera.layerMask = SCENE_LAYER
      const target = new RenderTargetTexture(`view${n}`, { width: 16, height: 16 }, this.scene, false, true, Constants.TEXTURETYPE_HALF_FLOAT)
      target.activeCamera = camera
      target.samples = 4
      target.gammaSpace = false
      this.tiles.push({ camera, target, quad: this.makeQuad(`view${n}`, target, false), on: false })
    }
    this.tiles.forEach((tile, i) => {
      const view = list[i], on = !!view && view.w > 0 && view.h > 0, targets = this.scene.customRenderTargets
      if (on !== tile.on) {
        tile.on = on
        tile.quad.isVisible = on
        if (on) targets.push(tile.target)
        else targets.splice(targets.indexOf(tile.target), 1)
      }
      if (!on) return
      const width = Math.max(16, Math.round(view.w * scale)), height = Math.max(16, Math.round(view.h * scale)), size = tile.target.getSize()
      if (size.width !== width || size.height !== height) {
        tile.target.resize({ width, height })
        tile.target.gammaSpace = false
      }
      view.camera.updateMatrixWorld()
      tile.camera.copyFrom(view.camera)
      tile.camera.maxZ = SKY_FAR
      setRenderList(tile.target, this.inView(tile.camera, VIEW_DETAIL))
      this.hang(tile.quad, view, t.camera)
    })
  }

  /** Hangs a quad just inside the near plane over a rectangle of the page (CSS pixels from the top left). */
  private hang(q: Mesh, r: { x: number; y: number; w: number; h: number }, cam: THREE.PerspectiveCamera): void {
    const canvas = this.engine.getRenderingCanvas()!, cw = canvas.clientWidth || 1, ch = canvas.clientHeight || 1
    const e = cam.matrixWorld.elements, d = cam.near * 2
    const hh = d * Math.tan((cam.fov * Math.PI) / 360), hw = hh * (cw / ch)
    const nx = ((r.x + r.w / 2) / cw) * 2 - 1, ny = 1 - ((r.y + r.h / 2) / ch) * 2
    q.position.set(e[12] - e[8] * d + e[0] * nx * hw + e[4] * ny * hh, e[13] - e[9] * d + e[1] * nx * hw + e[5] * ny * hh, e[14] - e[10] * d + e[2] * nx * hw + e[6] * ny * hh)
    q.rotationQuaternion!.set(cam.quaternion.x, cam.quaternion.y, cam.quaternion.z, cam.quaternion.w)
    q.scaling.set((r.w / cw) * 2 * hw, (r.h / ch) * 2 * hh, 1)
  }

  private syncMirror(t: ThreeInputs, o: FrameOptions): void {
    const on = !!o.mirror
    if (on !== this.mirrorOn) {
      this.mirrorOn = on
      const list = this.scene.customRenderTargets
      if (on) list.push(this.mirror)
      else list.splice(list.indexOf(this.mirror), 1)
      this.mirrorQuad.isVisible = on
    }
    if (!o.mirror) return
    if (this.status.frames - this.mirrorDrawn !== 1) {
      this.mirrorCamera.copyFrom(t.mirrorCam)
      this.mirrorCamera.maxZ = SKY_FAR
      setRenderList(this.mirror, this.inView(this.mirrorCamera, MIRROR_DETAIL))
    }
    this.hang(this.mirrorQuad, o.mirror, t.camera)
  }

  /** Which three.js meshes the bridge could not draw (custom shaders), for the console. */
  skipped(): string[] {
    return [...this.bridge.skipped]
  }
}

/** Starts Babylon on the classic module's canvas; resolves once the engine (and Havok) are ready. */
export async function createPresenter(canvas: HTMLCanvasElement, quality = 'low'): Promise<Presenter> {
  const params = new URLSearchParams(location.search)
  const status: NextStatus = { backend: null, physics: null, frames: 0, fps: 0, error: null, fellBack: params.get('fallback') === '1' }
  window.__stNext = status
  try {
    const { engine, backend } = await createEngine(canvas, params.get('gpu'))
    status.backend = backend
    const presenter = new Presenter(engine, status, quality)
    presenter.setPixelRatio(window.devicePixelRatio || 1)
    const toWebGl = (reason: string) => {
      if (backend !== 'webgpu') return
      console.warn(`${reason}, reloading on WebGL2`)
      const q = new URLSearchParams(location.search)
      q.set('gpu', 'webgl')
      q.set('fallback', '1')
      location.replace(`${location.pathname}?${q}`)
    }
    engine.onContextLostObservable.add(() => toWebGl('WebGPU device lost'))
    if (backend === 'webgpu') setTimeout(() => { if (status.frames === 0) toWebGl('WebGPU drew no frames') }, WEBGPU_FIRST_FRAME_MS)
    void createPhysics(presenter.scene).then(() => { status.physics = 'havok'; presenter.debris = new Debris(presenter.scene) }, (error: unknown) => { console.warn('Havok did not start', error) })
    return presenter
  } catch (error) {
    status.error = error instanceof Error ? error.message : String(error)
    throw error
  }
}
