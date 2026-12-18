# gfx 标准合规审查：着色器与批处理 / draw call 管理

> 审查范围：`@rasenjs/gfx` 的着色器管理、默认 GLSL / WGSL 着色器、批处理暂存与分组、CPU 预变换、静态缓存、sealed 快车道、VAO / VBO / UBO、多纹理合并、实例化，以及 WebGPU 后端的管线 / 绑定 / 逐 draw uniform。
> 审查原则：以行业标准（GLSL ES 1.00 / 3.00、WGSL、WebGL 1.0 / 2.0、WebGPU、std140 / WGSL uniform 布局、标准批处理与状态分组）为基准，gfx 是其中一种实现。
> 审查日期：2026-12-17
> 关联审查：`05-camera-color.md`（CAM-01 NDC z、DEPTH-01 WebGPU alphaCutoff、BLEND-01 混合）、`06-textures-reactivity.md`（TEX-03 `texIndexStale`、TEX-07 `staticSignature` 颜色遗漏、TEX-08 / TEX-11 / TEX-12 纹理资源生命周期）。本文对重叠项只做交叉引用，不重复展开。

---

## 1. 范围

| 文件 | 审查内容 |
| --- | --- |
| `packages/gfx/src/renderer/gl/shader.ts` | `ShaderProgram` 编译 / 链接 / uniform 缓存；`DEFAULT_VERTEX_SHADER`、`DEFAULT_FRAGMENT_SHADER`（ES 1.00）；`DEFAULT_VERTEX_SHADER_ES3`、`DEFAULT_FRAGMENT_SHADER_ES3`（ES 3.00）；`INSTANCED_VERTEX_SHADER` / `INSTANCED_FRAGMENT_SHADER` |
| `packages/gfx/src/renderer/base.ts` | `BatchItem`、`mergedGroupKey`、`addShape` / `addShapeInternal`、`addShapeWith`、`beginMesh` / `endMesh`、`flush`、`flushMerged`、`transformGroup`、`buildGroupStreams`、静态缓存（`staticSignature` / `staticCache`）、`maxBatchSize` |
| `packages/gfx/src/renderer/gl/index.ts` | `drawGroup`、`drawSealedRun`、`uploadFrameUniforms`、`Frame` UBO、VAO / VBO 容量管理、多纹理 `u_tex[4]`、`texIndexStale`、`staticBatch`、`destroy` |
| `packages/gfx/src/renderer/gl/instanced.ts` | `InstancedRenderer` 的顶点属性、实例属性、`drawArraysInstanced` |
| `packages/gfx/src/renderer/gpu/shaders.ts` | `FRAME_LAYOUT`、`ENGINE_BINDINGS`、`ENGINE_UNIFORMS_WGSL`、`DEFAULT_VERTEX_WGSL`、`DEFAULT_FRAGMENT_WGSL`、`QUAD_*` 等价测试着色器 |
| `packages/gfx/src/renderer/gpu/index.ts` | `drawGroup`、`drawSealedRun`、`uploadStreams`、`uploadStaging`、`writeFrameUniforms`、`pipeline`、`bindGroup`、`getLayout`、`ensureBufferCapacity`、`destroy` |
| `packages/gfx/src/camera.ts`、`packages/math/src/mat4x4.ts` | 投影矩阵约定（与 CAM-01 交叉引用） |

未覆盖：纹理采样器 / 纹理格式细节（见 `06-textures-reactivity.md`）、PBR 光照模型、阴影算法细节、后处理管线内部实现、材质 pass 的着色器缓存（仅在相关处提及）。

---

## 2. 结论摘要

| ID | 严重级别 | 问题 | 标准依据 | gfx 现状 | 建议 |
| --- | --- | --- | --- | --- | --- |
| SH-01 | **P0** | WebGPU 后端未把 OpenGL 约定的投影矩阵（NDC z `[-1, 1]`）适配到 WebGPU 的 `[0, 1]` | WebGPU：裁剪空间 z ∈ `[0, w]`，NDC z ∈ `[0, 1]`；OpenGL / WebGL：NDC z ∈ `[-1, 1]` | `computeCameraMatrix` 使用 `Mat4x4f.perspective/ortho`（OpenGL 约定），WebGPU 后端原样上传，WGSL 直接 `u.projection * viewPos` | 见 `05-camera-color.md` 的 CAM-01；本文补充着色器侧证据与阴影矩阵联动 |
| SH-02 | **P1** | WebGPU 后端忽略逐 draw uniform：`useLighting` 恒 0、`useFog` / `useShadow` 帧级、`useTexture` 恒 1 | 逐 draw 状态必须由 uniform / bind group / pipeline 变体表达 | `writeFrameUniforms` 固定写 `useTexture=1`、`useLighting=0`、`useFog=fogEnabled`、`useShadow=shadowTexture?1:0`；`bindGroup` 只区分 `skipTonemap` 与 `speckleStrength` | 引入逐 draw uniform buffer（dynamic offset）或按标志组合的 bind group 变体；把标志纳入 bind group key |
| SH-03 | **P1** | WebGL1 旧分组只按 `(texture, blendMode)` 分组，忽略 `depthWrite` / `skipTonemap` / `fog` / `alphaCutoff` / `speckleStrength` / `premultiplied` / `normals` | 批处理必须按所有影响 draw 状态的字段分组 | `flush` 的 WebGL1 分支只比较 `tex` 与 `blend`（`base.ts:1740-1754`）；`drawGroup` 用 `every` / `some` / `items[0]` 推导组级状态 | 把标志纳入旧分组键（或复用 `mergedGroupKey` + 单纹理约束）；文档明确 WebGL1 限制 |
| SH-04 | **P1** | 混合 `packedColor` / 非 `packedColor` 组：packed 项只写 `packedColors`，上传却走 `colors`，导致 packed 项读到过期颜色 | 顶点流必须覆盖组内全部顶点 | `allPackedColor=false` 时上传 `colors.subarray(0, colorCount)`，而 `colorCount < totalVertices * 4`（`base.ts:2085, 2160-2184`；`gl/index.ts:1597-1604`；`gpu/index.ts:1869-1880`） | 把 `packedColor` 存在性加入 `mergedGroupKey`（bit 25），或混合组把 packed 颜色展开到 float 流 |
| SH-05 | **P1** | sealed run 状态泄漏：未设置 `u_useLighting` / `u_useFog` / `u_alphaCutoff`；无纹理时仍设 `u_useTexture=1` | 每次 draw 必须显式设置所有相关 uniform | `drawSealedRun` 只设 shadow / `skipTonemap` / `speckleStrength` / `u_useTexture=1`（`gl/index.ts:1353-1372, 1453-1458`） | 在 `drawSealedRun` 显式设置全部逐 draw uniform；`first.textures[0]` 为 null 时设 `u_useTexture=0` |
| SH-06 | **P1** | `InstancedRenderer.flush` 用当前绑定的 `colorBuffer` 大小计算 `vertexCount`，而非基础几何的顶点数 | 实例化 draw 的顶点数应来自基础几何 | `instanced.ts:145-152` 在绑定 `colorBuffer` 后查询 `BUFFER_SIZE` | 在 `setBaseGeometry` 保存 `baseVertexCount`，或查询前绑定 `positionBuffer` |
| SH-07 | **P1** | `flush` 剔除后 `toDraw` 为空时提前 return，未释放被剔除项、未重置 watermark / pending 计数 | 剔除项应从队列移除，避免跨帧累积 | `base.ts:1717-1734` | `toDraw.length === 0` 时仍释放 / 过滤被剔除项并重置计数 |
| SH-08 | **P1** | `ShaderProgram.compile` 在编译 / 链接失败时泄漏 shader / program；重编译不删除旧 program | WebGL 资源生命周期 | `shader.ts:17-44` | 失败路径 `deleteShader` / `deleteProgram`；成功时删除旧 program |
| SH-09 | **P1** | GL `destroy` 泄漏 `texCoordBuffer` / `normalBuffer` / `speckleTexture`；WebGPU `destroy` 泄漏 `speckleBuffers` / `speckleTexture` | 资源释放 | `gl/index.ts:2025-2028, 352-353, 407`；`gpu/index.ts:1664-1702, 478, 541` | 在 `destroy` 中释放所有自有资源 |
| SH-10 | **P1** | `staticSignature` 未包含逐 item 的纹理身份（与 TEX-07 的 `item.color` 遗漏并列） | 缓存签名必须覆盖所有影响顶点流的输入 | `base.ts:1963-1989` 只含 `textures` 数组和 has-texture 位；`texSlot` 在 `base.ts:2111` 逐 item 计算 | 在逐 item 签名中加入 `it.texture` token |
| SH-11 | **P1** | `texIndexStale` 全局标志被 sealed 路径提前清除，后续单纹理 legacy 组可能跳过清零 | 纹理槽索引必须与当前组匹配 | `gl/index.ts:1446-1451, 1626-1634` | 见 `06-textures-reactivity.md` 的 TEX-03；按范围跟踪脏区或始终上传单纹理零值 |
| SH-12 | P2 | `ShaderProgram.getUniformLocation` 不缓存 miss；`setUniform` 不支持 bool / int，静默忽略不支持长度 | GLSL uniform 类型 | `shader.ts:83-92, 101-129` | 缓存 null 哨兵；支持 bool / int；对不支持长度告警 |
| SH-13 | P2 | WebGL2 `Frame` UBO 绑定未检查 `compile()` 成功 / `INVALID_INDEX` | WebGL2 UBO 规则 | `gl/index.ts:359-367` | 检查 `compile()` 返回值与 `blockIndex !== 0xffffffff` |
| SH-14 | P2 | 法线用模型矩阵 3x3 变换，非均匀缩放时错误 | 法线应使用逆转置矩阵 | `base.ts:2136-2150` | 使用逆转置或文档说明限制 |
| SH-15 | P2 | `vertexColors` 格式（RGB，alpha 取 `color.a`）未文档化 | API 契约 | `base.ts:470, 2174-2178` | 文档化或支持 RGBA |
| SH-16 | P2 | `translationOnly` 检查未覆盖矩阵底行 | 仿射矩阵假设 | `base.ts:1270-1276` | 检查 `s[3]/s[7]/s[11]/s[15]` 或文档说明 |
| SH-17 | P2 | `staticCache` 溢出时全量清空；`staticSignature` 对大组生成巨大字符串 | 缓存性能 | `base.ts:2003, 1963-1989` | LRU 淘汰；哈希签名 |
| SH-18 | P2 | `lastGroupWasStatic` 死代码；`FRAME_FIELDS` 注释与 WebGL 后端不符 | 代码质量 | `base.ts:1932/1936/1997`；`gpu/shaders.ts:104-125` | 删除或使用；更新注释 |
| SH-19 | P2 | WebGPU 每个 pipeline 变体新建 shader module / pipeline layout；`bindGroups` 缓存无上限 | WebGPU 资源管理 | `gpu/index.ts:1993-1995, 2032, 356, 2086-2112` | 缓存 shader module / layout；限制 `bindGroups` |
| SH-20 | P2 | `InstancedRenderer` 每次 flush 分配新数组并 `bufferData`；未重置 attrib divisor / array | 性能 / 状态卫生 | `instanced.ts:93-96, 127-149` | 复用 scratch、`bufferSubData`、重置状态 |
| SH-21 | P2 | `drawSealedRun` 用 `skipTonemap` 代替 `depthWrite` 判断阴影 / 深度写入 | 语义清晰 | `gl/index.ts:1356-1359, 1471` | 文档说明或给 `endMesh` 增加 `depthWrite` |
| SH-22 | P2 | `staticBatch` 首帧延迟：`transformGroup` 首帧返回未带 `staticKey` 的 streams | 性能 | `base.ts:1929-1941, 2028`；`gl/index.ts:1572` | 首帧构建后给返回流设置 `staticKey` |
| SH-23 | P2 | `drawSealedRun` 的 `vCount` 包含 `beginMesh` 过度预留的间隙 | 上传效率 | `base.ts:1395-1398, 1503-1504`；`gl/index.ts:1332-1335` | 文档说明或记录实际使用范围 |
| SH-24 | P2 | `addShapeInternal` 对 `Float32Array` 变换做 `Array.from`；对象形式变换每次分配 `Mat4x4f` | 性能 | `base.ts:1267-1269, 605-616` | 避免拷贝 / 复用矩阵 |
| SH-25 | P2 | GL 渲染器忽略 `compile()` 返回值；未检查上下文丢失 | 错误处理 | `gl/index.ts:361, 369`；`shader.ts:17-44` | 检查返回值与 `isContextLost()` |

