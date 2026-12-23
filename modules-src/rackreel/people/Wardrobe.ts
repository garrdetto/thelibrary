/**
 * What each catalog item is sewn from: garment pieces with a fabric, a dye and a print, innermost first. Items no one has cut a pattern
 * for (`hat:` and `pack:`) come from the older hunter model and are fitted to the head and back.
 */
import type { Sex } from './PeopleData'

export type Fabric = 'jersey' | 'melange' | 'denim' | 'fleece' | 'sherpa' | 'cord' | 'leather' | 'herringbone' | 'poplin' | 'wool' | 'pique' | 'canvas' | 'suede'
export type Print = 'plaid-red' | 'plaid-lumber' | 'plaid-green' | 'plaid-blue' | 'plaid-autumn' | 'plaid-grey' | 'gingham' | 'camo-woodland' | 'camo-timber' | 'camo-marsh' | 'camo-snow' | 'camo-blaze'

export interface Garment {
  /** One pattern, or one for each body. */
  piece: string | Record<Sex, string>
  fabric: Fabric | 'painted'
  dye: string
  print?: Print
  /** 1 boots, 2 trousers over them, 3 a shirt, 4 bibs, 5 a jacket or rubber boots, 6 a vest. */
  layer: number
}

/** Metres one repeat of a weave covers (0.35 for the rest), and of a print. */
export const FABRIC_SPAN: Partial<Record<Fabric | 'painted', number>> = { canvas: 0.16, poplin: 0.22, denim: 0.3 }
export const PRINT_SPAN = (print: Print): number => (print.startsWith('camo') ? 0.62 : print === 'gingham' ? 0.1 : 0.17)

const TEE = { m: 'tee', f: 'tee-fitted' }
const TANK = { m: 'tank', f: 'tank-fitted' }
const SHIRT = { m: 'shirt', f: 'shirt-fitted' }
const JEANS = { m: 'jeans', f: 'jeans-fitted' }

const tee = (dye: string, fabric: Fabric = 'jersey'): Garment[] => [{ piece: TEE, fabric, dye, layer: 3 }]
const tank = (dye: string, fabric: Fabric = 'jersey'): Garment[] => [{ piece: TANK, fabric, dye, layer: 3 }]
const long = (dye: string, fabric: Fabric = 'jersey', print?: Print): Garment[] => [{ piece: 'longsleeve', fabric, dye, print, layer: 3 }]
const shirt = (dye: string, fabric: Fabric = 'poplin', print?: Print): Garment[] => [{ piece: SHIRT, fabric, dye, print, layer: 3 }]
const polo = (dye: string): Garment[] => [{ piece: 'polo', fabric: 'pique', dye, layer: 3 }]
const sweater = (dye: string, fabric: Fabric = 'wool'): Garment[] => [{ piece: 'sweater', fabric, dye, layer: 3 }]
const jacket = (dye: string, fabric: Fabric, under: string, print?: Print): Garment[] => [{ piece: 'jacket-inner', fabric: 'jersey', dye: under, layer: 3 }, { piece: 'jacket', fabric, dye, print, layer: 5 }]
const pants = (piece: Garment['piece'], fabric: Fabric, dye: string, print?: Print): Garment => ({ piece, fabric, dye, print, layer: piece === 'bibs' ? 4 : 2 })
const BOOTS: Garment = { piece: 'boots', fabric: 'leather', dye: '#7a4e2c', layer: 1 }
const DARK_BOOTS: Garment = { ...BOOTS, dye: '#3d2c22' }
const RUBBER: Garment = { piece: 'boots-tall', fabric: 'canvas', dye: '#3c4433', layer: 5 }
const SHOES: Garment = { piece: 'shoes', fabric: 'painted', dye: '#ffffff', layer: 1 }
const TRAIL: Garment = { piece: 'trail-shoes', fabric: 'painted', dye: '#ffffff', layer: 1 }

