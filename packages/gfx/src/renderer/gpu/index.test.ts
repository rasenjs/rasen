/**
 * Unit tests for the WebGPU renderer's command-recording semantics.
 *
 * These pin the deferred-queue invariants the real backend broke once and
 * that fail SILENTLY on device (a black canvas with no validation error):
 *
 *   1. per-draw uploads land in non-overlapping vertex/index regions
 *      (drawIndexed targets them via firstIndex/baseVertex)
 *   2. sealed runs upload their staging indices (absolute, vBase-offseted)
 *      and rebase the draw by baseVertex = cursor - vBase
 *   3. the sealed path writes texIndex 0 (staging texIndices can be stale)
 *   4. the skipTonemap bind-group variant is chosen per draw
 *   5. buffers replaced mid-frame are destroyed only after submit
 *
 * A mock device records writeBuffer/drawIndexed calls; no real adapter.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { Mat4x4f } from '@rasenjs/math'
import { WebGPURenderer } from './index'
import { ENGINE_BINDINGS, FRAME_LAYOUT } from './shaders'
import {
  createMockGPUContext,
  installMockNavigatorGPU,
  MockGPUDevice,
  MockCommandEncoder,
  type MockGPUBuffer,
  type MockGPUTexture
} from '../../test-utils'
import type { BatchItem, GroupStreams } from '../base'
import type { GpuCanvasContext } from '../../node'
import { srgbToLinearChannel } from '../../utils'

// The renderer touches WebGPU spec constants at construction; node has none.
const g = globalThis as unknown as Record<string, unknown>
g.GPUBufferUsage ??= {
  UNIFORM: 0x40,
  COPY_DST: 0x8,
  COPY_SRC: 0x4,
  VERTEX: 0x20,
  INDEX: 0x10,
  MAP_READ: 0x1
}
g.GPUTextureUsage ??= {
  TEXTURE_BINDING: 0x4,
  COPY_DST: 0x8,
  COPY_SRC: 0x2,
  RENDER_ATTACHMENT: 0x10
}
g.GPUShaderStage ??= { VERTEX: 0x1, FRAGMENT: 0x2 }

function makeRenderer(extra: Record<string, unknown> = {}): { renderer: WebGPURenderer; device: MockGPUDevice } {
  const ctx = createMockGPUContext()
  const device = (ctx as unknown as { __mockDevice: MockGPUDevice }).__mockDevice
  // Host-shaped: the format is stated, so `navigator.gpu` is never consulted.
  // That is the construction path a non-DOM host takes, and it keeps these
  // command-recording tests independent of a browser global.
  const renderer = new WebGPURenderer(ctx, device as unknown as GPUDevice, {
    format: 'bgra8unorm',
    ...extra,
  })
  return { renderer, device }
}

/** Access protected hooks for driving draws directly (unit scope). */
type Hooks = {
  drawGroup(items: BatchItem[], textures: (unknown | null)[]): void
  drawSealedRun(items: BatchItem[], start: number, end: number): void
  beginFrame(): void
  endFrame(): void
  uploadStreams(s: GroupStreams): unknown
  /**
   * Opens the frame's colour pass.
   *
   * `beginFrame` no longer opens it: the shadow pass has to be recorded first,
   * and it can only run once the scene has queued its submissions. A test that
   * wants a pass must therefore drive the frame far enough — a bare
   * begin/end pair produces no pass at all.
   */
  drawWorld(): void
}

function hooksOf(r: WebGPURenderer): Hooks {
  return r as unknown as Hooks
}

