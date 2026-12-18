/**
 * Procedural ground textures — the original's `src/world/ground/geometry.js`.
 *
 * Builds the unique large-scale mask (puddle height, dampness, oil, wear), the
 * tiling detail + detail-normal maps, and the painted-markings canvas. All
 * textures are CPU-generated once and uploaded as raw RGBA8 bitmaps.
 */

import type { TextureOptions } from '@rasenjs/gfx'
import type { MeshGeometry } from '../tools/geometry.ts'

/** World-space rectangle covered by the puddle/dampness mask. */
export const MASK_RECT = { x0: -44, z0: -40, size: 80 } as const

/** World-space rectangle covered by the painted-markings canvas. */
export const MARK_RECT = { x0: -40, z0: -30, w: 70, h: 60 } as const

const MASK_BASE = 0.385

/** Puddle basins: x, z, radius x, radius z, depth. */
const PUDDLE_SPOTS: ReadonlyArray<readonly [number, number, number, number, number]> = [
  [-30.5, 6.6, 2.6, 1.7, 0.24],
  [-19.5, 5.2, 7.5, 1.5, 0.27],
  [-11.5, 7, 5, 1.2, 0.24],
  [-7.6, 5.6, 2.3, 1.7, 0.2],
  [5.6, 4.7, 3.3, 1.35, 0.26],
  [13, 6.6, 2.6, 1.2, 0.2],
  [-13, -1.3, 4.6, 1.5, 0.2],
  [1, -1.6, 3.4, 1.4, 0.18],
  [12.5, -1.4, 2.4, 1.3, 0.18],
  [-3.5, -8.2, 4.4, 1.6, 0.2],
  [-20, -8.6, 3.6, 1.6, 0.18],
  [14.6, -19.5, 2, 3.6, 0.2],
  [23.5, 6.9, 3.2, 2, 0.22],
  [23.2, -7.6, 3.4, 1.8, 0.2],
  [20.8, 1.5, 1.4, 3.6, 0.16],
  [23.5, 22.5, 3, 2, 0.2],
  [24, -25, 2.8, 2.6, 0.2],
  [-1, 16.5, 7, 1.7, 0.2],
  [11.5, 16.9, 3.6, 1.4, 0.18],
  [-17, 15.8, 3.2, 1.5, 0.18],
  [8.6, 12.3, 1.5, 3.4, 0.17],
  [-7.8, 19.5, 1.7, 3.6, 0.17],
  [-8, 25.8, 6, 1.3, 0.18],
  [9, 25.9, 4, 1.2, 0.18],
  [-32, -4, 2.6, 3.4, 0.18],
  [-31, 18, 3, 4, 0.18],
]

const SPOT_SCALE = 1
const SPOT_EXTRA = 0.02

