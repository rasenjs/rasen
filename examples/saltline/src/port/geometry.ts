/**
 * Extra procedural geometry helpers for the level module.
 *
 * `src/geometry.ts` covers boxes, cylinders, planes and merging; the level
 * also needs Catmull-Rom tubes (cables, hoses), tori (fan rings, tires),
 * quads facing arbitrary axes, and the shed's gable walls (a triangle with a
 * circular fan opening).
 */

import type { MeshGeometry } from '../tools/geometry.ts'
import { transformGeometry } from '../tools/geometry.ts'
import type { SurfaceGeometry } from '../materials/index.ts'

/** Immutable 3D point/vector tuple. */
export type Vec3 = readonly [number, number, number]

/** Column-major rotation matrix for three.js' default XYZ Euler order. */
export function eulerMatrix(rx = 0, ry = 0, rz = 0): number[] {
  const cX = Math.cos(rx)
  const sX = Math.sin(rx)
  const cY = Math.cos(ry)
  const sY = Math.sin(ry)
  const cZ = Math.cos(rz)
  const sZ = Math.sin(rz)
  const cXcZ = cX * cZ
  const cXsZ = cX * sZ
  const sXcZ = sX * cZ
  const sXsZ = sX * sZ
  return [
    cY * cZ, cXsZ + sXcZ * sY, sXsZ - cXcZ * sY, 0,
    -cY * sZ, cXcZ - sXsZ * sY, sXcZ + cXsZ * sY, 0,
    sY, -sX * cY, cX * cY, 0,
    0, 0, 0, 1,
  ]
}

/** Rotate (XYZ Euler) then translate a geometry, preserving vertex colours. */
export function placeGeometry(
  geo: SurfaceGeometry,
  pos: Vec3 = [0, 0, 0],
  rot: Vec3 = [0, 0, 0]
): SurfaceGeometry {
  const m = eulerMatrix(rot[0], rot[1], rot[2])
  m[12] = pos[0]
  m[13] = pos[1]
  m[14] = pos[2]
  const out: SurfaceGeometry = transformGeometry(geo, m)
  if (geo.vertexColors) out.vertexColors = geo.vertexColors
  return out
}

/** Scale a geometry's positions and normals (returns a new geometry). */
export function scaleGeometry(
  geo: SurfaceGeometry,
  sx: number,
  sy: number,
  sz: number
): SurfaceGeometry {
  const vertices = new Float32Array(geo.vertices.length)
  for (let i = 0; i < geo.vertices.length; i += 3) {
    vertices[i] = geo.vertices[i] * sx
    vertices[i + 1] = geo.vertices[i + 1] * sy
    vertices[i + 2] = geo.vertices[i + 2] * sz
  }
  const normals = geo.normals ? new Float32Array(geo.normals.length) : undefined
  if (normals && geo.normals) {
    for (let i = 0; i < geo.normals.length; i += 3) {
      const nx = geo.normals[i] / (sx || 1)
      const ny = geo.normals[i + 1] / (sy || 1)
      const nz = geo.normals[i + 2] / (sz || 1)
      const len = Math.hypot(nx, ny, nz) || 1
      normals[i] = nx / len
      normals[i + 1] = ny / len
      normals[i + 2] = nz / len
    }
  }
  return { vertices, normals, uv: geo.uv, indices: geo.indices, vertexColors: geo.vertexColors }
}

