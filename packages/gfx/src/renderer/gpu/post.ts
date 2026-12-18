/**
 * Post-processing pipeline and render-target support for the WebGPU renderer.
 *
 * Mirrors the WebGL post contract (`renderer/gl/post.ts`) with one structural
 * difference forced by the API: WebGPU has no synchronous `readPixels`, so
 * {@link GpuPostContext.readPixel} returns the last asynchronously resolved
 * pixel (one frame behind) and `null` until the first resolve. Everything else
 * — targets, fullscreen passes, uniform/texture bindings — is the same model
 * as the GL side.
 *
 * WGSL pass modules use the shared shape documented in the plan:
 *
 * ```wgsl
 * struct Uniforms { u_time: vec4<f32>, ... };      // @binding(0)
 * @group(0) @binding(1) var t0: texture_2d<f32>;    // textures in order
 * @group(0) @binding(2) var s0: sampler;            // each followed by a sampler
 * @vertex fn vs(@builtin(vertex_index) i: u32) -> ...
 * @fragment fn fs(...) -> @location(0) vec4<f32>
 * ```
 *
 * The uniform struct is parsed from the WGSL source, so the layout follows the
 * shader's declarations rather than a JS-side guess. `defines` are emitted as
 * `const` declarations before the module (WGSL has no preprocessor).
 */

import type { Mat4x4f } from '@rasenjs/math'
import type { BitmapSource, TextureOptions } from '../../utils'
import type {
  PostContext,
  PostFormat,
  PostFrameInfo,
  PostOption,
  PostPassOptions,
  PostPipeline,
  PostTarget,
  PostTargetOptions,
  PostTexture,
  PostTextureHandle,
} from '../post-types'
import {
  createSamplerFromMeta,
  metaForFormat,
  mipLevelCount,
  registerGpuHandle,
  resolveGpuHandle,
  type GpuTextureMeta,
  type GpuTextureSource,
} from './resources'

/** Renderer services the post context needs (kept narrow to avoid a cycle). */
export interface GpuPostHost {
  canvasFormat(): GPUTextureFormat
  canvasWidth(): number
  canvasHeight(): number
  canvasView(): GPUTextureView
  createPostTexture(source: BitmapSource, options?: TextureOptions): GPUTexture
  samplerFor(meta: GpuTextureMeta): GPUSampler
}

/** Generates a mipmap chain for a texture (implemented by MipmapGenerator). */
export interface MipmapHost {
  generate(
    encoder: GPUCommandEncoder,
    texture: GPUTexture,
    format: GPUTextureFormat,
    mipCount: number,
  ): void
}

function gpuFormatOf(format: PostFormat): GPUTextureFormat {
  switch (format) {
    case 'rgba16f':
      return 'rgba16float'
    case 'r16f':
      return 'r16float'
    case 'r8':
      return 'r8unorm'
    default:
      return 'rgba8unorm'
  }
}

function bytesPerPixel(format: GPUTextureFormat): number {
  switch (format) {
    case 'rgba16float':
      return 8
    case 'r16float':
      return 2
    case 'r8unorm':
      return 1
    default:
      return 4
  }
}

/** IEEE-754 half → float (for rgba16f/r16f readback). */
function halfToFloat(half: number): number {
  const sign = (half & 0x8000) >> 15
  const exponent = (half & 0x7c00) >> 10
  const fraction = half & 0x03ff
  if (exponent === 0) {
    return (sign ? -1 : 1) * Math.pow(2, -14) * (fraction / 1024)
  }
  if (exponent === 0x1f) {
    return fraction ? NaN : sign ? -Infinity : Infinity
  }
  return (sign ? -1 : 1) * Math.pow(2, exponent - 15) * (1 + fraction / 1024)
}

const targetByHandle = new WeakMap<object, GpuPostTarget>()

/** Resolve a PostTarget from either the target object or its opaque texture
 *  handle (so `renderMaterialDrawsTo` accepts both). */
export function resolveGpuPostTarget(value: unknown): GpuPostTarget | null {
  if (value instanceof GpuPostTarget) return value
  if (value && typeof value === 'object') return targetByHandle.get(value) ?? null
  return null
}

/** A GPU post target with stable opaque handles across `resize`. */
export class GpuPostTarget implements PostTarget {
  readonly texture: PostTextureHandle
  readonly depthTexture: PostTextureHandle | null
  readonly postFormat: PostFormat
  readonly gpuFormat: GPUTextureFormat
  readonly filter: 'linear' | 'nearest'
  readonly hasDepth: boolean
  readonly mipmapped: boolean

  width: number
  height: number

  private colorTexture!: GPUTexture
  private colorRenderView!: GPUTextureView
  private samplingView!: GPUTextureView
  private depth: GPUTexture | null = null
  private depthRenderView: GPUTextureView | null = null
  private disposed = false

  private readonly colorHandle: PostTextureHandle = {}
  private readonly depthHandle: PostTextureHandle | null
  private readonly colorMeta: GpuTextureMeta
  private readonly depthMeta: GpuTextureMeta | null
  private readonly colorSource: GpuTextureSource
  private readonly depthSource: GpuTextureSource | null
  private readonly device: GPUDevice
  private readonly mipmaps: MipmapHost
  private mipCount = 1

