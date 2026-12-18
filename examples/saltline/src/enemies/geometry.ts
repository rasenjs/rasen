/**
 * Local geometry builders for the enemy models.
 *
 * The shared `src/geometry.ts` covers boxes, beveled boxes, cylinders and
 * planes. The enemy rigs also need spheres, lathes, tori, rings, cones and
 * tubes, plus the original's `{ p, r, s }` transform helper. These are local
 * copies so the enemy module stays self-contained.
 */

import type { MeshGeometry } from '../tools/geometry.ts'

/** 3D vector tuple `[x, y, z]`. */
export type Vec3Tuple = [number, number, number]

/**
 * A box with chamfered edges — the original's `beveledBoxGeometry`.
 *
 * Mirrors three's `BoxGeometry(w, h, d, 3, 3, 3)` vertex layout and the
 * original's corner/edge displacement so the bevel faces exist and the
 * normals match the original model.
 */
export function beveledBoxGeometry(
  width: number,
  height: number,
  depth: number,
  bevel = 0.02,
  anchor: 'center' | 'bottom' = 'center'
): MeshGeometry {
  const bevelWidth = Math.min(bevel, width / 2 - 1e-4, height / 2 - 1e-4, depth / 2 - 1e-4)
  const halfWidth = width / 2
  const halfHeight = height / 2
  const halfDepth = depth / 2
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  const buildPlane = (
    u: 'x' | 'y' | 'z',
    v: 'x' | 'y' | 'z',
    w: 'x' | 'y' | 'z',
    udir: number,
    vdir: number,
    pw: number,
    ph: number,
    pd: number,
    gridX: number,
    gridY: number
  ): void => {
    const segW = pw / gridX
    const segH = ph / gridY
    const gridX1 = gridX + 1
    const gridY1 = gridY + 1
    const base = positions.length / 3
    const vec = { x: 0, y: 0, z: 0 }
    for (let iy = 0; iy < gridY1; iy++) {
      const y = iy * segH - ph / 2
      for (let ix = 0; ix < gridX1; ix++) {
        const x = ix * segW - pw / 2
        vec[u] = x * udir
        vec[v] = y * vdir
        vec[w] = pd / 2
        positions.push(vec.x, vec.y, vec.z)
        vec[u] = 0
        vec[v] = 0
        vec[w] = pd > 0 ? 1 : -1
        normals.push(vec.x, vec.y, vec.z)
        uvs.push(ix / gridX, 1 - iy / gridY)
      }
    }
    for (let iy = 0; iy < gridY; iy++) {
      for (let ix = 0; ix < gridX; ix++) {
        const a = base + ix + gridX1 * iy
        const bb = base + ix + gridX1 * (iy + 1)
        const c = base + (ix + 1) + gridX1 * (iy + 1)
        const d = base + (ix + 1) + gridX1 * iy
        indices.push(a, bb, d)
        indices.push(bb, c, d)
      }
    }
  }

  buildPlane('z', 'y', 'x', -1, -1, depth, height, width, 3, 3)
  buildPlane('z', 'y', 'x', 1, -1, depth, height, -width, 3, 3)
  buildPlane('x', 'z', 'y', 1, 1, width, depth, height, 3, 3)
  buildPlane('x', 'z', 'y', 1, -1, width, depth, -height, 3, 3)
  buildPlane('x', 'y', 'z', 1, -1, width, height, depth, 3, 3)
  buildPlane('x', 'y', 'z', -1, -1, width, height, -depth, 3, 3)

  const snapToEdge = (coord: number, half: number): number => {
    const magnitude = Math.abs(coord)
    const sign = Math.sign(coord)
    return magnitude > half - 1e-5 ? sign * half : sign * (half - bevelWidth)
  }
  const yOffset = anchor === 'bottom' ? halfHeight : 0
  for (let vi = 0; vi < positions.length / 3; vi++) {
    // Snap near-edge vertices to the box extents, then push corners inward.
    let px = snapToEdge(positions[vi * 3], halfWidth)
    let py = snapToEdge(positions[vi * 3 + 1], halfHeight)
    let pz = snapToEdge(positions[vi * 3 + 2], halfDepth)
    const x = Math.max(-(halfWidth - bevelWidth), Math.min(halfWidth - bevelWidth, px))
    const y = Math.max(-(halfHeight - bevelWidth), Math.min(halfHeight - bevelWidth, py))
    const z = Math.max(-(halfDepth - bevelWidth), Math.min(halfDepth - bevelWidth, pz))
    let dx = px - x
    let dy = py - y
    let dz = pz - z
    const lenSq = dx * dx + dy * dy + dz * dz
    if (lenSq > 1e-10) {
      const len = Math.sqrt(lenSq)
      dx /= len
      dy /= len
      dz /= len
      const origNx = normals[vi * 3]
      const origNy = normals[vi * 3 + 1]
      const origNz = normals[vi * 3 + 2]
      const cornerCount =
        (Math.abs(px) > halfWidth - 1e-5 ? 1 : 0) +
        (Math.abs(py) > halfHeight - 1e-5 ? 1 : 0) +
        (Math.abs(pz) > halfDepth - 1e-5 ? 1 : 0)
      if (cornerCount >= 2) {
        // Bevel face: move the corner in and tilt the normal along the edge.
        px = x + dx * bevelWidth
        py = y + dy * bevelWidth
        pz = z + dz * bevelWidth
        normals[vi * 3] = dx
        normals[vi * 3 + 1] = dy
        normals[vi * 3 + 2] = dz
      } else {
        normals[vi * 3] = origNx
        normals[vi * 3 + 1] = origNy
        normals[vi * 3 + 2] = origNz
      }
    }
    positions[vi * 3] = px
    positions[vi * 3 + 1] = py + yOffset
    positions[vi * 3 + 2] = pz
    // Project UVs on the dominant normal axis.
    const absNx = Math.abs(normals[vi * 3])
    const absNy = Math.abs(normals[vi * 3 + 1])
    const absNz = Math.abs(normals[vi * 3 + 2])
    if (absNx >= absNy && absNx >= absNz) {
      uvs[vi * 2] = pz
      uvs[vi * 2 + 1] = py
    } else if (absNy >= absNx && absNy >= absNz) {
      uvs[vi * 2] = px
      uvs[vi * 2 + 1] = pz
    } else {
      uvs[vi * 2] = px
      uvs[vi * 2 + 1] = py
    }
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
    indices,
  }
}

