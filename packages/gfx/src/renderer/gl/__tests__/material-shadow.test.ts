import { describe, expect, it, vi } from 'vitest'
import { Mat4x4f } from '@rasenjs/math'
import { WebGLRenderer } from '../index'
import { ShadowRenderer } from '../shadow'
import type { PostFrameInfo, PostPipeline } from '../post'
import { createMockWebGLContext } from '../../../test-utils'

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** WebGL2-shaped mock with shadow-pass support and named uniform locations. */
function createShadowMock() {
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

const SHADOW_MATERIAL = {
  ...MATERIAL,
  uniforms: [{ name: 'u_useShadow', type: 'float' as const }],
  fragment: `#version 300 es
precision highp float;
uniform sampler2D u_shadowMap;
uniform mat4 u_shadowMatrix;
uniform float u_useShadow;
out vec4 fragColor;
void main() { fragColor = vec4(u_useShadow, 0.0, 0.0, 1.0); }`,
}

function triangle(): Float32Array {
  return new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
}

describe('material shadow casting', () => {
  it('extracts positions from interleaved buffers using stride and offset', () => {
    const { gl } = createShadowMock()
    const renderer = new ShadowRenderer(gl as never)
    const bufferData = gl.bufferData as unknown as { mock: { calls: unknown[][] } }

    // stride 8: position(3) + normal(3) + uv(2)
    const interleaved = new Float32Array([
      1, 2, 3, 0, 1, 0, 0, 0,
      4, 5, 6, 0, 1, 0, 1, 0,
      7, 8, 9, 0, 1, 0, 0, 1,
    ])
    renderer.render([{ vertices: interleaved, transform: Mat4x4f.identity(), stride: 8, positionOffset: 0 }], Mat4x4f.identity())
    const uploaded = bufferData.mock.calls[0][1] as Float32Array
    expect(Array.from(uploaded)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])

    // position after a 3-float normal: stride 6, offset 3
    const normalFirst = new Float32Array([
      0, 1, 0, 10, 20, 30,
      0, 1, 0, 40, 50, 60,
      0, 1, 0, 70, 80, 90,
    ])
    renderer.render([{ vertices: normalFirst, transform: Mat4x4f.identity(), stride: 6, positionOffset: 3 }], Mat4x4f.identity())
    const uploaded2 = bufferData.mock.calls[1][1] as Float32Array
    expect(Array.from(uploaded2)).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90])
  })

  it('does not cast by default and casts when castShadow is set', () => {
    const { gl } = createShadowMock()
    const draws = (gl.drawArrays as unknown as { mock: { calls: unknown[][] } }).mock.calls
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    renderer.enableShadows(Mat4x4f.identity())
    const material = renderer.createMaterial(MATERIAL)!

    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.markDirty()
    renderer.draw()
    expect(draws.length).toBe(1) // material pass only

    renderer.drawMaterial({ material, vertices: triangle(), castShadow: true })
    renderer.markDirty()
    renderer.draw()
    expect(draws.length).toBe(3) // shadow pass + material pass
  })

  it('exposes the shadow map and matrix to the post pipeline', () => {
    const { gl } = createShadowMock()
    const frames: PostFrameInfo[] = []
    const pipeline: PostPipeline = { render: (_ctx, frame) => frames.push(frame) }
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY, post: pipeline })
    // The constructor's initial redraw already ran the pipeline once.
    frames.length = 0
    const shadowMatrix = Mat4x4f.translate(1, 2, 3)
    renderer.enableShadows(shadowMatrix)
    const material = renderer.createMaterial(MATERIAL)!

    renderer.drawMaterial({ material, vertices: triangle(), castShadow: true })
    renderer.markDirty()
    renderer.draw()
    expect(frames[0].shadowMap).not.toBeNull()
    expect(frames[0].shadowMatrix).toBe(shadowMatrix)

    // No casters this frame: the shadow map is not exposed.
    renderer.markDirty()
    renderer.draw()
    expect(frames[1].shadowMap).toBeNull()
    expect(frames[1].shadowMatrix).toBeNull()
  })
})

describe('material shadow receiving', () => {
  it('binds the shadow map, matrix and useShadow flag to the material program', () => {
    const { gl, uniformNames } = createShadowMock()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    const shadowMatrix = Mat4x4f.translate(4, 5, 6)
    renderer.enableShadows(shadowMatrix)
    const material = renderer.createMaterial(SHADOW_MATERIAL)!

    const uniform1i = gl.uniform1i as unknown as { mock: { calls: unknown[][] } }
    const uniform1f = gl.uniform1f as unknown as { mock: { calls: unknown[][] } }
    const uniformMatrix4fv = gl.uniformMatrix4fv as unknown as { mock: { calls: unknown[][] } }

    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    const nameOf = (loc: unknown): string | undefined => uniformNames.get(loc as object)
    expect(uniform1i.mock.calls.some(([loc, value]) => nameOf(loc) === 'u_shadowMap' && value === 15)).toBe(true)
    expect(
      uniformMatrix4fv.mock.calls.some(
        ([loc, _transpose, value]) => nameOf(loc) === 'u_shadowMatrix' && value === shadowMatrix.source,
      ),
    ).toBe(true)
    expect(uniform1f.mock.calls.some(([loc, value]) => nameOf(loc) === 'u_useShadow' && value === 1)).toBe(true)
  })

  it('sets u_useShadow to 0 when shadows are disabled', () => {
    const { gl, uniformNames } = createShadowMock()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    const material = renderer.createMaterial(SHADOW_MATERIAL)!
    const uniform1f = gl.uniform1f as unknown as { mock: { calls: unknown[][] } }

    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    const nameOf = (loc: unknown): string | undefined => uniformNames.get(loc as object)
    expect(uniform1f.mock.calls.some(([loc, value]) => nameOf(loc) === 'u_useShadow' && value === 0)).toBe(true)
  })

  it('supports the bool u_useShadow form without a uniform declaration', () => {
    const { gl, uniformNames } = createShadowMock()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    renderer.enableShadows(Mat4x4f.identity())
    const material = renderer.createMaterial({
      ...MATERIAL,
      fragment: `#version 300 es
precision highp float;
uniform sampler2D u_shadowMap;
uniform mat4 u_shadowMatrix;
uniform bool u_useShadow;
out vec4 fragColor;
void main() { fragColor = vec4(u_useShadow ? 1.0 : 0.0, 0.0, 0.0, 1.0); }`,
    })!
    const uniform1i = gl.uniform1i as unknown as { mock: { calls: unknown[][] } }

    renderer.drawMaterial({ material, vertices: triangle() })
    renderer.draw()

    const nameOf = (loc: unknown): string | undefined => uniformNames.get(loc as object)
    expect(uniform1i.mock.calls.some(([loc, value]) => nameOf(loc) === 'u_useShadow' && value === 1)).toBe(true)
  })
})
