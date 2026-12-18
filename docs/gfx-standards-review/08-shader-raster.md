# gfx 标准合规审查：Shader 语言、光栅化、深度、插值与 MSAA

> 审查范围：`@rasenjs/gfx` 的着色器语言/特性、光栅化、深度、插值、MSAA。
> 审查基准：Khronos GLSL ES 1.00 / 3.00 规范、WebGL 1.0 / 2.0 规范、WebGPU + WGSL 规范、OpenGL 约定、标准光栅化与深度缓冲约定。
> 审查日期：2026-12-17
> 审查人：吴浩锋（AI 辅助审查）

---

## 1. 范围

### 1.1 审查的文件

| 文件 | 关注点 |
|---|---|
| `packages/gfx/src/renderer/gl/shader.ts` | GLSL ES 1.00 / 3.00 默认着色器、实例化着色器、`ShaderProgram` 编译/链接 |
| `packages/gfx/src/renderer/gl/index.ts` | 深度状态、剔除、MSAA/antialias、draw call、sealed run、材质 pass、后处理 |
| `packages/gfx/src/renderer/gpu/shaders.ts` | WGSL 默认着色器、uniform 布局、`@interpolate(flat)`、`textureSampleLevel`、`discard` |
| `packages/gfx/src/renderer/gpu/index.ts` | WebGPU 深度/NDC、pipeline 状态、MSAA、uniform 写入 |
| `packages/gfx/src/renderer/base.ts` | 顶点布局、`alphaCutoff`、`depthWrite`、合并键、sealed mesh |
| `packages/gfx/src/renderer/gl/post.ts` | 后处理 render target（MSAA 相关） |
| `packages/gfx/src/camera.ts`、`packages/math/src/mat4x4.ts` | 投影矩阵与 NDC z 约定（用于验证 WebGPU 适配） |
| `packages/dom/src/components/canvas.ts` | WebGL 上下文创建属性（`antialias` / `contextOptions`） |

### 1.2 不在本次范围

- 材质系统（PBR BRDF 数值正确性、IBL）、纹理压缩、阴影算法质量（仅涉及深度/采样约定）。
- 性能基准与批处理策略（除非影响正确性）。
- WebGPU 的 bind group 布局细节（仅在与着色器/深度/插值相关时提及）。

---

## 2. 结论摘要

| ID | 级别 | 问题 | 标准依据 | gfx 现状 | 建议 |
|---|---|---|---|---|---|
| F-01 | P0 | WebGPU 后端未把 OpenGL 风格投影矩阵适配到 WebGPU 的 NDC z [0, 1] | WebGPU 规范：clip space z ∈ [0, w]，NDC z ∈ [0, 1]；OpenGL/WebGL：NDC z ∈ [-1, 1] | `computeCameraMatrix` 返回 OpenGL 风格矩阵，WebGPU 直接上传并用于 `out.position = u.projection * viewPos` | 在 WebGPU 后端对投影矩阵做 z 重映射（`z' = 0.5z + 0.5w`）或提供 WebGPU 专用投影；同步修正阴影矩阵/采样 |
| F-02 | P1 | `drawSealedRun` 未设置 `u_useLighting` / `u_useFog` / `u_alphaCutoff`，uniform 从上一个 `drawGroup` 泄漏 | GLSL uniform 是 program 级状态；每次 draw 必须设置其依赖的 uniform | `drawSealedRun` 只设置 `u_useShadow` / `u_skipTonemap` / `u_speckleStrength` / `u_useTexture` | 在 `drawSealedRun` 显式设置 `u_useLighting=0`、`u_useFog`、`u_alphaCutoff=0`；补回归测试 |
| F-03 | P1 | WebGPU 后端不支持 `alphaCutoff`，静默退化为混合 | alpha cutout（`discard` / alpha-to-coverage）是标准技术；GL 后端已支持 | `writeFrameUniforms` 从不写 `FRAME_LAYOUT.alphaCutoff`，`u.alphaCutoff` 恒为 0 | 按 cutoff 做 pipeline/uniform 变体，或显式报错/警告并文档化 |
| F-04 | P1 | WebGPU 无 MSAA；WebGL 后处理路径丢失默认帧缓冲 MSAA | MSAA 是标准抗锯齿；WebGPU 需显式 `sampleCount` + resolve target；WebGL 通过 `antialias` 请求 | WebGPU 无 `sampleCount`；`post.ts` 的 FBO 单采样；WebGL 仅依赖浏览器默认 `antialias: true` | 增加 `msaa` 选项；WebGPU 多重采样附件 + resolve；WebGL2 后处理用 multisample renderbuffer + blit |
| F-05 | P2 | 片元着色器统一 `precision mediump float`，世界坐标/阴影坐标可能精度不足 | GLSL ES 1.00 `mediump` 至少 16 位；`highp` 在片元着色器可选（需检查 `GL_FRAGMENT_PRECISION_HIGH`）；ES 3.00 可用 `highp` | `DEFAULT_FRAGMENT_SHADER` / `_ES3` 均为 `mediump`；`v_worldPos`、`u_shadowMatrix` 在片元中使用 | ES 1.00 用 `#ifdef GL_FRAGMENT_PRECISION_HIGH` 分支；ES 3.00 用 `highp`；或对世界坐标/阴影变量显式 `highp` |
| F-06 | P2 | `activateDepth` 注释把 winding 翻转归因于 lookAt 视图矩阵；`cull: 'back'` 的 winding 约定未文档化 | OpenGL/WebGL 默认 `frontFace(CCW)`；透视投影矩阵（负行列式）翻转 winding；WebGPU 默认 `frontFace: 'ccw'` | 注释称 lookAt 镜像 winding；材质 pass 启用 `GL_CULL_FACE` 但未设置 `gl.frontFace` | 修正注释；文档化 `cull: 'back'` 的 winding 约定，或按投影行列式设置 `frontFace` |
| F-07 | P2 | `materialDepthCount` 只统计 `depthWrite` 材质，`depthTest: true, depthWrite: false` 的材质可能不清深度缓冲 | 深度测试需要已定义的深度缓冲；残留深度导致错误遮挡 | `createMaterial` 仅在 `depthWrite` 时递增计数；`clearBuffers` 据此决定是否清深度 | 按 `depthTest`（或 `depthTest || depthWrite`）计数，或存在材质时总是清深度 |
| F-08 | P2 | `drawSealedRun` 始终 `u_useTexture=1` 并绑定 `first.textures[0]!`，无纹理 sealed run 采样默认纹理 | 采样不完整/默认纹理会得到未定义/黑色结果 | `endMesh` 允许 `texture: null`；spine 的 `slotTexture` 可为 null | 无纹理时设 `u_useTexture=0`，不绑定纹理 |
| F-09 | P2 | `drawSealedRun` 阴影注释与实现不一致（检查 `skipTonemap` 而非 `depthWrite`）；sealed run 无法关闭深度写入 | 文档准确性；`depthWrite` 语义 | 注释称 honor depthWrite，代码用 `!first.skipTonemap`；`endMesh` 将 `item.depthWrite = undefined` | 修正注释；为 `endMesh` 增加 `depthWrite`/`fog`/`alphaCutoff` 选项或明确文档化 sealed run 为不透明 |
| F-10 | P2 | `alphaCutoff` 在合并键中量化为 8 位，相近 cutoff 会合并并使用首个 item 的值 | 着色器 uniform 应精确反映每个 item 的参数 | `cutoffByteOf` 用 `Math.round(cutoff * 255)` | 文档化量化误差（≤1/510），或把 cutoff 移出合并键/使用更高精度 |
| F-11 | P2 | WebGL1 功能降级（无 `flat`、无 sampler array、无 UBO/VAO、单纹理）未在公共 API 文档中显式暴露 | WebGL1 / GLSL ES 1.00 规范限制 | 代码注释已说明 WebGL1 frozen；`mergedGrouping` 在 WebGL1 返回 false | 在公共文档中给出 WebGL1 能力矩阵；考虑暴露 `capabilities` 查询 |
| F-12 | P2 | WebGL 默认帧缓冲 MSAA 隐式依赖浏览器默认 `antialias: true`，gfx 无显式选项 | WebGL 上下文属性 `antialias` 默认 true；WebGPU 需显式 `sampleCount` | `dom/canvas.ts` 透传 `contextOptions`（默认 undefined） | 在 `RenderContextOptions` 暴露 `antialias`/`msaa` 并文档化默认值 |

