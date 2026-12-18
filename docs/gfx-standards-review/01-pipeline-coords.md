# @rasenjs/gfx 标准合规审查：管线、绘制路径、2D 相机与场景树

- **审查对象**：`packages/gfx/src` 的帧循环、绘制路径、2D 相机、场景树与坐标约定
- **审查日期**：2026-12-17
- **审查原则**：以行业标准（WebGL 1.0/2.0、GLSL ES 1.00/3.00、WebGPU/WGSL、OpenGL 约定、标准混合/光栅化/深度）为第一参考；gfx 是其中一种实现。区分「实际缺陷」「有文档的简化」「有意的设计取舍」。
- **不在本次范围**：着色器语言细节（另有审查）、纹理压缩/采样器细节、响应式系统、具体组件几何。

---

## 1. 范围

已阅读并核对的源码：

| 文件 | 行数 | 关注点 |
|---|---:|---|
| `packages/gfx/src/renderer/base.ts` | 2238 | 帧循环、批处理、分组键、变换循环、flush、静态缓存、材质/着色器队列 |
| `packages/gfx/src/renderer/gl/index.ts` | 2131 | WebGL 帧循环、beginFrame/drawWorld/drawOverlay/endFrame、drawGroup、drawSealedRun、材质 pass、overlay pass、相机、destroy |
| `packages/gfx/src/renderer/gpu/index.ts` | 2253 | WebGPU 帧循环、beginFrame/drawWorld/endFrame、drawGroup、drawSealedRun、投影、bind group、destroy |
| `packages/gfx/src/renderer/gpu/shaders.ts` | 404 | WebGPU 默认顶点/片元着色器（投影与 NDC z） |
| `packages/gfx/src/camera.ts` | 183 | 2D/3D 相机矩阵、Z 轴约定 |
| `packages/gfx/src/node.ts` | 421 | 场景树节点、挂载/移除、变换转发 |
| `packages/gfx/src/components/element.ts` | 59 | 组件到节点的薄适配层 |
| `packages/gfx/src/renderer/gl/shader.ts` | 619 | 默认 GLSL 着色器（用于核对颜色/混合/纹理约定） |
| `packages/math/src/mat4x4.ts` | — | `ortho` / `perspective` / `lookAt` 的矩阵形式 |
| `packages/dom/src/components/canvas.ts` | — | 相机/尺寸变化桥接（核对 `setCamera` / `setLogicalSize` 调用路径） |

---

## 2. 结论摘要

| ID | 级别 | 问题 | 标准依据 | gfx 现状 | 建议 |
|---|---|---|---|---|---|
| F-01 | **P0** | Overlay pass 覆盖主相机矩阵且未真正恢复 | 辅助 pass 必须保存/恢复主相机状态 | `renderOverlayPass` 用 `this.viewMatrix`（已被覆盖为 overlay）去“恢复” | 先保存 `mainView`/`mainProj`，flush 后恢复；补测试 |
| F-02 | **P1** | WebGPU 未把 NDC z 适配到 `[0,1]` | WebGPU clip z ∈ `[0,w]`；WebGL/OpenGL ∈ `[-w,w]` | 直接复用 OpenGL 风格 `ortho`/`perspective` | 在 WebGPU 后端做 z-remap 或提供 WebGPU 投影矩阵 |
| F-03 | **P1** | `setCamera` 绕过深度状态记账 | 深度测试状态与深度清除必须一致 | 直接 `gl.enable/disable(DEPTH_TEST)`，不更新 `depthCount` | 复用 `enableDepth`/`disableDepth` 或按 `gl.isEnabled` 清深度 |
| F-04 | **P1** | Sealed fast lane 在 WebGL1 上崩溃 | WebGL2-only 特性必须 feature-probe 或回退 | `beginMesh`/`endMesh` 无条件可用；WebGL1 `flush` 走 legacy 路径访问 `undefined.vertices` | `beginMesh` 在不支持时返回 `null`，或实现 WebGL1 回退 |
| F-05 | **P1** | 无纹理 sealed run 在 WebGL2 上变黑 | 采样不完整纹理返回 `(0,0,0,1)` | `drawSealedRun` 总是 `u_useTexture = 1` 并绑定可能为 `null` 的纹理 | 纹理为 `null` 时关闭采样或绑定 1×1 白纹理 |
| F-06 | **P1** | 开启 `instancing` 后普通 batch 不绘制 | 可选优化不能吞掉主绘制路径 | `drawWorld` 在 `instancedRenderer` 存在时跳过 `flush(0)` | 始终 `flush(0)`，并额外 flush 实例 |
| F-07 | **P1** | 无 overlay camera 时非 0 layer 逐帧泄漏 | 每帧提交的几何必须被绘制或丢弃 | GL 只 `flush(0)`；`drawOverlay` 无 overlay 时不 flush 其他 layer | 在 `drawOverlay`/`draw` 末尾 flush 或丢弃剩余 layer |
| F-08 | P2 | `mergedGroupKey` 未包含 `packedColor` | 同组 item 必须共享顶点流格式 | 混合 packed/非 packed 组会上传 float `colors`，packed item 颜色为陈旧值 | 在 key 中加 `packedColor` 位，或同时写两条流 |
| F-09 | P2 | 材质 pass 用 `blendFunc` 而非 `blendFuncSeparate` | 标准 source-over alpha 因子为 `(SRC_ALPHA, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)` | 透明材质 alpha 通道也乘 `SRC_ALPHA` | 改用 `blendFuncSeparate`，alpha 源因子用 `ONE` |
| F-10 | P2 | 材质 pass 按数组身份跳过顶点上传 | 只有显式声明静态内容才能跳过上传 | `record.lastVertices !== draw.vertices` 即跳过，复用 scratch 数组会渲染旧几何 | 仅在 `draw.staticContent === true` 时跳过 |
| F-11 | P2 | 材质 pass 未过滤 `location = -1` 的属性 | 未使用属性 `getAttribLocation` 返回 `-1` | 对 `-1` 调用 `enableVertexAttribArray`/`vertexAttribPointer` 产生 GL 错误 | 构建 `record.attributes` 时过滤 `location >= 0` |
| F-12 | P2 | 材质/overlay pass 无条件重新开启深度测试；clear 未强制 `depthMask(true)` | 状态恢复必须回到调用前状态 | `drawMaterialPass` 末尾 `gl.enable(DEPTH_TEST)`；`renderOverlayPass` 末尾同样；`clearBuffers` 不清 `depthMask` | 按 `depthCount`/`materialDepthCount` 恢复；clear 前 `depthMask(true)` |
| F-13 | P2 | Sealed run 用 `skipTonemap` 代替 `depthWrite`，且不能投影阴影 | 深度写入/阴影投射应是独立开关 | `drawSealedRun` 用 `first.skipTonemap` 决定 `depthMask`/阴影；`endMesh` 无 `castShadow` | 给 `SealedMesh`/`endMesh` 增加 `depthWrite`、`castShadow` |
| F-14 | P2 | 法线用模型矩阵变换，而非逆转置 | 非均匀缩放下法线应使用 `inverse-transpose` 的 3×3 | 注释承认 “Good enough for uniform-ish scales” | 计算逆转置 3×3，或在 shader 中用 `transpose(inverse(mat3(model)))` |
| F-15 | P2 | `addShape` 组件形式依赖 `arguments[15]`/`arguments[16]` | 公开 API 应有明确签名 | 声明的 `staticContent` 参数在组件分支实际是 `packedColor` | 声明完整 17 参数签名，或统一改用 `addShapeWith` |
| F-16 | P2 | `draw()` 无错误处理/重入保护；`requestRedraw` 同步可重入 | 帧循环应保证异常后状态可恢复 | 组件 `draw` 抛错会跳过 `endFrame`；draw 内调用 `requestRedraw` 会重入 | `try/finally` 清理；加 `drawing` 标志 |
| F-17 | P2 | `scheduleDraw` 假设调度器异步 | 自定义 `schedule` 可能同步回调 | 同步回调会留下过期的 `cancelScheduled`，阻塞后续 `markDirty` | 先置 pending 标志，或文档要求异步调度器 |
| F-18 | P2 | `computeCameraMatrix` 未防护 0/负尺寸或 zoom | 投影矩阵不能含 `NaN`/`Infinity` | `canvasWidth=0` 或 `zoom=0` 会除零；dom 桥可能传 0 | 尺寸 clamp 到 ≥1，zoom clamp 到 >0 |
| F-19 | P2 | Z 轴注释与右手系数学矛盾 | 右手系 x 右、y 上时 +Z 指向屏幕外（观察者） | 注释写 “positive Z goes into the screen (right-hand)” | 改为 “positive Z points out of the screen (towards the viewer)” |
| F-20 | P2 | `GfxNode.remove()` 不递归移除子节点 | 移除父节点应释放整棵子树 | 子节点仍留在树中并保留响应式订阅 | 递归 `remove()` 子节点，或明确文档要求调用方先移除子节点 |
| F-21 | P2 | GL `destroy()` 泄漏 `texCoordBuffer`、`normalBuffer`、`speckleTexture` | 销毁应释放全部 GPU 资源 | 构造创建 6 个 buffer，destroy 只删 4 个；speckle 纹理未删 | 补删这三个资源；`vaos` 重置为 8 项 |
| F-22 | P2 | WebGPU `destroy()` 泄漏 `depthTexture`、`speckleTexture` | 销毁应释放全部 GPU 资源 | `depthTexture` 只在 resize 时销毁；`speckleTexture` 未销毁 | 在 `destroy()` 中销毁两者 |
| F-23 | P2 | WebGPU `drawOverlay` 为空实现 | 后端能力应尽量对齐 | WebGL 支持 overlay camera，WebGPU 直接 no-op | 实现 WebGPU overlay pass，或明确文档标注不支持 |

