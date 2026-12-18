/**
 * Procedural geometry toolkit for the weapon rig.
 *
 * The original weapon builders use three.js BufferGeometry helpers
 * (ExtrudeGeometry, Lathe-like lofts, beveled boxes, tube sweeps). This module
 * re-implements the subset they need on top of the flat `MeshGeometry` arrays
 * the Rasen material pass consumes.
 */

import { beveledBoxGeometry } from '../tools/geometry.ts'
import { Mat4, Quat, Vec2, Vec3 } from './math.ts'

/** Flat triangle/vertex geometry arrays consumed by the weapon material pass. */
export interface Geo {
  vertices: Float32Array
  normals?: Float32Array
  uv?: Float32Array
  colors?: Float32Array
  indices?: number[]
}

/** Creates a `Geo` from raw attribute arrays (the original three.js BufferGeometry factory). */
export function createGeo(
  vertices: Float32Array,
  normals?: Float32Array,
  uv?: Float32Array,
  indices?: number[],
  colors?: Float32Array
): Geo {
  return { vertices, normals, uv, indices, colors }
}

/** Deterministic hash noise for a 3D point in [0, 1) (the original's `im`). */
const hashNoise = (x: number, y: number, z: number): number => {
  const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
  return n - Math.floor(n)
}

/** Normal filter for bevel faces (excludes axis-aligned faces; original `cC`). */
const isBevelNormal = (x: number, y: number, z: number): boolean =>
  Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) < 0.95

/** Normal filter for extrude side walls (original `b_`). */
const isSideWallNormal = (_x: number, _y: number, z: number): boolean => {
  const n = Math.abs(z)
  return n > 0.15 && n < 0.95
}

/**
 * The original's `sm`: per-vertex colour noise around the base colour, with an
 * optional bump term on selected normals. The weapon materials multiply their
 * base colour by these vertex colours.
 */
export function applyVertexColor(
  geo: Geo,
  color: readonly [number, number, number],
  bump = 0,
  filter: ((x: number, y: number, z: number) => boolean) | null = null
): Geo {
  if (!geo.normals) computeVertexNormals(geo)
  const count = geo.vertices.length / 3
  const colors = new Float32Array(count * 3)
  const n = geo.normals!
  for (let l = 0; l < count; l++) {
    const c = geo.vertices[l * 3]
    const u = geo.vertices[l * 3 + 1]
    const h = geo.vertices[l * 3 + 2]
    let f = 0.9 + 0.2 * hashNoise(Math.round(c * 70), Math.round(u * 70), Math.round(h * 70))
    if (bump > 0 && filter && filter(n[l * 3], n[l * 3 + 1], n[l * 3 + 2])) {
      const p = hashNoise(Math.round(c * 300), Math.round(u * 300), Math.round(h * 300))
      const d = Math.max(0, p - 0.84) / 0.16
      f *= 1 + bump * 1.6 * d * d
    }
    colors[l * 3] = color[0] * f
    colors[l * 3 + 1] = color[1] * f
    colors[l * 3 + 2] = color[2] * f
  }
  geo.colors = colors
  return geo
}

/** Deep-copies every attribute array of a `Geo`. */
export function cloneGeo(geo: Geo): Geo {
  return {
    vertices: new Float32Array(geo.vertices),
    normals: geo.normals ? new Float32Array(geo.normals) : undefined,
    uv: geo.uv ? new Float32Array(geo.uv) : undefined,
    colors: geo.colors ? new Float32Array(geo.colors) : undefined,
    indices: geo.indices ? [...geo.indices] : undefined,
  }
}

/** Computes per-vertex normals (area-weighted for indexed geometry, flat for non-indexed). */
export function computeVertexNormals(geo: Geo): Geo {
  const count = geo.vertices.length / 3
  const normals = new Float32Array(count * 3)
  if (geo.indices && geo.indices.length > 0) {
    const idx = geo.indices
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3
      const b = idx[i + 1] * 3
      const c = idx[i + 2] * 3
      const ax = geo.vertices[a], ay = geo.vertices[a + 1], az = geo.vertices[a + 2]
      const bx = geo.vertices[b], by = geo.vertices[b + 1], bz = geo.vertices[b + 2]
      const cx = geo.vertices[c], cy = geo.vertices[c + 1], cz = geo.vertices[c + 2]
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az
      const nx = e1y * e2z - e1z * e2y
      const ny = e1z * e2x - e1x * e2z
      const nz = e1x * e2y - e1y * e2x
      normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz
      normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz
      normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz
    }
    for (let i = 0; i < count; i++) {
      const x = normals[i * 3], y = normals[i * 3 + 1], z = normals[i * 3 + 2]
      const len = Math.hypot(x, y, z) || 1
      normals[i * 3] = x / len
      normals[i * 3 + 1] = y / len
      normals[i * 3 + 2] = z / len
    }
  } else {
    for (let i = 0; i < count; i += 3) {
      const a = i * 3, b = (i + 1) * 3, c = (i + 2) * 3
      const ax = geo.vertices[a], ay = geo.vertices[a + 1], az = geo.vertices[a + 2]
      const bx = geo.vertices[b], by = geo.vertices[b + 1], bz = geo.vertices[b + 2]
      const cx = geo.vertices[c], cy = geo.vertices[c + 1], cz = geo.vertices[c + 2]
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az
      let nx = e1y * e2z - e1z * e2y
      let ny = e1z * e2x - e1x * e2z
      let nz = e1x * e2y - e1y * e2x
      const len = Math.hypot(nx, ny, nz) || 1
      nx /= len; ny /= len; nz /= len
      normals[a] = nx; normals[a + 1] = ny; normals[a + 2] = nz
      normals[b] = nx; normals[b + 1] = ny; normals[b + 2] = nz
      normals[c] = nx; normals[c + 1] = ny; normals[c + 2] = nz
    }
  }
  geo.normals = normals
  return geo
}