/**
 * A cylinder with world-space UVs — the original's `cylinderGeometry`.
 *
 * Matches three's `CylinderGeometry` winding (outward-facing side wall and
 * caps) and the original's UV pass.
 */
export function cylinderGeometry(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  segments = 16,
  open = false,
  anchor: 'center' | 'bottom' = 'center'
): MeshGeometry {
  const radialSegments = Math.max(3, Math.floor(segments))
  const heightSegments = 1
  const halfHeight = height / 2
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const indexArray: number[][] = []
  const slope = (radiusBottom - radiusTop) / height
  let index = 0
  for (let y = 0; y <= heightSegments; y++) {
    const row: number[] = []
    const v = y / heightSegments
    const radius = radiusTop + (radiusBottom - radiusTop) * v
    for (let x = 0; x <= radialSegments; x++) {
      const u = x / radialSegments
      const theta = u * Math.PI * 2
      const sin = Math.sin(theta)
      const cos = Math.cos(theta)
      positions.push(radius * sin, -v * height + halfHeight, radius * cos)
      const nx = sin
      const ny = slope
      const nz = cos
      const len = Math.hypot(nx, ny, nz) || 1
      normals.push(nx / len, ny / len, nz / len)
      uvs.push(u, 1 - v)
      row.push(index++)
    }
    indexArray.push(row)
  }
  for (let y = 0; y < heightSegments; y++) {
    for (let x = 0; x < radialSegments; x++) {
      const a = indexArray[y][x]
      const b = indexArray[y][x + 1]
      const c = indexArray[y + 1][x + 1]
      const d = indexArray[y + 1][x]
      indices.push(a, b, d)
      indices.push(b, c, d)
    }
  }
  const generateCap = (top: boolean): void => {
    const radius = top ? radiusTop : radiusBottom
    if (radius <= 0) return
    const sign = top ? 1 : -1
    const centerIndexStart = index
    for (let x = 1; x <= radialSegments; x++) {
      positions.push(0, halfHeight * sign, 0)
      normals.push(0, sign, 0)
      uvs.push(0.5, 0.5)
      index++
    }
    const centerIndexEnd = index
    for (let x = 0; x <= radialSegments; x++) {
      const theta = (x / radialSegments) * Math.PI * 2
      const cosTheta = Math.cos(theta)
      const sinTheta = Math.sin(theta)
      positions.push(radius * sinTheta, halfHeight * sign, radius * cosTheta)
      normals.push(0, sign, 0)
      uvs.push(cosTheta * 0.5 + 0.5, sinTheta * 0.5 * sign + 0.5)
      index++
    }
    for (let x = 0; x < radialSegments; x++) {
      const c = centerIndexStart + x
      const i = centerIndexEnd + x
      if (top) indices.push(i, i + 1, c)
      else indices.push(i + 1, i, c)
    }
  }
  if (!open) {
    generateCap(true)
    generateCap(false)
  }
  const circumference = Math.PI * (radiusTop + radiusBottom)
  for (let h = 0; h < uvs.length / 2; h++) {
    if (Math.abs(normals[h * 3 + 1]) > 0.9) {
      uvs[h * 2] = positions[h * 3]
      uvs[h * 2 + 1] = positions[h * 3 + 2]
    } else {
      uvs[h * 2] = uvs[h * 2] * circumference
      uvs[h * 2 + 1] = positions[h * 3 + 1]
    }
  }
  const yOffset = anchor === 'bottom' ? halfHeight : 0
  if (yOffset !== 0) {
    for (let i = 1; i < positions.length; i += 3) positions[i] += yOffset
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
    indices,
  }
}

