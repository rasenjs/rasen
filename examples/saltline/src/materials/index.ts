/**
 * Material registry — resolves a catalog name into everything `<Surface>`
 * needs: the baked texture set, the tint/roughness/metalness parameters and the
 * scene constants shared by every surface draw.
 *
 * ## Surface API
 *
 * `Surface` (re-exported here, implemented in `./surface`) draws a geometry
 * with a catalog material. It accepts `material`, `geometry`, `x/y/z`,
 * `rotationX/Y/Z`, `scale` and an optional `vertexColors` flag. When the
 * geometry carries `vertexColors` (3 or 4 floats per vertex — the original's
 * `color` attribute), the albedo is multiplied by it in linear space after the
 * tint mode, matching three's `vertexColors: true` MeshStandardMaterial.
 * Geometries without vertex colours use the base shader and attribute layout
 * unchanged.
 *
 * ```tsx
 * import { Surface } from '.'
 * <Surface material="concrete" geometry={merged} x={0} y={1} z={0} />
 * ```
 *
 * ## Decal / label / number API
 *
 * - `decal(name)` — cached `DecalTexture` for one of `decalNames` (22 built-in
 *   decals: hazard signs, arrows, logos, stains, bullet holes, cracks, …).
 * - `label(text, opts)` — cached text label; `opts` is `LabelOptions`
 *   (`color` from `labelOptions.colors`, `font` from `labelOptions.fonts`,
 *   `distress` 0..1). Text is uppercased.
 * - `number(n)` — cached digit 0..9 cropped from the `numbers_0_9` atlas.
 * - `decalBitmap(texture)` — the `RawPixelSource` bitmap behind a texture.
 * - `<Decal decal={texture} width={w} height={h} x y z rotationX rotationY
 *   rotationZ />` from `./decal-surface` — draws the texture on an XY quad
 *   facing +Z, centred at (x, y, z), `w` × `h` world units. Keep
 *   `w / h === texture.aspect`. Offset ~0.004 along the surface normal to
 *   avoid z-fighting; use `rotationY` to face other directions and
 *   `rotationX={-Math.PI / 2}` for floor stencils.
 */

import { SKY_COLORS, SUN_LIGHT } from '../config.ts'
import { createNoiseTexture } from '../sky.ts'
import { FALLBACK_MATERIAL, MATERIALS, type MaterialDef } from './catalog.ts'
import { bakeSurfaceSet, type SurfaceSet } from './bake.ts'
import {
  decal,
  decalBitmap,
  decalBytes,
  decalNames,
  label,
  labelOptions,
  number,
  type DecalTexture,
  type LabelOptions,
} from './decals.ts'

export type { MaterialDef, SurfaceSet, DecalTexture, LabelOptions }
export {
  SURFACE_ATTRIBUTES,
  SURFACE_ATTRIBUTES_COLOR,
  SURFACE_ATTRIBUTES_COLOR4,
  SURFACE_FRAGMENT,
  SURFACE_FRAGMENT_COLOR,
  SURFACE_FRAGMENT_COLOR4,
  SURFACE_SAMPLERS,
  SURFACE_TEXTURE_OPTIONS,
  SURFACE_UNIFORMS,
  SURFACE_VERTEX,
  SURFACE_VERTEX_COLOR,
  SURFACE_VERTEX_COLOR4,
  surfaceColorVariant,
  type SurfaceColorVariant,
} from './surface-shader.ts'
export { bakeStats, bakeSurfaceSet, setBakeResolution } from './bake.ts'
export { MATERIALS, SET_DEFS } from './catalog.ts'
export { decal, decalBitmap, decalBytes, decalNames, label, labelOptions, number }
export { Surface, type SurfaceProps } from './surface.tsx'
export { mergeSurfaceGeometries, triangulateSurface, type SurfaceGeometry } from './geometry.ts'

/** Resolved runtime parameters for one catalog material. */
export interface MaterialSpec {
  name: string
  def: MaterialDef
  /** Baked albedo/ORM/normal texture set for the material's surface set. */
  set: SurfaceSet
  /** Linear-space tint (the catalog stores sRGB hex). */
  tint: readonly [number, number, number]
  /** 0 textured, 1 tint, 2 weathered tint, 3 alpha cut */
  tintMode: number
  roughness: number
  metalness: number
  normalScale: number
  /** Wetness parameters: amount, roughness scale, sheen, puddle beads (packed uniform). */
  wetP: readonly [number, number, number, number]
  /** Macro variation parameters: amount, scale, frequency, vertical stretch. */
  macro: readonly [number, number, number, number]
  /** World-space tile size in metres (u, v). */
  tile: readonly [number, number]
  /** 1 when the surface-shader FX path (macro/wetness) runs, else 0. */
  fx: number
  /** 1 when alpha-cut discard is enabled, else 0. */
  alphaCut: number
  transparent: boolean
  doubleSide: boolean
  /** Linear-space emissive radiance (self-lit materials). */
  emissive: readonly [number, number, number]
}

/**
 * Scene constants the surface shader reads. Mutable on purpose: the frame loop
 * updates exposure/wetness in place instead of rebuilding every material.
 */
