/**
 * Ember Trail — simulation state.
 *
 * The original keeps the run in a handful of module-level variables and a
 * `hazards` array. The same state lives here as Rasen refs: the simulation
 * writes them, the scene reads them, and the reactive graph does the rest.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import type { MeshGeometry } from '@rasenjs/gfx'
import { buildChunk, buildMountains, CHUNK_LENGTH, path, Rng, yaw } from './track'

export type BakedGeometry = MeshGeometry & { vertexColors: Float32Array }

export interface ChunkSlot {
  /** Chunk index — a ref so the lantern glows follow a recycled slot. */
  n: SignalRef<number>
  /** Deck, rails and torii — drawn with the wood grain. */
  wood: SignalRef<BakedGeometry>
  /** Lantern paper, rocks, maples, petals — flat vertex colours. */
  detail: SignalRef<BakedGeometry>
}

export interface Hazard {
  s: number
  lane: number
  dir: number
  jitter: number
  offset: number
  begin?: number
  finish?: number
  counted: boolean
  spent: boolean
  launched: boolean
  shotX?: number
  pos: number
  hasBall: boolean
  crateX: SignalRef<number>
  crateZ: SignalRef<number>
  crateYaw: SignalRef<number>
  ballX: SignalRef<number>
  ballY: SignalRef<number>
  ballZ: SignalRef<number>
  ballScale: SignalRef<number>
  ballVisible: SignalRef<boolean>
  ballRotY: SignalRef<number>
}

// --- run state -------------------------------------------------------------

export const s = ref(0)
export const x = ref(0)
export const lane = ref(0)
export const time = ref(0)
export const phase = ref(0)
export const score = ref(0)
export const dead = ref(false)
export const paused = ref(false)
export const deathReason = ref('撞上箱子')
export const hazards = ref<Hazard[]>([])

// --- world -----------------------------------------------------------------

const TRACK_SEED = 37
const horizonRng = new Rng(TRACK_SEED)
export const mountains = buildMountains(horizonRng)
const trackSeed = horizonRng.state

let chunkRng = new Rng(trackSeed)

const EMPTY: BakedGeometry = {
  vertices: new Float32Array(0),
  normals: new Float32Array(0),
  vertexColors: new Float32Array(0),
}

export const chunkSlots: ChunkSlot[] = Array.from({ length: 5 }, () => ({
  n: ref(0),
  wood: ref(EMPTY),
  detail: ref(EMPTY),
}))

/** `THREE.MathUtils.smoothstep(x, min, max)` — note the argument order. */
function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0
  if (x >= max) return 1
  const t = (x - min) / (max - min)
  return t * t * (3 - 2 * t)
}

function makeHazard(at: number, laneIndex: number, dir: number, jitter: number): Hazard {
  const a = yaw(at)
  const offset = laneIndex * 2
  return {
    s: at,
    lane: laneIndex,
    dir,
    jitter,
    offset,
    counted: false,
    spent: false,
    launched: false,
    pos: at,
    hasBall: false,
    crateX: ref(path(at) + offset * Math.cos(a)),
    crateZ: ref(-at - offset * Math.sin(a)),
    crateYaw: ref(a),
    ballX: ref(0),
    ballY: ref(0),
    ballZ: ref(0),
    ballScale: ref(0),
    ballVisible: ref(false),
    ballRotY: ref(0),
  }
}

/** Hazards for one chunk. Paired crates always leave a lane open. */
function createHazards(n: number): Hazard[] {
  if (n < 0) return []
  const at = n * CHUNK_LENGTH + 22
  const dir = Math.random() < 0.5 ? -1 : 1
  const pair = [1, 2, 4].includes(n % 7)
  const lanes = pair ? [-dir, 0] : [n === 0 || Math.random() < 0.5 ? 0 : -dir]
  const jitter = Math.random()
  return lanes.map((laneIndex) => makeHazard(at, laneIndex, dir, jitter))
}

/** Rebuild the five chunk slots and the hazard list from the track seed. */
export function resetWorld(): void {
  chunkRng = new Rng(trackSeed)
  hazards.value = []
  for (let i = 0; i < chunkSlots.length; i++) {
    const n = i - 1
    const slot = chunkSlots[i]
    slot.n.value = n
    const baked = buildChunk(n, chunkRng)
    slot.wood.value = baked.wood
    slot.detail.value = baked.detail
    const created = createHazards(n)
    if (created.length) hazards.value = [...hazards.value, ...created]
  }
}

