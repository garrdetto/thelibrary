/**
 * The materials of Montello's ground and pavement. In a world with photographed surfaces (`usePhotoSurfaces`, Life Sim)
 * they are scans of the real thing in the town's own colours; anywhere else they are the lake country's painted ones.
 * None of them shines: roads, concrete and ground stay matt.
 */
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Scene } from '@babylonjs/core/scene'
import { photoSurfaces, type PhotoKey } from '../../foxlake/surfaces/PhotoSurfaces'
import { PUV, PUV_ORIGIN, SurfacePlugin, type SurfaceLook } from '../../foxlake/surfaces/SurfacePlugin'

export interface Layer extends Partial<SurfaceLook> { key: PhotoKey }
export interface SurfaceSpec {
  /** The surface's colour with a scan (linear light), and how much it drifts over tens of metres. */
  color: readonly [number, number, number]
  drift?: number
  layers: readonly Layer[]
  /** The painted stand-in for worlds without scans. */
  painted: { texture: () => BaseTexture | null; tint?: Color3 }
  zOffset?: number
  ambient?: number
}

/**
 * How far a surface is pulled toward the eye so it wins over what it lies on. The pull grows with distance and slant, so
 * a big one shows roads through curbs and walls in front of them; a reversed depth buffer tells layers a millimetre
 * apart and needs hardly any. WebGL gets no finer depth from reversing it, so there the full pull stays.
 */
export function layerPull(scene: Scene, offset: number): number {
  const engine = scene.getEngine()
  return engine.useReverseDepthBuffer && engine.isWebGPU ? offset * 0.04 : offset
}

export function surfaceMaterial(scene: Scene, name: string, spec: SurfaceSpec): StandardMaterial {
  const mat = new StandardMaterial(name, scene)
  mat.specularColor = Color3.Black()
  const ambient = spec.ambient ?? 0.35
  mat.ambientColor = new Color3(ambient, ambient, ambient)
  mat.backFaceCulling = false
  if (spec.zOffset) mat.zOffset = layerPull(scene, spec.zOffset)
  const scans = photoSurfaces(scene)
  if (!scans) {
    const texture = spec.painted.texture()
    if (texture) mat.diffuseTexture = texture
    if (spec.painted.tint) mat.diffuseColor = spec.painted.tint
    return mat
  }
  mat.diffuseColor = new Color3(...spec.color).toGammaSpace()
  new SurfacePlugin(mat, spec.layers.map(({ key, ...look }) => ({ set: scans.get(key), look: { bump: 1, drift: 0, contrast: 1, ...look } })), spec.drift ?? 0.16)
  return mat
}

export function isPhotographed(mat: StandardMaterial): boolean {
  return !!mat.pluginManager?.getPlugin('PhotoSurface')
}

/** Lays scans on a mesh by map position. `xz` holds a map x, z pair per vertex, `lane` what `SurfacePlugin` reads across a road or along a walk. */
export function layByMetres(mesh: Mesh, xz: ArrayLike<number>, lane?: ArrayLike<number | undefined>): void {
  const n = xz.length / 2
  if (!n) return
  const ox = Math.floor(xz[0] / PUV_ORIGIN) * PUV_ORIGIN, oz = Math.floor(xz[1] / PUV_ORIGIN) * PUV_ORIGIN
  const puv = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    puv[i * 4] = xz[i * 2] - ox
    puv[i * 4 + 1] = xz[i * 2 + 1] - oz
    puv[i * 4 + 2] = lane?.[i * 2] ?? 0
    puv[i * 4 + 3] = lane?.[i * 2 + 1] ?? 0
  }
  mesh.setVerticesData(PUV, puv, false, 4)
}
