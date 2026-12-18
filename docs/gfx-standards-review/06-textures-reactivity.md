# gfx 标准合规审查：纹理 / UV / 采样与响应式 / 帧调度

> 审查对象：`@rasenjs/gfx` 当前工作树（`packages/gfx/src`）。
> 审查原则：以 WebGL 1.0 / WebGL 2.0、GLSL ES 1.00 / 3.00、WebGPU / WGSL、OpenGL 纹理约定、sRGB 传递函数以及通用响应式渲染循环为基准；gfx 是其中一种实现，不把 gfx 的行为当作标准。
> 行号均按当前工作树核对。

---

## 1. 范围

### 1.1 审查文件与模块

| 文件 | 审查内容 |
| --- | --- |
| `packages/gfx/src/utils.ts` | `TextureOptions`、`createTexture`、`textureCache`、`srgbToLinearChannel` |
| `packages/gfx/src/renderer/gl/index.ts` | 纹理绑定、多纹理合并、`texIndexBuffer` / `texIndexStale`、`deleteTexture`、`destroy` |
| `packages/gfx/src/renderer/gpu/index.ts` | `createTexture`、`deleteTexture`、`samplerFor`、`bindGroup`、`destroy`、`zeroTexIndexBuffer` |
| `packages/gfx/src/node.ts` | `deps` 订阅、`staticBranch`、`remove` |
| `packages/gfx/src/renderer/base.ts` | `markDirty`、`scheduleDraw`、`requestRedraw`、`continuousRender`、`draw`、`staticContent` 缓存 |
| `packages/gfx/src/components/element.ts` | `element()` 对 `deps` 的透传 |

### 1.2 辅助核对文件

- `packages/gfx/src/components/2d/group.ts`（`staticBranch` 推导）
- `packages/gfx/src/components/2d/rect.ts`（2D 图元是否使用 `staticContent`）
- `packages/gfx/src/components/3d/primitives/mesh.ts`（3D `staticContent` 推导）
- `packages/core/src/frame.ts`（`rafSchedule` 帧源）

### 1.3 参考标准

- WebGL 1.0 / WebGL 2.0 规范：纹理对象、`texImage2D`、`texParameteri`、`generateMipmap`、`UNPACK_*` 像素存储状态、POT 限制、sRGB 内部格式。
- GLSL ES 1.00 / 3.00：`sampler2D` 数组的常量索引限制、`flat` varying、`texture()` / `texture2D()`。
- WebGPU / WGSL：`GPUTexture` / `GPUSampler`、`copyExternalImageToTexture`、`writeTexture`、bind group、`@interpolate(flat)`、`textureSample` 的统一控制流限制、`textureSampleLevel`。
- OpenGL / WebGL 纹理坐标原点约定；WebGPU 纹理坐标原点约定；图片左上角原点。
- sRGB 分段传递函数与线性光渲染。
- 通用响应式渲染循环：脏标记、rAF 合并调度、事件驱动 vs 连续渲染、静态子树缓存。

---

## 2. 结论摘要

| ID | 级别 | 问题 | 标准依据 | gfx 现状 | 建议 |
| --- | --- | --- | --- | --- | --- |
| TEX-01 | P1 | WebGPU `samplerFor` 忽略 `wrapS`/`wrapT`、`minFilter`、mipmap 与多纹理逐纹理过滤 | WebGPU `GPUSamplerDescriptor`（`addressModeU/V`、`magFilter`、`minFilter`、`mipmapFilter`）；WebGL 每纹理 `texParameteri` | 只读 `textures[0].__filter`（仅由 `magFilter` 推导），sampler 只设 `magFilter`/`minFilter`，不设地址模式/mipmap；纹理 `mipLevelCount` 默认 1 | 保存完整采样状态，按完整状态建 sampler；按采样状态拆组或每槽位独立 sampler；实现或明确拒绝 mipmap |
| TEX-02 | P1 | WebGPU `createTexture` 不支持 `srgb`，始终 `rgba8unorm` | sRGB 纹理格式（WebGPU `rgba8unorm-srgb`、WebGL2 `SRGB8_ALPHA8`） | GL 支持 `srgb: true`；WebGPU options 类型无 `srgb`，格式固定 `rgba8unorm` | 增加 `srgb?: boolean`，使用 `rgba8unorm-srgb`，纳入缓存键；压缩格式由 `gpuFormat` 决定 |
| TEX-03 | P1 | GL `texIndexStale` 全局标志被 sealed 路径提前清除，其他范围可能残留非零索引 | WebGL 顶点属性状态；单纹理组必须采样 `u_tex[0]` | `drawSealedRun` 只清零自身范围就置 `texIndexStale = false`；后续单纹理 legacy 组跳过清零上传 | 为 sealed/单纹理组使用独立全零 `texIndex` buffer（对齐 WebGPU `zeroTexIndexBuffer`），或按范围跟踪脏状态 |
| TEX-04 | P1 | GL `deleteTexture` 不失效 `textureCache` | WebGL 对象生命周期；已删除纹理不可再绑定/采样 | `deleteTexture` 只调用 `gl.deleteTexture`；缓存仍返回旧句柄 | 从 `utils.ts` 导出缓存失效函数并在 `deleteTexture` 调用；或维护纹理句柄到缓存键的反向映射 |
| TEX-05 | P1 | GL `createTexture` 未显式设置 `UNPACK_FLIP_Y_WEBGL` / `UNPACK_COLORSPACE_CONVERSION_WEBGL` | WebGL 像素存储状态是上下文全局状态；数据纹理应禁用浏览器色彩空间转换 | 只设置 `UNPACK_PREMULTIPLY_ALPHA_WEBGL = false` | 上传前显式设置 `UNPACK_FLIP_Y_WEBGL = false`、`UNPACK_COLORSPACE_CONVERSION_WEBGL = NONE`（或暴露选项），必要时恢复 |
| TEX-06 | P1 | GL mipmap 生成条件遗漏 `OffscreenCanvas`/`HTMLVideoElement`/`ImageData`，非 DOM 宿主会抛 `ReferenceError`；WebGL1 NPOT 静默失败 | WebGL `TexImageSource` 类型；WebGL1 mipmap POT 限制；非 DOM 宿主可无 DOM 全局 | `instanceof HTMLImageElement/ImageBitmap/HTMLCanvasElement` 白名单；`generateMipmap` 不检查 POT | 覆盖全部 `TexImageSource`（或结构化判断），用 `typeof` 保护 DOM 全局；WebGL1 校验 POT 并回退或抛出明确错误 |
| TEX-07 | P1 | `staticSignature` 遗漏 `item.color`，`staticContent` 缓存可能返回过期颜色 | 缓存键必须覆盖所有影响缓存数据的输入 | 签名含 vertices/transform/uv/vertexColors/normals/packedColor/indices/textures/mergedGroupKey，但不含 `item.color`；颜色流会烘焙 `item.color` | 将 `item.color.r/g/b/a` 加入签名；更新 `staticContent` 文档说明颜色也需静态 |
| TEX-08 | P1 | WebGPU `destroy()` 不销毁 `textureCache` 中的纹理 | WebGPU `GPUTexture.destroy()` 释放显存；渲染器销毁应释放自有资源 | `destroy()` 销毁 buffer/pipeline/bindGroup/white/shadow，但不遍历 `textureCache` | 在 `destroy()` 中遍历 `textureCache`，逐个 `texture.destroy()` 并清空 Map |
| TEX-09 | P2 | GL `srgb` 在 WebGL1 和压缩纹理上被静默忽略；缓存键仍包含 `srgb` | WebGL1 核心无 sRGB 纹理格式（`EXT_sRGB` 可选）；压缩格式自带 sRGB 属性 | WebGL1 `SRGB8_ALPHA8` 为 undefined → `gl.RGBA`；压缩路径忽略 `internalFormat` | 在 `TextureOptions.srgb` 文档中说明限制；可选使用 `EXT_sRGB`；压缩源缓存键不区分 `srgb` |
| TEX-10 | P2 | WebGPU 压缩纹理路径忽略 `magFilter`/`minFilter` | 采样器过滤应遵循选项 | 压缩路径固定 `__filter = 'linear'` | 与非压缩路径一致，从 options 推导 `__filter` |
| TEX-11 | P2 | WebGPU `deleteTexture` 不清理引用该纹理的 `bindGroups` | 资源生命周期；bind group 持有纹理视图 | `deleteTexture` 移除纹理缓存并销毁纹理，但 `bindGroups` 仍保留旧视图 | 按纹理 ID 驱逐相关 bind group，或清空 `bindGroups` |
| TEX-12 | P2 | GL `textureCache` 强引用源/纹理，无淘汰；`destroy()` 不清理 | 资源管理；动态纹理需要更新/淘汰 | 内层 `Map<BitmapSource, Map<string, WebGLTexture>>` 强引用；无更新 API | 增加 `clearTextureCache(gl)` 并在 `destroy()` 调用；文档说明源按不可变处理 |
| TEX-13 | P2 | `staticBranch` 未被 2D 图元推导，2D 批处理未使用 `staticContent`；文档表述过强 | 静态子树缓存是优化，不影响正确性 | 只有 `group.ts` 收窄 `staticBranch`，只有 3D `mesh.ts` 消费 `staticContent`；2D `rect.ts` 不传 `staticContent` | 将 `staticContent` 接入 2D 图元，或把文档改为当前 3D 范围 |
| TEX-14 | P2 | 帧循环健壮性：异常后状态、连续循环停止、同步调度器死锁、`destroy` 期间重排 | 健壮的帧调度、错误恢复、取消语义 | `needsFullRedraw` 在绘制前清零；连续循环在 `draw()` 之后排下一帧；`cancelScheduled` 在 `scheduleFrame` 之后赋值；无 `destroyed`/`drawing` 标志 | 用 `try/finally` 恢复脏标志；连续循环在 `finally` 或绘制前排下一帧并检查 `destroyed`；用 `pending` 布尔值；增加重入保护 |