> 说明：F-01 是本次审查中唯一会直接导致 WebGPU 3D 渲染错误的 P0；F-02/F-03/F-04 是跨后端一致性或功能缺失的 P1；其余为精度、文档与边界条件问题。

---

## 3. 详细发现

### F-01 [P0] WebGPU 后端未适配 NDC z [0, 1]

**现象**

WebGPU 后端与 WebGL 后端共用 `computeCameraMatrix()` 生成的投影矩阵。该矩阵是 OpenGL 约定：透视投影把视空间 `z_view ∈ [-near, -far]` 映射到 NDC `z ∈ [-1, 1]`，正交投影把 `z ∈ [near, far]` 映射到 `[-1, 1]`。WebGPU 后端把这个矩阵原样上传到 uniform buffer，WGSL 顶点着色器直接 `out.position = u.projection * viewPos`，没有任何 z 重映射。

**标准**

- WebGPU 规范：裁剪空间条件是 `-w ≤ x ≤ w`、`-w ≤ y ≤ w`、**`0 ≤ z ≤ w`**，即 NDC z ∈ [0, 1]；深度范围也是 [0, 1]。
- OpenGL / WebGL 规范：NDC z ∈ [-1, 1]，视口变换再映射到深度 [0, 1]。
- 因此 OpenGL 风格的投影矩阵不能直接用于 WebGPU；需要把 `z_ndc` 从 [-1, 1] 重映射到 [0, 1]（等价于 `z' = 0.5 * z + 0.5 * w`，在齐次坐标下左乘一个重映射矩阵）。

**影响**

- **3D 透视**：`ndc.z < 0` 的一半视锥（靠近相机的一半）会被 WebGPU 裁剪掉，3D 场景只显示远半部分或完全消失。
- **2D 正交**：`camera.ts` 的 2D 正交使用 `near = -1000, far = 1000`，`z = 0` 映射到 `ndc.z = 0`（WebGPU 深度范围的近端）；`camera.ts` 注释说明“positive Z goes into the screen”，而 `z > 0` 会映射到 `ndc.z < 0` 并被裁剪。2D 内容在 `z = 0` 时深度恒为 0，深度测试/排序退化。
- 阴影矩阵同样使用 OpenGL 风格投影，WGSL 阴影采样 `uvz = ndc * 0.5 + 0.5` 假设 `ndc.z ∈ [-1, 1]`；如果只改主投影不改阴影矩阵，阴影会错位。

**证据**

```ts
// packages/gfx/src/camera.ts:141-145 (2D ortho, OpenGL-style near/far)
const projection = Mat4x4f.ortho(
  x - halfW, x + halfW,
  y - halfH, y + halfH,
  -1000, 1000
)

// packages/gfx/src/camera.ts:161-163 (3D perspective)
if (type === 'perspective') {
  const projection = Mat4x4f.perspective(c.fov!, aspect, near, far)
  return { projection, view }
}

// packages/math/src/mat4x4.ts:253-263 (OpenGL-style perspective: z -> [-1, 1])
static perspective(fov, aspect, near, far): Mat4x4f {
  const f = 1.0 / Math.tan(fov / 2)
  const nf = 1 / (near - far)
  return new Mat4x4f([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ])
}

// packages/gfx/src/renderer/gpu/index.ts:582-586
private applyCameraProjection() {
  const { projection, view } = computeCameraMatrix(this.camera, this.width, this.height)
  this.setProjectionMatrix(projection)
  this.setViewMatrix(view)
}

// packages/gfx/src/renderer/gpu/index.ts:1742-1743
p.set(this.viewMatrix.source, FRAME_LAYOUT.view / 4)
p.set(this.projectionMatrix.source, FRAME_LAYOUT.projection / 4)

// packages/gfx/src/renderer/gpu/shaders.ts:193-194
let viewPos = u.view * vec4<f32>(input.position, 1.0);
out.position = u.projection * viewPos;

// packages/gfx/src/renderer/gpu/shaders.ts:260-262 (shadow sampling assumes [-1, 1])
let sp = u.shadowMatrix * vec4<f32>(input.worldPos, 1.0);
let ndc = sp.xyz / sp.w;
let uvz = ndc * 0.5 + 0.5;
```

**整改建议**

1. 在 WebGPU 后端对投影矩阵做 z 重映射，而不是修改共享的 `computeCameraMatrix`（WebGL 仍需要 OpenGL 约定）：
   ```ts
   // z_ndc' = 0.5 * z_ndc + 0.5  <=>  clip.z' = 0.5 * clip.z + 0.5 * clip.w
   const REMAP_Z = new Mat4x4f([
     1, 0, 0, 0,
     0, 1, 0, 0,
     0, 0, 0.5, 0.5,
     0, 0, 0, 1,
   ])
   // WebGPU: projectionGPU = REMAP_Z * projectionGL
   ```
   或者为 `@rasenjs/math` 增加 `perspectiveWebGPU` / `orthoWebGPU`（z ∈ [0, 1]），由 WebGPU 后端调用。
