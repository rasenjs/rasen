/**
 * Geometry helpers — merge / transform / normals for the board builders.
 *
 * Everything is plain Float32Array data so it can be handed straight to the
 * `<mesh>` component (vertices + normals + vertexColors).
 */

export interface Geo {
  vertices: Float32Array
  normals?: Float32Array
  colors?: Float32Array
  uv?: Float32Array
  indices?: Uint32Array
}

/** Merge geometries into one (positions, normals, colours, indices). */
export function mergeGeos(geos: Geo[]): Geo {
  let vCount = 0
  let iCount = 0
  let hasNormals = true
  let hasColors = true
  for (const g of geos) {
    vCount += g.vertices.length / 3
    iCount += g.indices ? g.indices.length : g.vertices.length / 3
    if (!g.normals) hasNormals = false
    if (!g.colors) hasColors = false
  }
  const vertices = new Float32Array(vCount * 3)
  const normals = hasNormals ? new Float32Array(vCount * 3) : undefined
  const colors = hasColors ? new Float32Array(vCount * 3) : undefined
  const indices = new Uint32Array(iCount)
  let vOff = 0
  let iOff = 0
  for (const g of geos) {
    const n = g.vertices.length / 3
    vertices.set(g.vertices, vOff * 3)
    if (normals && g.normals) normals.set(g.normals, vOff * 3)
    if (colors && g.colors) colors.set(g.colors, vOff * 3)
    if (g.indices) {
      for (let i = 0; i < g.indices.length; i++) indices[iOff + i] = g.indices[i] + vOff
      iOff += g.indices.length
    } else {
      for (let i = 0; i < n; i++) indices[iOff + i] = vOff + i
      iOff += n
    }
    vOff += n
  }
  return { vertices, normals, colors, indices }
}

/** Apply a 4x4 column-major matrix to a geometry's positions and normals. */
export function transformGeo(g: Geo, m: Float32Array | number[]): Geo {
  const vertices = new Float32Array(g.vertices.length)
  for (let i = 0; i < g.vertices.length; i += 3) {
    const x = g.vertices[i], y = g.vertices[i + 1], z = g.vertices[i + 2]
    vertices[i] = m[0] * x + m[4] * y + m[8] * z + m[12]
    vertices[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
    vertices[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
  }
  let normals: Float32Array | undefined
  if (g.normals) {
    normals = new Float32Array(g.normals.length)
    for (let i = 0; i < g.normals.length; i += 3) {
      const x = g.normals[i], y = g.normals[i + 1], z = g.normals[i + 2]
      const nx = m[0] * x + m[4] * y + m[8] * z
      const ny = m[1] * x + m[5] * y + m[9] * z
      const nz = m[2] * x + m[6] * y + m[10] * z
      const len = Math.hypot(nx, ny, nz) || 1
      normals[i] = nx / len
      normals[i + 1] = ny / len
      normals[i + 2] = nz / len
    }
  }
  return { vertices, normals, colors: g.colors, indices: g.indices }
}

/** Multiply a colour into a geometry's vertex colours (or create them). */
export function tintGeo(g: Geo, r: number, gr: number, b: number): Geo {
  const n = g.vertices.length / 3
  const colors = g.colors ? new Float32Array(g.colors) : new Float32Array(n * 3).fill(1)
  for (let i = 0; i < n; i++) {
    colors[i * 3] *= r
    colors[i * 3 + 1] *= gr
    colors[i * 3 + 2] *= b
  }
  return { ...g, colors }
}

/**
 * Expand an indexed geometry to non-indexed triangles with per-face normals.
 *
 * The original renders the flagstones with `flatShading: true`; the GLB's
 * normals are smooth (averaged across the bevel), which tilts the top face's
 * normal and darkens it. Flat-shading the geometry reproduces the original's
 * per-face lighting.
 */
export function flatShade(g: Geo): Geo {
  const idx = g.indices
  const triCount = idx ? idx.length / 3 : g.vertices.length / 9
  const vertices = new Float32Array(triCount * 9)
  const normals = new Float32Array(triCount * 9)
  const colors = g.colors ? new Float32Array(triCount * 9) : undefined
  const uv = g.uv ? new Float32Array(triCount * 6) : undefined
  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx[t * 3] : t * 3
    const i1 = idx ? idx[t * 3 + 1] : t * 3 + 1
    const i2 = idx ? idx[t * 3 + 2] : t * 3 + 2
    const ax = g.vertices[i0 * 3], ay = g.vertices[i0 * 3 + 1], az = g.vertices[i0 * 3 + 2]
    const bx = g.vertices[i1 * 3], by = g.vertices[i1 * 3 + 1], bz = g.vertices[i1 * 3 + 2]
    const cx = g.vertices[i2 * 3], cy = g.vertices[i2 * 3 + 1], cz = g.vertices[i2 * 3 + 2]
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az
    let nx = e1y * e2z - e1z * e2y
    let ny = e1z * e2x - e1x * e2z
    let nz = e1x * e2y - e1y * e2x
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len; ny /= len; nz /= len
    const o = t * 9
    vertices[o] = ax; vertices[o + 1] = ay; vertices[o + 2] = az
    vertices[o + 3] = bx; vertices[o + 4] = by; vertices[o + 5] = bz
    vertices[o + 6] = cx; vertices[o + 7] = cy; vertices[o + 8] = cz
    for (let k = 0; k < 3; k++) {
      normals[o + k * 3] = nx
      normals[o + k * 3 + 1] = ny
      normals[o + k * 3 + 2] = nz
    }
    if (colors && g.colors) {
      for (let k = 0; k < 3; k++) {
        const src = (k === 0 ? i0 : k === 1 ? i1 : i2) * 3
        colors[o + k * 3] = g.colors[src]
        colors[o + k * 3 + 1] = g.colors[src + 1]
        colors[o + k * 3 + 2] = g.colors[src + 2]
      }
    }
    if (uv && g.uv) {
      for (let k = 0; k < 3; k++) {
        const src = (k === 0 ? i0 : k === 1 ? i1 : i2) * 2
        uv[t * 6 + k * 2] = g.uv[src]
        uv[t * 6 + k * 2 + 1] = g.uv[src + 1]
      }
    }
  }
  return { vertices, normals, colors, uv }
}

/** Compute smooth vertex normals from positions + indices. */
export function computeNormals(vertices: Float32Array, indices: Uint32Array): Float32Array {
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

/** Build a 4x4 column-major matrix from translation / rotationY / scale. */
export function trs(
  tx: number, ty: number, tz: number,
  ry: number,
  sx: number, sy: number, sz: number
): Float32Array {
  const c = Math.cos(ry), s = Math.sin(ry)
  return new Float32Array([
    c * sx, 0, -s * sx, 0,
    0, sy, 0, 0,
    s * sz, 0, c * sz, 0,
    tx, ty, tz, 1,
  ])
}
