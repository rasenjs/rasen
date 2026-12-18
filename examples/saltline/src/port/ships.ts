/**
 * Backdrop ships — the original's `src/world/backdrop/ships.js`.
 *
 * `buildShip` builds the container ship KITTIWAKE (hull, superstructure,
 * containers, funnel, mast, gangway and mooring lines). `buildBoat` builds the
 * small inflatable workboat with its tube hull, console, outboard motor and
 * lamps.
 */

import {
  Batch,
  CatmullRomCurve,
  LampBatch,
  Quat,
  Vec3,
  applyQuat,
  beamGeo,
  boxGeo,
  capsuleGeometry,
  catenary,
  computeVertexNormals,
  cylGeo,
  hash2D,
  tintedNoise,
  mat,
  measureLabelAspect,
  octahedronGeo,
  polylineGeo,
  railing,
  rotateXGeo,
  rotateYGeo,
  rotateZGeo,
  scaleGeo,
  strutGeo,
  torusGeometry,
  translateGeo,
  triangulateGeo,
  tubeGeometry,
  vmat,
  type BuiltBatch,
  type Geo,
  type LabelDraw,
  type LampGeometry,
  type MatRef,
  type RGB,
} from './backdrop-geometry.ts'
import type { Collider } from './cranes.ts'

const HULL_CENTER_X = 41
const HALF_BEAM = 8
const HULL_START_Z = -9
const HULL_LENGTH = 63
const KEEL_Y = -4.4
const DECK_Y = 13
const WATERLINE_Y = -1.6

/** Hermite smoothstep clamped to [0, 1]. */
const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** Deck sheer (rise at stern and bow) as a function of length along the hull. */
const sheerRise = (length: number): number =>
  1.7 * Math.pow(Math.max(0, 1 - length / 20), 2) +
  0.5 * Math.pow(Math.max(0, (length - (HULL_LENGTH - 12)) / 12), 2)

/** Main deck height above the waterline at a given hull length. */
const deckHeight = (length: number): number => DECK_Y + sheerRise(length)

/** Bulwark height: low amidships, raised at the stern and bow. */
const bulwarkHeight = (length: number): number =>
  1.15 *
  (1 -
    smoothstep(14.5, 18, length) +
    smoothstep(HULL_LENGTH - 10.5, HULL_LENGTH - 8, length))

/** Top edge of the bulwark at a given hull length. */
const bulwarkTopY = (length: number): number => deckHeight(length) + bulwarkHeight(length)

const HULL_TOP_START_Y = bulwarkTopY(0)

/**
 * Point on the hull surface.
 *
 * @param length - Distance along the hull from the stern (m)
 * @param y - Height (m)
 * @param side - Side sign (-1 or +1)
 */
function hullPoint(length: number, y: number, side: number): Vec3 {
  // Stern taper in the Z direction plus a rounded cross-section that narrows
  // toward the bow.
  const zTaper = (HULL_TOP_START_Y - y) * 0.22
  const sternTaper = Math.max(0, 1 - length / 22)
  const z = HULL_START_Z - length - zTaper * sternTaper
  const heightFraction = Math.min(
    1,
    Math.max(0, (y - WATERLINE_Y) / (DECK_Y - WATERLINE_Y))
  )
  const sectionLength = 17 - 8.5 * Math.pow(heightFraction, 1.3)
  const alongSection = length / sectionLength
  const beamScale =
    alongSection >= 1
      ? 1
      : Math.pow(Math.sin((alongSection * Math.PI) / 2), 0.72)
  let halfBeam = 0.2 + (HALF_BEAM - 0.2) * beamScale
  // Pull the bow inwards over the last 10 m.
  const bowTaper = (length - (HULL_LENGTH - 10)) / 10
  if (bowTaper > 0) {
    halfBeam *= 1 - 0.24 * bowTaper * bowTaper * (1 - 0.6 * heightFraction)
  }
  return new Vec3(HULL_CENTER_X + side * halfBeam, y, z)
}

/** Outward surface normal of the hull at (length, y, side). */
function hullNormal(length: number, y: number, side: number): Vec3 {
  const dLength = hullPoint(length + 0.05, y, side).sub(
    hullPoint(Math.max(0, length - 0.05), y, side)
  )
  const dHeight = hullPoint(length, y + 0.05, side).sub(hullPoint(length, y - 0.05, side))
  const normal = dLength.cross(dHeight).normalize()
  if (normal.x * side + normal.z * 0.25 < 0) normal.negate()
  return normal
}

/**
 * Build a curved hull-surface patch between two lengths and heights.
 *
 * @param length0 - Start length along hull
 * @param length1 - End length along hull
 * @param y0 - Start height
 * @param y1 - End height
 * @param side - Side sign (-1 or +1)
 * @param offset - Offset along the surface normal
 * @param segments - Subdivisions along the length
 * @param rows - Subdivisions across the height
 */
function curvedPanel(
  length0: number,
  length1: number,
  y0: number,
  y1: number,
  side: number,
  offset = 0.012,
  segments = 6,
  rows = 1
): Geo {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let row = 0; row <= rows; row++) {
    for (let segment = 0; segment <= segments; segment++) {
      const length = length0 + ((length1 - length0) * segment) / segments
      const y = y0 + ((y1 - y0) * row) / rows
      const normal = hullNormal(length, y, side)
      const point = hullPoint(length, y, side).addScaledVector(normal, offset)
      positions.push(point.x, point.y, point.z)
      normals.push(normal.x, normal.y, normal.z)
      uvs.push(side < 0 ? 1 - segment / segments : segment / segments, row / rows)
    }
  }
  const cols = segments + 1
  for (let row = 0; row < rows; row++) {
    for (let segment = 0; segment < segments; segment++) {
      const a = row * cols + segment
      const b = a + 1
      const c = a + cols + 1
      const d = a + cols
      if (side > 0) indices.push(a, b, c, a, c, d)
      else indices.push(a, c, b, a, d, c)
    }
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
    indices,
  }
}

/** Accumulates flat vertex/index data for one ship material — original `D1`. */
class MeshBuilder {
  private positions: number[] = []
  private normals: number[] = []
  private uvs: number[] = []
  private colors: number[] = []

  pushVertex(position: Vec3, normal: Vec3, u: number, v: number, color: RGB): void {
    this.positions.push(position.x, position.y, position.z)
    this.normals.push(normal.x, normal.y, normal.z)
    this.uvs.push(u, v)
    this.colors.push(color[0], color[1], color[2])
  }

