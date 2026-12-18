import { describe, expect, it, vi } from 'vitest'
import { Mat4x4f } from '@rasenjs/math'
import { WebGPURenderer } from '../index'
import type { PostContext, PostFrameInfo, PostPipeline, PostTarget } from '../../post-types'
import { createMockGPUContext, type MockGPUDevice, type MockGPUTexture } from '../../../test-utils'

const g = globalThis as unknown as Record<string, unknown>
g.GPUBufferUsage ??= {
  UNIFORM: 0x40,
  STORAGE: 0x80,
  COPY_DST: 0x8,
  COPY_SRC: 0x4,
  VERTEX: 0x20,
  INDEX: 0x10,
  MAP_READ: 0x1,
}
g.GPUTextureUsage ??= {
  TEXTURE_BINDING: 0x4,
  COPY_DST: 0x8,
  COPY_SRC: 0x2,
  RENDER_ATTACHMENT: 0x10,
}
g.GPUShaderStage ??= { VERTEX: 0x1, FRAGMENT: 0x2, COMPUTE: 0x4 }

const PASS_WGSL = `
struct Uniforms {
  u_time: vec4<f32>,
  u_gain: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var tSrc: texture_2d<f32>;
@group(0) @binding(2) var sSrc: sampler;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(i), 0.0, 0.0, 1.0);
}
@fragment fn fs() -> @location(0) vec4<f32> {
  return textureSample(tSrc, sSrc, vec2<f32>(0.5, 0.5)) * u.u_gain;
}`

const MATERIAL_WGSL = `
@vertex fn vertexMain(@location(0) p: vec3<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(p, 1.0);
}
@fragment fn fragmentMain() -> @location(0) vec4<f32> {
  return vec4<f32>(1.0);
}`

function setup(): { renderer: WebGPURenderer; device: MockGPUDevice } {
  const context = createMockGPUContext()
  const device = (context as unknown as { __mockDevice: MockGPUDevice }).__mockDevice
  const renderer = new WebGPURenderer(context, device as unknown as GPUDevice, {
    format: 'bgra8unorm',
  })
  return { renderer, device }
}

function rawSource(width = 2, height = 2): { width: number; height: number; bytes: Uint8Array } {
  return { width, height, bytes: new Uint8Array(width * height * 4).fill(200) }
}

