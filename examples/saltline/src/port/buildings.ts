/**
 * The shed building — the original's `ab(builder)` from
 * `src/world/level/buildings.js`.
 *
 * A corrugated-steel warehouse with a gabled roof, skylights, roll-up doors,
 * a side door, a mezzanine office, a workbench, a gantry crane, shelf racks
 * and the rotating exhaust fan.
 */

import type { LevelBuilder } from './builder.ts'
import { gableWallGeometry, placeGeometry, torusGeometry } from './geometry.ts'

/** Shed footprint, roof and floor dimensions in metres. */
export const SHED = {
  X0: -16,
  X1: 12,
  Z0: -28,
  Z1: -11,
  EAVE: 7,
  RIDGE: 9.5,
  ZR: -19.5,
  FLOOR: 0.03,
}

const BAYS = [-16, -11.1, -6.2, -0.8, 5.6, 12]
const DOOR_X = { x0: -6, x1: -1, h: 5 }
const DOOR_Z = { z0: -22, z1: -17, h: 4.5 }
const SKYLIGHTS: Array<[string, number, number]> = [
  ['S', 1, 4],
  ['S', 2, 5],
  ['S', 1, 11],
  ['S', 2, 15],
  ['S', 3, 8],
  ['N', 2, 7],
  ['N', 1, 13],
  ['N', 3, 17],
]
const ROOF_STEPS = [-0.04, 0.25, 0.5, 0.75, 1]
const ROOF_SEGMENTS = 20

/** A roof skylight placement reported to the level. */
export interface Skylight {
  x: number
  y: number
  z: number
  w: number
  d: number
}

/** A point light source inside the shed. */
export interface ShedLight {
  x: number
  y: number
  z: number
  color: number
  intensity: number
  distance: number
}

/** Data returned by `buildShed` for the level and fan animator. */
export interface ShedInfo {
  skylights: Skylight[]
  lights: ShedLight[]
  relayPos: { x: number; y: number; z: number }
  fan: { x: number; y: number; z: number }
}

/**
 * Build the corrugated-steel shed — original `ab(builder)`.
 *
 * @param b - Level builder receiving geometry, colliders, decals and props
 */
