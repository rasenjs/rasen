# gfx 标准合规审查：相机 / 颜色 / 混合 / 深度 / 色调映射

> 审查范围：`@rasenjs/gfx` 的相机与投影、颜色解析、混合、深度状态、色调映射与 sRGB 输出。
> 审查原则：以行业标准（OpenGL / WebGL / WebGPU 规范、GLSL ES、WGSL、标准混合方程、sRGB 传输函数、ACES 色调映射、线性光渲染）为基准，gfx 是其中一种实现。
> 审查日期：2026-12-17

---

## 1. 范围

本次审查覆盖以下文件与模块：

| 文件 | 审查内容 |
| --- | --- |
| `packages/gfx/src/camera.ts` | `CameraConfig`、`cameraType`、`isLookAtCamera`、`computeCameraMatrix`（2D / 3D、透视 / 正交） |
| `packages/math/src/mat4x4.ts`（被 camera.ts 调用） | `perspective`、`ortho`、`lookAt` 的矩阵约定 |
| `packages/gfx/src/utils.ts` | `parseColor`、`srgbToLinear`、`srgbToLinearChannel` |
| `packages/gfx/src/renderer/gl/index.ts` | `setCamera`、深度状态（`depthCount` / `activateDepth` / `clearBuffers`）、混合切换（`drawGroup` / `drawSealedRun` / `applyMaterialBlend`）、`colorSpace` / `toneMapping`、`alphaCutoff`、本地 `parseColor` |
| `packages/gfx/src/renderer/gl/shader.ts` | 默认片元着色器的 ACES、sRGB、`1/1.15` gamma、`u_alphaCutoff`、`u_skipTonemap` |
| `packages/gfx/src/renderer/gpu/index.ts` | WebGPU 后端的相机矩阵、深度附件、混合管线、`colorSpace` / `toneMapping`、`alphaCutoff`、本地 `parseColor` |
| `packages/gfx/src/renderer/gpu/shaders.ts` | WGSL 顶点/片元着色器的投影、`discard`、ACES、sRGB、`1/1.15` gamma |
| `packages/gfx/src/renderer/base.ts` | `BlendMode`、`MaterialOptions`、`BatchItem`、`mergedGroupKey` |
| `packages/gfx/src/renderer/gl/post.ts` | 后处理场景目标（`rgba16f`）与输出职责 |

未覆盖：纹理采样与纹理坐标原点（属于纹理章节）、PBR 光照模型、阴影算法细节、后处理管线内部实现。

---

## 2. 结论摘要

| ID | 严重级别 | 问题 | 标准依据 | gfx 现状 | 建议 |
| --- | --- | --- | --- | --- | --- |
| CAM-01 | **P0** | WebGPU 后端直接使用 OpenGL 约定的投影矩阵，未把 NDC z 从 `[-1, 1]` 适配到 `[0, 1]` | WebGPU 规范：NDC z ∈ `[0, 1]`；OpenGL / WebGL：NDC z ∈ `[-1, 1]` | `computeCameraMatrix` 使用 `Mat4x4f.perspective/ortho`（OpenGL 约定），WebGPU 后端原样上传，WGSL 直接 `u.projection * viewPos` | 在 WebGPU 后端对投影矩阵做 z 重映射（矩阵或 WGSL），并同步阴影光矩阵；补 near/far 映射测试 |
| CAM-02 | **P1** | GL `setCamera` 直接 `gl.enable/disable(DEPTH_TEST)`，绕过 `depthCount` 与 `activateDepth()` | 深度测试状态应与深度缓冲清理、`depthFunc`、后处理恢复保持一致 | `setCamera` 不更新 `depthCount`，不设置 `LEQUAL`，不清理深度缓冲 | 用统一的相机深度状态 helper 走 `enableDepth/disableDepth` 或独立计数；补相机切换测试 |
| CAM-03 | P2 | 相机配置缺少退化输入校验（`zoom<=0`、`near<=0`、`near>=far`、`fov` 越界、`up` 与视线平行、`eye==target`、画布高度 0） | 标准投影/`lookAt` 要求非退化参数 | 直接除法和叉积，可能产生 `NaN` / `Infinity` | 增加校验与明确错误/回退；`lookAt` 处理平行 `up` |
| CAM-04 | P2 | `activateDepth` 注释称 lookAt 视图矩阵会翻转绕序，数学上不成立；3D 批量几何未启用背面剔除 | 右手 `lookAt` 是正交旋转（det = +1），不翻转绕序 | 注释误导；`gl.disable(CULL_FACE)` 全局关闭 | 修正注释；若几何为 CCW，可考虑对 3D 启用背面剔除；若为 CW，明确记录绕序约定 |
| COL-01 | **P1** | `parseColor` 对 `#rgb` / `#rgba` 产生 `NaN`；不裁剪通道/alpha；缓存未命中返回缓存对象本身；GL/GPU 各自复制了一份解析器且回退值不一致 | CSS Color 规范（3/4/6/8 位 hex、`rgb()`/`rgba()`、通道 0..255、alpha 0..1） | `#fff` → `b = NaN`；`RGB(...)`、空格语法、百分比、命名色不支持；未知颜色 utils 返回白色，GL/GPU 返回透明黑 | 统一到单一解析器；支持 3/4 位 hex 与常见 CSS 语法；裁剪通道；未命中返回拷贝；统一非法值策略并加测试 |
| BLEND-01 | **P1** | GL 材质混合路径与标准/批量路径不一致：screen 源因子用了 `SRC_ALPHA` 而非 `ONE`；用 `blendFunc` 而非 `blendFuncSeparate`；材质不支持预乘 alpha；WebGPU 材质 alpha 因子固定 | 标准 screen：`src + dst·(1−src)`；source-over 直通 alpha：RGB `SRC_ALPHA/ONE_MINUS_SRC_ALPHA`，alpha `ONE/ONE_MINUS_SRC_ALPHA` | `applyMaterialBlend` screen 为 `SRC_ALPHA, ONE_MINUS_SRC_COLOR`；批量路径 screen 为 `ONE, ONE_MINUS_SRC_COLOR`；GPU `blendState` alpha 恒为 `one/one-minus-src-alpha` | 抽出共享混合因子表；GL 材质改用 `blendFuncSeparate`；GPU 材质按模式设置 alpha 因子；`MaterialOptions` 增加 `premultiplied` |
| DEPTH-01 | P2 | WebGPU 后端不支持逐 draw 的 `alphaCutoff`，始终为 0 | Alpha cutoff 需要 `discard` 且不写深度 | `writeFrameUniforms` 从不写 `alphaCutoff`；管线 key 不含 cutoff；注释已承认 | 把 cutoff 纳入管线 key 与逐 draw uniform 变体（类似 `speckleBuffers`），或改为 bind group |
| COLOR-01 | **P1** | 后处理启用时，批量着色器仍执行 ACES + gamma/sRGB，写入线性 HDR 场景目标 | 后处理场景目标为线性 HDR，输出传输应由后处理管线统一负责 | `u_srgbOut` / `u_useTonemap` 仅在初始化设置一次；材质路径会禁用，批量路径不会 | 在 `beginFrame` / `drawGroup` 按 `!post && !linearOutputOverride` 更新批量 uniform；补后处理 + 批量几何测试 |
| COLOR-02 | **P1/P2** | ACES 在 `clamp(color, 0, 1)` 之后应用，实际是 LDR 曲线而非 HDR 色调映射 | ACES 面向场景线性 HDR 值（可 >1），应在裁剪前压缩高光 | 先 clamp 再 ACES；注释却称“HDR-ish values (up to ~1.4)” | 先 ACES 后 clamp；启用色调映射时使用 RGBA16F HDR 目标；或明确文档化为 LDR filmic 曲线 |
| COLOR-03 | P2 | 材质内置 `u_srgbOut` 用 `uniform1f` 设置，但默认着色器声明为 `bool` | GLSL ES：bool uniform 应使用 `uniform1i`（或按声明类型选择） | 默认 shader `uniform bool u_srgbOut`；材质路径无条件 `gl.uniform1f`；`u_useShadow` 已按类型区分 | 复用 `uniformTypes` 判断，bool 用 `uniform1i`；同时检查 `u_useFog` / `u_fogPost` |
| COLOR-04 | P2 | `colorSpace: 'linear'` 命名误导：默认输出是 ACES + `1/1.15` gamma，不是线性输出；默认输入按 sRGB-ish 处理，光照/混合不在线性光空间 | 线性光渲染 + 标准 sRGB 分段传输函数 | 默认 `'linear'` 做 `pow(color, 1/1.15)`；`'srgb'` 才使用标准分段曲线并要求宿主传线性色 | 重命名默认模式（如 `'legacy'` / `'gamma1.15'`），下一主版本默认标准 sRGB；文档明确线性光要求；考虑自动 sRGB→linear |