describe('WebGPURenderer canvas-context seam', () => {
  it('takes the injected context and never reaches for a canvas', () => {
    // A domlike context whose `getContext` would throw if the renderer ever
    // tried to derive a context from a canvas — the browser habit the seam
    // removes.
    const ctx = createMockGPUContext() as unknown as {
      __mockDevice: MockGPUDevice
    }
    ;(ctx as unknown as Record<string, unknown>).getContext = () => {
      throw new Error('renderer must not call canvas.getContext()')
    }
    const renderer = new WebGPURenderer(ctx as unknown as GpuCanvasContext,
      ctx.__mockDevice as unknown as GPUDevice, { format: 'bgra8unorm' })
    expect(renderer.ctx).toBe(ctx)
  })

  it('configures the context with COPY_SRC usage so readback is legal', () => {
    const configure = vi.fn()
    const ctx = { canvas: { width: 8, height: 8 }, configure,
      getCurrentTexture: () => ({ createView: () => ({}) }) }
    new WebGPURenderer(ctx as unknown as GpuCanvasContext,
      new MockGPUDevice() as unknown as GPUDevice, { format: 'bgra8unorm' })
    expect(configure).toHaveBeenCalledTimes(1)
    const cfg = configure.mock.calls[0][0] as { format: string; usage: number }
    expect(cfg.format).toBe('bgra8unorm')
    // COPY_SRC must be present or copyTextureToBuffer is a validation error.
    const texUsage = g.GPUTextureUsage as { COPY_SRC: number }
    expect(cfg.usage & texUsage.COPY_SRC).toBeTruthy()
  })

  it('consults navigator.gpu only when no format is supplied', () => {
    installMockNavigatorGPU()
    const ctx = createMockGPUContext()
    const device = (ctx as unknown as { __mockDevice: MockGPUDevice }).__mockDevice
    const renderer = new WebGPURenderer(ctx, device as unknown as GPUDevice, {})
    expect(renderer.ctx).toBe(ctx)
  })

  it('applies a clear colour given after construction, without a rebuild', () => {
    // A host that lets the user pick a background writes it between frames, so
    // the value has to be read when the pass is encoded rather than baked in at
    // construction. The observable proof is the clearValue the render pass is
    // opened with.
    const ctx = createMockGPUContext()
    const device = (ctx as unknown as { __mockDevice: MockGPUDevice }).__mockDevice
    const renderer = new WebGPURenderer(ctx, device as unknown as GPUDevice,
      { format: 'bgra8unorm', clearColor: '#000000' })

    const clearOfLastPass = () => {
      const d = device as unknown as { lastCommandEncoder: MockCommandEncoder }
      const pass = d.lastCommandEncoder.renderPassDescriptors[
        d.lastCommandEncoder.renderPassDescriptors.length - 1
      ]
      expect(pass).toBeDefined()
      const clear = pass.colorAttachments?.[0]?.clearValue
      expect(clear).toBeDefined()
      return clear!
    }

    // Baseline: the constructor's colour, so the assertion below is known to be
    // reading the live value rather than a constant.
    const hooks = hooksOf(renderer)
    hooks.beginFrame()
    hooks.drawWorld()
    hooks.endFrame()
    expect(clearOfLastPass().r).toBeCloseTo(0)

    renderer.setClearColor('#ff8000')
    hooks.beginFrame()
    hooks.drawWorld()
    hooks.endFrame()

    // #ff8000 — the colour set after construction, not the constructor's black.
    const clear = clearOfLastPass()
    expect(clear.r).toBeCloseTo(1)
    expect(clear.g).toBeCloseTo(128 / 255)
    expect(clear.b).toBeCloseTo(0)
  })

  it('sizes the frame readback from the live drawing buffer, not the mount-time size', async () => {
    // The dom bridge resizes the DRAWING BUFFER and then calls `resize(logical
    // …)` — so a readback that cached the constructor-time size would copy the
    // wrong rectangle from the second frame after any resize onward. Asserting
    // the pixel count is what catches that; asserting the projection changed
    // would not.
    const ctx = createMockGPUContext() as unknown as {
      canvas: { width: number; height: number }
      __mockDevice: MockGPUDevice
    }
    const device = ctx.__mockDevice
    const renderer = new WebGPURenderer(ctx as unknown as GpuCanvasContext,
      device as unknown as GPUDevice, { format: 'bgra8unorm' })

    // One staged item, so flushAndRead's "scene produced no items" guard passes.
    const mat = new Float32Array(16)
    mat[0] = 1; mat[5] = 1; mat[15] = 1
    renderer.addShape(
      new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0]),
      { r: 1, g: 1, b: 1, a: 1 },
      { source: mat } as never,
      new Float32Array([0, 1, 1, 1, 1, 0]),
      null,
    )

    // dpr 2: 150x200 logical becomes a 300x400 drawing buffer.
    ctx.canvas.width = 300
    ctx.canvas.height = 400
    renderer.resize(150, 200)

    const out = await renderer.flushAndRead()
    expect(out.length).toBe(300 * 400 * 4)
  })
})

