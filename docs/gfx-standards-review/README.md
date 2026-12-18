# @rasenjs/gfx 行业标准合规审查（内部）

> 本目录为内部审查记录，不对外发布。审查日期：2026-12-17。
>
> 原则：以行业标准（WebGL 1.0/2.0、GLSL ES 1.00/3.00、WebGPU/WGSL、OpenGL 约定、标准 PBR、标准色彩科学、标准混合/光栅化/深度）为第一参考；`@rasenjs/gfx` 是其中一种实现。每份报告区分「实际缺陷」「有文档的简化」「有意的设计取舍」。

## 报告索引

| 文件 | 范围 | 行数 |
|---|---|---:|
| [01-pipeline-coords.md](./01-pipeline-coords.md) | 帧循环、绘制路径、2D 相机、场景树、坐标约定 | 633 |
| [02-math.md](./02-math.md) | `packages/math` 矩阵/向量/四元数、`transform-stack`、`camera`、`iso` | 214 |
| [03-transforms-geometry.md](./03-transforms-geometry.md) | 变换栈、2D/3D 组件几何、绕序、描边 | 671 |
| [04-shaders-batching.md](./04-shaders-batching.md) | 着色器、批处理、分组键、VAO/VBO/UBO、WebGPU 批处理 | 1422 |
| [05-camera-color.md](./05-camera-color.md) | 相机/投影、颜色解析、混合、深度、tonemap/sRGB | 801 |
| [06-textures-reactivity.md](./06-textures-reactivity.md) | 纹理/UV/采样、多纹理批处理、响应式与帧调度 | 898 |
| [07-advanced.md](./07-advanced.md) | 材质/PBR、后处理、阴影、实例化、sealed lane、WebGPU | 1001 |
| [08-shader-raster.md](./08-shader-raster.md) | 着色器语言特性、光栅化、深度、插值、MSAA | 737 |
| [09-lighting.md](./09-lighting.md) | 光照模型、PBR、色彩科学、tonemap | 858 |

## 跨报告 P0 问题（建议最先处理）

1. **WebGPU 未适配 NDC z `[0,1]`**（01 F-02、02 M-01、04 SH-01、05 CAM-01、07 ADV-01、08 F-01、09 相关）
   - `computeCameraMatrix()` 产出 OpenGL 约定投影（NDC z ∈ `[-1,1]`），WebGPU 后端直接上传，WGSL 直接使用。
   - 影响：3D 透视/正交近半视锥被裁剪、深度精度减半、阴影深度约定不一致。
   - 建议：在 WebGPU 后端左乘 z-remap 矩阵（`z' = 0.5z + 0.5w`），或提供 WebGPU 专用投影矩阵；补深度一致性测试。

2. **Overlay pass 覆盖主相机矩阵且未真正恢复**（01 F-01）
   - `renderOverlayPass` 用已被覆盖的 `this.viewMatrix` 去“恢复”主相机，overlay 之后主场景渲染错乱。
   - 建议：先保存 `mainView`/`mainProj`，flush 后恢复；补回归测试。

3. **WebGPU 材质 pass 每帧复用同一 vertex/uniform buffer**（07 ADV-02）
   - 多次 draw 通过 `queue.writeBuffer` 覆盖同一 buffer，只有最后一次生效。
   - 建议：per-draw buffer 或动态偏移。

4. **WebGPU 阴影采样 NDC z 与纹理原点错误**（07 ADV-03）
   - WGSL 用 `ndc * 0.5 + 0.5` 且未翻转 `uv.y`；WebGPU 的 NDC z 已是 `[0,1]`、纹理原点在左上。
   - 建议：`cur = ndc.z`、`uv.y = 0.5 - ndc.y * 0.5`。

5. **`InstancedRenderer` 顶点数取自 `colorBuffer` 大小**（07 ADV-04、04 SH-06）
   - `drawArraysInstanced` 的 `count` 应是基础几何顶点数。
   - 建议：保存 `baseVertexCount` 或查询 `positionBuffer` 大小。

6. **WebGPU 批量光照从未启用**（09 L-01）
   - `gpu/index.ts` 把 `useLighting` 恒写 0，WGSL 光照分支是死代码，GL/WebGPU 行为不一致。
   - 建议：按 `hasNormals` 设置 `useLighting=1`，或增加 lit uniform 变体。

## 跨报告 P1 问题（按主题归类）

### 状态与生命周期
- `setCamera` 直接 `gl.enable/disable(DEPTH_TEST)`，绕过 `depthCount`，2D↔3D 切换后深度缓冲未清（01 F-03、05 CAM-02）。
- Sealed fast lane 在 WebGL1 上崩溃；无纹理 sealed run 在 WebGL2 上变黑；`drawSealedRun` 泄漏 `u_useLighting`/`u_useFog`/`u_alphaCutoff`（01 F-04/F-05、04 SH-05、08 F-02、09 L-08）。
- WebGPU 逐 draw uniform 被帧级常量覆盖：`useLighting` 恒 0、`useFog`/`useShadow` 帧级、`useTexture` 恒 1、`alphaCutoff` 恒 0（04 SH-02、08 F-03）。
- WebGL1 旧分组只按 `(texture, blendMode)` 分组，忽略 `depthWrite`/`skipTonemap`/`fog`/`alphaCutoff`/`speckle`/`premultiplied`/`normals`（04 SH-03）。
- 混合 packed/non-packed 颜色组上传错误；`texIndexStale` 全局标志被提前清除（04 SH-04/SH-11、06 TEX-03）。
- `flush` 剔除后提前 return 未释放项；`ShaderProgram.compile` 失败/重编译泄漏；GL/WebGPU `destroy` 泄漏若干 buffer/texture（04 SH-07/SH-08/SH-09）。
- `staticSignature` 缺 `item.color` 与逐 item 纹理身份（06 TEX-07、04 SH-10）。

