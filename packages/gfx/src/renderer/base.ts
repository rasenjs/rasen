/**
 * Renderer — the abstract per-canvas engine, and the ONLY render concept.
 *
 * One Renderer owns everything a drawing surface needs:
 *
 *   - the batch: staging, grouping decisions and the transform loop
 *     (addShape / beginMesh / endMesh / flush), inherited by every backend
 *   - the frame loop: markDirty / requestRedraw → beginFrame → scene
 *     traversal → drawWorld → drawOverlay → endFrame
 *   - scene state: the group transform stack, camera, pointer handlers
 *
 * The subclasses fill in the graphics-API execution:
 *
 *   renderer/gl/index.ts  → WebGLRenderer
 *   renderer/gpu/index.ts → WebGPURenderer
 *
 * A tree's root GfxNode OWNS a Renderer (composition, not inheritance):
 * components see the node, the node forwards to the renderer.
 *
 * The sealed fast lane (beginMesh/endMesh) is documented at those methods.
 */

import { Mat4x4f, mat4x4f } from '@rasenjs/math'
import { rafSchedule } from '@rasenjs/core'
import type { Color } from '../types'
import type { BitmapSource, TextureOptions } from '../utils'
import { TransformStack } from '../transform-stack'
import type { TransformState, TransformInput } from '../transform-stack'
import type { GfxNode } from '../node'

/** 2D blend equation (affects how a draw is blended). Used for both 2D shapes
 *  and 2D-style meshes that emulate an additive/multiply/screen draw. */
export type BlendMode = 'normal' | 'additive' | 'multiply' | 'screen'

// ---------------------------------------------------------------------------
// Materials — an opt-in second pipeline
// ---------------------------------------------------------------------------

/**
 * A material is a caller-supplied shader pair drawn through its own program,
 * alongside the batches the built-in program handles.
 *
 * Why it exists: the built-in program has one fixed vertex layout and one fixed
 * lighting model. Anything with its own BRDF (physically based shading, a custom
 * effect) needs its own program, and forking the batch renderer to get one would
 * put the spine and instanced paths at risk.
 *
 * ## Cost when unused: none
 *
 * Nothing here runs unless a material is created. Submissions for shapes and
 * meshes do not gain a branch, and the frame pays a single `null` check (see
 * `draw`). That property is the whole reason the pass is a separate list rather
 * than a flag on every batch item, and it is asserted by a test.
 */

export type MaterialUniformType = 'float' | 'vec2' | 'vec3' | 'vec4' | 'mat4'

export interface MaterialUniformDeclaration {
  readonly name: string
  readonly type: MaterialUniformType
}

/** One interleaved vertex attribute, in the order it appears in the buffer. */
export interface MaterialAttribute {
  readonly name: string
  readonly components: 1 | 2 | 3 | 4
}

/**
 * A WGSL module for backends that take WGSL (WebGPU) instead of GLSL.
 *
 * The two backends do not share a shading language, so a material that wants to
 * run on both supplies both. Handing a WebGPU backend GLSL is not an error the
 * compiler can catch, so the backend simply refuses a material it has no source
 * for and `createMaterial` returns null.
 */
export interface MaterialWgslSource {
  module: string
  vertexEntry?: string
  fragmentEntry?: string
}

export interface MaterialOptions {
  vertex: string
  fragment: string
  /** Required by the WebGPU backend; ignored by the GL backend. */
  wgsl?: MaterialWgslSource
  /** The interleaved layout of the buffers passed to `drawMaterial`. */
  attributes: readonly MaterialAttribute[]
  /**
   * Uniforms the host may bind, in the order they appear in the uniform buffer.
   * `u_viewProj` and `u_model` are appendend by the renderer after these, so a
   * material does not have to be handed the camera.
   *
   * The layout is deliberately trivial: every declared uniform occupies one
   * 16-byte slot and a `mat4` occupies four. A WebGPU shader declares the matching
   * struct with one `vec4<f32>` per declared uniform (and `mat4x4<f32>` for the
   * two built-ins), which keeps the two sides easy to keep in step — the
   * alternative, std140 packing rules, is a class of bug for no benefit here.
   */
  uniforms?: readonly MaterialUniformDeclaration[]
  /** Sampler uniform names, bound from `MaterialDraw.textures` in order. */
  samplers?: readonly string[]
  blend?: BlendMode
  /**
   * Alpha-blended material. With `blend: 'normal'` (the default) the material
   * pass enables `GL_BLEND` (`SRC_ALPHA, ONE_MINUS_SRC_ALPHA`) only when this
   * flag is set; opaque materials stay unblended. Non-normal blend modes
   * (`additive` / `multiply` / `screen`) always enable blending.
   */
  transparent?: boolean
  /** Source colours are premultiplied by alpha: the source RGB blend factor
   *  becomes ONE instead of SRC_ALPHA (matching `ShapeOptions.premultiplied`). */
  premultiplied?: boolean
  depthTest?: boolean
  depthWrite?: boolean
  cull?: 'none' | 'back'
  /**
   * Skip tone mapping and the output transfer in `sceneOutput` (sets
   * `u_skipTonemap = 1`), mirroring the batch renderer's per-group flag. Use
   * for skyboxes / backgrounds whose colours are already final. Default false.
   */
  skipTonemap?: boolean
}

/**
 * Uniforms the renderer fills for EVERY material, so a shader can read the
 * camera, the lighting and the fog without the host wiring them up. A material
 * only declares the ones it uses; the rest resolve to null and are skipped.
 */
export const MATERIAL_BUILTIN_UNIFORMS = [
  'u_viewProj',
  'u_view',
  'u_projection',
  'u_model',
  'u_lightDir',
  'u_ambient',
  'u_ground',
  'u_sun',
  'u_fogColor',
  'u_fogDensity',
  'u_useFog',
  'u_fogPost',
  'u_srgbOut',
  'u_cameraPos',
  'u_useTonemap',
  'u_skipTonemap',
] as const

/**
 * Shadow uniforms the GL material pass fills for every material that declares
 * them (see `SCENE_SHADOW_GLSL`). Kept out of `MATERIAL_BUILTIN_UNIFORMS` so
 * the WebGPU material uniform layout is unchanged.
 */
export const MATERIAL_SHADOW_UNIFORMS = [
  'u_shadowMap',
  'u_shadowMatrix',
  'u_useShadow',
  'u_shadowMapSize',
] as const

export interface MaterialHandle {
  readonly id: number
}

export interface MaterialDraw {
  material: MaterialHandle
  /** Interleaved vertices matching the material's declared attributes. */
  vertices: Float32Array
  indices?: Uint32Array | Uint16Array | Uint32Array | number[]
  transform?: Mat4x4f | number[]
  uniforms?: Record<string, number | readonly number[] | Mat4x4f>
  textures?: readonly (TextureHandle | null)[]
  /** Draw order inside the pass; lower first. Defaults to submission order. */
  order?: number
  /**
   * Submit this draw into the shadow pass as a depth caster. Opt-in (default
   * false) so existing material scenes are unchanged. The caster uses the
   * material's `a_position` attribute (or its first 3-component attribute) and
   * the draw's world transform; vertex-shader displacement is not applied.
   */
  castShadow?: boolean
  /**
   * The geometry and transform never change, so the shadow pass may keep the
   * transformed depth buffer resident across frames.
   */
  staticContent?: boolean
  /**
   * Exclude this draw from the renderer's pre-pass (e.g. the planar reflection
   * pass). The main pass still draws it.
   */
  reflectionHidden?: boolean
  /**
   * This draw consumes the pre-pass output (e.g. the wet apron's planar
   * reflection). The pre-pass only runs when at least one such draw exists.
   */
  reflectionSource?: boolean
}

/**
 * Callback invoked after scene traversal and the world pass, before the main
 * material pass. It receives the queued material draws and the main camera's
 * view/projection matrices, so a host can render an auxiliary view (planar
 * reflection, mirror, probe) into its own target without re-traversing the
 * scene.
 */
export type PrePassCallback = (
  draws: readonly MaterialDraw[],
  view: Mat4x4f,
  projection: Mat4x4f,
) => void

// ---------------------------------------------------------------------------
// Shader passes — an opt-in third pipeline, for WGSL the caller owns entirely
// ---------------------------------------------------------------------------

/**
 * A *shader pass* is a caller-supplied WGSL module with the caller's own bind
 * group layouts, vertex layout and render targets, drawn through a pipeline
 * this renderer only creates and caches.
 *
 * Why it exists, and how it differs from a material: a material is a *contract*
 * — the renderer supplies the camera (`u_viewProj`, `u_model`) and dictates the
 * uniform packing, so a material only has to describe its own parameters. That
 * works when the renderer knows something about the shading model. It cannot
 * work for a shader that arrives already compiled, with its own reflection
 * tables, its own vertex layout and its own bindings — which is what a shader
 * extracted from a shipped game is. There is nothing to infer there and
 * inferring it would be a guess, so this layer refuses to:
 *
 *   - the **bindings** are declared by the caller, entry by entry, and become a
 *     `GPUBindGroupLayout` verbatim. This renderer never parses the WGSL to
 *     discover them: a shader may legally declare two resource variables at the
 *     same `@group/@binding` (the extracted set does, in 65 of 119 modules), and
 *     only the caller knows whether that is an alias to collapse or a mistake.
 *   - the **vertex layout** is declared, not derived from `@location` attributes:
 *     which attribute supplies which location depends on the mesh format, and a
 *     module may take no attributes at all.
 *   - the **targets** are declared. Target count and format are pipeline state in
 *     WebGPU, and a fragment stage does not carry them.
 *   - the **camera** is not supplied. There is no `u_viewProj` convention to
 *     append: a game shader reads whatever its own constant buffer holds.
 *
 * What this renderer does own is the part that is pure bookkeeping: shader
 * module creation, layout/pipeline caching, the bind groups' buffer uploads for
 * caller-supplied bytes, queueing, and the guarantee that all of it is free when
 * unused (one `null` check per frame — see `draw`).
 */
export type ShaderStageName = 'vertex' | 'fragment' | 'compute'

/** What the WGSL declares at a binding, in WebGPU's own vocabulary. */
export type ShaderBindingKind =
  | 'uniform'
  | 'storage'
  | 'read-only-storage'
  | 'texture'
  | 'storage-texture'
  | 'depth-texture'
  | 'sampler'
  | 'comparison-sampler'

export type ShaderSampleType = 'float' | 'unfilterable-float' | 'sint' | 'uint' | 'depth'

export type ShaderViewDimension = '1d' | '2d' | '2d-array' | 'cube' | 'cube-array' | '3d'

export type ShaderStorageAccess = 'write-only' | 'read-only' | 'read-write'

export type ShaderSamplerType = 'filtering' | 'non-filtering' | 'comparison'

/**
 * One binding, as the shader declares it. The only fields that matter are the
 * ones its `kind` uses; anything left out takes WebGPU's default for that kind.
 */
export interface ShaderBindingDeclaration {
  readonly binding: number
  readonly kind: ShaderBindingKind
  /** Stages that read this binding. Defaults to every stage of the pipeline. */
  readonly visibility?: readonly ShaderStageName[]
  /** `texture` only. A `float` sample type is the permissive choice. */
  readonly sampleType?: ShaderSampleType
  /** `texture`, `storage-texture`, `depth-texture`. */
  readonly viewDimension?: ShaderViewDimension
  /** `texture` only. */
  readonly multisampled?: boolean
  /** `storage-texture` only. */
  readonly access?: ShaderStorageAccess
  /** `storage-texture` only, and it must match the WGSL exactly. */
  readonly format?: GPUTextureFormat
  /** `sampler`, `comparison-sampler` only. */
  readonly samplerType?: ShaderSamplerType
  /** `uniform`, `storage`, `read-only-storage` only. */
  readonly hasDynamicOffset?: boolean
  /** `uniform`, `storage`, `read-only-storage` only. */
  readonly minBindingSize?: number
}

/** One bind group, at its explicit group index. */
export interface ShaderBindGroupDeclaration {
  readonly group: number
  readonly entries: readonly ShaderBindingDeclaration[]
}

