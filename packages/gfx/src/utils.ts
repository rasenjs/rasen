/**
 * Utility functions
 */

import type { Ref, MaybeRef, Color } from './types'
import type { GlContext } from './node'
import { getReactiveRuntime } from '@rasenjs/core'

/**
 * Unwrap a potentially reactive value.
 *
 * Deep unwrap: the JSX compiler emits attribute getters (`() => expr`) and
 * `expr` may ITSELF be a ref/computed (e.g. `position={player.eye}`), so a
 * single toValue pass is not enough — keep unwrapping refs and getters
 * until a plain value settles.
 */
export function unref<T>(value: MaybeRef<T>): T {
  let v: unknown = value
  const rt = getReactiveRuntime()
  for (let depth = 0; depth < 5; depth++) {
    if (v !== null && typeof v === 'object' && rt.isRef(v)) {
      v = rt.unref(v as Ref<unknown>)
    } else if (typeof v === 'function') {
      v = (v as () => unknown)()
    } else {
      break
    }
  }
  return v as T
}

/**
 * Is this prop value reactive — a ref, or a getter the compiler emitted for a
 * JSX attribute?
 *
 * The compiler hands every non-literal attribute over as a getter, so a
 * component that wants to know whether it can cache its work asks this. A
 * component whose props are ALL plain values renders identically every frame,
 * which is what the renderer's static-content path needs to know.
 */
export function isReactiveValue(value: unknown): boolean {
  if (typeof value === 'function') return true
  if (value === null || typeof value !== 'object') return false
  return getReactiveRuntime().isRef(value)
}

/**
 * sRGB → linear for one 0..1 channel.
 *
 * The batch renderer's default output transfer is ACES + a 1/1.15 gamma lift,
 * which is tuned for sRGB-ish input values. A host that asks for
 * `colorSpace: 'srgb'` gets the standard sRGB curve on output instead, and
 * must therefore hand the renderer LINEAR colours — this is the conversion.
 */
export function srgbToLinearChannel(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** sRGB hex (`0xrrggbb`) → linear `[r, g, b]` in 0..1. */
export function srgbToLinear(hex: number): [number, number, number] {
  return [
    srgbToLinearChannel(((hex >> 16) & 255) / 255),
    srgbToLinearChannel(((hex >> 8) & 255) / 255),
    srgbToLinearChannel((hex & 255) / 255),
  ]
}

// Color cache for frequently used colors
const colorCache = new Map<string, Color>()

/**
 * Parse CSS color to RGBA (0-1 range for GPU)
 * Uses cache to avoid repeated parsing of same colors
 * Returns a copy to avoid mutation of cached object
 */
export function parseColor(colorStr: string): Color {
  // Check cache first
  const cached = colorCache.get(colorStr)
  if (cached) {
    // Return a copy to avoid mutating cached color
    return { r: cached.r, g: cached.g, b: cached.b, a: cached.a }
  }
  
  let color: Color
  
  // Simple color parsing - extend as needed
  if (colorStr.startsWith('#')) {
    const hex = colorStr.slice(1)
    const r = parseInt(hex.slice(0, 2), 16) / 255
    const g = parseInt(hex.slice(2, 4), 16) / 255
    const b = parseInt(hex.slice(4, 6), 16) / 255
    const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1
    color = { r, g, b, a }
  } else if (colorStr.startsWith('rgba')) {
    // Parse rgba(r, g, b, a) format
    const match = colorStr.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)/)
    if (match) {
      const r = parseInt(match[1], 10) / 255
      const g = parseInt(match[2], 10) / 255
      const b = parseInt(match[3], 10) / 255
      const a = match[4] !== undefined ? parseFloat(match[4]) : 1
      color = { r, g, b, a }
    } else {
      color = { r: 1, g: 1, b: 1, a: 1 }
    }
  } else if (colorStr.startsWith('rgb')) {
    // Parse rgb(r, g, b) format
    const match = colorStr.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/)
    if (match) {
      const r = parseInt(match[1], 10) / 255
      const g = parseInt(match[2], 10) / 255
      const b = parseInt(match[3], 10) / 255
      color = { r, g, b, a: 1 }
    } else {
      color = { r: 1, g: 1, b: 1, a: 1 }
    }
  } else {
    // Default to white
    color = { r: 1, g: 1, b: 1, a: 1 }
  }
  
  // Cache for future use (limit cache size to prevent memory leak)
  if (colorCache.size < 100) {
    colorCache.set(colorStr, color)
  }
  
  return color
}

/**
 * Create identity matrix
 */
export function createIdentityMatrix(): number[] {
  return [
    1, 0, 0,
    0, 1, 0,
    0, 0, 1
  ]
}

// Reusable translation matrix to reduce allocations
const reusableMatrix = new Float32Array(9)

/**
 * Create translation matrix
 * Returns a reusable Float32Array - DO NOT store reference, values will change
 */
export function createTranslationMatrix(x: number, y: number): Float32Array {
  reusableMatrix[0] = 1
  reusableMatrix[1] = 0
  reusableMatrix[2] = 0
  reusableMatrix[3] = 0
  reusableMatrix[4] = 1
  reusableMatrix[5] = 0
  reusableMatrix[6] = x
  reusableMatrix[7] = y
  reusableMatrix[8] = 1
  return reusableMatrix
}

