import { describe, expect, it, vi } from 'vitest'
import { WebGLRenderer } from '../index'
import { createMockWebGLContext } from '../../../test-utils'

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

function createWebGL2Mock() {
  const gl = createMockWebGLContext() as unknown as Record<string, unknown>
  gl.createVertexArray = vi.fn(() => ({}))
  gl.bindVertexArray = vi.fn()
  gl.deleteVertexArray = vi.fn()
  gl.getUniformBlockIndex = vi.fn(() => 0)
  gl.uniformBlockBinding = vi.fn()
  gl.bindBufferBase = vi.fn()
  gl.uniform1iv = vi.fn()
  gl.blendFuncSeparate = vi.fn()
  gl.UNIFORM_BUFFER = 0x8a11
  return gl
}

const MATERIAL = {
  vertex: `#version 300 es
in vec3 a_position;
uniform mat4 u_viewProj;
void main() { gl_Position = u_viewProj * vec4(a_position, 1.0); }`,
  fragment: `#version 300 es
precision highp float;
out vec4 fragColor;
void main() { fragColor = vec4(1.0, 0.0, 0.0, 0.5); }`,
  attributes: [{ name: 'a_position', components: 3 as const }],
}

function triangle(): Float32Array {
  return new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
}

function setup() {
  const gl = createWebGL2Mock()
  const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
  // The constructor's setupWebGL enables blending once; clear it so the test
  // observes only the material pass.
  ;(gl.enable as ReturnType<typeof vi.fn>).mockClear()
  ;(gl.disable as ReturnType<typeof vi.fn>).mockClear()
  ;(gl.blendFunc as ReturnType<typeof vi.fn>).mockClear()
  ;(gl.blendFuncSeparate as ReturnType<typeof vi.fn>).mockClear()
  return { gl, renderer }
}

function blendCalls(gl: Record<string, unknown>): { enabled: boolean; disabled: boolean; funcs: unknown[][]; separate: unknown[][] } {
  const enable = gl.enable as unknown as { mock: { calls: unknown[][] } }
  const disable = gl.disable as unknown as { mock: { calls: unknown[][] } }
  const blendFunc = gl.blendFunc as unknown as { mock: { calls: unknown[][] } }
  const blendFuncSeparate = gl.blendFuncSeparate as unknown as { mock: { calls: unknown[][] } }
  const BLEND = 0x0be2
  return {
    enabled: enable.mock.calls.some(([cap]) => cap === BLEND),
    disabled: disable.mock.calls.some(([cap]) => cap === BLEND),
    funcs: blendFunc.mock.calls,
    separate: blendFuncSeparate.mock.calls,
  }
}

describe('material pass blending', () => {
  it('keeps opaque normal-blend materials unblended', () => {
    const { gl, renderer } = setup()
    const material = renderer.createMaterial(MATERIAL)!
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    const calls = blendCalls(gl)
    expect(calls.enabled).toBe(false)
    expect(calls.funcs.length).toBe(0)
  })

  it('enables standard alpha blending for transparent normal-blend materials', () => {
    const { gl, renderer } = setup()
    const material = renderer.createMaterial({ ...MATERIAL, transparent: true })!
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    const calls = blendCalls(gl)
    expect(calls.enabled).toBe(true)
    // separate(srcRGB, dstRGB, srcAlpha, dstAlpha)
    expect(calls.separate).toContainEqual([0x0302, 0x0303, 1, 0x0303])
  })

  it('keeps non-normal blend modes working', () => {
    const { gl, renderer } = setup()
    const material = renderer.createMaterial({ ...MATERIAL, blend: 'additive' })!
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    const calls = blendCalls(gl)
    expect(calls.enabled).toBe(true)
    expect(calls.separate).toContainEqual([0x0302, 1, 1, 1])
  })

  it('disables blending again for an opaque draw after a transparent one', () => {
    const { gl, renderer } = setup()
    const transparent = renderer.createMaterial({ ...MATERIAL, transparent: true })!
    const opaque = renderer.createMaterial(MATERIAL)!
    renderer.drawMaterial({ material: transparent, vertices: triangle(), order: 0 })
    renderer.drawMaterial({ material: opaque, vertices: triangle(), order: 1 })
    renderer.draw()

    const calls = blendCalls(gl)
    expect(calls.enabled).toBe(true)
    expect(calls.disabled).toBe(true)
  })

  it('uses standard screen blending (ONE, ONE_MINUS_SRC_COLOR) with separate alpha factors', () => {
    const { gl, renderer } = setup()
    const material = renderer.createMaterial({ ...MATERIAL, blend: 'screen' })!
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    const calls = blendCalls(gl)
    // screen: ONE, ONE_MINUS_SRC_COLOR, ONE, ONE_MINUS_SRC_COLOR
    expect(calls.separate).toContainEqual([1, 0x0307, 1, 0x0307])
  })

  it('swaps the source RGB factor for premultiplied-alpha materials', () => {
    const { gl, renderer } = setup()
    const material = renderer.createMaterial({ ...MATERIAL, transparent: true, premultiplied: true })!
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    const calls = blendCalls(gl)
    expect(calls.separate).toContainEqual([1, 0x0303, 1, 0x0303])
  })
})
