import { entryById, searchLibrary, sections, tabNames } from '../editor/library'
import type { Entry, Section, TabName } from '../editor/library'
import { previewOf } from './previews'

const STORAGE_KEY = 'tl-homebuilder-favourites'
const MAX_FAVOURITES = 60
const MAX_RESULTS = 90

export type LibraryHooks = {
  /** A card was chosen; `fromKeyboard` places it straight away instead of waiting for a click in the view. */
  choose: (entry: Entry, fromKeyboard: boolean) => void
  /** A section's button was pressed. */
  open: (section: Section) => void
  /** Other cards are showing: mark the one in use. */
  changed: () => void
}

function readFavourites(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string' && entryById(id) !== null).slice(0, MAX_FAVOURITES) : []
  } catch {
    return []
  }
}

/**
 * The panel beside the view: tabs down its side, the sections of the open tab as buttons, and the open section's choices as
 * picture cards. Searching looks through every tab at once; a star keeps a card among the favourites of this browser.
 */
export class Library {
  tab: TabName = 'build'
  section: Section | null = null
  private current: string | null = null
  private favourites = readFavourites()
  private readonly tabs: HTMLButtonElement[]
  private readonly buttons: HTMLElement
  private readonly cards: HTMLElement
  private readonly hint: HTMLElement
  private readonly search: HTMLInputElement
  private readonly count: HTMLElement
  private readonly viewPane: HTMLElement
  private readonly libraryPane: HTMLElement