export interface ShaderStageSource {
  /** The WGSL source. Two stages of one pipeline may come from two modules. */
  readonly module: string
  readonly entryPoint: string
}

export interface ShaderVertexAttribute {
  readonly shaderLocation: number
  readonly offset: number
  readonly format: GPUVertexFormat
}

/** One vertex buffer slot, exactly as `GPUVertexBufferLayout` states it. */
export interface ShaderVertexBuffer {
  readonly arrayStride: number
  readonly stepMode?: GPUVertexStepMode
  readonly attributes: readonly ShaderVertexAttribute[]
}

export interface ShaderColorTarget {
  readonly format: GPUTextureFormat
  /** A named blend mode, or a raw WebGPU blend state. Defaults to no blending. */
  readonly blend?: BlendMode | GPUBlendState
}

export interface ShaderPipelineOptions {
  /** Also part of the cache key: two pipelines that differ only in label are cached separately. */
  readonly label?: string
  readonly vertex?: ShaderStageSource & { readonly buffers?: readonly ShaderVertexBuffer[] }
  /**
   * Note the pass this renderer draws into has ONE colour attachment and no depth
   * attachment, so a pipeline declaring more targets, or a `depthStencil` state,
   * is created but cannot be drawn through it. A caller that needs such a
   * pipeline owns the pass it records (see the class doc on shader passes).
   */
  readonly fragment?: ShaderStageSource & { readonly targets: readonly ShaderColorTarget[] }
  readonly compute?: ShaderStageSource
  /** Every group the shader uses. Omitted groups get no layout entry. */
  readonly bindGroups?: readonly ShaderBindGroupDeclaration[]
  readonly topology?: GPUPrimitiveTopology
  readonly cullMode?: GPUCullMode
  readonly depthStencil?: GPUDepthStencilState
  /**
   * Called with the backend's reason when creation fails — a backend without
   * WGSL, a module that does not compile, an invalid layout. Creation still
   * returns `null` rather than throwing: a shader this renderer cannot host must
   * not take the frame down.
   */
  readonly onError?: (message: string) => void
}

export interface ShaderPipelineHandle {
  readonly id: number
}

export interface ShaderBindGroupHandle {
  readonly id: number
  readonly group: number
  readonly pipeline: ShaderPipelineHandle
}

/**
 * A binding's resource at creation time.
 *
 * Uniform/storage data may be handed over as bytes; this renderer then owns the
 * buffer, sizes it once and re-uploads per draw, so a caller does not have to
 * build a `GPUBuffer` and track the WebGPU lifetime rule that a buffer referenced
 * by a submitted command must not be destroyed until the queue is done with it.
 */
export interface ShaderBindingResource {
  readonly binding: number
  /** `uniform`, `storage`, `read-only-storage`: a buffer, or the bytes to upload. */
  readonly buffer?: GPUBuffer | ArrayBufferView
  /** Byte offset into a caller-owned `GPUBuffer`. */
  readonly offset?: number
  /** Byte size into a caller-owned `GPUBuffer`; defaults to the rest of it. */
  readonly size?: number
  /** `texture`, `depth-texture`, `storage-texture`. */
  readonly texture?: GPUTextureView
  /** `sampler`, `comparison-sampler`. */
  readonly sampler?: GPUSampler
  /** `external-texture`. */
  readonly externalTexture?: GPUExternalTexture
}

export interface ShaderBindGroupOptions {
  readonly group: number
  readonly entries: readonly ShaderBindingResource[]
  /** Called with the backend's reason when the group cannot be created. */
  readonly onError?: (message: string) => void
}

/** The result of the asynchronous half of pipeline creation (see `compileShaderPipeline`). */
export interface ShaderPipelineResult {
  readonly pipeline: ShaderPipelineHandle | null
  /** The backend's error text, or `null` when the pipeline is usable. */
  readonly error: string | null
}

export interface ShaderPassDraw {
  readonly pass: ShaderPipelineHandle
  /** Bound at `setBindGroup(i)` where `i` is the array index. `null` skips the slot. */
  readonly bindGroups: readonly (ShaderBindGroupHandle | null)[]
  /** Interleaved vertices for a single-buffer layout, uploaded by this renderer. */
  readonly vertices?: Float32Array
  /** Caller-owned buffers, for layouts with more than one slot. */
  readonly vertexBuffers?: readonly GPUBuffer[]
  /** Vertices to draw; defaults to `vertices` divided by the declared stride. */
  readonly vertexCount?: number
  readonly indices?: GPUBuffer
  readonly indexFormat?: GPUIndexFormat
  readonly indexCount?: number
  readonly firstIndex?: number
  readonly baseVertex?: number
  readonly instanceCount?: number
  /** Draw order inside the pass; lower first. Defaults to submission order. */
  readonly order?: number
}

export interface ShaderDispatch {
  readonly pass: ShaderPipelineHandle
  readonly bindGroups: readonly (ShaderBindGroupHandle | null)[]
  readonly workgroups: readonly [number, number, number]
}

export type GlPointerEventType = 'click' | 'pointerdown'

/**
 * Pointer handler registered by scene components (e.g. the spine pick).
 * Receives canvas-local CSS coordinates. Returns true if the event was
 * consumed (stops bubbling to remaining handlers).
 */
export type GlPointerHandler = (type: GlPointerEventType, x: number, y: number) => boolean

/**
 * Opaque texture handle.
 *
 * WebGL hands out a `WebGLTexture`, WebGPU a `GPUTexture`. The batch layer
 * only ever passes handles back to the renderer that produced them, so it
 * does not need to know which — and must not pretend both APIs share a type.
 */
export type TextureHandle = any

/**
 * A sealed fast-lane mesh group (see beginMesh/endMesh). The component
 * writes world-space positions / packed colors / uvs / indices directly into
 * the shared staging arrays at [vBase..] / [iBase..]; the group is drawn
 * with a straight upload of those ranges — no per-vertex copy pass.
 */
export interface SealedMesh {
  vBase: number
  vCount: number
  iBase: number
  iCount: number
  textures: (TextureHandle | null)[]
  blendMode: BlendMode
  premultiplied: boolean
  skipTonemap: boolean
  /** Producer guarantee: this mesh did NOT write its uv / packed-color /
   *  index streams into the staging this frame, so the staging bytes at the
   *  mesh's range are identical to what was there last frame. The backend
   *  may then skip re-uploading those streams IF it knows the GPU buffer
   *  still holds that content (its own range/epoch bookkeeping decides).
   *  Positions are never covered — animated producers rewrite them every
   *  frame. Defaults to false (always upload) — a wrong `true` skips a
   *  needed upload and renders stale streams. */
  unchangedUv?: boolean
  unchangedColor?: boolean
  unchangedIndices?: boolean
}

export interface BatchItem {
  vertices: Float32Array
  color: Color
  transform: Mat4x4f
  uv?: Float32Array
  texture?: TextureHandle | null
  /** Optional per-vertex colors (RGB per vertex, overrides uniform color). */
  vertexColors?: Float32Array
  /** Optional per-vertex world-space normals (enables per-pixel lighting). */
  normals?: Float32Array
  /** Disable depth writing (e.g. skybox). Defaults to true. */
  depthWrite?: boolean
  /** Render layer (0 = main world, others = overlay passes). Default 0. */
  layer?: number
  /** Skip tonemapping (e.g. skybox keeps its original vivid colours). */
  skipTonemap?: boolean
  /** Apply scene fog. Defaults to true; false opts a distant silhouette out. */
  fog?: boolean
  /**
   * Cast into the directional shadow map. Defaults to true; false keeps
   * particles and other non-solid geometry out of the depth pass, which is
   * where most of its vertex cost comes from.
   */
  castShadow?: boolean
  /** World-space surface-grain strength (0 = off; needs the renderer's speckle texture). */
  speckleStrength?: number
  /** Use premultiplied-alpha blending (ONE, ONE_MINUS_SRC_ALPHA). Required
   *  for atlases exported with premultiplied alpha (pma:true). Default false
   *  uses straight-alpha blending (SRC_ALPHA, ONE_MINUS_SRC_ALPHA). */
  premultiplied?: boolean
  /** 2D blend equation (normal/additive/multiply/screen). Default normal. */
  blendMode?: BlendMode
  /**
   * Alpha below this is discarded instead of blended; 0 disables the test.
   *
   * Pixel art must be cut out rather than blended, because a sprite drawn as a
   * depth-tested quad needs its transparent region to write NO depth (or the
   * hole would occlude what stands behind it) while its opaque region writes
   * depth (or nothing could occlude the sprite). Blending cannot do both.
   */
  alphaCutoff?: number
  /** Optional triangle index list into `vertices` (3 entries per triangle).
   * When EVERY item in a group carries indices, the group draws indexed:
   * unique vertices are transformed and uploaded once instead of once per
   * triangle (~3× less CPU transform work and upload on shared-vertex
   * meshes). Backends that cannot draw indexed (and mixed groups) expand
   * indexed items through the index list inside the transform loop. */
  indices?: Uint16Array | Uint32Array | number[]
  /** Hint that `transform` is a pure translation matrix (only source[12..14]
   * non-zero, all other diagonal=1 off-diagonal=0). The transform pass then
   * skips 9 multiplies per vertex and adds source[12..14] directly. */
  translationOnly?: boolean
  /** Opt-in RGBA8 packed color. Two forms accepted:
   *  - `Uint8Array` of length 4 * vertexCount (per-vertex RGBA8 stream)
   *  - a `{ r, g, b, a }` uniform color object — the batch renderer
   *    expands it once into the group's packed stream (avoids caller-side
   *    per-frame allocation for the common single-tint-per-shape case).
   * Mutually exclusive with `vertexColors`. When set, the group is uploaded
   * as normalized bytes (shader still sees vec4 [0,1]). */
  packedColor?: Uint8Array | Color
  /** Fast-lane sealed mesh (beginMesh/endMesh). When present, the item is a
   * group marker: the backend uploads the staging ranges directly and draws
   * indexed — no per-vertex transform/copy pass. */
  sealed?: SealedMesh
  /** World-space AABB (minX, minY, minZ, maxX, maxY, maxZ), computed at
   *  submission time when culling is enabled. Items without bounds are
   *  always drawn (conservative). */
  bounds?: Float32Array
  /** Producer guarantee: this item's vertices / uv / vertexColors / indices
   *  array CONTENTS did not change since the previous submission of the
   *  same arrays, and only the transform may differ. The transform loop
   *  then skips re-transforming when the transform is unchanged too
   *  (group-level cache). Opt-in — a wrong `true` renders stale geometry. */
  staticContent?: boolean
}

/**
 * A shadow-casting submission, kept alive until the shadow pass runs.
 *
 * The batch flushes mid-traversal once the pending vertex count crosses
 * `maxBatchSize`, so by the time `drawWorld` runs the shadow pass the large
 * meshes (a yard, a terrain) have already been drawn and released. The shadow
 * pass therefore reads this list — every caster submitted this frame — instead
 * of the remaining `batchItems`.
 */
export interface ShadowCaster {
  vertices: Float32Array
  transform: Mat4x4f
  indices?: Uint16Array | Uint32Array | number[]
  /** Floats per vertex for interleaved material buffers (default 3). */
  stride?: number
  /** Position attribute offset inside one vertex, in floats (default 0). */
  positionOffset?: number
  staticContent?: boolean
}

/** Max textures merged into one draw call (sampler array size in the
 *  fragment shaders). Validated by benchmark/gfx A/B E4. */
export const MAX_TEXTURES_PER_DRAW = 4

/** Item-level grouping key for the merged flush. Every component is an
 * item-level boolean so groups are flag-homogeneous — the some()/every()
 * derivations in a backend's drawGroup then reduce to the shared item value
 * and per-item output matches the legacy (texture, blend) grouping exactly.
 * Numeric bitfield (not a template string): flushMerged evaluates this per
 * item per flush — 60k+ string allocations/frame at 200 spine instances.
 *
 * Exported so every backend's flush groups items IDENTICALLY. Two copies of
 * this rule that drift apart would make the APIs emit different draw
 * groupings, and therefore different pixels. */