/** Translation (`p`), Euler rotation (`r`) and uniform/axis scale (`s`). */
export interface TransformOptions {
  p?: Vec3Tuple
  r?: Vec3Tuple
  s?: number | Vec3Tuple
}

/** Apply a T·R·S transform (Euler XYZ, three.js convention) to a geometry. */
export function transformGeometry(
  geo: MeshGeometry,
  opts: TransformOptions = {}
): MeshGeometry {
  const [px, py, pz] = opts.p ?? [0, 0, 0]
  const [rx, ry, rz] = opts.r ?? [0, 0, 0]
  const s = opts.s ?? 1
  const [sx, sy, sz] = typeof s === 'number' ? [s, s, s] : s

  const ca = Math.cos(rx)
  const sa = Math.sin(rx)
  const cb = Math.cos(ry)
  const sb = Math.sin(ry)
  const cc = Math.cos(rz)
  const sc = Math.sin(rz)

  // R = Rx · Ry · Rz (three.js Euler order 'XYZ').
  const r00 = cb * cc
  const r01 = -cb * sc
  const r02 = sb
  const r10 = ca * sc + sa * sb * cc
  const r11 = ca * cc - sa * sb * sc
  const r12 = -sa * cb
  const r20 = sa * sc - ca * sb * cc
  const r21 = sa * cc + ca * sb * sc
  const r22 = ca * cb

  const vertices = new Float32Array(geo.vertices.length)
  for (let i = 0; i < geo.vertices.length; i += 3) {
    const x = geo.vertices[i] * sx
    const y = geo.vertices[i + 1] * sy
    const z = geo.vertices[i + 2] * sz
    vertices[i] = r00 * x + r01 * y + r02 * z + px
    vertices[i + 1] = r10 * x + r11 * y + r12 * z + py
    vertices[i + 2] = r20 * x + r21 * y + r22 * z + pz
  }

  let normals: Float32Array | undefined
  if (geo.normals) {
    normals = new Float32Array(geo.normals.length)
    for (let i = 0; i < geo.normals.length; i += 3) {
      // Normal matrix for R·S is R·S⁻¹.
      const nx = geo.normals[i] / sx
      const ny = geo.normals[i + 1] / sy
      const nz = geo.normals[i + 2] / sz
      const tx = r00 * nx + r01 * ny + r02 * nz
      const ty = r10 * nx + r11 * ny + r12 * nz
      const tz = r20 * nx + r21 * ny + r22 * nz
      const len = Math.hypot(tx, ty, tz) || 1
      normals[i] = tx / len
      normals[i + 1] = ty / len
      normals[i + 2] = tz / len
    }
  }

  return { vertices, normals, uv: geo.uv, indices: geo.indices }
}

