/**
 * Backdrop cranes — the original's `src/world/backdrop/cranes.js`.
 *
 * `buildCrane` builds the foreground ship-to-shore gantry crane ("SALTLINE
 * 04") and can also merge a simplified copy into the skyline batch (the
 * original's `into` / `dz` / `minSize` remap path, exposed as `zOffset`). `buildDistantCrane` builds
 * the far-away silhouettes used by the skyline.
 */

import {
  Batch,
  LampBatch,
  Vec3,
  beamGeo,
  boxGeo,
  cylGeo,
  emissiveMat,
  mat,
  measureLabelAspect,
  octahedronGeo,
  planeGeo,
  polylineGeo,
  railing,
  rotateXGeo,
  rotateYGeo,
  scaleGeo,
  strutGeo,
  translateGeo,
  triangulateGeo,
  vmat,
  type BuiltBatch,
  type Geo,
  type LabelDraw,
  type MatRef,
  type RGB,
} from './backdrop-geometry.ts'

const LEG_BACK_X = 18.5
const LEG_FRONT_X = 28.5
const LEG_HALF_SPAN = 5.4
const LOWER_GIRDER_Y = 21.2
const UPPER_GIRDER_Y = 22.8
const BOOM_HALF_WIDTH = 1.8
const BOOM_ROOT_X = 12
const BOOM_TIP_X = 62
const TROLLEY_X = 41

const TINT_COOL: RGB = [0.82, 0.95, 1.12]
const TINT_STEEL: RGB = [0.6, 0.72, 0.86]
const TINT_WARM: RGB = [1, 0.95, 0.85]
const TINT_WHITE: RGB = [0.95, 0.96, 0.97]

/** Axis-aligned collision box emitted by a crane builder. */
export interface Collider {
  min: [number, number, number]
  max: [number, number, number]
  noNav?: boolean
  bulletOnly?: boolean
}

/** Options for `buildCrane`. */
export interface CraneOptions {
  /** When set, merge a simplified copy into this batch instead of returning a full crane. */
  into?: Batch
  /** Target material used for the merged skyline copy. */
  mat?: MatRef
  /** Z offset applied to the merged copy when building into another batch. */
  zOffset?: number
}

/** Geometry, labels, colliders and stats produced by `buildCrane`. */
export interface CraneResult {
  batches: BuiltBatch[]
  spreader: BuiltBatch[]
  spreaderPos: [number, number, number]
  labels: LabelDraw[]
  colliders: Collider[]
  tris: number
}

/**
 * Build the ship-to-shore gantry crane "SALTLINE 04" — original minified builder.
 *
 * @param lamps - Lamp batch for beacons
 * @param opts - Optional remap-into-batch mode for the distant skyline copy
 * @returns Crane geometry, spreader, labels and colliders (or null in merge mode)
 */
