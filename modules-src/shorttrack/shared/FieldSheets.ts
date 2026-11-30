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
