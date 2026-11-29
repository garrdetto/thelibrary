import type { Object3D } from 'three'

/**
 * Merges the rigid meshes under `root` into one mesh per material (in root space); anything under `exclude` (moving
 * or deforming parts) is left alone. Returns the mesh counts before and after.
 */
export function batchStatic(root: Object3D, exclude?: (Object3D | null | undefined)[]): { before: number; after: number }
