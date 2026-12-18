/**
 * Level placement — the original's `src/world/level/placement.js`.
 *
 * `placeYard` (`hR`), `placeGate` (`fR`) and `placeQuay` (`cb`) lay out the
 * containers, props, fences, quay edge, rails, ladders and cables. The small
 * local builders (`Ka`, `Qa`, `Ef`, `e0`, `Sf`, `av`, `Lr`, `lv`) mirror the
 * original's helpers.
 */

import type { LevelBuilder } from './builder.ts'
import { beveledBoxGeometry, boxGeometry, cylinderGeometry } from '../tools/geometry.ts'
import { placeGeometry, prismGeometry, torusGeometry, type Vec3 } from './geometry.ts'
import { SHED } from './buildings.ts'

/** Quarter turn (90°) used as a yaw angle — original `ts`. */
export const HALF_PI = Math.PI / 2

/** A plain 3D point in world space. */
export interface Point3 {
  x: number
  y: number
  z: number
}

/** Construct a `Point3` — original `mt`. */
export const point3 = (x: number, y: number, z: number): Point3 => ({ x, y, z })

/** A local transform group (the original's `Hc`). */
class Group {
  constructor(
    private readonly b: LevelBuilder,
    readonly x: number,
    readonly z: number,
    readonly yaw: number,
    readonly y = 0
  ) {}

  box(
    material: string,
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number,
    opts: { bevel?: number; r?: Vec3 } = {}
  ): void {
    const geo = opts.bevel ? beveledBoxGeometry(w, h, d, opts.bevel) : boxGeometry(w, h, d)
    const local = placeGeometry(geo, [lx, ly, lz], opts.r ?? [0, 0, 0])
    this.b.add(placeGeometry(local, [this.x, this.y, this.z], [0, this.yaw, 0]), material)
  }

  cyl(
    material: string,
    radius: number,
    height: number,
    lx: number,
    ly: number,
    lz: number,
    opts: { rTop?: number; seg?: number; open?: boolean; axis?: 'x' | 'y' | 'z'; r?: Vec3 } = {}
  ): void {
    const geo = cylinderGeometry(opts.rTop ?? radius, radius, height, opts.seg ?? 12, !!opts.open)
    const rot: Vec3 =
      opts.axis === 'x'
        ? [0, 0, Math.PI / 2]
        : opts.axis === 'z'
          ? [Math.PI / 2, 0, 0]
          : (opts.r ?? [0, 0, 0])
    const local = placeGeometry(geo, [lx, ly, lz], rot)
    this.b.add(placeGeometry(local, [this.x, this.y, this.z], [0, this.yaw, 0]), material)
  }

  add(material: string, geo: ReturnType<typeof boxGeometry>, lx: number, ly: number, lz: number, rot: Vec3 = [0, 0, 0]): void {
    const local = placeGeometry(geo, [lx, ly, lz], rot)
    this.b.add(placeGeometry(local, [this.x, this.y, this.z], [0, this.yaw, 0]), material)
  }
}

/** A rotated AABB collider (the original's `rv`). */
function rotatedCol(
  b: LevelBuilder,
  x: number,
  z: number,
  yaw: number,
  w: number,
  d: number,
  h: number,
  surface = 'metal',
  y = 0
): void {
  const c = Math.abs(Math.cos(yaw))
  const s = Math.abs(Math.sin(yaw))
  const factor = Math.abs(Math.sin(2 * yaw)) > 0.2 ? 0.9 : 1
  const fx = ((w * c + d * s) / 2) * factor
  const fz = ((w * s + d * c) / 2) * factor
  b.col(x - fx, y, z - fz, x + fx, y + h, z + fz, surface)
}

/** A blue/orange kiosk with chainlink sides and rust streaks (the original's `Ka`). */
function kiosk(b: LevelBuilder, x: number, z: number, yaw = 0, paint = 'paint_blue', seed = 1): void {
  const g = new Group(b, x, z, yaw)
  const a = 2.2
  const l = 1.2
  const c = 1.25
  const u = paint
  const h = 'steel_dark'
  g.box(h, a, 0.05, l, 0, 0.13, 0)
  for (const d of [-1, 1]) g.box(u, 0.1, 0.1, l, d * (a / 2 - 0.25), 0.05, 0)
  for (const d of [-1, 1]) {
    for (const v of [-1, 1]) {
      g.box(u, 0.07, c - 0.1, 0.07, d * (a / 2 - 0.035), 0.1 + (c - 0.1) / 2, v * (l / 2 - 0.035), { bevel: 0.008 })
    }
  }
  for (const d of [-1, 1]) {
    g.box(u, a, 0.06, 0.06, 0, c - 0.03, d * (l / 2 - 0.03), { bevel: 0.008 })
    g.box(u, a, 0.05, 0.05, 0, 0.62, d * (l / 2 - 0.03))
    g.box('chainlink', a - 0.14, c - 0.25, 0.012, 0, 0.15 + (c - 0.25) / 2, d * (l / 2 - 0.035))
  }
  for (const d of [-1, 1]) {
    g.box(u, 0.06, 0.06, l, d * (a / 2 - 0.03), c - 0.03, 0, { bevel: 0.008 })
    g.box('chainlink', 0.012, c - 0.25, l - 0.14, d * (a / 2 - 0.035), 0.15 + (c - 0.25) / 2, 0)
  }
  for (let d = 0; d < 14; d++) {
    const v = (d * 0.618 + seed * 0.37) % 1
    const gg = (d * 0.414 + seed * 0.11) % 1
    const len = 1.5 + gg * 0.9
    g.cyl(d % 3 ? 'steel_worn' : 'steel_rust', 0.014, len, -a / 2 + 0.25 + v * (a - 0.9), 0.16 + (len / 2) * 0.96, -l / 2 + 0.2 + gg * (l - 0.4), {
      seg: 5,
      r: [0.1 * (gg - 0.5), 0, 0.28 * (v - 0.3)],
    })
  }
  for (let d = 0; d < 6; d++) {
    const v = (d * 0.37 + seed * 0.2) % 1
    g.cyl('steel_rust', 0.035, 0.42, a / 2 - 0.45 + (v - 0.5) * 0.3, 0.22 + d * 0.05, (v - 0.5) * 0.7, {
      seg: 6,
      r: [Math.PI / 2 + v, v * 3, 0.2],
    })
  }
  rotatedCol(b, x, z, yaw, a, l, c, 'metal')
}

