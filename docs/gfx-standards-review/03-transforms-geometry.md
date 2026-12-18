# @rasenjs/gfx 标准合规审查：变换栈、场景树与几何生成

- **审查对象**：`packages/gfx/src` 的变换栈、场景树遍历、2D/3D 图元几何生成、批处理变换与 GL 剔除/绕序策略
- **审查日期**：2026-12-17
- **审查原则**：以行业标准（OpenGL/WebGL 绕序与剔除、标准变换合成 `T·R·S`、列主序矩阵、标准三角化/索引几何、描边渲染约定、组透明度合成）为第一参考；gfx 是其中一种实现。区分「实际缺陷」「有文档的简化」「有意的设计取舍」。
- **不在本次范围**：着色器语言细节、纹理采样/压缩、响应式系统、相机投影矩阵的 NDC z 适配（见 `01-pipeline-coords.md`）。

---

## 1. 范围

已阅读并核对的源码：

| 文件 | 行数 | 关注点 |
|---|---:|---|
| `packages/gfx/src/transform-stack.ts` | 184 | `TransformStack.push/pop/snapshot`、`localMatrix` 闭式解、分解字段与矩阵双轨 |
| `packages/gfx/src/node.ts` | 421 | `GfxNode` 父子关系、前序遍历、`toMatrix`、`bounds` 契约 |
| `packages/gfx/src/components/2d/group.ts` | 152 | `pushTransform → drawChildren → popTransform`、`opacity`/`visible` 短路 |
| `packages/gfx/src/components/2d/rect.ts` | 163 | 矩形几何、缓存、`finalTransform`、`getBounds` |
| `packages/gfx/src/components/2d/circle.ts` | 166 | 三角扇圆、`segments`、缓存 |
| `packages/gfx/src/components/2d/arc.ts` | 182 | 扇形弧、角度范围、缓存 |
| `packages/gfx/src/components/2d/ring.ts` | 168 | 圆环（每段 2 三角形）、内外半径 |
| `packages/gfx/src/components/2d/star.ts` | 172 | 星形（中心扇）、`numPoints` |
| `packages/gfx/src/components/2d/polygon.ts` | 231 | 正多边形/自定义点、质心归一化、缓存 |
| `packages/gfx/src/components/2d/wedge.ts` | 173 | 楔形、`rotation` 起始角 |
| `packages/gfx/src/components/2d/ellipse.ts` | 174 | 椭圆三角扇 |
| `packages/gfx/src/components/2d/line.ts` | 160 | 线段四边形、零长度、绕序 |
| `packages/gfx/src/components/2d/arrow.ts` | 172 | 箭头（杆 + 头）、零长度保护、变换 |
| `packages/gfx/src/components/3d/primitives/box.ts` | 185 | 立方体 6 面绕序、法线、UV |
| `packages/gfx/src/components/3d/primitives/mesh.ts` | 213 | 自定义网格、索引/非索引 |
| `packages/gfx/src/components/3d/primitives/billboard.ts` | 169 | 公告板四边形绕序、UV 原点、`mode` |
| `packages/gfx/src/components/3d/primitives/skybox.ts` | 137 | 天空球绕序、模块级缓存 |
| `packages/gfx/src/components/3d/primitives/material.ts` | 272 | 材质几何、`interleave`、deps |
| `packages/gfx/src/components/3d/voxel/voxel.ts` | 300+ | 体素面绕序、UV 图集、射线检测 |
| `packages/gfx/src/renderer/base.ts` | 2238 | `toMatrixInput`、`computeItemBounds`、`transformGroup`、顶点/法线/颜色打包 |
| `packages/gfx/src/renderer/gl/index.ts` | 2131 | `activateDepth` 剔除策略、材质 pass 剔除、`applyMaterialBlend`、draw 调用 |
| `packages/gfx/src/camera.ts` | 183 | 2D 正交相机（中心原点、y 向上） |
| `packages/gfx/src/utils.ts` | — | `parseColor` alpha 范围 |
| `packages/gfx/src/types.ts` | — | `Transform2DProps`、`CommonDrawProps` |
| `packages/math/src/mat4x4.ts` | — | `translate/rotateX/rotateY/rotateZ/scale/multiply` 约定 |

---

## 2. 结论摘要

