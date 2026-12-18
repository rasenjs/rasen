import { describe, expect, it, vi } from 'vitest'
import { Mat4x4f } from '@rasenjs/math'
import { WebGLRenderer } from '../index'
import type { PostContext, PostFrameInfo, PostPipeline } from '../post'
import { createMockWebGLContext } from '../../../test-utils'

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

function createWebGL2Mock() {
  const gl = createMockWebGLContext() as unknown as Record<string, unknown>
  const uniformNames = new Map<object, string>()
  gl.createVertexArray = vi.fn(() => ({}))
  gl.bindVertexArray = vi.fn()
  gl.deleteVertexArray = vi.fn()
  gl.getUniformBlockIndex = vi.fn(() => 0)
  gl.uniformBlockBinding = vi.fn()
  gl.bindBufferBase = vi.fn()
  gl.uniform1iv = vi.fn()
  gl.UNIFORM_BUFFER = 0x8a11
  gl.drawBuffers = vi.fn()
  gl.readBuffer = vi.fn()
  gl.colorMask = vi.fn()
  gl.NONE = 0
  gl.getExtension = vi.fn((name: string) => (name === 'EXT_color_buffer_float' ? {} : null))
  gl.getUniformLocation = vi.fn((_program: unknown, name: string) => {
    const location = { name }
    uniformNames.set(location, name)
    return location
  })
  return { gl, uniformNames }
}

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

const UNIFORM_MATERIAL = {
  ...MATERIAL,
  uniforms: [
    { name: 'u_tint', type: 'vec3' as const },
    { name: 'u_roughness', type: 'float' as const },
  ],
  fragment: `#version 300 es
precision highp float;
uniform vec3 u_tint;
uniform float u_roughness;
out vec4 fragColor;
void main() { fragColor = vec4(u_tint, u_roughness); }`,
}

function triangle(): Float32Array {
  return new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
}

function quad(): Float32Array {
  return new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0])
}

function hex(): Float32Array {
  return new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, -1, 1, 0, -1, 0, 0])
}

describe('material program sharing', () => {
  it('compiles one program for materials with the same source pair and refcounts it', () => {
    const { gl } = createWebGL2Mock()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    const createProgram = gl.createProgram as unknown as { mock: { calls: unknown[] } }
    const deleteProgram = gl.deleteProgram as unknown as { mock: { calls: unknown[] } }
    const beforeCreate = createProgram.mock.calls.length
    const beforeDelete = deleteProgram.mock.calls.length

    const a = renderer.createMaterial(MATERIAL)!
    const b = renderer.createMaterial(MATERIAL)!
    expect(createProgram.mock.calls.length).toBe(beforeCreate + 1)

    renderer.destroyMaterial(a)
    expect(deleteProgram.mock.calls.length).toBe(beforeDelete)
    renderer.destroyMaterial(b)
    expect(deleteProgram.mock.calls.length).toBe(beforeDelete + 1)
  })

  it('compiles a separate program for a different fragment source', () => {
    const { gl } = createWebGL2Mock()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    const createProgram = gl.createProgram as unknown as { mock: { calls: unknown[] } }
    const before = createProgram.mock.calls.length

    renderer.createMaterial(MATERIAL)
    renderer.createMaterial({
      ...MATERIAL,
      fragment: `#version 300 es
precision highp float;
out vec4 fragColor;
void main() { fragColor = vec4(0.0, 1.0, 0.0, 1.0); }`,
    })
    expect(createProgram.mock.calls.length).toBe(before + 2)
  })
})

describe('material VAO path', () => {
  it('binds one VAO per material instead of setting attributes per draw', () => {
    const { gl } = createWebGL2Mock()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    const createVertexArray = gl.createVertexArray as unknown as { mock: { calls: unknown[] } }
    const bindVertexArray = gl.bindVertexArray as unknown as { mock: { calls: unknown[][] } }
    const vertexAttribPointer = gl.vertexAttribPointer as unknown as { mock: { calls: unknown[] } }
    const enableVertexAttribArray = gl.enableVertexAttribArray as unknown as { mock: { calls: unknown[] } }
    const beforeVao = createVertexArray.mock.calls.length
    const beforePointer = vertexAttribPointer.mock.calls.length
    const beforeEnable = enableVertexAttribArray.mock.calls.length

    const material = renderer.createMaterial(MATERIAL)!
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    expect(createVertexArray.mock.calls.length).toBe(beforeVao + 1)
    expect(vertexAttribPointer.mock.calls.length).toBe(beforePointer + 1)
    expect(enableVertexAttribArray.mock.calls.length).toBe(beforeEnable + 1)
    expect(bindVertexArray.mock.calls.some(([vao]) => vao !== null)).toBe(true)
  })
})

