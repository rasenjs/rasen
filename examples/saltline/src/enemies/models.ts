/**
 * Enemy models — ported from the original `src/enemies/models.js`.
 *
 * The original names are swapped relative to the game's enemy names:
 * `createWalkerModel` is the legged hound and `createDroneModel` is the flying
 * gull. The geometry, bone hierarchy and per-part tints are kept identical.
 */

import type { MeshGeometry } from '../tools/geometry.ts'
import { mergeGeometries } from '../tools/geometry.ts'
import {
  beveledBoxGeometry,
  coneGeometry,
  cylinderBetween,
  cylinderGeometry,
  latheGeometry,
  ringGeometry,
  sphereGeometry,
  torusGeometry,
  transformGeometry,
  tubeGeometry,
} from './geometry.ts'
import { RigBuilder, glowMaterial, type RigDef } from './rig.tsx'

const HALF_PI = Math.PI / 2

/** Per-part linear RGB tint multiplied into the base material. */
type Tint = readonly [number, number, number]

/** Shared part tints (the original's minified tint constants). */
const armorWhiteTint: Tint = [1.15, 1.15, 1.15]
const panelLightTint: Tint = [0.95, 0.96, 0.97]
const hazardOrangeTint: Tint = [1, 0.34, 0.08]
const darkTrimTint: Tint = [0.1, 0.11, 0.12]
const cableDarkTint: Tint = [0.035, 0.035, 0.038]
const warningAmberTint: Tint = [1, 0.7, 0.07]
const bareMetalTint: Tint = [1, 1, 1]
const boltSteelTint: Tint = [2.4, 2.5, 2.6]
const gunmetalTint: Tint = [0.45, 0.46, 0.48]
const brightSteelTint: Tint = [9, 9, 9.6]
const brassTint: Tint = [5.5, 4, 1.6]

/** Beveled box with the model's default 8 mm chamfer. */
const bevelBox = (w: number, h: number, d: number, bevel = 0.008): MeshGeometry =>
  beveledBoxGeometry(w, h, d, bevel)

/** Translate a geometry to `(x, y, z)` and rotate it by Euler `(rx, ry, rz)`. */
const place = (
  geo: MeshGeometry,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  s: number | [number, number, number] = 1
): MeshGeometry => transformGeometry(geo, { p: [x, y, z], r: [rx, ry, rz], s })

/** Cylinder centred on the origin with its axis along Y. */
const cylinderY = (rt: number, rb: number, h: number, seg = 12): MeshGeometry =>
  cylinderGeometry(rt, rb, h, seg)

/** Cylinder centred on the origin with its axis along X. */
const cylinderX = (rt: number, rb: number, h: number, seg = 12): MeshGeometry =>
  transformGeometry(cylinderGeometry(rt, rb, h, seg), { r: [0, 0, -HALF_PI] })

/** Cylinder centred on the origin with its axis along Z. */
const cylinderZ = (rt: number, rb: number, h: number, seg = 12): MeshGeometry =>
  transformGeometry(cylinderGeometry(rt, rb, h, seg), { r: [HALF_PI, 0, 0] })

/** Cylinder strut spanning two points. */
const rodBetween = (
  a: [number, number, number],
  b: [number, number, number],
  rt: number,
  rb = rt,
  seg = 8
): MeshGeometry => cylinderBetween(a, b, rt, rb, seg)

/** UV sphere with optional per-axis scale. */
const ellipsoid = (
  r: number,
  ws = 14,
  hs = 10,
  sx = 1,
  sy = 1,
  sz = 1
): MeshGeometry => sphereGeometry(r, ws, hs, [sx, sy, sz])

const boltX = (x: number, y: number, z: number): MeshGeometry =>
  place(cylinderX(0.0075, 0.0075, 0.006, 6), x, y, z)
const boltY = (x: number, y: number, z: number): MeshGeometry =>
  place(cylinderY(0.0075, 0.0075, 0.006, 6), x, y, z)
const boltZ = (x: number, y: number, z: number): MeshGeometry =>
  place(cylinderZ(0.0075, 0.0075, 0.006, 6), x, y, z)

// ---------------------------------------------------------------------------
// Hound (the original's `createWalkerModel`)
// ---------------------------------------------------------------------------

/** Hound skeleton dimensions and leg placement (metres). */
export const HOUND_MODEL = {
  stand: 0.72,
  thighLength: 0.4,
  shinLength: 0.42,
  hipOffset: 0.075,
  hipX: 0.165,
  hipY: -0.01,
  hipZ: 0.4,
  footX: 0.275,
  footZ: [0.37, 0.37, -0.42, -0.42] as const,
  legs: ['FL', 'FR', 'RL', 'RR'] as const,
  side: [1, -1, 1, -1] as const,
  fore: [1, 1, -1, -1] as const,
  muzzle: [0, 0, 0.43] as const,
  eye: [0, 0, 0.14] as const,
  footR: 0.046,
}

