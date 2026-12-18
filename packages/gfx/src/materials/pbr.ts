/**
 * Physically based shading.
 *
 * `gfx` shipped with exactly one lighting model: a directional Lambert term plus
 * an ambient constant, hardcoded in the batch renderer's fragment shader
 * (`u_ambient + 0.8 * diff`). That is enough for the flat-shaded arena examples
 * and not enough for anything with materials, which is why this module exists.
 *
 * The BRDF is the standard Cook-Torrance decomposition, in the form every
 * renderer uses so the numbers are comparable:
 *
 *   f = diffuse + specular
 *   kD        = (1 - F) * (1 - metallic)
 *   diffuse   = kD * albedo / PI
 *   specular  = D * G * F / (4 * NdotV * NdotL)
 *
 * with GGX/Trowbridge-Reitz for D, Smith-Schlick (direct-light `k = (r+1)^2/8`)
 * for G and Schlick for F. Energy is conserved: raising roughness widens and
 * dims the highlight rather than changing its total, and a fully metallic
 * surface loses its diffuse term entirely (its albedo becomes the specular
 * reflectance instead).
 *
 * Written against GLSL ES 3.00, which is what the WebGL2 backend compiles. There
 * is deliberately no sampler array and no dynamic indexing — ANGLE rejects even
 * loop-indexed sampler arrays, which is why the existing default shader unrolls
 * its four texture reads by hand.
 *
 * Output colour management: the GLSL material output goes through the scene
 * tail (`sceneOutput`: fog, optional ACES, sRGB / legacy transfer) using the
 * renderer's built-in uniforms. The raw WGSL shader keeps its own linear-HDR
 * layout; `PBR_WGSL_OUTPUT` is the output-managed variant.
 *
 * This is *our* shading model, not the game's. The game's shaders are Tegra X1
 * machine code (see `examples/arpg/src/original/README.md`); they cannot be
 * obtained in source form, so matching its exact output is not a goal here.
 */

import { SCENE_OUTPUT_GLSL } from './scene'

/** Uniform names and their GLSL types, so a host can bind without parsing. */
export const PBR_UNIFORMS = [
  // Supplied by the renderer whenever the shader declares them — see
  // `MaterialOptions.uniforms`, so a material never has to be handed the camera.
  { name: 'u_viewProj', type: 'mat4' },
  { name: 'u_model', type: 'mat4' },
  { name: 'u_baseColor', type: 'vec3' },
  { name: 'u_metallic', type: 'float' },
  { name: 'u_roughness', type: 'float' },
  { name: 'u_lightDir', type: 'vec3' },
  { name: 'u_lightColor', type: 'vec3' },
  { name: 'u_ambient', type: 'vec3' },
  { name: 'u_cameraPos', type: 'vec3' },
] as const

/** Vertex attributes the program expects. */
export const PBR_ATTRIBUTES = [
  { name: 'a_position', components: 3 },
  { name: 'a_normal', components: 3 },
] as const

export interface PbrMaterial {
  /** Linear-space albedo for dielectrics, or F0 for metals. */
  baseColor: [number, number, number]
  /** 0 = dielectric, 1 = metal. Values in between are allowed. */
  metallic: number
  /** Perceptual roughness in [0, 1]; squared to an alpha inside the shader. */
  roughness: number
}

export const DEFAULT_PBR_MATERIAL: PbrMaterial = {
  baseColor: [0.8, 0.8, 0.8],
  metallic: 0,
  roughness: 0.5,
}

export interface PbrLighting {
  /** Direction *towards* the light. Normalised in the shader. */
  direction: [number, number, number]
  color: [number, number, number]
  /** Constant ambient/irradiance term standing in for a full IBL probe. */
  ambient: [number, number, number]
}

export const DEFAULT_PBR_LIGHTING: PbrLighting = {
  direction: [0.5, 0.8, 0.6],
  color: [1, 1, 1],
  ambient: [0.08, 0.09, 0.11],
}

