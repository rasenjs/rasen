/**
 * Procedural geometry builders — the original's `src/core/geometry.js`,
 * producing the flat `MeshGeometry` arrays the Rasen `<mesh>` component
 * consumes.
 *
 * UVs are world-space (metres) so a tiling material maps consistently across
 * boxes of different sizes — the same convention the original uses.
 */

import type { MeshGeometry } from '@rasenjs/gfx'

/** Re-exported mesh geometry type consumed by the scene components. */
export type { MeshGeometry }

/** Vertical pivot of a primitive: centred on its origin or sitting on y = 0. */
export type Anchor = 'center' | 'bottom'

/** A box with per-face normals and world-space UVs. */
export function boxGeometry(
  width: number,
  height: number,
  depth: number,
  anchor: Anchor = 'center'
): MeshGeometry {
  const hw = width / 2
  const hh = height / 2
  const hd = depth / 2
  const yOffset = anchor === 'bottom' ? hh : 0

  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []

  // Each face: origin corner + two edge vectors + normal.
  const faces: Array<{
    normal: [number, number, number]
    origin: [number, number, number]
    edgeU: [number, number, number]
    edgeV: [number, number, number]
  }> = [
    // +X
    { normal: [1, 0, 0], origin: [hw, -hh, hd], edgeU: [0, 0, -depth], edgeV: [0, height, 0] },
    // -X
    { normal: [-1, 0, 0], origin: [-hw, -hh, -hd], edgeU: [0, 0, depth], edgeV: [0, height, 0] },
    // +Y
    { normal: [0, 1, 0], origin: [-hw, hh, hd], edgeU: [width, 0, 0], edgeV: [0, 0, -depth] },
    // -Y
    { normal: [0, -1, 0], origin: [-hw, -hh, -hd], edgeU: [width, 0, 0], edgeV: [0, 0, depth] },
    // +Z
    { normal: [0, 0, 1], origin: [-hw, -hh, hd], edgeU: [width, 0, 0], edgeV: [0, height, 0] },
    // -Z
    { normal: [0, 0, -1], origin: [hw, -hh, -hd], edgeU: [-width, 0, 0], edgeV: [0, height, 0] },
  ]

  for (const face of faces) {
    const base = vertices.length / 3
    const corners: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]
    for (const [cornerU, cornerV] of corners) {
      vertices.push(
        face.origin[0] + face.edgeU[0] * cornerU + face.edgeV[0] * cornerV,
        face.origin[1] + face.edgeU[1] * cornerU + face.edgeV[1] * cornerV + yOffset,
        face.origin[2] + face.edgeU[2] * cornerU + face.edgeV[2] * cornerV
      )
      normals.push(face.normal[0], face.normal[1], face.normal[2])
      // World-space UV: project the position onto the face's tangent plane.
      const px = face.origin[0] + face.edgeU[0] * cornerU + face.edgeV[0] * cornerV
      const py = face.origin[1] + face.edgeU[1] * cornerU + face.edgeV[1] * cornerV
      const pz = face.origin[2] + face.edgeU[2] * cornerU + face.edgeV[2] * cornerV
      const absNx = Math.abs(face.normal[0])
      const absNy = Math.abs(face.normal[1])
      if (absNx > 0.5) uv.push(pz, py)
      else if (absNy > 0.5) uv.push(px, pz)
      else uv.push(px, py)
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

/** A box with chamfered edges — the original's `beveledBoxGeometry`. */
export function beveledBoxGeometry(
  width: number,
  height: number,
  depth: number,
  bevel = 0.02,
  anchor: Anchor = 'center'
): MeshGeometry {
  const b = Math.min(bevel, width / 2 - 1e-4, height / 2 - 1e-4, depth / 2 - 1e-4)
  const hw = width / 2
  const hh = height / 2
  const hd = depth / 2
  const yOffset = anchor === 'bottom' ? hh : 0

  // Build a 3x3x3 grid box and push the corner vertices inward along the
  // diagonal, then recompute the normals from the displaced position.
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
    normal: [number, number, number]
    origin: [number, number, number]
    edgeU: [number, number, number]
    edgeV: [number, number, number]
  }> = [
    { normal: [1, 0, 0], origin: [hw, -hh, hd], edgeU: [0, 0, -depth], edgeV: [0, height, 0] },
    { normal: [-1, 0, 0], origin: [-hw, -hh, -hd], edgeU: [0, 0, depth], edgeV: [0, height, 0] },
    { normal: [0, 1, 0], origin: [-hw, hh, hd], edgeU: [width, 0, 0], edgeV: [0, 0, -depth] },
    { normal: [0, -1, 0], origin: [-hw, -hh, -hd], edgeU: [width, 0, 0], edgeV: [0, 0, depth] },
    { normal: [0, 0, 1], origin: [-hw, -hh, hd], edgeU: [width, 0, 0], edgeV: [0, height, 0] },
    { normal: [0, 0, -1], origin: [hw, -hh, -hd], edgeU: [-width, 0, 0], edgeV: [0, height, 0] },
  ]

  for (const face of faces) {
    const base = vertices.length / 3
    const corners: Array<[number, number]> = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]
    for (const [cornerU, cornerV] of corners) {
      let x = face.origin[0] + face.edgeU[0] * cornerU + face.edgeV[0] * cornerV
      let y = face.origin[1] + face.edgeU[1] * cornerU + face.edgeV[1] * cornerV
      let z = face.origin[2] + face.edgeU[2] * cornerU + face.edgeV[2] * cornerV
      const snappedX = snap(x, hw)
      const snappedY = snap(y, hh)
      const snappedZ = snap(z, hd)
      // Inner box corner: the point is pushed outward from it by the bevel.
      const innerX = Math.max(-(hw - b), Math.min(hw - b, snappedX))
      const innerY = Math.max(-(hh - b), Math.min(hh - b, snappedY))
      const innerZ = Math.max(-(hd - b), Math.min(hd - b, snappedZ))
      const dx = snappedX - innerX
      const dy = snappedY - innerY
      const dz = snappedZ - innerZ
      const len = Math.hypot(dx, dy, dz)
      if (len > 1e-5) {
        const nx = dx / len
        const ny = dy / len
        const nz = dz / len
        x = innerX + nx * b
        y = innerY + ny * b
        z = innerZ + nz * b
        normals.push(nx, ny, nz)
      } else {
        normals.push(face.normal[0], face.normal[1], face.normal[2])
      }
      vertices.push(x, y + yOffset, z)
      const absNx = Math.abs(face.normal[0])
      const absNy = Math.abs(face.normal[1])
      if (absNx > 0.5) uv.push(z, y)
      else if (absNy > 0.5) uv.push(x, z)
      else uv.push(x, y)
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }

  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

/** A cylinder with world-space UVs — the original's `cylinderGeometry`. */
export function cylinderGeometry(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  segments = 16,
  open = false,
  anchor: Anchor = 'center'
): MeshGeometry {
  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  const yOffset = anchor === 'bottom' ? height / 2 : 0
  const half = height / 2
  const circumference = Math.PI * (radiusTop + radiusBottom)

  // Side wall.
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
    vertices.push(radiusTop * cos, half + yOffset, radiusTop * sin)
    normals.push(nx, ny, nz)
    uv.push(t * circumference, half)
    vertices.push(radiusBottom * cos, -half + yOffset, radiusBottom * sin)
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

  if (!open) {
    // Top cap.
    if (radiusTop > 0) {
      const base = vertices.length / 3
      vertices.push(0, half + yOffset, 0)
      normals.push(0, 1, 0)
      uv.push(0, 0)
      for (let i = 0; i <= segments; i++) {
        const angle = (i / segments) * Math.PI * 2
        const x = Math.cos(angle) * radiusTop
        const z = Math.sin(angle) * radiusTop
        vertices.push(x, half + yOffset, z)
        normals.push(0, 1, 0)
        uv.push(x, z)
      }
      for (let i = 0; i < segments; i++) indices.push(base, base + 1 + i, base + 2 + i)
    }
    // Bottom cap.
    if (radiusBottom > 0) {
      const base = vertices.length / 3
      vertices.push(0, -half + yOffset, 0)
      normals.push(0, -1, 0)
      uv.push(0, 0)
      for (let i = 0; i <= segments; i++) {
        const angle = (i / segments) * Math.PI * 2
        const x = Math.cos(angle) * radiusBottom
        const z = Math.sin(angle) * radiusBottom
        vertices.push(x, -half + yOffset, z)
        normals.push(0, -1, 0)
        uv.push(x, z)
      }
      for (let i = 0; i < segments; i++) indices.push(base, base + 2 + i, base + 1 + i)
    }
  }

  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}

/** A flat quad on the XZ plane (used for the ground, decals, etc.). */
export function planeGeometry(width: number, depth: number, y = 0): MeshGeometry {
  const hw = width / 2
  const hd = depth / 2
  return {
    vertices: new Float32Array([-hw, y, hd, hw, y, hd, hw, y, -hd, -hw, y, -hd]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    // Match three's PlaneGeometry: UVs span 0..1 across the plane (the
    // material's tile size is applied in the surface shader).
    uv: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: [0, 1, 2, 0, 2, 3],
  }
}

/** Merge several geometries into one (positions, normals, UVs, indices). */
export function mergeGeometries(geos: MeshGeometry[]): MeshGeometry {
  let vertexCount = 0
  let indexCount = 0
  for (const geo of geos) {
    vertexCount += geo.vertices.length / 3
    indexCount += geo.indices?.length ?? geo.vertices.length / 3
  }
  const vertices = new Float32Array(vertexCount * 3)
  const normals = new Float32Array(vertexCount * 3)
  const uv = new Float32Array(vertexCount * 2)
  const indices: number[] = []
  let vOffset = 0
  for (const geo of geos) {
    const count = geo.vertices.length / 3
    vertices.set(geo.vertices, vOffset * 3)
    if (geo.normals) normals.set(geo.normals, vOffset * 3)
    if (geo.uv) uv.set(geo.uv, vOffset * 2)
    if (geo.indices) {
      for (const index of geo.indices) indices.push(index + vOffset)
    } else {
      for (let i = 0; i < count; i++) indices.push(vOffset + i)
    }
    vOffset += count
  }
  return { vertices, normals, uv, indices }
}

/**
 * Expand an indexed geometry into a flat triangle list. The material pass has
 * no index buffer, so any geometry drawn through `<surface>` must be in
 * triangle order.
 */
export function triangulate(geo: MeshGeometry): MeshGeometry {
  if (!geo.indices) return geo
  const indices = geo.indices
  const count = indices.length
  const vertices = new Float32Array(count * 3)
  const normals = geo.normals ? new Float32Array(count * 3) : undefined
  const uv = geo.uv ? new Float32Array(count * 2) : undefined
  for (let i = 0; i < count; i++) {
    const sourceIndex = indices[i]
    vertices[i * 3] = geo.vertices[sourceIndex * 3]
    vertices[i * 3 + 1] = geo.vertices[sourceIndex * 3 + 1]
    vertices[i * 3 + 2] = geo.vertices[sourceIndex * 3 + 2]
    if (normals && geo.normals) {
      normals[i * 3] = geo.normals[sourceIndex * 3]
      normals[i * 3 + 1] = geo.normals[sourceIndex * 3 + 1]
      normals[i * 3 + 2] = geo.normals[sourceIndex * 3 + 2]
    }
    if (uv && geo.uv) {
      uv[i * 2] = geo.uv[sourceIndex * 2]
      uv[i * 2 + 1] = geo.uv[sourceIndex * 2 + 1]
    }
  }
  return { vertices, normals, uv }
}

/** Apply a 4x4 column-major matrix to a geometry's positions and normals. */
export function transformGeometry(
  geo: MeshGeometry,
  matrix: ArrayLike<number>
): MeshGeometry {
  const m = matrix
  const vertices = new Float32Array(geo.vertices.length)
  const normals = geo.normals ? new Float32Array(geo.normals.length) : undefined
  for (let i = 0; i < geo.vertices.length; i += 3) {
    const x = geo.vertices[i]
    const y = geo.vertices[i + 1]
    const z = geo.vertices[i + 2]
    vertices[i] = m[0] * x + m[4] * y + m[8] * z + m[12]
    vertices[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
    vertices[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
    if (normals && geo.normals) {
      const nx = geo.normals[i]
      const ny = geo.normals[i + 1]
      const nz = geo.normals[i + 2]
      const tx = m[0] * nx + m[4] * ny + m[8] * nz
      const ty = m[1] * nx + m[5] * ny + m[9] * nz
      const tz = m[2] * nx + m[6] * ny + m[10] * nz
      const len = Math.hypot(tx, ty, tz) || 1
      normals[i] = tx / len
      normals[i + 1] = ty / len
      normals[i + 2] = tz / len
    }
  }
  return { vertices, normals, uv: geo.uv, indices: geo.indices }
}