### 2.1 合规项（简要）

- **GL 默认采样参数**：`NEAREST` + `CLAMP_TO_EDGE` 是合法的 WebGL 参数组合，适合像素风精灵；只是不同于 WebGL 的默认值（`LINEAR` + `REPEAT`），已在 `TextureOptions` 注释中说明。
- **GL WebGL2 sRGB**：对 DOM 位图和 `RawPixelSource` 使用 `SRGB8_ALPHA8` 内部格式，符合 WebGL2 规范。
- **GL mipmap + 各向异性过滤**：对已覆盖的源类型，`generateMipmap` 与 `EXT_texture_filter_anisotropic` 用法正确。
- **GL 多纹理**：`u_tex[4]` + `a_texIndex` + 展开的 `if/else` 链符合 GLSL ES 3.00 对 sampler 数组常量索引的限制；`uniform1iv(u_tex, [0,1,2,3])` 映射正确。
- **GL WebGL1 回退**：`mergedGrouping` 在 WebGL1 返回 `false`，`flush()` 按 `(texture, blendMode)` 连续段分组，每组一张纹理，是有效的回退。
- **WebGPU 多纹理**：4 个独立 `texture_2d<f32>` 绑定 + 共享 `sampler` + `@interpolate(flat)` + `textureSampleLevel`，符合 WGSL 统一控制流规则。
- **WebGPU `zeroTexIndexBuffer`**：为 sealed 路径提供独立全零索引流，避免了 GL 侧的 `texIndexStale` 问题。
- **帧调度主链路**：`markDirty` → `scheduleDraw`（rAF 合并）→ `draw`，以及 `requestRedraw` 同步绘制、`continuousRender` 连续循环，符合通用脏标记 + rAF 合并模式；GL/WebGPU 的 `destroy()` 都取消了 `cancelScheduled` 与 `cancelContinuous`。
- **响应式订阅**：`createNode` 用 `getReactiveRuntime().subscribe(opts.deps, () => renderer.markDirty())` 订阅，`remove()` 调用 `stop?.()` 清理；`element()` 正确透传 `deps`。
- **`rafSchedule`**：优先 `requestAnimationFrame`，无 rAF 时用 `setTimeout` 兜底，符合可移植帧源设计。
- **纹理原点一致性**：GL 不设置 `UNPACK_FLIP_Y_WEBGL`（默认 false），WebGPU `copyExternalImageToTexture` 默认 `flipY: false`，两者都把图片顶行放在 `v=0`；gfx 的 UV 约定是左上角原点。这是 gfx 的选择，不是 WebGL 标准规则（WebGL/OpenGL 标准原点在左下角，WebGPU 在左上角，图片本身是左上角），建议在文档中明确。

---

## 3. 详细发现

### TEX-01（P1）WebGPU `samplerFor` 忽略 wrap、`minFilter`、mipmap 与多纹理逐纹理过滤

**现象**

`WebGPURenderer.createTexture` 接受 `wrapS`、`wrapT`、`minFilter`、`magFilter`，并把它们放进缓存键；但 `samplerFor` 只读取 `textures[0].__filter`（该标记只由 `magFilter` 推导），创建的 sampler 只设置 `magFilter` 和 `minFilter` 为同一个模式，不设置 `addressModeU/V` 和 `mipmapFilter`。非压缩纹理创建时 `mipLevelCount` 使用默认值 1，也没有生成 mipmap。

**标准**

WebGPU `GPUSamplerDescriptor` 支持 `addressModeU` / `addressModeV`（`clamp-to-edge`、`repeat`、`mirror-repeat`）、`magFilter`、`minFilter`、`mipmapFilter`。WebGL 通过 `texParameteri` 为每张纹理独立设置这些参数。mipmap 采样需要完整的 mip 链（`mipLevelCount > 1` 且各级数据已上传或生成）。

