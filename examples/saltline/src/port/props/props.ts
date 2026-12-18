/**
 * Prop factory / public entry point for building named props.
 *
 * `buildProp(name, opts)` returns merged geometry per material (with vertex
 * colours), decal placements, local colliders and footprint. Unknown names
 * fall back to a plain box sized from `PROP_SIZES`, matching the original
 * `src/world/props/props.js`.
 */

import { boxGeometry, toMeshGeometry } from './geometry.ts'
import { PROP_BUILDERS, PROP_SIZES } from './registry.ts'
import './register'
import type { SurfaceGeometry } from '../../materials/index.ts'
import type { PropOptions, PropResult } from './types'

/**
 * Build a prop by name.
 *
 * Looks up the registered builder and catches failures, falling back to a
 * plain box from `PROP_SIZES` when the name is unknown or the builder throws.
 * @param name Registered prop name (e.g. `container40`, `barrel`).
 * @param opts Builder-specific options (seed, colour, doors, …).
 */
export function buildProp(name: string, opts: PropOptions = {}): PropResult {
  const builder = PROP_BUILDERS[name]
  if (builder) {
    try {
      const result = builder(opts)
      if (result) return result
    } catch (err) {
      console.error(`[props] builder "${name}" threw`, err)
    }
  }
  const size = PROP_SIZES[name] || [1, 1, 1, 'concrete', 'concrete']
  if (!PROP_SIZES[name]) console.warn(`[props] unknown prop "${name}"`)
  const geo = boxGeometry(size[0], size[1], size[2], 'bottom')
  return {
    parts: [{ material: size[3], geometry: toMeshGeometry(geo) as SurfaceGeometry }],
    decals: [],
    size: [size[0], size[1], size[2]],
    colliders: [
      {
        min: [-size[0] / 2, 0, -size[2] / 2],
        max: [size[0] / 2, size[1], size[2] / 2],
        surface: size[4],
      },
    ],
  }
}

/** List all known prop names (the keys of `PROP_SIZES`). */
export function propNames(): string[] {
  return Object.keys(PROP_SIZES)
}

/** Whether `name` exists in the prop catalog. */
export function hasProp(name: string): boolean {
  return !!PROP_SIZES[name]
}

/** Create a lightweight handle exposing `names()`, `has(name)` and `build(name, opts)`. */
export function createProps(): {
  names: () => string[]
  has: (name: string) => boolean
  build: (name: string, opts?: PropOptions) => PropResult
} {
  return { names: propNames, has: hasProp, build: buildProp }
}

/** Re-exported footprint/material catalog from `./registry`. */
export { PROP_SIZES }
/** Public prop data types re-exported for convenience. */
export type { PropOptions, PropResult, PropPart, PropCollider, PropMaterial } from './types'