export const surfaceEnv = {
  exposure: 1,
  tonemap: 1,
  wet: 1,
  fogDensity: 0,
  fogColor: SKY_COLORS.fog as readonly [number, number, number],
  sunColor: SUN_LIGHT.color as readonly [number, number, number],
  sunIntensity: SUN_LIGHT.intensity,
  envSky: SKY_COLORS.zenith as readonly [number, number, number],
  envHorizon: SKY_COLORS.horizon as readonly [number, number, number],
  envGround: SKY_COLORS.horizonAway as readonly [number, number, number],
  /**
   * Diffuse irradiance fit of the original's PMREM sky capture (the
   * roughness-1 mip): `C + A * N.y + B * pow(max(dot(N, sunDir), 0), 1.5)`.
   * Values are the captured radiance before `envIntensity`.
   */
  envIrrC: [0.1064, 0.1222, 0.1548] as readonly [number, number, number],
  envIrrA: [0.0178, 0.0302, 0.0536] as readonly [number, number, number],
  envIrrB: [0.526, 0.2998, 0.1223] as readonly [number, number, number],
  envIntensity: 2,
}

const SURFACE_NOISE = createNoiseTexture()

/** sRGB 0..255 channel to linear 0..1 (IEC 61966-2-1 transfer). */
function srgbToLinear(channel: number): number {
  const normalized = channel / 255
  return normalized <= 0.04045
    ? normalized / 12.92
    : Math.pow((normalized + 0.055) / 1.055, 2.4)
}

function hexToLinear(hex: number): [number, number, number] {
  return [
    srgbToLinear((hex >> 16) & 255),
    srgbToLinear((hex >> 8) & 255),
    srgbToLinear(hex & 255),
  ]
}

const materialCache = new Map<string, MaterialSpec>()

/** Resolve (and cache) a catalog material. Unknown names fall back like the original. */
export function getMaterial(name: string): MaterialSpec {
  const cached = materialCache.get(name)
  if (cached) return cached
  let def = MATERIALS[name]
  if (!def) {
    console.warn(`[materials] unknown material "${name}" — using fallback`)
    def = FALLBACK_MATERIAL
  }
  const set = bakeSurfaceSet(def.set)
  const tint = hexToLinear(def.color)
  const spec: MaterialSpec = {
    name,
    def,
    set,
    tint,
    tintMode: def.tint,
    roughness: def.rough,
    metalness: def.metal,
    normalScale: def.nrm,
    wetP: [def.wet[0] ?? 0, def.wet[1] ?? 0, def.wet[2] ?? 0, def.wet[3] ?? 0],
    macro: [def.macro[0] ?? 0, def.macro[1] ?? 0, def.macro[2] ?? 0, def.macro[3] ?? 0],
    tile: set.tile,
    fx: !def.transparent && !def.alphaCut ? 1 : 0,
    alphaCut: def.alphaCut ? 1 : 0,
    transparent: !!def.transparent,
    doubleSide: def.side === 2,
    emissive: [0, 0, 0],
  }
  materialCache.set(name, spec)
  return spec
}

/** Every catalog material name, in catalog order. */
export function materialNames(): string[] {
  return Object.keys(MATERIALS)
}

/** A self-lit material spec (the original's `emissive(color, intensity)`). */
export function getEmissive(color: number, intensity = 4): MaterialSpec {
  const key = `em|${color}|${intensity}`
  const cached = materialCache.get(key)
  if (cached) return cached
  const tint = hexToLinear(color)
  const spec: MaterialSpec = {
    name: key,
    def: FALLBACK_MATERIAL,
    set: bakeSurfaceSet('metal'),
    tint,
    tintMode: 0,
    roughness: 1,
    metalness: 0,
    normalScale: 0,
    wetP: [0, 0, 0, 0],
    macro: [0, 0, 0, 0],
    tile: [1, 1],
    fx: 0,
    alphaCut: 0,
    transparent: false,
    doubleSide: false,
    emissive: [tint[0] * intensity, tint[1] * intensity, tint[2] * intensity],
  }
  materialCache.set(key, spec)
  return spec
}

/** Per-frame uniform values for one material. */
export function surfaceValues(
  spec: MaterialSpec,
  triplanar = false
): Record<string, number | readonly number[]> {
  return {
    u_tint: spec.tint,
    u_tintMode: spec.tintMode,
    u_roughness: spec.roughness,
    u_metalness: spec.metalness,
    u_normalScale: spec.normalScale,
    u_wet: surfaceEnv.wet,
    u_wetP: spec.wetP,
    u_macro: spec.macro,
    u_tile: spec.tile,
    u_fx: spec.fx,
    u_alphaCut: spec.alphaCut,
    u_triplanar: triplanar ? 1 : 0,
    u_emissive: spec.emissive,
    u_sunColor: surfaceEnv.sunColor,
    u_sunIntensity: surfaceEnv.sunIntensity,
    u_envSky: surfaceEnv.envSky,
    u_envHorizon: surfaceEnv.envHorizon,
    u_envGround: surfaceEnv.envGround,
    u_envIrrC: surfaceEnv.envIrrC,
    u_envIrrA: surfaceEnv.envIrrA,
    u_envIrrB: surfaceEnv.envIrrB,
    // The original raises envMapIntensity to 1.4 on transparent materials.
    u_envIntensity: surfaceEnv.envIntensity * (spec.transparent ? 1.4 : 1),
    u_exposure: surfaceEnv.exposure,
    u_tonemap: surfaceEnv.tonemap,
  }
}

/** The baked maps + sky noise, in SURFACE_SAMPLERS order. */
export function surfaceTextures(
  spec: MaterialSpec
): readonly [SurfaceSet['albedo'], SurfaceSet['orm'], SurfaceSet['normal'], typeof SURFACE_NOISE] {
  return [spec.set.albedo, spec.set.orm, spec.set.normal, SURFACE_NOISE]
}
