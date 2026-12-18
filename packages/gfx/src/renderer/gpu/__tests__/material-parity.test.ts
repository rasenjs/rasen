import { describe, expect, it } from 'vitest'
import { Mat4x4f } from '@rasenjs/math'
import { WebGPURenderer } from '../index'
import { sceneWgsl } from '../../../materials/scene'
import type { MaterialOptions } from '../../base'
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

const WGSL = `
@vertex fn vertexMain(@location(0) p: vec3<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(p, 1.0);
}
@fragment fn fragmentMain() -> @location(0) vec4<f32> {
  return vec4<f32>(1.0);
}`

const TRI = () => new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])

function setup(extra: Record<string, unknown> = {}): { renderer: WebGPURenderer; device: MockGPUDevice } {
  const context = createMockGPUContext()
  const device = (context as unknown as { __mockDevice: MockGPUDevice }).__mockDevice
  const renderer = new WebGPURenderer(context, device as unknown as GPUDevice, {
    format: 'bgra8unorm',
    ...extra,
  })
  return { renderer, device }
}

function material(overrides: Partial<MaterialOptions> = {}): MaterialOptions {
  return {
    vertex: '',
    fragment: '',
    wgsl: { module: WGSL, vertexEntry: 'vertexMain', fragmentEntry: 'fragmentMain' },
    attributes: [{ name: 'a_position', components: 3 }],
    ...overrides,
  }
}

function frame(renderer: WebGPURenderer): void {
  renderer.markDirty()
  renderer.draw()
}

function rawSource(width = 2, height = 2): { width: number; height: number; bytes: Uint8Array } {
  return { width, height, bytes: new Uint8Array(width * height * 4).fill(128) }
}

