/**
 * Shader program management
 */

import type { Gl2Context, GlContext } from '../../node'

export class ShaderProgram {
  private program: WebGLProgram | null = null
  private uniformLocations = new Map<string, WebGLUniformLocation>()
  private attribLocations = new Map<string, number>()

  constructor(private gl: GlContext) {}

  /**
   * Compile and link shader program
   */
  compile(vertexSource: string, fragmentSource: string): boolean {
    const gl = this.gl

    const vertexShader = this.compileShader(gl.VERTEX_SHADER, vertexSource)
    if (!vertexShader) return false

    const fragmentShader = this.compileShader(gl.FRAGMENT_SHADER, fragmentSource)
    if (!fragmentShader) {
      gl.deleteShader(vertexShader)
      return false
    }

    const program = gl.createProgram()
    if (!program) {
      gl.deleteShader(vertexShader)
      gl.deleteShader(fragmentShader)
      return false
    }

    gl.attachShader(program, vertexShader)
    gl.attachShader(program, fragmentShader)
    gl.linkProgram(program)

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('Shader program link error:', gl.getProgramInfoLog(program))
      gl.deleteProgram(program)
      gl.deleteShader(vertexShader)
      gl.deleteShader(fragmentShader)
      return false
    }

    if (this.program) gl.deleteProgram(this.program)
    this.program = program
    this.uniformLocations.clear()
    this.attribLocations.clear()

    gl.deleteShader(vertexShader)
    gl.deleteShader(fragmentShader)

    return true
  }

  private compileShader(type: number, source: string): WebGLShader | null {
    const gl = this.gl
    const shader = gl.createShader(type)
    if (!shader) return null

    gl.shaderSource(shader, source)
    gl.compileShader(shader)

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('Shader compile error:', gl.getShaderInfoLog(shader))
      gl.deleteShader(shader)
      return null
    }

    return shader
  }

  use() {
    if (this.program) {
      this.gl.useProgram(this.program)
    }
  }

  /** The linked WebGLProgram (null before a successful compile). */
  getProgram(): WebGLProgram | null {
    return this.program
  }

  getAttribLocation(name: string): number {
    if (!this.attribLocations.has(name)) {
      if (!this.program) return -1
      const location = this.gl.getAttribLocation(this.program, name)
      this.attribLocations.set(name, location)
    }
    return this.attribLocations.get(name)!
  }

  getUniformLocation(name: string): WebGLUniformLocation | null {
    if (!this.uniformLocations.has(name)) {
      if (!this.program) return null
      const location = this.gl.getUniformLocation(this.program, name)
      if (location) {
        this.uniformLocations.set(name, location)
      }
    }
    return this.uniformLocations.get(name) || null
  }

  /** WebGL2-only: uniform block index for a named interface block
   * (e.g. 'Frame'). Returns INVALID_INDEX when absent or on WebGL1. */
  getUniformBlockIndex(name: string): number {
    if (!this.program) return 0xffffffff
    return (this.gl as Gl2Context).getUniformBlockIndex(this.program, name)
  }

  setUniform(name: string, value: number | number[] | Float32Array) {
    const location = this.getUniformLocation(name)
    if (!location) return

    const gl = this.gl

    if (typeof value === 'number') {
      gl.uniform1f(location, value)
    } else {
      const arr = value instanceof Float32Array ? value : new Float32Array(value)
      switch (arr.length) {
        case 2:
          gl.uniform2fv(location, arr)
          break
        case 3:
          gl.uniform3fv(location, arr)
          break
        case 4:
          gl.uniform4fv(location, arr)
          break
        case 9:
          gl.uniformMatrix3fv(location, false, arr)
          break
        case 16:
          gl.uniformMatrix4fv(location, false, arr)
          break
      }
    }
  }

  destroy() {
    if (this.program) {
      this.gl.deleteProgram(this.program)
      this.program = null
    }
    this.uniformLocations.clear()
    this.attribLocations.clear()
  }
}

