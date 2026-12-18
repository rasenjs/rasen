/**
 * Material mesh — draws a geometry with a caller-owned shader program.
 *
 * The batch renderer has one program: a directional Lambert term over vertex
 * colours and a texture. That covers flat-shaded scenery and nothing else. This
 * component is the escape hatch — it compiles the vertex/fragment pair the
 * caller supplies and submits the geometry through the material pass, which the
 * renderer feeds the camera, the lighting and the fog.
 *
 * The program is compiled ONCE per component instance (on the first draw) and
 * reused for every frame; `values` and `textures` are re-read each frame, so a
 * material can animate without recompiling.
 *
 * @example
 * ```tsx
 * <material
 *   geometry={chunk}
 *   vertex={WOOD_VERTEX}
 *   fragment={WOOD_FRAGMENT}
 *   attributes={WOOD_ATTRIBUTES}
 *   uniforms={WOOD_UNIFORMS}
 *   values={{ u_tint: [0.6, 0.3, 0.2] }}
 * />
 * ```
 */

import type { Component3D, GfxNode } from '../../../node'
import type { MaybeRef, CommonDrawProps, TransformProps } from '../../../types'
import type { Mat4x4f } from '@rasenjs/math'
import type {
  BlendMode,
  MaterialAttribute,
  MaterialDraw,
  MaterialHandle,
  MaterialUniformDeclaration,
  MaterialWgslSource,
  TextureHandle,
} from '../../../renderer/base'
import { isReactiveValue, unref, type BitmapSource, type TextureOptions } from '../../../utils'
import { localMatrix } from '../../../transform-stack'
import { element } from '../../element'

/** A geometry the material pass can interleave. */
export interface MaterialGeometry {
  vertices: Float32Array
  normals?: Float32Array
  uv?: Float32Array
  vertexColors?: Float32Array
}

export interface MaterialMeshProps extends CommonDrawProps, TransformProps {
  x?: MaybeRef<number>
  y?: MaybeRef<number>
  geometry: MaybeRef<MaterialGeometry>
  /** Vertex shader source (GLSL ES 1.00 / 3.00). */
  vertex: string
  /** Fragment shader source. */
  fragment: string
  /**
   * WGSL equivalent, required by the WebGPU backend (it cannot compile GLSL).
   * A material without it simply does not draw there.
   */
  wgsl?: MaterialWgslSource
  /** Interleaved layout, in buffer order. Defaults to position + normal + uv. */
  attributes?: readonly MaterialAttribute[]
  /** Extra uniforms the shader declares, in buffer order. */
  uniforms?: readonly MaterialUniformDeclaration[]
  /** Sampler uniform names, bound from `textures` in order. */
  samplers?: readonly string[]
  /** Per-frame uniform values, keyed by name. */
  values?: MaybeRef<Record<string, number | readonly number[] | Mat4x4f>>
  /**
   * Per-frame textures, in `samplers` order. A raw `WebGLTexture` is bound
   * directly (used for render targets such as planar reflections).
   */
  textures?: MaybeRef<readonly (BitmapSource | WebGLTexture | undefined)[]>
  /** Sampling options per texture, in `samplers` order. */
  textureOptions?: MaybeRef<readonly (TextureOptions | undefined)[]>
  blend?: BlendMode
  /**
   * Alpha-blended material. With `blend="normal"` (the default) the material
   * pass enables `GL_BLEND` (`SRC_ALPHA, ONE_MINUS_SRC_ALPHA`) only when this
   * is true; opaque materials stay unblended.
   */
  transparent?: MaybeRef<boolean>
  depthWrite?: MaybeRef<boolean>
  depthTest?: MaybeRef<boolean>
  cull?: 'none' | 'back'
  /**
   * Submit this material into the shadow pass as a depth caster. Opt-in
   * (default false). Uses the `a_position` attribute (or the first 3-component
   * attribute) and the draw's world transform.
   */
  castShadow?: MaybeRef<boolean>
  /**
   * Exclude this draw from the renderer's pre-pass (planar reflection). When
   * omitted, depth-write-off materials and the first-person view model
   * (`uKind` uniform) are excluded automatically; pass `false` to force a
   * depth-write-off material (the sky) into the reflection.
   */
  reflectionHidden?: MaybeRef<boolean>
  /**
   * Mark this material as a consumer of the pre-pass output (the wet apron /
   * sea). The renderer's pre-pass only runs when one is present.
   */
  reflectionSource?: MaybeRef<boolean>
}

const DEFAULT_ATTRIBUTES: readonly MaterialAttribute[] = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
  { name: 'a_uv', components: 2 },
]