export const TOPS: Record<string, Garment[]> = {
  'jacket-camo': jacket('#ffffff', 'canvas', '#4a4c38', 'camo-woodland'),
  'jacket-flannel': shirt('#ffffff', 'melange', 'plaid-red'),
  'jacket-canvas': jacket('#a97f4c', 'canvas', '#d9d0bd'),
  'jacket-blaze': jacket('#ff5a0a', 'poplin', '#3a3a38'),
  'jacket-angler': long('#a9c8d6', 'poplin'),
  'jacket-tank': tank('#b4b5b8', 'melange'),
  'jacket-tee-white': tee('#eceae4'), 'jacket-tee-black': tee('#26262a'), 'jacket-tee-navy': tee('#27344f'), 'jacket-tee-heather': tee('#a3a5a9', 'melange'),
  'jacket-hoodie-grey': sweater('#96989d', 'fleece'), 'jacket-hoodie-black': sweater('#29292d', 'fleece'),
  'jacket-oxford': shirt('#b9cfe6'), 'jacket-polo': polo('#2f5a40'), 'jacket-denim': jacket('#5876a0', 'denim', '#eceae4'), 'jacket-sweater': sweater('#e6dcc4', 'cord'),
  'jacket-jersey-red': tank('#b3242b', 'pique'), 'jacket-jersey-white': tank('#ecebe6', 'pique'), 'jacket-jersey-blue': tank('#2949a6', 'pique'),
  'jacket-raglan': long('#e4e3de'), 'jacket-longsleeve': long('#6d7348', 'melange'),
  'jacket-lumber': shirt('#ffffff', 'melange', 'plaid-lumber'), 'jacket-plaid-green': shirt('#ffffff', 'melange', 'plaid-green'), 'jacket-plaid-blue': shirt('#ffffff', 'melange', 'plaid-blue'),
  'jacket-plaid-autumn': shirt('#ffffff', 'melange', 'plaid-autumn'), 'jacket-plaid-grey': shirt('#ffffff', 'melange', 'plaid-grey'), 'jacket-gingham': shirt('#ffffff', 'poplin', 'gingham'),
  'jacket-chambray': shirt('#7f9cbd', 'denim'), 'jacket-worksuede': shirt('#8f6f4e', 'suede'),
  'jacket-timber': jacket('#ffffff', 'canvas', '#5b4d3a', 'camo-timber'), 'jacket-marsh': jacket('#ffffff', 'canvas', '#8a7a55', 'camo-marsh'), 'jacket-snow': jacket('#ffffff', 'canvas', '#d8d9d8', 'camo-snow'),
  'jacket-blazecamo': jacket('#ffffff', 'canvas', '#3a3a38', 'camo-blaze'), 'jacket-leather': jacket('#5b3a24', 'leather', '#d9d0bd'), 'jacket-suede': jacket('#9c6b3f', 'suede', '#efe6d2'),
  'jacket-sherpa': jacket('#e3d8bf', 'sherpa', '#6b4a33'), 'jacket-fleece': jacket('#3f5d57', 'fleece', '#c9c7bf'), 'jacket-wool': jacket('#ffffff', 'wool', '#e4e0d4', 'plaid-lumber'),
  'jacket-tweed': [{ piece: 'suit-jacket', fabric: 'herringbone', dye: '#8b7a62', layer: 5 }],
  'jacket-henley': long('#b0573a', 'melange'), 'jacket-thermal': long('#d8ccb0', 'pique'), 'jacket-stormlong': long('#42505c', 'fleece'), 'jacket-camolong': long('#ffffff', 'jersey', 'camo-timber'),
  'jacket-tee-olive': tee('#626743'), 'jacket-tee-rust': tee('#a4502c'), 'jacket-tee-sky': tee('#8fb4cf'), 'jacket-tee-camo': [{ piece: TEE, fabric: 'jersey', dye: '#ffffff', print: 'camo-woodland', layer: 3 }],
  'jacket-tank-black': tank('#28282b'), 'jacket-tank-sage': tank('#8f9f83'),
  'jacket-polo-navy': polo('#28395c'), 'jacket-polo-cream': polo('#e9dfc6'),
  'jacket-knit-forest': sweater('#33513f'), 'jacket-knit-burgundy': sweater('#6d2932'), 'jacket-knit-oat': sweater('#c6b28e', 'cord'), 'jacket-knit-navy': sweater('#2b3a55'),
}

export const VESTS: Record<string, Garment[]> = {
  'vest-none': [],
  'vest-blaze': [{ piece: 'vest', fabric: 'poplin', dye: '#ff5c0c', layer: 6 }],
  'vest-fishing': [{ piece: 'vest', fabric: 'canvas', dye: '#a89a72', layer: 6 }],
  'vest-fleece': [{ piece: 'vest', fabric: 'fleece', dye: '#4b5b4a', layer: 6 }],
  'vest-sherpa': [{ piece: 'vest', fabric: 'sherpa', dye: '#ddd0b4', layer: 6 }],
  'vest-denim': [{ piece: 'vest', fabric: 'denim', dye: '#4c678e', layer: 6 }],
  'vest-leather': [{ piece: 'vest', fabric: 'leather', dye: '#553722', layer: 6 }],
  'vest-timber': [{ piece: 'vest', fabric: 'canvas', dye: '#ffffff', print: 'camo-timber', layer: 6 }],
}