/**
 * Unified vertex shader
 *
 * `a_position` arrives in WORLD space: the batch renderer pre-transforms each
 * item's local vertices by its model matrix on the CPU (that is what enables
 * one VBO / one draw call for many items). The shader then applies the camera
 * view + projection: gl_Position = proj * view * worldPos.
 *
 * 2D scenes use the identity view + orthographic projection; 3D scenes use a
 * camera's lookAt view + perspective projection. Same pipeline either way.
 */
export const DEFAULT_VERTEX_SHADER = `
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
  // a_position is in WORLD space (batch pre-transforms on CPU)
  v_worldPos = a_position;
  // FogExp2 uses view-space depth, exactly like three.js.
  v_fogDepth = -viewPos.z;
}
`

/**
 * Default fragment shader (supports optional texture sampling + per-pixel
 * directional lighting from world-space normals + shadow mapping).
 */
export const DEFAULT_FRAGMENT_SHADER = `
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
/** Hemisphere ground colour — the ambient term fades to it on downward faces. */
uniform vec3 u_ground;
/** Directional (sun) intensity. */
uniform float u_sun;

uniform vec3 u_fogColor;
uniform float u_fogDensity;
uniform bool u_useFog;
/**
 * Mix the fog AFTER the tonemap + output transfer, which is where three.js
 * applies it. The fog colour is then an output-space value, so a scene tuned
 * against a three.js reference reproduces its haze exactly.
 */
uniform bool u_fogPost;

uniform sampler2D u_shadowMap;
uniform mat4 u_shadowMatrix;
/** World-space surface grain (see the speckle block in main). */
uniform sampler2D u_speckle;
uniform float u_speckleStrength;
uniform bool u_useShadow;
uniform bool u_skipTonemap;
/**
 * Output transfer mode: 0 = no tone mapping, 1 = ACES filmic curve before the
 * output transfer, 2 = linear HDR (post-processing owns tone mapping and the
 * output transfer, so the colour is written untouched).
 */
uniform int u_useTonemap;
/**
 * Write the standard sRGB transfer curve instead of the historical 1/1.15
 * gamma lift. Set by the colorSpace: 'srgb' render option; the host is then
 * responsible for handing the renderer LINEAR colours (see srgbToLinear).
 */
uniform bool u_srgbOut;
/**
 * Alpha below this is thrown away instead of blended. 0 disables the test.
 *
 * Pixel art has to be CUT OUT, not blended: a tile's transparent region must not
 * write depth (or the hole would occlude what stands behind it), and its opaque
 * region must write depth (or nothing could occlude the tile). Blending cannot
 * do both, so a sprite-based world drawn as depth-tested quads needs this.
 */
uniform float u_alphaCutoff;

void main() {
  vec4 base = u_useTexture ? texture2D(u_texture, v_texCoord) : vec4(1.0, 1.0, 1.0, 1.0);
  vec3 color = base.rgb * v_color.rgb;
  float alpha = base.a * v_color.a;
  if (u_alphaCutoff > 0.0 && alpha < u_alphaCutoff) discard;

  // World-space surface grain: two samples of the speckle texture at
  // different scales modulate the albedo (the original's Wa material hook).
  if (u_speckleStrength > 0.0) {
    vec2 uvStrata = v_worldPos.xz + v_worldPos.y * vec2(0.424, 0.876);
    vec3 grain = texture2D(u_speckle, uvStrata * 0.34).rgb - 0.5;
    float worn = texture2D(u_speckle, uvStrata * 0.052).r - 0.5;
    color *= 1.0 + u_speckleStrength * (0.194 * grain.r + 0.24 * grain.g + 0.58 * grain.b + 0.17 * worn);
  }

  // Shadow factor: 1 = lit, 0 = fully shadowed. Shadows block the sun only —
  // the hemisphere ambient still reaches the surface (three.js / physically
  // based shadowing).
  float shadowFactor = 1.0;
  if (u_useShadow) {
    vec4 sp = u_shadowMatrix * vec4(v_worldPos, 1.0);
    vec3 ndc = sp.xyz / sp.w;
    vec3 uvz = ndc * 0.5 + 0.5;
    if (uvz.x >= 0.0 && uvz.x <= 1.0 && uvz.y >= 0.0 && uvz.y <= 1.0 && uvz.z >= 0.0 && uvz.z <= 1.0) {
      float cur = uvz.z;
      // Small bias — the ortho depth range is ~200 world units, so a bias of
      // 0.001 in [0,1] depth = ~0.2 units (enough for acne, not hiding shadows).
      float bias = 0.001;
      float shadow = 0.0;
      // 3x3 taps with a wider spacing: the same penumbra as the old 5x5 for
      // 9 samples instead of 25. The shadow lookup is the single most
      // expensive thing in the fragment shader, and 25 taps per fragment is
      // what made MSAA unusable.
      float texel = 8.0 / 2048.0;
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          float sd = texture2D(u_shadowMap, uvz.xy + vec2(float(x), float(y)) * texel).r;
          shadow += (sd < cur - bias) ? 0.0 : 1.0;
        }
      }
      shadowFactor = shadow / 9.0;
    }
  }

  if (u_useLighting) {
    vec3 n = normalize(v_normal);
    vec3 l = normalize(u_lightDir);
    float diff = max(dot(n, l), 0.0);
    // Hemisphere ambient: the sky colour on upward faces, the ground bounce on
    // downward ones. With ground == ambient and sun == 0.8 this is exactly the
    // old flat ambient + 0.8 * diff, so existing scenes are unchanged.
    vec3 hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y);
    color *= hemi + u_sun * diff * shadowFactor;
  }

  // Exponential-squared fog. u_useFog is a per-group uniform so a distant
  // silhouette can opt out (see ShapeOptions.fog); u_fogPost decides whether
  // the mix happens here (linear, physically ordered) or after the output
  // transfer (three.js order).
  float fogFactor = 0.0;
  if (u_useFog) {
    fogFactor = clamp(1.0 - exp(-u_fogDensity * u_fogDensity * v_fogDepth * v_fogDepth), 0.0, 1.0);
    if (!u_fogPost) color = mix(color, u_fogColor, fogFactor);
  }

  // Godot tonemap_mode = 2 (ACES). Apply the curve to the unclamped HDR value
  // so highlights roll off smoothly, then clamp and encode. Skybox skips
  // tonemapping so the panorama keeps its original vivid colours.
  // Slight gamma lift after ACES to match the original's bright ground.
  if (u_useTonemap == 2) {
    // Linear HDR target: post-processing owns the output transfer.
  } else if (!u_skipTonemap) {
    color = max(color, 0.0);
    if (u_useTonemap == 1) {
      color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
    }
    color = clamp(color, 0.0, 1.0);
    if (u_srgbOut) {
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

  if (u_useFog && u_fogPost) color = mix(color, u_fogColor, fogFactor);

  gl_FragColor = vec4(color, alpha);
}
`

