/**
 * Mesh component — renders an arbitrary 3D triangle mesh (loaded from OBJ /
 * GLTF etc.). The missing generic-geometry piece of the Rasen 3D story.
 *
 * Geometry is pre-baked (vertices + per-vertex UVs, already triangulated);
 * the component submits it to the batch renderer with a full T·R·S transform
 * and an optional texture. Reactive like every other shape.
 */

import type { Component3D, GfxNode } from '../../../node'
import type { MaybeRef, CommonDrawProps, TransformProps } from '../../../types'
import type { BlendMode } from '../../../renderer/base'
import {
  isReactiveValue,
  unref,
  parseColor,
  type BitmapSource,
  type TextureOptions,
} from '../../../utils'
import { localMatrix } from '../../../transform-stack'
import { element } from '../../element'

export interface MeshGeometry {
  /** Triangle vertices, xyz per vertex (world-unit local space). */
  vertices: Float32Array
  /** Per-vertex UVs (uv per vertex). Optional (defaults to zeros). */
  uv?: Float32Array
  /** Per-vertex normals (nx, ny, nz per vertex). Optional. Used for lighting. */
  normals?: Float32Array
  /** Optional triangle index list into `vertices` (3 entries per triangle). */
  indices?: Uint16Array | Uint32Array | number[]
}

export interface MeshProps extends CommonDrawProps, TransformProps {
  geometry: MaybeRef<MeshGeometry>
  x?: MaybeRef<number>
  y?: MaybeRef<number>
  texture?: MaybeRef<BitmapSource | undefined> | undefined
  /** Texture sampling options (e.g. LINEAR filtering for smooth meshes). */
  textureOptions?: MaybeRef<TextureOptions | undefined> | undefined
  /**
   * Flat tint multiplied into the texture / vertex colours. Defaults to white,
   * so a geometry that already carries vertex colours needs no tint.
   */
  fill?: MaybeRef<string | undefined>
  /** Per-vertex RGB colours (3 floats per vertex). */
  vertexColors?: MaybeRef<Float32Array | undefined>
  /** Write depth (default true). Off for decals / soft shadows. */
  depthWrite?: MaybeRef<boolean | undefined>
  /** Apply scene fog (default true). Off for distant silhouettes. */
  fog?: MaybeRef<boolean | undefined>
  /** Cast into the shadow map (default true). Off for particles. */
  castShadow?: MaybeRef<boolean | undefined>
  /**
   * World-space surface-grain strength (0 = off). Needs the renderer's
   * `speckle` texture; the shader samples it at two scales and modulates the
   * albedo.
   */
  speckle?: MaybeRef<number | undefined>
  /** Blend mode for translucent geometry. */
  blendMode?: MaybeRef<BlendMode | undefined>
  /**
   * Skip lighting. The geometry's normals are dropped, so the fragment shader
   * keeps the flat colour — use for emissive parts (fire, embers).
   */
  unlit?: MaybeRef<boolean | undefined>
}

/**
 * Mesh — 3D triangle mesh primitive.
 *
 * @example
 * ```ts
 * <mesh geometry={marioGeo} texture={colormap} x={0} y={0} z={0} scale={32} rotationY={Math.PI} />
 * ```
 */
