/**
 * The scene's output transform, as a GLSL snippet a material can paste.
 *
 * A material owns its fragment shader, so nothing forces it to look like the
 * rest of the frame. This snippet is the batch renderer's tail — fog, tone
 * mapping (mode 0 = none, 1 = ACES, 2 = linear HDR), the output transfer — so
 * a custom shader lands in the same colour space as the primitives around it
 * instead of standing out.
 *
 * The fog / output-transform / tone-mapping uniforms it declares are filled by
 * the renderer (see `MATERIAL_BUILTIN_UNIFORMS`). `u_useTonemap` and
 * `u_skipTonemap` follow the batch shader's tone-mapping switches:
 * `u_useTonemap` is 2 while a post pipeline or linear output override owns the
 * output transform, 0 when `toneMapping === 'none'`, and 1 (ACES) otherwise;
 * `u_skipTonemap` is 1 for a material created with `skipTonemap: true`
 * (skybox/background), 0 otherwise.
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
/**
 * Tone-mapping mode, matching the batch shader's u_useTonemap (uploaded by the
 * renderer): 0 = no filmic curve, 1 = ACES curve, 2 = linear HDR (post-processing
 * owns tone mapping and the output transfer; the colour is written untouched).
 */
uniform float u_useTonemap;
/** 1 skips tone mapping and the output transfer (skybox / background). */
uniform float u_skipTonemap;

vec3 sceneOutput(vec3 color, float fogDepth) {
  float fogFactor = 0.0;
  if (u_useFog > 0.5) {
    fogFactor = clamp(1.0 - exp(-u_fogDensity * u_fogDensity * fogDepth * fogDepth), 0.0, 1.0);
    if (u_fogPost < 0.5) color = mix(color, u_fogColor, fogFactor);
  }

  if (u_useTonemap < 1.5) {
    if (u_skipTonemap < 0.5) {
      color = max(color, 0.0);
      if (u_useTonemap > 0.5) {
        color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
      }
      color = clamp(color, 0.0, 1.0);
      if (u_srgbOut > 0.5) {
        color = mix(
          color * 12.92,
          1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,
          step(vec3(0.0031308), color)
        );
      } else {
        color = pow(color, vec3(1.0 / 1.15));
      }
    } else {
      color = clamp(color, 0.0, 1.0);
    }
  }

  if (u_useFog > 0.5 && u_fogPost > 0.5) color = mix(color, u_fogColor, fogFactor);
  return color;
}
`

/**
 * The scene's lighting, as a GLSL snippet.
 *
 * Same idea as `SCENE_OUTPUT_GLSL`: the batch renderer's hemisphere ambient +
 * directional-sun term, so a material's surfaces are lit like the primitives
 * next to them (the GLSL twin of `SCENE_LIGHTING_WGSL`).
 */
export const SCENE_LIGHTING_GLSL = `
uniform vec3 u_lightDir;
uniform vec3 u_ambient;
uniform vec3 u_ground;
uniform float u_sun;