/** Translate a geometry by (x, y, z). */
export function translateGeometry(
  geo: MeshGeometry,
  x: number,
  y: number,
  z: number
): MeshGeometry {
  const vertices = new Float32Array(geo.vertices.length)
  for (let i = 0; i < geo.vertices.length; i += 3) {
    vertices[i] = geo.vertices[i] + x
    vertices[i + 1] = geo.vertices[i + 1] + y
    vertices[i + 2] = geo.vertices[i + 2] + z
  }
  return { vertices, normals: geo.normals, uv: geo.uv, indices: geo.indices }
}

function rotationFromUnitVectors(a: Vec3Tuple, b: Vec3Tuple): number[] {
  const vx = a[1] * b[2] - a[2] * b[1]
  const vy = a[2] * b[0] - a[0] * b[2]
  const vz = a[0] * b[1] - a[1] * b[0]
  const c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const s = Math.hypot(vx, vy, vz)
  if (s < 1e-6) {
    if (c > 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1]
    return [1, 0, 0, 0, -1, 0, 0, 0, -1]
  }
  const kx = vx / s
  const ky = vy / s
  const kz = vz / s
  const t = 1 - c
  return [
    t * kx * kx + c,
    t * kx * ky - kz * s,
    t * kx * kz + ky * s,
    t * kx * ky + kz * s,
    t * ky * ky + c,
    t * ky * kz - kx * s,
    t * kx * kz - ky * s,
    t * ky * kz + kx * s,
    t * kz * kz + c,
  ]
}

function applyRotationTranslation(
  geo: MeshGeometry,
  rotation: number[],
  translation: Vec3Tuple
): MeshGeometry {
  const vertices = new Float32Array(geo.vertices.length)
  for (let i = 0; i < geo.vertices.length; i += 3) {
    const x = geo.vertices[i]
    const y = geo.vertices[i + 1]
    const z = geo.vertices[i + 2]
    vertices[i] = rotation[0] * x + rotation[1] * y + rotation[2] * z + translation[0]
    vertices[i + 1] = rotation[3] * x + rotation[4] * y + rotation[5] * z + translation[1]
    vertices[i + 2] = rotation[6] * x + rotation[7] * y + rotation[8] * z + translation[2]
  }
  let normals: Float32Array | undefined
  if (geo.normals) {
    normals = new Float32Array(geo.normals.length)
    for (let i = 0; i < geo.normals.length; i += 3) {
      const x = geo.normals[i]
      const y = geo.normals[i + 1]
      const z = geo.normals[i + 2]
      normals[i] = rotation[0] * x + rotation[1] * y + rotation[2] * z
      normals[i + 1] = rotation[3] * x + rotation[4] * y + rotation[5] * z
      normals[i + 2] = rotation[6] * x + rotation[7] * y + rotation[8] * z
    }
  }
  return { vertices, normals, uv: geo.uv, indices: geo.indices }
}

/** A cylinder spanning two points (the original's `su`). */
export function cylinderBetween(
  a: Vec3Tuple,
  b: Vec3Tuple,
  radiusTop: number,
  radiusBottom = radiusTop,
  segments = 8
): MeshGeometry {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const dz = b[2] - a[2]
  const len = Math.hypot(dx, dy, dz) || 1e-6
  const geo = cylinderGeometry(radiusTop, radiusBottom, len, segments)
  const r = rotationFromUnitVectors([0, 1, 0], [dx / len, dy / len, dz / len])
  const mid: Vec3Tuple = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
  return applyRotationTranslation(geo, r, mid)
}

