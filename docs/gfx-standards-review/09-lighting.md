# gfx 标准合规审查 09：光照、PBR、颜色科学与色调映射

> 审查对象：`@rasenjs/gfx` 当前工作树（2026-12-17）。
> 审查原则：以行业标准为第一参考（WebGL 1.0 / WebGL 2.0、GLSL ES 1.00 / 3.00、WebGPU / WGSL、标准 Lambert / Phong / Blinn-Phong、Cook-Torrance PBR、线性光渲染、IEC 61966-2-1 sRGB、ACES / Reinhard tone mapping），gfx 是其中一种实现。
> 行号均来自当前源码，已逐条核对。

---

## 1. 范围

本次审查覆盖以下文件与模块：

| 文件 | 审查内容 |
| --- | --- |
| `packages/gfx/src/renderer/gl/shader.ts` | `DEFAULT_FRAGMENT_SHADER` / `DEFAULT_FRAGMENT_SHADER_ES3` 的阴影、光照、雾、ACES、sRGB / 1/1.15 输出块；`u_useLighting` / `u_useShadow` / `u_useTonemap` / `u_srgbOut` 等 uniform 声明 |
| `packages/gfx/src/materials/pbr.ts` | `PBR_VERTEX_SHADER`、`PBR_FRAGMENT_SHADER`、`PBR_WGSL`、`PbrMaterial` / `PbrLighting` 接口与默认值 |
| `packages/gfx/src/materials/scene.ts` | `SCENE_OUTPUT_GLSL`、`SCENE_LIGHTING_GLSL`、`SCENE_SHADOW_GLSL`、`SCENE_LIGHTING_WGSL`、`SCENE_OUTPUT_WGSL`、`sceneWgsl()` |
| `packages/gfx/src/renderer/gl/index.ts` | `colorSpace` / `toneMapping` / `lighting` / `fog` 选项；批量路径与材质路径的 uniform 上传；`drawSealedRun`（fast-lane）与 `drawGroup`（legacy）的分组状态；`parseColor` |
| `packages/gfx/src/renderer/gpu/shaders.ts` | `ENGINE_UNIFORMS_WGSL`、`FRAME_LAYOUT`、`DEFAULT_VERTEX_WGSL`、`DEFAULT_FRAGMENT_WGSL` 的阴影、光照、雾、ACES、sRGB / 1/1.15 输出块 |
| `packages/gfx/src/renderer/gpu/index.ts`（关联核对） | `writeFrameUniforms()`、`drawGroup()`、`drawSealedRun()`、材质 built-in uniform 上传、`setShadowMap()` |
| `packages/gfx/src/renderer/base.ts`（关联核对） | `MATERIAL_BUILTIN_UNIFORMS`、`MATERIAL_SHADOW_UNIFORMS` |
| `packages/gfx/src/utils.ts`（关联核对） | `srgbToLinearChannel()`、`srgbToLinear()`、`parseColor()` |
| `packages/gfx/src/renderer/gl/post.ts`（关联核对） | `COPY_FRAGMENT` 的 ACES + gamma 2.2 输出 |
| `packages/gfx/src/renderer/gl/shadow.ts`（关联核对） | 阴影贴图尺寸（默认 2048，可 `setSize` 到 256..4096）与深度格式 |

不在本次范围：2D 混合方程、纹理坐标原点、相机矩阵、几何管线（由其他章节审查覆盖）。

---

## 2. 结论摘要

