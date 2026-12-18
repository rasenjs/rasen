# 07 · 进阶模块标准合规审查（材质 / 后处理 / 阴影 / 实例化 / 密封快车道 / WebGPU）

> 审查对象：`@rasenjs/gfx` 的进阶渲染通道。  
> 审查原则：以行业标准（WebGL 1.0/2.0、GLSL ES 1.00/3.00、WebGPU/WGSL、OpenGL 约定、标准 PBR、HDR 后处理、阴影贴图、实例化）为参照，gfx 只是其中一种实现。  
> 严重级别：**P0** = 明显错误渲染或违反核心规范，应优先修复；**P1** = 重要正确性/跨后端一致性问题；**P2** = 简化、健壮性、文档或性能问题。

---

## 1. 范围

本次审查覆盖以下文件与模块：

| 模块 | 文件 |
| --- | --- |
| 材质 / PBR | `packages/gfx/src/materials/pbr.ts`、`packages/gfx/src/materials/scene.ts` |
| 材质 pass（GL / WebGPU） | `packages/gfx/src/renderer/base.ts`（`MaterialOptions`、`createMaterial`、`drawMaterial`、`destroyMaterial`）、`packages/gfx/src/renderer/gl/index.ts`（`createMaterialProgram`、`drawMaterialPass`）、`packages/gfx/src/renderer/gpu/index.ts`（`createMaterialProgram`、`drawMaterialPass`） |
| 后处理 | `packages/gfx/src/renderer/gl/post.ts`、`packages/gfx/src/renderer/gl/index.ts`（`setPost`、`endFrame`） |
| 阴影贴图 | `packages/gfx/src/renderer/gl/shadow.ts`、`packages/gfx/src/renderer/gl/shader.ts`（阴影采样块）、`packages/gfx/src/renderer/gpu/shadow.ts`、`packages/gfx/src/renderer/gpu/shaders.ts`（阴影采样块） |
| 实例化 | `packages/gfx/src/renderer/gl/instanced.ts`、`packages/gfx/src/renderer/gl/shader.ts`（`INSTANCED_*`）、`packages/gfx/src/renderer/gl/index.ts`（`drawWorld` 集成） |
| 密封快车道 | `packages/gfx/src/renderer/base.ts`（`beginMesh` / `endMesh` / `SealedMesh`） |
| WebGPU 后端 | `packages/gfx/src/renderer/gpu/index.ts`、`packages/gfx/src/renderer/gpu/shaders.ts`、`packages/gfx/src/renderer/gpu/shadow.ts` |
| 共享数学 / 相机 | `packages/gfx/src/camera.ts`、`packages/math/src/mat4x4.ts`（用于验证 NDC z 约定） |

---

## 2. 结论摘要

### 2.1 问题总表

| ID | 级别 | 问题 | 标准依据 | gfx 现状 | 建议 |
| --- | --- | --- | --- | --- | --- |
| ADV-01 | **P0** | WebGPU 投影矩阵未适配 NDC z `[0,1]` | WebGPU NDC z ∈ `[0,1]`；OpenGL/WebGL ∈ `[-1,1]` | 直接复用 `computeCameraMatrix` 的 OpenGL 风格投影并写入 `FRAME_LAYOUT.projection` | 增加 WebGPU z 重映射或专用投影矩阵；补深度一致性测试 |
| ADV-02 | **P0** | WebGPU 材质 pass 每帧复用同一 vertex/uniform buffer，多次 draw 互相覆盖 | WebGPU `queue.writeBuffer` 在 command buffer 之前执行；per-draw 数据需独立 buffer/动态偏移 | 每材质一个 `vertexBuffer`/`uniformBuffer`，每次 draw 覆盖写入 | 使用 per-draw buffer 或动态 uniform buffer；补多 draw 测试 |
| ADV-03 | **P0** | WebGPU 阴影采样 NDC z 与纹理原点错误 | WebGPU NDC z ∈ `[0,1]`；纹理原点左上 | WGSL 用 `ndc * 0.5 + 0.5` 且 `cur = uvz.z`，uv.y 未翻转 | 改为 `cur = ndc.z`、`uv.y = 0.5 - ndc.y * 0.5`；补阴影测试 |
| ADV-04 | **P0** | `InstancedRenderer` 顶点数取自 `colorBuffer` 大小 | `drawArraysInstanced` 的 `count` 是基础几何顶点数 | 绑定 `colorBuffer` 后查询 `BUFFER_SIZE / 12` | 保存 `baseVertexCount` 或查询 `positionBuffer` 大小 |
| ADV-05 | **P1** | WebGPU 材质 uniform 布局与 `PBR_WGSL` / `MATERIAL_BUILTIN_UNIFORMS` 不一致 | WGSL uniform 结构体必须与 buffer 字节偏移严格一致 | `PBR_WGSL` 只声明 `viewProj`/`model`；`sceneWgsl` 跳过 `u_projection`；`PBR_UNIFORMS` 含内置项 | 建立单一内置顺序；去重 declared 内置项；用同一生成器生成 WGSL 结构 |
| ADV-06 | **P1** | WebGPU 材质 pass 忽略 `indices` / `textures` / `samplers` / `castShadow`，且无错误校验 | `MaterialDraw` 契约；WebGPU 支持 `drawIndexed`、纹理/采样器、异步校验 | 仅 `pass.draw`；bind group 只有 uniform；阴影只收集 `shadowCasters` | 实现索引/纹理/采样器/阴影 caster；用 `pushErrorScope` 校验 |
| ADV-07 | **P1** | PBR BRDF 偏离标准（能量守恒、Smith k、法线矩阵） | Cook-Torrance：`kD=(1-F)(1-metallic)`；直接光 `k=(r+1)^2/8`；法线矩阵逆转置 | 漫反射缺 `(1-F)`；`k=alpha*0.5`；法线用 `mat3(u_model)` | 修正 BRDF 与法线矩阵；补数值测试 |
| ADV-08 | **P1** | PBR 着色器未做输出色彩管理 | 线性 HDR 输出应经 ACES + sRGB 分段编码，或交给后处理 | `PBR_FRAGMENT_SHADER` / `PBR_WGSL` 直接输出线性色 | 提供带 `sceneOutput` 的变体或明确文档化 |
| ADV-09 | **P1** | 后处理全屏顶点着色器未显式指定 attribute location | GLSL ES 3.00 不保证未声明 `layout(location=...)` 的属性位置 | `FULLSCREEN_VERTEX` 无 `layout`，VAO 固定启用 0/1 | 加 `layout(location=0/1)` 或链接后查询 |
| ADV-10 | **P1** | 后处理 `readPixel` 对 RGBA8 目标使用 `gl.FLOAT` | WebGL2 `readPixels` 的 format/type 必须匹配颜色缓冲格式 | 固定 `gl.RGBA, gl.FLOAT`；RGBA8 回退时非法 | 按目标格式选择 `UNSIGNED_BYTE` 或查询 `IMPLEMENTATION_COLOR_READ_TYPE` |
| ADV-11 | **P1** | GL 材质 pass 未填充 `u_ground` / `u_sun` | 内置 uniform 契约应跨后端一致 | `MATERIAL_BUILTIN_UNIFORMS` 含这两项，GL pass 未设置；WebGPU 已写 | 在 GL `drawMaterialPass` 中设置 `u_ground`/`u_sun` |
| ADV-12 | **P2** | WebGPU 材质混合状态与 GL 不一致，且忽略 `transparent` | 混合方程与 `transparent` 语义应跨后端一致 | WebGPU 无条件混合；alpha 因子与 GL `blendFunc` 不同；screen 因子不同 | 对 opaque normal 关闭混合；统一因子表；补跨后端测试 |
| ADV-13 | **P2** | `ShadowRenderer` 依赖调用方深度状态并泄漏顶点属性状态 | 渲染 pass 应设置自身依赖状态；VAO/属性状态应恢复 | 未显式 `DEPTH_TEST`/`depthMask`/`CULL_FACE`；启用 `a_position` 后未禁用 | 显式设置并恢复状态；WebGL2 使用专用 VAO |
| ADV-14 | **P2** | WebGPU 阴影 PCF 间距与 GLSL 不一致 | 跨后端 PCF 核半径应一致 | WGSL ±2 纹素；GLSL `8/2048` = ±8 纹素 | 统一为 ±8 或 ±2；补对比测试 |
| ADV-15 | **P2** | 后处理 `floatTargets` 标志可能与实际目标格式不一致；回退/resize 未复查完整性 | 能力标志应反映实际格式；FBO 分配后应验证完整性 | `floatOk` 只算一次；回退 RGBA8 后 context 仍报 true；未复查 FBO | 暴露实际格式；回退/resize 后重新检查 |
| ADV-16 | **P2** | 后处理 `drawPass` 不支持整数/布尔 uniform | GLSL `int`/`bool` 需 `uniform1i` | 所有 `number` 都走 `gl.uniform1f` | 增加类型化 uniform 描述或文档化仅 float |
| ADV-17 | **P2** | 后处理回退拷贝使用 2.2 gamma 而非标准 sRGB 分段曲线 | sRGB 传输函数是分段曲线 | `COPY_FRAGMENT` 用 `pow(c, 1/2.2)` | 改用标准分段 sRGB |
| ADV-18 | **P2** | `InstancedRenderer` 是独立路径，启用后绕过普通批处理且缺少光照/色彩管理 | 实例化应与场景管线组合；输出应遵循色彩管理 | `drawWorld` 只 flush 实例化；shader 仅输出 `v_color`；每次 flush 分配数组 | 同时 flush 两条路径或文档化独占模式；补光照/输出变换；复用数组 |
| ADV-19 | **P2** | 密封快车道缺少边界校验与阴影投射 | API 应校验缓冲区边界；不透明世界几何应可投射阴影 | `endMesh` 不校验计数；不推送 `shadowCasters`；单 span 复用 | 校验计数/span 归属；增加 `castShadow` 支持；补测试 |
| ADV-20 | **P2** | WebGPU 后端缺少后处理与实例化对等能力 | 跨后端功能对等；WebGPU 原生支持 render-to-texture / instancing | 文件头注明尚未实现；无 `PostPipeline`/`InstancedRenderer` 等价 API | 文档化功能矩阵；实现或明确标记不支持 |
| ADV-21 | **P2** | 默认着色器在 ACES 之前 clamp 到 `[0,1]` | ACES 用于压缩 HDR 高光，应在 clamp 前处理 >1 值 | GLSL/WGSL 默认着色器与 `sceneOutput` 都先 clamp 再 ACES | 先 ACES 再 clamp；补 HDR 高光测试 |