| ID | 级别 | 问题 | 标准依据 | gfx 现状 | 建议 |
|---|---|---|---|---|---|
| T-01 | **P1** | 2D 组件忽略 `transform.matrix`，用分解字段重建变换 | 变换合成应为 `M_world = M_parent · M_local`；分解字段无法表达剪切/非均匀缩放后的旋转 | `rect.ts:113-133` 等 10 个 2D 组件用 `transform.tx/rotationZ/scaleX...` 重建 `finalTransform` | 2D 组件改用 `transform.matrix.multiply(localMatrix(...))`，或至少用矩阵变换局部顶点 |
| T-02 | **P1** | `wedge` 双重应用 `rotation` | 组件自身旋转只应作用一次 | `wedge.ts:33-34` 把 `rotation` 当起始角，`wedge.ts:143` 又加到 `rotationZ` | 几何起始角固定为 0，仅由 `finalTransform.rotationZ` 施加旋转；或反之 |
| T-03 | **P1** | `polygon` 自定义点平移后质心缓存陈旧 | 几何缓存失效条件必须覆盖所有影响输出的输入 | `polygon.ts:168-173` 仅在 `needsRegen` 时更新 `cachedCenterX/Y`；`polygon.ts:183-184` 使用旧质心 | 每次 draw 都从当前 `points` 计算质心，或把质心纳入缓存键 |
| T-04 | **P1** | `box` / `voxel` 的 ±Y 面绕序反向 | OpenGL/WebGL 默认 CCW 为正面；面法线应与绕序一致 | `box.ts:51-52`、`voxel.ts:89,95` 顶/底面三角形法线与面法线点积为 -1 | 交换 ±Y 面四角的顺序（或交换三角形顶点顺序） |
| T-05 | **P1** | GL 后端以错误的 lookAt 绕序结论全局禁用 `GL_CULL_FACE` | `lookAt` 是刚体变换（det=+1），不翻转绕序；剔除默认关闭是 GL 默认，但理由必须正确 | `renderer/gl/index.ts:566-575` 注释称 lookAt 镜像绕序并 `gl.disable(gl.CULL_FACE)` | 修正注释；按需在批处理路径启用剔除（需先修 T-04/T-12） |
| T-06 | **P1** | `line` 零长度除零产生 NaN 顶点 | 退化输入必须安全处理 | `line.ts:25-27` 直接除以 `len`；`arrow.ts:32` 有 `len === 0` 保护 | 加 `if (len === 0) return new Float32Array(0)` |
| T-07 | P2 | 2D 组件声明但未实现的属性 | 公开 API 属性应生效或明确标注不支持 | `stroke`/`lineWidth`（rect/circle/arc/star/polygon/wedge/ellipse）、`cornerRadius`（rect/polygon）、`closed`（polygon）、`z2`（line）、`unlit`（billboard） | 实现描边/圆角/闭合，或从类型与 deps 中移除并文档说明 fill-only |
| T-08 | P2 | `arrow` 忽略自身 `rotation`/`scaleX`/`scaleY` | 组件变换属性应一致生效 | `arrow.ts:139-149` 的 `finalTransform` 未叠加自身旋转/缩放；deps 也未包含 | 与其它 2D 组件一致地叠加，并加入 deps |
| T-09 | P2 | 响应式依赖缺失 | 依赖追踪必须覆盖所有读取的响应式属性 | `billboard.ts:119` 读 `mode` 但 deps 无；`skybox.ts:132` deps 返回原始 props 未 `unref`；`material.ts:249-270` 缺编译期属性 | 补齐 deps；`skybox` 用 `unref` |
| T-10 | P2 | `opacity`/alpha 未 clamp 到 `[0,1]` | 颜色/透明度应在合法范围；混合因子超出范围行为未定义 | `transform-stack.ts:161` 直接相乘；`utils.ts:76` `parseColor` 不 clamp；`base.ts:2172` `(c.a * 255) \| 0` 可回绕 | 在 `push`/`parseColor`/打包处 clamp |
| T-11 | P2 | `segments`/`numPoints` 未校验 | 几何生成应对非法参数安全 | `circle.ts:22`、`arc.ts:40`、`ring.ts:33`、`star.ts:35` 负数 `new Float32Array(negative)` 抛 RangeError；<3 退化 | clamp 到最小值（圆/弧 ≥3，星 ≥2） |
| T-12 | P2 | 2D 几何绕序不一致 | 同一渲染管线内的图元应统一 CCW | `line.ts:29-36`、`arrow.ts:41-63` 为 CW；`arc`/`wedge` 负角度为 CW；`polygon` 自定义点不归一化；`ring` inner>outer 翻转；`rect` 负宽高翻转 | 统一生成 CCW；对自定义点/负参数做归一化或文档约束 |
| T-13 | P2 | 法线用模型矩阵 3×3 变换，而非逆转置 | 非均匀缩放下法线应用 `inverse-transpose` | `renderer/base.ts:2147-2149` 直接用 `m[0..10]`；注释承认 “Good enough for uniform-ish scales” | 计算逆转置 3×3，或在 shader 中用 `transpose(inverse(mat3(model)))` |
| T-14 | P2 | `GfxNode.bounds` 契约与 2D `getBounds` 不一致 | 文档契约应与实现一致 | `node.ts:144` 写 “world coordinates”；2D `getBounds` 返回局部坐标且不含自身旋转/缩放；批量渲染器不读 `node.bounds` | 统一为局部坐标并改文档，或让 `getBounds` 应用变换；明确 `bounds` 的消费者 |
| T-15 | P2 | `TransformStack.snapshot()` 浅拷贝共享 `matrix` | 文档承诺“可修改副本”则必须深拷贝可变字段 | `transform-stack.ts:176-178` `{ ...this.current }` 共享 `matrix` 引用 | 文档改为只读，或克隆 `matrix` |
| T-16 | P2 | 细节不一致 | 缓存键/边界应与实际绘制一致 | `rect.ts:147,159` 重复 `unref(props.z)`；`star.ts:73`/`wedge.ts:71` `getBounds` 忽略声明的 `lineWidth`；`rect.ts:56` `getBounds` 计入未绘制的 `lineWidth`；`polygon.ts:23` `cornerRadius` 不在 deps；`line.ts:45` `z2` 不在 deps | 清理重复项；边界与绘制保持一致；补齐 deps |
| T-17 | P2 | `skybox` 模块级球体缓存多实例抖动 | 缓存应按实例或按参数键 | `skybox.ts` 模块级 `cachedSphere` 只存一个半径 | 按半径做 Map 缓存，或改为实例级缓存 |
| T-18 | P2 | `material` `interleave` 假设属性数组长度与顶点数一致 | 健壮性：越界读取产生 `NaN` | `material.ts` 交错时按顶点数读取各属性数组 | 校验长度或按 `Math.min` 截断 |

---

## 3. 详细发现

### T-01（P1）2D 组件忽略 `transform.matrix`，用分解字段重建变换

**现象**：所有 2D 组件（`rect`、`circle`、`arc`、`ring`、`star`、`polygon`、`wedge`、`ellipse`、`line`、`arrow`）在 `draw` 中读取 `node.getCurrentTransform()` 后，不使用 `transform.matrix`，而是用 `transform.tx/ty/tz/rotationX/rotationY/rotationZ/scaleX/scaleY/scaleZ` 重新拼出 `finalTransform`，再交给 `node.addShape`。`TransformStack.push` 的分解字段只支持 2D 快速路径：父级 `rotationX/rotationY` 不参与子平移，父级非均匀缩放与子旋转的组合也与矩阵乘法不一致。

**标准**：场景图的正确合成是 `M_world = M_parent · M_local`（列向量、列主序）。分解字段（TRS）只有在没有剪切、且旋转顺序固定时才与矩阵等价；父级非均匀缩放 + 子旋转会产生剪切，无法用 TRS 表示。

**影响**：父 group 非均匀缩放（如 `scaleX: 2, scaleY: 1`）且子节点旋转 45° 时，子节点位置/形状与标准矩阵结果不同。数值验证：子节点位于原点、旋转 45°，其局部点 `(1,0)` 在父缩放 `(2,1)` 下，精确矩阵 `S(2,1)·R(45°)` 给出 `(1.414, 0.707)`，分解字段 `R(45°)·S(2,1)` 给出 `(1.414, 1.414)`。父级 `rotationX/rotationY` 对子平移也完全不生效。2D 场景中非均匀缩放 + 旋转是常见组合（UI 卡片、图标、动画），因此这是实际可见的错误。

**证据**：`packages/gfx/src/components/2d/rect.ts:113-133`

```ts
const transform = node.getCurrentTransform()
// ...
const cos = Math.cos(transform.rotationZ)
const sin = Math.sin(transform.rotationZ)
const rotatedX = x * cos - y * sin
const rotatedY = x * sin + y * cos

const finalTransform = {
  tx: transform.tx + rotatedX * transform.scaleX,
  ty: transform.ty + rotatedY * transform.scaleY,
  tz: transform.tz + z * transform.scaleZ,
  rotationX: transform.rotationX,
  rotationY: transform.rotationY,
  rotationZ: transform.rotationZ + rotation,
  scaleX: transform.scaleX * scaleX,
  scaleY: transform.scaleY * scaleY,
  scaleZ: transform.scaleZ
}
```

