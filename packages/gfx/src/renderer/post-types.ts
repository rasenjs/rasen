/**
 * Backend-agnostic post-processing types.
 *
 * Both the WebGL and the WebGPU renderers expose the same pipeline contract:
 * the renderer draws the scene into an offscreen target and hands a
 * {@link PostContext} to a caller-supplied {@link PostPipeline}. The context
 * owns every backend-specific detail; a pipeline only names targets, textures
 * and shader sources.
 *
 * GPU handles (textures, framebuffers, views) are deliberately opaque here:
 * they are objects a backend creates and accepts back, never values a pipeline
 * inspects. A pipeline that needs a raw backend handle is tied to that backend
 * by construction, which is the honest boundary.
 */

import type { Mat4x4f } from '@rasenjs/math'
import type { BitmapSource, TextureOptions } from '../utils'
import type { GlContext } from '../node'

export type PostFormat = 'rgba16f' | 'rgba8' | 'r16f' | 'r8'

export interface PostTargetOptions {
  width?: number
  height?: number
  format?: PostFormat
  filter?: 'linear' | 'nearest'
  /** Attach a depth texture. */
  depth?: boolean
  /**
   * Allocate a full mip chain and allow {@link PostTarget.generateMipmap}
   * (or the renderer's automatic generation after a pre-pass draw) to fill it.
   * Used by planar reflection targets sampled with an explicit LOD.
   */
  mipmaps?: boolean
}

/** An opaque GPU texture handle (WebGLTexture on WebGL, a wrapper around a
 *  GPUTexture on WebGPU). Pipelines pass it back to the context unchanged. */
export type PostTextureHandle = object

export interface PostTarget {
  /** Opaque handle to the colour texture. Stable across `resize`. */
  readonly texture: PostTextureHandle
  /** WebGL only (undefined on WebGPU). Kept for backwards compatibility. */
  readonly framebuffer?: object
  /** Opaque handle to the depth texture, or null when `depth` was not set. */
  readonly depthTexture: PostTextureHandle | null
  readonly width: number
  readonly height: number
  resize(width: number, height: number): void
  dispose(): void
  /** Generate the mip chain; present when the target was created with mipmaps. */
  generateMipmap?(): void
}

export type PostTexture = PostTarget | PostTextureHandle

export interface PostPassOptions {
  /** Debug name used in shader compile errors. */
  name?: string
  /** GLSL ES 3.00 fragment shader (WebGL path). */
  fragment: string
  /**
   * WGSL module (WebGPU path) with the shared shape:
   * `@vertex fn vs(@builtin(vertex_index))` and `@fragment fn fs(...)`.
   * Bindings: group 0, binding 0 = uniform buffer; then each texture in
   * `textures` declaration order, each followed by its sampler.
   */
  wgsl?: string
  /** `#define` entries (GLSL) or `const` declarations (WGSL). */
  defines?: Record<string, string | number>
  uniforms?: Record<string, number | readonly number[] | Float32Array | Mat4x4f>
  textures?: Record<string, PostTexture | null>
  /** Destination target; `null` (default) draws to the canvas. */
  target?: PostTarget | null
  depthTest?: boolean
  depthWrite?: boolean
  blend?: boolean
  clear?: boolean
}

export interface PostFrameInfo {
  width: number
  height: number
  viewMatrix: Mat4x4f
  projectionMatrix: Mat4x4f
  cameraPosition: readonly [number, number, number]
  near: number
  far: number
  /** Seconds since the pipeline was installed. */
  time: number
  /** Frame delta in seconds. */
  dt: number
  /**
   * The shadow map rendered this frame (sampled as depth), or null when
   * shadows are disabled or no caster was submitted. The matrix is the light
   * view-projection (world → light clip; apply `ndc * 0.5 + 0.5`).
   */
  shadowMap: PostTextureHandle | null
  shadowMatrix: Mat4x4f | null
}

export interface PostContext {
  /** WebGL only; undefined on WebGPU. */
  readonly gl?: GlContext
  /** The offscreen target the scene was rendered into. */
  readonly sceneColor: PostTarget
  /** The scene target's depth texture handle. */
  readonly sceneDepth: PostTextureHandle
  /** True when floating-point render targets are available (HDR scene target). */
  readonly floatTargets: boolean
  createTarget(options?: PostTargetOptions): PostTarget
  createTexture(source: BitmapSource, options?: TextureOptions): PostTextureHandle
  drawPass(options: PostPassOptions): void
  /**
   * Read one RGBA pixel from a target.
   *
   * WebGL returns the pixel synchronously. WebGPU cannot: it returns the last
   * resolved value (async copy + mapAsync), which is one frame behind, and
   * `null` before the first resolve.
   */
  readPixel(target: PostTarget, x?: number, y?: number): [number, number, number, number] | null
}

export interface PostPipeline {
  render(ctx: PostContext, frame: PostFrameInfo): void
  resize?(width: number, height: number): void
  dispose?(): void
}

export type PostOption = PostPipeline | ((ctx: PostContext) => PostPipeline)
