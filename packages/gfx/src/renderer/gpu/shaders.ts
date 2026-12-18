/**
 * WGSL twins of the engine's GLSL shaders.
 *
 * Why these are hand-written rather than transpiled: there is no reliable
 * GLSL-ES -> WGSL translator, and the two languages disagree on things the
 * engine actually depends on (explicit `@group`/`@binding` instead of global
 * uniform names, `@location` instead of attribute names, uniform-address-space
 * alignment rules, no separate sampler objects in GLSL). Treat this file as the
 * WGSL source of truth and keep it in lockstep with `shader.ts`.
 *
 * Parity notes against `DEFAULT_VERTEX_SHADER_ES3` / `DEFAULT_FRAGMENT_SHADER_ES3`:
 *
 *  - The GLSL `layout(std140) uniform Frame { mat4 u_view; mat4 u_projection }`
 *    becomes `Frame` below. std140 and WGSL's uniform address space agree on
 *    mat4x4<f32>: align 16, size 64, so the two-mat4 block is byte-compatible
 *    at 128 bytes. `Frame` is padded to that size on the JS side.
 *
 *  - GLSL ES forbids dynamically indexing a sampler array (the GLSL shader
 *    unrolls a 4-way if-chain as a workaround). WGSL allows it, so the fragment
 *    shader indexes `u_tex[v_texIdx]` directly. Same result, less code.
 *
 *  - `flat out int v_texIdx` becomes `@interpolate(flat)`. Without the
 *    attribute WGSL would interpolate the integer and the sampler index would
 *    vary across the triangle.
 *
 *  - The remaining GLSL uniforms are grouped into `Params`. WGSL vec3 aligns to
 *    16, so the JS-side buffer must honour that: see PARAMS_LAYOUT below. The
 *    offsets are asserted in `webgpu-shaders.test.ts` because a silent mismatch
 *    renders wrong rather than failing.
 */

/**
 * Byte layout of the engine's single uniform block.
 *
 * ONE block, visible to both stages. The first version declared `Frame` in the
 * vertex shader and `Params` in the fragment shader, both at `@group(0)
 * @binding(0)` — a collision: WebGPU matches bindings per pipeline, so two
 * different types cannot share one slot. A single block also matches how the
 * engine already thinks about it (its WebGL2 path has one `Frame` UBO plus a
 * handful of loose uniforms).
 *
 * Alignment follows the WGSL uniform address space: vec3 aligns to 16, mat4x4 to
 * 16, and the block is padded to a multiple of 16.
 */
export const FRAME_LAYOUT = {
  byteLength: 304,
  view: 0, // mat4x4 (align 16, size 64)
  projection: 64, // mat4x4
  lightDir: 128, // vec3 -> occupies 128..139, next member at 144
  ambient: 144, // vec3
  useTexture: 156, // f32 (3 floats after ambient)
  useLighting: 160,
  useShadow: 164,
  skipTonemap: 168,
  /** Fills the 4 bytes that alignment already reserves before the mat4x4. */
  alphaCutoff: 172,
  shadowMatrix: 176, // mat4x4 -> 176..239
  fogColor: 240, // vec3 -> 240..251, next member at 252
  fogDensity: 252,
  useFog: 256,
  /** Mix the fog after the output transfer (three.js order). */
  fogPost: 260,
  /** Write the standard sRGB curve instead of the 1/1.15 gamma lift. */
  srgbOut: 264,
  /** Hemisphere ground colour (vec3 aligns to 16). */
  ground: 272,
  /** Directional (sun) intensity. */
  sun: 284,
  /** Apply the ACES curve before the output transfer (0 = NoToneMapping). */
  useTonemap: 288,
  /** World-space surface-grain strength (0 = off). */
  speckleStrength: 292, // 304 is 16-aligned
} as const

/** Bindings for the engine's pipeline. One group.
 *
 * The four texture slots are SEPARATE bindings, not `array<texture_2d<f32>, 4>`.
 * The device interface maps one bind-group entry to one binding, which is what
 * lets the WebGL backend bind each sampler to its own unit; an array binding
 * would need per-element indexing machinery there (`uniform1iv`) for no gain.
 * The fragment shader therefore selects with a constant-index chain, exactly as
 * the GLSL ES version has to (GLSL ES forbids dynamic sampler indexing).
 */
export const ENGINE_BINDINGS = {
  uniforms: 0,
  tex0: 1,
  tex1: 2,
  tex2: 3,
  tex3: 4,
  sampler0: 5,
  shadowMap: 6,
  speckle: 7,
  sampler1: 8,
  sampler2: 9,
  sampler3: 10,
  speckleSampler: 11,
} as const