`packages/gfx/src/transform-stack.ts:145-152` 的分解字段同样只使用 `parent.rotationZ` 与 `parent.scaleX/Y`：

```ts
const cos = Math.cos(parent.rotationZ)
const sin = Math.sin(parent.rotationZ)
const rotatedX = tx * cos - ty * sin
const rotatedY = tx * sin + ty * cos

this.current = {
  tx: parent.tx + rotatedX * parent.scaleX,
  ty: parent.ty + rotatedY * parent.scaleY,
  // ...
}
```

**整改建议**：
1. 2D 组件改用 `transform.matrix.multiply(localMatrix({ tx: x, ty: y, tz: z, rotationZ: rotation, scaleX, scaleY }))` 生成 `finalTransform`（或直接传矩阵给 `addShape`），与 3D 组件（`box.ts`/`mesh.ts`/`material.ts`）保持一致。
2. 若保留分解字段作为 2D 快速路径，至少在文档中明确“父级非均匀缩放 + 子旋转”不受支持，并在 `TransformStack.push` 注释中标注。
3. 补一个回归测试：父 group `scaleX: 2, scaleY: 1`，子 rect `rotation: π/4`，断言顶点位置与矩阵乘法一致。

**工作量**：中（10 个 2D 组件 + 测试，约 1–2 天）。

---

### T-02（P1）`wedge` 双重应用 `rotation`

**现象**：`createWedgeGeometry` 把 `rotation` 当作起始角（`startAngle = rotation`），而 `draw` 又把 `rotation` 加到 `finalTransform.rotationZ`。结果楔形的实际起始角是 `transform.rotationZ + 2 * rotation`。

**标准**：组件自身的 `rotation` 属性应只施加一次；几何生成与变换合成不应重复表达同一旋转。

**影响**：任何 `rotation !== 0` 的 `wedge` 都会旋转两倍角度。例如 `rotation: 90°` 实际从 180° 开始。`arc` 没有这个问题（`arc` 用 `startAngle/endAngle`，`rotation` 只进 `finalTransform`）。

**证据**：`packages/gfx/src/components/2d/wedge.ts:33-34`

```ts
const startAngle = rotation
const endAngle = rotation + angle
```

`packages/gfx/src/components/2d/wedge.ts:143`

```ts
rotationZ: transform.rotationZ + rotation,
```

**整改建议**：二选一：
- 几何起始角固定为 0（`createWedgeGeometry(..., 0, segments)`），旋转只由 `finalTransform.rotationZ` 施加；或
- 几何使用 `rotation` 作为起始角，`finalTransform.rotationZ` 不再加 `rotation`。

推荐第一种，与 `arc`/`rect` 等组件一致。补测试：`rotation: π/2` 的楔形顶点应落在 `[π/2, π/2 + angle]`。

**工作量**：小（1 处改动 + 测试，约 0.5 天）。

---

### T-03（P1）`polygon` 自定义点平移后质心缓存陈旧

**现象**：`polygon` 对自定义 `points` 做质心归一化：`calculatePoints` 返回 `normalizedPoints`（相对质心）和 `centerX/centerY`。`draw` 中只有当 `needsRegen` 为真时才更新 `cachedCenterX/Y`。`needsRegen` 只比较归一化后的 `cachedPoints` 与当前 `points` 的差值——如果用户把所有点整体平移 `(dx, dy)`，归一化后的点完全相同，`needsRegen` 为 false，`cachedCenterX/Y` 保持旧值。随后 `posX = cachedCenterX + x` 使用旧质心，图形不会跟随点平移。

**标准**：几何缓存的失效条件必须覆盖所有影响最终输出的输入；质心是输出的一部分，必须随输入更新。

**影响**：自定义多边形整体平移时，渲染位置停留在旧质心；只有改变点形状（触发 `needsRegen`）才会更新。这是可见的正确性 bug。

**证据**：`packages/gfx/src/components/2d/polygon.ts:168-173`

```ts
if (needsRegen) {
  cachedGeometry = createPolygonGeometry(points, 0)
  cachedPoints = points.map(p => ({ x: p.x, y: p.y }))
  cachedCenterX = centerX
  cachedCenterY = centerY
}
```

`packages/gfx/src/components/2d/polygon.ts:183-184`

```ts
const posX = (sides !== undefined ? x : cachedCenterX + x)
const posY = (sides !== undefined ? y : cachedCenterY + y)
```

**整改建议**：每次 `draw` 都从当前 `points` 计算质心（O(n)，n 通常很小），或把 `centerX/centerY` 纳入缓存键；`cachedGeometry` 仍可复用（归一化点未变时几何确实不变）。补测试：平移所有点后断言 `posX/posY` 更新。

**工作量**：小（约 0.5 天）。

---

### T-04（P1）`box` / `voxel` 的 ±Y 面绕序反向

**现象**：`box.ts` 的 `FACES` 注释写 “4 corners (CCW seen from outside)”，但 `+Y`（顶面）和 `-Y`（底面）的四角顺序从外侧看是 CW。`voxel.ts` 的 `FACES` 同样。数值验证：顶面三角形 `(v0, v1, v2)` 的几何法线与面法线 `(0,1,0)` 点积为 `-1`；底面同理。

**标准**：OpenGL/WebGL 默认 `gl.frontFace(gl.CCW)`，即从外侧看逆时针为正面；`gl.cullFace(gl.BACK)` 会剔除 CW 面。面法线应与绕序一致（右手定则）。

**影响**：默认批处理路径关闭剔除（`renderer/gl/index.ts:575`），所以当前不显现；但材质 pass 支持 `cull: 'back'`（`renderer/gl/index.ts:982-986`），此时 `box`/`voxel` 的顶面和底面会被剔除，出现“盒子上下漏空”。未来若在批处理路径启用剔除，同样会暴露。

**证据**：`packages/gfx/src/components/3d/primitives/box.ts:51-52`

```ts
{ normal: [0, 1, 0], corners: [[-0.5, 0.5, -0.5], [0.5, 0.5, -0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]] },
{ normal: [0, -1, 0], corners: [[-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, -0.5, -0.5], [-0.5, -0.5, -0.5]] },
```

`packages/gfx/src/components/3d/voxel/voxel.ts:89,95` 同样的四角顺序。