---

## 3. 详细发现

### SH-01（P0）WebGPU 后端未适配 NDC z 范围（与 CAM-01 重叠）

**现象**

`computeCameraMatrix()` 使用 `Mat4x4f.perspective()` / `Mat4x4f.ortho()` 生成 OpenGL 约定的投影矩阵（near → NDC z = -1，far → +1）。WebGPU 后端的 `applyCameraProjection()` 直接调用同一个函数，`writeFrameUniforms()` 把投影矩阵原样写入 uniform buffer，WGSL 顶点着色器直接输出 `u.projection * viewPos`，没有任何 z 重映射。

**标准**

- OpenGL / WebGL：裁剪空间 z ∈ `[-w, w]`，NDC z ∈ `[-1, 1]`。
- WebGPU：裁剪空间 z ∈ `[0, w]`，NDC z ∈ `[0, 1]`。
- 因此 WebGPU 的投影矩阵必须把 near 映射到 0、far 映射到 1；深度清除值 1.0 对应 far。

**影响**

- 3D 透视：near 到约 `2fn/(f+n)` 之间的近处几何被 WebGPU 裁剪；深度精度损失。
- 3D 正交：near 到中点之间的几何被裁剪。
- 2D：`z=0` 恰好映射到 NDC z = 0（WebGPU 合法边界），所以 2D 平面“碰巧”可见；但 `z > 0` 的 2D 元素会被裁剪。
- 阴影：若宿主用 OpenGL 正交矩阵构造 `lightMatrix`，WebGPU 阴影深度同样落在 `[-1, 1]`，与 `fragment.z` 的 `[0, 1]` 比较会出错。

**证据**

`packages/gfx/src/camera.ts:141-145`（2D ortho）、`:162`（perspective）、`:170-174` / `:181`（3D ortho）：

```ts
const projection = Mat4x4f.ortho(
  x - halfW, x + halfW,
  y - halfH, y + halfH,
  -1000, 1000
)
```

`packages/math/src/mat4x4.ts:253-263`（OpenGL 透视矩阵）：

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

`packages/gfx/src/renderer/gpu/index.ts:1743`：

```ts
p.set(this.projectionMatrix.source, FRAME_LAYOUT.projection / 4)
```

`packages/gfx/src/renderer/gpu/shaders.ts:193-194`：

```wgsl
let viewPos = u.view * vec4<f32>(input.position, 1.0);
out.position = u.projection * viewPos;
```

**整改建议**

1. 在 WebGPU 后端对投影矩阵做 z 重映射：`P' = Rz * P`，其中 `Rz` 把 NDC z `[-1, 1]` 映射到 `[0, 1]`（列主序：`z' = 0.5 * z + 0.5 * w`）。
2. 或者提供 WebGPU 专用的 `ortho` / `perspective` 函数，直接生成 `[0, 1]` 深度范围。
3. 同步检查阴影光矩阵与 `gpu/shaders.ts:261-262` 的 `ndc * 0.5 + 0.5`：如果阴影矩阵也改为 `[0, 1]`，阴影采样映射需要相应调整，避免二次映射。
4. 补充 near / far / 中点 / 2D `z > 0` 的 WebGPU 回归测试。

**工作量**：M（1–2 天，含测试）。

---

### SH-02（P1）WebGPU 后端忽略逐 draw uniform

**现象**

WebGPU 后端的 `writeFrameUniforms()` 把以下字段写成帧级固定值：

- `useTexture = 1`（`gpu/index.ts:1755`）：无纹理组也走纹理采样分支，靠 `whiteTexture()` 兜底（`gpu/index.ts:2092`），结果正确但多一次采样。
- `useLighting = 0`（`gpu/index.ts:1756`）：即使 `hasNormals` 为 true，片元着色器的光照分支（`gpu/shaders.ts:285`）也永远不会执行。
- `useFog = this.fogEnabled ? 1 : 0`（`gpu/index.ts:1763`）：`fog === false` 的组仍然被雾化。
- `useShadow = this.shadowTexture ? 1 : 0`（`gpu/index.ts:1757`）：`depthWrite === false` 的背景 / 天空盒组仍然采样阴影。
- `alphaCutoff` 从未写入（保持 0）：见 `05-camera-color.md` 的 DEPTH-01。

`bindGroup()` 只按 `textures`、`skipTonemap`、`speckleStrength` 区分（`gpu/index.ts:2086-2112`），没有为 `useLighting` / `useFog` / `useShadow` / `useTexture` 提供逐 draw 变体。

**标准**

WebGPU 的 uniform buffer 是绑定资源；逐 draw 变化的状态必须通过以下方式之一表达：

- 独立的 uniform buffer / bind group（或 dynamic offset）；
- pipeline 变体（如 `depthWrite`、`packedColor` 已经做的那样）；
- 顶点属性 / storage buffer。

不能把逐 draw 状态写成帧级常量。

**影响**

- WebGPU 上带法线的网格永远不受光照（与 WebGL 后端画面不一致）。
- `fog: false` 的物体在 WebGPU 上仍被雾化。
- `depthWrite: false` 的背景 / 天空盒在 WebGPU 上仍采样阴影。
- `alphaCutoff` 在 WebGPU 上无效（DEPTH-01）。
- 无纹理组多一次纹理采样（性能）。

**证据**

`packages/gfx/src/renderer/gpu/index.ts:1755-1766`：

```ts
p[FRAME_LAYOUT.useTexture / 4] = 1
p[FRAME_LAYOUT.useLighting / 4] = 0
p[FRAME_LAYOUT.useShadow / 4] = this.shadowTexture ? 1 : 0
p[FRAME_LAYOUT.skipTonemap / 4] = 0
// ...
p[FRAME_LAYOUT.useFog / 4] = this.fogEnabled ? 1 : 0
```

`packages/gfx/src/renderer/gpu/shaders.ts:140-143`（已承认 `alphaCutoff` 限制）：

```wgsl
// NOTE: the WebGL backend sets this per draw. The WebGPU backend's uniforms
// are frame-level, so it writes 0 and does not support a per-draw cutoff yet
// — a caller asking for one there gets blending, not cutout.
alphaCutoff: f32,
```

`packages/gfx/src/renderer/gpu/shaders.ts:285`：

```wgsl
if (u.useLighting > 0.5) {
```

`packages/gfx/src/renderer/gpu/index.ts:2086-2096`：

```ts
private bindGroup(textures: (GPUTexture | null)[], skipTonemap: boolean, speckleStrength = 0): GPUBindGroup {
  const speckleKey = speckleStrength > 0 ? Math.round(speckleStrength * 100) : 0
  const key = textures.map((t) => this.textureId(t)).join(',') + (skipTonemap ? '|s' : '') + (speckleKey ? '|k' + speckleKey : '')
  // ...
  const uniformBuffer = speckleKey
    ? this.speckleBuffer(speckleKey)
    : skipTonemap ? this.uniformsSkipTonemap : this.uniforms
```

**整改建议**

