/**
 * Decal / label / number texture system — the original's `l3` factory from
 * `src/render/materials/textures.js`.
 *
 * Every decal is drawn procedurally on an offscreen 2D canvas with the
 * original's palette, fonts and distress pass, then read back into a
 * `RawPixelSource` bitmap the `<Decal>` component uploads as an sRGB texture.
 * Results are cached by name / label key, and text decals are regenerated once
 * the web fonts finish loading.
 */

import type { RawPixelSource } from '@rasenjs/gfx'

/** A canvas-drawn decal texture ready to upload as an sRGB bitmap. */
export interface DecalTexture {
  name: string
  bitmap: RawPixelSource
  aspect: number
  rough: number
  metal: number
  opacity: number
  doubleSide: boolean
  /** @internal */
  text?: boolean
  /** @internal */
  generation?: number
}

/** Options accepted by `label(text, opts)`. */
export interface LabelOptions {
  /** Palette name (see `labelOptions.colors`); defaults to `white`. */
  color?: string
  /** Label face: `stencil` (display face with bridges) or `sans`. */
  font?: 'stencil' | 'sans'
  /** Distress amount 0..1; defaults to 0.35. */
  distress?: number
}

const DISPLAY_FONT =
  '"Big Shoulders Display", "Barlow Condensed", "Arial Narrow", Impact, "Helvetica Neue", Arial, sans-serif'
const SANS_FONT = '"Barlow Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif'
const MONO_FONT = '"IBM Plex Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace'

// Advance widths (px at 100px) of the two label faces for ASCII 32..126.
// Label canvases are sized from these instead of live `measureText` so that a
// label built before the web fonts load measures the same as one built after —
// the scene mounts at different times on the GL (sync) and WebGPU (async
// device) backends, and a different width changes the quad aspect and layout.
const LABEL_ADVANCES = {
  stencil: [21.35, 22.74, 33.59, 64.83, 40.76, 58.91, 54.37, 17.78, 26.23, 26.23, 25.46, 48.76, 22.82, 38.15, 22.74, 36.81, 43.97, 23.66, 42.42, 43.67, 44.82, 44.58, 43.23, 40.8, 43.28, 43.21, 22.74, 22.82, 49.86, 46.76, 49.86, 40.17, 60.66, 40.81, 40.93, 41.97, 42.75, 35.47, 35.01, 42.1, 42.54, 20.1, 39.06, 42.08, 34.57, 63.62, 47.29, 42.79, 40.28, 42.79, 41.25, 40.76, 34.96, 41.95, 41.87, 66.54, 40, 39.53, 35.8, 30.22, 36.81, 30.22, 39.11, 65.6, 24.48, 41.14, 43.03, 39.94, 43.03, 40.07, 28.73, 43.25, 43.63, 20.38, 20.48, 38.81, 20.38, 66.67, 43.63, 41.74, 43.03, 43.03, 29.9, 37.94, 29.39, 43.34, 37.6, 64.38, 35.62, 38.46, 34.04, 33.84, 20.1, 33.19, 49.61],
  sans: [20, 26.9, 30.6, 60.6, 43.4, 77.2, 58.1, 15.2, 27.9, 27.9, 36.1, 43.9, 19.9, 32.5, 21.1, 38.6, 45, 27.4, 42.5, 42.6, 45.9, 42.8, 42.9, 39.2, 43.4, 42.3, 25.2, 21.8, 43.9, 43.9, 43.9, 41.3, 75.9, 45.6, 46.2, 45.7, 47.2, 43.5, 41.5, 46.2, 47.7, 22.4, 44.3, 47.7, 41.5, 53.8, 50.7, 46.7, 45.7, 45.5, 46.1, 43.4, 45.2, 47.8, 47.1, 66.5, 46, 45.6, 40.6, 33, 38.6, 33, 41.3, 40.5, 20.6, 43.4, 43.7, 42.2, 43.7, 42.6, 29.1, 43.1, 43.9, 21.5, 21.1, 43.3, 19.9, 66.5, 43.9, 43.2, 44.1, 44.1, 31.3, 39.8, 28.2, 43.8, 41.5, 59.2, 41.7, 40.3, 36.8, 31.9, 17.1, 31.9, 48],
} as const


const PALETTE: Record<string, readonly [number, number, number]> = {
  white: [226, 223, 213],
  black: [24, 24, 26],
  yellow: [222, 172, 30],
  red: [168, 36, 28],
  navy: [24, 38, 58],
  orange: [206, 100, 30],
}

const rgba = (color: readonly number[], alpha = 1): string =>
  `rgba(${color[0]},${color[1]},${color[2]},${alpha})`

/** Characters that never get the stencil bridge cut. */
const NO_BRIDGE = new Set(['I', '1', ' ', '-', '.', '/', ':', ',', "'", '!', '\u00b7'])

/** The label options exposed to callers (palette names + font families). */
export const labelOptions = {
  colors: Object.keys(PALETTE),
  fonts: ['stencil', 'sans'] as const,
}

// --- deterministic randomness ------------------------------------------------

function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state |= 0
    state = (state + 1831565813) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hashString(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

// --- canvas helpers ----------------------------------------------------------

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function blobPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rng: () => number,
  jitter = 0.35,
  points = 9
): void {
  ctx.beginPath()
  for (let i = 0; i < points; i++) {
    const angle = (i / points) * Math.PI * 2
    const r = radius * (1 - jitter + rng() * jitter * 2)
    const x = cx + Math.cos(angle) * r
    const y = cy + Math.sin(angle) * r
    if (i) ctx.lineTo(x, y)
    else ctx.moveTo(x, y)
  }
  ctx.closePath()
}

/** The original's `Ks` distress pass: chips, scratches, specks and stains. */
function distress(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  amount: number,
  rng: () => number
): void {
  if (amount <= 0) return
  ctx.save()
  ctx.globalCompositeOperation = 'destination-out'
  const blobs = Math.floor((amount * width * height) / 700)
  for (let i = 0; i < blobs; i++) {
    const r = Math.pow(rng(), 3) * height * 0.09 + 0.6
    ctx.globalAlpha = 0.45 + rng() * 0.55
    blobPath(ctx, rng() * width, rng() * height, r, rng, 0.5, 7)
    ctx.fill()
  }
  ctx.lineCap = 'round'
  for (let i = 0; i < amount * 16; i++) {
    const x = rng() * width
    const y = rng() * height
    const angle = (rng() - 0.5) * 0.7
    const len = (0.1 + rng() * 0.5) * width
    ctx.globalAlpha = 0.5 + rng() * 0.5
    ctx.lineWidth = 0.5 + rng() * rng() * 3
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len)
    ctx.stroke()
  }
  ctx.globalAlpha = 0.8
  for (let i = 0; i < (amount * width * height) / 60; i++) {
    ctx.fillRect(rng() * width, rng() * height, 1 + rng(), 1 + rng())
  }
  for (let i = 0; i < amount * 6; i++) {
    const x = rng() * width
    const y = rng() * height
    const r = (0.1 + rng() * 0.25) * height
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r)
    grad.addColorStop(0, 'rgba(0,0,0,' + (0.25 + rng() * 0.4) + ')')
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.globalAlpha = 1
    ctx.fillStyle = grad
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  ctx.restore()
}

