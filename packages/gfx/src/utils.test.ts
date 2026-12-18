/**
 * Utils tests
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { ref } from '@vue/reactivity'
import {
  parseColor,
  linearizeColor,
  createTexture,
  deleteCachedTexture,
  invalidateTextureCache,
  createIdentityMatrix, 
  createTranslationMatrix,
  createScaleMatrix,
  createRotationMatrix,
  createOrthoMatrix,
  unref
} from './utils'
import { createMockWebGLContext } from './test-utils'
import { useReactiveRuntime } from '@rasenjs/reactive-vue'
import type { MaybeRef } from './types'

describe('@rasenjs/gfx utils', () => {
  // unref 依赖全局响应式运行时（isRef 判定），测试文件隔离后需自行安装
  beforeAll(() => {
    useReactiveRuntime()
  })

  describe('unref', () => {
    it('should return plain value as-is', () => {
      expect(unref(42)).toBe(42)
      expect(unref('hello')).toBe('hello')
      expect(unref(true)).toBe(true)
    })

    it('should unwrap ref object', () => {
      // The Vue ref and gfx's own `Ref` differ structurally (gfx's carries a
      // `get`), and `unref` only needs the runtime's ref marker — which is what
      // the cast states.
      const r = ref(42)
      expect(unref(r as unknown as MaybeRef<number>)).toBe(42)
    })

    it('should return plain objects as-is (Vue unref semantics)', () => {
      expect(unref({ value: 42 } as unknown as MaybeRef<number>)).toEqual({ value: 42 })
    })
  })

  describe('parseColor', () => {
    it('should parse 6-digit hex color', () => {
      const color = parseColor('#4CAF50')
      expect(color.r).toBeCloseTo(0.298, 2)
      expect(color.g).toBeCloseTo(0.686, 2)
      expect(color.b).toBeCloseTo(0.314, 2)
      expect(color.a).toBe(1)
    })

    it('should parse 8-digit hex color with alpha', () => {
      const color = parseColor('#4CAF5080')
      expect(color.r).toBeCloseTo(0.298, 2)
      expect(color.a).toBeCloseTo(0.502, 2)
    })

    it('should default to white for unsupported format', () => {
      const color = parseColor('not-a-color')
      expect(color).toEqual({ r: 1, g: 1, b: 1, a: 1 })
    })

    it('should parse rgba format', () => {
      const color = parseColor('rgba(255, 128, 64, 0.5)')
      expect(color.r).toBeCloseTo(1, 2)
      expect(color.g).toBeCloseTo(0.502, 2)
      expect(color.b).toBeCloseTo(0.251, 2)
      expect(color.a).toBe(0.5)
    })

    it('should parse rgb format', () => {
      const color = parseColor('rgb(255, 128, 64)')
      expect(color.r).toBeCloseTo(1, 2)
      expect(color.g).toBeCloseTo(0.502, 2)
      expect(color.b).toBeCloseTo(0.251, 2)
      expect(color.a).toBe(1)
    })

    it('should parse rgba with spaces', () => {
      const color = parseColor('rgba( 255, 128, 64, 0.75 )')
      expect(color.r).toBeCloseTo(1, 2)
      expect(color.g).toBeCloseTo(0.502, 2)
      expect(color.b).toBeCloseTo(0.251, 2)
      expect(color.a).toBe(0.75)
    })

    it('parses 3- and 4-digit hex colours', () => {
      expect(parseColor('#fff')).toEqual({ r: 1, g: 1, b: 1, a: 1 })
      expect(parseColor('#f80')).toEqual({ r: 1, g: 0x88 / 255, b: 0, a: 1 })
      const rgba = parseColor('#f008')
      expect(rgba.r).toBeCloseTo(1, 5)
      expect(rgba.g).toBe(0)
      expect(rgba.b).toBe(0)
      expect(rgba.a).toBeCloseTo(0x88 / 255, 5)
    })

    it('parses modern CSS rgb syntax with percentages and slash alpha', () => {
      const color = parseColor('rgb(100% 0% 0% / 50%)')
      expect(color.r).toBeCloseTo(1, 5)
      expect(color.g).toBe(0)
      expect(color.b).toBe(0)
      expect(color.a).toBeCloseTo(0.5, 5)
      const mixedCase = parseColor('RGB(255, 0, 0)')
      expect(mixedCase).toEqual({ r: 1, g: 0, b: 0, a: 1 })
    })

    it('clamps out-of-range channels and alpha to 0..1', () => {
      const color = parseColor('rgba(300, -10, 0, 2)')
      expect(color).toEqual({ r: 1, g: 0, b: 0, a: 1 })
    })

    it('returns a fresh object every time so callers cannot poison the cache', () => {
      const first = parseColor('#123456')
      first.r = 0
      first.a = 0
      const second = parseColor('#123456')
      expect(second.r).toBeCloseTo(0x12 / 255, 5)
      expect(second.a).toBe(1)
      expect(second).not.toBe(first)
    })

    it('linearises CSS colours when inputColorSpace is srgb', () => {
      const encoded = parseColor('#808080')
      const linear = parseColor('#808080', 'srgb')
      expect(encoded.r).toBeCloseTo(128 / 255, 5)
      expect(linear.r).toBeCloseTo(0.21586, 4)
      expect(linear.a).toBe(1)
      expect(linearizeColor(encoded).r).toBeCloseTo(linear.r, 8)
      expect(parseColor('#808080', { linear: true }).r).toBeCloseTo(linear.r, 8)
      expect(parseColor('#808080', { inputColorSpace: 'srgb' }).r).toBeCloseTo(linear.r, 8)
    })

    it('falls back to opaque white for malformed hex and rgb strings', () => {
      for (const bad of ['#12', '#ggg', 'rgba(1, 2)', 'rgb(1 2)', 'not-a-color']) {
        expect(parseColor(bad), bad).toEqual({ r: 1, g: 1, b: 1, a: 1 })
      }
    })
  })

  describe('matrix operations', () => {
    it('should create identity matrix', () => {
      const matrix = createIdentityMatrix()
      expect(matrix).toEqual([
        1, 0, 0,
        0, 1, 0,
        0, 0, 1
      ])
    })

    it('should create translation matrix', () => {
      const matrix = createTranslationMatrix(10, 20)
      expect(Array.from(matrix)).toEqual([
        1, 0, 0,
        0, 1, 0,
        10, 20, 1
      ])
    })

    it('should create scale matrix', () => {
      const matrix = createScaleMatrix(2, 3)
      expect(matrix).toEqual([
        2, 0, 0,
        0, 3, 0,
        0, 0, 1
      ])
    })

    it('should create rotation matrix for 0 degrees', () => {
      const matrix = createRotationMatrix(0)
      expect(matrix[0]).toBeCloseTo(1)
      expect(matrix[1]).toBeCloseTo(0)
      expect(matrix[3]).toBeCloseTo(0)
      expect(matrix[4]).toBeCloseTo(1)
    })

    it('should create orthographic projection matrix', () => {
      const matrix = createOrthoMatrix(800, 600)
      expect(matrix[0]).toBeCloseTo(2 / 800, 5)
      expect(matrix[4]).toBeCloseTo(-2 / 600, 5)
      expect(matrix[6]).toBe(-1)
      expect(matrix[7]).toBe(1)
    })
  })

  describe('texture cache and upload state', () => {
    const FLIP_Y = 0x9240
    const PREMULTIPLY = 0x9241
    const COLORSPACE = 0x9243

    function rawSource(width = 2, height = 2) {
      return { width, height, bytes: new Uint8Array(width * height * 4) }
    }

    it('invalidates the cache when a texture is deleted (TEX-04)', () => {
      const gl = createMockWebGLContext() as unknown as Record<string, any>
      const source = rawSource()
      const first = createTexture(gl as never, source)
      deleteCachedTexture(gl as never, first)
      expect(gl.deleteTexture).toHaveBeenCalledWith(first)
      const second = createTexture(gl as never, source)
      expect(second).not.toBe(first)

      invalidateTextureCache(gl as never)
      const third = createTexture(gl as never, source)
      expect(third).not.toBe(second)
    })

    it('evicts the cache on gl.deleteTexture even without gl.isTexture', () => {
      const gl = createMockWebGLContext() as unknown as Record<string, any>
      delete gl.isTexture
      const source = rawSource()
      const first = createTexture(gl as never, source)
      gl.deleteTexture(first)
      expect(gl.deleteTexture).toHaveBeenCalledWith(first)
      const second = createTexture(gl as never, source)
      expect(second).not.toBe(first)
    })

    it('re-creates a cached texture whose GL handle was deleted externally', () => {
      const gl = createMockWebGLContext() as unknown as Record<string, any>
      const source = rawSource()
      const first = createTexture(gl as never, source)
      let deleted: unknown = null
      gl.isTexture = (texture: unknown) => texture !== deleted
      deleted = first
      const second = createTexture(gl as never, source)
      expect(second).not.toBe(first)
      expect(gl.createTexture).toHaveBeenCalledTimes(2)
    })

    it('sets and restores unpack state explicitly (TEX-05)', () => {
      const gl = createMockWebGLContext() as unknown as Record<string, any>
      gl.getParameter = (pname: number) => {
        if (pname === FLIP_Y) return 1
        if (pname === PREMULTIPLY) return 1
        if (pname === COLORSPACE) return 37445
        return 0
      }
      createTexture(gl as never, rawSource())
      const calls = gl.pixelStorei.mock.calls as unknown[][]
      expect(calls).toContainEqual([FLIP_Y, false])
      expect(calls).toContainEqual([PREMULTIPLY, false])
      expect(calls).toContainEqual([COLORSPACE, 0])
      expect(calls[calls.length - 3]).toEqual([FLIP_Y, 1])
      expect(calls[calls.length - 2]).toEqual([PREMULTIPLY, 1])
      expect(calls[calls.length - 1]).toEqual([COLORSPACE, 37445])
    })

    it('generates mipmaps for generic TexImageSource shapes (TEX-06)', () => {
      for (const source of [
        { width: 4, height: 4 },
        { width: 4, height: 4, data: new Uint8ClampedArray(64) },
        { videoWidth: 4, videoHeight: 4, width: 0, height: 0 },
        { width: 4, height: 4, bytes: new Uint8Array(64) },
      ]) {
        const gl = createMockWebGLContext() as unknown as Record<string, any>
        gl.LINEAR_MIPMAP_LINEAR = 0x2703
        createTexture(gl as never, source, { minFilter: 0x2703 })
        expect(gl.generateMipmap, JSON.stringify(source)).toHaveBeenCalled()
      }
    })

    it('falls back to a non-mipmap filter for WebGL1 NPOT textures (TEX-06)', () => {
      const gl = createMockWebGLContext() as unknown as Record<string, any>
      gl.LINEAR_MIPMAP_LINEAR = 0x2703
      gl.LINEAR = 0x2601
      gl.TEXTURE_MIN_FILTER = 0x2801
      createTexture(gl as never, rawSource(3, 3), { minFilter: 0x2703 })
      expect(gl.generateMipmap).not.toHaveBeenCalled()
      const minFilterCall = (gl.texParameteri.mock.calls as unknown[][]).find(
        (call) => call[1] === 0x2801,
      )
      expect(minFilterCall?.[2]).toBe(0x2601)
    })

    it('allows NPOT mipmaps on WebGL2 (TEX-06)', () => {
      const gl = createMockWebGLContext() as unknown as Record<string, any>
      gl.createVertexArray = () => ({})
      gl.LINEAR_MIPMAP_LINEAR = 0x2703
      createTexture(gl as never, rawSource(3, 3), { minFilter: 0x2703 })
      expect(gl.generateMipmap).toHaveBeenCalled()
    })
  })

})
