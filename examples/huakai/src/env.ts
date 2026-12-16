/**
 * The world outside the yard — grass terrain, stream, bridge, vegetable rows
 * and the scattered trees / stones / leaves.
 *
 * A direct port of the original's procedural `N0(edge, front, back, season)`
 * builder: the same seeded LCG, the same terrain height field and colour
 * ramp, the same tree / stone / leaf placement. The original renders the
 * props as `InstancedMesh`es; here every instance is baked into one merged
 * vertex-coloured geometry per prop type, which is what `<mesh>` draws.
 */

import { srgbToLinearChannel } from '@rasenjs/gfx'
import type { Geo } from './geo'

export interface EnvMesh {
  name: string
  geo: Geo
  castShadow: boolean
}

// --- colour -----------------------------------------------------------------

class Col {
  r = 0
  g = 0
  b = 0

  set(hex: string): Col {
    this.r = srgbToLinearChannel(parseInt(hex.slice(1, 3), 16) / 255)
    this.g = srgbToLinearChannel(parseInt(hex.slice(3, 5), 16) / 255)
    this.b = srgbToLinearChannel(parseInt(hex.slice(5, 7), 16) / 255)
    return this
  }

  copy(c: Col): Col {
    this.r = c.r
    this.g = c.g
    this.b = c.b
    return this
  }

  lerp(c: Col, t: number): Col {
    this.r += (c.r - this.r) * t
    this.g += (c.g - this.g) * t
    this.b += (c.b - this.b) * t
    return this
  }

  multiplyScalar(s: number): Col {
    this.r *= s
    this.g *= s
    this.b *= s
    return this
  }
}

function smoothstep(x: number, min: number, max: number): number {
  if (x <= min) return 0
  if (x >= max) return 1
  const t = (x - min) / (max - min)
  return t * t * (3 - 2 * t)
}

// --- base geometries (flat shaded, non-indexed) -----------------------------

export interface BaseGeo {
  vertices: Float32Array
  normals: Float32Array
}

/** Turn an indexed triangle soup into flat-shaded non-indexed triangles. */
function flat(positions: number[], indices: number[]): BaseGeo {
  const vertices = new Float32Array(indices.length * 3)
  const normals = new Float32Array(indices.length * 3)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2]
    const bx = positions[b], by = positions[b + 1], bz = positions[b + 2]
    const cx = positions[c], cy = positions[c + 1], cz = positions[c + 2]
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az
    let nx = e1y * e2z - e1z * e2y
    let ny = e1z * e2x - e1x * e2z
    let nz = e1x * e2y - e1y * e2x
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len; ny /= len; nz /= len
    const o = i * 3
    vertices[o] = ax; vertices[o + 1] = ay; vertices[o + 2] = az
    vertices[o + 3] = bx; vertices[o + 4] = by; vertices[o + 5] = bz
    vertices[o + 6] = cx; vertices[o + 7] = cy; vertices[o + 8] = cz
    for (let k = 0; k < 3; k++) {
      normals[o + k * 3] = nx
      normals[o + k * 3 + 1] = ny
      normals[o + k * 3 + 2] = nz
    }
  }
  return { vertices, normals }
}

export function icosahedron(detail: number): BaseGeo {
  const t = (1 + Math.sqrt(5)) / 2
  const verts = [
    -1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, 0,
    0, -1, t, 0, 1, t, 0, -1, -t, 0, 1, -t,
    t, 0, -1, t, 0, 1, -t, 0, -1, -t, 0, 1,
  ]
  for (let i = 0; i < verts.length; i += 3) {
    const l = Math.hypot(verts[i], verts[i + 1], verts[i + 2])
    verts[i] /= l; verts[i + 1] /= l; verts[i + 2] /= l
  }
  let faces = [
    0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11,
    1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8,
    3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9,
    4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
  ]
  for (let d = 0; d < detail; d++) {
    const next: number[] = []
    const mid = (a: number, b: number): number => {
      const x = (verts[a * 3] + verts[b * 3]) / 2
      const y = (verts[a * 3 + 1] + verts[b * 3 + 1]) / 2
      const z = (verts[a * 3 + 2] + verts[b * 3 + 2]) / 2
      const l = Math.hypot(x, y, z) || 1
      verts.push(x / l, y / l, z / l)
      return verts.length / 3 - 1
    }
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i], b = faces[i + 1], c = faces[i + 2]
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a)
      next.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca)
    }
    faces = next
  }
  return flat(verts, faces)
}