**整改建议**：交换 ±Y 面四角顺序（例如顶面改为 `[[-0.5,0.5,0.5],[0.5,0.5,0.5],[0.5,0.5,-0.5],[-0.5,0.5,-0.5]]`），并同步调整 `voxel.ts` 的 UV 数组以保持贴图方向。补测试：对 6 个面计算 `(v1-v0)×(v2-v0)` 与 `normal` 的点积，断言全部 > 0。

**工作量**：小（2 个文件 + 测试，约 0.5 天）。

---

### T-05（P1）GL 后端以错误的 lookAt 绕序结论全局禁用 `GL_CULL_FACE`

**现象**：`activateDepth()` 的注释称 “the lookAt view matrix mirrors winding order, so the classic CCW-front convention flips and visible faces get culled”，因此 `gl.disable(gl.CULL_FACE)`。但标准 `lookAt` 是刚体变换（旋转 + 平移），旋转部分行列式为 `+1`，不会镜像绕序；透视/正交投影也不改变屏幕空间绕序（只做缩放/平移/透视除法，det > 0）。数值验证：`lookAt` 旋转矩阵 det = +1，CCW 三角形经 view/projection 后仍为 CCW。

**标准**：OpenGL/WebGL 默认 `CULL_FACE` 关闭、`frontFace` 为 `CCW`；剔除是可选优化，不是默认行为。启用剔除的前提是几何绕序正确（见 T-04/T-12）。

**影响**：当前行为（不剔除）与 GL 默认一致，渲染结果正确；但注释给出了错误的理由，会误导后续维护者。若未来有人“修正”注释并启用剔除，`box`/`voxel` 的 ±Y 面和 `line`/`arrow` 会消失。此外，关闭剔除意味着背面三角形仍被光栅化，带来不必要的片元开销。

**证据**：`packages/gfx/src/renderer/gl/index.ts:566-575`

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

**整改建议**：
1. 修正注释：说明“批处理路径默认不剔除，因为 2D 图元绕序不统一（T-12）且部分 3D 面绕序有误（T-04）；材质 pass 按 draw 的 `cull` 字段启用剔除”。
2. 在 T-04/T-12 修复后，考虑为 3D 批处理路径提供可选的 `culling` 开关（已有 `culling` 选项用于视锥剔除，注意区分“视锥剔除”与“背面剔除”）。
3. 材质 pass 的 `cull: 'back'` 已按 draw 启用/恢复（`renderer/gl/index.ts:982-986,1144`），这部分是合规的。

**工作量**：小（注释 + 可选开关，约 0.5 天；启用剔除需先完成 T-04/T-12）。

---

### T-06（P1）`line` 零长度除零产生 NaN 顶点

**现象**：`createLineGeometry` 计算 `len = Math.sqrt(dx*dx + dy*dy)` 后直接 `nx = -dy / len * thickness / 2`。当 `x1 === x2 && y1 === y2` 时 `len === 0`，`nx/ny` 为 `NaN`，6 个顶点全部为 `NaN`。`arrow.ts:32` 有 `if (len === 0) return new Float32Array(0)` 保护，`line.ts` 没有。

**标准**：退化输入（零长度线段）必须安全处理，不能向 GPU 提交 `NaN` 顶点。

**影响**：`NaN` 顶点进入批处理：`computeItemBounds` 的 min/max 比较对 `NaN` 全部为 false，边界保持 `Infinity/-Infinity`，随后 AABB 计算产生 `NaN`/`Infinity`；视锥剔除结果不可预测，GPU 可能丢弃三角形或产生驱动相关伪影。零长度线段在动画插值、拖拽起点等场景很常见。

**证据**：`packages/gfx/src/components/2d/line.ts:25-27`

```ts
const len = Math.sqrt(dx * dx + dy * dy)
const nx = -dy / len * thickness / 2
const ny = dx / len * thickness / 2
```

**整改建议**：在计算 `nx/ny` 前加 `if (len === 0) return new Float32Array(0)`（与 `arrow.ts` 一致）。补测试：`x1 === x2 && y1 === y2` 时返回空数组且不抛错。

**工作量**：小（约 0.25 天）。

---

### T-07（P2）2D 组件声明但未实现的属性

**现象**：多个 2D 组件的 props 类型和 `deps` 中声明了 `stroke`、`lineWidth`、`cornerRadius`、`closed`、`z2`、`unlit`，但 `draw` 只处理 `fill`（`line`/`arrow` 用 `stroke` 作为颜色）。具体：
- `rect.ts:40,153`：`cornerRadius` 声明并在 deps，但 `createRectGeometry` 不生成圆角。
- `rect.ts:37-38`、`circle.ts:47-48`、`arc.ts:19-20`、`star.ts:20-21`、`polygon.ts:19-20`、`wedge.ts:18-19`、`ellipse.ts:19-20`：`stroke`/`lineWidth` 声明，但 `draw` 只画填充；`getBounds` 却把 `lineWidth` 计入边界（`rect.ts:56`、`circle.ts:67`、`arc.ts:76`、`ellipse.ts:71`、`polygon.ts:91`），`star.ts:73`/`wedge.ts:71` 又忽略 `lineWidth`。
- `polygon.ts:22,223`：`closed` 声明并在 deps，但 `createPolygonGeometry` 总是闭合（`(i+1) % points.length`）。
- `line.ts:45`：`z2` 声明但未使用，也不在 deps。
- `billboard.ts:44`：`unlit` 声明但未使用。

**标准**：公开 API 的属性应生效，或明确标注“不支持/仅保留”。fill-only 2D 组件是 gfx 的有意取舍（见第 4 节），但“声明了却静默无效”的属性会误导调用方。

**影响**：用户设置 `stroke: '#fff', lineWidth: 2` 期望描边，实际只得到填充；`getBounds` 却按描边扩大了边界，导致视锥剔除/布局计算偏大。`cornerRadius` 被忽略，圆角矩形退化为直角矩形。

**证据**：`packages/gfx/src/components/2d/rect.ts:36-41`

```ts
fill?: MaybeRef<string>
stroke?: MaybeRef<string>
lineWidth?: MaybeRef<number>
cornerRadius?: MaybeRef<number | number[]>
```

`packages/gfx/src/components/2d/rect.ts:113-133` 的 `draw` 只读取 `fill`，没有 `stroke`/`cornerRadius` 分支。

**整改建议**：
1. 短期：从类型和 deps 中移除未实现的属性，或在 JSDoc 中明确标注 `@deprecated`/“not implemented”；`getBounds` 不再计入未绘制的 `lineWidth`。
2. 中期：实现描边（标准做法是生成独立的描边几何——线段四边形/圆环带，因为 WebGL 没有原生 stroke 图元，且 `gl.lineWidth` 在多数平台被限制为 1），实现 `cornerRadius`（圆角矩形三角化）和 `closed`（开放折线）。
3. 补测试：设置 `stroke` 后断言绘制了描边几何（或断言属性被忽略并有文档）。

