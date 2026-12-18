/**
 * Builder context shared by all prop builders.
 *
 * Wraps the material catalog and label/decal texture generators: `mats.get`
 * resolves a catalog material name (optionally tinted or double-sided),
 * `mats.emissive` builds an emissive spec, and `mats.decal` / `mats.label`
 * produce canvas-drawn `DecalTexture` references. Results are cached and
 * reused across props. Ported from the original's `context` object.
 */

import {
  decal as makeDecal,
  getEmissive,
  getMaterial,
  label as makeLabel,
  type DecalTexture,
  type LabelOptions,
  type MaterialSpec,
} from '../../materials/index.ts'
import type { PropMaterial } from './types'

/** Reference to a resolved decal or label texture together with its aspect ratio. */
export interface DecalRef {
  /** Placeholder material key — decals are recorded as placements, not geometry. */
  material: string
  texture: DecalTexture
  aspect: number
}

/** Per-call overrides on top of a catalog material (tint, shading mode, scale). */
export interface MaterialOverride {
  color?: number
  vertexColors?: boolean
  doubleSide?: boolean
  triplanar?: boolean
  scale?: number
  interior?: boolean
}

/** Material and decal resolver surface handed to every prop builder. */
export interface MatsContext {
  get(name: string, opts?: MaterialOverride): PropMaterial
  emissive(color: number, intensity?: number): MaterialSpec
  decal(name: string): DecalRef
  label(text: string, opts?: LabelOptions): DecalRef
}

/** Top-level context object passed into every prop builder. */
export interface PropContext {
  mats: MatsContext
}

/** Convert one 8-bit sRGB channel (0..255) to linear light. */
function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** Convert a 0xRRGGBB colour to linear RGB components. */
function hexToLinear(hex: number): [number, number, number] {
  return [
    srgbToLinear((hex >> 16) & 255),
    srgbToLinear((hex >> 8) & 255),
    srgbToLinear(hex & 255),
  ]
}

/** Cache of resolved material overrides keyed by material name + options. */
const overrideCache = new Map<string, MaterialSpec>()

/** Apply color/doubleSide overrides to a catalog material, caching the resulting spec. */
function resolveMaterial(name: string, opts?: MaterialOverride): PropMaterial {
  if (!opts) return name
  const { color, doubleSide } = opts
  if (color === undefined && !doubleSide) return name
  const key = `${name}|${color !== undefined ? 'c' + color : ''}${doubleSide ? 'd' : ''}`
  let spec = overrideCache.get(key)
  if (!spec) {
    const base = getMaterial(name)
    spec = { ...base, name: key }
    if (color !== undefined) spec.tint = hexToLinear(color)
    if (doubleSide) spec.doubleSide = true
    overrideCache.set(key, spec)
  }
  return spec
}

/** Cache of resolved decal references by decal name. */
const decalCache = new Map<string, DecalRef>()
/** Cache of resolved label references by text + label options. */
const labelCache = new Map<string, DecalRef>()

/** Shared singleton context used by all registered prop builders. */
export const propContext: PropContext = {
  mats: {
    get(name: string, opts?: MaterialOverride): PropMaterial {
      return resolveMaterial(name, opts)
    },
    emissive(color: number, intensity = 4): MaterialSpec {
      return getEmissive(color, intensity)
    },
    decal(name: string): DecalRef {
      let ref = decalCache.get(name)
      if (!ref) {
        const texture = makeDecal(name)
        ref = { material: '__decal__', texture, aspect: texture.aspect }
        decalCache.set(name, ref)
      }
      return ref
    },
    label(text: string, opts: LabelOptions = {}): DecalRef {
      const key = `${text}|${opts.color || ''}|${opts.font || ''}|${opts.distress ?? ''}`
      let ref = labelCache.get(key)
      if (!ref) {
        const texture = makeLabel(text, opts)
        ref = { material: '__decal__', texture, aspect: texture.aspect }
        labelCache.set(key, ref)
      }
      return ref
    },
  },
}