### 2.2 合规项（抽查）

以下实现符合标准或属于合理做法，审查中未发现规范性问题：

- `FRAME_LAYOUT` 的字节偏移与 WGSL `Uniforms` 结构体一致（`view` 0、`projection` 64、`lightDir` 128、`ambient` 144、`useTexture` 156、…、`speckleStrength` 292、`byteLength` 304），符合 WGSL uniform 地址空间对齐规则（`packages/gfx/src/renderer/gpu/shaders.ts:45-73`、`130-165`）。
- `ENGINE_BINDINGS` 将 4 个纹理槽拆成独立 binding，阴影贴图声明为 `unfilterable-float` 并用 `textureLoad` 读取，符合 WebGPU 对不可过滤纹理的规则（`gpu/shaders.ts:84-93`、`gpu/index.ts:1936-1967`、`gpu/shaders.ts:267-278`）。
- `GpuShadowMap` 用 `r32float` 颜色目标保存深度、`depth32float` 作为深度附件，避免硬件 PCF 不可用的问题；这是有意的设计取舍（`gpu/shadow.ts:1-30`、`88-111`）。
- `PostTargetImpl` 优先 `RGBA16F`，通过 `EXT_color_buffer_float` / `EXT_color_buffer_half_float` 探测浮点渲染能力，不支持时回退 `RGBA8`，符合 WebGL2 能力探测的常规做法（`gl/post.ts:138-150`、`203-210`、`427-436`）。
- `ShadowRenderer` 在 WebGL2 下使用 `drawBuffers([gl.NONE])` / `readBuffer(gl.NONE)` 创建纯深度 FBO，符合 WebGL2 规范（`gl/shadow.ts:104-118`）。
- `InstancedRenderer` 使用 `vertexAttribDivisor(loc, 1)` 与 `drawArraysInstanced`，是标准的 WebGL2 实例化写法（`gl/instanced.ts:127-152`；顶点数 bug 见 ADV-04）。
- `PostContextImpl` 使用全屏三角形（`(-1,-1),(3,-1),(-1,3)`）而非全屏四边形，是标准且高效的后处理几何（`gl/post.ts:283-288`）。
- `PostPipeline` 为 opt-in，未安装时保持直画路径，符合“后处理不改变默认行为”的设计（`gl/post.ts:10-12`、`gl/index.ts:487-507`）。
- WebGPU 主 pass 首次 `loadOp: 'clear'`、后续 `'load'`，避免 mid-draw flush 清空已绘制内容，符合 WebGPU render pass 语义（`gpu/index.ts:913-933`）。
- PBR 的 BRDF 结构（GGX 法线分布、Smith 几何项、Schlick 菲涅尔）方向正确；具体偏差见 ADV-07。

---

## 3. 详细发现

### ADV-01 · P0 · WebGPU 投影矩阵未适配 NDC z `[0,1]`

**现象**  
WebGPU 后端直接复用与 GL 后端相同的 `computeCameraMatrix`，并把生成的投影矩阵原样写入 `FRAME_LAYOUT.projection`。`Mat4x4f.perspective` / `Mat4x4f.ortho` 是 OpenGL 风格，NDC z 范围为 `[-1,1]`。

**标准**  
WebGPU 的 NDC z 范围是 `[0,1]`；OpenGL/WebGL 是 `[-1,1]`。WebGPU 会裁剪 `z < 0` 的顶点，深度缓冲也按 `[0,1]` 解释。

**影响**  
3D 透视/正交相机在 WebGPU 上近平面几何会被裁剪，深度范围错误；2D 正交相机因 `z=0` 恰好落在 `[0,1]` 内而暂时正常，掩盖了问题。