**工作量**：短期小（0.5 天）；完整实现描边/圆角中（2–3 天）。

---

### T-08（P2）`arrow` 忽略自身 `rotation`/`scaleX`/`scaleY`

**现象**：`arrow.ts` 的 `finalTransform` 直接复制 `groupTransform.rotationZ/scaleX/scaleY`，没有叠加组件自身的 `rotation`/`scaleX`/`scaleY`；`deps` 也没有包含这三个属性。其它 2D 组件（`rect`/`circle`/`arc`/`star`/`polygon`/`wedge`/`ellipse`/`line`）都会叠加。

**标准**：同一类组件的变换属性语义应一致。

**影响**：给 `arrow` 设置 `rotation` 或 `scaleX/scaleY` 无效，且不会触发重绘。用户需要把旋转/缩放放到父 `group` 上才能生效。

**证据**：`packages/gfx/src/components/2d/arrow.ts:139-149`

```ts
const finalTransform = {
  tx: groupTransform.tx + rotatedX * groupTransform.scaleX,
  ty: groupTransform.ty + rotatedY * groupTransform.scaleY,
  tz: groupTransform.tz + z * groupTransform.scaleZ,
  rotationX: groupTransform.rotationX,
  rotationY: groupTransform.rotationY,
  rotationZ: groupTransform.rotationZ,
  scaleX: groupTransform.scaleX,
  scaleY: groupTransform.scaleY,
  scaleZ: groupTransform.scaleZ
}
```

`packages/gfx/src/components/2d/arrow.ts:159-171` 的 deps 只有 `x1/y1/z/x2/y2/fill/stroke/lineWidth/arrowSize/visible/opacity`。

**整改建议**：与 `line.ts` 一致，读取 `rotation`/`scaleX`/`scaleY` 并叠加到 `finalTransform`，同时加入 deps。补测试：`rotation: π/2` 时箭头方向旋转 90°。

**工作量**：小（约 0.5 天）。

---

### T-09（P2）响应式依赖缺失

**现象**：
- `billboard.ts:119` 读取 `unref(props.mode)`，但 `deps`（`billboard.ts:156-167`）没有 `mode`。切换 `'vertical'`/`'full'` 不会触发重绘。
- `skybox.ts:132` 的 `deps: () => [props.texture, props.radius, props.position]` 直接返回原始 props，没有 `unref`。如果这些是响应式 getter，依赖追踪可能失效或比较的是函数引用。
- `material.ts:249-270` 的 deps 缺少编译期属性：`vertex`、`fragment`、`wgsl`、`attributes`、`uniforms`、`samplers`、`blend`、`transparent`、`depthWrite`、`depthTest`、`cull`。修改这些属性不会触发材质重建。

**标准**：响应式系统的依赖追踪必须覆盖所有在渲染中读取的响应式属性；否则更新不会传播。

**影响**：运行时切换 `billboard.mode`、`skybox` 的响应式纹理/半径、`material` 的着色器/混合/剔除设置时，画面不更新，直到其它属性变化触发重绘。

**证据**：`packages/gfx/src/components/3d/primitives/billboard.ts:156-167`

```ts
deps: () => [
  unref(props.x),
  // ...
  unref(props.blendMode),
],
```

`packages/gfx/src/components/3d/primitives/skybox.ts:132`

```ts
deps: () => [props.texture, props.radius, props.position],
```

**整改建议**：补齐 deps；`skybox` 改为 `unref(props.texture)` 等；`material` 把编译期属性加入 deps（或明确文档说明“着色器/管线属性仅在挂载时读取，变更需重新挂载”）。补测试：修改 `mode`/`radius`/`blend` 后断言重绘。

**工作量**：小（约 0.5 天）。

---

### T-10（P2）`opacity`/alpha 未 clamp 到 `[0,1]`

**现象**：`TransformStack.push` 直接 `opacity: parent.opacity * opacity`（`transform-stack.ts:161`），没有 clamp；2D 组件 `color.a *= finalOpacity` 也没有 clamp；`parseColor`（`utils.ts:76`）不 clamp alpha；批处理打包路径 `(c.a * 255) | 0`（`base.ts:2172`）在 `a > 1` 时可能超过 255 并回绕（`| 0` 对 >255 的值取模 256 的低位，例如 `1.5 * 255 = 382.5 | 0 = 382`，写入 `Uint8Array` 时变成 `126`）。

**标准**：颜色/透明度应在 `[0,1]`；混合因子超出范围时 GL 行为未定义（`SRC_ALPHA` 等因子会被 clamp 到 `[0,1]`，但 CPU 端打包/比较会出错）。

**影响**：嵌套 group 的 opacity 乘积 > 1（例如父 2、子 1）或颜色 alpha > 1 时，float 路径可能过亮，packed 路径可能回绕成低 alpha，出现闪烁/透明异常。

**证据**：`packages/gfx/src/transform-stack.ts:161`

```ts
opacity: parent.opacity * opacity,
```

`packages/gfx/src/renderer/base.ts:2172`

```ts
packedColors[packedColorOffset++] = (c.a * 255) | 0
```

**整改建议**：在 `TransformStack.push` 中 `Math.min(1, Math.max(0, parent.opacity * opacity))`；`parseColor` 对 `a` clamp；打包处 `Math.round(Math.min(1, Math.max(0, c.a)) * 255)`。补测试：opacity 2 × 1 得到 1；alpha 1.5 打包为 255。

**工作量**：小（约 0.5 天）。

---

### T-11（P2）`segments`/`numPoints` 未校验

**现象**：`circle.ts:22`、`arc.ts:40`、`ring.ts:33`、`star.ts:35` 直接用 `segments`/`numPoints` 计算 `vertexCount` 并 `new Float32Array(vertexCount)`。负数会抛 `RangeError: Invalid typed array length`；`segments < 3`（圆/弧）或 `numPoints < 2`（星）会产生退化三角形（零面积）或空几何。`wedge.ts:37` 用 `Math.max(1, ...)` 做了下限保护，但 `segments` 为负时 `actualSegments` 仍可能为 1。

**标准**：几何生成 API 应对非法参数做校验或 clamp，避免崩溃/退化。

**影响**：用户传入 `segments: 0` 或负数时组件抛错，整个帧绘制中断；`segments: 2` 的圆退化为一条线。

**证据**：`packages/gfx/src/components/2d/circle.ts:22`

