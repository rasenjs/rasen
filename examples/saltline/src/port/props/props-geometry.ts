/**
 * Shared primitives for the basic prop builders and the container catalog.
 *
 * Provides seeded random numbers, 2D value noise, smoothstep/vector helpers,
 * lofted and corrugated surfaces, rounded shapes, UV plane/lathe/sphere
 * helpers, transform utilities, the `BasicBuilder` accumulator (geometry per
 * material with transform stack and decals) and container metadata/constants.
 * Ported onto the local geometry kernel (`./geometry`) from the original's
 * `src/world/props/geometry.js`.
 */

import type { MeshGeometry } from '../../tools/geometry.ts'
import {
  BufferAttribute,
  BufferGeometry,
  Euler,
  LatheGeometry,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector2,
  Vector3,
  boxGeometry,
  colorGeometry,
  cylinderGeometry,
  decomposeMatrix,
  mergeGeometryParts,
  p3,
  toMeshGeometry,
  tubeGeometry,
} from './geometry.ts'
import type { DecalRef, MaterialOverride, MatsContext } from './context.ts'
import type { PropCollider, PropDecal, PropMaterial, PropPart, PropResult } from './types'

/** Deterministic PRNG (mulberry32-style) returning values in `[0, 1)` from an integer seed (the original's `$a`). */
export function createSeededRandom(seed: number): () => number {
  let state = ((seed | 0) * 2654435761) | 0
  return () => {
    state = (state + 1831565813) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Low-cost deterministic hash of two coordinates into `[0, 1)` used as the lattice value for `valueNoise2D`. */
function hash2D(x: number, y: number): number {
  const t = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return t - Math.floor(t)
}

/** Smooth 2D value noise in `[0, 1]` (bilinear interpolation of `hash2D` with smoothstep weights; the original's `ri`). */
export function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const u = fx * fx * (3 - 2 * fx)
  const v = fy * fy * (3 - 2 * fy)
  const a = hash2D(ix, iy)
  const b = hash2D(ix + 1, iy)
  const c = hash2D(ix, iy + 1)
  const d = hash2D(ix + 1, iy + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/** Clamp a scalar into `[0, 1]`. */
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v))

/** Hermite smoothstep from 0 at `a` to 1 at `b`, clamped outside the interval (the original's `mn`). */
export const smoothstep = (a: number, b: number, t: number): number => {
  const n = clamp01((t - a) / (b - a))
  return n * n * (3 - 2 * n)
}

/** Linearly interpolate two 3-component vectors at `t` (the original's `Ir`). */
export const lerpVec3 = (
  a: readonly number[],
  b: readonly number[],
  t: number
): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]

/** Flip triangles (and their UVs) whose winding points the wrong way relative to a reference centre (the original's `m3`). */
function fixWinding(
  positions: number[],
  uvs: number[],
  start: number,
  end: number,
  center: number[],
  inward: boolean
): void {
  let sum = 0
  for (let i = start; i < end; i += 9) {
    const ax = positions[i + 3] - positions[i]
    const ay = positions[i + 4] - positions[i + 1]
    const az = positions[i + 5] - positions[i + 2]
    const bx = positions[i + 6] - positions[i]
    const by = positions[i + 7] - positions[i + 1]
    const bz = positions[i + 8] - positions[i + 2]
    const nx = ay * bz - az * by
    const ny = az * bx - ax * bz
    const nz = ax * by - ay * bx
    sum +=
      nx * ((positions[i] + positions[i + 3] + positions[i + 6]) / 3 - center[0]) +
      ny * ((positions[i + 1] + positions[i + 4] + positions[i + 7]) / 3 - center[1]) +
      nz * ((positions[i + 2] + positions[i + 5] + positions[i + 8]) / 3 - center[2])
  }
  if (sum < 0 !== !!inward) {
    for (let i = start; i < end; i += 9) {
      for (let k = 0; k < 3; k++) {
        const tmp = positions[i + 3 + k]
        positions[i + 3 + k] = positions[i + 6 + k]
        positions[i + 6 + k] = tmp
      }
      const uvBase = (i / 3) * 2
      for (let k = 0; k < 2; k++) {
        const tmp = uvs[uvBase + 2 + k]
        uvs[uvBase + 2 + k] = uvs[uvBase + 4 + k]
        uvs[uvBase + 4 + k] = tmp
      }
    }
  }
}

