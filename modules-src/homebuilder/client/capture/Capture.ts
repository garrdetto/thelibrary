export const CAPTURE_WIDTH = 3840
export const CAPTURE_HEIGHT = 2160

export type CapturedImage = {
  blob: Blob
  width: number
  height: number
  bytes: number
  verified: boolean
}

export function packRows(source: Uint8Array, width: number, height: number, bytesPerRow: number, bgra: boolean): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(width * height * 4))
  const rowBytes = width * 4
  for (let y = 0; y < height; y++) {
    const from = y * bytesPerRow
    const to = y * rowBytes
    if (bgra) {
      for (let x = 0; x < rowBytes; x += 4) {
        out[to + x] = source[from + x + 2]
        out[to + x + 1] = source[from + x + 1]
        out[to + x + 2] = source[from + x]
        out[to + x + 3] = 255
      }
    } else {
      out.set(source.subarray(from, from + rowBytes), to)
      for (let x = 3; x < rowBytes; x += 4) out[to + x] = 255
    }
  }
  return out
}

export async function encodePng(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number): Promise<CapturedImage> {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser cannot encode the capture.')
  context.putImageData(new ImageData(pixels, width, height), 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  const bitmap = await createImageBitmap(blob)
  const verified = bitmap.width === width && bitmap.height === height
  bitmap.close()
  return { blob, width, height, bytes: blob.size, verified }
}

export function captureFileName(projectName: string, width: number, height: number) {
  const slug = projectName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'home-builder'
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  return `${slug}-${width}x${height}-${stamp}.png`
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
