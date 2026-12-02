/**
 * Image helpers for the pinned bench photo.
 *
 *  - fileToPinnedImage: resize to a bounded JPEG data URL so the photo survives a
 *    refresh (localStorage) and can be decoded by the backend without an upload step.
 *  - inspectBreadboard: cheap in-browser heuristics (power-rail stripes, densest
 *    wiring cell). The mock engine uses this so its annotations follow the actual
 *    photo instead of being pure fiction. The live model does its own vision.
 */
import type { PinnedImage } from '../types/api'

export const PIN_MAX_EDGE = 1280
export const PIN_JPEG_QUALITY = 0.82

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not decode image'))
    img.src = src
  })
}

export async function fileToPinnedImage(file: File): Promise<Omit<PinnedImage, 'annotations' | 'analyzedAt'>> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await loadImage(objectUrl)
    const scale = Math.min(1, PIN_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight))
    const width = Math.max(1, Math.round(img.naturalWidth * scale))
    const height = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.drawImage(img, 0, 0, width, height)
    return { name: file.name, dataUrl: canvas.toDataURL('image/jpeg', PIN_JPEG_QUALITY), width, height, pinnedAt: Date.now() }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export interface BoardInspection {
  /** Normalized y/height of stripe-like rows in the upper and lower thirds, if any. */
  topRail: { y: number; h: number } | null
  bottomRail: { y: number; h: number } | null
  /** Normalized box of the 1/8 x 1/6 cell with the most edge energy. */
  busiest: { x: number; y: number; w: number; h: number }
  railsDetected: boolean
}

export async function inspectBreadboard(dataUrl: string): Promise<BoardInspection> {
  const img = await loadImage(dataUrl)
  const W = 192
  const H = Math.max(32, Math.round((img.naturalHeight / img.naturalWidth) * W))
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return fallbackInspection()
  ctx.drawImage(img, 0, 0, W, H)
  const { data } = ctx.getImageData(0, 0, W, H)

  // Per-row share of strongly red or strongly blue pixels (the rail stripes).
  const rowScore = new Float32Array(H)
  const lum = new Float32Array(W * H)
  for (let y = 0; y < H; y++) {
    let hits = 0
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      const r = data[i], g = data[i + 1], b = data[i + 2]
      lum[y * W + x] = 0.299 * r + 0.587 * g + 0.114 * b
      const red = r > 130 && r - g > 55 && r - b > 45
      const blue = b > 110 && b - r > 40 && b - g > 25
      if (red || blue) hits++
    }
    rowScore[y] = hits / W
  }
  // Smooth over 3 rows, then cluster rows above threshold.
  const smooth = rowScore.map((_, y) => (rowScore[Math.max(0, y - 1)] + rowScore[y] + rowScore[Math.min(H - 1, y + 1)]) / 3)
  const clusters: Array<{ start: number; end: number; peak: number }> = []
  let cur: { start: number; end: number; peak: number } | null = null
  for (let y = 0; y < H; y++) {
    if (smooth[y] > 0.1) {
      if (!cur) cur = { start: y, end: y, peak: smooth[y] }
      else {
        cur.end = y
        cur.peak = Math.max(cur.peak, smooth[y])
      }
    } else if (cur) {
      clusters.push(cur)
      cur = null
    }
  }
  if (cur) clusters.push(cur)
  const pick = (from: number, to: number) =>
    clusters
      .filter((c) => (c.start + c.end) / 2 >= from * H && (c.start + c.end) / 2 < to * H)
      .sort((a, b) => b.peak - a.peak)[0] ?? null
  const top = pick(0, 0.4)
  const bottom = pick(0.6, 1)
  const toBox = (c: { start: number; end: number } | null) =>
    c ? { y: Math.max(0, (c.start - 1) / H), h: Math.min(1, (c.end - c.start + 3) / H) } : null

  // Edge energy per cell: where the wiring is densest.
  const COLS = 8, ROWS = 6
  let best = { x: 0, y: 0, e: -1 }
  for (let cy = 0; cy < ROWS; cy++) {
    for (let cx = 0; cx < COLS; cx++) {
      const x0 = Math.floor((cx * W) / COLS), x1 = Math.floor(((cx + 1) * W) / COLS)
      const y0 = Math.floor((cy * H) / ROWS), y1 = Math.floor(((cy + 1) * H) / ROWS)
      let e = 0, n = 0
      for (let y = y0; y < y1 - 1; y++) {
        for (let x = x0; x < x1 - 1; x++) {
          const i = y * W + x
          e += Math.abs(lum[i] - lum[i + 1]) + Math.abs(lum[i] - lum[i + W])
          n++
        }
      }
      const avg = n ? e / n : 0
      if (avg > best.e) best = { x: cx, y: cy, e: avg }
    }
  }

  return {
    topRail: toBox(top),
    bottomRail: toBox(bottom),
    busiest: { x: best.x / COLS, y: best.y / ROWS, w: 1 / COLS, h: 1 / ROWS },
    railsDetected: Boolean(top || bottom),
  }
}

function fallbackInspection(): BoardInspection {
  return { topRail: null, bottomRail: null, busiest: { x: 0.375, y: 0.33, w: 0.25, h: 0.33 }, railsDetected: false }
}
