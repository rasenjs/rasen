/**
 * Backdrop geometry helpers — the original's `src/world/backdrop/geometry.js`.
 *
 * The original builds the backdrop from small procedural primitives (boxes,
 * cylinders, struts, beams, octahedra) and batches them per material with an
 * `io` accumulator. This module keeps the same shape: a `Batch` collects
 * geometries per material and merges them into flat triangle lists, and a
 * `LampBatch` collects the blinking beacon geometry.
 */

import {
  boxGeometry,
  mergeGeometries,
  transformGeometry,
  type MeshGeometry,
} from '../tools/geometry.ts'
import { getEmissive, type MaterialSpec } from '../materials/index.ts'

/** Linear RGB colour triple. */
export type RGB = [number, number, number] | readonly [number, number, number]

/** A geometry with optional per-vertex colours (the original's `color` attribute). */
export interface Geo extends MeshGeometry {
  vertexColors?: Float32Array
}

// --- local primitives -------------------------------------------------------
//
// The shared `../../geometry` helpers are used by the rest of the game, but
// their beveled box is a single quad per face with diagonal normals (it reads
// as a rounded tube) and their cylinder winding is inverted. The backdrop
// needs the original's exact three.js primitives, so it carries its own copies
// here.

/** A 3×3×3 segmented box with chamfered edges — the original's `beveledBoxGeometry`. */
function beveledBoxGeometry(
  width: number,
  height: number,
  depth: number,
  bevel = 0.02
): Geo {
  const b = Math.min(bevel, width / 2 - 1e-4, height / 2 - 1e-4, depth / 2 - 1e-4)
  const hw = width / 2
  const hh = height / 2
  const hd = depth / 2
  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []

  const snap = (value: number, half: number): number => {
    const abs = Math.abs(value)
    const sign = Math.sign(value)
    return abs > half - 1e-5 ? sign * half : sign * (half - b)
  }

  const faces: Array<{
    n: [number, number, number]
    u: [number, number, number]
    v: [number, number, number]
    o: [number, number, number]
    w: number
    h: number
  }> = [
    { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0], o: [hw, -hh, hd], w: depth, h: height },
    { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0], o: [-hw, -hh, -hd], w: depth, h: height },
    { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1], o: [-hw, hh, hd], w: width, h: depth },
    { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1], o: [-hw, -hh, -hd], w: width, h: depth },
    { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0], o: [-hw, -hh, hd], w: width, h: height },
    { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0], o: [hw, -hh, -hd], w: width, h: height },
  ]

  const seg = 3
  for (const face of faces) {
    const base = vertices.length / 3
    const cols = seg + 1
    for (let iy = 0; iy <= seg; iy++) {
      const fv = iy / seg
      for (let ix = 0; ix <= seg; ix++) {
        const fu = ix / seg
        let x = face.o[0] + face.u[0] * face.w * fu + face.v[0] * face.h * fv
        let y = face.o[1] + face.u[1] * face.w * fu + face.v[1] * face.h * fv
        let z = face.o[2] + face.u[2] * face.w * fu + face.v[2] * face.h * fv
        const d = snap(x, hw)
        const v = snap(y, hh)
        const g = snap(z, hd)
        const cx = Math.max(-(hw - b), Math.min(hw - b, d))
        const cy = Math.max(-(hh - b), Math.min(hh - b, v))
        const cz = Math.max(-(hd - b), Math.min(hd - b, g))
        let nx = face.n[0]
        let ny = face.n[1]
        let nz = face.n[2]
        const ox = d - cx
        const oy = v - cy
        const oz = g - cz
        const len = Math.hypot(ox, oy, oz)
        if (len > 1e-5) {
          const ux = ox / len
          const uy = oy / len
          const uz = oz / len
          const outer =
            (Math.abs(d) > hw - 1e-5 ? 1 : 0) +
            (Math.abs(v) > hh - 1e-5 ? 1 : 0) +
            (Math.abs(g) > hd - 1e-5 ? 1 : 0)
          if (outer >= 2) {
            x = cx + ux * b
            y = cy + uy * b
            z = cz + uz * b
            nx = ux
            ny = uy
            nz = uz
          }
        }
        vertices.push(x, y, z)
        normals.push(nx, ny, nz)
        const ax = Math.abs(nx)
        const ay = Math.abs(ny)
        const az = Math.abs(nz)
        if (ax >= ay && ax >= az) uv.push(z, y)
        else if (ay >= ax && ay >= az) uv.push(x, z)
        else uv.push(x, y)
      }
    }
    for (let iy = 0; iy < seg; iy++) {
      for (let ix = 0; ix < seg; ix++) {
        const a = base + ix + cols * iy
        const b2 = base + ix + cols * (iy + 1)
        const c = base + (ix + 1) + cols * (iy + 1)
        const d2 = base + (ix + 1) + cols * iy
        indices.push(a, b2, d2, b2, c, d2)
      }
    }
  }
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