| ID | 严重级别 | 问题 | 标准依据 | gfx 现状 | 建议 |
| --- | --- | --- | --- | --- | --- |
| L-01 | **P0** | WebGPU 批量光照从未启用 | Lambert / 半球光照应作用于带法线的网格；GL / WebGPU 后端行为一致 | `gpu/index.ts:1756` 把 `useLighting` 恒写 0，且没有分组变体；`gpu/shaders.ts:285` 的光照分支是死代码 | 增加 lit uniform 变体或动态偏移，按 `hasNormals` 设置 `useLighting=1`；补后端等价测试 |
| L-02 | **P1** | ACES 在 `clamp` 之后执行，HDR 高光被提前截断 | ACES / Reinhard 应作用于线性 HDR 值，再 clamp 到 `[0,1]` | `shader.ts:311-315`、`gpu/shaders.ts:301-308`、`scene.ts:40-41`、`scene.ts:213-214` 都是先 clamp 再 ACES | 去掉前置 clamp，对 `max(color,0)` 做 ACES，再 clamp 后做 sRGB 编码；更新注释 |
| L-03 | **P1** | `SCENE_LIGHTING_GLSL` 与批量着色器 / `SCENE_LIGHTING_WGSL` 不一致 | 材质光照应与场景光照模型一致；GLSL / WGSL 孪生应等价 | `scene.ts:63-71` 用 `u_ambient + 0.8 * diff`（无半球、无 `u_sun`、无阴影）；`scene.ts:187-195` 用半球 + `u_sun`；批量 `shader.ts:286-295` 用半球 + `u_sun` + 阴影 | 把 GLSL 片段改成与 WGSL / 批量一致的半球公式；补 GL 材质 `u_ground` / `u_sun` 上传（见 L-04） |
| L-04 | **P1** | GL 材质通道未上传 `u_ground` / `u_sun` | `MATERIAL_BUILTIN_UNIFORMS` 承诺渲染器为每个材质填充这些 built-in | `base.ts:122-137` 列出 `u_ground` / `u_sun`；`gl/index.ts:1029-1031` 只上传 `u_lightDir` / `u_ambient` / `u_fogColor`；`gpu/index.ts:1118-1121` 上传了 ground / sun | 在 GL 材质通道补 `sceneVec('u_ground', ...)` 与 `uniform1f(u_sun, ...)`；补测试 |
| L-05 | **P1** | 材质输出片段始终执行 ACES，忽略 `toneMapping: 'none'` / `u_skipTonemap` | `toneMapping: 'none'` 应对所有 draw 生效；skybox / background 可跳过 tonemap | `scene.ts:26-55`、`scene.ts:198-228` 无条件 ACES；`MATERIAL_BUILTIN_UNIFORMS` 无 `u_useTonemap` / `u_skipTonemap`；两个后端的材质通道都不上传 | 把 `u_useTonemap`（及可选 `u_skipTonemap`）加入 built-in，两个材质通道上传，片段里按开关门控 ACES |
| L-06 | **P1** | `colorSpace: 'srgb'` 只控制输出，输入颜色未线性化 | 线性光渲染要求 sRGB 输入先解码到线性，再做光照，最后编码输出 | `gl/index.ts:303-312` 要求宿主自行传线性色；`utils.ts:76-110` 与 `gl/index.ts:2061-2075` 的 `parseColor` 返回 sRGB 值；clear / fog / lighting 默认值也未线性化 | 增加 `inputColorSpace` 或自动线性化 CSS 颜色；或把选项改名为 `outputColorSpace` 并显著文档化；补测试 |
| L-07 | **P1** | PBR 材质输出未经过色调映射 / sRGB 编码 | PBR 输出应走与场景一致的 exposure → tonemap → output transfer | `pbr.ts:180` 与 `pbr.ts:271` 直接输出线性 HDR；无 `u_srgbOut` / `u_useTonemap` / `sceneOutput` | 在 PBR 片段末尾接入 `SCENE_OUTPUT_GLSL` / `sceneOutput`，或提供带输出变换的官方变体并文档化 |
| L-08 | **P1** | GL fast-lane（`drawSealedRun`）泄漏 `u_useLighting` / `u_useFog` 状态 | 每次 draw 必须完整设置其依赖的 uniform 状态 | `gl/index.ts:1328-1482` 设置了 blend / shadow / skipTonemap / speckle / useTexture，但未设置 `u_useLighting` 与 `u_useFog`；legacy 路径在 `1560`、`1611-1613`、`1662-1665` 设置 | 在 `drawSealedRun` 中显式设置 `u_useLighting=0` 与 `u_useFog = fogEnabled && items.every(it => it.fog !== false)`；补回归测试 |
| L-09 | **P2** | WebGPU 的 `useShadow` / `useFog` 是帧级 uniform，缺少 GL 的分组语义 | 后端等价；per-item `fog: false` 与 `depthWrite=false` 的阴影 opt-out 应一致 | `gpu/index.ts:1757` `useShadow = shadowTexture ? 1 : 0`；`1763` `useFog = fogEnabled ? 1 : 0`；GL 在 `gl/index.ts:1539`、`1559` 按组设置 | 为 `useShadow` / `useFog` 增加分组 uniform 变体或动态偏移；补等价测试 |
| L-10 | **P2** | WGSL PCF 间距 2 texel，GLSL 为 8 texel；注释声称相同 | 后端等价；PCF 核半径应一致 | `gpu/shaders.ts:267-280` 循环 `-2..2 step 2`；`gl/shader.ts:275` 与 `scene.ts:130` 为 `8.0 / 2048.0` | 把 WGSL 循环改为 `-8..8 step 8`（或共享常量），修正注释；补等价测试 |
| L-11 | **P2** | PCF texel 尺寸硬编码 2048，`setSize()` 后失配 | PCF texel 应为 `1 / shadowMapSize` | `gl/shader.ts:275`、`scene.ts:130` 硬编码 `8.0 / 2048.0`；`gl/shadow.ts:63` 默认 2048，`132-140` 可改到 256..4096；`gl/index.ts:1100-1105` 已上传 `u_shadowMapSize` 但片段未用 | 批量着色器声明并使用 `u_shadowMapSize`；`SCENE_SHADOW_GLSL` 改用 `u_shadowMapSize`；WGSL 已用 `textureDimensions` |
| L-12 | **P2** | 阴影 `uvz.z` 缺少下界检查 | 阴影贴图深度在 `[0,1]`；`uvz.z < 0` 应视为在阴影贴图外 | `gl/shader.ts:265`、`gpu/shaders.ts:263`、`scene.ts:123` 只检查 `uvz.z <= 1.0` / `> 1.0` | 三处都补 `uvz.z >= 0.0` |
| L-13 | **P2** | PBR `normalize(V + L)` 在 `V = -L` 时可能产生 NaN | `normalize(0)` 未定义；应做零长度保护 | `pbr.ts:150`（GLSL）、`pbr.ts:247`（WGSL）直接 `normalize(V + L)` | 改为 `hv / max(length(hv), 1e-5)`（与教程演示一致） |
| L-14 | **P2** | PBR `u_roughness` 未 clamp，`ambientSpecular` 可能为负 | roughness 定义域为 `[0,1]` | `pbr.ts:158`、`pbr.ts:177`、`pbr.ts:255`、`pbr.ts:269` 直接使用 `u_roughness` | 在片元开头 `float roughness = clamp(u_roughness, 0.0, 1.0);` 并统一使用；WGSL 同理 |
| L-15 | **P2** | 缺少 exposure 控制 | HDR 管线应在 tonemap 前乘曝光系数 | `gl/index.ts:280-332`、`gpu/index.ts:2200-2226` 无 `exposure` 选项；`shader.ts`、`gpu/shaders.ts`、`pbr.ts` 无曝光 uniform | 增加 `exposure?: number`，在 ACES 前乘到颜色上，并暴露给材质 / 后处理 |
| L-16 | **P2** | 默认输出使用 `pow(color, 1/1.15)`，不是标准 sRGB | 标准 sRGB 为 IEC 61966-2-1 分段曲线；gamma 2.2 是近似，1/1.15 不是 sRGB | `gl/shader.ts:322-323`、`gpu/shaders.ts:313-314`、`scene.ts:48-49`、`scene.ts:219-220`；仅 `colorSpace: 'srgb'` 时走标准曲线 | 保留为 legacy 但显著文档化；考虑在下一个 major 默认切到 `'srgb'` 或加弃用提示 |
| L-17 | **P2** | 后处理 fallback copy 使用 gamma 2.2 且始终 ACES | 输出传递应与 `colorSpace` / `toneMapping` 一致 | `post.ts:114-129` `COPY_FRAGMENT` 无条件 ACES + `pow(c, 1/2.2)`；`gl/index.ts:1048` 在 post 模式下关闭材质的 `u_srgbOut` | 让 fallback copy 读取 `colorSpace` / `toneMapping`，或复用统一输出片段 |
| L-18 | **P2** | GL fast-lane `shadowActive` 未检查 `depthWrite`，与注释不符 | `depthWrite=false` 的组不应接收阴影（与 legacy 一致） | `gl/index.ts:1356-1359` 注释说 honor depthWrite，但代码是 `shadow && !first.skipTonemap`；legacy 在 `1539` 检查 `depthWrite === false` | 改为 `shadow && !first.skipTonemap && first.depthWrite !== false`（或检查整组） |
| L-19 | **P2** | `SCENE_SHADOW_GLSL` 仅 GLSL ES 3.00，无 WGSL 材质阴影对应物 | 后端等价；材质阴影能力应一致 | `scene.ts:113-139` 使用 `texture()`；`base.ts:139-149` 把阴影 uniform 排除在 `MATERIAL_BUILTIN_UNIFORMS` 外；`gpu/index.ts:1118-1126` 不上传阴影 uniform | 增加 WGSL `sceneShadow` 与 WebGPU 材质阴影 uniform，或明确文档化为 GL-only 限制 |

### 合规项（无需整改，简要确认）

- **Cook-Torrance 核心**：`pbr.ts:123-140` 的 GGX `D`、Smith-Schlick `G`、Schlick `F` 公式正确；`pbr.ts:159` 的 `F0 = mix(0.04, baseColor, metallic)`、`pbr.ts:165` 的 `D·G·F / (4·NdotV·NdotL)`、`pbr.ts:167` 的 `diffuse = baseColor·(1-metallic)/π`、`pbr.ts:169-170` 的 `radiance = lightColor·NdotL` 均符合标准 metallic/roughness 工作流与能量守恒。
- **sRGB 分段曲线**：`gl/shader.ts:316-321`、`gpu/shaders.ts:309-312`、`scene.ts:42-47`、`scene.ts:215-218` 在 `colorSpace: 'srgb'` 时使用标准分段曲线（12.92 线性段 + 2.4 次幂段），符合 IEC 61966-2-1。
- **ACES 拟合**：`(x(2.51x+0.03))/(x(2.43x+0.59)+0.14)` 是 Narkowicz 2015 的常用 ACES 近似，公式本身正确（执行顺序问题见 L-02）。
- **半球环境光**：`mix(ground, ambient, 0.5 + 0.5·n.y)` 是标准的半球环境光近似，作为 gfx 的默认光照选择可接受。
- **3×3 PCF**：GL 批量与 `SCENE_SHADOW_GLSL` 的 3×3 PCF 是标准阴影柔化技术（间距问题见 L-10 / L-11）。
- **GL 批量分组状态**：`u_useLighting`（`gl/index.ts:1576,1611-1613,1662-1665`）、`u_useShadow`（`1539-1549`）、`u_useFog`（`1559-1560`）、`u_skipTonemap`（`1553-1554`）在 legacy / resident 路径按组设置，语义正确（fast-lane 例外见 L-08 / L-18）。
- **`u_useTonemap` 批量路径**：GL（`gl/index.ts:449-450`）与 WebGPU（`gpu/index.ts:539,1766`）都正确响应 `toneMapping: 'none'`。
- **PBR 双面法线翻转**：`pbr.ts:147` / `pbr.ts:244` 的 `if (dot(N,V) < 0) N = -N` 是薄几何体双面渲染的常见做法。
- **PBR `k = α/2`**：`pbr.ts:160` / `pbr.ts:257` 是 Smith Schlick-GGX 的一种有效重映射（另一种常见形式是 `(roughness+1)²/8`）。
- **PBR `alpha = max(roughness², 1e-3)`**：`pbr.ts:158` / `pbr.ts:255` 的粗糙度下限是防止除零 / 过尖高光的实用保护。
- **法线变换近似**：`pbr.ts:94-97` 的 `mat3(u_model) * a_normal` 有注释说明仅适用于旋转 + 均匀缩放；一般情况应使用逆转置矩阵，注释已正确标注。

