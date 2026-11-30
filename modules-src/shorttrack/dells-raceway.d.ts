import type * as THREE from 'three'
import type { DellsLayout } from './shared/DellsScenery'

type Pt = (s: number) => number[]
export const DELLS_WALL_STRIPE: number
export function dellsWallPaint(opts: { addMesh: (geo: THREE.BufferGeometry, mat: THREE.Material) => unknown; ribbon: (fa: Pt, fb: Pt, s0: number, s1: number, segs: number, rep: number, mode: string) => THREE.BufferGeometry; ptY: (lat: number, yf: (s: number) => number) => Pt; wallTop: (s: number) => number; P: number; HW: number }): void
export const DELLS_TURN_EDGE: { concrete: number; strip: number; reach: number; taper: number; rib: number }
export function dellsTurnEdge(b: { P: number; L: number; TURN: number }): { spans: number[][]; straights: number[][]; k: (s: number) => number }
export function dellsApron(opts: {
  addMesh: (geo: THREE.BufferGeometry, mat: THREE.Material) => unknown
  ribbon: (fa: Pt, fb: Pt, s0: number, s1: number, segs: number, rep: number, mode: string) => THREE.BufferGeometry
  center: (s: number) => { x: number; z: number; nx: number; nz: number }
  heightAt: (s: number, lat: number) => number
  P: number; L: number; TURN: number; HW: number; AP: number
  TEX: Record<string, THREE.Texture | null | undefined> | null
}): { straights: number[][]; k: (s: number) => number }
export function buildDellsRaceway(opts: {
  scene: THREE.Object3D
  center: (s: number) => { x: number; z: number; nx: number; nz: number }
  ribbon: (fa: Pt, fb: Pt, s0: number, s1: number, segs: number, rep: number, mode: string) => THREE.BufferGeometry
  wallTop: (s: number) => number
  P: number; L: number; TURN: number; HW: number; AP?: number; S_LINE: number
  TEX: Record<string, THREE.Texture | null | undefined>
  glassMat: THREE.Material
  layout?: DellsLayout
}): { seats: number[][]; ground: (s: number, lat: number) => number; items: Map<string, THREE.Group>; reach: number; inPits: (s: number, lat: number) => boolean; topLat: number }
