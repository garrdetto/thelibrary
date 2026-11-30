/**
 * The AI field's painted sheets: each car's real iconic scheme as a paint sheet per paint layout (SkinLayout.ts),
 * looked up and painted on the owner's PC by tools/field-skins.mts and published by tools/field-sheets.mts, which
 * writes this file. The pictures are public/modules/shorttrack/field/<scheme>-<layout>.webp.
 */
import type { SkinLayoutId } from './SkinLayout'

export type FieldSheet = { name: string; primary: string; secondary: string; accent: string; num: { fill: string; outline: string; accent: string; slant: boolean } }

export const FIELD_SHEETS: Record<string, Partial<Record<SkinLayoutId, FieldSheet>>> = {
  bumphardt3: {
    car: { name: "Black GM Goodwrench Classic", primary: '#090909', secondary: '#a7a9ac', accent: '#d0202e', num: { fill: '#ffffff', outline: '#d0202e', accent: '#a7a9ac', slant: true } },
    truck: { name: "Black Goodwrench Plus", primary: '#0b0b0b', secondary: '#d0202e', accent: '#a7a9ac', num: { fill: '#ffffff', outline: '#d0202e', accent: '#a7a9ac', slant: true } },
  },
  rainbow24: {
    car: { name: "Rainbow Warriors DuPont", primary: '#0d2183', secondary: '#d71920', accent: '#ffd200', num: { fill: '#d71920', outline: '#ffd200', accent: '#14267f', slant: true } },
    truck: { name: "Rainbow Warrior Tribute", primary: '#0b1f80', secondary: '#d71920', accent: '#ffd200', num: { fill: '#d71920', outline: '#ffd200', accent: '#0a0f33', slant: true } },
  },
  petty43: {
    car: { name: "STP Blue and Red Classic", primary: '#fc3d24', secondary: '#ff3b28', accent: '#ffffff', num: { fill: '#ffffff', outline: '#111111', accent: '#ff3b28', slant: true } },
    truck: { name: "STP #43 Blue and Red", primary: '#fd3a23', secondary: '#ff3b28', accent: '#ffffff', num: { fill: '#ffffff', outline: '#111111', accent: '#ff3b28', slant: true } },
  },
  bud8: {
    car: { name: "Red No. 8 Budweiser", primary: '#c60220', secondary: '#ffffff', accent: '#111111', num: { fill: '#ffffff', outline: '#111111', accent: '#b59a57', slant: true } },
    truck: { name: "Budweiser Red Classic", primary: '#c60221', secondary: '#ffffff', accent: '#111111', num: { fill: '#ffffff', outline: '#111111', accent: '#b59a57', slant: true } },
  },
  upx88: {
    car: { name: "Brown and Gold UPS #88", primary: '#391a13', secondary: '#ffb500', accent: '#ffffff', num: { fill: '#ffffff', outline: '#ffb500', accent: '#111111', slant: true } },
    truck: { name: "Brown and Gold UPS 88", primary: '#3a1c15', secondary: '#ffb500', accent: '#ffffff', num: { fill: '#ffffff', outline: '#ffb500', accent: '#111111', slant: true } },
  },
  lowez48: {
    car: { name: "Blue & Silver Lowe's 48", primary: '#01438c', secondary: '#b4b8bd', accent: '#111111', num: { fill: '#ffffff', outline: '#111111', accent: '#ffd200', slant: true } },
    truck: { name: "Blue and Silver Lowe's", primary: '#01468d', secondary: '#b4b8bd', accent: '#111111', num: { fill: '#ffffff', outline: '#111111', accent: '#ffd200', slant: true } },
  },
  depo20: {
    car: { name: "Orange Home Depot Classic", primary: '#f36a16', secondary: '#111111', accent: '#ffffff', num: { fill: '#ffffff', outline: '#111111', accent: '#f36f21', slant: true } },
    truck: { name: "Orange Home Improvement 20", primary: '#f46915', secondary: '#ffffff', accent: '#111111', num: { fill: '#ffffff', outline: '#111111', accent: '#111111', slant: true } },
  },
  draught2: {
    car: { name: "Black Gold Genuine Draft", primary: '#0b0b0a', secondary: '#c4a052', accent: '#c8102e', num: { fill: '#c4a052', outline: '#ffffff', accent: '#c8102e', slant: true } },
    truck: { name: "Black and Gold Draft", primary: '#0a0a09', secondary: '#c4a052', accent: '#c8102e', num: { fill: '#c4a052', outline: '#ffffff', accent: '#c8102e', slant: true } },
  },
  valvo6: {
    car: { name: "Valvoline #6 Taurus Tribute", primary: '#f2f1ed', secondary: '#14275c', accent: '#d0202e', num: { fill: '#d0202e', outline: '#ffffff', accent: '#14275c', slant: true } },
    truck: { name: "Valvoline #6 Tribute", primary: '#f1f0ee', secondary: '#14275c', accent: '#d0202e', num: { fill: '#d0202e', outline: '#f4f4f2', accent: '#14275c', slant: true } },
  },
  bigbun94: {
    car: { name: "McDonald's Thunderbird 94", primary: '#c90b16', secondary: '#ffc72c', accent: '#ffffff', num: { fill: '#ffc72c', outline: '#111111', accent: '#ffffff', slant: true } },
    truck: { name: "Golden Arches Thunder", primary: '#c90814', secondary: '#ffc72c', accent: '#ffffff', num: { fill: '#ffc72c', outline: '#111111', accent: '#ffffff', slant: true } },
  },
  kelloggz5: {
    car: { name: "'96 Corn Flakes Tribute", primary: '#fdcd03', secondary: '#d71920', accent: '#ffffff', num: { fill: '#d71920', outline: '#ffffff', accent: '#111111', slant: true } },
    truck: { name: "Corn Flakes Yellow '96", primary: '#fdce02', secondary: '#d71920', accent: '#ffffff', num: { fill: '#d71920', outline: '#ffffff', accent: '#111111', slant: true } },
  },
  coorz9: {
    car: { name: "Red Coors Thunderbird", primary: '#c10324', secondary: '#ffffff', accent: '#b89445', num: { fill: '#ffffff', outline: '#b89445', accent: '#111111', slant: false } },
    truck: { name: "Red Coors Thunderbird", primary: '#bc0421', secondary: '#ffffff', accent: '#b89445', num: { fill: '#ffffff', outline: '#b89445', accent: '#111111', slant: false } },
  },
  fedez11: {
    car: { name: "FedEx Express #11 Camry", primary: '#fdfdfd', secondary: '#4d148c', accent: '#ff6600', num: { fill: '#ff6600', outline: '#ffffff', accent: '#2a0a4f', slant: true } },
    truck: { name: "Purple and Orange Express", primary: '#fefdfe', secondary: '#4d148c', accent: '#ff6600', num: { fill: '#ff6600', outline: '#ffffff', accent: '#2a0a4f', slant: true } },
  },
  dewolt17: {
    car: { name: "DeWalt #17 Taurus Tribute", primary: '#fdbb11', secondary: '#111111', accent: '#ffffff', num: { fill: '#111111', outline: '#ffffff', accent: '#d2232a', slant: true } },
    truck: { name: "DeWalt Yellow and Black 17", primary: '#fdbb0a', secondary: '#111111', accent: '#ffffff', num: { fill: '#111111', outline: '#ffffff', accent: '#d2232a', slant: true } },
  },
  interstake18: {
    car: { name: "Interstate Green 2000", primary: '#026b3c', secondary: '#0b0b0b', accent: '#d71920', num: { fill: '#ffffff', outline: '#d71920', accent: '#0b0b0b', slant: true } },
    truck: { name: "Interstate Green 2000", primary: '#016c39', secondary: '#0b0b0b', accent: '#d71920', num: { fill: '#ffffff', outline: '#d71920', accent: '#0b0b0b', slant: true } },
  },
  havolube28: {
    car: { name: "Black and Gold Havoline 28", primary: '#090909', secondary: '#d9a528', accent: '#ffffff', num: { fill: '#d9a528', outline: '#ffffff', accent: '#d71920', slant: true } },
    truck: { name: "Black and Gold Havoline 28", primary: '#0a0a0a', secondary: '#d9a528', accent: '#ffffff', num: { fill: '#d9a528', outline: '#ffffff', accent: '#d71920', slant: true } },
  },
  woodbros21: {
    car: { name: "Wood Brothers Classic 21", primary: '#f2efe5', secondary: '#b5121b', accent: '#c9a23a', num: { fill: '#c9a23a', outline: '#111111', accent: '#b5121b', slant: true } },
    truck: { name: "Pearson-Era Red and White", primary: '#f1eee6', secondary: '#b5121b', accent: '#111111', num: { fill: '#c9a23a', outline: '#111111', accent: '#b5121b', slant: true } },
  },
  aflaq99: {
    car: { name: "White & Blue Aflac Fusion", primary: '#fdfdfe', secondary: '#00a3e0', accent: '#00529b', num: { fill: '#00529b', outline: '#111111', accent: '#00a3e0', slant: true } },
    truck: { name: "White and Blue Aflac", primary: '#fefefe', secondary: '#00a3e0', accent: '#f7941d', num: { fill: '#00a3e0', outline: '#0b1f4d', accent: '#f7941d', slant: true } },
  },
  shellzoil22: {
    car: { name: "Shell-Pennzoil Yellow 2018", primary: '#fdd103', secondary: '#dd1d21', accent: '#ffffff', num: { fill: '#dd1d21', outline: '#ffffff', accent: '#111111', slant: true } },
    truck: { name: "Shell-Pennzoil Yellow 2018", primary: '#fdce02', secondary: '#dd1d21', accent: '#111111', num: { fill: '#dd1d21', outline: '#ffffff', accent: '#111111', slant: true } },
  },
  nappa15: {
    car: { name: "NAPA #15 Blue and Yellow", primary: '#fdce01', secondary: '#0a2f8f', accent: '#d71920', num: { fill: '#0a2f8f', outline: '#ffffff', accent: '#d71920', slant: true } },
    truck: { name: "Blue and Yellow NAPA 15", primary: '#fece02', secondary: '#0a2f8f', accent: '#d71920', num: { fill: '#0a2f8f', outline: '#ffffff', accent: '#d71920', slant: true } },
  },
  goodfix29: {
    car: { name: "2001 Goodwrench #29", primary: '#f1f1ef', secondary: '#0b0b0d', accent: '#d0102a', num: { fill: '#d0102a', outline: '#0b0b0d', accent: '#a7a9ac', slant: true } },
    truck: { name: "Goodwrench White 2001", primary: '#f3f2f0', secondary: '#0b0b0d', accent: '#d0102a', num: { fill: '#d0102a', outline: '#0b0b0d', accent: '#a7a9ac', slant: true } },
  },
  kodiak4: {
    car: { name: "Yellow Film Flyer #4", primary: '#fdba03', secondary: '#d71920', accent: '#111111', num: { fill: '#d71920', outline: '#ffffff', accent: '#111111', slant: true } },
    truck: { name: "Yellow Kodak Film Classic", primary: '#fdb902', secondary: '#d71920', accent: '#111111', num: { fill: '#d71920', outline: '#ffffff', accent: '#111111', slant: true } },
  },
  goduddy10: {
    car: { name: "Bright Green GoDaddy #10", primary: '#71c334', secondary: '#0b0b0b', accent: '#ffffff', num: { fill: '#ffffff', outline: '#0b0b0b', accent: '#333333', slant: true } },
    truck: { name: "Bright Green GoDaddy 10", primary: '#6ec539', secondary: '#0b0b0b', accent: '#ffffff', num: { fill: '#ffffff', outline: '#0b0b0b', accent: '#0b0b0b', slant: true } },
  },
}

/** Where a field sheet's picture is, from the module page. */
export const fieldSheetPath = (scheme: string, layout: SkinLayoutId) => `shorttrack/field/${scheme}-${layout}.webp`

/** The sheet an AI car wears on a vehicle of this paint layout: its own layout's if it was painted, else the other one's. */
export function fieldSheetFor(scheme: unknown, layout: SkinLayoutId): { layout: SkinLayoutId; sheet: FieldSheet } | null {
  const sheets = typeof scheme === 'string' && Object.prototype.hasOwnProperty.call(FIELD_SHEETS, scheme) ? FIELD_SHEETS[scheme] : null
  if (!sheets) return null
  const other: SkinLayoutId = layout === 'truck' ? 'car' : 'truck'
  const mine = sheets[layout], theirs = sheets[other]
  return mine ? { layout, sheet: mine } : theirs ? { layout: other, sheet: theirs } : null
}
