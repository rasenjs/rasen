# 02 · 数学约定与矩阵/向量 API 合规性审查

> 审查范围：`@rasenjs/math` 的矩阵/向量/四元数实现，以及 `@rasenjs/gfx` 中依赖这些约定的相机、变换栈与等距投影代码。
> 审查基准：OpenGL / WebGL 1.0 & 2.0 / WebGPU 规范、GLSL ES 1.00 & 3.00、标准图形学数学约定（列主序、右手系、齐次坐标、标准 ortho/perspective/lookAt 公式）。
> 结论口径：区分 (a) 实际不合规/缺陷、(b) 有取舍的简化、(c) gfx 有意的设计选择。

---

## 1. 范围

| 文件 | 关注点 |
| --- | --- |
| `packages/math/src/mat4x4.ts` | 列主序存储、乘法、`invert`、`transformPoint`、`rotateAxis`、`perspective`/`ortho`/`lookAt` |
| `packages/math/src/mat3x3.ts` | `invert` 阈值与回退 |
| `packages/math/src/vec3.ts` / `vec2.ts` / `vec4.ts` | `dot`/`cross`/`normalize`/`reflect`、`toVec3` 丢弃 `w` |
| `packages/math/src/quat.ts` | `fromEuler`/`toEuler` 顺序、`fromMat4`、`fromBetweenVectors`、`slerp`、`lookRotation` |
| `packages/gfx/src/transform-stack.ts` | `localMatrix` 组合顺序、分解字段与 `matrix` 的关系 |
| `packages/gfx/src/camera.ts` | 2D/3D 相机矩阵、注释中的坐标系描述 |
| `packages/gfx/src/iso.ts` | 等距投影相机与瓦片变换 |
| `packages/gfx/src/utils.ts` | `multiplyMatrices`、`createOrthoMatrix`、`srgbToLinearChannel` |
| `packages/gfx/src/renderer/gpu/index.ts`、`gpu/shaders.ts`、`gpu/shadow.ts` | WebGPU 后端的投影/NDC z 适配 |
| `packages/gfx/src/renderer/gl/index.ts`、`gl/shader.ts` | GL 后端投影、剔除注释、默认着色器 |
| `packages/gfx/src/renderer/base.ts`、`materials/pbr.ts` | 法线变换（模型 3×3 vs 逆转置） |

---

## 2. 结论摘要