export const PBR_VERTEX_SHADER = `#version 300 es
in vec3 a_position;
in vec3 a_normal;

uniform mat4 u_viewProj;
uniform mat4 u_view;
uniform mat4 u_model;

out vec3 v_worldPos;
out vec3 v_normal;
out float v_fogDepth;

void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  v_worldPos = world.xyz;
  // Inverse-transpose is the correct normal matrix in general (including
  // non-uniform scale), unlike mat3(u_model).
  mat3 normalMatrix = transpose(inverse(mat3(u_model)));
  v_normal = normalMatrix * a_normal;
  // u_viewProj, not a hand-supplied MVP: the renderer owns the camera for every
  // material pass, so a material is positioned correctly by construction.
  gl_Position = u_viewProj * world;
  // View-space depth for the scene fog tail (same convention as the batch
  // shader: positive in front of the camera).
  v_fogDepth = -(u_view * world).z;
}
`

/**
 * Build the GLSL fragment shader. The output-managed default applies the scene
 * output tail (`SCENE_OUTPUT_GLSL`); the linear variant leaves the HDR colour
 * untouched for callers whose post-processing pipeline owns tone mapping.
 */
function buildPbrFragmentShader(outputManaged: boolean): string {
  return `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_normal;
${outputManaged ? 'in float v_fogDepth;\n' : ''}
uniform vec3 u_baseColor;
uniform float u_metallic;
uniform float u_roughness;
uniform vec3 u_lightDir;
uniform vec3 u_lightColor;
uniform vec3 u_ambient;
uniform vec3 u_cameraPos;

out vec4 fragColor;

${outputManaged ? SCENE_OUTPUT_GLSL : ''}

const float PI = 3.14159265359;

// GGX / Trowbridge-Reitz normal distribution.
float distributionGGX(float NdotH, float alpha) {
  float a2 = alpha * alpha;
  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-7);
}

// Smith geometry term, Schlick-GGX approximation.
float geometrySchlickGGX(float NdotX, float k) {
  return NdotX / max(NdotX * (1.0 - k) + k, 1e-7);
}

float geometrySmith(float NdotV, float NdotL, float k) {
  return geometrySchlickGGX(NdotV, k) * geometrySchlickGGX(NdotL, k);
}

vec3 fresnelSchlick(float VdotH, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - VdotH, 0.0, 1.0), 5.0);
}

void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_worldPos);
  // Two-sided shading: thin geometry (a plane, a leaf, a cape) must not go
  // black when its back face is visible.
  if (dot(N, V) < 0.0) N = -N;

  vec3 L = normalize(u_lightDir);
  // Guard V + L against the V = -L degenerate case (normalize(0) is NaN).
  vec3 hv = V + L;
  vec3 H = hv / max(length(hv), 1e-5);

  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 1e-4);
  float NdotH = max(dot(N, H), 0.0);
  float VdotH = max(dot(V, H), 0.0);

  // Perceptual roughness to the alpha the BRDF wants.
  float metallic = clamp(u_metallic, 0.0, 1.0);
  float roughness = clamp(u_roughness, 0.0, 1.0);
  float alpha = max(roughness * roughness, 1e-3);
  vec3 F0 = mix(vec3(0.04), u_baseColor, metallic);
  // Direct-light Smith-Schlick k (three.js / glTF direct form).
  float k = (roughness + 1.0) * (roughness + 1.0) / 8.0;

  float D = distributionGGX(NdotH, alpha);
  float G = geometrySmith(NdotV, NdotL, k);
  vec3 F = fresnelSchlick(VdotH, F0);
  vec3 specular = (D * G) * F / max(4.0 * NdotV * NdotL, 1e-4);

  // Energy-conserving diffuse: kD = (1 - F) * (1 - metallic).
  vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);
  vec3 diffuse = kD * u_baseColor / PI;

  vec3 radiance = u_lightColor * NdotL;
  vec3 color = (diffuse + specular) * radiance;

  // Ambient stand-in for an IBL probe: a diffuse irradiance term plus a
  // roughness-tinted specular term. Replacing these two lines with real
  // prefiltered environment lookups is the natural next step and needs no
  // change to the BRDF above.
  vec3 ambientDiffuse = u_baseColor * (1.0 - metallic) * u_ambient;
  vec3 ambientSpecular = F0 * u_ambient * (1.0 - roughness);
  color += ambientDiffuse + ambientSpecular;

  ${outputManaged ? 'fragColor = vec4(sceneOutput(color, v_fogDepth), 1.0);' : 'fragColor = vec4(color, 1.0);'}
}
`
}

