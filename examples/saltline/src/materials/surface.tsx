/**
 * `<Surface>` — draws a `MeshGeometry` with a catalog material through the
 * material pass.
 *
 * This is the vertex-colour-aware superset of the base surface module.
 * the geometry carries a `vertexColors` array (the original's `color`
 * attribute, baked by `colorGeometry` / the grime pass), the albedo is
 * multiplied by it in linear space after the tint mode — matching three's
 * `vertexColors: true` MeshStandardMaterial. Geometries without vertex
 * colours use the base shader and attribute layout unchanged (no `a_color`
 * attribute is declared, so the material pass interleaves the same 8 floats
 * per vertex as before).
 *
 * ```tsx
 * <Surface material="concrete" geometry={wall} x={-4} y={2} z={1.5} />
 * ```
 *
 * Props/level builders can pass their merged geometry directly: it only needs
 * `vertices`, optional `normals` / `uv` / `indices` and optional
 * `vertexColors` (3 or 4 floats per vertex).
 */

import { com, type Mountable } from '@rasenjs/core'
import { unref, type GfxNode } from '@rasenjs/gfx'
import {
  getMaterial,
  surfaceTextures,
  surfaceValues,
  type MaterialSpec,
} from './index.ts'
import {
  SURFACE_ATTRIBUTES,
  SURFACE_FRAGMENT,
  SURFACE_SAMPLERS,
  SURFACE_TEXTURE_OPTIONS,
  SURFACE_UNIFORMS,
  SURFACE_VERTEX,
  SURFACE_WGSL,
  surfaceColorVariant,
} from './surface-shader.ts'
import { triangulateSurface, type SurfaceGeometry } from './geometry.ts'

/** Props for the {@link Surface} component (geometry + catalog material). */
export interface SurfaceProps {
  /** Catalog material name, or a pre-resolved spec (e.g. an emissive one). */
  material: string | MaterialSpec
  geometry: SurfaceGeometry
  x?: number
  y?: number
  z?: number
  rotationX?: number
  rotationY?: number
  rotationZ?: number
  scale?: number
  /**
   * Multiply the albedo by `geometry.vertexColors`. Defaults to auto-detect:
   * on when the geometry carries colours, off otherwise. Pass `false` to
   * ignore colours on a geometry that has them.
   */
  vertexColors?: boolean
  /**
   * Cast into the shadow map. Defaults to `true` (the original's `createMesh`
   * defaults `cast: true`); pass `false` for large ground planes.
   */
  castShadow?: boolean
  /**
   * Use the original's object-space triplanar projection (`SL_TRIPLANAR`)
   * instead of the geometry's UVs. The original enables it for the showcase
   * spheres of the gunmetal/polymer/carbon/fabric/armor sets.
   */
  triplanar?: boolean
}

const triangulated = new WeakMap<SurfaceGeometry, SurfaceGeometry>()

/** Return a triangulated (non-indexed) copy of `geometry`, cached per object. */
function triangulateCached(geometry: SurfaceGeometry): SurfaceGeometry {
  let out = triangulated.get(geometry)
  if (!out) {
    out = triangulateSurface(geometry)
    triangulated.set(geometry, out)
  }
  return out
}

/** 0 = no colours, 3 = vec3, 4 = vec4. */
function colorComponents(geometry: SurfaceGeometry): 0 | 3 | 4 {
  const colors = geometry.vertexColors
  if (!colors || colors.length === 0) return 0
  const vertexCount = geometry.vertices.length / 3
  if (vertexCount === 0) return 0
  if (colors.length === vertexCount * 4) return 4
  if (colors.length >= vertexCount * 3) return 3
  return 0
}

/**
 * `<Surface>` — draws a `SurfaceGeometry` with a catalog material, selecting
 * the GLSL/WGSL shader variant based on the geometry's vertex colours.
 */
export const Surface = com((props: SurfaceProps): Mountable<GfxNode> => {
  const materialProp = unref(props.material)
  const spec = typeof materialProp === 'string' ? getMaterial(materialProp) : materialProp
  const geometry = triangulateCached(unref(props.geometry))
  const components = unref(props.vertexColors) === false ? 0 : colorComponents(geometry)
  const variant = components ? surfaceColorVariant(components) : null
  const vertex = variant ? variant.vertex : SURFACE_VERTEX
  const fragment = variant ? variant.fragment : SURFACE_FRAGMENT
  const wgsl = variant ? variant.wgsl : SURFACE_WGSL
  const attributes = variant ? variant.attributes : SURFACE_ATTRIBUTES
  const triplanar = unref(props.triplanar) ?? false
  const values = () => surfaceValues(spec, triplanar)
  const textures = surfaceTextures(spec)
  const cull = spec.doubleSide ? 'none' : 'back'
  const x = props.x ?? 0
  const y = props.y ?? 0
  const z = props.z ?? 0
  const rotationX = props.rotationX ?? 0
  const rotationY = props.rotationY ?? 0
  const rotationZ = props.rotationZ ?? 0
  const scale = props.scale ?? 1
  const castShadow = unref(props.castShadow) ?? true

  return (
    <material
      geometry={geometry}
      vertex={vertex}
      fragment={fragment}
      wgsl={{ module: wgsl }}
      attributes={attributes}
      uniforms={SURFACE_UNIFORMS}
      samplers={SURFACE_SAMPLERS}
      textures={textures}
      textureOptions={SURFACE_TEXTURE_OPTIONS}
      values={values}
      x={x}
      y={y}
      z={z}
      rotationX={rotationX}
      rotationY={rotationY}
      rotationZ={rotationZ}
      scale={scale}
      cull={cull}
      castShadow={castShadow}
      transparent={spec.transparent}
      depthWrite={!spec.transparent}
    />
  )
})