describe('material uniform caching', () => {
  it('skips unchanged material uniforms and uploads frame constants once per program per pass', () => {
    const { gl, uniformNames } = createWebGL2Mock()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    const material = renderer.createMaterial(UNIFORM_MATERIAL)!
    const shared = renderer.createMaterial(UNIFORM_MATERIAL)!
    const uniform3fv = gl.uniform3fv as unknown as { mock: { calls: unknown[][] } }
    const uniform1f = gl.uniform1f as unknown as { mock: { calls: unknown[][] } }
    const uniformMatrix4fv = gl.uniformMatrix4fv as unknown as { mock: { calls: unknown[][] } }
    const nameOf = (loc: unknown): string | undefined => uniformNames.get(loc as object)

    const values = { u_tint: [1, 0, 0], u_roughness: 0.5 }
    renderer.drawMaterial({ material, vertices: triangle(), uniforms: values })
    renderer.drawMaterial({ material: shared, vertices: triangle(), uniforms: values })
    renderer.draw()

    const tintCalls = () => uniform3fv.mock.calls.filter(([loc]) => nameOf(loc) === 'u_tint').length
    const roughCalls = () => uniform1f.mock.calls.filter(([loc]) => nameOf(loc) === 'u_roughness').length
    const viewProjCalls = () =>
      uniformMatrix4fv.mock.calls.filter(([loc]) => nameOf(loc) === 'u_viewProj').length

    expect(tintCalls()).toBe(1)
    expect(roughCalls()).toBe(1)
    expect(viewProjCalls()).toBe(1)

    // Same values next frame: no material uniform uploads.
    renderer.drawMaterial({ material, vertices: triangle(), uniforms: values })
    renderer.markDirty()
    renderer.draw()
    expect(tintCalls()).toBe(1)
    expect(roughCalls()).toBe(1)
    // Frame constants are re-uploaded once for the new pass.
    expect(viewProjCalls()).toBe(2)

    // Changed value: uploaded again.
    renderer.drawMaterial({ material, vertices: triangle(), uniforms: { u_tint: [0, 1, 0], u_roughness: 0.5 } })
    renderer.markDirty()
    renderer.draw()
    expect(tintCalls()).toBe(2)
    expect(roughCalls()).toBe(1)
  })
})

describe('material draw sorting', () => {
  it('draws opaque materials before transparent ones while preserving order within groups', () => {
    const { gl } = createWebGL2Mock()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    const drawArrays = gl.drawArrays as unknown as { mock: { calls: unknown[][] } }
    const opaque = renderer.createMaterial(MATERIAL)!
    const transparent = renderer.createMaterial({ ...MATERIAL, transparent: true })!
    const transparent2 = renderer.createMaterial({ ...MATERIAL, transparent: true })!

    renderer.drawMaterial({ material: transparent, vertices: quad() })
    renderer.drawMaterial({ material: opaque, vertices: triangle() })
    renderer.drawMaterial({ material: transparent2, vertices: hex() })
    const before = drawArrays.mock.calls.length
    renderer.draw()

    const counts = drawArrays.mock.calls.slice(before).map((call) => call[2])
    expect(counts).toEqual([3, 4, 6])
  })
})

describe('shadow map cadence', () => {
  it('renders the shadow map every other frame and exposes the previous map to post', () => {
    const { gl } = createWebGL2Mock()
    const frames: PostFrameInfo[] = []
    const pipeline: PostPipeline = { render: (_ctx, frame) => frames.push(frame) }
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY, post: pipeline })
    frames.length = 0
    renderer.enableShadows(Mat4x4f.identity())
    const material = renderer.createMaterial(MATERIAL)!
    const drawArrays = gl.drawArrays as unknown as { mock: { calls: unknown[][] } }

    const frameDraws = () => {
      const before = drawArrays.mock.calls.length
      renderer.drawMaterial({ material, vertices: triangle(), castShadow: true })
      renderer.markDirty()
      renderer.draw()
      return drawArrays.mock.calls.length - before
    }

    expect(frameDraws()).toBe(2) // shadow + material
    expect(frames[0].shadowMap).not.toBeNull()
    expect(frameDraws()).toBe(1) // shadow skipped, material only
    expect(frames[1].shadowMap).not.toBeNull()
    expect(frameDraws()).toBe(2)
  })

  it('updates the shadow map every frame when opted in', () => {
    const { gl } = createWebGL2Mock()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    renderer.setShadowUpdateEveryFrame(true)
    renderer.enableShadows(Mat4x4f.identity())
    const material = renderer.createMaterial(MATERIAL)!
    const drawArrays = gl.drawArrays as unknown as { mock: { calls: unknown[][] } }

    const frameDraws = () => {
      const before = drawArrays.mock.calls.length
      renderer.drawMaterial({ material, vertices: triangle(), castShadow: true })
      renderer.markDirty()
      renderer.draw()
      return drawArrays.mock.calls.length - before
    }

    expect(frameDraws()).toBe(2)
    expect(frameDraws()).toBe(2)
    expect(frameDraws()).toBe(2)
  })
})

describe('post program cache', () => {
  it('caches programs by fragment and defines key', () => {
    const { gl } = createWebGL2Mock()
    const createProgram = gl.createProgram as unknown as { mock: { calls: unknown[] } }
    const fragment = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
void main() { fragColor = vec4(vUv, 0.0, 1.0); }`
    const pipeline: PostPipeline = {
      render: (ctx: PostContext) => {
        ctx.drawPass({ fragment, defines: { A: 1 } })
        ctx.drawPass({ fragment, defines: { A: 1 } })
        ctx.drawPass({ fragment, defines: { A: 2 } })
      },
    }
    const before = createProgram.mock.calls.length
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY, post: pipeline })
    // Default shader program + two distinct defines keys → three programs.
    expect(createProgram.mock.calls.length).toBe(before + 3)
    renderer.markDirty()
    renderer.draw()
    expect(createProgram.mock.calls.length).toBe(before + 3)
  })
})