/** Integer hash of a 2D lattice cell + seed, mapped to [0, 1). */
function hash1(x: number, y: number, seed: number): number {
  let n =
    Math.imul(x | 0, 374761393) ^
    Math.imul(y | 0, 668265263) ^
    Math.imul(seed | 0, 1274126177)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

/** Bilinear value noise with smoothstep interpolation; `period` wraps the lattice. */
function valueNoise(x: number, y: number, seed: number, period = 0): number {
  const latticeX = Math.floor(x)
  const latticeY = Math.floor(y)
  const fracX = x - latticeX
  const fracY = y - latticeY
  const smoothX = fracX * fracX * (3 - 2 * fracX)
  const smoothY = fracY * fracY * (3 - 2 * fracY)
  let x0 = latticeX
  let x1 = latticeX + 1
  let y0 = latticeY
  let y1 = latticeY + 1
  if (period) {
    x0 = ((x0 % period) + period) % period
    x1 = ((x1 % period) + period) % period
    y0 = ((y0 % period) + period) % period
    y1 = ((y1 % period) + period) % period
  }
  const value00 = hash1(x0, y0, seed)
  const value10 = hash1(x1, y0, seed)
  const value01 = hash1(x0, y1, seed)
  const value11 = hash1(x1, y1, seed)
  return (
    value00 +
    (value10 - value00) * smoothX +
    (value01 - value00) * smoothY +
    (value00 - value10 - value01 + value11) * smoothX * smoothY
  )
}

/** Fractal Brownian motion: `octaves` layers of value noise, halving amplitude each layer. */
function fbm(x: number, y: number, seed: number, octaves = 4, period = 0): number {
  let sum = 0
  let amplitude = 0.5
  let norm = 0
  let sampleX = x
  let sampleY = y
  let samplePeriod = period
  for (let octave = 0; octave < octaves; octave++) {
    sum += amplitude * valueNoise(sampleX, sampleY, seed + octave * 17, samplePeriod)
    norm += amplitude
    sampleX *= 2
    sampleY *= 2
    samplePeriod *= 2
    amplitude *= 0.5
  }
  return sum / norm
}

const saturate = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = saturate((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/** Puddle height field at a world position (the original's `SR`). */
function puddleHeight(x: number, z: number): number {
  // Broad fbm basin + finer ripple detail around the mid-point height.
  let t =
    0.5 +
    (fbm(x / 8.5, z / 8.5, 11, 4) - 0.47) * 0.3 +
    (fbm(x / 2.4, z / 2.4, 23, 3) - 0.5) * 0.14
  // Carve elliptical basins for the hand-placed PUDDLE_SPOTS.
  for (const spot of PUDDLE_SPOTS) {
    const offsetX = (x - spot[0]) / (spot[2] * SPOT_SCALE)
    const offsetZ = (z - spot[1]) / (spot[3] * SPOT_SCALE)
    const distSq = offsetX * offsetX + offsetZ * offsetZ
    if (distSq < 9) t -= (spot[4] + SPOT_EXTRA) * Math.exp(-distSq * distSq)
  }
  // Longitudinal drainage channels / tyre ruts across the apron.
  if (x > -37 && x < 29) {
    const noise = 0.5 + 0.5 * valueNoise(x / 6, 3.1, 5)
    // Gaussian bands centred on z = 4.9, 7.1 (pairs) and 15.4, 17.2 (pairs).
    const bandA = (z - 4.9) / 0.5
    const bandB = (z - 7.1) / 0.5
    const bandC = (z - 15.4) / 0.5
    const bandD = (z - 17.2) / 0.5
    const maskNoise = fbm(x / 9, 7.7, 19, 2)
    const channelMask =
      smooth(0.14, 0.34, maskNoise) * smooth(-27, -24, x) * (1 - smooth(14, 17, x))
    t -=
      0.22 *
        (0.55 + 0.45 * noise) *
        channelMask *
        (Math.exp(-bandA * bandA) + Math.exp(-bandB * bandB)) +
      0.09 *
        noise *
        (1 - smooth(0.3, 0.6, maskNoise)) *
        (Math.exp(-bandC * bandC) + Math.exp(-bandD * bandD))
  }
  // Raise a dry lip near the quay edge (x >= 28.6).
  return t + 0.25 * smooth(28.6, 29.8, x)
}

/** Generate the RGBA8 mask: R puddle height, G dampness, B oil, A wear. */
export function generateMask(size: number): Uint8Array {
  const bytes = new Uint8Array(size * size * 4)
  const { x0, z0, size: span } = MASK_RECT
  const step = span / size
  for (let row = 0; row < size; row++) {
    const z = z0 + (row + 0.5) * step
    for (let col = 0; col < size; col++) {
      const x = x0 + (col + 0.5) * step
      const offset = (row * size + col) * 4
      const height = puddleHeight(x, z)
      bytes[offset] = Math.round(saturate(0.5 + (height - MASK_BASE) * 2.5) * 255)
      bytes[offset + 1] = Math.round(
        saturate(0.5 + (fbm(x / 5.5, z / 5.5, 41, 3) - 0.5) * 1.5 + (0.5 - height) * 0.9) * 255
      )
      // Oil: patchy thin-film noise with its own slow mask.
      const oil =
        smooth(0.6, 0.78, fbm(x / 1.4, z / 1.4, 77, 4)) *
        smooth(0.47, 0.62, fbm(x / 9, z / 9, 91, 2))
      bytes[offset + 2] = Math.round(saturate(oil) * 255)
      bytes[offset + 3] = Math.round(
        saturate(fbm(x / 22, z / 0.9, 57, 3) * 0.6 + fbm(x / 13, z / 13, 63, 3) * 0.4) * 255
      )
    }
  }
  return bytes
}

/** Bilinear sample of the mask bytes at a world position (the original's `U1`). */
export function sampleMask(
  bytes: Uint8Array,
  size: number,
  x: number,
  z: number,
  channel: number
): number {
  let texelX = ((x - MASK_RECT.x0) / MASK_RECT.size) * size - 0.5
  let texelZ = ((z - MASK_RECT.z0) / MASK_RECT.size) * size - 0.5
  texelX = texelX < 0 ? 0 : texelX > size - 1.001 ? size - 1.001 : texelX
  texelZ = texelZ < 0 ? 0 : texelZ > size - 1.001 ? size - 1.001 : texelZ
  const x0 = texelX | 0
  const z0 = texelZ | 0
  const fracX = texelX - x0
  const fracZ = texelZ - z0
  const index00 = (z0 * size + x0) * 4 + channel
  const index10 = index00 + 4
  const index01 = index00 + size * 4
  const index11 = index01 + 4
  return (
    ((bytes[index00] * (1 - fracX) + bytes[index10] * fracX) * (1 - fracZ) +
      (bytes[index01] * (1 - fracX) + bytes[index11] * fracX) * fracZ) /
    255
  )
}

/**
 * Generate the tiling detail map and its derived normal map (the original's `Cb`).
 *
 * `detail` channels: R fine height, G medium noise, B ridged crags, A micro
 * grain. `normal` stores two slope channels in R/G (0.5 = flat).
 */
export function generateDetail(size: number): { detail: Uint8Array; normal: Uint8Array } {
  const detail = new Uint8Array(size * size * 4)
  const normal = new Uint8Array(size * size * 4)
  const height = new Float32Array(size * size)
  const smoothHeight = new Float32Array(size * size)
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const u = col / size
      const v = row / size
      const index = row * size + col
      const fineHeight =
        fbm(u * 96, v * 96, 3, 2, 96) * 0.6 + fbm(u * 40, v * 40, 9, 2, 40) * 0.4
      const medium = fbm(u * 6, v * 6, 21, 4, 6)
      // Domain warp offsets (two noise fields at a coarser tiling).
      const warpU = (fbm(u * 8, v * 8, 31, 2, 8) - 0.5) * 0.25
      const warpV = (fbm(u * 8, v * 8, 37, 2, 8) - 0.5) * 0.25
      const ridged = 1 - Math.abs(2 * fbm((u + warpU) * 5, (v + warpV) * 5, 43, 3, 5) - 1)
      const grain = fbm(u * 28, v * 28, 51, 3, 28)
      detail[index * 4] = Math.round(saturate(fineHeight) * 255)
      detail[index * 4 + 1] = Math.round(saturate(medium) * 255)
      detail[index * 4 + 2] = Math.round(saturate(ridged) * 255)
      detail[index * 4 + 3] = Math.round(saturate(grain) * 255)
      height[index] = fineHeight
      smoothHeight[index] = fbm(u * 9, v * 9, 71, 4, 9)
    }
  }
  const wrap = (v: number): number => (v + size) % size
  // Central differences on the wrapped height fields -> normal-map slopes.
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const index = row * size + col
      const slopeX = (height[row * size + wrap(col + 1)] - height[row * size + wrap(col - 1)]) * 2.2
      const slopeY = (height[wrap(row + 1) * size + col] - height[wrap(row - 1) * size + col]) * 2.2
      const smoothX = (smoothHeight[row * size + wrap(col + 2)] - smoothHeight[row * size + wrap(col - 2)]) * 9
      const smoothY = (smoothHeight[wrap(row + 2) * size + col] - smoothHeight[wrap(row - 2) * size + col]) * 9
      normal[index * 4] = Math.round(saturate(0.5 - slopeX) * 255)
      normal[index * 4 + 1] = Math.round(saturate(0.5 - slopeY) * 255)
      normal[index * 4 + 2] = Math.round(saturate(0.5 - smoothX) * 255)
      normal[index * 4 + 3] = Math.round(saturate(0.5 - smoothY) * 255)
    }
  }
  return { detail, normal }
}