```ts
const vertexCount = segments * 3 * 3
const vertices = new Float32Array(vertexCount)
```

**整改建议**：在几何生成函数入口 clamp：圆/弧/环/椭圆 `segments = Math.max(3, Math.floor(segments))`；星 `numPoints = Math.max(2, Math.floor(numPoints))`；`wedge` 的 `actualSegments = Math.max(1, ...)` 保留但确保 `segments` 非负。补测试：`segments: -1` 不抛错，`segments: 2` 至少生成 3 段。

**工作量**：小（约 0.5 天）。

---

### T-12（P2）2D 几何绕序不一致

**现象**：在 y 向上的 2D 坐标系中：
- `rect`、`circle`、`arc`（正角度）、`ring`（inner < outer）、`star`、`polygon`（正多边形）生成 CCW 三角形。
- `line.ts:29-36` 和 `arrow.ts:41-63` 生成 CW 三角形（数值验证：水平线段两个三角形有向面积均为 `-1`；箭头杆 `-0.14`，箭头头 `-0.078`）。
- `arc`/`wedge` 当 `endAngle < startAngle`（负角度范围）时翻转为 CW。
- `polygon` 自定义点不归一化绕序：用户按 CW 顺序给点，生成 CW 三角形。
- `ring` 当 `innerRadius > outerRadius` 时翻转；`rect` 当 `width < 0` 或 `height < 0` 时翻转。

**标准**：同一渲染管线内的图元应统一为 CCW（OpenGL/WebGL 默认正面），这样启用背面剔除时行为一致；或者明确文档说明“2D 图元不保证绕序，批处理路径不启用剔除”。

**影响**：当前批处理路径关闭剔除（T-05），所以不显现；一旦启用剔除，`line`/`arrow` 会消失，负角度弧/楔形、CW 自定义多边形、负宽高矩形、inner > outer 圆环也会消失。

**证据**：`packages/gfx/src/components/2d/line.ts:29-36`

```ts
return new Float32Array([
  x1 + nx, y1 + ny, z,
  x2 + nx, y2 + ny, z,
  x1 - nx, y1 - ny, z,
  x2 + nx, y2 + ny, z,
  x2 - nx, y2 - ny, z,
  x1 - nx, y1 - ny, z
])
```

**整改建议**：
1. 交换 `line`/`arrow` 每个三角形的后两个顶点，使其为 CCW。
2. `arc`/`wedge` 对负角度范围取 `Math.abs` 或交换起止角；`ring` 对 `innerRadius > outerRadius` 交换；`rect` 对负宽高取绝对值并调整原点。
3. `polygon` 自定义点计算有向面积，若为负则反转点序。
4. 补测试：对每个 2D 图元计算所有三角形的有向面积，断言 > 0（退化情况除外）。

**工作量**：中（约 1 天）。

---

### T-13（P2）法线用模型矩阵 3×3 变换，而非逆转置

**现象**：`buildGroupStreams` 中，当 item 有法线且不是 `translationOnly` 时，直接用模型矩阵的 3×3 部分变换法线：`nx' = m[0]*nx + m[4]*ny + m[8]*nz` 等。注释承认 “Good enough for uniform-ish scales”。着色器里再归一化（`renderer/gl/shader.ts:287,495`）。

**标准**：法线是余切向量，非均匀缩放/剪切下应使用模型矩阵的逆转置（`transpose(inverse(mat3(model)))`）；均匀缩放 + 旋转下直接乘 3×3 再归一化是等价的。

**影响**：非均匀缩放（如 `scaleX: 2, scaleY: 1`）的 3D 物体光照方向错误；剪切（父级非均匀缩放 + 子旋转）下更明显。2D 组件不使用法线，所以只影响 3D 批处理路径。

**证据**：`packages/gfx/src/renderer/base.ts:2147-2149`

```ts
normals[normOffset++] = m[0] * nx + m[4] * ny + m[8] * nz
normals[normOffset++] = m[1] * nx + m[5] * ny + m[9] * nz
normals[normOffset++] = m[2] * nx + m[6] * ny + m[10] * nz
```

**整改建议**：在 `buildGroupStreams` 中为每个 item 计算 3×3 逆转置（或检测均匀缩放时走快速路径）；或在默认着色器里用 `transpose(inverse(mat3(model)))`。补测试：非均匀缩放下的法线方向与逆转置结果一致。

**工作量**：中（约 1 天）。

---

### T-14（P2）`GfxNode.bounds` 契约与 2D `getBounds` 不一致

**现象**：`node.ts:144` 的注释写 `bounds?: () => Bounds | null` 是 “world coordinates”。但 2D 组件的 `getBounds` 返回的是组件局部坐标（`x - radius` 等），没有应用父级变换，也没有应用组件自身的 `rotation`/`scaleX`/`scaleY`。此外，批量渲染器并不读取 `node.bounds`（它用 `computeItemBounds` 从顶点和矩阵计算 AABB，`renderer/base.ts:1626-1663`），所以 `bounds` 目前是“声明了但主路径不用”的 API。

**标准**：公开 API 的文档契约应与实现一致；如果 `bounds` 是给外部消费者（如布局/命中测试）用的，必须明确坐标系。

**影响**：外部代码若按“world coordinates”使用 `node.bounds`，会得到局部坐标，导致命中测试/布局错误。`getBounds` 的缓存还会在 `x/y` 变化时原地修改 `cachedBounds.x/y`，如果调用方持有旧引用会被意外修改。

**证据**：`packages/gfx/src/node.ts:144`

```ts
/** Optional bounds provider (world coordinates); null for 3D components. */
bounds?: () => Bounds | null
```

`packages/gfx/src/components/2d/rect.ts:56-75` 返回 `x - halfLineWidth` 等局部坐标。

**整改建议**：二选一：
- 把 `bounds` 文档改为“local coordinates”，并明确消费者需要自行应用 `node` 的世界矩阵；或
- 让 `getBounds` 返回世界坐标（应用 `node.getCurrentTransform().matrix`），但这会改变现有语义，需要评估调用方。

同时明确 `bounds` 的消费者（目前批量渲染器不用它），避免死 API。

**工作量**：小（文档 + 测试，约 0.5 天）。

---

### T-15（P2）`TransformStack.snapshot()` 浅拷贝共享 `matrix`

**现象**：`snapshot()` 返回 `{ ...this.current }`，`matrix` 字段是 `Mat4x4f` 引用，与栈内当前状态共享。注释写 “callers may mutate their copy”，但修改 `snapshot.matrix` 会同时修改栈内状态。

**标准**：文档承诺“可修改副本”时，可变字段必须深拷贝；否则应标注只读。