/** Expands indexed geometry into a flat triangle list, preserving all attributes. */
export function toNonIndexed(geo: Geo): Geo {
  if (!geo.indices) return cloneGeo(geo)
  const idx = geo.indices
  const count = idx.length
  const vertices = new Float32Array(count * 3)
  const normals = geo.normals ? new Float32Array(count * 3) : undefined
  const uv = geo.uv ? new Float32Array(count * 2) : undefined
  const colors = geo.colors ? new Float32Array(count * 3) : undefined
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
    if (colors && geo.colors) {
      colors[i * 3] = geo.colors[s * 3]
      colors[i * 3 + 1] = geo.colors[s * 3 + 1]
      colors[i * 3 + 2] = geo.colors[s * 3 + 2]
    }
  }
  return { vertices, normals, uv, colors }
}

/** Concatenates multiple geometries into one, converting to non-indexed if the inputs mix indexed and plain. */
export function mergeGeos(geos: (Geo | null | undefined)[]): Geo {
  const list = geos.filter((g): g is Geo => !!g && g.vertices.length > 0)
  if (list.length === 0) return { vertices: new Float32Array(0) }
  const allIndexed = list.every((g) => !!g.indices)
  const noneIndexed = list.every((g) => !g.indices)
  const parts = allIndexed || noneIndexed ? list : list.map((g) => toNonIndexed(g))
  let vertexCount = 0
  let indexCount = 0
  for (const g of parts) {
    vertexCount += g.vertices.length / 3
    indexCount += g.indices ? g.indices.length : g.vertices.length / 3
  }
  const vertices = new Float32Array(vertexCount * 3)
  const normals = new Float32Array(vertexCount * 3)
  const uv = new Float32Array(vertexCount * 2)
  const hasColors = parts.some((g) => !!g.colors)
  const colors = hasColors ? new Float32Array(vertexCount * 3) : undefined
  const indices: number[] = []
  let vOffset = 0
  for (const g of parts) {
    const count = g.vertices.length / 3
    vertices.set(g.vertices, vOffset * 3)
    if (g.normals) normals.set(g.normals, vOffset * 3)
    if (g.uv) uv.set(g.uv, vOffset * 2)
    if (colors) {
      if (g.colors) colors.set(g.colors, vOffset * 3)
      else colors.fill(1, vOffset * 3, (vOffset + count) * 3)
    }
    if (g.indices) {
      for (const index of g.indices) indices.push(index + vOffset)
    } else {
      for (let i = 0; i < count; i++) indices.push(vOffset + i)
    }
    vOffset += count
  }
  return {
    vertices,
    normals,
    uv,
    colors,
    indices: allIndexed || noneIndexed ? indices : undefined,
  }
}

/** Transforms vertex positions and normals of a `Geo` by a 4x4 matrix (normals use the inverse transpose). */
export function applyMatrix4Geo(geo: Geo, matrix: Mat4): Geo {
  const e = matrix.elements
  const v = geo.vertices
  for (let i = 0; i < v.length; i += 3) {
    const x = v[i], y = v[i + 1], z = v[i + 2]
    v[i] = e[0] * x + e[4] * y + e[8] * z + e[12]
    v[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]
    v[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]
  }
  if (geo.normals) {
    const n = geo.normals
    // Inverse-transpose of the upper 3x3 for non-uniform scales.
    const a00 = e[0], a01 = e[4], a02 = e[8]
    const a10 = e[1], a11 = e[5], a12 = e[9]
    const a20 = e[2], a21 = e[6], a22 = e[10]
    const b01 = a22 * a11 - a12 * a21
    const b11 = -a22 * a10 + a12 * a20
    const b21 = a21 * a10 - a11 * a20
    let det = a00 * b01 + a01 * b11 + a02 * b21
    if (det === 0) det = 1
    const inv = 1 / det
    const n00 = b01 * inv
    const n01 = (a12 * a20 - a10 * a22) * inv
    const n02 = (a10 * a21 - a11 * a20) * inv
    const n10 = (a02 * a21 - a01 * a22) * inv
    const n11 = (a22 * a00 - a02 * a20) * inv
    const n12 = (a01 * a20 - a00 * a21) * inv
    const n20 = (a01 * a12 - a02 * a11) * inv
    const n21 = (a02 * a10 - a00 * a12) * inv
    const n22 = (a11 * a00 - a01 * a10) * inv
    for (let i = 0; i < n.length; i += 3) {
      const x = n[i], y = n[i + 1], z = n[i + 2]
      const tx = n00 * x + n01 * y + n02 * z
      const ty = n10 * x + n11 * y + n12 * z
      const tz = n20 * x + n21 * y + n22 * z
      const len = Math.hypot(tx, ty, tz) || 1
      n[i] = tx / len
      n[i + 1] = ty / len
      n[i + 2] = tz / len
    }
  }
  return geo
}