---

## 3. 详细发现

### CAM-01（P0）WebGPU 后端未适配 NDC z 范围

**现象**

`computeCameraMatrix()` 使用 `Mat4x4f.perspective()` / `Mat4x4f.ortho()` 生成投影矩阵，这两个函数采用 OpenGL / WebGL 约定：视图空间 `-near` 映射到 NDC z = `-1`，`-far` 映射到 `+1`。WebGPU 后端的 `applyCameraProjection()` 直接调用同一个 `computeCameraMatrix()`，WGSL 顶点着色器直接输出 `u.projection * viewPos`，没有任何 z 重映射。

**标准**

- OpenGL / WebGL：裁剪空间 z ∈ `[-w, w]`，NDC z ∈ `[-1, 1]`。
- WebGPU：裁剪空间 z ∈ `[0, w]`，NDC z ∈ `[0, 1]`（与 D3D / Metal 一致）。
- 因此 WebGPU 的投影矩阵必须把 near 映射到 0、far 映射到 1；深度清除值 1.0 对应 far。

**影响**

- **3D 正交相机**：OpenGL 正交矩阵把深度线性映射到 `[-1, 1]`，WebGPU 只保留 `[0, 1]`，导致 near 到中点之间的几何全部被裁剪（例如 `near=0.1, far=1000` 时，距离 < ~500 的物体全部消失）。
- **3D 透视相机**：near 到 `2fn/(f+n)` 之间的近处几何被裁剪；深度精度损失一半（只使用 `[0, 1]` 中的后半段）。
- **2D 相机**：`z=0` 恰好映射到 NDC z = 0（WebGPU 合法边界），所以 2D 平面“碰巧”能显示；但 gfx 约定正 Z 向屏幕内（`camera.ts:46-47`），任何 `z > 0` 的 2D 元素在 WebGPU 上会被裁剪。
- **阴影**：如果宿主用 OpenGL 正交矩阵构造 `lightMatrix`，WebGPU 阴影深度同样落在 `[-1, 1]`，与 `fragment.z` 的 `[0, 1]` 比较会出错。

**证据**

`packages/gfx/src/camera.ts:141-145`（2D ortho）、`:162`（perspective）、`:170-174` / `:181`（3D ortho）：

```ts
const projection = Mat4x4f.ortho(
  x - halfW, x + halfW,
  y - halfH, y + halfH,
  -1000, 1000
)
```

`packages/math/src/mat4x4.ts:253-263`（OpenGL 透视矩阵，near → -1，far → +1）：

```ts
static perspective(fov: number, aspect: number, near: number, far: number): Mat4x4f {
  const f = 1.0 / Math.tan(fov / 2)
  const nf = 1 / (near - far)
  return new Mat4x4f([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ])
}
```

`packages/gfx/src/renderer/gpu/index.ts:582-585`：

```ts
private applyCameraProjection() {
  const { projection, view } = computeCameraMatrix(this.camera, this.width, this.height)
  this.setProjectionMatrix(projection)
  this.setViewMatrix(view)
}
```

`packages/gfx/src/renderer/gpu/shaders.ts:193-194`：

```wgsl
let viewPos = u.view * vec4<f32>(input.position, 1.0);
out.position = u.projection * viewPos;
```

`packages/gfx/src/renderer/gpu/index.ts:926-931`（深度清除值 1.0，符合 WebGPU 约定，但投影未配合）：

```ts
depthStencilAttachment: {
  view: this.depthView(),
  depthClearValue: 1,
  depthLoadOp: first ? 'clear' : 'load',
  depthStoreOp: 'store',
},
```

**整改建议**

1. 在 `@rasenjs/math` 增加 WebGPU 约定的投影构造函数（如 `perspectiveWebGPU` / `orthoWebGPU`），或在 `computeCameraMatrix` 增加 `ndcZ: 'gl' | 'webgpu'` 参数。
2. 最小改动：在 WebGPU 后端对投影矩阵左乘 z 重映射矩阵（列主序）：

   ```text
   [1, 0, 0, 0]
   [0, 1, 0, 0]
   [0, 0, 0.5, 0.5]
   [0, 0, 0, 1]
   ```

   即 `z' = 0.5 * z + 0.5 * w`，把 `[-w, w]` 映射到 `[0, w]`。