---

## 3. 详细发现

### F-01（P0）Overlay pass 覆盖主相机矩阵且未真正恢复

**现象**：`renderOverlayPass()` 先把 `this.viewMatrix` / `this.projectionMatrix` 设为 overlay 相机矩阵，然后在 `flush(this.overlayLayer)` 之后用 `this.setViewMatrix(this.viewMatrix)` / `this.setProjectionMatrix(this.projectionMatrix)` “恢复”主相机。但 `setViewMatrix` / `setProjectionMatrix` 已经把 `this.viewMatrix` / `this.projectionMatrix` 覆盖成了 overlay 矩阵，所以这两行恢复的是 overlay 矩阵本身，主相机矩阵丢失。

**标准**：辅助 pass（overlay、反射、阴影等）必须保存并恢复主相机的 view/projection 状态；相机矩阵是渲染状态的一部分，不能假设调用方会在下一帧重新设置。

**影响**：启用 overlay camera（第一人称武器、双相机 UI 等）后，主场景在后续帧继续使用 overlay 相机矩阵，出现画面错位、闪烁或主场景消失；`instancedRenderer` 的矩阵也被同步覆盖。代码注释本身已经指出这是 “CRITICAL”，但实现没有做到。

**证据**：`packages/gfx/src/renderer/gl/index.ts:750-758`

```ts
this.setViewMatrix(this.overlayView)
this.setProjectionMatrix(this.overlayProj)
this.flush(this.overlayLayer)
// CRITICAL: restore the MAIN camera matrices ...
this.setViewMatrix(this.viewMatrix)              // 此时 this.viewMatrix === overlayView
this.setProjectionMatrix(this.projectionMatrix)  // 此时 this.projectionMatrix === overlayProj
```

**整改建议**：在设置 overlay 矩阵前保存主矩阵引用，flush 后恢复：

```ts
const mainView = this.viewMatrix
const mainProj = this.projectionMatrix
this.setViewMatrix(this.overlayView)
this.setProjectionMatrix(this.overlayProj)
this.flush(this.overlayLayer)
this.setViewMatrix(mainView)
this.setProjectionMatrix(mainProj)
```

补一个 overlay pass 的单元测试：调用 `setOverlayCamera` 后执行一帧，断言 `renderer.viewMatrix === mainView` 且 `renderer.projectionMatrix === mainProj`。

**工作量**：S（约 0.5 天，含测试）

---

### F-02（P1）WebGPU 后端未把 NDC z 适配到 `[0, 1]`

**现象**：WebGPU 后端直接复用 `computeCameraMatrix()` 返回的 OpenGL 风格投影矩阵（`Mat4x4f.ortho` / `Mat4x4f.perspective`，NDC z ∈ `[-1, 1]`），顶点着色器直接 `out.position = u.projection * viewPos`，没有把 z 映射到 WebGPU 的 `[0, 1]`。

**标准**：WebGL/OpenGL 的 clip space z ∈ `[-w, w]`（NDC `[-1, 1]`）；WebGPU 的 clip space z ∈ `[0, w]`（NDC `[0, 1]`）。投影矩阵必须按目标 API 调整深度映射。