/** Options for `loftGeometry`: close the profile, override the winding reference centre, flip inward, and cap closed profiles. */
export interface LoftOptions {
  closed?: boolean
  center?: number[] | null
  inward?: boolean
  caps?: boolean
}

/**
 * Loft a 2D `[u, v]` profile through `sections` (metres along the sweep).
 * `fn(u, v, section, sectionIndex)` returns the 3D position for each profile
 * point; the result is welded, optionally capped and winding-corrected (the
 * original's `la`).
 */
export function loftGeometry(
  profile: Array<[number, number]>,
  sections: number[],
  fn: (u: number, v: number, section: number, sectionIndex: number) => [number, number, number],
  { closed = false, center = null, inward = false, caps = false }: LoftOptions = {}
): BufferGeometry {
  const positions: number[] = []
  const uvs: number[] = []
  const count = profile.length
  const segments = closed ? count : count - 1
  const dist: number[] = [0]
  for (let i = 0; i < segments; i++) {
    const a = profile[i]
    const b = profile[(i + 1) % count]
    dist.push(dist[i] + Math.hypot(b[0] - a[0], b[1] - a[1]))
  }
  for (let s = 0; s < sections.length - 1; s++) {
    const x = sections[s]
    const y = sections[s + 1]
    for (let i = 0; i < segments; i++) {
      const a = profile[i]
      const b = profile[(i + 1) % count]
      const p0 = fn(a[0], a[1], x, s)
      const UNIT_SCALE = fn(b[0], b[1], x, s)
      const p2 = fn(b[0], b[1], y, s + 1)
      const p3 = fn(a[0], a[1], y, s + 1)
      positions.push(...p0, ...UNIT_SCALE, ...p2, ...p0, ...p2, ...p3)
      uvs.push(
        dist[i], x,
        dist[i + 1], x,
        dist[i + 1], y,
        dist[i], x,
        dist[i + 1], y,
        dist[i], y
      )
    }
  }
  const total = positions.length
  let cachedCenter: number[] | null = null
  const getCenter = (): number[] => {
    if (center) return center
    if (!cachedCenter) {
      cachedCenter = [0, 0, 0]
      for (let i = 0; i < total; i += 3) {
        cachedCenter[0] += positions[i]
        cachedCenter[1] += positions[i + 1]
        cachedCenter[2] += positions[i + 2]
      }
      const scale = 3 / total
      cachedCenter[0] *= scale
      cachedCenter[1] *= scale
      cachedCenter[2] *= scale
    }
    return cachedCenter
  }
  fixWinding(positions, uvs, 0, total, getCenter(), inward)
  if (caps && closed) {
    let cx = 0
    let cy = 0
    for (const p of profile) {
      cx += p[0]
      cy += p[1]
    }
    cx /= count
    cy /= count
    for (const sectionIndex of [0, sections.length - 1]) {
      const start = positions.length
      const section = sections[sectionIndex]
      const c = fn(cx, cy, section, sectionIndex)
      for (let i = 0; i < count; i++) {
        const a = profile[i]
        const b = profile[(i + 1) % count]
        positions.push(...c, ...fn(a[0], a[1], section, sectionIndex), ...fn(b[0], b[1], section, sectionIndex))
        uvs.push(cx, cy, a[0], a[1], b[0], b[1])
      }
      fixWinding(positions, uvs, start, positions.length, getCenter(), inward)
    }
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geo.computeVertexNormals()
  return geo
}

/** Height (metres ≤ 0) of the corrugated sheet profile at `offset` within `period`: 0 on the flat, `-depth` on the plateau, `slope`-wide linear ramps between (the original's internal profile evaluator). */
function corrugationDepthAt(offset: number, period: number, depth: number, flat: number, slope: number): number {
  let o = offset % period
  if (o < 0) o += period
  const run = period - flat - 2 * slope
  if (o <= flat) return 0
  if (o < flat + slope) return (-depth * (o - flat)) / slope
  if (o <= flat + slope + run) return -depth
  return -depth * (1 - (o - flat - slope - run) / slope)
}

/** Sample a corrugated sheet profile (flat + ramp + flat + ramp) between two extents, returning `[position, depth]` pairs (the original's `Uc`). */
export function sampleCorrugation(
  start: number,
  end: number,
  period: number,
  depth: number,
  flat: number,
  slope: number,
  origin = start
): Array<[number, number]> {
  const run = period - flat - 2 * slope
  const offsets = [0, flat, flat + slope, flat + slope + run]
  const samples: number[] = [start]
  const first = Math.floor((start - origin) / period) - 1
  const last = Math.ceil((end - origin) / period) + 1
  for (let i = first; i <= last; i++) {
    for (const offset of offsets) {
      const d = origin + i * period + offset
      if (d > start + 1e-4 && d < end - 1e-4) samples.push(d)
    }
  }
  samples.push(end)
  return samples.map((s) => [s, corrugationDepthAt(s - origin, period, depth, flat, slope)])
}

/** Triangle fan filling a rounded rectangle in the XY plane with normalized UVs (the original's `pr`). */
export function roundedRectFan(width: number, height: number, segments = 5): BufferGeometry {
  const points: Array<[number, number]> = []
  const radius = Math.min(width, height) / 2
  const ox = width / 2 - radius
  const oy = height / 2 - radius
  for (let corner = 0; corner < 4; corner++) {
    for (let i = 0; i <= segments; i++) {
      const angle = ((corner + i / segments) * Math.PI) / 2
      points.push([
        Math.cos(angle) * radius + (corner === 0 || corner === 3 ? ox : -ox),
        Math.sin(angle) * radius + (corner < 2 ? oy : -oy),
      ])
    }
  }
  const positions: number[] = []
  const uvs: number[] = []
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    positions.push(0, 0, 0, a[0], a[1], 0, b[0], b[1], 0)
    uvs.push(0.5, 0.5, a[0] / width + 0.5, a[1] / height + 0.5, b[0] / width + 0.5, b[1] / height + 0.5)
  }
  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
  geo.computeVertexNormals()
  return geo
}

