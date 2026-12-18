/**
 * Chapter 05 — Shaders: two small programs on the GPU.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;

  // Fixed fullscreen-quad vertex shader for the fragment-shader editor.
  var FULLSCREEN_VS = [
    'attribute vec2 a_pos;',
    'varying vec2 v_uv;',
    'void main() {',
    '  v_uv = a_pos * 0.5 + 0.5;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}',
  ].join('\n');

  var FS_PRESETS = {
    solid: [
      'precision mediump float;',
      'uniform vec3 u_color;',
      'void main() {',
      '  gl_FragColor = vec4(u_color, 1.0);',
      '}',
    ].join('\n'),

    gradient: [
      'precision mediump float;',
      'varying vec2 v_uv;',
      'uniform vec3 u_color;',
      'void main() {',
      '  vec3 bottom = vec3(0.49, 0.36, 1.0);',
      '  gl_FragColor = vec4(mix(bottom, u_color, v_uv.y), 1.0);',
      '}',
    ].join('\n'),

    circle: [
      'precision mediump float;',
      'varying vec2 v_uv;',
      'uniform vec3 u_color;',
      'uniform float u_radius;',
      'uniform float u_aspect;',
      'void main() {',
      '  vec2 p = v_uv - 0.5;',
      '  p.x *= u_aspect;',
      '  float d = length(p);',
      '  float aa = 0.005;',
      '  float mask = 1.0 - smoothstep(u_radius - aa, u_radius + aa, d);',
      '  gl_FragColor = vec4(u_color * mask, 1.0);',
      '}',
    ].join('\n'),

    checker: [
      'precision mediump float;',
      'varying vec2 v_uv;',
      'uniform vec3 u_color;',
      'uniform float u_aspect;',
      'void main() {',
      '  vec2 p = vec2(v_uv.x * u_aspect, v_uv.y) * 8.0;',
      '  float c = mod(floor(p.x) + floor(p.y), 2.0);',
      '  vec3 bg = vec3(0.04, 0.07, 0.14);',
      '  gl_FragColor = vec4(mix(bg, u_color, c), 1.0);',
      '}',
    ].join('\n'),

    plasma: [
      'precision mediump float;',
      'varying vec2 v_uv;',
      'uniform vec3 u_color;',
      'uniform float u_time;',
      'uniform float u_aspect;',
      'void main() {',
      '  vec2 p = vec2(v_uv.x * u_aspect, v_uv.y) * 6.0;',
      '  float v = sin(p.x + u_time) + sin(p.y * 1.3 - u_time * 0.7);',
      '  v += sin((p.x + p.y) * 0.7 + u_time * 1.3);',
      '  float t = 0.5 + 0.5 * sin(v * 1.5);',
      '  vec3 a = vec3(0.49, 0.36, 1.0);',
      '  gl_FragColor = vec4(mix(a, u_color, t), 1.0);',
      '}',
    ].join('\n'),

    stripes: [
      'precision mediump float;',
      'varying vec2 v_uv;',
      'uniform vec3 u_color;',
      'uniform float u_time;',
      'void main() {',
      '  float s = 0.5 + 0.5 * sin((v_uv.x + v_uv.y * 0.35) * 40.0 + u_time * 2.0);',
      '  vec3 bg = vec3(0.04, 0.07, 0.14);',
      '  gl_FragColor = vec4(mix(bg, u_color, smoothstep(0.45, 0.55, s)), 1.0);',
      '}',
    ].join('\n'),
  };

  var FS_PRESET_OPTIONS = [
    { value: 'solid', label: '纯色 solid' },
    { value: 'gradient', label: '渐变 gradient' },
    { value: 'circle', label: '圆 SDF circle' },
    { value: 'checker', label: '棋盘 checker' },
    { value: 'plasma', label: '动态等离子 plasma' },
    { value: 'stripes', label: '条纹 stripes' },
  ];

  // Vertex-shader demo: a quad with per-vertex colors.
  var VS_DEMO_VS = [
    'attribute vec2 a_pos;',
    'attribute vec3 a_color;',
    'uniform vec2 u_offset;',
    'uniform float u_scale;',
    'varying vec3 v_color;',
    'void main() {',
    '  gl_Position = vec4(a_pos * u_scale + u_offset, 0.0, 1.0);',
    '  v_color = a_color;',
    '}',
  ].join('\n');

  var VS_DEMO_FS = [
    'precision mediump float;',
    'varying vec3 v_color;',
    'uniform vec3 u_tint;',
    'uniform bool u_useVarying;',
    'void main() {',
    '  vec3 c = u_tint;',
    '  if (u_useVarying) c = v_color;',
    '  gl_FragColor = vec4(c, 1.0);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Three-backend versions (WebGPU / WebGL2 / WebGL1) for the teaching blocks.
  // The live demos keep using the GLSL ES 1.00 sources above.
  // ---------------------------------------------------------------------------

  // Live editor: fixed fullscreen vertex shader + plasma fragment shader.
  var EDITOR_FS_WGSL = `struct Uniforms {
  color: vec4<f32>,
  time: f32,
  aspect: f32,
  radius: f32,
  _pad: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  let p = vec2<f32>(in.uv.x * u.aspect, in.uv.y) * 6.0;
  var v = sin(p.x + u.time) + sin(p.y * 1.3 - u.time * 0.7);
  v += sin((p.x + p.y) * 0.7 + u.time * 1.3);
  let t = 0.5 + 0.5 * sin(v * 1.5);
  let a = vec3<f32>(0.49, 0.36, 1.0);
  return vec4<f32>(mix(a, u.color.rgb, t), 1.0);
}`;

  var EDITOR_FS_GLSL3 = `#version 300 es
precision mediump float;

in vec2 v_uv;
uniform vec3 u_color;
uniform float u_time;
uniform float u_aspect;
out vec4 fragColor;

void main() {
  vec2 p = vec2(v_uv.x * u_aspect, v_uv.y) * 6.0;
  float v = sin(p.x + u_time) + sin(p.y * 1.3 - u_time * 0.7);
  v += sin((p.x + p.y) * 0.7 + u_time * 1.3);
  float t = 0.5 + 0.5 * sin(v * 1.5);
  vec3 a = vec3(0.49, 0.36, 1.0);
  fragColor = vec4(mix(a, u_color, t), 1.0);
}`;

  var EDITOR_FS_GLSL1 = FS_PRESETS.plasma;

  // Demo B: uniform transform + varying interpolation.
  var VS_DEMO_WGSL = `struct Uniforms {
  offset: vec2<f32>,
  scale: f32,
  useVarying: f32,
  tint: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: Uniforms;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) color: vec3<f32>,
};

@vertex
fn vs_main(
  @location(0) a_pos: vec2<f32>,
  @location(1) a_color: vec3<f32>
) -> VSOut {
  var out: VSOut;
  out.pos = vec4<f32>(a_pos * u.scale + u.offset, 0.0, 1.0);
  out.color = a_color;
  return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  var c = u.tint.rgb;
  if (u.useVarying > 0.5) {
    c = in.color;
  }
  return vec4<f32>(c, 1.0);
}`;

  var VS_DEMO_GLSL3 = `#version 300 es
// Vertex shader
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec3 a_color;
uniform vec2 u_offset;
uniform float u_scale;
out vec3 v_color;
void main() {
  gl_Position = vec4(a_pos * u_scale + u_offset, 0.0, 1.0);
  v_color = a_color;
}

// ---- fragment shader (separate shader object) ----
#version 300 es
precision mediump float;
in vec3 v_color;
uniform vec3 u_tint;
uniform bool u_useVarying;
out vec4 fragColor;
void main() {
  vec3 c = u_tint;
  if (u_useVarying) c = v_color;
  fragColor = vec4(c, 1.0);
}`;

  var VS_DEMO_GLSL1 = '// Vertex shader\n' + VS_DEMO_VS + '\n\n// ---- fragment shader (separate shader object) ----\n' + VS_DEMO_FS;

  // gfx default vertex + fragment pair (simplified teaching version).
  // Mirrors the current single `Uniforms` block, 4 texture slots with one
  // sampler each, flat texture index and textureSampleGrad in gpu/shaders.ts.
  var GFX_DEFAULT_WGSL = `struct Uniforms {
  view: mat4x4<f32>,
  projection: mat4x4<f32>,
  lightDir: vec3<f32>,
  ambient: vec3<f32>,
  useTexture: f32,
  useLighting: f32,
  useShadow: f32,
  skipTonemap: f32,
  alphaCutoff: f32,
  shadowMatrix: mat4x4<f32>,
  fogColor: vec3<f32>,
  fogDensity: f32,
  useFog: f32,
  fogPost: f32,
  srgbOut: f32,
  ground: vec3<f32>,
  sun: f32,
  useTonemap: f32,
  speckleStrength: f32,
};

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var u_tex0: texture_2d<f32>;
// ... u_tex1..3 (bindings 2..4), u_sampler0 (5), u_sampler1..3 (8..10)
@group(0) @binding(5) var u_sampler0: sampler;
@group(0) @binding(6) var u_shadowMap: texture_2d<f32>;
@group(0) @binding(7) var u_speckle: texture_2d<f32>;
// ... u_speckleSampler (11)

struct VsIn {
  @location(0) position: vec3<f32>,
  @location(1) color: vec4<f32>,
  @location(2) texCoord: vec2<f32>,
  @location(3) normal: vec3<f32>,
  @location(4) texIndex: f32,
};
struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) color: vec4<f32>,
  @location(1) texCoord: vec2<f32>,
  @location(2) normal: vec3<f32>,
  @location(3) worldPos: vec3<f32>,
  @location(4) fogDepth: f32,
  @location(5) @interpolate(flat) texIdx: i32,
};

@vertex
fn vs_main(in: VsIn) -> VsOut {
  var out: VsOut;
  let viewPos = u.view * vec4<f32>(in.position, 1.0);
  out.position = u.projection * viewPos;
  out.color = in.color;
  out.texCoord = in.texCoord;
  out.normal = in.normal;
  out.worldPos = in.position;          // a_position is already world space
  out.fogDepth = -viewPos.z;
  out.texIdx = i32(in.texIndex);
  return out;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let dx = dpdx(in.texCoord);
  let dy = dpdy(in.texCoord);
  var base = vec4<f32>(1.0);
  if (u.useTexture > 0.5) {
    if (in.texIdx == 0) {
      base = textureSampleGrad(u_tex0, u_sampler0, in.texCoord, dx, dy);
    }
    // ... 1..3: constant-index chain selects u_tex1..3 / u_sampler1..3
  }
  var color = base.rgb * in.color.rgb;
  let alpha = base.a * in.color.a;
  // ... alpha cutoff / speckle / shadow (textureLoad 3x3 PCF) /
  //     hemisphere lighting / fog (pre or post) /
  //     ACES (before clamp) + output transfer (srgbOut ? piecewise : 1/1.15)
  return vec4<f32>(color, alpha);
}`;

  var GFX_DEFAULT_GLSL3 = `#version 300 es
// Vertex shader
in vec3 a_position;
in vec4 a_color;
in vec2 a_texCoord;
in vec3 a_normal;
in float a_texIndex;

layout(std140) uniform Frame {
  mat4 u_view;
  mat4 u_projection;
};

out vec4 v_color;
out vec2 v_texCoord;
out vec3 v_normal;
out vec3 v_worldPos;
out float v_fogDepth;
flat out int v_texIdx;

void main() {
  vec4 viewPos = u_view * vec4(a_position, 1.0);
  gl_Position = u_projection * viewPos;
  v_color = a_color;
  v_texCoord = a_texCoord;
  v_normal = a_normal;
  v_worldPos = a_position;             // a_position is already world space
  v_fogDepth = -viewPos.z;
  v_texIdx = int(a_texIndex);
}

// ---- fragment shader (separate shader object) ----
#version 300 es
precision mediump float;

in vec4 v_color;
in vec2 v_texCoord;
in vec3 v_normal;
in vec3 v_worldPos;
in float v_fogDepth;
flat in int v_texIdx;

uniform sampler2D u_tex[4];
uniform bool u_useTexture;
uniform bool u_useLighting;
uniform vec3 u_lightDir;
uniform vec3 u_ambient;
uniform vec3 u_ground;
uniform float u_sun;
// ... fog / shadow / speckle uniforms
uniform int u_useTonemap;              // 0 none, 1 ACES, 2 linear HDR
uniform bool u_srgbOut;
uniform float u_alphaCutoff;

out vec4 fragColor;

void main() {
  vec4 base;
  if (u_useTexture) {
    // GLSL ES forbids dynamic sampler-array indexing — unrolled chain.
    if (v_texIdx == 0) base = texture(u_tex[0], v_texCoord);
    else if (v_texIdx == 1) base = texture(u_tex[1], v_texCoord);
    else if (v_texIdx == 2) base = texture(u_tex[2], v_texCoord);
    else base = texture(u_tex[3], v_texCoord);
  } else {
    base = vec4(1.0);
  }
  vec3 color = base.rgb * v_color.rgb;
  float alpha = base.a * v_color.a;
  if (u_alphaCutoff > 0.0 && alpha < u_alphaCutoff) discard;
  // ... speckle / shadow / hemisphere lighting / fog / tonemap + transfer
  fragColor = vec4(color, alpha);
}`;

  var GFX_DEFAULT_GLSL1 = `// Vertex shader
attribute vec3 a_position;
attribute vec4 a_color;
attribute vec2 a_texCoord;
attribute vec3 a_normal;

uniform mat4 u_view;
uniform mat4 u_projection;

varying vec4 v_color;
varying vec2 v_texCoord;
varying vec3 v_normal;
varying vec3 v_worldPos;
varying float v_fogDepth;

void main() {
  vec4 viewPos = u_view * vec4(a_position, 1.0);
  gl_Position = u_projection * viewPos;
  v_color = a_color;
  v_texCoord = a_texCoord;
  v_normal = a_normal;
  v_worldPos = a_position;             // a_position is already world space
  v_fogDepth = -viewPos.z;
}

// ---- fragment shader (separate shader object) ----
precision mediump float;

varying vec4 v_color;
varying vec2 v_texCoord;
varying vec3 v_normal;
varying vec3 v_worldPos;
varying float v_fogDepth;

uniform sampler2D u_texture;
uniform bool u_useTexture;
uniform bool u_useLighting;
uniform vec3 u_lightDir;
uniform vec3 u_ambient;
uniform vec3 u_ground;
uniform float u_sun;
// ... fog / shadow / speckle uniforms
uniform bool u_skipTonemap;
uniform int u_useTonemap;              // 0 none, 1 ACES, 2 linear HDR
uniform bool u_srgbOut;
uniform float u_alphaCutoff;

void main() {
  vec4 base = u_useTexture ? texture2D(u_texture, v_texCoord) : vec4(1.0);
  vec3 color = base.rgb * v_color.rgb;
  float alpha = base.a * v_color.a;
  if (u_alphaCutoff > 0.0 && alpha < u_alphaCutoff) discard;
  // ... speckle / shadow / hemisphere lighting / fog / tonemap + transfer
  gl_FragColor = vec4(color, alpha);
}`;

  T.registerChapter({
    id: 'shaders',
    num: '07',
    group: '渲染',
    title: '着色器：GPU 上的两个小程序',
    subtitle: '顶点着色器决定“顶点去哪”，片元着色器决定“像素什么颜色”。WebGL 用 GLSL、WebGPU 用 WGSL 编写，由 gfx 编译并绑定 uniform。',

    render: function () {
      return (
        '<style>' +
        '#ch-shaders .shader-note code { overflow-wrap: anywhere; word-break: break-word; }' +
        '@media (max-width: 640px) {' +
        '  #ch-shaders .ch05-fs-editor { min-height: 150px !important; font-size: 12px !important; padding: 8px 10px !important; }' +
        '  #ch-shaders .ch05-fs-error { font-size: 11px !important; padding: 7px 9px !important; }' +
        '}' +
        '</style>' +
        '<div class="prose">' +
        '<p>到目前为止，我们一直在 CPU 上搬顶点、算矩阵。真正把这些数字变成屏幕像素的，是 GPU 上的两个可编程阶段：<strong>顶点着色器</strong>（vertex shader，每个顶点跑一次的小程序）和<strong>片元着色器</strong>（fragment shader，每个片元跑一次的小程序；片元可以理解为“候选像素”）。这是现代图形 API 的通用模型：WebGL 1.0 / 2.0 使用 <strong>GLSL ES</strong>（OpenGL Shading Language，OpenGL 着色语言）1.00 / 3.00，WebGPU 使用 <strong>WGSL</strong>（WebGPU Shading Language）；着色器在初始化时编译、链接成 program / pipeline（着色器程序），之后每次 <strong>draw call</strong>（一次绘制命令）绑定 uniform 并执行。</p>' +
        '<p>可以把它们想成流水线上的两道工序：</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">术语速查（先看这里）</div>' +
        '<p><strong>VBO</strong>（Vertex Buffer Object，顶点缓冲对象）：显存里存顶点数据的一块内存。<strong>attribute</strong>（顶点属性）：从 VBO 里按顶点读出的输入，比如位置、颜色、UV（纹理坐标）。<strong>uniform</strong>（统一变量）：一次 draw call 里所有顶点/片元共享的常量，由 CPU 设置。<strong>varying</strong>（插值变量）：顶点着色器写给片元着色器的值，光栅化时在三角形内插值。<strong>光栅化</strong>（rasterization）：把三角形变成一个个片元的过程。<strong>NDC</strong>（Normalized Device Coordinates，归一化设备坐标）：裁剪空间除以 w 之后的 <code>[-1, 1]</code> 坐标。<strong>UBO</strong>（Uniform Buffer Object，统一缓冲对象）：把多个 uniform 打包成一块缓冲一次上传。</p>' +
        '</div>' +
        '</div>' +

        '<div class="diagram">' +
        '<svg viewBox="0 0 820 150" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="着色器流水线">' +
        '<defs><marker id="ch05-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#8fa3c4"/></marker></defs>' +
        '<rect x="8" y="45" width="120" height="60" rx="10" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0"/>' +
        '<text x="68" y="70" text-anchor="middle" fill="#dbe8ff" font-size="12.5" font-weight="600">顶点缓冲 VBO</text>' +
        '<text x="68" y="88" text-anchor="middle" fill="#8fa3c4" font-size="10.5">attribute 数据</text>' +
        '<line x1="132" y1="75" x2="166" y2="75" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-arrow)"/>' +
        '<rect x="170" y="35" width="160" height="80" rx="10" fill="rgba(124,92,255,0.10)" stroke="#7c5cff"/>' +
        '<text x="250" y="60" text-anchor="middle" fill="#dbe8ff" font-size="12.5" font-weight="600">顶点着色器</text>' +
        '<text x="250" y="78" text-anchor="middle" fill="#8fa3c4" font-size="10.5">每个顶点执行一次</text>' +
        '<text x="250" y="96" text-anchor="middle" fill="#c9b8ff" font-size="10.5" font-family="monospace">写 gl_Position + varying</text>' +
        '<line x1="334" y1="75" x2="368" y2="75" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-arrow)"/>' +
        '<rect x="372" y="45" width="130" height="60" rx="10" fill="rgba(255,183,3,0.08)" stroke="#ffb703"/>' +
        '<text x="437" y="70" text-anchor="middle" fill="#dbe8ff" font-size="12.5" font-weight="600">光栅化</text>' +
        '<text x="437" y="88" text-anchor="middle" fill="#8fa3c4" font-size="10.5">varying 重心插值</text>' +
        '<line x1="506" y1="75" x2="540" y2="75" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-arrow)"/>' +
        '<rect x="544" y="35" width="160" height="80" rx="10" fill="rgba(255,183,3,0.10)" stroke="#ffb703"/>' +
        '<text x="624" y="60" text-anchor="middle" fill="#dbe8ff" font-size="12.5" font-weight="600">片元着色器</text>' +
        '<text x="624" y="78" text-anchor="middle" fill="#8fa3c4" font-size="10.5">每个片元执行一次</text>' +
        '<text x="624" y="96" text-anchor="middle" fill="#ffd98a" font-size="10.5" font-family="monospace">写 gl_FragColor / out</text>' +
        '<line x1="708" y1="75" x2="742" y2="75" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-arrow)"/>' +
        '<rect x="746" y="45" width="66" height="60" rx="10" fill="rgba(61,220,151,0.08)" stroke="#3ddc97"/>' +
        '<text x="779" y="70" text-anchor="middle" fill="#dbe8ff" font-size="12.5" font-weight="600">帧缓冲</text>' +
        '<text x="779" y="88" text-anchor="middle" fill="#8fa3c4" font-size="10.5">像素</text>' +
        '</svg>' +
        '<div class="diagram-caption">顶点缓冲 → 顶点着色器 → 光栅化（varying 插值）→ 片元着色器 → 帧缓冲</div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>三个角色：attribute、uniform、varying</h3>' +
        '<p>GLSL ES 1.00 里最容易混淆的是这三种变量。它们的区别在于<strong>“谁提供数据”</strong>和<strong>“多久变一次”</strong>。注意 <code>attribute</code> / <code>varying</code> 是 GLSL ES 1.00 的写法；GLSL ES 3.00 用 <code>in</code> / <code>out</code>，WGSL 用 <code>@location(n)</code> 和结构体成员来表达同样的角色：</p>' +
        '</div>' +
        '<div class="grid-3">' +
        '<div class="card"><div class="card-tag">attribute</div><h4>逐顶点输入</h4><p>来自顶点缓冲（VBO），每个顶点一份。比如位置 <code>a_position</code>、颜色 <code>a_color</code>、UV <code>a_texCoord</code>。GLSL ES 1.00 只能在顶点着色器里声明；GLSL ES 3.00 的顶点输入用 <code>in</code>，WGSL 用 <code>@location(n)</code>。</p></div>' +
        '<div class="card"><div class="card-tag">uniform</div><h4>每次 draw 共享</h4><p>整个 draw call 期间不变，由 CPU 设置。比如投影矩阵 <code>u_projection</code>、时间 <code>u_time</code>、颜色 <code>u_color</code>。两个着色器都能读。GLSL 用 <code>gl.uniform*</code> 设置；WGSL 把 uniform 放进 uniform buffer，用 <code>@group(g) @binding(b)</code> 绑定。</p></div>' +
        '<div class="card"><div class="card-tag">varying</div><h4>顶点 → 片元</h4><p>顶点着色器写、片元着色器读。光栅化时，GPU 会在三角形三个顶点之间做<strong>重心插值</strong>，所以每个片元拿到的是“插值后的值”。GLSL ES 1.00 叫 <code>varying</code>；GLSL ES 3.00 用 <code>out</code>（顶点）/ <code>in</code>（片元）；WGSL 用 <code>@location(n)</code> 结构体成员，默认透视校正插值，可用 <code>@interpolate(flat)</code> 关闭插值。</p></div>' +
        '</div>' +
        '<div class="prose">' +
        '<p>把这三个角色放进一次真实的 draw call 里看：一个三角形有 3 个顶点，顶点着色器只跑 3 次；光栅化后三角形覆盖 N 个片元，片元着色器要跑 N 次。attribute 只在顶点着色器里逐顶点读入，varying 在光栅化时被插值，uniform 则在整个 draw call 期间对两个阶段都是同一个值。</p>' +
        '</div>' +
        '<div class="diagram">' +
        '<svg viewBox="0 0 820 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="着色器执行：逐顶点与逐片元">' +
        '<defs>' +
        '<marker id="ch05-exec-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#8fa3c4"/></marker>' +
        '<marker id="ch05-exec-arrow-u" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#7c5cff"/></marker>' +
        '</defs>' +
        '<rect x="8" y="34" width="132" height="76" rx="10" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0"/>' +
        '<text x="74" y="56" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">顶点缓冲 VBO</text>' +
        '<text x="74" y="74" text-anchor="middle" fill="#8fa3c4" font-size="10">3 个顶点</text>' +
        '<text x="74" y="90" text-anchor="middle" fill="#c9d7ee" font-size="10" font-family="monospace">pos + color</text>' +
        '<text x="74" y="104" text-anchor="middle" fill="#8fa3c4" font-size="9.5">attribute 逐顶点</text>' +
        '<line x1="144" y1="72" x2="176" y2="72" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-exec-arrow)"/>' +
        '<text x="160" y="62" text-anchor="middle" fill="#8fa3c4" font-size="9">attribute</text>' +
        '<rect x="180" y="24" width="176" height="96" rx="10" fill="rgba(124,92,255,0.10)" stroke="#7c5cff"/>' +
        '<text x="268" y="46" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">顶点着色器</text>' +
        '<text x="268" y="64" text-anchor="middle" fill="#c9b8ff" font-size="10">每个顶点执行 1 次</text>' +
        '<text x="268" y="80" text-anchor="middle" fill="#c9b8ff" font-size="10">共 3 次</text>' +
        '<text x="268" y="98" text-anchor="middle" fill="#8fa3c4" font-size="9.5" font-family="monospace">gl_Position = ...</text>' +
        '<text x="268" y="112" text-anchor="middle" fill="#8fa3c4" font-size="9.5" font-family="monospace">v_color = a_color</text>' +
        '<line x1="360" y1="72" x2="392" y2="72" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-exec-arrow)"/>' +
        '<text x="376" y="62" text-anchor="middle" fill="#8fa3c4" font-size="9">varying</text>' +
        '<rect x="396" y="34" width="156" height="76" rx="10" fill="rgba(255,183,3,0.08)" stroke="#ffb703"/>' +
        '<text x="474" y="56" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">光栅化</text>' +
        '<text x="474" y="74" text-anchor="middle" fill="#8fa3c4" font-size="10">重心插值</text>' +
        '<text x="474" y="90" text-anchor="middle" fill="#ffd98a" font-size="9.5" font-family="monospace">v_color = Σ wᵢ·cᵢ</text>' +
        '<text x="474" y="104" text-anchor="middle" fill="#8fa3c4" font-size="9.5">每个片元一组权重</text>' +
        '<line x1="556" y1="72" x2="588" y2="72" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-exec-arrow)"/>' +
        '<text x="572" y="62" text-anchor="middle" fill="#8fa3c4" font-size="9">插值后</text>' +
        '<rect x="592" y="24" width="164" height="96" rx="10" fill="rgba(255,183,3,0.10)" stroke="#ffb703"/>' +
        '<text x="674" y="46" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">片元着色器</text>' +
        '<text x="674" y="64" text-anchor="middle" fill="#ffd98a" font-size="10">每个片元执行 1 次</text>' +
        '<text x="674" y="80" text-anchor="middle" fill="#ffd98a" font-size="10">共 N 次</text>' +
        '<text x="674" y="98" text-anchor="middle" fill="#8fa3c4" font-size="9.5" font-family="monospace">gl_FragColor = ...</text>' +
        '<text x="674" y="112" text-anchor="middle" fill="#8fa3c4" font-size="9.5" font-family="monospace">out vec4 / @location(0)</text>' +
        '<line x1="760" y1="72" x2="784" y2="72" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-exec-arrow)"/>' +
        '<rect x="788" y="44" width="28" height="56" rx="6" fill="rgba(61,220,151,0.08)" stroke="#3ddc97"/>' +
        '<text x="802" y="72" text-anchor="middle" fill="#dbe8ff" font-size="9" font-weight="600">FB</text>' +
        '<text x="802" y="112" text-anchor="middle" fill="#8fa3c4" font-size="9">帧缓冲</text>' +
        '<rect x="250" y="168" width="320" height="58" rx="10" fill="rgba(124,92,255,0.08)" stroke="#7c5cff" stroke-dasharray="4 3"/>' +
        '<text x="410" y="190" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">uniform（每次 draw 共享）</text>' +
        '<text x="410" y="208" text-anchor="middle" fill="#c9b8ff" font-size="10" font-family="monospace">u_projection · u_view · u_color · u_time</text>' +
        '<line x1="300" y1="168" x2="268" y2="124" stroke="#7c5cff" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#ch05-exec-arrow-u)"/>' +
        '<line x1="520" y1="168" x2="674" y2="124" stroke="#7c5cff" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#ch05-exec-arrow-u)"/>' +
        '<text x="410" y="244" text-anchor="middle" fill="#8fa3c4" font-size="9.5">uniform 不随顶点/片元变化：整个 draw call 期间是同一个值</text>' +
        '</svg>' +
        '<div class="diagram-caption">attribute 逐顶点进入顶点着色器；varying 经光栅化重心插值后进入片元着色器；uniform 同时供给两个阶段</div>' +
        '</div>' +
        '<div class="prose">' +
        '<p>顶点着色器必须输出<strong>裁剪空间</strong>坐标：GLSL 写 <code>gl_Position</code>，WGSL 写 <code>@builtin(position)</code>。GPU 在裁剪后做<strong>透视除法</strong>（<code>xyz / w</code>）得到 NDC。标准约定：WebGL / OpenGL 的 NDC 是 <code>x, y, z ∈ [-1, 1]</code>；WebGPU 的 NDC 是 <code>x, y ∈ [-1, 1]</code>、<code>z ∈ [0, 1]</code>。gfx 的 GL 后端使用 [-1, 1]；WebGPU 后端按 [0, 1] 的约定适配投影/深度。</p>' +
        '<p>片元着色器必须输出颜色：GLSL ES 1.00 写 <code>gl_FragColor</code>，GLSL ES 3.00 写自定义的 <code>out vec4</code>，WGSL 用 <code>@fragment</code> 返回 <code>@location(0) vec4&lt;f32&gt;</code>。GLSL ES 3.00 已移除 <code>gl_FragColor</code>；<code>discard</code> 在三个后端里都可用。</p>' +
        '<div class="formula">' +
        '<span class="hl">gl_Position</span> = u_projection * u_view * vec4(a_position, 1.0);<br />' +
        '<span class="hl2">gl_FragColor</span> = v_color * texture2D(u_texture, v_texCoord);<br />' +
        '<span class="hl">@builtin(position)</span> = frame.projection * frame.view * vec4&lt;f32&gt;(position, 1.0);' +
        '</div>' +
        '<p>精度限定符是 GLSL ES 的标准要求：片元着色器<strong>没有默认浮点精度</strong>，所以开头必须写 <code>precision mediump float;</code>（或 <code>highp</code> / <code>lowp</code>）；顶点着色器默认是 <code>highp</code>。WGSL 没有精度限定符，<code>f32</code> 就是 32 位浮点。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>着色器是怎么“编译”出来的</h3>' +
        '<p>着色器源码不是直接交给 GPU 执行的：WebGL 先把源码编译成 shader 对象，再把顶点 / 片元两个 shader 链接成 program，之后每次 draw 前 <code>useProgram</code> 并设置 uniform。编译和链接是初始化时的一次性开销；实时编辑器每次改完代码重新编译，走的就是这条管线。</p>' +
        '</div>' +
        '<div class="diagram">' +
        '<svg viewBox="0 0 820 220" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="着色器编译管线">' +
        '<defs><marker id="ch05-comp-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#8fa3c4"/></marker></defs>' +
        '<rect x="8" y="34" width="118" height="72" rx="10" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0"/>' +
        '<text x="67" y="56" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">GLSL 源码</text>' +
        '<text x="67" y="74" text-anchor="middle" fill="#8fa3c4" font-size="10">vertex + fragment</text>' +
        '<text x="67" y="90" text-anchor="middle" fill="#8fa3c4" font-size="9.5">字符串</text>' +
        '<line x1="130" y1="70" x2="158" y2="70" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-comp-arrow)"/>' +
        '<rect x="162" y="24" width="160" height="92" rx="10" fill="rgba(124,92,255,0.10)" stroke="#7c5cff"/>' +
        '<text x="242" y="46" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">compileShader</text>' +
        '<text x="242" y="64" text-anchor="middle" fill="#c9b8ff" font-size="9.5" font-family="monospace">gl.createShader</text>' +
        '<text x="242" y="78" text-anchor="middle" fill="#c9b8ff" font-size="9.5" font-family="monospace">gl.shaderSource</text>' +
        '<text x="242" y="92" text-anchor="middle" fill="#c9b8ff" font-size="9.5" font-family="monospace">gl.compileShader</text>' +
        '<text x="242" y="108" text-anchor="middle" fill="#8fa3c4" font-size="9.5">→ shader 对象</text>' +
        '<line x1="326" y1="70" x2="354" y2="70" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-comp-arrow)"/>' +
        '<rect x="358" y="24" width="170" height="92" rx="10" fill="rgba(124,92,255,0.10)" stroke="#7c5cff"/>' +
        '<text x="443" y="46" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">linkProgram</text>' +
        '<text x="443" y="64" text-anchor="middle" fill="#c9b8ff" font-size="9.5" font-family="monospace">gl.createProgram</text>' +
        '<text x="443" y="78" text-anchor="middle" fill="#c9b8ff" font-size="9.5" font-family="monospace">gl.attachShader ×2</text>' +
        '<text x="443" y="92" text-anchor="middle" fill="#c9b8ff" font-size="9.5" font-family="monospace">gl.linkProgram</text>' +
        '<text x="443" y="108" text-anchor="middle" fill="#8fa3c4" font-size="9.5">→ program</text>' +
        '<line x1="532" y1="70" x2="560" y2="70" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-comp-arrow)"/>' +
        '<rect x="564" y="34" width="112" height="72" rx="10" fill="rgba(61,220,151,0.08)" stroke="#3ddc97"/>' +
        '<text x="620" y="56" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">useProgram</text>' +
        '<text x="620" y="74" text-anchor="middle" fill="#8fa3c4" font-size="10">当前 program</text>' +
        '<text x="620" y="90" text-anchor="middle" fill="#8fa3c4" font-size="9.5">每次 draw 前</text>' +
        '<line x1="680" y1="70" x2="708" y2="70" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch05-comp-arrow)"/>' +
        '<rect x="712" y="34" width="100" height="72" rx="10" fill="rgba(255,183,3,0.08)" stroke="#ffb703"/>' +
        '<text x="762" y="56" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">uniform + draw</text>' +
        '<text x="762" y="74" text-anchor="middle" fill="#ffd98a" font-size="9.5" font-family="monospace">gl.uniform*</text>' +
        '<text x="762" y="90" text-anchor="middle" fill="#ffd98a" font-size="9.5" font-family="monospace">gl.drawArrays</text>' +
        '<rect x="162" y="140" width="160" height="44" rx="8" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b"/>' +
        '<text x="242" y="158" text-anchor="middle" fill="#ff6b6b" font-size="10" font-weight="600">编译错误</text>' +
        '<text x="242" y="174" text-anchor="middle" fill="#ffb3b3" font-size="9.5" font-family="monospace">getShaderInfoLog</text>' +
        '<line x1="242" y1="140" x2="242" y2="120" stroke="#ff6b6b" stroke-width="1" stroke-dasharray="3 3"/>' +
        '<rect x="358" y="140" width="170" height="44" rx="8" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b"/>' +
        '<text x="443" y="158" text-anchor="middle" fill="#ff6b6b" font-size="10" font-weight="600">链接错误</text>' +
        '<text x="443" y="174" text-anchor="middle" fill="#ffb3b3" font-size="9.5" font-family="monospace">getProgramInfoLog</text>' +
        '<line x1="443" y1="140" x2="443" y2="120" stroke="#ff6b6b" stroke-width="1" stroke-dasharray="3 3"/>' +
        '<text x="410" y="208" text-anchor="middle" fill="#8fa3c4" font-size="9.5">gfx 的 ShaderProgram.compile() 封装了 compile + link；失败时保留旧 program（实时编辑器就是这样）</text>' +
        '</svg>' +
        '<div class="diagram-caption">源码 → compileShader → linkProgram → program → useProgram → 设置 uniform → draw</div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：看一次 draw call 流过整条流水线</h3>' +
        '<p>下面把一次 draw call 拆成 5 个阶段做成动画：<strong>VBO</strong> 里的 3 个顶点 → <strong>顶点着色器</strong>（跑 3 次）→ <strong>光栅化</strong>（把三角形拆成片元）→ <strong>片元着色器</strong>（每个片元跑一次）→ <strong>帧缓冲</strong>（最终像素）。点“播放/暂停”或“单步”观察数据包停在哪一步，下方读数会同步显示当前阶段和计数。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>着色器流水线：一个三角形从 VBO 到屏幕</h3><span class="demo-hint">Canvas 2D · 可暂停 / 单步</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch05-pipe-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>数据包依次经过 VBO → 顶点着色器 → 光栅化 → 片元着色器 → 帧缓冲</span><span id="ch05-pipe-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch05-pipe-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch05-pipe-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：改片元着色器，看像素变化</h3>' +
        '<p>下面的画布用一个固定的顶点着色器画了一个覆盖全屏的四边形，把裁剪空间坐标映射成 <code>v_uv</code>（本演示约定左下角 <code>(0,0)</code>、右上角 <code>(1,1)</code>；这是演示的约定，不是 WebGL 的强制规定）。你只需要编辑片元着色器：停止输入约 300ms 后会自动重新编译；如果编译失败，画布会保留上一次成功的程序，并在下方用红色显示编译日志。</p>' +
        '<p>纹理坐标的原点约定因 API 而异：OpenGL / WebGL 的纹理坐标 <code>(0,0)</code> 在左下角（v 向上），WebGPU 的纹理坐标 <code>(0,0)</code> 在左上角（v 向下），而图片本身的像素原点在左上角。WebGL 上传图片时默认不翻转（<code>UNPACK_FLIP_Y_WEBGL</code> 为 false），所以 <code>texImage2D</code> 后图片的第一行（顶部）落在 v=0 处——gfx 的 billboard（始终朝向相机的面片）组件就按这个事实把世界顶部映射到 v=0（见 <code>packages/gfx/src/components/3d/primitives/billboard.ts</code> 的注释）。WebGPU 用 <code>copyExternalImageToTexture</code> 上传图片，纹理坐标原点在左上角，与图片一致；从 WebGL 移植带纹理的着色器时，通常要翻转 v 或调整 UV。</p>' +
        '<p>可用的 uniform：<code>u_time</code>（已乘以时间倍率）、<code>u_color</code>（颜色选择器）、<code>u_radius</code>（半径滑块）、<code>u_aspect</code>（画布宽高比）。试试把 <code>u_color</code> 换成 <code>vec3(1.0, 0.72, 0.01)</code>，或者用 <code>sin(u_time)</code> 让颜色呼吸。</p>' +
        '</div>' +
        T.shaderTabs({
          title: '实时编辑器：plasma 片元着色器（三后端对照）',
          webgpu: EDITOR_FS_WGSL,
          webgl2: EDITOR_FS_GLSL3,
          webgl1: EDITOR_FS_GLSL1,
          note:
            '<strong>实时演示用的是 WebGL1 版本（GLSL ES 1.00）</strong>，由 <code>T.gl.create</code> 在 WebGL2 / WebGL1 上运行；编辑器里的 textarea 只接受 GLSL ES 1.00。' +
            'WebGL2 版本把 <code>varying</code> 换成 <code>in</code>、<code>gl_FragColor</code> 换成 <code>out vec4 fragColor</code>；' +
            'WebGPU 版本用 WGSL，需要 <code>@fragment</code> 入口、<code>@location(0)</code> 输出和 <code>@group(0) @binding(0)</code> 的 uniform buffer，不能直接复用 GLSL 文本。' +
            '固定的全屏顶点着色器在三个后端里语义相同：WebGL1 用 <code>attribute</code>/<code>varying</code>，WebGL2 用 <code>in</code>/<code>out</code>，WGSL 用 <code>@vertex</code> + <code>@builtin(position)</code> + <code>@location(0)</code>。' +
            'WGSL 的 uniform buffer 需要显式布局（这里用 <code>vec4</code> 对齐），布尔值通常打包成 <code>f32</code>/<code>u32</code>。' +
            'NDC z 范围：WebGL / OpenGL 是 [-1, 1]，WebGPU 是 [0, 1]；本演示的顶点着色器直接输出 <code>z = 0</code>，在两种约定下都落在可见范围内。' +
            '纹理坐标原点：WebGL 左下、WebGPU 左上、图片左上；本演示不采样纹理，所以不受影响。',
        }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>片元着色器实验室：改一行，看像素变化</h3><span class="demo-hint">WebGL · 全屏四边形 · 1 draw call</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch05-fs-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>固定顶点着色器 + 可编辑片元着色器</span><span id="ch05-fs-status">编译成功</span></div>' +
        '<textarea id="ch05-fs-editor" class="ch05-fs-editor" spellcheck="false" style="display:block;width:100%;min-height:clamp(150px, 36vh, 210px);margin-top:10px;padding:10px 12px;box-sizing:border-box;background:#080d1a;color:#c9d7ee;border:1px solid var(--border);border-radius:8px;font-family:var(--mono);font-size:12.5px;line-height:1.6;resize:vertical;outline:none;tab-size:2"></textarea>' +
        '<div id="ch05-fs-error" class="ch05-fs-error" style="display:none;margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(255,107,107,0.08);border:1px solid rgba(255,107,107,0.35);color:#ff6b6b;font-family:var(--mono);font-size:11.5px;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5"></div>' +
        '</div>' +
        '<div class="controls" id="ch05-fs-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch05-fs-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：纹理采样——UV 怎么变成颜色？</h3>' +
        '<p>片元着色器里最常见的操作之一是<strong>纹理采样</strong>（texture sampling）：给一个 <strong>UV</strong>（纹理坐标，<code>u</code> 横向、<code>v</code> 纵向，通常都在 <code>[0, 1]</code> 内），从纹理图片里取出对应位置的颜色。GPU 不会只取“最近的一个像素”，而是看采样点落在哪几个<strong>纹素</strong>（texel，纹理里的像素）之间：<strong>最近邻</strong>（nearest）直接取最近的那个，<strong>双线性</strong>（bilinear）把周围 4 个纹素按距离加权平均。拖动 <code>u</code> / <code>v</code> 或打开“自动扫描”，观察采样点、4 个纹素和权重如何变化。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>纹理采样：UV → 纹素 → 颜色</h3><span class="demo-hint">Canvas 2D · nearest vs bilinear</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch05-tex-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>左：4×4 纹理与采样点 · 右：4 个邻近纹素及权重</span><span id="ch05-tex-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch05-tex-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch05-tex-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：顶点着色器与 varying 插值</h3>' +
        '<p>下面这个四边形有 4 个角，每个角带一种颜色（<code>a_color</code> 是 GLSL ES 1.00 的 attribute；GLSL ES 3.00 用 <code>in</code>，WGSL 用 <code>@location(1)</code>）。顶点着色器用两个 uniform——<code>u_offset</code> 和 <code>u_scale</code>——把顶点从局部坐标变换到裁剪空间，同时把颜色写进 varying <code>v_color</code>（GLSL ES 3.00 用 <code>out</code>/<code>in</code>，WGSL 用 <code>@location(0)</code> 结构体成员）。片元着色器可以选择直接使用插值后的 <code>v_color</code>，也可以忽略它、改用 uniform 纯色 <code>u_tint</code>。</p>' +
        '<p>默认插值是透视校正的（perspective-correct）；GLSL ES 3.00 可以用 <code>flat</code> / <code>noperspective</code> 改变插值方式，WGSL 用 <code>@interpolate(flat)</code> 等属性。本演示使用默认插值。</p>' +
        '<p>拖动偏移和缩放，观察 4 个角的 <code>gl_Position</code> 如何一起变化；切换开关，对比“每个片元拿到插值颜色”和“所有片元同一个颜色”。</p>' +
        '</div>' +
        T.shaderTabs({
          title: '顶点着色器 Demo：uniform 变换 + varying 插值（三后端对照）',
          webgpu: VS_DEMO_WGSL,
          webgl2: VS_DEMO_GLSL3,
          webgl1: VS_DEMO_GLSL1,
          note:
            '<strong>实时演示用的是 WebGL1 版本（GLSL ES 1.00）</strong>，在 WebGL2 / WebGL1 上都能运行。' +
            'WebGL2 版本用 <code>#version 300 es</code>、<code>layout(location = ...) in</code>、<code>out vec3 v_color</code> 和 <code>out vec4 fragColor</code>；' +
            'WebGPU 版本用 WGSL，顶点属性通过 <code>@location(0)</code>/<code>@location(1)</code> 声明，<code>u_offset</code>/<code>u_scale</code>/<code>u_tint</code>/<code>u_useVarying</code> 放进一个 uniform buffer（<code>@group(0) @binding(0)</code>），<code>u_useVarying</code> 用 <code>f32</code> 代替 GLSL 的 <code>bool</code>。' +
            '三个版本的插值语义一致：<code>v_color</code> 在光栅化时按重心插值，片元着色器拿到的是插值后的颜色。' +
            'NDC z 范围：WebGL / OpenGL 是 [-1, 1]，WebGPU 是 [0, 1]；本演示输出 <code>z = 0</code>，在两种约定下都可见。',
        }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>顶点着色器：每个顶点算一次，片元再插值</h3><span class="demo-hint">attribute · uniform · varying</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch05-vs-canvas"></canvas>' +
        '<div class="stage-caption"><span>四个顶点各自带颜色；片元着色器拿到的是插值后的 v_color</span><span id="ch05-vs-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch05-vs-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch05-vs-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：顶点属性布局——stride 和 offset 是什么？</h3>' +
        '<p>上面演示里的顶点缓冲把位置和颜色<strong>交错</strong>存在一起：每个顶点 5 个 float（<code>x, y, r, g, b</code>），共 20 字节。GPU 怎么知道 <code>a_pos</code> 和 <code>a_color</code> 各读哪几个字节？靠 <code>vertexAttribPointer</code> 的两个参数：<strong>stride</strong>（步长，相邻两个顶点之间隔多少字节）和 <strong>offset</strong>（偏移，这个属性从顶点开头第几个字节开始）。下面把缓冲画成字节格子，切换“交错 / 分离”布局，看看两个属性各自读哪些格子。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>顶点属性布局：stride 与 offset</h3><span class="demo-hint">Canvas 2D · 字节级可视化</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch05-attr-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>每个格子 = 4 字节（1 个 float）· 高亮的是当前属性读取的格子</span><span id="ch05-attr-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch05-attr-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch05-attr-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：重心插值到底在插什么？</h3>' +
        '<p>光栅化时，GPU 对三角形内的每个片元计算三个重心权重 <code>wA</code>、<code>wB</code>、<code>wC</code>（和为 1），然后用它们混合三个顶点的 varying：<code>v_color = wA * cA + wB * cB + wC * cC</code>。拖动下面的滑块改变权重，观察采样点的位置和插值出来的颜色。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>重心插值：三个顶点颜色如何变成片元颜色</h3><span class="demo-hint">Canvas2D · 逐像素重心坐标</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch05-bary-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>三角形内每个像素都按重心坐标混合三个顶点颜色</span><span id="ch05-bary-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch05-bary-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch05-bary-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>gfx 的真实着色器</h3>' +
        '<p>标准的顶点着色器通常接收模型、视图、投影三个矩阵，计算 <code>gl_Position = projection * view * model * vec4(position, 1.0)</code>。gfx 的实现是：批处理在 CPU 上把每个形状的局部顶点乘上模型矩阵、变换到世界坐标，所以默认顶点着色器收到的 <code>a_position</code> <strong>已经是世界坐标</strong>，只需要再做 view + projection 两次矩阵乘法，然后把颜色、UV、法线、世界坐标和雾深度传给片元着色器。</p>' +
        '</div>' +
        T.shaderTabs({
          title: 'gfx 默认顶点 + 片元着色器（三后端对照）',
          webgpu: GFX_DEFAULT_WGSL,
          webgl2: GFX_DEFAULT_GLSL3,
          webgl1: GFX_DEFAULT_GLSL1,
          note:
            '<strong>源码对照：</strong>gfx 实际使用的 WebGL1 版本在 <code>packages/gfx/src/renderer/gl/shader.ts</code> 的 <code>DEFAULT_VERTEX_SHADER</code> / <code>DEFAULT_FRAGMENT_SHADER</code>，WebGL2 版本是 <code>DEFAULT_VERTEX_SHADER_ES3</code> / <code>DEFAULT_FRAGMENT_SHADER_ES3</code>；WebGPU 版本在 <code>packages/gfx/src/renderer/gpu/shaders.ts</code> 的 <code>DEFAULT_VERTEX_WGSL</code> / <code>DEFAULT_FRAGMENT_WGSL</code>。这里为了三后端对照做了简化，省略了真实的阴影 PCF、speckle、半球光照、雾、ACES tonemap 与输出传递细节（以注释标出）。<br>' +
            '<strong>WebGL1 回退：</strong>WebGL1 的 GLSL ES 1.00 没有 UBO 和 <code>flat</code> varying，也不支持动态采样器数组索引；gfx 的 WebGL1 路径因此退回“一次 draw 一张纹理 + 普通 uniform”（WebGL1 本身支持多个纹理单元，这是 gfx 的分组策略）。分组键仍是 <code>mergedGroupKey</code>，所以 <code>depthWrite</code> / <code>fog</code> / <code>alphaCutoff</code> / <code>speckle</code> / <code>premultiplied</code> / <code>normals</code> 等状态变化会把连续 run 拆开。这是 gfx 的实现策略，不是 WebGL 标准规定。<br>' +
            '<strong>WebGL2：</strong>真实实现把 view/projection 放进 <code>layout(std140) uniform Frame</code> UBO，并用 <code>u_tex[4]</code> + <code>flat out int v_texIdx</code> 让一次 draw 合并最多 4 张纹理（这是 gfx 的实现选择，不是 WebGL2 的固定上限）；片元着色器用常量索引的 <code>if/else</code> 链采样（GLSL ES 禁止动态采样器数组索引）。<br>' +
            '<strong>WebGPU：</strong>用 WGSL 的 <code>@vertex</code>/<code>@fragment</code>、<code>@builtin(position)</code>、<code>@location(n)</code> 和显式 bind group（<code>@group(0) @binding(n)</code>）。默认批量着色器的所有帧 / 逐 draw uniform 合并成单个按 16 字节对齐的 <code>Uniforms</code> 块（<code>FRAME_LAYOUT.byteLength = 304</code>）；4 个纹理槽各自有独立纹理绑定（binding 1..4）和采样器绑定（5、8..11），阴影贴图在 binding 6，speckle 在 binding 7。纹理索引用 <code>@interpolate(flat) i32</code> 传递，导数在统一控制流里用 <code>dpdx</code>/<code>dpdy</code> 取一次，再在分支里调用 <code>textureSampleGrad</code> 选槽位；不可过滤的 <code>r32float</code> 阴影贴图用 <code>textureLoad</code>。注意 WebGPU 的纹理坐标原点在左上角（v=0 在顶部），WebGL 在左下角（v=0 在底部），移植带纹理的着色器时通常要翻转 v。<br>' +
            '<strong>阴影约定：</strong>WebGPU 阴影 pass 的顶点着色器把 GL 约定的光矩阵 clip y 翻转、z 重映射为 <code>p.z * 0.5 + p.w * 0.5</code>；接收端 WGSL 仍用 <code>ndc * 0.5 + 0.5</code>，因此与 GLSL 的 UV / 深度约定一致。<br>' +
            '<strong>NDC z：</strong>WebGL / OpenGL 的 NDC z 是 [-1, 1]，WebGPU 是 [0, 1]。gfx 的 GL 后端使用 [-1, 1]；WebGPU 后端在辅助投影（<code>renderMaterialDrawsTo</code> 的 <code>toWebGpuClipProjection</code>）和阴影 pass 上做 z 重映射，主相机投影矩阵仍由 <code>computeCameraMatrix</code> 生成后按 GL 约定上传。<br>' +
            '<strong>颜色输出：</strong>标准 sRGB 输出使用分段传递函数（线性段 <code>c * 12.92</code>，高段 <code>1.055 * c^(1/2.4) - 0.055</code>，分界点约 0.0031308）。gfx 的默认片元着色器在未设置 <code>colorSpace: \'srgb\'</code> 时使用 <code>pow(color, vec3(1.0 / 1.15))</code> 的近似 gamma 提升；设置 <code>colorSpace: \'srgb\'</code> 后走标准分段曲线（<code>u_srgbOut</code> 分支）。ACES 曲线（<code>u_useTonemap == 1</code>）作用于未 clamp 的非负颜色，随后才 clamp；<code>u_useTonemap == 2</code> 表示线性 HDR 输出，交给后处理管线。',
        }) +

        '<div class="prose">' +
        '<p>下面是 gfx 实际使用的 GLSL ES 1.00 源码（节选），可以和上面的三后端版本对照着看：</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：VBO 里的 <code>a_position</code>（世界坐标）、<code>a_color</code>、<code>a_texCoord</code>、<code>a_normal</code>，以及 CPU 每帧设置的 <code>u_view</code> / <code>u_projection</code> 矩阵。<strong>步骤</strong>：① 用 <code>u_view</code> 把世界坐标变到视图空间；② 用 <code>u_projection</code> 变到裁剪空间写进 <code>gl_Position</code>；③ 把颜色、UV、法线、世界坐标、雾深度原样写进 varying。<strong>输出</strong>：裁剪空间位置 + 交给光栅化插值的 varying。</p>' +
        '</div>' +
        '</div>' +
        T.code(
          "export const DEFAULT_VERTEX_SHADER = `\n" +
          "attribute vec3 a_position;\n" +
          "attribute vec4 a_color;\n" +
          "attribute vec2 a_texCoord;\n" +
          "attribute vec3 a_normal;\n\n" +
          "uniform mat4 u_view;\n" +
          "uniform mat4 u_projection;\n\n" +
          "varying vec4 v_color;\n" +
          "varying vec2 v_texCoord;\n" +
          "varying vec3 v_normal;\n" +
          "varying vec3 v_worldPos;\n" +
          "varying float v_fogDepth;\n\n" +
          "void main() {\n" +
          "  vec4 viewPos = u_view * vec4(a_position, 1.0);\n" +
          "  gl_Position = u_projection * viewPos;\n" +
          "  v_color = a_color;\n" +
          "  v_texCoord = a_texCoord;\n" +
          "  v_normal = a_normal;\n" +
          "  // a_position is in WORLD space (batch pre-transforms on CPU)\n" +
          "  v_worldPos = a_position;\n" +
          "  // FogExp2 uses view-space depth, exactly like three.js.\n" +
          "  v_fogDepth = -viewPos.z;\n" +
          "}\n" +
          "`",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '165-191', title: 'DEFAULT_VERTEX_SHADER' }
        ) +

        '<div class="prose">' +
        '<p>默认片元着色器要重得多：它按 uniform 开关决定是否采样纹理、是否做光照、是否应用雾、阴影和 tonemap（色调映射，把高动态范围亮度压进显示器范围），最后输出 <code>gl_FragColor</code>。下面只保留骨架，省略号处是 speckle / 阴影 / 半球光照 / 雾 / tonemap 的细节。</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：光栅化插值后的 <code>v_color</code> / <code>v_texCoord</code> 等 varying，以及 <code>u_useTexture</code> 等 uniform 开关。<strong>步骤</strong>：① 如果开了纹理，用 <code>texture2D</code> 按 UV 采样，否则用白色；② 纹理颜色乘顶点色得到 <code>color</code>，透明度相乘得到 <code>alpha</code>；③ 省略号处依次做 alpha 裁剪、speckle、阴影、光照、雾、tonemap 与输出传递（可选的 post-fog 在输出传递之后）。<strong>输出</strong>：<code>gl_FragColor</code>（这个片元的最终 RGBA）。</p>' +
        '</div>' +
        '<p><strong>标准与 gfx 的默认值：</strong>标准 sRGB（standard RGB，标准红绿蓝色彩空间）输出使用分段传递函数（线性段 <code>c * 12.92</code>，高段 <code>1.055 * c^(1/2.4) - 0.055</code>，分界点约 0.0031308）。gfx 的默认片元着色器在未设置 <code>colorSpace: \'srgb\'</code> 时使用 <code>pow(color, vec3(1.0 / 1.15))</code> 的近似 gamma（伽马，亮度编码曲线）提升；设置 <code>colorSpace: \'srgb\'</code> 后走标准分段曲线（<code>u_srgbOut</code> 分支）。<code>u_useTonemap</code> 现在是三态整数：0 = 不做曲线、1 = ACES（在 clamp 之前作用于未裁剪的非负颜色）、2 = 线性 HDR（post 负责 tonemap 与输出编码）。这是 gfx 的默认实现选择，不是 sRGB 标准本身。</p>' +
        '</div>' +
        T.code(
          "export const DEFAULT_FRAGMENT_SHADER = `\n" +
          "precision mediump float;\n\n" +
          "varying vec4 v_color;\n" +
          "varying vec2 v_texCoord;\n" +
          "// ... 其余 varying 声明\n\n" +
          "uniform sampler2D u_texture;\n" +
          "uniform bool u_useTexture;\n" +
          "uniform bool u_useLighting;\n" +
          "// ... lighting / fog / shadow / speckle uniforms and u_useTonemap (int)\n\n" +
          "void main() {\n" +
          "  vec4 base = u_useTexture ? texture2D(u_texture, v_texCoord) : vec4(1.0, 1.0, 1.0, 1.0);\n" +
          "  vec3 color = base.rgb * v_color.rgb;\n" +
          "  float alpha = base.a * v_color.a;\n" +
          "  if (u_alphaCutoff > 0.0 && alpha < u_alphaCutoff) discard;\n" +
          "  // ... speckle, shadow, hemisphere lighting, fog, tonemap + transfer\n" +
          "  gl_FragColor = vec4(color, alpha);\n" +
          "}\n" +
          "`",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '197-349（节选）', title: 'DEFAULT_FRAGMENT_SHADER（节选）' }
        ) +

        '<div class="prose">' +
        '<p>CPU 侧通过 <code>ShaderProgram.setUniform</code> 按名字设置 uniform：先查缓存里的 location（uniform 在 program 里的位置编号），再按值的类型和长度分派到 <code>uniform1f</code> / <code>uniform3fv</code> / <code>uniformMatrix4fv</code> 等调用。</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：uniform 名字 + 一个数字或数组。<strong>步骤</strong>：① <code>getUniformLocation</code> 查位置，查不到就返回；② 数字走 <code>uniform1f</code>；③ 数组按长度分派：2/3/4 个元素走 <code>uniform2fv/3fv/4fv</code>，9/16 个元素走矩阵版本。<strong>输出</strong>：把值写进当前 program 的 uniform 槽位，下一次 draw 生效。</p>' +
        '</div>' +
        '</div>' +
        T.code(
          "setUniform(name: string, value: number | number[] | Float32Array) {\n" +
          "  const location = this.getUniformLocation(name)\n" +
          "  if (!location) return\n" +
          "  const gl = this.gl\n\n" +
          "  if (typeof value === 'number') {\n" +
          "    gl.uniform1f(location, value)\n" +
          "  } else {\n" +
          "    const arr = value instanceof Float32Array ? value : new Float32Array(value)\n" +
          "    switch (arr.length) {\n" +
          "      case 2: gl.uniform2fv(location, arr); break\n" +
          "      case 3: gl.uniform3fv(location, arr); break\n" +
          "      case 4: gl.uniform4fv(location, arr); break\n" +
          "      // ... case 9 / 16 走 uniformMatrix3fv / uniformMatrix4fv\n" +
          "    }\n" +
          "  }\n" +
          "}",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '114-142（节选）', title: 'ShaderProgram.setUniform' }
        ) +

        '<div class="prose">' +
        '<p>每帧的 view / projection 矩阵走的是另一条路：WebGL2 把它们写进一个 128 字节的 <code>Frame</code> UBO（Uniform Buffer Object，统一缓冲对象，把多个 uniform 打包成一块缓冲一次上传），每帧只上传一次；WebGL1 则退回普通 uniform，每个 group 设置一次。</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：<code>viewMatrix</code> / <code>projectionMatrix</code> 两个 4×4 矩阵、<code>frameDirty</code> 标记，以及当前是否线性 HDR / sRGB 输出。<strong>步骤</strong>：① 先调用 <code>uploadBatchOutputUniforms()</code> 同步输出传递开关（post 开启时 <code>u_useTonemap = 2</code>、<code>u_srgbOut = 0</code>）；② WebGL2 路径检查脏标记，没变就跳过；③ 把两个矩阵写进 32 个 float 的 <code>frameData</code>（前 16 个是 view，后 16 个是 projection）并上传 <code>UNIFORM_BUFFER</code>；④ WebGL1 路径直接调用两次 <code>setUniform</code>。<strong>输出</strong>：GPU 上的 <code>Frame</code> uniform block 或普通 uniform 被更新。</p>' +
        '</div>' +
        '</div>' +
        T.code(
          "private uploadFrameUniforms(): void {\n" +
          "  if (this.gl2) {\n" +
          "    if (!this.frameDirty) return\n" +
          "    this.frameDirty = false\n" +
          "    this.uploadBatchOutputUniforms()\n" +
          "    this.frameData.set(this.viewMatrix.source, 0)\n" +
          "    this.frameData.set(this.projectionMatrix.source, 16)\n" +
          "    this.gl2.bindBuffer(this.gl2.UNIFORM_BUFFER, this.ubo)\n" +
          "    this.gl2.bufferSubData(this.gl2.UNIFORM_BUFFER, 0, this.frameData)\n" +
          "  } else {\n" +
          "    // WebGL1 没有 UBO：退回普通 uniform\n" +
          "    this.uploadBatchOutputUniforms()\n" +
          "    this.shader.setUniform('u_view', this.viewMatrix.source)\n" +
          "    this.shader.setUniform('u_projection', this.projectionMatrix.source)\n" +
          "  }\n" +
          "}",
          { file: 'packages/gfx/src/renderer/gl/index.ts', lines: '2281-2295', title: 'uploadFrameUniforms' }
        ) +

        '<div class="prose">' +
        '<h3>WebGL1 与 WebGL2 的着色器差异</h3>' +
        '<p>标准上，WebGL 1.0 基于 OpenGL ES 2.0，使用 GLSL ES 1.00；WebGL 2.0 基于 OpenGL ES 3.0，支持 GLSL ES 3.00（<code>#version 300 es</code>）、UBO、采样器数组、<code>flat</code>/<code>noperspective</code> 插值、整数纹理和 <strong>MRT</strong>（Multiple Render Targets，多渲染目标，一次 draw 同时写多张颜色缓冲）等。gfx 同时维护两套默认着色器：WebGL1 用 GLSL ES 1.00，WebGL2 用 GLSL ES 3.00。gfx 的策略是 WebGL1 路径冻结、WebGL2 优先——这是 gfx 的实现策略，不是 WebGL 标准的规定。</p>' +
        '</div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">WebGL1 · GLSL ES 1.00</div><h4>attribute / varying / gl_FragColor</h4><p>顶点输入用 <code>attribute</code>，顶点到片元用 <code>varying</code>，片元输出写 <code>gl_FragColor</code>，采样用 <code>texture2D()</code>。view / projection 是普通 uniform，每个 group 设置一次。gfx 的 WebGL1 旧路径一次 draw 只绑定 1 张纹理（这是 gfx 的分组策略；WebGL1 本身支持多个纹理单元）。</p></div>' +
        '<div class="card"><div class="card-tag">WebGL2 · GLSL ES 3.00</div><h4>in / out / out vec4 / texture()</h4><p>开头写 <code>#version 300 es</code>，输入用 <code>in</code>，输出用 <code>out</code>，片元输出写 <code>out vec4 fragColor</code>，采样用 <code>texture()</code>。gfx 的实现把 view / projection 放进 <code>layout(std140) uniform Frame</code> UBO，并用 <code>u_tex[4]</code> + <code>flat out int v_texIdx</code> 让一次 draw 合并最多 4 张纹理（这是 gfx 的实现选择，不是 WebGL2 的固定上限）。</p></div>' +
        '</div>' +
        '<div class="prose">' +
        '<p>把同一个最小着色器在三个后端里的写法并排看，差异集中在几个关键字上：</p>' +
        '</div>' +
        '<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;margin:14px 0">' +
        '<table style="width:100%;border-collapse:collapse;font-size:12.5px;color:#c9d7ee">' +
        '<thead><tr style="color:var(--dim);text-align:left">' +
        '<th style="padding:7px 9px;font-weight:500">概念</th>' +
        '<th style="padding:7px 9px;font-weight:500">WebGPU · WGSL</th>' +
        '<th style="padding:7px 9px;font-weight:500">WebGL2 · GLSL ES 3.00</th>' +
        '<th style="padding:7px 9px;font-weight:500">WebGL1 · GLSL ES 1.00</th>' +
        '</tr></thead><tbody>' +
        '<tr style="border-top:1px solid var(--border)"><td style="padding:7px 9px">顶点输入</td><td style="padding:7px 9px;font-family:var(--mono);color:#c9b8ff">@location(0) a_pos: vec2&lt;f32&gt;</td><td style="padding:7px 9px;font-family:var(--mono);color:#c9b8ff">layout(location=0) in vec2 a_pos;</td><td style="padding:7px 9px;font-family:var(--mono);color:#c9b8ff">attribute vec2 a_pos;</td></tr>' +
        '<tr style="border-top:1px solid var(--border)"><td style="padding:7px 9px">顶点 → 片元</td><td style="padding:7px 9px;font-family:var(--mono);color:#c9b8ff">@location(0) color: vec3&lt;f32&gt;</td><td style="padding:7px 9px;font-family:var(--mono);color:#c9b8ff">out vec3 v_color; / in vec3 v_color;</td><td style="padding:7px 9px;font-family:var(--mono);color:#c9b8ff">varying vec3 v_color;</td></tr>' +
        '<tr style="border-top:1px solid var(--border)"><td style="padding:7px 9px">片元输出</td><td style="padding:7px 9px;font-family:var(--mono);color:#ffd98a">-> @location(0) vec4&lt;f32&gt;</td><td style="padding:7px 9px;font-family:var(--mono);color:#ffd98a">out vec4 fragColor;</td><td style="padding:7px 9px;font-family:var(--mono);color:#ffd98a">gl_FragColor</td></tr>' +
        '<tr style="border-top:1px solid var(--border)"><td style="padding:7px 9px">纹理采样</td><td style="padding:7px 9px;font-family:var(--mono);color:#3ddc97">textureSample(tex, samp, uv)</td><td style="padding:7px 9px;font-family:var(--mono);color:#3ddc97">texture(tex, uv)</td><td style="padding:7px 9px;font-family:var(--mono);color:#3ddc97">texture2D(tex, uv)</td></tr>' +
        '<tr style="border-top:1px solid var(--border)"><td style="padding:7px 9px">uniform</td><td style="padding:7px 9px;font-family:var(--mono);color:#4cc9f0">@group(0) @binding(0) var&lt;uniform&gt; u: U;</td><td style="padding:7px 9px;font-family:var(--mono);color:#4cc9f0">uniform mat4 u_proj; / layout(std140) uniform Frame { ... };</td><td style="padding:7px 9px;font-family:var(--mono);color:#4cc9f0">uniform mat4 u_proj;</td></tr>' +
        '<tr style="border-top:1px solid var(--border)"><td style="padding:7px 9px">入口</td><td style="padding:7px 9px;font-family:var(--mono);color:#c9b8ff">@vertex fn vs_main(...) / @fragment fn fs_main(...)</td><td style="padding:7px 9px;font-family:var(--mono);color:#c9b8ff">void main()</td><td style="padding:7px 9px;font-family:var(--mono);color:#c9b8ff">void main()</td></tr>' +
        '<tr style="border-top:1px solid var(--border)"><td style="padding:7px 9px">NDC z</td><td style="padding:7px 9px;color:#ffb703">[0, 1]</td><td style="padding:7px 9px;color:#ffb703">[-1, 1]</td><td style="padding:7px 9px;color:#ffb703">[-1, 1]</td></tr>' +
        '<tr style="border-top:1px solid var(--border)"><td style="padding:7px 9px">纹理原点</td><td style="padding:7px 9px;color:#ffb703">左上 (0,0)</td><td style="padding:7px 9px;color:#ffb703">左下 (0,0)</td><td style="padding:7px 9px;color:#ffb703">左下 (0,0)</td></tr>' +
        '</tbody></table></div>' +
        '<div class="prose">' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：和 WebGL1 版本相同的顶点数据与矩阵，只是多了 <code>a_texIndex</code>（这个顶点用 4 张纹理里的哪一张）。<strong>步骤</strong>：① 顶点着色器用 <code>Frame</code> UBO 里的 <code>u_view</code> / <code>u_projection</code> 算 <code>gl_Position</code>，把 <code>a_texIndex</code> 转成整数写进 <code>flat out int v_texIdx</code>（<code>flat</code> 表示不插值，整个三角形用同一个值）；② 片元着色器按 <code>v_texIdx</code> 用 <code>if/else</code> 链选 <code>u_tex[0..3]</code> 中的一张采样（GLSL ES 禁止用变量下标访问采样器数组，所以必须展开写）。<strong>输出</strong>：和 WebGL1 版本一样的 <code>fragColor</code>，但一次 draw 可以合并最多 4 张纹理。</p>' +
        '</div>' +
        '</div>' +
        T.code(
          "export const DEFAULT_VERTEX_SHADER_ES3 = `#version 300 es\n" +
          "in vec3 a_position;\n" +
          "in vec4 a_color;\n" +
          "in vec2 a_texCoord;\n" +
          "in vec3 a_normal;\n" +
          "in float a_texIndex;\n\n" +
          "layout(std140) uniform Frame {\n" +
          "  mat4 u_view;\n" +
          "  mat4 u_projection;\n" +
          "};\n\n" +
          "out vec4 v_color;\n" +
          "out vec2 v_texCoord;\n" +
          "out vec3 v_normal;\n" +
          "out vec3 v_worldPos;\n" +
          "out float v_fogDepth;\n" +
          "flat out int v_texIdx;\n\n" +
          "void main() {\n" +
          "  vec4 viewPos = u_view * vec4(a_position, 1.0);\n" +
          "  gl_Position = u_projection * viewPos;\n" +
          "  v_color = a_color;\n" +
          "  v_texCoord = a_texCoord;\n" +
          "  v_normal = a_normal;\n" +
          "  v_worldPos = a_position;\n" +
          "  v_fogDepth = -viewPos.z;\n" +
          "  v_texIdx = int(a_texIndex);\n" +
          "}\n" +
          "`",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '358-388（节选）', title: 'DEFAULT_VERTEX_SHADER_ES3' }
        ) +
        T.code(
          "export const DEFAULT_FRAGMENT_SHADER_ES3 = `#version 300 es\n" +
          "precision mediump float;\n\n" +
          "in vec4 v_color;\n" +
          "in vec2 v_texCoord;\n" +
          "// ... 其余 in 声明\n" +
          "flat in int v_texIdx;\n\n" +
          "uniform sampler2D u_tex[4];\n" +
          "// ... other uniforms\n\n" +
          "out vec4 fragColor;\n\n" +
          "void main() {\n" +
          "  vec4 base;\n" +
          "  if (u_useTexture) {\n" +
          "    // GLSL ES forbids dynamic sampler-array indexing — unrolled chain.\n" +
          "    if (v_texIdx == 0) { base = texture(u_tex[0], v_texCoord); }\n" +
          "    else if (v_texIdx == 1) { base = texture(u_tex[1], v_texCoord); }\n" +
          "    else if (v_texIdx == 2) { base = texture(u_tex[2], v_texCoord); }\n" +
          "    else { base = texture(u_tex[3], v_texCoord); }\n" +
          "  } else {\n" +
          "    base = vec4(1.0);\n" +
          "  }\n" +
          "  // ... speckle, shadow, hemisphere lighting, fog, tonemap + transfer\n" +
          "  fragColor = vec4(color, alpha);\n" +
          "}\n" +
          "`",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '395-560（节选）', title: 'DEFAULT_FRAGMENT_SHADER_ES3（节选）' }
        ) +

        '<div class="prose">' +
        '<h3>术语表</h3>' +
        '<p>本章出现的缩写和术语，按出现顺序整理在这里，忘了可以回来查：</p>' +
        '</div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">GLSL / WGSL</div><h4>着色器语言</h4><p><strong>GLSL</strong>（OpenGL Shading Language）是 WebGL / OpenGL 用的着色器语言，WebGL1 用 GLSL ES 1.00，WebGL2 用 GLSL ES 3.00。<strong>WGSL</strong>（WebGPU Shading Language）是 WebGPU 用的着色器语言，语法更像 Rust。</p></div>' +
        '<div class="card"><div class="card-tag">VBO / attribute</div><h4>顶点数据从哪来</h4><p><strong>VBO</strong>（Vertex Buffer Object）是显存里存顶点数据的缓冲。<strong>attribute</strong> 是顶点着色器从 VBO 里逐顶点读入的属性，比如位置、颜色、UV（纹理坐标）。</p></div>' +
        '<div class="card"><div class="card-tag">uniform / UBO</div><h4>每次 draw 共享的值</h4><p><strong>uniform</strong> 是一次 draw call 期间所有顶点/片元共享的常量，由 CPU 设置。<strong>UBO</strong>（Uniform Buffer Object）把多个 uniform 打包成一块缓冲一次上传，WebGL2 才支持。</p></div>' +
        '<div class="card"><div class="card-tag">varying / 光栅化</div><h4>顶点到片元</h4><p><strong>varying</strong> 是顶点着色器写给片元着色器的值，光栅化时在三角形内做重心插值。<strong>光栅化</strong>（rasterization）就是把三角形变成一个个片元（候选像素）的过程。</p></div>' +
        '<div class="card"><div class="card-tag">NDC / 裁剪空间</div><h4>坐标怎么变到屏幕</h4><p>顶点着色器输出<strong>裁剪空间</strong>坐标，GPU 做透视除法（<code>xyz / w</code>）后得到 <strong>NDC</strong>（Normalized Device Coordinates，归一化设备坐标）。WebGL 的 NDC z 是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>。</p></div>' +
        '<div class="card"><div class="card-tag">sRGB / gamma / tonemap</div><h4>颜色输出</h4><p><strong>sRGB</strong>（standard RGB）是显示器常用的编码空间；<strong>gamma</strong> 是亮度编码曲线；<strong>tonemap</strong>（色调映射）把高动态范围亮度压进 <code>[0, 1]</code>。<strong>ACES</strong>（Academy Color Encoding System）是电影行业常用的色调映射曲线。</p></div>' +
        '<div class="card"><div class="card-tag">SDF / UV</div><h4>片元着色器常用词</h4><p><strong>SDF</strong>（Signed Distance Field，有向距离场）用“到形状边界的距离”描述形状，负数在内部、正数在外部；<strong>UV</strong> 是纹理坐标，<code>u</code> 横向、<code>v</code> 纵向。</p></div>' +
        '<div class="card"><div class="card-tag">ANGLE / MRT</div><h4>实现与扩展</h4><p><strong>ANGLE</strong>（Almost Native Graphics Layer Engine）是浏览器把 WebGL 翻译到系统图形 API 的中间层；<strong>MRT</strong>（Multiple Render Targets）允许一次 draw 同时写多张颜色缓冲。</p></div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>顶点着色器每个顶点执行一次，输出裁剪空间坐标（GLSL <code>gl_Position</code> / WGSL <code>@builtin(position)</code>）；片元着色器每个片元执行一次，输出颜色（<code>gl_FragColor</code> / <code>out vec4</code> / <code>@location(0)</code>）。</li>' +
        '<li><code>attribute</code> 逐顶点、<code>uniform</code> 每次 draw 共享、<code>varying</code> 从顶点插值到片元；GLSL ES 1.00 用 <code>attribute</code>/<code>varying</code>，GLSL ES 3.00 用 <code>in</code>/<code>out</code>，WGSL 用 <code>@location(n)</code>。</li>' +
        '<li>片元着色器必须声明浮点精度（GLSL ES）；编译失败时保留上一次成功的 program，画布不会黑屏。</li>' +
        '<li>标准 NDC：WebGL / OpenGL 的 z ∈ [-1, 1]，WebGPU 的 z ∈ [0, 1]；纹理坐标原点：WebGL 左下、WebGPU 左上、图片左上。</li>' +
        '<li>gfx 的实现：默认顶点着色器接收世界坐标（CPU 批处理预变换），只做 view + projection；默认片元着色器支持纹理、speckle、半球光照、雾（可后置）、阴影和 tonemap（ACES 在 clamp 之前），默认用 1/1.15 gamma 提升，<code>colorSpace: \'srgb\'</code> 时走标准分段曲线；post 开启时输出线性 HDR（<code>u_useTonemap = 2</code>）。</li>' +
        '<li>WebGL2 用 ES 3.00：<code>in</code>/<code>out</code>、<code>texture()</code>、<code>Frame</code> UBO、<code>u_tex[4]</code> + <code>v_texIdx</code>；WebGL1 用 ES 1.00 的 <code>attribute</code>/<code>varying</code>/<code>gl_FragColor</code>/<code>texture2D</code>；WebGPU 用 WGSL：<code>@vertex</code>/<code>@fragment</code>、<code>@builtin(position)</code>、<code>@location(n)</code>、<code>@group(0) @binding(n)</code>。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // ---------------------------------------------------------------------
      // Demo A: live fragment shader editor
      // ---------------------------------------------------------------------
      var fsCanvas = root.querySelector('#ch05-fs-canvas');
      var fsEditor = root.querySelector('#ch05-fs-editor');
      var fsError = root.querySelector('#ch05-fs-error');
      var fsStatus = root.querySelector('#ch05-fs-status');
      var fsReadout = root.querySelector('#ch05-fs-readout');
      var fsControlsEl = root.querySelector('#ch05-fs-controls');

      var speed = 1;
      var radius = 0.3;
      var colorHex = '#4cc9f0';
      var colorRgb = [0.30, 0.79, 0.94];
      var shaderTime = 0;
      var fsFrame = 0;
      var fsCompiled = true;
      var fsQuadBuf = null;
      var fsTimer = null;
      T.onCleanup(root, function () { if (fsTimer) { clearTimeout(fsTimer); fsTimer = null; } });

      fsEditor.value = FS_PRESETS.plasma;

      function renderFsReadout() {
        var statusCls = fsCompiled ? 'good' : 'bad';
        var statusText = fsCompiled ? '编译成功' : '编译失败';
        fsReadout.innerHTML =
          '<span class="kv"><span class="k">状态</span><span class="v ' + statusCls + '">' + statusText + '</span></span>' +
          '<span class="kv"><span class="k">draw call</span><span class="v">1</span></span>' +
          '<span class="kv"><span class="k">顶点数</span><span class="v">6</span></span>' +
          '<span class="kv"><span class="k">u_time</span><span class="v">' + T.fmt(shaderTime, 2) + '</span></span>' +
          '<span class="kv"><span class="k">u_radius</span><span class="v">' + T.fmt(radius, 2) + '</span></span>' +
          '<span class="kv"><span class="k">u_color</span><span class="v">' + colorHex + '</span></span>';
      }

      var fsDemo = T.gl.create(fsCanvas, {
        vertex: FULLSCREEN_VS,
        fragment: FS_PRESETS.plasma,
        clear: [0.024, 0.035, 0.07, 1],
        onError: function (msg) {
          if (msg) {
            fsCompiled = false;
            fsError.textContent = msg;
            fsError.style.display = 'block';
            fsStatus.textContent = '编译失败 · 保留上一次成功的程序';
            fsStatus.style.color = '#ff6b6b';
          } else {
            fsCompiled = true;
            fsError.textContent = '';
            fsError.style.display = 'none';
            fsStatus.textContent = '编译成功';
            fsStatus.style.color = '#3ddc97';
          }
          renderFsReadout();
        },
        onFrame: function (gl, d, time, dt) {
          shaderTime += dt * speed;
          if (!fsQuadBuf) {
            // Two triangles covering clip space: (-1,-1) .. (1,1).
            fsQuadBuf = T.glBuffer(gl, new Float32Array([
              -1, -1, 1, -1, -1, 1,
              -1, 1, 1, -1, 1, 1,
            ]), gl.ARRAY_BUFFER);
          }
          d.use();
          d.uniform('u_time', shaderTime);
          d.uniform('u_color', colorRgb);
          d.uniform('u_radius', radius);
          d.uniform('u_aspect', d.width / Math.max(1, d.height));
          gl.bindBuffer(gl.ARRAY_BUFFER, fsQuadBuf);
          var loc = d.attrib('a_pos');
          if (loc >= 0) {
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
          }
          gl.drawArrays(gl.TRIANGLES, 0, 6);
          fsFrame++;
          if (fsFrame % 12 === 0) renderFsReadout();
        },
      });
      if (!fsDemo) return;

      function compileFs() {
        if (fsTimer) { clearTimeout(fsTimer); fsTimer = null; }
        fsDemo.setProgram(FULLSCREEN_VS, fsEditor.value);
        renderFsReadout();
      }

      fsEditor.addEventListener('input', function () {
        if (fsTimer) clearTimeout(fsTimer);
        fsTimer = setTimeout(function () {
          fsTimer = null;
          fsDemo.setProgram(FULLSCREEN_VS, fsEditor.value);
          renderFsReadout();
        }, 300);
      });

      fsEditor.addEventListener('keydown', function (e) {
        if (e.key === 'Tab') {
          e.preventDefault();
          var start = fsEditor.selectionStart;
          var end = fsEditor.selectionEnd;
          fsEditor.value = fsEditor.value.slice(0, start) + '  ' + fsEditor.value.slice(end);
          fsEditor.selectionStart = fsEditor.selectionEnd = start + 2;
          fsEditor.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });

      T.controls(fsControlsEl, [
        {
          type: 'select', name: 'preset', label: '预设片元着色器', value: 'plasma',
          options: FS_PRESET_OPTIONS,
          onInput: function (v) {
            fsEditor.value = FS_PRESETS[v];
            compileFs();
          },
        },
        {
          type: 'slider', name: 'speed', label: '时间倍率', min: 0, max: 3, step: 0.05, value: 1,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { speed = v; },
        },
        {
          type: 'slider', name: 'radius', label: 'u_radius', min: 0.05, max: 0.6, step: 0.01, value: 0.3,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { radius = v; renderFsReadout(); },
        },
        {
          type: 'color', name: 'color', label: 'u_color', value: '#4cc9f0',
          onInput: function (hex) {
            colorHex = hex;
            var c = T.color.parse(hex);
            colorRgb = [c.r, c.g, c.b];
            renderFsReadout();
          },
        },
      ]);
      renderFsReadout();

      // ---------------------------------------------------------------------
      // Demo B: vertex shader (uniform transform + varying interpolation)
      // ---------------------------------------------------------------------
      var vsCanvas = root.querySelector('#ch05-vs-canvas');
      var vsControlsEl = root.querySelector('#ch05-vs-controls');
      var vsReadout = root.querySelector('#ch05-vs-readout');
      var vsInfo = root.querySelector('#ch05-vs-info');

      var offsetX = 0;
      var offsetY = 0;
      var scale = 0.7;
      var useVarying = true;
      var vsBuf = null;

      function renderVsReadout() {
        var corners = [
          ['左下', -0.5, -0.5],
          ['右下', 0.5, -0.5],
          ['右上', 0.5, 0.5],
          ['左上', -0.5, 0.5],
        ];
        var html =
          '<span class="kv"><span class="k">u_offset</span><span class="v">(' + T.fmt(offsetX, 2) + ', ' + T.fmt(offsetY, 2) + ')</span></span>' +
          '<span class="kv"><span class="k">u_scale</span><span class="v">' + T.fmt(scale, 2) + '</span></span>' +
          '<span class="kv"><span class="k">模式</span><span class="v ' + (useVarying ? 'good' : 'warn') + '">' + (useVarying ? 'varying 插值颜色' : 'uniform 纯色') + '</span></span>';
        corners.forEach(function (c) {
          var x = c[1] * scale + offsetX;
          var y = c[2] * scale + offsetY;
          html += '<span class="kv"><span class="k">' + c[0] + ' gl_Position</span><span class="v">(' + T.fmt(x, 2) + ', ' + T.fmt(y, 2) + ')</span></span>';
        });
        vsReadout.innerHTML = html;
        vsInfo.textContent = useVarying ? 'varying 插值' : 'uniform 纯色';
      }

      var vsDemo = T.gl.create(vsCanvas, {
        vertex: VS_DEMO_VS,
        fragment: VS_DEMO_FS,
        clear: [0.024, 0.035, 0.07, 1],
        onFrame: function (gl, d) {
          if (!vsBuf) {
            // Interleaved [x, y, r, g, b] for 6 vertices (two triangles).
            vsBuf = T.glBuffer(gl, new Float32Array([
              -0.5, -0.5, 1.00, 0.42, 0.42,
               0.5, -0.5, 0.24, 0.86, 0.59,
               0.5,  0.5, 0.30, 0.79, 0.94,
              -0.5, -0.5, 1.00, 0.42, 0.42,
               0.5,  0.5, 0.30, 0.79, 0.94,
              -0.5,  0.5, 1.00, 0.72, 0.01,
            ]), gl.ARRAY_BUFFER);
          }
          d.use();
          d.uniform('u_offset', [offsetX, offsetY]);
          d.uniform('u_scale', scale);
          d.uniform('u_tint', [0.49, 0.36, 1.0]);
          d.uniform('u_useVarying', useVarying);
          gl.bindBuffer(gl.ARRAY_BUFFER, vsBuf);
          var posLoc = d.attrib('a_pos');
          var colLoc = d.attrib('a_color');
          var stride = 5 * 4;
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, stride, 0);
          gl.enableVertexAttribArray(colLoc);
          gl.vertexAttribPointer(colLoc, 3, gl.FLOAT, false, stride, 2 * 4);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        },
      });
      if (!vsDemo) return;

      T.controls(vsControlsEl, [
        {
          type: 'slider', name: 'ox', label: 'u_offset.x', min: -0.8, max: 0.8, step: 0.01, value: 0,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { offsetX = v; renderVsReadout(); },
        },
        {
          type: 'slider', name: 'oy', label: 'u_offset.y', min: -0.8, max: 0.8, step: 0.01, value: 0,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { offsetY = v; renderVsReadout(); },
        },
        {
          type: 'slider', name: 'scale', label: 'u_scale', min: 0.1, max: 1.2, step: 0.01, value: 0.7,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { scale = v; renderVsReadout(); },
        },
        {
          type: 'toggle', name: 'varying', label: 'varying 插值颜色', value: true,
          onInput: function (v) { useVarying = v; renderVsReadout(); },
        },
      ]);
      renderVsReadout();

      // ---------------------------------------------------------------------
      // Demo C: barycentric interpolation (Canvas2D)
      // ---------------------------------------------------------------------
      var baryCanvas = root.querySelector('#ch05-bary-canvas');
      var baryControlsEl = root.querySelector('#ch05-bary-controls');
      var baryReadout = root.querySelector('#ch05-bary-readout');
      var baryInfo = root.querySelector('#ch05-bary-info');
      var baryU = 0.33;
      var baryV = 0.33;
      var baryView = null;
      var baryClampBusy = false;

      function baryColor(wa, wb, wc) {
        return [
          wa * 1.00 + wb * 0.24 + wc * 0.30,
          wa * 0.42 + wb * 0.86 + wc * 0.79,
          wa * 0.42 + wb * 0.59 + wc * 0.94,
        ];
      }

      function baryHex(c) {
        return '#' + c.map(function (v) {
          var n = Math.round(T.clamp(v, 0, 1) * 255);
          return (n < 16 ? '0' : '') + n.toString(16);
        }).join('');
      }

      function renderBaryReadout(wa, wb, wc) {
        var hex = baryHex(baryColor(wa, wb, wc));
        baryReadout.innerHTML =
          '<span class="kv"><span class="k">wA（红）</span><span class="v">' + T.fmt(wa, 2) + '</span></span>' +
          '<span class="kv"><span class="k">wB（绿）</span><span class="v">' + T.fmt(wb, 2) + '</span></span>' +
          '<span class="kv"><span class="k">wC（蓝）</span><span class="v">' + T.fmt(wc, 2) + '</span></span>' +
          '<span class="kv"><span class="k">插值颜色</span><span class="v" style="color:' + hex + '">' + hex + '</span></span>';
        baryInfo.textContent = 'wA=' + T.fmt(wa, 2) + ' · wB=' + T.fmt(wb, 2) + ' · wC=' + T.fmt(wc, 2);
      }

      baryView = T.canvas2d(baryCanvas, function (ctx, w, h) {
        ctx.clearRect(0, 0, w, h);
        var ax = w * 0.18, ay = h * 0.82;
        var bx = w * 0.82, by = h * 0.82;
        var cx = w * 0.5, cy = h * 0.16;
        var d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        var step = 2;
        for (var y = 0; y < h; y += step) {
          for (var x = 0; x < w; x += step) {
            var px = x + step * 0.5, py = y + step * 0.5;
            var wa = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d;
            var wb = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d;
            var wc = 1 - wa - wb;
            if (wa >= 0 && wb >= 0 && wc >= 0) {
              var col = baryColor(wa, wb, wc);
              ctx.fillStyle = 'rgb(' + Math.round(col[0] * 255) + ',' + Math.round(col[1] * 255) + ',' + Math.round(col[2] * 255) + ')';
              ctx.fillRect(x, y, step, step);
            }
          }
        }
        ctx.strokeStyle = 'rgba(219,232,255,0.55)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(cx, cy); ctx.closePath();
        ctx.stroke();
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ff6b6b';
        ctx.fillText('A 红', ax - 4, ay + 16);
        ctx.fillStyle = '#3ddc97';
        ctx.fillText('B 绿', bx - 26, by + 16);
        ctx.fillStyle = '#4cc9f0';
        ctx.fillText('C 蓝', cx - 14, cy - 14);
        var w0 = Math.max(0, 1 - baryU - baryV);
        var sum = w0 + baryU + baryV;
        var wa2 = w0 / sum, wb2 = baryU / sum, wc2 = baryV / sum;
        var sx = wa2 * ax + wb2 * bx + wc2 * cx;
        var sy = wa2 * ay + wb2 * by + wc2 * cy;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sx - 12, sy); ctx.lineTo(sx + 12, sy);
        ctx.moveTo(sx, sy - 12); ctx.lineTo(sx, sy + 12);
        ctx.stroke();
        var sc = baryColor(wa2, wb2, wc2);
        ctx.fillStyle = 'rgb(' + Math.round(sc[0] * 255) + ',' + Math.round(sc[1] * 255) + ',' + Math.round(sc[2] * 255) + ')';
        ctx.fillRect(w - 74, 12, 56, 24);
        ctx.strokeStyle = 'rgba(219,232,255,0.5)';
        ctx.strokeRect(w - 74, 12, 56, 24);
        renderBaryReadout(wa2, wb2, wc2);
      }, { animate: false });

      var baryCtl = T.controls(baryControlsEl, [
        {
          type: 'slider', name: 'u', label: 'wB（绿）', min: 0, max: 1, step: 0.01, value: 0.33,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) {
            if (baryClampBusy) return;
            baryU = v;
            if (baryU + baryV > 1) {
              baryClampBusy = true;
              baryV = Math.max(0, 1 - baryU);
              if (baryCtl) baryCtl.set('v', baryV);
              baryClampBusy = false;
            }
            if (baryView) baryView.redraw();
          },
        },
        {
          type: 'slider', name: 'v', label: 'wC（蓝）', min: 0, max: 1, step: 0.01, value: 0.33,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) {
            if (baryClampBusy) return;
            baryV = v;
            if (baryU + baryV > 1) {
              baryClampBusy = true;
              baryU = Math.max(0, 1 - baryV);
              if (baryCtl) baryCtl.set('u', baryU);
              baryClampBusy = false;
            }
            if (baryView) baryView.redraw();
          },
        },
      ]);
      if (baryView) baryView.redraw();

      // ---------------------------------------------------------------------
      // Demo D: shader pipeline animation (Canvas2D)
      // ---------------------------------------------------------------------
      var pipeCanvas = root.querySelector('#ch05-pipe-canvas');
      var pipeControlsEl = root.querySelector('#ch05-pipe-controls');
      var pipeReadoutEl = root.querySelector('#ch05-pipe-readout');
      var pipeInfoEl = root.querySelector('#ch05-pipe-info');
      var pipeState = { playing: true, speed: 1, t: 0 };
      var PIPE_STAGE_TIME = 1.4;
      var PIPE_STAGES = [
        { name: 'VBO', sub: '3 顶点', desc: '从显存读出 3 个顶点的 attribute' },
        { name: '顶点着色器', sub: '3 次', desc: '每个顶点算一次 gl_Position + varying' },
        { name: '光栅化', sub: 'N 片元', desc: '把三角形拆成片元，插值 varying' },
        { name: '片元着色器', sub: 'N 次', desc: '每个片元算一次颜色' },
        { name: '帧缓冲', sub: '像素', desc: '写入颜色缓冲，显示到屏幕' },
      ];
      var pipeFrame = 0;
      var pipeLastStage = -1;

      function pipeStageInfo() {
        var total = pipeState.t / PIPE_STAGE_TIME;
        var stage = Math.floor(total) % PIPE_STAGES.length;
        var local = total - Math.floor(total);
        return { stage: stage, local: local };
      }

      function renderPipeReadout() {
        var info = pipeStageInfo();
        var st = PIPE_STAGES[info.stage];
        pipeReadoutEl.innerHTML =
          '<span class="kv"><span class="k">当前阶段</span><span class="v">' + st.name + '</span></span>' +
          '<span class="kv"><span class="k">阶段进度</span><span class="v">' + T.fmt(info.local * 100, 0) + '%</span></span>' +
          '<span class="kv"><span class="k">顶点着色器</span><span class="v">3 次</span></span>' +
          '<span class="kv"><span class="k">片元着色器</span><span class="v">96 次（示例）</span></span>' +
          '<span class="kv"><span class="k">速度</span><span class="v">' + T.fmt(pipeState.speed, 2) + '×</span></span>' +
          '<span class="kv"><span class="k">状态</span><span class="v ' + (pipeState.playing ? 'good' : 'warn') + '">' + (pipeState.playing ? '播放中' : '已暂停') + '</span></span>';
        pipeInfoEl.textContent = st.desc;
      }

      var pipeView = T.canvas2d(pipeCanvas, function (ctx, w, h, time, dt) {
        if (pipeState.playing) pipeState.t += Math.max(0, dt) * pipeState.speed;
        var info = pipeStageInfo();
        var narrow = w < 520;
        var pad = narrow ? 8 : 14;
        var gap = narrow ? 5 : 10;
        var boxW = Math.max(30, (w - pad * 2 - gap * 4) / 5);
        var boxH = narrow ? 54 : 64;
        var top = narrow ? 16 : 22;
        var fontSize = narrow ? 9 : 11;
        var subSize = narrow ? 8 : 9.5;

        ctx.clearRect(0, 0, w, h);
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';

        var centers = [];
        for (var i = 0; i < 5; i++) {
          var x = pad + i * (boxW + gap);
          var active = i === info.stage;
          centers.push(x + boxW / 2);
          ctx.fillStyle = active ? 'rgba(124,92,255,0.22)' : 'rgba(19,32,60,0.55)';
          ctx.strokeStyle = active ? '#7c5cff' : '#3a4a6b';
          ctx.lineWidth = active ? 2 : 1.2;
          T.roundRect(ctx, x, top, boxW, boxH, 8);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = active ? '#eaf7ff' : '#b9c9e6';
          ctx.font = '600 ' + fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.fillText(PIPE_STAGES[i].name, x + boxW / 2, top + boxH * 0.34);
          ctx.fillStyle = active ? '#c9b8ff' : '#6f82a6';
          ctx.font = subSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.fillText(PIPE_STAGES[i].sub, x + boxW / 2, top + boxH * 0.68);

          if (i < 4) {
            T.arrow(ctx, x + boxW + 1, top + boxH / 2, x + boxW + gap - 1, top + boxH / 2, '#6f82a6', 1.2);
          }
        }

        // Moving data packet.
        var px = centers[info.stage];
        if (info.stage < 4) {
          px = centers[info.stage] + (centers[info.stage + 1] - centers[info.stage]) * info.local;
        } else {
          px = centers[4] + info.local * boxW * 0.25;
        }
        var py = top + boxH + (narrow ? 14 : 18);
        ctx.fillStyle = 'rgba(76,201,240,0.25)';
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#4cc9f0';
        ctx.beginPath();
        ctx.arc(px, py, 4.5, 0, Math.PI * 2);
        ctx.fill();

        // Mini triangle icon in the active box.
        var ax = centers[info.stage];
        var ay = top + boxH * 0.86;
        ctx.strokeStyle = 'rgba(219,232,255,0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(ax - 7, ay + 4);
        ctx.lineTo(ax + 7, ay + 4);
        ctx.lineTo(ax, ay - 5);
        ctx.closePath();
        ctx.stroke();

        ctx.fillStyle = '#8fa3c7';
        ctx.font = (narrow ? 9 : 10.5) + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(PIPE_STAGES[info.stage].desc, w / 2, h - (narrow ? 10 : 14));

        pipeFrame++;
        if (info.stage !== pipeLastStage || pipeFrame % 10 === 0) {
          pipeLastStage = info.stage;
          renderPipeReadout();
        }
      }, { animate: true });

      var pipeControls = T.controls(pipeControlsEl, [
        {
          type: 'toggle', name: 'playing', label: '播放', value: true,
          onInput: function (v) { pipeState.playing = v; renderPipeReadout(); },
        },
        {
          type: 'slider', name: 'speed', label: '速度', min: 0.25, max: 3, step: 0.05, value: 1,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { pipeState.speed = v; renderPipeReadout(); },
        },
        {
          type: 'button', name: 'step', label: '单步 →',
          onClick: function () {
            pipeState.playing = false;
            pipeState.t = (Math.floor(pipeState.t / PIPE_STAGE_TIME) + 1) * PIPE_STAGE_TIME;
            pipeControls.set('playing', false);
            renderPipeReadout();
          },
        },
      ]);
      renderPipeReadout();

      // ---------------------------------------------------------------------
      // Demo E: attribute layout (stride / offset) — Canvas2D
      // ---------------------------------------------------------------------
      var attrCanvas = root.querySelector('#ch05-attr-canvas');
      var attrControlsEl = root.querySelector('#ch05-attr-controls');
      var attrReadoutEl = root.querySelector('#ch05-attr-readout');
      var attrInfoEl = root.querySelector('#ch05-attr-info');
      var attrState = { layout: 'interleaved', vertex: 0, showColor: true };
      var ATTR_VERTS = [
        { x: -0.5, y: -0.5, r: 1.00, g: 0.42, b: 0.42 },
        { x: 0.5, y: -0.5, r: 0.24, g: 0.86, b: 0.59 },
        { x: 0.5, y: 0.5, r: 0.30, g: 0.79, b: 0.94 },
      ];

      function renderAttrReadout() {
        var inter = attrState.layout === 'interleaved';
        var v = ATTR_VERTS[attrState.vertex];
        attrReadoutEl.innerHTML =
          '<span class="kv"><span class="k">布局</span><span class="v">' + (inter ? '交错 interleaved' : '分离 separate') + '</span></span>' +
          '<span class="kv"><span class="k">stride</span><span class="v">' + (inter ? '20 字节（5 float）' : '位置 8 字节 / 颜色 12 字节') + '</span></span>' +
          '<span class="kv"><span class="k">a_pos offset</span><span class="v">0</span></span>' +
          '<span class="kv"><span class="k">a_color offset</span><span class="v">' + (inter ? '8 字节（2 float）' : '0') + '</span></span>' +
          '<span class="kv"><span class="k">当前顶点</span><span class="v">#' + attrState.vertex + ' pos=(' + T.fmt(v.x, 2) + ', ' + T.fmt(v.y, 2) + ')</span></span>' +
          '<span class="kv"><span class="k">颜色</span><span class="v">(' + T.fmt(v.r, 2) + ', ' + T.fmt(v.g, 2) + ', ' + T.fmt(v.b, 2) + ')</span></span>';
        attrInfoEl.textContent = inter ? 'vertexAttribPointer(pos, 2, FLOAT, false, 20, 0)' : 'pos: stride 8, offset 0 · color: stride 12, offset 0';
      }

      var attrView = T.canvas2d(attrCanvas, function (ctx, w, h) {
        var narrow = w < 520;
        var pad = narrow ? 10 : 16;
        var gap = 2;
        var inter = attrState.layout === 'interleaved';
        var cols = inter ? 15 : 9;
        var availW = w - pad * 2;
        var cellW = Math.max(12, Math.min(narrow ? 22 : 30, Math.floor((availW - (cols - 1) * gap) / cols)));
        var cellH = narrow ? 26 : 30;
        var fontSize = narrow ? (cellW < 20 ? 7 : 8) : 9.5;
        var sel = attrState.vertex;

        ctx.clearRect(0, 0, w, h);
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.font = fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';

        function drawCell(x, y, label, fill, stroke, textColor) {
          ctx.fillStyle = fill;
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1.2;
          T.roundRect(ctx, x, y, cellW, cellH, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = textColor || '#dbe8ff';
          ctx.fillText(label, x + cellW / 2, y + cellH / 2);
        }

        function fmtCell(v) {
          return (Math.round(v * 100) / 100).toString();
        }

        if (inter) {
          var y0 = narrow ? 34 : 42;
          ctx.fillStyle = '#8fa3c7';
          ctx.textAlign = 'left';
          ctx.fillText('交错缓冲：每个顶点 5 个 float = 20 字节', pad, 16);
          for (var vi = 0; vi < 3; vi++) {
            var v = ATTR_VERTS[vi];
            var vals = [v.x, v.y, v.r, v.g, v.b];
            for (var k = 0; k < 5; k++) {
              var idx = vi * 5 + k;
              var x = pad + idx * (cellW + gap);
              var isPos = k < 2;
              var isCol = k >= 2;
              var active = vi === sel && (isPos || (isCol && attrState.showColor));
              var fill = active
                ? (isPos ? 'rgba(76,201,240,0.28)' : 'rgba(255,183,3,0.28)')
                : 'rgba(19,32,60,0.55)';
              var stroke = active
                ? (isPos ? '#4cc9f0' : '#ffb703')
                : '#3a4a6b';
              drawCell(x, y0, fmtCell(vals[k]), fill, stroke, active ? '#eaf7ff' : '#8fa3c7');
            }
            // Vertex label under the first cell of each vertex.
            ctx.fillStyle = vi === sel ? '#eaf7ff' : '#6f82a6';
            ctx.textAlign = 'center';
            ctx.fillText('v' + vi, pad + (vi * 5) * (cellW + gap) + cellW / 2, y0 + cellH + 12);
          }
          // Stride bracket under vertex 0.
          var bx0 = pad;
          var bx1 = pad + 5 * (cellW + gap) - gap;
          var by = y0 + cellH + 24;
          ctx.strokeStyle = '#7c5cff';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(bx0, by - 4);
          ctx.lineTo(bx0, by);
          ctx.lineTo(bx1, by);
          ctx.lineTo(bx1, by - 4);
          ctx.stroke();
          ctx.fillStyle = '#c9b8ff';
          ctx.textAlign = 'center';
          ctx.fillText('stride = 20 字节', (bx0 + bx1) / 2, by + 12);
          // Legend.
          ctx.textAlign = 'left';
          ctx.fillStyle = '#4cc9f0';
          ctx.fillText('■ a_pos (offset 0, 2 float)', pad, h - 14);
          ctx.fillStyle = '#ffb703';
          ctx.fillText('■ a_color (offset 8, 3 float)', pad + (narrow ? 150 : 190), h - 14);
        } else {
          var yPos = narrow ? 34 : 42;
          var yCol = yPos + cellH + (narrow ? 40 : 40);
          ctx.fillStyle = '#8fa3c7';
          ctx.textAlign = 'left';
          ctx.fillText('位置缓冲：3 顶点 × 2 float = 24 字节', pad, 16);
          for (var vi2 = 0; vi2 < 3; vi2++) {
            var v2 = ATTR_VERTS[vi2];
            var pvals = [v2.x, v2.y];
            for (var k2 = 0; k2 < 2; k2++) {
              var idx2 = vi2 * 2 + k2;
              var x2 = pad + idx2 * (cellW + gap);
              var active2 = vi2 === sel;
              drawCell(x2, yPos, fmtCell(pvals[k2]),
                active2 ? 'rgba(76,201,240,0.28)' : 'rgba(19,32,60,0.55)',
                active2 ? '#4cc9f0' : '#3a4a6b',
                active2 ? '#eaf7ff' : '#8fa3c7');
            }
            ctx.fillStyle = vi2 === sel ? '#eaf7ff' : '#6f82a6';
            ctx.textAlign = 'center';
            ctx.fillText('v' + vi2, pad + (vi2 * 2) * (cellW + gap) + cellW / 2, yPos + cellH + 12);
          }
          ctx.fillStyle = '#8fa3c7';
          ctx.textAlign = 'left';
          ctx.fillText('颜色缓冲：3 顶点 × 3 float = 36 字节', pad, yCol - 14);
          for (var vi3 = 0; vi3 < 3; vi3++) {
            var v3 = ATTR_VERTS[vi3];
            var cvals = [v3.r, v3.g, v3.b];
            for (var k3 = 0; k3 < 3; k3++) {
              var idx3 = vi3 * 3 + k3;
              var x3 = pad + idx3 * (cellW + gap);
              var active3 = vi3 === sel && attrState.showColor;
              drawCell(x3, yCol, fmtCell(cvals[k3]),
                active3 ? 'rgba(255,183,3,0.28)' : 'rgba(19,32,60,0.55)',
                active3 ? '#ffb703' : '#3a4a6b',
                active3 ? '#eaf7ff' : '#8fa3c7');
            }
            ctx.fillStyle = vi3 === sel ? '#eaf7ff' : '#6f82a6';
            ctx.textAlign = 'center';
            ctx.fillText('v' + vi3, pad + (vi3 * 3) * (cellW + gap) + cellW / 2, yCol + cellH + 12);
          }
          ctx.textAlign = 'left';
          ctx.fillStyle = '#4cc9f0';
          ctx.fillText('a_pos: stride 8, offset 0', pad, h - 14);
          ctx.fillStyle = '#ffb703';
          ctx.fillText('a_color: stride 12, offset 0', pad + (narrow ? 150 : 190), h - 14);
        }
      }, { animate: false });

      T.controls(attrControlsEl, [
        {
          type: 'select', name: 'layout', label: '缓冲布局', value: 'interleaved',
          options: [
            { value: 'interleaved', label: '交错 interleaved' },
            { value: 'separate', label: '分离 separate' },
          ],
          onInput: function (v) { attrState.layout = v; renderAttrReadout(); attrView.redraw(); },
        },
        {
          type: 'slider', name: 'vertex', label: '高亮顶点', min: 0, max: 2, step: 1, value: 0,
          format: function (v) { return 'v' + v; },
          onInput: function (v) { attrState.vertex = v; renderAttrReadout(); attrView.redraw(); },
        },
        {
          type: 'toggle', name: 'showColor', label: '高亮 a_color', value: true,
          onInput: function (v) { attrState.showColor = v; renderAttrReadout(); attrView.redraw(); },
        },
      ]);
      renderAttrReadout();

      // ---------------------------------------------------------------------
      // Demo F: texture sampling (UV -> texel) — Canvas2D
      // ---------------------------------------------------------------------
      var texCanvas = root.querySelector('#ch05-tex-canvas');
      var texControlsEl = root.querySelector('#ch05-tex-controls');
      var texReadoutEl = root.querySelector('#ch05-tex-readout');
      var texInfoEl = root.querySelector('#ch05-tex-info');
      var texState = { u: 0.62, v: 0.38, bilinear: true, sweep: false };
      var TEX_SIZE = 4;
      var TEX = [
        [[0.95, 0.30, 0.30], [0.95, 0.55, 0.25], [0.95, 0.80, 0.25], [0.55, 0.85, 0.35]],
        [[0.90, 0.35, 0.55], [0.85, 0.45, 0.85], [0.55, 0.55, 0.95], [0.30, 0.75, 0.90]],
        [[0.55, 0.35, 0.90], [0.35, 0.55, 0.95], [0.25, 0.80, 0.85], [0.30, 0.90, 0.65]],
        [[0.30, 0.45, 0.85], [0.25, 0.65, 0.75], [0.30, 0.85, 0.55], [0.55, 0.90, 0.35]],
      ];

      function texelAt(x, y) {
        var cx = T.clamp(x, 0, TEX_SIZE - 1);
        var cy = T.clamp(y, 0, TEX_SIZE - 1);
        return TEX[cy][cx];
      }

      function sampleTexture(u, v, bilinear) {
        var fx = u * TEX_SIZE - 0.5;
        var fy = v * TEX_SIZE - 0.5;
        if (!bilinear) {
          var nx = T.clamp(Math.floor(u * TEX_SIZE), 0, TEX_SIZE - 1);
          var ny = T.clamp(Math.floor(v * TEX_SIZE), 0, TEX_SIZE - 1);
          return {
            color: TEX[ny][nx],
            taps: [{ x: nx, y: ny, w: 1 }],
            nearest: { x: nx, y: ny },
          };
        }
        var x0 = Math.floor(fx);
        var y0 = Math.floor(fy);
        var tx = fx - x0;
        var ty = fy - y0;
        var taps = [
          { x: x0, y: y0, w: (1 - tx) * (1 - ty) },
          { x: x0 + 1, y: y0, w: tx * (1 - ty) },
          { x: x0, y: y0 + 1, w: (1 - tx) * ty },
          { x: x0 + 1, y: y0 + 1, w: tx * ty },
        ];
        var r = 0, g = 0, b = 0;
        taps.forEach(function (t) {
          var c = texelAt(t.x, t.y);
          r += c[0] * t.w;
          g += c[1] * t.w;
          b += c[2] * t.w;
        });
        return {
          color: [r, g, b],
          taps: taps,
          nearest: { x: T.clamp(Math.floor(u * TEX_SIZE), 0, TEX_SIZE - 1), y: T.clamp(Math.floor(v * TEX_SIZE), 0, TEX_SIZE - 1) },
        };
      }

      function rgbCss(c) {
        return 'rgb(' + Math.round(T.clamp(c[0], 0, 1) * 255) + ',' + Math.round(T.clamp(c[1], 0, 1) * 255) + ',' + Math.round(T.clamp(c[2], 0, 1) * 255) + ')';
      }

      function rgbHex(c) {
        return '#' + c.map(function (v) {
          var n = Math.round(T.clamp(v, 0, 1) * 255);
          return (n < 16 ? '0' : '') + n.toString(16);
        }).join('');
      }

      function renderTexReadout() {
        var res = sampleTexture(texState.u, texState.v, texState.bilinear);
        var hex = rgbHex(res.color);
        texReadoutEl.innerHTML =
          '<span class="kv"><span class="k">UV</span><span class="v">(' + T.fmt(texState.u, 2) + ', ' + T.fmt(texState.v, 2) + ')</span></span>' +
          '<span class="kv"><span class="k">最近纹素</span><span class="v">(' + res.nearest.x + ', ' + res.nearest.y + ')</span></span>' +
          '<span class="kv"><span class="k">过滤</span><span class="v">' + (texState.bilinear ? '双线性 bilinear' : '最近邻 nearest') + '</span></span>' +
          '<span class="kv"><span class="k">采样颜色</span><span class="v" style="color:' + hex + '">' + hex + '</span></span>' +
          '<span class="kv"><span class="k">RGB</span><span class="v">(' + T.fmt(res.color[0], 2) + ', ' + T.fmt(res.color[1], 2) + ', ' + T.fmt(res.color[2], 2) + ')</span></span>';
        texInfoEl.textContent = texState.bilinear ? '4 个纹素按距离加权平均' : '直接取最近的一个纹素';
      }

      var texFrame = 0;
      var texView = T.canvas2d(texCanvas, function (ctx, w, h, time, dt) {
        if (texState.sweep) {
          texState.u = (texState.u + Math.max(0, dt) * 0.18) % 1;
          texState.v = 0.5 + 0.35 * Math.sin(time * 1.1);
        }
        var narrow = w < 520;
        var pad = narrow ? 10 : 16;
        var leftW = narrow ? w * 0.46 : w * 0.5;
        var gridSize = Math.min(leftW - pad * 2, h - (narrow ? 54 : 62));
        gridSize = Math.max(60, gridSize);
        var cell = gridSize / TEX_SIZE;
        var gx = pad;
        var gy = narrow ? 26 : 32;
        var res = sampleTexture(texState.u, texState.v, texState.bilinear);

        ctx.clearRect(0, 0, w, h);
        ctx.textBaseline = 'middle';
        ctx.font = (narrow ? 9 : 10.5) + 'px ui-monospace, SFMono-Regular, Menlo, monospace';

        // Texture grid (v=0 at bottom, WebGL convention).
        for (var ty = 0; ty < TEX_SIZE; ty++) {
          for (var tx = 0; tx < TEX_SIZE; tx++) {
            var c = TEX[ty][tx];
            var px = gx + tx * cell;
            var py = gy + (TEX_SIZE - 1 - ty) * cell;
            ctx.fillStyle = rgbCss(c);
            ctx.fillRect(px, py, cell, cell);
            ctx.strokeStyle = 'rgba(10,16,32,0.55)';
            ctx.lineWidth = 1;
            ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);
          }
        }
        ctx.strokeStyle = 'rgba(219,232,255,0.45)';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(gx + 0.5, gy + 0.5, gridSize - 1, gridSize - 1);

        // Highlight the 4 bilinear taps.
        res.taps.forEach(function (t) {
          var cx = T.clamp(t.x, 0, TEX_SIZE - 1);
          var cy = T.clamp(t.y, 0, TEX_SIZE - 1);
          var px2 = gx + cx * cell;
          var py2 = gy + (TEX_SIZE - 1 - cy) * cell;
          ctx.strokeStyle = 'rgba(255,255,255,' + (0.25 + 0.65 * t.w).toFixed(2) + ')';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px2 + 1.5, py2 + 1.5, cell - 3, cell - 3);
        });

        // Sample point.
        var sx = gx + texState.u * gridSize;
        var sy = gy + (1 - texState.v) * gridSize;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sx - 10, sy); ctx.lineTo(sx + 10, sy);
        ctx.moveTo(sx, sy - 10); ctx.lineTo(sx, sy + 10);
        ctx.stroke();

        ctx.fillStyle = '#8fa3c7';
        ctx.textAlign = 'left';
        ctx.fillText('纹理 4×4（v=0 在底部）', gx, gy - 12);
        ctx.fillText('u →', gx + gridSize - 22, gy + gridSize + 12);
        ctx.fillText('v ↑', gx, gy + gridSize + 12);

        // Right panel: taps + result.
        var rx = gx + gridSize + (narrow ? 14 : 24);
        var rw = Math.max(40, w - rx - pad);
        ctx.fillStyle = '#8fa3c7';
        ctx.textAlign = 'left';
        ctx.fillText(texState.bilinear ? '4 个纹素 × 权重' : '最近纹素', rx, gy - 12);
        var rowH = narrow ? 22 : 26;
        var maxRows = Math.min(res.taps.length, 4);
        for (var i = 0; i < maxRows; i++) {
          var tap = res.taps[i];
          var tc = texelAt(tap.x, tap.y);
          var ry = gy + i * rowH;
          ctx.fillStyle = rgbCss(tc);
          ctx.fillRect(rx, ry, rowH - 4, rowH - 4);
          ctx.strokeStyle = 'rgba(219,232,255,0.35)';
          ctx.lineWidth = 1;
          ctx.strokeRect(rx + 0.5, ry + 0.5, rowH - 5, rowH - 5);
          ctx.fillStyle = '#b9c9e6';
          ctx.fillText('(' + T.clamp(tap.x, 0, 3) + ',' + T.clamp(tap.y, 0, 3) + ') w=' + T.fmt(tap.w, 2), rx + rowH + 4, ry + (rowH - 4) / 2);
        }
        var outY = gy + maxRows * rowH + (narrow ? 8 : 12);
        ctx.fillStyle = '#8fa3c7';
        ctx.fillText('采样结果', rx, outY);
        ctx.fillStyle = rgbCss(res.color);
        ctx.fillRect(rx, outY + 10, Math.min(rw, 64), narrow ? 22 : 28);
        ctx.strokeStyle = 'rgba(219,232,255,0.5)';
        ctx.strokeRect(rx + 0.5, outY + 10.5, Math.min(rw, 64) - 1, (narrow ? 22 : 28) - 1);

        texFrame++;
        if (texFrame % 6 === 0) renderTexReadout();
      }, { animate: true });

      T.controls(texControlsEl, [
        {
          type: 'slider', name: 'u', label: 'u（横向）', min: 0, max: 1, step: 0.01, value: texState.u,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { texState.u = v; renderTexReadout(); },
        },
        {
          type: 'slider', name: 'v', label: 'v（纵向）', min: 0, max: 1, step: 0.01, value: texState.v,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { texState.v = v; renderTexReadout(); },
        },
        {
          type: 'toggle', name: 'bilinear', label: '双线性过滤 bilinear', value: true,
          onInput: function (v) { texState.bilinear = v; renderTexReadout(); },
        },
        {
          type: 'toggle', name: 'sweep', label: '自动扫描 UV', value: false,
          onInput: function (v) { texState.sweep = v; },
        },
      ]);
      renderTexReadout();
    },
  });
})();
