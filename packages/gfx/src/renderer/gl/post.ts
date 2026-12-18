/**
 * Post-processing pipeline support for the WebGL renderer.
 *
 * The renderer draws the scene into an offscreen HDR target (colour + depth
 * texture) and then hands that target to a caller-supplied {@link PostPipeline}.
 * The pipeline issues fullscreen passes through the {@link PostContext}: it can
 * create render targets, compile fragment shaders, bind textures and draw to
 * either another target or the canvas.
 *
 * The feature is opt-in (`RenderContextOptions.post` or
 * `WebGLRenderer.setPost`). When no pipeline is installed the renderer takes
 * the original direct-to-canvas path unchanged.
 */

import type { GlContext } from '../../node'
import { ShaderProgram } from './shader'
import { Mat4x4f } from '@rasenjs/math'
import { createTexture, type BitmapSource, type TextureOptions } from '../../utils'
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

export type {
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
}

const FULLSCREEN_VERTEX = `#version 300 es
layout(location = 0) in vec2 a_position;
layout(location = 1) in vec2 a_uv;
out vec2 vUv;
void main() {
  vUv = a_uv;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

const COPY_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D tSrc;
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  vec3 c = max(texture(tSrc, vUv).rgb, vec3(0.0));
  c = aces(c);
  c = pow(c, vec3(1.0 / 2.2));
  fragColor = vec4(c, 1.0);
}
`

interface ResolvedFormat {
  internal: number
  format: number
  type: number
  float: boolean
}

function resolveFormat(gl: WebGL2RenderingContext, format: PostFormat, floatOk: boolean): ResolvedFormat {
  switch (format) {
    case 'rgba16f':
      if (floatOk) return { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, float: true }
      return { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, float: false }
    case 'r16f':
      if (floatOk) return { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT, float: true }
      return { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, float: false }
    case 'r8':
      return { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE, float: false }
    default:
      return { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, float: false }
  }
}

class PostTargetImpl implements PostTarget {
  readonly framebuffer: WebGLFramebuffer
  readonly texture: WebGLTexture
  depthTexture: WebGLTexture | null = null
  width: number
  height: number
  private readonly gl: WebGL2RenderingContext
  private readonly format: PostFormat
  private readonly filter: 'linear' | 'nearest'
  private readonly hasDepth: boolean
  private readonly mipmaps: boolean
  private resolved: ResolvedFormat

  /** Whether the target's actual storage is a floating-point format. */
  get isFloat(): boolean {
    return this.resolved.float
  }

  constructor(gl: WebGL2RenderingContext, options: PostTargetOptions, floatOk: boolean) {
    this.gl = gl
    this.format = options.format ?? 'rgba8'
    this.filter = options.filter ?? 'linear'
    this.hasDepth = options.depth === true
    this.mipmaps = options.mipmaps === true
    this.width = Math.max(1, options.width ?? 4)
    this.height = Math.max(1, options.height ?? 4)
    this.resolved = resolveFormat(gl, this.format, floatOk)

    const texture = gl.createTexture()
    const framebuffer = gl.createFramebuffer()
    if (!texture || !framebuffer) throw new Error('[gfx] failed to create post target')
    this.texture = texture
    this.framebuffer = framebuffer

    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    const minFilter = this.mipmaps
      ? this.filter === 'linear'
        ? gl.LINEAR_MIPMAP_LINEAR
        : gl.NEAREST_MIPMAP_LINEAR
      : this.filter === 'linear'
        ? gl.LINEAR
        : gl.NEAREST
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, this.filter === 'linear' ? gl.LINEAR : gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

    if (this.hasDepth) {
      const depth = gl.createTexture()
      if (!depth) throw new Error('[gfx] failed to create post depth texture')
      this.depthTexture = depth
      gl.bindTexture(gl.TEXTURE_2D, depth)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer)
    this.allocate()
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0)
    if (this.depthTexture) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depthTexture, 0)
    }
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
    if (status !== gl.FRAMEBUFFER_COMPLETE && this.resolved.float) {
      // Float render targets are not renderable on this device — fall back to
      // RGBA8 so the pipeline still runs (the caller can inspect floatTargets).
      this.resolved = resolveFormat(gl, 'rgba8', false)
      this.allocate()
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindTexture(gl.TEXTURE_2D, null)
  }

  private allocate(): void {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.texImage2D(gl.TEXTURE_2D, 0, this.resolved.internal, this.width, this.height, 0, this.resolved.format, this.resolved.type, null)
    if (this.depthTexture) {
      gl.bindTexture(gl.TEXTURE_2D, this.depthTexture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, this.width, this.height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null)
    }
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width | 0)
    const h = Math.max(1, height | 0)
    if (w === this.width && h === this.height) return
    this.width = w
    this.height = h
    this.allocate()
    this.gl.bindTexture(this.gl.TEXTURE_2D, null)
  }

  generateMipmap(): void {
    if (!this.mipmaps) return
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.texture)
    this.gl.generateMipmap(this.gl.TEXTURE_2D)
    this.gl.bindTexture(this.gl.TEXTURE_2D, null)
  }

  dispose(): void {
    const gl = this.gl
    gl.deleteFramebuffer(this.framebuffer)
    gl.deleteTexture(this.texture)
    if (this.depthTexture) gl.deleteTexture(this.depthTexture)
  }
}