export function buildCrane(lamps: LampBatch, opts: CraneOptions = {}): CraneResult | null {
  const isMergedCopy = !!opts.into
  const zOffset = opts.zOffset || 0
  const batch = opts.into || new Batch()
  const lampTarget = isMergedCopy
    ? {
        add(geo: Geo | null, color: RGB, period = 0, phase = 0, duty = 0.5) {
          if (geo) translateGeo(geo, 0, 0, zOffset)
          lamps.add(geo, color, period, phase, duty)
        },
      }
    : lamps

  const paintGrey = vmat('paint_grey')
  const paintYellow = vmat('paint_yellow')
  const paintWhite = vmat('paint_white')
  const paintRed = vmat('paint_red')
  const steelGalv = mat('steel_galv')
  const steelDark = mat('steel_dark')
  const hazardStripes = mat('hazard_stripes')
  const glass = mat('glass')
  const beaconEmissive = emissiveMat(16769716, 6)
  const addGeometry = (material: MatRef, geo: Geo | Geo[] | null, tint?: RGB) => batch.add(material, geo, tint)
  const colliders: Collider[] = []

  if (isMergedCopy) {
    const remapTable = new Map<string, RGB>([
      [paintGrey.key, [0.2, 0.25, 0.31]],
      [paintYellow.key, [0.72, 0.52, 0.12]],
      [paintWhite.key, [0.78, 0.78, 0.76]],
      [paintRed.key, [0.5, 0.14, 0.1]],
      [steelGalv.key, [0.5, 0.52, 0.54]],
      [steelDark.key, [0.1, 0.1, 0.11]],
      [hazardStripes.key, [0.7, 0.5, 0.1]],
    ])
    const targetTint = opts.mat!
    batch.remap = (remapKey, remapAlpha) => {
      const remappedTint = remapTable.get(remapKey.key)
      return remappedTint ? [targetTint, remapAlpha ? [remappedTint[0] * remapAlpha[0], remappedTint[1] * remapAlpha[1], remappedTint[2] * remapAlpha[2]] : remappedTint] : null
    }
    batch.zOffset = zOffset
    batch.minSize = 2.6
  }

  function buildLegBase(legX: number, legZ: number) {
    const inwardSign = legX < 23.5 ? 1 : -1
    for (const splayOffset of [-1.12, 1.12]) {
      const footZ = legZ + splayOffset
      addGeometry(paintYellow, boxGeo(legX - 0.3, 0.36, footZ - 0.98, legX + 0.3, 0.84, footZ + 0.98, 0.04), TINT_WARM)
      for (const wheelOffset of [-0.56, 0.56]) {
        addGeometry(steelDark, cylGeo(0.33, 0.33, 0.14, 'x', legX, 0.33, footZ + wheelOffset, 16))
        addGeometry(steelDark, cylGeo(0.37, 0.37, 0.025, 'x', legX - 0.085, 0.33, footZ + wheelOffset, 16))
        addGeometry(steelDark, cylGeo(0.37, 0.37, 0.025, 'x', legX + 0.085, 0.33, footZ + wheelOffset, 16))
        addGeometry(steelGalv, cylGeo(0.11, 0.11, 0.7, 'x', legX, 0.33, footZ + wheelOffset, 8))
      }
      addGeometry(steelDark, cylGeo(0.16, 0.16, 0.5, 'z', legX + inwardSign * 0.5, 0.6, footZ, 10))
      addGeometry(paintYellow, boxGeo(legX + inwardSign * 0.3, 0.42, footZ - 0.56 - 0.16, legX + inwardSign * 0.62, 0.8, footZ - 0.3, 0.03), TINT_WARM)
    }
    addGeometry(steelDark, boxGeo(legX - 0.2, 0.1, legZ - 0.22, legX + 0.2, 0.9, legZ + 0.22, 0.03))
    addGeometry(paintGrey, boxGeo(legX - 0.34, 0.9, legZ - 1.8, legX + 0.34, 1.42, legZ + 1.8, 0.05), TINT_COOL)
    for (const splayOffset of [-1.12, 0, 1.12]) {
      addGeometry(steelGalv, cylGeo(0.14, 0.14, 0.8, 'x', legX, splayOffset ? 1.08 : 1.22, legZ + splayOffset, 10))
    }
    addGeometry(paintGrey, boxGeo(legX - 0.54, 1.42, legZ - 0.54, legX + 0.54, 1.6, legZ + 0.54, 0.03), TINT_STEEL)
    for (const railOffset of [-1, 1]) {
      const railZ = legZ + railOffset * 2.1
      addGeometry(paintYellow, boxGeo(legX - 0.16, 0.44, railZ - 0.12, legX + 0.16, 0.8, railZ + 0.12, 0.02), TINT_WARM)
      addGeometry(steelGalv, cylGeo(0.08, 0.08, 0.34, 'z', legX, 0.62, railZ + railOffset * 0.28, 8))
      addGeometry(steelDark, cylGeo(0.17, 0.15, 0.12, 'z', legX, 0.62, railZ + railOffset * 0.5, 12))
      addGeometry(hazardStripes, boxGeo(legX - 0.28, 0.04, railZ + railOffset * 0.13, legX + 0.28, 0.4, railZ + railOffset * 0.16))
    }
    colliders.push({ min: [legX - 0.5, 0, legZ - 2.7], max: [legX + 0.5, 1.5, legZ + 2.7] })
    colliders.push({ min: [legX - 0.62, 0, legZ - 0.62], max: [legX + 0.62, 24, legZ + 0.62] })
  }

  const segmentHeights = [3.6, 7.6, 11.2, 12.5, 13.5, 17.2, 20.6, 23.8]
  for (const legX of [LEG_BACK_X, LEG_FRONT_X]) {
    for (const legZ of [-LEG_HALF_SPAN, LEG_HALF_SPAN]) {
      buildLegBase(legX, legZ)
      addGeometry(hazardStripes, boxGeo(legX - 0.6, 1.6, legZ - 0.6, legX + 0.6, 3.6, legZ + 0.6, 0.04))
      for (let segmentIndex = 0; segmentIndex < segmentHeights.length - 1; segmentIndex++) {
        addGeometry(paintGrey, boxGeo(legX - 0.6, segmentHeights[segmentIndex], legZ - 0.6, legX + 0.6, segmentHeights[segmentIndex + 1], legZ + 0.6, 0.05), TINT_COOL)
        if (segmentIndex === 0 || segmentIndex === 1 || segmentIndex === 5) {
          addGeometry(paintGrey, boxGeo(legX - 0.64, segmentHeights[segmentIndex] - 0.05, legZ - 0.64, legX + 0.64, segmentHeights[segmentIndex] + 0.05, legZ + 0.64), TINT_STEEL)
        }
      }
    }
  }

  for (const spanZ of [-LEG_HALF_SPAN, LEG_HALF_SPAN]) {
    const portalX = LEG_BACK_X - 0.6
    addGeometry(paintWhite, boxGeo(portalX - 0.035, 1.72, spanZ - 0.36, portalX, 3.48, spanZ + 0.36, 0.012), [0.62, 0.66, 0.7])
    addGeometry(steelDark, boxGeo(portalX - 0.05, 1.66, spanZ - 0.42, portalX - 0.005, 1.72, spanZ + 0.42))
    addGeometry(steelDark, boxGeo(portalX - 0.05, 3.48, spanZ - 0.42, portalX - 0.005, 3.54, spanZ + 0.42))
    addGeometry(steelDark, boxGeo(portalX - 0.05, 1.66, spanZ - 0.42, portalX - 0.005, 3.54, spanZ - 0.36))
    addGeometry(steelDark, boxGeo(portalX - 0.05, 1.66, spanZ + 0.36, portalX - 0.005, 3.54, spanZ + 0.42))
    addGeometry(steelGalv, strutGeo(new Vec3(portalX - 0.08, 2.45, spanZ + 0.26), new Vec3(portalX - 0.08, 2.75, spanZ + 0.26), 0.014, 5))
    for (const railHeight of [2, 3.2]) {
      addGeometry(steelDark, boxGeo(portalX - 0.06, railHeight - 0.07, spanZ - 0.37, portalX - 0.03, railHeight + 0.07, spanZ - 0.33))
    }
    addGeometry(steelGalv, boxGeo(portalX - 0.3, 1.5, spanZ - 0.4, portalX, 1.56, spanZ + 0.4))
    addGeometry(steelGalv, boxGeo(portalX - 0.3, 1, spanZ - 0.4, portalX - 0.02, 1.05, spanZ + 0.4))
    addGeometry(mat('hazard_stripes'), planeGeo(0.3, 0.3, portalX - 0.04, 3.1, spanZ, -Math.PI / 2))
  }

  for (const legX of [LEG_BACK_X, LEG_FRONT_X]) {
    addGeometry(paintGrey, boxGeo(legX - 0.45, 3.6, -LEG_HALF_SPAN + 0.6, legX + 0.45, 4.6, LEG_HALF_SPAN - 0.6, 0.05), TINT_COOL)
    for (const braceZ of [-2.4, 0, 2.4]) {
      addGeometry(paintGrey, boxGeo(legX - 0.48, 3.58, braceZ - 0.03, legX + 0.48, 4.62, braceZ + 0.03), TINT_STEEL)
    }
  }

  addGeometry(paintYellow, cylGeo(1.15, 1.15, 0.06, 'x', LEG_BACK_X - 0.62, 5.85, -2.2, 24), TINT_WARM)
  addGeometry(paintYellow, cylGeo(1.15, 1.15, 0.06, 'x', LEG_BACK_X - 1.02, 5.85, -2.2, 24), TINT_WARM)
  addGeometry(steelDark, cylGeo(0.7, 0.7, 0.36, 'x', LEG_BACK_X - 0.82, 5.85, -2.2, 20))
  addGeometry(steelGalv, cylGeo(0.12, 0.12, 0.9, 'x', LEG_BACK_X - 0.6, 5.85, -2.2, 8))
  addGeometry(paintGrey, boxGeo(LEG_BACK_X - 0.5, 4.6, -2.5, LEG_BACK_X + 0.3, 5.9, -1.9, 0.03), TINT_STEEL)
  addGeometry(steelDark, strutGeo(new Vec3(LEG_BACK_X - 0.82, 4.75, -2.2 + 1), new Vec3(LEG_BACK_X - 0.82, 0.02, -1.2 + 0.3), 0.035, 6))
  addGeometry(steelGalv, boxGeo(LEG_BACK_X - 1, 0, -1.15, LEG_BACK_X - 0.64, 0.5, -0.65, 0.02))
  colliders.push({ min: [LEG_BACK_X - 1, 0, -1.15], max: [LEG_BACK_X - 0.64, 0.5, -0.65] })
  addGeometry(paintWhite, boxGeo(LEG_BACK_X - 0.42, 4.6, 1, LEG_BACK_X + 0.42, 6.3, 3.6, 0.03), TINT_WHITE)
  for (const legX of [1.65, 2.3, 2.95]) {
    addGeometry(steelDark, boxGeo(LEG_BACK_X - 0.44, 4.7, legX - 0.01, LEG_BACK_X - 0.42, 6.2, legX + 0.01))
  }
  addGeometry(steelGalv, boxGeo(LEG_BACK_X - 0.47, 5.6, 1.2, LEG_BACK_X - 0.42, 6.1, 1.55))

  for (const spanZ of [-LEG_HALF_SPAN, LEG_HALF_SPAN]) {
    addGeometry(paintGrey, boxGeo(LEG_BACK_X + 0.6, 12.5, spanZ - 0.45, LEG_FRONT_X - 0.6, 13.5, spanZ + 0.45, 0.05), TINT_COOL)
    for (const braceX of [21, 23.5, 26]) {
      addGeometry(paintGrey, boxGeo(braceX - 0.03, 12.48, spanZ - 0.48, braceX + 0.03, 13.52, spanZ + 0.48), TINT_STEEL)
    }
    const sign = Math.sign(spanZ)
    addGeometry(paintGrey, beamGeo(new Vec3(LEG_BACK_X + 0.5, 9.6, spanZ), new Vec3(LEG_BACK_X + 3.4, 12.6, spanZ), 0.4, 0.4, 0.03), TINT_COOL)
    addGeometry(paintGrey, beamGeo(new Vec3(LEG_FRONT_X - 0.5, 9.6, spanZ), new Vec3(LEG_FRONT_X - 3.4, 12.6, spanZ), 0.4, 0.4, 0.03), TINT_COOL)
    for (const braceX of [LEG_BACK_X, LEG_FRONT_X]) {
      addGeometry(paintGrey, beamGeo(new Vec3(braceX, 9.6, spanZ - sign * 0.5), new Vec3(braceX, 12.6, spanZ - sign * 3.4), 0.4, 0.4, 0.03), TINT_COOL)
    }
    addGeometry(paintGrey, strutGeo(new Vec3(LEG_FRONT_X - 0.4, 13.7, spanZ), new Vec3(LEG_BACK_X + 0.4, 22.7, spanZ), 0.2, 10), TINT_COOL)
    addGeometry(paintGrey, strutGeo(new Vec3(LEG_BACK_X + 0.4, 13.7, spanZ), new Vec3(LEG_FRONT_X - 0.4, 22.7, spanZ), 0.2, 10), TINT_COOL)
    addGeometry(paintGrey, boxGeo(23.5 - 0.5, 17.7, spanZ - 0.24, 23.5 + 0.5, 18.7, spanZ + 0.24, 0.03), TINT_STEEL)
    addGeometry(paintGrey, boxGeo(LEG_BACK_X + 0.6, 22.95, spanZ - 0.35, LEG_FRONT_X - 0.6, 23.7, spanZ + 0.35, 0.04), TINT_COOL)
  }
  for (const legX of [LEG_BACK_X, LEG_FRONT_X]) {
    addGeometry(paintGrey, boxGeo(legX - 0.45, 12.5, -LEG_HALF_SPAN + 0.6, legX + 0.45, 13.5, LEG_HALF_SPAN - 0.6, 0.05), TINT_COOL)
    addGeometry(paintGrey, boxGeo(legX - 0.45, 22.8, -LEG_HALF_SPAN + 0.6, legX + 0.45, 23.8, LEG_HALF_SPAN - 0.6, 0.05), TINT_COOL)
    for (const postZ of [-1, 1]) {
      addGeometry(paintGrey, beamGeo(new Vec3(legX, 20.2, postZ * (LEG_HALF_SPAN - 0.5)), new Vec3(legX, 22.8, postZ * (BOOM_HALF_WIDTH + 1.2)), 0.36, 0.36, 0.03), TINT_COOL)
    }
  }

  addGeometry(steelGalv, boxGeo(LEG_BACK_X + 0.9, 13.5, 4.05, LEG_FRONT_X - 0.9, 13.55, 4.95))
  railing(batch, paintYellow, [new Vec3(LEG_BACK_X + 0.9, 13.55, 4.08), new Vec3(LEG_FRONT_X - 0.9, 13.55, 4.08)], { tint: TINT_WARM })
  addGeometry(steelGalv, boxGeo(LEG_BACK_X + 0.45, 13.45, -4.6, LEG_BACK_X + 1.25, 13.5, 4.05))
  railing(batch, paintYellow, [new Vec3(LEG_BACK_X + 1.22, 13.5, -4.6), new Vec3(LEG_BACK_X + 1.22, 13.5, 4.05)], { tint: TINT_WARM })

  const boomEndX = LEG_FRONT_X + 1.3
  for (const sign of [-1, 1]) {
    const boomZ = sign * BOOM_HALF_WIDTH
    const boomSegments = [BOOM_ROOT_X, 15.4, LEG_BACK_X, 22, 25.2, LEG_FRONT_X, boomEndX - 0.15, boomEndX + 0.15, 34.6, 39.2, 43.8, 48.4, 53, 57.6, BOOM_TIP_X]
    for (let segmentIndex = 0; segmentIndex < boomSegments.length - 1; segmentIndex++) {
      if (segmentIndex !== 6) {
        addGeometry(paintGrey, boxGeo(boomSegments[segmentIndex], LOWER_GIRDER_Y, boomZ - 0.45, boomSegments[segmentIndex + 1], UPPER_GIRDER_Y, boomZ + 0.45, 0.05), TINT_COOL)
        if (segmentIndex > 0 && segmentIndex !== 7) {
          addGeometry(paintGrey, boxGeo(boomSegments[segmentIndex] - 0.035, LOWER_GIRDER_Y - 0.05, boomZ - 0.5, boomSegments[segmentIndex] + 0.035, UPPER_GIRDER_Y + 0.05, boomZ + 0.5), TINT_STEEL)
        }
      }
    }
    addGeometry(paintGrey, boxGeo(boomEndX - 0.7, UPPER_GIRDER_Y - 0.1, boomZ - 0.52, boomEndX + 0.7, UPPER_GIRDER_Y + 0.55, boomZ - 0.4, 0.03), TINT_STEEL)
    addGeometry(paintGrey, boxGeo(boomEndX - 0.7, UPPER_GIRDER_Y - 0.1, boomZ + 0.4, boomEndX + 0.7, UPPER_GIRDER_Y + 0.55, boomZ + 0.52, 0.03), TINT_STEEL)
    addGeometry(steelGalv, cylGeo(0.16, 0.16, 1.2, 'z', boomEndX, UPPER_GIRDER_Y + 0.22, boomZ, 12))
    addGeometry(steelDark, boxGeo(BOOM_ROOT_X + 0.3, UPPER_GIRDER_Y, boomZ - sign * 0.32 - 0.05, BOOM_TIP_X - 0.3, UPPER_GIRDER_Y + 0.09, boomZ - sign * 0.32 + 0.05))
    const innerRailZ = boomZ + sign * 0.45
    const outerRailZ = boomZ + sign * 1.35
    addGeometry(steelGalv, boxGeo(BOOM_ROOT_X + 0.2, 21.86, Math.min(innerRailZ, outerRailZ), BOOM_TIP_X - 0.2, 21.9, Math.max(innerRailZ, outerRailZ)))
    for (let diagonalX = BOOM_ROOT_X + 0.6; diagonalX < BOOM_TIP_X; diagonalX += 2.45) {
      addGeometry(paintGrey, beamGeo(new Vec3(diagonalX, 21.84, innerRailZ), new Vec3(diagonalX, 21.3, innerRailZ), 0.07, 0.07), TINT_STEEL)
      addGeometry(paintGrey, beamGeo(new Vec3(diagonalX, 21.82, outerRailZ), new Vec3(diagonalX, 21.36, innerRailZ), 0.06, 0.08), TINT_STEEL)
    }
    railing(batch, paintYellow, [new Vec3(BOOM_ROOT_X + 0.2, 21.9, outerRailZ - sign * 0.03), new Vec3(BOOM_TIP_X - 0.2, 21.9, outerRailZ - sign * 0.03)], {
      postSpacing: 2.45,
      tint: TINT_WARM,
    })
    addGeometry(paintYellow, boxGeo(BOOM_ROOT_X + 0.2, 21.9, outerRailZ - sign * 0.03 - 0.008, BOOM_TIP_X - 0.2, 22.02, outerRailZ - sign * 0.03 + 0.008), TINT_WARM)
    for (const postX of [44, 58]) {
      addGeometry(paintGrey, boxGeo(postX - 0.18, UPPER_GIRDER_Y, boomZ - 0.2, postX + 0.18, UPPER_GIRDER_Y + 1.5, boomZ + 0.2, 0.03), TINT_COOL)
    }
  }
  for (const postX of [44, 58]) {
    addGeometry(paintGrey, boxGeo(postX - 0.2, UPPER_GIRDER_Y + 1.2, -BOOM_HALF_WIDTH - 0.3, postX + 0.2, UPPER_GIRDER_Y + 1.6, BOOM_HALF_WIDTH + 0.3, 0.04), TINT_COOL)
  }
  for (const boomEndX of [BOOM_ROOT_X + 0.25, BOOM_TIP_X - 0.25]) {
    addGeometry(paintGrey, boxGeo(boomEndX - 0.25, LOWER_GIRDER_Y + 0.1, -BOOM_HALF_WIDTH + 0.45, boomEndX + 0.25, UPPER_GIRDER_Y - 0.1, BOOM_HALF_WIDTH - 0.45, 0.05), TINT_COOL)
    const sign = boomEndX < 30 ? 1 : -1
    for (const rollerZ of [-0.8, 0.8]) {
      addGeometry(steelDark, cylGeo(0.14, 0.14, 0.4, 'x', boomEndX + sign * 0.45, 22, rollerZ, 10))
    }
  }

  addGeometry(steelGalv, boxGeo(BOOM_TIP_X - 0.1, 21.86, -BOOM_HALF_WIDTH - 1.35, BOOM_TIP_X + 0.9, 21.9, BOOM_HALF_WIDTH + 1.35))
  railing(
    batch,
    paintYellow,
    [
      new Vec3(BOOM_TIP_X - 0.1, 21.9, -BOOM_HALF_WIDTH - 1.32),
      new Vec3(BOOM_TIP_X + 0.87, 21.9, -BOOM_HALF_WIDTH - 1.32),
      new Vec3(BOOM_TIP_X + 0.87, 21.9, BOOM_HALF_WIDTH + 1.32),
      new Vec3(BOOM_TIP_X - 0.1, 21.9, BOOM_HALF_WIDTH + 1.32),
    ],
    { postSpacing: 1.4, tint: TINT_WARM }
  )
  addGeometry(steelGalv, strutGeo(new Vec3(BOOM_TIP_X + 0.6, 21.9, 0), new Vec3(BOOM_TIP_X + 0.6, 25.2, 0), 0.035, 6))
  addGeometry(steelGalv, strutGeo(new Vec3(BOOM_TIP_X + 0.6, 24.8, -0.45), new Vec3(BOOM_TIP_X + 0.6, 24.8, 0.45), 0.015, 4))
  lampTarget.add(octahedronGeo(BOOM_TIP_X + 0.6, 25.32, 0, 0.13), [9, 0.5, 0.25], 2.6, 0.5, 0.45)
  addGeometry(steelDark, cylGeo(0.1, 0.12, 0.1, 'y', BOOM_TIP_X + 0.6, 25.2, 0, 8))

  const BOOM_APEX_X = 27.6
  const BOOM_APEX_Y = 30
  const BOOM_APEX_HALF_SPAN = 1.5
  for (const sign of [-1, 1]) {
    addGeometry(paintGrey, beamGeo(new Vec3(LEG_FRONT_X, 23.8, sign * LEG_HALF_SPAN), new Vec3(BOOM_APEX_X, BOOM_APEX_Y, sign * BOOM_APEX_HALF_SPAN), 0.55, 0.55, 0.04), TINT_COOL)
    addGeometry(paintGrey, beamGeo(new Vec3(LEG_BACK_X, 23.8, sign * LEG_HALF_SPAN), new Vec3(BOOM_APEX_X, BOOM_APEX_Y, sign * BOOM_APEX_HALF_SPAN), 0.5, 0.5, 0.04), TINT_COOL)
    for (const [towerX, strutRadius] of [
      [44, 0.1],
      [58, 0.1],
    ] as Array<[number, number]>) {
      const apexPoint = new Vec3(BOOM_APEX_X + 0.3, BOOM_APEX_Y, sign * BOOM_APEX_HALF_SPAN)
      const towerPoint = new Vec3(towerX, UPPER_GIRDER_Y + 1.45, sign * BOOM_HALF_WIDTH)
      addGeometry(paintGrey, strutGeo(apexPoint, towerPoint, strutRadius, 8), TINT_COOL)
      const midPoint = apexPoint.clone().lerpVectors(apexPoint, towerPoint, 0.5)
      addGeometry(paintGrey, boxGeo(midPoint.x - 0.3, midPoint.y - 0.16, midPoint.z - 0.14, midPoint.x + 0.3, midPoint.y + 0.16, midPoint.z + 0.14, 0.03), TINT_STEEL)
    }
    addGeometry(steelDark, strutGeo(new Vec3(BOOM_APEX_X + 0.2, BOOM_APEX_Y + 0.35, sign * 0.9), new Vec3(50, UPPER_GIRDER_Y + 0.2, sign * 1), 0.022, 5))
    addGeometry(steelDark, cylGeo(0.5, 0.5, 0.18, 'z', BOOM_APEX_X, BOOM_APEX_Y + 0.25, sign * 0.9, 16))
  }
  addGeometry(paintGrey, boxGeo(BOOM_APEX_X - 0.45, BOOM_APEX_Y - 0.35, -BOOM_APEX_HALF_SPAN - 0.5, BOOM_APEX_X + 0.45, BOOM_APEX_Y + 0.3, BOOM_APEX_HALF_SPAN + 0.5, 0.05), TINT_COOL)
  {
    const frontApexPoint = (t: number, side: number) =>
      new Vec3(LEG_FRONT_X + (BOOM_APEX_X - LEG_FRONT_X) * t, 23.8 + (BOOM_APEX_Y - 23.8) * t, side * (LEG_HALF_SPAN + (BOOM_APEX_HALF_SPAN - LEG_HALF_SPAN) * t))
    const backApexPoint = (t: number, side: number) =>
      new Vec3(LEG_BACK_X + (BOOM_APEX_X - LEG_BACK_X) * t, 23.8 + (BOOM_APEX_Y - 23.8) * t, side * (LEG_HALF_SPAN + (BOOM_APEX_HALF_SPAN - LEG_HALF_SPAN) * t))
    addGeometry(paintGrey, beamGeo(frontApexPoint(0.5, -1), frontApexPoint(0.5, 1), 0.3, 0.3, 0.02), TINT_COOL)
    addGeometry(paintGrey, beamGeo(backApexPoint(0.55, -1), backApexPoint(0.55, 1), 0.3, 0.3, 0.02), TINT_COOL)
    addGeometry(paintGrey, strutGeo(backApexPoint(0.55, -1), frontApexPoint(0.5, -1), 0.09, 6), TINT_COOL)
    addGeometry(paintGrey, strutGeo(backApexPoint(0.55, 1), frontApexPoint(0.5, 1), 0.09, 6), TINT_COOL)
    const apexNear = frontApexPoint(0.02, 1)
    const apexFar = frontApexPoint(0.97, 1)
    for (const railOffset of [-0.22, 0.22]) {
      addGeometry(steelGalv, strutGeo(new Vec3(apexNear.x - 0.42, apexNear.y, apexNear.z + railOffset), new Vec3(apexFar.x - 0.42, apexFar.y, apexFar.z + railOffset), 0.02, 4))
    }
    for (let t = 0.03; t < 1; t += 0.045) {
      const ladderPoint = apexNear.clone().lerpVectors(apexNear, apexFar, t)
      addGeometry(steelGalv, strutGeo(new Vec3(ladderPoint.x - 0.42, ladderPoint.y, ladderPoint.z - 0.22), new Vec3(ladderPoint.x - 0.42, ladderPoint.y, ladderPoint.z + 0.22), 0.012, 4))
    }
  }

  addGeometry(paintGrey, boxGeo(BOOM_ROOT_X + 0.05, UPPER_GIRDER_Y, -3.6, BOOM_ROOT_X + 0.55, UPPER_GIRDER_Y + 0.4, 3.6, 0.04), TINT_COOL)
  for (const sign of [-1, 1]) {
    addGeometry(paintGrey, boxGeo(BOOM_ROOT_X + 0.08, UPPER_GIRDER_Y + 0.4, sign * 3.3 - 0.2, BOOM_ROOT_X + 0.52, UPPER_GIRDER_Y + 1, sign * 3.3 + 0.2, 0.03), TINT_STEEL)
    addGeometry(paintGrey, strutGeo(new Vec3(BOOM_APEX_X - 0.3, BOOM_APEX_Y, sign * BOOM_APEX_HALF_SPAN), new Vec3(BOOM_ROOT_X + 0.3, UPPER_GIRDER_Y + 0.8, sign * 3.3), 0.1, 8), TINT_COOL)
    addGeometry(steelGalv, cylGeo(0.12, 0.12, 0.6, 'z', BOOM_ROOT_X + 0.3, UPPER_GIRDER_Y + 0.8, sign * 3.3, 10))
  }
  addGeometry(steelGalv, boxGeo(BOOM_APEX_X - 1, BOOM_APEX_Y + 0.3, -BOOM_APEX_HALF_SPAN - 0.6, BOOM_APEX_X + 1, BOOM_APEX_Y + 0.34, BOOM_APEX_HALF_SPAN + 0.6))
  railing(
    batch,
    paintYellow,
    [
      new Vec3(BOOM_APEX_X - 0.98, BOOM_APEX_Y + 0.34, -BOOM_APEX_HALF_SPAN - 0.58),
      new Vec3(BOOM_APEX_X + 0.98, BOOM_APEX_Y + 0.34, -BOOM_APEX_HALF_SPAN - 0.58),
      new Vec3(BOOM_APEX_X + 0.98, BOOM_APEX_Y + 0.34, BOOM_APEX_HALF_SPAN + 0.58),
      new Vec3(BOOM_APEX_X - 0.98, BOOM_APEX_Y + 0.34, BOOM_APEX_HALF_SPAN + 0.58),
      new Vec3(BOOM_APEX_X - 0.98, BOOM_APEX_Y + 0.34, -BOOM_APEX_HALF_SPAN - 0.58),
    ],
    { postSpacing: 1.2, tint: TINT_WARM }
  )
  addGeometry(steelGalv, strutGeo(new Vec3(BOOM_APEX_X, BOOM_APEX_Y + 0.34, 0), new Vec3(BOOM_APEX_X, BOOM_APEX_Y + 2, 0), 0.045, 6))
  addGeometry(steelGalv, strutGeo(new Vec3(BOOM_APEX_X, BOOM_APEX_Y + 2, 0), new Vec3(BOOM_APEX_X, BOOM_APEX_Y + 3.6, 0), 0.016, 4))
  addGeometry(steelGalv, strutGeo(new Vec3(BOOM_APEX_X - 0.5, BOOM_APEX_Y + 1.5, 0), new Vec3(BOOM_APEX_X + 0.5, BOOM_APEX_Y + 1.5, 0), 0.018, 4))
  for (const boomRootX of [-0.5, 0.5]) {
    addGeometry(steelDark, cylGeo(0.1, 0.12, 0.1, 'y', BOOM_APEX_X + boomRootX, BOOM_APEX_Y + 1.56, 0, 8))
    lampTarget.add(octahedronGeo(BOOM_APEX_X + boomRootX, BOOM_APEX_Y + 1.72, 0, 0.15), [10, 0.5, 0.25], 2.6, 0, 0.45)
  }

  const cabinX0 = 20.4
  const cabinX1 = 27.9
  const cabinFloorY = UPPER_GIRDER_Y
  const cabinRoofY = 26
  const cabinHalfDepth = 2.9
  addGeometry(paintWhite, boxGeo(cabinX0, cabinFloorY, -cabinHalfDepth, cabinX1, cabinRoofY, cabinHalfDepth, 0.06), TINT_WHITE)
  addGeometry(paintGrey, boxGeo(cabinX0 - 0.15, cabinFloorY - 0.12, -cabinHalfDepth - 0.15, cabinX1 + 0.15, cabinFloorY + 0.1, cabinHalfDepth + 0.15, 0.03), TINT_STEEL)
  addGeometry(steelGalv, boxGeo(cabinX0 - 0.2, cabinRoofY, -cabinHalfDepth - 0.2, cabinX1 + 0.2, cabinRoofY + 0.12, cabinHalfDepth + 0.2, 0.03))
  for (let mullionX = cabinX0 + 1.3; mullionX < cabinX1; mullionX += 1.3) {
    for (const mullionSide of [-1, 1]) {
      addGeometry(paintWhite, boxGeo(mullionX - 0.02, cabinFloorY + 0.1, mullionSide * cabinHalfDepth - 0.015, mullionX + 0.02, cabinRoofY, mullionSide * cabinHalfDepth + 0.015), [0.7, 0.72, 0.74])
    }
  }
  function addLouver(panelX: number, panelY: number, panelZ: number, panelWidth: number, panelHeight: number, panelYaw: number) {
    const panelGeos: Geo[] = [boxGeo(-panelWidth / 2, -panelHeight / 2, 0, panelWidth / 2, panelHeight / 2, 0.02)]
    const slatCount = Math.round(panelHeight / 0.12)
    for (let slatIndex = 0; slatIndex < slatCount; slatIndex++) {
      const slatGeo = boxGeo(-panelWidth / 2 + 0.03, -0.012, 0, panelWidth / 2 - 0.03, 0.012, 0.11)
      rotateXGeo(slatGeo, 0.7)
      translateGeo(slatGeo, 0, -panelHeight / 2 + (slatIndex + 0.5) * (panelHeight / slatCount), 0.03)
      panelGeos.push(slatGeo)
    }
    for (const panelGeo of panelGeos) {
      rotateYGeo(panelGeo, panelYaw)
      translateGeo(panelGeo, panelX, panelY, panelZ)
    }
    addGeometry(steelDark, panelGeos.shift() ?? null)
    addGeometry(steelGalv, panelGeos)
  }
  for (const side of [-1, 1]) {
    for (const panelX of [cabinX0 + 1.4, cabinX0 + 3.9, cabinX0 + 6.1]) {
      addLouver(panelX, 24.5, side * (cabinHalfDepth + 0.005), 1.5, 1.3, side > 0 ? 0 : Math.PI)
    }
  }
  addLouver(cabinX0 - 0.005, 23.75, -1.9, 1.4, 1.1, -Math.PI / 2)
  addGeometry(paintWhite, boxGeo(cabinX0 - 0.03, cabinFloorY + 0.15, 0.8, cabinX0, cabinFloorY + 2.15, 1.7, 0.01), [0.6, 0.64, 0.68])
  addGeometry(steelGalv, strutGeo(new Vec3(cabinX0 - 0.06, cabinFloorY + 1, 1.55), new Vec3(cabinX0 - 0.06, cabinFloorY + 1.3, 1.55), 0.014, 5))
  addGeometry(steelGalv, boxGeo(cabinX0 - 0.9, cabinFloorY + 0.05, 0.3, cabinX0, cabinFloorY + 0.1, 2.2))
  railing(
    batch,
    paintYellow,
    [
      new Vec3(cabinX0, cabinFloorY + 0.1, 0.32),
      new Vec3(cabinX0 - 0.88, cabinFloorY + 0.1, 0.32),
      new Vec3(cabinX0 - 0.88, cabinFloorY + 0.1, 2.18),
      new Vec3(cabinX0, cabinFloorY + 0.1, 2.18),
    ],
    { postSpacing: 1, tint: TINT_WARM }
  )
  addGeometry(mat('paint_white'), planeGeo(3.3, 1.1, cabinX0 - 0.012, 25.2, 0, -Math.PI / 2))
  railing(
    batch,
    paintYellow,
    [
      new Vec3(cabinX0, cabinRoofY + 0.12, -cabinHalfDepth),
      new Vec3(cabinX1, cabinRoofY + 0.12, -cabinHalfDepth),
      new Vec3(cabinX1, cabinRoofY + 0.12, cabinHalfDepth),
      new Vec3(cabinX0, cabinRoofY + 0.12, cabinHalfDepth),
      new Vec3(cabinX0, cabinRoofY + 0.12, -cabinHalfDepth),
    ],
    { postSpacing: 1.95, tint: TINT_WARM }
  )
  for (const side of [cabinX0 + 1.9, cabinX0 + 5.6]) {
    addGeometry(steelGalv, cylGeo(0.28, 0.28, 0.5, 'y', side, cabinRoofY + 0.37, -1.2, 10))
    addGeometry(steelGalv, cylGeo(0.1, 0.5, 0.22, 'y', side, cabinRoofY + 0.72, -1.2, 10))
  }
  addGeometry(steelDark, cylGeo(0.13, 0.13, 1.6, 'y', cabinX0 + 3.7, cabinRoofY + 0.9, 1.9, 8))
  addGeometry(steelDark, cylGeo(0.2, 0.14, 0.2, 'y', cabinX0 + 3.7, cabinRoofY + 1.75, 1.9, 8))
  addGeometry(paintWhite, boxGeo(cabinX0 + 5.4, cabinRoofY + 0.12, 0.4, cabinX0 + 6.7, cabinRoofY + 0.85, 1.8, 0.03), [0.7, 0.72, 0.75])
  addGeometry(steelGalv, strutGeo(new Vec3(cabinX0 + 0.3, cabinRoofY + 0.12, 2.5), new Vec3(cabinX0 + 0.3, cabinRoofY + 1.9, 2.5), 0.03, 5))
  lampTarget.add(octahedronGeo(cabinX0 + 0.3, cabinRoofY + 2.02, 2.5, 0.13), [9, 0.5, 0.25], 2.6, 0.25, 0.45)

  const stairNearZ = 6.15
  const stairMidZ = 6.97
  const stairFarZ = 7.8
  const stairTowerX = [19.4, 20.6]
  const stairTowerX2 = [26.4, 27.6]
  function addStairFlight(fromX: number, fromY: number, toX: number, toY: number, nearZ: number, farZ: number) {
    const rise = toY - fromY
    const stepCount = Math.max(2, Math.round(rise / 0.21))
    for (const railZ of [nearZ + 0.03, farZ - 0.03]) {
      addGeometry(steelGalv, beamGeo(new Vec3(fromX, fromY - 0.12, railZ), new Vec3(toX, toY - 0.12, railZ), 0.05, 0.24))
      addGeometry(paintYellow, strutGeo(new Vec3(fromX, fromY + 1, railZ), new Vec3(toX, toY + 1, railZ), 0.024, 5), TINT_WARM)
      addGeometry(paintYellow, strutGeo(new Vec3(fromX, fromY + 0.5, railZ), new Vec3(toX, toY + 0.5, railZ), 0.018, 4), TINT_WARM)
      for (let postIndex = 0; postIndex <= 4; postIndex++) {
        const postT = postIndex / 4
        const postX = fromX + (toX - fromX) * postT
        const postY = fromY + rise * postT
        addGeometry(paintYellow, strutGeo(new Vec3(postX, postY - 0.05, railZ), new Vec3(postX, postY + 1, railZ), 0.02, 4), TINT_WARM)
      }
    }
    for (let stepIndex = 1; stepIndex <= stepCount; stepIndex++) {
      const stepT = (stepIndex - 0.5) / stepCount
      const stepX = fromX + (toX - fromX) * stepT
      const stepY = fromY + rise * (stepIndex / stepCount)
      addGeometry(steelGalv, boxGeo(stepX - 0.13, stepY - 0.03, nearZ + 0.06, stepX + 0.13, stepY, farZ - 0.06))
    }
  }
  function addLanding(landingX0: number, landingX1: number, landingY: number, landingSide: number) {
    addGeometry(steelGalv, boxGeo(landingX0, landingY - 0.05, stairNearZ, landingX1, landingY, stairFarZ))
    addGeometry(steelGalv, boxGeo(landingX0, landingY - 0.2, stairNearZ, landingX1, landingY - 0.05, stairNearZ + 0.06))
    addGeometry(steelGalv, boxGeo(landingX0, landingY - 0.2, stairFarZ - 0.06, landingX1, landingY - 0.05, stairFarZ))
    const railEndX = landingSide > 0 ? landingX1 - 0.03 : landingX0 + 0.03
    const railCornerX = landingSide > 0 ? landingX0 : landingX1
    railing(
      batch,
      paintYellow,
      [
        new Vec3(railCornerX, landingY, stairFarZ - 0.03),
        new Vec3(railEndX, landingY, stairFarZ - 0.03),
        new Vec3(railEndX, landingY, stairNearZ + 0.03),
      ],
      { postSpacing: 0.9, tint: TINT_WARM }
    )
  }
  const landingHeights = [3.6, 6.9, 10.2, 13.5, 16.8, 20.1]
  for (let landingIndex = 0; landingIndex < 5; landingIndex++) {
    if (landingIndex % 2 === 0) {
      addLanding(stairTowerX[0], stairTowerX[1], landingHeights[landingIndex], -1)
      addStairFlight(stairTowerX[1], landingHeights[landingIndex], stairTowerX2[0], landingHeights[landingIndex + 1], stairNearZ, stairMidZ)
    } else {
      addLanding(stairTowerX2[0], stairTowerX2[1], landingHeights[landingIndex], 1)
      addStairFlight(stairTowerX2[0], landingHeights[landingIndex], stairTowerX[1], landingHeights[landingIndex + 1], stairMidZ, stairFarZ)
    }
  }
  addLanding(stairTowerX2[0], stairTowerX2[1], landingHeights[5], 1)
  addStairFlight(stairTowerX2[0], landingHeights[5], 23.4, 21.9, stairMidZ, stairFarZ)
  addGeometry(steelGalv, boxGeo(22.5, 21.85, BOOM_HALF_WIDTH + 1.35, 23.4, 21.9, stairFarZ))
  railing(
    batch,
    paintYellow,
    [
      new Vec3(22.53, 21.9, BOOM_HALF_WIDTH + 1.4),
      new Vec3(22.53, 21.9, stairFarZ - 0.03),
      new Vec3(23.37, 21.9, stairFarZ - 0.03),
    ],
    { postSpacing: 1.3, tint: TINT_WARM }
  )
  railing(
    batch,
    paintYellow,
    [new Vec3(23.37, 21.9, BOOM_HALF_WIDTH + 1.4), new Vec3(23.37, 21.9, stairMidZ)],
    { postSpacing: 1.3, tint: TINT_WARM }
  )
  addGeometry(steelGalv, boxGeo(stairTowerX2[0], 13.45, 4.95, stairTowerX2[1], 13.5, stairNearZ))
  for (const postX of [stairTowerX[0], stairTowerX2[1]]) {
    for (const postZ of [stairNearZ - 0.05, stairFarZ + 0.05]) {
      addGeometry(paintGrey, boxGeo(postX - 0.07, 3.3, postZ - 0.07, postX + 0.07, 21.4, postZ + 0.07), TINT_COOL)
    }
  }
  for (let landingIndex = 0; landingIndex < landingHeights.length; landingIndex++) {
    const postY = landingHeights[landingIndex] - 0.25
    addGeometry(paintGrey, boxGeo(stairTowerX[0], postY - 0.06, stairFarZ + 0, stairTowerX2[1], postY + 0.06, stairFarZ + 0.1), TINT_STEEL)
    for (const postX of [stairTowerX[0], stairTowerX2[1]]) {
      addGeometry(paintGrey, boxGeo(postX - 0.05, postY - 0.06, 5.9, postX + 0.05, postY + 0.06, stairFarZ + 0.1), TINT_STEEL)
    }
    if (landingIndex < landingHeights.length - 1) {
      const nextPostY = landingHeights[landingIndex + 1] - 0.25
      addGeometry(paintGrey, strutGeo(new Vec3(stairTowerX[0], postY, stairFarZ + 0.05), new Vec3(stairTowerX2[1], nextPostY, stairFarZ + 0.05), 0.03, 5), TINT_COOL)
      addGeometry(paintGrey, strutGeo(new Vec3(stairTowerX2[1], postY, stairFarZ + 0.05), new Vec3(stairTowerX[0], nextPostY, stairFarZ + 0.05), 0.03, 5), TINT_COOL)
    }
  }
  {
    const ladderX = stairTowerX[0] - 0.05
    const ladderZ = 7.35
    for (const railOffset of [-0.22, 0.22]) {
      addGeometry(steelGalv, strutGeo(new Vec3(ladderX, 0.05, ladderZ + railOffset), new Vec3(ladderX, 4.75, ladderZ + railOffset), 0.022, 5))
    }
    for (let rungY = 0.3; rungY < 4.7; rungY += 0.3) {
      addGeometry(steelGalv, strutGeo(new Vec3(ladderX, rungY, ladderZ - 0.22), new Vec3(ladderX, rungY, ladderZ + 0.22), 0.012, 4))
    }
    const cageArcPoints = (height: number) => {
      const arcPoints: Vec3[] = []
      for (let arcIndex = 0; arcIndex <= 8; arcIndex++) {
        const arcAngle = (Math.PI * arcIndex) / 8
        arcPoints.push(new Vec3(ladderX - Math.sin(arcAngle) * 0.7, height, ladderZ - Math.cos(arcAngle) * 0.36))
      }
      return arcPoints
    }
    for (let cageY = 2.3; cageY <= 4.75; cageY += 0.6) {
      for (const cageGeo of polylineGeo(cageArcPoints(cageY), 0.012, 4)) addGeometry(steelGalv, cageGeo)
    }
    for (let barStep = 1; barStep < 8; barStep += 1.5) {
      const barAngle = (Math.PI * barStep) / 8
      addGeometry(
        steelGalv,
        strutGeo(
          new Vec3(ladderX - Math.sin(barAngle) * 0.7, 2.3, ladderZ - Math.cos(barAngle) * 0.36),
          new Vec3(ladderX - Math.sin(barAngle) * 0.7, 4.75, ladderZ - Math.cos(barAngle) * 0.36),
          0.01,
          4
        )
      )
    }
    colliders.push({ min: [ladderX - 0.72, 0, ladderZ - 0.4], max: [ladderX + 0.05, 4.7, ladderZ + 0.4], bulletOnly: false })
  }
  addGeometry(steelDark, boxGeo(13, 21.02, -BOOM_HALF_WIDTH - 0.95, TROLLEY_X - 1.2, 21.12, -BOOM_HALF_WIDTH - 0.85))
  for (let tieX = 13.5; tieX < TROLLEY_X - 1.2; tieX += 3.3) {
    addGeometry(steelDark, boxGeo(tieX - 0.03, 21.1, -BOOM_HALF_WIDTH - 0.93, tieX + 0.03, 21.86, -BOOM_HALF_WIDTH - 0.87))
  }
  {
    const tieSpacing = (TROLLEY_X - 1.6 - 13.6) / 15
    for (let tieIndex = 0; tieIndex < 15; tieIndex++) {
      const tieX = 13.6 + tieIndex * tieSpacing
      const tieSag = 1.1 + 0.25 * Math.sin(tieIndex * 2.1)
      addGeometry(steelDark, boxGeo(tieX - 0.1, 20.9, -BOOM_HALF_WIDTH - 0.98, tieX + 0.1, 21.02, -BOOM_HALF_WIDTH - 0.82))
      for (const tieOffset of [-0.05, 0.05]) {
        const tiePoints: Vec3[] = []
        for (let pointIndex = 0; pointIndex <= 7; pointIndex++) {
          const pointT = pointIndex / 7
          tiePoints.push(
            new Vec3(
              tieX + tieSpacing * pointT,
              20.92 - tieSag * (1 - (2 * pointT - 1) ** 2),
              -BOOM_HALF_WIDTH - 0.9 + tieOffset
            )
          )
        }
        for (const geo of polylineGeo(tiePoints, 0.03, 4)) addGeometry(steelDark, geo)
      }
    }
  }
  function addFloodlightPanel(panelX: number, panelY: number, lightZBase: number, lightCount: number, panelAxis: 'x' | 'z' = 'z') {
    const panelSpan = lightCount * 0.46
    if (panelAxis === 'z') {
      addGeometry(steelDark, boxGeo(panelX - 0.03, panelY, lightZBase - panelSpan / 2, panelX + 0.03, panelY + 0.06, lightZBase + panelSpan / 2))
    } else {
      addGeometry(steelDark, boxGeo(panelX - panelSpan / 2, panelY, lightZBase - 0.03, panelX + panelSpan / 2, panelY + 0.06, lightZBase + 0.03))
    }
    for (let lightIndex = 0; lightIndex < lightCount; lightIndex++) {
      const lightOffset = (lightIndex - (lightCount - 1) / 2) * 0.46
      const lightX = panelAxis === 'z' ? panelX : panelX + lightOffset
      const lightZ = panelAxis === 'z' ? lightZBase + lightOffset : lightZBase
      addGeometry(steelDark, boxGeo(lightX - 0.17, panelY - 0.2, lightZ - 0.17, lightX + 0.17, panelY, lightZ + 0.17, 0.02))
      addGeometry(beaconEmissive, boxGeo(lightX - 0.14, panelY - 0.215, lightZ - 0.14, lightX + 0.14, panelY - 0.2, lightZ + 0.14))
    }
  }
  for (const panelX of [33, 47.5, 59.5]) {
    for (const side of [-1, 1]) addFloodlightPanel(panelX, 21.3, side * (BOOM_HALF_WIDTH + 1.3), 3, 'x')
  }
  for (const panelX of [-1, 1]) {
    addFloodlightPanel(23.5, 12.28, panelX * (LEG_HALF_SPAN - 0.2), 4, 'x')
    addFloodlightPanel(15, 21.3, panelX * (BOOM_HALF_WIDTH + 1.3), 2, 'x')
  }
  addFloodlightPanel(LEG_FRONT_X + 0.1, 12.28, 0, 3, 'z')
  addFloodlightPanel(LEG_BACK_X - 0.1, 12.28, 0, 3, 'z')
  addFloodlightPanel(BOOM_APEX_X + 0.6, BOOM_APEX_Y - 0.55, 0, 3, 'z')
  addGeometry(paintYellow, boxGeo(TROLLEY_X - 2.3, 21.35, -1.25, TROLLEY_X + 2.3, 22.2, 1.25, 0.06), TINT_WARM)
  addGeometry(paintYellow, boxGeo(TROLLEY_X - 1.6, 20.7, -1.1, TROLLEY_X + 1.6, 21.35, 1.1, 0.05), TINT_WARM)
  for (const trolleyX of [-1.8, 1.8]) {
    for (const side of [-1, 1]) {
      addGeometry(steelDark, cylGeo(0.24, 0.24, 0.16, 'z', TROLLEY_X + trolleyX, 22.42, side * 1.3, 12))
      addGeometry(paintYellow, boxGeo(TROLLEY_X + trolleyX - 0.35, 22.1, side * 1.3 - 0.14, TROLLEY_X + trolleyX + 0.35, 22.5, side * 1.3 + 0.14, 0.03), TINT_WARM)
    }
  }
  addGeometry(steelDark, cylGeo(0.42, 0.42, 1.5, 'z', TROLLEY_X - 0.9, 22.35, 0, 14))
  addGeometry(steelDark, cylGeo(0.42, 0.42, 1.5, 'z', TROLLEY_X + 0.9, 22.35, 0, 14))

  const cabX0 = TROLLEY_X + 0.25
  const cabX1 = TROLLEY_X + 2.65
  const cabNearZ = 2.35
  const cabFarZ = 4.4
  const cabFloorY = 18.3
  const cabRoofY = 20.7
  for (const frameX of [cabX0 + 0.12, cabX1 - 0.3]) {
    addGeometry(paintYellow, boxGeo(frameX - 0.12, 20.88, -1, frameX + 0.12, 21.16, cabFarZ, 0.03), TINT_WARM)
    for (const frameZ of [cabNearZ + 0.1, cabFarZ - 0.1]) {
      addGeometry(paintYellow, boxGeo(frameX - 0.06, cabRoofY, frameZ - 0.06, frameX + 0.06, 20.9, frameZ + 0.06), TINT_WARM)
    }
  }
  addGeometry(paintWhite, boxGeo(cabX0, cabFloorY, cabNearZ, cabX1, cabFloorY + 0.14, cabFarZ, 0.03), TINT_WHITE)
  addGeometry(paintWhite, boxGeo(cabX0 - 0.08, cabRoofY - 0.02, cabNearZ - 0.08, cabX1 + 0.12, cabRoofY + 0.12, cabFarZ + 0.08, 0.03), TINT_WHITE)
  addGeometry(paintWhite, boxGeo(cabX0, cabFloorY + 0.14, cabNearZ, cabX0 + 0.08, cabRoofY, cabFarZ), TINT_WHITE)
  for (const frameX of [cabNearZ, cabFarZ - 0.06]) {
    addGeometry(paintWhite, boxGeo(cabX0, cabFloorY + 0.14, frameX, cabX1 - 0.5, cabFloorY + 0.95, frameX + 0.06), TINT_WHITE)
    addGeometry(glass, boxGeo(cabX0 + 0.08, cabFloorY + 0.95, frameX + 0.02, cabX1 - 0.06, cabRoofY, frameX + 0.04))
    addGeometry(glass, boxGeo(cabX1 - 0.5, cabFloorY + 0.14, frameX + 0.02, cabX1 - 0.06, cabFloorY + 0.95, frameX + 0.04))
  }
  for (const frameX of [cabX1 - 0.06]) {
    for (const frameZ of [cabNearZ, cabFarZ - 0.06, (cabNearZ + cabFarZ) / 2 - 0.03]) {
      addGeometry(paintWhite, boxGeo(frameX, cabFloorY + 0.14, frameZ, frameX + 0.06, cabRoofY, frameZ + 0.06), TINT_WHITE)
    }
  }
  addGeometry(glass, boxGeo(cabX1 - 0.04, cabFloorY + 0.14, cabNearZ + 0.06, cabX1 - 0.02, cabRoofY, cabFarZ - 0.06))
  addGeometry(glass, boxGeo(cabX1 - 0.9, cabFloorY + 0.02, cabNearZ + 0.3, cabX1 - 0.1, cabFloorY + 0.04, cabFarZ - 0.3))
  addGeometry(steelDark, boxGeo(cabX0 + 0.9, cabFloorY + 0.14, 3.1, cabX0 + 1.45, cabFloorY + 0.6, 3.65, 0.04))
  addGeometry(steelDark, boxGeo(cabX0 + 0.82, cabFloorY + 0.6, 3.1, cabX0 + 0.96, cabFloorY + 1.35, 3.65, 0.04))
  for (const frameX of [2.75, 4]) {
    addGeometry(steelDark, boxGeo(cabX0 + 1.2, cabFloorY + 0.14, frameX - 0.16, cabX0 + 1.75, cabFloorY + 0.85, frameX + 0.16, 0.03))
    lampTarget.add(boxGeo(cabX0 + 1.3, cabFloorY + 0.855, frameX - 0.1, cabX0 + 1.6, cabFloorY + 0.865, frameX + 0.1), [0.75, 0.5, 0.26], 0)
  }
  lampTarget.add(boxGeo(cabX0 + 0.5, cabRoofY - 0.045, 3, cabX0 + 1.5, cabRoofY - 0.03, 3.2), [0.75, 0.5, 0.26], 0)
  addFloodlightPanel(cabX1 + 0.15, cabFloorY + 0.1, 3.37, 2, 'z')
  addGeometry(steelGalv, boxGeo(cabX0 - 0.9, cabFloorY + 0.1, cabNearZ, cabX0, cabFloorY + 0.14, cabFarZ))
  railing(
    batch,
    paintYellow,
    [
      new Vec3(cabX0, cabFloorY + 0.14, cabNearZ + 0.03),
      new Vec3(cabX0 - 0.87, cabFloorY + 0.14, cabNearZ + 0.03),
      new Vec3(cabX0 - 0.87, cabFloorY + 0.14, cabFarZ - 0.03),
      new Vec3(cabX0, cabFloorY + 0.14, cabFarZ - 0.03),
    ],
    { postSpacing: 1, tint: TINT_WARM }
  )

  if (isMergedCopy) {
    batch.remap = null
    batch.zOffset = 0
    batch.minSize = 0
    return null
  }

  const labels: LabelDraw[] = []
  {
    const labelText = 'SALTLINE 04'
    const labelAspect = measureLabelAspect(labelText, 'stencil')
    const labelAspectMax = Math.max(1, labelAspect)
    const labelHeight = Math.min(1.15, 8.6 / labelAspectMax)
    for (const side of [-1, 1]) {
      labels.push({
        text: labelText,
        font: 'stencil',
        color: 'white',
        geometry: triangulateGeo(
          planeGeo(labelHeight * labelAspectMax, labelHeight, 36.9, 22, side * (BOOM_HALF_WIDTH + 0.453), side > 0 ? 0 : Math.PI)
        ),
      })
    }
    const roofLabelHeight = Math.min(0.86, 9.4 / labelAspectMax)
    labels.push({
      text: labelText,
      font: 'stencil',
      color: 'white',
      geometry: triangulateGeo(planeGeo(roofLabelHeight * labelAspectMax, roofLabelHeight, LEG_BACK_X - 0.453, 13, 0, -Math.PI / 2)),
    })
  }

  const batches = batch.build({ cast: true, recv: true })
  const spreaderBatch = new Batch()
  const addSpreaderGeometry = (material: MatRef, geo: Geo | Geo[] | null, tint?: RGB) => spreaderBatch.add(material, geo, tint)
  const spreaderDrop = 8.3
  for (const legX of [-0.9, 0.9]) {
    for (const legZ of [-0.8, 0.8]) {
      addSpreaderGeometry(steelDark, strutGeo(new Vec3(legX, 0, legZ), new Vec3(legX * 0.8, -spreaderDrop, legZ * 0.7), 0.022, 5))
    }
  }
  addSpreaderGeometry(paintYellow, boxGeo(-0.95, -spreaderDrop - 0.55, -0.75, 0.95, -spreaderDrop, 0.75, 0.05), TINT_WARM)
  for (const legX of [-0.45, 0.45]) {
    addSpreaderGeometry(steelDark, cylGeo(0.3, 0.3, 0.12, 'z', 0, -spreaderDrop + 0.12, legX, 12))
  }
  const spreaderY = -spreaderDrop - 0.55
  const headY = spreaderY - 0.34
  for (const boomX of [-0.6, 0.6]) {
    addSpreaderGeometry(paintYellow, boxGeo(boomX - 0.16, headY, -6.02, boomX + 0.16, spreaderY, 6.02, 0.03), TINT_WARM)
  }
  for (const boomX of [-5.92, 5.92]) {
    addSpreaderGeometry(paintYellow, boxGeo(-1.22, headY, boomX - 0.14, 1.22, spreaderY, boomX + 0.14, 0.03), TINT_WARM)
  }
  addSpreaderGeometry(paintYellow, boxGeo(-0.9, headY - 0.02, -1.3, 0.9, spreaderY + 0.1, 1.3, 0.04), TINT_WARM)
  for (const boomX of [-1.2, 1.2]) {
    for (const boomZ of [-6, 6]) {
      addSpreaderGeometry(steelDark, boxGeo(boomX - 0.1, headY - 0.1, boomZ - 0.1, boomX + 0.1, headY + 0.05, boomZ + 0.1))
      addSpreaderGeometry(paintYellow, beamGeo(new Vec3(boomX * 1.02, headY, boomZ * 1.01), new Vec3(boomX * 1.22, headY - 0.55, boomZ * 1.04), 0.28, 0.03), TINT_WARM)
    }
  }
  const frameTopY = headY - 0.08
  const frameBottomY = frameTopY - 2.59
  const frameTint: RGB = [0.9, 0.82, 0.8]
  addSpreaderGeometry(paintRed, boxGeo(-1.2, frameBottomY, -6.08, 1.2, frameTopY, 6.08, 0.03), frameTint)
  for (const frameX of [-1.22, 1.22]) {
    for (let ribZ = -5.7; ribZ <= 5.71; ribZ += 0.57) {
      addSpreaderGeometry(paintRed, boxGeo(frameX - 0.02, frameBottomY + 0.16, ribZ - 0.1, frameX + 0.02, frameTopY - 0.12, ribZ + 0.1), frameTint)
    }
  }
  for (const frameZ of [-6.095, 6.095]) {
    for (const frameX of [-1.22, 1.22]) {
      addSpreaderGeometry(paintRed, boxGeo(frameX - 0.08, frameBottomY, frameZ - 0.08, frameX + 0.08, frameTopY, frameZ + 0.08), [0.7, 0.62, 0.6])
    }
  }
  for (const frameZ of [-0.8, -0.3, 0.3, 0.8]) {
    addSpreaderGeometry(steelDark, strutGeo(new Vec3(frameZ, frameBottomY + 0.08, 6.1), new Vec3(frameZ, frameTopY - 0.08, 6.1), 0.02, 5))
  }

  return {
    batches,
    spreader: spreaderBatch.build({ cast: true, recv: true }),
    spreaderPos: [TROLLEY_X, 20.7, 0],
    labels,
    colliders: colliders,
    tris: batch.tris + spreaderBatch.tris,
  }
}