/** A cylinder with world-space UVs — the original's `cylinderGeometry`. */
function cylinderGeometry(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  radialSegments = 16,
  openEnded = false
): Geo {
  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  const halfHeight = height / 2
  const slope = (radiusBottom - radiusTop) / height
  const thetaLength = Math.PI * 2
  const thetaStart = 0
  const heightSegments = 1
  const indexArray: number[][] = []
  let index = 0
  for (let y = 0; y <= heightSegments; y++) {
    const row: number[] = []
    const v = y / heightSegments
    const radius = v * (radiusBottom - radiusTop) + radiusTop
    for (let x = 0; x <= radialSegments; x++) {
      const u = x / radialSegments
      const theta = u * thetaLength + thetaStart
      const sinTheta = Math.sin(theta)
      const cosTheta = Math.cos(theta)
      vertices.push(radius * sinTheta, -v * height + halfHeight, radius * cosTheta)
      const nx = sinTheta
      const ny = slope
      const nz = cosTheta
      const nLen = Math.hypot(nx, ny, nz) || 1
      normals.push(nx / nLen, ny / nLen, nz / nLen)
      uv.push(u, 1 - v)
      row.push(index++)
    }
    indexArray.push(row)
  }
  for (let x = 0; x < radialSegments; x++) {
    for (let y = 0; y < heightSegments; y++) {
      const a = indexArray[y][x]
      const b = indexArray[y][x + 1]
      const c = indexArray[y + 1][x + 1]
      const d = indexArray[y + 1][x]
      if (radiusTop > 0 || y !== 0) indices.push(a, b, d)
      if (radiusBottom > 0 || y !== heightSegments - 1) indices.push(b, c, d)
    }
  }
  if (!openEnded) {
    const generateCap = (top: boolean): void => {
      const sign = top ? 1 : -1
      const radius = top ? radiusTop : radiusBottom
      const centerIndexStart = index
      for (let x = 1; x <= radialSegments; x++) {
        vertices.push(0, halfHeight * sign, 0)
        normals.push(0, sign, 0)
        uv.push(0.5, 0.5)
        index++
      }
      const centerIndexEnd = index
      for (let x = 0; x <= radialSegments; x++) {
        const theta = (x / radialSegments) * thetaLength + thetaStart
        const sinTheta = Math.sin(theta)
        const cosTheta = Math.cos(theta)
        vertices.push(radius * sinTheta, halfHeight * sign, radius * cosTheta)
        normals.push(0, sign, 0)
        uv.push(cosTheta * 0.5 + 0.5, sinTheta * 0.5 * sign + 0.5)
        index++
      }
      for (let x = 0; x < radialSegments; x++) {
        const c = centerIndexStart + x
        const i = centerIndexEnd + x
        if (top) indices.push(i, i + 1, c)
        else indices.push(i + 1, i, c)
      }
    }
    if (radiusTop > 0) generateCap(true)
    if (radiusBottom > 0) generateCap(false)
  }
  const circumference = Math.PI * (radiusTop + radiusBottom)
  for (let i = 0; i < uv.length / 2; i++) {
    if (Math.abs(normals[i * 3 + 1]) > 0.9) {
      uv[i * 2] = vertices[i * 3]
      uv[i * 2 + 1] = vertices[i * 3 + 2]
    } else {
      uv[i * 2] = uv[i * 2] * circumference
      uv[i * 2 + 1] = vertices[i * 3 + 1]
    }
  }
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

// --- small vector / quaternion helpers --------------------------------------

/** Minimal three.js-compatible 3D vector used by the backdrop builders. */
export class Vec3 {
  x: number
  y: number
  z: number

  constructor(x = 0, y = 0, z = 0) {
    this.x = x
    this.y = y
    this.z = z
  }

  set(x: number, y: number, z: number): this {
    this.x = x
    this.y = y
    this.z = z
    return this
  }

  clone(): Vec3 {
    return new Vec3(this.x, this.y, this.z)
  }

  copy(v: Vec3): this {
    this.x = v.x
    this.y = v.y
    this.z = v.z
    return this
  }

  add(v: Vec3): this {
    this.x += v.x
    this.y += v.y
    this.z += v.z
    return this
  }

  sub(v: Vec3): this {
    this.x -= v.x
    this.y -= v.y
    this.z -= v.z
    return this
  }

  addScaledVector(v: Vec3, s: number): this {
    this.x += v.x * s
    this.y += v.y * s
    this.z += v.z * s
    return this
  }

  multiplyScalar(s: number): this {
    this.x *= s
    this.y *= s
    this.z *= s
    return this
  }

  lengthSq(): number {
    return this.x * this.x + this.y * this.y + this.z * this.z
  }

  length(): number {
    return Math.sqrt(this.lengthSq())
  }

  normalize(): this {
    const len = this.length() || 1
    return this.multiplyScalar(1 / len)
  }

  distanceTo(v: Vec3): number {
    const dx = this.x - v.x
    const dy = this.y - v.y
    const dz = this.z - v.z
    return Math.sqrt(dx * dx + dy * dy + dz * dz)
  }

  lerpVectors(a: Vec3, b: Vec3, t: number): this {
    this.x = a.x + (b.x - a.x) * t
    this.y = a.y + (b.y - a.y) * t
    this.z = a.z + (b.z - a.z) * t
    return this
  }

  crossVectors(a: Vec3, b: Vec3): this {
    const ax = a.x
    const ay = a.y
    const az = a.z
    const bx = b.x
    const by = b.y
    const bz = b.z
    this.x = ay * bz - az * by
    this.y = az * bx - ax * bz
    this.z = ax * by - ay * bx
    return this
  }

  cross(v: Vec3): this {
    return this.crossVectors(this, v)
  }

  dot(v: Vec3): number {
    return this.x * v.x + this.y * v.y + this.z * v.z
  }

  negate(): this {
    this.x = -this.x
    this.y = -this.y
    this.z = -this.z
    return this
  }

  applyQuaternion(q: Quat): this {
    const x = this.x
    const y = this.y
    const z = this.z
    const qx = q.x
    const qy = q.y
    const qz = q.z
    const qw = q.w
    const ix = qw * x + qy * z - qz * y
    const iy = qw * y + qz * x - qx * z
    const iz = qw * z + qx * y - qy * x
    const iw = -qx * x - qy * y - qz * z
    this.x = ix * qw + iw * -qx + iy * -qz - iz * -qy
    this.y = iy * qw + iw * -qy + iz * -qx - ix * -qz
    this.z = iz * qw + iw * -qz + ix * -qy - iy * -qx
    return this
  }
}

/** Minimal three.js-compatible quaternion used to orient primitives. */
export class Quat {
  x = 0
  y = 0
  z = 0
  w = 1

  setFromUnitVectors(vFrom: Vec3, vTo: Vec3): this {
    let r = vFrom.dot(vTo) + 1
    if (r < 1e-6) {
      r = 0
      if (Math.abs(vFrom.x) > Math.abs(vFrom.z)) {
        this.x = -vFrom.y
        this.y = vFrom.x
        this.z = 0
        this.w = r
      } else {
        this.x = 0
        this.y = -vFrom.z
        this.z = vFrom.y
        this.w = r
      }
    } else {
      this.x = vFrom.y * vTo.z - vFrom.z * vTo.y
      this.y = vFrom.z * vTo.x - vFrom.x * vTo.z
      this.z = vFrom.x * vTo.y - vFrom.y * vTo.x
      this.w = r
    }
    const len = Math.hypot(this.x, this.y, this.z, this.w) || 1
    this.x /= len
    this.y /= len
    this.z /= len
    this.w /= len
    return this
  }

  toMatrix(): number[] {
    const x = this.x
    const y = this.y
    const z = this.z
    const w = this.w
    const x2 = x + x
    const y2 = y + y
    const z2 = z + z
    const xx = x * x2
    const xy = x * y2
    const xz = x * z2
    const yy = y * y2
    const yz = y * z2
    const zz = z * z2
    const wx = w * x2
    const wy = w * y2
    const wz = w * z2
    return [
      1 - (yy + zz), xy + wz, xz - wy, 0,
      xy - wz, 1 - (xx + zz), yz + wx, 0,
      xz + wy, yz - wx, 1 - (xx + yy), 0,
      0, 0, 0, 1,
    ]
  }
}

// --- geometry transforms ----------------------------------------------------

/** Translate a geometry in place and return it. */
export function translateGeo(geo: Geo, x: number, y: number, z: number): Geo {
  const v = geo.vertices
  for (let i = 0; i < v.length; i += 3) {
    v[i] += x
    v[i + 1] += y
    v[i + 2] += z
  }
  return geo
}

/** Rotate a geometry (and its normals) around X in place. */
export function rotateXGeo(geo: Geo, angle: number): Geo {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const v = geo.vertices
  for (let i = 0; i < v.length; i += 3) {
    const y = v[i + 1]
    const z = v[i + 2]
    v[i + 1] = y * c - z * s
    v[i + 2] = y * s + z * c
  }
  if (geo.normals) {
    const n = geo.normals
    for (let i = 0; i < n.length; i += 3) {
      const y = n[i + 1]
      const z = n[i + 2]
      n[i + 1] = y * c - z * s
      n[i + 2] = y * s + z * c
    }
  }
  return geo
}

/** Rotate a geometry (and its normals) around Y in place. */
export function rotateYGeo(geo: Geo, angle: number): Geo {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const v = geo.vertices
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i]
    const z = v[i + 2]
    v[i] = x * c + z * s
    v[i + 2] = -x * s + z * c
  }
  if (geo.normals) {
    const n = geo.normals
    for (let i = 0; i < n.length; i += 3) {
      const x = n[i]
      const z = n[i + 2]
      n[i] = x * c + z * s
      n[i + 2] = -x * s + z * c
    }
  }
  return geo
}

