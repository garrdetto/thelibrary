import { captionMatches, readPosts, typingSteps } from './tiktok-job.mjs'

/** TIKTOK_HOME points the worker at a stand-in page for tests. */
export const tiktokHome = process.env.TIKTOK_HOME ?? 'https://www.tiktok.com'
const wait = ms => new Promise(next => setTimeout(next, ms))

/** A problem the owner should read as is. `sentAt` is set when Post had already been pressed, so the video may be live. */
export class PostProblem extends Error {
  constructor(message, sentAt = null) { super(message); this.sentAt = sentAt }
}

const visible = locator => locator.first().isVisible().catch(() => false)
const button = (scope, name) => scope.getByRole('button', { name })

/** Draws and encodes one map video on the site's own engine page. Files come back as browser downloads. */
export async function renderVideo(page, { origin, project, route, trackBase64, paths, onProgress, keepGoing }) {
  await page.exposeFunction('mapTracerProgress', onProgress)
  await page.goto(`${origin}/map-tracer/engine.html?studio=1`, { waitUntil: 'domcontentloaded', timeout: 90_000 })
  await page.waitForFunction(() => Boolean(window.MapTracer), null, { timeout: 60_000 })
  const checker = setInterval(() => { void keepGoing().then(keep => { if (!keep) return page.evaluate(() => window.MapTracer.stop()) }).catch(() => {}) }, 5_000)
  try {
    const info = await page.evaluate(async ({ project, route, trackBase64 }) => {
      const tracer = window.MapTracer
      tracer.watch((kind, detail) => {
        if (kind === 'status' && !detail.error) void window.mapTracerProgress(detail.text || 'Building the map', 0)
        if (kind === 'progress') void window.mapTracerProgress(detail.step === 'video' ? `Drawing the video${detail.left ? `, about ${Math.max(1, Math.round(detail.left / 60))} min left` : ''}` : detail.step === 'sound' ? 'Making the sound' : 'Saving the file', detail.done)
      })
      await tracer.apply(project, route)
      const trackBytes = trackBase64 ? Uint8Array.from(atob(trackBase64), letter => letter.charCodeAt(0)).buffer : null
      window.mapTracerOutput = await tracer.exportVideo({ trackBytes, watch: true })
      return window.mapTracerOutput.info
    }, { project, route, trackBase64 })
    for (const [part, path] of Object.entries(paths)) {
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.evaluate(name => {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(window.mapTracerOutput[name]); link.download = `${name}.bin`; document.body.append(link); link.click(); link.remove()
      }, part)])
      await download.saveAs(path)
      await download.delete().catch(() => {})
    }
    return info
  } finally { clearInterval(checker) }
}

const signedOut = page => /\/login/.test(new URL(page.url()).pathname)
const puzzle = page => visible(page.locator('#captcha_container, .captcha_verify_container, [id^="captcha"], [class*="captcha-verify"]'))

/** Closes TikTok's tips and offers. Never agrees to anything. */
async function closeTips(page) {
  for (const name of [/^got it$/i, /^not now$/i, /^skip$/i, /^maybe later$/i]) {
    const tip = button(page, name)
    if (await visible(tip)) await tip.first().click({ timeout: 3_000 }).catch(() => {})
  }
  const offer = page.getByRole('dialog').filter({ hasText: /automatic(ally)? .*check|turn on/i })
  if (await visible(offer)) await button(offer, /^(cancel|not now|close)$/i).first().click({ timeout: 3_000 }).catch(() => {})
}

async function writeCaption(page, editor, text) {
  for (let attempt = 0; attempt < 2; attempt++) {
    await editor.click()
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.press('Backspace')
    for (const step of typingSteps(text)) {
      if (step.tag) { await page.keyboard.type(step.tag, { delay: 45 }); await wait(900); await page.keyboard.type(' ') }
      else await page.keyboard.type(step.text, { delay: 18 })
    }
    await wait(500)
    if (captionMatches(await editor.innerText(), text)) return
    await closeTips(page)
  }
  throw new PostProblem('TikTok did not take the caption, so nothing was posted.')
}

/** Adds a song in TikTok's own editor. It checks that the song is really on the video before it goes on. */
async function addSong(page, song) {
  const problem = why => new PostProblem(`“${song.title}” could not be added in TikTok's editor (${why}), so nothing was posted. You can post it without the song, or pick another one.`)
  const open = page.locator('button').filter({ hasText: /^(edit video|edit|sounds?|add sounds?|music)$/i })
  if (!await visible(open)) throw problem('the sound button is not on the page')
  await open.first().click()
  await wait(2_500)
  const tab = page.getByText(/^(sounds?|music)$/i)
  if (await visible(tab)) await tab.first().click().catch(() => {})
  const search = page.getByPlaceholder(/search/i)
  if (!await search.first().waitFor({ timeout: 20_000 }).then(() => true, () => false)) throw problem('the sound search did not open')
  await search.first().fill(`${song.title} ${song.artist}`.trim())
  await search.first().press('Enter')
  const words = song.title.replace(/\(.*?\)/g, '').trim(), hit = page.getByText(words, { exact: false })
  if (!await hit.first().waitFor({ timeout: 20_000 }).then(() => true, () => false)) throw problem('TikTok did not find it')
  await hit.first().hover()
  const use = page.locator('button').filter({ hasText: /^(use|add|\+)$/i })
  if (await visible(use)) await use.first().click()
  else await hit.first().click()
  await wait(3_000)
  const save = page.locator('button').filter({ hasText: /^(save|save edit|done|confirm)$/i })
  if (!await visible(save)) throw problem('the editor could not be saved')
  await save.first().click()
  await wait(3_000)
  if (!await visible(page.getByText(words, { exact: false }))) throw problem('it did not show on the video afterwards')
}