/** UV sphere with optional non-uniform scale (the original's `Ur`). */
export function sphereGeometry(
  radius: number,
  widthSegments = 14,
  heightSegments = 10,
  scale: Vec3Tuple = [1, 1, 1]
): MeshGeometry {
  const ws = Math.max(3, Math.floor(widthSegments))
  const hs = Math.max(2, Math.floor(heightSegments))
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const grid: number[][] = []
  let index = 0
  for (let iy = 0; iy <= hs; iy++) {
    const row: number[] = []
    const v = iy / hs
    let uOffset = 0
    if (iy === 0) uOffset = 0.5 / ws
    else if (iy === hs) uOffset = -0.5 / ws
    for (let ix = 0; ix <= ws; ix++) {
      const u = ix / ws
      const phi = u * Math.PI * 2
      const theta = v * Math.PI
      const x = -radius * Math.cos(phi) * Math.sin(theta)
      const y = radius * Math.cos(theta)
      const z = radius * Math.sin(phi) * Math.sin(theta)
      positions.push(x * scale[0], y * scale[1], z * scale[2])
      const nx = x / radius
      const ny = y / radius
      const nz = z / radius
      let tx = nx / scale[0]
      let ty = ny / scale[1]
      let tz = nz / scale[2]
      const len = Math.hypot(tx, ty, tz) || 1
      tx /= len
      ty /= len
      tz /= len
      normals.push(tx, ty, tz)
      uvs.push(u + uOffset, 1 - v)
      row.push(index++)
    }
    grid.push(row)
  }
  for (let iy = 0; iy < hs; iy++) {
    for (let ix = 0; ix < ws; ix++) {
      const a = grid[iy][ix + 1]
      const b = grid[iy][ix]
      const c = grid[iy + 1][ix]
      const d = grid[iy + 1][ix + 1]
      if (iy !== 0) indices.push(a, b, d)
      if (iy !== hs - 1) indices.push(b, c, d)
    }
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
    indices,
  }
}

/** Lathe around the Y axis (three.js LatheGeometry). */
export function latheGeometry(
  points: Array<[number, number]>,
  segments = 28
): MeshGeometry {
  const segs = Math.floor(segments)
  const phiLength = Math.PI * 2
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  const normals2d: number[] = []
  let prevX = 0
  let prevY = 0
  for (let i = 0; i < points.length; i++) {
    if (i === 0) {
      const dx = points[1][0] - points[0][0]
      const dy = points[1][1] - points[0][1]
      const nx = dy
      const ny = -dx
      prevX = nx
      prevY = ny
      const len = Math.hypot(nx, ny) || 1
      normals2d.push(nx / len, ny / len)
    } else if (i === points.length - 1) {
      normals2d.push(prevX, prevY)
    } else {
      const dx = points[i + 1][0] - points[i][0]
      const dy = points[i + 1][1] - points[i][1]
      const nx = dy
      const ny = -dx
      const curX = nx
      const curY = ny
      const sx = nx + prevX
      const sy = ny + prevY
      const len = Math.hypot(sx, sy) || 1
      normals2d.push(sx / len, sy / len)
      prevX = curX
      prevY = curY
    }
  }

  for (let i = 0; i <= segs; i++) {
    const phi = (i / segs) * phiLength
    const sin = Math.sin(phi)
    const cos = Math.cos(phi)
    for (let j = 0; j < points.length; j++) {
      const [r, y] = points[j]
      positions.push(r * sin, y, r * cos)
      uvs.push(i / segs, j / (points.length - 1))
      const nx = normals2d[j * 2]
      const ny = normals2d[j * 2 + 1]
      normals.push(nx * sin, ny, nx * cos)
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < points.length - 1; j++) {
      const a = j + i * points.length
      const c = a + points.length
      const e = a + 1
      const d = a + points.length + 1
      indices.push(a, c, e)
      indices.push(d, e, c)
    }
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
    indices,
  }
}

/** Torus in the XY plane (three.js TorusGeometry). */
export function torusGeometry(
  radius: number,
  tube: number,
  radialSegments = 12,
  tubularSegments = 48,
  arc = Math.PI * 2
): MeshGeometry {
  const rs = Math.floor(radialSegments)
  const ts = Math.floor(tubularSegments)
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let j = 0; j <= rs; j++) {
    for (let i = 0; i <= ts; i++) {
      const u = (i / ts) * arc
      const v = (j / rs) * Math.PI * 2
      const cx = (radius + tube * Math.cos(v)) * Math.cos(u)
      const cy = (radius + tube * Math.cos(v)) * Math.sin(u)
      const cz = tube * Math.sin(v)
      positions.push(cx, cy, cz)
      const nx = cx - radius * Math.cos(u)
      const ny = cy - radius * Math.sin(u)
      const nz = cz
      const len = Math.hypot(nx, ny, nz) || 1
      normals.push(nx / len, ny / len, nz / len)
      uvs.push(i / ts, j / rs)
    }
  }
  for (let j = 1; j <= rs; j++) {
    for (let i = 1; i <= ts; i++) {
      const a = (ts + 1) * j + i - 1
      const b = (ts + 1) * (j - 1) + i - 1
      const c = (ts + 1) * (j - 1) + i
      const d = (ts + 1) * j + i
      indices.push(a, b, d)
      indices.push(b, c, d)
    }
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
    indices,
  }
}