/** Create a standalone GL post target (for host-owned passes such as planar
 *  reflection). Mirrors `WebGPURenderer.createPostTarget`. */
export function createGLPostTarget(gl: GlContext, options: PostTargetOptions = {}): PostTarget {
  const gl2 = gl as WebGL2RenderingContext
  const floatOk =
    !!gl2.RGBA16F &&
    (!!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float'))
  return new PostTargetImpl(gl2, options, floatOk)
}

function injectDefines(source: string, defines?: Record<string, string | number>): string {
  if (!defines) return source
  const entries = Object.entries(defines)
  if (entries.length === 0) return source
  const lines = entries.map(([key, value]) => `#define ${key} ${value}`).join('\n')
  if (source.startsWith('#version')) {
    const newline = source.indexOf('\n')
    if (newline >= 0) return source.slice(0, newline + 1) + lines + '\n' + source.slice(newline + 1)
  }
  return lines + '\n' + source
}

function isPostTarget(value: PostTexture): value is PostTarget {
  return (value as PostTarget).framebuffer !== undefined && (value as PostTarget).texture !== undefined
}

/** Stable cache key for a pass's `#define` map (sorted keys). */
function definesKey(defines?: Record<string, string | number>): string {
  if (!defines) return ''
  const keys = Object.keys(defines)
  if (keys.length === 0) return ''
  keys.sort()
  let key = ''
  for (let i = 0; i < keys.length; i++) {
    const name = keys[i]
    key += name + '=' + defines[name] + ';'
  }
  return key
}

interface PostProgramEntry {
  program: ShaderProgram
  locations: Map<string, WebGLUniformLocation | null>
  lastUniformsObject: Record<string, number | readonly number[] | Float32Array | Mat4x4f> | null
  lastUniformEntries: { name: string; location: WebGLUniformLocation | null }[] | null
  lastTexturesObject: Record<string, PostTexture | null> | null
  lastTextureEntries: { name: string; location: WebGLUniformLocation | null }[] | null
}

class PostContextImpl implements PostContext {
  readonly gl: GlContext
  readonly sceneColor: PostTarget
  readonly sceneDepth: WebGLTexture
  readonly floatTargets: boolean
  private readonly gl2: WebGL2RenderingContext
  private readonly programs = new Map<string, PostProgramEntry>()
  private readonly vao: WebGLVertexArrayObject
  private readonly vbo: WebGLBuffer
  // GL state cache, reset at the start of each pipeline render.
  private currentFramebuffer: WebGLFramebuffer | null | undefined = undefined
  private viewportW = -1
  private viewportH = -1
  private depthTest: boolean | null = null
  private depthWrite: boolean | null = null
  private blend: boolean | null = null
  private cull: boolean | null = null
  private vaoBound = false
  private activeUnit = -1
  private boundTextures: (WebGLTexture | null | undefined)[] = new Array(16).fill(undefined)

  constructor(gl: GlContext, sceneColor: PostTarget, sceneDepth: WebGLTexture, floatTargets: boolean) {
    this.gl = gl
    this.gl2 = gl as unknown as WebGL2RenderingContext
    this.sceneColor = sceneColor
    this.sceneDepth = sceneDepth
    this.floatTargets = floatTargets

    const vao = this.gl2.createVertexArray()
    const vbo = this.gl2.createBuffer()
    if (!vao || !vbo) throw new Error('[gfx] failed to create post fullscreen geometry')
    this.vao = vao
    this.vbo = vbo
    this.gl2.bindVertexArray(vao)
    this.gl2.bindBuffer(this.gl2.ARRAY_BUFFER, vbo)
    // Fullscreen triangle: position (vec2) + uv (vec2).
    this.gl2.bufferData(
      this.gl2.ARRAY_BUFFER,
      new Float32Array([-1, -1, 0, 0, 3, -1, 2, 0, -1, 3, 0, 2]),
      this.gl2.STATIC_DRAW,
    )
    this.gl2.enableVertexAttribArray(0)
    this.gl2.vertexAttribPointer(0, 2, this.gl2.FLOAT, false, 16, 0)
    this.gl2.enableVertexAttribArray(1)
    this.gl2.vertexAttribPointer(1, 2, this.gl2.FLOAT, false, 16, 8)
    this.gl2.bindVertexArray(null)
    this.gl2.bindBuffer(this.gl2.ARRAY_BUFFER, null)
  }

  createTarget(options: PostTargetOptions = {}): PostTarget {
    const target = new PostTargetImpl(this.gl2, options, this.floatTargets)
    // The target constructor binds framebuffers directly.
    this.currentFramebuffer = undefined
    return target
  }

  createTexture(source: BitmapSource, options?: TextureOptions): WebGLTexture {
    const texture = createTexture(this.gl, source, options)
    // A cache miss binds the new texture and then null on the active unit.
    this.boundTextures.fill(undefined)
    return texture
  }

  /** Reset the GL state cache before a pipeline render. */
  beginFrame(): void {
    this.currentFramebuffer = undefined
    this.viewportW = -1
    this.viewportH = -1
    this.depthTest = null
    this.depthWrite = null
    this.blend = null
    this.cull = null
    this.vaoBound = false
    this.activeUnit = -1
    this.boundTextures.fill(undefined)
  }

  /** Restore the VAO binding after a pipeline render. */
  endFrame(): void {
    if (this.vaoBound) {
      this.gl2.bindVertexArray(null)
      this.vaoBound = false
    }
  }

  private bindFramebuffer(framebuffer: WebGLFramebuffer | null): void {
    if (this.currentFramebuffer === framebuffer) return
    this.gl2.bindFramebuffer(this.gl2.FRAMEBUFFER, framebuffer)
    this.currentFramebuffer = framebuffer
  }

  private programFor(fragment: string, defines?: Record<string, string | number>): PostProgramEntry {
    const dk = definesKey(defines)
    const key = dk ? fragment + '\u0000' + dk : fragment
    const cached = this.programs.get(key)
    if (cached) return cached
    const source = injectDefines(fragment, defines)
    const program = new ShaderProgram(this.gl)
    if (!program.compile(FULLSCREEN_VERTEX, source)) {
      throw new Error('[gfx] post pass shader failed to compile')
    }
    const entry: PostProgramEntry = {
      program,
      locations: new Map(),
      lastUniformsObject: null,
      lastUniformEntries: null,
      lastTexturesObject: null,
      lastTextureEntries: null,
    }
    this.programs.set(key, entry)
    return entry
  }

  private locationFor(entry: PostProgramEntry, name: string): WebGLUniformLocation | null {
    const cached = entry.locations.get(name)
    if (cached !== undefined) return cached
    const location = entry.program.getUniformLocation(name)
    entry.locations.set(name, location)
    return location
  }

  drawPass(options: PostPassOptions): void {
    const gl = this.gl2
    const entry = this.programFor(options.fragment, options.defines)
    const program = entry.program
    const target = options.target ?? null
    const width = target ? target.width : gl.canvas.width
    const height = target ? target.height : gl.canvas.height

    this.bindFramebuffer(target ? (target.framebuffer as WebGLFramebuffer | undefined) ?? null : null)
    if (this.viewportW !== width || this.viewportH !== height) {
      gl.viewport(0, 0, width, height)
      this.viewportW = width
      this.viewportH = height
    }
    const depthTest = options.depthTest === true
    if (depthTest !== this.depthTest) {
      if (depthTest) gl.enable(gl.DEPTH_TEST)
      else gl.disable(gl.DEPTH_TEST)
      this.depthTest = depthTest
    }
    const depthWrite = options.depthWrite === true
    if (depthWrite !== this.depthWrite) {
      gl.depthMask(depthWrite)
      this.depthWrite = depthWrite
    }
    const blend = options.blend === true
    if (blend !== this.blend) {
      if (blend) gl.enable(gl.BLEND)
      else gl.disable(gl.BLEND)
      this.blend = blend
    }
    if (this.cull !== false) {
      gl.disable(gl.CULL_FACE)
      this.cull = false
    }
    if (options.clear) {
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | (depthTest ? gl.DEPTH_BUFFER_BIT : 0))
    }

    program.use()
    const uniforms = options.uniforms
    if (uniforms) {
      let entries = entry.lastUniformEntries
      if (entry.lastUniformsObject !== uniforms || !entries) {
        if (!entries) entries = []
        else entries.length = 0
        for (const name in uniforms) {
          entries.push({ name, location: this.locationFor(entry, name) })
        }
        entry.lastUniformsObject = uniforms
        entry.lastUniformEntries = entries
      }
      for (let i = 0; i < entries.length; i++) {
        const { name, location } = entries[i]
        if (!location) continue
        const value = uniforms[name]
        if (typeof value === 'number') {
          gl.uniform1f(location, value)
        } else if (value instanceof Mat4x4f) {
          gl.uniformMatrix4fv(location, false, value.source)
        } else {
          const arr = value as unknown as Float32List
          switch (arr.length) {
            case 2:
              gl.uniform2fv(location, arr)
              break
            case 3:
              gl.uniform3fv(location, arr)
              break
            case 4:
              gl.uniform4fv(location, arr)
              break
            case 9:
              gl.uniformMatrix3fv(location, false, arr)
              break
            case 16:
              gl.uniformMatrix4fv(location, false, arr)
              break
          }
        }
      }
    }

    const textures = options.textures
    if (textures) {
      let entries = entry.lastTextureEntries
      if (entry.lastTexturesObject !== textures || !entries) {
        if (!entries) entries = []
        else entries.length = 0
        for (const name in textures) {
          entries.push({ name, location: this.locationFor(entry, name) })
        }
        entry.lastTexturesObject = textures
        entry.lastTextureEntries = entries
      }
      let unit = 0
      for (let i = 0; i < entries.length; i++) {
        const { name, location } = entries[i]
        if (!location) continue
        const texture = textures[name]
        const raw = texture && isPostTarget(texture) ? (texture.texture as WebGLTexture) : (texture as WebGLTexture | null)
        if (this.boundTextures[unit] !== raw) {
          if (this.activeUnit !== unit) {
            gl.activeTexture(gl.TEXTURE0 + unit)
            this.activeUnit = unit
          }
          gl.bindTexture(gl.TEXTURE_2D, raw)
          this.boundTextures[unit] = raw
        }
        gl.uniform1i(location, unit)
        unit++
      }
    }

    if (!this.vaoBound) {
      gl.bindVertexArray(this.vao)
      this.vaoBound = true
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (this.activeUnit > 0) {
      gl.activeTexture(gl.TEXTURE0)
      this.activeUnit = 0
    }
  }

  readPixel(target: PostTarget, x = 0, y = 0): [number, number, number, number] | null {
    const gl = this.gl2
    try {
      this.bindFramebuffer((target.framebuffer as WebGLFramebuffer | undefined) ?? null)
      if (target instanceof PostTargetImpl && !target.isFloat) {
        // RGBA8 targets must be read as UNSIGNED_BYTE; gl.FLOAT is an
        // INVALID_OPERATION and would silently return zeros.
        const bytes = new Uint8Array(4)
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
        this.bindFramebuffer(null)
        return [bytes[0] / 255, bytes[1] / 255, bytes[2] / 255, bytes[3] / 255]
      }
      const out = new Float32Array(4)
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.FLOAT, out)
      this.bindFramebuffer(null)
      return [out[0], out[1], out[2], out[3]]
    } catch {
      this.bindFramebuffer(null)
      return null
    }
  }

  /** Draw the scene target straight to the canvas (fallback when a pipeline fails). */
  copySceneToCanvas(): void {
    this.beginFrame()
    try {
      this.drawPass({
        name: 'copy',
        fragment: COPY_FRAGMENT,
        textures: { tSrc: this.sceneColor },
        target: null,
      })
    } finally {
      this.endFrame()
    }
  }

  dispose(): void {
    for (const entry of this.programs.values()) entry.program.destroy()
    this.programs.clear()
    this.gl2.deleteVertexArray(this.vao)
    this.gl2.deleteBuffer(this.vbo)
  }
}

