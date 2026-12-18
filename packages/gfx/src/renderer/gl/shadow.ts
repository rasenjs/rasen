/**
 * Shadow renderer — renders scene depth from the light's point of view into
 * a depth texture (shadow map). The main pass then samples this texture to
 * decide which fragments are in shadow.
 *
 * Directional-light only (orthographic projection), which matches the FPS
 * scene's sun. Works on both WebGL1 (WEBGL_depth_texture ext) and WebGL2.
 */

import type { GlContext } from '../../node'
import { ShaderProgram } from './shader'
import { Mat4x4f } from '@rasenjs/math'

export interface ShadowItem {
  vertices: Float32Array
  transform: Mat4x4f
  /** Optional triangle index list — indexed BatchItems expand through it so
   * the depth pass draws the same triangles the color pass draws. */
  indices?: Uint16Array | Uint32Array | number[]
  /**
   * Floats per vertex in `vertices` (default 3 = tightly packed positions).
   * Interleaved material buffers pass their full stride and `positionOffset`.
   */
  stride?: number
  /** Offset of the position attribute inside one vertex, in floats (default 0). */
  positionOffset?: number
  /**
   * World-space positions never change (static content). The depth pass keeps
   * the transformed buffer resident on the GPU and only re-uploads it when the
   * static set itself changes — a baked world costs nothing per frame.
   */
  staticContent?: boolean
}

const SHADOW_VERTEX_SHADER = `
attribute vec3 a_position;
uniform mat4 u_lightMatrix;
void main() {
  // a_position is already in WORLD space (batch pre-transforms on CPU),
  // so apply the light view-projection directly.
  gl_Position = u_lightMatrix * vec4(a_position, 1.0);
}
`

const SHADOW_FRAGMENT_SHADER = `
precision mediump float;
void main() {
  // gl_FragDepth is written by the depth buffer automatically.
}
`

/** Number of vertices one caster contributes (indexed or interleaved). */
function itemVertexCount(item: ShadowItem): number {
  if (item.indices && item.indices.length > 0) return item.indices.length
  return Math.floor(item.vertices.length / (item.stride ?? 3))
}

export class ShadowRenderer {
  private gl: GlContext
  private shader: ShaderProgram
  private framebuffer: WebGLFramebuffer
  private depthTexture: WebGLTexture
  private size = 2048
  private isWebGL2: boolean
  /**
   * Scratch buffers, reused across frames.
   *
   * The pass used to allocate a Float32Array and a GL buffer every frame and
   * delete the buffer again — a per-frame allocation plus a driver round trip
   * for data that is the same size every time. They grow on demand and are
   * released in `destroy`.
   */
  private scratch = new Float32Array(0)
  private vbo: WebGLBuffer | null = null
  /** Resident world-space buffer for static casters (see `ShadowItem.static`). */
  private staticScratch = new Float32Array(0)
  private staticVbo: WebGLBuffer | null = null
  private staticCount = 0
  private staticValid = false
  private staticRecords: Array<{
    vertices: Float32Array
    indices?: Uint16Array | Uint32Array | number[]
    transform: Float32Array
    stride: number
    positionOffset: number
  }> = []
  /** Reused per-render partitions (no per-frame array allocation). */
  private staticItems: ShadowItem[] = []
  private dynamicItems: ShadowItem[] = []
  private lightMatrixLoc: WebGLUniformLocation | null = null
  private positionLoc = -1

  constructor(gl: GlContext) {
    this.gl = gl
    // 能力探测：不依赖 DOM 全局 instanceof
    this.isWebGL2 = 'drawBuffers' in gl

    // Depth texture
    this.depthTexture = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.depthTexture)
    const internalFormat = this.isWebGL2 && 'DEPTH_COMPONENT24' in gl ? gl.DEPTH_COMPONENT24 : gl.DEPTH_COMPONENT
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, this.size, this.size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindTexture(gl.TEXTURE_2D, null)