/** Flat ring in the XY plane (three.js RingGeometry). */
export function ringGeometry(
  innerRadius: number,
  outerRadius: number,
  thetaSegments = 32,
  phiSegments = 1
): MeshGeometry {
  const ts = Math.max(3, Math.floor(thetaSegments))
  const ps = Math.max(1, Math.floor(phiSegments))
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  let radius = innerRadius
  const radiusStep = (outerRadius - innerRadius) / ps
  for (let j = 0; j <= ps; j++) {
    for (let i = 0; i <= ts; i++) {
      const angle = (i / ts) * Math.PI * 2
      const x = radius * Math.cos(angle)
      const y = radius * Math.sin(angle)
      positions.push(x, y, 0)
      normals.push(0, 0, 1)
      uvs.push((x / outerRadius + 1) / 2, (y / outerRadius + 1) / 2)
    }
    radius += radiusStep
  }
  for (let j = 0; j < ps; j++) {
    const base = j * (ts + 1)
    for (let i = 0; i < ts; i++) {
      const a = i + base
      const c = a + ts + 1
      const d = a + ts + 2
      const e = a + 1
      indices.push(a, c, e)
      indices.push(c, d, e)
    }
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
    indices,
  }
}

/** Cone side wall with height segments (three.js ConeGeometry). */
export function coneGeometry(
  radius: number,
  height: number,
  radialSegments = 32,
  heightSegments = 1,
  openEnded = false
): MeshGeometry {
  const rs = Math.floor(radialSegments)
  const hs = Math.floor(heightSegments)
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const halfHeight = height / 2
  const slope = radius / height
  const grid: number[][] = []
  let index = 0
  for (let iy = 0; iy <= hs; iy++) {
    const row: number[] = []
    const v = iy / hs
    const r = v * radius
    for (let ix = 0; ix <= rs; ix++) {
      const u = ix / rs
      const theta = u * Math.PI * 2
      const sin = Math.sin(theta)
      const cos = Math.cos(theta)
      positions.push(r * sin, -v * height + halfHeight, r * cos)
      const nx = sin
      const ny = slope
      const nz = cos
      const len = Math.hypot(nx, ny, nz) || 1
      normals.push(nx / len, ny / len, nz / len)
      uvs.push(u, 1 - v)
      row.push(index++)
    }
    grid.push(row)
  }
  for (let iy = 0; iy < hs; iy++) {
    for (let ix = 0; ix < rs; ix++) {
      const a = grid[iy][ix]
      const b = grid[iy + 1][ix]
      const c = grid[iy + 1][ix + 1]
      const d = grid[iy][ix + 1]
      if (iy !== 0) indices.push(a, b, d)
      indices.push(b, c, d)
    }
  }
  if (!openEnded) {
    // Bottom cap (the cone's base).
    const base = positions.length / 3
    positions.push(0, -halfHeight, 0)
    normals.push(0, -1, 0)
    uvs.push(0.5, 0.5)
    for (let i = 0; i <= rs; i++) {
      const theta = (i / rs) * Math.PI * 2
      const x = radius * Math.sin(theta)
      const z = radius * Math.cos(theta)
      positions.push(x, -halfHeight, z)
      normals.push(0, -1, 0)
      uvs.push(x / radius * 0.5 + 0.5, z / radius * 0.5 + 0.5)
    }
    for (let i = 0; i < rs; i++) indices.push(base, base + 1 + i, base + 2 + i)
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
    indices,
  }
}

type CurvePoint = [number, number, number]