---

## 3. 详细发现

### L-01（P0）WebGPU 批量光照从未启用

**现象**
WebGPU 批量片元着色器包含完整的光照分支（`gpu/shaders.ts:285-291`），但帧 uniform 写入时把 `useLighting` 固定为 0（`gpu/index.ts:1756`），且没有任何按组切换的 uniform 变体。`hasNormals` 只影响 pipeline key 和顶点缓冲布局（`gpu/index.ts:1972,1986,2021-2024`），不影响 `useLighting`。

**标准**
带法线的网格应接受 Lambert / 半球光照；GL 与 WebGPU 后端应产生等价画面。

**影响**
WebGPU 后端上所有带法线的批量网格都只输出 albedo，不参与光照；GL 后端正常。属于静默的跨后端视觉分歧，现有测试未覆盖（`gpu/shaders.test.ts` 只断言布局偏移，不测光照开关）。

**证据**
```ts
// packages/gfx/src/renderer/gpu/index.ts:1756
p[FRAME_LAYOUT.useLighting / 4] = 0
```
```wgsl
// packages/gfx/src/renderer/gpu/shaders.ts:285-291
if (u.useLighting > 0.5) {
  let n = normalize(input.normal);
  let l = normalize(u.lightDir);
  let diff = max(dot(n, l), 0.0);
  let hemi = mix(u.ground, u.ambient, 0.5 + 0.5 * n.y);
  color = color * (hemi + u.sun * diff * shadowFactor);
}
```
对照 GL：`gl/index.ts:1576`（resident）、`1611-1613`（WebGL2）、`1662-1665`（WebGL1）按 `hasNormals` 设置 `u_useLighting`。

**整改建议**
1. 仿照 `uniformsSkipTonemap` 增加 `uniformsLit`（或使用动态偏移），在 `drawGroup` / `drawSealedRun` 中按 `s.hasNormals` 选择绑定。
2. 在 `writeFrameUniforms` 中为 lit 变体写 `useLighting = 1`。
3. 增加 WebGPU / GL 光照等价测试（同一带法线网格，比较中心像素）。

**工作量**：S–M（约 1–2 天，含测试）。

---

### L-02（P1）ACES 在 `clamp` 之后执行，HDR 高光被提前截断

**现象**
GL 批量、WebGPU 批量、GLSL 材质片段、WGSL 材质片段都在 ACES 之前先 `clamp(color, 0, 1)`，导致超过 1 的 HDR 值在进入 ACES 曲线前就被截成 1。

**标准**
ACES / Reinhard 等 tone mapping 的作用是把 `[0, ∞)` 的线性 HDR 亮度压到 `[0, 1)`；标准顺序是：线性光照 → 曝光 → tone mapping（对 HDR 值）→ clamp → sRGB 编码。先 clamp 再 ACES 只相当于对 LDR 值做一次对比度/去饱和变换，不能压缩高光。

**影响**
- 高光（> 1）直接变成纯白，丢失层次；ACES 的“高光滚降”特性没有生效。
- `shader.ts:307-308` 的注释 “Applied to HDR-ish values (up to ~1.4)” 与代码行为不符（clamp 后最大只有 1.0）。
- 与教程第 5 节演示的标准顺序不一致。

**证据**
```glsl
// packages/gfx/src/renderer/gl/shader.ts:311-315
if (!u_skipTonemap) {
  color = clamp(color, 0.0, 1.0);
  if (u_useTonemap) {
    color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  }
```
```wgsl
// packages/gfx/src/renderer/gpu/shaders.ts:301-308
if (u.skipTonemap > 0.5) {
  color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
} else {
  color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
  if (u.useTonemap > 0.5) {
    color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  }
```
材质片段同样：`materials/scene.ts:40-41`、`materials/scene.ts:213-214`。

**整改建议**
1. 去掉 ACES 前的 `clamp`；对 `max(color, 0.0)` 做 ACES。
2. ACES 之后再 `clamp(color, 0.0, 1.0)`，然后做 sRGB / 1/1.15 输出编码。
3. `u_skipTonemap` 分支保持直接 clamp。
4. 更新 `shader.ts:307-310` 注释，说明现在作用于真正的 HDR 值。
5. 增加 HDR 输入（如 2.0、4.0）的回归测试，确认 ACES 输出单调且 < 1。

**工作量**：S（数小时 + 视觉回归）。

---

### L-03（P1）`SCENE_LIGHTING_GLSL` 与批量着色器 / `SCENE_LIGHTING_WGSL` 不一致

**现象**
`SCENE_LIGHTING_GLSL` 使用 `albedo * (u_ambient + 0.8 * diff)`：没有半球环境光、没有 `u_sun`、硬编码 0.8、没有阴影。而批量着色器（`shader.ts:286-295`）和 `SCENE_LIGHTING_WGSL`（`scene.ts:187-195`）都使用 `hemi + u_sun * diff`。

**标准**
材质光照应与场景批量光照使用同一模型；GLSL 与 WGSL 孪生片段应数学等价。

**影响**
- GL 材质使用 `sceneLighting` 时，与旁边的批量图元亮度/色调不一致。
- 宿主设置 `lighting.sun` 或 `lighting.ground` 时，GL 材质不响应。
- 文档注释 “the batch renderer's Lambert term” 不准确。

**证据**
```glsl
// packages/gfx/src/materials/scene.ts:63-71
export const SCENE_LIGHTING_GLSL = `
uniform vec3 u_lightDir;
uniform vec3 u_ambient;

vec3 sceneLighting(vec3 albedo, vec3 normal) {
  float diff = max(dot(normalize(normal), normalize(u_lightDir)), 0.0);
  return albedo * (u_ambient + 0.8 * diff);
}
`
```
```wgsl
// packages/gfx/src/materials/scene.ts:187-195
fn sceneLighting(albedo: vec3<f32>, normal: vec3<f32>) -> vec3<f32> {
  let n = normalize(normal);
  let l = normalize(u.u_lightDir.xyz);
  let diff = max(dot(n, l), 0.0);
  let hemi = mix(u.u_ground.xyz, u.u_ambient.xyz, 0.5 + 0.5 * n.y);
  return albedo * (hemi + u.u_sun.x * diff);
}
```

