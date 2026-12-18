import { describe, expect, it, vi } from 'vitest'
import { Mat4x4f } from '@rasenjs/math'
import { WebGLRenderer } from '../index'
import { ShaderProgram, DEFAULT_FRAGMENT_SHADER, DEFAULT_FRAGMENT_SHADER_ES3 } from '../shader'
import { srgbToLinearChannel } from '../../../utils'
import { InstancedRenderer } from '../instanced'
import type { GlContext } from '../../../node'
import { createMockWebGLContext } from '../../../test-utils'

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const COLOR = { r: 1, g: 1, b: 1, a: 1 }
const TRIANGLES = 0x0004
const ARRAY_BUFFER = 0x8892
const DEPTH_TEST = 0x0b71
const DEPTH_BUFFER_BIT = 0x0100

/** The shared mock is WebGL1-shaped; add the WebGL2 surface. */
function makeMockGl2() {
  const gl = createMockWebGLContext() as unknown as Record<string, any>
  gl.createVertexArray = vi.fn(() => ({}))
  gl.bindVertexArray = vi.fn()
  gl.deleteVertexArray = vi.fn()
  gl.bufferSubData = vi.fn()
  gl.drawElements = vi.fn()
  gl.blendFuncSeparate = vi.fn()
  gl.bindBufferBase = vi.fn()
  gl.uniformBlockBinding = vi.fn()
  gl.getUniformBlockIndex = vi.fn(() => 0)
  gl.uniform1iv = vi.fn()
  gl.UNIFORM_BUFFER = 0x8a11
  gl.ELEMENT_ARRAY_BUFFER = 0x8893
  gl.UNSIGNED_INT = 0x1405
  gl.getUniformLocation = vi.fn((_program: unknown, name: string) => ({ name }))
  return gl
}

function triangle(): Float32Array {
  return new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
}

function uniformCalls(gl: Record<string, any>, method: string, name: string): unknown[][] {
  return (gl[method] as { mock: { calls: unknown[][] } }).mock.calls.filter(
    (call) => (call[0] as { name?: string } | undefined)?.name === name,
  )
}