3. 或在 WGSL 顶点着色器中做同样重映射：

   ```wgsl
   let clip = u.projection * viewPos;
   out.position = vec4<f32>(clip.x, clip.y, 0.5 * (clip.z + clip.w), clip.w);
   ```

4. 阴影光矩阵若由宿主以 OpenGL 约定构造，也需在 WebGPU 后端做同样适配（或在 `enableShadows` 中转换）。
5. 增加单元测试：对 `near` / `far` / 中点分别断言 WebGPU NDC z 为 `0` / `1` / `0.5`；对 2D `z=0` 与 `z>0` 断言不被裁剪。

**工作量**：M（1–2 天，含测试与阴影矩阵适配）。

---

### CAM-02（P1）GL `setCamera` 绕过深度引用计数与 `activateDepth()`

**现象**

`WebGLRenderer.setCamera()` 在切换相机时直接调用 `gl.enable(gl.DEPTH_TEST)` / `gl.disable(gl.DEPTH_TEST)`，没有更新 `depthCount`，也没有调用 `activateDepth()`（后者负责设置 `depthFunc(LEQUAL)` 和 `disable(CULL_FACE)`）。构造函数则明确通过 `depthCount++` + `activateDepth()` 处理初始 3D 相机，并在注释中警告过“绕过计数会导致深度缓冲不清理、画面拖影”。

**标准**

深度测试状态、深度缓冲清理、`depthFunc`、后处理后的状态恢复必须一致。OpenGL 默认 `depthFunc` 是 `LESS`；gfx 批量路径约定使用 `LEQUAL`（`gl/index.ts:949-953`）。

**影响**

- **2D → 3D 切换**（通过响应式 `camera` prop 触发 `setCamera`）：`gl.enable(DEPTH_TEST)` 生效，但 `depthCount` 仍为 0 → `clearBuffers()` 只清颜色不清深度（`gl/index.ts:1249-1253`）→ 上一帧深度残留，新几何被错误拒绝，出现拖影/闪烁。
- **3D → 2D 切换**：`gl.disable(DEPTH_TEST)` 生效，但 `depthCount` 仍为 1 → `getDepthEnabled()` 返回错误；`clearBuffers()` 仍清深度；后处理 `endFrame()` 的 `finally` 会重新 `enable(DEPTH_TEST)`（`gl/index.ts:1216`），2D 场景意外开启深度测试。
- **`depthFunc` 不一致**：初始 2D 相机时 `depthFunc` 为默认 `LESS`；之后 `setCamera(3D)` 只 enable 不设置 `LEQUAL`，共面几何可能被错误拒绝。
- **引用计数失配**：`enableDepth()` / `disableDepth()` 与相机状态互相覆盖，`depthCount` 不再可信。

**证据**

`packages/gfx/src/renderer/gl/index.ts:1936-1951`：

```ts
setCamera(config: CameraConfig) {
  this.lastCamera = config
  this.camera = config
  const w = this.logicalWidth ?? this.gl.canvas.width
  const h = this.logicalHeight ?? this.gl.canvas.height
  const { projection, view } = computeCameraMatrix(config, w, h)
  this.setProjectionMatrix(projection)
  this.setViewMatrix(view)
  // Depth test for 3D (lookAt) cameras
  if (isLookAtCamera(config)) {
    this.gl.enable(this.gl.DEPTH_TEST)
  } else {
    this.gl.disable(this.gl.DEPTH_TEST)
  }
  this.requestRedraw()
}
```

`packages/gfx/src/renderer/gl/index.ts:469-477`（构造函数已正确计数，并注释了绕过计数的后果）：

```ts
// Enable depth testing for 3D (lookAt) cameras — through the same
// accounting as enableDepth(), because clearBuffers() reads depthCount to
// decide whether to clear the depth buffer. Enabling the GL state behind
// its back left the depth buffer uncleared: stale depths then reject each
// new frame's geometry and the scene smears as the camera turns.
if (isLookAtCamera(options.camera)) {
  this.depthCount++
  this.activateDepth()
}
```

`packages/gfx/src/renderer/gl/index.ts:1249-1253`：

```ts
if (this.depthCount > 0 || this.materialDepthCount > 0) {
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
} else {
  gl.clear(gl.COLOR_BUFFER_BIT)
}
```

**整改建议**

1. 增加 `private cameraDepthActive = false`，在 `setCamera` 中：
   - 需要深度且 `!cameraDepthActive`：`cameraDepthActive = true; this.enableDepth()`（或 `depthCount++` + `activateDepth()`）。
   - 不需要深度且 `cameraDepthActive`：`cameraDepthActive = false; this.disableDepth()`。
2. 构造函数复用同一 helper，避免两套逻辑。
3. 确保 `activateDepth()` 设置 `depthFunc(LEQUAL)` 与 `depthMask(true)`。
4. 增加测试：2D→3D、3D→2D、3D→3D、后处理开启时的深度状态与 `clearBuffers` 行为。

**工作量**：S（0.5 天）。

---

### CAM-03（P2）相机配置缺少退化输入校验

**现象**

`computeCameraMatrix()` 直接进行除法与叉积，没有校验：

- `zoom <= 0` → `halfW = canvasWidth / (2 * zoom)` 为 `Infinity` / 负值。
- `canvasHeight === 0` → `aspect = canvasWidth / canvasHeight` 为 `Infinity`。
- `near <= 0`、`near >= far`、`fov <= 0` 或 `fov >= π` → 非法投影矩阵。
- `eye === target` 且使用 3D 正交推断边界 → `dist = 0` → `halfH = 0` → `ortho` 除零。
- `up` 与视线方向平行 → `lookAt` 中 `up.cross(zAxis)` 为零向量，`normalize` 产生 `NaN`。

**标准**

标准投影与 `lookAt` 实现通常要求 `zoom > 0`、`0 < near < far`、`0 < fov < π`、`up` 不与视线平行；退化输入应给出明确错误或安全回退。

**影响**

矩阵出现 `NaN` / `Infinity`，整个画布空白或渲染异常，且难以定位。

**证据**

`packages/gfx/src/camera.ts:137-145`、`:155-162`、`:178-181`：