export const ENGINE_TEXTURE_BINDINGS = [
  ENGINE_BINDINGS.tex0,
  ENGINE_BINDINGS.tex1,
  ENGINE_BINDINGS.tex2,
  ENGINE_BINDINGS.tex3,
] as const

/** One sampler per texture slot (each texture carries its own wrap/filter
 *  state, matching the GL backend's per-texture texParameteri). */
export const ENGINE_SAMPLER_BINDINGS = [
  ENGINE_BINDINGS.sampler0,
  ENGINE_BINDINGS.sampler1,
  ENGINE_BINDINGS.sampler2,
  ENGINE_BINDINGS.sampler3,
] as const

export const ENGINE_SAMPLER_NAMES = ['u_tex0', 'u_tex1', 'u_tex2', 'u_tex3'] as const

/** Fields of {@link FRAME_LAYOUT} as the WebGL backend must write them. */
export const FRAME_FIELDS = [
  { name: 'u_view', offset: FRAME_LAYOUT.view, type: 'mat4' as const },
  { name: 'u_projection', offset: FRAME_LAYOUT.projection, type: 'mat4' as const },
  { name: 'u_lightDir', offset: FRAME_LAYOUT.lightDir, type: 'vec3' as const },
  { name: 'u_ambient', offset: FRAME_LAYOUT.ambient, type: 'vec3' as const },
  { name: 'u_useTexture', offset: FRAME_LAYOUT.useTexture, type: 'float' as const },
  { name: 'u_useLighting', offset: FRAME_LAYOUT.useLighting, type: 'float' as const },
  { name: 'u_useShadow', offset: FRAME_LAYOUT.useShadow, type: 'float' as const },
  { name: 'u_skipTonemap', offset: FRAME_LAYOUT.skipTonemap, type: 'float' as const },
  { name: 'u_alphaCutoff', offset: FRAME_LAYOUT.alphaCutoff, type: 'float' as const },
  { name: 'u_shadowMatrix', offset: FRAME_LAYOUT.shadowMatrix, type: 'mat4' as const },
  { name: 'u_fogColor', offset: FRAME_LAYOUT.fogColor, type: 'vec3' as const },
  { name: 'u_fogDensity', offset: FRAME_LAYOUT.fogDensity, type: 'float' as const },
  { name: 'u_fogPost', offset: FRAME_LAYOUT.fogPost, type: 'float' as const },
  { name: 'u_srgbOut', offset: FRAME_LAYOUT.srgbOut, type: 'float' as const },
  { name: 'u_ground', offset: FRAME_LAYOUT.ground, type: 'vec3' as const },
  { name: 'u_sun', offset: FRAME_LAYOUT.sun, type: 'float' as const },
  { name: 'u_useFog', offset: FRAME_LAYOUT.useFog, type: 'float' as const },
  { name: 'u_useTonemap', offset: FRAME_LAYOUT.useTonemap, type: 'float' as const },
  { name: 'u_speckleStrength', offset: FRAME_LAYOUT.speckleStrength, type: 'float' as const },
]

/** Byte layout of the quad pair's uniform block (equivalence test only). */
export const QUAD_PARAMS = { byteLength: 80, transform: 0, tint: 64 } as const

export const ENGINE_UNIFORMS_WGSL = /* wgsl */ `
struct Uniforms {
  view: mat4x4<f32>,
  projection: mat4x4<f32>,
  lightDir: vec3<f32>,
  ambient: vec3<f32>,
  useTexture: f32,
  useLighting: f32,
  useShadow: f32,
  skipTonemap: f32,
  // Alpha below this is discarded instead of blended; 0 disables the test.
  // The bind group selects a frame-uniform variant per draw, like the GL
  // backend's per-draw uniform.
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
@group(0) @binding(2) var u_tex1: texture_2d<f32>;
@group(0) @binding(3) var u_tex2: texture_2d<f32>;
@group(0) @binding(4) var u_tex3: texture_2d<f32>;
@group(0) @binding(5) var u_sampler0: sampler;
@group(0) @binding(6) var u_shadowMap: texture_2d<f32>;
@group(0) @binding(7) var u_speckle: texture_2d<f32>;
@group(0) @binding(8) var u_sampler1: sampler;
@group(0) @binding(9) var u_sampler2: sampler;
@group(0) @binding(10) var u_sampler3: sampler;
@group(0) @binding(11) var u_speckleSampler: sampler;
`

