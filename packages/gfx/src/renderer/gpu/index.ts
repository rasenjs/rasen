/**
 * WebGPU renderer — the WebGPU implementation of {@link Renderer}.
 *
 * Everything device-agnostic (batching decisions, grouping, staging, the
 * transform loop) lives in the base class. This file only executes WebGPU
 * calls: pipelines, bind groups, the interleaved vertex upload, and the frame
 * submission.
 *
 * The WebGPU-specific facts below are NOT trivia, they are the reasons the
 * first version of this file drew a black frame or a wrong image while
 * reporting no error. They are asserted by the equivalence gate
 * (`benchmark/gfx/verify-backend-equivalence.mjs`).
 *
 *  1. `COPY_SRC` must be in the canvas `configure({ usage })`, or the frame
 *     texture cannot be copied out for readback.
 *  2. A canvas texture is unusable after the frame is presented: the readback
 *     copy is recorded into the SAME command buffer as the draws.
 *  3. A bind group is created against ONE layout that lists every binding —
 *     not one layout per entry.
 *  4. Vertex locations are the attribute's position in the layout. A name
 *     table mixed with positional fallback collides and the pipeline is
 *     rejected.
 *  5. Sampler filtering comes from the bound texture; a default of `linear`
 *     blurs nearest-filtered atlases.
 *  6. The canvas is `bgra8unorm` on most platforms; readback swizzles to RGBA.
 *
 * Scope: the batch path (`addShape`, the `beginMesh`/`endMesh` fast lane,
 * `flush`), materials (textures/samplers, blend/cull/depth, shadows, indices),
 * the shadow pass, the auxiliary pre-pass, post-processing and mipmaps. See
 * `docs/GPU-BACKEND-DESIGN.md` for the backend architecture.
 */

import { Mat4x4f, multiplyMat4x4 } from '@rasenjs/math'
import { computeCameraMatrix, type CameraConfig } from '../../camera'
import { GpuShadowMap } from './shadow'
import { MipmapGenerator } from './mipmap'
import { GpuPostRuntime, GpuPostTarget, resolveGpuPostTarget } from './post'
import {
  createSamplerFromMeta,
  isMipmapFilter,
  metaFromOptions,
  metaForFormat,
  mipLevelCount,
  registerGpuHandle,
  resolveGpuHandle,
  unregisterGpuHandle,
  samplerKey,
  type GpuTextureMeta,
  type GpuTextureSource,
} from './resources'
import { isCompressedTextureSource, parseColor as parseColorValue, srgbToLinearChannel, type CompressedTextureSource, type BitmapSource, type TextureOptions } from '../../utils'
import type { PostFrameInfo, PostOption, PostPipeline, PostTarget, PostTargetOptions, PostTextureHandle } from '../post-types'
import {
  MATERIAL_BUILTIN_UNIFORMS,
  Renderer,
  MAX_TEXTURES_PER_DRAW,
  type BatchItem,
  type BlendMode,
  type GroupStreams,
  type MaterialDraw,
  type MaterialHandle,
  type MaterialOptions,
  type ShadowCaster,
  type ShaderBindGroupHandle,
  type ShaderBindGroupOptions,
  type ShaderBindingDeclaration,
  type ShaderBindingResource,
  type ShaderDispatch,
  type ShaderPassDraw,
  type ShaderPipelineHandle,
  type ShaderPipelineOptions,
  type ShaderStageName,
  type TextureHandle,
} from '../base'
import type { TransformState, TransformInput } from '../../transform-stack'
import type { GpuCanvasContext } from '../../node'
import {
  DEFAULT_FRAGMENT_WGSL,
  DEFAULT_VERTEX_WGSL,
  ENGINE_BINDINGS,
  ENGINE_SAMPLER_BINDINGS,
  ENGINE_TEXTURE_BINDINGS,
  FRAME_LAYOUT,
} from './shaders'

/** position(3) + color(4) + uv(2) + normal(3) + texIndex(1) floats per vertex. */
/**
 * Per-attribute strides (bytes). The vertex stream is SPLIT into one buffer
 * per attribute, exactly like the GL backend's separated attributes — that is
 * what lets a staging slice upload with NO per-vertex conversion.
 *
 * The previous single interleaved buffer cost 2.7 ms/frame of pure JS
 * (SoA→AOS: 9 scalar writes + 4 divisions per vertex) plus 1.4 ms/frame of
 * upload, and moved 36 B/vertex; the split stream moves 24 B/vertex and
 * copies straight from the staging arrays.
 *
 * Colors are RGBA8 (`unorm8x4`) whenever the group opted into the packed
 * stream — same 4 B/vertex the GL path uploads — and only float-color groups
 * pay 16 B.
 */
const POS_STRIDE = 12
const COL_PACKED_STRIDE = 4
const COL_FLOAT_STRIDE = 16
const UV_STRIDE = 8
const NORMAL_STRIDE = 12
const TEXINDEX_STRIDE = 4

const BLEND: Record<BlendMode, { src: GPUBlendFactor; dst: GPUBlendFactor; srcA: GPUBlendFactor; dstA: GPUBlendFactor }> = {
  normal: { src: 'src-alpha', dst: 'one-minus-src-alpha', srcA: 'one', dstA: 'one-minus-src-alpha' },
  // Straight-alpha additive multiplies by source alpha (GL: SRC_ALPHA, ONE);
  // premultiplied replaces that source factor with ONE (see `pipeline`).
  additive: { src: 'src-alpha', dst: 'one', srcA: 'one', dstA: 'one' },
  multiply: { src: 'dst', dst: 'one-minus-src-alpha', srcA: 'one', dstA: 'one-minus-src-alpha' },
  screen: { src: 'one', dst: 'one-minus-src', srcA: 'one', dstA: 'one-minus-src' },
}

/** Result of an upload: where the draw reads its indices and how they map
 * onto the vertex stream. */
interface DrawRange {
  firstIndex: number
  baseVertex: number
}

/** Context → renderer registry, mirroring the GL backend's `getRenderContext`.
 * One renderer per WebGPU context; hosts that need the instance back look it
 * up by the context they passed in. WeakMap: GC-friendly when a context is
 * dropped (the browser path implies its canvas goes with it). */
const rendererByContext = new WeakMap<GpuCanvasContext, WebGPURenderer>()

/** Depth attachment format for the main pass. */
const DEPTH_FORMAT: GPUTextureFormat = 'depth32float'

/**
 * MSAA limitation (review 08 F-04 / 07 ADV-20): the main pass, post scene
 * target and every pipeline that draws into them are single-sampled.
 *
 * A multisampled main pass needs `sampleCount` variants for the batch
 * pipelines, material pipelines, and caller-provided shader-pass pipelines, a
 * matching multisampled depth texture, a `resolveTarget` in `beginPass`, and
 * multisampled colour/depth targets with a resolve in `GpuPostTarget` — plus
 * the pre-pass's own render passes. That touches the post/pre-pass pipeline
 * and adds bandwidth on the Saltline path, so it is deliberately not enabled
 * here; hosts that want MSAA on the swapchain rely on the canvas context's
 * own antialiasing where the platform provides it.
 */


/**
 * A bitmap supplied as raw RGBA8 pixels rather than a platform bitmap object.
 *
 * This is the WebGPU-side analogue of the library's `BitmapSource = object`
 * policy: the backend accepts whatever bitmap the host can produce and picks
 * the upload path by shape at runtime. `copyExternalImageToTexture` only
 * accepts platform images, so a host with no DOM (and therefore no `ImageData`
 * or `ImageBitmap` class) hands its decoded bytes here and they go in through
 * `writeTexture` instead.
 *
 * Bytes are tightly packed, row-major, top-left origin, straight (not
 * premultiplied) alpha — i.e. `ImageData`'s layout, which is what a PNG
 * decoder produces.
 */
export interface RawPixelSource {
  readonly width: number
  readonly height: number
  readonly bytes: Uint8Array
}

/**
 * Structural test for {@link RawPixelSource}.
 *
 * Deliberately not `instanceof Uint8Array`: hosts that wrap their own buffer
 * objects would fail that check even though the bytes are addressable.
 */
export function isRawPixelSource(source: unknown): source is RawPixelSource {
  if (!source || typeof source !== 'object') return false
  const s = source as Partial<RawPixelSource>
  if (typeof s.width !== 'number' || typeof s.height !== 'number') return false
  const bytes = s.bytes as Uint8Array | undefined
  return !!bytes && typeof bytes === 'object' &&
    typeof (bytes as Uint8Array).byteLength === 'number'
}

/** Get the WebGPURenderer previously mounted on this context, if any. */
export function getWebGPURenderer(context: GpuCanvasContext): WebGPURenderer | null {
  return rendererByContext.get(context) ?? null
}

/** One declared uniform: name and how many float slots it occupies. */
interface GpuMaterialUniformSlot {
  name: string
  floats: number
}

/** A compiled material: shader module, pipeline variants and bind groups. */
interface GpuMaterialRecord {
  module: GPUShaderModule
  vertexEntry: string
  fragmentEntry: string
  vertexLayout: GPUVertexBufferLayout
  /** Declared uniforms, in buffer order. */
  declared: GpuMaterialUniformSlot[]
  /** Samplers declared by the material (textures bound in order). */
  samplerCount: number
  /** Total uniform buffer size in floats (declared + builtins + shadow). */
  uniformFloats: number
  uniformBytes: number
  blend: BlendMode
  transparent: boolean
  depthTest: boolean
  depthWrite: boolean
  cull: 'none' | 'back'
  /** Skip tone mapping and output transfer (`u_skipTonemap`). */
  skipTonemap: boolean
  hasPosition: boolean
  positionOffsetFloats: number
  /** Floats per interleaved vertex, so a draw knows its vertex count. */
  strideFloats: number
  /** Steady-state vertex cache: GL skips re-uploading an unchanged vertex
   *  array reference; keep the buffer resident here too. */
  cachedVertices: Float32Array | null
  cachedVertexBuffer: GPUBuffer | null
  cachedVertexBytes: number
  /** Bind group layout + pipeline layout per texture sample-type pattern. */
  layouts: Map<string, { layout: GPUBindGroupLayout; pipelineLayout: GPUPipelineLayout }>
  /** Render pipelines keyed by target format + state + layout pattern. */
  pipelines: Map<string, GPURenderPipeline>
  /** Bind groups keyed by layout + texture set + arena epoch. */
  bindGroups: Map<string, GPUBindGroup>
}

/** A shader pipeline the caller described: pipeline, its group layouts, and the
 *  declarations a bind group needs to map resources back to WGSL bindings. */
interface GpuShaderPipelineRecord {
  pipeline: GPURenderPipeline | GPUComputePipeline
  kind: 'render' | 'compute'
  /** Bind group layout per group index, as declared by the caller. */
  layouts: Map<number, GPUBindGroupLayout>
  /** Each declared entry, keyed `group:binding`. */
  declarations: Map<string, ShaderBindingDeclaration>
  /** Float stride of vertex buffer slot 0, from the caller's declaration. */
  vertexStride: number
  /** Renderer-owned staging buffer for `ShaderPassDraw.vertices`. */
  vertexBuffer: GPUBuffer | null
  vertexBufferBytes: number
}

/**
 * A bind group, plus the buffers this renderer created for uploaded bytes.
 */
interface GpuShaderBindGroupRecord {
  bindGroup: GPUBindGroup
  ownedBuffers: GPUBuffer[]
}

/**
 * A frame-uniform variant keyed by the per-draw flag set.
 *
 * GL sets useLighting / useFog / useShadow / useTexture / alphaCutoff /
 * skipTonemap / speckleStrength per draw. WebGPU's uniform buffer is bound
 * per bind group, so each distinct combination gets its own copy of the frame
 * block, refreshed lazily when first bound in a frame.
 */
interface FrameUniformVariant {
  buffer: GPUBuffer
  data: Float32Array
  epoch: number
  useTexture: boolean
  useLighting: boolean
  useFog: boolean
  useShadow: boolean
  skipTonemap: boolean
  alphaCutoff: number
  speckleStrength: number
}

/** Shader stage names as a WebGPU visibility mask, for `ShaderBindingDeclaration.visibility`. */
function stageFlags(stages: readonly ShaderStageName[]): GPUShaderStageFlags {
  let flags = 0
  for (const stage of stages) {
    if (stage === 'vertex') flags |= GPUShaderStage.VERTEX
    else if (stage === 'fragment') flags |= GPUShaderStage.FRAGMENT
    else flags |= GPUShaderStage.COMPUTE
  }
  return flags
}

/** A typed-array / DataView check that also accepts the shared-memory variants
 *  `writeBuffer` takes, without `any`. */
function isArrayBufferView(value: GPUBuffer | ArrayBufferView): value is ArrayBufferView {
  return typeof (value as ArrayBufferView).byteLength === 'number' && !('destroy' in value)
}

/**
 * The visibility a declaration gets when the caller states none: every stage of
 * the pipeline — except that WebGPU forbids a read-write storage buffer visible
 * to the vertex stage, so for that kind the vertex bit is dropped rather than
 * producing a layout the API rejects outright. A shader that really does use one
 * in its vertex stage then fails on the shader's own usage, which is the honest
 * place for that error.
 */
function defaultVisibility(entry: ShaderBindingDeclaration, union: GPUShaderStageFlags): GPUShaderStageFlags {
  return entry.kind === 'storage' ? union & ~GPUShaderStage.VERTEX : union
}

/** One caller declaration as a bind group layout entry. Every field is either
 *  the caller's value or WebGPU's default for that binding kind — nothing is
 *  inferred from the WGSL. */
function shaderLayoutEntry(
  declaration: ShaderBindingDeclaration,
  visibility: GPUShaderStageFlags,
): GPUBindGroupLayoutEntry {
  const base = { binding: declaration.binding, visibility }
  switch (declaration.kind) {
    case 'uniform':
    case 'storage':
    case 'read-only-storage':
      return {
        ...base,
        buffer: {
          type: declaration.kind,
          hasDynamicOffset: declaration.hasDynamicOffset,
          minBindingSize: declaration.minBindingSize,
        },
      }
    case 'texture':
    case 'depth-texture':
      return {
        ...base,
        texture: {
          sampleType: declaration.kind === 'depth-texture' ? 'depth' : (declaration.sampleType ?? 'float'),
          viewDimension: declaration.viewDimension ?? '2d',
          multisampled: declaration.multisampled ?? false,
        },
      }
    case 'storage-texture':
      return {
        ...base,
        storageTexture: {
          access: declaration.access ?? 'write-only',
          format: declaration.format ?? 'rgba8unorm',
          viewDimension: declaration.viewDimension ?? '2d',
        },
      }
    case 'comparison-sampler':
      return { ...base, sampler: { type: 'comparison' } }
    case 'sampler':
      return { ...base, sampler: { type: declaration.samplerType ?? 'filtering' } }
  }
}

/**
 * Blend state for a material.
 *
 * WebGPU takes source and destination factors separately for colour and alpha;
 * the four modes here mirror the GL backend's, so the same material looks the
 * same on either backend.
 */
