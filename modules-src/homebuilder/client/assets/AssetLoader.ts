import manifest from '../../shared/assets.json'
import type { Engine, Quality } from '../wasm/Engine'

type SkyEntry = (typeof manifest.skies)[number]
type Files = { albedo: string; detail: string }

/** The files of the sharpest tier a set has at or below `tier` (some sets stop at 2048, one at 1024), else its smallest. */
function filesAt(tiers: Record<string, Files | undefined>, tier: string): Files & { tier: string } {
  const have = Object.keys(tiers).filter((key) => tiers[key]).sort((a, b) => Number(a) - Number(b))
  const key = [...have].reverse().find((candidate) => Number(candidate) <= Number(tier)) ?? have[0]
  return { ...(tiers[key] as Files), tier: key }
}

/** A texture set the engine knows by index: the finishes first, then every part of every catalog model and person, in manifest order. */
type TextureSlot = { key: string; label: string; files: (tier: string) => Files & { tier: string }; model: boolean }

const slots: TextureSlot[] = [
  ...manifest.sets.map((set) => ({ key: set.key, label: set.label, files: (tier: string) => filesAt(set.tiers, tier), model: false })),
  ...manifest.models.flatMap((model) =>
    model.parts.map((part, index) => ({
      key: `${model.key}/${index}`,
      label: `${model.label} (${part.name})`,
      files: (tier: string) => filesAt(part.tiers, tier),
      model: true,
    })),
  ),
  ...manifest.people.flatMap((person) =>
    person.parts.map((part) => ({
      key: `${person.key}/${part.name}`,
      label: `${person.label} (${part.name})`,
      files: (tier: string) => filesAt(part.tiers, tier),
      model: true,
    })),
  ),
]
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

function modelTier(quality: Quality): string {
  return quality === 'low' ? '1024' : '2048'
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
  private readonly models = new Set<number>()
  private readonly modelsLoading = new Set<number>()
  private readonly modelsFailed = new Set<number>()
  private readonly people = new Set<number>()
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
    this.models.clear()
    this.modelsLoading.clear()
    this.modelsFailed.clear()
    manifest.sets.forEach((set, index) => {
      this.engine.defineTexture(index, set.key, set.metres, set.tint === 'paint', set.height, set.average)
    })
    slots.forEach((slot, index) => {
      if (slot.model) this.engine.defineTexture(index, slot.key, 1, false, 0, [0.5, 0.5, 0.5])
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
    return this.loading.size + this.modelsLoading.size
  }

  /** What is on the GPU now, for tests: texture set keys with their tier, and failures. */
  report() {
    return {
      sets: [...this.uploaded].map(([index, tier]) => `${slots[index]?.key}@${tier}`).sort(),
      failed: [...[...this.failed].map((index) => slots[index]?.key), ...[...this.modelsFailed].map((index) => manifest.models[index]?.key)].sort(),
      models: [...this.models].map((index) => manifest.models[index]?.key).sort(),
      loading: this.loading.size + this.modelsLoading.size,
    }
  }

  private poll() {
    if (this.stopped) return
    for (const index of this.engine.wantedTextures(slots.length)) {
      if (!this.loading.has(index) && !this.failed.has(index)) void this.loadSet(index)
    }
    for (const index of this.engine.wantedModels(manifest.models.length)) {
      if (!this.modelsLoading.has(index) && !this.modelsFailed.has(index)) void this.loadModel(index)
    }
    const person = this.engine.wantedPerson()
    if (person !== null && !this.people.has(person)) void this.loadPerson(person)
  }

  private async loadModel(index: number) {
    const model = manifest.models[index]
    if (!model) return
    this.modelsLoading.add(index)
    this.onProgress(this.pending())
    try {
      const bytes = new Uint8Array(await (await this.fetchFile(model.mesh)).arrayBuffer())
      if (this.stopped) return
      if (!this.engine.uploadModel(index, bytes)) throw new Error('The engine did not take the mesh.')
      this.models.add(index)
    } catch (error) {
      this.modelsFailed.add(index)
      console.warn(`[homebuilder] could not load the ${model.label}`, error)
    } finally {
      this.modelsLoading.delete(index)
      this.onProgress(this.pending())
    }
  }

  /** `people` holds those asked for: the engine keeps their files through a device restart, and a failed one waits before another try. */
  private async loadPerson(index: number) {
    const person = manifest.people[index]
    if (!person) return
    this.people.add(index)
    try {
      const bytes = new Uint8Array(await (await this.fetchFile(person.mesh)).arrayBuffer())
      if (this.stopped) return
      if (!this.engine.uploadPerson(index, bytes)) throw new Error('The engine did not take the file.')
    } catch (error) {
      console.warn(`[homebuilder] could not load the ${person.label}`, error)
      window.setTimeout(() => this.people.delete(index), 5000)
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
    const set = slots[index]
    if (!set) return
    const tierOf = (quality: Quality) => (set.model ? modelTier(quality) : textureTier(quality))
    const files = set.files(tierOf(this.quality))
    const tier = files.tier
    if (this.uploaded.get(index) === tier) return
    this.loading.add(index)
    this.onProgress(this.pending())
    try {
      const [albedo, detail] = await Promise.all([this.fetchFile(files.albedo).then(decode), this.fetchFile(files.detail).then(decode)])
      try {
        if (this.stopped || set.files(tierOf(this.quality)).tier !== tier) return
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
      this.onProgress(this.pending())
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
    sky.skyShare * TARGET_IRRADIANCE,
  ]
}