// --- text --------------------------------------------------------------------

interface TextDrawOptions {
  font?: 'stencil' | 'sans' | 'mono'
  weight?: number
  spacing?: number
  align?: 'left' | 'center' | 'right'
  maxW?: number
  fitW?: number
  bridges?: boolean
}

function measureText(
  ctx: CanvasRenderingContext2D,
  text: string,
  size: number,
  font: string,
  weight: number,
  spacing: number
): number {
  ctx.font = `${weight} ${size}px ${font}`
  let width = 0
  for (const ch of text) width += ctx.measureText(ch).width + spacing
  return width - spacing
}

/** The original's `qa`: per-character text with optional stencil bridges. */
function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  opts: TextDrawOptions = {}
): number {
  const font = opts.font === 'sans' ? SANS_FONT : opts.font === 'mono' ? MONO_FONT : DISPLAY_FONT
  const weight = opts.weight || 700
  const spacing = opts.spacing !== undefined ? opts.spacing : size * 0.06
  const bridges = opts.font !== 'sans' && opts.font !== 'mono' && opts.bridges !== false
  const width = measureText(ctx, text, size, font, weight, spacing)
  const scale = opts.maxW && width > opts.maxW ? opts.maxW / width : opts.fitW ? opts.fitW / width : 1
  const canvas = createCanvas(Math.ceil(width * scale) + 8, Math.ceil(size * 1.4))
  const textCtx = canvas.getContext('2d')!
  textCtx.font = `${weight} ${size}px ${font}`
  textCtx.textBaseline = 'alphabetic'
  textCtx.fillStyle = color
  textCtx.scale(scale, 1)
  let cursor = 4 / scale
  const baseline = size * 1.08
  for (const ch of text) {
    const charWidth = textCtx.measureText(ch).width
    textCtx.fillText(ch, cursor, baseline)
    // Stencil bridge: punch a vertical slot through each glyph centre.
    if (bridges && !NO_BRIDGE.has(ch)) {
      textCtx.save()
      textCtx.globalCompositeOperation = 'destination-out'
      textCtx.fillRect(cursor + charWidth * 0.5 - size * 0.032, 0, size * 0.064, size * 1.4)
      textCtx.restore()
    }
    cursor += charWidth + spacing
  }
  const drawX =
    opts.align === 'center' ? x - (width * scale) / 2 : opts.align === 'right' ? x - width * scale : x
  ctx.drawImage(canvas, drawX - 4, y - baseline)
  return width * scale
}

// --- decal builder -----------------------------------------------------------

interface DecalSpec {
  width: number
  height: number
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number, rng: () => number) => void
  bleed?: readonly number[]
  rough?: number
  metal?: number
  opacity?: number
  doubleSide?: boolean
  text?: boolean
}

let fontGeneration = 0
let fontsLoaded = false
const rebuilders = new WeakMap<DecalTexture, () => DecalTexture>()

function markFontsLoaded(): void {
  if (fontsLoaded) return
  fontsLoaded = true
  fontGeneration++
}

if (typeof document !== 'undefined' && document.fonts) {
  const specs = [
    '700 20px "Big Shoulders Display"',
    '900 20px "Big Shoulders Display"',
    '600 20px "Barlow Condensed"',
    '500 20px "IBM Plex Mono"',
  ]
  Promise.all(specs.map((spec) => document.fonts.load(spec).catch(() => [])))
    .then(() => {
      setTimeout(markFontsLoaded, 120)
    })
    .catch(() => {})
  document.fonts.ready.then(() => markFontsLoaded()).catch(() => {})
}

function buildDecal(name: string, spec: DecalSpec): DecalTexture {
  const canvas = createCanvas(spec.width, spec.height)
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, spec.width, spec.height)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  if (spec.bleed) {
    ctx.fillStyle = rgba(spec.bleed, 0.012)
    ctx.fillRect(0, 0, spec.width, spec.height)
  }
  spec.draw(ctx, spec.width, spec.height, createRng(hashString(name) + 17))
  const image = ctx.getImageData(0, 0, spec.width, spec.height)
  return {
    name,
    bitmap: { width: spec.width, height: spec.height, bytes: new Uint8Array(image.data) },
    aspect: spec.width / spec.height,
    rough: spec.rough ?? 0.7,
    metal: spec.metal ?? 0,
    opacity: spec.opacity ?? 1,
    doubleSide: !!spec.doubleSide,
    text: !!spec.text,
    generation: fontGeneration,
  }
}

/** Return the current bitmap for a decal, regenerating text decals after fonts load. */
export function decalBitmap(decal: DecalTexture): RawPixelSource {
  if (decal.text && decal.generation !== fontGeneration) {
    const rebuild = rebuilders.get(decal)
    if (rebuild) {
      const fresh = rebuild()
      decal.bitmap = fresh.bitmap
      decal.aspect = fresh.aspect
      decal.generation = fontGeneration
    }
  }
  return decal.bitmap
}

// --- label atlas -------------------------------------------------------------

/** One packed texture atlas holding all label bitmaps. */
export interface LabelAtlas {
  bitmap: RawPixelSource
  /** UV rect per label texture: [u0, v0, u1, v1] in atlas space (v=0 is row 0). */
  rects: Map<DecalTexture, [number, number, number, number]>
  generation: number
}

interface LabelAtlasEntry {
  label: DecalTexture
  x: number
  y: number
  w: number
  h: number
}

interface LabelAtlasState extends LabelAtlas {
  width: number
  height: number
  entries: LabelAtlasEntry[]
}

let labelAtlas: LabelAtlasState | null = null
const atlasLabels = new Set<DecalTexture>()

function ceilPowerOfTwo(value: number): number {
  let power = 1
  while (power < value) power <<= 1
  return power
}