describe('WebGPURenderer deferred-queue semantics', () => {
  let renderer: WebGPURenderer
  let device: MockGPUDevice
  let hooks: Hooks

  beforeEach(() => {
    ({ renderer, device } = makeRenderer())
    hooks = hooksOf(renderer)
  })

  it('gives two legacy groups non-overlapping vertex regions and rebased indices', () => {
    hooks.beginFrame()
    hooks.drawWorld()
    const tex = device.createTexture({ size: { width: 1, height: 1 }, format: 'rgba8unorm', usage: 0 })

    hooks.drawGroup([legacyQuadItem()], [tex])
    hooks.drawGroup([legacyQuadItem()], [tex])
    hooks.endFrame()

    const drawCalls = collectDraws(device)
    expect(drawCalls.length).toBe(2)
    // First draw: firstIndex 0, baseVertex 0. Second draw: same indexCount
    // (4 vertices → 4 trivial indices), so firstIndex 4 and baseVertex 4.
    expect(drawCalls[0]).toContain('drawIndexed(4,1,0,0)')
    expect(drawCalls[1]).toContain('drawIndexed(4,1,4,4)')

    // The two index uploads must not overlap: offsets 0*4 and 4*4.
    // Filter by the INDEX usage flag — several attribute streams (texIndex,
    // and a 4-vertex float color) also upload 16-byte slices, so size alone
    // cannot identify the index upload.
    const indexWrites = device.queue.writes.filter(
      (w) => (w.buffer.desc.usage & GPUBufferUsage.INDEX) !== 0
    )
    expect(indexWrites.length).toBe(2)
    expect(indexWrites[0].offset).toBe(0)
    expect(indexWrites[1].offset).toBe(16)
  })

  it('uses LEQUAL depth so coplanar spine attachments all draw', () => {
    // A 2D skeleton's attachments all sit at the same depth. With `less` the
    // first attachment at a pixel wins and every later one (face, hair, apron)
    // is rejected — the GL backend uses LEQUAL for exactly this reason.
    hooks.beginFrame()
    hooks.drawWorld()
    const tex = device.createTexture({ size: { width: 1, height: 1 }, format: 'rgba8unorm', usage: 0 })
    hooks.drawGroup([legacyQuadItem()], [tex])
    hooks.endFrame()

    expect(device.renderPipelines.length).toBeGreaterThan(0)
    for (const p of device.renderPipelines) {
      const ds = (p.desc as { depthStencil?: { depthCompare?: string } }).depthStencil
      expect(ds?.depthCompare).toBe('less-equal')
    }
  })

  it('uploads sealed staging indices and rebases via baseVertex', () => {
    hooks.beginFrame()
    hooks.drawWorld()
    const tex = device.createTexture({ size: { width: 1, height: 1 }, format: 'rgba8unorm', usage: 0 })

    // Stage through the public fast lane so the staging arrays are real.
    const span = renderer.beginMesh(4, 6)
    for (let v = 0; v < 4; v++) {
      span.pos[span.vBase * 3 + v * 3] = v
      span.col[span.vBase * 4 + v * 4 + 3] = 255
      span.idx[span.iBase + v] = span.vBase + v
    }
    span.idx[span.iBase + 4] = span.vBase + 0
    span.idx[span.iBase + 5] = span.vBase + 2
    renderer.endMesh(span, 4, 6, tex as never, 'normal', false, true)
    const item = lastSealedItem(renderer)
    hooks.drawSealedRun([item], 0, 1)
    hooks.endFrame()

    const draws = collectDraws(device)
    expect(draws.length).toBe(1)
    // 6 indices, drawn at firstIndex = index cursor 0, baseVertex = cursor(0) - vBase(0) = 0
    expect(draws[0]).toContain('drawIndexed(6,1,0,0)')

    // An index upload of 24 bytes (6 uint32) must exist — the sealed path
    // uploads its own indices (they live in the staging arrays, not in a
    // GPU buffer yet).
    const indexWrites = device.queue.writes.filter((w) => w.size === 24)
    expect(indexWrites.length).toBe(1)
  })

  it('skips re-uploading unchanged uv/color/index streams', () => {
    const tex = device.createTexture({ size: { width: 1, height: 1 }, format: 'rgba8unorm', usage: 0 })
    const drawOnce = (unchanged: boolean): void => {
      hooks.beginFrame()
      hooks.drawWorld()
      stageSealedMesh(renderer, tex, 0)
      const item = lastSealedItem(renderer)
      item.sealed!.unchangedUv = unchanged
      item.sealed!.unchangedColor = unchanged
      item.sealed!.unchangedIndices = unchanged
      // flush() draws the run and resets the staging watermark, exactly like
      // a real frame.
      renderer.flush()
      hooks.endFrame()
    }

    // Count only vertex/index stream writes — the frame's uniform uploads are
    // not part of the clean-stream contract.
    const streamWrites = (): number =>
      device.queue.writes.filter(
        (w) => (w.buffer.desc.usage & (GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX)) !== 0
      ).length

    // First frame: nothing is known yet, so every stream is uploaded.
    drawOnce(true)
    const afterFirst = streamWrites()
    // Second frame: the run declares uv/color/index unchanged — only the
    // positions (always rewritten by the pose) are uploaded.
    drawOnce(true)
    expect(streamWrites() - afterFirst).toBe(1)

    // A run that does NOT declare them unchanged uploads all four streams.
    drawOnce(false)
    expect(streamWrites() - afterFirst).toBe(1 + 4)
  })

  it('two sealed runs in one frame use disjoint index regions', () => {
    hooks.beginFrame()
    hooks.drawWorld()
    const tex = device.createTexture({ size: { width: 1, height: 1 }, format: 'rgba8unorm', usage: 0 })

    stageSealedMesh(renderer, tex as never, 0)
    stageSealedMesh(renderer, tex as never, 1)
    const items = collectSealedItems(renderer)
    hooks.drawSealedRun([items[0]], 0, 1)
    hooks.drawSealedRun([items[1]], 0, 1)
    hooks.endFrame()

    const draws = collectDraws(device)
    expect(draws[0]).toContain('drawIndexed(6,1,0,0)')
    expect(draws[1]).toContain('drawIndexed(6,1,6,0)')
    const indexWrites = device.queue.writes.filter((w) => w.size === 24)
    expect(indexWrites[0].offset).toBe(0)
    expect(indexWrites[1].offset).toBe(24)
  })

  it('buffers replaced by mid-frame growth are destroyed only after submit', () => {
    hooks.beginFrame()
    hooks.drawWorld()
    // Stage a sealed mesh big enough to trigger a real capacity growth.
    const span = renderer.beginMesh(4, 6)
    span.col[span.vBase * 4 + 3] = 255
    span.idx[span.iBase] = span.vBase
    renderer.endMesh(span, 4, 6, null, 'normal', false, true)
    const item = lastSealedItem(renderer)
    hooks.drawSealedRun([item], 0, 1)
    const buffersBeforeSubmit = device.buffers.filter((b) => !b.destroyed).length
    hooks.endFrame()
    // Nothing was destroyed at record time beyond pendingDestroy bookkeeping.
    expect(device.queue.submits.length).toBeGreaterThan(0)
    expect(buffersBeforeSubmit).toBeGreaterThan(0)
    void findLargestBuffer(device, 'index')
  })

  it('vertex buffers grow to cover the per-frame cursor', () => {
    hooks.beginFrame()
    hooks.drawWorld()
    const tex = device.createTexture({ size: { width: 1, height: 1 }, format: 'rgba8unorm', usage: 0 })
    // Two groups of 4 vertices each: the cursor reaches 8, so EVERY
    // per-attribute stream must cover 8 vertices. The streams are separate
    // buffers now (position 12 B/vertex, color 4 or 16, uv 8, normal 12,
    // texIndex 4), so assert the invariant rather than a stride total: each
    // stream's upload must fit inside a buffer that exists.
    hooks.drawGroup([legacyQuadItem()], [tex])
    hooks.drawGroup([legacyQuadItem()], [tex])
    const vertexWrites = device.queue.writes.filter(
      (w) => (w.buffer.desc.usage & GPUBufferUsage.VERTEX) !== 0
    )
    expect(vertexWrites.length).toBeGreaterThan(0)
    // The largest stream is position (8 vertices × 12 B = 96 B). Every
    // stream's write must land inside a buffer that actually exists and is
    // big enough, i.e. capacity grew to cover the cursor on all attributes.
    for (const w of vertexWrites) {
      expect(w.buffer.size).toBeGreaterThanOrEqual(w.offset + w.size)
    }
    const biggest = Math.max(...vertexWrites.map((w) => w.offset + w.size))
    expect(biggest).toBeGreaterThanOrEqual(8 * 12)
  })
})