/**
 * Create scale matrix
 */
export function createScaleMatrix(sx: number, sy: number): number[] {
  return [
    sx, 0, 0,
    0, sy, 0,
    0, 0, 1
  ]
}

/**
 * Create rotation matrix
 */
export function createRotationMatrix(angle: number): number[] {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return [
    c, s, 0,
    -s, c, 0,
    0, 0, 1
  ]
}

/**
 * Multiply two 3x3 matrices (column-major)
 */
export function multiplyMatrices(a: number[], b: number[]): number[] {
  const result = new Array(9)
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      result[i * 3 + j] = 
        a[i * 3 + 0] * b[0 * 3 + j] +
        a[i * 3 + 1] * b[1 * 3 + j] +
        a[i * 3 + 2] * b[2 * 3 + j]
    }
  }
  return result
}

/**
 * Create orthographic projection matrix for 2D
 */
export function createOrthoMatrix(
  width: number,
  height: number
): number[] {
  // Map [0, width] x [0, height] to [-1, 1] x [-1, 1] (WebGL clip space)
  return [
    2 / width, 0, 0,
    0, -2 / height, 0,
    -1, 1, 1
  ]
}

// Texture cache keyed by (gl context → source image). A WebGLTexture belongs
// to exactly one context, so the cache must be scoped per context — otherwise
// a page reload (new context) reusing a cached texture fails to bind.
const textureCache = new WeakMap<
  GlContext,
  Map<BitmapSource, Map<string, WebGLTexture>>
>()

/**
 * 位图纹理源 —— 本包自有的最小造型（不复用 DOM 的 TexImageSource）。
 *
 * 只定义与纹理上传真正相关的成员：texImage2D 接受的位图源
 * （HTMLImageElement / HTMLCanvasElement / ImageBitmap / OffscreenCanvas …）
 * 天然满足该结构，DOM 宿主无需适配即可传入；非 DOM 宿主提供等价物。
 * 刻意不声明 width/height 等无关成员——造型只定义自己用到的部分，
 * 避免把 DOM 类型面拖进本包。
 *
 * 实现：texImage2D 的位图源都是平台对象，精确形状因宿主而异；类型层
 * 只要求「是对象」，上传时经 `as TexImageSource` 交给 GL 校验。该 cast
 * 是本包与 DOM lib.dom 类型面的唯一接触点，且被隔离在此处。
 */
export type BitmapSource = object

/**
 * Compressed GPU texture source — the capability seam for ASTC / ETC2 /
 * S3TC-style blocks. The bytes are ALREADY in the GPU's compressed block
 * format: no CPU decode happens, and VRAM usage is the compressed size
 * (typically 1/4 to 1/8 of RGBA8). Identified structurally (like
 * RawPixelSource) via the `compressed: true` marker so any host can build
 * one without importing a class.
 *
 * `glFormat` is the WebGL compressed-format enum for the FIRST mip level's
 * internalformat (e.g. the COMPRESSED_RGBA_ASTC_4x4_KHR constant). `levels`
 * carries one entry per mip, smallest first is NOT required — index 0 is the
 * full-resolution level, matching texImage2D conventions.
 */
export interface CompressedTextureSource {
  readonly compressed: true
  readonly width: number
  readonly height: number
  /** WebGL compressed internal-format enum for level 0. */
  readonly glFormat: number
  /** WebGPU GPUTextureFormat string for level 0 (e.g. 'astc-4x4-unorm').
   *  Optional: WebGPU uploads without it throw at creation time. */
  readonly gpuFormat?: string
  /** Block footprint in bytes per 4x4-ish block (informational). */
  readonly levels: ReadonlyArray<{ readonly data: Uint8Array }>
}

/**
 * Straight (non-premultiplied) RGBA8 pixels — `ImageData`'s layout. Uploaded
 * DIRECTLY, with no canvas round-trip: a canvas stores premultiplied colour,
 * and the un-premultiply on read destroys data channels (a normal map's RGB
 * quantizes to per-texel noise wherever alpha is small; the alpha survives,
 * which is exactly the observed failure).
 */
export interface RawPixelSource {
  readonly width: number
  readonly height: number
  readonly bytes: Uint8Array
}

/** Structural test for {@link RawPixelSource}. */
export function isRawPixelSource(source: unknown): source is RawPixelSource {
  if (!source || typeof source !== 'object') return false
  const s = source as Partial<RawPixelSource>
  if (typeof s.width !== 'number' || typeof s.height !== 'number') return false
  const bytes = s.bytes as Uint8Array | undefined
  return !!bytes && typeof bytes === 'object' &&
    typeof (bytes as Uint8Array).byteLength === 'number'
}

/** Structural test for {@link CompressedTextureSource}. */
export function isCompressedTextureSource(source: unknown): source is CompressedTextureSource {
  if (!source || typeof source !== 'object') return false
  const s = source as Partial<CompressedTextureSource>
  return s.compressed === true &&
    typeof s.width === 'number' && typeof s.height === 'number' &&
    typeof s.glFormat === 'number' &&
    Array.isArray(s.levels) && s.levels.length > 0 &&
    s.levels.every((l) => l && typeof l.data === 'object' &&
      typeof (l.data as Uint8Array).byteLength === 'number')
}