### 数学与几何
- `Quatf.fromMat4` 两个分支符号错误；`fromEuler` 与 `toEuler` 欧拉顺序不一致；`Mat4x4f.invert()` 用绝对阈值并静默返回单位矩阵（02 M-02/M-03/M-04）。
- 2D 组件忽略 `transform.matrix`，用分解字段重建变换，非均匀父缩放 + 子旋转会错位（03 T-01）。
- `wedge` 双重应用 `rotation`；`polygon` 质心缓存陈旧；`box`/`voxel` ±Y 面绕序反向；`line` 零长度除零产生 NaN（03 T-02/T-03/T-04/T-06）。
- GL 后端以错误的 `lookAt` 绕序结论全局禁用 `GL_CULL_FACE`（03 T-05）。

### 颜色、混合与光照
- `parseColor` 对 `#rgb`/`#rgba` 产生 `NaN`，不裁剪通道，缓存未命中返回缓存对象本身（05 COL-01）。
- GL 材质混合 `screen` 源因子用了 `SRC_ALPHA` 而非 `ONE`，未用 `blendFuncSeparate`，不支持预乘 alpha（05 BLEND-01）。
- 后处理启用时批量着色器仍执行 ACES + gamma/sRGB，写入线性 HDR 目标导致双重输出传输（05 COLOR-01）。
- ACES 在 `clamp` 之后执行，HDR 高光被提前截断（09 L-02）。
- `SCENE_LIGHTING_GLSL` 与批量着色器 / WGSL 不一致；GL 材质通道未上传 `u_ground`/`u_sun`（09 L-03/L-04）。
- 材质输出始终 ACES，忽略 `toneMapping: 'none'`；PBR 输出未做 tonemap/sRGB（09 L-05/L-07、07 ADV-08）。
- `colorSpace: 'srgb'` 只控制输出，输入颜色未线性化（09 L-06）。
- PBR BRDF 偏离标准：漫反射缺 `(1-F)`、Smith `k` 用 IBL 形式、法线未用逆转置（07 ADV-07）。

### 纹理与后处理
- WebGPU `samplerFor` 忽略 wrap/filter/mipmap；`createTexture` 恒用 `rgba8unorm`，无 sRGB 选项（06 TEX-01/02）。
- GL `deleteTexture` 不清 `textureCache`；`createTexture` 未显式设置 `UNPACK_FLIP_Y_WEBGL`/`UNPACK_COLORSPACE_CONVERSION_WEBGL`；mipmap 生成遗漏部分源类型（06 TEX-04/05/06）。
- 后处理全屏顶点着色器未显式 `layout(location=...)`；`readPixel` 对 RGBA8 目标用 `gl.FLOAT`（07 ADV-09/ADV-10）。
- MSAA 缺口：WebGPU 无 `sampleCount`/resolve target；WebGL 后处理目标单采样（08 F-04）。

## 有意为之的取舍（不是 bug，但建议在文档中明确）

- 2D 相机以画布中心为原点、y 向上（`computeCameraMatrix`），与 Canvas 2D/DOM 的左上原点不同。
- WebGL2 优先、WebGL1 冻结（gfx 工程策略，不是 WebGL 标准规则）。
- 默认输出使用 ACES 近似 + `1/1.15` gamma lift；`colorSpace: 'srgb'` 才走标准分段曲线。
- CPU 预变换批处理、`mergedGroupKey` 位域、`maxBatchSize`、sealed fast lane、非索引三角形列表。
- 半球环境光 + 方向太阳光 + 3×3 PCF 阴影；PBR 的 `k = α/2` 与双面法线翻转。
- 2D 组件只提交填充几何（`stroke`/`lineWidth` 等部分 props 尚未实现）。

## 建议整改顺序

1. **P0（WebGPU 正确性）**：NDC z 重映射 → overlay 相机恢复 → WebGPU 材质 buffer → WebGPU 阴影采样 → 实例化顶点数 → WebGPU 批量光照。
2. **P1（状态/生命周期/颜色）**：深度状态记账 → sealed lane 状态与 WebGL1 回退 → WebGPU 逐 draw uniform → WebGL1 分组键 → 颜色解析/混合/输出传输 → PBR 与法线矩阵 → 数学库四元数/求逆 → 2D 变换矩阵与几何绕序。
3. **P2（健壮性与文档）**：各报告第 3 节的 P2 项、资源释放、缓存签名、退化输入、注释与文档修正。

> 每份报告的第 3 节包含逐项证据（`file:line` + 代码片段）、影响与工作量估计；第 5 节给出该模块的 P0→P1→P2 路线。