1. 把逐 draw 标志（`useTexture`、`useLighting`、`useFog`、`useShadow`、`alphaCutoff`、`skipTonemap`、`speckleStrength`）放进一个小的逐 draw uniform buffer，使用 dynamic offset 或按组合缓存 buffer。
2. 或者扩展 `bindGroup()` 的 key 与 buffer 变体，至少覆盖 `useLighting`、`useFog`、`useShadow`、`useTexture`、`alphaCutoff`。
3. 在 `drawGroup` / `drawSealedRun` 中根据组状态选择对应变体；`drawSealedRun` 固定 `useLighting=0`、`useFog=fogEnabled`、`alphaCutoff=0`、`useTexture = first.textures[0] ? 1 : 0`。
4. 补充 WebGPU 与 WebGL 的逐 draw 状态等价测试（光照、雾、阴影、cutout、无纹理）。

**工作量**：L（3–5 天，含测试）。

---

### SH-03（P1）WebGL1 旧分组忽略除纹理 / 混合模式外的所有标志

**现象**

`flush()` 在 `mergedGrouping` 为 false（WebGL1）时，只按 `(texture, blendMode)` 切分连续 run（`base.ts:1740-1754`）。`drawGroup()` 随后用组级推导设置状态：

- `premultiplied`：`items.some(it => it.premultiplied === true)`（`gl/index.ts:1501`）
- `skipTonemap`：`items.every(it => it.skipTonemap === true)`（`gl/index.ts:1553`）
- `fog`：`items.every(it => it.fog !== false)`（`gl/index.ts:1559`）
- `alphaCutoff`：`items[0]?.alphaCutoff ?? 0`（`gl/index.ts:1564`）
- `speckleStrength`：`items[0]?.speckleStrength ?? 0`（`gl/index.ts:1555`）
- `depthWrite`：`items.every(it => it.depthWrite === false)`（`gl/index.ts:1698`）
- `hasNormals`：`items.some(it => it.normals && it.normals.length > 0)`（`base.ts:2080`）

如果同一 WebGL1 组里混有不同标志的 item，组级状态会按 `every` / `some` / 第一个 item 决定，其余 item 得到错误状态。

**标准**

批处理合并的前提是组内所有 item 共享同一组 draw 状态（program、uniform、混合、深度、纹理绑定等）。WebGL2 / WebGPU 路径通过 `mergedGroupKey` 保证 flag-homogeneous；WebGL1 旧路径没有。

**影响**

- `depthWrite: false` 的 item 与普通 item 合并时，深度写入不会被关闭。
- `skipTonemap: true` 的天空盒与普通 item 合并时，tonemap 状态错误。
- `fog: false` 的 item 与普通 item 合并时，雾效状态错误。
- `alphaCutoff` / `speckleStrength` 不同的 item 合并时，使用第一个 item 的值。
- `premultiplied` 不同的 item 合并时，混合因子错误。
- 有法线 / 无法线的 item 合并时，`hasNormals` 为 true，无法线 item 的法线为 `(0,0,0)`，片元着色器 `normalize(v_normal)` 产生 `NaN`，光照结果未定义。

**证据**

`packages/gfx/src/renderer/base.ts:1740-1754`：

```ts
} else {
  let start = 0
  let curTexture = toDraw[0].texture ?? null
  let curBlend: BlendMode = toDraw[0].blendMode ?? 'normal'
  for (let i = 1; i <= toDraw.length; i++) {
    const item = i < toDraw.length ? toDraw[i] : null
    const tex = item ? item.texture ?? null : null
    const blend: BlendMode = item ? item.blendMode ?? 'normal' : curBlend
    if (i === toDraw.length || tex !== curTexture || blend !== curBlend) {
      this.drawGroup(toDraw.slice(start, i), [curTexture])
      start = i
      curTexture = tex
      curBlend = blend
    }
  }
}
```

`packages/gfx/src/renderer/gl/index.ts:1500-1502`：

```ts
const blendMode = items[0]?.blendMode ?? 'normal'
const pma = items.some((it) => it.premultiplied === true)
const srcRgb = pma ? gl.ONE : gl.SRC_ALPHA
```

`packages/gfx/src/renderer/base.ts:2080`：

```ts
const hasNormals = items.some((item) => item.normals && item.normals.length > 0)
```

**整改建议**

1. 最小修复：WebGL1 旧分组键加入 `mergedGroupKey(it)`（或至少加入 `depthWrite`、`skipTonemap`、`fog`、`alphaCutoff`、`speckleStrength`、`premultiplied`、`normals` 位），同时保留单纹理约束（`textures.length === 1`）。
2. 或者让 WebGL1 也走 `flushMerged`，但把 `maxTexturesPerDraw` 设为 1，并在 `drawGroup` 中按单纹理路径绑定。
3. 在片元着色器中防御 `normalize(0)`：`vec3 n = length(v_normal) > 0.0 ? normalize(v_normal) : vec3(0.0, 1.0, 0.0);`（作为额外保险）。
4. 文档明确 WebGL1 旧路径支持的状态范围；如果决定冻结 WebGL1，至少修复会导致 `NaN` 的 normals 混合问题。

**工作量**：M（1–2 天，含 WebGL1 回归测试）。

---

### SH-04（P1）混合 packedColor / 非 packedColor 组导致过期颜色

**现象**

`buildGroupStreams()` 中：

- 如果 `item.packedColor !== undefined`，颜色写入 `packedColors`（`base.ts:2160-2173`），不写 `colors`。
- 否则写入 `colors`（`base.ts:2174-2184`）。

`allPackedColor = items.every(item => item.packedColor !== undefined)`（`base.ts:2085`）。如果组内混合了 packed 和 non-packed item，`allPackedColor` 为 false，`drawGroup` 上传 `colors.subarray(0, colorCount)`（`gl/index.ts:1603`；WebGPU `gpu/index.ts:1879`），而 `colorCount` 只包含 non-packed item 的顶点数，小于 `totalVertices * 4`。packed item 的顶点在 `colors` 流中没有数据，GPU 缓冲区中对应位置是上一组残留的过期颜色。

**标准**

顶点流必须为组内每个顶点提供完整属性；混合格式的组要么统一展开，要么拆组。

**影响**

混合 packed / non-packed 的 legacy 组中，packed item 渲染出错误颜色（取决于上一组残留数据）。

**证据**

`packages/gfx/src/renderer/base.ts:2085`：

```ts
const allPackedColor = items.length > 0 && items.every((item) => item.packedColor !== undefined)
```

`packages/gfx/src/renderer/base.ts:2160-2184`：

```ts
if (item.packedColor !== undefined) {
  if (item.packedColor instanceof Uint8Array) {
    const pc = item.packedColor
    packedColors[packedColorOffset++] = pc[s * 4]
    // ...
  } else {
    const c = item.packedColor
    packedColors[packedColorOffset++] = (c.r * 255) | 0
    // ...
  }
} else if (item.vertexColors) {
  colors[colorOffset++] = item.vertexColors[s * 3]
  // ...
} else {
  colors[colorOffset++] = item.color.r
  // ...
}
```

`packages/gfx/src/renderer/gl/index.ts:1597-1604`：

```ts
if (allPackedColor) {
  gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, packedColors.subarray(0, packedColorCount))
} else {
  gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, colors.subarray(0, colorCount))
}
```

**整改建议**

1. 在 `mergedGroupKey` 中增加 `packedColor` 存在性位（bit 25 可用），保证 packed / non-packed 不合并。
2. 或者在 `buildGroupStreams` 中，当 `allPackedColor` 为 false 时，把 packed item 的颜色展开写入 `colors`（float 流），不再写 `packedColors`。
3. 补充混合 packed / non-packed 组的回归测试（GL 与 WebGPU）。

**工作量**：S（0.5 天）。

---

### SH-05（P1）sealed run 状态泄漏与无纹理 sealed 网格

**现象**

`drawSealedRun()` 只设置以下逐 draw 状态：

- 混合因子（`gl/index.ts:1337-1351`）
- shadow（`gl/index.ts:1356-1370`）
- `u_skipTonemap`（`gl/index.ts:1371`）
- `u_speckleStrength`（`gl/index.ts:1372`）
- `u_useTexture = 1`（`gl/index.ts:1458`）

它没有设置：

- `u_useLighting`：如果前一个 legacy 组设置了 `u_useLighting = 1`，sealed run 会继承 1；sealed 顶点没有法线（`getVao(false, true, true)` 禁用 normal 属性），片元着色器 `normalize(0)` 产生 `NaN`。
- `u_useFog`：如果前一个 legacy 组设置了 `u_useFog = 0`（`fog: false`），sealed run 会继承 0，丢失雾效。
- `u_alphaCutoff`：如果前一个 legacy 组设置了非零 cutoff，sealed run 会继承该 cutoff，可能错误丢弃像素。
- `u_useTexture`：无条件设为 1；如果 `first.textures[0]` 为 null（`endMesh` 的 `texture` 参数可选），`gl.bindTexture(gl.TEXTURE_2D, null)` 后仍采样，结果未定义。

**标准**

每次 draw 必须显式设置所有影响该 draw 的 uniform / 状态；不能依赖前一个 draw 的残留状态。

**影响**

- sealed run 在 legacy 组之后绘制时，可能继承错误的光照 / 雾 / cutoff 状态。
- 无纹理 sealed 网格采样未绑定纹理，渲染为黑色或未定义。

**证据**

`packages/gfx/src/renderer/gl/index.ts:1353-1372`：

```ts
this.shader.use()
this.uploadFrameUniforms()
// ... shadow ...
if (this.skipTonemapLoc) gl.uniform1i(this.skipTonemapLoc, first.skipTonemap ? 1 : 0)
if (this.speckleStrengthLoc) gl.uniform1f(this.speckleStrengthLoc, items[start].speckleStrength ?? 0)
```

`packages/gfx/src/renderer/gl/index.ts:1453-1458`：

```ts
gl.activeTexture(gl.TEXTURE0)
gl.bindTexture(gl.TEXTURE_2D, first.textures[0]!)
if (this.useTextureLoc) gl.uniform1i(this.useTextureLoc, 1)
```

`packages/gfx/src/renderer/gl/index.ts:1560, 1564, 1576, 1611-1613`（legacy 组会设置这些 uniform）：