export function mergedGroupKey(it: BatchItem): number {
  const blend = it.blendMode === 'additive' ? 1 : it.blendMode === 'multiply' ? 2 : it.blendMode === 'screen' ? 3 : 0
  return blend
    | (it.texture ? 4 : 0)
    | (it.premultiplied === true ? 8 : 0)
    | (it.skipTonemap === true ? 16 : 0)
    | (it.depthWrite === false ? 32 : 0)
    | (it.normals && it.normals.length > 0 ? 64 : 0)
    | (it.sealed ? 128 : 0)
    // Fog is a shader uniform, so a fogged and an unfogged item cannot share
    // a draw. Bit 16: bits 8..15 are the alpha cutoff byte.
    | (it.fog === false ? 65536 : 0)
    // The cutoff is a shader UNIFORM, so items that disagree cannot share a
    // draw. Eight bits above the flags: two different cutoffs must not merge.
    | (cutoffByteOf(it) << 8)
    // The speckle strength is a shader UNIFORM too — quantized to a byte
    // above the fog bit so two strengths never merge into one draw.
    | (speckleByteOf(it) << 17)
    // Packed (RGBA8) and float colour items use different attribute formats
    // and upload paths; a mixed group would upload one stream for both.
    | (it.packedColor !== undefined ? (1 << 25) : 0)
}

/** The item's cutoff as a byte, so it can live inside the merge key. */
export function cutoffByteOf(it: BatchItem): number {
  const cutoff = it.alphaCutoff
  if (cutoff === undefined || !(cutoff > 0)) return 0
  return Math.min(255, Math.round(cutoff * 255))
}

/** The item's speckle strength as a byte (0 = off), for the merge key. */
export function speckleByteOf(it: BatchItem): number {
  const s = it.speckleStrength
  if (s === undefined || !(s > 0)) return 0
  return Math.min(255, Math.round(s * 100))
}


/** Object-form transform → matrix (Mat4x4f / raw arrays pass through). */
function toMatrixInput(transform: Mat4x4f | Float32Array | number[] | TransformInput): Mat4x4f {
  if (transform instanceof Mat4x4f) return transform
  if (transform instanceof Float32Array || Array.isArray(transform)) {
    return Mat4x4f.fromArray(transform)
  }
  return Mat4x4f.identity()
    .multiply(Mat4x4f.translate(transform.tx, transform.ty, transform.tz ?? 0))
    .multiply(Mat4x4f.rotateX(transform.rotationX ?? 0))
    .multiply(Mat4x4f.rotateY(transform.rotationY ?? 0))
    .multiply(Mat4x4f.rotateZ(transform.rotationZ ?? 0))
    .multiply(Mat4x4f.scale(transform.scaleX ?? 1, transform.scaleY ?? 1, transform.scaleZ ?? 1))
}

/**
 * The vertex streams a legacy group produces, in one build pass.
 *
 * A backend's drawGroup receives these streams and only uploads + draws them.
 * Keeping the build here means the transform math exists ONCE — a duplicated
 * loop in a second backend would drift and render differently per API.
 */
export interface GroupStreams {
  /** Dedicated scratch arrays; valid up to the *Count fields. */
  positions: Float32Array
  colors: Float32Array
  packedColors: Uint8Array
  uvs: Float32Array
  normals: Float32Array
  texIndices: Float32Array
  /** Combined index list (indexed path), undefined on the fallback path. */
  indices: Uint32Array
  totalVertices: number
  totalIndices: number
  /** Every item carries an index list AND the backend can draw indexed. */
  allIndexed: boolean
  hasNormals: boolean
  /** Every item uses the RGBA8 packed-color stream. */
  allPackedColor: boolean
  hasTexture: boolean
  /** Filled element counts (the upload reads up to these). */
  colorCount: number
  packedColorCount: number
  uvCount: number
  normalCount: number
  /**
   * Set when this stream set came from the static cache — its content only
   * changes when the cache entry changes, so a backend may keep the uploaded
   * bytes on the GPU instead of re-sending them every frame.
   *
   * This is the difference between a baked world that costs nothing per frame
   * and one that re-uploads several megabytes of unchanged vertices: the whole
   * point of the static path.
   */
  staticKey?: string
}

export abstract class Renderer {
  private batchItems: BatchItem[] = []
  private maxBatchSize = 100000
  /** Every shadow caster submitted this frame (see {@link ShadowCaster}). */
  protected shadowCasters: ShadowCaster[] = []
  /** Recycled shadow-caster records (one per submission per frame). */
  private shadowCasterPool: ShadowCaster[] = []
  private shadowCasterPoolIndex = 0

  // --- shared CPU staging (the fast lane writes into these directly) --------
  private positionsArray: Float32Array | null = null
  private colorsArray: Float32Array | null = null
  /** Packed RGBA8 per-vertex color stream (opt-in via BatchItem.packedColor).
   *  The shader still sees vec4 [0,1] via the normalized upload. */
  private packedColorsArray: Uint8Array | null = null
  private uvsArray: Float32Array | null = null
  private normalsArray: Float32Array | null = null
  private currentCapacity = 0
  /** texIndex staging. Fast-lane producers never stage texIndices (single
   *  texture per run), so this holds stale values from legacy multi-texture
   *  groups — the sealed path must upload ZEROS over its range, not this. */
  protected texIndicesArray: Float32Array | null = null

  /** Legacy-group transform scratch — DEDICATED, never the shared fast-lane
   *  staging (see transformGroup). Grown lazily to the largest group. */
  private groupPositions: Float32Array | null = null
  private groupColors: Float32Array | null = null
  private groupPackedColors: Uint8Array | null = null
  private groupUvs: Float32Array | null = null
  private groupNormals: Float32Array | null = null
  private groupTexIndices: Float32Array | null = null

  /** Index-list scratch. SHARED between the legacy groups (transformGroup,
   *  grows WITHOUT copy — it rewrites the whole list) and the fast lane
   *  (beginMesh, grows WITH COPY — staged ranges must survive). */
  private indicesArray: Uint32Array | null = null
  private indexCapacity = 0

  protected viewMatrix: Mat4x4f
  protected projectionMatrix: Mat4x4f
  /** Set by the camera setters; backends use it to skip redundant uploads. */
  protected frameDirty = true

  /** Active shadow map (opaque handle + light view-projection). */
  private activeShadow: { map: TextureHandle; matrix: Mat4x4f } | null = null

  /** Optional auxiliary-view callback (see {@link PrePassCallback}). */
  private prePass: PrePassCallback | null = null

  /** Recycled BatchItem objects (see addShape / flush). */
  /**
   * Draws queued for the material pass, or `null` when nothing has ever
   * submitted one. Allocating lazily is what keeps this free for every existing
   * scene.
   */
  private materialDraws: MaterialDraw[] | null = null

  /**
   * Shader-pass queues, `null` until something submits one. Same lazy shape as
   * `materialDraws`: a scene that never creates a shader pipeline pays one
   * `null` check per frame and nothing else.
   */
  private shaderDraws: ShaderPassDraw[] | null = null
  private shaderDispatches: ShaderDispatch[] | null = null

  private itemPool: BatchItem[] = []

  /** O(1) pending-vertex counter (a per-addShape O(n) reduce used to make the
   *  whole flush O(n²) in high-volume shape scenes). */
  private _pendingVertexCount = 0

  /** Recycled SealedMesh payloads (see endMesh / releaseItems). */
  private sealedPool: SealedMesh[] = []

  /** Reusable span view handed out by beginMesh (one per batch, mutated).
   *  The `unchanged*` fields are the producer's clean-stream declaration read
   *  by endMesh; beginMesh clears them so a span can never leak a previous
   *  mesh's declaration. */
  private meshSpan: {
    vBase: number; iBase: number; vCap: number; iCap: number
    pos: Float32Array; col: Uint8Array; uv: Float32Array; idx: Uint32Array
    unchangedUv?: boolean; unchangedColor?: boolean; unchangedIndices?: boolean
  } | null = null
  /** Staging vertices reserved this frame (legacy addShape items and fast
   *  lane reservations share one watermark so ranges never overlap). Reset
   *  to 0 by flush. */
  private vertexWatermark = 0
  private indexWatermark = 0

  /** Cached zero-filled texIndex scratch for the sealed path's re-zero upload
   *  (grown on demand; content stays zero forever). */
  private zeroTexIndicesScratch: Float32Array = new Float32Array(0)

  readonly parent = null
  readonly children: GfxNode[] = []
  /** Backend context handle (GL context / canvas). */
  abstract get ctx(): unknown

  protected readonly options: {
    clearColor: string
    continuousRender: boolean
    schedule?: (cb: () => void) => () => void
    /** View-frustum culling (off by default). When on, every submission
     *  computes a world-space AABB and flush rejects items whose AABB lies
     *  entirely outside the current view×projection. See flush(). */
    culling: boolean
  }

  /** 解析后的帧调度器（构造期确定，不依赖全局探测时序） */
  protected readonly scheduleFrame: (cb: () => void) => () => void
  protected cancelScheduled: (() => void) | null = null
  protected cancelContinuous: (() => void) | null = null
  protected needsFullRedraw = true

  /** Group-hierarchy transform stack (shared implementation, see transform-stack.ts). */
  protected transforms = new TransformStack()
  /** Scene-registered pointer handlers (pure — fed by the host adapter). */
  protected pointerHandlers = new Set<GlPointerHandler>()

  constructor(options: { clearColor?: string; continuousRender?: boolean; schedule?: (cb: () => void) => () => void; culling?: boolean } = {}) {
    this.options = {
      clearColor: options.clearColor ?? '#000000',
      continuousRender: options.continuousRender ?? false,
      schedule: options.schedule,
      culling: options.culling ?? false,
    }
    this.projectionMatrix = Mat4x4f.identity()
    this.viewMatrix = Mat4x4f.identity()
    // 帧源：注入优先，否则用 core 的默认（rAF，无 rAF 时 setTimeout 兜底）。
    // 它保证返回可用帧源，所以连续渲染不需要再判断"有没有帧源"。
    this.scheduleFrame = options.schedule ?? rafSchedule()
    if (this.options.continuousRender) {
      const loop = () => {
        this.needsFullRedraw = true
        this.draw()
        this.cancelContinuous = this.scheduleFrame(loop)
      }
      this.cancelContinuous = this.scheduleFrame(loop)
    }
  }

  // --- frame loop -----------------------------------------------------------

  /** 标脏：调度一次重绘（v1 一律全量重绘） */
  markDirty() {
    this.needsFullRedraw = true
    this.scheduleDraw()
  }

  private scheduleDraw() {
    // Continuous mode redraws every frame — no need to schedule event-driven
    // redraws on top of that.
    if (this.options.continuousRender) return
    if (this.cancelScheduled !== null) return

    const cancel = this.scheduleFrame(() => {
      this.cancelScheduled = null
      this.draw()
    })
    // Wrap: external cancel must also reset the pending state, otherwise
    // subsequent markDirty calls would be dead-locked.
    this.cancelScheduled = () => {
      cancel()
      this.cancelScheduled = null
    }
  }

  /**
   * Host-requested redraw.
   *
   * In on-demand mode this draws synchronously (a resize must repaint before
   * the browser presents the resized buffer). In continuous mode the rAF loop
   * already draws every frame, so drawing here as well would render the same
   * frame twice — `setCamera` runs every frame in games. Defer to the loop.
   */
  requestRedraw() {
    if (this.cancelScheduled !== null) {
      this.cancelScheduled()
      this.cancelScheduled = null
    }
    this.needsFullRedraw = true
    if (this.options.continuousRender) return
    this.draw()
  }

  /** Draw immediately, even in continuous mode (used by resize paths). */
  protected redrawNow() {
    if (this.cancelScheduled !== null) {
      this.cancelScheduled()
      this.cancelScheduled = null
    }
    this.needsFullRedraw = true
    this.draw()
  }

