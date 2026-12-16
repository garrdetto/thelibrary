import { catalogCategories, searchCatalog } from './catalog'

const mountNames = { floor: 'floor', wall: 'wall', ceiling: 'ceiling' } as const

/**
 * The furniture and decor list: search, a category filter and one button per model. Choosing one with the pointer starts
 * placement; choosing one from the keyboard places it straight away (see ItemPlacer).
 */
export class CatalogPanel {
  private readonly list: HTMLUListElement
  private readonly search: HTMLInputElement
  private readonly category: HTMLSelectElement
  private readonly count: HTMLElement

  constructor(
    private readonly panel: HTMLElement,
    private readonly toggle: HTMLButtonElement,
    private readonly choose: (index: number, fromKeyboard: boolean) => void,
  ) {
    this.list = panel.querySelector('#catalog-list') as HTMLUListElement
    this.search = panel.querySelector('#catalog-search') as HTMLInputElement
    this.category = panel.querySelector('#catalog-category') as HTMLSelectElement
    this.count = panel.querySelector('#catalog-count') as HTMLElement
    this.category.append(new Option('All', ''))
    for (const category of catalogCategories) this.category.append(new Option(category, category))
    this.search.addEventListener('input', () => this.render())
    this.category.addEventListener('change', () => this.render())
    this.search.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (this.search.value) {
        this.search.value = ''
        this.render()
      } else {
        this.show(false)
      }
    })
    this.toggle.addEventListener('click', () => this.show(this.panel.hidden))
    ;(panel.querySelector('#catalog-close') as HTMLButtonElement).addEventListener('click', () => this.show(false))
    this.render()
  }

  get open() {
    return !this.panel.hidden
  }

  show(open: boolean) {
    this.panel.hidden = !open
    this.toggle.setAttribute('aria-expanded', String(open))
    if (open) this.search.focus({ preventScroll: true })
  }

  private render() {
    const models = searchCatalog(this.search.value, this.category.value)
    this.count.textContent = models.length === 1 ? '1 item' : `${models.length} items`
    this.list.replaceChildren(
      ...models.map((model) => {
        const item = document.createElement('li')
        const button = document.createElement('button')
        button.type = 'button'
        button.dataset.model = model.key
        const name = document.createElement('span')
        name.textContent = model.label
        const meta = document.createElement('span')
        meta.className = 'meta'
        const [width, height, depth] = model.size.map((value) => value.toFixed(2))
        meta.textContent = `${model.category} · ${mountNames[model.mount]} · ${width} × ${depth} × ${height} m`
        button.title = `Place the ${model.label.toLowerCase()} (${width} m wide, ${depth} m deep, ${height} m high)`
        button.append(name, meta)
        button.addEventListener('click', (event) => this.choose(model.index, event.detail === 0))
        item.append(button)
        return item
      }),
    )
    if (!models.length) {
      const empty = document.createElement('li')
      empty.className = 'empty'
      empty.textContent = 'Nothing matches. Try another word or category.'
      this.list.append(empty)
    }
  }
}