/** Translates a geometry in place by `(x, y, z)` (weapon-space metres). */
export function translateGeo(geo: Geo, x: number, y: number, z: number): Geo {
  const v = geo.vertices
  for (let i = 0; i < v.length; i += 3) {
    v[i] += x
    v[i + 1] += y
    v[i + 2] += z
  }
  return geo
}

/** Rotates a geometry in place around the X axis by `angle` radians. */
export function rotateXGeo(geo: Geo, angle: number): Geo {
  return applyMatrix4Geo(geo, new Mat4().makeRotationFromEuler(angle, 0, 0))
}

/** Rotates a geometry in place around the Y axis by `angle` radians. */
export function rotateYGeo(geo: Geo, angle: number): Geo {
  return applyMatrix4Geo(geo, new Mat4().makeRotationFromEuler(0, angle, 0))
}

/** Rotates a geometry in place around the Z axis by `angle` radians. */
export function rotateZGeo(geo: Geo, angle: number): Geo {
  return applyMatrix4Geo(geo, new Mat4().makeRotationFromEuler(0, 0, angle))
}

/** Rotates a geometry in place by XYZ Euler angles (radians). */
export function rotateEulerGeo(geo: Geo, x: number, y: number, z: number): Geo {
  return applyMatrix4Geo(geo, new Mat4().makeRotationFromEuler(x, y, z))
}

/** Scales vertex positions and inversely scales normals, renormalising them. */
export function scaleGeo(geo: Geo, sx: number, sy: number, sz: number): Geo {
  const v = geo.vertices
  for (let i = 0; i < v.length; i += 3) {
    v[i] *= sx
    v[i + 1] *= sy
    v[i + 2] *= sz
  }
  if (geo.normals) {
    const n = geo.normals
    for (let i = 0; i < n.length; i += 3) {
      n[i] /= sx
      n[i + 1] /= sy
      n[i + 2] /= sz
      const len = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1
      n[i] /= len
      n[i + 1] /= len
      n[i + 2] /= len
    }
  }
  return geo
}

/** World-space metre UVs projected from the dominant normal axis. */
export function applyWorldUV(geo: Geo): Geo {
  if (!geo.normals) computeVertexNormals(geo)
  const count = geo.vertices.length / 3
  const uv = new Float32Array(count * 2)
  const v = geo.vertices
  const n = geo.normals!
  for (let i = 0; i < count; i++) {
    const x = v[i * 3], y = v[i * 3 + 1], z = v[i * 3 + 2]
    const ax = Math.abs(n[i * 3]), ay = Math.abs(n[i * 3 + 1]), az = Math.abs(n[i * 3 + 2])
    if (ax >= ay && ax >= az) {
      uv[i * 2] = z
      uv[i * 2 + 1] = y
    } else if (ay >= ax && ay >= az) {
      uv[i * 2] = x
      uv[i * 2 + 1] = z
    } else {
      uv[i * 2] = x
      uv[i * 2 + 1] = y
    }
  }
  geo.uv = uv
  return geo
}

/** Flat triangle list for the material pass (no index buffer). */
export function triangulateGeo(geo: Geo): Geo {
  if (!geo.indices) return geo
  return toNonIndexed(geo)
}

// ---------------------------------------------------------------------------
// 2D triangulation (ear clipping with hole bridging)
// ---------------------------------------------------------------------------

interface P2 {
  x: number
  y: number
  id: number
}

function signedArea(pts: { x: number; y: number }[]): number {
  let a = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += pts[j].x * pts[i].y - pts[i].x * pts[j].y
  }
  return a * 0.5
}

function orient(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

function samePoint(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9
}

function pointInTriangle(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number }
): boolean {
  const d1 = orient(a, b, p)
  const d2 = orient(b, c, p)
  const d3 = orient(c, a, p)
  const hasNeg = d1 < -1e-12 || d2 < -1e-12 || d3 < -1e-12
  const hasPos = d1 > 1e-12 || d2 > 1e-12 || d3 > 1e-12
  return !(hasNeg && hasPos)
}

function pointInPolygon(p: { x: number; y: number }, poly: { x: number; y: number }[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y
    const xj = poly[j].x, yj = poly[j].y
    const intersect = yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function segmentsProperlyIntersect(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number }
): boolean {
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  const eps = 1e-12
  return (
    ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
    ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))
  )
}