function sub3(a: CurvePoint, b: CurvePoint): CurvePoint {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
function cross3(a: CurvePoint, b: CurvePoint): CurvePoint {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
}
function dot3(a: CurvePoint, b: CurvePoint): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
function len3(a: CurvePoint): number {
  return Math.hypot(a[0], a[1], a[2])
}
function normalize3(a: CurvePoint): CurvePoint {
  const len = len3(a) || 1
  return [a[0] / len, a[1] / len, a[2] / len]
}
function rotateAxis(v: CurvePoint, axis: CurvePoint, angle: number): CurvePoint {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const k = axis
  const kxv = cross3(k, v)
  const kdv = dot3(k, v)
  return [
    v[0] * c + kxv[0] * s + k[0] * kdv * (1 - c),
    v[1] * c + kxv[1] * s + k[1] * kdv * (1 - c),
    v[2] * c + kxv[2] * s + k[2] * kdv * (1 - c),
  ]
}

class CatmullRomCurve {
  private lengths: number[] | null = null
  constructor(
    private points: CurvePoint[],
    private closed: boolean,
    private tension: number
  ) {}

  getPoint(t: number): CurvePoint {
    const points = this.points
    const l = points.length
    const p = (l - (this.closed ? 0 : 1)) * t
    let intPoint = Math.floor(p)
    let weight = p - intPoint
    if (this.closed) {
      intPoint += intPoint > 0 ? 0 : (Math.floor(Math.abs(intPoint) / l) + 1) * l
    } else if (weight === 0 && intPoint === l - 1) {
      intPoint = l - 2
      weight = 1
    }
    let p0: CurvePoint
    if (this.closed || intPoint > 0) {
      p0 = points[(intPoint - 1) % l]
    } else {
      p0 = [
        2 * points[0][0] - points[1][0],
        2 * points[0][1] - points[1][1],
        2 * points[0][2] - points[1][2],
      ]
    }
    const p1 = points[intPoint % l]
    const p2 = points[(intPoint + 1) % l]
    let p3: CurvePoint
    if (this.closed || intPoint + 2 < l) {
      p3 = points[(intPoint + 2) % l]
    } else {
      p3 = [
        2 * points[l - 1][0] - points[l - 2][0],
        2 * points[l - 1][1] - points[l - 2][1],
        2 * points[l - 1][2] - points[l - 2][2],
      ]
    }
    const c = this.tension
    const out: CurvePoint = [0, 0, 0]
    for (let i = 0; i < 3; i++) {
      const v0 = p1[i]
      const v1 = p2[i]
      const v2 = c * (p2[i] - p0[i])
      const v3 = c * (p3[i] - p1[i])
      const a = v0
      const b = v2
      const cc = -3 * v0 + 3 * v1 - 2 * v2 - v3
      const d = 2 * v0 - 2 * v1 + v2 + v3
      out[i] = a + b * weight + cc * weight * weight + d * weight * weight * weight
    }
    return out
  }

  getLengths(divisions = 200): number[] {
    if (this.lengths) return this.lengths
    const lengths: number[] = [0]
    let prev = this.getPoint(0)
    let sum = 0
    for (let i = 1; i <= divisions; i++) {
      const cur = this.getPoint(i / divisions)
      sum += Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2])
      lengths.push(sum)
      prev = cur
    }
    this.lengths = lengths
    return lengths
  }

  getLength(): number {
    const lengths = this.getLengths()
    return lengths[lengths.length - 1]
  }

  getUtoTmapping(u: number): number {
    const lengths = this.getLengths()
    const target = u * lengths[lengths.length - 1]
    let low = 0
    let high = lengths.length - 1
    while (low <= high) {
      const mid = Math.floor(low + (high - low) / 2)
      const diff = lengths[mid] - target
      if (diff < 0) low = mid + 1
      else if (diff > 0) high = mid - 1
      else {
        high = mid
        break
      }
    }
    const index = high
    if (lengths[index] === target) return index / (lengths.length - 1)
    const prev = lengths[index]
    const next = lengths[index + 1] - prev
    const frac = (target - prev) / next
    return (index + frac) / (lengths.length - 1)
  }

  getPointAt(u: number): CurvePoint {
    return this.getPoint(this.getUtoTmapping(u))
  }

  getTangentAt(u: number): CurvePoint {
    const t1 = Math.max(0, u - 1e-4)
    const t2 = Math.min(1, u + 1e-4)
    const p1 = this.getPointAt(t1)
    const p2 = this.getPointAt(t2)
    return normalize3(sub3(p2, p1))
  }

  computeFrenetFrames(segments: number, closed: boolean) {
    const tangents: CurvePoint[] = []
    const normals: CurvePoint[] = []
    const binormals: CurvePoint[] = []
    for (let i = 0; i <= segments; i++) {
      tangents[i] = this.getTangentAt(i / segments)
    }
    normals[0] = [0, 0, 0]
    binormals[0] = [0, 0, 0]
    let min = Number.MAX_VALUE
    const tx = Math.abs(tangents[0][0])
    const ty = Math.abs(tangents[0][1])
    const tz = Math.abs(tangents[0][2])
    let normal: CurvePoint = [0, 0, 0]
    if (tx <= min) {
      min = tx
      normal = [1, 0, 0]
    }
    if (ty <= min) {
      min = ty
      normal = [0, 1, 0]
    }
    if (tz <= min) {
      normal = [0, 0, 1]
    }
    const vec = normalize3(cross3(tangents[0], normal))
    normals[0] = normalize3(cross3(tangents[0], vec))
    binormals[0] = normalize3(cross3(tangents[0], normals[0]))
    for (let i = 1; i <= segments; i++) {
      normals[i] = [...normals[i - 1]] as CurvePoint
      binormals[i] = [...binormals[i - 1]] as CurvePoint
      const axis = cross3(tangents[i - 1], tangents[i])
      if (len3(axis) > Number.EPSILON) {
        const axisN = normalize3(axis)
        const angle = Math.acos(Math.min(1, Math.max(-1, dot3(tangents[i - 1], tangents[i]))))
        normals[i] = rotateAxis(normals[i], axisN, angle)
      }
      binormals[i] = normalize3(cross3(tangents[i], normals[i]))
    }
    if (closed) {
      let angle = Math.acos(Math.min(1, Math.max(-1, dot3(normals[0], normals[segments]))))
      angle /= segments
      if (dot3(tangents[0], cross3(normals[0], normals[segments])) > 0) angle = -angle
      for (let i = 1; i <= segments; i++) {
        normals[i] = rotateAxis(normals[i], tangents[i], angle * i)
        binormals[i] = normalize3(cross3(tangents[i], normals[i]))
      }
    }
    return { tangents, normals, binormals }
  }
}