**整改建议**
1. 把 `SCENE_LIGHTING_GLSL` 改为与 WGSL 相同的半球公式，声明 `u_ground` / `u_sun`。
2. 在 GL 材质通道补上传 `u_ground` / `u_sun`（见 L-04）。
3. 可选：给 `sceneLighting` 增加 `shadow` 参数（默认 1.0），让材质可以传入 `sceneShadow(worldPos)`。
4. 增加 GLSL / WGSL 片段等价测试。

**工作量**：S（约半天）。

---

### L-04（P1）GL 材质通道未上传 `u_ground` / `u_sun`

**现象**
`MATERIAL_BUILTIN_UNIFORMS` 声明渲染器会为每个材质填充 `u_ground` 和 `u_sun`（`base.ts:129-130`），WebGPU 材质通道确实上传了它们（`gpu/index.ts:1120-1121`），但 GL 材质通道只上传 `u_lightDir`、`u_ambient`、`u_fogColor`（`gl/index.ts:1029-1031`），没有 `u_ground` / `u_sun`。

**标准**
built-in uniform 契约应被两个后端一致履行；未上传的 uniform 默认值为 0，会导致材质得到错误的半球环境光 / 太阳强度。

**影响**
- GL 材质声明 `u_ground` / `u_sun` 时读到 0：半球环境光退化为 `mix(0, ambient, ...)`，太阳项为 0。
- 即使按 L-03 更新 `SCENE_LIGHTING_GLSL`，GL 材质仍会得到错误结果，直到补上上传。

**证据**
```ts
// packages/gfx/src/renderer/base.ts:122-137
export const MATERIAL_BUILTIN_UNIFORMS = [
  'u_viewProj', 'u_view', 'u_projection', 'u_model',
  'u_lightDir', 'u_ambient', 'u_ground', 'u_sun',
  'u_fogColor', 'u_fogDensity', 'u_useFog', 'u_fogPost', 'u_srgbOut', 'u_cameraPos',
] as const
```
```ts
// packages/gfx/src/renderer/gl/index.ts:1029-1031
sceneVec('u_lightDir', this.lightDirValue)
sceneVec('u_ambient', this.ambientValue)
sceneVec('u_fogColor', this.fogColorValue)
```
对照 WebGPU：`gpu/index.ts:1118-1121` 写入了 `lightDir`、`ambient`、`ground`、`sun`。

**整改建议**
1. 在 `gl/index.ts` 材质通道补：
   ```ts
   sceneVec('u_ground', this.groundValue)
   const sunLoc = record.uniforms.get('u_sun')
   if (sunLoc) gl.uniform1f(sunLoc, this.sunValue)
   ```
2. 增加测试：GL 材质声明 `u_ground` / `u_sun`，断言 uniform 值等于 `lighting.ground` / `lighting.sun`。

**工作量**：S（数小时）。

---

### L-05（P1）材质输出片段始终执行 ACES，忽略 `toneMapping: 'none'` / `u_skipTonemap`

**现象**
`SCENE_OUTPUT_GLSL`（`scene.ts:26-55`）和 `SCENE_OUTPUT_WGSL`（`scene.ts:198-228`）无条件执行 ACES，没有 `u_useTonemap` 或 `u_skipTonemap` 开关。`MATERIAL_BUILTIN_UNIFORMS` 不包含这两个 uniform，两个后端的材质通道也都不上传它们。

**标准**
`toneMapping: 'none'` 应对所有 draw（包括材质）生效；skybox / background 的 `skipTonemap` 语义也应一致。

**影响**
- 宿主设置 `toneMapping: 'none'` 时，批量图元跳过 ACES，但使用 `sceneOutput` 的材质仍然执行 ACES，画面不一致。
- 材质无法实现 skybox / background 的“跳过 tonemap”行为。
- 文档注释 “the batch renderer's exact tail” 不准确。

**证据**
```glsl
// packages/gfx/src/materials/scene.ts:40-41
color = clamp(color, 0.0, 1.0);
color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
```
```wgsl
// packages/gfx/src/materials/scene.ts:213-214
color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
```
`MATERIAL_BUILTIN_UNIFORMS`（`base.ts:122-137`）无 `u_useTonemap` / `u_skipTonemap`；GL 材质通道（`gl/index.ts:1029-1048`）与 WebGPU 材质通道（`gpu/index.ts:1118-1126`）均未上传。

**整改建议**
1. 把 `u_useTonemap`（以及可选的 `u_skipTonemap`）加入 `MATERIAL_BUILTIN_UNIFORMS` 和 `SCENE_WGSL_MEMBERS`。
2. 两个材质通道上传 `this.useTonemapValue` / `this.useTonemap`（以及 `skipTonemap`）。
3. 在 `SCENE_OUTPUT_GLSL` / `SCENE_OUTPUT_WGSL` 中用开关门控 ACES。
4. 更新注释，说明与批量尾部的对应关系。

**工作量**：S–M（约 1 天，含测试）。

---

### L-06（P1）`colorSpace: 'srgb'` 只控制输出，输入颜色未线性化

**现象**
`colorSpace: 'srgb'` 的注释明确要求宿主传入线性颜色（`gl/index.ts:303-312`、`gpu/index.ts:2218-2226`），但组件 API 的 CSS 颜色（`#rrggbb`、`rgb()`）经 `parseColor` 直接返回 sRGB 编码值（`utils.ts:76-110`、`gl/index.ts:2061-2075`），clear color（`gl/index.ts:583-584`）、fog color（`gl/index.ts:438-440`）、lighting 默认值（`gl/index.ts:420-424`）也都未线性化。`srgbToLinear` 工具存在（`utils.ts:55-65`），但不会自动调用。

**标准**
线性光渲染要求：sRGB 输入 → 解码到线性 → 线性空间光照 → tone mapping → sRGB 编码输出。输出编码与输入解码是两个独立环节。

**影响**
- 宿主设置 `colorSpace: 'srgb'` 但继续使用 `fill: '#ff8800'` 等 CSS 颜色时，颜色被当作线性值，输出时再编码一次，画面明显偏亮/发白。
- clear color、fog color、默认 lighting 颜色同样受影响。
- 选项名 `colorSpace` 容易被理解为“输入输出都按 sRGB 处理”，实际只控制输出。

**证据**
```ts
// packages/gfx/src/renderer/gl/index.ts:303-312
/**
 * Output transfer function. `'linear'` (default) keeps the historical
 * ACES + 1/1.15 gamma lift and expects sRGB-ish input colours.
 * `'srgb'` writes the standard sRGB curve, which is what a three.js /
 * Godot pipeline produces — the host must then pass LINEAR colours
 * (`srgbToLinear`).
 */
colorSpace?: 'linear' | 'srgb'
```
```ts
// packages/gfx/src/utils.ts:76-84
export function parseColor(colorStr: string): Color {
  ...
  if (colorStr.startsWith('#')) {
    const hex = colorStr.slice(1)
    const r = parseInt(hex.slice(0, 2), 16) / 255
    ...
```
`srgbToLinear` 定义在 `utils.ts:55-65`，但 `packages/gfx/src` 内没有自动调用点。

**整改建议**
1. 增加 `inputColorSpace?: 'srgb' | 'linear'`（默认 `'srgb'`），在 `parseColor` / 顶点颜色 / 贴图上传路径统一解码；或当 `colorSpace: 'srgb'` 时自动线性化 CSS 颜色。
2. 对 clear color、fog color、lighting 默认值做同样的线性化。
3. 若不想改行为，至少把选项改名为 `outputColorSpace`，并在类型注释和文档中显著说明“输入颜色仍需宿主自行线性化”。
4. 增加测试：`colorSpace: 'srgb'` + `#808080` 的输出应与线性 0.216 一致。