/** Rotate a geometry (and its normals) around Z in place. */
export function rotateZGeo(geo: Geo, angle: number): Geo {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const v = geo.vertices
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i]
    const y = v[i + 1]
    v[i] = x * c - y * s
    v[i + 1] = x * s + y * c
  }
  if (geo.normals) {
    const n = geo.normals
    for (let i = 0; i < n.length; i += 3) {
      const x = n[i]
      const y = n[i + 1]
      n[i] = x * c - y * s
      n[i + 1] = x * s + y * c
    }
  }
  return geo
}

/** Scale a geometry in place, renormalising normals for non-uniform scales. */
export function scaleGeo(geo: Geo, x: number, y: number, z: number): Geo {
  const v = geo.vertices
  for (let i = 0; i < v.length; i += 3) {
    v[i] *= x
    v[i + 1] *= y
    v[i + 2] *= z
  }
  if (geo.normals) {
    const n = geo.normals
    for (let i = 0; i < n.length; i += 3) {
      const nx = n[i] / x
      const ny = n[i + 1] / y
      const nz = n[i + 2] / z
      const len = Math.hypot(nx, ny, nz) || 1
      n[i] = nx / len
      n[i + 1] = ny / len
      n[i + 2] = nz / len
    }
  }
  return geo
}

/** Return a copy of a geometry transformed by a column-major 4x4 matrix. */
export function applyMatrix4(geo: Geo, m: ArrayLike<number>): Geo {
  const out = transformGeometry(geo, m) as Geo
  if (geo.vertexColors) out.vertexColors = geo.vertexColors
  return out
}

/** Return a copy of a geometry rotated by a quaternion. */
export function applyQuat(geo: Geo, q: Quat): Geo {
  return applyMatrix4(geo, q.toMatrix())
}

/** Compute the axis-aligned bounding box of a geometry. */
export function boundingBox(geo: Geo): { min: Vec3; max: Vec3 } {
  const v = geo.vertices
  const min = new Vec3(Infinity, Infinity, Infinity)
  const max = new Vec3(-Infinity, -Infinity, -Infinity)
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i]
    const y = v[i + 1]
    const z = v[i + 2]
    if (x < min.x) min.x = x
    if (y < min.y) min.y = y
    if (z < min.z) min.z = z
    if (x > max.x) max.x = x
    if (y > max.y) max.y = y
    if (z > max.z) max.z = z
  }
  return { min, max }
}