  /** Add a quad, winding it to face the supplied normal. */
  pushQuad(positions: Vec3[], normals: Vec3[], uvs: Array<[number, number]>, colors: RGB[]): void {
    const edgeA = positions[1].clone().sub(positions[0])
    const edgeB = positions[3].clone().sub(positions[0])
    const order =
      edgeA.cross(edgeB).dot(normals[0]) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]
    for (const index of order) {
      this.pushVertex(positions[index], normals[index], uvs[index][0], uvs[index][1], colors[index])
    }
  }

  toGeometry(): Geo {
    return {
      vertices: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uv: new Float32Array(this.uvs),
      vertexColors: new Float32Array(this.colors),
    }
  }
}

/** Geometry, labels, colliders and radar pivot produced by `buildShip`. */
export interface ShipResult {
  batches: BuiltBatch[]
  radar: BuiltBatch[]
  radarPos: [number, number, number]
  labels: LabelDraw[]
  colliders: Collider[]
  tris: number
  name: string
}

/**
 * Build the container ship KITTIWAKE — original minified builder.
 *
 * @param lamps - Lamp batch receiving navigation beacons
 */
export function buildShip(lamps: LampBatch): ShipResult {
  const t = new Batch()
  const n = vmat('hull_paint')
  const s = vmat('hull_red')
  const o = vmat('paint_white')
  const r = mat('steel_dark')
  const a = mat('steel_galv')
  const l = mat('rope')
  const c = mat('rubber')
  const u: RGB = [2.6, 1.75, 0.95]
  const h = ($: Geo | null) => lamps.add($, u, 0)
  const f = (material: MatRef, geo: Geo | Geo[] | null, tint?: RGB) => t.add(material, geo, tint)

  const p = [0, 0.35, 0.9, 1.8, 3, 4.5, 6, 8, 10, 12, 14.5, 17, 20]
  for (let $ = 23; $ < HULL_LENGTH - 0.5; $ += 3) p.push($)
  p.push(HULL_LENGTH)
  const d = [0, 0.17, 0.34, 0.5, 0.66, 0.83, 1]
  const v = ($: number): number[] => {
    const ue = deckHeight($)
    const me = [KEEL_Y, -2.3, -0.4, 1]
    for (let ee = 1; ee < d.length; ee++) me.push(1 + (ue - 1) * d[ee])
    me.push(bulwarkTopY($))
    return me
  }
  const g = 10
  const x = 3
  const y = new MeshBuilder()
  const b = new MeshBuilder()
  const m = ($: Vec3, ue: number, me: boolean, ee: number): RGB => {
    const B = tintedNoise($.x * 0.6, $.y, $.z * 0.6, undefined, 0.8)
    const P: [number, number, number] = [B[0] * ee, B[1] * ee, B[2] * ee]
    if (ue < x) {
      if ($.y < -0.2) {
        P[0] *= 0.55
        P[1] *= 0.72
        P[2] *= 0.55
      } else if (me) {
        P[0] *= 1.12
        P[1] *= 1
        P[2] *= 0.92
      }
    } else if ($.y < 1.1) {
      P[0] *= 1.7
      P[1] *= 1.62
      P[2] *= 1.45
    }
    return P
  }

  for (const $ of [-1, 1]) {
    for (let ue = 0; ue < p.length - 1; ue++) {
      const me = p[ue]
      const ee = p[ue + 1]
      const B = v(me)
      const P = v(ee)
      for (let V = 0; V < g; V++) {
        if (V === g - 1 && bulwarkHeight(me) < 0.02 && bulwarkHeight(ee) < 0.02) continue
        const Y = (V < x ? 0.8 : 0.58) + 0.36 * hash2D(ue * 7 + ($ > 0 ? 100 : 0), V)
        const L = [hullPoint(me, B[V], $), hullPoint(ee, P[V], $), hullPoint(ee, P[V + 1], $), hullPoint(me, B[V + 1], $)]
        const Z = [hullNormal(me, B[V], $), hullNormal(ee, P[V], $), hullNormal(ee, P[V + 1], $), hullNormal(me, B[V + 1], $)]
        const J: Array<[number, number]> = [
          [me, B[V]],
          [ee, P[V]],
          [ee, P[V + 1]],
          [me, B[V + 1]],
        ]
        const oe = [
          m(L[0], V, false, Y),
          m(L[1], V, false, Y),
          m(L[2], V, true, Y),
          m(L[3], V, true, Y),
        ]
        if (me > 1.5 && V >= 2 && V < g - 1) {
          const fe = L[0].clone().add(L[1]).add(L[2]).add(L[3]).multiplyScalar(0.25)
          for (let le = 0; le < 4; le++) {
            Z[le].addScaledVector(fe.clone().sub(L[le]).normalize(), 0.075).normalize()
          }
        }
        ;(V < x ? y : b).pushQuad(L, Z, J, oe)
      }
    }
  }
  {
    const $ = v(0)
    const ue = v(HULL_LENGTH)
    const me = new Vec3(0, 0.2, 1).normalize()
    const ee = new Vec3(0, 0, -1)
    const B = new Vec3(0, 1, 0)
    for (let P = 0; P < g; P++) {
      const V: RGB = P < x ? [0.8, 0.8, 0.8] : [0.9, 0.9, 0.9]
      ;(P < x ? y : b).pushQuad(
        [hullPoint(0, $[P], -1), hullPoint(0, $[P], 1), hullPoint(0, $[P + 1], 1), hullPoint(0, $[P + 1], -1)],
        [me, me, me, me],
        [
          [0, $[P]],
          [0.4, $[P]],
          [0.4, $[P + 1]],
          [0, $[P + 1]],
        ],
        [V, V, V, V]
      )
      ;(P < x ? y : b).pushQuad(
        [hullPoint(HULL_LENGTH, ue[P], -1), hullPoint(HULL_LENGTH, ue[P], 1), hullPoint(HULL_LENGTH, ue[P + 1], 1), hullPoint(HULL_LENGTH, ue[P + 1], -1)],
        [ee, ee, ee, ee],
        [
          [0, ue[P]],
          [14, ue[P]],
          [14, ue[P + 1]],
          [0, ue[P + 1]],
        ],
        [V, V, V, V]
      )
    }
    for (let P = 0; P < p.length - 1; P++) {
      const V = hullPoint(p[P], deckHeight(p[P]), -1)
      const Y = hullPoint(p[P], deckHeight(p[P]), 1)
      const L = hullPoint(p[P + 1], deckHeight(p[P + 1]), 1)
      const Z = hullPoint(p[P + 1], deckHeight(p[P + 1]), -1)
      const J: RGB = [0.75, 0.72, 0.7]
      y.pushQuad(
        [V, Y, L, Z],
        [B, B, B, B],
        [
          [V.x, V.z],
          [Y.x, Y.z],
          [L.x, L.z],
          [Z.x, Z.z],
        ],
        [J, J, J, J]
      )
    }
  }
  f(s, y.toGeometry())
  f(n, b.toGeometry())

  {
    const $ = (me: number, ee: number) => hullPoint(me, ee, -1).addScaledVector(hullNormal(me, ee, -1), 0.012)
    const ue: RGB = [1.05, 0.92, 0.8]
    for (let me = 2; me < p.length - 1; me++) {
      const ee = v(p[me])
      const B = v(p[me + 1])
      for (let P = 4; P <= 9; P++) {
        f(n, beamGeo($(p[me], ee[P]), $(p[me + 1], B[P]), 0.03, 0.045), ue)
      }
      for (let P = 3; P < 9; P++) {
        if ((me + P) % 2 === 0) {
          f(n, beamGeo($(p[me], ee[P]), $(p[me], ee[P + 1]), 0.035, 0.03), ue)
        }
      }
    }
  }

  for (const $ of [-1, 1]) {
    for (let Y = 3; Y < p.length - 1; Y++) {
      const L = (Z: number, J: number) => hullPoint(Z, J, $).addScaledVector(hullNormal(Z, J, $), 0.07)
      f(n, beamGeo(L(p[Y], 9.6), L(p[Y + 1], 9.6), 0.16, 0.3), [0.55, 0.55, 0.55])
      if (bulwarkHeight(p[Y]) > 0.6 && bulwarkHeight(p[Y + 1]) > 0.6) {
        f(r, strutGeo(hullPoint(p[Y], bulwarkTopY(p[Y]), $), hullPoint(p[Y + 1], bulwarkTopY(p[Y + 1]), $), 0.07, 6))
      }
    }
    for (let Y = 0; Y < 3; Y++) {
      f(r, strutGeo(hullPoint(p[Y], bulwarkTopY(p[Y]), $), hullPoint(p[Y + 1], bulwarkTopY(p[Y + 1]), $), 0.07, 6))
    }
    const ue: Vec3[] = []
    for (let Y = 18; Y <= HULL_LENGTH - 10.4; Y += 3) {
      ue.push(hullPoint(Y, deckHeight(Y), $).add(new Vec3(-$ * 0.12, 0, 0)))
    }
    railing(t, r, ue, { height: 1.05, postSpacing: 1.5, radius: 0.028 })
    const me = 4.6
    const ee = deckHeight(me) - 2.3
    const B = hullPoint(me, ee, $)
    const P = hullNormal(me, ee, $)
    f(r, strutGeo(B.clone().addScaledVector(P, -0.3), B.clone().addScaledVector(P, 0.22), 0.5, 12, true))
    const V = (Y: number, L: number, Z: number) => hullPoint(Y, L, $).addScaledVector(hullNormal(Y, L, $), Z)
    f(r, beamGeo(V(me, ee - 0.1, 0.34), V(me, ee - 2.3, 0.3), 0.22, 0.22, 0.03))
    f(r, beamGeo(V(me - 0.95, ee - 2.45, 0.34), V(me + 0.95, ee - 2.45, 0.34), 0.42, 0.42, 0.05))
    for (const Y of [-0.8, 0.8]) {
      f(r, beamGeo(V(me + Y, ee - 2.4, 0.3), V(me + Y * 1.1, ee - 1.1, 0.34), 0.5, 0.12, 0.02))
    }
  }

  const labels: LabelDraw[] = []
  {
    const labelText = 'KITTIWAKE'
    const labelAspect = measureLabelAspect(labelText, 'sans')
    const ue = Math.min(12, 1.7 * Math.max(2, labelAspect))
    labels.push({
      text: labelText,
      font: 'sans',
      color: 'white',
      geometry: triangulateGeo(curvedPanel(7.6, 7.6 + ue, 10.25, 10.25 + 1.7, -1, 0.014, 10, 1)),
    })
    labels.push({
      text: labelText,
      font: 'sans',
      color: 'white',
      geometry: triangulateGeo(curvedPanel(7.6, 7.6 + ue, 10.25, 10.25 + 1.7, 1, 0.014, 10, 1)),
    })
  }

  for (let $ = 21.5; $ < HULL_LENGTH - 11; $ += 5.5) {
    const ue = hullPoint($, DECK_Y - 0.45, -1)
    f(r, boxGeo(ue.x - 0.04, ue.y - 0.09, ue.z - 0.3, ue.x + 0.01, ue.y + 0.09, ue.z + 0.3))
  }
  for (const $ of [6.4, HULL_LENGTH - 7]) {
    for (let ue = 0; ue < 9; ue++) {
      const me = 1.6 + ue * 0.62
      f(o, curvedPanel($, $ + (ue % 2 ? 0.28 : 0.5), me, me + 0.13, -1, 0.01, 1, 1), [1.1, 1.1, 1.05])
    }
  }
  f(o, curvedPanel(33, 33.9, 3.2, 3.3, -1, 0.01, 1, 1), [1.1, 1.1, 1.05])
  f(o, curvedPanel(33.4, 33.5, 2.4, 4.1, -1, 0.01, 1, 1), [1.1, 1.1, 1.05])

  const M = deckHeight(7)
  for (const $ of [-1, 1]) {
    f(r, cylGeo(0.55, 0.55, 0.9, 'x', HULL_CENTER_X + $ * 1.5, M + 0.75, HULL_START_Z - 6.2, 12))
    f(r, boxGeo(HULL_CENTER_X + $ * 0.5, M, HULL_START_Z - 6.9, HULL_CENTER_X + $ * 2.6, M + 0.5, HULL_START_Z - 5.5, 0.04))
    for (const ue of [0, 0.7]) {
      f(r, cylGeo(0.16, 0.16, 0.7, 'y', HULL_CENTER_X + $ * 4.2, M + 0.35, HULL_START_Z - 8.5 - ue, 8))
    }
  }
  const E = HULL_START_Z - 10.5
  const w = M + 15
  f(o, cylGeo(0.26, 0.42, 15, 'y', HULL_CENTER_X, M + 7.5, E, 10), [0.85, 0.8, 0.7])
  f(o, boxGeo(HULL_CENTER_X - 2.6, M + 10, E - 0.12, HULL_CENTER_X + 2.6, M + 10.24, E + 0.12), [0.85, 0.8, 0.7])
  f(r, strutGeo(new Vec3(HULL_CENTER_X, w, E), new Vec3(HULL_CENTER_X, w + 2.4, E), 0.03, 5))
  for (const $ of [-1, 1]) {
    f(r, strutGeo(new Vec3(HULL_CENTER_X + $ * 2.5, M + 10.2, E), new Vec3(HULL_CENTER_X + $ * 5.6, M + 0.6, E - 1.2), 0.022, 4))
    f(r, strutGeo(new Vec3(HULL_CENTER_X + $ * 2.5, M + 10.2, E), new Vec3(HULL_CENTER_X, w, E), 0.02, 4))
  }
  f(r, strutGeo(new Vec3(HULL_CENTER_X, w, E), new Vec3(HULL_CENTER_X, bulwarkTopY(0) + 0.3, HULL_START_Z - 0.4), 0.022, 4))
  f(r, strutGeo(new Vec3(HULL_CENTER_X, bulwarkTopY(0), HULL_START_Z - 0.3), new Vec3(HULL_CENTER_X, bulwarkTopY(0) + 2.6, HULL_START_Z - 0.15), 0.03, 5))
  const S = new Vec3(HULL_CENTER_X, M + 2.2, E - 0.5)
  const z = new Vec3(HULL_CENTER_X + 1.2, M + 9.5, E - 11.5)
  f(o, strutGeo(S, z, 0.2, 8, true), [0.85, 0.8, 0.7])
  f(r, strutGeo(z, new Vec3(HULL_CENTER_X, w - 0.4, E), 0.022, 4))
  f(r, strutGeo(z, new Vec3(z.x, DECK_Y + 4, z.z), 0.018, 4))
  f(r, boxGeo(z.x - 0.18, DECK_Y + 3.4, z.z - 0.18, z.x + 0.18, DECK_Y + 4, z.z + 0.18, 0.04))
  lamps.add(octahedronGeo(HULL_CENTER_X, w - 0.6, E + 0.5, 0.14), [5, 4.6, 3.8], 0)

  const H: RGB[] = [
    [0.62, 0.17, 0.13],
    [0.17, 0.29, 0.5],
    [0.2, 0.42, 0.3],
    [0.78, 0.36, 0.12],
    [0.8, 0.62, 0.16],
    [0.82, 0.83, 0.8],
    [0.4, 0.43, 0.47],
    [0.16, 0.42, 0.45],
  ]
  ;[
    [-45.6, 12.19],
    [-32.7, 12.19],
    [-22.8, 6.06],
  ].forEach(([$, ue], me) => {
    f(s, boxGeo(HULL_CENTER_X - 7.7, DECK_Y, $ - ue / 2 - 0.2, HULL_CENTER_X + 7.7, DECK_Y + 0.42, $ + ue / 2 + 0.2, 0.04), [0.6, 0.6, 0.62])
    for (let ee = 0; ee < 6; ee++) {
      const B = HULL_CENTER_X + (ee - 2.5) * 2.52
      const P = me === 2 ? 2 : 2 + (hash2D(ee * 3 + me, 9) > 0.4 ? 1 : 0)
      for (let V = 0; V < P; V++) {
        const Y = DECK_Y + 0.44 + V * 2.61
        const L = H[Math.floor(hash2D(ee * 5 + V * 13 + me * 29, 2) * H.length)]
        f(o, boxGeo(B - 1.22, Y, $ - ue / 2, B + 1.22, Y + 2.59, $ + ue / 2, 0.035), L)
        if (ee === 0) {
          for (let Z = $ - ue / 2 + 0.5; Z < $ + ue / 2 - 0.3; Z += 0.58) {
            f(o, boxGeo(B - 1.24, Y + 0.15, Z - 0.1, B - 1.21, Y + 2.45, Z + 0.1), L)
          }
        }
      }
    }
    for (const ee of [$ - ue / 2 - 0.45, $ + ue / 2 + 0.45]) {
      for (let B = 0; B <= 6; B++) {
        f(r, boxGeo(HULL_CENTER_X + (B - 3) * 2.52 - 0.05, DECK_Y, ee - 0.05, HULL_CENTER_X + (B - 3) * 2.52 + 0.05, DECK_Y + 5.6, ee + 0.05))
      }
      for (const B of [DECK_Y + 2.9, DECK_Y + 5.6]) {
        f(r, boxGeo(HULL_CENTER_X - 7.6, B - 0.05, ee - 0.12, HULL_CENTER_X + 7.6, B + 0.05, ee + 0.12))
      }
    }
  })

  const q: RGB = [0.92, 0.93, 0.92]
  const U = -53
  const T = -66.5
  ;[
    [7.2, 13, 15.9, 0],
    [6.7, 15.9, 18.7, 0.5],
    [6.3, 18.7, 21.5, 1],
    [6.5, 21.5, 24.4, 1.5],
  ].forEach(([$, ue, me, ee], B) => {
    f(o, boxGeo(HULL_CENTER_X - $, ue, T + ee * 0.4, HULL_CENTER_X + $, me, U - ee, 0.08), q)
    f(o, boxGeo(HULL_CENTER_X - $ - 0.7, me - 0.06, T + ee * 0.4 - 0.3, HULL_CENTER_X + $ + 0.7, me + 0.06, U - ee + 1), [0.7, 0.72, 0.72])
    const P = me + 0.06
    const V = HULL_CENTER_X - $ - 0.67
    const Y = HULL_CENTER_X + $ + 0.67
    const L = U - ee + 0.97
    const Z = T + ee * 0.4 - 0.27
    railing(
      t,
      a,
      [new Vec3(V, P, Z), new Vec3(V, P, L), new Vec3(Y, P, L), new Vec3(Y, P, Z)],
      { height: 1.05, postSpacing: 1.6, radius: 0.026 }
    )
    if (B < 3) {
      for (let J = U - ee - 1.2, oe = 0; J > T + 1.5; J -= 1.45, oe++) {
        const fe = hash2D(oe * 3 + B * 11, 4) > 0.8
        for (const le of [-1, 1]) {
          const R = boxGeo(
            HULL_CENTER_X + le * ($ + 0.012) - 0.012,
            ue + 1.25,
            J - 0.33,
            HULL_CENTER_X + le * ($ + 0.012) + 0.012,
            ue + 1.85,
            J + 0.33
          )
          if (fe && le < 0) h(R)
          else f(r, R)
        }
      }
    }
    if (B < 3) {
      for (let J = HULL_CENTER_X - $ + 1, oe = 0; J < HULL_CENTER_X + $ - 0.6; J += 1.5, oe++) {
        const fe = boxGeo(J - 0.33, ue + 1.25, U - ee - 0.01, J + 0.33, ue + 1.85, U - ee + 0.014)
        if (hash2D(oe + B * 7, 8) > 0.84) h(fe)
        else f(r, fe)
      }
    }
  })

  const C = 21.5
  const G = U - 1.5
  const j = 6.5
  f(r, boxGeo(HULL_CENTER_X - j + 0.2, C + 1.3, G - 0.01, HULL_CENTER_X + j - 0.2, C + 2.25, G + 0.02))
  for (let $ = HULL_CENTER_X - j + 0.75, ue = 0; $ < HULL_CENTER_X + j - 0.4; $ += 1.05, ue++) {
    if (hash2D(ue, 21) > 0.62) {
      h(boxGeo($ - 0.44, C + 1.36, G + 0.02, $ + 0.44, C + 2.19, G + 0.03))
    }
    f(o, boxGeo($ + 0.48, C + 1.3, G, $ + 0.57, C + 2.25, G + 0.04), q)
  }
  for (const $ of [-1, 1]) {
    f(r, boxGeo(HULL_CENTER_X + $ * j - 0.02, C + 1.3, G - 5, HULL_CENTER_X + $ * j + 0.02, C + 2.25, G - 0.2))
    f(o, boxGeo(HULL_CENTER_X + $ * 6.4, C - 0.12, G - 3.4, HULL_CENTER_X + $ * 8.3, C + 0.02, G + 0.9, 0.03), q)
    f(o, boxGeo(HULL_CENTER_X + $ * 8.22, C, G - 3.4, HULL_CENTER_X + $ * 8.3, C + 1.1, G + 0.9), q)
    f(o, boxGeo(HULL_CENTER_X + $ * 6.5, C, G + 0.82, HULL_CENTER_X + $ * 8.3, C + 1.1, G + 0.9), q)
    f(r, beamGeo(new Vec3(HULL_CENTER_X + $ * 6.6, C - 2.6, G - 1.2), new Vec3(HULL_CENTER_X + $ * 8.1, C - 0.1, G - 1.2), 0.12, 0.12))
    lamps.add(octahedronGeo(HULL_CENTER_X + $ * 8.25, C + 1.35, G - 0.4, 0.13), $ < 0 ? [0.3, 5, 1.6] : [6, 0.4, 0.3], 0)
  }
  h(boxGeo(HULL_CENTER_X - 2.2, 24.42, G + 0.6, HULL_CENTER_X - 1.6, 24.52, G + 0.9))
  h(boxGeo(HULL_CENTER_X + 1.6, 24.42, G + 0.6, HULL_CENTER_X + 2.2, 24.52, G + 0.9))

  const N = new Vec3(HULL_CENTER_X, 24.46, -57.5)
  f(o, cylGeo(0.16, 0.28, 8.5, 'y', N.x, N.y + 4.25, N.z, 8), q)
  f(o, boxGeo(N.x - 2.4, N.y + 5.2, N.z - 0.08, N.x + 2.4, N.y + 5.36, N.z + 0.08), q)
  f(o, boxGeo(N.x - 1.3, N.y + 7.3, N.z - 0.06, N.x + 1.3, N.y + 7.42, N.z + 0.06), q)
  f(o, boxGeo(N.x - 0.5, N.y + 3.2, N.z, N.x + 0.5, N.y + 3.3, N.z + 1.2), q)
  for (const $ of [-2.3, -1.2, 1.2, 2.3]) {
    f(
      r,
      strutGeo(
        new Vec3(N.x + $, N.y + 5.36, N.z),
        new Vec3(N.x + $, N.y + 5.36 + (Math.abs($) > 2 ? 3.2 : 1.2), N.z),
        0.012,
        4
      )
    )
  }
  f(r, strutGeo(new Vec3(N.x, N.y + 8.5, N.z), new Vec3(N.x, N.y + 10.8, N.z), 0.015, 4))
  for (const $ of [-1, 1]) {
    f(r, strutGeo(new Vec3(N.x + $ * 2.3, N.y + 5.3, N.z), new Vec3(HULL_CENTER_X + $ * 6, 24.5, T + 2), 0.014, 4))
  }
  lamps.add(octahedronGeo(N.x, N.y + 8.7, N.z + 0.3, 0.14), [5, 4.6, 3.8], 0)
  lamps.add(octahedronGeo(N.x, N.y + 7.6, N.z, 0.12), [8, 0.4, 0.25], 3.4, 0.6, 0.4)

  const Q = -62.6
  f(o, boxGeo(HULL_CENTER_X - 1.7, 24.4, Q - 2.3, HULL_CENTER_X + 1.7, 29.3, Q + 2.1, 0.25), [0.2, 0.34, 0.5])
  f(o, boxGeo(HULL_CENTER_X - 1.72, 27.2, Q - 2.32, HULL_CENTER_X + 1.72, 28.1, Q + 2.12, 0.1), [0.9, 0.88, 0.8])
  f(o, boxGeo(HULL_CENTER_X - 1.75, 29.3, Q - 2.35, HULL_CENTER_X + 1.75, 30.3, Q + 2.15, 0.2), [0.07, 0.07, 0.08])
  for (const $ of [-0.9, 0.5]) {
    f(r, cylGeo(0.28, 0.28, 1.1, 'y', HULL_CENTER_X, 30.7, Q + $, 10))
  }

  {
    const $ = HULL_CENTER_X - 7.9
    const ue = 17.5
    const me = -61
    const ee: RGB = [1.25, 0.42, 0.1]
    const B = capsuleGeometry(1.15, 3.6, 4, 12)
    rotateXGeo(B, Math.PI / 2)
    scaleGeo(B, 0.95, 0.82, 1)
    translateGeo(B, $, ue, me)
    f(o, B, ee)
    f(o, boxGeo($ - 0.6, ue + 0.7, me - 1.2, $ + 0.6, ue + 1.25, me + 0.9, 0.12), ee)
    for (const P of [-2.1, 2.1]) {
      f(r, beamGeo(new Vec3(HULL_CENTER_X - 6.9, 15.9, me + P), new Vec3($ - 0.2, ue + 2.3, me + P), 0.16, 0.22))
      f(r, strutGeo(new Vec3($ - 0.2, ue + 2.2, me + P), new Vec3($, ue + 0.9, me + P * 0.8), 0.02, 4))
    }
  }

  f(r, strutGeo(new Vec3(HULL_CENTER_X, bulwarkTopY(HULL_LENGTH), HULL_START_Z - HULL_LENGTH + 0.4), new Vec3(HULL_CENTER_X, bulwarkTopY(HULL_LENGTH) + 3.4, HULL_START_Z - HULL_LENGTH - 0.3), 0.03, 5))
  lamps.add(octahedronGeo(HULL_CENTER_X, bulwarkTopY(HULL_LENGTH) + 0.6, HULL_START_Z - HULL_LENGTH - 0.1, 0.1), [4, 3.7, 3], 0)

  {
    const $ = new Vec3(32.55, 13, -51.5)
    const ue = new Vec3(31.4, 1.25, -38.5)
    for (const me of [-0.4, 0.4]) {
      f(a, beamGeo(new Vec3($.x + me, $.y - 0.1, $.z), new Vec3(ue.x + me, ue.y - 0.1, ue.z), 0.05, 0.3))
      f(a, strutGeo(new Vec3($.x + me, $.y + 1, $.z), new Vec3(ue.x + me, ue.y + 1, ue.z), 0.025, 5))
      f(a, strutGeo(new Vec3($.x + me, $.y + 0.5, $.z), new Vec3(ue.x + me, ue.y + 0.5, ue.z), 0.02, 4))
    }
    for (let me = 0; me <= 8; me++) {
      const ee = $.clone().lerpVectors($, ue, me / 8)
      for (const B of [-0.4, 0.4]) {
        f(a, strutGeo(new Vec3(ee.x + B, ee.y - 0.1, ee.z), new Vec3(ee.x + B, ee.y + 1, ee.z), 0.02, 4))
      }
    }
    for (let me = 1; me < 44; me++) {
      const ee = $.clone().lerpVectors($, ue, me / 44)
      f(a, boxGeo(ee.x - 0.38, ee.y - 0.02, ee.z - 0.12, ee.x + 0.38, ee.y, ee.z + 0.12))
    }
    f(a, boxGeo(31, 1.15, -38.5, 32, 1.2, -37.3))
    f(a, beamGeo(new Vec3(31.2, 1.2, -37.9), new Vec3(29.2, 0.12, -37.9), 0.8, 0.06))
    railing(
      t,
      a,
      [new Vec3(31, 1.2, -37.32), new Vec3(32, 1.2, -37.32), new Vec3(32, 1.2, -38.5)],
      { postSpacing: 1.1 }
    )
    f(r, strutGeo(new Vec3($.x, $.y + 3.2, $.z + 4), new Vec3(ue.x, ue.y + 1.2, ue.z + 0.3), 0.014, 4))
    f(r, beamGeo(new Vec3(33.2, 13.2, $.z + 4), new Vec3(32.2, 16.4, $.z + 4), 0.14, 0.14))
  }

  const mooringLine = ($: number, ue: number, me: Vec3, ee: number) => {
    const B = hullPoint($, ue, -1)
    B.x -= 0.1
    const pts = catenary(B, me, ee, 12)
    f(l, polylineGeo(pts, 0.042, 5))
    const P = pts[3]
    const V = pts[4].clone().sub(P).normalize()
    const Y = cylGeo(0.42, 0.42, 0.012, 'y', 0, 0, 0, 12)
    const Yr = applyQuat(Y, new Quat().setFromUnitVectors(new Vec3(0, 1, 0), V))
    translateGeo(Yr, P.x, P.y, P.z)
    f(a, Yr)
    f(r, boxGeo(B.x - 0.12, B.y - 0.28, B.z - 0.35, B.x + 0.12, B.y + 0.28, B.z + 0.35, 0.05))
  }
  mooringLine(4.4, deckHeight(4.4) + 0.55, new Vec3(29.2, 0.5, -12), 1.3)
  mooringLine(4.9, deckHeight(4.9) + 0.55, new Vec3(29.2, 0.36, -12.1), 1.7)
  mooringLine(1.6, deckHeight(1.6) + 0.6, new Vec3(29.2, 0.5, -2), 1.6)
  mooringLine(2.2, deckHeight(2.2) + 0.6, new Vec3(29.2, 0.36, -2.1), 2.2)
  mooringLine(HULL_LENGTH - 5, deckHeight(HULL_LENGTH - 5) + 0.6, new Vec3(29.2, 0.5, -82), 1.6)
  mooringLine(HULL_LENGTH - 9, deckHeight(HULL_LENGTH - 9) + 0.6, new Vec3(29.2, 0.45, -58), 1.2)
  for (const $ of [-82, -58]) {
    f(r, cylGeo(0.2, 0.26, 0.55, 'y', 29.2, 0.27, $, 10))
    f(r, cylGeo(0.34, 0.3, 0.14, 'y', 29.2, 0.6, $, 10))
  }
  for (const $ of [-17.6, -37, -54]) {
    f(c, cylGeo(1.25, 1.25, 2.2, 'z', 31.55, WATERLINE_Y + 0.35, $, 14))
    f(c, cylGeo(0.45, 1.25, 0.5, 'z', 31.55, WATERLINE_Y + 0.35, $ + 1.35, 14))
    f(c, cylGeo(1.25, 0.45, 0.5, 'z', 31.55, WATERLINE_Y + 0.35, $ - 1.35, 14))
    f(l, strutGeo(new Vec3(31.55, WATERLINE_Y + 1.6, $), new Vec3(29.9, 0.1, $ + 0.6), 0.03, 4))
  }

  const batches = t.build({ cast: true, recv: true })
  const X = new Batch()
  X.add(o, boxGeo(-1.25, -0.07, -0.1, 1.25, 0.07, 0.1, 0.02), q)
  X.add(o, cylGeo(0.1, 0.12, 0.25, 'y', 0, -0.18, 0, 8), q)
  const radar = X.build({ cast: false })
  const radarPos: [number, number, number] = [N.x, N.y + 3.62, N.z + 0.8]
  const re: Collider[] = [
    { min: [33, -5, HULL_START_Z - HULL_LENGTH], max: [49, 15, -17.5] },
    { min: [34.9, -5, -17.5], max: [47.1, 15.5, -13] },
    { min: [37.7, -5, -13], max: [44.3, 16, -9.3] },
    { min: [HULL_CENTER_X - 7.2, 13, T], max: [HULL_CENTER_X + 7.2, 24.4, U] },
  ]
  return { batches, radar, radarPos, labels, colliders: re, tris: t.tris, name: 'KITTIWAKE' }
}