describe('overlay pass camera restore (F-01)', () => {
  it('restores the main view/projection after rendering the overlay layer (WebGL1 mock)', () => {
    const gl = createMockWebGLContext() as unknown as Record<string, any>
    gl.createRenderbuffer = vi.fn(() => ({}))
    gl.bindRenderbuffer = vi.fn()
    gl.renderbufferStorage = vi.fn()
    gl.framebufferRenderbuffer = vi.fn()
    const renderer = new WebGLRenderer(gl as unknown as GlContext, { projectionMatrix: IDENTITY })
    const mainView = renderer.getViewMatrix()
    const mainProj = (renderer as unknown as { projectionMatrix: Mat4x4f }).projectionMatrix

    const overlayView = Mat4x4f.translate(10, 20, 30)
    const overlayProj = new Mat4x4f()
    overlayProj.source[0] = 0.25

    renderer.addShapeWith(triangle(), COLOR, IDENTITY, { layer: 0 })
    renderer.addShapeWith(triangle(), COLOR, IDENTITY, { layer: 1 })
    renderer.setOverlayCamera(1, overlayView, overlayProj)
    renderer.markDirty()
    renderer.draw()

    expect(renderer.getViewMatrix()).toBe(mainView)
    expect((renderer as unknown as { projectionMatrix: Mat4x4f }).projectionMatrix).toBe(mainProj)
    // Both the main and overlay layer were drawn (plus the 6-vertex blit).
    const draws = (gl.drawArrays as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .filter((c) => c[0] === TRIANGLES && c[2] === 3)
    expect(draws.length).toBe(2)
  })
})

describe('setCamera depth ref-count (F-03)', () => {
  it('accounts 2D→3D→2D transitions in depthCount and clears depth when active (WebGL1 mock)', () => {
    const gl = createMockWebGLContext()
    const renderer = new WebGLRenderer(gl, { projectionMatrix: IDENTITY })
    expect(renderer.getDepthEnabled()).toBe(false)

    const camera3d = { x: 0, y: 0, z: 5, target: { x: 0, y: 0, z: 0 }, fov: Math.PI / 3 }
    renderer.setCamera(camera3d)
    expect(renderer.getDepthEnabled()).toBe(true)
    ;(gl.clear as ReturnType<typeof vi.fn>).mockClear()
    renderer.markDirty()
    renderer.draw()
    expect((gl.clear as ReturnType<typeof vi.fn>).mock.calls.some((c: unknown[]) => ((c[0] as number) & DEPTH_BUFFER_BIT) !== 0)).toBe(true)

    renderer.setCamera({ x: 0, y: 0, zoom: 1 })
    expect(renderer.getDepthEnabled()).toBe(false)
    expect((gl.disable as ReturnType<typeof vi.fn>).mock.calls.some((c: unknown[]) => c[0] === DEPTH_TEST)).toBe(true)
    ;(gl.clear as ReturnType<typeof vi.fn>).mockClear()
    renderer.markDirty()
    renderer.draw()
    expect((gl.clear as ReturnType<typeof vi.fn>).mock.calls.some((c: unknown[]) => ((c[0] as number) & DEPTH_BUFFER_BIT) !== 0)).toBe(false)
  })
})

describe('sealed lane WebGL1 fallback (F-04)', () => {
  it('converts endMesh ranges into legacy items and draws without crashing (WebGL1 mock)', () => {
    const gl = createMockWebGLContext()
    const renderer = new WebGLRenderer(gl, { projectionMatrix: IDENTITY })
    const tex = {} as WebGLTexture
    const m = renderer.beginMesh(4, 6)
    expect(m).not.toBeNull()
    for (let v = 0; v < 4; v++) {
      m.pos[m.vBase * 3 + v * 3] = v
      m.pos[m.vBase * 3 + v * 3 + 1] = v
      m.pos[m.vBase * 3 + v * 3 + 2] = 0
      for (let k = 0; k < 4; k++) m.col[m.vBase * 4 + v * 4 + k] = 255
      m.uv[m.vBase * 2 + v * 2] = 0.5
      m.uv[m.vBase * 2 + v * 2 + 1] = 0.5
    }
    const tris = [0, 1, 2, 0, 2, 3]
    for (let i = 0; i < 6; i++) m.idx[m.iBase + i] = tris[i] + m.vBase
    renderer.endMesh(m, 4, 6, tex, 'normal', false, false)

    expect(() => renderer.flush()).not.toThrow()
    const draws = (gl.drawArrays as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .filter((c) => c[0] === TRIANGLES)
    expect(draws.length).toBe(1)
    expect(draws[0][2]).toBe(6)
  })
})

describe('sealed run state hygiene and texture fallback (SH-05 / L-08 / F-05)', () => {
  it('resets lighting/fog/cutoff and disables texture sampling when texture is null (WebGL2 mock)', () => {
    const gl = makeMockGl2()
    const renderer = new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
      fog: { color: '#000000', density: 0.01 },
    })
    // First a lit, unfogged, alpha-cutout legacy group so its uniform state
    // would leak into the sealed run if not explicitly reset.
    const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0])
    renderer.addShapeWith(triangle(), COLOR, IDENTITY, {
      normals,
      fog: false,
      alphaCutoff: 0.5,
      texture: {} as WebGLTexture,
    })
    const m = renderer.beginMesh(4, 6)!
    for (let v = 0; v < 4; v++) {
      m.pos[m.vBase * 3 + v * 3] = v
      m.pos[m.vBase * 3 + v * 3 + 1] = v
      m.pos[m.vBase * 3 + v * 3 + 2] = 0
      for (let k = 0; k < 4; k++) m.col[m.vBase * 4 + v * 4 + k] = 255
      m.uv[m.vBase * 2 + v * 2] = 0.5
      m.uv[m.vBase * 2 + v * 2 + 1] = 0.5
    }
    const tris = [0, 1, 2, 0, 2, 3]
    for (let i = 0; i < 6; i++) m.idx[m.iBase + i] = tris[i] + m.vBase
    renderer.endMesh(m, 4, 6, null, 'normal', false, false)
    renderer.flush()

    const lighting = uniformCalls(gl, 'uniform1i', 'u_useLighting')
    const fog = uniformCalls(gl, 'uniform1i', 'u_useFog')
    const useTexture = uniformCalls(gl, 'uniform1i', 'u_useTexture')
    const cutoff = uniformCalls(gl, 'uniform1f', 'u_alphaCutoff')
    expect(lighting[lighting.length - 1][1]).toBe(0)
    expect(fog[fog.length - 1][1]).toBe(1)
    expect(useTexture[useTexture.length - 1][1]).toBe(0)
    expect(cutoff[cutoff.length - 1][1]).toBe(0)
  })
})