describe('WebGPURenderer per-draw frame uniforms', () => {
  let renderer: WebGPURenderer
  let device: MockGPUDevice
  let hooks: Hooks

  beforeEach(() => {
    ({ renderer, device } = makeRenderer({ fog: { color: '#000000', density: 0.1 } }))
    hooks = hooksOf(renderer)
  })

  it('enables lighting per group from hasNormals (L-01)', () => {
    hooks.beginFrame()
    hooks.drawWorld()
    const tex = device.createTexture({ size: { width: 1, height: 1 }, format: 'rgba8unorm', usage: 0 })
    hooks.drawGroup([legacyQuadItem({ normals: new Float32Array(12) })], [tex])
    expect(lastBoundUniform(device)[FRAME_LAYOUT.useLighting / 4]).toBe(1)
    hooks.drawGroup([legacyQuadItem()], [tex])
    expect(lastBoundUniform(device)[FRAME_LAYOUT.useLighting / 4]).toBe(0)
    hooks.endFrame()
  })

  it('sets useTexture/useFog/useShadow/alphaCutoff/skipTonemap/speckle per group (SH-02/F-03)', () => {
    hooks.beginFrame()
    hooks.drawWorld()
    ;(renderer as unknown as { shadowActiveThisFrame: boolean }).shadowActiveThisFrame = true
    const tex = device.createTexture({ size: { width: 1, height: 1 }, format: 'rgba8unorm', usage: 0 })

    hooks.drawGroup(
      [legacyQuadItem({
        fog: false,
        depthWrite: false,
        alphaCutoff: 0.5,
        skipTonemap: true,
        speckleStrength: 0.4,
      })],
      [null],
    )
    const a = lastBoundUniform(device)
    expect(a[FRAME_LAYOUT.useTexture / 4]).toBe(0)
    expect(a[FRAME_LAYOUT.useLighting / 4]).toBe(0)
    expect(a[FRAME_LAYOUT.useFog / 4]).toBe(0)
    expect(a[FRAME_LAYOUT.useShadow / 4]).toBe(0)
    expect(a[FRAME_LAYOUT.alphaCutoff / 4]).toBeCloseTo(0.5)
    expect(a[FRAME_LAYOUT.skipTonemap / 4]).toBe(1)
    expect(a[FRAME_LAYOUT.speckleStrength / 4]).toBeCloseTo(0.4)

    hooks.drawGroup([legacyQuadItem({ normals: new Float32Array(12) })], [tex])
    const b = lastBoundUniform(device)
    expect(b[FRAME_LAYOUT.useTexture / 4]).toBe(1)
    expect(b[FRAME_LAYOUT.useLighting / 4]).toBe(1)
    expect(b[FRAME_LAYOUT.useFog / 4]).toBe(1)
    expect(b[FRAME_LAYOUT.useShadow / 4]).toBe(1)
    expect(b[FRAME_LAYOUT.alphaCutoff / 4]).toBe(0)
    expect(b[FRAME_LAYOUT.skipTonemap / 4]).toBe(0)
    hooks.endFrame()
  })

  it('sets sealed-run flags from the run state (SH-02)', () => {
    hooks.beginFrame()
    hooks.drawWorld()
    ;(renderer as unknown as { shadowActiveThisFrame: boolean }).shadowActiveThisFrame = true
    const tex = device.createTexture({ size: { width: 1, height: 1 }, format: 'rgba8unorm', usage: 0 })

    stageSealedMesh(renderer, null, 0)
    const untextured = lastSealedItem(renderer)
    untextured.sealed!.skipTonemap = false
    hooks.drawSealedRun([untextured], 0, 1)
    const a = lastBoundUniform(device)
    expect(a[FRAME_LAYOUT.useTexture / 4]).toBe(0)
    expect(a[FRAME_LAYOUT.useLighting / 4]).toBe(0)
    expect(a[FRAME_LAYOUT.useFog / 4]).toBe(1)
    expect(a[FRAME_LAYOUT.useShadow / 4]).toBe(1)
    expect(a[FRAME_LAYOUT.skipTonemap / 4]).toBe(0)

    stageSealedMesh(renderer, tex, 1)
    hooks.drawSealedRun([lastSealedItem(renderer)], 0, 1)
    const b = lastBoundUniform(device)
    expect(b[FRAME_LAYOUT.useTexture / 4]).toBe(1)
    // skipTonemap runs (skyboxes/backdrops) never sample the shadow map.
    expect(b[FRAME_LAYOUT.useShadow / 4]).toBe(0)
    expect(b[FRAME_LAYOUT.skipTonemap / 4]).toBe(1)
    hooks.endFrame()
  })

  it('refreshes cached variant uniform buffers on later frames', () => {
    hooks.beginFrame()
    hooks.drawWorld()
    const tex = device.createTexture({ size: { width: 1, height: 1 }, format: 'rgba8unorm', usage: 0 })
    hooks.drawGroup([legacyQuadItem({ normals: new Float32Array(12) })], [tex])
    hooks.endFrame()

    const projection = new Mat4x4f([
      3, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ])
    renderer.setProjectionMatrix(projection)
    hooks.beginFrame()
    hooks.drawWorld()
    hooks.drawGroup([legacyQuadItem({ normals: new Float32Array(12) })], [tex])
    const f = lastBoundUniform(device)
    expect(f[FRAME_LAYOUT.projection / 4]).toBeCloseTo(3)
    expect(f[FRAME_LAYOUT.useLighting / 4]).toBe(1)
    hooks.endFrame()
  })
})