**影响**：当前调用方（2D 组件读分解字段，3D 组件用 `transform.matrix.multiply(...)` 返回新矩阵）没有原地修改 `matrix`，所以暂无实际 bug；但这是一个潜在的共享可变状态陷阱。

**证据**：`packages/gfx/src/transform-stack.ts:176-178`

```ts
/** A copy of the current state (callers may mutate their copy). */
snapshot(): TransformState {
  return { ...this.current }
}
```

**整改建议**：把注释改为“shallow copy; `matrix` is shared and must not be mutated”，或克隆 `matrix`（`Mat4x4f.fromArray([...this.current.matrix.source])`）。补测试：修改 `snapshot.matrix` 不影响栈内状态（如果选择克隆）。

**工作量**：小（约 0.25 天）。

---

### T-16（P2）细节不一致

**现象**：
- `rect.ts:147,159`：`deps` 中 `unref(props.z)` 出现两次。
- `star.ts:73`、`wedge.ts:71`：`getBounds` 只按 `outerRadius`/`radius` 计算，忽略声明的 `lineWidth`；而 `rect.ts:56`、`circle.ts:67`、`arc.ts:76`、`ellipse.ts:71`、`polygon.ts:91` 把 `lineWidth` 计入边界，尽管描边并未绘制（T-07）。
- `polygon.ts:23`：`cornerRadius` 声明但不在 deps；`line.ts:45`：`z2` 声明但不在 deps。
- `rect.ts:56` 的 `getBounds` 在 `width/height` 为负时返回负尺寸。

**标准**：缓存键/边界应与实际绘制一致；deps 应覆盖所有读取的属性。

**影响**：边界不一致会导致视锥剔除/布局偏差；重复 deps 只是冗余；负尺寸边界会破坏 AABB 消费者。

**证据**：`packages/gfx/src/components/2d/rect.ts:147,159`

```ts
unref(props.z),
// ...
unref(props.z)
```

**整改建议**：清理重复项；统一 `getBounds` 是否计入 `lineWidth`（在描边实现前不应计入）；补齐 deps；对负宽高取绝对值或文档约束。

**工作量**：小（约 0.5 天）。

---

### T-17（P2）`skybox` 模块级球体缓存多实例抖动

**现象**：`skybox.ts` 用模块级 `cachedSphere` 缓存球体几何，只记录一个半径。场景中有两个不同 `radius` 的 skybox 时，每次 draw 都会重建球体（`createSphere` 生成 64×32 段，约 12288 个顶点）。

**标准**：缓存应按实例或按参数键（Map）组织，避免多实例互相驱逐。

**影响**：多 skybox 场景每帧重复分配/填充大数组，造成 GC 压力和 CPU 开销；不影响正确性。

**证据**：`packages/gfx/src/components/3d/primitives/skybox.ts` 模块级 `cachedSphere` / `cachedRadius`。

**整改建议**：改为 `Map<number, Float32Array>` 按半径缓存，或把缓存移到组件实例闭包内。

**工作量**：小（约 0.25 天）。

---

### T-18（P2）`material` `interleave` 假设属性数组长度与顶点数一致

**现象**：`material.ts` 的 `interleave` 按 `vertexCount` 遍历，读取每个属性的 `[i * size + k]`。如果某个属性数组比 `vertexCount * size` 短，会读到 `undefined`，写入 `Float32Array` 后变成 `NaN`。

**标准**：健壮性：对用户提供的几何数据应校验长度，或明确文档要求。

**影响**：属性数组长度不匹配时产生 `NaN` 顶点/法线/UV，渲染异常且难以定位。

**证据**：`packages/gfx/src/components/3d/primitives/material.ts` 的 `interleave` 循环。

**整改建议**：在 `interleave` 前校验每个属性数组长度 ≥ `vertexCount * size`，不满足时抛错或截断；补测试。

**工作量**：小（约 0.25 天）。

---

### 3.x 合规项（简要）

以下部分经核对符合标准或实现正确，无需整改：

- **`localMatrix` 闭式解**：`transform-stack.ts:56-108` 的 `T·Rx·Ry·Rz·S` 与 `Mat4x4f.translate/rotateX/rotateY/rotateZ/scale` 逐项相乘的结果一致（数值验证最大误差 `5.96e-8`，float32 精度内）。
- **3D 组件变换合成**：`box.ts`、`mesh.ts`、`material.ts` 使用 `transform.matrix.multiply(localMatrix(...))`，符合 `M_world = M_parent · M_local`。
- **`skybox` 球体绕序**：`createSphere` 生成的三角形从球外看为 CCW（数值验证）。
- **`billboard` 四边形绕序**：默认 `scaleX > 0` 时为 CCW；负 `scaleX` 会翻转（属于镜像变换的预期行为）。
- **`computeItemBounds`**：`renderer/base.ts:1626-1663` 用 `|M|` 行和 + 平移做保守 AABB，对旋转/缩放是正确上界。
- **`transformGroup` 静态缓存**：`renderer/base.ts:1920-1986` 的签名包含矩阵 16 个值、顶点数组身份/长度、UV/法线/颜色/索引身份，缓存键完整。
- **材质 pass 剔除**：`renderer/gl/index.ts:982-986` 按 draw 的 `cull` 字段启用/禁用 `GL_CULL_FACE`，使用默认 `CCW` 正面，并在 `1144` 恢复；`endFrame` 在 `1177` 关闭剔除。
- **混合方程**：`renderer/gl/index.ts:1149-1164` 的 `additive`/`multiply`/`screen`/`normal` 使用标准 `blendFunc` 因子。
- **场景树遍历**：`node.ts:319-330` 前序遍历；`group.ts:83-108` 的 `pushTransform → drawChildren → popTransform` 与 `opacity <= 0` 短路正确。
- **2D 相机**：`camera.ts:121-145` 的中心原点、y 向上正交投影是 gfx 的有意选择（见第 4 节），不是标准违规。

---

## 4. 有意为之的取舍

以下不是 bug，而是 gfx 的设计选择；建议在文档中明确说明，避免被误认为标准行为：

1. **非索引三角形列表（non-indexed triangle lists）**
   - gfx 的 2D 图元（`rect`/`circle`/`arc`/`ring`/`star`/`polygon`/`wedge`/`ellipse`/`line`/`arrow`）和 `box`/`voxel` 都直接生成展开的三角形顶点数组，不使用 `drawElements` 索引。
   - 标准做法是共享顶点 + 索引缓冲（减少顶点数、提高缓存命中）；gfx 选择非索引是为了简化批处理（每个 item 的顶点流可以直接拼接，不需要处理索引偏移）和避免 16 位索引溢出。
   - 代价：顶点数约为索引方案的 2–3 倍（例如圆 `segments * 3` 个顶点 vs `segments + 1` 个顶点 + `segments * 3` 个索引）。对 2D UI 规模可接受；大规模 3D 网格应使用 `mesh` 的索引路径（`mesh.ts` 支持 `indices`）。
   - 建议：在 `mesh`/`material` 文档中说明“2D 图元为非索引；需要索引请用 `mesh`”。