/** Centered XY plane geometry with 0..1 UVs (the original's `cn`). */
export function planeGeometry(width: number, height: number): BufferGeometry {
  return new PlaneGeometry(width, height)
}

/** XY plane whose UVs are scaled to world metres (`0..width`, `0..height`) (the original's `Nc`). */
export function planeWithWorldUv(width: number, height: number): BufferGeometry {
  const geo = new PlaneGeometry(width, height)
  const uv = geo.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * width, uv.getY(i) * height)
  return geo
}

/** Convert a geometry to non-indexed and recompute flat normals. */
function nonIndexedWithNormals(geo: BufferGeometry): BufferGeometry {
  const out = geo.index ? geo.toNonIndexed() : geo
  out.computeVertexNormals()
  return out
}

/** Sphere geometry with configurable angular slices (the original's `mr`). */
export function sphereGeometry(
  radius: number,
  widthSegments = 10,
  heightSegments = 6,
  phiLength = Math.PI * 2,
  phiStart = 0,
  thetaLength = Math.PI
): BufferGeometry {
  return new SphereGeometry(radius, widthSegments, heightSegments, phiStart, phiLength, 0, thetaLength)
}

/** Lathe surface of revolution from `[radius, height]` profile points (the original's `g1`). */
export function latheFromPoints(points: Array<[number, number]>, segments = 16): BufferGeometry {
  return new LatheGeometry(
    points.map((p) => new Vector2(p[0], p[1])),
    segments
  )
}

/** Scratch Euler rotation used by `placeGeometry`/`transformMatrix`. */
const scratchEuler = new Euler()
/** Scratch quaternion used by `placeGeometry`/`transformMatrix`. */
const scratchQuat = new Quaternion()
/** Scratch transform matrix used by `placeGeometry`. */
const scratchMatrix = new Matrix4()
/** Scratch translation vector used by `placeGeometry`/`transformMatrix`. */
const scratchPosition = new Vector3()
/** Unit scale vector shared by transform helpers. */
const UNIT_SCALE = new Vector3(1, 1, 1)

/** Translate and optionally rotate a geometry in place, returning it for chaining (the original's `je`). */
export function placeGeometry(
  geo: BufferGeometry,
  x = 0,
  y = 0,
  z = 0,
  rot: number[] | null = null
): BufferGeometry {
  if (rot) {
    scratchEuler.set(rot[0], rot[1], rot[2])
    scratchQuat.setFromEuler(scratchEuler)
  } else {
    scratchQuat.identity()
  }
  scratchPosition.set(x, y, z)
  scratchMatrix.compose(scratchPosition, scratchQuat, UNIT_SCALE)
  geo.applyMatrix4(scratchMatrix)
  return geo
}

