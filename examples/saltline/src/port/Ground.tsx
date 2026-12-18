/**
 * The ground subsystem — apron, sea, quay skirt, rain and splashes.
 *
 * Mirrors the original's `createGround`: the apron and sea are custom GLSL
 * materials, the quay skirt is a dark concrete `<Surface>`, and rain/splashes
 * are additive particle materials driven by the shared ground state.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { Surface } from '../materials/index.ts'
import { getMaterial, type MaterialSpec } from '../materials/index.ts'
import { getGroundAssets, marksSource } from './ground-assets.ts'
import {
  APRON_ATTRIBUTES,
  APRON_FRAGMENT,
  APRON_SAMPLERS,
  APRON_TEXTURE_OPTIONS,
  APRON_UNIFORMS,
  APRON_VERTEX,
  APRON_WGSL,
  apronUniformValues,
} from './apron.ts'
import {
  RAIN_ATTRIBUTES,
  RAIN_FRAGMENT,
  RAIN_SAMPLERS,
  RAIN_UNIFORMS,
  RAIN_VERTEX,
  RAIN_WGSL,
  SEA_ATTRIBUTES,
  SEA_FRAGMENT,
  SEA_SAMPLERS,
  SEA_TEXTURE_OPTIONS,
  SEA_UNIFORMS,
  SEA_VERTEX,
  SEA_WGSL,
  SPLASH_ATTRIBUTES,
  SPLASH_FRAGMENT,
  SPLASH_SAMPLERS,
  SPLASH_TEXTURE_OPTIONS,
  SPLASH_UNIFORMS,
  SPLASH_VERTEX,
  SPLASH_WGSL,
  rainUniformValues,
  seaUniformValues,
  splashUniformValues,
} from './sea.ts'
import type { GroundState } from './ground-types.ts'
import { groundReflection } from './reflection.ts'

/** Props for the {@link Ground} component. */
export interface GroundProps {
  /** Shared ground runtime state driving time, rain and reflections. */
  state: GroundState
}

/** Convert an sRGB hex colour to linear RGB (0..1 components). */
function hexToLinear(hex: number): [number, number, number] {
  const toLinear = (c: number): number => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  }
  return [toLinear((hex >> 16) & 255), toLinear((hex >> 8) & 255), toLinear(hex & 255)]
}

let skirtMaterial: MaterialSpec | null = null
function getSkirtMaterial(): MaterialSpec {
  if (skirtMaterial) return skirtMaterial
  const base = getMaterial('concrete_dirty')
  skirtMaterial = { ...base, tint: hexToLinear(0x0b0d0e), roughness: 0.7 }
  return skirtMaterial
}

const HALF_PI = Math.PI / 2

/**
 * `<Ground>` — renders the wet apron, sea, quay skirt, rain streaks and
 * splashes as custom materials driven by the shared {@link GroundState}.
 */
export const Ground = com((props: GroundProps): Mountable<GfxNode> => {
  const assets = getGroundAssets()
  const state = props.state

  const apronGeometry = assets.apronGeometry
  const seaGeometry = assets.seaGeometry
  const skirtGeometry = assets.skirtGeometry
  const rainGeometry = assets.rainGeometry
  const splashGeometry = assets.splashGeometry
  const maskTexture = assets.maskTexture
  const detailTexture = assets.detailTexture
  const detailNTexture = assets.detailNTexture
  const noiseTexture = assets.noiseTexture
  const marksCanvas = assets.marksCanvas
  const skirt = getSkirtMaterial()

  const apronTextures = () => [
    maskTexture,
    marksSource.value ?? marksCanvas,
    detailTexture,
    detailNTexture,
    noiseTexture,
    groundReflection.texture ?? undefined,
  ]
  const apronValues = () => apronUniformValues(state, assets)
  const seaTextures = () => [detailTexture, detailNTexture, noiseTexture]
  const seaValues = () => seaUniformValues(state)
  const rainValues = () => rainUniformValues(state)
  const splashTextures = () => [maskTexture]
  const splashValues = () => splashUniformValues(state)
  const rainVisible = () => state.rainLevel.value > 0.01

  return (
    <group>
      <material
        geometry={apronGeometry}
        vertex={APRON_VERTEX}
        fragment={APRON_FRAGMENT}
        wgsl={{ module: APRON_WGSL }}
        attributes={APRON_ATTRIBUTES}
        uniforms={APRON_UNIFORMS}
        samplers={APRON_SAMPLERS}
        textures={apronTextures}
        textureOptions={APRON_TEXTURE_OPTIONS}
        values={apronValues}
        x={-65}
        y={0}
        z={0}
        cull="back"
        reflectionHidden={true}
        reflectionSource={true}
      />
      <material
        geometry={seaGeometry}
        vertex={SEA_VERTEX}
        fragment={SEA_FRAGMENT}
        wgsl={{ module: SEA_WGSL }}
        attributes={SEA_ATTRIBUTES}
        uniforms={SEA_UNIFORMS}
        samplers={SEA_SAMPLERS}
        textures={seaTextures}
        textureOptions={SEA_TEXTURE_OPTIONS}
        values={seaValues}
        cull="back"
        reflectionHidden={true}
        reflectionSource={true}
      />
      <Surface
        material={skirt}
        geometry={skirtGeometry}
        x={29.88}
        y={-2.18}
        z={0}
        rotationY={HALF_PI}
      />
      <material
        geometry={rainGeometry}
        vertex={RAIN_VERTEX}
        fragment={RAIN_FRAGMENT}
        wgsl={{ module: RAIN_WGSL }}
        attributes={RAIN_ATTRIBUTES}
        uniforms={RAIN_UNIFORMS}
        samplers={RAIN_SAMPLERS}
        values={rainValues}
        blend="additive"
        depthWrite={false}
        cull="none"
        visible={rainVisible}
        reflectionHidden={true}
      />
      <material
        geometry={splashGeometry}
        vertex={SPLASH_VERTEX}
        fragment={SPLASH_FRAGMENT}
        wgsl={{ module: SPLASH_WGSL }}
        attributes={SPLASH_ATTRIBUTES}
        uniforms={SPLASH_UNIFORMS}
        samplers={SPLASH_SAMPLERS}
        textures={splashTextures}
        textureOptions={SPLASH_TEXTURE_OPTIONS}
        values={splashValues}
        blend="additive"
        depthWrite={false}
        cull="none"
        visible={rainVisible}
        reflectionHidden={true}
      />
    </group>
  )
})