function drawLabelAtlas(
  entries: readonly LabelAtlasEntry[],
  atlasW: number,
  atlasH: number
): RawPixelSource | null {
  const canvas = document.createElement('canvas')
  canvas.width = atlasW
  canvas.height = atlasH
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const src = document.createElement('canvas')
  const sctx = src.getContext('2d')
  if (!sctx) return null
  const pad = 4
  for (const entry of entries) {
    const bitmap = decalBitmap(entry.label)
    src.width = bitmap.width
    src.height = bitmap.height
    sctx.putImageData(
      new ImageData(new Uint8ClampedArray(bitmap.bytes), bitmap.width, bitmap.height),
      0,
      0
    )
    // Bleed the cell into its padding first, then redraw the exact cell (the
    // original's atlas does the same so mipmaps do not sample neighbours).
    ctx.drawImage(
      src,
      0,
      0,
      bitmap.width,
      bitmap.height,
      entry.x - pad,
      entry.y - pad,
      entry.w + 2 * pad,
      entry.h + 2 * pad
    )
    ctx.clearRect(entry.x, entry.y, entry.w, entry.h)
    ctx.drawImage(src, 0, 0, bitmap.width, bitmap.height, entry.x, entry.y, entry.w, entry.h)
  }
  const image = ctx.getImageData(0, 0, atlasW, atlasH)
  return { width: atlasW, height: atlasH, bytes: new Uint8Array(image.data) }
}

/**
 * Pack every label bitmap into one atlas texture (the original's `rb` label
 * atlas). Labels are scaled to half size and shelf-packed into a 2048-wide
 * power-of-two texture; the returned rects map each label to its sub-rect.
 * Returns null when the atlas would exceed 4096 px (callers fall back to one
 * draw per label).
 */
export function buildLabelAtlas(labels: readonly DecalTexture[]): LabelAtlas | null {
  if (typeof document === 'undefined') return null
  let added = false
  for (const label of labels) {
    if (!atlasLabels.has(label)) {
      atlasLabels.add(label)
      added = true
    }
  }
  if (labelAtlas && !added) {
    if (labelAtlas.generation !== fontGeneration) {
      const bitmap = drawLabelAtlas(labelAtlas.entries, labelAtlas.width, labelAtlas.height)
      if (bitmap) {
        labelAtlas.bitmap = bitmap
        labelAtlas.generation = fontGeneration
      }
    }
    return labelAtlas
  }
  const allLabels = [...atlasLabels]
  const scale = 0.5
  const maxWidth = 2048
  const pad = 4
  const entries: LabelAtlasEntry[] = allLabels.map((label) => {
    const bitmap = decalBitmap(label)
    return {
      label,
      x: 0,
      y: 0,
      w: Math.max(4, Math.ceil(bitmap.width * scale)),
      h: Math.max(4, Math.ceil(bitmap.height * scale)),
    }
  })
  // Shelf packer: tallest first, then widest, minimizes wasted rows.
  entries.sort((a, b) => b.h - a.h || b.w - a.w)
  let cursorX = 0
  let cursorY = 0
  let rowHeight = 0
  for (const entry of entries) {
    const width = Math.min(entry.w, maxWidth - 2 * pad)
    if (width < entry.w) {
      // Shrink over-wide labels proportionally to fit the atlas row.
      entry.h = Math.max(4, Math.round((entry.h * width) / entry.w))
      entry.w = width
    }
    if (cursorX + entry.w + 2 * pad > maxWidth) {
      cursorX = 0
      cursorY += rowHeight
      rowHeight = 0
    }
    entry.x = cursorX + pad
    entry.y = cursorY + pad
    cursorX += entry.w + 2 * pad
    rowHeight = Math.max(rowHeight, entry.h + 2 * pad)
  }
  const atlasWidth = maxWidth
  const atlasHeight = ceilPowerOfTwo(Math.max(16, cursorY + rowHeight))
  if (atlasHeight > 4096) return null
  const bitmap = drawLabelAtlas(entries, atlasWidth, atlasHeight)
  if (!bitmap) return null
  const rects = new Map<DecalTexture, [number, number, number, number]>()
  for (const entry of entries) {
    rects.set(entry.label, [
      entry.x / atlasWidth,
      entry.y / atlasHeight,
      (entry.x + entry.w) / atlasWidth,
      (entry.y + entry.h) / atlasHeight,
    ])
  }
  labelAtlas = {
    bitmap,
    rects,
    generation: fontGeneration,
    width: atlasWidth,
    height: atlasHeight,
    entries,
  }
  return labelAtlas
}

/**
 * Return the current atlas bitmap, redrawing it when the web fonts finished
 * loading (the original's `rb().update`). The cell rects stay fixed, so the
 * geometry UVs remain valid.
 */
export function refreshLabelAtlas(): RawPixelSource | null {
  if (!labelAtlas) return null
  if (labelAtlas.generation !== fontGeneration) {
    const bitmap = drawLabelAtlas(labelAtlas.entries, labelAtlas.width, labelAtlas.height)
    if (bitmap) {
      labelAtlas.bitmap = bitmap
      labelAtlas.generation = fontGeneration
    }
  }
  return labelAtlas.bitmap
}

// --- shared drawing pieces ---------------------------------------------------

function drawHazardTriangle(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fill: string
): void {
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(width / 2, height * 0.12)
  ctx.lineTo(width * 0.9, height * 0.84)
  ctx.lineTo(width * 0.1, height * 0.84)
  ctx.closePath()
  ctx.lineWidth = width * 0.11
  ctx.strokeStyle = rgba(PALETTE.black)
  ctx.stroke()
  ctx.fillStyle = fill
  ctx.fill()
  ctx.lineWidth = width * 0.035
  ctx.strokeStyle = rgba(PALETTE.black)
  ctx.stroke()
}

function drawLogo(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  color: readonly number[],
  emblem: (ctx: CanvasRenderingContext2D, size: number, accent: string) => void,
  title: string,
  subtitle: string,
  accent?: readonly number[]
): void {
  ctx.fillStyle = ctx.strokeStyle = rgba(color)
  const size = height
  ctx.save()
  ctx.translate(size * 0.5, size * 0.5)
  emblem(ctx, size * 0.38, rgba(accent ?? color))
  ctx.restore()
  drawText(ctx, title, size, height * 0.6, height * 0.42, rgba(color), {
    weight: 900,
    bridges: false,
    maxW: width - size * 1.05,
    spacing: height * 0.012,
  })
  ctx.fillStyle = rgba(accent ?? color)
  ctx.fillRect(size, height * 0.67, width - size * 1.12, height * 0.022)
  drawText(ctx, subtitle, size, height * 0.84, height * 0.115, rgba(color), {
    font: 'sans',
    weight: 600,
    spacing: height * 0.035,
    maxW: width - size * 1.1,
  })
}

// --- decal definitions -------------------------------------------------------

