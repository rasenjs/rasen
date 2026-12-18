/**
 * Detail-grade geometry helpers and the detailed-prop builder.
 *
 * Contains hashing/value-noise primitives, beveled boxes, polygon
 * extrusion/lofting, world-UV primitives, vertex colour helpers, the
 * `DetailBuilder` accumulator (geometry bucketed per material with transform
 * stack, decals and grime shading) and the barrel builder. Ported onto the
 * local geometry kernel (`./geometry`) from the original's
 * `src/world/props/detail-geometry.js`.
 */

import type { SurfaceGeometry } from '../../materials/index.ts'
import { createRandom, type Random } from '../../tools/random.ts'
import {
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  Euler,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  ShapeUtils,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  cylinderGeometry,
  decomposeMatrix,
  mergeGeometryParts,
  transformGeometry,
  toMeshGeometry,
} from './geometry.ts'
import { PROP_SIZES } from './registry.ts'
import type { DecalRef, MaterialOverride, MatsContext } from './context.ts'
import type { PropCollider, PropDecal, PropMaterial, PropPart, PropResult } from './types'

/** Pi in radians; the builders use it as half a full turn. */
export const PI = Math.PI
/** Quarter turn in radians (90 degrees). */
export const HALF_PI = Math.PI / 2
/** Clamp `v` into the inclusive `[min, max]` interval. */
export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/** Integer hash of three coordinates mapped to `[0, 1)` (the original's `Za`). Used as the lattice value for `valueNoise3D`. */
export function hash3(x: number, y: number, z: number): number {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}

/** Smooth 3D value noise in `[0, 1]` from trilinearly interpolated `hash3` lattice values (the original's `gn`). */
export function valueNoise3D(x: number, y = 0, z = 0): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const iz = Math.floor(z)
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

/** Assemble a `BufferGeometry` from interleaved position/normal/uv/index arrays; computes vertex normals when `normals` is null (the original's `Mf`). */
export function geometryFromArrays(
  positions: number[],
  normals: number[] | null,
  uvs: number[],
  indices?: number[]
): BufferGeometry {
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  if (normals) geo.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  if (indices) geo.setIndex(indices)
  if (!normals) geo.computeVertexNormals()
  return geo
}

/**
 * Lathe a `[radius, height]` profile (metres) around Y with analytic profile
 * normals and world-space UVs; `segments` is the radial subdivision count
 * (the original's `us`).
 */
export function latheFromProfile(profile: Array<[number, number]>, segments = 16): BufferGeometry {
  const count = profile.length
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  // Analytic profile normal per ring: average of the adjacent segment normals,
  // rotated so the surface normal points radially outwards (the lathe winds +Y).
  const normalX: number[] = []
  const normalY: number[] = []
  const vCoord: number[] = []
  let maxRadius = 0
  let length = 0
  for (let i = 0; i < count; i++) {
    let nx = 0
    let ny = 0
    if (i > 0) {
      const dx = profile[i][0] - profile[i - 1][0]
      const dy = profile[i][1] - profile[i - 1][1]
      const len = Math.hypot(dx, dy)
      if (len > 1e-6) {
        nx += dx / len
        ny += dy / len
        length += len
      }
    }
    if (i < count - 1) {
      const dx = profile[i + 1][0] - profile[i][0]
      const dy = profile[i + 1][1] - profile[i][1]
      const len = Math.hypot(dx, dy)
      if (len > 1e-6) {
        nx += dx / len
        ny += dy / len
      }
    }
    const len = Math.hypot(nx, ny) || 1
    normalX.push(ny / len)
    normalY.push(-nx / len)
    vCoord.push(length)
    maxRadius = Math.max(maxRadius, profile[i][0])
  }
  for (let i = 0; i < count; i++) {
    for (let j = 0; j <= segments; j++) {
      const angle = (j / segments) * PI * 2
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      positions.push(profile[i][0] * cos, profile[i][1], profile[i][0] * sin)
      normals.push(normalX[i] * cos, normalY[i], normalX[i] * sin)
      uvs.push((j / segments) * PI * 2 * maxRadius, vCoord[i])
    }
  }
  for (let i = 0; i < count - 1; i++) {
    if (Math.hypot(profile[i + 1][0] - profile[i][0], profile[i + 1][1] - profile[i][1]) < 1e-6) {
      continue
    }
    for (let j = 0; j < segments; j++) {
      const a = i * (segments + 1) + j
      const b = a + segments + 1
      const c = b + 1
      const d = a + 1
      if (profile[i][0] > 1e-6) indices.push(a, b, d)
      if (profile[i + 1][0] > 1e-6) indices.push(b, c, d)
    }
  }
  return geometryFromArrays(positions, normals, uvs, indices)
}

/**
 * 24-vertex chamfered box with per-face corner normals (the original's `Ge`).
 * `width`/`height`/`depth` are metres; `bevel` is clamped to 90% of half-size;
 * `anchor: 'bottom'` shifts the box so its base sits on y = 0.
 */