export function buildShed(b: LevelBuilder): ShedInfo {
  const {
    X0: shedX0,
    X1: shedX1,
    Z0: shedZ0,
    Z1: shedZ1,
    EAVE: shedEave,
    RIDGE: shedRidge,
    ZR: shedZR,
    FLOOR: shedFloor,
  } = SHED
  const halfSpan = (shedZ1 - shedZ0) / 2
  const rise = shedRidge - shedEave
  const slope = Math.atan2(rise, halfSpan)
  const slopeLen = Math.hypot(halfSpan, rise)
  const roofY = (z: number): number => shedEave + rise * (1 - Math.abs(z - shedZR) / halfSpan)
  const ROOF_MAT = 'corrugated_roof'
  const ROOF_MAT_INNER = 'corrugated_roof'
  const CONCRETE = 'concrete'
  const CONCRETE_PAINTED = 'concrete_painted'
  const PAINT_GREY = 'paint_grey'
  const STEEL_GALV = 'steel_galv'
  const STEEL_GALV_INNER = 'steel_galv'
  const STEEL_DARK = 'steel_dark'
  const WALL_THICKNESS = 0.25

  // Floor, apron slabs and the floor collider.
  b.slab('floor_epoxy', shedX0, -0.25, shedZ0, shedX1, shedFloor, shedZ1)
  b.col(shedX0, -0.5, shedZ0, shedX1, shedFloor, shedZ1, 'concrete')
  b.slab(CONCRETE, DOOR_X.x0 - 0.4, -0.2, shedZ1, DOOR_X.x1 + 0.4, 0.02, shedZ1 + 1.4)
  b.slab(CONCRETE, shedX1, -0.2, DOOR_Z.z0 - 0.4, shedX1 + 1.4, 0.02, DOOR_Z.z1 + 0.4)

  // Wall along X at z = L, from x = J to oe, y from fe to le.
  function wallX(L: number, Z: number, J: number, oe: number, fe: number, le: number): void {
    if (oe - J < 0.02 || le - fe < 0.02) return
    const R = L
    const I = L - Z * WALL_THICKNESS
    if (fe < 1.2) {
      const ae = L - Z * WALL_THICKNESS * 0.5
      b.slab(CONCRETE, J, shedFloor - 0.2, Math.min(R, ae), oe, Math.min(1.2, le), Math.max(R, ae), { bevel: 0.015 })
      b.slab(CONCRETE_PAINTED, J, shedFloor - 0.2, Math.min(ae, I), oe, Math.min(1.2, le), Math.max(ae, I), { bevel: 0.015 })
    }
    const se = Math.max(fe, 1.2)
    if (le <= se) return
    b.slab(ROOF_MAT, J, se - 0.03, Math.min(R + Z * 0.02, R + Z * 0.06), oe, le, Math.max(R + Z * 0.02, R + Z * 0.06))
    b.slab(ROOF_MAT_INNER, J, se, Math.min(R - Z * 0.1, R - Z * 0.13), oe, le, Math.max(R - Z * 0.1, R - Z * 0.13))
  }

  // Wall along Z at x = L, from z = J to oe, y from fe to le.
  function wallZ(L: number, Z: number, J: number, oe: number, fe: number, le: number): void {
    if (oe - J < 0.02 || le - fe < 0.02) return
    const R = L
    const I = L - Z * WALL_THICKNESS
    if (fe < 1.2) {
      const ae = L - Z * WALL_THICKNESS * 0.5
      b.slab(CONCRETE, Math.min(R, ae), shedFloor - 0.2, J, Math.max(R, ae), Math.min(1.2, le), oe, { bevel: 0.015 })
      b.slab(CONCRETE_PAINTED, Math.min(ae, I), shedFloor - 0.2, J, Math.max(ae, I), Math.min(1.2, le), oe, { bevel: 0.015 })
    }
    const se = Math.max(fe, 1.2)
    if (le <= se) return
    b.slab(ROOF_MAT, Math.min(R + Z * 0.02, R + Z * 0.06), se - 0.03, J, Math.max(R + Z * 0.02, R + Z * 0.06), le, oe)
    b.slab(ROOF_MAT_INNER, Math.min(R - Z * 0.1, R - Z * 0.13), se, J, Math.max(R - Z * 0.1, R - Z * 0.13), le, oe)
  }

  // Roll-up door on a Z wall (slats along X).
  function rollDoorX(
    L: number,
    Z: number,
    J: number,
    oe: number,
    fe: number,
    le: number,
    R = 0.25,
    I = 0.45,
    se = 0.26
  ): void {
    const ae = Math.max(1, Math.floor((le - fe - 0.1) / I))
    for (let k = 0; k <= ae; k++) {
      const ce = fe + 0.08 + ((le - fe - 0.16) * k) / ae
      b.box(STEEL_GALV_INNER, oe - J, 0.018, se, (J + oe) / 2, ce, L - Z * 0.06, { r: [Z * R, 0, 0] })
    }
    for (const k of [J + 0.03, oe - 0.03, (J + oe) / 2]) {
      b.slab(STEEL_GALV_INNER, k - 0.03, fe, L - Z * 0.2, k + 0.03, le, L + Z * 0.06)
    }
    b.slab(STEEL_GALV_INNER, J, fe - 0.05, L - Z * 0.2, oe, fe, L + Z * 0.07)
    b.slab(STEEL_GALV_INNER, J, le, L - Z * 0.2, oe, le + 0.05, L + Z * 0.07)
  }

  // Roll-up door on an X wall (slats along Z).
  function rollDoorZ(
    L: number,
    Z: number,
    J: number,
    oe: number,
    fe: number,
    le: number,
    R = 0.5,
    I = 0.45,
    se = 0.26
  ): void {
    const ae = Math.max(1, Math.floor((le - fe - 0.1) / I))
    for (let k = 0; k <= ae; k++) {
      const ce = fe + 0.08 + ((le - fe - 0.16) * k) / ae
      b.box(STEEL_GALV_INNER, se, 0.018, oe - J, L - Z * 0.06, ce, (J + oe) / 2, { r: [0, 0, -Z * R] })
    }
    for (const k of [J + 0.03, oe - 0.03, (J + oe) / 2]) {
      b.slab(STEEL_GALV_INNER, L - Z * 0.2, fe, k - 0.03, L + Z * 0.06, le, k + 0.03)
    }
    b.slab(STEEL_GALV_INNER, L - Z * 0.2, fe - 0.05, J, L + Z * 0.07, fe, oe)
    b.slab(STEEL_GALV_INNER, L - Z * 0.2, le, J, L + Z * 0.07, le + 0.05, oe)
  }

  const N = 5.45
  const Q = 6.8
  for (let L = 0; L < BAYS.length - 1; L++) {
    const Z = BAYS[L]
    const J = BAYS[L + 1]
    if (L === 2) {
      wallX(shedZ1, 1, Z, DOOR_X.x0, 0, shedEave)
      wallX(shedZ1, 1, DOOR_X.x1, J, 0, shedEave)
      wallX(shedZ1, 1, DOOR_X.x0, DOOR_X.x1, DOOR_X.h, shedEave)
    } else {
      wallX(shedZ1, 1, Z, J, 0, N - 0.05)
      wallX(shedZ1, 1, Z, J, Q + 0.05, shedEave)
      rollDoorX(shedZ1, 1, Z + 0.15, J - 0.15, N, Q)
    }
  }
  wallX(shedZ0, -1, shedX0, shedX1, 0, shedEave)
  b.slab('paint_grey', 6.2, shedFloor, shedZ0 + WALL_THICKNESS, 7.2, 2.1, shedZ0 + WALL_THICKNESS + 0.04)
  b.slab('paint_grey', 6.2, 0, shedZ0 - 0.09, 7.2, 2.1, shedZ0 - 0.05)
  wallZ(shedX0, -1, shedZ0, shedZ1, 0, shedEave)
  wallZ(shedX1, 1, shedZ0, DOOR_Z.z0, 0, N - 0.05)

  const K = { z0: -15.55, z1: -13.35, y0: 3.3 }
  wallZ(shedX1, 1, DOOR_Z.z1, K.z0, 0, N - 0.05)
  wallZ(shedX1, 1, K.z1, shedZ1, 0, N - 0.05)
  wallZ(shedX1, 1, K.z0, K.z1, 0, K.y0)
  b.box(ROOF_MAT, 0.03, 1.5, 1.05, shedX1 + 0.2, K.y0 - 0.55, K.z0 + 0.5, { r: [0.25, 0.1, -0.22] })
  b.box(ROOF_MAT, 1, 0.03, 2, shedX1 + 1.3, 0.05, K.z0 + 1.6, { r: [0.02, 0.5, 0.03] })
  for (const L of [K.z0, K.z1]) {
    b.slab(STEEL_GALV, shedX1 - 0.16, K.y0, L - 0.03, shedX1 - 0.1, N - 0.05, L + 0.03)
  }
  wallZ(shedX1, 1, DOOR_Z.z0, DOOR_Z.z1, DOOR_Z.h, N - 0.05)
  wallZ(shedX1, 1, shedZ0, shedZ1, Q + 0.05, shedEave)
  for (const [L, Z] of [
    [shedZ0 + 0.3, -22.45],
    [-22.15, -16.85],
    [-16.55, shedZ1 - 0.3],
  ]) {
    rollDoorZ(shedX1, 1, L, Z, N, Q)
  }

  // Gable ends with the circular fan opening on the east end.
  const fanHole = { y: 8.02, r: 0.56 }
  function gable(L: number, Z: number, withHole: boolean): void {
    const layer = (depth: number, material: string, offset: number): void => {
      const geo = gableWallGeometry(
        shedZ0 - 0.05,
        shedZ1 + 0.05,
        shedEave - 0.02,
        shedRidge,
        shedZR,
        depth,
        withHole ? { y: fanHole.y, z: shedZR, r: fanHole.r } : undefined
      )
      b.add(placeGeometry(geo, [L + offset, 0, 0]), material)
    }
    layer(0.04, ROOF_MAT, Z > 0 ? 0.02 : -0.06)
    layer(0.03, ROOF_MAT_INNER, Z > 0 ? -0.13 : 0.1)
  }
  gable(shedX1, 1, true)
  gable(shedX0, -1, false)

  // Wall colliders.
  b.col(shedX0, 0, shedZ1 - WALL_THICKNESS, DOOR_X.x0, shedEave, shedZ1 + 0.06, 'metal')
  b.col(DOOR_X.x1, 0, shedZ1 - WALL_THICKNESS, shedX1, shedEave, shedZ1 + 0.06, 'metal')
  b.col(DOOR_X.x0, DOOR_X.h - 0.5, shedZ1 - 0.6, DOOR_X.x1, shedEave, shedZ1 + 0.06, 'metal')
  b.col(shedX0, 0, shedZ0 - 0.06, shedX1, shedEave, shedZ0 + WALL_THICKNESS, 'metal')
  b.col(shedX0 - 0.06, 0, shedZ0, shedX0 + WALL_THICKNESS, shedRidge, shedZ1, 'metal')
  b.col(shedX1 - WALL_THICKNESS, 0, shedZ0, shedX1 + 0.06, shedRidge, DOOR_Z.z0, 'metal')
  b.col(shedX1 - WALL_THICKNESS, 0, DOOR_Z.z1, shedX1 + 0.06, shedRidge, -15.55, 'metal')
  b.col(shedX1 - WALL_THICKNESS, 0, -13.35, shedX1 + 0.06, shedRidge, shedZ1, 'metal')
  b.col(shedX1 - WALL_THICKNESS, 0, -15.55, shedX1 + 0.06, 3.3, -13.35, 'metal')
  b.col(shedX1 - WALL_THICKNESS, 5.4, -15.55, shedX1 + 0.06, shedRidge, -13.35, 'metal')
  b.col(shedX1 - WALL_THICKNESS, DOOR_Z.h, DOOR_Z.z0, shedX1 + 0.06, shedRidge, DOOR_Z.z1, 'metal')

  // Roof panels with skylight gaps.
  const skylights: Skylight[] = []
  const bayWidth = (shedX1 - shedX0 + 0.6) / ROOF_SEGMENTS
  const bayStart = shedX0 - 0.3
  for (const side of ['S', 'N']) {
    const Z = side === 'S' ? 1 : -1
    const rot: [number, number, number] = [Z * slope, 0, 0]
    const cosA = Math.cos(slope)
    const sinA = Z * Math.sin(slope)
    for (let R = 0; R < 4; R++) {
      const I = ROOF_STEPS[R]
      const se = ROOF_STEPS[R + 1]
      const ae = (I + se) / 2
      const k = (se - I) * slopeLen
      const ce = shedZR + Z * halfSpan * (1 - ae)
      const ve = shedEave + rise * ae
      let idx = 0
      while (idx < ROOF_SEGMENTS) {
        if (SKYLIGHTS.some((s) => s[0] === side && s[1] === R && s[2] === idx)) {
          idx++
          continue
        }
        let end = idx
        while (
          end + 1 < ROOF_SEGMENTS &&
          !SKYLIGHTS.some((s) => s[0] === side && s[1] === R && s[2] === end + 1)
        ) {
          end++
        }
        const Pe = bayStart + idx * bayWidth
        const Re = bayStart + (end + 1) * bayWidth
        const Fe = (Pe + Re) / 2
        b.box(ROOF_MAT, Re - Pe, 0.04, k + 0.02, Fe, ve + cosA * 0.03, ce + sinA * 0.03, { r: rot })
        b.box(ROOF_MAT_INNER, Re - Pe, 0.02, k + 0.02, Fe, ve - cosA * 0.02, ce - sinA * 0.02, { r: rot })
        const ze = shedZR + Z * halfSpan * (1 - I)
        const We = shedZR + Z * halfSpan * (1 - se)
        b.col(
          Math.max(Pe, shedX0 - 0.3),
          shedEave + rise * Math.max(0, I) - 0.05,
          Math.min(ze, We),
          Re,
          shedEave + rise * se + 0.08,
          Math.max(ze, We),
          'metal',
          { noNav: true }
        )
        idx = end + 1
      }
    }
    for (const R of SKYLIGHTS) {
      if (R[0] !== side) continue
      const I = ROOF_STEPS[R[1]]
      const se = ROOF_STEPS[R[1] + 1]
      const ae = bayStart + R[2] * bayWidth
      const k = (I + se) / 2
      const ce = shedZR + Z * halfSpan * (1 - k)
      const ve = shedEave + rise * k
      skylights.push({
        x: ae + bayWidth / 2,
        y: ve,
        z: ce,
        w: bayWidth,
        d: (se - I) * halfSpan,
      })
      b.decal('leak_stain', 1.9, ae + bayWidth / 2 + 0.2, shedFloor + 0.004, ce, 'y+', R[2] * 1.7)
      b.box(STEEL_GALV, 0.05, 0.05, (se - I) * slopeLen, ae + 0.02, ve - cosA * 0.06, ce - sinA * 0.06, { r: rot })
      b.box(STEEL_GALV, 0.05, 0.05, (se - I) * slopeLen, ae + bayWidth - 0.02, ve - cosA * 0.06, ce - sinA * 0.06, {
        r: rot,
      })
    }
    for (const R of [0.03, 0.2, 0.37, 0.54, 0.71, 0.88, 0.985]) {
      const I = shedZR + Z * halfSpan * (1 - R)
      const se = shedEave + rise * R
      b.box(STEEL_GALV, shedX1 - shedX0 - 0.3, 0.17, 0.06, (shedX0 + shedX1) / 2, se - cosA * 0.13, I - sinA * 0.13, { r: rot })
    }
    const le = shedZR + Z * (halfSpan + 0.38)
    b.slab(STEEL_GALV_INNER, shedX0 - 0.3, shedEave - 0.22, Math.min(le, le + Z * 0.16), shedX1 + 0.3, shedEave - 0.08, Math.max(le, le + Z * 0.16))
    b.slab(
      STEEL_GALV_INNER,
      shedX0 - 0.3,
      shedEave - 0.22,
      Math.min(le - Z * 0.05, le + Z * 0.21),
      shedX1 + 0.3,
      shedEave - 0.19,
      Math.max(le - Z * 0.05, le + Z * 0.21)
    )
    for (let R = 0; R < BAYS.length; R++) {
      if (side === 'S' && (R === 2 || R === 3)) continue
      const I = Math.min(shedX1 - 0.5, Math.max(shedX0 + 0.5, BAYS[R])) + 0.42
      const se = shedZR + Z * (halfSpan + 0.13)
      b.cyl(STEEL_GALV_INNER, 0.055, shedEave - 0.4, I, (shedEave - 0.4) / 2 + 0.2, se, { seg: 8 })
      b.rod(STEEL_GALV_INNER, [I, shedEave - 0.2, se], [I, shedEave - 0.12, le + Z * 0.08], 0.05)
      for (const ae of [1.6, 3.6, 5.6]) b.box(STEEL_GALV_INNER, 0.16, 0.04, 0.14, I, ae, se - Z * 0.02)
      b.rod(STEEL_GALV_INNER, [I, 0.2, se], [I + 0.02, 0.06, se + Z * 0.22], 0.055)
    }
  }
  for (const L of [-1, 1]) {
    b.box(STEEL_GALV_INNER, shedX1 - shedX0 + 0.7, 0.03, 0.34, (shedX0 + shedX1) / 2, shedRidge + 0.03, shedZR + L * 0.15, { r: [L * slope, 0, 0] })
  }
  for (const L of [shedX0 - 0.31, shedX1 + 0.31]) {
    for (const Z of [-1, 1]) {
      b.box(STEEL_GALV_INNER, 0.04, 0.22, slopeLen + 0.4, L, (shedEave + shedRidge) / 2 - 0.05, shedZR + Z * (halfSpan / 2 + 0.1), {
        r: [Z * slope, 0, 0],
      })
    }
  }

  // Columns, beams and bracing.
  const columnZ = [shedZ1 - WALL_THICKNESS - 0.24, shedZ0 + WALL_THICKNESS + 0.24]
  for (let L = 0; L < BAYS.length; L++) {
    const Z = L === 0 ? shedX0 + WALL_THICKNESS + 0.12 : L === BAYS.length - 1 ? shedX1 - WALL_THICKNESS - 0.12 : BAYS[L]
    for (const J of columnZ) {
      b.ibeam(PAINT_GREY, 'y', shedEave - 0.35, Z, shedFloor + (shedEave - 0.35) / 2, J, { depth: 0.46, width: 0.22, depthAxis: 'z' })
      b.box(STEEL_DARK, 0.36, 0.03, 0.62, Z, shedFloor + 0.015, J)
      b.col(Z - 0.12, 0, J - 0.24, Z + 0.12, shedEave, J + 0.24, 'metal')
    }
    for (const J of [1, -1]) {
      const oe = shedZR + (J * halfSpan) / 2 - J * 0.14
      const fe = shedEave + rise / 2 - 0.42
      b.ibeam(PAINT_GREY, 'z', slopeLen - 0.5, Z, fe, oe, { depth: 0.4, width: 0.2, depthAxis: 'y', r: [J * slope, 0, 0] })
      b.box(PAINT_GREY, 0.014, 0.5, 1.5, Z, shedEave - 0.55, shedZR + J * (halfSpan - WALL_THICKNESS - 0.9), { r: [J * (slope + 0.22), 0, 0] })
      b.box(PAINT_GREY, 0.2, 0.02, 1.55, Z, shedEave - 0.82, shedZR + J * (halfSpan - WALL_THICKNESS - 0.95), { r: [J * (slope + 0.42), 0, 0] })
    }
    b.box(PAINT_GREY, 0.22, 0.5, 0.03, Z, shedRidge - 0.55, shedZR)
  }
  for (const L of [shedX0 + WALL_THICKNESS + 0.12, shedX1 - WALL_THICKNESS - 0.12]) {
    for (const Z of [-22.3, -16.7]) {
      const J = roofY(Z) - 0.55
      b.ibeam(PAINT_GREY, 'y', J, L, shedFloor + J / 2, Z, { depth: 0.3, width: 0.18, depthAxis: 'x' })
      b.col(L - 0.16, 0, Z - 0.1, L + 0.16, J, Z + 0.1, 'metal')
    }
  }
  for (const L of columnZ) {
    const Z = L > shedZR ? 1 : -1
    for (const J of [2.3, 3.7, 5.15]) {
      if (Z > 0) {
        b.slab(STEEL_GALV, shedX0 + 0.3, J - 0.08, shedZ1 - 0.2, DOOR_X.x0 - 0.2, J + 0.08, shedZ1 - 0.14)
        b.slab(STEEL_GALV, DOOR_X.x1 + 0.2, J - 0.08, shedZ1 - 0.2, shedX1 - 0.3, J + 0.08, shedZ1 - 0.14)
      } else {
        b.slab(STEEL_GALV, shedX0 + 0.3, J - 0.08, shedZ0 + 0.14, shedX1 - 0.3, J + 0.08, shedZ0 + 0.2)
      }
    }
    b.box(PAINT_GREY, shedX1 - shedX0 - 0.6, 0.14, 0.14, (shedX0 + shedX1) / 2, shedEave - 0.25, L)
  }
  for (const L of [shedX0 + 0.17, shedX1 - 0.17]) {
    for (const Z of [2.3, 3.7, 5.15]) {
      if (L > 0) {
        b.slab(STEEL_GALV, L - 0.03, Z - 0.08, shedZ0 + 0.3, L + 0.03, Z + 0.08, DOOR_Z.z0 - 0.2)
        b.slab(STEEL_GALV, L - 0.03, Z - 0.08, DOOR_Z.z1 + 0.2, L + 0.03, Z + 0.08, shedZ1 - 0.3)
      } else {
        b.slab(STEEL_GALV, L - 0.03, Z - 0.08, shedZ0 + 0.3, L + 0.03, Z + 0.08, shedZ1 - 0.3)
      }
    }
  }
  for (const [L, Z] of [
    [BAYS[0] + 0.4, BAYS[1]],
    [BAYS[4], BAYS[5] - 0.4],
  ]) {
    for (const J of columnZ) {
      b.rod(STEEL_GALV, [L, 1.35, J], [Z, 5.3, J], 0.016)
      b.rod(STEEL_GALV, [Z, 1.35, J + 0.04], [L, 5.3, J + 0.04], 0.016)
    }
    for (const J of [1, -1]) {
      const oe = shedZR + J * (halfSpan - 0.6)
      const fe = -0.3
      b.rod(STEEL_GALV, [L, shedEave + fe + 0.1, oe], [Z, shedRidge + fe - 0.1, shedZR + J * 0.3], 0.014)
      b.rod(STEEL_GALV, [Z, shedEave + fe + 0.1, oe], [L, shedRidge + fe - 0.1, shedZR + J * 0.3], 0.014)
    }
  }

  // Main door frame (south wall).
  {
    const L = shedZ1 - WALL_THICKNESS
    for (const Z of [DOOR_X.x0 - 0.07, DOOR_X.x1 + 0.07]) {
      b.slab(STEEL_DARK, Z - 0.07, shedFloor, L - 0.16, Z + 0.07, DOOR_X.h + 0.75, shedZ1 + 0.07)
      b.slab('hazard_stripes', Z - 0.11, shedFloor, L - 0.2, Z + 0.11, 1.3, shedZ1 + 0.1, { bevel: 0.01 })
    }
    b.slab(STEEL_DARK, DOOR_X.x0 - 0.2, DOOR_X.h, L - 0.1, DOOR_X.x1 + 0.2, DOOR_X.h + 0.14, shedZ1 + 0.08)
    b.slab(STEEL_GALV, DOOR_X.x0 - 0.25, DOOR_X.h + 0.78, L - 0.72, DOOR_X.x1 + 0.25, DOOR_X.h + 0.81, L)
    b.slab(STEEL_GALV, DOOR_X.x0 - 0.25, DOOR_X.h + 0.3, L - 0.72, DOOR_X.x1 + 0.25, DOOR_X.h + 0.81, L - 0.69)
    for (const Z of [DOOR_X.x0 - 0.24, DOOR_X.x1 + 0.24]) {
      b.slab(STEEL_GALV, Z - 0.012, DOOR_X.h + 0.05, L - 0.72, Z + 0.012, DOOR_X.h + 0.81, L)
    }
    b.cyl(ROOF_MAT_INNER, 0.3, DOOR_X.x1 - DOOR_X.x0 + 0.3, (DOOR_X.x0 + DOOR_X.x1) / 2, DOOR_X.h + 0.44, L - 0.36, {
      axis: 'x',
      seg: 18,
    })
    b.cyl(STEEL_DARK, 0.05, DOOR_X.x1 - DOOR_X.x0 + 0.46, (DOOR_X.x0 + DOOR_X.x1) / 2, DOOR_X.h + 0.44, L - 0.36, {
      axis: 'x',
      seg: 8,
    })
    b.slab(ROOF_MAT_INNER, DOOR_X.x0 + 0.02, DOOR_X.h - 0.42, L - 0.09, DOOR_X.x1 - 0.02, DOOR_X.h + 0.42, L - 0.06)
    b.slab('hazard_stripes', DOOR_X.x0 + 0.02, DOOR_X.h - 0.52, L - 0.12, DOOR_X.x1 - 0.02, DOOR_X.h - 0.42, L - 0.03)
    b.slab(STEEL_DARK, DOOR_X.x1 + 0.28, DOOR_X.h + 0.2, L - 0.6, DOOR_X.x1 + 0.7, DOOR_X.h + 0.7, L - 0.15, { bevel: 0.02 })
    b.rod(STEEL_DARK, [DOOR_X.x1 + 0.5, DOOR_X.h + 0.2, L - 0.3], [DOOR_X.x1 + 0.5, 1.2, L - 0.3], 0.008)
    for (const Z of [DOOR_X.x0 - 0.45, DOOR_X.x1 + 0.45]) {
      b.place('bollard_post', Z, shedZ1 + 0.55, 0, { seed: 5 })
    }
  }

  // Side door frame (east wall).
  {
    const L = shedX1 + 0.12
    const Z = DOOR_Z.z0 - 0.25
    const J = Z - 5.1
    b.slab(ROOF_MAT, L, 0.12, J, L + 0.05, DOOR_Z.h + 0.1, Z)
    for (const oe of [J, Z, (J + Z) / 2]) {
      b.slab(STEEL_GALV_INNER, L - 0.02, 0.1, oe - 0.05, L + 0.09, DOOR_Z.h + 0.12, oe + 0.05)
    }
    for (const oe of [0.14, DOOR_Z.h + 0.08, DOOR_Z.h * 0.5]) {
      b.slab(STEEL_GALV_INNER, L - 0.02, oe - 0.05, J, L + 0.09, oe + 0.05, Z)
    }
    b.rod(STEEL_GALV_INNER, [L + 0.02, 0.2, J + 0.1], [L + 0.02, DOOR_Z.h, (J + Z) / 2], 0.02)
    b.rod(STEEL_GALV_INNER, [L + 0.02, 0.2, Z - 0.1], [L + 0.02, DOOR_Z.h, (J + Z) / 2], 0.02)
    b.slab(STEEL_DARK, L - 0.04, DOOR_Z.h + 0.16, J - 0.2, L + 0.12, DOOR_Z.h + 0.3, DOOR_Z.z1 + 0.3)
    b.slab(STEEL_DARK, shedX1 - WALL_THICKNESS - 0.02, shedFloor, DOOR_Z.z0 - 0.12, shedX1 + 0.08, DOOR_Z.h + 0.1, DOOR_Z.z0)
    b.slab(STEEL_DARK, shedX1 - WALL_THICKNESS - 0.02, shedFloor, DOOR_Z.z1, shedX1 + 0.08, DOOR_Z.h + 0.1, DOOR_Z.z1 + 0.12)
    b.slab(STEEL_DARK, shedX1 - WALL_THICKNESS - 0.02, DOOR_Z.h, DOOR_Z.z0 - 0.12, shedX1 + 0.08, DOOR_Z.h + 0.12, DOOR_Z.z1 + 0.12)
    for (const oe of [DOOR_Z.z0 - 0.06, DOOR_Z.z1 + 0.06]) {
      b.slab('hazard_stripes', shedX1 - WALL_THICKNESS - 0.05, shedFloor, oe - 0.1, shedX1 + 0.1, 1.3, oe + 0.1, { bevel: 0.01 })
    }
    b.col(L - 0.05, 0, J, L + 0.12, DOOR_Z.h + 0.3, Z, 'metal')
    b.place('bollard_post', shedX1 + 0.6, DOOR_Z.z0 - 0.4, 0, { seed: 6 })
  }

  // Exhaust fan (dynamic — rendered separately so it can spin).
  const fan = { x: shedX1 - 0.05, y: fanHole.y, z: shedZR }
  {
    const ring = torusGeometry(fanHole.r + 0.02, 0.05, 8, 28)
    b.add(placeGeometry(ring, [shedX1 + 0.04, fanHole.y, shedZR], [0, Math.PI / 2, 0]), STEEL_GALV_INNER)
    const ring2 = torusGeometry(fanHole.r + 0.02, 0.035, 6, 28)
    b.add(placeGeometry(ring2, [shedX1 - 0.16, fanHole.y, shedZR], [0, Math.PI / 2, 0]), STEEL_GALV)
    for (const fe of [0.4, 0.4 + Math.PI / 2]) {
      b.rod(
        STEEL_GALV_INNER,
        [shedX1 + 0.1, fanHole.y - Math.sin(fe) * fanHole.r, shedZR - Math.cos(fe) * fanHole.r],
        [shedX1 + 0.1, fanHole.y + Math.sin(fe) * fanHole.r, shedZR + Math.cos(fe) * fanHole.r],
        0.012
      )
    }
    for (const fe of [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3]) {
      b.rod(
        STEEL_GALV,
        [shedX1 - 0.18, fanHole.y + Math.sin(fe) * fanHole.r, shedZR + Math.cos(fe) * fanHole.r],
        [shedX1 - 0.18, fanHole.y, shedZR],
        0.014
      )
    }
    b.cyl(STEEL_DARK, 0.13, 0.26, shedX1 - 0.22, fanHole.y, shedZR, { axis: 'x', seg: 12 })
  }

  // Ceiling lamps.
  const lampMat = b.emissive(16757864, 7)
  const aluminium = 'aluminium'
  const lampPositions: Array<[number, number]> = []
  for (const L of [-15.4, -23.6]) {
    for (const Z of [-13.6, -8.5, -3.5, 2.6, 8.6]) {
      if (L < -20 && Z < -10) continue
      lampPositions.push([Z, L])
    }
  }
  for (const [L, Z] of lampPositions) {
    const J = roofY(Z) - 0.3
    const oe = 6.05
    b.rod(STEEL_DARK, [L, J, Z], [L, oe + 0.3, Z], 0.012)
    b.cyl(aluminium, 0.33, 0.3, L, oe + 0.15, Z, { rTop: 0.09, seg: 14 })
    b.cyl(STEEL_DARK, 0.09, 0.14, L, oe + 0.37, Z, { seg: 10 })
    b.cyl(lampMat, 0.24, 0.02, L, oe + 0.02, Z, { seg: 14 })
  }
  const lights: ShedLight[] = []
  for (const [L, Z] of [
    [-8.5, -15.4],
    [2.6, -15.4],
    [-3.5, -23.6],
    [8.6, -23.6],
  ]) {
    lights.push({ x: L, y: 5.75, z: Z, color: 16761994, intensity: 34, distance: 13 })
  }

  // Mezzanine office.
  {
    const Z = shedX0 + WALL_THICKNESS + 0.02
    const J = -10.25
    const oe = shedZ0 + WALL_THICKNESS + 0.02
    const fe = -23.75
    b.slab('diamond_plate', Z, 2.6 - 0.1, oe, J, 2.6, fe)
    for (const Te of [Z + 0.1, -13, J - 0.08]) {
      b.slab(PAINT_GREY, Te - 0.07, 2.6 - 0.3, oe, Te + 0.07, 2.6 - 0.1, fe)
    }
    for (const [Te, Pe] of [
      [J - 0.08, fe - 0.08],
      [J - 0.08, oe + 0.3],
      [-13, fe - 0.08],
    ]) {
      b.box(PAINT_GREY, 0.14, 2.6 - 0.1, 0.14, Te, (2.6 - 0.1) / 2, Pe, { bevel: 0.01 })
      b.col(Te - 0.08, 0, Pe - 0.08, Te + 0.08, 2.6, Pe + 0.08, 'metal', { noNav: true })
    }
    const le = 'paint_white'
    const R = 'glass_dirty'
    const I = Z + 0.05
    const se = J - 0.05
    const ae = oe + 0.05
    const k = fe - 0.05
    const ce = 5
    const wall = (Te: number, Pe: number, Re: string, Fe = 0.07): void => {
      b.slab(Re, I, Te, k - Fe, se, Pe, k)
      b.slab(Re, se - Fe, Te, ae, se, Pe, k - Fe)
    }
    wall(2.6, 3.5, le)
    wall(4.45, ce, le)
    wall(3.5, 4.45, R, 0.02)
    for (const Te of [I + 0.04, -14.2, -12.9, -11.75, se - 0.04]) {
      b.slab(le, Te - 0.04, 3.5, k - 0.07, Te + 0.04, 4.45, k)
    }
    for (const Te of [ae + 0.04, -26.3, -25, k - 0.04]) {
      b.slab(le, se - 0.07, 3.5, Te - 0.04, se, 4.45, Te + 0.04)
    }
    b.slab('paint_grey', -11.65, 2.6, k - 0.01, -10.75, 4.6, k + 0.03)
    b.slab(le, I, ce, ae, se + 0.1, ce + 0.08, k + 0.1)
    b.slab('wood_dark', I + 0.2, 3.3, ae + 0.3, se - 0.3, 3.36, ae + 1)
    b.slab(STEEL_DARK, -13.4, 3.36, ae + 0.5, -12.7, 3.8, ae + 0.56)
    b.box(b.emissive(13624063, 2.4), 1.2, 0.04, 0.14, -13, ce - 0.05, -25.8)
    b.box(b.emissive(10473727, 1.6), 0.6, 0.36, 0.01, -13.05, 3.6, ae + 0.59)
    b.col(I, 2.6 - 0.12, ae, se, ce + 0.08, k, 'metal', { noNav: true })
    b.col(Z, 2.6 - 0.12, oe, J, 2.6, fe, 'metal', { noNav: true })
    const _e = fe + 0.6
    b.catwalk(-14.25, _e, 0, 2.6 - 0.05, { seed: 2 }, [false, true])
    b.catwalk(-11.25, _e, 0, 2.6 - 0.05, { seed: 3 }, [false, true])
    for (const Te of [-15.6, -12.75, -9.85]) {
      b.box(PAINT_GREY, 0.1, 2.6 - 0.12, 0.1, Te, (2.6 - 0.12) / 2, _e + 0.5, { bevel: 0.01 })
    }
    b.slab(PAINT_GREY, -15.75, 2.6 - 0.26, _e + 0.44, -9.75, 2.6 - 0.12, _e + 0.56)
    b.stairs(-8.25, _e, Math.PI, 0, { seed: 4 })
    b.metalRects.push([Z, oe, -6.7, _e + 0.6])
  }

  // Workbench.
  {
    const J = shedZ1 - WALL_THICKNESS - 0.05
    const oe = J - 0.75
    b.slab('wood_dark', 1.6, 0.88, oe, 5, 0.94, J, { bevel: 0.012 })
    for (const fe of [1.6 + 0.06, 5 - 0.06, (1.6 + 5) / 2]) {
      for (const le of [oe + 0.06, J - 0.06]) {
        b.box(STEEL_DARK, 0.05, 0.86, 0.05, fe, shedFloor + 0.43, le)
      }
    }
    b.slab(STEEL_DARK, 1.6 + 0.04, 0.2, oe + 0.06, 5 - 0.04, 0.23, J - 0.04)
    b.slab('paint_grey', 1.6 + 0.1, 0.55, oe + 0.04, 1.6 + 1.3, 0.86, J - 0.05, { bevel: 0.01 })
    b.slab('wood_pallet', 1.6, 1.25, J - 0.02, 5, 2.3, J + 0.01)
    for (let fe = 0; fe < 7; fe++) {
      b.rod(
        STEEL_GALV,
        [1.6 + 0.3 + fe * 0.42, 1.5 + (fe % 3) * 0.12, J - 0.04],
        [1.6 + 0.3 + fe * 0.42, 2.05 + (fe % 2) * 0.1, J - 0.04],
        0.012 + (fe % 2) * 0.006
      )
    }
    b.box(STEEL_DARK, 0.16, 0.14, 0.3, 5 - 0.5, 1.01, oe + 0.2, { bevel: 0.015 })
    b.box(STEEL_GALV, 0.03, 0.03, 0.34, 5 - 0.5, 1.1, oe + 0.12)
    b.box('paint_red', 0.45, 0.22, 0.24, 1.6 + 1.9, 1.05, oe + 0.35, { bevel: 0.02, r: [0, 0.3, 0] })
    b.slab(STEEL_DARK, 1.6, 2.5, J - 0.3, 5, 2.53, J)
    b.box(b.emissive(16773328, 3), 5 - 1.6 - 0.4, 0.03, 0.1, (1.6 + 5) / 2, 2.48, J - 0.18)
    b.col(1.6, 0, oe, 5, 0.94, J, 'wood')
  }

  // Gantry crane.
  {
    for (const fe of [-1, 1]) {
      const le = -11.6 + (fe * 2.6) / 2
      b.rod('paint_yellow', [le, shedFloor, -17.6 - 0.9], [le, 3.3, -17.6], 0.045)
      b.rod('paint_yellow', [le, shedFloor, -17.6 + 0.9], [le, 3.3, -17.6], 0.045)
      b.rod('paint_yellow', [le, 1, -17.6 - 0.62], [le, 1, -17.6 + 0.62], 0.03)
      for (const R of [-17.6 - 0.9, -17.6 + 0.9]) {
        b.cyl(STEEL_DARK, 0.07, 0.1, le, shedFloor + 0.05, R, { axis: 'x', seg: 8 })
      }
    }
    b.ibeam('paint_yellow', 'x', 2.6 + 0.5, -11.6, 3.3 + 0.1, -17.6, { depth: 0.22, width: 0.14 })
    b.box(STEEL_DARK, 0.3, 0.26, 0.24, -11.6 + 0.2, 3.3 - 0.14, -17.6, { bevel: 0.02 })
    b.rod(STEEL_GALV, [-11.6 + 0.2, 3.3 - 0.26, -17.6], [-11.6 + 0.2, 1.75, -17.6], 0.012)
    b.rod(STEEL_GALV, [-11.6 + 0.32, 3.3 - 0.26, -17.6], [-11.6 + 0.34, 2.2, -17.6 + 0.02], 0.008)
    b.box(STEEL_DARK, 0.85, 0.5, 0.55, -11.6 + 0.2, 1.42, -17.6, { bevel: 0.03, r: [0, 0.2, 0.05] })
    b.box('steel_worn', 0.7, 0.16, 0.42, -11.6 + 0.2, 1.74, -17.6, { bevel: 0.02, r: [0, 0.2, 0.05] })
    b.cyl('steel_bare', 0.16, 0.12, -11.6 - 0.28, 1.4, -17.6 - 0.08, { axis: 'x', seg: 12 })
    b.col(-11.6 - 2.6 / 2 - 0.1, 0, -17.6 - 0.35, -11.6 + 2.6 / 2 + 0.1, 1.9, -17.6 + 0.35, 'metal')
  }

  // Shelf racks and clutter.
  const V = Math.PI / 2
  const Y = (name: string, x: number, z: number, yaw: number, opts: Record<string, unknown>, yy = shedFloor, extra?: { noCol?: boolean }) =>
    b.place(name, x, z, yaw, opts, yy, extra)
  for (const L of [-8.4, -5.6, -2.8, 2.8, 5.6, 8.4]) {
    Y('shelf_rack', L, shedZ0 + WALL_THICKNESS + 0.62, 0, { seed: Math.round(L * 7 + 90) })
  }
  for (const L of [2.8, 5.6, 8.4]) {
    Y('shelf_rack', L, -23.45, 0, { seed: Math.round(L * 5 + 40) })
  }
  Y('pallet_stack', 0, -26.9, 0.1, { seed: 3 })
  Y('cardboard_boxes', -0.05, -26.9, 0.5, { seed: 4 }, shedFloor + 1.15, { noCol: true })
  Y('crate_stack', 2.9, -15.9, 0.12, { seed: 11 })
  Y('crate_wood', 4.15, -16.3, -0.25, { seed: 12 })
  Y('pallet_stack', 2, -17.3, 1.45, { seed: 13 })
  Y('ibc_tote', 6.9, -19.6, 0.1, { seed: 14 })
  Y('barrel', 7.9, -18.5, 0, { seed: 15, color: 'blue' })
  Y('barrel', 6, -18.4, 0.6, { seed: 16, color: 'red' })
  Y('ibc_tote', -7.6, -16.4, -0.08, { seed: 17 })
  Y('barrel', -8.6, -15.3, 0, { seed: 18 })
  Y('barrel', -7.9, -15, 0.9, { seed: 19, color: 'yellow' })
  Y('sandbags', 10.2, -16.4, V + 0.05, { seed: 20 })
  Y('forklift', 8.3, -13.9, 2.75, { seed: 21 })
  Y('toolbox_cart', 6, -12.2, 0.15, { seed: 22 })
  Y('gas_cylinders', 10.9, -11.9, 0, { seed: 23 })
  Y('tarp_cargo', -13.2, -13.2, 0.12, { seed: 24 })
  Y('tire_stack', -15, -15.6, 0, { seed: 25 })
  Y('tire_stack', -14.9, -16.6, 0.4, { seed: 26 })
  Y('cardboard_boxes', -14.6, -26.6, 0.2, { seed: 27 })
  Y('crate_wood', -12.4, -26.9, -0.1, { seed: 28 })
  Y('barrel', -10.9, -27, 0, { seed: 29, color: 'green' })
  Y('crate_wood', -14.7, -24.6, 0.3, { seed: 30 })
  Y('jerry_can', -9.3, -12, 0.4, { seed: 31 })
  Y('jerry_can', -9.7, -12.1, 1.2, { seed: 32 })
  Y('pallet', 10.6, -13.6, 0.2, { seed: 33 })
  Y('cardboard_boxes', 10.6, -13.6, 0.3, { seed: 34 }, 0.17)
  Y('traffic_cone', -6.6, -12.2, 0, { seed: 35 })
  Y('traffic_cone', -0.4, -12.3, 0, { seed: 36 })
  b.tube(
    'rubber',
    [
      [1.7, 0.9, -11.9],
      [1.4, 0.4, -12.3],
      [1.2, 0.06, -13.2],
      [2.4, 0.055, -14],
      [1, 0.055, -14.9],
      [-0.8, 0.055, -14.4],
      [-1.6, 0.055, -15.6],
    ],
    0.018
  )
  b.slab(STEEL_DARK, 7.2, shedFloor, -14.6, 8.4, shedFloor + 0.04, -13.6)
  b.decal('oil_stain', 2.2, 7.6, shedFloor + 0.004, -15.2, 'y+', 0.6)
  b.decal('oil_stain', 1.6, -3.8, shedFloor + 0.004, -13.6, 'y+', 2.1)
  b.decal('hazard_voltage', 0.5, -1.25, 1.9, shedZ1 - WALL_THICKNESS - 0.142, 'z-')
  b.decal('caution_stripes', 2.4, -3.5, shedFloor + 0.004, -11.9, 'y+', 0)

  return {
    skylights,
    lights,
    relayPos: { x: -2, y: shedFloor, z: -19.5 },
    fan,
  }
}