**证据**
```ts
// packages/gfx/src/renderer/gpu/index.ts:582-585
private applyCameraProjection() {
  const { projection, view } = computeCameraMatrix(this.camera, this.width, this.height)
  this.setProjectionMatrix(projection)
  this.setViewMatrix(view)
}
```
```ts
// packages/gfx/src/renderer/gpu/index.ts:1743
p.set(this.projectionMatrix.source, FRAME_LAYOUT.projection / 4)
```
```ts
// packages/math/src/mat4x4.ts:253-263
static perspective(fov, aspect, near, far) {
  ...
  0, 0, (far + near) * nf, -1,
  0, 0, 2 * far * near * nf, 0
}
```

**整改建议**  
在 WebGPU 后端增加 z 重映射矩阵（将 `[-1,1]` 映射到 `[0,1]`），或提供 `perspectiveWebGPU` / `orthoWebGPU`；在 `applyCameraProjection` / `setProjectionMatrix` 中按后端适配。增加 GL/WebGPU 深度一致性测试（近平面、远平面、中间深度）。

**工作量** M（1–2 天）

---

### ADV-02 · P0 · WebGPU 材质 pass 每帧复用同一 vertex/uniform buffer，多次 draw 互相覆盖

**现象**  
每个材质只创建一个 `vertexBuffer` 和一个 `uniformBuffer`。`drawMaterialPass` 对每次 draw 调用 `queue.writeBuffer` 覆盖同一 buffer，然后记录 `pass.draw`。

**标准**  
WebGPU 的 `queue.writeBuffer` 是队列操作，在提交的 command buffer 之前执行。同一 render pass 内多次 draw 若共享 buffer，必须使用独立 buffer、动态偏移（dynamic uniform buffer）或 storage buffer。

**影响**  
同一材质被多次 `drawMaterial`（多网格共享材质）时，所有 draw 都使用最后一次写入的顶点和 uniform，渲染结果错误。这是 WebGPU 常见的“写入早于执行”陷阱。

**证据**
```ts
// packages/gfx/src/renderer/gpu/index.ts:1033-1040
const uniformBuffer = device.createBuffer({ ... })
const bindGroup = device.createBindGroup({
  layout: pipeline.getBindGroupLayout(0),
  entries: [{ binding: 0, resource: { buffer: uniformBuffer } }],
})
```
```ts
// packages/gfx/src/renderer/gpu/index.ts:1080-1093
const bytes = draw.vertices.byteLength
if (!record.vertexBuffer || record.vertexBufferBytes < bytes) { ... }
this.device.queue.writeBuffer(record.vertexBuffer, 0, draw.vertices)
```
```ts
// packages/gfx/src/renderer/gpu/index.ts:1137-1148
this.device.queue.writeBuffer(record.uniformBuffer, 0, data)
pass.setPipeline(record.pipeline)
pass.setBindGroup(0, record.bindGroup)
pass.setVertexBuffer(0, record.vertexBuffer)
pass.draw(draw.vertices.length / record.strideFloats)
```

**整改建议**  
使用 per-draw buffer，或动态 uniform buffer（256 字节对齐偏移）并在 `setBindGroup` 时传动态偏移；顶点使用帧内大 buffer 切片或 per-draw buffer。增加“同一材质多次 draw”测试，验证每次 draw 的顶点/变换不同。

**工作量** M/L（2–4 天）

---

### ADV-03 · P0 · WebGPU 阴影采样 NDC z 与纹理原点错误

**现象**  
WGSL 阴影块使用 `uvz = ndc * 0.5 + 0.5` 和 `cur = uvz.z`，并用 `uvz.xy` 直接索引 `r32float` 阴影贴图。阴影 pass 把 `fragment.z`（WebGPU 深度 `[0,1]`）写入颜色目标。

**标准**  
WebGPU NDC z ∈ `[0,1]`；纹理坐标原点在左上角。阴影贴图从光源视角渲染，深度应直接使用 `ndc.z`（投影适配后），uv.y 需翻转。

**影响**  
深度比较范围错误（`uvz.z` 落在 `[0.5,1]` 而阴影贴图存 `[0,1]`），且阴影贴图垂直翻转，WebGPU 阴影基本不可用。

**证据**
```wgsl
// packages/gfx/src/renderer/gpu/shaders.ts:260-264
let sp = u.shadowMatrix * vec4<f32>(input.worldPos, 1.0);
let ndc = sp.xyz / sp.w;
let uvz = ndc * 0.5 + 0.5;
if (uvz.x >= 0.0 && ... && uvz.z <= 1.0) {
  let cur = uvz.z;
```
```wgsl
// packages/gfx/src/renderer/gpu/shaders.ts:271-278
let dims = vec2<i32>(textureDimensions(u_shadowMap));
let base = vec2<i32>(uvz.xy * vec2<f32>(dims));
...
let sd = textureLoad(u_shadowMap, coord, 0).r;
```
```ts
// packages/gfx/src/renderer/gpu/shadow.ts:173-194
// 阴影 pass 写 fragment.z 到 r32float 颜色目标
```

**整改建议**  
改为：
```wgsl
let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
let cur = ndc.z;
```
前提是 ADV-01 已把投影适配到 WebGPU NDC z `[0,1]`。增加 WebGPU 阴影测试（已知光源/平面/遮挡物）。

**工作量** S/M（0.5–1 天）

---

### ADV-04 · P0 · `InstancedRenderer` 顶点数取自 `colorBuffer` 大小

**现象**  
`flush()` 最后绑定 `colorBuffer`，随后用 `gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE) / 12` 作为 `vertexCount`。

**标准**  
`drawArraysInstanced(mode, first, count, instanceCount)` 的 `count` 是基础几何顶点数，与实例颜色缓冲大小无关。

**影响**  
`vertexCount = instanceCount * 16 / 12`，不是基础几何顶点数；实例化绘制顶点数错误（越界或截断）。例如 36 顶点立方体 + 100 实例会得到 `133` 顶点/实例。

**证据**
```ts
// packages/gfx/src/renderer/gl/instanced.ts:145-152
gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)
gl.bufferData(gl.ARRAY_BUFFER, colors, gl.DYNAMIC_DRAW)
...
const vertexCount = (gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE) as number) / 12
gl.drawArraysInstanced!(gl.TRIANGLES, 0, vertexCount, count)
```

**整改建议**  
在 `setBaseGeometry` 中保存 `baseVertexCount = vertices.length / 3`，`flush()` 使用它；或查询 `positionBuffer` 大小。增加已知几何/实例数的测试。

**工作量** S（0.5 天）

---

### ADV-05 · P1 · WebGPU 材质 uniform 布局与 `PBR_WGSL` / `MATERIAL_BUILTIN_UNIFORMS` 不一致