  /** The frame: begin → scene traversal (submissions) → world → overlay → end. */
  draw() {
    if (!this.needsFullRedraw) return
    this.needsFullRedraw = false
    // Compute first: a dispatch may produce what this frame's draws sample, and
    // WebGPU executes queue submissions in order. Like the passes below, the
    // whole thing is one null check when nothing ever dispatched.
    const dispatches = this.shaderDispatches
    if (dispatches !== null && dispatches.length > 0) {
      this.dispatchShaderPassQueue(dispatches)
      dispatches.length = 0
    }
    this.beginFrame()
    // Shadow casters are collected during the traversal below (the batch may
    // flush mid-traversal, so the shadow pass cannot read batchItems).
    this.shadowCasters.length = 0
    this.shadowCasterPoolIndex = 0
    // Pre-order traversal of the scene-tree roots. Group nodes push their
    // transform before recursing children and pop afterwards, so subtree
    // transforms compose naturally.
    for (const root of this.children) root.draw()
    this.drawWorld()
    this.drawOverlay()
    // The material pass, if anything queued one this frame. One null check per
    // frame is the entire cost for scenes that never use materials.
    const materialDraws = this.materialDraws
    if (this.prePass && materialDraws !== null && materialDraws.length > 0) {
      try {
        this.prePass(materialDraws, this.viewMatrix, this.projectionMatrix)
      } catch (error) {
        console.error('[gfx] pre-pass failed:', error)
      }
    }
    if (materialDraws !== null && materialDraws.length > 0) {
      this.drawMaterialPass(materialDraws)
      materialDraws.length = 0
    }
    // ...and the shader pass, for the same reason and at the same cost.
    const shaderDraws = this.shaderDraws
    if (shaderDraws !== null && shaderDraws.length > 0) {
      this.drawShaderPassQueue(shaderDraws)
      shaderDraws.length = 0
    }
    this.endFrame()
  }

  /** Prepare the drawing surface: viewport + clear (GL) / open the clear pass (WebGPU). */
  protected abstract beginFrame(): void
  /** Draw the main world (layer 0). GL additionally renders the shadow pass first. */
  protected abstract drawWorld(): void
  /** Composite the overlay layer (dual-camera passes), if one is configured. */
  protected abstract drawOverlay(): void
  /** Flush/submit the frame (WebGPU ends + submits the command buffer). */
  protected abstract endFrame(): void

  // --- scene state ----------------------------------------------------------

  /** Camera configuration (2D pan/zoom pair; backends may extend). */
  camera?: { x?: number; y?: number; zoom?: number }

  getCurrentTransform(): TransformState {
    return this.transforms.snapshot()
  }

  /** Current composed world matrix without allocating a snapshot object. */
  getCurrentMatrix(): Mat4x4f {
    return this.transforms.currentMatrix()
  }

  /**
   * Drawing-buffer size in physical pixels. Hosts that own render targets
   * (planar reflection, custom passes) size them from this rather than reading
   * a backend-specific canvas object.
   */
  getDrawingBufferSize(): [number, number] {
    return this.drawingBufferSize?.() ?? [0, 0]
  }

  /** Backends override this to report their drawing buffer extent. */
  protected drawingBufferSize?: () => [number, number]

  pushTransform(transform: Partial<TransformState> | TransformInput) {
    this.transforms.push(transform)
  }

  popTransform() {
    this.transforms.pop()
  }

  getViewMatrix(): Mat4x4f {
    return this.viewMatrix
  }

  addPointerHandler(handler: GlPointerHandler): () => void {
    this.pointerHandlers.add(handler)
    return () => this.pointerHandlers.delete(handler)
  }

  /** PUBLIC entry for host adapters: dispatch a pointer event (canvas-local
   *  CSS coordinates) to registered scene handlers. The renderer never sees
   *  native event objects — same contract as the canvas-2d dispatchPointer. */
  dispatchPointer(type: GlPointerEventType, x: number, y: number): void {
    for (const handler of this.pointerHandlers) {
      if (handler(type, x, y)) return
    }
  }

  /** GfxNode tree hooks (the root node registers itself here). */
  addRoot(node: GfxNode): void {
    this.children.push(node)
    this.markDirty()
  }

  removeRoot(node: GfxNode): void {
    const i = this.children.indexOf(node)
    if (i >= 0) this.children.splice(i, 1)
    this.markDirty()
  }

  // --- backend contract -----------------------------------------------------

  /** Whether this backend merges same-flag different-texture neighbours into
   *  one draw (needs a sampler array). WebGL2 yes, WebGL1 no, WebGPU yes. */
  protected abstract get mergedGrouping(): boolean

  /** Allocate GPU vertex storage for `totalVertices` (orphaning is fine). */
  protected abstract ensureBufferCapacity(totalVertices: number): void
  /** Grow the GPU-side index buffer to `indexCapacity` elements. */
  protected abstract growIndexBuffer(indexCapacity: number): void

  protected abstract drawGroup(items: BatchItem[], textures: (TextureHandle | null)[]): void
  protected abstract drawSealedRun(items: BatchItem[], start: number, end: number): void

  abstract createTexture(source: BitmapSource, options?: TextureOptions): TextureHandle
  abstract deleteTexture(texture: TextureHandle): void

  // --- materials -----------------------------------------------------------

  /** Whether a material pass has ever been used. */
  get materialsActive(): boolean {
    return this.materialDraws !== null
  }

  /**
   * Compile a material, or `null` when the backend cannot (a backend without
   * support returns null rather than throwing, so a scene stays renderable).
   */
  createMaterial(options: MaterialOptions): MaterialHandle | null {
    return this.createMaterialProgram(options)
  }

  /** Compile a material and queue one draw with it. */
  drawMaterial(draw: MaterialDraw): void {
    ;(this.materialDraws ??= []).push(draw)
  }

