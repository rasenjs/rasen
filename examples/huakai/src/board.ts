/**
 * Board geometry builders — flagstones and brick walls.
 *
 * Both are baked into one merged geometry per level (positions + normals +
 * vertex colours), so the whole board is a single `<mesh>` draw.
 */

import type { Level } from './game'
import { srgbToLinearChannel } from '@rasenjs/gfx'
import { flatShade, mergeGeos, transformGeo, tintGeo, trs, type Geo } from './geo'

/** World position of a cell: the board is centred on the origin. */
export function cellPos(level: Level, cell: number): [number, number] {
  return [cell % level.cols - (level.cols - 1) / 2, Math.floor(cell / level.cols) - (level.rows - 1) / 2]
}

/** Flagstones: one variant per floor cell, rotated and tinted by its neighbours. */
export function buildFloor(level: Level, flagstones: Geo[]): Geo {
  const floorSet = new Set(level.floor)
  const buckets: number[][] = flagstones.map(() => [])
  for (const cell of level.floor) {
    const idx =
      (cell * 13 + Math.floor(cell / level.cols) * 17 + Math.floor(cell / 3)) % flagstones.length
    buckets[idx].push(cell)
  }
  const parts: Geo[] = []
  for (let v = 0; v < flagstones.length; v++) {
    const cells = buckets[v]
    if (!cells.length) continue
    // The original renders the flagstones with flatShading: true — the GLB's
    // smooth normals tilt the top face and darken it.
    const flat = flatShade(flagstones[v])
    for (const cell of cells) {
      const [x, z] = cellPos(level, cell)
      const rot = ((cell * 17) % 4) * (Math.PI / 2)
      const m = trs(x, 0, z, rot, 0.985, 1, 0.985)
      let g = transformGeo(flat, m)
      const missing = [1, -1, level.cols, -level.cols].filter((d) => !floorSet.has(cell + d)).length
      const tint = 1.12 - 0.033 * missing
      g = tintGeo(g, tint, tint * 0.993, tint * 0.99)
      parts.push(g)
    }
  }
  return mergeGeos(parts)
}

// --- brick walls ------------------------------------------------------------

const BRICK_COLORS = ['#b95439', '#c26148', '#ba5036', '#b15038', '#d5704e', '#bb5538', '#cc684a', '#c75f40']

/** Per-chapter material tint the original applies to the brick walls. */
const CHAPTER_TINT = ['#fbf5ec', '#fff8ee', '#f9efdd', '#efe5d5']

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.slice(1)
  // The renderer outputs sRGB, so vertex colours are linear (three.js Color does the same).
  return [
    srgbToLinearChannel(parseInt(h.slice(0, 2), 16) / 255),
    srgbToLinearChannel(parseInt(h.slice(2, 4), 16) / 255),
    srgbToLinearChannel(parseInt(h.slice(4, 6), 16) / 255),
  ]
}

/**
 * Brick walls — a rounded box per brick, merged with vertex colours.
 * Port of the original `U0` builder (same LCG, same brick layout).
 */
export function buildWalls(level: Level): Geo {
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  let seed = 2493
  const rand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const color = [0, 0, 0]
  const tint = hexToRgb(CHAPTER_TINT[level.chapter] ?? CHAPTER_TINT[0])

  const brick = (
    cx: number, cy: number, cz: number,
    w: number, h: number, d: number,
    bevel: number, hex: string, shade: number
  ): void => {
    const base = positions.length / 3
    const hw = w / 2
    const hd = d / 2
    const [r, g, b] = hexToRgb(hex)
    color[0] = r; color[1] = g; color[2] = b
    for (let layer = 0; layer < 3; layer++) {
      const rx = hw - (layer === 2 ? bevel : 0)
      const rz = hd - (layer === 2 ? bevel : 0)
      const s = Math.min(rx * 0.25, rz * 0.25, bevel * (layer === 2 ? 0.63 : 1.35))
      const ring: [number, number][] = [
        [-rx + s, -rz], [rx - s, -rz], [rx, -rz + s], [rx, rz - s],
        [rx - s, rz], [-rx + s, rz], [-rx, rz - s], [-rx, -rz + s],
      ]
      for (const [px, pz] of ring) {
        positions.push(cx + px, cy + [0, h - bevel, h][layer], cz + pz)
        const z = shade * (layer === 0 ? 0.56 : layer === 1 ? 0.89 : 1.03) * (0.92 + rand() * 0.15)
        colors.push(color[0] * z * tint[0], color[1] * z * tint[1], color[2] * z * tint[2])
      }
    }
    for (let i = 0; i < 16; i++) {
      const a = base + i
      const b2 = base + (i % 8 === 7 ? i - 7 : i + 1)
      indices.push(a, a + 8, b2, b2, a + 8, b2 + 8)
    }
    for (let i = 1; i < 7; i++) indices.push(base + 16, base + 17 + i, base + 16 + i)
  }

  for (const cell of level.walls) {
    const [x, z] = cellPos(level, cell)
    const h = (level.goals.includes(cell - level.cols) ? 0.196 : 0.26) + rand() * 0.011
    brick(x, -0.067, z, 0.948, h + 0.046, 0.948, 0.009, '#94664a', 1)
    for (let row = 0; row < 2; row++) {
      const y = (h / 3) * row
      const widths = row ? [0.237, 0.486, 0.237] : [0.485, 0.485]
      let cursor = -0.49
      for (const w of widths) {
        for (const side of [-1, 1]) {
          brick(x + cursor + w / 2, y, z + 0.456 * side, w, h / 3 - 0.007, 0.073, 0.011, BRICK_COLORS[Math.floor(rand() * 8)], 0.9)
          brick(x + 0.456 * side, y, z + (cursor + w / 2) * 0.837, 0.072, h / 3 - 0.007, w * 0.837, 0.011, BRICK_COLORS[Math.floor(rand() * 8)], 0.91)
        }
        cursor += w + 0.01
      }
    }
    for (let row = 0; row < 3; row++) {
      const w = [0.31, 0.32, 0.31][row]
      const zz = z + [-0.333, 0, 0.333][row]
      for (const side of [-1, 1]) {
        brick(x + side * 0.249, (h * 2) / 3, zz, 0.483, h / 3, w, 0.019, BRICK_COLORS[Math.floor(rand() * 8)], 1.09)
      }
    }
  }

  const vertices = new Float32Array(positions)
  const idx = new Uint32Array(indices)
  // Flat-shaded normals: each face is its own triangle, so compute per-face.
  const normals = new Float32Array(vertices.length)
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3
    const e1x = vertices[b] - vertices[a], e1y = vertices[b + 1] - vertices[a + 1], e1z = vertices[b + 2] - vertices[a + 2]
    const e2x = vertices[c] - vertices[a], e2y = vertices[c + 1] - vertices[a + 1], e2z = vertices[c + 2] - vertices[a + 2]
    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x
    const len = Math.hypot(nx, ny, nz) || 1
    for (const v of [a, b, c]) {
      normals[v] += nx / len
      normals[v + 1] += ny / len
      normals[v + 2] += nz / len
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1
    normals[i] /= len
    normals[i + 1] /= len
    normals[i + 2] /= len
  }
  return { vertices, normals, colors: new Float32Array(colors), indices: idx }
}