**现象**  
- `createMaterialProgram` 按 `declared + MATERIAL_BUILTIN_UNIFORMS(14)` 分配 uniform buffer。  
- `drawMaterialPass` 实际写 `declared + 13`（跳过 `u_projection`）。  
- `PBR_WGSL` 的 `Material` 结构在 declared 后只声明 `viewProj` 和 `model`。  
- `sceneWgsl` 的 `SCENE_WGSL_MEMBERS` 也跳过 `u_projection`。  
- `PBR_UNIFORMS` 本身包含 `u_viewProj`、`u_model`、`u_lightDir`、`u_ambient`、`u_cameraPos` 等内置项。

**标准**  
WGSL uniform 结构体布局必须与 buffer 字节偏移严格一致；内置 uniform 顺序应有单一事实来源。

**影响**  
- `PBR_WGSL` 的 `model` 实际读到 `u_view`（slot 8），PBR 在 WebGPU 上变换错误。  
- 若宿主把 `PBR_UNIFORMS` 直接传给 `MaterialOptions.uniforms`，内置项会重复，布局完全错位。  
- `sceneWgsl` 目前靠两边同时跳过 `u_projection` 才碰巧一致，但 `createMaterialProgram` 多分配一个 slot，注释与实现不符。

**证据**
```ts
// packages/gfx/src/renderer/gpu/index.ts:983-990
const declared = options.uniforms ?? []
let uniformFloats = 0
for (const uniform of declared) uniformFloats += uniform.type === 'mat4' ? 16 : 4
for (const name of MATERIAL_BUILTIN_UNIFORMS) uniformFloats += name === 'u_viewProj' || name === 'u_view' || name === 'u_model' ? 16 : 4
```
```ts
// packages/gfx/src/renderer/gpu/index.ts:1108-1136
for (const name of record.declared) { ... }
// Built-ins, in MATERIAL_BUILTIN_UNIFORMS order.
write(viewProj.source, 16)
write(this.viewMatrix.source, 16)
write(model..., 16)
write(this.lightDir, 4)
...
```
```wgsl
// packages/gfx/src/materials/pbr.ts:192-203
struct Material {
  baseColor   : vec4<f32>,
  metallic    : vec4<f32>,
  roughness   : vec4<f32>,
  lightDir    : vec4<f32>,
  lightColor  : vec4<f32>,
  ambient     : vec4<f32>,
  cameraPos   : vec4<f32>,
  viewProj    : mat4x4<f32>,
  model       : mat4x4<f32>,
};
```
```ts
// packages/gfx/src/materials/scene.ts:147-160
const SCENE_WGSL_MEMBERS = `
  u_viewProj: mat4x4<f32>,
  u_view: mat4x4<f32>,
  u_model: mat4x4<f32>,
  ...
`
```
```ts
// packages/gfx/src/renderer/base.ts:122-137
export const MATERIAL_BUILTIN_UNIFORMS = [
  'u_viewProj', 'u_view', 'u_projection', 'u_model', ...
]
```
```ts
// packages/gfx/src/materials/pbr.ts:32-44
export const PBR_UNIFORMS = [
  { name: 'u_viewProj', type: 'mat4' },
  { name: 'u_model', type: 'mat4' },
  ...
]
```

**整改建议**  
1. 建立单一 `MATERIAL_BUILTIN_UNIFORMS` 顺序，并在 GL/WebGPU/`sceneWgsl`/`PBR_WGSL` 共用。  
2. 决定是否保留 `u_projection`：要么全链路加入，要么从材质内置列表移除。  
3. WebGPU `createMaterialProgram` 对 declared 中的内置名去重（与 GL `gl/index.ts:900-902` 一致）。  
4. `PBR_WGSL` 用 `sceneWgsl` 或同一生成器生成结构体。  
5. 增加布局断言测试（类似 `webgpu-shaders.test.ts`）。

**工作量** M（1–2 天）

---

### ADV-06 · P1 · WebGPU 材质 pass 功能缺口（indices / textures / samplers / castShadow / 错误校验）

**现象**  
- `drawMaterialPass` 只调用 `pass.draw(vertexCount)`，忽略 `draw.indices`。  
- bind group 只有 binding 0 uniform，忽略 `options.samplers` 和 `draw.textures`。  
- `drawWorld` 只收集 `this.shadowCasters`，不收集 `castShadow` 的材质 draw。  
- `createMaterialProgram` 未用 `pushErrorScope` 校验 WGSL/pipeline。

**标准**  
`MaterialDraw` 契约包含 `indices`、`textures`、`castShadow`；WebGPU 支持 `drawIndexed`、纹理/采样器绑定；WebGPU 校验错误是异步的，应显式捕获。

**影响**  
索引材质在 WebGPU 上画错几何；带纹理材质无纹理；材质阴影投射缺失；无效 WGSL 静默返回 handle。

**证据**
```ts
// packages/gfx/src/renderer/gpu/index.ts:1143-1148
pass.setPipeline(record.pipeline)
pass.setBindGroup(0, record.bindGroup)
if (record.vertexBuffer) {
  pass.setVertexBuffer(0, record.vertexBuffer)
  pass.draw(draw.vertices.length / record.strideFloats)
}
```
```ts
// packages/gfx/src/renderer/gpu/index.ts:1037-1040
const bindGroup = device.createBindGroup({
  layout: pipeline.getBindGroupLayout(0),
  entries: [{ binding: 0, resource: { buffer: uniformBuffer } }],
})
```
```ts
// packages/gfx/src/renderer/gpu/index.ts:943-958
if (this.shadowMap && this.shadowMatrix) {
  ...
  this.shadowMap.render(encoder, this.shadowCasters, this.shadowMatrix.source)
}
```
```ts
// packages/gfx/src/renderer/gpu/index.ts:975-1054
// createMaterialProgram 无 pushErrorScope / popErrorScope
```

**整改建议**  
- 实现 index buffer 上传 + `drawIndexed`。  
- 扩展材质 bind group layout 支持 samplers/textures（或明确文档化 WebGPU 材质不支持纹理）。  
- 扩展 `ShadowCaster` 支持 `stride`/`positionOffset`，在 WebGPU 收集材质 caster。  
- 用 `device.pushErrorScope('validation')` 包裹 module/pipeline 创建，失败返回 `null`（与 GL 一致）。

**工作量** L（3–5 天）

---

### ADV-07 · P1 · PBR BRDF 偏离标准（能量守恒、Smith k、法线矩阵）

**现象**  
- 漫反射项 `diffuse = baseColor * (1 - metallic) / PI` 缺少 `(1 - F)`。  
- Smith-Schlick 的 `k = alpha * 0.5` 是 IBL 常用近似，不是直接光标准。  
- 法线用 `mat3(u_model)`，未使用逆转置。

**标准**  
- Cook-Torrance 能量守恒：`kD = (1 - F) * (1 - metallic)`，`diffuse = kD * albedo / PI`。  
- 直接光 Schlick-GGX：`k = (roughness + 1)^2 / 8`。  
- 法线矩阵：`transpose(inverse(mat3(model)))`。

**影响**  
掠射角漫反射能量不守恒；直接光高光形状偏离标准；非均匀缩放物体法线错误。

