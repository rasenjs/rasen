/**
 * Effects view — draws the effects pools through the material pass.
 *
 * The shared `<material>` component only accepts the four built-in geometry
 * arrays (`a_position`, `a_normal`, `a_uv`, `a_color`), so this module carries
 * a local copy of the material component that takes a pre-interleaved vertex
 * buffer and arbitrary attribute names. That lets the particle batches upload
 * one flat triangle list per effect type with the ported shaders.
 */

import { com, type Mountable } from '@rasenjs/core'
import {
  element,
  unref,
  type BitmapSource,
  type BlendMode,
  type GfxNode,
  type MaterialAttribute,
  type MaterialHandle,
  type MaterialOptions,
  type MaterialUniformDeclaration,
  type MaybeRef,
  type TextureOptions,
} from '@rasenjs/gfx'
import { PLAYER_DIMENSIONS, SUN_LIGHT } from '../config.ts'
import { surfaceEnv } from '../materials/index.ts'
import type { Effects } from './system.ts'
import {
  ADD_FRAGMENT,
  ADD_ATLAS_COLS,
  ADD_ATLAS_ROWS,
  DECAL_ATTRIBUTES,
  DECAL_FRAGMENT,
  DECAL_SAMPLERS,
  DECAL_UNIFORMS,
  DECAL_VERTEX,
  DECAL_WGSL,
  LIT_FRAGMENT,
  LIT_ATLAS_COLS,
  LIT_ATLAS_ROWS,
  PARTICLE_ATTRIBUTES,
  PARTICLE_SAMPLERS,
  PARTICLE_UNIFORMS,
  PARTICLE_VERTEX,
  PARTICLE_WGSL,
  SIMPLE_LIT_ATTRIBUTES,
  SIMPLE_LIT_FRAGMENT,
  SIMPLE_LIT_UNIFORMS,
  SIMPLE_LIT_VERTEX,
  SIMPLE_LIT_WGSL,
} from './system.ts'

/** Props for the raw interleaved-buffer material component. */
export interface EffectsMaterialProps {
  vertices: MaybeRef<Float32Array>
  vertex: string
  fragment: string
  wgsl?: MaterialOptions['wgsl']
  attributes: readonly MaterialAttribute[]
  uniforms?: readonly MaterialUniformDeclaration[]
  samplers?: readonly string[]
  values?: MaybeRef<Record<string, number | readonly number[]>>
  textures?: MaybeRef<readonly (BitmapSource | undefined)[]>
  textureOptions?: MaybeRef<readonly (TextureOptions | undefined)[]>
  blend?: BlendMode
  transparent?: MaybeRef<boolean>
  depthWrite?: MaybeRef<boolean>
  depthTest?: MaybeRef<boolean>
  cull?: 'none' | 'back'
  visible?: MaybeRef<boolean>
}

/**
 * Local material component: same contract as `@rasenjs/gfx`'s `<material>`,
 * but the vertex buffer is already interleaved and attribute names are free.
 */
export const EffectsMaterial = com((props: EffectsMaterialProps): Mountable<GfxNode> => {
  let handle: MaterialHandle | null = null
  let compiled = false

  return element({
    getBounds: () => null,
    draw: (node: GfxNode) => {
      const vertices = unref(props.vertices)
      const visible = unref(props.visible) ?? true
      if (!visible || !vertices || vertices.length === 0) return

      if (!compiled) {
        compiled = true
        handle = node.createMaterial({
          vertex: props.vertex,
          fragment: props.fragment,
          wgsl: props.wgsl,
          attributes: props.attributes,
          uniforms: props.uniforms,
          samplers: props.samplers,
          blend: props.blend,
          transparent: unref(props.transparent) ?? false,
          depthWrite: unref(props.depthWrite) ?? true,
          depthTest: unref(props.depthTest) ?? true,
          cull: props.cull,
        })
      }
      if (!handle) return

      const textureOptions = unref(props.textureOptions) ?? []
      const textures = (unref(props.textures) ?? []).map((source, index) =>
        source ? node.createTexture(source, textureOptions[index]) : null,
      )

      node.drawMaterial({
        material: handle,
        vertices,
        uniforms: unref(props.values),
        textures,
      })
    },
    deps: () => [
      unref(props.vertices),
      unref(props.visible),
      unref(props.values),
      unref(props.textures),
      unref(props.textureOptions),
    ],
  })
})

