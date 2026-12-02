import { coachReport } from '../sim/coach'
import type { Lab } from '../sim/lab'

type Turn = { role: 'user' | 'assistant'; content: string }

export type CoachSource = { lab: () => Lab; key: () => string; name: () => string }

const SUGGESTIONS = [
  'How can I get more load through the RF shock instead of the tire?',
  'What would lower the LF shock load in the center of the turn?',
  'The car is tight in the center. What should I change first?',
]

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

/** The coach's reply as safe HTML: paragraphs, bullet and numbered lists, **bold**. */
export function replyHtml(text: string): string {
  const out: string[] = []
  let list: 'ul' | 'ol' | null = null
  const close = () => { if (list) { out.push(`</${list}>`); list = null } }
  const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^#{1,6}\s*/, '')
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) { close(); continue }
    const bullet = /^[-*•]\s+(.*)$/.exec(line), numbered = /^\d+[.)]\s+(.*)$/.exec(line)
    if (bullet || numbered) {
      const want = bullet ? 'ul' : 'ol'
      if (list !== want) { close(); out.push(`<${want}>`); list = want }
      out.push(`<li>${inline((bullet ?? numbered)![1])}</li>`)
    } else {
      close()
      out.push(/^#{1,6}\s/.test(line) ? `<p><b>${inline(line)}</b></p>` : `<p>${inline(line)}</p>`)
    }
  }
  close()
  return out.join('')
}

/** "Ask the setup coach": a pop-up chat that sends the program's own solve of the setup on the page with every question. */
export function addCoach(source: CoachSource, openers: HTMLElement[]) {
  const panel = document.createElement('section')
  panel.id = 'rs-coach'
  panel.className = 'rs-coach'
  panel.hidden = true
  panel.setAttribute('aria-label', 'Setup coach')
  panel.innerHTML = `<header><h3>Setup coach</h3><button type="button" class="rs-coach-new" title="Start a new conversation">New</button><button type="button" class="rs-coach-x" aria-label="Close the setup coach">×</button></header>
    <div class="rs-coach-log" role="log" aria-live="polite"><p class="rs-coach-hi">Ask what to change to raise or lower the shock loads, get the car freer or tighter, or what any setting does. The coach sees this setup exactly as it is on the page, with every corner's tire load, spring load at the shock and travel to the bump spring in entry, center and exit, and what each common adjustment changes.</p><div class="rs-coach-sugg"></div></div>
    <form class="rs-coach-form"><label class="rs-coach-lbl" for="rs-coach-q">Your question</label><textarea id="rs-coach-q" rows="2" maxlength="2000" placeholder="Ask about this setup…"></textarea><button type="submit" class="go">Ask</button></form>`
  document.body.append(panel)
  const log = panel.querySelector('.rs-coach-log') as HTMLElement
  const sugg = panel.querySelector('.rs-coach-sugg') as HTMLElement
  const form = panel.querySelector('form') as HTMLFormElement
  const box = panel.querySelector('textarea') as HTMLTextAreaElement
  const send = form.querySelector('button') as HTMLButtonElement
  const turns: Turn[] = []
  let cached: { key: string; report: string } | null = null
  let busy = false

  for (const q of SUGGESTIONS) {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = q
    b.onclick = () => void ask(q)
    sugg.append(b)
  }

  const bubble = (cls: string, html: string) => {
    const d = document.createElement('div')
    d.className = `rs-coach-msg ${cls}`
    d.innerHTML = html
    log.append(d)
    log.scrollTop = log.scrollHeight
    return d
  }

  const report = () => {
    const key = `${source.name()}\n${source.key()}`
    if (cached?.key !== key) cached = { key, report: coachReport(source.lab(), source.name()) }
    return cached.report
  }

  async function ask(question: string) {
    const q = question.trim()
    if (!q || busy) return
    busy = true
    send.disabled = true
    sugg.hidden = true
    box.value = ''
    bubble('me', `<p>${esc(q)}</p>`)
    const wait = bubble('them wait', '<p>Reading your setup…</p>')
    turns.push({ role: 'user', content: q })
    try {
      await new Promise(r => setTimeout(r, 30))
      const text = report()
      wait.innerHTML = '<p>Thinking…</p>'
      const res = await fetch('/api/railsetup-coach', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ messages: turns.slice(-16), report: text }),
      })
      const data = await res.json().catch(() => ({})) as { reply?: string; error?: string }
      if (!res.ok || !data.reply) throw new Error(data.error || 'The coach is unavailable right now. Please try again shortly.')
      turns.push({ role: 'assistant', content: data.reply })
      wait.className = 'rs-coach-msg them'
      wait.innerHTML = replyHtml(data.reply)
    } catch (e) {
      turns.pop()
      wait.className = 'rs-coach-msg err'
      wait.innerHTML = `<p>${esc(e instanceof Error ? e.message : 'Something went wrong.')}</p>`
      box.value = q
    } finally {
      busy = false
      send.disabled = false
      log.scrollTop = log.scrollHeight
    }
  }

  const show = (on: boolean) => {
    panel.hidden = !on
    for (const o of openers) o.setAttribute('aria-expanded', String(on))
    if (on) box.focus()
  }
  for (const o of openers) {
    o.setAttribute('aria-controls', 'rs-coach')
    o.setAttribute('aria-expanded', 'false')
    o.addEventListener('click', () => show(panel.hidden))
  }
  ;(panel.querySelector('.rs-coach-x') as HTMLButtonElement).onclick = () => show(false)
  ;(panel.querySelector('.rs-coach-new') as HTMLButtonElement).onclick = () => {
    if (busy) return
    turns.length = 0
    log.querySelectorAll('.rs-coach-msg').forEach(m => m.remove())
    sugg.hidden = false
    box.focus()
  }
  panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); show(false); openers[0]?.focus() } })
  form.onsubmit = e => { e.preventDefault(); void ask(box.value) }
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(box.value) } })
}