/** A flat quad in the XY plane facing +Z. */
export function quadGeometry(width: number, height: number): MeshGeometry {
  const hw = width / 2
  const hh = height / 2
  return {
    vertices: new Float32Array([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uv: new Float32Array([0, 0, width, 0, width, height, 0, height]),
    indices: [0, 1, 2, 0, 2, 3],
  }
}

function cylinderGeometryLocal(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  segments: number
): MeshGeometry {
  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  const half = height / 2
  const circumference = Math.PI * (radiusTop + radiusBottom)
  for (let i = 0; i <= segments; i++) {
    const t = i / segments
    const angle = t * Math.PI * 2
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const slope = (radiusBottom - radiusTop) / height
    const nLen = Math.hypot(1, slope)
    const nx = cos / nLen
    const ny = slope / nLen
    const nz = sin / nLen
    vertices.push(radiusTop * cos, half, radiusTop * sin)
    normals.push(nx, ny, nz)
    uv.push(t * circumference, half)
    vertices.push(radiusBottom * cos, -half, radiusBottom * sin)
    normals.push(nx, ny, nz)
    uv.push(t * circumference, -half)
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2
    const b = a + 1
    const c = a + 2
    const d = a + 3
    indices.push(a, b, c, c, b, d)
  }
  if (radiusTop > 0) {
    const base = vertices.length / 3
    vertices.push(0, half, 0)
    normals.push(0, 1, 0)
    uv.push(0, 0)
    for (let i = 0; i <= segments; i++) {
      const angle = (i / segments) * Math.PI * 2
      const x = Math.cos(angle) * radiusTop
      const z = Math.sin(angle) * radiusTop
      vertices.push(x, half, z)
      normals.push(0, 1, 0)
      uv.push(x, z)
    }
    for (let i = 0; i < segments; i++) indices.push(base, base + 1 + i, base + 2 + i)
  }
  if (radiusBottom > 0) {
    const base = vertices.length / 3
    vertices.push(0, -half, 0)
    normals.push(0, -1, 0)
    uv.push(0, 0)
    for (let i = 0; i <= segments; i++) {
      const angle = (i / segments) * Math.PI * 2
      const x = Math.cos(angle) * radiusBottom
      const z = Math.sin(angle) * radiusBottom
      vertices.push(x, -half, z)
      normals.push(0, -1, 0)
      uv.push(x, z)
    }
    for (let i = 0; i < segments; i++) indices.push(base, base + 2 + i, base + 1 + i)
  }
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

/** A cylinder between two points (the original's `rod`). */
export function rodGeometry(
  a: Vec3,
  b: Vec3,
  radius: number,
  segments = 6
): MeshGeometry {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const dz = b[2] - a[2]
  const length = Math.hypot(dx, dy, dz) || 1e-6
  const dir: Vec3 = [dx / length, dy / length, dz / length]
  const ref: Vec3 = Math.abs(dir[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0]
  let ux = ref[1] * dir[2] - ref[2] * dir[1]
  let uy = ref[2] * dir[0] - ref[0] * dir[2]
  let uz = ref[0] * dir[1] - ref[1] * dir[0]
  const ul = Math.hypot(ux, uy, uz) || 1
  ux /= ul
  uy /= ul
  uz /= ul
  const vx = dir[1] * uz - dir[2] * uy
  const vy = dir[2] * ux - dir[0] * uz
  const vz = dir[0] * uy - dir[1] * ux

  const geo = cylinderGeometryLocal(radius, radius, length, segments)
  const m = [
    ux, uy, uz, 0,
    dir[0], dir[1], dir[2], 0,
    vx, vy, vz, 0,
    (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, 1,
  ]
  return transformGeometry(geo, m)
}

function catmullRom(
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
  p3: Vec3,
  t: number,
  tension: number
): Vec3 {
  const t2 = t * t
  const t3 = t2 * t
  const h00 = 2 * t3 - 3 * t2 + 1
  const h10 = t3 - 2 * t2 + t
  const h01 = -2 * t3 + 3 * t2
  const h11 = t3 - t2
  const out: number[] = []
  for (let i = 0; i < 3; i++) {
    const m1 = (p2[i] - p0[i]) * tension
    const m2 = (p3[i] - p1[i]) * tension
    out.push(h00 * p1[i] + h10 * m1 + h01 * p2[i] + h11 * m2)
  }
  return [out[0], out[1], out[2]]
}

/** A Catmull-Rom tube through the given points (the original's `tubeGeometry`). */
export function tubeGeometry(
  points: readonly Vec3[],
  radius: number,
  radialSegments = 6,
  tension = 0.5
): MeshGeometry {
  const n = points.length
  if (n < 2) {
    return { vertices: new Float32Array(), normals: new Float32Array(), uv: new Float32Array(), indices: [] }
  }
  const samples: Vec3[] = []
  const perSpan = 8
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(n - 1, i + 2)]
    for (let s = 0; s < perSpan; s++) {
      samples.push(catmullRom(p0, p1, p2, p3, s / perSpan, tension))
    }
  }
  samples.push(points[n - 1])

  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  const ring = radialSegments + 1
  let length = 0
  let prevSide: Vec3 | null = null

  for (let i = 0; i < samples.length; i++) {
    const cur = samples[i]
    const prev = samples[Math.max(0, i - 1)]
    const next = samples[Math.min(samples.length - 1, i + 1)]
    let tx = next[0] - prev[0]
    let ty = next[1] - prev[1]
    let tz = next[2] - prev[2]
    const tl = Math.hypot(tx, ty, tz) || 1
    tx /= tl
    ty /= tl
    tz /= tl
    if (i > 0) {
      length += Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2])
    }
    let side: Vec3
    if (prevSide) {
      const dot = prevSide[0] * tx + prevSide[1] * ty + prevSide[2] * tz
      let sx = prevSide[0] - tx * dot
      let sy = prevSide[1] - ty * dot
      let sz = prevSide[2] - tz * dot
      const sl = Math.hypot(sx, sy, sz)
      if (sl < 1e-5) {
        const ref: Vec3 = Math.abs(ty) > 0.99 ? [1, 0, 0] : [0, 1, 0]
        sx = ref[1] * tz - ref[2] * ty
        sy = ref[2] * tx - ref[0] * tz
        sz = ref[0] * ty - ref[1] * tx
        const l2 = Math.hypot(sx, sy, sz) || 1
        side = [sx / l2, sy / l2, sz / l2]
      } else {
        side = [sx / sl, sy / sl, sz / sl]
      }
    } else {
      const ref: Vec3 = Math.abs(ty) > 0.99 ? [1, 0, 0] : [0, 1, 0]
      let sx = ref[1] * tz - ref[2] * ty
      let sy = ref[2] * tx - ref[0] * tz
      let sz = ref[0] * ty - ref[1] * tx
      const sl = Math.hypot(sx, sy, sz) || 1
      side = [sx / sl, sy / sl, sz / sl]
    }
    prevSide = side
    const up: Vec3 = [
      ty * side[2] - tz * side[1],
      tz * side[0] - tx * side[2],
      tx * side[1] - ty * side[0],
    ]
    for (let j = 0; j <= radialSegments; j++) {
      const angle = (j / radialSegments) * Math.PI * 2
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      const nx = side[0] * cos + up[0] * sin
      const ny = side[1] * cos + up[1] * sin
      const nz = side[2] * cos + up[2] * sin
      vertices.push(cur[0] + nx * radius, cur[1] + ny * radius, cur[2] + nz * radius)
      normals.push(nx, ny, nz)
      uv.push(length, (j / radialSegments) * Math.PI * 2 * radius)
    }
  }
  for (let i = 0; i < samples.length - 1; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * ring + j
      const b = a + 1
      const c = a + ring
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

/** A torus around the Z axis (three.js' TorusGeometry orientation). */
export function torusGeometry(
  majorRadius: number,
  minorRadius: number,
  radialSegments = 8,
  tubularSegments = 24
): MeshGeometry {
  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  for (let i = 0; i <= tubularSegments; i++) {
    const u = (i / tubularSegments) * Math.PI * 2
    const cu = Math.cos(u)
    const su = Math.sin(u)
    for (let j = 0; j <= radialSegments; j++) {
      const v = (j / radialSegments) * Math.PI * 2
      const cv = Math.cos(v)
      const sv = Math.sin(v)
      const r = majorRadius + minorRadius * cv
      vertices.push(r * cu, r * su, minorRadius * sv)
      normals.push(cv * cu, cv * su, sv)
      uv.push((i / tubularSegments) * Math.PI * 2 * majorRadius, (j / radialSegments) * Math.PI * 2 * minorRadius)
    }
  }
  const ring = radialSegments + 1
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * ring + j
      const b = a + 1
      const c = a + ring
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }
  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

interface TriBuilder {
  vertices: number[]
  normals: number[]
  uv: number[]
  indices: number[]
}

function pushTri(
  out: TriBuilder,
  a: Vec3,
  b: Vec3,
  c: Vec3,
  normal: Vec3
): void {
  const abx = b[0] - a[0]
  const aby = b[1] - a[1]
  const abz = b[2] - a[2]
  const acx = c[0] - a[0]
  const acy = c[1] - a[1]
  const acz = c[2] - a[2]
  const nx = aby * acz - abz * acy
  const ny = abz * acx - abx * acz
  const nz = abx * acy - aby * acx
  const flip = nx * normal[0] + ny * normal[1] + nz * normal[2] < 0
  const p1 = flip ? c : b
  const p2 = flip ? b : c
  const base = out.vertices.length / 3
  for (const p of [a, p1, p2]) {
    out.vertices.push(p[0], p[1], p[2])
    out.normals.push(normal[0], normal[1], normal[2])
    out.uv.push(p[0] + p[2], p[1])
  }
  out.indices.push(base, base + 1, base + 2)
}

function raySegment(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number | null {
  const ex = bx - ax
  const ey = by - ay
  const denom = dx * ey - dy * ex
  if (Math.abs(denom) < 1e-9) return null
  const rx = ax - ox
  const ry = ay - oy
  const t = (rx * ey - ry * ex) / denom
  const u = (rx * dy - ry * dx) / denom
  if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) return t
  return null
}

/**
 * Extrude a 2D polygon (XY plane) along Z from -depth/2 to +depth/2.
 * The profile is expected to be convex or star-shaped around its centroid.
 */
export function prismGeometry(profile: ReadonlyArray<readonly [number, number]>, depth: number): MeshGeometry {
  const out: TriBuilder = { vertices: [], normals: [], uv: [], indices: [] }
  const half = depth / 2
  const front: Vec3 = [0, 0, 1]
  const back: Vec3 = [0, 0, -1]
  // Fan triangulation around the profile centroid.
  let cx = 0
  let cy = 0
  for (const p of profile) {
    cx += p[0]
    cy += p[1]
  }
  cx /= profile.length
  cy /= profile.length
  for (let i = 0; i < profile.length; i++) {
    const a = profile[i]
    const b = profile[(i + 1) % profile.length]
    pushTri(out, [cx, cy, half], [a[0], a[1], half], [b[0], b[1], half], front)
    pushTri(out, [cx, cy, -half], [a[0], a[1], -half], [b[0], b[1], -half], back)
    // Side quad.
    const ex = b[0] - a[0]
    const ey = b[1] - a[1]
    let nx = ey
    let ny = -ex
    const nl = Math.hypot(nx, ny) || 1
    nx /= nl
    ny /= nl
    if (nx * ((a[0] + b[0]) / 2 - cx) + ny * ((a[1] + b[1]) / 2 - cy) < 0) {
      nx = -nx
      ny = -ny
    }
    const normal: Vec3 = [nx, ny, 0]
    pushTri(out, [a[0], a[1], half], [b[0], b[1], half], [b[0], b[1], -half], normal)
    pushTri(out, [a[0], a[1], half], [b[0], b[1], -half], [a[0], a[1], -half], normal)
  }
  return {
    vertices: new Float32Array(out.vertices),
    normals: new Float32Array(out.normals),
    uv: new Float32Array(out.uv),
    indices: out.indices,
  }
}

/**
 * A gable wall: a triangle in the YZ plane extruded along X from 0 to
 * `thickness`, optionally with a circular opening (the shed's fan hole).
 */
export function gableWallGeometry(
  zMin: number,
  zMax: number,
  baseY: number,
  apexY: number,
  apexZ: number,
  thickness: number,
  hole?: { y: number; z: number; r: number }
): MeshGeometry {
  const out: TriBuilder = { vertices: [], normals: [], uv: [], indices: [] }
  const A: [number, number] = [zMin, baseY]
  const B: [number, number] = [apexZ, apexY]
  const C: [number, number] = [zMax, baseY]
  const edges: Array<[[number, number], [number, number]]> = [
    [A, B],
    [B, C],
    [C, A],
  ]
  const front: Vec3 = [-1, 0, 0]
  const back: Vec3 = [1, 0, 0]

  if (!hole) {
    pushTri(out, [0, baseY, zMin], [0, apexY, apexZ], [0, baseY, zMax], front)
    pushTri(out, [thickness, baseY, zMin], [thickness, apexY, apexZ], [thickness, baseY, zMax], back)
  } else {
    const segments = 24
    const cz = hole.z
    const cy = hole.y
    const r = hole.r
    const boundary: Array<[number, number]> = []
    for (let i = 0; i < segments; i++) {
      const angle = (i / segments) * Math.PI * 2
      const dx = Math.cos(angle)
      const dy = Math.sin(angle)
      let best = Infinity
      for (const [p, q] of edges) {
        const t = raySegment(cz, cy, dx, dy, p[0], p[1], q[0], q[1])
        if (t !== null && t < best) best = t
      }
      if (!Number.isFinite(best)) best = r
      boundary.push([cz + dx * best, cy + dy * best])
    }
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2
      const a1 = ((i + 1) / segments) * Math.PI * 2
      const c0: [number, number] = [cz + Math.cos(a0) * r, cy + Math.sin(a0) * r]
      const c1: [number, number] = [cz + Math.cos(a1) * r, cy + Math.sin(a1) * r]
      const b0 = boundary[i]
      const b1 = boundary[(i + 1) % segments]
      pushTri(out, [0, c0[1], c0[0]], [0, c1[1], c1[0]], [0, b1[1], b1[0]], front)
      pushTri(out, [0, c0[1], c0[0]], [0, b1[1], b1[0]], [0, b0[1], b0[0]], front)
      pushTri(out, [thickness, c0[1], c0[0]], [thickness, c1[1], c1[0]], [thickness, b1[1], b1[0]], back)
      pushTri(out, [thickness, c0[1], c0[0]], [thickness, b1[1], b1[0]], [thickness, b0[1], b0[0]], back)
    }
  }

  const centroidZ = (zMin + zMax + apexZ) / 3
  const centroidY = (baseY + baseY + apexY) / 3
  for (const [p, q] of edges) {
    const ez = q[0] - p[0]
    const ey = q[1] - p[1]
    let nz = ey
    let ny = -ez
    const nl = Math.hypot(nz, ny) || 1
    nz /= nl
    ny /= nl
    const midZ = (p[0] + q[0]) / 2
    const midY = (p[1] + q[1]) / 2
    if (nz * (midZ - centroidZ) + ny * (midY - centroidY) < 0) {
      nz = -nz
      ny = -ny
    }
    const normal: Vec3 = [0, ny, nz]
    pushTri(out, [0, p[1], p[0]], [0, q[1], q[0]], [thickness, q[1], q[0]], normal)
    pushTri(out, [0, p[1], p[0]], [thickness, q[1], q[0]], [thickness, p[1], p[0]], normal)
  }

  return {
    vertices: new Float32Array(out.vertices),
    normals: new Float32Array(out.normals),
    uv: new Float32Array(out.uv),
    indices: out.indices,
  }
}