**工作量**：M（约 2–3 天，涉及颜色解析、贴图、测试）。

---

### L-07（P1）PBR 材质输出未经过色调映射 / sRGB 编码

**现象**
`PBR_FRAGMENT_SHADER` 末尾直接 `fragColor = vec4(color, 1.0);`（`pbr.ts:180`），`PBR_WGSL` 直接 `return vec4<f32>(color, 1.0);`（`pbr.ts:271`）。两个 PBR 着色器都没有 `u_srgbOut`、`u_useTonemap` 或 `sceneOutput`。

**标准**
PBR 输出是线性 HDR 颜色，应经过与场景一致的 exposure → tone mapping → output transfer，才能正确显示。

**影响**
- 直接使用 `PBR_FRAGMENT_SHADER` 作为材质时，输出是线性 HDR，写入 sRGB 画布会偏暗/高光截断，且与批量图元不一致。
- 宿主必须手动在 PBR 片段末尾拼接 `SCENE_OUTPUT_GLSL`，但官方 PBR 着色器没有提供这个组合，容易遗漏。

**证据**
```glsl
// packages/gfx/src/materials/pbr.ts:176-180
vec3 ambientDiffuse = u_baseColor * (1.0 - clamp(u_metallic, 0.0, 1.0)) * u_ambient;
vec3 ambientSpecular = F0 * u_ambient * (1.0 - u_roughness);
color += ambientDiffuse + ambientSpecular;

fragColor = vec4(color, 1.0);
```
```wgsl
// packages/gfx/src/materials/pbr.ts:268-271
color += u.baseColor.xyz * (1.0 - metallic) * u.ambient.xyz;
color += F0 * u.ambient.xyz * (1.0 - u.roughness.x);

return vec4<f32>(color, 1.0);
```

**整改建议**
1. 在 PBR 片段末尾接入 `SCENE_OUTPUT_GLSL` / `sceneOutput`（需要 L-05 的 `u_useTonemap` 支持）。
2. 或者提供 `PBR_FRAGMENT_SHADER_OUTPUT` / `PBR_WGSL_OUTPUT` 变体，并在文档中说明默认 PBR 着色器输出线性 HDR。
3. 增加测试：PBR 材质 + `colorSpace: 'srgb'` 的输出与批量路径一致。

**工作量**：S–M（约 1 天）。

---

### L-08（P1）GL fast-lane（`drawSealedRun`）泄漏 `u_useLighting` / `u_useFog` 状态

**现象**
`drawSealedRun`（`gl/index.ts:1328-1482`）设置了 blend、shadow、`u_skipTonemap`、`u_speckleStrength`、`u_useTexture`，但没有设置 `u_useLighting` 和 `u_useFog`。这两个 uniform 是程序级状态，会保留上一次 draw 的值。

**标准**
每次 draw 必须完整设置其依赖的 uniform 状态；不能依赖上一次 draw 的残留值。

**影响**
- 如果前一个 legacy 组是带法线的受光组（`u_useLighting=1`），随后绘制的 sealed 网格（无 normal attribute）会继承 `u_useLighting=1`。`a_normal` 使用默认值 `(0,0,0)`，`normalize(0)` 未定义，可能产生 NaN 或退化为半球环境光，导致 sealed 网格变黑/染色。
- 如果前一个组开启了雾（`u_useFog=1`），sealed 网格会被错误地加雾；反之，如果前一个组关闭了雾，sealed 网格在开启雾的场景中不会加雾。

**证据**
```ts
// packages/gfx/src/renderer/gl/index.ts:1353-1372（drawSealedRun）
this.shader.use()
this.uploadFrameUniforms()
...
if (this.skipTonemapLoc) gl.uniform1i(this.skipTonemapLoc, first.skipTonemap ? 1 : 0)
if (this.speckleStrengthLoc) gl.uniform1f(this.speckleStrengthLoc, items[start].speckleStrength ?? 0)
// 没有 u_useLighting / u_useFog
```
对照 legacy 路径：`gl/index.ts:1560` 设置 `u_useFog`，`1611-1613` / `1662-1665` 设置 `u_useLighting`。

**整改建议**
1. 在 `drawSealedRun` 中显式设置：
   ```ts
   if (this.useLightingLoc) gl.uniform1i(this.useLightingLoc, 0)
   const useFog = this.fogEnabled && items.every((it) => it.fog !== false)
   if (this.useFogLoc) gl.uniform1i(this.useFogLoc, useFog ? 1 : 0)
   ```
2. 增加回归测试：先绘制一个受光/带雾的 legacy 组，再绘制 sealed 网格，断言 sealed 网格不受光照/雾影响（或按 `fog` 标志正确加雾）。

**工作量**：S（数小时）。

---

### L-09（P2）WebGPU 的 `useShadow` / `useFog` 是帧级 uniform，缺少 GL 的分组语义

**现象**
WebGPU 的 `writeFrameUniforms` 把 `useShadow` 设为 `this.shadowTexture ? 1 : 0`（`gpu/index.ts:1757`），把 `useFog` 设为 `this.fogEnabled ? 1 : 0`（`gpu/index.ts:1763`），都是帧级值。GL 后端按组设置：`u_useShadow` 在 `gl/index.ts:1539` 检查 `depthWrite`，`u_useFog` 在 `gl/index.ts:1559` 检查 `items.every(it => it.fog !== false)`。

**标准**
后端等价；per-item `fog: false` 与 `depthWrite=false` 的阴影 opt-out 应在两个后端一致。

**影响**
- WebGPU 上所有组（包括背景/透明组）都会采样阴影贴图。
- WebGPU 上 `fog: false` 的图元仍会被加雾。

**证据**
```ts
// packages/gfx/src/renderer/gpu/index.ts:1757,1763
p[FRAME_LAYOUT.useShadow / 4] = this.shadowTexture ? 1 : 0
...
p[FRAME_LAYOUT.useFog / 4] = this.fogEnabled ? 1 : 0
```
对照 GL：`gl/index.ts:1539`、`1559`。

**整改建议**
1. 仿照 `uniformsSkipTonemap` 增加 `useShadow` / `useFog` 的分组变体（或使用动态偏移）。
2. 在 `drawGroup` / `drawSealedRun` 中按组选择绑定。
3. 增加 WebGPU / GL 等价测试。

**工作量**：M（约 1–2 天）。

---

### L-10（P2）WGSL PCF 间距 2 texel，GLSL 为 8 texel

**现象**
WGSL 阴影采样循环 `for (var y = -2; y <= 2; y = y + 2)`（`gpu/shaders.ts:274-275`），即偏移 `-2, 0, +2` texel；注释写 “same spacing (2 texels apart)”。GLSL 批量与 `SCENE_SHADOW_GLSL` 使用 `float texel = 8.0 / 2048.0;`（`gl/shader.ts:275`、`scene.ts:130`），即偏移 `-8, 0, +8` texel。

**标准**
后端等价；PCF 核半径应一致，否则阴影半影宽度不同。

**影响**
WebGPU 的阴影边缘比 GL 紧得多，跨后端画面不一致。