```ts
if (this.useFogLoc) gl.uniform1i(this.useFogLoc, useFog ? 1 : 0)
if (this.alphaCutoffLoc) gl.uniform1f(this.alphaCutoffLoc, items[0]?.alphaCutoff ?? 0)
if (this.useLightingLoc) gl.uniform1i(this.useLightingLoc, hasNormals ? 1 : 0)
```

**整改建议**

1. 在 `drawSealedRun()` 中显式设置：
   - `u_useLighting = 0`
   - `u_useFog = this.fogEnabled ? 1 : 0`
   - `u_alphaCutoff = 0`
   - `u_useTexture = first.textures[0] ? 1 : 0`
2. 如果 `first.textures[0]` 为 null，跳过 `bindTexture` 或绑定白色纹理。
3. 补充“legacy 组 → sealed run”和“无纹理 sealed run”的回归测试。

**工作量**：S（0.5 天）。

---

### SH-06（P1）`InstancedRenderer.flush` 用 colorBuffer 大小计算顶点数

**现象**

`InstancedRenderer.flush()` 在绑定并上传 `colorBuffer` 之后，执行：

```ts
const vertexCount = (gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE) as number) / 12
gl.drawArraysInstanced!(gl.TRIANGLES, 0, vertexCount, count)
```

此时 `ARRAY_BUFFER` 绑定的是 `this.colorBuffer`（`instanced.ts:145`），不是 `this.positionBuffer`。`BUFFER_SIZE` 返回的是颜色缓冲区字节数（`count * 4 * 4`），除以 12 得到的不是基础几何的顶点数。

**标准**

`drawArraysInstanced(mode, first, count, instanceCount)` 的 `count` 是每个实例的顶点数，应来自基础几何（position buffer 的顶点数）。

**影响**

- 实例化渲染的顶点数错误：`count * 16 / 12 = count * 1.333`，与基础几何顶点数无关。
- 可能读取超出 position buffer 的顶点，产生垃圾三角形或 WebGL 错误。
- 实例化功能（`options.instancing`）实际不可用。

**证据**

`packages/gfx/src/renderer/gl/instanced.ts:145-152`：

```ts
gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)
gl.bufferData(gl.ARRAY_BUFFER, colors, gl.DYNAMIC_DRAW)
gl.enableVertexAttribArray(this.colorLoc)
gl.vertexAttribPointer(this.colorLoc, 4, gl.FLOAT, false, 0, 0)
gl.vertexAttribDivisor!(this.colorLoc, 1)

const vertexCount = (gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE) as number) / 12
gl.drawArraysInstanced!(gl.TRIANGLES, 0, vertexCount, count)
```

**整改建议**

1. 在 `setBaseGeometry(vertices)` 中保存 `this.baseVertexCount = vertices.length / 3`，`flush()` 直接使用。
2. 或者在查询前 `gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer)`。
3. 补充实例化渲染的单元测试（顶点数、实例数、属性 divisor）。

**工作量**：S（0.5 天）。

---

### SH-07（P1）`flush` 剔除后提前 return，未释放被剔除项

**现象**

`flush()` 在视锥剔除后，如果 `toDraw.length === 0`，直接 `return`（`base.ts:1734`）。此时：

- 被剔除的 item 仍留在 `this.batchItems` 中。
- `_pendingVertexCount` 未重置。
- `vertexWatermark` / `indexWatermark` 未重置。
- 下一帧场景遍历再次 `addShape` 时，旧 item 与新 item 叠加，`batchItems` 持续增长；相机转回时旧 item 会被重复绘制。

**标准**

剔除的 item 应从待绘制队列中移除并释放；帧结束时应重置暂存水位与计数。

**影响**

- 开启 `culling` 且相机看向空白区域时，`batchItems` 跨帧累积，内存增长。
- 相机转回时出现重复绘制。
- `_pendingVertexCount` 持续增长，可能反复触发 `flush()` 但每次提前返回。

**证据**

`packages/gfx/src/renderer/base.ts:1717-1734`：

```ts
flush(filterLayer?: number) {
  if (this.batchItems.length === 0) return
  let queue = filterLayer === undefined
    ? this.batchItems
    : this.batchItems.filter((it) => it.layer === filterLayer)
  if (this.options.culling && this.frustumDirty) this.updateFrustumPlanes()
  if (this.options.culling && this.frustumPlanes !== null) {
    queue = queue.filter((it) => it.bounds === undefined || !this.aabbOutsideFrustum(it.bounds))
  }
  const toDraw = queue
  if (toDraw.length === 0) return
  // ...
}
```

**整改建议**

1. 在 `toDraw.length === 0` 时，仍然执行清理逻辑：
   - 如果 `filterLayer === undefined`：释放全部 `batchItems`，清空数组，重置 `_pendingVertexCount`、`vertexWatermark`、`indexWatermark`。
   - 如果 `filterLayer !== undefined`：释放该 layer 的 item（包括被剔除的），保留其他 layer 的非 sealed item，重置计数与水位。
2. 或者把剔除后的 `queue` 写回 `batchItems`（过滤掉被剔除项），再走正常清理路径。
3. 补充 culling 开启 / 全部剔除 / 相机转回的回归测试。

**工作量**：S（0.5 天）。

---

### SH-08（P1）`ShaderProgram.compile` 资源泄漏

**现象**

`ShaderProgram.compile()`（`shader.ts:17-44`）：

- 顶点着色器编译失败：`compileShader` 已删除顶点 shader，返回 false，无泄漏。
- 片元着色器编译失败：顶点 shader 已创建但未删除（`shader.ts:23-24` 直接 return false），泄漏一个 shader。
- 链接失败：program 与两个 shader 都未删除（`shader.ts:33-36` 直接 return false），泄漏 program + 2 个 shader。
- 成功时：`this.program = program` 覆盖旧 program，未删除旧 program（`shader.ts:38`），重编译时泄漏旧 program。

**标准**

WebGL 资源（shader / program）在不再使用时必须 `deleteShader` / `deleteProgram`；失败路径同样需要清理。

**影响**

初始化失败或热重载 / 多次编译时泄漏 GPU 资源。gfx 当前只在构造时编译一次，影响有限，但 `ShaderProgram` 是公开类，且 `compile()` 可被重复调用。

**证据**

`packages/gfx/src/renderer/gl/shader.ts:17-44`：

```ts
compile(vertexSource: string, fragmentSource: string): boolean {
  const gl = this.gl
  const vertexShader = this.compileShader(gl.VERTEX_SHADER, vertexSource)
  if (!vertexShader) return false
  const fragmentShader = this.compileShader(gl.FRAGMENT_SHADER, fragmentSource)
  if (!fragmentShader) return false
  const program = gl.createProgram()
  if (!program) return false
  gl.attachShader(program, vertexShader)
  gl.attachShader(program, fragmentShader)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('Shader program link error:', gl.getProgramInfoLog(program))
    return false
  }
  this.program = program
  gl.deleteShader(vertexShader)
  gl.deleteShader(fragmentShader)
  return true
}
```

**整改建议**

1. 片元 shader 编译失败时 `gl.deleteShader(vertexShader)`。
2. 链接失败时 `gl.deleteProgram(program)`、`gl.deleteShader(vertexShader)`、`gl.deleteShader(fragmentShader)`。
3. 成功时先 `if (this.program) gl.deleteProgram(this.program)`，再赋值新 program。
4. 补充失败路径的单元测试（mock GL 记录 delete 调用）。

**工作量**：S（0.5 天）。

---

### SH-09（P1）`destroy()` 资源泄漏

**现象**

GL 后端 `destroy()`（`gl/index.ts:2003-2043`）删除了 `positionBuffer`、`colorBuffer`、`texIndexBuffer`、`indexBuffer`，但没有删除：

- `texCoordBuffer`（构造时创建，`gl/index.ts:352`）
- `normalBuffer`（构造时创建，`gl/index.ts:353`）
- `speckleTexture`（构造时创建，`gl/index.ts:407`）

WebGPU 后端 `destroy()`（`gpu/index.ts:1664-1702`）销毁了 `uniforms`、`uniformsSkipTonemap`、顶点 / 索引 buffer 等，但没有销毁：

- `speckleBuffers`（`gpu/index.ts:478`，按强度缓存的 uniform buffer）
- `speckleTexture`（`gpu/index.ts:541`，构造时创建）

**标准**

渲染器销毁时应释放其拥有的全部 GPU 资源。

**影响**

销毁后 GPU 资源泄漏；在频繁创建 / 销毁渲染器的宿主中累积。

**证据**

`packages/gfx/src/renderer/gl/index.ts:2025-2028`：

```ts
if (this.positionBuffer) gl.deleteBuffer(this.positionBuffer)
if (this.colorBuffer) gl.deleteBuffer(this.colorBuffer)
if (this.texIndexBuffer) gl.deleteBuffer(this.texIndexBuffer)
if (this.indexBuffer) gl.deleteBuffer(this.indexBuffer)
```

`packages/gfx/src/renderer/gl/index.ts:352-353`：

```ts
this.texCoordBuffer = gl.createBuffer()
this.normalBuffer = gl.createBuffer()
```

`packages/gfx/src/renderer/gpu/index.ts:1664-1702`（未出现 `speckleBuffers` / `speckleTexture` 的销毁）。

**整改建议**

1. GL `destroy()` 增加 `texCoordBuffer`、`normalBuffer` 的 `deleteBuffer`，以及 `speckleTexture` 的 `deleteTexture`。
2. WebGPU `destroy()` 遍历 `speckleBuffers` 调用 `destroy()` 并清空 map；销毁 `speckleTexture`。
3. 补充 destroy 后资源计数为 0 的测试。

**工作量**：S（0.5 天）。

---

### SH-10（P1）`staticSignature` 未包含逐 item 纹理身份

**现象**

`staticSignature()`（`base.ts:1963-1989`）包含：

- `textures` 数组的 token 与长度（`base.ts:1966-1967`）
- 每个 item 的 `mergedGroupKey(it)`（包含 has-texture 位，但不包含具体是哪张纹理）
- 每个 item 的 `vertices` / `transform` / `uv` / `vertexColors` / `normals` / `packedColor` / `indices`