```ts
const halfW = canvasWidth / (2 * zoom)
const halfH = canvasHeight / (2 * zoom)
...
const near = c.near ?? 0.1
const far = c.far ?? 1000
const aspect = canvasWidth / canvasHeight
...
const dist = eye.subtract(target).length()
const halfH = dist / (2 * zoom)
```

`packages/math/src/mat4x4.ts:297-300`：

```ts
static lookAt(eye: Vec3f, target: Vec3f, up: Vec3f): Mat4x4f {
  const zAxis = eye.subtract(target).normalize()
  const xAxis = up.cross(zAxis).normalize()
  const yAxis = zAxis.cross(xAxis)
```

**整改建议**

- 在 `computeCameraMatrix` 入口校验并抛出带字段名的错误（开发模式），或 clamp 到安全值（生产模式）。
- `lookAt` 在 `|up × zAxis| < ε` 时选择备用 up（如 `(0, 0, 1)` 或 `(1, 0, 0)`）。
- 画布尺寸为 0 时返回单位矩阵或跳过更新。
- 增加对应单元测试。

**工作量**：S（0.5 天）。

---

### CAM-04（P2）`activateDepth` 的绕序注释不准确；3D 批量几何未启用背面剔除

**现象**

`activateDepth()` 的注释称“lookAt 视图矩阵会镜像绕序，所以经典 CCW 正面约定会翻转，可见面会被剔除”，因此全局 `gl.disable(gl.CULL_FACE)`。但右手 `lookAt` 是正交旋转（行列式 +1），不会镜像绕序；标准 OpenGL 的 `lookAt` + 透视投影 + CCW 几何配合 `GL_CULL_FACE` 是正常工作的。gfx 的 `box` 几何也明确按“从外部看 CCW”生成（`components/3d/primitives/box.ts:43`）。

**标准**

右手视图空间、CCW 正面、`GL_CULL_FACE` + `GL_BACK` 是 OpenGL 默认约定；视图矩阵不改变绕序。

**影响**

- 注释误导后续维护者。
- 3D 批量几何没有背面剔除，可能多绘制约一倍的背面三角形（性能损失），且透明/双面材质行为依赖深度测试而非剔除。

**证据**

`packages/gfx/src/renderer/gl/index.ts:566-576`：

```ts
/**
 * Back-face culling is intentionally NOT enabled: the lookAt view matrix
 * mirrors winding order, so the classic CCW-front convention flips and
 * visible faces get culled. Depth testing alone is correct for the scenes
 * this renderer targets.
 */
private activateDepth(): void {
  const gl = this.gl
  gl.enable(gl.DEPTH_TEST)
  gl.depthFunc(gl.LEQUAL)
  gl.disable(gl.CULL_FACE)
}
```

`packages/gfx/src/components/3d/primitives/box.ts:43`：

```ts
/** 4 corners (CCW seen from outside) as [x, y, z] triples. */
```

**整改建议**

- 修正注释：说明关闭剔除的真实原因（例如部分 2D/自定义几何绕序不统一，或历史兼容）。
- 若确认 3D 几何统一为 CCW，可对 3D 批量路径启用 `CULL_FACE`（材质路径已支持 `cull: 'back'`），并补测试。
- 若保留关闭，至少在文档中说明“gfx 不保证背面剔除，双面渲染由深度测试处理”。

**工作量**：S（0.25–0.5 天）。

---

### COL-01（P1）`parseColor` 的短 hex、裁剪、缓存与重复实现问题

**现象**

1. **短 hex 产生 `NaN`**：`#fff` 进入 `#` 分支后，`hex = 'fff'`，`r = parseInt('ff',16)/255 = 1`，`g = parseInt('f',16)/255 ≈ 0.0588`，`b = parseInt('',16)/255 = NaN`。`#rgba` 同样失败。
2. **语法覆盖不足**：只支持 `#rrggbb` / `#rrggbbaa` 和逗号分隔的整数 `rgb()` / `rgba()`；不支持 `RGB(...)`（大小写敏感）、`rgb(255 0 0 / 50%)`、百分比通道、`hsl()`、命名色、`transparent`。
3. **不裁剪**：`rgba(300, -10, 0, 2)` 得到 `r=1.176, g=-0.039, a=2`，超出 0..1。
4. **缓存未命中返回缓存对象本身**：`colorCache.set(colorStr, color)` 后直接 `return color`；调用方修改返回值会污染缓存。命中路径才返回拷贝。
5. **重复实现与不一致回退**：`utils.ts` 的 `parseColor` 对未知字符串返回不透明白色；`gl/index.ts` 与 `gpu/index.ts` 各自复制了一份 `parseColor`，对未知字符串返回透明黑 `[0,0,0,0]`，且同样不支持短 hex。

**标准**

CSS Color 规范：`#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa`、`rgb()` / `rgba()`（含现代空格/斜杠语法与百分比）、通道值应裁剪到合法范围；解析器应对非法输入有一致策略。

**影响**

- 常见写法 `#fff`、`#000` 直接产生 `NaN`，渲染为黑色/异常。
- 非法通道值可能污染混合与色调映射。
- 缓存对象被外部修改后，后续同色解析结果错误。
- `clearColor` / `fog.color` 在 GL 与 WebGPU 上对非法值的回退不同（透明黑 vs 白），跨后端不一致。

**证据**

`packages/gfx/src/utils.ts:87-93`：

```ts
if (colorStr.startsWith('#')) {
  const hex = colorStr.slice(1)
  const r = parseInt(hex.slice(0, 2), 16) / 255
  const g = parseInt(hex.slice(2, 4), 16) / 255
  const b = parseInt(hex.slice(4, 6), 16) / 255
  const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1
  color = { r, g, b, a }
}
```

`packages/gfx/src/utils.ts:122-127`：

```ts
if (colorCache.size < 100) {
  colorCache.set(colorStr, color)
}
return color
```

`packages/gfx/src/renderer/gl/index.ts:2061-2074` 与 `packages/gfx/src/renderer/gpu/index.ts:100-113` 各自定义了本地 `parseColor`，未知值返回 `[0, 0, 0, 0]`。

**整改建议**

1. 只保留 `utils.ts` 的 `parseColor`，GL / GPU 后端改为导入它（或统一到独立 `color.ts`）。
2. 支持 3/4/6/8 位 hex；对 `rgb()` / `rgba()` 支持整数、浮点、百分比与空格/斜杠语法（至少覆盖常见 CSS Color 4 写法）。
3. 所有通道与 alpha 裁剪到 `[0, 1]`；`parseInt` 失败时视为非法。
4. 缓存未命中时也返回拷贝（或缓存 `Object.freeze` 的对象）。
5. 统一非法值策略：建议返回透明黑并 `console.warn`（开发模式），或提供 `parseColorStrict`。
6. 增加测试：`#fff`、`#ffff`、`#4cc9f0`、`#4cc9f080`、`rgb(255, 0, 0)`、`rgba(255, 0, 0, 0.5)`、`rgb(100% 0% 0% / 50%)`、非法字符串、越界值、缓存可变性。

