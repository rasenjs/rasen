/**
 * Shared WebGPU texture metadata and handle resolution.
 *
 * A `GPUTexture` carries its format but not how it should be sampled — WebGL
 * keeps that in texture parameters. Materials and post passes need wrapping
 * and filtering per bound texture, so every texture the renderer creates is
 * tagged with a {@link GpuTextureMeta} here. Opaque cross-backend handles
 * (post targets, the shadow map) also resolve through this registry instead of
 * being cast to `GPUTexture` at every call site.
 */

import type { TextureOptions } from '../../utils'

/** WebGL enum values accepted by `TextureOptions` (no GL context required). */
const GL_NEAREST = 0x2600
const GL_LINEAR = 0x2601
const GL_NEAREST_MIPMAP_NEAREST = 0x2700
const GL_LINEAR_MIPMAP_NEAREST = 0x2701
const GL_NEAREST_MIPMAP_LINEAR = 0x2702
const GL_LINEAR_MIPMAP_LINEAR = 0x2703
const GL_REPEAT = 0x2901
const GL_MIRRORED_REPEAT = 0x8370

export interface GpuTextureMeta {
  format: GPUTextureFormat
  /** True when the format permits linear filtering (`filterable` layout). */
  filterable: boolean
  /** Depth-format texture (needs `texture_depth_2d` bindings). */
  isDepth: boolean
  wrapS: GPUAddressMode
  wrapT: GPUAddressMode
  minFilter: GPUFilterMode
  magFilter: GPUFilterMode
  mipmapFilter: GPUMipmapFilterMode
  mipmapped: boolean
  /** Extent of the texture (known for renderer-created textures/targets). */
  width?: number
  height?: number
  /** Sampling view covering every mip level. Cached for allocation-free binds. */
  view: GPUTextureView | null
}

export interface GpuTextureSource {
  /** The live texture (targets replace it on resize). */
  getTexture(): GPUTexture
  /** The sampling view (all mips). */
  getView(): GPUTextureView
  getMeta(): GpuTextureMeta
}

const sources = new WeakMap<object, GpuTextureSource>()

export function registerGpuHandle(handle: object, source: GpuTextureSource): void {
  sources.set(handle, source)
}

export function unregisterGpuHandle(handle: object): void {
  sources.delete(handle)
}

export function resolveGpuHandle(value: unknown): GpuTextureSource | null {
  if (!value || typeof value !== 'object') return null
  const known = sources.get(value)
  if (known) return known
  // A raw GPUTexture that did not come through this renderer (e.g. a host's
  // own texture). Fall back to its format; everything else takes safe defaults.
  const maybe = value as Partial<GPUTexture> & { desc?: { format?: string } }
  if (typeof maybe.createView === 'function') {
    const format = (maybe.format ?? maybe.desc?.format ?? 'rgba8unorm') as GPUTextureFormat
    const meta = metaForFormat(format)
    const fallback: GpuTextureSource = {
      getTexture: () => value as GPUTexture,
      getView: () => {
        if (!meta.view) meta.view = (value as GPUTexture).createView()
        return meta.view
      },
      getMeta: () => meta,
    }
    sources.set(value, fallback)
    return fallback
  }
  return null
}

/** True for formats whose sample type is `filterable-float`. */
export function isFilterableFormat(format: GPUTextureFormat): boolean {
  switch (format) {
    case 'rgba8unorm':
    case 'rgba8unorm-srgb':
    case 'bgra8unorm':
    case 'bgra8unorm-srgb':
    case 'rgba16float':
    case 'r16float':
    case 'rg16float':
    case 'r8unorm':
    case 'rg8unorm':
    case 'rgba32float':
      // rgba32float needs the float32-filterable feature; treat as unfilterable
      // unless that feature is enabled — callers that need it pass meta directly.
      return format !== 'rgba32float'
    default:
      return false
  }
}

export function isDepthFormat(format: GPUTextureFormat): boolean {
  return format.startsWith('depth-') || format.startsWith('stencil8')
}