function dodecahedron(): BaseGeo {
  const t = (1 + Math.sqrt(5)) / 2
  const r = 1 / t
  const verts = [
    -1, -1, -1, -1, -1, 1, -1, 1, -1, -1, 1, 1,
    1, -1, -1, 1, -1, 1, 1, 1, -1, 1, 1, 1,
    0, -r, -t, 0, -r, t, 0, r, -t, 0, r, t,
    -r, -t, 0, -r, t, 0, r, -t, 0, r, t, 0,
    -t, 0, -r, t, 0, -r, -t, 0, r, t, 0, r,
  ]
  for (let i = 0; i < verts.length; i += 3) {
    const l = Math.hypot(verts[i], verts[i + 1], verts[i + 2])
    verts[i] /= l; verts[i + 1] /= l; verts[i + 2] /= l
  }
  const faces = [
    3, 11, 7, 3, 7, 15, 3, 15, 13, 7, 19, 17, 7, 17, 6, 7, 6, 15,
    17, 4, 8, 17, 8, 10, 17, 10, 6, 8, 0, 16, 8, 16, 2, 8, 2, 10,
    0, 12, 1, 0, 1, 18, 0, 18, 16, 6, 10, 2, 6, 2, 13, 6, 13, 15,
    2, 16, 18, 2, 18, 3, 2, 3, 13, 18, 1, 9, 18, 9, 11, 18, 11, 3,
    4, 14, 12, 4, 12, 0, 4, 0, 8, 11, 9, 5, 11, 5, 19, 11, 19, 7,
    19, 5, 14, 19, 14, 4, 19, 4, 17, 1, 12, 14, 1, 14, 5, 1, 5, 9,
  ]
  return flat(verts, faces)
}

function cylinder(radiusTop: number, radiusBottom: number, height: number, segments: number): BaseGeo {
  const positions: number[] = []
  const indices: number[] = []
  const half = height / 2
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2
    const c = Math.cos(a), s = Math.sin(a)
    positions.push(c * radiusTop, half, s * radiusTop)
    positions.push(c * radiusBottom, -half, s * radiusBottom)
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3
    indices.push(a, c, b, b, c, d)
  }
  // caps
  const topCenter = positions.length / 3
  positions.push(0, half, 0)
  const bottomCenter = positions.length / 3
  positions.push(0, -half, 0)
  for (let i = 0; i < segments; i++) {
    const a = i * 2, c = a + 2
    indices.push(topCenter, c, a)
    indices.push(bottomCenter, a + 1, c + 1)
  }
  return flat(positions, indices)
}