/** A small red/blue booth (the original's `Qa`). */
function booth(b: LevelBuilder, x: number, z: number, yaw = 0, paint = 'paint_red'): void {
  const g = new Group(b, x, z, yaw)
  const r = 1.1
  const a = 0.8
  const l = 0.75
  const c = paint
  for (const h of [-1, 1]) g.box(c, 0.09, 0.1, a, h * 0.36, 0.05, 0)
  g.box(c, r, 0.04, a, 0, 0.12, 0)
  for (const h of [-1, 1]) g.box(c, r, l - 0.1, 0.03, 0, 0.1 + (l - 0.1) / 2, h * (a / 2 - 0.015), { bevel: 0.006 })
  for (const h of [-1, 1]) g.box(c, 0.03, l - 0.1, a, h * (r / 2 - 0.015), 0.1 + (l - 0.1) / 2, 0, { bevel: 0.006 })
  for (const h of [-1, 1]) {
    for (const f of [-1, 1]) g.box(c, 0.06, l, 0.06, h * (r / 2 - 0.02), l / 2, f * (a / 2 - 0.02), { bevel: 0.01 })
  }
  g.box('steel_dark', r - 0.08, 0.04, a - 0.08, 0, l - 0.22, 0)
  for (let h = 0; h < 12; h++) {
    const f = (h * 0.618) % 1
    const p = (h * 0.37) % 1
    g.box('steel_worn', 0.16, 0.11, 0.1, (f - 0.5) * (r - 0.3), l - 0.16 + (h % 3) * 0.03, (p - 0.5) * (a - 0.25), {
      bevel: 0.012,
      r: [p, f * 3, f],
    })
  }
  rotatedCol(b, x, z, yaw, r, a, l, 'metal')
}

/** A stack of steel planks on timber bearers (the original's `Ef`). */
function plankStack(b: LevelBuilder, x: number, z: number, yaw = 0, count = 9): void {
  const g = new Group(b, x, z, yaw)
  for (const l of [-1.1, 1.1]) g.box('wood_dark', 0.1, 0.08, 0.7, l, 0.04, 0, { bevel: 0.008 })
  for (let l = 0; l < count; l++) {
    const c = l < 5 ? 0 : 1
    const u = c ? l - 5 : l
    g.cyl(l % 2 ? 'steel_worn' : 'steel_rust', 0.016, 3.4 + (l % 3) * 0.12, ((l % 3) - 1) * 0.06, 0.1 + c * 0.03, (u - (c ? 1.5 : 2)) * 0.045 + c * 0.02, {
      seg: 5,
      r: [0, 0.01 * (l - 4), Math.PI / 2],
    })
  }
  for (let l = 0; l < count; l += 3) g.box('steel_rust', 0.07, 0.05, 0.03, 1.72, 0.11, (l - 4) * 0.02)
}

/** A wheel chock (the original's `e0`). */
function wheelChock(b: LevelBuilder, x: number, z: number, yaw = 0): void {
  const g = new Group(b, x, z, yaw)
  const profile: Array<[number, number]> = [
    [-0.16, 0],
    [0.16, 0],
    [0.16, 0.05],
    [-0.1, 0.19],
    [-0.16, 0.19],
  ]
  g.add('rubber', prismGeometry(profile, 0.2), 0, 0, 0)
  g.box('paint_yellow', 0.012, 0.16, 0.18, -0.166, 0.1, 0)
}

/** A lane sign post (the original's `Sf`). */
function laneSign(b: LevelBuilder, x: number, z: number, text: string, facing = 'x-', height = 3.2): void {
  const alongX = facing[0] === 'x'
  b.cyl('steel_galv', 0.045, height, x, height / 2, z, { seg: 8 })
  b.box('steel_dark', 0.3, 0.02, 0.3, x, 0.01, z)
  const a = 1.1
  const l = 0.62
  const c = 0.03
  b.box('paint_yellow', alongX ? c : a, l, alongX ? a : c, x, height - l / 2 - 0.05, z, { bevel: 0.01 })
  const u = facing[1] === '+' ? 1 : -1
  const h = alongX ? x + u * (c / 2 + 0.003) : x
  const f = alongX ? z : z + u * (c / 2 + 0.003)
  b.label(text, 0.4, h, height - l / 2 - 0.05, f, facing, { color: 'black', font: 'stencil', distress: 0.35 })
  b.col(x - 0.06, 0, z - 0.06, x + 0.06, height, z + 0.06, 'metal', { noNav: true })
}