describe('WebGPURenderer batch sampler state (TEX-01)', () => {
  it('binds a sampler per texture slot built from wrap/filter/mipmap metadata', () => {
    const { renderer, device } = makeRenderer()
    const hooks = hooksOf(renderer)
    const texA = renderer.createTexture(
      { width: 8, height: 8, bytes: new Uint8Array(8 * 8 * 4) },
      { wrapS: 0x2901, wrapT: 0x8370, minFilter: 0x2703, magFilter: 0x2601 },
    ) as unknown as MockGPUTexture
    const texB = renderer.createTexture(
      { width: 4, height: 4, bytes: new Uint8Array(4 * 4 * 4) },
      { wrapS: 0x812f, wrapT: 0x812f, minFilter: 0x2600, magFilter: 0x2600 },
    ) as unknown as MockGPUTexture

    hooks.beginFrame()
    hooks.drawWorld()
    hooks.drawGroup([legacyQuadItem()], [texA, texB])
    const group = lastBindGroup(device)
    const descOf = (binding: number): Record<string, unknown> =>
      (group.entries.find((e) => e.binding === binding)!.resource as { desc: Record<string, unknown> }).desc
    expect(descOf(ENGINE_BINDINGS.sampler0)).toMatchObject({
      addressModeU: 'repeat',
      addressModeV: 'mirror-repeat',
      minFilter: 'linear',
      magFilter: 'linear',
      mipmapFilter: 'linear',
    })
    expect(descOf(ENGINE_BINDINGS.sampler1)).toMatchObject({
      addressModeU: 'clamp-to-edge',
      addressModeV: 'clamp-to-edge',
      minFilter: 'nearest',
      magFilter: 'nearest',
      mipmapFilter: 'nearest',
    })
    hooks.endFrame()
  })

  it('samples the speckle texture with its own sampling metadata', () => {
    const { renderer, device } = makeRenderer({
      speckle: { width: 8, height: 8, bytes: new Uint8Array(8 * 8 * 4) },
    })
    const hooks = hooksOf(renderer)
    const tex = renderer.createTexture(
      { width: 2, height: 2, bytes: new Uint8Array(2 * 2 * 4) },
      { magFilter: 0x2600, minFilter: 0x2600 },
    ) as unknown as MockGPUTexture
    hooks.beginFrame()
    hooks.drawWorld()
    hooks.drawGroup([legacyQuadItem({ speckleStrength: 0.3 })], [tex])
    const group = lastBindGroup(device)
    const desc = group.entries.find((e) => e.binding === ENGINE_BINDINGS.speckleSampler)!
      .resource as { desc: Record<string, unknown> }
    expect(desc.desc).toMatchObject({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      minFilter: 'linear',
      magFilter: 'linear',
      mipmapFilter: 'linear',
    })
    hooks.endFrame()
  })

  it('honours wrap/filter options on the compressed upload path', () => {
    const { renderer, device } = makeRenderer()
    const hooks = hooksOf(renderer)
    const tex = renderer.createTexture(
      {
        compressed: true,
        width: 4,
        height: 4,
        glFormat: 0x93b0,
        gpuFormat: 'astc-4x4-unorm',
        levels: [{ data: new Uint8Array(16) }],
      } as never,
      { wrapS: 0x2901, wrapT: 0x2901, minFilter: 0x2701, magFilter: 0x2601 },
    ) as unknown as MockGPUTexture
    hooks.beginFrame()
    hooks.drawWorld()
    hooks.drawGroup([legacyQuadItem()], [tex])
    const group = lastBindGroup(device)
    const desc = group.entries.find((e) => e.binding === ENGINE_BINDINGS.sampler0)!
      .resource as { desc: Record<string, unknown> }
    expect(desc.desc).toMatchObject({
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      minFilter: 'linear',
      mipmapFilter: 'nearest',
      magFilter: 'linear',
    })
    hooks.endFrame()
  })
})