function box(): BaseGeo {
  const h = 0.5
  const positions: number[] = []
  const indices: number[] = []
  const faces: [number[], number[][]][] = [
    [[1, 0, 0], [[h, -h, -h], [h, h, -h], [h, h, h], [h, -h, h]]],
    [[-1, 0, 0], [[-h, -h, h], [-h, h, h], [-h, h, -h], [-h, -h, -h]]],
    [[0, 1, 0], [[-h, h, -h], [-h, h, h], [h, h, h], [h, h, -h]]],
    [[0, -1, 0], [[-h, -h, h], [-h, -h, -h], [h, -h, -h], [h, -h, h]]],
    [[0, 0, 1], [[-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]]],
    [[0, 0, -1], [[h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h]]],
  ]
  for (const [, quad] of faces) {
    const base = positions.length / 3
    for (const v of quad) positions.push(v[0], v[1], v[2])
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  return flat(positions, indices)
}

// --- instancing -------------------------------------------------------------

interface Instance {
  matrix: Float32Array
  normalMatrix: Float32Array
  color: [number, number, number]
}

function composeMatrix(
  tx: number, ty: number, tz: number,
  rx: number, ry: number, rz: number,
  sx: number, sy: number, sz: number
): Float32Array {
  const ca = Math.cos(rx), sa = Math.sin(rx)
  const cb = Math.cos(ry), sb = Math.sin(ry)
  const cc = Math.cos(rz), sc = Math.sin(rz)
  // three.js Euler order 'XYZ' → R = Rx * Ry * Rz
  const m00 = cb * cc
  const m01 = -cb * sc
  const m02 = sb
  const m10 = ca * sc + sa * sb * cc
  const m11 = ca * cc - sa * sb * sc
  const m12 = -sa * cb
  const m20 = sa * sc - ca * sb * cc
  const m21 = sa * cc + ca * sb * sc
  const m22 = ca * cb
  return new Float32Array([
    m00 * sx, m10 * sx, m20 * sx, 0,
    m01 * sy, m11 * sy, m21 * sy, 0,
    m02 * sz, m12 * sz, m22 * sz, 0,
    tx, ty, tz, 1,
  ])
}

/** Inverse-transpose of the upper-left 3x3, row-major. */
function normalMatrixOf(m: Float32Array): Float32Array {
  const a = m[0], b = m[4], c = m[8]
  const d = m[1], e = m[5], f = m[9]
  const g = m[2], h = m[6], i = m[10]
  const c00 = e * i - f * h
  const c01 = -(d * i - f * g)
  const c02 = d * h - e * g
  const c10 = -(b * i - c * h)
  const c11 = a * i - c * g
  const c12 = -(a * h - b * g)
  const c20 = b * f - c * e
  const c21 = -(a * f - c * d)
  const c22 = a * e - b * d
  const det = a * c00 + b * c01 + c * c02
  if (Math.abs(det) < 1e-12) return new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])
  const inv = 1 / det
  return new Float32Array([
    c00 * inv, c01 * inv, c02 * inv,
    c10 * inv, c11 * inv, c12 * inv,
    c20 * inv, c21 * inv, c22 * inv,
  ])
}

