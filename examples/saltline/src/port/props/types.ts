/**
 * Public types for the props module.
 *
 * A prop is pure data: merged geometry per material (ready for `<Surface>`),
 * decal/label placements, local-space AABB colliders and its footprint. The
 * level module can place a prop by transforming each part's geometry and
 * offsetting the colliders and decals.
 */

import type { DecalTexture, SurfaceGeometry } from '../../materials/index.ts'
import type { MaterialSpec } from '../../materials/index.ts'

/** Either a catalog material name or a fully resolved material specification. */
export type PropMaterial = string | MaterialSpec

/** A merged geometry part rendered with a single material. */
export interface PropPart {
  material: PropMaterial
  geometry: SurfaceGeometry
}

/** Axis-aligned collider box in prop-local space (y = 0 is the ground plane). */
export interface PropCollider {
  min: [number, number, number]
  max: [number, number, number]
  surface: string
  bulletOnly?: boolean
}

/** A decal/label placement in prop-local space (quad centred at x/y/z). */
export interface PropDecal {
  texture: DecalTexture
  x: number
  y: number
  z: number
  rotationX?: number
  rotationY?: number
  rotationZ?: number
  width: number
  height: number
}

/** Point light emitted by a prop (for example the relay node lamp), in prop-local space. */
export interface PropLamp {
  x: number
  y: number
  z: number
  color?: number
  intensity?: number
}

/** Output of a prop builder: merged parts, colliders, footprint and optional metadata. */
export interface PropResult {
  parts: PropPart[]
  colliders: PropCollider[]
  size: [number, number, number]
  /** Decal/label placements in prop-local space. */
  decals?: PropDecal[]
  /** Optional metadata carried over from the original builders. */
  color?: string
  doors?: number
  lamps?: PropLamp[]
  /** Dynamic state for interactive props (relay node). */
  state?: string
  update?: (dt: number) => void
}

export interface PropOptions {
  seed?: number
  color?: string
  doors?: number
  wear?: number
  reefer?: boolean
  flip?: boolean
  posts?: 'both' | 'left' | 'right' | 'none'
  rails?: 'both' | 'left' | 'right' | 'none'
  sign?: string
  forksUp?: number
  open?: number
  on?: boolean
  stripe?: boolean
  lying?: boolean
  broken?: boolean
  stamp?: boolean
  bevel?: boolean
  state?: string
  [key: string]: unknown
}