describe('drawWorld with instancing and layer cleanup (F-06 / F-07)', () => {
  it('still draws normal batch items when instancing is enabled (WebGL2 mock)', () => {
    const gl = makeMockGl2()
    gl.drawArraysInstanced = vi.fn()
    gl.vertexAttribDivisor = vi.fn()
    const renderer = new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
      instancing: true,
    })
    renderer.addShapeWith(triangle(), COLOR, IDENTITY, {})
    ;(gl.drawArrays as ReturnType<typeof vi.fn>).mockClear()
    renderer.markDirty()
    renderer.draw()
    const draws = (gl.drawArrays as ReturnType<typeof vi.fn>).mock.calls
      .filter((c: unknown[]) => c[0] === TRIANGLES)
    expect(draws.length).toBe(1)
  })

  it('flushes/releases non-zero-layer items when no overlay camera is configured (WebGL1 mock)', () => {
    const gl = createMockWebGLContext()
    const renderer = new WebGLRenderer(gl, { projectionMatrix: IDENTITY })
    renderer.addShapeWith(triangle(), COLOR, IDENTITY, { layer: 1 })
    renderer.markDirty()
    renderer.draw()
    expect(renderer.getBatchItems().length).toBe(0)

    // Next frame must not redraw or accumulate the old layer item.
    renderer.addShapeWith(triangle(), COLOR, IDENTITY, { layer: 1 })
    renderer.markDirty()
    renderer.draw()
    expect(renderer.getBatchItems().length).toBe(0)
  })
})

describe('WebGL1 grouping key flags (SH-03)', () => {
  it('splits legacy runs on every group-level flag (WebGL1 mock)', () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ['depthWrite', { depthWrite: false }],
      ['skipTonemap', { skipTonemap: true }],
      ['fog', { fog: false }],
      ['alphaCutoff', { alphaCutoff: 0.5 }],
      ['speckle', { speckleStrength: 0.5 }],
      ['premultiplied', { premultiplied: true }],
      ['normals', { normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]) }],
      ['packedColor', { packedColor: { r: 1, g: 0, b: 0, a: 1 } }],
    ]
    for (const [label, options] of cases) {
      const gl = createMockWebGLContext()
      const renderer = new WebGLRenderer(gl, { projectionMatrix: IDENTITY })
      renderer.addShapeWith(triangle(), COLOR, IDENTITY, {})
      renderer.addShapeWith(triangle(), COLOR, IDENTITY, options)
      renderer.flush()
      const draws = (gl.drawArrays as unknown as { mock: { calls: unknown[][] } }).mock.calls
        .filter((c) => c[0] === TRIANGLES)
      expect(draws.length, label).toBe(2)
    }
  })
})