/** The per-vertex source array for one declared attribute. */
function attributeSource(geo: MaterialGeometry, name: string): Float32Array | undefined {
  switch (name) {
    case 'a_position':
      return geo.vertices
    case 'a_normal':
      return geo.normals
    case 'a_uv':
      return geo.uv
    case 'a_color':
      return geo.vertexColors
    default:
      return undefined
  }
}

/**
 * Interleave the geometry's separate arrays into the layout the material
 * declares. Cached per geometry + layout, since a chunk is baked once and then
 * drawn every frame.
 */
function interleave(
  geo: MaterialGeometry,
  attributes: readonly MaterialAttribute[],
): Float32Array | null {
  const sources = attributes.map((a) => attributeSource(geo, a.name))
  if (sources.some((s) => !s)) return null
  const count = geo.vertices.length / 3
  const stride = attributes.reduce((n, a) => n + a.components, 0)
  const out = new Float32Array(count * stride)
  let o = 0
  for (let v = 0; v < count; v++) {
    for (let a = 0; a < attributes.length; a++) {
      const src = sources[a]!
      const base = v * attributes[a].components
      for (let c = 0; c < attributes[a].components; c++) out[o++] = src[base + c]
    }
  }
  return out
}

const EMPTY_ARRAY: readonly never[] = []

