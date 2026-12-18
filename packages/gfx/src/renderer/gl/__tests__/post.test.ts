import { describe, expect, it, vi } from 'vitest'
import { WebGLRenderer } from '../index'
import type { PostContext, PostFrameInfo, PostPipeline } from '../post'
import { createMockWebGLContext } from '../../../test-utils'

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** The shared mock is WebGL1-shaped on purpose; post needs the WebGL2 surface. */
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
  gl.getExtension = vi.fn((name: string) => (name === 'EXT_color_buffer_float' ? {} : null))
  return gl
}

describe('post-processing pipeline', () => {
  it('leaves the direct-to-canvas path untouched when no pipeline is installed', () => {
    const gl = createWebGL2Mock()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY })
    const bindFramebuffer = gl.bindFramebuffer as unknown as { mock: { calls: unknown[] } }

    renderer.draw()

    expect(bindFramebuffer.mock.calls.length).toBe(0)
    expect(renderer.getPost()).toBeNull()
  })

  it('renders the scene into an offscreen target and runs the pipeline', () => {
    const gl = createWebGL2Mock()
    const render = vi.fn()
    const pipeline: PostPipeline = { render }
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY, post: pipeline })
    const bindFramebuffer = gl.bindFramebuffer as unknown as { mock: { calls: unknown[][] } }

    renderer.draw()

    expect(render).toHaveBeenCalledTimes(1)
    const [ctx, frame] = render.mock.calls[0] as [PostContext, PostFrameInfo]
    expect(ctx.sceneColor.width).toBe(800)
    expect(ctx.sceneColor.height).toBe(600)
    expect(ctx.sceneDepth).toBeTruthy()
    expect(frame.width).toBe(800)
    expect(frame.height).toBe(600)
    // The scene target was bound before the pipeline ran, then the canvas.
    expect(bindFramebuffer.mock.calls.some((call) => call[1] === ctx.sceneColor.framebuffer)).toBe(true)
    expect(bindFramebuffer.mock.calls[bindFramebuffer.mock.calls.length - 1][1]).toBeNull()
  })

  it('accepts a pipeline factory and exposes it through getPost', () => {
    const gl = createWebGL2Mock()
    const pipeline: PostPipeline = { render: vi.fn() }
    const factory = vi.fn(() => pipeline)
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY, post: factory })

    expect(factory).toHaveBeenCalledTimes(1)
    expect(renderer.getPost()).toBe(pipeline)
  })

  it('setPost(null) restores the direct path', () => {
    const gl = createWebGL2Mock()
    const render = vi.fn()
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY, post: { render } })
    renderer.draw()
    expect(render).toHaveBeenCalledTimes(1)

    renderer.setPost(null)
    renderer.draw()
    expect(render).toHaveBeenCalledTimes(1)
    expect(renderer.getPost()).toBeNull()
  })

  it('reads RGBA8 targets as UNSIGNED_BYTE and normalizes (ADV-10)', () => {
    const gl = createWebGL2Mock()
    let ctxRef: PostContext | null = null
    const pipeline: PostPipeline = {
      render(ctx) {
        ctxRef = ctx
      },
    }
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY, post: pipeline })
    renderer.draw()
    const target = ctxRef!.createTarget({ format: 'rgba8', width: 1, height: 1 })
    const readPixels = gl.readPixels as unknown as ReturnType<typeof vi.fn>
    readPixels.mockImplementation((...args: unknown[]) => {
      const out = args[6]
      if (out instanceof Uint8Array) out.set([128, 0, 255, 255])
    })
    readPixels.mockClear()

    const pixel = ctxRef!.readPixel(target, 0, 0)
    expect(readPixels).toHaveBeenCalledWith(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, expect.any(Uint8Array))
    expect(pixel).toEqual([128 / 255, 0, 1, 1])
  })

  it('declares explicit attribute locations in the fullscreen vertex shader (ADV-09)', () => {
    const gl = createWebGL2Mock()
    const sources: string[] = []
    const shaderSource = gl.shaderSource as unknown as ReturnType<typeof vi.fn>
    shaderSource.mockImplementation((_shader: unknown, source: string) => {
      sources.push(source)
    })
    const pipeline: PostPipeline = {
      render(ctx) {
        ctx.drawPass({
          fragment: `#version 300 es
precision highp float;
out vec4 fragColor;
void main() { fragColor = vec4(1.0); }`,
        })
      },
    }
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY, post: pipeline })
    renderer.draw()

    expect(
      sources.some(
        (source) =>
          source.includes('layout(location = 0) in vec2 a_position') &&
          source.includes('layout(location = 1) in vec2 a_uv'),
      ),
    ).toBe(true)
  })

  it('disables a failing pipeline instead of taking the frame down', () => {
    const gl = createWebGL2Mock()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const render = vi.fn(() => {
      throw new Error('boom')
    })
    const renderer = new WebGLRenderer(gl as never, { projectionMatrix: IDENTITY, post: { render } })

    expect(() => renderer.draw()).not.toThrow()
    expect(renderer.getPost()).toBeNull()
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })
})