describe('WebGPU material pass parity', () => {
  it('sceneWgsl mirrors the uniform layout including mat4 u_projection and the shadow block', () => {
    const wgsl = sceneWgsl('  u_tint: vec4<f32>,\n')
    const block = wgsl.match(/struct MaterialUniforms \{([\s\S]*?)\};/)![1]
    const members = [...block.matchAll(/^\s*(\w+)\s*:/gm)].map((m) => m[1])
    expect(members.indexOf('u_tint')).toBe(0)
    expect(members.slice(1, 5)).toEqual(['u_viewProj', 'u_view', 'u_projection', 'u_model'])
    expect(members.slice(-3)).toEqual(['u_shadowMatrix', 'u_useShadow', 'u_shadowMapSize'])
    expect(sceneWgsl('', false)).not.toContain('u_shadowMatrix')
  })

  it('lays out declared uniforms, all built-ins (including mat4 u_projection), and the shadow block', () => {
    const { renderer, device } = setup()
    const projection = new Mat4x4f([
      2, 0, 0, 0,
      0, 3, 0, 0,
      0, 0, 0.5, 0,
      1, 2, 3, 1,
    ])
    renderer.setProjectionMatrix(projection)
    const handle = renderer.createMaterial(material({
      uniforms: [
        { name: 'u_tint', type: 'vec4' },
        { name: 'u_model2', type: 'mat4' },
      ],
      samplers: ['tA', 'tB'],
    }))!
    expect(handle).toBeTruthy()
    const transform = Mat4x4f.translate(10, 20, 30)
    renderer.drawMaterial({
      material: handle,
      vertices: TRI(),
      transform,
      uniforms: { u_tint: [0.25, 0.5, 0.75, 1], u_model2: Mat4x4f.identity() },
    })
    frame(renderer)

    // Declared 4 + 16 = 20 floats; built-ins 112 floats; shadow block 24 floats.
    const uniformBytes = (20 + 112 + 24) * 4
    const uniformWrite = device.queue.writes.find(
      (w) => (w.buffer.desc.usage & GPUBufferUsage.UNIFORM) !== 0 && w.size === uniformBytes,
    )
    expect(uniformWrite?.data).toBeTruthy()
    const floats = new Float32Array(
      uniformWrite!.data!.buffer,
      uniformWrite!.data!.byteOffset,
      uniformWrite!.data!.byteLength / 4,
    )
    expect(Array.from(floats.slice(0, 4))).toEqual([0.25, 0.5, 0.75, 1])
    // viewProj at 20..35, view at 36..51, projection at 52..67, model at 68..83.
    expect(floats[52]).toBeCloseTo(2)
    expect(floats[53]).toBeCloseTo(0)
    expect(floats[57]).toBeCloseTo(3)
    expect(floats[68]).toBeCloseTo(1)
    expect(floats[68 + 12]).toBeCloseTo(10)
    expect(floats[68 + 13]).toBeCloseTo(20)
    expect(floats[68 + 14]).toBeCloseTo(30)
    // Built-ins tail: lightDir 84, ambient 88, ground 92, sun 96, fogColor 100,
    // fogDensity 104, useFog 108, fogPost 112, srgbOut 116, cameraPos 120,
    // useTonemap 124, skipTonemap 128.
    expect(floats[116]).toBe(0) // srgbOut (default linear)
    expect(floats[124]).toBe(1) // useTonemap: ACES default
    expect(floats[128]).toBe(0) // skipTonemap default
    // Shadow block: matrix 132..147, useShadow 148, mapSize 152.
    expect(floats[148]).toBe(0)

    // Bindings: 0 uniform, 1/2 sampler 0, 3/4 sampler 1, 5/6 shadow.
    const layout = device.bindGroupLayouts.find((l) => l.entries.length === 7)!
    expect(layout).toBeTruthy()
    const entries = layout.entries as Array<Record<string, unknown>>
    expect(entries[0]).toMatchObject({
      binding: 0,
      buffer: { type: 'uniform', hasDynamicOffset: true },
    })
    expect(entries[1]).toMatchObject({
      binding: 1,
      texture: { sampleType: 'float', viewDimension: '2d' },
    })
    expect(entries[2]).toMatchObject({ binding: 2, sampler: { type: 'filtering' } })
    expect(entries[3]).toMatchObject({ binding: 3, texture: { sampleType: 'float' } })
    expect(entries[4]).toMatchObject({ binding: 4, sampler: { type: 'filtering' } })
    expect(entries[5]).toMatchObject({
      binding: 5,
      texture: { sampleType: 'unfilterable-float' },
    })
    expect(entries[6]).toMatchObject({ binding: 6, sampler: { type: 'non-filtering' } })

    const group = device.bindGroups.find((bg) => bg.entries.length === 7)!
    const uniformBinding = group.entries[0].resource as { size: number; offset: number }
    expect(uniformBinding.size).toBe(uniformBytes)
    expect(uniformBinding.offset).toBe(0)
  })

  it('resolves material textures in order and builds samplers from texture options', () => {
    const { renderer, device } = setup()
    const tex = renderer.createTexture(rawSource(4, 4) as never, {
      wrapS: 0x2901, // REPEAT
      wrapT: 0x812f, // CLAMP_TO_EDGE
      minFilter: 0x2703, // LINEAR_MIPMAP_LINEAR
      magFilter: 0x2601, // LINEAR
    }) as unknown as MockGPUTexture
    const handle = renderer.createMaterial(material({ samplers: ['tA', 'tB'] }))
    expect(handle).not.toBeNull()
    renderer.drawMaterial({
      material: handle!,
      vertices: TRI(),
      textures: [tex as never, null],
    })
    frame(renderer)

    // The mipmap texture was created with a full mip chain and generated.
    expect((tex.desc as unknown as { mipLevelCount: number }).mipLevelCount).toBe(3)
    expect(device.renderPipelines.some((p) => (p.desc as { label?: string }).label === undefined)).toBe(true)
    // Sampler from texture options plus the white fallback sampler.
    const descs = device.samplers.map((s) => s.desc as Record<string, unknown>)
    expect(descs).toContainEqual(
      expect.objectContaining({
        addressModeU: 'repeat',
        addressModeV: 'clamp-to-edge',
        minFilter: 'linear',
        magFilter: 'linear',
        mipmapFilter: 'linear',
      }),
    )
    // Slot 0 is the passed texture; slot 1 falls back to the white texture.
    const group = device.bindGroups.find((bg) => bg.entries.length === 7)!
    const view0 = (group.entries[1].resource as { texture: MockGPUTexture }).texture
    const view1 = (group.entries[3].resource as { texture: MockGPUTexture }).texture
    expect(view0).toBe(tex)
    expect(view1).not.toBe(tex)
    expect(view1.desc.format).toBe('rgba8unorm')
  })

  it('creates blend/cull/depth pipeline variants matching GL', () => {
    const { renderer, device } = setup()
    const opaque = renderer.createMaterial(material())!
    const transparent = renderer.createMaterial(material({ transparent: true }))!
    const additive = renderer.createMaterial(material({ blend: 'additive' }))!
    const multiply = renderer.createMaterial(material({ blend: 'multiply' }))!
    const screen = renderer.createMaterial(material({ blend: 'screen' }))!
    const culled = renderer.createMaterial(material({ cull: 'back' }))!
    const noDepth = renderer.createMaterial(material({ depthTest: false }))!
    const noWrite = renderer.createMaterial(material({ depthWrite: false }))!

    for (const handle of [opaque, transparent, additive, multiply, screen, culled, noDepth, noWrite]) {
      renderer.drawMaterial({ material: handle, vertices: TRI() })
    }
    frame(renderer)

    const descs = device.renderPipelines.map((p) => p.desc as {
      fragment: { targets: Array<{ blend?: unknown }> }
      primitive: { cullMode: string }
      depthStencil: { depthWriteEnabled: boolean; depthCompare: string }
    })
    const blends = descs.map((d) => d.fragment.targets[0].blend)
    expect(blends).toContain(undefined)
    expect(blends).toContainEqual({
      color: { operation: 'add', srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
      alpha: { operation: 'add', srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
    })
    expect(blends).toContainEqual({
      color: { operation: 'add', srcFactor: 'src-alpha', dstFactor: 'one' },
      alpha: { operation: 'add', srcFactor: 'src-alpha', dstFactor: 'one' },
    })
    expect(blends).toContainEqual({
      color: { operation: 'add', srcFactor: 'dst', dstFactor: 'one-minus-src-alpha' },
      alpha: { operation: 'add', srcFactor: 'dst', dstFactor: 'one-minus-src-alpha' },
    })
    expect(blends).toContainEqual({
      color: { operation: 'add', srcFactor: 'src-alpha', dstFactor: 'one-minus-src' },
      alpha: { operation: 'add', srcFactor: 'src-alpha', dstFactor: 'one-minus-src' },
    })
    expect(descs.some((d) => d.primitive.cullMode === 'back')).toBe(true)
    expect(descs.some((d) => d.primitive.cullMode === 'none')).toBe(true)
    expect(descs.some((d) => d.depthStencil.depthCompare === 'always' && !d.depthStencil.depthWriteEnabled)).toBe(true)
    expect(descs.some((d) => d.depthStencil.depthCompare === 'less-equal' && !d.depthStencil.depthWriteEnabled)).toBe(true)
  })

  it('orders opaque draws before transparent draws and honours order', () => {
    const { renderer, device } = setup()
    const opaque = renderer.createMaterial(material({ cull: 'none' }))!
    const opaqueBack = renderer.createMaterial(material({ cull: 'back' }))!
    const transparent = renderer.createMaterial(material({ transparent: true }))!

    renderer.drawMaterial({ material: transparent, vertices: TRI(), order: 0 })
    renderer.drawMaterial({ material: opaque, vertices: TRI(), order: 1 })
    renderer.drawMaterial({ material: opaqueBack, vertices: TRI(), order: 2 })
    frame(renderer)

    const pass = device.lastCommandEncoder!.passes[0]
    expect(pass.pipelines.length).toBe(3)
    const pipelineDescs = pass.pipelines.map((p) => (p as { desc: any }).desc)
    // Opaque first (ordered by `order`), transparent last.
    expect(pipelineDescs[0].primitive.cullMode).toBe('none')
    expect(pipelineDescs[1].primitive.cullMode).toBe('back')
    expect(pipelineDescs[2].fragment.targets[0].blend).toBeTruthy()
  })

  it('gives each draw of one material its own uniform/vertex/index arena regions', () => {
    const { renderer, device } = setup()
    const handle = renderer.createMaterial(material({
      uniforms: [{ name: 'u_tint', type: 'vec4' }],
    }))!
    renderer.drawMaterial({
      material: handle,
      vertices: TRI(),
      indices: [0, 1, 2],
      uniforms: { u_tint: [1, 0, 0, 1] },
    })
    renderer.drawMaterial({
      material: handle,
      vertices: TRI(),
      indices: [0, 1, 2],
      uniforms: { u_tint: [0, 1, 0, 1] },
    })
    frame(renderer)

    const uniformWrites = device.queue.writes.filter(
      (w) => (w.buffer.desc.usage & GPUBufferUsage.UNIFORM) !== 0 && w.size === (4 + 112 + 24) * 4,
    )
    expect(uniformWrites).toHaveLength(2)
    expect(uniformWrites[0].offset).toBe(0)
    expect(uniformWrites[1].offset).toBe(768)
    // Different contents per draw.
    const asFloats = (w: (typeof uniformWrites)[number]): Float32Array =>
      new Float32Array(w.data!.buffer, w.data!.byteOffset, w.data!.byteLength / 4)
    expect(asFloats(uniformWrites[0])[0]).toBe(1)
    expect(asFloats(uniformWrites[1])[0]).toBe(0)
    expect(asFloats(uniformWrites[1])[1]).toBe(1)

    const vertexWrites = device.queue.writes.filter(
      (w) => (w.buffer.desc.usage & GPUBufferUsage.VERTEX) !== 0,
    )
    // Two distinct vertex arrays cannot share one deferred-write buffer.
    expect(vertexWrites.length).toBe(2)
    expect(vertexWrites[0].offset).toBe(0)
    expect(vertexWrites[1].buffer).not.toBe(vertexWrites[0].buffer)
    const pass = device.lastCommandEncoder!.passes[0]
    expect(pass.indexedDraws.length).toBe(2)
  })

  it('feeds castShadow materials into the shadow pass and binds shadow uniforms/bindings', () => {
    const { renderer, device } = setup()
    renderer.enableShadows(Mat4x4f.identity())
    renderer.setShadowMapSize(512)
    const handle = renderer.createMaterial(material())!
    renderer.drawMaterial({ material: handle, vertices: TRI(), castShadow: true })
    frame(renderer)

    // Shadow map texture resized to 512.
    const shadowTex = device.textures.find(
      (t) => t.desc.format === 'r32float' && t.desc.size.width === 512,
    )
    expect(shadowTex).toBeTruthy()
    // Shadow pass exists (cleared to r=1) beside the main pass.
    expect(device.lastCommandEncoder!.passes.length).toBe(2)
    const shadowPass = device.lastCommandEncoder!.passes[0]
    expect(shadowPass.draws.length).toBeGreaterThan(0)

    // Material uniform shadow block: no declared uniforms -> builtins 112 floats.
    const uniformBytes = (112 + 24) * 4
    const write = device.queue.writes.find(
      (w) => (w.buffer.desc.usage & GPUBufferUsage.UNIFORM) !== 0 && w.size === uniformBytes,
    )!
    const floats = new Float32Array(write.data!.buffer, write.data!.byteOffset, write.data!.byteLength / 4)
    expect(floats[112]).toBe(1) // identity shadow matrix first element
    expect(floats[128]).toBe(1) // u_useShadow.x
    expect(floats[132]).toBe(512) // u_shadowMapSize.x
    expect(floats[133]).toBe(512)

    // Shadow bindings for a material with no samplers are 1 (texture) and 2 (sampler).
    const layout = device.bindGroupLayouts.find((l) => l.entries.length === 3)!
    const entries = layout.entries as Array<Record<string, unknown>>
    expect(entries[1]).toMatchObject({
      binding: 1,
      texture: { sampleType: 'unfilterable-float' },
    })
    expect(entries[2]).toMatchObject({ binding: 2, sampler: { type: 'non-filtering' } })
    const group = device.bindGroups.find((bg) => bg.entries.length === 3)!
    const bound = (group.entries[1].resource as { texture: MockGPUTexture }).texture
    expect(bound.desc.format).toBe('r32float')
    expect(bound.desc.size.width).toBe(512)
  })

  it('generates mip chains for mipmap-filtered textures and frees state on deleteTexture', () => {
    const { renderer, device } = setup()
    const src = rawSource(16, 16)
    const tex = renderer.createTexture(src as never, {
      minFilter: 0x2703, // LINEAR_MIPMAP_LINEAR
      magFilter: 0x2601,
    }) as unknown as MockGPUTexture
    expect((tex.desc as unknown as { mipLevelCount: number }).mipLevelCount).toBe(5)
    // 16x16 => 4 mip blit passes, each in its own submitted encoder.
    expect(device.encoders.some((e) => e.passes.length === 4)).toBe(true)
    // Cache returns the same handle.
    expect(renderer.createTexture(src as never, { minFilter: 0x2703, magFilter: 0x2601 })).toBe(tex as never)

    renderer.deleteTexture(tex as never)
    expect(tex.destroyed).toBe(true)
    const recreated = renderer.createTexture(src as never, { minFilter: 0x2703, magFilter: 0x2601 })
    expect(recreated).not.toBe(tex as never)
  })

  it('uploads sRGB textures with an srgb format and caches them separately', () => {
    const { renderer } = setup()
    const src = rawSource(4, 4)
    const linear = renderer.createTexture(src as never) as unknown as MockGPUTexture
    const srgb = renderer.createTexture(src as never, { srgb: true }) as unknown as MockGPUTexture
    expect(linear.desc.format).toBe('rgba8unorm')
    expect(srgb.desc.format).toBe('rgba8unorm-srgb')
    expect(srgb).not.toBe(linear)
  })

  it('keeps static shadow-caster positions resident across frames', () => {
    const { renderer, device } = setup()
    renderer.enableShadows(Mat4x4f.identity())
    renderer.setShadowUpdateEveryFrame(true)
    const handle = renderer.createMaterial(material())!
    const vertices = TRI()
    const drawFrame = (): void => {
      renderer.drawMaterial({
        material: handle,
        vertices,
        castShadow: true,
        staticContent: true,
      })
      renderer.markDirty()
      renderer.draw()
    }
    drawFrame()
    const countStaticUploads = (): number =>
      device.queue.writes.filter(
        (w) =>
          (w.buffer.desc.usage & GPUBufferUsage.VERTEX) !== 0 &&
          w.buffer.desc.size === vertices.byteLength &&
          w.size === vertices.byteLength,
      ).length
    const afterFirst = countStaticUploads()
    expect(afterFirst).toBe(1)
    drawFrame()
    expect(countStaticUploads()).toBe(afterFirst)
  })

  it('skips material casters on every-other shadow frame unless forced', () => {
    const { renderer, device } = setup()
    renderer.enableShadows(Mat4x4f.identity())
    const handle = renderer.createMaterial(material())!
    const draw = (): number => {
      renderer.drawMaterial({ material: handle, vertices: TRI(), castShadow: true })
      renderer.markDirty()
      renderer.draw()
      return device.lastCommandEncoder!.passes.length
    }
    // First frame renders the shadow pass; second reuses the map (no shadow pass).
    expect(draw()).toBe(2)
    expect(draw()).toBe(1)
    renderer.setShadowUpdateEveryFrame(true)
    expect(draw()).toBe(2)
  })
})

describe('WebGPU material tone-mapping built-ins (L-05 / L-07)', () => {
  const uniformBytes = (112 + 24) * 4
  const readMaterialUniforms = (device: MockGPUDevice): Float32Array => {
    const writes = device.queue.writes.filter(
      (w) => (w.buffer.desc.usage & GPUBufferUsage.UNIFORM) !== 0 && w.size === uniformBytes,
    )
    const write = writes[writes.length - 1]!
    return new Float32Array(write.data!.buffer, write.data!.byteOffset, write.data!.byteLength / 4)
  }

  it('writes u_useTonemap per renderer tone-mapping mode and u_skipTonemap per material', () => {
    const { renderer, device } = setup()
    const normal = renderer.createMaterial(material())!
    const skip = renderer.createMaterial(material({ skipTonemap: true }))!
    renderer.drawMaterial({ material: normal, vertices: TRI() })
    frame(renderer)
    let floats = readMaterialUniforms(device)
    expect(floats[104]).toBe(1) // useTonemap ACES
    expect(floats[108]).toBe(0) // skipTonemap off

    renderer.drawMaterial({ material: skip, vertices: TRI() })
    frame(renderer)
    floats = readMaterialUniforms(device)
    expect(floats[108]).toBe(1) // skipTonemap on

    const none = setup({ toneMapping: 'none' })
    const noneMaterial = none.renderer.createMaterial(material())!
    none.renderer.drawMaterial({ material: noneMaterial, vertices: TRI() })
    frame(none.renderer)
    expect(readMaterialUniforms(none.device)[104]).toBe(0)
  })

  it('writes u_useTonemap = 2 while a linear output override is active', () => {
    const { renderer, device } = setup()
    const handle = renderer.createMaterial(material())!
    const target = renderer.createPostTarget({ width: 8, height: 8, format: 'rgba16f', filter: 'linear' })
    renderer.renderMaterialDrawsTo(
      [{ material: handle, vertices: TRI() }],
      Mat4x4f.identity(),
      Mat4x4f.identity(),
      target,
      8,
      8,
    )
    expect(readMaterialUniforms(device)[104]).toBe(2)
  })
})
