import manifest from '../../shared/assets.json'

export type Mount = 'floor' | 'wall' | 'ceiling'

export type CatalogModel = {
  index: number
  key: string
  label: string
  category: string
  mount: Mount
  /** Width, height and depth in metres at catalog size. */
  size: [number, number, number]
  source: string
  authors: string[]
}

/** The furniture and decor catalog, in the engine's order (native/src/doc/Catalog.inc is generated from the same list). */
export const catalog: CatalogModel[] = manifest.models.map((model, index) => ({
  index,
  key: model.key,
  label: model.label,
  category: model.category,
  mount: model.mount as Mount,
  size: [model.size[0], model.size[1], model.size[2]],
  source: model.source,
  authors: model.authors,
}))

export const catalogCategories = [...new Set(catalog.map((model) => model.category))]

const byKey = new Map(catalog.map((model) => [model.key, model.index]))

export function catalogIndex(key: unknown): number | null {
  return typeof key === 'string' ? (byKey.get(key) ?? null) : null
}

export function catalogModel(index: number): CatalogModel {
  return catalog[index] ?? catalog[0]
}

/** Engine bounds on resizing an item, relative to its catalog size (native kMinItemScale, kMaxItemScale). */
export const MIN_ITEM_SCALE = 0.5
export const MAX_ITEM_SCALE = 2

export function searchCatalog(query: string, category: string): CatalogModel[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return catalog.filter((model) => {
    if (category && model.category !== category) return false
    const text = `${model.label} ${model.category} ${model.mount}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}