2. 阴影矩阵（`enableShadows(lightMatrix)`）同样需要 WebGPU 约定；如果阴影矩阵由宿主传入，应在文档中说明 WebGPU 需要 [0, 1] 的投影，或在 `WebGPURenderer.enableShadows` 内做同样的重映射。
3. 增加单元测试：对 `near`、`far`、`z = 0` 的点做投影，断言 WebGPU 路径的 `ndc.z ∈ [0, 1]`，WebGL 路径的 `ndc.z ∈ [-1, 1]`。
4. 在 `renderer/gpu/index.ts` 的 `applyCameraProjection` 注释中明确说明 z 重映射。

**工作量**：M（1–2 天，含测试与阴影矩阵核对）。

---

### F-02 [P1] `drawSealedRun` 未设置 `u_useLighting` / `u_useFog` / `u_alphaCutoff`，uniform 状态泄漏

**现象**

`drawSealedRun` 使用与 `drawGroup` 相同的默认着色器程序（`this.shader.use()`），但只设置了 `u_useShadow`、`u_skipTonemap`、`u_speckleStrength`、`u_useTexture`。`u_useLighting`、`u_useFog`、`u_alphaCutoff` 没有设置，会保留上一个 `drawGroup` 写入的值。`flushMerged` 按提交顺序交替调用 `drawGroup` 和 `drawSealedRun`，因此 sealed run（spine 等）可能继承前一个 legacy group 的 uniform 状态。

**标准**

GLSL uniform 是 program 级状态，不会在 draw call 之间自动重置。每个 draw 必须设置它依赖的所有 uniform，或者显式重置为已知默认值。否则渲染结果依赖 draw 顺序，属于状态泄漏（state leak）正确性缺陷。

**影响**

- **`u_useLighting` 泄漏**：如果前一个 legacy group 有法线（`hasNormals = true`，`drawGroup` 设置 `u_useLighting = 1`），随后绘制的 sealed run 会继承 `u_useLighting = 1`。sealed run 的 VAO 是 `getVao(false, true, true)`，没有启用 `a_normal` 属性；WebGL 对未启用属性使用通用值（默认 `(0, 0, 0, 1)`），于是 `v_normal = (0, 0, 0)`，`normalize(v_normal)` 未定义（常见为 NaN），光照结果可能变黑或出现 NaN 像素。
- **`u_alphaCutoff` 泄漏**：如果前一个 group 设置了 `alphaCutoff > 0`，sealed run 会继承该 cutoff，半透明的 spine 像素可能被错误 `discard`。
- **`u_useFog` 泄漏**：sealed run 是否受雾影响取决于前一个 group 的 `fog` 标志，结果与提交顺序相关。

**证据**

```ts
// packages/gfx/src/renderer/gl/index.ts:1328-1372 (drawSealedRun)
protected drawSealedRun(items: BatchItem[], start: number, end: number): void {
  ...
  this.shader.use()
  this.uploadFrameUniforms()
  ...
  if (this.skipTonemapLoc) gl.uniform1i(this.skipTonemapLoc, first.skipTonemap ? 1 : 0)
  if (this.speckleStrengthLoc) gl.uniform1f(this.speckleStrengthLoc, items[start].speckleStrength ?? 0)
  // 没有 u_useLighting / u_useFog / u_alphaCutoff
  ...
  gl.bindTexture(gl.TEXTURE_2D, first.textures[0]!)
  if (this.useTextureLoc) gl.uniform1i(this.useTextureLoc, 1)
}

// packages/gfx/src/renderer/gl/index.ts:1559-1564 (drawGroup sets them)
const useFog = this.fogEnabled && items.every((it) => it.fog !== false)
if (this.useFogLoc) gl.uniform1i(this.useFogLoc, useFog ? 1 : 0)
if (this.alphaCutoffLoc) gl.uniform1f(this.alphaCutoffLoc, items[0]?.alphaCutoff ?? 0)

// packages/gfx/src/renderer/gl/index.ts:1611-1613 / 1662-1665
if (this.useLightingLoc) gl.uniform1i(this.useLightingLoc, 1)
...
if (this.useLightingLoc) gl.uniform1i(this.useLightingLoc, 0)
```

**整改建议**

在 `drawSealedRun` 中显式设置所有依赖的 uniform：

```ts
if (this.useLightingLoc) gl.uniform1i(this.useLightingLoc, 0)
if (this.useFogLoc) gl.uniform1i(this.useFogLoc, this.fogEnabled ? 1 : 0) // 或 0，取决于 sealed run 是否支持 fog
if (this.alphaCutoffLoc) gl.uniform1f(this.alphaCutoffLoc, 0)
```

如果 sealed run 需要支持 `fog` / `alphaCutoff` / `depthWrite`，应在 `endMesh` 的签名和 `SealedMesh` 中增加对应字段，并纳入 `mergedGroupKey`。增加回归测试：先绘制一个带法线的 legacy group，再绘制一个 sealed run，断言 `u_useLighting` 为 0、`u_alphaCutoff` 为 0。

**工作量**：S（0.5 天，含测试）。

---

### F-03 [P1] WebGPU 后端不支持 `alphaCutoff`，静默退化为混合

**现象**

WGSL 片元着色器包含 `if (u.alphaCutoff > 0.0 && alpha < u.alphaCutoff) { discard; }`，但 WebGPU 后端的 `writeFrameUniforms()` 从不写 `FRAME_LAYOUT.alphaCutoff`，uniform buffer 初始化为 0，因此 `u.alphaCutoff` 恒为 0，`discard` 永远不会触发。`gpu/shaders.ts` 的注释也承认这一点：“the WebGPU backend's uniforms are frame-level, so it writes 0 and does not support a per-draw cutoff yet — a caller asking for one there gets blending, not cutout.”

**标准**

Alpha cutout（`discard` 或 alpha-to-coverage）是标准技术：透明区域不写深度，不透明区域写深度。GL 后端通过 `u_alphaCutoff` 支持 per-draw cutoff（`gl/index.ts:1564`）。WebGPU 的 uniform 是帧级/绑定组级，但可以通过 pipeline 变体、动态 uniform offset 或独立 bind group 实现 per-draw 参数。

**影响**

- 使用 `alphaCutoff` 的像素画/精灵在 WebGPU 上退化为 alpha 混合：透明像素仍然写入深度，会遮挡后面的物体（正是 GLSL 注释中描述的“透明洞”问题）。
- 同一场景在 WebGL 和 WebGPU 上渲染结果不一致。