/** Compose a translation (and optional XYZ Euler rotation in radians) into a new matrix (the original's `_o`). */
export function transformMatrix(x = 0, y = 0, z = 0, rot: number[] | null = null): Matrix4 {
  if (rot) {
    scratchEuler.set(rot[0], rot[1], rot[2])
    scratchQuat.setFromEuler(scratchEuler)
  } else {
    scratchQuat.identity()
  }
  scratchPosition.set(x, y, z)
  return new Matrix4().compose(scratchPosition, scratchQuat, UNIT_SCALE)
}

/** Per-call options for a builder box: corner radius, rotation and vertex colour. */
export interface BoxOptions {
  r?: number
  rot?: number[]
  col?: number[] | ((x: number, y: number, z: number) => number[])
}

/** Per-call options for a builder cylinder: segments, open ends, flat shading, rotation, colour. */
export interface CylinderOptions {
  seg?: number
  open?: boolean
  flat?: boolean
  rot?: number[]
  col?: number[] | ((x: number, y: number, z: number) => number[])
}

/** Per-call options for a builder tube: radial segments, Catmull-Rom tension, vertex colour. */
export interface TubeOptions {
  seg?: number
  tension?: number
  col?: number[] | ((x: number, y: number, z: number) => number[])
}

/** Per-call options for a cylindrical bar between two points: end radius, segments, caps, colour. */
export interface BarOptions {
  r2?: number
  seg?: number
  caps?: boolean
  col?: number[] | ((x: number, y: number, z: number) => number[])
}

/** Per-call options for a rectangular beam between two points: bevel radius, twist, vertex colour. */
export interface BeamOptions {
  r?: number
  twist?: number
  col?: number[] | ((x: number, y: number, z: number) => number[])
}

/** Geometries accumulated for one material bucket inside `BasicBuilder`. */
interface MaterialBucket {
  mat: PropMaterial
  geos: BufferGeometry[]
  cast: boolean
}

/** Accumulates basic prop geometry per material, tracking a transform stack and decal placements (the original's `jn`). */
export class BasicBuilder {
  context: { mats: MatsContext }
  buckets = new Map<unknown, MaterialBucket>()
  stack: Matrix4[] = []
  matrix: Matrix4 | null = null
  defaultColors = new Map<unknown, unknown>()
  decals: PropDecal[] = []

  constructor(context: { mats: MatsContext }) {
    this.context = context
  }

  /** Resolve a catalog material (with optional override) through the builder context. */
  material(name: string, opts?: MaterialOverride): PropMaterial {
    return this.context.mats.get(name, opts)
  }

  /** Push a transform matrix onto the builder stack (left-multiplied onto the current matrix). */
  push(matrix: Matrix4): this {
    this.stack.push(this.matrix as Matrix4)
    this.matrix = this.matrix ? this.matrix.clone().multiply(matrix) : matrix.clone()
    return this
  }

  /** Pop the current transform matrix off the stack. */
  pop(): this {
    this.matrix = this.stack.pop() as Matrix4
    return this
  }

  /**
   * Apply the current transform and optional vertex colours, then bucket the
   * geometry under `material`.
   */
  add(
    material: PropMaterial,
    geo: BufferGeometry,
    col?: number[] | ((x: number, y: number, z: number) => number[]) | null,
    noCast = false
  ): BufferGeometry {
    if (this.matrix) geo.applyMatrix4(this.matrix)
    const key: unknown = typeof material === 'string' ? material : material
    if (key === '__decal__') return geo
    const color = col || (this.defaultColors.get(material) as number[] | ((x: number, y: number, z: number) => number[]) | undefined)
    if (color) colorGeometry(geo, color)
    let bucket = this.buckets.get(key)
    if (!bucket) {
      bucket = { mat: material, geos: [], cast: !noCast }
      this.buckets.set(key, bucket)
    }
    bucket.geos.push(geo)
    return geo
  }

  /** Add a beveled box centred at local `(x, y, z)` with optional rotation/colour. */
  box(
    material: PropMaterial,
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number,
    opts: BoxOptions = {}
  ): BufferGeometry {
    const geo =
      opts.r === 0
        ? boxGeometry(width, height, depth)
        : p3(width, height, depth, opts.r || Math.min(0.012, Math.min(width, height, depth) * 0.25))
    return this.add(material, placeGeometry(geo, x, y, z, opts.rot), opts.col)
  }