/** Tube along a Catmull-Rom spline (the original's `tubeGeometry`). */
export function tubeGeometry(
  points: Array<[number, number, number]>,
  radius = 0.03,
  radialSegments = 8,
  closed = false,
  tension = 0
): MeshGeometry {
  const curve = new CatmullRomCurve(points, closed, tension)
  const length = curve.getLength()
  const tubularSegments = Math.min(
    400,
    Math.max(2, Math.ceil(length / Math.max(0.08, radius * 3)))
  )
  const frames = curve.computeFrenetFrames(tubularSegments, closed)
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  for (let i = 0; i <= tubularSegments; i++) {
    const point = curve.getPointAt(i / tubularSegments)
    const n = frames.normals[i]
    const b = frames.binormals[i]
    for (let j = 0; j <= radialSegments; j++) {
      const v = (j / radialSegments) * Math.PI * 2
      const sin = Math.sin(v)
      const cos = -Math.cos(v)
      const nx = cos * n[0] + sin * b[0]
      const ny = cos * n[1] + sin * b[1]
      const nz = cos * n[2] + sin * b[2]
      const len = Math.hypot(nx, ny, nz) || 1
      const ux = nx / len
      const uy = ny / len
      const uz = nz / len
      normals.push(ux, uy, uz)
      positions.push(point[0] + radius * ux, point[1] + radius * uy, point[2] + radius * uz)
    }
  }
  for (let i = 1; i <= tubularSegments; i++) {
    for (let j = 1; j <= radialSegments; j++) {
      const a = (radialSegments + 1) * (i - 1) + (j - 1)
      const b = (radialSegments + 1) * i + (j - 1)
      const c = (radialSegments + 1) * i + j
      const d = (radialSegments + 1) * (i - 1) + j
      indices.push(a, b, d)
      indices.push(b, c, d)
    }
  }
  for (let i = 0; i <= tubularSegments; i++) {
    for (let j = 0; j <= radialSegments; j++) {
      uvs.push((i / tubularSegments) * length, (j / radialSegments) * Math.PI * 2 * radius)
    }
  }
  return {
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    uv: new Float32Array(uvs),
    indices,
  }
}