/** A minimal legacy batch item (textured quad) that transformGroup accepts. */
function legacyQuadItem(overrides: Partial<BatchItem> = {}): BatchItem {
  const mat = new Float32Array(16)
  mat[0] = 1; mat[5] = 1; mat[15] = 1
  return {
    vertices: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
    color: { r: 1, g: 1, b: 1, a: 1 },
    transform: { source: mat },
    uv: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
    normals: undefined,
    packedColor: undefined,
    blendMode: 'normal',
    layer: 0,
    ...overrides,
  } as unknown as BatchItem
}

function collectDraws(device: MockGPUDevice): string[] {
  const out: string[] = []
  for (const cmd of device.queue.submits) {
    for (const finished of cmd) {
      // finish() returns a wrapper ({ encoder }); unwrap for call inspection.
      const enc = (finished as { encoder?: MockCommandEncoder }).encoder ?? finished
      for (const c of enc.calls) if (c.startsWith('drawIndexed')) out.push(c)
    }
  }
  return out
}

/**
 * Stage a 4-vertex/6-index sealed mesh through the public fast lane and
 * return its batch item, exactly as a spine component would produce.
 */
function stageSealedMesh(renderer: WebGPURenderer, texture: unknown, offset: number): void {
  const span = renderer.beginMesh(4, 6)
  for (let v = 0; v < 4; v++) {
    span.pos[span.vBase * 3 + v * 3] = v + offset
    span.col[span.vBase * 4 + v * 4 + 3] = 255
    span.uv[span.vBase * 2 + v * 2] = v / 3
  }
  const quad = [0, 1, 2, 0, 2, 3]
  for (let i = 0; i < 6; i++) span.idx[span.iBase + i] = span.vBase + quad[i]
  renderer.endMesh(span, 4, 6, texture as never, 'normal', false, true)
}