/**
 * Texture sampling options (overrides the pixelated sprite defaults).
 */
export interface TextureOptions {
  /** Wrap mode for S (U) axis. Defaults to CLAMP_TO_EDGE. */
  wrapS?: number
  /** Wrap mode for T (V) axis. Defaults to CLAMP_TO_EDGE. */
  wrapT?: number
  /** Minification filter. Defaults to NEAREST. */
  minFilter?: number
  /** Magnification filter. Defaults to NEAREST. */
  magFilter?: number
  /**
   * Decode the bitmap from sRGB to linear when sampling (WebGL2 uploads it as
   * `SRGB8_ALPHA8`). Use for colour textures in a `colorSpace: 'srgb'` scene —
   * the renderer then writes the sRGB curve back out, so the texture round-trips
   * instead of being brightened twice.
   */
  srgb?: boolean
}

/**
 * Upload a bitmap source as a WebGLTexture (cached per gl context, pixelated
 * filtering for crisp sprite look, clamp-to-edge wrapping).
 *
 * Pass options for a smooth/repeat texture (e.g. skybox panoramas should use
 * LINEAR filtering + REPEAT wrapping so the equirectangular seam is seamless).
 */
export function createTexture(
  gl: GlContext,
  source: BitmapSource,
  options?: TextureOptions
): WebGLTexture {
  let perContext = textureCache.get(gl)
  if (!perContext) {
    perContext = new Map()
    textureCache.set(gl, perContext)
  }
  // Cache key = source (by reference) + sampling options, so a source can be
  // sampled differently (sprite vs skybox) without collisions.
  const optionKey = options
    ? `${options.wrapS ?? 'c'}|${options.wrapT ?? 'c'}|${options.minFilter ?? 'n'}|${options.magFilter ?? 'n'}|${options.srgb ? 's' : 'l'}`
    : 'default'
  let byOptions = perContext.get(source)
  if (!byOptions) {
    byOptions = new Map<string, WebGLTexture>()
    perContext.set(source, byOptions)
  }
  const cached = byOptions.get(optionKey)
  if (cached) return cached

  const texture = gl.createTexture()
  if (!texture) throw new Error('Failed to create WebGL texture')

  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  // WebGL2 can decode sRGB in hardware; WebGL1 (frozen) keeps the linear upload.
  const srgbFormat = (gl as Partial<WebGL2RenderingContext>).SRGB8_ALPHA8
  const internalFormat = options?.srgb && srgbFormat ? srgbFormat : gl.RGBA
  if (isRawPixelSource(source)) {
    // Straight RGBA8 pixels, no premultiply round-trip (see RawPixelSource).
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, source.width, source.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.bytes)
  } else if (isCompressedTextureSource(source)) {
    // Compressed blocks go straight to the GPU — no CPU decode, VRAM is the
    // compressed size. Each mip level uploads at its own (halved) extent.
    const gl2 = gl as { compressedTexImage2D?: (...a: unknown[]) => void }
    if (!gl2.compressedTexImage2D) throw new Error('compressedTexImage2D unavailable in this GL context')
    for (let level = 0; level < source.levels.length; level++) {
      const lw = Math.max(1, source.width >> level)
      const lh = Math.max(1, source.height >> level)
      gl2.compressedTexImage2D(gl.TEXTURE_2D, level, source.glFormat, lw, lh, 0, source.levels[level].data)
    }
  } else {
    // The single DOM-lib touchpoint: BitmapSource is structurally a
    // texImage2D-acceptable bitmap; the GL call validates at runtime.
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource)
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, options?.wrapS ?? gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, options?.wrapT ?? gl.CLAMP_TO_EDGE)
  const minFilter = options?.minFilter ?? gl.NEAREST
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, options?.magFilter ?? gl.NEAREST)
  // A mipmap min filter requires a complete mip chain — without generateMipmap
  // the texture is INCOMPLETE and WebGL samples it as opaque black.
  const wantsMips =
    minFilter === gl.LINEAR_MIPMAP_LINEAR ||
    minFilter === gl.LINEAR_MIPMAP_NEAREST ||
    minFilter === gl.NEAREST_MIPMAP_LINEAR ||
    minFilter === gl.NEAREST_MIPMAP_NEAREST
  if (wantsMips && (source instanceof HTMLImageElement || source instanceof ImageBitmap || source instanceof HTMLCanvasElement)) {
    // POT guarantee check happens implicitly: generateMipmap throws/errs on NPOT.
    gl.generateMipmap(gl.TEXTURE_2D)
    // Anisotropic filtering keeps minified textures sharp (fixes both the
    // aliasing of plain LINEAR and the mushy look of trilinear-only mips).
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
    if (aniso) {
      const max = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number
      gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, max))
    }
  }
  gl.bindTexture(gl.TEXTURE_2D, null)

  byOptions.set(optionKey, texture)
  return texture
}