/** Owns the scene target, the post context and the installed pipeline. */
export class PostRuntime {
  readonly sceneColor: PostTarget
  readonly context: PostContextImpl
  readonly pipeline: PostPipeline
  startTime = 0
  lastTime = 0

  constructor(gl: GlContext, option: PostOption) {
    const gl2 = gl as unknown as WebGL2RenderingContext
    const floatOk =
      !!gl2.RGBA16F &&
      (!!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float'))
    this.sceneColor = new PostTargetImpl(
      gl2,
      { width: Math.max(1, gl.canvas.width), height: Math.max(1, gl.canvas.height), format: 'rgba16f', filter: 'linear', depth: true },
      floatOk,
    )
    if (!this.sceneColor.depthTexture) throw new Error('[gfx] post scene target has no depth texture')
    this.context = new PostContextImpl(gl, this.sceneColor, this.sceneColor.depthTexture as WebGLTexture, floatOk)
    this.pipeline = typeof option === 'function' ? option(this.context) : option
  }

  ensureSize(width: number, height: number): void {
    if (this.sceneColor.width === width && this.sceneColor.height === height) return
    this.sceneColor.resize(width, height)
    this.pipeline.resize?.(width, height)
  }

  render(frame: PostFrameInfo): void {
    this.context.beginFrame()
    try {
      this.pipeline.render(this.context, frame)
    } finally {
      this.context.endFrame()
    }
  }

  dispose(): void {
    this.pipeline.dispose?.()
    this.context.dispose()
    this.sceneColor.dispose()
  }
}