  constructor(
    device: GPUDevice,
    options: PostTargetOptions,
    mipmaps: MipmapHost,
    defaultWidth = 4,
    defaultHeight = 4,
  ) {
    this.device = device
    this.mipmaps = mipmaps
    this.postFormat = options.format ?? 'rgba8'
    this.gpuFormat = gpuFormatOf(this.postFormat)
    this.filter = options.filter ?? 'linear'
    this.hasDepth = options.depth === true
    this.mipmapped = options.mipmaps === true
    this.width = Math.max(1, options.width ?? defaultWidth)
    this.height = Math.max(1, options.height ?? defaultHeight)

    this.colorMeta = metaForFormat(this.gpuFormat, { width: this.width, height: this.height })
    this.colorSource = {
      getTexture: () => this.colorTexture,
      getView: () => this.samplingView,
      getMeta: () => this.colorMeta,
    }
    this.depthMeta = this.hasDepth
      ? metaForFormat('depth32float', { width: this.width, height: this.height, isDepth: true, filterable: false })
      : null
    this.depthSource = this.hasDepth
      ? {
          getTexture: () => this.depth!,
          getView: () => this.depthRenderView!,
          getMeta: () => this.depthMeta!,
        }
      : null

    this.depthHandle = this.hasDepth ? {} : null
    this.allocate()
    this.texture = this.colorHandle
    this.depthTexture = this.depthHandle

    registerGpuHandle(this.colorHandle, this.colorSource)
    registerGpuHandle(this, this.colorSource)
    targetByHandle.set(this.colorHandle, this)
    targetByHandle.set(this, this)
    if (this.depthSource) {
      registerGpuHandle(this.depthHandle!, this.depthSource)
      registerGpuHandle(this.depth!, this.depthSource)
    }
  }

  /** Sampling metadata for the colour texture (used by the fallback copy). */
  getSampleMeta(): GpuTextureMeta {
    return this.colorMeta
  }

  /** Current colour texture (internal; external code uses `texture`). */
  get gpuTexture(): GPUTexture {
    return this.colorTexture
  }

  /** View for use as a render-pass attachment (mip 0 when mipmapped). */
  get renderView(): GPUTextureView {
    return this.colorRenderView
  }

  /** View for sampling (all mips). */
  get sampleView(): GPUTextureView {
    return this.samplingView
  }

  /** Depth attachment view, or null. */
  get depthAttachmentView(): GPUTextureView | null {
    return this.depthRenderView
  }

  get mipLevels(): number {
    return this.mipCount
  }