describe('WebGPU post pipeline', () => {
  it('renders the scene into an HDR target and runs the WGSL pipeline', async () => {
    const { renderer, device } = setup()
    let capturedCtx: PostContext | null = null
    let capturedFrame: PostFrameInfo | null = null
    let target: PostTarget | null = null
    const pipeline: PostPipeline = {
      render(ctx, frame) {
        capturedCtx = ctx
        capturedFrame = frame
        if (!target) {
          target = ctx.createTarget({ width: 128, height: 64, format: 'rgba16f', filter: 'linear' })
        }
        ctx.drawPass({
          name: 'copy',
          fragment: '',
          wgsl: PASS_WGSL,
          defines: { AO_TAPS: 8 },
          uniforms: { u_gain: [1, 0.5, 0.25, 1] },
          textures: { tSrc: ctx.sceneColor },
          target: target,
        })
        ctx.drawPass({
          name: 'final',
          fragment: '',
          wgsl: PASS_WGSL,
          uniforms: { u_gain: [1, 1, 1, 1] },
          textures: { tSrc: target },
          target: null,
        })
      },
      dispose() {
        target?.dispose()
      },
    }
    renderer.setPost(pipeline)
    expect(renderer.getPost()).toBe(pipeline)
    expect(capturedCtx).toBeTruthy()
    expect(capturedFrame!.width).toBe(256)
    expect(capturedFrame!.height).toBe(256)
    expect(capturedCtx!.sceneColor.width).toBe(256)
    expect(capturedCtx!.sceneDepth).toBeTruthy()
    expect(capturedCtx!.floatTargets).toBe(true)
    expect(capturedCtx!.gl).toBeUndefined()

    // Scene target texture format is rgba16float with depth attachment.
    const sceneTex = device.textures.find(
      (t) => t.desc.format === 'rgba16float' && t.desc.size.width === 256,
    )
    expect(sceneTex).toBeTruthy()
    const depthTex = device.textures.find((t) => t.desc.format === 'depth32float')
    expect(depthTex).toBeTruthy()
    // Every render target is renderable, sampleable and copyable.
    expect((sceneTex!.desc.usage & GPUTextureUsage.RENDER_ATTACHMENT) !== 0).toBe(true)
    expect((sceneTex!.desc.usage & GPUTextureUsage.TEXTURE_BINDING) !== 0).toBe(true)
    expect((sceneTex!.desc.usage & GPUTextureUsage.COPY_SRC) !== 0).toBe(true)

    // Defines become WGSL const declarations before the module.
    const module = device.shaderModules.find((m) => m.code.includes('u_gain'))
    expect(module?.code).toContain('const AO_TAPS = 8;')
    expect(module?.code.indexOf('const AO_TAPS')).toBeLessThan(module!.code.indexOf('struct Uniforms'))

    // The drawPass pipeline has the contract binding layout: 0 uniform, 1 tex, 2 sampler.
    const layout = device.bindGroupLayouts.find((l) => l.entries.length === 3)!
    const entries = layout.entries as Array<Record<string, unknown>>
    expect(entries[0]).toMatchObject({ binding: 0, buffer: { type: 'uniform' } })
    expect(entries[1]).toMatchObject({
      binding: 1,
      texture: { sampleType: 'float', viewDimension: '2d' },
    })
    expect(entries[2]).toMatchObject({ binding: 2, sampler: { type: 'filtering' } })

    // Uniform struct size = u_time vec4 + u_gain vec4 = 32 bytes; u_time is auto-filled.
    const targetTexture = device.textures.find(
      (t) => t.desc.format === 'rgba16float' && t.desc.size.width === 128,
    )
    expect(targetTexture).toBeTruthy()
    const uniformWrite = device.queue.writes.find(
      (w) => (w.buffer.desc.usage & GPUBufferUsage.UNIFORM) !== 0 && w.size === 32,
    )!
    expect(uniformWrite).toBeTruthy()
    const floats = new Float32Array(
      uniformWrite.data!.buffer,
      uniformWrite.data!.byteOffset,
      uniformWrite.data!.byteLength / 4,
    )
    expect(floats[2]).toBe(256) // u_time.z = width
    expect(floats[3]).toBe(256) // u_time.w = height
    expect(floats[4]).toBe(1) // u_gain.x
    expect(floats[5]).toBe(0.5)

    expect(device.lastCommandEncoder!.passes.some((pass) => pass.draws.length >= 1)).toBe(true)
  })

  it('creates all target formats and mip-chain support', () => {
    const { renderer, device } = setup()
    const ctxHolder: { ctx: PostContext | null } = { ctx: null }
    renderer.setPost((ctx) => {
      ctxHolder.ctx = ctx
      return { render() {} }
    })
    const ctx = ctxHolder.ctx!
    const rgba16 = ctx.createTarget({ width: 16, height: 16, format: 'rgba16f', filter: 'linear', mipmaps: true })
    ctx.createTarget({ width: 8, height: 8, format: 'rgba8', filter: 'nearest' })
    ctx.createTarget({ width: 8, height: 8, format: 'r16f', filter: 'nearest' })
    ctx.createTarget({ width: 8, height: 8, format: 'r8', filter: 'nearest' })

    const formats = device.textures.map((t) => t.desc.format)
    expect(formats).toContain('rgba16float')
    expect(formats).toContain('rgba8unorm')
    expect(formats).toContain('r16float')
    expect(formats).toContain('r8unorm')

    // rgba16f target with mipmaps: 16x16 => 5 levels.
    const mipTex = device.textures.find(
      (t) => t.desc.format === 'rgba16float' && t.desc.size.width === 16,
    ) as MockGPUTexture & { desc: { mipLevelCount?: number } }
    expect(mipTex.desc.mipLevelCount).toBe(5)
    const before = device.encoders.length
    rgba16.generateMipmap?.()
    expect(device.encoders.length).toBeGreaterThan(before)
    const mipEncoder = device.encoders[device.encoders.length - 1]
    expect(mipEncoder.passes.length).toBe(4)

    // resize replaces the texture and clears stale size.
    rgba16.resize(32, 16)
    expect(rgba16.width).toBe(32)
    expect(rgba16.height).toBe(16)
    expect(mipTex.destroyed).toBe(true)
    rgba16.dispose()
  })

  it('parses WGSL uniform structs with mixed types and fills offsets correctly', () => {
    const { renderer, device } = setup()
    let ctxRef: PostContext | null = null
    let target: PostTarget | null = null
    const mixedWgsl = `
struct U {
  u_time: vec4<f32>,
  u_aspect: vec4<f32>,
  u_texel: vec2<f32>,
  u_matrix: mat4x4<f32>,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var tSrc: texture_2d<f32>;
@group(0) @binding(2) var sSrc: sampler;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>();
}
@fragment fn fs() -> @location(0) vec4<f32> { return textureSample(tSrc, sSrc, vec2<f32>(0.5)); }`
    renderer.setPost((ctx) => {
      ctxRef = ctx
      target = ctx.createTarget({ width: 8, height: 8, format: 'rgba8' })
      return {
        render() {
          ctx.drawPass({
            name: 'mixed',
            fragment: '',
            wgsl: mixedWgsl,
            uniforms: {
              u_aspect: [16 / 9, 4, 0, 0],
              u_texel: [0.5, 0.25],
              u_matrix: Mat4x4f.identity(),
            },
            textures: { tSrc: ctx.sceneColor },
            target,
          })
        },
      }
    })
    // u_time 16 + u_aspect 16 + u_texel 8 (pad to 16 -> matrix at 48) + matrix 64 = 112
    const uniformWrite = device.queue.writes.find(
      (w) =>
        (w.buffer.desc.usage & GPUBufferUsage.UNIFORM) !== 0 && w.size === 112,
    )!
    expect(uniformWrite).toBeTruthy()
    const f = new Float32Array(uniformWrite.data!.buffer, uniformWrite.data!.byteOffset, 28)
    expect(f[4]).toBeCloseTo(16 / 9)
    expect(f[5]).toBe(4)
    expect(f[8]).toBe(0.5) // u_texel at byte 32
    expect(f[9]).toBe(0.25)
    expect(f[12]).toBe(1) // u_matrix at byte 48
    void ctxRef
  })

  it('supports depth textures declared as texture_2d<f32> and texture_depth_2d', () => {
    const { renderer, device } = setup()
    const colorDepthWgsl = `
struct U { u_time: vec4<f32> };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var tDepth: texture_2d<f32>;
@group(0) @binding(2) var sDepth: sampler;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> { return vec4<f32>(); }
@fragment fn fs(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  return vec4<f32>(textureLoad(tDepth, vec2<i32>(p.xy), 0).r);
}`
    const nativeDepthWgsl = `
struct U { u_time: vec4<f32> };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var tDepth: texture_depth_2d;
@group(0) @binding(2) var sDepth: sampler;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> { return vec4<f32>(); }
@fragment fn fs(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  return vec4<f32>(textureLoad(tDepth, vec2<i32>(p.xy), 0));
}`
    let ctxRef: PostContext | null = null
    let target: PostTarget | null = null
    renderer.setPost((ctx) => {
      ctxRef = ctx
      target = ctx.createTarget({ width: 8, height: 8, format: 'rgba8' })
      return {
        render(c: PostContext) {
          c.drawPass({
            name: 'depth-color',
            fragment: '',
            wgsl: colorDepthWgsl,
            textures: { tDepth: c.sceneDepth },
            target,
          })
          c.drawPass({
            name: 'depth-native',
            fragment: '',
            wgsl: nativeDepthWgsl,
            textures: { tDepth: c.sceneDepth },
            target,
          })
        },
      }
    })
    // Depth-as-colour path creates an r32float copy target.
    expect(device.textures.some((t) => t.desc.format === 'r32float')).toBe(true)
    const layouts = device.bindGroupLayouts.filter((l) => l.entries.length === 3)
    const textures = layouts.map((l) => (l.entries as Array<Record<string, unknown>>)[1].texture as { sampleType: string })
    expect(textures.map((t) => t.sampleType)).toContain('unfilterable-float')
    expect(textures.map((t) => t.sampleType)).toContain('depth')
    void ctxRef
  })

  it('returns readPixel asynchronously: null before the first resolve, then the cached value', async () => {
    const { renderer, device } = setup()
    let ctxRef: PostContext | null = null
    let target: PostTarget | null = null
    let first: ReturnType<PostContext['readPixel']> = null
    let second: ReturnType<PostContext['readPixel']> = null
    renderer.setPost((ctx) => {
      ctxRef = ctx
      target = ctx.createTarget({ width: 4, height: 4, format: 'rgba16f' })
      return {
        render() {
          first = ctx.readPixel(target!)
          second = ctx.readPixel(target!)
        },
      }
    })
    expect(first).toBeNull()
    expect(second).toBeNull()
    expect(device.encoders[device.encoders.length - 1].calls).toContain('copyTextureToBuffer')
    // Wait for the mock mapAsync resolution.
    await Promise.resolve()
    await Promise.resolve()
    const third = ctxRef!.readPixel(target!, 0, 0)
    expect(third).toEqual([0, 0, 0, 0])
    // Outside a frame it schedules its own copy and still returns the cache.
    await Promise.resolve()
    await Promise.resolve()
    expect(ctxRef!.readPixel(target!, 0, 0)).toEqual([0, 0, 0, 0])
  })

  it('createTexture delegates to the renderer cache and exposes textures to passes', () => {
    const { renderer } = setup()
    let handle: unknown = null
    renderer.setPost((ctx) => {
      handle = ctx.createTexture(rawSource(4, 4), {
        wrapS: 0x2901,
        wrapT: 0x2901,
        minFilter: 0x2703,
        magFilter: 0x2601,
      })
      return { render() {} }
    })
    expect(handle).toBeTruthy()
  })

  it('setPost(null) restores direct rendering and a throwing pipeline falls back', () => {
    const { renderer } = setup()
    const render = vi.fn()
    renderer.setPost({ render })
    expect(render).toHaveBeenCalledTimes(1)
    renderer.setPost(null)
    expect(renderer.getPost()).toBeNull()
    renderer.markDirty()
    renderer.draw()
    expect(render).toHaveBeenCalledTimes(1)

    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const throwing: PostPipeline = {
      render() {
        throw new Error('boom')
      },
    }
    renderer.setPost(throwing)
    expect(renderer.getPost()).toBeNull()
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('exposes the active shadow map through PostFrameInfo', () => {
    const { renderer, device } = setup()
    const frames: PostFrameInfo[] = []
    renderer.setPost({
      render(_ctx, frame) {
        frames.push({ ...frame })
      },
    })
    frames.length = 0
    renderer.enableShadows(Mat4x4f.identity())
    const handle = renderer.createMaterial({
      vertex: '',
      fragment: '',
      wgsl: { module: MATERIAL_WGSL, vertexEntry: 'vertexMain', fragmentEntry: 'fragmentMain' },
      attributes: [{ name: 'a_position', components: 3 }],
    })!
    renderer.drawMaterial({
      material: handle,
      vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      castShadow: true,
    })
    renderer.markDirty()
    renderer.draw()
    expect(frames[0].shadowMap).toBeTruthy()
    expect(frames[0].shadowMatrix).toBeTruthy()
    const shadowTex = frames[0].shadowMap as MockGPUTexture
    expect(shadowTex.desc.format).toBe('r32float')

    renderer.markDirty()
    renderer.draw()
    expect(frames[1].shadowMap).toBeNull()
    expect(frames[1].shadowMatrix).toBeNull()
    expect(device.queue.submits.length).toBeGreaterThan(0)
  })

  it('renderMaterialDrawsTo renders into a host target, skips reflectionHidden, and generates mips', () => {
    const { renderer, device } = setup()
    const handle = renderer.createMaterial({
      vertex: '',
      fragment: '',
      wgsl: { module: MATERIAL_WGSL, vertexEntry: 'vertexMain', fragmentEntry: 'fragmentMain' },
      attributes: [{ name: 'a_position', components: 3 }],
    })!
    const target = renderer.createPostTarget({
      width: 32,
      height: 32,
      format: 'rgba16f',
      filter: 'linear',
      depth: true,
      mipmaps: true,
    })
    const tri = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
    renderer.renderMaterialDrawsTo(
      [
        { material: handle, vertices: tri },
        { material: handle, vertices: tri, reflectionHidden: true },
      ],
      Mat4x4f.identity(),
      Mat4x4f.identity(),
      target,
      32,
      32,
    )
    const encoder = device.lastCommandEncoder!
    // One material pass (one draw; the hidden draw was skipped) + mip blits
    // (32x32 has 6 levels => 5 blits).
    expect(encoder.passes[0].draws.length).toBe(1)
    expect(encoder.passes.length).toBe(1 + 5)
    expect((encoder.renderPassDescriptors[0].colorAttachments?.[0] as { clearValue?: unknown }).clearValue)
      .toEqual({ r: 0, g: 0, b: 0, a: 0 })
    // Pipeline target format is the target's format, not the canvas'.
    expect(
      device.renderPipelines.some((p) => {
        const d = p.desc as { fragment?: { targets?: Array<{ format: string }> } }
        return d.fragment?.targets?.[0]?.format === 'rgba16float'
      }),
    ).toBe(true)
  })

  it('remaps the renderMaterialDrawsTo projection to the WebGPU clip volume', () => {
    const { renderer, device } = setup()
    const handle = renderer.createMaterial({
      vertex: '',
      fragment: '',
      wgsl: { module: MATERIAL_WGSL, vertexEntry: 'vertexMain', fragmentEntry: 'fragmentMain' },
      attributes: [{ name: 'a_position', components: 3 }],
    })!
    const target = renderer.createPostTarget({
      width: 8,
      height: 8,
      format: 'rgba16f',
      filter: 'linear',
    })
    const identity = Mat4x4f.identity()
    renderer.renderMaterialDrawsTo(
      [{ material: handle, vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) }],
      identity,
      identity,
      target,
      8,
      8,
    )
    // Built-ins (112 floats) + shadow block (24 floats) = 136 floats = 544 bytes.
    const write = device.queue.writes.find(
      (w) => (w.buffer.desc.usage & GPUBufferUsage.UNIFORM) !== 0 && w.size === 544,
    )
    expect(write).toBeTruthy()
    const floats = new Float32Array(
      write!.data!.buffer,
      write!.data!.byteOffset,
      write!.data!.byteLength / 4,
    )
    // viewProj occupies floats 0..15, projection 32..47. Identity has GL NDC
    // z in [-1, 1]; the WebGPU remap makes z' = 0.5 * z + 0.5 * w.
    expect(floats[10]).toBeCloseTo(0.5)
    expect(floats[14]).toBeCloseTo(0.5)
    expect(floats[32 + 10]).toBeCloseTo(0.5)
    expect(floats[32 + 14]).toBeCloseTo(0.5)
    // A vertex with GL clip z = -0.5 now lands at WebGPU clip z = 0.25 >= 0.
    const z = floats[10] * -0.5 + floats[14]
    expect(z).toBeCloseTo(0.25)
  })

  it('invokes a pre-pass callback after the world pass and before the material pass', () => {
    const { renderer } = setup()
    const order: string[] = []
    const handle = renderer.createMaterial({
      vertex: '',
      fragment: '',
      wgsl: { module: MATERIAL_WGSL, vertexEntry: 'vertexMain', fragmentEntry: 'fragmentMain' },
      attributes: [{ name: 'a_position', components: 3 }],
    })!
    let received = 0
    renderer.setPrePass((draws, view, projection) => {
      received = draws.length
      order.push('prepass')
      expect(view).toBeInstanceOf(Mat4x4f)
      expect(projection).toBeInstanceOf(Mat4x4f)
    })
    renderer.drawMaterial({
      material: handle,
      vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    })
    renderer.markDirty()
    renderer.draw()
    expect(received).toBe(1)
    expect(order).toEqual(['prepass'])
    expect(renderer.getViewMatrix()).toBeInstanceOf(Mat4x4f)
    expect(renderer.getCurrentMatrix()).toBeInstanceOf(Mat4x4f)
  })
})
