/**
 * What the vehicles and gear are made of. Their models (`tools/builders_kit.py`) carry colour on the mesh and name each part's surface
 * (`surf:rubber`); this gives every surface its close-up grain, repeated by the metre, and its shine. `LakeShading.ts` reads the finish by
 * the material's name; a host world without it gets the plain highlight set here. Per the owner's gloss rule only paint, metal, moulded plastic and vinyl
 * shine, and faintly; glass and lenses are the exception.
 */
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { Scene } from '@babylonjs/core/scene'
import { SCAN_BASE } from './ScanTextures'

interface Surface {
  /** Metres one repeat of the pictures covers. */
  tile?: number
  color?: true
  relief?: number
  highlight?: number
  alpha?: number
  /** Lit from inside: how much of its own colour it gives off. */
  glow?: number
}

export const SURFACES = {
  coat: { highlight: 0.07 },
  flake: { tile: 0.16, color: true, highlight: 0.09 },
  plastic: { tile: 0.055, relief: 0.35, highlight: 0.025 },
  rubber: { tile: 0.14, color: true, relief: 0.5 },
  vinyl: { tile: 0.075, relief: 0.4, highlight: 0.025 },
  cloth: { tile: 0.05, relief: 0.3 },
  carpet: { tile: 0.2, color: true, relief: 0.7 },
  cork: { tile: 0.05, color: true, relief: 0.4 },
  walnut: { tile: 0.42, color: true, relief: 0.25 },
  metal: { tile: 0.12, color: true, relief: 0.18, highlight: 0.08 },
  mirror: { highlight: 0.1 },
  glass: { highlight: 0.3, alpha: 0.1 },
  tint: { highlight: 0.3, alpha: 0.5 },
  lens: { highlight: 0.3 },
  lamp: { highlight: 0.1, glow: 0.06 },
  headlamp: { highlight: 0.1, glow: 0.06 },
  screen: { glow: 0.55 },
} as const satisfies Record<string, Surface>

export type SurfaceKind = keyof typeof SURFACES

/** Kinds that borrow another's relief. */
const RELIEF: Partial<Record<SurfaceKind, string>> = { cloth: 'carpet' }
/** The brightness pictures average about 0.75; this puts the model's own colour back. */
const LIFT = 1.28

export function isSurface(kind: string): kind is SurfaceKind { return kind in SURFACES }

const textures = new WeakMap<Scene, Map<string, Texture>>()

function repeat(scene: Scene, file: string, tile: number): Texture {
  let own = textures.get(scene)
  if (!own) textures.set(scene, (own = new Map()))
  const key = `${file}@${tile}`
  let texture = own.get(key)
  if (!texture) {
    texture = new Texture(`${SCAN_BASE}surfaces/${file}.avif`, scene, { samplingMode: Texture.TRILINEAR_SAMPLINGMODE })
    texture.uScale = texture.vScale = 1 / tile
    texture.anisotropicFilteringLevel = 8
    own.set(key, texture)
  }
  return texture
}

export function surfaceMaterial(scene: Scene, kind: SurfaceKind): StandardMaterial {
  const spec: Surface = SURFACES[kind]
  const material = new StandardMaterial(`rr-surf-${kind}`, scene)
  const lift = spec.color ? LIFT : 1
  material.diffuseColor.set(lift, lift, lift)
  material.ambientColor.set(0.3, 0.3, 0.3)
  const shine = spec.highlight ?? 0
  material.specularColor.set(shine, shine, shine)
  material.specularPower = 60
  material.backFaceCulling = false
  if (spec.tile && spec.color) material.diffuseTexture = repeat(scene, `${kind}-color`, spec.tile)
  if (spec.tile && spec.relief) {
    const relief = repeat(scene, `${RELIEF[kind] ?? kind}-normal`, spec.tile)
    relief.level = spec.relief
    material.bumpTexture = relief
  }
  if (spec.alpha) material.alpha = spec.alpha
  if (spec.glow) material.emissiveColor.set(spec.glow, spec.glow, spec.glow)
  return material
}