const DECAL_BUILDERS: Record<string, () => DecalTexture> = {
  hazard_flammable: () =>
    buildDecal('hazard_flammable', {
      width: 256,
      height: 256,
      bleed: PALETTE.red,
      text: true,
      draw: (ctx, w, h, rng) => {
        ctx.save()
        ctx.translate(w / 2, h / 2)
        ctx.rotate(Math.PI / 4)
        ctx.fillStyle = rgba(PALETTE.red)
        ctx.fillRect(-86, -86, 172, 172)
        ctx.strokeStyle = rgba(PALETTE.white)
        ctx.lineWidth = 5
        ctx.strokeRect(-76, -76, 152, 152)
        ctx.restore()
        ctx.save()
        ctx.translate(w / 2, h / 2 - 8)
        ctx.fillStyle = rgba(PALETTE.white)
        ctx.beginPath()
        ctx.moveTo(2, -64)
        ctx.bezierCurveTo(34, -28, 40, 6, 24, 28)
        ctx.bezierCurveTo(12, 44, -12, 44, -24, 28)
        ctx.bezierCurveTo(-40, 6, -20, -12, -15, -34)
        ctx.bezierCurveTo(-6, -28, 0, -44, 2, -64)
        ctx.fill()
        ctx.fillStyle = rgba(PALETTE.red)
        ctx.beginPath()
        ctx.moveTo(1, -10)
        ctx.bezierCurveTo(15, 6, 15, 24, 0, 31)
        ctx.bezierCurveTo(-15, 24, -13, 8, 1, -10)
        ctx.fill()
        ctx.fillStyle = rgba(PALETTE.white)
        ctx.fillRect(-34, 50, 68, 6)
        ctx.restore()
        drawText(ctx, '3', w / 2, h * 0.9, 34, rgba(PALETTE.white), {
          align: 'center',
          weight: 900,
          bridges: false,
        })
        distress(ctx, w, h, 0.3, rng)
      },
    }),

  hazard_voltage: () =>
    buildDecal('hazard_voltage', {
      width: 256,
      height: 256,
      bleed: PALETTE.yellow,
      draw: (ctx, w, h, rng) => {
        drawHazardTriangle(ctx, w, h, rgba(PALETTE.yellow))
        ctx.fillStyle = rgba(PALETTE.black)
        ctx.save()
        ctx.translate(w / 2, h * 0.56)
        ctx.beginPath()
        const bolt: Array<[number, number]> = [
          [12, -58],
          [-24, 4],
          [-3, 4],
          [-16, 50],
          [26, -14],
          [5, -14],
          [22, -58],
        ]
        bolt.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
        ctx.closePath()
        ctx.fill()
        ctx.restore()
        distress(ctx, w, h, 0.3, rng)
      },
    }),

  hazard_general: () =>
    buildDecal('hazard_general', {
      width: 256,
      height: 256,
      bleed: PALETTE.yellow,
      draw: (ctx, w, h, rng) => {
        drawHazardTriangle(ctx, w, h, rgba(PALETTE.yellow))
        ctx.fillStyle = rgba(PALETTE.black)
        ctx.beginPath()
        ctx.moveTo(w / 2 - 13, h * 0.34)
        ctx.lineTo(w / 2 + 13, h * 0.34)
        ctx.lineTo(w / 2 + 7, h * 0.62)
        ctx.lineTo(w / 2 - 7, h * 0.62)
        ctx.closePath()
        ctx.fill()
        ctx.beginPath()
        ctx.arc(w / 2, h * 0.715, 11, 0, 7)
        ctx.fill()
        distress(ctx, w, h, 0.3, rng)
      },
    }),

  arrow: () =>
    buildDecal('arrow', {
      width: 384,
      height: 192,
      bleed: PALETTE.white,
      draw: (ctx, w, h, rng) => {
        ctx.fillStyle = rgba(PALETTE.white)
        ctx.beginPath()
        const pts: Array<[number, number]> = [
          [20, 68],
          [226, 68],
          [226, 22],
          [364, 96],
          [226, 170],
          [226, 124],
          [20, 124],
        ]
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
        ctx.closePath()
        ctx.fill()
        ctx.globalCompositeOperation = 'destination-out'
        ctx.fillRect(118, 0, 9, h)
        ctx.fillRect(232, 0, 7, h)
        ctx.globalCompositeOperation = 'source-over'
        distress(ctx, w, h, 0.5, rng)
      },
    }),

  no_entry: () =>
    buildDecal('no_entry', {
      width: 256,
      height: 256,
      bleed: PALETTE.red,
      draw: (ctx, w, h, rng) => {
        ctx.fillStyle = rgba(PALETTE.white)
        ctx.beginPath()
        ctx.arc(128, 128, 112, 0, 7)
        ctx.fill()
        ctx.fillStyle = rgba(PALETTE.red)
        ctx.beginPath()
        ctx.arc(128, 128, 102, 0, 7)
        ctx.fill()
        ctx.fillStyle = rgba(PALETTE.white)
        ctx.fillRect(52, 106, 152, 44)
        distress(ctx, w, h, 0.3, rng)
      },
    }),

  logo_a: () =>
    buildDecal('logo_a', {
      width: 640,
      height: 192,
      bleed: PALETTE.white,
      text: true,
      draw: (ctx, w, h, rng) => {
        drawLogo(
          ctx,
          w,
          h,
          PALETTE.white,
          (c, m) => {
            c.lineWidth = m * 0.13
            c.beginPath()
            c.arc(0, 0, m * 0.92, 0.25 * Math.PI, 1.75 * Math.PI)
            c.stroke()
            c.beginPath()
            c.moveTo(0, -m * 1.08)
            c.lineTo(m * 0.26, 0)
            c.lineTo(0, m * 0.62)
            c.lineTo(-m * 0.26, 0)
            c.closePath()
            c.fill()
            c.beginPath()
            c.moveTo(m * 0.5, 0)
            c.lineTo(m * 1.12, -m * 0.1)
            c.lineTo(m * 1.12, m * 0.1)
            c.closePath()
            c.fill()
          },
          'NORDKAP LINE',
          'ARCTIC  \u00b7  ATLANTIC  \u00b7  FEEDER'
        )
        distress(ctx, w, h, 0.35, rng)
      },
    }),

  logo_b: () =>
    buildDecal('logo_b', {
      width: 640,
      height: 192,
      bleed: PALETTE.white,
      text: true,
      draw: (ctx, w, h, rng) => {
        drawLogo(
          ctx,
          w,
          h,
          PALETTE.white,
          (c, m, accent) => {
            c.fillStyle = accent
            for (let i = 0; i < 2; i++) {
              const y = -m * 0.35 + i * m * 0.55
              const e = m * (0.3 - i * 0.06)
              c.beginPath()
              c.moveTo(-m * 1.05, y - m * 0.25)
              c.quadraticCurveTo(-m * 0.3, y - m * 0.2, 0, y + m * 0.35)
              c.quadraticCurveTo(m * 0.3, y - m * 0.2, m * 1.05, y - m * 0.25)
              c.quadraticCurveTo(m * 0.35, y + e * 0.2, 0, y + m * 0.35 + e)
              c.quadraticCurveTo(-m * 0.35, y + e * 0.2, -m * 1.05, y - m * 0.25)
              c.fill()
            }
          },
          'TERN OCEANIC',
          'CONTAINER SERVICES',
          PALETTE.orange
        )
        distress(ctx, w, h, 0.35, rng)
      },
    }),

  logo_c: () =>
    buildDecal('logo_c', {
      width: 640,
      height: 192,
      bleed: PALETTE.navy,
      text: true,
      draw: (ctx, w, h, rng) => {
        drawLogo(
          ctx,
          w,
          h,
          PALETTE.navy,
          (c, m) => {
            c.beginPath()
            c.arc(0, m * 0.25, m * 0.55, Math.PI, 0)
            c.closePath()
            c.fill()
            c.lineWidth = m * 0.1
            c.lineCap = 'butt'
            for (let i = 0; i < 7; i++) {
              const angle = Math.PI + ((i + 0.5) / 7) * Math.PI
              c.beginPath()
              c.moveTo(Math.cos(angle) * m * 0.7, m * 0.25 + Math.sin(angle) * m * 0.7)
              c.lineTo(Math.cos(angle) * m * 1.05, m * 0.25 + Math.sin(angle) * m * 1.05)
              c.stroke()
            }
            c.fillRect(-m * 1.05, m * 0.42, m * 2.1, m * 0.13)
            c.fillRect(-m * 0.8, m * 0.68, m * 1.6, m * 0.1)
          },
          'AUREL PACIFIC',
          'DEEP SEA  \u00b7  REEFER  \u00b7  BULK'
        )
        distress(ctx, w, h, 0.35, rng)
      },
    }),

  logo_d: () =>
    buildDecal('logo_d', {
      width: 640,
      height: 192,
      bleed: PALETTE.white,
      text: true,
      draw: (ctx, w, h, rng) => {
        drawLogo(
          ctx,
          w,
          h,
          PALETTE.white,
          (c, m, accent) => {
            c.fillRect(-m, -m, m * 0.5, m * 2)
            c.fillRect(m * 0.5, -m, m * 0.5, m * 2)
            c.fillRect(-m, -m * 0.2, m * 2, m * 0.4)
            c.fillStyle = accent
            c.fillRect(-m * 0.32, -m, m * 0.64, m * 0.5)
            c.fillRect(-m * 0.32, m * 0.5, m * 0.64, m * 0.5)
          },
          'HOLMGARD',
          'INTERMODAL  FREIGHT',
          PALETTE.yellow
        )
        distress(ctx, w, h, 0.35, rng)
      },
    }),

  berth4: () =>
    buildDecal('berth4', {
      width: 640,
      height: 224,
      bleed: PALETTE.yellow,
      text: true,
      draw: (ctx, w, h, rng) => {
        ctx.strokeStyle = rgba(PALETTE.yellow)
        ctx.lineWidth = 12
        ctx.strokeRect(14, 14, w - 28, h - 28)
        ctx.globalCompositeOperation = 'destination-out'
        for (const x of [w * 0.25, w * 0.75]) ctx.fillRect(x - 6, 0, 12, h)
        ctx.globalCompositeOperation = 'source-over'
        drawText(ctx, 'BERTH 4', w / 2, h * 0.76, h * 0.66, rgba(PALETTE.yellow), {
          align: 'center',
          weight: 900,
          maxW: w - 80,
        })
        distress(ctx, w, h, 0.55, rng)
      },
    }),

  caution_stripes: () =>
    buildDecal('caution_stripes', {
      width: 512,
      height: 128,
      bleed: PALETTE.black,
      draw: (ctx, w, h, rng) => {
        ctx.fillStyle = rgba(PALETTE.black)
        ctx.fillRect(0, 8, w, h - 16)
        ctx.save()
        ctx.beginPath()
        ctx.rect(0, 8, w, h - 16)
        ctx.clip()
        ctx.fillStyle = rgba(PALETTE.yellow)
        for (let x = -h; x < w + h; x += 64) {
          ctx.beginPath()
          ctx.moveTo(x, h)
          ctx.lineTo(x + 32, h)
          ctx.lineTo(x + 32 + h, 0)
          ctx.lineTo(x + h, 0)
          ctx.closePath()
          ctx.fill()
        }
        ctx.restore()
        distress(ctx, w, h, 0.5, rng)
      },
    }),

  grime_streak: () =>
    buildDecal('grime_streak', {
      width: 128,
      height: 256,
      rough: 0.85,
      bleed: [26, 23, 19],
      draw: (ctx, w, h, rng) => {
        for (let i = 0; i < 46; i++) {
          const x = w * (0.12 + 0.76 * (rng() * 0.5 + rng() * 0.5))
          const len = h * (0.25 + rng() * 0.7)
          const width = 1.5 + rng() * rng() * 12
          const alpha = 0.05 + rng() * 0.16
          const grad = ctx.createLinearGradient(0, 0, 0, len)
          grad.addColorStop(0, `rgba(26,23,19,${alpha})`)
          grad.addColorStop(0.15, `rgba(26,23,19,${alpha * 1.3})`)
          grad.addColorStop(1, 'rgba(26,23,19,0)')
          ctx.fillStyle = grad
          ctx.fillRect(x - width / 2 + (rng() - 0.5) * 2, 0, width, len)
        }
      },
    }),

  rust_run: () =>
    buildDecal('rust_run', {
      width: 128,
      height: 256,
      rough: 0.9,
      bleed: [118, 52, 18],
      draw: (ctx, w, h, rng) => {
        for (let i = 0; i < 40; i++) {
          const x = w * (0.2 + 0.6 * (rng() * 0.5 + rng() * 0.5))
          const len = h * (0.2 + rng() * 0.75)
          const width = 1.2 + rng() * rng() * 9
          const alpha = 0.08 + rng() * 0.22
          const color = rng() < 0.5 ? '118,52,18' : '150,78,26'
          const grad = ctx.createLinearGradient(0, 8, 0, len)
          grad.addColorStop(0, `rgba(${color},${alpha * 1.4})`)
          grad.addColorStop(0.3, `rgba(${color},${alpha})`)
          grad.addColorStop(1, `rgba(${color},0)`)
          ctx.fillStyle = grad
          ctx.fillRect(x - width / 2, 8, width, len)
        }
        for (let i = 0; i < 9; i++) {
          ctx.fillStyle = `rgba(${rng() < 0.5 ? '70,30,14' : '104,44,16'},${0.5 + rng() * 0.4})`
          blobPath(ctx, w * (0.3 + rng() * 0.4), 6 + rng() * 12, 3 + rng() * 8, rng, 0.5, 7)
          ctx.fill()
        }
      },
    }),

  oil_stain: () =>
    buildDecal('oil_stain', {
      width: 256,
      height: 256,
      rough: 0.12,
      bleed: [10, 10, 11],
      draw: (ctx, w, h, rng) => {
        for (let i = 0; i < 26; i++) {
          const angle = rng() * 7
          const dist = Math.pow(rng(), 1.5) * w * 0.26
          const x = w / 2 + Math.cos(angle) * dist
          const y = h / 2 + Math.sin(angle) * dist * 0.8
          const r = w * (0.06 + rng() * 0.16)
          const grad = ctx.createRadialGradient(x, y, r * 0.2, x, y, r)
          grad.addColorStop(0, `rgba(10,10,11,${0.35 + rng() * 0.3})`)
          grad.addColorStop(0.75, 'rgba(12,11,10,0.22)')
          grad.addColorStop(1, 'rgba(12,11,10,0)')
          ctx.fillStyle = grad
          ctx.fillRect(x - r, y - r, r * 2, r * 2)
        }
        for (let i = 0; i < 30; i++) {
          ctx.fillStyle = `rgba(10,10,11,${0.3 + rng() * 0.4})`
          const angle = rng() * 7
          const dist = w * (0.25 + rng() * 0.2)
          ctx.beginPath()
          ctx.arc(w / 2 + Math.cos(angle) * dist, h / 2 + Math.sin(angle) * dist, 1 + rng() * 4, 0, 7)
          ctx.fill()
        }
      },
    }),

  leak_stain: () =>
    buildDecal('leak_stain', {
      width: 192,
      height: 256,
      rough: 0.8,
      bleed: [160, 154, 132],
      draw: (ctx, w, h, rng) => {
        for (let i = 0; i < 18; i++) {
          const x = w * (0.3 + rng() * 0.4)
          const y = h * (0.12 + rng() * 0.2)
          const r = w * (0.1 + rng() * 0.2)
          const grad = ctx.createRadialGradient(x, y, r * 0.5, x, y, r)
          grad.addColorStop(0, 'rgba(150,146,130,0.0)')
          grad.addColorStop(0.8, `rgba(168,162,140,${0.18 + rng() * 0.2})`)
          grad.addColorStop(1, 'rgba(168,162,140,0)')
          ctx.fillStyle = grad
          ctx.fillRect(x - r, y - r, r * 2, r * 2)
        }
        for (let i = 0; i < 22; i++) {
          const x = w * (0.25 + 0.5 * rng())
          const len = h * (0.3 + rng() * 0.6)
          const width = 2 + rng() * 9
          const alpha = 0.08 + rng() * 0.16
          const color = rng() < 0.6 ? '160,154,132' : '60,66,52'
          const grad = ctx.createLinearGradient(0, h * 0.2, 0, h * 0.2 + len)
          grad.addColorStop(0, `rgba(${color},${alpha})`)
          grad.addColorStop(1, `rgba(${color},0)`)
          ctx.fillStyle = grad
          ctx.fillRect(x, h * 0.2, width, len)
        }
      },
    }),

  bullet_metal: () =>
    buildDecal('bullet_metal', {
      width: 128,
      height: 128,
      rough: 0.4,
      metal: 0.8,
      bleed: [96, 52, 40],
      draw: (ctx, _w, _h, rng) => {
        ctx.fillStyle = 'rgba(96,52,40,0.9)'
        blobPath(ctx, 64, 64, 30, rng, 0.4, 11)
        ctx.fill()
        ctx.fillStyle = 'rgba(150,152,156,0.95)'
        blobPath(ctx, 64, 64, 22, rng, 0.3, 12)
        ctx.fill()
        ctx.strokeStyle = 'rgba(205,207,210,0.9)'
        ctx.lineWidth = 1
        for (let i = 0; i < 14; i++) {
          const angle = rng() * 7
          ctx.beginPath()
          ctx.moveTo(64 + Math.cos(angle) * 9, 64 + Math.sin(angle) * 9)
          ctx.lineTo(
            64 + Math.cos(angle) * (16 + rng() * 10),
            64 + Math.sin(angle) * (16 + rng() * 10)
          )
          ctx.stroke()
        }
        const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 12)
        grad.addColorStop(0, 'rgba(4,4,5,1)')
        grad.addColorStop(0.75, 'rgba(10,10,12,1)')
        grad.addColorStop(1, 'rgba(70,72,76,0.9)')
        ctx.fillStyle = grad
        blobPath(ctx, 64, 64, 12, rng, 0.15, 12)
        ctx.fill()
        ctx.strokeStyle = 'rgba(230,232,235,0.85)'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.arc(64, 64, 12.5, 3.6, 5.6)
        ctx.stroke()
      },
    }),

  bullet_concrete: () =>
    buildDecal('bullet_concrete', {
      width: 128,
      height: 128,
      rough: 0.95,
      bleed: [168, 164, 154],
      draw: (ctx, w, h, rng) => {
        const grad = ctx.createRadialGradient(64, 64, 20, 64, 64, 60)
        grad.addColorStop(0, 'rgba(176,172,162,0.5)')
        grad.addColorStop(1, 'rgba(176,172,162,0)')
        ctx.fillStyle = grad
        ctx.fillRect(0, 0, w, h)
        ctx.fillStyle = 'rgba(168,164,154,0.95)'
        blobPath(ctx, 64, 64, 32, rng, 0.35, 13)
        ctx.fill()
        ctx.fillStyle = 'rgba(120,116,108,0.95)'
        blobPath(ctx, 65, 66, 20, rng, 0.35, 11)
        ctx.fill()
        ctx.strokeStyle = 'rgba(40,38,36,0.8)'
        ctx.lineWidth = 1
        for (let i = 0; i < 6; i++) {
          let angle = rng() * 7
          let x = 64 + Math.cos(angle) * 14
          let y = 64 + Math.sin(angle) * 14
          ctx.beginPath()
          ctx.moveTo(x, y)
          for (let j = 0; j < 5; j++) {
            angle += (rng() - 0.5) * 0.9
            x += Math.cos(angle) * 8
            y += Math.sin(angle) * 8
            ctx.lineTo(x, y)
          }
          ctx.stroke()
        }
        const core = ctx.createRadialGradient(64, 64, 1, 64, 64, 11)
        core.addColorStop(0, 'rgba(18,17,16,1)')
        core.addColorStop(1, 'rgba(60,58,54,0.95)')
        ctx.fillStyle = core
        blobPath(ctx, 64, 64, 10, rng, 0.3, 9)
        ctx.fill()
        for (let i = 0; i < 40; i++) {
          ctx.fillStyle = `rgba(${rng() < 0.5 ? '90,86,80' : '190,186,176'},0.8)`
          const angle = rng() * 7
          const dist = 10 + rng() * 24
          ctx.fillRect(
            64 + Math.cos(angle) * dist,
            64 + Math.sin(angle) * dist,
            1 + rng() * 2,
            1 + rng() * 2
          )
        }
      },
    }),

  scorch: () =>
    buildDecal('scorch', {
      width: 256,
      height: 256,
      rough: 0.95,
      bleed: [8, 7, 6],
      draw: (ctx, w, h, rng) => {
        for (let i = 0; i < 40; i++) {
          const angle = rng() * 7
          const dist = Math.pow(rng(), 1.2) * w * 0.3
          const x = w / 2 + Math.cos(angle) * dist
          const y = h / 2 + Math.sin(angle) * dist
          const r = w * (0.07 + rng() * 0.15) * (1.2 - dist / (w * 0.4))
          const grad = ctx.createRadialGradient(x, y, 0, x, y, Math.max(4, r))
          grad.addColorStop(0, `rgba(8,7,6,${0.3 + rng() * 0.3})`)
          grad.addColorStop(1, 'rgba(8,7,6,0)')
          ctx.fillStyle = grad
          ctx.fillRect(0, 0, w, h)
        }
        ctx.strokeStyle = 'rgba(8,7,6,0.25)'
        for (let i = 0; i < 50; i++) {
          const angle = rng() * 7
          const inner = w * 0.1
          const outer = w * (0.25 + rng() * 0.22)
          ctx.lineWidth = 1 + rng() * 3
          ctx.beginPath()
          ctx.moveTo(w / 2 + Math.cos(angle) * inner, h / 2 + Math.sin(angle) * inner)
          ctx.lineTo(w / 2 + Math.cos(angle) * outer, h / 2 + Math.sin(angle) * outer)
          ctx.stroke()
        }
      },
    }),

  crack: () =>
    buildDecal('crack', {
      width: 256,
      height: 256,
      rough: 0.95,
      bleed: [20, 19, 18],
      draw: (ctx, w, h, rng) => {
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        const branch = (
          x: number,
          y: number,
          angle: number,
          length: number,
          width: number,
          depth: number
        ): void => {
          ctx.strokeStyle = `rgba(20,19,18,${0.6 + 0.35 * Math.min(1, width / 2.5)})`
          ctx.lineWidth = width
          ctx.beginPath()
          ctx.moveTo(x, y)
          const steps = Math.floor(length / 9)
          for (let i = 0; i < steps; i++) {
            angle += (rng() - 0.5) * 0.8
            x += Math.cos(angle) * 9
            y += Math.sin(angle) * 9
            ctx.lineTo(x, y)
            if (depth > 0 && rng() < 0.22) {
              ctx.stroke()
              branch(
                x,
                y,
                angle + (rng() < 0.5 ? 1 : -1) * (0.5 + rng() * 0.7),
                length * (0.3 + rng() * 0.3),
                width * 0.6,
                depth - 1
              )
              ctx.strokeStyle = `rgba(20,19,18,${0.6 + 0.35 * Math.min(1, width / 2.5)})`
              ctx.lineWidth = width
              ctx.beginPath()
              ctx.moveTo(x, y)
            }
          }
          ctx.stroke()
        }
        branch(w * 0.5, h * 0.5, rng() * 7, w * 0.42, 2.6, 3)
        branch(w * 0.5, h * 0.5, rng() * 7 + 2, w * 0.4, 2.2, 3)
        branch(w * 0.5, h * 0.5, rng() * 7 + 4, w * 0.36, 1.8, 2)
      },
    }),

  graffiti_tag: () =>
    buildDecal('graffiti_tag', {
      width: 384,
      height: 256,
      rough: 0.6,
      bleed: [206, 214, 208],
      draw: (ctx, w, h, rng) => {
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        const stroke = (pts: Array<[number, number]>, width: number, color: string): void => {
          ctx.strokeStyle = color
          ctx.lineWidth = width
          ctx.beginPath()
          ctx.moveTo(pts[0][0], pts[0][1])
          for (let i = 1; i < pts.length - 1; i += 2) {
            ctx.quadraticCurveTo(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1])
          }
          ctx.stroke()
        }
        const ink = 'rgba(206,214,208,0.92)'
        const letters: Array<Array<[number, number]>> = [
          [
            [40, 60],
            [36, 130],
            [48, 200],
            [70, 150],
            [44, 128],
            [80, 110],
            [104, 70],
          ],
          [
            [104, 70],
            [76, 140],
            [108, 190],
            [150, 200],
            [150, 110],
            [140, 60],
            [112, 84],
          ],
          [
            [168, 196],
            [172, 120],
            [186, 62],
            [200, 110],
            [226, 92],
            [214, 150],
            [236, 196],
          ],
          [
            [250, 76],
            [300, 60],
            [318, 66],
            [282, 110],
            [262, 178],
            [300, 200],
            [334, 176],
          ],
        ]
        for (const pts of letters) {
          stroke(pts, 12, 'rgba(206,214,208,0.25)')
          stroke(pts, 7, ink)
        }
        stroke(
          [
            [30, 222],
            [180, 236],
            [352, 206],
          ],
          5,
          ink
        )
        stroke(
          [
            [330, 40],
            [344, 30],
            [356, 44],
          ],
          5,
          ink
        )
        for (let i = 0; i < 7; i++) {
          const x = 50 + rng() * 290
          const y = 150 + rng() * 50
          const len = 12 + rng() * 46
          const grad = ctx.createLinearGradient(0, y, 0, y + len)
          grad.addColorStop(0, ink)
          grad.addColorStop(1, 'rgba(206,214,208,0)')
          ctx.fillStyle = grad
          ctx.fillRect(x, y, 2 + rng() * 2, len)
        }
        for (let i = 0; i < 260; i++) {
          ctx.fillStyle = `rgba(206,214,208,${rng() * 0.5})`
          ctx.fillRect(30 + rng() * 330, 40 + rng() * 190, 1.2, 1.2)
        }
        distress(ctx, w, h, 0.25, rng)
      },
    }),

  csc_plate: () =>
    buildDecal('csc_plate', {
      width: 288,
      height: 200,
      rough: 0.45,
      metal: 0.75,
      text: true,
      draw: (ctx, w, h, rng) => {
        const grad = ctx.createLinearGradient(0, 0, w, h)
        grad.addColorStop(0, 'rgb(150,152,150)')
        grad.addColorStop(0.5, 'rgb(176,178,176)')
        grad.addColorStop(1, 'rgb(138,140,138)')
        ctx.fillStyle = grad
        ctx.beginPath()
        if (ctx.roundRect) ctx.roundRect(3, 3, w - 6, h - 6, 8)
        else ctx.rect(3, 3, w - 6, h - 6)
        ctx.fill()
        ctx.strokeStyle = 'rgba(40,42,44,0.8)'
        ctx.lineWidth = 2
        ctx.strokeRect(11, 11, w - 22, h - 22)
        for (const [x, y] of [
          [20, 20],
          [w - 20, 20],
          [20, h - 20],
          [w - 20, h - 20],
        ]) {
          ctx.fillStyle = 'rgb(96,98,98)'
          ctx.beginPath()
          ctx.arc(x, y, 5, 0, 7)
          ctx.fill()
          ctx.fillStyle = 'rgba(230,232,232,0.7)'
          ctx.beginPath()
          ctx.arc(x - 1.2, y - 1.2, 2, 0, 7)
          ctx.fill()
        }
        const ink = 'rgba(28,30,32,0.92)'
        drawText(ctx, 'SAFETY APPROVAL PLATE', w / 2, 46, 19, ink, {
          font: 'sans',
          weight: 600,
          align: 'center',
          spacing: 1.5,
          maxW: w - 60,
        })
        const lines = [
          'APPROVAL REF   SL/PA-4207/19',
          'DATE MANUFACTURED   03/2019',
          'IDENT NO   SLTU 402719 6',
          'MAX GROSS   30 480 KG',
          'STACKING LOAD   192 000 KG',
          'RACKING TEST   150 KN',
          'NEXT EXAM   09/2027',
        ]
        lines.forEach((line, i) => {
          drawText(ctx, line, 30, 70 + i * 16.5, 11, ink, {
            font: 'mono',
            weight: 500,
            spacing: 0,
            maxW: w - 60,
          })
          ctx.fillStyle = 'rgba(28,30,32,0.35)'
          ctx.fillRect(30, 73 + i * 16.5, w - 60, 1)
        })
        ctx.fillStyle = 'rgba(60,40,24,0.25)'
        for (let i = 0; i < 30; i++) {
          blobPath(ctx, rng() * w, rng() * h, 2 + rng() * 9, rng, 0.5, 7)
          ctx.fill()
        }
      },
    }),

  numbers_0_9: () =>
    buildDecal('numbers_0_9', {
      width: 640,
      height: 128,
      bleed: PALETTE.white,
      text: true,
      draw: (ctx, w, h, rng) => {
        for (let i = 0; i < 10; i++) {
          drawText(ctx, String(i), i * 64 + 32, h * 0.86, h * 0.92, rgba(PALETTE.white), {
            align: 'center',
            weight: 900,
            maxW: 54,
          })
        }
        distress(ctx, w, h, 0.3, rng)
      },
    }),
}