**证据**

```wgsl
// packages/gfx/src/renderer/gpu/shaders.ts:140-144
// NOTE: the WebGL backend sets this per draw. The WebGPU backend's uniforms
// are frame-level, so it writes 0 and does not support a per-draw cutoff yet
// — a caller asking for one there gets blending, not cutout.
alphaCutoff: f32,

// packages/gfx/src/renderer/gpu/shaders.ts:251-253
if (u.alphaCutoff > 0.0 && alpha < u.alphaCutoff) {
  discard;
}

// packages/gfx/src/renderer/gpu/index.ts:1740-1767 (writeFrameUniforms)
// 没有 p[FRAME_LAYOUT.alphaCutoff / 4] = ...
```

**整改建议**

- **方案 A（推荐）**：把 `alphaCutoff` 纳入 pipeline/uniform 变体。类似现有的 `skipTonemap` / `speckleStrength` 变体：按量化后的 cutoff 缓存 uniform buffer 变体（或使用动态 uniform offset），在 `drawGroup` 中按 `items[0]?.alphaCutoff` 选择 bind group。注意 `mergedGroupKey` 已把 cutoff 纳入 key（`base.ts:583`），所以同一 group 内 cutoff 一致。
- **方案 B**：如果短期不打算支持，在 `WebGPURenderer` 的 `addShapeWith` / `drawGroup` 检测到 `alphaCutoff > 0` 时发出一次 `console.warn`，并在公共文档中明确“WebGPU 暂不支持 alphaCutoff”。
- 增加跨后端一致性测试：同一 `alphaCutoff` 场景在 GL 和 WebGPU 上像素一致。

**工作量**：M（1 天，方案 A）；S（0.25 天，方案 B）。

---

### F-04 [P1] WebGPU 无 MSAA；WebGL 后处理路径丢失默认帧缓冲 MSAA

**现象**

- **WebGPU**：`renderer/gpu/index.ts` 中没有任何 `sampleCount`、多重采样纹理或 `resolveTarget`。`beginPass()` 的 color/depth attachment 都是单采样；所有 pipeline 的 `multisample` 字段未设置（默认 `count: 1`）。
- **WebGL**：默认帧缓冲的 MSAA 完全依赖浏览器默认的 `antialias: true`（`packages/dom/src/components/canvas.ts:192-195` 把 `props.contextOptions` 原样传给 `getContext`，默认 `undefined`，WebGL 规范默认 `antialias: true`）。gfx 没有显式的 MSAA 选项。
- **WebGL 后处理**：`PostTargetImpl` 用 `gl.texImage2D` 创建单采样颜色/深度纹理并挂到 FBO（`renderer/gl/post.ts:165-223`），没有 `renderbufferStorageMultisample` / `blitFramebuffer`。启用 `post` 后，场景渲染到单采样 FBO，默认帧缓冲的 MSAA 不再生效。

**标准**

- MSAA 是标准抗锯齿技术：每个像素多个覆盖采样点，resolve 时平均。
- WebGPU 需要在 `GPUTexture` 创建时指定 `sampleCount`，在 pipeline 的 `multisample.count` 中匹配，并在 color attachment 上提供 `resolveTarget`。
- WebGL2 可以用 `renderbufferStorageMultisample` + `blitFramebuffer` 实现离屏 MSAA；WebGL1 只能依赖默认帧缓冲的 `antialias` 上下文属性。

**影响**

- WebGPU 后端边缘锯齿明显，与 WebGL 后端视觉不一致。
- WebGL 启用后处理后 MSAA 丢失，边缘变锯齿；这是“开启后处理反而变差”的常见陷阱。
- 宿主无法通过 gfx API 可靠地开启/关闭 MSAA，行为依赖浏览器/GPU 默认值。

**证据**

```ts
// packages/gfx/src/renderer/gpu/index.ts:913-933 (beginPass: single-sampled attachments)
return encoder.beginRenderPass({
  colorAttachments: [{ view: this.frameView, loadOp: ..., storeOp: 'store', clearValue: ... }],
  depthStencilAttachment: { view: this.depthView(), depthClearValue: 1, ... },
})

// packages/gfx/src/renderer/gpu/index.ts:2044-2054 (pipeline: no multisample)
primitive: { topology: 'triangle-list', cullMode: 'none' },
depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: depthWrite, depthCompare: 'less-equal' },

// packages/gfx/src/renderer/gl/post.ts:215-223 (single-sampled textures)
gl.texImage2D(gl.TEXTURE_2D, 0, this.resolved.internal, this.width, this.height, 0, ...)
gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, this.width, this.height, 0, ...)

// packages/dom/src/components/canvas.ts:192-195
const attrs = props.contextOptions as WebGLContextAttributes | undefined
ctx = contextType === 'webgl'
  ? (canvasEl.getContext('webgl2', attrs) ?? canvasEl.getContext('webgl', attrs))
  : canvasEl.getContext(contextType, attrs)
```

**整改建议**

1. 在 `RenderContextOptions` / `WebGPURendererOptions` 中增加 `msaa?: 0 | 2 | 4`（默认 0 或 4，需与现有视觉基线对齐）。
2. **WebGPU**：创建 `sampleCount = msaa` 的 color/depth 纹理；`beginPass` 的 color attachment 设置 `view: msaaColorView, resolveTarget: frameView`；所有 pipeline 设置 `multisample: { count: msaa }`；depth texture 也使用相同 `sampleCount`。
3. **WebGL2 后处理**：为 `PostTargetImpl` 增加可选的 multisample renderbuffer（color + depth），场景渲染到 multisample FBO，`endFrame` 时 `blitFramebuffer` 到单采样 `sceneColor` 纹理；`PostTargetOptions` 增加 `samples?: number`。
4. **WebGL1**：文档说明只能通过 `contextOptions.antialias` 控制默认帧缓冲 MSAA，后处理路径不支持 MSAA。
5. 增加测试：WebGPU pipeline 的 `multisample.count` 与 attachment 的 `sampleCount` 一致；WebGL2 post 路径的 FBO 完整性。

**工作量**：L（2–3 天，含 WebGPU 与 WebGL2 两条路径）。

---

### F-05 [P2] 片元着色器统一 `precision mediump float`，世界坐标/阴影坐标可能精度不足

**现象**

