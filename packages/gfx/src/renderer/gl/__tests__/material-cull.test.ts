import { describe, expect, it, vi } from 'vitest'
import { WebGLRenderer } from '../index'
import { createMockWebGLContext } from '../../../test-utils'

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const CULL_FACE = 0x0b44

function createWebGL2Mock() {
  const gl = createMockWebGLContext() as unknown as Record<string, unknown>
  gl.createVertexArray = vi.fn(() => ({}))
  gl.bindVertexArray = vi.fn()
  gl.deleteVertexArray = vi.fn()
  gl.getUniformBlockIndex = vi.fn(() => 0)
  gl.uniformBlockBinding = vi.fn()
  gl.bindBufferBase = vi.fn()
  gl.uniform1iv = vi.fn()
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
void main() { fragColor = vec4(1.0); }`,
  attributes: [{ name: 'a_position', components: 3 as const }],
}

function triangle(): Float32Array {
  return new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
}

function setup() {
  const gl = createWebGL2Mock()
  const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
  const events: string[] = []
  const enable = gl.enable as ReturnType<typeof vi.fn>
  const disable = gl.disable as ReturnType<typeof vi.fn>
  const drawArrays = gl.drawArrays as ReturnType<typeof vi.fn>
  enable.mockImplementation((cap: number) => {
    if (cap === CULL_FACE) events.push('enable-cull')
  })
  disable.mockImplementation((cap: number) => {
    if (cap === CULL_FACE) events.push('disable-cull')
  })
  drawArrays.mockImplementation(() => {
    events.push('draw')
  })
  return { gl, renderer, events }
}

describe('material pass cull state', () => {
  it('enables culling for cull: back and restores it at the end of the pass', () => {
    const { renderer, events } = setup()
    const material = renderer.createMaterial({ ...MATERIAL, cull: 'back' })!
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    expect(events).toEqual(['enable-cull', 'draw', 'disable-cull'])
  })

  it('never enables culling for cull: none', () => {
    const { renderer, events } = setup()
    const material = renderer.createMaterial({ ...MATERIAL, cull: 'none' })!
    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    expect(events).toEqual(['draw'])
  })

  it('disables culling for a cull: none draw after a cull: back draw', () => {
    const { renderer, events } = setup()
    const back = renderer.createMaterial({ ...MATERIAL, cull: 'back' })!
    const none = renderer.createMaterial({ ...MATERIAL, cull: 'none' })!
    renderer.drawMaterial({ material: back, vertices: triangle(), order: 0 })
    renderer.drawMaterial({ material: none, vertices: triangle(), order: 1 })
    renderer.draw()

    expect(events).toEqual(['enable-cull', 'draw', 'disable-cull', 'draw'])
  })
})
