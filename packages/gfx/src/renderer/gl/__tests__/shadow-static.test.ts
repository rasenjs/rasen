import { describe, expect, it, vi } from 'vitest'
import { Mat4x4f } from '@rasenjs/math'
import { ShadowRenderer, type ShadowItem } from '../shadow'
import { createMockWebGLContext } from '../../../test-utils'

/**
 * The depth pass used to re-transform and re-upload every caster every frame.
 * Static casters (a baked world) now keep their world-space buffer resident:
 * only the dynamic casters are uploaded per frame.
 */
describe('ShadowRenderer static casters', () => {
  function setup() {
    const base = createMockWebGLContext() as unknown as Record<string, unknown>
    const gl: Record<string, unknown> = {
      ...base,
      createFramebuffer: vi.fn(() => ({})),
      bindFramebuffer: vi.fn(),
      framebufferTexture2D: vi.fn(),
      checkFramebufferStatus: vi.fn(() => 0x8cd5),
      drawBuffers: vi.fn(),
      readBuffer: vi.fn(),
      colorMask: vi.fn(),
      deleteFramebuffer: vi.fn(),
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      NONE: 0,
      DEPTH_COMPONENT24: 0x81a6,
      DEPTH_COMPONENT: 0x1902,
      UNSIGNED_INT: 0x1405,
    }
    const renderer = new ShadowRenderer(gl as never)
    return { gl, renderer }
  }

  const triangle = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
  const light = Mat4x4f.identity()

  function item(staticContent: boolean, transform = Mat4x4f.identity()): ShadowItem {
    return { vertices: triangle, transform, staticContent }
  }

  it('uploads a static caster once across frames', () => {
    const { gl, renderer } = setup()
    const items = [item(true)]

    renderer.render(items, light)
    const afterFirst = (gl.bufferData as ReturnType<typeof vi.fn>).mock.calls.length
    renderer.render(items, light)
    renderer.render(items, light)

    expect(afterFirst).toBe(1)
    expect((gl.bufferData as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1)
  })

  it('re-uploads a static caster when its transform changes', () => {
    const { gl, renderer } = setup()
    renderer.render([item(true)], light)
    renderer.render([item(true, Mat4x4f.translate(1, 0, 0))], light)

    expect((gl.bufferData as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2)
  })

  it('uploads dynamic casters every frame', () => {
    const { gl, renderer } = setup()
    const items = [item(false)]

    renderer.render(items, light)
    renderer.render(items, light)

    expect((gl.bufferData as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2)
  })

  it('draws static and dynamic casters in separate calls', () => {
    const { gl, renderer } = setup()
    renderer.render([item(true), item(false)], light)

    expect((gl.drawArrays as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2)
  })
})