  private allocate(): void {
    const width = this.width
    const height = this.height
    this.mipCount = this.mipmapped ? mipLevelCount(width, height) : 1
    const usage =
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.RENDER_ATTACHMENT |
      GPUTextureUsage.COPY_SRC |
      GPUTextureUsage.COPY_DST
    this.colorTexture = this.device.createTexture({
      size: { width, height },
      format: this.gpuFormat,
      mipLevelCount: this.mipCount,
      usage,
    })
    this.colorRenderView = this.colorTexture.createView({ baseMipLevel: 0, mipLevelCount: 1 })
    this.samplingView = this.colorTexture.createView()
    registerGpuHandle(this.colorTexture, this.colorSource)

    this.colorMeta.format = this.gpuFormat
    this.colorMeta.filterable = true
    this.colorMeta.isDepth = false
    this.colorMeta.wrapS = 'clamp-to-edge'
    this.colorMeta.wrapT = 'clamp-to-edge'
    this.colorMeta.minFilter = this.filter === 'linear' ? 'linear' : 'nearest'
    this.colorMeta.magFilter = this.filter === 'linear' ? 'linear' : 'nearest'
    this.colorMeta.mipmapFilter = this.mipmapped && this.filter === 'linear' ? 'linear' : 'nearest'
    this.colorMeta.mipmapped = this.mipmapped
    this.colorMeta.width = width
    this.colorMeta.height = height
    this.colorMeta.view = this.samplingView

    if (this.hasDepth) {
      this.depth = this.device.createTexture({
        size: { width, height },
        format: 'depth32float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      })
      this.depthRenderView = this.depth.createView()
      registerGpuHandle(this.depth, this.depthSource!)
      if (this.depthMeta) {
        this.depthMeta.width = width
        this.depthMeta.height = height
        this.depthMeta.view = this.depthRenderView
      }
    }
  }

  resize(width: number, height: number): void {
    if (this.disposed) return
    const w = Math.max(1, width | 0)
    const h = Math.max(1, height | 0)
    if (w === this.width && h === this.height) return
    this.width = w
    this.height = h
    this.colorTexture.destroy()
    this.depth?.destroy()
    this.allocate()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.colorTexture?.destroy()
    this.depth?.destroy()
  }

  generateMipmap(): void {
    if (this.disposed || this.mipCount <= 1) return
    const encoder = this.device.createCommandEncoder({})
    this.mipmaps.generate(encoder, this.colorTexture, this.gpuFormat, this.mipCount)
    this.device.queue.submit([encoder.finish()])
  }
}

// ---------------------------------------------------------------------------
// WGSL uniform layout parsing
// ---------------------------------------------------------------------------

type ScalarKind = 'f32' | 'i32' | 'u32'

interface WgslType {
  kind: 'scalar' | 'vec' | 'mat' | 'array' | 'other'
  scalar: ScalarKind
  components: number
  columns: number
  align: number
  size: number
  element?: WgslType
  count?: number
}

interface UniformField {
  name: string
  type: WgslType
  offset: number
}

interface UniformLayout {
  fields: UniformField[]
  size: number
}

function alignUp(value: number, align: number): number {
  return Math.ceil(value / align) * align
}

function parseWgslType(raw: string): WgslType {
  const text = raw.trim()
  const scalarOf = (s: string): ScalarKind => (s === 'i32' ? 'i32' : s === 'u32' ? 'u32' : 'f32')
  if (text === 'f32' || text === 'i32' || text === 'u32') {
    return { kind: 'scalar', scalar: scalarOf(text), components: 1, columns: 1, align: 4, size: 4 }
  }
  const vec = text.match(/^vec([234])<\s*(f32|i32|u32)\s*>$/)
  if (vec) {
    const n = Number(vec[1])
    return {
      kind: 'vec',
      scalar: scalarOf(vec[2]),
      components: n,
      columns: 1,
      align: n === 2 ? 8 : 16,
      size: n * 4,
    }
  }
  const mat = text.match(/^mat([234])x([234])<\s*(f32|i32|u32)\s*>$/)
  if (mat) {
    const cols = Number(mat[1])
    const rows = Number(mat[2])
    const col = Math.max(2, rows)
    const colAlign = col === 2 ? 8 : 16
    const colSize = col * 4
    const stride = alignUp(colSize, colAlign)
    return {
      kind: 'mat',
      scalar: scalarOf(mat[3]),
      components: rows,
      columns: cols,
      align: colAlign,
      size: stride * cols,
    }
  }
  const arr = text.match(/^array<\s*(.+?)\s*,\s*(\d+)\s*>$/)
  if (arr) {
    const element = parseWgslType(arr[1])
    const count = Number(arr[2])
    const stride = alignUp(element.size, 16)
    return {
      kind: 'array',
      scalar: element.scalar,
      components: element.components,
      columns: element.columns,
      align: 16,
      size: stride * count,
      element,
      count,
    }
  }
  // Unknown member: treat as a vec4 slot so offsets stay aligned and the
  // shader fails loudly at pipeline validation rather than silently misreading.
  return { kind: 'other', scalar: 'f32', components: 4, columns: 1, align: 16, size: 16 }
}

function stripWgslComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

/** Parse the `@group(0) @binding(0)` uniform struct, if the module declares one. */
function parseUniformLayout(source: string): UniformLayout {
  const clean = stripWgslComments(source)
  const varRe = /((?:@(?:group|binding)\s*\(\s*\d+\s*\)\s*)+)var\s*<\s*uniform\s*>\s*(\w+)\s*:\s*(\w+)/g
  let typeName: string | null = null
  let match: RegExpExecArray | null
  while ((match = varRe.exec(clean))) {
    const attrs = match[1]
    const hasGroup0 = /@group\s*\(\s*0\s*\)/.test(attrs)
    const hasBinding0 = /@binding\s*\(\s*0\s*\)/.test(attrs)
    if (hasGroup0 && hasBinding0) {
      typeName = match[3]
      break
    }
  }
  const fallback: UniformLayout = { fields: [], size: 16 }
  if (!typeName) return fallback
  const structRe = new RegExp(`struct\\s+${typeName}\\s*\\{([\\s\\S]*?)\\}\\s*;`)
  const structMatch = clean.match(structRe)
  if (!structMatch) return fallback
  const body = structMatch[1]
  // Split top-level fields on commas (array<> types can contain commas).
  const chunks: string[] = []
  let depth = 0
  let current = ''
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch === '<') depth++
    else if (ch === '>') depth = Math.max(0, depth - 1)
    if (ch === ',' && depth === 0) {
      chunks.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  if (current.trim()) chunks.push(current)

  const fields: UniformField[] = []
  let offset = 0
  let maxAlign = 4
  for (const chunk of chunks) {
    const trimmed = chunk.trim()
    if (!trimmed) continue
    const m = trimmed.match(/^(\w+)\s*:\s*([\s\S]+)$/)
    if (!m) continue
    const fieldType = parseWgslType(m[2])
    offset = alignUp(offset, fieldType.align)
    fields.push({ name: m[1], type: fieldType, offset })
    offset += fieldType.size
    maxAlign = Math.max(maxAlign, fieldType.align)
  }
  const size = alignUp(offset, Math.max(16, maxAlign))
  return { fields, size }
}

interface UniformBufferData {
  buffer: ArrayBuffer
  f32: Float32Array
  u32: Uint32Array
  i32: Int32Array
}

function createUniformData(size: number): UniformBufferData {
  const buffer = new ArrayBuffer(Math.max(16, size))
  return {
    buffer,
    f32: new Float32Array(buffer),
    u32: new Uint32Array(buffer),
    i32: new Int32Array(buffer),
  }
}

function writeScalar(data: UniformBufferData, byteOffset: number, scalar: ScalarKind, value: number): void {
  const index = byteOffset / 4
  if (scalar === 'i32') data.i32[index] = value | 0
  else if (scalar === 'u32') data.u32[index] = value >>> 0
  else data.f32[index] = value
}

function asNumbers(value: number | readonly number[] | Float32Array | Mat4x4f): ArrayLike<number> {
  if (typeof value === 'number') return [value]
  if (value instanceof Float32Array) return value
  if (value && typeof value === 'object' && 'source' in value) {
    return (value as Mat4x4f).source
  }
  return value as ArrayLike<number>
}

function writeUniformField(
  data: UniformBufferData,
  field: UniformField,
  value: number | readonly number[] | Float32Array | Mat4x4f,
): void {
  const { type, offset } = field
  const numbers = asNumbers(value)
  if (type.kind === 'scalar') {
    writeScalar(data, offset, type.scalar, numbers.length > 0 ? numbers[0] : 0)
    return
  }
  if (type.kind === 'vec') {
    for (let i = 0; i < type.components; i++) {
      writeScalar(data, offset + i * 4, type.scalar, i < numbers.length ? numbers[i] : 0)
    }
    return
  }
  if (type.kind === 'mat') {
    const count = Math.min(type.size / 4, numbers.length)
    for (let i = 0; i < count; i++) {
      writeScalar(data, offset + i * 4, type.scalar, numbers[i])
    }
    return
  }
  if (type.kind === 'array' && type.element && type.count) {
    const stride = alignUp(type.element.size, 16)
    const perElement = type.element.kind === 'scalar' ? 1 : type.element.kind === 'vec' ? type.element.components : type.element.size / 4
    for (let i = 0; i < type.count; i++) {
      const elementOffset = offset + i * stride
      const comps = Math.min(perElement, Math.max(0, numbers.length - i * perElement))
      for (let c = 0; c < comps; c++) {
        writeScalar(data, elementOffset + c * 4, type.scalar, numbers[i * perElement + c])
      }
    }
    return
  }
  // Unknown type: write the first four components.
  for (let i = 0; i < 4; i++) {
    writeScalar(data, offset + i * 4, 'f32', i < numbers.length ? numbers[i] : 0)
  }
}

function normalizeUniformName(name: string): string {
  return name.toLowerCase().replace(/^u_?/, '').replace(/_/g, '')
}

/** Fill `u_time` from frame values regardless of declared vector width. */
function writeTimeField(
  data: UniformBufferData,
  field: UniformField,
  frame: PostFrameInfo | null,
): void {
  const time = frame?.time ?? 0
  const dt = frame?.dt ?? 0
  const width = frame?.width ?? 0
  const height = frame?.height ?? 0
  const values = [time, dt, width, height]
  const { type, offset } = field
  if (type.kind === 'scalar') {
    writeScalar(data, offset, type.scalar, time)
    return
  }
  if (type.kind === 'vec') {
    for (let i = 0; i < type.components; i++) writeScalar(data, offset + i * 4, type.scalar, values[i] ?? 0)
    return
  }
  writeUniformField(data, field, values.slice(0, type.size / 4))
}

// ---------------------------------------------------------------------------
// WGSL post context
// ---------------------------------------------------------------------------

interface ModuleEntry {
  module: GPUShaderModule
  layout: UniformLayout
  pipelines: Map<string, { pipeline: GPURenderPipeline; layout: GPUBindGroupLayout }>
}

interface TextureBinding {
  binding: number
  samplerBinding: number
  sampleType: GPUTextureSampleType
  samplerType: GPUSamplerBindingType | 'comparison'
  view: GPUTextureView
  sampler: GPUSampler
}

interface DepthCopyEntry {
  texture: GPUTexture
  view: GPUTextureView
  width: number
  height: number
  frameStamp: number
  sourceTexture: GPUTexture | null
  bindGroup: GPUBindGroup | null
}

const COPY_SHADER = /* wgsl */ `
struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};
@vertex fn vs(@builtin(vertex_index) index: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let xy = positions[index];
  var out: VsOut;
  out.pos = vec4<f32>(xy, 0.0, 1.0);
  out.uv = vec2<f32>(xy.x * 0.5 + 0.5, 0.5 - xy.y * 0.5);
  return out;
}
@group(0) @binding(1) var tSrc: texture_2d<f32>;
@group(0) @binding(2) var sSrc: sampler;
@fragment fn fs(input: VsOut) -> @location(0) vec4<f32> {
  var color = textureSample(tSrc, sSrc, input.uv).rgb;
  color = max(color, vec3<f32>(0.0));
  let a = 2.51; let b = 0.03; let c = 2.43; let d = 0.59; let e = 0.14;
  color = clamp((color * (a * color + b)) / (color * (c * color + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
  color = pow(color, vec3<f32>(1.0 / 2.2));
  return vec4<f32>(color, 1.0);
}
`

const DEPTH_COPY_SHADER = /* wgsl */ `
@group(0) @binding(0) var tDepth: texture_depth_2d;
@vertex fn vs(@builtin(vertex_index) index: u32) -> @builtin(position) vec4<f32> {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let xy = positions[index];
  return vec4<f32>(xy, 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let coord = vec2<i32>(pos.xy);
  return vec4<f32>(textureLoad(tDepth, coord, 0), 0.0, 0.0, 1.0);
}
`

export class GpuPostContext implements PostContext {
  readonly sceneColor: GpuPostTarget
  readonly sceneDepth: PostTextureHandle
  readonly floatTargets = true

  private readonly device: GPUDevice
  private readonly host: GpuPostHost
  private readonly mipmaps: MipmapHost
  private readonly targets = new Set<GpuPostTarget>()
  private readonly modules = new Map<string, ModuleEntry>()
  private readonly samplerCache = new Map<string, GPUSampler>()
  private readonly dummyTexture: GPUTexture
  private readonly dummyView: GPUTextureView
  private readonly dummyMeta: GpuTextureMeta

  private uniformArena: GPUBuffer | null = null
  private uniformArenaBytes = 0
  private uniformCursor = 0
  private oldUniformBuffers: GPUBuffer[] = []

  private frame: PostFrameInfo | null = null
  private encoder: GPUCommandEncoder | null = null
  private frameStamp = 0
  private copyModule: GPUShaderModule | null = null
  private copyPipeline: GPURenderPipeline | null = null
  private copyLayout: GPUBindGroupLayout | null = null
  private depthCopyModule: GPUShaderModule | null = null
  private depthCopyPipelines = new Map<GPUTextureFormat, { pipeline: GPURenderPipeline; layout: GPUBindGroupLayout }>()
  private depthCopies = new WeakMap<GpuTextureSource, DepthCopyEntry>()

  private readonly resolvedPixels = new WeakMap<PostTarget, [number, number, number, number]>()
  private readonly pendingReads = new WeakMap<
    PostTarget,
    { buffer: GPUBuffer; format: GPUTextureFormat }
  >()

  constructor(device: GPUDevice, host: GpuPostHost, sceneColor: GpuPostTarget, mipmaps: MipmapHost) {
    this.device = device
    this.host = host
    this.mipmaps = mipmaps
    this.sceneColor = sceneColor
    this.sceneDepth = sceneColor.depthTexture!
    this.targets.add(sceneColor)

    this.dummyTexture = device.createTexture({
      size: { width: 1, height: 1 },
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    })
    this.dummyView = this.dummyTexture.createView()
    this.dummyMeta = metaForFormat('rgba8unorm', { width: 1, height: 1, view: this.dummyView })
  }

  createTarget(options: PostTargetOptions = {}): PostTarget {
    const target = new GpuPostTarget(this.device, options, this.mipmaps)
    this.targets.add(target)
    return target
  }

  createTexture(source: BitmapSource, options?: TextureOptions): PostTextureHandle {
    return this.host.createPostTexture(source, options)
  }

  beginFrame(encoder: GPUCommandEncoder, frame: PostFrameInfo): void {
    this.encoder = encoder
    this.frame = frame
    this.frameStamp++
    this.uniformCursor = 0
    for (const buffer of this.oldUniformBuffers) buffer.destroy()
    this.oldUniformBuffers.length = 0
  }

  endFrame(): void {
    // Keep the encoder/frame reference until afterSubmit() maps readbacks.
  }

  /** Called by the renderer after the frame's command buffer is submitted. */
  afterSubmit(): void {
    this.encoder = null
    for (const { target, buffer, format } of this.pendingReadList) {
      this.mapRead(target, buffer, format)
    }
    this.pendingReadList.length = 0
  }

  private mapRead(target: PostTarget, buffer: GPUBuffer, format: GPUTextureFormat): void {
    const map = (buffer as unknown as {
      mapAsync(mode: number): Promise<void>
      getMappedRange(): ArrayBuffer
      unmap(): void
    }).mapAsync?.(1)
    if (!map) {
      buffer.destroy()
      this.pendingReads.delete(target)
      return
    }
    map
      .then(() => {
        const data = this.readMapped(buffer, format)
        if (data) this.resolvedPixels.set(target, data)
        ;(buffer as unknown as { unmap(): void }).unmap()
        buffer.destroy()
      })
      .catch(() => {
        buffer.destroy()
      })
      .finally(() => {
        this.pendingReads.delete(target)
      })
  }

  private pendingReadList: {
    target: PostTarget
    buffer: GPUBuffer
    format: GPUTextureFormat
  }[] = []

  private readMapped(buffer: GPUBuffer, format: GPUTextureFormat): [number, number, number, number] | null {
    try {
      const mapped = buffer as unknown as { getMappedRange(): ArrayBuffer }
      const range = mapped.getMappedRange()
      const bytes = new Uint8Array(range)
      return decodePixel(bytes, format)
    } catch {
      return null
    }
  }

  drawPass(options: PostPassOptions): void {
    const encoder = this.encoder
    if (!encoder) throw new Error('[gfx] post drawPass called outside a frame')
    if (!options.wgsl) {
      throw new Error(`[gfx] WebGPU post pass "${options.name ?? options.fragment.slice(0, 24)}" requires a wgsl source`)
    }
    const sourceWgsl = options.wgsl
    const moduleKey = sourceWgsl + '\u0000' + definesKey(options.defines)
    let entry = this.modules.get(moduleKey)
    let moduleSource = sourceWgsl
    if (!entry) {
      moduleSource = injectWgslDefines(sourceWgsl, options.defines)
      const module = this.device.createShaderModule({
        code: moduleSource,
        label: options.name,
      })
      const layout = parseUniformLayout(sourceWgsl)
      entry = { module, layout, pipelines: new Map() }
      this.modules.set(moduleKey, entry)
    }

    const target = options.target ?? null
    const targetObj = target instanceof GpuPostTarget ? target : null
    if (target && !targetObj) throw new Error('[gfx] post target from another backend')
    const width = targetObj ? targetObj.width : this.host.canvasWidth()
    const height = targetObj ? targetObj.height : this.host.canvasHeight()
    const targetFormat = targetObj ? targetObj.gpuFormat : this.host.canvasFormat()
    const targetView = targetObj ? targetObj.renderView : this.host.canvasView()
    const hasDepth = targetObj?.hasDepth === true
    const depthView = targetObj?.depthAttachmentView ?? null

    const usesDepthTextureType = /\btexture_depth_/.test(sourceWgsl)
    const usesComparison = /\bsampler_comparison\b/.test(sourceWgsl)
    const bindings: TextureBinding[] = []
    const textureEntries = options.textures ? Object.entries(options.textures) : []
    let bindingIndex = 1
    for (const [, value] of textureEntries) {
      const binding = this.resolvePostTexture(
        value as PostTexture | null,
        sourceWgsl,
        usesDepthTextureType,
        usesComparison,
        encoder,
      )
      bindings.push({
        binding: bindingIndex,
        samplerBinding: bindingIndex + 1,
        sampleType: binding.sampleType,
        samplerType: binding.samplerType ?? 'filtering',
        view: binding.view,
        sampler: binding.sampler,
      })
      bindingIndex += 2
    }

    const layoutKey = bindings
      .map((b) => `${String(b.sampleType)}/${b.samplerType}`)
      .join(',')
    const pipelineKey = [
      targetFormat,
      hasDepth ? 'd' : '-',
      options.blend === true ? 'b' : '-',
      options.depthTest === true ? 't' : '-',
      options.depthWrite === true ? 'w' : '-',
      layoutKey,
    ].join('|')

    let pipelineEntry = entry.pipelines.get(pipelineKey)
    if (!pipelineEntry) {
      const groupLayout = this.device.createBindGroupLayout({
        entries: [
          {
            binding: 0,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: 'uniform' },
          },
          ...bindings.flatMap((binding) => [
            {
              binding: binding.binding,
              visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX,
              texture: { sampleType: binding.sampleType, viewDimension: '2d' as const },
            },
            {
              binding: binding.samplerBinding,
              visibility: GPUShaderStage.FRAGMENT | GPUShaderStage.VERTEX,
              sampler: {
                type: binding.samplerType === 'comparison'
                  ? ('comparison' as const)
                  : binding.samplerType,
              },
            },
          ]),
        ],
      })
      const pipelineLayout = this.device.createPipelineLayout({ bindGroupLayouts: [groupLayout] })
      const depthTest = options.depthTest === true
      const depthWrite = options.depthWrite === true
      const blend = options.blend === true
        ? {
            color: {
              operation: 'add' as const,
              srcFactor: 'src-alpha' as const,
              dstFactor: 'one-minus-src-alpha' as const,
            },
            alpha: {
              operation: 'add' as const,
              srcFactor: 'src-alpha' as const,
              dstFactor: 'one-minus-src-alpha' as const,
            },
          }
        : undefined
      const pipeline = this.device.createRenderPipeline({
        label: options.name,
        layout: pipelineLayout,
        vertex: { module: entry.module, entryPoint: 'vs' },
        fragment: {
          module: entry.module,
          entryPoint: 'fs',
          targets: [{ format: targetFormat, blend }],
        },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: hasDepth
          ? {
              format: 'depth32float',
              depthWriteEnabled: depthTest && depthWrite,
              depthCompare: depthTest ? 'less-equal' : 'always',
            }
          : undefined,
      })
      pipelineEntry = { pipeline, layout: groupLayout }
      entry.pipelines.set(pipelineKey, pipelineEntry)
    }

    // Uniform data.
    const layout = entry.layout
    const uniformSize = Math.max(16, layout.size)
    const data = createUniformData(uniformSize)
    const uniforms = options.uniforms
    const normalizedUniforms = new Map<string, number | readonly number[] | Float32Array | Mat4x4f>()
    if (uniforms) {
      for (const key of Object.keys(uniforms)) normalizedUniforms.set(normalizeUniformName(key), uniforms[key])
    }
    for (const field of layout.fields) {
      if (field.name === 'u_time') {
        writeTimeField(data, field, this.frame)
        continue
      }
      const direct = uniforms?.[field.name]
      const value = direct !== undefined
        ? direct
        : normalizedUniforms.get(normalizeUniformName(field.name))
      if (value === undefined) continue
      writeUniformField(data, field, value)
    }

    const uniformOffset = alignUp(this.uniformCursor, 256)
    const arenaSize = uniformOffset + uniformSize
    this.ensureUniformArena(arenaSize)
    this.uniformCursor = arenaSize
    this.device.queue.writeBuffer(
      this.uniformArena!,
      uniformOffset,
      data.buffer as unknown as GPUAllowSharedBufferSource,
    )

    const bindGroup = this.device.createBindGroup({
      layout: pipelineEntry.layout,
      entries: [
        {
          binding: 0,
          resource: { buffer: this.uniformArena!, offset: uniformOffset, size: uniformSize },
        },
        ...bindings.flatMap((binding) => [
          { binding: binding.binding, resource: binding.view },
          { binding: binding.samplerBinding, resource: binding.sampler },
        ]),
      ],
    })

    const clear = options.clear === true
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: targetView,
          loadOp: clear ? 'clear' : 'load',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
        },
      ],
      depthStencilAttachment:
        hasDepth && depthView
          ? {
              view: depthView,
              depthClearValue: 1,
              depthLoadOp: clear && options.depthTest === true ? 'clear' : 'load',
              depthStoreOp: 'store',
            }
          : undefined,
    })
    pass.setPipeline(pipelineEntry.pipeline)
    pass.setBindGroup(0, bindGroup)
    pass.draw(3)
    pass.end()
    void width
    void height
  }

  private resolvePostTexture(
    value: PostTexture | null,
    sourceWgsl: string,
    usesDepthType: boolean,
    usesComparison: boolean,
    encoder: GPUCommandEncoder,
  ): {
    sampleType: GPUTextureSampleType
    samplerType: GPUSamplerBindingType | 'comparison'
    view: GPUTextureView
    sampler: GPUSampler
  } {
    if (value === null || value === undefined) {
      const meta = this.dummyMeta
      return {
        sampleType: 'float',
        samplerType: 'filtering',
        view: this.dummyView,
        sampler: this.samplerFor(meta),
      }
    }
    const source = resolveGpuHandle(value)
    if (!source) {
      // Fall back to the opaque dummy rather than failing the whole frame.
      return {
        sampleType: 'float',
        samplerType: 'filtering',
        view: this.dummyView,
        sampler: this.samplerFor(this.dummyMeta),
      }
    }
    const meta = source.getMeta()
    if (meta.isDepth) {
      if (usesDepthType) {
        const samplerType: GPUSamplerBindingType | 'comparison' = usesComparison ? 'comparison' : 'non-filtering'
        const sampler = usesComparison
          ? this.comparisonSampler()
          : this.samplerFor(metaForFormat('depth32float', { filterable: false, isDepth: true }))
        return {
          sampleType: 'depth',
          samplerType,
          view: source.getView(),
          sampler,
        }
      }
      // Shader declared `texture_2d<f32>`: produce an r32float colour copy of
      // the depth attachment once per frame.
      const copy = this.ensureDepthCopy(source, encoder)
      const copyMeta = metaForFormat('r32float', {
        filterable: false,
        width: copy.width,
        height: copy.height,
        view: copy.view,
      })
      return {
        sampleType: 'unfilterable-float',
        samplerType: 'non-filtering',
        view: copy.view,
        sampler: this.samplerFor(copyMeta),
      }
    }
    void sourceWgsl
    const sampleType: GPUTextureSampleType = meta.filterable ? 'float' : 'unfilterable-float'
    const samplerType: GPUSamplerBindingType = meta.filterable ? 'filtering' : 'non-filtering'
    return {
      sampleType,
      samplerType,
      view: source.getView(),
      sampler: this.samplerFor(meta),
    }
  }

  private ensureDepthCopy(source: GpuTextureSource, encoder: GPUCommandEncoder): DepthCopyEntry {
    const meta = source.getMeta()
    const width = meta.width ?? 1
    const height = meta.height ?? 1
    let entry = this.depthCopies.get(source)
    if (!entry || entry.width !== width || entry.height !== height) {
      entry?.texture.destroy()
      const texture = this.device.createTexture({
        size: { width: Math.max(1, width), height: Math.max(1, height) },
        format: 'r32float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      })
      entry = {
        texture,
        view: texture.createView(),
        width: Math.max(1, width),
        height: Math.max(1, height),
        frameStamp: -1,
        sourceTexture: null,
        bindGroup: null,
      }
      this.depthCopies.set(source, entry)
    }
    if (entry.frameStamp !== this.frameStamp || entry.sourceTexture !== source.getTexture()) {
      if (!this.depthCopyModule) {
        this.depthCopyModule = this.device.createShaderModule({ code: DEPTH_COPY_SHADER, label: 'depth-copy' })
      }
      let pip = this.depthCopyPipelines.get('r32float')
      if (!pip) {
        const layout = this.device.createBindGroupLayout({
          entries: [
            {
              binding: 0,
              visibility: GPUShaderStage.FRAGMENT,
              texture: { sampleType: 'depth', viewDimension: '2d' },
            },
          ],
        })
        const pipeline = this.device.createRenderPipeline({
          layout: this.device.createPipelineLayout({ bindGroupLayouts: [layout] }),
          vertex: { module: this.depthCopyModule, entryPoint: 'vs' },
          fragment: {
            module: this.depthCopyModule,
            entryPoint: 'fs',
            targets: [{ format: 'r32float' }],
          },
          primitive: { topology: 'triangle-list', cullMode: 'none' },
        })
        pip = { pipeline, layout }
        this.depthCopyPipelines.set('r32float', pip)
      }
      if (!entry.bindGroup || entry.sourceTexture !== source.getTexture()) {
        entry.bindGroup = this.device.createBindGroup({
          layout: pip.layout,
          entries: [{ binding: 0, resource: source.getView() }],
        })
        entry.sourceTexture = source.getTexture()
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: entry.view,
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
          },
        ],
      })
      pass.setPipeline(pip.pipeline)
      pass.setBindGroup(0, entry.bindGroup)
      pass.draw(3)
      pass.end()
      entry.frameStamp = this.frameStamp
    }
    return entry
  }

  private samplerFor(meta: GpuTextureMeta): GPUSampler {
    const key = `${meta.wrapS}|${meta.wrapT}|${meta.filterable ? meta.minFilter : 'n'}|${meta.filterable ? meta.magFilter : 'n'}|${meta.filterable ? meta.mipmapFilter : 'n'}`
    let sampler = this.samplerCache.get(key)
    if (!sampler) {
      sampler = this.host.samplerFor(meta)
      this.samplerCache.set(key, sampler)
    }
    return sampler
  }

  private comparisonSamplerCache: GPUSampler | null = null
  private comparisonSampler(): GPUSampler {
    if (!this.comparisonSamplerCache) {
      this.comparisonSamplerCache = this.device.createSampler({
        compare: 'less-equal',
        magFilter: 'nearest',
        minFilter: 'nearest',
      })
    }
    return this.comparisonSamplerCache
  }

  /**
   * Read one RGBA pixel from a target.
   *
   * WebGPU requires an asynchronous copy: this schedules the copy into the
   * current frame and resolves it after submit. The return value is the LAST
   * resolved pixel — one frame behind — or `null` before the first resolve.
   */
  readPixel(target: PostTarget, x = 0, y = 0): [number, number, number, number] | null {
    const cached = this.resolvedPixels.get(target) ?? null
    if (!(target instanceof GpuPostTarget) || this.pendingReads.has(target)) {
      return cached
    }
    const px = Math.max(0, Math.min(target.width - 1, x | 0))
    const py = Math.max(0, Math.min(target.height - 1, y | 0))
    const format = target.gpuFormat
    const bytesPerRow = 256
    const buffer = this.device.createBuffer({
      size: bytesPerRow,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    })
    const recordCopy = (encoder: GPUCommandEncoder): void => {
      encoder.copyTextureToBuffer(
        { texture: target.gpuTexture, mipLevel: 0, origin: { x: px, y: py, z: 0 } },
        { buffer, bytesPerRow, rowsPerImage: 1 },
        { width: 1, height: 1, depthOrArrayLayers: 1 },
      )
    }
    this.pendingReads.set(target, { buffer, format })
    if (this.encoder) {
      // Copy in the frame's own command buffer and resolve after submit.
      recordCopy(this.encoder)
      this.pendingReadList.push({ target, buffer, format })
    } else {
      // Called between frames (e.g. UI diagnostics): submit a small copy now.
      const encoder = this.device.createCommandEncoder({})
      recordCopy(encoder)
      this.device.queue.submit([encoder.finish()])
      this.mapRead(target, buffer, format)
    }
    void bytesPerPixel(format)
    return cached
  }

  private ensureUniformArena(size: number): void {
    if (this.uniformArena && this.uniformArenaBytes >= size) return
    if (this.uniformArena) this.oldUniformBuffers.push(this.uniformArena)
    const capacity = Math.max(4096, Math.ceil(size * 1.5))
    this.uniformArena = this.device.createBuffer({
      size: capacity,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    this.uniformArenaBytes = capacity
  }

  /** Draw the scene target straight to the canvas (fallback on pipeline error). */
  copySceneToCanvas(): void {
    if (!this.encoder) return
    if (!this.copyModule) {
      this.copyModule = this.device.createShaderModule({ code: COPY_SHADER, label: 'post-copy' })
    }
    if (!this.copyPipeline) {
      this.copyLayout = this.device.createBindGroupLayout({
        entries: [
          {
            binding: 0,
            visibility: GPUShaderStage.FRAGMENT,
            buffer: { type: 'uniform' },
          },
          {
            binding: 1,
            visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: 'float', viewDimension: '2d' },
          },
          {
            binding: 2,
            visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: 'filtering' },
          },
        ],
      })
      this.copyPipeline = this.device.createRenderPipeline({
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.copyLayout] }),
        vertex: { module: this.copyModule, entryPoint: 'vs' },
        fragment: {
          module: this.copyModule,
          entryPoint: 'fs',
          targets: [{ format: this.host.canvasFormat() }],
        },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
      })
    }
    const uniformBuffer = this.device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    this.oldUniformBuffers.push(uniformBuffer)
    const bindGroup = this.device.createBindGroup({
      layout: this.copyLayout!,
      entries: [
        { binding: 0, resource: { buffer: uniformBuffer } },
        { binding: 1, resource: this.sceneColor.sampleView },
        { binding: 2, resource: this.samplerFor(this.sceneColor.getSampleMeta()) },
      ],
    })
    const pass = this.encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.host.canvasView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
        },
      ],
    })
    pass.setPipeline(this.copyPipeline)
    pass.setBindGroup(0, bindGroup)
    pass.draw(3)
    pass.end()
  }

  dispose(): void {
    for (const { buffer } of this.pendingReadList) buffer.destroy()
    this.pendingReadList.length = 0
    for (const buffer of this.oldUniformBuffers) buffer.destroy()
    this.oldUniformBuffers.length = 0
    this.uniformArena?.destroy()
    this.uniformArena = null
    this.dummyTexture.destroy()
    for (const entry of this.targets) entry.dispose()
    this.targets.clear()
    this.modules.clear()
  }
}