/**
 * WebGL2 (ES 3.00) vertex shader — same math as DEFAULT_VERTEX_SHADER with
 * ES 3.00 syntax (in/out), the frame uniforms (view + projection) moved
 * into a std140 UBO block so they upload once per frame instead of once per
 * group, and a per-vertex texture index for multi-texture merged draws
 * (validated by benchmark/gfx A/B E3 + E4).
 */
export const DEFAULT_VERTEX_SHADER_ES3 = `#version 300 es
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
  // a_position is in WORLD space (batch pre-transforms on CPU)
  v_worldPos = a_position;
  v_fogDepth = -viewPos.z;
  v_texIdx = int(a_texIndex);
}
`

/**
 * WebGL2 (ES 3.00) fragment shader — same math as DEFAULT_FRAGMENT_SHADER
 * with ES 3.00 syntax (in varyings, texture(), out color) and a 4-slot
 * sampler array so one draw call can merge up to 4 textures (A/B E4).
 */
export const DEFAULT_FRAGMENT_SHADER_ES3 = `#version 300 es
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
/** Hemisphere ground colour — the ambient term fades to it on downward faces. */
uniform vec3 u_ground;
/** Directional (sun) intensity. */
uniform float u_sun;

uniform vec3 u_fogColor;
uniform float u_fogDensity;
uniform bool u_useFog;
/**
 * Mix the fog AFTER the tonemap + output transfer, which is where three.js
 * applies it. The fog colour is then an output-space value, so a scene tuned
 * against a three.js reference reproduces its haze exactly.
 */
uniform bool u_fogPost;

uniform sampler2D u_shadowMap;
uniform mat4 u_shadowMatrix;
/** World-space surface grain (see the speckle block in main). */
uniform sampler2D u_speckle;
uniform float u_speckleStrength;
uniform bool u_useShadow;
uniform bool u_skipTonemap;
/**
 * Output transfer mode: 0 = no tone mapping, 1 = ACES filmic curve before the
 * output transfer, 2 = linear HDR (post-processing owns tone mapping and the
 * output transfer, so the colour is written untouched).
 */
uniform int u_useTonemap;
/**
 * Write the standard sRGB transfer curve instead of the historical 1/1.15
 * gamma lift. Set by the colorSpace: 'srgb' render option; the host is then
 * responsible for handing the renderer LINEAR colours (see srgbToLinear).
 */
uniform bool u_srgbOut;
/**
 * Alpha below this is thrown away instead of blended. 0 disables the test.
 *
 * Pixel art has to be CUT OUT, not blended: a tile's transparent region must not
 * write depth (or the hole would occlude what stands behind it), and its opaque
 * region must write depth (or nothing could occlude the tile). Blending cannot
 * do both, so a sprite-based world drawn as depth-tested quads needs this.
 */
uniform float u_alphaCutoff;

out vec4 fragColor;

void main() {
  vec4 base;
  if (u_useTexture) {
    // GLSL ES forbids dynamic sampler-array indexing (ANGLE rejects even
    // loop-index forms) — fully unrolled constant-index chain.
    if (v_texIdx == 0) { base = texture(u_tex[0], v_texCoord); }
    else if (v_texIdx == 1) { base = texture(u_tex[1], v_texCoord); }
    else if (v_texIdx == 2) { base = texture(u_tex[2], v_texCoord); }
    else { base = texture(u_tex[3], v_texCoord); }
  } else {
    base = vec4(1.0, 1.0, 1.0, 1.0);
  }
  vec3 color = base.rgb * v_color.rgb;
  float alpha = base.a * v_color.a;
  if (u_alphaCutoff > 0.0 && alpha < u_alphaCutoff) discard;

  // World-space surface grain: two samples of the speckle texture at
  // different scales modulate the albedo (the original's Wa material hook).
  if (u_speckleStrength > 0.0) {
    vec2 uvStrata = v_worldPos.xz + v_worldPos.y * vec2(0.424, 0.876);
    vec3 grain = texture(u_speckle, uvStrata * 0.34).rgb - 0.5;
    float worn = texture(u_speckle, uvStrata * 0.052).r - 0.5;
    color *= 1.0 + u_speckleStrength * (0.194 * grain.r + 0.24 * grain.g + 0.58 * grain.b + 0.17 * worn);
  }

  // Shadow factor: 1 = lit, 0 = fully shadowed. Shadows block the sun only —
  // the hemisphere ambient still reaches the surface (three.js / physically
  // based shadowing).
  float shadowFactor = 1.0;
  if (u_useShadow) {
    vec4 sp = u_shadowMatrix * vec4(v_worldPos, 1.0);
    vec3 ndc = sp.xyz / sp.w;
    vec3 uvz = ndc * 0.5 + 0.5;
    if (uvz.x >= 0.0 && uvz.x <= 1.0 && uvz.y >= 0.0 && uvz.y <= 1.0 && uvz.z >= 0.0 && uvz.z <= 1.0) {
      float cur = uvz.z;
      // Small bias — the ortho depth range is ~200 world units, so a bias of
      // 0.001 in [0,1] depth = ~0.2 units (enough for acne, not hiding shadows).
      float bias = 0.001;
      float shadow = 0.0;
      // 3x3 taps with a wider spacing: the same penumbra as the old 5x5 for
      // 9 samples instead of 25. The shadow lookup is the single most
      // expensive thing in the fragment shader, and 25 taps per fragment is
      // what made MSAA unusable.
      float texel = 8.0 / 2048.0;
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          float sd = texture(u_shadowMap, uvz.xy + vec2(float(x), float(y)) * texel).r;
          shadow += (sd < cur - bias) ? 0.0 : 1.0;
        }
      }
      shadowFactor = shadow / 9.0;
    }
  }

  if (u_useLighting) {
    vec3 n = normalize(v_normal);
    vec3 l = normalize(u_lightDir);
    float diff = max(dot(n, l), 0.0);
    // Hemisphere ambient: the sky colour on upward faces, the ground bounce on
    // downward ones. With ground == ambient and sun == 0.8 this is exactly the
    // old flat ambient + 0.8 * diff, so existing scenes are unchanged.
    vec3 hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y);
    color *= hemi + u_sun * diff * shadowFactor;
  }

  // Exponential-squared fog. u_useFog is a per-group uniform so a distant
  // silhouette can opt out (see ShapeOptions.fog); u_fogPost decides whether
  // the mix happens here (linear, physically ordered) or after the output
  // transfer (three.js order).
  float fogFactor = 0.0;
  if (u_useFog) {
    fogFactor = clamp(1.0 - exp(-u_fogDensity * u_fogDensity * v_fogDepth * v_fogDepth), 0.0, 1.0);
    if (!u_fogPost) color = mix(color, u_fogColor, fogFactor);
  }

  // Godot tonemap_mode = 2 (ACES). Apply the curve to the unclamped HDR value
  // so highlights roll off smoothly, then clamp and encode. Skybox skips
  // tonemapping so the panorama keeps its original vivid colours.
  // Slight gamma lift after ACES to match the original's bright ground.
  if (u_useTonemap == 2) {
    // Linear HDR target: post-processing owns the output transfer.
  } else if (!u_skipTonemap) {
    color = max(color, 0.0);
    if (u_useTonemap == 1) {
      color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
    }
    color = clamp(color, 0.0, 1.0);
    if (u_srgbOut) {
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

  if (u_useFog && u_fogPost) color = mix(color, u_fogColor, fogFactor);

  fragColor = vec4(color, alpha);
}
`

