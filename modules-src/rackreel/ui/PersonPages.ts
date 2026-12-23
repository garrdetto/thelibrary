/** The character creator's pages for the lake country's people: body, face and hair, with color swatches and one row per slider. */
import { DEFAULT_PERSON, PERSON_SLIDERS, normalizePerson, picksOf, sliderOf } from '../shared/PersonLook'
import type { PersonLook, PersonPick, PersonSlider } from '../shared/PersonLook'
import { HUE_RGB } from '../people/Wardrobe'

export type PersonPage = 'body' | 'face' | 'hair'

const css = (rgb: readonly number[]) => `rgb(${rgb.map((c) => Math.round(c * 255)).join(' ')})`
const SWATCH: Partial<Record<PersonPick, Record<string, string>>> = {
  tone: { fair: '#e8c0a4', light: '#e3b392', freckled: '#dca583', ginger: '#e9b59c', tan: '#bd8258', asian: '#d8a578', dark: '#5f3b29' },
  eyes: { brown: '#5a3820', hazel: '#7d6231', green: '#5d7c47', teal: '#3f7c7a', blue: '#4f7fae', deep: '#2c4f86', ice: '#9cc0d6', grey: '#84909a' },
  hue: Object.fromEntries(Object.entries(HUE_RGB).map(([id, rgb]) => [id, css(rgb)])),
}
const PICKS: Record<PersonPage, [PersonPick, string][]> = {
  body: [['body', 'Body'], ['tone', 'Skin']],
  face: [['eyes', 'Eye color'], ['brows', 'Eyebrows'], ['glasses', 'Glasses']],
  hair: [['cut', 'Haircut'], ['hue', 'Hair color'], ['whiskers', 'Facial hair']],
}
const GROUPS: Record<PersonPage, string[]> = { body: ['Build'], face: ['Head', 'Eyes', 'Nose', 'Mouth and jaw'], hair: [] }

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text !== undefined) node.textContent = text
  return node
}

const words = (key: PersonSlider, value: number): string => {
  const { low, high } = sliderOf(key)
  return value === 0 ? 'Average' : `${value < 0 ? low : high}, ${Math.round(Math.abs(value) * 100)}%`
}

/** A believable stranger: most sliders near the middle, a few further out. */
export function someone(random: () => number = Math.random): PersonLook {
  const pick = (key: PersonPick) => { const list = picksOf(key); return list[Math.floor(random() * list.length)].id }
  const spread = () => (random() + random() + random() - 1.5) * 1.1
  const body = pick('body')
  const age = Math.max(0, random() * 1.5 - 0.5)
  const long = ['bob-1', 'bob-2', 'blunt', 'blunt-bangs', 'curled', 'inverted', 'bangs', 'waves', 'ponytail-1', 'braid-1', 'long-1']
  const cuts = picksOf('cut').map((c) => c.id).filter((id) => random() < 0.12 || long.includes(id) === (body === 'f'))
  return normalizePerson({
    ...Object.fromEntries(PERSON_SLIDERS.map((key) => [key, spread()])), body, age, tone: pick('tone'), eyes: pick('eyes'), brows: pick('brows'),
    hue: age > 0.7 ? ['ash', 'grey', 'white'][Math.floor(random() * 3)] : picksOf('hue')[Math.floor(random() * 9)].id,
    cut: cuts[Math.floor(random() * cuts.length)] ?? DEFAULT_PERSON.cut, whiskers: body === 'f' ? 'none' : pick('whiskers'), glasses: random() < 0.8 ? 'none' : pick('glasses'),
  })
}

export function personPage(page: PersonPage, look: PersonLook, changed: () => void, redraw: () => void): HTMLElement[] {
  const out: HTMLElement[] = []
  if (page === 'body') {
    const dice = h('button', 'rr-btn creator-reset', 'Surprise me')
    dice.type = 'button'
    dice.addEventListener('click', () => { Object.assign(look, someone()); redraw(); changed() })
    out.push(dice)
  }
  for (const [key, label] of PICKS[page]) {
    const group = h('fieldset', 'creator-group')
    const row = h('div', 'creator-row')
    row.setAttribute('role', 'radiogroup')
    row.setAttribute('aria-label', label)
    for (const option of picksOf(key)) {
      const color = SWATCH[key]?.[option.id]
      const b = h('button', color ? 'creator-swatch' : 'rr-btn creator-pick', color ? undefined : option.name)
      b.type = 'button'
      if (color) { b.style.background = color; b.title = option.name; b.setAttribute('aria-label', option.name) }
      b.setAttribute('role', 'radio')
      b.setAttribute('aria-checked', String(look[key] === option.id))
      b.addEventListener('click', () => {
        look[key] = option.id
        for (const other of row.querySelectorAll('button')) other.setAttribute('aria-checked', String(other === b))
        changed()
      })
      row.append(b)
    }
    group.append(h('legend', undefined, label), row)
    out.push(group)
  }
  for (const name of GROUPS[page]) {
    const keys = PERSON_SLIDERS.filter((key) => sliderOf(key).group === name)
    const group = h('fieldset', 'creator-group')
    const list = h('div', 'creator-sliders')
    const inputs = keys.map((key) => {
      const slider = sliderOf(key)
      const row = h('label', 'creator-slider')
      const input = h('input')
      Object.assign(input, { type: 'range', min: key === 'age' ? '0' : '-1', max: '1', step: '0.1', value: String(look[key]) })
      input.setAttribute('aria-valuetext', words(key, look[key]))
      input.addEventListener('input', () => {
        look[key] = Number(input.value)
        input.setAttribute('aria-valuetext', words(key, look[key]))
        changed()
      })
      const ends = h('span', 'creator-slider-ends')
      ends.append(h('span', undefined, slider.low), h('span', undefined, slider.high))
      row.append(h('span', 'creator-slider-name', slider.name), input, ends)
      list.append(row)
      return input
    })
    const reset = h('button', 'rr-btn creator-reset', 'Reset')
    reset.type = 'button'
    reset.addEventListener('click', () => {
      keys.forEach((key, i) => { look[key] = 0; inputs[i].value = '0'; inputs[i].setAttribute('aria-valuetext', words(key, 0)) })
      changed()
    })
    group.append(h('legend', undefined, name), list, reset)
    out.push(group)
  }
  return out
}