/** A stack of two long containers with timber bearers (the original's `av`). */
function containerStack(b: LevelBuilder, x: number, z: number, count = 2, alongZ = true, jitter = 0.02): number {
  const paints = ['paint_grey', 'paint_teal', 'paint_grey', 'steel_rust']
  for (let d = 0; d < count; d++) {
    const g = new Group(
      b,
      x + (d ? 0.12 * Math.sin(d * 2.1) : 0),
      z + (d ? 0.18 * Math.cos(d * 1.7) : 0),
      (alongZ ? Math.PI / 2 : 0) + jitter * (d % 2 ? -1 : 1.3)
    )
    const base = 0.1 + d * 0.6
    for (const y of [-3.6, 0, 3.6]) g.box('wood_dark', 0.14, 0.1, 4.0, y, base - 0.05, 0, { bevel: 0.01 })
    const paint = paints[d % paints.length]
    g.box(paint, 10.4, 0.42, 4.2, 0, base + 0.21, 0, { bevel: 0.03 })
    g.box(paint, 9.9, 0.08, 3.7, 0, base + 0.46, 0, { bevel: 0.02 })
    for (const y of [-1.4, -0.7, 0, 0.7, 1.4]) g.box(paint, 9.5, 0.05, 0.09, 0, base + 0.52, y, { bevel: 0.01 })
    for (const y of [-1, 1]) {
      for (const bb of [-1, 1]) {
        g.box('steel_dark', 0.32, 0.12, 0.32, y * (10.4 / 2 - 0.35), base + 0.48, bb * (4.2 / 2 - 0.35), { bevel: 0.02 })
        g.box('paint_yellow', 0.5, 0.4, 0.02, y * (10.4 / 2 - 0.5), base + 0.21, bb * (4.2 / 2 + 0.006))
      }
    }
    for (const y of [-1, 1]) g.box('rubber', 0.04, 0.12, 3.8, y * (10.4 / 2 + 0.01), base + 0.1, 0)
  }
  const h = 0.1 + count * 0.6
  const fx = (alongZ ? 4.2 : 10.4) / 2 + 0.05
  const fz = (alongZ ? 10.4 : 4.2) / 2 + 0.05
  b.col(x - fx, 0, z - fz, x + fx, h, z + fz, 'metal')
  b.metalRects.push([x - fx, z - fz, x + fx, z + fz])
  return h
}

/** A cable / hose run along the ground (the original's `Lr`). */
/**
 * Lay a cable or hose along the ground — original `Lr`.
 *
 * @param b - Level builder
 * @param points - Ground XZ polyline with optional Y heights
 * @param radius - Cable radius in metres
 * @param material - Surface material name
 * @param y - Fixed height override for points without Y
 */
export function cableRun(
  b: LevelBuilder,
  points: Array<[number, number, number?]>,
  radius = 0.025,
  material = 'rubber',
  y: number | null = null
): void {
  const out: Array<[number, number, number]> = []
  for (let r = 0; r < points.length; r++) {
    const a = points[r]
    out.push([a[0], a.length > 2 ? (a[2] as number) : (y ?? radius * 0.9), a[1]])
    if (r < points.length - 1) {
      const l = points[r + 1]
      const c = l[0] - a[0]
      const u = l[1] - a[1]
      const h = Math.hypot(c, u)
      if (h > 2.2 && a.length < 3 && l.length < 3) {
        const f = Math.floor(h / 1.6)
        for (let p = 1; p < f; p++) {
          const d = p / f
          const v = Math.sin((r * 3.1 + p) * 2.3) * Math.min(0.28, h * 0.04)
          out.push([
            a[0] + c * d - (u / h) * v,
            y ?? radius * 0.9,
            a[1] + u * d + (c / h) * v,
          ])
        }
      }
    }
  }
  b.tube(material, out, radius, { radial: 6 })
}

/** A relay pedestal (the original's `lv`). */
/**
 * Build a relay pedestal — original `lv`.
 *
 * @param b - Level builder
 * @param x - World X position
 * @param z - World Z position
 * @param yaw - Yaw rotation in radians
 */
export function relayPedestal(b: LevelBuilder, x: number, z: number, yaw = 0): void {
  const g = new Group(b, x, z, yaw)
  g.box('concrete', 0.7, 0.12, 0.5, 0, 0.06, 0, { bevel: 0.015 })
  g.box('paint_grey', 0.55, 0.9, 0.3, 0, 0.57, 0, { bevel: 0.015 })
  g.box('steel_dark', 0.5, 0.03, 0.34, 0, 1.03, 0)
  g.box('hazard_stripes', 0.3, 0.12, 0.01, 0, 0.8, 0.156)
  rotatedCol(b, x, z, yaw, 0.7, 0.5, 1.05, 'metal')
}

// --- yard -------------------------------------------------------------------

/**
 * Lay out the container yard — original `hR`.
 *
 * @param b - Level builder receiving geometry, props and colliders
 */