/** Every decal name, in definition order. */
export const decalNames: string[] = Object.keys(DECAL_BUILDERS)

const cache = new Map<string, DecalTexture>()
const warned = new Set<string>()

/** Resolve (and cache) a named decal. Unknown names fall back to `grime_streak`. */
export function decal(name: string): DecalTexture {
  const key = `d:${name}`
  const cached = cache.get(key)
  if (cached) return cached
  const builder = DECAL_BUILDERS[name]
  if (!builder) {
    if (!warned.has(name)) {
      warned.add(name)
      console.warn(`[materials] unknown decal "${name}"`)
    }
    return decal('grime_streak')
  }
  const result = builder()
  result.name = name
  rebuilders.set(result, () => {
    const fresh = builder()
    fresh.name = name
    return fresh
  })
  cache.set(key, result)
  return result
}

function buildLabel(
  upper: string,
  colorName: string,
  font: 'stencil' | 'sans',
  distressAmount: number,
  key: string
): DecalTexture {
  const height = 128
  const size = 100
  const weight = font === 'sans' ? 600 : 700
  const spacing = size * 0.06
  const advances = LABEL_ADVANCES[font]
  let width = 0
  for (const ch of upper) {
    const code = ch.charCodeAt(0)
    const advance = code >= 32 && code <= 126 ? advances[code - 32] : advances[0] * 1.2
    width += advance + spacing
  }
  width -= spacing
  const scale = Math.min(1, 2000 / (width + 32))
  const canvasW = Math.max(48, Math.ceil((width + 32) * scale))
  const canvasH = Math.ceil(height * scale)
  const color = PALETTE[colorName]
  const result = buildDecal(key, {
    width: canvasW,
    height: canvasH,
    bleed: color,
    rough: 0.65,
    text: true,
    draw: (ctx, w, h, rng) => {
      ctx.save()
      ctx.scale(scale, scale)
      drawText(ctx, upper, 16, height * 0.84, size, rgba(color), {
        font,
        weight,
        spacing,
        fitW: width,
      })
      ctx.restore()
      distress(ctx, w, h, distressAmount, rng)
    },
  })
  result.name = 'label'
  return result
}