/** Options for `buildDistantCrane`. */
export interface DistantCraneOptions {
  /** Uniform scale applied to the silhouette. */
  scale?: number
  up?: boolean
  tint?: RGB
}

/**
 * Build a distant crane silhouette — original `mb`.
 *
 * @param batch - Destination batch
 * @param material - Material assigned to the silhouette
 * @param t - World X position
 * @param n - World Z position
 * @param opts - Scale, boom-up flag and tint
 * @returns The beacon position (top of the boom) for the blinking light
 */
export function buildDistantCrane(
  batch: Batch,
  material: MatRef,
  worldX: number,
  worldZ: number,
  { scale = 1, up = false, tint = [0.3, 0.36, 0.44] as RGB }: DistantCraneOptions = {}
): [number, number, number] {
  const geos: Geo[] = []
  const addBox = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    geos.push(boxGeo(x0, y0, z0, x1, y1, z1))
  }
  for (const legX of [-5, 5]) {
    for (const legZ of [-5.4, 5.4]) {
      addBox(legX - 0.6, 0, legZ - 0.6, legX + 0.6, 24, legZ + 0.6)
    }
  }
  for (const railZ of [-5.4, 5.4]) {
    addBox(-5, 12.5, railZ - 0.45, 5, 13.5, railZ + 0.45)
    addBox(-5, 23, railZ - 0.4, 5, 23.8, railZ + 0.4)
    geos.push(beamGeo(new Vec3(-5, 13.5, railZ), new Vec3(5, 23, railZ), 0.4, 0.4))
  }
  for (const legX of [-5, 5]) {
    addBox(legX - 0.45, 12.5, -5.4, legX + 0.45, 13.5, 5.4)
    addBox(legX - 0.45, 22.8, -5.4, legX + 0.45, 23.8, 5.4)
    addBox(legX - 0.45, 3.6, -5.4, legX + 0.45, 4.6, 5.4)
  }
  addBox(-11.5, 21.2, -2.3, 6.3, 22.8, 2.3)
  addBox(-10.9, 22.8, -2.9, -3.1, 26, 2.9)
  for (const boomZ of [-1, 1]) {
    geos.push(beamGeo(new Vec3(5, 23.8, boomZ * 5.4), new Vec3(4.1, 30, boomZ * 1.5), 0.6, 0.6))
    geos.push(beamGeo(new Vec3(-5, 23.8, boomZ * 5.4), new Vec3(4.1, 30, boomZ * 1.5), 0.5, 0.5))
  }
  addBox(3.6, 29.6, -2, 4.6, 30.4, 2)
  if (up) {
    geos.push(beamGeo(new Vec3(6.6, 22, 0), new Vec3(10.5, 52, 0), 4.6, 1.6))
    geos.push(beamGeo(new Vec3(4.1, 30, 0), new Vec3(9.4, 44, 0), 0.3, 0.3))
  } else {
    addBox(6.6, 21.2, -2.3, 38.5, 22.8, 2.3)
    geos.push(beamGeo(new Vec3(4.1, 30, 0), new Vec3(20.5, 24.3, 0), 0.3, 0.3))
    geos.push(beamGeo(new Vec3(4.1, 30, 0), new Vec3(34.5, 24.3, 0), 0.3, 0.3))
    addBox(15, 18.3, 2.4, 19.5, 22.2, 4.4)
  }
  for (const boomZ of geos) {
    scaleGeo(boomZ, scale, scale, scale)
    translateGeo(boomZ, worldX, 0, worldZ)
    batch.add(material, boomZ, tint)
  }
  return up ? [worldX + 10.5 * scale, 52.6 * scale, worldZ] : [worldX + 4.1 * scale, 31 * scale, worldZ]
}