/**
 * Output-managed PBR fragment shader: the linear HDR result goes through the
 * scene tail (`SCENE_OUTPUT_GLSL`: fog, optional ACES, sRGB/legacy transfer),
 * using the renderer's built-in uniforms.
 */
export const PBR_FRAGMENT_SHADER = buildPbrFragmentShader(true)

/** Alias for callers that explicitly select the output-managed variant. */
export const PBR_FRAGMENT_SHADER_OUTPUT = PBR_FRAGMENT_SHADER

/**
 * Linear-HDR PBR fragment shader (no tone mapping or output transfer). Use
 * when post-processing or a HDR render target owns the output transform.
 */
export const PBR_FRAGMENT_SHADER_LINEAR = buildPbrFragmentShader(false)

/** CPU mirror of the fragment shader's direct-light BRDF terms. */
export interface PbrBrdfTerms {
  diffuse: [number, number, number]
  specular: [number, number, number]
}

/** CPU reference matching the shader's Cook-Torrance direct-light terms. */
export function pbrDirectBrdf(
  NdotV: number,
  NdotL: number,
  NdotH: number,
  VdotH: number,
  roughnessInput: number,
  metallicInput: number,
  baseColor: readonly [number, number, number],
): PbrBrdfTerms {
  const PI = Math.PI
  const metallic = Math.min(1, Math.max(0, metallicInput))
  const roughness = Math.min(1, Math.max(0, roughnessInput))
  const alpha = Math.max(roughness * roughness, 1e-3)
  const F0 = baseColor.map((channel) => 0.04 + (channel - 0.04) * metallic) as [number, number, number]
  const k = ((roughness + 1) * (roughness + 1)) / 8
  const fresnelPow = Math.pow(Math.min(1, Math.max(0, 1 - VdotH)), 5)
  const F = F0.map((channel) => channel + (1 - channel) * fresnelPow) as [number, number, number]
  const a2 = alpha * alpha
  const d = NdotH * NdotH * (a2 - 1) + 1
  const D = a2 / Math.max(PI * d * d, 1e-7)
  const geometry = (dot: number) => dot / Math.max(dot * (1 - k) + k, 1e-7)
  const G = geometry(Math.max(NdotV, 1e-4)) * geometry(Math.max(NdotL, 0))
  const denom = Math.max(4 * Math.max(NdotV, 1e-4) * Math.max(NdotL, 0), 1e-4)
  const specScale = (D * G) / denom
  const diffuse = F.map((f, i) => (1 - f) * (1 - metallic) * baseColor[i] / PI) as [number, number, number]
  const specular = F.map((f) => specScale * f) as [number, number, number]
  return { diffuse, specular }
}

