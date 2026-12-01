import type { Snapshot } from '../sim/lab'
import { BASELINE_NAME, TrackTest } from '../ui/track-test'
import { useAccount } from './account'
import { addCoach } from './coach'
import { addCornerWeights } from './corners'
import { addLiveRideHeights } from './ride-live'
import type { RideModel } from './ride-live'
import { DEFAULT_BASELINE_INPUTS, DEFAULT_BASELINE_NAME, defaultBaseline } from './baseline'
import { labFromPage, pageNum, railPage, readPage } from './page'
import { nextSetupName } from './setup-name'
import { askSaveSetup, askTestRun } from './test-dialogs'
import type { TestRun } from './test-dialogs'

const $ = (id: string) => document.getElementById(id)

function button(id: string, text: string, cls = '', title = ''): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.id = id
  b.textContent = text
  if (cls) b.className = cls
  if (title) b.title = title
  return b
}

/**
 * Adds the library's pieces around the original page: the Default Baseline (the page's defaults, loaded at start and
 * pre-saved), corner weights under Scales, the track test and its baseline, account saves and full screen.
 */
export function startSite() {
  const p = railPage()
  addCornerWeights(p)
  addLiveRideHeights(() => ({ model: (p.model?.rest ? p.model as unknown as RideModel : null), tire: p.TIRE ?? null }))
  Object.assign(p.DEF, DEFAULT_BASELINE_INPUTS)
  p.applySnapshot(defaultBaseline())
  const builtIn = p.snapshot(DEFAULT_BASELINE_NAME)

  const note = [...document.querySelectorAll('#p-setup p.note')].find(n => n.textContent?.includes('Saved on this computer.'))
  if (note) {
    const span = document.createElement('span')
    span.id = 'sv-where'
    span.textContent = 'Not signed in: setups stay until you leave this page.'
    note.textContent = (note.textContent ?? '').replace('Saved on this computer.', '').trimEnd() + ' '
    note.append(span)
  }

  const views = $('v-help')
  const vTrack = button('v-track', '▶ Test on track', 'go', 'Drive this setup on a short oval with the corner radius and banking you set')
  views?.after(vTrack)
  const vCoach = button('v-coach', '💬 Setup coach', '', 'Ask an AI coach what to change on this setup')
  vTrack.after(vCoach)

  const radRow = $('rad')?.closest('.row')
  const open = button('tt-open', '▶ Test on track', 'go')
  const save = button('tt-base', 'Save as Test Drive Baseline')
  const reset = button('tt-base-reset', 'Use default baseline')
  const baseNote = document.createElement('p')
  baseNote.className = 'note'
  baseNote.id = 'tt-base-note'
  const runs = document.createElement('p')
  runs.className = 'note'
  runs.textContent = 'Runs this setup on a short oval with this corner radius and the Banking under Move the car. A new radius or banking rebuilds the track.'
  const row1 = document.createElement('div')
  row1.className = 'btnrow'
  row1.append(open)
  const row2 = document.createElement('div')
  row2.className = 'btnrow'
  row2.append(save, reset)
  const coachOpen = button('tt-coach', '💬 Ask the setup coach')
  row1.append(coachOpen)
  radRow?.after(row1, row2, baseNote, runs)

  const help = $('help')?.querySelector('ul')
  if (help) {
    const li = document.createElement('li')
    li.innerHTML = '<b>Test on track</b> drives this setup on a short oval built from your corner radius and banking, in Short Track Showdown\'s Super Late Model. Springs, bump springs, bars, ride heights, scales, stagger and the link geometry all change how it handles; let the test driver run laps or drive it yourself.'
    help.append(li)
  }

  const exit = document.createElement('button')
  exit.type = 'button'
  exit.className = 'tl-full-only rs-exit'
  exit.dataset.tlExitFull = ''
  exit.textContent = 'Exit full screen'
  document.body.append(exit)

  const setupName = () => {
    const typed = ($('sv-name') as HTMLInputElement | null)?.value.trim()
    if (typed) return typed
    const list = $('sv-list') as HTMLSelectElement | null
    const picked = list && list.selectedIndex >= 0 ? list.options[list.selectedIndex]?.text : ''
    return picked || 'Current setup'
  }
  const writeSaved = () => (window as unknown as { writeSaved: () => void }).writeSaved()
  const source = {
    lab: () => labFromPage(p),
    key: () => JSON.stringify(readPage(p)),
    track: () => ({ rad: pageNum(p, 'rad'), bank: pageNum(p, 'bank') }),
  }
  let run: TestRun | null = null
  const svList = $('sv-list') as HTMLSelectElement | null
  const svNote = document.createElement('p')
  svNote.className = 'note'
  svNote.id = 'sv-note'
  svList?.closest('.row')?.after(svNote)
  const showNote = () => {
    const x = svList && svList.selectedIndex >= 0 ? p.saved[+svList.value] : null
    svNote.textContent = x?.note ? `Changed: ${x.note}` : ''
    svNote.hidden = !x?.note
  }
  svList?.addEventListener('change', showNote)
  const saveAfterTest = async () => {
    const done = run
    if (!done) return
    const taken = () => p.saved.map(x => x.name)
    const picked = await askSaveSetup(nextSetupName(done.name, taken()), done.note)
    if (!picked) return
    const name = nextSetupName(picked, taken())
    const x: Snapshot = { ...p.snapshot(name), ...(done.note ? { note: done.note } : {}) }
    p.saved.push(x)
    writeSaved()
    p.fillLists()
    if (svList) svList.value = String(p.saved.length - 1)
    showNote()
  }
  addCoach({ lab: source.lab, key: source.key, name: setupName }, [vCoach, coachOpen])
  const track = new TrackTest(source, (base) => labFromPage(p, base ?? builtIn), () => run?.name ?? setupName(), () => {
    vTrack.focus()
    void saveAfterTest()
  }, () => run?.note ?? '')
  $('reset-all')?.addEventListener('click', () => p.applySnapshot(defaultBaseline()))
  const baseline = () => p.saved.find(x => x.name === BASELINE_NAME) ?? null
  const showBaseline = () => {
    const b = baseline()
    track.setBaseline(b)
    baseNote.textContent = `Test drive baseline: ${b ? BASELINE_NAME : DEFAULT_BASELINE_NAME}. The test driver learns its marks on the baseline, starts every setup from them and pushes harder each lap. Setups read tighter or looser than the Default Baseline in entry, center and exit; the baseline is a safe start, not the fastest setup.`
    reset.disabled = !b
  }
  showBaseline()

  const openTrack = async () => {
    if (!p.loaded || track.open) return
    const asked = await askTestRun(setupName(), '')
    if (!asked) return
    run = asked
    track.show()
  }
  vTrack.onclick = () => void openTrack()
  open.onclick = () => void openTrack()
  save.onclick = () => {
    const x: Snapshot = p.snapshot(BASELINE_NAME)
    const i = p.saved.findIndex(s => s.name === BASELINE_NAME)
    if (i >= 0) p.saved[i] = x
    else p.saved.push(x)
    writeSaved()
    p.fillLists()
  }
  reset.onclick = () => {
    p.saved = p.saved.filter(s => s.name !== BASELINE_NAME)
    writeSaved()
    p.fillLists()
  }
  void useAccount(p, showBaseline, builtIn)
}