export const BOTTOMS: Record<string, Garment[]> = {
  'pants-camo': [BOOTS, pants('trousers', 'canvas', '#ffffff', 'camo-woodland')],
  'pants-jeans': [BOOTS, pants(JEANS, 'denim', '#7d9cc4')],
  'pants-waders': [{ ...RUBBER, dye: '#3a3f35' }, pants('bibs', 'canvas', '#5d6549')],
  'pants-blaze': [DARK_BOOTS, pants('bibs', 'poplin', '#ff5a0a')],
  'pants-khaki': [BOOTS, pants('trousers', 'canvas', '#b8a27a')],
  'pants-darkjeans': [DARK_BOOTS, pants(JEANS, 'denim', '#3c4d70')],
  'pants-chinos': [SHOES, pants('trousers', 'poplin', '#b79a6b')],
  'pants-joggers': [TRAIL, pants('leggings', 'melange', '#a0a2a6')],
  'pants-shorts': [TRAIL, pants('shorts', 'canvas', '#b5a077')],
  'pants-bball-red': [SHOES, pants('shorts', 'pique', '#b3242b')], 'pants-bball-white': [SHOES, pants('shorts', 'pique', '#ecebe6')], 'pants-bball-blue': [SHOES, pants('shorts', 'pique', '#2949a6')],
  'pants-gym': [TRAIL, pants('shorts-short', 'poplin', '#3f4247')],
  'pants-jorts': [SHOES, pants('shorts', 'denim', '#86a3c6')],
  'pants-timber': [BOOTS, pants('trousers', 'canvas', '#ffffff', 'camo-timber')], 'pants-marsh': [RUBBER, pants('trousers', 'canvas', '#ffffff', 'camo-marsh')], 'pants-snow': [DARK_BOOTS, pants('trousers', 'canvas', '#ffffff', 'camo-snow')],
  'pants-duck': [BOOTS, pants('trousers', 'canvas', '#8a6236')], 'pants-cord': [BOOTS, pants('trousers', 'cord', '#7d5a3a')], 'pants-wool': [DARK_BOOTS, pants('trousers', 'wool', '#ffffff', 'plaid-green')],
  'pants-tweed': [SHOES, pants('trousers', 'herringbone', '#8b7a62')], 'pants-blackjeans': [DARK_BOOTS, pants(JEANS, 'denim', '#34363b')], 'pants-washed': [SHOES, pants(JEANS, 'denim', '#b3c6da')],
  'pants-overalls': [BOOTS, pants('bibs', 'denim', '#5d7ba6')], 'pants-duckbibs': [BOOTS, pants('bibs', 'canvas', '#95693a')], 'pants-camobibs': [RUBBER, pants('bibs', 'canvas', '#ffffff', 'camo-marsh')],
  'pants-leggings': [TRAIL, pants('leggings', 'jersey', '#2c2d32')], 'pants-leggings-camo': [TRAIL, pants('leggings', 'jersey', '#ffffff', 'camo-timber')],
  'pants-shorts-olive': [BOOTS, pants('shorts', 'canvas', '#686b48')], 'pants-shorts-camo': [TRAIL, pants('shorts', 'canvas', '#ffffff', 'camo-woodland')],
}

export type Hat = { from: 'model'; part: string } | { from: 'piece'; piece: string; fabric: Fabric; dye: string } | { from: 'knit'; fabric: Fabric; dye: string; print?: Print }
export const HATS: Record<string, Hat | null> = {
  'cap-none': null,
  ...Object.fromEntries(['cap-blaze', 'cap-camo', 'cap-bucket', 'cap-backwards', 'cap-visor', 'cap-cowboy'].map((id) => [id, { from: 'model', part: `hat:${id}` } as Hat])),
  'cap-felt': { from: 'piece', piece: 'fedora', fabric: 'wool', dye: '#6f5a44' }, 'cap-felt-black': { from: 'piece', piece: 'fedora', fabric: 'wool', dye: '#2b2a2c' },
  'cap-beanie-blaze': { from: 'knit', fabric: 'cord', dye: '#ff5c0c' }, 'cap-beanie-charcoal': { from: 'knit', fabric: 'cord', dye: '#43464b' }, 'cap-beanie-forest': { from: 'knit', fabric: 'cord', dye: '#36523d' },
  'cap-beanie-camo': { from: 'knit', fabric: 'fleece', dye: '#ffffff', print: 'camo-timber' },
}

export interface Outfit { garments: Garment[]; hat: Hat | null; pack: boolean }

/** Everything worn, innermost first. Something always covers the body, whatever is asked for. */
export function outfitOf(items: readonly string[]): Outfit {
  const top = items.find((id) => id in TOPS) ?? 'jacket-tee-heather'
  const bottom = items.find((id) => id in BOTTOMS) ?? 'pants-jeans'
  const vest = items.find((id) => id in VESTS) ?? 'vest-none'
  const hat = items.find((id) => id in HATS)
  const over = VESTS[vest]
  const coat = TOPS[top].find((g) => g.layer === 5)
  // Under a vest a coat's collar would stand through it, so its cloth is worn as a field shirt there.
  const upper: Garment[] = over.length && coat ? [{ ...coat, piece: 'longsleeve', layer: 3 }] : TOPS[top]
  const garments = [...upper, ...over, ...BOTTOMS[bottom]]
  return { garments: garments.sort((a, b) => a.layer - b.layer), hat: hat ? HATS[hat] : null, pack: items.includes('pack-hunting') }
}

export const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]

export const HUE_RGB: Record<string, [number, number, number]> = Object.fromEntries(Object.entries({
  black: '#2a2522', espresso: '#33241a', brown: '#553a26', chestnut: '#6c412a', auburn: '#7e3f24', ginger: '#b0602d', sandy: '#9c7b50', blond: '#cfae74', ash: '#8f8271', grey: '#9b9895', white: '#dedbd5',
}).map(([id, hex]) => [id, rgbOf(hex)]))