function pointOnSegment(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number }
): boolean {
  if (Math.abs(orient(a, b, p)) > 1e-10) return false
  const minX = Math.min(a.x, b.x) - 1e-9
  const maxX = Math.max(a.x, b.x) + 1e-9
  const minY = Math.min(a.y, b.y) - 1e-9
  const maxY = Math.max(a.y, b.y) + 1e-9
  return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY
}

function cleanRing(pts: { x: number; y: number }[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  for (const p of pts) {
    if (out.length === 0 || !samePoint(out[out.length - 1], p)) out.push({ x: p.x, y: p.y })
  }
  if (out.length > 1 && samePoint(out[0], out[out.length - 1])) out.pop()
  return out
}

/**
 * Triangulate a polygon with holes. Returns triangle indices into the combined
 * point array (outer ring first, then each hole in order).
 */
export function triangulateShape(
  outerIn: { x: number; y: number }[],
  holesIn: { x: number; y: number }[][]
): number[] {
  const outer = cleanRing(outerIn)
  const holes = holesIn.map(cleanRing).filter((h) => h.length >= 3)
  if (outer.length < 3) return []

  // Assign ids in the caller's input order so the returned indices always
  // refer to the original arrays, even after orientation normalization.
  const outerPts: P2[] = outer.map((p, i) => ({ x: p.x, y: p.y, id: i }))
  let nextId = outer.length
  const holePts: P2[][] = holes.map((h) =>
    h.map((p) => ({ x: p.x, y: p.y, id: nextId++ }))
  )

  // Normalize: outer CCW, holes CW.
  if (signedArea(outerPts) < 0) outerPts.reverse()
  for (const h of holePts) if (signedArea(h) > 0) h.reverse()

  const holeRings: P2[][] = holePts.map((h) => h.map((p) => ({ x: p.x, y: p.y, id: p.id })))

  // Bridge holes into the outer ring, rightmost first.
  let ring: P2[] = outerPts.slice()
  const remaining = holeRings.map((h, i) => ({ h, i }))
  remaining.sort((a, b) => {
    const ax = Math.max(...a.h.map((p) => p.x))
    const bx = Math.max(...b.h.map((p) => p.x))
    return bx - ax
  })

  for (const { h } of remaining) {
    let best: { outerIndex: number; holeIndex: number; dist: number } | null = null
    for (let outerIndex = 0; outerIndex < ring.length; outerIndex++) {
      for (let holeIndex = 0; holeIndex < h.length; holeIndex++) {
        const dx = ring[outerIndex].x - h[holeIndex].x
        const dy = ring[outerIndex].y - h[holeIndex].y
        const dist = dx * dx + dy * dy
        if (best && dist >= best.dist) continue
        if (!bridgeVisible(ring[outerIndex], h[holeIndex], ring, holeRings)) continue
        best = { outerIndex, holeIndex, dist }
      }
    }
    if (!best) continue
    const { outerIndex, holeIndex } = best
    const holeRing: P2[] = []
    for (let k = 0; k < h.length; k++) holeRing.push(h[(holeIndex + k) % h.length])
    ring = [
      ...ring.slice(0, outerIndex + 1),
      ...holeRing,
      h[holeIndex],
      ...ring.slice(outerIndex),
    ]
  }

  // Ear clipping.
  if (signedArea(ring) < 0) ring.reverse()
  const tris: number[] = []
  let guard = 0
  while (ring.length > 3 && guard++ < 10000) {
    let clipped = false
    for (let i = 0; i < ring.length; i++) {
      const n = ring.length
      const prev = ring[(i - 1 + n) % n]
      const curr = ring[i]
      const next = ring[(i + 1) % n]
      const cross = orient(prev, curr, next)
      if (cross <= 1e-12) continue
      let contains = false
      for (let j = 0; j < n; j++) {
        if (j === i || j === (i - 1 + n) % n || j === (i + 1) % n) continue
        const p = ring[j]
        if (samePoint(p, prev) || samePoint(p, curr) || samePoint(p, next)) continue
        if (pointInTriangle(p, prev, curr, next)) {
          contains = true
          break
        }
      }
      if (contains) continue
      tris.push(prev.id, curr.id, next.id)
      ring.splice(i, 1)
      clipped = true
      break
    }
    if (!clipped) {
      // Drop a collinear vertex, or clip a convex vertex as a fallback.
      let removed = false
      for (let i = 0; i < ring.length; i++) {
        const n = ring.length
        const prev = ring[(i - 1 + n) % n]
        const curr = ring[i]
        const next = ring[(i + 1) % n]
        if (Math.abs(orient(prev, curr, next)) <= 1e-12) {
          ring.splice(i, 1)
          removed = true
          break
        }
      }
      if (removed) continue
      let fallback = -1
      for (let i = 0; i < ring.length; i++) {
        const n = ring.length
        const prev = ring[(i - 1 + n) % n]
        const curr = ring[i]
        const next = ring[(i + 1) % n]
        if (orient(prev, curr, next) > 0) {
          fallback = i
          break
        }
      }
      if (fallback < 0) break
      const n = ring.length
      const prev = ring[(fallback - 1 + n) % n]
      const curr = ring[fallback]
      const next = ring[(fallback + 1) % n]
      tris.push(prev.id, curr.id, next.id)
      ring.splice(fallback, 1)
    }
  }
  if (ring.length === 3) {
    tris.push(ring[0].id, ring[1].id, ring[2].id)
  }
  return tris
}

function bridgeVisible(
  a: P2,
  b: P2,
  outer: P2[],
  holes: P2[][]
): boolean {
  const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 }
  if (!pointInPolygon(mid, outer)) return false
  for (const h of holes) {
    if (pointInPolygon(mid, h)) return false
  }
  const checkRing = (ring: P2[]): boolean => {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]
      const q = ring[(i + 1) % ring.length]
      if (p.id === a.id || p.id === b.id || q.id === a.id || q.id === b.id) continue
      if (segmentsProperlyIntersect(a, b, p, q)) return false
      if (pointOnSegment(p, a, b) || pointOnSegment(q, a, b)) return false
    }
    return true
  }
  if (!checkRing(outer)) return false
  for (const h of holes) {
    if (!checkRing(h)) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// ExtrudeGeometry (bevelSegments = 1, steps = 1)
// ---------------------------------------------------------------------------

/** Computes the 2D bevel offset vector at `curr` (port of three.js's bevel vector helper). */
function getBevelVec(curr: Vec2, prev: Vec2, next: Vec2): Vec2 {
  // Incoming edge (prev -> curr) and outgoing edge (curr -> next).
  const inX = curr.x - prev.x
  const inY = curr.y - prev.y
  const outX = next.x - curr.x
  const outY = next.y - curr.y
  const inLenSq = inX * inX + inY * inY
  const turn = inX * outY - inY * outX
  let bevelX: number
  let bevelY: number
  let bevelLen: number
  if (Math.abs(turn) > Number.EPSILON) {
    const inLen = Math.sqrt(inLenSq)
    const outLen = Math.sqrt(outX * outX + outY * outY)
    // Unit-normal-offset intersection of the two edge lines.
    const prevOffX = prev.x - inY / inLen
    const prevOffY = prev.y + inX / inLen
    const nextOffX = next.x - outY / outLen
    const nextOffY = next.y + outX / outLen
    const t = ((nextOffX - prevOffX) * outY - (nextOffY - prevOffY) * outX) / (inX * outY - inY * outX)
    bevelX = prevOffX + inX * t - curr.x
    bevelY = prevOffY + inY * t - curr.y
    const bevelLenSq = bevelX * bevelX + bevelY * bevelY
    if (bevelLenSq <= 2) return new Vec2(bevelX, bevelY)
    bevelLen = Math.sqrt(bevelLenSq / 2)
  } else {
    let sameDirection = false
    if (inX > Number.EPSILON) {
      if (outX > Number.EPSILON) sameDirection = true
    } else if (inX < -Number.EPSILON) {
      if (outX < -Number.EPSILON) sameDirection = true
    } else if (Math.sign(inY) === Math.sign(outY)) {
      sameDirection = true
    }
    if (sameDirection) {
      bevelX = -inY
      bevelY = inX
      bevelLen = Math.sqrt(inLenSq)
    } else {
      bevelX = inX
      bevelY = inY
      bevelLen = Math.sqrt(inLenSq / 2)
    }
  }
  return new Vec2(bevelX / bevelLen, bevelY / bevelLen)
}

function bevelVectors(ring: Vec2[]): Vec2[] {
  const out: Vec2[] = []
  const n = ring.length
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n]
    const curr = ring[i]
    const next = ring[(i + 1) % n]
    out.push(getBevelVec(curr, prev, next))
  }
  return out
}