**影响**

- `wrapS: REPEAT` / `MIRRORED_REPEAT` 在 WebGPU 上退化为 `clamp-to-edge`。
- `minFilter` 为 mipmap 模式时静默退化为非 mipmap 过滤。
- 多纹理合并组中不同纹理的过滤模式无法区分，全部使用 `textures[0]` 的过滤模式。
- `minFilter` 与 `magFilter` 无法分别设置。

**证据**

```ts
// packages/gfx/src/renderer/gpu/index.ts:600-606
createTexture(source: ..., options?: { minFilter?: number; magFilter?: number; wrapS?: number; wrapT?: number }): GPUTexture {
  const optionKey = options
    ? `${options.wrapS ?? 'c'}|${options.wrapT ?? 'c'}|${options.minFilter ?? 'n'}|${options.magFilter ?? 'n'}`
    : 'default'
```

```ts
// packages/gfx/src/renderer/gpu/index.ts:675-676
const nearest = options?.magFilter === undefined || options.magFilter === 0x2600
;(texture as unknown as { __filter: 'nearest' | 'linear' }).__filter = nearest ? 'nearest' : 'linear'
```

```ts
// packages/gfx/src/renderer/gpu/index.ts:2061-2074
private samplerFor(textures: (GPUTexture | null)[]): GPUSampler {
  const filter = (textures[0] as unknown as { __filter?: 'nearest' | 'linear' })?.__filter ?? 'nearest'
  let s = this.samplers.get(filter)
  if (!s) {
    const mode: GPUFilterMode = filter === 'nearest' ? 'nearest' : 'linear'
    s = this.device.createSampler({ magFilter: mode, minFilter: mode })
    this.samplers.set(filter, s)
  }
  return s
}
```

**整改建议**

1. 用 `WeakMap<GPUTexture, SamplerState>` 保存每张纹理的完整采样状态（`magFilter`、`minFilter`、`wrapS`、`wrapT`、是否 mipmap），替代 `__filter` expando 属性。
2. `samplerFor` 按完整状态创建并缓存 `GPUSampler`，设置 `addressModeU/V` 与 `mipmapFilter`。
3. 多纹理合并组若包含不同采样状态，按采样状态拆组，或为 4 个槽位分别绑定 sampler。
4. 实现 mipmap 生成（或明确拒绝/文档说明 WebGPU 暂不支持 mipmap 过滤）。

**工作量**：中（约 1–2 天，含 WebGPU 等价性测试）。

---

### TEX-02（P1）WebGPU `createTexture` 不支持 sRGB 纹理格式

**现象**

`WebGPURenderer.createTexture` 的 options 类型没有 `srgb`；非压缩纹理固定使用 `format: 'rgba8unorm'`。GL 后端在 WebGL2 上支持 `srgb: true`，使用 `SRGB8_ALPHA8` 内部格式。

**标准**

sRGB 纹理应在采样时由硬件解码到线性光：WebGPU 使用 `rgba8unorm-srgb`，WebGL2 使用 `SRGB8_ALPHA8`。渲染应在线性光空间进行，最终输出再编码回 sRGB。

**影响**

同一份 `{ srgb: true }` 纹理在 WebGL2 上被解码到线性，在 WebGPU 上按线性值直接采样，两个后端颜色不一致。

**证据**

```ts
// packages/gfx/src/renderer/gpu/index.ts:600
createTexture(source: ..., options?: { minFilter?: number; magFilter?: number; wrapS?: number; wrapT?: number }): GPUTexture
```

```ts
// packages/gfx/src/renderer/gpu/index.ts:646-648
const texture = this.device.createTexture({
  size: { width, height },
  format: 'rgba8unorm',
```

```ts
// packages/gfx/src/utils.ts:303-319
export interface TextureOptions {
  ...
  srgb?: boolean
}
```

**整改建议**

1. 在 WebGPU `createTexture` 的 options 中加入 `srgb?: boolean`，与 `TextureOptions` 对齐。
2. 非压缩纹理使用 `format: options?.srgb ? 'rgba8unorm-srgb' : 'rgba8unorm'`，并把 `srgb` 纳入缓存键。
3. 压缩纹理由 `source.gpuFormat` 决定 sRGB 属性，在文档中说明 `srgb` 对压缩源无效。
4. 同步更新 `Renderer.createTexture` 的抽象签名与 `WebGPURenderer` 的 override 类型。

**工作量**：小（约 0.5 天）。

---

### TEX-03（P1）GL `texIndexStale` 全局标志被 sealed 路径提前清除

**现象**

`texIndexStale` 是单个全局布尔值。`drawSealedRun` 在 `texIndexStale` 为 true 时只清零 `[vBase, vBase + vCount)` 范围，然后立即把 `texIndexStale` 设为 false。之后如果出现单纹理 legacy 组，`drawGroup` 看到 `texIndexStale === false`，会跳过零索引上传；但共享 `texIndexBuffer` 的偏移 0 处可能仍保留上一次多纹理 legacy 组写入的非零索引（或 buffer 扩容后的未定义内容）。

**标准**

WebGL 顶点属性状态是全局的；单纹理组只采样 `u_tex[0]`，因此 `a_texIndex` 必须为 0。非零索引会让片元着色器采样未绑定的纹理单元，产生错误颜色。

**影响**

在混合使用多纹理 legacy 组、sealed fast-lane run 和单纹理 legacy 组的场景中（或 buffer 扩容后），单纹理组可能采样到错误纹理单元，表现为错误颜色或黑色。

**证据**

```ts
// packages/gfx/src/renderer/gl/index.ts:125-130
private texIndexBuffer: WebGLBuffer | null = null
private texIndexStale = false
```

```ts
// packages/gfx/src/renderer/gl/index.ts:1440-1451
// texIndex: fast-lane groups are single-texture (u_tex[0]) — same stale
// policy as the legacy single-texture path. ...
if (this.texIndexStale) {
  gl.bindBuffer(gl.ARRAY_BUFFER, this.texIndexBuffer)
  const zeros = this.zeroTexIndices(vCount)
  gl.bufferSubData(gl.ARRAY_BUFFER, vBase * 4, zeros)
  this.texIndexStale = false
}
```

```ts
// packages/gfx/src/renderer/gl/index.ts:1619-1634
if (textures.length > 1) {
  gl.bindBuffer(gl.ARRAY_BUFFER, this.texIndexBuffer)
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, texIndices.subarray(0, totalVertices))
  this.texIndexStale = true
} else if (this.texIndexStale) {
  gl.bindBuffer(gl.ARRAY_BUFFER, this.texIndexBuffer)
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, texIndices.subarray(0, totalVertices))
  this.texIndexStale = false
}
```

**整改建议**