vec3 sceneLighting(vec3 albedo, vec3 normal) {
  vec3 n = normalize(normal);
  vec3 l = normalize(u_lightDir);
  float diff = max(dot(n, l), 0.0);
  vec3 hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y);
  return albedo * (hemi + u_sun * diff);
}
`

/**
 * The scene's shadow sampling, as a GLSL ES 3.00 snippet a material can paste.
 *
 * The GL material pass fills three shadow uniforms for every material that
 * declares them (they are resolved automatically — do not add them to
 * `MaterialOptions.uniforms` except for `u_useShadow`'s type, see below):
 *
 *   - `uniform sampler2D u_shadowMap;` — the directional light's depth map.
 *     The renderer binds it to texture unit 15 (WebGL2) and sets the sampler
 *     uniform itself. Do NOT list `u_shadowMap` in `samplers` (that list is
 *     for the host's own textures, bound to units 0..N-1).
 *   - `uniform mat4 u_shadowMatrix;` — the light view-projection matrix
 *     (world → light clip). The snippet applies `ndc * 0.5 + 0.5` itself.
 *   - `uniform bool u_useShadow;` — true while a shadow map is active, false
 *     otherwise. The renderer calls `uniform1i` for it (matching the batch
 *     shader), so no `MaterialOptions.uniforms` entry is needed. If a material
 *     prefers `uniform float u_useShadow;`, declare
 *     `{ name: 'u_useShadow', type: 'float' }` in `MaterialOptions.uniforms`
 *     and the renderer calls `uniform1f` instead.
 *   - `uniform vec2 u_shadowMapSize;` — the shadow map dimensions in texels,
 *     so the PCF kernel stays 8 texels wide after `setSize()`.
 *
 * The sampling is the batch shader's 3×3 PCF (bias 0.001, 8 texel spacing).
 * Multiply the sun's direct term by the returned factor; ambient /
 * environment light is not shadowed.
 *
 * @example
 * ```ts
 * const fragment = `
 *   #version 300 es
 *   precision highp float;
 *   in vec3 vWorldPos;
 *   out vec4 fragColor;
 *   ${SCENE_SHADOW_GLSL}
 *   void main() {
 *     float shadow = sceneShadow(vWorldPos);
 *     vec3 color = ambient + sun * shadow;
 *     fragColor = vec4(color, 1.0);
 *   }
 * `
 * ```
 */
export const SCENE_SHADOW_GLSL = `
uniform sampler2D u_shadowMap;
uniform mat4 u_shadowMatrix;
uniform bool u_useShadow;
uniform vec2 u_shadowMapSize;

float sceneShadow(vec3 worldPos) {
  if (!u_useShadow) return 1.0;
  vec4 sp = u_shadowMatrix * vec4(worldPos, 1.0);
  vec3 ndc = sp.xyz / sp.w;
  vec3 uvz = ndc * 0.5 + 0.5;
  if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z < 0.0 || uvz.z > 1.0) return 1.0;
  float cur = uvz.z;
  // Small bias — the ortho depth range is ~200 world units, so a bias of
  // 0.001 in [0,1] depth = ~0.2 units (enough for acne, not hiding shadows).
  float bias = 0.001;
  float shadow = 0.0;
  // 3x3 taps with a wider spacing: the same penumbra as the batch shader.
  float texel = 8.0 / max(u_shadowMapSize.x, 1.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      float sd = texture(u_shadowMap, uvz.xy + vec2(float(x), float(y)) * texel).r;
      shadow += (sd < cur - bias) ? 0.0 : 1.0;
    }
  }
  return shadow / 9.0;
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
  u_projection: mat4x4<f32>,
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
  u_cameraPos: vec4<f32>,
  u_useTonemap: vec4<f32>,
  u_skipTonemap: vec4<f32>,`

/**
 * The shadow block appended after the scene built-ins when a material declares
 * shadow receive: `u_shadowMatrix`, `u_useShadow`, `u_shadowMapSize`. It is
 * included by default (the uniform buffer always carries this block); pass
 * `false` as the second argument to {@link sceneWgsl} to omit it.
 */
export const SCENE_SHADOW_WGSL_MEMBERS = `
  u_shadowMatrix: mat4x4<f32>,
  u_useShadow: vec4<f32>,
  u_shadowMapSize: vec4<f32>,`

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
export function sceneWgsl(declared = '', includeShadow = true): string {
  return `
struct MaterialUniforms {
${declared}${SCENE_WGSL_MEMBERS}${includeShadow ? SCENE_SHADOW_WGSL_MEMBERS : ''}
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
fn sceneOutputMode(
  colorIn: vec3<f32>,
  fogDepth: f32,
  u_useTonemap: f32,
  u_skipTonemap: f32
) -> vec3<f32> {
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

  if (u_useTonemap < 1.5) {
    if (u_skipTonemap < 0.5) {
      color = max(color, vec3<f32>(0.0));
      if (u_useTonemap > 0.5) {
        color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
      }
      color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));
      if (u.u_srgbOut.x > 0.5) {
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

  if (u.u_useFog.x > 0.5 && u.u_fogPost.x > 0.5) {
    color = mix(color, u.u_fogColor.xyz, fogFactor);
  }
  return color;
}

fn sceneOutput(colorIn: vec3<f32>, fogDepth: f32) -> vec3<f32> {
  return sceneOutputMode(colorIn, fogDepth, 1.0, 0.0);
}
`
