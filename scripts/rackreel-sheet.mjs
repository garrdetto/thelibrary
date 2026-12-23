/** Puts captured pictures side by side on one sheet: node scripts/rackreel-sheet.mjs <out.jpg> <columns> <picture>... */
import sharp from 'sharp'

const [out, cols, ...files] = process.argv.slice(2)
const n = Number(cols)
const w = Math.floor(2000 / n)
const h = Math.round(w * 9 / 16)
const tiles = await Promise.all(files.map((f) => sharp(f).resize(w, h, { fit: 'cover' }).toBuffer()))
await sharp({ create: { width: w * n, height: h * Math.ceil(files.length / n), channels: 3, background: '#000' } })
  .composite(tiles.map((input, i) => ({ input, left: (i % n) * w, top: Math.floor(i / n) * h })))
  .jpeg({ quality: 86 }).toFile(out)
