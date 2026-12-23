/** Puts captured pictures side by side on one sheet: node scripts/rackreel-sheet.mjs <out.jpg> <columns> <picture>...  (every tile takes the first picture's shape) */
import sharp from 'sharp'

const [out, cols, ...files] = process.argv.slice(2)
const n = Number(cols)
const w = Math.floor(2000 / n)
const first = await sharp(files[0]).metadata()
const h = Math.round(w * first.height / first.width)
const tiles = await Promise.all(files.map((f) => sharp(f).resize(w, h, { fit: 'cover' }).toBuffer()))
await sharp({ create: { width: w * n, height: h * Math.ceil(files.length / n), channels: 3, background: '#000' } })
  .composite(tiles.map((input, i) => ({ input, left: (i % n) * w, top: Math.floor(i / n) * h })))
  .jpeg({ quality: 86 }).toFile(out)