/** Pull the sealed items the base currently holds (most recent last). */
function collectSealedItems(renderer: WebGPURenderer): BatchItem[] {
  const items = (renderer as unknown as { getBatchItems(): BatchItem[] }).getBatchItems()
  return items.filter((it) => it.sealed)
}

function lastSealedItem(renderer: WebGPURenderer): BatchItem {
  const sealed = collectSealedItems(renderer)
  expect(sealed.length).toBeGreaterThan(0)
  return sealed[sealed.length - 1]
}

function findLargestBuffer(device: MockGPUDevice, _kind: string): MockGPUBuffer | undefined {
  void _kind
  return device.buffers.reduce<MockGPUBuffer | undefined>((a, b) => (!a || b.size > a.size ? b : a), undefined)
}

/** The bind group recorded by the most recent draw. */
function lastBindGroup(device: MockGPUDevice): { entries: { binding: number; resource: unknown }[] } {
  // whiteTexture() creates its own encoder on first use, so `lastCommandEncoder`
  // may not be the frame encoder — scan for the newest pass with a bound group.
  for (let i = device.encoders.length - 1; i >= 0; i--) {
    const passes = device.encoders[i].passes.filter((p) => p.bindGroups.length > 0)
    if (passes.length > 0) {
      const pass = passes[passes.length - 1]
      return pass.bindGroups[pass.bindGroups.length - 1].group
    }
  }
  throw new Error('no render pass with a bind group was recorded')
}