1. 参考 WebGPU 的 `zeroTexIndexBuffer`，为 sealed 路径（或所有单纹理组）绑定一个独立的、全零的 `texIndex` buffer，彻底避免共享 buffer 的脏状态。
2. 或者把 `texIndexStale` 改为按范围跟踪（例如记录被多纹理上传覆盖的 `[0, totalVertices)` 区间），sealed 路径只清除自己覆盖的范围。
3. 如果保留全局标志，sealed 路径不要清除它；让 legacy 单纹理路径在完整上传零索引后再清除。

**工作量**：中（约 1 天，含混合路径回归测试）。

---

### TEX-04（P1）GL `deleteTexture` 不失效 `textureCache`

**现象**

`WebGLRenderer.deleteTexture` 只调用 `gl.deleteTexture(texture)`。`createTexture` 在 `utils.ts` 的模块级 `textureCache` 中按 `(gl, source, options)` 缓存纹理；删除后再次用相同 source/options 调用 `createTexture`，会直接返回已删除的 `WebGLTexture`。

**标准**

WebGL 对象生命周期：`deleteTexture` 后纹理对象失效，不应再被绑定或采样。

**影响**

调用方删除纹理后重新创建同一纹理，会拿到已删除的句柄；后续绘制可能产生 GL 错误或渲染为黑色。缓存中也会残留失效条目。

**证据**

```ts
// packages/gfx/src/renderer/gl/index.ts:609-611
deleteTexture(texture: WebGLTexture): void {
  this.gl.deleteTexture(texture)
}
```

```ts
// packages/gfx/src/utils.ts:219-222
const textureCache = new WeakMap<
  GlContext,
  Map<BitmapSource, Map<string, WebGLTexture>>
>()
```

```ts
// packages/gfx/src/utils.ts:348-349
const cached = byOptions.get(optionKey)
if (cached) return cached
```

**整改建议**

1. 在 `utils.ts` 导出 `deleteCachedTexture(gl, texture)` 或 `clearTextureCache(gl)`，在 `WebGLRenderer.deleteTexture` 中调用。
2. 或者维护 `WeakMap<WebGLTexture, { gl, source, optionKey }>` 反向索引，删除时精确移除对应缓存项。
3. 增加测试：`createTexture` → `deleteTexture` → `createTexture` 应返回新纹理。

**工作量**：小（约 0.5 天）。

---

### TEX-05（P1）GL `createTexture` 未显式设置 `UNPACK_FLIP_Y_WEBGL` / `UNPACK_COLORSPACE_CONVERSION_WEBGL`

**现象**

`createTexture` 只设置了 `UNPACK_PREMULTIPLY_ALPHA_WEBGL = false`，没有设置 `UNPACK_FLIP_Y_WEBGL` 和 `UNPACK_COLORSPACE_CONVERSION_WEBGL`。这两个参数是 WebGL 上下文的全局像素存储状态。

**标准**

WebGL 像素存储参数是上下文全局状态：`UNPACK_FLIP_Y_WEBGL` 默认 false；`UNPACK_COLORSPACE_CONVERSION_WEBGL` 默认 `BROWSER_DEFAULT_WEBGL`，浏览器可能对图片做色彩空间转换。数据纹理（法线贴图、遮罩、查找表）通常应设置 `UNPACK_COLORSPACE_CONVERSION_WEBGL = NONE`。

**影响**

- 外部代码若把 `UNPACK_FLIP_Y_WEBGL` 设为 true，gfx 上传的纹理会上下翻转，且缓存键不包含该状态。
- 浏览器默认色彩空间转换可能改变数据纹理的字节值。
- `UNPACK_PREMULTIPLY_ALPHA_WEBGL` 被修改后未恢复，影响同一上下文中的其他代码。

**证据**

```ts
// packages/gfx/src/utils.ts:354-355
gl.bindTexture(gl.TEXTURE_2D, texture)
gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
```

```ts
// packages/gfx/src/utils.ts:375
gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource)
```

**整改建议**

1. 上传前显式设置 `gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)` 与 `gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)`。
2. 如需支持翻转或保留浏览器色彩转换，在 `TextureOptions` 中暴露选项，并纳入缓存键。
3. 保存并在上传后恢复之前的像素存储状态，避免污染上下文。
4. 在 `createTexture` 文档中明确 UV 原点约定（gfx 当前为左上角原点）。

**工作量**：小（约 0.5 天）。

---

### TEX-06（P1）GL mipmap 生成条件遗漏多种 `TexImageSource`，非 DOM 宿主会抛 `ReferenceError`；WebGL1 NPOT 静默失败

**现象**

`wantsMips` 为 true 时，只有 `HTMLImageElement`、`ImageBitmap`、`HTMLCanvasElement` 或 `RawPixelSource` 会调用 `generateMipmap`。`OffscreenCanvas`、`HTMLVideoElement`、`ImageData`、`SVGImageElement` 等合法 `TexImageSource` 不在白名单中。`instanceof HTMLImageElement` 等直接引用 DOM 全局，在非 DOM 宿主（Node、Worker 之外的宿主）中会抛 `ReferenceError`。另外，WebGL1 对 NPOT 纹理调用 `generateMipmap` 会产生 GL 错误（不是 JS 异常），纹理保持不完整。

**标准**

WebGL `texImage2D` 的 `TexImageSource` 包括 `HTMLImageElement`、`SVGImageElement`、`HTMLVideoElement`、`HTMLCanvasElement`、`ImageBitmap`、`OffscreenCanvas`、`VideoFrame`、`ImageData`。WebGL1 要求 mipmap 纹理为 POT；WebGL2 支持 NPOT mipmap。非 DOM 宿主可能不定义 DOM 全局。

**影响**

- 对 `OffscreenCanvas` / 视频 / `ImageData` 使用 mipmap min filter 时，纹理不完整，采样为黑色。
- 非 DOM 宿主使用 mipmap filter 时抛 `ReferenceError`。
- WebGL1 上 NPOT 纹理使用 mipmap filter 时静默产生不完整纹理。

**证据**

```ts
// packages/gfx/src/utils.ts:384-391
const wantsMips =
  minFilter === gl.LINEAR_MIPMAP_LINEAR ||
  minFilter === gl.LINEAR_MIPMAP_NEAREST ||
  minFilter === gl.NEAREST_MIPMAP_LINEAR ||
  minFilter === gl.NEAREST_MIPMAP_NEAREST
if (wantsMips && (source instanceof HTMLImageElement || source instanceof ImageBitmap || source instanceof HTMLCanvasElement || isRawPixelSource(source))) {
  // POT guarantee check happens implicitly: generateMipmap throws/errs on NPOT.
  gl.generateMipmap(gl.TEXTURE_2D)
```

**整改建议**