| ID | 级别 | 问题 | 标准依据 | gfx 现状 | 建议 |
| --- | --- | --- | --- | --- | --- |
| M-01 | **P0** | WebGPU 后端未把 OpenGL 风格 NDC z `[-1,1]` 重映射到 WebGPU 的 `[0,1]` | WebGPU 规范：NDC z ∈ `[0,1]`；OpenGL/WebGL：`[-1,1]` | `computeCameraMatrix` 产出 GL 投影，WGSL 直接 `u.projection * viewPos`，无重映射 | 在 WebGPU 后端对投影矩阵做 z 重映射（`z' = (z+1)/2` 等价变换），或提供 `perspectiveWebGPU`/`orthoWebGPU` |
| M-02 | **P1** | `Quatf.fromMat4` 符号错误（trace 分支返回共轭；R11 分支 `w` 反号） | 标准旋转矩阵→四元数转换公式 | `quat.ts:236-272` 两个分支符号错，单测未覆盖 | 修正符号并补 `fromMat4(toMat4(q)) ≈ q` 往返测试 |
| M-03 | **P1** | `Quatf.fromEuler` 与 `toEuler` 欧拉顺序不一致 | 欧拉角转换必须约定同一顺序（如 XYZ / ZYX） | `fromEuler` = `Rx·Ry·Rz`；`toEuler` 提取 `Rz·Ry·Rx` | 统一顺序（建议 XYZ intrinsic 或明确文档化），补多轴往返测试 |
| M-04 | **P1** | `Mat4x4f.invert()` / `Mat3x3f.invert()` 用绝对阈值并静默返回单位矩阵 | 数值库应返回 `null`/抛错或使用相对 epsilon | `mat4x4.ts:134-136`、`mat3x3.ts:84-86`：`abs(det) < 1e-4` 返回 identity | 改为返回 `null`（或 `invertOrNull`），阈值改相对值；调用方显式处理 |
| M-05 | **P2** | `transformPoint`/`multiplyVec3` 不做透视除法 | 齐次坐标：投影后需 `xyz/w` 得 NDC | `mat4x4.ts:58-71` 直接丢弃 `w` | 文档标注“返回裁剪空间”，或新增 `projectPoint` 做除法 |
| M-06 | **P2** | `rotateAxis` 不归一化轴向量 | 旋转矩阵要求单位轴 | `mat4x4.ts:237-251` 直接用传入轴 | 归一化轴（与 `Quatf.fromAxisAngle` 一致）或文档要求单位轴 |
| M-07 | **P2** | `lookAt` 未处理退化情形（`up ∥ forward`、`eye == target`） | 标准 lookAt 需处理退化 | `mat4x4.ts:297-308` 返回零旋转矩阵 | 检测退化并回退到备用 up 或抛错 |
| M-08 | **P2** | `utils.ts` `multiplyMatrices` 列主序乘法顺序错误 | 列主序 `C = A·B` | `utils.ts:188-199` 实际算 `B·A`（死代码、无测试） | 修正顺序或删除死代码 |
| M-09 | **P2** | 法线用模型 3×3 变换而非逆转置 | 非均匀缩放/切变下法线需 `(M⁻¹)ᵀ` | `renderer/base.ts:2136-2150`、`materials/pbr.ts:95-97` 用 `mat3(u_model)` | 非均匀缩放场景改用逆转置；至少文档化限制 |
| M-10 | **P2** | 注释中的坐标系描述错误 | 右手系 x 右 / y 上 ⇒ +Z 指向观察者 | `camera.ts:46-47` 称“+Z 进入屏幕”；`gl/index.ts:566-568` 称 lookAt 镜像绕序 | 修正注释（lookAt 行列式 +1，不镜像绕序） |
| M-11 | **P2** | 四元数 API 隐含单位长度假设未文档化 | 四元数旋转公式要求单位四元数 | `fromBetweenVectors`/`slerp`/`getAxis`/`rotateVec` 对非单位输入结果错误 | 入口归一化或文档明确要求单位四元数 |
| M-12 | **P2** | `Quatf.lookRotation` 约定与相机 `-Z` 前向不一致 | 相机通常以 `-Z` 为前向 | `quat.ts:297-337` 对齐 `+Z`；跳过测试期望 `-Z` 为 identity | 明确约定并修正测试/实现 |
| M-13 | **P2** | `Vec3f.reflect`/`Vec2f.reflect` 假设单位法线未文档化 | 反射公式 `v - 2(v·n)n` 要求 `|n|=1` | `vec3.ts:102-105`、`vec2.ts:75-78` | 文档标注或内部归一化 |
| M-14 | **P2** | `Mat4x4f`/`Mat3x3f` 构造不校验长度 | 固定长度数组 | `mat4x4.ts:7-18`、`mat3x3.ts:7-17` | 校验长度或默认填充 |
| M-15 | **P2** | 2D 变换组合公式在多个组件中重复 | 单一事实来源 | `transform-stack.ts:145-163` 与 `ring/wedge/arc/ellipse.ts` 重复 | 抽取共享 helper |

**合规项（无需整改）**：列主序存储与 `get(row,col)=source[col*4+row]`；`multiply`/`multiplyVec4`；`translate`/`scale`/`rotateX/Y/Z`；`perspective`/`perspectiveOffCenter`/`ortho` 与 OpenGL 公式一致；`lookAt` 为标准右手系视图矩阵；`Vec3f` 的 `dot`/`cross`/`normalize`（零向量→`(0,0,0)`）；`Quatf.fromEuler` 与 `localMatrix` 的 `T·Rx·Ry·Rz·S` 一致；`iso.ts` 的 yaw/elevation/zoom 数学正确；`srgbToLinearChannel` 为标准 sRGB EOTF。

---

## 3. 详细发现