function decodePixel(bytes: Uint8Array, format: GPUTextureFormat): [number, number, number, number] {
  switch (format) {
    case 'rgba8unorm':
    case 'rgba8unorm-srgb':
      return [bytes[0] / 255, bytes[1] / 255, bytes[2] / 255, bytes[3] / 255]
    case 'r8unorm':
      return [bytes[0] / 255, 0, 0, 1]
    case 'rgba16float': {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      return [
        halfToFloat(view.getUint16(0, true)),
        halfToFloat(view.getUint16(2, true)),
        halfToFloat(view.getUint16(4, true)),
        halfToFloat(view.getUint16(6, true)),
      ]
    }
    case 'r16float': {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      return [halfToFloat(view.getUint16(0, true)), 0, 0, 1]
    }
    default:
      return [0, 0, 0, 0]
  }
}

function injectWgslDefines(source: string, defines?: Record<string, string | number>): string {
  if (!defines) return source
  const entries = Object.entries(defines)
  if (entries.length === 0) return source
  const prefix = entries.map(([key, value]) => `const ${key} = ${value};`).join('\n')
  return `${prefix}\n${source}`
}

function definesKey(defines?: Record<string, string | number>): string {
  if (!defines) return ''
  const keys = Object.keys(defines)
  if (keys.length === 0) return ''
  keys.sort()
  return keys.map((key) => `${key}=${defines[key]}`).join(';')
}