**证据**
```wgsl
// packages/gfx/src/renderer/gpu/shaders.ts:267-280
// The shadow map is r32float, which is UNFILTERABLE — ...
// 3x3 PCF taps are integer textureLoad reads. Same 9 samples as the
// GLSL path, same spacing (2 texels apart).
...
for (var y = -2; y <= 2; y = y + 2) {
  for (var x = -2; x <= 2; x = x + 2) {
```
```glsl
// packages/gfx/src/renderer/gl/shader.ts:275
float texel = 8.0 / 2048.0;
```

**整改建议**
1. 把 WGSL 循环改为 `-8..8 step 8`（或提取共享常量 `PCF_TEXEL_SPACING = 8`）。
2. 修正注释。
3. 增加跨后端阴影截图/像素对比测试。

**工作量**：S（数小时）。

---

### L-11（P2）PCF texel 尺寸硬编码 2048，`setSize()` 后失配

**现象**
GL 批量着色器（`gl/shader.ts:275`）和 `SCENE_SHADOW_GLSL`（`scene.ts:130`）都硬编码 `8.0 / 2048.0`。阴影贴图默认 2048（`gl/shadow.ts:63`），但 `setSize()` 允许改到 256..4096（`gl/shadow.ts:132-140`）。GL 材质通道已经上传 `u_shadowMapSize`（`gl/index.ts:1100-1105`），但 `SCENE_SHADOW_GLSL` 没有使用它；批量着色器也没有声明该 uniform。

**标准**
PCF texel 尺寸应为 `1 / shadowMapSize`，随阴影贴图分辨率变化。

**影响**
调用 `setSize()` 后，PCF 核在世界空间中的半径会随分辨率变化（例如 1024 时半径翻倍，4096 时减半），阴影半影与预期不符。

**证据**
```glsl
// packages/gfx/src/renderer/gl/shader.ts:275
float texel = 8.0 / 2048.0;
```
```glsl
// packages/gfx/src/materials/scene.ts:130
float texel = 8.0 / 2048.0;
```
```ts
// packages/gfx/src/renderer/gl/shadow.ts:63,132-140
private size = 2048
...
setSize(size: number): void {
  const next = Math.max(256, Math.min(4096, size | 0))
```
WGSL 已使用 `textureDimensions(u_shadowMap)`（`gpu/shaders.ts:271`），是正确的。

**整改建议**
1. 批量着色器声明 `uniform vec2 u_shadowMapSize;`，用 `8.0 / u_shadowMapSize.x`。
2. `SCENE_SHADOW_GLSL` 声明并使用 `u_shadowMapSize`（材质通道已上传）。
3. 在 `setSize()` 后更新 uniform。
4. 增加测试：改变阴影贴图尺寸后 PCF 间距仍为 8 texel。

**工作量**：S（数小时）。

---

### L-12（P2）阴影 `uvz.z` 缺少下界检查

**现象**
GL 批量（`gl/shader.ts:265`）、WebGPU 批量（`gpu/shaders.ts:263`）、`SCENE_SHADOW_GLSL`（`scene.ts:123`）都只检查 `uvz.z <= 1.0`（或 `> 1.0`），没有检查 `uvz.z >= 0.0`。

**标准**
阴影贴图深度在 `[0, 1]`；`uvz.z < 0` 表示片元在近平面之外，应视为在阴影贴图外（返回 1.0 / lit）。

**影响**
`ndc.z < -1` 的片元会以负深度采样阴影贴图；比较 `sd < cur - bias` 通常为 false（返回 lit），所以多数情况下无害，但边界检查不完整，部分驱动上可能产生未定义采样行为。

**证据**
```glsl
// packages/gfx/src/renderer/gl/shader.ts:265
if (uvz.x >= 0.0 && uvz.x <= 1.0 && uvz.y >= 0.0 && uvz.y <= 1.0 && uvz.z <= 1.0) {
```
```wgsl
// packages/gfx/src/renderer/gpu/shaders.ts:263
if (uvz.x >= 0.0 && uvz.x <= 1.0 && uvz.y >= 0.0 && uvz.y <= 1.0 && uvz.z <= 1.0) {
```
```glsl
// packages/gfx/src/materials/scene.ts:123
if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z > 1.0) return 1.0;
```

**整改建议**
三处都补 `uvz.z >= 0.0`（或 `uvz.z < 0.0` 时返回 1.0）。

**工作量**：S（分钟级）。

---

### L-13（P2）PBR `normalize(V + L)` 在 `V = -L` 时可能产生 NaN

**现象**
`PBR_FRAGMENT_SHADER`（`pbr.ts:150`）和 `PBR_WGSL`（`pbr.ts:247`）直接 `normalize(V + L)`。当视线方向与光源方向恰好相反（`V = -L`，例如背光且视线正对表面）时，`V + L = 0`，`normalize(0)` 在 GLSL / WGSL 中未定义，可能产生 NaN。

**标准**
向量归一化前应做零长度保护；`normalize(0)` 不是合法输入。

**影响**
背光片元可能出现 NaN，导致黑色/白色像素或高光闪烁。

**证据**
```glsl
// packages/gfx/src/materials/pbr.ts:149-150
vec3 L = normalize(u_lightDir);
vec3 H = normalize(V + L);
```
```wgsl
// packages/gfx/src/materials/pbr.ts:246-247
let L = normalize(u.lightDir.xyz);
let H = normalize(V + L);
```
对照教程演示的批量着色器已使用 `hv / max(length(hv), 1e-5)`。

**整改建议**
```glsl
vec3 hv = V + L;
vec3 H = hv / max(length(hv), 1e-5);
```
WGSL 同理。增加背光测试用例。

**工作量**：S（分钟级）。

---

### L-14（P2）PBR `u_roughness` 未 clamp

**现象**
`PBR_FRAGMENT_SHADER` 中 `alpha = max(u_roughness * u_roughness, 1e-3)`（`pbr.ts:158`），`ambientSpecular = F0 * u_ambient * (1.0 - u_roughness)`（`pbr.ts:177`）；WGSL 同样（`pbr.ts:255`、`pbr.ts:269`）。`u_roughness` 没有 clamp 到 `[0,1]`。

**标准**
`PbrMaterial.roughness` 的文档定义域是 `[0,1]`；着色器应对输入做防御性 clamp。

**影响**
- `roughness > 1` 时 `alpha > 1`，GGX 分布不再归一化，高光异常。
- `roughness > 1` 时 `ambientSpecular` 变为负值，环境光出现负能量。
- `roughness < 0` 时 `alpha` 被 `max(..., 1e-3)` 兜底，但 `ambientSpecular` 会大于 `F0 * u_ambient`。

**证据**
```glsl
// packages/gfx/src/materials/pbr.ts:158,177
float alpha = max(u_roughness * u_roughness, 1e-3);
...
vec3 ambientSpecular = F0 * u_ambient * (1.0 - u_roughness);
```
```wgsl
// packages/gfx/src/materials/pbr.ts:255,269
let alpha = max(u.roughness.x * u.roughness.x, 1e-3);
...
color += F0 * u.ambient.xyz * (1.0 - u.roughness.x);
```

**整改建议**
在片元开头：
```glsl
float roughness = clamp(u_roughness, 0.0, 1.0);
```
后续统一使用 `roughness`；WGSL 同理。

**工作量**：S（分钟级）。

---

### L-15（P2）缺少 exposure 控制

**现象**
渲染器选项（`gl/index.ts:280-332`、`gpu/index.ts:2200-2226`）没有 `exposure`；批量着色器、PBR 着色器、材质输出片段都没有曝光 uniform。`post.ts:92` 有 “auto-exposure stats” 的注释，但没有曝光参数。