  /** Add a cylinder/frustum centred at local `(x, y, z)` (radii in metres). */
  cyl(
    material: PropMaterial,
    radiusTop: number,
    radiusBottom: number,
    height: number,
    x: number,
    y: number,
    z: number,
    opts: CylinderOptions = {}
  ): BufferGeometry {
    let geo = cylinderGeometry(radiusTop, radiusBottom, height, opts.seg || 12, !!opts.open)
    if (opts.flat) geo = nonIndexedWithNormals(geo)
    return this.add(material, placeGeometry(geo, x, y, z, opts.rot), opts.col)
  }

  /** Add a tube swept along a polyline of local points. */
  tube(
    material: PropMaterial,
    points: Array<[number, number, number]>,
    radius: number,
    opts: TubeOptions = {}
  ): BufferGeometry {
    return this.add(
      material,
      tubeGeometry(points, radius, opts.seg || 6, false, opts.tension === undefined ? 0.5 : opts.tension),
      opts.col
    )
  }

  /** Add a round bar spanning two local points `a` → `b`. */
  bar(
    material: PropMaterial,
    a: [number, number, number],
    b: [number, number, number],
    radius: number,
    opts: BarOptions = {}
  ): BufferGeometry {
    const dir = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    const length = dir.length()
    const geo = cylinderGeometry(
      opts.r2 === undefined ? radius : opts.r2,
      radius,
      length,
      opts.seg || 6,
      !opts.caps
    )
    const quat = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize())
    geo.applyMatrix4(
      new Matrix4().compose(
        new Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2),
        quat,
        UNIT_SCALE
      )
    )
    return this.add(material, geo, opts.col)
  }

  /** Add a rectangular beam spanning two local points `a` → `b`. */
  beam(
    material: PropMaterial,
    a: [number, number, number],
    b: [number, number, number],
    width: number,
    depth: number,
    opts: BeamOptions = {}
  ): BufferGeometry {
    const dir = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    const length = dir.length()
    const geo =
      opts.r === 0
        ? boxGeometry(width, length, depth)
        : p3(width, length, depth, opts.r || Math.min(width, depth) * 0.2)
    const quat = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), dir.normalize())
    if (opts.twist) {
      quat.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), opts.twist))
    }
    geo.applyMatrix4(
      new Matrix4().compose(
        new Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2),
        quat,
        UNIT_SCALE
      )
    )
    return this.add(material, geo, opts.col)
  }

  /** Record a decal placement at a local position/rotation (applies the push matrix). */
  recordDecal(
    texture: DecalRef['texture'],
    width: number,
    height: number,
    x: number,
    y: number,
    z: number,
    rot?: number[] | null
  ): void {
    const euler = new Euler(rot ? rot[0] : 0, rot ? rot[1] : 0, rot ? rot[2] : 0)
    const quat = new Quaternion().setFromEuler(euler)
    const local = new Matrix4().compose(new Vector3(x, y, z), quat, new Vector3(1, 1, 1))
    const matrix = this.matrix ? this.matrix.clone().multiply(local) : local
    const { x: px, y: py, z: pz, rx, ry, rz } = decomposeMatrix(matrix)
    this.decals.push({
      texture,
      x: px,
      y: py,
      z: pz,
      rotationX: rx,
      rotationY: ry,
      rotationZ: rz,
      width,
      height,
    })
  }

  decal(
    decal: DecalRef,
    height: number,
    x: number,
    y: number,
    z: number,
    rot?: number[] | null,
    width?: number
  ): BufferGeometry | null {
    const w = width || height * (decal.aspect || 1)
    this.recordDecal(decal.texture, w, height, x, y, z, rot)
    return null
  }

  /** Merge buckets into final `PropPart`s (one per material). */
  parts(): PropPart[] {
    const out: PropPart[] = []
    for (const bucket of this.buckets.values()) {
      const merged = mergeGeometryParts(bucket.geos)
      out.push({ material: bucket.mat, geometry: toMeshGeometry(merged) as MeshGeometry })
    }
    return out
  }

  /** Merge buckets and associate the recorded decals with the returned parts. */
  group(): PropPart[] {
    const parts = this.parts()
    decalMap.set(parts, this.decals)
    return parts
  }
}

/** Decals recorded by `BasicBuilder.group()` keyed by the returned part list. */
const decalMap = new WeakMap<PropPart[], PropDecal[]>()