**证据**
```glsl
// packages/gfx/src/materials/pbr.ts:167
vec3 diffuse = u_baseColor * (1.0 - clamp(u_metallic, 0.0, 1.0)) / PI;
```
```glsl
// packages/gfx/src/materials/pbr.ts:160
float k = alpha * 0.5;
```
```glsl
// packages/gfx/src/materials/pbr.ts:97
v_normal = mat3(u_model) * a_normal;
```
```wgsl
// packages/gfx/src/materials/pbr.ts:219
result.normal = (u.model * vec4<f32>(a_normal, 0.0)).xyz;
```

**整改建议**  
- `diffuse *= (1.0 - F)`。  
- 直接光使用 `k = pow(roughness + 1.0, 2.0) / 8.0`（或明确注释这是 IBL 近似）。  
- 增加 normal matrix uniform，或在 CPU 计算逆转置；WGSL 同步修改。  
- 增加 BRDF 数值测试（能量守恒、粗糙度变化、非均匀缩放）。

**工作量** S/M（1 天）

---

### ADV-08 · P1 · PBR 着色器未做输出色彩管理

**现象**  
`PBR_FRAGMENT_SHADER` 直接 `fragColor = vec4(color, 1.0)`，`PBR_WGSL` 直接返回线性 color；未包含 `SCENE_OUTPUT_GLSL` / `SCENE_OUTPUT_WGSL` 的 ACES + sRGB 输出。

**标准**  
线性 HDR 着色结果应经 ACES 色调映射和 sRGB 分段编码后输出，或渲染到 HDR 目标由后处理统一处理。

**影响**  
PBR 材质直接输出线性色，在 sRGB 显示上偏暗/对比不对；与默认批处理着色器不一致，除非宿主手动拼接 `sceneOutput` 或启用后处理。

**证据**
```glsl
// packages/gfx/src/materials/pbr.ts:180
fragColor = vec4(color, 1.0);
```
```wgsl
// packages/gfx/src/materials/pbr.ts:271
return vec4<f32>(color, 1.0);
```
```ts
// packages/gfx/src/materials/scene.ts:26-55
export const SCENE_OUTPUT_GLSL = `... vec3 sceneOutput(...) { ... }`
```
```ts
// packages/gfx/src/renderer/gl/index.ts:1045-1048
const srgbOutLoc = record.uniforms.get('u_srgbOut')
if (srgbOutLoc) gl.uniform1f(srgbOutLoc, this.srgbOutValue && !this.post && !this.linearOutputOverride ? 1 : 0)
```

**整改建议**  
提供带 `sceneOutput` 的 PBR 变体（或 `PBR_FRAGMENT_SHADER_OUTPUT`），或在文档/示例中明确 PBR 输出为线性、需配合 `SCENE_OUTPUT_GLSL` 或后处理。增加示例验证。

**工作量** S（0.5 天）

---

### ADV-09 · P1 · 后处理全屏顶点着色器未显式指定 attribute location

**现象**  
`FULLSCREEN_VERTEX` 使用 `in vec2 a_position; in vec2 a_uv;`，但 VAO 固定启用 location 0/1。

**标准**  
GLSL ES 3.00 不保证未声明 `layout(location=...)` 的属性位置；链接器可自由分配。

**影响**  
在某些驱动上全屏三角形属性绑定错位，后处理黑屏/花屏。

**证据**
```glsl
// packages/gfx/src/renderer/gl/post.ts:104-112
const FULLSCREEN_VERTEX = `#version 300 es
in vec2 a_position;
in vec2 a_uv;
out vec2 vUv;
...
`
```
```ts
// packages/gfx/src/renderer/gl/post.ts:289-292
this.gl2.enableVertexAttribArray(0)
this.gl2.vertexAttribPointer(0, 2, this.gl2.FLOAT, false, 16, 0)
this.gl2.enableVertexAttribArray(1)
this.gl2.vertexAttribPointer(1, 2, this.gl2.FLOAT, false, 16, 8)
```

**整改建议**  
在 `FULLSCREEN_VERTEX` 加 `layout(location = 0) in vec2 a_position; layout(location = 1) in vec2 a_uv;`，或链接后查询 `getAttribLocation`。

**工作量** S（0.25 天）

---

### ADV-10 · P1 · 后处理 `readPixel` 对 RGBA8 目标使用 `gl.FLOAT`

**现象**  
`readPixel` 固定 `gl.readPixels(x, y, 1, 1, gl.RGBA, gl.FLOAT, out)`；但 `PostTargetImpl` 在浮点目标不可用时会回退到 RGBA8。

**标准**  
WebGL2 `readPixels` 的 `format/type` 组合必须与颜色缓冲格式匹配；RGBA8 应使用 `UNSIGNED_BYTE`（或 `IMPLEMENTATION_COLOR_READ_TYPE`）。

**影响**  
在 RGBA8 回退设备上 `readPixel` 产生 `INVALID_OPERATION`，返回全 0；`try/catch` 捕获不到 GL 错误。

**证据**
```ts
// packages/gfx/src/renderer/gl/post.ts:385-397
readPixel(target: PostTarget, x = 0, y = 0) {
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    const out = new Float32Array(4)
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.FLOAT, out)
    ...
  } catch { ... }
}
```
```ts
// packages/gfx/src/renderer/gl/post.ts:203-210
if (status !== gl.FRAMEBUFFER_COMPLETE && this.resolved.float) {
  this.resolved = resolveFormat(gl, 'rgba8', false)
  ...
}
```

**整改建议**  
在 `PostTarget` 上暴露实际格式；RGBA8 用 `UNSIGNED_BYTE` 读取并归一化；或查询 `IMPLEMENTATION_COLOR_READ_TYPE`；检查 `gl.getError()`。

**工作量** S（0.5 天）

---

### ADV-11 · P1 · GL 材质 pass 未填充 `u_ground` / `u_sun` 内置 uniform

**现象**  
`MATERIAL_BUILTIN_UNIFORMS` 包含 `u_ground`、`u_sun`，但 GL `drawMaterialPass` 只设置 `u_lightDir`、`u_ambient`、`u_fogColor`、`u_cameraPos`、`u_fogDensity`、`u_useFog`、`u_fogPost`、`u_srgbOut`；WebGPU 后端则写了 `ground`/`sun`。

**标准**  
内置 uniform 契约应在所有后端一致。

**影响**  
GL 材质若声明 `u_ground`/`u_sun`（例如使用 `SCENE_LIGHTING_WGSL` 的 GLSL 对应物）会得到 0；跨后端不一致。

**证据**
```ts
// packages/gfx/src/renderer/base.ts:122-137
export const MATERIAL_BUILTIN_UNIFORMS = [
  'u_viewProj', 'u_view', 'u_projection', 'u_model',
  'u_lightDir', 'u_ambient', 'u_ground', 'u_sun', ...
]
```
```ts
// packages/gfx/src/renderer/gl/index.ts:1029-1048
sceneVec('u_lightDir', this.lightDirValue)
sceneVec('u_ambient', this.ambientValue)
sceneVec('u_fogColor', this.fogColorValue)
...
// 未设置 u_ground / u_sun
```
```ts
// packages/gfx/src/renderer/gpu/index.ts:1120-1121
write(this.ground, 4)
write(this.sun, 4)
```