1. 覆盖全部 `TexImageSource` 类型，或使用结构化判断（例如检查 `width`/`height` 与 `data` 等）而不是 DOM `instanceof` 白名单。
2. 用 `typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement` 保护 DOM 全局，保证非 DOM 宿主安全。
3. 在 WebGL1 上显式校验 POT（`(w & (w - 1)) === 0 && (h & (h - 1)) === 0`）；NPOT 时回退到非 mipmap filter 或抛出带说明的错误。
4. 更新注释：`generateMipmap` 在 NPOT 上是 GL error，不是 JS throw。

**工作量**：小–中（约 0.5–1 天）。

---

### TEX-07（P1）`staticSignature` 遗漏 `item.color`，`staticContent` 缓存可能返回过期颜色

**现象**

`staticSignature` 包含 vertices、transform、uv、vertexColors、normals、packedColor、indices、textures、`mergedGroupKey`，但不包含 `item.color`。`buildGroupStreams` 会把 `item.color` 烘焙进颜色流（在 `vertexColors` 路径下还会使用 `item.color.a`）。`ShapeOptions.staticContent` 的文档只写了“Geometry and transform are fixed”，没有要求颜色固定。

**标准**

缓存键必须覆盖所有影响缓存数据的输入。`staticContent` 是 gfx 的缓存优化，其正确性依赖于签名完整。

**影响**

一个 `staticContent: true` 的 item 如果颜色变化，会复用旧的缓存颜色流。3D `mesh.ts` 通过 `drawStatic` 检查 `fill`/`opacity`/`visible` 规避了这个问题，但公开的 `addShapeWith({ staticContent: true })` API 没有这层保护。

**证据**

```ts
// packages/gfx/src/renderer/base.ts:1963-1989
private staticSignature(items: BatchItem[], textures: (TextureHandle | null)[], indexedCapable: boolean): string {
  ...
  for (const it of items) {
    sig.push(
      this.staticToken(it.vertices),
      it.vertices.length,
      ...it.transform.source,
      it.translationOnly === true ? 1 : 0,
      mergedGroupKey(it),
    )
    if (it.uv) sig.push(this.staticToken(it.uv), it.uv.length)
    if (it.vertexColors) sig.push(this.staticToken(it.vertexColors), it.vertexColors.length)
    if (it.normals) sig.push(this.staticToken(it.normals), it.normals.length)
    ...
  }
  return sig.join('|')
}
```

```ts
// packages/gfx/src/renderer/base.ts:2178-2182
colors[colorOffset++] = item.color.a
...
colors[colorOffset++] = item.color.r
colors[colorOffset++] = item.color.g
colors[colorOffset++] = item.color.b
colors[colorOffset++] = item.color.a
```

```ts
// packages/gfx/src/node.ts:115-116
/** Geometry and transform are fixed — the backend may cache the streams. */
staticContent?: boolean
```

**整改建议**

1. 在 `staticSignature` 中加入 `it.color.r`、`it.color.g`、`it.color.b`、`it.color.a`（成本很低）。
2. 更新 `ShapeOptions.staticContent` 文档：颜色/顶点颜色也必须静态，或说明它们已纳入签名。
3. 增加测试：`staticContent: true` 的 item 改变颜色后，缓存应重建。

**工作量**：小（约 0.5 天）。

---

### TEX-08（P1）WebGPU `destroy()` 不销毁 `textureCache` 中的纹理

**现象**

`WebGPURenderer.destroy()` 销毁了顶点/索引/uniform buffer、pipeline、bind group、white/shadow 纹理等，但没有遍历 `textureCache`，也没有调用缓存纹理的 `destroy()`。`textureCache` 是强引用 `Map<object, Map<string, GPUTexture>>`。

**标准**

WebGPU `GPUTexture.destroy()` 用于释放显存；渲染器销毁时应释放其拥有的资源。

**影响**

渲染器销毁后，所有缓存纹理（可能是大尺寸图集）仍占用显存；`textureCache` 还强引用源对象和纹理对象，阻止 GC。

**证据**

```ts
// packages/gfx/src/renderer/gpu/index.ts:424
private textureCache = new Map<object, Map<string, GPUTexture>>()
```

```ts
// packages/gfx/src/renderer/gpu/index.ts:1664-1702
destroy() {
  ...
  this.posBuffer?.destroy()
  ...
  this.white?.destroy()
  this.shadowFallback?.destroy()
  this.shadowMap?.destroy()
  ...
  // 没有遍历 textureCache
}
```

```ts
// packages/gfx/src/renderer/gpu/index.ts:681-691
deleteTexture(texture: GPUTexture): void {
  // Drop cache entries that point at the texture being destroyed...
  for (const [source, byOptions] of this.textureCache) {
    for (const [key, tex] of byOptions) {
      if (tex === texture) byOptions.delete(key)
    }
    if (byOptions.size === 0) this.textureCache.delete(source)
  }
  texture.destroy()
}
```

**整改建议**

1. 在 `destroy()` 中遍历 `textureCache`，对每个 `GPUTexture` 调用 `destroy()`，然后 `textureCache.clear()`。
2. 同时清理 `samplers`（`GPUSampler` 虽小，但保持一致）和 `textureIds`（WeakMap 可自动回收）。
3. 增加测试：创建纹理后调用 `destroy()`，断言 `texture.destroy()` 被调用。

**工作量**：小（约 0.5 天）。

---

### TEX-09（P2）GL `srgb` 在 WebGL1 和压缩纹理上被静默忽略；缓存键仍包含 `srgb`

**现象**

WebGL1 上下文没有 `SRGB8_ALPHA8`，`internalFormat` 回退为 `gl.RGBA`，`srgb: true` 被静默忽略。`CompressedTextureSource` 路径使用 `source.glFormat` 调用 `compressedTexImage2D`，同样忽略 `internalFormat`/`srgb`。缓存键仍包含 `srgb`，导致同一压缩源在 `srgb: true/false` 下创建两份相同纹理。

**标准**

WebGL1 核心没有 sRGB 纹理格式（`EXT_sRGB` 扩展提供 `SRGB_EXT`/`SRGB_ALPHA_EXT`）；压缩格式的 sRGB 属性由格式本身决定。

**影响**

调用方请求 `srgb: true` 时，在 WebGL1 或压缩纹理上得到线性采样且没有警告；缓存出现重复条目。

**证据**

```ts
// packages/gfx/src/utils.ts:341
? `${options.wrapS ?? 'c'}|${options.wrapT ?? 'c'}|${options.minFilter ?? 'n'}|${options.magFilter ?? 'n'}|${options.srgb ? 's' : 'l'}`
```

```ts
// packages/gfx/src/utils.ts:356-358
// WebGL2 can decode sRGB in hardware; WebGL1 (frozen) keeps the linear upload.
const srgbFormat = (gl as Partial<WebGL2RenderingContext>).SRGB8_ALPHA8
const internalFormat = options?.srgb && srgbFormat ? srgbFormat : gl.RGBA
```