**影响**：2D 正交相机在 z=0 时恰好落在 `[0, 1]` 内，所以 2D 场景看起来正常；但 3D 透视/正交相机（z ≠ 0）在 WebGPU 上会被错误裁剪或深度分布错误（近半段 z<0 被裁掉，深度精度也偏移）。当前 WebGPU 后端没有 3D 相机测试覆盖这一点。

**证据**：
- `packages/gfx/src/renderer/gpu/index.ts:582-586`：`applyCameraProjection()` 直接调用 `computeCameraMatrix()` 并 `setProjectionMatrix(projection)`。
- `packages/gfx/src/renderer/gpu/shaders.ts:194`：`out.position = u.projection * viewPos;`
- `packages/gfx/src/camera.ts:139-144`：2D 分支调用 `Mat4x4f.ortho(..., -1000, 1000)`。
- `packages/math/src/mat4x4.ts:253-263`：`perspective()` 是标准 OpenGL 形式（z 映射到 `[-1, 1]`）。

**整改建议**：在 WebGPU 后端增加投影适配。两种做法：
1. 在 `applyCameraProjection()` / `setCamera()` 中，对 `computeCameraMatrix()` 返回的投影矩阵右乘一个 z-remap 矩阵：`z' = 0.5 * z + 0.5 * w`（即 `M_remap = [1,0,0,0; 0,1,0,0; 0,0,0.5,0.5; 0,0,0,1]` 的列主序形式）。
2. 在 `@rasenjs/math` 中提供 `perspectiveWebGPU` / `orthoWebGPU`，由 WebGPU 后端按需选择。

补 3D 透视/正交的 WebGPU 测试（至少断言近/远平面点的 NDC z 落在 `[0, 1]`）。

**工作量**：M（约 1–2 天，含测试）

---

### F-03（P1）`setCamera` 绕过深度状态记账

**现象**：`setCamera()` 直接调用 `gl.enable(gl.DEPTH_TEST)` / `gl.disable(gl.DEPTH_TEST)`，没有更新 `depthCount` / `materialDepthCount`，也没有调用 `activateDepth()`。而 `clearBuffers()` 根据 `depthCount > 0 || materialDepthCount > 0` 决定是否清除深度缓冲。

**标准**：深度测试状态与深度缓冲清除必须一致；切换相机模式后不能留下未清除的旧深度。

**影响**：运行时从 2D 相机切到 3D lookAt 相机时，`DEPTH_TEST` 被打开但深度缓冲不清除，旧深度会拒绝新几何（画面“涂抹”/缺面）；从 3D 切回 2D 时 `depthCount` 仍 > 0，状态计数不一致。构造函数已经用 `depthCount++` + `activateDepth()` 处理了初始 3D 相机（`gl/index.ts:469-477`），但 `setCamera` 没有复用这套记账。

**证据**：`packages/gfx/src/renderer/gl/index.ts:1945-1949`、`packages/gfx/src/renderer/gl/index.ts:1249-1252`

```ts
// setCamera
if (isLookAtCamera(config)) {
  this.gl.enable(this.gl.DEPTH_TEST)
} else {
  this.gl.disable(this.gl.DEPTH_TEST)
}
```

```ts
// clearBuffers
if (this.depthCount > 0 || this.materialDepthCount > 0) {
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
} else {
  gl.clear(gl.COLOR_BUFFER_BIT)
}
```

**整改建议**：为相机单独维护 `cameraDepthEnabled` 标志，在 `setCamera` 中按 `isLookAtCamera(config)` 调用 `enableDepth()` / `disableDepth()`（或直接更新 `depthCount` 并调用 `activateDepth()`）；或者让 `clearBuffers()` 在 `gl.isEnabled(gl.DEPTH_TEST)` 时总是清除深度。补一个 2D↔3D 相机切换的测试。

**工作量**：S（约 0.5 天）

---

### F-04（P1）Sealed fast lane 在 WebGL1 上崩溃

**现象**：`beginMesh` / `endMesh` 在基类 `Renderer` 上无条件可用，`spine.ts` 无条件调用；但 WebGL1 的 `mergedGrouping` 为 `false`，`flush()` 走 legacy 分支，把 sealed item 交给 `drawGroup()` → `transformGroup()` → `buildGroupStreams()`，而 sealed item 的 `vertices` 是 `undefined`，访问 `item.vertices.length` 会抛 `TypeError`。

**标准**：WebGL1 是 gfx 冻结的旧路径；WebGL2-only 特性必须 feature-probe 或提供回退。

**影响**：在 WebGL1 上下文渲染 spine（或任何 `beginMesh` 用户）会直接崩溃。当前 sealed 测试只覆盖 WebGL2 mock（`batch-sealed.test.ts` 的 `makeMockGl2`），没有 WebGL1 覆盖。

**证据**：
- `packages/gfx/src/renderer/base.ts:1376-1432`（`beginMesh`）、`base.ts:1497-1590`（`endMesh`）、`base.ts:1717-1793`（`flush` legacy 分支）。
- `packages/gfx/src/renderer/gl/index.ts:1282-1286`（`drawWorld` 的 `flush(0)`）。
- `packages/gfx/src/components/spine.ts:606,732`（无条件 `beginMesh` / `endMesh`）。

**整改建议**：在 `Renderer.beginMesh` 中检查后端能力，例如 `if (!this.mergedGrouping) return null`；`endMesh` 对 `null` span 直接返回。`spine.ts` 已有 `if (!m) continue` 的 null 处理，因此会优雅降级为不绘制 spine。或者为 WebGL1 实现从 staging 展开的 legacy 回退。文档明确 `beginMesh` / `endMesh` 仅 WebGL2/WebGPU 支持。

**工作量**：S（约 0.5 天）

---

### F-05（P1）无纹理 sealed run 在 WebGL2 上渲染为黑色

**现象**：`drawSealedRun()` 无条件 `gl.bindTexture(gl.TEXTURE_2D, first.textures[0]!)` 并 `gl.uniform1i(this.useTextureLoc, 1)`。如果 `endMesh` 传入 `texture = null`（签名允许，GPU 测试也覆盖了 `null`），WebGL 会采样未绑定/不完整纹理，按规范返回 `(0, 0, 0, 1)`，网格变黑。

**标准**：WebGL 采样不完整纹理会返回 `(0, 0, 0, 1)`；无纹理绘制应关闭纹理采样或绑定 1×1 白色纹理。

