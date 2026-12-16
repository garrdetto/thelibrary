import manifest from '../../shared/assets.json'
import type { Engine, Quality } from '../wasm/Engine'

type SetEntry = (typeof manifest.sets)[number]
type SkyEntry = (typeof manifest.skies)[number]
export type SkyKey = SkyEntry['key'] | 'simple'

const ASSET_BASE = '/modules/homebuilder/assets/'
const TARGET_IRRADIANCE = 8
const POLL_MS = 400

export const skyChoices: { key: SkyKey; label: string }[] = [
  ...manifest.skies.map((sky) => ({ key: sky.key as SkyKey, label: sky.label })),
  { key: 'simple', label: 'Simple (no photo)' },
]

export const DEFAULT_SKY: SkyKey = 'partly-cloudy'

/** How a photographer would expose each sky for the house rather than the sunlit lawn (EV, added to the Exposure slider). */
const skyExposure: Record<string, number> = { 'partly-cloudy': 0, 'clear-noon': 1.1, afternoon: 0.35, overcast: 0.6 }

const versions = manifest.versions as Record<string, string>

function textureTier(quality: Quality): string {
  return quality === 'low' ? '1024' : quality === 'high' ? '2048' : '4096'
}

function skyTier(quality: Quality): string {
  return quality === 'ultra' ? '8192' : '4096'
}

function assetUrl(path: string): string {
  const version = versions[path]
  return `${ASSET_BASE}${path}${version ? `?v=${version}` : ''}`
}

async function decode(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
}

/**
 * Brings the photographic materials and skies to the engine. Texture sets load only when the scene asks for them, at the
 * resolution the Graphics setting calls for; downloaded files stay in memory (still compressed), so a graphics-device
 * restart or a return to an earlier setting does not download them again.
 */
export class AssetLoader {
  private readonly files = new Map<string, Promise<Blob>>()
  private readonly uploaded = new Map<number, string>()
  private readonly loading = new Set<number>()
  private readonly failed = new Set<number>()
  private quality: Quality
  private sky: SkyKey = DEFAULT_SKY
  private skyRequest = 0
  private timer = 0
  private stopped = false
  private attached = false

  onSkyChange: (active: boolean, sunElevationDegrees: number | null, exposureEv: number) => void = () => {}
  onProgress: (pending: number) => void = () => {}

  constructor(private readonly engine: Engine, quality: Quality) {
    this.quality = quality
  }

  /** Call once the engine reports ready, and again after every device restart. */
  attach() {
    this.attached = true
    this.uploaded.clear()
    this.loading.clear()
    this.failed.clear()
    manifest.sets.forEach((set, index) => {
      this.engine.defineTexture(index, set.key, set.metres, set.tint === 'paint', set.height, set.average)
    })
    void this.applySky()
    window.clearInterval(this.timer)
    this.timer = window.setInterval(() => this.poll(), POLL_MS)
    this.poll()
  }

  stop() {
    this.stopped = true
    window.clearInterval(this.timer)
  }

  setQuality(quality: Quality) {
    if (quality === this.quality) return
    const skyChanged = skyTier(quality) !== skyTier(this.quality)
    this.quality = quality
    if (!this.attached) return
    for (const index of [...this.uploaded.keys()]) void this.loadSet(index)
    if (skyChanged) void this.applySky()
  }

  setSky(sky: SkyKey) {
    this.sky = sky
    if (this.attached) void this.applySky()
  }

  get currentSky(): SkyKey {
    return this.sky
  }

  pending(): number {
    return this.loading.size
  }

  /** What is on the GPU now, for tests: texture set keys with their tier, and failures. */
  report() {
    return {
      sets: [...this.uploaded].map(([index, tier]) => `${manifest.sets[index]?.key}@${tier}`).sort(),
      failed: [...this.failed].map((index) => manifest.sets[index]?.key).sort(),
      loading: this.loading.size,
    }
  }

  private poll() {
    if (this.stopped) return
    const wanted = this.engine.wantedTextures()
    for (let index = 0; index < manifest.sets.length && index < 32; index++) {
      if (wanted & (1 << index) && !this.loading.has(index) && !this.failed.has(index)) void this.loadSet(index)
    }
  }

  private fetchFile(path: string): Promise<Blob> {
    let request = this.files.get(path)
    if (!request) {
      request = fetch(assetUrl(path)).then((response) => {
        if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
        return response.blob()
      })
      this.files.set(path, request)
      request.catch(() => this.files.delete(path))
    }
    return request
  }

  private async loadSet(index: number) {
    const set: SetEntry | undefined = manifest.sets[index]
    if (!set) return
    const tier = textureTier(this.quality)
    if (this.uploaded.get(index) === tier) return
    const files = set.tiers[tier as keyof SetEntry['tiers']]
    this.loading.add(index)
    this.onProgress(this.loading.size)
    try {
      const [albedo, detail] = await Promise.all([this.fetchFile(files.albedo).then(decode), this.fetchFile(files.detail).then(decode)])
      try {
        if (this.stopped || textureTier(this.quality) !== tier) return
        const ok = this.engine.uploadTexture(index, 0, albedo) && this.engine.uploadTexture(index, 1, detail)
        if (ok) this.uploaded.set(index, tier)
      } finally {
        albedo.close()
        detail.close()
      }
    } catch (error) {
      this.failed.add(index)
      console.warn(`[homebuilder] could not load the ${set.label} textures`, error)
    } finally {
      this.loading.delete(index)
      this.onProgress(this.loading.size)
    }
  }

  private async applySky() {
    const request = ++this.skyRequest
    const sky = manifest.skies.find((entry) => entry.key === this.sky)
    if (!sky) {
      this.engine.clearSky()
      this.onSkyChange(false, null, 0)
      return
    }
    const file = sky.tiers[skyTier(this.quality) as keyof SkyEntry['tiers']]
    try {
      const bitmap = await this.fetchFile(file.file).then(decode)
      try {
        if (request !== this.skyRequest || this.stopped) return
        this.engine.defineSky(skyValues(sky))
        if (!this.engine.uploadSky(bitmap)) throw new Error('The engine did not take the sky image.')
        this.onSkyChange(true, (Math.asin(Math.min(Math.max(sky.sunDirection[1], -1), 1)) * 180) / Math.PI, skyExposure[sky.key] ?? 0)
      } finally {
        bitmap.close()
      }
    } catch (error) {
      if (request !== this.skyRequest) return
      console.warn('[homebuilder] could not load the sky', error)
      this.engine.clearSky()
      this.onSkyChange(false, null, 0)
    }
  }
}

/**
 * The panorama was measured so that it and its sun together light a level surface at π. Scale every sky to the same
 * light on level ground: like a camera's auto exposure, an overcast day and a clear one both expose correctly at the
 * same setting.
 */
function skyValues(sky: SkyEntry): number[] {
  const scale = TARGET_IRRADIANCE / Math.PI
  const shift = Math.log2(scale)
  // Below the photo the light comes off this scene's own lawn, lit by the same sky: its colour times the light on level ground.
  const lawn = manifest.sets.find((set) => set.key === 'lawn')?.average ?? [0.1, 0.13, 0.06]
  const bounce = lawn.map((value) => (value * TARGET_IRRADIANCE) / Math.PI)
  return [
    ...sky.sunDirection,
    ...sky.sunIrradiance.map((value) => value * scale),
    ...sky.groundRadiance.map((value, channel) => Math.max(value * scale, bounce[channel])),
    ...sky.logRange.map(([low]) => low + shift),
    ...sky.logRange.map(([, high]) => high + shift),
    sky.lowElevation,
  ]
}