```ts
// packages/gfx/src/utils.ts:362-371
} else if (isCompressedTextureSource(source)) {
  ...
  gl2.compressedTexImage2D(gl.TEXTURE_2D, level, source.glFormat, lw, lh, 0, source.levels[level].data)
}
```

**整改建议**

1. 在 `TextureOptions.srgb` 的 JSDoc 中明确：WebGL1 与压缩源不支持该选项（或由压缩格式决定）。
2. 可选：在 WebGL1 上检测 `EXT_sRGB` 并使用 `SRGB_EXT`/`SRGB_ALPHA_EXT`。
3. 压缩源的缓存键不区分 `srgb`，或把 `srgb` 与 `glFormat` 的 sRGB 属性关联。

**工作量**：小（约 0.5 天）。

---

### TEX-10（P2）WebGPU 压缩纹理路径忽略 `magFilter`/`minFilter`

**现象**

压缩纹理路径在创建后固定设置 `__filter = 'linear'`，没有读取 `options.magFilter`/`minFilter`。

**标准**

采样器过滤应遵循调用方传入的选项。

**影响**

压缩纹理在 WebGPU 上始终线性过滤；如果调用方请求 `NEAREST`，与 GL 后端行为不一致。

**证据**

```ts
// packages/gfx/src/renderer/gpu/index.ts:635
;(texture as unknown as { __filter: 'nearest' | 'linear' }).__filter = 'linear'
```

**整改建议**

与非压缩路径一致，根据 `options.magFilter`（以及后续的完整采样状态）推导过滤模式。

**工作量**：小（约 0.25 天）。

---

### TEX-11（P2）WebGPU `deleteTexture` 不清理引用该纹理的 `bindGroups`

**现象**

`deleteTexture` 会移除 `textureCache` 中的条目并销毁纹理，但 `bindGroups` 缓存（键包含纹理 ID）仍保留引用该纹理视图的 bind group。

**标准**

资源生命周期：bind group 持有纹理视图；纹理销毁后，相关 bind group 不应继续被复用。

**影响**

`bindGroups` Map 中残留失效 bind group，纹理频繁创建/删除时内存增长；若被复用可能触发 WebGPU 验证错误。

**证据**

```ts
// packages/gfx/src/renderer/gpu/index.ts:681-691
deleteTexture(texture: GPUTexture): void {
  for (const [source, byOptions] of this.textureCache) {
    for (const [key, tex] of byOptions) {
      if (tex === texture) byOptions.delete(key)
    }
    if (byOptions.size === 0) this.textureCache.delete(source)
  }
  texture.destroy()
}
```

```ts
// packages/gfx/src/renderer/gpu/index.ts:2086-2113
private bindGroup(textures: (GPUTexture | null)[], skipTonemap: boolean, speckleStrength = 0): GPUBindGroup {
  const key = textures.map((t) => this.textureId(t)).join(',') + ...
  let g = this.bindGroups.get(key)
  ...
}
```

**整改建议**

1. 在 `deleteTexture` 中按纹理 ID 驱逐 `bindGroups` 中包含该 ID 的条目。
2. 或者简单地在 `deleteTexture` 时清空 `bindGroups`（重建成本可接受时）。

**工作量**：小（约 0.5 天）。

---

### TEX-12（P2）GL `textureCache` 强引用源/纹理，无淘汰；`destroy()` 不清理

**现象**

`textureCache` 是 `WeakMap<GlContext, Map<BitmapSource, Map<string, WebGLTexture>>>`。外层 WeakMap 以 GL 上下文为键，但内层 `Map` 强引用源对象和纹理对象。没有针对动态源（canvas/video）的更新或淘汰机制；`WebGLRenderer.destroy()` 也没有清理该缓存。

**标准**

资源管理：动态纹理需要更新/淘汰路径；渲染器销毁应释放其拥有的资源。

**影响**

- 动态源（每帧变化的 canvas 等）会不断累积缓存条目，造成内存增长。
- 渲染器销毁后，缓存纹理仍保留在 GL 上下文中，直到上下文丢失。
- 源对象被强引用，无法 GC。

**证据**

```ts
// packages/gfx/src/utils.ts:219-222
const textureCache = new WeakMap<
  GlContext,
  Map<BitmapSource, Map<string, WebGLTexture>>
>()
```

```ts
// packages/gfx/src/renderer/gl/index.ts:2003-2043
destroy() {
  ...
  renderContextMap.delete(this.gl)
}
```

**整改建议**

1. 在 `utils.ts` 导出 `clearTextureCache(gl)`，在 `WebGLRenderer.destroy()` 中调用。
2. 为动态纹理提供 `updateTexture` 或 `deleteTexture` 的明确文档；当前源按引用缓存，修改源内容不会重新上传。
3. 考虑把内层源键改为 `WeakMap`（需配合显式删除，避免纹理泄漏）。

**工作量**：小–中（约 0.5–1 天）。

---

### TEX-13（P2）`staticBranch` 未被 2D 图元推导，2D 批处理未使用 `staticContent`；文档表述过强

**现象**

`GfxNode.staticBranch` 的文档写着“`<group>` and the primitives derive it from their own props”。实际只有 `group.ts` 收窄 `staticBranch`，只有 3D `mesh.ts` 通过 `staticContent` 消费它。2D 图元（如 `rect.ts`）调用 `node.addShape` 时不传 `staticContent`；`transformGroup` 只有在所有 item 都 `staticContent === true` 时才使用静态缓存。

**标准**

静态子树缓存是优化，不影响正确性；但文档应准确描述实现范围。

**影响**

- 2D 静态场景不会受益于静态缓存。
- 2D 叶子节点的 `staticBranch` 只是从父节点继承，不会因自身响应式 prop 被收窄。
- 文档与实现不一致，容易误导组件作者。

**证据**

```ts
// packages/gfx/src/node.ts:146-154
/**
 * True when neither this node nor any ancestor was given a reactive prop.
 * ...
 * `<group>` and the primitives derive it from their own props — a component never has to state
 * it by hand.
 */
staticBranch: boolean
```

```ts
// packages/gfx/src/components/2d/group.ts:125-136
const staticChildren =
  groupNode.staticBranch &&
  ![
    props.x, props.y, props.z,
    props.rotation, props.rotationX, props.rotationY, props.rotationZ,
    props.scaleX, props.scaleY, props.scaleZ,
    props.visible, props.opacity,
  ].some(isReactiveValue)
groupNode.staticBranch = staticChildren
```

```ts
// packages/gfx/src/components/2d/rect.ts:135-140
node.addShape(
  `rect-${width}-${height}`,
  cachedGeometry,
  color,
  finalTransform
)
```

```ts
// packages/gfx/src/renderer/base.ts:1929
if (items.length > 0 && items.every((it) => it.staticContent === true)) {
```