function bakeInstances(base: BaseGeo, list: Instance[]): Geo {
  const n = base.vertices.length / 3
  const total = n * list.length
  const vertices = new Float32Array(total * 3)
  const normals = new Float32Array(total * 3)
  const colors = new Float32Array(total * 3)
  let o = 0
  for (const inst of list) {
    const m = inst.matrix
    const nm = inst.normalMatrix
    const [cr, cg, cb] = inst.color
    for (let i = 0; i < n; i++) {
      const x = base.vertices[i * 3], y = base.vertices[i * 3 + 1], z = base.vertices[i * 3 + 2]
      vertices[o * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]
      vertices[o * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
      vertices[o * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
      const nx = base.normals[i * 3], ny = base.normals[i * 3 + 1], nz = base.normals[i * 3 + 2]
      let tx = nm[0] * nx + nm[1] * ny + nm[2] * nz
      let ty = nm[3] * nx + nm[4] * ny + nm[5] * nz
      let tz = nm[6] * nx + nm[7] * ny + nm[8] * nz
      const len = Math.hypot(tx, ty, tz) || 1
      normals[o * 3] = tx / len
      normals[o * 3 + 1] = ty / len
      normals[o * 3 + 2] = tz / len
      colors[o * 3] = cr
      colors[o * 3 + 1] = cg
      colors[o * 3 + 2] = cb
      o++
    }
  }
  return { vertices, normals, colors }
}

// --- the world --------------------------------------------------------------

const C = -0.173

/**
 * Build the outer world for a board of half-extents `s` (edge), `e` (front)
 * and `t` (back) in season `n` (0-3).
 */
export function buildEnvironment(s: number, e: number, t: number, n: number): EnvMesh[] {
  let seed = 518761
  const rnd = (): number => (seed = Math.imul(16807, seed) >>> 0) / 4294967296
  const pick = <T>(arr: T[]): T => arr[Math.floor(rnd() * arr.length)]

  const l = n === 2
  const h = n === 3
  const u = (Q: number): number => s + 1.91 + 0.67 * Math.sin(Q * 0.63) + 0.52 * Math.sin(Q * 0.31 - 1)
  const f = (Q: number): number => Math.max(0, Q - e) * 0.24 + Math.sin(Math.max(0, Q - e) * 1.11) * 0.43
  const p = (Q: number, J: number): number =>
    Math.min(
      Math.abs(Q - f(J)) + Math.max(0, e - J) * 0.9,
      Math.abs(J - e - 1.86 - 0.32 * Math.cos(Q * 0.74)) + 0.16 + Math.max(Q - 1.3, 0) * 0.68
    )

  const instances = new Map<string, Instance[]>()
  const g = (
    type: string, x: number, y: number, z: number,
    sx: number, sy: number, sz: number,
    color: string,
    rx = 0, ry = 0, rz = 0
  ): void => {
    let list = instances.get(type)
    if (!list) {
      list = []
      instances.set(type, list)
    }
    const matrix = composeMatrix(x, y, z, rx, ry, rz, sx, sy, sz)
    const c = new Col().set(color).multiplyScalar(0.91 + rnd() * 0.17)
    list.push({ matrix, normalMatrix: normalMatrixOf(matrix), color: [c.r, c.g, c.b] })
  }

  const stone = (Q: number, J: number, X: number, O = X * 0.56, W = C): void => {
    g('stone', Q, W, J, X, O, X * (0.68 + rnd() * 0.52),
      pick(['#a18c6a', '#87785e', '#ccb48c', '#aa9b79', '#928671']), 0.15, rnd() * 3, 0.14)
  }

  const leaf = (Q: number, J: number, X: number, O = false): void => {
    const W = C + 0.02
    for (let q = -1; q <= 1; q++) {
      g('leaf', Q + q * 0.045 * X, W + 0.056 * X, J + rnd() * 0.08,
        X * 0.037, X * (0.09 + rnd() * 0.076), X * 0.029,
        pick(h ? ['#a39961', '#7a8d52', '#efdeaa'] : ['#99aa46', '#8ca63a', '#637e2b', '#bac153', '#687b30']),
        0.3, 0, q * -0.45)
    }
    if (O) {
      g('crown', Q, W + 0.218 * X, J, 0.066 * X, 0.05 * X, 0.071 * X,
        pick(['#ffe7aa', '#eead32', '#ffedcb', '#e58451']))
      g('leaf', Q, W + 0.25 * X, J, 0.029 * X, 0.031 * X, 0.029 * X, '#e69d28')
    }
  }

  const tree = (Q: number, J: number, X: number, O: number): void => {
    const W = [
      ['#53642c', '#789233', '#9da741', '#b6bf54'],
      ['#2e5f38', '#467d37', '#638c38', '#94ac46'],
      ['#a34839', '#d4634c', '#f39172', '#ffbd97'],
      ['#9f592c', '#be7026', '#db922a', '#edb53e'],
      ['#405f49', '#658659', '#a7b598', '#efe6d5'],
    ][h ? 4 : l && O !== 1 ? 3 : O]
    const q = C
    g('pole', Q, q + 0.62 * X, J, 0.162 * X, 1.51 * X, 0.15 * X, '#6f4428', 0, 0.25, 0.093)
    for (let te = 0; te < 4; te++) {
      const ne = te * 1.57 + rnd() * 0.62
      g('pole', Q + 0.21 * X * Math.cos(ne), q + 1.03 * X, J + 0.21 * X * Math.sin(ne),
        0.066 * X, 0.83 * X, 0.07 * X, '#795032', 0, -ne, -0.71)
    }
    for (let te = 0; te < 14; te++) {
      const ne = te * 2.4
      const ve = Math.sqrt(te / 14)
      const qe = Q + Math.cos(ne) * X * 0.77 * ve
      const D = J + Math.sin(ne) * X * 0.73 * ve
      const Le = q + (2.11 - ve * ve * 0.69 + rnd() * 0.16) * X
      const be = (0.37 + rnd() * 0.23) * X
      g('crown', qe, Le, D, be * 1.11, be * 0.84, be, W[te < 2 ? 3 : te < 7 ? 2 : 1], rnd(), ne, 0.31)
      g('leaf', qe + X * 0.066, Le + be * 0.61, D + 0.081, be * 0.66, be * 0.52, be * 0.63,
        W[te < 7 ? 3 : 2], 0.3, ne, 0.2)
    }
    for (let te = 0; te < 7; te++) {
      const ne = te * 0.897
      const ve = (0.34 + rnd() * 0.57) * X
      g('leaf', Q + Math.cos(ne) * ve, q + 0.133 * X, J + Math.sin(ne) * ve,
        0.35 * X, 0.31 * X, 0.32 * X, W[0], 0.23, ne)
    }
  }

  // --- terrain --------------------------------------------------------------

  const R: number[] = []
  const y: number[] = []
  const S: number[] = []
  const P = 24
  const I = 164 + 2 * P
  const ZN = 122 + 2 * P
  const H = new Col()
  const B = new Col()
  const G = new Col()

  const Z = (Q: number, J: number, X: number): number => {
    const O = Q - J * 0.5
    const W = Math.max(0, Math.abs(O) - (J * 0.5 - P))
    return (X * O) / (J - 2 * P) + Math.sign(O) * W * W * 0.093
  }

  for (let Q = 0; Q <= ZN; Q++) {
    for (let J = 0; J <= I; J++) {
      const X = Z(J, I, Math.max(45, 2 * s + 24))
      const O = Z(Q, ZN, Math.max(35, e + t + 20))
      const W = Math.abs(X - u(O))
      const q = p(X, O)
      const te =
        Math.sin(X * 0.91 + O * 0.47) * 0.17 +
        Math.cos(O * 1.35 - X * 0.22) * 0.18 +
        Math.sin(O * 3.18 + X * 2.58) * 0.085
      const ne = 0.5 + te + rnd() * 0.075
      const ve = Math.min(1, Math.max(0, (Math.max(Math.abs(X) - s, O - e, -O - t) - 0.16) * 0.36))
      let qe = C + (rnd() - 0.5) * 0.032 + te * 0.085 + ve * (0.21 * te + 0.11)
      const D = Math.max(Math.abs(X) - s, O - e, -O - t)

      H.copy(B.set(['#8d9c42', '#6e9547', '#ab8f39', '#949a7b'][n]))
        .lerp(G.set(['#bed16a', '#bccc62', '#e4b458', '#eae6d8'][n]), ne)
      H.lerp(B.set('#c29d66'), smoothstep(1.06 - D + te, 0, 1))
      H.lerp(B.set(h ? '#dfc9aa' : '#dfba7f'), smoothstep(1.37 + te * 0.49 - q, 0, 0.6))

      if (Math.abs(X) > s + 5.2 && Math.abs(O) < t + 3) {
        const Le = Math.abs(X) - s - 5.2 + 0.09 * O
        const be = Le % 5.1
        const ye = Math.sin(O * 5.1 + Math.sin(X * 0.8) * 0.6)
        const Xe =
          be < 0.43 || Math.abs(O - 1.6) < 0.54
            ? h ? '#e6d8bc' : '#e3ba78'
            : h
              ? ye > 0 ? '#edeada' : '#c8c8ab'
              : Math.floor(Le / 5.1 + X / Math.abs(X)) % 2 === 0
                ? l ? '#d39836' : '#73933a'
                : l ? '#eab858' : '#c3ba53'
        H.lerp(B.set(Xe), 0.48 + 0.14 * ye)
      }

      if (W < 1.04 + te * 0.29) {
        H.lerp(B.set('#b7ab72'), 0.73)
        qe -= smoothstep(1.07 - W, 0, 0.58) * 0.375
      }

      R.push(X, qe, O)
      H.multiplyScalar(0.94 + rnd() * 0.09)
      y.push(H.r, H.g, H.b)
      if (J * Q) {
        const Le = Q * (I + 1) + J
        S.push(Le - I - 2, Le - 1, Le, Le - I - 2, Le, Le - I - 1)
      }
    }
  }

  const terrainVertices = new Float32Array(R)
  const terrainIndices = new Uint32Array(S)
  const terrainNormals = computeNormals(terrainVertices, terrainIndices)
  const terrain: Geo = {
    vertices: terrainVertices,
    normals: terrainNormals,
    colors: new Float32Array(y),
    indices: terrainIndices,
  }

  // --- stream ---------------------------------------------------------------

  const ae: number[] = []
  const fe: number[] = []
  const xe: number[] = []
  for (let Q = 0; Q <= 320; Q++) {
    const J = (Q - 160) * 0.26
    const X = u(J)
    for (let O = 0; O < 7; O++) {
      ae.push(X + (O - 3) * 0.265, C - 0.052 + 0.006 * Math.cos(Q * 0.64), J)
      H.set(['#9bc595', '#7fb7a0', '#549e96', '#469691', '#5daca2', '#80bea7', '#a3cd97'][O])
      fe.push(H.r, H.g, H.b)
      if (Q * O) {
        const W = 7 * Q + O
        xe.push(W - 8, W - 1, W, W - 8, W, W - 7)
      }
    }
    if (Q % 2 === 0 && Math.abs(J) < 18.5) {
      for (const O of [-1, 1]) stone(X + O * (0.728 + rnd() * 0.155), J, 0.115 + rnd() * 0.224, 0.12)
      if (rnd() > 0.33) {
        g('leaf', X + rnd() - 0.5, C - 0.039, J, 0.106 + rnd() * 0.103, 0.007, 0.019, '#d8f3d9', 0, 0.34 * rnd())
      }
    }
  }
  const streamVertices = new Float32Array(ae)
  const streamIndices = new Uint32Array(xe)
  const stream: Geo = {
    vertices: streamVertices,
    normals: computeNormals(streamVertices, streamIndices),
    colors: new Float32Array(fe),
    indices: streamIndices,
  }

  // --- bridge ---------------------------------------------------------------

  const Fe = 0.42
  for (let Q = -5; Q <= 5; Q++) {
    g('plank', u(Fe) + Q * 0.247, C + 0.124 + 0.087 * Math.cos(Q * 0.46), Fe,
      0.229, 0.111, 1.04, pick(['#a87341', '#bc8958', '#ae7741']), 0, 0.02, Q * -0.039)
  }
  for (const Q of [-1, 1]) {
    for (let J = -1; J <= 1; J++) {
      g('pole', u(Fe) + J, C + 0.219, Fe + 0.54 * Q, 0.072, 0.69, 0.072, '#764624')
    }
  }

  // --- scatter --------------------------------------------------------------

  for (let Q = 0; Q < 1450; Q++) {
    const J = (rnd() - 0.5) * (2 * s + 14)
    const X = -t - 5 + rnd() * (e + t + 10)
    if (Math.abs(J) < s - 0.18 && X < e - 0.1 && X > -t - 0.15) continue
    if (Math.abs(J - u(X)) < 0.74) continue
    if (p(J, X) < 0.831) {
      if (Q % 4 === 0) stone(J, X, 0.03 + rnd() * 0.064, 0.02)
      continue
    }
    if (Q % 8 === 0) stone(J, X, rnd() * 0.179 + 0.071)
    else leaf(J, X, rnd() * 0.85 + 0.65, rnd() < 0.226)
  }

  // --- vegetable rows -------------------------------------------------------

  for (let Q = 0; Q < 4; Q++) {
    const J = -s - 0.51 - 0.71 * Q
    g('plank', J, C + 0.06, 0.16, 0.593, 0.207, 4.1, '#956232')
    for (let X = 0; X < 7; X++) {
      const O = -1.54 + X * 0.567
      const W = 0.85 + rnd() * 0.29
      for (let q = 0; q < 5; q++) {
        const te = q * Math.PI * 0.4
        g('leaf', J + 0.11 * Math.cos(te), C + 0.267, O + 0.119 * Math.sin(te),
          0.136 * W, 0.194 * W, 0.106 * W, pick(['#7d9e35', '#6d922d', '#4e7f3b']), 0.31, -te, -0.59)
      }
      g('leaf', J, C + 0.37, O, 0.124 * W, 0.149 * W, 0.129 * W, l ? '#eaa237' : '#abc54c')
    }
  }

  // --- stepping stones ------------------------------------------------------

  for (let Q = 0; Q < 9; Q++) {
    const J = e + 0.43 + Q * 0.405
    g('stone', f(J) + (rnd() - 0.5) * 0.42, C + 0.043, J,
      0.505 - Q * 0.019, 0.047, 0.214, '#c7b38d', 0, rnd() * 0.36)
  }

  // --- trees ----------------------------------------------------------------

  for (const Q of [-1, 1]) {
    for (let J = 0; J < 8; J++) {
      tree(Q * (s + 1.36 + rnd() * 0.98), -t + 2.42 - J * 1.65, 1.1 + rnd() * 0.54, J % 3 === 0 ? 2 : J % 2)
      tree(Q * (s + 3.98 + rnd()), e + 1.8 - J * 2.11, 1.23 + rnd() * 0.625, J % 2)
    }
    tree(Q * (s + 1.39), e + 1.08, 1.24, Q < 0 ? 2 : 1)
    tree(Q * (s - 0.41), e + 2.95, 1.32, 0)
    tree(Q * (s + 2.08), e + 3.12, 1.55, 1)
    for (let J = 0; J < 6; J++) {
      tree(Q * (J * 1.85 + 0.74), -t - 2.21 - rnd(), 1.41 + rnd() * 0.39, J % 2)
    }
  }
  for (const Q of [-1, 1]) {
    for (let J = 0; J < 8; J++) {
      const X = Q * (s + 6.2 + J * 2.82 + rnd() * 0.78)
      tree(X, e + 1.24 + rnd() * 1.42, 1.25 + rnd() * 0.66, J % 3 === 1 ? 2 : 0)
      tree(X, -t + rnd() * 1.74, 1.25 + rnd() * 0.67, J % 2)
    }
    for (let J = 0; J < 6; J++) {
      const X = e + 5.4 + J * 2.27
      tree(f(X) + Q * (2.9 + rnd() * 2.1), X, 1.24 + rnd() * 0.67, J % 3 === 0 ? 2 : J % 2)
    }
    if (t > 10) {
      for (let J = 0; J < 5; J++) {
        tree(Q * (0.61 + J * 1.59), -t + 0.12 + rnd() * 0.81, 1.05 + rnd() * 0.34, J % 2)
      }
    }
  }

  // --- bake -----------------------------------------------------------------

  const bases: Record<string, BaseGeo> = {
    leaf: icosahedron(0),
    crown: icosahedron(1),
    stone: dodecahedron(),
    pole: cylinder(0.74, 1, 1, 7),
    plank: box(),
  }

  const meshes: EnvMesh[] = [
    { name: 'terrain', geo: terrain, castShadow: false },
    { name: 'stream', geo: stream, castShadow: false },
  ]
  for (const [type, list] of instances) {
    meshes.push({ name: type, geo: bakeInstances(bases[type], list), castShadow: true })
  }
  return meshes
}

/** Smooth vertex normals from positions + indices. */
function computeNormals(vertices: Float32Array, indices: Uint32Array): Float32Array {
  const normals = new Float32Array(vertices.length)
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3
    const ax = vertices[a], ay = vertices[a + 1], az = vertices[a + 2]
    const bx = vertices[b], by = vertices[b + 1], bz = vertices[b + 2]
    const cx = vertices[c], cy = vertices[c + 1], cz = vertices[c + 2]
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az
    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x
    normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz
    normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz
    normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1
    normals[i] /= len
    normals[i + 1] /= len
    normals[i + 2] /= len
  }
  return normals
}