/** Geometry, lamps and stats produced by `buildBoat`. */
export interface BoatResult {
  batches: BuiltBatch[]
  lamps: LampGeometry | null
  tris: number
}

/**
 * Build the small inflatable workboat — original minified builder.
 *
 * @param lamps - Lamp batch receiving the beacon lamps
 */
export function buildBoat(lamps: LampBatch): BoatResult {
  const t = new Batch()
  const n = vmat('plastic_grey')
  const s = vmat('paint_orange')
  const o = mat('polymer_black')
  const r = mat('steel_galv')
  const a = mat('glass')
  const l = (material: MatRef, geo: Geo | Geo[] | null, tint?: RGB) => t.add(material, geo, tint)
  const c: RGB = [2, 2.02, 2.08]
  const u: RGB = [0.5, 0.5, 0.52]
  const h: RGB = [1.9, 1.7, 1.2]
  const f = [
    [-3.35, 0.5, 1.03],
    [-1.6, 0.5, 1.06],
    [0.5, 0.52, 1.05],
    [1.8, 0.58, 0.93],
    [2.75, 0.68, 0.6],
    [3.3, 0.78, 0.22],
  ]
  const p = [
    ...f.map((U) => new Vec3(U[0], U[1], U[2])),
    new Vec3(3.43, 0.8, 0),
    ...f
      .slice()
      .reverse()
      .map((U) => new Vec3(U[0], U[1], -U[2])),
  ]
  const d = new CatmullRomCurve(p, true)
  const v = tubeGeometry(d, 60, 0.27, 12)
  l(n, v, c)
  for (const U of [-1, 1]) {
    l(n, cylGeo(0.07, 0.27, 0.42, 'x', -3.56, 0.5, U * 1.03, 12), c)
  }
  const g = 11
  const x: Vec3[] = []
  for (let U = 0; U < g; U++) {
    const T = 0.04 + (0.92 * U) / (g - 1)
    const D = d.getPointAt(T)
    const C = d.getTangentAt(T)
    const G = torusGeometry(0.276, 0.016, 5, 14)
    const Gr = applyQuat(G, new Quat().setFromUnitVectors(new Vec3(0, 0, 1), C))
    translateGeo(Gr, D.x, D.y, D.z)
    l(n, Gr, u)
    const j = new Vec3(D.x, 0, D.z).sub(new Vec3(Math.min(D.x, 2.2), 0, 0)).normalize()
    x.push(D.clone().addScaledVector(j, 0.2).add(new Vec3(0, 0.2, 0)))
  }
  for (let U = 0; U < g - 1; U++) {
    l(n, polylineGeo(catenary(x[U], x[U + 1], 0.1, 4), 0.012, 4), h)
  }

  const y = [-3.4, -2, -0.5, 1, 2, 2.8, 3.3]
  const b = [0.9, 0.93, 0.93, 0.85, 0.62, 0.34, 0.08]
  const m = [0.22, 0.22, 0.24, 0.3, 0.42, 0.56, 0.7]
  const A = [-0.3, -0.32, -0.33, -0.3, -0.15, 0.15, 0.62]
  const _: number[] = []
  const M = (U: Vec3, T: Vec3, D: Vec3) => {
    const C = T.clone().sub(U).cross(D.clone().sub(U))
    const G = U.clone().add(T).add(D).multiplyScalar(1 / 3)
    const j = new Vec3(0, G.y - 0.45, G.z)
    if (Math.abs(G.x) > 3.39) j.set(G.x, 0, 0)
    if (C.dot(j) < 0) _.push(U.x, U.y, U.z, D.x, D.y, D.z, T.x, T.y, T.z)
    else _.push(U.x, U.y, U.z, T.x, T.y, T.z, D.x, D.y, D.z)
  }
  for (const U of [-1, 1]) {
    for (let T = 0; T < y.length - 1; T++) {
      const D = new Vec3(y[T], A[T], 0)
      const C = new Vec3(y[T + 1], A[T + 1], 0)
      const G = new Vec3(y[T], m[T], U * b[T])
      const j = new Vec3(y[T + 1], m[T + 1], U * b[T + 1])
      const N = new Vec3(y[T], 0.5 + Math.max(0, m[T] - 0.22) * 0.6, U * (b[T] + 0.1))
      const Q = new Vec3(y[T + 1], 0.5 + Math.max(0, m[T + 1] - 0.22) * 0.6, U * (b[T + 1] + 0.1))
      M(D, C, j)
      M(D, j, G)
      M(G, j, Q)
      M(G, Q, N)
    }
    M(new Vec3(-3.4, A[0], 0), new Vec3(-3.4, m[0], U * b[0]), new Vec3(-3.4, 0.78, U * (b[0] + 0.1)))
    M(new Vec3(-3.4, A[0], 0), new Vec3(-3.4, 0.78, U * (b[0] + 0.1)), new Vec3(-3.4, 0.78, 0))
  }
  const E: Geo = { vertices: new Float32Array(_) }
  computeVertexNormals(E)
  l(o, E)
  l(n, boxGeo(-3.38, 0.2, -0.86, 2.1, 0.26, 0.86), u)
  l(n, boxGeo(2, 0.26, -0.62, 2.85, 0.56, 0.62, 0.05), u)
  l(o, boxGeo(-3.46, 0.1, -0.92, -3.34, 0.8, 0.92, 0.02))
  l(r, strutGeo(new Vec3(3.2, 0.95, -0.12), new Vec3(3.2, 0.95, 0.12), 0.02, 5))
  l(r, strutGeo(new Vec3(3.2, 0.8, 0), new Vec3(3.2, 0.95, 0), 0.018, 5))
  l(s, boxGeo(0.3, 0.26, -0.4, 1, 1.12, 0.4, 0.05), [1, 0.9, 0.85])
  l(o, beamGeo(new Vec3(0.28, 1.14, 0), new Vec3(0.86, 1.3, 0), 0.76, 0.05))
  const w = boxGeo(-0.012, 0, -0.42, 0.012, 0.5, 0.42)
  rotateZGeo(w, 0.42)
  translateGeo(w, 0.95, 1.2, 0)
  l(a, w)
  for (const U of [-0.43, 0.43]) {
    l(
      r,
      strutGeo(
        new Vec3(0.95, 1.2, U),
        new Vec3(0.95 - Math.sin(0.42) * 0.52, 1.2 + Math.cos(0.42) * 0.52, U),
        0.016,
        5
      )
    )
  }
  l(
    r,
    strutGeo(
      new Vec3(0.95 - Math.sin(0.42) * 0.52, 1.2 + Math.cos(0.42) * 0.52, -0.43),
      new Vec3(0.95 - Math.sin(0.42) * 0.52, 1.2 + Math.cos(0.42) * 0.52, 0.43),
      0.016,
      5
    )
  )
  const S = torusGeometry(0.18, 0.017, 6, 18)
  rotateYGeo(S, Math.PI / 2)
  rotateZGeo(S, -0.5)
  translateGeo(S, 0.2, 1.12, -0.12)
  l(o, S)
  l(r, strutGeo(new Vec3(0.2, 1.12, -0.12), new Vec3(0.36, 1.03, -0.12), 0.02, 5))
  for (const U of [0, 2.1, 4.2]) {
    l(
      r,
      strutGeo(
        new Vec3(0.2, 1.12, -0.12),
        new Vec3(
          0.2 + Math.sin(-0.5) * Math.cos(U) * -0.17,
          1.12 + Math.cos(-0.5) * Math.cos(U) * 0.17,
          -0.12 + Math.sin(U) * 0.17
        ),
        0.01,
        4
      )
    )
  }
  l(o, boxGeo(0.34, 1.16, 0.16, 0.5, 1.34, 0.3, 0.02))
  l(r, strutGeo(new Vec3(0.42, 1.34, 0.23), new Vec3(0.36, 1.48, 0.23), 0.012, 4))
  l(r, strutGeo(new Vec3(0.35, 0.3, -0.46), new Vec3(0.35, 1, -0.46), 0.02, 5))
  l(r, strutGeo(new Vec3(0.35, 1, -0.46), new Vec3(0.95, 1, -0.46), 0.02, 5))
  l(r, strutGeo(new Vec3(0.35, 0.3, 0.46), new Vec3(0.35, 1, 0.46), 0.02, 5))
  l(r, strutGeo(new Vec3(0.35, 1, 0.46), new Vec3(0.95, 1, 0.46), 0.02, 5))
  for (const U of [-0.75, -1.75]) {
    l(s, boxGeo(U - 0.28, 0.26, -0.2, U + 0.28, 0.82, 0.2, 0.05), [1, 0.9, 0.85])
    l(o, boxGeo(U - 0.3, 0.82, -0.22, U + 0.3, 0.93, 0.22, 0.04))
    l(o, boxGeo(U - 0.34, 0.93, -0.2, U - 0.26, 1.2, 0.2, 0.03))
    l(r, strutGeo(new Vec3(U + 0.3, 0.6, -0.22), new Vec3(U + 0.3, 1.02, 0), 0.014, 4))
    l(r, strutGeo(new Vec3(U + 0.3, 0.6, 0.22), new Vec3(U + 0.3, 1.02, 0), 0.014, 4))
  }
  l(s, boxGeo(-2.9, 0.26, -0.3, -2.45, 0.58, 0.3, 0.04), [1.1, 0.5, 0.4])
  for (const U of [-1, 1]) {
    l(r, strutGeo(new Vec3(-2.95, 0.55, U * 0.9), new Vec3(-2.75, 2, U * 0.55), 0.03, 6))
    l(r, strutGeo(new Vec3(-2.3, 0.55, U * 0.9), new Vec3(-2.75, 1.3, U * 0.7), 0.022, 5))
  }
  l(r, strutGeo(new Vec3(-2.75, 2, -0.55), new Vec3(-2.75, 2, 0.55), 0.03, 6))
  l(r, boxGeo(-2.88, 2, -0.2, -2.62, 2.04, 0.2))
  l(o, cylGeo(0.05, 0.06, 0.1, 'y', -2.75, 2.09, 0, 8))
  l(o, strutGeo(new Vec3(-2.75, 2, 0.42), new Vec3(-2.9, 3.7, 0.46), 0.011, 5))
  l(o, cylGeo(0.16, 0.16, 0.07, 'y', -2.75, 2.1, -0.36, 10))
  for (const U of [-0.36, 0.36]) {
    l(r, boxGeo(-3.6, 0.42, U - 0.16, -3.44, 0.78, U + 0.16, 0.02))
    l(o, boxGeo(-4.1, 0.78, U - 0.23, -3.48, 1.4, U + 0.23, 0.09))
    l(n, boxGeo(-4.11, 1, U - 0.235, -3.47, 1.05, U + 0.235), [1.4, 1.4, 1.4])
    l(o, boxGeo(-3.92, -0.05, U - 0.085, -3.62, 0.8, U + 0.085, 0.03))
    l(o, boxGeo(-4.02, -0.52, U - 0.04, -3.6, -0.05, U + 0.04, 0.015))
    l(o, cylGeo(0.07, 0.03, 0.42, 'x', -3.9, -0.3, U, 8))
  }
  for (const U of [-1.8, 0.4, 1.7]) {
    l(s, cylGeo(0.11, 0.11, 0.42, 'y', U, 0.42, 1.36, 10), [1.2, 0.8, 0.7])
    l(n, strutGeo(new Vec3(U, 0.63, 1.36), new Vec3(U, 0.78, 1.12), 0.01, 4), h)
  }
  const z = torusGeometry(0.26, 0.07, 6, 16)
  rotateYGeo(z, Math.PI / 2)
  translateGeo(z, 1.02, 0.72, 0)
  l(s, z, [1.3, 0.6, 0.45])

  const batches = t.build({ cast: true, recv: true })
  lamps.add(octahedronGeo(-2.75, 2.2, 0, 0.075), [1.2, 11, 3.2], 1.5, 0, 0.1)
  lamps.add(octahedronGeo(-2.75, 2.2, 0, 0.074), [1.2, 11, 3.2], 1.5, 0.2, 0.08)
  const boatLamps = lamps.build()
  return { batches, lamps: boatLamps, tris: t.tris }
}