function fixExtrudeNormals(geo: Geo): Geo {
  if (!geo.normals) return geo
  let minZ = Infinity
  let maxZ = -Infinity
  for (let i = 2; i < geo.vertices.length; i += 3) {
    const z = geo.vertices[i]
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  const n = geo.normals
  for (let i = 0; i < n.length; i += 3) {
    const r = n[i + 2]
    const a = Math.abs(r)
    if (a < 0.15 || a > 0.95) continue
    const z = geo.vertices[i + 2]
    if (Math.abs(z - minZ) < 1e-6 || Math.abs(z - maxZ) < 1e-6) {
      n[i] = 0
      n[i + 1] = 0
      n[i + 2] = Math.sign(r)
    } else {
      const c = Math.hypot(n[i], n[i + 1]) || 1
      n[i] /= c
      n[i + 1] /= c
      n[i + 2] = 0
    }
  }
  return geo
}

/**
 * Extrudes a 2D polygon (with optional holes) along Z, matching three.js
 * ExtrudeGeometry with one bevel segment and one step.
 *
 * @param shapeIn Outer contour as `[x, y]` pairs (metres)
 * @param holesIn Hole contours
 * @param depth Extrusion depth along Z
 * @param bevel Bevel size (0 disables bevels)
 * @param color Optional vertex colour (multiplied by noise)
 * @param bump Optional bump strength on bevelled faces
 */
export function extrudeGeometry(
  shapeIn: [number, number][],
  holesIn: [number, number][][],
  depth: number,
  bevel: number,
  color?: readonly [number, number, number],
  bump = 0
): Geo {
  const shape = cleanRing(shapeIn.map(([x, y]) => ({ x, y })))
  const holes = holesIn.map((h) => cleanRing(h.map(([x, y]) => ({ x, y })))).filter((h) => h.length >= 3)
  if (shape.length < 3) return { vertices: new Float32Array(0) }

  // Three's ExtrudeGeometry expects the outer contour clockwise and holes CCW.
  if (signedArea(shape) > 0) shape.reverse()
  for (const h of holes) if (signedArea(h) < 0) h.reverse()

  const outerVec = shape.map((p) => new Vec2(p.x, p.y))
  const holeVec = holes.map((h) => h.map((p) => new Vec2(p.x, p.y)))
  const outerBevel = bevelVectors(outerVec)
  const holeBevel = holeVec.map((h) => bevelVectors(h))

  const hasBevel = bevel > 0
  const offsetOuter = outerVec.map((p, i) =>
    hasBevel ? new Vec2(p.x - outerBevel[i].x * bevel, p.y - outerBevel[i].y * bevel) : p.clone()
  )
  const offsetHoles = holeVec.map((h, hi) =>
    h.map((p, i) =>
      hasBevel ? new Vec2(p.x - holeBevel[hi][i].x * bevel, p.y - holeBevel[hi][i].y * bevel) : p.clone()
    )
  )

  const capOuter = hasBevel ? offsetOuter : outerVec
  const capHoles = hasBevel ? offsetHoles : holeVec
  const capTris = triangulateShape(capOuter, capHoles)

  const rings: { x: number; y: number; z: number }[][] = []
  if (hasBevel) {
    rings.push([
      ...offsetOuter.map((p) => ({ x: p.x, y: p.y, z: -bevel })),
      ...offsetHoles.flatMap((h) => h.map((p) => ({ x: p.x, y: p.y, z: -bevel }))),
    ])
  }
  rings.push([
    ...outerVec.map((p) => ({ x: p.x, y: p.y, z: 0 })),
    ...holeVec.flatMap((h) => h.map((p) => ({ x: p.x, y: p.y, z: 0 }))),
  ])
  rings.push([
    ...outerVec.map((p) => ({ x: p.x, y: p.y, z: depth })),
    ...holeVec.flatMap((h) => h.map((p) => ({ x: p.x, y: p.y, z: depth }))),
  ])
  if (hasBevel) {
    rings.push([
      ...offsetOuter.map((p) => ({ x: p.x, y: p.y, z: depth + bevel })),
      ...offsetHoles.flatMap((h) => h.map((p) => ({ x: p.x, y: p.y, z: depth + bevel }))),
    ])
  }

  const positions: number[] = []
  const pushTri = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, c: { x: number; y: number; z: number }) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z)
  }

  // Caps.
  const bottomRing = rings[0]
  const topRing = rings[rings.length - 1]
  for (let i = 0; i < capTris.length; i += 3) {
    const a = capTris[i], b = capTris[i + 1], c = capTris[i + 2]
    pushTri(bottomRing[c], bottomRing[b], bottomRing[a])
    pushTri(topRing[a], topRing[b], topRing[c])
  }

  // Side walls.
  const contours: { start: number; length: number }[] = [{ start: 0, length: outerVec.length }]
  let start = outerVec.length
  for (const h of holeVec) {
    contours.push({ start, length: h.length })
    start += h.length
  }
  for (const contour of contours) {
    for (let i = 0; i < contour.length; i++) {
      const prevI = (i - 1 + contour.length) % contour.length
      for (let ringIndex = 0; ringIndex < rings.length - 1; ringIndex++) {
        const r0 = rings[ringIndex]
        const r1 = rings[ringIndex + 1]
        const curr = contour.start + i
        const prev = contour.start + prevI
        pushTri(r0[curr], r0[prev], r1[curr])
        pushTri(r0[prev], r1[prev], r1[curr])
      }
    }
  }

  const geo: Geo = {
    vertices: new Float32Array(positions),
  }
  computeVertexNormals(geo)
  if (color) applyVertexColor(geo, color, bump, isSideWallNormal)
  fixExtrudeNormals(geo)
  applyWorldUV(geo)
  return geo
}