describe('packed/non-packed colour separation (SH-04)', () => {
  it('does not merge packed and float colour items into one group (WebGL1 mock)', () => {
    const gl = createMockWebGLContext()
    const renderer = new WebGLRenderer(gl, { projectionMatrix: IDENTITY })
    renderer.addShapeWith(triangle(), { r: 1, g: 0, b: 0, a: 1 }, IDENTITY, {})
    renderer.addShapeWith(triangle(), COLOR, IDENTITY, {
      packedColor: { r: 0, g: 1, b: 0, a: 1 },
    })
    renderer.flush()
    const draws = (gl.drawArrays as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .filter((c) => c[0] === TRIANGLES)
    expect(draws.length).toBe(2)
    const uploads = (gl.bufferData as unknown as { mock: { calls: unknown[][] } }).mock.calls
    expect(uploads.some((c) => c[1] instanceof Uint8Array && (c[1] as Uint8Array).length === 12)).toBe(true)
    expect(uploads.some((c) => c[1] instanceof Float32Array && (c[1] as Float32Array).length === 12)).toBe(true)
  })
})

describe('culling cleanup (SH-07)', () => {
  it('releases all-culled items and resets the batch queue (WebGL1 mock)', () => {
    const gl = createMockWebGLContext()
    const renderer = new WebGLRenderer(gl, { projectionMatrix: IDENTITY, culling: true })
    const cam = new Mat4x4f()
    const s = cam.source
    s[0] = 2 / 100; s[5] = 2 / 100; s[10] = -1; s[12] = -1; s[13] = -1
    renderer.setProjectionMatrix(cam)
    const far = new Float32Array([500, 500, 0, 508, 500, 0, 500, 508, 0])
    renderer.addShapeWith(far, COLOR, IDENTITY, {})
    renderer.flush()
    expect(renderer.getBatchItems().length).toBe(0)
  })
})

describe('ShaderProgram compile resource cleanup (SH-08)', () => {
  it('deletes the vertex shader when fragment compilation fails', () => {
    const gl = createMockWebGLContext() as unknown as Record<string, any>
    const shaders: object[] = []
    gl.createShader = vi.fn(() => {
      const shader = { id: shaders.length + 1 }
      shaders.push(shader)
      return shader
    })
    gl.getShaderParameter = vi.fn((shader: object) => shader === shaders[0])
    const program = new ShaderProgram(gl as unknown as GlContext)
    expect(program.compile('v', 'f')).toBe(false)
    expect(gl.deleteShader).toHaveBeenCalledTimes(2)
    expect(gl.deleteShader).toHaveBeenCalledWith(shaders[0])
    expect(gl.deleteShader).toHaveBeenCalledWith(shaders[1])
  })

  it('deletes program and shaders on link failure', () => {
    const gl = createMockWebGLContext() as unknown as Record<string, any>
    const shaders: object[] = []
    gl.createShader = vi.fn(() => {
      const shader = { id: shaders.length + 1 }
      shaders.push(shader)
      return shader
    })
    const prog = { id: 1 }
    gl.createProgram = vi.fn(() => prog)
    gl.getProgramParameter = vi.fn(() => false)
    const program = new ShaderProgram(gl as unknown as GlContext)
    expect(program.compile('v', 'f')).toBe(false)
    expect(gl.deleteProgram).toHaveBeenCalledWith(prog)
    expect(gl.deleteShader).toHaveBeenCalledTimes(2)
  })

  it('deletes the old program when recompiling', () => {
    const gl = createMockWebGLContext() as unknown as Record<string, any>
    const programs: object[] = []
    gl.createProgram = vi.fn(() => {
      const p = { id: programs.length + 1 }
      programs.push(p)
      return p
    })
    const program = new ShaderProgram(gl as unknown as GlContext)
    expect(program.compile('v1', 'f1')).toBe(true)
    expect(program.compile('v2', 'f2')).toBe(true)
    expect(gl.deleteProgram).toHaveBeenCalledWith(programs[0])
  })
})

describe('renderer destroy resource cleanup (SH-09)', () => {
  it('deletes every buffer and texture created by the constructor (WebGL1 mock)', () => {
    const gl = createMockWebGLContext() as unknown as Record<string, any>
    const renderer = new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
      speckle: { width: 1, height: 1, bytes: new Uint8Array(4) },
    })
    const createdBuffers = (gl.createBuffer as ReturnType<typeof vi.fn>).mock.results.map(
      (r: { value?: unknown }) => r.value,
    )
    const createdTextures = (gl.createTexture as ReturnType<typeof vi.fn>).mock.results.map(
      (r: { value?: unknown }) => r.value,
    )
    renderer.destroy()
    const deletedBuffers = (gl.deleteBuffer as ReturnType<typeof vi.fn>).mock.calls.map((c: unknown[]) => c[0])
    const deletedTextures = (gl.deleteTexture as ReturnType<typeof vi.fn>).mock.calls.map((c: unknown[]) => c[0])
    for (const buffer of createdBuffers) expect(deletedBuffers).toContain(buffer)
    for (const texture of createdTextures) expect(deletedTextures).toContain(texture)
  })
})