**工作量**：M（1 天）。

---

### BLEND-01（P1）GL 材质混合路径与标准/批量路径不一致

**现象**

1. **screen 源因子错误**：GL 材质路径 `applyMaterialBlend('screen')` 使用 `gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_COLOR)`，而标准 screen 与批量路径使用 `ONE, ONE_MINUS_SRC_COLOR`。前者计算的是 `src·alpha + dst·(1−src)`，不是标准 screen `src + dst·(1−src)`。
2. **未使用 `blendFuncSeparate`**：GL 材质路径用 `gl.blendFunc`，RGB 与 alpha 共用因子；批量路径用 `blendFuncSeparate`，normal 的 alpha 因子为 `ONE / ONE_MINUS_SRC_ALPHA`，避免 `As²`。
3. **材质不支持预乘 alpha**：`MaterialOptions` 没有 `premultiplied` 字段，GL 材质路径也没有 `srcRgb = pma ? ONE : SRC_ALPHA` 的切换。
4. **WebGPU 材质 alpha 因子固定**：`blendState()` 对 additive / multiply / screen 的 alpha 始终使用 `one / one-minus-src-alpha`，而 WebGPU 批量路径 `BLEND` 表按模式使用不同 alpha 因子（与 GL 批量路径一致）。

**标准**

- 标准混合方程：`C_out = C_src · F_src + C_dst · F_dst`。
- source-over（直通 alpha）：RGB `SRC_ALPHA, ONE_MINUS_SRC_ALPHA`；alpha `ONE, ONE_MINUS_SRC_ALPHA`。
- additive：`SRC_ALPHA, ONE`（预乘 alpha 时 `ONE, ONE`）。
- multiply：`DST_COLOR, ONE_MINUS_SRC_ALPHA`。
- screen：`ONE, ONE_MINUS_SRC_COLOR`（WebGPU 写作 `one, one-minus-src`）。
- 预乘 alpha 时，源 RGB 因子从 `SRC_ALPHA` 换成 `ONE`。

**影响**

- 使用 `material({ blend: 'screen' })` 的物体在 GL 上比批量 `screen` 和 WebGPU 材质更暗/更不透明，跨后端不一致。
- 透明材质的 alpha 通道在 GL 材质、GL 批量、WebGPU 材质、WebGPU 批量四条路径上可能得到不同结果。
- 预乘 alpha 纹理无法用于材质路径。

**证据**

`packages/gfx/src/renderer/gl/index.ts:1149-1164`：

```ts
private applyMaterialBlend(blend: BlendMode): void {
  const gl = this.gl
  switch (blend) {
    case 'additive':
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
      break
    case 'multiply':
      gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA)
      break
    case 'screen':
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_COLOR)
      break
    default:
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  }
}
```

`packages/gfx/src/renderer/gl/index.ts:1512-1524`（批量路径，screen 为 `ONE`）：

```ts
switch (blendMode) {
  case 'additive':
    blend(srcRgb, gl.ONE, gl.ONE, gl.ONE)
    break
  case 'multiply':
    blend(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    break
  case 'screen':
    blend(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_COLOR)
    break
  default:
    blend(srcRgb, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
}
```

`packages/gfx/src/renderer/gpu/index.ts:291-305`（材质 `blendState`，alpha 固定）：

```ts
function blendState(mode: BlendMode): GPUBlendState {
  const factors: Record<BlendMode, [GPUBlendFactor, GPUBlendFactor]> = {
    normal: ['src-alpha', 'one-minus-src-alpha'],
    additive: ['src-alpha', 'one'],
    multiply: ['dst', 'one-minus-src-alpha'],
    screen: ['one', 'one-minus-src'],
  }
  const [src, dst] = factors[mode]
  return {
    color: { operation: 'add', srcFactor: src, dstFactor: dst },
    alpha: { operation: 'add', srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  }
}
```

`packages/gfx/src/renderer/gpu/index.ts:91-98`（批量 `BLEND` 表，alpha 按模式）：

```ts
const BLEND: Record<BlendMode, { src: GPUBlendFactor; dst: GPUBlendFactor; srcA: GPUBlendFactor; dstA: GPUBlendFactor }> = {
  normal: { src: 'src-alpha', dst: 'one-minus-src-alpha', srcA: 'one', dstA: 'one-minus-src-alpha' },
  additive: { src: 'src-alpha', dst: 'one', srcA: 'one', dstA: 'one' },
  multiply: { src: 'dst', dst: 'one-minus-src-alpha', srcA: 'one', dstA: 'one-minus-src-alpha' },
  screen: { src: 'one', dst: 'one-minus-src', srcA: 'one', dstA: 'one-minus-src' },
}
```

`packages/gfx/src/renderer/base.ts:83-115`（`MaterialOptions` 无 `premultiplied`）。

**整改建议**

1. 抽出共享的混合因子表（例如 `blendFactors(mode, premultiplied)`），GL 批量、GL 材质、GPU 批量、GPU 材质共用。
2. GL 材质路径改用 `gl.blendFuncSeparate(srcRgb, dstRgb, srcA, dstA)`，screen 使用 `ONE, ONE_MINUS_SRC_COLOR`。
3. GPU 材质 `blendState` 按模式设置 alpha 因子，与 `BLEND` 表一致。
4. `MaterialOptions` 增加 `premultiplied?: boolean`，并纳入管线/状态缓存 key。
5. 增加跨后端像素对比测试：四种模式 × 直通/预乘 alpha × 批量/材质。

**工作量**：M（1 天）。

---

### DEPTH-01（P2）WebGPU 后端不支持逐 draw 的 `alphaCutoff`

**现象**

WebGPU 的 `FRAME_LAYOUT` 包含 `alphaCutoff`，WGSL 片元着色器也实现了 `if (u.alphaCutoff > 0.0 && alpha < u.alphaCutoff) { discard; }`，但 `writeFrameUniforms()` 从不写入该字段（保持 0），管线 key 也不包含 cutoff。`gpu/shaders.ts` 的注释已明确说明：“The WebGPU backend's uniforms are frame-level, so it writes 0 and does not support a per-draw cutoff yet — a caller asking for one there gets blending, not cutout.”

