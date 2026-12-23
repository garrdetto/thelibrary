/**
 * Loads scanned pictures from `/modules/rackreel/textures/`: single textures and 2D arrays with one scan per layer. Each picture goes
 * from the decoder straight to the GPU, one layer at a time, so a set of 4K layers never sits in memory as raw pixels.
 */
import { Constants } from '@babylonjs/core/Engines/constants'
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine'
import type { InternalTexture } from '@babylonjs/core/Materials/Textures/internalTexture'
import { RawTexture2DArray } from '@babylonjs/core/Materials/Textures/rawTexture2DArray'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { Scene } from '@babylonjs/core/scene'

export const SCAN_BASE = '/modules/rackreel/textures/'

interface GpuUpload {
  _device: { queue: { copyExternalImageToTexture(source: object, target: object, size: number[]): void } }
  generateMipmaps(texture: InternalTexture): void
}

interface GlUpload {
  _gl: WebGL2RenderingContext
  _bindTextureDirectly(target: number, texture: InternalTexture | null, force?: boolean): boolean
  _unpackFlipY(flip: boolean): void
}

async function picture(file: string): Promise<ImageBitmap> {
  const response = await fetch(SCAN_BASE + file)
  if (!response.ok) throw new Error(`${file}: ${response.status}`)
  return createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
}

function uploadLayer(engine: AbstractEngine, texture: InternalTexture, layer: number, bitmap: ImageBitmap): void {
  if (engine.isWebGPU) {
    const gpu = engine as unknown as GpuUpload
    gpu._device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: texture._hardwareTexture!.underlyingResource, origin: [0, 0, layer] }, [bitmap.width, bitmap.height])
    return
  }
  const host = engine as unknown as GlUpload
  const gl = host._gl
  host._bindTextureDirectly(gl.TEXTURE_2D_ARRAY, texture, true)
  host._unpackFlipY(false)
  gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, bitmap.width, bitmap.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
  host._bindTextureDirectly(gl.TEXTURE_2D_ARRAY, null)
}

function finish(engine: AbstractEngine, texture: InternalTexture): void {
  if (engine.isWebGPU) {
    (engine as unknown as GpuUpload).generateMipmaps(texture)
    return
  }
  const host = engine as unknown as GlUpload
  host._bindTextureDirectly(host._gl.TEXTURE_2D_ARRAY, texture, true)
  host._gl.generateMipmap(host._gl.TEXTURE_2D_ARRAY)
  host._bindTextureDirectly(host._gl.TEXTURE_2D_ARRAY, null)
}

/** One scan per layer, tiled and mipmapped. Every file must have the same size. */
export async function scanArray(scene: Scene, name: string, files: readonly string[], anisotropy: number): Promise<RawTexture2DArray> {
  const engine = scene.getEngine()
  let texture: RawTexture2DArray | null = null
  for (let layer = 0; layer < files.length; layer++) {
    const bitmap = await picture(files[layer])
    if (!texture) {
      texture = new RawTexture2DArray(null, bitmap.width, bitmap.height, files.length, Constants.TEXTUREFORMAT_RGBA, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE)
      texture.name = name
      texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE
      texture.anisotropicFilteringLevel = anisotropy
    }
    uploadLayer(engine, texture.getInternalTexture()!, layer, bitmap)
    bitmap.close()
  }
  finish(engine, texture!.getInternalTexture()!)
  return texture!
}

/** A single picture that resolves once it can be drawn. */
export function scanTexture(scene: Scene, file: string, options: { mipmaps?: boolean; anisotropy?: number; clampV?: boolean } = {}): Promise<Texture> {
  return new Promise((resolve, reject) => {
    const texture: Texture = new Texture(SCAN_BASE + file, scene, {
      noMipmap: options.mipmaps === false,
      invertY: false,
      samplingMode: options.mipmaps === false ? Texture.BILINEAR_SAMPLINGMODE : Texture.TRILINEAR_SAMPLINGMODE,
      onLoad: () => resolve(texture),
      onError: (message) => reject(new Error(`${file}: ${message ?? 'not loaded'}`)),
    })
    texture.anisotropicFilteringLevel = options.anisotropy ?? 1
    if (options.clampV) texture.wrapV = Texture.CLAMP_ADDRESSMODE
  })
}