describe('InstancedRenderer vertex count (SH-06 / ADV-04)', () => {
  it('draws the base geometry vertex count, not a count derived from colorBuffer', () => {
    const gl = makeMockGl2()
    gl.drawArraysInstanced = vi.fn()
    gl.vertexAttribDivisor = vi.fn()
    const renderer = new InstancedRenderer(gl as unknown as never, IDENTITY as unknown as number[])
    renderer.setBaseGeometry(new Float32Array(18)) // 6 vertices
    renderer.addInstance({
      translation: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      color: COLOR,
    })
    renderer.flush()
    expect(gl.drawArraysInstanced).toHaveBeenCalledWith(TRIANGLES, 0, 6, 1)
    renderer.destroy()
  })
})

describe('static cache signature (SH-10 / TEX-07)', () => {
  it('rebuilds cached static streams when the item colour changes (WebGL1 mock)', () => {
    const gl = createMockWebGLContext()
    const renderer = new WebGLRenderer(gl, { projectionMatrix: IDENTITY })
    const verts = triangle()
    renderer.addShapeWith(verts, { r: 1, g: 0, b: 0, a: 1 }, IDENTITY, { staticContent: true })
    renderer.flush()
    const firstColor = (gl.bufferData as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .map((c) => c[1])
      .find((d): d is Float32Array => d instanceof Float32Array && d.length === 12)
    expect(firstColor && Array.from(firstColor.slice(0, 4))).toEqual([1, 0, 0, 1])

    ;(gl.bufferData as ReturnType<typeof vi.fn>).mockClear()
    renderer.addShapeWith(verts, { r: 0, g: 0, b: 1, a: 1 }, IDENTITY, { staticContent: true })
    renderer.flush()
    const secondColor = (gl.bufferData as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .map((c) => c[1])
      .find((d): d is Float32Array => d instanceof Float32Array && d.length === 12)
    expect(secondColor && Array.from(secondColor.slice(0, 4))).toEqual([0, 0, 1, 1])
  })

  it('keys the static cache by per-item texture identity (WebGL2 mock)', () => {
    const gl = makeMockGl2()
    const renderer = new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
    })
    const texA = {} as WebGLTexture
    const texB = {} as WebGLTexture
    const verts = triangle()
    const submit = (textures: Array<'A' | 'B'>) => {
      for (const t of textures) {
        renderer.addShapeWith(verts, COLOR, IDENTITY, {
          staticContent: true,
          texture: t === 'A' ? texA : texB,
        })
      }
      renderer.flush()
    }
    submit(['A', 'B', 'A'])
    ;(gl.bufferSubData as ReturnType<typeof vi.fn>).mockClear()
    submit(['A', 'A', 'B'])
    const texIndexUploads = gl.bufferSubData.mock.calls.filter(
      (c: unknown[]) =>
        c[0] === ARRAY_BUFFER &&
        c[2] instanceof Float32Array &&
        (c[2] as Float32Array).length === 9,
    )
    expect(texIndexUploads.length).toBe(1)
    expect(Array.from(texIndexUploads[0][2] as Float32Array)).toEqual([
      0, 0, 0, 0, 0, 0, 1, 1, 1,
    ])
  })
})

describe('batch output uniforms with post pipeline (COLOR-01)', () => {
  it('writes linear output (no sRGB/tonemap) while a post pipeline is active (WebGL2 mock)', () => {
    const gl = makeMockGl2()
    // Minimal WebGL2 surface for the post runtime.
    gl.getExtension = vi.fn(() => null)
    const renderer = new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
      colorSpace: 'srgb',
      toneMapping: 'aces',
      post: { render: () => {} },
    })
    renderer.addShapeWith(triangle(), COLOR, IDENTITY, {})
    renderer.markDirty()
    renderer.draw()
    const srgb = uniformCalls(gl, 'uniform1i', 'u_srgbOut')
    const tonemap = uniformCalls(gl, 'uniform1i', 'u_useTonemap')
    expect(srgb[srgb.length - 1][1]).toBe(0)
    expect(tonemap[tonemap.length - 1][1]).toBe(2)

    renderer.setPost(null)
    renderer.addShapeWith(triangle(), COLOR, IDENTITY, {})
    renderer.markDirty()
    renderer.draw()
    const srgb2 = uniformCalls(gl, 'uniform1i', 'u_srgbOut')
    const tonemap2 = uniformCalls(gl, 'uniform1i', 'u_useTonemap')
    expect(srgb2[srgb2.length - 1][1]).toBe(1)
    expect(tonemap2[tonemap2.length - 1][1]).toBe(1)
  })
})