export function beveledBox(
  width: number,
  height: number,
  depth: number,
  bevel = 0.008,
  anchor: 'center' | 'bottom' = 'center'
): BufferGeometry {
  const half = [width / 2, height / 2, depth / 2]
  bevel = Math.min(bevel, half[0] * 0.9, half[1] * 0.9, half[2] * 0.9)
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let corner = 0; corner < 8; corner++) {
    for (let face = 0; face < 3; face++) {
      const sign = [corner & 1 ? 1 : -1, corner & 2 ? 1 : -1, corner & 4 ? 1 : -1]
      const p = [0, 1, 2].map((axis) => sign[axis] * (half[axis] - (axis !== face ? bevel : 0)))
      positions.push(p[0], p[1], p[2])
      normals.push(face === 0 ? sign[0] : 0, face === 1 ? sign[1] : 0, face === 2 ? sign[2] : 0)
      if (face === 0) uvs.push(p[2], p[1])
      else if (face === 1) uvs.push(p[0], p[2])
      else uvs.push(p[0], p[1])
    }
  }
  const idx = (corner: number, face: number): number => corner * 3 + face
  const pushTri = (
    a: number,
    b: number,
    c: number,
    nx: number,
    ny: number,
    nz: number
  ): void => {
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2]
    const bx = positions[b * 3] - ax, by = positions[b * 3 + 1] - ay, bz = positions[b * 3 + 2] - az
    const cx = positions[c * 3] - ax, cy = positions[c * 3 + 1] - ay, cz = positions[c * 3 + 2] - az
    if ((by * cz - bz * cy) * nx + (bz * cx - bx * cz) * ny + (bx * cy - by * cx) * nz >= 0) {
      indices.push(a, b, c)
    } else {
      indices.push(a, c, b)
    }
  }
  // Emit the three faces of each corner (axis-aligned centres, then the
  // diagonal corner triangles) with winding corrected against the face normal.
  for (let axis = 0; axis < 3; axis++) {
    const d = (axis + 1) % 3
    const v = (axis + 2) % 3
    for (const side of [0, 1]) {
      const corners = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ].map(([b, m]) => (side << axis) | (b << d) | (m << v))
      const n = [0, 0, 0]
      n[axis] = side ? 1 : -1
      pushTri(idx(corners[0], axis), idx(corners[1], axis), idx(corners[2], axis), n[0], n[1], n[2])
      pushTri(idx(corners[0], axis), idx(corners[2], axis), idx(corners[3], axis), n[0], n[1], n[2])
    }
    for (const side of [0, 1]) {
      for (const other of [0, 1]) {
        const y = (side << d) | (other << v)
        const b = y | (1 << axis)
        const n = [0, 0, 0]
        n[d] = side ? 1 : -1
        n[v] = other ? 1 : -1
        pushTri(idx(y, d), idx(b, d), idx(b, v), n[0], n[1], n[2])
        pushTri(idx(y, d), idx(b, v), idx(y, v), n[0], n[1], n[2])
      }
    }
  }
  for (let corner = 0; corner < 8; corner++) {
    pushTri(
      idx(corner, 0),
      idx(corner, 1),
      idx(corner, 2),
      corner & 1 ? 1 : -1,
      corner & 2 ? 1 : -1,
      corner & 4 ? 1 : -1
    )
  }
  const geo = geometryFromArrays(positions, normals, uvs, indices)
  if (anchor === 'bottom') geo.translate(0, height / 2, 0)
  return geo
}

/**
 * Subdivided box with rounded bevel edges and spherical corner projection
 * (the original's `eo`). Segment counts control grid resolution; `bevel` and
 * `anchor` behave like `beveledBox`.
 */
export function segmentedBeveledBox(
  width: number,
  height: number,
  depth: number,
  bevel = 0.03,
  widthSegments = 3,
  heightSegments = 3,
  depthSegments = 3,
  anchor: 'center' | 'bottom' = 'center'
): BufferGeometry {
  const geo = new BoxGeometry(width, height, depth, widthSegments, heightSegments, depthSegments)
  const position = geo.attributes.position
  const normal = geo.attributes.normal
  const uv = geo.attributes.uv
  const hw = width / 2
  const hh = height / 2
  const hd = depth / 2
  bevel = Math.min(bevel, hw * 0.95, hh * 0.95, hd * 0.95)
  // Pull interior grid samples in toward the centre so the outer ring sits at
  // `half - bevel`; the boundary vertices are then corner-rounded below.
  const remap = (value: number, half: number, segments: number): number => {
    if (Math.abs(value) > half - 1e-6 || segments < 3) return value
    const step = (2 * half) / segments
    return (value * (half - bevel)) / (half - step)
  }
  const g = new Vector3()
  for (let i = 0; i < position.count; i++) {
    let x = remap(position.getX(i), hw, widthSegments)
    let y = remap(position.getY(i), hh, heightSegments)
    let z = remap(position.getZ(i), hd, depthSegments)
    const cx = clamp(x, -(hw - bevel), hw - bevel)
    const cy = clamp(y, -(hh - bevel), hh - bevel)
    const cz = clamp(z, -(hd - bevel), hd - bevel)
    g.set(x - cx, y - cy, z - cz)
    const onFace =
      (Math.abs(x) > hw - 1e-5 ? 1 : 0) +
      (Math.abs(y) > hh - 1e-5 ? 1 : 0) +
      (Math.abs(z) > hd - 1e-5 ? 1 : 0)
    // Vertices on an edge/corner of the bevel zone are projected onto a sphere
    // of radius `bevel` around the inner corner, producing rounded edges.
    if (onFace >= 2 && g.lengthSq() > 1e-12) {
      g.normalize()
      x = cx + g.x * bevel
      y = cy + g.y * bevel
      z = cz + g.z * bevel
      normal.setXYZ(i, g.x, g.y, g.z)
    }
    position.setXYZ(i, x, y, z)
    // World-scaled planar UVs projected onto the dominant face axis.
    const ax = Math.abs(normal.getX(i))
    const ay = Math.abs(normal.getY(i))
    const az = Math.abs(normal.getZ(i))
    if (ax >= ay && ax >= az) uv.setXY(i, z, y)
    else if (ay >= ax && ay >= az) uv.setXY(i, x, z)
    else uv.setXY(i, x, y)
  }
  if (anchor === 'bottom') geo.translate(0, height / 2, 0)
  return geo
}

