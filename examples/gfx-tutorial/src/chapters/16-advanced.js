/**
 * Chapter 16 — Advanced map: materials, post-processing, shadows, instancing,
 * the sealed fast lane and the WebGPU backend.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;

  var FEATURES = [
    {
      tag: 'materials/',
      title: '材质通道：自定义着色器',
      body: '<strong>通用做法：</strong>用自定义顶点/片元着色器描述材质，自己声明顶点属性与 uniform；PBR 通常采用 Cook-Torrance 微表面模型（GGX 法线分布、Smith 几何项、Schlick 菲涅尔）。<strong>gfx 的实现：</strong><code>createMaterial</code> 编译着色器并声明交错属性/uniform，渲染器自动补上 16 个内置 uniform（相机、光照、地面/太阳、雾、<code>u_useTonemap</code>/<code>u_skipTonemap</code>、<code>u_srgbOut</code>、相机位置等）和 4 个按需填充的阴影 uniform；<code>drawMaterial</code> 提交绘制，<code>releaseMaterial</code> / <code>destroyMaterial</code> 释放。<code>MaterialOptions</code> 支持 <code>transparent</code>、<code>premultiplied</code>、<code>skipTonemap</code>、depth/cull 开关，GL 材质 Pass 每次 draw 复位混合/剔除状态。组件层用 <code>&lt;material&gt;</code>（<code>components/3d/primitives/material.ts</code>）声明式提交，首次绘制编译一次，之后每帧更新 <code>values</code>/<code>textures</code>/<code>textureOptions</code>；<code>castShadow</code> 让材质进入阴影 Pass，<code>reflectionHidden</code>/<code>reflectionSource</code> 参与平面反射 pre-pass。PBR 在 <code>materials/pbr.ts</code>（能量守恒 BRDF、逆转置法线矩阵、输出管理变体），场景光照/输出/阴影片段在 <code>materials/scene.ts</code>。',
      src: 'renderer/base.ts · components/3d/primitives/material.ts · materials/pbr.ts · materials/scene.ts',
    },
    {
      tag: 'renderer/post-types.ts · gl/post.ts · gpu/post.ts',
      title: '后处理：HDR 目标 + 全屏 Pass',
      body: '<strong>通用做法：</strong>先把场景渲染到离屏 HDR 颜色目标（常带深度纹理），再用全屏三角形依次执行亮部提取、可分离高斯模糊、色调映射（如 ACES）、FXAA 等屏幕空间 Pass，最后合成到屏幕。<strong>gfx 的实现：</strong>后端无关的 <code>PostPipeline</code>/<code>PostContext</code>/<code>PostTarget</code> 契约在 <code>renderer/post-types.ts</code>；GL 实现 <code>PostRuntime</code>/<code>PostContext</code>（<code>renderer/gl/post.ts</code>），WebGPU 实现 <code>GpuPostRuntime</code>/<code>GpuPostContext</code>/<code>GpuPostTarget</code>（<code>renderer/gpu/post.ts</code>），同一份 pipeline（同时提供 <code>fragment</code> 与 <code>wgsl</code>）可跑在两个后端。管线通过 <code>PostContext</code> 创建目标、编译并执行全屏 Pass；<code>PostFrameInfo</code> 提供尺寸、视图/投影、相机、<code>time</code>/<code>dt</code> 以及本帧的 <code>shadowMap</code>/<code>shadowMatrix</code>；<code>PostPassOptions</code> 支持 <code>fragment</code>（WebGL GLSL ES 3.00）/ <code>wgsl</code>（WebGPU）/ <code>defines</code> / <code>uniforms</code> / <code>textures</code> / <code>target</code> / <code>depthTest</code> / <code>depthWrite</code> / <code>blend</code> / <code>clear</code>，<code>PostTargetOptions</code> 还支持 <code>mipmaps</code>。通过 <code>RenderContextOptions.post</code> 或 <code>setPost()</code> 显式开启，<code>getPost()</code> 取回当前管线，<code>createPostTarget()</code>/<code>generateMipmap()</code> 供宿主反射等前置 Pass 使用；不装 pipeline 时走直画路径。GL 后处理要求 WebGL2，HDR 目标优先 <code>RGBA16F</code>，不支持浮点渲染目标时回退 <code>RGBA8</code>；WebGPU 支持 <code>rgba16float</code>/<code>r16float</code>/<code>r8unorm</code> 等目标格式。<code>readPixel()</code> 在 GL 上同步返回；WebGPU 没有同步 readPixels，返回最近一次异步解析的像素（落后一帧），首次解析前返回 <code>null</code>。',
      src: 'renderer/post-types.ts · renderer/gl/post.ts · renderer/gpu/post.ts · renderer/gpu/mipmap.ts',
    },
    {
      tag: 'renderer/gl/shadow.ts · renderer/gpu/shadow.ts',
      title: '阴影贴图：光源视角的深度',
      body: '<strong>通用做法：</strong>从光源视角渲染一张深度图（light-space depth），主 Pass 把世界坐标变换到光源裁剪空间，比较当前深度与深度图，并用 PCF（Percentage-Closer Filtering）在邻域采样来软化阴影边缘；bias 用来避免自阴影（shadow acne）。<strong>gfx 的实现：</strong>GL 的 <code>ShadowRenderer</code> 用正交投影渲染平行光深度到 2048² 深度纹理（<code>setShadowMapSize()</code> 可调 256..4096），支持交错的材质顶点缓冲（<code>stride</code>/<code>positionOffset</code>）与静态投影体（<code>staticContent</code>，变换后的世界坐标缓冲常驻 GPU）；WebGPU 的 <code>GpuShadowMap</code>（<code>renderer/gpu/shadow.ts</code>）把深度写进 <code>r32float</code> 颜色目标，并在光源顶点着色器里翻转 clip Y、把 z 重映射到 [0,1]，使主着色器沿用与 GL 相同的 <code>ndc * 0.5 + 0.5</code> 约定。两个后端主着色器都用 <code>u_shadowMatrix</code> 做 3×3 PCF（间隔 8/2048 并按阴影图尺寸缩放；WebGPU 用 <code>textureLoad</code> 读取不可过滤的 <code>r32float</code>）；默认每两帧更新一次阴影图（<code>setShadowUpdateEveryFrame(true)</code> 强制每帧）；材质 draw 可用 <code>castShadow</code> 加入阴影 Pass，<code>SCENE_SHADOW_GLSL</code> / <code>SCENE_SHADOW_WGSL_MEMBERS</code> 提供材质侧接入。WebGL1 依赖 <code>WEBGL_depth_texture</code> 扩展，WebGL2 原生支持。',
      src: 'renderer/gl/shadow.ts · renderer/gl/shader.ts · renderer/gpu/shadow.ts · renderer/gpu/shaders.ts',
    },
    {
      tag: 'renderer/gl/instanced.ts',
      title: '实例化：一次画 N 个实例',
      body: '<strong>通用做法：</strong>基础几何只上传一次，每个实例的变换/颜色等属性放在独立缓冲区，用 <code>vertexAttribDivisor(loc, 1)</code> 标记为“每实例前进一次”，再用 <code>drawArraysInstanced</code> / <code>drawElementsInstanced</code> 一次画完。WebGL2、WebGPU、OpenGL 3.3+ 原生支持；WebGL1 需要 <code>ANGLE_instanced_arrays</code> 扩展。<strong>gfx 的实现：</strong><code>InstancedRenderer</code> 为平移、旋转、缩放、颜色各建一个实例缓冲区，<code>setBaseGeometry()</code> 记录 <code>baseVertexCount</code>，<code>drawArraysInstanced</code> 的顶点数取自它（不再从 <code>colorBuffer</code> 的字节大小反推），目前只在 WebGL2 后端启用。',
      src: 'renderer/gl/instanced.ts',
    },
    {
      tag: 'renderer/base.ts',
      title: '密封快车道：beginMesh / endMesh',
      body: '<strong>通用做法：</strong>骨骼蒙皮、粒子系统这类每帧生成大量动态顶点的生产者，通常直接写入持久化/暂存顶点缓冲，避免“组件缓冲 → 中间数组 → GPU 上传”的多次拷贝。<strong>gfx 的实现：</strong><code>beginMesh</code> 返回共享暂存数组的切片，生产者直接写世界坐标/颜色/UV/索引，<code>endMesh</code> 把这段范围封存成一个可绘制组（sealed mesh），flush 时直接上传；sealed payload 会回收复用，后端对 clean-stream 声明（<code>unchangedUv</code>/<code>unchangedColor</code>/<code>unchangedIndices</code>）跳过未变化的 GPU 上传。',
      src: 'renderer/base.ts',
    },
    {
      tag: 'renderer/gpu/',
      title: 'WebGPU 后端：WGSL + Frame UBO',
      body: '<strong>通用做法：</strong>WebGPU 使用 WGSL 着色器、显式 <code>GPURenderPipeline</code> / <code>GPUBindGroup</code>、uniform buffer 和 command encoder；NDC z 范围是 [0,1]，纹理坐标原点在左上角。<strong>gfx 的实现：</strong>复用同一个 <code>Renderer</code> 基类（批处理、分组、暂存、变换栈），只把 GL 调用换成 WebGPU pipeline / bind group / command buffer；着色器是手写 WGSL 孪生版，整帧 uniform 打包进一个 304 字节的 <code>Frame</code> 块。后端还实现了材质 pass（索引、纹理/采样器、<code>castShadow</code>、per-draw arena 避免多次 draw 互相覆盖）、阴影、后处理、mipmap 链（<code>gpu/mipmap.ts</code>）与显式资源追踪（<code>gpu/resources.ts</code>）；纹理的 wrap/filter/mipmap 与 sRGB 格式都来自 <code>TextureOptions</code>。WebGPU 主 Pass 目前不支持 MSAA（依赖画布/平台抗锯齿），这是后端的已知限制。',
      src: 'renderer/gpu/index.ts · renderer/gpu/shaders.ts · renderer/gpu/post.ts · renderer/gpu/shadow.ts',
    },
  ];

  var CHOOSE = [
    {
      tag: 'addShape / rect / circle',
      title: '只是画图元 → 内置批处理',
      body: '绝大多数 2D/3D 图元、UI、简单场景。gfx 的默认路径会自动合批、处理相机与光照，零着色器代码。先问“默认能不能画”，能就不上第二通道。',
    },
    {
      tag: 'createMaterial / drawMaterial',
      title: '要自定义着色器 → 材质通道',
      body: '需要 PBR、描边、溶解、特殊混合，但仍想复用相机、光照、雾、阴影 uniform。通用做法是写自己的着色器程序；gfx 用 <code>createMaterial</code> / <code>drawMaterial</code> 包装，并自动填充内置 uniform；组件层用 <code>&lt;material&gt;</code> 声明式提交，<code>castShadow</code> 可接入阴影 Pass。',
    },
    {
      tag: 'PostPipeline',
      title: '要屏幕空间效果 → 后处理',
      body: 'bloom、tonemap、FXAA、景深、暗角。通用做法是场景先渲染到离屏目标，再用全屏 pass 处理。gfx 的 <code>PostPipeline</code> 是 opt-in，GL 与 WebGPU 都有对应实现（GL 要求 WebGL2）；WebGPU 的 <code>readPixel()</code> 是异步的，返回最近一次解析值。',
    },
    {
      tag: 'InstancedRenderer',
      title: '同一几何体画很多次 → 实例化',
      body: '草、粒子、子弹、方块世界。通用实例化在 WebGL2 / WebGPU / OpenGL 3.3+ 原生支持，WebGL1 需要 <code>ANGLE_instanced_arrays</code>；gfx 的 <code>InstancedRenderer</code> 目前只在 WebGL2 后端启用。',
    },
    {
      tag: 'beginMesh / endMesh',
      title: '每帧生成大量动态顶点 → 密封快车道',
      body: '骨骼蒙皮、粒子系统。通用做法是直接写持久化/暂存顶点缓冲；gfx 用 <code>beginMesh</code> / <code>endMesh</code> 暴露共享暂存数组，跳过中间缓冲和逐顶点拷贝。',
    },
    {
      tag: 'renderer/gpu/ · gl',
      title: '要换后端或写自定义管线 → WebGPU / 直接 GL',
      body: 'gfx 的 WebGPU 后端复用同一套 <code>Renderer</code> 基类；如果 gfx 没覆盖你的需求，也可以拿到底层 <code>gl</code> 自己画，但记得恢复状态。',
    },
  ];

  var STANDARDS = [
    {
      tag: 'clip space',
      title: 'NDC z：OpenGL/WebGL [-1,1]，WebGPU [0,1]',
      body: '<strong>标准：</strong>WebGL/OpenGL 的 NDC z 范围是 [-1,1]；WebGPU 是 [0,1]。投影矩阵必须按后端把 near/far 映射到对应范围。<strong>gfx 的实现：</strong>GL 后端使用 [-1,1]；WebGPU 后端在阴影 Pass 和材质前置 Pass（<code>toWebGpuClipProjection</code>）中把 z 重映射到 [0,1]（主相机投影仍由共享的 <code>computeCameraMatrix</code> 生成）。',
    },
    {
      tag: 'texture origin',
      title: '纹理坐标：WebGL 左下，WebGPU 左上',
      body: '<strong>标准：</strong>WebGL 纹理坐标 (0,0) 在左下角；WebGPU 纹理坐标 (0,0) 在左上角；图片文件通常以左上角为原点。<strong>gfx 的实现：</strong>GL 后端的 <code>createTexture</code> 不翻转 Y（显式 <code>UNPACK_FLIP_Y_WEBGL = false</code>），所以 gfx 的 UV 约定 <code>v=0</code> 对应图片顶部，与 WebGPU 一致；WebGPU 的全屏后处理顶点着色器在 NDC y 向上与纹理行方向之间翻转 v。',
    },
    {
      tag: '2D camera',
      title: '2D 坐标系：gfx 选择“中心原点、y 向上”',
      body: '<strong>标准：</strong>Canvas 2D 和 DOM 使用左上角原点、y 向下；OpenGL 传统 NDC 是 y 向上。<strong>gfx 的实现：</strong><code>computeCameraMatrix</code> 把世界原点放在画布中心、y 向上，这是 gfx 的选择，不是通用 2D 约定。',
    },
    {
      tag: 'color space',
      title: '颜色输出：标准 sRGB 分段曲线',
      body: '<strong>标准：</strong>sRGB 传输函数是分段曲线（线性段 + 2.4 次幂段），HDR 管线通常先做 ACES 色调映射再编码到 sRGB。<strong>gfx 的实现：</strong>默认片元着色器使用 1/1.15 的 gamma lift；设置 <code>colorSpace: \'srgb\'</code> 后才使用标准 sRGB 曲线。',
    },
    {
      tag: 'blending',
      title: '混合：标准混合方程',
      body: '<strong>标准：</strong>混合由源/目标因子和方程决定，常见有 Porter-Duff over、additive、multiply、screen 等。<strong>gfx 的实现：</strong><code>blendFuncSeparate</code> 的映射是 gfx 的一种实现，具体因子见混合章节。',
    },
    {
      tag: 'backend policy',
      title: 'WebGL1 冻结、WebGL2 优先是 gfx 的策略',
      body: '<strong>标准：</strong>WebGL1 与 WebGL2 都是独立的 Web 标准，WebGL2 向后兼容大部分 WebGL1 用法。<strong>gfx 的实现：</strong>gfx 把 WebGL1 视为冻结的兼容路径，优先使用 WebGL2；这是 gfx 的工程策略，不是 WebGL 标准规定。',
    },
  ];

  var BLOOM_SVG =
    '<svg viewBox="0 0 760 120" width="760" height="120" role="img" aria-label="Bloom 后处理管线">' +
    '<defs>' +
    '<marker id="ch11-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/>' +
    '</marker>' +
    '</defs>' +
    '<g font-family="ui-monospace, Menlo, monospace" text-anchor="middle">' +
    '<rect x="10" y="26" width="120" height="64" rx="10" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.55"/>' +
    '<text x="70" y="52" fill="#e8eefb" font-size="12">场景 Pass</text>' +
    '<text x="70" y="70" fill="#93a4c3" font-size="10">sceneFBO · 全分辨率</text>' +
    '<rect x="160" y="26" width="120" height="64" rx="10" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.55"/>' +
    '<text x="220" y="52" fill="#e8eefb" font-size="12">亮部提取</text>' +
    '<text x="220" y="70" fill="#93a4c3" font-size="10">bloomA · 1/2</text>' +
    '<rect x="310" y="26" width="120" height="64" rx="10" fill="rgba(124,92,255,0.12)" stroke="#7c5cff" stroke-opacity="0.6"/>' +
    '<text x="370" y="52" fill="#e8eefb" font-size="12">水平模糊</text>' +
    '<text x="370" y="70" fill="#93a4c3" font-size="10">bloomB · 1/2</text>' +
    '<rect x="460" y="26" width="120" height="64" rx="10" fill="rgba(124,92,255,0.12)" stroke="#7c5cff" stroke-opacity="0.6"/>' +
    '<text x="520" y="52" fill="#e8eefb" font-size="12">垂直模糊</text>' +
    '<text x="520" y="70" fill="#93a4c3" font-size="10">bloomA · 1/2</text>' +
    '<rect x="610" y="26" width="120" height="64" rx="10" fill="rgba(61,220,151,0.10)" stroke="#3ddc97" stroke-opacity="0.55"/>' +
    '<text x="670" y="52" fill="#e8eefb" font-size="12">合成</text>' +
    '<text x="670" y="70" fill="#93a4c3" font-size="10">→ 屏幕</text>' +
    '</g>' +
    '<g stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch11-arrow)">' +
    '<line x1="132" y1="58" x2="156" y2="58"/>' +
    '<line x1="282" y1="58" x2="306" y2="58"/>' +
    '<line x1="432" y1="58" x2="456" y2="58"/>' +
    '<line x1="582" y1="58" x2="606" y2="58"/>' +
    '</g>' +
    '</svg>';

  var MATERIAL_SVG =
    '<svg viewBox="0 0 760 204" width="760" height="204" role="img" aria-label="材质通道管线">' +
    '<defs>' +
    '<marker id="ch11-mat-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/>' +
    '</marker>' +
    '<marker id="ch11-mat-arrow-v" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M0,0 L10,5 L0,10 z" fill="#7c5cff"/>' +
    '</marker>' +
    '</defs>' +
    '<g font-family="ui-monospace, Menlo, monospace" text-anchor="middle">' +
    '<rect x="10" y="24" width="140" height="76" rx="10" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.55"/>' +
    '<text x="80" y="50" fill="#e8eefb" font-size="12">几何数据</text>' +
    '<text x="80" y="68" fill="#93a4c3" font-size="10">a_position</text>' +
    '<text x="80" y="84" fill="#93a4c3" font-size="10">a_normal · a_uv</text>' +
    '<rect x="180" y="24" width="170" height="76" rx="10" fill="rgba(124,92,255,0.12)" stroke="#7c5cff" stroke-opacity="0.6"/>' +
    '<text x="265" y="50" fill="#e8eefb" font-size="12">自定义着色器</text>' +
    '<text x="265" y="68" fill="#93a4c3" font-size="10">VS + FS（GLSL / WGSL）</text>' +
    '<text x="265" y="84" fill="#93a4c3" font-size="10">PBR：GGX / Smith / Schlick</text>' +
    '<rect x="380" y="24" width="170" height="76" rx="10" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.55"/>' +
    '<text x="465" y="50" fill="#e8eefb" font-size="12">你的 uniform</text>' +
    '<text x="465" y="68" fill="#93a4c3" font-size="10">baseColor · metallic</text>' +
    '<text x="465" y="84" fill="#93a4c3" font-size="10">roughness · 自定义参数</text>' +
    '<rect x="590" y="24" width="160" height="76" rx="10" fill="rgba(61,220,151,0.10)" stroke="#3ddc97" stroke-opacity="0.55"/>' +
    '<text x="670" y="50" fill="#e8eefb" font-size="12">drawMaterial()</text>' +
    '<text x="670" y="68" fill="#93a4c3" font-size="10">提交绘制</text>' +
    '<text x="670" y="84" fill="#93a4c3" font-size="10">→ GPU</text>' +
    '<rect x="150" y="132" width="430" height="58" rx="10" fill="rgba(124,92,255,0.08)" stroke="#7c5cff" stroke-opacity="0.45" stroke-dasharray="5 4"/>' +
    '<text x="365" y="148" fill="#c9b8ff" font-size="11">gfx 自动追加内置 uniform（16 项）</text>' +
    '<text x="365" y="163" fill="#93a4c3" font-size="9.5">u_viewProj · u_model · 光照 · 雾 · sRGB 输出 · 相机位置</text>' +
    '<text x="365" y="178" fill="#93a4c3" font-size="9.5">阴影：u_shadowMap · u_shadowMatrix · u_useShadow · u_shadowMapSize</text>' +
    '</g>' +
    '<g stroke="#4cc9f0" stroke-width="1.5" fill="none" marker-end="url(#ch11-mat-arrow)">' +
    '<line x1="152" y1="62" x2="176" y2="62"/>' +
    '<polyline points="265,24 265,12 670,12 670,20"/>' +
    '<polyline points="465,100 465,114 670,114 670,104"/>' +
    '</g>' +
    '<g stroke="#7c5cff" stroke-width="1.5" fill="none" marker-end="url(#ch11-mat-arrow-v)">' +
    '<line x1="265" y1="132" x2="265" y2="104"/>' +
    '</g>' +
    '</svg>';

  var SHADOW_SVG =
    '<svg viewBox="0 0 760 210" width="760" height="210" role="img" aria-label="阴影贴图与 PCF">' +
    '<defs>' +
    '<marker id="ch11-shadow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/>' +
    '</marker>' +
    '</defs>' +
    '<g font-family="ui-monospace, Menlo, monospace">' +
    '<text x="20" y="20" fill="#e8eefb" font-size="12">① 光源视角</text>' +
    '<circle cx="55" cy="55" r="14" fill="rgba(255,183,3,0.25)" stroke="#ffb703" stroke-width="1.5"/>' +
    '<g stroke="#ffb703" stroke-width="1.2" stroke-opacity="0.7">' +
    '<line x1="55" y1="33" x2="55" y2="26"/><line x1="55" y1="77" x2="55" y2="84"/>' +
    '<line x1="33" y1="55" x2="26" y2="55"/><line x1="77" y1="55" x2="84" y2="55"/>' +
    '<line x1="40" y1="40" x2="35" y2="35"/><line x1="70" y1="40" x2="75" y2="35"/>' +
    '<line x1="40" y1="70" x2="35" y2="75"/><line x1="70" y1="70" x2="75" y2="75"/>' +
    '</g>' +
    '<text x="55" y="104" fill="#93a4c3" font-size="10" text-anchor="middle">平行光</text>' +
    '<g stroke="#ffb703" stroke-width="1" stroke-opacity="0.45" stroke-dasharray="4 3">' +
    '<line x1="70" y1="68" x2="150" y2="120"/>' +
    '<line x1="78" y1="62" x2="190" y2="120"/>' +
    '</g>' +
    '<rect x="140" y="112" width="44" height="44" rx="4" fill="rgba(255,183,3,0.18)" stroke="#ffb703" stroke-opacity="0.7"/>' +
    '<text x="162" y="172" fill="#93a4c3" font-size="10" text-anchor="middle">遮挡物</text>' +
    '<line x1="20" y1="190" x2="230" y2="190" stroke="#4cc9f0" stroke-opacity="0.5" stroke-width="1.5"/>' +
    '<rect x="170" y="186" width="50" height="8" fill="rgba(76,201,240,0.18)"/>' +
    '<text x="195" y="206" fill="#93a4c3" font-size="10" text-anchor="middle">接收面（阴影）</text>' +
    '<text x="335" y="20" fill="#e8eefb" font-size="12" text-anchor="middle">② 光源视角深度图</text>' +
    '<rect x="255" y="34" width="160" height="140" rx="8" fill="rgba(76,201,240,0.06)" stroke="#4cc9f0" stroke-opacity="0.4"/>' +
    '<g stroke="#4cc9f0" stroke-opacity="0.18" stroke-width="1">' +
    '<line x1="281" y1="34" x2="281" y2="174"/><line x1="307" y1="34" x2="307" y2="174"/><line x1="333" y1="34" x2="333" y2="174"/><line x1="359" y1="34" x2="359" y2="174"/><line x1="385" y1="34" x2="385" y2="174"/>' +
    '<line x1="255" y1="57" x2="415" y2="57"/><line x1="255" y1="80" x2="415" y2="80"/><line x1="255" y1="103" x2="415" y2="103"/><line x1="255" y1="126" x2="415" y2="126"/><line x1="255" y1="149" x2="415" y2="149"/>' +
    '</g>' +
    '<circle cx="335" cy="104" r="34" fill="rgba(255,183,3,0.22)" stroke="#ffb703" stroke-opacity="0.6"/>' +
    '<text x="335" y="108" fill="#ffb703" font-size="10" text-anchor="middle">depth</text>' +
    '<text x="335" y="192" fill="#93a4c3" font-size="10" text-anchor="middle">2048² 深度纹理（可调 256..4096）</text>' +
    '<text x="600" y="20" fill="#e8eefb" font-size="12" text-anchor="middle">③ 主 Pass：阴影采样</text>' +
    '<rect x="450" y="34" width="300" height="140" rx="8" fill="rgba(124,92,255,0.08)" stroke="#7c5cff" stroke-opacity="0.45"/>' +
    '<text x="466" y="58" fill="#e8eefb" font-size="11">世界坐标 → 光源裁剪空间</text>' +
    '<text x="466" y="76" fill="#93a4c3" font-size="10">u_shadowMatrix · 比较深度 + bias</text>' +
    '<text x="466" y="98" fill="#e8eefb" font-size="11">3×3 PCF 邻域采样</text>' +
    '<rect x="466" y="108" width="18" height="18" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<rect x="484" y="108" width="18" height="18" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<rect x="502" y="108" width="18" height="18" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<rect x="466" y="126" width="18" height="18" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<rect x="484" y="126" width="18" height="18" fill="rgba(76,201,240,0.35)" stroke="#4cc9f0" stroke-opacity="0.8"/>' +
    '<rect x="502" y="126" width="18" height="18" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<rect x="466" y="144" width="18" height="18" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<rect x="484" y="144" width="18" height="18" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<rect x="502" y="144" width="18" height="18" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<text x="532" y="122" fill="#93a4c3" font-size="10">9 次采样取平均</text>' +
    '<text x="532" y="138" fill="#93a4c3" font-size="10">→ 软阴影边缘</text>' +
    '<text x="532" y="154" fill="#93a4c3" font-size="10">bias 防 shadow acne</text>' +
    '</g>' +
    '<g stroke="#4cc9f0" stroke-width="1.5" fill="none" marker-end="url(#ch11-shadow-arrow)">' +
    '<line x1="232" y1="104" x2="251" y2="104"/>' +
    '<line x1="419" y1="104" x2="446" y2="104"/>' +
    '</g>' +
    '</svg>';

  var INSTANCED_SVG =
    '<svg viewBox="0 0 760 190" width="760" height="190" role="img" aria-label="实例化数据流">' +
    '<defs>' +
    '<marker id="ch11-inst-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/>' +
    '</marker>' +
    '</defs>' +
    '<g font-family="ui-monospace, Menlo, monospace">' +
    '<rect x="10" y="34" width="170" height="110" rx="10" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.55"/>' +
    '<text x="95" y="58" fill="#e8eefb" font-size="12" text-anchor="middle">基础几何</text>' +
    '<text x="95" y="76" fill="#93a4c3" font-size="10" text-anchor="middle">只上传一次</text>' +
    '<polygon points="95,92 120,132 70,132" fill="rgba(76,201,240,0.25)" stroke="#4cc9f0" stroke-opacity="0.7"/>' +
    '<text x="95" y="152" fill="#93a4c3" font-size="10" text-anchor="middle">a_position · divisor 0</text>' +
    '<text x="335" y="20" fill="#e8eefb" font-size="12" text-anchor="middle">每实例属性缓冲（divisor = 1）</text>' +
    '<rect x="220" y="30" width="230" height="30" rx="6" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.5"/>' +
    '<text x="335" y="49" fill="#e8eefb" font-size="10" text-anchor="middle">平移 a_translation (vec3)</text>' +
    '<rect x="220" y="66" width="230" height="30" rx="6" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.5"/>' +
    '<text x="335" y="85" fill="#e8eefb" font-size="10" text-anchor="middle">旋转 a_rotation (vec3)</text>' +
    '<rect x="220" y="102" width="230" height="30" rx="6" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.5"/>' +
    '<text x="335" y="121" fill="#e8eefb" font-size="10" text-anchor="middle">缩放 a_scale (vec3)</text>' +
    '<rect x="220" y="138" width="230" height="30" rx="6" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.5"/>' +
    '<text x="335" y="157" fill="#e8eefb" font-size="10" text-anchor="middle">颜色 a_color (vec4)</text>' +
    '<rect x="510" y="52" width="240" height="84" rx="10" fill="rgba(61,220,151,0.10)" stroke="#3ddc97" stroke-opacity="0.55"/>' +
    '<text x="630" y="78" fill="#e8eefb" font-size="12" text-anchor="middle">drawArraysInstanced()</text>' +
    '<text x="630" y="98" fill="#93a4c3" font-size="10" text-anchor="middle">1 次 draw call</text>' +
    '<text x="630" y="116" fill="#3ddc97" font-size="11" text-anchor="middle">→ N 个实例</text>' +
    '</g>' +
    '<g stroke="#4cc9f0" stroke-width="1.5" fill="none" marker-end="url(#ch11-inst-arrow)">' +
    '<polyline points="170,144 170,178 630,178 630,140"/>' +
    '<line x1="452" y1="90" x2="506" y2="90"/>' +
    '</g>' +
    '</svg>';

  var SEALED_SVG =
    '<svg viewBox="0 0 760 220" width="760" height="220" role="img" aria-label="密封快车道">' +
    '<defs>' +
    '<marker id="ch11-sealed-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M0,0 L10,5 L0,10 z" fill="#3ddc97"/>' +
    '</marker>' +
    '<marker id="ch11-sealed-arrow-r" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M0,0 L10,5 L0,10 z" fill="#ff6b6b"/>' +
    '</marker>' +
    '</defs>' +
    '<g font-family="ui-monospace, Menlo, monospace">' +
    '<text x="10" y="20" fill="#ff6b6b" font-size="12">传统路径：多次拷贝</text>' +
    '<rect x="10" y="30" width="140" height="46" rx="8" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b" stroke-opacity="0.45"/>' +
    '<text x="80" y="50" fill="#e8eefb" font-size="10" text-anchor="middle">组件缓冲</text>' +
    '<text x="80" y="66" fill="#93a4c3" font-size="9" text-anchor="middle">每帧生成</text>' +
    '<rect x="190" y="30" width="140" height="46" rx="8" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b" stroke-opacity="0.45"/>' +
    '<text x="260" y="50" fill="#e8eefb" font-size="10" text-anchor="middle">中间数组</text>' +
    '<text x="260" y="66" fill="#93a4c3" font-size="9" text-anchor="middle">拷贝 1</text>' +
    '<rect x="370" y="30" width="140" height="46" rx="8" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b" stroke-opacity="0.45"/>' +
    '<text x="440" y="50" fill="#e8eefb" font-size="10" text-anchor="middle">GPU 上传</text>' +
    '<text x="440" y="66" fill="#93a4c3" font-size="9" text-anchor="middle">拷贝 2</text>' +
    '<rect x="550" y="30" width="140" height="46" rx="8" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b" stroke-opacity="0.45"/>' +
    '<text x="620" y="50" fill="#e8eefb" font-size="10" text-anchor="middle">绘制</text>' +
    '<text x="620" y="66" fill="#93a4c3" font-size="9" text-anchor="middle">每帧</text>' +
    '<text x="10" y="112" fill="#3ddc97" font-size="12">密封快车道：直接写暂存区</text>' +
    '<rect x="10" y="122" width="160" height="46" rx="8" fill="rgba(61,220,151,0.10)" stroke="#3ddc97" stroke-opacity="0.55"/>' +
    '<text x="90" y="142" fill="#e8eefb" font-size="10" text-anchor="middle">生产者</text>' +
    '<text x="90" y="158" fill="#93a4c3" font-size="9" text-anchor="middle">骨骼 / 粒子</text>' +
    '<rect x="210" y="122" width="220" height="46" rx="8" fill="rgba(61,220,151,0.10)" stroke="#3ddc97" stroke-opacity="0.55"/>' +
    '<text x="320" y="142" fill="#e8eefb" font-size="10" text-anchor="middle">beginMesh() → 暂存切片</text>' +
    '<text x="320" y="158" fill="#93a4c3" font-size="9" text-anchor="middle">直接写 position / color / uv / index</text>' +
    '<rect x="470" y="122" width="280" height="46" rx="8" fill="rgba(61,220,151,0.10)" stroke="#3ddc97" stroke-opacity="0.55"/>' +
    '<text x="610" y="142" fill="#e8eefb" font-size="10" text-anchor="middle">endMesh() 封存 → flush 上传一次</text>' +
    '<text x="610" y="158" fill="#93a4c3" font-size="9" text-anchor="middle">sealed mesh → GPU</text>' +
    '<text x="210" y="196" fill="#93a4c3" font-size="10">共享暂存数组</text>' +
    '<rect x="300" y="184" width="450" height="18" rx="4" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0" stroke-opacity="0.35"/>' +
    '<rect x="300" y="184" width="150" height="18" rx="4" fill="rgba(61,220,151,0.25)" stroke="#3ddc97" stroke-opacity="0.6"/>' +
    '<rect x="450" y="184" width="120" height="18" rx="4" fill="rgba(124,92,255,0.25)" stroke="#7c5cff" stroke-opacity="0.6"/>' +
    '<text x="375" y="197" fill="#e8eefb" font-size="9" text-anchor="middle">sealed A</text>' +
    '<text x="510" y="197" fill="#e8eefb" font-size="9" text-anchor="middle">sealed B</text>' +
    '<text x="660" y="197" fill="#93a4c3" font-size="9" text-anchor="middle">free</text>' +
    '</g>' +
    '<g stroke="#ff6b6b" stroke-width="1.5" fill="none" marker-end="url(#ch11-sealed-arrow-r)">' +
    '<line x1="152" y1="53" x2="186" y2="53"/>' +
    '<line x1="332" y1="53" x2="366" y2="53"/>' +
    '<line x1="512" y1="53" x2="546" y2="53"/>' +
    '</g>' +
    '<g stroke="#3ddc97" stroke-width="1.5" fill="none" marker-end="url(#ch11-sealed-arrow)">' +
    '<line x1="172" y1="145" x2="206" y2="145"/>' +
    '<line x1="432" y1="145" x2="466" y2="145"/>' +
    '</g>' +
    '</svg>';

  var WEBGPU_SVG =
    '<svg viewBox="0 0 760 250" width="760" height="250" role="img" aria-label="WebGL 与 WebGPU 管线对比">' +
    '<defs>' +
    '<marker id="ch11-gpu-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/>' +
    '</marker>' +
    '<marker id="ch11-gpu-arrow-w" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
    '<path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/>' +
    '</marker>' +
    '</defs>' +
    '<g font-family="ui-monospace, Menlo, monospace">' +
    '<text x="180" y="20" fill="#4cc9f0" font-size="13" text-anchor="middle">WebGL / WebGL2</text>' +
    '<rect x="20" y="34" width="320" height="38" rx="8" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<text x="180" y="58" fill="#e8eefb" font-size="11" text-anchor="middle">GLSL 着色器程序</text>' +
    '<rect x="20" y="82" width="320" height="38" rx="8" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<text x="180" y="106" fill="#e8eefb" font-size="11" text-anchor="middle">独立 uniform（gl.uniform*）</text>' +
    '<rect x="20" y="130" width="320" height="38" rx="8" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<text x="180" y="154" fill="#e8eefb" font-size="11" text-anchor="middle">绑定 FBO / 纹理 / 采样器</text>' +
    '<rect x="20" y="178" width="320" height="38" rx="8" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.5"/>' +
    '<text x="180" y="202" fill="#e8eefb" font-size="11" text-anchor="middle">gl.drawArrays / drawElements</text>' +
    '<text x="560" y="20" fill="#ffb703" font-size="13" text-anchor="middle">WebGPU</text>' +
    '<rect x="400" y="34" width="340" height="38" rx="8" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.5"/>' +
    '<text x="570" y="58" fill="#e8eefb" font-size="11" text-anchor="middle">WGSL 模块（@vertex / @fragment）</text>' +
    '<rect x="400" y="82" width="340" height="38" rx="8" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.5"/>' +
    '<text x="570" y="106" fill="#e8eefb" font-size="11" text-anchor="middle">GPURenderPipeline（顶点/片元/深度/混合）</text>' +
    '<rect x="400" y="130" width="340" height="38" rx="8" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.5"/>' +
    '<text x="570" y="154" fill="#e8eefb" font-size="11" text-anchor="middle">GPUBindGroup（UBO + 采样器 + 纹理）</text>' +
    '<rect x="400" y="178" width="340" height="38" rx="8" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.5"/>' +
    '<text x="570" y="202" fill="#e8eefb" font-size="11" text-anchor="middle">RenderPassEncoder → CommandBuffer → submit</text>' +
    '<text x="380" y="240" fill="#93a4c3" font-size="10" text-anchor="middle">NDC z：WebGL [-1,1] / WebGPU [0,1] · 纹理原点：WebGL 左下 / WebGPU 左上 · uniform：独立 vs 16 字节对齐 UBO</text>' +
    '</g>' +
    '<g stroke="#4cc9f0" stroke-width="1.5" fill="none" marker-end="url(#ch11-gpu-arrow)">' +
    '<line x1="180" y1="72" x2="180" y2="78"/>' +
    '<line x1="180" y1="120" x2="180" y2="126"/>' +
    '<line x1="180" y1="168" x2="180" y2="174"/>' +
    '</g>' +
    '<g stroke="#ffb703" stroke-width="1.5" fill="none" marker-end="url(#ch11-gpu-arrow-w)">' +
    '<line x1="570" y1="72" x2="570" y2="78"/>' +
    '<line x1="570" y1="120" x2="570" y2="126"/>' +
    '<line x1="570" y1="168" x2="570" y2="174"/>' +
    '</g>' +
    '</svg>';

  // ---------------------------------------------------------------------------
  // GLSL ES 1.00 shaders for the bloom demo (work on WebGL1 and WebGL2)
  // ---------------------------------------------------------------------------

  var FS_VS = [
    'attribute vec2 a_pos;',
    'attribute vec2 a_uv;',
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = a_uv;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}',
  ].join('\n');

  var SCENE_FS = [
    'precision mediump float;',
    'varying vec2 vUv;',
    'uniform float u_time;',
    'uniform vec2 u_res;',
    '',
    'float sdCircle(vec2 p, float r) {',
    '  return length(p) - r;',
    '}',
    'float sdBox(vec2 p, vec2 b) {',
    '  vec2 d = abs(p) - b;',
    '  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);',
    '}',
    'float fill(float d, float w) {',
    '  return 1.0 - smoothstep(0.0, w, d);',
    '}',
    '',
    'void main() {',
    '  float aspect = u_res.x / max(u_res.y, 1.0);',
    '  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);',
    '  vec3 col = vec3(0.02, 0.03, 0.06);',
    '',
    '  // Dim violet ring: below the default threshold, so it stays un-bloomed.',
    '  float ring = abs(sdCircle(p - vec2(-0.42, 0.18), 0.16)) - 0.012;',
    '  col = mix(col, vec3(0.24, 0.18, 0.48), fill(ring, 0.006));',
    '',
    '  // Bright cyan circle.',
    '  vec2 c1 = vec2(sin(u_time * 0.7) * 0.34, cos(u_time * 0.9) * 0.20);',
    '  float d1 = sdCircle(p - c1, 0.11);',
    '  col = mix(col, vec3(0.30, 0.79, 0.94), fill(d1, 0.006));',
    '  col = mix(col, vec3(0.85, 0.97, 1.0), fill(d1, 0.045));',
    '',
    '  // Bright amber rounded box.',
    '  vec2 c2 = vec2(cos(u_time * 0.6) * 0.36, sin(u_time * 0.8) * 0.22);',
    '  float d2 = sdBox(p - c2, vec2(0.10, 0.07)) - 0.02;',
    '  col = mix(col, vec3(1.0, 0.72, 0.01), fill(d2, 0.006));',
    '  col = mix(col, vec3(1.0, 0.93, 0.72), fill(d2, 0.035));',
    '',
    '  // Bright pink circle.',
    '  vec2 c3 = vec2(sin(u_time * 0.5 + 2.0) * 0.30, cos(u_time * 0.7 + 1.0) * 0.24);',
    '  float d3 = sdCircle(p - c3, 0.075);',
    '  col = mix(col, vec3(0.96, 0.45, 0.71), fill(d3, 0.006));',
    '  col = mix(col, vec3(1.0, 0.86, 0.94), fill(d3, 0.03));',
    '',
    '  // Thin white bar.',
    '  float d4 = sdBox(p - vec2(0.0, -0.28), vec2(0.26, 0.018));',
    '  col = mix(col, vec3(0.95, 0.98, 1.0), fill(d4, 0.005));',
    '',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  var BRIGHT_FS = [
    'precision mediump float;',
    'varying vec2 vUv;',
    'uniform sampler2D u_scene;',
    'uniform float u_threshold;',
    'void main() {',
    '  vec3 c = texture2D(u_scene, vUv).rgb;',
    '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
    '  float k = max(l - u_threshold, 0.0) / max(l, 0.0001);',
    '  gl_FragColor = vec4(c * k, 1.0);',
    '}',
  ].join('\n');

  var BLUR_FS = [
    'precision mediump float;',
    'varying vec2 vUv;',
    'uniform sampler2D u_tex;',
    'uniform vec2 u_dir;',
    'void main() {',
    '  vec3 sum = texture2D(u_tex, vUv).rgb * 0.204164;',
    '  sum += (texture2D(u_tex, vUv + u_dir * 1.0).rgb + texture2D(u_tex, vUv - u_dir * 1.0).rgb) * 0.180174;',
    '  sum += (texture2D(u_tex, vUv + u_dir * 2.0).rgb + texture2D(u_tex, vUv - u_dir * 2.0).rgb) * 0.123832;',
    '  sum += (texture2D(u_tex, vUv + u_dir * 3.0).rgb + texture2D(u_tex, vUv - u_dir * 3.0).rgb) * 0.066282;',
    '  sum += (texture2D(u_tex, vUv + u_dir * 4.0).rgb + texture2D(u_tex, vUv - u_dir * 4.0).rgb) * 0.027631;',
    '  gl_FragColor = vec4(sum, 1.0);',
    '}',
  ].join('\n');

  var COMPOSITE_FS = [
    'precision mediump float;',
    'varying vec2 vUv;',
    'uniform sampler2D u_scene;',
    'uniform sampler2D u_bloom;',
    'uniform float u_intensity;',
    'uniform float u_bloomOn;',
    'void main() {',
    '  vec3 scene = texture2D(u_scene, vUv).rgb;',
    '  vec3 bloom = texture2D(u_bloom, vUv).rgb;',
    '  vec3 c = scene + bloom * u_intensity * u_bloomOn;',
    '  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  // GLSL ES 3.00 versions of the fullscreen vertex + bloom fragment shaders.
  var FS_VS_300 = [
    '#version 300 es',
    'layout(location = 0) in vec2 a_pos;',
    'layout(location = 1) in vec2 a_uv;',
    'out vec2 vUv;',
    'void main() {',
    '  vUv = a_uv;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}',
  ].join('\n');

  var BRIGHT_FS_300 = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 vUv;',
    'out vec4 fragColor;',
    'uniform sampler2D u_scene;',
    'uniform float u_threshold;',
    'void main() {',
    '  vec3 c = texture(u_scene, vUv).rgb;',
    '  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));',
    '  float k = max(l - u_threshold, 0.0) / max(l, 0.0001);',
    '  fragColor = vec4(c * k, 1.0);',
    '}',
  ].join('\n');

  var BLUR_FS_300 = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 vUv;',
    'out vec4 fragColor;',
    'uniform sampler2D u_tex;',
    'uniform vec2 u_dir;',
    'void main() {',
    '  vec3 sum = texture(u_tex, vUv).rgb * 0.204164;',
    '  sum += (texture(u_tex, vUv + u_dir * 1.0).rgb + texture(u_tex, vUv - u_dir * 1.0).rgb) * 0.180174;',
    '  sum += (texture(u_tex, vUv + u_dir * 2.0).rgb + texture(u_tex, vUv - u_dir * 2.0).rgb) * 0.123832;',
    '  sum += (texture(u_tex, vUv + u_dir * 3.0).rgb + texture(u_tex, vUv - u_dir * 3.0).rgb) * 0.066282;',
    '  sum += (texture(u_tex, vUv + u_dir * 4.0).rgb + texture(u_tex, vUv - u_dir * 4.0).rgb) * 0.027631;',
    '  fragColor = vec4(sum, 1.0);',
    '}',
  ].join('\n');

  var COMPOSITE_FS_300 = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 vUv;',
    'out vec4 fragColor;',
    'uniform sampler2D u_scene;',
    'uniform sampler2D u_bloom;',
    'uniform float u_intensity;',
    'uniform float u_bloomOn;',
    'void main() {',
    '  vec3 scene = texture(u_scene, vUv).rgb;',
    '  vec3 bloom = texture(u_bloom, vUv).rgb;',
    '  vec3 c = scene + bloom * u_intensity * u_bloomOn;',
    '  fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  // WGSL versions: vertex + fragment in one module per pass.
  var BRIGHT_WGSL = [
    'struct VsOut {',
    '  @builtin(position) position: vec4<f32>,',
    '  @location(0) uv: vec2<f32>,',
    '};',
    '',
    'struct Params {',
    '  threshold: f32,',
    '  pad0: f32,',
    '  pad1: f32,',
    '  pad2: f32,',
    '};',
    '',
    '@group(0) @binding(0) var<uniform> params: Params;',
    '@group(0) @binding(1) var sceneTex: texture_2d<f32>;',
    '@group(0) @binding(2) var sceneSampler: sampler;',
    '',
    '@vertex',
    'fn vs_main(@location(0) pos: vec2<f32>, @location(1) uv: vec2<f32>) -> VsOut {',
    '  // WebGPU texture origin is top-left; flip v for an upright fullscreen pass.',
    '  return VsOut(vec4<f32>(pos, 0.0, 1.0), vec2<f32>(uv.x, 1.0 - uv.y));',
    '}',
    '',
    '@fragment',
    'fn fs_main(in: VsOut) -> @location(0) vec4<f32> {',
    '  let c = textureSample(sceneTex, sceneSampler, in.uv).rgb;',
    '  let l = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));',
    '  let k = max(l - params.threshold, 0.0) / max(l, 0.0001);',
    '  return vec4<f32>(c * k, 1.0);',
    '}',
  ].join('\n');

  var BLUR_WGSL = [
    'struct VsOut {',
    '  @builtin(position) position: vec4<f32>,',
    '  @location(0) uv: vec2<f32>,',
    '};',
    '',
    'struct Params {',
    '  dir: vec2<f32>,',
    '  pad0: f32,',
    '  pad1: f32,',
    '};',
    '',
    '@group(0) @binding(0) var<uniform> params: Params;',
    '@group(0) @binding(1) var srcTex: texture_2d<f32>;',
    '@group(0) @binding(2) var srcSampler: sampler;',
    '',
    '@vertex',
    'fn vs_main(@location(0) pos: vec2<f32>, @location(1) uv: vec2<f32>) -> VsOut {',
    '  return VsOut(vec4<f32>(pos, 0.0, 1.0), vec2<f32>(uv.x, 1.0 - uv.y));',
    '}',
    '',
    '@fragment',
    'fn fs_main(in: VsOut) -> @location(0) vec4<f32> {',
    '  var sum = textureSample(srcTex, srcSampler, in.uv).rgb * 0.204164;',
    '  sum += (textureSample(srcTex, srcSampler, in.uv + params.dir * 1.0).rgb',
    '        + textureSample(srcTex, srcSampler, in.uv - params.dir * 1.0).rgb) * 0.180174;',
    '  sum += (textureSample(srcTex, srcSampler, in.uv + params.dir * 2.0).rgb',
    '        + textureSample(srcTex, srcSampler, in.uv - params.dir * 2.0).rgb) * 0.123832;',
    '  sum += (textureSample(srcTex, srcSampler, in.uv + params.dir * 3.0).rgb',
    '        + textureSample(srcTex, srcSampler, in.uv - params.dir * 3.0).rgb) * 0.066282;',
    '  sum += (textureSample(srcTex, srcSampler, in.uv + params.dir * 4.0).rgb',
    '        + textureSample(srcTex, srcSampler, in.uv - params.dir * 4.0).rgb) * 0.027631;',
    '  return vec4<f32>(sum, 1.0);',
    '}',
  ].join('\n');

  var COMPOSITE_WGSL = [
    'struct VsOut {',
    '  @builtin(position) position: vec4<f32>,',
    '  @location(0) uv: vec2<f32>,',
    '};',
    '',
    'struct Params {',
    '  intensity: f32,',
    '  bloomOn: f32,',
    '  pad0: f32,',
    '  pad1: f32,',
    '};',
    '',
    '@group(0) @binding(0) var<uniform> params: Params;',
    '@group(0) @binding(1) var sceneTex: texture_2d<f32>;',
    '@group(0) @binding(2) var bloomTex: texture_2d<f32>;',
    '@group(0) @binding(3) var linearSampler: sampler;',
    '',
    '@vertex',
    'fn vs_main(@location(0) pos: vec2<f32>, @location(1) uv: vec2<f32>) -> VsOut {',
    '  return VsOut(vec4<f32>(pos, 0.0, 1.0), vec2<f32>(uv.x, 1.0 - uv.y));',
    '}',
    '',
    '@fragment',
    'fn fs_main(in: VsOut) -> @location(0) vec4<f32> {',
    '  let scene = textureSample(sceneTex, linearSampler, in.uv).rgb;',
    '  let bloom = textureSample(bloomTex, linearSampler, in.uv).rgb;',
    '  let c = scene + bloom * params.intensity * params.bloomOn;',
    '  return vec4<f32>(clamp(c, vec3<f32>(0.0), vec3<f32>(1.0)), 1.0);',
    '}',
  ].join('\n');

  var BRIGHT_GLSL100 = FS_VS + '\n\n// --- fragment ---\n' + BRIGHT_FS;
  var BLUR_GLSL100 = FS_VS + '\n\n// --- fragment ---\n' + BLUR_FS;
  var COMPOSITE_GLSL100 = FS_VS + '\n\n// --- fragment ---\n' + COMPOSITE_FS;

  var BRIGHT_GLSL300 = FS_VS_300 + '\n\n// --- fragment ---\n' + BRIGHT_FS_300;
  var BLUR_GLSL300 = FS_VS_300 + '\n\n// --- fragment ---\n' + BLUR_FS_300;
  var COMPOSITE_GLSL300 = FS_VS_300 + '\n\n// --- fragment ---\n' + COMPOSITE_FS_300;

  // ---------------------------------------------------------------------------
  // Source excerpts (kept faithful to packages/gfx/src)
  // ---------------------------------------------------------------------------

  var MATERIAL_OPTIONS_SRC = [
    "export interface MaterialOptions {",
    "  vertex: string",
    "  fragment: string",
    "  /** Required by the WebGPU backend; ignored by the GL backend. */",
    "  wgsl?: MaterialWgslSource",
    "  /** The interleaved layout of the buffers passed to `drawMaterial`. */",
    "  attributes: readonly MaterialAttribute[]",
    "  /** Uniforms the host may bind, in the order they appear in the uniform buffer. */",
    "  uniforms?: readonly MaterialUniformDeclaration[]",
    "  /** Sampler uniform names, bound from `MaterialDraw.textures` in order. */",
    "  samplers?: readonly string[]",
    "  blend?: BlendMode",
    "  transparent?: boolean",
    "  premultiplied?: boolean",
    "  depthTest?: boolean",
    "  depthWrite?: boolean",
    "  cull?: 'none' | 'back'",
    "  skipTonemap?: boolean",
    "}",
  ].join('\n');

  var MATERIAL_API_SRC = [
    "  createMaterial(options: MaterialOptions): MaterialHandle | null {",
    "    return this.createMaterialProgram(options)",
    "  }",
    "",
    "  /** Compile a material and queue one draw with it. */",
    "  drawMaterial(draw: MaterialDraw): void {",
    "    ;(this.materialDraws ??= []).push(draw)",
    "  }",
    "",
    "  /** Drop a material and any queued draws that referenced it. */",
    "  destroyMaterial(handle: MaterialHandle): void {",
    "    const queue = this.materialDraws",
    "    if (queue) {",
    "      for (let i = queue.length - 1; i >= 0; i--) {",
    "        if (queue[i].material === handle) queue.splice(i, 1)",
    "      }",
    "    }",
    "    this.releaseMaterial(handle)",
    "  }",
  ].join('\n');

  var POST_PIPELINE_SRC = [
    "export interface PostContext {",
    "  /** WebGL only; undefined on WebGPU. */",
    "  readonly gl?: GlContext",
    "  /** The offscreen target the scene was rendered into. */",
    "  readonly sceneColor: PostTarget",
    "  /** The scene target's depth texture handle. */",
    "  readonly sceneDepth: PostTextureHandle",
    "  /** True when floating-point render targets are available (HDR scene target). */",
    "  readonly floatTargets: boolean",
    "  createTarget(options?: PostTargetOptions): PostTarget",
    "  createTexture(source: BitmapSource, options?: TextureOptions): PostTextureHandle",
    "  drawPass(options: PostPassOptions): void",
    "  /**",
    "   * Read one RGBA pixel from a target.",
    "   * WebGL returns synchronously. WebGPU cannot: it returns the last resolved",
    "   * value (async copy + mapAsync), one frame behind, or null before the first resolve.",
    "   */",
    "  readPixel(target: PostTarget, x?: number, y?: number): [number, number, number, number] | null",
    "}",
    "",
    "export interface PostPipeline {",
    "  render(ctx: PostContext, frame: PostFrameInfo): void",
    "  resize?(width: number, height: number): void",
    "  dispose?(): void",
    "}",
    "",
    "export type PostOption = PostPipeline | ((ctx: PostContext) => PostPipeline)",
  ].join('\n');

  var POST_FRAME_SRC = [
    "export interface PostFrameInfo {",
    "  width: number",
    "  height: number",
    "  viewMatrix: Mat4x4f",
    "  projectionMatrix: Mat4x4f",
    "  cameraPosition: readonly [number, number, number]",
    "  near: number",
    "  far: number",
    "  /** Seconds since the pipeline was installed. */",
    "  time: number",
    "  /** Frame delta in seconds. */",
    "  dt: number",
    "  /**",
    "   * The shadow map rendered this frame (sampled as depth), or null when",
    "   * shadows are disabled or no caster was submitted. The matrix is the light",
    "   * view-projection (world → light clip; apply `ndc * 0.5 + 0.5`).",
    "   */",
    "  shadowMap: PostTextureHandle | null",
    "  shadowMatrix: Mat4x4f | null",
    "}",
  ].join('\n');

  var GPU_POST_SRC = [
    "export class GpuPostRuntime {",
    "  readonly sceneColor: GpuPostTarget",
    "  readonly context: GpuPostContext",
    "  readonly pipeline: PostPipeline",
    "  constructor(device, host, option, mipmaps) {",
    "    this.sceneColor = new GpuPostTarget(device, {",
    "      width: Math.max(1, host.canvasWidth()),",
    "      height: Math.max(1, host.canvasHeight()),",
    "      format: 'rgba16f', filter: 'linear', depth: true,",
    "    }, mipmaps)",
    "    this.context = new GpuPostContext(device, host, this.sceneColor, mipmaps)",
    "    this.pipeline = typeof option === 'function' ? option(this.context) : option",
    "  }",
    "  render(encoder: GPUCommandEncoder, frame: PostFrameInfo): void {",
    "    this.context.beginFrame(encoder, frame)",
    "    try { this.pipeline.render(this.context, frame) }",
    "    finally { this.context.endFrame() }",
    "  }",
    "}",
    "",
    "// GpuPostContext.readPixel(): WebGPU schedules an async copy; the call",
    "// returns the LAST resolved pixel (one frame behind), null before the first.",
  ].join('\n');

  var GPU_SHADOW_SRC = [
    "export const SHADOW_FORMAT: GPUTextureFormat = 'r32float'",
    "",
    "@vertex",
    "fn vs(@location(0) position: vec3<f32>) -> VsOut {",
    "  var out: VsOut;",
    "  let p = u_light.matrix * vec4<f32>(position, 1.0);",
    "  // Flip clip Y so the shadow map matches the GL convention (v=0 at the",
    "  // bottom). Remap the GL light matrix's z from [-1,1] to WebGPU clip",
    "  // space [0,w], so position.z is the same [0,1] depth the receivers",
    "  // compute as ndc.z * 0.5 + 0.5.",
    "  out.position = vec4<f32>(p.x, -p.y, p.z * 0.5 + p.w * 0.5, p.w);",
    "  return out;",
    "}",
    "@fragment",
    "fn fs(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {",
    "  return vec4<f32>(position.z, 0.0, 0.0, 1.0);",
    "}",
  ].join('\n');

  var SHADOW_GLSL100 = [
    'precision mediump float;',
    'varying vec3 v_worldPos;',
    'uniform sampler2D u_shadowMap;',
    'uniform mat4 u_shadowMatrix;',
    'uniform bool u_useShadow;',
    '',
    'void main() {',
    '  float shadowFactor = 1.0;',
    '  if (u_useShadow) {',
    '    vec4 sp = u_shadowMatrix * vec4(v_worldPos, 1.0);',
    '    vec3 ndc = sp.xyz / sp.w;',
    '    vec3 uvz = ndc * 0.5 + 0.5;',
    '    if (uvz.x >= 0.0 && uvz.x <= 1.0 && uvz.y >= 0.0 && uvz.y <= 1.0 && uvz.z <= 1.0) {',
    '      float cur = uvz.z;',
    '      float bias = 0.001;',
    '      float shadow = 0.0;',
    '      float texel = 8.0 / 2048.0;',
    '      for (int y = -1; y <= 1; y++) {',
    '        for (int x = -1; x <= 1; x++) {',
    '          float sd = texture2D(u_shadowMap, uvz.xy + vec2(float(x), float(y)) * texel).r;',
    '          shadow += (sd < cur - bias) ? 0.0 : 1.0;',
    '        }',
    '      }',
    '      shadowFactor = shadow / 9.0;',
    '    }',
    '  }',
    '  gl_FragColor = vec4(vec3(shadowFactor), 1.0);',
    '}',
  ].join('\n');

  var SHADOW_GLSL300 = [
    '#version 300 es',
    'precision highp float;',
    'in vec3 v_worldPos;',
    'out vec4 fragColor;',
    'uniform sampler2D u_shadowMap;',
    'uniform mat4 u_shadowMatrix;',
    'uniform bool u_useShadow;',
    '',
    'void main() {',
    '  float shadowFactor = 1.0;',
    '  if (u_useShadow) {',
    '    vec4 sp = u_shadowMatrix * vec4(v_worldPos, 1.0);',
    '    vec3 ndc = sp.xyz / sp.w;',
    '    vec3 uvz = ndc * 0.5 + 0.5;',
    '    if (uvz.x >= 0.0 && uvz.x <= 1.0 && uvz.y >= 0.0 && uvz.y <= 1.0 && uvz.z <= 1.0) {',
    '      float cur = uvz.z;',
    '      float bias = 0.001;',
    '      float shadow = 0.0;',
    '      float texel = 8.0 / 2048.0;',
    '      for (int y = -1; y <= 1; y++) {',
    '        for (int x = -1; x <= 1; x++) {',
    '          float sd = texture(u_shadowMap, uvz.xy + vec2(float(x), float(y)) * texel).r;',
    '          shadow += (sd < cur - bias) ? 0.0 : 1.0;',
    '        }',
    '      }',
    '      shadowFactor = shadow / 9.0;',
    '    }',
    '  }',
    '  fragColor = vec4(vec3(shadowFactor), 1.0);',
    '}',
  ].join('\n');

  var SHADOW_WGSL = [
    '// Simplified Frame block for this snippet; the real gfx layout is FRAME_LAYOUT.',
    'struct Frame {',
    '  shadowMatrix: mat4x4<f32>,',
    '  useShadow: f32,',
    '  pad0: f32,',
    '  pad1: f32,',
    '  pad2: f32,',
    '};',
    '',
    '@group(0) @binding(0) var<uniform> frame: Frame;',
    '@group(0) @binding(1) var u_shadowMap: texture_2d<f32>;',
    '',
    'struct VsOut {',
    '  @builtin(position) position: vec4<f32>,',
    '  @location(0) worldPos: vec3<f32>,',
    '};',
    '',
    '@vertex',
    'fn vs_main(@location(0) pos: vec3<f32>) -> VsOut {',
    '  // Minimal pass-through vertex stage for this snippet.',
    '  return VsOut(vec4<f32>(pos, 1.0), pos);',
    '}',
    '',
    '@fragment',
    'fn fs_main(in: VsOut) -> @location(0) vec4<f32> {',
    '  var shadowFactor = 1.0;',
    '  if (frame.useShadow > 0.5) {',
    '    let sp = frame.shadowMatrix * vec4<f32>(in.worldPos, 1.0);',
    '    let ndc = sp.xyz / sp.w;',
    '    // WebGPU NDC z is [0, 1]; texture origin is top-left, so flip y.',
    '    let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);',
    '    let cur = ndc.z;',
    '    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0 && cur <= 1.0) {',
    '      let bias = 0.001;',
    '      var shadow = 0.0;',
    '      let dims = vec2<i32>(textureDimensions(u_shadowMap));',
    '      let base = vec2<i32>(uv * vec2<f32>(dims));',
    '      let maxCoord = dims - vec2<i32>(1, 1);',
    '      for (var y = -8; y <= 8; y = y + 8) {',
    '        for (var x = -8; x <= 8; x = x + 8) {',
    '          let coord = clamp(base + vec2<i32>(x, y), vec2<i32>(0, 0), maxCoord);',
    '          let sd = textureLoad(u_shadowMap, coord, 0).r;',
    '          shadow = shadow + select(0.0, 1.0, sd >= cur - bias);',
    '        }',
    '      }',
    '      shadowFactor = shadow / 9.0;',
    '    }',
    '  }',
    '  return vec4<f32>(vec3<f32>(shadowFactor), 1.0);',
    '}',
  ].join('\n');

  var INSTANCED_SRC = [
    "    gl.bindBuffer(gl.ARRAY_BUFFER, this.translationBuffer)",
    "    gl.bufferData(gl.ARRAY_BUFFER, translations, gl.DYNAMIC_DRAW)",
    "    gl.enableVertexAttribArray(this.translationLoc)",
    "    gl.vertexAttribPointer(this.translationLoc, 3, gl.FLOAT, false, 0, 0)",
    "    gl.vertexAttribDivisor!(this.translationLoc, 1)",
    "",
    "    // ... rotationBuffer and scaleBuffer use the same pattern ...",
    "",
    "    gl.bindBuffer(gl.ARRAY_BUFFER, this.colorBuffer)",
    "    gl.bufferData(gl.ARRAY_BUFFER, colors, gl.DYNAMIC_DRAW)",
    "    gl.enableVertexAttribArray(this.colorLoc)",
    "    gl.vertexAttribPointer(this.colorLoc, 4, gl.FLOAT, false, 0, 0)",
    "    gl.vertexAttribDivisor!(this.colorLoc, 1)",
    "",
    "    // Vertex count of the base geometry (set by setBaseGeometry) -- NOT",
    "    // colorBuffer's byte size, which is per-instance data.",
    "    gl.drawArraysInstanced!(gl.TRIANGLES, 0, this.baseVertexCount, count)",
  ].join('\n');

  var FRAME_LAYOUT_SRC = [
    "export const FRAME_LAYOUT = {",
    "  byteLength: 304,",
    "  view: 0, // mat4x4 (align 16, size 64)",
    "  projection: 64, // mat4x4",
    "  lightDir: 128, // vec3 -> occupies 128..139, next member at 144",
    "  ambient: 144, // vec3",
    "  useTexture: 156, // f32 (3 floats after ambient)",
    "  useLighting: 160,",
    "  useShadow: 164,",
    "  skipTonemap: 168,",
    "  alphaCutoff: 172,",
    "  shadowMatrix: 176, // mat4x4 -> 176..239",
    "  fogColor: 240, // vec3 -> 240..251, next member at 252",
    "  fogDensity: 252,",
    "  useFog: 256,",
    "  fogPost: 260,",
    "  srgbOut: 264,",
    "  ground: 272,",
    "  sun: 284,",
    "  useTonemap: 288,",
    "  speckleStrength: 292, // 304 is 16-aligned",
    "} as const",
  ].join('\n');

  var WGSL_UNIFORMS_SRC = [
    "export const ENGINE_UNIFORMS_WGSL = /* wgsl */ `",
    "struct Uniforms {",
    "  view: mat4x4<f32>,",
    "  projection: mat4x4<f32>,",
    "  lightDir: vec3<f32>,",
    "  ambient: vec3<f32>,",
    "  useTexture: f32,",
    "  useLighting: f32,",
    "  useShadow: f32,",
    "  skipTonemap: f32,",
    "  alphaCutoff: f32,",
    "  shadowMatrix: mat4x4<f32>,",
    "  fogColor: vec3<f32>,",
    "  fogDensity: f32,",
    "  useFog: f32,",
    "  fogPost: f32,",
    "  srgbOut: f32,",
    "  ground: vec3<f32>,",
    "  sun: f32,",
    "  useTonemap: f32,",
    "  speckleStrength: f32,",
    "};",
    "",
    "@group(0) @binding(0) var<uniform> u: Uniforms;",
    "`",
  ].join('\n');

  T.registerChapter({
    id: 'advanced',
    num: '16',
    group: '运行时',
    title: '进阶地图：材质、后处理、阴影、实例化与 WebGPU',
    subtitle: '主线之外，gfx 还有几条“第二通道”。知道它们各自解决什么问题、入口在哪，读源码时就不会迷路。',

    render: function () {
      return (
        '<style>' +
        '@media (max-width: 640px) {' +
        '  #ch-advanced .diagram svg { width: 640px; max-width: none; height: auto; }' +
        '}' +
        '</style>' +

        '<div class="prose">' +
        '<p>前面几章走的是 gfx 的<strong>主线</strong>：组件提交几何 → 渲染器合批 → 默认着色器一次画完。主线覆盖了绝大多数 2D/3D 图元，但真实项目总会遇到它不够用的时刻：想要 PBR 材质、想要 bloom、想要阴影、想一次画一万棵树、或者想换 WebGPU。</p>' +
        '<p>本章先按<strong>行业标准</strong>解释每项技术（WebGL/WebGL2、GLSL ES、WebGPU/WGSL、OpenGL 约定、标准 PBR/色彩/混合），再说明 <strong>gfx 的实现选择</strong>。gfx 只是这些标准的一种实现，不是规则本身。</p>' +
        '<p>gfx 为这些需求准备了六条<strong>“第二通道”</strong>。它们都是<strong>显式开启</strong>的：不调用相关 API 时，主线不会多一个分支、也不会多一次 draw call。下面先看地图，再动手做一个 Bloom 后处理，最后读几段关键源码。</p>' +
        '<div class="callout"><div class="callout-title">术语解释：先认识几个词</div>' +
        '<p><strong>PBR（Physically Based Rendering，基于物理的渲染）</strong>：用金属度/粗糙度等参数和物理公式描述材质；<strong>IBL（Image-Based Lighting，基于图像的光照）</strong>：用环境贴图提供环境光，金属材质尤其需要它。<strong>HDR（High Dynamic Range，高动态范围）</strong>：允许颜色值大于 1，保留更亮的细节。</p>' +
        '<p><strong>FBO（Framebuffer Object，帧缓冲对象）</strong>：离屏渲染目标，先把画面画到纹理而不是屏幕；<strong>RGBA16F / RGBA8</strong>：纹理格式，16F 表示每个通道 16 位浮点（能存 HDR），8 表示 8 位整数。<strong>Bloom（泛光）</strong>：让亮部溢出光晕的后处理；<strong>bright-pass</strong> 是提取亮部的步骤，<strong>separable blur</strong> 是把二维高斯模糊拆成水平+垂直两次一维模糊。</p>' +
        '<p><strong>阴影贴图（shadow map）</strong>：从光源视角渲染的深度图；<strong>PCF（Percentage-Closer Filtering，百分比邻近过滤）</strong>：在阴影贴图上取邻域多次采样求平均来软化边缘；<strong>bias</strong> 是深度比较时加的小偏移，用来避免自阴影（shadow acne）。<strong>实例化（instancing）</strong>：同一几何体一次画 N 个实例；<strong>divisor</strong> 是“每实例前进一次”的属性步进设置。</p>' +
        '<p><strong>UBO（Uniform Buffer Object，统一缓冲对象）</strong>：把多个 uniform 打包进一块缓冲；<strong>VAO（Vertex Array Object，顶点数组对象）</strong>：把“顶点缓冲怎么读”打包起来的对象；<strong>WGSL</strong> 是 WebGPU 的着色器语言；<strong>bind group（绑定组）</strong>：WebGPU 里把 uniform buffer、纹理、采样器打包绑定给着色器的一组资源；<strong>command encoder（命令编码器）</strong>：把 draw pass 录制成命令缓冲再提交。<strong>NDC（Normalized Device Coordinates，标准化设备坐标）</strong>：裁剪空间除以 w 后的坐标；<strong>sRGB</strong> 是显示器标准颜色编码；<strong>ACES</strong> 是常用的色调映射曲线；<strong>FXAA</strong> 是快速近似抗锯齿；<strong>tonemap（色调映射）</strong> 是把 HDR 亮度压回屏幕范围。</p>' +
        '</div>' +
        '</div>' +

        '<div class="prose"><h3>第二通道地图</h3><p>六条通道各自解决什么问题、入口在哪：</p></div>' +
        '<div class="grid-3">' +
        FEATURES.map(function (f) {
          return (
            '<div class="card">' +
            '<div class="card-tag">' + f.tag + '</div>' +
            '<h4>' + f.title + '</h4>' +
            '<p>' + f.body + '</p>' +
            '<div class="src-ref">' + f.src + '</div>' +
            '</div>'
          );
        }).join('') +
        '</div>' +

        '<div class="callout"><div class="callout-title">主线与第二通道的关系</div>' +
        '<p>这些通道对应的通用技术（自定义着色器、后处理、阴影贴图、实例化、动态顶点流、WebGPU 管线）在工业引擎里都很常见；gfx 只是把它们包装成自己的 API。它们不是“替换”主线，而是在主线之上加一层可选能力。比如后处理只是把“画到屏幕”改成“先画到离屏目标，再画一个全屏三角形”；材质只是把某个物体的绘制从默认着色器换成你自己的着色器。</p></div>' +

        '<div class="prose"><h3>标准约定 vs gfx 实现</h3>' +
        '<p>读图形代码时，最容易把某个引擎的选择当成“图形学规则”。下面六条是本章会反复遇到的标准约定，以及 gfx 的具体选择：</p></div>' +
        '<div class="grid-2">' +
        STANDARDS.map(function (s) {
          return (
            '<div class="card">' +
            '<div class="card-tag">' + s.tag + '</div>' +
            '<h4>' + s.title + '</h4>' +
            '<p>' + s.body + '</p>' +
            '</div>'
          );
        }).join('') +
        '</div>' +

        '<div class="prose">' +
        '<h3>材质通道：自定义着色器与内置 uniform</h3>' +
        '<p><strong>通用做法：</strong>材质（material）本质上是“着色器程序 + 属性/uniform 布局”。顶点着色器负责把顶点变换到裁剪空间，片元着色器负责计算每个像素的颜色；PBR 材质通常用 Cook-Torrance 微表面模型：GGX 法线分布 D、Smith 几何项 G、Schlick 菲涅尔 F，再配合 metallic/roughness 参数和能量守恒。<strong>gfx 的实现：</strong><code>createMaterial</code> 编译你的着色器并记录属性/uniform，渲染器在绘制时自动补上 16 个内置 uniform（<code>u_viewProj</code>、<code>u_view</code>、<code>u_projection</code>、<code>u_model</code>、<code>u_lightDir</code>、<code>u_ambient</code>、<code>u_ground</code>、<code>u_sun</code>、<code>u_fogColor</code>、<code>u_fogDensity</code>、<code>u_useFog</code>、<code>u_fogPost</code>、<code>u_srgbOut</code>、<code>u_cameraPos</code>、<code>u_useTonemap</code>、<code>u_skipTonemap</code>），以及材质声明时才会填充的 4 个阴影 uniform（<code>u_shadowMap</code>、<code>u_shadowMatrix</code>、<code>u_useShadow</code>、<code>u_shadowMapSize</code>）；<code>drawMaterial</code> 提交绘制，<code>releaseMaterial</code> / <code>destroyMaterial</code> 释放。</p>' +
        '<p>gfx 按 <code>(vertex, fragment)</code> 源码共享编译好的 program，WebGL2 下每个材质记录缓存 VAO；<code>MaterialOptions.transparent</code> 控制 <code>blend: \'normal\'</code> 时是否开启混合（非 normal 混合模式始终混合；GL 材质 Pass 每次 draw 复位 blend/cull 状态）；<code>premultiplied</code> 切换源 alpha 因子，<code>skipTonemap</code> 跳过色调映射与输出传递；<code>MaterialDraw</code> 支持 <code>castShadow</code>（加入阴影 Pass）、<code>staticContent</code>（静态阴影缓存）、<code>reflectionHidden</code> / <code>reflectionSource</code>（平面反射 pre-pass）。组件层用 <code>&lt;material&gt;</code>（<code>components/3d/primitives/material.ts</code>）声明式提交：<code>geometry</code> + <code>vertex</code>/<code>fragment</code> + <code>attributes</code>/<code>uniforms</code>/<code>values</code>/<code>textures</code>/<code>textureOptions</code>，首次绘制编译一次，之后每帧只更新 uniform/纹理；<code>wgsl</code> 供 WebGPU 后端使用。PBR 模块（<code>materials/pbr.ts</code>）使用能量守恒的 BRDF（<code>kD = (1-F)(1-metallic)</code>）、逆转置法线矩阵，并提供带 <code>sceneOutput</code> 的输出管理变体；<code>materials/scene.ts</code> 提供场景光照/输出/阴影片段。</p>' +
        '<p>uniform 布局故意保持简单：每个声明的 uniform 占一个 16 字节槽，<code>mat4</code> 占四个；WebGPU 侧用对应的 struct（每个声明一个 <code>vec4&lt;f32&gt;</code>，两个内置 <code>mat4x4&lt;f32&gt;</code>）保持同步。</p>' +
        '<p>下面的图把材质通道的数据流摊开：几何数据 + 你的着色器 + 你的 uniform 一起进入 <code>drawMaterial()</code>，而 gfx 在背后追加一组内置 uniform，所以材质不需要自己接相机和光照。</p>' +
        '<p>演示里的 PBR 球没有环境贴图（IBL），所以把 metallic 拉高后只有直接光的高光、暗部偏黑——这正是 PBR 金属需要环境光照的原因。</p>' +
        '</div>' +
        '<div class="diagram">' + MATERIAL_SVG +
        '<div class="diagram-caption">材质通道：自定义着色器 + 你的 uniform + gfx 自动追加的内置 uniform → drawMaterial()</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">对比</span><h3>内置着色器 vs PBR 材质</h3><span class="demo-hint">Canvas2D 示意 · 同一光照</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch11-mat-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：Lambert + Blinn-Phong</span><span>右：Cook-Torrance GGX</span></div></div>' +
        '<div class="controls" id="ch11-mat-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch11-mat-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动画：uniform 是怎么流进 GPU 的</h3>' +
        '<p>材质通道里，GPU 每次 draw call 都会收到三路数据：几何属性、你声明的 uniform、以及 gfx 自动追加的内置 uniform。下面的动画把这三路数据包送进 <code>drawMaterial()</code>，再交给 GPU 着色器；拖动金属度/粗糙度，观察“你的 uniform”这一路的变化。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>材质 uniform 数据流</h3><span class="demo-hint">Canvas2D · 逐步播放</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch16-uniform-canvas" class="short"></canvas><div class="stage-caption"><span>三路数据 → drawMaterial() → GPU 着色器</span><span id="ch16-uniform-caption"></span></div></div>' +
        '<div class="controls" id="ch16-uniform-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch16-uniform-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>压轴演示：Bloom 后处理</h3>' +
        '<p><strong>通用做法：</strong>后处理（post-processing）先把场景渲染到离屏 HDR 颜色目标（常带深度纹理），再用全屏三角形依次执行屏幕空间 Pass。Bloom（泛光）是其中最经典的一类：让画面里足够亮的区域“溢出”一圈光晕。标准流程分四步：</p>' +
        '<ol>' +
        '<li><strong>场景 Pass</strong>：把场景画进离屏 HDR 目标，而不是直接画到屏幕。</li>' +
        '<li><strong>亮部提取（bright-pass）</strong>：逐像素比较亮度，只保留超过阈值的部分。</li>' +
        '<li><strong>可分离高斯模糊（separable blur）</strong>：对亮部做水平 + 垂直两次一维高斯卷积（每次 9 次采样），等价于一次二维高斯模糊但采样数少得多。</li>' +
        '<li><strong>合成（composite）</strong>：把模糊后的亮部按强度加回原场景；HDR 管线通常还会做色调映射（如 ACES）和 sRGB 编码，再输出到屏幕。</li>' +
        '</ol>' +
        '<p><strong>gfx 的实现：</strong><code>PostPipeline</code> / <code>PostRuntime</code>（<code>renderer/gl/post.ts</code>）把场景画进 <code>RGBA16F</code> 场景目标（不支持浮点渲染目标时回退 <code>RGBA8</code>），再通过 <code>PostContext.drawPass()</code> 执行全屏 Pass；它是 opt-in 的，GL 后端要求 WebGL2。WebGPU 后端（<code>renderer/gpu/post.ts</code>）实现同一套 <code>PostContext</code>/<code>PostPipeline</code> 契约，因此同一份管线都能在两个后端运行。</p>' +
        '<p><code>PostContext</code> 提供 <code>createTarget()</code>（<code>PostTargetOptions</code>：<code>width</code>/<code>height</code>/<code>format</code>/<code>filter</code>/<code>depth</code>/<code>mipmaps</code>，格式支持 <code>rgba16f</code>/<code>rgba8</code>/<code>r16f</code>/<code>r8</code>）、<code>createTexture()</code>、<code>drawPass()</code> 和 <code>readPixel()</code>（GL 同步；WebGPU 返回最近一次异步解析值，落后一帧，首次解析前为 <code>null</code>）；<code>drawPass()</code> 的 <code>PostPassOptions</code> 支持 <code>fragment</code>（GL 为 GLSL ES 3.00，声明 <code>in vec2 vUv; out vec4 fragColor;</code>）、<code>wgsl</code>（WebGPU 模块）、<code>defines</code>、<code>uniforms</code>、<code>textures</code>、<code>target</code>、<code>depthTest</code>/<code>depthWrite</code>、<code>blend</code>、<code>clear</code>。<code>PostPipeline.render(ctx, frame)</code> 的 <code>frame</code> 是 <code>PostFrameInfo</code>：尺寸、视图/投影矩阵、相机位置、near/far、time/dt，以及本帧的 <code>shadowMap</code>/<code>shadowMatrix</code>（不透明纹理句柄；阴影关闭时为 null）。gfx 内置的 <code>COPY_FRAGMENT</code>（GL）/ <code>COPY_SHADER</code>（WGSL）做 ACES 色调映射 + 2.2 gamma；<code>setPost()</code> 安装/清除管线，<code>getPost()</code> 取回当前管线，<code>createPostTarget()</code>/<code>generateMipmap()</code> 供宿主反射等前置 Pass 使用。</p>' +
        '<p>下面的演示为了兼容 WebGL1/WebGL2，直接用 <code>RGBA8</code> FBO 和 GLSL ES 1.00，合成时 clamp 到 [0,1]，不做 HDR 色调映射。场景本身是一个片元着色器程序化画出来的几个发光图形；泛光目标用<strong>半分辨率</strong>，既省性能，又让模糊更柔和。拖动阈值和强度，观察哪些像素被提取、光晕有多强。</p>' +
        '</div>' +

        '<div class="diagram">' + BLOOM_SVG +
        '<div class="diagram-caption">5 个 Pass：场景 → 亮部提取 → 水平模糊 → 垂直模糊 → 合成</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>Bloom：亮部提取 → 模糊 → 合成</h3><span class="demo-hint">5 个 Pass · RGBA8 FBO</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch11-bloom-canvas"></canvas>' +
        '<div class="stage-caption"><span>场景先画到离屏纹理，再经全屏 Pass 合成</span><span id="ch11-bloom-status">初始化中…</span></div></div>' +
        '<div class="controls" id="ch11-bloom-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch11-bloom-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>Pass 检查器：中间纹理长什么样</h3>' +
        '<p>实时演示把 5 个 Pass 藏在 GPU 里，屏幕上只能看到最终合成结果。下面用 Canvas2D 把中间阶段摊开：同一张小场景依次经过<strong>亮部提取</strong>、<strong>可分离模糊</strong>和<strong>合成</strong>，每个阶段都单独显示。拖动阈值、强度和模糊半径，观察亮部如何被提取、光晕如何扩散。</p>' +
        '<p>注意：这是教学示意，不是 GPU 实现；真实的后处理在 WebGL 演示里用 FBO + 全屏三角形完成，HDR 管线还会用 <code>RGBA16F</code> 保存大于 1.0 的亮度。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">拆解</span><h3>Pass 检查器：场景 → 亮部提取 → 模糊 → 合成</h3><span class="demo-hint">Canvas2D 示意 · 4 个阶段</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch11-post-canvas"></canvas>' +
        '<div class="stage-caption"><span>每个缩略图是一个阶段的输出</span><span>阈值 / 强度 / 半径可调</span></div></div>' +
        '<div class="controls" id="ch11-post-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch11-post-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动画：5 个 Pass 依次执行</h3>' +
        '<p>把 Bloom 的 5 个 Pass 想成一条流水线：场景先画到离屏纹理，亮部提取只留下超过阈值的像素，水平/垂直模糊把亮部扩散开，最后合成回屏幕。下面的动画让一个亮点依次经过每个 Pass，你可以单步观察每一步的输出。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>后处理 Pass 流水线</h3><span class="demo-hint">Canvas2D · 逐步播放</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch16-postflow-canvas" class="short"></canvas><div class="stage-caption"><span>每个缩略图是一个 Pass 的输出</span><span id="ch16-postflow-caption"></span></div></div>' +
        '<div class="controls" id="ch16-postflow-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch16-postflow-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>标准做法：</strong>后处理需要离屏渲染目标。WebGL 里是 FBO + 纹理附件；WebGPU 里是带 <code>RENDER_ATTACHMENT | TEXTURE_BINDING</code> usage 的 <code>GPUTexture</code>。HDR 管线通常用 <code>RGBA16F</code> 保存大于 1.0 的亮度，再做色调映射和 sRGB 编码。<strong>gfx 的实现：</strong>GL 的 <code>PostRuntime</code> 优先创建 <code>RGBA16F</code> 场景目标，设备不支持浮点渲染目标时回退到 <code>RGBA8</code>（<code>gl/post.ts</code> 的 <code>resolveFormat()</code>）；WebGPU 的 <code>GpuPostRuntime</code>（<code>gpu/post.ts</code>）创建 <code>rgba16float</code> 场景目标，并支持真正的 HDR 目标格式。本演示为了兼容 WebGL1/WebGL2，直接用 <code>RGBA8</code>，并在合成时 clamp 到 [0,1]。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>三个后端的 Bloom Pass 写法</h3>' +
        '<p>实时演示里的 5 个 Pass 全部用 <strong>GLSL ES 1.00</strong> 编写，所以同一套代码在 WebGL2 和 WebGL1 上都能编译。下面把三个核心 Pass（亮部提取、模糊、合成）分别写成 WebGPU（WGSL）、WebGL2（GLSL ES 3.00）和 WebGL1（GLSL ES 1.00）三个版本，方便对照。</p>' +
        '<p>每个版本都包含<strong>全屏三角形顶点着色器 + 该 Pass 的片元着色器</strong>。三个后端的数学完全一致，差异主要在语法和资源绑定方式上：WebGL/OpenGL 的 NDC z 是 [-1,1]，WebGPU 是 [0,1]；WebGL 纹理原点在左下，WebGPU 在左上；WebGL 用独立 uniform（WebGL2 也可用 UBO），WebGPU 必须用 uniform buffer + bind group；GLSL ES 3.00 版本显式写了 <code>layout(location = 0/1)</code>（gfx 的 GL 后处理全屏顶点着色器同样显式指定，避免链接器分配的位置与 VAO 不一致）。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是一张全屏纹理（场景或上一级模糊结果）和几个 uniform（阈值、模糊方向、强度）。步骤是：① 全屏顶点着色器把屏幕坐标直接输出，并把 UV 传给片元着色器；② 亮部提取用亮度公式 <code>0.2126R + 0.7152G + 0.0722B</code> 判断是否超过阈值，只保留超出的部分；③ 模糊 Pass 沿 <code>u_dir</code> 方向取 9 个对称样本加权求和；④ 合成 Pass 把场景和泛光按强度相加并 clamp。输出是当前 Pass 的颜色纹理。三个标签页只是把同一套数学写成 WGSL / GLSL ES 3.00 / GLSL ES 1.00。</p>' +
        '</div>' +
        T.shaderTabs({
          title: 'Pass 2 · 亮部提取（Bright Extract）',
          file: 'examples/gfx-tutorial/src/chapters/16-advanced.js',
          webgpu: BRIGHT_WGSL,
          webgl2: BRIGHT_GLSL300,
          webgl1: BRIGHT_GLSL100,
          note: '<strong>实时演示：</strong>使用 GLSL ES 1.00（WebGL1/WebGL2 通用）。<br>' +
            '<strong>WebGL1 回退：</strong>亮部提取只依赖 RGBA8 颜色纹理，WebGL1 完全支持；但 WebGL1 核心规范不支持浮点颜色渲染目标（RGBA16F 需要扩展，支持情况不一），所以 HDR 场景目标通常回退到 RGBA8，动态范围会降低。<br>' +
            '<strong>WebGPU 差异：</strong>没有默认帧缓冲，也没有 <code>bindFramebuffer</code>；每个 Pass 是一个独立的 <code>GPURenderPassEncoder</code>，颜色附件来自 <code>GPUTextureView</code>（<code>loadOp</code> / <code>storeOp</code> 控制清屏与保留）；离屏纹理需要 <code>RENDER_ATTACHMENT | TEXTURE_BINDING</code> 两种 usage；纹理和采样器是分开的绑定（<code>@binding(1)</code> / <code>@binding(2)</code>）；WebGL 用独立 uniform（WebGL2 也可用 UBO），WebGPU 必须用 uniform buffer + bind group，结构体按 16 字节对齐；WebGL/OpenGL 的 NDC z 是 [-1,1]，WebGPU 是 [0,1]（全屏 Pass 用 z=0.0，在两者中都有效，但 3D 投影矩阵必须按后端映射 near/far）；纹理坐标原点在左上角，所以全屏顶点着色器里把 v 翻转（<code>1.0 - uv.y</code>）。',
        }) +
        T.shaderTabs({
          title: 'Pass 3/4 · 可分离高斯模糊（Blur）',
          file: 'examples/gfx-tutorial/src/chapters/16-advanced.js',
          webgpu: BLUR_WGSL,
          webgl2: BLUR_GLSL300,
          webgl1: BLUR_GLSL100,
          note: '<strong>实时演示：</strong>使用 GLSL ES 1.00，水平/垂直两次 Pass 共用同一个片元着色器，只切换 <code>u_dir</code>。<br>' +
            '<strong>WebGL1 回退：</strong>9 次采样只用到 <code>texture2D</code> 和 RGBA8 纹理，WebGL1 可直接运行；半分辨率 FBO 同样支持。<br>' +
            '<strong>WebGPU 差异：</strong>模糊方向放在 16 字节对齐的 uniform 结构里（WebGL 用独立 uniform，WebGPU 用 uniform buffer + bind group）；采样用 <code>textureSample(tex, samp, uv)</code>，采样器必须显式绑定；WGSL 的 <code>textureSample</code> 要求统一控制流，在分支/循环里采样要改用 <code>textureSampleLevel(tex, samp, uv, 0.0)</code>；NDC z 范围与纹理原点不同（WebGL [-1,1] / 左下，WebGPU [0,1] / 左上），全屏 Pass 用 z=0.0 并在顶点着色器里翻转 v。',
        }) +
        T.shaderTabs({
          title: 'Pass 5 · 合成（Composite）',
          file: 'examples/gfx-tutorial/src/chapters/16-advanced.js',
          webgpu: COMPOSITE_WGSL,
          webgl2: COMPOSITE_GLSL300,
          webgl1: COMPOSITE_GLSL100,
          note: '<strong>实时演示：</strong>使用 GLSL ES 1.00，把场景纹理和泛光纹理分别绑到纹理单元 0 和 1。<br>' +
            '<strong>WebGL1 回退：</strong>两个 RGBA8 纹理 + 一次全屏绘制，WebGL1 完全支持；没有浮点目标时，泛光叠加后直接 clamp 到 [0,1]。<br>' +
            '<strong>WebGPU 差异：</strong>合成 Pass 的渲染目标是 <code>context.getCurrentTexture().createView()</code>（不是 FBO）；两个纹理和一个采样器分别绑定；WebGPU 的 canvas 纹理通常是 <code>bgra8unorm</code>，管线格式必须与 <code>getPreferredCanvasFormat()</code> 一致；WebGL 用独立 uniform，WebGPU 用 16 字节对齐的 uniform buffer + bind group；NDC z 范围与纹理原点不同（WebGL [-1,1] / 左下，WebGPU [0,1] / 左上），全屏 Pass 用 z=0.0 并在顶点着色器里翻转 v。',
        }) +

        '<div class="prose">' +
        '<h3>阴影贴图：光源视角的深度与 PCF</h3>' +
        '<p><strong>通用做法：</strong>阴影贴图（shadow mapping）先从光源视角渲染一张深度图（light-space depth），主 Pass 把世界坐标变换到光源裁剪空间，比较当前深度与深度图；为了软化边缘，用 PCF（Percentage-Closer Filtering）在邻域采样取平均，并用 bias 避免自阴影（shadow acne）。<strong>gfx 的实现：</strong><code>ShadowRenderer</code> 用正交投影把平行光深度画进 2048² 深度纹理（<code>setShadowMapSize()</code> 可调 256..4096），主着色器用 <code>u_shadowMatrix</code> 做 3×3 PCF；默认每两帧更新一次阴影图（<code>setShadowUpdateEveryFrame(true)</code> 强制每帧）。材质 draw 可用 <code>castShadow</code> 加入阴影 Pass，<code>materials/scene.ts</code> 的 <code>SCENE_SHADOW_GLSL</code> 提供同样的 3×3 PCF 片段；<code>u_shadowMap</code> 在 WebGL2 绑定到纹理单元 15（WebGL1 为 1），<code>u_shadowMatrix</code>/<code>u_useShadow</code>/<code>u_shadowMapSize</code> 由渲染器自动填充。ShadowRenderer 现在也支持交错材质缓冲（<code>stride</code>/<code>positionOffset</code>）。</p>' +
        '</div>' +
        '<div class="diagram">' + SHADOW_SVG +
        '<div class="diagram-caption">阴影贴图：光源视角深度图 → 主 Pass 深度比较 → 3×3 PCF → 阴影因子</div></div>' +

        '<div class="prose">' +
        '<h3>动画：光源转动时，阴影贴图怎么变</h3>' +
        '<p>阴影贴图的关键是“换一个视角看场景”：从光源方向把场景深度画到一张纹理里，主 Pass 再把每个像素变换到光源空间，比较“我离光源多远”和“深度图里记录的多远”。下面的动画让光源绕场景旋转，右侧深度图会跟着更新；拖动 bias 观察自阴影（shadow acne）是怎么被压下去的。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>阴影贴图：光源空间与深度比较</h3><span class="demo-hint">Canvas2D · 光源可旋转</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch16-shadowmap-canvas" class="short"></canvas><div class="stage-caption"><span>左：场景与光源；右：光源视角深度图</span><span id="ch16-shadowmap-caption"></span></div></div>' +
        '<div class="controls" id="ch16-shadowmap-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch16-shadowmap-readout"></div>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">对比</span><h3>硬阴影 vs 3×3 PCF</h3><span class="demo-hint">Canvas2D 示意 · 9 次采样</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch11-shadow-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：1 次采样（硬边）</span><span>右：3×3 PCF（软边）</span></div></div>' +
        '<div class="controls" id="ch11-shadow-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch11-shadow-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>实例化：一次画 N 个实例</h3>' +
        '<p><strong>通用做法：</strong>实例化（instancing）把基础几何只上传一次，每个实例的平移、旋转、缩放、颜色等属性放在独立缓冲区，用 <code>vertexAttribDivisor(loc, 1)</code> 标记为“每实例前进一次”，再用 <code>drawArraysInstanced</code> / <code>drawElementsInstanced</code> 一次画完 N 个实例。WebGL2、WebGPU、OpenGL 3.3+ 原生支持；WebGL1 需要 <code>ANGLE_instanced_arrays</code> 扩展。<strong>gfx 的实现：</strong><code>InstancedRenderer</code> 为平移、旋转、缩放、颜色各建一个实例缓冲区，<code>setBaseGeometry()</code> 记录 <code>baseVertexCount</code> 并把它作为 <code>drawArraysInstanced</code> 的顶点数（不再从 <code>colorBuffer</code> 字节数反推），目前只在 WebGL2 后端启用。</p>' +
        '</div>' +
        '<div class="diagram">' + INSTANCED_SVG +
        '<div class="diagram-caption">实例化：基础几何（divisor 0）+ 每实例属性缓冲（divisor 1）→ 一次 drawArraysInstanced</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">对比</span><h3>N 个实例，1 次 draw call</h3><span class="demo-hint">Canvas2D 示意 · 每实例属性</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch11-inst-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：实例属性缓冲</span><span>右：一次画完 N 个实例</span></div></div>' +
        '<div class="controls" id="ch11-inst-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch11-inst-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>密封快车道：beginMesh / endMesh</h3>' +
        '<p><strong>通用做法：</strong>骨骼蒙皮、粒子系统这类每帧生成大量动态顶点的生产者，通常直接写入持久化/暂存顶点缓冲，避免“组件缓冲 → 中间数组 → GPU 上传”的多次拷贝。<strong>gfx 的实现：</strong><code>beginMesh</code> 返回共享暂存数组的切片，生产者直接写世界坐标/颜色/UV/索引，<code>endMesh</code> 把这段范围封存成一个可绘制组（sealed mesh），flush 时直接上传。</p>' +
        '</div>' +
        '<div class="diagram">' + SEALED_SVG +
        '<div class="diagram-caption">密封快车道：生产者直接写共享暂存数组的切片，endMesh 封存后 flush 上传一次</div></div>' +

        '<div class="prose">' +
        '<h3>WebGPU 后端：WGSL + Frame UBO</h3>' +
        '<p><strong>通用做法：</strong>WebGPU 使用 WGSL 着色器、显式 <code>GPURenderPipeline</code> / <code>GPUBindGroup</code>、uniform buffer 和 command encoder；NDC z 范围是 [0,1]，纹理坐标原点在左上角。<strong>gfx 的实现：</strong>复用同一个 <code>Renderer</code> 基类（批处理、分组、暂存、变换栈），只把 GL 调用换成 WebGPU pipeline / bind group / command buffer；着色器是手写 WGSL 孪生版，整帧 uniform 打包进一个 304 字节的 <code>Frame</code> 块。</p>' +
        '</div>' +
        '<div class="diagram">' + WEBGPU_SVG +
        '<div class="diagram-caption">WebGL 与 WebGPU 管线对比：着色器、uniform、资源绑定和绘制提交的差异</div></div>' +

        '<div class="prose">' +
        '<h3>动画：WebGPU 的一帧要经过哪些步骤</h3>' +
        '<p>WebGPU 比 WebGL 更“显式”：着色器要先编译成 shader module，管线状态要提前创建，资源要打包成 bind group，最后用 command encoder 录制 render pass 再 submit。下面的动画把一帧拆成 6 步，单步观察每一步在创建什么。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>WebGPU 管线逐步拆解</h3><span class="demo-hint">Canvas2D · 逐步播放</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch16-webgpu-canvas" class="short"></canvas><div class="stage-caption"><span>从 shader module 到 present</span><span id="ch16-webgpu-caption"></span></div></div>' +
        '<div class="controls" id="ch16-webgpu-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch16-webgpu-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>源码摘录：关键代码</h3>' +
        '<p>下面几段代码是 <strong>gfx 的具体实现</strong>；对应的通用图形技术（材质/PBR、后处理、阴影贴图、实例化、WebGPU 管线）在上面已经按标准概念介绍过。读的时候重点看<strong>接口形状</strong>和<strong>数据怎么流动</strong>，不必逐行抠细节。</p>' +

        '<h4>1. 材质：MaterialOptions 与 createMaterial</h4>' +
        '<p><strong>通用概念：</strong>材质 = 着色器程序 + 属性/uniform 布局；PBR 通常用 Cook-Torrance 微表面模型（GGX 法线分布、Smith 几何项、Schlick 菲涅尔）。<strong>gfx 的实现：</strong>渲染器会在你声明的 uniform 之后自动追加 <code>MATERIAL_BUILTIN_UNIFORMS</code> 里的 16 个内置 uniform（<code>u_viewProj</code>、<code>u_view</code>、<code>u_projection</code>、<code>u_model</code>、光照、雾、<code>u_srgbOut</code>、<code>u_cameraPos</code>、<code>u_useTonemap</code>、<code>u_skipTonemap</code> 等），以及材质声明时才会填充的 <code>MATERIAL_SHADOW_UNIFORMS</code>（<code>u_shadowMap</code>、<code>u_shadowMatrix</code>、<code>u_useShadow</code>、<code>u_shadowMapSize</code>）。这是 gfx 的便利约定，不是图形 API 的要求；材质因此不需要自己接相机。</p>' +
        '<p><strong>看懂这段代码：</strong><code>MaterialOptions</code> 是“创建材质时要填的表单”：顶点/片元着色器源码、顶点属性布局、你声明的 uniform 和采样器、混合/深度/剔除开关。下面的 <code>createMaterial</code> 编译并登记材质，<code>drawMaterial</code> 把一次绘制请求放进队列，<code>destroyMaterial</code> 先清掉队列里引用它的请求再释放 program。输入是这些配置和绘制请求，输出是一个可复用的材质句柄和 GPU 上的着色器程序。</p>' +
        '</div>' +
        T.code(MATERIAL_OPTIONS_SRC, { file: 'packages/gfx/src/renderer/base.ts', lines: '83-124 (trimmed)', title: 'MaterialOptions' }) +
        T.code(MATERIAL_API_SRC, { file: 'packages/gfx/src/renderer/base.ts', lines: '1020-1038', title: 'createMaterial / drawMaterial / destroyMaterial' }) +

        '<div class="prose">' +
        '<p><code>releaseMaterial</code> 是后端钩子，负责真正释放 program；<code>destroyMaterial</code> 会先清掉队列里引用该材质的 draw，再调用它。</p>' +

        '<h4>2. 后处理：PostContext 与 PostPipeline</h4>' +
        '<p><strong>通用概念：</strong>后处理管线 = 离屏 HDR 目标 + 一系列全屏 Pass（亮部提取、模糊、色调映射、抗锯齿等）。<strong>gfx 的实现：</strong><code>PostContext</code> 是管线能用的全部工具：创建目标、编译并执行全屏 pass、绑定纹理、读取像素；<code>PostPipeline</code> 只有一个必须实现的 <code>render(ctx, frame)</code>，<code>frame</code> 是 <code>PostFrameInfo</code>（尺寸、视图/投影、相机、near/far、time/dt，以及本帧的 <code>shadowMap</code>/<code>shadowMatrix</code>）。契约类型定义在 <code>renderer/post-types.ts</code>，GL 与 WebGPU 分别由 <code>renderer/gl/post.ts</code> 与 <code>renderer/gpu/post.ts</code> 实现，所以同一份管线能跑在两个后端。安装方式：<code>new WebGLRenderer(gl, { post: (ctx) =&gt; ({ render(ctx, frame) { ... } }) })</code> 或 <code>renderer.setPost(pipeline)</code>（WebGPU 用 <code>WebGPURenderer</code> 同样的 <code>post</code>/<code>setPost</code>）；<code>getPost()</code> 取回当前管线。</p>' +
        '<p><strong>看懂这段代码：</strong><code>PostContext</code> 是 gfx 递给你的“工具箱”：<code>sceneColor</code>/<code>sceneDepth</code> 是场景已经画好的颜色和深度句柄，<code>createTarget()</code> 创建新的离屏目标，<code>drawPass()</code> 执行一次全屏 Pass，<code>readPixel()</code> 读回一个像素（GL 同步，并按目标格式选用 <code>UNSIGNED_BYTE</code> 或 <code>FLOAT</code> 读取；WebGPU 返回最近一次异步解析值，落后一帧）。你的管线只需要实现 <code>render(ctx, frame)</code>：从 <code>frame</code> 里拿尺寸、相机矩阵、时间，然后用 <code>ctx</code> 的工具依次画亮部提取、模糊、合成。输入是场景纹理和帧信息，输出是最终屏幕画面。</p>' +
        '<p><strong>WebGPU 端运行时：</strong><code>GpuPostRuntime</code> 沿用同一个 <code>PostPipeline</code> 契约：构造时建立 <code>rgba16float</code> 场景目标与 <code>GpuPostContext</code>，每帧把当前帧的 <code>GPUCommandEncoder</code> 和 <code>PostFrameInfo</code> 交给管线；失败时回退到 <code>copySceneToCanvas()</code> 直接画到画布。WebGPU 的 <code>readPixel()</code> 通过 <code>copyTextureToBuffer</code> + <code>mapAsync</code> 异步解析，返回值永远是“最近一次已解析的像素”。</p>' +
        '</div>' +
        T.code(POST_PIPELINE_SRC, { file: 'packages/gfx/src/renderer/post-types.ts', lines: '103-131 (trimmed)', title: 'PostContext / PostPipeline / PostOption' }) +
        T.code(POST_FRAME_SRC, { file: 'packages/gfx/src/renderer/post-types.ts', lines: '82-101 (trimmed)', title: 'PostFrameInfo' }) +
        T.code(GPU_POST_SRC, { file: 'packages/gfx/src/renderer/gpu/post.ts', lines: '1314-1350, 1135-1175 (trimmed)', title: 'GpuPostRuntime：WebGPU 后处理管线' }) +

        '<div class="prose">' +
        '<h4>3. 阴影：主着色器里的 3×3 PCF</h4>' +
        '<p><strong>通用概念：</strong>阴影贴图先从光源视角渲染深度图（light-space depth），主 Pass 把世界坐标变换到光源裁剪空间，比较当前深度与深度图，并用 PCF 在邻域采样来软化边缘；<code>bias</code> 用来避免自阴影（shadow acne）。<strong>gfx 的实现：</strong>GL 的 <code>ShadowRenderer</code> 把平行光深度画进 2048² 深度纹理（<code>setShadowMapSize()</code> 可调 256..4096；默认每两帧更新一次，<code>setShadowUpdateEveryFrame(true)</code> 强制每帧），主着色器用 <code>u_shadowMatrix</code> 做 3×3 PCF，<code>texel</code> 控制采样间距（8/2048，材质侧按 <code>u_shadowMapSize</code> 缩放）；材质侧可用 <code>SCENE_SHADOW_GLSL</code>。WebGPU 的 <code>GpuShadowMap</code>（<code>renderer/gpu/shadow.ts</code>）把深度写进 <code>r32float</code> 颜色目标，在光源顶点阶段翻转 clip Y 并把 z 重映射到 [0,1]，使主着色器沿用同一套 <code>ndc * 0.5 + 0.5</code> 查找；PCF 用 <code>textureLoad</code> 整数读取（<code>r32float</code> 不可过滤），间隔同样与 GLSL 的 8/2048 对齐。下面给出三个后端的等价写法（GLSL 版本是片元着色器，假设顶点阶段传入 <code>v_worldPos</code>；为便于单独编译，补上了最小的 <code>main</code>，WGSL 版本补上了最小的顶点入口）。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是世界坐标 <code>v_worldPos</code>、光源的视图投影矩阵 <code>u_shadowMatrix</code> 和深度图 <code>u_shadowMap</code>。步骤是：① 把世界坐标乘 <code>u_shadowMatrix</code> 得到光源裁剪空间坐标；② 除以 w 并映射到 [0,1] 得到深度图 UV 和当前深度；③ 在 UV 周围取 3×3 个样本，把每个样本的深度与当前深度减 bias 比较，小于当前深度说明被遮挡；④ 9 个结果取平均得到 0..1 的阴影因子。输出是阴影因子（1 为全亮，0 为全阴影）。WGSL 标签页选择“在采样处处理差异”的写法：假设阴影 Pass 按 WebGPU 原生 clip 空间写深度且不翻转 Y，于是 <code>cur = ndc.z</code>、<code>uv.y = 0.5 - ndc.y * 0.5</code>；gfx 的 <code>GpuShadowMap</code> 则把 Y 翻转和 z 重映射放到阴影 Pass，所以它的主着色器可以直接用与 GLSL 相同的公式。两种约定都自洽，关键是写入与读取保持一致。</p>' +
        '</div>' +
        T.shaderTabs({
          title: '阴影采样 · 3×3 PCF',
          file: 'packages/gfx/src/renderer/gl/shader.ts · renderer/gpu/shaders.ts',
          webgpu: SHADOW_WGSL,
          webgl2: SHADOW_GLSL300,
          webgl1: SHADOW_GLSL100,
          note: '<strong>实时演示：</strong>本章的 Bloom 演示不涉及阴影；GLSL 版本对应 gfx 默认着色器里的阴影采样片段，WGSL 版本是独立等价写法（假设阴影 Pass 按 WebGPU 原生 clip 空间写深度、不翻转 Y，在采样处翻转 v 并直接用 <code>ndc.z</code>）。gfx 的 WebGPU 后端则在 <code>GpuShadowMap</code> 顶点阶段翻转 Y 并重映射 z，让主 WGSL 着色器沿用与 GLSL 相同的 <code>ndc * 0.5 + 0.5</code>。材质侧可直接用 <code>materials/scene.ts</code> 的 <code>SCENE_SHADOW_GLSL</code> / <code>SCENE_SHADOW_WGSL_MEMBERS</code>（同样的 3×3 PCF）。<br>' +
            '<strong>WebGL1 回退：</strong>WebGL1 需要 <code>WEBGL_depth_texture</code> 扩展才能把深度纹理作为 <code>sampler2D</code> 采样；gfx 的 <code>ShadowRenderer</code> 会在 WebGL1 上检查该扩展，不支持时抛出错误。<br>' +
            '<strong>NDC z 与纹理原点：</strong>WebGL/OpenGL 的 NDC z 是 [-1,1]，纹理原点在左下，所以 GLSL 版本用 <code>ndc * 0.5 + 0.5</code>；本标签页的 WGSL 版本假设阴影图是在 WebGPU clip 空间（z [0,1]）写入且未翻转 Y，所以用 <code>ndc.z</code> 并把 y 映射为 <code>0.5 - ndc.y * 0.5</code>。gfx 当前实现把翻转放进阴影 Pass（见下方 <code>GpuShadowMap</code> 摘录），因此它的主 WGSL 着色器与 GLSL 使用同一公式。<br>' +
            '<strong>WebGPU 差异：</strong>阴影贴图是 <code>r32float</code> 颜色目标（不可过滤），不能用 <code>textureSample</code>/<code>textureSampleLevel</code>，必须用 <code>textureLoad</code> 做整数坐标读取；GLSL 的 <code>8/2048</code> 对应 ±8 纹素，gfx 的 WGSL 用同样的 8 纹素间距（<code>(dims * 8) / 2048</code>）；WebGL 用独立 uniform，WebGPU 把 <code>shadowMatrix</code> / <code>useShadow</code> 打包进 <code>Frame</code> uniform buffer。',
        }) +

        '<div class="prose">' +
        '<h4>4. 阴影：WebGPU 的 GpuShadowMap</h4>' +
        '<p><strong>看懂这段代码：</strong>WebGPU 的阴影图不是深度纹理，而是一张 <code>r32float</code> 颜色目标（这样主着色器可以用普通 <code>texture_2d&lt;f32&gt;</code> 绑定，再用 <code>textureLoad</code> 做整数采样）。光源顶点着色器先算 GL 约定的光源裁剪坐标 <code>p</code>，然后翻转 <code>p.y</code> 并把 <code>p.z * 0.5 + p.w * 0.5</code> 写入 WebGPU clip 空间 [0,w]，于是光栅化后的 <code>@builtin(position).z</code> 正好等于主 Pass 里 <code>ndc.z * 0.5 + 0.5</code> 得到的深度；片元着色器把 <code>position.z</code> 写进红色通道。静态投影体（<code>staticContent</code>）会把世界坐标缓冲常驻 GPU。</p>' +
        '</div>' +
        T.code(GPU_SHADOW_SRC, { file: 'packages/gfx/src/renderer/gpu/shadow.ts', lines: '26-53 (trimmed)', title: 'GpuShadowMap：翻转 Y 与 z 重映射' }) +

        '<div class="prose">' +
        '<h4>5. 实例化：每实例属性缓冲</h4>' +
        '<p><strong>通用概念：</strong>实例化的关键是 <code>vertexAttribDivisor(loc, 1)</code>：它告诉 GPU 这个属性不是每个顶点前进一次，而是每个实例前进一次。基础几何的 <code>a_position</code> 保持 divisor 0，于是同一个三角形/立方体被画 N 次，每次读取不同的平移、旋转、缩放和颜色。<strong>gfx 的实现：</strong><code>InstancedRenderer</code> 为平移、旋转、缩放、颜色各建一个实例缓冲区，并在 WebGL2 后端启用；<code>setBaseGeometry()</code> 保存 <code>baseVertexCount</code>，最终 <code>drawArraysInstanced(..., this.baseVertexCount, count)</code> 中的顶点数来自它。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是 N 个实例的平移/旋转/缩放/颜色数组。步骤是：① 把平移数组上传到缓冲，用 <code>vertexAttribPointer</code> 描述格式，再用 <code>vertexAttribDivisor(loc, 1)</code> 标记“每实例读一次”；② 旋转、缩放、颜色重复同样的操作；③ 最后调用 <code>drawArraysInstanced</code>，一次画 N 个实例。输出是 1 次 draw call 画出 N 个物体。</p>' +
        '</div>' +
        T.code(INSTANCED_SRC, { file: 'packages/gfx/src/renderer/gl/instanced.ts', lines: '130-154 (trimmed)', title: 'InstancedRenderer.flush()' }) +

        '<div class="prose">' +
        '<h4>6. WebGPU：Frame 统一缓冲布局</h4>' +
        '<p><strong>通用概念：</strong>WebGPU 没有全局 uniform，所有 uniform 必须打包进 uniform buffer，并按 WGSL 的地址空间对齐规则布局（例如 vec3 对齐到 16 字节）。<strong>gfx 的实现：</strong>把整帧共享的数据放进一个 304 字节的 <code>Frame</code> 块，JS 侧用 <code>FRAME_LAYOUT</code> 记录每个字段的字节偏移，WGSL 侧用同名 <code>struct Uniforms</code> 声明。两边必须严格对齐——这也是 <code>webgpu-shaders.test.ts</code> 要断言偏移的原因。</p>' +
        '<p><strong>看懂这段代码：</strong><code>FRAME_LAYOUT</code> 是 JS 侧的“内存地图”：每个字段占多少字节、从第几个字节开始（例如 <code>view</code> 在 0，<code>projection</code> 在 64，<code>shadowMatrix</code> 在 176）。<code>ENGINE_UNIFORMS_WGSL</code> 是 WGSL 侧的同一张地图，用 <code>struct Uniforms</code> 按相同顺序声明字段。CPU 每帧按偏移把数据写进 304 字节的 buffer，GPU 按 struct 读出来；两边偏移必须一致，否则 GPU 会读到错位的数据。</p>' +
        '</div>' +
        T.code(FRAME_LAYOUT_SRC, { file: 'packages/gfx/src/renderer/gpu/shaders.ts', lines: '45-73 (trimmed)', title: 'FRAME_LAYOUT' }) +
        T.code(WGSL_UNIFORMS_SRC, { file: 'packages/gfx/src/renderer/gpu/shaders.ts', lines: '143-181 (trimmed)', title: 'ENGINE_UNIFORMS_WGSL' }) +

        '<div class="prose">' +
        '<h3>如何选择：六条通道的决策表</h3>' +
        '<p>下面是从 gfx 使用者角度出发的选择指南；通用图形技术本身并不依赖 gfx。遇到新需求时，按下面的顺序问自己：</p>' +
        '</div>' +
        '<div class="grid-2">' +
        CHOOSE.map(function (c) {
          return (
            '<div class="card">' +
            '<div class="card-tag">' + c.tag + '</div>' +
            '<h4>' + c.title + '</h4>' +
            '<p>' + c.body + '</p>' +
            '</div>'
          );
        }).join('') +
        '</div>' +

        '<div class="callout tip"><div class="callout-title">读源码的顺序</div>' +
        '<p>遇到约定差异时，先查规范（WebGL/WebGL2、GLSL ES、WebGPU/WGSL、OpenGL 约定），再看 gfx 的实现。建议按这个顺序读源码：<code>renderer/base.ts</code>（接口、批处理、暂存）→ <code>renderer/gl/index.ts</code>（真正的 GL 调用）→ <code>renderer/gl/shader.ts</code>（默认着色器）→ 再按需读 <code>post-types.ts</code>、<code>gl/post.ts</code>、<code>gpu/post.ts</code>、<code>gl/shadow.ts</code>、<code>gpu/shadow.ts</code> / <code>instanced.ts</code> / <code>gpu/</code>。先看接口，再看实现，不容易迷路。</p></div>' +

        '<div class="prose">' +
        '<h3>术语表</h3>' +
        '<p>本章出现的缩写和术语，用大白话再总结一遍：</p>' +
        '</div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">PBR / IBL</div><h4>基于物理的渲染 / 基于图像的光照</h4><p><strong>PBR</strong> 用金属度、粗糙度等参数和物理公式描述材质；<strong>IBL</strong> 用环境贴图提供环境光，金属材质没有 IBL 时暗部会偏黑。</p></div>' +
        '<div class="card"><div class="card-tag">GGX / Smith / Schlick</div><h4>Cook-Torrance 的三个因子</h4><p><strong>Cook-Torrance</strong> 是 PBR 常用的微表面光照模型；<strong>GGX</strong> 描述微表面法线分布（高光形状）；<strong>Smith</strong> 描述几何遮挡；<strong>Schlick</strong> 近似菲涅尔反射（视角越斜反射越强）。</p></div>' +
        '<div class="card"><div class="card-tag">HDR / RGBA16F / RGBA8</div><h4>高动态范围与纹理格式</h4><p><strong>HDR</strong> 允许颜色值大于 1；<strong>RGBA16F</strong> 是每通道 16 位浮点纹理，能存 HDR；<strong>RGBA8</strong> 是每通道 8 位整数纹理，兼容性最好但会截断亮度。</p></div>' +
        '<div class="card"><div class="card-tag">FBO / bloom / bright-pass</div><h4>离屏渲染与泛光</h4><p><strong>FBO</strong> 是离屏渲染目标；<strong>bloom</strong> 让亮部溢出光晕；<strong>bright-pass</strong> 是提取超过阈值亮部的步骤；<strong>separable blur</strong> 把二维模糊拆成水平+垂直两次一维模糊。</p></div>' +
        '<div class="card"><div class="card-tag">shadow map / PCF / bias</div><h4>阴影贴图与软阴影</h4><p><strong>shadow map</strong> 是从光源视角渲染的深度图；<strong>PCF</strong> 在邻域多次采样求平均来软化阴影边缘；<strong>bias</strong> 是深度比较的小偏移，用来避免自阴影（shadow acne）。</p></div>' +
        '<div class="card"><div class="card-tag">instancing / divisor</div><h4>实例化与属性步进</h4><p><strong>instancing</strong> 用一次 draw call 画 N 个相同几何体；<strong>divisor</strong> 设为 1 表示该属性每实例前进一次，设为 0 表示每顶点前进一次。</p></div>' +
        '<div class="card"><div class="card-tag">UBO / bind group / WGSL</div><h4>WebGPU 的资源绑定</h4><p><strong>UBO</strong> 把多个 uniform 打包进一块缓冲；<strong>bind group</strong> 把 uniform buffer、纹理、采样器打包绑定给着色器；<strong>WGSL</strong> 是 WebGPU 的着色器语言。</p></div>' +
        '<div class="card"><div class="card-tag">sealed mesh / flush / opt-in</div><h4>密封快车道与显式开启</h4><p><strong>sealed mesh</strong> 是 <code>beginMesh</code>/<code>endMesh</code> 封存的一段动态顶点；<strong>flush</strong> 是把攒好的批次提交给 GPU；<strong>opt-in</strong> 表示默认关闭、需要显式调用 API 才启用。</p></div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>标准优先：NDC z（WebGL/OpenGL [-1,1] / WebGPU [0,1]）、纹理原点（WebGL 左下 / WebGPU 左上）、sRGB 分段曲线、标准混合方程都是规范约定；gfx 的具体选择（中心原点 y 向上、1/1.15 gamma lift、WebGL1 冻结等）是实现细节。</li>' +
        '<li>主线之外有六条 gfx 第二通道：材质、后处理、阴影、实例化、密封快车道、WebGPU；它们都是显式开启的。</li>' +
        '<li>材质 = 自定义着色器 + 渲染器自动填充的 16 个内置 uniform（+ 4 个阴影 uniform）；gfx 入口是 <code>createMaterial</code> / <code>drawMaterial</code> / <code>releaseMaterial</code>，组件层是 <code>&lt;material&gt;</code>。</li>' +
        '<li>后处理 = 场景先画到离屏 HDR 目标，再用全屏 pass 合成；后端无关契约在 <code>renderer/post-types.ts</code>，GL（要求 WebGL2）与 WebGPU（<code>renderer/gpu/post.ts</code>）都实现同一套 <code>PostContext</code>/<code>PostPipeline</code>；<code>PostFrameInfo</code> 提供本帧 <code>shadowMap</code>/<code>shadowMatrix</code>；<code>readPixel()</code> 在 WebGPU 上异步、落后一帧。</li>' +
        '<li>阴影 = 光源视角深度图 + PCF；gfx 默认每两帧更新一次阴影图，<code>setShadowMapSize()</code> 可调 256..4096，材质可用 <code>castShadow</code> + <code>SCENE_SHADOW_GLSL</code> 接入；WebGPU 的 <code>GpuShadowMap</code> 用 <code>r32float</code> 颜色目标并在阴影 Pass 里翻转 Y / 重映射 z；实例化 = 每实例属性缓冲 + <code>baseVertexCount</code> 顶点数 + <code>drawArraysInstanced</code> / <code>drawElementsInstanced</code>。</li>' +
        '<li>密封快车道 = gfx 的 <code>beginMesh</code> / <code>endMesh</code> 直接写暂存区；WebGPU 后端复用 <code>Renderer</code> 基类，WGSL + 单一 Frame UBO。</li>' +
        '<li>Bloom 的本质：亮部提取 → 可分离模糊 → 合成；阈值决定“多亮才发光”，强度决定“叠加多少”。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      var canvas = root.querySelector('#ch11-bloom-canvas');
      var controlsEl = root.querySelector('#ch11-bloom-controls');
      var readoutEl = root.querySelector('#ch11-bloom-readout');
      var statusEl = root.querySelector('#ch11-bloom-status');

      var state = {
        bloom: true,
        threshold: 0.45,
        intensity: 1.2,
        spread: 1.5,
      };

      var targets = { scene: null, bloomA: null, bloomB: null };
      var lastW = 0;
      var lastH = 0;
      var fboReady = false;
      var programsReady = false;
      var shaderError = null;

      function setStatus(text, isError) {
        if (!statusEl) return;
        statusEl.textContent = text;
        statusEl.style.color = isError ? '#ff6b6b' : '';
      }

      function updateReadout() {
        if (!readoutEl) return;
        var s = targets.scene;
        var a = targets.bloomA;
        var sizeText = s ? (s.w + '×' + s.h) : '—';
        var halfText = a ? (a.w + '×' + a.h) : '—';
        readoutEl.innerHTML =
          '<span class="kv"><span class="k">场景目标</span><span class="v">' + sizeText + ' · RGBA8</span></span>' +
          '<span class="kv"><span class="k">泛光目标</span><span class="v">' + halfText + ' · 1/2 分辨率</span></span>' +
          '<span class="kv"><span class="k">Pass 数</span><span class="v good">5</span></span>' +
          '<span class="kv"><span class="k">Bloom</span><span class="v ' + (state.bloom ? 'good' : 'warn') + '">' + (state.bloom ? '开启' : '关闭') + '</span></span>' +
          '<span class="kv"><span class="k">阈值</span><span class="v">' + T.fmt(state.threshold, 2) + '</span></span>' +
          '<span class="kv"><span class="k">强度</span><span class="v">' + T.fmt(state.intensity, 2) + '</span></span>' +
          '<span class="kv"><span class="k">模糊半径</span><span class="v">' + T.fmt(state.spread, 2) + '×</span></span>';
      }

      function createTarget(gl, w, h) {
        var tex = gl.createTexture();
        var fbo = gl.createFramebuffer();
        if (!tex || !fbo) return null;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        var status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        if (status !== gl.FRAMEBUFFER_COMPLETE) {
          gl.deleteFramebuffer(fbo);
          gl.deleteTexture(tex);
          return null;
        }
        return { fbo: fbo, tex: tex, w: w, h: h };
      }

      function disposeTarget(gl, t) {
        if (!t) return;
        gl.deleteFramebuffer(t.fbo);
        gl.deleteTexture(t.tex);
      }

      function resizeTargets(gl, d) {
        var fullW = Math.max(1, d.canvas.width);
        var fullH = Math.max(1, d.canvas.height);
        if (fullW === lastW && fullH === lastH && targets.scene) return;
        lastW = fullW;
        lastH = fullH;

        disposeTarget(gl, targets.scene);
        disposeTarget(gl, targets.bloomA);
        disposeTarget(gl, targets.bloomB);
        targets.scene = null;
        targets.bloomA = null;
        targets.bloomB = null;

        var halfW = Math.max(1, Math.floor(fullW / 2));
        var halfH = Math.max(1, Math.floor(fullH / 2));
        targets.scene = createTarget(gl, fullW, fullH);
        targets.bloomA = createTarget(gl, halfW, halfH);
        targets.bloomB = createTarget(gl, halfW, halfH);

        if (!targets.scene || !targets.bloomA || !targets.bloomB) {
          fboReady = false;
          setStatus('当前设备不支持所需的 RGBA8 帧缓冲', true);
        } else {
          fboReady = true;
          if (!shaderError) setStatus('运行中 · 5 个 Pass', false);
        }
        updateReadout();
      }

      var demo = T.gl.create(canvas, {
        vertex: FS_VS,
        fragment: SCENE_FS,
        clear: [0.02, 0.03, 0.06, 1],
        autoClear: false,
        onResize: function (gl, d) {
          resizeTargets(gl, d);
        },
        onError: function (msg) {
          if (msg) {
            shaderError = msg;
            setStatus('着色器错误：' + msg, true);
          } else if (!shaderError) {
            setStatus('运行中 · 5 个 Pass', false);
          }
        },
        onFrame: function (gl, d, time) {
          if (!fboReady || !programsReady) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, d.canvas.width, d.canvas.height);
            gl.clearColor(0.02, 0.03, 0.06, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            return;
          }

          gl.disable(gl.DEPTH_TEST);
          gl.disable(gl.BLEND);
          gl.disable(gl.CULL_FACE);

          // 1. Scene pass -> full-resolution scene target.
          gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fbo);
          gl.viewport(0, 0, targets.scene.w, targets.scene.h);
          gl.clearColor(0.02, 0.03, 0.06, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.useProgram(sceneProg);
          gl.uniform1f(sceneU.u_time, time);
          gl.uniform2f(sceneU.u_res, targets.scene.w, targets.scene.h);
          drawQuad(gl, sceneA);

          // 2. Bright extract -> half-resolution bloomA.
          gl.bindFramebuffer(gl.FRAMEBUFFER, targets.bloomA.fbo);
          gl.viewport(0, 0, targets.bloomA.w, targets.bloomA.h);
          gl.useProgram(brightProg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, targets.scene.tex);
          gl.uniform1i(brightU.u_scene, 0);
          gl.uniform1f(brightU.u_threshold, state.threshold);
          drawQuad(gl, brightA);

          // 3. Horizontal blur: bloomA -> bloomB.
          gl.bindFramebuffer(gl.FRAMEBUFFER, targets.bloomB.fbo);
          gl.viewport(0, 0, targets.bloomB.w, targets.bloomB.h);
          gl.useProgram(blurProg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, targets.bloomA.tex);
          gl.uniform1i(blurU.u_tex, 0);
          gl.uniform2f(blurU.u_dir, state.spread / targets.bloomA.w, 0);
          drawQuad(gl, blurA);

          // 4. Vertical blur: bloomB -> bloomA.
          gl.bindFramebuffer(gl.FRAMEBUFFER, targets.bloomA.fbo);
          gl.viewport(0, 0, targets.bloomA.w, targets.bloomA.h);
          gl.useProgram(blurProg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, targets.bloomB.tex);
          gl.uniform1i(blurU.u_tex, 0);
          gl.uniform2f(blurU.u_dir, 0, state.spread / targets.bloomB.h);
          drawQuad(gl, blurA);

          // 5. Composite scene + bloom -> canvas.
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, d.canvas.width, d.canvas.height);
          gl.useProgram(compProg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, targets.scene.tex);
          gl.uniform1i(compU.u_scene, 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, targets.bloomA.tex);
          gl.uniform1i(compU.u_bloom, 1);
          gl.uniform1f(compU.u_intensity, state.intensity);
          gl.uniform1f(compU.u_bloomOn, state.bloom ? 1 : 0);
          drawQuad(gl, compA);
          gl.activeTexture(gl.TEXTURE0);

          if (d.frame % 20 === 0) updateReadout();
        },
      });

      if (!demo) {
        setStatus('WebGL 不可用', true);
        return;
      }

      var gl = demo.gl;
      var sceneProg = demo.program;
      if (!sceneProg) {
        setStatus('场景着色器编译失败', true);
        return;
      }

      function compile(vertexSource, fragmentSource) {
        var res = T.gl.compile(gl, vertexSource, fragmentSource);
        if (res.error) return { program: null, error: res.error };
        return { program: res.program, error: null };
      }

      function locs(program, names) {
        var out = {};
        for (var i = 0; i < names.length; i++) {
          out[names[i]] = gl.getUniformLocation(program, names[i]);
        }
        return out;
      }

      function attribs(program) {
        return {
          pos: gl.getAttribLocation(program, 'a_pos'),
          uv: gl.getAttribLocation(program, 'a_uv'),
        };
      }

      var brightRes = compile(FS_VS, BRIGHT_FS);
      var blurRes = compile(FS_VS, BLUR_FS);
      var compRes = compile(FS_VS, COMPOSITE_FS);
      if (brightRes.error || blurRes.error || compRes.error) {
        shaderError = brightRes.error || blurRes.error || compRes.error;
        setStatus('着色器编译失败：' + shaderError, true);
        return;
      }

      var brightProg = brightRes.program;
      var blurProg = blurRes.program;
      var compProg = compRes.program;

      var sceneU = locs(sceneProg, ['u_time', 'u_res']);
      var brightU = locs(brightProg, ['u_scene', 'u_threshold']);
      var blurU = locs(blurProg, ['u_tex', 'u_dir']);
      var compU = locs(compProg, ['u_scene', 'u_bloom', 'u_intensity', 'u_bloomOn']);

      var sceneA = attribs(sceneProg);
      var brightA = attribs(brightProg);
      var blurA = attribs(blurProg);
      var compA = attribs(compProg);

      var quadBuf = T.glBuffer(gl, new Float32Array([
        -1, -1, 0, 0,
        3, -1, 2, 0,
        -1, 3, 0, 2,
      ]), gl.ARRAY_BUFFER, gl.STATIC_DRAW);

      function drawQuad(g, a) {
        for (var i = 0; i < 8; i++) g.disableVertexAttribArray(i);
        g.bindBuffer(g.ARRAY_BUFFER, quadBuf);
        if (a.pos >= 0) {
          g.enableVertexAttribArray(a.pos);
          g.vertexAttribPointer(a.pos, 2, g.FLOAT, false, 16, 0);
        }
        if (a.uv >= 0) {
          g.enableVertexAttribArray(a.uv);
          g.vertexAttribPointer(a.uv, 2, g.FLOAT, false, 16, 8);
        }
        g.drawArrays(g.TRIANGLES, 0, 3);
      }

      programsReady = true;
      if (fboReady) setStatus('运行中 · 5 个 Pass', false);
      updateReadout();

      T.controls(controlsEl, [
        {
          type: 'toggle', name: 'bloom', label: '开启 Bloom', value: state.bloom,
          onInput: function (v) { state.bloom = v; updateReadout(); },
        },
        {
          type: 'slider', name: 'threshold', label: '亮度阈值', min: 0, max: 1, step: 0.01, value: state.threshold,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { state.threshold = v; updateReadout(); },
        },
        {
          type: 'slider', name: 'intensity', label: '泛光强度', min: 0, max: 3, step: 0.05, value: state.intensity,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { state.intensity = v; updateReadout(); },
        },
        {
          type: 'slider', name: 'spread', label: '模糊半径', min: 0.5, max: 3, step: 0.1, value: state.spread,
          format: function (v) { return T.fmt(v, 1) + '×'; },
          onInput: function (v) { state.spread = v; updateReadout(); },
        },
      ]);

      // ---------------------------------------------------------------------
      // Material comparison (Canvas2D)
      // ---------------------------------------------------------------------
      var matCanvas = root.querySelector('#ch11-mat-canvas');
      var matControlsEl = root.querySelector('#ch11-mat-controls');
      var matReadoutEl = root.querySelector('#ch11-mat-readout');
      if (matCanvas && matControlsEl) {
        var matState = { metallic: 0.0, roughness: 0.35, lightAngle: 35 };
        var matOff = document.createElement('canvas');
        matOff.width = 400;
        matOff.height = 200;
        var matOffCtx = matOff.getContext('2d');
        var matImg = matOffCtx.createImageData(400, 200);

        var acesFilm = function (x) {
          x = Math.max(0, x);
          return Math.min(1, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
        };

        var renderMaterialPair = function (metallic, roughness, lightAngle) {
          var W = 200, H = 200;
          var data = matImg.data;
          var ang = lightAngle * Math.PI / 180;
          var lx = Math.cos(ang) * 0.6, ly = Math.sin(ang) * 0.6, lz = 0.8;
          var ll = Math.sqrt(lx * lx + ly * ly + lz * lz);
          lx /= ll; ly /= ll; lz /= ll;
          var hx = lx, hy = ly, hz = lz + 1;
          var hl = Math.sqrt(hx * hx + hy * hy + hz * hz);
          hx /= hl; hy /= hl; hz /= hl;
          var baseR = 0.95, baseG = 0.64, baseB = 0.54;
          var rough = Math.max(0.05, roughness);
          var a = rough * rough;
          var a2 = a * a;
          var k = (rough + 1) * (rough + 1) / 8;
          var f0r = 0.04 + (baseR - 0.04) * metallic;
          var f0g = 0.04 + (baseG - 0.04) * metallic;
          var f0b = 0.04 + (baseB - 0.04) * metallic;
          var diffR = baseR;
          var diffG = baseG;
          var diffB = baseB;
          for (var py = 0; py < H; py++) {
            var y = 1 - (py + 0.5) / H * 2;
            for (var px = 0; px < W; px++) {
              var x = (px + 0.5) / W * 2 - 1;
              var r2 = x * x + y * y;
              var idxL = (py * 400 + px) * 4;
              var idxR = (py * 400 + px + 200) * 4;
              if (r2 > 1) {
                data[idxL + 3] = 0;
                data[idxR + 3] = 0;
                continue;
              }
              var z = Math.sqrt(1 - r2);
              var ndl = x * lx + y * ly + z * lz;
              if (ndl < 0) ndl = 0;
              var ndv = z < 0.001 ? 0.001 : z;
              var ndh = x * hx + y * hy + z * hz;
              if (ndh < 0) ndh = 0;
              var vdh = hz;
              // Built-in: Lambert diffuse + Blinn-Phong specular.
              var spec = Math.pow(ndh, 32) * 0.6;
              var br = baseR * (0.18 + ndl * 0.9) + spec;
              var bg = baseG * (0.18 + ndl * 0.9) + spec;
              var bb = baseB * (0.18 + ndl * 0.9) + spec;
              br = Math.pow(Math.min(1, br), 1 / 2.2);
              bg = Math.pow(Math.min(1, bg), 1 / 2.2);
              bb = Math.pow(Math.min(1, bb), 1 / 2.2);
              data[idxL] = br * 255;
              data[idxL + 1] = bg * 255;
              data[idxL + 2] = bb * 255;
              data[idxL + 3] = 255;
              // PBR: Cook-Torrance GGX / Smith / Schlick.
              var denom = ndh * ndh * (a2 - 1) + 1;
              var D = a2 / (Math.PI * denom * denom);
              var g1l = ndl / (ndl * (1 - k) + k);
              var g1v = ndv / (ndv * (1 - k) + k);
              var G = g1l * g1v;
              var f = Math.pow(1 - vdh, 5);
              var fr = f0r + (1 - f0r) * f;
              var fg = f0g + (1 - f0g) * f;
              var fb = f0b + (1 - f0b) * f;
              var specScale = D * G / (4 * ndv * ndl + 0.0001);
              var kd = 1 - metallic;
              var lr = (diffR / Math.PI * (1 - fr) * kd + fr * specScale) * ndl * 3.0;
              var lg = (diffG / Math.PI * (1 - fg) * kd + fg * specScale) * ndl * 3.0;
              var lb = (diffB / Math.PI * (1 - fb) * kd + fb * specScale) * ndl * 3.0;
              lr += baseR * 0.04;
              lg += baseG * 0.04;
              lb += baseB * 0.04;
              lr = Math.pow(acesFilm(lr), 1 / 2.2);
              lg = Math.pow(acesFilm(lg), 1 / 2.2);
              lb = Math.pow(acesFilm(lb), 1 / 2.2);
              data[idxR] = lr * 255;
              data[idxR + 1] = lg * 255;
              data[idxR + 2] = lb * 255;
              data[idxR + 3] = 255;
            }
          }
          matOffCtx.putImageData(matImg, 0, 0);
        };

        var drawMaterial = function (ctx, w, h) {
          var grad = ctx.createLinearGradient(0, 0, 0, h);
          grad.addColorStop(0, '#0a1020');
          grad.addColorStop(1, '#060a14');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = 'rgba(76,201,240,0.06)';
          ctx.lineWidth = 1;
          for (var gx = 0; gx < w; gx += 32) {
            ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
          }
          for (var gy = 0; gy < h; gy += 32) {
            ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
          }
          renderMaterialPair(matState.metallic, matState.roughness, matState.lightAngle);
          var size = Math.min(w * 0.42, h * 0.72);
          var top = (h - size) / 2 + 10;
          var left = w / 2 - size;
          var lc = w / 2 - size / 2;
          var rc = w / 2 + size / 2;
          var glowL = ctx.createRadialGradient(lc, top + size / 2, size * 0.1, lc, top + size / 2, size * 0.7);
          glowL.addColorStop(0, 'rgba(76,201,240,0.12)');
          glowL.addColorStop(1, 'rgba(76,201,240,0)');
          ctx.fillStyle = glowL;
          ctx.fillRect(0, 0, w, h);
          var glowR = ctx.createRadialGradient(rc, top + size / 2, size * 0.1, rc, top + size / 2, size * 0.7);
          glowR.addColorStop(0, 'rgba(255,183,3,0.10)');
          glowR.addColorStop(1, 'rgba(255,183,3,0)');
          ctx.fillStyle = glowR;
          ctx.fillRect(0, 0, w, h);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(matOff, left, top, size * 2, size);
          ctx.textAlign = 'center';
          ctx.font = '600 12px ui-monospace, Menlo, monospace';
          ctx.fillStyle = '#4cc9f0';
          ctx.fillText('内置着色器', lc, top - 8);
          ctx.fillStyle = '#ffb703';
          ctx.fillText('PBR 材质', rc, top - 8);
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.fillStyle = '#93a4c3';
          ctx.fillText('Lambert + Blinn-Phong', lc, top + size + 16);
          ctx.fillText('Cook-Torrance GGX', rc, top + size + 16);
          ctx.strokeStyle = 'rgba(147,164,195,0.18)';
          ctx.beginPath();
          ctx.moveTo(w / 2, top);
          ctx.lineTo(w / 2, top + size);
          ctx.stroke();
        };

        var updateMatReadout = function () {
          if (!matReadoutEl) return;
          matReadoutEl.innerHTML =
            '<span class="kv"><span class="k">内置</span><span class="v">Lambert 漫反射 + Blinn-Phong 高光</span></span>' +
            '<span class="kv"><span class="k">PBR</span><span class="v good">GGX NDF · Smith G · Schlick F</span></span>' +
            '<span class="kv"><span class="k">metallic</span><span class="v">' + T.fmt(matState.metallic, 2) + '</span></span>' +
            '<span class="kv"><span class="k">roughness</span><span class="v">' + T.fmt(matState.roughness, 2) + '</span></span>' +
            '<span class="kv"><span class="k">光源角度</span><span class="v">' + T.fmt(matState.lightAngle, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">F0</span><span class="v">mix(0.04, baseColor, metallic)</span></span>';
        };

        var matView = T.canvas2d(matCanvas, drawMaterial, { animate: false });
        T.controls(matControlsEl, [
          {
            type: 'slider', name: 'metallic', label: '金属度 metallic', min: 0, max: 1, step: 0.01, value: matState.metallic,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { matState.metallic = v; matView.redraw(); updateMatReadout(); },
          },
          {
            type: 'slider', name: 'roughness', label: '粗糙度 roughness', min: 0.05, max: 1, step: 0.01, value: matState.roughness,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { matState.roughness = v; matView.redraw(); updateMatReadout(); },
          },
          {
            type: 'slider', name: 'light', label: '光源角度', min: -60, max: 60, step: 1, value: matState.lightAngle,
            format: function (v) { return v + '°'; },
            onInput: function (v) { matState.lightAngle = v; matView.redraw(); updateMatReadout(); },
          },
        ]);
        updateMatReadout();
      }

      // ---------------------------------------------------------------------
      // Post-processing pass inspector (Canvas2D)
      // ---------------------------------------------------------------------
      var postCanvas = root.querySelector('#ch11-post-canvas');
      var postControlsEl = root.querySelector('#ch11-post-controls');
      var postReadoutEl = root.querySelector('#ch11-post-readout');
      if (postCanvas && postControlsEl) {
        var postState = { threshold: 0.45, intensity: 1.2, radius: 4 };
        var PW = 96, PH = 64;
        var postScene = new Float32Array(PW * PH * 3);
        var postBright = new Float32Array(PW * PH * 3);
        var postBlurA = new Float32Array(PW * PH * 3);
        var postBlurB = new Float32Array(PW * PH * 3);
        var postComp = new Float32Array(PW * PH * 3);
        var postOff = document.createElement('canvas');
        postOff.width = PW;
        postOff.height = PH;
        var postOffCtx = postOff.getContext('2d');
        var postImg = postOffCtx.createImageData(PW, PH);

        var shapeFill = function (d, edge) {
          var t = 1 - d / edge;
          return t < 0 ? 0 : (t > 1 ? 1 : t);
        };

        var buildPostScene = function () {
          for (var y = 0; y < PH; y++) {
            var v = (y + 0.5) / PH;
            for (var x = 0; x < PW; x++) {
              var u = (x + 0.5) / PW;
              var r = 0.02, g = 0.03, b = 0.06;
              var dx = u - 0.28, dy = v - 0.45;
              var d = Math.sqrt(dx * dx + dy * dy) - 0.12;
              var fill = shapeFill(d, 0.015);
              var glow = Math.exp(-(Math.max(d, 0) * Math.max(d, 0)) / (2 * 0.08 * 0.08)) * 0.35;
              r += 0.30 * (fill + glow); g += 0.79 * (fill + glow); b += 0.94 * (fill + glow);
              var bx = Math.abs(u - 0.62) - 0.10;
              var by = Math.abs(v - 0.55) - 0.07;
              var bd = Math.max(bx, by);
              var bfill = shapeFill(bd, 0.015);
              var bglow = Math.exp(-(Math.max(bd, 0) * Math.max(bd, 0)) / (2 * 0.07 * 0.07)) * 0.35;
              r += 1.00 * (bfill + bglow); g += 0.72 * (bfill + bglow); b += 0.01 * (bfill + bglow);
              var px = u - 0.78, py = v - 0.30;
              var pd = Math.sqrt(px * px + py * py) - 0.06;
              var pfill = shapeFill(pd, 0.015);
              var pglow = Math.exp(-(Math.max(pd, 0) * Math.max(pd, 0)) / (2 * 0.05 * 0.05)) * 0.35;
              r += 0.96 * (pfill + pglow); g += 0.45 * (pfill + pglow); b += 0.71 * (pfill + pglow);
              var wx = Math.abs(u - 0.50) - 0.16;
              var wy = Math.abs(v - 0.78) - 0.02;
              var wd = Math.max(wx, wy);
              var wfill = shapeFill(wd, 0.015);
              var wglow = Math.exp(-(Math.max(wd, 0) * Math.max(wd, 0)) / (2 * 0.04 * 0.04)) * 0.35;
              r += 0.95 * (wfill + wglow); g += 0.97 * (wfill + wglow); b += 1.00 * (wfill + wglow);
              var i = (y * PW + x) * 3;
              postScene[i] = r; postScene[i + 1] = g; postScene[i + 2] = b;
            }
          }
        };

        var computePostStages = function () {
          var i, x, y, k;
          var threshold = postState.threshold;
          var intensity = postState.intensity;
          var step = postState.radius / 4;
          var weights = [0.05, 0.09, 0.12, 0.15, 0.18, 0.15, 0.12, 0.09, 0.05];
          for (i = 0; i < PW * PH; i++) {
            var r = postScene[i * 3], g = postScene[i * 3 + 1], b = postScene[i * 3 + 2];
            var lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            var scale = Math.max(lum - threshold, 0) / Math.max(lum, 0.0001);
            postBright[i * 3] = r * scale;
            postBright[i * 3 + 1] = g * scale;
            postBright[i * 3 + 2] = b * scale;
          }
          for (y = 0; y < PH; y++) {
            for (x = 0; x < PW; x++) {
              var sr = 0, sg = 0, sb = 0;
              for (k = 0; k < 9; k++) {
                var sx = Math.round(x + (k - 4) * step);
                if (sx < 0) sx = 0; else if (sx >= PW) sx = PW - 1;
                var si = (y * PW + sx) * 3;
                var w = weights[k];
                sr += postBright[si] * w;
                sg += postBright[si + 1] * w;
                sb += postBright[si + 2] * w;
              }
              var di = (y * PW + x) * 3;
              postBlurA[di] = sr; postBlurA[di + 1] = sg; postBlurA[di + 2] = sb;
            }
          }
          for (y = 0; y < PH; y++) {
            for (x = 0; x < PW; x++) {
              var vr = 0, vg = 0, vb = 0;
              for (k = 0; k < 9; k++) {
                var sy = Math.round(y + (k - 4) * step);
                if (sy < 0) sy = 0; else if (sy >= PH) sy = PH - 1;
                var vi = (sy * PW + x) * 3;
                var w2 = weights[k];
                vr += postBlurA[vi] * w2;
                vg += postBlurA[vi + 1] * w2;
                vb += postBlurA[vi + 2] * w2;
              }
              var oi = (y * PW + x) * 3;
              postBlurB[oi] = vr; postBlurB[oi + 1] = vg; postBlurB[oi + 2] = vb;
            }
          }
          for (i = 0; i < PW * PH; i++) {
            var cr = postScene[i * 3] + postBlurB[i * 3] * intensity;
            var cg = postScene[i * 3 + 1] + postBlurB[i * 3 + 1] * intensity;
            var cb = postScene[i * 3 + 2] + postBlurB[i * 3 + 2] * intensity;
            postComp[i * 3] = Math.min(1, cr);
            postComp[i * 3 + 1] = Math.min(1, cg);
            postComp[i * 3 + 2] = Math.min(1, cb);
          }
        };

        var drawPostBuffer = function (ctx, buf, x, y, w, h) {
          var data = postImg.data;
          for (var i = 0; i < PW * PH; i++) {
            var r = Math.min(1, Math.max(0, buf[i * 3]));
            var g = Math.min(1, Math.max(0, buf[i * 3 + 1]));
            var b = Math.min(1, Math.max(0, buf[i * 3 + 2]));
            data[i * 4] = Math.pow(r, 1 / 2.2) * 255;
            data[i * 4 + 1] = Math.pow(g, 1 / 2.2) * 255;
            data[i * 4 + 2] = Math.pow(b, 1 / 2.2) * 255;
            data[i * 4 + 3] = 255;
          }
          postOffCtx.putImageData(postImg, 0, 0);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(postOff, x, y, w, h);
        };

        var drawPostInspector = function (ctx, w, h) {
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);
          computePostStages();
          var cols = w >= 520 ? 4 : 2;
          var rows = cols === 4 ? 1 : 2;
          var pad = 12;
          var gap = 10;
          var cellW = (w - pad * 2 - gap * (cols - 1)) / cols;
          var cellH = (h - pad * 2 - gap * (rows - 1)) / rows;
          var thumbH = cellH - 22;
          var stages = [
            { buf: postScene, label: '① 场景', color: '#4cc9f0' },
            { buf: postBright, label: '② 亮部提取', color: '#ffb703' },
            { buf: postBlurB, label: '③ 模糊', color: '#7c5cff' },
            { buf: postComp, label: '④ 合成', color: '#3ddc97' },
          ];
          for (var i = 0; i < stages.length; i++) {
            var col = i % cols;
            var row = Math.floor(i / cols);
            var x = pad + col * (cellW + gap);
            var y = pad + row * (cellH + gap);
            drawPostBuffer(ctx, stages[i].buf, x, y, cellW, thumbH);
            ctx.strokeStyle = 'rgba(76,201,240,0.35)';
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, thumbH - 1);
            ctx.font = '600 11px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.fillStyle = stages[i].color;
            ctx.fillText(stages[i].label, x + 2, y + thumbH + 15);
            if (cols === 4 && i < stages.length - 1) {
              ctx.fillStyle = 'rgba(147,164,195,0.7)';
              ctx.textAlign = 'center';
              ctx.fillText('→', x + cellW + gap / 2, y + thumbH / 2 + 4);
            }
          }
        };

        var updatePostReadout = function () {
          if (!postReadoutEl) return;
          postReadoutEl.innerHTML =
            '<span class="kv"><span class="k">阶段</span><span class="v">场景 → 亮部提取 → 模糊 → 合成</span></span>' +
            '<span class="kv"><span class="k">阈值</span><span class="v">' + T.fmt(postState.threshold, 2) + '</span></span>' +
            '<span class="kv"><span class="k">强度</span><span class="v">' + T.fmt(postState.intensity, 2) + '</span></span>' +
            '<span class="kv"><span class="k">模糊半径</span><span class="v">' + T.fmt(postState.radius, 1) + ' px</span></span>';
        };

        buildPostScene();
        var postView = T.canvas2d(postCanvas, drawPostInspector, { animate: false });
        T.controls(postControlsEl, [
          {
            type: 'slider', name: 'threshold', label: '亮度阈值', min: 0, max: 1, step: 0.01, value: postState.threshold,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { postState.threshold = v; postView.redraw(); updatePostReadout(); },
          },
          {
            type: 'slider', name: 'intensity', label: '泛光强度', min: 0, max: 3, step: 0.05, value: postState.intensity,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { postState.intensity = v; postView.redraw(); updatePostReadout(); },
          },
          {
            type: 'slider', name: 'radius', label: '模糊半径', min: 1, max: 8, step: 0.5, value: postState.radius,
            format: function (v) { return T.fmt(v, 1) + ' px'; },
            onInput: function (v) { postState.radius = v; postView.redraw(); updatePostReadout(); },
          },
        ]);
        updatePostReadout();
      }

      // ---------------------------------------------------------------------
      // Shadow PCF comparison (Canvas2D)
      // ---------------------------------------------------------------------
      var shadowCanvas = root.querySelector('#ch11-shadow-canvas');
      var shadowControlsEl = root.querySelector('#ch11-shadow-controls');
      var shadowReadoutEl = root.querySelector('#ch11-shadow-readout');
      if (shadowCanvas && shadowControlsEl) {
        var shadowState = { radius: 6, showSamples: true };

        var drawShadowPanel = function (ctx, x, y, w, h, pcf, radius, showSamples) {
          var grad = ctx.createLinearGradient(x, y, x, y + h);
          grad.addColorStop(0, '#0b1324');
          grad.addColorStop(1, '#070c18');
          ctx.fillStyle = grad;
          ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = 'rgba(76,201,240,0.10)';
          ctx.lineWidth = 1;
          var step = 24;
          for (var gx = x + step; gx < x + w; gx += step) {
            ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, y + h); ctx.stroke();
          }
          for (var gy = y + step; gy < y + h; gy += step) {
            ctx.beginPath(); ctx.moveTo(x, gy); ctx.lineTo(x + w, gy); ctx.stroke();
          }
          var lx = x + 26, ly = y + 26;
          ctx.fillStyle = 'rgba(255,183,3,0.25)';
          ctx.strokeStyle = '#ffb703';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(lx, ly, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,183,3,0.6)';
          ctx.lineWidth = 1;
          for (var a = 0; a < 8; a++) {
            var ang = a * Math.PI / 4;
            ctx.beginPath();
            ctx.moveTo(lx + Math.cos(ang) * 12, ly + Math.sin(ang) * 12);
            ctx.lineTo(lx + Math.cos(ang) * 17, ly + Math.sin(ang) * 17);
            ctx.stroke();
          }
          var cx = x + w * 0.42;
          var cy = y + h * 0.42;
          var R = Math.min(w, h) * 0.15;
          var sx = cx + R * 0.9;
          var sy = cy + R * 0.9;
          var shadowAlpha = 0.55;
          if (!pcf) {
            ctx.fillStyle = 'rgba(0,0,0,' + shadowAlpha + ')';
            ctx.beginPath(); ctx.arc(sx, sy, R * 1.05, 0, Math.PI * 2); ctx.fill();
          } else {
            var a9 = 1 - Math.pow(1 - shadowAlpha, 1 / 9);
            ctx.fillStyle = 'rgba(0,0,0,' + a9 + ')';
            for (var dy = -1; dy <= 1; dy++) {
              for (var dx = -1; dx <= 1; dx++) {
                ctx.beginPath();
                ctx.arc(sx + dx * radius, sy + dy * radius, R * 1.05, 0, Math.PI * 2);
                ctx.fill();
              }
            }
            if (showSamples) {
              ctx.fillStyle = 'rgba(76,201,240,0.9)';
              for (var sy2 = -1; sy2 <= 1; sy2++) {
                for (var sx2 = -1; sx2 <= 1; sx2++) {
                  var px = sx + sx2 * radius;
                  var py = sy + sy2 * radius;
                  ctx.beginPath(); ctx.arc(px, py, 2, 0, Math.PI * 2); ctx.fill();
                }
              }
            }
          }
          ctx.fillStyle = 'rgba(255,183,3,0.22)';
          ctx.strokeStyle = '#ffb703';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = 'rgba(255,183,3,0.5)';
          ctx.beginPath(); ctx.arc(cx - R * 0.3, cy - R * 0.3, R * 0.25, 0, Math.PI * 2); ctx.fill();
          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.fillStyle = pcf ? '#3ddc97' : '#ff6b6b';
          ctx.fillText(pcf ? '3×3 PCF · 9 采样' : '硬阴影 · 1 采样', x + 12, y + h - 12);
        };

        var drawShadow = function (ctx, w, h) {
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);
          var pad = 12;
          var gap = 12;
          var panelW = (w - pad * 2 - gap) / 2;
          var panelH = h - pad * 2;
          drawShadowPanel(ctx, pad, pad, panelW, panelH, false, shadowState.radius, false);
          drawShadowPanel(ctx, pad + panelW + gap, pad, panelW, panelH, true, shadowState.radius, shadowState.showSamples);
          ctx.strokeStyle = 'rgba(147,164,195,0.18)';
          ctx.lineWidth = 1;
          ctx.strokeRect(pad + 0.5, pad + 0.5, panelW - 1, panelH - 1);
          ctx.strokeRect(pad + panelW + gap + 0.5, pad + 0.5, panelW - 1, panelH - 1);
        };

        var updateShadowReadout = function () {
          if (!shadowReadoutEl) return;
          shadowReadoutEl.innerHTML =
            '<span class="kv"><span class="k">硬阴影</span><span class="v bad">1 次采样</span></span>' +
            '<span class="kv"><span class="k">PCF</span><span class="v good">9 次采样（3×3）</span></span>' +
            '<span class="kv"><span class="k">采样半径</span><span class="v">' + T.fmt(shadowState.radius, 0) + ' px</span></span>' +
            '<span class="kv"><span class="k">bias</span><span class="v">避免 shadow acne</span></span>';
        };

        var shadowView = T.canvas2d(shadowCanvas, drawShadow, { animate: false });
        T.controls(shadowControlsEl, [
          {
            type: 'slider', name: 'radius', label: 'PCF 采样半径', min: 0, max: 14, step: 1, value: shadowState.radius,
            format: function (v) { return v + ' px'; },
            onInput: function (v) { shadowState.radius = v; shadowView.redraw(); updateShadowReadout(); },
          },
          {
            type: 'toggle', name: 'samples', label: '显示 3×3 采样点', value: shadowState.showSamples,
            onInput: function (v) { shadowState.showSamples = v; shadowView.redraw(); },
          },
        ]);
        updateShadowReadout();
      }

      // ---------------------------------------------------------------------
      // Instancing visualization (Canvas2D)
      // ---------------------------------------------------------------------
      var instCanvas = root.querySelector('#ch11-inst-canvas');
      var instControlsEl = root.querySelector('#ch11-inst-controls');
      var instReadoutEl = root.querySelector('#ch11-inst-readout');
      if (instCanvas && instControlsEl) {
        var instState = { count: 48, instanced: true };
        var instPalette = ['#4cc9f0', '#7c5cff', '#ffb703', '#3ddc97', '#ff6b6b', '#f472b6'];

        var drawInstances = function (ctx, w, h) {
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);
          var pad = 12;
          var leftW = Math.max(150, w * 0.36);
          var rightX = pad + leftW + 12;
          var rightW = w - rightX - pad;
          var panelH = h - pad * 2;
          ctx.fillStyle = 'rgba(76,201,240,0.05)';
          ctx.fillRect(pad, pad, leftW, panelH);
          ctx.strokeStyle = 'rgba(76,201,240,0.25)';
          ctx.lineWidth = 1;
          ctx.strokeRect(pad + 0.5, pad + 0.5, leftW - 1, panelH - 1);
          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.fillStyle = '#4cc9f0';
          ctx.fillText('实例属性缓冲', pad + 10, pad + 20);
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.fillStyle = '#93a4c3';
          ctx.fillText('divisor = 1', pad + 10, pad + 36);
          var rows = Math.min(4, instState.count);
          for (var i = 0; i < rows; i++) {
            var ry = pad + 58 + i * 28;
            var col = instPalette[i % instPalette.length];
            ctx.fillStyle = col;
            ctx.fillRect(pad + 10, ry - 8, 8, 8);
            ctx.fillStyle = '#e8eefb';
            ctx.fillText('#' + i, pad + 24, ry);
            ctx.fillStyle = '#93a4c3';
            ctx.fillText('T(' + (i * 3) + ',' + (i * 2) + ') R(' + (i * 20) + '°)', pad + 48, ry);
            ctx.fillText('S(' + T.fmt(0.6 + 0.3 * Math.sin(i * 1.7), 2) + ')', pad + 48, ry + 12);
          }
          if (instState.count > 4) {
            ctx.fillStyle = '#93a4c3';
            ctx.fillText('… 共 ' + instState.count + ' 行', pad + 10, pad + 58 + rows * 28 + 2);
          }
          ctx.fillStyle = 'rgba(61,220,151,0.04)';
          ctx.fillRect(rightX, pad, rightW, panelH);
          ctx.strokeStyle = 'rgba(61,220,151,0.22)';
          ctx.strokeRect(rightX + 0.5, pad + 0.5, rightW - 1, panelH - 1);
          var n = instState.count;
          var cols = Math.max(1, Math.ceil(Math.sqrt(n * 1.5)));
          var gridRows = Math.ceil(n / cols);
          var gridTop = pad + 24;
          var gridH = panelH - 24;
          var cellW = rightW / cols;
          var cellH = gridH / gridRows;
          var base = Math.min(cellW, cellH) * 0.55;
          for (var j = 0; j < n; j++) {
            var c = j % cols;
            var r = Math.floor(j / cols);
            var cx = rightX + (c + 0.5) * cellW;
            var cy = gridTop + (r + 0.5) * cellH;
            var rot = j * 0.35;
            var sc = 0.55 + 0.35 * Math.sin(j * 1.7);
            var size = base * sc;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(rot);
            ctx.fillStyle = instPalette[j % instPalette.length];
            T.roundRect(ctx, -size / 2, -size / 2, size, size, size * 0.2);
            ctx.fill();
            ctx.restore();
          }
          var badge = instState.instanced ? '1 draw call' : n + ' draw calls';
          var badgeColor = instState.instanced ? '#3ddc97' : '#ff6b6b';
          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'right';
          var tw = ctx.measureText(badge).width;
          var bx = rightX + rightW - 10 - tw - 8;
          ctx.fillStyle = 'rgba(6,10,20,0.88)';
          T.roundRect(ctx, bx, pad + 6, tw + 16, 18, 6);
          ctx.fill();
          ctx.fillStyle = badgeColor;
          ctx.fillText(badge, rightX + rightW - 10, pad + 19);
          ctx.strokeStyle = 'rgba(147,164,195,0.18)';
          ctx.beginPath();
          ctx.moveTo(pad + leftW + 6, pad);
          ctx.lineTo(pad + leftW + 6, pad + panelH);
          ctx.stroke();
        };

        var updateInstReadout = function () {
          if (!instReadoutEl) return;
          var n = instState.count;
          instReadoutEl.innerHTML =
            '<span class="kv"><span class="k">实例数</span><span class="v">' + n + '</span></span>' +
            '<span class="kv"><span class="k">draw calls</span><span class="v ' + (instState.instanced ? 'good' : 'bad') + '">' + (instState.instanced ? '1（实例化）' : n + '（逐个绘制）') + '</span></span>' +
            '<span class="kv"><span class="k">基础几何</span><span class="v">1 份 · divisor 0</span></span>' +
            '<span class="kv"><span class="k">每实例属性</span><span class="v">平移 / 旋转 / 缩放 / 颜色 · divisor 1</span></span>';
        };

        var instView = T.canvas2d(instCanvas, drawInstances, { animate: false });
        T.controls(instControlsEl, [
          {
            type: 'slider', name: 'count', label: '实例数 N', min: 1, max: 200, step: 1, value: instState.count,
            format: function (v) { return String(v); },
            onInput: function (v) { instState.count = v; instView.redraw(); updateInstReadout(); },
          },
          {
            type: 'toggle', name: 'instanced', label: '实例化（1 次 draw call）', value: instState.instanced,
            onInput: function (v) { instState.instanced = v; instView.redraw(); updateInstReadout(); },
          },
        ]);
        updateInstReadout();
      }

      // ---------------------------------------------------------------------
      // Material uniform flow animation (Canvas2D)
      // ---------------------------------------------------------------------
      var uniCanvas = root.querySelector('#ch16-uniform-canvas');
      var uniControlsEl = root.querySelector('#ch16-uniform-controls');
      var uniReadoutEl = root.querySelector('#ch16-uniform-readout');
      var uniCaptionEl = root.querySelector('#ch16-uniform-caption');
      if (uniCanvas && uniControlsEl) {
        var uniState = { playing: true, phase: 0, metallic: 0.3, roughness: 0.4 };
        var UNI_SOURCES = [
          { name: '几何属性', sub: 'position · normal · uv', color: '#4cc9f0' },
          { name: '你的 uniform', sub: 'baseColor · metallic', color: '#ffb703' },
          { name: 'gfx 内置 uniform', sub: 'viewProj · model · 光照', color: '#7c5cff' },
        ];
        var UNI_STEPS = ['几何属性', '你的 uniform', 'gfx 内置 uniform', 'drawMaterial() → GPU'];

        function updateUniReadout() {
          if (!uniReadoutEl) return;
          var step = Math.floor(uniState.phase) % 4;
          uniReadoutEl.innerHTML =
            '<span class="kv"><span class="k">当前数据包</span><span class="v good">' + UNI_STEPS[step] + '</span></span>' +
            '<span class="kv"><span class="k">用户 uniform</span><span class="v">baseColor · metallic ' + T.fmt(uniState.metallic, 2) + ' · roughness ' + T.fmt(uniState.roughness, 2) + '</span></span>' +
            '<span class="kv"><span class="k">内置 uniform</span><span class="v">16 个 + 4 个阴影</span></span>' +
            '<span class="kv"><span class="k">draw call</span><span class="v">1</span></span>';
          if (uniCaptionEl) uniCaptionEl.textContent = UNI_STEPS[step];
        }

        T.canvas2d(uniCanvas, function (ctx, w, h, time, dt) {
          if (uniState.playing) {
            uniState.phase += dt * 0.8;
            if (uniState.phase >= 4) uniState.phase -= 4;
          }
          updateUniReadout();
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);

          var pad = 12;
          var leftW = Math.max(120, w * 0.34);
          var funnelX = pad + leftW + 14;
          var funnelW = Math.max(90, w * 0.22);
          var gpuX = funnelX + funnelW + 14;
          var gpuW = w - gpuX - pad;
          var panelH = h - pad * 2;
          var boxH = Math.min(46, (panelH - 16) / 3 - 6);

          for (var i = 0; i < 3; i++) {
            var by = pad + i * (boxH + 8);
            var active = Math.floor(uniState.phase) === i;
            ctx.fillStyle = active ? 'rgba(76,201,240,0.14)' : 'rgba(19,32,60,0.85)';
            T.roundRect(ctx, pad, by, leftW, boxH, 8);
            ctx.fill();
            ctx.strokeStyle = active ? UNI_SOURCES[i].color : 'rgba(42,63,107,0.9)';
            ctx.lineWidth = active ? 2 : 1;
            ctx.stroke();
            ctx.fillStyle = UNI_SOURCES[i].color;
            ctx.font = '600 11px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(UNI_SOURCES[i].name, pad + 10, by + boxH / 2 - 7);
            ctx.fillStyle = '#93a4c3';
            ctx.font = '9px ui-monospace, Menlo, monospace';
            ctx.fillText(UNI_SOURCES[i].sub, pad + 10, by + boxH / 2 + 8);
          }

          ctx.fillStyle = 'rgba(255,183,3,0.08)';
          T.roundRect(ctx, funnelX, pad, funnelW, panelH, 10);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,183,3,0.45)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.fillStyle = '#ffb703';
          ctx.font = '600 10px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('drawMaterial()', funnelX + funnelW / 2, pad + panelH / 2 - 10);
          ctx.fillStyle = '#93a4c3';
          ctx.font = '9px ui-monospace, Menlo, monospace';
          ctx.fillText('合并三路数据', funnelX + funnelW / 2, pad + panelH / 2 + 8);
          ctx.fillText('提交 1 次 draw', funnelX + funnelW / 2, pad + panelH / 2 + 22);

          ctx.fillStyle = 'rgba(61,220,151,0.06)';
          T.roundRect(ctx, gpuX, pad, gpuW, panelH, 10);
          ctx.fill();
          ctx.strokeStyle = 'rgba(61,220,151,0.35)';
          ctx.stroke();
          ctx.fillStyle = '#3ddc97';
          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.fillText('GPU 着色器', gpuX + gpuW / 2, pad + 22);
          ctx.fillStyle = '#93a4c3';
          ctx.font = '9px ui-monospace, Menlo, monospace';
          ctx.fillText('VS → 光栅化 → FS', gpuX + gpuW / 2, pad + 40);
          ctx.fillText('→ 像素', gpuX + gpuW / 2, pad + 56);
          var sw = Math.min(gpuW - 24, 54);
          var sx = gpuX + (gpuW - sw) / 2;
          var sy = pad + panelH - sw - 16;
          var rough = T.clamp(uniState.roughness, 0, 1);
          var grad = ctx.createRadialGradient(
            sx + sw * 0.35, sy + sw * 0.3, 2 + rough * 5,
            sx + sw / 2, sy + sw / 2, sw * (0.55 + rough * 0.3)
          );
          var bright = (0.35 + uniState.metallic * 0.5) * (1 - rough * 0.35);
          grad.addColorStop(0, 'rgba(255,240,220,' + T.fmt(bright, 2) + ')');
          grad.addColorStop(0.2 + rough * 0.45, 'rgba(240,160,130,' + T.fmt(0.85 - rough * 0.3, 2) + ')');
          grad.addColorStop(1, 'rgba(60,30,30,0.9)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(sx + sw / 2, sy + sw / 2, sw / 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(147,164,195,0.35)';
          ctx.lineWidth = 1;
          ctx.stroke();

          var step = Math.floor(uniState.phase) % 4;
          var frac = uniState.phase - Math.floor(uniState.phase);
          if (step < 3) {
            var srcY = pad + step * (boxH + 8) + boxH / 2;
            var tx = funnelX + funnelW / 2;
            var ty = pad + panelH / 2;
            var px = T.lerp(pad + leftW, tx, frac);
            var py = T.lerp(srcY, ty, frac);
            ctx.save();
            ctx.fillStyle = UNI_SOURCES[step].color;
            ctx.shadowColor = UNI_SOURCES[step].color;
            ctx.shadowBlur = 12;
            ctx.beginPath();
            ctx.arc(px, py, 5, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          } else {
            var px2 = T.lerp(funnelX + funnelW, gpuX + gpuW / 2, frac);
            var py2 = pad + panelH / 2;
            ctx.save();
            ctx.fillStyle = '#3ddc97';
            ctx.shadowColor = '#3ddc97';
            ctx.shadowBlur = 12;
            ctx.beginPath();
            ctx.arc(px2, py2, 5, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }, { animate: true });

        var uniControls = T.controls(uniControlsEl, [
          {
            type: 'toggle', name: 'play', label: '自动播放', value: true,
            onInput: function (v) { uniState.playing = v; },
          },
          {
            type: 'slider', name: 'metallic', label: '金属度 metallic', min: 0, max: 1, step: 0.01, value: uniState.metallic,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { uniState.metallic = v; },
          },
          {
            type: 'slider', name: 'roughness', label: '粗糙度 roughness', min: 0.05, max: 1, step: 0.01, value: uniState.roughness,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { uniState.roughness = v; },
          },
          {
            type: 'button', name: 'step', label: '单步 →', onClick: function () {
              uniState.playing = false;
              if (uniControls) uniControls.set('play', false);
              uniState.phase = Math.floor(uniState.phase + 0.0001) + 1;
              if (uniState.phase >= 4) uniState.phase = 0;
            },
          },
        ]);
        updateUniReadout();
      }

      // ---------------------------------------------------------------------
      // Post-processing pass animation (Canvas2D)
      // ---------------------------------------------------------------------
      var pfCanvas = root.querySelector('#ch16-postflow-canvas');
      var pfControlsEl = root.querySelector('#ch16-postflow-controls');
      var pfReadoutEl = root.querySelector('#ch16-postflow-readout');
      var pfCaptionEl = root.querySelector('#ch16-postflow-caption');
      if (pfCanvas && pfControlsEl) {
        var PF_PASSES = [
          { name: '① 场景', sub: 'sceneFBO', color: '#4cc9f0' },
          { name: '② 亮部提取', sub: 'bright-pass', color: '#ffb703' },
          { name: '③ 水平模糊', sub: 'blur H', color: '#7c5cff' },
          { name: '④ 垂直模糊', sub: 'blur V', color: '#7c5cff' },
          { name: '⑤ 合成', sub: 'composite', color: '#3ddc97' },
        ];
        var pfState = { playing: true, speed: 1, phase: 0, t: 0, threshold: 0.45, intensity: 1.2 };

        function updatePfReadout() {
          if (!pfReadoutEl) return;
          var idx = Math.floor(pfState.phase) % PF_PASSES.length;
          pfReadoutEl.innerHTML =
            '<span class="kv"><span class="k">当前 Pass</span><span class="v good">' + PF_PASSES[idx].name + '</span></span>' +
            '<span class="kv"><span class="k">Pass 数</span><span class="v">5</span></span>' +
            '<span class="kv"><span class="k">阈值</span><span class="v">' + T.fmt(pfState.threshold, 2) + '</span></span>' +
            '<span class="kv"><span class="k">强度</span><span class="v">' + T.fmt(pfState.intensity, 2) + '</span></span>' +
            '<span class="kv"><span class="k">速度</span><span class="v">' + T.fmt(pfState.speed, 2) + '×</span></span>';
          if (pfCaptionEl) pfCaptionEl.textContent = PF_PASSES[idx].name + ' · ' + PF_PASSES[idx].sub;
        }

        function drawPfPanel(ctx, x, y, w, h, passIdx, t, threshold, intensity) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.clip();
          ctx.fillStyle = '#070c18';
          ctx.fillRect(x, y, w, h);
          var cx = x + w * (0.5 + 0.22 * Math.sin(t * 0.9));
          var cy = y + h * (0.5 + 0.18 * Math.cos(t * 1.1));
          var r = Math.min(w, h) * 0.16;
          var bright = 0.85;
          if (passIdx === 0) {
            ctx.strokeStyle = 'rgba(124,92,255,0.55)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x + w * 0.28, y + h * 0.32, r * 0.9, 0, Math.PI * 2);
            ctx.stroke();
            ctx.fillStyle = 'rgba(76,201,240,0.9)';
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();
          } else if (passIdx === 1) {
            if (bright > threshold) {
              ctx.fillStyle = 'rgba(76,201,240,0.95)';
              ctx.beginPath();
              ctx.arc(cx, cy, r, 0, Math.PI * 2);
              ctx.fill();
            }
          } else if (passIdx === 2) {
            for (var i = -4; i <= 4; i++) {
              ctx.fillStyle = 'rgba(76,201,240,' + T.fmt(0.10 * (1 - Math.abs(i) / 5), 3) + ')';
              ctx.beginPath();
              ctx.ellipse(cx + i * r * 0.55, cy, r * 1.1, r * 0.75, 0, 0, Math.PI * 2);
              ctx.fill();
            }
          } else if (passIdx === 3) {
            var g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 3.2);
            g.addColorStop(0, 'rgba(76,201,240,0.55)');
            g.addColorStop(0.4, 'rgba(76,201,240,0.22)');
            g.addColorStop(1, 'rgba(76,201,240,0)');
            ctx.fillStyle = g;
            ctx.fillRect(x, y, w, h);
          } else {
            ctx.strokeStyle = 'rgba(124,92,255,0.55)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(x + w * 0.28, y + h * 0.32, r * 0.9, 0, Math.PI * 2);
            ctx.stroke();
            var g2 = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 3.2);
            g2.addColorStop(0, 'rgba(76,201,240,' + T.fmt(0.55 * intensity, 2) + ')');
            g2.addColorStop(0.4, 'rgba(76,201,240,' + T.fmt(0.22 * intensity, 2) + ')');
            g2.addColorStop(1, 'rgba(76,201,240,0)');
            ctx.fillStyle = g2;
            ctx.fillRect(x, y, w, h);
            ctx.fillStyle = 'rgba(76,201,240,0.95)';
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        T.canvas2d(pfCanvas, function (ctx, w, h, time, dt) {
          if (pfState.playing) {
            pfState.t += dt;
            pfState.phase += dt * pfState.speed * 0.7;
            if (pfState.phase >= PF_PASSES.length) pfState.phase -= PF_PASSES.length;
          }
          updatePfReadout();
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);

          var pad = 10;
          var gap = 8;
          var cols = w < 560 ? 2 : 5;
          var rows = Math.ceil(PF_PASSES.length / cols);
          var cellW = (w - pad * 2 - gap * (cols - 1)) / cols;
          var cellH = (h - pad * 2 - gap * (rows - 1)) / rows;
          var thumbH = cellH - 20;
          var active = Math.floor(pfState.phase) % PF_PASSES.length;
          var frac = pfState.phase - Math.floor(pfState.phase);

          for (var i = 0; i < PF_PASSES.length; i++) {
            var col = i % cols;
            var row = Math.floor(i / cols);
            var x = pad + col * (cellW + gap);
            var y = pad + row * (cellH + gap);
            drawPfPanel(ctx, x, y, cellW, thumbH, i, pfState.t, pfState.threshold, pfState.intensity);
            ctx.strokeStyle = i === active ? PF_PASSES[i].color : 'rgba(76,201,240,0.25)';
            ctx.lineWidth = i === active ? 2 : 1;
            ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, thumbH - 1);
            ctx.fillStyle = i === active ? '#f0f6ff' : PF_PASSES[i].color;
            ctx.font = '600 10px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(PF_PASSES[i].name, x + 2, y + thumbH + 4);
          }

          var cur = active;
          var next = (active + 1) % PF_PASSES.length;
          var c1 = { x: pad + (cur % cols) * (cellW + gap) + cellW / 2, y: pad + Math.floor(cur / cols) * (cellH + gap) + thumbH / 2 };
          var c2 = { x: pad + (next % cols) * (cellW + gap) + cellW / 2, y: pad + Math.floor(next / cols) * (cellH + gap) + thumbH / 2 };
          var px = T.lerp(c1.x, c2.x, frac);
          var py = T.lerp(c1.y, c2.y, frac);
          ctx.save();
          ctx.fillStyle = '#ffb703';
          ctx.shadowColor = '#ffb703';
          ctx.shadowBlur = 10;
          ctx.beginPath();
          ctx.arc(px, py, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }, { animate: true });

        var pfControls = T.controls(pfControlsEl, [
          {
            type: 'toggle', name: 'play', label: '自动播放', value: true,
            onInput: function (v) { pfState.playing = v; },
          },
          {
            type: 'slider', name: 'speed', label: '播放速度', min: 0.25, max: 3, step: 0.25, value: 1,
            format: function (v) { return T.fmt(v, 2) + '×'; },
            onInput: function (v) { pfState.speed = v; updatePfReadout(); },
          },
          {
            type: 'slider', name: 'threshold', label: '亮度阈值', min: 0, max: 1, step: 0.01, value: pfState.threshold,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { pfState.threshold = v; },
          },
          {
            type: 'slider', name: 'intensity', label: '泛光强度', min: 0, max: 3, step: 0.05, value: pfState.intensity,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { pfState.intensity = v; },
          },
          {
            type: 'button', name: 'step', label: '单步 →', onClick: function () {
              pfState.playing = false;
              if (pfControls) pfControls.set('play', false);
              pfState.phase = Math.floor(pfState.phase + 0.0001) + 1;
              if (pfState.phase >= PF_PASSES.length) pfState.phase = 0;
            },
          },
        ]);
        updatePfReadout();
      }

      // ---------------------------------------------------------------------
      // Shadow-map light-space animation (Canvas2D)
      // ---------------------------------------------------------------------
      var smCanvas = root.querySelector('#ch16-shadowmap-canvas');
      var smControlsEl = root.querySelector('#ch16-shadowmap-controls');
      var smReadoutEl = root.querySelector('#ch16-shadowmap-readout');
      var smCaptionEl = root.querySelector('#ch16-shadowmap-caption');
      if (smCanvas && smControlsEl) {
        var smState = { angle: 35, auto: true, showPcf: true, bias: 0.001 };
        var SM_R = 0.34;
        var smControls = null;
        var smSyncing = false;
        var smLastSync = 0;

        function smSample() {
          return { x: 0.42, y: -0.18 };
        }

        function smCompute() {
          var a = smState.angle * Math.PI / 180;
          var lx = Math.cos(a), ly = Math.sin(a);
          var ux = -ly, uy = lx;
          var p = smSample();
          var pu = p.x * ux + p.y * uy;
          var pd = p.x * lx + p.y * ly;
          // Light-space depth: nearest surface to the light is the front of the
          // sphere (+sqrt). No occluder at this texel -> sentinel -1.
          var inside = Math.abs(pu) < SM_R;
          var mapDepth = inside ? Math.sqrt(Math.max(0, SM_R * SM_R - pu * pu)) : -1.0;
          var lit = !inside || pd >= mapDepth - smState.bias;
          var pcf = 0;
          var texel = 0.06;
          for (var dy = -1; dy <= 1; dy++) {
            for (var dx = -1; dx <= 1; dx++) {
              var su = pu + dx * texel;
              var sd = pd + dy * texel * 0.2;
              var inO = Math.abs(su) < SM_R;
              var md = inO ? Math.sqrt(Math.max(0, SM_R * SM_R - su * su)) : -1.0;
              pcf += (!inO || sd >= md - smState.bias) ? 1 : 0;
            }
          }
          pcf /= 9;
          return { lx: lx, ly: ly, ux: ux, uy: uy, pu: pu, pd: pd, inside: inside, mapDepth: mapDepth, lit: lit, pcf: pcf };
        }

        function updateSmReadout() {
          if (!smReadoutEl) return;
          var c = smCompute();
          smReadoutEl.innerHTML =
            '<span class="kv"><span class="k">光源角度</span><span class="v">' + T.fmt(smState.angle, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">采样点深度</span><span class="v">' + T.fmt(c.pd, 2) + '</span></span>' +
            '<span class="kv"><span class="k">深度图值</span><span class="v">' + (c.inside ? T.fmt(c.mapDepth, 2) : '—（无遮挡）') + '</span></span>' +
            '<span class="kv"><span class="k">硬阴影</span><span class="v ' + (c.lit ? 'good' : 'bad') + '">' + (c.lit ? '受光' : '阴影') + '</span></span>' +
            '<span class="kv"><span class="k">3×3 PCF（受光比例）</span><span class="v">' + T.fmt(c.pcf, 2) + '</span></span>' +
            '<span class="kv"><span class="k">bias</span><span class="v">' + T.fmt(smState.bias, 3) + '</span></span>';
          if (smCaptionEl) smCaptionEl.textContent = c.lit ? '采样点受光' : '采样点在阴影中';
        }

        T.canvas2d(smCanvas, function (ctx, w, h, time, dt) {
          if (smState.auto) {
            smState.angle = (smState.angle + dt * 28) % 360;
            if (smControls && time - smLastSync > 0.08) {
              smLastSync = time;
              smSyncing = true;
              smControls.set('angle', smState.angle);
              smSyncing = false;
            }
          }
          updateSmReadout();
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);

          var pad = 12;
          var leftW = Math.max(140, w * 0.46);
          var rightX = pad + leftW + 12;
          var rightW = w - rightX - pad;
          var panelH = h - pad * 2;
          var c = smCompute();

          ctx.fillStyle = 'rgba(76,201,240,0.04)';
          ctx.fillRect(pad, pad, leftW, panelH);
          ctx.strokeStyle = 'rgba(76,201,240,0.22)';
          ctx.lineWidth = 1;
          ctx.strokeRect(pad + 0.5, pad + 0.5, leftW - 1, panelH - 1);
          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.fillStyle = '#4cc9f0';
          ctx.fillText('场景（俯视）', pad + 10, pad + 18);

          var cx = pad + leftW / 2;
          var cy = pad + panelH / 2 + 8;
          var scale = Math.min(leftW, panelH) * 0.34;
          var lx = cx + c.lx * scale * 1.25;
          var ly = cy - c.ly * scale * 1.25;
          ctx.fillStyle = 'rgba(255,183,3,0.25)';
          ctx.strokeStyle = '#ffb703';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(lx, ly, 9, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = 'rgba(255,183,3,0.35)';
          ctx.lineWidth = 1;
          for (var r = -1; r <= 1; r++) {
            var ox = -c.ly * r * 0.5;
            var oy = c.lx * r * 0.5;
            ctx.beginPath();
            ctx.moveTo(lx + ox, ly + oy);
            ctx.lineTo(cx + ox * scale, cy + oy * scale);
            ctx.stroke();
          }
          ctx.fillStyle = 'rgba(124,92,255,0.35)';
          ctx.strokeStyle = '#7c5cff';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx, cy, SM_R * scale, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = 'rgba(0,0,0,0.55)';
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx - c.lx * scale * 1.1, cy + c.ly * scale * 1.1);
          ctx.stroke();
          var p = smSample();
          var px = cx + p.x * scale;
          var py = cy - p.y * scale;
          ctx.fillStyle = c.lit ? '#3ddc97' : '#ff6b6b';
          ctx.beginPath();
          ctx.arc(px, py, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#e8eefb';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.fillText('P', px + 8, py - 6);

          ctx.fillStyle = 'rgba(124,92,255,0.05)';
          ctx.fillRect(rightX, pad, rightW, panelH);
          ctx.strokeStyle = 'rgba(124,92,255,0.25)';
          ctx.strokeRect(rightX + 0.5, pad + 0.5, rightW - 1, panelH - 1);
          ctx.fillStyle = '#c9b8ff';
          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.fillText('光源视角深度图', rightX + 10, pad + 18);

          var gridN = 8;
          var gridSize = Math.min(rightW - 24, panelH - 46);
          var gx0 = rightX + (rightW - gridSize) / 2;
          var gy0 = pad + 30;
          var cell = gridSize / gridN;
          for (var gy = 0; gy < gridN; gy++) {
            for (var gx = 0; gx < gridN; gx++) {
              var u = ((gx + 0.5) / gridN * 2 - 1) * 0.9;
              var v = ((gy + 0.5) / gridN * 2 - 1) * 0.9;
              var inO = u * u + v * v < SM_R * SM_R;
              var depth = inO ? Math.sqrt(Math.max(0, SM_R * SM_R - u * u - v * v)) : -1.0;
              var shade = inO ? Math.round(120 + 100 * (depth / SM_R)) : 18;
              ctx.fillStyle = inO ? 'rgb(' + shade + ',' + Math.round(shade * 0.75) + ',' + Math.round(shade * 1.2) + ')' : 'rgba(19,32,60,0.85)';
              ctx.fillRect(gx0 + gx * cell, gy0 + gy * cell, cell - 1, cell - 1);
            }
          }
          var puNorm = T.clamp(c.pu / 0.9, -0.99, 0.99);
          var pgx = Math.floor((puNorm * 0.5 + 0.5) * gridN);
          var pgy = Math.floor(0.5 * gridN);
          ctx.strokeStyle = c.lit ? '#3ddc97' : '#ff6b6b';
          ctx.lineWidth = 2;
          ctx.strokeRect(gx0 + pgx * cell, gy0 + pgy * cell, cell - 1, cell - 1);
          if (smState.showPcf) {
            ctx.strokeStyle = 'rgba(76,201,240,0.8)';
            ctx.lineWidth = 1;
            for (var dy = -1; dy <= 1; dy++) {
              for (var dx = -1; dx <= 1; dx++) {
                var nx = pgx + dx, ny = pgy + dy;
                if (nx < 0 || ny < 0 || nx >= gridN || ny >= gridN) continue;
                ctx.strokeRect(gx0 + nx * cell + 1, gy0 + ny * cell + 1, cell - 3, cell - 3);
              }
            }
          }
          ctx.fillStyle = '#93a4c3';
          ctx.font = '9px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.fillText('亮 = 离光源近，暗 = 远', rightX + rightW / 2, pad + panelH - 8);
        }, { animate: true });

        smControls = T.controls(smControlsEl, [
          {
            type: 'slider', name: 'angle', label: '光源角度', min: 0, max: 360, step: 1, value: smState.angle,
            format: function (v) { return T.fmt(v, 0) + '°'; },
            onInput: function (v) {
              smState.angle = v;
              if (!smSyncing && smState.auto) {
                smState.auto = false;
                if (smControls) smControls.set('auto', false);
              }
            },
          },
          {
            type: 'toggle', name: 'auto', label: '自动旋转', value: true,
            onInput: function (v) { smState.auto = v; },
          },
          {
            type: 'toggle', name: 'pcf', label: '显示 3×3 PCF 采样', value: true,
            onInput: function (v) { smState.showPcf = v; },
          },
          {
            type: 'slider', name: 'bias', label: 'bias', min: 0, max: 0.05, step: 0.001, value: smState.bias,
            format: function (v) { return T.fmt(v, 3); },
            onInput: function (v) { smState.bias = v; },
          },
        ]);
        updateSmReadout();
      }

      // ---------------------------------------------------------------------
      // WebGPU pipeline step-through (Canvas2D)
      // ---------------------------------------------------------------------
      var wgCanvas = root.querySelector('#ch16-webgpu-canvas');
      var wgControlsEl = root.querySelector('#ch16-webgpu-controls');
      var wgReadoutEl = root.querySelector('#ch16-webgpu-readout');
      var wgCaptionEl = root.querySelector('#ch16-webgpu-caption');
      if (wgCanvas && wgControlsEl) {
        var WG_STEPS = [
          { name: '① shader module', sub: 'createShaderModule(WGSL)', color: '#4cc9f0' },
          { name: '② render pipeline', sub: 'vertex + fragment + format', color: '#7c5cff' },
          { name: '③ bind group', sub: 'uniform + textures + sampler', color: '#ffb703' },
          { name: '④ command encoder', sub: 'beginRenderPass(color)', color: '#3ddc97' },
          { name: '⑤ draw + submit', sub: 'draw(3) → submit()', color: '#f472b6' },
          { name: '⑥ present', sub: 'getCurrentTexture() → 屏幕', color: '#4cc9f0' },
        ];
        var wgState = { playing: true, speed: 1, phase: 0 };
        var wgControls = null;

        function updateWgReadout() {
          if (!wgReadoutEl) return;
          var idx = Math.floor(wgState.phase) % WG_STEPS.length;
          wgReadoutEl.innerHTML =
            '<span class="kv"><span class="k">当前步骤</span><span class="v good">' + WG_STEPS[idx].name + '</span></span>' +
            '<span class="kv"><span class="k">管线状态</span><span class="v">' + (idx >= 1 ? '已创建' : '未创建') + '</span></span>' +
            '<span class="kv"><span class="k">bind group</span><span class="v">' + (idx >= 2 ? '已绑定' : '未绑定') + '</span></span>' +
            '<span class="kv"><span class="k">draw calls</span><span class="v">' + (idx >= 4 ? '1' : '0') + '</span></span>' +
            '<span class="kv"><span class="k">submit</span><span class="v">' + (idx >= 4 ? '1' : '0') + '</span></span>' +
            '<span class="kv"><span class="k">播放速度</span><span class="v">' + T.fmt(wgState.speed, 2) + '×</span></span>';
          if (wgCaptionEl) wgCaptionEl.textContent = WG_STEPS[idx].name;
        }

        T.canvas2d(wgCanvas, function (ctx, w, h, time, dt) {
          if (wgState.playing) {
            wgState.phase += dt * wgState.speed * 0.65;
            if (wgState.phase >= WG_STEPS.length) wgState.phase -= WG_STEPS.length;
          }
          updateWgReadout();
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);

          var pad = 12;
          var cols = w < 560 ? 2 : 3;
          var rows = Math.ceil(WG_STEPS.length / cols);
          var gap = 10;
          var boxW = (w - pad * 2 - gap * (cols - 1)) / cols;
          var boxH = Math.min(64, (h - pad * 2 - gap * (rows - 1)) / rows);
          var active = Math.floor(wgState.phase) % WG_STEPS.length;
          var frac = wgState.phase - Math.floor(wgState.phase);
          var boxes = [];
          for (var i = 0; i < WG_STEPS.length; i++) {
            var col = i % cols;
            var row = Math.floor(i / cols);
            var x = pad + col * (boxW + gap);
            var y = pad + row * (boxH + gap);
            boxes.push({ x: x, y: y, w: boxW, h: boxH });
            var s = WG_STEPS[i];
            var isActive = i === active;
            ctx.fillStyle = isActive ? 'rgba(76,201,240,0.14)' : 'rgba(19,32,60,0.85)';
            T.roundRect(ctx, x, y, boxW, boxH, 8);
            ctx.fill();
            ctx.strokeStyle = isActive ? s.color : 'rgba(42,63,107,0.9)';
            ctx.lineWidth = isActive ? 2 : 1;
            ctx.stroke();
            ctx.fillStyle = isActive ? '#f0f6ff' : '#cfe0fb';
            ctx.font = '600 11px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(s.name, x + boxW / 2, y + boxH / 2 - 8);
            ctx.fillStyle = '#93a4c3';
            ctx.font = '9px ui-monospace, Menlo, monospace';
            ctx.fillText(s.sub, x + boxW / 2, y + boxH / 2 + 9);
          }
          for (var j = 0; j < boxes.length - 1; j++) {
            var a = boxes[j], b = boxes[j + 1];
            if (Math.abs(a.y - b.y) < 1) {
              T.arrow(ctx, a.x + a.w + 1, a.y + a.h / 2, b.x - 1, b.y + b.h / 2, 'rgba(76,201,240,0.5)', 1.2);
            }
          }
          var cur = boxes[active];
          var next = boxes[(active + 1) % boxes.length];
          var px = T.lerp(cur.x + cur.w / 2, next.x + next.w / 2, frac);
          var py = T.lerp(cur.y + cur.h / 2, next.y + next.h / 2, frac);
          ctx.save();
          ctx.fillStyle = '#ffb703';
          ctx.shadowColor = '#ffb703';
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.arc(px, py, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }, { animate: true });

        wgControls = T.controls(wgControlsEl, [
          {
            type: 'toggle', name: 'play', label: '自动播放', value: true,
            onInput: function (v) { wgState.playing = v; },
          },
          {
            type: 'slider', name: 'speed', label: '播放速度', min: 0.25, max: 3, step: 0.25, value: 1,
            format: function (v) { return T.fmt(v, 2) + '×'; },
            onInput: function (v) { wgState.speed = v; updateWgReadout(); },
          },
          {
            type: 'button', name: 'step', label: '下一步 →', onClick: function () {
              wgState.playing = false;
              if (wgControls) wgControls.set('play', false);
              wgState.phase = Math.floor(wgState.phase + 0.0001) + 1;
              if (wgState.phase >= WG_STEPS.length) wgState.phase = 0;
            },
          },
          {
            type: 'button', name: 'reset', label: '重置', onClick: function () {
              wgState.phase = 0;
            },
          },
        ]);
        updateWgReadout();
      }
    },
  });
})();