describe('GL material built-in uniforms (L-04)', () => {
  it('uploads u_ground and u_sun alongside the other scene lighting values (WebGL2 mock)', () => {
    const gl = makeMockGl2()
    const renderer = new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
      lighting: {
        ambient: [0.1, 0.2, 0.3],
        ground: [0.4, 0.5, 0.6],
        sun: 1.25,
        direction: [0, 1, 0],
      },
    })
    const material = renderer.createMaterial({
      vertex: `#version 300 es
in vec3 a_position;
uniform mat4 u_viewProj;
void main() { gl_Position = u_viewProj * vec4(a_position, 1.0); }`,
      fragment: `#version 300 es
precision highp float;
out vec4 fragColor;
void main() { fragColor = vec4(1.0); }`,
      attributes: [{ name: 'a_position', components: 3 as const }],
    })!
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.markDirty()
    renderer.draw()

    const ground = uniformCalls(gl, 'uniform3f', 'u_ground')
    expect(ground.length).toBeGreaterThan(0)
    expect(ground[ground.length - 1].slice(1)).toEqual([0.4, 0.5, 0.6])
    const sun = uniformCalls(gl, 'uniform1f', 'u_sun')
    expect(sun.length).toBeGreaterThan(0)
    expect(sun[sun.length - 1][1]).toBe(1.25)
  })
})

describe('tone mapping order (L-02)', () => {
  it('applies ACES before clamping to [0,1] in both default fragment shaders', () => {
    for (const source of [DEFAULT_FRAGMENT_SHADER, DEFAULT_FRAGMENT_SHADER_ES3]) {
      const maxIdx = source.indexOf('color = max(color, 0.0)')
      const acesIdx = source.indexOf('color = (color * (2.51 * color + 0.03))')
      const clampIdx = source.indexOf('color = clamp(color, 0.0, 1.0)', acesIdx)
      expect(maxIdx).toBeGreaterThan(-1)
      expect(acesIdx).toBeGreaterThan(maxIdx)
      expect(clampIdx).toBeGreaterThan(acesIdx)
    }
  })
})