**整改建议**  
在 GL `drawMaterialPass` 中设置 `u_ground`、`u_sun`（使用渲染器的 ground/sun 值）；增加测试。

**工作量** S（0.25 天）

---

### ADV-12 · P2 · WebGPU 材质混合状态与 GL 不一致，且忽略 `transparent`

**现象**  
- WebGPU `createMaterialProgram` 无条件使用 `blendState(options.blend ?? 'normal')`，`blendState` 对 normal 也返回混合状态。  
- GL 仅在 `transparent` 或非 normal 时启用混合。  
- WebGPU 的 alpha 因子与 GL `applyMaterialBlend` 的 `gl.blendFunc` 不同；screen 模式 GL 用 `SRC_ALPHA, ONE_MINUS_SRC_COLOR`，WebGPU 用 `one, one-minus-src`。

**标准**  
混合方程和 `transparent` 语义应跨后端一致；Porter-Duff over 的 alpha 结果应为 `srcA + dstA*(1-srcA)`。

**影响**  
不透明材质在 WebGPU 上仍混合；additive/multiply/screen 的 alpha 结果与 GL 不同；screen 颜色结果不同。

**证据**
```ts
// packages/gfx/src/renderer/gpu/index.ts:291-305
function blendState(mode: BlendMode): GPUBlendState {
  const factors = {
    normal: ['src-alpha', 'one-minus-src-alpha'],
    additive: ['src-alpha', 'one'],
    multiply: ['dst', 'one-minus-src-alpha'],
    screen: ['one', 'one-minus-src'],
  }
  ...
  alpha: { operation: 'add', srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
}
```
```ts
// packages/gfx/src/renderer/gpu/index.ts:1018
targets: [{ format: this.format, blend: blendState(options.blend ?? 'normal') }],
```
```ts
// packages/gfx/src/renderer/gl/index.ts:973-978
const needsBlend = record.blend !== 'normal' || record.transparent
if (needsBlend !== blendEnabled) { ... }
```
```ts
// packages/gfx/src/renderer/gl/index.ts:1149-1164
case 'screen': gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_COLOR); break
```

**整改建议**  
对 opaque normal 材质设置 `blend: undefined`；统一 GL/WebGPU 的因子表（颜色/alpha 分开）；增加跨后端混合测试。

**工作量** S（0.5 天）

---

### ADV-13 · P2 · `ShadowRenderer` 依赖调用方深度状态并泄漏顶点属性状态

**现象**  
`ShadowRenderer.render` 未显式 `enable(DEPTH_TEST)`、`depthMask(true)`、`depthFunc`、`disable(CULL_FACE)`；未绑定专用 VAO；启用 `a_position` 后未禁用。

**标准**  
渲染 pass 应设置自身依赖的状态；深度写入需要深度测试开启且 `depthMask=true`；VAO/属性状态应恢复。

**影响**  
若未先 `enableDepth()` 或前一个 pass 留下 `depthMask(false)`/cull，阴影贴图为空或错误；残留的启用属性数组可能影响后续默认 VAO 绘制。

**证据**
```ts
// packages/gfx/src/renderer/gl/shadow.ts:218-240
gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer)
gl.viewport(0, 0, this.size, this.size)
gl.clearColor(1, 1, 1, 1)
gl.clear(gl.DEPTH_BUFFER_BIT)
gl.colorMask(false, false, false, false)
this.shader.use()
...
gl.enableVertexAttribArray(loc)
...
gl.drawArrays(gl.TRIANGLES, 0, this.staticCount)
```
```ts
// packages/gfx/src/renderer/gl/index.ts:689-705
enableShadows(lightMatrix) {
  if (lightMatrix) {
    if (!this.shadowRenderer) { this.shadowRenderer = new ShadowRenderer(this.gl) }
    this.shadowMatrix = lightMatrix
  }
  ...
}
```

**整改建议**  
在 `render` 开头显式设置并保存/恢复 `DEPTH_TEST`、`depthMask`、`depthFunc`、`CULL_FACE`、`BLEND`；WebGL2 使用专用 VAO；结束时禁用 `a_position`。

**工作量** S（0.5 天）

---

### ADV-14 · P2 · WebGPU 阴影 PCF 间距与 GLSL 不一致

**现象**  
WGSL 循环 `-2..2 step 2`（±2 纹素）；GLSL `texel = 8.0 / 2048.0` 且 x,y ∈ `{-1,0,1}`（±8 纹素）。

**标准**  
跨后端 PCF 核半径应一致。

**影响**  
WebGPU 阴影半影明显更窄，与 GL 视觉不一致。

**证据**
```wgsl
// packages/gfx/src/renderer/gpu/shaders.ts:274-275
for (var y = -2; y <= 2; y = y + 2) {
  for (var x = -2; x <= 2; x = x + 2) {
```
```glsl
// packages/gfx/src/renderer/gl/shader.ts:278
float texel = 8.0 / 2048.0;
```
```glsl
// packages/gfx/src/materials/scene.ts:130
float texel = 8.0 / 2048.0;
```

**整改建议**  
统一为 ±8 纹素（WGSL 循环 `-8..8 step 8`）或统一为 ±2；增加跨后端阴影对比测试。

**工作量** S（0.25 天）

---

### ADV-15 · P2 · 后处理 `floatTargets` 标志与实际目标格式可能不一致；回退/resize 未复查完整性

**现象**  
`PostRuntime` 计算一次 `floatOk` 传给 `PostContextImpl`；`PostTargetImpl` 在 FBO 不完整时回退 RGBA8，但 `PostContextImpl.floatTargets` 仍为 `true`；回退后和 `resize` 后未再次 `checkFramebufferStatus`。

**标准**  
能力标志应反映实际渲染目标格式；FBO 分配/调整后应验证完整性。

**影响**  
管线可能误以为有 HDR 浮点目标，写入 >1 值被截断；回退/resize 后若 FBO 仍不完整，渲染静默失败。

**证据**
```ts
// packages/gfx/src/renderer/gl/post.ts:427-436
const floatOk = !!gl2.RGBA16F && (!!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float'))
this.sceneColor = new PostTargetImpl(gl2, { ..., format: 'rgba16f', ... }, floatOk)
this.context = new PostContextImpl(gl, this.sceneColor, this.sceneColor.depthTexture, floatOk)
```
```ts
// packages/gfx/src/renderer/gl/post.ts:203-210
if (status !== gl.FRAMEBUFFER_COMPLETE && this.resolved.float) {
  this.resolved = resolveFormat(gl, 'rgba8', false)
  this.allocate()
  gl.framebufferTexture2D(...)
}
```
```ts
// packages/gfx/src/renderer/gl/post.ts:225-233
resize(width, height) {
  ...
  this.allocate()
  this.gl.bindTexture(this.gl.TEXTURE_2D, null)
}
```

**整改建议**  
在 `PostTarget` 暴露 `isFloat`/实际格式；`PostRuntime` 用 `sceneColor.isFloat` 初始化 `floatTargets`；回退和 resize 后重新检查 FBO 完整性，失败则抛出/标记无效。