### M-01 · WebGPU 后端未适配 NDC z 范围（P0）

- **现象**：WebGPU 后端复用 `computeCameraMatrix`（OpenGL 风格投影，NDC z ∈ `[-1,1]`），WGSL 顶点着色器直接输出 `u.projection * viewPos`，未做 z 重映射。
- **标准**：WebGPU 规范规定 NDC z ∈ `[0,1]`；OpenGL/WebGL 为 `[-1,1]`。跨后端复用投影矩阵必须重映射 z。
- **影响**：透视投影下近半视锥被裁剪；2D 正交投影因 `z=0` 映射到 NDC `z=0`（近平面边界）而“碰巧可用”；阴影深度写入与主通道采样约定不一致。
- **证据**：
  - `packages/gfx/src/renderer/gpu/index.ts:582-585` 调用 `computeCameraMatrix`
  - `packages/gfx/src/renderer/gpu/index.ts:1743` 直接上传 `projectionMatrix.source`
  - `packages/gfx/src/renderer/gpu/shaders.ts:194` `out.position = u.projection * viewPos;`
  - `packages/gfx/src/renderer/gpu/shaders.ts:261-264` 阴影采样用 `ndc * 0.5 + 0.5`
  - `packages/gfx/src/renderer/gpu/shadow.ts:43` 写入 `position.z`
- **整改建议**：在 WebGPU 后端对投影矩阵右乘 z 重映射矩阵（`z_ndc' = (z_ndc + 1) / 2`），或提供 `perspectiveWebGPU`/`orthoWebGPU`；统一阴影深度约定。
- **工作量**：0.5–1 天（含阴影通道验证）。

### M-02 · `Quatf.fromMat4` 符号错误（P1）

- **现象**：`fromMat4` 的 trace>0 分支返回共轭四元数；R11 最大分支 `w` 符号翻转。
- **标准**：标准旋转矩阵→四元数转换（Shepperd 方法）各分支符号需一致。
- **影响**：从矩阵反解四元数得到反向旋转或错误角度。
- **证据**：`packages/math/src/quat.ts:236-272`（trace 分支 239-246，R11 分支 255-262）。实测 `rotateX(90°)` 得 `(-0.707,0,0,0.707)`（应为 `+0.707`）；`rotateY(120°)` 得 `w=-0.5`（应为 `+0.5`）。
- **整改建议**：修正两处符号，补 `fromMat4(toMat4(q)) ≈ q` 往返测试。
- **工作量**：0.5 天。

### M-03 · `Quatf.fromEuler` 与 `toEuler` 顺序不一致（P1）

- **现象**：`fromEuler` 组合为 `qx*qy*qz`（`Rx·Ry·Rz`）；`toEuler` 按 `Rz·Ry·Rx` 提取。
- **标准**：欧拉角转换必须约定并统一顺序（如 XYZ intrinsic / ZYX）。
- **影响**：多轴旋转无法往返；单轴测试通过掩盖问题。实测 `fromEuler(0.3,0.5,0.7)` → `toEuler` 得 `(0.5561,0.1606,0.8231)`。
- **证据**：`packages/math/src/quat.ts:220-234`（`fromEuler`）、`quat.ts:153-173`（`toEuler`）。
- **整改建议**：统一顺序并文档化；补多轴往返测试。
- **工作量**：0.5 天。

### M-04 · `invert()` 绝对阈值 + 静默单位矩阵回退（P1）

- **现象**：`abs(det) < 1e-4` 时返回单位矩阵，而非报告奇异。
- **标准**：数值库应返回 `null`/抛错，或使用相对 epsilon。
- **影响**：`scale(0.01)` 的 `det≈1e-6`，`invert()` 返回 identity 而非 `scale(100)`，静默错误。
- **证据**：`packages/math/src/mat4x4.ts:134-136`、`packages/math/src/mat3x3.ts:84-86`。
- **整改建议**：改为 `invertOrNull()` 返回 `null`，或抛错；阈值改相对值。
- **工作量**：0.5 天（含调用方适配）。

### M-05 · `transformPoint`/`multiplyVec3` 不做透视除法（P2）