/** Run `fn` over every vertex position of `geo` (mutating the vector in place) and write the result back (the original's `to`). */
export function mapPositions(geo: BufferGeometry, fn: (v: Vector3, index: number) => void): BufferGeometry {
  const position = geo.attributes.position
  const v = new Vector3()
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i)
    fn(v, i)
    position.setXYZ(i, v.x, v.y, v.z)
  }
  return geo
}

/** Recompute smooth normals by averaging face normals across vertices welded by quantised position (the original's `gr`). */
export function computeSmoothNormals(geo: BufferGeometry): BufferGeometry {
  const position = geo.attributes.position
  const index = geo.index
  const count = position.count
  const sums = new Map<string, number[]>()
  const keys: string[] = new Array(count)
  // Quantise positions to ~0.5 mm so duplicated seam vertices share a normal.
  const keyOf = (i: number): string =>
    Math.round(position.getX(i) * 2000) +
    ',' +
    Math.round(position.getY(i) * 2000) +
    ',' +
    Math.round(position.getZ(i) * 2000)
  for (let i = 0; i < count; i++) keys[i] = keyOf(i)
  const a = new Vector3()
  const b = new Vector3()
  const c = new Vector3()
  const total = index ? index.count : count
  for (let i = 0; i < total; i += 3) {
    const ia = index ? index.getX(i) : i
    const ib = index ? index.getX(i + 1) : i + 1
    const ic = index ? index.getX(i + 2) : i + 2
    a.fromBufferAttribute(position, ia)
    b.fromBufferAttribute(position, ib)
    c.fromBufferAttribute(position, ic)
    b.sub(a)
    c.sub(a)
    b.cross(c)
    for (const k of [ia, ib, ic]) {
      let sum = sums.get(keys[k])
      if (!sum) {
        sum = [0, 0, 0]
        sums.set(keys[k], sum)
      }
      sum[0] += b.x
      sum[1] += b.y
      sum[2] += b.z
    }
  }
  const normals = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const sum = sums.get(keys[i]) || [0, 1, 0]
    const len = Math.hypot(sum[0], sum[1], sum[2]) || 1
    normals[i * 3] = sum[0] / len
    normals[i * 3 + 1] = sum[1] / len
    normals[i * 3 + 2] = sum[2] / len
  }
  geo.setAttribute('normal', new BufferAttribute(normals, 3))
  return geo
}

/** Reverse triangle winding (indexed or non-indexed) and negate normals (the original's `M1`). */
export function flipWinding(geo: BufferGeometry): BufferGeometry {
  if (geo.index) {
    const idx = geo.index.array as number[]
    for (let i = 0; i < idx.length; i += 3) {
      const tmp = idx[i + 1]
      idx[i + 1] = idx[i + 2]
      idx[i + 2] = tmp
    }
  } else {
    for (const name of Object.keys(geo.attributes)) {
      const attr = geo.attributes[name]
      const size = attr.itemSize
      const arr = attr.array as number[]
      for (let i = 0; i < attr.count; i += 3) {
        for (let k = 0; k < size; k++) {
          const tmp = arr[(i + 1) * size + k]
          arr[(i + 1) * size + k] = arr[(i + 2) * size + k]
          arr[(i + 2) * size + k] = tmp
        }
      }
    }
  }
  const normal = geo.attributes.normal
  if (normal) {
    const arr = normal.array as Float32Array
    for (let i = 0; i < arr.length; i++) arr[i] = -arr[i]
  }
  return geo
}

/** Delete a geometry group's index range and shift later groups down (the original's `ev`). */
export function removeGeometryGroup(geo: BufferGeometry, groupIndex: number): BufferGeometry {
  const group = geo.groups[groupIndex]
  if (!group || !geo.index) return geo
  const idx = Array.from(geo.index.array as ArrayLike<number>)
  idx.splice(group.start, group.count)
  geo.setIndex(idx)
  for (const g of geo.groups) {
    if (g.start > group.start) g.start -= group.count
  }
  group.count = 0
  return geo
}