`DEFAULT_FRAGMENT_SHADER`（GLSL ES 1.00）和 `DEFAULT_FRAGMENT_SHADER_ES3`（GLSL ES 3.00）都声明 `precision mediump float;`。片元着色器中使用 `v_worldPos`（世界坐标）和 `u_shadowMatrix`（mat4）计算阴影坐标 `sp = u_shadowMatrix * vec4(v_worldPos, 1.0)`，并做 `ndc = sp.xyz / sp.w`、`uvz = ndc * 0.5 + 0.5`。`INSTANCED_FRAGMENT_SHADER` 则使用 `precision highp float;`。

**标准**

- GLSL ES 1.00：`mediump` 的最小范围是 ±2^14，最小精度 2^-10（约 10 位）；`highp` 在片元着色器中是可选的，需要检查 `GL_FRAGMENT_PRECISION_HIGH` 宏。
- GLSL ES 3.00：`highp` 在片元着色器中可用（ES 3.0 要求支持 highp）。
- 世界坐标、阴影矩阵乘法、深度比较等大范围/高精度需求应使用 `highp`。

**影响**

- 在移动 GPU（mediump 为 16 位浮点）上，大世界坐标的 `v_worldPos` 精度不足，阴影坐标抖动，出现 shadow acne、条纹或 speckle 噪声。
- 世界坐标超过 ±16384 时 mediump 可能溢出。

**证据**

```glsl
// packages/gfx/src/renderer/gl/shader.ts:184-185
export const DEFAULT_FRAGMENT_SHADER = `
precision mediump float;

// packages/gfx/src/renderer/gl/shader.ts:379-380
export const DEFAULT_FRAGMENT_SHADER_ES3 = `#version 300 es
precision mediump float;

// packages/gfx/src/renderer/gl/shader.ts:262-264 (shadow math in fragment)
vec4 sp = u_shadowMatrix * vec4(v_worldPos, 1.0);
vec3 ndc = sp.xyz / sp.w;
vec3 uvz = ndc * 0.5 + 0.5;

// packages/gfx/src/renderer/gl/shader.ts:610-611 (instanced uses highp)
export const INSTANCED_FRAGMENT_SHADER = `#version 300 es
precision highp float;
```

**整改建议**

- ES 1.00 片元着色器使用标准条件精度：
  ```glsl
  #ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif
  ```
- ES 3.00 片元着色器直接使用 `precision highp float;`。
- 或者对 `v_worldPos`、`u_shadowMatrix` 相关变量显式声明 `highp`（GLSL ES 1.00 支持 `highp vec3` 变量声明，但需要 `GL_FRAGMENT_PRECISION_HIGH` 可用）。
- 在文档中说明精度策略。

**工作量**：S（0.5 天，含移动端回归）。

---

### F-06 [P2] `activateDepth` 注释把 winding 翻转归因于 lookAt 视图矩阵；`cull: 'back'` 的 winding 约定未文档化

**现象**

`activateDepth()` 的注释写道：“the lookAt view matrix mirrors winding order, so the classic CCW-front convention flips and visible faces get culled.” 但 `@rasenjs/math` 的 `lookAt` 是标准正交旋转矩阵（行列式 +1），不会镜像 winding；真正翻转 winding 的是透视投影矩阵（行列式为负，OpenGL 透视投影把右手视空间映射到左手 NDC）。材质 pass 的 `cull: 'back'` 只调用 `gl.enable(gl.CULL_FACE)`，没有设置 `gl.frontFace`，因此使用默认的 `CCW` 正面约定。WebGPU 材质 pipeline 的 `cullMode: 'back'` 也使用默认 `frontFace: 'ccw'`。

**标准**

- OpenGL / WebGL 默认 `frontFace` 是 `CCW`；`gl.cullFace(gl.BACK)` 剔除背面。
- 标准 OpenGL 透视投影矩阵（`m[11] = -1`）行列式为负，会翻转三角形在窗口空间的 winding。
- WebGPU 默认 `frontFace: 'ccw'`，`cullMode: 'back'` 剔除背面。

**影响**

- 在透视投影下，世界空间中 CCW 的三角形在窗口空间变成 CW；`cull: 'back'` 实际会剔除世界空间的正面（对标准 CCW 几何表现为 `cull: 'front'`）。
- `examples/saltline/src/sky.ts` 依赖这个行为（inward winding + `cull: 'back'` 保留远侧内表面），但 API 文档没有说明这个约定，用户很容易得到反向剔除。
- 注释中的原因描述错误，会误导后续维护者。

**证据**

```ts
// packages/gfx/src/renderer/gl/index.ts:566-575
/**
 * Back-face culling is intentionally NOT enabled: the lookAt view matrix
 * mirrors winding order, so the classic CCW-front convention flips and
 * visible faces get culled. ...
 */
private activateDepth(): void {
  const gl = this.gl
  gl.enable(gl.DEPTH_TEST)
  gl.depthFunc(gl.LEQUAL)
  gl.disable(gl.CULL_FACE)
}

// packages/gfx/src/renderer/gl/index.ts:982-986 (material pass cull)
const needsCull = record.cull === 'back'
if (needsCull !== cullEnabled) {
  if (needsCull) gl.enable(gl.CULL_FACE)
  else gl.disable(gl.CULL_FACE)
  cullEnabled = needsCull
}

// packages/math/src/mat4x4.ts:297-305 (lookAt is a proper rotation, det +1)
static lookAt(eye, target, up): Mat4x4f {
  const zAxis = eye.subtract(target).normalize()
  const xAxis = up.cross(zAxis).normalize()
  const yAxis = zAxis.cross(xAxis)
  ...
}

// packages/math/src/mat4x4.ts:253-263 (perspective has negative determinant)
```

**整改建议**

1. 修正 `activateDepth` 注释：winding 翻转来自透视投影矩阵（负行列式），不是 lookAt 视图矩阵。
2. 在 `MaterialOptions.cull` 的文档中明确 winding 约定：`cull: 'back'` 剔除的是窗口空间背面（默认 CCW 正面），在透视投影下对应世界空间 CW 面；或者增加 `frontFace?: 'ccw' | 'cw'` 选项，由渲染器根据投影矩阵行列式设置 `gl.frontFace` / WebGPU `frontFace`。
3. 增加一个使用透视投影的材质剔除测试（当前 `material-cull.test.ts` 使用 identity 投影，无法发现 winding 翻转）。

**工作量**：S（0.5 天，含测试与文档）。

---

### F-07 [P2] `materialDepthCount` 只统计 `depthWrite` 材质，`depthTest: true, depthWrite: false` 的材质可能不清深度缓冲

**现象**

`createMaterial()` 只在 `options.depthWrite ?? true` 为真时递增 `materialDepthCount`。`clearBuffers()` 只在 `depthCount > 0 || materialDepthCount > 0` 时清除深度缓冲。如果场景中只有 `depthTest: true, depthWrite: false` 的材质（例如透明材质），`materialDepthCount` 为 0，深度缓冲不会被清除，但材质 pass 仍然启用 `GL_DEPTH_TEST`，会与上一帧残留的深度（或未初始化的深度）比较。

**标准**

深度测试要求深度缓冲有确定的初始值（通常每帧清除为 1.0）。如果启用深度测试但不清除深度缓冲，结果依赖上一帧内容，属于未定义/错误行为。

**影响**

- 仅含透明材质的场景可能出现闪烁、错误遮挡或“幽灵”深度。
- 与 WebGPU 后端不一致：WebGPU 的 `beginPass` 每帧总是 `depthLoadOp: 'clear'`。

**证据**

```ts
// packages/gfx/src/renderer/gl/index.ts:912
if (options.depthWrite ?? true) this.materialDepthCount++