它不包含每个 item 的 `it.texture` 身份。`buildGroupStreams()` 在 `base.ts:2111` 逐 item 计算 `texSlot`，写入 `texIndices` 流。如果两个静态组的 `textures` 数组顺序相同，但 item 与纹理的对应关系变化（例如 3 个 item 的纹理分配从 `[A, B, A]` 变为 `[A, A, B]`），`staticSignature` 不变，缓存会返回旧的 `texIndices` 流，导致纹理槽错误。

**标准**

缓存签名必须覆盖所有影响缓存输出的输入；`texIndices` 是顶点流的一部分，逐 item 纹理分配必须进入签名。

**影响**

静态多纹理组在纹理分配变化但纹理列表顺序不变时，渲染出错误纹理。

**证据**

`packages/gfx/src/renderer/base.ts:1963-1989`：

```ts
private staticSignature(items: BatchItem[], textures: (TextureHandle | null)[], indexedCapable: boolean): string {
  const sig = this.staticSig
  sig.length = 0
  sig.push(indexedCapable ? 1 : 0, textures.length)
  for (const t of textures) sig.push(t ? this.staticToken(t) : 0)
  for (const it of items) {
    sig.push(
      this.staticToken(it.vertices),
      it.vertices.length,
      // ... transform ...
      it.translationOnly === true ? 1 : 0,
      mergedGroupKey(it),
    )
    // ... uv / vertexColors / normals / packedColor / indices ...
  }
  return sig.join('|')
}
```

`packages/gfx/src/renderer/base.ts:2111`：

```ts
const texSlot = (item.texture ? slotOf.get(item.texture) : undefined) ?? 0
```

**整改建议**

1. 在逐 item 签名中加入 `it.texture ? this.staticToken(it.texture) : 0`。
2. 与 TEX-07 一起修复：同时加入 `it.color.r/g/b/a`（以及 `vertexColors` 情况下的 `it.color.a`）。
3. 补充静态多纹理组纹理分配变化的回归测试。

**工作量**：S（0.5 天）。

---

### SH-11（P1）`texIndexStale` 全局标志被 sealed 路径提前清除（与 TEX-03 重叠）

**现象**

`texIndexStale` 是一个全局布尔值，同时用于：

- legacy 多纹理组上传后置 true（`gl/index.ts:1629`），legacy 单纹理组上传零值后置 false（`gl/index.ts:1633`）。
- sealed run 检查该标志，上传自己范围的零值后置 false（`gl/index.ts:1446-1451`）。

如果顺序是“legacy 多纹理组 → sealed run（`vBase > 0`）→ legacy 单纹理组”，sealed run 只清零自己的范围 `[vBase, vBase + vCount)`，却把全局标志置 false；后续 legacy 单纹理组跳过清零，offset 0 处仍保留多纹理组的非零槽索引，采样到错误的纹理单元。

**标准**

纹理槽索引缓冲区的内容必须与当前 draw 的纹理绑定一致；不能依赖跨 draw 的全局布尔值。

**影响**

混合 legacy 多纹理与 sealed 网格的场景中，后续单纹理 legacy 组可能采样错误纹理。

**证据**

`packages/gfx/src/renderer/gl/index.ts:1446-1451`：

```ts
if (this.texIndexStale) {
  gl.bindBuffer(gl.ARRAY_BUFFER, this.texIndexBuffer)
  const zeros = this.zeroTexIndices(vCount)
  gl.bufferSubData(gl.ARRAY_BUFFER, vBase * 4, zeros)
  this.texIndexStale = false
}
```

`packages/gfx/src/renderer/gl/index.ts:1626-1634`：

