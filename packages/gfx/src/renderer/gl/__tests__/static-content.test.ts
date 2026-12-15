import { describe, expect, it } from 'vitest'
import { WebGLRenderer } from '../index'
import { createMockWebGLContext } from '../../../test-utils'

/**
 * `staticContent` is what lets a baked mesh (a track chunk, a terrain patch)
 * skip the per-frame CPU transform pass. It only works if the flag reaches the
 * batch item — `addShapeWith` used to hardcode `false` and silently drop it.
 */
describe('static content', () => {
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

  it('reaches the batch item through addShapeWith', () => {
    const gl = createMockWebGLContext() as unknown as WebGLRenderingContext
    const renderer = new WebGLRenderer(gl, { projectionMatrix: identity as unknown as number[] })
    const triangle = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])

    renderer.addShapeWith(triangle, { r: 1, g: 1, b: 1, a: 1 }, identity, { staticContent: true })
    renderer.addShapeWith(triangle, { r: 1, g: 1, b: 1, a: 1 }, identity, {})

    const items = renderer.getBatchItems()
    expect(items[0].staticContent).toBe(true)
    expect(items[1].staticContent).toBe(false)
  })
})