**标准**

Alpha cutoff 用于“要么完全透明、要么完全不透明”的几何（像素画、树叶）：低于阈值的片元应 `discard`，不写颜色也不写深度；高于阈值的片元应写深度。混合无法同时满足这两点。

**影响**

在 WebGPU 后端，设置 `alphaCutoff` 的精灵/植被会退化为普通混合：透明区域仍写深度，可能遮挡后方物体；与 GL 后端画面不一致。

**证据**

`packages/gfx/src/renderer/gpu/shaders.ts:139-142`：

```wgsl
// Alpha below this is discarded instead of blended; 0 disables the test.
// NOTE: The WebGL backend sets this per draw. The WebGPU backend's uniforms
// are frame-level, so it writes 0 and does not support a per-draw cutoff yet
// — a caller asking for one there gets blending, not cutout.
alphaCutoff: f32,
```

`packages/gfx/src/renderer/gpu/index.ts:1740-1767`（`writeFrameUniforms` 未写 `alphaCutoff`）；`packages/gfx/src/renderer/gpu/index.ts:837`（管线 key 不含 cutoff）。

**整改建议**

- 将 `alphaCutoff` 纳入管线 key（或使用逐 draw uniform buffer 变体，类似 `speckleBuffers`），在 `drawGroup` 中写入 `items[0]?.alphaCutoff ?? 0`。
- 或把 cutoff 放入逐 draw bind group / dynamic offset。
- 增加 WebGPU 与 GL 的 cutout 像素对比测试。

**工作量**：M（1 天）。

---

### COLOR-01（P1）后处理启用时批量着色器仍执行 ACES + gamma/sRGB

**现象**

后处理启用时，场景渲染到 `rgba16f` 线性 HDR 目标（`post.ts:430-434`），输出传输应由后处理管线负责。材质路径在 `gl/index.ts:1045-1048` 正确地根据 `!this.post && !this.linearOutputOverride` 关闭 `u_srgbOut`；但批量路径的 `u_srgbOut` 与 `u_useTonemap` 只在初始化时设置一次（`gl/index.ts:447-450`），之后不再更新。`uploadFrameUniforms()` 只上传 view/projection（`gl/index.ts:1728-1740`）。

**标准**

线性 HDR 渲染管线：场景着色器输出线性 HDR 颜色到浮点目标，色调映射与 sRGB 输出传输在后处理/最终输出阶段统一执行一次。

**影响**

- 开启后处理且 `colorSpace: 'srgb'` 时，批量几何先做一次 sRGB 编码写入线性 HDR 目标，后处理再做一次输出传输 → 双重 gamma，画面发白。
- 默认 `colorSpace: 'linear'` 时，批量几何先做 ACES + `1/1.15` gamma，后处理若再做 ACES/sRGB 会重复处理。
- 同一场景中批量几何与材质几何颜色不一致。

**证据**

`packages/gfx/src/renderer/gl/index.ts:447-450`：

```ts
this.srgbOutValue = options.colorSpace === 'srgb'
if (this.srgbOutLoc) gl.uniform1i(this.srgbOutLoc, this.srgbOutValue ? 1 : 0)
this.useTonemapValue = options.toneMapping !== 'none'
if (this.useTonemapLoc) gl.uniform1i(this.useTonemapLoc, this.useTonemapValue ? 1 : 0)
```

`packages/gfx/src/renderer/gl/index.ts:1045-1048`（材质路径已处理）：

```ts
const srgbOutLoc = record.uniforms.get('u_srgbOut')
// With a post pipeline the scene target is linear HDR; the pipeline owns
// the output transfer, so materials must not gamma-encode themselves.
if (srgbOutLoc) gl.uniform1f(srgbOutLoc, this.srgbOutValue && !this.post && !this.linearOutputOverride ? 1 : 0)
```

`packages/gfx/src/renderer/gl/post.ts:430-434`：

```ts
this.sceneColor = new PostTargetImpl(
  gl2,
  { width: Math.max(1, gl.canvas.width), height: Math.max(1, gl.canvas.height), format: 'rgba16f', filter: 'linear', depth: true },
  floatOk,
)
```

**整改建议**

- 在 `beginFrame()` 或 `drawGroup()` 中按帧设置批量 `u_srgbOut` 与 `u_useTonemap`：
  - `u_srgbOut = srgbOutValue && !post && !linearOutputOverride`
  - `u_useTonemap = useTonemapValue && !post && !linearOutputOverride`
- 或在着色器中增加 `u_linearOutput` 统一控制。
- 增加测试：后处理开启时批量几何写入场景目标的颜色应为线性、未做输出传输。

**工作量**：S–M（0.5–1 天）。

---

### COLOR-02（P1/P2）ACES 在 clamp 之后应用，实际是 LDR 曲线

**现象**

默认片元着色器先 `color = clamp(color, 0.0, 1.0)`，再应用 ACES 近似公式。注释称“Applied to HDR-ish values (up to ~1.4)”，但 clamp 已经把 >1 的值截断为 1，ACES 实际只作用于 `[0, 1]` 的 LDR 输入。

**标准**

ACES 色调映射面向场景线性 HDR 值（可远大于 1），用于在高光区平滑压缩并保持饱和度；应在 clamp 之前应用，最终输出前再 clamp 到 `[0, 1]`。常见实现使用 Narkowicz 2015 近似：

```text
f(x) = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)
```

**影响**

- 高光在进入 ACES 前已被截断，无法获得 filmic 高光滚降，亮部直接变白。
- 与标准 HDR 管线（three.js / Godot 的 ACES）结果不一致。
- 默认 `colorSpace: 'linear'` 下输入还是 sRGB-ish 值，ACES 在非线性空间执行，进一步偏离标准。

**证据**

`packages/gfx/src/renderer/gl/shader.ts:311-315`（ES 1.00）与 `:519-523`（ES 3.00）：

```glsl
if (!u_skipTonemap) {
  color = clamp(color, 0.0, 1.0);
  if (u_useTonemap) {
    color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  }
```

`packages/gfx/src/renderer/gpu/shaders.ts:301-308` 同样先 clamp 再 ACES。

**整改建议**