/** Remap sentinel materials (e.g. `__body__`) to concrete paint materials while preserving recorded decals. */
export function remapPartMaterials(parts: PropPart[], matMap?: Map<string, PropMaterial>): PropPart[] {
  if (!matMap) return parts
  const out = parts.map((part) => {
    const key = typeof part.material === 'string' ? part.material : part.material.name
    const mapped = matMap.get(key)
    return mapped ? { material: mapped, geometry: part.geometry } : part
  })
  const decals = decalMap.get(parts)
  if (decals) decalMap.set(out, decals)
  return out
}

/** Return a copy of `part` with its vertices translated by `(x, y, z)` metres. */
export function translatePart(part: PropPart, x: number, y: number, z: number): PropPart {
  const g = part.geometry
  const vertices = new Float32Array(g.vertices)
  for (let i = 0; i < vertices.length; i += 3) {
    vertices[i] += x
    vertices[i + 1] += y
    vertices[i + 2] += z
  }
  return { material: part.material, geometry: { ...g, vertices } }
}

/** Assemble a `PropResult` from merged parts, footprint size, colliders and any decals recorded by `BasicBuilder.group()` (the original's `qi`). */
export function assemblePropResult(
  parts: PropPart[],
  _name: string,
  size: [number, number, number],
  colliders: PropCollider[]
): PropResult {
  return { parts, size, colliders, decals: decalMap.get(parts) || [] }
}

/** Create/reuse a canvas-drawn label decal reference through the materials context (the original's `Mi`). */
export function makeLabelRef(
  ctx: { mats: MatsContext },
  text: string,
  opts?: Record<string, unknown>
): DecalRef {
  return ctx.mats.label(text, opts)
}

/** Create/reuse a catalog decal reference through the materials context (the original's `Jn`). */
export function makeDecalRef(ctx: { mats: MatsContext }, name: string): DecalRef {
  return ctx.mats.decal(name)
}

/** Standard ISO shipping-container width in metres (8 ft). */
export const CONTAINER_WIDTH = 2.438

/** Container type codes and weight/capacity markings painted on container doors. */
export const CONTAINER_SPECS: Record<
  string,
  { type: string; gross: string; tare: string; net: string; cu: string; def: string }
> = {
  container20: {
    type: '22G1',
    gross: '30,480',
    tare: '2,230',
    net: '28,250',
    cu: '33.2',
    def: 'red',
  },
  container40: {
    type: '42G1',
    gross: '32,500',
    tare: '3,750',
    net: '28,750',
    cu: '67.7',
    def: 'blue',
  },
  container40hc: {
    type: '45G1',
    gross: '32,500',
    tare: '3,940',
    net: '28,560',
    cu: '76.3',
    def: 'green',
  },
}

/** Sample container identification markings for the door/roof labels. */
export const CONTAINER_NUMBERS = [
  'SLTU 482915 7',
  'HBMU 307144 2',
  'NRDU 665201 9',
  'OKTU 119873 4',
  'VSLU 850362 1',
  'TQLU 274590 6',
]

/** Shipping-line logo decal texture names. */
export const LOGO_TEXTURES = ['logo_a', 'logo_b', 'logo_c', 'logo_d']

/** Paint colour names accepted by `paintMaterial`. */
export const PAINT_COLORS = ['red', 'blue', 'green', 'yellow', 'orange', 'white', 'grey', 'teal']

/** Sentinel material key for the container body (remapped to `paint_*`). */
export const BODY_MATERIAL_KEY = '__body__'

/** Number of deterministic container layout variants (indices the seed modulo this). */
export const CONTAINER_VARIANT_COUNT = 6

/** Per-materials-cache of built container geometry keyed by type/variant/doors/wear. */
export const containerCache = new Map<unknown, Map<string, { parts: PropPart[]; colliders: PropCollider[] }>>()

/** Corner casting length along the container axis in metres. */
export const CORNER_CASTING_LENGTH = 0.178
/** Corner casting height in metres. */
export const CORNER_CASTING_HEIGHT = 0.118
/** Corner casting width across the container in metres. */
export const CORNER_CASTING_WIDTH = 0.162

/** Side-wall corrugation profile in metres: period, depth, flat and slope. */
export const SIDE_CORRUGATION = { P: 0.278, d: 0.036, fo: 0.072, sl: 0.068 }
/** Roof corrugation profile in metres: period, depth, flat and slope. */
export const ROOF_CORRUGATION = { P: 0.209, d: 0.02, fo: 0.09, sl: 0.03 }
/** End-wall corrugation profile in metres: period, depth, flat and slope. */
export const END_CORRUGATION = { P: 0.25, d: 0.042, fo: 0.07, sl: 0.06 }
