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

// Color cache for frequently used colors. The cache stores internal records;
// every call returns a fresh Color copy so a caller mutating the result cannot
// poison later parses.
const colorCache = new Map<string, Color>()

const INVALID_COLOR: Readonly<Color> = { r: 1, g: 1, b: 1, a: 1 }

/** Input colour space accepted by {@link parseColor} / {@link linearizeColor}. */
export type InputColorSpace = 'srgb' | 'linear'

/** Options form for {@link parseColor}. */
export interface ParseColorOptions {
  /** Input space of the CSS string; `'srgb'` decodes to linear. */
  inputColorSpace?: InputColorSpace
  /** Shorthand for `{ inputColorSpace: 'srgb' }` (linearise the CSS colour). */
  linear?: boolean
}

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value
}

/** Return a fresh copy of a colour record. */
function copyColor(color: Color): Color {
  return { r: color.r, g: color.g, b: color.b, a: color.a }
}

/** sRGB-encode/linearise all three colour channels of a parsed colour. */
export function linearizeColor(color: Color): Color {
  return {
    r: srgbToLinearChannel(clamp01(color.r)),
    g: srgbToLinearChannel(clamp01(color.g)),
    b: srgbToLinearChannel(clamp01(color.b)),
    a: clamp01(color.a),
  }
}