export const DEFAULT_VERTEX_WGSL = /* wgsl */ `
${ENGINE_UNIFORMS_WGSL}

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
  // Interpolate-flat: an interpolated integer would pick a different sampler
  // per fragment.
  @location(5) @interpolate(flat) texIdx: i32,
};

@vertex
fn vs_main(input: VsIn) -> VsOut {
  var out: VsOut;
  let viewPos = u.view * vec4<f32>(input.position, 1.0);
  out.position = u.projection * viewPos;
  out.color = input.color;
  out.texCoord = input.texCoord;
  out.normal = input.normal;
  // position is in WORLD space: the batch pre-transforms on the CPU.
  out.worldPos = input.position;
  out.fogDepth = -viewPos.z;
  out.texIdx = i32(input.texIndex);
  return out;
}
`

export const DEFAULT_FRAGMENT_WGSL = /* wgsl */ `
${ENGINE_UNIFORMS_WGSL}

struct FsIn {
  @location(0) color: vec4<f32>,
  @location(1) texCoord: vec2<f32>,
  @location(2) normal: vec3<f32>,
  @location(3) worldPos: vec3<f32>,
  @location(4) fogDepth: f32,
  @location(5) @interpolate(flat) texIdx: i32,
};

@fragment
fn fs_main(input: FsIn) -> @location(0) vec4<f32> {
  var base: vec4<f32>;
  // Explicit gradients: WGSL requires textureSample to be in uniform control
  // flow, and texIdx (though flat-interpolated) selects between these branches,
  // which the uniformity analysis rejects. The derivatives are taken once in
  // uniform control flow so the per-slot samplers still select the right mip.
  let dx = dpdx(input.texCoord);
  let dy = dpdy(input.texCoord);
  if (u.useTexture < 0.5) {
    base = vec4<f32>(1.0, 1.0, 1.0, 1.0);
  } else if (input.texIdx == 0) {
    base = textureSampleGrad(u_tex0, u_sampler0, input.texCoord, dx, dy);
  } else if (input.texIdx == 1) {
    base = textureSampleGrad(u_tex1, u_sampler1, input.texCoord, dx, dy);
  } else if (input.texIdx == 2) {
    base = textureSampleGrad(u_tex2, u_sampler2, input.texCoord, dx, dy);
  } else {
    base = textureSampleGrad(u_tex3, u_sampler3, input.texCoord, dx, dy);
  }

  var color = base.rgb * input.color.rgb;
  let alpha = base.a * input.color.a;

  // World-space surface grain: two samples of the speckle texture at
  // different scales modulate the albedo (the original's Wa material hook).
  if (u.speckleStrength > 0.0) {
    let uvStrata = input.worldPos.xz + input.worldPos.y * vec2<f32>(0.424, 0.876);
    let grain = textureSample(u_speckle, u_speckleSampler, uvStrata * 0.34).rgb - 0.5;
    let worn = textureSample(u_speckle, u_speckleSampler, uvStrata * 0.052).r - 0.5;
    color = color * (1.0 + u.speckleStrength * (0.194 * grain.r + 0.24 * grain.g + 0.58 * grain.b + 0.17 * worn));
  }
  // Same cutout as the GLSL path, in the same place: before anything consumes
  // the alpha, so a discarded pixel costs no shading.
  if (u.alphaCutoff > 0.0 && alpha < u.alphaCutoff) {
    discard;
  }

  // Shadow factor: 1 = lit, 0 = fully shadowed. Shadows block the sun only —
  // the hemisphere ambient still reaches the surface (three.js / physically
  // based shadowing).
  var shadowFactor = 1.0;
  if (u.useShadow > 0.5) {
    let sp = u.shadowMatrix * vec4<f32>(input.worldPos, 1.0);
    let ndc = sp.xyz / sp.w;
    let uvz = ndc * 0.5 + 0.5;
    if (uvz.x >= 0.0 && uvz.x <= 1.0 && uvz.y >= 0.0 && uvz.y <= 1.0 && uvz.z <= 1.0) {
      let cur = uvz.z;
      let bias = 0.001;
      var shadow = 0.0;
      // The shadow map is r32float, which is UNFILTERABLE — a filtering
      // sampler cannot sample it and textureSample would not be legal, so the
      // 3x3 PCF taps are integer textureLoad reads. Same 9 samples as the
      // GLSL path, same spacing (2 texels apart).
      let dims = vec2<i32>(textureDimensions(u_shadowMap));
      let base = vec2<i32>(uvz.xy * vec2<f32>(dims));
      let maxCoord = dims - vec2<i32>(1, 1);
      // Match the GLSL PCF kernel: a 3x3 tap grid spaced 8/2048 in UV space
      // (8 texels at 2048, proportionally less at smaller map sizes).
      let step = (dims * 8) / 2048;
      for (var y = -1; y <= 1; y = y + 1) {
        for (var x = -1; x <= 1; x = x + 1) {
          let coord = clamp(base + vec2<i32>(x, y) * step, vec2<i32>(0, 0), maxCoord);
          let sd = textureLoad(u_shadowMap, coord, 0).r;
          shadow = shadow + select(0.0, 1.0, sd >= cur - bias);
        }
      }
      shadowFactor = shadow / 9.0;
    }
  }

  if (u.useLighting > 0.5) {
    let n = normalize(input.normal);
    let l = normalize(u.lightDir);
    let diff = max(dot(n, l), 0.0);
    let hemi = mix(u.ground, u.ambient, 0.5 + 0.5 * n.y);
    color = color * (hemi + u.sun * diff * shadowFactor);
  }

  var fogFactor = 0.0;
  if (u.useFog > 0.5) {
    fogFactor = clamp(1.0 - exp(-u.fogDensity * u.fogDensity * input.fogDepth * input.fogDepth), 0.0, 1.0);
    if (u.fogPost < 0.5) {
      color = mix(color, u.fogColor, fogFactor);
    }
  }

  if (u.skipTonemap > 0.5) {
    color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
  } else {
    // ACES compresses linear HDR highlights, so it runs on the unclamped
    // non-negative colour and only the mapped result is clamped to [0, 1].
    color = max(color, vec3<f32>(0.0));
    if (u.useTonemap > 0.5) {
      color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
    }
    color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
    if (u.srgbOut > 0.5) {
      let lo = color * 12.92;
      let hi = 1.055 * pow(color, vec3<f32>(1.0 / 2.4)) - 0.055;
      color = select(lo, hi, color >= vec3<f32>(0.0031308));
    } else {
      color = pow(color, vec3<f32>(1.0 / 1.15));
    }
  }

  if (u.useFog > 0.5 && u.fogPost > 0.5) {
    color = mix(color, u.fogColor, fogFactor);
  }

  return vec4<f32>(color, alpha);
}
`