**影响**：无纹理的 sealed mesh（例如 spine 某个 slot 没有 region/texture）在 WebGL2 上渲染为黑色；WebGPU 后端用 `whiteTexture()` 回退（`gpu/index.ts:2092`），两端行为不一致。

**证据**：`packages/gfx/src/renderer/gl/index.ts:1457-1458`、`packages/gfx/src/renderer/gpu/index.ts:2092`

```ts
gl.activeTexture(gl.TEXTURE0)
gl.bindTexture(gl.TEXTURE_2D, first.textures[0]!)
if (this.useTextureLoc) gl.uniform1i(this.useTextureLoc, 1)
```

**整改建议**：在 `drawSealedRun` 中判断 `const tex = first.textures[0]`；`tex` 为 `null` 时设置 `u_useTexture = 0`（或绑定 1×1 白色纹理），与 legacy `drawGroup` 的 `hasTexture` 逻辑一致。

**工作量**：S（约 0.5 天）

---

### F-06（P1）开启 `instancing` 后普通 batch 不绘制

**现象**：`drawWorld()` 在 `this.instancedRenderer` 存在时只调用 `instancedRenderer.flush()`，跳过 `this.flush(0)`。`InstancedRenderer.flush()` 只绘制实例，不消费普通 batch items。

**标准**：渲染器应绘制所有已提交的几何；可选优化路径不能吞掉主路径。

**影响**：开启 `instancing: true` 后，普通 `addShape` / `addShapeWith` 提交的几何永远不会被绘制，并在 `batchItems` 中累积。当前仓库内没有组件使用 `instancing`，但它是公开的 `RenderContextOptions` 选项。

**证据**：`packages/gfx/src/renderer/gl/index.ts:1282-1286`

```ts
if (this.instancedRenderer) {
  this.instancedRenderer.flush()
} else {
  this.flush(0)
}
```

**整改建议**：始终调用 `this.flush(0)`；如果实例渲染器也需要 flush，则两者都调用：

```ts
if (this.instancedRenderer) this.instancedRenderer.flush()
this.flush(0)
```

补一个 `instancing: true` 下普通形状仍可见的测试。

**工作量**：S（约 0.5 天）

---

### F-07（P1）无 overlay camera 时非 0 layer 逐帧泄漏

**现象**：GL 的 `drawWorld()` 只 `flush(0)`；`drawOverlay()` 仅在 `overlayLayer !== null && overlayFbo` 时 `flush(overlayLayer)`。如果场景提交了 `layer: 1` 的 item 但没有配置 overlay camera，这些 item 永远不会被 flush，留在 `batchItems` 中逐帧累积。

**标准**：每帧提交的几何要么被绘制，要么被明确丢弃；不能跨帧泄漏。

**影响**：内存/CPU 逐帧增长；如果之后启用 overlay camera，会一次性画出积压的旧帧几何。WebGPU 的 `drawWorld()` 调用无过滤 `this.flush()`（`gpu/index.ts:958`），没有这个问题。

**证据**：`packages/gfx/src/renderer/gl/index.ts:658-662`、`gl/index.ts:1285`、`gl/index.ts:752`

```ts
protected drawOverlay(): void {
  if (this.overlayLayer !== null && this.overlayFbo) {
    this.renderOverlayPass()
  }
}
```

**整改建议**：在 `drawOverlay()` 的 else 分支（或 `draw()` 末尾）flush/drop 剩余 layer；或者让 `flush(0)` 在没有 overlay pass 时丢弃非 0 layer。补一个非 0 layer 无 overlay 的测试。

**工作量**：S（约 0.5 天）

---

### F-08（P2）`mergedGroupKey` 未包含 `packedColor`，混合组会上传错误的颜色流

**现象**：`mergedGroupKey()` 包含 blend、texture、premultiplied、skipTonemap、depthWrite、normals、sealed、fog、alphaCutoff、speckle，但没有 `packedColor` 位。`buildGroupStreams()` 的 `allPackedColor` 只有在**所有** item 都有 `packedColor` 时才为 true；如果一组里混有 packed 和非 packed item，`allPackedColor` 为 false，后端上传 float `colors` 流，但 packed item 只写了 `packedColors`，其 float 颜色是陈旧/零值。

**标准**：同一 draw call 内的顶点流格式必须一致；分组键必须覆盖所有影响顶点布局的 item 级标志。

**影响**：当前只有 `spine.ts` 使用 `packedColor`，且走 sealed 路径，所以是潜在缺陷；但 `addShapeWith({ packedColor })` 是公开 API，一旦有组件通过 legacy 路径使用就会渲染错误颜色。

**证据**：`packages/gfx/src/renderer/base.ts:569-588`（`mergedGroupKey`）、`base.ts:2085`（`allPackedColor`）、`base.ts:2160-2175`（只写 `packedColors`）；`gl/index.ts:1597-1604`、`gpu/index.ts:1869-1877`（按 `allPackedColor` 选择上传流）。

**整改建议**：在 `mergedGroupKey` 中增加 `packedColor` 位（例如 `(it.packedColor !== undefined ? 1 << 25 : 0)`，当前最高位是 `speckleByteOf(it) << 17` 占 bits 17–24），保证 packed 与非 packed 不合并；或者在 `buildGroupStreams` 中为 packed item 同时写 float `colors`。

**工作量**：S（约 0.5 天）

---

### F-09（P2）材质 pass 使用 `blendFunc` 而非 `blendFuncSeparate`

**现象**：`applyMaterialBlend()` 使用 `gl.blendFunc(...)`，RGB 和 alpha 使用同一组因子。对 `normal` 透明材质，`gl.blendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA)` 使 alpha 通道变成 `A_out = A_src² + A_dst(1 - A_src)`，而不是标准 source-over 的 `A_out = A_src + A_dst(1 - A_src)`。

**标准**：标准 source-over 的 `blendFuncSeparate` 因子为 `(SRC_ALPHA, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)`；2D batch 路径已经这样实现（`gl/index.ts:1508-1524`）。

**影响**：透明材质写入的 alpha 偏低，叠加到后续合成/后处理时可能出现边缘变暗或透明度错误。

**证据**：`packages/gfx/src/renderer/gl/index.ts:1149-1164`

**整改建议**：`applyMaterialBlend` 改用 `blendFuncSeparate`：`normal` → `(SRC_ALPHA, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)`；`additive` → `(SRC_ALPHA, ONE, ONE, ONE)`；`multiply` → `(DST_COLOR, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)`；`screen` → `(SRC_ALPHA, ONE_MINUS_SRC_COLOR, ONE, ONE_MINUS_SRC_COLOR)`。与 2D batch 路径保持一致。

