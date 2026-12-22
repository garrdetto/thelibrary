export type StyleChoice = { value: number; label: string }

/**
 * A list of styles that opens beside a tool button: choosing one sets what the tool makes next. It closes on a choice, on
 * Escape (focus goes back to the button), or on a press anywhere else.
 */
export class StylePopout {
  private anchor: HTMLElement | null = null
  private readonly title: HTMLElement
  private readonly list: HTMLElement

  constructor(private readonly element: HTMLElement) {
    this.title = element.querySelector('.popout-title') as HTMLElement
    this.list = element.querySelector('.popout-list') as HTMLElement
    element.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        const anchor = this.anchor
        this.hide()
        anchor?.focus()
        return
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      const buttons = [...this.list.querySelectorAll('button')]
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const next = buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]
      next?.focus()
    })
    document.addEventListener('pointerdown', (event) => {
      if (this.element.hidden) return
      const target = event.target as Node
      if (!this.element.contains(target) && !this.anchor?.contains(target)) this.hide()
    }, { capture: true })
  }

  get open() {
    return !this.element.hidden
  }

  /** Whether the list is open for this button. */
  openFor(anchor: HTMLElement) {
    return this.open && this.anchor === anchor
  }

  show(anchor: HTMLElement, title: string, choices: readonly StyleChoice[], current: number, choose: (value: number) => void, focus = false) {
    if (this.anchor && this.anchor !== anchor) this.anchor.setAttribute('aria-expanded', 'false')
    this.anchor = anchor
    anchor.setAttribute('aria-expanded', 'true')
    this.title.textContent = title
    this.element.setAttribute('aria-label', title)
    const buttons = choices.map((choice) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = choice.label
      button.setAttribute('aria-pressed', String(choice.value === current))
      button.addEventListener('click', () => {
        this.hide()
        choose(choice.value)
      })
      return button
    })
    this.list.replaceChildren(...buttons)
    this.element.hidden = false
    const rect = anchor.getBoundingClientRect()
    const host = (this.element.offsetParent as HTMLElement | null)?.getBoundingClientRect() ?? { left: 0, top: 0, height: window.innerHeight }
    const palette = anchor.closest('.panel')?.getBoundingClientRect() ?? rect
    const top = Math.max(8, Math.min(rect.top - host.top, host.height - this.element.offsetHeight - 8))
    this.element.style.left = `${Math.round(palette.right - host.left + 8)}px`
    this.element.style.top = `${Math.round(top)}px`
    if (focus) (this.list.querySelector('[aria-pressed=true]') as HTMLButtonElement | null ?? buttons[0])?.focus()
  }

  hide() {
    if (this.element.hidden) return
    this.element.hidden = true
    this.anchor?.setAttribute('aria-expanded', 'false')
    this.anchor = null
  }
}