/** Scratch quaternion used to align `cylinderBetween`. */
const cylinderQuat = new Quaternion()
/** World up axis used as the cylinder reference direction. */
const Y_AXIS = new Vector3(0, 1, 0)
/** Scratch direction vector used by `cylinderBetween`. */
const axisScratch = new Vector3()
/** Scratch transform matrix used by `cylinderBetween`. */
const cylinderMatrix = new Matrix4()

/** Cylinder/frustum spanning two world-space points (the original's `vn`). */
export function cylinderBetween(
  a: [number, number, number],
  b: [number, number, number],
  radiusTop = 0.02,
  segments = 6,
  caps = false,
  radiusBottom = radiusTop
): BufferGeometry {
  axisScratch.set(b[0] - a[0], b[1] - a[1], b[2] - a[2])
  const length = axisScratch.length()
  axisScratch.normalize()
  const geo = cylinderGeometry(radiusBottom, radiusTop, length, segments, !caps)
  cylinderQuat.setFromUnitVectors(Y_AXIS, axisScratch)
  cylinderMatrix.compose(
    new Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2),
    cylinderQuat,
    new Vector3(1, 1, 1)
  )
  geo.applyMatrix4(cylinderMatrix)
  return geo
}

/** Extrude a 2D polygon along Z with smooth side normals and optional caps (the original's `Mo`). */
export function extrudePolygon(
  polygon: Array<[number, number]>,
  depth: number,
  { soft = 0.6, caps = true }: { soft?: number; caps?: boolean } = {}
): BufferGeometry {
  const count = polygon.length
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const half = depth / 2
  const edgeNormals: Array<[number, number]> = []
  let perimeter = 0
  const dist: number[] = [0]
  for (let i = 0; i < count; i++) {
    const a = polygon[i]
    const b = polygon[(i + 1) % count]
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const len = Math.hypot(dx, dy) || 1
    edgeNormals.push([dy / len, -dx / len])
    perimeter += len
    dist.push(perimeter)
  }
  // Shared corner normal when adjacent edges are nearly parallel (`soft`
  // threshold on the cosine), otherwise fall back to the edge normal.
  const cornerNormal = (i: number, j: number): [number, number] => {
    const a = edgeNormals[i]
    const b = edgeNormals[(j + count) % count]
    if (a[0] * b[0] + a[1] * b[1] > Math.cos(soft)) {
      const x = a[0] + b[0]
      const y = a[1] + b[1]
      const len = Math.hypot(x, y) || 1
      return [x / len, y / len]
    }
    return a
  }
  for (let i = 0; i < count; i++) {
    const a = polygon[i]
    const b = polygon[(i + 1) % count]
    const na = cornerNormal(i, i - 1)
    const nb = cornerNormal(i, i + 1)
    const base = positions.length / 3
    positions.push(
      a[0], a[1], half,
      a[0], a[1], -half,
      b[0], b[1], -half,
      b[0], b[1], half
    )
    normals.push(
      na[0], na[1], 0,
      na[0], na[1], 0,
      nb[0], nb[1], 0,
      nb[0], nb[1], 0
    )
    uvs.push(dist[i], half, dist[i], -half, dist[i + 1], -half, dist[i + 1], half)
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  // Cap faces: front (+Z) keeps triangulation winding, back (-Z) is reversed.
  if (caps) {
    const tris = ShapeUtils.triangulateShape(
      polygon.map((p) => new Vector2(p[0], p[1])),
      []
    )
    for (const side of [1, -1]) {
      const base = positions.length / 3
      for (const p of polygon) {
        positions.push(p[0], p[1], side * half)
        normals.push(0, 0, side)
        uvs.push(p[0], p[1])
      }
      for (const tri of tris) {
        if (side > 0) indices.push(base + tri[0], base + tri[1], base + tri[2])
        else indices.push(base + tri[0], base + tri[2], base + tri[1])
      }
    }
  }
  return geometryFromArrays(positions, normals, uvs, indices)
}

/** Flat ribbon strip along a 3D polyline, optionally mirrored for double-sidedness (the original's `vr`). */
export function ribbonGeometry(
  points: Array<[number, number, number]>,
  halfWidth: [number, number, number],
  doubleSided = true
): BufferGeometry {
  const count = points.length
  const positions: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  let dist = 0
  const width = Math.hypot(halfWidth[0], halfWidth[1], halfWidth[2]) * 2
  for (let i = 0; i < count; i++) {
    if (i) {
      dist += Math.hypot(
        points[i][0] - points[i - 1][0],
        points[i][1] - points[i - 1][1],
        points[i][2] - points[i - 1][2]
      )
    }
    positions.push(
      points[i][0] - halfWidth[0], points[i][1] - halfWidth[1], points[i][2] - halfWidth[2],
      points[i][0] + halfWidth[0], points[i][1] + halfWidth[1], points[i][2] + halfWidth[2]
    )
    uvs.push(dist, 0, dist, width)
  }
  for (let i = 0; i < count - 1; i++) {
    const d = i * 2
    indices.push(d, d + 1, d + 3, d, d + 3, d + 2)
  }
  const geo = geometryFromArrays(positions, null, uvs, indices)
  if (!doubleSided) return geo
  const back = geo.clone()
  flipWinding(back)
  return mergeGeometryParts([geo, back])
}

/** Create a centered XY plane geometry of the given size in world units (the original's `_f`). */
export function createPlane(width: number, height: number): BufferGeometry {
  return new PlaneGeometry(width, height)
}

/** Backward-curved strip segment used to wrap decals around a cylinder (the original's `UA`). */
export function curvedDecalStrip(radius: number, width: number, height: number, segments = 4): BufferGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let i = 0; i <= segments; i++) {
    const angle = ((i / segments - 0.5) * width) / radius
    const sin = Math.sin(angle)
    const cos = Math.cos(angle)
    positions.push(radius * sin, -height / 2, radius * cos, radius * sin, height / 2, radius * cos)
    normals.push(sin, 0, cos, sin, 0, cos)
    uvs.push(i / segments, 0, i / segments, 1)
  }
  for (let i = 0; i < segments; i++) {
    const c = i * 2
    indices.push(c, c + 2, c + 3, c, c + 3, c + 1)
  }
  return geometryFromArrays(positions, normals, uvs, indices)
}

