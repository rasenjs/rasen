/**
 * Mip-chain generation for WebGPU textures.
 *
 * WebGPU has no `generateMipmap`. Each mip level is produced by a small
 * fullscreen blit that samples the previous level with linear filtering, which
 * matches what GL's `generateMipmap` computes for the formats this engine
 * uploads (and is what the planar reflection target needs before its LOD
 * lookups).
 */

const MIP_SHADER = /* wgsl */ `
struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs(@builtin(vertex_index) index: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0),
  );
  let xy = positions[index];
  var out: VsOut;
  out.pos = vec4<f32>(xy, 0.0, 1.0);
  // Texture origin is top-left; flip NDC y so the blit is not mirrored.
  out.uv = vec2<f32>(xy.x * 0.5 + 0.5, 0.5 - xy.y * 0.5);
  return out;
}

@group(0) @binding(0) var tSrc: texture_2d<f32>;
@group(0) @binding(1) var sSrc: sampler;

@fragment
fn fs(input: VsOut) -> @location(0) vec4<f32> {
  return textureSampleLevel(tSrc, sSrc, input.uv, 0.0);
}
`

interface BlitPipeline {
  pipeline: GPURenderPipeline
  layout: GPUBindGroupLayout
}

/** Cached per-level views for a texture, so steady-state blits allocate none. */
const levelViews = new WeakMap<GPUTexture, GPUTextureView[]>()

function viewsFor(texture: GPUTexture, mipCount: number): GPUTextureView[] {
  let views = levelViews.get(texture)
  if (!views || views.length < mipCount) {
    views = []
    for (let level = 0; level < mipCount; level++) {
      views.push(texture.createView({ baseMipLevel: level, mipLevelCount: 1 }))
    }
    levelViews.set(texture, views)
  }
  return views
}

export class MipmapGenerator {
  private pipelines = new Map<GPUTextureFormat, BlitPipeline>()
  private sampler: GPUSampler | null = null
  private module: GPUShaderModule | null = null

  constructor(private readonly device: GPUDevice) {}

  private pipelineFor(format: GPUTextureFormat): BlitPipeline {
    let entry = this.pipelines.get(format)
    if (!entry) {
      if (!this.module) this.module = this.device.createShaderModule({ code: MIP_SHADER, label: 'mipmap-blit' })
      const layout = this.device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        ],
      })
      const pipelineLayout = this.device.createPipelineLayout({ bindGroupLayouts: [layout] })
      const pipeline = this.device.createRenderPipeline({
        layout: pipelineLayout,
        vertex: { module: this.module, entryPoint: 'vs' },
        fragment: { module: this.module, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
      })
      entry = { pipeline, layout }
      this.pipelines.set(format, entry)
    }
    return entry
  }

  /** Record one blit per mip level into `encoder`. */
  generate(
    encoder: GPUCommandEncoder,
    texture: GPUTexture,
    format: GPUTextureFormat,
    mipCount: number,
  ): void {
    if (mipCount <= 1) return
    const { pipeline, layout } = this.pipelineFor(format)
    if (!this.sampler) {
      this.sampler = this.device.createSampler({
        addressModeU: 'clamp-to-edge',
        addressModeV: 'clamp-to-edge',
        magFilter: 'linear',
        minFilter: 'linear',
        mipmapFilter: 'nearest',
      })
    }
    const views = viewsFor(texture, mipCount)
    for (let level = 1; level < mipCount; level++) {
      const bindGroup = this.device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: views[level - 1] },
          { binding: 1, resource: this.sampler },
        ],
      })
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: views[level],
            loadOp: 'clear',
            storeOp: 'store',
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
          },
        ],
      })
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, bindGroup)
      pass.draw(3)
      pass.end()
    }
  }

  /** Convenience: generate and submit on its own command buffer. */
  generateNow(texture: GPUTexture, format: GPUTextureFormat, mipCount: number): void {
    if (mipCount <= 1) return
    const encoder = this.device.createCommandEncoder({})
    this.generate(encoder, texture, format, mipCount)
    this.device.queue.submit([encoder.finish()])
  }
}