function parseHexColor(hex: string): Color | null {
  if (hex.length === 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null
  let r: number
  let g: number
  let b: number
  let a = 255
  if (hex.length === 3 || hex.length === 4) {
    r = parseInt(hex[0] + hex[0], 16)
    g = parseInt(hex[1] + hex[1], 16)
    b = parseInt(hex[2] + hex[2], 16)
    if (hex.length === 4) a = parseInt(hex[3] + hex[3], 16)
  } else if (hex.length === 6 || hex.length === 8) {
    r = parseInt(hex.slice(0, 2), 16)
    g = parseInt(hex.slice(2, 4), 16)
    b = parseInt(hex.slice(4, 6), 16)
    if (hex.length === 8) a = parseInt(hex.slice(6, 8), 16)
  } else {
    return null
  }
  return {
    r: clamp01(r / 255),
    g: clamp01(g / 255),
    b: clamp01(b / 255),
    a: clamp01(a / 255),
  }
}

const COLOR_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

function parseColorChannel(token: string): number | null {
  const isPercent = token.endsWith('%')
  const numberToken = isPercent ? token.slice(0, -1) : token
  if (!COLOR_NUMBER_RE.test(numberToken)) return null
  const value = Number(numberToken)
  if (!Number.isFinite(value)) return null
  return isPercent ? value / 100 : value / 255
}

function parseColorAlpha(token: string): number | null {
  const isPercent = token.endsWith('%')
  const numberToken = isPercent ? token.slice(0, -1) : token
  if (!COLOR_NUMBER_RE.test(numberToken)) return null
  const value = Number(numberToken)
  if (!Number.isFinite(value)) return null
  return isPercent ? value / 100 : value
}

function parseRgbFunction(input: string): Color | null {
  const match = /^rgba?\((.*)\)$/i.exec(input)
  if (!match) return null
  const body = match[1].trim()
  if (!body) return null

  let channels: string[]
  let alphaToken: string | undefined
  if (body.includes(',')) {
    const parts = body.split(',').map((part) => part.trim())
    if (parts.length !== 3 && parts.length !== 4) return null
    if (parts.some((part) => part.length === 0 || /\s/.test(part))) return null
    channels = parts.slice(0, 3)
    alphaToken = parts[3]
  } else {
    let channelPart = body
    const slash = body.indexOf('/')
    if (slash >= 0) {
      if (body.indexOf('/', slash + 1) >= 0) return null
      channelPart = body.slice(0, slash).trim()
      alphaToken = body.slice(slash + 1).trim()
      if (alphaToken.length === 0) return null
    }
    channels = channelPart.split(/\s+/)
    if (channels.length !== 3) return null
  }

  const parsed = channels.map(parseColorChannel)
  if (parsed.some((value) => value === null)) return null
  const [r, g, b] = parsed as number[]
  let a = 1
  if (alphaToken !== undefined) {
    const parsedAlpha = parseColorAlpha(alphaToken)
    if (parsedAlpha === null) return null
    a = parsedAlpha
  }
  return {
    r: clamp01(r),
    g: clamp01(g),
    b: clamp01(b),
    a: clamp01(a),
  }
}

/**
 * Parse a CSS colour to RGBA in 0..1 for the GPU.
 *
 * Supports `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, and `rgb()` / `rgba()`
 * (legacy comma syntax and modern whitespace + `/` alpha syntax, including
 * percentages). Channels are clamped to 0..1. Invalid inputs fall back to
 * opaque white.
 *
 * @param inputColorSpace `'linear'` (default) returns the CSS sRGB values
 *   unchanged for the legacy pipeline. `'srgb'` decodes the colour channels
 *   from sRGB to linear light, for a renderer configured with
 *   `colorSpace: 'srgb'`.
 */
export function parseColor(
  colorStr: string,
  spaceOrOptions: InputColorSpace | ParseColorOptions = 'linear',
): Color {
  const inputColorSpace: InputColorSpace =
    typeof spaceOrOptions === 'string'
      ? spaceOrOptions
      : spaceOrOptions.linear === true
        ? 'srgb'
        : spaceOrOptions.inputColorSpace ?? 'linear'
  const input = colorStr.trim()
  const cacheKey = `${inputColorSpace}\u0000${input}`
  const cached = colorCache.get(cacheKey)
  if (cached) return copyColor(cached)

  let color: Color
  if (input.startsWith('#')) {
    color = parseHexColor(input.slice(1)) ?? copyColor(INVALID_COLOR)
  } else if (/^rgba?\(/i.test(input)) {
    color = parseRgbFunction(input) ?? copyColor(INVALID_COLOR)
  } else {
    color = copyColor(INVALID_COLOR)
  }

  if (inputColorSpace === 'srgb') color = linearizeColor(color)

  if (colorCache.size < 100) {
    colorCache.set(cacheKey, copyColor(color))
  }
  return color
}

/** Parse a CSS colour and decode it from sRGB to linear light. */
export function parseColorLinear(colorStr: string): Color {
  return parseColor(colorStr, 'srgb')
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

/** Reverse index so a deleted WebGLTexture can be evicted from the cache. */
const textureOwners = new WeakMap<
  object,
  { gl: GlContext; source: BitmapSource; optionKey: string }
>()

function evictCachedTexture(gl: GlContext, texture: WebGLTexture): void {
  const perContext = textureCache.get(gl)
  if (!perContext) return
  const owner = textureOwners.get(texture)
  if (owner && owner.gl === gl) {
    const byOptions = perContext.get(owner.source)
    if (byOptions) {
      if (byOptions.get(owner.optionKey) === texture) byOptions.delete(owner.optionKey)
      if (byOptions.size === 0) perContext.delete(owner.source)
    }
  } else {
    // Defensive fallback: drop any entry that points at this texture.
    for (const [source, byOptions] of perContext) {
      for (const [key, cached] of byOptions) {
        if (cached === texture) byOptions.delete(key)
      }
      if (byOptions.size === 0) perContext.delete(source)
    }
  }
  if (perContext.size === 0) textureCache.delete(gl)
  textureOwners.delete(texture)
}

/**
 * Evict a (or every) texture from `createTexture`'s per-context cache.
 *
 * The renderer should call this from `deleteTexture` before/when deleting the
 * GL texture; `createTexture` also validates cached handles with
 * `gl.isTexture` when the context exposes it, so a stale entry can never be
 * returned as a use-after-delete handle.
 */
export function invalidateTextureCache(gl: GlContext, texture?: WebGLTexture): void {
  if (texture) {
    evictCachedTexture(gl, texture)
    return
  }
  const perContext = textureCache.get(gl)
  if (perContext) {
    for (const byOptions of perContext.values()) {
      for (const cached of byOptions.values()) textureOwners.delete(cached)
    }
    textureCache.delete(gl)
  }
}

/** Invalidate the cache entry and delete the GL texture in one step. */
export function deleteCachedTexture(gl: GlContext, texture: WebGLTexture): void {
  evictCachedTexture(gl, texture)
  gl.deleteTexture(texture)
}

const hookedDeleteContexts = new WeakSet<object>()

/**
 * Hook `gl.deleteTexture` when the context lacks `isTexture` (minimal hosts /
 * mocks), so `renderer.deleteTexture(gl.deleteTexture(...))` evicts the cache
 * entry even though the renderer cannot import the invalidation helper.
 */
function ensureDeleteHook(gl: GlContext): void {
  const candidate = gl as unknown as {
    isTexture?: (texture: WebGLTexture) => boolean
    deleteTexture?: (texture: WebGLTexture) => void
  }
  if (typeof candidate.isTexture === 'function') return
  if (hookedDeleteContexts.has(gl as object)) return
  const original = candidate.deleteTexture
  if (typeof original !== 'function') return
  hookedDeleteContexts.add(gl as object)
  const mockable = original as unknown as {
    mock?: unknown
    mockImplementation?: (fn: (...args: unknown[]) => unknown) => unknown
    getMockImplementation?: () => ((...args: unknown[]) => unknown) | undefined
  }
  const wrapped = function (this: unknown, texture: WebGLTexture): void {
    evictCachedTexture(gl, texture)
  }
  if (mockable.mock && typeof mockable.mockImplementation === 'function') {
    const previous = mockable.getMockImplementation?.()
    mockable.mockImplementation(function (this: unknown, ...args: unknown[]) {
      const texture = args[0] as WebGLTexture
      evictCachedTexture(gl, texture)
      if (previous) return previous.apply(this, args)
      return undefined
    })
    void wrapped
    return
  }
  try {
    ;(gl as unknown as { deleteTexture: (texture: WebGLTexture) => void }).deleteTexture =
      function (this: unknown, texture: WebGLTexture) {
        evictCachedTexture(gl, texture)
        return original.call(this, texture)
      }
  } catch {
    // Non-extensible context: `isTexture` remains the validity check when present.
  }
}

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

// WebGL pixel-store enum values; spelled out so structural/mock contexts that
// omit the constants still get the correct state calls.
const UNPACK_FLIP_Y = 0x9240
const UNPACK_PREMULTIPLY_ALPHA = 0x9241
const UNPACK_COLORSPACE_CONVERSION = 0x9243
const PIXEL_STORE_NONE = 0
const FILTER_NEAREST = 0x2600
const FILTER_LINEAR = 0x2601
const MIPMAP_FILTERS = new Set([0x2700, 0x2701, 0x2702, 0x2703])

/** Dimensions of a TexImageSource-like object, or null when unavailable. */
function textureSourceSize(source: BitmapSource): { width: number; height: number } | null {
  if (isRawPixelSource(source) || isCompressedTextureSource(source)) {
    return { width: source.width, height: source.height }
  }
  const s = source as Record<string, unknown>
  const positive = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
  const videoWidth = positive(s.videoWidth)
  const videoHeight = positive(s.videoHeight)
  if (videoWidth > 0 && videoHeight > 0) return { width: videoWidth, height: videoHeight }
  const width = positive(s.width)
  const height = positive(s.height)
  if (width > 0 && height > 0) return { width, height }
  const naturalWidth = positive(s.naturalWidth)
  const naturalHeight = positive(s.naturalHeight)
  if (naturalWidth > 0 && naturalHeight > 0) {
    return { width: naturalWidth, height: naturalHeight }
  }
  return null
}

function isPowerOfTwo(value: number): boolean {
  const integer = Math.floor(value)
  return integer > 0 && (integer & (integer - 1)) === 0
}

/** WebGL2 has vertex array objects / 3D textures; WebGL1 does not. */
function isWebGL2Context(gl: GlContext): boolean {
  const candidate = gl as unknown as Partial<WebGL2RenderingContext>
  return (
    typeof candidate.createVertexArray === 'function' ||
    typeof candidate.texStorage2D === 'function'
  )
}

/**
 * Upload a bitmap source as a WebGLTexture (cached per gl context, pixelated
 * filtering for crisp sprite look, clamp-to-edge wrapping).
 *
 * The upload explicitly normalises the context-global pixel-store state:
 * `UNPACK_FLIP_Y_WEBGL = false`, `UNPACK_PREMULTIPLY_ALPHA_WEBGL = false` and
 * `UNPACK_COLORSPACE_CONVERSION_WEBGL = NONE` (the previous values are
 * restored afterwards), so external GL calls cannot flip or colour-convert
 * the texture. Pass `options.srgb` to upload colour textures as hardware
 * sRGB (`SRGB8_ALPHA8`) on WebGL2.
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
  if (cached) {
    const isTexture = (gl as unknown as { isTexture?: (texture: WebGLTexture) => boolean }).isTexture
    if (typeof isTexture !== 'function' || isTexture.call(gl, cached)) return cached
    // The handle was deleted without going through deleteCachedTexture.
    byOptions.delete(optionKey)
    textureOwners.delete(cached)
    if (byOptions.size === 0) perContext.delete(source)
  }

  const texture = gl.createTexture()
  if (!texture) throw new Error('Failed to create WebGL texture')

  gl.bindTexture(gl.TEXTURE_2D, texture)

  // Pixel-store state is context-global; normalise it around the upload and
  // restore whatever the host had set so other GL code is not affected.
  const getParam = (pname: number): number | null => {
    try {
      const value = gl.getParameter(pname)
      return typeof value === 'number' ? value : null
    } catch {
      return null
    }
  }
  const previousFlipY = getParam(UNPACK_FLIP_Y)
  const previousPremultiply = getParam(UNPACK_PREMULTIPLY_ALPHA)
  const previousColorSpace = getParam(UNPACK_COLORSPACE_CONVERSION)
  gl.pixelStorei(UNPACK_FLIP_Y, false)
  gl.pixelStorei(UNPACK_PREMULTIPLY_ALPHA, false)
  gl.pixelStorei(UNPACK_COLORSPACE_CONVERSION, PIXEL_STORE_NONE)

  try {
    // WebGL2 can decode sRGB in hardware; WebGL1 (frozen) keeps the linear upload.
    const srgbFormat = (gl as Partial<WebGL2RenderingContext>).SRGB8_ALPHA8
    const internalFormat = options?.srgb && srgbFormat ? srgbFormat : gl.RGBA
    const compressed = isCompressedTextureSource(source)
    if (isRawPixelSource(source)) {
      // Straight RGBA8 pixels, no premultiply round-trip (see RawPixelSource).
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, source.width, source.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.bytes)
    } else if (compressed) {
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
    const requestedMinFilter = options?.minFilter ?? gl.NEAREST
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, options?.magFilter ?? gl.NEAREST)

    // A mipmap min filter requires a complete mip chain — without generateMipmap
    // (or uploaded compressed levels) the texture is INCOMPLETE and WebGL
    // samples it as opaque black.
    const wantsMips = MIPMAP_FILTERS.has(requestedMinFilter)
    const size = compressed ? null : textureSourceSize(source)
    const compressedHasMips = compressed && (source as CompressedTextureSource).levels.length > 1
    const webgl2 = isWebGL2Context(gl)
    const canGenerateMips =
      !compressed &&
      size !== null &&
      (webgl2 || (isPowerOfTwo(size.width) && isPowerOfTwo(size.height)))
    const canSatisfyMips = compressedHasMips || canGenerateMips
    let minFilter = requestedMinFilter
    if (wantsMips && !canSatisfyMips) {
      // WebGL1 forbids NPOT mipmaps (generateMipmap sets a GL error and leaves
      // the texture incomplete) and compressed data with a single level has
      // no chain to sample: fall back to the equivalent non-mip filter.
      const linear = requestedMinFilter === 0x2703 || requestedMinFilter === 0x2701
      minFilter = linear ? FILTER_LINEAR : FILTER_NEAREST
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter)

    if (canGenerateMips && wantsMips) {
      gl.generateMipmap(gl.TEXTURE_2D)
      // Anisotropic filtering keeps minified textures sharp (fixes both the
      // aliasing of plain LINEAR and the mushy look of trilinear-only mips).
      const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
      if (aniso) {
        const max = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number
        gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, max))
      }
    }
  } finally {
    gl.pixelStorei(UNPACK_FLIP_Y, previousFlipY ?? 0)
    gl.pixelStorei(UNPACK_PREMULTIPLY_ALPHA, previousPremultiply ?? 0)
    gl.pixelStorei(UNPACK_COLORSPACE_CONVERSION, previousColorSpace ?? 0)
  }
  gl.bindTexture(gl.TEXTURE_2D, null)

  byOptions.set(optionKey, texture)
  textureOwners.set(texture, { gl, source, optionKey })
  ensureDeleteHook(gl)
  return texture
}