/** Torus whose UVs are scaled by arc length/major circumference instead of 0..1 tiles (the original's `ja`). */
export function torusWithWorldUv(
  radius: number,
  tube: number,
  radialSegments = 6,
  tubularSegments = 12,
  arc = PI * 2
): BufferGeometry {
  const geo = new TorusGeometry(radius, tube, radialSegments, tubularSegments, arc)
  const uv = geo.attributes.uv
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * arc * radius, uv.getY(i) * 2 * PI * tube)
  }
  return geo
}

/** Sphere whose UVs are scaled by physical circumference/meridian length in metres (the original's `Y3`). */
export function sphereWithWorldUv(radius: number, widthSegments = 8, heightSegments = 6): BufferGeometry {
  const geo = new SphereGeometry(radius, widthSegments, heightSegments)
  const uv = geo.attributes.uv
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * 2 * PI * radius, uv.getY(i) * PI * radius)
  }
  return geo
}

/** Multiply (or lazily create) the per-vertex colour attribute from a scalar, RGB array or position callback (the original's `NA`). */
export function applyVertexColor(
  geo: BufferGeometry,
  color: number | number[] | ((x: number, y: number, z: number) => number | number[])
): BufferGeometry {
  const count = geo.attributes.position.count
  let attr = geo.attributes.color
  if (!attr) {
    attr = new BufferAttribute(new Float32Array(count * 3).fill(1), 3)
    geo.setAttribute('color', attr)
  }
  if (color === 1 || color == null) return geo
  const array = attr.array as Float32Array
  if (typeof color === 'function') {
    const position = geo.attributes.position
    for (let i = 0; i < count; i++) {
      const c = color(position.getX(i), position.getY(i), position.getZ(i))
      if (typeof c === 'number') {
        array[i * 3] *= c
        array[i * 3 + 1] *= c
        array[i * 3 + 2] *= c
      } else {
        array[i * 3] *= c[0]
        array[i * 3 + 1] *= c[1]
        array[i * 3 + 2] *= c[2]
      }
    }
    return geo
  }
  const r = typeof color === 'number' ? color : color[0]
  const g = typeof color === 'number' ? color : color[1]
  const b = typeof color === 'number' ? color : color[2]
  for (let i = 0; i < count; i++) {
    array[i * 3] *= r
    array[i * 3 + 1] *= g
    array[i * 3 + 2] *= b
  }
  return geo
}

/** Paint colour name → [catalog material name, tint multiplier]. */
const PAINT_MATERIALS: Record<string, [string, number | number[]]> = {
  red: ['paint_red', 1],
  blue: ['paint_blue', 1],
  green: ['paint_green', 1],
  yellow: ['paint_yellow', 1],
  orange: ['paint_orange', 1],
  white: ['paint_white', 1],
  grey: ['paint_grey', 1],
  teal: ['paint_teal', 1],
  rust: ['steel_rust', 1],
  black: ['paint_grey', [0.2, 0.2, 0.22]],
  olive: ['paint_green', [0.75, 0.8, 0.45]],
}

/** Resolve a paint colour name to its catalog material name and tint multiplier (the original's `Ja`). */
export function paintMaterial(color: string | undefined, fallback = 'blue'): [string, number | number[]] {
  return PAINT_MATERIALS[color || ''] || PAINT_MATERIALS[fallback]
}

/** Scratch quaternion used by `composeTransform`. */
const composeQuat = new Quaternion()
/** Scratch Euler rotation used by `composeTransform`. */
const composeEuler = new Euler()
/** Scratch translation vector used by `composeTransform`. */
const composePosition = new Vector3()
/** Scratch scale vector used by `composeTransform`. */
const composeScale = new Vector3()

/**
 * Build a transform matrix from `{ p, r, s }` (the original's `BA`):
 * `p` = position `[x, y, z]` in metres, `r` = XYZ Euler rotation in radians,
 * `s` = uniform scale or `[sx, sy, sz]`.
 */
