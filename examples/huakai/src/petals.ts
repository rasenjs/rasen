/**
 * Floating petals — 26 small flat ellipsoids drifting up and sideways.
 *
 * Port of the original's instanced icosahedron mesh: each petal loops on a
 * 1/0.175 s cycle, rising 3.4 units while drifting across the yard. The
 * scene renders one `<mesh>` per petal with reactive transforms.
 */

import { srgbToLinear } from '@rasenjs/gfx'
import { icosahedron } from './env'

export const PETAL_COUNT = 26

/** Per-petal phase constants (the original's `xe` table). */
export const PETALS = Array.from({ length: PETAL_COUNT }, (_, i) => ({
  x: Math.sin(i * 3.013),
  p: i * 0.776,
  z: Math.sin(i * 26.13),
}))

/** Unit icosahedron (detail 0) — the petal body. */
export const PETAL_GEO = icosahedron(0)

/** #ff9879 in linear space, as a `fill` hex string. */
export const PETAL_FILL = (() => {
  const [r, g, b] = srgbToLinear(0xff9879)
  const to = (v: number): string => Math.round(v * 255).toString(16).padStart(2, '0')
  return `#${to(r)}${to(g)}${to(b)}`
})()