**工作量**：S（约 0.5 天）

---

### F-10（P2）材质 pass 按数组身份跳过顶点上传

**现象**：`drawMaterialPass()` 用 `if (record.lastVertices !== draw.vertices)` 判断是否跳过 `gl.bufferData`。只要调用方复用同一个 `Float32Array` 对象（常见 scratch 数组模式），即使内容已变，也不会重新上传，渲染旧几何。

**标准**：只有显式声明静态内容（`staticContent`）或提供版本号时，才能跳过上传。

**影响**：复用顶点数组的材质动画/动态网格会渲染陈旧几何。WebGPU 材质 pass 没有这个缓存，两端行为不一致。

**证据**：`packages/gfx/src/renderer/gl/index.ts:1001-1003`

**整改建议**：仅在 `draw.staticContent === true` 时跳过上传；否则每帧上传。或者给 `MaterialDraw` 增加 `version` 字段，由调用方递增。

**工作量**：S（约 0.5 天）

---

### F-11（P2）材质 pass 未过滤 `location = -1` 的属性

**现象**：`createMaterialProgram()` 对每个声明的 attribute 调用 `program.getAttribLocation(attribute.name)`；如果 shader 编译器把某个未使用属性优化掉，返回 `-1`。`drawMaterialPass()` 随后对 `-1` 调用 `gl.enableVertexAttribArray(-1)` 和 `gl.vertexAttribPointer(-1, ...)`，产生 `INVALID_VALUE` GL 错误。

**标准**：`getAttribLocation` 返回 `-1` 表示属性不存在，调用方应跳过。

**影响**：声明了但未在 shader 中使用的属性会产生 GL 错误（可能刷屏），并可能触发调试层断言。

**证据**：`packages/gfx/src/renderer/gl/index.ts:1008-1017`

**整改建议**：在 `createMaterialProgram()` 构建 `record.attributes` 时过滤 `location >= 0`，或在 `drawMaterialPass()` 循环中 `if (attribute.location < 0) continue`。

**工作量**：S（约 0.25 天）

---

### F-12（P2）深度状态恢复与清除的卫生问题

**现象**：
1. `drawMaterialPass()` 末尾无条件 `gl.enable(gl.DEPTH_TEST)`（`gl/index.ts:1145`），即使场景是 2D（`depthCount === 0`）。
2. `renderOverlayPass()` 末尾无条件 `gl.enable(gl.DEPTH_TEST)`（`gl/index.ts:768`）。
3. `clearBuffers()`（`gl/index.ts:1243-1254`）和 `renderOverlayPass()` 的 `gl.clear`（`gl/index.ts:748`）没有在清除前强制 `gl.depthMask(true)`；`gl.clear` 受深度写掩码影响，如果上一帧异常留下 `depthMask(false)`，深度缓冲不会被清除。

**标准**：渲染状态恢复必须回到调用前状态；清除深度缓冲前应确保深度写掩码为 true。

**影响**：2D 场景使用材质或 overlay 后深度测试被意外打开；异常路径下深度清除失效，出现旧深度拒绝新几何。

**证据**：`packages/gfx/src/renderer/gl/index.ts:1145-1146`、`gl/index.ts:768`、`gl/index.ts:1243-1254`、`gl/index.ts:748`。

**整改建议**：材质/overlay pass 末尾按 `this.depthCount > 0 || this.materialDepthCount > 0` 恢复 `DEPTH_TEST`（与 `endFrame` 的 `gl/index.ts:1216` 一致）；在 `clearBuffers()` 和 overlay 清除前调用 `gl.depthMask(true)`。

**工作量**：S（约 0.5 天）

---

### F-13（P2）Sealed run 用 `skipTonemap` 代替 `depthWrite`，且不能投射阴影

**现象**：`drawSealedRun()` 用 `first.skipTonemap` 决定是否跳过阴影（`gl/index.ts:1359`）和是否关闭深度写入（`gl/index.ts:1471,1481`）。`SealedMesh` / `endMesh` 没有 `depthWrite` 或 `castShadow` 字段；`addShapeInternal` 会把 legacy item 推入 `shadowCasters`（`base.ts:1313-1320`），但 `endMesh` 不会。

**标准**：深度写入和阴影投射应是独立开关，不应与色调映射标志耦合。

**影响**：sealed skybox/背景网格必须设置 `skipTonemap` 才能跳过阴影/深度写入；spine 等 fast-lane 网格无法投射阴影。WebGPU sealed run 总是写深度（`gpu/index.ts:812-813`），与 GL 的 `skipTonemap` 行为不一致。

**证据**：`packages/gfx/src/renderer/gl/index.ts:1359,1471,1481`、`packages/gfx/src/renderer/base.ts:1313-1320,1497-1590`、`packages/gfx/src/renderer/gpu/index.ts:812-813`。

**整改建议**：给 `SealedMesh` 和 `endMesh` 增加 `depthWrite?: boolean`、`castShadow?: boolean`；`drawSealedRun` 按 `depthWrite` 设置 `depthMask` 和阴影；`endMesh` 在 `castShadow !== false` 时推入 `shadowCasters`（从 staging 读取位置）。

**工作量**：M（约 1 天）

---

### F-14（P2）法线用模型矩阵变换，而非逆转置

**现象**：`buildGroupStreams()` 用模型矩阵的 3×3 部分直接变换法线，然后在 shader 中归一化。注释承认 “Good enough for uniform-ish scales”。

**标准**：非均匀缩放下，法线应使用模型矩阵左上 3×3 的逆转置（inverse-transpose）变换，否则法线方向会被扭曲。

**影响**：非均匀缩放（例如 `scaleX !== scaleY`）的 3D 网格光照方向错误。

**证据**：`packages/gfx/src/renderer/base.ts:2136-2150`

**整改建议**：对每个 item 计算 3×3 逆转置（或检测非均匀缩放时才计算），或在 shader 中用 `transpose(inverse(mat3(model)))`。如果保持现状，应在文档中明确限制。

**工作量**：M（约 1 天）

---

### F-15（P2）`addShape` 组件形式依赖 `arguments[15]` / `arguments[16]`

**现象**：`addShape()` 的组件形式（第一个参数是 `batchKey` 字符串）通过 `arguments[15]` 取 `packedColor`、`arguments[16]` 取 `staticContent`，而函数声明的第 16 个参数 `staticContent` 在组件分支实际对应 `packedColor`。虽然当前调用能工作，但签名与实现不一致，极易在后续重构中出错。