export function placeYard(b: LevelBuilder): void {
  const e = (name: string, x: number, z: number, yaw = 0, opts: Record<string, unknown> = {}, y = 0, extra?: { noCol?: boolean; scale?: Vec3 }) =>
    b.place(name, x, z, yaw, opts, y, extra)
  const t = (x: number, z: number, items: Array<[string, string, Record<string, unknown>?]>, yaw = 0, jitter = 1) =>
    b.stack(x, z, items, yaw, jitter)

  t(-19.45, -5.12, [['20', 'green'], ['20', 'grey'], ['20', 'orange']])
  t(-13.3, -5.12, [['20', 'white', { reefer: true, flip: true }]])
  t(3.7, -5.12, [['20', 'blue', { doors: 0.8, flip: true }], ['20', 'white']])
  t(13.53, -5.12, [['20', 'teal'], ['20', 'grey']])
  t(-19.45, 2.08, [['20', 'blue']])
  t(-13.35, 2.08, [['20', 'red']])
  t(0.8, 2.08, [['40', 'orange'], ['40', 'teal'], ['20', 'blue', { dx: 3 }]])
  t(12.3, 2.08, [['20', 'red'], ['20', 'yellow']])
  t(-21.1, 9.92, [['20', 'yellow']], 0, 0.3)
  t(-13.6, 9.92, [['20', 'green'], ['20', 'blue'], ['20', 'orange']], 0, 0.3)
  t(-21.6, 12.42, [['20', 'red'], ['20', 'white'], ['20', 'teal']], 0, 0.3)
  t(-15.4, 12.42, [['20', 'grey', { doors: 0.6 }]], 0, 0.3)
  t(4.43, 12.42, [['20', 'blue']], 0, 0)
  t(13.53, 12.42, [['20', 'green']], 0, 0)
  b.stairs(-0.1, 12.42, 0, 0, { seed: 9 })
  b.catwalk(8.98, 12.42, 0, 2.54, { seed: 10 })
  for (const s of [7.6, 10.36]) {
    for (const o of [11.86, 12.98]) b.rod('steel_galv', [s, 0, o], [s, 2.5, o], 0.035)
  }
  e('sandbags', 15.95, 12.42, HALF_PI, { seed: 61 }, 2.59)
  e('crate_wood', 14.3, 11.75, 0.1, { seed: 62 }, 2.59)
  e('sandbags', 2.3, 11.75, 0, { seed: 63 }, 2.59)
  t(-16.4, 20.12, [['40', 'grey'], ['40', 'green']])
  t(-2.25, 20.12, [['20', 'red']])
  t(3.85, 20.12, [['20', 'white'], ['20', 'blue']])
  t(13.53, 20.12, [['20', 'orange'], ['20', 'teal'], ['20', 'red']])
  t(-16.4, 22.62, [['hc', 'teal'], ['40', 'yellow'], ['40', 'blue']])
  t(0.8, 22.62, [['40', 'green'], ['hc', 'orange']])
  t(13.53, 22.62, [['20', 'grey', { doors: 0.4 }]])
  t(-22.6, -19.2, [['40', 'red'], ['40', 'white']], HALF_PI)
  t(-30.2, -18.4, [['20', 'yellow', { doors: 0.5 }]], 0.35, 0)
  t(-31.2, 24.7, [['40', 'teal'], ['40', 'orange']])
  for (const [s, o] of [
    [-23.4, 0.5],
    [-23.4, 21.4],
    [17, -8.7],
    [17, 18.6],
    [-20.6, -11.6],
  ]) {
    e('light_mast', s, o, 0, { seed: Math.round(s * 3 + o) })
  }
  const cable = (s: [number, number, number], o: [number, number, number], r: number, a = 0.018): void => {
    const pts: Array<[number, number, number]> = []
    for (let c = 0; c <= 8; c++) {
      const u = c / 8
      pts.push([
        s[0] + (o[0] - s[0]) * u,
        s[1] + (o[1] - s[1]) * u - r * 4 * u * (1 - u),
        s[2] + (o[2] - s[2]) * u,
      ])
    }
    b.tube('rubber', pts, a, { radial: 5, tension: 0.5 })
  }
  cable([-23.4, 12.4, 0.5], [-20.6, 12.4, -11.6], 1.3)
  cable([-20.6, 11.8, -11.6], [-16.2, 7.25, -11.4], 0.9)
  cable([-23.4, 12, 0.5], [-27.6, 12.2, -0.9], 0.5)
  cable([17, 12.4, -8.7], [12.3, 7.3, -11.3], 1)
  plankStack(b, -20.9, 8.3, 0.02)
  wheelChock(b, -18.6, 3.75, 1.7)
  wheelChock(b, 0.4, 13.3, 0.3)
  e('barrel', -19.6, 3.85, 0, { seed: 1, color: 'blue' })
  e('barrel', -18.9, 3.95, 0.7, { seed: 2, color: 'blue' })
  e('pallet_stack', -17.4, 4, 0.08, { seed: 3 })
  e('crate_stack', -14.3, 8.05, 0.04, { seed: 4 })
  e('ibc_tote', -12.95, 7.95, -0.05, { seed: 5 })
  {
    const R1 = 0.535
    const a = Math.cos(-0.22)
    const l = -Math.sin(-0.22)
    e('forklift', -8.6, 4.5, -0.22, { seed: 6, forksUp: 0.3 })
    const c = -8.6 + a * 1.42
    const u = 4.5 + l * 1.42
    e('pallet', c, u, -0.22, { seed: 7 }, R1, { noCol: true })
    e('crate_wood', c, u, -0.22 + 0.05, { seed: 8 }, R1 + 0.144, { noCol: true })
    b.col(c - 0.62, R1 - 0.1, u - 0.62, c + 0.62, R1 + 1.15, u + 0.62, 'wood')
    wheelChock(b, -8.6 - 1, 4.5 + 0.78, 0.2)
    wheelChock(b, -11.9, 3.6, 2.4)
  }
  e('jersey_barrier', -2.9, 5.3, 0.12, { seed: 11 })
  e('jersey_barrier', 5.6, 5, -0.1, { seed: 12 })
  e('sandbags', -1.7, 9.7, 0.5, { seed: 13 })
  e('ibc_tote', 5.9, 8.9, 0.1, { seed: 14 })
  e('ibc_tote', 5.95, 10.05, -0.05, { seed: 15 })
  e('barrel', 4.9, 9.7, 0, { seed: 16, color: 'red' })
  e('crate_stack', -3.9, 10.5, 0.1, { seed: 17 })
  e('crate_wood', -3.8, 9.35, -0.2, { seed: 18 })
  e('pallet_stack', -4.4, 11.8, 0.02, { seed: 19 })
  e('cable_reel', 4.2, 10.5, 0.3, { seed: 20 })
  e('tarp_cargo', 12.9, 10, 0.04, { seed: 21 })
  e('jersey_barrier', 11.6, 3.95, 0.03, { seed: 81 })
  e('ibc_tote', 15.2, 10.2, 0.1, { seed: 82 })
  for (const [s, o] of [
    [0.2, 6.3],
    [2.9, 6.4],
    [2.9, 8.8],
    [0.1, 8.7],
  ]) {
    e('traffic_cone', s, o, 0, { seed: Math.round(s * 9 + o * 5) })
  }
  booth(b, -9.55, 9.3, 0.04)
  plankStack(b, -7.6, 11.9, HALF_PI + 0.06)
  booth(b, 9.9, 12.9, HALF_PI, 'paint_blue')
  e('sign_post', -4.8, 3.72, HALF_PI, { seed: 22, sign: 'hazard_voltage' })
  relayPedestal(b, 0.9, 3.62, 0)
  cableRun(b, [
    [0.9, 3.9],
    [1.2, 5.2],
    [0.8, 6.2],
    [1.5, 7.1],
  ], 0.03)
  e('tarp_cargo', -13.5, -3.1, 0.05, { seed: 23 })
  e('pallet_stack', -20.6, -0.1, 0.2, { seed: 24 })
  e('tire_stack', -9.6, 0.2, 0, { seed: 25 })
  e('barrel', 4.5, 0.35, 0, { seed: 26, color: 'yellow' })
  e('barrel', 5.2, 0.3, 0.4, { seed: 27 })
  e('jersey_barrier', 12.2, 0.4, 0.03, { seed: 28 })
  e('crate_wood', 11.2, -3.3, 0.3, { seed: 29 })
  e('cardboard_boxes', -2, 0.3, 0.2, { seed: 30 })
  kiosk(b, -4.2, -3.2, 0.03, 'paint_orange', 3)
  e('jersey_barrier', -0.9, -7.5, 0.1, { seed: 31 })
  e('sandbags', -6.7, -7.8, -0.1, { seed: 32 })
  e('dumpster', -12.3, -7.05, 0, { seed: 33 })
  e('gas_cylinders', 9.6, -10.45, 0, { seed: 34 })
  e('pallet_stack', 1.2, -9.9, 0.1, { seed: 35 })
  e('barrel', 2.2, -10.3, 0, { seed: 36, color: 'green' })
  e('cable_reel', -18.2, -8, 0.2, { seed: 37 })
  e('traffic_cone', -6.5, -9.9, 0, { seed: 38 })
  e('traffic_cone', -0.5, -9.9, 0, { seed: 39 })
  cableRun(b, [
    [4.6, -10.9, 0.5],
    [4.7, -10.6, 0.05],
    [4.2, -9.2],
    [1, -8.4],
    [-2.6, -9.1],
    [-4.6, -6.4],
    [-5.9, -5.9],
  ], 0.024)
  e('pipe_stack', -16, 14.4, 0, { seed: 41 })
  e('crate_stack', -10.95, 18.25, 0.06, { seed: 42 })
  e('barrel', -3, 18.35, 0, { seed: 43, color: 'blue' })
  e('dumpster', 4.2, 14.55, 0.02, { seed: 44 })
  e('tire_stack', 10.95, 18.3, 0, { seed: 45 })
  e('ibc_tote', 12, 18.25, 0, { seed: 46 })
  e('pallet_stack', -12.3, 18.2, 0.1, { seed: 47 })
  e('tarp_cargo', -20.5, 18.05, 0.03, { seed: 48 })
  e('jersey_barrier', 0.6, 15.5, 0.12, { seed: 49 })
  e('tire_stack', -8, 26.9, 0, { seed: 51 })
  e('pallet_stack', 8.7, 27, 0.3, { seed: 52 })
  e('crate_wood', -2, 27, 0.2, { seed: 53 })
  e('barrel', 11.2, 27.1, 0, { seed: 54 })
  e('cardboard_boxes', -21, 26.9, 0.4, { seed: 55 })
  booth(b, 16, 26.9, 0.1)
  e('pipe_stack', -30.5, -27, 0.03, { seed: 56 })
  e('pipe_stack', -30.2, -25.4, -0.02, { seed: 57 })
  e('dumpster', -17, -14, HALF_PI, { seed: 58 })
  e('tarp_cargo', -27.5, -11.6, 0.3, { seed: 59 })
  e('tarp_cargo', -29.9, -11, -0.2, { seed: 60 })
  e('cable_reel', -34.6, -22.5, 1, { seed: 64 })
  e('tire_stack', -25.4, -26.9, 0, { seed: 65 })
  e('gas_cylinders', -16.9, -20.4, HALF_PI, { seed: 66 })
  e('crate_stack', -34.8, -13.5, 0.2, { seed: 67 })
  e('barrel', -33.6, -13, 0, { seed: 68 })
  kiosk(b, -36.6, -26, HALF_PI, 'paint_blue', 4)
  e('generator', -34.2, 14.2, 0.15, { seed: 71 })
  e('floodlight_stand', -31.4, 12.7, 0.55, { seed: 72 })
  cableRun(b, [
    [-33.2, 14],
    [-32.4, 13.2],
    [-31.6, 12.9],
  ], 0.02)
  e('tire_stack', -36.6, 17.2, 0, { seed: 73 })
  e('tire_stack', -36.5, 18.3, 0.6, { seed: 74 })
  e('dumpster', -36.4, 21, HALF_PI, { seed: 75 })
  e('pallet_stack', -27.8, 16.6, 0.4, { seed: 76 })
  e('jerry_can', -33, 15.2, 0.4, { seed: 77 })
  e('jerry_can', -33.3, 15.35, 1.9, { seed: 78 })
  e('crate_wood', -28.6, 20.6, 0.1, { seed: 79 })
  e('ibc_tote', -26.6, 21.2, 0, { seed: 80 })
  laneSign(b, -22.9, -3.62, 'LANE 1', 'x-')
  laneSign(b, -22.95, 3.62, 'LANE 2', 'x-')
  laneSign(b, -25, 14, 'LANE 3', 'x-')
  laneSign(b, 16.9, 9.5, 'LANE 2', 'x+')
  b.label('BERTH 4 WORKSHOP', 0.55, 4.2, 4.3, SHED.Z1 + 0.064, 'z+', {
    color: 'white',
    font: 'stencil',
    distress: 0.45,
  })
  b.decal('berth4', 3.2, -12, 3.4, SHED.Z1 + 0.064, 'z+')
  b.decal('rust_run', 1, 9, 3.2, SHED.Z1 + 0.064, 'z+')
  b.decal('grime_streak', 1.2, -14, 3.9, SHED.Z1 + 0.064, 'z+')
}