// ---------------------------------------------------------------------------
// Lathe / loft (the original's Cn)
// ---------------------------------------------------------------------------

/**
 * Lathes a `[radius, axial]` profile around the Z axis (the original's `Cn`).
 *
 * @param profile Radius/axial profile points
 * @param segments Number of radial segments
 * @param color Base vertex colour
 * @param bump Bump strength on diagonal profile segments
 * @param offsetX Radial offset along X
 * @param offsetY Radial offset along Y
 * @param colorFn Optional per-ring colour override `(radius, axial, base) => rgb`
 */
export function latheGeometry(
  profile: [number, number][],
  segments: number,
  color: readonly [number, number, number] = [1, 1, 1],
  bump = 0,
  offsetX = 0,
  offsetY = 0,
  colorFn: ((radius: number, axial: number, base: readonly [number, number, number]) => readonly [number, number, number]) | null = null
): Geo {
  const positions: number[] = []
  const normals: number[] = []
  const colors: number[] = []
  const indices: number[] = []
  let baseIndex = 0
  for (let p = 0; p < profile.length - 1; p++) {
    const [radius0, axial0] = profile[p]
    const [radius1, axial1] = profile[p + 1]
    const dRadius = radius1 - radius0
    const dAxial = axial1 - axial0
    const segmentLen = Math.hypot(dRadius, dAxial)
    if (segmentLen < 1e-7) continue
    // Surface normal of the profile segment (radial component; axial is negated below).
    const normalRadial = dAxial / segmentLen
    const normalAxial = -dRadius / segmentLen
    const isDiagonal = Math.abs(normalRadial) > 0.25 && Math.abs(normalAxial) > 0.25
    for (let s = 0; s <= segments; s++) {
      const angle = (s / segments) * Math.PI * 2
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      for (let side = 0; side < 2; side++) {
        const radius = side ? radius1 : radius0
        const axial = side ? axial1 : axial0
        const px = offsetX + radius * cos
        const py = offsetY + radius * sin
        const pz = -axial
        positions.push(px, py, pz)
        normals.push(normalRadial * cos, normalRadial * sin, -normalAxial)
        let shade = 0.9 + 0.2 * hashNoise(Math.round(axial * 150), Math.round(angle * 3), p)
        if (isDiagonal && bump > 0) {
          const bumpNoise = hashNoise(s * 7.1, p * 3.3, axial * 100)
          const bumpAmt = Math.max(0, bumpNoise - 0.84) / 0.16
          shade *= 1 + bump * 1.6 * bumpAmt * bumpAmt
        }
        const baseColor = colorFn ? colorFn(radius, axial, color) : color
        colors.push(baseColor[0] * shade, baseColor[1] * shade, baseColor[2] * shade)
      }
    }
    for (let s = 0; s < segments; s++) {
      const a = baseIndex + s * 2
      const b = a + 2
      const c = a + 1
      const d = a + 3
      indices.push(a, c, b, b, c, d)
    }
    baseIndex += (segments + 1) * 2
  }
  const geo: Geo = {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices,
  }
  applyWorldUV(geo)
  return geo
}

