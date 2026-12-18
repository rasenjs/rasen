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
  let p = u_light.matrix * vec4<f32>(position, 1.0);
  // Flip clip Y so the shadow map matches the GL convention: GL samples an
  // FBO texture with v = 0 at the bottom (NDC -1), WebGPU textures have row 0
  // at NDC +1. Without this flip every uv = ndc * 0.5 + 0.5 lookup would be
  // mirrored vertically relative to the WebGL backend.
  // The light matrix is a GL-convention orthographic projection (NDC z in
  // [-1, 1]); WebGPU clip space is [0, w]. Remapping z here keeps every caster
  // inside the clip volume and makes position.z the same [0, 1] depth the
  // receivers compute as ndc.z * 0.5 + 0.5.
  out.position = vec4<f32>(p.x, -p.y, p.z * 0.5 + p.w * 0.5, p.w);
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
  texture: GPUTexture
  private depth: GPUTexture
  private size: number
  private pipeline: GPURenderPipeline
  private uniformBuffer: GPUBuffer
  private bindGroup: GPUBindGroup
  private vertexBuffer: GPUBuffer | null = null
  private vertexCapacity = 0
  private scratch = new Float32Array(0)
  /** Resident world-space buffer for static casters (see `staticContent`). */
  private staticBuffer: GPUBuffer | null = null
  private staticCapacity = 0
  private staticScratch = new Float32Array(0)
  private staticCount = 0
  private staticValid = false
  private staticRecords: {
    vertices: Float32Array
    indices?: Uint16Array | Uint32Array | number[]
    transform: Float32Array
    stride: number
    positionOffset: number
  }[] = []
  private staticItems: ShadowCaster[] = []
  private dynamicItems: ShadowCaster[] = []
  private colorView: GPUTextureView
  private depthView: GPUTextureView

  constructor(
    private readonly device: GPUDevice,
    size = 2048,
  ) {
    this.size = Math.max(256, Math.min(4096, size | 0))
    this.texture = this.createColorTexture()
    this.depth = this.createDepthTexture()
    this.colorView = this.texture.createView()
    this.depthView = this.depth.createView()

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

  private createColorTexture(): GPUTexture {
    return this.device.createTexture({
      size: { width: this.size, height: this.size },
      format: SHADOW_FORMAT,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    })
  }

  private createDepthTexture(): GPUTexture {
    return this.device.createTexture({
      size: { width: this.size, height: this.size },
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    })
  }

  getSize(): number {
    return this.size
  }

  /** Resize the shadow map (clamped to 256..4096), matching the GL renderer. */
  setSize(size: number): void {
    const next = Math.max(256, Math.min(4096, size | 0))
    if (next === this.size) return
    this.size = next
    this.texture.destroy()
    this.depth.destroy()
    this.texture = this.createColorTexture()
    this.depth = this.createDepthTexture()
    this.colorView = this.texture.createView()
    this.depthView = this.depth.createView()
  }

  /** Number of vertices one caster contributes. */
  private itemVertexCount(item: ShadowCaster): number {
    const stride = item.stride ?? 3
    if (item.indices && item.indices.length > 0) return item.indices.length
    return Math.floor(item.vertices.length / stride)
  }

  /** Transform `items` into world-space triangles; returns the vertex count. */
  private transformItems(items: ShadowCaster[], out: Float32Array): number {
    let offset = 0
    for (const item of items) {
      const m = item.transform.source
      const v = item.vertices
      const idx = item.indices && item.indices.length > 0 ? item.indices : null
      const stride = item.stride ?? 3
      const posOffset = item.positionOffset ?? 0
      const count = idx ? idx.length : Math.floor(v.length / stride)
      for (let i = 0; i < count; i++) {
        const s = (idx ? idx[i] * stride : i * stride) + posOffset
        const x = v[s]
        const y = v[s + 1]
        const z = v[s + 2]
        out[offset++] = m[0] * x + m[4] * y + m[8] * z + m[12]
        out[offset++] = m[1] * x + m[5] * y + m[9] * z + m[13]
        out[offset++] = m[2] * x + m[6] * y + m[10] * z + m[14]
      }
    }
    return offset / 3
  }

  /**
   * Record the shadow pass into `encoder`.
   *
   * `items` are world-space submissions (batch + material casters). Static
   * casters keep their transformed positions resident across frames, the same
   * contract the GL `ShadowRenderer` implements.
   */
  render(encoder: GPUCommandEncoder, items: ShadowCaster[], lightMatrix: Float32Array): void {
    if (items.length === 0) return

    const staticItems = this.staticItems
    const dynamicItems = this.dynamicItems
    staticItems.length = 0
    dynamicItems.length = 0
    for (const item of items) {
      if (item.staticContent === true) staticItems.push(item)
      else dynamicItems.push(item)
    }

    // Static casters: world-space positions never change, so the transformed
    // buffer is uploaded once and reused until the set changes.
    if (staticItems.length > 0) {
      let changed = !this.staticValid || this.staticRecords.length !== staticItems.length
      if (!changed) {
        for (let i = 0; i < staticItems.length; i++) {
          const it = staticItems[i]
          const rec = this.staticRecords[i]
          if (
            rec.vertices !== it.vertices ||
            rec.indices !== it.indices ||
            rec.stride !== (it.stride ?? 3) ||
            rec.positionOffset !== (it.positionOffset ?? 0)
          ) {
            changed = true
            break
          }
          const m = it.transform.source
          for (let k = 0; k < 16; k++) {
            if (rec.transform[k] !== m[k]) {
              changed = true
              break
            }
          }
          if (changed) break
        }
      }
      if (changed) {
        let total = 0
        for (const it of staticItems) total += this.itemVertexCount(it)
        if (this.staticScratch.length < total * 3) this.staticScratch = new Float32Array(total * 3)
        this.staticCount = total > 0 ? this.transformItems(staticItems, this.staticScratch) : 0
        const bytes = Math.max(4, this.staticCount * 12)
        if (!this.staticBuffer || this.staticCapacity < bytes) {
          this.staticBuffer?.destroy()
          this.staticBuffer = this.device.createBuffer({
            size: bytes,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
          })
          this.staticCapacity = bytes
        }
        if (this.staticCount > 0) {
          this.device.queue.writeBuffer(
            this.staticBuffer,
            0,
            this.staticScratch.subarray(0, this.staticCount * 3) as unknown as GPUAllowSharedBufferSource,
          )
        }
        this.staticRecords.length = staticItems.length
        for (let i = 0; i < staticItems.length; i++) {
          const it = staticItems[i]
          const rec = this.staticRecords[i]
          if (!rec) {
            this.staticRecords[i] = {
              vertices: it.vertices,
              indices: it.indices,
              transform: new Float32Array(it.transform.source),
              stride: it.stride ?? 3,
              positionOffset: it.positionOffset ?? 0,
            }
          } else {
            rec.vertices = it.vertices
            rec.indices = it.indices
            rec.transform.set(it.transform.source)
            rec.stride = it.stride ?? 3
            rec.positionOffset = it.positionOffset ?? 0
          }
        }
        this.staticValid = true
      }
    } else {
      this.staticValid = false
      this.staticRecords.length = 0
      this.staticCount = 0
    }

    // Dynamic casters: transform + upload every frame.
    let dynamicCount = 0
    if (dynamicItems.length > 0) {
      let total = 0
      for (const it of dynamicItems) total += this.itemVertexCount(it)
      if (this.scratch.length < total * 3) this.scratch = new Float32Array(total * 3)
      dynamicCount = total > 0 ? this.transformItems(dynamicItems, this.scratch) : 0
      const bytes = Math.max(4, dynamicCount * 12)
      if (!this.vertexBuffer || this.vertexCapacity < bytes) {
        this.vertexBuffer?.destroy()
        this.vertexBuffer = this.device.createBuffer({
          size: bytes,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        })
        this.vertexCapacity = bytes
      }
      if (dynamicCount > 0) {
        this.device.queue.writeBuffer(
          this.vertexBuffer,
          0,
          this.scratch.subarray(0, dynamicCount * 3) as unknown as GPUAllowSharedBufferSource,
        )
      }
    }

    if (this.staticCount === 0 && dynamicCount === 0) return

    this.device.queue.writeBuffer(
      this.uniformBuffer,
      0,
      lightMatrix as unknown as GPUAllowSharedBufferSource,
    )

    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.colorView,
          // 1.0 = "nothing here", so an unshadowed fragment compares lit.
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 1, g: 0, b: 0, a: 1 },
        },
      ],
      depthStencilAttachment: {
        view: this.depthView,
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    })
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.bindGroup)
    if (this.staticCount > 0) {
      pass.setVertexBuffer(0, this.staticBuffer!)
      pass.draw(this.staticCount)
    }
    if (dynamicCount > 0) {
      pass.setVertexBuffer(0, this.vertexBuffer!)
      pass.draw(dynamicCount)
    }
    pass.end()
  }

  destroy(): void {
    this.texture.destroy()
    this.depth.destroy()
    this.uniformBuffer.destroy()
    this.vertexBuffer?.destroy()
    this.vertexBuffer = null
    this.staticBuffer?.destroy()
    this.staticBuffer = null
  }
}