/**
 * Minimal WGSL pair for the device-tier equivalence test.
 *
 * Exercises the three things a backend has to get right and that fail SILENTLY:
 * a vertex layout, a uniform block, and a texture binding.
 *
 * The uniform block is the interesting one. WebGPU binds the buffer wholesale
 * against the struct below; WebGL has no uniform buffers at all, so the same
 * binding becomes individual uniforms on that side (see
 * BindGroupLayoutEntry.fields). For that to line up, the WGSL struct member order
 * and the descriptor's `fields` offsets must agree exactly — nothing validates
 * that at runtime, hence the assertion in webgpu-shaders.test.ts.
 */
export const QUAD_VERTEX_WGSL = /* wgsl */ `
struct Params {
  transform: mat4x4<f32>,
  tint: vec4<f32>,
};

@group(0) @binding(0) var<uniform> params: Params;

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) color: vec4<f32>,
};

@vertex
fn vs_main(
  @location(0) position: vec2<f32>,
  @location(1) uv: vec2<f32>,
  @location(2) color: vec4<f32>,
) -> VsOut {
  var out: VsOut;
  out.position = params.transform * vec4<f32>(position, 0.0, 1.0);
  out.uv = uv;
  out.color = color * params.tint;
  return out;
}
`

export const QUAD_FRAGMENT_WGSL = /* wgsl */ `
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;

@fragment
fn fs_main(
  @location(0) uv: vec2<f32>,
  @location(1) color: vec4<f32>,
) -> @location(0) vec4<f32> {
  return textureSample(tex, samp, uv) * color;
}
`

/** GLSL twin: the uniform block is declared as plain uniforms (see the class doc). */
export const QUAD_VERTEX_GLSL = /* glsl */ `#version 300 es
in vec2 a_position;
in vec2 a_uv;
in vec4 a_color;
uniform mat4 u_transform;
uniform vec4 u_tint;
out vec2 v_uv;
out vec4 v_color;
void main() {
  gl_Position = u_transform * vec4(a_position, 0.0, 1.0);
  v_uv = a_uv;
  v_color = a_color * u_tint;
}
`

export const QUAD_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
in vec2 v_uv;
in vec4 v_color;
out vec4 fragColor;
void main() { fragColor = texture(u_tex, v_uv) * v_color; }
`