// ---------------------------------------------------------------------------
// Tube sweep (the original's tubeGeometry)
// ---------------------------------------------------------------------------

function catmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number, tension: number): Vec3 {
  const t2 = t * t
  const t3 = t2 * t
  const calc = (x0: number, x1: number, x2: number, x3: number): number => {
    const c0 = x1
    const c1 = tension * (x2 - x0)
    const c2 = tension * (2 * x0 - 5 * x1 + 4 * x2 - x3)
    const c3 = tension * (-x0 + 3 * x1 - 3 * x2 + x3)
    return c0 + c1 * t + c2 * t2 + c3 * t3
  }
  return new Vec3(
    calc(p0.x, p1.x, p2.x, p3.x),
    calc(p0.y, p1.y, p2.y, p3.y),
    calc(p0.z, p1.z, p2.z, p3.z)
  )
}

/**
 * Sweeps a circle along a Catmull-Rom curve through `pointsIn`.
 *
 * @param pointsIn Control points as `[x, y, z]` tuples (metres)
 * @param radius Tube radius in metres
 * @param radialSegments Segments around the tube
 * @param color Optional vertex colour
 */
export function tubeGeometry(
  pointsIn: [number, number, number][],
  radius: number,
  radialSegments: number,
  color?: readonly [number, number, number]
): Geo {
  const pts = pointsIn.map(([x, y, z]) => new Vec3(x, y, z))
  if (pts.length < 2) return { vertices: new Float32Array(0) }
  const tension = 0.5
  const sample = (t: number): Vec3 => {
    const n = pts.length - 1
    const scaled = Math.max(0, Math.min(1, t)) * n
    const seg = Math.min(n - 1, Math.floor(scaled))
    const local = scaled - seg
    const p0 = pts[Math.max(0, seg - 1)]
    const p1 = pts[seg]
    const p2 = pts[seg + 1]
    const p3 = pts[Math.min(n, seg + 2)]
    return catmullRom(p0, p1, p2, p3, local, tension)
  }
  let length = 0
  let prev = sample(0)
  for (let i = 1; i <= 32; i++) {
    const p = sample(i / 32)
    length += p.clone().sub(prev).length()
    prev = p
  }
  const tubularSegments = Math.max(2, Math.ceil(length / Math.max(0.08, radius * 3)))
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  const up = new Vec3(0, 1, 0)
  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments
    const center = sample(t)
    const t0 = sample(Math.max(0, t - 0.01))
    const t1 = sample(Math.min(1, t + 0.01))
    const tangent = t1.clone().sub(t0).normalize()
    let normal = new Vec3().crossVectors(tangent, up)
    if (normal.lengthSq() < 1e-8) normal = new Vec3().crossVectors(tangent, new Vec3(1, 0, 0))
    normal.normalize()
    const binormal = new Vec3().crossVectors(tangent, normal).normalize()
    for (let j = 0; j <= radialSegments; j++) {
      const angle = (j / radialSegments) * Math.PI * 2
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      const nx = normal.x * cos + binormal.x * sin
      const ny = normal.y * cos + binormal.y * sin
      const nz = normal.z * cos + binormal.z * sin
      positions.push(center.x + nx * radius, center.y + ny * radius, center.z + nz * radius)
      normals.push(nx, ny, nz)
    }
  }
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * (radialSegments + 1) + j
      const b = a + radialSegments + 1
      indices.push(a, b, a + 1, a + 1, b, b + 1)
    }
  }
  const geo: Geo = {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices,
  }
  if (color) applyVertexColor(geo, color, 0, null)
  applyWorldUV(geo)
  return geo
}