export function composeTransform({
  p = [0, 0, 0],
  r = [0, 0, 0],
  s = 1,
}: {
  p?: number[]
  r?: number[]
  s?: number | number[]
} = {}): Matrix4 {
  composeEuler.set(r[0], r[1], r[2])
  composeQuat.setFromEuler(composeEuler)
  composePosition.set(p[0], p[1], p[2])
  if (typeof s === 'number') composeScale.set(s, s, s)
  else composeScale.set(s[0], s[1], s[2])
  return new Matrix4().compose(composePosition, composeQuat, composeScale)
}

/** Geometries accumulated for one material/raw/cast bucket inside `DetailBuilder`. */
interface MaterialBucket {
  mat: PropMaterial
  geos: BufferGeometry[]
  raw: boolean
  cast: boolean
}

/**
 * Accumulates detail-grade prop geometry per material.
 *
 * Tracks a transform stack, per-material buckets, decal placements and a
 * seeded RNG, then merges buckets into a `PropResult` with procedural grime
 * shading (the original's `Kn`).
 */
export class DetailBuilder {
  context: { mats: MatsContext }
  name: string
  seed: number
  rng: Random
  buckets = new Map<string, MaterialBucket>()
  stack: Matrix4[] = [new Matrix4()]
  decals: PropDecal[] = []

  constructor(context: { mats: MatsContext }, name: string, seed = 1) {
    this.context = context
    this.name = name
    this.seed = Math.abs(seed | 0)
    this.rng = createRandom((this.seed + 1) * 7919 + name.length * 131)
  }

  /** Push a local transform (position/Euler/scale) onto the transform stack. */
  push(t: { p?: number[]; r?: number[]; s?: number | number[] }): this {
    const top = this.stack[this.stack.length - 1]
    this.stack.push(top.clone().multiply(composeTransform(t)))
    return this
  }

  /** Pop the top transform from the stack. */
  pop(): this {
    this.stack.pop()
    return this
  }

  /** Resolve a catalog material with vertex-colour support enabled. */
  mat(name: string, opts?: MaterialOverride): PropMaterial {
    return this.context.mats.get(name, { vertexColors: true, ...(opts || {}) })
  }

  /**
   * Add a geometry to the builder under `material`: applies the optional
   * one-off transform and current stack matrix, multiplies vertex colours by
   * `colorMul`, and buckets the geometry per material/cast flag.
   */
  add(
    material: PropMaterial,
    geo: BufferGeometry,
    transform?: { p?: number[]; r?: number[]; s?: number | number[] } | null,
    colorMul: number | number[] | ((x: number, y: number, z: number) => number | number[]) = 1,
    { raw = false, cast = true }: { raw?: boolean; cast?: boolean } = {}
  ): this {
    if (transform) transformGeometry(geo, transform)
    geo.applyMatrix4(this.stack[this.stack.length - 1])
    if (!raw) applyVertexColor(geo, colorMul)
    const key = (typeof material === 'string' ? material : material.name) + (cast ? 'c' : 'n')
    let bucket = this.buckets.get(key)
    if (!bucket) {
      bucket = { mat: material, geos: [], raw, cast }
      this.buckets.set(key, bucket)
    }
    bucket.geos.push(geo)
    return this
  }

  private recordDecal(
    texture: DecalRef['texture'],
    width: number,
    height: number,
    transform?: { p?: number[]; r?: number[]; s?: number | number[] } | null,
    localOffset?: [number, number, number]
  ): void {
    const matrix = this.stack[this.stack.length - 1].clone().multiply(composeTransform(transform || {}))
    if (localOffset) {
      const offset = new Matrix4().setPosition(localOffset[0], localOffset[1], localOffset[2])
      matrix.multiply(offset)
    }
    const { x, y, z, rx, ry, rz } = decomposeMatrix(matrix)
    this.decals.push({
      texture,
      x,
      y,
      z,
      rotationX: rx,
      rotationY: ry,
      rotationZ: rz,
      width,
      height,
    })
  }

  /** Record a decal placement (width in metres, height derived from aspect unless given). */
  decal(
    decal: DecalRef,
    width: number,
    transform?: { p?: number[]; r?: number[]; s?: number | number[] } | null,
    height?: number
  ): this {
    const h = height || width / (decal.aspect || 1)
    this.recordDecal(decal.texture, width, h, transform)
    return this
  }

  /** Record a text label decal placement, fitting width to the label aspect. */
  label(
    text: string,
    opts: Record<string, unknown>,
    width: number,
    height: number,
    transform?: { p?: number[]; r?: number[]; s?: number | number[] } | null
  ): this {
    const ref = this.context.mats.label(text, opts)
    const w = Math.min(width, height * (ref.aspect || 1))
    this.recordDecal(ref.texture, w, w / (ref.aspect || 1), transform)
    return this
  }

  /** Record a decal wrapped tangentially on a cylinder of `radius` (offset to +Z). */
  cylindricalDecal(
    decal: DecalRef,
    radius: number,
    width: number,
    transform?: { p?: number[]; r?: number[]; s?: number | number[] } | null,
    height?: number
  ): this {
    const h = height || width / (decal.aspect || 1)
    // Flat quad tangent to the cylinder at its front (local +Z).
    this.recordDecal(decal.texture, width, h, transform, [0, 0, radius + 0.004])
    return this
  }

