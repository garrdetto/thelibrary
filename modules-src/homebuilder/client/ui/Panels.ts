const STORAGE_KEY = 'tl-homebuilder-panels'

type Saved = Record<string, boolean>

function readSaved(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as unknown
    if (!raw || typeof raw !== 'object') return {}
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))
  } catch {
    return {}
  }
}

function writeSaved(saved: Saved) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
  } catch {
    // Folding panels still works when storage is unavailable; it is just not remembered.
  }
}

/**
 * Makes every panel with a `data-panel` name minimisable from the button in its header. Which panels are folded is a
 * per-browser convenience kept in local storage; panels start as the page marks them (`collapsed` class) until then.
 */
export function mountPanels(root: ParentNode = document) {
  const saved = readSaved()
  for (const panel of root.querySelectorAll<HTMLElement>('.panel[data-panel]')) {
    const name = panel.dataset.panel as string
    const button = panel.querySelector<HTMLButtonElement>('.panel-head button.collapse')
    if (!button) continue
    const body = panel.querySelector<HTMLElement>('.panel-body')
    if (body) {
      body.id ||= `${name}-panel-body`
      button.setAttribute('aria-controls', body.id)
    }
    const symbol = button.textContent
    const openLabel = button.getAttribute('aria-label') ?? 'Minimise'
    const apply = (collapsed: boolean) => {
      panel.classList.toggle('collapsed', collapsed)
      button.setAttribute('aria-expanded', String(!collapsed))
      if (symbol === '?') return
      button.textContent = collapsed ? '+' : '–'
      button.title = collapsed ? 'Expand' : 'Minimise'
      button.setAttribute('aria-label', collapsed ? openLabel.replace(/^Minimise/, 'Expand') : openLabel)
    }
    apply(saved[name] ?? panel.classList.contains('collapsed'))
    button.addEventListener('click', () => {
      const collapsed = !panel.classList.contains('collapsed')
      apply(collapsed)
      saved[name] = collapsed
      writeSaved(saved)
    })
  }
}