**标准**
HDR 管线通常在 tone mapping 之前乘曝光系数：`L = L_scene * exposure`，用于模拟相机光圈/快门或做亮度调节。

**影响**
宿主无法在不改着色器的情况下调节曝光；教程第 5 节教授的 exposure 概念在 gfx 中没有对应 API。

**证据**
- `gl/index.ts:303-319` 只有 `colorSpace` / `toneMapping` 选项。
- `gpu/index.ts:2218-2226` 同样只有 `colorSpace` / `toneMapping`。
- `shader.ts:311-315`、`gpu/shaders.ts:301-308`、`pbr.ts:169-170` 均无曝光乘法。

**整改建议**
1. 在 `RenderContextOptions` 增加 `exposure?: number`（默认 1.0）。
2. 在 ACES 之前乘 `exposure`（批量、材质、PBR、后处理）。
3. 暴露 `u_exposure` 给材质 built-in。
4. 增加测试：`exposure: 2` 时输出亮度约为 `exposure: 1` 的两倍（在 ACES 线性段）。

**工作量**：M（约 1–2 天）。

---

### L-16（P2）默认输出使用 `pow(color, 1/1.15)`，不是标准 sRGB

**现象**
默认 `colorSpace: 'linear'` 下，输出传递是 `pow(color, vec3(1.0 / 1.15))`（`gl/shader.ts:322-323`、`gpu/shaders.ts:313-314`、`scene.ts:48-49`、`scene.ts:219-220`）。只有 `colorSpace: 'srgb'` 时才使用标准 sRGB 分段曲线。

**标准**
标准 sRGB 传递函数是 IEC 61966-2-1 的分段曲线（线性段 12.92 + 2.4 次幂段）；gamma 2.2 是近似；`1/1.15` 不是 sRGB。

**影响**
默认输出比标准 sRGB 更亮/更平，颜色与 sRGB 参考管线不一致；宿主需要显式设置 `colorSpace: 'srgb'` 并自行线性化输入才能得到标准结果。

**证据**
```glsl
// packages/gfx/src/renderer/gl/shader.ts:322-323
} else {
  color = pow(color, vec3(1.0 / 1.15));
}
```
```wgsl
// packages/gfx/src/renderer/gpu/shaders.ts:313-314
} else {
  color = pow(color, vec3<f32>(1.0 / 1.15));
}
```

**整改建议**
- 这是 gfx 的历史默认值，属于有意为之的取舍（见第 4 节）。
- 建议在文档和类型注释中显著标注“默认不是标准 sRGB”；考虑在下一个 major 版本默认切到 `'srgb'`，或提供弃用警告。
- 如果保留默认值，建议在 `colorSpace` 选项旁增加 `legacyGamma` 说明，避免宿主误以为默认就是 sRGB。

**工作量**：S（文档）/ M（破坏性默认变更）。

---

### L-17（P2）后处理 fallback copy 使用 gamma 2.2 且始终 ACES

**现象**
`post.ts:114-129` 的 `COPY_FRAGMENT` 无条件执行 ACES，然后 `pow(c, vec3(1.0 / 2.2))`。它不读取 `colorSpace` 或 `toneMapping`。`gl/index.ts:1048` 在 post 模式下关闭材质的 `u_srgbOut`，由后处理管线负责输出传递。

**标准**
输出传递应与 `colorSpace` 一致；fallback 路径应与主路径一致。

**影响**
当后处理管线失败、回退到 `copySceneToCanvas()` 时，输出使用 gamma 2.2 而不是标准 sRGB 分段曲线，且忽略 `toneMapping: 'none'`。

**证据**
```glsl
// packages/gfx/src/renderer/gl/post.ts:119-127
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
void main() {
  vec3 c = max(texture(tSrc, vUv).rgb, vec3(0.0));
  c = aces(c);
  c = pow(c, vec3(1.0 / 2.2));
  fragColor = vec4(c, 1.0);
}
```

**整改建议**
让 `COPY_FRAGMENT` 读取 `u_srgbOut` / `u_useTonemap`（或复用 `SCENE_OUTPUT_GLSL` 的尾部逻辑），与主路径保持一致。

**工作量**：S（数小时）。

---

### L-18（P2）GL fast-lane `shadowActive` 未检查 `depthWrite`

**现象**
`drawSealedRun` 的注释说 “honor the same depthWrite rule as legacy (skip for depthWrite=false)”（`gl/index.ts:1356-1357`），但代码是 `const shadowActive = shadow && !first.skipTonemap`（`gl/index.ts:1359`），没有检查 `depthWrite`。legacy 路径在 `gl/index.ts:1539` 检查 `!items.some((it) => it.depthWrite === false)`。

**标准**
`depthWrite=false` 的组（背景、透明物体）不应接收阴影，与 legacy 一致。

**影响**
如果 sealed 网格设置了 `depthWrite=false`，它仍会采样阴影贴图，可能出现背景/透明物体被阴影压暗。

**证据**
```ts
// packages/gfx/src/renderer/gl/index.ts:1356-1359
// Shadow map: fast-lane items are opaque world geometry by default;
// honor the same depthWrite rule as legacy (skip for depthWrite=false).
const shadow = this.getShadow()
const shadowActive = shadow && !first.skipTonemap
```

**整改建议**
改为 `const shadowActive = shadow && !first.skipTonemap && first.depthWrite !== false`（或检查整组 `items.every(it => it.depthWrite !== false)`）。

**工作量**：S（分钟级）。

---

### L-19（P2）`SCENE_SHADOW_GLSL` 仅 GLSL ES 3.00，无 WGSL 材质阴影对应物

**现象**
`SCENE_SHADOW_GLSL`（`scene.ts:113-139`）使用 GLSL ES 3.00 的 `texture()`，只适用于 WebGL2 材质。`MATERIAL_SHADOW_UNIFORMS` 被排除在 `MATERIAL_BUILTIN_UNIFORMS` 之外（`base.ts:139-149`），WebGPU 材质通道不上传阴影 uniform（`gpu/index.ts:1118-1126`）。

**标准**
后端等价；材质阴影能力应一致，或明确文档化为限制。

**影响**
WebGPU 材质无法接收方向光阴影；GL 材质可以。跨后端材质表现不一致。

**证据**
```ts
// packages/gfx/src/renderer/base.ts:139-149
/**
 * Shadow uniforms the GL material pass fills for every material that declares
 * them (see `SCENE_SHADOW_GLSL`). Kept out of `MATERIAL_BUILTIN_UNIFORMS` so
 * the WebGPU material uniform layout is unchanged.
 */
export const MATERIAL_SHADOW_UNIFORMS = [
  'u_shadowMap', 'u_shadowMatrix', 'u_useShadow', 'u_shadowMapSize',
] as const
```
```glsl
// packages/gfx/src/materials/scene.ts:133
float sd = texture(u_shadowMap, uvz.xy + vec2(float(x), float(y)) * texel).r;
```

**整改建议**
1. 增加 WGSL `sceneShadow` 函数与 WebGPU 材质阴影 uniform（`texture_2d<f32>` + `textureLoad`，与批量 WGSL 一致）。
2. 或者明确在文档中标注“材质阴影目前仅 WebGL2 支持”，并在类型层面提示。

**工作量**：M（约 1–2 天）。

---

## 4. 有意为之的取舍

以下行为是 gfx 的设计选择或已文档化的简化，不应按“bug”处理；建议保留并在文档中说明边界。