// ---------------------------------------------------------------------------
// Beveled box (the original's Rt)
// ---------------------------------------------------------------------------

/**
 * Builds a beveled box in weapon space (note `z` is negated: forward is -Z).
 *
 * @param rot Optional XYZ Euler rotation in radians
 * @param color Optional vertex colour
 * @param bump Optional bump strength on bevel faces
 */
export function beveledBox(
  width: number,
  height: number,
  depth: number,
  bevel: number,
  x: number,
  y: number,
  z: number,
  rot?: [number, number, number],
  color?: readonly [number, number, number],
  bump = 0
): Geo {
  const geo = beveledBoxGeometry(width, height, depth, bevel) as Geo
  if (color) applyVertexColor(geo, color, bump, isBevelNormal)
  if (rot) rotateEulerGeo(geo, rot[0], rot[1], rot[2])
  translateGeo(geo, x, y, -z)
  applyWorldUV(geo)
  return geo
}

// ---------------------------------------------------------------------------
// Small 2D outline helpers
// ---------------------------------------------------------------------------

/** Returns a 2D capsule outline centred at `(centerX, centerY)` with rounded ends. */
export function capsuleOutline(
  centerX: number,
  centerY: number,
  length: number,
  width: number,
  segments = 4
): [number, number][] {
  const points: [number, number][] = []
  const radius = width / 2
  const halfStraight = length / 2 - radius
  // Semicircular cap at the left end, then the right end.
  for (let i = 0; i <= segments; i++) {
    const angle = -Math.PI / 2 + (i / segments) * Math.PI
    points.push([centerX + halfStraight + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius])
  }
  for (let i = 0; i <= segments; i++) {
    const angle = Math.PI / 2 + (i / segments) * Math.PI
    points.push([centerX - halfStraight + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius])
  }
  return points
}

/** Returns a 2D rectangle outline with 45-degree chamfered corners. */
export function chamferRect(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  chamfer: number
): [number, number][] {
  return [
    [minX + chamfer, minY],
    [maxX - chamfer, minY],
    [maxX, minY + chamfer],
    [maxX, maxY - chamfer],
    [maxX - chamfer, maxY],
    [minX + chamfer, maxY],
    [minX, maxY - chamfer],
    [minX, minY + chamfer],
  ]
}

/**
 * Builds a Z-aligned cylinder with rounded edges (lathed profile), positioned at `(x, y, -z)`.
 */
export function roundedCylinder(
  width: number,
  height: number,
  x: number,
  y: number,
  z: number,
  segments = 12,
  color?: readonly [number, number, number],
  bump = 0
): Geo {
  const l = Math.min(width * 0.25, height * 0.25)
  const c = height / 2
  const geo = latheGeometry(
    [
      [0, -c],
      [width - l, -c],
      [width, -c + l],
      [width, c - l],
      [width - l, c],
      [0, c],
    ],
    segments,
    color,
    bump
  )
  rotateYGeo(geo, Math.PI / 2)
  translateGeo(geo, x, y, -z)
  applyWorldUV(geo)
  return geo
}

/** Extrudes a profile along the X axis between `start` and `end` (with bevels). */
export function extrudeX(
  profile: [number, number][],
  start: number,
  end: number,
  bevel: number,
  holes: [number, number][][] = [],
  color?: readonly [number, number, number],
  bump = 0
): Geo {
  const depth = Math.max(1e-4, end - start - 2 * bevel)
  const geo = extrudeGeometry(profile, holes, depth, bevel, color, bump)
  translateGeo(geo, 0, 0, start + bevel)
  rotateYGeo(geo, Math.PI / 2)
  applyWorldUV(geo)
  return geo
}

/** Extrudes a profile along the Z axis between `start` and `end` (with bevels). */
export function extrudeZ(
  profile: [number, number][],
  start: number,
  end: number,
  bevel: number,
  holes: [number, number][][] = [],
  color?: readonly [number, number, number],
  bump = 0
): Geo {
  const depth = Math.max(1e-4, end - start - 2 * bevel)
  const geo = extrudeGeometry(profile, holes, depth, bevel, color, bump)
  translateGeo(geo, 0, 0, -end + bevel)
  applyWorldUV(geo)
  return geo
}

export { Quat, Vec2, Vec3, Mat4 }
