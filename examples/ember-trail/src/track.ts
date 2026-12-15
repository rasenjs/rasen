/**
 * Track geometry — the endless bridge.
 *
 * The original builds the world in 24-unit chunks: 48 planks per chunk, a
 * torii gate every chunk, lanterns, maples and rocks along the rails. Each
 * chunk is baked into ONE mesh here (positions + flat normals + vertex
 * colours), which is the Rasen equivalent of the original's InstancedMesh
 * batching: the batch renderer merges the whole chunk into a single draw.
 */

import { Mat4x4f } from '@rasenjs/math'
import type { MeshGeometry } from '@rasenjs/gfx'
import { MeshBuilder, partMatrix, rgb, unitBox, unitCone, unitRock, unitRod } from './geometry'

export const CHUNK_LENGTH = 24
export const PLANKS_PER_CHUNK = 48

/** Centre line of the bridge. */
export function path(s: number): number {
  return 6 * Math.sin(s * 0.061) + 3 * Math.sin(s * 0.096 + 0.6)
}

/** Heading of the bridge at `s` (radians around Y). */
export function yaw(s: number): number {
  return -Math.atan(0.366 * Math.cos(s * 0.061) + 0.288 * Math.cos(s * 0.096 + 0.6))
}

/** Station transform: translate to the centre line, then rotate by the yaw. */
export function stationMatrix(s: number): Mat4x4f {
  return Mat4x4f.translate(path(s), 0, -s).multiply(Mat4x4f.rotateY(yaw(s)))
}

/** Deterministic LCG, identical to the original's `rand()`. */
export class Rng {
  private seed: number
  constructor(seed: number) {
    this.seed = seed
  }
  next(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed / 4294967296
  }
  /** Current state — lets a caller snapshot the sequence (the original's
   *  `trackSeed`) and replay it on retry. */
  get state(): number {
    return this.seed
  }
}

const INK = 0x251a32
const RED = 0xc72c17
const GOLD = 0xffa52e

const PLANK_COLORS = [0xaf6350, 0xc67b57, 0xbe7056, 0xa9604c]
const FOLIAGE_COLORS = [0xdd251c, 0xf75612, 0xab1230, 0xff9115]

function lantern(wood: MeshBuilder, detail: MeshBuilder, station: Mat4x4f, x: number): void {
  const at = (b: MeshBuilder, px: number, py: number, pz: number, w: number, h: number, d: number, geo = unitBox, rx = 0, ry = 0, rz = 0, color = INK) =>
    b.add(geo, station.multiply(partMatrix(px, py, pz, w, h, d, rx, ry, rz)), rgb(color))

  at(wood, x, 0.7, 0, 0.21, 1.4, 0.21, unitRod)
  for (const y of [1, 1.7]) at(wood, x, y, 0, 0.57, 0.1, 0.57)
  // The paper light is emissive — it must not pick up the wood grain.
  at(detail, x, 1.35, 0, 0.44, 0.63, 0.44, unitBox, 0, 0, 0, 0xffdf78)
  at(wood, x, 1.87, 0, 0.52, 0.32, 0.52, unitCone)
  for (const k of [-1, 1]) at(wood, x + k * 0.2, 1.35, 0.22, 0.04, 0.63, 0.05, unitBox, 0, 0, 0, RED)
}

function maple(b: MeshBuilder, station: Mat4x4f, x: number, rng: Rng): void {
  const tree = station.multiply(Mat4x4f.translate(x, -2, 0))
  const h = 4 + rng.next() * 5
  const at = (px: number, py: number, pz: number, w: number, hh: number, d: number, geo = unitBox, rx = 0, ry = 0, rz = 0, color = INK) =>
    b.add(geo, tree.multiply(partMatrix(px, py, pz, w, hh, d, rx, ry, rz)), rgb(color))

  at(0, h / 2, 0, 0.43, h, 0.45, unitRod, 0, 0, 0.14, 0x432238)
  for (let j = 0; j < 7; j++) {
    const a = j * 2.4
    const r = j ? 1.6 + rng.next() * 1.9 : 0
    at(-0.65 + Math.sin(a) * r / 2, h - 1.3, Math.cos(a) * r / 2, 0.2, 3.7, 0.2, unitRod, Math.cos(a) * 0.85, 0, -Math.sin(a) * 0.86, 0x452036)
    const color = FOLIAGE_COLORS[Math.floor(rng.next() * 4)]
    at(-0.6 + Math.sin(a) * r, h + rng.next() * 2 - r * 0.38, Math.cos(a) * r, 2 + rng.next(), 1 + rng.next(), 2.4, unitRock, rng.next() * 0.4, a, 0, color)
  }
}

function gate(b: MeshBuilder, station: Mat4x4f): void {
  const at = (px: number, py: number, pz: number, w: number, h: number, d: number, geo = unitBox, rx = 0, ry = 0, rz = 0, color = INK) =>
    b.add(geo, station.multiply(partMatrix(px, py, pz, w, h, d, rx, ry, rz)), rgb(color))

  for (const side of [-1, 1]) {
    const x = side * 3.64
    at(x, 3, 0, 0.245, 6, 0.245, unitRod, 0, 0, 0, RED)
    at(x, 0.47, 0, 0.29, 0.94, 0.29, unitRod)
    at(x, 1, 0, 0.266, 0.09, 0.266, unitRod, 0, 0, 0, GOLD)
    at(x, 5.8, 0, 0.42, 0.24, 0.42, unitRod)
  }
  at(0, 5.1, 0, 9.3, 0.29, 0.3, unitBox, 0, 0, 0, RED)
  at(0, 5.92, 0, 10, 0.36, 0.55, unitBox, 0, 0, 0, RED)
  at(0, 6.24, 0, 9.8, 0.34, 0.88)
  for (const k of [-1, 1]) at(k * 5.1, 6.34, 0, 1.3, 0.34, 0.88, unitBox, 0, 0, k * 0.18)
  at(0, 5.35, 0.22, 0.95, 1.29, 0.12, unitBox, 0, 0, 0, GOLD)
  at(0, 5.35, 0.31, 0.84, 1.16, 0.1)
  at(0, 5.35, 0.39, 0.38, 0.38, 0.05, unitBox, 0, 0, 0.785, GOLD)
}

