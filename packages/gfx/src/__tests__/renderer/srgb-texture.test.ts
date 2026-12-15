import { describe, it, expect } from 'vitest'
import { createTexture } from '../../utils'
import { createMockWebGLContext } from '../../test-utils'

const SRGB8_ALPHA8 = 0x8c43

function rawSource() {
  return { width: 2, height: 2, bytes: new Uint8Array(16) }
}

describe('TextureOptions.srgb', () => {
  it('uploads as SRGB8_ALPHA8 when srgb is set and the context supports it', () => {
    const gl = createMockWebGLContext() as unknown as Record<string, any>
    gl.SRGB8_ALPHA8 = SRGB8_ALPHA8
    createTexture(gl as never, rawSource(), { srgb: true })
    expect(gl.texImage2D.mock.calls[0][2]).toBe(SRGB8_ALPHA8)
  })

  it('keeps the linear RGBA upload when srgb is not set', () => {
    const gl = createMockWebGLContext() as unknown as Record<string, any>
    gl.SRGB8_ALPHA8 = SRGB8_ALPHA8
    createTexture(gl as never, rawSource())
    expect(gl.texImage2D.mock.calls[0][2]).toBe(gl.RGBA)
  })

  it('falls back to RGBA on a WebGL1 context without SRGB8_ALPHA8', () => {
    const gl = createMockWebGLContext() as unknown as Record<string, any>
    createTexture(gl as never, rawSource(), { srgb: true })
    expect(gl.texImage2D.mock.calls[0][2]).toBe(gl.RGBA)
  })

  it('caches sRGB and linear uploads of the same source separately', () => {
    const gl = createMockWebGLContext() as unknown as Record<string, any>
    gl.SRGB8_ALPHA8 = SRGB8_ALPHA8
    const src = rawSource()
    const linear = createTexture(gl as never, src)
    const srgb = createTexture(gl as never, src, { srgb: true })
    expect(srgb).not.toBe(linear)
    expect(gl.texImage2D.mock.calls.length).toBe(2)
  })
})