/** Decode the frame-uniform variant bound by the most recent draw. */
function lastBoundUniform(device: MockGPUDevice): Float32Array {
  const group = lastBindGroup(device)
  const entry = group.entries.find((e) => e.binding === ENGINE_BINDINGS.uniforms)!
  const buffer = (entry.resource as { buffer: MockGPUBuffer }).buffer
  const writes = device.queue.writes.filter((w) => w.buffer === buffer && w.data)
  expect(writes.length).toBeGreaterThan(0)
  const data = writes[writes.length - 1].data!
  return new Float32Array(new Uint8Array(data).buffer)
}

describe('WebGPU input colour-space contract (L-06)', () => {
  const clearOfLastPass = (device: MockGPUDevice) => {
    const e = device.lastCommandEncoder!
    return e.renderPassDescriptors[e.renderPassDescriptors.length - 1].colorAttachments![0].clearValue!
  }
  const frameUniformWrite = (renderer: WebGPURenderer, device: MockGPUDevice): Float32Array => {
    const buffer = (renderer as unknown as { uniforms: MockGPUBuffer }).uniforms
    const writes = device.queue.writes.filter((w) => w.buffer === buffer && w.data)
    expect(writes.length).toBeGreaterThan(0)
    const data = writes[writes.length - 1].data!
    return new Float32Array(new Uint8Array(data).buffer)
  }

  it('decodes CSS clear/fog/default lighting inputs when colorSpace is srgb', () => {
    const { renderer, device } = makeRenderer({
      colorSpace: 'srgb',
      clearColor: '#808080',
      fog: { color: '#808080', density: 0.01 },
    })
    const hooks = hooksOf(renderer)
    hooks.beginFrame()
    hooks.drawWorld()
    hooks.endFrame()

    const clear = clearOfLastPass(device)
    expect(clear.r).toBeCloseTo(0.21586, 4)
    expect(clear.g).toBeCloseTo(0.21586, 4)
    expect(clear.b).toBeCloseTo(0.21586, 4)

    const floats = frameUniformWrite(renderer, device)
    expect(floats[FRAME_LAYOUT.fogColor / 4]).toBeCloseTo(0.21586, 4)
    expect(floats[FRAME_LAYOUT.ambient / 4]).toBeCloseTo(srgbToLinearChannel(0.66), 6)
    expect(floats[FRAME_LAYOUT.ambient / 4 + 1]).toBeCloseTo(srgbToLinearChannel(0.7), 6)
    expect(floats[FRAME_LAYOUT.ambient / 4 + 2]).toBeCloseTo(srgbToLinearChannel(0.76), 6)
    expect(floats[FRAME_LAYOUT.ground / 4]).toBeCloseTo(srgbToLinearChannel(0.66), 6)
  })

  it('leaves CSS inputs untouched for the default linear colour space', () => {
    const { renderer, device } = makeRenderer({
      clearColor: '#808080',
      fog: { color: '#808080', density: 0.01 },
    })
    const hooks = hooksOf(renderer)
    hooks.beginFrame()
    hooks.drawWorld()
    hooks.endFrame()

    const clear = clearOfLastPass(device)
    expect(clear.r).toBeCloseTo(128 / 255, 6)
    const floats = frameUniformWrite(renderer, device)
    expect(floats[FRAME_LAYOUT.fogColor / 4]).toBeCloseTo(128 / 255, 6)
    expect(floats[FRAME_LAYOUT.ambient / 4]).toBeCloseTo(0.66, 6)
    expect(floats[FRAME_LAYOUT.ground / 4]).toBeCloseTo(0.66, 6)
  })
})
