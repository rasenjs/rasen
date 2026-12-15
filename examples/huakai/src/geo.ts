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