/** Repeat + trilinear sampling for the tiling detail maps. */
export const REPEAT_TEXTURE_OPTIONS: TextureOptions = {
  wrapS: 0x2901, // REPEAT
  wrapT: 0x2901,
  minFilter: 0x2703, // LINEAR_MIPMAP_LINEAR
  magFilter: 0x2601, // LINEAR
}

/** Clamp + trilinear sampling for the mask and markings maps. */
export const CLAMP_TEXTURE_OPTIONS: TextureOptions = {
  wrapS: 0x812f, // CLAMP_TO_EDGE
  wrapT: 0x812f,
  minFilter: 0x2703,
  magFilter: 0x2601,
}

/**
 * Draw the painted markings canvas (the original's `Pb`).
 *
 * Red channel = yellow paint, green = white paint, blue = wear / tyre rubber.
 * The canvas is drawn in world metres via the 2D transform, so the shader can
 * sample it with `(world - MARK_RECT.xy) / MARK_RECT.zw`.
 */
export function drawMarksCanvas(size: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, size, size)
  const sx = size / MARK_RECT.w
  const sz = size / MARK_RECT.h
  ctx.setTransform(sx, 0, 0, sz, -MARK_RECT.x0 * sx, -MARK_RECT.z0 * sz)
  ctx.globalCompositeOperation = 'lighter'

  const red = '#ff0000'
  const green = '#00ff00'
  const font =
    '"Big Shoulders Display", "Barlow Condensed", Impact, "Arial Narrow", sans-serif'
  let seed = 90210
  const rand = (): number => {
    seed |= 0
    seed = (seed + 1831565813) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  const line = (
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    width: number,
    color: string,
    dash?: number[]
  ): void => {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.lineCap = 'butt'
    ctx.setLineDash(dash || [])
    ctx.beginPath()
    ctx.moveTo(x0, z0)
    ctx.lineTo(x1, z1)
    ctx.stroke()
    ctx.setLineDash([])
  }
  const rect = (
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    width: number,
    color: string
  ): void => {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.setLineDash([])
    ctx.strokeRect(x0, z0, x1 - x0, z1 - z0)
  }
  const fill = (x0: number, z0: number, x1: number, z1: number, color: string): void => {
    ctx.fillStyle = color
    ctx.fillRect(x0, z0, x1 - x0, z1 - z0)
  }
  const text = (
    str: string,
    x: number,
    z: number,
    scale: number,
    rotation: number,
    color: string
  ): void => {
    ctx.save()
    ctx.translate(x, z)
    ctx.rotate(rotation)
    ctx.scale(scale / 100, scale / 100)
    ctx.font = `900 100px ${font}`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = color
    let cursor = -ctx.measureText(str).width / 2
    ctx.fillText(str, cursor, 0)
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = '#000'
    for (const ch of str) {
      const charWidth = ctx.measureText(ch).width
      if (' I1'.includes(ch)) ctx.fillRect(cursor + charWidth * 0.36, -60, 4.5, 120)
      cursor += charWidth
    }
    ctx.globalCompositeOperation = 'lighter'
    ctx.restore()
  }
  const hatch = (
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    color: string,
    spacing = 1.1,
    width = 0.14
  ): void => {
    ctx.save()
    ctx.beginPath()
    ctx.rect(x0, z0, x1 - x0, z1 - z0)
    ctx.clip()
    const span = x1 - x0 + (z1 - z0)
    for (let offset = 0; offset < span; offset += spacing) {
      line(x0 + offset, z0, x0 + offset - (z1 - z0), z1, width, color)
    }
    ctx.restore()
    rect(x0, z0, x1, z1, 0.15, color)
  }
  const arrow = (x: number, z: number, scale: number, color: string): void => {
    ctx.save()
    ctx.translate(x, z)
    ctx.scale(scale, 1)
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(-1.6, -0.14)
    ctx.lineTo(0.5, -0.14)
    ctx.lineTo(0.5, -0.5)
    ctx.lineTo(1.7, 0)
    ctx.lineTo(0.5, 0.5)
    ctx.lineTo(0.5, 0.14)
    ctx.lineTo(-1.6, 0.14)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  line(-25.6, 3.6, 16.2, 3.6, 0.15, red)
  line(-25.6, 8.4, -5.6, 8.4, 0.15, red)
  line(10.4, 8.4, 16.2, 8.4, 0.15, red)
  line(-24, 6, -3, 6, 0.12, green, [3, 4.5])
  line(6, 6, 15.5, 6, 0.12, green, [3, 4.5])
  line(-23, 14, 16.2, 14, 0.15, red)
  line(-23, 18.6, 16.2, 18.6, 0.15, red)
  line(-23, 16.3, 15.5, 16.3, 0.1, green, [2, 6])
  line(-23, -3.6, 16.2, -3.6, 0.12, red)
  line(-23, 0.56, 16.2, 0.56, 0.12, red)
  line(-23, 24.2, 16.2, 24.2, 0.12, red)
  line(-37.5, 2.6, -26.4, 2.6, 0.15, green)
  line(-37.5, 9.2, -26.4, 9.2, 0.15, green)
  arrow(-14, 4.7, 1, green)
  arrow(13, 7.3, -1, green)
  arrow(-16, 15.2, 1, green)
  arrow(2, 17.5, -1, green)
  fill(-26.2, 3.6, -25.75, 8.4, green)
  for (let z = 2.75; z < 9; z += 1) fill(-31.2, z, -28.2, z + 0.5, green)
  text('SLOW', -21.4, 6, 1.7, Math.PI / 2, green)
  text('10', -19, 6, 1.8, Math.PI / 2, green)
  ctx.strokeStyle = green
  ctx.lineWidth = 0.14
  ctx.beginPath()
  ctx.ellipse(-19, 6, 1.35, 1.8, 0, 0, Math.PI * 2)
  ctx.stroke()
  line(-30.4, 2.6, -30.4, -10.2, 0.12, green)
  line(-29, 2.6, -29, -8.8, 0.12, green)
  line(-30.4, -10.2, -7, -10.2, 0.12, green)
  line(-29, -8.8, -7, -8.8, 0.12, green)
  for (let x = -28; x < -7.5; x += 2.2) line(x, -10.2, x + 0.9, -8.8, 0.1, green)
  for (let z = -7.5; z < 2; z += 2.2) line(-30.4, z, -29, z + 0.9, 0.1, green)

  const bays: ReadonlyArray<readonly [number, number]> = [
    [-22.5, -10.3],
    [-5.3, 6.9],
    [10.5, 16.6],
  ]
  const bayRow = (
    x0: number,
    x1: number,
    label: string,
    z: number,
    rotation: number,
    skipMiddle: boolean
  ): void => {
    bays.forEach((bay, index) => {
      if (skipMiddle && index === 1) return
      const cols = index === 2 ? 1 : 2
      const rows = x1 - x0 > 4 ? 2 : 1
      for (let col = 0; col < cols; col++) {
        for (let row = 0; row < rows; row++) {
          const bx0 = bay[0] + ((bay[1] - bay[0]) * col) / cols
          const bx1 = bay[0] + ((bay[1] - bay[0]) * (col + 1)) / cols
          const bz0 = x0 + ((x1 - x0) * row) / rows
          const bz1 = x0 + ((x1 - x0) * (row + 1)) / rows
          rect(bx0 - 0.12, bz0 - 0.12, bx1 + 0.12, bz1 + 0.12, 0.1, green)
        }
      }
      text(label + (index + 1), (bay[0] + bay[1]) / 2, z, 0.85, rotation, red)
    })
  }
  bayRow(-6.34, -3.9, 'D0', -2.9, Math.PI, false)
  bayRow(0.86, 3.3, 'C0', -0.15, 0, false)
  bayRow(8.7, 13.64, 'B0', 14.75, Math.PI, true)
  bayRow(18.9, 23.84, 'A0', 17.85, 0, false)

  for (const bayX of [-10.3, -5.3, 6.9, 10.5]) {
    // Offset dashed guide lines slightly to either side of the bay edges.
    const offset = bayX === -10.3 || bayX === 6.9 ? 0.35 : -0.35
    line(bayX + offset, -6.3, bayX + offset, 23.8, 0.1, red, [1.5, 1.5])
  }
  hatch(-6.6, -10.9, -0.4, -8.9, red, 0.9, 0.12)
  hatch(12.2, -22.6, 16.2, -16.4, red)
  hatch(-0.9, 5.4, 3.9, 9.9, red, 0.95, 0.13)
  text('KEEP CLEAR', 1.5, 10.6, 0.62, 0, red)
  hatch(19.8, -4.2, 27.2, 4.2, red, 1.2, 0.16)
  text('KEEP CLEAR', 17.4, -19.5, 0.8, Math.PI / 2, red)
  line(16.9, -29.5, 16.9, 27.5, 0.15, red)
  line(17.7, -29.5, 17.7, 27.5, 0.1, red, [1, 1])
  line(19.3, -29.5, 19.3, 27.5, 0.1, red, [1, 1])
  line(27.7, -29.5, 27.7, 27.5, 0.1, red, [1, 1])
  text('BERTH 4', 23.5, 21.6, 1.9, 0, green)
  text('BERTH 4', 23.5, -7.7, 1.7, Math.PI, green)
  for (let z = -27; z < 27; z += 9) {
    text(String(400 + Math.round((z + 27) / 9) * 5), 26.9, z + 2, 0.5, Math.PI / 2, green)
  }

  ctx.lineCap = 'round'
  const tyre = (
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    bend: number,
    alpha: number
  ): void => {
    for (const zOff of [-0.95, 0.95]) {
      for (const hOff of [-0.16, 0.16]) {
        ctx.strokeStyle = `rgba(0,0,255,${alpha})`
        ctx.lineWidth = 0.26
        ctx.beginPath()
        ctx.moveTo(x0, z0 + zOff + hOff)
        ctx.quadraticCurveTo(
          (x0 + x1) / 2,
          (z0 + z1) / 2 + bend + zOff + hOff,
          x1,
          z1 + zOff + hOff
        )
        ctx.stroke()
      }
    }
  }
  for (let stroke = 0; stroke < 46; stroke++) {
    const zBase = rand() < 0.68 ? 6 : 16.3
    const z0 = zBase + (rand() - 0.5) * 2.6
    const x0 = -36 + rand() * 40
    const len = 8 + rand() * 26
    tyre(
      x0,
      z0,
      Math.min(x0 + len, 28),
      z0 + (rand() - 0.5) * 1.6,
      (rand() - 0.5) * 1.4,
      0.1 + rand() * 0.22
    )
  }
  for (let stroke = 0; stroke < 12; stroke++) {
    const zBase = rand() < 0.5 ? 6 : 16.3
    const dir = rand() < 0.5 ? -1 : 1
    const alpha = 0.12 + rand() * 0.2
    ctx.strokeStyle = `rgba(0,0,255,${alpha})`
    ctx.lineWidth = 0.3
    ctx.beginPath()
    const mx = 10 + rand() * 4
    const mz = zBase + (rand() - 0.5) * 2
    const cx = 21 + rand() * 3
    const ex = 22 + rand() * 4
    const ez = zBase + dir * (8 + rand() * 10)
    ctx.moveTo(mx, mz)
    ctx.quadraticCurveTo(cx, zBase, ex, ez)
    ctx.stroke()
  }
  for (let scratch = 0; scratch < 60; scratch++) {
    const x0 = -34 + rand() * 62
    const z0 = -8 + rand() * 34
    const len = 0.6 + rand() * 2.5
    const angle = (rand() - 0.5) * 0.5
    ctx.strokeStyle = `rgba(0,0,255,${0.15 + rand() * 0.3})`
    ctx.lineWidth = 0.12 + rand() * 0.2
    ctx.beginPath()
    ctx.moveTo(x0, z0)
    ctx.lineTo(x0 + Math.cos(angle) * len, z0 + Math.sin(angle) * len)
    ctx.stroke()
  }
  return canvas
}

/** A vertical quad in the XY plane, normal +Z (used for the quay skirt). */
export function planeXYGeometry(width: number, height: number): MeshGeometry {
  const hw = width / 2
  const hh = height / 2
  return {
    vertices: new Float32Array([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uv: new Float32Array([-hw, -hh, hw, -hh, hw, hh, -hw, hh]),
    indices: [0, 1, 2, 0, 2, 3],
  }
}
