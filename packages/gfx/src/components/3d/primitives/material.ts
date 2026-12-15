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
import type {
  BlendMode,
  MaterialAttribute,
  MaterialHandle,
  MaterialUniformDeclaration,
  MaterialWgslSource,
} from '../../../renderer/base'
import { unref, type BitmapSource } from '../../../utils'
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
  values?: MaybeRef<Record<string, number | readonly number[]>>
  /** Per-frame textures, in `samplers` order. */
  textures?: MaybeRef<readonly (BitmapSource | undefined)[]>
  blend?: BlendMode
  depthWrite?: MaybeRef<boolean>
  depthTest?: MaybeRef<boolean>
  cull?: 'none' | 'back'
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

export const material: Component3D<MaterialMeshProps> = (props: MaterialMeshProps) => {
  let handle: MaterialHandle | null = null
  let compiled = false
  let cachedGeo: MaterialGeometry | null = null
  let cachedLayout: readonly MaterialAttribute[] | null = null
  let cachedVertices: Float32Array | null = null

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

      const x = unref(props.x) ?? 0
      const y = unref(props.y) ?? 0
      const z = unref(props.z) ?? 0
      const s = unref(props.scale) ?? 1
      const scaleX = (unref(props.scaleX) ?? 1) * s
      const scaleY = (unref(props.scaleY) ?? 1) * s
      const scaleZ = (unref(props.scaleZ) ?? 1) * s
      const rotationX = unref(props.rotationX) ?? 0
      const rotationY = unref(props.rotationY) ?? 0
      const rotationZ = (unref(props.rotationZ) ?? 0) + (unref(props.rotation) ?? 0)

      const world = node.getCurrentTransform().matrix.multiply(
        localMatrix({ tx: x, ty: y, tz: z, rotationX, rotationY, rotationZ, scaleX, scaleY, scaleZ }),
      )

      const textures = (unref(props.textures) ?? []).map((source) =>
        source ? node.createTexture(source) : null,
      )

      node.drawMaterial({
        material: handle,
        vertices: cachedVertices,
        transform: world,
        uniforms: unref(props.values),
        textures,
      })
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
    ],
  })
}
