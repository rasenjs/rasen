/**
 * UV-scaled geometry helpers for the material showcase — the original's `MA`
 * (sphere) and `c1` (plane) builders from `src/render/materials/showcase.js`.
 *
 * The surface shader divides UVs by the set's world-space tile size, so the
 * showcase scales UVs by the geometry's real dimensions (metres) instead of
 * the default 0..1 range.
 */

import type { MeshGeometry } from '../tools/geometry.ts'

/**
 * A `MeshGeometry` that may also carry per-vertex colours (the original's
 * `color` attribute, 3 or 4 floats per vertex). Props and level builders
 * produce this shape; `<Surface>` multiplies the albedo by it when present.
 */
export interface SurfaceGeometry extends MeshGeometry {
  vertexColors?: Float32Array
}

/**
 * Merge several geometries into one, preserving vertex colours.
 *
 * The shared `mergeGeometries` in `src/geometry.ts` predates vertex colours
 * and drops them. This local version mirrors the original's
 * `mergeGeometryParts`: if any input carries colours, every input gets a
 * colour array (white for the ones without), and 3-component colours are
 * widened to 4 with alpha 1 when mixed with 4-component colours.
 */
export function mergeSurfaceGeometries(geos: SurfaceGeometry[]): SurfaceGeometry {
  const hasColor = geos.some((geo) => geo.vertexColors && geo.vertexColors.length > 0)
  let colorComponents = 0
  if (hasColor) {
    for (const geo of geos) {
      if (!geo.vertexColors || geo.vertexColors.length === 0) continue
      const count = geo.vertices.length / 3
      if (count > 0 && geo.vertexColors.length === count * 4) colorComponents = 4
    }
    if (colorComponents === 0) colorComponents = 3
  }

  let vertexCount = 0
  let indexCount = 0
  for (const geo of geos) {
    const count = geo.vertices.length / 3
    vertexCount += count
    indexCount += geo.indices ? geo.indices.length : count
  }

  const vertices = new Float32Array(vertexCount * 3)
  const normals = new Float32Array(vertexCount * 3)
  const uv = new Float32Array(vertexCount * 2)
  const vertexColors = hasColor ? new Float32Array(vertexCount * colorComponents) : undefined
  const indices: number[] = []
  let vOffset = 0

  for (const geo of geos) {
    const count = geo.vertices.length / 3
    vertices.set(geo.vertices, vOffset * 3)
    if (geo.normals) normals.set(geo.normals, vOffset * 3)
    if (geo.uv) uv.set(geo.uv, vOffset * 2)
    if (vertexColors) {
      const src = geo.vertexColors
      const srcComponents = src && count > 0 ? Math.round(src.length / count) : 0
      for (let vertex = 0; vertex < count; vertex++) {
        const dst = (vOffset + vertex) * colorComponents
        if (src && srcComponents > 0) {
          for (let component = 0; component < colorComponents; component++) {
            vertexColors[dst + component] =
              component < srcComponents
                ? src[vertex * srcComponents + component]
                : 1
          }
        } else {
          for (let component = 0; component < colorComponents; component++) {
            vertexColors[dst + component] = 1
          }
        }
      }
    }
    if (geo.indices) {
      for (const index of geo.indices) indices.push(index + vOffset)
    } else {
      for (let i = 0; i < count; i++) indices.push(vOffset + i)
    }
    vOffset += count
  }

  return { vertices, normals, uv, vertexColors, indices }
}

/**
 * Expand an indexed geometry into a flat triangle list, preserving vertex
 * colours. The shared `triangulate` in `src/geometry.ts` predates vertex
 * colours and drops them, so `<Surface>` uses this local version.
 */
export function triangulateSurface(geo: SurfaceGeometry): SurfaceGeometry {
  if (!geo.indices) return geo
  const indices = geo.indices
  const count = indices.length
  const vertexCount = geo.vertices.length / 3
  const colorComponents =
    geo.vertexColors && vertexCount > 0
      ? Math.round(geo.vertexColors.length / vertexCount)
      : 0
  const vertices = new Float32Array(count * 3)
  const normals = geo.normals ? new Float32Array(count * 3) : undefined
  const uv = geo.uv ? new Float32Array(count * 2) : undefined
  const vertexColors =
    geo.vertexColors && colorComponents > 0
      ? new Float32Array(count * colorComponents)
      : undefined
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
    if (vertexColors && geo.vertexColors) {
      for (let component = 0; component < colorComponents; component++) {
        vertexColors[i * colorComponents + component] =
          geo.vertexColors[sourceIndex * colorComponents + component]
      }
    }
  }
  return { vertices, normals, uv, vertexColors }
}

/**
 * A plane with world-space UVs.
 *
 * `horizontal = false` builds an XY plane facing +Z (the original's
 * `PlaneGeometry(w, h)`); `horizontal = true` builds the same plane rotated
 * -90° about X, i.e. an XZ plane facing +Y.
 */
export function uvPlaneGeometry(width: number, height: number, horizontal: boolean): MeshGeometry {
  const hw = width / 2
  const hh = height / 2
  const vertices = horizontal
    ? new Float32Array([-hw, 0, hh, hw, 0, hh, hw, 0, -hh, -hw, 0, -hh])
    : new Float32Array([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0])
  const normals = horizontal
    ? new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])
    : new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])
  const uv = new Float32Array([0, 0, width, 0, width, height, 0, height])
  return { vertices, normals, uv, indices: [0, 1, 2, 0, 2, 3] }
}

/**
 * A UV sphere matching three.js `SphereGeometry(radius, widthSegments,
 * heightSegments)` with UVs scaled by the circumference (2πr) and the
 * meridian length (πr), like the original's `MA`.
 */
export function uvSphereGeometry(
  radius: number,
  widthSegments = 48,
  heightSegments = 32
): MeshGeometry {
  const vertices: number[] = []
  const normals: number[] = []
  const uv: number[] = []
  const indices: number[] = []
  const uScale = 2 * Math.PI * radius
  const vScale = Math.PI * radius

  for (let iy = 0; iy <= heightSegments; iy++) {
    const v = iy / heightSegments
    const theta = v * Math.PI
    const sinTheta = Math.sin(theta)
    const cosTheta = Math.cos(theta)
    for (let ix = 0; ix <= widthSegments; ix++) {
      const u = ix / widthSegments
      const phi = u * Math.PI * 2
      const x = -radius * Math.cos(phi) * sinTheta
      const y = radius * cosTheta
      const z = radius * Math.sin(phi) * sinTheta
      vertices.push(x, y, z)
      normals.push(x / radius, y / radius, z / radius)
      uv.push(u * uScale, (1 - v) * vScale)
    }
  }

  const rowStride = widthSegments + 1
  for (let iy = 0; iy < heightSegments; iy++) {
    for (let ix = 0; ix < widthSegments; ix++) {
      // Triangle corners: top row (b, a) and bottom row (c, d).
      const topRight = iy * rowStride + ix + 1
      const topLeft = iy * rowStride + ix
      const bottomLeft = (iy + 1) * rowStride + ix
      const bottomRight = (iy + 1) * rowStride + ix + 1
      if (iy !== 0) indices.push(topRight, topLeft, bottomRight)
      if (iy !== heightSegments - 1) indices.push(topLeft, bottomLeft, bottomRight)
    }
  }

  return {
    vertices: new Float32Array(vertices),
    normals: new Float32Array(normals),
    uv: new Float32Array(uv),
    indices,
  }
}