- 调整顺序：先 ACES（对未裁剪的线性 HDR 值），再 clamp 到 `[0, 1]`，最后做输出传输。
- 启用色调映射时使用 `rgba16f` 场景目标（后处理路径已具备），直出路径可考虑离屏 HDR 或至少保留 >1 的中间值。
- 若为了兼容现有画面必须保留 LDR 行为，应在文档中明确“这是 LDR filmic 曲线，不是标准 HDR ACES”，并考虑提供 `toneMapping: 'aces-hdr'` 选项。
- 增加测试：输入 1.5 / 2.0 时 ACES 输出应小于 1 且不等于直接 clamp 到 1 的结果。

**工作量**：M（1 天，含 HDR 目标与测试）；仅文档化 S。

---

### COLOR-03（P2）材质内置 `u_srgbOut` 用 `uniform1f` 设置 bool uniform

**现象**

默认着色器声明 `uniform bool u_srgbOut;`（ES 1.00 与 ES 3.00 都是 bool），但材质路径在 `gl/index.ts:1048` 无条件使用 `gl.uniform1f(srgbOutLoc, ...)`。同一文件对 `u_useShadow` 已经按 `record.uniformTypes` 区分 `uniform1f` / `uniform1i`（`gl/index.ts:1111-1115`），而 `u_srgbOut` 没有。`materials/scene.ts:31` 则声明为 `uniform float u_srgbOut;`，两种材质声明类型不一致。

**标准**

GLSL ES 中 bool uniform 通常用 `uniform1i` 设置；WebGL 对 uniform 类型与 setter 的匹配有校验，错误匹配可能产生 `INVALID_OPERATION` 或未定义行为。

**影响**

- 默认着色器材质设置 `u_srgbOut` 时可能触发 GL 错误（取决于浏览器/驱动实现），导致 sRGB 输出开关失效。
- 与 `u_useShadow` 的处理方式不一致，增加维护成本。

**证据**

`packages/gfx/src/renderer/gl/index.ts:1045-1048`：

```ts
const srgbOutLoc = record.uniforms.get('u_srgbOut')
if (srgbOutLoc) gl.uniform1f(srgbOutLoc, this.srgbOutValue && !this.post && !this.linearOutputOverride ? 1 : 0)
```

`packages/gfx/src/renderer/gl/index.ts:1111-1115`（已有按类型处理的先例）：

```ts
const useShadowLoc = record.uniforms.get('u_useShadow')
if (useShadowLoc) {
  const value = shadowActive ? 1 : 0
  if (record.uniformTypes.get('u_useShadow') === 'float') gl.uniform1f(useShadowLoc, value)
  else gl.uniform1i(useShadowLoc, value)
}
```

`packages/gfx/src/renderer/gl/shader.ts:231` / `:427`：`uniform bool u_srgbOut;`；`packages/gfx/src/materials/scene.ts:31`：`uniform float u_srgbOut;`。

**整改建议**

- 对 `u_srgbOut` 使用与 `u_useShadow` 相同的类型判断：`uniformTypes.get('u_srgbOut') === 'float' ? uniform1f : uniform1i`。
- 同时检查 `u_useFog`、`u_fogPost` 等内置 bool uniform 的 setter。
- 统一内置 uniform 的声明类型（建议全部用 `float` 或全部用 `bool`，并在文档中约定）。

**工作量**：S（0.25 天）。

---

### COLOR-04（P2）`colorSpace: 'linear'` 命名误导；默认输出不是标准 sRGB

**现象**

`colorSpace` 选项只有 `'linear' | 'srgb'`：

- `'linear'`（默认）实际执行 ACES + `pow(color, 1/1.15)`，并期望输入是 sRGB-ish 颜色。
- `'srgb'` 才执行标准 sRGB 分段传输函数，并要求宿主传入线性颜色（`srgbToLinear`）。

**标准**

- 线性光渲染：光照、混合、色调映射应在线性空间进行；最终输出使用标准 sRGB 分段传输函数：
  - `c <= 0.0031308`：`12.92 * c`
  - 否则：`1.055 * c^(1/2.4) - 0.055`
- `1/1.15` 是 gfx 的历史风格化 gamma 提升，不是标准 sRGB 曲线。

**影响**

- 选项名 `'linear'` 容易被理解为“输出线性颜色”，实际是“历史 gamma 1/1.15 输出”，API 语义不清。
- 默认模式下 CSS 颜色（sRGB 编码）直接参与光照与混合，结果与线性光管线不一致；只有显式设置 `colorSpace: 'srgb'` 并手动转换颜色才符合标准。
- 与 three.js / Godot 等参考实现对比时，默认画面会有系统性亮度/饱和度差异。

**证据**

`packages/gfx/src/renderer/gl/index.ts:305-312` 与 `:2104-2111`：

```ts
/**
 * Output transfer function. `'linear'` (default) keeps the historical
 * ACES + 1/1.15 gamma lift and expects sRGB-ish input colours.
 * `'srgb'` writes the standard sRGB curve, which is what a three.js /
 * Godot pipeline produces — the host must then pass LINEAR colours
 * (`srgbToLinear`).
 */
colorSpace?: 'linear' | 'srgb'
```

`packages/gfx/src/renderer/gl/shader.ts:316-324`：

```glsl
if (u_srgbOut) {
  color = mix(
    color * 12.92,
    1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,
    step(vec3(0.0031308), color)
  );
} else {
  color = pow(color, vec3(1.0 / 1.15));
}
```

`packages/gfx/src/utils.ts:47-57`（`srgbToLinearChannel` 使用标准阈值 0.04045 与 2.4 指数，实现正确）。

**整改建议**

- 短期：在文档与类型注释中明确 `'linear'` 是历史兼容模式，不是线性输出；建议新项目使用 `colorSpace: 'srgb'` + `srgbToLinear`。
- 中期：增加 `colorSpace: 'srgb-linear'` 或重命名为 `'legacy'` / `'gamma1.15'`，并在下一主版本把标准 sRGB 设为默认。
- 长期：提供自动 sRGB→linear 的颜色解析选项（例如 `parseColor(str, { linear: true })`），让 CSS 颜色在线性光管线中开箱即用。
- 增加测试：`colorSpace: 'srgb'` 下 0.5 线性值应输出约 0.7354（标准 sRGB），而不是 `0.5^(1/1.15) ≈ 0.547`。

**工作量**：M（API 重命名/迁移 1–2 天）；仅文档 S。

---

## 4. 有意为之的取舍

以下行为是 gfx 的设计选择，不应当作“标准违规”直接修改；建议在文档中明确说明，并在未来主版本评估是否调整。