// packages/gfx/src/renderer/gl/index.ts:1249-1253
if (this.depthCount > 0 || this.materialDepthCount > 0) {
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
} else {
  gl.clear(gl.COLOR_BUFFER_BIT)
}

// packages/gfx/src/renderer/gl/index.ts:990-992
if (record.depthTest) gl.enable(gl.DEPTH_TEST)
else gl.disable(gl.DEPTH_TEST)
gl.depthMask(record.depthWrite)
```

**整改建议**

- 把计数条件改为 `if ((options.depthTest ?? true) || (options.depthWrite ?? true)) this.materialDepthCount++`，并在 `releaseMaterial` 中对称递减。
- 或者更简单：只要 `glMaterials.size > 0` 就清除深度缓冲（材质 pass 的深度测试默认开启）。
- 增加测试：仅注册 `depthTest: true, depthWrite: false` 材质时，`clearBuffers` 调用 `gl.clear(COLOR | DEPTH)`。

**工作量**：S（0.5 天，含测试）。

---

### F-08 [P2] `drawSealedRun` 始终 `u_useTexture=1` 并绑定 `first.textures[0]!`，无纹理 sealed run 采样默认纹理

**现象**

`drawSealedRun` 无条件执行 `gl.bindTexture(gl.TEXTURE_2D, first.textures[0]!)` 和 `gl.uniform1i(this.useTextureLoc, 1)`。`endMesh` 的 `texture` 参数允许 `null`（`renderer/base.ts:1506`），spine 的 `slotTexture` 也可能为 `null`（`components/spine.ts:546,565,588,732`）。当 `first.textures[0]` 为 `null` 时，绑定的是默认纹理（WebGL 中不完整，采样结果通常为黑色/未定义），但 `u_useTexture` 仍为 1。

**标准**

WebGL 中未绑定/不完整的纹理采样结果是未定义的（通常为 `(0, 0, 0, 1)`）。无纹理的 draw 应关闭纹理采样（`u_useTexture = 0`），使用顶点颜色。

**影响**

- 无纹理的 sealed run 渲染为黑色，而不是使用顶点颜色。
- 与 legacy `drawGroup` 行为不一致：`drawGroup` 在 `hasTexture` 为 false 时设置 `u_useTexture = 0`（`gl/index.ts:1692-1693`）。

**证据**

```ts
// packages/gfx/src/renderer/gl/index.ts:1456-1458
gl.activeTexture(gl.TEXTURE0)
gl.bindTexture(gl.TEXTURE_2D, first.textures[0]!)
if (this.useTextureLoc) gl.uniform1i(this.useTextureLoc, 1)

// packages/gfx/src/renderer/base.ts:1506 (endMesh signature)
texture?: TextureHandle | null,

// packages/gfx/src/components/spine.ts:546,565,588,732
let slotTexture: unknown | null
...
node.endMesh(m, nVerts, triCount, slotTexture, blendMode, premultiplied, skip === true)
```

**整改建议**

```ts
const tex = first.textures[0]
if (tex) {
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, tex)
  if (this.useTextureLoc) gl.uniform1i(this.useTextureLoc, 1)
} else if (this.useTextureLoc) {
  gl.uniform1i(this.useTextureLoc, 0)
}
```

增加测试：无纹理 sealed run 的 `u_useTexture` 为 0。

**工作量**：S（0.25 天）。

---

### F-09 [P2] `drawSealedRun` 阴影注释与实现不一致；sealed run 无法关闭深度写入

**现象**

`drawSealedRun` 的注释写道：“honor the same depthWrite rule as legacy (skip for depthWrite=false)”，但代码实际检查的是 `!first.skipTonemap`，不是 `depthWrite`。同时 `endMesh` 把 `item.depthWrite = undefined`（`renderer/base.ts:1564`），sealed run 没有 `depthWrite` 选项，始终写深度。WebGPU 后端也明确注释“Sealed (fast-lane) ranges are opaque meshes; they always write depth”（`gpu/index.ts:812`）。

**标准**

文档与实现应一致；`depthWrite` 是标准深度状态，调用方应能控制。

**影响**

- 注释误导维护者。
- 需要透明/不写深度的 sealed mesh（例如半透明 spine 附件）无法关闭深度写入，可能遮挡后续透明物体。

**证据**

```ts
// packages/gfx/src/renderer/gl/index.ts:1356-1359
// Shadow map: fast-lane items are opaque world geometry by default;
// honor the same depthWrite rule as legacy (skip for depthWrite=false).
const shadow = this.getShadow()
const shadowActive = shadow && !first.skipTonemap

// packages/gfx/src/renderer/base.ts:1564
item.depthWrite = undefined

// packages/gfx/src/renderer/gpu/index.ts:812
// Sealed (fast-lane) ranges are opaque meshes; they always write depth.
```

**整改建议**

- 修正注释，明确 sealed run 始终写深度、始终接收阴影（除非 `skipTonemap`）。
- 如果未来需要透明 sealed mesh，在 `endMesh` 增加 `depthWrite?: boolean` 并纳入 `mergedGroupKey` 与 WebGPU pipeline key。
- 在公共文档中说明 sealed fast-lane 的约束（不透明、无 normals、单纹理）。

**工作量**：S（0.25 天，文档/注释）。

---

### F-10 [P2] `alphaCutoff` 在合并键中量化为 8 位

**现象**

`mergedGroupKey` 用 `cutoffByteOf(it)` 把 `alphaCutoff` 量化为 8 位（`Math.round(cutoff * 255)`）放入合并键。两个 cutoff 相差小于约 1/255 的 item 会得到相同的 key，被合并到同一个 draw，并使用 `items[0]?.alphaCutoff` 作为整个 group 的 uniform 值。

**标准**

着色器 uniform 应精确反映每个 item 的参数；合并优化不应改变渲染结果。

**影响**

- 量化误差最大约 1/510（≈0.002），视觉影响很小，但属于可观察的行为偏差。
- 如果调用方依赖精确 cutoff（例如 0.5 vs 0.502），结果会使用第一个 item 的值。

**证据**

```ts
// packages/gfx/src/renderer/base.ts:581-583
// The cutoff is a shader UNIFORM, so items that disagree cannot share a
// draw. Eight bits above the flags: two different cutoffs must not merge.
| (cutoffByteOf(it) << 8)