/** Draw (and cache) a stencilled text label. */
export function label(text: string, opts: LabelOptions = {}): DecalTexture {
  const upper = String(text === undefined ? '' : text).toUpperCase() || ' '
  const colorName = opts.color && PALETTE[opts.color] ? opts.color : 'white'
  const font: 'stencil' | 'sans' = opts.font === 'sans' ? 'sans' : 'stencil'
  const distressAmount = opts.distress !== undefined ? +opts.distress : 0.35
  const key = `l:${upper}|${colorName}|${font}|${distressAmount}`
  const cached = cache.get(key)
  if (cached) return cached
  const result = buildLabel(upper, colorName, font, distressAmount, key)
  rebuilders.set(result, () => buildLabel(upper, colorName, font, distressAmount, key))
  cache.set(key, result)
  return result
}

function cropNumber(digit: number): DecalTexture {
  const atlas = decal('numbers_0_9')
  const src = decalBitmap(atlas)
  const cellW = Math.floor(src.width / 10)
  const bytes = new Uint8Array(cellW * src.height * 4)
  for (let y = 0; y < src.height; y++) {
    const start = (y * src.width + digit * cellW) * 4
    bytes.set(src.bytes.subarray(start, start + cellW * 4), y * cellW * 4)
  }
  return {
    name: 'number',
    bitmap: { width: cellW, height: src.height, bytes },
    aspect: 0.5,
    rough: 0.7,
    metal: 0,
    opacity: 1,
    doubleSide: false,
    text: true,
    generation: fontGeneration,
  }
}

/** One digit from the `numbers_0_9` atlas, cropped to its 64×128 cell. */
export function number(n: number): DecalTexture {
  const digit = Math.abs(n | 0) % 10
  const key = `n:${digit}`
  const cached = cache.get(key)
  if (cached) return cached
  const result = cropNumber(digit)
  rebuilders.set(result, () => cropNumber(digit))
  cache.set(key, result)
  return result
}

/** Approximate decoded texture bytes, for the `[mats]` stats line. */
export function decalBytes(): number {
  let bytes = 0
  for (const d of cache.values()) bytes += d.bitmap.width * d.bitmap.height * 4 * 1.34
  return bytes
}