// --- gate -------------------------------------------------------------------

/**
 * Lay out the gate entrance — original `fR`.
 *
 * @param b - Level builder receiving geometry, props and colliders
 */
export function placeGate(b: LevelBuilder): void {
  const e = (name: string, x: number, z: number, yaw = 0, opts: Record<string, unknown> = {}, y = 0, extra?: { noCol?: boolean; scale?: Vec3 }) =>
    b.place(name, x, z, yaw, opts, y, extra)
  const t = -38
  const n = 30
  const s = -30
  const o = 28
  const r = 2
  const a = 8
  const fence = (c: number, u: number, h: number, f: number, seed: number): void => {
    const d = Math.hypot(h - c, f - u)
    const v = Math.max(1, Math.round(d / 3.35))
    const g = d / (v * 3)
    const alongX = Math.abs(h - c) > Math.abs(f - u)
    for (let y = 0; y < v; y++) {
      const bb = (y + 0.5) / v
      e(
        'fence_panel',
        c + (h - c) * bb,
        u + (f - u) * bb,
        alongX ? 0 : HALF_PI,
        { seed: seed + y, posts: y === v - 1 ? 'both' : 'left' },
        0,
        { noCol: true, scale: [g, 1, 1] }
      )
    }
    b.col(Math.min(c, h) - 0.05, 0, Math.min(u, f) - 0.05, Math.max(c, h) + 0.05, 2.4, Math.max(u, f) + 0.05, 'metal')
    b.col(
      Math.min(c, h) - 0.3,
      0,
      Math.min(u, f) - 0.3,
      Math.max(c, h) + 0.3,
      7,
      Math.max(u, f) + 0.3,
      'metal',
      { playerOnly: true }
    )
  }
  fence(t, s, n, s, 100)
  fence(t, o, n, o, 200)
  fence(t, s, t, r, 300)
  fence(t, a, t, o, 400)
  for (const c of [r - 0.1, a + 0.1]) {
    b.box('steel_dark', 0.22, 3.4, 0.22, t, 1.7, c, { bevel: 0.02 })
    b.box('hazard_stripes', 0.26, 1.2, 0.26, t, 0.6, c, { bevel: 0.02 })
    b.col(t - 0.13, 0, c - 0.13, t + 0.13, 3.4, c + 0.13, 'metal')
  }
  {
    const c = a + 3.3
    const u = t + 0.28
    b.box('chainlink', 0.012, 2.1, 6, u, 1.25, c)
    for (const h of [c - 3, c, c + 3]) b.box('steel_galv', 0.06, 2.2, 0.06, u, 1.25, h)
    for (const h of [0.18, 2.32, 1.25]) b.box('steel_galv', 0.06, 0.06, 6.06, u, h, c)
    b.rod('steel_galv', [u, 0.2, c - 3], [u, 2.3, c], 0.018)
    b.rod('steel_galv', [u, 0.2, c + 3], [u, 2.3, c], 0.018)
    b.slab('steel_dark', u - 0.05, 0, r - 0.3, u + 0.05, 0.03, c + 3.2)
    for (const h of [c - 2.4, c + 2.4]) b.cyl('rubber', 0.09, 0.05, u, 0.1, h, { axis: 'x', seg: 10 })
  }
  b.col(t - 0.4, 0, r, t - 0.1, 7, a, 'metal', { playerOnly: true })
  e('guard_booth', -35.2, 0.35, 0, { seed: 1 })
  e('gate_arm', -36.3, 5, HALF_PI, { seed: 2 })
  for (const [c, u] of [
    [-37, 1.75],
    [-34.4, 2.3],
    [-37, 8.3],
    [-35.6, 8.9],
    [-34.4, 9.9],
    [-33.5, -1.1],
  ]) {
    e('bollard_post', c, u, 0, { seed: Math.round(c * 11 + u * 7) })
  }
  e('jersey_barrier', -34.7, 3.75, HALF_PI + 0.08, { seed: 3 })
  e('jersey_barrier', -33.3, 8.3, HALF_PI - 0.06, { seed: 4 })
  e('jersey_barrier', -30.6, 10.4, 0.03, { seed: 5 })
  e('jersey_barrier', -27.3, 1.45, 0.05, { seed: 6 })
  e('jersey_barrier', -32.2, 1.45, -0.04, { seed: 7 })
  e('sign_post', -33.2, 9.6, HALF_PI, { seed: 8, sign: 'no_entry' })
  e('sign_post', -25.3, 1.1, HALF_PI, { seed: 9, sign: 'berth4' })
  e('sign_post', -36.6, -1.6, HALF_PI, { seed: 10, sign: 'hazard_general' })
  for (const [c, u] of [
    [-34.6, 5.6],
    [-28.3, 2],
    [-33.2, 6.5],
    [-26.6, 9.8],
    [-31.8, 9.9],
  ]) {
    e('traffic_cone', c, u, 0, { seed: Math.round(c * 5 + u * 3) })
  }
  e('light_mast', -27.6, -0.9, 0, { seed: 11 })
  e('light_mast', -36.3, 12.4, 0, { seed: 12 })
  e('barrel', -33.9, 2, 0, { seed: 13, color: 'yellow' })
  e('pallet_stack', -36.4, 10.3, 0.2, { seed: 14 })
  b.decal('no_entry', 0.7, t + 0.34, 1.5, a + 3.3, 'x+')
  b.decal('arrow', 2.2, -30.5, 0.006, 6, 'y+', 0)
}