/** Default sampling metadata for a format (nearest, clamp). */
export function metaForFormat(
  format: GPUTextureFormat,
  options: Partial<GpuTextureMeta> = {},
): GpuTextureMeta {
  const filterable = isFilterableFormat(format)
  return {
    format,
    filterable,
    isDepth: isDepthFormat(format),
    wrapS: 'clamp-to-edge',
    wrapT: 'clamp-to-edge',
    minFilter: 'nearest',
    magFilter: 'nearest',
    mipmapFilter: 'nearest',
    mipmapped: false,
    view: null,
    ...options,
  }
}

function addressMode(enumValue: number | undefined): GPUAddressMode {
  if (enumValue === GL_REPEAT) return 'repeat'
  if (enumValue === GL_MIRRORED_REPEAT) return 'mirror-repeat'
  return 'clamp-to-edge'
}

function minFilterOf(enumValue: number | undefined): {
  minFilter: GPUFilterMode
  mipmapFilter: GPUMipmapFilterMode
  mipmapped: boolean
} {
  switch (enumValue) {
    case GL_LINEAR:
      return { minFilter: 'linear', mipmapFilter: 'nearest', mipmapped: false }
    case GL_NEAREST_MIPMAP_NEAREST:
      return { minFilter: 'nearest', mipmapFilter: 'nearest', mipmapped: true }
    case GL_LINEAR_MIPMAP_NEAREST:
      return { minFilter: 'linear', mipmapFilter: 'nearest', mipmapped: true }
    case GL_NEAREST_MIPMAP_LINEAR:
      return { minFilter: 'nearest', mipmapFilter: 'linear', mipmapped: true }
    case GL_LINEAR_MIPMAP_LINEAR:
      return { minFilter: 'linear', mipmapFilter: 'linear', mipmapped: true }
    case GL_NEAREST:
    default:
      return { minFilter: 'nearest', mipmapFilter: 'nearest', mipmapped: false }
  }
}

/** Build metadata from the engine's GL-style `TextureOptions`. */
export function metaFromOptions(
  format: GPUTextureFormat,
  options?: TextureOptions,
): GpuTextureMeta {
  const { minFilter, mipmapFilter, mipmapped } = minFilterOf(options?.minFilter)
  return metaForFormat(format, {
    filterable: isFilterableFormat(format),
    wrapS: addressMode(options?.wrapS),
    wrapT: addressMode(options?.wrapT),
    minFilter,
    magFilter: options?.magFilter === GL_LINEAR ? 'linear' : 'nearest',
    mipmapFilter,
    mipmapped,
  })
}

export function isMipmapFilter(enumValue: number | undefined): boolean {
  return (
    enumValue === GL_NEAREST_MIPMAP_NEAREST ||
    enumValue === GL_LINEAR_MIPMAP_NEAREST ||
    enumValue === GL_NEAREST_MIPMAP_LINEAR ||
    enumValue === GL_LINEAR_MIPMAP_LINEAR
  )
}

/** Stable cache key for a sampler built from `meta`. */
export function samplerKey(meta: GpuTextureMeta): string {
  const min = meta.filterable ? meta.minFilter : 'nearest'
  const mag = meta.filterable ? meta.magFilter : 'nearest'
  const mip = meta.filterable ? meta.mipmapFilter : 'nearest'
  return `${meta.wrapS}|${meta.wrapT}|${min}|${mag}|${mip}`
}

/** Create a sampler from metadata. An unfilterable texture gets a
 *  non-filtering (all-nearest) sampler as WebGPU requires. */
export function createSamplerFromMeta(device: GPUDevice, meta: GpuTextureMeta): GPUSampler {
  const filtering = meta.filterable
  return device.createSampler({
    addressModeU: meta.wrapS,
    addressModeV: meta.wrapT,
    magFilter: filtering ? meta.magFilter : 'nearest',
    minFilter: filtering ? meta.minFilter : 'nearest',
    mipmapFilter: filtering ? meta.mipmapFilter : 'nearest',
    // Match the GL backend's anisotropic filtering (EXT_texture_filter_anisotropic,
    // 16x). WebGPU only allows anisotropy when every filter is linear.
    maxAnisotropy:
      filtering &&
      meta.minFilter === 'linear' &&
      meta.magFilter === 'linear' &&
      meta.mipmapFilter === 'linear'
        ? 16
        : 1,
  })
}

/** Number of mip levels for a texture extent. */
export function mipLevelCount(width: number, height: number): number {
  return Math.floor(Math.log2(Math.max(1, width, height))) + 1
}
