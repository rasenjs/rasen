/**
 * The scene's output transform, as a GLSL snippet a material can paste.
 *
 * A material owns its fragment shader, so nothing forces it to look like the
 * rest of the frame. This snippet is the batch renderer's exact tail — fog,
 * ACES, the output transfer — so a custom shader lands in the same colour
 * space as the primitives around it instead of standing out.
 *
 * The uniforms it declares are all filled by the renderer (see
 * `MATERIAL_BUILTIN_UNIFORMS`), so a material never has to be handed the fog.
 *
 * @example
 * ```ts
 * const fragment = `
 *   precision highp float;
 *   varying vec3 v_normal;
 *   varying float v_fogDepth;
 *   void main() {
 *     vec3 color = ...;
 *     gl_FragColor = vec4(sceneOutput(color, v_fogDepth), 1.0);
 *   }
 *   ${SCENE_OUTPUT_GLSL}
 * `
 * ```
 */
export const SCENE_OUTPUT_GLSL = `
uniform vec3 u_fogColor;
uniform float u_fogDensity;
uniform float u_useFog;
uniform float u_fogPost;
uniform float u_srgbOut;

vec3 sceneOutput(vec3 color, float fogDepth) {
  float fogFactor = 0.0;
  if (u_useFog > 0.5) {
    fogFactor = clamp(1.0 - exp(-u_fogDensity * u_fogDensity * fogDepth * fogDepth), 0.0, 1.0);
    if (u_fogPost < 0.5) color = mix(color, u_fogColor, fogFactor);
  }

  color = clamp(color, 0.0, 1.0);
  color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  if (u_srgbOut > 0.5) {
    color = mix(
      color * 12.92,
      1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,
      step(vec3(0.0031308), color)
    );
  } else {
    color = pow(color, vec3(1.0 / 1.15));
  }

  if (u_useFog > 0.5 && u_fogPost > 0.5) color = mix(color, u_fogColor, fogFactor);
  return color;
}
`

/**
 * The scene's lighting, as a GLSL snippet.
 *
 * Same idea as `SCENE_OUTPUT_GLSL`: the batch renderer's Lambert term, so a
 * material's surfaces are lit like the primitives next to them.
 */
export const SCENE_LIGHTING_GLSL = `
uniform vec3 u_lightDir;
uniform vec3 u_ambient;

vec3 sceneLighting(vec3 albedo, vec3 normal) {
  float diff = max(dot(normalize(normal), normalize(u_lightDir)), 0.0);
  return albedo * (u_ambient + 0.8 * diff);
}
`

/**
 * The material uniform struct's built-in tail, in `MATERIAL_BUILTIN_UNIFORMS`
 * order. Every member is a `vec4<f32>` (or a `mat4x4`), because each built-in
 * occupies whole 16-byte slots — a WGSL author never has to reason about
 * std140 packing, only declare the members in this order.
 */
const SCENE_WGSL_MEMBERS = `
  u_viewProj: mat4x4<f32>,
  u_view: mat4x4<f32>,
  u_model: mat4x4<f32>,
  u_lightDir: vec4<f32>,
  u_ambient: vec4<f32>,
  u_ground: vec4<f32>,
  u_sun: vec4<f32>,
  u_fogColor: vec4<f32>,
  u_fogDensity: vec4<f32>,
  u_useFog: vec4<f32>,
  u_fogPost: vec4<f32>,
  u_srgbOut: vec4<f32>,
  u_cameraPos: vec4<f32>,`

/**
 * The uniform block a WGSL material needs, including the caller's own
 * declarations (which come FIRST, in the same order as `MaterialOptions.uniforms`).
 *
 * @example
 * ```ts
 * const wgsl = `
 *   ${sceneWgsl(`
 *     u_grain: vec4<f32>,
 *   `)}
 *   ...
 * `
 * ```
 */
export function sceneWgsl(declared = ''): string {
  return `
struct MaterialUniforms {
${declared}${SCENE_WGSL_MEMBERS}
};

@group(0) @binding(0) var<uniform> u: MaterialUniforms;
`
}

/** The scene's lighting, as a WGSL function — the GLSL `sceneLighting` twin. */
export const SCENE_LIGHTING_WGSL = `
fn sceneLighting(albedo: vec3<f32>, normal: vec3<f32>) -> vec3<f32> {
  let n = normalize(normal);
  let l = normalize(u.u_lightDir.xyz);
  let diff = max(dot(n, l), 0.0);
  let hemi = mix(u.u_ground.xyz, u.u_ambient.xyz, 0.5 + 0.5 * n.y);
  return albedo * (hemi + u.u_sun.x * diff);
}
`

/** The scene's output transform, as a WGSL function — the GLSL twin. */
export const SCENE_OUTPUT_WGSL = `
fn sceneOutput(colorIn: vec3<f32>, fogDepth: f32) -> vec3<f32> {
  var color = colorIn;
  var fogFactor = 0.0;
  if (u.u_useFog.x > 0.5) {
    fogFactor = clamp(
      1.0 - exp(-u.u_fogDensity.x * u.u_fogDensity.x * fogDepth * fogDepth),
      0.0,
      1.0,
    );
    if (u.u_fogPost.x < 0.5) {
      color = mix(color, u.u_fogColor.xyz, fogFactor);
    }
  }

  color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
  color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  if (u.u_srgbOut.x > 0.5) {
    let lo = color * 12.92;
    let hi = 1.055 * pow(color, vec3<f32>(1.0 / 2.4)) - 0.055;
    color = select(lo, hi, color >= vec3<f32>(0.0031308));
  } else {
    color = pow(color, vec3<f32>(1.0 / 1.15));
  }

  if (u.u_useFog.x > 0.5 && u.u_fogPost.x > 0.5) {
    color = mix(color, u.u_fogColor.xyz, fogFactor);
  }
  return color;
}
`