/** Asks TikTok to keep the best quality it offers. Not every account has the switch, so it is fine when it is missing. */
async function keepQuality(page) {
  const more = page.getByText(/^show more$/i)
  if (await visible(more)) await more.first().click().catch(() => {})
  const row = page.locator('div').filter({ hasText: /^(allow )?high[- ]quality uploads?|^upload hd/i }).last(), toggle = row.locator('[role="switch"], input[type="checkbox"]')
  if (await visible(toggle) && await toggle.first().getAttribute('aria-checked') === 'false') await toggle.first().click().catch(() => {})
}

/**
 * Posts one video from the signed-in browser. Nothing is retried after Post is pressed.
 * Any check TikTok shows (puzzle, content warning) stops it and is reported, never worked around.
 */
export async function postVideo(page, { file, text, song, say, home = tiktokHome, uploadMs = 30 * 60_000, confirmMs = 120_000 }) {
  await say('Opening TikTok', 0.05)
  await page.goto(`${home}/tiktokstudio/upload?from=webapp`, { waitUntil: 'domcontentloaded', timeout: 90_000 })
  const picker = page.locator('input[type="file"]')
  if (!await picker.first().waitFor({ state: 'attached', timeout: 60_000 }).then(() => true, () => false)) {
    if (signedOut(page)) throw new PostProblem('Your PC is signed out of TikTok. Sign in again, then post.')
    throw new PostProblem(await puzzle(page) ? 'TikTok is asking for a puzzle check on your PC. Solve it there, then post again.' : 'TikTok’s upload page did not open.')
  }
  await say('Uploading the video', 0.15)
  await picker.first().setInputFiles(file)
  const editor = page.locator('[contenteditable="true"]').first()
  if (!await editor.waitFor({ timeout: 5 * 60_000 }).then(() => true, () => false)) throw new PostProblem('TikTok did not accept the video file, so nothing was posted.')
  await closeTips(page)
  await say('Writing the caption', 0.3)
  await writeCaption(page, editor, text)
  const post = page.locator('[data-e2e="post_video_button"]').or(button(page, /^post$/i)).first()
  const until = Date.now() + uploadMs
  for (;;) {
    await closeTips(page)
    if (await puzzle(page)) throw new PostProblem('TikTok is asking for a puzzle check on your PC. Solve it there, then post again.')
    const off = await post.evaluate(node => node.disabled || node.getAttribute('aria-disabled') === 'true' || node.getAttribute('data-disabled') === 'true').catch(() => true)
    const uploading = await visible(page.getByText(/\b\d{1,2}(\.\d+)?\s?%/))
    if (!off && !uploading) break
    if (Date.now() > until) throw new PostProblem('The upload to TikTok did not finish, so nothing was posted.')
    await say('Uploading the video', 0.45)
    await wait(2_000)
  }
  if (song) { await say('Adding the song', 0.7); await addSong(page, song) }
  await keepQuality(page)
  await say('Posting', 0.85)
  await post.click()
  const sentAt = Date.now()
  while (Date.now() - sentAt < confirmMs) {
    if (/\/tiktokstudio\/content/.test(page.url()) || await visible(page.getByText(/your video (has been|is being) (uploaded|published|posted)|video published|manage your posts/i))) return { sentAt }
    if (await puzzle(page)) throw new PostProblem('TikTok asked for a puzzle check after Post was pressed. Look at the browser on your PC to finish it.', sentAt)
    const dialog = page.getByRole('dialog')
    if (await visible(dialog)) {
      const words = await dialog.first().innerText().catch(() => '')
      if (/violat|restrict|copyright|not eligible|guideline/i.test(words)) throw new PostProblem(`TikTok stopped it with a warning: ${words.replace(/\s+/g, ' ').slice(0, 260)}`, sentAt)
      const go = button(dialog, /^(post now|continue|post)$/i)
      if (await visible(go)) await go.first().click().catch(() => {})
    }
    await wait(1_500)
  }
  throw new PostProblem('Post was pressed but TikTok did not confirm it. It may still appear; wait for the numbers to refresh before you post it again.', sentAt)
}

/** Reads the account's posts and their numbers from TikTok Studio, or from the profile page when Studio shows none. */
export async function readNumbers(page, { username, home = tiktokHome, settleMs = 5_000 }) {
  const posts = new Map(), reading = new Set()
  const take = own => response => {
    if (!/item|post|content/i.test(response.url()) || !/json/.test(response.headers()['content-type'] ?? '')) return
    const work = response.json().then(body => { for (const post of readPosts(body, own)) posts.set(post.id, post) }).catch(() => {}).finally(() => reading.delete(work))
    reading.add(work)
  }
  const visit = async (url, own) => {
    const listen = take(own)
    page.on('response', listen)
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      for (let turn = 0, seen = -1; turn < 6 && (seen < posts.size || turn < 2); turn++) {
        seen = posts.size
        await wait(settleMs)
        await page.mouse.wheel(0, 3_000).catch(() => {})
      }
      await Promise.all(reading)
    } finally { page.off('response', listen) }
  }
  await visit(`${home}/tiktokstudio/content`, null)
  if (signedOut(page)) return { signedIn: false, posts: [] }
  if (!posts.size && username) await visit(`${home}/@${encodeURIComponent(username)}`, username)
  return { signedIn: true, posts: [...posts.values()], puzzle: await puzzle(page) }
}

export async function signedInName(page, home = tiktokHome) {
  await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 60_000 })
  return page.evaluate(() => {
    try { return JSON.parse(document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__').textContent).__DEFAULT_SCOPE__['webapp.app-context'].user.uniqueId ?? null } catch { return null }
  }).catch(() => null)
}