// packages/gfx/src/renderer/base.ts:589-594
export function cutoffByteOf(it: BatchItem): number {
  const cutoff = it.alphaCutoff
  if (cutoff === undefined || !(cutoff > 0)) return 0
  return Math.min(255, Math.round(cutoff * 255))
}
```

**整改建议**

- 在文档中说明 `alphaCutoff` 在批处理合并时按 8 位量化（误差 ≤ 1/510）。
- 或者把 cutoff 从合并键中移除，改为在 `drawGroup` 中按 item 拆分（代价是更多 draw call）；或者使用 16 位量化（需要更大的 key 类型，如 BigInt 或双 key）。

**工作量**：S（文档）；M（精确拆分）。

---

### F-11 [P2] WebGL1 功能降级未在公共 API 文档中显式暴露

**现象**

WebGL1 路径被标记为 FROZEN（`gl/index.ts:9-10, 107-110`），并且：
- 没有 `flat` 插值限定符（GLSL ES 1.00 不支持），ES3 的 `flat out int v_texIdx` 仅 WebGL2 可用（`shader.ts:359,387`）。
- 没有 sampler array `u_tex[4]`（`gl/index.ts:401` 注释“WebGL2 only”），WebGL1 每个 group 只能绑定一个纹理（`base.ts:945,1170-1171`）。
- 没有 UBO / VAO，走 legacy per-group 路径。

**标准**

WebGL1（GLSL ES 1.00）确实不支持 `flat`、sampler array、UBO、VAO；WebGL2（GLSL ES 3.00）支持。这些是规范限制，不是 gfx 的 bug。

**影响**

- 在 WebGL1 上，多纹理合并、per-vertex texture index 等功能静默降级；宿主可能困惑为什么 draw call 数量增加或某些效果不生效。
- 代码注释有说明，但公共 API 文档没有能力矩阵。

**证据**

```ts
// packages/gfx/src/renderer/gl/index.ts:9-10
 * WebGL2 fast path (VAO + bufferSubData). WebGL1 is FROZEN and always takes
 * the legacy per-group path (bufferData + pointer setup per group).

// packages/gfx/src/renderer/gl/index.ts:401
// WebGL2 only — the ES 1.00 program has no sampler array ...

// packages/gfx/src/renderer/gl/shader.ts:359,387
flat out int v_texIdx;
flat in int v_texIdx;

// packages/gfx/src/renderer/base.ts:945,1170-1171
// WebGL2 yes, WebGL1 no, WebGPU yes.
// WebGL1 has no per-vertex texture index ...
```

**整改建议**

- 在公共文档中增加 WebGL1 / WebGL2 / WebGPU 能力矩阵（`flat`、sampler array、UBO、VAO、多纹理合并、MSAA、alphaCutoff 等）。
- 考虑在 `Renderer` 上暴露 `capabilities` 只读对象，供宿主查询。

**工作量**：S（文档）。

---

### F-12 [P2] WebGL 默认帧缓冲 MSAA 隐式依赖浏览器默认 `antialias: true`

**现象**

`packages/dom/src/components/canvas.ts:192-195` 把 `props.contextOptions` 原样传给 `getContext`，默认 `undefined`。WebGL 规范中 `antialias` 默认 `true`，所以默认帧缓冲通常有 MSAA，但采样数由浏览器/GPU 决定，gfx 无法查询或控制。`RenderContextOptions` 没有 `antialias` / `msaa` 字段。

**标准**

WebGL 上下文属性 `antialias` 请求 MSAA；WebGPU 需要在 pipeline/attachment 中显式设置 `sampleCount`。两者默认行为不同。

**影响**

- 不同浏览器/GPU 上 MSAA 行为不一致。
- 宿主无法通过 gfx API 关闭 MSAA（例如为了性能或像素精确测试）。
- 与 F-04 相关：后处理路径不继承默认帧缓冲 MSAA。

**证据**

```ts
// packages/dom/src/components/canvas.ts:192-195
const attrs = props.contextOptions as WebGLContextAttributes | undefined
ctx = contextType === 'webgl'
  ? (canvasEl.getContext('webgl2', attrs) ?? canvasEl.getContext('webgl', attrs))
  : canvasEl.getContext(contextType, attrs)