/** Recycle the oldest chunk once the runner has passed it. */
export function recycleChunks(): void {
  if (s.value <= (chunkSlots[0].n.value + 2) * CHUNK_LENGTH) return
  const slot = chunkSlots.shift()!
  const n = slot.n.value + 5
  slot.n.value = n
  const baked = buildChunk(n, chunkRng)
  slot.wood.value = baked.wood
  slot.detail.value = baked.detail
  chunkSlots.push(slot)
  const created = createHazards(n)
  if (created.length) hazards.value = [...hazards.value, ...created]
}

/** Drop hazards the runner has left far behind. */
export function pruneHazards(): void {
  const kept = hazards.value.filter((h) => h.s >= s.value - 8)
  if (kept.length !== hazards.value.length) hazards.value = kept
}

/** Slide crates toward their final lane as the runner approaches. */
export function slideCrates(): void {
  for (const h of hazards.value) {
    const gap = h.s - s.value
    const late = gap <= 17
    if (late && h.begin === undefined) {
      const level = Math.min(score.value / 30, 1)
      h.begin = 15 - 3 * level - h.jitter
      h.finish = h.begin - 7 + 2.5 * level
    }
    const start = late ? h.begin! : 32
    const finish = late ? h.finish! : 24
    const progress = smoothstep(start - gap, 0, start - finish)
    h.offset = 2 * (h.lane + h.dir * (late ? progress : 1 - progress))
    const a = yaw(h.s)
    h.crateX.value = path(h.s) + h.offset * Math.cos(a)
    h.crateZ.value = -h.s - h.offset * Math.sin(a)
  }
}

/**
 * Advance the fireballs. Returns `true` when one hits the runner, and
 * `'fired'` when a new ball launched (so the caller can play the sound).
 */
export function updateFire(dt: number, ds: number): { hit: boolean; fired: boolean } {
  let hit = false
  let fired = false
  for (const h of hazards.value) {
    const gap = h.s - s.value
    if (gap > 23 || h.spent) continue
    if (!h.hasBall) {
      h.hasBall = true
      h.pos = h.s - 0.88
      h.ballVisible.value = true
    }
    if (!h.launched && gap <= 17) {
      h.launched = true
      h.shotX = h.offset
      fired = true
    }
    const previous = h.pos - s.value + ds
    if (h.launched) h.pos -= dt * 8.7 * Math.cos(yaw(h.pos))
    const a = yaw(h.pos)
    const offset = h.shotX ?? h.offset
    h.ballX.value = path(h.pos) + offset * Math.cos(a)
    h.ballY.value = 0.84
    h.ballZ.value = -h.pos - offset * Math.sin(a)
    h.ballRotY.value = a
    h.ballScale.value = h.launched
      ? 1
      : 0.34 + (0.6 * (23 - gap)) / 6 + 0.12 * Math.sin(time.value * 31)
    if (h.pos < s.value - 3) {
      h.hasBall = false
      h.ballVisible.value = false
      h.spent = true
      continue
    }
    if (h.launched && previous > -0.78 && h.pos - s.value < 0.78 && Math.abs(x.value - offset) < 0.79) {
      hit = true
    }
  }
  return { hit, fired }
}

/** Count crates the runner has cleared. Returns how many were gained. */
export function countClearedCrates(): number {
  let gained = 0
  for (const h of hazards.value) {
    if (!h.counted && s.value - h.s >= 0.68) {
      h.counted = true
      gained++
    }
  }
  return gained
}

/** Crate collision test. */
export function hitsCrate(): boolean {
  for (const h of hazards.value) {
    if (Math.abs(s.value - h.s) < 0.68 && Math.abs(x.value - h.offset) < 1.16) return true
  }
  return false
}

/** Reset the run (not the world). */
export function resetRun(): void {
  s.value = 0
  x.value = 0
  lane.value = 0
  time.value = 0
  phase.value = 0
  score.value = 0
  dead.value = false
  paused.value = false
  deathReason.value = '撞上箱子'
}
