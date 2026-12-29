import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { contrast, lookFromReply, lookReplySchema, lookSchema, plainLook } from '../../src/lib/tiktok/look.js'
import { defaultProject, projectSchema } from '../../src/lib/tiktok/project.js'

const miami = {
  line: '#FF2BD6', colours: { background: '#120422', land: '#1E0A3A', border: '#00E5FF', counties: '#341A5C', stops: '#7A5AB0', text: '#FFFFFF', label: '#2A0F50', labelText: '#FFFFFF', panel: '' },
  lineMode: 'gradient', line2: '#00E5FF', lineWidth: 1.4, glow: 1.8, neon: true, rider: '🏎️', motion: 'beat', particles: 'stars', particleColour: '', particleEmoji: '', particleAmount: 0.4, finish: 'fireworks',
  hookMove: 'slam', hookBox: '#FF2BD6', hookText: '#000000', transition: 'glitch', transitionColour: '#00E5FF', grain: 0.2, scanlines: 0.3, vignette: 0.4, summary: 'Neon Miami at night.', missing: '',
}

test('a full answer becomes a look', () => {
  const made = lookFromReply(miami, plainLook, '#FF2A3F')!
  assert.equal(made.line, '#FF2BD6')
  assert.equal(made.look.rider, '🏎️')
  assert.equal(made.look.colours?.panel, null)
  assert.equal(made.look.motion, 'beat')
  assert.deepEqual(lookSchema.parse(made.look), made.look)
})

test('unreadable colours are corrected', () => {
  const made = lookFromReply({ ...miami, line: '#1E0A3B', hookText: '#FF2BD0', colours: { ...miami.colours, background: '#FFFFFF', land: '#F2F2F2', text: '#FFFF99', label: '#FFFFFF', labelText: '#EEEEEE' } }, plainLook, '#FF2A3F')!
  assert.ok(contrast(made.look.colours!.text, '#FFFFFF') >= 4.5)
  assert.ok(contrast(made.look.colours!.labelText, '#FFFFFF') >= 4.5)
  assert.ok(contrast(made.look.hookText!, made.look.hookBox!) >= 4.5)
  assert.ok(contrast(lookFromReply({ ...miami, line: '#1E0A3B' }, plainLook, '#FF2A3F')!.line, miami.colours.land) >= 2.2)
})

test('missing or broken values keep the current look', () => {
  const current = { ...plainLook, motion: 'sway' as const, glow: 1.5 }
  const made = lookFromReply({ glow: 99, motion: 'explode', rider: 'truck', particles: 'emoji', particleEmoji: '', lineMode: 'gradient', line2: 'pink', colours: { background: 'red' } }, current, '#FF2A3F')!
  assert.equal(made.look.glow, 2)
  assert.equal(made.look.motion, 'sway')
  assert.equal(made.look.rider, '')
  assert.equal(made.look.particles, 'none')
  assert.equal(made.look.lineMode, 'single')
  assert.equal(made.look.colours, null)
  assert.equal(made.line, '#FF2A3F')
  assert.equal(lookFromReply(null, current, '#FF2A3F'), null)
  assert.equal(lookFromReply([], current, '#FF2A3F'), null)
})

test('maps saved before looks existed still open', () => {
  const { look: _look, ...older } = defaultProject
  assert.deepEqual(projectSchema.parse(older).look, plainLook)
})

test('the video page knows every setting and choice', () => {
  const page = readFileSync(join(import.meta.dirname, '..', '..', 'public', 'map-tracer', 'look.js'), 'utf8')
  for (const key of Object.keys(plainLook)) assert.ok(page.includes(`${key}:`), key)
  for (const field of ['lineMode', 'motion', 'particles', 'finish', 'hookMove', 'transition'] as const) for (const choice of (lookReplySchema.schema.properties[field] as { enum: string[] }).enum) if (!['none', 'single', 'gradient'].includes(choice)) assert.ok(page.includes(`"${choice}"`) || page.includes(`${choice}:`), `${field} ${choice}`)
})