  /** Drop a material and any queued draws that referenced it. */
  destroyMaterial(handle: MaterialHandle): void {
    const queue = this.materialDraws
    if (queue) {
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].material === handle) queue.splice(i, 1)
      }
    }
    this.releaseMaterial(handle)
  }

  /** Backend hook: compile the program. Default: unsupported. */
  protected createMaterialProgram(_options: MaterialOptions): MaterialHandle | null {
    return null
  }

  /** Backend hook: release the program. Default: nothing to release. */
  /** Free the program behind a handle. */
  releaseMaterial(_handle: MaterialHandle): void {}

  /** Backend hook: draw the queued material pass. Default: nothing to draw. */
  protected drawMaterialPass(_draws: readonly MaterialDraw[]): void {}

  // --- shader passes --------------------------------------------------------

  /** Whether a shader pass has ever been created. */
  get shaderPassesActive(): boolean {
    return this.shaderDraws !== null || this.shaderDispatches !== null
  }

  /**
   * Ask the backend for a shader pipeline. `null` when this backend cannot host
   * it (only the WebGPU backend takes WGSL at all), which is why a caller must
   * treat `null` as "this effect is unavailable here" rather than as an error.
   *
   * WebGPU reports two different classes of failure at two different times: a
   * layout or state mistake throws here (and is reported to `options.onError`),
   * while a WGSL compile error is only knowable asynchronously. So a non-null
   * handle means the state was accepted, not that the module compiles — use
   * `compileShaderPipeline` when that distinction matters.
   */
  createShaderPipeline(options: ShaderPipelineOptions): ShaderPipelineHandle | null {
    return this.createShaderPipelineProgram(options)
  }

  /**
   * Create a shader pipeline and wait for the backend to confirm it — module
   * compilation included — reporting the error text instead of failing silently.
   * On failure the pipeline is released, so the returned handle is `null`.
   */
  async compileShaderPipeline(options: ShaderPipelineOptions): Promise<ShaderPipelineResult> {
    const pipeline = this.createShaderPipeline(options)
    if (!pipeline) {
      return { pipeline: null, error: 'the backend refused the pipeline' }
    }
    const error = await this.validateShaderPipeline(options)
    if (error !== null) {
      this.destroyShaderPipeline(pipeline)
      return { pipeline: null, error }
    }
    return { pipeline, error: null }
  }

  /** Build a bind group for `pipeline`'s group at `options.group`. */
  createShaderBindGroup(
    pipeline: ShaderPipelineHandle,
    options: ShaderBindGroupOptions,
  ): ShaderBindGroupHandle | null {
    return this.createShaderBindGroupResources(pipeline, options)
  }

  /** Drop a pipeline. Queued draws and dispatches using it are dropped too. */
  destroyShaderPipeline(handle: ShaderPipelineHandle): void {
    const drop = <T extends { pass: ShaderPipelineHandle }>(queue: T[] | null): void => {
      if (!queue) return
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].pass === handle) queue.splice(i, 1)
      }
    }
    drop(this.shaderDraws)
    drop(this.shaderDispatches)
    this.releaseShaderPipeline(handle)
  }

  /**
   * Drop a bind group. Safe to call while draws that reference it are queued:
   * WebGPU semaphores GPU resources at submit, and this renderer drops the
   * reference rather than destroying anything the queue may still read.
   */
  destroyShaderBindGroup(handle: ShaderBindGroupHandle): void {
    this.releaseShaderBindGroup(handle)
  }

  /** Queue one draw with a shader pipeline. */
  drawShaderPass(draw: ShaderPassDraw): void {
    ;(this.shaderDraws ??= []).push(draw)
  }

  /** Queue one compute dispatch. Runs before the frame's render pass. */
  dispatchShaderPass(dispatch: ShaderDispatch): void {
    ;(this.shaderDispatches ??= []).push(dispatch)
  }

  /** Backend hook: create the pipeline. Default: unsupported. */
  protected createShaderPipelineProgram(_options: ShaderPipelineOptions): ShaderPipelineHandle | null {
    return null
  }

  /** Backend hook: confirm the pipeline compiles (or explain why not). */
  protected async validateShaderPipeline(_options: ShaderPipelineOptions): Promise<string | null> {
    return 'this backend does not host WGSL pipelines'
  }

  /** Backend hook: create the bind group. Default: unsupported. */
  protected createShaderBindGroupResources(
    _pipeline: ShaderPipelineHandle,
    _options: ShaderBindGroupOptions,
  ): ShaderBindGroupHandle | null {
    return null
  }

  /** Backend hook: release the pipeline. */
  protected releaseShaderPipeline(_handle: ShaderPipelineHandle): void {}

  /** Backend hook: release the bind group. */
  protected releaseShaderBindGroup(_handle: ShaderBindGroupHandle): void {}

  /** Backend hook: draw the queued shader pass. Default: nothing to draw. */
  protected drawShaderPassQueue(_draws: readonly ShaderPassDraw[]): void {}

  /** Backend hook: run the queued compute dispatches. Default: nothing to run. */
  protected dispatchShaderPassQueue(_dispatches: readonly ShaderDispatch[]): void {}

  abstract destroy(): void

  // --- camera ---------------------------------------------------------------

  setViewMatrix(view: Mat4x4f) {
    this.viewMatrix = view
    this.frameDirty = true
    this.frustumDirty = true
  }

  setProjectionMatrix(projection: Mat4x4f) {
    this.projectionMatrix = projection
    this.frameDirty = true
    this.frustumDirty = true
  }

  /**
   * Expose the pending batch items (used by the shadow pass before flush).
   */
  getBatchItems(): BatchItem[] {
    return this.batchItems
  }

  /**
   * Enable/disable shadow mapping for the next draw.
   * @param shadowMap depth texture
   * @param shadowMatrix light view-projection matrix (maps world → light clip)
   */
  setShadowMap(shadowMap: TextureHandle | null, shadowMatrix: Mat4x4f | null) {
    this.activeShadow = shadowMap && shadowMatrix ? { map: shadowMap, matrix: shadowMatrix } : null
  }

  /** Shadow state accessor for backends (drawGroup/drawSealedRun apply it). */
  protected getShadow(): { map: TextureHandle; matrix: Mat4x4f } | null {
    return this.activeShadow
  }

  /**
   * Install (or clear) the auxiliary-view pre-pass. The callback runs after
   * the world pass and before the main material pass, with the frame's queued
   * material draws and the main camera matrices.
   */
  setPrePass(callback: PrePassCallback | null): void {
    this.prePass = callback
  }

  /**
   * Material draws queued for this frame (null when no material was ever
   * submitted). Backends read this before `drawMaterialPass` so material
   * casters can join the shadow pass, which runs earlier in the frame.
   */
  protected getMaterialDraws(): readonly MaterialDraw[] | null {
    return this.materialDraws
  }

  /**
   * How many distinct textures one merged draw group may carry on this
   * backend. The fragment shader's sampler array is only one half of the
   * contract: WebGL1 has no per-vertex texture index (the `texIndices`
   * stream is WebGL2-only), so a group with more than one texture would draw
   * every item against `textures[0]` — wrong texels on everything but the
   * first texture. Backends without multi-texture support return 1 here and
   * `flushMerged` chunks accordingly, keeping each group single-texture.
   */
  protected get maxTexturesPerDraw(): number {
    return MAX_TEXTURES_PER_DRAW
  }

  // --- submission -----------------------------------------------------------

  /** Component-facing form: addShape(batchKey, vertices, color, transform, ...)
   *  (batchKey is a debug tag, ignored) or the raw addShape(vertices, color,
   *  transform, ...) form. */
  addShape(
    batchKeyOrVertices: string | Float32Array,
    colorOrVertices?: Color | Float32Array,
    transformOrColor?: Mat4x4f | Float32Array | number[] | TransformInput | Color,
    uvOrTransform?: Float32Array | Mat4x4f | Float32Array | number[] | TransformInput,
    textureOrUv?: TextureHandle | null | Float32Array,
    vertexColorsOrTexture?: Float32Array | TextureHandle | null,
    depthWriteOrVertexColors?: boolean | Float32Array,
    normalsOrDepthWrite?: Float32Array | boolean,
    layerOrNormals?: number | Float32Array,
    skipTonemapOrLayer?: boolean | number,
    premultipliedOrSkipTonemap?: boolean,
    blendModeOrPremultiplied?: BlendMode,
    indicesOrBlendMode?: Uint16Array | Uint32Array | number[] | BlendMode,
    translationOnlyOrIndices?: boolean | Uint16Array | Uint32Array | number[],
    packedColorOrTranslationOnly?: Uint8Array | Color | boolean,
    staticContent?: boolean,
  ): void {
    if (typeof batchKeyOrVertices === 'string') {
      // component form: shift args by one
      this.addShapeInternal(
        colorOrVertices as Float32Array,                    // vertices
        transformOrColor as Color,                          // color
        toMatrixInput(uvOrTransform as Mat4x4f | Float32Array | number[] | TransformInput), // transform
        textureOrUv as Float32Array | undefined,            // uv
        vertexColorsOrTexture as TextureHandle | null | undefined, // texture
        depthWriteOrVertexColors as Float32Array | undefined,      // vertexColors
        normalsOrDepthWrite as boolean | undefined,                // depthWrite
        layerOrNormals as Float32Array | undefined,                // normals
        skipTonemapOrLayer as number | undefined,                  // layer
        premultipliedOrSkipTonemap as boolean | undefined,         // skipTonemap
        blendModeOrPremultiplied as boolean | undefined,           // premultiplied
        indicesOrBlendMode as BlendMode | undefined,               // blendMode
        translationOnlyOrIndices as Uint16Array | Uint32Array | number[] | undefined, // indices
        packedColorOrTranslationOnly as boolean | undefined,       // translationOnly
        arguments[15] as Uint8Array | Color | undefined,           // packedColor
        arguments[16] as boolean | undefined,                      // staticContent
      )
      return
    }
    this.addShapeInternal(
      batchKeyOrVertices,
      colorOrVertices as Color,
      toMatrixInput(transformOrColor as Mat4x4f | Float32Array | number[]),
      uvOrTransform as Float32Array | undefined,
      textureOrUv as TextureHandle | null | undefined,
      vertexColorsOrTexture as Float32Array | undefined,
      depthWriteOrVertexColors as boolean | undefined,
      normalsOrDepthWrite as Float32Array | undefined,
      layerOrNormals as number | undefined,
      skipTonemapOrLayer as boolean | undefined,
      premultipliedOrSkipTonemap as boolean | undefined,
      blendModeOrPremultiplied as BlendMode | undefined,
      indicesOrBlendMode as Uint16Array | Uint32Array | number[] | undefined,
      translationOnlyOrIndices as boolean | undefined,
      packedColorOrTranslationOnly as Uint8Array | Color | undefined,
      staticContent,
    )
  }

  private addShapeInternal(
    vertices: Float32Array,
    color: Color,
    transform: Mat4x4f | Float32Array | number[],
    uv?: Float32Array,
    texture?: TextureHandle | null,
    vertexColors?: Float32Array,
    depthWrite?: boolean,
    normals?: Float32Array,
    layer?: number,
    skipTonemap?: boolean,
    premultiplied?: boolean,
    blendMode?: BlendMode,
    indices?: Uint16Array | Uint32Array | number[],
    translationOnly?: boolean,
    packedColor?: Uint8Array | Color,
    staticContent?: boolean,
    alphaCutoff?: number,
    fog?: boolean,
    castShadow?: boolean,
    speckleStrength?: number,
  ) {
    const transformMatrix = transform instanceof Mat4x4f
      ? transform
      : mat4x4f(transform instanceof Float32Array ? Array.from(transform) : transform)
    let effectiveTranslationOnly = !!translationOnly
    if (!effectiveTranslationOnly) {
      const s = transformMatrix.source
      if (s[0] === 1 && s[5] === 1 && s[10] === 1 && s[1] === 0 && s[2] === 0 && s[4] === 0 && s[6] === 0 && s[8] === 0 && s[9] === 0) {
        effectiveTranslationOnly = true
      }
    }

    // Pooled item object — high-volume submitters (skeletal renderers) push
    // tens of thousands of shapes per frame; recycling avoids GC churn.
    // All fields are (re)assigned below, including undefineds.
    const item = this.itemPool.pop() ?? ({} as BatchItem)
    item.vertices = vertices
    item.color = color
    item.transform = transformMatrix
    item.uv = uv
    item.texture = texture
    item.vertexColors = vertexColors
    item.depthWrite = depthWrite
    item.normals = normals
    item.layer = layer ?? 0
    item.skipTonemap = skipTonemap
    item.premultiplied = premultiplied
    item.blendMode = blendMode
    item.indices = indices
    item.translationOnly = effectiveTranslationOnly
    item.packedColor = packedColor
    item.alphaCutoff = alphaCutoff
    item.fog = fog
    item.castShadow = castShadow
    item.speckleStrength = speckleStrength
    // Culling bounds: computed per submission from the source arrays + the
    // item's transform (the same data drawGroup will read). Only when the
    // option is on — otherwise the O(V) min/max pass is skipped entirely.
    if (this.options.culling) {
      item.bounds = this.computeItemBounds(vertices, indices, transformMatrix, item.bounds)
    } else if (item.bounds !== undefined) {
      item.bounds = undefined
    }
    item.staticContent = staticContent === true
    // Keep a lightweight record for the shadow pass: the batch may flush this
    // item mid-traversal (large meshes exceed maxBatchSize on their own), and
    // the pooled BatchItem is recycled after the flush.
    if (castShadow !== false && (layer ?? 0) === 0 && depthWrite !== false) {
      let caster = this.shadowCasterPool[this.shadowCasterPoolIndex]
      if (!caster) {
        caster = { vertices, transform: transformMatrix, indices, staticContent: item.staticContent }
        this.shadowCasterPool.push(caster)
      } else {
        caster.vertices = vertices
        caster.transform = transformMatrix
        caster.indices = indices
        caster.staticContent = item.staticContent
      }
      this.shadowCasterPoolIndex++
      this.shadowCasters.push(caster)
    }
    this.batchItems.push(item)
    this._pendingVertexCount += vertices.length / 3

    if (this._pendingVertexCount >= this.maxBatchSize) {
      this.flush()
    }
  }

  /** Return drawn items to the pool, dropping references to caller-owned
   * buffers (vertices/uv/indices/packedColor may be reused component arrays —
   * retaining them across frames would pin them). */
  private releaseItems(items: BatchItem[], start: number, end: number): void {
    for (let i = start; i < end; i++) {
      const it = items[i]
      it.vertices = undefined as never
      it.color = undefined as never
      it.transform = undefined as never
      it.uv = undefined
      it.texture = undefined
      it.vertexColors = undefined
      it.normals = undefined
      it.indices = undefined
      it.packedColor = undefined
      it.fog = undefined
      it.castShadow = undefined
      // Recycle the sealed payload instead of dropping it: it is re-created
      // for every sealed mesh otherwise (see endMesh). `sealed = undefined`
      // is the "this item is not a sealed marker" signal that mergedGroupKey
      // and the layer-filtered flush branch rely on, so the payload moves to
      // its own pool rather than staying on the item.
      if (it.sealed) {
        this.sealedPool.push(it.sealed)
        it.sealed = undefined
      }
      this.itemPool.push(it)
    }
  }

  // --- fast lane: direct staging write (beginMesh / endMesh) ----------------
  // High-throughput geometry producers (skeletal renderers, particle systems)
  // write world-space vertices straight into the shared staging arrays at a
  // reserved base, then seal the range as a group. This eliminates the
  // intermediate component buffer + the per-vertex re-copy — the staging write
  // the component performs IS the final content.

  /**
   * Reserve staging space for a fast-lane mesh and return write views.
   *
   * The caller writes world-space positions into `pos` at
   * `[vBase*3 .. vBase*3 + n*3)`, packed RGBA8 colors into `col` at
   * `[vBase*4 ..]`, uvs into `uv` at `[vBase*2 ..]`, and (optionally
   * vBase-offseted) triangle indices into `idx` at `[iBase ..]`, then calls
   * {@link endMesh} with the actual counts. All views are live slices of the
   * shared staging arrays — writes land directly where the upload reads.
   */
  beginMesh(vertexCap: number, indexCap: number): {
    vBase: number; iBase: number
    pos: Float32Array; col: Uint8Array; uv: Float32Array; idx: Uint32Array
    unchangedUv?: boolean; unchangedColor?: boolean; unchangedIndices?: boolean
  } {
    this.ensureStaging(this.vertexWatermark + vertexCap)
    if (this.indexCapacity < this.indexWatermark + indexCap) {
      const next = Math.max(this.indexWatermark + indexCap, Math.ceil(this.indexCapacity * 1.5))
      this.indexCapacity = next
      // Grow WITH COPY (same contract as ensureStaging): without this the
      // first frame's mid-frame growth would let the sealed run's
      // indicesArray.subarray read past the old JS-array end and silently
      // clamp, losing everything staged before the growth. (transformGroup's
      // legacy growth is copy-free because it rewrites the whole list.)
      const nextArr = new Uint32Array(next)
      if (this.indicesArray && this.indicesArray.length) nextArr.set(this.indicesArray)
      this.indicesArray = nextArr
      this.growIndexBuffer(next)
    }
    const vBase = this.vertexWatermark
    const iBase = this.indexWatermark
    this.vertexWatermark += vertexCap
    this.indexWatermark += indexCap

    let span = this.meshSpan
    if (!span) {
      span = this.meshSpan = {
        vBase: 0, iBase: 0, vCap: 0, iCap: 0,
        pos: this.positionsArray!, col: this.packedColorsArray!,
        uv: this.uvsArray!, idx: this.indicesArray!
      }
    }
    span.vBase = vBase
    span.iBase = iBase
    span.vCap = vertexCap
    span.iCap = indexCap
    span.pos = this.positionsArray!
    span.col = this.packedColorsArray!
    span.uv = this.uvsArray!
    span.idx = this.indicesArray!
    // Clear any clean-stream declaration left by the previous mesh — the
    // span is one recycled object, and a stale `true` here would make endMesh
    // seal a mesh as "streams unchanged" when the producer never said so.
    span.unchangedUv = false
    span.unchangedColor = false
    span.unchangedIndices = false
    return span
  }

  /**
   * One shape, with its options named.
   *
   * This is the form new code should use: {@link addShape}'s positional tail has
   * sixteen parameters and every capability added to it made an existing call
   * site harder to read. Anything that is not the four positional facts —
   * geometry, colour, transform and texture coordinates — goes in `options`.
   */
  addShapeWith(
    vertices: Float32Array,
    color: Color,
    transform: Mat4x4f | Float32Array | number[] | TransformInput,
    options: {
      uv?: Float32Array
      texture?: TextureHandle | null
      vertexColors?: Float32Array
      depthWrite?: boolean
      normals?: Float32Array
      layer?: number
      skipTonemap?: boolean
      /** Apply scene fog (default true). */
      fog?: boolean
      /** Cast into the shadow map (default true). */
      castShadow?: boolean
      /** World-space surface-grain strength (0 = off). */
      speckleStrength?: number
      premultiplied?: boolean
      blendMode?: BlendMode
      indices?: Uint16Array | Uint32Array | number[]
      translationOnly?: boolean
      packedColor?: Uint8Array | Color
      /** Alpha below this is discarded instead of blended; 0 disables it. */
      alphaCutoff?: number
      /**
       * The geometry and transform never change — the backend may cache the
       * transformed vertex stream instead of rebuilding it every frame.
       */
      staticContent?: boolean
    } = {},
  ): void {
    this.addShapeInternal(
      vertices,
      color,
      transform instanceof Mat4x4f || Array.isArray(transform) || transform instanceof Float32Array
        ? transform
        : toMatrixInput(transform),
      options.uv,
      options.texture,
      options.vertexColors,
      options.depthWrite,
      options.normals,
      options.layer,
      options.skipTonemap,
      options.premultiplied,
      options.blendMode,
      options.indices,
      options.translationOnly,
      options.packedColor,
      options.staticContent,
      options.alphaCutoff,
      options.fog,
      options.castShadow,
      options.speckleStrength,
    )
  }

  /**
   * Seal a fast-lane mesh range previously reserved by {@link beginMesh}.
   * The staged content becomes a drawable group; consecutive seals with the
   * same key (texture/blend/flags) merge into one draw at flush time.
   * Indices in `idx` must already be offset by the span's vBase.
   */
  endMesh(
    span: {
      vBase: number; iBase: number
      /** Producer clean-stream declarations (see SealedMesh.unchangedUv). */
      unchangedUv?: boolean; unchangedColor?: boolean; unchangedIndices?: boolean
    },
    vertexCount: number,
    indexCount: number,
    texture?: TextureHandle | null,
    blendMode?: BlendMode,
    premultiplied?: boolean,
    skipTonemap?: boolean,
  ): void {
    const item = this.itemPool.pop() ?? ({} as BatchItem)
    // Fast-lane markers only read these fields in the sealed path; the legacy
    // per-vertex fields stay undefined. Force layer=0: pooled items may
    // carry a stale layer from a previous life, and flush(0) filters by
    // layer — a stale non-zero layer would drop the sealed item entirely.
    item.vertices = undefined as never
    item.color = undefined as never
    item.transform = undefined as never
    item.layer = 0
    // Reuse a recycled sealed payload when one is available (see releaseItems):
    // high-volume producers submit one sealed mesh per attachment per frame
    // (36k/frame on the c310 bench), so allocating a fresh payload plus its
    // single-element texture array here was 72k short-lived allocations per
    // frame of pure GC pressure.
    const sealed = this.sealedPool.pop()
    if (sealed) {
      sealed.vBase = span.vBase
      sealed.vCount = vertexCount
      sealed.iBase = span.iBase
      sealed.iCount = indexCount
      sealed.blendMode = blendMode ?? 'normal'
      sealed.premultiplied = premultiplied ?? false
      sealed.skipTonemap = skipTonemap ?? false
      sealed.textures[0] = texture ?? null
      // Clean-stream declarations are per-mesh, read fresh from the span.
      // A recycled payload must not keep the previous mesh's flags.
      sealed.unchangedUv = span.unchangedUv === true
      sealed.unchangedColor = span.unchangedColor === true
      sealed.unchangedIndices = span.unchangedIndices === true
      item.sealed = sealed
    } else {
      item.sealed = {
        vBase: span.vBase, vCount: vertexCount,
        iBase: span.iBase, iCount: indexCount,
        textures: [texture ?? null],
        blendMode: blendMode ?? 'normal',
        premultiplied: premultiplied ?? false,
        skipTonemap: skipTonemap ?? false,
        unchangedUv: span.unchangedUv === true,
        unchangedColor: span.unchangedColor === true,
        unchangedIndices: span.unchangedIndices === true,
      }
    }
    // Mirror the sealed flags onto the item-level fields mergedGroupKey
    // reads. Pooled items carry STALE values from a previous legacy life —
    // without this, sealed markers key by garbage: blend changes between
    // consecutive attachments don't split runs, so an additive mesh merged
    // into a normal run draws with the run's first blend mode (wrong
    // blending on same-page blend transitions; multi-page atlases only
    // masked it because the texture split happened to fire first).
    item.blendMode = blendMode ?? 'normal'
    item.premultiplied = premultiplied ?? false
    item.skipTonemap = skipTonemap ?? false
    item.texture = texture ?? null
    item.depthWrite = undefined
    item.normals = undefined
    item.uv = undefined
    item.indices = undefined
    item.packedColor = undefined
    item.vertexColors = undefined
    item.translationOnly = undefined
      // Culling bounds for a sealed run: scan the staged positions (they are
      // freshly written and cache-hot). Only when the option is on.
      if (this.options.culling) {
        const pos = this.positionsArray!
        let minX = Infinity, minY = Infinity, minZ = Infinity
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
        for (let v = span.vBase * 3, end = (span.vBase + vertexCount) * 3; v < end; v += 3) {
          const x = pos[v], y = pos[v + 1], z = pos[v + 2]
          if (x < minX) minX = x; if (x > maxX) maxX = x
          if (y < minY) minY = y; if (y > maxY) maxY = y
          if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
        }
        const b = item.bounds ?? new Float32Array(6)
        b[0] = minX; b[1] = minY; b[2] = minZ
        b[3] = maxX; b[4] = maxY; b[5] = maxZ
        item.bounds = b
      } else if (item.bounds !== undefined) {
        item.bounds = undefined
      }
    this.batchItems.push(item)
  }

  /** Grow the shared staging arrays to cover `needVerts` vertices. Same
   * orphaning contract as ensureBufferCapacity. */
  private ensureStaging(needVerts: number): void {
    if (this.positionsArray && this.currentCapacity >= needVerts) return
    const next = Math.max(needVerts, Math.ceil(this.currentCapacity * 1.5))
    // Grow WITH COPY: fast-lane producers stage vertex data at submit time
    // (before flush). Replacing arrays with fresh zeroed ones would wipe
    // every mesh staged earlier in the same frame. (Only the per-vertex
    // elements need reallocating — batchItems and items arrays grow on
    // demand elsewhere.)
    const grow = <T extends Float32Array | Uint8Array>(
      old: T | null,
      stride: number,
      Ctor: new (n: number) => T
    ): T => {
      const nextArr = new Ctor(next * stride)
      if (old && old.length) nextArr.set(old)
      return nextArr
    }
    this.positionsArray = grow(this.positionsArray, 3, Float32Array)
    this.colorsArray = grow(this.colorsArray, 4, Float32Array)
    this.packedColorsArray = grow(this.packedColorsArray, 4, Uint8Array)
    this.uvsArray = grow(this.uvsArray, 2, Float32Array)
    this.normalsArray = grow(this.normalsArray, 3, Float32Array)
    this.texIndicesArray = grow(this.texIndicesArray, 1, Float32Array)
    this.currentCapacity = next
    this.ensureBufferCapacity(next)
  }

  /** Compute the world-space AABB of a legacy submission: min/max over the
   *  (indexed or sequential) source vertices, then expanded by the
   *  transformation's absolute row sums (conservative bound for rotation +
   *  scale; exact for translation). Reuses `out` when given. */
  private computeItemBounds(
    vertices: Float32Array,
    indices: Uint16Array | Uint32Array | number[] | undefined,
    transform: Mat4x4f,
    out: Float32Array | undefined,
  ): Float32Array {
    const s = transform.source
    let minX = Infinity, minY = Infinity, minZ = Infinity
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
    if (indices !== undefined && indices.length > 0) {
      for (let i = 0; i < indices.length; i++) {
        const v = indices[i] * 3
        const x = vertices[v], y = vertices[v + 1], z = vertices[v + 2]
        if (x < minX) minX = x; if (x > maxX) maxX = x
        if (y < minY) minY = y; if (y > maxY) maxY = y
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
      }
    } else {
      for (let v = 0; v < vertices.length; v += 3) {
        const x = vertices[v], y = vertices[v + 1], z = vertices[v + 2]
        if (x < minX) minX = x; if (x > maxX) maxX = x
        if (y < minY) minY = y; if (y > maxY) maxY = y
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
      }
    }
    // World bound = |M| expansion + translation (conservative under rotation).
    const ax = Math.abs(s[0]) * maxX + Math.abs(s[4]) * maxY + Math.abs(s[8]) * maxZ
    const bx = Math.abs(s[0]) * minX + Math.abs(s[4]) * minY + Math.abs(s[8]) * minZ
    const ay = Math.abs(s[1]) * maxX + Math.abs(s[5]) * maxY + Math.abs(s[9]) * maxZ
    const by = Math.abs(s[1]) * minX + Math.abs(s[5]) * minY + Math.abs(s[9]) * minZ
    const az = Math.abs(s[2]) * maxX + Math.abs(s[6]) * maxY + Math.abs(s[10]) * maxZ
    const bz = Math.abs(s[2]) * minX + Math.abs(s[6]) * minY + Math.abs(s[10]) * minZ
    const b = out ?? new Float32Array(6)
    b[0] = Math.min(bx, ax) + s[12]; b[3] = Math.max(bx, ax) + s[12]
    b[1] = Math.min(by, ay) + s[13]; b[4] = Math.max(by, ay) + s[13]
    b[2] = Math.min(bz, az) + s[14]; b[5] = Math.max(bz, az) + s[14]
    return b
  }

  /** View-frustum planes extracted at flush time from view×projection
   *  (Gribb–Hartmann), 6 × [nx, ny, nz, d], normals pointing INWARD —
   *  the visible volume satisfies dot(n, p) + d >= 0. Recomputed only
   *  when the matrices change. */
  private frustumPlanes: Float32Array | null = null
  private frustumDirty = true

  /** Extract the 6 view-frustum planes from view×projection. */
  private updateFrustumPlanes(): void {
    const v = this.viewMatrix.source
    const p = this.projectionMatrix.source
    // M·N element (row i, col j), column-major sources.
    const elem = (i: number, j: number): number =>
      p[i] * v[j * 4] + p[4 + i] * v[j * 4 + 1] + p[8 + i] * v[j * 4 + 2] + p[12 + i] * v[j * 4 + 3]
    const planes = this.frustumPlanes ?? (this.frustumPlanes = new Float32Array(24))
    // Gribb–Hartmann: left = row3+row0, right = row3−row0, bottom = row3+row1,
    // top = row3−row1, near = row3+row2, far = row3−row2.
    const rows: Array<[number, number]> = [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]]
    let o = 0
    for (const [a, sign] of rows) {
      let nx = elem(3, 0) + sign * elem(a, 0)
      let ny = elem(3, 1) + sign * elem(a, 1)
      let nz = elem(3, 2) + sign * elem(a, 2)
      const d = elem(3, 3) + sign * elem(a, 3)
      const len = Math.hypot(nx, ny, nz) || 1
      nx /= len; ny /= len; nz /= len
      planes[o] = nx; planes[o + 1] = ny; planes[o + 2] = nz; planes[o + 3] = d / len
      o += 4
    }
    this.frustumDirty = false
  }

  /** Conservative frustum test: is the AABB entirely outside ANY plane?
   *  p-vertex test — the box corner most positive along the plane normal. */
  private aabbOutsideFrustum(b: Float32Array): boolean {
    const planes = this.frustumPlanes!
    for (let o = 0; o < 24; o += 4) {
      const nx = planes[o], ny = planes[o + 1], nz = planes[o + 2], d = planes[o + 3]
      const px = nx >= 0 ? b[3] : b[0]
      const py = ny >= 0 ? b[4] : b[1]
      const pz = nz >= 0 ? b[5] : b[2]
      if (nx * px + ny * py + nz * pz + d < 0) return true
    }
    return false
  }

  // --- flush ----------------------------------------------------------------

  /**
   * Flush buffered items. Pass a `filterLayer` to flush only that layer's
   * items (leaving others queued for a later pass); omit to flush everything.
   */
  flush(filterLayer?: number) {
    if (this.batchItems.length === 0) return

    let queue = filterLayer === undefined
      ? this.batchItems
      : this.batchItems.filter((it) => it.layer === filterLayer)
    // View-frustum culling (opt-in): drop items whose submission-time AABB
    // lies entirely outside the frustum implied by THIS flush's camera
    // matrices — the same matrices the draws below execute with, so a
    // rejected item is exactly one the stale-or-current camera would not
    // have rasterized. Items without bounds (culling was off when they were
    // submitted, or a producer that bypasses bounds) are always drawn.
    if (this.options.culling && this.frustumDirty) this.updateFrustumPlanes()
    if (this.options.culling && this.frustumPlanes !== null) {
      queue = queue.filter((it) => it.bounds === undefined || !this.aabbOutsideFrustum(it.bounds))
    }
    const toDraw = queue
    if (toDraw.length > 0) {
      // Merged grouping where the backend supports it (sampler array);
      // otherwise contiguous runs of identical group key + texture — one
      // texture per draw. The legacy key uses mergedGroupKey so flag changes
      // (depthWrite / fog / cutoff / speckle / premultiplied / normals /
      // packedColor) split the run instead of leaking the first item's state.
      if (this.mergedGrouping) {
        this.flushMerged(toDraw)
      } else {
        let start = 0
        let curTexture = toDraw[0].texture ?? null
        let curKey = mergedGroupKey(toDraw[0])
        for (let i = 1; i <= toDraw.length; i++) {
          const item = i < toDraw.length ? toDraw[i] : null
          const tex = item ? item.texture ?? null : curTexture
          const key = item ? mergedGroupKey(item) : curKey
          if (i === toDraw.length || tex !== curTexture || key !== curKey) {
            this.drawGroup(toDraw.slice(start, i), [curTexture])
            start = i
            curTexture = tex
            curKey = key
          }
        }
      }
    }

    // Return every consumed item to the pool, keep other layers queued for
    // later passes. Culled items MUST be released too, and an all-culled
    // flush must still reset the watermarks — an early return here leaked the
    // rejected batch across frames (unbounded growth + ghost geometry).
    //
    // Watermark reset: fast-lane producers write into staging at submit
    // time (before flush). The watermarks MUST reset here, otherwise the
    // very first frame's capacity grows unboundedly across subsequent
    // frames (staging would absorb ~1.5 GB/frame at 200 spine instances).
    // Layer-filtered flush also drops kept sealed markers — their staging
    // ranges are invalidated by the reset — and the kept legacy items
    // re-copy from their own buffers at draw time so they survive intact.
    if (filterLayer === undefined) {
      this.releaseItems(this.batchItems, 0, this.batchItems.length)
      this.batchItems.length = 0
      this._pendingVertexCount = 0
      this.vertexWatermark = 0
      this.indexWatermark = 0
    } else {
      const items = this.batchItems
      let write = 0
      for (let i = 0; i < items.length; i++) {
        const it = items[i]
        if (it.layer === filterLayer || it.sealed) {
          this.releaseItems(items, i, i + 1)
          continue
        }
        items[write++] = it
      }
      items.length = write
      this._pendingVertexCount = 0
      for (const it of items) this._pendingVertexCount += it.vertices.length / 3
      this.vertexWatermark = 0
      this.indexWatermark = 0
    }
  }

  /** Merged flush: CONTIGUOUS runs of (blendMode, hasTexture, per-item
   * flags), then chunks of ≤ `maxTexturesPerDraw` distinct textures per
   * draw. Every key component is an item-level boolean, so each group is
   * flag-homogeneous and the some()/every() derivations in a backend's
   * drawGroup reduce to the shared item value — per-item output is identical
   * to the legacy grouping; only same-flag different-texture neighbours merge
   * into one draw call (validated by benchmark/gfx A/B E4). Draw order is
   * preserved (item order is preserved — important for painter's-order draws). */
  private flushMerged(toDraw: BatchItem[]): void {
    let start = 0
    while (start < toDraw.length) {
      const key = mergedGroupKey(toDraw[start])
      const textures: TextureHandle[] = []
      const slots = new Map<TextureHandle, number>()
      let i = start
      let sawSealed = false
      let sealedFirst = -1
      let sealedLast = -1
      // Flush the sealed run collected so far. `end` is EXCLUSIVE —
      // drawSealedRun reads items[end - 1] for the run's last marker, and
      // passing the inclusive sealedLast here dropped the final attachment of
      // every run (invisible on single-texture skeletons, catastrophic on
      // multi-texture/multi-blend ones like the NIKKE c223/c233 atlases
      // where most meshes disappeared).
      const flushSealed = (): void => {
        this.drawSealedRun(toDraw, sealedFirst, sealedLast + 1)
        sawSealed = false
        sealedFirst = -1
        sealedLast = -1
      }
      // True once ANY sealed marker in this key group has been drawn. Groups
      // are sealed-homogeneous (mergedGroupKey carries the sealed bit), so a
      // drawn run means the whole [start, i) span is consumed — drawGroup
      // must not see it again.
      let sealedDrawn = false
      while (i < toDraw.length) {
        const it = toDraw[i]
        if (mergedGroupKey(it) !== key) {
          // Key change ends the run — draw a trailing sealed run before the
          // outer loop re-keys to the next group.
          if (sawSealed) { flushSealed(); sealedDrawn = true }
          break
        }
        if (it.sealed) {
          // The sealed path binds ONE texture (first.textures[0]). A multi-page
          // atlas alternates pages between consecutive attachments, so a
          // texture change must split the run — otherwise later meshes sample
          // the previous page (the "smoke renders clothing" class of bug on
          // the NIKKE c223/c233 atlases). Blend/flags are already
          // key-homogeneous; only texture identity needs an explicit split.
          const runTex = sawSealed ? toDraw[sealedFirst].sealed!.textures[0] : null
          if (sawSealed && it.sealed.textures[0] !== runTex) {
            flushSealed()
            sealedDrawn = true
          }
          if (!sawSealed) { sawSealed = true; sealedFirst = i }
          sealedLast = i
          i++
          continue
        }
        // A legacy item inside a sealed run splits it (draw both parts).
        if (sawSealed) { flushSealed(); sealedDrawn = true }
        const tex = it.texture ?? null
        if (tex && !slots.has(tex)) {
          if (textures.length >= this.maxTexturesPerDraw) break
          slots.set(tex, textures.length)
          textures.push(tex)
        }
        i++
      }
      if (sawSealed) {
        flushSealed()
        start = i
        continue
      }
      if (sealedDrawn) {
        // Sealed run ended on a key change; the remaining items belong to the
        // next group.
        start = i
        continue
      }
      this.drawGroup(toDraw.slice(start, i), textures.length > 0 ? textures : [null])
      start = i
    }
  }

  /** Cached zero-filled texIndex scratch for the sealed path's re-zero upload
   * (grown on demand; content stays zero forever). */
  protected zeroTexIndices(count: number): Float32Array {
    if (this.zeroTexIndicesScratch.length < count) {
      this.zeroTexIndicesScratch = new Float32Array(Math.max(count, Math.ceil(this.zeroTexIndicesScratch.length * 1.5)))
    }
    return this.zeroTexIndicesScratch.subarray(0, count)
  }

  /** Fast-lane staging accessor (sealed-path uploads read these ranges). */
  protected getStaging(): {
    positions: Float32Array | null
    colors: Float32Array | null
    packedColors: Uint8Array | null
    uvs: Float32Array | null
    normals: Float32Array | null
    texIndices: Float32Array | null
    indices: Uint32Array | null
  } {
    return {
      positions: this.positionsArray,
      colors: this.colorsArray,
      packedColors: this.packedColorsArray,
      uvs: this.uvsArray,
      normals: this.normalsArray,
      texIndices: this.texIndicesArray,
      indices: this.indicesArray,
    }
  }

  /**
   * Build the vertex streams for a legacy group.
   *
   * Extracted from the GL implementation so the transform math exists once: a
   * backend's drawGroup receives these streams and only uploads + draws them.
   *
   * Writes into DEDICATED scratch arrays — NOT the shared fast-lane staging.
   * The staging arrays hold fast-lane producers' content written at submit
   * time; a legacy transform writing [0..N) there would clobber sealed ranges
   * that later runs in the same flush still upload (garbage positions/colors
   * for every sealed run drawn after a legacy group — latent on any skeleton
   * mixing clipped addShape meshes with fast-lane meshes).
   *
   * @param indexedCapable whether the backend can draw indexed (drawElements).
   *   Backends that can't (and mixed groups) expand indexed items through
   *   their index list inside the loop.
   */
  protected transformGroup(items: BatchItem[], textures: (TextureHandle | null)[], indexedCapable: boolean): GroupStreams {
    // Static-content groups (every item opted in via staticContent): the
    // transformed output depends only on the source arrays' identities, the
    // transform values and the grouping flags. If the group signature is
    // unchanged since the last build, reuse the cached streams and skip the
    // whole transform pass. Uploads are NOT skipped here (legacy groups
    // share the GPU buffers' low range, so a skip would be clobbered by the
    // next group — see drawSealedRun's clean-stream mechanism for the
    // persistent-range version of that idea).
    if (items.length > 0 && items.every((it) => it.staticContent === true)) {
      const cached = this.lookupStaticStreams(items, textures, indexedCapable)
      if (cached) {
        this.lastGroupWasStatic = true
        return cached
      }
    }
    this.lastGroupWasStatic = false
    const streams = this.buildGroupStreams(items, textures, indexedCapable)
    if (items.length > 0 && items.every((it) => it.staticContent === true)) {
      this.storeStaticStreams(items, textures, indexedCapable, streams)
    }
    return streams
  }

  /** Reference-identity tokens for static-group signatures. WeakMap → a
   *  dropped source array cannot leak a stale token collision. */
  private staticTokens = new WeakMap<object, number>()
  private staticTokenSeq = 0
  private staticToken(obj: object): number {
    let t = this.staticTokens.get(obj)
    if (t === undefined) {
      t = ++this.staticTokenSeq
      this.staticTokens.set(obj, t)
    }
    return t
  }

  private staticCache = new Map<string, { streams: GroupStreams }>()
  /** Signature scratch (reused per lookup). */
  private staticSig: number[] = []

  /** Build the group signature from identities + transform values + flags.
   *  Appends into this.staticSig and returns it as the Map key. */
  private staticSignature(items: BatchItem[], textures: (TextureHandle | null)[], indexedCapable: boolean): string {
    const sig = this.staticSig
    sig.length = 0
    sig.push(indexedCapable ? 1 : 0, textures.length)
    for (const t of textures) sig.push(t ? this.staticToken(t) : 0)
    for (const it of items) {
      sig.push(
        this.staticToken(it.vertices),
        it.vertices.length,
        it.transform.source[0], it.transform.source[1], it.transform.source[2], it.transform.source[3],
        it.transform.source[4], it.transform.source[5], it.transform.source[6], it.transform.source[7],
        it.transform.source[8], it.transform.source[9], it.transform.source[10], it.transform.source[11],
        it.transform.source[12], it.transform.source[13], it.transform.source[14], it.transform.source[15],
        it.translationOnly === true ? 1 : 0,
        mergedGroupKey(it),
        // Colour is baked into the transformed colour stream, and per-item
        // texture identity determines the texIndex stream — both are inputs
        // to the cached output and must be part of the key.
        it.color.r, it.color.g, it.color.b, it.color.a,
        it.texture ? this.staticToken(it.texture as object) : 0,
      )
      if (it.uv) sig.push(this.staticToken(it.uv), it.uv.length)
      if (it.vertexColors) sig.push(this.staticToken(it.vertexColors), it.vertexColors.length)
      if (it.normals) sig.push(this.staticToken(it.normals), it.normals.length)
      if (it.packedColor !== undefined) {
        if (it.packedColor instanceof Uint8Array) sig.push(this.staticToken(it.packedColor), it.packedColor.length)
        else sig.push(-1, (it.packedColor.r * 255) | 0, (it.packedColor.g * 255) | 0, (it.packedColor.b * 255) | 0, (it.packedColor.a * 255) | 0)
      }
      if (it.indices) sig.push(this.staticToken(it.indices as object), it.indices.length)
    }
    return sig.join('|')
  }

  private lookupStaticStreams(items: BatchItem[], textures: (TextureHandle | null)[], indexedCapable: boolean): GroupStreams | null {
    const hit = this.staticCache.get(this.staticSignature(items, textures, indexedCapable))
    return hit ? hit.streams : null
  }

  /** Did the last `transformGroup` return a cached (unchanging) stream set? */
  protected lastGroupWasStatic = false

  /** Copy the built streams into dedicated arrays and cache them. The cache
   *  is bounded: overflowing just drops everything (rebuilds cost one
   *  transform pass, correctness is unaffected). */
  private storeStaticStreams(items: BatchItem[], textures: (TextureHandle | null)[], indexedCapable: boolean, streams: GroupStreams): void {
    if (this.staticCache.size >= 256) this.staticCache.clear()
    const copy = <T extends Float32Array | Uint8Array | Uint32Array>(a: T, n: number, Ctor: new (len: number) => T): T => {
      const out = new Ctor(Math.max(n, 1))
      out.set(a.subarray(0, n))
      return out
    }
    const cached: GroupStreams = {
      positions: copy(streams.positions, streams.totalVertices * 3, Float32Array),
      colors: copy(streams.colors, streams.colorCount, Float32Array),
      packedColors: copy(streams.packedColors, streams.packedColorCount, Uint8Array),
      uvs: copy(streams.uvs, streams.uvCount, Float32Array),
      normals: copy(streams.normals, streams.normalCount, Float32Array),
      texIndices: copy(streams.texIndices, streams.totalVertices, Float32Array),
      indices: copy(streams.indices, streams.totalIndices, Uint32Array),
      totalVertices: streams.totalVertices,
      totalIndices: streams.totalIndices,
      allIndexed: streams.allIndexed,
      hasNormals: streams.hasNormals,
      allPackedColor: streams.allPackedColor,
      hasTexture: streams.hasTexture,
      colorCount: streams.colorCount,
      packedColorCount: streams.packedColorCount,
      uvCount: streams.uvCount,
      normalCount: streams.normalCount,
    }
    cached.staticKey = this.staticSignature(items, textures, indexedCapable)
    this.staticCache.set(cached.staticKey, { streams: cached })
  }

  /**
   * Build the vertex streams for a legacy group.
   *
   * Extracted from the GL implementation so the transform math exists once: a
   * backend's drawGroup receives these streams and only uploads + draws them.
   *
   * Writes into DEDICATED scratch arrays — NOT the shared fast-lane staging.
   * The staging arrays hold fast-lane producers' content written at submit
   * time; a legacy transform writing [0..N) there would clobber sealed ranges
   * that later runs in the same flush still upload (garbage positions/colors
   * for every sealed run drawn after a legacy group — latent on any skeleton
   * mixing clipped addShape meshes with fast-lane meshes).
   *
   * @param indexedCapable whether the backend can draw indexed (drawElements).
   *   Backends that can't (and mixed groups) expand indexed items through
   *   their index list inside the loop.
   */
  private buildGroupStreams(items: BatchItem[], textures: (TextureHandle | null)[], indexedCapable: boolean): GroupStreams {
    const allIndexed = indexedCapable && items.every((it) => it.indices !== undefined && it.indices.length > 0)
    // Staging/draw vertex count: unique vertices on the indexed path,
    // index-expanded vertices on the fallback path.
    const totalVertices = allIndexed
      ? items.reduce((sum, item) => sum + item.vertices.length / 3, 0)
      : items.reduce((sum, item) => sum + (item.indices && item.indices.length > 0 ? item.indices.length : item.vertices.length / 3), 0)
    const totalIndices = allIndexed ? items.reduce((sum, item) => sum + item.indices!.length, 0) : 0
    const hasTexture = textures[0] !== null

    // Scratch grows lazily to the largest group seen and is reused; legacy
    // groups are a small fraction of a frame.
    if (!this.groupPositions || this.groupPositions.length < totalVertices * 3) {
      const prevCap = this.groupPositions ? this.groupPositions.length / 3 : 0
      const cap = Math.max(totalVertices, Math.ceil(prevCap * 1.5))
      this.groupPositions = new Float32Array(cap * 3)
      this.groupColors = new Float32Array(cap * 4)
      this.groupPackedColors = new Uint8Array(cap * 4)
      this.groupUvs = new Float32Array(cap * 2)
      this.groupNormals = new Float32Array(cap * 3)
      this.groupTexIndices = new Float32Array(cap)
    }

    const positions = this.groupPositions!
    const colors = this.groupColors!
    const packedColors = this.groupPackedColors!
    const uvs = this.groupUvs!
    const normals = this.groupNormals!
    const texIndices = this.groupTexIndices!

    // Does any item carry normals? (enables per-pixel lighting for the group)
    const hasNormals = items.some((item) => item.normals && item.normals.length > 0)
    // Every item opting into the packed-color stream means the group can use
    // the normalized-byte path. Mixed groups fall back to the float-color
    // path (vertexColors take precedence for the few non-packed items, the
    // rest pay the float upload).
    const allPackedColor = items.length > 0 && items.every((item) => item.packedColor !== undefined)

    // texture → slot within this group (multi-texture merge)
    const slotOf = new Map<TextureHandle, number>()
    for (let s = 0; s < textures.length; s++) {
      const t = textures[s]
      if (t) slotOf.set(t, s)
    }

    let posOffset = 0
    let colorOffset = 0
    let packedColorOffset = 0
    let uvOffset = 0
    let normOffset = 0
    let texIdxOffset = 0

    for (const item of items) {
      const vertexCount = item.vertices.length / 3
      // Fallback path indirection: output vertex i reads source vertex
      // idx[i] (index expansion). The allIndexed path transforms each unique
      // vertex once — idx stays null and sources read sequentially.
      const idx = allIndexed ? null : item.indices && item.indices.length > 0 ? item.indices : null
      const outCount = idx ? idx.length : vertexCount
      const m = item.transform.source
      const itemUv = item.uv
      const itemNormals = item.normals
      const texSlot = (item.texture ? slotOf.get(item.texture) : undefined) ?? 0
      const transOnly = !!item.translationOnly
      const tx = m[12]
      const ty = m[13]
      const tz = m[14]

      for (let i = 0; i < outCount; i++) {
        const s = idx ? idx[i] : i
        const x = item.vertices[s * 3]
        const y = item.vertices[s * 3 + 1]
        const z = item.vertices[s * 3 + 2] || 0

        if (transOnly) {
          positions[posOffset++] = x + tx
          positions[posOffset++] = y + ty
          positions[posOffset++] = z + tz
        } else {
          const transformedX = m[0] * x + m[4] * y + m[8] * z + m[12]
          const transformedY = m[1] * x + m[5] * y + m[9] * z + m[13]
          const transformedZ = m[2] * x + m[6] * y + m[10] * z + m[14]
          positions[posOffset++] = transformedX
          positions[posOffset++] = transformedY
          positions[posOffset++] = transformedZ
        }

        // Transform normals by the model matrix's 3x3 (rotation+scale) part,
        // then normalize in the shader. Good enough for uniform-ish scales.
        if (itemNormals) {
          if (transOnly) {
            normals[normOffset++] = itemNormals[s * 3]
            normals[normOffset++] = itemNormals[s * 3 + 1]
            normals[normOffset++] = itemNormals[s * 3 + 2]
          } else {
            const nx = itemNormals[s * 3]
            const ny = itemNormals[s * 3 + 1]
            const nz = itemNormals[s * 3 + 2]
            normals[normOffset++] = m[0] * nx + m[4] * ny + m[8] * nz
            normals[normOffset++] = m[1] * nx + m[5] * ny + m[9] * nz
            normals[normOffset++] = m[2] * nx + m[6] * ny + m[10] * nz
          }
        } else {
          normals[normOffset++] = 0
          normals[normOffset++] = 0
          normals[normOffset++] = 0
        }

        // Per-vertex color: prefer the optional packedColor stream (4 bytes
        // per vertex), then vertexColors (per-vertex float), then uniform
        // color.
        if (item.packedColor !== undefined) {
          if (item.packedColor instanceof Uint8Array) {
            const pc = item.packedColor
            packedColors[packedColorOffset++] = pc[s * 4]
            packedColors[packedColorOffset++] = pc[s * 4 + 1]
            packedColors[packedColorOffset++] = pc[s * 4 + 2]
            packedColors[packedColorOffset++] = pc[s * 4 + 3]
            if (!allPackedColor) {
              colors[colorOffset++] = pc[s * 4] / 255
              colors[colorOffset++] = pc[s * 4 + 1] / 255
              colors[colorOffset++] = pc[s * 4 + 2] / 255
              colors[colorOffset++] = pc[s * 4 + 3] / 255
            }
          } else {
            const c = item.packedColor
            packedColors[packedColorOffset++] = (c.r * 255) | 0
            packedColors[packedColorOffset++] = (c.g * 255) | 0
            packedColors[packedColorOffset++] = (c.b * 255) | 0
            packedColors[packedColorOffset++] = (c.a * 255) | 0
            if (!allPackedColor) {
              colors[colorOffset++] = c.r
              colors[colorOffset++] = c.g
              colors[colorOffset++] = c.b
              colors[colorOffset++] = c.a
            }
          }
        } else if (item.vertexColors) {
          colors[colorOffset++] = item.vertexColors[s * 3]
          colors[colorOffset++] = item.vertexColors[s * 3 + 1]
          colors[colorOffset++] = item.vertexColors[s * 3 + 2]
          colors[colorOffset++] = item.color.a
        } else {
          colors[colorOffset++] = item.color.r
          colors[colorOffset++] = item.color.g
          colors[colorOffset++] = item.color.b
          colors[colorOffset++] = item.color.a
        }

        if (itemUv) {
          uvs[uvOffset++] = itemUv[s * 2]
          uvs[uvOffset++] = itemUv[s * 2 + 1]
        } else {
          uvs[uvOffset++] = 0
          uvs[uvOffset++] = 0
        }
        texIndices[texIdxOffset++] = texSlot
      }
    }

    let indices: Uint32Array
    if (allIndexed) {
      // Join the per-item index lists into one group index list, offsetting
      // each item's indices by its base vertex position in the staging area.
      if (!this.indicesArray || this.indexCapacity < totalIndices) {
        this.indexCapacity = Math.max(totalIndices, Math.ceil(this.indexCapacity * 1.5))
        this.indicesArray = new Uint32Array(this.indexCapacity)
      }
      indices = this.indicesArray
      let io = 0
      let base = 0
      for (const item of items) {
        const itemIndices = item.indices!
        for (let i = 0; i < itemIndices.length; i++) indices[io++] = itemIndices[i] + base
        base += item.vertices.length / 3
      }
    } else {
      // Fallback path draws non-indexed; keep the scratch as-is.
      indices = this.indicesArray ?? new Uint32Array(0)
    }

    return {
      positions,
      colors,
      packedColors,
      uvs,
      normals,
      texIndices,
      indices,
      totalVertices,
      totalIndices,
      allIndexed,
      hasNormals,
      allPackedColor,
      hasTexture,
      colorCount: colorOffset,
      packedColorCount: packedColorOffset,
      uvCount: uvOffset,
      normalCount: normOffset,
    }
  }
}