/** Replace a geometry's normals with area-weighted vertex normals. */
export function computeVertexNormals(geo: Geo): Geo {
  const pos = geo.vertices
  const count = pos.length / 3
  const normals = new Float32Array(count * 3)
  if (geo.indices) {
    const idx = geo.indices
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i]
      const b = idx[i + 1]
      const c = idx[i + 2]
      const ax = pos[a * 3]
      const ay = pos[a * 3 + 1]
      const az = pos[a * 3 + 2]
      const bx = pos[b * 3]
      const by = pos[b * 3 + 1]
      const bz = pos[b * 3 + 2]
      const cx = pos[c * 3]
      const cy = pos[c * 3 + 1]
      const cz = pos[c * 3 + 2]
      const e1x = bx - ax
      const e1y = by - ay
      const e1z = bz - az
      const e2x = cx - ax
      const e2y = cy - ay
      const e2z = cz - az
      const nx = e1y * e2z - e1z * e2y
      const ny = e1z * e2x - e1x * e2z
      const nz = e1x * e2y - e1y * e2x
      for (const k of [a, b, c]) {
        normals[k * 3] += nx
        normals[k * 3 + 1] += ny
        normals[k * 3 + 2] += nz
      }
    }
    for (let i = 0; i < count; i++) {
      const nx = normals[i * 3]
      const ny = normals[i * 3 + 1]
      const nz = normals[i * 3 + 2]
      const len = Math.hypot(nx, ny, nz) || 1
      normals[i * 3] = nx / len
      normals[i * 3 + 1] = ny / len
      normals[i * 3 + 2] = nz / len
    }
  } else {
    for (let i = 0; i < count; i += 3) {
      const ax = pos[i * 3]
      const ay = pos[i * 3 + 1]
      const az = pos[i * 3 + 2]
      const bx = pos[i * 3 + 3]
      const by = pos[i * 3 + 4]
      const bz = pos[i * 3 + 5]
      const cx = pos[i * 3 + 6]
      const cy = pos[i * 3 + 7]
      const cz = pos[i * 3 + 8]
      const e1x = bx - ax
      const e1y = by - ay
      const e1z = bz - az
      const e2x = cx - ax
      const e2y = cy - ay
      const e2z = cz - az
      let nx = e1y * e2z - e1z * e2y
      let ny = e1z * e2x - e1x * e2z
      let nz = e1x * e2y - e1y * e2x
      const len = Math.hypot(nx, ny, nz) || 1
      nx /= len
      ny /= len
      nz /= len
      for (let k = 0; k < 3; k++) {
        normals[(i + k) * 3] = nx
        normals[(i + k) * 3 + 1] = ny
        normals[(i + k) * 3 + 2] = nz
      }
    }
  }
  geo.normals = normals
  return geo
}

/** Expand indexed geometry into flat per-triangle vertex lists. */
export function triangulateGeo(geo: Geo): Geo {
  if (!geo.indices) return geo
  const idx = geo.indices
  const count = idx.length
  const vertices = new Float32Array(count * 3)
  const normals = geo.normals ? new Float32Array(count * 3) : undefined
  const uv = geo.uv ? new Float32Array(count * 2) : undefined
  const vertexColors = geo.vertexColors ? new Float32Array(count * 3) : undefined
  for (let i = 0; i < count; i++) {
    const s = idx[i]
    vertices[i * 3] = geo.vertices[s * 3]
    vertices[i * 3 + 1] = geo.vertices[s * 3 + 1]
    vertices[i * 3 + 2] = geo.vertices[s * 3 + 2]
    if (normals && geo.normals) {
      normals[i * 3] = geo.normals[s * 3]
      normals[i * 3 + 1] = geo.normals[s * 3 + 1]
      normals[i * 3 + 2] = geo.normals[s * 3 + 2]
    }
    if (uv && geo.uv) {
      uv[i * 2] = geo.uv[s * 2]
      uv[i * 2 + 1] = geo.uv[s * 2 + 1]
    }
    if (vertexColors && geo.vertexColors) {
      vertexColors[i * 3] = geo.vertexColors[s * 3]
      vertexColors[i * 3 + 1] = geo.vertexColors[s * 3 + 1]
      vertexColors[i * 3 + 2] = geo.vertexColors[s * 3 + 2]
    }
  }
  return { vertices, normals, uv, vertexColors }
}

/** Merge geometries, preserving/combining per-vertex colours when present. */
export function mergeGeoList(geos: Geo[]): Geo {
  const merged = mergeGeometries(geos) as Geo
  const hasColor = geos.some((g) => g.vertexColors)
  if (hasColor) {
    let total = 0
    for (const g of geos) total += g.vertices.length / 3
    const colors = new Float32Array(total * 3)
    let offset = 0
    for (const g of geos) {
      const count = g.vertices.length / 3
      if (g.vertexColors) colors.set(g.vertexColors, offset * 3)
      else colors.fill(1, offset * 3, (offset + count) * 3)
      offset += count
    }
    merged.vertexColors = colors
  }
  return merged
}

// --- noise / random ---------------------------------------------------------

/**
 * Trilinearly-interpolated 3D value noise — original `rl`.
 *
 * @param x - First coordinate
 * @param y - Second coordinate
 * @param z - Third coordinate
 * @returns Noise value in the range [0, 1]
 */
export function smoothNoise3D(x: number, y: number, z: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const iz = Math.floor(z)
  // Fractional offsets, smoothed with the cubic Hermite curve 3t² - 2t³.
  let fx = x - ix
  let fy = y - iy
  let fz = z - iz
  fx = fx * fx * (3 - 2 * fx)
  fy = fy * fy * (3 - 2 * fy)
  fz = fz * fz * (3 - 2 * fz)
  const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
  return lerp(
    lerp(
      lerp(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), fx),
      lerp(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), fx),
      fy
    ),
    lerp(
      lerp(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), fx),
      lerp(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), fx),
      fy
    ),
    fz
  )
}

/**
 * Integer lattice hash — original `t0`. Deterministic hash of three
 * integers mapped to [0, 1].
 */
function hash3(x: number, y: number, z: number): number {
  let n =
    Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295
}

/**
 * Seeded linear congruential PRNG — original `uv`.
 *
 * @param seed - Unsigned 32-bit seed
 * @returns Generator returning numbers in [0, 1)
 */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

/**
 * Deterministic 2D hash — original `hash2`.
 *
 * @returns Hash value in the range [0, 1]
 */
