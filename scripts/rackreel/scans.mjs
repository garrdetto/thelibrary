/**
 * Fetches the CC0 scans Rack & Reel's ground, sky, bark, rocks and plants are made from (Poly Haven) into `.rackreel-assets/scans/`
 * (git-ignored), checking every file against the checksum in `scans.lock.json`.
 *
 *   node scripts/rackreel/scans.mjs            fetch what is missing, verified against the lock
 *   node scripts/rackreel/scans.mjs --lock     rewrite the lock from Poly Haven's current listing
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const SCANS = process.env.RACKREEL_SCANS ?? join(here, '..', '..', '.rackreel-assets', 'scans')
const LOCK = join(here, 'scans.lock.json')
const HEADERS = { 'User-Agent': 'asset-fetch/1.0' }

const MODELS = {
  fir_sapling: '2k', fir_sapling_medium: '2k', tree_small_02: '2k', fern_02: '4k', grass_medium_01: '2k', grass_medium_02: '4k', boulder_01: '2k',
  rock_moss_set_01: '4k', rock_moss_set_02: '4k', namaqualand_boulder_05: '2k', dead_tree_trunk_02: '2k', tree_stump_01: '2k',
  dry_branches_medium_01: '2k', weed_plant_02: '2k', dandelion_01: '2k', shrub_02: '2k', shrub_04: '2k',
}
const TEXTURES_4K = ['forest_leaves_03', 'forrest_ground_01', 'brown_mud_leaves_01', 'grass_path_2', 'sandy_gravel_02', 'river_small_rocks', 'pine_bark', 'bark_brown_02', 'jolcham_oak_bark_01', 'rock_pitted_mossy', 'weathered_planks', 'wood_trunk_wall', 'rough_wood']
const TEXTURES_2K = ['denim_fabric', 'polar_fleece', 'cotton_jersey', 'jogging_melange', 'ribbed_corduroy', 'knitted_fleece', 'brown_leather', 'poly_wool_herringbone', 'denim_fabric_03', 'stretch_poplin', 'caban', 'waffle_pique_cotton', 'rough_linen', 'scuba_suede', 'leather_white', 'black_walnut_veneer_02']
const SKY = 'kloofendal_48d_partly_cloudy_puresky'

const md5 = (data) => createHash('md5').update(data).digest('hex')

async function listing() {
  const files = {}
  const info = async (id) => (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: HEADERS })).json()
  const add = (path, file) => { files[path] = { url: file.url, md5: file.md5 } }
  await Promise.all([
    ...Object.entries(MODELS).map(async ([id, size]) => {
      const { gltf } = (await info(id)).gltf[size]
      add(`${id}/${id}.gltf`, gltf)
      for (const [path, file] of Object.entries(gltf.include)) add(`${id}/${path}`, file)
    }),
    ...[...TEXTURES_4K.map((id) => [id, '4k']), ...TEXTURES_2K.map((id) => [id, '2k'])].map(async ([id, size]) => {
      const maps = await info(id)
      for (const kind of ['Diffuse', 'nor_gl', 'arm', 'Displacement']) if (maps[kind]?.[size]?.jpg) add(`${id}/${kind}.jpg`, maps[kind][size].jpg)
    }),
    info(SKY).then((sky) => add('sky/puresky_8k.hdr', sky.hdri['8k'].hdr)),
  ])
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)))
}

async function main() {
  if (process.argv.includes('--lock')) {
    writeFileSync(LOCK, `${JSON.stringify(await listing(), null, 1)}\n`)
    console.log('lock written')
    return
  }
  const queue = Object.entries(JSON.parse(readFileSync(LOCK, 'utf8')))
  let fetched = 0
  let kept = 0
  const worker = async () => {
    for (let job; (job = queue.pop()); ) {
      const [path, file] = job
      const to = join(SCANS, path)
      if (existsSync(to) && md5(readFileSync(to)) === file.md5) { kept++; continue }
      const data = Buffer.from(await (await fetch(file.url, { headers: HEADERS })).arrayBuffer())
      if (md5(data) !== file.md5) throw new Error(`${path}: checksum mismatch`)
      mkdirSync(dirname(to), { recursive: true })
      writeFileSync(to, data)
      fetched++
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  console.log(`${fetched} fetched, ${kept} already here`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main()
