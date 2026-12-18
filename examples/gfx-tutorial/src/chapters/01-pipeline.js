/**
 * Chapter 01 — Rendering pipeline: from vertices to pixels.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  // ---- demo shaders (GLSL ES 1.00, works on WebGL1 and WebGL2) ----
  var DEMO_VS = [
    'attribute vec2 a_position;',
    'attribute vec4 a_color;',
    'uniform mat4 u_proj;',
    'varying vec4 v_color;',
    'void main() {',
    '  gl_Position = u_proj * vec4(a_position, 0.0, 1.0);',
    '  v_color = a_color;',
    '}',
  ].join('\n');

  var DEMO_FS = [
    'precision mediump float;',
    'varying vec4 v_color;',
    'uniform float u_useVarying;',
    'uniform vec4 u_color;',
    'void main() {',
    '  if (u_useVarying > 0.5) {',
    '    gl_FragColor = v_color;',
    '  } else {',
    '    gl_FragColor = u_color;',
    '  }',
    '}',
  ].join('\n');

  // ---- demo shaders: three backend versions for the teaching tabs ----
  var DEMO_WGSL = [
    '@group(0) @binding(0) var<uniform> u_proj: mat4x4<f32>;',
    '@group(0) @binding(1) var<uniform> u_color: vec4<f32>;',
    '@group(0) @binding(2) var<uniform> u_useVarying: f32;',
    '',
    'struct VertexOut {',
    '  @builtin(position) position: vec4<f32>,',
    '  @location(0) color: vec4<f32>,',
    '};',
    '',
    '@vertex',
    'fn vs_main(',
    '  @location(0) position: vec2<f32>,',
    '  @location(1) color: vec4<f32>,',
    ') -> VertexOut {',
    '  var result: VertexOut;',
    '  result.position = u_proj * vec4<f32>(position, 0.0, 1.0);',
    '  result.color = color;',
    '  return result;',
    '}',
    '',
    '@fragment',
    'fn fs_main(@location(0) color: vec4<f32>) -> @location(0) vec4<f32> {',
    '  if (u_useVarying > 0.5) {',
    '    return color;',
    '  }',
    '  return u_color;',
    '}',
  ].join('\n');

  var DEMO_GLSL3 = [
    '#version 300 es',
    '// ---- vertex shader ----',
    'layout(location = 0) in vec2 a_position;',
    'layout(location = 1) in vec4 a_color;',
    'uniform mat4 u_proj;',
    'out vec4 v_color;',
    'void main() {',
    '  gl_Position = u_proj * vec4(a_position, 0.0, 1.0);',
    '  v_color = a_color;',
    '}',
    '',
    '#version 300 es',
    '// ---- fragment shader ----',
    'precision mediump float;',
    'in vec4 v_color;',
    'uniform float u_useVarying;',
    'uniform vec4 u_color;',
    'out vec4 fragColor;',
    'void main() {',
    '  if (u_useVarying > 0.5) {',
    '    fragColor = v_color;',
    '  } else {',
    '    fragColor = u_color;',
    '  }',
    '}',
  ].join('\n');

  var DEMO_GLSL1 = [
    '// ---- vertex shader ----',
    DEMO_VS,
    '',
    '// ---- fragment shader ----',
    DEMO_FS,
  ].join('\n');

  var DEMO_NOTE =
    '<strong>实时演示：</strong>上面的 WebGL 三角形使用 <strong>WebGL1 · GLSL ES 1.00</strong> 版本（<code>attribute</code> / <code>varying</code> / <code>gl_FragColor</code>），它在 WebGL1 和 WebGL2 上下文中都能编译运行。' +
    '<br><strong>WebGL2 · GLSL ES 3.00：</strong>使用 <code>#version 300 es</code>、<code>in</code> / <code>out</code>、<code>layout(location = ...)</code> 和 <code>out vec4 fragColor</code>；语义与 ES 1.00 版本完全一致。WebGL2 也支持 UBO，但这个演示只有几个 uniform，直接用独立 uniform 更简单。' +
    '<br><strong>WebGPU · WGSL：</strong>顶点和片元写在同一个模块里，用 <code>@vertex</code> / <code>@fragment</code> 入口、<code>@builtin(position)</code>、<code>@location(n)</code> 传递数据；uniform 通过显式的 <code>@group(0) @binding(n)</code> 绑定，CPU 端需要创建对应的 bind group 和 uniform buffer。WGSL 没有 <code>gl_Position</code> / <code>gl_FragColor</code> 这类全局变量，而是通过结构体字段和返回值传递。' +
    '<br><strong>NDC z 范围：</strong>WebGL/OpenGL 的 NDC z 是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>。这个演示的顶点 z 固定为 0，落在两个范围内，所以同一份投影矩阵在两边都能显示；但真实场景的投影矩阵必须按目标 API 调整深度映射（gfx 的 WebGPU 后端在辅助材质渲染路径 <code>renderMaterialDrawsTo</code> 里用 <code>toWebGpuClipProjection</code> 做 <code>0.5z + 0.5w</code> 重映射）。' +
    '<br><strong>纹理坐标：</strong>这个演示不采样纹理；纹理坐标原点的差异见下方 gfx 默认着色器的说明。';

  // ---- real gfx default shaders: three backend versions (trimmed) ----
  var GFX_GLSL1 = [
    '// ---- vertex shader (DEFAULT_VERTEX_SHADER) ----',
    'attribute vec3 a_position;',
    'attribute vec4 a_color;',
    'attribute vec2 a_texCoord;',
    'attribute vec3 a_normal;',
    '',
    'uniform mat4 u_view;',
    'uniform mat4 u_projection;',
    '',
    'varying vec4 v_color;',
    'varying vec2 v_texCoord;',
    'varying vec3 v_normal;',
    'varying vec3 v_worldPos;',
    'varying float v_fogDepth;',
    '',
    'void main() {',
    '  vec4 viewPos = u_view * vec4(a_position, 1.0);',
    '  gl_Position = u_projection * viewPos;',
    '  v_color = a_color;',
    '  v_texCoord = a_texCoord;',
    '  v_normal = a_normal;',
    '  // a_position is in WORLD space (batch pre-transforms on CPU)',
    '  v_worldPos = a_position;',
    '  // FogExp2 uses view-space depth, exactly like three.js.',
    '  v_fogDepth = -viewPos.z;',
    '}',
    '',
    '// ---- fragment shader (DEFAULT_FRAGMENT_SHADER, trimmed) ----',
    'precision mediump float;',
    '',
    'varying vec4 v_color;',
    'varying vec2 v_texCoord;',
    'varying vec3 v_normal;',
    'varying vec3 v_worldPos;',
    'varying float v_fogDepth;',
    '',
    'uniform sampler2D u_texture;',
    'uniform bool u_useTexture;',
    'uniform bool u_useLighting;',
    'uniform vec3 u_lightDir;',
    'uniform vec3 u_ambient;',
    'uniform vec3 u_ground;',
    'uniform float u_sun;',
    'uniform vec3 u_fogColor;',
    'uniform float u_fogDensity;',
    'uniform bool u_useFog;',
    'uniform bool u_fogPost;',
    'uniform sampler2D u_shadowMap;',
    'uniform mat4 u_shadowMatrix;',
    'uniform bool u_useShadow;',
    'uniform bool u_skipTonemap;',
    '// 0 = no tone mapping, 1 = ACES, 2 = linear HDR (post owns the output)',
    'uniform int u_useTonemap;',
    'uniform bool u_srgbOut;',
    'uniform float u_alphaCutoff;',
    '',
    'void main() {',
    '  vec4 base = u_useTexture ? texture2D(u_texture, v_texCoord) : vec4(1.0);',
    '  vec3 color = base.rgb * v_color.rgb;',
    '  float alpha = base.a * v_color.a;',
    '  if (u_alphaCutoff > 0.0 && alpha < u_alphaCutoff) discard;',
    '',
    '  float shadowFactor = 1.0;',
    '  if (u_useShadow) {',
    '    vec4 sp = u_shadowMatrix * vec4(v_worldPos, 1.0);',
    '    vec3 uvz = sp.xyz / sp.w * 0.5 + 0.5;',
    '    // 3x3 PCF taps (omitted): shadowFactor = shadow / 9.0',
    '  }',
    '',
    '  if (u_useLighting) {',
    '    vec3 n = normalize(v_normal);',
    '    vec3 l = normalize(u_lightDir);',
    '    float diff = max(dot(n, l), 0.0);',
    '    vec3 hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y);',
    '    color *= hemi + u_sun * diff * shadowFactor;',
    '  }',
    '',
    '  float fogFactor = 0.0;',
    '  if (u_useFog) {',
    '    fogFactor = clamp(1.0 - exp(-u_fogDensity * u_fogDensity * v_fogDepth * v_fogDepth), 0.0, 1.0);',
    '    if (!u_fogPost) color = mix(color, u_fogColor, fogFactor);',
    '  }',
    '',
    '  // ACES runs on the unclamped HDR value, then the result is clamped.',
    '  if (u_useTonemap == 2) {',
    '    // Linear HDR target: post-processing owns the output transfer.',
    '  } else if (!u_skipTonemap) {',
    '    color = max(color, 0.0);',
    '    if (u_useTonemap == 1) {',
    '      color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);',
    '    }',
    '    color = clamp(color, 0.0, 1.0);',
    '    if (u_srgbOut) {',
    '      color = mix(',
    '        color * 12.92,',
    '        1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,',
    '        step(vec3(0.0031308), color)',
    '      );',
    '    } else {',
    '      color = pow(color, vec3(1.0 / 1.15));',
    '    }',
    '  } else {',
    '    color = clamp(color, 0.0, 1.0);',
    '  }',
    '',
    '  if (u_useFog && u_fogPost) color = mix(color, u_fogColor, fogFactor);',
    '',
    '  gl_FragColor = vec4(color, alpha);',
    '}',
  ].join('\n');

  var GFX_GLSL3 = [
    '#version 300 es',
    '// ---- vertex shader (DEFAULT_VERTEX_SHADER_ES3) ----',
    'in vec3 a_position;',
    'in vec4 a_color;',
    'in vec2 a_texCoord;',
    'in vec3 a_normal;',
    'in float a_texIndex;',
    '',
    'layout(std140) uniform Frame {',
    '  mat4 u_view;',
    '  mat4 u_projection;',
    '};',
    '',
    'out vec4 v_color;',
    'out vec2 v_texCoord;',
    'out vec3 v_normal;',
    'out vec3 v_worldPos;',
    'out float v_fogDepth;',
    'flat out int v_texIdx;',
    '',
    'void main() {',
    '  vec4 viewPos = u_view * vec4(a_position, 1.0);',
    '  gl_Position = u_projection * viewPos;',
    '  v_color = a_color;',
    '  v_texCoord = a_texCoord;',
    '  v_normal = a_normal;',
    '  // a_position is in WORLD space (batch pre-transforms on CPU)',
    '  v_worldPos = a_position;',
    '  v_fogDepth = -viewPos.z;',
    '  v_texIdx = int(a_texIndex);',
    '}',
    '',
    '#version 300 es',
    '// ---- fragment shader (DEFAULT_FRAGMENT_SHADER_ES3, trimmed) ----',
    'precision mediump float;',
    '',
    'in vec4 v_color;',
    'in vec2 v_texCoord;',
    'in vec3 v_normal;',
    'in vec3 v_worldPos;',
    'in float v_fogDepth;',
    'flat in int v_texIdx;',
    '',
    'uniform sampler2D u_tex[4];',
    'uniform bool u_useTexture;',
    'uniform bool u_useLighting;',
    'uniform vec3 u_lightDir;',
    'uniform vec3 u_ambient;',
    'uniform vec3 u_ground;',
    'uniform float u_sun;',
    'uniform vec3 u_fogColor;',
    'uniform float u_fogDensity;',
    'uniform bool u_useFog;',
    'uniform bool u_fogPost;',
    'uniform sampler2D u_shadowMap;',
    'uniform mat4 u_shadowMatrix;',
    'uniform bool u_useShadow;',
    'uniform bool u_skipTonemap;',
    '// 0 = no tone mapping, 1 = ACES, 2 = linear HDR (post owns the output)',
    'uniform int u_useTonemap;',
    'uniform bool u_srgbOut;',
    'uniform float u_alphaCutoff;',
    '',
    'out vec4 fragColor;',
    '',
    'void main() {',
    '  vec4 base;',
    '  if (u_useTexture) {',
    '    // GLSL ES forbids dynamic sampler-array indexing (ANGLE rejects even',
    '    // loop-index forms) — fully unrolled constant-index chain.',
    '    if (v_texIdx == 0) { base = texture(u_tex[0], v_texCoord); }',
    '    else if (v_texIdx == 1) { base = texture(u_tex[1], v_texCoord); }',
    '    else if (v_texIdx == 2) { base = texture(u_tex[2], v_texCoord); }',
    '    else { base = texture(u_tex[3], v_texCoord); }',
    '  } else {',
    '    base = vec4(1.0);',
    '  }',
    '  vec3 color = base.rgb * v_color.rgb;',
    '  float alpha = base.a * v_color.a;',
    '  if (u_alphaCutoff > 0.0 && alpha < u_alphaCutoff) discard;',
    '',
    '  float shadowFactor = 1.0;',
    '  if (u_useShadow) {',
    '    vec4 sp = u_shadowMatrix * vec4(v_worldPos, 1.0);',
    '    vec3 uvz = sp.xyz / sp.w * 0.5 + 0.5;',
    '    // 3x3 PCF taps (omitted): shadowFactor = shadow / 9.0',
    '  }',
    '',
    '  if (u_useLighting) {',
    '    vec3 n = normalize(v_normal);',
    '    vec3 l = normalize(u_lightDir);',
    '    float diff = max(dot(n, l), 0.0);',
    '    vec3 hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y);',
    '    color *= hemi + u_sun * diff * shadowFactor;',
    '  }',
    '',
    '  float fogFactor = 0.0;',
    '  if (u_useFog) {',
    '    fogFactor = clamp(1.0 - exp(-u_fogDensity * u_fogDensity * v_fogDepth * v_fogDepth), 0.0, 1.0);',
    '    if (!u_fogPost) color = mix(color, u_fogColor, fogFactor);',
    '  }',
    '',
    '  // ACES runs on the unclamped HDR value, then the result is clamped.',
    '  if (u_useTonemap == 2) {',
    '    // Linear HDR target: post-processing owns the output transfer.',
    '  } else if (!u_skipTonemap) {',
    '    color = max(color, 0.0);',
    '    if (u_useTonemap == 1) {',
    '      color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);',
    '    }',
    '    color = clamp(color, 0.0, 1.0);',
    '    if (u_srgbOut) {',
    '      color = mix(',
    '        color * 12.92,',
    '        1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,',
    '        step(vec3(0.0031308), color)',
    '      );',
    '    } else {',
    '      color = pow(color, vec3(1.0 / 1.15));',
    '    }',
    '  } else {',
    '    color = clamp(color, 0.0, 1.0);',
    '  }',
    '',
    '  if (u_useFog && u_fogPost) color = mix(color, u_fogColor, fogFactor);',
    '',
    '  fragColor = vec4(color, alpha);',
    '}',
  ].join('\n');

  var GFX_WGSL = [
    '// One uniform block shared by both stages (see FRAME_LAYOUT in gpu/shaders.ts).',
    'struct Uniforms {',
    '  view: mat4x4<f32>,',
    '  projection: mat4x4<f32>,',
    '  lightDir: vec3<f32>,',
    '  ambient: vec3<f32>,',
    '  useTexture: f32,',
    '  useLighting: f32,',
    '  useShadow: f32,',
    '  skipTonemap: f32,',
    '  alphaCutoff: f32,',
    '  shadowMatrix: mat4x4<f32>,',
    '  fogColor: vec3<f32>,',
    '  fogDensity: f32,',
    '  useFog: f32,',
    '  fogPost: f32,',
    '  srgbOut: f32,',
    '  ground: vec3<f32>,',
    '  sun: f32,',
    '  useTonemap: f32,',
    '  speckleStrength: f32,',
    '};',
    '',
    '@group(0) @binding(0) var<uniform> u: Uniforms;',
    '@group(0) @binding(1) var u_tex0: texture_2d<f32>;',
    '@group(0) @binding(2) var u_tex1: texture_2d<f32>;',
    '@group(0) @binding(3) var u_tex2: texture_2d<f32>;',
    '@group(0) @binding(4) var u_tex3: texture_2d<f32>;',
    '@group(0) @binding(5) var u_sampler0: sampler;',
    '@group(0) @binding(6) var u_shadowMap: texture_2d<f32>;',
    '@group(0) @binding(7) var u_speckle: texture_2d<f32>;',
    '@group(0) @binding(8) var u_sampler1: sampler;',
    '@group(0) @binding(9) var u_sampler2: sampler;',
    '@group(0) @binding(10) var u_sampler3: sampler;',
    '@group(0) @binding(11) var u_speckleSampler: sampler;',
    '',
    'struct VsOut {',
    '  @builtin(position) position: vec4<f32>,',
    '  @location(0) color: vec4<f32>,',
    '  @location(1) texCoord: vec2<f32>,',
    '  @location(2) normal: vec3<f32>,',
    '  @location(3) worldPos: vec3<f32>,',
    '  @location(4) fogDepth: f32,',
    '  @location(5) @interpolate(flat) texIdx: i32,',
    '};',
    '',
    '@vertex',
    'fn vs_main(',
    '  @location(0) position: vec3<f32>,',
    '  @location(1) color: vec4<f32>,',
    '  @location(2) texCoord: vec2<f32>,',
    '  @location(3) normal: vec3<f32>,',
    '  @location(4) texIndex: f32,',
    ') -> VsOut {',
    '  var out: VsOut;',
    '  let viewPos = u.view * vec4<f32>(position, 1.0);',
    '  out.position = u.projection * viewPos;',
    '  out.color = color;',
    '  out.texCoord = texCoord;',
    '  out.normal = normal;',
    '  // position is in WORLD space: the batch pre-transforms on the CPU.',
    '  out.worldPos = position;',
    '  out.fogDepth = -viewPos.z;',
    '  out.texIdx = i32(texIndex);',
    '  return out;',
    '}',
    '',
    'struct FsIn {',
    '  @location(0) color: vec4<f32>,',
    '  @location(1) texCoord: vec2<f32>,',
    '  @location(2) normal: vec3<f32>,',
    '  @location(3) worldPos: vec3<f32>,',
    '  @location(4) fogDepth: f32,',
    '  @location(5) @interpolate(flat) texIdx: i32,',
    '};',
    '',
    '@fragment',
    'fn fs_main(input: FsIn) -> @location(0) vec4<f32> {',
    '  var base: vec4<f32>;',
    '  // Explicit gradients keep textureSampleGrad in uniform control flow.',
    '  let dx = dpdx(input.texCoord);',
    '  let dy = dpdy(input.texCoord);',
    '  if (u.useTexture < 0.5) {',
    '    base = vec4<f32>(1.0);',
    '  } else if (input.texIdx == 0) {',
    '    base = textureSampleGrad(u_tex0, u_sampler0, input.texCoord, dx, dy);',
    '  } else if (input.texIdx == 1) {',
    '    base = textureSampleGrad(u_tex1, u_sampler1, input.texCoord, dx, dy);',
    '  } else if (input.texIdx == 2) {',
    '    base = textureSampleGrad(u_tex2, u_sampler2, input.texCoord, dx, dy);',
    '  } else {',
    '    base = textureSampleGrad(u_tex3, u_sampler3, input.texCoord, dx, dy);',
    '  }',
    '',
    '  var color = base.rgb * input.color.rgb;',
    '  let alpha = base.a * input.color.a;',
    '  if (u.alphaCutoff > 0.0 && alpha < u.alphaCutoff) {',
    '    discard;',
    '  }',
    '',
    '  var shadowFactor = 1.0;',
    '  if (u.useShadow > 0.5) {',
    '    let sp = u.shadowMatrix * vec4<f32>(input.worldPos, 1.0);',
    '    let uvz = (sp.xyz / sp.w) * 0.5 + 0.5;',
    '    // r32float shadow map: 3x3 textureLoad PCF (see full shader)',
    '  }',
    '',
    '  if (u.useLighting > 0.5) {',
    '    let n = normalize(input.normal);',
    '    let l = normalize(u.lightDir);',
    '    let diff = max(dot(n, l), 0.0);',
    '    let hemi = mix(u.ground, u.ambient, 0.5 + 0.5 * n.y);',
    '    color = color * (hemi + u.sun * diff * shadowFactor);',
    '  }',
    '',
    '  var fogFactor = 0.0;',
    '  if (u.useFog > 0.5) {',
    '    fogFactor = clamp(1.0 - exp(-u.fogDensity * u.fogDensity * input.fogDepth * input.fogDepth), 0.0, 1.0);',
    '    if (u.fogPost < 0.5) {',
    '      color = mix(color, u.fogColor, fogFactor);',
    '    }',
    '  }',
    '',
    '  if (u.skipTonemap > 0.5) {',
    '    color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));',
    '  } else {',
    '    // ACES compresses linear HDR highlights, so it runs on the unclamped',
    '    // non-negative colour and only the mapped result is clamped to [0, 1].',
    '    color = max(color, vec3<f32>(0.0));',
    '    if (u.useTonemap > 0.5) {',
    '      color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);',
    '    }',
    '    color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));',
    '    if (u.srgbOut > 0.5) {',
    '      let lo = color * 12.92;',
    '      let hi = 1.055 * pow(color, vec3<f32>(1.0 / 2.4)) - 0.055;',
    '      color = select(lo, hi, color >= vec3<f32>(0.0031308));',
    '    } else {',
    '      color = pow(color, vec3<f32>(1.0 / 1.15));',
    '    }',
    '  }',
    '',
    '  if (u.useFog > 0.5 && u.fogPost > 0.5) {',
    '    color = mix(color, u.fogColor, fogFactor);',
    '  }',
    '',
    '  return vec4<f32>(color, alpha);',
    '}',
  ].join('\n');

  var GFX_NOTE =
    '<strong>标准约定：</strong>WebGL/OpenGL 的 NDC z 范围是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>；WebGL 纹理坐标 <code>(0, 0)</code> 在左下角，WebGPU 在左上角，而图像数据通常以左上角为原点。' +
    '<br><strong>WebGL1 回退：</strong>WebGL1 版本使用单个 <code>u_texture</code>，每次 draw call 只绑定一张纹理；它没有 <code>flat</code> 整数 varying、没有 UBO、也不能用采样器数组，所以无法像 WebGL2 那样把 4 张纹理合并进一次 draw call。gfx 的 WebGL1 路径正是这样回退的（每个分组单独绑定纹理）。' +
    '<br><strong>WebGL2 专属：</strong>ES 3.00 版本使用 <code>#version 300 es</code>、<code>in</code> / <code>out</code>、<code>out vec4 fragColor</code>、<code>texture()</code>、<code>flat in int v_texIdx</code>、4 槽采样器数组 <code>u_tex[4]</code>，以及 <code>layout(std140) uniform Frame</code> UBO。GLSL ES 禁止对采样器数组做动态索引，所以代码用展开的常量索引 if-else 链选择纹理。' +
    '<br><strong>WebGPU · WGSL：</strong>使用 <code>@vertex</code> / <code>@fragment</code>、<code>@builtin(position)</code>、<code>@location</code>、<code>@group(0) @binding(n)</code> 的 uniform 与显式 <code>texture_2d&lt;f32&gt;</code> + <code>sampler</code> 绑定，整数纹理索引用 <code>@interpolate(flat)</code>。WebGPU 要求显式 bind group 和符合 WGSL 对齐规则的 uniform 布局。这里的 WGSL 节选与 gfx 的真实 WebGPU 后端（<code>packages/gfx/src/renderer/gpu/shaders.ts</code>）结构一致：所有 uniform 打包进一个 <code>Uniforms</code> 块（<code>@group(0) @binding(0)</code>），4 张纹理用 4 个独立绑定（binding 1..4）加常量索引链，sampler 在 binding 5/8/9/10（每个纹理槽一个，与 GL 的 per-texture sampler 对应），binding 6/7 分别是阴影贴图和表面颗粒纹理，binding 11 是颗粒纹理的 sampler；纹理采样用 <code>textureSampleGrad</code>（在统一控制流中用 <code>dpdx</code> / <code>dpdy</code> 取显式导数），阴影贴图是 <code>r32float</code>（不可过滤），所以 3×3 PCF 用 <code>textureLoad</code> 读取。' +
    '<br><strong>纹理坐标原点：</strong>OpenGL/WebGL 标准把纹理 <code>(0, 0)</code> 定义在左下角；WebGPU 定义在左上角，和图像数据的原点一致。WebGL 上传 DOM 图像时默认不翻转 Y（<code>UNPACK_FLIP_Y_WEBGL = false</code>），图像的第一行（顶部）会落到 <code>v = 0</code>，所以实际采样时 <code>v = 0</code> 对应图像顶部。gfx 的实现是：<code>createTexture</code>（<code>packages/gfx/src/utils.ts</code>）不设置 <code>UNPACK_FLIP_Y_WEBGL</code>，因此 DOM 图像源在 WebGL 中也是 <code>v = 0</code> 对应顶部；<code>billboard.ts</code>、<code>voxel.ts</code> 等组件据此把 <code>v = 0</code> 分配给图像顶部。gfx 的 WebGPU 后端用 <code>copyExternalImageToTexture</code> / <code>writeTexture</code> 上传图像，纹理坐标 <code>(0, 0)</code> 在左上角，<code>v = 0</code> 同样对应图像顶部。所以 gfx 的 WebGL 和 WebGPU 路径在 DOM 图像源上实际都采用 <code>v = 0</code> 对应顶部，尽管 WebGL 的 OpenGL 标准约定是左下角；其他 WebGL 代码可能选择翻转 Y 或在 shader 里翻转 V。' +
    '<br><strong>颜色输出：</strong>标准 sRGB 传输函数是分段曲线：<code>c ≤ 0.0031308</code> 时 <code>12.92·c</code>，否则 <code>1.055·c^(1/2.4) − 0.055</code>。默认片元着色器的 <code>u_useTonemap</code> 是整数模式：<code>0</code> 不映射、<code>1</code> 先对未裁剪的非负 HDR 颜色应用 ACES、<code>2</code> 输出线性 HDR（由后处理负责映射与传输）；ACES 的 <code>(x·(2.51x+0.03))/(x·(2.43x+0.59)+0.14)</code> 是 Narkowicz 的 ACES filmic 近似，映射后才 clamp 到 [0,1]。<code>colorSpace</code> 未设为 <code>\'srgb\'</code> 时用历史性的 <code>pow(color, vec3(1.0 / 1.15))</code> gamma lift；设置 <code>colorSpace: \'srgb\'</code> 后走标准分段曲线（<code>u_srgbOut</code>），并同时把输入的 CSS 颜色从 sRGB 解码到线性（<code>parseColor(..., \'srgb\')</code>）。启用 <code>post</code> 后处理时，场景先渲染到离屏目标，GL 批量 / 材质 pass 通过 <code>u_useTonemap = 2</code>、<code>u_srgbOut = 0</code> 写出线性 HDR，由后处理管线负责最终输出转换；<code>u_skipTonemap</code> 则跳过色调映射和输出传输（天空盒等）。雾默认在输出变换前混合，<code>fog.afterTonemap: true</code> 时通过 <code>u_fogPost</code> 改到输出变换之后（three.js 顺序）。' +
    '<br><strong>光照模型：</strong>默认着色器用的是简单的半球环境光 + Lambert 方向光（带 3×3 PCF 阴影），不是完整 PBR。gfx 的 PBR 材质路径（<code>packages/gfx/src/materials/pbr.ts</code>）实现了标准 Cook-Torrance 分解：<code>kD = (1 - F) * (1 - metallic)</code>、GGX/Trowbridge-Reitz 法线分布 D、Smith-Schlick 几何项 G（直接光 <code>k = (r+1)²/8</code>）、Schlick 菲涅耳 F；法线用逆转置矩阵变换，输出经 <code>sceneOutput</code>（雾、可选 ACES、sRGB / legacy 传输）处理，WebGPU 有对应的 <code>PBR_WGSL_OUTPUT</code> 变体。' +
    '<br><strong>gfx 策略：</strong>gfx 选择 WebGL2 优先、WebGL1 冻结（只保留旧路径），这是 gfx 的工程策略，不是 WebGL 标准的规定；WebGL 标准本身同时定义 WebGL1 和 WebGL2，且 WebGL2 向后兼容 GLSL ES 1.00。gfx 的 GL 后端使用 WebGL/OpenGL 的 NDC z <code>[-1, 1]</code>；WebGPU 后端复用同一套 <code>computeCameraMatrix</code> 投影矩阵，并在辅助材质渲染路径（<code>renderMaterialDrawsTo</code>，如平面反射）进入 WebGPU 前调用 <code>toWebGpuClipProjection</code>（<code>packages/gfx/src/renderer/gpu/index.ts</code>），按 <code>z\' = 0.5z + 0.5w</code> 把裁剪空间 z 重映射到 <code>[0, 1]</code>。主场景的批量/材质 pass 当前仍直接把投影矩阵写入 frame uniform。' +
    '<br><strong>说明：</strong>三个版本都是对 gfx 默认着色器核心路径的节选（纹理、顶点色、alpha 裁剪、半球光照、指数雾、ACES 色调映射、sRGB 输出）；完整源码还包含表面颗粒（<code>u_speckle</code> / <code>u_speckleStrength</code>）和完整的 3×3 PCF 循环。实时演示使用 GLSL ES 1.00，gfx 在 WebGL2 上会自动选择 ES 3.00 版本，在 WebGL1 上选择 ES 1.00 版本；WebGPU 后端使用 <code>gpu/shaders.ts</code> 的 WGSL 版本。';

  var GFX_DRAW_EXCERPT = [
    'if (resident) {',
    '  // The resident batch\'s own VAO + element buffer carry the geometry.',
    '  this.gl2!.bindVertexArray(resident.vao)',
    '  if (resident.allIndexed) {',
    '    this.gl2!.drawElements(gl.TRIANGLES, resident.totalIndices, gl.UNSIGNED_INT, 0)',
    '  } else {',
    '    this.gl2!.drawArrays(gl.TRIANGLES, 0, resident.totalVertices)',
    '  }',
    '} else if (allIndexed) {',
    '  // ...',
    '  gl.drawElements(gl.TRIANGLES, totalIndices, gl.UNSIGNED_INT, 0)',
    '} else {',
    '  gl.drawArrays(gl.TRIANGLES, 0, totalVertices)',
    '}',
  ].join('\n');

  var BLEND_EXCERPT = [
    'private applyMaterialBlend(blend: BlendMode, premultiplied: boolean): void {',
    '  const gl = this.gl',
    '  const srcRgb = premultiplied ? gl.ONE : gl.SRC_ALPHA',
    '  const blendFactors = (srcRGB, dstRGB, srcA, dstA) => {',
    '    if (gl.blendFuncSeparate) gl.blendFuncSeparate(srcRGB, dstRGB, srcA, dstA)',
    '    else gl.blendFunc(srcRGB, dstRGB)',
    '  }',
    '  switch (blend) {',
    '    case \'additive\':',
    '      blendFactors(srcRgb, gl.ONE, gl.ONE, gl.ONE)',
    '      break',
    '    case \'multiply\':',
    '      blendFactors(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)',
    '      break',
    '    case \'screen\':',
    '      blendFactors(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_COLOR)',
    '      break',
    '    default:',
    '      blendFactors(srcRgb, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)',
    '  }',
    '}',
  ].join('\n');

  // ---- pipeline stages ----
  var STAGES = [
    { id: 1, name: '顶点', desc: '世界坐标' },
    { id: 2, name: '顶点着色器', desc: 'NDC 坐标' },
    { id: 3, name: '光栅化', desc: '三角形 → 片元' },
    { id: 4, name: '片元着色器', desc: '插值颜色' },
    { id: 5, name: '最终画面', desc: '写入帧缓冲' },
  ];

  // ---- world rect for the Canvas2D pipeline demo ----
  var WORLD = { left: -200, right: 200, bottom: -120, top: 120 };
  var PROJ = M4.ortho(WORLD.left, WORLD.right, WORLD.bottom, WORLD.top, -1000, 1000);
  var CELL = 16;
  var FINE = 4;

  var VCOLORS = [
    T.color.parse('#4cc9f0'),
    T.color.parse('#7c5cff'),
    T.color.parse('#ffb703'),
  ];

  // ---- Canvas2D helpers ----

  function barycentric(ax, ay, bx, by, cx, cy, px, py) {
    var v0x = bx - ax, v0y = by - ay;
    var v1x = cx - ax, v1y = cy - ay;
    var v2x = px - ax, v2y = py - ay;
    var den = v0x * v1y - v1x * v0y;
    if (Math.abs(den) < 1e-9) return null;
    var v = (v2x * v1y - v1x * v2y) / den;
    var w = (v0x * v2y - v2x * v0y) / den;
    return [1 - v - w, v, w];
  }

  function forEachFragment(pts, cell, w, h, fn) {
    var minX = Math.min(pts[0][0], pts[1][0], pts[2][0]);
    var maxX = Math.max(pts[0][0], pts[1][0], pts[2][0]);
    var minY = Math.min(pts[0][1], pts[1][1], pts[2][1]);
    var maxY = Math.max(pts[0][1], pts[1][1], pts[2][1]);
    var i0 = Math.max(0, Math.floor(minX / cell));
    var i1 = Math.min(Math.ceil(w / cell) - 1, Math.floor(maxX / cell));
    var j0 = Math.max(0, Math.floor(minY / cell));
    var j1 = Math.min(Math.ceil(h / cell) - 1, Math.floor(maxY / cell));
    var count = 0;
    for (var j = j0; j <= j1; j++) {
      for (var i = i0; i <= i1; i++) {
        var cx = (i + 0.5) * cell;
        var cy = (j + 0.5) * cell;
        if (cx >= w || cy >= h) continue;
        var bc = barycentric(pts[0][0], pts[0][1], pts[1][0], pts[1][1], pts[2][0], pts[2][1], cx, cy);
        if (!bc) continue;
        if (bc[0] >= -1e-6 && bc[1] >= -1e-6 && bc[2] >= -1e-6) {
          count++;
          fn(i, j, cx, cy, bc);
        }
      }
    }
    return count;
  }

  function interpColor(bc) {
    var r = bc[0] * VCOLORS[0].r + bc[1] * VCOLORS[1].r + bc[2] * VCOLORS[2].r;
    var g = bc[0] * VCOLORS[0].g + bc[1] * VCOLORS[1].g + bc[2] * VCOLORS[2].g;
    var b = bc[0] * VCOLORS[0].b + bc[1] * VCOLORS[1].b + bc[2] * VCOLORS[2].b;
    return 'rgb(' + Math.round(r * 255) + ',' + Math.round(g * 255) + ',' + Math.round(b * 255) + ')';
  }

  function drawGridLines(ctx, xLines, yLines, toScreen, opts) {
    ctx.save();
    ctx.lineWidth = 1;
    for (var i = 0; i < xLines.length; i++) {
      var x = xLines[i];
      var p1 = toScreen(x, opts.yMin);
      var p2 = toScreen(x, opts.yMax);
      ctx.strokeStyle = x === 0 ? opts.axisColor : opts.gridColor;
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.stroke();
    }
    for (var j = 0; j < yLines.length; j++) {
      var y = yLines[j];
      var q1 = toScreen(opts.xMin, y);
      var q2 = toScreen(opts.xMax, y);
      ctx.strokeStyle = y === 0 ? opts.axisColor : opts.gridColor;
      ctx.beginPath();
      ctx.moveTo(q1[0], q1[1]);
      ctx.lineTo(q2[0], q2[1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawWorldGrid(ctx, w, h) {
    var xLines = [], yLines = [];
    for (var x = WORLD.left; x <= WORLD.right; x += 40) xLines.push(x);
    for (var y = WORLD.bottom; y <= WORLD.top; y += 40) yLines.push(y);
    var toScreen = function (wx, wy) { return M4.worldToScreen(PROJ, wx, wy, w, h); };
    drawGridLines(ctx, xLines, yLines, toScreen, {
      xMin: WORLD.left, xMax: WORLD.right, yMin: WORLD.bottom, yMax: WORLD.top,
      axisColor: 'rgba(147,164,195,0.55)',
      gridColor: 'rgba(42,63,107,0.55)',
    });

    ctx.save();
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.fillStyle = 'rgba(107,124,156,0.95)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (var i = 0; i < xLines.length; i++) {
      var p = toScreen(xLines[i], WORLD.bottom);
      if (p[0] > 20 && p[0] < w - 20) ctx.fillText(String(xLines[i]), p[0], h - 4);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (var j = 0; j < yLines.length; j++) {
      var q = toScreen(WORLD.left, yLines[j]);
      if (q[1] > 50 && q[1] < h - 20) ctx.fillText(String(yLines[j]), 4, q[1]);
    }
    ctx.restore();

    var o = toScreen(0, 0);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,183,3,0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(o[0], o[1], 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,183,3,0.9)';
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('(0, 0)', o[0] + 7, o[1] + 5);
    ctx.restore();
  }

  function drawNdcGrid(ctx, w, h) {
    var toScreen = function (nx, ny) {
      return [(nx * 0.5 + 0.5) * w, (1 - (ny * 0.5 + 0.5)) * h];
    };
    var lines = [-1, -0.5, 0, 0.5, 1];
    drawGridLines(ctx, lines, lines, toScreen, {
      xMin: -1, xMax: 1, yMin: -1, yMax: 1,
      axisColor: 'rgba(147,164,195,0.55)',
      gridColor: 'rgba(124,92,255,0.25)',
    });

    ctx.save();
    ctx.strokeStyle = 'rgba(124,92,255,0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
    ctx.restore();

    ctx.save();
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.fillStyle = 'rgba(107,124,156,0.95)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (var i = 0; i < lines.length; i++) {
      var p = toScreen(lines[i], -1);
      if (p[0] > 20 && p[0] < w - 20) ctx.fillText(String(lines[i]), p[0], h - 4);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (var j = 0; j < lines.length; j++) {
      var q = toScreen(-1, lines[j]);
      if (q[1] > 50 && q[1] < h - 20) ctx.fillText(String(lines[j]), 4, q[1]);
    }
    ctx.restore();
  }

  function drawPixelGrid(ctx, w, h, cell, color) {
    ctx.save();
    ctx.strokeStyle = color || 'rgba(42,63,107,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var x = 0; x <= w; x += cell) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    for (var y = 0; y <= h; y += cell) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawTriangleOutline(ctx, pts, color, width) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[1][0], pts[1][1]);
    ctx.lineTo(pts[2][0], pts[2][1]);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  function drawVertexDots(ctx, pts, labels, w, h) {
    ctx.save();
    ctx.font = '11px ui-monospace, Menlo, monospace';
    for (var i = 0; i < 3; i++) {
      ctx.fillStyle = T.color.css(VCOLORS[i]);
      ctx.strokeStyle = '#060a14';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pts[i][0], pts[i][1], 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e8eefb';
      var right = pts[i][0] > w - 90;
      var top = pts[i][1] < 40;
      ctx.textAlign = right ? 'right' : 'left';
      ctx.textBaseline = top ? 'top' : 'bottom';
      ctx.fillText(labels[i], pts[i][0] + (right ? -10 : 10), pts[i][1] + (top ? 10 : -8));
    }
    ctx.restore();
  }

  function drawBadge(ctx, text) {
    ctx.save();
    ctx.font = '600 12px ui-monospace, Menlo, monospace';
    var tw = ctx.measureText(text).width;
    T.roundRect(ctx, 12, 12, tw + 20, 26, 8);
    ctx.fillStyle = 'rgba(10,16,32,0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(76,201,240,0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#4cc9f0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 22, 25);
    ctx.restore();
  }

  T.registerChapter({
    id: 'pipeline',
    num: '01',
    group: '基础',
    title: '渲染管线：从顶点到像素',
    subtitle: 'GPU 只做几件事：跑顶点着色器、把三角形光栅化成片元、跑片元着色器、写进帧缓冲。',

    render: function () {
      var tabsHtml = STAGES.map(function (s) {
        return '<button type="button" class="tab" data-stage="' + s.id + '">' + s.id + ' · ' + T.escapeHtml(s.name) + '</button>';
      }).join('');

      return (
        '<div class="prose">' +
        '<h3>一条流水线，五个站点</h3>' +
        '<p>GPU 画一个三角形，并不是“把三个点连起来涂色”这么简单。它是一条固定顺序的流水线：数据从 CPU 上传到 GPU，依次经过<strong>顶点着色器 → 图元装配 → 光栅化 → 片元着色器 → 混合/深度</strong>，最后写进帧缓冲（framebuffer），也就是你看到的画布。</p>' +
        '<div class="callout"><div class="callout-title">术语解释：先认识几个词</div>' +
        '<p><strong>顶点（vertex）</strong>：几何体的角点，比如三角形的三个角。<strong>片元（fragment）</strong>：光栅化后“候选像素”，可以理解为“还没通过深度/混合测试的像素”。<strong>光栅化（rasterization）</strong>：把三角形变成它覆盖到的片元。<strong>帧缓冲（framebuffer）</strong>：GPU 正在画的那张“画布”，最后显示到屏幕。</p>' +
        '<p><strong>着色器（shader）</strong>：跑在 GPU 上的小程序；顶点着色器每个顶点跑一次，片元着色器每个片元跑一次。<strong>GLSL / WGSL</strong>：WebGL 用 GLSL，WebGPU 用 WGSL，都是着色器语言。<strong>draw call</strong>：CPU 让 GPU 画一次的命令。<strong>NDC（Normalized Device Coordinates，标准化设备坐标）</strong>：裁剪空间除以 w 后的 [-1,1] 坐标。</p>' +
        '<p><strong>VAO（Vertex Array Object，顶点数组对象）</strong>：把“顶点缓冲怎么读”打包起来的对象；<strong>UBO（Uniform Buffer Object，统一缓冲对象）</strong>：把多个 uniform 打包进一块缓冲；<strong>FBO（Framebuffer Object，帧缓冲对象）</strong>：离屏渲染目标，先把画面画到纹理而不是屏幕；<strong>bind group（绑定组）</strong>：WebGPU 里把 uniform buffer、纹理、采样器打包绑定给着色器的一组资源。</p>' +
        '</div>' +
        '<style>' +
        '@media (max-width: 640px) {' +
        '  #ch01-pipeline-diagram svg, #ch01-dataflow-diagram svg, #ch01-clip-ndc-diagram svg, #ch01-backends-diagram svg { min-width: 760px; }' +
        '}' +
        '</style>' +
        '<div class="diagram" id="ch01-pipeline-diagram">' +
        '<svg viewBox="0 0 860 110" width="860" height="110" role="img" aria-label="渲染管线阶段示意图">' +
        '<defs><marker id="ch01-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#4cc9f0"/></marker></defs>' +
        '<g font-family="ui-monospace, Menlo, monospace" font-size="11">' +
        '<rect x="10" y="25" width="110" height="60" rx="9" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="65" y="49" text-anchor="middle" fill="#cfe0fb">顶点数据</text>' +
        '<text x="65" y="67" text-anchor="middle" fill="#93a4c3" font-size="10">attributes</text>' +
        '<rect x="130" y="25" width="110" height="60" rx="9" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="185" y="49" text-anchor="middle" fill="#cfe0fb">顶点着色器</text>' +
        '<text x="185" y="67" text-anchor="middle" fill="#93a4c3" font-size="10">per vertex</text>' +
        '<rect x="250" y="25" width="110" height="60" rx="9" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="305" y="49" text-anchor="middle" fill="#cfe0fb">图元装配</text>' +
        '<text x="305" y="67" text-anchor="middle" fill="#93a4c3" font-size="10">triangles</text>' +
        '<rect x="370" y="25" width="110" height="60" rx="9" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="425" y="49" text-anchor="middle" fill="#cfe0fb">光栅化</text>' +
        '<text x="425" y="67" text-anchor="middle" fill="#93a4c3" font-size="10">→ fragments</text>' +
        '<rect x="490" y="25" width="110" height="60" rx="9" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="545" y="49" text-anchor="middle" fill="#cfe0fb">片元着色器</text>' +
        '<text x="545" y="67" text-anchor="middle" fill="#93a4c3" font-size="10">per fragment</text>' +
        '<rect x="610" y="25" width="110" height="60" rx="9" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="665" y="49" text-anchor="middle" fill="#cfe0fb">混合 / 深度</text>' +
        '<text x="665" y="67" text-anchor="middle" fill="#93a4c3" font-size="10">blend / depth</text>' +
        '<rect x="730" y="25" width="110" height="60" rx="9" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="785" y="49" text-anchor="middle" fill="#cfe0fb">帧缓冲</text>' +
        '<text x="785" y="67" text-anchor="middle" fill="#93a4c3" font-size="10">framebuffer</text>' +
        '<g stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch01-arrow)">' +
        '<line x1="120" y1="55" x2="128" y2="55"/>' +
        '<line x1="240" y1="55" x2="248" y2="55"/>' +
        '<line x1="360" y1="55" x2="368" y2="55"/>' +
        '<line x1="480" y1="55" x2="488" y2="55"/>' +
        '<line x1="600" y1="55" x2="608" y2="55"/>' +
        '<line x1="720" y1="55" x2="728" y2="55"/>' +
        '</g>' +
        '</g>' +
        '</svg>' +
        '<div class="diagram-caption">图 1-1 · 渲染管线的主要阶段</div>' +
        '</div>' +
        '<p>先记住三种在着色器之间流动的数据：</p>' +
        '<ul>' +
        '<li><strong>attribute（属性）</strong>：每个顶点一份的输入，例如 <code>a_position</code>、<code>a_color</code>。GPU 为每个顶点读取一次，所以三角形的三个顶点可以有不同的位置和颜色。</li>' +
        '<li><strong>uniform（统一变量）</strong>：一次 draw call 内所有顶点、所有片元都相同的值，例如投影矩阵 <code>u_projection</code>、相机矩阵 <code>u_view</code>，或者一个纯色 <code>u_color</code>。CPU 设置一次，GPU 全程共用。</li>' +
        '<li><strong>varying（易变变量）</strong>：顶点着色器的输出、片元着色器的输入。GPU 会在三角形内部按重心坐标对它做<strong>插值</strong>，所以三个顶点各给一个颜色，中间就会自动渐变。</li>' +
        '</ul>' +
        '<div class="diagram" id="ch01-dataflow-diagram">' +
        '<svg viewBox="0 0 940 280" width="940" height="280" role="img" aria-label="渲染管线数据流示意图">' +
        '<defs>' +
        '<marker id="ch01-dataflow-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#4cc9f0"/></marker>' +
        '<marker id="ch01-dataflow-arrow-amber" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#ffb703"/></marker>' +
        '</defs>' +
        '<g font-family="ui-monospace, Menlo, monospace" font-size="11">' +
        '<rect x="20" y="80" width="140" height="70" rx="9" fill="rgba(19,32,60,0.85)" stroke="#4cc9f0"/>' +
        '<text x="90" y="106" text-anchor="middle" fill="#cfe0fb">顶点缓冲</text>' +
        '<text x="90" y="124" text-anchor="middle" fill="#93a4c3" font-size="10">attributes</text>' +
        '<text x="90" y="140" text-anchor="middle" fill="#93a4c3" font-size="9">每顶点一份</text>' +
        '<rect x="200" y="80" width="150" height="70" rx="9" fill="rgba(19,32,60,0.85)" stroke="#7c5cff"/>' +
        '<text x="275" y="106" text-anchor="middle" fill="#cfe0fb">顶点着色器</text>' +
        '<text x="275" y="124" text-anchor="middle" fill="#93a4c3" font-size="10">per vertex</text>' +
        '<text x="275" y="140" text-anchor="middle" fill="#93a4c3" font-size="9">gl_Position</text>' +
        '<rect x="390" y="80" width="130" height="70" rx="9" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="455" y="106" text-anchor="middle" fill="#cfe0fb">图元装配</text>' +
        '<text x="455" y="124" text-anchor="middle" fill="#93a4c3" font-size="10">triangles</text>' +
        '<rect x="560" y="80" width="130" height="70" rx="9" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="625" y="106" text-anchor="middle" fill="#cfe0fb">光栅化</text>' +
        '<text x="625" y="124" text-anchor="middle" fill="#93a4c3" font-size="10">→ fragments</text>' +
        '<text x="625" y="140" text-anchor="middle" fill="#93a4c3" font-size="9">重心坐标</text>' +
        '<rect x="730" y="80" width="170" height="70" rx="9" fill="rgba(19,32,60,0.85)" stroke="#3ddc97"/>' +
        '<text x="815" y="106" text-anchor="middle" fill="#cfe0fb">片元着色器</text>' +
        '<text x="815" y="124" text-anchor="middle" fill="#93a4c3" font-size="10">per fragment</text>' +
        '<text x="815" y="140" text-anchor="middle" fill="#93a4c3" font-size="9">gl_FragColor</text>' +
        '<rect x="730" y="200" width="170" height="60" rx="9" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="815" y="226" text-anchor="middle" fill="#cfe0fb">混合 / 深度</text>' +
        '<text x="815" y="244" text-anchor="middle" fill="#93a4c3" font-size="10">blend / depth</text>' +
        '<rect x="520" y="200" width="150" height="60" rx="9" fill="rgba(19,32,60,0.85)" stroke="#ffb703"/>' +
        '<text x="595" y="226" text-anchor="middle" fill="#cfe0fb">帧缓冲</text>' +
        '<text x="595" y="244" text-anchor="middle" fill="#93a4c3" font-size="10">framebuffer</text>' +
        '<rect x="200" y="10" width="150" height="45" rx="8" fill="rgba(19,32,60,0.85)" stroke="#7c5cff" stroke-dasharray="4 3"/>' +
        '<text x="275" y="29" text-anchor="middle" fill="#c9b8ff" font-size="10">uniforms</text>' +
        '<text x="275" y="44" text-anchor="middle" fill="#93a4c3" font-size="9">每次 draw call 一份</text>' +
        '<rect x="730" y="10" width="170" height="45" rx="8" fill="rgba(19,32,60,0.85)" stroke="#3ddc97" stroke-dasharray="4 3"/>' +
        '<text x="815" y="29" text-anchor="middle" fill="#c9b8ff" font-size="10">uniforms</text>' +
        '<text x="815" y="44" text-anchor="middle" fill="#93a4c3" font-size="9">每次 draw call 一份</text>' +
        '<g stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch01-dataflow-arrow)">' +
        '<line x1="160" y1="115" x2="198" y2="115"/>' +
        '<line x1="350" y1="115" x2="388" y2="115"/>' +
        '<line x1="520" y1="115" x2="558" y2="115"/>' +
        '<line x1="690" y1="115" x2="728" y2="115"/>' +
        '<line x1="815" y1="150" x2="815" y2="198"/>' +
        '<line x1="730" y1="230" x2="672" y2="230"/>' +
        '</g>' +
        '<g stroke="#7c5cff" stroke-width="1.2" stroke-dasharray="3 3" marker-end="url(#ch01-dataflow-arrow)">' +
        '<line x1="275" y1="55" x2="275" y2="78"/>' +
        '</g>' +
        '<g stroke="#3ddc97" stroke-width="1.2" stroke-dasharray="3 3" marker-end="url(#ch01-dataflow-arrow)">' +
        '<line x1="815" y1="55" x2="815" y2="78"/>' +
        '</g>' +
        '<path d="M300,80 L300,65 L740,65 L740,80" fill="none" stroke="#ffb703" stroke-width="1.5" stroke-dasharray="5 4" marker-end="url(#ch01-dataflow-arrow-amber)"/>' +
        '<text x="570" y="60" text-anchor="middle" fill="#ffb703" font-size="10">varyings：在三角形内插值</text>' +
        '<text x="90" y="170" text-anchor="middle" fill="#6b7c9c" font-size="9">CPU 上传</text>' +
        '<text x="455" y="170" text-anchor="middle" fill="#6b7c9c" font-size="9">GPU 执行</text>' +
        '</g>' +
        '</svg>' +
        '<div class="diagram-caption">图 1-2 · 数据流：attributes 每顶点一份，uniforms 每次 draw call 一份，varyings 在光栅化时插值</div>' +
        '</div>' +
        '<p>顶点着色器<strong>每个顶点执行一次</strong>（一个三角形 3 次），负责把顶点从世界坐标变换到裁剪空间，写入 <code>gl_Position</code>。光栅化把三角形覆盖到的每个像素中心变成一个<strong>片元</strong>（fragment），并算出它到三个顶点的重心权重。片元着色器<strong>每个片元执行一次</strong>（可能成百上千次），决定这个片元的颜色。最后，片元经过深度测试和混合，写入帧缓冲。</p>' +
        '<p>不同图形 API 的管线阶段相同，但有些约定不同：WebGL/OpenGL 的 NDC z 范围是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>；WebGL 纹理坐标 <code>(0, 0)</code> 在左下角，WebGPU 在左上角。这些差异会影响投影矩阵和纹理采样，后面的 shader 标签页会逐一说明。</p>' +
        '<div class="diagram" id="ch01-clip-ndc-diagram">' +
        '<svg viewBox="0 0 900 260" width="900" height="260" role="img" aria-label="裁剪空间到 NDC 再到屏幕像素的示意图">' +
        '<defs><marker id="ch01-clip-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#ffb703"/></marker></defs>' +
        '<g font-family="ui-monospace, Menlo, monospace" font-size="11">' +
        '<text x="140" y="28" text-anchor="middle" fill="#cfe0fb">① 裁剪空间 clip</text>' +
        '<text x="140" y="44" text-anchor="middle" fill="#93a4c3" font-size="9">x, y, z ∈ [-w, w]</text>' +
        '<rect x="20" y="52" width="240" height="180" rx="10" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
        '<rect x="60" y="70" width="160" height="120" fill="none" stroke="rgba(147,164,195,0.35)" stroke-dasharray="4 4"/>' +
        '<line x1="60" y1="130" x2="220" y2="130" stroke="rgba(147,164,195,0.35)"/>' +
        '<line x1="140" y1="70" x2="140" y2="190" stroke="rgba(147,164,195,0.35)"/>' +
        '<polygon points="92,154 252,166 144,112" fill="rgba(76,201,240,0.12)" stroke="#4cc9f0" stroke-width="1.5"/>' +
        '<circle cx="92" cy="154" r="3.5" fill="#4cc9f0"/><circle cx="252" cy="166" r="3.5" fill="#7c5cff"/><circle cx="144" cy="112" r="3.5" fill="#ffb703"/>' +
        '<text x="84" y="168" fill="#93a4c3" font-size="9">A</text><text x="230" y="180" fill="#93a4c3" font-size="9">B</text><text x="150" y="106" fill="#93a4c3" font-size="9">C</text>' +
        '<text x="140" y="210" text-anchor="middle" fill="#6b7c9c" font-size="9">w = 1.0 / 2.0 / 0.5</text>' +
        '<text x="450" y="28" text-anchor="middle" fill="#cfe0fb">② NDC</text>' +
        '<text x="450" y="44" text-anchor="middle" fill="#93a4c3" font-size="9">x, y ∈ [-1, 1]</text>' +
        '<rect x="330" y="52" width="240" height="180" rx="10" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
        '<rect x="370" y="70" width="160" height="120" fill="none" stroke="rgba(147,164,195,0.35)" stroke-dasharray="4 4"/>' +
        '<line x1="370" y1="130" x2="530" y2="130" stroke="rgba(147,164,195,0.35)"/>' +
        '<line x1="450" y1="70" x2="450" y2="190" stroke="rgba(147,164,195,0.35)"/>' +
        '<polygon points="402,154 506,148 458,94" fill="rgba(124,92,255,0.12)" stroke="#7c5cff" stroke-width="1.5"/>' +
        '<circle cx="402" cy="154" r="3.5" fill="#4cc9f0"/><circle cx="506" cy="148" r="3.5" fill="#7c5cff"/><circle cx="458" cy="94" r="3.5" fill="#ffb703"/>' +
        '<text x="394" y="168" fill="#93a4c3" font-size="9">A</text><text x="512" y="162" fill="#93a4c3" font-size="9">B</text><text x="463" y="88" fill="#93a4c3" font-size="9">C</text>' +
        '<text x="450" y="210" text-anchor="middle" fill="#6b7c9c" font-size="9">A(-0.6,-0.4) B(0.7,-0.3) C(0.1,0.6)</text>' +
        '<text x="760" y="28" text-anchor="middle" fill="#cfe0fb">③ 屏幕像素 screen</text>' +
        '<text x="760" y="44" text-anchor="middle" fill="#93a4c3" font-size="9">[0, W] × [0, H]，y 向下</text>' +
        '<rect x="640" y="52" width="240" height="180" rx="10" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
        '<rect x="680" y="70" width="160" height="120" fill="none" stroke="rgba(147,164,195,0.35)" stroke-dasharray="4 4"/>' +
        '<line x1="680" y1="130" x2="840" y2="130" stroke="rgba(147,164,195,0.35)"/>' +
        '<line x1="760" y1="70" x2="760" y2="190" stroke="rgba(147,164,195,0.35)"/>' +
        '<polygon points="712,154 816,148 768,94" fill="rgba(61,220,151,0.12)" stroke="#3ddc97" stroke-width="1.5"/>' +
        '<circle cx="712" cy="154" r="3.5" fill="#4cc9f0"/><circle cx="816" cy="148" r="3.5" fill="#7c5cff"/><circle cx="768" cy="94" r="3.5" fill="#ffb703"/>' +
        '<text x="704" y="168" fill="#93a4c3" font-size="9">A</text><text x="822" y="162" fill="#93a4c3" font-size="9">B</text><text x="774" y="88" fill="#93a4c3" font-size="9">C</text>' +
        '<text x="760" y="210" text-anchor="middle" fill="#6b7c9c" font-size="9">A(160,420) B(680,390) C(440,120)</text>' +
        '<g stroke="#ffb703" stroke-width="1.5" marker-end="url(#ch01-clip-arrow)">' +
        '<line x1="260" y1="130" x2="328" y2="130"/>' +
        '<line x1="570" y1="130" x2="638" y2="130"/>' +
        '</g>' +
        '<text x="295" y="120" text-anchor="middle" fill="#ffb703" font-size="10">÷ w</text>' +
        '<text x="605" y="120" text-anchor="middle" fill="#ffb703" font-size="10">viewport</text>' +
        '<text x="450" y="250" text-anchor="middle" fill="#93a4c3" font-size="10">裁剪空间 → 除以 w（透视除法）→ NDC [-1, 1] → 视口变换（y 翻转）→ 屏幕像素</text>' +
        '</g>' +
        '</svg>' +
        '<div class="diagram-caption">图 1-3 · 裁剪空间 → NDC → 屏幕像素：透视除法与视口变换</div>' +
        '</div>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>管线五阶段：拖动顶点，逐阶段观察</h3><span class="demo-hint">Canvas2D 模拟</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<div class="tabs" id="ch01-stage-tabs">' + tabsHtml + '</div>' +
        '<canvas id="ch01-pipeline-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>拖动三个顶点 · 世界坐标 x∈[-200,200], y∈[-120,120]</span><span id="ch01-pipeline-caption"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch01-pipeline-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch01-pipeline-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>一帧的生命周期：CPU 和 GPU 在忙什么</h3>' +
        '<p>上面的演示把管线拆成五个站点，但真实的一帧还包含 CPU 侧的工作：改数据、上传缓冲、发 draw call，然后 GPU 才跑顶点/片元着色器，最后把结果呈现到屏幕。下面的动画把一帧拆成 6 步，数据包会依次经过它们；注意 CPU 和 GPU 是<strong>异步</strong>的——CPU 发完命令就可以去准备下一帧，GPU 在后台慢慢画。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>帧生命周期：从改数据到上屏</h3><span class="demo-hint">Canvas2D · 逐步播放</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch01-frame-canvas" class="short"></canvas><div class="stage-caption"><span>一个数据包依次经过 CPU 与 GPU 阶段</span><span id="ch01-frame-caption"></span></div></div>' +
        '<div class="controls" id="ch01-frame-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch01-frame-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>脏标记：改一个节点，为什么要重画整棵树？</h3>' +
        '<p>渲染器不会每帧都傻傻地重画所有东西。组件数据变化时，会先给自己打上<strong>脏标记（dirty flag）</strong>，然后沿着父节点一路向上传播到根；根节点发现“有脏东西”，就向浏览器申请下一帧（<code>requestAnimationFrame</code>）。到了下一帧，渲染器再沿着树向下重绘受影响的节点。下面的动画把“向上标脏 → 调度一帧 → 向下重绘”三步拆开，点击任意节点或打开自动触发观察。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>脏标记与重绘传播</h3><span class="demo-hint">Canvas2D · 点击节点触发</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch01-dirty-canvas" class="short"></canvas><div class="stage-caption"><span>红色向上：标记脏；绿色向下：重绘</span><span id="ch01-dirty-caption"></span></div></div>' +
        '<div class="controls" id="ch01-dirty-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch01-dirty-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>为什么颜色会渐变？varying 的插值</h3>' +
        '<p>在上面的演示里，阶段 3 的每个小格中心就是一个片元中心；阶段 4 给每个片元算颜色时，用的是三个顶点颜色的<strong>加权平均</strong>：权重就是该片元的重心坐标 (w<sub>A</sub>, w<sub>B</sub>, w<sub>C</sub>)，三者之和为 1。在顶点 A 处权重是 (1, 0, 0)，在三角形中心是 (1/3, 1/3, 1/3)。</p>' +
        '<p>这就是 <code>varying</code> 的含义：顶点着色器给每个顶点写一个值，光栅化阶段自动在三角形内部插值，片元着色器拿到的已经是插值后的结果。而 <code>uniform</code> 不参与插值——所有片元读到的是同一个值。下面的 WebGL 演示把这两种情况放在同一个三角形上，拖动顶点或切换开关，观察 GPU 实际算出的结果。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>GPU 插值：varying vs uniform</h3><span class="demo-hint">WebGL · 1 draw call</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch01-gl-canvas" class="tall"></canvas><div class="stage-caption"><span>拖动三个顶点 · 演示相机：世界原点在画布中心，y 向上</span><span id="ch01-gl-caption"></span></div></div>' +
        '<div class="controls" id="ch01-gl-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch01-gl-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个演示的着色器只有十几行，但已经包含了管线的全部要素：<code>a_position</code> / <code>a_color</code> 是 attribute，<code>u_proj</code> / <code>u_useVarying</code> / <code>u_color</code> 是 uniform，<code>v_color</code> 是 varying。顶点着色器把世界坐标乘上投影矩阵写入 <code>gl_Position</code>，片元着色器根据开关决定输出插值后的 <code>v_color</code> 还是统一的 <code>u_color</code>。下面用三个标签页给出同一对 shader 在 WebGPU（WGSL）、WebGL2（GLSL ES 3.00）和 WebGL1（GLSL ES 1.00）下的写法。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是每个顶点的 <code>a_position</code>（位置）和 <code>a_color</code>（颜色），以及全局的 <code>u_proj</code>（投影矩阵）。步骤只有两步：① 顶点着色器把位置乘矩阵得到裁剪空间坐标，并把颜色原样传给 <code>v_color</code>；② 片元着色器根据 <code>u_useVarying</code> 选择“用插值后的 <code>v_color</code>”还是“用统一的 <code>u_color</code>”。输出是每个片元的颜色 <code>gl_FragColor</code>。三个标签页的数学完全一样，只是语法不同：WebGL1 用 <code>attribute</code>/<code>varying</code>/<code>gl_FragColor</code>，WebGL2 用 <code>in</code>/<code>out</code>/<code>fragColor</code>，WebGPU 用 <code>@vertex</code>/<code>@fragment</code> 和结构体返回值。</p>' +
        '</div>' +
        T.shaderTabs({
          title: '本章演示着色器：顶点 + 片元（三种后端）',
          file: '本章演示 · 实时运行版本为 GLSL ES 1.00',
          webgpu: DEMO_WGSL,
          webgl2: DEMO_GLSL3,
          webgl1: DEMO_GLSL1,
          note: DEMO_NOTE,
        }) +
        '<div class="diagram" id="ch01-backends-diagram">' +
        '<svg viewBox="0 0 900 300" width="900" height="300" role="img" aria-label="WebGL1、WebGL2 与 WebGPU 着色器写法对照">' +
        '<g font-family="ui-monospace, Menlo, monospace" font-size="11">' +
        '<text x="450" y="22" text-anchor="middle" fill="#cfe0fb">同一对顶点 + 片元着色器，三种后端写法</text>' +
        '<rect x="20" y="40" width="260" height="36" rx="8" fill="rgba(76,201,240,0.12)" stroke="#4cc9f0"/>' +
        '<text x="150" y="63" text-anchor="middle" fill="#4cc9f0">WebGL1 · GLSL ES 1.00</text>' +
        '<rect x="320" y="40" width="260" height="36" rx="8" fill="rgba(124,92,255,0.12)" stroke="#7c5cff"/>' +
        '<text x="450" y="63" text-anchor="middle" fill="#c9b8ff">WebGL2 · GLSL ES 3.00</text>' +
        '<rect x="620" y="40" width="260" height="36" rx="8" fill="rgba(61,220,151,0.12)" stroke="#3ddc97"/>' +
        '<text x="750" y="63" text-anchor="middle" fill="#3ddc97">WebGPU · WGSL</text>' +
        '<rect x="20" y="86" width="260" height="170" rx="10" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
        '<rect x="320" y="86" width="260" height="170" rx="10" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
        '<rect x="620" y="86" width="260" height="170" rx="10" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
        '<g fill="#cfe0fb" font-size="10">' +
        '<text x="36" y="112">attribute / varying</text>' +
        '<text x="36" y="138">gl_Position / gl_FragColor</text>' +
        '<text x="36" y="164">独立 uniform</text>' +
        '<text x="36" y="190">单张纹理（每次 draw 绑定）</text>' +
        '<text x="36" y="216">NDC z [-1, 1]</text>' +
        '<text x="36" y="242">纹理 (0,0) 左下（标准）</text>' +
        '<text x="336" y="112">#version 300 es</text>' +
        '<text x="336" y="138">in / out / layout(location)</text>' +
        '<text x="336" y="164">out vec4 fragColor</text>' +
        '<text x="336" y="190">std140 UBO + sampler2D[4]</text>' +
        '<text x="336" y="216">flat in int + texture()</text>' +
        '<text x="336" y="242">NDC z [-1, 1]</text>' +
        '<text x="636" y="112">@vertex / @fragment</text>' +
        '<text x="636" y="138">@builtin(position) / @location</text>' +
        '<text x="636" y="164">@group(0) @binding(n)</text>' +
        '<text x="636" y="190">texture_2d + sampler</text>' +
        '<text x="636" y="216">textureSample()</text>' +
        '<text x="636" y="242">NDC z [0, 1]</text>' +
        '</g>' +
        '<text x="450" y="282" text-anchor="middle" fill="#93a4c3" font-size="10">管线阶段相同；差异在语法、绑定方式、NDC z 范围与纹理原点。</text>' +
        '</g>' +
        '</svg>' +
        '<div class="diagram-caption">图 1-4 · 三种后端的着色器写法对照（对应上方三个标签页）</div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>gfx 的真实着色器与 draw call</h3>' +
        '<p>从标准角度看，gfx 的默认着色器就是一个普通的顶点/片元着色器对：顶点着色器把世界坐标乘上 view × projection 得到裁剪空间坐标，片元着色器做纹理采样、光照、雾和颜色输出。gfx 的实现是 <code>DEFAULT_VERTEX_SHADER</code> / <code>DEFAULT_FRAGMENT_SHADER</code>（WebGL1）和 <code>DEFAULT_VERTEX_SHADER_ES3</code> / <code>DEFAULT_FRAGMENT_SHADER_ES3</code>（WebGL2）：顶点着色器接收 <code>a_position</code>（批处理渲染器已经在 CPU 上把局部顶点变换到了<strong>世界空间</strong>），乘上 <code>u_view</code> 和 <code>u_projection</code> 得到 <code>gl_Position</code>，并把颜色、UV、法线等传给片元着色器；片元着色器负责纹理采样、顶点色相乘、光照（含 3×3 PCF 阴影采样）、雾、色调映射，最后输出颜色。WebGPU 后端在 <code>renderer/gpu/shaders.ts</code> 里维护一对同数学的 WGSL 着色器（<code>DEFAULT_VERTEX_WGSL</code> / <code>DEFAULT_FRAGMENT_WGSL</code>）。下面同样给出三个后端的版本（节选）：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是顶点属性（位置、颜色、UV、法线）和一批 uniform（相机矩阵、光照、雾、输出选项）。步骤是：① 顶点着色器把世界坐标乘 <code>u_view</code> 和 <code>u_projection</code> 得到裁剪空间位置，并把颜色/UV/法线/世界坐标/雾深度传给片元着色器；② 片元着色器先采样纹理并与顶点色相乘，再按开关叠加半球光照、雾、ACES 色调映射和 sRGB 输出。输出是最终颜色 <code>gl_FragColor</code>。读的时候先抓住“顶点阶段做变换、片元阶段做着色”这条主线，其余都是可选的开关分支。</p>' +
        '</div>' +
        T.shaderTabs({
          title: 'gfx 默认着色器（节选）：顶点 + 片元（三种后端）',
          file: 'packages/gfx/src/renderer/gl/shader.ts',
          webgpu: GFX_WGSL,
          webgl2: GFX_GLSL3,
          webgl1: GFX_GLSL1,
          note: GFX_NOTE,
        }) +
        '<div class="prose">' +
        '<p>CPU 端最终只调用一次 <code>drawElements</code> 或 <code>drawArrays</code>，把整批顶点交给 GPU。下面这段来自 <code>WebGLRenderer</code> 的合并批次绘制路径：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是已经合并好的批次（<code>resident</code>，里面存着 VAO 和索引缓冲）。步骤是：① 如果批次常驻，直接绑定它的 VAO（VAO 记录了“顶点缓冲怎么读”）；② 如果所有图元都带索引，就调用 <code>drawElements</code>，否则调用 <code>drawArrays</code>。输出是 GPU 收到的一次 draw call。注意这里没有逐物体循环——很多物体已经被合并进同一个批次，所以一次调用就画完了。</p>' +
        '</div>' +
        T.code(GFX_DRAW_EXCERPT, { file: 'packages/gfx/src/renderer/gl/index.ts', lines: '2235-2250', title: '合并批次的 draw call' }) +

        '<div class="prose">' +
        '<h3>合批与 flush：很多物体怎么变成一次 draw call</h3>' +
        '<p>如果每个物体都单独发一次 draw call，CPU 会被大量命令拖慢。渲染器会把使用相同材质/状态的物体收集到同一个<strong>批次（batch）</strong>里，等收集够了或状态必须切换时，再一次性<strong>flush（刷新/提交）</strong>给 GPU。下面的动画把“提交队列 → 按材质分组 → flush 成 draw call”的过程放慢给你看；关掉合批开关，对比 draw call 数量的差别。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>合批与 flush：很多物体怎么变成一次 draw call</h3><span class="demo-hint">Canvas2D · 逐步播放</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch01-batch-canvas" class="short"></canvas><div class="stage-caption"><span>左：提交队列；右：GPU 批次</span><span id="ch01-batch-caption"></span></div></div>' +
        '<div class="controls" id="ch01-batch-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch01-batch-readout"></div>' +
        '</div>' +

        '<div class="callout tip">' +
        '<div class="callout-title">WebGL1、WebGL2 与 WebGPU：标准与 gfx 策略</div>' +
        '<p>WebGL 标准本身同时定义 WebGL1 和 WebGL2，且 WebGL2 向后兼容 GLSL ES 1.00。gfx 的工程策略是 <strong>WebGL2 优先、WebGL1 冻结</strong>（只保留旧路径），这不是 WebGL 标准的规定。gfx 在 WebGL1 上编译 <code>DEFAULT_VERTEX_SHADER</code> / <code>DEFAULT_FRAGMENT_SHADER</code>（GLSL ES 1.00）；在 WebGL2 上编译 <code>DEFAULT_VERTEX_SHADER_ES3</code> / <code>DEFAULT_FRAGMENT_SHADER_ES3</code>（GLSL ES 3.00，<code>#version 300 es</code>，使用 <code>in</code> / <code>out</code>，并把 view/projection 放进 std140 UBO）；WebGPU 后端（<code>renderer/gpu/shaders.ts</code>）则使用 WGSL。管线阶段不变，只是语法和可用特性不同。本章实时演示统一使用 ES 1.00，所以 WebGL1 和 WebGL2 上下文都能跑。</p>' +
        '</div>' +
        '<div class="prose">' +
        '<p>gfx 还提供两个可选的帧级扩展：<code>setPost()</code>（GL 在 <code>packages/gfx/src/renderer/gl/index.ts</code>，需要 WebGL2；WebGPU 在 <code>renderer/gpu/index.ts</code>）把场景先渲染到离屏 HDR 目标，再经过全屏后处理 pass 输出到画布；两者共用 <code>renderer/post-types.ts</code> 的 <code>PostPipeline</code> / <code>PostContext</code> 契约，实现分别在 <code>renderer/gl/post.ts</code> 和 <code>renderer/gpu/post.ts</code>（WebGPU 的 <code>readPixel</code> 是异步的，返回上一帧解析结果）。默认关闭，关闭时直接渲染到画布。另一个是 <code>setPrePass()</code>（<code>packages/gfx/src/renderer/base.ts</code>），在主材质 pass 之前回调，用于平面反射等辅助视图。两者都不改变上面的管线阶段，只是在帧缓冲之间增加额外的 pass。默认片元着色器包含 3×3 PCF 阴影采样，并导出 <code>SCENE_SHADOW_GLSL</code> / <code>SCENE_SHADOW_WGSL_MEMBERS</code> 供自定义材质复用；WebGPU 后端也实现了材质 pass、阴影 pass 与 mipmap。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>混合：标准方程与 gfx 的映射</h3>' +
        '<p>片元着色器输出颜色之后，如果开启了混合，GPU 会按<strong>混合方程</strong>把源颜色（新片元）和目标颜色（帧缓冲里已有的颜色）组合起来：</p>' +
        '<div class="formula">' +
        'C<sub>out</sub> = C<sub>src</sub> · <span class="hl">S<sub>rgb</sub></span> + C<sub>dst</sub> · <span class="hl">D<sub>rgb</sub></span><br>' +
        'A<sub>out</sub> = A<sub>src</sub> · <span class="hl2">S<sub>a</sub></span> + A<sub>dst</sub> · <span class="hl2">D<sub>a</sub></span>' +
        '</div>' +
        '<p>不同的混合模式只是选择不同的源因子 S 和目标因子 D。最常见的是 Porter-Duff 的 <strong>source-over</strong>（普通 alpha 混合）：直通 alpha 用 <code>S = A<sub>src</sub></code>、<code>D = 1 − A<sub>src</sub></code>；预乘 alpha 用 <code>S = 1</code>、<code>D = 1 − A<sub>src</sub></code>。加色（additive）用 <code>S = A<sub>src</sub></code>（或 1）、<code>D = 1</code>；正片叠底（multiply）的核心是 <code>C<sub>src</sub> · C<sub>dst</sub></code>；滤色（screen）的核心是 <code>C<sub>src</sub> + C<sub>dst</sub> − C<sub>src</sub> · C<sub>dst</sub></code>。实际实现通常还会结合 alpha 因子。</p>' +
        '<p>gfx 的实现是 <code>applyMaterialBlend(blend, premultiplied)</code>（<code>packages/gfx/src/renderer/gl/index.ts</code>）：先用 <code>premultiplied ? ONE : SRC_ALPHA</code> 得到源 RGB 因子，再用 <code>blendFuncSeparate</code>（GL 实现不存在时退回 <code>blendFunc</code>）分别设置 RGB 和 alpha 因子：<code>normal</code> → <code>(srcRgb, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)</code>，<code>additive</code> → <code>(srcRgb, ONE, ONE, ONE)</code>，<code>multiply</code> → <code>(DST_COLOR, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)</code>，<code>screen</code> → <code>(ONE, ONE_MINUS_SRC_COLOR, ONE, ONE_MINUS_SRC_COLOR)</code>。批量渲染路径同样使用 <code>blendFuncSeparate</code> 并在预乘 alpha 时把源 RGB 因子从 <code>SRC_ALPHA</code> 换成 <code>ONE</code>；WebGPU 后端的 <code>BLEND</code> 表 / <code>materialBlendState</code> 使用相同的因子映射。这些是标准混合方程的一种具体因子选择，其他引擎可能采用不同的组合。</p>' +
        '<p>材质 pass 把不透明材质排在前面、透明/非 <code>normal</code> 混合材质排在后面（<code>orderMaterialDraws</code>）；<code>normal</code> 混合只有在材质设置 <code>transparent: true</code> 时才启用 <code>GL_BLEND</code>，<code>additive</code> / <code>multiply</code> / <code>screen</code> 总是启用混合，且混合 / 剔除状态逐 draw 复位，不能让上一个材质的状态泄漏给下一个。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>混合模式：源颜色与目标颜色如何组合</h3><span class="demo-hint">Canvas2D 近似演示</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch01-blend-canvas" class="short"></canvas><div class="stage-caption"><span>紫色为目标颜色 dst，青色为源颜色 src</span><span id="ch01-blend-caption"></span></div></div>' +
        '<div class="controls" id="ch01-blend-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch01-blend-readout"></div>' +
        '</div>' +
        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是材质选择的混合模式 <code>blend</code> 和是否预乘 alpha 的 <code>premultiplied</code>。步骤是一个 <code>switch</code>：先算出 <code>srcRgb</code>（预乘时是 <code>ONE</code>，否则 <code>SRC_ALPHA</code>），再调用 <code>blendFuncSeparate</code> 设置 RGB 和 alpha 各自的因子；<code>additive</code> 的 RGB 因子是 <code>(srcRgb, ONE)</code>，<code>multiply</code> 是 <code>(DST_COLOR, ONE_MINUS_SRC_ALPHA)</code>，<code>screen</code> 是 <code>(ONE, ONE_MINUS_SRC_COLOR)</code>，默认 <code>normal</code> 是 <code>(srcRgb, ONE_MINUS_SRC_ALPHA)</code>，alpha 通道用 <code>(ONE, ONE_MINUS_SRC_ALPHA)</code> 或对应模式的 alpha 因子。输出是设置好的 GPU 混合因子，之后每个片元都会按上面的混合方程与帧缓冲里的颜色组合。</p>' +
        '</div>' +
        T.code(BLEND_EXCERPT, { file: 'packages/gfx/src/renderer/gl/index.ts', lines: '1627-1648', title: 'applyMaterialBlend' }) +

        '<div class="prose">' +
        '<h3>术语表</h3>' +
        '<p>本章出现的缩写和术语，用大白话再总结一遍：</p>' +
        '</div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">NDC / clip space</div><h4>标准化设备坐标 / 裁剪空间</h4><p>顶点着色器输出的是<strong>裁剪空间</strong>坐标；GPU 自动除以 w（透视除法）后得到 <strong>NDC</strong>，x、y 落在 [-1,1]。WebGL 的 z 是 [-1,1]，WebGPU 是 [0,1]。</p></div>' +
        '<div class="card"><div class="card-tag">fragment / rasterization</div><h4>片元 / 光栅化</h4><p><strong>光栅化</strong>是把三角形变成它覆盖到的像素中心（片元）；<strong>片元</strong>是“候选像素”，还要经过深度测试和混合才会真正写进帧缓冲。</p></div>' +
        '<div class="card"><div class="card-tag">draw call</div><h4>绘制调用</h4><p>CPU 发给 GPU 的一条“画一次”命令，例如 <code>drawElements</code>。draw call 越少，CPU 越轻松；合批就是把多个物体合并进一次 draw call。</p></div>' +
        '<div class="card"><div class="card-tag">VAO / UBO / FBO</div><h4>三个常见的 GPU 对象</h4><p><strong>VAO</strong> 记录顶点缓冲怎么读；<strong>UBO</strong> 把多个 uniform 打包进一块缓冲；<strong>FBO</strong> 是离屏渲染目标，先把画面画到纹理而不是屏幕。</p></div>' +
        '<div class="card"><div class="card-tag">HDR / sRGB / ACES</div><h4>高动态范围与颜色输出</h4><p><strong>HDR</strong> 允许颜色值大于 1，保留更亮的细节；<strong>sRGB</strong> 是显示器的标准颜色编码；<strong>ACES</strong> 是一种常用的色调映射曲线，把 HDR 压回 [0,1]。</p></div>' +
        '<div class="card"><div class="card-tag">PBR / PCF</div><h4>基于物理的渲染 / 百分比邻近过滤</h4><p><strong>PBR</strong> 用物理公式描述材质（金属度、粗糙度等）；<strong>PCF</strong> 是阴影边缘的柔化方法，在阴影贴图上取邻域多次采样求平均。</p></div>' +
        '<div class="card"><div class="card-tag">batch / flush</div><h4>合批 / 提交</h4><p><strong>合批</strong>把状态相同的物体收集到一起；<strong>flush</strong> 是把攒好的批次真正提交给 GPU 的那一刻。</p></div>' +
        '<div class="card"><div class="card-tag">dirty flag</div><h4>脏标记</h4><p>数据变了就给自己打个“脏”标记，并向上通知父节点；渲染器只重绘被标记的部分，避免每帧全量重画。</p></div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>渲染管线：顶点数据 → 顶点着色器 → 图元装配 → 光栅化 → 片元着色器 → 混合/深度 → 帧缓冲。</li>' +
        '<li>attribute 每顶点一份，uniform 每次 draw call 一份，varying 由 GPU 在三角形内插值。</li>' +
        '<li>顶点着色器每个顶点跑一次，片元着色器每个覆盖像素跑一次；三角形越大，片元着色器越贵。</li>' +
        '<li>标准约定：WebGL/OpenGL 的 NDC z 是 [-1, 1]，WebGPU 是 [0, 1]；WebGL 纹理 (0,0) 在左下角，WebGPU 在左上角；sRGB 输出是分段曲线，混合遵循 C_out = C_src·S + C_dst·D。</li>' +
        '<li>gfx 的实现有自己的选择：默认顶点着色器接收世界坐标并乘 view × projection；默认片元着色器用 1/1.15 gamma lift（除非 colorSpace: \'srgb\'），ACES 在 clamp 前对未裁剪 HDR 应用；WebGL2 优先、WebGL1 冻结；WebGPU 后端使用 WGSL，并在辅助材质投影（<code>toWebGpuClipProjection</code>）中把 NDC z 重映射到 [0,1]；可选 post 后处理（GL / WebGPU 共用 <code>PostPipeline</code> 契约）与 pre-pass 辅助视图、阴影 pass 和材质 pass。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      VCOLORS = [
        T.color.parse('#4cc9f0'),
        T.color.parse('#7c5cff'),
        T.color.parse('#ffb703'),
      ];

      // =====================================================================
      // Demo A — Canvas2D pipeline stage stepper
      // =====================================================================
      var canvas = root.querySelector('#ch01-pipeline-canvas');
      var tabsEl = root.querySelector('#ch01-stage-tabs');
      var controlsEl = root.querySelector('#ch01-pipeline-controls');
      var readoutEl = root.querySelector('#ch01-pipeline-readout');
      var captionEl = root.querySelector('#ch01-pipeline-caption');

      var verts = [
        { x: -110, y: -70 },
        { x: 120, y: -60 },
        { x: 10, y: 95 },
      ];
      var stage = 1;
      var autoTimer = null;
      T.onCleanup(root, function () { if (autoTimer) { clearInterval(autoTimer); autoTimer = null; } });
      var dragIndex = -1;

      function drawPipeline(ctx, w, h) {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var pts = verts.map(function (v) { return M4.worldToScreen(PROJ, v.x, v.y, w, h); });
        var ndc = verts.map(function (v) {
          var p = M4.transformPoint(PROJ, v.x, v.y, 0);
          return [p[0] / p[3], p[1] / p[3]];
        });

        if (stage === 1) {
          drawWorldGrid(ctx, w, h);
          drawTriangleOutline(ctx, pts, 'rgba(76,201,240,0.9)', 2);
          drawVertexDots(ctx, pts, verts.map(function (v, i) {
            return 'ABC'[i] + ' (' + T.fmt(v.x, 0) + ', ' + T.fmt(v.y, 0) + ')';
          }), w, h);
          drawBadge(ctx, '1 / 5 · 顶点：世界坐标');
        } else if (stage === 2) {
          drawNdcGrid(ctx, w, h);
          drawTriangleOutline(ctx, pts, 'rgba(124,92,255,0.95)', 2);
          drawVertexDots(ctx, pts, ndc.map(function (n, i) {
            return 'ABC'[i] + ' (' + T.fmt(n[0], 2) + ', ' + T.fmt(n[1], 2) + ')';
          }), w, h);
          drawBadge(ctx, '2 / 5 · 顶点着色器：NDC 坐标');
        } else if (stage === 3) {
          drawPixelGrid(ctx, w, h, CELL);
          forEachFragment(pts, CELL, w, h, function (i, j, cx, cy) {
            ctx.fillStyle = 'rgba(76,201,240,0.10)';
            ctx.fillRect(i * CELL, j * CELL, CELL, CELL);
            ctx.fillStyle = '#ffb703';
            ctx.beginPath();
            ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
            ctx.fill();
          });
          drawTriangleOutline(ctx, pts, 'rgba(76,201,240,0.9)', 2);
          drawVertexDots(ctx, pts, ['A', 'B', 'C'], w, h);
          drawBadge(ctx, '3 / 5 · 光栅化：三角形 → 片元');
        } else if (stage === 4) {
          drawPixelGrid(ctx, w, h, CELL);
          forEachFragment(pts, CELL, w, h, function (i, j, cx, cy, bc) {
            ctx.fillStyle = interpColor(bc);
            ctx.fillRect(i * CELL, j * CELL, CELL, CELL);
            ctx.fillStyle = 'rgba(255,255,255,0.7)';
            ctx.beginPath();
            ctx.arc(cx, cy, 1.6, 0, Math.PI * 2);
            ctx.fill();
          });
          drawPixelGrid(ctx, w, h, CELL, 'rgba(6,10,20,0.35)');
          drawTriangleOutline(ctx, pts, 'rgba(232,238,251,0.85)', 1.5);
          drawVertexDots(ctx, pts, ['A', 'B', 'C'], w, h);
          drawBadge(ctx, '4 / 5 · 片元着色器：插值颜色');
        } else {
          forEachFragment(pts, FINE, w, h, function (i, j, cx, cy, bc) {
            ctx.fillStyle = interpColor(bc);
            ctx.fillRect(i * FINE, j * FINE, FINE, FINE);
          });
          drawTriangleOutline(ctx, pts, 'rgba(232,238,251,0.6)', 1.5);
          drawVertexDots(ctx, pts, ['A', 'B', 'C'], w, h);
          drawBadge(ctx, '5 / 5 · 最终画面：写入帧缓冲');
        }
      }

      var c2d = T.canvas2d(canvas, drawPipeline, { animate: false });

      function updateReadout() {
        var w = c2d.width, h = c2d.height;
        var ndc = verts.map(function (v) {
          var p = M4.transformPoint(PROJ, v.x, v.y, 0);
          return [p[0] / p[3], p[1] / p[3]];
        });
        var html = '';
        html += '<span class="kv"><span class="k">阶段</span><span class="v">' + stage + ' · ' + STAGES[stage - 1].name + '</span></span>';
        for (var i = 0; i < 3; i++) {
          html += '<span class="kv"><span class="k">顶点 ' + 'ABC'[i] + '</span><span class="v">世界 (' +
            T.fmt(verts[i].x, 0) + ', ' + T.fmt(verts[i].y, 0) + ') → NDC (' +
            T.fmt(ndc[i][0], 2) + ', ' + T.fmt(ndc[i][1], 2) + ')</span></span>';
        }
        if (stage >= 3) {
          var pts = verts.map(function (v) { return M4.worldToScreen(PROJ, v.x, v.y, w, h); });
          var cell = stage === 5 ? FINE : CELL;
          var count = forEachFragment(pts, cell, w, h, function () {});
          html += '<span class="kv"><span class="k">片元数（' + cell + 'px 网格）</span><span class="v good">' + count + '</span></span>';
        }
        readoutEl.innerHTML = html;
      }

      function setStage(n) {
        stage = n;
        var tabs = tabsEl.querySelectorAll('.tab');
        for (var i = 0; i < tabs.length; i++) {
          tabs[i].classList.toggle('active', parseInt(tabs[i].getAttribute('data-stage'), 10) === stage);
        }
        captionEl.textContent = STAGES[stage - 1].desc;
        c2d.redraw();
        updateReadout();
      }

      tabsEl.addEventListener('click', function (e) {
        var btn = e.target.closest('.tab');
        if (!btn) return;
        setStage(parseInt(btn.getAttribute('data-stage'), 10));
      });

      T.controls(controlsEl, [
        {
          type: 'toggle', name: 'auto', label: '自动播放', value: false,
          onInput: function (v) {
            if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
            if (v) {
              autoTimer = setInterval(function () {
                setStage(stage % STAGES.length + 1);
              }, 1200);
            }
          },
        },
        {
          type: 'color', name: 'ca', label: '顶点 A 颜色', value: '#4cc9f0',
          onInput: function (hex) { VCOLORS[0] = T.color.parse(hex); c2d.redraw(); },
        },
        {
          type: 'color', name: 'cb', label: '顶点 B 颜色', value: '#7c5cff',
          onInput: function (hex) { VCOLORS[1] = T.color.parse(hex); c2d.redraw(); },
        },
        {
          type: 'color', name: 'cc', label: '顶点 C 颜色', value: '#ffb703',
          onInput: function (hex) { VCOLORS[2] = T.color.parse(hex); c2d.redraw(); },
        },
        {
          type: 'button', name: 'reset', label: '重置顶点', onClick: function () {
            verts[0].x = -110; verts[0].y = -70;
            verts[1].x = 120; verts[1].y = -60;
            verts[2].x = 10; verts[2].y = 95;
            c2d.redraw();
            updateReadout();
          },
        },
      ]);

      function pointerPos(e) {
        var rect = canvas.getBoundingClientRect();
        return [e.clientX - rect.left, e.clientY - rect.top];
      }

      function findVertex(sx, sy) {
        var w = c2d.width, h = c2d.height;
        var best = -1, bestD = 20;
        for (var i = 0; i < 3; i++) {
          var p = M4.worldToScreen(PROJ, verts[i].x, verts[i].y, w, h);
          var d = Math.hypot(p[0] - sx, p[1] - sy);
          if (d < bestD) { bestD = d; best = i; }
        }
        return best;
      }

      canvas.addEventListener('pointerdown', function (e) {
        var pos = pointerPos(e);
        var idx = findVertex(pos[0], pos[1]);
        if (idx >= 0) {
          dragIndex = idx;
          canvas.setPointerCapture(e.pointerId);
          canvas.style.cursor = 'grabbing';
          e.preventDefault();
        }
      });

      canvas.addEventListener('pointermove', function (e) {
        var pos = pointerPos(e);
        if (dragIndex >= 0) {
          var w = c2d.width, h = c2d.height;
          var world = M4.screenToWorld(PROJ, pos[0], pos[1], w, h);
          verts[dragIndex].x = T.clamp(world[0], WORLD.left + 8, WORLD.right - 8);
          verts[dragIndex].y = T.clamp(world[1], WORLD.bottom + 8, WORLD.top - 8);
          c2d.redraw();
          updateReadout();
        } else {
          var idx = findVertex(pos[0], pos[1]);
          canvas.style.cursor = idx >= 0 ? 'grab' : 'default';
        }
      });

      function endDrag(e) {
        if (dragIndex >= 0) {
          dragIndex = -1;
          canvas.style.cursor = 'grab';
          if (canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
          }
        }
      }
      canvas.addEventListener('pointerup', endDrag);
      canvas.addEventListener('pointercancel', endDrag);

      setStage(1);

      // =====================================================================
      // Demo D — frame lifecycle animation
      // =====================================================================
      var frameCanvas = root.querySelector('#ch01-frame-canvas');
      var frameControlsEl = root.querySelector('#ch01-frame-controls');
      var frameReadoutEl = root.querySelector('#ch01-frame-readout');
      var frameCaptionEl = root.querySelector('#ch01-frame-caption');
      if (frameCanvas && frameControlsEl) {
        var FRAME_STAGES = [
          { name: 'CPU 更新', sub: '改组件 / 信号', color: '#4cc9f0', ms: 0.4 },
          { name: '上传缓冲', sub: 'bufferData', color: '#7c5cff', ms: 0.3 },
          { name: 'draw call', sub: 'drawElements', color: '#ffb703', ms: 0.2 },
          { name: '顶点着色器', sub: 'per vertex', color: '#3ddc97', ms: 0.5 },
          { name: '光栅化 + 片元', sub: 'per fragment', color: '#f472b6', ms: 1.2 },
          { name: '合成上屏', sub: 'present', color: '#4cc9f0', ms: 0.4 },
        ];
        var frameState = { playing: true, speed: 1, phase: 0, frame: 0, lastStage: -1, lastFrame: -1 };
        var frameControls = null;

        function frameStagePos(i, w, h) {
          var cols = w < 520 ? 2 : 6;
          var rows = Math.ceil(FRAME_STAGES.length / cols);
          var pad = 14;
          var gap = 10;
          var boxW = (w - pad * 2 - gap * (cols - 1)) / cols;
          var boxH = Math.min(64, (h - 54 - pad * 2 - gap * (rows - 1)) / rows);
          var col = i % cols;
          var row = Math.floor(i / cols);
          return {
            x: pad + col * (boxW + gap),
            y: 34 + row * (boxH + gap),
            w: boxW,
            h: boxH,
          };
        }

        function updateFrameReadout(active) {
          if (!frameReadoutEl) return;
          var s = FRAME_STAGES[active];
          var cpuMs = 0, gpuMs = 0;
          for (var i = 0; i < FRAME_STAGES.length; i++) {
            if (i < 3) cpuMs += FRAME_STAGES[i].ms; else gpuMs += FRAME_STAGES[i].ms;
          }
          frameReadoutEl.innerHTML =
            '<span class="kv"><span class="k">当前阶段</span><span class="v good">' + (active + 1) + ' / ' + FRAME_STAGES.length + ' · ' + s.name + '</span></span>' +
            '<span class="kv"><span class="k">帧号</span><span class="v">#' + frameState.frame + '</span></span>' +
            '<span class="kv"><span class="k">CPU 侧</span><span class="v">' + T.fmt(cpuMs, 1) + ' ms（更新 + 上传 + 提交）</span></span>' +
            '<span class="kv"><span class="k">GPU 侧</span><span class="v">' + T.fmt(gpuMs, 1) + ' ms（顶点 + 片元 + 呈现）</span></span>' +
            '<span class="kv"><span class="k">draw call</span><span class="v">1</span></span>';
          if (frameCaptionEl) frameCaptionEl.textContent = s.name + ' · ' + s.sub;
        }

        T.canvas2d(frameCanvas, function (ctx, w, h, time, dt) {
          if (frameState.playing) {
            frameState.phase += dt * frameState.speed * 0.9;
            if (frameState.phase >= FRAME_STAGES.length) {
              frameState.phase -= FRAME_STAGES.length;
              frameState.frame++;
            }
          }
          var active = Math.floor(frameState.phase) % FRAME_STAGES.length;
          var frac = frameState.phase - Math.floor(frameState.phase);
          if (active !== frameState.lastStage || frameState.frame !== frameState.lastFrame) {
            frameState.lastStage = active;
            frameState.lastFrame = frameState.frame;
            updateFrameReadout(active);
          }

          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);

          var barX = 14, barY = h - 22, barW = w - 28, barH = 8;
          var cpuW = barW * 0.42;
          ctx.fillStyle = 'rgba(76,201,240,0.25)';
          T.roundRect(ctx, barX, barY, cpuW, barH, 4); ctx.fill();
          ctx.fillStyle = 'rgba(61,220,151,0.25)';
          T.roundRect(ctx, barX + cpuW + 4, barY, barW - cpuW - 4, barH, 4); ctx.fill();
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.fillStyle = '#93a4c3';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText('CPU', barX, barY - 3);
          ctx.fillText('GPU', barX + cpuW + 8, barY - 3);

          var boxes = [];
          for (var i = 0; i < FRAME_STAGES.length; i++) {
            var b = frameStagePos(i, w, h);
            boxes.push(b);
            var s = FRAME_STAGES[i];
            var isActive = i === active;
            ctx.save();
            ctx.fillStyle = isActive ? 'rgba(76,201,240,0.16)' : 'rgba(19,32,60,0.75)';
            T.roundRect(ctx, b.x, b.y, b.w, b.h, 8);
            ctx.fill();
            ctx.strokeStyle = isActive ? s.color : 'rgba(42,63,107,0.9)';
            ctx.lineWidth = isActive ? 2 : 1;
            ctx.stroke();
            ctx.fillStyle = isActive ? '#f0f6ff' : '#cfe0fb';
            ctx.font = '600 11px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(s.name, b.x + b.w / 2, b.y + b.h / 2 - 7);
            ctx.fillStyle = '#93a4c3';
            ctx.font = '9px ui-monospace, Menlo, monospace';
            ctx.fillText(s.sub, b.x + b.w / 2, b.y + b.h / 2 + 9);
            ctx.restore();
          }

          for (var j = 0; j < boxes.length - 1; j++) {
            var a = boxes[j], c = boxes[j + 1];
            if (Math.abs(a.y - c.y) < 1) {
              T.arrow(ctx, a.x + a.w + 1, a.y + a.h / 2, c.x - 1, c.y + c.h / 2, 'rgba(76,201,240,0.55)', 1.2);
            }
          }

          var cur = boxes[active];
          var next = boxes[(active + 1) % boxes.length];
          var px = cur.x + cur.w / 2;
          var py = cur.y + cur.h / 2;
          if (frac > 0.55) {
            var t = (frac - 0.55) / 0.45;
            px = T.lerp(px, next.x + next.w / 2, t);
            py = T.lerp(py, next.y + next.h / 2, t);
          }
          ctx.save();
          ctx.fillStyle = '#ffb703';
          ctx.shadowColor = '#ffb703';
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.arc(px, py, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          ctx.save();
          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.fillStyle = '#4cc9f0';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText('帧 #' + frameState.frame + ' · ' + (frameState.playing ? '播放中' : '已暂停'), 14, 10);
          ctx.restore();
        }, { animate: true });

        frameControls = T.controls(frameControlsEl, [
          {
            type: 'toggle', name: 'play', label: '自动播放', value: true,
            onInput: function (v) { frameState.playing = v; },
          },
          {
            type: 'slider', name: 'speed', label: '播放速度', min: 0.25, max: 3, step: 0.25, value: 1,
            format: function (v) { return T.fmt(v, 2) + '×'; },
            onInput: function (v) { frameState.speed = v; },
          },
          {
            type: 'button', name: 'step', label: '单步 →', onClick: function () {
              frameState.playing = false;
              if (frameControls) frameControls.set('play', false);
              frameState.phase = Math.floor(frameState.phase + 0.0001) + 1;
              if (frameState.phase >= FRAME_STAGES.length) {
                frameState.phase = 0;
                frameState.frame++;
              }
            },
          },
          {
            type: 'button', name: 'reset', label: '重置', onClick: function () {
              frameState.phase = 0;
              frameState.frame = 0;
              frameState.lastStage = -1;
            },
          },
        ]);
        updateFrameReadout(0);
      }

      // =====================================================================
      // Demo E — dirty flag propagation animation
      // =====================================================================
      var dirtyCanvas = root.querySelector('#ch01-dirty-canvas');
      var dirtyControlsEl = root.querySelector('#ch01-dirty-controls');
      var dirtyReadoutEl = root.querySelector('#ch01-dirty-readout');
      var dirtyCaptionEl = root.querySelector('#ch01-dirty-caption');
      if (dirtyCanvas && dirtyControlsEl) {
        var DIRTY_NODES = [
          { id: 'root', label: '根组件', x: 0.5, y: 0.14, parent: -1 },
          { id: 'panel', label: '面板', x: 0.5, y: 0.42, parent: 0 },
          { id: 'btn', label: '按钮', x: 0.2, y: 0.74, parent: 1 },
          { id: 'label', label: '文本', x: 0.5, y: 0.74, parent: 1 },
          { id: 'slider', label: '滑块', x: 0.8, y: 0.74, parent: 1 },
        ];
        var dirtyState = {
          selected: 2,
          auto: true,
          phase: 'idle',
          progress: 0,
          path: [],
          dirty: [],
          redraws: 0,
          frames: 0,
          autoTimer: 0,
        };
        for (var di = 0; di < DIRTY_NODES.length; di++) dirtyState.dirty.push(false);

        function dirtyNodePos(i, w, h) {
          var n = DIRTY_NODES[i];
          return { x: n.x * w, y: 26 + n.y * (h - 46) };
        }

        function dirtyPathToRoot(idx) {
          var path = [];
          var cur = idx;
          while (cur >= 0) {
            path.push(cur);
            cur = DIRTY_NODES[cur].parent;
          }
          return path;
        }

        function markDirty(idx) {
          if (dirtyState.phase !== 'idle') return;
          dirtyState.selected = idx;
          dirtyState.path = dirtyPathToRoot(idx);
          for (var i = 0; i < dirtyState.path.length; i++) dirtyState.dirty[dirtyState.path[i]] = true;
          dirtyState.phase = 'up';
          dirtyState.progress = 0;
        }

        function updateDirtyReadout() {
          if (!dirtyReadoutEl) return;
          var dirtyCount = 0;
          for (var i = 0; i < dirtyState.dirty.length; i++) if (dirtyState.dirty[i]) dirtyCount++;
          var phaseLabel = dirtyState.phase === 'up' ? '向上标脏' :
            dirtyState.phase === 'schedule' ? '调度下一帧' :
            dirtyState.phase === 'down' ? '向下重绘' : '空闲';
          dirtyReadoutEl.innerHTML =
            '<span class="kv"><span class="k">触发节点</span><span class="v">' + DIRTY_NODES[dirtyState.selected].label + '</span></span>' +
            '<span class="kv"><span class="k">阶段</span><span class="v ' + (dirtyState.phase === 'idle' ? '' : 'good') + '">' + phaseLabel + '</span></span>' +
            '<span class="kv"><span class="k">脏节点</span><span class="v">' + dirtyCount + ' / ' + DIRTY_NODES.length + '</span></span>' +
            '<span class="kv"><span class="k">重绘次数</span><span class="v">' + dirtyState.redraws + '</span></span>' +
            '<span class="kv"><span class="k">帧号</span><span class="v">#' + dirtyState.frames + '</span></span>';
          if (dirtyCaptionEl) dirtyCaptionEl.textContent = phaseLabel;
        }

        var dirtyView = T.canvas2d(dirtyCanvas, function (ctx, w, h, time, dt) {
          if (dirtyState.auto && dirtyState.phase === 'idle') {
            dirtyState.autoTimer += dt;
            if (dirtyState.autoTimer > 1.4) {
              dirtyState.autoTimer = 0;
              var leaves = [2, 3, 4];
              markDirty(leaves[Math.floor(Math.random() * leaves.length)]);
            }
          }
          if (dirtyState.phase === 'up') {
            dirtyState.progress += dt * 1.6;
            if (dirtyState.progress >= 1) { dirtyState.phase = 'schedule'; dirtyState.progress = 0; }
          } else if (dirtyState.phase === 'schedule') {
            dirtyState.progress += dt * 2.2;
            if (dirtyState.progress >= 1) { dirtyState.phase = 'down'; dirtyState.progress = 0; }
          } else if (dirtyState.phase === 'down') {
            dirtyState.progress += dt * 1.6;
            if (dirtyState.progress >= 1) {
              dirtyState.phase = 'idle';
              dirtyState.progress = 0;
              dirtyState.redraws++;
              dirtyState.frames++;
              for (var k = 0; k < dirtyState.dirty.length; k++) dirtyState.dirty[k] = false;
            }
          }
          updateDirtyReadout();

          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);

          ctx.strokeStyle = 'rgba(42,63,107,0.9)';
          ctx.lineWidth = 1.5;
          for (var i = 0; i < DIRTY_NODES.length; i++) {
            var p = DIRTY_NODES[i].parent;
            if (p < 0) continue;
            var a = dirtyNodePos(i, w, h);
            var b = dirtyNodePos(p, w, h);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }

          for (var n = 0; n < DIRTY_NODES.length; n++) {
            var pos = dirtyNodePos(n, w, h);
            var isDirty = dirtyState.dirty[n];
            var isSel = n === dirtyState.selected;
            var bw = 74, bh = 28;
            ctx.save();
            ctx.fillStyle = isDirty ? 'rgba(255,107,107,0.18)' : 'rgba(19,32,60,0.85)';
            T.roundRect(ctx, pos.x - bw / 2, pos.y - bh / 2, bw, bh, 8);
            ctx.fill();
            ctx.strokeStyle = isDirty ? '#ff6b6b' : (isSel ? '#4cc9f0' : 'rgba(42,63,107,0.9)');
            ctx.lineWidth = isSel ? 2 : 1;
            ctx.stroke();
            ctx.fillStyle = isDirty ? '#ffd0d0' : '#cfe0fb';
            ctx.font = '600 11px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(DIRTY_NODES[n].label, pos.x, pos.y);
            ctx.restore();
          }

          if (dirtyState.phase === 'up' || dirtyState.phase === 'down') {
            var path = dirtyState.path;
            var segCount = path.length - 1;
            if (segCount > 0) {
              var t = dirtyState.progress * segCount;
              var seg = Math.min(segCount - 1, Math.floor(t));
              var local = t - seg;
              var fromIdx = dirtyState.phase === 'up' ? path[seg] : path[segCount - seg];
              var toIdx = dirtyState.phase === 'up' ? path[seg + 1] : path[segCount - seg - 1];
              var fp = dirtyNodePos(fromIdx, w, h);
              var tp = dirtyNodePos(toIdx, w, h);
              var px = T.lerp(fp.x, tp.x, local);
              var py = T.lerp(fp.y, tp.y, local);
              ctx.save();
              ctx.fillStyle = dirtyState.phase === 'up' ? '#ff6b6b' : '#3ddc97';
              ctx.shadowColor = ctx.fillStyle;
              ctx.shadowBlur = 12;
              ctx.beginPath();
              ctx.arc(px, py, 5, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          }

          if (dirtyState.phase === 'schedule') {
            ctx.save();
            ctx.font = '600 11px ui-monospace, Menlo, monospace';
            ctx.fillStyle = '#ffb703';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillText('requestAnimationFrame → 下一帧重绘', w / 2, 8);
            ctx.restore();
          }
        }, { animate: true });

        function dirtyPointer(e) {
          var rect = dirtyCanvas.getBoundingClientRect();
          var sx = e.clientX - rect.left;
          var sy = e.clientY - rect.top;
          var best = -1, bestD = 40;
          for (var i = 0; i < DIRTY_NODES.length; i++) {
            var p = dirtyNodePos(i, dirtyView.width, dirtyView.height);
            var d = Math.hypot(p.x - sx, p.y - sy);
            if (d < bestD) { bestD = d; best = i; }
          }
          if (best >= 0) markDirty(best);
        }
        dirtyCanvas.addEventListener('pointerdown', dirtyPointer);
        T.onCleanup(root, function () { dirtyCanvas.removeEventListener('pointerdown', dirtyPointer); });

        T.controls(dirtyControlsEl, [
          {
            type: 'select', name: 'node', label: '触发节点', value: '2',
            options: [
              { value: '0', label: '根组件' },
              { value: '1', label: '面板' },
              { value: '2', label: '按钮' },
              { value: '3', label: '文本' },
              { value: '4', label: '滑块' },
            ],
            onInput: function (v) { dirtyState.selected = parseInt(v, 10); },
          },
          {
            type: 'toggle', name: 'auto', label: '自动触发', value: true,
            onInput: function (v) { dirtyState.auto = v; dirtyState.autoTimer = 0; },
          },
          {
            type: 'button', name: 'mark', label: '标记脏', onClick: function () {
              markDirty(dirtyState.selected);
            },
          },
          {
            type: 'button', name: 'reset', label: '重置计数', onClick: function () {
              dirtyState.redraws = 0;
              dirtyState.frames = 0;
              dirtyState.phase = 'idle';
              dirtyState.progress = 0;
              for (var i = 0; i < dirtyState.dirty.length; i++) dirtyState.dirty[i] = false;
            },
          },
        ]);
        updateDirtyReadout();
      }

      // =====================================================================
      // Demo F — batch flush animation
      // =====================================================================
      var batchCanvas = root.querySelector('#ch01-batch-canvas');
      var batchControlsEl = root.querySelector('#ch01-batch-controls');
      var batchReadoutEl = root.querySelector('#ch01-batch-readout');
      var batchCaptionEl = root.querySelector('#ch01-batch-caption');
      if (batchCanvas && batchControlsEl) {
        var BATCH_COLORS = ['#4cc9f0', '#7c5cff', '#ffb703'];
        var BATCH_NAMES = ['材质 A', '材质 B', '材质 C'];
        var batchState = { count: 16, batching: true, playing: true, progress: 0, flushes: 0 };

        function batchDrawCount() {
          return batchState.batching ? 3 : batchState.count;
        }

        function updateBatchReadout() {
          if (!batchReadoutEl) return;
          batchReadoutEl.innerHTML =
            '<span class="kv"><span class="k">物体数</span><span class="v">' + batchState.count + '</span></span>' +
            '<span class="kv"><span class="k">模式</span><span class="v ' + (batchState.batching ? 'good' : 'warn') + '">' + (batchState.batching ? '合批' : '逐个绘制') + '</span></span>' +
            '<span class="kv"><span class="k">draw calls</span><span class="v ' + (batchState.batching ? 'good' : 'bad') + '">' + batchDrawCount() + '</span></span>' +
            '<span class="kv"><span class="k">flush 次数</span><span class="v">' + batchState.flushes + '</span></span>' +
            '<span class="kv"><span class="k">顶点数</span><span class="v">' + (batchState.count * 3) + '</span></span>';
          if (batchCaptionEl) batchCaptionEl.textContent = batchState.batching ? '按材质分成 3 批' : '每个物体单独一批';
        }

        T.canvas2d(batchCanvas, function (ctx, w, h, time, dt) {
          if (batchState.playing) {
            batchState.progress += dt * 0.55;
            if (batchState.progress >= 1) {
              batchState.progress -= 1;
              batchState.flushes++;
            }
          }
          updateBatchReadout();

          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);

          var pad = 12;
          var leftW = Math.max(120, w * 0.42);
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
          ctx.fillText('提交队列', pad + 10, pad + 18);
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.fillStyle = '#93a4c3';
          ctx.fillText('每帧提交的物体', pad + 10, pad + 33);

          var cols = Math.max(2, Math.floor((leftW - 20) / 22));
          var rows = Math.ceil(batchState.count / cols);
          var cell = Math.min(18, (panelH - 52) / Math.max(1, rows) - 4);
          var cursor = Math.floor(batchState.progress * batchState.count);
          for (var i = 0; i < batchState.count; i++) {
            var c = i % cols;
            var r = Math.floor(i / cols);
            var ox = pad + 12 + c * (cell + 4);
            var oy = pad + 46 + r * (cell + 4);
            var mat = i % 3;
            var passed = i < cursor;
            ctx.globalAlpha = passed ? 0.35 : 1;
            ctx.fillStyle = BATCH_COLORS[mat];
            T.roundRect(ctx, ox, oy, cell, cell, 3);
            ctx.fill();
            if (i === cursor) {
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }
            ctx.globalAlpha = 1;
          }

          ctx.fillStyle = 'rgba(61,220,151,0.04)';
          ctx.fillRect(rightX, pad, rightW, panelH);
          ctx.strokeStyle = 'rgba(61,220,151,0.22)';
          ctx.strokeRect(rightX + 0.5, pad + 0.5, rightW - 1, panelH - 1);
          ctx.fillStyle = '#3ddc97';
          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.fillText('GPU 批次', rightX + 10, pad + 18);

          if (batchState.batching) {
            var counts = [0, 0, 0];
            for (var j = 0; j < cursor; j++) counts[j % 3]++;
            var boxH = Math.min(46, (panelH - 44) / 3 - 8);
            for (var m = 0; m < 3; m++) {
              var by = pad + 34 + m * (boxH + 8);
              ctx.fillStyle = 'rgba(19,32,60,0.85)';
              T.roundRect(ctx, rightX + 10, by, rightW - 20, boxH, 7);
              ctx.fill();
              ctx.strokeStyle = BATCH_COLORS[m];
              ctx.lineWidth = 1.5;
              ctx.stroke();
              ctx.fillStyle = BATCH_COLORS[m];
              ctx.font = '600 11px ui-monospace, Menlo, monospace';
              ctx.textAlign = 'left';
              ctx.fillText(BATCH_NAMES[m], rightX + 20, by + 17);
              ctx.fillStyle = '#93a4c3';
              ctx.font = '10px ui-monospace, Menlo, monospace';
              ctx.fillText(counts[m] + ' 个物体 · 1 次 draw call', rightX + 20, by + 33);
            }
            ctx.fillStyle = '#3ddc97';
            ctx.font = '600 11px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'right';
            ctx.fillText('flush → 3 次 draw call', rightX + rightW - 12, pad + panelH - 10);
          } else {
            ctx.fillStyle = '#ff6b6b';
            ctx.font = '600 11px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.fillText('每个物体单独 flush', rightX + 10, pad + 40);
            ctx.fillStyle = '#93a4c3';
            ctx.font = '10px ui-monospace, Menlo, monospace';
            ctx.fillText('→ ' + batchState.count + ' 次 draw call', rightX + 10, pad + 58);
            var shown = Math.min(batchState.count, 40);
            for (var k = 0; k < shown; k++) {
              var bx = rightX + 12 + (k % 8) * 18;
              var by2 = pad + 74 + Math.floor(k / 8) * 18;
              ctx.fillStyle = BATCH_COLORS[k % 3];
              ctx.globalAlpha = k < cursor ? 0.9 : 0.25;
              T.roundRect(ctx, bx, by2, 12, 12, 2);
              ctx.fill();
              ctx.globalAlpha = 1;
            }
          }

          if (batchState.batching && cursor < batchState.count) {
            var matIdx = cursor % 3;
            var qx = pad + 12 + (cursor % cols) * (cell + 4) + cell / 2;
            var qy = pad + 46 + Math.floor(cursor / cols) * (cell + 4) + cell / 2;
            var boxH2 = Math.min(46, (panelH - 44) / 3 - 8);
            var tx = rightX + 20;
            var ty = pad + 34 + matIdx * (boxH2 + 8) + boxH2 / 2;
            var local = batchState.progress * batchState.count - cursor;
            var px = T.lerp(qx, tx, local);
            var py = T.lerp(qy, ty, local);
            ctx.save();
            ctx.fillStyle = BATCH_COLORS[matIdx];
            ctx.shadowColor = BATCH_COLORS[matIdx];
            ctx.shadowBlur = 10;
            ctx.beginPath();
            ctx.arc(px, py, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }, { animate: true });

        T.controls(batchControlsEl, [
          {
            type: 'slider', name: 'count', label: '物体数量', min: 4, max: 40, step: 1, value: batchState.count,
            format: function (v) { return String(v); },
            onInput: function (v) { batchState.count = v; batchState.progress = 0; },
          },
          {
            type: 'toggle', name: 'batching', label: '合批', value: true,
            onInput: function (v) { batchState.batching = v; batchState.progress = 0; },
          },
          {
            type: 'toggle', name: 'play', label: '自动播放', value: true,
            onInput: function (v) { batchState.playing = v; },
          },
          {
            type: 'button', name: 'flush', label: '立即 flush', onClick: function () {
              batchState.progress = 0;
              batchState.flushes++;
            },
          },
        ]);
        updateBatchReadout();
      }

      // =====================================================================
      // Demo B — WebGL varying vs uniform
      // =====================================================================
      var glCanvas = root.querySelector('#ch01-gl-canvas');
      var glControlsEl = root.querySelector('#ch01-gl-controls');
      var glReadoutEl = root.querySelector('#ch01-gl-readout');
      var glCaptionEl = root.querySelector('#ch01-gl-caption');

      var glVerts = [
        { x: -120, y: -80, color: T.color.parse('#4cc9f0') },
        { x: 130, y: -70, color: T.color.parse('#7c5cff') },
        { x: 10, y: 100, color: T.color.parse('#ffb703') },
      ];
      var useVarying = true;
      var uniformColor = T.color.parse('#4cc9f0');
      var glDragIndex = -1;

      var glDemo = T.gl.create(glCanvas, {
        vertex: DEMO_VS,
        fragment: DEMO_FS,
        clear: [0.024, 0.039, 0.078, 1],
        onFrame: function (gl, d) {
          if (!d.program) return;
          d.use();
          var proj = M4.camera2D(0, 0, 1, d.width, d.height);
          d.uniform('u_proj', proj);
          d.uniform('u_useVarying', useVarying ? 1 : 0);
          d.uniform('u_color', [uniformColor.r, uniformColor.g, uniformColor.b, 1]);

          var data = d._data || (d._data = new Float32Array(18));
          for (var i = 0; i < 3; i++) {
            var v = glVerts[i];
            data[i * 6 + 0] = v.x;
            data[i * 6 + 1] = v.y;
            data[i * 6 + 2] = v.color.r;
            data[i * 6 + 3] = v.color.g;
            data[i * 6 + 4] = v.color.b;
            data[i * 6 + 5] = 1;
          }
          var buf = d._buf;
          if (!buf) buf = d._buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

          var posLoc = d.attrib('a_position');
          var colLoc = d.attrib('a_color');
          var stride = 6 * 4;
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, stride, 0);
          gl.enableVertexAttribArray(colLoc);
          gl.vertexAttribPointer(colLoc, 4, gl.FLOAT, false, stride, 2 * 4);

          gl.drawArrays(gl.TRIANGLES, 0, 3);
        },
        onError: function (msg) {
          if (msg) {
            glReadoutEl.innerHTML = '<span class="kv"><span class="k">WebGL 错误</span><span class="v bad">' + T.escapeHtml(msg) + '</span></span>';
          }
        },
      });

      if (!glDemo) return;

      function glCenterColor() {
        // The demo camera maps world (0, 0) to the canvas center.
        var bc = barycentric(
          glVerts[0].x, glVerts[0].y,
          glVerts[1].x, glVerts[1].y,
          glVerts[2].x, glVerts[2].y,
          0, 0
        );
        var inside = !!bc && bc[0] >= 0 && bc[1] >= 0 && bc[2] >= 0;
        if (!inside) {
          return { r: 0.024, g: 0.039, b: 0.078, a: 1, inside: false };
        }
        if (!useVarying) {
          return { r: uniformColor.r, g: uniformColor.g, b: uniformColor.b, a: 1, inside: true };
        }
        return {
          r: bc[0] * glVerts[0].color.r + bc[1] * glVerts[1].color.r + bc[2] * glVerts[2].color.r,
          g: bc[0] * glVerts[0].color.g + bc[1] * glVerts[1].color.g + bc[2] * glVerts[2].color.g,
          b: bc[0] * glVerts[0].color.b + bc[1] * glVerts[1].color.b + bc[2] * glVerts[2].color.b,
          a: 1,
          inside: true,
        };
      }

      function updateGlReadout() {
        if (!glDemo || !glDemo.program) return;
        var shown = glCenterColor();
        var swatch = '<span class="swatch" style="background:' + T.color.css(shown) + '"></span>';
        glReadoutEl.innerHTML =
          '<span class="kv"><span class="k">模式</span><span class="v ' + (useVarying ? 'good' : 'warn') + '">' +
          (useVarying ? 'varying 插值颜色' : 'uniform 纯色') + '</span></span>' +
          '<span class="kv"><span class="k">draw call</span><span class="v good">1</span></span>' +
          '<span class="kv"><span class="k">顶点数</span><span class="v">3</span></span>' +
          '<span class="kv"><span class="k">中心片元颜色</span><span class="v' + (shown.inside ? '' : ' warn') + '">' +
          swatch + ' ' + T.color.toHex(shown) + (shown.inside ? '' : '（中心在三角形外）') + '</span></span>';
        glCaptionEl.textContent = useVarying ? 'varying：GPU 在三角形内插值' : 'uniform：所有片元同一个颜色';
      }

      T.controls(glControlsEl, [
        {
          type: 'toggle', name: 'varying', label: 'varying 插值颜色', value: true,
          onInput: function (v) { useVarying = v; updateGlReadout(); },
        },
        {
          type: 'color', name: 'ucolor', label: 'uniform 颜色', value: '#4cc9f0',
          onInput: function (hex) { uniformColor = T.color.parse(hex); updateGlReadout(); },
        },
        {
          type: 'button', name: 'reset', label: '重置顶点', onClick: function () {
            glVerts[0].x = -120; glVerts[0].y = -80;
            glVerts[1].x = 130; glVerts[1].y = -70;
            glVerts[2].x = 10; glVerts[2].y = 100;
            updateGlReadout();
          },
        },
      ]);
      updateGlReadout();

      function glPointerPos(e) {
        var rect = glCanvas.getBoundingClientRect();
        return [e.clientX - rect.left, e.clientY - rect.top];
      }

      function glFindVertex(sx, sy) {
        var proj = M4.camera2D(0, 0, 1, glDemo.width, glDemo.height);
        var best = -1, bestD = 22;
        for (var i = 0; i < 3; i++) {
          var p = M4.worldToScreen(proj, glVerts[i].x, glVerts[i].y, glDemo.width, glDemo.height);
          var d = Math.hypot(p[0] - sx, p[1] - sy);
          if (d < bestD) { bestD = d; best = i; }
        }
        return best;
      }

      glCanvas.addEventListener('pointerdown', function (e) {
        var pos = glPointerPos(e);
        var idx = glFindVertex(pos[0], pos[1]);
        if (idx >= 0) {
          glDragIndex = idx;
          glCanvas.setPointerCapture(e.pointerId);
          glCanvas.style.cursor = 'grabbing';
          e.preventDefault();
        }
      });

      glCanvas.addEventListener('pointermove', function (e) {
        var pos = glPointerPos(e);
        if (glDragIndex >= 0) {
          var proj = M4.camera2D(0, 0, 1, glDemo.width, glDemo.height);
          var world = M4.screenToWorld(proj, pos[0], pos[1], glDemo.width, glDemo.height);
          glVerts[glDragIndex].x = T.clamp(world[0], -glDemo.width / 2 + 10, glDemo.width / 2 - 10);
          glVerts[glDragIndex].y = T.clamp(world[1], -glDemo.height / 2 + 10, glDemo.height / 2 - 10);
          updateGlReadout();
        } else {
          var idx = glFindVertex(pos[0], pos[1]);
          glCanvas.style.cursor = idx >= 0 ? 'grab' : 'default';
        }
      });

      function glEndDrag(e) {
        if (glDragIndex >= 0) {
          glDragIndex = -1;
          glCanvas.style.cursor = 'grab';
          if (glCanvas.hasPointerCapture && glCanvas.hasPointerCapture(e.pointerId)) {
            glCanvas.releasePointerCapture(e.pointerId);
          }
        }
      }
      glCanvas.addEventListener('pointerup', glEndDrag);
      glCanvas.addEventListener('pointercancel', glEndDrag);

      // =====================================================================
      // Demo C — Canvas2D blend mode visual
      // =====================================================================
      var blendCanvas = root.querySelector('#ch01-blend-canvas');
      var blendControlsEl = root.querySelector('#ch01-blend-controls');
      var blendReadoutEl = root.querySelector('#ch01-blend-readout');
      var blendCaptionEl = root.querySelector('#ch01-blend-caption');
      var blendState = { mode: 'normal', alpha: 0.6 };

      var BLEND_MODES = {
        normal: { op: 'source-over', label: 'normal', formula: 'C_out = C_src·A_src + C_dst·(1 − A_src)' },
        additive: { op: 'lighter', label: 'additive', formula: 'C_out = C_src·A_src + C_dst·1' },
        multiply: { op: 'multiply', label: 'multiply', formula: 'C_out = C_src·C_dst + C_dst·(1 − A_src)' },
        screen: { op: 'screen', label: 'screen', formula: 'C_out = C_src·A_src + C_dst·(1 − C_src)' },
      };

      function drawBlend(ctx, w, h) {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var r = Math.min(w, h) * 0.32;
        var dstX = w * 0.40, dstY = h * 0.5;
        var srcX = w * 0.60, srcY = h * 0.5;

        // Destination shape.
        ctx.save();
        ctx.fillStyle = '#7c5cff';
        ctx.beginPath();
        ctx.arc(dstX, dstY, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Source shape with the selected blend mode.
        ctx.save();
        ctx.globalCompositeOperation = BLEND_MODES[blendState.mode].op;
        ctx.globalAlpha = blendState.alpha;
        ctx.fillStyle = '#4cc9f0';
        ctx.beginPath();
        ctx.arc(srcX, srcY, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Outlines and labels.
        ctx.save();
        ctx.strokeStyle = 'rgba(232,238,251,0.35)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(dstX, dstY, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(srcX, srcY, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.font = '11px ui-monospace, Menlo, monospace';
        ctx.fillStyle = '#e8eefb';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('dst', dstX, dstY + r + 8);
        ctx.fillText('src', srcX, srcY + r + 8);
        ctx.restore();

        drawBadge(ctx, '混合模式：' + BLEND_MODES[blendState.mode].label + ' · alpha ' + T.fmt(blendState.alpha, 2));
      }

      var blendC2d = T.canvas2d(blendCanvas, drawBlend, { animate: false });

      function updateBlendReadout() {
        var m = BLEND_MODES[blendState.mode];
        blendReadoutEl.innerHTML =
          '<span class="kv"><span class="k">模式</span><span class="v good">' + m.label + '</span></span>' +
          '<span class="kv"><span class="k">源 alpha</span><span class="v">' + T.fmt(blendState.alpha, 2) + '</span></span>' +
          '<span class="kv"><span class="k">gfx 因子对应方程</span><span class="v">' + T.escapeHtml(m.formula) + '</span></span>';
        blendCaptionEl.textContent = m.label + ' · alpha ' + T.fmt(blendState.alpha, 2);
      }

      T.controls(blendControlsEl, [
        {
          type: 'select', name: 'mode', label: '混合模式', value: 'normal',
          options: [
            { value: 'normal', label: 'normal（source-over）' },
            { value: 'additive', label: 'additive（加色）' },
            { value: 'multiply', label: 'multiply（正片叠底）' },
            { value: 'screen', label: 'screen（滤色）' },
          ],
          onInput: function (v) { blendState.mode = v; blendC2d.redraw(); updateBlendReadout(); },
        },
        {
          type: 'slider', name: 'alpha', label: '源 alpha', min: 0.1, max: 1, step: 0.05, value: 0.6,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { blendState.alpha = v; blendC2d.redraw(); updateBlendReadout(); },
        },
      ]);
      updateBlendReadout();
    },
  });
})();