**整改建议**

1. 如果目标是让 2D 也享受静态缓存：在 2D 图元中根据 `staticBranch` 与自身 prop 的 `isReactiveValue` 推导 `staticContent`，并传入 `addShapeWith`。
2. 如果当前只打算支持 3D：更新 `GfxNode.staticBranch` 文档，明确当前只有 `group` 收窄、3D `mesh` 消费，2D 图元尚未接入。
3. 增加测试覆盖 2D 静态/响应式分支的 `staticBranch` 值。

**工作量**：中（约 1 天，若实现 2D 静态缓存）。

---

### TEX-14（P2）帧循环健壮性：异常后状态、连续循环停止、同步调度器死锁、`destroy` 期间重排

**现象**

1. `draw()` 在 `beginFrame()` 之前就把 `needsFullRedraw = false`；如果绘制过程中抛异常，渲染器会保持“干净”状态，不会自动重试。
2. `continuousRender` 循环在 `draw()` 之后才调用 `scheduleFrame(loop)`；如果 `draw()` 抛异常，下一帧不会被调度，连续渲染永久停止。
3. `scheduleDraw` 在调用 `scheduleFrame` 之后才赋值 `cancelScheduled`；如果自定义 `schedule` 同步执行回调，回调会把 `cancelScheduled` 置为 null，随后赋值又把它设为非 null，导致后续 `scheduleDraw` 永远提前返回（死锁）。
4. 连续循环没有 `destroyed` 标志；如果在 `draw()` 期间调用 `destroy()`，循环在 `draw()` 返回后仍会调度下一帧，可能“复活”已销毁的渲染器。
5. `draw()` 没有重入保护；在绘制回调中调用 `requestRedraw()` 会递归进入 `draw()`。

**标准**

健壮的帧调度应具备错误恢复、可取消性和重入保护。

**影响**

单次绘制异常可能导致事件驱动或连续渲染停止；同步调度器会死锁；销毁期间可能重新调度帧。

**证据**

```ts
// packages/gfx/src/renderer/base.ts:843-844
draw() {
  if (!this.needsFullRedraw) return
  this.needsFullRedraw = false
```

```ts
// packages/gfx/src/renderer/base.ts:788-795
if (this.options.continuousRender) {
  const loop = () => {
    this.needsFullRedraw = true
    this.draw()
    this.cancelContinuous = this.scheduleFrame(loop)
  }
  this.cancelContinuous = this.scheduleFrame(loop)
}
```

```ts
// packages/gfx/src/renderer/base.ts:806-822
private scheduleDraw() {
  if (this.options.continuousRender) return
  if (this.cancelScheduled !== null) return

  const cancel = this.scheduleFrame(() => {
    this.cancelScheduled = null
    this.draw()
  })
  this.cancelScheduled = () => {
    cancel()
    this.cancelScheduled = null
  }
}
```

**整改建议**

1. 用 `try/finally` 包裹 `draw()`：异常时恢复 `needsFullRedraw = true`（或记录错误并重新调度）。
2. 连续循环在 `finally` 中排下一帧，或在 `draw()` 之前排下一帧；增加 `destroyed` 标志，`destroy()` 时置位，循环检查后不再调度。
3. `scheduleDraw` 使用 `pending` 布尔值，在调用 `scheduleFrame` 之前置位；回调中清除。
4. 增加 `drawing` 重入保护：绘制期间收到 `requestRedraw` 时只置脏标志，不递归调用 `draw()`。

**工作量**：小–中（约 0.5–1 天）。

---

## 4. 有意为之的取舍

以下行为是 gfx 的设计选择，不是标准违规；建议保留，但补充文档或能力提示。

### 4.1 纹理坐标原点：左上角约定

- **标准**：WebGL / OpenGL 纹理坐标原点在左下角（`v=0` 在底部）；WebGPU 在左上角（`v=0` 在顶部）；图片本身是左上角原点。
- **gfx 现状**：GL `createTexture` 不设置 `UNPACK_FLIP_Y_WEBGL`（默认 false），图片顶行落在 `v=0`；WebGPU `copyExternalImageToTexture` 默认 `flipY: false`，图片顶行也在 `v=0`。两个后端一致，gfx 的 UV 约定是左上角原点。
- **评价**：这是 gfx 的实现选择，不是 WebGL 标准规则。它让 UV 与图片像素坐标一致，使用方便；但熟悉 OpenGL 的开发者可能预期左下角原点。
- **建议**：在 `createTexture`、`TextureOptions` 和组件文档中明确写出“gfx 使用左上角 UV 原点（`v=0` 对应图片顶部）”，并说明与 WebGL/OpenGL 标准约定的差异。

### 4.2 默认采样参数：`NEAREST` + `CLAMP_TO_EDGE`

- **标准**：WebGL 默认是 `LINEAR` + `REPEAT`（POT 纹理）。
- **gfx 现状**：`createTexture` 默认 `NEAREST` + `CLAMP_TO_EDGE`，面向像素风精灵。
- **评价**：合法且合理，只是不同于 WebGL 默认值；已在 `TextureOptions` 注释中说明。
- **建议**：保持现状；在文档中强调“默认值不同于 WebGL 默认值”。

### 4.3 WebGL1 冻结策略

- **标准**：WebGL1 是独立的 API 版本，支持 POT 限制、`EXT_sRGB` 等扩展；WebGL2 是超集。
- **gfx 现状**：gfx 把 WebGL1 视为冻结的兼容路径，优先 WebGL2：`mergedGrouping` 在 WebGL1 为 false（每组一张纹理），`srgb` 在 WebGL1 被忽略，`texIndex` 仅 WebGL2 使用。
- **评价**：这是 gfx 的工程策略，不是 WebGL 标准规定。作为兼容路径可以接受，但调用方需要知道能力差异。
- **建议**：在文档中列出 WebGL1 的能力差异；对 `srgb: true` 在 WebGL1 上给出警告或能力查询 API。

### 4.4 多纹理批处理：`u_tex[4]` + `a_texIndex`

- **标准**：多纹理合并不是图形 API 的通用能力，而是批处理层的优化。GLSL ES 3.00 要求 sampler 数组使用常量索引；WGSL 要求 `textureSample` 在统一控制流中调用，且没有 sampler 数组。
- **gfx 现状**：WebGL2 用 `uniform sampler2D u_tex[4]` + `flat out int v_texIdx` + 展开的 `if/else` 链；WebGPU 用 4 个独立 `texture_2d<f32>` 绑定 + 共享 `sampler` + `@interpolate(flat)` + `textureSampleLevel`；WebGL1 回退为每组一张纹理。
- **评价**：实现符合 GLSL ES 3.00 与 WGSL 规范，是合理的 gfx 设计。需要修复 TEX-03 的 `texIndexStale` 问题，并补齐 WebGPU 的采样器状态（TEX-01）。
- **建议**：保留该设计；在文档中说明“多纹理合并是 gfx 批处理优化，不是 API 通用能力”。