export const mesh: Component3D<MeshProps> = (props: MeshProps) => {
  /*
   * Static-ness is DERIVED, not declared.
   *
   * A prop is reactive when it is a ref or a getter (the compiler hands every
   * non-literal JSX attribute over as a getter), so scanning the props once at
   * mount answers "can this node ever change?" without any user annotation.
   *
   * Two different questions are answered here, because they have different
   * costs and different correctness rules:
   *
   *  - `transformStatic` — the LOCAL matrix never changes. Safe even under a
   *    moving parent: the parent's matrix is still applied every frame.
   *  - `staticContent` — the local matrix AND the ancestor chain never change,
   *    so the backend may cache the fully-transformed vertex streams.
   *
   * `geometry` is deliberately NOT part of the scan: it is data, not a
   * transform. Swapping it changes the array's identity, which the batch
   * cache already keys on — so a chunk that recycles once every few seconds
   * stays on the cached path instead of losing it to a `ref`.
   */
  const transformStatic = ![
    props.x, props.y, props.z,
    props.rotation, props.rotationX, props.rotationY, props.rotationZ,
    props.scale, props.scaleX, props.scaleY, props.scaleZ,
  ].some(isReactiveValue)

  /*
   * Which draw props disqualify a node from the cached path?
   *
   * Exactly the ones that feed data the batch BAKES into the cached streams
   * but does not include in the cache signature: the flat colour (`fill`),
   * `opacity` and `visible` all end up in the per-vertex colour array. Every
   * other prop — texture, vertexColors, normals, fog, blend, depthWrite,
   * castShadow — is part of the signature or the group key, so changing it
   * invalidates the entry and rebuilds it once.
   */
  const drawStatic = ![props.fill, props.opacity, props.visible].some(isReactiveValue)

  /** The local matrix, computed on the first draw of a static transform. */
  let cachedLocal: ReturnType<typeof localMatrix> | null = null

  return element({
    getBounds: () => null, // 3D — full redraw

    draw: (node: GfxNode) => {
      const geo = unref(props.geometry)
      const textureSource = unref(props.texture)
      const textureOptions = unref(props.textureOptions)
      const visible = unref(props.visible) ?? true
      const opacity = unref(props.opacity) ?? 1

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

      if (!visible || opacity <= 0 || !geo || geo.vertices.length === 0) return

      const transform = node.getCurrentTransform()
      const texture = textureSource ? node.createTexture(textureSource, textureOptions) : null

      // Compose the group's world matrix with this mesh's local transform.
      // The matrix path (not the decomposed fields) is what makes a mesh
      // follow a parent's Y rotation correctly.
      // A transform with no reactive prop can never change, so its matrix is
      // built once. This is safe under a moving parent: the parent's matrix is
      // still multiplied in every frame, only the LOCAL half is cached.
      let local = cachedLocal
      if (!local) {
        local = localMatrix({
          tx: x, ty: y, tz: z,
          rotationX, rotationY, rotationZ,
          scaleX, scaleY, scaleZ,
        })
        if (transformStatic) cachedLocal = local
      }
      const world = transform.matrix.multiply(local)

      const fill = unref(props.fill)
      const color = fill ? parseColor(fill) : { r: 1, g: 1, b: 1, a: 1 }
      color.a *= opacity * transform.opacity

      // Lighting is computed per-pixel in the fragment shader from world-space
      // normals (passed via `normals`). No CPU-side vertex color baking here.
      node.addShapeWith!(geo.vertices, color, world, {
        uv: geo.uv,
        texture,
        normals: unref(props.unlit) ? undefined : geo.normals,
        vertexColors: unref(props.vertexColors),
        depthWrite: unref(props.depthWrite),
        fog: unref(props.fog),
        castShadow: unref(props.castShadow),
        speckleStrength: unref(props.speckle),
        indices: geo.indices,
        // Derived, never declared: a node whose transform and draw props are
        // all plain values, sitting under a branch that is also static, is
        // cached by the batch layer.
        staticContent: drawStatic && transformStatic && (node.parent?.staticBranch ?? true),
        blendMode: unref(props.blendMode),
      })
    },

    deps: () => [
      unref(props.geometry),
      unref(props.texture),
      unref(props.textureOptions),
      unref(props.fill),
      unref(props.vertexColors),
      unref(props.depthWrite),
      unref(props.fog),
      unref(props.castShadow),
      unref(props.speckle),
      unref(props.blendMode),
      unref(props.unlit),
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
      unref(props.visible),
      unref(props.opacity),
    ],
  })
}