  /**
   * Merge all buckets, apply grime/splash shading to colored vertex data and
   * return the resulting `PropResult` (defaults to `PROP_SIZES` footprint).
   */
  finish({
    size,
    colliders,
    grime = 1,
    surface,
  }: { size?: [number, number, number]; colliders?: PropCollider[]; grime?: number; surface?: string } = {}): PropResult {
    const parts: PropPart[] = []
    const seedOffset = this.seed * 3.71
    for (const bucket of this.buckets.values()) {
      const merged = mergeGeometryParts(bucket.geos)
      // Grime shading: macro/fine noise plus darker, browner ground splash below ~0.2 m.
      if (!bucket.raw && grime > 0 && merged.attributes.color) {
        const position = merged.attributes.position
        const normal = merged.attributes.normal
        const colors = merged.attributes.color.array as Float32Array
        for (let i = 0; i < position.count; i++) {
          const px = position.getX(i)
          const py = position.getY(i)
          const pz = position.getZ(i)
          const ny = normal.getY(i)
          const macro = valueNoise3D(px * 1.9 + seedOffset, py * 1.9, pz * 1.9 + 5.3)
          const fine = valueNoise3D(px * 9 + 2.1, py * 9 + seedOffset, pz * 9)
          let shade =
            (0.82 + 0.18 * macro) *
            (0.92 + 0.08 * fine) *
            (0.76 + 0.24 * clamp(ny * 0.6 + 0.62, 0, 1))
          const ground = clamp(1 - py / 0.2, 0, 1)
          shade *= 1 - 0.42 * ground * ground * (0.55 + 0.45 * fine)
          shade = 1 + (shade - 1) * grime
          colors[i * 3] *= shade
          colors[i * 3 + 1] *= shade * (1 - 0.05 * ground * grime)
          colors[i * 3 + 2] *= shade * (1 - 0.12 * ground * grime)
        }
      }
      parts.push({ material: bucket.mat, geometry: toMeshGeometry(merged) as SurfaceGeometry })
    }
    const def = PROP_SIZES[this.name] || [1, 1, 1, '', 'metal']
    const footprint: [number, number, number] = size || [def[0], def[1], def[2]]
    return {
      parts,
      decals: this.decals,
      size: footprint,
      colliders: colliders || [
        {
          min: [-footprint[0] / 2, 0, -footprint[2] / 2],
          max: [footprint[0] / 2, footprint[1], footprint[2] / 2],
          surface: surface || def[4],
        },
      ],
    }
  }
}

/** Memoization map for `memoizedProp`. */
const propCache = new Map<string, unknown>()

/** Deep-copy a `SurfaceGeometry` so cached results can be mutated safely. */
function cloneMeshGeometry(geo: SurfaceGeometry): SurfaceGeometry {
  return {
    vertices: new Float32Array(geo.vertices),
    normals: geo.normals ? new Float32Array(geo.normals) : undefined,
    uv: geo.uv ? new Float32Array(geo.uv) : undefined,
    vertexColors: geo.vertexColors ? new Float32Array(geo.vertexColors) : undefined,
    indices: geo.indices ? geo.indices.slice() : undefined,
  }
}

/** Deep-clone either a `BufferGeometry` or a `PropResult` before returning from cache. */
function cloneCached<T>(value: T): T {
  if (value instanceof BufferGeometry) return value.clone() as T
  const result = value as unknown as PropResult
  if (result && Array.isArray(result.parts)) {
    return {
      ...result,
      parts: result.parts.map((part) => ({
        material: part.material,
        geometry: cloneMeshGeometry(part.geometry),
      })),
      colliders: result.colliders.map((c) => ({
        ...c,
        min: c.min.slice() as [number, number, number],
        max: c.max.slice() as [number, number, number],
      })),
      decals: result.decals ? result.decals.map((d) => ({ ...d })) : undefined,
      size: result.size.slice() as [number, number, number],
    } as T
  }
  return value
}

/** Cache a prop build by string key and return a defensive clone so callers can mutate geometry safely (the original's `wf`). */
export function memoizedProp<T extends BufferGeometry | PropResult>(key: string, build: () => T): T {
  let cached = propCache.get(key) as T | undefined
  if (!cached) {
    cached = build()
    propCache.set(key, cached)
  }
  return cloneCached(cached)
}

/** Hermite smoothstep: 0 at `a`, 1 at `b`, evaluated at `t` with smooth 0..1 interpolation (clamped outside `[a, b]`). */
export const smoothstep = (a: number, b: number, t: number): number => {
  const n = clamp((t - a) / (b - a), 0, 1)
  return n * n * (3 - 2 * n)
}

/** Centered XY plane whose UVs are the local vertex position plus an (u, v) offset — used for continuous world-scale UVs across adjacent quads. */
export function offsetUvPlane(width: number, height: number, offsetX = 0, offsetY = 0): BufferGeometry {
  const geo = new PlaneGeometry(width, height)
  const uv = geo.attributes.uv
  const position = geo.attributes.position
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, position.getX(i) + offsetX, position.getY(i) + offsetY)
  }
  return geo
}