export function hash2D(x: number, y: number): number {
  let h = Math.imul(x + 31, 374761393) ^ Math.imul(y + 17, 668265263)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

// Shared scratch result returned by `tintedNoise` to avoid per-vertex allocation.
const tintScratch: [number, number, number] = [1, 1, 1]
const WHITE_TINT: [number, number, number] = [1, 1, 1]

/**
 * Weathering/tint noise for vertex colours — original `hv`. Computes a base
 * shade from low-frequency noise and adds a rust streak from high-frequency
 * noise, returning a shared scratch tuple (copy before storing).
 *
 * @param x - World X coordinate
 * @param y - World Y coordinate
 * @param z - World Z coordinate
 * @param tint - Base RGB multiplier (defaults to white)
 * @param strength - Weathering strength (0 = flat, 1 = full)
 */
export function tintedNoise(
  x: number,
  y: number,
  z: number,
  tint: RGB = WHITE_TINT,
  strength = 1
): RGB {
  const shade = smoothNoise3D(x * 0.31 + 11.3, y * 0.23 + 5.1, z * 0.31 + 3.7)
  const rust = smoothNoise3D(x * 1.7 + 40.2, 9.5, z * 1.7 + 17.9)
  const brightness = 1 - strength * (0.3 - 0.36 * shade)
  let red = tint[0] * brightness
  let green = tint[1] * brightness
  let blue = tint[2] * brightness
  if (rust > 0.68) {
    const rustAmount =
      Math.min(1, (rust - 0.68) / 0.3) *
      0.6 *
      strength *
      (0.35 + 0.65 * smoothNoise3D(x * 0.9, y * 0.45, z * 0.9))
    red *= 1 + 0.45 * rustAmount
    green *= 1 - 0.3 * rustAmount
    blue *= 1 - 0.6 * rustAmount
  }
  tintScratch[0] = red
  tintScratch[1] = green
  tintScratch[2] = blue
  return tintScratch
}

// --- colour helpers ---------------------------------------------------------

function srgbToLinear(channel: number): number {
  const v = channel / 255
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

/** Convert a 24-bit sRGB hex colour to linear RGB in [0, 1]. */
export function linearHex(hex: number): RGB {
  return [
    srgbToLinear((hex >> 16) & 255),
    srgbToLinear((hex >> 8) & 255),
    srgbToLinear(hex & 255),
  ]
}

/** Linear value of the catalog `paint_white` — original `DV`. */
const PAINT_WHITE_LINEAR = linearHex(12172214)

/**
 * Linear colour ratio relative to `paint_white` — original `k1`.
 *
 * @param hex - 24-bit sRGB hex colour
 * @param scale - Optional brightness multiplier
 * @returns Linear RGB ratio relative to paint white
 */
export function paintRatio(hex: number, scale = 1): RGB {
  const c = linearHex(hex)
  return [
    (scale * c[0]) / PAINT_WHITE_LINEAR[0],
    (scale * c[1]) / PAINT_WHITE_LINEAR[1],
    (scale * c[2]) / PAINT_WHITE_LINEAR[2],
  ]
}

// --- primitive builders -----------------------------------------------------

/** Axis-aligned box from min/max corners (the original's `Ee`). */
export function boxGeo(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  bevel = 0
): Geo {
  const w = Math.abs(x1 - x0)
  const h = Math.abs(y1 - y0)
  const d = Math.abs(z1 - z0)
  const geo = (bevel > 0 ? beveledBoxGeometry(w, h, d, bevel) : boxGeometry(w, h, d)) as Geo
  return translateGeo(geo, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
}

/** Cylinder along an axis (the original's `xt`). */
export function cylGeo(
  rTop: number,
  rBottom: number,
  height: number,
  axis: 'x' | 'y' | 'z',
  x: number,
  y: number,
  z: number,
  segments = 12,
  open = false
): Geo {
  const geo = cylinderGeometry(rTop, rBottom, height, segments, open) as Geo
  if (axis === 'x') rotateZGeo(geo, Math.PI / 2)
  else if (axis === 'z') rotateXGeo(geo, Math.PI / 2)
  return translateGeo(geo, x, y, z)
}

/** Cylinder strut between two points (the original's `Ke`). */
export function strutGeo(
  a: Vec3,
  b: Vec3,
  radius = 0.03,
  segments = 5,
  closed = false
): Geo | null {
  const dir = b.clone().sub(a)
  const len = dir.length()
  if (len < 1e-5) return null
  const geo = cylinderGeometry(radius, radius, len, segments, !closed) as Geo
  const q = new Quat().setFromUnitVectors(new Vec3(0, 1, 0), dir.multiplyScalar(1 / len))
  const rotated = applyQuat(geo, q)
  return translateGeo(rotated, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
}

function basisMatrix(xAxis: Vec3, yAxis: Vec3, zAxis: Vec3, pos: Vec3): number[] {
  return [
    xAxis.x, xAxis.y, xAxis.z, 0,
    yAxis.x, yAxis.y, yAxis.z, 0,
    zAxis.x, zAxis.y, zAxis.z, 0,
    pos.x, pos.y, pos.z, 1,
  ]
}

/** Rectangular beam between two points (the original's `jt`). */
export function beamGeo(
  a: Vec3,
  b: Vec3,
  width = 0.3,
  depth = 0.3,
  bevel = 0
): Geo {
  const dir = b.clone().sub(a)
  const len = dir.length()
  dir.multiplyScalar(1 / len)
  const xAxis = new Vec3().crossVectors(dir, new Vec3(0, 1, 0))
  if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0)
  else xAxis.normalize()
  const zAxis = new Vec3().crossVectors(xAxis, dir)
  const geo = (bevel > 0
    ? beveledBoxGeometry(width, len, depth, bevel)
    : boxGeometry(width, len, depth)) as Geo
  const m = basisMatrix(
    xAxis,
    dir,
    zAxis,
    new Vec3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
  )
  return applyMatrix4(geo, m)
}

/** A chain of struts through a polyline (the original's `kr`). */
export function polylineGeo(points: Vec3[], radius = 0.03, segments = 5): Geo[] {
  const out: Geo[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const g = strutGeo(points[i], points[i + 1], radius, segments)
    if (g) out.push(g)
  }
  return out
}

/** Catenary points between two endpoints (the original's `ua`). */
export function catenary(a: Vec3, b: Vec3, sag = 1, n = 10): Vec3[] {
  const out: Vec3[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const p = new Vec3().lerpVectors(a, b, t)
    p.y -= sag * 4 * t * (1 - t)
    out.push(p)
  }
  return out
}

/** A quad in the XY plane, facing +Z. */
export function planeXY(width: number, height: number): Geo {
  const hw = width / 2
  const hh = height / 2
  return {
    vertices: new Float32Array([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uv: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: [0, 1, 2, 0, 2, 3],
  }
}

/** A plane placed in the world (the original's `ll`). */
export function planeGeo(
  width: number,
  height: number,
  x: number,
  y: number,
  z: number,
  rotY = 0,
  rotX = 0
): Geo {
  const geo = planeXY(width, height)
  if (rotX) rotateXGeo(geo, rotX)
  if (rotY) rotateYGeo(geo, rotY)
  return translateGeo(geo, x, y, z)
}

/** An octahedron beacon (the original's `Bn`). */
export function octahedronGeo(x: number, y: number, z: number, r = 0.12): Geo {
  const verts: Array<[number, number, number]> = [
    [r, 0, 0],
    [-r, 0, 0],
    [0, r, 0],
    [0, -r, 0],
    [0, 0, r],
    [0, 0, -r],
  ]
  const faces: Array<[number, number, number]> = [
    [0, 2, 4],
    [1, 2, 4],
    [1, 3, 4],
    [0, 3, 4],
    [0, 2, 5],
    [1, 2, 5],
    [1, 3, 5],
    [0, 3, 5],
  ]
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  for (const [ia, ib, ic] of faces) {
    let a = verts[ia]
    let b = verts[ib]
    let c = verts[ic]
    const e1x = b[0] - a[0]
    const e1y = b[1] - a[1]
    const e1z = b[2] - a[2]
    const e2x = c[0] - a[0]
    const e2y = c[1] - a[1]
    const e2z = c[2] - a[2]
    let nx = e1y * e2z - e1z * e2y
    let ny = e1z * e2x - e1x * e2z
    let nz = e1x * e2y - e1y * e2x
    const cx = (a[0] + b[0] + c[0]) / 3
    const cy = (a[1] + b[1] + c[1]) / 3
    const cz = (a[2] + b[2] + c[2]) / 3
    if (nx * cx + ny * cy + nz * cz < 0) {
      const tmp = b
      b = c
      c = tmp
      nx = -nx
      ny = -ny
      nz = -nz
    }
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    for (const v of [a, b, c]) {
      positions.push(v[0] + x, v[1] + y, v[2] + z)
      normals.push(nx, ny, nz)
      uvs.push(0, 0)
    }
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
  }
}

/** A capsule along Y (three's `CapsuleGeometry`). */
export function capsuleGeometry(
  radius: number,
  length: number,
  capSegments = 4,
  radialSegments = 12
): Geo {
  const half = length / 2
  const rings: Array<{ y: number; r: number; ny: number; nr: number }> = []
  for (let i = 0; i <= capSegments; i++) {
    const a = (i / capSegments) * (Math.PI / 2)
    rings.push({
      y: half + Math.sin(a) * radius,
      r: Math.cos(a) * radius,
      ny: Math.sin(a),
      nr: Math.cos(a),
    })
  }
  for (let i = 0; i <= capSegments; i++) {
    const a = (i / capSegments) * (Math.PI / 2)
    rings.push({
      y: -half - Math.sin(a) * radius,
      r: Math.cos(a) * radius,
      ny: -Math.sin(a),
      nr: Math.cos(a),
    })
  }
  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  const cols = radialSegments + 1
  for (let ri = 0; ri < rings.length; ri++) {
    const ring = rings[ri]
    for (let j = 0; j < cols; j++) {
      const t = j / radialSegments
      const ang = t * Math.PI * 2
      const cos = Math.cos(ang)
      const sin = Math.sin(ang)
      vertices.push(cos * ring.r, ring.y, sin * ring.r)
      normals.push(cos * ring.nr, ring.ny, sin * ring.nr)
      uv.push(t, ri / (rings.length - 1))
    }
  }
  for (let ri = 0; ri < rings.length - 1; ri++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = ri * cols + j
      const b = a + 1
      const c = a + cols
      const d = c + 1
      indices.push(a, b, c, b, d, c)
    }
  }
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

/** A torus in the XY plane around Z (three's `TorusGeometry`). */
export function torusGeometry(
  radius: number,
  tube: number,
  radialSegments = 6,
  tubularSegments = 16
): Geo {
  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  const cols = tubularSegments + 1
  for (let j = 0; j <= radialSegments; j++) {
    const v = (j / radialSegments) * Math.PI * 2
    const cosV = Math.cos(v)
    const sinV = Math.sin(v)
    for (let i = 0; i <= tubularSegments; i++) {
      const u = (i / tubularSegments) * Math.PI * 2
      const cosU = Math.cos(u)
      const sinU = Math.sin(u)
      const x = (radius + tube * cosV) * cosU
      const y = (radius + tube * cosV) * sinU
      const z = tube * sinV
      vertices.push(x, y, z)
      normals.push(cosV * cosU, cosV * sinU, sinV)
      uv.push(i / tubularSegments, j / radialSegments)
    }
  }
  for (let j = 0; j < radialSegments; j++) {
    for (let i = 0; i < tubularSegments; i++) {
      const a = j * cols + i
      const b = a + 1
      const c = a + cols
      const d = c + 1
      indices.push(a, b, c, b, d, c)
    }
  }
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

// --- Catmull-Rom curve + tube ----------------------------------------------

/** Catmull-Rom spline with arc-length reparameterisation (three.js-compatible). */
export class CatmullRomCurve {
  private points: Vec3[]
  private cumulative: number[] = []
  private totalLength = 0

  constructor(points: Vec3[], private centripetal = true) {
    this.points = points
    this.buildLengths()
  }

  private segmentPoint(i: number, u: number): Vec3 {
    const pts = this.points
    const n = pts.length
    const p0 = pts[Math.max(0, i - 1)]
    const p1 = pts[i]
    const p2 = pts[Math.min(n - 1, i + 1)]
    const p3 = pts[Math.min(n - 1, i + 2)]
    const alpha = this.centripetal ? 0.5 : 0
    const d01 = Math.pow(Math.max(1e-6, p0.distanceTo(p1)), alpha)
    const d12 = Math.pow(Math.max(1e-6, p1.distanceTo(p2)), alpha)
    const d23 = Math.pow(Math.max(1e-6, p2.distanceTo(p3)), alpha)
    const t0 = 0
    const t1 = t0 + d01
    const t2 = t1 + d12
    const t3 = t2 + d23
    const t = t1 + (t2 - t1) * u
    const lerp = (a: Vec3, b: Vec3, ta: number, tb: number): Vec3 => {
      const w = (t - ta) / (tb - ta)
      return new Vec3(
        a.x + (b.x - a.x) * w,
        a.y + (b.y - a.y) * w,
        a.z + (b.z - a.z) * w
      )
    }
    const a1 = lerp(p0, p1, t0, t1)
    const a2 = lerp(p1, p2, t1, t2)
    const a3 = lerp(p2, p3, t2, t3)
    const b1 = lerp(a1, a2, t0, t2)
    const b2 = lerp(a2, a3, t1, t3)
    return lerp(b1, b2, t1, t2)
  }

  private buildLengths(): void {
    const samples = 200
    this.cumulative = [0]
    let prev = this.pointAt(0)
    let total = 0
    for (let i = 1; i <= samples; i++) {
      const p = this.pointAt(i / samples)
      total += p.distanceTo(prev)
      this.cumulative.push(total)
      prev = p
    }
    this.totalLength = total
  }

  private pointAt(t: number): Vec3 {
    const n = this.points.length - 1
    const scaled = Math.min(n - 1e-9, Math.max(0, t * n))
    const i = Math.floor(scaled)
    const u = scaled - i
    return this.segmentPoint(i, u)
  }

  getLength(): number {
    return this.totalLength
  }

  getPointAt(u: number): Vec3 {
    const target = Math.min(1, Math.max(0, u)) * this.totalLength
    let lo = 0
    let hi = this.cumulative.length - 1
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1
      if (this.cumulative[mid] <= target) lo = mid
      else hi = mid
    }
    const span = this.cumulative[hi] - this.cumulative[lo] || 1
    const f = (target - this.cumulative[lo]) / span
    const t = (lo + f) / (this.cumulative.length - 1)
    return this.pointAt(t)
  }

  getTangentAt(u: number): Vec3 {
    const eps = 1e-4
    const a = this.getPointAt(Math.max(0, u - eps))
    const b = this.getPointAt(Math.min(1, u + eps))
    return b.sub(a).normalize()
  }
}

/** A tube along a curve (three's `TubeGeometry`). */
export function tubeGeometry(
  curve: CatmullRomCurve,
  tubularSegments: number,
  radius: number,
  radialSegments: number
): Geo {
  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  const cols = radialSegments + 1
  const up = new Vec3(0, 1, 0)
  for (let i = 0; i <= tubularSegments; i++) {
    const u = i / tubularSegments
    const p = curve.getPointAt(u)
    const tangent = curve.getTangentAt(u)
    const normal = new Vec3().crossVectors(tangent, up)
    if (normal.lengthSq() < 1e-6) normal.set(1, 0, 0)
    else normal.normalize()
    const binormal = new Vec3().crossVectors(tangent, normal).normalize()
    for (let j = 0; j <= radialSegments; j++) {
      const v = (j / radialSegments) * Math.PI * 2
      const cos = Math.cos(v)
      const sin = Math.sin(v)
      const nx = normal.x * cos + binormal.x * sin
      const ny = normal.y * cos + binormal.y * sin
      const nz = normal.z * cos + binormal.z * sin
      vertices.push(p.x + nx * radius, p.y + ny * radius, p.z + nz * radius)
      normals.push(nx, ny, nz)
      uv.push(u * curve.getLength(), (j / radialSegments) * 1.7)
    }
  }
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * cols + j
      const b = a + 1
      const c = a + cols
      const d = c + 1
      indices.push(a, b, c, b, d, c)
    }
  }
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

// --- material references + batching ----------------------------------------

/** Reference to a catalog material (or an emissive material variant). */
export interface MatRef {
  key: string
  name: string
  vertexColors: boolean
  spec?: MaterialSpec
}

/** Create a non-vertex-coloured material reference. */
export function mat(name: string): MatRef {
  return { key: name, name, vertexColors: false }
}

/** Create a vertex-coloured material reference (`name|v` key). */
export function vmat(name: string): MatRef {
  return { key: name + '|v', name, vertexColors: true }
}

/** Create a material reference backed by a shared emissive material spec. */
export function emissiveMat(color: number, intensity: number): MatRef {
  const spec = getEmissive(color, intensity)
  return { key: spec.name, name: spec.name, vertexColors: false, spec }
}

/** A merged geometry ready to render with its material and shadow flags. */
export interface BuiltBatch {
  mat: MatRef
  geometry: Geo
  cast: boolean
  recv: boolean
}

/** A text label quad descriptor consumed by `LabelMaterial`. */
export interface LabelDraw {
  text: string
  font: 'stencil' | 'sans'
  color: string
  geometry: Geo
}

/** Measure a label's canvas aspect ratio (the original's `label().aspect`). */
export function measureLabelAspect(text: string, font: 'stencil' | 'sans'): number {
  if (typeof document === 'undefined') return 6
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return 6
  const fontSize = 100
  const family =
    font === 'sans'
      ? '"Barlow Condensed", "Arial Narrow", "Helvetica Neue", Arial, sans-serif'
      : '"Big Shoulders Display", "Barlow Condensed", "Arial Narrow", Impact, "Helvetica Neue", Arial, sans-serif'
  const weight = font === 'sans' ? 600 : 700
  ctx.font = `${weight} ${fontSize}px ${family}`
  const spacing = fontSize * 0.06
  let width = 0
  for (const ch of text) width += ctx.measureText(ch).width + spacing
  width -= spacing
  return Math.max(1, (width + 32) / 128)
}

/** Minimal sink accepted by helpers that add geometry to a batch. */
export interface BatchLike {
  add(material: MatRef | null | undefined, geo: Geo | Geo[] | null | undefined, tint?: RGB): void
}

/** The original's `io`: collects geometries per material and merges them. */
export class Batch {
  private entries = new Map<string, { mat: MatRef; geos: Geo[] }>()
  tris = 0
  remap: ((mat: MatRef, tint?: RGB) => [MatRef, RGB?] | null) | null = null
  /** Optional Z translation applied to remapped geometries (skyline merge). */
  zOffset = 0
  minSize = 0

  add(
    material: MatRef | null | undefined,
    geo: Geo | Geo[] | null | undefined,
    tint?: RGB
  ): void {
    if (!material || !geo) return
    if (Array.isArray(geo)) {
      for (const g of geo) this.add(material, g, tint)
      return
    }
    let m = material
    let t = tint
    if (this.remap) {
      const mapped = this.remap(m, t)
      if (!mapped) return
      if (this.minSize) {
        const bb = boundingBox(geo)
        const size = Math.max(
          bb.max.x - bb.min.x,
          bb.max.y - bb.min.y,
          bb.max.z - bb.min.z
        )
        if (size < this.minSize) return
      }
      m = mapped[0]
      t = mapped[1]
      if (this.zOffset) translateGeo(geo, 0, 0, this.zOffset)
    }
    if (m.vertexColors && !geo.vertexColors) {
      const count = geo.vertices.length / 3
      const colors = new Float32Array(count * 3)
      const tintColor = t ?? WHITE_TINT
      for (let i = 0; i < count; i++) {
        const c = tintedNoise(
          geo.vertices[i * 3],
          geo.vertices[i * 3 + 1],
          geo.vertices[i * 3 + 2],
          tintColor
        )
        colors[i * 3] = c[0]
        colors[i * 3 + 1] = c[1]
        colors[i * 3 + 2] = c[2]
      }
      geo.vertexColors = colors
    }
    let entry = this.entries.get(m.key)
    if (!entry) {
      entry = { mat: m, geos: [] }
      this.entries.set(m.key, entry)
    }
    entry.geos.push(geo)
    this.tris += (geo.indices ? geo.indices.length : geo.vertices.length / 3) / 3
  }

  build(opts: { cast?: boolean; recv?: boolean } = {}): BuiltBatch[] {
    const cast = opts.cast ?? true
    const recv = opts.recv ?? true
    const out: BuiltBatch[] = []
    for (const entry of this.entries.values()) {
      const merged = triangulateGeo(mergeGeoList(entry.geos))
      out.push({ mat: entry.mat, geometry: merged, cast, recv })
    }
    this.entries.clear()
    return out
  }
}

/** The original's `pb`: blinking beacon geometry. */
export interface LampGeometry {
  vertices: Float32Array
  /** Packed blink parameters: (period, phase, duty). */
  normals: Float32Array
  vertexColors: Float32Array
}

/** Collects blinking beacon geometry and merges it into one packed buffer. */
export class LampBatch {
  private geos: LampGeometry[] = []

  add(
    geo: Geo | null | undefined,
    color: RGB,
    period = 0,
    phase = 0,
    duty = 0.5
  ): void {
    if (!geo) return
    const flat = triangulateGeo(geo)
    const count = flat.vertices.length / 3
    const colors = new Float32Array(count * 3)
    const blink = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      colors[i * 3] = color[0]
      colors[i * 3 + 1] = color[1]
      colors[i * 3 + 2] = color[2]
      blink[i * 3] = period
      blink[i * 3 + 1] = phase
      blink[i * 3 + 2] = duty
    }
    this.geos.push({ vertices: flat.vertices, normals: blink, vertexColors: colors })
  }

  build(): LampGeometry | null {
    if (!this.geos.length) return null
    const geos = this.geos.splice(0)
    let total = 0
    for (const g of geos) total += g.vertices.length / 3
    const vertices = new Float32Array(total * 3)
    const normals = new Float32Array(total * 3)
    const vertexColors = new Float32Array(total * 3)
    let offset = 0
    for (const g of geos) {
      vertices.set(g.vertices, offset * 3)
      normals.set(g.normals, offset * 3)
      vertexColors.set(g.vertexColors, offset * 3)
      offset += g.vertices.length / 3
    }
    return { vertices, normals, vertexColors }
  }
}

/** The original's `ns`: a railing along a polyline. */
export interface RailingOptions {
  /** Railing height in metres (default 1.1). */
  height?: number
  /** Maximum post spacing in metres (default 2.2). */
  postSpacing?: number
  /** Rail tube radius in metres (default 0.022). */
  radius?: number
  /** Optional vertex-colour tint. */
  tint?: RGB
  /** Whether to add the mid-height rail (default true). */
  midRail?: boolean
}

/**
 * Build a railing along a polyline — original `ns`.
 *
 * @param batch - Destination batch
 * @param material - Material for posts and rails
 * @param points - Polyline vertices at ground height
 * @param opts - Height, post spacing, rail radius, tint and mid-rail toggle
 */
export function railing(
  batch: BatchLike,
  material: MatRef | null,
  points: Vec3[],
  opts: RailingOptions = {}
): void {
  const height = opts.height ?? 1.1
  const postSpacing = opts.postSpacing ?? 2.2
  const radius = opts.radius ?? 0.022
  const tint = opts.tint
  const midRail = opts.midRail ?? true
  const pts = points.map((point) => point.clone())
  for (let segment = 0; segment < pts.length - 1; segment++) {
    const from = pts[segment]
    const to = pts[segment + 1]
    const dist = from.distanceTo(to)
    const divisions = Math.max(1, Math.round(dist / postSpacing))
    for (let post = segment === 0 ? 0 : 1; post <= divisions; post++) {
      const base = new Vec3().lerpVectors(from, to, post / divisions)
      batch.add(material, strutGeo(base, new Vec3(base.x, base.y + height, base.z), radius, 4), tint)
    }
    batch.add(
      material,
      strutGeo(
        new Vec3(from.x, from.y + height, from.z),
        new Vec3(to.x, to.y + height, to.z),
        radius * 1.15,
        5
      ),
      tint
    )
    if (midRail) {
      batch.add(
        material,
        strutGeo(
          new Vec3(from.x, from.y + height * 0.5, from.z),
          new Vec3(to.x, to.y + height * 0.5, to.z),
          radius * 0.9,
          4
        ),
        tint
      )
    }
  }
}
