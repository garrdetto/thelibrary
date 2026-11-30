// Publishes the AI field's painted sheets (made by tools/field-skins.mts) into the module:
//   node_modules/.bin/tsx modules-src/shorttrack/tools/field-sheets.mts <folder with <scheme>-<layout>.webp and .json>
// Copies each sheet to public/modules/shorttrack/field/ and writes shared/FieldSheets.ts, the list the page reads
// (which schemes have a sheet for which paint layout, and the colours that go with it).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIELD_REFS } from '../shared/FieldRefs'
import { SKIN_LAYOUT_IDS } from '../shared/SkinLayout'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..', '..')
const from = resolve(process.argv[2] ?? 'field-sheets')
const to = join(root, 'public', 'modules', 'shorttrack', 'field')
const HEX = /^#[0-9a-f]{6}$/i
const colour = (value: unknown, fallback: string) => (typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : fallback)

rmSync(to, { recursive: true, force: true })
mkdirSync(to, { recursive: true })
const rows: string[] = []
let count = 0
for (const ref of FIELD_REFS) {
  const parts: string[] = []
  for (const layout of SKIN_LAYOUT_IDS) {
    const sheet = join(from, `${ref.scheme}-${layout}.webp`), about = join(from, `${ref.scheme}-${layout}.json`)
    if (!existsSync(sheet) || !existsSync(about)) continue
    const info = JSON.parse(readFileSync(about, 'utf8')) as { name?: string; primary?: string; secondary?: string; accent?: string; num?: { fill?: string; outline?: string; accent?: string; slant?: boolean } }
    const accent = colour(info.accent, '#111111'), num = info.num ?? {}
    copyFileSync(sheet, join(to, `${ref.scheme}-${layout}.webp`))
    parts.push(`${layout}: { name: ${JSON.stringify(String(info.name ?? ref.scheme).slice(0, 32))}, primary: '${colour(info.primary, '#888888')}', secondary: '${colour(info.secondary, '#ffffff')}', accent: '${accent}', num: { fill: '${colour(num.fill, '#ffffff')}', outline: '${colour(num.outline, '#111111')}', accent: '${colour(num.accent, accent)}', slant: ${num.slant === true} } }`)
    count++
  }
  if (parts.length) rows.push(`  ${ref.scheme}: {\n    ${parts.join(',\n    ')},\n  },`)
}
const file = `/**
 * The AI field's painted sheets: each car's real iconic scheme as a paint sheet per paint layout (SkinLayout.ts),
 * looked up and painted on the owner's PC by tools/field-skins.mts and published by tools/field-sheets.mts, which
 * writes this file. The pictures are public/modules/shorttrack/field/<scheme>-<layout>.webp.
 */
import type { SkinLayoutId } from './SkinLayout'

export type FieldSheet = { name: string; primary: string; secondary: string; accent: string; num: { fill: string; outline: string; accent: string; slant: boolean } }

export const FIELD_SHEETS: Record<string, Partial<Record<SkinLayoutId, FieldSheet>>> = {
${rows.join('\n')}
}

/** Where a field sheet's picture is, from the module page. */
export const fieldSheetPath = (scheme: string, layout: SkinLayoutId) => \`shorttrack/field/\${scheme}-\${layout}.webp\`

/** The sheet an AI car wears on a vehicle of this paint layout: its own layout's if it was painted, else the other one's. */
export function fieldSheetFor(scheme: unknown, layout: SkinLayoutId): { layout: SkinLayoutId; sheet: FieldSheet } | null {
  const sheets = typeof scheme === 'string' && Object.prototype.hasOwnProperty.call(FIELD_SHEETS, scheme) ? FIELD_SHEETS[scheme] : null
  if (!sheets) return null
  const other: SkinLayoutId = layout === 'truck' ? 'car' : 'truck'
  const mine = sheets[layout], theirs = sheets[other]
  return mine ? { layout, sheet: mine } : theirs ? { layout: other, sheet: theirs } : null
}
`
writeFileSync(join(root, 'modules-src', 'shorttrack', 'shared', 'FieldSheets.ts'), file)
console.log(`published ${count} sheets for ${rows.length} of ${FIELD_REFS.length} cars: ${readdirSync(to).length} files in ${to}`)