describe('material tone-mapping built-ins (L-05 / L-07)', () => {
  const MATERIAL = {
    vertex: `#version 300 es
in vec3 a_position;
uniform mat4 u_viewProj;
void main() { gl_Position = u_viewProj * vec4(a_position, 1.0); }`,
    fragment: `#version 300 es
precision highp float;
out vec4 fragColor;
void main() { fragColor = vec4(1.0); }`,
    attributes: [{ name: 'a_position', components: 3 as const }],
  }

  function drawMaterial(
    renderer: WebGLRenderer,
    options: { skipTonemap?: boolean } = {},
  ): void {
    const material = renderer.createMaterial({ ...MATERIAL, ...options })!
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.markDirty()
    renderer.draw()
  }

  it('uploads u_useTonemap = 1 (ACES) by default and 0 for toneMapping none', () => {
    const gl = makeMockGl2()
    const renderer = new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
      toneMapping: 'aces',
    })
    drawMaterial(renderer)
    let tonemap = uniformCalls(gl, 'uniform1f', 'u_useTonemap')
    expect(tonemap[tonemap.length - 1][1]).toBe(1)

    const glNone = makeMockGl2()
    const noneRenderer = new WebGLRenderer(glNone as unknown as GlContext, {
      projectionMatrix: IDENTITY,
      toneMapping: 'none',
    })
    drawMaterial(noneRenderer)
    tonemap = uniformCalls(glNone, 'uniform1f', 'u_useTonemap')
    expect(tonemap[tonemap.length - 1][1]).toBe(0)
  })

  it('uploads u_useTonemap = 2 with post or a linear output override', () => {
    const gl = makeMockGl2()
    gl.getExtension = vi.fn(() => null)
    const renderer = new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
      post: { render: () => {} },
    })
    drawMaterial(renderer)
    let tonemap = uniformCalls(gl, 'uniform1f', 'u_useTonemap')
    expect(tonemap[tonemap.length - 1][1]).toBe(2)

    const glLinear = makeMockGl2()
    const linearRenderer = new WebGLRenderer(glLinear as unknown as GlContext, {
      projectionMatrix: IDENTITY,
    })
    const material = linearRenderer.createMaterial(MATERIAL)!
    linearRenderer.renderMaterialDrawsTo(
      [{ material, vertices: triangle() }],
      Mat4x4f.identity(),
      Mat4x4f.identity(),
      null,
      8,
      8,
    )
    tonemap = uniformCalls(glLinear, 'uniform1f', 'u_useTonemap')
    expect(tonemap[tonemap.length - 1][1]).toBe(2)
  })

  it('uploads u_skipTonemap = 1 only for materials that opt out', () => {
    const gl = makeMockGl2()
    const renderer = new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
    })
    drawMaterial(renderer, { skipTonemap: true })
    let skip = uniformCalls(gl, 'uniform1f', 'u_skipTonemap')
    expect(skip[skip.length - 1][1]).toBe(1)

    drawMaterial(renderer)
    skip = uniformCalls(gl, 'uniform1f', 'u_skipTonemap')
    expect(skip[skip.length - 1][1]).toBe(0)
  })
})

describe('input colour-space contract (L-06)', () => {
  it('decodes CSS clear/fog/default lighting inputs for colorSpace srgb', () => {
    const gl = makeMockGl2()
    new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
      colorSpace: 'srgb',
      clearColor: '#808080',
      fog: { color: '#808080', density: 0.01 },
    })
    const clear = (gl.clearColor as unknown as { mock: { calls: number[][] } }).mock.calls
    const clearCall = clear[clear.length - 1]
    expect(clearCall[0]).toBeCloseTo(0.21586, 4)
    expect(clearCall[1]).toBeCloseTo(0.21586, 4)
    expect(clearCall[2]).toBeCloseTo(0.21586, 4)

    const fog = uniformCalls(gl, 'uniform3f', 'u_fogColor')
    const fogCall = fog[fog.length - 1]
    expect(fogCall[1]).toBeCloseTo(0.21586, 4)

    const ambient = uniformCalls(gl, 'uniform3f', 'u_ambient')
    const ambientCall = ambient[ambient.length - 1]
    expect(ambientCall[1]).toBeCloseTo(srgbToLinearChannel(0.66), 6)
    expect(ambientCall[2]).toBeCloseTo(srgbToLinearChannel(0.7), 6)
    expect(ambientCall[3]).toBeCloseTo(srgbToLinearChannel(0.76), 6)
    const ground = uniformCalls(gl, 'uniform3f', 'u_ground')
    expect(ground[ground.length - 1][1]).toBeCloseTo(srgbToLinearChannel(0.66), 6)
  })

  it('leaves CSS inputs untouched for the default linear colour space', () => {
    const gl = makeMockGl2()
    new WebGLRenderer(gl as unknown as GlContext, {
      projectionMatrix: IDENTITY,
      clearColor: '#808080',
      fog: { color: '#808080', density: 0.01 },
    })
    const clear = (gl.clearColor as unknown as { mock: { calls: number[][] } }).mock.calls
    const clearCall = clear[clear.length - 1]
    expect(clearCall[0]).toBeCloseTo(128 / 255, 6)

    const fog = uniformCalls(gl, 'uniform3f', 'u_fogColor')
    expect(fog[fog.length - 1][1]).toBeCloseTo(128 / 255, 6)
    const ambient = uniformCalls(gl, 'uniform3f', 'u_ambient')
    const ambientCall = ambient[ambient.length - 1]
    expect(ambientCall.slice(1)).toEqual([0.66, 0.7, 0.76])
  })
})