```ts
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

见 `06-textures-reactivity.md` 的 TEX-03。补充：用 `texIndexDirtyEnd` 记录最后一次多纹理上传覆盖的结束偏移，legacy 与 sealed 路径各自判断自己的范围是否与 `[0, texIndexDirtyEnd)` 重叠；或对单纹理组始终上传零值（4 B/vertex，成本可控）。

**工作量**：S–M（0.5–1 天）。

---

### SH-12（P2）`ShaderProgram` 的 uniform 缓存与类型支持

**现象**

- `getUniformLocation()`（`shader.ts:83-92`）只在 `location` 非空时写入缓存；不存在的 uniform 每次调用都会重新 `gl.getUniformLocation`。
- `setUniform()`（`shader.ts:101-129`）只处理 `number`（`uniform1f`）和长度 2/3/4/9/16 的数组；不支持 `boolean`（`uniform1i`）、整数、长度 1 的数组；其他长度静默忽略。

**标准**

GLSL uniform 类型包括 `bool`、`int`、`float`、向量、矩阵、采样器；设置时应按声明类型选择 `uniform1i` / `uniform1f` / `uniform*fv` / `uniformMatrix*fv`。

**影响**

- 不存在的 uniform 重复查询，增加 CPU 开销。
- 调用方传入 bool / int / 长度 1 数组时静默无效，难以排查。

**证据**

`packages/gfx/src/renderer/gl/shader.ts:83-92`：

```ts
getUniformLocation(name: string): WebGLUniformLocation | null {
  if (!this.uniformLocations.has(name)) {
    if (!this.program) return null
    const location = this.gl.getUniformLocation(this.program, name)
    if (location) {
      this.uniformLocations.set(name, location)
    }
  }
  return this.uniformLocations.get(name) || null
}
```

`packages/gfx/src/renderer/gl/shader.ts:101-129`：

```ts
setUniform(name: string, value: number | number[] | Float32Array) {
  const location = this.getUniformLocation(name)
  if (!location) return
  const gl = this.gl
  if (typeof value === 'number') {
    gl.uniform1f(location, value)
  } else {
    const arr = value instanceof Float32Array ? value : new Float32Array(value)
    switch (arr.length) {
      case 2: gl.uniform2fv(location, arr); break
      // ... 3, 4, 9, 16 ...
    }
  }
}
```

**整改建议**

1. 用 `Map<string, WebGLUniformLocation | null>` 缓存 miss（null 哨兵）。
2. `setUniform` 增加 `boolean` → `uniform1i`、`Int32Array` → `uniform*iv`、长度 1 → `uniform1f`；对不支持的长度 `console.warn`。
3. 补充 uniform 类型测试。

**工作量**：S（0.5 天）。

---

### SH-13（P2）WebGL2 `Frame` UBO 绑定未检查编译结果 / `INVALID_INDEX`

**现象**

`gl/index.ts:359-367`：

```ts
this.shader.compile(DEFAULT_VERTEX_SHADER_ES3, DEFAULT_FRAGMENT_SHADER_ES3)
this.ubo = this.gl2.createBuffer()
this.gl2.bindBuffer(this.gl2.UNIFORM_BUFFER, this.ubo)
this.gl2.bufferData(this.gl2.UNIFORM_BUFFER, 128, this.gl2.DYNAMIC_DRAW)
const blockIndex = this.shader.getUniformBlockIndex('Frame')
this.gl2.uniformBlockBinding(this.shader.getProgram()!, blockIndex, 0)
this.gl2.bindBufferBase(this.gl2.UNIFORM_BUFFER, 0, this.ubo)
```

- `compile()` 返回值被忽略；如果编译失败，`getProgram()` 为 null，`uniformBlockBinding(null, ...)` 会产生 GL 错误。
- `getUniformBlockIndex('Frame')` 在找不到时返回 `0xffffffff`（`INVALID_INDEX`），代码未检查。

**标准**

WebGL2 的 `uniformBlockBinding` 要求 program 有效、blockIndex 有效；`INVALID_INDEX` 不能用于绑定。

**影响**

着色器编译失败或 `Frame` 块被优化掉时产生 GL 错误，后续渲染状态不可预期。

**证据**

`packages/gfx/src/renderer/gl/index.ts:359-367`（见上）。

**整改建议**

1. 检查 `compile()` 返回值；失败时记录错误并跳过 UBO 绑定。
2. 检查 `blockIndex !== 0xffffffff` 再调用 `uniformBlockBinding`。
3. 补充编译失败 / 无 Frame 块的测试。

**工作量**：S（0.5 天）。

---

### SH-14（P2）法线变换未使用逆转置矩阵

**现象**

`buildGroupStreams()` 用模型矩阵的 3x3 部分直接变换法线（`base.ts:2147-2149`），然后在片元着色器中 `normalize`。对于非均匀缩放（`scaleX != scaleY` 等），法线不会保持垂直于表面；正确做法是使用模型矩阵 3x3 的逆转置。

**标准**

法线变换应使用模型矩阵左上 3x3 的逆转置（inverse-transpose）；均匀缩放 + 旋转时 3x3 本身可用。

**影响**

非均匀缩放 + 光照的网格法线方向错误，光照结果偏差。

**证据**

`packages/gfx/src/renderer/base.ts:2136-2150`：

```ts
// Transform normals by the model matrix's 3x3 (rotation+scale) part,
// then normalize in the shader. Good enough for uniform-ish scales.
if (itemNormals) {
  if (transOnly) {
    // ...
  } else {
    const nx = itemNormals[s * 3]
    const ny = itemNormals[s * 3 + 1]
    const nz = itemNormals[s * 3 + 2]
    normals[normOffset++] = m[0] * nx + m[4] * ny + m[8] * nz
    normals[normOffset++] = m[1] * nx + m[5] * ny + m[9] * nz
    normals[normOffset++] = m[2] * nx + m[6] * ny + m[10] * nz
  }
}
```

**整改建议**

1. 对每个 item 计算 3x3 的逆转置（或检测均匀缩放时走快速路径）。
2. 或者在文档中明确“非均匀缩放下的法线不保证正确”，并在组件层限制。

**工作量**：M（1 天，含测试）。

---

### SH-15（P2）`vertexColors` 格式未文档化

**现象**

`BatchItem.vertexColors` 的声明只有 `vertexColors?: Float32Array`（`base.ts:470`），没有说明格式。`buildGroupStreams()` 按 RGB（每顶点 3 个 float）读取，alpha 取 `item.color.a`（`base.ts:2174-2178`）。如果调用方传入 RGBA（每顶点 4 个 float），颜色会错位。

**标准**

公开 API 的顶点属性格式必须明确文档化（分量数、排列、颜色空间）。

**影响**

调用方按 RGBA 传入时渲染错误；难以排查。

**证据**

`packages/gfx/src/renderer/base.ts:470`：

```ts
vertexColors?: Float32Array
```

`packages/gfx/src/renderer/base.ts:2174-2178`：

```ts
} else if (item.vertexColors) {
  colors[colorOffset++] = item.vertexColors[s * 3]
  colors[colorOffset++] = item.vertexColors[s * 3 + 1]
  colors[colorOffset++] = item.vertexColors[s * 3 + 2]
  colors[colorOffset++] = item.color.a
}
```

**整改建议**

1. 在 `BatchItem.vertexColors` 与 `addShapeWith` 的 JSDoc 中明确：RGB，每顶点 3 个 float，alpha 来自 `color.a`。
2. 或者支持 RGBA（4 个 float/顶点），通过选项或长度自动判断。

**工作量**：S（0.5 天）。

---

### SH-16（P2）`translationOnly` 检查未覆盖矩阵底行

**现象**

`addShapeInternal()` 的 `translationOnly` 自动检测（`base.ts:1270-1276`）检查了 `s[0], s[5], s[10]` 和 `s[1], s[2], s[4], s[6], s[8], s[9]`，但没有检查 `s[3], s[7], s[11], s[15]`（底行）。对于标准仿射矩阵底行为 `(0,0,0,1)`，没有问题；如果传入投影矩阵或非仿射矩阵，优化会错误。

**标准**

纯平移矩阵的完整条件是：左上 3x3 为单位矩阵、底行为 `(0,0,0,1)`、平移在 `s[12..14]`。

**影响**

非仿射矩阵被误判为纯平移时，顶点变换错误。实际使用中模型矩阵通常是仿射的，风险较低。

**证据**

`packages/gfx/src/renderer/base.ts:1270-1276`：

```ts
let effectiveTranslationOnly = !!translationOnly
if (!effectiveTranslationOnly) {
  const s = transformMatrix.source
  if (s[0] === 1 && s[5] === 1 && s[10] === 1 && s[1] === 0 && s[2] === 0 && s[4] === 0 && s[6] === 0 && s[8] === 0 && s[9] === 0) {
    effectiveTranslationOnly = true
  }
}
```

**整改建议**

1. 增加 `s[3] === 0 && s[7] === 0 && s[11] === 0 && s[15] === 1` 检查。
2. 或在文档中明确 `translationOnly` 仅适用于仿射矩阵。

**工作量**：S（0.5 天）。

---

### SH-17（P2）静态缓存淘汰策略与签名开销

**现象**

- `storeStaticStreams()` 在 `staticCache.size >= 256` 时 `this.staticCache.clear()`（`base.ts:2003`），一次性清空全部缓存，下一帧所有静态组都要重新变换。
- `staticSignature()` 用 `sig.join('|')` 生成字符串 key（`base.ts:1988`）；对于大组（例如 10 万 item），每个 item 推入约 20 个数字，字符串可达数 MB，构建和存储成本高。

**标准**

缓存应有合理的淘汰策略（LRU / 按大小），key 应尽量紧凑。

**影响**

缓存溢出时出现一次性重建卡顿；大组静态缓存的内存 / CPU 开销高。

**证据**

`packages/gfx/src/renderer/base.ts:2003`：

```ts
if (this.staticCache.size >= 256) this.staticCache.clear()
```

`packages/gfx/src/renderer/base.ts:1988`：

```ts
return sig.join('|')
```

**整改建议**

1. 用 LRU 淘汰最旧条目（参考 GL `staticBatch` 的 `staticBatches.keys().next().value` 做法）。
2. 用增量哈希（如 FNV-1a / xxhash）替代长字符串 key，或对签名做两级缓存（数组身份 + 变换值哈希）。
3. 补充缓存溢出 / 大组性能测试。

**工作量**：M（1 天）。

---

### SH-18（P2）死代码与过期注释

**现象**

- `lastGroupWasStatic` 在 `transformGroup()` 中赋值（`base.ts:1932, 1936`），但全仓库没有任何读取（`base.ts:1997` 仅声明）。
- `FRAME_FIELDS` 的注释写“Fields of FRAME_LAYOUT as the WebGL backend must write them”（`gpu/shaders.ts:104`），但 WebGL 后端并不使用 `FRAME_FIELDS` / `FRAME_LAYOUT`，它只写自己的 128 字节 `Frame` UBO（`gl/index.ts:1728-1740`）。

**标准**

代码与注释应保持一致；死代码应删除或使用。

**影响**

维护者可能误以为 WebGL 后端使用 `FRAME_FIELDS`，或误以为 `lastGroupWasStatic` 有实际作用。

**证据**

`packages/gfx/src/renderer/base.ts:1932, 1936, 1997`；`packages/gfx/src/renderer/gpu/shaders.ts:104-125`。

**整改建议**

1. 删除 `lastGroupWasStatic`，或让 `drawGroup` 使用它跳过不必要的上传。
2. 更新 `FRAME_FIELDS` 注释，说明它是 WebGPU 布局的镜像 / 测试辅助，WebGL 后端使用独立的 `Frame` UBO。

**工作量**：S（0.5 天）。

---

### SH-19（P2）WebGPU 管线 / 绑定缓存资源管理

**现象**

- `pipeline()` 每次创建新管线时都调用 `this.device.createShaderModule({ code: DEFAULT_VERTEX_WGSL })` 和 `createShaderModule({ code: DEFAULT_FRAGMENT_WGSL })`（`gpu/index.ts:1995, 2032`），并创建新的 `GPUPipelineLayout`（`gpu/index.ts:1993`）。最多 64 个管线变体，会创建 128 个 shader module 和 64 个 pipeline layout。
- `bindGroups` 缓存（`gpu/index.ts:356`）只在 `destroy()` 时清空（`gpu/index.ts:1687`），没有上限；纹理组合变化多时会持续增长。

**标准**

WebGPU 的 shader module / pipeline layout 是可复用资源；缓存应有上限或失效策略。

**影响**

管线创建开销增加；长时间运行、纹理组合多的场景中 `bindGroups` 内存增长。

**证据**

`packages/gfx/src/renderer/gpu/index.ts:1993-1995`：

```ts
layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.getLayout()] }),
vertex: {
  module: this.device.createShaderModule({ code: DEFAULT_VERTEX_WGSL }),
```

`packages/gfx/src/renderer/gpu/index.ts:356`：

```ts
private bindGroups = new Map<string, GPUBindGroup>()
```

**整改建议**

1. 缓存 `DEFAULT_VERTEX_WGSL` / `DEFAULT_FRAGMENT_WGSL` 的 `GPUShaderModule` 和 `GPUPipelineLayout`，在 `destroy()` 时清理。
2. 给 `bindGroups` 设置上限（如 256）或 LRU 淘汰；在纹理删除时清理相关条目（与 TEX-11 一起处理）。

**工作量**：S（0.5 天）。

---

### SH-20（P2）`InstancedRenderer` 每帧分配与状态卫生

**现象**

- `flush()` 每次分配 4 个新的 `Float32Array`（`instanced.ts:93-96`），并对每个实例属性调用 `gl.bufferData`（重新分配 GPU 存储，`instanced.ts:128, 134, 140, 146`）。
- 绘制后没有把 `vertexAttribDivisor` 重置为 0，也没有禁用启用的 attribute array（`instanced.ts:123-149`）。这些状态留在默认 VAO 上，可能影响后续使用默认 VAO 的 pass。

**标准**

高频路径应复用 CPU scratch 与 GPU 缓冲区（`bufferSubData`）；绘制后应恢复全局 GL 状态。

**影响**

实例化路径的 GC 压力和上传开销；默认 VAO 状态污染。

**证据**

`packages/gfx/src/renderer/gl/instanced.ts:93-96`：

```ts
const translations = new Float32Array(count * 3)
const rotations = new Float32Array(count * 3)
const scales = new Float32Array(count * 3)
const colors = new Float32Array(count * 4)
```

`packages/gfx/src/renderer/gl/instanced.ts:127-149`（`bufferData` + `vertexAttribDivisor`）。

**整改建议**

1. 复用实例 scratch 数组；预分配 GPU 缓冲区并用 `bufferSubData` 更新。
2. 绘制后把 `vertexAttribDivisor` 重置为 0，禁用临时启用的 attribute array（或使用独立 VAO）。
3. 补充实例化状态恢复测试。

**工作量**：M（1 天）。

---

### SH-21（P2）`drawSealedRun` 用 `skipTonemap` 代替 `depthWrite`

**现象**

`drawSealedRun()` 的阴影判断使用 `shadow && !first.skipTonemap`（`gl/index.ts:1359`），深度写入使用 `if (first.skipTonemap) gl.depthMask(false)`（`gl/index.ts:1471`）。注释写的是“honor the same depthWrite rule as legacy (skip for depthWrite=false)”（`gl/index.ts:1356-1357`），但 `endMesh()` 并不接受 `depthWrite` 参数（`base.ts:1497-1509`），实际用 `skipTonemap` 作为“背景 / 天空盒”的代理。

**标准**

`skipTonemap` 与 `depthWrite` 是两个独立语义；用前者代替后者会让“跳过 tonemap 但仍写深度”或“写 tonemap 但不写深度”的网格行为错误。

**影响**

sealed 网格无法表达 `depthWrite: false`；`skipTonemap: true` 的 sealed 网格会意外关闭深度写入和阴影。

**证据**

`packages/gfx/src/renderer/gl/index.ts:1356-1359`：

```ts
// Shadow map: fast-lane items are opaque world geometry by default;
// honor the same depthWrite rule as legacy (skip for depthWrite=false).
const shadow = this.getShadow()
const shadowActive = shadow && !first.skipTonemap
```

`packages/gfx/src/renderer/gl/index.ts:1471`：

```ts
if (first.skipTonemap) gl.depthMask(false)
```

**整改建议**

1. 给 `endMesh()` 增加 `depthWrite?: boolean` 参数，并纳入 `mergedGroupKey`（已有 bit 5）。
2. 或者明确文档化：sealed 网格的 `skipTonemap` 同时表示“背景 / 不写深度 / 不投阴影”。

**工作量**：S（0.5 天）。

---

### SH-22（P2）`staticBatch` 首帧延迟

**现象**

`transformGroup()` 在首帧缓存未命中时，`buildGroupStreams()` 返回的 `streams` 没有 `staticKey`；`storeStaticStreams()` 只给缓存副本设置 `staticKey`（`base.ts:2028`）。因此首帧 `drawGroup()` 的 `s.staticKey` 为 undefined，不会创建 resident static batch；第二帧缓存命中后才创建。

**标准**

性能优化路径应尽量在首帧生效；首帧多一次上传不是正确性问题。

**影响**

静态组首帧多一次上传，第二帧才进入 resident 路径。

**证据**

`packages/gfx/src/renderer/base.ts:1929-1941`：

```ts
if (items.length > 0 && items.every((it) => it.staticContent === true)) {
  const cached = this.lookupStaticStreams(items, textures, indexedCapable)
  if (cached) {
    this.lastGroupWasStatic = true
    return cached
  }
}
this.lastGroupWasStatic = false
const streams = this.buildGroupStreams(items, textures, indexedCapable)
if (items.length > 0 && items.every((it) => it.staticContent === true)) {
  this.storeStaticStreams(items, textures, indexedCapable, streams)
}
return streams
```

**整改建议**

在 `storeStaticStreams()` 后把 `staticKey` 也设置到返回的 `streams` 上（或直接返回缓存副本），让首帧就创建 resident batch。

**工作量**：S（0.5 天）。

---

### SH-23（P2）`drawSealedRun` 的 `vCount` 包含预留间隙

**现象**

`beginMesh(vertexCap, indexCap)` 按 `vertexCap` 推进 `vertexWatermark`（`base.ts:1395-1398`），`endMesh()` 只封存实际 `vertexCount`（`base.ts:1503-1504`）。如果 `vertexCount < vertexCap`，相邻 sealed mesh 之间存在未使用的间隙。`drawSealedRun()` 计算 `vCount = last.vBase + last.vCount - vBase`（`gl/index.ts:1333`），包含这些间隙，上传时多传未使用顶点。

**标准**

上传范围应尽量紧凑；间隙不影响正确性（索引不会引用它们），但浪费带宽。

**影响**

过度预留容量的生产者会导致额外的顶点上传。

**证据**

`packages/gfx/src/renderer/base.ts:1395-1398`：

```ts
const vBase = this.vertexWatermark
const iBase = this.indexWatermark
this.vertexWatermark += vertexCap
this.indexWatermark += indexCap
```

`packages/gfx/src/renderer/gl/index.ts:1332-1335`：

```ts
const vBase = first.vBase
const vCount = last.vBase + last.vCount - vBase
const iBase = first.iBase
const iCount = last.iBase + last.iCount - iBase
```

**整改建议**

1. 文档说明 `beginMesh` 的 `vertexCap` 应尽量接近实际 `vertexCount`。
2. 或者在 `endMesh` 中记录实际范围，`drawSealedRun` 按实际范围分段上传（复杂，收益有限）。

**工作量**：S（0.5 天，文档为主）。

---

### SH-24（P2）`addShapeInternal` 的变换矩阵拷贝

**现象**

- `addShapeInternal()` 对 `Float32Array` 变换执行 `Array.from(transform)` 再传给 `mat4x4f`（`base.ts:1267-1269`），每次提交分配一个 JS 数组。
- `toMatrixInput()` 对对象形式变换每次创建新的 `Mat4x4f` 并链式乘 5 次（`base.ts:605-616`）。

**标准**

高频提交路径应避免不必要的分配；矩阵应尽量复用。

**影响**

大量形状使用 `Float32Array` 或对象形式变换时，每帧产生大量临时对象，增加 GC 压力。

**证据**

`packages/gfx/src/renderer/base.ts:1267-1269`：

```ts
const transformMatrix = transform instanceof Mat4x4f
  ? transform
  : mat4x4f(transform instanceof Float32Array ? Array.from(transform) : transform)
```

`packages/gfx/src/renderer/base.ts:605-616`：

```ts
function toMatrixInput(transform: Mat4x4f | Float32Array | number[] | TransformInput): Mat4x4f {
  if (transform instanceof Mat4x4f) return transform
  if (transform instanceof Float32Array || Array.isArray(transform)) {
    return Mat4x4f.fromArray(transform)
  }
  return Mat4x4f.identity()
    .multiply(Mat4x4f.translate(transform.tx, transform.ty, transform.tz ?? 0))
    // ... rotateX / rotateY / rotateZ / scale ...
}
```

**整改建议**

1. `mat4x4f` 直接接受 `Float32Array`（避免 `Array.from`）。
2. 对象形式变换复用 scratch 矩阵，或提供 `Mat4x4f.compose` 一次性构造。
3. 补充高频提交的基准测试。

**工作量**：S（0.5 天）。

---

### SH-25（P2）GL 渲染器忽略 `compile()` 返回值与上下文丢失

**现象**

`gl/index.ts:361` 和 `:369` 调用 `this.shader.compile(...)` 但忽略返回值；`ShaderProgram.compile()` 也没有检查 `gl.isContextLost()`。编译失败时后续 `getAttribLocation` 返回 -1，绘制静默无效。

**标准**

着色器编译失败应显式报告；上下文丢失时应跳过 GL 调用。

**影响**

着色器编译失败时难以定位；上下文丢失时可能产生大量 GL 错误。

**证据**

`packages/gfx/src/renderer/gl/index.ts:361, 369`：

```ts
this.shader.compile(DEFAULT_VERTEX_SHADER_ES3, DEFAULT_FRAGMENT_SHADER_ES3)
// ...
this.shader.compile(DEFAULT_VERTEX_SHADER, DEFAULT_FRAGMENT_SHADER)
```

**整改建议**

1. 检查 `compile()` 返回值，失败时抛出 / 记录明确错误。
2. 在 `compile()` 开头检查 `gl.isContextLost()`，丢失时直接返回 false。
3. 补充编译失败测试。

**工作量**：S（0.5 天）。

---

## 4. 有意为之的取舍

以下行为是 gfx 的设计选择，不应当作“标准违规”直接修改；建议在文档中明确说明，并在未来主版本评估是否调整。

| 取舍 | 说明 | 评价 / 建议 |
| --- | --- | --- |
| **CPU 预变换批处理** | 顶点在 CPU 上乘模型矩阵变换到世界坐标，顶点着色器只做 view + projection（`shader.ts:141-151`、`base.ts:2123-2134`）。 | 通用且有效的批处理策略，牺牲 CPU 变换换取更少 draw call 和更简单的 shader。应文档明确 `a_position` 是世界坐标，模型矩阵不在 GPU 应用。 |
| **`mergedGroupKey` 位域** | 把 blend / texture / premultiplied / skipTonemap / depthWrite / normals / sealed / alphaCutoff / fog / speckle 压进 25 位整数（`base.ts:569-587`）。 | 设计合理，位域无重叠。`alphaCutoff` / `speckleStrength` 量化成字节是精度取舍（见下）。 |
| **`alphaCutoff` / `speckleStrength` 字节量化** | `cutoffByteOf` / `speckleByteOf` 把浮点量化到 0..255（`base.ts:590-601`），同字节桶的 item 合并，shader 使用第一个 item 的精确值。 | 可接受的近似（cutoff 误差 ≤ 1/255，speckle 误差 ≤ 0.01）；应在文档中说明量化行为。 |
| **`maxBatchSize = 100000`** | 待处理顶点数达到 10 万时中途 flush（`base.ts:662, 1324-1326`）。 | 合理的内存 / 索引范围保护；会在大场景中把逻辑批次拆成多次 draw，但保持提交顺序。应文档说明。 |
| **sealed 快车道（`beginMesh` / `endMesh`）** | 高频生产者直接写共享暂存数组，`endMesh` 封存为索引网格（`base.ts:1376-1591`）。 | 零拷贝设计，适合骨骼 / 粒子。限制：单纹理、无法线、无 fog / cutoff、`skipTonemap` 兼作背景代理（见 SH-21）。应文档明确这些限制。 |
| **WebGL1 冻结、WebGL2 优先** | WebGL1 走 legacy 路径，WebGL2 使用 VAO / UBO / 多纹理合并（`gl/index.ts:107-110, 597-599`）。 | 工程策略，不是 WebGL 规范要求。WebGL1 仍应保持功能正确（见 SH-03 / SH-11）。 |
| **`u_tex[4]` + `v_texIdx` 多纹理合并** | WebGL2 一次 draw 最多合并 4 张纹理（`shader.ts:389, 445-448`；`gl/index.ts:601-603`）。 | 4 张是 gfx 的实现选择，不是 WebGL2 上限（WebGL2 保证至少 16 个纹理单元）。应文档说明。 |
| **`staticContent` 缓存 + resident static batch** | 静态组缓存变换结果；WebGL2 把静态批次常驻 GPU（`base.ts:1920-2030`；`gl/index.ts:1746-1853`）。 | 合理的性能优化。契约应明确：几何、变换、颜色、逐 item 纹理分配必须稳定（见 SH-10 / TEX-07）。resident 缓存上限 64 条，淘汰最旧条目。 |
| **`InstancedRenderer` 独立路径** | 可选的 WebGL2 实例化渲染器（`instanced.ts`）。 | 合理的进阶方案；当前有顶点数 bug（SH-06）和状态卫生问题（SH-20）。 |
| **默认 `1/1.15` gamma 提升** | 默认 `colorSpace: 'linear'` 在 ACES 后做 `pow(color, 1/1.15)`（`shader.ts:322-324`）。 | 兼容默认值；标准 sRGB 通过 `colorSpace: 'srgb'` 启用（见 COLOR-04）。建议新项目使用 `'srgb'`。 |
| **简化光照模型** | 半球环境光 + Lambert 漫反射（`shader.ts:286-295`），不是完整 PBR（无 GGX / Smith / Schlick）。 | 有意的轻量实现；应文档说明不是物理基于渲染。 |
| **阴影 3x3 PCF + 固定 texel** | `float texel = 8.0 / 2048.0`（`shader.ts:275`），假设 2048 阴影贴图。 | 简化实现；应文档说明或从纹理尺寸推导。 |
| **`skipTonemap` 同时跳过输出传输** | `skipTonemap` 时只 clamp，不做 ACES / gamma / sRGB（`shader.ts:325-327`）。 | 有意设计（天空盒保持原始颜色）；应文档说明“skipTonemap 假设纹理已是输出空间颜色”。 |
| **`addShape` 位置参数 vs `addShapeWith`** | `addShape` 有 16 个位置参数；`addShapeWith` 提供命名选项（`base.ts:1185-1243, 1433-1489`）。 | 位置参数形式易错，但已有命名选项替代；建议新代码使用 `addShapeWith`，并在文档中标注 `addShape` 为兼容 API。 |

---

## 5. 优先整改路线

### P0（立即修复）

1. **SH-01 / CAM-01**：WebGPU 投影矩阵 NDC z 适配（`[-1, 1]` → `[0, 1]`），同步阴影光矩阵与阴影采样映射；补 near / far / 中点 / 2D `z > 0` 测试。这是 WebGPU 3D 渲染正确性的阻塞问题。

### P1（近期修复）

2. **SH-02**：WebGPU 逐 draw uniform（`useLighting` / `useFog` / `useShadow` / `useTexture` / `alphaCutoff`），用逐 draw uniform buffer 或 bind group 变体；补 WebGL / WebGPU 等价测试。
3. **SH-03**：WebGL1 旧分组纳入全部 draw 标志（或复用 `mergedGroupKey` + 单纹理约束）；至少修复 normals 混合导致的 `NaN`。
4. **SH-04**：`mergedGroupKey` 增加 `packedColor` 位，或混合组展开 packed 颜色到 float 流。
5. **SH-05**：`drawSealedRun` 显式设置 `u_useLighting` / `u_useFog` / `u_alphaCutoff` / `u_useTexture`；处理 null 纹理。
6. **SH-06**：修复 `InstancedRenderer` 顶点数计算；补实例化测试。
7. **SH-07**：`flush` 剔除后仍释放 / 过滤被剔除项并重置计数；补 culling 测试。
8. **SH-08**：`ShaderProgram.compile` 失败路径与重编译路径释放 shader / program。
9. **SH-09**：GL / WebGPU `destroy()` 释放 `texCoordBuffer`、`normalBuffer`、`speckleTexture`、`speckleBuffers`。
10. **SH-10 / TEX-07**：`staticSignature` 加入 `item.color` 与逐 item 纹理身份；补静态缓存回归测试。
11. **SH-11 / TEX-03**：修复 `texIndexStale` 全局标志与 sealed 范围的交互；按范围跟踪脏区或始终上传单纹理零值。

### P2（计划修复 / 文档补充）

12. **SH-12**：`ShaderProgram` 缓存 uniform miss；`setUniform` 支持 bool / int / 长度 1，并对不支持长度告警。
13. **SH-13**：WebGL2 `Frame` UBO 绑定检查 `compile()` 返回值与 `INVALID_INDEX`。
14. **SH-14**：法线使用逆转置矩阵（或文档说明非均匀缩放限制）。
15. **SH-15**：文档化 `vertexColors` 的 RGB 格式与 alpha 来源。
16. **SH-16**：`translationOnly` 检查补全矩阵底行。
17. **SH-17**：静态缓存 LRU 淘汰；签名哈希化。
18. **SH-18**：删除 `lastGroupWasStatic` 死代码；更新 `FRAME_FIELDS` 注释。
19. **SH-19**：WebGPU 缓存 shader module / pipeline layout；限制 `bindGroups` 缓存。
20. **SH-20**：`InstancedRenderer` 复用 scratch / `bufferSubData`；重置 attrib divisor / array。
21. **SH-21**：`endMesh` 增加 `depthWrite` 或文档说明 `skipTonemap` 代理语义。
22. **SH-22**：`staticBatch` 首帧设置 `staticKey`，让 resident 路径首帧生效。
23. **SH-23**：文档说明 `beginMesh` 预留容量与 `vCount` 间隙。
24. **SH-24**：避免 `Float32Array` 变换的 `Array.from` 拷贝；对象形式变换复用矩阵。
25. **SH-25**：检查 `compile()` 返回值与 `isContextLost()`。

---

## 附：合规项（无需修改）

- **GLSL ES 1.00 / 3.00 语法**：`DEFAULT_VERTEX_SHADER` / `DEFAULT_FRAGMENT_SHADER` 使用 `attribute` / `varying` / `gl_FragColor` / `texture2D`；`DEFAULT_VERTEX_SHADER_ES3` / `DEFAULT_FRAGMENT_SHADER_ES3` 使用 `#version 300 es`、`in` / `out`、`out vec4 fragColor`、`texture()`；片元着色器均声明 `precision mediump float;`（`shader.ts:152-541`）。
- **`Frame` UBO std140 布局**：`layout(std140) uniform Frame { mat4 u_view; mat4 u_projection; };` 为 128 字节；`frameData` 为 `Float32Array(32)`，view 在偏移 0、projection 在偏移 16 个 float（64 字节），与 std140 一致（`shader.ts:349-352`；`gl/index.ts:122, 364, 1732-1733`）。
- **`u_tex[4]` 采样器数组**：`uniform sampler2D u_tex[4]` 通过 `uniform1iv` 绑定到纹理单元 0..3；片元着色器使用常量索引的展开 if 链，符合 GLSL ES 3.00 禁止动态采样器数组索引的规则（`shader.ts:389, 445-448`；`gl/index.ts:403`）。
- **`flat` varying**：ES 3.00 顶点 `flat out int v_texIdx` 与片元 `flat in int v_texIdx` 匹配；WGSL 使用 `@interpolate(flat)`（`shader.ts:359, 387`；`gpu/shaders.ts:187, 215`）。
- **WGSL 入口与绑定**：`@vertex` / `@fragment`、`@builtin(position)`、`@location(n)`、`@group(0) @binding(n)` 均符合 WGSL 规范；`textureSampleLevel` 用于非一致控制流分支，`textureLoad` 用于不可过滤的 `r32float` 阴影贴图，`textureSample` 用于一致控制流的 speckle 采样（`gpu/shaders.ts:167-324`）。
- **WGSL uniform 布局**：`FRAME_LAYOUT` 的 304 字节布局符合 WGSL uniform 地址空间对齐（`vec3` 16 字节对齐、`mat4x4` 16 字节对齐、总大小 16 的倍数）；`Uniforms` 结构体成员顺序与偏移一致（`gpu/shaders.ts:45-73, 131-155`）。
- **`mergedGroupKey` 位域**：blend（bit 0-1）、texture（bit 2）、premultiplied（bit 3）、skipTonemap（bit 4）、depthWrite（bit 5）、normals（bit 6）、sealed（bit 7）、alphaCutoff（bit 8-15）、fog（bit 16）、speckle（bit 17-24）无重叠，共 25 位，适合 32 位整数（`base.ts:569-587`）。
- **WebGL2 VAO / VBO / UBO 用法**：VAO 捕获属性指针与元素缓冲绑定；`bufferData` 预分配 + `bufferSubData` 填充；绘制后 `bindVertexArray(null)`；`Frame` UBO 通过 `uniformBlockBinding` + `bindBufferBase` 绑定（`gl/index.ts:359-367, 1577-1635, 1875-1926`）。
- **WebGL2 索引绘制**：`drawElements(gl.TRIANGLES, totalIndices, gl.UNSIGNED_INT, 0)` 使用 WebGL2 核心的 `UNSIGNED_INT` 索引；WebGL1 路径 `indexedCapable=false`，走 `drawArrays`，不依赖 `UNSIGNED_INT`（`gl/index.ts:1709-1715`）。
- **混合因子**：批量路径 normal / additive / multiply / screen 的 RGB / alpha 因子与标准方程一致；预乘 alpha 时 `srcRgb = ONE` 切换正确（`gl/index.ts:1500-1524`；`gpu/index.ts:91-98, 1979`）。
- **深度写入**：`depthWrite === false` 的组在绘制期间 `depthMask(false)`，绘制后恢复 `depthMask(true)`（`gl/index.ts:1698-1699, 1722`）。
- **sealed run 索引偏移**：`drawElements(..., iBase * 4)` 使用正确的字节偏移，避免读取元素缓冲起始处的旧索引（`gl/index.ts:1478`）。
- **WebGPU 管线状态**：`topology: 'triangle-list'`、`cullMode: 'none'`、`depthCompare: 'less-equal'`、`depth32float`、blend 因子与 GL 一致；顶点缓冲布局的 `arrayStride` / `format` / `shaderLocation` 与 WGSL `VsIn` 匹配（`gpu/index.ts:1994-2054`）。
- **WebGPU 绑定布局**：uniform（binding 0）、`u_tex0..3`（1..4）、sampler（5）、shadowMap（6，`unfilterable-float`）、speckle（7）与 WGSL 声明一致（`gpu/index.ts:1936-1967`；`gpu/shaders.ts:157-164`）。
- **实例化 API**：`drawArraysInstanced` 与 `vertexAttribDivisor` 是 WebGL2 核心；`InstancedRenderer` 仅在 `'drawArraysInstanced' in gl` 时创建（`gl/index.ts:454`；`instanced.ts:131-152`）。
