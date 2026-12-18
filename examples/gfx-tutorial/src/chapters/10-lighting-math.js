/**
 * Chapter 10 — Lighting and color math: normals, Lambert, Blinn-Phong, PBR.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  // ---------------------------------------------------------------------------
  // Shader sources (GLSL ES 1.00 so they run on WebGL1 and WebGL2)
  // ---------------------------------------------------------------------------

  var LIGHT_VS = [
    'attribute vec3 a_position;',
    'attribute vec3 a_normal;',
    '',
    'uniform mat4 u_viewProj;',
    'uniform mat4 u_model;',
    '',
    'varying vec3 v_worldPos;',
    'varying vec3 v_normal;',
    '',
    'void main() {',
    '  vec4 world = u_model * vec4(a_position, 1.0);',
    '  v_worldPos = world.xyz;',
    '  v_normal = mat3(u_model) * a_normal;',
    '  gl_Position = u_viewProj * world;',
    '}',
  ].join('\n');

  var LIGHT_FS = [
    'precision highp float;',
    '',
    'varying vec3 v_worldPos;',
    'varying vec3 v_normal;',
    '',
    'uniform vec3 u_cameraPos;',
    'uniform vec3 u_lightDir;',
    'uniform vec3 u_lightColor;',
    'uniform float u_lightIntensity;',
    'uniform vec3 u_albedo;',
    'uniform float u_ambient;',
    'uniform float u_shininess;',
    'uniform float u_roughness;',
    'uniform float u_metallic;',
    'uniform float u_mode;',
    'uniform float u_showNdotL;',
    'uniform float u_useAmbient;',
    'uniform float u_useDiffuse;',
    'uniform float u_useSpecular;',
    '',
    'const float PI = 3.14159265359;',
    '',
    'float distributionGGX(float NdotH, float alpha) {',
    '  float a2 = alpha * alpha;',
    '  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;',
    '  return a2 / max(PI * d * d, 1e-7);',
    '}',
    '',
    'float geometrySchlickGGX(float NdotX, float k) {',
    '  return NdotX / max(NdotX * (1.0 - k) + k, 1e-7);',
    '}',
    '',
    'vec3 fresnelSchlick(float VdotH, vec3 F0) {',
    '  return F0 + (1.0 - F0) * pow(clamp(1.0 - VdotH, 0.0, 1.0), 5.0);',
    '}',
    '',
    'void main() {',
    '  vec3 N = normalize(v_normal);',
    '  vec3 L = normalize(u_lightDir);',
    '  vec3 V = normalize(u_cameraPos - v_worldPos);',
    '  if (dot(N, V) < 0.0) N = -N;',
    '  float NdotL = max(dot(N, L), 0.0);',
    '',
    '  if (u_showNdotL > 0.5) {',
    '    gl_FragColor = vec4(vec3(NdotL), 1.0);',
    '    return;',
    '  }',
    '',
    '  vec3 radiance = u_lightColor * u_lightIntensity;',
    '  vec3 color = vec3(0.0);',
    '',
    '  if (u_mode > 1.5) {',
    '    vec3 hv = V + L;',
    '    vec3 H = hv / max(length(hv), 1e-5);',
    '    float NdotV = max(dot(N, V), 1e-4);',
    '    float NdotH = max(dot(N, H), 0.0);',
    '    float VdotH = max(dot(V, H), 0.0);',
    '    float metallic = clamp(u_metallic, 0.0, 1.0);',
    '    float roughness = clamp(u_roughness, 0.0, 1.0);',
    '    float alpha = max(roughness * roughness, 1e-3);',
    '    vec3 F0 = mix(vec3(0.04), u_albedo, metallic);',
    '    float k = (roughness + 1.0) * (roughness + 1.0) / 8.0;',
    '    float D = distributionGGX(NdotH, alpha);',
    '    float G = geometrySchlickGGX(NdotV, k) * geometrySchlickGGX(NdotL, k);',
    '    vec3 F = fresnelSchlick(VdotH, F0);',
    '    vec3 specular = (D * G) * F / max(4.0 * NdotV * NdotL, 1e-4);',
    '    vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);',
    '    vec3 diffuse = kD * u_albedo / PI;',
    '    color = (diffuse * u_useDiffuse + specular * u_useSpecular) * radiance * NdotL;',
    '    color += u_albedo * (1.0 - metallic) * u_ambient * u_useAmbient;',
    '    color += F0 * u_ambient * (1.0 - roughness) * u_useAmbient;',
    '  } else {',
    '    float gate = NdotL > 0.0 ? 1.0 : 0.0;',
    '    vec3 diffuse = u_albedo * NdotL;',
    '    vec3 specular = vec3(0.0);',
    '    if (u_mode > 0.5) {',
    '      vec3 R = reflect(-L, N);',
    '      specular = vec3(pow(max(dot(R, V), 0.0), u_shininess) * gate);',
    '    } else {',
    '      vec3 hv = V + L;',
    '      vec3 H = hv / max(length(hv), 1e-5);',
    '      specular = vec3(pow(max(dot(N, H), 0.0), u_shininess) * gate);',
    '    }',
    '    color = (diffuse * u_useDiffuse + specular * u_useSpecular) * radiance;',
    '    color += u_albedo * u_ambient * u_useAmbient;',
    '  }',
    '',
    '  color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));',
    '  gl_FragColor = vec4(color, 1.0);',
    '}',
  ].join('\n');

  var MARKER_VS = [
    'attribute vec3 a_position;',
    'uniform mat4 u_viewProj;',
    'uniform mat4 u_model;',
    'void main() {',
    '  gl_Position = u_viewProj * u_model * vec4(a_position, 1.0);',
    '}',
  ].join('\n');

  var MARKER_FS = [
    'precision mediump float;',
    'uniform vec3 u_color;',
    'void main() {',
    '  gl_FragColor = vec4(u_color, 1.0);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Mesh builders
  // ---------------------------------------------------------------------------

  /** Build a UV sphere with interleaved position + normal (6 floats per vertex). */
  function createSphere(segments, rings) {
    var positions = [];
    var normals = [];
    var indices = [];
    var lat, lon;

    for (lat = 0; lat <= rings; lat++) {
      var theta = (lat / rings) * Math.PI;
      var sinT = Math.sin(theta);
      var cosT = Math.cos(theta);
      for (lon = 0; lon <= segments; lon++) {
        var phi = (lon / segments) * Math.PI * 2;
        var x = sinT * Math.cos(phi);
        var y = cosT;
        var z = sinT * Math.sin(phi);
        positions.push(x, y, z);
        // On a unit sphere centered at the origin, the normal equals the position.
        normals.push(x, y, z);
      }
    }

    for (lat = 0; lat < rings; lat++) {
      for (lon = 0; lon < segments; lon++) {
        var a = lat * (segments + 1) + lon;
        var b = (lat + 1) * (segments + 1) + lon;
        var c = lat * (segments + 1) + lon + 1;
        var d = (lat + 1) * (segments + 1) + lon + 1;
        indices.push(a, c, b, c, d, b);
      }
    }

    var data = new Float32Array((positions.length / 3) * 6);
    for (var i = 0, j = 0; i < positions.length; i += 3, j += 6) {
      data[j] = positions[i];
      data[j + 1] = positions[i + 1];
      data[j + 2] = positions[i + 2];
      data[j + 3] = normals[i];
      data[j + 4] = normals[i + 1];
      data[j + 5] = normals[i + 2];
    }

    return {
      data: data,
      indices: new Uint16Array(indices),
      count: indices.length,
    };
  }

  /** Build a 1x1 ground plane in the XZ plane with normal (0, 1, 0). */
  function createPlane() {
    var data = new Float32Array([
      -1, 0, -1, 0, 1, 0,
       1, 0, -1, 0, 1, 0,
       1, 0,  1, 0, 1, 0,
      -1, 0,  1, 0, 1, 0,
    ]);
    var indices = new Uint16Array([0, 2, 1, 0, 3, 2]);
    return { data: data, indices: indices, count: 6 };
  }

  // ---------------------------------------------------------------------------
  // Color helpers
  // ---------------------------------------------------------------------------

  function srgbToLinear(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function srgbEncode(v) {
    v = T.clamp(v, 0, 1);
    return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  }

  function aces(v) {
    v = Math.max(0, v);
    return (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14);
  }

  function reinhard(v) {
    v = Math.max(0, v);
    return v / (1 + v);
  }

  function lightDirFromAngles(azDeg, elDeg) {
    var az = T.deg(azDeg);
    var el = T.deg(elDeg);
    var ce = Math.cos(el);
    return [ce * Math.sin(az), Math.sin(el), ce * Math.cos(az)];
  }

  // ---------------------------------------------------------------------------
  // Code excerpts (verbatim from packages/gfx/src)
  // ---------------------------------------------------------------------------

  var PBR_VERTEX_EXCERPT = [
    'void main() {',
    '  vec4 world = u_model * vec4(a_position, 1.0);',
    '  v_worldPos = world.xyz;',
    '  // Inverse-transpose is the correct normal matrix in general (including',
    '  // non-uniform scale), unlike mat3(u_model).',
    '  mat3 normalMatrix = transpose(inverse(mat3(u_model)));',
    '  v_normal = normalMatrix * a_normal;',
    '  // u_viewProj, not a hand-supplied MVP: the renderer owns the camera for every',
    '  // material pass, so a material is positioned correctly by construction.',
    '  gl_Position = u_viewProj * world;',
    '  // View-space depth for the scene fog tail (same convention as the batch',
    '  // shader: positive in front of the camera).',
    '  v_fogDepth = -(u_view * world).z;',
    '}',
  ].join('\n');

  var DEFAULT_LIGHTING_EXCERPT = [
    'if (u_useLighting) {',
    '  vec3 n = normalize(v_normal);',
    '  vec3 l = normalize(u_lightDir);',
    '  float diff = max(dot(n, l), 0.0);',
    '  // Hemisphere ambient: the sky colour on upward faces, the ground bounce on',
    '  // downward ones. With ground == ambient and sun == 0.8 this is exactly the',
    '  // old flat ambient + 0.8 * diff, so existing scenes are unchanged.',
    '  vec3 hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y);',
    '  color *= hemi + u_sun * diff * shadowFactor;',
    '}',
  ].join('\n');

  var SHADOW_PCF_EXCERPT = [
    '// 3x3 taps with a wider spacing: the same penumbra as the old 5x5 for',
    '// 9 samples instead of 25. The shadow lookup is the single most',
    '// expensive thing in the fragment shader, and 25 taps per fragment is',
    '// what made MSAA unusable.',
    'float texel = 8.0 / 2048.0;',
    'for (int y = -1; y <= 1; y++) {',
    '  for (int x = -1; x <= 1; x++) {',
    '    float sd = texture2D(u_shadowMap, uvz.xy + vec2(float(x), float(y)) * texel).r;',
    '    shadow += (sd < cur - bias) ? 0.0 : 1.0;',
    '  }',
    '}',
    'shadowFactor = shadow / 9.0;',
  ].join('\n');

  var SCENE_SHADOW_EXCERPT = [
    'uniform sampler2D u_shadowMap;',
    'uniform mat4 u_shadowMatrix;',
    'uniform bool u_useShadow;',
    'uniform vec2 u_shadowMapSize;',
    '',
    'float sceneShadow(vec3 worldPos) {',
    '  if (!u_useShadow) return 1.0;',
    '  vec4 sp = u_shadowMatrix * vec4(worldPos, 1.0);',
    '  vec3 ndc = sp.xyz / sp.w;',
    '  vec3 uvz = ndc * 0.5 + 0.5;',
    '  if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z < 0.0 || uvz.z > 1.0) return 1.0;',
    '  float cur = uvz.z;',
    '  // ...',
    '  float bias = 0.001;',
    '  float shadow = 0.0;',
    '  // ...',
    '  float texel = 8.0 / max(u_shadowMapSize.x, 1.0);',
    '  for (int y = -1; y <= 1; y++) {',
    '    for (int x = -1; x <= 1; x++) {',
    '      float sd = texture(u_shadowMap, uvz.xy + vec2(float(x), float(y)) * texel).r;',
    '      shadow += (sd < cur - bias) ? 0.0 : 1.0;',
    '    }',
    '  }',
    '  return shadow / 9.0;',
    '}',
  ].join('\n');

  var PBR_BRDF_EXCERPT = [
    'const float PI = 3.14159265359;',
    '',
    '// GGX / Trowbridge-Reitz normal distribution.',
    'float distributionGGX(float NdotH, float alpha) {',
    '  float a2 = alpha * alpha;',
    '  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;',
    '  return a2 / max(PI * d * d, 1e-7);',
    '}',
    '',
    '// Smith geometry term, Schlick-GGX approximation.',
    'float geometrySchlickGGX(float NdotX, float k) {',
    '  return NdotX / max(NdotX * (1.0 - k) + k, 1e-7);',
    '}',
    '',
    'float geometrySmith(float NdotV, float NdotL, float k) {',
    '  return geometrySchlickGGX(NdotV, k) * geometrySchlickGGX(NdotL, k);',
    '}',
    '',
    'vec3 fresnelSchlick(float VdotH, vec3 F0) {',
    '  return F0 + (1.0 - F0) * pow(clamp(1.0 - VdotH, 0.0, 1.0), 5.0);',
    '}',
  ].join('\n');

  var PBR_MAIN_EXCERPT = [
    'vec3 N = normalize(v_normal);',
    'vec3 V = normalize(u_cameraPos - v_worldPos);',
    '// Two-sided shading: thin geometry (a plane, a leaf, a cape) must not go',
    '// black when its back face is visible.',
    'if (dot(N, V) < 0.0) N = -N;',
    '',
    'vec3 L = normalize(u_lightDir);',
    '// Guard V + L against the V = -L degenerate case (normalize(0) is NaN).',
    'vec3 hv = V + L;',
    'vec3 H = hv / max(length(hv), 1e-5);',
    '',
    'float NdotL = max(dot(N, L), 0.0);',
    'float NdotV = max(dot(N, V), 1e-4);',
    'float NdotH = max(dot(N, H), 0.0);',
    'float VdotH = max(dot(V, H), 0.0);',
    '',
    '// Perceptual roughness to the alpha the BRDF wants.',
    'float metallic = clamp(u_metallic, 0.0, 1.0);',
    'float roughness = clamp(u_roughness, 0.0, 1.0);',
    'float alpha = max(roughness * roughness, 1e-3);',
    'vec3 F0 = mix(vec3(0.04), u_baseColor, metallic);',
    '// Direct-light Smith-Schlick k (three.js / glTF direct form).',
    'float k = (roughness + 1.0) * (roughness + 1.0) / 8.0;',
    '',
    'float D = distributionGGX(NdotH, alpha);',
    'float G = geometrySmith(NdotV, NdotL, k);',
    'vec3 F = fresnelSchlick(VdotH, F0);',
    'vec3 specular = (D * G) * F / max(4.0 * NdotV * NdotL, 1e-4);',
    '',
    '// Energy-conserving diffuse: kD = (1 - F) * (1 - metallic).',
    'vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);',
    'vec3 diffuse = kD * u_baseColor / PI;',
    '',
    'vec3 radiance = u_lightColor * NdotL;',
    'vec3 color = (diffuse + specular) * radiance;',
    '',
    '// Ambient stand-in for an IBL probe: a diffuse irradiance term plus a',
    '// roughness-tinted specular term. Replacing these two lines with real',
    '// prefiltered environment lookups is the natural next step and needs no',
    '// change to the BRDF above.',
    'vec3 ambientDiffuse = u_baseColor * (1.0 - metallic) * u_ambient;',
    'vec3 ambientSpecular = F0 * u_ambient * (1.0 - roughness);',
    'color += ambientDiffuse + ambientSpecular;',
  ].join('\n');

  var TONEMAP_EXCERPT = [
    'if (u_useTonemap == 2) {',
    '  // Linear HDR target: post-processing owns the output transfer.',
    '} else if (!u_skipTonemap) {',
    '  color = max(color, 0.0);',
    '  if (u_useTonemap == 1) {',
    '    color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);',
    '  }',
    '  color = clamp(color, 0.0, 1.0);',
    '  if (u_srgbOut) {',
    '    color = mix(',
    '      color * 12.92,',
    '      1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,',
    '      step(vec3(0.0031308), color)',
    '    );',
    '  } else {',
    '    color = pow(color, vec3(1.0 / 1.15));',
    '  }',
    '} else {',
    '  color = clamp(color, 0.0, 1.0);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Three-version shader references (WGSL / GLSL ES 3.00 / GLSL ES 1.00)
  // ---------------------------------------------------------------------------

  var LIGHTING_WGSL = [
    '// ===== Uniforms (16-byte aligned) =====',
    'struct Uniforms {',
    '  viewProj: mat4x4<f32>,',
    '  model: mat4x4<f32>,',
    '  cameraPos: vec4<f32>,   // xyz = camera position',
    '  lightDir: vec4<f32>,    // xyz = direction towards the light',
    '  lightColor: vec4<f32>,  // rgb = color, a = intensity',
    '  albedo: vec4<f32>,      // rgb = linear albedo, a = ambient',
    '  params: vec4<f32>,      // x = shininess, y = roughness, z = metallic, w = mode',
    '  flags: vec4<f32>,       // x = showNdotL, y = useAmbient, z = useDiffuse, w = useSpecular',
    '};',
    '@group(0) @binding(0) var<uniform> u: Uniforms;',
    '',
    'struct VertexOut {',
    '  @builtin(position) position: vec4<f32>,',
    '  @location(0) worldPos: vec3<f32>,',
    '  @location(1) normal: vec3<f32>,',
    '};',
    '',
    '@vertex',
    'fn vsMain(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>) -> VertexOut {',
    '  var result: VertexOut;',
    '  let world = u.model * vec4<f32>(a_position, 1.0);',
    '  result.worldPos = world.xyz;',
    '  result.normal = (u.model * vec4<f32>(a_normal, 0.0)).xyz;',
    '  result.position = u.viewProj * world;',
    '  return result;',
    '}',
    '',
    'const PI: f32 = 3.14159265359;',
    'fn distributionGGX(NdotH: f32, alpha: f32) -> f32 {',
    '  let a2 = alpha * alpha;',
    '  let d = NdotH * NdotH * (a2 - 1.0) + 1.0;',
    '  return a2 / max(PI * d * d, 1e-7);',
    '}',
    'fn geometrySchlickGGX(NdotX: f32, k: f32) -> f32 {',
    '  return NdotX / max(NdotX * (1.0 - k) + k, 1e-7);',
    '}',
    'fn fresnelSchlick(VdotH: f32, F0: vec3<f32>) -> vec3<f32> {',
    '  return F0 + (vec3<f32>(1.0) - F0) * pow(clamp(1.0 - VdotH, 0.0, 1.0), 5.0);',
    '}',
    '',
    '@fragment',
    'fn fsMain(v: VertexOut) -> @location(0) vec4<f32> {',
    '  var N = normalize(v.normal);',
    '  let L = normalize(u.lightDir.xyz);',
    '  let V = normalize(u.cameraPos.xyz - v.worldPos);',
    '  if (dot(N, V) < 0.0) { N = -N; }',
    '  let NdotL = max(dot(N, L), 0.0);',
    '  if (u.flags.x > 0.5) { return vec4<f32>(vec3<f32>(NdotL), 1.0); }',
    '',
    '  let radiance = u.lightColor.rgb * u.lightColor.a;',
    '  var color = vec3<f32>(0.0);',
    '  if (u.params.w > 1.5) {',
    '    // PBR: Cook-Torrance',
    '    let hv = V + L;',
    '    let H = hv / max(length(hv), 1e-5);',
    '    let NdotV = max(dot(N, V), 1e-4);',
    '    let NdotH = max(dot(N, H), 0.0);',
    '    let VdotH = max(dot(V, H), 0.0);',
    '    let metallic = clamp(u.params.z, 0.0, 1.0);',
    '    let roughness = clamp(u.params.y, 0.0, 1.0);',
    '    let alpha = max(roughness * roughness, 1e-3);',
    '    let F0 = mix(vec3<f32>(0.04), u.albedo.rgb, metallic);',
    '    let k = (roughness + 1.0) * (roughness + 1.0) / 8.0;',
    '    let D = distributionGGX(NdotH, alpha);',
    '    let G = geometrySchlickGGX(NdotV, k) * geometrySchlickGGX(NdotL, k);',
    '    let F = fresnelSchlick(VdotH, F0);',
    '    let specular = (D * G) * F / max(4.0 * NdotV * NdotL, 1e-4);',
    '    let kD = (vec3<f32>(1.0) - F) * (1.0 - metallic);',
    '    let diffuse = kD * u.albedo.rgb / PI;',
    '    color = (diffuse * u.flags.z + specular * u.flags.w) * radiance * NdotL;',
    '    color += u.albedo.rgb * (1.0 - metallic) * u.albedo.a * u.flags.y;',
    '    color += F0 * u.albedo.a * (1.0 - roughness) * u.flags.y;',
    '  } else {',
    '    // Blinn-Phong / Phong: diffuse = albedo * NdotL, specular = pow(N·H or R·V, shininess)',
    '    // ... 见下方 GLSL 版本',
    '  }',
    '  color = pow(clamp(color, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));',
    '  return vec4<f32>(color, 1.0);',
    '}',
  ].join('\n');

  var LIGHTING_GLSL3 = [
    '#version 300 es',
    '// ===== vertex shader =====',
    'layout(location = 0) in vec3 a_position;',
    'layout(location = 1) in vec3 a_normal;',
    'uniform mat4 u_viewProj;',
    'uniform mat4 u_model;',
    'out vec3 v_worldPos;',
    'out vec3 v_normal;',
    'void main() {',
    '  vec4 world = u_model * vec4(a_position, 1.0);',
    '  v_worldPos = world.xyz;',
    '  v_normal = mat3(u_model) * a_normal;',
    '  gl_Position = u_viewProj * world;',
    '}',
    '',
    '// ===== fragment shader =====',
    '#version 300 es',
    'precision highp float;',
    'in vec3 v_worldPos;',
    'in vec3 v_normal;',
    'uniform vec3 u_cameraPos;',
    'uniform vec3 u_lightDir;',
    'uniform vec3 u_lightColor;',
    'uniform float u_lightIntensity;',
    'uniform vec3 u_albedo;',
    'uniform float u_ambient;',
    'uniform float u_shininess;',
    'uniform float u_roughness;',
    'uniform float u_metallic;',
    'uniform float u_mode;',
    '// ... u_showNdotL / u_useAmbient / u_useDiffuse / u_useSpecular',
    'out vec4 fragColor;',
    'const float PI = 3.14159265359;',
    'float distributionGGX(float NdotH, float alpha) {',
    '  float a2 = alpha * alpha;',
    '  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;',
    '  return a2 / max(PI * d * d, 1e-7);',
    '}',
    'float geometrySchlickGGX(float NdotX, float k) {',
    '  return NdotX / max(NdotX * (1.0 - k) + k, 1e-7);',
    '}',
    'vec3 fresnelSchlick(float VdotH, vec3 F0) {',
    '  return F0 + (1.0 - F0) * pow(clamp(1.0 - VdotH, 0.0, 1.0), 5.0);',
    '}',
    'void main() {',
    '  vec3 N = normalize(v_normal);',
    '  vec3 L = normalize(u_lightDir);',
    '  vec3 V = normalize(u_cameraPos - v_worldPos);',
    '  if (dot(N, V) < 0.0) N = -N;',
    '  float NdotL = max(dot(N, L), 0.0);',
    '  if (u_showNdotL > 0.5) { fragColor = vec4(vec3(NdotL), 1.0); return; }',
    '  vec3 radiance = u_lightColor * u_lightIntensity;',
    '  vec3 color = vec3(0.0);',
    '  if (u_mode > 1.5) {',
    '    vec3 hv = V + L;',
    '    vec3 H = hv / max(length(hv), 1e-5);',
    '    float NdotV = max(dot(N, V), 1e-4);',
    '    float NdotH = max(dot(N, H), 0.0);',
    '    float VdotH = max(dot(V, H), 0.0);',
    '    float metallic = clamp(u_metallic, 0.0, 1.0);',
    '    float roughness = clamp(u_roughness, 0.0, 1.0);',
    '    float alpha = max(roughness * roughness, 1e-3);',
    '    vec3 F0 = mix(vec3(0.04), u_albedo, metallic);',
    '    float k = (roughness + 1.0) * (roughness + 1.0) / 8.0;',
    '    float D = distributionGGX(NdotH, alpha);',
    '    float G = geometrySchlickGGX(NdotV, k) * geometrySchlickGGX(NdotL, k);',
    '    vec3 F = fresnelSchlick(VdotH, F0);',
    '    vec3 specular = (D * G) * F / max(4.0 * NdotV * NdotL, 1e-4);',
    '    vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);',
    '    vec3 diffuse = kD * u_albedo / PI;',
    '    color = (diffuse * u_useDiffuse + specular * u_useSpecular) * radiance * NdotL;',
    '    // ... ambient terms',
    '  } else {',
    '    // Blinn-Phong / Phong: diffuse = albedo * NdotL, specular = pow(N·H or R·V, shininess)',
    '    // ... 见下方 WebGL1 版本',
    '  }',
    '  color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));',
    '  fragColor = vec4(color, 1.0);',
    '}',
  ].join('\n');

  var LIGHTING_GLSL1 = [
    '// ===== vertex shader =====',
    'attribute vec3 a_position;',
    'attribute vec3 a_normal;',
    'uniform mat4 u_viewProj;',
    'uniform mat4 u_model;',
    'varying vec3 v_worldPos;',
    'varying vec3 v_normal;',
    'void main() {',
    '  vec4 world = u_model * vec4(a_position, 1.0);',
    '  v_worldPos = world.xyz;',
    '  v_normal = mat3(u_model) * a_normal;',
    '  gl_Position = u_viewProj * world;',
    '}',
    '',
    '// ===== fragment shader =====',
    'precision highp float;',
    'varying vec3 v_worldPos;',
    'varying vec3 v_normal;',
    'uniform vec3 u_cameraPos;',
    'uniform vec3 u_lightDir;',
    'uniform vec3 u_lightColor;',
    'uniform float u_lightIntensity;',
    'uniform vec3 u_albedo;',
    'uniform float u_ambient;',
    'uniform float u_shininess;',
    'uniform float u_roughness;',
    'uniform float u_metallic;',
    'uniform float u_mode;',
    '// ... u_showNdotL / u_useAmbient / u_useDiffuse / u_useSpecular',
    'const float PI = 3.14159265359;',
    'float distributionGGX(float NdotH, float alpha) {',
    '  float a2 = alpha * alpha;',
    '  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;',
    '  return a2 / max(PI * d * d, 1e-7);',
    '}',
    'float geometrySchlickGGX(float NdotX, float k) {',
    '  return NdotX / max(NdotX * (1.0 - k) + k, 1e-7);',
    '}',
    'vec3 fresnelSchlick(float VdotH, vec3 F0) {',
    '  return F0 + (1.0 - F0) * pow(clamp(1.0 - VdotH, 0.0, 1.0), 5.0);',
    '}',
    'void main() {',
    '  vec3 N = normalize(v_normal);',
    '  vec3 L = normalize(u_lightDir);',
    '  vec3 V = normalize(u_cameraPos - v_worldPos);',
    '  if (dot(N, V) < 0.0) N = -N;',
    '  float NdotL = max(dot(N, L), 0.0);',
    '  if (u_showNdotL > 0.5) { gl_FragColor = vec4(vec3(NdotL), 1.0); return; }',
    '  vec3 radiance = u_lightColor * u_lightIntensity;',
    '  vec3 color = vec3(0.0);',
    '  if (u_mode > 1.5) {',
    '    vec3 hv = V + L;',
    '    vec3 H = hv / max(length(hv), 1e-5);',
    '    float NdotV = max(dot(N, V), 1e-4);',
    '    float NdotH = max(dot(N, H), 0.0);',
    '    float VdotH = max(dot(V, H), 0.0);',
    '    float metallic = clamp(u_metallic, 0.0, 1.0);',
    '    float roughness = clamp(u_roughness, 0.0, 1.0);',
    '    float alpha = max(roughness * roughness, 1e-3);',
    '    vec3 F0 = mix(vec3(0.04), u_albedo, metallic);',
    '    float k = (roughness + 1.0) * (roughness + 1.0) / 8.0;',
    '    float D = distributionGGX(NdotH, alpha);',
    '    float G = geometrySchlickGGX(NdotV, k) * geometrySchlickGGX(NdotL, k);',
    '    vec3 F = fresnelSchlick(VdotH, F0);',
    '    vec3 specular = (D * G) * F / max(4.0 * NdotV * NdotL, 1e-4);',
    '    vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);',
    '    vec3 diffuse = kD * u_albedo / PI;',
    '    color = (diffuse * u_useDiffuse + specular * u_useSpecular) * radiance * NdotL;',
    '    // ... ambient terms',
    '  } else {',
    '    // Blinn-Phong / Phong: diffuse = albedo * NdotL',
    '    // specular = pow(N·H or R·V, shininess) * gate',
    '    // ... 完整分支见实时演示源码',
    '  }',
    '  color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));',
    '  gl_FragColor = vec4(color, 1.0);',
    '}',
  ].join('\n');

  var TONEMAP_WGSL = [
    'struct PostUniforms {',
    '  exposure: f32,',
    '  tonemap: f32,   // 0 = none, 1 = Reinhard, 2 = ACES',
    '  srgbOut: f32,   // 0 = legacy 1/1.15, 1 = sRGB curve',
    '  _pad: f32,',
    '};',
    '@group(0) @binding(0) var<uniform> u: PostUniforms;',
    '@group(0) @binding(1) var u_scene: texture_2d<f32>;',
    '@group(0) @binding(2) var u_sampler: sampler;',
    '',
    'struct VertexOut {',
    '  @builtin(position) position: vec4<f32>,',
    '  @location(0) uv: vec2<f32>,',
    '};',
    '@vertex',
    'fn vsMain(@location(0) a_position: vec2<f32>) -> VertexOut {',
    '  var result: VertexOut;',
    '  result.uv = a_position * 0.5 + 0.5;',
    '  result.position = vec4<f32>(a_position, 0.0, 1.0);',
    '  return result;',
    '}',
    '',
    'fn reinhard(c: vec3<f32>) -> vec3<f32> { return c / (vec3<f32>(1.0) + c); }',
    'fn aces(c: vec3<f32>) -> vec3<f32> {',
    '  return (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);',
    '}',
    'fn srgbEncode(c: vec3<f32>) -> vec3<f32> {',
    '  return mix(c * 12.92, 1.055 * pow(c, vec3<f32>(1.0 / 2.4)) - 0.055,',
    '             step(vec3<f32>(0.0031308), c));',
    '}',
    '',
    '@fragment',
    'fn fsMain(v: VertexOut) -> @location(0) vec4<f32> {',
    '  var color = textureSample(u_scene, u_sampler, v.uv).rgb * u.exposure;',
    '  if (u.tonemap > 1.5) { color = aces(color); }',
    '  else if (u.tonemap > 0.5) { color = reinhard(color); }',
    '  color = clamp(color, vec3<f32>(0.0), vec3<f32>(1.0));',
    '  if (u.srgbOut > 0.5) { color = srgbEncode(color); }',
    '  else { color = pow(color, vec3<f32>(1.0 / 1.15)); }',
    '  return vec4<f32>(color, 1.0);',
    '}',
  ].join('\n');

  var TONEMAP_GLSL3 = [
    '#version 300 es',
    '// ===== vertex shader =====',
    'layout(location = 0) in vec2 a_position;',
    'out vec2 v_uv;',
    'void main() {',
    '  v_uv = a_position * 0.5 + 0.5;',
    '  gl_Position = vec4(a_position, 0.0, 1.0);',
    '}',
    '',
    '// ===== fragment shader =====',
    '#version 300 es',
    'precision highp float;',
    'in vec2 v_uv;',
    'uniform sampler2D u_scene;   // linear HDR color',
    'uniform float u_exposure;',
    'uniform float u_tonemap;     // 0 = none, 1 = Reinhard, 2 = ACES',
    'uniform float u_srgbOut;     // 0 = legacy 1/1.15, 1 = sRGB curve',
    'out vec4 fragColor;',
    '',
    'vec3 reinhard(vec3 c) { return c / (1.0 + c); }',
    'vec3 aces(vec3 c) {',
    '  return (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);',
    '}',
    'vec3 srgbEncode(vec3 c) {',
    '  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055,',
    '             step(vec3(0.0031308), c));',
    '}',
    '',
    'void main() {',
    '  vec3 color = texture(u_scene, v_uv).rgb * u_exposure;',
    '  if (u_tonemap > 1.5) { color = aces(color); }',
    '  else if (u_tonemap > 0.5) { color = reinhard(color); }',
    '  color = clamp(color, 0.0, 1.0);',
    '  if (u_srgbOut > 0.5) { color = srgbEncode(color); }',
    '  else { color = pow(color, vec3(1.0 / 1.15)); }',
    '  fragColor = vec4(color, 1.0);',
    '}',
  ].join('\n');

  var TONEMAP_GLSL1 = [
    '// ===== vertex shader =====',
    'attribute vec2 a_position;',
    'varying vec2 v_uv;',
    'void main() {',
    '  v_uv = a_position * 0.5 + 0.5;',
    '  gl_Position = vec4(a_position, 0.0, 1.0);',
    '}',
    '',
    '// ===== fragment shader =====',
    'precision highp float;',
    'varying vec2 v_uv;',
    'uniform sampler2D u_scene;   // linear HDR color',
    'uniform float u_exposure;',
    'uniform float u_tonemap;     // 0 = none, 1 = Reinhard, 2 = ACES',
    'uniform float u_srgbOut;     // 0 = legacy 1/1.15, 1 = sRGB curve',
    '',
    'vec3 reinhard(vec3 c) { return c / (1.0 + c); }',
    'vec3 aces(vec3 c) {',
    '  return (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);',
    '}',
    'vec3 srgbEncode(vec3 c) {',
    '  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055,',
    '             step(vec3(0.0031308), c));',
    '}',
    '',
    'void main() {',
    '  vec3 color = texture2D(u_scene, v_uv).rgb * u_exposure;',
    '  if (u_tonemap > 1.5) { color = aces(color); }',
    '  else if (u_tonemap > 0.5) { color = reinhard(color); }',
    '  color = clamp(color, 0.0, 1.0);',
    '  if (u_srgbOut > 0.5) { color = srgbEncode(color); }',
    '  else { color = pow(color, vec3(1.0 / 1.15)); }',
    '  gl_FragColor = vec4(color, 1.0);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // SVG diagrams
  // ---------------------------------------------------------------------------

  var NORMAL_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 240" width="640" height="240" role="img" aria-label="法线、光源方向、视线方向与半程向量示意图">' +
    '<defs>' +
    '<marker id="ch10-arr-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch10-arr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '<marker id="ch10-arr-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3ddc97"/></marker>' +
    '<marker id="ch10-arr-pink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#f472b6"/></marker>' +
    '</defs>' +
    '<path d="M 40 200 Q 320 100 600 200 L 600 232 L 40 232 Z" fill="rgba(76,201,240,0.06)" stroke="#3a4a6b" stroke-width="1.5"/>' +
    '<g stroke="#ffb703" stroke-width="1.5">' +
    '<circle cx="500" cy="70" r="10" fill="#ffb703" stroke="none"/>' +
    '<line x1="500" y1="50" x2="500" y2="44"/>' +
    '<line x1="500" y1="90" x2="500" y2="96"/>' +
    '<line x1="480" y1="70" x2="474" y2="70"/>' +
    '<line x1="520" y1="70" x2="526" y2="70"/>' +
    '<line x1="486" y1="56" x2="482" y2="52"/>' +
    '<line x1="514" y1="56" x2="518" y2="52"/>' +
    '<line x1="486" y1="84" x2="482" y2="88"/>' +
    '<line x1="514" y1="84" x2="518" y2="88"/>' +
    '</g>' +
    '<text x="500" y="112" fill="#ffb703" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">光源</text>' +
    '<g stroke="#3ddc97" stroke-width="1.5" fill="none">' +
    '<path d="M 176 30 Q 190 16 204 30 Q 190 44 176 30 Z"/>' +
    '<circle cx="190" cy="30" r="4" fill="#3ddc97" stroke="none"/>' +
    '</g>' +
    '<text x="190" y="58" fill="#3ddc97" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">相机</text>' +
    '<line x1="320" y1="150" x2="320" y2="48" stroke="#4cc9f0" stroke-width="2.5" marker-end="url(#ch10-arr-cyan)"/>' +
    '<line x1="320" y1="150" x2="450" y2="100" stroke="#ffb703" stroke-width="2.5" marker-end="url(#ch10-arr-amber)"/>' +
    '<line x1="320" y1="150" x2="250" y2="40" stroke="#3ddc97" stroke-width="2.5" marker-end="url(#ch10-arr-green)"/>' +
    '<line x1="320" y1="150" x2="355" y2="56" stroke="#f472b6" stroke-width="2.5" marker-end="url(#ch10-arr-pink)"/>' +
    '<path d="M 320 95 A 55 55 0 0 1 371.3 130.3" fill="none" stroke="#ffb703" stroke-width="1.5" stroke-dasharray="3 3"/>' +
    '<text x="345" y="112" fill="#ffb703" font-size="12" font-family="ui-monospace, monospace">θ</text>' +
    '<circle cx="320" cy="150" r="4.5" fill="#eaf7ff"/>' +
    '<text x="308" y="166" fill="#8fa3c7" font-size="11" text-anchor="end" font-family="ui-monospace, monospace">P</text>' +
    '<text x="330" y="42" fill="#4cc9f0" font-size="13" font-weight="700" font-family="ui-monospace, monospace">N</text>' +
    '<text x="458" y="104" fill="#ffb703" font-size="13" font-weight="700" font-family="ui-monospace, monospace">L</text>' +
    '<text x="236" y="34" fill="#3ddc97" font-size="13" font-weight="700" font-family="ui-monospace, monospace">V</text>' +
    '<text x="364" y="62" fill="#f472b6" font-size="13" font-weight="700" font-family="ui-monospace, monospace">H</text>' +
    '</svg>' +
    '<div class="diagram-caption">N 法线 · L 指向光源 · V 指向相机 · H = normalize(L + V) 半程向量 · θ 是 N 与 L 的夹角</div>' +
    '</div>';

  var SHADING_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 220" width="640" height="220" role="img" aria-label="平面着色与平滑着色对比">' +
    '<defs>' +
    '<linearGradient id="ch10-smooth-grad" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0%" stop-color="#7ee0ff"/>' +
    '<stop offset="100%" stop-color="#1b3a6b"/>' +
    '</linearGradient>' +
    '<marker id="ch10-arr-cyan2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '</defs>' +
    '<polygon points="80,170 220,170 150,70" fill="rgba(76,201,240,0.28)" stroke="#4cc9f0" stroke-width="1.5"/>' +
    '<line x1="150" y1="137" x2="150" y2="52" stroke="#4cc9f0" stroke-width="2.5" marker-end="url(#ch10-arr-cyan2)"/>' +
    '<text x="160" y="58" fill="#4cc9f0" font-size="12" font-family="ui-monospace, monospace">N</text>' +
    '<text x="150" y="200" fill="#b9c9e6" font-size="12" text-anchor="middle" font-family="ui-monospace, monospace">平面着色：一个面一个法线</text>' +
    '<polygon points="400,170 540,170 470,70" fill="url(#ch10-smooth-grad)" stroke="#4cc9f0" stroke-width="1.5"/>' +
    '<line x1="400" y1="170" x2="367" y2="161" stroke="#4cc9f0" stroke-width="2.5" marker-end="url(#ch10-arr-cyan2)"/>' +
    '<line x1="540" y1="170" x2="573" y2="161" stroke="#4cc9f0" stroke-width="2.5" marker-end="url(#ch10-arr-cyan2)"/>' +
    '<line x1="470" y1="70" x2="470" y2="35" stroke="#4cc9f0" stroke-width="2.5" marker-end="url(#ch10-arr-cyan2)"/>' +
    '<text x="470" y="200" fill="#b9c9e6" font-size="12" text-anchor="middle" font-family="ui-monospace, monospace">平滑着色：顶点法线插值</text>' +
    '</svg>' +
    '<div class="diagram-caption">左：面法线在整个三角形上恒定 · 右：三个顶点各有法线，光栅化时插值并在片元着色器里归一化</div>' +
    '</div>';

  // ---------------------------------------------------------------------------
  // Polar lobe helpers (used by the specular / BRDF SVG diagrams)
  // ---------------------------------------------------------------------------

  /** Lobe above a surface point: fn(deg) returns the normalized radius for deg in [-90, 90]. */
  function polarLobePath(cx, cy, radius, fn, steps) {
    var pts = [];
    for (var i = 0; i <= steps; i++) {
      var deg = -90 + (180 * i) / steps;
      var r = radius * fn(deg);
      var a = T.deg(deg - 90);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return 'M ' + pts.map(function (p) {
      return p[0].toFixed(1) + ' ' + p[1].toFixed(1);
    }).join(' L ') + ' Z';
  }

  /** Lobe around an arbitrary direction (radians, canvas coordinates). */
  function lobeAroundPath(cx, cy, centerAngle, halfWidthDeg, radius, steps) {
    var pts = [];
    for (var i = 0; i <= steps; i++) {
      var t = i / steps;
      var phi = (t * 2 - 1) * halfWidthDeg;
      var r = radius * Math.exp(-Math.pow(phi / (halfWidthDeg * 0.45), 2));
      var a = centerAngle + T.deg(phi);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return 'M ' + pts.map(function (p) {
      return p[0].toFixed(1) + ' ' + p[1].toFixed(1);
    }).join(' L ') + ' Z';
  }

  function diffuseLobe(deg) {
    return Math.max(0, Math.cos(T.deg(deg)));
  }

  function specularLobe(sigma) {
    // Energy conservation: a wider lobe is also shorter (peak scaled by 1/sigma).
    return function (deg) {
      return (8 / sigma) * Math.exp(-Math.pow(deg / sigma, 2));
    };
  }

  // ---------------------------------------------------------------------------
  // Additional SVG diagrams
  // ---------------------------------------------------------------------------

  var SPECULAR_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 240" width="640" height="240" role="img" aria-label="Phong 反射向量与 Blinn-Phong 半程向量示意图">' +
    '<defs>' +
    '<marker id="ch10-spec-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch10-spec-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '<marker id="ch10-spec-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3ddc97"/></marker>' +
    '<marker id="ch10-spec-pink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#f472b6"/></marker>' +
    '</defs>' +
    '<line x1="60" y1="190" x2="580" y2="190" stroke="#3a4a6b" stroke-width="2"/>' +
    '<path d="' + lobeAroundPath(320, 190, Math.atan2(-0.474, -0.880), 42, 105, 24) + '" fill="rgba(255,183,3,0.14)" stroke="rgba(255,183,3,0.55)" stroke-width="1.5"/>' +
    '<line x1="320" y1="190" x2="320" y2="60" stroke="#4cc9f0" stroke-width="2.5" marker-end="url(#ch10-spec-cyan)"/>' +
    '<line x1="320" y1="190" x2="434" y2="128" stroke="#ffb703" stroke-width="2.5" marker-end="url(#ch10-spec-amber)"/>' +
    '<line x1="320" y1="190" x2="255" y2="78" stroke="#3ddc97" stroke-width="2.5" marker-end="url(#ch10-spec-green)"/>' +
    '<line x1="320" y1="190" x2="206" y2="128" stroke="#ffb703" stroke-width="2" stroke-dasharray="5 4" marker-end="url(#ch10-spec-amber)"/>' +
    '<line x1="320" y1="190" x2="355" y2="65" stroke="#f472b6" stroke-width="2.5" marker-end="url(#ch10-spec-pink)"/>' +
    '<path d="M 320 135 A 55 55 0 0 1 334.9 137.0" fill="none" stroke="#f472b6" stroke-width="1.5" stroke-dasharray="3 3"/>' +
    '<text x="340" y="128" fill="#f472b6" font-size="12" font-family="ui-monospace, monospace">α</text>' +
    '<path d="M 258.4 156.8 A 70 70 0 0 1 284.7 129.5" fill="none" stroke="#ffb703" stroke-width="1.5" stroke-dasharray="3 3"/>' +
    '<text x="258" y="132" fill="#ffb703" font-size="12" font-family="ui-monospace, monospace">2α</text>' +
    '<circle cx="320" cy="190" r="4.5" fill="#eaf7ff"/>' +
    '<text x="330" y="54" fill="#4cc9f0" font-size="13" font-weight="700" font-family="ui-monospace, monospace">N</text>' +
    '<text x="444" y="132" fill="#ffb703" font-size="13" font-weight="700" font-family="ui-monospace, monospace">L</text>' +
    '<text x="242" y="72" fill="#3ddc97" font-size="13" font-weight="700" font-family="ui-monospace, monospace">V</text>' +
    '<text x="190" y="132" fill="#ffb703" font-size="13" font-weight="700" font-family="ui-monospace, monospace">R</text>' +
    '<text x="366" y="60" fill="#f472b6" font-size="13" font-weight="700" font-family="ui-monospace, monospace">H</text>' +
    '<text x="320" y="222" fill="#8fa3c7" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">高光瓣围绕反射方向 R</text>' +
    '</svg>' +
    '<div class="diagram-caption">Phong 比较 R·V（夹角 2α）；Blinn-Phong 比较 N·H（夹角 α）。同一个高光瓣，Blinn-Phong 的指数相当于翻倍。</div>' +
    '</div>';

  var BRDF_LOBES_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 220" width="640" height="220" role="img" aria-label="漫反射余弦瓣与不同粗糙度的镜面瓣对比">' +
    '<line x1="30" y1="170" x2="200" y2="170" stroke="#3a4a6b" stroke-width="2"/>' +
    '<path d="' + polarLobePath(115, 170, 80, diffuseLobe, 32) + '" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.5"/>' +
    '<text x="115" y="132" fill="#8fa3c7" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">albedo/π · cos θ</text>' +
    '<text x="115" y="200" fill="#b9c9e6" font-size="12" text-anchor="middle" font-family="ui-monospace, monospace">漫反射：余弦瓣</text>' +
    '<line x1="235" y1="170" x2="405" y2="170" stroke="#3a4a6b" stroke-width="2"/>' +
    '<path d="' + polarLobePath(320, 170, 80, specularLobe(8), 32) + '" fill="rgba(255,183,3,0.22)" stroke="#ffb703" stroke-width="1.5"/>' +
    '<text x="320" y="60" fill="#8fa3c7" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">roughness 0.1</text>' +
    '<text x="320" y="200" fill="#b9c9e6" font-size="12" text-anchor="middle" font-family="ui-monospace, monospace">镜面：低粗糙度</text>' +
    '<line x1="440" y1="170" x2="610" y2="170" stroke="#3a4a6b" stroke-width="2"/>' +
    '<path d="' + polarLobePath(525, 170, 80, specularLobe(32), 32) + '" fill="rgba(255,183,3,0.22)" stroke="#ffb703" stroke-width="1.5"/>' +
    '<text x="525" y="132" fill="#8fa3c7" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">roughness 0.6</text>' +
    '<text x="525" y="200" fill="#b9c9e6" font-size="12" text-anchor="middle" font-family="ui-monospace, monospace">镜面：高粗糙度</text>' +
    '</svg>' +
    '<div class="diagram-caption">漫反射是宽而暗的余弦瓣；镜面反射是围绕反射方向的尖瓣。粗糙度越大，镜面瓣越宽越矮（能量守恒）。</div>' +
    '</div>';

  function pipeBox(x, y, label, stroke) {
    return (
      '<rect x="' + x + '" y="' + y + '" width="78" height="34" rx="7" fill="rgba(19,32,60,0.6)" stroke="' + (stroke || '#3a4a6b') + '" stroke-width="1.2"/>' +
      '<text x="' + (x + 39) + '" y="' + (y + 17) + '" fill="#dbe8ff" font-size="10.5" text-anchor="middle" dominant-baseline="middle" font-family="ui-monospace, monospace">' + label + '</text>'
    );
  }

  function pipeArrow(x, y) {
    return '<text x="' + x + '" y="' + (y + 17) + '" fill="#6f82a6" font-size="12" text-anchor="middle" dominant-baseline="middle">→</text>';
  }

  var COLOR_PIPELINE_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 260" width="640" height="260" role="img" aria-label="标准 HDR 管线与 gfx 默认输出路径对比">' +
    '<text x="10" y="47" fill="#4cc9f0" font-size="11" font-family="ui-monospace, monospace">标准 HDR</text>' +
    pipeBox(100, 30, '线性场景') + pipeArrow(183, 30) +
    pipeBox(188, 30, '曝光') + pipeArrow(271, 30) +
    pipeBox(276, 30, 'ACES', '#4cc9f0') + pipeArrow(359, 30) +
    pipeBox(364, 30, 'clamp') + pipeArrow(447, 30) +
    pipeBox(452, 30, 'sRGB 分段', '#4cc9f0') + pipeArrow(535, 30) +
    pipeBox(540, 30, '显示') +
    '<text x="10" y="127" fill="#ffb703" font-size="11" font-family="ui-monospace, monospace">gfx 默认</text>' +
    pipeBox(100, 110, '线性场景') + pipeArrow(183, 110) +
    pipeBox(188, 110, 'max(0)') + pipeArrow(271, 110) +
    pipeBox(276, 110, 'ACES', '#ffb703') + pipeArrow(359, 110) +
    pipeBox(364, 110, 'clamp') + pipeArrow(447, 110) +
    pipeBox(452, 110, '1/1.15', '#ff6b6b') + pipeArrow(535, 110) +
    pipeBox(540, 110, '显示') +
    '<text x="10" y="207" fill="#3ddc97" font-size="11" font-family="ui-monospace, monospace">gfx srgb</text>' +
    pipeBox(100, 190, '线性场景') + pipeArrow(183, 190) +
    pipeBox(188, 190, 'max(0)') + pipeArrow(271, 190) +
    pipeBox(276, 190, 'ACES', '#3ddc97') + pipeArrow(359, 190) +
    pipeBox(364, 190, 'clamp') + pipeArrow(447, 190) +
    pipeBox(452, 190, 'sRGB 分段', '#3ddc97') + pipeArrow(535, 190) +
    pipeBox(540, 190, '显示') +
    '<text x="320" y="248" fill="#8fa3c7" font-size="10" text-anchor="middle" font-family="ui-monospace, monospace">标准：HDR → tone map → clamp → sRGB；gfx：max(0) → ACES → clamp → 1/1.15 / sRGB</text>' +
    '</svg>' +
    '<div class="diagram-caption">标准管线先对 HDR 做 tone mapping 再 clamp；gfx 默认路径也已改为对未 clamp 的 HDR 值做 ACES 再 clamp，输出仍用 1/1.15 gamma lift；colorSpace: \'srgb\' 时改用标准 sRGB 分段曲线。</div>' +
    '</div>';

  // ---------------------------------------------------------------------------
  // Demo B drawing (Canvas 2D)
  // ---------------------------------------------------------------------------

  function applyPipeline(fn, x, lightColor) {
    var r = Math.round(T.clamp(fn(x * lightColor[0]), 0, 1) * 255);
    var g = Math.round(T.clamp(fn(x * lightColor[1]), 0, 1) * 255);
    var b = Math.round(T.clamp(fn(x * lightColor[2]), 0, 1) * 255);
    return [r, g, b];
  }

  function drawColorDemo(ctx, w, h, state) {
    var exposure = state.exposure;
    var lightColor = state.colored ? [1.0, 0.55, 0.2] : [1, 1, 1];
    var baseMax = 2.0;
    var narrow = w < 520;
    var pad = narrow ? 10 : 16;
    var labelW = narrow ? 112 : 170;
    var barX = pad + labelW;
    var barW = Math.max(40, w - barX - pad);
    var barH = narrow ? 20 : 26;
    var gap = narrow ? 8 : 10;
    var top = narrow ? 10 : 14;
    var fontSize = narrow ? 10 : 11;

    ctx.clearRect(0, 0, w, h);
    ctx.textBaseline = 'middle';
    ctx.font = fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';

    var rows = [
      { label: narrow ? '线性直出' : '线性直出（未编码）', color: '#ff6b6b', fn: function (x) { return T.clamp(x, 0, 1); } },
      { label: narrow ? 'sRGB 编码' : 'sRGB 编码（无 tonemap）', color: '#4cc9f0', fn: function (x) { return srgbEncode(x); } },
      { label: 'Reinhard + sRGB', color: '#3ddc97', fn: function (x) { return srgbEncode(reinhard(x)); } },
      { label: 'ACES + sRGB', color: '#ffb703', fn: function (x) { return srgbEncode(aces(x)); } },
    ];

    var r, px;
    for (r = 0; r < rows.length; r++) {
      var y = top + r * (barH + gap);
      ctx.fillStyle = rows[r].color;
      ctx.fillRect(pad, y + barH / 2 - 4, 8, 8);
      ctx.fillStyle = '#b9c9e6';
      ctx.textAlign = 'left';
      ctx.fillText(rows[r].label, pad + 14, y + barH / 2);

      for (px = 0; px < barW; px += 2) {
        var t = px / barW;
        var x = t * baseMax * exposure;
        var rgb = applyPipeline(rows[r].fn, x, lightColor);
        ctx.fillStyle = 'rgb(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ')';
        ctx.fillRect(barX + px, y, 2, barH);
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.strokeRect(barX + 0.5, y + 0.5, barW - 1, barH - 1);
    }

    // Curve graph: output (0..1) vs scene value x (0..8).
    var graphTop = top + rows.length * (barH + gap) + (narrow ? 12 : 18);
    var graphX = barX;
    var graphW = barW;
    var graphH = Math.max(64, h - graphTop - (narrow ? 30 : 34));
    var graphY = graphTop;
    var xMax = 8.0;

    ctx.fillStyle = 'rgba(10, 16, 32, 0.6)';
    ctx.fillRect(graphX, graphY, graphW, graphH);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.strokeRect(graphX + 0.5, graphY + 0.5, graphW - 1, graphH - 1);

    var i;
    ctx.lineWidth = 1;
    for (i = 0; i <= 4; i++) {
      var gy = graphY + graphH - (i / 4) * graphH;
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.beginPath();
      ctx.moveTo(graphX, gy);
      ctx.lineTo(graphX + graphW, gy);
      ctx.stroke();
      ctx.fillStyle = '#6f82a6';
      ctx.textAlign = 'right';
      ctx.fillText((i / 4).toFixed(2), graphX - 6, gy);
    }
    for (i = 0; i <= 4; i++) {
      var gx = graphX + (i / 4) * graphW;
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.beginPath();
      ctx.moveTo(gx, graphY);
      ctx.lineTo(gx, graphY + graphH);
      ctx.stroke();
      ctx.fillStyle = '#6f82a6';
      ctx.textAlign = 'center';
      ctx.fillText((i * 2).toFixed(0), gx, graphY + graphH + 12);
    }

    var k;
    for (k = 0; k < rows.length; k++) {
      ctx.strokeStyle = rows[k].color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (px = 0; px <= graphW; px += 2) {
        var xv = (px / graphW) * xMax;
        var yv = rows[k].fn(xv);
        var py = graphY + graphH - T.clamp(yv, 0, 1) * graphH;
        if (px === 0) ctx.moveTo(graphX + px, py);
        else ctx.lineTo(graphX + px, py);
      }
      ctx.stroke();
    }

    // Marker at x = exposure (base radiance 1.0).
    var markerX = T.clamp(exposure / xMax, 0, 1) * graphW;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(graphX + markerX, graphY);
    ctx.lineTo(graphX + markerX, graphY + graphH);
    ctx.stroke();
    ctx.setLineDash([]);

    for (k = 0; k < rows.length; k++) {
      var yv2 = rows[k].fn(exposure);
      var py2 = graphY + graphH - T.clamp(yv2, 0, 1) * graphH;
      ctx.fillStyle = rows[k].color;
      ctx.beginPath();
      ctx.arc(graphX + markerX, py2, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Labels are drawn last so they stay readable over the curves.
    ctx.fillStyle = '#8fa3c7';
    ctx.textAlign = 'left';
    ctx.fillText('输出', graphX + 6, graphY + 12);
    var dashLabel = narrow ? '虚线 = 1.0 × exposure' : '虚线 = 基础亮度 1.0 × exposure';
    var dashW = ctx.measureText(dashLabel).width;
    ctx.fillStyle = 'rgba(10, 16, 32, 0.82)';
    ctx.fillRect(graphX + graphW - dashW - 10, graphY + 4, dashW + 8, 16);
    ctx.fillStyle = '#8fa3c7';
    ctx.textAlign = 'right';
    ctx.fillText(dashLabel, graphX + graphW - 6, graphY + 12);
    ctx.fillText('场景亮度 x（曝光后）', graphX + graphW - 6, graphY + graphH + 24);
  }

  // ---------------------------------------------------------------------------
  // Demo C drawing — N·L cosine falloff
  // ---------------------------------------------------------------------------

  function drawNdotLDemo(ctx, w, h, state) {
    var theta = T.deg(state.angle);
    var cosT = Math.cos(theta);
    var sinT = Math.sin(theta);
    var narrow = w < 520;
    var leftW = narrow ? w * 0.5 : w * 0.55;
    var surfaceY = h - (narrow ? 30 : 38);
    var px = leftW * 0.5;
    var py = surfaceY;
    var bw = narrow ? 14 : 22;
    var normalLen = narrow ? 48 : 68;
    var lightLen = narrow ? 52 : 76;
    var beamDist = narrow ? 70 : 105;
    var fontSize = narrow ? 10 : 11;

    ctx.clearRect(0, 0, w, h);
    ctx.textBaseline = 'middle';
    ctx.font = fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';

    // Surface
    ctx.strokeStyle = '#3a4a6b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(12, surfaceY);
    ctx.lineTo(leftW - 14, surfaceY);
    ctx.stroke();

    // Beam footprint on the surface (brightness follows cos theta)
    var halfFoot = Math.min((bw / 2) / Math.max(cosT, 0.05), leftW * 0.42);
    ctx.strokeStyle = 'rgba(255,183,3,' + (0.25 + 0.75 * cosT).toFixed(2) + ')';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(px - halfFoot, surfaceY);
    ctx.lineTo(px + halfFoot, surfaceY);
    ctx.stroke();

    // Beam parallelogram
    var lx = sinT;
    var ly = -cosT;
    var perpX = cosT;
    var perpY = sinT;
    var cx = px + lx * beamDist;
    var cy = py + ly * beamDist;
    var e1x = cx + perpX * bw / 2;
    var e1y = cy + perpY * bw / 2;
    var e2x = cx - perpX * bw / 2;
    var e2y = cy - perpY * bw / 2;
    var f1x = px + halfFoot;
    var f2x = px - halfFoot;
    ctx.fillStyle = 'rgba(255,183,3,0.14)';
    ctx.strokeStyle = 'rgba(255,183,3,0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(e1x, e1y);
    ctx.lineTo(e2x, e2y);
    ctx.lineTo(f2x, surfaceY);
    ctx.lineTo(f1x, surfaceY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Normal N
    ctx.strokeStyle = '#4cc9f0';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, py - normalLen);
    ctx.stroke();
    ctx.fillStyle = '#4cc9f0';
    ctx.beginPath();
    ctx.moveTo(px, py - normalLen - 7);
    ctx.lineTo(px - 4, py - normalLen + 2);
    ctx.lineTo(px + 4, py - normalLen + 2);
    ctx.closePath();
    ctx.fill();

    // Light direction L
    var lEndX = px + lx * lightLen;
    var lEndY = py + ly * lightLen;
    ctx.strokeStyle = '#ffb703';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(lEndX, lEndY);
    ctx.stroke();
    ctx.fillStyle = '#ffb703';
    ctx.beginPath();
    ctx.moveTo(lEndX + lx * 7, lEndY + ly * 7);
    ctx.lineTo(lEndX - ly * 4, lEndY + lx * 4);
    ctx.lineTo(lEndX + ly * 4, lEndY - lx * 4);
    ctx.closePath();
    ctx.fill();

    // Angle arc between N and L
    var arcR = narrow ? 30 : 40;
    ctx.strokeStyle = 'rgba(255,183,3,0.8)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(px, py, arcR, -Math.PI / 2, -Math.PI / 2 + theta);
    ctx.stroke();
    ctx.setLineDash([]);
    var midA = -Math.PI / 2 + theta / 2;
    ctx.fillStyle = '#ffb703';
    ctx.textAlign = 'center';
    ctx.fillText('θ', px + Math.cos(midA) * (arcR + 12), py + Math.sin(midA) * (arcR + 12));

    // Labels
    ctx.fillStyle = '#4cc9f0';
    ctx.textAlign = 'center';
    ctx.fillText('N', px, py - normalLen - 14);
    ctx.fillStyle = '#ffb703';
    ctx.fillText('L', lEndX + lx * 16, lEndY + ly * 16);
    ctx.fillStyle = '#eaf7ff';
    ctx.beginPath();
    ctx.arc(px, py, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Right plot: cos(theta) vs theta
    var plotX = leftW + (narrow ? 16 : 18);
    var plotY = narrow ? 18 : 24;
    var plotW = w - plotX - (narrow ? 10 : 18);
    var plotH = h - plotY - (narrow ? 28 : 34);
    if (plotW < 40 || plotH < 40) return;

    ctx.fillStyle = 'rgba(10, 16, 32, 0.6)';
    ctx.fillRect(plotX, plotY, plotW, plotH);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(plotX + 0.5, plotY + 0.5, plotW - 1, plotH - 1);

    var i;
    for (i = 0; i <= 2; i++) {
      var gy = plotY + plotH - (i / 2) * plotH;
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.beginPath();
      ctx.moveTo(plotX, gy);
      ctx.lineTo(plotX + plotW, gy);
      ctx.stroke();
      ctx.fillStyle = '#6f82a6';
      ctx.textAlign = 'right';
      ctx.fillText((i / 2).toFixed(1), plotX - 4, gy);
    }
    for (i = 0; i <= 2; i++) {
      var gx = plotX + (i / 2) * plotW;
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.beginPath();
      ctx.moveTo(gx, plotY);
      ctx.lineTo(gx, plotY + plotH);
      ctx.stroke();
      ctx.fillStyle = '#6f82a6';
      ctx.textAlign = 'center';
      ctx.fillText((i * 45) + '°', gx, plotY + plotH + 11);
    }

    // Curve cos(theta)
    ctx.strokeStyle = '#4cc9f0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    var steps = 60;
    for (i = 0; i <= steps; i++) {
      var a = (i / steps) * (Math.PI / 2);
      var x = plotX + (i / steps) * plotW;
      var y = plotY + plotH - Math.cos(a) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Marker at current theta
    var mx = plotX + (state.angle / 90) * plotW;
    var my = plotY + plotH - cosT * plotH;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(mx, plotY);
    ctx.lineTo(mx, plotY + plotH);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(plotX, my);
    ctx.lineTo(plotX + plotW, my);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffb703';
    ctx.beginPath();
    ctx.arc(mx, my, 4, 0, Math.PI * 2);
    ctx.fill();

    // Plot labels
    ctx.fillStyle = '#8fa3c7';
    ctx.textAlign = 'left';
    ctx.fillText('cos θ', plotX + 6, plotY + 12);
    ctx.textAlign = 'right';
    ctx.fillText('θ', plotX + plotW - 6, plotY + plotH + 22);
  }

  // ---------------------------------------------------------------------------
  // Demo D drawing — specular lobe: Phong vs Blinn-Phong
  // ---------------------------------------------------------------------------

  function drawSpecularLobeDemo(ctx, w, h, state) {
    var n = state.shininess;
    var show4x = state.show4x;
    var narrow = w < 520;
    var padL = narrow ? 42 : 54;
    var padR = narrow ? 12 : 18;
    var padT = narrow ? 26 : 30;
    var padB = narrow ? 30 : 36;
    var plotX = padL;
    var plotY = padT;
    var plotW = Math.max(40, w - padL - padR);
    var plotH = Math.max(40, h - padT - padB);
    var fontSize = narrow ? 10 : 11;

    ctx.clearRect(0, 0, w, h);
    ctx.textBaseline = 'middle';
    ctx.font = fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';

    ctx.fillStyle = 'rgba(10, 16, 32, 0.6)';
    ctx.fillRect(plotX, plotY, plotW, plotH);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.strokeRect(plotX + 0.5, plotY + 0.5, plotW - 1, plotH - 1);

    var i;
    for (i = 0; i <= 4; i++) {
      var gy = plotY + plotH - (i / 4) * plotH;
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.beginPath();
      ctx.moveTo(plotX, gy);
      ctx.lineTo(plotX + plotW, gy);
      ctx.stroke();
      ctx.fillStyle = '#6f82a6';
      ctx.textAlign = 'right';
      ctx.fillText((i / 4).toFixed(2), plotX - 5, gy);
    }
    for (i = 0; i <= 3; i++) {
      var gx = plotX + (i / 3) * plotW;
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.beginPath();
      ctx.moveTo(gx, plotY);
      ctx.lineTo(gx, plotY + plotH);
      ctx.stroke();
      ctx.fillStyle = '#6f82a6';
      ctx.textAlign = 'center';
      ctx.fillText((i * 30) + '°', gx, plotY + plotH + 12);
    }

    function plotCurve(fn, color, width, dash) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash || []);
      ctx.beginPath();
      var steps = 120;
      for (var k = 0; k <= steps; k++) {
        var deg = (k / steps) * 90;
        var v = fn(deg);
        var x = plotX + (deg / 90) * plotW;
        var y = plotY + plotH - T.clamp(v, 0, 1) * plotH;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    plotCurve(function (deg) { return Math.pow(Math.max(0, Math.cos(T.deg(deg))), n); }, '#ffb703', 2.2);
    plotCurve(function (deg) { return Math.pow(Math.max(0, Math.cos(T.deg(deg / 2))), n); }, '#4cc9f0', 2.2);
    if (show4x) {
      plotCurve(function (deg) { return Math.pow(Math.max(0, Math.cos(T.deg(deg / 2))), n * 4); }, '#3ddc97', 1.8, [5, 4]);
    }

    ctx.fillStyle = '#8fa3c7';
    ctx.textAlign = 'left';
    ctx.fillText('高光强度', plotX + 6, plotY + 12);
    ctx.textAlign = 'right';
    ctx.fillText('与反射方向的夹角 θ', plotX + plotW - 6, plotY + plotH + 24);
  }

  // ---------------------------------------------------------------------------
  // Demo E drawing — PBR parameter grid (roughness x metallic)
  // ---------------------------------------------------------------------------

  function drawPbrGrid(ctx, w, h, state) {
    var cols = 5;
    var rows = 4;
    var roughs = [0.05, 0.25, 0.5, 0.75, 1.0];
    var metals = [0, 0.33, 0.66, 1.0];
    var narrow = w < 520;
    var left = narrow ? 34 : 52;
    var top = narrow ? 22 : 28;
    var pad = narrow ? 8 : 12;
    var cellW = (w - left - pad) / cols;
    var cellH = (h - top - pad) / rows;
    var radius = Math.min(cellW, cellH) * 0.36;
    var fontSize = narrow ? 9 : 10.5;

    var az = T.deg(state.azimuth);
    var el = T.deg(35);
    var lx = Math.sin(az) * Math.cos(el);
    var ly = Math.sin(el);
    var lz = Math.cos(az) * Math.cos(el);

    // Linear base colour: warm copper / terracotta.
    var baseR = 0.78;
    var baseG = 0.52;
    var baseB = 0.32;
    var lightIntensity = 2.0;
    var ambient = 0.08;

    var off = document.createElement('canvas');
    off.width = Math.max(1, Math.round(w));
    off.height = Math.max(1, Math.round(h));
    var octx = off.getContext('2d');
    var img = octx.createImageData(off.width, off.height);
    var data = img.data;

    var c, r;
    for (r = 0; r < rows; r++) {
      var metallic = metals[r];
      for (c = 0; c < cols; c++) {
        var roughness = roughs[c];
        var cx = left + (c + 0.5) * cellW;
        var cy = top + (r + 0.5) * cellH;
        var x0 = Math.max(0, Math.floor(cx - radius));
        var x1 = Math.min(off.width - 1, Math.ceil(cx + radius));
        var y0 = Math.max(0, Math.floor(cy - radius));
        var y1 = Math.min(off.height - 1, Math.ceil(cy + radius));
        var alpha = Math.max(roughness * roughness, 1e-3);
        var a2 = alpha * alpha;
        var k = (roughness + 1) * (roughness + 1) / 8;
        var F0r = 0.04 + (baseR - 0.04) * metallic;
        var F0g = 0.04 + (baseG - 0.04) * metallic;
        var F0b = 0.04 + (baseB - 0.04) * metallic;
        var diffScale = (1 - metallic) / Math.PI;
        for (var py = y0; py <= y1; py++) {
          var ny = -(py + 0.5 - cy) / radius;
          for (var px = x0; px <= x1; px++) {
            var nx = (px + 0.5 - cx) / radius;
            var rr = nx * nx + ny * ny;
            if (rr > 1) continue;
            var nz = Math.sqrt(1 - rr);
            var NdotL = Math.max(nx * lx + ny * ly + nz * lz, 0);
            var NdotV = Math.max(nz, 1e-4);
            var hx = lx;
            var hy = ly;
            var hz = lz + 1;
            var hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
            hx /= hl;
            hy /= hl;
            hz /= hl;
            var NdotH = Math.max(nx * hx + ny * hy + nz * hz, 0);
            var VdotH = Math.max(hz, 0);
            var d = NdotH * NdotH * (a2 - 1) + 1;
            var D = a2 / Math.max(Math.PI * d * d, 1e-7);
            var G1v = NdotV / Math.max(NdotV * (1 - k) + k, 1e-7);
            var G1l = NdotL / Math.max(NdotL * (1 - k) + k, 1e-7);
            var G = G1v * G1l;
            var f5 = Math.pow(1 - VdotH, 5);
            var Fr = F0r + (1 - F0r) * f5;
            var Fg = F0g + (1 - F0g) * f5;
            var Fb = F0b + (1 - F0b) * f5;
            var specScale = (D * G) / Math.max(4 * NdotV * NdotL, 1e-4);
            var radiance = lightIntensity * NdotL;
            var cr, cg, cb;
            if (state.specOnly) {
              cr = specScale * Fr * radiance;
              cg = specScale * Fg * radiance;
              cb = specScale * Fb * radiance;
            } else {
              cr = ((1 - Fr) * baseR * diffScale + specScale * Fr) * radiance + baseR * (1 - metallic) * ambient + F0r * ambient * (1 - roughness);
              cg = ((1 - Fg) * baseG * diffScale + specScale * Fg) * radiance + baseG * (1 - metallic) * ambient + F0g * ambient * (1 - roughness);
              cb = ((1 - Fb) * baseB * diffScale + specScale * Fb) * radiance + baseB * (1 - metallic) * ambient + F0b * ambient * (1 - roughness);
            }
            cr = Math.pow(Math.min(1, Math.max(0, cr)), 1 / 2.2);
            cg = Math.pow(Math.min(1, Math.max(0, cg)), 1 / 2.2);
            cb = Math.pow(Math.min(1, Math.max(0, cb)), 1 / 2.2);
            var idx = (py * off.width + px) * 4;
            data[idx] = Math.round(cr * 255);
            data[idx + 1] = Math.round(cg * 255);
            data[idx + 2] = Math.round(cb * 255);
            data[idx + 3] = 255;
          }
        }
      }
    }
    octx.putImageData(img, 0, 0);

    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(off, 0, 0, w, h);

    ctx.textBaseline = 'middle';
    ctx.font = fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#8fa3c7';
    ctx.textAlign = 'center';
    for (c = 0; c < cols; c++) {
      ctx.fillText(roughs[c].toFixed(2), left + (c + 0.5) * cellW, top / 2);
    }
    ctx.textAlign = 'right';
    for (r = 0; r < rows; r++) {
      ctx.fillText(metals[r].toFixed(2), left - 6, top + (r + 0.5) * cellH);
    }
  }

  // ---------------------------------------------------------------------------
  // Chapter registration
  // ---------------------------------------------------------------------------

  T.registerChapter({
    id: 'lighting-math',
    num: '10',
    group: '渲染',
    title: '光照与颜色数学：法线、Lambert、Blinn-Phong 与 PBR',
    subtitle: '光照不是“魔法”，而是一串点积、幂运算和能量守恒。从 N·L 到 Cook-Torrance，一步步把公式变成画面。',

    render: function () {
      return (
        '<style>' +
        '#ch-lighting-math .ctl-toggle { flex-direction: row; }' +
        '@media (max-width: 640px) {' +
        '  #ch-lighting-math input[type="color"] { min-height: 34px; min-width: 56px; }' +
        '  #ch-lighting-math input[type="range"] { height: 34px; background: linear-gradient(90deg, var(--accent), var(--accent-2)) center / 100% 6px no-repeat; }' +
        '  #ch-lighting-math .diagram svg { min-width: 480px; }' +
        '  #ch-lighting-math .ctl-top { flex-wrap: wrap; }' +
        '  #ch-lighting-math .ctl-label { overflow-wrap: anywhere; }' +
        '}' +
        '</style>' +
        '<div class="prose">' +
        '<p>前面几章我们关心的是“几何怎么画到屏幕上”。从这一章开始，我们关心另一个问题：<strong>一个像素最终应该是什么颜色？</strong></p>' +
        '<p>光照不是魔法。GPU 在每个片元上做的事情，本质上就是几行向量点积、幂运算和乘法：法线决定表面朝向，点积算出“有多正对光源”，幂运算控制高光有多集中，最后再用一条曲线把结果压进显示器能显示的范围。这一章我们从法线开始，一步步推导出 <strong>Lambert</strong>（朗伯）漫反射、<strong>Blinn-Phong</strong>（布林-冯）高光、<strong>PBR</strong>（Physically Based Rendering，基于物理的渲染）的 <strong>Cook-Torrance</strong> 模型，最后补上线性空间、<strong>sRGB</strong>（standard RGB，标准红绿蓝色彩空间）和色调映射这最后一块拼图。</p>' +
        '<p>本章以<strong>行业标准</strong>为主线：WebGL 1.0 / WebGL 2.0 与 GLSL ES 1.00 / 3.00、WebGPU 与 WGSL 规范、标准 PBR（Cook-Torrance + GGX / Smith / Schlick）以及标准颜色科学（线性空间、sRGB、ACES）。<code>@rasenjs/gfx</code> 是这些标准的一种实现：每个概念我们会先讲标准定义和直觉，再说明“gfx 的实现是……”，并指向源码。gfx 的具体选择（例如半球环境光、3×3 PCF 阴影、默认的 1/1.15 gamma lift）会明确标注为实现细节，而不是普遍规则。</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">术语速查（先看这里）</div>' +
        '<p><strong>BRDF</strong>（Bidirectional Reflectance Distribution Function，双向反射分布函数）：描述“光从某个方向打进来，会往某个方向反射多少”的函数。<strong>Lambert</strong>：最基础的漫反射模型，亮度只跟 <code>N·L</code> 有关。<strong>Phong / Blinn-Phong</strong>：经典高光模型，用反射向量或半程向量算高光。<strong>PBR</strong>：基于物理的渲染，强调能量守恒和可测量参数。<strong>GGX</strong>（Trowbridge-Reitz）：一种微表面法线分布函数，控制高光瓣形状。<strong>Fresnel</strong>（菲涅尔）：反射率随视角变化的规律。<strong>IBL</strong>（Image-Based Lighting，基于图像的光照）：用环境贴图近似四面八方来的光。<strong>PCF</strong>（Percentage-Closer Filtering，百分比渐近过滤）：阴影边缘多次采样取平均，让阴影变柔和。<strong>ACES</strong>（Academy Color Encoding System）：电影行业常用的色调映射曲线。<strong>HDR</strong>（High Dynamic Range，高动态范围）：亮度可以超过 1 的颜色。</p>' +
        '</div>' +
        '</div>' +

        // ---- 1. Normals ----
        '<div class="prose">' +
        '<h3>1. 法线：表面朝向的“单位箭头”</h3>' +
        '<p><strong>法线（normal）</strong>是垂直于表面、指向外侧的向量。它回答一个问题：<em>这个点“朝哪边”？</em>光照计算里几乎所有量都和朝向有关——表面正对光源就亮，侧对就暗，背对就黑。</p>' +
        '<p>在球面上，法线有一个非常简单的性质：如果球心在原点、半径是 1，那么球面上任意一点的位置 <code>(x, y, z)</code> 本身就是它的法线。因为从球心指向该点的方向，正好垂直于球面。本章的 WebGL 演示就是用这个性质生成球体法线的。</p>' +
        '<p>法线必须是<strong>单位向量</strong>（长度为 1）。原因藏在点积公式里：</p>' +
        '<div class="formula">' +
        '  <span class="hl">a · b</span> = |a| |b| cos θ<br>' +
        '  当 |N| = |L| = 1 时：<span class="hl">N · L</span> = cos θ' +
        '</div>' +
        '<p>点积衡量两个向量的“同向程度”。只有两个向量都是单位向量时，点积才恰好等于夹角的余弦值 <code>cos θ</code>，范围落在 <code>[-1, 1]</code>。如果法线长度是 2，点积结果就会翻倍，光照强度会莫名其妙地变亮；如果长度是 0.5，就会变暗。所以片元着色器里几乎总会看到 <code>normalize(v_normal)</code>——即使顶点法线已经归一化，插值之后长度也会略微偏离 1，必须重新归一化。</p>' +
        '</div>' +
        NORMAL_DIAGRAM +
        '<div class="prose">' +
        '<h4>法线在哪个空间？</h4>' +
        '<p>做点积之前，所有向量必须在<strong>同一个坐标空间</strong>里。标准做法是选一个统一空间（世界空间、视图空间或切线空间都可以），把法线、光源方向、视线方向都变换到那里再计算。本章和 gfx 的默认着色器都选择世界空间：顶点着色器把世界坐标写进 <code>v_worldPos</code>，把世界空间法线写进 <code>v_normal</code>，片元着色器直接对它们做点积。</p>' +
        '<p>但法线不能像普通顶点那样直接用模型矩阵变换。想象一个球被非均匀缩放压扁：表面的切线跟着缩放，法线却必须保持垂直于新的表面，方向会发生变化。数学上正确的变换是<strong>逆转置矩阵</strong> <code>(M⁻¹)ᵀ</code>（法线矩阵）。<strong>gfx 的实现：</strong>gfx 的 PBR 顶点着色器（<code>materials/pbr.ts</code> 的 <code>PBR_VERTEX_SHADER</code>）正是用 <code>mat3 normalMatrix = transpose(inverse(mat3(u_model)))</code> 变换法线，非均匀缩放也正确；WGSL 版本用等价的 <code>pbrNormalMatrix()</code>（手写代数余子式 + 行列式求逆转置）。</p>' +
        '</div>' +
        T.code(PBR_VERTEX_EXCERPT, {
          file: 'packages/gfx/src/materials/pbr.ts',
          lines: '102-115',
          title: '法线变换',
        }) +
        '<div class="prose">' +
        '<h4>平面着色 vs 平滑着色</h4>' +
        '<p>法线存在哪里，决定了表面看起来是“有棱角”还是“光滑”：</p>' +
        '<ul>' +
        '<li><strong>平面着色（flat shading）</strong>：每个三角形只有一个面法线，整个三角形用同一个朝向算光照，所以能清楚看到一个个平面。</li>' +
        '<li><strong>平滑着色（smooth shading）</strong>：每个顶点存自己的法线，光栅化时在三角形内部插值，片元着色器再归一化。相邻三角形共享顶点法线，光照过渡连续，看起来就是光滑曲面。</li>' +
        '</ul>' +
        '<p>本章演示里的 UV 球就是平滑着色：32×24 个网格共享顶点法线，所以即使三角形是平的，光照看起来仍然是圆的。</p>' +
        '</div>' +
        SHADING_DIAGRAM +

        // ---- 2. Lambert ----
        '<div class="prose">' +
        '<h3>2. Lambert 漫反射：N·L 就是 cos θ</h3>' +
        '<p>先看最基础的一种光：<strong>漫反射（diffuse）</strong>。粗糙表面（比如粉笔、木头、石头）会把入射光向各个方向均匀散射，所以从任何角度看亮度都差不多，只取决于表面有多正对光源。</p>' +
        '<p>直觉上：一束平行光打在表面上，表面越“正对”光源，单位面积接收到的光越多；表面越倾斜，同一束光摊在更大的面积上，单位面积分到的能量就越少。这个“倾斜折扣”正好是 <code>cos θ</code>，而 <code>cos θ</code> 就是单位法线和单位光源方向的点积 <code>N·L</code>。</p>' +
        '<div class="formula">' +
        '  <span class="hl">N · L</span> = cos θ　（θ 是法线与光源方向的夹角）<br>' +
        '  <span class="hl2">diffuse</span> = albedo × lightColor × intensity × max(N · L, 0)' +
        '</div>' +
        '<p>拖动下面的角度滑块：同一束平行光斜着照到表面上，光斑面积按 <code>1/cos θ</code> 变大，单位面积分到的能量按 <code>cos θ</code> 下降。右侧曲线就是 <code>N·L = cos θ</code>。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>N·L 与余弦衰减：为什么斜着照更暗</h3><span class="demo-hint">Canvas 2D · 拖动角度</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch10-ndotl-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>同一束光斜着照，光斑面积按 1/cos θ 变大，单位面积亮度按 cos θ 下降</span></div>' +
        '</div>' +
        '<div class="controls" id="ch10-ndotl-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch10-ndotl-readout"></div>' +
        '</div>' +
        '<div class="prose">' +
        '<p>几个细节：</p>' +
        '<ul>' +
        '<li><strong>为什么要 <code>max(0, ...)</code></strong>：当 <code>N·L &lt; 0</code> 时，表面背对光源，物理上接收不到直射光。如果不截断，背光面会被“负光照亮”，出现奇怪的黑色或颜色反转。</li>' +
        '<li><strong>albedo（反照率）</strong>：表面本身的颜色，表示它反射多少比例的红、绿、蓝光。白色表面 albedo 接近 1，黑色表面接近 0。</li>' +
        '<li><strong>lightColor × intensity</strong>：光源的颜色和强度。把三者相乘，就是“表面颜色 × 光源颜色 × 入射角度折扣”。</li>' +
        '<li><strong>环境光（ambient）</strong>：真实场景里还有无数次反弹的间接光。最简单的近似是加一个常数 <code>ambient × albedo</code>，它不依赖 <code>N·L</code>，所以背光面不会全黑。</li>' +
        '</ul>' +
        '<p>标准 Lambert 漫反射的 BRDF 是 <code>albedo / π</code>（除以 π 是为了能量守恒，见第 4 节 PBR）；经典实时渲染里常把 <code>1/π</code> 吸收进光强，写成 <code>albedo × max(N·L, 0)</code>，本章演示和 gfx 的默认着色器都采用这种简化形式。</p>' +
        '<p><strong>gfx 的实现：</strong>gfx 的默认片元着色器（<code>DEFAULT_FRAGMENT_SHADER</code>）在 Lambert 漫反射之外，还加了<strong>半球环境光</strong>（朝上偏天空色、朝下偏地面色）和<strong>方向光阴影</strong>（3×3 PCF 采样；阴影只遮挡太阳光，不遮挡环境光）。这些是 gfx 的实现选择，不是 Lambert 模型本身的一部分。注意它把光照<strong>乘在 <code>color</code> 上</strong>——这里的 <code>color</code> 已经包含了顶点色和贴图颜色，也就是 albedo：</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：插值并归一化后的法线 <code>n</code>、光源方向 <code>l</code>、半球环境光颜色 <code>u_ground</code> / <code>u_ambient</code>、太阳强度 <code>u_sun</code>、阴影系数 <code>shadowFactor</code>。<strong>步骤</strong>：① <code>dot(n, l)</code> 算 <code>N·L</code> 并截断到 0；② 用 <code>n.y</code> 在天空色和地面色之间插值得到半球环境光；③ 把“环境光 + 太阳光 × N·L × 阴影”乘到已有的 <code>color</code>（albedo）上。<strong>输出</strong>：带光照和阴影的片元颜色。</p>' +
        '</div>' +
        '</div>' +
        T.code(DEFAULT_LIGHTING_EXCERPT, {
          file: 'packages/gfx/src/renderer/gl/shader.ts',
          lines: '299-308',
          title: 'gfx 默认着色器的光照块（实现）',
        }) +
        '<div class="prose">' +
        '<p>其中 <code>hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y)</code> 是 gfx 的半球环境光实现：朝上的面（<code>n.y = 1</code>）偏天空色 <code>u_ambient</code>，朝下的面（<code>n.y = -1</code>）偏地面反弹色 <code>u_ground</code>。当 <code>u_ground == u_ambient</code> 时，它就退化成普通的常数环境光。</p>' +
        '<p><strong>gfx 的实现（材质光照统一）：</strong>供自定义材质粘贴的 <code>SCENE_LIGHTING_GLSL</code>（<code>materials/scene.ts</code>）现已改为与批处理着色器相同的公式：<code>hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y)</code>、<code>albedo * (hemi + u_sun * diff)</code>，不再是最早期写死的 <code>u_ambient + 0.8 * diff</code>。WGSL 的 <code>SCENE_LIGHTING_WGSL</code> 是同一公式的对应版本。</p>' +
        '<p><strong>gfx 的实现（WebGPU 批处理路径）：</strong><code>renderer/gpu/shaders.ts</code> 的 <code>DEFAULT_FRAGMENT_WGSL</code> 也计算同样的半球环境光（<code>mix(u.ground, u.ambient, 0.5 + 0.5 * n.y)</code>）并乘 <code>u.sun * diff * shadowFactor</code>；阴影用 r32float 阴影贴图的 3×3 <code>textureLoad</code> 采样，结果与 GL 路径一致。</p>' +
        '<p>阴影部分同样是 gfx 的实现细节：标准阴影映射只对阴影贴图做一次深度比较，gfx 用 <strong>3×3 PCF（Percentage-Closer Filtering，百分比渐近过滤）</strong>采样 9 次取平均，让阴影边缘稍微柔和。这里有两个常见术语：<strong>shadow acne</strong>（阴影痤疮，表面自己遮挡自己产生的条纹噪点）和 <strong>bias</strong>（偏移量，比较深度时给当前深度减掉一个小量，避免表面和阴影贴图精度打架）。代码注释里提到的 <strong>MSAA</strong>（Multisample Anti-Aliasing，多重采样抗锯齿）是一种让几何边缘更平滑的技术；阴影采样太贵会让它不可用。</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：当前片元在阴影贴图里的 UV 和深度 <code>uvz</code>、阴影贴图 <code>u_shadowMap</code>、偏移 <code>bias</code>。<strong>步骤</strong>：① 以当前 UV 为中心，在 3×3 的 9 个位置各采样一次阴影贴图深度；② 每个采样点如果比“当前深度 − bias”更远，说明被挡住记 0，否则记 1；③ 9 个结果取平均得到 <code>shadowFactor</code>（0 = 全阴影，1 = 全亮）。<strong>输出</strong>：柔和的阴影系数，乘到太阳光上。</p>' +
        '</div>' +
        '</div>' +
        T.code(SHADOW_PCF_EXCERPT, {
          file: 'packages/gfx/src/renderer/gl/shader.ts',
          lines: '284-295',
          title: 'gfx 的 3×3 PCF 阴影采样（实现）',
        }) +
        '<div class="prose">' +
        '<p><strong>gfx 的实现（材质阴影）：</strong>gfx 还把这套 3×3 PCF 封装成 <code>SCENE_SHADOW_GLSL</code>（<code>materials/scene.ts</code>，GLSL ES 3.00 / WebGL2），供自定义材质直接粘贴。GL 材质 pass 会为声明了这些 uniform 的材质自动填充 <code>u_shadowMap</code>（WebGL2 绑定到纹理单元 15）、<code>u_shadowMatrix</code>、<code>u_useShadow</code>（默认按 <code>bool</code>/<code>int</code> 上传，声明为 <code>float</code> 时改用 <code>uniform1f</code>）和 <code>u_shadowMapSize</code>；材质 draw 通过 <code>castShadow: true</code> 加入阴影 pass。阴影贴图默认 2048×2048，可用 <code>setShadowMapSize</code> 在 256–4096 之间调整；<code>SCENE_SHADOW_GLSL</code> 的采样间距用 <code>8.0 / max(u_shadowMapSize.x, 1.0)</code> 按当前尺寸自适应（始终覆盖 8 个 texel），批处理着色器 <code>DEFAULT_FRAGMENT_SHADER</code> 仍按默认 2048 写死为 <code>8.0 / 2048.0</code>。阴影贴图默认隔帧更新，<code>shadowEveryFrame: true</code>（或 <code>setShadowUpdateEveryFrame(true)</code>）可改为每帧更新。</p>' +
        '<p><strong>gfx 的实现（WebGPU 阴影约定）：</strong>WebGPU 后端的阴影贴图（<code>renderer/gpu/shadow.ts</code>）把深度写进 <code>r32float</code> 颜色目标；顶点着色器翻转裁剪空间 Y（使 uv 与 GL 的 FBO 约定一致），并把光矩阵的 NDC z 从 GL 的 [-1, 1] 重映射到 WebGPU 的 [0, 1]（<code>p.z * 0.5 + p.w * 0.5</code>），这样主 pass 用同一个 <code>ndc * 0.5 + 0.5</code> 采样和深度比较，两个后端的阴影结果一致。</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：世界坐标 <code>worldPos</code>、阴影矩阵 <code>u_shadowMatrix</code>、阴影贴图。<strong>步骤</strong>：① 用阴影矩阵把世界坐标变到光源的裁剪空间，除以 <code>w</code> 得到 NDC，再映射到 <code>[0, 1]</code> 的 <code>uvz</code>；② 超出阴影贴图范围就返回 1（不遮挡）；③ 用 <code>uvz.z</code> 作为当前深度，在 3×3 邻域采样阴影贴图并比较，平均得到阴影系数。<strong>输出</strong>：0 到 1 的阴影系数。</p>' +
        '</div>' +
        '</div>' +
        T.code(SCENE_SHADOW_EXCERPT, {
          file: 'packages/gfx/src/materials/scene.ts',
          lines: '145-170',
          title: 'gfx 的材质阴影片段 SCENE_SHADOW_GLSL（实现）',
        }) +

        '<div class="prose">' +
        '<h3>动手：PCF 阴影——9 次采样怎么把硬边变软？</h3>' +
        '<p>下面把阴影贴图的一条深度边缘画出来：左边亮、右边暗。当前片元落在边缘附近，3×3 的 9 个采样点各自比较“阴影贴图深度 &lt; 当前深度 − bias”，被挡住记 0、没被挡住记 1，平均后就是阴影系数。拖动 <code>bias</code> 和采样间距，或打开“自动移动片元”，观察阴影系数如何从 0 平滑过渡到 1。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>PCF 阴影：3×3 采样与 bias</h3><span class="demo-hint">Canvas 2D · 9 次深度比较</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch10-pcf-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>左：阴影贴图深度边缘与 3×3 采样点 · 右：9 个采样结果与平均阴影系数</span><span id="ch10-pcf-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch10-pcf-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch10-pcf-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>本章的 WebGL 演示为了聚焦光照模型，没有实现阴影；演示把颜色选择器的 sRGB 值解码到线性空间，输出时用 gamma 2.2 近似编码（标准 sRGB 分段曲线见第 5 节）。</p>' +
        '</div>' +

        // ---- Demo A ----
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>光照实验室：球体 + 地面</h3><span class="demo-hint">WebGL · 拖动画面移动光源</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch10-light-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>拖动画面改变光源方向 · 球体法线 = 归一化位置</span><span id="ch10-light-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch10-light-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch10-light-readout"></div>' +
        '</div>' +
        '<div class="formula" id="ch10-light-formula"></div>' +

        // ---- 3. Specular ----
        '<div class="prose">' +
        '<h3>3. 高光：Phong 与 Blinn-Phong</h3>' +
        '<p>漫反射只描述了粗糙散射。光滑表面（金属、塑料、水面）还会在反射方向附近出现一块明亮的高光。高光的直觉是：<strong>视线越接近反射光的方向，看到的高光越亮</strong>。</p>' +
        '</div>' +
        SPECULAR_DIAGRAM +
        '<div class="prose">' +
        '<h4>Phong：先算反射向量</h4>' +
        '<p>Phong 模型先根据法线把入射光方向反射出去：</p>' +
        '<div class="formula">' +
        '  <span class="hl">R</span> = reflect(−L, N) = 2(N · L)N − L<br>' +
        '  <span class="hl2">specular</span> = pow(max(R · V, 0), shininess) × lightColor × intensity' +
        '</div>' +
        '<p>其中 <code>L</code> 指向光源，<code>−L</code> 是入射方向，<code>V</code> 指向相机。当 <code>R</code> 和 <code>V</code> 重合时 <code>R·V = 1</code>，高光最亮；偏离时按 <code>shininess</code> 次幂迅速衰减。指数越大，高光越小越锐利。</p>' +
        '<h4>Blinn-Phong：用半程向量偷个懒</h4>' +
        '<p>Blinn-Phong 不直接算反射向量，而是取光源方向和视线方向的角平分线，叫<strong>半程向量（half vector）</strong>：</p>' +
        '<div class="formula">' +
        '  <span class="hl">H</span> = normalize(L + V)<br>' +
        '  <span class="hl2">specular</span> = pow(max(N · H, 0), shininess) × lightColor × intensity' +
        '</div>' +
        '<p>直觉：当法线 <code>N</code> 正好指向 <code>L</code> 和 <code>V</code> 的中间时，<code>N·H = 1</code>，高光最强。数学上 <code>N·H</code> 和 <code>R·V</code> 非常接近，但 Blinn-Phong 少算一次反射，而且高光形状更稳定——Phong 在掠射角（视线几乎平行表面）时高光会变形，Blinn-Phong 不会。</p>' +
        '<p>两者还有一个实用差别：相同 <code>shininess</code> 下，Blinn-Phong 的高光更宽。想要接近 Phong 的视觉宽度，通常把 Blinn-Phong 的指数取成 Phong 的 4 倍左右。</p>' +
        '<p>下面的曲线把“视线偏离反射方向的角度”记为 θ：Phong 的高光是 <code>cos^n θ</code>，Blinn-Phong 的高光是 <code>cos^n(θ/2)</code>（因为半程向量只转了一半角度）。拖动 <code>shininess</code>，对比三条曲线的半高宽。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>高光瓣：Phong vs Blinn-Phong</h3><span class="demo-hint">Canvas 2D · 拖动 shininess</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch10-spec-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>横轴：视线偏离反射方向的角度 θ · 纵轴：高光强度（归一化）</span></div>' +
        '</div>' +
        '<div class="controls" id="ch10-spec-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch10-spec-readout"></div>' +
        '</div>' +
        '<div class="prose">' +
        '<div class="callout warn">' +
        '<div class="callout-title">Blinn-Phong 不守恒能量</div>' +
        '<p>在 Blinn-Phong 里，<code>diffuse + specular</code> 可以轻松超过 1：高光是额外“加”上去的，不是从漫反射里“挪”出来的。粗糙度变化时高光总能量也会变。这正是 PBR 要解决的问题。</p>' +
        '</div>' +
        '<p>回到上面的<strong>光照实验室</strong>：把“光照模型”切到 <code>Phong</code> 或 <code>Blinn-Phong</code>，拖动 <code>shininess</code> 滑块，观察高光如何收缩；再切换“显示 N·L”，看看漫反射项本身长什么样。</p>' +
        '<p>需要区分的是：Phong / Blinn-Phong 是经典的光照模型；<strong>gfx 的实现</strong>里，默认着色器只实现了 Lambert 漫反射，没有高光项，高光由 PBR 材质（<code>materials/pbr.ts</code>）的 Cook-Torrance 镜面项提供。</p>' +
        '</div>' +

        // ---- 4. PBR ----
        '<div class="prose">' +
        '<h3>4. PBR：Cook-Torrance 微表面模型</h3>' +
        '<p>PBR（Physically Based Rendering，基于物理的渲染）不是某一个公式，而是一套约束：<strong>能量守恒</strong>、<strong>基于微表面</strong>、<strong>用可测量的材质参数</strong>。它把表面看成无数微小的镜面（microfacet），每个微面都有自己的朝向。粗糙度描述这些微面法线的分布：越粗糙，分布越散，高光越宽越暗；越光滑，分布越集中，高光越窄越亮。</p>' +
        '<p>Cook-Torrance 把 BRDF（Bidirectional Reflectance Distribution Function，双向反射分布函数）拆成漫反射和镜面反射两部分：</p>' +
        '<div class="formula">' +
        '  <span class="hl">f</span> = diffuse + specular<br>' +
        '  <span class="hl2">kD</span> = (1 − F) × (1 − metallic)，<span class="hl2">diffuse</span> = kD × albedo / π<br>' +
        '  <span class="hl2">specular</span> = D × G × F / (4 × (N·V) × (N·L))' +
        '</div>' +
        '<p>镜面项里的 <code>D</code>、<code>G</code>、<code>F</code> 分别回答三个问题：</p>' +
        '<div class="grid-3">' +
        '<div class="card"><div class="card-tag">D · 法线分布</div><h4>GGX / Trowbridge-Reitz</h4><p><strong>GGX</strong>（Trowbridge-Reitz）是一种微表面法线分布函数：有多少微面的法线正好指向半程向量 H？roughness 先平方成 α，α 越小，峰越尖。</p></div>' +
        '<div class="card"><div class="card-tag">G · 几何遮蔽</div><h4>Smith + Schlick-GGX</h4><p><strong>Smith</strong> 几何项描述微面之间互相遮挡（shadowing）和自遮挡（masking）的比例，避免掠射角能量爆炸；<strong>Schlick-GGX</strong> 是它的常用近似。</p></div>' +
        '<div class="card"><div class="card-tag">F · 菲涅尔</div><h4>Schlick 近似</h4><p><strong>Fresnel</strong>（菲涅尔）描述反射率随视角变化：视线越接近掠射角，反射越强，所有材质边缘都会趋向镜面。<strong>Schlick</strong> 是它的五次幂近似。</p></div>' +
        '</div>' +
        '<div class="formula">' +
        '  <span class="hl">D</span> = α² / (π × ((N·H)²(α² − 1) + 1)²)　，α = roughness²<br>' +
        '  <span class="hl">G</span> = G₁(N·V, k) × G₁(N·L, k)　，G₁(x, k) = x / (x(1 − k) + k)，k = (roughness + 1)² / 8<br>' +
        '  <span class="hl">F</span> = F0 + (1 − F0)(1 − V·H)⁵' +
        '</div>' +
        '</div>' +
        BRDF_LOBES_DIAGRAM +
        '<div class="prose">' +
        '<p><strong>F0</strong> 是垂直入射时的反射率（<code>F0</code> 读作 “F-zero”）。电介质（塑料、木头、石头）大约 0.04（对应 <strong>IOR</strong>，Index of Refraction，折射率 ≈ 1.5）；金属的 F0 就是它自己的 albedo——所以金属没有漫反射，只有带颜色的镜面反射。gfx 的 PBR 着色器用一行 <code>mix(vec3(0.04), baseColor, metallic)</code> 在两者之间插值。</p>' +
        '<p>Smith 几何项的 <code>k</code> 有多种常见重映射（例如 <code>k = (roughness + 1)² / 8</code> 或 <code>k = α / 2</code>）；gfx 采用直射光形式 <code>k = (roughness + 1)² / 8</code>（three.js / glTF 直射光形式；早期版本用过 <code>α / 2</code>，现已统一）。这些变体都来自同一套微表面理论，只是对几何项的近似不同。</p>' +
        '<p><strong>能量守恒</strong>体现在两处：漫反射用 <code>kD = (1 − F) × (1 − metallic)</code>，既扣掉被镜面反射走的能量，也让金属不参与漫反射；漫反射除以 <code>π</code>，保证它在整个半球上的积分等于 albedo。粗糙度增加时，D 的峰变宽变矮，高光总能量大致不变，只是摊得更开。</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：<code>NdotH</code>（法线与半程向量的点积）、<code>NdotX</code>（法线与视线或光源方向的点积）、<code>VdotH</code>（视线与半程向量的点积）、<code>alpha</code>（roughness²）、<code>F0</code>（垂直入射反射率）。<strong>步骤</strong>：① <code>distributionGGX</code> 算 D：α 越小，<code>NdotH</code> 接近 1 时峰越尖；② <code>geometrySchlickGGX</code> 算单侧几何遮蔽，两个方向相乘得到 G；③ <code>fresnelSchlick</code> 用 <code>(1 − VdotH)⁵</code> 让反射率随视角趋向 1。<strong>输出</strong>：D、G、F 三个标量/向量，交给主循环组合成镜面项。</p>' +
        '</div>' +
        '</div>' +
        T.code(PBR_BRDF_EXCERPT, {
          file: 'packages/gfx/src/materials/pbr.ts',
          lines: '142-162',
          title: 'D / G / F 三个函数',
        }) +
        '<div class="prose">' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：法线 <code>N</code>、光源方向 <code>L</code>、视线方向 <code>V</code>、材质参数 <code>u_roughness</code> / <code>u_metallic</code> / <code>u_baseColor</code>。<strong>步骤</strong>：① 先做双面法线修正（<code>dot(N, V) &lt; 0</code> 时翻转 <code>N</code>），再用带长度下限保护的 <code>H = (V + L) / max(length(V + L), 1e-5)</code> 和四个点积 <code>NdotL</code> / <code>NdotV</code> / <code>NdotH</code> / <code>VdotH</code>；② 把 <code>metallic</code> / <code>roughness</code> 截断到 [0, 1]，感知粗糙度平方成 <code>alpha</code>，<code>F0 = mix(0.04, baseColor, metallic)</code>，<code>k = (roughness + 1)² / 8</code>；③ 调用 D / G / F 三个函数，组合成 <code>specular = D·G·F / (4·NdotV·NdotL)</code>；④ 漫反射 <code>kD = (1 − F)(1 − metallic)</code>，<code>diffuse = kD × baseColor / π</code>；⑤ 两者相加乘上光源辐射度 <code>radiance</code>，再加上常数 ambient 的漫反射/镜面占位项。<strong>输出</strong>：这个片元的 PBR 颜色。</p>' +
        '</div>' +
        '</div>' +
        T.code(PBR_MAIN_EXCERPT, {
          file: 'packages/gfx/src/materials/pbr.ts',
          lines: '165-207',
          title: 'Cook-Torrance 主循环',
        }) +

        '<div class="prose">' +
        '<h3>动手：BRDF 高光瓣——roughness 怎么改变 D / G / F？</h3>' +
        '<p>下面把 Cook-Torrance 的镜面项画成极坐标高光瓣：半径越大表示该方向反射越强。拖动 <code>roughness</code> 看高光瓣如何从“又尖又亮”变成“又宽又暗”；拖动 <code>metallic</code> 看 F0 如何从 0.04 变成材质颜色；拖动“观察角”看当前方向上的 D、G、F 三个值。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>BRDF 高光瓣：D · G · F 拆解</h3><span class="demo-hint">Canvas 2D · 极坐标高光瓣</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch10-brdf-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>左：镜面高光瓣（极坐标）· 右：D / G / F 随角度变化</span><span id="ch10-brdf-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch10-brdf-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch10-brdf-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：Fresnel 曲线——为什么边缘总是更亮？</h3>' +
        '<p>Fresnel 公式 <code>F(θ) = F0 + (1 − F0)(1 − cos θ)⁵</code> 描述“视线越斜，反射越强”。正对表面（θ = 0°）时反射率就是 F0；掠射（θ → 90°）时所有材质都趋向 100% 反射。拖动 <code>F0</code> 在电介质（0.04）和金属（0.6~1.0）之间切换，或打开“自动扫描视角”，观察曲线和当前反射率。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>Fresnel 曲线：F0 与视角的关系</h3><span class="demo-hint">Canvas 2D · 自动扫描视角</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch10-fresnel-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>横轴：视角 θ（0° 正对 → 90° 掠射）· 纵轴：反射率 F</span><span id="ch10-fresnel-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch10-fresnel-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch10-fresnel-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h4>metallic / roughness 工作流</h4>' +
        '<p>PBR 把材质参数压缩成两个直观的滑块：</p>' +
        '<ul>' +
        '<li><strong>metallic</strong>：0 是电介质（塑料、木头、石头），1 是金属（金、铜、铁）。中间值用于过渡，比如生锈的金属、沾了泥的金属。</li>' +
        '<li><strong>roughness</strong>：0 是镜面，1 是完全粗糙。它控制微表面法线的分布宽度，而不是直接控制“亮度”。</li>' +
        '</ul>' +
        '<p>下面这张参数网格用同一套 Cook-Torrance 公式渲染：横轴是 roughness，纵轴是 metallic。观察高光如何随 roughness 变宽变暗，以及 metallic 从 0 到 1 时漫反射如何消失、镜面反射如何带上材质颜色。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>PBR 参数网格：roughness × metallic</h3><span class="demo-hint">Canvas 2D · 同一套 Cook-Torrance</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch10-pbr-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>横轴 roughness 0.05 → 1.00 · 纵轴 metallic 0 → 1 · 同一光源与视角</span></div>' +
        '</div>' +
        '<div class="controls" id="ch10-pbr-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch10-pbr-readout"></div>' +
        '</div>' +
        '<div class="prose">' +
        '<p>标准 PBR 通常假设单面表面；双面渲染时，常见做法是在片元着色器里根据 <code>dot(N, V) &lt; 0</code> 翻转法线。<strong>gfx 的实现</strong>就是这样处理的，这样薄几何体（平面、叶子、披风）从背面看不会全黑。</p>' +
        '<p><strong>gfx 的实现（材质 pass 的内置 uniform）：</strong>GL 材质 pass 会为每个材质自动填充 <code>MATERIAL_BUILTIN_UNIFORMS</code> 里的内置 uniform（<code>u_viewProj</code>、<code>u_view</code>、<code>u_projection</code>、<code>u_model</code>、<code>u_lightDir</code>、<code>u_ambient</code>、<code>u_ground</code>、<code>u_sun</code>、<code>u_fogColor</code>、<code>u_fogDensity</code>、<code>u_useFog</code>、<code>u_fogPost</code>、<code>u_srgbOut</code>、<code>u_cameraPos</code>、<code>u_useTonemap</code>、<code>u_skipTonemap</code>），以及材质声明了的阴影 uniform（<code>u_shadowMap</code>、<code>u_shadowMatrix</code>、<code>u_useShadow</code>、<code>u_shadowMapSize</code>，见 <code>SCENE_SHADOW_GLSL</code>）。<code>PBR_FRAGMENT_SHADER</code> 的默认输出版把颜色交给 <code>sceneOutput(color, v_fogDepth)</code>（<code>SCENE_OUTPUT_GLSL</code>：雾、按 <code>u_useTonemap</code> 的 ACES / none / 线性 HDR、sRGB 或 1/1.15 编码），所以会用到这些输出 uniform；<code>PBR_FRAGMENT_SHADER_LINEAR</code>（以及 <code>PBR_WGSL</code>）不接输出尾，供后处理管线自行做色调映射。PBR 直接光照本身用到 <code>u_lightDir</code>、<code>u_lightColor</code>、<code>u_ambient</code>、<code>u_cameraPos</code> 和材质参数（<code>u_lightColor</code> 属于材质自己的 uniform，不在内置列表里），没有采样阴影贴图。</p>' +
        '<h4>环境光与 IBL</h4>' +
        '<p>单方向光只能照亮朝向光源的部分。真实环境光来自四面八方，标准 PBR 通常用<strong>基于图像的光照（IBL，Image-Based Lighting）</strong>来近似，常见的是 <strong>split-sum</strong>（拆分求和）近似：漫反射查一张辐照度贴图，镜面反射按粗糙度查预过滤环境贴图，再乘一张 <strong>BRDF LUT</strong>（Look-Up Table，查找表，把预计算好的结果存成一张纹理直接查）。<strong>gfx 的实现</strong>目前用一个常数 <code>u_ambient</code> 加一个随粗糙度衰减的镜面项作为占位，源码注释里也写明了：把这两行换成真正的预过滤环境查找，是自然的下一步，上面的 BRDF 一行都不用改。</p>' +
        '<p>回到<strong>光照实验室</strong>：把模式切到 <code>PBR</code>，拖动 <code>roughness</code> 和 <code>metallic</code>。注意 PBR 的漫反射除以了 <code>π</code>，所以同样的光强下它比 Blinn-Phong 暗——把光强调到约 <code>3.14</code>，漫反射就能和 Blinn-Phong 对上。</p>' +
        '</div>' +

        // ---- Three-version lighting shader ----
        '<div class="prose">' +
        '<h4>三种图形 API 的光照着色器</h4>' +
        '<p>把 Lambert 漫反射、Blinn-Phong / Phong 高光和 Cook-Torrance PBR 合在一起，就是本章演示使用的光照着色器。下面给出 WebGPU（WGSL）、WebGL2（GLSL ES 3.00）和 WebGL1（GLSL ES 1.00）三个等价版本，它们都遵循各自规范的标准写法；<strong>实时演示运行的是 WebGL1 · GLSL ES 1.00 版本</strong>（同一份源码在 WebGL2 上下文里也能运行）。</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：顶点位置 / 法线、<code>u_model</code> / <code>u_viewProj</code> 矩阵、光源方向与颜色、材质参数（albedo / roughness / metallic / shininess）和模式开关 <code>u_mode</code>。<strong>步骤</strong>：① 顶点着色器把顶点变到世界空间和裁剪空间，法线变到世界空间；② 片元着色器算 <code>N</code> / <code>L</code> / <code>V</code> 和 <code>N·L</code>；③ 按 <code>u_mode</code> 分支：0 = Blinn-Phong，1 = Phong，2 = PBR（调用 D / G / F 三个函数）；④ 最后做 gamma 2.2 编码。<strong>输出</strong>：<code>fragColor</code> / <code>gl_FragColor</code> / <code>@location(0)</code> 颜色。</p>' +
        '</div>' +
        '</div>' +
        T.shaderTabs({
          title: '光照着色器：Lambert + Blinn-Phong / Phong + PBR',
          file: 'examples/gfx-tutorial/src/chapters/10-lighting-math.js',
          webgpu: LIGHTING_WGSL,
          webgl2: LIGHTING_GLSL3,
          webgl1: LIGHTING_GLSL1,
          note:
            '<strong>实时演示使用 WebGL1 · GLSL ES 1.00 版本</strong>（同一份源码在 WebGL2 上下文里也能运行）。三个版本数学等价：Lambert 漫反射 + Blinn-Phong / Phong 高光 + Cook-Torrance PBR，通过 <code>u_mode</code> 切换（0 = Blinn-Phong，1 = Phong，2 = PBR）；PBR 分支与 gfx 的 <code>pbr.ts</code> 一致（双面法线翻转、带长度下限的 <code>V + L</code>、<code>k = (roughness + 1)² / 8</code>、<code>kD = (1 − F)(1 − metallic)</code>）。演示里的法线变换用 <code>mat3(u_model)</code> / <code>u.model * vec4(normal, 0)</code>（适用于旋转 + 均匀缩放）；gfx 的 PBR 着色器用逆转置矩阵 <code>transpose(inverse(mat3(u_model)))</code>（GLSL ES 3.00）和 <code>pbrNormalMatrix()</code>（WGSL），非均匀缩放也正确。<br>' +
            '<strong>WebGPU 差异：</strong>WGSL 没有 <code>gl_FragColor</code>，片元入口返回 <code>@location(0) vec4&lt;f32&gt;</code>；uniform 缓冲按 16 字节对齐，这里把标量打包进 <code>vec4</code> 的 <code>.w</code> 分量（<code>lightColor.a</code> = 光强，<code>albedo.a</code> = 环境光，<code>params</code> = shininess/roughness/metallic/mode，<code>flags</code> = showNdotL/useAmbient/useDiffuse/useSpecular），通过 <code>@group(0) @binding(0)</code> 绑定；顶点属性与 varying 用 <code>@location(n)</code> 对应。本着色器不采样纹理，因此不涉及 sampler 和纹理坐标原点。<br>' +
            '<strong>NDC z 范围：</strong>WebGL / OpenGL 的 NDC z 是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>；着色器本身只做 <code>projection * view * position</code>，差异由投影矩阵承担（gfx 的 GL 后端使用 <code>[-1, 1]</code>，WebGPU 后端会做相应适配）。<br>' +
            '<strong>WebGL2 / WebGL1 差异：</strong>WebGL2 版本用 <code>#version 300 es</code>、<code>in/out</code> 和 <code>fragColor</code>，使用独立 uniform（也可以用 std140 UBO，但本示例不需要）；WebGL1 版本用 <code>attribute/varying</code> 和 <code>gl_FragColor</code>，没有 UBO，属性位置由宿主通过 <code>getAttribLocation</code> / <code>bindAttribLocation</code> 绑定。本效果不需要纹理数组、<code>texelFetch</code> 或 <code>textureLod</code>，GLSL ES 1.00 完整支持；循环（常量边界）和分支在片元着色器里都可用。唯一需要注意的是 <code>highp</code> 在部分旧移动 GPU 的片元着色器中不可用，可降级为 <code>mediump</code>（PBR 高光会有轻微精度损失）。<br>' +
            '<strong>gfx 的策略：</strong>gfx 目前优先使用 WebGL2，WebGL1 处于冻结/兼容状态——这是 gfx 的工程策略，不是 WebGL 规范的要求；WebGL1 和 WebGL2 都是标准。',
        }) +

        // ---- 5. Color math ----
        '<div class="prose">' +
        '<h3>5. 颜色数学：线性空间、sRGB 与色调映射</h3>' +
        '<p>前面所有公式都默认颜色值是“物理亮度”。但显示器并不是线性的：它接收的是 <strong>sRGB 编码值</strong>，近似于对线性亮度做 <code>1/2.2</code> 次幂。也就是说，物理亮度 0.5 在屏幕上对应的编码值大约是 <code>0.5^(1/2.2) ≈ 0.73</code>。这不是厂商偷懒，而是因为人眼对暗部更敏感，把更多码值分配给暗部能减少可见的色带。</p>' +
        '<h4>为什么光照必须在“线性空间”里做？</h4>' +
        '<p>因为光的叠加是线性的：两盏亮度 0.5 的灯照在一起，物理亮度是 1.0。如果你直接拿 sRGB 编码值去做光照和混合，暗部会被过度压暗，高光过渡也会不对。正确流程是：</p>' +
        '<div class="formula">' +
        '  sRGB 贴图 / 颜色 → <span class="hl">解码到线性</span> → 在线性空间做光照 → <span class="hl2">色调映射</span> → <span class="hl">编码回 sRGB</span> → 显示器' +
        '</div>' +
        '<p>精确的 sRGB 转换曲线（分段线性 + 2.4 次幂）和常用的 gamma 2.2 近似：</p>' +
        '<div class="formula">' +
        '  <span class="hl">sRGB → linear</span>：c ≤ 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055)<sup>2.4</sup><br>' +
        '  <span class="hl">linear → sRGB</span>：c ≤ 0.0031308 ? 12.92c : 1.055 × c<sup>1/2.4</sup> − 0.055<br>' +
        '  近似：linear = srgb<sup>2.2</sup>，srgb = linear<sup>1/2.2</sup>' +
        '</div>' +
        '<h4>色调映射与曝光</h4>' +
        '<p><strong>HDR</strong>（High Dynamic Range，高动态范围）场景的亮度可以远大于 1（太阳、高光、发光体），但显示器只能显示 <code>[0, 1]</code>（<strong>LDR</strong>，Low Dynamic Range，低动态范围）。直接 <code>clamp</code> 会把高光切成一片死白，丢失所有层次。色调映射（tone mapping）用一条曲线把 <code>[0, ∞)</code> 压进 <code>[0, 1)</code>：</p>' +
        '<div class="formula">' +
        '  <span class="hl">Reinhard</span>：L<sub>out</sub> = L / (1 + L)<br>' +
        '  <span class="hl2">ACES</span>（Narkowicz 拟合）：L<sub>out</sub> = (L(2.51L + 0.03)) / (L(2.43L + 0.59) + 0.14)' +
        '</div>' +
        '<p><strong>曝光（exposure）</strong>是在色调映射之前乘到场景亮度上的系数，模拟相机的光圈和快门：<code>L = L_scene × exposure</code>。曝光越高画面越亮，高光越早进入压缩区。Reinhard 简单但会让高光发灰；ACES 是电影行业常用的曲线，高光过渡更自然，亮部会稍微向白色去饱和（ACES 的完整实现是 <strong>RRT</strong>（Reference Rendering Transform，参考渲染变换）+ <strong>ODT</strong>（Output Device Transform，输出设备变换），这里用的是 Narkowicz 2015 的常用拟合）。</p>' +
        '<p><strong>标准流程</strong>是：在线性空间完成光照 → 乘曝光 → 对 HDR 值做色调映射（Reinhard / ACES）→ <code>clamp</code> 到 <code>[0, 1]</code> → 用标准 sRGB 分段曲线编码输出（IEC 61966-2-1）。</p>' +
        '<p><strong>gfx 的实现：</strong>gfx 的默认着色器（<code>DEFAULT_FRAGMENT_SHADER</code>，以及材质统一使用的 <code>SCENE_OUTPUT_GLSL</code>）把色调映射和输出编码放在一起。<code>u_useTonemap</code> 现在是 int 模式：0 = 无曲线，1 = ACES，2 = 线性 HDR（后处理管线拥有输出转换，颜色原样写出）。启用后处理或线性输出覆盖时模式为 2；<code>toneMapping: \'none\'</code> 时为 0，否则为 1。模式 0/1 下，着色器先 <code>max(color, 0.0)</code>，对<strong>未 clamp 的 HDR 值</strong>套 ACES（仅模式 1），再 <code>clamp</code> 到 [0, 1]，最后按 <code>u_srgbOut</code> 选择标准 sRGB 分段曲线或历史的 <code>1/1.15</code> gamma lift；<code>u_skipTonemap</code>（天空盒/背景）只做 <code>clamp</code>。默认的 <code>1/1.15</code> gamma lift 是 gfx 的历史默认值，<strong>不是标准 sRGB 曲线</strong>——只有设置 <code>colorSpace: \'srgb\'</code> 时才会启用标准 sRGB 分段曲线（此时宿主需要传入线性颜色）。这与标准顺序（HDR tone map → clamp → transfer）一致，且材质与批处理共享同一输出尾。</p>' +
        '<p><strong>gfx 的实现（后处理管线）：</strong>gfx 提供可选的后处理管线（GL：<code>RenderContextOptions.post</code> / <code>setPost</code>，见 <code>renderer/gl/post.ts</code>；WebGPU 后端有对应实现 <code>renderer/gpu/post.ts</code>）：启用后场景先渲染到离屏 HDR 目标（GL 侧支持浮点纹理时用 <code>rgba16f</code>，否则退回 <code>rgba8</code>），再由管线自己的全屏 pass 输出最终画面。此时 GL 侧的批处理与材质 pass 都把 <code>u_useTonemap</code> 设为 2（线性 HDR，颜色原样写出）并关闭自己的 sRGB 输出（<code>srgbOut = srgbOutValue &amp;&amp; !post &amp;&amp; !linearOutputOverride</code>），把色调映射和编码交给后处理；材质 pass（GL 与 WebGPU）的 tone mapping 也不再忽略 <code>toneMapping</code> 选项（开启 ACES 时为 1、<code>\'none\'</code> 时为 0、线性输出/后处理时为 2）。默认（不安装 post）仍走上面的直接输出路径。GL 管线失败时的兜底拷贝 <code>COPY_FRAGMENT</code> 使用 ACES + gamma 2.2（不是标准 sRGB 分段曲线）。</p>' +
        '<p>把三条路径并排画出来，差异就很直观了：</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：线性颜色 <code>color</code>、<code>u_useTonemap</code>（0 none / 1 ACES / 2 线性 HDR）、<code>u_skipTonemap</code>、<code>u_srgbOut</code>。<strong>步骤</strong>：① 模式 2 直接跳过（颜色原样交给后处理）；否则若 <code>u_skipTonemap</code> 为真只做 <code>clamp</code>；② 常规路径先 <code>max(color, 0.0)</code>，模式 1 套 ACES 曲线，再 <code>clamp</code> 到 <code>[0, 1]</code>；③ 如果开了 <code>u_srgbOut</code>，用 <code>mix</code> + <code>step</code> 在“线性段 <code>c × 12.92</code>”和“高段 <code>1.055 × c^(1/2.4) − 0.055</code>”之间按 0.0031308 分界切换；否则用 <code>pow(color, 1/1.15)</code> 近似。<strong>输出</strong>：可以直接显示的颜色。</p>' +
        '</div>' +
        '</div>' +
        COLOR_PIPELINE_DIAGRAM +
        T.code(TONEMAP_EXCERPT, {
          file: 'packages/gfx/src/renderer/gl/shader.ts',
          lines: '324-343',
          title: '色调映射与 sRGB 输出',
        }) +
        '<div class="prose">' +
        '<h4>三种图形 API 的色调映射 / sRGB 后处理</h4>' +
        '<p>把曝光、色调映射和 sRGB 编码单独做成一个全屏后处理 pass，三个 API 的写法如下。它接收线性 HDR 颜色，先乘曝光，再做 Reinhard 或 ACES，最后编码输出；下面的 Canvas 2D 演示展示的是同一套数学。</p>' +
        '<div class="callout tip">' +
        '<div class="callout-title">看懂这段代码</div>' +
        '<p><strong>输入</strong>：全屏四边形的 UV、场景纹理 <code>u_scene</code>、<code>u_exposure</code> / <code>u_tonemap</code> / <code>u_srgbOut</code>。<strong>步骤</strong>：① 顶点着色器把 <code>a_position</code> 映射成 UV 并直接输出裁剪空间坐标；② 片元着色器采样场景颜色并乘曝光；③ 按 <code>u_tonemap</code> 选 Reinhard / ACES；④ <code>clamp</code> 后用 <code>srgbEncode</code> 或 <code>1/1.15</code> 编码。<strong>输出</strong>：最终显示颜色。</p>' +
        '</div>' +
        '</div>' +
        T.shaderTabs({
          title: '色调映射 + sRGB 输出（全屏后处理 pass）',
          file: 'examples/gfx-tutorial/src/chapters/10-lighting-math.js',
          webgpu: TONEMAP_WGSL,
          webgl2: TONEMAP_GLSL3,
          webgl1: TONEMAP_GLSL1,
          note:
            '<strong>实时演示 B 是 Canvas 2D 实现</strong>，这里给出等价的 GPU 全屏后处理 pass：输入线性 HDR 颜色，先乘曝光，再对 HDR 值做色调映射，然后 <code>clamp</code> 到 <code>[0, 1]</code>，最后用标准 sRGB 分段曲线编码输出。<br>' +
            '<strong>WebGPU 差异：</strong>需要显式绑定 <code>@group(0) @binding(0)</code> 的 uniform（16 字节：exposure / tonemap / srgbOut / padding）、<code>@binding(1)</code> 的 <code>texture_2d&lt;f32&gt;</code> 和 <code>@binding(2)</code> 的 <code>sampler</code>；采样用 <code>textureSample</code>。WebGPU 的纹理坐标原点在左上角，而 WebGL 的纹理坐标原点在左下角（图像数据本身通常以左上角为原点）；全屏采样渲染目标时通常要写 <code>v.uv.y = 1.0 - v.uv.y</code>（或翻转投影），否则画面上下颠倒。gfx 的 WebGPU 后端按左上角原点上传纹理（见 <code>renderer/gpu/index.ts</code> 的注释），GL 后端沿用 WebGL 的默认上传约定；跨后端共享纹理坐标时需要注意这个差异。NDC z 范围也不同：WebGL / OpenGL 是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>；本全屏 pass 固定输出 <code>z = 0.0</code>，在两个范围内都有效，但 3D 投影矩阵必须按后端适配。<br>' +
            '<strong>WebGL2 / WebGL1 差异：</strong>WebGL2 版本用 <code>#version 300 es</code>、<code>in/out</code>、<code>texture()</code> 和 <code>fragColor</code>，使用独立 uniform（也可以用 std140 UBO）；WebGL1 版本用 <code>attribute/varying</code>、<code>texture2D</code> 和 <code>gl_FragColor</code>，没有 UBO。其余 <code>mix</code> / <code>step</code> / <code>pow</code> / <code>clamp</code> 都是 GLSL ES 1.00 内置函数；不需要 <code>textureLod</code>，循环（常量边界）也完全可用。<br>' +
            '<strong>gfx 的实现：</strong>gfx 的 <code>DEFAULT_FRAGMENT_SHADER</code> 和 <code>PBR_FRAGMENT_SHADER</code> 都已按标准顺序对未 clamp 的 HDR 值做 tone mapping（<code>u_useTonemap</code>：0 = none、1 = ACES、2 = 线性 HDR）再 <code>clamp</code>；默认输出仍使用历史的 <code>1/1.15</code> gamma lift，只有 <code>colorSpace: \'srgb\'</code> 时才切换到标准 sRGB 分段曲线。gfx 的可选后处理管线（GL <code>post</code> / WebGPU <code>post.ts</code>）把场景渲染到 HDR 目标，由管线自己的全屏 pass 做色调映射和编码（此时 GL 侧的批处理和材质 pass、以及 WebGPU 的材质 pass 都设置 <code>u_useTonemap = 2</code> 并关闭自己的 sRGB 输出）。这里的独立后处理 pass 按标准顺序先对 HDR 值做 ACES 再 clamp，并直接使用标准 sRGB 曲线。',
        }) +

        // ---- Demo B ----
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>颜色管线：线性 → 色调映射 → sRGB</h3><span class="demo-hint">Canvas 2D · 色带 + 曲线</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch10-color-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>色带：场景亮度 0 → 2 × exposure，经过不同管线后的显示结果</span><span id="ch10-color-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch10-color-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch10-color-readout"></div>' +
        '</div>' +

        // ---- Glossary ----
        '<div class="prose">' +
        '<h3>术语表</h3>' +
        '<p>本章出现的缩写和术语，按主题整理在这里，忘了可以回来查：</p>' +
        '</div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">BRDF</div><h4>双向反射分布函数</h4><p><strong>BRDF</strong>（Bidirectional Reflectance Distribution Function）描述“光从某个方向打进来，会往某个方向反射多少”。Cook-Torrance 把它拆成漫反射 + 镜面反射。</p></div>' +
        '<div class="card"><div class="card-tag">Lambert / Phong / Blinn-Phong</div><h4>经典光照模型</h4><p><strong>Lambert</strong> 漫反射只看 <code>N·L</code>；<strong>Phong</strong> 用反射向量 <code>R·V</code> 算高光；<strong>Blinn-Phong</strong> 用半程向量 <code>N·H</code> 近似，更便宜也更稳定。</p></div>' +
        '<div class="card"><div class="card-tag">PBR / Cook-Torrance</div><h4>基于物理的渲染</h4><p><strong>PBR</strong>（Physically Based Rendering）强调能量守恒和可测量参数；<strong>Cook-Torrance</strong> 是它的镜面反射公式：<code>D·G·F / (4·N·V·N·L)</code>。</p></div>' +
        '<div class="card"><div class="card-tag">GGX / Smith / Schlick</div><h4>D / G / F 三个函数</h4><p><strong>GGX</strong>（Trowbridge-Reitz）是法线分布函数 D；<strong>Smith</strong> 是几何遮蔽项 G；<strong>Schlick</strong> 是 Fresnel 项 F 的五次幂近似。</p></div>' +
        '<div class="card"><div class="card-tag">Fresnel / F0 / IOR</div><h4>反射率随视角变化</h4><p><strong>Fresnel</strong>（菲涅尔）描述掠射角反射增强；<strong>F0</strong> 是垂直入射反射率；<strong>IOR</strong>（Index of Refraction，折射率）决定电介质的 F0（约 0.04）。</p></div>' +
        '<div class="card"><div class="card-tag">IBL / LUT / split-sum</div><h4>环境光照</h4><p><strong>IBL</strong>（Image-Based Lighting）用环境贴图近似四面八方来的光；<strong>LUT</strong>（Look-Up Table）是预计算查找表；<strong>split-sum</strong> 把镜面反射拆成预过滤贴图 × BRDF LUT。</p></div>' +
        '<div class="card"><div class="card-tag">PCF / bias / shadow acne</div><h4>阴影</h4><p><strong>PCF</strong>（Percentage-Closer Filtering）多次采样阴影贴图取平均，让阴影边缘变软；<strong>bias</strong> 是深度比较的偏移量；<strong>shadow acne</strong> 是表面自遮挡产生的条纹噪点。</p></div>' +
        '<div class="card"><div class="card-tag">HDR / LDR / ACES / sRGB</div><h4>颜色与显示</h4><p><strong>HDR</strong> 亮度可超过 1，<strong>LDR</strong> 只能显示 <code>[0, 1]</code>；<strong>ACES</strong> 是电影行业常用的色调映射曲线；<strong>sRGB</strong> 是显示器常用的编码空间；<strong>gamma</strong> 是亮度编码曲线。</p></div>' +
        '</div>' +

        // ---- Summary ----
        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>法线是垂直于表面的单位向量；点积 <code>N·L = cos θ</code> 只在两者都是单位向量时成立，所以片元着色器里要 <code>normalize</code>。</li>' +
        '<li>Lambert 漫反射：<code>albedo × lightColor × intensity × max(N·L, 0)</code>；背光面用 <code>max(0, ...)</code> 截断，环境光用来补足间接光。</li>' +
        '<li>Blinn-Phong 用半程向量 <code>H = normalize(L + V)</code>，Phong 用反射向量 <code>R = reflect(-L, N)</code>；前者更便宜、更稳定，相同指数下高光更宽。</li>' +
        '<li>PBR 的 Cook-Torrance：<code>specular = D(GGX) × G(Smith) × F(Schlick) / (4 N·V N·L)</code>；metallic 决定 F0 和是否保留漫反射，roughness 控制微表面分布。</li>' +
        '<li>光照必须在线性空间做；标准输出流程是：曝光 → 对 HDR 值做色调映射（ACES / Reinhard）→ clamp → 标准 sRGB 分段曲线编码。</li>' +
        '<li>标准 PBR 使用 Cook-Torrance（GGX / Smith / Schlick）和 IBL 预过滤环境贴图；gfx 的 PBR 材质（<code>materials/pbr.ts</code>）实现了标准 Cook-Torrance（<code>k = (roughness + 1)² / 8</code>、<code>kD = (1 − F)(1 − metallic)</code>，默认经 <code>sceneOutput</code> 输出），目前用常数 ambient 作为 IBL 的占位。</li>' +
        '<li>gfx 的默认着色器是 Lambert + 半球环境光 + 方向光 3×3 PCF 阴影（材质可用 <code>SCENE_SHADOW_GLSL</code> 复用同一套 PCF；GL 与 WebGPU 批处理都先对未 clamp 的 HDR 做 ACES 再 clamp）；默认输出使用历史的 <code>1/1.15</code> gamma lift（<code>colorSpace: \'srgb\'</code> 时切换为标准 sRGB 分段曲线），可选后处理管线（GL/WebGPU 的 <code>post</code>）把场景渲染到 HDR 目标后再做色调映射。这些是 gfx 的实现选择，不是普遍规则。</li>' +
        '<li>后端差异：WebGL / OpenGL 的 NDC z 是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>；WebGL 纹理原点在左下角，WebGPU 在左上角；投影矩阵和采样坐标要按后端适配。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // =======================================================================
      // Demo A — WebGL lighting lab
      // =======================================================================
      var canvas = root.querySelector('#ch10-light-canvas');
      var controlsEl = root.querySelector('#ch10-light-controls');
      var readoutEl = root.querySelector('#ch10-light-readout');
      var formulaEl = root.querySelector('#ch10-light-formula');
      var infoEl = root.querySelector('#ch10-light-info');

      var state = {
        mode: 'blinn',
        showNdotL: false,
        useAmbient: true,
        useDiffuse: true,
        useSpecular: true,
        azimuth: 35,
        elevation: 35,
        intensity: 2.0,
        ambient: 0.12,
        shininess: 32,
        roughness: 0.35,
        metallic: 0.0,
        albedo: '#d9a066',
      };

      var sphere = createSphere(32, 24);
      var plane = createPlane();

      var sphereBuf = null;
      var sphereIdx = null;
      var planeBuf = null;
      var planeIdx = null;
      var markerProgram = null;
      var markerAttrib = -1;
      var markerUniforms = {};

      function drawMesh(gl, d, buf, idx, count, model) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
        var posLoc = d.attrib('a_position');
        var normLoc = d.attrib('a_normal');
        var stride = 6 * 4;
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, stride, 0);
        gl.enableVertexAttribArray(normLoc);
        gl.vertexAttribPointer(normLoc, 3, gl.FLOAT, false, stride, 3 * 4);
        d.uniform('u_model', model);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
      }

      var demo = T.gl.create(canvas, {
        vertex: LIGHT_VS,
        fragment: LIGHT_FS,
        clear: [0.024, 0.039, 0.078, 1],
        depth: true,
        onFrame: function (gl, d) {
          var w = d.width;
          var h = d.height;
          if (w < 2 || h < 2) return;

          if (!sphereBuf) {
            sphereBuf = T.glBuffer(gl, sphere.data);
            sphereIdx = T.glBuffer(gl, sphere.indices, gl.ELEMENT_ARRAY_BUFFER);
            planeBuf = T.glBuffer(gl, plane.data);
            planeIdx = T.glBuffer(gl, plane.indices, gl.ELEMENT_ARRAY_BUFFER);
            var res = T.gl.compile(gl, MARKER_VS, MARKER_FS);
            if (res.program) {
              markerProgram = res.program;
              markerAttrib = gl.getAttribLocation(markerProgram, 'a_position');
              markerUniforms.u_viewProj = gl.getUniformLocation(markerProgram, 'u_viewProj');
              markerUniforms.u_model = gl.getUniformLocation(markerProgram, 'u_model');
              markerUniforms.u_color = gl.getUniformLocation(markerProgram, 'u_color');
            }
          }

          var eye = [0, 0.9, 4.2];
          var view = M4.lookAt(eye, [0, 0, 0], [0, 1, 0]);
          var proj = M4.perspective(T.deg(50), w / h, 0.1, 50);
          var viewProj = M4.multiply(proj, view);
          var L = lightDirFromAngles(state.azimuth, state.elevation);
          var c = T.color.parse(state.albedo);
          var albedo = [srgbToLinear(c.r), srgbToLinear(c.g), srgbToLinear(c.b)];

          d.use();
          d.uniform('u_viewProj', viewProj);
          d.uniform('u_cameraPos', eye);
          d.uniform('u_lightDir', L);
          d.uniform('u_lightColor', [1, 1, 1]);
          d.uniform('u_lightIntensity', state.intensity);
          d.uniform('u_albedo', albedo);
          d.uniform('u_ambient', state.ambient);
          d.uniform('u_shininess', state.shininess);
          d.uniform('u_roughness', state.roughness);
          d.uniform('u_metallic', state.metallic);
          d.uniform('u_mode', state.mode === 'pbr' ? 2 : state.mode === 'phong' ? 1 : 0);
          d.uniform('u_showNdotL', state.showNdotL ? 1 : 0);
          d.uniform('u_useAmbient', state.useAmbient ? 1 : 0);
          d.uniform('u_useDiffuse', state.useDiffuse ? 1 : 0);
          d.uniform('u_useSpecular', state.useSpecular ? 1 : 0);

          drawMesh(gl, d, sphereBuf, sphereIdx, sphere.count, M4.identity());
          var groundModel = M4.multiply(M4.translate(0, -1.05, 0), M4.scale(4, 1, 4));
          drawMesh(gl, d, planeBuf, planeIdx, plane.count, groundModel);

          if (markerProgram && markerAttrib >= 0) {
            gl.useProgram(markerProgram);
            gl.bindBuffer(gl.ARRAY_BUFFER, sphereBuf);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, sphereIdx);
            gl.enableVertexAttribArray(markerAttrib);
            gl.vertexAttribPointer(markerAttrib, 3, gl.FLOAT, false, 6 * 4, 0);
            var markerModel = M4.multiply(
              M4.translate(L[0] * 1.7, L[1] * 1.7, L[2] * 1.7),
              M4.scale(0.09, 0.09, 0.09)
            );
            gl.uniformMatrix4fv(markerUniforms.u_viewProj, false, viewProj);
            gl.uniformMatrix4fv(markerUniforms.u_model, false, markerModel);
            gl.uniform3f(markerUniforms.u_color, 1.0, 0.78, 0.25);
            gl.drawElements(gl.TRIANGLES, sphere.count, gl.UNSIGNED_SHORT, 0);
          }
        },
      });

      if (!demo) return;

      function updateFormula() {
        var html;
        if (state.mode === 'pbr') {
          var alpha = state.roughness * state.roughness;
          html =
            '<div><span class="hl">F0</span> = mix(0.04, albedo, metallic) = mix(0.04, albedo, ' + T.fmt(state.metallic, 2) + ')</div>' +
            '<div><span class="hl">α</span> = roughness² = ' + T.fmt(alpha, 3) + '，k = (roughness + 1)²/8 = ' + T.fmt(Math.pow(state.roughness + 1, 2) / 8, 3) + '</div>' +
            '<div><span class="hl">D</span> = GGX(N·H, α)　<span class="hl">G</span> = Smith(N·V, N·L, k)　<span class="hl">F</span> = F0 + (1 − F0)(1 − V·H)⁵</div>' +
            '<div><span class="hl2">specular</span> = D·G·F / (4·N·V·N·L)</div>' +
            '<div><span class="hl2">diffuse</span> = kD × albedo / π，kD = (1 − F)(1 − metallic)</div>' +
            '<div>color = (diffuse + specular) × lightColor × intensity × N·L + ambient</div>';
        } else if (state.mode === 'phong') {
          html =
            '<div><span class="hl">R</span> = reflect(−L, N) = 2(N·L)N − L</div>' +
            '<div><span class="hl2">specular</span> = pow(max(R·V, 0), ' + T.fmt(state.shininess, 0) + ') × lightColor × intensity</div>' +
            '<div><span class="hl2">diffuse</span> = albedo × max(N·L, 0) × lightColor × intensity</div>' +
            '<div>color = ambient × albedo + diffuse + specular</div>';
        } else {
          html =
            '<div><span class="hl">H</span> = normalize(L + V)</div>' +
            '<div><span class="hl2">specular</span> = pow(max(N·H, 0), ' + T.fmt(state.shininess, 0) + ') × lightColor × intensity</div>' +
            '<div><span class="hl2">diffuse</span> = albedo × max(N·L, 0) × lightColor × intensity</div>' +
            '<div>color = ambient × albedo + diffuse + specular</div>';
        }
        formulaEl.innerHTML = html;
      }

      function updateReadout() {
        var L = lightDirFromAngles(state.azimuth, state.elevation);
        var modeLabel = state.mode === 'pbr' ? 'PBR (Cook-Torrance)' : state.mode === 'phong' ? 'Phong' : 'Blinn-Phong';
        readoutEl.innerHTML =
          '<span class="kv"><span class="k">模式</span><span class="v">' + modeLabel + '</span></span>' +
          '<span class="kv"><span class="k">L</span><span class="v">' + T.fmtVec(L, 2) + '</span></span>' +
          '<span class="kv"><span class="k">球顶 N·L</span><span class="v">' + T.fmt(Math.max(0, L[1]), 2) + '</span></span>' +
          '<span class="kv"><span class="k">正面 N·L</span><span class="v">' + T.fmt(Math.max(0, L[2]), 2) + '</span></span>' +
          '<span class="kv"><span class="k">光强</span><span class="v">' + T.fmt(state.intensity, 2) + '</span></span>' +
          '<span class="kv"><span class="k">环境光</span><span class="v">' + T.fmt(state.ambient, 2) + '</span></span>';
        updateFormula();
      }

      var controls = T.controls(controlsEl, [
        {
          type: 'select', name: 'mode', label: '光照模型',
          options: [
            { value: 'blinn', label: 'Blinn-Phong' },
            { value: 'phong', label: 'Phong' },
            { value: 'pbr', label: 'PBR (Cook-Torrance)' },
          ],
          value: state.mode,
          onInput: function (v) { state.mode = v; updateReadout(); },
        },
        { type: 'toggle', name: 'showNdotL', label: '显示 N·L（灰度）', value: state.showNdotL, onInput: function (v) { state.showNdotL = v; } },
        { type: 'toggle', name: 'useAmbient', label: '环境光', value: state.useAmbient, onInput: function (v) { state.useAmbient = v; } },
        { type: 'toggle', name: 'useDiffuse', label: '漫反射', value: state.useDiffuse, onInput: function (v) { state.useDiffuse = v; } },
        { type: 'toggle', name: 'useSpecular', label: '高光', value: state.useSpecular, onInput: function (v) { state.useSpecular = v; } },
        {
          type: 'slider', name: 'azimuth', label: '光源方位角', min: 0, max: 360, step: 1, value: state.azimuth,
          format: function (v) { return v + '°'; },
          onInput: function (v) { state.azimuth = v; updateReadout(); },
        },
        {
          type: 'slider', name: 'elevation', label: '光源仰角', min: -10, max: 90, step: 1, value: state.elevation,
          format: function (v) { return v + '°'; },
          onInput: function (v) { state.elevation = v; updateReadout(); },
        },
        {
          type: 'slider', name: 'intensity', label: '光强', min: 0, max: 5, step: 0.05, value: state.intensity,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { state.intensity = v; updateReadout(); },
        },
        {
          type: 'slider', name: 'ambient', label: '环境光强度', min: 0, max: 1, step: 0.01, value: state.ambient,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { state.ambient = v; updateReadout(); },
        },
        {
          type: 'slider', name: 'shininess', label: '高光指数 shininess', min: 1, max: 256, step: 1, value: state.shininess,
          format: function (v) { return T.fmt(v, 0); },
          onInput: function (v) { state.shininess = v; updateReadout(); },
        },
        {
          type: 'slider', name: 'roughness', label: '粗糙度 roughness', min: 0.02, max: 1, step: 0.01, value: state.roughness,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { state.roughness = v; updateReadout(); },
        },
        {
          type: 'slider', name: 'metallic', label: '金属度 metallic', min: 0, max: 1, step: 0.01, value: state.metallic,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { state.metallic = v; updateReadout(); },
        },
        {
          type: 'color', name: 'albedo', label: '反照率 albedo', value: state.albedo,
          onInput: function (v) { state.albedo = v; updateReadout(); },
        },
      ]);

      // Drag on the canvas to move the light.
      var drag = null;
      canvas.addEventListener('pointerdown', function (e) {
        drag = { x: e.clientX, y: e.clientY, az: state.azimuth, el: state.elevation };
        if (canvas.setPointerCapture) {
          try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer events have no active pointer */ }
        }
      });
      canvas.addEventListener('pointermove', function (e) {
        if (!drag) return;
        var dx = e.clientX - drag.x;
        var dy = e.clientY - drag.y;
        var az = ((drag.az + dx * 0.5) % 360 + 360) % 360;
        var el = T.clamp(drag.el - dy * 0.5, -10, 90);
        controls.set('azimuth', Math.round(az));
        controls.set('elevation', Math.round(el));
      });
      canvas.addEventListener('pointerup', function () { drag = null; });
      canvas.addEventListener('pointercancel', function () { drag = null; });

      infoEl.textContent = '球体 32×24 · 顶点 ' + (sphere.data.length / 6) + ' · 三角形 ' + (sphere.count / 3);
      updateReadout();

      // =======================================================================
      // Demo B — Canvas 2D color pipeline
      // =======================================================================
      var colorCanvas = root.querySelector('#ch10-color-canvas');
      var colorControlsEl = root.querySelector('#ch10-color-controls');
      var colorReadoutEl = root.querySelector('#ch10-color-readout');

      var colorState = { exposure: 1.0, colored: false };

      var colorDemo = T.canvas2d(colorCanvas, function (ctx, w, h) {
        drawColorDemo(ctx, w, h, colorState);
      }, { animate: false });

      function pipelineSummary(x) {
        return (
          T.fmt(T.clamp(x, 0, 1), 2) + ' / ' +
          T.fmt(srgbEncode(x), 2) + ' / ' +
          T.fmt(srgbEncode(reinhard(x)), 2) + ' / ' +
          T.fmt(srgbEncode(aces(x)), 2)
        );
      }

      function updateColorReadout() {
        var e = colorState.exposure;
        colorReadoutEl.innerHTML =
          '<span class="kv"><span class="k">exposure</span><span class="v">' + T.fmt(e, 2) + '×</span></span>' +
          '<span class="kv"><span class="k">x = 0.5 × exposure</span><span class="v">' + pipelineSummary(0.5 * e) + '</span></span>' +
          '<span class="kv"><span class="k">x = 1.0 × exposure</span><span class="v">' + pipelineSummary(1.0 * e) + '</span></span>' +
          '<span class="kv"><span class="k">顺序</span><span class="v">线性直出 / sRGB / Reinhard / ACES</span></span>';
      }

      T.controls(colorControlsEl, [
        {
          type: 'slider', name: 'exposure', label: '曝光 exposure', min: 0.25, max: 4, step: 0.05, value: colorState.exposure,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) {
            colorState.exposure = v;
            updateColorReadout();
            colorDemo.redraw();
          },
        },
        {
          type: 'toggle', name: 'colored', label: '彩色光 (1.0, 0.55, 0.2)', value: colorState.colored,
          onInput: function (v) {
            colorState.colored = v;
            colorDemo.redraw();
          },
        },
      ]);

      updateColorReadout();

      // =======================================================================
      // Demo C — N·L cosine falloff
      // =======================================================================
      var ndotlCanvas = root.querySelector('#ch10-ndotl-canvas');
      var ndotlControlsEl = root.querySelector('#ch10-ndotl-controls');
      var ndotlReadoutEl = root.querySelector('#ch10-ndotl-readout');
      var ndotlState = { angle: 35 };

      var ndotlDemo = T.canvas2d(ndotlCanvas, function (ctx, w, h) {
        drawNdotLDemo(ctx, w, h, ndotlState);
      }, { animate: false });

      function updateNdotlReadout() {
        var theta = T.deg(ndotlState.angle);
        var cosT = Math.cos(theta);
        ndotlReadoutEl.innerHTML =
          '<span class="kv"><span class="k">θ（N 与 L 的夹角）</span><span class="v">' + T.fmt(ndotlState.angle, 0) + '°</span></span>' +
          '<span class="kv"><span class="k">N · L = cos θ</span><span class="v">' + T.fmt(cosT, 3) + '</span></span>' +
          '<span class="kv"><span class="k">光斑宽度 1 / cos θ</span><span class="v">' + T.fmt(1 / Math.max(cosT, 0.05), 2) + '×</span></span>' +
          '<span class="kv"><span class="k">相对亮度 cos θ</span><span class="v">' + T.fmt(cosT, 3) + '</span></span>';
      }

      T.controls(ndotlControlsEl, [
        {
          type: 'slider', name: 'angle', label: '入射角 θ', min: 0, max: 80, step: 1, value: ndotlState.angle,
          format: function (v) { return T.fmt(v, 0) + '°'; },
          onInput: function (v) {
            ndotlState.angle = v;
            updateNdotlReadout();
            ndotlDemo.redraw();
          },
        },
      ]);

      updateNdotlReadout();

      // =======================================================================
      // Demo D — Specular lobe: Phong vs Blinn-Phong
      // =======================================================================
      var specCanvas = root.querySelector('#ch10-spec-canvas');
      var specControlsEl = root.querySelector('#ch10-spec-controls');
      var specReadoutEl = root.querySelector('#ch10-spec-readout');
      var specState = { shininess: 16, show4x: true };

      var specDemo = T.canvas2d(specCanvas, function (ctx, w, h) {
        drawSpecularLobeDemo(ctx, w, h, specState);
      }, { animate: false });

      function hwhmDeg(n) {
        return T.rad(Math.acos(Math.pow(0.5, 1 / n)));
      }

      function updateSpecReadout() {
        var n = specState.shininess;
        var phong = hwhmDeg(n);
        var blinn = 2 * phong;
        var blinn4 = 2 * hwhmDeg(4 * n);
        specReadoutEl.innerHTML =
          '<span class="kv"><span class="k">shininess n</span><span class="v">' + T.fmt(n, 0) + '</span></span>' +
          '<span class="kv"><span class="k">Phong 半高宽（cos^n θ）</span><span class="v">' + T.fmt(phong, 1) + '°</span></span>' +
          '<span class="kv"><span class="k">Blinn-Phong 半高宽（cos^n(θ/2)）</span><span class="v">' + T.fmt(blinn, 1) + '°</span></span>' +
          '<span class="kv"><span class="k">Blinn-Phong 4n 半高宽</span><span class="v">' + T.fmt(blinn4, 1) + '°</span></span>';
      }

      T.controls(specControlsEl, [
        {
          type: 'slider', name: 'shininess', label: 'shininess n', min: 1, max: 128, step: 1, value: specState.shininess,
          format: function (v) { return T.fmt(v, 0); },
          onInput: function (v) {
            specState.shininess = v;
            updateSpecReadout();
            specDemo.redraw();
          },
        },
        {
          type: 'toggle', name: 'show4x', label: '显示 Blinn-Phong 4n 曲线', value: specState.show4x,
          onInput: function (v) {
            specState.show4x = v;
            specDemo.redraw();
          },
        },
      ]);

      updateSpecReadout();

      // =======================================================================
      // Demo E — PBR parameter grid (roughness × metallic)
      // =======================================================================
      var pbrCanvas = root.querySelector('#ch10-pbr-canvas');
      var pbrControlsEl = root.querySelector('#ch10-pbr-controls');
      var pbrReadoutEl = root.querySelector('#ch10-pbr-readout');
      var pbrState = { azimuth: -30, specOnly: false };

      var pbrDemo = T.canvas2d(pbrCanvas, function (ctx, w, h) {
        drawPbrGrid(ctx, w, h, pbrState);
      }, { animate: false });

      function updatePbrReadout() {
        pbrReadoutEl.innerHTML =
          '<span class="kv"><span class="k">横轴 roughness</span><span class="v">0.05 → 1.00（5 列）</span></span>' +
          '<span class="kv"><span class="k">纵轴 metallic</span><span class="v">0 → 1（4 行）</span></span>' +
          '<span class="kv"><span class="k">光源方位角</span><span class="v">' + T.fmt(pbrState.azimuth, 0) + '°</span></span>' +
          '<span class="kv"><span class="k">显示</span><span class="v">' + (pbrState.specOnly ? '仅镜面项 D·G·F' : '完整 BRDF（漫反射 + 镜面）') + '</span></span>';
      }

      T.controls(pbrControlsEl, [
        {
          type: 'slider', name: 'azimuth', label: '光源方位角', min: -60, max: 60, step: 1, value: pbrState.azimuth,
          format: function (v) { return T.fmt(v, 0) + '°'; },
          onInput: function (v) {
            pbrState.azimuth = v;
            updatePbrReadout();
            pbrDemo.redraw();
          },
        },
        {
          type: 'toggle', name: 'specOnly', label: '仅显示镜面项', value: pbrState.specOnly,
          onInput: function (v) {
            pbrState.specOnly = v;
            updatePbrReadout();
            pbrDemo.redraw();
          },
        },
      ]);

      updatePbrReadout();

      // =======================================================================
      // Demo F — BRDF lobe (D / G / F) — Canvas 2D
      // =======================================================================
      var brdfCanvas = root.querySelector('#ch10-brdf-canvas');
      var brdfControlsEl = root.querySelector('#ch10-brdf-controls');
      var brdfReadoutEl = root.querySelector('#ch10-brdf-readout');
      var brdfInfoEl = root.querySelector('#ch10-brdf-info');
      var brdfState = { roughness: 0.35, metallic: 0.0, angle: 25 };
      var BRDF_BASE = [0.78, 0.52, 0.32];

      function brdfD(nDotH, alpha) {
        var a2 = alpha * alpha;
        var d = nDotH * nDotH * (a2 - 1) + 1;
        return a2 / Math.max(Math.PI * d * d, 1e-7);
      }

      function brdfG1(nDotX, k) {
        return nDotX / Math.max(nDotX * (1 - k) + k, 1e-7);
      }

      function brdfF(vDotH, f0) {
        return f0 + (1 - f0) * Math.pow(Math.max(0, 1 - vDotH), 5);
      }

      function brdfF0() {
        return 0.04 + (BRDF_BASE[0] - 0.04) * brdfState.metallic;
      }

      function brdfHalfWidth(alpha) {
        var a2 = alpha * alpha;
        if (a2 >= 0.999) return 90;
        var c2 = (a2 * Math.SQRT2 - 1) / (a2 - 1);
        return T.rad(Math.acos(Math.sqrt(T.clamp(c2, 0, 1))));
      }

      function renderBrdfReadout() {
        var alpha = Math.max(brdfState.roughness * brdfState.roughness, 1e-3);
        var theta = T.deg(brdfState.angle);
        var nDotH = Math.cos(theta);
        var k = (brdfState.roughness + 1) * (brdfState.roughness + 1) / 8;
        var f0 = brdfF0();
        var dPeak = brdfD(1, alpha);
        var dNorm = brdfD(nDotH, alpha) / dPeak;
        var g = brdfG1(nDotH, k);
        var f = brdfF(nDotH, f0);
        brdfReadoutEl.innerHTML =
          '<span class="kv"><span class="k">roughness</span><span class="v">' + T.fmt(brdfState.roughness, 2) + '</span></span>' +
          '<span class="kv"><span class="k">α = roughness²</span><span class="v">' + T.fmt(alpha, 3) + '</span></span>' +
          '<span class="kv"><span class="k">F0</span><span class="v">' + T.fmt(f0, 3) + '</span></span>' +
          '<span class="kv"><span class="k">高光瓣半高宽</span><span class="v">' + T.fmt(brdfHalfWidth(alpha), 1) + '°</span></span>' +
          '<span class="kv"><span class="k">θ = ' + T.fmt(brdfState.angle, 0) + '° 时 D/D(0)</span><span class="v">' + T.fmt(dNorm, 3) + '</span></span>' +
          '<span class="kv"><span class="k">G₁</span><span class="v">' + T.fmt(g, 3) + '</span></span>' +
          '<span class="kv"><span class="k">F</span><span class="v">' + T.fmt(f, 3) + '</span></span>';
        brdfInfoEl.textContent = 'roughness 越大，高光瓣越宽越矮';
      }

      var brdfView = T.canvas2d(brdfCanvas, function (ctx, w, h) {
        var narrow = w < 520;
        var pad = narrow ? 10 : 16;
        var leftW = narrow ? w * 0.46 : w * 0.48;
        var alpha = Math.max(brdfState.roughness * brdfState.roughness, 1e-3);
        var a2 = alpha * alpha;
        var k = (brdfState.roughness + 1) * (brdfState.roughness + 1) / 8;
        var f0 = brdfF0();
        var theta = T.deg(brdfState.angle);
        var fontSize = narrow ? 9 : 10.5;

        ctx.clearRect(0, 0, w, h);
        ctx.textBaseline = 'middle';
        ctx.font = fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';

        // Left: polar lobe around the normal.
        var cx = pad + leftW * 0.5;
        var cy = h - (narrow ? 34 : 42);
        var maxR = Math.min(leftW * 0.42, h - (narrow ? 70 : 86));
        ctx.strokeStyle = '#3a4a6b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(pad, cy);
        ctx.lineTo(pad + leftW - 8, cy);
        ctx.stroke();

        function lobePath(alphaVal, color, fill) {
          ctx.beginPath();
          var steps = 60;
          for (var i = 0; i <= steps; i++) {
            var deg = -90 + (180 * i) / steps;
            var c = Math.cos(T.deg(deg));
            var a2 = alphaVal * alphaVal;
            var d = c * c * (a2 - 1) + 1;
            var ratio = (a2 * a2) / Math.max(d * d, 1e-9);
            var roughVal = Math.sqrt(alphaVal);
            var heightScale = T.clamp(Math.sqrt(0.1 / Math.max(roughVal, 0.1)), 0.3, 1);
            var r = maxR * heightScale * T.clamp(ratio, 0, 1);
            var a = T.deg(deg - 90);
            var px = cx + Math.cos(a) * r;
            var py = cy + Math.sin(a) * r;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          if (fill) {
            ctx.fillStyle = fill;
            ctx.fill();
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }

        // Reference lobe at roughness 0.1.
        lobePath(0.01, 'rgba(76,201,240,0.55)', null);
        // Current lobe.
        lobePath(alpha, '#ffb703', 'rgba(255,183,3,0.18)');

        // Normal + current angle marker.
        ctx.strokeStyle = '#4cc9f0';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx, cy - maxR - 8);
        ctx.stroke();
        ctx.fillStyle = '#4cc9f0';
        ctx.textAlign = 'center';
        ctx.fillText('N', cx, cy - maxR - 18);

        var mx = cx + Math.sin(theta) * maxR * 0.85;
        var my = cy - Math.cos(theta) * maxR * 0.85;
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(mx, my);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(mx, my, 3.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#8fa3c7';
        ctx.textAlign = 'left';
        ctx.fillText('高光瓣（极坐标）', pad, 14);
        ctx.fillStyle = '#ffb703';
        ctx.fillText('当前 roughness', pad, h - 12);
        ctx.fillStyle = '#4cc9f0';
        ctx.fillText('参考 0.10', pad + (narrow ? 118 : 140), h - 12);

        // Right: D / G / F curves vs angle.
        var plotX = pad + leftW + (narrow ? 8 : 14);
        var plotY = narrow ? 22 : 28;
        var plotW = Math.max(40, w - plotX - pad);
        var plotH = Math.max(40, h - plotY - (narrow ? 28 : 34));
        ctx.fillStyle = 'rgba(10,16,32,0.6)';
        ctx.fillRect(plotX, plotY, plotW, plotH);
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 1;
        ctx.strokeRect(plotX + 0.5, plotY + 0.5, plotW - 1, plotH - 1);

        var i;
        for (i = 0; i <= 2; i++) {
          var gy = plotY + plotH - (i / 2) * plotH;
          ctx.strokeStyle = 'rgba(255,255,255,0.07)';
          ctx.beginPath();
          ctx.moveTo(plotX, gy);
          ctx.lineTo(plotX + plotW, gy);
          ctx.stroke();
          ctx.fillStyle = '#6f82a6';
          ctx.textAlign = 'right';
          ctx.fillText((i / 2).toFixed(1), plotX - 4, gy);
        }
        for (i = 0; i <= 3; i++) {
          var gx = plotX + (i / 3) * plotW;
          ctx.strokeStyle = 'rgba(255,255,255,0.07)';
          ctx.beginPath();
          ctx.moveTo(gx, plotY);
          ctx.lineTo(gx, plotY + plotH);
          ctx.stroke();
          ctx.fillStyle = '#6f82a6';
          ctx.textAlign = 'center';
          ctx.fillText((i * 30) + '°', gx, plotY + plotH + 11);
        }

        function plotCurve(fn, color, width) {
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.beginPath();
          var steps = 90;
          for (var j = 0; j <= steps; j++) {
            var deg = (j / steps) * 90;
            var v = T.clamp(fn(T.deg(deg)), 0, 1);
            var x = plotX + (j / steps) * plotW;
            var y = plotY + plotH - v * plotH;
            if (j === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        var dPeak = brdfD(1, alpha);
        plotCurve(function (a) { return brdfD(Math.cos(a), alpha) / dPeak; }, '#ffb703', 2.2);
        plotCurve(function (a) { return brdfG1(Math.cos(a), k); }, '#3ddc97', 2.2);
        plotCurve(function (a) { return brdfF(Math.cos(a), f0); }, '#f472b6', 2.2);

        var markerX = plotX + (brdfState.angle / 90) * plotW;
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(markerX, plotY);
        ctx.lineTo(markerX, plotY + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#8fa3c7';
        ctx.textAlign = 'left';
        ctx.fillText('D / G / F（归一化）', plotX + 6, plotY + 12);
        ctx.fillStyle = '#ffb703';
        ctx.fillText('D', plotX + plotW - 46, plotY + 12);
        ctx.fillStyle = '#3ddc97';
        ctx.fillText('G', plotX + plotW - 30, plotY + 12);
        ctx.fillStyle = '#f472b6';
        ctx.fillText('F', plotX + plotW - 14, plotY + 12);
      }, { animate: false });

      T.controls(brdfControlsEl, [
        {
          type: 'slider', name: 'roughness', label: 'roughness', min: 0.05, max: 1, step: 0.01, value: brdfState.roughness,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { brdfState.roughness = v; renderBrdfReadout(); brdfView.redraw(); },
        },
        {
          type: 'slider', name: 'metallic', label: 'metallic', min: 0, max: 1, step: 0.01, value: brdfState.metallic,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { brdfState.metallic = v; renderBrdfReadout(); brdfView.redraw(); },
        },
        {
          type: 'slider', name: 'angle', label: '观察角 θ', min: 0, max: 80, step: 1, value: brdfState.angle,
          format: function (v) { return T.fmt(v, 0) + '°'; },
          onInput: function (v) { brdfState.angle = v; renderBrdfReadout(); brdfView.redraw(); },
        },
      ]);
      renderBrdfReadout();

      // =======================================================================
      // Demo G — Fresnel curve animation — Canvas 2D
      // =======================================================================
      var fresnelCanvas = root.querySelector('#ch10-fresnel-canvas');
      var fresnelControlsEl = root.querySelector('#ch10-fresnel-controls');
      var fresnelReadoutEl = root.querySelector('#ch10-fresnel-readout');
      var fresnelInfoEl = root.querySelector('#ch10-fresnel-info');
      var fresnelState = { f0: 0.04, angle: 20, sweep: true };
      var fresnelFrame = 0;

      function fresnelValue(angleDeg, f0) {
        var c = Math.cos(T.deg(angleDeg));
        return f0 + (1 - f0) * Math.pow(Math.max(0, 1 - c), 5);
      }

      function renderFresnelReadout() {
        var f = fresnelValue(fresnelState.angle, fresnelState.f0);
        fresnelReadoutEl.innerHTML =
          '<span class="kv"><span class="k">F0</span><span class="v">' + T.fmt(fresnelState.f0, 3) + '</span></span>' +
          '<span class="kv"><span class="k">视角 θ</span><span class="v">' + T.fmt(fresnelState.angle, 1) + '°</span></span>' +
          '<span class="kv"><span class="k">cos θ</span><span class="v">' + T.fmt(Math.cos(T.deg(fresnelState.angle)), 3) + '</span></span>' +
          '<span class="kv"><span class="k">F(θ)</span><span class="v">' + T.fmt(f, 3) + '</span></span>' +
          '<span class="kv"><span class="k">反射率</span><span class="v">' + T.fmt(f * 100, 1) + '%</span></span>';
        fresnelInfoEl.textContent = fresnelState.angle < 5 ? '正对表面：F ≈ F0' : (fresnelState.angle > 75 ? '接近掠射：F → 1' : '视角越斜，反射越强');
      }

      var fresnelView = T.canvas2d(fresnelCanvas, function (ctx, w, h, time, dt) {
        if (fresnelState.sweep) {
          fresnelState.angle = (fresnelState.angle + Math.max(0, dt) * 28) % 90;
        }
        var narrow = w < 520;
        var padL = narrow ? 34 : 46;
        var padR = narrow ? 12 : 18;
        var padT = narrow ? 22 : 28;
        var padB = narrow ? 28 : 34;
        var plotX = padL;
        var plotY = padT;
        var plotW = Math.max(40, w - padL - padR);
        var plotH = Math.max(40, h - padT - padB);
        var fontSize = narrow ? 9 : 10.5;

        ctx.clearRect(0, 0, w, h);
        ctx.textBaseline = 'middle';
        ctx.font = fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';

        ctx.fillStyle = 'rgba(10,16,32,0.6)';
        ctx.fillRect(plotX, plotY, plotW, plotH);
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 1;
        ctx.strokeRect(plotX + 0.5, plotY + 0.5, plotW - 1, plotH - 1);

        var i;
        for (i = 0; i <= 4; i++) {
          var gy = plotY + plotH - (i / 4) * plotH;
          ctx.strokeStyle = 'rgba(255,255,255,0.07)';
          ctx.beginPath();
          ctx.moveTo(plotX, gy);
          ctx.lineTo(plotX + plotW, gy);
          ctx.stroke();
          ctx.fillStyle = '#6f82a6';
          ctx.textAlign = 'right';
          ctx.fillText((i / 4).toFixed(2), plotX - 5, gy);
        }
        for (i = 0; i <= 3; i++) {
          var gx = plotX + (i / 3) * plotW;
          ctx.strokeStyle = 'rgba(255,255,255,0.07)';
          ctx.beginPath();
          ctx.moveTo(gx, plotY);
          ctx.lineTo(gx, plotY + plotH);
          ctx.stroke();
          ctx.fillStyle = '#6f82a6';
          ctx.textAlign = 'center';
          ctx.fillText((i * 30) + '°', gx, plotY + plotH + 12);
        }

        function plotFresnel(f0, color, width, dash) {
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.setLineDash(dash || []);
          ctx.beginPath();
          var steps = 120;
          for (var j = 0; j <= steps; j++) {
            var deg = (j / steps) * 90;
            var v = fresnelValue(deg, f0);
            var x = plotX + (j / steps) * plotW;
            var y = plotY + plotH - T.clamp(v, 0, 1) * plotH;
            if (j === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Reference dielectric curve.
        plotFresnel(0.04, 'rgba(76,201,240,0.55)', 1.6, [5, 4]);
        // Current F0 curve.
        plotFresnel(fresnelState.f0, '#ffb703', 2.4);

        // F0 horizontal line.
        var f0y = plotY + plotH - T.clamp(fresnelState.f0, 0, 1) * plotH;
        ctx.strokeStyle = 'rgba(255,183,3,0.35)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(plotX, f0y);
        ctx.lineTo(plotX + plotW, f0y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Marker at current angle.
        var mx = plotX + (fresnelState.angle / 90) * plotW;
        var my = plotY + plotH - T.clamp(fresnelValue(fresnelState.angle, fresnelState.f0), 0, 1) * plotH;
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(mx, plotY);
        ctx.lineTo(mx, plotY + plotH);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(mx, my, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#8fa3c7';
        ctx.textAlign = 'left';
        ctx.fillText('反射率 F', plotX + 6, plotY + 12);
        ctx.textAlign = 'right';
        ctx.fillText('视角 θ', plotX + plotW - 6, plotY + plotH + 22);
        ctx.fillStyle = '#ffb703';
        ctx.textAlign = 'left';
        ctx.fillText('当前 F0=' + T.fmt(fresnelState.f0, 2), plotX + 6, plotY + 26);
        ctx.fillStyle = '#4cc9f0';
        ctx.fillText('参考 F0=0.04', plotX + 6, plotY + 40);

        fresnelFrame++;
        if (fresnelFrame % 6 === 0) renderFresnelReadout();
      }, { animate: true });

      var fresnelCtl = T.controls(fresnelControlsEl, [
        {
          type: 'slider', name: 'f0', label: 'F0（垂直入射反射率）', min: 0.02, max: 1, step: 0.01, value: fresnelState.f0,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { fresnelState.f0 = v; renderFresnelReadout(); },
        },
        {
          type: 'toggle', name: 'sweep', label: '自动扫描视角', value: true,
          onInput: function (v) { fresnelState.sweep = v; },
        },
        {
          type: 'slider', name: 'angle', label: '视角 θ（拖动时停止扫描）', min: 0, max: 90, step: 1, value: fresnelState.angle,
          format: function (v) { return T.fmt(v, 0) + '°'; },
          onInput: function (v) {
            fresnelState.angle = v;
            fresnelState.sweep = false;
            fresnelCtl.set('sweep', false);
            renderFresnelReadout();
          },
        },
      ]);
      renderFresnelReadout();

      // =======================================================================
      // Demo H — PCF shadow animation — Canvas 2D
      // =======================================================================
      var pcfCanvas = root.querySelector('#ch10-pcf-canvas');
      var pcfControlsEl = root.querySelector('#ch10-pcf-controls');
      var pcfReadoutEl = root.querySelector('#ch10-pcf-readout');
      var pcfInfoEl = root.querySelector('#ch10-pcf-info');
      var pcfState = { bias: 0.02, spacing: 1.0, pcf: true, move: true, pos: 0.5 };
      var pcfFrame = 0;

      function shadowMapDepth(x) {
        // Left half: no occluder (far depth 0.8); right half: occluder (0.45, close to
        // the current fragment depth 0.5 so the bias slider actually changes the test).
        return x < 0.5 ? 0.8 : 0.45;
      }

      function pcfSamples() {
        var cur = 0.5;
        var offsets = pcfState.pcf ? [-1, 0, 1] : [0];
        var texel = 0.06 * pcfState.spacing;
        var taps = [];
        var lit = 0;
        for (var oy = 0; oy < offsets.length; oy++) {
          for (var ox = 0; ox < offsets.length; ox++) {
            var sx = T.clamp(pcfState.pos + offsets[ox] * texel, 0, 1);
            var sd = shadowMapDepth(sx);
            var isLit = sd < cur - pcfState.bias ? 0 : 1;
            lit += isLit;
            taps.push({ x: sx, y: offsets[oy], lit: isLit });
          }
        }
        return { taps: taps, lit: lit, factor: lit / taps.length, cur: cur };
      }

      function renderPcfReadout() {
        var res = pcfSamples();
        pcfReadoutEl.innerHTML =
          '<span class="kv"><span class="k">bias</span><span class="v">' + T.fmt(pcfState.bias, 3) + '</span></span>' +
          '<span class="kv"><span class="k">采样间距</span><span class="v">' + T.fmt(pcfState.spacing, 2) + '×</span></span>' +
          '<span class="kv"><span class="k">采样数</span><span class="v">' + res.taps.length + '</span></span>' +
          '<span class="kv"><span class="k">亮 / 总</span><span class="v">' + res.lit + ' / ' + res.taps.length + '</span></span>' +
          '<span class="kv"><span class="k">阴影系数</span><span class="v">' + T.fmt(res.factor, 3) + '</span></span>' +
          '<span class="kv"><span class="k">片元位置</span><span class="v">' + T.fmt(pcfState.pos, 2) + '</span></span>';
        pcfInfoEl.textContent = pcfState.pcf ? '3×3 采样取平均 → 柔和边缘' : '单次采样 → 硬边';
      }

      var pcfView = T.canvas2d(pcfCanvas, function (ctx, w, h, time, dt) {
        if (pcfState.move) {
          pcfState.pos = 0.5 + 0.32 * Math.sin(time * 0.9);
        }
        var narrow = w < 520;
        var pad = narrow ? 10 : 16;
        var leftW = narrow ? w * 0.5 : w * 0.54;
        var fontSize = narrow ? 9 : 10.5;
        var res = pcfSamples();

        ctx.clearRect(0, 0, w, h);
        ctx.textBaseline = 'middle';
        ctx.font = fontSize + 'px ui-monospace, SFMono-Regular, Menlo, monospace';

        // Left: shadow map depth strip.
        var mapX = pad;
        var mapY = narrow ? 30 : 38;
        var mapW = leftW - pad * 2;
        var mapH = narrow ? 54 : 66;
        ctx.fillStyle = '#8fa3c7';
        ctx.textAlign = 'left';
        ctx.fillText('阴影贴图深度（左亮右暗）', mapX, mapY - 14);

        for (var px = 0; px < mapW; px += 2) {
          var t = px / mapW;
          var d = shadowMapDepth(t);
          var shade = Math.round(d * 255);
          ctx.fillStyle = 'rgb(' + shade + ',' + shade + ',' + shade + ')';
          ctx.fillRect(mapX + px, mapY, 2, mapH);
        }
        ctx.strokeStyle = 'rgba(219,232,255,0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(mapX + 0.5, mapY + 0.5, mapW - 1, mapH - 1);

        // Current fragment depth line.
        var curY = mapY + mapH - res.cur * mapH;
        ctx.strokeStyle = '#4cc9f0';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(mapX, curY);
        ctx.lineTo(mapX + mapW, curY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#4cc9f0';
        ctx.fillText('当前深度 0.50', mapX + 4, curY - 8);

        // Sample points.
        res.taps.forEach(function (tap) {
          var sx = mapX + tap.x * mapW;
          var sy = mapY + mapH * 0.5 + tap.y * (narrow ? 10 : 14);
          ctx.fillStyle = tap.lit ? '#3ddc97' : '#ff6b6b';
          ctx.beginPath();
          ctx.arc(sx, sy, narrow ? 3 : 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.6)';
          ctx.lineWidth = 1;
          ctx.stroke();
        });

        // Fragment position marker.
        var fx = mapX + pcfState.pos * mapW;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(fx, mapY - 6);
        ctx.lineTo(fx, mapY + mapH + 6);
        ctx.stroke();

        // Right: 9 tap results + average bar.
        var rx = pad + leftW + (narrow ? 8 : 14);
        var rw = Math.max(40, w - rx - pad);
        ctx.fillStyle = '#8fa3c7';
        ctx.textAlign = 'left';
        ctx.fillText(pcfState.pcf ? '3×3 采样结果' : '单次采样结果', rx, mapY - 14);

        var cols = pcfState.pcf ? 3 : 1;
        var cell = Math.min((rw - 4) / cols, narrow ? 22 : 28);
        var gridY = mapY;
        res.taps.forEach(function (tap, idx) {
          var cx = rx + (idx % cols) * (cell + 3);
          var cy = gridY + Math.floor(idx / cols) * (cell + 3);
          ctx.fillStyle = tap.lit ? 'rgba(61,220,151,0.25)' : 'rgba(255,107,107,0.25)';
          ctx.strokeStyle = tap.lit ? '#3ddc97' : '#ff6b6b';
          ctx.lineWidth = 1.2;
          T.roundRect(ctx, cx, cy, cell, cell, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = tap.lit ? '#3ddc97' : '#ff6b6b';
          ctx.textAlign = 'center';
          ctx.fillText(tap.lit ? '1' : '0', cx + cell / 2, cy + cell / 2);
        });

        // Average bar.
        var barY = gridY + (pcfState.pcf ? 3 : 1) * (cell + 3) + (narrow ? 10 : 14);
        var barW = rw;
        var barH = narrow ? 14 : 18;
        ctx.fillStyle = 'rgba(10,16,32,0.6)';
        ctx.fillRect(rx, barY, barW, barH);
        ctx.fillStyle = '#3ddc97';
        ctx.fillRect(rx, barY, barW * res.factor, barH);
        ctx.strokeStyle = 'rgba(255,255,255,0.2)';
        ctx.lineWidth = 1;
        ctx.strokeRect(rx + 0.5, barY + 0.5, barW - 1, barH - 1);
        ctx.fillStyle = '#eaf7ff';
        ctx.textAlign = 'left';
        ctx.fillText('阴影系数 = ' + T.fmt(res.factor, 2), rx, barY + barH + 12);

        pcfFrame++;
        if (pcfFrame % 6 === 0) renderPcfReadout();
      }, { animate: true });

      T.controls(pcfControlsEl, [
        {
          type: 'slider', name: 'bias', label: 'bias（深度偏移）', min: 0, max: 0.1, step: 0.005, value: pcfState.bias,
          format: function (v) { return T.fmt(v, 3); },
          onInput: function (v) { pcfState.bias = v; renderPcfReadout(); },
        },
        {
          type: 'slider', name: 'spacing', label: '采样间距', min: 0.5, max: 3, step: 0.1, value: pcfState.spacing,
          format: function (v) { return T.fmt(v, 1) + '×'; },
          onInput: function (v) { pcfState.spacing = v; renderPcfReadout(); },
        },
        {
          type: 'toggle', name: 'pcf', label: 'PCF 3×3 采样', value: true,
          onInput: function (v) { pcfState.pcf = v; renderPcfReadout(); },
        },
        {
          type: 'toggle', name: 'move', label: '自动移动片元', value: true,
          onInput: function (v) { pcfState.move = v; },
        },
      ]);
      renderPcfReadout();
    },
  });
})();