2. **2D 组件 fill-only（无原生描边）**
   - `rect`/`circle`/`arc`/`star`/`polygon`/`wedge`/`ellipse` 只绘制填充；`line`/`arrow` 用 `stroke` 作为颜色。
   - 标准：WebGL 没有原生 stroke 图元；`gl.lineWidth` 在多数平台被限制为 1，且 `GL_LINE_LOOP`/`GL_LINES` 的线宽/端点/连接不可控。专业 2D 渲染器（Canvas2D、Skia、SVG）的描边都是生成独立的描边几何（线段四边形、圆环带、斜接/圆角连接）。
   - gfx 选择 fill-only 是合理的简化；问题在于公开了 `stroke`/`lineWidth`/`cornerRadius` 属性却未实现（T-07）。建议：要么实现描边几何，要么从 API 移除这些属性并文档说明。
   - 如果实现描边，注意：描边几何应单独生成（不要用 `gl.lineWidth`），并处理连接/端点；`lineWidth` 应计入 `getBounds`。

3. **2D 相机中心原点、y 向上**
   - `camera.ts:121-145` 的 2D 正交投影以画布中心为世界原点、y 向上（`ortho(x - halfW, x + halfW, y - halfH, y + halfH, -1000, 1000)`）。
   - 标准：Canvas 2D / DOM / SVG 使用左上角原点、y 向下；OpenGL 世界坐标通常 y 向上。gfx 选择中心原点 + y 向上，与 3D 坐标系一致，便于 2D/3D 混合。
   - 这是 gfx 的实现选择，不是通用 2D 约定；文档应明确说明，避免用户按 Canvas 2D 习惯写坐标。

4. **分解字段 + 矩阵双轨（`TransformStack`）**
   - `TransformStack` 同时维护 `tx/ty/tz/rotationX/rotationY/rotationZ/scaleX/scaleY/scaleZ/opacity` 和 `matrix`。
   - 分解字段是 2D 快速路径（避免每帧读矩阵），`matrix` 是 3D 正确路径。`push` 的注释已说明分解字段只支持 2D 快速路径（父级 `rotationX/rotationY` 不参与子平移，非均匀缩放 + 子旋转不等价于矩阵）。
   - 取舍本身可接受；问题在于 2D 组件依赖分解字段而不是 `matrix`（T-01）。建议：2D 组件改用 `matrix`，分解字段仅作为 `opacity`/`visible` 等标量快速路径，或明确文档限制。

5. **批处理路径默认不启用背面剔除**
   - `renderer/gl/index.ts:575` 全局 `gl.disable(gl.CULL_FACE)`，材质 pass 按 draw 的 `cull` 字段启用。
   - 标准：GL 默认 `CULL_FACE` 关闭；不剔除对 2D 图元（双面可见）是合理的。3D 场景可受益于剔除，但前提是绕序正确（T-04/T-12）。
   - 建议：修正注释（T-05），在绕序修复后为 3D 批处理提供可选剔除开关。

6. **`opacity` 逐图元 alpha 相乘，而非组离屏合成**
   - `TransformStack.push` 把 `opacity` 相乘，2D 组件把 `color.a *= finalOpacity`，即每个图元单独带 alpha 绘制。
   - 标准：CSS/SVG 的 `opacity` 是组离屏合成（先画整个组到离屏缓冲，再整体乘 alpha），重叠部分不会叠加变深；逐图元 alpha 相乘在重叠处会出现“透出下层”的差异。
   - gfx 选择逐图元 alpha 是性能取舍（避免离屏 pass）；文档应说明与 CSS/SVG 组透明度的差异。若需要组合成，应提供显式的离屏/合成 API。

7. **`GfxNode.bounds` 目前不是批量渲染器的输入**
   - 批量渲染器用 `computeItemBounds` 从顶点 + 矩阵计算 AABB（`renderer/base.ts:1626-1663`），不读 `node.bounds`。
   - `bounds` 是给外部消费者（布局/命中测试）的 API；其坐标系契约需要明确（T-14）。

---

## 5. 优先整改路线

### P1（正确性/标准合规，建议优先）

1. **T-01** 2D 组件改用 `transform.matrix`（或 `matrix.multiply(localMatrix(...))`）——影响面最大，修复非均匀缩放 + 旋转的错误。
2. **T-02** `wedge` 双重旋转——单点修复，用户可见。
3. **T-03** `polygon` 质心缓存——单点修复，用户可见。
4. **T-04** `box`/`voxel` ±Y 面绕序——修复后才能安全启用剔除。
5. **T-05** 修正 GL 剔除注释（可与 T-04/T-12 一起做）。
6. **T-06** `line` 零长度 NaN——单点修复，防止 NaN 污染批处理。

### P2（API 契约/健壮性/性能）

7. **T-07** 清理未实现属性（短期）→ 实现描边/圆角/闭合（中期）。
8. **T-08** `arrow` 变换属性。
9. **T-09** 响应式 deps 补齐。
10. **T-10** opacity/alpha clamp。
11. **T-11** `segments`/`numPoints` 校验。
12. **T-12** 2D 绕序统一（与 T-04 一起为启用剔除做准备）。
13. **T-13** 法线逆转置。
14. **T-14** `bounds` 契约统一。
15. **T-15** `snapshot` 文档/克隆。
16. **T-16** 细节清理。
17. **T-17** `skybox` 缓存。
18. **T-18** `material` `interleave` 校验。

### 建议的测试补充

- 变换合成：父 group 非均匀缩放 + 子旋转，断言顶点与 `M_parent · M_local` 一致（T-01）。
- 绕序：对 `box`/`voxel` 6 个面、所有 2D 图元计算三角形有向面积/法线点积，断言 CCW（T-04/T-12）。
- 退化输入：`line` 零长度、`segments: -1/0/2`、`numPoints: 0/1`（T-06/T-11）。
- 缓存：`polygon` 自定义点平移、`wedge` rotation、`arrow` rotation（T-02/T-03/T-08）。
- 透明度：opacity 乘积 > 1、alpha > 1 的打包结果（T-10）。
- 响应式：`billboard.mode`、`skybox.radius`、`material.blend` 变更触发重绘（T-09）。