/** WGSL twin of the vertex shader's normal matrix: transpose(inverse(mat3(model))). */
const PBR_NORMAL_MATRIX_WGSL = `
fn pbrNormalMatrix(m: mat3x3<f32>) -> mat3x3<f32> {
  let c0 = m[0];
  let c1 = m[1];
  let c2 = m[2];
  let a00 = c0.x;
  let a10 = c0.y;
  let a20 = c0.z;
  let a01 = c1.x;
  let a11 = c1.y;
  let a21 = c1.z;
  let a02 = c2.x;
  let a12 = c2.y;
  let a22 = c2.z;
  let c00 = a11 * a22 - a12 * a21;
  let c01 = a12 * a20 - a10 * a22;
  let c02 = a10 * a21 - a11 * a20;
  let c10 = a02 * a21 - a01 * a22;
  let c11 = a00 * a22 - a02 * a20;
  let c12 = a01 * a20 - a00 * a21;
  let c20 = a01 * a12 - a02 * a11;
  let c21 = a02 * a10 - a00 * a12;
  let c22 = a00 * a11 - a01 * a10;
  let det = a00 * c00 + a01 * c01 + a02 * c02;
  if (abs(det) < 1e-8) {
    return m;
  }
  let invDet = 1.0 / det;
  return mat3x3<f32>(
    vec3<f32>(c00, c10, c20) * invDet,
    vec3<f32>(c01, c11, c21) * invDet,
    vec3<f32>(c02, c12, c22) * invDet
  );
}
`

const PBR_BRDF_WGSL = `
const PI : f32 = 3.14159265359;

fn distributionGGX(NdotH : f32, alpha : f32) -> f32 {
  let a2 = alpha * alpha;
  let d = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-7);
}

fn geometrySchlickGGX(NdotX : f32, k : f32) -> f32 {
  return NdotX / max(NdotX * (1.0 - k) + k, 1e-7);
}

fn fresnelSchlick(VdotH : f32, F0 : vec3<f32>) -> vec3<f32> {
  return F0 + (vec3<f32>(1.0) - F0) * pow(clamp(1.0 - VdotH, 0.0, 1.0), 5.0);
}

fn pbrDirectColor(v : VertexOut) -> vec3<f32> {
  var N = normalize(v.normal);
  let V = normalize(u.cameraPos.xyz - v.worldPos);
  if (dot(N, V) < 0.0) { N = -N; }

  let L = normalize(u.lightDir.xyz);
  let hv = V + L;
  let H = hv / max(length(hv), 1e-5);

  let NdotL = max(dot(N, L), 0.0);
  let NdotV = max(dot(N, V), 1e-4);
  let NdotH = max(dot(N, H), 0.0);
  let VdotH = max(dot(V, H), 0.0);

  let metallic = clamp(u.metallic.x, 0.0, 1.0);
  let roughness = clamp(u.roughness.x, 0.0, 1.0);
  let alpha = max(roughness * roughness, 1e-3);
  let F0 = mix(vec3<f32>(0.04), u.baseColor.xyz, metallic);
  let k = (roughness + 1.0) * (roughness + 1.0) / 8.0;

  let D = distributionGGX(NdotH, alpha);
  let G = geometrySchlickGGX(NdotV, k) * geometrySchlickGGX(NdotL, k);
  let F = fresnelSchlick(VdotH, F0);
  let specular = (D * G) * F / max(4.0 * NdotV * NdotL, 1e-4);

  let kD = (vec3<f32>(1.0) - F) * (1.0 - metallic);
  let diffuse = kD * u.baseColor.xyz / PI;
  let radiance = u.lightColor.xyz * NdotL;
  var color = (diffuse + specular) * radiance;

  color += u.baseColor.xyz * (1.0 - metallic) * u.ambient.xyz;
  color += F0 * u.ambient.xyz * (1.0 - roughness);
  return color;
}
`

const PBR_SCENE_OUTPUT_WGSL = `
fn pbrSceneOutput(colorIn: vec3<f32>, fogDepth: f32) -> vec3<f32> {
  var color = colorIn;
  var fogFactor = 0.0;
  if (u.useFog.x > 0.5) {
    fogFactor = clamp(
      1.0 - exp(-u.fogDensity.x * u.fogDensity.x * fogDepth * fogDepth),
      0.0,
      1.0,
    );
    if (u.fogPost.x < 0.5) {
      color = mix(color, u.fogColor.xyz, fogFactor);
    }
  }

  if (u.useTonemap.x < 1.5) {
    if (u.skipTonemap.x < 0.5) {
      color = max(color, vec3<f32>(0.0));
      if (u.useTonemap.x > 0.5) {
        color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
      }
      color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
      if (u.srgbOut.x > 0.5) {
        let lo = color * 12.92;
        let hi = 1.055 * pow(color, vec3<f32>(1.0 / 2.4)) - 0.055;
        color = select(lo, hi, color >= vec3<f32>(0.0031308));
      } else {
        color = pow(color, vec3<f32>(1.0 / 1.15));
      }
    } else {
      color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
    }
  }

  if (u.useFog.x > 0.5 && u.fogPost.x > 0.5) {
    color = mix(color, u.fogColor.xyz, fogFactor);
  }
  return color;
}
`