**标准**：公开 API 应有明确、可读的参数签名。

**影响**：维护风险；TypeScript 类型检查无法发现 `arguments` 越界访问。

**证据**：`packages/gfx/src/renderer/base.ts:1185-1245`（特别是 `1220-1221`）。

**整改建议**：声明完整的 17 参数签名，或统一改用 `addShapeWith(vertices, color, transform, options)` 对象形式；组件形式可以标记为 deprecated。

**工作量**：S（约 0.5 天）

---

### F-16（P2）`draw()` 无错误处理/重入保护；`requestRedraw` 同步可重入

**现象**：`draw()` 在开头把 `needsFullRedraw = false`，然后依次执行 `beginFrame`、场景遍历、`drawWorld`、`drawOverlay`、材质/着色器 pass、`endFrame`。如果某个组件的 `draw()` 抛错，`endFrame()` 不会执行，`batchItems` / `shadowCasters` 可能留下半帧状态，`needsFullRedraw` 保持 false。`requestRedraw()` 是同步的，如果在 `draw()` 内部被调用会重入 `draw()`。

**标准**：帧循环应保证异常后状态可恢复；同步重绘 API 应有重入保护。

**影响**：单个组件异常可能导致后续帧状态损坏（WebGPU 命令缓冲未提交、WebGL 半帧）；重入可能破坏 `batchItems` / `shadowCasters`。

**证据**：`packages/gfx/src/renderer/base.ts:842-899`、`base.ts:832-840`。

**整改建议**：用 `try/finally` 包裹帧体，在 `finally` 中清理队列并尽力调用 `endFrame()`；增加 `drawing` 标志，`requestRedraw()` 在 `drawing` 时改为 `markDirty()` 或直接返回。

**工作量**：M（约 1 天）

---

### F-17（P2）`scheduleDraw` 假设调度器异步

**现象**：`scheduleDraw()` 先调用 `this.scheduleFrame(callback)`，再赋值 `this.cancelScheduled = () => {...}`。如果自定义 `schedule` 同步调用回调，回调会把 `cancelScheduled` 置为 null 并执行 `draw()`，随后 `scheduleDraw` 又把 `cancelScheduled` 赋成取消函数，导致后续 `markDirty()` 看到 `cancelScheduled !== null` 而直接返回，不再调度重绘。

**标准**：调度器契约应明确同步/异步语义，或实现应对两者都安全。

**影响**：使用同步自定义调度器的宿主在第一次重绘后可能“卡住”，不再响应 `markDirty()`。

**证据**：`packages/gfx/src/renderer/base.ts:806-823`。

**整改建议**：在调用 `scheduleFrame` 前设置一个 `pending` 标志，回调中清除；或文档明确要求 `schedule` 必须异步（如 rAF / setTimeout）。

**工作量**：S（约 0.25 天）

---

### F-18（P2）`computeCameraMatrix` 未防护 0/负尺寸或 zoom

**现象**：2D 分支 `halfW = canvasWidth / (2 * zoom)`、`halfH = canvasHeight / (2 * zoom)`，然后 `ortho(x - halfW, x + halfW, ...)`。如果 `canvasWidth` / `canvasHeight` 为 0，或 `zoom` 为 0/负数，会产生除零 → `Infinity` / `NaN` 投影矩阵。dom 桥在 canvas 尺寸为 0 时可能调用 `setLogicalSize(0, 0)`（`packages/dom/src/components/canvas.ts:304`）。

**标准**：投影矩阵不能包含 `NaN` / `Infinity`；退化尺寸应有明确处理。

**影响**：隐藏/零尺寸 canvas 或 `zoom: 0` 会导致整个场景不渲染或出现 NaN 传播。

**证据**：`packages/gfx/src/camera.ts:139-144`、`packages/dom/src/components/canvas.ts:304`。

**整改建议**：在 `computeCameraMatrix` 入口 clamp：`canvasWidth = Math.max(1, canvasWidth)`、`canvasHeight = Math.max(1, canvasHeight)`、`zoom = Math.max(1e-6, zoom)`；或在 `setLogicalSize` 中忽略 0 尺寸。

**工作量**：S（约 0.25 天）

---

### F-19（P2）Z 轴注释与右手系数学矛盾

**现象**：`camera.ts` 顶部注释写 “positive Z goes into the screen (right-hand)”，`CameraConfig.z` 注释写 “eye Z (into the screen)”。但在右手系（x 右、y 上）中，+Z 指向屏幕外（朝向观察者）；`Mat4x4f.ortho(..., -1000, 1000)` 和 `lookAt` 的实际数学也确认 +Z 朝向观察者。

**标准**：右手坐标系 x 右、y 上时，+Z = x × y 指向观察者（屏幕外）。

**影响**：文档误导使用者设置相机/网格的 Z 方向。

**证据**：`packages/gfx/src/camera.ts:46-47`、`camera.ts:68`。

**整改建议**：改为 “positive Z points out of the screen (towards the viewer), right-handed”；`z` 字段注释改为 “eye Z (out of the screen)”。

**工作量**：S（约 0.1 天）

---

### F-20（P2）`GfxNode.remove()` 不递归移除子节点

**现象**：`remove()` 只停止自身订阅、从父节点 children 中移除自己，不递归移除子节点。子节点仍留在树中（如果父节点被移除，子节点不再被遍历，但它们的响应式订阅仍活跃，仍可调用 `renderer.markDirty()`，并保持对 renderer 的引用）。

**标准**：移除父节点应释放整棵子树（或明确要求调用方先移除子节点）。

**影响**：如果组件卸载顺序不是“先子后父”，会产生订阅泄漏和无效的 `markDirty` 调用。

**证据**：`packages/gfx/src/node.ts:330-340`。

**整改建议**：在 `remove()` 中递归调用子节点的 `remove()`（注意复制 children 数组避免遍历时修改），或文档明确要求调用方先移除子节点。

**工作量**：S（约 0.25 天）

---

### F-21（P2）GL `destroy()` 泄漏 `texCoordBuffer`、`normalBuffer`、`speckleTexture`

**现象**：构造函数创建 6 个 buffer（`positionBuffer`、`colorBuffer`、`texCoordBuffer`、`normalBuffer`、`texIndexBuffer`、`indexBuffer`，`gl/index.ts:350-355`），`destroy()` 只删除其中 4 个（`gl/index.ts:2025-2028`），遗漏 `texCoordBuffer` 和 `normalBuffer`。`speckleTexture`（`gl/index.ts:196,407`）也未删除。另外 `this.vaos = [null, null, null, null]`（`gl/index.ts:2021`）把 8 项数组缩成 4 项。

