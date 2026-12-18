/**
 * Chapter 14 — Textures & UV: mapping images onto triangles.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function rgbCss(rgb) {
    return 'rgb(' +
      Math.round(clamp01(rgb[0]) * 255) + ',' +
      Math.round(clamp01(rgb[1]) * 255) + ',' +
      Math.round(clamp01(rgb[2]) * 255) + ')';
  }

  function rgbHex(rgb) {
    return T.color.toHex({ r: clamp01(rgb[0]), g: clamp01(rgb[1]), b: clamp01(rgb[2]), a: 1 });
  }

  // ---------------------------------------------------------------------------
  // Shaders (GLSL ES 1.00 so they run on both WebGL1 and WebGL2)
  // ---------------------------------------------------------------------------

  var UV_VS = [
    'attribute vec2 a_pos;',
    'attribute vec2 a_uv;',
    'uniform mat4 u_proj;',
    'uniform vec2 u_uvScale;',
    'uniform vec2 u_uvOffset;',
    'varying vec2 v_uv;',
    'varying vec2 v_quadUv;',
    'void main() {',
    '  gl_Position = u_proj * vec4(a_pos, 0.0, 1.0);',
    '  v_quadUv = a_uv;',
    '  v_uv = a_uv * u_uvScale + u_uvOffset;',
    '}',
  ].join('\n');

  var UV_FS = [
    'precision mediump float;',
    'uniform sampler2D u_tex;',
    'uniform float u_showGrid;',
    'varying vec2 v_uv;',
    'varying vec2 v_quadUv;',
    'void main() {',
    '  vec4 c = texture2D(u_tex, v_uv);',
    '  if (u_showGrid > 0.5) {',
    '    vec2 g = fract(v_quadUv * 4.0);',
    '    float lx = 1.0 - step(0.035, min(g.x, 1.0 - g.x));',
    '    float ly = 1.0 - step(0.035, min(g.y, 1.0 - g.y));',
    '    float line = max(lx, ly);',
    '    c.rgb = mix(c.rgb, vec3(1.0, 0.72, 0.01), line * 0.85);',
    '  }',
    '  gl_FragColor = c;',
    '}',
  ].join('\n');

  var ATLAS_VS = [
    'attribute vec2 a_pos;',
    'attribute vec2 a_uv;',
    'uniform mat4 u_proj;',
    'varying vec2 v_uv;',
    'void main() {',
    '  gl_Position = u_proj * vec4(a_pos, 0.0, 1.0);',
    '  v_uv = a_uv;',
    '}',
  ].join('\n');

  var ATLAS_FS = [
    'precision mediump float;',
    'uniform sampler2D u_tex;',
    'varying vec2 v_uv;',
    'void main() {',
    '  gl_FragColor = texture2D(u_tex, v_uv);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Three-backend shader references for T.shaderTabs
  // ---------------------------------------------------------------------------

  var UV_WGSL = `struct Uniforms {
  proj: mat4x4<f32>,
  uvScale: vec2<f32>,
  uvOffset: vec2<f32>,
  showGrid: f32,
};

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var u_tex: texture_2d<f32>;
@group(0) @binding(2) var u_sampler: sampler;

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) quadUv: vec2<f32>,
};

struct FsIn {
  @location(0) uv: vec2<f32>,
  @location(1) quadUv: vec2<f32>,
};

@vertex
fn vs_main(
  @location(0) a_pos: vec2<f32>,
  @location(1) a_uv: vec2<f32>,
) -> VsOut {
  var out: VsOut;
  out.position = u.proj * vec4<f32>(a_pos, 0.0, 1.0);
  out.quadUv = a_uv;
  out.uv = a_uv * u.uvScale + u.uvOffset;
  return out;
}

@fragment
fn fs_main(input: FsIn) -> @location(0) vec4<f32> {
  // textureSample must be called from uniform control flow; this call is
  // before the showGrid branch, so it is legal.
  var c = textureSample(u_tex, u_sampler, input.uv);
  if (u.showGrid > 0.5) {
    let g = fract(input.quadUv * 4.0);
    let lx = 1.0 - step(0.035, min(g.x, 1.0 - g.x));
    let ly = 1.0 - step(0.035, min(g.y, 1.0 - g.y));
    let line = max(lx, ly);
    c = vec4<f32>(mix(c.rgb, vec3<f32>(1.0, 0.72, 0.01), line * 0.85), c.a);
  }
  return c;
}`;

  var UV_GLSL3 = `#version 300 es
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;
uniform mat4 u_proj;
uniform vec2 u_uvScale;
uniform vec2 u_uvOffset;
out vec2 v_uv;
out vec2 v_quadUv;
void main() {
  gl_Position = u_proj * vec4(a_pos, 0.0, 1.0);
  v_quadUv = a_uv;
  v_uv = a_uv * u_uvScale + u_uvOffset;
}

// --- fragment shader ---
#version 300 es
precision mediump float;
uniform sampler2D u_tex;
uniform float u_showGrid;
in vec2 v_uv;
in vec2 v_quadUv;
out vec4 fragColor;
void main() {
  vec4 c = texture(u_tex, v_uv);
  if (u_showGrid > 0.5) {
    vec2 g = fract(v_quadUv * 4.0);
    float lx = 1.0 - step(0.035, min(g.x, 1.0 - g.x));
    float ly = 1.0 - step(0.035, min(g.y, 1.0 - g.y));
    float line = max(lx, ly);
    c.rgb = mix(c.rgb, vec3(1.0, 0.72, 0.01), line * 0.85);
  }
  fragColor = c;
}`;

  var UV_GLSL1 = '// --- vertex shader ---\n' + UV_VS + '\n\n// --- fragment shader ---\n' + UV_FS;

  var MULTI_WGSL = `struct Uniforms {
  proj: mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> u: Uniforms;
@group(0) @binding(1) var u_tex0: texture_2d<f32>;
@group(0) @binding(2) var u_tex1: texture_2d<f32>;
@group(0) @binding(3) var u_tex2: texture_2d<f32>;
@group(0) @binding(4) var u_tex3: texture_2d<f32>;
// Per-slot samplers (the full engine block also binds shadow/speckle
// textures and samplers between these; trimmed for this snippet).
@group(0) @binding(5) var u_sampler0: sampler;
@group(0) @binding(8) var u_sampler1: sampler;
@group(0) @binding(9) var u_sampler2: sampler;
@group(0) @binding(10) var u_sampler3: sampler;

struct VsIn {
  @location(0) position: vec2<f32>,
  @location(1) texCoord: vec2<f32>,
  @location(2) texIndex: f32,
};

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) texCoord: vec2<f32>,
  @location(1) @interpolate(flat) texIdx: i32,
};

@vertex
fn vs_main(input: VsIn) -> VsOut {
  var out: VsOut;
  out.position = u.proj * vec4<f32>(input.position, 0.0, 1.0);
  out.texCoord = input.texCoord;
  out.texIdx = i32(input.texIndex);
  return out;
}

struct FsIn {
  @location(0) texCoord: vec2<f32>,
  @location(1) @interpolate(flat) texIdx: i32,
};

@fragment
fn fs_main(input: FsIn) -> @location(0) vec4<f32> {
  // WGSL only allows implicit-derivative textureSample in uniform control
  // flow; the flat texIdx branch is non-uniform. Take the derivatives once
  // (uniform) and sample with textureSampleGrad so each slot's sampler still
  // selects the right mip level.
  let dx = dpdx(input.texCoord);
  let dy = dpdy(input.texCoord);
  var base: vec4<f32>;
  if (input.texIdx == 0) {
    base = textureSampleGrad(u_tex0, u_sampler0, input.texCoord, dx, dy);
  } else if (input.texIdx == 1) {
    base = textureSampleGrad(u_tex1, u_sampler1, input.texCoord, dx, dy);
  } else if (input.texIdx == 2) {
    base = textureSampleGrad(u_tex2, u_sampler2, input.texCoord, dx, dy);
  } else {
    base = textureSampleGrad(u_tex3, u_sampler3, input.texCoord, dx, dy);
  }
  return base;
}`;

  var MULTI_GLSL3 = `#version 300 es
layout(location = 0) in vec2 a_position;
layout(location = 1) in vec2 a_texCoord;
layout(location = 2) in float a_texIndex;
uniform mat4 u_proj;
out vec2 v_texCoord;
flat out int v_texIdx;
void main() {
  gl_Position = u_proj * vec4(a_position, 0.0, 1.0);
  v_texCoord = a_texCoord;
  v_texIdx = int(a_texIndex);
}

// --- fragment shader ---
#version 300 es
precision mediump float;
in vec2 v_texCoord;
flat in int v_texIdx;
uniform sampler2D u_tex[4];
out vec4 fragColor;
void main() {
  vec4 base;
  // GLSL ES forbids dynamic sampler-array indexing (ANGLE rejects even
  // loop-index forms) — fully unrolled constant-index chain.
  if (v_texIdx == 0) { base = texture(u_tex[0], v_texCoord); }
  else if (v_texIdx == 1) { base = texture(u_tex[1], v_texCoord); }
  else if (v_texIdx == 2) { base = texture(u_tex[2], v_texCoord); }
  else { base = texture(u_tex[3], v_texCoord); }
  fragColor = base;
}`;

  var MULTI_GLSL1 = `// --- vertex shader ---
attribute vec2 a_position;
attribute vec2 a_texCoord;
uniform mat4 u_proj;
varying vec2 v_texCoord;
void main() {
  gl_Position = u_proj * vec4(a_position, 0.0, 1.0);
  v_texCoord = a_texCoord;
}

// --- fragment shader ---
precision mediump float;
uniform sampler2D u_tex;
varying vec2 v_texCoord;
void main() {
  gl_FragColor = texture2D(u_tex, v_texCoord);
}`;

  // ---------------------------------------------------------------------------
  // Procedural textures (no external assets)
  // ---------------------------------------------------------------------------

  function makeCheckerTexture() {
    var c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    var ctx = c.getContext('2d');
    var cells = 8;
    var cell = 16;
    for (var y = 0; y < cells; y++) {
      for (var x = 0; x < cells; x++) {
        ctx.fillStyle = ((x + y) % 2 === 0) ? '#16264a' : '#4cc9f0';
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
    // Amber border makes REPEAT tiling visible as a grid.
    ctx.strokeStyle = '#ffb703';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 124, 124);
    // Orientation marker in the top-left corner: "F" is upright only when
    // v=0 maps to the top row of the image.
    ctx.fillStyle = 'rgba(6,10,20,0.88)';
    ctx.fillRect(6, 6, 36, 42);
    ctx.fillStyle = '#ffb703';
    ctx.font = 'bold 30px monospace';
    ctx.textBaseline = 'top';
    ctx.fillText('F', 12, 10);
    return c;
  }

  function makeAtlasTexture() {
    var c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    var ctx = c.getContext('2d');
    var cell = 128;
    var sprites = [
      { bg: '#0e1b36', fg: '#4cc9f0', shape: 'circle' },
      { bg: '#1a1236', fg: '#7c5cff', shape: 'triangle' },
      { bg: '#2a1c0a', fg: '#ffb703', shape: 'diamond' },
      { bg: '#0c241c', fg: '#3ddc97', shape: 'ring' },
    ];
    for (var i = 0; i < 4; i++) {
      var cx = (i % 2) * cell;
      var cy = Math.floor(i / 2) * cell;
      var s = sprites[i];
      ctx.fillStyle = s.bg;
      ctx.fillRect(cx, cy, cell, cell);
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx + 1, cy + 1, cell - 2, cell - 2);
      ctx.fillStyle = s.fg;
      ctx.strokeStyle = s.fg;
      var mx = cx + cell / 2;
      var my = cy + cell / 2;
      if (s.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(mx, my, 38, 0, Math.PI * 2);
        ctx.fill();
      } else if (s.shape === 'triangle') {
        ctx.beginPath();
        ctx.moveTo(mx, my - 44);
        ctx.lineTo(mx + 44, my + 36);
        ctx.lineTo(mx - 44, my + 36);
        ctx.closePath();
        ctx.fill();
      } else if (s.shape === 'diamond') {
        ctx.beginPath();
        ctx.moveTo(mx, my - 46);
        ctx.lineTo(mx + 46, my);
        ctx.lineTo(mx, my + 46);
        ctx.lineTo(mx - 46, my);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.arc(mx, my, 34, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.font = 'bold 16px monospace';
      ctx.textBaseline = 'top';
      ctx.fillText(String(i), cx + 10, cy + 8);
    }
    return c;
  }

  function uploadTexture(gl, source) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // gfx does not flip Y on upload: v=0 is the top row of the source image.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  // ---------------------------------------------------------------------------
  // 2D previews
  // ---------------------------------------------------------------------------

  function drawUvPreview(ctx, w, h, tex, filter, wrap, scale, ox, oy) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#060a14';
    ctx.fillRect(0, 0, w, h);

    var S = Math.min(w, h) - 28;
    var x0 = (w - S) / 2;
    var y0 = (h - S) / 2;

    ctx.save();
    ctx.imageSmoothingEnabled = filter === 'linear';
    if (wrap === 'repeat') {
      var pat = ctx.createPattern(tex, 'repeat');
      if (pat) {
        var k = S / tex.width;
        ctx.save();
        ctx.translate(x0, y0);
        ctx.scale(k, k);
        ctx.fillStyle = pat;
        ctx.fillRect(-x0 / k, -y0 / k, w / k, h / k);
        ctx.restore();
      }
    } else {
      ctx.drawImage(tex, x0, y0, S, S);
      // Darken everything outside the [0,1] texture square.
      ctx.fillStyle = 'rgba(6,10,20,0.78)';
      ctx.fillRect(0, 0, w, y0);
      ctx.fillRect(0, y0 + S, w, h - y0 - S);
      ctx.fillRect(0, y0, x0, S);
      ctx.fillRect(x0 + S, y0, w - x0 - S, S);
    }
    ctx.restore();

    // The UV window the quad samples: [offset, offset + scale].
    var rx = x0 + ox * S;
    var ry = y0 + oy * S;
    var rw = scale * S;
    var rh = scale * S;

    if (wrap === 'clamp') {
      // Highlight only the part of the window outside [0,1]: it samples edge texels.
      ctx.save();
      ctx.beginPath();
      ctx.rect(rx, ry, rw, rh);
      ctx.clip();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.rect(x0, y0, S, S);
      ctx.fillStyle = 'rgba(255,183,3,0.14)';
      ctx.fill('evenodd');
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = '#ffb703';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffb703';
    ctx.font = '11px monospace';
    ctx.fillText('UV 窗口', T.clamp(rx + 4, 4, w - 60), T.clamp(ry - 6, 12, h - 6));
    ctx.restore();

    ctx.strokeStyle = 'rgba(76,201,240,0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, S - 1, S - 1);
  }

  function drawAtlasPreview(ctx, w, h, atlas, selected) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#060a14';
    ctx.fillRect(0, 0, w, h);

    var S = Math.min(w, h) - 28;
    var x0 = (w - S) / 2;
    var y0 = (h - S) / 2;

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(atlas, x0, y0, S, S);

    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0 + S / 2, y0);
    ctx.lineTo(x0 + S / 2, y0 + S);
    ctx.moveTo(x0, y0 + S / 2);
    ctx.lineTo(x0 + S, y0 + S / 2);
    ctx.stroke();

    var cx = selected % 2;
    var cy = Math.floor(selected / 2);
    var rx = x0 + cx * S / 2;
    var ry = y0 + cy * S / 2;
    ctx.strokeStyle = '#ffb703';
    ctx.lineWidth = 3;
    ctx.strokeRect(rx + 2, ry + 2, S / 2 - 4, S / 2 - 4);

    ctx.fillStyle = '#ffb703';
    ctx.font = '11px monospace';
    ctx.fillText(
      'UV (' + (cx * 0.5).toFixed(1) + ',' + (cy * 0.5).toFixed(1) + ') → (' +
      ((cx + 1) * 0.5).toFixed(1) + ',' + ((cy + 1) * 0.5).toFixed(1) + ')',
      10, h - 8
    );
  }

  // ---------------------------------------------------------------------------
  // Source excerpts
  // ---------------------------------------------------------------------------

  var EX_TEXTURE_OPTIONS = [
    "export interface TextureOptions {",
    "  /** Wrap mode for S (U) axis. Defaults to CLAMP_TO_EDGE. */",
    "  wrapS?: number",
    "  /** Wrap mode for T (V) axis. Defaults to CLAMP_TO_EDGE. */",
    "  wrapT?: number",
    "  /** Minification filter. Defaults to NEAREST. */",
    "  minFilter?: number",
    "  /** Magnification filter. Defaults to NEAREST. */",
    "  magFilter?: number",
    "  /**",
    "   * Decode the bitmap from sRGB to linear when sampling (WebGL2 uploads it as",
    "   * `SRGB8_ALPHA8`). Use for colour textures in a `colorSpace: 'srgb'` scene —",
    "   * the renderer then writes the sRGB curve back out, so the texture round-trips",
    "   * instead of being brightened twice.",
    "   */",
    "  srgb?: boolean",
    "}",
  ].join('\n');

  var EX_CREATE_TEXTURE = [
    "export function createTexture(gl, source, options?) {",
    "  // 按 (gl context, source, options) 查缓存；命中后用 gl.isTexture 校验",
    "  const texture = gl.createTexture()",
    "  gl.bindTexture(gl.TEXTURE_2D, texture)",
    "  // pixelStore 是上下文全局状态：上传前显式归一化，结束后恢复旧值",
    "  gl.pixelStorei(UNPACK_FLIP_Y, false)",
    "  gl.pixelStorei(UNPACK_PREMULTIPLY_ALPHA, false)",
    "  gl.pixelStorei(UNPACK_COLORSPACE_CONVERSION, PIXEL_STORE_NONE)",
    "  // WebGL2 可按 srgb 选项上传 SRGB8_ALPHA8 在硬件里解码；WebGL1 保持 RGBA",
    "  const internalFormat = options?.srgb && gl.SRGB8_ALPHA8 ? gl.SRGB8_ALPHA8 : gl.RGBA",
    "  // 源类型分支：RawPixelSource（直接字节）/ CompressedTextureSource / 位图源",
    "  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, gl.RGBA, gl.UNSIGNED_BYTE, source)",
    "  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, options?.wrapS ?? gl.CLAMP_TO_EDGE)",
    "  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, options?.wrapT ?? gl.CLAMP_TO_EDGE)",
    "  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, options?.magFilter ?? gl.NEAREST)",
    "  // mipmap 过滤器：位图/原始像素可生成时 generateMipmap + 各向异性（≤16×）；",
    "  // WebGL1 NPOT 或只有单级的压缩纹理无法满足 mipmap，minFilter 回退为非 mip 过滤",
    "  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter)",
    "  // finally: 恢复调用前的 pixelStore 状态",
    "  gl.bindTexture(gl.TEXTURE_2D, null)",
    "  return texture",
    "}",
  ].join('\n');

  var EX_TEX_INDEX = [
    "// Single-texture groups use the dedicated all-zero texIndex buffer",
    "// (baked into their VAO), so a previous multi-texture draw's non-zero",
    "// slot indices can never be sampled. Only multi-texture groups upload",
    "// the transform loop's slot indices.",
    "if (textures.length > 1) {",
    "  gl.bindBuffer(gl.ARRAY_BUFFER, this.texIndexBuffer)",
    "  gl.bufferSubData(gl.ARRAY_BUFFER, 0, texIndices.subarray(0, totalVertices))",
    "}",
    "",
    "// getVao(): single-texture/sealed groups read the all-zero buffer",
    "gl2.bindBuffer(gl2.ARRAY_BUFFER, zeroTexIndex ? this.texIndexZeroBuffer : this.texIndexBuffer)",
    "gl2.enableVertexAttribArray(this.texIndexLoc)",
    "gl2.vertexAttribPointer(this.texIndexLoc, 1, gl2.FLOAT, false, 0, 0)",
  ].join('\n');

  var EX_BIND_UNITS = [
    "if (hasTexture) {",
    "  if (this.gl2) {",
    "    // 合并绘制：把组内纹理绑定到纹理单元 0..n-1",
    "    for (let s2 = 0; s2 < textures.length; s2++) {",
    "      gl.activeTexture(gl.TEXTURE0 + s2)",
    "      gl.bindTexture(gl.TEXTURE_2D, textures[s2]!)",
    "    }",
    "  } else {",
    "    gl.activeTexture(gl.TEXTURE0)",
    "    gl.bindTexture(gl.TEXTURE_2D, texture!)",
    "  }",
    "  if (this.useTextureLoc) gl.uniform1i(this.useTextureLoc, 1)",
    "}",
  ].join('\n');

  // ---------------------------------------------------------------------------
  // SVG diagrams
  // ---------------------------------------------------------------------------

  var UV_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 820 260" width="820" height="260" role="img" aria-label="UV 坐标与纹理原点示意图">' +
    '<defs>' +
    '<pattern id="ch09-uv-checker" width="20" height="20" patternUnits="userSpaceOnUse">' +
    '<rect width="20" height="20" fill="#16264a"/>' +
    '<rect width="10" height="10" fill="#4cc9f0"/>' +
    '<rect x="10" y="10" width="10" height="10" fill="#4cc9f0"/>' +
    '</pattern>' +
    '<marker id="ch09-uv-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch09-uv-arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '</defs>' +
    '<text x="200" y="20" text-anchor="middle" fill="#dbe8ff" font-size="13" font-weight="700" font-family="ui-monospace, monospace">四边形上的 UV（gfx / 图片约定）</text>' +
    '<rect x="110" y="60" width="180" height="160" fill="url(#ch09-uv-checker)" stroke="#4cc9f0" stroke-width="2"/>' +
    '<text x="100" y="54" text-anchor="end" fill="#4cc9f0" font-size="12" font-family="ui-monospace, monospace">(0,0)</text>' +
    '<text x="300" y="54" text-anchor="start" fill="#4cc9f0" font-size="12" font-family="ui-monospace, monospace">(1,0)</text>' +
    '<text x="300" y="234" text-anchor="start" fill="#4cc9f0" font-size="12" font-family="ui-monospace, monospace">(1,1)</text>' +
    '<text x="100" y="234" text-anchor="end" fill="#4cc9f0" font-size="12" font-family="ui-monospace, monospace">(0,1)</text>' +
    '<line x1="110" y1="48" x2="290" y2="48" stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch09-uv-arrow)"/>' +
    '<text x="200" y="42" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">u →</text>' +
    '<line x1="96" y1="60" x2="96" y2="220" stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch09-uv-arrow)"/>' +
    '<text x="70" y="140" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">v ↓</text>' +
    '<text x="610" y="20" text-anchor="middle" fill="#dbe8ff" font-size="13" font-weight="700" font-family="ui-monospace, monospace">纹理原点：标准 vs 图片</text>' +
    '<text x="495" y="44" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">WebGL / OpenGL</text>' +
    '<rect x="430" y="70" width="130" height="130" fill="url(#ch09-uv-checker)" stroke="#4cc9f0" stroke-width="1.5"/>' +
    '<circle cx="430" cy="200" r="5" fill="#ffb703"/>' +
    '<text x="430" y="222" text-anchor="middle" fill="#ffb703" font-size="11" font-family="ui-monospace, monospace">(0,0) 左下</text>' +
    '<text x="560" y="64" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">(1,1)</text>' +
    '<line x1="418" y1="200" x2="418" y2="72" stroke="#ffb703" stroke-width="1.5" marker-end="url(#ch09-uv-arrow-amber)"/>' +
    '<text x="400" y="140" text-anchor="middle" fill="#ffb703" font-size="11" font-family="ui-monospace, monospace">v ↑</text>' +
    '<text x="695" y="44" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">WebGPU / 图片 / gfx</text>' +
    '<rect x="630" y="70" width="130" height="130" fill="url(#ch09-uv-checker)" stroke="#4cc9f0" stroke-width="1.5"/>' +
    '<circle cx="630" cy="70" r="5" fill="#ffb703"/>' +
    '<text x="640" y="64" text-anchor="start" fill="#ffb703" font-size="11" font-family="ui-monospace, monospace">(0,0) 左上</text>' +
    '<text x="760" y="222" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">(1,1)</text>' +
    '<line x1="618" y1="70" x2="618" y2="198" stroke="#ffb703" stroke-width="1.5" marker-end="url(#ch09-uv-arrow-amber)"/>' +
    '<text x="600" y="140" text-anchor="middle" fill="#ffb703" font-size="11" font-family="ui-monospace, monospace">v ↓</text>' +
    '</svg>' +
    '<div class="diagram-caption">左：gfx 的 UV 约定把 (0,0) 给四边形左上角，v 向下增大 · 右：WebGL / OpenGL 标准原点在左下角，WebGPU 与图片在左上角</div>' +
    '</div>';

  var SAMPLING_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 820 240" width="820" height="240" role="img" aria-label="NEAREST 与 LINEAR 采样对比">' +
    '<defs>' +
    '<marker id="ch09-samp-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#8fa3c4"/></marker>' +
    '</defs>' +
    '<text x="200" y="28" text-anchor="middle" fill="#dbe8ff" font-size="13" font-weight="700" font-family="ui-monospace, monospace">NEAREST：取最近 texel</text>' +
    '<rect x="90" y="60" width="80" height="80" fill="#4cc9f0" stroke="#0b1220" stroke-width="2"/>' +
    '<rect x="170" y="60" width="80" height="80" fill="#7c5cff" stroke="#0b1220" stroke-width="2"/>' +
    '<rect x="90" y="140" width="80" height="80" fill="#ffb703" stroke="#0b1220" stroke-width="2"/>' +
    '<rect x="170" y="140" width="80" height="80" fill="#3ddc97" stroke="#0b1220" stroke-width="2"/>' +
    '<rect x="170" y="140" width="80" height="80" fill="none" stroke="#ffb703" stroke-width="4"/>' +
    '<circle cx="190" cy="160" r="6" fill="#ffffff" stroke="#060a14" stroke-width="2"/>' +
    '<text x="190" y="148" text-anchor="middle" fill="#060a14" font-size="10" font-weight="700" font-family="ui-monospace, monospace">采样点</text>' +
    '<text x="170" y="48" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">u →</text>' +
    '<text x="70" y="140" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">v ↓</text>' +
    '<line x1="270" y1="140" x2="310" y2="140" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch09-samp-arrow)"/>' +
    '<rect x="320" y="115" width="50" height="50" fill="#3ddc97" stroke="#dbe8ff" stroke-width="1.5"/>' +
    '<text x="345" y="105" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">结果</text>' +
    '<text x="345" y="185" text-anchor="middle" fill="#3ddc97" font-size="11" font-family="ui-monospace, monospace">绿色 texel</text>' +
    '<text x="610" y="28" text-anchor="middle" fill="#dbe8ff" font-size="13" font-weight="700" font-family="ui-monospace, monospace">LINEAR：4 个 texel 双线性加权</text>' +
    '<rect x="490" y="60" width="80" height="80" fill="#4cc9f0" stroke="#0b1220" stroke-width="2"/>' +
    '<rect x="570" y="60" width="80" height="80" fill="#7c5cff" stroke="#0b1220" stroke-width="2"/>' +
    '<rect x="490" y="140" width="80" height="80" fill="#ffb703" stroke="#0b1220" stroke-width="2"/>' +
    '<rect x="570" y="140" width="80" height="80" fill="#3ddc97" stroke="#0b1220" stroke-width="2"/>' +
    '<circle cx="590" cy="160" r="6" fill="#ffffff" stroke="#060a14" stroke-width="2"/>' +
    '<rect x="500" y="92" width="36" height="18" rx="4" fill="rgba(6,10,20,0.78)"/>' +
    '<text x="518" y="105" text-anchor="middle" fill="#dbe8ff" font-size="10" font-family="ui-monospace, monospace">0.06</text>' +
    '<rect x="580" y="92" width="36" height="18" rx="4" fill="rgba(6,10,20,0.78)"/>' +
    '<text x="598" y="105" text-anchor="middle" fill="#dbe8ff" font-size="10" font-family="ui-monospace, monospace">0.19</text>' +
    '<rect x="500" y="172" width="36" height="18" rx="4" fill="rgba(6,10,20,0.78)"/>' +
    '<text x="518" y="185" text-anchor="middle" fill="#dbe8ff" font-size="10" font-family="ui-monospace, monospace">0.19</text>' +
    '<rect x="580" y="172" width="36" height="18" rx="4" fill="rgba(6,10,20,0.78)"/>' +
    '<text x="598" y="185" text-anchor="middle" fill="#dbe8ff" font-size="10" font-family="ui-monospace, monospace">0.56</text>' +
    '<text x="570" y="48" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">u →</text>' +
    '<text x="470" y="140" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">v ↓</text>' +
    '<line x1="670" y1="140" x2="710" y2="140" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch09-samp-arrow)"/>' +
    '<rect x="720" y="115" width="50" height="50" fill="#6ebc94" stroke="#dbe8ff" stroke-width="1.5"/>' +
    '<text x="745" y="105" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">结果</text>' +
    '<text x="745" y="185" text-anchor="middle" fill="#6ebc94" font-size="11" font-family="ui-monospace, monospace">加权平均</text>' +
    '</svg>' +
    '<div class="diagram-caption">采样点落在 4 个 texel 之间：NEAREST 只取最近的一个（硬边）；LINEAR 按距离做双线性加权（平滑）。放大时差异最明显。</div>' +
    '</div>';

  var MIPMAP_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 820 280" width="820" height="280" role="img" aria-label="mipmap 层级链与缩小采样示意图">' +
    '<defs>' +
    '<pattern id="ch09-mip-checker" width="16" height="16" patternUnits="userSpaceOnUse">' +
    '<rect width="16" height="16" fill="#16264a"/>' +
    '<rect width="8" height="8" fill="#4cc9f0"/>' +
    '<rect x="8" y="8" width="8" height="8" fill="#4cc9f0"/>' +
    '</pattern>' +
    '<pattern id="ch09-mip-texel" width="20" height="20" patternUnits="userSpaceOnUse">' +
    '<rect width="20" height="20" fill="#16264a"/>' +
    '<rect width="10" height="10" fill="#4cc9f0"/>' +
    '<rect x="10" y="10" width="10" height="10" fill="#4cc9f0"/>' +
    '</pattern>' +
    '<marker id="ch09-mip-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#8fa3c4"/></marker>' +
    '</defs>' +
    '<rect x="30" y="14" width="300" height="252" rx="12" fill="rgba(76,201,240,0.04)" stroke="rgba(76,201,240,0.18)"/>' +
    '<text x="180" y="36" text-anchor="middle" fill="#dbe8ff" font-size="13" font-weight="700" font-family="ui-monospace, monospace">mipmap 链：每级宽高减半</text>' +
    '<rect x="50" y="50" width="80" height="80" fill="url(#ch09-mip-checker)" stroke="#4cc9f0" stroke-width="1.5"/>' +
    '<text x="150" y="95" fill="#dbe8ff" font-size="12" font-family="ui-monospace, monospace">L0 · 128×128</text>' +
    '<rect x="70" y="140" width="40" height="40" fill="url(#ch09-mip-checker)" stroke="#4cc9f0" stroke-width="1.5"/>' +
    '<text x="150" y="165" fill="#dbe8ff" font-size="12" font-family="ui-monospace, monospace">L1 · 64×64</text>' +
    '<rect x="80" y="190" width="20" height="20" fill="url(#ch09-mip-checker)" stroke="#4cc9f0" stroke-width="1.5"/>' +
    '<text x="150" y="205" fill="#dbe8ff" font-size="12" font-family="ui-monospace, monospace">L2 · 32×32</text>' +
    '<rect x="85" y="215" width="10" height="10" fill="url(#ch09-mip-checker)" stroke="#4cc9f0" stroke-width="1.5"/>' +
    '<text x="150" y="225" fill="#dbe8ff" font-size="12" font-family="ui-monospace, monospace">L3 · 16×16</text>' +
    '<rect x="87.5" y="227.5" width="5" height="5" fill="#4cc9f0" stroke="#4cc9f0" stroke-width="1"/>' +
    '<text x="150" y="245" fill="#dbe8ff" font-size="12" font-family="ui-monospace, monospace">L4 · 8×8</text>' +
    '<text x="150" y="262" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">… → L7 · 1×1</text>' +
    '<text x="590" y="40" text-anchor="middle" fill="#dbe8ff" font-size="13" font-weight="700" font-family="ui-monospace, monospace">缩小采样：一个屏幕像素覆盖多个 texel</text>' +
    '<rect x="400" y="70" width="80" height="80" fill="url(#ch09-mip-texel)" stroke="#4cc9f0" stroke-width="1.5"/>' +
    '<rect x="420" y="90" width="40" height="40" fill="none" stroke="#ff6b6b" stroke-width="2" stroke-dasharray="5 4"/>' +
    '<text x="440" y="170" text-anchor="middle" fill="#ff6b6b" font-size="11" font-family="ui-monospace, monospace">1 个屏幕像素的足迹</text>' +
    '<text x="660" y="162" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">4×4 texel 足迹 → L2（32×32）</text>' +
    '<line x1="500" y1="110" x2="550" y2="110" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch09-mip-arrow)"/>' +
    '<text x="525" y="100" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">选择层级</text>' +
    '<rect x="570" y="80" width="200" height="60" rx="10" fill="rgba(124,92,255,0.1)" stroke="#7c5cff"/>' +
    '<text x="670" y="106" text-anchor="middle" fill="#dbe8ff" font-size="12" font-family="ui-monospace, monospace">L2 · 32×32</text>' +
    '<text x="670" y="126" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">或在相邻层级间插值</text>' +
    '<text x="590" y="200" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">屏幕像素覆盖的 texel 越多，选择的 mip 层级越大（纹理越小）</text>' +
    '<text x="590" y="222" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">避免远处纹理闪烁（aliasing）</text>' +
    '</svg>' +
    '<div class="diagram-caption">mipmap 链：每级宽高减半（128→64→32→…→1）。缩小采样时，GPU 根据屏幕像素覆盖的 texel 数量选择层级（或在相邻层级间插值），避免远处纹理闪烁。</div>' +
    '</div>';

  var WRAP_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 820 340" width="820" height="340" role="img" aria-label="REPEAT、CLAMP_TO_EDGE 与 MIRRORED_REPEAT 环绕模式示意图">' +
    '<text x="40" y="24" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">纹理（UV 0..1）</text>' +
    '<rect x="40" y="34" width="40" height="40" fill="#4cc9f0" stroke="#0b1220" stroke-width="1.5"/>' +
    '<rect x="80" y="34" width="40" height="40" fill="#7c5cff" stroke="#0b1220" stroke-width="1.5"/>' +
    '<rect x="120" y="34" width="40" height="40" fill="#ffb703" stroke="#0b1220" stroke-width="1.5"/>' +
    '<rect x="160" y="34" width="40" height="40" fill="#3ddc97" stroke="#0b1220" stroke-width="1.5"/>' +
    '<text x="40" y="90" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">0</text>' +
    '<text x="200" y="90" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">1</text>' +
    '<text x="40" y="120" fill="#4cc9f0" font-size="11" font-family="ui-monospace, monospace">REPEAT</text>' +
    '<rect x="40" y="128" width="40" height="32" fill="#4cc9f0" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="80" y="128" width="40" height="32" fill="#7c5cff" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="120" y="128" width="40" height="32" fill="#ffb703" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="160" y="128" width="40" height="32" fill="#3ddc97" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="200" y="128" width="40" height="32" fill="#4cc9f0" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="240" y="128" width="40" height="32" fill="#7c5cff" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="280" y="128" width="40" height="32" fill="#ffb703" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="320" y="128" width="40" height="32" fill="#3ddc97" stroke="#0b1220" stroke-width="1"/>' +
    '<text x="380" y="148" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">fract(uv)：超出 1 后从头重复</text>' +
    '<text x="40" y="180" fill="#ffb703" font-size="11" font-family="ui-monospace, monospace">CLAMP_TO_EDGE</text>' +
    '<rect x="40" y="188" width="40" height="32" fill="#4cc9f0" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="80" y="188" width="40" height="32" fill="#7c5cff" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="120" y="188" width="40" height="32" fill="#ffb703" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="160" y="188" width="40" height="32" fill="#3ddc97" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="200" y="188" width="40" height="32" fill="#3ddc97" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="240" y="188" width="40" height="32" fill="#3ddc97" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="280" y="188" width="40" height="32" fill="#3ddc97" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="320" y="188" width="40" height="32" fill="#3ddc97" stroke="#0b1220" stroke-width="1"/>' +
    '<text x="380" y="208" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">取边缘 texel：超出 1 后保持最后一个</text>' +
    '<text x="40" y="240" fill="#7c5cff" font-size="11" font-family="ui-monospace, monospace">MIRRORED_REPEAT</text>' +
    '<rect x="40" y="248" width="40" height="32" fill="#4cc9f0" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="80" y="248" width="40" height="32" fill="#7c5cff" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="120" y="248" width="40" height="32" fill="#ffb703" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="160" y="248" width="40" height="32" fill="#3ddc97" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="200" y="248" width="40" height="32" fill="#3ddc97" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="240" y="248" width="40" height="32" fill="#ffb703" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="280" y="248" width="40" height="32" fill="#7c5cff" stroke="#0b1220" stroke-width="1"/>' +
    '<rect x="320" y="248" width="40" height="32" fill="#4cc9f0" stroke="#0b1220" stroke-width="1"/>' +
    '<text x="380" y="268" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">镜像重复：超出 1 后反向</text>' +
    '<line x1="40" y1="300" x2="360" y2="300" stroke="#8fa3c4" stroke-width="1"/>' +
    '<text x="40" y="316" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">0</text>' +
    '<text x="200" y="316" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">1</text>' +
    '<text x="360" y="316" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">2</text>' +
    '</svg>' +
    '<div class="diagram-caption">UV 超出 0..1 时：REPEAT 按小数部分重复；CLAMP_TO_EDGE 取边缘 texel；MIRRORED_REPEAT 镜像重复。图集通常用 CLAMP_TO_EDGE 防止相邻图块渗色。</div>' +
    '</div>';

  var ATLAS_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 820 280" width="820" height="280" role="img" aria-label="2×2 图集与 UV 矩形示意图">' +
    '<defs>' +
    '<marker id="ch09-atlas-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '</defs>' +
    '<text x="150" y="28" text-anchor="middle" fill="#dbe8ff" font-size="13" font-weight="700" font-family="ui-monospace, monospace">2×2 图集（256×256）</text>' +
    '<rect x="60" y="50" width="90" height="90" fill="#0e1b36" stroke="#3a4a6b" stroke-width="1.5"/>' +
    '<circle cx="105" cy="95" r="28" fill="#4cc9f0"/>' +
    '<text x="70" y="66" fill="#dbe8ff" font-size="11" font-family="ui-monospace, monospace">#0</text>' +
    '<rect x="150" y="50" width="90" height="90" fill="#1a1236" stroke="#3a4a6b" stroke-width="1.5"/>' +
    '<polygon points="195,62 230,128 160,128" fill="#7c5cff"/>' +
    '<text x="160" y="66" fill="#dbe8ff" font-size="11" font-family="ui-monospace, monospace">#1</text>' +
    '<rect x="60" y="140" width="90" height="90" fill="#2a1c0a" stroke="#ffb703" stroke-width="3"/>' +
    '<polygon points="105,152 140,185 105,218 70,185" fill="#ffb703"/>' +
    '<text x="70" y="156" fill="#dbe8ff" font-size="11" font-family="ui-monospace, monospace">#2</text>' +
    '<rect x="150" y="140" width="90" height="90" fill="#0c241c" stroke="#3a4a6b" stroke-width="1.5"/>' +
    '<circle cx="195" cy="185" r="24" fill="none" stroke="#3ddc97" stroke-width="10"/>' +
    '<text x="160" y="156" fill="#dbe8ff" font-size="11" font-family="ui-monospace, monospace">#3</text>' +
    '<text x="60" y="42" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">(0,0)</text>' +
    '<text x="240" y="42" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">(1,0)</text>' +
    '<text x="60" y="250" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">(0,1)</text>' +
    '<text x="240" y="250" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">(1,1)</text>' +
    '<text x="150" y="270" text-anchor="middle" fill="#ffb703" font-size="11" font-family="ui-monospace, monospace">选中 #2：UV (0,0.5) → (0.5,1)</text>' +
    '<line x1="150" y1="185" x2="490" y2="140" stroke="#ffb703" stroke-width="1.5" stroke-dasharray="5 4" marker-end="url(#ch09-atlas-arrow)"/>' +
    '<text x="560" y="70" text-anchor="middle" fill="#dbe8ff" font-size="13" font-weight="700" font-family="ui-monospace, monospace">四边形只改 UV 矩形</text>' +
    '<rect x="500" y="90" width="120" height="120" fill="#2a1c0a" stroke="#ffb703" stroke-width="2"/>' +
    '<polygon points="560,110 610,150 560,190 510,150" fill="#ffb703"/>' +
    '<text x="560" y="235" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">UV (0,0.5) → (0.5,1)</text>' +
    '<text x="560" y="258" text-anchor="middle" fill="#3ddc97" font-size="12" font-weight="700" font-family="ui-monospace, monospace">4 个四边形 → 1 次 draw call</text>' +
    '</svg>' +
    '<div class="diagram-caption">图集：一张 256×256 纹理里放 4 个 128×128 精灵。每个四边形只改 UV 矩形（0.5 的步长），纹理绑定不变，所以 4 个四边形可以合并成一次 draw call。</div>' +
    '</div>';

  // ---------------------------------------------------------------------------
  // Chapter
  // ---------------------------------------------------------------------------

  T.registerChapter({
    id: 'textures',
    num: '14',
    group: '渲染',
    title: '纹理与 UV：把图片贴到三角形上',
    subtitle: 'UV 是 0..1 的纹理坐标；采样器决定放大时取最近像素还是线性插值；图集把多张小图打包进一张纹理，批处理才能继续合并。',

    render: function () {
      return (
        '<style>' +
        '@media (max-width: 640px) {' +
        '  #ch09-uv-preview, #ch09-atlas-preview { height: 150px; }' +
        '}' +
        '@media (max-width: 420px) {' +
        '  #ch09-uv-preview, #ch09-atlas-preview { height: 130px; }' +
        '}' +
        '</style>' +
        '<div class="prose">' +
        '<h3>UV 坐标：给每个顶点一个“图片上的位置”</h3>' +
        '<p>纹理（texture）就是 GPU 上的一块二维像素数组，每个像素叫一个 <strong>texel</strong>（texture element，纹理元素）。顶点着色器只负责把顶点放到裁剪空间；光栅化阶段会在三角形内部<strong>插值</strong>所有 varying（顶点着色器传给片元着色器的变量）。所以只要给每个顶点一个 <strong>UV 坐标</strong> <code>(u, v)</code>（可以想成图片上的经纬度），片元着色器拿到的 <code>v_uv</code> 就是当前像素在纹理上的位置。</p>' +
        '<div class="callout tip"><div class="callout-title">术语解释：纹理里的几个词</div>' +
        '<p><strong>UV</strong>：纹理坐标，<code>u</code> 是横向、<code>v</code> 是纵向，通常范围 0..1。<strong>texel</strong>：纹理里的一个像素，和屏幕像素不是一回事。</p>' +
        '<p><strong>采样（sampling）</strong>：按 UV 去纹理上取颜色。<strong>采样器（sampler）</strong>：决定怎么取色的配置（过滤方式 + 环绕模式）。<strong>过滤（filtering）</strong>：放大或缩小时怎么取色——<code>NEAREST</code> 取最近的一个 texel（硬边），<code>LINEAR</code> 取周围 4 个做双线性加权（平滑）。</p>' +
        '<p><strong>mipmap</strong>：提前生成一串逐级缩小一半的纹理（128→64→32→…→1），缩小采样时按屏幕像素覆盖的 texel 数量选层级，避免远处闪烁。<strong>各向异性过滤（anisotropy）</strong>：斜着看地面时，让纹理在倾斜方向也保持清晰。</p>' +
        '<p><strong>环绕模式（wrap mode）</strong>：UV 超出 0..1 后怎么办——<code>REPEAT</code> 重复、<code>CLAMP_TO_EDGE</code> 夹在边缘、<code>MIRRORED_REPEAT</code> 镜像重复。</p>' +
        '<p><strong>图集（atlas）</strong>：把多张小图拼成一张大图，每个精灵用不同 UV 矩形采样。<strong>draw call</strong>：让 GPU 画一次的命令；<strong>批处理（batching）</strong>：把多次绘制合并成更少的 draw call。</p>' +
        '<p><strong>POT</strong>：Power Of Two，2 的幂尺寸（如 128、256）。WebGL1 要求 <code>REPEAT</code> 和 mipmap 使用 POT 纹理，WebGL2 取消了这一限制。</p></div>' +
        '<p>UV 通常在 <code>0..1</code> 之间：<code>(0,0)</code> 是纹理的一个角，<code>(1,1)</code> 是对角。片元着色器采样纹理，再乘上顶点颜色。下面是 GLSL ES 1.00 的写法（GLSL ES 3.00 用 <code>texture()</code>，WGSL 用 <code>textureSample()</code>）：</p>' +
        '<div class="formula">gl_FragColor = <span class="hl">texture2D(u_tex, v_uv)</span> * <span class="hl2">v_color</span>;</div>' +
        UV_DIAGRAM +
        '<div class="callout tip"><div class="callout-title">坐标原点：标准约定 vs gfx 的处理</div>' +
        '<p><strong>标准约定：</strong>WebGL / OpenGL 的纹理坐标原点在<strong>左下角</strong>（<code>v=0</code> 在底部，<code>v=1</code> 在顶部）；WebGPU 的纹理坐标原点在<strong>左上角</strong>（<code>v=0</code> 在顶部）。而图片（<code>HTMLImageElement</code> / <code>Canvas</code>）本身是左上角原点。</p>' +
        '<p><strong>WebGL 上传：</strong><code>UNPACK_FLIP_Y_WEBGL</code>（上传时是否上下翻转图片）默认是 <code>false</code>，所以图片的第一行（顶部）会被放到纹理内存的第一行，也就是 <code>v=0</code>。如果按 OpenGL 习惯把 <code>v=0</code> 给四边形底部，图片就会上下颠倒；标准做法是上传时设 <code>UNPACK_FLIP_Y_WEBGL = true</code>，或者在 UV 里把 V 翻转。</p>' +
        '<p><strong>gfx 的实现：</strong><code>createTexture</code> 上传前显式归一化上下文全局的 pixelStore 状态：<code>UNPACK_FLIP_Y_WEBGL = false</code>、<code>UNPACK_PREMULTIPLY_ALPHA_WEBGL = false</code>、<code>UNPACK_COLORSPACE_CONVERSION_WEBGL = NONE</code>，结束后在 <code>finally</code> 里恢复调用前的值。因此 gfx 的 UV 约定是 <code>v=0</code> 对应图片顶部（左上角原点），与 WebGPU 和图片像素坐标一致。这是 gfx 的实现选择，不是 WebGL 标准的通用规则。下面的演示按这个约定把 <code>(0,0)</code> 给四边形的左上角。</p></div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>纹理上传：图片的哪一行变成 v=0</h3><span class="demo-hint">UNPACK_FLIP_Y_WEBGL</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-upload-anim-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：图片行（顶部→底部）· 右：纹理内存行（v=0→v=1）</span><span id="ch09-upload-anim-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-upload-anim-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-upload-anim-readout"></div>' +
        '</div>' +
        '<h4>采样：NEAREST 还是 LINEAR</h4>' +
        '<p>当纹理被放大（一个 texel 覆盖多个屏幕像素）时，GPU 要决定每个像素取什么颜色：</p>' +
        '<ul>' +
        '<li><code>NEAREST</code>：取最近 texel 的中心。像素风、边缘硬，放大后能看到方块。</li>' +
        '<li><code>LINEAR</code>：取周围 4 个 texel 做双线性加权平均。平滑，但放大后会模糊。</li>' +
        '<li>缩小（minification）时标准做法是使用 <strong>mipmap</strong>：预先为纹理生成一系列逐级减半的层级（<code>generateMipmap</code>），缩小采样时按屏幕像素覆盖率在相邻层级之间选择或插值（<code>NEAREST_MIPMAP_NEAREST</code>、<code>LINEAR_MIPMAP_LINEAR</code> 等），避免远处纹理闪烁。gfx 的 <code>createTexture</code> 在检测到 mipmap 过滤器时：位图源与 <code>RawPixelSource</code> 走 <code>generateMipmap</code>；<code>CompressedTextureSource</code> 直接上传各级压缩 mip 块。WebGL1 的 NPOT 纹理或只有单级的压缩纹理无法满足 mipmap 时会回退到等价的非 mipmap 过滤器，避免纹理不完整；生成成功后开启各向异性过滤（最多 16×）。</li>' +
        '</ul>' +
        SAMPLING_DIAGRAM +
        MIPMAP_DIAGRAM +
        '<h4>环绕：REPEAT、CLAMP_TO_EDGE 与 MIRRORED_REPEAT</h4>' +
        '<ul>' +
        '<li><code>REPEAT</code>：UV 超出 <code>0..1</code> 时按小数部分重复（相当于 <code>fract(uv)</code>），适合平铺的地面、背景。</li>' +
        '<li><code>CLAMP_TO_EDGE</code>：超出部分取边缘 texel 的颜色，适合精灵图/图集，防止相邻图块渗色。</li>' +
        '<li><code>MIRRORED_REPEAT</code>：超出部分镜像重复，适合需要无缝对称平铺的场景。</li>' +
        '</ul>' +
        WRAP_DIAGRAM +
        '<p><strong>gfx 的默认值</strong>是 <code>NEAREST</code> + <code>CLAMP_TO_EDGE</code>（像素风精灵的默认值）；需要平滑或重复时通过 <code>TextureOptions</code> 覆盖。</p>' +
        '<h4>sRGB 纹理与输出</h4>' +
        '<p><strong>标准颜色科学：</strong>sRGB 是显示用的非线性传递函数（分段曲线：低值段近似线性，高值段是约 2.4 次幂），渲染应在<strong>线性光</strong>空间进行。标记为 sRGB 的纹理在采样时由硬件解码到线性（WebGL2 的 <code>SRGB8_ALPHA8</code>、WebGPU 的 <code>rgba8unorm-srgb</code>），最终输出再编码回 sRGB。</p>' +
        '<p><strong>gfx 的实现：</strong><code>TextureOptions.srgb</code> 在 WebGL2 上把内部格式设为 <code>SRGB8_ALPHA8</code>，硬件采样时解码到线性；WebGPU 后端则上传为 <code>rgba8unorm-srgb</code>。WebGL1 没有 sRGB 纹理格式，保持线性上传（冻结路径）。输出端，gfx 的默认片元着色器使用 ACES 色调映射 + <code>1/1.15</code> 的 gamma lift；只有设置 <code>colorSpace: \'srgb\'</code> 时才写出标准 sRGB 曲线。这是 gfx 的实现选择，不是通用规则。</p>' +
        '<div class="callout warn"><div class="callout-title">WebGL1 的 POT 限制与 gfx 的策略</div>' +
        '<p><strong>标准：</strong>WebGL1 要求 <code>REPEAT</code> 和 mipmap 使用 2 的幂（POT）尺寸的纹理；WebGL2 取消了这一限制。演示里的纹理是 128×128，所以两种上下文都能重复。</p>' +
        '<p><strong>gfx 的策略：</strong>gfx 把 WebGL1 路径视为冻结的兼容路径，优先使用 WebGL2；这是 gfx 的工程策略，不是 WebGL 标准的规定。</p></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是纹理选项；<code>wrapS</code> / <code>wrapT</code> 决定 U / V 超出 0..1 怎么处理，<code>minFilter</code> / <code>magFilter</code> 决定缩小 / 放大时怎么取色，<code>srgb</code> 决定是否在采样时把 sRGB 解码到线性。输出是传给 <code>createTexture</code> 的配置；缓存键也包含这些选项与 <code>srgb</code>，同一个源可用不同采样状态分别上传。</p>' +
        '</div>' +
        T.code(EX_TEXTURE_OPTIONS, {
          file: 'packages/gfx/src/utils.ts',
          lines: '523-538',
          title: '纹理采样选项',
        }) +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是 GL 上下文、图片源和选项；先按 <code>(gl 上下文, source, 采样选项)</code> 查缓存（复用前用 <code>gl.isTexture</code> 校验句柄），未命中才创建并绑定纹理。上传前把 <code>UNPACK_FLIP_Y_WEBGL</code> / <code>UNPACK_PREMULTIPLY_ALPHA_WEBGL</code> / <code>UNPACK_COLORSPACE_CONVERSION_WEBGL</code> 归一化为 <code>false / false / NONE</code>，按 <code>srgb</code> 选项选内部格式，按源类型用 <code>texImage2D</code>（位图 / <code>RawPixelSource</code>）或 <code>compressedTexImage2D</code>（压缩块逐级）上传，再用 <code>texParameteri</code> 设置环绕和过滤；检测到 mipmap 过滤器时按能力生成 mipmap 并尝试开启各向异性过滤，最后在 <code>finally</code> 恢复 pixelStore 状态、解绑并返回纹理对象。</p>' +
        '<p><strong>纹理缓存与删除：</strong>缓存按 GL 上下文隔离，键是源对象 + 采样选项；<code>renderer.deleteTexture()</code> 删除 GL 纹理后，<code>createTexture</code> 下次复用前用 <code>isTexture</code> 发现句柄失效并清除条目。宿主没有 <code>isTexture</code> 时，<code>createTexture</code> 会 hook <code>gl.deleteTexture</code> 来清理缓存；<code>utils.ts</code> 也导出 <code>invalidateTextureCache()</code> / <code>deleteCachedTexture()</code> 供显式失效。WebGPU 后端同样为每个源的采样选项维护缓存，并在 <code>deleteTexture</code> 时清理引用该纹理的缓存与 bind group。</p>' +
        '</div>' +
        T.code(EX_CREATE_TEXTURE, {
          file: 'packages/gfx/src/utils.ts',
          lines: '601-725 (trimmed)',
          title: 'createTexture：缓存、上传、采样参数与 mipmap',
        }) +

        '<div class="prose">' +
        '<p>Demo A 的着色器只做两件事：顶点着色器把 UV 乘以缩放/偏移，片元着色器采样纹理并可选叠加 UV 网格。下面给出三个后端的等价写法——实时演示使用的是 <strong>WebGL1 · GLSL ES 1.00</strong> 版本（同一份源码在 WebGL2 上下文里也能运行）。</p>' +
        '</div>' +

        T.shaderTabs({
          title: '纹理采样着色器（顶点 + 片元）',
          file: 'examples/gfx-tutorial/src/chapters/14-textures.js',
          webgpu: UV_WGSL,
          webgl2: UV_GLSL3,
          webgl1: UV_GLSL1,
          note: '<strong>实时演示：</strong>使用 WebGL1 · GLSL ES 1.00 版本（同一份源码在 WebGL2 上下文里也能运行）。<br>' +
            '<strong>纹理坐标原点：</strong>标准 WebGL / OpenGL 的纹理原点在左下角（<code>v=0</code> 在底部），WebGPU 在左上角（<code>v=0</code> 在顶部），图片本身是左上角原点。WebGL 上传图片时默认不翻转 Y，所以图片顶行落在 <code>v=0</code>；gfx 的 <code>createTexture</code> 显式设置 <code>UNPACK_FLIP_Y_WEBGL = false</code>（并恢复旧值），因此 gfx 的 UV 约定是 <code>v=0</code> 对应图片顶部（左上角原点），与 WebGPU 一致。演示按这个约定把 <code>(0,0)</code> 给四边形左上角。<br>' +
            '<strong>WebGPU：</strong>纹理和采样器是分开的绑定（<code>@group(0) @binding(1)</code> 纹理、<code>@binding(2)</code> 采样器），采样用 <code>textureSample</code>；WGSL 要求 <code>textureSample</code> 在统一控制流中调用，所以它放在 <code>showGrid</code> 分支之前。WebGPU 的 NDC z 范围是 <code>[0, 1]</code>，WebGL / OpenGL 是 <code>[-1, 1]</code>，投影矩阵需要按后端调整。WebGPU 的 uniform 打包在 <code>Uniforms</code> 结构体（uniform buffer）里，WebGL2 / WebGL1 使用独立的 uniform 变量。<br>' +
            '<strong>WebGL2：</strong>用 <code>texture()</code> 和 <code>out vec4 fragColor</code>；<code>layout(location = ...)</code> 显式指定顶点属性位置。<br>' +
            '<strong>WebGL1：</strong>用 <code>attribute</code>/<code>varying</code>、<code>texture2D()</code> 和 <code>gl_FragColor</code>；没有 <code>layout(location)</code>，属性位置由链接器分配。',
        }) +

        '<div class="callout"><div class="callout-title">标准 vs gfx：NDC 与 2D 相机</div>' +
        '<p><strong>NDC：</strong>WebGL / OpenGL 的裁剪空间经过透视除法后，NDC 的 x、y、z 都在 <code>[-1, 1]</code>；WebGPU 的 NDC x、y 在 <code>[-1, 1]</code>，但 z 在 <code>[0, 1]</code>。投影矩阵必须按后端调整 z 映射：gfx 的 GL 后端使用 <code>[-1, 1]</code>，WebGPU 后端在阴影 Pass 和材质前置 Pass 中显式重映射到 <code>[0, 1]</code>（主相机投影仍由共享的 <code>computeCameraMatrix</code> 生成）。</p>' +
        '<p><strong>2D 相机：</strong>Canvas 2D 和 DOM 使用左上角原点、y 向下；gfx 的 <code>computeCameraMatrix</code> 选择把世界原点放在画布中心、y 向上。这是 gfx 的 2D 相机约定，不是通用 2D 标准。下面的演示使用 <code>M4.camera2D(0, 0, 1, w, h)</code>，与 gfx 的 2D 相机一致。</p></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>纹理采样：过滤、环绕与 UV 变换</h3><span class="demo-hint">WebGL · 程序生成棋盘纹理</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-uv-canvas"></canvas>' +
        '<canvas id="ch09-uv-preview" class="short" style="margin-top:10px"></canvas>' +
        '<div class="stage-caption"><span>上：四边形上的采样结果</span><span>下：纹理与 UV 窗口（琥珀色虚线）</span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-uv-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-uv-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动画：UV 窗口在纹理上滑动</h3>' +
        '<p>下面把纹理放大成 4×4 的 texel 网格，让采样点沿 UV 移动。切换过滤和环绕模式，观察 NEAREST 与 LINEAR 的取色差异，以及 UV 超出 0..1 后 REPEAT / CLAMP_TO_EDGE / MIRRORED_REPEAT 的行为。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>UV 环绕与过滤：采样窗口滑动</h3><span class="demo-hint">NEAREST · LINEAR · REPEAT / CLAMP / MIRROR</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-wrap-anim-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：放大的 texel 网格与采样点 · 右：采样结果</span><span id="ch09-wrap-anim-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-wrap-anim-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-wrap-anim-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动画：距离越远，mipmap 层级越小</h3>' +
        '<p>拖动距离滑块或让相机自动后退，观察屏幕像素覆盖的 texel 数量如何变大，以及 GPU 选择的 mipmap 层级（LOD，Level Of Detail，细节层级）如何从 L0 逐级降到 L7。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>mipmap 选择：一个屏幕像素覆盖多少 texel</h3><span class="demo-hint">LOD · generateMipmap</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-mip-anim-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：远处棋盘格 · 右：mipmap 链与当前层级</span><span id="ch09-mip-anim-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-mip-anim-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-mip-anim-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>图集与多纹理批处理</h3>' +
        '<p><strong>图集（atlas）</strong>把多张小图打包进一张大纹理。绘制时只绑定一张纹理，每个精灵用不同的 UV 矩形 <code>(u0,v0)..(u1,v1)</code> 采样。好处是减少纹理切换，让批处理能把更多四边形合并进一次 draw call。</p>' +
        ATLAS_DIAGRAM +
        '<p><strong>标准做法：</strong>图集是跨 API 的通用技术；而“一次 draw call 绑定多张纹理”不是图形 API 的通用能力，而是批处理层的优化。标准混合由源/目标因子决定（Porter-Duff over、additive、multiply、screen 等）；gfx 的 <code>blendFuncSeparate</code> 映射是其中一种实现。</p>' +
        '<p><strong>gfx 的实现：</strong>批处理在 <code>Renderer.flush()</code> 里按 <code>mergedGroupKey</code>（混合模式、是否有纹理、premultiplied、skipTonemap、depthWrite 等）分组。WebGL2 的 <code>mergedGrouping</code> 为 true，<code>flushMerged</code> 会把连续的同 key 项合并，最多把 <code>MAX_TEXTURES_PER_DRAW = 4</code> 张不同纹理放进一次 draw call。</p>' +
        '<p><strong>gfx 的多纹理实现</strong>是“每顶点一个槽位索引”：顶点属性 <code>a_texIndex</code> 在顶点着色器里转成 <code>flat out int v_texIdx</code>（<code>flat</code> 表示不插值，整个三角形用同一个整数）；片元着色器声明 <code>uniform sampler2D u_tex[4]</code>，用 <code>if/else</code> 链按 <code>v_texIdx</code> 选槽位。GLSL ES 规范要求 sampler 数组使用常量索引（ANGLE 连循环索引都拒绝），所以必须展开成常量索引。初始化时 <code>uniform1iv(u_tex, [0,1,2,3])</code> 把 4 个槽位固定映射到纹理单元 0..3；绘制时 <code>activeTexture(TEXTURE0 + s)</code> + <code>bindTexture</code> 绑定每张纹理。</p>' +
        '<p><code>texIndexBuffer</code> 的细节很值得一看：<code>a_texIndex</code> 在 VAO（Vertex Array Object，顶点数组对象，记录顶点属性绑定）里始终启用，如果单纹理组沿用上一次多纹理组留下的非零索引，就会去采样未绑定的纹理单元，出现错误颜色。gfx 的做法是给单纹理/密封组单独的 <code>texIndexZeroBuffer</code>（从不写入、初始化为全 0）：单纹理组和密封组的 VAO 直接引用这块全零缓冲，多纹理组的 VAO 才引用 <code>texIndexBuffer</code> 并在每次提交时上传槽位索引，因此不会再出现“跨组泄漏非零索引”。WebGL1 的 GLSL ES 1.00 没有 <code>flat</code> varying（整数索引会被插值），gfx 的 WebGL1 路径也不使用 sampler 数组；gfx 的 <code>mergedGrouping</code> 在 WebGL1 上为 false，按 <code>(texture, blendMode)</code> 连续段分组，每组一张纹理——这是 gfx 的 WebGL1 回退策略。</p>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">图集</div><h4>一张纹理 + 不同 UV</h4><p>把多张小图打包进一张大纹理，每个精灵用不同的 UV 矩形采样。纹理单元占用少，但需要打包。</p></div>' +
        '<div class="card"><div class="card-tag">多纹理</div><h4>多张纹理 + 每顶点槽位</h4><p>WebGL2 用 <code>u_tex[4]</code> + <code>a_texIndex</code> 把最多 4 张纹理合并进一次 draw call。不需要打包，但槽位有限。</p></div>' +
        '</div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>多纹理合并的着色器在三个后端上差异最大：WebGL2 用 sampler 数组 + flat 整数索引；WebGPU 用 4 个独立 texture binding + 每槽位独立 sampler + <code>@interpolate(flat)</code> + <code>textureSampleGrad</code>；WebGL1 的 GLSL ES 1.00 没有 <code>flat</code> varying，gfx 的 WebGL1 路径退化为每次 draw 绑定一张纹理。</p>' +
        '</div>' +

        T.shaderTabs({
          title: '多纹理合并着色器（4 个纹理槽位）',
          file: 'packages/gfx/src/renderer/gl/shader.ts · renderer/gpu/shaders.ts',
          webgpu: MULTI_WGSL,
          webgl2: MULTI_GLSL3,
          webgl1: MULTI_GLSL1,
          note: '<strong>实时演示：</strong>图集演示只绑定一张纹理，使用 WebGL1 · GLSL ES 1.00 版本；它在 WebGL1、WebGL2 和 WebGPU 上都能工作。<br>' +
            '<strong>标准背景：</strong>多纹理合并是 gfx 批处理层的优化，不是图形 API 的通用能力。WebGL2 用 <code>uniform sampler2D u_tex[4]</code> + 每顶点 <code>a_texIndex</code>（<code>flat out int v_texIdx</code>）把最多 4 张不同纹理合并进一次 draw call；GLSL ES 规范要求 sampler 数组使用常量索引，所以必须展开成常量索引的 if/else 链。<br>' +
            '<strong>WebGPU：</strong>没有 sampler 数组；4 张纹理是 4 个独立的 <code>texture_2d&lt;f32&gt;</code> 绑定（<code>@binding(1..4)</code>），每个槽位有自己的采样器绑定（<code>@binding(5)</code> / <code>8</code> / <code>9</code> / <code>10</code>，中间留出阴影与表面颗粒绑定），因为每张纹理可以有不同的 wrap/filter。整数索引必须标 <code>@interpolate(flat)</code>；分支里的采样用 <code>textureSampleGrad</code> + 在统一控制流里用 <code>dpdx</code>/<code>dpdy</code> 取一次导数，因为 WGSL 只允许在统一控制流中调用隐式导数的 <code>textureSample</code>，这样每个槽位仍能选对 mip 层级。WebGPU 的 NDC z 范围是 <code>[0, 1]</code>，WebGL / OpenGL 是 <code>[-1, 1]</code>，投影矩阵需要按后端调整。WebGPU 的 <code>proj</code> 在 <code>Uniforms</code> 结构体里，WebGL2 / WebGL1 使用独立的 <code>uniform mat4 u_proj</code>。<br>' +
            '<strong>WebGL1 回退：</strong>GLSL ES 1.00 没有 <code>flat</code> varying（整数索引会被插值），gfx 的 WebGL1 路径也不使用 sampler 数组。gfx 的 <code>mergedGrouping</code> 在 WebGL1 上为 false，<code>flush()</code> 按 <code>(texture, blendMode)</code> 连续段分组，每次 draw 只绑定一张纹理——多纹理合并退化为“每张纹理一次 draw call”。图集（一张纹理 + 不同 UV）不受影响。gfx 把 WebGL1 视为冻结的兼容路径，优先 WebGL2；这是 gfx 的策略，不是 WebGL 标准的规定。',
        }) +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是这一组的纹理数量和顶点索引数组；只有多纹理组才把槽位索引上传到 <code>texIndexBuffer</code>；VAO 创建时按 <code>zeroTexIndex</code> 选择 <code>texIndexZeroBuffer</code>（单纹理/密封组）或 <code>texIndexBuffer</code>（多纹理组），从绑定层面杜绝采样到未绑定的纹理单元。</p>' +
        '</div>' +
        T.code(EX_TEX_INDEX, {
          file: 'packages/gfx/src/renderer/gl/index.ts',
          lines: '2161-2168, 2478-2482',
          title: 'texIndexBuffer / texIndexZeroBuffer：槽位索引上传与 VAO 选择',
        }) +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是这一组要用的纹理；WebGL2 把每张纹理依次绑定到纹理单元 0..n-1，WebGL1 只绑定单元 0；最后设置 <code>u_useTexture</code> 告诉着色器“这次绘制使用纹理”（<code>false</code> 时清零）。</p>' +
        '</div>' +
        T.code(EX_BIND_UNITS, {
          file: 'packages/gfx/src/renderer/gl/index.ts',
          lines: '2212-2228',
          title: '把组内纹理绑定到纹理单元 0..n-1',
        }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>图集：一张纹理，四个精灵，一次 draw call</h3><span class="demo-hint">WebGL · 2×2 atlas</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-atlas-canvas"></canvas>' +
        '<canvas id="ch09-atlas-preview" class="short" style="margin-top:10px"></canvas>' +
        '<div class="stage-caption"><span>上：4 个四边形各采样图集的一个格子</span><span>下：图集与选中格子的 UV 矩形</span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-atlas-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-atlas-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>术语速查</h3>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">UV</div><h4>纹理坐标</h4><p>给每个顶点一个 <code>(u, v)</code>，光栅化在三角形内插值；通常 0..1，<code>(0,0)</code> 是纹理的一个角。</p></div>' +
        '<div class="card"><div class="card-tag">texel</div><h4>纹理元素</h4><p>纹理里的一个像素。屏幕像素和 texel 不是一一对应，所以需要过滤和 mipmap。</p></div>' +
        '<div class="card"><div class="card-tag">filter</div><h4>过滤</h4><p><code>NEAREST</code> 取最近 texel（硬边）；<code>LINEAR</code> 取周围 4 个做双线性加权（平滑）。</p></div>' +
        '<div class="card"><div class="card-tag">mipmap</div><h4>多级渐远纹理</h4><p>逐级减半的纹理链（128→64→…→1）。缩小采样时按屏幕像素覆盖的 texel 数选层级，避免闪烁。</p></div>' +
        '<div class="card"><div class="card-tag">wrap</div><h4>环绕模式</h4><p>UV 超出 0..1 时：<code>REPEAT</code> 重复、<code>CLAMP_TO_EDGE</code> 夹边、<code>MIRRORED_REPEAT</code> 镜像。</p></div>' +
        '<div class="card"><div class="card-tag">atlas</div><h4>图集</h4><p>把多张小图拼成一张大图，每个精灵用不同 UV 矩形采样，减少纹理切换。</p></div>' +
        '<div class="card"><div class="card-tag">draw call</div><h4>绘制调用</h4><p>让 GPU 画一次的命令。批处理把多个四边形合并进更少的 draw call，减少 CPU 开销。</p></div>' +
        '<div class="card"><div class="card-tag">POT</div><h4>2 的幂尺寸</h4><p>Power Of Two，如 128、256。WebGL1 要求 <code>REPEAT</code> 和 mipmap 使用 POT 纹理，WebGL2 取消限制。</p></div>' +
        '</div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>UV 是 0..1 的纹理坐标，光栅化在三角形内插值；标准 WebGL / OpenGL 纹理原点在左下角，WebGPU 在左上角，图片是左上角原点。gfx 不翻转 Y，所以 gfx 的 UV 约定是 <code>v=0</code> 对应图片顶部。</li>' +
        '<li><code>NEAREST</code> 取最近 texel，<code>LINEAR</code> 做双线性插值；<code>REPEAT</code> 平铺，<code>CLAMP_TO_EDGE</code> 夹边，<code>MIRRORED_REPEAT</code> 镜像重复；缩小用 mipmap。gfx 默认 <code>NEAREST</code> + <code>CLAMP_TO_EDGE</code>。</li>' +
        '<li>图集把多张小图放进一张纹理，用不同 UV 矩形采样，减少纹理切换；这是跨 API 的通用技术。</li>' +
        '<li>gfx 的多纹理批处理用 <code>u_tex[4]</code> + <code>a_texIndex</code> 把最多 4 张纹理合并进一次 draw call；WebGL1 回退为每组一张纹理。这是 gfx 的实现，不是通用 API 能力。</li>' +
        '<li>sRGB 是分段传递函数，渲染应在线性光空间进行；gfx 的 <code>TextureOptions.srgb</code> 在 WebGL2 上用 <code>SRGB8_ALPHA8</code>、WebGPU 上用 <code>rgba8unorm-srgb</code> 解码，WebGL1 保持线性上传；默认输出用 ACES + <code>1/1.15</code> gamma lift，<code>colorSpace: \'srgb\'</code> 才写标准 sRGB 曲线。</li>' +
        '<li>NDC z：WebGL / OpenGL 是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>；gfx 的 GL 后端用 <code>[-1, 1]</code>，WebGPU 后端在阴影与材质前置 Pass 中把 z 重映射到 <code>[0, 1]</code>（主相机投影仍来自共享的 <code>computeCameraMatrix</code>）。gfx 的 2D 相机把世界原点放在画布中心、y 向上，这是 gfx 的选择。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // =====================================================================
      // Demo A — UV sampling, filtering, wrapping
      // =====================================================================
      var uvCanvas = root.querySelector('#ch09-uv-canvas');
      var uvPreviewCanvas = root.querySelector('#ch09-uv-preview');
      var uvControlsEl = root.querySelector('#ch09-uv-controls');
      var uvReadoutEl = root.querySelector('#ch09-uv-readout');

      var filter = 'nearest';
      var wrap = 'repeat';
      var uvScale = 2;
      var uvOffsetX = 0;
      var uvOffsetY = 0;
      var showGrid = false;

      var checker = makeCheckerTexture();

      // Quad in world space (gfx 2D camera: origin at canvas center, y up).
      // gfx does not flip Y on upload, so UV (0,0) is the image's top-left;
      // the top-left vertex gets (0,0) and the image appears upright.
      var HALF = 110;
      var QUAD = new Float32Array([
        -HALF, HALF, 0, 0,
        HALF, HALF, 1, 0,
        HALF, -HALF, 1, 1,
        -HALF, HALF, 0, 0,
        HALF, -HALF, 1, 1,
        -HALF, -HALF, 0, 1,
      ]);

      var uvDemo = T.gl.create(uvCanvas, {
        vertex: UV_VS,
        fragment: UV_FS,
        animate: false,
        clear: [0.024, 0.035, 0.07, 1],
        onFrame: function (gl, d) {
          if (!d._tex) {
            d._tex = uploadTexture(gl, checker);
            d._buf = T.glBuffer(gl, QUAD, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
            d._texLoc = gl.getUniformLocation(d.program, 'u_tex');
          }

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, d._tex);
          var f = filter === 'linear' ? gl.LINEAR : gl.NEAREST;
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
          var wm = wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wm);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wm);

          gl.bindBuffer(gl.ARRAY_BUFFER, d._buf);
          var posLoc = d.attrib('a_pos');
          var uvLoc = d.attrib('a_uv');
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
          gl.enableVertexAttribArray(uvLoc);
          gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

          d.use();
          // Fit the 220x220 quad on small canvases (phones shorten the canvas).
          var zoom = Math.min(1, Math.min(d.width, d.height) / 280);
          d.uniform('u_proj', M4.camera2D(0, 0, zoom, d.width, d.height));
          d.uniform('u_uvScale', new Float32Array([uvScale, uvScale]));
          d.uniform('u_uvOffset', new Float32Array([uvOffsetX, uvOffsetY]));
          d.uniform('u_showGrid', showGrid ? 1 : 0);
          gl.uniform1i(d._texLoc, 0);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        },
      });

      if (!uvDemo) return;

      var uvPreview = T.canvas2d(uvPreviewCanvas, function (ctx, w, h) {
        drawUvPreview(ctx, w, h, checker, filter, wrap, uvScale, uvOffsetX, uvOffsetY);
      }, { animate: false });

      function refreshUv() {
        uvDemo.invalidate();
        updateUvReadout();
        uvPreview.redraw();
      }

      function updateUvReadout() {
        uvReadoutEl.innerHTML =
          '<span class="kv"><span class="k">过滤</span><span class="v">' + (filter === 'linear' ? 'LINEAR' : 'NEAREST') + '</span></span>' +
          '<span class="kv"><span class="k">环绕</span><span class="v">' + (wrap === 'repeat' ? 'REPEAT' : 'CLAMP_TO_EDGE') + '</span></span>' +
          '<span class="kv"><span class="k">UV 缩放</span><span class="v">' + T.fmt(uvScale, 2) + '×</span></span>' +
          '<span class="kv"><span class="k">UV 偏移</span><span class="v">(' + T.fmt(uvOffsetX, 2) + ', ' + T.fmt(uvOffsetY, 2) + ')</span></span>' +
          '<span class="kv"><span class="k">纹理</span><span class="v">128×128 · 8×8 棋盘</span></span>' +
          '<span class="kv"><span class="k">原点</span><span class="v good">v=0 在图像顶部</span></span>';
      }

      T.controls(uvControlsEl, [
        {
          type: 'select', name: 'filter', label: '过滤 (MIN / MAG)',
          options: [
            { value: 'nearest', label: 'NEAREST（最近像素）' },
            { value: 'linear', label: 'LINEAR（线性插值）' },
          ],
          value: 'nearest',
          onInput: function (v) { filter = v; refreshUv(); },
        },
        {
          type: 'select', name: 'wrap', label: '环绕模式',
          options: [
            { value: 'repeat', label: 'REPEAT（重复）' },
            { value: 'clamp', label: 'CLAMP_TO_EDGE（夹边）' },
          ],
          value: 'repeat',
          onInput: function (v) { wrap = v; refreshUv(); },
        },
        {
          type: 'slider', name: 'scale', label: 'UV 缩放', min: 0.5, max: 4, step: 0.25, value: 2,
          format: function (v) { return v.toFixed(2) + '×'; },
          onInput: function (v) { uvScale = v; refreshUv(); },
        },
        {
          type: 'slider', name: 'offsetX', label: 'UV 偏移 X', min: 0, max: 1, step: 0.01, value: 0,
          format: function (v) { return v.toFixed(2); },
          onInput: function (v) { uvOffsetX = v; refreshUv(); },
        },
        {
          type: 'slider', name: 'offsetY', label: 'UV 偏移 Y', min: 0, max: 1, step: 0.01, value: 0,
          format: function (v) { return v.toFixed(2); },
          onInput: function (v) { uvOffsetY = v; refreshUv(); },
        },
        {
          type: 'toggle', name: 'grid', label: '显示 UV 网格', value: false,
          onInput: function (v) { showGrid = v; refreshUv(); },
        },
      ]);
      updateUvReadout();

      // =====================================================================
      // Demo B — texture atlas, one draw call
      // =====================================================================
      var atlasCanvas = root.querySelector('#ch09-atlas-canvas');
      var atlasPreviewCanvas = root.querySelector('#ch09-atlas-preview');
      var atlasControlsEl = root.querySelector('#ch09-atlas-controls');
      var atlasReadoutEl = root.querySelector('#ch09-atlas-readout');

      var atlasTex = makeAtlasTexture();
      var selected = 0;
      var onlySelected = false;
      var split = false;

      var QUAD_SIZE = 110;
      var GAP = 24;
      var STEP = QUAD_SIZE + GAP;
      var CENTERS = [
        [-STEP / 2, STEP / 2],
        [STEP / 2, STEP / 2],
        [-STEP / 2, -STEP / 2],
        [STEP / 2, -STEP / 2],
      ];

      function buildAtlasQuads() {
        var verts = [];
        for (var i = 0; i < 4; i++) {
          var cx = CENTERS[i][0];
          var cy = CENTERS[i][1];
          var half = QUAD_SIZE / 2;
          var u0 = (i % 2) * 0.5;
          var v0 = Math.floor(i / 2) * 0.5;
          var u1 = u0 + 0.5;
          var v1 = v0 + 0.5;
          verts.push(
            cx - half, cy + half, u0, v0,
            cx + half, cy + half, u1, v0,
            cx + half, cy - half, u1, v1,
            cx - half, cy + half, u0, v0,
            cx + half, cy - half, u1, v1,
            cx - half, cy - half, u0, v1
          );
        }
        return new Float32Array(verts);
      }

      function updateAtlasReadout(calls) {
        var verts = onlySelected ? 6 : 24;
        atlasReadoutEl.innerHTML =
          '<span class="kv"><span class="k">精灵 draw call</span><span class="v ' + (calls === 1 ? 'good' : 'warn') + '">' + calls + '</span></span>' +
          '<span class="kv"><span class="k">顶点</span><span class="v">' + verts + '</span></span>' +
          '<span class="kv"><span class="k">纹理绑定</span><span class="v">1</span></span>' +
          '<span class="kv"><span class="k">图集</span><span class="v">256×256 · 2×2</span></span>' +
          '<span class="kv"><span class="k">选中精灵</span><span class="v">#' + selected + '</span></span>';
      }

      var atlasDemo = T.gl.create(atlasCanvas, {
        vertex: ATLAS_VS,
        fragment: ATLAS_FS,
        animate: false,
        clear: [0.024, 0.035, 0.07, 1],
        onFrame: function (gl, d) {
          if (!d._tex) {
            d._tex = uploadTexture(gl, atlasTex);
            d._buf = T.glBuffer(gl, buildAtlasQuads(), gl.ARRAY_BUFFER, gl.STATIC_DRAW);
            d._texLoc = gl.getUniformLocation(d.program, 'u_tex');
          }

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, d._tex);
          gl.bindBuffer(gl.ARRAY_BUFFER, d._buf);
          var posLoc = d.attrib('a_pos');
          var uvLoc = d.attrib('a_uv');
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
          gl.enableVertexAttribArray(uvLoc);
          gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

          d.use();
          // Fit the 244x244 atlas grid on small canvases.
          var zoom = Math.min(1, Math.min(d.width, d.height) / 300);
          d.uniform('u_proj', M4.camera2D(0, 0, zoom, d.width, d.height));
          gl.uniform1i(d._texLoc, 0);

          var calls = 0;
          if (onlySelected) {
            gl.drawArrays(gl.TRIANGLES, selected * 6, 6);
            calls = 1;
          } else if (split) {
            for (var i = 0; i < 4; i++) {
              gl.drawArrays(gl.TRIANGLES, i * 6, 6);
              calls++;
            }
          } else {
            gl.drawArrays(gl.TRIANGLES, 0, 24);
            calls = 1;
          }
          updateAtlasReadout(calls);
        },
      });

      if (!atlasDemo) return;

      var atlasPreview = T.canvas2d(atlasPreviewCanvas, function (ctx, w, h) {
        drawAtlasPreview(ctx, w, h, atlasTex, selected);
      }, { animate: false });

      function currentCalls() {
        if (onlySelected) return 1;
        return split ? 4 : 1;
      }

      function refreshAtlas() {
        atlasDemo.invalidate();
        atlasPreview.redraw();
        updateAtlasReadout(currentCalls());
      }

      var atlasControls = T.controls(atlasControlsEl, [
        {
          type: 'select', name: 'sprite', label: '选中精灵',
          options: [
            { value: '0', label: '#0 圆形（左上）' },
            { value: '1', label: '#1 三角形（右上）' },
            { value: '2', label: '#2 菱形（左下）' },
            { value: '3', label: '#3 圆环（右下）' },
          ],
          value: '0',
          onInput: function (v) {
            selected = parseInt(v, 10);
            refreshAtlas();
          },
        },
        {
          type: 'toggle', name: 'only', label: '只画选中的精灵', value: false,
          onInput: function (v) {
            onlySelected = v;
            if (v && split) {
              split = false;
              atlasControls.set('split', false);
            }
            refreshAtlas();
          },
        },
        {
          type: 'toggle', name: 'split', label: '拆成 4 次 draw call', value: false,
          onInput: function (v) {
            split = v;
            if (v && onlySelected) {
              onlySelected = false;
              atlasControls.set('only', false);
            }
            refreshAtlas();
          },
        },
      ]);
      updateAtlasReadout(currentCalls());

      // =====================================================================
      // Demo C — UV wrap / filter animation (Canvas2D)
      // =====================================================================
      var wrapAnimCanvas = root.querySelector('#ch09-wrap-anim-canvas');
      var wrapAnimInfo = root.querySelector('#ch09-wrap-anim-info');
      var wrapAnimReadout = root.querySelector('#ch09-wrap-anim-readout');
      var wrapAnimControlsEl = root.querySelector('#ch09-wrap-anim-controls');

      var wrapAnimState = { filter: 'nearest', wrap: 'repeat', speed: 0.5 };
      var wrapAnim2d = null;
      var wrapAnimLastReadout = 0;

      var WRAP_TEX = [
        ['#16264a', '#4cc9f0', '#16264a', '#4cc9f0'],
        ['#4cc9f0', '#16264a', '#4cc9f0', '#16264a'],
        ['#16264a', '#ffb703', '#16264a', '#ffb703'],
        ['#ffb703', '#16264a', '#ffb703', '#16264a'],
      ];
      var WRAP_TEX_RGB = WRAP_TEX.map(function (row) {
        return row.map(function (hex) {
          var c = T.color.parse(hex);
          return [c.r, c.g, c.b];
        });
      });

      function wrapCoord(t, mode) {
        if (mode === 'repeat') return t - Math.floor(t);
        if (mode === 'clamp') return T.clamp(t, 0, 1);
        var m = ((t % 2) + 2) % 2;
        return m > 1 ? 2 - m : m;
      }

      function wrapTexelIndex(i, mode) {
        if (mode === 'repeat') return ((i % 4) + 4) % 4;
        return T.clamp(i, 0, 3);
      }

      function wrapTexel(i, j, mode) {
        return WRAP_TEX_RGB[wrapTexelIndex(j, mode)][wrapTexelIndex(i, mode)];
      }

      function wrapSample(u, v, filter, mode) {
        var wu = wrapCoord(u, mode);
        var wv = wrapCoord(v, mode);
        var fu = wu * 4 - 0.5;
        var fv = wv * 4 - 0.5;
        if (filter === 'nearest') {
          var ni = T.clamp(Math.floor(fu + 0.5), 0, 3);
          var nj = T.clamp(Math.floor(fv + 0.5), 0, 3);
          return { rgb: wrapTexel(ni, nj, mode), wu: wu, wv: wv, texel: [ni, nj] };
        }
        var i0 = Math.floor(fu), j0 = Math.floor(fv);
        var tx = fu - i0, ty = fv - j0;
        var c00 = wrapTexel(i0, j0, mode);
        var c10 = wrapTexel(i0 + 1, j0, mode);
        var c01 = wrapTexel(i0, j0 + 1, mode);
        var c11 = wrapTexel(i0 + 1, j0 + 1, mode);
        var rgb = [
          (c00[0] * (1 - tx) + c10[0] * tx) * (1 - ty) + (c01[0] * (1 - tx) + c11[0] * tx) * ty,
          (c00[1] * (1 - tx) + c10[1] * tx) * (1 - ty) + (c01[1] * (1 - tx) + c11[1] * tx) * ty,
          (c00[2] * (1 - tx) + c10[2] * tx) * (1 - ty) + (c01[2] * (1 - tx) + c11[2] * tx) * ty,
        ];
        return { rgb: rgb, wu: wu, wv: wv, texel: [i0, j0] };
      }

      function drawWrapAnim(ctx, w, h, time, dt) {
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var leftW = w * 0.62;
        var gridSize = Math.min(leftW - 24, h - 44);
        var gx = 12;
        var gy = 28;
        var cell = gridSize / 12; // 3x3 tiles, each 4x4 texels

        // 3x3 tiled view of the texture (UV range -1..2).
        for (var ty = -1; ty <= 1; ty++) {
          for (var tx = -1; tx <= 1; tx++) {
            for (var j = 0; j < 4; j++) {
              for (var i = 0; i < 4; i++) {
                var u = tx + (i + 0.5) / 4;
                var v = ty + (j + 0.5) / 4;
                var wu = wrapCoord(u, wrapAnimState.wrap);
                var wv = wrapCoord(v, wrapAnimState.wrap);
                var si = T.clamp(Math.floor(wu * 4), 0, 3);
                var sj = T.clamp(Math.floor(wv * 4), 0, 3);
                var col = WRAP_TEX_RGB[sj][si];
                ctx.fillStyle = rgbCss(col);
                ctx.fillRect(gx + (tx + 1) * 4 * cell + i * cell, gy + (ty + 1) * 4 * cell + j * cell, cell + 0.5, cell + 0.5);
              }
            }
          }
        }
        // Grid lines.
        ctx.strokeStyle = 'rgba(6,10,20,0.55)';
        ctx.lineWidth = 1;
        for (var g = 0; g <= 12; g++) {
          ctx.beginPath();
          ctx.moveTo(gx + g * cell, gy);
          ctx.lineTo(gx + g * cell, gy + gridSize);
          ctx.moveTo(gx, gy + g * cell);
          ctx.lineTo(gx + gridSize, gy + g * cell);
          ctx.stroke();
        }
        ctx.strokeStyle = '#2a3f6b';
        ctx.strokeRect(gx, gy, gridSize, gridSize);

        // Moving sample point in UV range [-0.4, 1.4].
        var uu = 0.5 + 0.9 * Math.sin(time * wrapAnimState.speed);
        var vv = 0.5 + 0.9 * Math.cos(time * wrapAnimState.speed * 0.7);
        var sample = wrapSample(uu, vv, wrapAnimState.filter, wrapAnimState.wrap);
        var px = gx + (uu + 1) * 4 * cell;
        var py = gy + (vv + 1) * 4 * cell;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(px - 8, py);
        ctx.lineTo(px + 8, py);
        ctx.moveTo(px, py - 8);
        ctx.lineTo(px, py + 8);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fill();

        // Right: result swatch.
        var rx = leftW + 12;
        var rw = w - rx - 12;
        var sw = Math.min(rw, h * 0.42);
        var sx = rx + (rw - sw) / 2;
        var sy = 34;
        ctx.fillStyle = rgbCss(sample.rgb);
        T.roundRect(ctx, sx, sy, sw, sw, 10);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.25)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#dbe8ff';
        ctx.font = '11px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('采样结果', sx + sw / 2, 22);
        ctx.fillStyle = '#8fa3c4';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText('UV (' + T.fmt(uu, 2) + ', ' + T.fmt(vv, 2) + ')', sx + sw / 2, sy + sw + 16);
        ctx.fillText('wrapped (' + T.fmt(sample.wu, 2) + ', ' + T.fmt(sample.wv, 2) + ')', sx + sw / 2, sy + sw + 30);
        ctx.textAlign = 'left';

        if (time - wrapAnimLastReadout > 0.1) {
          wrapAnimLastReadout = time;
          updateWrapAnimReadout(uu, vv, sample);
        }
      }

      function updateWrapAnimReadout(uu, vv, sample) {
        if (!sample) {
          var u0 = 0.5 + 0.9 * Math.sin(0);
          var v0 = 0.5 + 0.9 * Math.cos(0);
          sample = wrapSample(u0, v0, wrapAnimState.filter, wrapAnimState.wrap);
          uu = u0; vv = v0;
        }
        wrapAnimReadout.innerHTML =
          '<span class="kv"><span class="k">过滤</span><span class="v">' + (wrapAnimState.filter === 'linear' ? 'LINEAR' : 'NEAREST') + '</span></span>' +
          '<span class="kv"><span class="k">环绕</span><span class="v">' + wrapAnimState.wrap.toUpperCase() + '</span></span>' +
          '<span class="kv"><span class="k">UV</span><span class="v">(' + T.fmt(uu, 2) + ', ' + T.fmt(vv, 2) + ')</span></span>' +
          '<span class="kv"><span class="k">wrapped UV</span><span class="v">(' + T.fmt(sample.wu, 2) + ', ' + T.fmt(sample.wv, 2) + ')</span></span>' +
          '<span class="kv"><span class="k">采样颜色</span><span class="v">' + rgbHex(sample.rgb) + '</span></span>' +
          '<span class="kv"><span class="k">texel</span><span class="v">(' + sample.texel[0] + ', ' + sample.texel[1] + ')</span></span>';
      }

      wrapAnim2d = T.canvas2d(wrapAnimCanvas, drawWrapAnim, { animate: true });
      var wrapAnimControls = T.controls(wrapAnimControlsEl, [
        {
          type: 'select', name: 'filter', label: '过滤',
          options: [
            { value: 'nearest', label: 'NEAREST（最近 texel）' },
            { value: 'linear', label: 'LINEAR（双线性）' },
          ],
          value: wrapAnimState.filter,
          onInput: function (v) { wrapAnimState.filter = v; updateWrapAnimReadout(); },
        },
        {
          type: 'select', name: 'wrap', label: '环绕模式',
          options: [
            { value: 'repeat', label: 'REPEAT（重复）' },
            { value: 'clamp', label: 'CLAMP_TO_EDGE（夹边）' },
            { value: 'mirror', label: 'MIRRORED_REPEAT（镜像）' },
          ],
          value: wrapAnimState.wrap,
          onInput: function (v) { wrapAnimState.wrap = v; updateWrapAnimReadout(); },
        },
        {
          type: 'slider', name: 'speed', label: '移动速度', min: 0, max: 2, step: 0.05, value: wrapAnimState.speed,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { wrapAnimState.speed = v; },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () {
            wrapAnimState.filter = 'nearest';
            wrapAnimState.wrap = 'repeat';
            wrapAnimState.speed = 0.5;
            if (wrapAnimControls) {
              wrapAnimControls.set('filter', 'nearest');
              wrapAnimControls.set('wrap', 'repeat');
              wrapAnimControls.set('speed', 0.5);
            }
            updateWrapAnimReadout();
          },
        },
      ]);
      wrapAnimInfo.textContent = '3×3 平铺视图：UV 范围 -1..2 · 白十字 = 采样点';
      updateWrapAnimReadout();

      // =====================================================================
      // Demo D — mipmap selection animation (Canvas2D)
      // =====================================================================
      var mipAnimCanvas = root.querySelector('#ch09-mip-anim-canvas');
      var mipAnimInfo = root.querySelector('#ch09-mip-anim-info');
      var mipAnimReadout = root.querySelector('#ch09-mip-anim-readout');
      var mipAnimControlsEl = root.querySelector('#ch09-mip-anim-controls');

      var mipAnimState = { dist: 8, speed: 0.6, auto: true, filter: 'nearest' };
      var mipAnim2d = null;
      var mipAnimControls = null;
      var mipAnimLastReadout = 0;
      var mipAnimSyncing = false;

      function mipLod(dist) {
        return T.clamp((dist - 2) / 12 * 7, 0, 7);
      }

      function drawMipAnim(ctx, w, h, time, dt) {
        if (mipAnimState.auto) {
          mipAnimState.dist = 8 + 6 * Math.sin(time * mipAnimState.speed);
          if (mipAnimControls && time - mipAnimLastReadout > 0.08) {
            mipAnimSyncing = true;
            mipAnimControls.set('dist', mipAnimState.dist);
            mipAnimSyncing = false;
          }
        }
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var lod = mipLod(mipAnimState.dist);
        var level = T.clamp(
          mipAnimState.filter === 'linear' ? Math.floor(lod) : Math.round(lod),
          0,
          7
        );
        var levelHi = T.clamp(level + 1, 0, 7);
        var blend = T.clamp(lod - level, 0, 1);
        var footprint = Math.pow(2, lod);

        // Left: 8x8 checker texture with a screen-pixel footprint.
        var leftW = w * 0.5;
        var size = Math.min(leftW - 28, h - 52);
        var tx = 14;
        var ty = 30;
        var cell = size / 8;
        for (var j = 0; j < 8; j++) {
          for (var i = 0; i < 8; i++) {
            ctx.fillStyle = ((i + j) % 2 === 0) ? '#16264a' : '#4cc9f0';
            ctx.fillRect(tx + i * cell, ty + j * cell, cell + 0.5, cell + 0.5);
          }
        }
        ctx.strokeStyle = '#2a3f6b';
        ctx.strokeRect(tx, ty, size, size);
        var fp = Math.min(8, footprint);
        var fpSize = fp * cell;
        var fcx = tx + size / 2;
        var fcy = ty + size / 2;
        ctx.strokeStyle = '#ff6b6b';
        ctx.lineWidth = 2;
        ctx.strokeRect(fcx - fpSize / 2, fcy - fpSize / 2, fpSize, fpSize);
        ctx.fillStyle = '#dbe8ff';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText('纹理 L0（8×8 示意）', tx, 20);
        ctx.fillStyle = '#ff6b6b';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText('1 个屏幕像素 ≈ ' + T.fmt(footprint, 1) + '×' + T.fmt(footprint, 1) + ' texel', tx, ty + size + 16);

        // Right: mipmap chain L0..L7.
        var rx = leftW + 14;
        var rw = w - rx - 14;
        ctx.fillStyle = '#dbe8ff';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText('mipmap 链（每级宽高减半）', rx, 20);
        var rowH = Math.max(18, (h - 40) / 8);
        for (var l = 0; l < 8; l++) {
          var y = 30 + l * rowH;
          var active = l === level ||
            (mipAnimState.filter === 'linear' && l === levelHi && blend > 0.001);
          var box = Math.max(6, 26 - l * 2.5);
          ctx.fillStyle = active ? 'rgba(76,201,240,0.18)' : 'rgba(16,26,48,0.6)';
          ctx.strokeStyle = active ? '#4cc9f0' : '#1e2f52';
          ctx.lineWidth = active ? 1.5 : 1;
          T.roundRect(ctx, rx, y, rw, rowH - 4, 5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = active ? '#4cc9f0' : '#8fa3c4';
          ctx.fillRect(rx + 8, y + (rowH - 4 - box) / 2, box, box);
          ctx.fillStyle = active ? '#dbe8ff' : '#8fa3c4';
          ctx.font = '10px ui-monospace, monospace';
          ctx.fillText('L' + l + ' · ' + (128 >> l) + '×' + (128 >> l), rx + 44, y + rowH / 2 + 2);
        }

        if (time - mipAnimLastReadout > 0.08) {
          mipAnimLastReadout = time;
          updateMipAnimReadout(lod, level, footprint);
        }
      }

      function updateMipAnimReadout(lod, level, footprint) {
        if (lod === undefined) {
          lod = mipLod(mipAnimState.dist);
          footprint = Math.pow(2, lod);
        }
        var isLinear = mipAnimState.filter === 'linear';
        var base = T.clamp(isLinear ? Math.floor(lod) : Math.round(lod), 0, 7);
        var hi = T.clamp(base + 1, 0, 7);
        var blend = T.clamp(lod - base, 0, 1);
        var levelText = isLinear && base < hi && blend > 0.001
          ? 'L' + base + ' ↔ L' + hi + '（权重 ' + T.fmt(blend, 2) + '）'
          : 'L' + base + ' · ' + (128 >> base) + '×' + (128 >> base);
        mipAnimReadout.innerHTML =
          '<span class="kv"><span class="k">距离</span><span class="v">' + T.fmt(mipAnimState.dist, 2) + '</span></span>' +
          '<span class="kv"><span class="k">texel 足迹</span><span class="v">' + T.fmt(footprint, 2) + '×' + T.fmt(footprint, 2) + '</span></span>' +
          '<span class="kv"><span class="k">LOD</span><span class="v">' + T.fmt(lod, 2) + '</span></span>' +
          '<span class="kv"><span class="k">选中层级</span><span class="v good">' + levelText + '</span></span>' +
          '<span class="kv"><span class="k">过滤</span><span class="v">' + (isLinear ? 'LINEAR_MIPMAP_LINEAR' : 'NEAREST_MIPMAP_NEAREST') + '</span></span>' +
          '<span class="kv"><span class="k">自动速度</span><span class="v">' + T.fmt(mipAnimState.speed, 2) + '×</span></span>';
      }

      mipAnim2d = T.canvas2d(mipAnimCanvas, drawMipAnim, { animate: true });
      mipAnimControls = T.controls(mipAnimControlsEl, [
        {
          type: 'slider', name: 'dist', label: '距离', min: 2, max: 14, step: 0.1, value: mipAnimState.dist,
          format: function (v) { return T.fmt(v, 1); },
          onInput: function (v) {
            mipAnimState.dist = v;
            if (!mipAnimSyncing && mipAnimState.auto) {
              mipAnimState.auto = false;
              if (mipAnimControls) mipAnimControls.set('auto', false);
            }
            updateMipAnimReadout();
          },
        },
        {
          type: 'slider', name: 'speed', label: '自动速度', min: 0, max: 2, step: 0.05, value: mipAnimState.speed,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { mipAnimState.speed = v; updateMipAnimReadout(); },
        },
        {
          type: 'toggle', name: 'auto', label: '自动后退 / 前进', value: mipAnimState.auto,
          onInput: function (v) { mipAnimState.auto = v; },
        },
        {
          type: 'select', name: 'filter', label: 'mipmap 过滤',
          options: [
            { value: 'nearest', label: 'NEAREST_MIPMAP_NEAREST' },
            { value: 'linear', label: 'LINEAR_MIPMAP_LINEAR' },
          ],
          value: mipAnimState.filter,
          onInput: function (v) { mipAnimState.filter = v; updateMipAnimReadout(); },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () {
            mipAnimState.dist = 8;
            mipAnimState.speed = 0.6;
            mipAnimState.auto = true;
            mipAnimState.filter = 'nearest';
            if (mipAnimControls) {
              mipAnimSyncing = true;
              mipAnimControls.set('dist', mipAnimState.dist);
              mipAnimControls.set('speed', mipAnimState.speed);
              mipAnimControls.set('auto', true);
              mipAnimControls.set('filter', 'nearest');
              mipAnimSyncing = false;
            }
            updateMipAnimReadout();
          },
        },
      ]);
      mipAnimInfo.textContent = '距离越远，屏幕像素覆盖的 texel 越多，LOD 越大';
      updateMipAnimReadout();

      // =====================================================================
      // Demo E — texture upload / flip Y animation (Canvas2D)
      // =====================================================================
      var uploadAnimCanvas = root.querySelector('#ch09-upload-anim-canvas');
      var uploadAnimInfo = root.querySelector('#ch09-upload-anim-info');
      var uploadAnimReadout = root.querySelector('#ch09-upload-anim-readout');
      var uploadAnimControlsEl = root.querySelector('#ch09-upload-anim-controls');

      var uploadAnimState = { flipY: false, speed: 0.8, auto: true, row: 0 };
      var uploadAnim2d = null;
      var uploadAnimControls = null;
      var uploadAnimLastReadout = 0;
      var uploadAnimLastSync = 0;
      var uploadAnimSyncing = false;
      var uploadAnimPhase = 0;

      var UPLOAD_COLORS = [
        '#4cc9f0', '#7c5cff', '#ffb703', '#3ddc97',
        '#f472b6', '#ff6b6b', '#82aaff', '#c3e88d',
      ];

      function drawUploadAnim(ctx, w, h, time, dt) {
        if (uploadAnimState.auto) {
          uploadAnimPhase += dt * uploadAnimState.speed * 2;
          uploadAnimState.row = Math.floor(uploadAnimPhase) % 8;
          if (uploadAnimControls && time - uploadAnimLastSync > 0.08) {
            uploadAnimLastSync = time;
            uploadAnimSyncing = true;
            uploadAnimControls.set('row', uploadAnimState.row);
            uploadAnimSyncing = false;
          }
        }
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var row = T.clamp(Math.round(uploadAnimState.row), 0, 7);
        var dest = uploadAnimState.flipY ? 7 - row : row;
        var halfW = w / 2;
        var pad = 14;
        var top = 30;
        var rowH = Math.max(14, (h - top - 18) / 8);
        var boxW = Math.min(halfW - pad * 2, 180);

        // Source image rows (top -> bottom).
        ctx.fillStyle = '#dbe8ff';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText('图片行（顶部 → 底部）', pad, 18);
        for (var i = 0; i < 8; i++) {
          var y = top + i * rowH;
          var active = i === row;
          ctx.fillStyle = UPLOAD_COLORS[i];
          ctx.globalAlpha = active ? 1 : 0.55;
          ctx.fillRect(pad, y, boxW, rowH - 3);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = active ? '#ffffff' : 'rgba(255,255,255,0.15)';
          ctx.lineWidth = active ? 2 : 1;
          ctx.strokeRect(pad + 0.5, y + 0.5, boxW - 1, rowH - 4);
          ctx.fillStyle = active ? '#06101f' : '#c9d7ee';
          ctx.font = '10px ui-monospace, monospace';
          ctx.fillText('row ' + i + (i === 0 ? '（顶部）' : i === 7 ? '（底部）' : ''), pad + 6, y + rowH / 2 + 2);
        }

        // Texture memory rows (v=0 -> v=1).
        var rx = halfW + pad;
        ctx.fillStyle = '#dbe8ff';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText('纹理内存行（v=0 → v=1）', rx, 18);
        for (var j = 0; j < 8; j++) {
          var ty = top + j * rowH;
          var srcRow = uploadAnimState.flipY ? 7 - j : j;
          var activeDest = j === dest;
          ctx.fillStyle = UPLOAD_COLORS[srcRow];
          ctx.globalAlpha = activeDest ? 1 : 0.55;
          ctx.fillRect(rx, ty, boxW, rowH - 3);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = activeDest ? '#ffffff' : 'rgba(255,255,255,0.15)';
          ctx.lineWidth = activeDest ? 2 : 1;
          ctx.strokeRect(rx + 0.5, ty + 0.5, boxW - 1, rowH - 4);
          ctx.fillStyle = activeDest ? '#06101f' : '#c9d7ee';
          ctx.font = '10px ui-monospace, monospace';
          ctx.fillText('v=' + T.fmt(j / 8, 2) + ' ← row ' + srcRow, rx + 6, ty + rowH / 2 + 2);
        }

        // Arrow from source row to destination row.
        var sy = top + row * rowH + (rowH - 3) / 2;
        var dy = top + dest * rowH + (rowH - 3) / 2;
        ctx.strokeStyle = '#ffb703';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pad + boxW + 4, sy);
        ctx.lineTo(rx - 4, dy);
        ctx.stroke();
        ctx.fillStyle = '#ffb703';
        ctx.beginPath();
        ctx.arc(rx - 4, dy, 3, 0, Math.PI * 2);
        ctx.fill();

        if (time - uploadAnimLastReadout > 0.08) {
          uploadAnimLastReadout = time;
          updateUploadAnimReadout(row, dest);
        }
      }

      function updateUploadAnimReadout(row, dest) {
        if (row === undefined) {
          row = T.clamp(Math.round(uploadAnimState.row), 0, 7);
          dest = uploadAnimState.flipY ? 7 - row : row;
        }
        uploadAnimReadout.innerHTML =
          '<span class="kv"><span class="k">UNPACK_FLIP_Y_WEBGL</span><span class="v ' + (uploadAnimState.flipY ? 'warn' : 'good') + '">' + (uploadAnimState.flipY ? 'true' : 'false') + '</span></span>' +
          '<span class="kv"><span class="k">当前图片行</span><span class="v">row ' + row + '</span></span>' +
          '<span class="kv"><span class="k">写入纹理行</span><span class="v">' + dest + '（v=' + T.fmt(dest / 8, 2) + '）</span></span>' +
          '<span class="kv"><span class="k">v=0 对应</span><span class="v">' + (uploadAnimState.flipY ? '图片底部' : '图片顶部') + '</span></span>' +
          '<span class="kv"><span class="k">gfx 默认</span><span class="v good">不翻转（v=0 = 顶部）</span></span>' +
          '<span class="kv"><span class="k">上传速度</span><span class="v">' + T.fmt(uploadAnimState.speed, 2) + '×</span></span>';
      }

      uploadAnim2d = T.canvas2d(uploadAnimCanvas, drawUploadAnim, { animate: true });
      uploadAnimControls = T.controls(uploadAnimControlsEl, [
        {
          type: 'toggle', name: 'flipY', label: 'UNPACK_FLIP_Y_WEBGL（翻转 Y）', value: uploadAnimState.flipY,
          onInput: function (v) { uploadAnimState.flipY = v; updateUploadAnimReadout(); },
        },
        {
          type: 'slider', name: 'row', label: '当前行', min: 0, max: 7, step: 1, value: uploadAnimState.row,
          format: function (v) { return 'row ' + v; },
          onInput: function (v) {
            uploadAnimState.row = v;
            if (!uploadAnimSyncing) {
              uploadAnimPhase = v;
              if (uploadAnimState.auto) {
                uploadAnimState.auto = false;
                if (uploadAnimControls) uploadAnimControls.set('auto', false);
              }
            }
            updateUploadAnimReadout();
          },
        },
        {
          type: 'slider', name: 'speed', label: '上传速度', min: 0, max: 2, step: 0.05, value: uploadAnimState.speed,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { uploadAnimState.speed = v; updateUploadAnimReadout(); },
        },
        {
          type: 'toggle', name: 'auto', label: '自动逐行上传', value: uploadAnimState.auto,
          onInput: function (v) { uploadAnimState.auto = v; },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () {
            uploadAnimState.flipY = false;
            uploadAnimState.speed = 0.8;
            uploadAnimState.auto = true;
            uploadAnimState.row = 0;
            uploadAnimPhase = 0;
            if (uploadAnimControls) {
              uploadAnimSyncing = true;
              uploadAnimControls.set('flipY', false);
              uploadAnimControls.set('row', 0);
              uploadAnimControls.set('speed', 0.8);
              uploadAnimControls.set('auto', true);
              uploadAnimSyncing = false;
            }
            updateUploadAnimReadout();
          },
        },
      ]);
      uploadAnimInfo.textContent = 'gfx 不翻转 Y：图片顶行直接写入 v=0';
      updateUploadAnimReadout();
    },
  });
})();