### 4.1 半球环境光 + 方向光（`shader.ts:286-295`、`gpu/shaders.ts:285-291`）

- **做法**：`hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y)`，再乘 `u_sun * diff * shadowFactor`。
- **评价**：半球环境光是实时渲染中常见的低成本间接光近似；方向光 + Lambert 是标准简化。它不满足能量守恒（没有 `1/π`），但作为默认的“够用”光照模型是合理的。
- **建议**：文档中说明这是非能量守恒的经典实时模型；需要物理正确时使用 PBR 材质。

### 4.2 3×3 PCF 阴影（`shader.ts:257-284`、`gpu/shaders.ts:258-283`、`scene.ts:113-139`）

- **做法**：3×3 采样取平均，bias 0.001，GL 间距 8 texel。
- **评价**：PCF 是标准阴影柔化技术；3×3 是性能与质量的折中。间距不一致（L-10）和硬编码 2048（L-11）是 bug，不是取舍。
- **建议**：保留 3×3，但统一间距并动态读取阴影贴图尺寸。

### 4.3 默认 `1/1.15` gamma lift（`shader.ts:322-323`、`gpu/shaders.ts:313-314`、`scene.ts:48-49`、`scene.ts:219-220`）

- **做法**：默认 `colorSpace: 'linear'` 使用 `pow(color, 1/1.15)`，并期望 sRGB-ish 输入颜色。
- **评价**：这是 gfx 的历史默认值，不是标准 sRGB；它让默认画面更亮，但会偏离 sRGB 参考管线。
- **建议**：保留为 legacy 默认，但必须显著文档化；新项目建议使用 `colorSpace: 'srgb'` + 线性输入。长期考虑在 major 版本切换默认值。

### 4.4 常数 ambient 作为 IBL 占位（`pbr.ts:172-178`、`pbr.ts:268-269`）

- **做法**：`ambientDiffuse = baseColor * (1 - metallic) * u_ambient`，`ambientSpecular = F0 * u_ambient * (1 - roughness)`。
- **评价**：这是单方向光之外的廉价环境光占位，不是物理正确的 IBL；源码注释已明确说明“Replacing these two lines with real prefiltered environment lookups is the natural next step”。
- **建议**：保留并文档化；后续接入 split-sum IBL（预过滤镜面贴图 + 辐照度贴图 + BRDF LUT）。

### 4.5 PBR 双面法线翻转（`pbr.ts:147`、`pbr.ts:244`）

- **做法**：`if (dot(N, V) < 0.0) N = -N;`。
- **评价**：薄几何体（平面、叶子、披风）双面渲染的常见做法；标准 PBR 通常假设单面，但双面翻转是合理的扩展。
- **建议**：保留；文档说明它会让背面也参与光照。

### 4.6 PBR `k = α/2` 与 `alpha = max(roughness², 1e-3)`（`pbr.ts:158-160`、`pbr.ts:255-257`）

- **做法**：Smith Schlick-GGX 使用 `k = α/2`；粗糙度平方后下限 `1e-3`。
- **评价**：`k` 的重映射有多种常见变体（`(roughness+1)²/8`、`α/2` 等），`α/2` 是有效选择；`1e-3` 下限防止 `roughness=0` 时 GGX 除零/过尖。
- **建议**：保留；文档说明所用变体，便于与其他引擎对比。

### 4.7 法线变换近似（`pbr.ts:94-97`）

- **做法**：`v_normal = mat3(u_model) * a_normal;`。
- **评价**：对旋转 + 均匀缩放正确；非均匀缩放需要逆转置矩阵。源码注释已明确说明这是近似。
- **建议**：保留；如果未来支持非均匀缩放材质，再引入逆转置法线矩阵。

### 4.8 材质光照片段不包含阴影（`scene.ts:63-71`、`scene.ts:187-195`）

- **做法**：`sceneLighting` 只返回光照颜色，阴影由 `sceneShadow` 单独提供，材质自行相乘。
- **评价**：这是模块化设计，避免强制材质采样阴影贴图；`SCENE_SHADOW_GLSL` 的文档已说明“Multiply the sun's direct term by the returned factor”。
- **建议**：保留；可在 `sceneLighting` 增加可选 `shadow` 参数以简化使用。

### 4.9 材质片段使用 `float` 而非 `bool` 的 uniform（`scene.ts:29-31`、`scene.ts:116`）

- **做法**：`SCENE_OUTPUT_GLSL` 用 `float u_useFog` / `u_fogPost` / `u_srgbOut`，批量着色器用 `bool`；材质通道用 `uniform1f`，批量用 `uniform1i`。
- **评价**：各自内部一致，不是 bug；GLSL ES 1.00 的材质片段（如果使用）不支持 `bool` uniform 的某些写法，用 `float` 更兼容。
- **建议**：保留；文档说明材质片段的 uniform 类型与批量着色器不同。

---

## 5. 优先整改路线

### 第一阶段：P0（立即）

1. **L-01**：修复 WebGPU 批量光照未启用。增加 lit uniform 变体，按 `hasNormals` 设置 `useLighting=1`，补跨后端光照等价测试。

### 第二阶段：P1（本迭代）

2. **L-02**：调整 ACES 顺序（HDR → ACES → clamp → sRGB），同步修改 GL 批量、WebGPU 批量、GLSL / WGSL 材质片段，更新注释与回归测试。
3. **L-03 + L-04**：统一 `SCENE_LIGHTING_GLSL` 与 `SCENE_LIGHTING_WGSL` / 批量着色器；在 GL 材质通道补 `u_ground` / `u_sun` 上传。
4. **L-05**：把 `u_useTonemap`（及可选 `u_skipTonemap`）加入材质 built-in，两个后端上传，材质输出片段门控 ACES。
5. **L-06**：明确输入 / 输出颜色空间契约；增加 `inputColorSpace` 或自动线性化 CSS 颜色 / clear / fog / lighting 默认值；或重命名为 `outputColorSpace` 并显著文档化。
6. **L-07**：PBR 材质接入 `sceneOutput`（或提供带输出变换的官方变体）。
7. **L-08**：`drawSealedRun` 显式设置 `u_useLighting=0` 与 `u_useFog`，补回归测试。

### 第三阶段：P2（后续迭代）

8. **L-09**：WebGPU 的 `useShadow` / `useFog` 分组语义。
9. **L-10 + L-11**：统一 PCF 间距（8 texel）并动态读取阴影贴图尺寸。
10. **L-12**：补 `uvz.z >= 0.0` 检查。
11. **L-13 + L-14**：PBR `normalize(V + L)` 零长度保护；`u_roughness` clamp。
12. **L-15**：增加 `exposure` 选项与 uniform。
13. **L-16**：文档化默认 `1/1.15` gamma lift；评估 major 版本默认切到 `'srgb'`。
14. **L-17**：后处理 fallback copy 与 `colorSpace` / `toneMapping` 对齐。
15. **L-18**：fast-lane `shadowActive` 检查 `depthWrite`。
16. **L-19**：WGSL 材质阴影支持或明确文档化 GL-only 限制。

---

## 附：审查方法

- 逐行阅读上述文件，核对 uniform 声明、上传路径、着色器分支与注释。
- 对每个发现，确认了“声明 / 上传 / 使用”三处是否一致，以及 GL / WebGPU 两个后端是否等价。
- 行号基于当前工作树；如后续代码变动，请以符号名（如 `drawSealedRun`、`SCENE_LIGHTING_GLSL`）为准重新定位。