**标准**：销毁渲染器应释放其创建的全部 GPU 资源。

**影响**：反复创建/销毁 renderer 会泄漏 GPU buffer/texture。

**证据**：`packages/gfx/src/renderer/gl/index.ts:350-355`、`gl/index.ts:2025-2028`、`gl/index.ts:196,407`、`gl/index.ts:2021`。

**整改建议**：在 `destroy()` 中补 `gl.deleteBuffer(this.texCoordBuffer)`、`gl.deleteBuffer(this.normalBuffer)`、`gl.deleteTexture(this.speckleTexture)`；`vaos` 重置为 8 项。

**工作量**：S（约 0.25 天）

---

### F-22（P2）WebGPU `destroy()` 泄漏 `depthTexture`、`speckleTexture`

**现象**：`depthTexture` 只在 resize 时销毁（`gpu/index.ts:891`），`destroy()` 没有销毁它；`speckleTexture`（`gpu/index.ts:476,541`）也没有销毁。

**标准**：销毁渲染器应释放其创建的全部 GPU 资源。

**影响**：反复创建/销毁 WebGPU renderer 会泄漏 depth texture 和 speckle texture。

**证据**：`packages/gfx/src/renderer/gpu/index.ts:369,476,1664-1700`。

**整改建议**：在 `destroy()` 中补 `this.depthTexture?.destroy()`、`this.speckleTexture?.destroy()`。

**工作量**：S（约 0.25 天）

---

### F-23（P2）WebGPU `drawOverlay` 为空实现

**现象**：WebGPU 后端的 `drawOverlay()` 是空函数，注释写 “Overlay layers would flush here with their own camera; none yet.”。WebGL 后端支持 `setOverlayCamera` 和 `renderOverlayPass`。

**标准**：后端能力应尽量对齐；未实现的能力应明确文档化。

**影响**：依赖 overlay camera（第一人称武器等）的场景在 WebGPU 上不会渲染 overlay 层。

**证据**：`packages/gfx/src/renderer/gpu/index.ts:961-963`。

**整改建议**：实现 WebGPU overlay pass（独立 render pass + 合成），或在文档/类型中明确标注 WebGPU 暂不支持 overlay camera。

**工作量**：L（约 2–3 天）

---

## 4. 有意为之的取舍（不是缺陷，但应明确文档化）

以下行为是 gfx 的设计选择或有文档的简化，不应按“不合规”处理，但建议在文档中明确标注，避免使用者误以为是通用标准：

1. **2D 相机中心原点 + y 向上**（`camera.ts:127-150`）
   - 标准：2D 坐标系没有唯一标准；Canvas 2D / DOM / CSS 使用左上角原点、y 向下。
   - gfx 选择：`ortho(x - halfW, x + halfW, y - halfH, y + halfH, -1000, 1000)`，世界原点在画布中心，x 向右、y 向上，便于 2D/3D 共用世界坐标。
   - 建议：在 `CameraConfig` 文档和教程中明确这是 gfx 的选择；`examples/gfx` 中按左上角原点写的旧示例应更新或标注过时。

2. **WebGL2 优先、WebGL1 冻结**（`node.ts:60-66`、`gl/index.ts:1-8`）
   - 标准：WebGL 标准同时定义 WebGL1 和 WebGL2，WebGL2 向后兼容 GLSL ES 1.00。
   - gfx 策略：WebGL2 走 VAO + `bufferSubData` + UBO + 采样器数组；WebGL1 只保留 legacy 路径，不再加新特性。
   - 建议：文档明确这是工程策略，不是 WebGL 标准要求；WebGL1 不支持 `beginMesh`/`endMesh`（见 F-04）。

3. **默认 `1/1.15` gamma lift，`colorSpace: 'srgb'` 才走标准 sRGB 分段曲线**（`gl/shader.ts:316-323`、`gl/index.ts:307-312`）
   - 标准：sRGB 传输函数是分段曲线（`c ≤ 0.0031308 ? 12.92c : 1.055c^(1/2.4) - 0.055`）。
   - gfx 默认：`pow(color, vec3(1.0 / 1.15))` 是历史默认值，为了兼容旧场景；设置 `colorSpace: 'srgb'` 后走标准曲线，并要求宿主传入线性颜色。
   - 建议：文档明确默认不是标准 sRGB；新项目建议使用 `colorSpace: 'srgb'`。

4. **CPU 预变换批处理**（`base.ts:2049-2238`、`gl/shader.ts:152-178`）
   - 标准：GPU 顶点着色器通常接收局部坐标并乘 model/view/projection。
   - gfx 选择：批处理渲染器在 CPU 上把局部顶点乘 model 矩阵变成世界坐标，VBO 里存世界坐标，顶点着色器只乘 view × projection。这样多个 item 可以共享一个 VBO / 一次 draw call。
   - 建议：文档明确 `a_position` 是世界空间；自定义材质/着色器不要重复乘 model 矩阵。

5. **纹理坐标原点：不设置 `UNPACK_FLIP_Y_WEBGL`，DOM 图像 `v = 0` 对应顶部**（`utils.ts:350-375`、`billboard.ts:48-52`、`voxel.ts:121-124`）
   - 标准：OpenGL/WebGL 纹理 `(0,0)` 在左下角；WebGPU 在左上角；图像数据通常以左上角为原点。
   - gfx 实现：WebGL 上传 DOM 图像时不翻转 Y，图像第一行（顶部）落到 `v = 0`；组件据此把 `v = 0` 分配给图像顶部。WebGPU 用 `copyExternalImageToTexture` / `writeTexture`，`(0,0)` 在左上角，`v = 0` 同样对应顶部。
   - 建议：文档明确 gfx 的 WebGL 路径实际采用“顶部为 v=0”的约定，与 OpenGL 标准左下角不同；自定义 shader 采样 gfx 纹理时要注意。

6. **`staticContent` 缓存契约**（`base.ts:1963-2047`）
   - 标准：无。
   - gfx 选择：`staticContent: true` 是调用方对“几何和变换不再变化”的承诺；缓存签名基于数组身份 + 变换值 + 分组标志。如果调用方原地修改数组内容而不换引用，会渲染旧几何。
   - 建议：文档明确这是 opt-in 契约，违反契约会得到陈旧几何。