// ---------------------------------------------------------------------------
// Texture options
// ---------------------------------------------------------------------------

const PARTICLE_TEXTURE_OPTIONS: readonly TextureOptions[] = [
  { minFilter: 0x2703, magFilter: 0x2601 },
]

const DECAL_TEXTURE_OPTIONS: readonly TextureOptions[] = [
  { srgb: true, minFilter: 0x2703, magFilter: 0x2601 },
  { minFilter: 0x2703, magFilter: 0x2601 },
  { minFilter: 0x2703, magFilter: 0x2601 },
]

/** Vertical FOV in degrees, honouring the `?fov=` URL override. */
const FOV_DEG = (() => {
  try {
    const raw = new URLSearchParams(location.search).get('fov')
    if (raw) return +raw
  } catch {
    // ignore
  }
  return PLAYER_DIMENSIONS.fov
})()

/** World size of one screen pixel at distance 1, from the vertical FOV. */
function pixelScale(): number {
  const height = Math.max(window.innerHeight, 1)
  return (2 * Math.tan((FOV_DEG * Math.PI) / 360)) / height
}

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

/** Props for `<Effects>`. */
export interface EffectsViewProps {
  effects: Effects
}

/** Renders all effect pools (decals, debris, shells, lit particles, additive particles). */
export const EffectsView = com((props: EffectsViewProps): Mountable<GfxNode> => {
  const effects = props.effects

  // Decals, debris and shells are MeshStandardMaterial in the original, so
  // they see the scene's full sun and environment rather than the dimmer
  // particle lighting constants.
  const sceneSun = (): [number, number, number] => [
    SUN_LIGHT.color[0] * (SUN_LIGHT.intensity / Math.PI),
    SUN_LIGHT.color[1] * (SUN_LIGHT.intensity / Math.PI),
    SUN_LIGHT.color[2] * (SUN_LIGHT.intensity / Math.PI),
  ]
  const sceneAmbLo = (): [number, number, number] => [
    surfaceEnv.envGround[0] * surfaceEnv.envIntensity,
    surfaceEnv.envGround[1] * surfaceEnv.envIntensity,
    surfaceEnv.envGround[2] * surfaceEnv.envIntensity,
  ]
  const sceneAmbHi = (): [number, number, number] => [
    surfaceEnv.envSky[0] * surfaceEnv.envIntensity,
    surfaceEnv.envSky[1] * surfaceEnv.envIntensity,
    surfaceEnv.envSky[2] * surfaceEnv.envIntensity,
  ]

  const decalVertices = () => effects.decalGeometry.value
  const decalTextures = [effects.decalAtlas.map, effects.decalAtlas.orm, effects.decalAtlas.nrm]
  const decalValues = () => ({
    uSun: sceneSun(),
    uSunDir: [effects.sunDir.x, effects.sunDir.y, effects.sunDir.z],
    uAmbLo: sceneAmbLo(),
    uAmbHi: sceneAmbHi(),
    uExposure: surfaceEnv.exposure,
    uTonemap: surfaceEnv.tonemap,
  })

  const debrisVertices = () => effects.debrisGeometry.value
  const debrisValues = () => ({
    uSun: sceneSun(),
    uSunDir: [effects.sunDir.x, effects.sunDir.y, effects.sunDir.z],
    uAmbLo: sceneAmbLo(),
    uAmbHi: sceneAmbHi(),
    uSpec: 0.05,
    uExposure: surfaceEnv.exposure,
    uTonemap: surfaceEnv.tonemap,
  })

  const shellVertices = () => effects.shellGeometry.value
  const shellValues = () => ({
    uSun: sceneSun(),
    uSunDir: [effects.sunDir.x, effects.sunDir.y, effects.sunDir.z],
    uAmbLo: sceneAmbLo(),
    uAmbHi: sceneAmbHi(),
    uSpec: 0.8,
    uExposure: surfaceEnv.exposure,
    uTonemap: surfaceEnv.tonemap,
  })

  const litVertices = () => effects.litGeometry.value
  const litTextures = [effects.litAtlas]
  const litValues = () => ({
    uAtlas: [LIT_ATLAS_COLS, LIT_ATLAS_ROWS],
    uPx: pixelScale(),
    uSun: effects.sun,
    uSunDir: [effects.sunDir.x, effects.sunDir.y, effects.sunDir.z],
    uAmbLo: effects.ambLo,
    uAmbHi: effects.ambHi,
    uExposure: surfaceEnv.exposure,
    uTonemap: surfaceEnv.tonemap,
  })

  const addVertices = () => effects.addGeometry.value
  const addTextures = [effects.addAtlas]
  const addValues = () => ({
    uAtlas: [ADD_ATLAS_COLS, ADD_ATLAS_ROWS],
    uPx: pixelScale(),
    uSun: effects.sun,
    uSunDir: [effects.sunDir.x, effects.sunDir.y, effects.sunDir.z],
    uAmbLo: effects.ambLo,
    uAmbHi: effects.ambHi,
    uExposure: surfaceEnv.exposure,
    uTonemap: surfaceEnv.tonemap,
  })

  return (
    <group>
      <EffectsMaterial
        vertices={decalVertices}
        vertex={DECAL_VERTEX}
        fragment={DECAL_FRAGMENT}
        wgsl={{ module: DECAL_WGSL }}
        attributes={DECAL_ATTRIBUTES}
        uniforms={DECAL_UNIFORMS}
        samplers={DECAL_SAMPLERS}
        textures={decalTextures}
        textureOptions={DECAL_TEXTURE_OPTIONS}
        values={decalValues}
        transparent={true}
        depthWrite={false}
        depthTest={true}
      />
      <EffectsMaterial
        vertices={debrisVertices}
        vertex={SIMPLE_LIT_VERTEX}
        fragment={SIMPLE_LIT_FRAGMENT}
        wgsl={{ module: SIMPLE_LIT_WGSL }}
        attributes={SIMPLE_LIT_ATTRIBUTES}
        uniforms={SIMPLE_LIT_UNIFORMS}
        values={debrisValues}
        depthWrite={true}
        depthTest={true}
      />
      <EffectsMaterial
        vertices={shellVertices}
        vertex={SIMPLE_LIT_VERTEX}
        fragment={SIMPLE_LIT_FRAGMENT}
        wgsl={{ module: SIMPLE_LIT_WGSL }}
        attributes={SIMPLE_LIT_ATTRIBUTES}
        uniforms={SIMPLE_LIT_UNIFORMS}
        values={shellValues}
        depthWrite={true}
        depthTest={true}
      />
      <EffectsMaterial
        vertices={litVertices}
        vertex={PARTICLE_VERTEX}
        fragment={LIT_FRAGMENT}
        wgsl={{ module: PARTICLE_WGSL, fragmentEntry: 'litFragmentMain' }}
        attributes={PARTICLE_ATTRIBUTES}
        uniforms={PARTICLE_UNIFORMS}
        samplers={PARTICLE_SAMPLERS}
        textures={litTextures}
        textureOptions={PARTICLE_TEXTURE_OPTIONS}
        values={litValues}
        transparent={true}
        depthWrite={false}
        depthTest={true}
      />
      <EffectsMaterial
        vertices={addVertices}
        vertex={PARTICLE_VERTEX}
        fragment={ADD_FRAGMENT}
        wgsl={{ module: PARTICLE_WGSL, fragmentEntry: 'addFragmentMain' }}
        attributes={PARTICLE_ATTRIBUTES}
        uniforms={PARTICLE_UNIFORMS}
        samplers={PARTICLE_SAMPLERS}
        textures={addTextures}
        textureOptions={PARTICLE_TEXTURE_OPTIONS}
        values={addValues}
        blend="additive"
        depthWrite={false}
        depthTest={true}
      />
    </group>
  )
})