| 取舍 | 说明 | 评价 / 建议 |
| --- | --- | --- |
| **2D 相机中心原点、y 向上** | `computeCameraMatrix` 的 2D 分支把世界原点放在画布中心，`x/y` 是屏幕中心对应的世界点，`zoom` 缩放可见矩形（`camera.ts:134-148`）。Canvas 2D / DOM 使用左上角原点、y 向下。 | 这是 gfx 的坐标系约定，内部自洽（与 Spine / 2D 场景常用 y-up 一致）。应在文档中显著标注，避免与 Canvas 2D 混用；如需 DOM 风格坐标，可提供 `origin: 'top-left'` 选项。 |
| **默认 `1/1.15` gamma 提升** | 默认 `colorSpace: 'linear'` 在 ACES 后做 `pow(color, 1/1.15)`，用于匹配历史画面/参考场景（`shader.ts:322-324`）。 | 作为兼容默认值可接受，但命名 `'linear'` 有误导性（见 COLOR-04）。建议文档明确“非标准 sRGB”，并在新项目推荐 `'srgb'`。 |
| **`blendFuncSeparate` 因子映射** | 批量路径 normal 使用 RGB `SRC_ALPHA/ONE_MINUS_SRC_ALPHA`、alpha `ONE/ONE_MINUS_SRC_ALPHA`；预乘 alpha 时 RGB 源因子换 `ONE`（`gl/index.ts:1500-1524`）。 | 符合标准 source-over 与预乘 alpha 约定，是正确实现。问题在于材质路径未复用同一套映射（见 BLEND-01）。 |
| **WebGL1 冻结、WebGL2 优先** | gfx 的 WebGL1 路径保留为兼容/降级，WebGL2 使用 UBO、VAO、多纹理合并等（`gl/index.ts:357-360`、`1725-1740`）。 | 这是 gfx 的工程策略，不是 WebGL 规范要求。WebGL1 仍应保持功能正确（例如 `blendFuncSeparate` 在 WebGL1 也是核心，代码已做存在性降级）。 |
| **WebGPU 始终带深度附件** | WebGPU 主 pass 始终绑定 `depth32float`，管线 `depthCompare: 'less-equal'`（`gpu/index.ts:926-931`、`:2050-2054`）；2D 场景也走深度测试。 | 与 GL 的“2D 关闭深度测试”不同，但 2D 元素同在 z=0 时 `LEQUAL` 允许后画覆盖先画，行为可接受。需注意与 CAM-01 的 NDC z 适配配合。 |
| **`u_skipTonemap` 同时跳过输出传输** | 天空盒/背景设置 `skipTonemap` 时，着色器只 clamp 到 `[0,1]`，不做 ACES 也不做 gamma/sRGB（`shader.ts:325-327`）。 | 这是为了让全景图保持原始颜色，属于有意设计；应文档说明“skipTonemap 假设纹理已是输出空间颜色”。 |
| **颜色缓存上限 100 条** | `colorCache.size < 100` 才写入（`utils.ts:123-125`）。 | 防止内存无限增长，合理；超过 100 种颜色后新颜色不再缓存，仅影响性能不影响正确性。可考虑 LRU 替代。 |
| **`parseColor` 未知颜色回退** | utils 返回不透明白色；GL/GPU 本地解析器返回透明黑。 | 回退值本身是设计选择，但两套实现不一致是问题（见 COL-01）。建议统一为透明黑或白色，并在开发模式警告。 |

---

## 5. 优先整改路线

### P0（立即修复）

1. **CAM-01**：WebGPU 投影矩阵 NDC z 适配（`[−1,1]` → `[0,1]`），同步阴影光矩阵；补 near/far/中点与 2D `z>0` 测试。这是 WebGPU 3D 渲染正确性的阻塞问题。

### P1（近期修复）

2. **CAM-02**：GL `setCamera` 深度状态统一走 `depthCount` / `activateDepth()`，修复 2D↔3D 切换的深度缓冲不清理与 `depthFunc` 不一致。
3. **COL-01**：统一 `parseColor`（支持 3/4 位 hex、裁剪、缓存拷贝、统一回退），删除 GL/GPU 重复实现。
4. **BLEND-01**：统一 GL/GPU、批量/材质的混合因子表；修复 GL 材质 screen 源因子；材质支持 `premultiplied`；GL 材质改用 `blendFuncSeparate`。
5. **COLOR-01**：后处理启用时关闭批量着色器的 ACES + 输出传输，避免双重 gamma/tonemap。
6. **COLOR-02**：ACES 移到 clamp 之前；评估 HDR 场景目标；若保留 LDR 行为则明确文档化。

### P2（计划修复 / 文档补充）

7. **DEPTH-01**：WebGPU 逐 draw `alphaCutoff` 支持（管线 key + uniform 变体）。
8. **COLOR-03**：材质 `u_srgbOut` 按声明类型选择 `uniform1i` / `uniform1f`。
9. **COLOR-04**：`colorSpace` 命名与默认值调整（主版本），补充线性光文档与测试。
10. **CAM-03**：相机退化输入校验与 `lookAt` 平行 `up` 回退。
11. **CAM-04**：修正 `activateDepth` 绕序注释；评估 3D 背面剔除。

---

## 附：合规项（无需修改）

- `srgbToLinearChannel` 使用标准 sRGB EOTF 阈值 `0.04045` 与指数 `2.4`（`utils.ts:55-57`）。
- 着色器中的 sRGB 输出曲线使用标准分段函数（阈值 `0.0031308`、`12.92`、`1.055`、`2.4`），ES 1.00 / ES 3.00 / WGSL 三处一致（`shader.ts:316-321`、`:524-529`；`gpu/shaders.ts:309-312`）。
- 批量路径的 normal / additive / multiply / screen 因子与标准方程一致（`gl/index.ts:1512-1524`；`gpu/index.ts:91-98`），预乘 alpha 的 `srcRgb = ONE` 切换正确。
- `mergedGroupKey` 将 `blendMode`、`premultiplied`、`skipTonemap`、`depthWrite`、`alphaCutoff` 纳入分组键，避免不同状态合批（`base.ts:569-587`）。
- `lookAt` 使用右手正交基（`x = up × z`、`y = z × x`），视图空间看向 `-Z`，符合 OpenGL 约定（`mat4x4.ts:297-308`）。
- 2D 相机 `ortho(x ± W/2zoom, y ± H/2zoom, -1000, 1000)` 与 `camera2D` 约定一致，`z=0` 映射到 NDC z=0（`camera.ts:134-148`）。