7. **`mergedGroupKey` 对 `alphaCutoff` / `speckleStrength` 做量化**（`base.ts:590-603`）
   - `alphaCutoff` 量化到 1/255，`speckleStrength` 量化到 1/100，以便放进数值 key。这是有意的性能取舍，量化误差对视觉效果影响很小。
   - 建议：文档说明量化精度；如果需要精确值，应改为字符串 key 或额外分组。

8. **`maxBatchSize = 100000` 中途 flush**（`base.ts:663,1325`）
   - 批处理在遍历中途达到上限时立即 flush，`shadowCasters` 单独收集以支持阴影 pass。这是有意的内存/性能取舍。
   - 建议：文档说明大场景可能产生多次 draw call；`shadowCasters` 会保留到帧末。

9. **`drawSealedRun` 的 clean-stream skip**（`gl/index.ts:1390-1445`、`gpu/index.ts:1792-1845`）
   - 只有整个 run 的所有 item 都声明 `unchanged*` 且 GPU 端记录有效时才跳过上传；位置流永远上传作为 liveness proof。这是有意的优化，逻辑正确。
   - 建议：保持；新增 sealed 生产者时注意 `unchanged*` 声明必须准确。

10. **2D 相机 `near/far` 固定 `-1000/1000`**（`camera.ts:141-145`）
    - `CameraConfig.near/far` 文档标注为 3D 使用；2D 内容默认在 z=0 平面，固定范围足够。
    - 建议：文档明确 2D 模式下 `near/far` 被忽略；如果 2D 内容需要 z 范围，使用 3D 正交相机。

11. **标准合规的部分（简要确认）**
    - 列主序矩阵与 `m[12..14]` 平移：符合 WebGL/OpenGL 与 WGSL 约定（`mat4x4.ts`、`transform-stack.ts:102-108`）。
    - `Mat4x4f.ortho` / `perspective` / `lookAt`：标准 OpenGL 形式（`mat4x4.ts:253-310`）。
    - 2D batch 混合因子：`normal` / `additive` / `multiply` / `screen` 与标准 Porter-Duff / 加色 / 正片叠底 / 滤色因子一致（`gl/index.ts:1508-1524`、`gpu/index.ts:91-97`）。
    - `flushMerged` 保持 item 顺序、按纹理变化拆分 sealed run、按 `maxTexturesPerDraw` 分块：符合绘制顺序与采样器数组约束（`base.ts:1795-1873`）。
    - `setLogicalSize` 在 resize 时重算投影：符合视口/宽高比一致性（`gl/index.ts:1962-1969`）。
    - `destroy()` 取消 scheduled/continuous 循环：符合资源生命周期（`gl/index.ts:2005-2012`、`gpu/index.ts:1666-1673`）。

---

## 5. 优先整改路线

### 第一阶段：P0（立即）

1. **F-01**：修复 `renderOverlayPass` 的主相机矩阵恢复；补 overlay pass 测试。
   - 这是唯一一个会直接破坏主场景渲染的确定性 bug，且修复成本很低（S）。

### 第二阶段：P1（本迭代）

2. **F-02**：WebGPU NDC z 适配（z-remap 或 WebGPU 投影矩阵）；补 3D WebGPU 测试。
3. **F-03**：`setCamera` 深度状态记账；补 2D↔3D 相机切换测试。
4. **F-04**：`beginMesh` 在 WebGL1 返回 `null`（或实现回退）；补 WebGL1 sealed 测试。
5. **F-05**：`drawSealedRun` 处理 `texture = null`（关闭采样或白纹理）；补无纹理 sealed 测试。
6. **F-06**：`drawWorld` 始终 `flush(0)`；补 `instancing: true` 测试。
7. **F-07**：无 overlay 时 flush/drop 非 0 layer；补 layer 泄漏测试。

### 第三阶段：P2（按主题分批）

**正确性/分组**
- **F-08**：`mergedGroupKey` 增加 `packedColor` 位；补混合 packed/非 packed 测试。
- **F-09**：材质 pass 改用 `blendFuncSeparate`；补透明材质 alpha 测试。
- **F-10**：材质 pass 仅在 `staticContent` 时跳过上传；补复用数组测试。
- **F-14**：法线逆转置（或文档明确限制）。

**状态卫生**
- **F-11**：过滤 `location = -1` 的属性。
- **F-12**：材质/overlay pass 按 `depthCount` 恢复深度测试；clear 前 `depthMask(true)`。
- **F-13**：`SealedMesh`/`endMesh` 增加 `depthWrite`、`castShadow`。

**健壮性/API**
- **F-15**：`addShape` 组件形式签名整理或标记 deprecated。
- **F-16**：`draw()` 加 `try/finally` 与重入保护。
- **F-17**：`scheduleDraw` 兼容同步调度器或文档约束。
- **F-18**：`computeCameraMatrix` 防护 0/负尺寸与 zoom。
- **F-20**：`GfxNode.remove()` 递归移除子节点。

**资源清理/文档**
- **F-21**：GL `destroy()` 补删 `texCoordBuffer`、`normalBuffer`、`speckleTexture`。
- **F-22**：WebGPU `destroy()` 补删 `depthTexture`、`speckleTexture`。
- **F-23**：WebGPU overlay pass 实现或文档标注不支持。
- **F-19**：修正 Z 轴注释。

### 建议新增的回归测试

| 测试 | 覆盖 |
|---|---|
| overlay pass 后主相机矩阵不变 | F-01 |
| WebGPU 3D 透视/正交 NDC z ∈ `[0,1]` | F-02 |
| 2D→3D→2D `setCamera` 后深度清除与状态一致 | F-03 |
| WebGL1 上 `beginMesh` 返回 `null` / 不崩溃 | F-04 |
| 无纹理 sealed run 在 WebGL2 上为白色而非黑色 | F-05 |
| `instancing: true` 时普通 batch 仍绘制 | F-06 |
| 无 overlay 时 `layer: 1` 不跨帧累积 | F-07 |
| 混合 packed/非 packed 组颜色正确 | F-08 |
| 透明材质 alpha 符合 source-over | F-09 |
| 复用顶点数组的材质每帧更新 | F-10 |
| 0 尺寸 canvas / `zoom: 0` 不产生 NaN | F-18 |
| 移除父节点后子节点不再 `markDirty` | F-20 |
| `destroy()` 后所有 buffer/texture 被删除 | F-21/F-22 |

---

*本审查仅基于当前源码静态阅读与行号核对；未运行构建或修改 `packages/gfx`。*