  constructor(private readonly root: HTMLElement, private readonly hooks: LibraryHooks) {
    const part = <T extends HTMLElement>(selector: string) => root.querySelector(selector) as T
    this.buttons = part('#sections')
    this.cards = part('#cards')
    this.hint = part('#section-hint')
    this.search = part('#library-search')
    this.count = part('#library-count')
    this.viewPane = part('#pane-view')
    this.libraryPane = part('#pane-library')
    this.tabs = [...root.querySelectorAll<HTMLButtonElement>('[role=tab]')]
    this.tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => this.show(tab.dataset.tab as TabName))
      tab.addEventListener('keydown', (event) => {
        const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
        if (!step) return
        event.preventDefault()
        const next = this.tabs[(index + step + this.tabs.length) % this.tabs.length]
        this.show(next.dataset.tab as TabName)
        next.focus()
      })
    })
    this.search.addEventListener('input', () => this.renderCards())
    this.search.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (!this.search.value) this.search.blur()
      this.search.value = ''
      this.renderCards()
    })
    this.show('build')
  }

  show(tab: TabName, section: Section | null = null) {
    this.tab = tab
    for (const button of this.tabs) {
      const on = button.dataset.tab === tab
      button.setAttribute('aria-selected', String(on))
      button.tabIndex = on ? 0 : -1
    }
    this.viewPane.hidden = tab !== 'view'
    this.libraryPane.hidden = tab === 'view'
    this.libraryPane.setAttribute('aria-labelledby', `tab-${tab}`)
    if (this.search.value) this.search.value = ''
    const own = sections.filter((candidate) => candidate.tab === tab)
    this.section = section ?? (this.section?.tab === tab ? this.section : (own.find((candidate) => candidate.entries.length > 0) ?? null))
    this.buttons.replaceChildren(...own.map((candidate) => this.sectionButton(candidate)))
    this.renderCards()
  }

  /** Brings a section forward (its tab with it), as pressing its button would, without starting anything. A folded panel stays folded unless asked. */
  open(id: string, unfold = true) {
    if (unfold) this.root.classList.remove('collapsed')
    const section = sections.find((candidate) => candidate.id === id)
    if (section && (section !== this.section || section.tab !== this.tab || this.search.value)) this.show(section.tab, section)
  }

  /** Makes sure a card is on show: stays put when it is already (in a search or among the favourites), else opens its section. */
  reveal(id: string) {
    this.root.classList.remove('collapsed')
    if (!this.libraryPane.hidden && this.cards.querySelector(`[data-card="${CSS.escape(id)}"]`)) return
    const section = sections.find((candidate) => candidate.entries.some((entry) => entry.id === id))
    if (section) this.open(section.id)
  }

  focusSearch() {
    this.root.classList.remove('collapsed')
    if (this.tab === 'view') this.show('furnish')
    this.search.focus({ preventScroll: true })
  }

  /** Marks the card in use (null for none) and which sections' tool is on. */
  mark(id: string | null, tool: string) {
    this.current = id
    for (const card of this.cards.querySelectorAll<HTMLElement>('[data-card]')) card.setAttribute('aria-pressed', String(card.dataset.card === id))
    for (const button of this.buttons.querySelectorAll<HTMLElement>('[data-section]')) {
      const section = sections.find((candidate) => candidate.id === button.dataset.section)
      button.classList.toggle('live', Boolean(section?.tool && section.tool === tool))
    }
  }

  private sectionButton(section: Section) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.section = section.id
    button.id = `section-${section.id}`
    button.title = section.hint
    button.setAttribute('aria-pressed', String(section === this.section))
    const name = document.createElement('span')
    name.textContent = section.label
    button.append(name)
    if (section.key) {
      const key = document.createElement('kbd')
      key.textContent = section.key
      button.append(key)
    }
    button.addEventListener('click', () => {
      this.section = section
      this.search.value = ''
      for (const other of this.buttons.children) other.setAttribute('aria-pressed', String(other === button))
      this.renderCards()
      this.hooks.open(section)
    })
    return button
  }

  private renderCards() {
    const query = this.search.value.trim()
    const favourites = this.favourites.map(entryById).filter((card): card is Entry => card !== null && sections.some((section) => section.tab === this.tab && section.entries.includes(card)))
    const groups: { title: string; cards: readonly Entry[] }[] = []
    if (query) {
      const found = searchLibrary(query)
      this.count.textContent = found.length ? `${found.length} ${found.length === 1 ? 'match' : 'matches'}` : 'Nothing matches. Try another word.'
      let room = MAX_RESULTS
      for (const [tab, title] of Object.entries(tabNames)) {
        const cards = found.filter((card) => sections.some((section) => section.tab === tab && section.entries.includes(card))).slice(0, room)
        room -= cards.length
        if (cards.length) groups.push({ title, cards })
      }
      this.hint.textContent = ''
    } else {
      this.count.textContent = ''
      this.hint.textContent = this.section?.hint ?? ''
      if (this.section?.entries.length) groups.push({ title: this.section.label, cards: this.section.entries })
      if (favourites.length) groups.unshift({ title: 'Favourites', cards: favourites })
    }
    this.cards.replaceChildren(...groups.flatMap((group) => {
      const title = document.createElement('h3')
      title.textContent = group.title
      const grid = document.createElement('div')
      grid.className = 'card-grid'
      grid.append(...group.cards.map((card) => this.card(card)))
      return groups.length > 1 ? [title, grid] : [grid]
    }))
    this.cards.scrollTop = 0
    this.hooks.changed()
  }

  private card(entry: Entry) {
    const wrap = document.createElement('div')
    wrap.className = 'choice'
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.card = entry.id
    button.title = entry.label
    button.setAttribute('aria-pressed', String(entry.id === this.current))
    const picture = document.createElement('span')
    picture.className = 'picture'
    picture.setAttribute('aria-hidden', 'true')
    const preview = previewOf(entry)
    if (preview) Object.assign(picture.style, preview)
    const name = document.createElement('span')
    name.className = 'name'
    name.textContent = entry.label
    button.append(picture, name)
    button.addEventListener('click', (event) => this.hooks.choose(entry, event.detail === 0))
    const star = document.createElement('button')
    star.type = 'button'
    star.className = 'star'
    const paintStar = () => {
      const on = this.favourites.includes(entry.id)
      star.textContent = on ? '★' : '☆'
      star.setAttribute('aria-pressed', String(on))
      star.setAttribute('aria-label', `${on ? 'Remove' : 'Keep'} ${entry.label} ${on ? 'from' : 'in'} favourites`)
      star.title = on ? 'Remove from favourites' : 'Keep in favourites'
    }
    paintStar()
    star.addEventListener('click', () => {
      this.favourites = this.favourites.includes(entry.id) ? this.favourites.filter((id) => id !== entry.id) : [entry.id, ...this.favourites].slice(0, MAX_FAVOURITES)
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.favourites))
      } catch {
        // Favourites still work for this visit when storage is unavailable.
      }
      const top = this.cards.scrollTop
      this.renderCards()
      this.cards.scrollTop = top
      ;(this.cards.querySelector(`[data-card="${CSS.escape(entry.id)}"]`)?.parentElement?.querySelector('.star') as HTMLElement | null)?.focus({ preventScroll: true })
    })
    wrap.append(button, star)
    return wrap
  }
}