    // Framebuffer (depth attachment only)
    this.framebuffer = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depthTexture, 0)
    if ('drawBuffers' in gl) {
      gl.drawBuffers([gl.NONE])
      gl.readBuffer(gl.NONE)
    } else if (!gl.getExtension('WEBGL_depth_texture')) {
      throw new Error('WEBGL_depth_texture extension required for shadow maps')
    }
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`Shadow framebuffer incomplete: ${status}`)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)

    this.shader = new ShaderProgram(gl)
    this.shader.compile(SHADOW_VERTEX_SHADER, SHADOW_FRAGMENT_SHADER)
    this.lightMatrixLoc = this.shader.getUniformLocation('u_lightMatrix')
    this.positionLoc = this.shader.getAttribLocation('a_position')
  }

  getDepthTexture(): WebGLTexture {
    return this.depthTexture
  }

  getSize(): number {
    return this.size
  }

  /** Resize the shadow map (clamped to 256..4096). */
  setSize(size: number): void {
    const next = Math.max(256, Math.min(4096, size | 0))
    if (next === this.size) return
    this.size = next
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, this.depthTexture)
    const internalFormat = this.isWebGL2 && 'DEPTH_COMPONENT24' in gl ? gl.DEPTH_COMPONENT24 : gl.DEPTH_COMPONENT
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, this.size, this.size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null)
    gl.bindTexture(gl.TEXTURE_2D, null)
  }

  /**
   * Render the given items' depths from the light's perspective.
   * `items` must contain world-space vertices (BatchItem with transform applied
   * — we apply the transform here on the CPU, matching the batch pipeline).
   */
  render(items: ShadowItem[], lightMatrix: Mat4x4f) {
    const gl = this.gl
    if (items.length === 0) return

    const staticItems = this.staticItems
    const dynamicItems = this.dynamicItems
    staticItems.length = 0
    dynamicItems.length = 0
    for (const it of items) (it.staticContent === true ? staticItems : dynamicItems).push(it)

    // Static casters: their world-space positions never change, so the
    // transformed buffer is uploaded once and reused until the set changes.
    if (staticItems.length > 0) {
      let changed = !this.staticValid || this.staticRecords.length !== staticItems.length
      if (!changed) {
        for (let i = 0; i < staticItems.length; i++) {
          const it = staticItems[i]
          const rec = this.staticRecords[i]
          if (
            rec.vertices !== it.vertices ||
            rec.indices !== it.indices ||
            rec.stride !== (it.stride ?? 3) ||
            rec.positionOffset !== (it.positionOffset ?? 0)
          ) {
            changed = true
            break
          }
          const m = it.transform.source
          for (let k = 0; k < 16; k++) {
            if (rec.transform[k] !== m[k]) {
              changed = true
              break
            }
          }
          if (changed) break
        }
      }
      if (changed) {
        const total = staticItems.reduce((s, it) => s + itemVertexCount(it), 0)
        if (this.staticScratch.length < total * 3) this.staticScratch = new Float32Array(total * 3)
        this.staticCount = this.transformItems(staticItems, this.staticScratch)
        if (!this.staticVbo) this.staticVbo = gl.createBuffer()
        gl.bindBuffer(gl.ARRAY_BUFFER, this.staticVbo)
        gl.bufferData(gl.ARRAY_BUFFER, this.staticScratch.subarray(0, this.staticCount * 3), gl.STATIC_DRAW)
        const records = this.staticRecords
        records.length = staticItems.length
        for (let i = 0; i < staticItems.length; i++) {
          const it = staticItems[i]
          let rec = records[i]
          if (!rec) {
            rec = {
              vertices: it.vertices,
              indices: it.indices,
              transform: new Float32Array(it.transform.source),
              stride: it.stride ?? 3,
              positionOffset: it.positionOffset ?? 0,
            }
            records[i] = rec
          } else {
            rec.vertices = it.vertices
            rec.indices = it.indices
            rec.transform.set(it.transform.source)
            rec.stride = it.stride ?? 3
            rec.positionOffset = it.positionOffset ?? 0
          }
        }
        this.staticValid = true
      }
    } else {
      this.staticValid = false
      this.staticRecords.length = 0
      this.staticCount = 0
    }

    // Dynamic casters: transform + upload every frame.
    let dynamicCount = 0
    if (dynamicItems.length > 0) {
      const total = dynamicItems.reduce((s, it) => s + itemVertexCount(it), 0)
      if (this.scratch.length < total * 3) this.scratch = new Float32Array(total * 3)
      dynamicCount = this.transformItems(dynamicItems, this.scratch)
      if (!this.vbo) this.vbo = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
      // `subarray` so a grown scratch buffer only uploads the live range.
      gl.bufferData(gl.ARRAY_BUFFER, this.scratch.subarray(0, dynamicCount * 3), gl.DYNAMIC_DRAW)
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer)
    gl.viewport(0, 0, this.size, this.size)
    gl.clearColor(1, 1, 1, 1)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    // Disable color writes (depth only)
    gl.colorMask(false, false, false, false)

    this.shader.use()
    if (this.lightMatrixLoc) gl.uniformMatrix4fv(this.lightMatrixLoc, false, lightMatrix.source)

    const loc = this.positionLoc
    gl.enableVertexAttribArray(loc)

    if (this.staticCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.staticVbo)
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0)
      gl.drawArrays(gl.TRIANGLES, 0, this.staticCount)
    }
    if (dynamicCount > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0)
      gl.drawArrays(gl.TRIANGLES, 0, dynamicCount)
    }

    gl.colorMask(true, true, true, true)

    // Restore default framebuffer + viewport (caller re-sets viewport)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }

  /** Transform items' local vertices into world space, returning the vertex count. */
  private transformItems(items: ShadowItem[], out: Float32Array): number {
    let offset = 0
    for (const item of items) {
      const m = item.transform.source
      const v = item.vertices
      const stride = item.stride ?? 3
      const positionOffset = item.positionOffset ?? 0
      const idx = item.indices && item.indices.length > 0 ? item.indices : null
      const count = idx ? idx.length : Math.floor(v.length / stride)
      for (let i = 0; i < count; i++) {
        const s = idx ? idx[i] * stride + positionOffset : i * stride + positionOffset
        const x = v[s], y = v[s + 1], z = v[s + 2]
        out[offset++] = m[0] * x + m[4] * y + m[8] * z + m[12]
        out[offset++] = m[1] * x + m[5] * y + m[9] * z + m[13]
        out[offset++] = m[2] * x + m[6] * y + m[10] * z + m[14]
      }
    }
    return offset / 3
  }

  destroy() {
    const gl = this.gl
    if (this.vbo) gl.deleteBuffer(this.vbo)
    this.vbo = null
    if (this.staticVbo) gl.deleteBuffer(this.staticVbo)
    this.staticVbo = null
    gl.deleteTexture(this.depthTexture)
    gl.deleteFramebuffer(this.framebuffer)
    this.shader.destroy()
  }
}
