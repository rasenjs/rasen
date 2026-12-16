/**
 * Route and path marker assets — the green dots that show where the gardener
 * can walk (route toggle) and the path preview under the pointer.
 *
 * Port of the original's `H0` marker meshes: a yellow 0.88×0.88 plane plus a
 * green ring for reachable cells, and a green disc plus a larger ring for the
 * path end. The scene renders one `<mesh>` per marker with reactive x/z.
 */

import { srgbToLinear } from '@rasenjs/gfx'
import type { Geo } from './geo'

function linear(hex: number): string {
  const [r, g, b] = srgbToLinear(hex)
  const to = (v: number): string => Math.round(v * 255).toString(16).padStart(2, '0')
  return `#${to(r)}${to(g)}${to(b)}`
}

export const ROUTE_PLANE_FILL = linear(0xffe88b)
export const ROUTE_RING_FILL = linear(0x377552)
export const PATH_DOT_FILL = linear(0x14885e)
export const PATH_END_FILL = linear(0x11724b)

/** A 0.88×0.88 quad in the XZ plane. */
export const DOT_PLANE: Geo = {
  vertices: new Float32Array([
    -0.44, 0, -0.44,
    0.44, 0, -0.44,
    0.44, 0, 0.44,
    -0.44, 0, 0.44,
  ]),
  indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
}

/** A flat ring (annulus) in the XZ plane. */
function ring(inner: number, outer: number, segments: number): Geo {
  const vertices: number[] = []
  const indices: number[] = []
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2
    const cs = Math.cos(a), sn = Math.sin(a)
    vertices.push(cs * inner, 0, sn * inner, cs * outer, 0, sn * outer)
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2
    indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) }
}

/** A flat disc in the XZ plane. */
function disc(radius: number, segments: number): Geo {
  const vertices: number[] = [0, 0, 0]
  const indices: number[] = []
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2
    vertices.push(Math.cos(a) * radius, 0, Math.sin(a) * radius)
  }
  for (let i = 0; i < segments; i++) indices.push(0, i + 1, i + 2)
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) }
}

export const DOT_RING = ring(0.052, 0.09, 16)
export const DOT_DISC = disc(0.104, 16)
export const DOT_END = ring(0.253, 0.309, 24)