/** Euler rotations (radians) that orient a decal/quad toward each cardinal face: +Z, -Z, +X, -X. */
export const CARDINAL_ROTATIONS = {
  pz: [0, 0, 0],
  nz: [0, PI, 0],
  px: [0, HALF_PI, 0],
  nx: [0, -HALF_PI, 0],
}

/** Lathe profile of a 200-litre drum in metres (`[radius, height]`): bottom rim, two rolling hoops and top lip; `open` leaves the lid off. */
export function barrelProfile(open: boolean): Array<[number, number]> {
  const profile: Array<[number, number]> = [
    [0, 0.016],
    [0.262, 0.016],
    [0.262, 0.016],
    [0.268, 0.002],
    [0.288, 0],
    [0.295, 0.008],
    [0.295, 0.022],
    [0.284, 0.034],
  ]
  for (const n of [0.305, 0.595]) {
    profile.push(
      [0.283, n - 0.03],
      [0.291, n - 0.018],
      [0.297, n],
      [0.291, n + 0.018],
      [0.283, n + 0.03]
    )
  }
  profile.push([0.284, 0.866], [0.295, 0.878], [0.295, 0.892], [0.288, 0.9], [0.268, 0.898])
  if (open) {
    profile.push([0.268, 0.898], [0.272, 0.888], [0.272, 0.03], [0.272, 0.03], [0, 0.03])
  } else {
    profile.push([0.262, 0.884], [0.262, 0.884], [0, 0.884])
  }
  return profile
}

/** Options for the barrel builder: paint colour name, `lying` on its side, `open` lid. */
export interface BarrelOptions {
  color?: string
  lying?: boolean
  open?: boolean
}

/**
 * Build a painted 200-litre barrel prop: lathed drum with dents, rolling-hoop
 * seams, lid/bung caps, hazard and UN labels, optionally lying on its side.
 * `seed` selects the deterministic dent/label variant (the original's `HA`).
 */
export function buildBarrel(ctx: { mats: MatsContext }, opts: BarrelOptions, seed: number): PropResult {
  const b = new DetailBuilder(ctx, 'barrel', seed)
  const rng = b.rng
  const segments = 22
  const [material, tint] = paintMaterial(opts.color, 'blue')
  if (opts.lying) {
    b.push({ p: [-0.45, 0.297, 0], r: [0, 0, -HALF_PI] })
  }
  // Random soft dents: radial scaling inside cosine falloff circles.
  const geo = latheFromProfile(barrelProfile(!!opts.open), segments)
  const dents: Array<[number, number, number, number]> = []
  for (let i = 0; i < 2 + (seed % 2); i++) {
    dents.push([
      rng() * PI * 2,
      rng.range(0.12, 0.78),
      rng.range(0.07, 0.13),
      rng.range(0.006, 0.014),
    ])
  }
  mapPositions(geo, (v) => {
    const radius = Math.hypot(v.x, v.z)
    if (radius < 0.27) return
    const angle = Math.atan2(v.z, v.x)
    for (const dent of dents) {
      let delta = Math.abs(angle - dent[0]) % (PI * 2)
      if (delta > PI) delta = PI * 2 - delta
      const dist = Math.hypot(delta * 0.285, v.y - dent[1])
      if (dist < dent[2]) {
        const m = 1 - (dent[3] * (0.5 + 0.5 * Math.cos((PI * dist) / dent[2]))) / radius
        v.x *= m
        v.z *= m
      }
    }
  })
  geo.computeVertexNormals()
  const normal = geo.attributes.normal
  const rows = geo.attributes.position.count / (segments + 1)
  for (let i = 0; i < rows; i++) {
    const a = i * (segments + 1)
    const c = a + segments
    const nx = normal.getX(a) + normal.getX(c)
    const ny = normal.getY(a) + normal.getY(c)
    const nz = normal.getZ(a) + normal.getZ(c)
    const len = Math.hypot(nx, ny, nz) || 1
    normal.setXYZ(a, nx / len, ny / len, nz / len)
    normal.setXYZ(c, nx / len, ny / len, nz / len)
  }
  void tint
  b.add(material, geo, null, 1)
  if (!opts.open) {
    b.add('steel_galv', cylinderGeometry(0.036, 0.038, 0.016, 8), { p: [0.17, 0.891, 0.02] }, 0.8)
    b.add('steel_galv', cylinderGeometry(0.017, 0.018, 0.014, 8), { p: [-0.16, 0.89, -0.08] }, 0.8)
  }
  const rust = opts.color === 'rust'
  if (!rust && seed % 3 !== 2) {
    b.cylindricalDecal(ctx.mats.decal('hazard_flammable'), 0.2855, 0.15, {
      p: [0, 0.455, 0],
      r: [0, 0.9 + seed, 0],
    })
  }
  if (seed % 2 === 0) {
    b.cylindricalDecal(
      ctx.mats.label('UN 1202', {
        color: rust || opts.color === 'white' || opts.color === 'yellow' ? 'black' : 'white',
        font: 'stencil',
        distress: 0.5,
      }),
      0.2855,
      0.2,
      {
        p: [0, 0.74, 0],
        r: [0, 2.6 + seed, 0],
      }
    )
  }
  if (opts.lying) b.pop()
  return b.finish(opts.lying ? { size: [0.9, 0.6, 0.6] } : {})
}
