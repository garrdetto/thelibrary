export type TestRun = { name: string; note: string }

function dialog(id: string, html: string): HTMLDialogElement {
  let d = document.getElementById(id) as HTMLDialogElement | null
  if (!d) {
    d = document.createElement('dialog')
    d.id = id
    d.className = 'rs-dlg'
    document.body.append(d)
  }
  d.innerHTML = html
  return d
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

/** Before Test on track: the setup's name and a short sentence of what was changed. Resolves null when cancelled. */
export function askTestRun(name: string, note: string): Promise<TestRun | null> {
  const d = dialog('tt-ask', `<form method="dialog">
    <h3>Test on track</h3>
    <label for="tt-ask-name">Setup name</label>
    <input id="tt-ask-name" name="name" maxlength="60" required autocomplete="off" value="${esc(name)}">
    <label for="tt-ask-note">What did you change?</label>
    <input id="tt-ask-note" name="note" maxlength="200" autocomplete="off" placeholder="e.g. Two rounds out of the RF, 1/4 in more stagger" value="${esc(note)}">
    <div class="btnrow"><button type="button" value="cancel">Cancel</button><button type="submit" class="go" value="go">▶ Test on track</button></div>
  </form>`)
  return new Promise(done => {
    const nameEl = d.querySelector('#tt-ask-name') as HTMLInputElement
    const noteEl = d.querySelector('#tt-ask-note') as HTMLInputElement
    const form = d.querySelector('form') as HTMLFormElement
    let result: TestRun | null = null
    form.onsubmit = e => {
      e.preventDefault()
      const n = nameEl.value.trim()
      if (!n) { nameEl.focus(); return }
      result = { name: n.slice(0, 60), note: noteEl.value.trim().slice(0, 200) }
      d.close()
    }
    ;(d.querySelector('button[value=cancel]') as HTMLButtonElement).onclick = () => d.close()
    d.onclose = () => done(result)
    d.showModal()
    nameEl.select()
  })
}

/** After Back to setup: offers to save the setup under the next free name. Resolves the name to save under, or null. */
export function askSaveSetup(name: string, note: string): Promise<string | null> {
  const d = dialog('tt-save', `<form method="dialog">
    <h3>Save Setup</h3>
    <label for="tt-save-name">Setup name</label>
    <input id="tt-save-name" maxlength="60" required autocomplete="off" value="${esc(name)}">
    ${note ? `<p class="note">Changed: ${esc(note)}</p>` : ''}
    <div class="btnrow"><button type="button" value="cancel">Not now</button><button type="submit" class="go" value="save">Save Setup</button></div>
  </form>`)
  return new Promise(done => {
    const nameEl = d.querySelector('#tt-save-name') as HTMLInputElement
    const form = d.querySelector('form') as HTMLFormElement
    let result: string | null = null
    form.onsubmit = e => {
      e.preventDefault()
      const n = nameEl.value.trim()
      if (!n) { nameEl.focus(); return }
      result = n.slice(0, 60)
      d.close()
    }
    ;(d.querySelector('button[value=cancel]') as HTMLButtonElement).onclick = () => d.close()
    d.onclose = () => done(result)
    d.showModal()
    nameEl.focus()
  })
}