function sameElements(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

export const material: Component3D<MaterialMeshProps> = (props: MaterialMeshProps) => {
  let handle: MaterialHandle | null = null
  let compiled = false
  let cachedGeo: MaterialGeometry | null = null
  let cachedLayout: readonly MaterialAttribute[] | null = null
  let cachedVertices: Float32Array | null = null

  // A static local transform lets the shadow pass keep the transformed depth
  // buffer resident across frames (the shadow renderer still compares the
  // full world matrix, so a moving parent invalidates the cache).
  const transformStatic = ![
    props.x, props.y, props.z,
    props.rotation, props.rotationX, props.rotationY, props.rotationZ,
    props.scale, props.scaleX, props.scaleY, props.scaleZ,
  ].some(isReactiveValue)
  const hasKindUniform = props.uniforms?.some((uniform) => uniform.name === 'uKind') ?? false

  // Per-component caches: the material pass runs after traversal, so the
  // objects handed to `drawMaterial` only need to stay valid for one frame.
  let cachedLocal: Mat4x4f | null = null
  let cachedWorld: Mat4x4f | null = null
  const cachedTextureSources: unknown[] = []
  const cachedTextureOptions: unknown[] = []
  const cachedTextureHandles: (TextureHandle | null)[] = []
  let cachedValues: Record<string, number | readonly number[] | Mat4x4f> | null = null
  let cachedValueKeys: string[] = []
  let cachedDraw: MaterialDraw | null = null

  return element({
    getBounds: () => null, // 3D — full redraw

    draw: (node: GfxNode) => {
      const geo = unref(props.geometry)
      const visible = unref(props.visible) ?? true
      const opacity = unref(props.opacity) ?? 1
      if (!visible || opacity <= 0 || !geo || geo.vertices.length === 0) return

      const attributes = props.attributes ?? DEFAULT_ATTRIBUTES

      if (!compiled) {
        compiled = true
        handle = node.createMaterial({
          vertex: props.vertex,
          fragment: props.fragment,
          wgsl: props.wgsl,
          attributes,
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

      if (cachedGeo !== geo || cachedLayout !== attributes) {
        cachedGeo = geo
        cachedLayout = attributes
        cachedVertices = interleave(geo, attributes)
      }
      if (!cachedVertices) return

      const parentStatic = node.parent?.staticBranch ?? true
      let world: Mat4x4f
      if (transformStatic && parentStatic) {
        if (!cachedWorld) {
          const local = localMatrix({
            tx: unref(props.x) ?? 0,
            ty: unref(props.y) ?? 0,
            tz: unref(props.z) ?? 0,
            rotationX: unref(props.rotationX) ?? 0,
            rotationY: unref(props.rotationY) ?? 0,
            rotationZ: (unref(props.rotationZ) ?? 0) + (unref(props.rotation) ?? 0),
            scaleX: (unref(props.scaleX) ?? 1) * (unref(props.scale) ?? 1),
            scaleY: (unref(props.scaleY) ?? 1) * (unref(props.scale) ?? 1),
            scaleZ: (unref(props.scaleZ) ?? 1) * (unref(props.scale) ?? 1),
          })
          const parentMatrix = node.getCurrentMatrix ? node.getCurrentMatrix() : node.getCurrentTransform().matrix
          cachedWorld = parentMatrix.multiply(local)
        }
        world = cachedWorld
      } else {
        let local = cachedLocal
        if (!local) {
          const s = unref(props.scale) ?? 1
          local = localMatrix({
            tx: unref(props.x) ?? 0,
            ty: unref(props.y) ?? 0,
            tz: unref(props.z) ?? 0,
            rotationX: unref(props.rotationX) ?? 0,
            rotationY: unref(props.rotationY) ?? 0,
            rotationZ: (unref(props.rotationZ) ?? 0) + (unref(props.rotation) ?? 0),
            scaleX: (unref(props.scaleX) ?? 1) * s,
            scaleY: (unref(props.scaleY) ?? 1) * s,
            scaleZ: (unref(props.scaleZ) ?? 1) * s,
          })
          if (transformStatic) cachedLocal = local
        }
        const parentMatrix = node.getCurrentMatrix ? node.getCurrentMatrix() : node.getCurrentTransform().matrix
        world = parentMatrix.multiply(local)
      }

      const textureSources = unref(props.textures) ?? EMPTY_ARRAY
      const textureOptions = unref(props.textureOptions) ?? EMPTY_ARRAY
      if (
        !sameElements(cachedTextureSources, textureSources) ||
        !sameElements(cachedTextureOptions, textureOptions)
      ) {
        cachedTextureSources.length = textureSources.length
        for (let i = 0; i < textureSources.length; i++) cachedTextureSources[i] = textureSources[i]
        cachedTextureOptions.length = textureOptions.length
        for (let i = 0; i < textureOptions.length; i++) cachedTextureOptions[i] = textureOptions[i]
        cachedTextureHandles.length = textureSources.length
        for (let i = 0; i < textureSources.length; i++) {
          const source = textureSources[i]
          if (!source) {
            cachedTextureHandles[i] = null
          } else if (typeof WebGLTexture !== 'undefined' && source instanceof WebGLTexture) {
            cachedTextureHandles[i] = source as unknown as TextureHandle
          } else {
            cachedTextureHandles[i] = node.createTexture(source as BitmapSource, textureOptions[i])
          }
        }
      }

      const rawValues = unref(props.values)
      let values: Record<string, number | readonly number[] | Mat4x4f> | undefined
      if (rawValues) {
        if (!cachedValues) {
          cachedValues = {}
          cachedValueKeys = []
        }
        if (rawValues !== cachedValues) {
          for (const key in rawValues) {
            if (!Object.prototype.hasOwnProperty.call(cachedValues, key)) cachedValueKeys.push(key)
            cachedValues[key] = rawValues[key]
          }
          for (let i = cachedValueKeys.length - 1; i >= 0; i--) {
            const key = cachedValueKeys[i]
            if (!Object.prototype.hasOwnProperty.call(rawValues, key)) {
              delete cachedValues[key]
              cachedValueKeys.splice(i, 1)
            }
          }
        }
        values = cachedValues
      }

      const reflectionHidden =
        unref(props.reflectionHidden) ?? (hasKindUniform || unref(props.depthWrite) === false)
      const castShadow = unref(props.castShadow) ?? false
      const staticContent = transformStatic && parentStatic
      const reflectionSource = unref(props.reflectionSource) ?? false

      if (!cachedDraw) {
        cachedDraw = {
          material: handle,
          vertices: cachedVertices,
          transform: world,
          uniforms: values,
          textures: cachedTextureHandles,
          castShadow,
          staticContent,
          reflectionHidden,
          reflectionSource,
        }
      } else {
        cachedDraw.material = handle
        cachedDraw.vertices = cachedVertices
        cachedDraw.transform = world
        cachedDraw.uniforms = values
        cachedDraw.textures = cachedTextureHandles
        cachedDraw.castShadow = castShadow
        cachedDraw.staticContent = staticContent
        cachedDraw.reflectionHidden = reflectionHidden
        cachedDraw.reflectionSource = reflectionSource
      }
      node.drawMaterial(cachedDraw)
    },

    deps: () => [
      unref(props.geometry),
      unref(props.visible),
      unref(props.opacity),
      unref(props.x),
      unref(props.y),
      unref(props.z),
      unref(props.scale),
      unref(props.scaleX),
      unref(props.scaleY),
      unref(props.scaleZ),
      unref(props.rotation),
      unref(props.rotationX),
      unref(props.rotationY),
      unref(props.rotationZ),
      unref(props.values),
      unref(props.textures),
      unref(props.textureOptions),
      unref(props.castShadow),
      unref(props.reflectionHidden),
      unref(props.reflectionSource),
    ],
  })
}