let houndRig: RigDef | null = null

/** Build (once) the hound's bone hierarchy and per-material geometry parts. */
export function getHoundRig(): RigDef {
  if (houndRig) return houndRig
  const model = HOUND_MODEL
  const rig = new RigBuilder()
  rig.bone('root', null, 0, 0, 0)
  rig.bone('body', 'root', 0, model.stand, 0)
  rig.bone('neck', 'body', 0, 0.06, 0.49)
  rig.bone('head', 'neck', 0, 0.13, 0.12)
  rig.bone('turret', 'body', 0, 0.152, -0.03)
  rig.bone('gun', 'turret', 0, 0.095, 0.02)
  rig.bone('antenna', 'body', -0.105, 0.15, -0.46)
  rig.bone('beacon', 'body', 0.105, 0.2, -0.455)
  for (let leg = 0; leg < 4; leg++) {
    const legName = model.legs[leg]
    const sideSign = model.side[leg]
    rig.bone('abd' + legName, 'body', sideSign * model.hipX, model.hipY, model.fore[leg] * model.hipZ)
    rig.bone('thigh' + legName, 'abd' + legName, sideSign * model.hipOffset, 0, 0)
    rig.bone('shin' + legName, 'thigh' + legName, 0, -model.thighLength, 0)
  }

  const shell = (bone: string, geo: MeshGeometry, tint: Tint): void => {
    rig.add(bone, 'armor_white', geo, tint, true)
  }
  const metal = (bone: string, geo: MeshGeometry, tint: Tint): void => {
    rig.add(bone, 'gunmetal', geo, tint, true)
  }
  const glow = (bone: string, geo: MeshGeometry, tint: Tint): void => {
    rig.add(bone, glowMaterial(tint), geo)
  }

  metal('body', place(bevelBox(0.27, 0.2, 0.98, 0.02), 0, -0.01, 0), gunmetalTint)
  shell('body', place(bevelBox(0.35, 0.05, 0.3, 0.014), 0, 0.125, 0.33), armorWhiteTint)
  shell('body', place(bevelBox(0.35, 0.05, 0.36, 0.014), 0, 0.125, -0.012), armorWhiteTint)
  shell('body', place(bevelBox(0.1, 0.052, 0.36, 0.01), 0, 0.126, -0.012), panelLightTint)
  for (const n of [-0.15, 0.15]) {
    for (const s of [0.21, 0.45, -0.17, 0.145]) {
      metal('body', boltY(n, 0.152, s), boltSteelTint)
    }
  }
  metal('body', place(bevelBox(0.31, 0.03, 0.25, 0.006), 0, 0.112, -0.335), bareMetalTint)
  for (let n = 0; n < 10; n++) {
    metal('body', place(bevelBox(0.007, 0.062, 0.225, 0.002), -0.126 + n * 0.028, 0.155, -0.335), boltSteelTint)
  }
  metal('body', place(bevelBox(0.3, 0.012, 0.02, 0.003), 0, 0.186, -0.24), gunmetalTint)
  metal('body', place(bevelBox(0.3, 0.012, 0.02, 0.003), 0, 0.186, -0.43), gunmetalTint)
  for (const n of [1, -1]) {
    shell('body', place(bevelBox(0.032, 0.15, 0.31, 0.012), n * 0.15, 0.022, -0.075), armorWhiteTint)
    shell('body', place(bevelBox(0.032, 0.15, 0.135, 0.012), n * 0.15, 0.022, 0.1625), panelLightTint)
    metal(
      'body',
      tubeGeometry(
        [
          [n * 0.168, 0.06, 0.125],
          [n * 0.182, 0.06, 0.135],
          [n * 0.182, 0.06, 0.19],
          [n * 0.168, 0.06, 0.2],
        ],
        0.005,
        5
      ),
      boltSteelTint
    )
    shell('body', place(bevelBox(0.034, 0.016, 0.135, 0.004), n * 0.151, -0.035, 0.1625), warningAmberTint)
    shell('body', place(bevelBox(0.034, 0.042, 0.46, 0.008), n * 0.151, -0.078, 0), hazardOrangeTint)
    shell('body', place(bevelBox(0.028, 0.1, 0.11, 0.008), n * 0.146, 0.01, 0.305), darkTrimTint)
    for (let s = 0; s < 4; s++) {
      metal('body', place(bevelBox(0.004, 0.012, 0.085, 0.001), n * 0.161, -0.02 + s * 0.022, 0.305), gunmetalTint)
    }
    for (const s of [-0.035, 0.08]) {
      for (const o of [-0.21, 0.06, 0.115, 0.21]) {
        metal('body', boltX(n * 0.167, s, o), boltSteelTint)
      }
    }
    metal(
      'body',
      tubeGeometry(
        [
          [n * 0.135, 0.148, -0.19],
          [n * 0.135, 0.205, -0.16],
          [n * 0.135, 0.212, 0],
          [n * 0.135, 0.205, 0.43],
          [n * 0.135, 0.148, 0.465],
        ],
        0.0105,
        6
      ),
      boltSteelTint
    )
    for (const s of [0, 0.26]) {
      metal('body', place(cylinderY(0.008, 0.008, 0.06, 6), n * 0.135, 0.178, s), boltSteelTint)
    }
    shell(
      'body',
      tubeGeometry(
        [
          [n * 0.118, -0.105, -0.36],
          [n * 0.132, -0.118, -0.2],
          [n * 0.13, -0.112, 0.1],
          [n * 0.118, -0.1, 0.36],
        ],
        0.009,
        5
      ),
      cableDarkTint
    )
    metal('body', place(torusGeometry(0.02, 0.005, 5, 10), n * 0.17, 0.085, -0.335, 0, HALF_PI, 0), boltSteelTint)
  }
  shell('body', place(bevelBox(0.3, 0.15, 0.075, 0.018), 0, -0.005, 0.505), hazardOrangeTint)
  shell('body', place(bevelBox(0.2, 0.07, 0.02, 0.006), 0, 0.012, 0.545), darkTrimTint)
  for (let n = 0; n < 6; n++) {
    shell('body', place(bevelBox(0.05, 0.034, 0.014, 0.003), -0.125 + n * 0.05, -0.098, 0.538), n % 2 ? darkTrimTint : warningAmberTint)
  }
  for (const n of [-0.115, 0.115]) {
    metal('body', place(cylinderZ(0.021, 0.021, 0.014, 10), n, 0.012, 0.547), gunmetalTint)
    glow('body', place(cylinderZ(0.015, 0.015, 0.004, 10), n, 0.012, 0.556), [6.5, 4.6, 2.2])
  }
  metal('body', place(bevelBox(0.24, 0.095, 0.56, 0.02), 0, -0.145, 0), bareMetalTint)
  shell('body', place(bevelBox(0.246, 0.03, 0.09, 0.006), 0, -0.14, 0.12), hazardOrangeTint)
  shell('body', place(bevelBox(0.246, 0.03, 0.09, 0.006), 0, -0.14, -0.12), hazardOrangeTint)
  shell('body', place(bevelBox(0.29, 0.15, 0.05, 0.014), 0, 0, -0.495), armorWhiteTint)
  shell('body', place(bevelBox(0.17, 0.05, 0.012, 0.004), 0, 0.03, -0.523), darkTrimTint)
  glow('body', place(bevelBox(0.13, 0.012, 0.004, 0.001), 0, 0.03, -0.531), [5, 0.3, 0.1])
  metal('body', place(cylinderZ(0.022, 0.022, 0.02, 10), 0.085, -0.035, -0.525), boltSteelTint)
  metal('body', place(torusGeometry(0.024, 0.006, 5, 10), -0.07, -0.05, -0.528, HALF_PI, 0, 0), boltSteelTint)
  for (const n of [-0.125, 0.125]) {
    for (const s of [-0.055, 0.055]) {
      metal('body', boltZ(n, s, -0.523), boltSteelTint)
    }
  }
  shell(
    'body',
    tubeGeometry(
      [
        [0.09, 0.15, -0.2],
        [0.13, 0.2, -0.16],
        [0.12, 0.2, -0.08],
        [0.09, 0.165, -0.05],
      ],
      0.009,
      5
    ),
    cableDarkTint
  )

  metal('neck', rodBetween([0, -0.02, -0.02], [0, 0.11, 0.1], 0.045, 0.036, 10), gunmetalTint)
  for (let n = 0; n < 3; n++) {
    const s = 0.2 + n * 0.28
    shell(
      'neck',
      rodBetween(
        [0, -0.02 + 0.13 * s - 0.008, -0.02 + 0.12 * s - 0.0075],
        [0, -0.02 + 0.13 * s + 0.008, -0.02 + 0.12 * s + 0.0075],
        0.052,
        0.052,
        10
      ),
      cableDarkTint
    )
  }
  shell('neck', place(bevelBox(0.13, 0.05, 0.1, 0.012), 0, -0.01, -0.03), armorWhiteTint)
  shell(
    'neck',
    tubeGeometry(
      [
        [0.05, -0.02, -0.04],
        [0.07, 0.05, 0.02],
        [0.06, 0.11, 0.07],
        [0.045, 0.12, 0.1],
      ],
      0.007,
      5
    ),
    cableDarkTint
  )

  shell('head', place(bevelBox(0.19, 0.118, 0.25, 0.03), 0, 0, 0), armorWhiteTint)
  shell('head', place(bevelBox(0.168, 0.074, 0.03, 0.012), 0, -0.004, 0.118), darkTrimTint)
  rig.add('head', 'lens', place(bevelBox(0.128, 0.024, 0.006, 0.002), 0, 0.006, 0.1345))
  for (const n of [-0.056, 0.056]) {
    metal('head', place(cylinderZ(0.015, 0.015, 0.012, 10), n, -0.022, 0.132), gunmetalTint)
    metal('head', place(cylinderZ(0.009, 0.009, 0.004, 8), n, -0.022, 0.139), [0.1, 0.12, 0.2])
  }
  shell('head', place(bevelBox(0.062, 0.008, 0.2, 0.003), 0, 0.06, -0.005), hazardOrangeTint)
  metal('head', place(cylinderX(0.032, 0.032, 0.214, 12), 0, 0, -0.055), gunmetalTint)
  for (const n of [1, -1]) {
    shell('head', place(cylinderX(0.022, 0.022, 0.006, 10), n * 0.108, 0, -0.055), hazardOrangeTint)
  }
  metal('head', place(cylinderY(0.036, 0.036, 0.026, 14), 0, 0.072, -0.05), gunmetalTint)
  metal('head', place(cylinderY(0.037, 0.037, 0.006, 14), 0, 0.074, -0.05), [0.2, 0.3, 0.5])
  metal('head', place(bevelBox(0.12, 0.03, 0.13, 0.008), 0, -0.068, 0.02), bareMetalTint)
  for (const n of [-0.08, 0.08]) {
    for (const s of [-0.09, 0.07]) {
      metal('head', boltY(n, 0.061, s), boltSteelTint)
    }
  }

  metal('turret', place(cylinderY(0.105, 0.118, 0.034, 18), 0, 0, 0), gunmetalTint)
  metal('turret', place(bevelBox(0.18, 0.02, 0.16, 0.005), 0, 0.026, 0), bareMetalTint)
  for (const n of [1, -1]) {
    shell('turret', place(bevelBox(0.028, 0.115, 0.15, 0.012), n * 0.078, 0.085, 0.005), armorWhiteTint)
    metal('turret', place(cylinderX(0.022, 0.022, 0.008, 10), n * 0.094, 0.095, 0.02), boltSteelTint)
  }

  shell('gun', place(bevelBox(0.108, 0.086, 0.21, 0.016), 0, 0, -0.012), armorWhiteTint)
  shell('gun', place(bevelBox(0.11, 0.02, 0.212, 0.006), 0, -0.022, -0.012), hazardOrangeTint)
  metal('gun', place(cylinderZ(0.035, 0.035, 0.11, 12), 0, 0, 0.145), gunmetalTint)
  for (let n = 0; n < 4; n++) {
    metal('gun', place(cylinderZ(0.039, 0.039, 0.008, 12), 0, 0, 0.105 + n * 0.026), bareMetalTint)
  }
  metal('gun', place(cylinderZ(0.022, 0.024, 0.3, 12), 0, 0, 0.25), bareMetalTint)
  metal('gun', place(cylinderZ(0.036, 0.036, 0.06, 10), 0, 0, 0.395), gunmetalTint)
  metal('gun', place(bevelBox(0.08, 0.012, 0.025, 0.003), 0, 0, 0.395), [0.15, 0.15, 0.15])
  metal('gun', place(cylinderX(0.056, 0.056, 0.06, 14), 0.084, -0.004, -0.045), gunmetalTint)
  metal('gun', place(cylinderX(0.02, 0.02, 0.066, 8), 0.084, -0.004, -0.045), brassTint)
  metal('gun', place(bevelBox(0.036, 0.036, 0.095, 0.008), -0.03, 0.06, 0), gunmetalTint)
  glow('gun', place(cylinderZ(0.011, 0.011, 0.003, 8), -0.03, 0.06, 0.049), [1.6, 0.12, 0.05])
  shell(
    'gun',
    tubeGeometry(
      [
        [0.05, -0.03, -0.11],
        [0.06, -0.07, -0.13],
        [0.04, -0.09, -0.1],
      ],
      0.008,
      5
    ),
    cableDarkTint
  )

  metal('body', place(cylinderY(0.022, 0.026, 0.05, 10), 0.105, 0.175, -0.455), gunmetalTint)
  glow('beacon', place(ellipsoid(0.02, 10, 6, 1, 1.25, 1), 0, 0.012, 0), [14, 5.5, 0.5])
  metal('antenna', place(cylinderY(0.011, 0.014, 0.05, 8), 0, 0.025, 0), gunmetalTint)
  metal('antenna', place(cylinderY(0.0028, 0.005, 0.62, 5), 0, 0.36, 0), gunmetalTint)
  shell('antenna', place(ellipsoid(0.009, 6, 4), 0, 0.67, 0), hazardOrangeTint)

  for (let leg = 0; leg < 4; leg++) {
    const legName = model.legs[leg]
    const sideSign = model.side[leg]
    const abdBone = 'abd' + legName
    const thighBone = 'thigh' + legName
    const shinBone = 'shin' + legName
    metal(abdBone, place(cylinderZ(0.06, 0.06, 0.17, 14), -sideSign * 0.02, 0, 0), gunmetalTint)
    shell(abdBone, place(bevelBox(0.11, 0.05, 0.155, 0.014), 0, 0.058, 0), armorWhiteTint)
    metal(abdBone, place(cylinderZ(0.03, 0.03, 0.18, 8), -sideSign * 0.02, 0, 0), boltSteelTint)
    shell(thighBone, place(cylinderX(0.078, 0.078, 0.07, 18), 0, 0, 0), armorWhiteTint)
    shell(thighBone, place(cylinderX(0.081, 0.081, 0.016, 18), sideSign * 0.012, 0, 0), hazardOrangeTint)
    metal(thighBone, place(cylinderX(0.048, 0.048, 0.082, 12), 0, 0, 0), gunmetalTint)
    for (let c = 0; c < 5; c++) {
      const angle = c * 1.2566
      metal(thighBone, boltX(sideSign * 0.039, Math.cos(angle) * 0.062, Math.sin(angle) * 0.062), boltSteelTint)
    }
    shell(thighBone, place(bevelBox(0.062, model.thighLength - 0.07, 0.1, 0.022), 0, -model.thighLength * 0.5 - 0.005, 0.004), armorWhiteTint)
    metal(thighBone, place(bevelBox(0.044, model.thighLength - 0.04, 0.06, 0.012), 0, -model.thighLength * 0.5, -0.035), gunmetalTint)
    shell(thighBone, place(bevelBox(0.065, 0.045, 0.103, 0.01), 0, -0.145, 0.004), hazardOrangeTint)
    shell(thighBone, place(bevelBox(0.064, 0.012, 0.102, 0.004), 0, -0.26, 0.004), darkTrimTint)
    metal(thighBone, rodBetween([0, -0.06, -0.082], [0, -model.thighLength * 0.62, -0.078], 0.021, 0.021, 10), boltSteelTint)
    metal(thighBone, rodBetween([0, -model.thighLength * 0.62, -0.078], [0, -model.thighLength + 0.025, -0.058], 0.009, 0.009, 6), brightSteelTint)
    metal(thighBone, place(bevelBox(0.05, 0.03, 0.035, 0.006), 0, -0.055, -0.07), bareMetalTint)
    shell(
      thighBone,
      tubeGeometry(
        [
          [sideSign * 0.036, -0.02, 0.05],
          [sideSign * 0.044, -0.13, 0.062],
          [sideSign * 0.042, -0.28, 0.058],
          [sideSign * 0.034, -model.thighLength + 0.03, 0.035],
        ],
        0.0065,
        5
      ),
      cableDarkTint
    )
    metal(thighBone, place(cylinderX(0.05, 0.05, 0.086, 14), 0, -model.thighLength, 0), gunmetalTint)
    shell(thighBone, place(cylinderX(0.036, 0.036, 0.092, 12), 0, -model.thighLength, 0), panelLightTint)
    metal(shinBone, place(cylinderY(0.03, 0.021, model.shinLength - 0.08, 10), 0, -(model.shinLength - 0.08) / 2 - 0.01, 0), gunmetalTint)
    shell(shinBone, place(bevelBox(0.052, 0.21, 0.04, 0.014), 0, -0.14, 0.02), armorWhiteTint)
    shell(shinBone, place(bevelBox(0.054, 0.02, 0.042, 0.006), 0, -0.215, 0.02), hazardOrangeTint)
    metal(shinBone, place(bevelBox(0.03, 0.06, 0.05, 0.008), 0, -0.02, -0.03), bareMetalTint)
    metal(shinBone, place(cylinderY(0.024, 0.03, 0.03, 10), 0, -model.shinLength + 0.085, 0), boltSteelTint)
    shell(shinBone, place(ellipsoid(model.footR + 0.002, 12, 8, 1, 0.86, 1.08), 0, -model.shinLength + model.footR * 0.86, 0.004), cableDarkTint)
  }

  houndRig = rig.build()
  return houndRig
}