/**
 * WebGL2 instanced vertex shader (3D unified)
 */
export const INSTANCED_VERTEX_SHADER = `#version 300 es
in vec3 a_position;
in vec3 a_translation;
in vec3 a_rotation;
in vec3 a_scale;
in vec4 a_color;

uniform mat4 u_view;
uniform mat4 u_projection;

out vec4 v_color;

mat4 createRotationMatrix(vec3 rot) {
  float cx = cos(rot.x), sx = sin(rot.x);
  float cy = cos(rot.y), sy = sin(rot.y);
  float cz = cos(rot.z), sz = sin(rot.z);
  
  mat4 rx = mat4(
    1.0, 0.0, 0.0, 0.0,
    0.0, cx, sx, 0.0,
    0.0, -sx, cx, 0.0,
    0.0, 0.0, 0.0, 1.0
  );
  
  mat4 ry = mat4(
    cy, 0.0, -sy, 0.0,
    0.0, 1.0, 0.0, 0.0,
    sy, 0.0, cy, 0.0,
    0.0, 0.0, 0.0, 1.0
  );
  
  mat4 rz = mat4(
    cz, sz, 0.0, 0.0,
    -sz, cz, 0.0, 0.0,
    0.0, 0.0, 1.0, 0.0,
    0.0, 0.0, 0.0, 1.0
  );
  
  return rz * ry * rx;
}

void main() {
  mat4 scaleMat = mat4(
    a_scale.x, 0.0, 0.0, 0.0,
    0.0, a_scale.y, 0.0, 0.0,
    0.0, 0.0, a_scale.z, 0.0,
    0.0, 0.0, 0.0, 1.0
  );
  
  mat4 rotationMat = createRotationMatrix(a_rotation);
  
  vec4 scaledPos = scaleMat * vec4(a_position, 1.0);
  vec4 rotatedPos = rotationMat * scaledPos;
  vec4 worldPos = rotatedPos + vec4(a_translation, 0.0);
  
  vec4 viewPos = u_view * worldPos;
  gl_Position = u_projection * viewPos;
  v_color = a_color;
}
`

/**
 * WebGL2 instanced fragment shader
 */
export const INSTANCED_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec4 v_color;
out vec4 fragColor;

void main() {
  fragColor = v_color;
}
`