- **现象**：返回 `result.toVec3()` 丢弃 `w`。
- **标准**：齐次坐标投影后需 `xyz/w` 得 NDC。
- **影响**：对透视矩阵调用返回裁剪空间坐标而非 NDC。实测 `perspective.transformPoint(1,1,-5)` 得 `(0.974,1.732,4.231)`，NDC 应为 `(0.195,0.346,0.846)`。
- **证据**：`packages/math/src/mat4x4.ts:58-71`、`packages/math/src/vec4.ts:63-65`。
- **整改建议**：文档标注返回裁剪空间；新增 `projectPoint` 做除法。
- **工作量**：0.25 天。

### M-06 · `rotateAxis` 不归一化轴（P2）

- **现象**：直接使用传入轴构造旋转矩阵。
- **标准**：旋转矩阵要求单位轴。
- **影响**：`rotateAxis((0,2,0), 90°)` 得 `det=16` 且 x 缩放 2 倍。
- **证据**：`packages/math/src/mat4x4.ts:237-251`；对比 `Quatf.fromAxisAngle`（`quat.ts:211`）会归一化。
- **整改建议**：归一化轴或文档要求单位轴。
- **工作量**：0.25 天。

### M-07 · `lookAt` 退化情形未处理（P2）

- **现象**：`up` 与视线平行或 `eye == target` 时返回零旋转矩阵。
- **标准**：标准 lookAt 需处理退化。
- **证据**：`packages/math/src/mat4x4.ts:297-308`。
- **整改建议**：检测退化并回退备用 up 或抛错。
- **工作量**：0.25 天。

### M-08 · `utils.ts` `multiplyMatrices` 顺序错误（P2）

- **现象**：注释称列主序，实际计算 `B·A`。
- **标准**：列主序 `C = A·B`。
- **影响**：`translate(10,20) * scale(2,3)` 得平移 `(20,60)` 而非 `(10,20)`。当前为死代码、无测试。
- **证据**：`packages/gfx/src/utils.ts:188-199`。
- **整改建议**：修正顺序或删除死代码。
- **工作量**：0.25 天。

### M-09 · 法线变换未用逆转置（P2）

- **现象**：法线用模型 3×3 变换。
- **标准**：非均匀缩放/切变下法线需 `(M⁻¹)ᵀ`。
- **影响**：非均匀缩放下光照错误。
- **证据**：`packages/gfx/src/renderer/base.ts:2136-2150`（注释 “Good enough for uniform-ish scales”）、`packages/gfx/src/materials/pbr.ts:95-97`（注释承认逆转置正确但用 `mat3(u_model)`）。
- **整改建议**：非均匀缩放场景改用逆转置；至少文档化限制。
- **工作量**：0.5 天。

### M-10 · 注释中的坐标系描述错误（P2）

- **现象**：`camera.ts:46-47` 称“+Z 进入屏幕（右手系）”；`gl/index.ts:566-568` 称 lookAt 视图矩阵镜像绕序。
- **标准**：右手系 x 右 / y 上 ⇒ +Z 指向观察者；lookAt 行列式 +1，不镜像绕序。
- **证据**：`packages/gfx/src/camera.ts:46-47`、`camera.ts:68`、`packages/gfx/src/renderer/gl/index.ts:566-568`。实测 `lookAt(eye=(0,0,5))` 将原点映射到 `z=-5`，行列式 +1。
- **整改建议**：修正注释。
- **工作量**：0.1 天。

### M-11 · 四元数 API 隐含单位长度假设（P2）

- **现象**：`fromBetweenVectors`、`slerp`、`getAxis`、`rotateVec` 对非单位输入结果错误。
- **标准**：四元数旋转公式要求单位四元数。
- **证据**：`packages/math/src/quat.ts:274-295`（非单位输入角度 151.9° 而非 90°）、`quat.ts:93-120`（`slerp` 结果长度 1.2649）、`quat.ts:175-181`（`w=2` 得 NaN）、`quat.ts:122-126`（`rotateVec` 缩放 `|q|²`）。
- **整改建议**：入口归一化或文档明确要求单位四元数。
- **工作量**：0.25 天。