/** For backwards compatibility with the GL file's private helper name. */
export function createSamplerForMetaFallback(device: GPUDevice, meta: GpuTextureMeta): GPUSampler {
  return createSamplerFromMeta(device, meta)
}

export class GpuPostRuntime {
  readonly sceneColor: GpuPostTarget
  readonly context: GpuPostContext
  readonly pipeline: PostPipeline
  startTime = 0
  lastTime = 0

  constructor(device: GPUDevice, host: GpuPostHost, option: PostOption, mipmaps: MipmapHost) {
    this.sceneColor = new GpuPostTarget(
      device,
      {
        width: Math.max(1, host.canvasWidth()),
        height: Math.max(1, host.canvasHeight()),
        format: 'rgba16f',
        filter: 'linear',
        depth: true,
      },
      mipmaps,
    )
    this.context = new GpuPostContext(device, host, this.sceneColor, mipmaps)
    this.pipeline = typeof option === 'function' ? option(this.context) : option
  }

  ensureSize(width: number, height: number): void {
    if (this.sceneColor.width === width && this.sceneColor.height === height) return
    this.sceneColor.resize(width, height)
    this.pipeline.resize?.(width, height)
  }

  render(encoder: GPUCommandEncoder, frame: PostFrameInfo): void {
    this.context.beginFrame(encoder, frame)
    try {
      this.pipeline.render(this.context, frame)
    } finally {
      this.context.endFrame()
    }
  }

  afterSubmit(): void {
    this.context.afterSubmit()
  }

  dispose(): void {
    this.pipeline.dispose?.()
    this.context.dispose()
  }
}