function blendState(mode: BlendMode): GPUBlendState {
  const factors: Record<BlendMode, [GPUBlendFactor, GPUBlendFactor]> = {
    normal: ['src-alpha', 'one-minus-src-alpha'],
    additive: ['src-alpha', 'one'],
    multiply: ['dst', 'one-minus-src-alpha'],
    // WebGPU has no `one-minus-src-color` (that is GL's spelling); a screen
    // blend is expressed as one / one-minus-src.
    screen: ['one', 'one-minus-src'],
  }
  const [src, dst] = factors[mode]
  return {
    color: { operation: 'add', srcFactor: src, dstFactor: dst },
    alpha: { operation: 'add', srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  }
}

/**
 * Material blend state, matching the GL material pass's `blendFunc` exactly.
 * Opaque `normal` materials are unblended (`undefined`); every other mode and
 * every `transparent` normal material blends with the same factors on colour
 * and alpha (GL's single `blendFunc` sets both).
 */
function materialBlendState(mode: BlendMode, transparent: boolean): GPUBlendState | undefined {
  if (mode === 'normal' && !transparent) return undefined
  let src: GPUBlendFactor = 'src-alpha'
  let dst: GPUBlendFactor = 'one-minus-src-alpha'
  switch (mode) {
    case 'additive':
      src = 'src-alpha'
      dst = 'one'
      break
    case 'multiply':
      src = 'dst'
      dst = 'one-minus-src-alpha'
      break
    case 'screen':
      src = 'src-alpha'
      dst = 'one-minus-src'
      break
    default:
      break
  }
  return {
    color: { operation: 'add', srcFactor: src, dstFactor: dst },
    alpha: { operation: 'add', srcFactor: src, dstFactor: dst },
  }
}

const MATERIAL_SHADOW_FLOATS = 24

/**
 * Adapt an OpenGL-convention projection matrix (NDC z in [-1, 1]) to the
 * WebGPU clip volume (NDC z in [0, 1]). Hosts build every camera and auxiliary
 * projection with the shared math helpers, which are OpenGL-style, while
 * WebGPU clips any vertex with z < 0. Without this remap an auxiliary
 * projection whose near plane was placed by an oblique clip (planar reflection)
 * loses all geometry in the near half of its depth range.
 */
function toWebGpuClipProjection(projection: Mat4x4f): Mat4x4f {
  const src = projection.source
  const out = new Float32Array(src)
  for (let col = 0; col < 4; col++) {
    const base = col * 4
    out[base + 2] = 0.5 * src[base + 2] + 0.5 * src[base + 3]
  }
  return new Mat4x4f(out)
}

export class WebGPURenderer extends Renderer {
  get ctx(): unknown {
    // The backend context handle a child component may need — same value the
    // GL backend exposes (its context), so node.ctx means one thing per tree.
    return this.context
  }
  private device: GPUDevice
  /** The domlike canvas context this renderer draws into (see
   *  GpuCanvasContext) — injected, never derived from a canvas here. */
  private context: GpuCanvasContext
  private format: GPUTextureFormat
  /** Surface extent in PHYSICAL pixels — the readback size. Camera math uses
   *  the LOGICAL `width`/`height` fields declared above. */
  private widthPx: number
  private heightPx: number

  private uniforms: GPUBuffer
  private uniformData: Float32Array
  /** Per-draw flag variants of the frame uniform block (see FrameUniformVariant). */
  private uniformVariants = new Map<string, FrameUniformVariant>()
  private uniformEpoch = 0

  /**
   * Compiled materials. Empty unless one is created, so the material pass costs
   * nothing for every existing scene.
   */
  private gpuMaterials = new Map<number, GpuMaterialRecord>()
  private nextMaterialId = 1
  /** Per-frame arenas for material geometry/uniforms (queue writes are
   *  deferred to submit, so each draw needs its own region). */
  private materialVertexArena: GPUBuffer | null = null
  private materialVertexArenaBytes = 0
  private materialVertexCursor = 0
  private materialIndexArena: GPUBuffer | null = null
  private materialIndexArenaBytes = 0
  private materialIndexCursor = 0
  private materialUniformArena: GPUBuffer | null = null
  private materialUniformArenaBytes = 0
  private materialUniformCursor = 0
  private materialUniformArenaEpoch = 0
  private materialUniformScratch: Float32Array | null = null
  private materialIndexScratch: Uint32Array | null = null
  private materialSortScratch: MaterialDraw[] = []
  private materialOrderedScratch: MaterialDraw[] = []
  private materialShadowCasters: ShadowCaster[] = []
  private materialShadowCasterPool: ShadowCaster[] = []
  private readonly identityMatrix = Mat4x4f.identity()
  /** Installed post pipeline runtime. */
  private post: GpuPostRuntime | null = null
  private pendingPostDispose: GpuPostRuntime | null = null
  private readonly mipmaps: MipmapGenerator
  private metaSamplers = new Map<string, GPUSampler>()

  /**
   * Shader passes. Empty until a caller creates one, like `gpuMaterials` — and
   * `destroy()` reports the leak if a caller forgets, because a `GPUBuffer` this
   * renderer created for a bind group is not garbage collected with it.
   */
  private gpuShaderPipelines = new Map<number, GpuShaderPipelineRecord>()
  private gpuShaderBindGroups = new Map<number, GpuShaderBindGroupRecord>()
  private nextShaderPipelineId = 1
  private nextShaderBindGroupId = 1
  /** WGSL modules by source, so two pipelines over one module compile once. */
  private shaderModules = new Map<string, GPUShaderModule>()
  /** Bind group layouts by structure, so pipelines that declare the same group
   *  share one layout — which is what makes their bind groups interchangeable. */
  private shaderGroupLayouts = new Map<string, GPUBindGroupLayout>()

  private pipelines = new Map<string, GPURenderPipeline>()
  private bindGroups = new Map<string, GPUBindGroup>()
  /** The ONE layout every pipeline and bind group here uses. Created lazily. */
  private layout: GPUBindGroupLayout | null = null
  private white: GPUTexture | null = null
  private shadowFallback: GPUTexture | null = null
  /**
   * Depth buffer for the main pass.
   *
   * Without one, every 3D draw would land in submission order: a crate behind
   * the courier would paint over it. Recreated whenever the surface size
   * changes, since a depth attachment must match the colour attachment.
   */
  private depthTexture: GPUTexture | null = null
  private depthSize: [number, number] = [0, 0]
  /** Cached view of `depthTexture` (recreated with the texture). */
  private depthViewCache: GPUTextureView | null = null
  /** This frame's surface view — resolved ONCE, see `currentTexture`'s note. */
  private frameView: GPUTextureView | null = null
  /** False until the frame's first pass has cleared colour + depth. A frame can
   *  open several passes (an overflowing batch flushes mid-draw), and only the
   *  first one may clear. */
  private frameCleared = false

  // GPU buffers, grown on demand via the base's capacity hooks. One buffer
  // per attribute (see the stride note above): uploads are staging slices.
  private posBuffer: GPUBuffer | null = null
  private colBufferPacked: GPUBuffer | null = null
  private colBufferFloat: GPUBuffer | null = null
  private uvBuffer: GPUBuffer | null = null
  private normalBuffer: GPUBuffer | null = null
  private texIndexBuffer: GPUBuffer | null = null
  /** All-zero texIndex stream, bound by producers that do not stage
   *  texIndices (the sealed fast lane). A dedicated zero buffer removes the
   *  GL-side "re-zero once after a multi-texture group" staleness dance. */
  private zeroTexIndexBuffer: GPUBuffer | null = null
  /** Capacity of every per-vertex buffer above, in BYTES (they all cover the
   *  same vertex count, so one watermark keeps them in step). */
  private vertexCapacityBytes = 0
  private indexBuffer: GPUBuffer | null = null
  private indexBufferBytes = 0

  private shadowTexture: GPUTexture | null = null
  /** Created on the first `enableShadows` call, released in `destroy`. */
  private shadowMap: GpuShadowMap | null = null
  private shadowMatrix: Mat4x4f | null = null
  private shadowSize = 2048
  private shadowEveryFrame = false
  private shadowFrame = 0
  private shadowMapValid = false
  private shadowActiveThisFrame = false
  private linearOutputOverride = false
  /** Reused interleave + index-rebase scratch.
   *
   * Both were allocated per draw — `new Float32Array(vCount * 13)` for a spine
   * mesh is tens of thousands of floats every frame, which is sustained GC
   * pressure for no reason: the size is stable across a looping animation, so
   * one buffer per size class is enough.
   *
   * Sized EXACTLY rather than "at least": the upload passes `scratch.buffer`
   * whole, so an oversized scratch would upload trailing bytes that belong to
   * the previous draw. Exact-size reuse therefore allocates only when the mesh
   * size actually changes — which for a looping animation is never. */
  private indexScratch: Uint32Array | null = null
  /** Stable identity for cache keys: GPUTexture has no intrinsic id, and
   * every texture falling back to the same key made the bind-group cache
   * return the FIRST model's atlas forever ("vertices update, texture
   * doesn't" on model switch). */
  private textureIds = new WeakMap<GPUTexture, number>()
  /** The same dedup the GL helper performs (utils.ts caches per context +
   *  source + options). Without it every component instance re-created the
   *  atlas page and re-uploaded it: 200 NIKKE instances meant 200 × 2048²
   *  textures ≈ 3.2 GB VRAM and 200 full-atlas copies — that is what made
   *  instance creation take ~7 s and the steady frame 13 ms slower than GL. */
  private textureCache = new Map<object, Map<string, GPUTexture>>()
  private nextTextureId = 1

  /** Per-frame write cursor into the vertex/index buffers, in vertices /
   * indices. WebGPU defers ALL queue work to submit time — unlike GL, a
   * later upload to the same offset overwrites what an earlier recorded
   * draw will read. Every draw therefore gets its own non-overlapping
   * region and targets it via drawIndexed's firstIndex/baseVertex. Reset
   * in beginFrame. */
  private writeCursor = 0
  private indexWriteCursor = 0

  /**
   * Clean-stream bookkeeping — the same contract the GL backend implements.
   *
   * A spine run's uv / packed-color / index bytes are static in steady state
   * (the pose only rewrites positions), and the producer declares that per
   * mesh (`unchangedUv` / `unchangedColor` / `unchangedIndices`). Without the
   * skip the WebGPU path re-uploads all four streams every frame — 3× the
   * bytes the GL path moves (15.6 MB vs 5.1 MB at 200 instances) and ~1.5 ms
   * of extra frame time.
   *
   * Keyed by the frame cursor offset (the WebGPU analogue of GL's vBase): the
   * cursor resets every frame, so in steady state a run lands at the same
   * offset and the record proves the GPU still holds its bytes.
   */
  private sealedVertexStreams = new Map<number, { vCount: number; epoch: number; uvValid: boolean; colValid: boolean }>()
  private sealedIndexStreams = new Map<number, { iCount: number; epoch: number }>()
  /** Bumped whenever the vertex buffers are reallocated — all content is gone. */
  private vertexBufferEpoch = 0
  /** Bumped whenever the index buffer is reallocated. */
  private indexBufferEpoch = 0

  /** Buffers replaced by a mid-frame capacity growth. A recorded command
   * buffer may still reference the old one (WebGPU checks liveness at SUBMIT
   * time, not record time), so they are destroyed only after the next
   * submission. */
  private pendingDestroy: GPUBuffer[] = []

  /** Open pass owned by the frame-level entry points (the frame loop). */
  private framePass: GPURenderPassEncoder | null = null
  private frameEncoder: GPUCommandEncoder | null = null

  private clear: [number, number, number, number] = [0, 0, 0, 0]
  /** FogExp2 frame constants (see WebGPURendererOptions.fog). */
  private fogColor: [number, number, number] = [0, 0, 0]
  private fogDensity = 0
  private fogEnabled = false
  private fogPost = false
  private srgbOut = false
  private useTonemap = true
  /** World-space surface-grain texture (see WebGPURendererOptions.speckle). */
  private speckleTexture: GPUTexture | null = null
  private lightDir: [number, number, number] = [-0.906308, 0.323744, -0.271654]
  private ambient: [number, number, number] = [0.66, 0.7, 0.76]
  private ground: [number, number, number] = [0.66, 0.7, 0.76]
  private sun = 0.8
  private width: number
  private height: number
  camera?: CameraConfig

  constructor(
    context: GpuCanvasContext,
    device: GPUDevice,
    options: WebGPURendererOptions = {}
  ) {
    super(options)
    this.device = device
    this.context = context
    this.drawingBufferSize = () => [this.context.canvas.width, this.context.canvas.height]
    this.mipmaps = new MipmapGenerator(device)
    rendererByContext.set(context, this)

    // Camera math works in LOGICAL pixels; the surface is PHYSICAL — the
    // host reports its drawing buffer in `canvas.width/height`, exactly the
    // physical values a browser <canvas> exposes (the dom bridge sizes
    // canvas.width = logical * dpr).
    this.widthPx = context.canvas.width
    this.heightPx = context.canvas.height
    this.width = options.logicalWidth ?? this.widthPx
    this.height = options.logicalHeight ?? this.heightPx

    // Only a browser can answer this; a host passes the format its surface was
    // created with (see GpuCanvasContext).
    this.format = options.format
      ?? (navigator as unknown as { gpu: { getPreferredCanvasFormat(): GPUTextureFormat } }).gpu.getPreferredCanvasFormat()
    // COPY_SRC is required to read the frame back (see note 1 in the class doc).
    context.configure({
      device,
      format: this.format,
      alphaMode: 'premultiplied',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    })

    this.uniformData = new Float32Array(FRAME_LAYOUT.byteLength / 4)
    this.uniforms = device.createBuffer({
      size: FRAME_LAYOUT.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })

    this.srgbOut = options.colorSpace === 'srgb'
    this.useTonemap = options.toneMapping !== 'none'
    if (options.clearColor) this.clear = this.parseColorInput(options.clearColor)
    if (options.fog) {
      const [fr, fg, fb] = this.parseColorInput(options.fog.color)
      this.fogColor = [fr, fg, fb]
      this.fogDensity = options.fog.density
      this.fogEnabled = true
      this.fogPost = options.fog.afterTonemap === true
    }
    if (options.speckle) {
      this.speckleTexture = this.createTexture(options.speckle, {
        wrapS: 0x2901, // REPEAT
        wrapT: 0x2901,
        minFilter: 0x2703, // LINEAR_MIPMAP_LINEAR
        magFilter: 0x2601, // LINEAR
      })
    }
    if (options.lighting?.direction) this.lightDir = options.lighting.direction
    if (options.lighting?.ambient) this.ambient = options.lighting.ambient
    else if (this.srgbOut) {
      this.ambient = [
        srgbToLinearChannel(0.66),
        srgbToLinearChannel(0.7),
        srgbToLinearChannel(0.76),
      ]
    }
    this.ground = options.lighting?.ground ?? this.ambient
    this.sun = options.lighting?.sun ?? 0.8
    this.camera = options.camera
    // Mirror the GL renderer: camera-derived matrices are computed from the
    // shared computeCameraMatrix ONCE here (and on setCamera/resize) —
    // beginFrame must not overwrite a projection set externally via
    // setProjectionMatrix.
    this.applyCameraProjection()
    if (options.post) this.setPost(options.post)
  }

  /** Reactive camera updates (the dom bridge's camera watch calls this).
   * A new config object defeats Object.is and recomputes the matrices. */
  setCamera(camera: CameraConfig): void {
    this.camera = camera
    this.applyCameraProjection()
  }

  /**
   * Replace the clear colour.
   *
   * Symmetric with `setCamera`: `this.clear` is read when the frame's render
   * pass is encoded, so a host that lets the user pick a background can write it
   * between frames instead of rebuilding the renderer.
   */
  setClearColor(color: string): void {
    this.clear = this.parseColorInput(color)
  }

  /**
   * Parse a CSS colour in the renderer's input colour space: `'srgb'` decodes
   * sRGB to linear light, `'linear'` (default) leaves the parsed channels
   * untouched.
   */
  private parseColorInput(s: string): [number, number, number, number] {
    const c = parseColorValue(s, this.srgbOut ? 'srgb' : 'linear')
    return [c.r, c.g, c.b, c.a]
  }

  /** Same camera math as the WebGL renderer (computeCameraMatrix), so both
   * backends fit/pan/zoom identically — including the NDC-centering ortho
   * and the y-flip (an ad-hoc ortho here rendered the character upside
   * down and mis-fitted). */
  private applyCameraProjection() {
    const { projection, view } = computeCameraMatrix(this.camera, this.width, this.height)
    this.setProjectionMatrix(projection)
    this.setViewMatrix(view)
  }

  protected get mergedGrouping(): boolean {
    return true
  }

  /**
   * Upload an atlas page.
   *
   * Mirrors the GL helper's semantics (nearest filtering by default, cached by
   * the caller). The full sampling state (wrap/filter/mipmap) is registered
   * as texture metadata and read when the bind group builds its sampler —
   * WebGPU keeps filtering in the sampler, GL in texParameteri.
   */
  createTexture(
    source: HTMLImageElement | HTMLCanvasElement | ImageBitmap | RawPixelSource | CompressedTextureSource,
    options?: TextureOptions,
  ): GPUTexture {
    // A handle this renderer already owns (a post target / reflection target
    // handed straight to a material's `textures` array): reuse it instead of
    // trying to upload it as a bitmap.
    const known = resolveGpuHandle(source)
    if (known) return known.getTexture()
    // Cache key = source (by reference) + sampling options, exactly like the
    // GL helper: one shared atlas must upload ONCE regardless of how many
    // components (or instances) ask for it.
    const optionKey = options
      ? `${options.wrapS ?? 'c'}|${options.wrapT ?? 'c'}|${options.minFilter ?? 'n'}|${options.magFilter ?? 'n'}|${options.srgb ? 's' : 'l'}`
      : 'default'
    let byOptions = this.textureCache.get(source as object)
    if (!byOptions) {
      byOptions = new Map<string, GPUTexture>()
      this.textureCache.set(source as object, byOptions)
    }
    const cachedTexture = byOptions.get(optionKey)
    if (cachedTexture) return cachedTexture

    // Compressed blocks: the bytes are already in GPU block format — upload
    // level by level at the format the host declares. No CPU decode ever.
    if (isCompressedTextureSource(source)) {
      if (!source.gpuFormat) throw new Error('WebGPU createTexture: compressed source needs gpuFormat')
      const texture = this.device.createTexture({
        size: { width: source.width, height: source.height },
        format: source.gpuFormat as GPUTextureFormat,
        mipLevelCount: source.levels.length,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      })
      for (let level = 0; level < source.levels.length; level++) {
        const lw = Math.max(1, source.width >> level)
        const lh = Math.max(1, source.height >> level)
        this.device.queue.writeTexture(
          { texture, mipLevel: level },
          source.levels[level].data as unknown as GPUAllowSharedBufferSource,
          { bytesPerRow: source.levels[level].data.byteLength / Math.max(1, lh), rowsPerImage: lh },
          { width: lw, height: lh },
        )
      }
      const meta = metaFromOptions(source.gpuFormat as GPUTextureFormat, options)
      meta.filterable = true
      meta.width = source.width
      meta.height = source.height
      meta.view = texture.createView()
      this.registerTexture(texture, meta)
      byOptions.set(optionKey, texture)
      return texture
    }
    // Raw pixels carry their own size; platform bitmaps are measured.
    const raw = isRawPixelSource(source) ? source : null
    const width = raw ? raw.width
      : ((source as HTMLImageElement).naturalWidth ?? (source as HTMLCanvasElement).width)
    const height = raw ? raw.height
      : ((source as HTMLImageElement).naturalHeight ?? (source as HTMLCanvasElement).height)
    if (!width || !height) throw new Error('WebGPU createTexture: source has no size')
    const format: GPUTextureFormat = options?.srgb ? 'rgba8unorm-srgb' : 'rgba8unorm'
    const wantsMips = isMipmapFilter(options?.minFilter)
    const levels = wantsMips ? mipLevelCount(width, height) : 1
    const texture = this.device.createTexture({
      size: { width, height },
      format,
      mipLevelCount: levels,
      // COPY_SRC: readbacks and debug probes copy texture contents out; a
      // texture without it makes the copy a validation error that poisons
      // the whole command buffer.
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT,
    })
    if (raw) {
      // `copyExternalImageToTexture` only accepts platform bitmaps, so bytes
      // go in through `writeTexture`. Same data, same format; this is the
      // branch that lets a DOM-less host upload a decoded PNG.
      this.device.queue.writeTexture(
        { texture },
        // The DOM lib types this parameter as GPUAllowSharedBufferSource, which
        // a plain Uint8Array satisfies structurally; the cast is the lib gap,
        // not a real mismatch.
        raw.bytes as unknown as GPUAllowSharedBufferSource,
        { bytesPerRow: width * 4, rowsPerImage: height },
        { width, height },
      )
    } else {
      // `raw` was null, so `source` is one of the platform bitmap types — TS
      // cannot narrow it back from the `raw` test, hence the cast.
      const bitmap = source as GPUCopyExternalImageSource
      this.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture }, { width, height })
    }
    if (levels > 1) this.mipmaps.generateNow(texture, format, levels)
    const meta = metaFromOptions(format, options)
    meta.width = width
    meta.height = height
    meta.view = texture.createView()
    this.registerTexture(texture, meta)
    byOptions.set(optionKey, texture)
    return texture
  }

  private registerTexture(texture: GPUTexture, meta: GpuTextureMeta): void {
    const source: GpuTextureSource = {
      getTexture: () => texture,
      getView: () => meta.view ?? (meta.view = texture.createView()),
      getMeta: () => meta,
    }
    if (meta.view === null) meta.view = texture.createView()
    registerGpuHandle(texture, source)
  }

  deleteTexture(texture: GPUTexture): void {
    // Drop cache entries that point at the texture being destroyed, so a later
    // createTexture for the same source cannot hand back a destroyed handle.
    for (const [source, byOptions] of this.textureCache) {
      for (const [key, tex] of byOptions) {
        if (tex === texture) byOptions.delete(key)
      }
      if (byOptions.size === 0) this.textureCache.delete(source)
    }
    unregisterGpuHandle(texture)
    this.invalidateTextureBindGroups()
    texture.destroy()
  }

  private invalidateTextureBindGroups(): void {
    this.bindGroups.clear()
    for (const record of this.gpuMaterials.values()) record.bindGroups.clear()
  }

  // -- backend contract ------------------------------------------------------

  /** Allocate the per-attribute vertex buffers to hold cursor + count
   * vertices. Also the base's capacity hook — the base calls it with the
   * staging capacity, which only ever over-allocates. */
  protected ensureBufferCapacity(totalVertices: number): void {
    const needBytes = (this.writeCursor + totalVertices) * POS_STRIDE
    if (this.posBuffer && this.vertexCapacityBytes >= needBytes) return
    const bytes = Math.max(needBytes, Math.ceil(this.vertexCapacityBytes * 1.5))
    const verts = Math.ceil(bytes / POS_STRIDE)
    const usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST
    const alloc = (b: GPUBuffer | null, size: number): GPUBuffer => {
      if (b) this.pendingDestroy.push(b)
      return this.device.createBuffer({ size: Math.max(4, size), usage })
    }
    this.posBuffer = alloc(this.posBuffer, verts * POS_STRIDE)
    this.colBufferPacked = alloc(this.colBufferPacked, verts * COL_PACKED_STRIDE)
    this.colBufferFloat = alloc(this.colBufferFloat, verts * COL_FLOAT_STRIDE)
    this.uvBuffer = alloc(this.uvBuffer, verts * UV_STRIDE)
    this.normalBuffer = alloc(this.normalBuffer, verts * NORMAL_STRIDE)
    this.texIndexBuffer = alloc(this.texIndexBuffer, verts * TEXINDEX_STRIDE)
    // Freshly created GPU buffers read as zeros, and nothing ever writes this
    // one — so it stays a valid all-zero stream at any capacity.
    this.zeroTexIndexBuffer = alloc(this.zeroTexIndexBuffer, verts * TEXINDEX_STRIDE)
    this.vertexCapacityBytes = verts * POS_STRIDE
    // Fresh buffers hold nothing — every clean-stream record is stale.
    this.vertexBufferEpoch++
    this.sealedVertexStreams.clear()
  }

  /** The GPU index buffer follows the base's indexCapacity watermark AND
   * this file's per-frame index cursor. */
  protected growIndexBuffer(indexCapacity: number): void {
    const needed = Math.max(indexCapacity, this.indexWriteCursor)
    const bytes = Math.max(1, needed) * 4
    if (this.indexBuffer && this.indexBufferBytes >= bytes) return
    const cap = Math.max(bytes, Math.ceil(this.indexBufferBytes * 1.5))
    if (this.indexBuffer) this.pendingDestroy.push(this.indexBuffer)
    this.indexBuffer = this.device.createBuffer({
      size: cap,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    })
    this.indexBufferBytes = cap
    this.indexBufferEpoch++
    this.sealedIndexStreams.clear()
  }

  /**
   * Bind this frame's per-attribute vertex streams for a draw.
   *
   * `packed` picks the RGBA8 color stream (unorm8x4, what the packed path
   * uploads) over the float one; `texIndices` false binds the shared all-zero
   * stream, which is what a single-texture fast-lane run needs — its
   * producers never stage texIndices. Every stream is grown together (one
   * capacity watermark) so all of them cover the draw's vertex range.
   */
  private bindVertexStreams(packed: boolean, texIndices: boolean): void {
    const p = this.pass()
    p.setVertexBuffer(0, this.posBuffer!)
    p.setVertexBuffer(1, packed ? this.colBufferPacked! : this.colBufferFloat!)
    p.setVertexBuffer(2, this.uvBuffer!)
    p.setVertexBuffer(3, this.normalBuffer!)
    p.setVertexBuffer(4, texIndices ? this.texIndexBuffer! : this.zeroTexIndexBuffer!)
  }

  /** Index-rebase scratch holding exactly `count` indices. */
  private scratchIndices(count: number): Uint32Array {
    if (!this.indexScratch || this.indexScratch.length !== count) {
      this.indexScratch = new Uint32Array(count)
    }
    return this.indexScratch
  }

  /** Destroy buffers replaced since the last submission. Call after every
   * queue.submit of command encoders that may reference them. */
  private flushPendingDestroys(): void {
    for (const b of this.pendingDestroy) b.destroy()
    this.pendingDestroy.length = 0
  }

  // -- draws (called by the base's flush → flushMerged) -----------------------

  /** Draw a run of consecutive fast-lane markers as one indexed draw: their
   * staging ranges are contiguous by construction (beginMesh reserves from a
   * monotonic watermark), so one upload covers the merged range. */
  protected drawSealedRun(items: BatchItem[], start: number, end: number): void {
    const first = items[start].sealed!
    const last = items[end - 1].sealed!
    const vBase = first.vBase
    const vCount = last.vBase + last.vCount - vBase
    const iBase = first.iBase
    const iCount = last.iBase + last.iCount - iBase

    const textures = [first.textures[0]] as (GPUTexture | null)[]
    const b = BLEND[first.blendMode]

    // Clean-stream declarations: the upload covers the whole run, so the skip
    // is only valid when EVERY item in it declares the stream unchanged (the
    // same run-vs-item rule the GL backend applies).
    let allUvUnchanged = true
    let allColUnchanged = true
    let allIdxUnchanged = true
    for (let k = start; k < end; k++) {
      const s = items[k].sealed!
      if (s.unchangedUv !== true) allUvUnchanged = false
      if (s.unchangedColor !== true) allColUnchanged = false
      if (s.unchangedIndices !== true) allIdxUnchanged = false
      if (!allUvUnchanged && !allColUnchanged && !allIdxUnchanged) break
    }

    const { firstIndex, baseVertex } = this.uploadStaging(
      vBase,
      vCount,
      iBase,
      iCount,
      allUvUnchanged,
      allColUnchanged,
      allIdxUnchanged
    )
    // Sealed (fast-lane) ranges are opaque meshes; they always write depth.
    this.pass().setPipeline(this.pipeline(b, first.premultiplied, false, true, true))
    this.pass().setBindGroup(
      0,
      this.bindGroup(
        textures,
        first.textures[0] != null,
        false,
        this.fogEnabled,
        this.shadowActiveThisFrame && !first.skipTonemap,
        first.skipTonemap,
        0,
        items[start].speckleStrength ?? 0,
      ),
    )
    this.bindVertexStreams(true, false)
    this.pass().setIndexBuffer(this.indexBuffer!, 'uint32')
    this.pass().drawIndexed(iCount, 1, firstIndex, baseVertex)
  }

  protected drawGroup(items: BatchItem[], textures: (TextureHandle | null)[]): void {
    // The transform math lives in the base: it fills the shared SoA scratch,
    // and this file only interleaves + uploads + draws.
    const s = this.transformGroup(items, textures, true)

    const b = BLEND[items[0]?.blendMode ?? 'normal']
    const premultiplied = items.some((it) => it.premultiplied === true)
    // GL sets u_skipTonemap per group (items.every); mirror that.
    const skipTonemap = items.every((it) => it.skipTonemap === true)

    const { firstIndex, baseVertex } = this.uploadStreams(s)
    if ((globalThis as { __gfxDebug?: number }).__gfxDebug) {
      // eslint-disable-next-line no-console
      const t = items[0]?.transform?.source
      console.log('group', items.length, 'hasNormals', s.hasNormals, 'tex', textures.length, 'dw', items[0]?.depthWrite, 't', t ? [t[12].toFixed(2), t[13].toFixed(2), t[14].toFixed(2)].join(',') : '?', 'v', items[0]?.vertices?.length)
    }
    this.pass().setPipeline(
      this.pipeline(b, premultiplied, s.hasNormals, s.allPackedColor, items[0]?.depthWrite !== false),
    )
    this.pass().setBindGroup(
      0,
      this.bindGroup(
        textures as (GPUTexture | null)[],
        s.hasTexture,
        s.hasNormals,
        this.fogEnabled && items.every((it) => it.fog !== false),
        this.shadowActiveThisFrame && !items.some((it) => it.depthWrite === false),
        skipTonemap,
        items[0]?.alphaCutoff ?? 0,
        items[0]?.speckleStrength ?? 0,
      ),
    )
    this.bindVertexStreams(s.allPackedColor, true)
    this.pass().setIndexBuffer(this.indexBuffer!, 'uint32')
    // Indexed groups draw their joined index list; the fallback (index-
    // expanded) path draws the trivial 0..n-1 list uploadStreams generated —
    // GL mirrors this with drawArrays(totalVertices). Using totalIndices
    // here drew NOTHING for non-indexed groups (totalIndices is 0 there).
    const count = s.allIndexed ? s.totalIndices : s.totalVertices
    this.pass().drawIndexed(count, 1, firstIndex, baseVertex)
  }

  // -- frame hooks (Renderer frame loop) --------------------------------------

  /** This frame's surface texture. One call per frame — a host-owned
   *  swapchain is expected to rotate its image on each call, and calling it
   *  twice in a frame would hand out two different images. */
  private currentTexture(): GPUTexture {
    return this.context.getCurrentTexture()
  }

  /** The canvas swap-chain view, resolved at most once per frame. */
  private canvasFrameView(): GPUTextureView {
    if (!this.frameView) this.frameView = this.currentTextureView()
    return this.frameView
  }

  /** The view draws render into. */
  private currentTextureView(): GPUTextureView {
    return this.currentTexture().createView()
  }

  protected beginFrame(): void {
    if (this.pendingPostDispose) {
      this.pendingPostDispose.dispose()
      this.pendingPostDispose = null
    }
    const canvasWidth = Math.max(1, this.context.canvas.width)
    const canvasHeight = Math.max(1, this.context.canvas.height)
    if (this.post) this.post.ensureSize(canvasWidth, canvasHeight)
    this.writeFrameUniforms()
    // All data written last frame has been consumed (submit happened in
    // endFrame); restart the per-frame buffer cursors.
    this.writeCursor = 0
    this.indexWriteCursor = 0
    this.materialVertexCursor = 0
    this.materialIndexCursor = 0
    this.materialUniformCursor = 0
    this.frameEncoder = this.device.createCommandEncoder({})
    // The main pass is NOT opened here: the shadow pass needs its own pass on
    // the same encoder and has to be recorded BEFORE the main pass begins, and
    // it can only run once the scene has queued its batch items (drawWorld).
    this.framePass = null
    this.frameCleared = false
    this.frameView = null
    this.shadowActiveThisFrame = false
  }

  /**
   * Open the main colour pass, once per frame.
   *
   * `loadOp: 'clear'` means a second call would wipe the frame, so this is
   * idempotent and every consumer (world, overlay, materials, shader passes)
   * goes through it.
   */
  /** The main pass's depth view, resized with the surface. */
  private depthView(): GPUTextureView {
    const width = this.context.canvas.width
    const height = this.context.canvas.height
    if (!this.depthTexture || this.depthSize[0] !== width || this.depthSize[1] !== height) {
      this.depthTexture?.destroy()
      this.depthTexture = this.device.createTexture({
        size: { width: Math.max(1, width), height: Math.max(1, height) },
        format: DEPTH_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      })
      this.depthSize = [width, height]
      // The view is stable for the texture's lifetime — creating one per frame
      // was a per-frame GPU object allocation.
      this.depthViewCache = this.depthTexture.createView()
    }
    return this.depthViewCache!
  }

  /**
   * Begin a render pass on `encoder` with the frame's attachment state.
   *
   * EVERY pass in a frame shares this state — colour AND depth — because a
   * pipeline is only usable in a pass whose attachments match exactly. The
   * first pass clears; later ones load, so a mid-draw flush cannot wipe what
   * was already drawn.
   */
  private beginPass(encoder: GPUCommandEncoder): GPURenderPassEncoder {
    const first = !this.frameCleared
    this.frameCleared = true
    const post = this.post
    const colorView = post ? post.sceneColor.renderView : this.canvasFrameView()
    const depthAttachmentView = post ? post.sceneColor.depthAttachmentView : this.depthView()
    return encoder.beginRenderPass({
      colorAttachments: [
        {
          view: colorView,
          loadOp: first ? 'clear' : 'load',
          storeOp: 'store',
          clearValue: { r: this.clear[0], g: this.clear[1], b: this.clear[2], a: this.clear[3] },
        },
      ],
      depthStencilAttachment: depthAttachmentView
        ? {
            view: depthAttachmentView,
            depthClearValue: 1,
            depthLoadOp: first ? 'clear' : 'load',
            depthStoreOp: 'store',
          }
        : undefined,
    })
  }

  private ensureMainPass(): GPURenderPassEncoder {
    if (this.framePass) return this.framePass
    const encoder = this.frameEncoder ?? this.device.createCommandEncoder({})
    this.frameEncoder = encoder
    this.framePass = this.beginPass(encoder)
    return this.framePass
  }

  protected drawWorld(): void {
    this.shadowActiveThisFrame = false
    // Shadow pass first: it draws into its own colour+depth targets, so it must
    // be a separate render pass, and once the main pass is open the encoder
    // cannot interleave another one.
    if (this.shadowMap && this.shadowMatrix) {
      const encoder = this.frameEncoder
      if (encoder) {
        const materialCasters = this.collectMaterialShadowCasters()
        const items: ShadowCaster[] = []
        for (let i = 0; i < this.shadowCasters.length; i++) items.push(this.shadowCasters[i])
        for (let i = 0; i < materialCasters.length; i++) items.push(materialCasters[i])
        if (items.length > 0) {
          const shouldRender =
            this.shadowEveryFrame || (this.shadowFrame & 1) === 0 || !this.shadowMapValid
          if (shouldRender) {
            this.shadowMap.render(encoder, items, this.shadowMatrix.source)
            this.shadowMapValid = true
          }
          this.shadowActiveThisFrame = this.shadowMapValid
        } else {
          this.shadowMapValid = false
        }
        this.shadowFrame++
        this.setShadowMap(this.shadowMap.texture, this.shadowMatrix)
      }
    } else if (this.shadowTexture) {
      this.shadowMapValid = false
      this.setShadowMap(null, null)
    }

    this.ensureMainPass()
    if (this.getBatchItems().length > 0) this.flush()
  }

  /** Material-pass draws that opted into shadow casting. */
  private collectMaterialShadowCasters(): ShadowCaster[] {
    const out = this.materialShadowCasters
    out.length = 0
    const draws = this.getMaterialDraws()
    if (!draws || draws.length === 0) return out
    let poolIndex = 0
    for (const draw of draws) {
      if (draw.castShadow !== true) continue
      const record = this.gpuMaterials.get(draw.material.id)
      if (!record || !record.hasPosition || !record.depthWrite) continue
      const transform =
        draw.transform instanceof Mat4x4f
          ? draw.transform
          : draw.transform
            ? Mat4x4f.fromArray(draw.transform)
            : this.identityMatrix
      let item = this.materialShadowCasterPool[poolIndex]
      if (!item) {
        item = { vertices: draw.vertices, transform }
        this.materialShadowCasterPool.push(item)
      } else {
        item.vertices = draw.vertices
        item.transform = transform
      }
      item.indices = draw.indices
      item.stride = record.strideFloats
      item.positionOffset = record.positionOffsetFloats
      item.staticContent = draw.staticContent === true
      poolIndex++
      out.push(item)
    }
    return out
  }

  protected drawOverlay(): void {
    // Overlay layers would flush here with their own camera; none yet.
  }

  // --- materials -----------------------------------------------------------

  /**
   * Compile a material into a pipeline plus its uniform binding.
   *
   * Uniform layout: one 16-byte slot per declared uniform in order (`mat4` takes
   * four), then every `MATERIAL_BUILTIN_UNIFORMS` entry in order (four mat4s
   * including `u_projection`, then twelve vec4 slots), then the shadow block
   * (`u_shadowMatrix` mat4, `u_useShadow` vec4, `u_shadowMapSize` vec4).
   */
  protected createMaterialProgram(options: MaterialOptions): MaterialHandle | null {
    // No WGSL source means this is a GLSL material, which this backend cannot
    // compile. Refusing is better than producing a pipeline that draws nothing.
    if (!options.wgsl) return null

    const module = this.shaderModule(options.wgsl.module)
    const declared: GpuMaterialUniformSlot[] = (options.uniforms ?? []).map((uniform) => ({
      name: uniform.name,
      floats: uniform.type === 'mat4' ? 16 : 4,
    }))
    let declaredFloats = 0
    for (const slot of declared) declaredFloats += slot.floats
    let builtinFloats = 0
    for (const name of MATERIAL_BUILTIN_UNIFORMS) {
      builtinFloats +=
        name === 'u_viewProj' || name === 'u_view' || name === 'u_projection' || name === 'u_model' ? 16 : 4
    }
    const uniformFloats = declaredFloats + builtinFloats + MATERIAL_SHADOW_FLOATS

    let strideFloats = 0
    const attributes: GPUVertexAttribute[] = []
    let byteOffset = 0
    options.attributes.forEach((attribute, index) => {
      const format =
        attribute.components === 1
          ? 'float32'
          : attribute.components === 2
            ? 'float32x2'
            : attribute.components === 3
              ? 'float32x3'
              : 'float32x4'
      attributes.push({ shaderLocation: index, offset: byteOffset, format })
      byteOffset += attribute.components * 4
      strideFloats += attribute.components
    })

    // Shadow casting reads the position attribute out of the interleaved
    // buffer: prefer `a_position`, else the first 3-component attribute.
    let positionOffsetFloats = -1
    let floatOffset = 0
    for (const attribute of options.attributes) {
      if (attribute.name === 'a_position' && attribute.components === 3) {
        positionOffsetFloats = floatOffset
        break
      }
      if (positionOffsetFloats < 0 && attribute.components === 3) positionOffsetFloats = floatOffset
      floatOffset += attribute.components
    }

    const id = this.nextMaterialId++
    this.gpuMaterials.set(id, {
      module,
      vertexEntry: options.wgsl.vertexEntry ?? 'vertexMain',
      fragmentEntry: options.wgsl.fragmentEntry ?? 'fragmentMain',
      vertexLayout: { arrayStride: strideFloats * 4, attributes },
      declared,
      samplerCount: options.samplers?.length ?? 0,
      uniformFloats,
      uniformBytes: Math.max(16, uniformFloats * 4),
      blend: options.blend ?? 'normal',
      transparent: options.transparent === true,
      depthTest: options.depthTest ?? true,
      depthWrite: options.depthWrite ?? true,
      cull: options.cull ?? 'none',
      skipTonemap: options.skipTonemap === true,
      hasPosition: positionOffsetFloats >= 0,
      positionOffsetFloats: Math.max(0, positionOffsetFloats),
      strideFloats,
      cachedVertices: null,
      cachedVertexBuffer: null,
      cachedVertexBytes: 0,
      layouts: new Map(),
      pipelines: new Map(),
      bindGroups: new Map(),
    })
    return { id }
  }

  releaseMaterial(handle: MaterialHandle): void {
    const record = this.gpuMaterials.get(handle.id)
    if (!record) return
    record.cachedVertexBuffer?.destroy()
    this.gpuMaterials.delete(handle.id)
  }

  private samplerForMeta(meta: GpuTextureMeta): GPUSampler {
    const key = samplerKey(meta)
    let sampler = this.metaSamplers.get(key)
    if (!sampler) {
      sampler = createSamplerFromMeta(this.device, meta)
      this.metaSamplers.set(key, sampler)
    }
    return sampler
  }

  private materialSlot(handle: TextureHandle | null | undefined): {
    source: GpuTextureSource
    meta: GpuTextureMeta
    key: string
  } {
    if (handle) {
      const resolved = resolveGpuHandle(handle)
      if (resolved) {
        const meta = resolved.getMeta()
        const texture = resolved.getTexture()
        return {
          source: resolved,
          meta,
          key: `${this.textureId(texture)}:${samplerKey(meta)}:${meta.filterable ? 'f' : 'u'}`,
        }
      }
    }
    const white = this.whiteTexture()
    const source = resolveGpuHandle(white)!
    const meta = source.getMeta()
    return {
      source,
      meta,
      key: `${this.textureId(white)}:${samplerKey(meta)}:${meta.filterable ? 'f' : 'u'}`,
    }
  }

  private materialLayout(
    record: GpuMaterialRecord,
    slots: { meta: GpuTextureMeta }[],
  ): { pattern: string; layout: GPUBindGroupLayout; pipelineLayout: GPUPipelineLayout } {
    const pattern = slots.map((slot) => (slot.meta.filterable ? 'f' : 'u')).join('')
    let entry = record.layouts.get(pattern)
    if (!entry) {
      const entries: GPUBindGroupLayoutEntry[] = [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform', hasDynamicOffset: true },
        },
      ]
      for (let i = 0; i < record.samplerCount; i++) {
        const filterable = slots[i]?.meta.filterable ?? true
        entries.push({
          binding: 1 + 2 * i,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          texture: {
            sampleType: filterable ? 'float' : 'unfilterable-float',
            viewDimension: '2d',
          },
        })
        entries.push({
          binding: 2 + 2 * i,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          sampler: { type: filterable ? 'filtering' : 'non-filtering' },
        })
      }
      const shadowBase = 1 + 2 * record.samplerCount
      entries.push({
        binding: shadowBase,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        texture: { sampleType: 'unfilterable-float', viewDimension: '2d' },
      })
      entries.push({
        binding: shadowBase + 1,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        sampler: { type: 'non-filtering' },
      })
      const layout = this.device.createBindGroupLayout({ entries })
      const pipelineLayout = this.device.createPipelineLayout({ bindGroupLayouts: [layout] })
      entry = { layout, pipelineLayout }
      record.layouts.set(pattern, entry)
    }
    return { pattern, ...entry }
  }

  private materialPipeline(
    record: GpuMaterialRecord,
    targetFormat: GPUTextureFormat,
    pattern: string,
    pipelineLayout: GPUPipelineLayout,
    hasDepth: boolean,
  ): GPURenderPipeline {
    const key = `${targetFormat}|${pattern}|${hasDepth ? 'd' : '-'}|${record.blend}|${record.transparent ? 1 : 0}|${record.cull}|${record.depthTest ? 1 : 0}|${record.depthWrite ? 1 : 0}`
    let pipeline = record.pipelines.get(key)
    if (!pipeline) {
      pipeline = this.device.createRenderPipeline({
        layout: pipelineLayout,
        vertex: {
          module: record.module,
          entryPoint: record.vertexEntry,
          buffers: [record.vertexLayout],
        },
        fragment: {
          module: record.module,
          entryPoint: record.fragmentEntry,
          targets: [
            {
              format: targetFormat,
              blend: materialBlendState(record.blend, record.transparent),
            },
          ],
        },
        primitive: {
          topology: 'triangle-list',
          cullMode: record.cull === 'back' ? 'back' : 'none',
          frontFace: 'ccw',
        },
        depthStencil: hasDepth
          ? {
              format: DEPTH_FORMAT,
              depthWriteEnabled: record.depthTest && record.depthWrite,
              depthCompare: record.depthTest ? 'less-equal' : 'always',
            }
          : undefined,
      })
      record.pipelines.set(key, pipeline)
    }
    return pipeline
  }

  private materialBindGroup(
    record: GpuMaterialRecord,
    layout: GPUBindGroupLayout,
    pattern: string,
    slots: { source: GpuTextureSource; meta: GpuTextureMeta; key: string }[],
  ): GPUBindGroup {
    const shadowTexture = this.shadowTexture ?? this.shadowFallbackTexture()
    const shadowResolved = resolveGpuHandle(shadowTexture)
    const shadowView = shadowResolved?.getView() ?? shadowTexture.createView()
    const shadowSampler = this.samplerForMeta(
      metaForFormat('r32float', { filterable: false, width: 1, height: 1 }),
    )
    const key = `${this.materialUniformArenaEpoch}|${pattern}|${slots.map((slot) => slot.key).join(',')}|${this.textureId(shadowTexture)}`
    let group = record.bindGroups.get(key)
    if (!group) {
      const entries: GPUBindGroupEntry[] = [
        {
          binding: 0,
          resource: {
            buffer: this.materialUniformArena!,
            offset: 0,
            size: record.uniformBytes,
          },
        },
      ]
      for (let i = 0; i < record.samplerCount; i++) {
        const slot = slots[i] ?? this.materialSlot(null)
        entries.push({ binding: 1 + 2 * i, resource: slot.source.getView() })
        entries.push({ binding: 2 + 2 * i, resource: this.samplerForMeta(slot.meta) })
      }
      const shadowBase = 1 + 2 * record.samplerCount
      entries.push({ binding: shadowBase, resource: shadowView })
      entries.push({ binding: shadowBase + 1, resource: shadowSampler })
      group = this.device.createBindGroup({ layout, entries })
      record.bindGroups.set(key, group)
    }
    return group
  }

  private orderMaterialDraws(draws: readonly MaterialDraw[]): readonly MaterialDraw[] {
    let hasOrder = false
    for (let i = 0; i < draws.length; i++) {
      if (draws[i].order !== undefined) {
        hasOrder = true
        break
      }
    }
    let source: readonly MaterialDraw[] = draws
    if (hasOrder) {
      const sorted = this.materialSortScratch
      sorted.length = draws.length
      for (let i = 0; i < draws.length; i++) sorted[i] = draws[i]
      sorted.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      source = sorted
    }
    const ordered = this.materialOrderedScratch
    ordered.length = 0
    for (let i = 0; i < source.length; i++) {
      const draw = source[i]
      const record = this.gpuMaterials.get(draw.material.id)
      if (!record) continue
      if (record.blend === 'normal' && !record.transparent) ordered.push(draw)
    }
    for (let i = 0; i < source.length; i++) {
      const draw = source[i]
      const record = this.gpuMaterials.get(draw.material.id)
      if (!record) continue
      if (record.blend !== 'normal' || record.transparent) ordered.push(draw)
    }
    return ordered
  }

  private ensureMaterialVertexArena(bytes: number): void {
    if (this.materialVertexArena && this.materialVertexArenaBytes >= bytes) return
    if (this.materialVertexArena) this.pendingDestroy.push(this.materialVertexArena)
    const capacity = Math.max(1024 * 1024, Math.ceil(bytes * 1.5))
    this.materialVertexArena = this.device.createBuffer({
      size: capacity,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    })
    this.materialVertexArenaBytes = capacity
  }

  private ensureMaterialIndexArena(bytes: number): void {
    if (this.materialIndexArena && this.materialIndexArenaBytes >= bytes) return
    if (this.materialIndexArena) this.pendingDestroy.push(this.materialIndexArena)
    const capacity = Math.max(256 * 1024, Math.ceil(bytes * 1.5))
    this.materialIndexArena = this.device.createBuffer({
      size: capacity,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    })
    this.materialIndexArenaBytes = capacity
  }

  private ensureMaterialUniformArena(bytes: number): void {
    if (this.materialUniformArena && this.materialUniformArenaBytes >= bytes) return
    if (this.materialUniformArena) this.pendingDestroy.push(this.materialUniformArena)
    const capacity = Math.max(1024 * 1024, Math.ceil(bytes * 1.5))
    this.materialUniformArena = this.device.createBuffer({
      size: capacity,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    this.materialUniformArenaBytes = capacity
    this.materialUniformArenaEpoch++
    for (const record of this.gpuMaterials.values()) record.bindGroups.clear()
  }

  private drawMaterialList(
    draws: readonly MaterialDraw[],
    pass: GPURenderPassEncoder,
    context: {
      view: Mat4x4f
      projection: Mat4x4f
      viewProj: Mat4x4f
      cameraPos: [number, number, number]
      srgbOut: number
      useTonemap: number
      targetFormat: GPUTextureFormat
      hasDepth: boolean
    },
  ): void {
    const ordered = this.orderMaterialDraws(draws)
    const shadowSize = this.shadowMap?.getSize() ?? this.shadowSize
    for (const draw of ordered) {
      const record = this.gpuMaterials.get(draw.material.id)
      if (!record) continue

      const slots: { source: GpuTextureSource; meta: GpuTextureMeta; key: string }[] = []
      for (let i = 0; i < record.samplerCount; i++) {
        slots.push(this.materialSlot(draw.textures?.[i] ?? null))
      }
      const layoutEntry = this.materialLayout(record, slots)
      const pipeline = this.materialPipeline(
        record,
        context.targetFormat,
        layoutEntry.pattern,
        layoutEntry.pipelineLayout,
        context.hasDepth,
      )

      // Vertices: reuse the resident buffer when the same array is drawn
      // again (the GL backend's `lastVertices` rule); otherwise stage into
      // this frame's arena so recorded draws never share a write target.
      const vertexBytes = draw.vertices.byteLength
      let vertexBuffer: GPUBuffer
      let vertexOffset: number
      if (record.cachedVertices === draw.vertices && record.cachedVertexBuffer) {
        if (record.cachedVertexBytes < vertexBytes) {
          record.cachedVertexBuffer.destroy()
          const size = Math.max(vertexBytes, Math.ceil(record.cachedVertexBytes * 1.5))
          record.cachedVertexBuffer = this.device.createBuffer({
            size,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
          })
          record.cachedVertexBytes = size
          this.device.queue.writeBuffer(
            record.cachedVertexBuffer,
            0,
            draw.vertices as unknown as GPUAllowSharedBufferSource,
          )
        }
        vertexBuffer = record.cachedVertexBuffer
        vertexOffset = 0
      } else if (!record.cachedVertices) {
        const size = Math.max(256, vertexBytes)
        record.cachedVertices = draw.vertices
        record.cachedVertexBuffer = this.device.createBuffer({
          size,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        })
        record.cachedVertexBytes = size
        this.device.queue.writeBuffer(
          record.cachedVertexBuffer,
          0,
          draw.vertices as unknown as GPUAllowSharedBufferSource,
        )
        vertexBuffer = record.cachedVertexBuffer
        vertexOffset = 0
      } else {
        vertexOffset = this.materialVertexCursor
        this.ensureMaterialVertexArena(vertexOffset + vertexBytes)
        this.materialVertexCursor = vertexOffset + vertexBytes
        this.device.queue.writeBuffer(
          this.materialVertexArena!,
          vertexOffset,
          draw.vertices as unknown as GPUAllowSharedBufferSource,
        )
        vertexBuffer = this.materialVertexArena!
      }
      pass.setVertexBuffer(0, vertexBuffer, vertexOffset, vertexBytes)

      // Indices (optional).
      let indexed = false
      let indexOffset = 0
      let indexCount = 0
      if (draw.indices && draw.indices.length > 0) {
        indexCount = draw.indices.length
        let indexData: Uint32Array
        if (draw.indices instanceof Uint32Array) {
          indexData = draw.indices
        } else {
          if (!this.materialIndexScratch || this.materialIndexScratch.length !== indexCount) {
            this.materialIndexScratch = new Uint32Array(indexCount)
          }
          indexData = this.materialIndexScratch
          for (let i = 0; i < indexCount; i++) indexData[i] = draw.indices[i]
        }
        indexOffset = this.materialIndexCursor
        const indexBytes = indexCount * 4
        this.ensureMaterialIndexArena(indexOffset + indexBytes)
        this.materialIndexCursor = indexOffset + indexBytes
        this.device.queue.writeBuffer(
          this.materialIndexArena!,
          indexOffset,
          indexData as unknown as GPUAllowSharedBufferSource,
        )
        pass.setIndexBuffer(this.materialIndexArena!, 'uint32', indexOffset, indexBytes)
        indexed = true
      }

      // Uniforms: declared, scene built-ins, shadow block.
      let scratch = this.materialUniformScratch
      if (!scratch || scratch.length < record.uniformFloats) {
        scratch = new Float32Array(record.uniformFloats)
        this.materialUniformScratch = scratch
      }
      const data = scratch
      data.fill(0, 0, record.uniformFloats)
      let at = 0
      const write = (value: number | readonly number[] | Float32Array | ArrayLike<number> | undefined, width: number): void => {
        if (value === undefined) {
          at += width
          return
        }
        if (typeof value === 'number') {
          data[at] = value
        } else {
          const list = value as ArrayLike<number>
          const limit = Math.min(list.length, width)
          for (let i = 0; i < limit; i++) data[at + i] = list[i]
        }
        at += width
      }
      const uniforms = draw.uniforms
      for (const slot of record.declared) {
        const value = uniforms?.[slot.name]
        if (value instanceof Mat4x4f) write(value.source, 16)
        else write(value as number | readonly number[] | Float32Array | ArrayLike<number> | undefined, slot.floats)
      }
      const model =
        draw.transform instanceof Mat4x4f
          ? draw.transform.source
          : draw.transform
            ? (draw.transform as ArrayLike<number>)
            : this.identityMatrix.source
      write(context.viewProj.source, 16)
      write(context.view.source, 16)
      write(context.projection.source, 16)
      write(model, 16)
      write(this.lightDir, 4)
      write(this.ambient, 4)
      write(this.ground, 4)
      write(this.sun, 4)
      write(this.fogColor, 4)
      write(this.fogDensity, 4)
      write(this.fogEnabled ? 1 : 0, 4)
      write(this.fogPost ? 1 : 0, 4)
      write(context.srgbOut, 4)
      write(context.cameraPos, 4)
      write(context.useTonemap, 4)
      write(record.skipTonemap ? 1 : 0, 4)
      if (this.shadowTexture && this.shadowMatrix) {
        write(this.shadowMatrix.source, 16)
      } else {
        write(undefined, 16)
      }
      // `shadowActiveThisFrame` is required: without casters the shadow target is
      // never cleared (WebGPU zero-initialises it), so sampling it would read 0
      // (fully shadowed) instead of GL's 1.0.
      const shadowActive =
        this.shadowTexture !== null &&
        this.shadowMatrix !== null &&
        this.shadowActiveThisFrame &&
        record.depthWrite
      write(shadowActive ? 1 : 0, 4)
      write([shadowSize, shadowSize], 4)

      const uniformOffset = Math.ceil(this.materialUniformCursor / 256) * 256
      const uniformBytes = record.uniformBytes
      this.ensureMaterialUniformArena(uniformOffset + uniformBytes)
      this.materialUniformCursor = uniformOffset + uniformBytes
      this.device.queue.writeBuffer(
        this.materialUniformArena!,
        uniformOffset,
        data.buffer as ArrayBuffer,
        0,
        uniformBytes,
      )

      const bindGroup = this.materialBindGroup(record, layoutEntry.layout, layoutEntry.pattern, slots)
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, bindGroup, [uniformOffset])
      if (indexed) {
        pass.drawIndexed(indexCount, 1, 0, 0)
      } else if (record.strideFloats > 0) {
        pass.draw(draw.vertices.length / record.strideFloats)
      }
    }
  }

  protected drawMaterialPass(draws: readonly MaterialDraw[]): void {
    if (this.gpuMaterials.size === 0) return
    const pass = this.ensureMainPass()
    const view = this.viewMatrix
    const projection = this.projectionMatrix
    const vm = view.source
    const targetFormat: GPUTextureFormat = this.post ? this.post.sceneColor.gpuFormat : this.format
    this.drawMaterialList(draws, pass, {
      view,
      projection,
      viewProj: multiplyMat4x4(projection, view),
      cameraPos: [
        -(vm[0] * vm[12] + vm[1] * vm[13] + vm[2] * vm[14]),
        -(vm[4] * vm[12] + vm[5] * vm[13] + vm[6] * vm[14]),
        -(vm[8] * vm[12] + vm[9] * vm[13] + vm[10] * vm[14]),
      ],
      srgbOut: this.srgbOut && !this.post && !this.linearOutputOverride ? 1 : 0,
      useTonemap: this.post !== null || this.linearOutputOverride ? 2 : this.useTonemap ? 1 : 0,
      targetFormat,
      hasDepth: true,
    })
  }

  /**
   * Render material draws into a host-owned target with an explicit
   * view/projection (the planar-reflection pre-pass).
   */
  renderMaterialDrawsTo(
    draws: readonly MaterialDraw[],
    view: Mat4x4f,
    projection: Mat4x4f,
    target: PostTarget | PostTextureHandle | null,
    width: number,
    height: number,
  ): void {
    // The main scene pass for this frame is still open on the frame encoder;
    // end and submit it first so the shadow map (and any world output) is on
    // the queue before the auxiliary pass samples it.
    this.flushBeforeAuxiliary()

    const gpuTarget = target ? resolveGpuPostTarget(target) : null
    if (target && !gpuTarget) throw new Error('[gfx] renderMaterialDrawsTo requires a WebGPU PostTarget')
    const format = gpuTarget
      ? gpuTarget.gpuFormat
      : this.post
        ? this.post.sceneColor.gpuFormat
        : this.format
    const colorView = gpuTarget ? gpuTarget.renderView : this.canvasFrameView()
    const depthView = gpuTarget ? gpuTarget.depthAttachmentView : this.depthView()
    const encoder = this.device.createCommandEncoder({})
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: colorView,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
        },
      ],
      depthStencilAttachment: depthView
        ? {
            view: depthView,
            depthClearValue: 1,
            depthLoadOp: 'clear',
            depthStoreOp: 'store',
          }
        : undefined,
    })

    const clipProjection = toWebGpuClipProjection(projection)
    const prevView = this.viewMatrix
    const prevProjection = this.projectionMatrix
    const prevLinear = this.linearOutputOverride
    this.viewMatrix = view
    this.projectionMatrix = clipProjection
    this.linearOutputOverride = true
    const vm = view.source
    try {
      if (this.gpuMaterials.size > 0) {
        const filtered = draws.filter((draw) => draw.reflectionHidden !== true)
        if (filtered.length > 0) {
          this.drawMaterialList(filtered, pass, {
            view,
            projection: clipProjection,
            viewProj: multiplyMat4x4(clipProjection, view),
            cameraPos: [
              -(vm[0] * vm[12] + vm[1] * vm[13] + vm[2] * vm[14]),
              -(vm[4] * vm[12] + vm[5] * vm[13] + vm[6] * vm[14]),
              -(vm[8] * vm[12] + vm[9] * vm[13] + vm[10] * vm[14]),
            ],
            srgbOut: 0,
            useTonemap: 2,
            targetFormat: format,
            hasDepth: depthView !== null,
          })
        }
      }
    } finally {
      pass.end()
      this.viewMatrix = prevView
      this.projectionMatrix = prevProjection
      this.linearOutputOverride = prevLinear
    }

    if (gpuTarget && gpuTarget.mipLevels > 1) {
      this.mipmaps.generate(encoder, gpuTarget.gpuTexture, gpuTarget.gpuFormat, gpuTarget.mipLevels)
    }
    this.device.queue.submit([encoder.finish()])
    void width
    void height
  }

  /** End the open scene pass and submit its encoder before an auxiliary pass
   *  that must observe the shadow map / world output. */
  private flushBeforeAuxiliary(): void {
    this.submitLoosePasses()
    if (this.framePass) {
      this.framePass.end()
      this.framePass = null
    }
    if (this.frameEncoder) {
      this.device.queue.submit([this.frameEncoder.finish()])
      this.frameEncoder = null
    }
  }

  // --- shader passes --------------------------------------------------------

  /** The WGSL module for `source`, compiled once per distinct source. */
  private shaderModule(source: string): GPUShaderModule {
    let module = this.shaderModules.get(source)
    if (!module) {
      module = this.device.createShaderModule({ code: source })
      this.shaderModules.set(source, module)
    }
    return module
  }

  /**
   * The bind group layout for one declared group, shared by every pipeline that
   * declares the same entries. Sharing matters: a caller can then reuse one
   * bind group across pipelines, which is the whole point of describing a group
   * structurally rather than per pipeline.
   */
  private shaderGroupLayout(
    group: number,
    entries: readonly ShaderBindingDeclaration[],
    visibility: GPUShaderStageFlags,
  ): GPUBindGroupLayout {
    const key = `${visibility}|${group}|${JSON.stringify(entries)}`
    let layout = this.shaderGroupLayouts.get(key)
    if (!layout) {
      layout = this.device.createBindGroupLayout({
        entries: entries.map((entry) =>
          shaderLayoutEntry(entry, entry.visibility ? stageFlags(entry.visibility) : defaultVisibility(entry, visibility)),
        ),
      })
      this.shaderGroupLayouts.set(key, layout)
    }
    return layout
  }

  /**
   * Create a pipeline from the caller's declarations.
   *
   * Everything WebGPU needs is taken from `options` verbatim: the bind group
   * layouts (so the WGSL is never scanned for bindings), the vertex buffers (so
   * no attribute is assumed), and the targets (so no format is assumed — a
   * target count and format are pipeline state and a fragment stage cannot
   * imply them). A state mistake throws out of `createRenderPipeline`; it is
   * reported through `onError` and turned into `null` here, because a shader
   * this backend cannot host must leave the frame drawable.
   */
  protected createShaderPipelineProgram(options: ShaderPipelineOptions): ShaderPipelineHandle | null {
    const device = this.device
    const vertex = options.vertex
    const fragment = options.fragment
    const compute = options.compute
    try {
      if (compute && (vertex || fragment)) {
        options.onError?.('a pipeline takes either compute or vertex/fragment stages, not both')
        return null
      }
      if (!compute && !vertex) {
        options.onError?.('a render pipeline needs a vertex stage')
        return null
      }
      const defaultVisibility = compute
        ? GPUShaderStage.COMPUTE
        : (vertex ? GPUShaderStage.VERTEX : 0) | (fragment ? GPUShaderStage.FRAGMENT : 0)

      const declared = new Map<number, readonly ShaderBindingDeclaration[]>()
      for (const group of options.bindGroups ?? []) declared.set(group.group, group.entries)
      // A pipeline layout is positional: index i is group i, with no holes, so a
      // group the caller never declared is filled with an empty layout rather
      // than shifting the ones after it.
      const highest = declared.size === 0 ? -1 : Math.max(...declared.keys())
      const layouts: GPUBindGroupLayout[] = []
      const byIndex = new Map<number, GPUBindGroupLayout>()
      for (let index = 0; index <= highest; index++) {
        const entries = declared.get(index) ?? []
        const layout = this.shaderGroupLayout(index, entries, defaultVisibility)
        layouts.push(layout)
        byIndex.set(index, layout)
      }
      const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: layouts })

      const declarations = new Map<string, ShaderBindingDeclaration>()
      for (const [group, entries] of declared) {
        for (const entry of entries) declarations.set(`${group}:${entry.binding}`, entry)
      }

      let pipeline: GPURenderPipeline | GPUComputePipeline
      let vertexStride = 0
      if (compute) {
        pipeline = device.createComputePipeline({
          label: options.label,
          layout: pipelineLayout,
          compute: {
            module: this.shaderModule(compute.module),
            entryPoint: compute.entryPoint,
          },
        })
      } else if (vertex) {
        const buffers = (vertex.buffers ?? []).map((buffer) => ({
          arrayStride: buffer.arrayStride,
          stepMode: buffer.stepMode,
          attributes: buffer.attributes.map((attribute) => ({ ...attribute })),
        }))
        vertexStride = buffers.length > 0 && buffers[0].arrayStride > 0 ? buffers[0].arrayStride / 4 : 0
        pipeline = device.createRenderPipeline({
          label: options.label,
          layout: pipelineLayout,
          vertex: {
            module: this.shaderModule(vertex.module),
            entryPoint: vertex.entryPoint,
            buffers,
          },
          // A fragment stage is optional (a depth-only pass), and a target list
          // without a fragment stage would be rejected by WebGPU.
          fragment: fragment
            ? {
                module: this.shaderModule(fragment.module),
                entryPoint: fragment.entryPoint,
                targets: fragment.targets.map((target) => ({
                  format: target.format,
                  blend: typeof target.blend === 'string' ? blendState(target.blend) : target.blend,
                })),
              }
            : undefined,
          primitive: {
            topology: options.topology ?? 'triangle-list',
            cullMode: options.cullMode ?? 'none',
          },
          depthStencil: options.depthStencil,
        })
      } else {
        return null
      }

      const id = this.nextShaderPipelineId++
      this.gpuShaderPipelines.set(id, {
        pipeline,
        kind: compute ? 'compute' : 'render',
        layouts: byIndex,
        declarations,
        vertexStride,
        vertexBuffer: null,
        vertexBufferBytes: 0,
      })
      return { id }
    } catch (error) {
      options.onError?.(error instanceof Error ? error.message : String(error))
      return null
    }
  }

  /**
   * Wait for the modules to compile. WebGPU reports a WGSL error asynchronously,
   * so this is the only place a caller can learn that a pipeline it holds is
   * not actually usable; without it, a typo in a shader is a silent no-op.
   */
  protected async validateShaderPipeline(options: ShaderPipelineOptions): Promise<string | null> {
    const sources = new Set<string>()
    for (const stage of [options.vertex, options.fragment, options.compute]) {
      if (stage) sources.add(stage.module)
    }
    const problems: string[] = []
    for (const source of sources) {
      const module = this.shaderModules.get(source)
      if (!module || typeof module.getCompilationInfo !== 'function') continue
      const info = await module.getCompilationInfo()
      for (const message of info.messages) {
        if (message.type === 'error') {
          problems.push(`line ${message.lineNum}:${message.linePos} ${message.message}`)
        }
      }
    }
    return problems.length > 0 ? problems.join('; ') : null
  }

  /**
   * Build a bind group from the caller's resources.
   *
   * The kind of each binding comes from the pipeline's own declarations, so the
   * caller states a resource once and never repeats the WGSL type. Bytes handed
   * over for a uniform/storage binding are uploaded once, into a buffer this
   * renderer owns and destroys with the group — that is the lifetime rule a
   * caller would otherwise have to get right by hand.
   */
  protected createShaderBindGroupResources(
    pipeline: ShaderPipelineHandle,
    options: ShaderBindGroupOptions,
  ): ShaderBindGroupHandle | null {
    const record = this.gpuShaderPipelines.get(pipeline.id)
    if (!record) return null
    const layout = record.layouts.get(options.group)
    if (!layout) return null

    const ownedBuffers: GPUBuffer[] = []
    const entries: GPUBindGroupEntry[] = []
    try {
      for (const resource of options.entries) {
        const declaration = record.declarations.get(`${options.group}:${resource.binding}`)
        if (!declaration) continue
        entries.push({
          binding: resource.binding,
          resource: this.shaderBindingResource(declaration, resource, ownedBuffers),
        })
      }      const bindGroup = this.device.createBindGroup({ layout, entries })
      const id = this.nextShaderBindGroupId++
      this.gpuShaderBindGroups.set(id, { bindGroup, ownedBuffers })
      return { id, group: options.group, pipeline }
    } catch (error) {
      for (const buffer of ownedBuffers) buffer.destroy()
      options.onError?.(error instanceof Error ? error.message : String(error))
      return null
    }
  }

  /** One binding's resource, uploading caller bytes into a buffer gfx owns. */
  private shaderBindingResource(
    declaration: ShaderBindingDeclaration,
    resource: ShaderBindingResource,
    ownedBuffers: GPUBuffer[],
  ): GPUBindingResource {
    switch (declaration.kind) {
      case 'uniform':
      case 'storage':
      case 'read-only-storage': {
        const buffer = resource.buffer
        if (!buffer) throw new Error(`binding ${declaration.binding} needs a buffer`)
        if (isArrayBufferView(buffer)) {
          const usage =
            declaration.kind === 'uniform' ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE
          const upload = this.device.createBuffer({
            // An empty upload is a legal buffer description but not a legal
            // binding, so the size floor keeps a zero-length array bindable.
            size: Math.max(16, buffer.byteLength),
            usage: usage | GPUBufferUsage.COPY_DST,
          })
          this.device.queue.writeBuffer(upload, 0, buffer as unknown as GPUAllowSharedBufferSource)
          ownedBuffers.push(upload)
          return { buffer: upload }
        }
        return {
          buffer,
          offset: resource.offset ?? 0,
          size: resource.size,
        } as GPUBufferBinding
      }
      case 'texture':
      case 'depth-texture':
      case 'storage-texture': {
        if (!resource.texture) throw new Error(`binding ${declaration.binding} needs a texture view`)
        return resource.texture
      }
      case 'sampler':
      case 'comparison-sampler': {
        if (!resource.sampler) throw new Error(`binding ${declaration.binding} needs a sampler`)
        return resource.sampler
      }
    }
    if (!resource.externalTexture) throw new Error(`binding ${declaration.binding} needs an external texture`)
    return resource.externalTexture
  }

  protected releaseShaderPipeline(handle: ShaderPipelineHandle): void {
    const record = this.gpuShaderPipelines.get(handle.id)
    if (!record) return
    record.vertexBuffer?.destroy()
    this.gpuShaderPipelines.delete(handle.id)
    // The pipeline object is garbage collected; any bind group built from its
    // layout keeps working, because the layout is shared and cached.
  }

  protected releaseShaderBindGroup(handle: ShaderBindGroupHandle): void {
    const record = this.gpuShaderBindGroups.get(handle.id)
    if (!record) return
    for (const buffer of record.ownedBuffers) buffer.destroy()
    this.gpuShaderBindGroups.delete(handle.id)
  }

  protected drawShaderPassQueue(draws: readonly ShaderPassDraw[]): void {
    if (this.gpuShaderPipelines.size === 0) return
    const pass = this.ensureMainPass()
    const ordered = draws.some((draw) => draw.order !== undefined)
      ? [...draws].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      : draws

    for (const draw of ordered) {
      const record = this.gpuShaderPipelines.get(draw.pass.id)
      if (!record || record.kind !== 'render') continue
      pass.setPipeline(record.pipeline as GPURenderPipeline)
      draw.bindGroups.forEach((group, index) => {
        if (!group) return
        const bindGroup = this.gpuShaderBindGroups.get(group.id)
        if (bindGroup) pass.setBindGroup(index, bindGroup.bindGroup)
      })

      if (draw.vertexBuffers) {
        draw.vertexBuffers.forEach((buffer, slot) => pass.setVertexBuffer(slot, buffer))
      }
      if (draw.vertices) {
        const bytes = draw.vertices.byteLength
        if (!record.vertexBuffer || record.vertexBufferBytes < bytes) {
          // Destroyed, not leaked: the staging buffer is only ever read by a
          // command recorded from here on, and growth is rare.
          record.vertexBuffer?.destroy()
          record.vertexBuffer = this.device.createBuffer({
            size: bytes,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
          })
          record.vertexBufferBytes = bytes
        }
        this.device.queue.writeBuffer(
          record.vertexBuffer,
          0,
          draw.vertices as unknown as GPUAllowSharedBufferSource,
        )
        pass.setVertexBuffer(0, record.vertexBuffer)
      }

      if (draw.indices && draw.indexCount) {
        pass.setIndexBuffer(draw.indices, draw.indexFormat ?? 'uint32')
        pass.drawIndexed(
          draw.indexCount,
          draw.instanceCount ?? 1,
          draw.firstIndex ?? 0,
          draw.baseVertex ?? 0,
        )
        continue
      }
      const count =
        draw.vertexCount ??
        (draw.vertices && record.vertexStride > 0 ? draw.vertices.length / record.vertexStride : 0)
      if (count > 0) pass.draw(count, draw.instanceCount ?? 1)
    }
  }

  /**
   * Run the queued dispatches.
   *
   * These own their encoder and are submitted immediately, which is what makes
   * them ordered before this frame's render pass: WebGPU executes queue
   * submissions in order, so a dispatch that produces a texture or buffer the
   * frame samples is guaranteed to have run.
   */
  protected dispatchShaderPassQueue(dispatches: readonly ShaderDispatch[]): void {
    if (this.gpuShaderPipelines.size === 0) return
    const encoder = this.device.createCommandEncoder({})
    const pass = encoder.beginComputePass({})
    let recorded = false
    for (const dispatch of dispatches) {
      const record = this.gpuShaderPipelines.get(dispatch.pass.id)
      if (!record || record.kind !== 'compute') continue
      pass.setPipeline(record.pipeline as GPUComputePipeline)
      dispatch.bindGroups.forEach((group, index) => {
        if (!group) return
        const bindGroup = this.gpuShaderBindGroups.get(group.id)
        if (bindGroup) pass.setBindGroup(index, bindGroup.bindGroup)
      })
      pass.dispatchWorkgroups(...dispatch.workgroups)
      recorded = true
    }
    pass.end()
    if (recorded) this.device.queue.submit([encoder.finish()])
  }

  /** Build the post-frame info from the current camera/scene state. */
  private makePostFrame(post: GpuPostRuntime, dt: number): PostFrameInfo {
    const vm = this.viewMatrix.source
    const cam = this.camera as { near?: number; far?: number } | undefined
    const width = Math.max(1, this.context.canvas.width)
    const height = Math.max(1, this.context.canvas.height)
    return {
      width,
      height,
      viewMatrix: this.viewMatrix,
      projectionMatrix: this.projectionMatrix,
      cameraPosition: [
        -(vm[0] * vm[12] + vm[1] * vm[13] + vm[2] * vm[14]),
        -(vm[4] * vm[12] + vm[5] * vm[13] + vm[6] * vm[14]),
        -(vm[8] * vm[12] + vm[9] * vm[13] + vm[10] * vm[14]),
      ],
      near: cam?.near ?? 0.1,
      far: cam?.far ?? 1000,
      time: (performance.now() - post.startTime) / 1000,
      dt,
      shadowMap: this.shadowActiveThisFrame && this.shadowMap ? this.shadowMap.texture : null,
      shadowMatrix: this.shadowActiveThisFrame ? this.shadowMatrix : null,
    }
  }

  protected endFrame(): void {
    if (this.framePass) {
      this.framePass.end()
      this.framePass = null
    }
    // Mid-draw overflow passes were recorded BEFORE the main pass, so they have
    // to reach the queue first; submitting them afterwards would paint them
    // over the world.
    this.submitLoosePasses()
    let submittedPost: GpuPostRuntime | null = this.post
    if (submittedPost) {
      if (!this.frameEncoder) this.frameEncoder = this.device.createCommandEncoder({})
      const now = performance.now()
      if (submittedPost.startTime === 0) submittedPost.startTime = now
      const dt =
        submittedPost.lastTime === 0 ? 0 : Math.min((now - submittedPost.lastTime) / 1000, 0.1)
      submittedPost.lastTime = now
      const frame = this.makePostFrame(submittedPost, dt)
      try {
        submittedPost.render(this.frameEncoder, frame)
      } catch (error) {
        console.error('[gfx] post pipeline failed; falling back to direct rendering:', error)
        this.post = null
        try {
          submittedPost.context.copySceneToCanvas()
        } catch {
          // The fallback copy is best-effort; the next frame renders directly.
        }
        // The copy pass still references the scene target this command buffer
        // was recorded into; dispose after this frame's submit (next frame).
        this.pendingPostDispose?.dispose()
        this.pendingPostDispose = submittedPost
        submittedPost = null
      }
    }
    if (this.frameEncoder) {
      this.device.queue.submit([this.frameEncoder.finish()])
      this.frameEncoder = null
    }
    submittedPost?.afterSubmit()
    this.frameView = null
    this.flushPendingDestroys()
    // Presentation is deliberately NOT done here. A browser canvas context
    // presents implicitly; a host-owned swapchain presents on its own, once
    // the queue is submitted (see GpuCanvasContext). Keeping it out lets the
    // host choose, and keeps a host that reads the frame back from presenting
    // a torn image.
  }

  /**
   * Install (or clear) the post-processing pipeline. Mirrors the WebGL
   * renderer's API; without a pipeline the renderer draws straight to canvas.
   */
  setPost(option: PostOption | null): void {
    if (this.post) {
      this.post.dispose()
      this.post = null
    }
    if (!option) {
      this.requestRedraw()
      return
    }
    try {
      const host = {
        canvasFormat: () => this.format,
        canvasWidth: () => Math.max(1, this.context.canvas.width),
        canvasHeight: () => Math.max(1, this.context.canvas.height),
        canvasView: () => this.canvasFrameView(),
        createPostTexture: (source: BitmapSource, options?: TextureOptions) =>
          this.createTexture(source as HTMLCanvasElement, options),
        samplerFor: (meta: GpuTextureMeta) => this.samplerForMeta(meta),
      }
      this.post = new GpuPostRuntime(this.device, host, option, this.mipmaps)
      this.requestRedraw()
    } catch (error) {
      console.error('[gfx] failed to create post pipeline:', error)
      this.post = null
    }
  }

  /** The installed post pipeline, if any. */
  getPost(): PostPipeline | null {
    return this.post?.pipeline ?? null
  }

  /** Create a PostTarget (optionally mipmapped/depth) for host-owned passes
   *  such as planar reflection. */
  createPostTarget(options: PostTargetOptions = {}): PostTarget {
    return new GpuPostTarget(
      this.device,
      options,
      this.mipmaps,
      Math.max(1, this.context.canvas.width),
      Math.max(1, this.context.canvas.height),
    )
  }

  /** Generate the mip chain of a target created by `createPostTarget` or the
   *  post context. */
  generateMipmap(target: PostTarget): void {
    if (target instanceof GpuPostTarget) target.generateMipmap()
    else target.generateMipmap?.()
  }

  /** Logical-size update from the dom bridge (which has already resized the
   *  canvas drawing buffer to logical × dpr). Does NOT touch canvas.width —
   *  doing so would drop the DPR sharpness. */
  resize(width: number, height: number) {
    this.width = width
    this.height = height
    // Re-read the PHYSICAL size: the bridge resizes the drawing buffer before
    // calling this (`canvas.width = logical * dpr`), and `flushAndRead` sizes
    // its readback buffer from it. Caching the constructor-time value here
    // would make every readback after a resize copy the wrong rectangle.
    this.widthPx = this.context.canvas.width
    this.heightPx = this.context.canvas.height
    if (this.post) {
      this.post.ensureSize(Math.max(1, this.widthPx), Math.max(1, this.heightPx))
    }
    this.applyCameraProjection()
    this.markDirty()
  }

  // -- scene state ------------------------------------------------------------

  getCurrentTransform(): TransformState {
    return this.transforms.snapshot()
  }

  pushTransform(transform: Partial<TransformState> | TransformInput): void {
    this.transforms.push(transform)
  }

  popTransform(): void {
    this.transforms.pop()
  }

  getViewMatrix(): Mat4x4f {
    return this.viewMatrix
  }

  /** readback entry for the equivalence gate (see the base class doc).
   *  Runs the FULL frame loop (scene traversal included) inside the readback
   *  command buffer — a canvas texture cannot be read after present. */
  async flushAndRead(filterLayer?: number): Promise<Uint8ClampedArray> {
    this.needsFullRedraw = true
    this.beginFrame()
    const encoder = this.frameEncoder!
    const pass = this.ensureMainPass()
    try {
      // scene traversal → submissions
      for (const root of this.children) root.draw()
      if (this.getBatchItems().length === 0) throw new Error('flushAndRead: scene produced no items')
      this.flush(filterLayer)
    } finally {
      this.framePass = null
      this.frameEncoder = null
    }
    pass.end()

    let submittedPost: GpuPostRuntime | null = this.post
    if (submittedPost) {
      const now = performance.now()
      if (submittedPost.startTime === 0) submittedPost.startTime = now
      const dt =
        submittedPost.lastTime === 0 ? 0 : Math.min((now - submittedPost.lastTime) / 1000, 0.1)
      submittedPost.lastTime = now
      const frame = this.makePostFrame(submittedPost, dt)
      try {
        submittedPost.render(encoder, frame)
      } catch (error) {
        console.error('[gfx] post pipeline failed; falling back to direct rendering:', error)
        this.post = null
        try {
          submittedPost.context.copySceneToCanvas()
        } catch {
          // best effort fallback
        }
        this.pendingPostDispose?.dispose()
        this.pendingPostDispose = submittedPost
        submittedPost = null
      }
    }

    const width = this.widthPx
    const height = this.heightPx
    const bytesPerRow = Math.ceil((width * 4) / 256) * 256
    const readback = this.device.createBuffer({
      size: bytesPerRow * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    })
    encoder.copyTextureToBuffer(
      { texture: this.currentTexture() },
      { buffer: readback, bytesPerRow, rowsPerImage: height },
      { width, height }
    )
    this.device.pushErrorScope('validation')
    this.device.queue.submit([encoder.finish()])
    submittedPost?.afterSubmit()
    const validationError = this.device.popErrorScope()
    validationError.then((err) => {
      if (err) console.error('[webgpu validation]', err.message)
      ;(window as unknown as { __gpuValidationError?: string }).__gpuValidationError = err?.message
    })
    this.flushPendingDestroys()

    const mapped = readback as unknown as {
      mapAsync(mode: number): Promise<void>
      getMappedRange(): ArrayBuffer
      unmap(): void
    }
    await mapped.mapAsync(1)
    const src = new Uint8Array(mapped.getMappedRange())
    const out = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++) {
      const rs = y * bytesPerRow
      for (let x = 0; x < width; x++) {
        const s = rs + x * 4
        const d = y * width * 4 + x * 4
        if (this.format === 'bgra8unorm') {
          out[d] = src[s + 2]
          out[d + 1] = src[s + 1]
          out[d + 2] = src[s]
          out[d + 3] = src[s + 3]
        } else {
          out[d] = src[s]
          out[d + 1] = src[s + 1]
          out[d + 2] = src[s + 2]
          out[d + 3] = src[s + 3]
        }
      }
    }
    mapped.unmap()
    readback.destroy()
    return out
  }

  /**
   * Enable directional shadow mapping. Pass null to disable.
   *
   * The light matrix is the same `projection · view` the GL backend takes; the
   * pass that consumes it runs at the start of `drawWorld`.
   */
  enableShadows(lightMatrix: Mat4x4f | null): void {
    if (lightMatrix) {
      if (!this.shadowMap) {
        this.shadowMap = new GpuShadowMap(this.device, this.shadowSize)
        this.registerShadowTexture()
      }
      this.shadowMatrix = lightMatrix
    } else {
      this.shadowMatrix = null
    }
    this.markDirty()
  }

  private registerShadowTexture(): void {
    if (!this.shadowMap) return
    const size = this.shadowMap.getSize()
    this.registerTexture(
      this.shadowMap.texture,
      metaForFormat('r32float', {
        filterable: false,
        width: size,
        height: size,
      }),
    )
  }

  /** Resize the directional shadow map (clamped to 256..4096). */
  setShadowMapSize(size: number): void {
    this.shadowSize = Math.max(256, Math.min(4096, size | 0))
    if (this.shadowMap) {
      this.shadowMap.setSize(this.shadowSize)
      this.registerShadowTexture()
      this.invalidateTextureBindGroups()
      if (this.shadowTexture) this.shadowTexture = this.shadowMap.texture
    }
    this.markDirty()
  }

  /** Force the shadow map to update every frame instead of every other frame. */
  setShadowUpdateEveryFrame(enabled: boolean): void {
    this.shadowEveryFrame = enabled
  }

  setShadowMap(texture: GPUTexture | null, matrix: Mat4x4f | null): void {
    super.setShadowMap(texture, matrix)
    this.shadowTexture = texture
    if (matrix) this.uniformData.set(matrix.source, FRAME_LAYOUT.shadowMatrix / 4)
    // The batch shader samples the shadow map through the frame uniform block;
    // push the changed matrix/flag before this frame's draws are submitted.
    this.writeFrameUniforms()
  }

  destroy() {
    this.post?.dispose()
    this.post = null
    this.pendingPostDispose?.dispose()
    this.pendingPostDispose = null
    this.flushPendingDestroys()
    this.materialVertexArena?.destroy()
    this.materialIndexArena?.destroy()
    this.materialUniformArena?.destroy()
    for (const record of this.gpuMaterials.values()) record.cachedVertexBuffer?.destroy()
    this.gpuMaterials.clear()
    this.metaSamplers.clear()
    this.pointerHandlers.clear()
    if (this.cancelScheduled !== null) {
      this.cancelScheduled()
      this.cancelScheduled = null
    }
    if (this.cancelContinuous !== null) {
      this.cancelContinuous()
      this.cancelContinuous = null
    }
    this.children.length = 0
    this.transforms.reset()
    this.posBuffer?.destroy()
    this.colBufferPacked?.destroy()
    this.colBufferFloat?.destroy()
    this.uvBuffer?.destroy()
    this.normalBuffer?.destroy()
    this.texIndexBuffer?.destroy()
    this.zeroTexIndexBuffer?.destroy()
    this.indexBuffer?.destroy()
    this.uniforms.destroy()
    for (const variant of this.uniformVariants.values()) variant.buffer.destroy()
    this.uniformVariants.clear()
    this.pipelines.clear()
    this.bindGroups.clear()
    this.white?.destroy()
    this.shadowFallback?.destroy()
    this.shadowMap?.destroy()
    // Shader-pass state the caller did not release. The pipelines and bind
    // groups are garbage collected; the buffers this renderer created for
    // uploaded bytes are not, which is exactly why it owns them.
    for (const record of this.gpuShaderPipelines.values()) record.vertexBuffer?.destroy()
    for (const record of this.gpuShaderBindGroups.values()) {
      for (const buffer of record.ownedBuffers) buffer.destroy()
    }
    this.gpuShaderPipelines.clear()
    this.gpuShaderBindGroups.clear()
    this.shaderModules.clear()
    this.shaderGroupLayouts.clear()
  }

  // -- internals -------------------------------------------------------------

  /** The pass draws record into: the frame owner's single pass when one is
   * open, otherwise a per-group load-op pass (bare flush() path). */
  private pass(): GPURenderPassEncoder {
    if (this.framePass) return this.framePass
    // Bare flush(): a batch overflowed and pushed its items out DURING the
    // scene traversal, before drawWorld opened the frame's pass. Each such run
    // gets its own pass over the same attachments — same state as the main
    // pass, so the pipelines stay compatible.
    //
    // The loose pass is CACHED: a draw issues setPipeline / setBindGroup /
    // setIndexBuffer / draw through several `pass()` calls, and handing out a
    // fresh pass each time recorded the pipeline into one encoder and the draw
    // into another ("No pipeline set", and nothing rendered).
    if (this.loosePass) return this.loosePass
    const encoder = this.device.createCommandEncoder({})
    const pass = this.beginPass(encoder)
    this.loosePass = pass
    this.loosePasses.push({ encoder, pass })
    return pass
  }
  private loosePass: GPURenderPassEncoder | null = null
  private loosePasses: { encoder: GPUCommandEncoder; pass: GPURenderPassEncoder }[] = []

  /** Close and submit any per-group passes opened by a bare flush(). */
  protected submitLoosePasses(): void {
    this.loosePass = null
    for (const { encoder, pass } of this.loosePasses) {
      pass.end()
      this.device.queue.submit([encoder.finish()])
    }
    this.loosePasses.length = 0
  }

  private writeFrameUniforms() {
    const p = this.uniformData
    p.set(this.viewMatrix.source, FRAME_LAYOUT.view / 4)
    p.set(this.projectionMatrix.source, FRAME_LAYOUT.projection / 4)
    // Default directional light, matching the GL renderer's values exactly.
    p[FRAME_LAYOUT.lightDir / 4] = this.lightDir[0]
    p[FRAME_LAYOUT.lightDir / 4 + 1] = this.lightDir[1]
    p[FRAME_LAYOUT.lightDir / 4 + 2] = this.lightDir[2]
    p[FRAME_LAYOUT.ambient / 4] = this.ambient[0]
    p[FRAME_LAYOUT.ambient / 4 + 1] = this.ambient[1]
    p[FRAME_LAYOUT.ambient / 4 + 2] = this.ambient[2]
    p[FRAME_LAYOUT.ground / 4] = this.ground[0]
    p[FRAME_LAYOUT.ground / 4 + 1] = this.ground[1]
    p[FRAME_LAYOUT.ground / 4 + 2] = this.ground[2]
    p[FRAME_LAYOUT.sun / 4] = this.sun
    // Per-draw flags live in uniform variants (see uniformVariant); these base
    // values are only what every variant starts from.
    p[FRAME_LAYOUT.useTexture / 4] = 1
    p[FRAME_LAYOUT.useLighting / 4] = 0
    p[FRAME_LAYOUT.useShadow / 4] = this.shadowActiveThisFrame ? 1 : 0
    if (this.shadowMatrix) {
      p.set(this.shadowMatrix.source, FRAME_LAYOUT.shadowMatrix / 4)
    } else {
      p.fill(0, FRAME_LAYOUT.shadowMatrix / 4, FRAME_LAYOUT.shadowMatrix / 4 + 16)
    }
    p[FRAME_LAYOUT.skipTonemap / 4] = 0
    p[FRAME_LAYOUT.alphaCutoff / 4] = 0
    p[FRAME_LAYOUT.speckleStrength / 4] = 0
    p[FRAME_LAYOUT.fogColor / 4] = this.fogColor[0]
    p[FRAME_LAYOUT.fogColor / 4 + 1] = this.fogColor[1]
    p[FRAME_LAYOUT.fogColor / 4 + 2] = this.fogColor[2]
    p[FRAME_LAYOUT.fogDensity / 4] = this.fogDensity
    p[FRAME_LAYOUT.useFog / 4] = this.fogEnabled ? 1 : 0
    p[FRAME_LAYOUT.fogPost / 4] = this.fogPost ? 1 : 0
    p[FRAME_LAYOUT.srgbOut / 4] = this.srgbOut ? 1 : 0
    p[FRAME_LAYOUT.useTonemap / 4] = this.useTonemap ? 1 : 0
    // Variants are refreshed every frame too: a cached bind group still points
    // at its variant buffer, which must carry the current view/projection,
    // shadow matrix and fog constants.
    this.uniformEpoch++
    this.device.queue.writeBuffer(this.uniforms, 0, p.buffer)
    for (const variant of this.uniformVariants.values()) this.writeUniformVariant(variant)
  }

  private writeUniformVariant(v: FrameUniformVariant): void {
    const d = v.data
    d.set(this.uniformData)
    d[FRAME_LAYOUT.useTexture / 4] = v.useTexture ? 1 : 0
    d[FRAME_LAYOUT.useLighting / 4] = v.useLighting ? 1 : 0
    d[FRAME_LAYOUT.useFog / 4] = v.useFog ? 1 : 0
    d[FRAME_LAYOUT.useShadow / 4] = v.useShadow ? 1 : 0
    d[FRAME_LAYOUT.skipTonemap / 4] = v.skipTonemap ? 1 : 0
    d[FRAME_LAYOUT.alphaCutoff / 4] = v.alphaCutoff
    d[FRAME_LAYOUT.speckleStrength / 4] = v.speckleStrength
    this.device.queue.writeBuffer(v.buffer, 0, d.buffer)
    v.epoch = this.uniformEpoch
  }

  /** Seal-path upload: the staging already holds world-space data (packed
   * RGBA8 colors). Interleave the reserved range into the vertex stream at
   * the frame cursor and upload the run's absolute (vBase-offseted) index
   * range at the index cursor; the draw targets both via firstIndex and
   * baseVertex = cursor - vBase. Fast-lane producers never stage texIndices
   * (the staging slot may hold stale legacy values) — always write 0. */
  private uploadStaging(
    vBase: number,
    vCount: number,
    iBase: number,
    iCount: number,
    allUvUnchanged = false,
    allColUnchanged = false,
    allIdxUnchanged = false
  ): DrawRange {
    const st = this.getStaging()
    this.ensureBufferCapacity(vCount)
    const base = this.writeCursor
    this.writeCursor += vCount
    // Straight staging slices — no per-vertex loop. writeBuffer copies the
    // bytes at call time, so the shared staging arrays can be rewritten by the
    // next producer without disturbing this upload.
    const q = this.device.queue
    const vEnd = vBase + vCount

    // Clean-stream skip: a run whose items all declare a stream unchanged
    // keeps the bytes the GPU already holds at this cursor offset. Positions
    // are always uploaded (the pose rewrites them every frame), so they double
    // as the liveness proof that the record is still the current occupant.
    const vrec = this.sealedVertexStreams.get(base)
    const vertexKnown =
      vrec !== undefined && vrec.vCount === vCount && vrec.epoch === this.vertexBufferEpoch
    const skipUv = allUvUnchanged && vertexKnown && vrec!.uvValid
    const skipCol = allColUnchanged && vertexKnown && vrec!.colValid

    q.writeBuffer(this.posBuffer!, base * POS_STRIDE, st.positions!.subarray(vBase * 3, vEnd * 3) as unknown as GPUAllowSharedBufferSource)
    if (!skipCol) {
      q.writeBuffer(
        this.colBufferPacked!,
        base * COL_PACKED_STRIDE,
        st.packedColors!.subarray(vBase * 4, vEnd * 4) as unknown as GPUAllowSharedBufferSource
      )
    }
    if (!skipUv) {
      q.writeBuffer(this.uvBuffer!, base * UV_STRIDE, st.uvs!.subarray(vBase * 2, vEnd * 2) as unknown as GPUAllowSharedBufferSource)
    }
    if (vrec === undefined || !vertexKnown) {
      this.sealedVertexStreams.set(base, {
        vCount,
        epoch: this.vertexBufferEpoch,
        uvValid: !skipUv,
        colValid: !skipCol,
      })
    } else {
      vrec.uvValid = true
      vrec.colValid = true
    }
    // Normals are absent by contract (fast-lane producers carry none) and
    // texIndex is 0 for a single-texture run — both stay in the buffers'
    // zero-initialized state via the shared zero stream bound at draw time.

    const indices = st.indices!
    const firstIndex = this.indexWriteCursor
    this.indexWriteCursor += iCount
    this.growIndexBuffer(this.indexWriteCursor)
    const irec = this.sealedIndexStreams.get(firstIndex)
    const indexKnown =
      irec !== undefined && irec.iCount === iCount && irec.epoch === this.indexBufferEpoch
    if (!(allIdxUnchanged && indexKnown)) {
      q.writeBuffer(this.indexBuffer!, firstIndex * 4, indices.buffer as ArrayBuffer, iBase * 4, iCount * 4)
      this.sealedIndexStreams.set(firstIndex, { iCount, epoch: this.indexBufferEpoch })
    }
    return { firstIndex, baseVertex: base - vBase }
  }

  /** Legacy-path upload: interleave the base's transformGroup streams at the
   * frame cursor; rebase the group's (group-relative) indices onto that
   * cursor so the draw survives every later upload in the same submission. */
  private uploadStreams(s: GroupStreams): DrawRange {
    const vCount = s.totalVertices
    this.ensureBufferCapacity(vCount)
    const base = this.writeCursor
    this.writeCursor += vCount
    const packed = s.allPackedColor
    const q = this.device.queue
    q.writeBuffer(this.posBuffer!, base * POS_STRIDE, s.positions.subarray(0, vCount * 3) as unknown as GPUAllowSharedBufferSource)
    if (packed) {
      q.writeBuffer(
        this.colBufferPacked!,
        base * COL_PACKED_STRIDE,
        s.packedColors.subarray(0, vCount * 4) as unknown as GPUAllowSharedBufferSource
      )
    } else {
      q.writeBuffer(this.colBufferFloat!, base * COL_FLOAT_STRIDE, s.colors.subarray(0, vCount * 4) as unknown as GPUAllowSharedBufferSource)
    }
    q.writeBuffer(this.uvBuffer!, base * UV_STRIDE, s.uvs.subarray(0, vCount * 2) as unknown as GPUAllowSharedBufferSource)
    if (s.hasNormals) {
      q.writeBuffer(this.normalBuffer!, base * NORMAL_STRIDE, s.normals.subarray(0, vCount * 3) as unknown as GPUAllowSharedBufferSource)
    }
    q.writeBuffer(this.texIndexBuffer!, base * TEXINDEX_STRIDE, s.texIndices.subarray(0, vCount) as unknown as GPUAllowSharedBufferSource)

    // Index list: the base joined per-item index lists (allIndexed, values
    // relative to the group start) — rebase them onto `base`. Non-indexed
    // groups get the trivial sequential list at the cursor.
    const indexCount = s.allIndexed ? s.totalIndices : vCount
    const firstIndex = this.indexWriteCursor
    this.indexWriteCursor += indexCount
    this.growIndexBuffer(this.indexWriteCursor)
    if (s.allIndexed) {
      const rebased = this.scratchIndices(indexCount)
      for (let i = 0; i < indexCount; i++) rebased[i] = s.indices[i] + base
      this.device.queue.writeBuffer(this.indexBuffer!, firstIndex * 4, rebased.buffer as ArrayBuffer)
    } else {
      const trivial = this.scratchIndices(indexCount)
      for (let i = 0; i < indexCount; i++) trivial[i] = base + i
      this.device.queue.writeBuffer(this.indexBuffer!, firstIndex * 4, trivial.buffer as ArrayBuffer)
    }
    // A legacy group writes at the frame cursor, which can overlap a sealed
    // run's range from the previous frame — those records are stale now.
    this.invalidateSealedVertexRange(base, vCount)
    this.invalidateSealedIndexRange(firstIndex, indexCount)
    return { firstIndex, baseVertex: base }
  }

  /** A legacy upload wrote vertices over [base, base + vCount). */
  private invalidateSealedVertexRange(base: number, vCount: number): void {
    for (const [b, rec] of this.sealedVertexStreams) {
      if (b >= base && b < base + vCount) {
        rec.uvValid = false
        rec.colValid = false
      }
    }
  }

  /** A legacy upload wrote indices over [firstIndex, firstIndex + iCount). */
  private invalidateSealedIndexRange(firstIndex: number, iCount: number): void {
    for (const [f] of this.sealedIndexStreams) {
      if (f >= firstIndex && f < firstIndex + iCount) this.sealedIndexStreams.delete(f)
    }
  }

  /**
   * The pipeline's bind group layout.
   *
   * This must be the SAME object used by `bindGroup()`. Creating the pipeline
   * with `layout: 'auto'` while the group uses a hand-built layout makes WebGPU
   * reject the draw with "created with a default layout, and is not compatible
   * with the BindGroup set at group index 0" — and the command buffer is
   * dropped, leaving the canvas at whatever the previous frame drew.
   */
  private getLayout(): GPUBindGroupLayout {
    if (!this.layout) {
      this.layout = this.device.createBindGroupLayout({
        entries: [
          {
            binding: ENGINE_BINDINGS.uniforms,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: 'uniform' },
          },
          ...ENGINE_TEXTURE_BINDINGS.map((binding) => ({
            binding,
            visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: 'float' as const },
          })),
          ...ENGINE_SAMPLER_BINDINGS.map((binding) => ({
            binding,
            visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: 'filtering' as const },
          })),
          {
            binding: ENGINE_BINDINGS.shadowMap,
            visibility: GPUShaderStage.FRAGMENT,
            // r32float is unfilterable: sampling it needs textureLoad, not a
            // filtering sampler. Declaring it here is what makes that legal.
            texture: { sampleType: 'unfilterable-float' as const },
          },
          {
            binding: ENGINE_BINDINGS.speckle,
            visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: 'float' as const },
          },
          {
            binding: ENGINE_BINDINGS.speckleSampler,
            visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: 'filtering' as const },
          },
        ],
      })
    }
    return this.layout
  }

  private pipeline(
    b: { src: GPUBlendFactor; dst: GPUBlendFactor; srcA: GPUBlendFactor; dstA: GPUBlendFactor },
    premultiplied: boolean,
    hasNormals: boolean,
    packedColor: boolean,
    depthWrite: boolean
  ): GPURenderPipeline {
    // Premultiplied alpha replaces the straight-alpha source factor with ONE —
    // only for the modes that multiply by source alpha (normal, additive).
    // multiply/screen keep their own source factor in GL regardless of pma.
    const src = premultiplied && b.src === 'src-alpha' ? 'one' : b.src
    // The color stream's FORMAT is pipeline state in WebGPU (unlike GL's
    // per-VAO attribute pointer), so packed and float-color groups need
    // distinct pipelines — the same split the GL backend expresses with its
    // (normals, texture, packedColor) VAO variants.
    // `depthWrite` is pipeline state in WebGPU (GL sets gl.depthMask per draw),
    // so a translucent/background group needs its own pipeline variant.
    const targetFormat: GPUTextureFormat = this.post ? this.post.sceneColor.gpuFormat : this.format
    const key = `${targetFormat}|${src}|${b.dst}|${b.srcA}|${b.dstA}|${hasNormals}|${packedColor}|${depthWrite ? 1 : 0}`
    let p = this.pipelines.get(key)
    if (!p) {
      p = this.device.createRenderPipeline({
        // A GPUBindGroupLayout cannot be handed to the pipeline directly: it must
        // be wrapped in a GPUPipelineLayout, which is what declares the group
        // indices the bind groups bind at.
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.getLayout()] }),
        vertex: {
          module: this.device.createShaderModule({ code: DEFAULT_VERTEX_WGSL }),
          entryPoint: 'vs_main',
          // One buffer per attribute, each tightly packed (stride =
          // attribute size): the uploads are staging slices with no
          // interleaving pass. Order and shader locations match the WGSL in
          // shaders.ts; the entry index is the vertex-buffer SLOT that
          // bindVertexStreams fills.
          buffers: [
            {
              arrayStride: POS_STRIDE,
              attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
            },
            {
              arrayStride: packedColor ? COL_PACKED_STRIDE : COL_FLOAT_STRIDE,
              attributes: [
                {
                  shaderLocation: 1,
                  offset: 0,
                  format: packedColor ? 'unorm8x4' : 'float32x4',
                },
              ],
            },
            {
              arrayStride: UV_STRIDE,
              attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x2' }],
            },
            {
              arrayStride: NORMAL_STRIDE,
              attributes: [{ shaderLocation: 3, offset: 0, format: 'float32x3' }],
            },
            {
              arrayStride: TEXINDEX_STRIDE,
              attributes: [{ shaderLocation: 4, offset: 0, format: 'float32' }],
            },
          ],
        },
        fragment: {
          module: this.device.createShaderModule({ code: DEFAULT_FRAGMENT_WGSL }),
          entryPoint: 'fs_main',
          targets: [
            {
              format: targetFormat,
              blend: {
                color: { srcFactor: src, dstFactor: b.dst, operation: 'add' },
                alpha: { srcFactor: b.srcA, dstFactor: b.dstA, operation: 'add' },
              },
            },
          ],
        },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        // Every draw in the main pass shares this depth state so the pipeline
        // stays compatible with the pass; only writing is optional.
        // LEQUAL, matching the GL backend: a 2D skeleton's attachments all sit
        // at the same depth, so `less` rejects every attachment drawn after the
        // first one at a pixel (missing face, hair, apron on a spine rig).
        depthStencil: {
          format: DEPTH_FORMAT,
          depthWriteEnabled: depthWrite,
          depthCompare: 'less-equal',
        },
      })
      this.pipelines.set(key, p)
    }
    return p
  }

  /**
   * Sampler for one texture slot, built from the texture's registered
   * sampling metadata (wrap S/T, min/mag/mipmap filter) — the WebGPU twin of
   * GL's per-texture texParameteri. Falls back to nearest/clamp for an
   * unregistered raw texture handle.
   */
  private samplerForTexture(texture: GPUTexture | null): GPUSampler {
    const resolved = texture
      ? resolveGpuHandle(texture)
      : resolveGpuHandle(this.whiteTexture())
    if (resolved) return this.samplerForMeta(resolved.getMeta())
    const fallback = metaForFormat('rgba8unorm', { filterable: true })
    return this.samplerForMeta(fallback)
  }

  private textureId(t: GPUTexture | null): number {
    if (!t) return 0
    let id = this.textureIds.get(t)
    if (id === undefined) {
      id = this.nextTextureId++
      this.textureIds.set(t, id)
    }
    return id
  }

  private bindGroup(
    textures: (GPUTexture | null)[],
    useTexture: boolean,
    useLighting: boolean,
    useFog: boolean,
    useShadow: boolean,
    skipTonemap: boolean,
    alphaCutoff: number,
    speckleStrength: number,
  ): GPUBindGroup {
    const cutoff = alphaCutoff > 0 ? alphaCutoff : 0
    const speckleKey = speckleStrength > 0 ? Math.min(255, Math.round(speckleStrength * 100)) : 0
    const flags =
      (useTexture ? 1 : 0) |
      (useLighting ? 2 : 0) |
      (useFog ? 4 : 0) |
      (useShadow ? 8 : 0) |
      (skipTonemap ? 16 : 0)
    const key =
      textures.map((t) => this.textureId(t)).join(',') +
      '|' + flags + '|' + cutoff + '|' + speckleKey
    let g = this.bindGroups.get(key)
    if (!g) {
      const list: GPUTexture[] = []
      for (let i = 0; i < MAX_TEXTURES_PER_DRAW; i++) list.push(textures[i] ?? this.whiteTexture())
      const layout = this.getLayout()
      const uniformBuffer = this.uniformVariant(
        flags, cutoff, speckleKey, useTexture, useLighting, useFog, useShadow, skipTonemap,
      )
      g = this.device.createBindGroup({
        layout,
        entries: [
          { binding: ENGINE_BINDINGS.uniforms, resource: { buffer: uniformBuffer } },
          ...ENGINE_TEXTURE_BINDINGS.map((binding, i) => ({
            binding,
            resource: list[i].createView(),
          })),
          ...ENGINE_SAMPLER_BINDINGS.map((binding, i) => ({
            binding,
            resource: this.samplerForTexture(textures[i] ?? null),
          })),
          { binding: ENGINE_BINDINGS.shadowMap, resource: (this.shadowTexture ?? this.shadowFallbackTexture()).createView() },
          { binding: ENGINE_BINDINGS.speckle, resource: (this.speckleTexture ?? this.whiteTexture()).createView() },
          { binding: ENGINE_BINDINGS.speckleSampler, resource: this.samplerForTexture(this.speckleTexture) },
        ],
      })
      this.bindGroups.set(key, g)
    }
    return g
  }

  /** Frame-uniform variant carrying one per-draw flag combination. */
  private uniformVariant(
    flags: number,
    alphaCutoff: number,
    speckleKey: number,
    useTexture: boolean,
    useLighting: boolean,
    useFog: boolean,
    useShadow: boolean,
    skipTonemap: boolean,
  ): GPUBuffer {
    const key = `${flags}|${alphaCutoff}|${speckleKey}`
    let v = this.uniformVariants.get(key)
    if (!v) {
      v = {
        buffer: this.device.createBuffer({
          size: FRAME_LAYOUT.byteLength,
          usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        }),
        data: new Float32Array(FRAME_LAYOUT.byteLength / 4),
        epoch: -1,
        useTexture,
        useLighting,
        useFog,
        useShadow,
        skipTonemap,
        alphaCutoff,
        speckleStrength: speckleKey / 100,
      }
      this.uniformVariants.set(key, v)
    }
    if (v.epoch !== this.uniformEpoch) this.writeUniformVariant(v)
    return v.buffer
  }

  /**
   * The shadow binding's own 1x1 fallback: `r32float` cleared to 1.
   *
   * It cannot share `whiteTexture()` — that is `rgba8unorm`, whose sample type
   * is filterable, while the shadow binding declares `unfilterable-float`. A
   * mismatched sample type is a validation error, not a warning.
   */
  private shadowFallbackTexture(): GPUTexture {
    if (!this.shadowFallback) {
      this.shadowFallback = this.device.createTexture({
        size: { width: 1, height: 1 },
        format: 'r32float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      })
      this.device.queue.writeTexture(
        { texture: this.shadowFallback },
        new Float32Array([1]),
        { bytesPerRow: 4 },
        { width: 1, height: 1 },
      )
      this.registerTexture(
        this.shadowFallback,
        metaForFormat('r32float', { filterable: false, width: 1, height: 1 }),
      )
    }
    return this.shadowFallback
  }

  private whiteTexture(): GPUTexture {
    if (!this.white) {
      this.white = this.device.createTexture({
        size: { width: 1, height: 1 },
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
      })
      // Opaque white, written through a staging buffer whose usage includes
      // COPY_SRC (the queue's writeBuffer requires COPY_DST on the target).
      const staging = this.device.createBuffer({
        size: 4,
        usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
        mappedAtCreation: true,
      })
      new Uint8Array(staging.getMappedRange()).set([255, 255, 255, 255])
      staging.unmap()
      const enc = this.device.createCommandEncoder({})
      enc.copyBufferToTexture({ buffer: staging }, { texture: this.white }, { width: 1, height: 1 })
      this.device.queue.submit([enc.finish()])
      staging.destroy()
      this.registerTexture(
        this.white,
        metaForFormat('rgba8unorm', { filterable: true, width: 1, height: 1 }),
      )
    }
    return this.white
  }
}

export interface WebGPURendererOptions {
  /** Surface format to configure the context with.
   *
   *  Only a browser can ask for this (`navigator.gpu.getPreferredCanvasFormat()`),
   *  so a host — which created its surface, and therefore knows its format —
   *  states it here. Left unset, the browser answer is used. Note a host whose
   *  surface is `bgra8unorm-srgb` must still pass the non-sRGB
   *  `bgra8unorm`: the swapchain is configured non-sRGB in the browser too
   *  (an sRGB swapchain double-gammas, washing colours out). */
  format?: GPUTextureFormat
  clearColor?: string
  continuousRender?: boolean
  camera?: CameraConfig
  /** Optional post-processing chain (see `setPost`). */
  post?: PostOption
  /** Logical (CSS) size — the camera math uses it, while the canvas drawing
   *  buffer may be larger by the device pixel ratio (the dom bridge sets
   *  canvas.width = logical * dpr). Defaults to the canvas buffer size. */
  logicalWidth?: number
  logicalHeight?: number
  schedule?: (cb: () => void) => () => void
  /**
   * Exponential-squared scene fog (three.js FogExp2 semantics).
   * `afterTonemap` mixes the fog into the OUTPUT colour, which is where
   * three.js applies it — the fog colour is then an output-space value.
   */
  fog?: { color: string; density: number; afterTonemap?: boolean }
  /**
   * Override the default lighting. `ambient` is the hemisphere SKY colour,
   * `ground` the bounce colour (defaults to `ambient`), `sun` the directional
   * intensity (defaults to 0.8).
   */
  lighting?: {
    ambient?: [number, number, number]
    ground?: [number, number, number]
    sun?: number
    direction?: [number, number, number]
  }
  /**
   * Output transfer / input colour-space contract.
   *
   * `'linear'` (default): colours are already linear — CSS inputs (clear
   * colour, fog colour) and the default lighting constants are uploaded
   * untouched, preserving the legacy bit-identical pipeline.
   * `'srgb'`: CSS colour inputs are sRGB and are decoded to linear for
   * lighting (including the default ambient/ground), then encoded back with
   * the standard sRGB curve on output.
   */
  colorSpace?: 'linear' | 'srgb'
  /**
   * Tone mapping applied before the output transfer. `'aces'` (default) is the
   * filmic curve; `'none'` skips it, matching a three.js scene that leaves
   * `toneMapping` at `NoToneMapping` (the sRGB output curve still applies).
   */
  toneMapping?: 'aces' | 'none'
  /**
   * World-space surface-grain texture (a tileable noise bitmap). Meshes opt in
   * with the `speckle` strength prop; the shader samples this texture at two
   * scales and modulates the albedo.
   */
  speckle?: HTMLImageElement | HTMLCanvasElement | ImageBitmap | RawPixelSource
}

/**
 * Async factory: `requestDevice` is awaited here so the caller gets a ready
 * renderer. The dom bridge's mount is synchronous, which is why the device is
 * created before the canvas mounts rather than inside it.
 *
 * Browser-only by design: a host that has no `navigator.gpu` creates its own
 * device and calls the constructor directly with a {@link GpuCanvasContext}.
 */
export async function createWebGPURoot(
  context: GpuCanvasContext,
  options: WebGPURendererOptions = {}
): Promise<WebGPURenderer> {
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(o?: unknown): Promise<{ requestDevice(d?: unknown): Promise<GPUDevice> } | null> } }).gpu
  if (!gpu) throw new Error('WebGPU unavailable: navigator.gpu is missing')
  const adapter = await gpu.requestAdapter()
  if (!adapter) throw new Error('WebGPU: requestAdapter() returned null')
  const device = await adapter.requestDevice()
  return new WebGPURenderer(context, device, options)
}