**工作量** S（0.5 天）

---

### ADV-16 · P2 · 后处理 `drawPass` 不支持整数/布尔 uniform

**现象**  
`drawPass` 对所有 `number` 类型 uniform 调用 `gl.uniform1f`；`PostPassOptions.uniforms` 无类型信息。

**标准**  
GLSL `int`/`bool` uniform 需要 `uniform1i`；对 int uniform 调用 `uniform1f` 是 `INVALID_OPERATION`。

**影响**  
后处理 shader 若声明 `uniform int u_mode;` 或 `uniform bool`，无法通过 `drawPass` 正确设置。

**证据**
```ts
// packages/gfx/src/renderer/gl/post.ts:339-366
for (const [name, value] of Object.entries(options.uniforms ?? {})) {
  const location = program.getUniformLocation(name)
  if (!location) continue
  if (typeof value === 'number') {
    gl.uniform1f(location, value)
  } ...
}
```
```ts
// packages/gfx/src/renderer/gl/post.ts:43-58
uniforms?: Record<string, number | readonly number[] | Float32Array | Mat4x4f>
```

**整改建议**  
增加带类型的 uniform 描述（如 `{ type: 'int', value }`）或从 shader 反射类型；至少文档化“仅 float”。

**工作量** S（0.5 天）

---

### ADV-17 · P2 · 后处理回退拷贝使用 2.2 gamma 而非标准 sRGB 分段曲线

**现象**  
`COPY_FRAGMENT` 在 ACES 后使用 `pow(c, vec3(1.0 / 2.2))`。

**标准**  
sRGB 传输函数是分段曲线（线性段 + 2.4 次幂段），不是纯 2.2 gamma。

**影响**  
管线抛错回退到 `copySceneToCanvas` 时，颜色响应与主路径的 sRGB 输出略有差异。

**证据**
```glsl
// packages/gfx/src/renderer/gl/post.ts:114-129
vec3 c = max(texture(tSrc, vUv).rgb, vec3(0.0));
c = aces(c);
c = pow(c, vec3(1.0 / 2.2));
fragColor = vec4(c, 1.0);
```

**整改建议**  
使用与 `SCENE_OUTPUT_GLSL` 相同的分段 sRGB 函数。

**工作量** S（0.25 天）

---

### ADV-18 · P2 · `InstancedRenderer` 是独立路径，启用后绕过普通批处理且缺少光照/色彩管理

**现象**  
- `drawWorld` 在 `instancedRenderer` 存在时只调用 `instancedRenderer.flush()`，不调用 `flush(0)`。  
- 实例化 shader 只输出 `v_color`，无光照/雾/ACES/sRGB。  
- 每次 `flush` 分配 4 个新 `Float32Array`。  
- 不支持索引实例化。

**标准**  
实例化应与场景渲染管线组合，不应禁用其他 draw；颜色输出应遵循场景色彩管理。

**影响**  
混合场景中普通批处理图元消失；实例化物体无光照/色调映射；每帧 GC 压力；索引几何需展开。

**证据**
```ts
// packages/gfx/src/renderer/gl/index.ts:1282-1286
if (this.instancedRenderer) {
  this.instancedRenderer.flush()
} else {
  this.flush(0)
}
```
```glsl
// packages/gfx/src/renderer/gl/shader.ts:546-619
// INSTANCED_VERTEX_SHADER / INSTANCED_FRAGMENT_SHADER 仅输出 v_color
```
```ts
// packages/gfx/src/renderer/gl/instanced.ts:93-96
const translations = new Float32Array(count * 3)
const rotations = new Float32Array(count * 3)
const scales = new Float32Array(count * 3)
const colors = new Float32Array(count * 4)
```

**整改建议**  
同时 flush 实例化与普通批处理（或明确文档化为独占模式）；为实例化 shader 增加光照/雾/输出变换 uniform；复用 typed array；支持 `drawElementsInstanced`。

**工作量** M（1–2 天）

---

### ADV-19 · P2 · 密封快车道缺少边界校验与阴影投射

**现象**  
- `beginMesh` 返回单个复用的 `meshSpan`。  
- `endMesh` 不校验 `vertexCount <= span.vCap` / `indexCount <= span.iCap`。  
- `endMesh` 不向 `shadowCasters` 推送，只有 legacy `addShapeInternal` 推送。

**标准**  
API 应校验缓冲区边界；不透明世界几何应可投射阴影。

**影响**  
越界计数会读到其他 mesh 的暂存数据；骨骼/粒子密封 mesh 不投射阴影；嵌套 `beginMesh` 会覆盖共享 span。

**证据**
```ts
// packages/gfx/src/renderer/base.ts:1376-1423
beginMesh(vertexCap, indexCap) {
  ...
  let span = this.meshSpan
  if (!span) { span = this.meshSpan = { ... } }
  span.vBase = vBase
  ...
  return span
}
```
```ts
// packages/gfx/src/renderer/base.ts:1497-1591
endMesh(span, vertexCount, indexCount, ...) {
  ...
  this.batchItems.push(item)
}
```
```ts
// packages/gfx/src/renderer/base.ts:1313-1320
if (castShadow !== false && (layer ?? 0) === 0 && depthWrite !== false) {
  this.shadowCasters.push({ vertices, transform: transformMatrix, indices, staticContent: item.staticContent })
}
```

**整改建议**  
校验计数与 span 归属；文档化单活动 span；为 `endMesh` 增加可选 `castShadow`/`staticContent` 并推送 `shadowCasters`；增加测试。

**工作量** S/M（1 天）

---

### ADV-20 · P2 · WebGPU 后端缺少后处理与实例化对等能力

**现象**  
文件头注释明确“Instancing and the shadow/overlay post passes are not here yet”；WebGPU 无 `PostPipeline`/`setPost`，无 `InstancedRenderer` 等价 API（仅 shader pass 支持 `instanceCount`）。

**标准**  
跨后端功能对等；WebGPU 原生支持 render-to-texture、全屏 pass、instancing。

**影响**  
后处理与实例化仅 WebGL2 可用；WebGPU 场景无法使用。

**证据**
```ts
// packages/gfx/src/renderer/gpu/index.ts:30
* Instancing and the shadow/overlay post passes are not here yet (see
* docs/GPU-BACKEND-DESIGN.md).
```
```ts
// packages/gfx/src/renderer/gpu/index.ts:1471-1482
pass.drawIndexed(..., draw.instanceCount ?? 1, ...)
...
if (count > 0) pass.draw(count, draw.instanceCount ?? 1)
```
```ts
// packages/gfx/src/renderer/gl/post.ts
// 仅 GL 后端实现
```

**整改建议**  
文档化后端功能矩阵；实现 WebGPU 后处理（HDR 纹理 + 全屏 pass）与实例化路径；或明确标记不支持。

**工作量** L（3–5 天）

---

### ADV-21 · P2 · 默认着色器在 ACES 之前 clamp 到 `[0,1]`

**现象**  
GLSL/WGSL 默认着色器与 `sceneOutput` 都先 `clamp(color, 0, 1)` 再应用 ACES。