function buildPbrWgsl(outputManaged: boolean): string {
  const outputFields = outputManaged
    ? `
  view        : mat4x4<f32>,
  fogColor    : vec4<f32>,
  fogDensity  : vec4<f32>,
  useFog      : vec4<f32>,
  fogPost     : vec4<f32>,
  srgbOut     : vec4<f32>,
  useTonemap  : vec4<f32>,
  skipTonemap : vec4<f32>,`
    : ''
  const vertexOutFields = outputManaged
    ? `  @location(0) worldPos : vec3<f32>,
  @location(1) normal : vec3<f32>,
  @location(2) fogDepth : f32,`
    : `  @location(0) worldPos : vec3<f32>,
  @location(1) normal : vec3<f32>,`
  const fogDepthOut = outputManaged
    ? `  let viewPos = u.view * world;
  result.fogDepth = -viewPos.z;\n`
    : ''
  const fragmentOutput = outputManaged
    ? '  return vec4<f32>(pbrSceneOutput(color, v.fogDepth), 1.0);'
    : '  return vec4<f32>(color, 1.0);'
  return `
struct Material {
  baseColor   : vec4<f32>,
  metallic    : vec4<f32>,
  roughness   : vec4<f32>,
  lightDir    : vec4<f32>,
  lightColor  : vec4<f32>,
  ambient     : vec4<f32>,
  cameraPos   : vec4<f32>,
  viewProj    : mat4x4<f32>,
  model       : mat4x4<f32>,${outputFields}
};

@group(0) @binding(0) var<uniform> u : Material;

struct VertexOut {
  @builtin(position) position : vec4<f32>,
${vertexOutFields}
};
${PBR_NORMAL_MATRIX_WGSL}
@vertex
fn vertexMain(@location(0) a_position : vec3<f32>,
              @location(1) a_normal : vec3<f32>) -> VertexOut {
  var result : VertexOut;
  let world = u.model * vec4<f32>(a_position, 1.0);
  result.worldPos = world.xyz;
  let normalMatrix = pbrNormalMatrix(mat3x3<f32>(u.model[0].xyz, u.model[1].xyz, u.model[2].xyz));
  result.normal = normalMatrix * a_normal;
  result.position = u.viewProj * world;
${fogDepthOut}  return result;
}
${PBR_BRDF_WGSL}
${outputManaged ? PBR_SCENE_OUTPUT_WGSL : ''}
@fragment
fn fragmentMain(v : VertexOut) -> @location(0) vec4<f32> {
  let color = pbrDirectColor(v);
${fragmentOutput}
}
`
}

/**
 * The same BRDF in WGSL, for raw WebGPU pipelines.
 *
 * Uniform layout is one 16-byte slot per declared uniform in
 * `PBR_UNIFORMS` order, then `u_viewProj` and `u_model` appended as two mat4s —
 * see `MaterialOptions.uniforms`. Output is linear HDR; use
 * {@link PBR_WGSL_OUTPUT} for the output-managed variant.
 */
export const PBR_WGSL = buildPbrWgsl(false)

/**
 * Output-managed WGSL twin: same struct prefix as {@link PBR_WGSL}, followed
 * by `view` (mat4), then vec4 slots for fog, sRGB and tone-mapping state. The
 * fragment returns `pbrSceneOutput(...)` (ACES + sRGB / legacy transfer).
 */
export const PBR_WGSL_OUTPUT = buildPbrWgsl(true)