/** Plank indices that carry a lantern (see `buildChunk`). */
export const LANTERN_ROWS = [4, 20, 36]

/** World position of the lantern on plank `i`, side `k`, in chunk `n`. */
export function lanternWorld(n: number, i: number, k: number): { x: number; y: number; z: number } {
  const s = n * CHUNK_LENGTH + i * 0.5
  const a = yaw(s)
  const lx = 3.41 * k
  return { x: path(s) + lx * Math.cos(a), y: 1.35, z: -s - lx * Math.sin(a) }
}

/**
 * Bake one 24-unit chunk into TWO meshes.
 *
 * `wood` carries the deck, the rails and the torii — everything that should
 * show grain — and is drawn with the procedural wood texture multiplied by its
 * vertex colours. `detail` carries the emissive lantern paper, the rocks, the
 * maples and the petals, which must stay flat so the grain does not smear
 * across them.
 */
export function buildChunk(
  n: number,
  rng: Rng,
): { wood: MeshGeometry & { vertexColors: Float32Array }; detail: MeshGeometry & { vertexColors: Float32Array } } {
  const wood = new MeshBuilder()
  const detail = new MeshBuilder()

  for (let i = 0; i < PLANKS_PER_CHUNK; i++) {
    const s = n * CHUNK_LENGTH + i * 0.5
    const station = stationMatrix(s)
    const thick = 0.5 / Math.cos(yaw(s))
    const at = (b: MeshBuilder, px: number, py: number, pz: number, w: number, h: number, d: number, geo = unitBox, rx = 0, ry = 0, rz = 0, color = INK) =>
      b.add(geo, station.multiply(partMatrix(px, py, pz, w, h, d, rx, ry, rz)), rgb(color))

    at(wood, 0, -0.13 + (i % 2) * 0.003, 0, 7.45, 0.26, thick - 0.013, unitBox, 0, 0, 0, PLANK_COLORS[i % 4])
    at(wood, 0, -0.27, 0, 7.44, 0.18, thick + 0.12, unitBox, 0, 0, 0, 0x562f36)

    for (const k of [-1, 1]) {
      at(wood, 3.5 * k, 0.06, 0, 0.28, 0.15, thick + 0.11, unitBox, 0, 0, 0, 0x733839)
      if (i % 4 === 0) {
        at(wood, 3.66 * k, 0.38, 0, 0.22, 0.99, 0.22, unitBox, 0, 0, 0, 0x582532)
        at(wood, 3.66 * k, 0.91, 0, 0.26, 0.075, 0.26, unitBox, 0, 0, 0, 0xe7842a)
        at(wood, 3.66 * k, 0.66, 0, 0.14, 0.15, thick * 4 + 0.41, unitBox, 0, 0, 0, RED)
      }
      if (i % 16 === 4) lantern(wood, detail, station, 3.41 * k)
      if (i % 12 === 0) {
        const x = k * (7 + rng.next() * 6)
        at(detail, x, -6, 0, 4, 5 + rng.next() * 3, 5, unitRock, 0, 0, 0, 0x51304c)
        if (rng.next() < 0.74) maple(detail, station, x, rng)
      }
    }

    if (i % 2 === 0) {
      at(detail, rng.next() * 6 - 3, 0.022, 0, 0.12, 0.025, 0.22, unitRock, 0, rng.next() * 6, 0, 0xff9229)
    }
  }

  gate(wood, stationMatrix(n * CHUNK_LENGTH + 13))
  return { wood: wood.build(), detail: detail.build() }
}

/**
 * The distant mountain ring — unlit silhouettes that follow the camera.
 *
 * The original swaps the batch material for `MeshBasicMaterial({ color:
 * 0xffcfca, fog: false })`, so the instance colours are multiplied by that
 * pale tint and nothing else touches them. Baking the tint into the vertex
 * colours and drawing the mesh `unlit` reproduces it exactly.
 */
const MOUNTAIN_TINT = 0xffcfca

export function buildMountains(rng: Rng): MeshGeometry & { vertexColors: Float32Array } {
  const b = new MeshBuilder()
  const tint = rgb(MOUNTAIN_TINT)
  for (let i = 0; i < 70; i++) {
    const a = i * 2.4
    const r = 65 + rng.next() * 40
    const h = 12 + rng.next() * 22
    const w = 12 + rng.next() * 15
    const base = rgb(i % 2 ? 0x915376 : 0x653f68)
    b.add(
      unitRock,
      partMatrix(Math.sin(a) * r, -16, Math.cos(a) * r, w, h, 18, 0, a, 0.18),
      [base[0] * tint[0], base[1] * tint[1], base[2] * tint[2]],
    )
  }
  return b.build()
}