```

**整改建议**

- 在 `RenderContextOptions` 中增加 `antialias?: boolean`（WebGL）和 `msaa?: 0 | 2 | 4`（WebGPU / WebGL2 离屏），并在文档中说明默认值。
- 在 `WebGLRenderer` 中通过 `gl.getContextAttributes()?.antialias` 和 `gl.getParameter(gl.SAMPLES)` 暴露实际采样数，便于诊断。

**工作量**：S（0.5 天，与 F-04 一起做）。

---

## 4. 有意为之的取舍

以下行为是 gfx 的设计选择或已文档化的简化，不应视为 bug；建议在公共文档中明确说明。

| 项目 | 现状 | 评价 / 建议 |
|---|---|---|
| **WebGL1 冻结、WebGL2 优先** | `gl/index.ts:9-10, 107-110`；`dom/canvas.ts:188-195` 优先 `webgl2`，失败才回退 `webgl` | 合理的工程策略：WebGL2 提供 VAO/UBO/sampler array/`flat`。不是 WebGL 标准规定，应在文档中说明这是 gfx 策略。 |
| **默认着色器使用 GLSL ES 1.00（WebGL1）+ ES 3.00（WebGL2）两套源码** | `shader.ts:152-333`（ES 1.00）、`342-560`（ES 3.00） | 合理：兼容 WebGL1 冻结路径，同时 WebGL2 使用 UBO/sampler array。两套源码需保持同步（已有注释提醒）。 |
| **`flat out int v_texIdx`（ES 3.00）** | `shader.ts:359,387`；WGSL `@interpolate(flat)`（`gpu/shaders.ts:187,215`） | 符合规范：整数 varying 必须 flat。WebGL1 无 `flat`，因此 WebGL1 不做 per-vertex texture index，这是规范限制下的正确回退。 |
| **GLSL ES 3.00 sampler array 用 if-chain 展开** | `shader.ts:442-448` | 符合 GLSL ES 3.00 规范（sampler array 只能用常量索引）；注释准确。 |
| **WGSL 用 `textureSampleLevel(..., 0.0)` 而非 `textureSample`** | `gpu/shaders.ts:221-236` | 符合 WGSL 统一控制流规则：`texIdx` 分支不是统一控制流，`textureSample` 会被 uniformity analysis 拒绝。Level 0 是当前 pipeline 唯一 mip，属于已文档化的简化。 |
| **WGSL `u_speckle` 用 `textureSample`** | `gpu/shaders.ts:243-246` | 合法：`u.speckleStrength` 是 uniform，分支是统一控制流。 |
| **3x3 PCF 阴影采样** | `shader.ts:270-282`；`gpu/shaders.ts:267-281` | 性能取舍（9 taps vs 25 taps），注释已说明。不是标准合规问题。 |
| **`alphaCutoff` 用 `discard` 而非 alpha-to-coverage** | `shader.ts:246,454`；`gpu/shaders.ts:251-253` | 合理：`discard` 在 WebGL1/2 和 WebGPU 都可用；alpha-to-coverage 需要 MSAA 且 WebGL1 不支持。注意 `discard` 会禁用 early-Z，属于已知性能取舍。 |
| **深度比较用 `LEQUAL` 而非 `LESS`** | `gl/index.ts:574,953`；`gpu/index.ts:1029,2053` | 合理：2D 骨架/同深度附件需要后画的覆盖先画的；3D 深度仍能正确排序。注释已说明。 |
| **默认关闭背面剔除** | `gl/index.ts:575`；`gpu/index.ts:2044` | 合理：2D 和双面几何需要；材质 pass 提供 `cull: 'back'` 选项。注意 F-06 的 winding 约定文档。 |
| **WebGPU 深度格式 `depth32float`** | `gpu/index.ts:129` | 合理：32 位浮点深度精度高；WebGL 默认深度位数由浏览器决定（通常 24 位），可在文档中说明。 |
| **WebGPU 阴影用 r32float 颜色目标 + `textureLoad`** | `gpu/shaders.ts:267-281`；`gpu/shadow.ts:1-20` | 合理：r32float 不可过滤，用整数 `textureLoad` 做 3x3 PCF；与 GL 的 `texture2D` 采样结果一致。 |
| **WebGPU uniform 单 block + 手动布局** | `gpu/shaders.ts:39-120` | 符合 WGSL uniform 地址空间对齐规则（vec3 align 16、mat4 align 16、block 304 字节 16 对齐）；有测试断言偏移。 |
| **WebGPU `alphaCutoff` 暂不支持** | `gpu/shaders.ts:140-144` | 已文档化的功能缺口，但属于 P1（F-03）：调用方在 WebGPU 上会静默得到混合而非 cutout。建议至少加警告。 |
| **WebGL1 单纹理/无 per-vertex texture index** | `base.ts:945,1170-1171` | 规范限制下的正确回退；建议在公共文档中列出能力矩阵（F-11）。 |

---

## 5. 优先整改路线

### P0（立即修复）

1. **F-01 WebGPU NDC z 适配**：在 `WebGPURenderer.applyCameraProjection()` 中对投影矩阵左乘 z 重映射矩阵（`z' = 0.5z + 0.5w`），并核对阴影矩阵/阴影采样；增加 near/far/0 的投影测试。这是唯一会直接导致 WebGPU 3D 渲染错误的 P0。

### P1（下一个迭代）

2. **F-02 `drawSealedRun` uniform 状态泄漏**：显式设置 `u_useLighting=0`、`u_useFog`、`u_alphaCutoff=0`；补“lit group → sealed run”回归测试。
3. **F-03 WebGPU `alphaCutoff`**：按 cutoff 做 uniform/pipeline 变体（或至少警告 + 文档化）。
4. **F-04 MSAA**：增加 `msaa` 选项；WebGPU 多重采样附件 + resolve；WebGL2 后处理 multisample renderbuffer + blit；文档说明 WebGL1 只能依赖 `contextOptions.antialias`。

### P2（精度、文档与边界条件）

5. **F-05 片元精度**：ES 1.00 用 `GL_FRAGMENT_PRECISION_HIGH` 条件分支，ES 3.00 用 `highp`。
6. **F-06 winding 注释与 `cull: 'back'` 文档**：修正 `activateDepth` 注释；文档化 winding 约定或增加 `frontFace` 选项；补透视投影剔除测试。
7. **F-07 `materialDepthCount`**：按 `depthTest` 计数或存在材质时总是清深度。
8. **F-08 无纹理 sealed run**：`u_useTexture=0`，不绑定 null 纹理。
9. **F-09 sealed run 注释/约束**：修正阴影注释；文档化 sealed run 始终写深度。
10. **F-10 `alphaCutoff` 量化**：文档化 8 位量化误差，或改为精确拆分。
11. **F-11 WebGL1 能力矩阵**：公共文档列出 WebGL1/2/WebGPU 能力差异；考虑 `capabilities` 查询。
12. **F-12 WebGL MSAA 选项**：在 `RenderContextOptions` 暴露 `antialias`/`msaa`，并暴露实际采样数。

---

## 附：合规项（简要确认）

- **GLSL ES 1.00 / 3.00 语法**：`#version 300 es`、`in/out`、`out vec4 fragColor`、`texture()`、`flat` 使用正确；ES 1.00 使用 `attribute/varying/gl_FragColor/texture2D`，片元着色器声明了 `precision mediump float;`（精度问题见 F-05）。
- **WGSL 语法**：`@vertex` / `@fragment`、`@builtin(position)`、`@location(n)`、`@group(0) @binding(n)`、`@interpolate(flat)`、`textureSampleLevel`、`discard;` 均符合 WGSL 规范；uniform 布局与 `FRAME_LAYOUT` 一致。
- **插值**：GLSL varying 默认透视校正；ES 3.00 `flat out/in int v_texIdx` 与 WGSL `@interpolate(flat) texIdx: i32` 对应正确。
- **光栅化/重心坐标**：由 GPU 固定功能完成，gfx 未自定义光栅化；无违规。
- **深度测试**：GL `DEPTH_TEST` + `LEQUAL`、WebGPU `depthCompare: 'less-equal'` 一致；深度清除逻辑见 F-07。
- **混合**：GL `blendFuncSeparate` 与 WebGPU `blendState` 的 normal/additive/multiply/screen 映射一致（`gl/index.ts:1346-1350, 1512-1524`、`gpu/index.ts:291-305`）。
- **`discard`**：GLSL `discard` 与 WGSL `discard;` 均在 alpha 计算之后、光照之前执行，位置一致。