// ---------------------------------------------------------------------------
// Gull (the original's `createDroneModel`)
// ---------------------------------------------------------------------------

/** Gull attach points (metres): rotor hubs, gimbal, ball, gun and lamp. */
export const GULL_MODEL = {
  rotors: [
    [0.33, 0.035, 0.3],
    [-0.33, 0.035, 0.3],
    [0.33, 0.035, -0.3],
    [-0.33, 0.035, -0.3],
  ] as const,
  gimbal: [0, -0.095, 0.275] as const,
  ball: [0, -0.072, 0] as const,
  gun: [0, -0.085, -0.1] as const,
  muzzle: [0, -0.032, 0.27] as const,
  lamp: [0, -0.066, 0.025] as const,
}

let gullRig: RigDef | null = null

/** Build (once) the gull's bone hierarchy and per-material geometry parts. */
export function getGullRig(): RigDef {
  if (gullRig) return gullRig
  const model = GULL_MODEL
  const rig = new RigBuilder()
  rig.bone('root', null, 0, 0, 0)
  rig.bone('body', 'root', 0, 0, 0)
  for (let rotor = 0; rotor < 4; rotor++) {
    rig.bone('rotor' + rotor, 'body', model.rotors[rotor][0], model.rotors[rotor][1], model.rotors[rotor][2])
  }
  rig.bone('gimbalYaw', 'body', model.gimbal[0], model.gimbal[1], model.gimbal[2])
  rig.bone('ball', 'gimbalYaw', model.ball[0], model.ball[1], model.ball[2])
  rig.bone('lamp', 'ball', model.lamp[0], model.lamp[1], model.lamp[2])
  rig.bone('gun', 'body', model.gun[0], model.gun[1], model.gun[2])
  rig.bone('strobeG', 'body', 0, 0, 0)
  rig.bone('strobeR', 'body', 0, 0, 0)
  rig.bone('strobeW', 'body', 0, 0, 0)

  const shell = (bone: string, geo: MeshGeometry, tint: Tint): void => {
    rig.add(bone, 'armor_white', geo, tint, true)
  }
  const metal = (bone: string, geo: MeshGeometry, tint: Tint): void => {
    rig.add(bone, 'gunmetal', geo, tint, true)
  }
  const glow = (bone: string, geo: MeshGeometry, tint: Tint): void => {
    rig.add(bone, glowMaterial(tint), geo)
  }

  shell('body', place(ellipsoid(1, 20, 12, 0.118, 0.074, 0.27), 0, 0.02, 0), armorWhiteTint)
  shell('body', place(cylinderGeometry(1, 0.9, 1, 20), 0, 0.02, 0.165, HALF_PI, 0, 0, [0.094, 0.05, 0.06]), hazardOrangeTint)
  shell('body', place(cylinderGeometry(1, 1, 1, 20), 0, 0.02, -0.02, HALF_PI, 0, 0, [0.121, 0.012, 0.0765]), darkTrimTint)
  shell('body', place(bevelBox(0.118, 0.014, 0.2, 0.005), 0, 0.089, -0.03), panelLightTint)
  shell('body', place(bevelBox(0.03, 0.006, 0.2, 0.002), 0, 0.0975, -0.03), hazardOrangeTint)
  for (const l of [-0.05, 0.05]) {
    for (const c of [-0.12, 0.06]) {
      metal('body', boltY(l, 0.097, c), boltSteelTint)
    }
  }
  metal('body', place(bevelBox(0.175, 0.06, 0.37, 0.016), 0, -0.035, -0.005), gunmetalTint)
  metal('body', place(bevelBox(0.12, 0.075, 0.11, 0.014), 0, 0.005, -0.265), bareMetalTint)
  shell('body', place(bevelBox(0.124, 0.02, 0.03, 0.005), 0, 0.03, -0.3), hazardOrangeTint)
  glow('body', place(bevelBox(0.05, 0.006, 0.003, 0.001), 0, 0, -0.321), [0.3, 1.6, 0.4])
  for (const l of [1, -1]) {
    for (let c = 0; c < 4; c++) {
      metal('body', place(bevelBox(0.004, 0.01, 0.06, 0.001), l * 0.0885, -0.045 + c * 0.016, -0.06), [0.2, 0.2, 0.2])
    }
    metal(
      'body',
      tubeGeometry(
        [
          [l * 0.075, -0.055, 0.13],
          [l * 0.135, -0.175, 0.16],
          [l * 0.135, -0.192, 0.11],
          [l * 0.135, -0.192, -0.14],
          [l * 0.135, -0.175, -0.19],
          [l * 0.075, -0.055, -0.15],
        ],
        0.0085,
        6,
        false,
        0.5
      ),
      boltSteelTint
    )
    for (const c of [0.07, -0.1]) {
      shell('body', place(cylinderZ(0.0135, 0.0135, 0.07, 8), l * 0.135, -0.192, c), cableDarkTint)
    }
    metal('body', rodBetween([l * 0.04, 0.07, -0.17], [l * 0.085, 0.37, -0.27], 0.004, 0.002, 5), gunmetalTint)
    metal('body', place(cylinderY(0.008, 0.01, 0.025, 6), l * 0.04, 0.078, -0.17), boltSteelTint)
  }
  metal('body', place(cylinderY(0.007, 0.007, 0.04, 6), 0, 0.105, 0.1), boltSteelTint)
  shell('body', place(cylinderY(0.034, 0.036, 0.018, 14), 0, 0.132, 0.1), armorWhiteTint)
  metal('body', place(bevelBox(0.07, 0.03, 0.09, 0.008), 0, -0.075, 0.235), bareMetalTint)

  const hub = latheGeometry(
    [
      [0.176, -0.036],
      [0.196, -0.032],
      [0.206, 0],
      [0.202, 0.03],
      [0.19, 0.04],
      [0.178, 0.032],
      [0.173, 0],
      [0.176, -0.036],
    ],
    28
  )
  for (let rotor = 0; rotor < 4; rotor++) {
    const [rotorX, rotorY, rotorZ] = model.rotors[rotor]
    const xSign = Math.sign(rotorX)
    const zSign = Math.sign(rotorZ)
    metal('body', rodBetween([xSign * 0.07, 0, zSign * 0.09], [rotorX, rotorY - 0.05, rotorZ], 0.017, 0.015, 8), gunmetalTint)
    shell('body', place(bevelBox(0.07, 0.045, 0.07, 0.014), xSign * 0.085, 0, zSign * 0.1, 0, xSign * zSign * 0.74, 0), armorWhiteTint)
    shell(
      'body',
      tubeGeometry(
        [
          [xSign * 0.09, 0.02, zSign * 0.12],
          [xSign * 0.18, 0.012, zSign * 0.19],
          [rotorX - xSign * 0.05, rotorY - 0.03, rotorZ - zSign * 0.04],
        ],
        0.005,
        5
      ),
      cableDarkTint
    )
    metal('body', place(cylinderY(0.04, 0.03, 0.075, 12), rotorX, rotorY - 0.05, rotorZ), gunmetalTint)
    metal('body', place(cylinderY(0.042, 0.042, 0.012, 12), rotorX, rotorY - 0.02, rotorZ), boltSteelTint)
    shell('body', place(hub, rotorX, rotorY, rotorZ), armorWhiteTint)
    shell('body', place(torusGeometry(0.196, 0.0085, 6, 28), rotorX, rotorY + 0.036, rotorZ, HALF_PI, 0, 0), hazardOrangeTint)
    for (let blade = 0; blade < 3; blade++) {
      const angle = blade * 2.094 + 0.5 + rotor
      metal(
        'body',
        place(bevelBox(0.145, 0.007, 0.016, 0.002), rotorX + Math.cos(angle) * 0.105, rotorY - 0.022, rotorZ - Math.sin(angle) * 0.105, 0, angle, 0),
        gunmetalTint
      )
    }
    for (const vane of [-1, 0, 1]) {
      const angle = Math.atan2(zSign, xSign) + vane * 0.2
      shell(
        'body',
        place(bevelBox(0.012, 0.05, 0.036, 0.003), rotorX + Math.cos(angle) * 0.205, rotorY, rotorZ + Math.sin(angle) * 0.205, 0, -angle, 0),
        vane === 0 ? darkTrimTint : warningAmberTint
      )
    }
    metal('rotor' + rotor, place(cylinderY(0.017, 0.02, 0.03, 8), 0, -0.002, 0), boltSteelTint)
    metal('rotor' + rotor, place(bevelBox(0.158, 0.0035, 0.03, 0.001), 0.088, 0.008, 0, 0.22, 0, 0), gunmetalTint)
    metal('rotor' + rotor, place(bevelBox(0.158, 0.0035, 0.03, 0.001), -0.088, 0.008, 0, -0.22, 0, 0), gunmetalTint)
    shell('rotor' + rotor, place(bevelBox(0.02, 0.004, 0.031, 0.001), 0.158, 0.008, 0, 0.22, 0, 0), warningAmberTint)
    shell('rotor' + rotor, place(bevelBox(0.02, 0.004, 0.031, 0.001), -0.158, 0.008, 0, -0.22, 0, 0), warningAmberTint)
  }

  glow('strobeR', place(ellipsoid(0.012, 8, 6), 0.33 + 0.215, 0.035, 0.3), [10, 0.4, 0.2])
  glow('strobeR', place(ellipsoid(0.012, 8, 6), 0.33 + 0.215, 0.035, -0.3), [10, 0.4, 0.2])
  glow('strobeG', place(ellipsoid(0.012, 8, 6), -0.33 - 0.215, 0.035, 0.3), [0.3, 9, 1])
  glow('strobeG', place(ellipsoid(0.012, 8, 6), -0.33 - 0.215, 0.035, -0.3), [0.3, 9, 1])
  glow('strobeW', place(ellipsoid(0.011, 8, 6), 0, 0.05, -0.325), [9, 9, 9])

  metal('gimbalYaw', place(cylinderY(0.036, 0.036, 0.014, 12), 0, -0.004, 0), gunmetalTint)
  metal('gimbalYaw', place(bevelBox(0.156, 0.01, 0.03, 0.003), 0, -0.014, 0), bareMetalTint)
  for (const side of [1, -1]) {
    metal('gimbalYaw', place(bevelBox(0.009, 0.075, 0.03, 0.003), side * 0.0735, -0.05, 0), bareMetalTint)
  }

  metal('ball', place(ellipsoid(0.06, 18, 12), 0, 0, 0), gunmetalTint)
  metal('ball', place(cylinderX(0.013, 0.013, 0.142, 8), 0, 0, 0), boltSteelTint)
  metal('ball', place(cylinderZ(0.031, 0.036, 0.03, 14), 0, 0.004, 0.048), bareMetalTint)
  rig.add('ball', 'lens', place(cylinderZ(0.025, 0.025, 0.004, 14), 0, 0.004, 0.0645))
  metal('ball', place(cylinderZ(0.012, 0.012, 0.01, 8), 0.03, 0.036, 0.04), [0.1, 0.12, 0.2])
  metal('ball', place(cylinderZ(0.019, 0.023, 0.045, 10), model.lamp[0], model.lamp[1], model.lamp[2] - 0.022), gunmetalTint)
  glow('lamp', place(cylinderZ(0.016, 0.016, 0.003, 10), 0, 0, 0.001), [11, 9.8, 7.6])

  metal('gun', place(bevelBox(0.05, 0.03, 0.05, 0.006), 0, 0.012, 0), bareMetalTint)
  metal('gun', place(cylinderX(0.012, 0.012, 0.07, 8), 0, -0.005, 0), boltSteelTint)
  metal('gun', place(bevelBox(0.052, 0.046, 0.13, 0.008), 0, -0.032, 0), bareMetalTint)
  shell('gun', place(bevelBox(0.054, 0.012, 0.05, 0.003), 0, -0.02, -0.03), hazardOrangeTint)
  for (const barrelX of [-0.014, 0.014]) {
    metal('gun', place(cylinderZ(0.0085, 0.0085, 0.2, 8), barrelX, -0.032, 0.16), gunmetalTint)
    metal('gun', place(cylinderZ(0.012, 0.012, 0.03, 8), barrelX, -0.032, 0.255), bareMetalTint)
  }
  metal('gun', place(bevelBox(0.045, 0.012, 0.012, 0.002), 0, -0.032, 0.2), boltSteelTint)
  metal('gun', place(bevelBox(0.03, 0.05, 0.05, 0.006), 0.04, -0.035, -0.02), gunmetalTint)

  gullRig = rig.build()
  return gullRig
}

let gullDisc: MeshGeometry | null = null

/** Rotor blur discs, merged in body-local space (the original's `disc` slot). */
export function getGullDiscGeometry(): MeshGeometry {
  if (gullDisc) return gullDisc
  const discs: MeshGeometry[] = []
  for (let l = 0; l < 4; l++) {
    const [c, u, h] = GULL_MODEL.rotors[l]
    const d = ringGeometry(0.03, 0.168, 24, 1)
    const rotated = transformGeometry(d, { r: [-HALF_PI, 0, 0] })
    discs.push(place(rotated, c, u + 0.008, h))
  }
  gullDisc = mergeGeometries(discs)
  return gullDisc
}

let gullCone: MeshGeometry | null = null

/** Searchlight cone in lamp-local space (the original's `cone` slot). */
export function getGullConeGeometry(): MeshGeometry {
  if (gullCone) return gullCone
  const cone = coneGeometry(1.25, 9, 20, 6, true)
  const translated = transformGeometry(cone, { p: [0, -9 / 2, 0] })
  gullCone = transformGeometry(translated, { r: [-HALF_PI, 0, 0] })
  return gullCone
}
