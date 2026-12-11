import { ARENA_CODE_PATTERN } from '../../../../server/arena/protocol.mjs'
import type { ModeRequest, PlayModeId } from '../modes/types'
import { MAX_TRACERS, TRACER_PRESETS, clampSensitivity, colorHex, loadGraphics, loadSensitivity, loadTracers, saveGraphics, saveSensitivity, saveTracers, type ArenaGraphics } from './Settings'

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function newRoomCode(): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => CODE_LETTERS[byte % CODE_LETTERS.length]).join('')
}

export function cleanCode(value: string): string | null {
  const code = value.trim().toUpperCase()
  return ARENA_CODE_PATTERN.test(code) ? code : null
}

export class Menu {
  private readonly box = document.getElementById('menu') as HTMLDivElement | null
  private readonly codeInput = document.getElementById('menu-code') as HTMLInputElement | null
  private readonly codeError = document.getElementById('menu-code-error')
  private readonly closeButton = document.getElementById('menu-close') as HTMLButtonElement | null
  private readonly sensitivityInput = document.getElementById('menu-sensitivity') as HTMLInputElement | null
  private readonly sensitivityValue = document.getElementById('menu-sensitivity-value')
  private canClose = false
  private shownAt = 0

  constructor(
    private readonly pick: (request: ModeRequest) => void,
    private readonly sensitivity: (scale: number) => void,
    private readonly closed: () => void,
    private readonly tracers: (colors: number[]) => void = () => {},
  ) {
    this.setupTracers()
    const initial = loadSensitivity()
    this.showSensitivity(initial)
    this.sensitivity(initial)
    this.sensitivityInput?.addEventListener('input', () => {
      const value = clampSensitivity(Number(this.sensitivityInput?.value))
      this.showSensitivity(value)
      this.sensitivity(value)
      saveSensitivity(value)
    })
    const graphicsSelect = document.getElementById('menu-graphics') as HTMLSelectElement | null
    if (graphicsSelect) {
      graphicsSelect.value = loadGraphics()
      graphicsSelect.addEventListener('change', () => {
        saveGraphics(graphicsSelect.value as ArenaGraphics)
        const url = new URL(location.href)
        url.searchParams.delete('quality')
        location.replace(url.toString())
      })
    }
    this.box?.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-mode]')
      if (!button) return
      const mode = button.dataset.mode as PlayModeId
      const action = button.dataset.action
      if (action === 'host') this.choose({ mode, code: newRoomCode() })
      else this.choose({ mode })
    })
    document.getElementById('menu-join')?.addEventListener('click', () => this.joinCode())
    this.codeInput?.addEventListener('keydown', event => {
      if (event.key === 'Enter') this.joinCode()
    })
    this.closeButton?.addEventListener('click', () => { this.hide(); this.closed() })
    window.addEventListener('keydown', event => {
      if (event.code !== 'Escape' || !this.open || !this.canClose) return
      if (performance.now() - this.shownAt < 400) return
      this.hide()
      this.closed()
    })
  }

  private setupTracers(): void {
    const count = document.getElementById('menu-tracer-count') as HTMLSelectElement | null
    const pickers = [0, 1, 2].map(index => document.getElementById(`menu-tracer-${index}`) as HTMLInputElement | null)
    const presets = document.getElementById('menu-tracer-presets')
    const saved = loadTracers()
    const colors = [0, 1, 2].map(index => saved[index] ?? TRACER_PRESETS[index + 1].color)
    let active = 0
    const apply = (save: boolean) => {
      const amount = Math.min(MAX_TRACERS, Math.max(0, Number(count?.value ?? 0)))
      pickers.forEach((picker, index) => {
        if (!picker) return
        picker.value = colorHex(colors[index])
        picker.disabled = index >= amount
        picker.closest('label')?.classList.toggle('off', index >= amount)
      })
      const list = colors.slice(0, amount)
      if (save) saveTracers(list)
      this.tracers(list)
    }
    if (count) count.value = String(saved.length)
    pickers.forEach((picker, index) => {
      picker?.addEventListener('focus', () => { active = index })
      picker?.addEventListener('input', () => {
        active = index
        colors[index] = Number.parseInt(picker.value.slice(1), 16)
        apply(true)
      })
    })
    count?.addEventListener('change', () => apply(true))
    if (presets) {
      presets.replaceChildren(...TRACER_PRESETS.map(preset => {
        const swatch = document.createElement('button')
        swatch.type = 'button'
        swatch.className = 'swatch'
        swatch.title = preset.name
        swatch.setAttribute('aria-label', `Use ${preset.name} for the selected tracer`)
        swatch.style.setProperty('--swatch', colorHex(preset.color))
        swatch.addEventListener('click', () => {
          const amount = Number(count?.value ?? 0)
          if (count && amount === 0) count.value = '1'
          const limit = Math.max(1, Number(count?.value ?? 1))
          const slot = Math.min(active, limit - 1)
          colors[slot] = preset.color
          active = (slot + 1) % limit
          apply(true)
        })
        return swatch
      }))
    }
    apply(false)
  }

  private showSensitivity(value: number): void {
    if (this.sensitivityInput) this.sensitivityInput.value = String(value)
    if (this.sensitivityValue) this.sensitivityValue.textContent = `${value.toFixed(2)}×`
  }

  get open(): boolean {
    return Boolean(this.box && !this.box.hidden)
  }

  private joinCode(): void {
    const code = cleanCode(this.codeInput?.value ?? '')
    if (!code) {
      if (this.codeError) this.codeError.textContent = 'Codes are six letters and numbers.'
      this.codeInput?.focus()
      return
    }
    if (this.codeError) this.codeError.textContent = ''
    this.choose({ mode: 'duel', code })
  }

  private choose(request: ModeRequest): void {
    this.hide()
    this.pick(request)
  }

  show(canClose: boolean): void {
    if (!this.box) return
    this.canClose = canClose
    this.shownAt = performance.now()
    if (this.closeButton) this.closeButton.hidden = !canClose
    const wasOpen = !this.box.hidden
    this.box.hidden = false
    document.body.classList.add('overlay')
    if (document.pointerLockElement) document.exitPointerLock()
    if (wasOpen) return
    this.box.querySelector<HTMLButtonElement>('button[data-mode]')?.focus()
  }

  hide(): void {
    if (!this.box) return
    this.box.hidden = true
    document.body.classList.remove('overlay')
  }
}
