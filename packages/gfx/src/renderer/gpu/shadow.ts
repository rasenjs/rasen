/**
 * Directional shadow map for the WebGPU backend.
 *
 * GL has its own `ShadowRenderer` (renderer/gl/shadow.ts) that renders world
 * depth from the light's point of view. This is the WebGPU equivalent, and it
 * stores the depth in a **colour** target rather than a depth texture.
 *
 * Why not a depth texture: the batch shader samples the shadow map with PCF
 * taps, and a depth texture cannot be bound to a filtering float binding. Its
 * only options are `texture_depth_2d` (hardware compare) or an unfilterable
 * binding plus integer `textureLoad`. A `r32float` colour target keeps the
 * existing `texture_2d<f32>` binding and the same `sd >= cur - bias` comparison
 * the GLSL path uses — one convention on both backends.
 *
 * The pass writes `fragment.z`, which is the depth in [0, 1] exactly as the
 * main pass recomputes it from `lightMatrix · worldPos`.
 */

import type { ShadowCaster } from '../base'

const SHADER = `
struct Light {
  matrix: mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> u_light: Light;

struct VsOut {
  @builtin(position) position: vec4<f32>,
};

@vertex
fn vs(@location(0) position: vec3<f32>) -> VsOut {
  var out: VsOut;
  out.position = u_light.matrix * vec4<f32>(position, 1.0);
  return out;
}

@fragment
fn fs(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  // \`position.z\` is the depth after the viewport transform — the same value
  // the main pass derives as uvz.z, so the comparison is exact.
  return vec4<f32>(position.z, 0.0, 0.0, 1.0);
}
`

/** Depth stored as a colour, in light-clip space. */
export const SHADOW_FORMAT: GPUTextureFormat = 'r32float'

export class GpuShadowMap {
  /** Colour target the main pass samples (`r32float` = unfilterable float). */
  readonly texture: GPUTexture
  private depth: GPUTexture
  private pipeline: GPURenderPipeline
  private uniformBuffer: GPUBuffer
  private bindGroup: GPUBindGroup
  private vertexBuffer: GPUBuffer | null = null
  private vertexCapacity = 0
  private scratch = new Float32Array(0)

  constructor(
    private readonly device: GPUDevice,
    size = 2048,
  ) {
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT
    this.texture = device.createTexture({ size: { width: size, height: size }, format: SHADOW_FORMAT, usage })
    this.depth = device.createTexture({
      size: { width: size, height: size },
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    })

    this.uniformBuffer = device.createBuffer({
      size: 64,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })

    const module = device.createShaderModule({ code: SHADER })
    const bindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX,
          buffer: { type: 'uniform' },
        },
      ],
    })
    this.pipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] }),
      vertex: {
        module,
        entryPoint: 'vs',
        buffers: [
          {
            arrayStride: 12,
            attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
          },
        ],
      },
      fragment: {
        module,
        entryPoint: 'fs',
        targets: [{ format: SHADOW_FORMAT }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: {
        format: 'depth32float',
        depthWriteEnabled: true,
        depthCompare: 'less',
      },
    })
    this.bindGroup = device.createBindGroup({
      layout: bindGroupLayout,
      entries: [{ binding: 0, resource: { buffer: this.uniformBuffer } }],
    })
  }

  /**
   * Record the shadow pass into `encoder`.
   *
   * `items` are the batch's world-space submissions; the transform is applied
   * on the CPU here because the pass has a single uniform (the light matrix)
   * and a single draw — per-item model matrices would need dynamic offsets.
   */
  render(encoder: GPUCommandEncoder, items: ShadowCaster[], lightMatrix: Float32Array): void {
    if (items.length === 0) return

    let totalVerts = 0
    for (const item of items) {
      totalVerts += item.indices && item.indices.length > 0 ? item.indices.length : item.vertices.length / 3
    }
    if (totalVerts === 0) return

    if (this.scratch.length < totalVerts * 3) this.scratch = new Float32Array(totalVerts * 3)
    const positions = this.scratch
    let offset = 0
    for (const item of items) {
      const m = item.transform.source
      const v = item.vertices
      const idx = item.indices && item.indices.length > 0 ? item.indices : null
      const count = idx ? idx.length : v.length / 3
      for (let i = 0; i < count; i++) {
        const s = idx ? idx[i] * 3 : i * 3
        const x = v[s]
        const y = v[s + 1]
        const z = v[s + 2]
        positions[offset++] = m[0] * x + m[4] * y + m[8] * z + m[12]
        positions[offset++] = m[1] * x + m[5] * y + m[9] * z + m[13]
        positions[offset++] = m[2] * x + m[6] * y + m[10] * z + m[14]
      }
    }

    const bytes = totalVerts * 12
    if (!this.vertexBuffer || this.vertexCapacity < bytes) {
      this.vertexBuffer?.destroy()
      this.vertexBuffer = this.device.createBuffer({
        size: bytes,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      })
      this.vertexCapacity = bytes
    }
    this.device.queue.writeBuffer(
      this.vertexBuffer,
      0,
      positions.subarray(0, totalVerts * 3) as unknown as GPUAllowSharedBufferSource,
    )
    this.device.queue.writeBuffer(
      this.uniformBuffer,
      0,
      lightMatrix as unknown as GPUAllowSharedBufferSource,
    )

    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.texture.createView(),
          // 1.0 = "nothing here", so an unshadowed fragment compares lit.
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 1, g: 0, b: 0, a: 1 },
        },
      ],
      depthStencilAttachment: {
        view: this.depth.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    })
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.bindGroup)
    pass.setVertexBuffer(0, this.vertexBuffer)
    pass.draw(totalVerts)
    pass.end()
  }

  destroy(): void {
    this.texture.destroy()
    this.depth.destroy()
    this.uniformBuffer.destroy()
    this.vertexBuffer?.destroy()
    this.vertexBuffer = null
  }
}