### 4.5 默认输出传递函数：ACES + 1/1.15 gamma lift

- **标准**：sRGB 是分段传递函数（低值段线性，高值段约 2.4 次幂）；渲染应在线性光空间进行，最终输出编码回 sRGB。
- **gfx 现状**：`srgbToLinearChannel` 实现了标准 sRGB 分段曲线（`utils.ts:55-57`）。默认输出使用 ACES 色调映射 + `1/1.15` gamma lift；只有设置 `colorSpace: 'srgb'` 时才写出标准 sRGB 曲线，此时宿主需要传入线性颜色。
- **评价**：这是 gfx 的历史/风格选择，不是标准 sRGB 管线。对已有场景保持兼容是合理的，但需要明确文档。
- **建议**：在 `colorSpace` 选项和 `TextureOptions.srgb` 文档中说明默认 gamma lift 与标准 sRGB 曲线的区别；新项目建议使用 `colorSpace: 'srgb'` + 线性颜色 + sRGB 纹理。

### 4.6 `markDirty` / `scheduleDraw` / `requestRedraw` / `continuousRender`

- **标准**：通用响应式渲染循环使用脏标记 + rAF 合并调度；事件驱动只在脏时绘制，连续渲染每帧绘制；宿主驱动的立即刷新使用同步重绘入口。
- **gfx 现状**：`markDirty` 置 `needsFullRedraw` 并调用 `scheduleDraw`；`scheduleDraw` 用 `cancelScheduled` 合并同帧多次调用；`requestRedraw` 同步绘制并忽略 `continuousRender`；`continuousRender` 启动 rAF 循环。
- **评价**：主链路符合通用模式，设计合理。`requestRedraw` 的同步语义是宿主驱动的逃生口，可接受。
- **建议**：保留；修复 TEX-14 的健壮性问题。

### 4.7 `staticBranch` / `staticContent` 静态缓存

- **标准**：静态子树缓存是保留模式 UI / 场景图的常见优化；缓存键必须覆盖所有影响缓存数据的输入。
- **gfx 现状**：`staticBranch` 从父节点继承并由 `group.ts` 按自身 prop 收窄；`staticContent` 是 `ShapeOptions` 的显式选项；`transformGroup` 在所有 item 都是 `staticContent` 时缓存变换后的流。
- **评价**：设计合理；需要修复 TEX-07（签名遗漏颜色）并明确 2D 范围（TEX-13）。
- **建议**：保留；补齐签名与文档。

### 4.8 `needsFullRedraw` 单布尔值 / 全量重绘

- **标准**：现代渲染器通常支持局部重绘/脏矩形；全量重绘是简化实现。
- **gfx 现状**：v1 一律全量重绘，`needsFullRedraw` 是单个布尔值。
- **评价**：作为 v1 简化可以接受；性能敏感场景需要后续支持局部重绘。
- **建议**：在文档中明确当前是全量重绘；保留 `needsFullRedraw` 作为未来扩展点。

---

## 5. 优先整改路线

### 5.1 P0

本次审查未发现 P0 级问题（没有在常见路径上导致崩溃或数据丢失的缺陷）。

### 5.2 P1（优先）

1. **TEX-03**：GL `texIndexStale` 全局标志被 sealed 路径提前清除——混合 fast-lane/legacy 场景可能渲染错误，优先修复。
2. **TEX-01**：WebGPU `samplerFor` 忽略 wrap / `minFilter` / mipmap / 多纹理逐纹理过滤——影响 WebGPU 与 GL 的渲染一致性。
3. **TEX-02**：WebGPU `createTexture` 不支持 sRGB——影响颜色一致性。
4. **TEX-04**：GL `deleteTexture` 不失效 `textureCache`——删除后重建会拿到失效句柄。
5. **TEX-05**：GL `createTexture` 未显式设置 `UNPACK_FLIP_Y_WEBGL` / `UNPACK_COLORSPACE_CONVERSION_WEBGL`——状态泄漏与数据纹理损坏风险。
6. **TEX-06**：GL mipmap 生成条件遗漏多种 `TexImageSource`、非 DOM 宿主 `ReferenceError`、WebGL1 NPOT 静默失败。
7. **TEX-07**：`staticSignature` 遗漏 `item.color`——`staticContent` 缓存可能返回过期颜色。
8. **TEX-08**：WebGPU `destroy()` 不销毁 `textureCache` 纹理——显存泄漏。

### 5.3 P2（随后）

1. **TEX-09**：GL `srgb` 在 WebGL1/压缩纹理上的文档与缓存键处理。
2. **TEX-10**：WebGPU 压缩纹理路径的过滤选项。
3. **TEX-11**：WebGPU `deleteTexture` 清理相关 `bindGroups`。
4. **TEX-12**：GL `textureCache` 淘汰与 `destroy()` 清理。
5. **TEX-13**：2D `staticBranch` / `staticContent` 范围与文档。
6. **TEX-14**：帧循环健壮性（异常恢复、连续循环、同步调度器、`destroy` 期间重排）。

### 5.4 建议补充的回归测试

- **GL 纹理**：
  - 多纹理 legacy 组 → sealed run → 单纹理 legacy 组，验证 `a_texIndex` 全为 0。
  - buffer 扩容 → sealed run → 单纹理 legacy 组，验证不采样未绑定纹理单元。
  - `createTexture` → `deleteTexture` → `createTexture`（相同 source/options），验证返回新纹理。
  - 外部设置 `UNPACK_FLIP_Y_WEBGL = true` 后调用 `createTexture`，验证纹理方向不受影响。
  - `OffscreenCanvas` / `HTMLVideoElement` / `ImageData` + mipmap filter，验证 mipmap 生成。
  - WebGL1 NPOT + mipmap filter，验证回退或明确错误。
  - `staticContent: true` 的 item 改变颜色，验证缓存重建。
- **WebGPU 纹理**：
  - `wrapS: REPEAT` / `wrapT: REPEAT`，验证采样重复而非 clamp。
  - `minFilter: LINEAR_MIPMAP_LINEAR`，验证 mipmap 行为或明确拒绝。
  - 多纹理组混合 `NEAREST` / `LINEAR`，验证逐纹理过滤。
  - `srgb: true`，验证 `rgba8unorm-srgb` 与 GL 颜色一致。
  - `destroy()` 后验证缓存纹理已销毁。
  - `deleteTexture` 后验证相关 bind group 被清理。
- **帧循环**：
  - `draw()` 抛异常后，事件驱动与连续渲染都能恢复。
  - 自定义同步 `schedule` 下多次 `markDirty` 不死锁。
  - `draw()` 期间调用 `destroy()`，连续循环不再调度下一帧。
  - `draw()` 期间调用 `requestRedraw()`，不递归重入。
