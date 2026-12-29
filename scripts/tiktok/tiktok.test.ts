import { renamePlace, splitSearch, states } from '../../src/lib/tiktok/states.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanHashtags, defaultProject, hookSeconds, postText, projectSchema, videoSeconds } from '../../src/lib/tiktok/project.js'
import { ideas, projectFromIdea } from '../../src/lib/tiktok/ideas.js'
import { addHistory, matchPost, viewsPerHour } from '../../src/lib/tiktok/posts.js'
import { syncInput } from '../../src/server/routes/tiktok.js'
import { rankSongs, startingSongs } from '../../src/lib/tiktok/songs.js'

const { numbersOnly, readPosts } = await import('../pc-bridge/tiktok-job.mjs' as string)
const folder = join(import.meta.dirname, '..', '..', 'public', 'map-tracer')
const engine = readFileSync(join(folder, 'engine.html'), 'utf8'), studio = readFileSync(join(folder, 'studio.js'), 'utf8')

test('there are 20 different ideas and each one makes a valid 1 to 3 minute project', () => {
  assert.equal(ideas.length, 20)
  assert.equal(new Set(ideas.map(item => item.id)).size, 20)
  for (const item of ideas) {
    const project = projectSchema.parse(projectFromIdea(item, defaultProject))
    assert.ok(project.seconds >= videoSeconds.min && project.seconds <= videoSeconds.max, item.id)
    assert.ok(project.hashtags.length >= 3, item.id)
  }
})

test('each ready-made route belongs to its idea and visits every place once', () => {
  for (const item of ideas) {
    if (!item.project.preset) { assert.match(item.project.search, /Wisconsin$/); continue }
    const file = join(folder, 'routes', `${item.project.preset}.json`)
    assert.ok(existsSync(file), file)
    const route = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(route.search, item.project.search)
    assert.equal(route.rows.length, route.sol.order.length)
    assert.equal(new Set(route.sol.order).size, route.rows.length)
  }
})

test('the engine page loads the studio layer and both use the same hook length', () => {
  assert.ok(engine.includes('<script src="/map-tracer/studio.js"></script>'))
  assert.match(studio, new RegExp(`HOOK = ${hookSeconds}\\b`))
})

test('captions and hashtags are cleaned up', () => {
  assert.deepEqual(cleanHashtags('#Wisconsin, #fyp fyp #a road-trip'), ['wisconsin', 'fyp', 'roadtrip'])
  assert.equal(postText(' Tag him ', ['fyp']), 'Tag him #fyp')
})

test('a post is linked to the video it came from', () => {
  const at = 1_798_500_000_000, waiting = [{ id: 'old', text: 'Tag him. He knows', sentAt: at - 9 * 3_600_000 }, { id: 'new', text: 'Tag him. He knows', sentAt: at }, { id: 'other', text: 'Something else', sentAt: at }]
  assert.equal(matchPost({ caption: 'Tag him. He knows #wisconsin', createdAt: at + 60_000 }, waiting), 'new')
  assert.equal(matchPost({ caption: 'Unrelated words', createdAt: at }, waiting), null)
  assert.equal(matchPost({ caption: '', createdAt: at }, waiting), null)
})

test('view history stays short and gives views per hour', () => {
  let history: [number, number][] = []
  for (let minute = 0; minute < 600; minute++) history = addHistory(history, minute * 60_000, minute * 10)
  assert.ok(history.length <= 72)
  assert.deepEqual(history.at(-1), [599 * 60_000, 5990])
  assert.equal(viewsPerHour(history, 600 * 60_000), 600)
  assert.equal(addHistory(history, 599.5 * 60_000, 5990), history)
})

test('the song pick follows the mood of the map', () => {
  assert.equal(rankSongs(startingSongs.songs, null)[0].title, 'Boom Clap (sped up)')
  assert.ok(rankSongs(startingSongs.songs, 'dark')[0].moods.includes('dark'))
})

test('the site accepts the numbers the PC sends', () => {
  const [post] = readPosts([{ id: '7300000000000000001', desc: 'Every bar', createTime: 1798500000, stats: { playCount: 1200 } }]).map(numbersOnly)
  const report = { host: 'pc', version: '1.0.0', browser: 'Chrome', signedIn: true, username: 'maptester', problem: null, statsAt: Date.UTC(2026, 11, 29), busy: null }
  assert.equal(syncInput.safeParse({ report, wantJob: false, posts: [post] }).success, true)
  assert.equal(syncInput.safeParse({ report, wantJob: false, posts: [{ ...post, views: -1 }] }).success, false)
})

test('the state list matches the one the engine knows', () => {
  const line = /const STATES=\{(.*?)\};/.exec(engine)
  assert.ok(line)
  assert.deepEqual([...line[1].matchAll(/\["\d\d","([^"]+)"\]/g)].map(match => match[1]).sort(), [...states].sort())
})

test('moving a map to another state renames it everywhere it is written', () => {
  const project = { ...projectFromIdea(ideas[0], defaultProject), title: 'Every Bar in Wisconsin', caption: 'wisconsin, explain yourself', hashtags: ['wisconsin', 'roadtrip'], hook: { ...defaultProject.hook, text: 'Every bar in Wisconsin. Tag him.' } }
  const moved = renamePlace(project, 'Wisconsin', 'New York')
  assert.equal(moved.title, 'Every Bar in New York')
  assert.equal(moved.hook.text, 'Every bar in New York. Tag him.')
  assert.equal(moved.caption, 'New York, explain yourself')
  assert.deepEqual(moved.hashtags, ['newyork', 'roadtrip'])
  assert.equal(renamePlace({ ...project, title: 'Every Bar in Arkansas' }, 'Kansas', 'Ohio').title, 'Every Bar in Arkansas')
  projectSchema.parse({ ...project, ...moved })
})

test('a search splits into what to visit and where', () => {
  assert.deepEqual(splitSearch('Waffle House in tennessee'), { what: 'Waffle House', where: 'Tennessee' })
  assert.deepEqual(splitSearch('In-N-Out Burger in Las Vegas'), { what: 'In-N-Out Burger', where: 'Las Vegas' })
  for (const item of ideas) assert.ok(states.includes(splitSearch(item.project.search).where), item.id)
})