// --- quay -------------------------------------------------------------------

/**
 * Lay out the quay edge, ladder, rails and props — original `cb`.
 *
 * @param b - Level builder receiving geometry, props and colliders
 * @returns Relay node and extraction point positions
 */
export function placeQuay(b: LevelBuilder): { relayPos: Point3; extraction: Point3 } {
  const X = 30
  const LADDER_Z = 20
  const RAILS = [18.5, 28.5]
  const Z0 = -30
  const Z1 = 28
  const d = 'concrete'
  const v = 'concrete_dirty'
  const g = 'steel_worn'
  const x = 'steel_dark'
  const y = 'steel_galv'
  const paint = 'paint_yellow'
  const m = LADDER_Z - 0.42
  const A = LADDER_Z + 0.42
  for (const [E, w] of [
    [Z0 - 1, m],
    [A, Z1 + 1],
  ]) {
    b.slab(d, X - 0.65, -0.7, E, X, 0.028, w, { bevel: 0.03 })
    b.slab(g, X - 0.07, -0.16, E, X + 0.022, 0.036, w, { bevel: 0.012 })
    b.slab(paint, X - 0.66, 0, E, X - 0.5, 0.032, w)
    b.slab(v, X - 0.55, -4.2, E, X - 0.02, -0.7, w)
  }
  b.slab(d, X - 0.65, -0.7, m, X - 0.38, 0.028, A)
  b.slab(v, X - 0.55, -4.2, m, X - 0.38, -0.7, A)
  for (const E of [m, A]) b.slab(g, X - 0.38, -0.16, E - 0.02, X + 0.02, 0.034, E + 0.02)
  for (let E = Z0 + 4; E < Z1; E += 6) {
    if (Math.abs(E - LADDER_Z) < 1) continue
    b.slab(x, X - 0.03, -4.2, E - 0.02, X - 0.012, -0.2, E + 0.02)
    b.decal('rust_run', 0.7, X - 0.015, -1.3, E + 1.4, 'x+')
  }
  b.col(X - 0.65, -4.2, Z0 - 1, X, 0.028, Z1 + 1, 'concrete', { noNav: true })
  b.col(X + 0.03, -5, Z0 - 2, X + 0.7, 8, Z1 + 2, 'concrete', { playerOnly: true })

  // Ladder.
  {
    const E = X - 0.12
    for (const S of [-1, 1]) {
      const z = LADDER_Z + S * 0.26
      b.tube(
        'paint_yellow',
        [
          [E, -3.9, z],
          [E, 0.2, z],
          [E, 0.95, z],
          [E - 0.12, 1.12, z],
          [E - 0.5, 1.12, z],
          [E - 0.62, 0.95, z],
          [E - 0.62, 0.03, z],
        ],
        0.024,
        { radial: 7, tension: 0.2 }
      )
      b.box(x, 0.12, 0.012, 0.12, E - 0.62, 0.034, z)
    }
    for (let S = -3.7; S < 0; S += 0.3) b.rod(y, [E, S, LADDER_Z - 0.26], [E, S, LADDER_Z + 0.26], 0.014, { seg: 6 })
    for (const S of [-3, -1.6, -0.3]) {
      for (const z of [-1, 1]) b.rod(y, [E, S, LADDER_Z + z * 0.26], [X - 0.38, S, LADDER_Z + z * 0.26], 0.012)
    }
    for (const S of [LADDER_Z - 2.6, LADDER_Z - 0.9, LADDER_Z + 0.9, LADDER_Z + 2.6]) {
      b.cyl(paint, 0.032, 1.05, X - 0.82, 0.525, S, { seg: 8 })
      b.cyl(x, 0.09, 0.02, X - 0.82, 0.01, S, { seg: 10 })
      b.cyl(x, 0.045, 0.03, X - 0.82, 1.06, S, { seg: 8 })
    }
    for (const [S, z] of [
      [LADDER_Z - 2.6, LADDER_Z - 0.9],
      [LADDER_Z + 0.9, LADDER_Z + 2.6],
    ]) {
      for (const H of [0.98, 0.55]) {
        b.tube(
          y,
          [
            [X - 0.82, H, S],
            [X - 0.82, H - 0.1, (S + z) / 2 - 0.3],
            [X - 0.82, H - 0.12, (S + z) / 2 + 0.3],
            [X - 0.82, H, z],
          ],
          0.012,
          { radial: 5 }
        )
      }
    }
    b.label('BOAT STN 4', 0.2, X - 1.3, 0.006, LADDER_Z - 1.4, 'y+', {
      color: 'yellow',
      font: 'stencil',
      distress: 0.4,
    })
  }

  // Fenders and tires along the quay wall.
  const tire = torusGeometry(0.4, 0.16, 8, 16)
  for (let E = Z0 + 2.5, w = 0; E < Z1; E += 5, w++) {
    if (Math.abs(E - LADDER_Z) < 2) continue
    b.slab('wood_dark', X, -3.9, E - 0.16, X + 0.2, -0.25, E + 0.16, { bevel: 0.02 })
    b.slab(x, X - 0.01, -0.5, E - 0.2, X + 0.215, -0.42, E + 0.2)
    b.slab(x, X - 0.01, -2.4, E - 0.2, X + 0.215, -2.32, E + 0.2)
    const S = E + 2.4
    if (Math.abs(S - LADDER_Z) < 1.6 || S > Z1 - 0.5) continue
    const z = -0.85 - (w % 3) * 0.18
    b.add(placeGeometry(tire, [X + 0.17, z, S], [0, Math.PI / 2, 0]), 'tire')
    if (w % 2) b.add(placeGeometry(tire, [X + 0.17, z - 0.86, S + 0.05], [0, Math.PI / 2, 0]), 'tire')
    for (const H of [-1, 1]) {
      b.rod(y, [X - 0.02, 0.02, S + H * 0.3], [X + 0.17, z + 0.36, S + H * 0.16], 0.011, { seg: 5 })
    }
    b.box(x, 0.1, 0.03, 0.8, X - 0.06, 0.04, S)
  }

  // Mooring bollards and the yellow curb.
  const bollards = [-22, -12, -2, 9, 16.4, 25.6]
  for (const E of bollards) b.place('bollard_mooring', 29.2, E, 0, { seed: Math.round(E + 40) })
  {
    const gaps = [...bollards.map((S) => [S - 1.1, S + 1.1] as [number, number]), [LADDER_Z - 3, LADDER_Z + 3] as [number, number]].sort(
      (S, z) => S[0] - z[0]
    )
    let w = Z0 + 0.3
    for (const [S, z] of [...gaps, [Z1 - 0.3, Z1] as [number, number]]) {
      if (S - w > 1) {
        b.slab(paint, X - 0.4, 0.12, w, X - 0.2, 0.3, S, { bevel: 0.02 })
        for (let H = w + 0.3; H < S; H += 1.6) b.slab(x, X - 0.42, 0.028, H - 0.12, X - 0.18, 0.12, H + 0.12)
      }
      w = Math.max(w, z)
    }
  }

  // Crane rails.
  for (const E of RAILS) {
    b.slab(x, E - 0.19, 0, Z0 + 0.4, E + 0.19, 0.007, Z1 - 0.4)
    b.slab('steel_rust', E - 0.075, 0, Z0 + 0.4, E + 0.075, 0.018, Z1 - 0.4)
    b.slab(g, E - 0.037, 0, Z0 + 0.4, E + 0.037, 0.034, Z1 - 0.4, { bevel: 0.008 })
    for (let w = Z0 + 0.8; w < Z1 - 0.5; w += 0.9) {
      for (const S of [-1, 1]) b.box(x, 0.07, 0.022, 0.1, E + S * 0.115, 0.012, w)
    }
    for (const [w, S] of [
      [Z0 + 0.75, 1],
      [Z1 - 0.75, -1],
    ]) {
      b.slab(paint, E - 0.28, 0, w - 0.3, E + 0.28, 0.75, w + 0.3, { bevel: 0.03 })
      b.slab('rubber', E - 0.16, 0.3, w + S * 0.3, E + 0.16, 0.62, w + S * 0.42, { bevel: 0.03 })
      b.slab(x, E - 0.34, 0, w - 0.38, E + 0.34, 0.04, w + 0.38)
      b.col(E - 0.28, 0, w - 0.36, E + 0.28, 0.75, w + 0.36, 'metal')
    }
  }

  // Quay props.
  containerStack(b, 23.3, -15.4, 2, true, 0.02)
  containerStack(b, 23.7, 14.4, 2, true, -0.025)
  b.place('jersey_barrier', 20.5, -4.7, Math.PI / 2 + 0.12, { seed: 31 })
  b.place('jersey_barrier', 25.3, 3.1, -0.2, { seed: 32 })
  kiosk(b, 25.7, -3.3, 0.08, 'paint_blue', 2)
  b.place('sandbags', 20.6, 3, 1.25, { seed: 33 })
  b.place('barrel', 26.5, -1.7, 0, { seed: 34, color: 'red' })
  b.place('barrel', 26.9, -1.05, 0.5, { seed: 35 })
  booth(b, 20.55, 1.35, 0.12)
  b.place('traffic_cone', 22, -1.9, 0, { seed: 36 })
  b.place('traffic_cone', 24.2, 1.7, 0, { seed: 37 })
  b.stack(23.2, -28.6, [
    ['20', 'white', { reefer: true }],
    ['20', 'white', { reefer: true }],
  ])
  b.stack(23, -25.95, [['20', 'grey', { reefer: true }]])
  b.place('generator', 15, -26.6, 0.06, { seed: 41 })
  b.place('floodlight_stand', 16.4, -23.6, 0.3, { seed: 42 })
  cableRun(b, [
    [16.1, -26.6],
    [18, -27.6],
    [19.2, -27.2],
    [19.6, -26.4],
  ], 0.028)
  cableRun(b, [
    [15.6, -26],
    [16.2, -24.6],
    [16.4, -23.9],
  ], 0.018)
  kiosk(b, 27, -18.1, Math.PI / 2 + 0.05, 'paint_orange', 5)
  b.place('tire_stack', 24.1, -9.5, 0, { seed: 43 })
  b.place('tire_stack', 25.05, -9.6, 0.5, { seed: 44 })
  b.place('cable_reel', 14.3, -12.9, 0.4, { seed: 45 })
  b.place('cable_reel', 15.6, -14.3, 1.9, { seed: 46 })
  b.place('pallet_stack', 20.3, -9.3, 0.1, { seed: 47 })
  b.place('crate_wood', 19.9, -22.6, 0.3, { seed: 48 })
  b.place('barrel', 12.75, -23.3, 0, { seed: 49, color: 'blue' })
  b.place('barrel', 12.9, -24.1, 0, { seed: 50, color: 'blue' })
  b.place('light_mast', 26.6, -28.7, 0, { seed: 51 })
  b.place('light_mast', 26.6, 26.7, 0, { seed: 52 })
  kiosk(b, 20.6, 22.4, 0.04, 'paint_blue', 7)
  kiosk(b, 20.7, 24.2, -0.06, 'paint_orange', 9)
  booth(b, 26.6, 5.5, 0.1)
  booth(b, 26.7, 6.45, -0.15, 'paint_blue')
  b.place('crate_stack', 26.4, 23.6, 0.2, { seed: 53 })
  b.place('ibc_tote', 22.6, 26.3, 0.05, { seed: 54 })
  b.place('pallet_stack', 24, 26.2, 0.2, { seed: 55 })
  b.place('barrel', 22.6, 20.3, 0, { seed: 56, color: 'yellow' })
  b.place('barrel', 23.4, 20.4, 0, { seed: 57 })
  b.place('tarp_cargo', 20.3, 12.6, Math.PI / 2, { seed: 59 })
  plankStack(b, 19.6, 17.5, Math.PI / 2 + 0.05)
  wheelChock(b, 19.6, 10.4, 0.4)
  wheelChock(b, 20.5, 16.1, -2.6)
  b.place('traffic_cone', 28.2, 18.2, 0, { seed: 60 })
  b.place('traffic_cone', 28.3, 21.8, 0, { seed: 61 })
  cableRun(b, [
    [28.9, 6.2],
    [28.6, 9.5],
    [28.95, 13],
    [28.7, 16.6],
    [28.3, 17.4],
    [28.6, 17.9],
    [28.9, 17.3],
  ], 0.022)
  return {
    relayPos: point3(23, 0, 0),
    extraction: point3(29, 0, LADDER_Z),
  }
}