**标准**  
ACES 色调映射用于压缩 HDR 高光，应在 clamp 之前处理 >1 的值。

**影响**  
高光在 tonemap 前被截断，ACES 只作用于 `[0,1]`，失去 HDR 压缩效果。

**证据**
```glsl
// packages/gfx/src/renderer/gl/shader.ts:311-314
if (!u_skipTonemap) {
  color = clamp(color, 0.0, 1.0);
  if (u_useTonemap) {
    color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
```
```glsl
// packages/gfx/src/materials/scene.ts:40-41
color = clamp(color, 0.0, 1.0);
color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
```
```wgsl
// packages/gfx/src/renderer/gpu/shaders.ts:301-308
if (u.skipTonemap > 0.5) {
  color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
} else {
  color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
  if (u.useTonemap > 0.5) {
    color = (color * (2.51 * color + 0.03)) / ...
```

**整改建议**  
先 ACES 再 clamp（`skipTonemap` 路径保持 clamp）；增加 HDR 高光测试。

**工作量** S（0.25 天）

---

## 4. 有意为之的取舍

以下行为属于 gfx 的设计选择或已文档化的简化，不应直接当作 bug；建议在文档中明确边界。

| 取舍 | 位置 | 评价 / 建议 |
| --- | --- | --- |
| `RGBA16F` → `RGBA8` 回退 | `gl/post.ts:203-210`、`427-436` | 合理：保证不支持浮点渲染目标的设备仍能运行后处理。需文档化 HDR 动态范围损失，并修复 `floatTargets` 标志一致性（ADV-15）。 |
| 3×3 PCF、固定 `8/2048` 间距 | `gl/shader.ts:257-284`、`materials/scene.ts:113-139` | 合理：9 次采样是性能与软阴影的折中。需文档化无 cascade、无 slope-scaled bias；WebGPU 间距不一致是 bug（ADV-14）。 |
| 密封快车道 `beginMesh` / `endMesh` | `base.ts:1359-1591` | 合理：面向骨骼/粒子等高频生产者，直接写共享暂存区。需文档化单活动 span、边界契约、无阴影投射（ADV-19）。 |
| WebGL1 冻结、WebGL2 优先 | `gl/index.ts:454`、`496-499` | 合理：gfx 的工程策略，不是 WebGL 标准规定。需在文档中明确 WebGL1 仅兼容路径，后处理/实例化仅 WebGL2。 |
| WebGPU 阴影贴图用 `r32float` 颜色目标 | `gpu/shadow.ts:1-30` | 合理：保持 `texture_2d<f32>` 绑定与 `textureLoad`，避免 `texture_depth_2d` 的硬件比较路径。需文档化无硬件 PCF、额外颜色附件成本。 |
| PBR 环境光用常量近似 | `materials/pbr.ts:172-178` | 合理：无 IBL 探针时的占位。需文档化它不是能量守恒的 IBL，替换为预过滤环境贴图 + BRDF LUT 是后续方向。 |
| PBR 双面着色翻转法线 | `materials/pbr.ts:145-147` | 合理：薄几何（平面、叶片、披风）背面不黑。需文档化。 |
| PBR 法线用 `mat3(u_model)` | `materials/pbr.ts:94-97` | 对旋转 + 均匀缩放可接受，注释已说明；非均匀缩放错误（ADV-07）。建议文档化限制或改用逆转置。 |
| WebGPU 材质仅接受 WGSL | `gpu/index.ts:978` | 合理：WebGPU 不能编译 GLSL。需文档化 GLSL 材质在 WebGPU 上 `createMaterial` 返回 `null`。 |
| WebGPU 材质 pipeline 用 `layout: 'auto'` | `gpu/index.ts:1009` | 合理：简化材质 API。限制是 bind group layout 不能跨 pipeline 复用；可接受。 |
| 实例化仅 WebGL2 | `gl/index.ts:454` | 合理：`vertexAttribDivisor` / `drawArraysInstanced` 是 WebGL2 核心。需文档化 WebGL1 需 `ANGLE_instanced_arrays` 扩展且 gfx 未实现。 |
| 后处理仅 WebGL2 | `gl/index.ts:496-499` | 合理：`PostContext` 使用 GLSL ES 3.00、VAO、浮点目标等 WebGL2 特性。需文档化。 |
| 阴影仅支持平行光正交投影 | `gl/shadow.ts:6-7` | 合理：匹配当前场景的太阳光。需文档化不支持点光/聚光/级联。 |
| 全屏三角形后处理几何 | `gl/post.ts:283-288` | 标准且高效，无问题。 |
| `PostPipeline` opt-in | `gl/post.ts:10-12`、`gl/index.ts:487-507` | 合理：不安装 pipeline 时保持直画路径，零额外开销。 |

---

## 5. 优先整改路线

### 第一阶段：P0（立即修复）

1. **ADV-04**（S）：修复 `InstancedRenderer` 顶点数来源，补已知几何/实例数测试。  
2. **ADV-01**（M）：为 WebGPU 增加 NDC z `[0,1]` 投影适配，补 GL/WebGPU 深度一致性测试。  
3. **ADV-03**（S/M）：修正 WebGPU 阴影采样的 `ndc.z` 与 uv.y 翻转，补 WebGPU 阴影测试。  
4. **ADV-02**（M/L）：重构 WebGPU 材质 pass 的 per-draw buffer/动态偏移，补“同一材质多次 draw”测试。

### 第二阶段：P1（下一迭代）

5. **ADV-05**（M）：统一材质内置 uniform 顺序，修复 `PBR_WGSL` / `sceneWgsl` / `PBR_UNIFORMS` 布局，补布局断言测试。  
6. **ADV-06**（L）：补齐 WebGPU 材质的 indices / textures / samplers / castShadow / 错误校验，或明确文档化限制。  
7. **ADV-07**（S/M）：修正 PBR 能量守恒、Smith k、法线矩阵，补 BRDF 数值测试。  
8. **ADV-08**（S）：为 PBR 提供带 `sceneOutput` 的输出变体或明确文档化线性输出。  
9. **ADV-09**（S）：后处理全屏顶点着色器加 `layout(location=...)`。  
10. **ADV-10**（S）：`readPixel` 按目标格式选择 `UNSIGNED_BYTE` / `FLOAT`。  
11. **ADV-11**（S）：GL 材质 pass 补 `u_ground` / `u_sun`。

### 第三阶段：P2（排期 / 文档）

12. **跨后端一致性**：ADV-12（混合状态）、ADV-14（PCF 间距）、ADV-15（`floatTargets`/FBO 完整性）、ADV-18（实例化路径）、ADV-20（WebGPU 后处理/实例化对等）。  
13. **健壮性**：ADV-13（阴影 pass 状态）、ADV-16（整数 uniform）、ADV-17（回退 sRGB）、ADV-19（密封快车道校验/阴影）。  
14. **色彩**：ADV-21（ACES 前 clamp）。  
15. **文档**：在 `docs/` 或 API 注释中补充第 4 节的取舍说明与后端功能矩阵。

---

*审查完成。所有行号基于当前工作区源码；建议修复时同步补充对应单元测试/跨后端对比测试。*