### M-12 · `Quatf.lookRotation` 约定不一致（P2）

- **现象**：对齐 `+Z` 为前向；跳过测试期望 `forward=(0,0,-1)` 为 identity（相机 `-Z` 约定）。
- **证据**：`packages/math/src/quat.ts:297-337`、`packages/math/src/quat.test.ts:253-263`。
- **整改建议**：明确约定并修正测试/实现；补退化 up 处理。
- **工作量**：0.25 天。

### M-13 · `reflect` 假设单位法线（P2）

- **证据**：`packages/math/src/vec3.ts:102-105`、`packages/math/src/vec2.ts:75-78`。
- **整改建议**：文档标注或内部归一化。
- **工作量**：0.1 天。

### M-14 · 矩阵构造不校验长度（P2）

- **证据**：`packages/math/src/mat4x4.ts:7-18`、`packages/math/src/mat3x3.ts:7-17`；`new Mat4x4f([])` 产生长度 0 数组。
- **整改建议**：校验长度或默认填充。
- **工作量**：0.1 天。

### M-15 · 2D 变换组合公式重复（P2）

- **证据**：`packages/gfx/src/transform-stack.ts:145-163` 与 `components/2d/ring.ts:145-158`、`wedge.ts:132-145`、`arc.ts:141-154`、`ellipse.ts:134-147` 重复。
- **整改建议**：抽取共享 helper。
- **工作量**：0.25 天。

---

## 4. 有意为之的取舍

| 项 | 说明 | 评价 |
| --- | --- | --- |
| 2D 相机中心原点 / y 向上 | `camera.ts:134-148` 用 `ortho(x±W/(2zoom), y±H/(2zoom), -1000, 1000)`，世界原点在画布中心、y 向上 | 与 Canvas 2D / DOM 的左上原点 y 向下不同，是 gfx 的选择；需在文档明确标注 |
| `localMatrix` 顺序 `T·Rx·Ry·Rz·S` | `transform-stack.ts:56-105` | 与 `Quatf.fromEuler` 一致；是 gfx 约定，需文档化 |
| 分解字段仅对 2D 正确 | `transform-stack.ts:1-16` 注释说明 3D 用 `matrix` 为准 | 已文档化，可接受；但分解字段对 3D 的误导性需在 API 文档强调 |
| 2D 正交 near/far 固定 ±1000 | `camera.ts` | 2D 场景可接受 |
| 3D 正交边界由 eye-target 距离推导 | 类似 three.js 约定 | 可接受，需文档化 |
| `Vec3f.normalize` 零向量→`(0,0,0)` | `vec3.ts:74-80` | 防御性选择，可接受（GLSL `normalize(0)` 未定义） |
| `Mat4x4f.invert` 单位矩阵回退 | 见 M-04 | 虽为有意，但静默失败风险高，建议改为显式 `null` |
| WebGL1 冻结策略 | `gl/index.ts:9` | gfx 策略，非 WebGL 标准规则 |
| `iso.ts` 瓦片推导相机 | `iso.ts:57-171` | 数学验证正确，可接受 |

---

## 5. 优先整改路线

### P0（立即）
1. **M-01** WebGPU NDC z 重映射：修复透视裁剪与阴影深度一致性。

### P1（本迭代）
2. **M-02** `Quatf.fromMat4` 符号修正 + 往返测试。
3. **M-03** `fromEuler`/`toEuler` 顺序统一 + 多轴往返测试。
4. **M-04** `invert()` 改为显式失败（`null`/抛错）+ 相对阈值。

### P2（后续）
5. **M-05** `transformPoint` 文档/新增 `projectPoint`。
6. **M-06** `rotateAxis` 归一化。
7. **M-07** `lookAt` 退化处理。
8. **M-08** `multiplyMatrices` 修正或删除。
9. **M-09** 法线逆转置（或文档化限制）。
10. **M-10** 修正坐标系注释。
11. **M-11 / M-12 / M-13 / M-14 / M-15** 文档与健壮性收尾。
