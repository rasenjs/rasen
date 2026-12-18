/**
 * Chapter 18 — Saltline: procedural sky and material system.
 *
 * Standards first: skybox / ray direction reconstruction, value noise and fBm,
 * horizon gradient and sun aureole, PBR metallic-roughness channels, texture
 * baking, normal-from-height, and decal projection. Then Saltline's choices:
 * the 2x2x2 sky box, 256x256 noise texture, GLSL ES 3.00 sky shader, the
 * Surface component, the material catalog, the bake pass and canvas-drawn
 * decals.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;

  // ---------------------------------------------------------------------------
  // SVG helpers
  // ---------------------------------------------------------------------------
  function svgText(x, y, text, fill, size, anchor, weight) {
    return '<text x="' + x + '" y="' + y + '"' +
      (anchor ? ' text-anchor="' + anchor + '"' : '') +
      ' fill="' + (fill || '#e8eefb') + '"' +
      (size ? ' font-size="' + size + '"' : '') +
      (weight ? ' font-weight="' + weight + '"' : '') +
      '>' + text + '</text>';
  }

  function svgBox(x, y, w, h, fill, stroke, rx) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' +
      (rx === undefined ? 8 : rx) + '" fill="' + fill + '" stroke="' + stroke + '"/>';
  }

  function svgArrow(x1, y1, x2, y2, color, marker) {
    return '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 +
      '" stroke="' + color + '" stroke-width="1.6" marker-end="url(#' + marker + ')"/>';
  }

  function svgMarker(id, color) {
    return '<marker id="' + id + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">' +
      '<path d="M 0 0 L 10 5 L 0 10 z" fill="' + color + '"/></marker>';
  }

  // ---------------------------------------------------------------------------
  // Shared CPU helpers for the Canvas2D demos
  // ---------------------------------------------------------------------------
  function ch18Hash2(x, y) {
    var h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return h - Math.floor(h);
  }

  function ch18Vnoise(x, y) {
    var ix = Math.floor(x), iy = Math.floor(y);
    var fx = x - ix, fy = y - iy;
    var ux = fx * fx * (3 - 2 * fx);
    var uy = fy * fy * (3 - 2 * fy);
    var a = ch18Hash2(ix, iy), b = ch18Hash2(ix + 1, iy);
    var c = ch18Hash2(ix, iy + 1), d = ch18Hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }

  function ch18Fbm(x, y, oct, lacunarity, gain) {
    var a = 0.5, s = 0, t = 0;
    var lac = lacunarity === undefined ? 2.0 : lacunarity;
    var g = gain === undefined ? 0.5 : gain;
    for (var i = 0; i < oct; i++) {
      s += a * ch18Vnoise(x, y);
      t += a;
      x = x * lac + 17.3;
      y = y * lac + 9.1;
      a *= g;
    }
    return t > 0 ? s / t : 0;
  }

  function ch18Smoothstep(lo, hi, x) {
    var t = T.clamp((x - lo) / (hi - lo), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function ch18Mix(a, b, t) {
    return a + (b - a) * t;
  }

  function ch18Aces(x) {
    x = Math.max(0, x);
    return Math.min(1, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
  }

  function ch18Rgb(r, g, b) {
    return 'rgb(' + Math.round(T.clamp(r, 0, 1) * 255) + ',' + Math.round(T.clamp(g, 0, 1) * 255) + ',' + Math.round(T.clamp(b, 0, 1) * 255) + ')';
  }

  // ---------------------------------------------------------------------------
  // SVG diagrams
  // ---------------------------------------------------------------------------
  function skyDiagram() {
    var out = [];
    out.push('<svg viewBox="0 0 760 300" width="100%" style="max-width:760px;height:auto" role="img" aria-label="Procedural sky: box, ray direction and cloud plane">');
    out.push('<defs>' +
      svgMarker('ch18-sky-arrow', '#4cc9f0') +
      svgMarker('ch18-sky-arrow2', '#ffb703') +
      '<linearGradient id="ch18-sky-grad" x1="0" y1="1" x2="0" y2="0">' +
      '<stop offset="0" stop-color="#f28c47"/><stop offset="0.45" stop-color="#3a4a66"/><stop offset="1" stop-color="#0e1621"/>' +
      '</linearGradient>' +
      '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');

    // Left panel: 2x2x2 box centred on the camera.
    out.push(svgText(190, 22, '① 2×2×2 天空盒（相机在中心）', '#e8eefb', 12, 'middle', 700));
    out.push(svgBox(50, 80, 160, 160, 'rgba(76,201,240,0.04)', '#2a3f6b', 4));
    out.push(svgBox(110, 50, 160, 160, 'rgba(76,201,240,0.04)', '#2a3f6b', 4));
    out.push('<g stroke="#2a3f6b" stroke-width="1.2">' +
      '<line x1="50" y1="80" x2="110" y2="50"/><line x1="210" y1="80" x2="270" y2="50"/>' +
      '<line x1="210" y1="240" x2="270" y2="210"/><line x1="50" y1="240" x2="110" y2="210"/>' +
      '</g>');
    out.push('<circle cx="160" cy="145" r="5" fill="#4cc9f0"/>');
    out.push(svgText(160, 162, 'camera', '#4cc9f0', 10, 'middle'));
    out.push(svgArrow(160, 145, 250, 80, '#4cc9f0', 'ch18-sky-arrow'));
    out.push(svgText(232, 104, 'd = normalize(vDir)', '#cfe0fb', 10, 'start'));
    out.push(svgText(160, 268, 'gl_Position = p.xyww → z/w = 1（远平面）', '#93a4c3', 10, 'middle'));
    out.push(svgText(160, 286, '只取视图矩阵的旋转部分 mat3(u_view)', '#6b7c9c', 10, 'middle'));

    // Right panel: ray direction and cloud plane projection.
    out.push(svgText(560, 22, '② 方向重建与云层平面投影', '#e8eefb', 12, 'middle', 700));
    out.push('<line x1="400" y1="230" x2="740" y2="230" stroke="#4cc9f0" stroke-opacity="0.55" stroke-width="1.5"/>');
    out.push(svgText(736, 246, 'horizon (d.y = 0)', '#4cc9f0', 9.5, 'end'));
    out.push('<line x1="430" y1="120" x2="720" y2="120" stroke="#7c5cff" stroke-width="1.5" stroke-dasharray="6 4"/>');
    out.push(svgText(716, 112, 'cloud plane H', '#c9b8ff', 9.5, 'end'));
    out.push('<circle cx="420" cy="230" r="5" fill="#4cc9f0"/>');
    out.push(svgText(420, 248, 'camera', '#4cc9f0', 9.5, 'middle'));
    out.push(svgArrow(420, 230, 620, 120, '#4cc9f0', 'ch18-sky-arrow'));
    out.push(svgText(512, 166, 'd', '#cfe0fb', 11, 'middle', 700));
    out.push('<line x1="620" y1="120" x2="620" y2="230" stroke="#ffb703" stroke-width="1.2" stroke-dasharray="4 3"/>');
    out.push(svgText(628, 180, 'H = 0.10', '#ffb703', 9.5, 'start'));
    out.push(svgText(560, 262, 't = H / d_y，q = d_xz · t', '#cfe0fb', 10, 'middle'));
    out.push(svgText(560, 278, 'Saltline：q = d_xz / (d_y + 0.10) ⊙ (0.62, 0.95)', '#cfe0fb', 10, 'middle'));
    out.push(svgText(560, 294, 'ts = 0.5·(d̂_xz·ŝ_xz + 1) ∈ [0,1]', '#93a4c3', 10, 'middle'));

    // Sun and gradient bar.
    out.push('<circle cx="700" cy="58" r="18" fill="rgba(255,183,3,0.16)" stroke="#ffb703" stroke-opacity="0.5"/>');
    out.push('<circle cx="700" cy="58" r="9" fill="rgba(255,183,3,0.35)" stroke="#ffb703"/>');
    out.push('<circle cx="700" cy="58" r="3.5" fill="#fff3c4"/>');
    out.push(svgText(700, 88, 'sunDir', '#ffb703', 9.5, 'middle'));
    out.push('<rect x="700" y="120" width="20" height="110" rx="3" fill="url(#ch18-sky-grad)" stroke="#2a3f6b"/>');
    out.push(svgText(694, 126, 'zenith', '#93a4c3', 9, 'end'));
    out.push(svgText(694, 228, 'horizon', '#93a4c3', 9, 'end'));

    out.push('</g></svg>');
    return out.join('');
  }

  function bakeDiagram() {
    var out = [];
    out.push('<svg viewBox="0 0 760 330" width="100%" style="max-width:760px;height:auto" role="img" aria-label="Material bake pipeline and channel packing">');
    out.push('<defs>' + svgMarker('ch18-bake-arrow', '#4cc9f0') + svgMarker('ch18-bake-arrow2', '#7c5cff') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');

    out.push(svgBox(10, 30, 150, 70, 'rgba(76,201,240,0.10)', '#4cc9f0'));
    out.push(svgText(85, 52, 'SURFACE_PRELUDE', '#e8eefb', 10.5, 'middle', 700));
    out.push(svgText(85, 68, '+ surf(uv)', '#93a4c3', 10, 'middle'));
    out.push(svgText(85, 84, '+ SURFACE_EPILOGUE', '#93a4c3', 10, 'middle'));

    out.push(svgBox(190, 30, 170, 70, 'rgba(124,92,255,0.12)', '#7c5cff'));
    out.push(svgText(275, 52, 'MRT 3 个颜色附件', '#e8eefb', 10.5, 'middle', 700));
    out.push(svgText(275, 68, 'o0 albedo · o1 ORM', '#93a4c3', 10, 'middle'));
    out.push(svgText(275, 84, 'o2 height', '#93a4c3', 10, 'middle'));

    out.push(svgBox(390, 30, 130, 70, 'rgba(255,183,3,0.10)', '#ffb703'));
    out.push(svgText(455, 52, 'readPixels', '#e8eefb', 10.5, 'middle', 700));
    out.push(svgText(455, 68, '逐附件读回', '#93a4c3', 10, 'middle'));
    out.push(svgText(455, 84, 'RGBA8 → Uint8Array', '#93a4c3', 9.5, 'middle'));

    out.push(svgBox(550, 30, 190, 70, 'rgba(61,220,151,0.10)', '#3ddc97'));
    out.push(svgText(645, 52, 'normalFromHeight', '#e8eefb', 10.5, 'middle', 700));
    out.push(svgText(645, 68, '高度 → 切线空间法线', '#93a4c3', 10, 'middle'));
    out.push(svgText(645, 84, '有限差分 + 归一化', '#93a4c3', 9.5, 'middle'));

    out.push(svgBox(190, 160, 170, 70, 'rgba(76,201,240,0.10)', '#4cc9f0'));
    out.push(svgText(275, 182, 'SurfaceSet', '#e8eefb', 10.5, 'middle', 700));
    out.push(svgText(275, 198, 'albedo / orm / normal', '#93a4c3', 10, 'middle'));
    out.push(svgText(275, 214, 'tile · size · key', '#93a4c3', 10, 'middle'));

    out.push(svgBox(430, 160, 200, 70, 'rgba(124,92,255,0.12)', '#7c5cff'));
    out.push(svgText(530, 182, 'Surface 着色器', '#e8eefb', 10.5, 'middle', 700));
    out.push(svgText(530, 198, '采样 + PBR + 湿润', '#93a4c3', 10, 'middle'));
    out.push(svgText(530, 214, 'tAlbedo · tOrm · tNormal', '#93a4c3', 9.5, 'middle'));

    out.push(svgArrow(162, 65, 186, 65, '#4cc9f0', 'ch18-bake-arrow'));
    out.push(svgArrow(362, 65, 386, 65, '#4cc9f0', 'ch18-bake-arrow'));
    out.push(svgArrow(522, 65, 546, 65, '#4cc9f0', 'ch18-bake-arrow'));
    out.push('<polyline points="455,100 455,120 275,120 275,156" fill="none" stroke="#4cc9f0" stroke-width="1.6" marker-end="url(#ch18-bake-arrow)"/>');
    out.push('<polyline points="645,100 645,120 530,120 530,156" fill="none" stroke="#3ddc97" stroke-width="1.6" marker-end="url(#ch18-bake-arrow)"/>');
    out.push(svgArrow(362, 195, 426, 195, '#7c5cff', 'ch18-bake-arrow2'));

    out.push(svgBox(10, 260, 230, 55, 'rgba(76,201,240,0.06)', '#2a3f6b', 6));
    out.push(svgText(20, 278, 'o0 albedo', '#4cc9f0', 10, 'start', 700));
    out.push(svgText(20, 294, 'RGB = sqrt(albedo)，A = alpha', '#cfe0fb', 9.5, 'start'));
    out.push(svgText(20, 308, '着色器 pow(tex, 2.0) 解码', '#93a4c3', 9, 'start'));

    out.push(svgBox(255, 260, 230, 55, 'rgba(124,92,255,0.06)', '#2a3f6b', 6));
    out.push(svgText(265, 278, 'o1 ORM', '#c9b8ff', 10, 'start', 700));
    out.push(svgText(265, 294, 'R = AO，G = roughness，B = metallic', '#cfe0fb', 9.5, 'start'));
    out.push(svgText(265, 308, '一张纹理三个通道', '#93a4c3', 9, 'start'));

    out.push(svgBox(500, 260, 250, 55, 'rgba(255,183,3,0.06)', '#2a3f6b', 6));
    out.push(svgText(510, 278, 'o2 height', '#ffb703', 10, 'start', 700));
    out.push(svgText(510, 294, 'R = 高字节，G = 低字节（16 位）', '#cfe0fb', 9.5, 'start'));
    out.push(svgText(510, 308, 'h = R/255 + G/(255²)', '#93a4c3', 9, 'start'));

    out.push(svgText(380, 326, '烘焙结果按 set 名缓存：48 个材质共享 29 个纹理集，每个 set 只烘焙一次。', '#6b7c9c', 9.5, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function decalDiagram() {
    var out = [];
    out.push('<svg viewBox="0 0 760 260" width="100%" style="max-width:760px;height:auto" role="img" aria-label="Decal projection: normal offset, depth test and alpha blend">');
    out.push('<defs>' + svgMarker('ch18-decal-arrow', '#ffb703') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');

    out.push(svgText(190, 22, '① 贴花四边形沿法线偏移', '#e8eefb', 12, 'middle', 700));
    out.push('<line x1="260" y1="50" x2="260" y2="220" stroke="#4cc9f0" stroke-width="2"/>');
    out.push(svgText(260, 238, '墙面 z = 0', '#4cc9f0', 9.5, 'middle'));
    out.push('<line x1="280" y1="70" x2="280" y2="200" stroke="#ffb703" stroke-width="2"/>');
    out.push(svgText(280, 58, '贴花 z = ε', '#ffb703', 9.5, 'middle'));
    out.push('<circle cx="60" cy="135" r="5" fill="#e8eefb"/>');
    out.push(svgText(60, 152, 'camera', '#93a4c3', 9.5, 'middle'));
    out.push('<line x1="66" y1="135" x2="258" y2="135" stroke="rgba(147,164,195,0.45)" stroke-dasharray="4 3"/>');
    out.push(svgArrow(260, 135, 280, 135, '#ffb703', 'ch18-decal-arrow'));
    out.push(svgText(270, 126, 'ε', '#ffb703', 10, 'middle', 700));
    out.push(svgText(190, 252, 'p_decal = p_surface + ε·n，ε ≈ 0.004', '#cfe0fb', 10, 'middle'));
    out.push('<line x1="240" y1="180" x2="300" y2="180" stroke="#ff6b6b" stroke-width="1.2" stroke-dasharray="3 3"/>');
    out.push(svgText(190, 196, 'ε = 0 → 共面 → z-fighting', '#ff6b6b', 9.5, 'middle'));

    out.push(svgText(560, 22, '② 深度与混合状态', '#e8eefb', 12, 'middle', 700));
    out.push(svgBox(420, 42, 310, 170, 'rgba(10,16,32,0.7)', '#2a3f6b', 8));
    var rows = [
      ['blend', 'normal (SRC_ALPHA, 1−SRC_ALPHA)'],
      ['transparent', 'true'],
      ['depthWrite', 'false'],
      ['depthTest', 'true'],
      ['cull', 'none'],
      ['discard', 'if (tex.a < 0.004) discard'],
    ];
    for (var i = 0; i < rows.length; i++) {
      var y = 66 + i * 24;
      out.push(svgText(436, y, rows[i][0], '#4cc9f0', 10, 'start', 700));
      out.push(svgText(530, y, rows[i][1], '#cfe0fb', 9.5, 'start'));
    }
    out.push(svgText(575, 240, 'C_out = C_decal·α + C_wall·(1 − α)', '#cfe0fb', 10.5, 'middle'));
    out.push(svgText(575, 256, '透明像素不写深度，避免遮挡后面的透明物体', '#6b7c9c', 9.5, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------------------
  // Three-backend shader references: sky
  // ---------------------------------------------------------------------------
  var SKY_WGSL = `// WebGPU · WGSL（简化版，镜像 examples/saltline/src/sky.ts 的 SKY_WGSL）
// 源文件用 sceneWgsl(...) 生成 MaterialUniforms 并绑定 @group(0) @binding(0) var<uniform> u；
// 天空自己声明的 uniform（每个 vec4 一槽，16 字节对齐）：
//   uTime, uEnv, uFlash, uExposure, uTonemap, uFlashDir, uSunDir, uZen, uHor, uHorAway, uSunCol
// sceneWgsl 同时提供内置的 u.u_view / u.u_projection。
@group(0) @binding(1) var tNoise: texture_2d<f32>;
@group(0) @binding(2) var s_tNoise: sampler;

fn n2(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f0 = fract(p);
  let f = f0 * f0 * (3.0 - 2.0 * f0);
  // 噪声纹理没有 mip 链；level 0 等价于 GLSL 的隐式 LOD
  return textureSampleLevel(tNoise, s_tNoise, (i + f + 0.5) / 256.0, 0.0).r;
}

fn fbm5(pIn: vec2<f32>) -> f32 {
  var p = pIn;
  var a = 0.5;
  var s = 0.0;
  for (var i = 0; i < 5; i = i + 1) {
    s = s + a * n2(p);
    p = vec2<f32>(1.6 * p.x - 1.2 * p.y, 1.2 * p.x + 1.6 * p.y) + 17.3;
    a = a * 0.5;
  }
  return s / 0.96875;
}
// fbm3：同样的循环，3 个八度，归一化 / 0.875

fn skyToSun(d: vec3<f32>) -> f32 {
  return clamp(dot(normalize(d.xz + vec2<f32>(1e-5)), normalize(u.uSunDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
}
fn horizonColor(d: vec3<f32>) -> vec3<f32> {
  let ts = skyToSun(d);
  var c = mix(u.uHorAway.xyz, u.uHorAway.xyz * 1.25 + vec3<f32>(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  c = mix(c, u.uHor.xyz * vec3<f32>(1.9, 1.55, 1.2), pow(ts, 6.0));
  c = mix(c, vec3<f32>(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  return c;
}

struct SkyVaryings {
  @builtin(position) position: vec4<f32>,
  @location(0) vDir: vec3<f32>,
};

@vertex
fn vertexMain(@location(0) a_position: vec3<f32>) -> SkyVaryings {
  var out: SkyVaryings;
  out.vDir = a_position;
  // 只用视图矩阵的旋转部分：天空盒永远以相机为中心
  let m3 = mat3x3<f32>(u.u_view[0].xyz, u.u_view[1].xyz, u.u_view[2].xyz);
  let p = u.u_projection * vec4<f32>(m3 * a_position, 1.0);
  out.position = vec4<f32>(p.xy, p.w, p.w); // 等价 GLSL 的 p.xyww：落在远平面
  return out;
}

struct SkyFragIn {
  @builtin(position) fragPos: vec4<f32>,
  @location(0) vDir: vec3<f32>,
};

@fragment
fn fragmentMain(in: SkyFragIn) -> @location(0) vec4<f32> {
  let d = normalize(in.vDir);
  let h = max(d.y, 0.0);
  let mu = dot(d, u.uSunDir.xyz);
  let s = max(mu, 0.0);
  let ts = skyToSun(d);

  // 1) 晴空：地平线 -> 中层 -> 天顶 + 太阳光晕
  let hc = horizonColor(d);
  let midC = mix(vec3<f32>(0.15, 0.24, 0.36), vec3<f32>(0.72, 0.50, 0.34), pow(ts, 3.0));
  var clearC = mix(hc, midC, smoothstep(0.0, 0.17, h));
  clearC = mix(clearC, vec3<f32>(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  clearC = clearC + u.uSunCol.xyz * vec3<f32>(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);

  // 2) 云层：投影到水平云平面 + 域扭曲 + fBm + 脊状噪声
  let cuv = d.xz / (h + 0.10) * vec2<f32>(0.62, 0.95);
  let q = cuv + vec2<f32>(-0.012, 0.004) * u.uTime.x;
  let warp = fbm3(q * 0.45 + 7.1);
  let qq = q + (warp - 0.5) * 1.3;
  var dens = fbm5(qq);
  // ... ridg / big / body / cov / edge / rag / deck / hole / scud

  // 3) 云层光照：朝太阳方向再采样密度 = 自阴影
  let sd = normalize(u.uSunDir.xz);
  let densS = fbm5(qq + sd * 0.22);
  let relief = clamp((dens - densS) * 4.5 + 0.5, 0.0, 1.0);
  // ... cool 底 + warm 边缘 + u.uFlash.x 闪电泛光 + 地平线淡出

  // 4) 合成：太阳圆盘、地平线以下、u.uTonemap.x > 0.5 时 ACES + gamma
  var col = mix(clearC, cloudC, cov * 0.985);
  // ...
  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}`;

  var SKY_GLSL300 = `// ===== vertex shader (examples/saltline/src/sky.ts SKY_VERTEX) =====
#version 300 es
in vec3 a_position;
uniform mat4 u_projection;
uniform mat4 u_view;
out vec3 vDir;
void main() {
  vDir = a_position;
  // Rotation-only view transform: the sky shell is always centred on the camera.
  vec4 p = u_projection * vec4(mat3(u_view) * a_position, 1.0);
  gl_Position = p.xyww;
}

// ===== fragment shader (examples/saltline/src/sky.ts SKY_FRAGMENT，简化) =====
#version 300 es
precision highp float;
in vec3 vDir;
out vec4 fragColor;
uniform float uTime, uEnv, uFlash, uExposure, uTonemap;
uniform vec3 uFlashDir;
uniform sampler2D tNoise;
uniform vec3 uSunDir, uZen, uHor, uHorAway, uSunCol;

float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return texture(tNoise, (i + f + 0.5) / 256.0).r; }
float fbm5(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return s / 0.96875; }
float fbm3(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++){ s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return s / 0.875; }
float skyToSun(vec3 d){ return clamp(dot(normalize(d.xz + vec2(1e-5)), normalize(uSunDir.xz)) * 0.5 + 0.5, 0.0, 1.0); }
vec3 horizonColor(vec3 d){
  float ts = skyToSun(d);
  vec3 c = mix(uHorAway, uHorAway * 1.25 + vec3(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  c = mix(c, uHor * vec3(1.9, 1.55, 1.2), pow(ts, 6.0));
  c = mix(c, vec3(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  return c;
}

void main(){
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  float mu = dot(d, uSunDir);
  float s = max(mu, 0.0);
  float ts = skyToSun(d);

  // 1) 晴空 + 太阳光晕
  vec3 hc = horizonColor(d);
  vec3 midC = mix(vec3(0.15, 0.24, 0.36), vec3(0.72, 0.50, 0.34), pow(ts, 3.0));
  vec3 clearC = mix(hc, midC, smoothstep(0.0, 0.17, h));
  clearC = mix(clearC, vec3(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  clearC += uSunCol * vec3(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);

  // 2) 云层：平面投影 + 域扭曲 + fBm
  vec2 cuv = d.xz / (h + 0.10) * vec2(0.62, 0.95);
  vec2 q = cuv + vec2(-0.012, 0.004) * uTime;
  float warp = fbm3(q * 0.45 + 7.1);
  vec2 qq = q + (warp - 0.5) * 1.3;
  float dens = fbm5(qq);
  // ... ridge noise（ridg）、覆盖率 cov、deck 边缘、太阳洞 hole、scud

  // 3) 云层光照：朝太阳方向再采样一次密度 = 自阴影
  vec2 sd = normalize(uSunDir.xz);
  float densS = fbm5(qq + sd * 0.22);
  float relief = clamp((dens - densS) * 4.5 + 0.5, 0.0, 1.0);
  // ... cool 底色 + warm 边缘 + uFlash 闪电 + 地平线淡出

  // 4) 合成：太阳圆盘、地平线以下、uTonemap 开启时 ACES + gamma
  vec3 col = mix(clearC, cloudC, cov * 0.985);
  // ...
  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

  var SKY_GLSL100 = `// ===== vertex shader (WebGL1 fallback) =====
attribute vec3 a_position;
uniform mat4 u_projection;
uniform mat4 u_view;
varying vec3 vDir;
void main() {
  vDir = a_position;
  vec4 p = u_projection * vec4(mat3(u_view) * a_position, 1.0);
  gl_Position = p.xyww;
}

// ===== fragment shader (WebGL1 fallback) =====
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vDir;
uniform float uTime, uEnv, uFlash, uExposure, uTonemap;
uniform vec3 uFlashDir;
uniform sampler2D tNoise;
uniform vec3 uSunDir, uZen, uHor, uHorAway, uSunCol;

float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return texture2D(tNoise, (i + f + 0.5) / 256.0).r; }
float fbm5(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return s / 0.96875; }
float fbm3(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++){ s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return s / 0.875; }
float skyToSun(vec3 d){ return clamp(dot(normalize(d.xz + vec2(1e-5)), normalize(uSunDir.xz)) * 0.5 + 0.5, 0.0, 1.0); }
vec3 horizonColor(vec3 d){
  float ts = skyToSun(d);
  vec3 c = mix(uHorAway, uHorAway * 1.25 + vec3(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  c = mix(c, uHor * vec3(1.9, 1.55, 1.2), pow(ts, 6.0));
  c = mix(c, vec3(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  return c;
}

void main(){
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  float mu = dot(d, uSunDir);
  float s = max(mu, 0.0);
  float ts = skyToSun(d);

  // 1) 晴空 + 太阳光晕
  vec3 hc = horizonColor(d);
  vec3 midC = mix(vec3(0.15, 0.24, 0.36), vec3(0.72, 0.50, 0.34), pow(ts, 3.0));
  vec3 clearC = mix(hc, midC, smoothstep(0.0, 0.17, h));
  clearC = mix(clearC, vec3(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  clearC += uSunCol * vec3(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);

  // 2) 云层：平面投影 + 域扭曲 + fBm
  vec2 cuv = d.xz / (h + 0.10) * vec2(0.62, 0.95);
  vec2 q = cuv + vec2(-0.012, 0.004) * uTime;
  float warp = fbm3(q * 0.45 + 7.1);
  vec2 qq = q + (warp - 0.5) * 1.3;
  float dens = fbm5(qq);
  // ... ridge noise、覆盖率、deck 边缘、太阳洞、scud

  // 3) 云层光照：朝太阳方向再采样一次密度 = 自阴影
  vec2 sd = normalize(uSunDir.xz);
  float densS = fbm5(qq + sd * 0.22);
  float relief = clamp((dens - densS) * 4.5 + 0.5, 0.0, 1.0);
  // ... cool 底色 + warm 边缘 + 闪电 + 地平线淡出

  // 4) 合成：太阳圆盘、地平线以下、ACES 色调映射
  vec3 col = mix(clearC, cloudC, cov * 0.985);
  // ...
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

  var SURFACE_WGSL = `// WebGPU · WGSL（简化版，镜像 examples/saltline/src/materials/surface-shader.ts 的 SURFACE_WGSL）
// sceneWgsl(自己的 uniform) 生成 MaterialUniforms 并绑定 @group(0) @binding(0) var<uniform> u；
// 自己的 uniform 每个打包为 vec4<f32>（u_tint, u_roughness, u_normalScale, u_wet, u_wetP,
// u_macro, u_tile, u_fx, u_alphaCut, u_triplanar, u_emissive, u_sunColor, u_envSky,
// u_envHorizon, u_envGround, u_envIrrC/A/B, u_envIntensity, u_exposure, u_tonemap）
@group(0) @binding(1) var tAlbedo: texture_2d<f32>;
@group(0) @binding(2) var s_tAlbedo: sampler;
@group(0) @binding(3) var tOrm: texture_2d<f32>;
@group(0) @binding(4) var s_tOrm: sampler;
@group(0) @binding(5) var tNormal: texture_2d<f32>;
@group(0) @binding(6) var s_tNormal: sampler;
@group(0) @binding(7) var tNoise: texture_2d<f32>;
@group(0) @binding(8) var s_tNoise: sampler;
// sceneShadowPcssWgsl(4) 追加阴影贴图绑定

struct SurfaceVaryings {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

@vertex
fn vertexMain(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> SurfaceVaryings {
  var out: SurfaceVaryings;
  let world = u.u_model * vec4<f32>(a_position, 1.0);
  out.vWorldPos = world.xyz;
  out.vNormal = (u.u_model * vec4<f32>(a_normal, 0.0)).xyz;
  out.vUv = a_uv;
  out.position = u.u_viewProj * world;
  return out;
}

const SL_PI: f32 = 3.14159265359;
// D_GGX / V_GGX / envIrradiance / envSpecRadiance / dfgApprox / sceneShadowN ...

@fragment
fn fragmentMain(in: VSOut) -> @location(0) vec4<f32> {
  let uv = in.vUv / u.u_tile.xy;
  // 1) 采样烘焙通道：albedo 是 sqrt 编码，ORM = AO / Rough / Metal
  let texColor = pow(max(textureSampleLevel(tAlbedo, s_tAlbedo, uv, 0.0).rgb, vec3<f32>(0.0)), vec3<f32>(2.0));
  let orm = textureSampleLevel(tOrm, s_tOrm, uv, 0.0);
  var mapN = textureSampleLevel(tNormal, s_tNormal, uv, 0.0).xyz * 2.0 - vec3<f32>(1.0);
  var albedo = u.u_tint.xyz * texColor;
  var roughness = u.u_roughness.x * orm.g;
  let metalness = u.u_metalness.x * orm.b;
  var N = normalize(in.vNormal);

  // 2) 湿润：变暗 albedo、降低 roughness（u_wetP 控制）、压平法线
  let wetK = u.u_wet.x * smoothstep(0.15, 0.85, N.y);
  albedo = albedo * (1.0 - u.u_wetP.x * wetK);
  roughness = mix(roughness, roughness * u.u_wetP.y, wetK);

  // 3) 屏幕导数 TBN（WebGPU dpdy 方向相反，需取负）
  let dp1 = dpdx(in.vWorldPos); let dp2 = -dpdy(in.vWorldPos);
  let du1 = dpdx(uv); let du2 = -dpdy(uv);
  var T = normalize(dp1 * du2.y - dp2 * du1.y + vec3<f32>(1e-6));
  let B = normalize(cross(N, T));
  T = cross(B, N);
  mapN = vec3<f32>(mapN.xy * (u.u_normalScale.x * (1.0 - 0.45 * wetK)), mapN.z);
  N = normalize(T * mapN.x + B * mapN.y + N * mapN.z);

  // 4) 直接光：Cook-Torrance（GGX D + Smith V + Schlick F）+ 阴影
  let shadow = sceneShadowN(in.vWorldPos, N, in.fragPos.xy);
  let V = normalize(u.u_cameraPos.xyz - in.vWorldPos);
  let L = normalize(u.u_lightDir.xyz);
  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 1e-4);
  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);
  let F0 = mix(vec3<f32>(0.04), albedo, metalness);
  let diffuseColor = albedo * (1.0 - metalness);
  let F = F0 + (vec3<f32>(1.0) - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  let alpha = roughness * roughness;
  let sun = (diffuseColor / SL_PI + F * V_GGX(ndl, ndv, alpha) * D_GGX(alpha, ndh)) * u.u_sunColor.xyz * u.u_sunIntensity.x * ndl * shadow;

  // 5) 环境光：解析天空 IBL（split-sum DFG + multiscatter）+ 雾 + ACES
  let envDiffRad = envIrradiance(N);
  let R = normalize(mix(reflect(-V, N), N, roughness * roughness));
  let envSpecRad = envSpecRadiance(R, roughness);
  var color = sun + diffuseColor * envDiffRad * u.u_envIntensity.x + envSpecRad * u.u_envIntensity.x;
  if (u.u_tonemap.x > 0.5) {
    color = pow(aces(color * u.u_exposure.x), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(max(color, vec3<f32>(0.0)), tex.a);
}`;

  var SURFACE_GLSL300 = `// ===== vertex shader =====
#version 300 es
in vec3 a_position; in vec3 a_normal; in vec2 a_uv;
uniform mat4 u_viewProj; uniform mat4 u_model;
out vec3 vWorldPos; out vec3 vNormal; out vec2 vUv;
out vec3 vObjPos; out vec3 vObjNormal;
void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  vWorldPos = world.xyz; vNormal = mat3(u_model) * a_normal; vUv = a_uv;
  vObjPos = a_position; vObjNormal = a_normal;
  gl_Position = u_viewProj * world;
}

// ===== fragment shader（简化自 examples/saltline/src/materials/surface-shader.ts） =====
#version 300 es
precision highp float;
precision highp int;
in vec3 vWorldPos; in vec3 vNormal; in vec2 vUv;
in vec3 vObjPos; in vec3 vObjNormal;
uniform sampler2D tAlbedo, tOrm, tNormal, tNoise;
uniform mat4 u_model;
uniform vec3 u_tint, u_emissive;
uniform float u_tintMode, u_roughness, u_metalness, u_normalScale, u_wet, u_fx, u_alphaCut, u_triplanar;
uniform vec4 u_wetP, u_macro;
uniform vec2 u_tile;
uniform vec3 u_sunColor, u_envSky, u_envHorizon, u_envGround, u_envIrrC, u_envIrrA, u_envIrrB;
uniform vec3 u_lightDir, u_cameraPos, u_fogColor;
uniform float u_sunIntensity, u_envIntensity, u_exposure, u_tonemap, u_fogDensity, u_srgbOut;
out vec4 fragColor;
const float PI = 3.14159265359;

float sceneShadowN(vec3 p, vec3 n) { /* ... post/shadows.ts PCSS 阴影 ... */ return 1.0; }
vec3 skySharp(vec3 d) { /* ... 解析天空 ... */ return vec3(0.1); }
vec3 envIrradiance(vec3 n) {
  float sunDot = max(dot(n, normalize(u_lightDir)), 0.0);
  return u_envIrrC + u_envIrrA * n.y + u_envIrrB * pow(sunDot, 1.5);
}
vec3 envSpecRadiance(vec3 r, float roughness) {
  vec3 blurred = envIrradiance(r);
  float t = smoothstep(0.1, 0.75, roughness) * (1.0 + (1.0 - abs(r.y)));
  return mix(skySharp(r), blurred, clamp(t, 0.0, 1.0));
}
vec2 dfgApprox(float roughness, float dotNV) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = roughness * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * dotNV)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a004 + r.zw;
}
float D_GGX(float alpha, float dotNH) {
  float a2 = alpha * alpha;
  float denom = dotNH * dotNH * (a2 - 1.0) + 1.0;
  return (1.0 / PI) * a2 / (denom * denom);
}
float V_GGX(float dotNL, float dotNV, float alpha) {
  float GGXV = dotNL * sqrt(dotNV * dotNV * (1.0 - alpha * alpha) + alpha * alpha);
  float GGXL = dotNV * sqrt(dotNL * dotNL * (1.0 - alpha * alpha) + alpha * alpha);
  return 0.5 / (GGXV + GGXL);
}
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  // 1) 采样烘焙通道：albedo is sqrt-encoded, ORM = AO / Rough / Metal
  vec2 uv = vUv / u_tile;
  vec3 texColor = pow(max(texture(tAlbedo, uv).rgb, vec3(0.0)), vec3(2.0));
  vec4 orm = texture(tOrm, uv);
  vec3 mapN = texture(tNormal, uv).xyz * 2.0 - 1.0;
  vec3 albedo = u_tint * texColor;
  float roughness = u_roughness * orm.g;
  float metalness = u_metalness * orm.b;
  vec3 N = normalize(vNormal);

  // 2) 湿润：变暗 albedo、降低 roughness、压平法线
  float wetK = u_wet * smoothstep(0.15, 0.85, N.y);
  albedo *= 1.0 - u_wetP.x * wetK;
  roughness = mix(roughness, roughness * u_wetP.y, wetK);

  // 3) 屏幕导数 TBN 法线映射（无需 tangent 属性）
  vec3 dp1 = dFdx(vWorldPos); vec3 dp2 = dFdy(vWorldPos);
  vec2 du1 = dFdx(uv); vec2 du2 = dFdy(uv);
  vec3 T = normalize(dp1 * du2.y - dp2 * du1.y + vec3(1e-6));
  vec3 B = normalize(cross(N, T));
  T = cross(B, N);
  mapN.xy *= u_normalScale * (1.0 - 0.45 * wetK);
  N = normalize(T * mapN.x + B * mapN.y + N * mapN.z);

  // 4) Cook-Torrance 直接光：GGX D + Smith V + Schlick F + PCSS 阴影
  vec3 V = normalize(u_cameraPos - vWorldPos);
  vec3 L = normalize(u_lightDir);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 1e-4);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  vec3 F0 = mix(vec3(0.04), albedo, metalness);
  vec3 diffuseColor = albedo * (1.0 - metalness);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float alpha = roughness * roughness;
  float shadow = sceneShadowN(vWorldPos, N);
  vec3 sun = (diffuseColor / PI + F * V_GGX(ndl, ndv, alpha) * D_GGX(alpha, ndh)) * u_sunColor * u_sunIntensity * ndl * shadow;

  // 5) 环境光：解析天空 IBL（split-sum DFG + multiscatter）+ 雾 + 色调映射
  vec3 envDiffRad = envIrradiance(N);
  vec3 R = normalize(mix(reflect(-V, N), N, roughness * roughness));
  vec3 envSpecRad = envSpecRadiance(R, roughness);
  vec2 fab = dfgApprox(roughness, ndv);
  vec3 FssEss = F0 * fab.x + fab.y;
  float Ess = fab.x + fab.y;
  float Ems = 1.0 - Ess;
  vec3 Favg = F0 + (1.0 - F0) * 0.047619;
  vec3 Fms = FssEss * Favg / (1.0 - Ems * Favg);
  vec3 multiScatter = Fms * Ems;
  vec3 totalScattering = FssEss + multiScatter;
  vec3 envDiffuse = diffuseColor * (1.0 - max(max(totalScattering.r, totalScattering.g), totalScattering.b)) * envDiffRad * u_envIntensity;
  vec3 envSpec = (envSpecRad * FssEss + multiScatter * envDiffRad) * u_envIntensity;
  vec3 color = sun + envDiffuse + envSpec + u_emissive;

  if (u_tonemap > 0.5) {
    color = pow(aces(color * u_exposure), vec3(1.0 / 2.2));
  } else if (u_srgbOut > 0.5) {
    color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(max(color, vec3(0.0)), 1.0);
}`;

  var SURFACE_GLSL100 = `// ===== vertex shader (WebGL1 fallback) =====
attribute vec3 a_position; attribute vec3 a_normal; attribute vec2 a_uv;
uniform mat4 u_viewProj; uniform mat4 u_model;
varying vec3 vWorldPos; varying vec3 vNormal; varying vec2 vUv;
varying vec3 vObjPos; varying vec3 vObjNormal;
void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  vWorldPos = world.xyz; vNormal = mat3(u_model) * a_normal; vUv = a_uv;
  vObjPos = a_position; vObjNormal = a_normal;
  gl_Position = u_viewProj * world;
}

// ===== fragment shader (WebGL1 fallback) =====
#extension GL_OES_standard_derivatives : enable
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vWorldPos; varying vec3 vNormal; varying vec2 vUv;
varying vec3 vObjPos; varying vec3 vObjNormal;
uniform sampler2D tAlbedo, tOrm, tNormal, tNoise;
uniform mat4 u_model;
uniform vec3 u_tint, u_emissive;
uniform float u_tintMode, u_roughness, u_metalness, u_normalScale, u_wet, u_fx, u_alphaCut, u_triplanar;
uniform vec4 u_wetP, u_macro;
uniform vec2 u_tile;
uniform vec3 u_sunColor, u_envSky, u_envHorizon, u_envGround, u_envIrrC, u_envIrrA, u_envIrrB;
uniform vec3 u_lightDir, u_cameraPos, u_fogColor;
uniform float u_sunIntensity, u_envIntensity, u_exposure, u_tonemap, u_fogDensity, u_srgbOut;
const float PI = 3.14159265359;

float D_GGX(float alpha, float dotNH) {
  float a2 = alpha * alpha;
  float denom = dotNH * dotNH * (a2 - 1.0) + 1.0;
  return (1.0 / PI) * a2 / (denom * denom);
}
float V_GGX(float dotNL, float dotNV, float alpha) {
  float GGXV = dotNL * sqrt(dotNV * dotNV * (1.0 - alpha * alpha) + alpha * alpha);
  float GGXL = dotNV * sqrt(dotNL * dotNL * (1.0 - alpha * alpha) + alpha * alpha);
  return 0.5 / (GGXV + GGXL);
}
vec3 envIrradiance(vec3 n) {
  float sunDot = max(dot(n, normalize(u_lightDir)), 0.0);
  return u_envIrrC + u_envIrrA * n.y + u_envIrrB * pow(sunDot, 1.5);
}
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  // 1) 采样烘焙通道：albedo is sqrt-encoded, ORM = AO / Rough / Metal
  vec2 uv = vUv / u_tile;
  vec3 texColor = pow(max(texture2D(tAlbedo, uv).rgb, vec3(0.0)), vec3(2.0));
  vec4 orm = texture2D(tOrm, uv);
  vec3 mapN = texture2D(tNormal, uv).xyz * 2.0 - 1.0;
  vec3 albedo = u_tint * texColor;
  float roughness = u_roughness * orm.g;
  float metalness = u_metalness * orm.b;
  vec3 N = normalize(vNormal);

  // 2) 湿润：变暗 albedo、降低 roughness、压平法线
  float wetK = u_wet * smoothstep(0.15, 0.85, N.y);
  albedo *= 1.0 - u_wetP.x * wetK;
  roughness = mix(roughness, roughness * u_wetP.y, wetK);

  // 3) 屏幕导数 TBN 法线映射（无需 tangent 属性）
  vec3 dp1 = dFdx(vWorldPos); vec3 dp2 = dFdy(vWorldPos);
  vec2 du1 = dFdx(uv); vec2 du2 = dFdy(uv);
  vec3 T = normalize(dp1 * du2.y - dp2 * du1.y + vec3(1e-6));
  vec3 B = normalize(cross(N, T));
  T = cross(B, N);
  mapN.xy *= u_normalScale * (1.0 - 0.45 * wetK);
  N = normalize(T * mapN.x + B * mapN.y + N * mapN.z);

  // 4) Cook-Torrance 直接光：GGX D + Smith V + Schlick F（WebGL1 回退忽略阴影）
  vec3 V = normalize(u_cameraPos - vWorldPos);
  vec3 L = normalize(u_lightDir);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 1e-4);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  vec3 F0 = mix(vec3(0.04), albedo, metalness);
  vec3 diffuseColor = albedo * (1.0 - metalness);
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float alpha = roughness * roughness;
  vec3 sun = (diffuseColor / PI + F * V_GGX(ndl, ndv, alpha) * D_GGX(alpha, ndh)) * u_sunColor * u_sunIntensity * ndl;

  // 5) 环境光（简化：漫反射辐照度拟合，不含 split-sum 镜面项）+ 色调映射
  vec3 color = sun + diffuseColor * envIrradiance(N) * u_envIntensity + u_emissive;
  if (u_tonemap > 0.5) {
    color = pow(aces(color * u_exposure), vec3(1.0 / 2.2));
  } else if (u_srgbOut > 0.5) {
    color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));
  }
  gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
}`;

    var DEMO_SKY_VS = `attribute vec2 a_pos;
varying vec2 v_ndc;
void main() {
  v_ndc = a_pos;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

  var DEMO_SKY_FS = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_ndc;
uniform vec2 u_res;
uniform float u_time;
uniform float u_pitch;
uniform float u_cloud;
uniform float u_exposure;
uniform float u_tonemap;
uniform vec3 u_sunDir;
uniform vec3 u_sunCol;
uniform vec3 u_hor;
uniform vec3 u_horAway;
uniform sampler2D tNoise;

float n2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture2D(tNoise, (i + f + 0.5) / 256.0).r;
}
float fbm5(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * n2(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3;
    a *= 0.5;
  }
  return s / 0.96875;
}
float fbm3(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 3; i++) {
    s += a * n2(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3;
    a *= 0.5;
  }
  return s / 0.875;
}
float skyToSun(vec3 d) {
  return clamp(dot(normalize(d.xz + vec2(1e-5)), normalize(u_sunDir.xz)) * 0.5 + 0.5, 0.0, 1.0);
}
vec3 horizonColor(vec3 d) {
  float ts = skyToSun(d);
  vec3 c = mix(u_horAway, u_horAway * 1.25 + vec3(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));
  c = mix(c, u_hor * vec3(1.9, 1.55, 1.2), pow(ts, 6.0));
  c = mix(c, vec3(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));
  return c;
}
vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  float aspect = u_res.x / max(u_res.y, 1.0);
  float tanHalf = 0.70;
  vec3 rd = normalize(vec3(v_ndc.x * aspect * tanHalf, v_ndc.y * tanHalf, -1.0));
  float cp = cos(u_pitch), sp = sin(u_pitch);
  rd = vec3(rd.x, rd.y * cp - rd.z * sp, rd.y * sp + rd.z * cp);

  vec3 d = normalize(rd);
  float h = max(d.y, 0.0);
  float mu = dot(d, u_sunDir);
  float s = max(mu, 0.0);
  float ts = skyToSun(d);

  vec3 hc = horizonColor(d);
  vec3 midC = mix(vec3(0.15, 0.24, 0.36), vec3(0.72, 0.50, 0.34), pow(ts, 3.0));
  vec3 clearC = mix(hc, midC, smoothstep(0.0, 0.17, h));
  clearC = mix(clearC, vec3(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));
  clearC += u_sunCol * vec3(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);

  vec2 cuv = d.xz / (h + 0.10) * vec2(0.62, 0.95);
  vec2 wind = vec2(-0.012, 0.004) * u_time;
  vec2 q = cuv + wind;
  float warp = fbm3(q * 0.45 + 7.1);
  vec2 qq = q + (warp - 0.5) * 1.3;
  float dens = fbm5(qq);
  float ridg = 1.0 - abs(2.0 * fbm3(qq * 3.1 + 5.0) - 1.0);
  dens = dens * 0.86 + (ridg - 0.6) * 0.16 * smoothstep(0.03, 0.25, h);
  float big = n2(q * 0.19 + 3.7);
  float body = dens * 0.74 + big * 0.36;
  float cov = smoothstep(0.31, 0.50, body + (u_cloud - 0.5) * 0.35);
  float edge = mix(0.030, 0.285, pow(ts, 1.7));
  float rag = (n2(q * 0.9 + 11.0) - 0.5) * 0.16 + (dens - 0.5) * 0.10;
  float deck = smoothstep(edge - 0.035, edge + 0.11, h + rag * (0.35 + ts));
  cov *= deck;
  float hole = smoothstep(0.972, 0.9985, mu + (dens - 0.5) * 0.012);
  cov *= 1.0 - 0.93 * hole;
  float scud = smoothstep(0.55, 0.85, fbm3(q * vec2(0.55, 1.9) + 31.0)) * (1.0 - deck) * smoothstep(0.02, 0.10, h) * 0.55 * (1.0 - 0.8 * hole);

  vec2 sd = normalize(u_sunDir.xz);
  float densS = fbm5(qq + sd * 0.22);
  float relief = clamp((dens - densS) * 4.5 + 0.5, 0.0, 1.0);
  float thick = smoothstep(0.40, 0.72, body);
  vec3 cool = mix(vec3(0.155, 0.195, 0.255), vec3(0.030, 0.042, 0.064), thick);
  cool *= 0.55 + 0.9 * relief * relief;
  cool += vec3(0.07, 0.10, 0.15) * pow(1.0 - thick, 3.0);
  float nearSun = pow(ts, 5.0) * exp(-max(h - edge, 0.0) * 4.5) * 0.9 + pow(s, 7.0) * 0.9;
  vec3 warm = (u_hor * vec3(1.30, 0.66, 0.40)) * nearSun * (0.05 + 2.2 * relief * relief * relief) * 1.15;
  float rim = cov * (1.0 - cov) * 4.0;
  warm += u_sunCol * rim * pow(ts, 4.0) * (0.5 + 1.6 * pow(s, 6.0)) * (1.0 - 0.85 * hole);
  vec3 cloudC = cool + warm;
  cloudC = mix(cloudC, hc * 0.55 + cloudC * 0.45, exp(-h * 11.0));

  vec3 col = mix(clearC, cloudC, cov * 0.985);
  vec3 scudC = mix(vec3(0.10, 0.11, 0.14), u_hor * 1.5, pow(ts, 3.0)) + u_sunCol * pow(s, 24.0) * 2.0;
  col = mix(col, scudC, scud);

  float veil = (1.0 - cov * 0.92) * (1.0 - scud * 0.7);
  float disk = smoothstep(0.999905, 0.999955, mu);
  col += vec3(1.0, 0.80, 0.52) * disk * 110.0 * veil;

  if (d.y < 0.0) {
    float t = clamp(-d.y * 5.0, 0.0, 1.0);
    vec3 low = u_horAway * 0.42;
    low += u_hor * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);
    col = mix(hc + u_sunCol * pow(s, 48.0) * 1.5, low, smoothstep(0.0, 1.0, t));
  }
  if (u_tonemap > 0.5) {
    vec3 x = max(col * u_exposure, vec3(0.0));
    col = pow(aces(x), vec3(1.0 / 2.2));
  } else {
    col = clamp(col, 0.0, 1.0);
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Real excerpts from examples/saltline (kept as line arrays so backticks in
  // the TypeScript sources do not terminate a template literal)
  // ---------------------------------------------------------------------------
  var NOISE_TS = [
    "/** 256×256 RGBA noise texture (the original's `createNoiseTexture`). */",
    "export function createNoiseTexture(): BitmapSource {",
    "  const size = 256",
    "  const bytes = new Uint8Array(size * size * 4)",
    "  let state = 2654435769",
    "  const next = (): number => {",
    "    state ^= state << 13",
    "    state >>>= 0",
    "    state ^= state >>> 17",
    "    state ^= state << 5",
    "    state >>>= 0",
    "    return state / 4294967296",
    "  }",
    "  for (let i = 0; i < size * size; i++) {",
    "    bytes[i * 4] = next() * 256",
    "    bytes[i * 4 + 1] = next() * 256",
    "    bytes[i * 4 + 2] = next() * 256",
    "    bytes[i * 4 + 3] = 255",
    "  }",
    "  return { width: size, height: size, bytes }",
  ].join('\n');

  var SKY_VERTEX_SRC = [
    "/** GLSL vertex shader for the sky shell (rotation-only view transform). */",
    "export const SKY_VERTEX = glsl`#version 300 es",
    "in vec3 a_position;",
    "uniform mat4 u_projection;",
    "uniform mat4 u_view;",
    "out vec3 vDir;",
    "void main() {",
    "  vDir = a_position;",
    "  // Rotation-only view transform: the sky shell is always centred on the",
    "  // active camera (the original's mat3(viewMatrix) * position), so the",
    "  // planar reflection pass sees the same sky from its mirrored camera.",
    "  vec4 p = u_projection * vec4(mat3(u_view) * a_position, 1.0);",
    "  gl_Position = p.xyww;",
  ].join('\n');

  var SKY_GEOMETRY_SRC = [
    "/** A 2×2×2 box — the sky shell. */",
    "export const SKY_GEOMETRY: MeshGeometry = (() => {",
    "  // The material pass draws a flat vertex list (no index buffer), so each face",
    "  // is emitted as two triangles. Winding is inward: the camera sits inside the",
    "  // box, so the far-side faces are front-facing and `cull: 'back'` keeps them",
    "  // (the original uses three.js `BackSide`, which is the same thing).",
    "  const vertices: number[] = []",
    "  const faces: Array<Array<[number, number, number]>> = [",
    "    // +X",
    "    [[1, -1, -1], [1, -1, 1], [1, 1, 1], [1, 1, -1]],",
    "    // -X",
    "    [[-1, -1, 1], [-1, -1, -1], [-1, 1, -1], [-1, 1, 1]],",
    "    // +Y",
    "    [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]],",
    "    // -Y",
    "    [[-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, -1, -1]],",
    "    // +Z",
    "    [[-1, -1, 1], [-1, 1, 1], [1, 1, 1], [1, -1, 1]],",
    "    // -Z",
    "    [[1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, -1]],",
    "  ]",
    "  for (const [a, b, c, d] of faces) {",
    "    // Emit two triangles per face: (a, b, c) and (a, c, d).",
    "    for (const vertex of [a, b, c, a, c, d]) vertices.push(vertex[0], vertex[1], vertex[2])",
    "  }",
    "  return { vertices: new Float32Array(vertices) }",
  ].join('\n');

  var SKY_NOISE_SRC = [
    "",
    "const SKY_NOISE_GLSL = glsl`",
    "uniform sampler2D tNoise;",
    "float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return texture(tNoise, (i + f + 0.5) / 256.0).r; }",
    "float fbm5(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return s / 0.96875; }",
    "float fbm3(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++){ s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return s / 0.875; }",
  ].join('\n');

  var SKY_COLOR_SRC = [
    "",
    "const SKY_COLOR_GLSL = glsl`",
    "uniform vec3 uSunDir, uZen, uHor, uHorAway, uSunCol;",
    "float skyToSun(vec3 d){ return clamp(dot(normalize(d.xz + vec2(1e-5)), normalize(uSunDir.xz)) * 0.5 + 0.5, 0.0, 1.0); }",
    "vec3 horizonColor(vec3 d){",
    "  float ts = skyToSun(d);",
    "  vec3 c = mix(uHorAway, uHorAway * 1.25 + vec3(0.05, 0.03, 0.02), smoothstep(0.2, 0.75, ts));",
    "  c = mix(c, uHor * vec3(1.9, 1.55, 1.2), pow(ts, 6.0));",
    "  c = mix(c, vec3(1.0, 0.60, 0.24) * 3.4, pow(ts, 34.0));",
    "  return c;",
    "}",
  ].join('\n');

  var SKY_FRAGMENT_CLEAR_SRC = [
    "",
    "void main(){",
    "  vec3 d = normalize(vDir);",
    "  float h = max(d.y, 0.0);",
    "  float mu = dot(d, uSunDir);",
    "  float s = max(mu, 0.0);",
    "  float ts = skyToSun(d);",
    "",
    "  // ---- clear sky behind / below the deck ----",
    "  vec3 hc = horizonColor(d);",
    "  vec3 midC = mix(vec3(0.15, 0.24, 0.36), vec3(0.72, 0.50, 0.34), pow(ts, 3.0));",
    "  vec3 clearC = mix(hc, midC, smoothstep(0.0, 0.17, h));",
    "  clearC = mix(clearC, vec3(0.085, 0.145, 0.24), smoothstep(0.10, 0.5, h));",
    "  clearC += uSunCol * vec3(1.0, 0.86, 0.68) * (pow(s, 8.0) * 0.14 + pow(s, 64.0) * 0.55 + pow(s, 600.0) * 2.2 + pow(s, 6000.0) * 14.0);",
    "",
    "  // ---- cloud deck ----",
    "  vec2 cuv = d.xz / (h + 0.10) * vec2(0.62, 0.95);",
    "  vec2 wind = vec2(-0.012, 0.004) * uTime;",
    "  vec2 q = cuv + wind;",
    "  float warp = fbm3(q * 0.45 + 7.1);",
    "  vec2 qq = q + (warp - 0.5) * 1.3;",
    "  float dens = fbm5(qq);",
    "  float ridg = 1.0 - abs(2.0 * fbm3(qq * 3.1 + 5.0) - 1.0);",
    "  dens = dens * 0.86 + (ridg - 0.6) * 0.16 * smoothstep(0.03, 0.25, h);",
    "  float big = n2(q * 0.19 + 3.7);",
    "  float body = dens * 0.74 + big * 0.36;",
    "  float cov = smoothstep(0.31, 0.50, body);",
    "  float edge = mix(0.030, 0.285, pow(ts, 1.7));",
    "  float rag = (n2(q * 0.9 + 11.0) - 0.5) * 0.16 + (dens - 0.5) * 0.10;",
    "  float deck = smoothstep(edge - 0.035, edge + 0.11, h + rag * (0.35 + ts));",
    "  cov *= deck;",
    "  float hole = smoothstep(0.972, 0.9985, mu + (dens - 0.5) * 0.012);",
    "  cov *= 1.0 - 0.93 * hole;",
  ].join('\n');

  var SKY_FRAGMENT_LIGHT_SRC = [
    "",
    "  // lighting: density gradient toward the sun = self shadowing of the underside relief",
    "  vec2 sd = normalize(uSunDir.xz);",
    "  float densS = fbm5(qq + sd * 0.22);",
    "  float relief = clamp((dens - densS) * 4.5 + 0.5, 0.0, 1.0);",
    "  float thick = smoothstep(0.40, 0.72, body);",
    "  vec3 cool = mix(vec3(0.155, 0.195, 0.255), vec3(0.030, 0.042, 0.064), thick);",
    "  cool *= 0.55 + 0.9 * relief * relief;",
    "  cool += vec3(0.07, 0.10, 0.15) * pow(1.0 - thick, 3.0);",
    "  float nearSun = pow(ts, 5.0) * exp(-max(h - edge, 0.0) * 4.5) * 0.9 + pow(s, 7.0) * 0.9;",
    "  vec3 warm = (uHor * vec3(1.30, 0.66, 0.40)) * nearSun * (0.05 + 2.2 * relief * relief * relief) * 1.15;",
    "  float rim = cov * (1.0 - cov) * 4.0;",
    "  warm += uSunCol * rim * pow(ts, 4.0) * (0.5 + 1.6 * pow(s, 6.0)) * (1.0 - 0.85 * hole);",
    "  vec3 cloudC = cool + warm;",
    "  float fl = uFlash * pow(max(dot(d, uFlashDir), 0.0), 5.0);",
    "  cloudC += vec3(0.55, 0.68, 1.0) * fl * (0.4 + 2.2 * dens * dens);",
    "  cloudC = mix(cloudC, hc * 0.55 + cloudC * 0.45, exp(-h * 11.0));",
    "",
    "  vec3 col = mix(clearC, cloudC, cov * 0.985);",
    "  vec3 scudC = mix(vec3(0.10, 0.11, 0.14), uHor * 1.5, pow(ts, 3.0)) + uSunCol * pow(s, 24.0) * 2.0;",
    "  col = mix(col, scudC, scud);",
    "",
    "  float veil = (1.0 - cov * 0.92) * (1.0 - scud * 0.7);",
    "  float disk = smoothstep(0.999905, 0.999955, mu);",
    "  col += vec3(1.0, 0.80, 0.52) * disk * 110.0 * veil * (1.0 - uEnv);",
    "",
    "  if (d.y < 0.0) {",
    "    float t = clamp(-d.y * 5.0, 0.0, 1.0);",
    "    vec3 low = mix(uHorAway * 0.42, vec3(0.060, 0.064, 0.070), uEnv);",
    "    low += uHor * 0.55 * pow(ts, 6.0) * exp(d.y * 7.0);",
    "    col = mix(hc + uSunCol * pow(s, 48.0) * 1.5, low, smoothstep(0.0, 1.0, t));",
    "  }",
    "  col = mix(col, min(col, vec3(6.0)), uEnv);",
    "  if (uTonemap > 0.5) {",
    "    vec3 x = max(col * uExposure, vec3(0.0));",
    "    const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;",
    "    x = clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);",
    "    col = pow(x, vec3(1.0 / 2.2));",
    "  }",
    "  fragColor = vec4(max(col, vec3(0.0)), 1.0);",
  ].join('\n');

  var SKY_VALUES_SRC = [
    " */",
    "export function skyValues(time: number, exposure = 1, tonemap = 1): Record<string, number | readonly number[]> {",
    "  return {",
    "    uTime: time,",
    "    uEnv: 0,",
    "    uFlash: 0,",
    "    uExposure: exposure,",
    "    uTonemap: tonemap,",
    "    uFlashDir: [-0.5, 0.5, -0.7],",
    "    uSunDir: [SUN_LIGHT.dir.x, SUN_LIGHT.dir.y, SUN_LIGHT.dir.z],",
    "    uZen: [...SKY_COLORS.zenith],",
    "    uHor: [...SKY_COLORS.horizon],",
    "    uHorAway: [...SKY_COLORS.horizonAway],",
    "    uSunCol: [...SUN_LIGHT.color],",
    "  }",
  ].join('\n');

  var SKY_MOUNT_SRC = [
    "      <material",
    "        geometry={SKY_GEOMETRY}",
    "        vertex={SKY_VERTEX}",
    "        fragment={SKY_FRAGMENT}",
    "        wgsl={{ module: SKY_WGSL }}",
    "        attributes={[{ name: 'a_position', components: 3 }]}",
    "        uniforms={SKY_UNIFORMS}",
    "        samplers={SKY_SAMPLERS}",
    "        textures={[NOISE]}",
    "        textureOptions={[NOISE_TEXTURE_OPTIONS]}",
    "        values={() => skyValues(t.value, surfaceEnv.exposure, surfaceEnv.tonemap)}",
    "        depthWrite={false}",
    "        depthTest={true}",
    "        cull=\"back\"",
    "        reflectionHidden={false}",
    "        x={() => cameraConfig().x ?? 0}",
    "        y={() => cameraConfig().y ?? 0}",
    "        z={() => cameraConfig().z ?? 0}",
    "      />",
  ].join('\n');

  var PRELUDE_SRC = [
    '// SURFACE_PRELUDE (formatted from the single-line string literal)',
    'vec3 L(float r, float g, float b){ return pow(vec3(r, g, b), vec3(2.2)); }',
    'uvec3 pcg3(uvec3 v){ v = v * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }',
    'vec3 h3(vec2 c, vec2 per, float s){ c = mod(c, per); return vec3(pcg3(uvec3(uint(c.x + 0.5), uint(c.y + 0.5), uint(s + uSeed)))) * (1.0 / 4294967296.0); }',
    'float gn(vec2 p, vec2 per, float s){',
    '  vec2 i = floor(p), f = p - i; vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);',
    '  float a = dot(h3(i, per, s).xy * 2.0 - 1.0, f);',
    '  float b = dot(h3(i + vec2(1.0, 0.0), per, s).xy * 2.0 - 1.0, f - vec2(1.0, 0.0));',
    '  float c = dot(h3(i + vec2(0.0, 1.0), per, s).xy * 2.0 - 1.0, f - vec2(0.0, 1.0));',
    '  float d = dot(h3(i + vec2(1.0, 1.0), per, s).xy * 2.0 - 1.0, f - vec2(1.0, 1.0));',
    '  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);',
    '}',
    '// fractal noise, ~0..1 centred on 0.5 (std ~0.18)',
    'float fbm(vec2 uv, vec2 f, int oct, float s){',
    '  float a = 0.5, v = 0.0, t = 0.0;',
    '  for (int i = 0; i < oct; i++){ v += a * gn(uv * f, f, s + float(i) * 7.0); t += a; a *= 0.5; f *= 2.0; }',
    '  return sat(v / t * 1.8 + 0.5);',
    '}',
    'void emit(vec3 c, float a, float h, float ao, float r, float m){',
    '  o0 = vec4(sqrt(clamp(c, 0.0, 1.0)), sat(a));',
    '  o1 = vec4(sat(ao), clamp(r, 0.03, 1.0), sat(m), 1.0);',
    '  float hh = sat(h) * 255.0; float fl = floor(hh); o2 = vec4(fl / 255.0, hh - fl, 0.0, 1.0);',
    '}',
  ].join('\n');

  var CONCRETE_SRC = [
    'void surf(vec2 uv){',
    '  float big = fbm(uv, vec2(2.0), 5, 1.0), mid = fbm(uv, vec2(12.0), 5, 2.0), fine = fbm(uv, vec2(180.0), 3, 3.0);',
    '  float form = fbm(uv, vec2(2.0, 7.0), 5, 4.0);',
    '  vec4 po = vor(uv * 70.0, vec2(70.0), 5.0); float pore = step(po.z, 0.35) * smoothstep(0.16 * po.w + 0.03, 0.02, po.x);',
    '  vec4 po2 = vor(uv * 260.0, vec2(260.0), 6.0); float pore2 = step(po2.z, 0.5) * smoothstep(0.3 * po2.w, 0.05, po2.x);',
    '  vec2 wu = uv + (vec2(fbm(uv, vec2(6.0), 3, 7.0), fbm(uv, vec2(6.0), 3, 8.0)) - 0.5) * 0.12 + (vec2(fbm(uv, vec2(48.0), 3, 17.0), fbm(uv, vec2(48.0), 3, 18.0)) - 0.5) * 0.022;',
    '  vec4 cr = vor(wu * 3.0, vec2(3.0), 9.0);',
    '  float crack = smoothstep(0.0045, 0.0012, cr.y - cr.x) * smoothstep(0.45, 0.6, fbm(uv, vec2(3.0), 2, 10.0));',
    '  float chip = smoothstep(0.83, 0.87, fbm(uv, vec2(7.0), 4, 11.0) + (fine - 0.5) * 0.08 + (mid - 0.5) * 0.06);',
    '  vec4 ag = vor(uv * 140.0, vec2(140.0), 12.0); float stone = smoothstep(0.5, 0.3, ag.x) * step(ag.z, 0.6);',
    '  vec2 dj = min(uv, 1.0 - uv); float jd = min(dj.x, dj.y);',
    '  float joint = smoothstep(0.0022, 0.0012, jd), jstain = smoothstep(0.07, 0.0, jd + (mid - 0.5) * 0.04);',
    '  float h = 0.6 + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.12 + (form - 0.5) * 0.06;',
    '  h -= pore * 0.35 + pore2 * 0.08 + crack * 0.2; h = mix(h, 0.42 + stone * 0.12 + fine * 0.08, chip); h = mix(h, 0.05, joint);',
    '  vec3 col = L(0.53, 0.52, 0.49) * (0.72 + 0.4 * big + 0.22 * (mid - 0.5) + 0.08 * (form - 0.5));',
    '  col *= mix(vec3(1.04, 1.0, 0.94), vec3(0.95, 1.0, 1.05), fbm(uv, vec2(3.0), 3, 13.0));',
    '  float st = smoothstep(0.55, 0.8, fbm(uv, vec2(4.0), 5, 14.0)); col *= 1.0 - st * 0.3;',
    '  float ef = smoothstep(0.66, 0.85, fbm(uv, vec2(5.0), 4, 15.0)) * sat(fine * 1.6 - 0.2); col = mix(col, L(0.68, 0.67, 0.64), ef * 0.22);',
    '  col *= 1.0 - pore * 0.5 - pore2 * 0.2 - crack * 0.6;',
    '  vec3 agc = mix(L(0.38, 0.37, 0.35), L(0.54, 0.52, 0.47), ag.w); agc = mix(agc, L(0.46, 0.41, 0.34), step(0.45, ag.z));',
    '  col = mix(col, mix(L(0.4, 0.39, 0.37) * (0.8 + 0.4 * fine), agc, stone * 0.8), chip);',
    '  col *= 1.0 - jstain * 0.25; col = mix(col, L(0.1, 0.1, 0.1), joint);',
    '  float r = 0.82 + (mid - 0.5) * 0.2 - (form - 0.5) * 0.15; r = mix(r, 0.95, chip); r = mix(r, 0.62, st * 0.3);',
    '  float ao = 1.0 - pore * 0.5 - crack * 0.5 - joint * 0.6 - chip * 0.15;',
    '  float pa = smoothstep(0.40, 0.47, fbm(uv, vec2(9.0), 5, 16.0) + (mid - 0.5) * 0.2) * (1.0 - chip) * (1.0 - crack) * (1.0 - pore);',
    '  emit(col, pa, h, ao, r, 0.0);',
    '}',
  ].join('\n');

  var BAKE_TARGETS_SRC = [
    "/** Create the three RGBA8 colour attachments the bake renders into (albedo, ORM, height). */",
    "function createTargets(ctx: WebGL2RenderingContext, size: number): Targets {",
    "  const framebuffer = ctx.createFramebuffer()!",
    "  ctx.bindFramebuffer(ctx.FRAMEBUFFER, framebuffer)",
    "  const textures: WebGLTexture[] = []",
    "  for (let i = 0; i < 3; i++) {",
    "    const texture = ctx.createTexture()!",
    "    ctx.bindTexture(ctx.TEXTURE_2D, texture)",
    "    ctx.texImage2D(ctx.TEXTURE_2D, 0, ctx.RGBA8, size, size, 0, ctx.RGBA, ctx.UNSIGNED_BYTE, null)",
    "    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_S, ctx.REPEAT)",
    "    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_WRAP_T, ctx.REPEAT)",
    "    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MIN_FILTER, ctx.NEAREST)",
    "    ctx.texParameteri(ctx.TEXTURE_2D, ctx.TEXTURE_MAG_FILTER, ctx.NEAREST)",
    "    ctx.framebufferTexture2D(ctx.FRAMEBUFFER, ctx.COLOR_ATTACHMENT0 + i, ctx.TEXTURE_2D, texture, 0)",
    "    textures.push(texture)",
    "  }",
    "  ctx.drawBuffers([ctx.COLOR_ATTACHMENT0, ctx.COLOR_ATTACHMENT1, ctx.COLOR_ATTACHMENT2])",
    "  const status = ctx.checkFramebufferStatus(ctx.FRAMEBUFFER)",
    "  if (status !== ctx.FRAMEBUFFER_COMPLETE) {",
    "    throw new Error(`[materials] bake framebuffer incomplete: ${status}`)",
    "  }",
    "  return { framebuffer, textures }",
  ].join('\n');

  var NORMAL_FROM_HEIGHT_SRC = [
    "/** Derive a tangent-space normal map from the height attachment (the `i3` shader). */",
    "function normalFromHeight(",
    "  height: Uint8Array,",
    "  size: number,",
    "  scaleX: number,",
    "  scaleY: number",
    "): Uint8Array {",
    "  const out = new Uint8Array(size * size * 4)",
    "  const sample = (x: number, y: number): number => {",
    "    const wx = ((x % size) + size) % size",
    "    const wy = ((y % size) + size) % size",
    "    const o = (wy * size + wx) * 4",
    "    return height[o] / 255 + height[o + 1] / (255 * 255)",
    "  }",
    "  for (let y = 0; y < size; y++) {",
    "    for (let x = 0; x < size; x++) {",
    "      const left = sample(x - 1, y)",
    "      const right = sample(x + 1, y)",
    "      const down = sample(x, y - 1)",
    "      const up = sample(x, y + 1)",
    "      const leftDown = sample(x - 1, y - 1)",
    "      const rightDown = sample(x + 1, y - 1)",
    "      const leftUp = sample(x - 1, y + 1)",
    "      const rightUp = sample(x + 1, y + 1)",
    "      // Sobel-like gradient: central difference plus diagonal corners.",
    "      const gradientX = (right - left) * 0.5 + (rightUp + rightDown - leftUp - leftDown) * 0.25",
    "      const gradientY = (up - down) * 0.5 + (rightUp + leftUp - rightDown - leftDown) * 0.25",
    "      let nx = -gradientX * scaleX",
    "      let ny = -gradientY * scaleY",
    "      let nz = 1",
    "      const len = Math.hypot(nx, ny, nz) || 1",
    "      nx /= len",
    "      ny /= len",
    "      nz /= len",
    "      const offset = (y * size + x) * 4",
    "      out[offset] = Math.round((nx * 0.5 + 0.5) * 255)",
    "      out[offset + 1] = Math.round((ny * 0.5 + 0.5) * 255)",
    "      out[offset + 2] = Math.round((nz * 0.5 + 0.5) * 255)",
    "      out[offset + 3] = 255",
    "    }",
    "  }",
    "  return out",
  ].join('\n');

  var BAKE_SET_SRC = [
    "/** Bake (or return the cached) texture set for a surface set name. */",
    "export function bakeSurfaceSet(name: string): SurfaceSet {",
    "  const cached = cache.get(name)",
    "  if (cached) return cached",
    "",
    "  const def = SET_DEFS[name]",
    "  if (!def) throw new Error(`[materials] unknown surface set \"${name}\"`)",
    "  const surfaceFn = SURFACE_FNS[def.shader]",
    "  if (!surfaceFn) throw new Error(`[materials] unknown surface shader \"${def.shader}\"`)",
    "",
    "  let size = Math.max(32, Math.round(baseResolution * def.size))",
    "  if (def.hero && requestedResolution >= 2048) size = 2048",
    "  const ctx = context()",
    "  const program = link(",
    "    ctx,",
    "    glsl`#version 300 es\\n${SURFACE_VERTEX}`,",
    "    glsl`#version 300 es\\n${SURFACE_PRELUDE}\\n${surfaceFn}\\n${SURFACE_EPILOGUE}`",
    "  )",
    "",
    "  const targets = createTargets(ctx, size)",
    "  ctx.viewport(0, 0, size, size)",
    "  ctx.useProgram(program)",
    "",
    "  const params = def.params ?? []",
    "  const uniformParams = ctx.getUniformLocation(program, 'uP')",
    "  const uniformSeed = ctx.getUniformLocation(program, 'uSeed')",
    "  const uniformTexel = ctx.getUniformLocation(program, 'uTexel')",
    "  if (uniformParams) ctx.uniform4f(uniformParams, params[0] ?? 0, params[1] ?? 0, params[2] ?? 0, params[3] ?? 0)",
    "  if (uniformSeed) ctx.uniform1f(uniformSeed, def.seed ?? 0)",
    "  if (uniformTexel) ctx.uniform1f(uniformTexel, 1 / size)",
    "",
    "  const position = ctx.getAttribLocation(program, 'position')",
    "  ctx.bindBuffer(ctx.ARRAY_BUFFER, quad)",
    "  ctx.enableVertexAttribArray(position)",
    "  ctx.vertexAttribPointer(position, 3, ctx.FLOAT, false, 0, 0)",
    "  ctx.drawArrays(ctx.TRIANGLE_STRIP, 0, 4)",
    "",
    "  const albedo = readAttachment(ctx, 0, size)",
    "  const orm = readAttachment(ctx, 1, size)",
    "  const height = readAttachment(ctx, 2, size)",
    "",
    "  ctx.deleteProgram(program)",
    "  ctx.deleteFramebuffer(targets.framebuffer)",
    "  for (const texture of targets.textures) ctx.deleteTexture(texture)",
    "",
    "  const [tileX, tileY] = tileOf(def)",
    "  const scaleX = (def.bump * 0.001 * size) / tileX",
    "  const scaleY = (def.bump * 0.001 * size) / tileY",
    "  const normal = normalFromHeight(height, size, scaleX, scaleY)",
    "",
    "  const set: SurfaceSet = {",
    "    key: name,",
    "    albedo: { width: size, height: size, bytes: albedo },",
    "    orm: { width: size, height: size, bytes: orm },",
    "    normal: { width: size, height: size, bytes: normal },",
    "    tile: [tileX, tileY],",
    "    size,",
    "  }",
    "  cache.set(name, set)",
    "  return set",
  ].join('\n');

  var TRIPLANAR_SRC = [
    "  vec3 mapN;",
    "  if (u_triplanar > 0.5) {",
    "    // Object-space triplanar blend weights from the object normal (sharpened",
    "    // to 6th power so each axis dominates near face centres).",
    "    vec3 on = normalize(vObjNormal);",
    "    vec3 w3 = pow(abs(on), vec3(6.0));",
    "    slTw = w3 / (w3.x + w3.y + w3.z);",
    "    vec3 q = vObjPos / u_tile.x;",
    "    slUx = q.zy; slUy = q.xz; slUz = q.xy;",
    "    tex = texture(tAlbedo, slUx) * slTw.x + texture(tAlbedo, slUy) * slTw.y + texture(tAlbedo, slUz) * slTw.z;",
    "    orm = texture(tOrm, slUx) * slTw.x + texture(tOrm, slUy) * slTw.y + texture(tOrm, slUz) * slTw.z;",
    "    nTx = texture(tNormal, slUx).xyz * 2.0 - 1.0;",
    "    nTy = texture(tNormal, slUy).xyz * 2.0 - 1.0;",
    "    nTz = texture(tNormal, slUz).xyz * 2.0 - 1.0;",
    "    mapN = vec3(0.0, 0.0, 1.0);",
    "    uv = slUx;",
    "  } else {",
    "    uv = vUv / u_tile;",
    "    tex = texture(tAlbedo, uv);",
    "    orm = texture(tOrm, uv);",
    "    mapN = texture(tNormal, uv).xyz * 2.0 - 1.0;",
    "  }",
    "  // The bake writes sqrt(albedo) to keep 8 bits usable in the darks.",
    "  vec3 texColor = pow(max(tex.rgb, vec3(0.0)), vec3(2.0));",
  ].join('\n');

  var WETNESS_SRC = [
    "",
    "    float expo = smoothstep(-0.4, -0.05, Nw.y);",
    "    float streak = 0.0;",
    "    if (u_triplanar < 0.5) {",
    "      float sc = vWorldPos.x + vWorldPos.z;",
    "      streak = slN3(vec3(sc * 9.0, vWorldPos.y * 0.55, sc * 0.7 + 3.0)) *",
    "               slN3(vec3(sc * 29.0, vWorldPos.y * 1.1, 7.0));",
    "      streak = smoothstep(0.12, 0.42, streak) * smoothstep(0.3, 0.7, slN3(vec3(sc * 1.1, vWorldPos.y * 0.25, 1.7)));",
    "    }",
    "    float w = u_wet * expo;",
    "    wetK = w * mix(u_wetP.z * (0.55 + 0.9 * streak), 0.75 + 0.5 * m1, up);",
    "    if (u_triplanar < 0.5) {",
    "      float low = smoothstep(0.5, 0.0, vWorldPos.y) * (1.0 - up) * expo;",
    "      wetK += w * low * 0.6;",
    "      float lg = 1.0 - low * min(u_macro.w, 0.5) * 0.45;",
    "      texColor *= lg;",
    "      if (u_tintMode > 0.5 && u_tintMode < 1.5) texAlpha *= lg;",
    "    }",
  ].join('\n');

  var NORMAL_MAP_SRC = [
    "  } else {",
    "    // Normal mapping in tangent space: derive the tangent frame from screen-space",
    "    // derivatives of the world position and the UV, so the shader needs no",
    "    // tangent attribute (the original relies on three's tangent basis for the",
    "    // same reason).",
    "    vec3 dp1 = dFdx(vWorldPos);",
    "    vec3 dp2 = dFdy(vWorldPos);",
    "    vec2 du1 = dFdx(uv);",
    "    vec2 du2 = dFdy(uv);",
    "    vec3 T = normalize(dp1 * du2.y - dp2 * du1.y + vec3(1e-6));",
    "    vec3 B = normalize(cross(N, T));",
    "    T = cross(B, N);",
    "    mapN.xy *= u_normalScale * (1.0 - 0.45 * wetK * up);",
  ].join('\n');

  var PBR_SRC = [
    "",
    "  vec3 V = normalize(u_cameraPos - vWorldPos);",
    "  vec3 L = normalize(u_lightDir);",
    "  float ndl = max(dot(N, L), 0.0);",
    "  float ndv = max(dot(N, V), 1e-4);",
    "  vec3 H = normalize(L + V);",
    "  float ndh = max(dot(N, H), 0.0);",
    "",
    "  vec3 F0 = mix(vec3(0.04), albedo, metalness);",
    "  vec3 diffuseColor = albedo * (1.0 - metalness);",
    "  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);",
    "  float alpha = roughness * roughness;",
    "  float D = D_GGX(alpha, ndh);",
    "  float Vis = V_GGX(ndl, ndv, alpha);",
    "  vec3 spec = F * (Vis * D);",
    "  float shadow = sceneShadowN(vWorldPos, N);",
  ].join('\n');

  var MATERIAL_DEF_SRC = [
    "export interface MaterialDef {",
    "  set: string",
    "  /** 0 = textured, 1 = tinted by colour, 2 = tinted + weathered, 3 = alpha cut */",
    "  tint: number",
    "  color: number",
    "  rough: number",
    "  metal: number",
    "  /** wetness: [amount, roughness scale, sheen, puddle] */",
    "  wet: number[]",
    "  /** macro variation: [amount, scale, frequency, vertical stretch] */",
    "  macro: number[]",
    "  nrm: number",
    "  transparent?: boolean",
    "  alphaCut?: boolean",
    "  side?: number",
    "}",
  ].join('\n');

  var CONCRETE_MAT_SRC = [
    '"concrete": {',
    '  "set": "concrete",',
    '  "tint": 0,',
    '  "color": 16777215,',
    '  "rough": 1,',
    '  "metal": 1,',
    '  "wet": [0.42, 0.38, 0.5, 0],',
    '  "macro": [0.22, 0.12, 0.35, 0.35],',
    '  "nrm": 1',
    '},',
  ].join('\n');

  var GET_MATERIAL_SRC = [
    "export function getMaterial(name: string): MaterialSpec {",
    "  const cached = materialCache.get(name)",
    "  if (cached) return cached",
    "  let def = MATERIALS[name]",
    "  if (!def) {",
    "    console.warn(`[materials] unknown material \"${name}\" — using fallback`)",
    "    def = FALLBACK_MATERIAL",
    "  }",
    "  const set = bakeSurfaceSet(def.set)",
    "  const tint = hexToLinear(def.color)",
    "  const spec: MaterialSpec = {",
    "    name,",
    "    def,",
    "    set,",
    "    tint,",
    "    tintMode: def.tint,",
    "    roughness: def.rough,",
    "    metalness: def.metal,",
    "    normalScale: def.nrm,",
    "    wetP: [def.wet[0] ?? 0, def.wet[1] ?? 0, def.wet[2] ?? 0, def.wet[3] ?? 0],",
    "    macro: [def.macro[0] ?? 0, def.macro[1] ?? 0, def.macro[2] ?? 0, def.macro[3] ?? 0],",
    "    tile: set.tile,",
    "    fx: !def.transparent && !def.alphaCut ? 1 : 0,",
    "    alphaCut: def.alphaCut ? 1 : 0,",
    "    transparent: !!def.transparent,",
    "    doubleSide: def.side === 2,",
    "    emissive: [0, 0, 0],",
    "  }",
    "  materialCache.set(name, spec)",
    "  return spec",
    "}",
  ].join('\n');

  var SURFACE_COMPONENT_SRC = [
    "export const Surface = com((props: SurfaceProps): Mountable<GfxNode> => {",
    "  const materialProp = unref(props.material)",
    "  const spec = typeof materialProp === 'string' ? getMaterial(materialProp) : materialProp",
    "  const geometry = triangulateCached(unref(props.geometry))",
    "  const components = unref(props.vertexColors) === false ? 0 : colorComponents(geometry)",
    "  const variant = components ? surfaceColorVariant(components) : null",
    "  const vertex = variant ? variant.vertex : SURFACE_VERTEX",
    "  const fragment = variant ? variant.fragment : SURFACE_FRAGMENT",
    "  const wgsl = variant ? variant.wgsl : SURFACE_WGSL",
    "  const attributes = variant ? variant.attributes : SURFACE_ATTRIBUTES",
    "  const triplanar = unref(props.triplanar) ?? false",
    "  const values = () => surfaceValues(spec, triplanar)",
    "  const textures = surfaceTextures(spec)",
    "  const cull = spec.doubleSide ? 'none' : 'back'",
    "  const x = props.x ?? 0",
    "  const y = props.y ?? 0",
    "  const z = props.z ?? 0",
    "  const rotationX = props.rotationX ?? 0",
    "  const rotationY = props.rotationY ?? 0",
    "  const rotationZ = props.rotationZ ?? 0",
    "  const scale = props.scale ?? 1",
    "  const castShadow = unref(props.castShadow) ?? true",
    "",
    "  return (",
    "    <material",
    "      geometry={geometry}",
    "      vertex={vertex}",
    "      fragment={fragment}",
    "      wgsl={{ module: wgsl }}",
    "      attributes={attributes}",
    "      uniforms={SURFACE_UNIFORMS}",
    "      samplers={SURFACE_SAMPLERS}",
    "      textures={textures}",
    "      textureOptions={SURFACE_TEXTURE_OPTIONS}",
    "      values={values}",
    "      x={x}",
    "      y={y}",
    "      z={z}",
    "      rotationX={rotationX}",
    "      rotationY={rotationY}",
    "      rotationZ={rotationZ}",
    "      scale={scale}",
    "      cull={cull}",
    "      castShadow={castShadow}",
    "      transparent={spec.transparent}",
    "      depthWrite={!spec.transparent}",
    "    />",
    "  )",
    "})",
  ].join('\n');

  var DECAL_PLANE_SRC = [
    "",
    "function decalPlane(width: number, height: number): MeshGeometry {",
    "  const key = `${width}|${height}`",
    "  let geometry = planeCache.get(key)",
    "  if (!geometry) {",
    "    const hw = width / 2",
    "    const hh = height / 2",
    "    geometry = {",
    "      vertices: new Float32Array([",
    "        -hw, -hh, 0, hw, -hh, 0, hw, hh, 0,",
    "        -hw, -hh, 0, hw, hh, 0, -hw, hh, 0,",
    "      ]),",
    "      normals: new Float32Array([",
    "        0, 0, 1, 0, 0, 1, 0, 0, 1,",
    "        0, 0, 1, 0, 0, 1, 0, 0, 1,",
    "      ]),",
    "      // RawPixelSource rows are uploaded top-to-bottom, so v=0 samples the top",
    "      // row of the canvas: map v=0 to the quad's top edge (y = +hh) so the",
    "      // decal reads upright.",
    "      uv: new Float32Array([0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0]),",
    "    }",
    "    planeCache.set(key, geometry)",
    "  }",
    "  return geometry",
  ].join('\n');

  var DECAL_COMPONENT_SRC = [
    "/** `<Decal>` — draws one decal texture on a transparent, depth-tested quad. */",
    "export const Decal = com((props: DecalProps): Mountable<GfxNode> => {",
    "  const geometry = decalPlane(props.width, props.height)",
    "  const textures = () => [decalBitmap(props.decal)]",
    "  const values = () => decalValues(props.decal)",
    "  const x = props.x ?? 0",
    "  const y = props.y ?? 0",
    "  const z = props.z ?? 0",
    "  const rotationX = props.rotationX ?? 0",
    "  const rotationY = props.rotationY ?? 0",
    "  const rotationZ = props.rotationZ ?? 0",
    "",
    "  return (",
    "    <material",
    "      geometry={geometry}",
    "      vertex={DECAL_VERTEX}",
    "      fragment={DECAL_FRAGMENT}",
    "      wgsl={{ module: DECAL_WGSL }}",
    "      attributes={DECAL_ATTRIBUTES}",
    "      uniforms={DECAL_UNIFORMS}",
    "      samplers={DECAL_SAMPLERS}",
    "      textures={textures}",
    "      textureOptions={DECAL_TEXTURE_OPTIONS}",
    "      values={values}",
    "      blend=\"normal\"",
    "      transparent={true}",
    "      depthWrite={false}",
    "      depthTest={true}",
    "      cull=\"none\"",
    "      x={x}",
    "      y={y}",
    "      z={z}",
    "      rotationX={rotationX}",
    "      rotationY={rotationY}",
    "      rotationZ={rotationZ}",
    "    />",
    "  )",
  ].join('\n');

  var DECAL_FRAGMENT_SRC = [
    "",
    "void main() {",
    "  vec4 tex = texture(tDecal, vUv);",
    "  if (tex.a < 0.004) discard;",
    "",
    "  vec3 albedo = tex.rgb;",
    "  vec3 N = normalize(vNormal);",
    "  if (!gl_FrontFacing) N = -N;",
    "  float roughness = clamp(u_roughness, 0.045, 1.0);",
    "  float metalness = clamp(u_metalness, 0.0, 1.0);",
    "",
    "  vec3 V = normalize(u_cameraPos - vWorldPos);",
    "  vec3 L = normalize(u_lightDir);",
    "  float ndl = max(dot(N, L), 0.0);",
    "  float ndv = max(dot(N, V), 1e-4);",
    "  vec3 H = normalize(L + V);",
    "  float ndh = max(dot(N, H), 0.0);",
    "",
    "  vec3 F0 = mix(vec3(0.04), albedo, metalness);",
    "  vec3 diffuseColor = albedo * (1.0 - metalness);",
    "  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);",
    "  float alpha = roughness * roughness;",
    "  float D = D_GGX(alpha, ndh);",
    "  float Vis = V_GGX(ndl, ndv, alpha);",
    "  vec3 spec = F * (Vis * D);",
    "  float shadow = sceneShadow(vWorldPos);",
    "  vec3 sun = (diffuseColor / PI + spec) * u_sunColor * u_sunIntensity * ndl * shadow;",
    "",
    "  vec3 envDiffRad = envIrradiance(N);",
    "  vec3 R = reflect(-V, N);",
    "  R = normalize(mix(R, N, roughness * roughness));",
    "  vec3 envSpecRad = envSpecRadiance(R, roughness);",
    "  vec2 fab = dfgApprox(roughness, ndv);",
    "  vec3 FssEss = F0 * fab.x + fab.y;",
    "  float Ess = fab.x + fab.y;",
    "  float Ems = 1.0 - Ess;",
    "  vec3 Favg = F0 + (1.0 - F0) * 0.047619;",
    "  vec3 Fms = FssEss * Favg / (1.0 - Ems * Favg);",
    "  vec3 singleScatter = FssEss;",
    "  vec3 multiScatter = Fms * Ems;",
    "  vec3 totalScattering = singleScatter + multiScatter;",
    "  vec3 envDiffuse = diffuseColor * (1.0 - max(max(totalScattering.r, totalScattering.g), totalScattering.b)) * envDiffRad * u_envIntensity;",
    "  vec3 envSpec = (envSpecRad * singleScatter + multiScatter * envDiffRad) * u_envIntensity;",
    "",
    "  vec3 color = sun + envDiffuse + envSpec;",
    "  if (u_tonemap > 0.5) {",
    "    color = aces(color * u_exposure);",
    "    color = pow(color, vec3(1.0 / 2.2));",
    "  }",
    "  fragColor = vec4(max(color, vec3(0.0)), tex.a * u_opacity);",
  ].join('\n');

  var DISTRESS_SRC = [
    "function distress(",
    "  ctx: CanvasRenderingContext2D,",
    "  width: number,",
    "  height: number,",
    "  amount: number,",
    "  rng: () => number",
    "): void {",
    "  if (amount <= 0) return",
    "  ctx.save()",
    "  ctx.globalCompositeOperation = 'destination-out'",
    "  const blobs = Math.floor((amount * width * height) / 700)",
    "  for (let i = 0; i < blobs; i++) {",
    "    const r = Math.pow(rng(), 3) * height * 0.09 + 0.6",
    "    ctx.globalAlpha = 0.45 + rng() * 0.55",
    "    blobPath(ctx, rng() * width, rng() * height, r, rng, 0.5, 7)",
    "    ctx.fill()",
    "  }",
    "  ctx.lineCap = 'round'",
    "  for (let i = 0; i < amount * 16; i++) {",
    "    const x = rng() * width",
    "    const y = rng() * height",
    "    const angle = (rng() - 0.5) * 0.7",
    "    const len = (0.1 + rng() * 0.5) * width",
    "    ctx.globalAlpha = 0.5 + rng() * 0.5",
    "    ctx.lineWidth = 0.5 + rng() * rng() * 3",
    "    ctx.beginPath()",
    "    ctx.moveTo(x, y)",
    "    ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len)",
    "    ctx.stroke()",
    "  }",
    "  ctx.globalAlpha = 0.8",
    "  for (let i = 0; i < (amount * width * height) / 60; i++) {",
    "    ctx.fillRect(rng() * width, rng() * height, 1 + rng(), 1 + rng())",
    "  }",
    "  for (let i = 0; i < amount * 6; i++) {",
    "    const x = rng() * width",
    "    const y = rng() * height",
    "    const r = (0.1 + rng() * 0.25) * height",
    "    const grad = ctx.createRadialGradient(x, y, 0, x, y, r)",
    "    grad.addColorStop(0, 'rgba(0,0,0,' + (0.25 + rng() * 0.4) + ')')",
    "    grad.addColorStop(1, 'rgba(0,0,0,0)')",
    "    ctx.globalAlpha = 1",
    "    ctx.fillStyle = grad",
    "    ctx.fillRect(x - r, y - r, r * 2, r * 2)",
    "  }",
    "  ctx.restore()",
    "}",
  ].join('\n');

  T.registerChapter({
    id: 'saltline-sky-materials',
    num: '18',
    group: 'Saltline 实战',
    title: '程序化天空与材质系统',
    subtitle: 'Saltline 没有外部美术资源：天空、混凝土、金属、锈迹和警示牌全部由代码生成。本章先讲行业标准与数学，再拆 Saltline 的实现。',

    render: function () {
      return `
<style>
#ch-saltline-sky-materials .formula { white-space: normal; }
#ch-saltline-sky-materials .formula .line { display: block; margin: 2px 0; }
#ch-saltline-sky-materials .formula sub, #ch-saltline-sky-materials .formula sup { font-size: 0.75em; }
@media (max-width: 640px) {
  #ch-saltline-sky-materials .diagram svg { width: 100%; height: auto; }
  #ch-saltline-sky-materials .formula { font-size: 11px; }
}
</style>

<div class="prose">
<p>Saltline 是用 Rasen（<code>@rasenjs/gfx</code> + <code>@rasenjs/reactive-signals</code> + <code>@rasenjs/dom</code>）移植的程序化 FPS（First-Person Shooter，第一人称射击游戏）。它没有外部美术资源：天空、混凝土、金属、锈迹、警示牌全部由代码生成。本章拆解其中两块最“图形学”的部分：<strong>程序化天空</strong>和<strong>材质系统</strong>。天空、表面和贴花着色器都同时提供 GLSL ES 3.00 与 WGSL 孪生实现，后端由 <code>tools/renderer-mode.ts</code>（<code>?renderer=</code>）在 WebGL2 / WebGPU 之间选择。</p>
<p>阅读顺序仍然是<strong>标准优先</strong>：先讲行业里通用的做法和数学（天空盒/方向重建、fBm 噪声、PBR 金属度-粗糙度、纹理烘焙、贴花投影），再看 Saltline 的具体实现选择。Saltline 只是这些标准的一种实现，不是规则本身。</p>
<div class="callout tip"><div class="callout-title">先认识几个词</div>
<p><strong>PBR</strong>（Physically Based Rendering，基于物理的渲染）：用真实世界的物理规律（能量守恒、微表面反射）来算颜色，而不是凭感觉调参数。<strong>烘焙（bake）</strong>：提前把程序化纹理算好存成图片，运行时直接采样——像提前把菜做好冷藏，吃的时候加热即可。<strong>贴花（decal）</strong>：把一张带透明度的图“贴”到已有表面上，比如墙上的警示牌或弹孔。</p>
<p><strong>WebGL / WebGPU</strong>：浏览器里的两种 3D 图形 API；WebGL 用 <strong>GLSL ES</strong>（OpenGL ES 着色语言）写着色器，WebGPU 用 <strong>WGSL</strong>（WebGPU Shading Language）。本章的着色器标签页会同时给出三种写法：WebGPU · WGSL、WebGL2 · GLSL ES 3.00、WebGL1 · GLSL ES 1.00。</p></div>
</div>

<div class="prose">
<h3>一、程序化天空：从屏幕像素到世界方向</h3>
<h4>1.1 行业标准：天空盒与方向重建</h4>
<p><strong>通用做法：</strong>实时渲染里的天空通常是一个包围相机的<strong>天空盒（skybox）</strong>或<strong>天空穹顶（skydome）</strong>：几何体只负责覆盖屏幕，<strong>片元着色器（fragment shader，逐像素计算颜色的程序）</strong>根据每个像素的<strong>视线方向</strong>计算颜色。天空盒永远跟着相机走，所以顶点着色器只取<strong>视图矩阵（view matrix，把世界坐标变换到相机空间的矩阵）</strong>的<strong>旋转部分</strong>（去掉平移），并且把深度写到<strong>远平面（far plane，裁剪空间最远的深度）</strong>，保证天空不会遮挡场景。</p>
<p>方向重建有两种常见方式：</p>
<ul>
<li><strong>几何法：</strong>画一个立方体/球体，把顶点位置当作方向传给片元着色器（Saltline 用这种）。</li>
<li><strong>全屏法：</strong>画一个全屏三角形，用屏幕 UV 和相机内参反推视线方向（本章的实时演示用这种）。</li>
</ul>
<p>全屏法的数学：先把像素坐标映射到 <strong>NDC</strong>（Normalized Device Coordinates，归一化设备坐标，x/y 范围 −1..1），再乘上纵横比和视场角，得到观察空间方向，最后用相机的 yaw/pitch 旋转到世界空间：</p>
<div class="formula">
<span class="line">x<sub>ndc</sub> = 2·u/W − 1，&nbsp; y<sub>ndc</sub> = 1 − 2·v/H</span>
<span class="line">d<sub>view</sub> = normalize( x<sub>ndc</sub>·aspect·tan(fov/2)， y<sub>ndc</sub>·tan(fov/2)， −1 )</span>
<span class="line">d<sub>world</sub> = R<sub>yaw</sub> · R<sub>pitch</sub> · d<sub>view</sub></span>
</div>
<p>Saltline 的天空盒是一个 <strong>2×2×2 的立方体</strong>，中心在相机位置。顶点着色器把 <code>a_position</code> 直接当作方向 <code>vDir</code>，并用 <code>mat3(u_view)</code> 去掉平移；<code>gl_Position = p.xyww</code> 把<strong>裁剪空间（clip space，顶点变换后、透视除法前的坐标空间）</strong>的 z 设成 w，透视除法后 z/w = 1，正好落在远平面。WGSL 孪生模块（<code>SKY_WGSL</code>，由 <code>sceneWgsl</code> 生成 uniform 布局）用 <code>mat3x3&lt;f32&gt;(u.u_view[0].xyz, ...)</code> 取旋转部分，并写 <code>out.position = vec4&lt;f32&gt;(p.xy, p.w, p.w)</code>，与 <code>p.xyww</code> 等价。</p>
<p><strong>看懂这段代码：</strong>输入是 2×2×2 盒子的 36 个顶点位置（6 个面 × 2 个三角形 × 3 个顶点）；步骤是①把顶点位置直接当方向传给片元，②只乘视图矩阵的旋转部分（<code>mat3(u_view)</code>）让盒子永远以相机为中心，③把 z 设成 w 推到远平面；输出是覆盖整个屏幕的天空方向 <code>vDir</code>。</p>
</div>
${T.code(SKY_VERTEX_SRC, { file: 'examples/saltline/src/sky.ts', lines: '73-85', title: 'SKY_VERTEX' })}
${T.code(SKY_GEOMETRY_SRC, { file: 'examples/saltline/src/sky.ts', lines: '45-70', title: 'SKY_GEOMETRY' })}
<div class="callout"><div class="callout-title">为什么是 cull: 'back'</div>
<p>相机在盒子<strong>内部</strong>，所以盒子朝向相机的面是“背面”。Saltline 把三角形绕序设成<strong>向内</strong>，再配合 <code>cull="back"</code>（背面剔除：不画背对相机的三角形），这样从内部看过去，远侧的面是正面、会被保留；这和 three.js 的 <code>BackSide</code> 是同一件事。</p></div>

<div class="diagram">${skyDiagram()}
<div class="diagram-caption">左：2×2×2 天空盒与旋转视图；右：视线方向、云层平面投影与地平线渐变</div></div>

<div class="demo">
<div class="demo-head"><span class="demo-tag">交互</span><h3>视线方向重建与地平线渐变：每个像素怎么算出天空颜色</h3><span class="demo-hint">Canvas2D · 逐像素方向重建</span></div>
<div class="demo-body">
<div class="stage"><canvas id="ch18-ray-canvas" class="tall"></canvas>
<div class="stage-caption"><span>左：屏幕像素 → 视线方向 → 天空颜色；右：地平线颜色随方位变化</span><span id="ch18-ray-status">拖动或自动旋转</span></div></div>
<div class="controls" id="ch18-ray-controls"></div>
</div>
<div class="readout" id="ch18-ray-readout"></div>
</div>

<div class="prose">
<p>这个演示把 1.1 的公式直接画出来：每个像素先由屏幕坐标算出 NDC，再乘纵横比和 <code>tan(fov/2)</code> 得到观察方向，最后用 yaw/pitch 旋转到世界空间。右侧的色带是 <code>horizonColor(d)</code> 在 360° 方位上的结果，白色刻度是当前视线朝向。拖动 <code>yaw</code> 或打开自动旋转，观察 <code>ts</code>（朝向太阳的程度）如何从 0 变到 1，地平线如何从冷色过渡到暖色；拖动太阳高度角，看太阳光晕和地平线暖色一起移动。</p>
</div>

<div class="prose">
<h4>1.2 噪声与 fBm：用随机数堆出云</h4>
<p><strong>通用做法：</strong>程序化纹理的基础是<strong>值噪声（value noise）</strong>或<strong>梯度噪声（Perlin/simplex，另一种更平滑的噪声）</strong>：把平面划分成整数格点，每个格点用<strong>哈希函数（hash，把坐标变成伪随机数的函数）</strong>得到一个伪随机值，格点内部用平滑插值（如 <code>f²(3−2f)</code>）混合。单层噪声太“规则”，所以用 <strong>fBm（fractal Brownian motion，分形布朗运动）</strong>把多层不同频率、不同振幅的噪声叠加起来——像把几层粗细不同的砂纸叠在一起：每层频率乘 2（<strong>lacunarity</strong>，频率倍增系数），振幅乘 0.5（<strong>gain</strong>，振幅衰减系数）。</p>
<div class="formula">
<span class="line">fbm(p) = Σ<sub>i=0</sub><sup>n−1</sup> a<sub>i</sub> · noise(f<sub>i</sub> · p)，&nbsp; a<sub>i</sub> = 0.5<sup>i</sup>，&nbsp; f<sub>i</sub> = 2<sup>i</sup></span>
<span class="line">归一化：除以 Σ a<sub>i</sub>（5 层 = 0.96875，3 层 = 0.875）</span>
<span class="line">值噪声：i = floor(p)，f = fract(p)，f′ = f²(3−2f)</span>
<span class="line">n<sub>2</sub>(p) = texture(tNoise, (i + f′ + 0.5) / 256).r</span>
</div>
<p><strong>Saltline 的实现：</strong>它没有在着色器里做哈希，而是预先生成一张 <strong>256×256 的 RGBA 噪声纹理</strong>（<strong>xorshift</strong> 伪随机数：用位移和异或快速生成随机序列），着色器用 <code>texture(tNoise, (i + f + 0.5) / 256.0).r</code> 采样。这样每个格点的随机值来自纹理的线性过滤，<code>n2</code> 就是一次纹理采样；<code>fbm5</code>/<code>fbm3</code> 用矩阵 <code>mat2(1.6, 1.2, -1.2, 1.6)</code> 同时做旋转和 2 倍缩放（√(1.6²+1.2²)=2），避免各层噪声对齐产生条纹。</p>
<p><strong>看懂这段代码：</strong>输入是 256×256 的像素坐标和一个固定种子；步骤是①用 xorshift 生成伪随机字节填满 RGBA 纹理，②着色器里 <code>n2</code> 把连续坐标拆成整数格点 + 小数插值，③<code>fbm5</code>/<code>fbm3</code> 循环叠加 5 层或 3 层噪声（每层旋转缩放、振幅减半），最后除以振幅总和归一化；输出是 0..1 的噪声值，用来决定云的密度。</p>
</div>
${T.code(NOISE_TS, { file: 'examples/saltline/src/sky.ts', lines: '15-34', title: 'createNoiseTexture' })}
${T.code(SKY_NOISE_SRC, { file: 'examples/saltline/src/sky.ts', lines: '87-92', title: 'SKY_NOISE_GLSL' })}

<div class="demo">
<div class="demo-head"><span class="demo-tag">实时</span><h3>fBm 八度叠加：一层层噪声怎么变成云</h3><span class="demo-hint">Canvas2D · 值噪声 + 域扭曲</span></div>
<div class="demo-body">
<div class="stage"><canvas id="ch18-fbm-canvas" class="tall"></canvas>
<div class="stage-caption"><span>上排：每一层八度（频率翻倍、振幅减半）；下排：叠加结果</span><span id="ch18-fbm-status">拖动八度 / 增益</span></div></div>
<div class="controls" id="ch18-fbm-controls"></div>
</div>
<div class="readout" id="ch18-fbm-readout"></div>
</div>

<div class="prose">
<p>演示把 <code>fbm5</code> 拆开给你看：第 1 层是低频大块，第 2 层频率翻倍、振幅减半，依此类推；最右边是归一化后的总和。打开<strong>域扭曲（domain warp）</strong>，会先用另一层低频噪声偏移采样坐标，云边缘立刻变得不规则——这正是 Saltline 云层看起来自然的原因。拖动 <code>octaves</code> 看细节层数，拖动 <code>gain</code> 看粗糙度，拖动 <code>lacunarity</code> 看频率增长快慢。</p>
</div>

<div class="prose">
<h4>1.3 地平线渐变、太阳光晕与云层</h4>
<p><strong>通用做法：</strong>程序化天空通常拆成几层：<strong>天顶/地平线渐变</strong>（按视线仰角 h = d.y 混合）、<strong>太阳光晕</strong>（按 d·sunDir 的幂次叠加多个波瓣）、<strong>云层</strong>（把视线投影到一个水平云平面，再用 fBm 采样）。</p>
<p>云层投影的数学：相机在原点，视线 d 与高度 H 的水平云平面相交于 t = H / d.y，交点的水平坐标是 d.xz · t。所以云层 UV 是：</p>
<div class="formula">
<span class="line">t = H / d<sub>y</sub>，&nbsp; q = d<sub>xz</sub> · t = d<sub>xz</sub> / d<sub>y</sub></span>
<span class="line">Saltline：q = d<sub>xz</sub> / (d<sub>y</sub> + 0.10) ⊙ (0.62, 0.95)</span>
</div>
<p>分母加 0.10 是为了避免视线贴近地平线（d.y → 0）时 UV 爆炸；它相当于把云层放在一个有限高度，并让地平线附近的云自然拉长。太阳光晕用多个幂次波瓣叠加，模拟从内到外的亮度衰减：</p>
<div class="formula">
<span class="line">aureole = Σ<sub>k</sub> w<sub>k</sub> · max(d·s, 0)<sup>p<sub>k</sub></sup></span>
<span class="line">(p, w) = (8, 0.14), (64, 0.55), (600, 2.2), (6000, 14)</span>
</div>
<p>地平线颜色则用 <code>ts = 0.5·(d̂<sub>xz</sub>·ŝ<sub>xz</sub> + 1)</code> 表示“朝向太阳的程度”（0 = 背向，1 = 朝向），再用 <code>smoothstep</code>（平滑阶跃：在 lo..hi 之间用 S 曲线从 0 过渡到 1）和 <code>pow(ts, 6)</code>、<code>pow(ts, 34)</code> 逐级混入暖色。</p>
<p><strong>Saltline 的实现：</strong>云层不是简单的 fBm：先用 <code>fbm3</code> 做一次<strong>域扭曲（domain warp，用另一层噪声偏移采样坐标，让边缘更自然）</strong>，再用 <code>fbm5</code> 得到密度 <code>dens</code>，叠加脊状噪声 <code>ridg = 1 − |2·fbm3 − 1|</code> 和低频 <code>big</code> 得到 <code>body</code>；<code>cov = smoothstep(0.31, 0.50, body)</code> 是覆盖率。云层边缘 <code>edge</code> 随 <code>ts</code> 变化（朝向太阳的一侧云层更高），再用 <code>deck</code> 把云限制在地平线以上；<code>hole</code> 在太阳附近挖出云洞，<code>scud</code> 叠加低空碎云。云的自阴影用“朝太阳方向再采样一次密度”的差值 <code>relief</code> 近似，最后叠加冷色底、暖色边缘（<code>uFlash</code>/<code>uFlashDir</code> 用于闪电泛光）和太阳圆盘。uniform 里还有 <code>uEnv</code>（环境捕获/展示模式开关，运行时的 <code>skyValues</code> 设为 0）和 <code>uTonemap</code>（后处理接管时设为 0，片元着色器就输出线性 HDR）。</p>
<p><strong>看懂这段代码：</strong>输入是每个像素的视线方向 <code>d</code> 和一组 uniform（太阳方向、地平线颜色、时间）；步骤是①算 <code>ts</code> 和地平线颜色，②按仰角 <code>h</code> 混合天顶/地平线并叠加太阳光晕，③把视线投影到云平面得到 <code>q</code>，用域扭曲 + fBm 算云密度和覆盖率，④朝太阳方向再采样一次密度得到自阴影 <code>relief</code>，混合冷色底和暖色边缘，⑤合成晴空/云层/太阳圆盘，处理地平线以下，最后做 ACES 色调映射；输出是最终像素颜色。</p>
</div>
${T.code(SKY_COLOR_SRC, { file: 'examples/saltline/src/sky.ts', lines: '94-104', title: 'SKY_COLOR_GLSL' })}
${T.code(SKY_FRAGMENT_CLEAR_SRC, { file: 'examples/saltline/src/sky.ts', lines: '116-148', title: 'SKY_FRAGMENT · 晴空与云层' })}
${T.code(SKY_FRAGMENT_LIGHT_SRC, { file: 'examples/saltline/src/sky.ts', lines: '150-189', title: 'SKY_FRAGMENT · 云层光照、地平线以下与色调映射' })}

<div class="demo">
<div class="demo-head"><span class="demo-tag">实时</span><h3>程序化天空：太阳、云层与风动</h3><span class="demo-hint">WebGL · GLSL ES 1.00</span></div>
<div class="demo-body">
<div class="stage"><canvas id="ch18-sky-canvas"></canvas>
<div class="stage-caption"><span>全屏三角形 + 方向重建 + 256×256 噪声纹理</span><span id="ch18-sky-status">初始化中…</span></div></div>
<div class="controls" id="ch18-sky-controls"></div>
</div>
<div class="readout" id="ch18-sky-readout"></div>
</div>

<div class="prose">
<p>演示是 Saltline 天空着色器的简化版：用全屏三角形代替 2×2×2 盒子，用屏幕 UV 反推视线方向，其余（256×256 噪声纹理、fBm 域扭曲云层、地平线渐变、太阳光晕、ACES 色调映射）与 Saltline 的数学一致。拖动太阳高度/方位、云量、风动时间和曝光，观察云层边缘、太阳圆盘和地平线暖色如何变化。</p>
</div>

${T.shaderTabs({
  title: '程序化天空着色器（顶点 + 片元）',
  file: 'examples/saltline/src/sky.ts',
  webgpu: SKY_WGSL,
  webgl2: SKY_GLSL300,
  webgl1: SKY_GLSL100,
  note: '<strong>阅读提示：</strong>为便于新手阅读，三个标签页只保留核心函数，省略的重复代码用 <code>// ...</code> 标出；完整源码见 <code>examples/saltline/src/sky.ts</code>。<br>' +
    '<strong>实时演示：</strong>使用 GLSL ES 1.00（WebGL1 / WebGL2 通用），所以同一套代码在两种上下文里都能编译。<br>' +
    '<strong>WebGL1 回退：</strong>天空着色器只用到一张 256×256 的 2D 纹理、标准数学函数和常量边界的 <code>for</code> 循环，因此可以完整翻译到 GLSL ES 1.00：<code>texture()</code> → <code>texture2D()</code>，<code>in/out</code> → <code>varying</code>，<code>fragColor</code> → <code>gl_FragColor</code>，并去掉 <code>#version 300 es</code>。256 是 2 的幂，所以 <code>REPEAT</code> + <code>LINEAR</code> 在 WebGL1 上合法。片元着色器用 <code>GL_FRAGMENT_PRECISION_HIGH</code> 判断是否能用 <code>highp</code>，不支持时退回 <code>mediump</code>。<br>' +
    '<strong>WebGPU 差异：</strong>WGSL 把顶点和片元写在同一个模块里（<code>@vertex</code> / <code>@fragment</code>）；<code>SKY_WGSL</code> 由 <code>SKY_WGSL_COMMON</code>（<code>sceneWgsl(...)</code> 生成 <code>MaterialUniforms</code>、<code>@group(0) @binding(0) var&lt;uniform&gt; u</code>，并提供 <code>u_view</code> / <code>u_projection</code>）、<code>SKY_VERTEX_WGSL</code> 和 <code>SKY_FRAGMENT_WGSL</code> 拼成；每个 uniform 声明成 <code>vec4&lt;f32&gt;</code> 以满足 16 字节对齐；纹理和<strong>采样器（sampler，规定纹理如何过滤和寻址）</strong>分开绑定（<code>@binding(1) tNoise: texture_2d&lt;f32&gt;</code> + <code>@binding(2) s_tNoise: sampler</code>）；采样用 <code>textureSampleLevel(..., 0.0)</code> 避免非统一控制流问题；WGSL 的 <code>mat2x2</code> 与 GLSL 的 <code>mat2</code> 一样是列主序，代码里把标量偏移写成 <code>vec2&lt;f32&gt;(17.3)</code> 让类型更显式；顶点输出写 <code>vec4&lt;f32&gt;(p.xy, p.w, p.w)</code>（等价于 GLSL 的 <code>p.xyww</code>），WebGPU NDC z 为 [0,1] 时仍落在远平面。',
})}

<div class="prose">
<h4>1.4 Uniform 与 skyValues</h4>
<p>Saltline 把天空的每帧参数集中到 <code>skyValues(time, exposure, tonemap)</code>（<code>sky.ts</code>）：时间、曝光、色调映射开关（默认 <code>tonemap = 1</code>）、<code>uEnv/uFlash/uFlashDir</code>、太阳方向/颜色、地平线/天顶颜色；uniform 名和采样器分别在 <code>SKY_UNIFORMS</code> / <code>SKY_SAMPLERS</code> 里声明。<strong>uniform</strong> 是着色器里每帧/每材质共享的只读参数（所有像素看到同一个值）。材质 pass 每帧调用它，把返回的对象作为 uniform 值传给 <code>&lt;material&gt;</code>。<code>App.tsx</code> 的 <code>&lt;Scene&gt;</code> 把天空材质挂进 canvas：绑定 <code>geometry={SKY_GEOMETRY}</code>、<code>vertex</code>/<code>fragment</code> 与 <code>wgsl={{ module: SKY_WGSL }}</code>，设置 <code>depthWrite={false}</code>（不写深度）、<code>depthTest={true}</code>（参与深度测试）、<code>cull="back"</code>，位置跟随相机（<code>x/y/z</code> 读取 <code>cameraConfig()</code>）。当后处理链启用时，<code>&lt;Post&gt;</code> 把 <code>surfaceEnv.tonemap = 0</code>，此时 <code>skyValues</code> 传入的 <code>uTonemap</code> 为 0，天空输出线性 HDR 交给后处理；否则在着色器里做 ACES + gamma。</p>
<p><strong>看懂这段代码：</strong>输入是当前时间、曝光和色调映射开关；步骤是①把时间/曝光/开关填进对象，②从全局常量 <code>SUN_LIGHT</code> / <code>SKY_COLORS</code> 取出太阳方向、颜色和天空颜色，③在 <code>&lt;material&gt;</code> 上绑定几何体、顶点/片元着色器、纹理和 <code>values</code> 回调；输出是每帧传给 GPU 的一组 uniform 和一次天空绘制。</p>
</div>
${T.code(SKY_VALUES_SRC, { file: 'examples/saltline/src/sky.ts', lines: '216-230', title: 'skyValues' })}
${T.code(SKY_MOUNT_SRC, { file: 'examples/saltline/src/App.tsx', lines: '59-77', title: '天空材质挂载' })}

<div class="prose">
<h3>二、材质系统：从程序化纹理到 PBR 表面</h3>
<h4>2.1 行业标准：PBR 金属度-粗糙度与材质通道</h4>
<p><strong>通用做法：</strong>现代实时渲染普遍采用 <strong>metallic-roughness PBR</strong>（金属度-粗糙度工作流）工作流。一个表面材质通常拆成几张纹理/通道：</p>
<ul>
<li><strong>Base Color（反照率 albedo）</strong>：线性空间的漫反射颜色（表面本身的颜色，不含高光）；金属的 base color 同时作为镜面反射颜色 F0。</li>
<li><strong>Roughness（粗糙度）</strong>：0 = 镜面，1 = 完全粗糙；决定高光波瓣的宽度（越粗糙，高光越散）。</li>
<li><strong>Metallic（金属度）</strong>：0 = 电介质（塑料/石头），1 = 金属；控制 F0 和漫反射的比例。</li>
<li><strong>Normal（法线贴图 normal map）</strong>：用 RGB 记录表面朝向的纹理，在<strong>切线空间（tangent space，以表面法线为 z 轴的局部坐标系）</strong>里扰动表面朝向，制造凹凸细节。</li>
<li><strong>AO（Ambient Occlusion，环境光遮蔽）</strong>：缝隙/凹处的环境光衰减。</li>
<li><strong>Height（高度）</strong>：常用于视差或烘焙法线。</li>
</ul>
<p>为了减少纹理采样，工业上常把 AO、Roughness、Metallic 打包进一张 <strong>ORM</strong>（Occlusion-Roughness-Metallic）纹理：R = AO，G = Roughness，B = Metallic。PBR 的核心公式（<strong>Cook-Torrance 微表面模型</strong>：把表面看成无数微小镜面，统计它们把光反射到眼睛的比例）：</p>
<div class="formula">
<span class="line">F<sub>0</sub> = mix(0.04, albedo, metallic)，&nbsp; diffuse = albedo · (1 − metallic)</span>
<span class="line">α = roughness²</span>
<span class="line">D<sub>GGX</sub>(α, n·h) = α² / (π · ((n·h)²(α² − 1) + 1)²)</span>
<span class="line">V<sub>GGX</sub>(n·l, n·v, α) = 0.5 / ( n·l·√((n·v)²(1−α²)+α²) + n·v·√((n·l)²(1−α²)+α²) )</span>
<span class="line">F = F<sub>0</sub> + (1 − F<sub>0</sub>) · (1 − h·v)⁵</span>
<span class="line">L<sub>o</sub> = (diffuse/π + F·V·D) · sunColor · sunIntensity · (n·l) · shadow</span>
<span class="line">环境光（IBL）：split-sum，envDiffuse = diffuse · (1 − max(totalScattering)) · irradiance</span>
<span class="line">envSpec = envSpecRad · F<sub>ss</sub>E<sub>ss</sub> + multiScatter · envDiffRad，F<sub>ss</sub>E<sub>ss</sub> = F<sub>0</sub>·fab.x + fab.y（dfgApprox）</span>
</div>
<p>颜色空间也很关键：纹理和十六进制颜色通常是 <strong>sRGB</strong>（standard RGB，带 gamma 曲线的标准颜色空间），光照计算必须在<strong>线性空间</strong>（亮度数值和实际光强成正比）进行，最后再做<strong>色调映射（tone mapping，把 HDR 的高亮度压回 0..1 显示范围，如 ACES）</strong>和 sRGB/gamma 编码。ACES 是电影工业常用的色调映射曲线，能把很亮的高光柔和地压到白色而不是直接截断。</p>
<div class="formula">
<span class="line">sRGB → linear：c ≤ 0.04045 ? c/12.92 : ((c + 0.055)/1.055)<sup>2.4</sup></span>
<span class="line">ACES（Narkowicz）：x = x(2.51x + 0.03) / (x(2.43x + 0.59) + 0.14)</span>
</div>
</div>

<div class="diagram">${bakeDiagram()}
<div class="diagram-caption">程序化材质烘焙：surf(uv) → MRT 三附件 → readPixels → normalFromHeight → SurfaceSet → Surface 着色器</div></div>

<div class="prose">
<h4>2.2 程序化材质与烘焙</h4>
<p><strong>通用做法：</strong>程序化材质（procedural material）用着色器/函数生成纹理，而不是加载图片。为了运行时高效，通常把程序化结果<strong>烘焙（bake）</strong>到纹理：用全屏四边形运行材质函数，把 albedo、ORM、height 写入多个渲染目标（<strong>MRT</strong>，Multiple Render Targets，多渲染目标：一次绘制同时写多张纹理），读回 CPU 或留在 GPU；法线贴图可以从高度图用<strong>有限差分</strong>（用相邻像素的差值近似导数）求梯度得到。这里的 <strong>UV</strong> 是纹理坐标：u 横向、v 纵向，范围 0..1。</p>
<p>从高度 h(x,y) 求切线空间法线：</p>
<div class="formula">
<span class="line">g<sub>x</sub> = ½(h(x+1,y) − h(x−1,y)) + ¼(h(x+1,y+1) + h(x+1,y−1) − h(x−1,y+1) − h(x−1,y−1))</span>
<span class="line">g<sub>y</sub> = ½(h(x,y+1) − h(x,y−1)) + ¼(h(x+1,y+1) + h(x−1,y+1) − h(x+1,y−1) − h(x−1,y−1))</span>
<span class="line">n = normalize(−g<sub>x</sub>·s<sub>x</sub>， −g<sub>y</sub>·s<sub>y</sub>， 1)</span>
<span class="line">编码：n<sub>rgb</sub> = 0.5·n + 0.5</span>
</div>
<p><strong>Saltline 的实现：</strong>所有 <code>surf(vec2 uv)</code> 函数和 <code>SURFACE_PRELUDE</code> 都在 <code>materials/bake.ts</code> 里（<code>SURFACE_FNS</code> 共 27 个：asphalt、concrete、brick、epoxy、paint、hazard、metal、rust、wood、water…）共享一个 <code>SURFACE_PRELUDE</code>：<strong>PCG</strong>（Permuted Congruential Generator，一种快速伪随机数哈希）<code>pcg3</code>、梯度噪声 <code>gn</code>、fBm、<strong>Voronoi</strong>（细胞噪声，用来生成裂纹、石子等细胞状图案）<code>vor</code>、划痕 <code>scr</code>、锈迹 <code>rustMask</code>、掉漆 <code>paintDmg</code>，以及统一的 <code>emit()</code> 输出。每个函数通过 <code>emit(albedo, alpha, height, ao, roughness, metallic)</code> 写三个附件：</p>
<ul>
<li><code>o0</code>：albedo 的 <strong>sqrt 编码</strong>（<code>sqrt(clamp(c,0,1))</code>，把颜色开平方后存进 8 位纹理，解码时再平方，暗部精度更高）+ alpha；着色器里用 <code>pow(tex, 2.0)</code> 解码。</li>
<li><code>o1</code>：ORM 打包（R = AO，G = roughness，B = metallic）。</li>
<li><code>o2</code>：height 的 <strong>16 位拆分</strong>（R = 高字节，G = 低字节），避免 8 位高度导致法线出现阶梯。</li>
</ul>
<p><code>bake.ts</code> 用一个离屏 WebGL2 上下文创建 3 个 <code>RGBA8</code>（每通道 8 位、共 32 位的颜色格式）颜色附件（<code>drawBuffers</code>：指定一次绘制写入哪些颜色附件），画一次全屏四边形，<code>readPixels</code>（把 GPU 帧缓冲读回 CPU 内存）读回三个附件，再用 <code>normalFromHeight</code> 生成法线贴图。结果按 set 名缓存（<code>cache</code>）：<code>SET_DEFS</code> 29 个纹理集对应 <code>MATERIALS</code> 48 个材质，多个材质共享同一个 set（例如不同颜色的 concrete 变体）只烘焙一次；<code>setBakeResolution</code> 控制烘焙尺寸（<code>?tex=</code> 或画质预设的 <code>tex</code>），<code>hero</code> 集在请求分辨率 ≥ 2048 时提升到 2048。</p>
<p><strong>看懂这段代码：</strong><code>SURFACE_PRELUDE</code> 的输入是 <code>uv</code> 和种子，步骤是哈希 → 梯度噪声 → fBm → 用 <code>emit</code> 把结果写进三个附件；<code>concrete</code> 的输入是 <code>uv</code>，步骤是叠加 5 层 fBm、Voronoi 气孔/裂纹/石子、接缝和污渍，输出是 <code>emit(albedo, alpha, height, ao, roughness, metallic)</code>。</p>
</div>
${T.code(PRELUDE_SRC, { file: 'examples/saltline/src/materials/bake.ts', lines: '272 (formatted)', title: 'SURFACE_PRELUDE · 哈希、噪声与 emit' })}
${T.code(CONCRETE_SRC, { file: 'examples/saltline/src/materials/bake.ts', lines: '280 (formatted)', title: 'SURFACE_FNS.concrete' })}
<div class="prose">
<p><strong>看懂这段代码：</strong><code>createTargets</code> 的输入是 WebGL2 上下文和尺寸，步骤是创建帧缓冲 + 3 张 <code>RGBA8</code> 纹理并挂到 <code>COLOR_ATTACHMENT0/1/2</code>，输出是 <code>{ framebuffer, textures }</code>；<code>normalFromHeight</code> 的输入是高度字节数组和尺寸，步骤是对每个像素取左右/上下/四角邻居做有限差分得到梯度，再归一化成法线并编码到 0..255，输出是法线贴图字节数组；<code>bakeSurfaceSet</code> 的输入是材质集名字，步骤是查缓存 → 编译 <code>surf</code> 着色器 → 画全屏四边形 → <code>readPixels</code> 读回三个附件 → 生成法线 → 打包缓存，输出是 <code>SurfaceSet</code>。</p>
</div>
${T.code(BAKE_TARGETS_SRC, { file: 'examples/saltline/src/materials/bake.ts', lines: '103-124', title: 'createTargets · MRT 三附件' })}
${T.code(NORMAL_FROM_HEIGHT_SRC, { file: 'examples/saltline/src/materials/bake.ts', lines: '135-176', title: 'normalFromHeight' })}
${T.code(BAKE_SET_SRC, { file: 'examples/saltline/src/materials/bake.ts', lines: '185-244', title: 'bakeSurfaceSet' })}

<div class="demo">
<div class="demo-head"><span class="demo-tag">分步</span><h3>烘焙 MRT 分步：surf(uv) → 三附件 → 读回 → 法线 → SurfaceSet</h3><span class="demo-hint">Canvas2D · 可单步 / 自动播放</span></div>
<div class="demo-body">
<div class="stage"><canvas id="ch18-bake-canvas" class="tall"></canvas>
<div class="stage-caption"><span>上：烘焙管线；下：当前步骤的纹理/数据</span><span id="ch18-bake-status">步骤 1 / 6</span></div></div>
<div class="controls" id="ch18-bake-controls"></div>
</div>
<div class="readout" id="ch18-bake-readout"></div>
</div>

<div class="prose">
<p>这个演示把 <code>bakeSurfaceSet</code> 拆成 6 步：①运行 <code>surf(uv)</code> 得到程序化结果；②写入 MRT 三个附件（<code>o0</code> 是 sqrt 编码的 albedo，<code>o1</code> 是 ORM，<code>o2</code> 是 16 位高度的高/低字节）；③<code>readPixels</code> 读回 CPU；④<code>normalFromHeight</code> 用有限差分生成法线；⑤打包成 <code>SurfaceSet</code> 并缓存；⑥表面着色器采样并计算 PBR。用滑块或“上一步/下一步”单步观察，也可以打开自动播放。</p>
</div>

<div class="prose">
<h4>2.3 表面着色器：采样、法线、PBR 与湿润</h4>
<p><strong>通用做法：</strong>运行时表面着色器从烘焙纹理采样 albedo/ORM/normal，解码后计算 PBR。法线贴图是切线空间的，需要构造 <strong>TBN 基</strong>（Tangent-Bitangent-Normal，切线/副切线/法线构成的基）：传统做法是顶点属性带 tangent，或者用屏幕空间导数 <code>dFdx/dFdy</code>（相邻像素之间的差值）从世界位置和 UV 反推切线（不需要额外顶点属性）。</p>
<div class="formula">
<span class="line">dp1 = dFdx(worldPos)，&nbsp; dp2 = dFdy(worldPos)</span>
<span class="line">du1 = dFdx(uv)，&nbsp; du2 = dFdy(uv)</span>
<span class="line">T = normalize(dp1·du2.y − dp2·du1.y)，&nbsp; B = normalize(N × T)，&nbsp; T = B × N</span>
<span class="line">N′ = normalize(T·n<sub>x</sub> + B·n<sub>y</sub> + N·n<sub>z</sub>)</span>
</div>
<p><strong>Saltline 的实现：</strong><code>surface-shader.ts</code> 的片元着色器是 GLSL ES 3.00（另有 <code>SURFACE_*_WGSL</code> 孪生模块），包含：</p>
<ul>
<li><strong>三平面投影（triplanar）</strong>：对展示球等没有合适 UV 的几何体，按物体空间法线的 6 次幂权重混合三个投影平面（<code>q.zy</code>、<code>q.xz</code>、<code>q.xy</code>），避免接缝。</li>
<li><strong>湿润（wetness）</strong>：朝上的面（<code>Nw.y</code> 大）更容易湿；<code>wetK</code> 混合粗糙度、反照率和法线强度，还叠加垂直雨痕、低处积水和雨滴高光（<code>bead</code>）；<code>u_fx</code> 打开宏变化（<code>u_macro</code>）。</li>
<li><strong>色调模式（tintMode）</strong>：0 = 纹理原色（乘 tint，染色），1 = 叠加 tint，2 = 风化 tint；alpha cut（透明度裁剪：alpha 低于阈值就丢弃像素）由单独的 <code>u_alphaCut</code> 控制（带 <strong>LOD</strong>，Level of Detail，细节层级，的抖动淡出）。</li>
<li><strong>顶点颜色变体</strong>：<code>SURFACE_VERTEX_COLOR/COLOR4</code> 与 <code>SURFACE_FRAGMENT_COLOR/COLOR4</code> 在 tint 之后乘以 <code>a_color</code>（对应 three.js <code>vertexColors: true</code>），几何体带颜色时由 <code>Surface</code> 自动选择。</li>
<li><strong>阴影与解析天空环境光</strong>：直接光乘 <code>sceneShadowN</code>（<code>post/shadows.ts</code> 的 PCSS 阴影）；没有 <strong>PMREM</strong>（Prefiltered Mipmapped Radiance Environment Map，预过滤环境贴图），用 <code>skySharp</code> 解析天空 + <code>envIrradiance</code> 拟合 + <code>envSpecRadiance</code> + <code>dfgApprox</code> 近似 <strong>IBL</strong>（Image-Based Lighting，基于图像的环境光照），最后可叠加雾 <code>u_useFog/u_fogDensity/u_fogColor</code>。</li>
<li><strong>输出</strong>：<code>u_tonemap</code> 开启时在着色器里做 ACES + gamma；关闭时输出线性 HDR（<code>u_srgbOut</code> 可选只做 gamma），交给 <code>&lt;Post&gt;</code>。</li>
</ul>
<div class="formula">
<span class="line">wetK = wet · expo · mix(雨痕, 朝上, up)</span>
<span class="line">roughness′ = mix(roughness, roughness · wetP.y, wetK)</span>
<span class="line">albedo′ = albedo · (1 − wetP.x · wetK)</span>
<span class="line">normalScale′ = normalScale · (1 − 0.45 · wetK · up)</span>
</div>
<p><strong>看懂这段代码：</strong>输入是 <code>uv</code>、物体/世界法线、世界位置和四张纹理（albedo/ORM/normal/noise）；步骤是①三平面投影或普通 UV 采样 albedo/ORM/normal，②解码 sqrt 编码的 albedo，③用 <code>dFdx/dFdy</code> 构造 TBN 并应用法线贴图，④按湿润度 <code>wetK</code> 调暗 albedo、降低粗糙度、压平法线，⑤用 GGX + Smith + Schlick 算直接光并乘 PCSS 阴影，⑥叠加 split-sum 解析天空环境光与雾，⑦按 <code>u_tonemap</code> 做 ACES + gamma 或输出线性 HDR；输出是最终像素颜色。</p>
</div>
${T.code(TRIPLANAR_SRC, { file: 'examples/saltline/src/materials/surface-shader.ts', lines: '251-274', title: '三平面投影与 albedo 解码' })}
${T.code(WETNESS_SRC, { file: 'examples/saltline/src/materials/surface-shader.ts', lines: '299-316', title: '湿润 wetK' })}
${T.code(NORMAL_MAP_SRC, { file: 'examples/saltline/src/materials/surface-shader.ts', lines: '361-373', title: '屏幕导数 TBN 法线映射' })}
${T.code(PBR_SRC, { file: 'examples/saltline/src/materials/surface-shader.ts', lines: '395-410', title: 'PBR 直接光' })}

<div class="demo">
<div class="demo-head"><span class="demo-tag">拆解</span><h3>材质通道与烘焙：Base Color / ORM / Normal / Height / Roughness / Lit</h3><span class="demo-hint">Canvas2D 示意 · 程序化混凝土</span></div>
<div class="demo-body">
<div class="stage"><canvas id="ch18-mat-canvas" class="tall"></canvas>
<div class="stage-caption"><span>同一程序化材质拆成 6 个通道</span><span>拖动湿润 / 尺度 / 粗糙度 / 金属度</span></div></div>
<div class="controls" id="ch18-mat-controls"></div>
</div>
<div class="readout" id="ch18-mat-readout"></div>
</div>

<div class="prose">
<p>演示用 JS 的 value noise + fBm 生成一块程序化混凝土，再按 Saltline 的通道约定拆开：<strong>Base Color</strong>（反照率）、<strong>ORM</strong>（R=AO，G=Roughness，B=Metallic）、<strong>Normal</strong>（由高度图有限差分得到）、<strong>Height</strong>、<strong>Roughness</strong>（湿润后的有效粗糙度）和 <strong>Lit PBR</strong>（GGX + Schlick + ACES）。拖动 <code>wetness</code> 观察粗糙度下降、反照率变暗、法线变平；拖动 <code>metallic</code> 观察 F0 从 0.04 变成反照率颜色。</p>
</div>

<div class="demo">
<div class="demo-head"><span class="demo-tag">动画</span><h3>材质通道合成：Base → +ORM → +Normal → +Height → Lit</h3><span class="demo-hint">Canvas2D · 扫描线对比</span></div>
<div class="demo-body">
<div class="stage"><canvas id="ch18-composite-canvas" class="tall"></canvas>
<div class="stage-caption"><span>左：当前层；右：最终 Lit PBR；中间扫描线实时对比</span><span id="ch18-composite-status">自动扫描中</span></div></div>
<div class="controls" id="ch18-composite-controls"></div>
</div>
<div class="readout" id="ch18-composite-readout"></div>
</div>

<div class="prose">
<p>这个动画把“通道合成”变成可拖动的扫描线：左边显示你选的层（Base Color / ORM / Normal / Height / Lit），右边始终是最终 PBR 结果。拖动 <code>wipe</code> 或打开自动扫描，观察同一块混凝土从“只有颜色”一步步加上粗糙度、金属度、法线凹凸和湿润，最后变成受光表面。拖动 <code>wetness</code> 和 <code>metallic</code> 看 F0 与高光如何变化。</p>
</div>

${T.shaderTabs({
  title: '表面着色器（简化版：采样 + 法线 + PBR + 湿润）',
  file: 'examples/saltline/src/materials/surface-shader.ts',
  webgpu: SURFACE_WGSL,
  webgl2: SURFACE_GLSL300,
  webgl1: SURFACE_GLSL100,
  note: '<strong>阅读提示：</strong>为便于新手阅读，三个标签页只保留核心函数，省略的重复代码用 <code>// ...</code> 标出；完整源码见 <code>examples/saltline/src/materials/surface-shader.ts</code>。<br>' +
    '<strong>实时演示：</strong>材质通道演示用 Canvas2D 在 CPU 上计算，方便逐通道观察；真正的 GPU 版本见上面的三个标签页。<br>' +
    '<strong>WebGL1 回退：</strong>运行时表面着色器可以翻译到 GLSL ES 1.00：<code>texture()</code> → <code>texture2D()</code>，<code>in/out</code> → <code>varying</code>，<code>fragColor</code> → <code>gl_FragColor</code>；<code>dFdx/dFdy</code> 需要 <code>GL_OES_standard_derivatives</code> 扩展（<code>#extension</code> 声明），不支持时退回 <code>N = normalize(vNormal)</code> 跳过法线贴图。但 <strong>烘焙 Pass 无法在 WebGL1 核心规范里表达</strong>：它需要 MRT（<code>drawBuffers</code>，WebGL2 原生）和 <code>pcg3</code> 的整数位运算（GLSL ES 1.00 没有整数位运算），所以 WebGL1 的替代方案是 CPU/Canvas2D 烘焙或预生成纹理。<br>' +
    '<strong>WebGPU 差异：</strong>WGSL 用 <code>dpdx/dpdy</code> 代替 <code>dFdx/dFdy</code>，但 WebGPU 的 <code>dpdy</code> 方向与 GL 的 <code>dFdy</code> 相反（片元 y 向下），所以代码里取 <code>-dpdy</code> 才与 GLSL 的 TBN 一致；uniform 通过 <code>sceneWgsl(...)</code> 打包进 16 字节对齐的 <code>MaterialUniforms</code>（<code>u_tint</code>、<code>u_roughness</code> 等全部扩成 <code>vec4&lt;f32&gt;</code>），纹理和采样器分开绑定（<code>tAlbedo</code> / <code>s_tAlbedo</code> … 以及 4 个采样器之后的阴影绑定）；采样用 <code>textureSampleLevel(..., 0.0)</code>；<code>sceneShadowN</code> 在 <code>dpdx/dpdy</code> 需要统一控制流，因此放在 alpha-cut <code>discard</code> 之前采样；代码里把 ACES 的标量偏移写成 <code>vec3&lt;f32&gt;(b)</code> 让类型更显式；顶点颜色变体有各自的 WGSL 模块（<code>SURFACE_WGSL_COLOR/COLOR4</code>）。',
})}

<div class="prose">
<h4>2.4 材质目录与 Surface 组件</h4>
<p><strong>通用做法：</strong>引擎通常把材质定义成数据（catalog）：纹理集、tint、roughness/metalness 缩放、湿润参数、宏变化参数等；组件根据材质名解析出 spec，再提交绘制。</p>
<p><strong>Saltline 的实现：</strong><code>materials/catalog.ts</code> 有两层：<code>SET_DEFS</code>（29 个）定义纹理集（<code>shader</code> 对应 <code>SURFACE_FNS</code> 的函数名、<code>size</code> 烘焙分辨率比例、<code>tile</code> 世界空间平铺尺寸、<code>bump</code> 法线强度、<code>params</code> 打包进 <code>uP</code>、<code>seed</code>、<code>hero</code>），<code>MATERIALS</code>（48 个）定义命名材质（<code>set</code>、<code>tint</code> 模式、<code>color</code>、<code>rough</code>、<code>metal</code>、<code>wet</code>、<code>macro</code>、<code>nrm</code>、可选的 <code>transparent</code> / <code>alphaCut</code> / <code>side</code>）。<code>getMaterial(name)</code> 解析并缓存 <code>MaterialSpec</code>，未知名字告警并回退 <code>FALLBACK_MATERIAL</code>，把 sRGB 十六进制颜色转成线性 tint（<code>srgbToLinear</code>）；<code>surfaceValues()</code> 每帧生成 uniform 值（含 <code>u_env*</code> / <code>u_exposure</code> / <code>u_tonemap</code> 等，来自可变的 <code>surfaceEnv</code>）；<code>surfaceTextures()</code> 返回 albedo/ORM/normal/noise 四张纹理，按 <code>SURFACE_SAMPLERS</code> 顺序。</p>
<p><code>&lt;Surface&gt;</code> 组件（<code>materials/surface.tsx</code>）把几何体、材质 spec、顶点颜色变体、triplanar 开关组合成一个 <code>&lt;material&gt;</code> 节点，并同时传入 GLSL 与 <code>wgsl</code> 模块。几何体带 <code>vertexColors</code> 时，它选择带 <code>a_color</code> 的着色器变体（vec3 或 vec4），在 tint 之后把 albedo 乘以顶点颜色（线性空间），对应 three.js 的 <code>vertexColors: true</code>。<code>SurfaceProps</code> 还可设 <code>triplanar</code>、<code>castShadow</code>、<code>vertexColors: false</code>；几何体会经 <code>triangulateSurface</code> 转成非索引三角形并缓存。</p>
<p><strong>看懂这段代码：</strong><code>MaterialDef</code> 是材质数据的形状（纹理集、tint 模式、颜色、粗糙度/金属度缩放、湿润/宏变化参数、法线强度）；<code>MATERIALS.concrete</code> 是一份具体数据；<code>getMaterial</code> 的输入是材质名，步骤是查缓存 → 找不到就用 fallback → 烘焙纹理集 → 把 sRGB 颜色转成线性 tint → 组装 <code>MaterialSpec</code> 并缓存，输出是可直接提交给渲染器的 spec；<code>Surface</code> 组件的输入是几何体 + 材质名/spec，步骤是三角化几何体、解析 spec、选择着色器变体、准备 uniform/纹理，输出是一个 <code>&lt;material&gt;</code> 节点。</p>
</div>
${T.code(MATERIAL_DEF_SRC, { file: 'examples/saltline/src/materials/catalog.ts', lines: '25-40', title: 'MaterialDef' })}
${T.code(CONCRETE_MAT_SRC, { file: 'examples/saltline/src/materials/catalog.ts', lines: '269-288 (formatted)', title: 'MATERIALS.concrete' })}
${T.code(GET_MATERIAL_SRC, { file: 'examples/saltline/src/materials/index.ts', lines: '154-184', title: 'getMaterial' })}
${T.code(SURFACE_COMPONENT_SRC, { file: 'examples/saltline/src/materials/surface.tsx', lines: '101-149', title: 'Surface 组件' })}

<div class="prose">
<h4>2.5 贴花：把一张图“贴”到表面上</h4>
<p><strong>通用做法：</strong>贴花（decal）是把一张带 alpha 的纹理投影/贴合到已有表面上。实时渲染里常见两种：<strong>投影贴花</strong>（把贴花纹理投影到场景深度/法线上，类似聚光灯）和<strong>四边形贴花</strong>（在表面附近放一个带 alpha 混合的四边形）。四边形贴花的关键是：</p>
<ul>
<li><strong>沿法线偏移</strong>：贴花四边形要离开表面一个很小的距离 ε（如 0.004），否则和表面共面会产生 <strong>z-fighting</strong>（深度值相同，像素在两者之间闪烁）。</li>
<li><strong>Alpha 混合</strong>：<code>blend = normal</code>，即 <code>SRC_ALPHA, ONE_MINUS_SRC_ALPHA</code>（按透明度把前景色和背景色混合）；输出 <code>C<sub>out</sub> = C<sub>decal</sub>·α + C<sub>wall</sub>·(1−α)</code>。</li>
<li><strong>深度状态</strong>：<code>depthTest = true</code>（被墙挡住的部分要隐藏），<code>depthWrite = false</code>（透明像素不写深度，避免遮挡后面的透明物体），<code>cull = none</code>（两面都可见）。</li>
<li><strong>UV 方向</strong>：Canvas 2D 的像素行从上到下，而 WebGL 纹理坐标 v=0 在底部；Saltline 在 <code>decalPlane</code> 里把 v 翻转，保证贴花正立。</li>
</ul>
<p><strong>Saltline 的实现：</strong><code>decals.ts</code> 用离屏 Canvas 2D 程序化绘制 22 种内置贴花（警示标志、箭头、logo、污渍、弹孔、裂缝…），再用 <code>destination-out</code>（Canvas 合成模式：用新图形擦除已有像素的 alpha）的 <code>distress()</code> 做磨损（随机斑点、划痕、污渍）；<code>label()</code> 按预计算的字宽表绘制模板字标签（字体加载完成后可重建），<code>number()</code> 从数字图集裁出单个数字；<code>buildLabelAtlas</code>/<code>refreshLabelAtlas</code> 把所有标签打包成图集供 <code>DecalBatch</code> 批量绘制。结果缓存为 <code>DecalTexture</code>（bitmap + aspect + rough/metal/opacity），<code>decalBitmap()</code> 返回 <code>RawPixelSource</code>。<code>decal-surface.tsx</code> 的 <code>&lt;Decal&gt;</code> 用一个小型 GLSL ES 3.00 着色器（与表面着色器相同的太阳 + 解析天空 IBL + PCSS 阴影 + ACES）绘制一个 XY 平面四边形，默认朝 +Z，通过 <code>rotationX/Y/Z</code> 摆放，并同时提供 WGSL 模块 <code>DECAL_WGSL</code>；同文件还有 <code>DecalBatch</code> 合并关卡里的批量贴花。</p>
<p><strong>看懂这段代码：</strong><code>decalPlane</code> 的输入是宽高，步骤是生成两个三角形（6 个顶点）并翻转 v 坐标，输出是平面几何体；<code>Decal</code> 组件把几何体、贴花纹理、混合/深度状态以及 GLSL/WGSL 着色器组合成 <code>&lt;material&gt;</code>；<code>DECAL_FRAGMENT</code> 的输入是贴花纹理和光照参数，步骤是采样 → <code>discard</code>（片元着色器丢弃该像素，不写入颜色/深度）透明像素 → 计算 PBR + 环境光 IBL + 阴影 → 按 <code>u_tonemap</code> 做 ACES，输出带 alpha 的颜色；<code>distress</code> 的输入是 Canvas 上下文、尺寸、磨损量和随机数，步骤是用 <code>destination-out</code> 随机擦除斑点/划痕，输出是带磨损的贴花图。</p>
</div>
${T.code(DECAL_PLANE_SRC, { file: 'examples/saltline/src/materials/decal-surface.tsx', lines: '474-497', title: 'decalPlane · UV 翻转' })}
${T.code(DECAL_COMPONENT_SRC, { file: 'examples/saltline/src/materials/decal-surface.tsx', lines: '519-555', title: 'Decal 组件' })}
${T.code(DECAL_FRAGMENT_SRC, { file: 'examples/saltline/src/materials/decal-surface.tsx', lines: '181-230', title: 'DECAL_FRAGMENT · alpha、discard 与环境光' })}
${T.code(DISTRESS_SRC, { file: 'examples/saltline/src/materials/decals.ts', lines: '129-175', title: 'distress · destination-out 磨损' })}

<div class="diagram">${decalDiagram()}
<div class="diagram-caption">贴花：沿法线偏移 ε 避免 z-fighting；alpha 混合 + depthTest true + depthWrite false + cull none</div></div>

<div class="demo">
<div class="demo-head"><span class="demo-tag">交互</span><h3>贴花投影：法线偏移、旋转、Alpha 混合与 z-fighting</h3><span class="demo-hint">Canvas2D 示意 · 含侧视图</span></div>
<div class="demo-body">
<div class="stage"><canvas id="ch18-decal-canvas" class="tall"></canvas>
<div class="stage-caption"><span>左：墙面 + 贴花；右：z 轴侧视图</span><span>把 ε 拖到 0 观察 z-fighting</span></div></div>
<div class="controls" id="ch18-decal-controls"></div>
</div>
<div class="readout" id="ch18-decal-readout"></div>
</div>

<div class="prose">
<p>演示把贴花四边形放在墙面 z=0 前方 ε 处，用透视投影把贴花纹理分格贴到四边形上。把 <code>ε</code> 拖到 0，贴花与墙面共面，出现 z-fighting 抖动；把 <code>rotationY</code> 拉大，贴花一侧会转到墙后，被 <code>depthTest</code> 裁掉；关闭 <code>Alpha 混合</code>，透明区域会变成黑色，说明为什么贴花必须用 alpha 混合。</p>
</div>

<div class="prose">
<h3>术语速查表</h3>
<p>第一次读到这里如果还有卡住的词，可以回来查这张表。</p>
</div>
<div class="grid-2">
<div class="card"><div class="card-tag">fBm</div><h4>分形布朗运动</h4><p>把多层不同频率、不同振幅的噪声叠加起来。频率每层翻倍（lacunarity），振幅每层减半（gain），像叠几层粗细不同的砂纸。</p></div>
<div class="card"><div class="card-tag">PBR</div><h4>基于物理的渲染</h4><p>用能量守恒和微表面反射规律算颜色。核心是 metallic-roughness 工作流：albedo、roughness、metallic、normal、AO。</p></div>
<div class="card"><div class="card-tag">ORM</div><h4>通道打包纹理</h4><p>一张纹理的三个通道分别存 AO（R）、Roughness（G）、Metallic（B），减少采样次数。</p></div>
<div class="card"><div class="card-tag">MRT</div><h4>多渲染目标</h4><p>Multiple Render Targets：一次绘制同时写多张纹理。烘焙时一次写 albedo、ORM、height 三个附件。</p></div>
<div class="card"><div class="card-tag">Bake</div><h4>烘焙</h4><p>提前把程序化材质算好存成纹理，运行时直接采样。像提前做菜冷藏，吃的时候加热。</p></div>
<div class="card"><div class="card-tag">TBN</div><h4>切线空间基</h4><p>Tangent-Bitangent-Normal：以表面法线为 z 轴的局部坐标系，法线贴图就在这个空间里扰动朝向。</p></div>
<div class="card"><div class="card-tag">GGX</div><h4>微表面高光分布</h4><p>描述粗糙表面把光反射到某个方向的概率；roughness 越大，高光越宽越暗。</p></div>
<div class="card"><div class="card-tag">F0</div><h4>垂直入射反射率</h4><p>视线垂直表面时的反射比例。电介质约 0.04，金属则接近 albedo 颜色。</p></div>
<div class="card"><div class="card-tag">ACES</div><h4>色调映射曲线</h4><p>把 HDR 的高亮度柔和压回 0..1 显示范围，避免高光直接截断成死白。</p></div>
<div class="card"><div class="card-tag">sRGB</div><h4>标准颜色空间</h4><p>带 gamma 曲线的常用颜色编码。光照计算前要转成线性空间，最后再编码回 sRGB。</p></div>
<div class="card"><div class="card-tag">Triplanar</div><h4>三平面投影</h4><p>没有合适 UV 的几何体，按法线权重混合 XY/XZ/YZ 三个方向的投影，避免接缝。</p></div>
<div class="card"><div class="card-tag">Decal</div><h4>贴花</h4><p>把带透明度的图贴到已有表面（警示牌、弹孔）。四边形贴花要沿法线偏移 ε 避免 z-fighting。</p></div>
<div class="card"><div class="card-tag">Z-fighting</div><h4>深度冲突</h4><p>两个面共面时深度值相同，像素在两者之间闪烁。贴花偏移 ε 就是为了避开它。</p></div>
<div class="card"><div class="card-tag">Discard</div><h4>丢弃片元</h4><p>片元着色器里直接放弃当前像素，不写颜色也不写深度，常用于贴花的透明区域。</p></div>
<div class="card"><div class="card-tag">PCG / Voronoi</div><h4>哈希与细胞噪声</h4><p>PCG 是快速伪随机数哈希；Voronoi 按最近格点划分细胞，用来生成裂纹、石子、气孔。</p></div>
<div class="card"><div class="card-tag">IBL / PMREM</div><h4>环境光照</h4><p>IBL 用环境图照亮物体；PMREM 是预过滤的环境贴图。Saltline 不贴图，用解析天空 <code>skySharp</code> + 辐照度拟合 + split-sum <code>dfgApprox</code> 近似。</p></div>
</div>

<div class="summary"><h4>本章要点</h4><ul>
<li>程序化天空 = 方向重建 + 渐变 + 噪声云 + 太阳光晕；Saltline 用 2×2×2 盒子、256×256 噪声纹理、fBm 域扭曲云层，GLSL ES 3.00 与 WGSL（<code>SKY_WGSL</code>，经 <code>sceneWgsl</code> 打包 uniform）双实现。</li>
<li>云层投影：q = d.xz / (d.y + 0.10) ⊙ (0.62, 0.95)；分母加 0.10 避免地平线奇点。</li>
<li>PBR 金属度-粗糙度：F0 = mix(0.04, albedo, metallic)，GGX D + Smith V + Schlick F + PCSS 阴影；ORM 打包 R=AO/G=Rough/B=Metal；环境光用解析天空 split-sum DFG + multiscatter 近似 IBL。</li>
<li>烘焙（<code>bake.ts</code>）：全屏四边形 + MRT 写 albedo/ORM/height，readPixels 读回，normalFromHeight 用有限差分生成法线；albedo 用 sqrt 编码、height 用 16 位拆分；48 个材质共享 29 个纹理集，按 set 缓存一次。</li>
<li>表面着色器（<code>surface-shader.ts</code>）：三平面投影、屏幕导数 TBN、湿润（粗糙度/反照率/法线/雨滴）、tint 模式、宏变化、<code>u_alphaCut</code> LOD、顶点颜色变体、解析天空 IBL、阴影、雾与可切换的 ACES；WGSL 孪生用 <code>-dpdy</code> 修正 WebGPU 方向。</li>
<li>贴花（<code>decal-surface.tsx</code>）：沿法线偏移 ε 避免 z-fighting；alpha 混合 + depthTest true + depthWrite false + cull none；Canvas 2D 程序化绘制 22 种贴花 + distress 磨损；GLSL 与 <code>DECAL_WGSL</code> 双实现，<code>DecalBatch</code> 合并批量贴花。</li>
</ul></div>

`;
    },

    init: function (root) {
      // ---------------------------------------------------------------------
      // Demo 1: procedural sky (WebGL, GLSL ES 1.00)
      // ---------------------------------------------------------------------
      var skyCanvas = root.querySelector('#ch18-sky-canvas');
      var skyControlsEl = root.querySelector('#ch18-sky-controls');
      var skyReadoutEl = root.querySelector('#ch18-sky-readout');
      var skyStatusEl = root.querySelector('#ch18-sky-status');
      if (skyCanvas && skyControlsEl) {
        var skyState = {
          sunElev: 12,
          sunAzim: 0,
          cloud: 0.5,
          time: 0,
          auto: true,
          exposure: 1.0,
          tonemap: true,
          pitch: 8,
        };
        var noiseTex = null;
        var noiseLoc = null;
        var skyDemo = null;

        function skySunDir() {
          var elev = T.deg(skyState.sunElev);
          var azim = T.deg(skyState.sunAzim);
          return [
            Math.cos(elev) * Math.sin(azim),
            Math.sin(elev),
            -Math.cos(elev) * Math.cos(azim),
          ];
        }

        function updateSkyReadout() {
          if (!skyReadoutEl) return;
          var sunDir = skySunDir();
          var t = skyState.time + (skyState.auto && skyDemo ? skyDemo.time : 0);
          skyReadoutEl.innerHTML =
            '<span class="kv"><span class="k">sunDir</span><span class="v">' + T.fmtVec(sunDir, 2) + '</span></span>' +
            '<span class="kv"><span class="k">elev / azim</span><span class="v">' + T.fmt(skyState.sunElev, 0) + '° / ' + T.fmt(skyState.sunAzim, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">cloud</span><span class="v">' + T.fmt(skyState.cloud, 2) + '</span></span>' +
            '<span class="kv"><span class="k">time</span><span class="v">' + T.fmt(t, 1) + ' s</span></span>' +
            '<span class="kv"><span class="k">exposure</span><span class="v">' + T.fmt(skyState.exposure, 2) + '</span></span>' +
            '<span class="kv"><span class="k">tonemap</span><span class="v ' + (skyState.tonemap ? 'good' : 'warn') + '">' + (skyState.tonemap ? 'ACES + γ2.2' : '关闭') + '</span></span>';
        }

        function makeNoiseBytes(size) {
          var bytes = new Uint8Array(size * size * 4);
          var state = 2654435769;
          function next() {
            state ^= state << 13;
            state >>>= 0;
            state ^= state >>> 17;
            state ^= state << 5;
            state >>>= 0;
            return state / 4294967296;
          }
          for (var i = 0; i < size * size; i++) {
            bytes[i * 4] = next() * 256;
            bytes[i * 4 + 1] = next() * 256;
            bytes[i * 4 + 2] = next() * 256;
            bytes[i * 4 + 3] = 255;
          }
          return bytes;
        }

        skyDemo = T.gl.create(skyCanvas, {
          vertex: DEMO_SKY_VS,
          fragment: DEMO_SKY_FS,
          clear: [0.02, 0.03, 0.06, 1],
          autoClear: false,
          onError: function (msg) {
            if (!skyStatusEl) return;
            skyStatusEl.textContent = msg ? ('着色器错误：' + msg) : '运行中 · GLSL ES 1.00';
            skyStatusEl.style.color = msg ? '#ff6b6b' : '';
          },
          onFrame: function (gl, d, time) {
            if (!skyDemo || !skyDemo.program || !noiseTex) return;
            var t = skyState.time + (skyState.auto ? time : 0);
            d.uniform('u_res', [d.width, d.height]);
            d.uniform('u_time', t);
            d.uniform('u_pitch', T.deg(skyState.pitch));
            d.uniform('u_cloud', skyState.cloud);
            d.uniform('u_exposure', skyState.exposure);
            d.uniform('u_tonemap', skyState.tonemap ? 1 : 0);
            d.uniform('u_sunDir', skySunDir());
            d.uniform('u_sunCol', [1, 0.72, 0.42]);
            d.uniform('u_hor', [0.95, 0.55, 0.28]);
            d.uniform('u_horAway', [0.16, 0.22, 0.3]);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, noiseTex);
            gl.uniform1i(noiseLoc, 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            if (d.frame % 20 === 0) updateSkyReadout();
          },
        });

        if (!skyDemo) {
          if (skyStatusEl) {
            skyStatusEl.textContent = 'WebGL 不可用';
            skyStatusEl.style.color = '#ff6b6b';
          }
        } else if (!skyDemo.program) {
          if (skyStatusEl) {
            skyStatusEl.textContent = '天空着色器编译失败';
            skyStatusEl.style.color = '#ff6b6b';
          }
        } else {
          var gl = skyDemo.gl;
          noiseTex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, noiseTex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, makeNoiseBytes(256));
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          noiseLoc = gl.getUniformLocation(skyDemo.program, 'tNoise');

          var quadBuf = T.glBuffer(gl, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.ARRAY_BUFFER, gl.STATIC_DRAW);
          var aPos = skyDemo.attrib('a_pos');
          gl.enableVertexAttribArray(aPos);
          gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
          gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        }

        T.controls(skyControlsEl, [
          {
            type: 'slider', name: 'sunElev', label: '太阳高度角', min: -5, max: 60, step: 1, value: skyState.sunElev,
            format: function (v) { return v + '°'; },
            onInput: function (v) { skyState.sunElev = v; updateSkyReadout(); },
          },
          {
            type: 'slider', name: 'sunAzim', label: '太阳方位角', min: -180, max: 180, step: 1, value: skyState.sunAzim,
            format: function (v) { return v + '°'; },
            onInput: function (v) { skyState.sunAzim = v; updateSkyReadout(); },
          },
          {
            type: 'slider', name: 'cloud', label: '云量', min: 0, max: 1, step: 0.01, value: skyState.cloud,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { skyState.cloud = v; updateSkyReadout(); },
          },
          {
            type: 'slider', name: 'time', label: '风动时间', min: 0, max: 120, step: 1, value: skyState.time,
            format: function (v) { return T.fmt(v, 0) + ' s'; },
            onInput: function (v) { skyState.time = v; updateSkyReadout(); },
          },
          {
            type: 'slider', name: 'exposure', label: '曝光 exposure', min: 0.4, max: 2.5, step: 0.05, value: skyState.exposure,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { skyState.exposure = v; updateSkyReadout(); },
          },
          {
            type: 'slider', name: 'pitch', label: '相机俯仰', min: -5, max: 30, step: 1, value: skyState.pitch,
            format: function (v) { return v + '°'; },
            onInput: function (v) { skyState.pitch = v; updateSkyReadout(); },
          },
          {
            type: 'toggle', name: 'auto', label: '自动推进风动时间', value: skyState.auto,
            onInput: function (v) { skyState.auto = v; updateSkyReadout(); },
          },
          {
            type: 'toggle', name: 'tonemap', label: 'ACES 色调映射 + γ2.2', value: skyState.tonemap,
            onInput: function (v) { skyState.tonemap = v; updateSkyReadout(); },
          },
        ]);
        updateSkyReadout();
      }

      // ---------------------------------------------------------------------
      // Demo 2: material channels and bake visualization (Canvas2D)
      // ---------------------------------------------------------------------
      var matCanvas = root.querySelector('#ch18-mat-canvas');
      var matControlsEl = root.querySelector('#ch18-mat-controls');
      var matReadoutEl = root.querySelector('#ch18-mat-readout');
      if (matCanvas && matControlsEl) {
        var matState = { wetness: 0.35, scale: 3.0, roughness: 0.75, metallic: 0.0, sunAngle: 35 };
        var MW = 96;
        var MH = 96;
        var matOff = document.createElement('canvas');
        matOff.width = MW;
        matOff.height = MH;
        var matOffCtx = matOff.getContext('2d');
        var matImg = matOffCtx.createImageData(MW, MH);
        var heightBuf = new Float32Array(MW * MH);
        var albedoBuf = new Float32Array(MW * MH * 3);
        var roughBuf = new Float32Array(MW * MH);
        var metalBuf = new Float32Array(MW * MH);
        var aoBuf = new Float32Array(MW * MH);
        var normalBuf = new Float32Array(MW * MH * 3);
        var litBuf = new Float32Array(MW * MH * 3);

        function hash2(x, y) {
          var h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
          return h - Math.floor(h);
        }
        function vnoise(x, y) {
          var ix = Math.floor(x), iy = Math.floor(y);
          var fx = x - ix, fy = y - iy;
          var ux = fx * fx * (3 - 2 * fx);
          var uy = fy * fy * (3 - 2 * fy);
          var a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
          return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
        }
        function fbm2(x, y, oct) {
          var a = 0.5, s = 0, t = 0;
          for (var i = 0; i < oct; i++) {
            s += a * vnoise(x, y);
            t += a;
            x = x * 2.03 + 17.3;
            y = y * 2.03 + 9.1;
            a *= 0.5;
          }
          return s / t;
        }
        function smoothstep(lo, hi, x) {
          var t = T.clamp((x - lo) / (hi - lo), 0, 1);
          return t * t * (3 - 2 * t);
        }
        function aces(x) {
          x = Math.max(0, x);
          return Math.min(1, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
        }

        function computeMaterial() {
          var scale = matState.scale;
          var x, y, idx;
          for (y = 0; y < MH; y++) {
            var v = (y + 0.5) / MH;
            for (x = 0; x < MW; x++) {
              var u = (x + 0.5) / MW;
              var big = fbm2(u * scale * 2.0, v * scale * 2.0, 4);
              var mid = fbm2(u * scale * 8.0 + 3.1, v * scale * 8.0 + 7.7, 3);
              var fine = fbm2(u * scale * 32.0 + 11.3, v * scale * 32.0 + 5.9, 2);
              var pore = smoothstep(0.62, 0.78, fbm2(u * scale * 48.0 + 21.0, v * scale * 48.0 + 13.0, 2));
              var base = 0.42 + (big - 0.5) * 0.22 + (mid - 0.5) * 0.12;
              base *= 0.9 + 0.2 * fine;
              base *= 1.0 - pore * 0.45;
              idx = y * MW + x;
              albedoBuf[idx * 3] = base * 1.02;
              albedoBuf[idx * 3 + 1] = base;
              albedoBuf[idx * 3 + 2] = base * 0.96;
              var h = 0.5 + (big - 0.5) * 0.35 + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.15 - pore * 0.35;
              heightBuf[idx] = T.clamp(h, 0, 1);
              var r = matState.roughness + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.1 + pore * 0.1;
              roughBuf[idx] = T.clamp(r, 0.05, 1);
              metalBuf[idx] = T.clamp(matState.metallic + (big - 0.5) * 0.08, 0, 1);
              aoBuf[idx] = T.clamp(1.0 - pore * 0.5 - (1.0 - big) * 0.15, 0, 1);
            }
          }

          var bump = 6.0;
          for (y = 0; y < MH; y++) {
            for (x = 0; x < MW; x++) {
              var xl = (x - 1 + MW) % MW, xr = (x + 1) % MW;
              var yu = (y - 1 + MH) % MH, yd = (y + 1) % MH;
              var hL = heightBuf[y * MW + xl], hR = heightBuf[y * MW + xr];
              var hU = heightBuf[yu * MW + x], hD = heightBuf[yd * MW + x];
              var gx = (hR - hL) * 0.5 * bump;
              var gy = (hU - hD) * 0.5 * bump;
              var nx = -gx, ny = -gy, nz = 1.0;
              var len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
              nx /= len; ny /= len; nz /= len;
              idx = y * MW + x;
              normalBuf[idx * 3] = nx;
              normalBuf[idx * 3 + 1] = ny;
              normalBuf[idx * 3 + 2] = nz;
            }
          }

          var ang = T.deg(matState.sunAngle);
          var lx = Math.cos(ang) * 0.7, ly = Math.sin(ang) * 0.7, lz = 0.7;
          var ll = Math.sqrt(lx * lx + ly * ly + lz * lz) || 1;
          lx /= ll; ly /= ll; lz /= ll;
          var hx = lx, hy = ly, hz = lz + 1.0;
          var hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
          hx /= hl; hy /= hl; hz /= hl;
          var wetK = matState.wetness;

          for (y = 0; y < MH; y++) {
            for (x = 0; x < MW; x++) {
              idx = y * MW + x;
              var ar = albedoBuf[idx * 3], ag = albedoBuf[idx * 3 + 1], ab = albedoBuf[idx * 3 + 2];
              var rough = roughBuf[idx];
              var metal = metalBuf[idx];
              var nx2 = normalBuf[idx * 3], ny2 = normalBuf[idx * 3 + 1], nz2 = normalBuf[idx * 3 + 2];
              ar *= 1.0 - 0.25 * wetK;
              ag *= 1.0 - 0.25 * wetK;
              ab *= 1.0 - 0.25 * wetK;
              rough = rough + (rough * 0.35 - rough) * wetK;
              var ns = 1.0 - 0.45 * wetK;
              nx2 *= ns; ny2 *= ns;
              var nl = Math.sqrt(nx2 * nx2 + ny2 * ny2 + nz2 * nz2) || 1;
              nx2 /= nl; ny2 /= nl; nz2 /= nl;
              var ndl = Math.max(nx2 * lx + ny2 * ly + nz2 * lz, 0);
              var ndv = Math.max(nz2, 1e-4);
              var ndh = Math.max(nx2 * hx + ny2 * hy + nz2 * hz, 0);
              var vdh = Math.max(hz, 0);
              var f0r = 0.04 + (ar - 0.04) * metal;
              var f0g = 0.04 + (ag - 0.04) * metal;
              var f0b = 0.04 + (ab - 0.04) * metal;
              var dr = ar * (1 - metal), dg = ag * (1 - metal), db = ab * (1 - metal);
              var fres = Math.pow(1 - vdh, 5);
              var fr = f0r + (1 - f0r) * fres;
              var fg = f0g + (1 - f0g) * fres;
              var fb = f0b + (1 - f0b) * fres;
              var alpha = rough * rough;
              var a2 = alpha * alpha;
              var denom = ndh * ndh * (a2 - 1) + 1;
              var D = a2 / (Math.PI * denom * denom);
              var k = (rough + 1) * (rough + 1) / 8;
              var G = (ndl / (ndl * (1 - k) + k)) * (ndv / (ndv * (1 - k) + k));
              var specScale = D * G / (4 * ndv * ndl + 1e-4);
              var sunR = 1.0, sunG = 0.72, sunB = 0.42, sunI = 3.0;
              var lr = (dr / Math.PI + fr * specScale) * sunR * sunI * ndl + ar * 0.08;
              var lg = (dg / Math.PI + fg * specScale) * sunG * sunI * ndl + ag * 0.08;
              var lb = (db / Math.PI + fb * specScale) * sunB * sunI * ndl + ab * 0.08;
              litBuf[idx * 3] = lr;
              litBuf[idx * 3 + 1] = lg;
              litBuf[idx * 3 + 2] = lb;
            }
          }
        }

        function drawMaterial(ctx, w, h) {
          computeMaterial();
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);
          var pad = 12;
          var gap = 10;
          var labelH = 18;
          var cols = 3, rows = 2;
          var cellW = (w - pad * 2 - gap * (cols - 1)) / cols;
          var cellH = (h - pad * 2 - gap * (rows - 1) - labelH * rows) / rows;
          var size = Math.max(24, Math.min(cellW, cellH));
          var gridW = size * cols + gap * (cols - 1);
          var gridH = (size + labelH) * rows + gap * (rows - 1);
          var ox = (w - gridW) / 2;
          var oy = (h - gridH) / 2;
          var titles = ['Base Color', 'ORM (R/G/B)', 'Normal', 'Height', 'Roughness', 'Lit PBR'];
          var data = matImg.data;
          for (var p = 0; p < 6; p++) {
            var col = p % cols, row = Math.floor(p / cols);
            var px = ox + col * (size + gap);
            var py = oy + row * (size + labelH + gap);
            for (var y = 0; y < MH; y++) {
              for (var x = 0; x < MW; x++) {
                var idx = y * MW + x;
                var r, g, b;
                if (p === 0) {
                  r = Math.pow(T.clamp(albedoBuf[idx * 3], 0, 1), 1 / 2.2);
                  g = Math.pow(T.clamp(albedoBuf[idx * 3 + 1], 0, 1), 1 / 2.2);
                  b = Math.pow(T.clamp(albedoBuf[idx * 3 + 2], 0, 1), 1 / 2.2);
                } else if (p === 1) {
                  r = aoBuf[idx]; g = roughBuf[idx]; b = metalBuf[idx];
                } else if (p === 2) {
                  r = normalBuf[idx * 3] * 0.5 + 0.5;
                  g = normalBuf[idx * 3 + 1] * 0.5 + 0.5;
                  b = normalBuf[idx * 3 + 2] * 0.5 + 0.5;
                } else if (p === 3) {
                  r = g = b = heightBuf[idx];
                } else if (p === 4) {
                  var rr = roughBuf[idx];
                  rr = rr + (rr * 0.35 - rr) * matState.wetness;
                  r = g = b = rr;
                } else {
                  r = Math.pow(aces(litBuf[idx * 3]), 1 / 2.2);
                  g = Math.pow(aces(litBuf[idx * 3 + 1]), 1 / 2.2);
                  b = Math.pow(aces(litBuf[idx * 3 + 2]), 1 / 2.2);
                }
                var o = idx * 4;
                data[o] = Math.round(T.clamp(r, 0, 1) * 255);
                data[o + 1] = Math.round(T.clamp(g, 0, 1) * 255);
                data[o + 2] = Math.round(T.clamp(b, 0, 1) * 255);
                data[o + 3] = 255;
              }
            }
            matOffCtx.putImageData(matImg, 0, 0);
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(matOff, px, py, size, size);
            ctx.strokeStyle = 'rgba(76,201,240,0.25)';
            ctx.lineWidth = 1;
            ctx.strokeRect(px + 0.5, py + 0.5, size - 1, size - 1);
            ctx.fillStyle = '#93a4c3';
            ctx.font = (size < 80 ? 9 : 10) + 'px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.fillText(titles[p], px + size / 2, py + size + 13);
          }
        }

        function updateMatReadout() {
          if (!matReadoutEl) return;
          var effRough = matState.roughness + (matState.roughness * 0.35 - matState.roughness) * matState.wetness;
          var f0 = 0.04 + (0.42 - 0.04) * matState.metallic;
          matReadoutEl.innerHTML =
            '<span class="kv"><span class="k">wetness</span><span class="v">' + T.fmt(matState.wetness, 2) + '</span></span>' +
            '<span class="kv"><span class="k">scale</span><span class="v">' + T.fmt(matState.scale, 1) + '×</span></span>' +
            '<span class="kv"><span class="k">roughness</span><span class="v">' + T.fmt(matState.roughness, 2) + ' → ' + T.fmt(effRough, 2) + '</span></span>' +
            '<span class="kv"><span class="k">metallic</span><span class="v">' + T.fmt(matState.metallic, 2) + '</span></span>' +
            '<span class="kv"><span class="k">F0</span><span class="v">' + T.fmt(f0, 3) + '</span></span>' +
            '<span class="kv"><span class="k">光源角度</span><span class="v">' + T.fmt(matState.sunAngle, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">normal scale</span><span class="v">' + T.fmt(1 - 0.45 * matState.wetness, 2) + '</span></span>';
        }

        var matView = T.canvas2d(matCanvas, drawMaterial, { animate: false });
        T.controls(matControlsEl, [
          {
            type: 'slider', name: 'wetness', label: '湿润 wetness', min: 0, max: 1, step: 0.01, value: matState.wetness,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { matState.wetness = v; matView.redraw(); updateMatReadout(); },
          },
          {
            type: 'slider', name: 'scale', label: '纹理尺度 scale', min: 1, max: 8, step: 0.1, value: matState.scale,
            format: function (v) { return T.fmt(v, 1) + '×'; },
            onInput: function (v) { matState.scale = v; matView.redraw(); updateMatReadout(); },
          },
          {
            type: 'slider', name: 'roughness', label: '粗糙度 roughness', min: 0.05, max: 1, step: 0.01, value: matState.roughness,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { matState.roughness = v; matView.redraw(); updateMatReadout(); },
          },
          {
            type: 'slider', name: 'metallic', label: '金属度 metallic', min: 0, max: 1, step: 0.01, value: matState.metallic,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { matState.metallic = v; matView.redraw(); updateMatReadout(); },
          },
          {
            type: 'slider', name: 'sunAngle', label: '光源角度', min: -60, max: 60, step: 1, value: matState.sunAngle,
            format: function (v) { return v + '°'; },
            onInput: function (v) { matState.sunAngle = v; matView.redraw(); updateMatReadout(); },
          },
        ]);
        updateMatReadout();
      }

      // ---------------------------------------------------------------------
      // Demo 3: decal projection (Canvas2D)
      // ---------------------------------------------------------------------
      var decalCanvasEl = root.querySelector('#ch18-decal-canvas');
      var decalControlsEl = root.querySelector('#ch18-decal-controls');
      var decalReadoutEl = root.querySelector('#ch18-decal-readout');
      if (decalCanvasEl && decalControlsEl) {
        var decalState = { offset: 0.004, rotationY: 0, opacity: 0.9, blend: true };

        function makeDecalCanvas() {
          var c = document.createElement('canvas');
          c.width = 256;
          c.height = 256;
          var ctx = c.getContext('2d');
          ctx.clearRect(0, 0, 256, 256);
          ctx.beginPath();
          ctx.moveTo(128, 26);
          ctx.lineTo(232, 210);
          ctx.lineTo(24, 210);
          ctx.closePath();
          ctx.fillStyle = '#deac1e';
          ctx.fill();
          ctx.lineWidth = 14;
          ctx.lineJoin = 'round';
          ctx.strokeStyle = '#18181a';
          ctx.stroke();
          ctx.fillStyle = '#18181a';
          T.roundRect(ctx, 120, 92, 16, 68, 6);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(128, 182, 10, 0, Math.PI * 2);
          ctx.fill();
          var state = 123456789;
          function rnd() {
            state = (state * 1664525 + 1013904223) >>> 0;
            return state / 4294967296;
          }
          ctx.globalCompositeOperation = 'destination-out';
          for (var i = 0; i < 40; i++) {
            var x = rnd() * 256, y = rnd() * 256, r = 1 + rnd() * 5;
            ctx.globalAlpha = 0.4 + rnd() * 0.5;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = 'source-over';
          return c;
        }
        var decalTexCanvas = makeDecalCanvas();

        function projectDecal(lx, ly, offset, rotY, cx, cy, wallW, wallH) {
          var ca = Math.cos(rotY), sa = Math.sin(rotY);
          var wx = lx * ca;
          var wy = ly;
          var wz = offset - lx * sa;
          var persp = 3.0 / (3.0 - wz);
          var sx = cx + wx * (wallW / 2.4) * persp;
          var sy = cy - wy * (wallH / 1.6) * persp;
          return [sx, sy, wz];
        }

        function drawDecalSideView(ctx, x, y, w, h, offset, zFight) {
          ctx.save();
          ctx.fillStyle = 'rgba(10,16,32,0.85)';
          ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = 'rgba(76,201,240,0.25)';
          ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
          ctx.fillStyle = '#93a4c3';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.fillText('侧视图 · z 轴', x + 10, y + 18);
          var baseY = y + h * 0.62;
          var wallX = x + w * 0.58;
          var camX = x + w * 0.16;
          var zScale = (w * 0.32) / 0.02;
          var decalX = wallX + offset * zScale;
          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(wallX, y + h * 0.28);
          ctx.lineTo(wallX, y + h * 0.82);
          ctx.stroke();
          ctx.fillStyle = '#4cc9f0';
          ctx.font = '9px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.fillText('wall z=0', wallX, y + h * 0.92);
          ctx.strokeStyle = zFight ? '#ff6b6b' : '#ffb703';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(decalX, y + h * 0.34);
          ctx.lineTo(decalX, y + h * 0.76);
          ctx.stroke();
          ctx.fillStyle = zFight ? '#ff6b6b' : '#ffb703';
          var decalLabelRight = decalX > x + w * 0.8;
          ctx.textAlign = decalLabelRight ? 'right' : 'center';
          ctx.fillText('decal z=ε', decalLabelRight ? x + w - 4 : decalX, y + h * 0.28);
          ctx.fillStyle = '#e8eefb';
          ctx.beginPath();
          ctx.arc(camX, baseY, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#93a4c3';
          ctx.fillText('camera', camX, baseY + 16);
          ctx.strokeStyle = 'rgba(147,164,195,0.5)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(camX, baseY);
          ctx.lineTo(decalX, baseY);
          ctx.stroke();
          ctx.setLineDash([]);
          if (offset > 0.0001) {
            T.arrow(ctx, wallX, baseY - 18, decalX, baseY - 18, '#ffb703', 1.5);
            ctx.fillStyle = '#ffb703';
            ctx.textAlign = 'center';
            ctx.fillText('ε=' + T.fmt(offset, 4), (wallX + decalX) / 2, baseY - 24);
          } else {
            ctx.fillStyle = '#ff6b6b';
            ctx.textAlign = 'center';
            ctx.fillText('ε=0 → z-fighting', (wallX + decalX) / 2, baseY - 24);
          }
          ctx.restore();
        }

        function drawDecalDemo(ctx, w, h) {
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);
          var compact = w < 520;
          var mainW = compact ? w : w * 0.68;
          var mainH = compact ? h * 0.62 : h;
          var sideX = compact ? 0 : mainW;
          var sideY = compact ? mainH : 0;
          var sideW = compact ? w : w - mainW;
          var sideH = compact ? h - mainH : h;
          var margin = Math.min(mainW, mainH) * 0.12;
          var wallX0 = margin, wallY0 = margin, wallX1 = mainW - margin, wallY1 = mainH - margin;
          var wallW = wallX1 - wallX0, wallH = wallY1 - wallY0;
          var cx = (wallX0 + wallX1) / 2, cy = (wallY0 + wallY1) / 2;

          var grad = ctx.createLinearGradient(wallX0, wallY0, wallX1, wallY1);
          grad.addColorStop(0, '#2a2f3a');
          grad.addColorStop(1, '#1c2029');
          ctx.fillStyle = grad;
          ctx.fillRect(wallX0, wallY0, wallW, wallH);
          ctx.strokeStyle = 'rgba(147,164,195,0.12)';
          ctx.lineWidth = 1;
          for (var gx = wallX0; gx <= wallX1; gx += wallW / 8) {
            ctx.beginPath(); ctx.moveTo(gx, wallY0); ctx.lineTo(gx, wallY1); ctx.stroke();
          }
          for (var gy = wallY0; gy <= wallY1; gy += wallH / 6) {
            ctx.beginPath(); ctx.moveTo(wallX0, gy); ctx.lineTo(wallX1, gy); ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(76,201,240,0.35)';
          ctx.strokeRect(wallX0 + 0.5, wallY0 + 0.5, wallW - 1, wallH - 1);

          var half = 0.45;
          var rot = T.deg(decalState.rotationY);
          var offset = decalState.offset;
          var zFight = offset < 0.0008;

          if (!decalState.blend) {
            var corners = [
              projectDecal(-half, -half, offset, rot, cx, cy, wallW, wallH),
              projectDecal(half, -half, offset, rot, cx, cy, wallW, wallH),
              projectDecal(half, half, offset, rot, cx, cy, wallW, wallH),
              projectDecal(-half, half, offset, rot, cx, cy, wallW, wallH),
            ];
            ctx.beginPath();
            ctx.moveTo(corners[0][0], corners[0][1]);
            for (var ci = 1; ci < 4; ci++) ctx.lineTo(corners[ci][0], corners[ci][1]);
            ctx.closePath();
            ctx.fillStyle = '#000';
            ctx.fill();
          }

          var N = 8;
          ctx.save();
          ctx.globalAlpha = decalState.blend ? decalState.opacity : 1;
          for (var j = 0; j < N; j++) {
            for (var i = 0; i < N; i++) {
              var lx0 = -half + (i / N) * half * 2;
              var lx1 = -half + ((i + 1) / N) * half * 2;
              var ly0 = -half + (j / N) * half * 2;
              var ly1 = -half + ((j + 1) / N) * half * 2;
              var p00 = projectDecal(lx0, ly0, offset, rot, cx, cy, wallW, wallH);
              var p10 = projectDecal(lx1, ly0, offset, rot, cx, cy, wallW, wallH);
              var p01 = projectDecal(lx0, ly1, offset, rot, cx, cy, wallW, wallH);
              var p11 = projectDecal(lx1, ly1, offset, rot, cx, cy, wallW, wallH);
              var zc = (p00[2] + p10[2] + p01[2] + p11[2]) / 4;
              if (zc < 0) continue;
              var sx = (i / N) * 256, sy = (j / N) * 256, sw = 256 / N, sh = 256 / N;
              var a = p10[0] - p00[0], b = p10[1] - p00[1];
              var c = p01[0] - p00[0], d = p01[1] - p00[1];
              ctx.save();
              ctx.transform(a, b, c, d, p00[0], p00[1]);
              ctx.drawImage(decalTexCanvas, sx, sy, sw, sh, -0.02, -0.02, 1.04, 1.04);
              ctx.restore();
            }
          }
          ctx.restore();

          if (zFight) {
            var corners2 = [
              projectDecal(-half, -half, offset, rot, cx, cy, wallW, wallH),
              projectDecal(half, -half, offset, rot, cx, cy, wallW, wallH),
              projectDecal(half, half, offset, rot, cx, cy, wallW, wallH),
              projectDecal(-half, half, offset, rot, cx, cy, wallW, wallH),
            ];
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(corners2[0][0], corners2[0][1]);
            for (var cj = 1; cj < 4; cj++) ctx.lineTo(corners2[cj][0], corners2[cj][1]);
            ctx.closePath();
            ctx.clip();
            var cell = 6;
            for (var yy = wallY0; yy < wallY1; yy += cell) {
              for (var xx = wallX0; xx < wallX1; xx += cell) {
                if (((Math.floor(xx / cell) + Math.floor(yy / cell)) & 1) === 0) {
                  ctx.fillStyle = 'rgba(42,47,58,0.85)';
                  ctx.fillRect(xx, yy, cell, cell);
                }
              }
            }
            ctx.restore();
          }

          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          var badge = zFight ? 'z-fighting!' : 'depth OK';
          ctx.fillStyle = 'rgba(6,10,20,0.85)';
          T.roundRect(ctx, wallX0 + 8, wallY0 + 8, 96, 20, 6);
          ctx.fill();
          ctx.fillStyle = zFight ? '#ff6b6b' : '#3ddc97';
          ctx.fillText(badge, wallX0 + 16, wallY0 + 22);

          drawDecalSideView(ctx, sideX, sideY, sideW, sideH, offset, zFight);
        }

        function updateDecalReadout() {
          if (!decalReadoutEl) return;
          var zFight = decalState.offset < 0.0008;
          decalReadoutEl.innerHTML =
            '<span class="kv"><span class="k">offset ε</span><span class="v ' + (zFight ? 'bad' : 'good') + '">' + T.fmt(decalState.offset, 4) + '</span></span>' +
            '<span class="kv"><span class="k">rotationY</span><span class="v">' + T.fmt(decalState.rotationY, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">opacity</span><span class="v">' + T.fmt(decalState.opacity, 2) + '</span></span>' +
            '<span class="kv"><span class="k">blend</span><span class="v">' + (decalState.blend ? 'normal (SRC_ALPHA, ONE_MINUS_SRC_ALPHA)' : '关闭（不透明）') + '</span></span>' +
            '<span class="kv"><span class="k">depthWrite</span><span class="v">false</span></span>' +
            '<span class="kv"><span class="k">depthTest</span><span class="v">true</span></span>' +
            '<span class="kv"><span class="k">状态</span><span class="v ' + (zFight ? 'bad' : 'good') + '">' + (zFight ? 'z-fighting' : '正常') + '</span></span>';
        }

        var decalView = T.canvas2d(decalCanvasEl, drawDecalDemo, { animate: false });
        T.controls(decalControlsEl, [
          {
            type: 'slider', name: 'offset', label: '法线偏移 ε', min: 0, max: 0.02, step: 0.0005, value: decalState.offset,
            format: function (v) { return T.fmt(v, 4); },
            onInput: function (v) { decalState.offset = v; decalView.redraw(); updateDecalReadout(); },
          },
          {
            type: 'slider', name: 'rotationY', label: '绕 Y 旋转', min: -60, max: 60, step: 1, value: decalState.rotationY,
            format: function (v) { return v + '°'; },
            onInput: function (v) { decalState.rotationY = v; decalView.redraw(); updateDecalReadout(); },
          },
          {
            type: 'slider', name: 'opacity', label: '不透明度 opacity', min: 0, max: 1, step: 0.01, value: decalState.opacity,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { decalState.opacity = v; decalView.redraw(); updateDecalReadout(); },
          },
          {
            type: 'toggle', name: 'blend', label: 'Alpha 混合', value: decalState.blend,
            onInput: function (v) { decalState.blend = v; decalView.redraw(); updateDecalReadout(); },
          },
        ]);
        updateDecalReadout();
      }

      // ---------------------------------------------------------------------
      // Demo 4: ray direction reconstruction + horizon gradient (Canvas2D)
      // ---------------------------------------------------------------------
      var rayCanvas = root.querySelector('#ch18-ray-canvas');
      var rayControlsEl = root.querySelector('#ch18-ray-controls');
      var rayReadoutEl = root.querySelector('#ch18-ray-readout');
      var rayStatusEl = root.querySelector('#ch18-ray-status');
      if (rayCanvas && rayControlsEl) {
        var rayState = {
          yaw: 0,
          pitch: 8,
          sunAzim: 0,
          sunElev: 12,
          fov: 70,
          auto: true,
          tonemap: true,
        };
        var RAY_W = 128, RAY_H = 80;
        var rayOff = document.createElement('canvas');
        rayOff.width = RAY_W;
        rayOff.height = RAY_H;
        var rayOffCtx = rayOff.getContext('2d');
        var rayImg = rayOffCtx.createImageData(RAY_W, RAY_H);

        function raySunDir() {
          var elev = T.deg(rayState.sunElev);
          var azim = T.deg(rayState.sunAzim);
          return [
            Math.cos(elev) * Math.sin(azim),
            Math.sin(elev),
            -Math.cos(elev) * Math.cos(azim),
          ];
        }

        function rayHorizonColor(d, sunDir) {
          var dxz = Math.hypot(d[0], d[2]) || 1e-5;
          var sxz = Math.hypot(sunDir[0], sunDir[2]) || 1e-5;
          var ts = T.clamp(((d[0] / dxz) * (sunDir[0] / sxz) + (d[2] / dxz) * (sunDir[2] / sxz)) * 0.5 + 0.5, 0, 1);
          var away = [0.16, 0.22, 0.30];
          var hor = [0.95, 0.55, 0.28];
          var c = [
            ch18Mix(away[0], away[0] * 1.25 + 0.05, ch18Smoothstep(0.2, 0.75, ts)),
            ch18Mix(away[1], away[1] * 1.25 + 0.03, ch18Smoothstep(0.2, 0.75, ts)),
            ch18Mix(away[2], away[2] * 1.25 + 0.02, ch18Smoothstep(0.2, 0.75, ts)),
          ];
          var t6 = Math.pow(ts, 6);
          c = [ch18Mix(c[0], hor[0] * 1.9, t6), ch18Mix(c[1], hor[1] * 1.55, t6), ch18Mix(c[2], hor[2] * 1.2, t6)];
          var t34 = Math.pow(ts, 34);
          c = [ch18Mix(c[0], 1.0 * 3.4, t34), ch18Mix(c[1], 0.60 * 3.4, t34), ch18Mix(c[2], 0.24 * 3.4, t34)];
          return { color: c, ts: ts };
        }

        function raySkyColor(d, sunDir) {
          var h = Math.max(d[1], 0);
          var mu = d[0] * sunDir[0] + d[1] * sunDir[1] + d[2] * sunDir[2];
          var s = Math.max(mu, 0);
          var hc = rayHorizonColor(d, sunDir);
          var ts = hc.ts;
          var mid = [
            ch18Mix(0.15, 0.72, Math.pow(ts, 3)),
            ch18Mix(0.24, 0.50, Math.pow(ts, 3)),
            ch18Mix(0.36, 0.34, Math.pow(ts, 3)),
          ];
          var k1 = ch18Smoothstep(0, 0.17, h);
          var c = [ch18Mix(hc.color[0], mid[0], k1), ch18Mix(hc.color[1], mid[1], k1), ch18Mix(hc.color[2], mid[2], k1)];
          var k2 = ch18Smoothstep(0.10, 0.5, h);
          c = [ch18Mix(c[0], 0.085, k2), ch18Mix(c[1], 0.145, k2), ch18Mix(c[2], 0.24, k2)];
          var sunCol = [1, 0.72, 0.42];
          var aure = Math.pow(s, 8) * 0.14 + Math.pow(s, 64) * 0.55 + Math.pow(s, 600) * 2.2 + Math.pow(s, 6000) * 14;
          c = [c[0] + sunCol[0] * 1.0 * aure, c[1] + sunCol[1] * 0.86 * aure, c[2] + sunCol[2] * 0.68 * aure];
          if (d[1] < 0) {
            var t = T.clamp(-d[1] * 5, 0, 1);
            var low = [0.16 * 0.42, 0.22 * 0.42, 0.30 * 0.42];
            var glow = 0.55 * Math.pow(ts, 6) * Math.exp(d[1] * 7);
            low = [low[0] + 0.95 * glow, low[1] + 0.55 * glow, low[2] + 0.28 * glow];
            var below = [
              hc.color[0] + sunCol[0] * Math.pow(s, 48) * 1.5,
              hc.color[1] + sunCol[1] * Math.pow(s, 48) * 1.5,
              hc.color[2] + sunCol[2] * Math.pow(s, 48) * 1.5,
            ];
            var k3 = ch18Smoothstep(0, 1, t);
            c = [ch18Mix(below[0], low[0], k3), ch18Mix(below[1], low[1], k3), ch18Mix(below[2], low[2], k3)];
          }
          if (rayState.tonemap) {
            c = [Math.pow(ch18Aces(c[0]), 1 / 2.2), Math.pow(ch18Aces(c[1]), 1 / 2.2), Math.pow(ch18Aces(c[2]), 1 / 2.2)];
          } else {
            c = [T.clamp(c[0], 0, 1), T.clamp(c[1], 0, 1), T.clamp(c[2], 0, 1)];
          }
          return c;
        }

        function rayCenterDir() {
          var yaw = T.deg(rayState.yaw), pitch = T.deg(rayState.pitch);
          var cp = Math.cos(pitch), sp = Math.sin(pitch);
          var cy = Math.cos(yaw), sy = Math.sin(yaw);
          var x = 0, y = 0, z = -1;
          var y1 = y * cp - z * sp;
          var z1 = y * sp + z * cp;
          return [x * cy + z1 * sy, y1, -x * sy + z1 * cy];
        }

        function projectSunDir(d, yawDeg, pitchDeg, aspect, fovDeg) {
          var yw = T.deg(yawDeg), pt = T.deg(pitchDeg);
          var cY = Math.cos(yw), sY = Math.sin(yw);
          var cP = Math.cos(pt), sP = Math.sin(pt);
          var x1 = d[0] * cY - d[2] * sY;
          var z1 = d[0] * sY + d[2] * cY;
          var y2 = d[1] * cP + z1 * sP;
          var z2 = -d[1] * sP + z1 * cP;
          if (z2 >= -1e-4) return null;
          var th = Math.tan(T.deg(fovDeg) / 2);
          return [(x1 / -z2) / (aspect * th), (y2 / -z2) / th];
        }

        function drawWrapped(ctx, text, x, y, maxWidth, lineHeight) {
          var line = '';
          var yy = y;
          for (var i = 0; i < text.length; i++) {
            var next = line + text[i];
            if (line && ctx.measureText(next).width > maxWidth) {
              ctx.fillText(line, x, yy);
              yy += lineHeight;
              line = text[i];
            } else {
              line = next;
            }
          }
          if (line) {
            ctx.fillText(line, x, yy);
            yy += lineHeight;
          }
          return yy;
        }

        function updateRayReadout() {
          if (!rayReadoutEl) return;
          var sunDir = raySunDir();
          var d = rayCenterDir();
          var hc = rayHorizonColor(d, sunDir);
          var hex = '#' + [hc.color[0], hc.color[1], hc.color[2]].map(function (v) {
            return ('0' + Math.round(T.clamp(v, 0, 1) * 255).toString(16)).slice(-2);
          }).join('');
          rayReadoutEl.innerHTML =
            '<span class="kv"><span class="k">中心视线 d</span><span class="v">' + T.fmtVec(d, 2) + '</span></span>' +
            '<span class="kv"><span class="k">sunDir</span><span class="v">' + T.fmtVec(sunDir, 2) + '</span></span>' +
            '<span class="kv"><span class="k">ts（朝向太阳）</span><span class="v">' + T.fmt(hc.ts, 3) + '</span></span>' +
            '<span class="kv"><span class="k">horizonColor</span><span class="v">' + hex + '</span></span>' +
            '<span class="kv"><span class="k">yaw / pitch</span><span class="v">' + T.fmt(rayState.yaw, 0) + '° / ' + T.fmt(rayState.pitch, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">fov</span><span class="v">' + T.fmt(rayState.fov, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">太阳高度</span><span class="v">' + T.fmt(rayState.sunElev, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">tonemap</span><span class="v ' + (rayState.tonemap ? 'good' : 'warn') + '">' + (rayState.tonemap ? 'ACES + γ2.2' : '关闭') + '</span></span>' +
            '<span class="kv"><span class="k">自动旋转</span><span class="v ' + (rayState.auto ? 'good' : '') + '">' + (rayState.auto ? '开' : '关') + '</span></span>';
        }

        var rayView = T.canvas2d(rayCanvas, function (ctx, w, h, time, dt) {
          if (w < 10 || h < 10) return;
          if (rayState.auto) {
            rayState.yaw += dt * 14;
            if (rayState.yaw > 180) rayState.yaw -= 360;
            if (rayControls) rayControls.set('yaw', Math.round(rayState.yaw));
          }
          var compact = w < 560;
          var pad = 12;
          var mainW = compact ? w - pad * 2 : (w - pad * 3) * 0.62;
          var mainH = compact ? (h - pad * 3) * 0.40 : h - pad * 2;
          var mainX = pad;
          var mainY = pad;
          var sideX = compact ? pad : mainX + mainW + pad;
          var sideY = compact ? mainY + mainH + pad : pad;
          var sideW = compact ? w - pad * 2 : w - sideX - pad;
          var sideH = compact ? h - sideY - pad : h - pad * 2;

          var sunDir = raySunDir();
          var yaw = T.deg(rayState.yaw), pitch = T.deg(rayState.pitch);
          var cp = Math.cos(pitch), sp = Math.sin(pitch);
          var cy = Math.cos(yaw), sy = Math.sin(yaw);
          var aspect = mainH > 0 ? mainW / mainH : RAY_W / RAY_H;
          var tanHalf = Math.tan(T.deg(rayState.fov) / 2);
          var data = rayImg.data;
          for (var py = 0; py < RAY_H; py++) {
            var ndcY = 1 - ((py + 0.5) / RAY_H) * 2;
            for (var px = 0; px < RAY_W; px++) {
              var ndcX = ((px + 0.5) / RAY_W) * 2 - 1;
              var rx = ndcX * aspect * tanHalf;
              var ry = ndcY * tanHalf;
              var rz = -1;
              var y1 = ry * cp - rz * sp;
              var z1 = ry * sp + rz * cp;
              var dx = rx * cy + z1 * sy;
              var dy = y1;
              var dz = -rx * sy + z1 * cy;
              var len = Math.hypot(dx, dy, dz) || 1;
              var col = raySkyColor([dx / len, dy / len, dz / len], sunDir);
              var o = (py * RAY_W + px) * 4;
              data[o] = Math.round(T.clamp(col[0], 0, 1) * 255);
              data[o + 1] = Math.round(T.clamp(col[1], 0, 1) * 255);
              data[o + 2] = Math.round(T.clamp(col[2], 0, 1) * 255);
              data[o + 3] = 255;
            }
          }
          rayOffCtx.putImageData(rayImg, 0, 0);

          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);

          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(rayOff, mainX, mainY, mainW, mainH);
          ctx.strokeStyle = 'rgba(76,201,240,0.35)';
          ctx.lineWidth = 1;
          ctx.strokeRect(mainX + 0.5, mainY + 0.5, mainW - 1, mainH - 1);

          // Horizon line and sun marker.
          var horizonY = mainY + mainH / 2 + (Math.tan(pitch) / tanHalf) * (mainH / 2);
          if (horizonY > mainY && horizonY < mainY + mainH) {
            ctx.strokeStyle = 'rgba(76,201,240,0.55)';
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(mainX, horizonY);
            ctx.lineTo(mainX + mainW, horizonY);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = '#4cc9f0';
            ctx.font = '9px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.fillText('horizon d.y=0', mainX + 6, horizonY - 5);
          }
          var sunProj = projectSunDir(sunDir, rayState.yaw, rayState.pitch, aspect, rayState.fov);
          if (sunProj && Math.abs(sunProj[0]) <= 1 && Math.abs(sunProj[1]) <= 1) {
            var sunX = mainX + mainW / 2 + sunProj[0] * (mainW / 2);
            var sunY = mainY + mainH / 2 - sunProj[1] * (mainH / 2);
            ctx.strokeStyle = '#ffb703';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(sunX, sunY, 8, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(sunX - 12, sunY); ctx.lineTo(sunX + 12, sunY);
            ctx.moveTo(sunX, sunY - 12); ctx.lineTo(sunX, sunY + 12);
            ctx.stroke();
          }
          // Center crosshair.
          ctx.strokeStyle = 'rgba(232,238,251,0.7)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(mainX + mainW / 2 - 6, mainY + mainH / 2);
          ctx.lineTo(mainX + mainW / 2 + 6, mainY + mainH / 2);
          ctx.moveTo(mainX + mainW / 2, mainY + mainH / 2 - 6);
          ctx.lineTo(mainX + mainW / 2, mainY + mainH / 2 + 6);
          ctx.stroke();

          // Right panel: horizon color across azimuth.
          ctx.fillStyle = 'rgba(10,16,32,0.85)';
          ctx.fillRect(sideX, sideY, sideW, sideH);
          ctx.strokeStyle = 'rgba(76,201,240,0.25)';
          ctx.strokeRect(sideX + 0.5, sideY + 0.5, sideW - 1, sideH - 1);
          ctx.fillStyle = '#93a4c3';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.fillText('horizonColor 随方位角（-180°..180°）', sideX + 10, sideY + 18);
          var stripX = sideX + 10;
          var stripY = sideY + (compact ? 26 : 30);
          var stripW = Math.max(20, sideW - 20);
          var stripH = Math.max(18, Math.min(46, sideH * (compact ? 0.2 : 0.22)));
          for (var sx = 0; sx < stripW; sx++) {
            var az = T.deg(-180 + (sx / stripW) * 360);
            var hd = [Math.sin(az), 0, -Math.cos(az)];
            var hc = rayHorizonColor(hd, sunDir);
            ctx.fillStyle = ch18Rgb(hc.color[0], hc.color[1], hc.color[2]);
            ctx.fillRect(stripX + sx, stripY, 1, stripH);
          }
          ctx.strokeStyle = 'rgba(147,164,195,0.35)';
          ctx.strokeRect(stripX + 0.5, stripY + 0.5, stripW - 1, stripH - 1);
          var markerX = stripX + ((180 - rayState.yaw) / 360) * stripW;
          ctx.strokeStyle = '#e8eefb';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(markerX, stripY - 4);
          ctx.lineTo(markerX, stripY + stripH + 4);
          ctx.stroke();
          ctx.fillStyle = '#e8eefb';
          ctx.font = '9px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.fillText('yaw ' + T.fmt(rayState.yaw, 0) + '°', markerX, stripY + stripH + 16);

          // ts bar for the center ray.
          var center = rayCenterDir();
          var centerHc = rayHorizonColor(center, sunDir);
          var barY = stripY + stripH + (compact ? 22 : 30);
          var barH = Math.max(10, Math.min(18, sideH - (barY - sideY) - (compact ? 30 : 34)));
          ctx.fillStyle = 'rgba(147,164,195,0.12)';
          ctx.fillRect(stripX, barY, stripW, barH);
          ctx.fillStyle = '#ffb703';
          ctx.fillRect(stripX, barY, stripW * centerHc.ts, barH);
          ctx.fillStyle = '#93a4c3';
          ctx.textAlign = 'left';
          ctx.font = (compact ? 8 : 10) + 'px ui-monospace, Menlo, monospace';
          var textLineH = compact ? 10 : 13;
          var textY = drawWrapped(ctx, 'ts = ' + T.fmt(centerHc.ts, 3) + '（0 背向太阳 → 1 朝向太阳）', stripX, barY + barH + 14, stripW, textLineH);
          ctx.fillStyle = '#6b7c9c';
          textY = drawWrapped(ctx, 'd = normalize(ndc.x·aspect·tan(fov/2), ndc.y·tan(fov/2), −1)', stripX, textY + 2, stripW, textLineH);
          if (!compact) drawWrapped(ctx, '再乘 R_yaw · R_pitch 得到世界方向', stripX, textY + 2, stripW, textLineH);

          if (rayStatusEl) rayStatusEl.textContent = rayState.auto ? '自动旋转中' : '手动控制';
          if (rayView && Math.floor(time * 10) % 3 === 0) updateRayReadout();
        }, { animate: true });

        var rayControls = T.controls(rayControlsEl, [
          {
            type: 'slider', name: 'yaw', label: '相机 yaw', min: -180, max: 180, step: 1, value: rayState.yaw,
            format: function (v) { return v + '°'; },
            onInput: function (v) { rayState.yaw = v; updateRayReadout(); },
          },
          {
            type: 'slider', name: 'pitch', label: '相机 pitch', min: -30, max: 30, step: 1, value: rayState.pitch,
            format: function (v) { return v + '°'; },
            onInput: function (v) { rayState.pitch = v; updateRayReadout(); },
          },
          {
            type: 'slider', name: 'sunAzim', label: '太阳方位角', min: -180, max: 180, step: 1, value: rayState.sunAzim,
            format: function (v) { return v + '°'; },
            onInput: function (v) { rayState.sunAzim = v; updateRayReadout(); },
          },
          {
            type: 'slider', name: 'sunElev', label: '太阳高度角', min: -5, max: 60, step: 1, value: rayState.sunElev,
            format: function (v) { return v + '°'; },
            onInput: function (v) { rayState.sunElev = v; updateRayReadout(); },
          },
          {
            type: 'slider', name: 'fov', label: '视场角 fov', min: 40, max: 100, step: 1, value: rayState.fov,
            format: function (v) { return v + '°'; },
            onInput: function (v) { rayState.fov = v; updateRayReadout(); },
          },
          {
            type: 'toggle', name: 'auto', label: '自动旋转 yaw', value: rayState.auto,
            onInput: function (v) { rayState.auto = v; updateRayReadout(); },
          },
          {
            type: 'toggle', name: 'tonemap', label: 'ACES 色调映射 + γ2.2', value: rayState.tonemap,
            onInput: function (v) { rayState.tonemap = v; updateRayReadout(); },
          },
        ]);
        updateRayReadout();
      }

      // ---------------------------------------------------------------------
      // Demo 5: fBm octave animation (Canvas2D)
      // ---------------------------------------------------------------------
      var fbmCanvas = root.querySelector('#ch18-fbm-canvas');
      var fbmControlsEl = root.querySelector('#ch18-fbm-controls');
      var fbmReadoutEl = root.querySelector('#ch18-fbm-readout');
      var fbmStatusEl = root.querySelector('#ch18-fbm-status');
      if (fbmCanvas && fbmControlsEl) {
        var fbmState = { octaves: 5, lacunarity: 2.0, gain: 0.5, freq: 2.0, warp: false, auto: true };
        var FBM_TILE = 40;
        var fbmOff = document.createElement('canvas');
        fbmOff.width = FBM_TILE;
        fbmOff.height = FBM_TILE;
        var fbmOffCtx = fbmOff.getContext('2d');
        var fbmImg = fbmOffCtx.createImageData(FBM_TILE, FBM_TILE);
        var fbmFinalOff = document.createElement('canvas');
        fbmFinalOff.width = 64;
        fbmFinalOff.height = 64;
        var fbmFinalCtx = fbmFinalOff.getContext('2d');
        var fbmFinalImg = fbmFinalCtx.createImageData(64, 64);
        var fbmStats = { min: 1, max: 0, sum: 0 };

        function fbmSample(u, v, oct, lac, gain, freq, warp, offset) {
          var x = u * freq + offset;
          var y = v * freq + offset * 0.6;
          if (warp) {
            var w = ch18Fbm(x * 0.45 + 7.1, y * 0.45 + 3.3, 3, 2, 0.5);
            x += (w - 0.5) * 1.3;
            y += (w - 0.5) * 1.3;
          }
          return ch18Fbm(x, y, oct, lac, gain);
        }

        function updateFbmReadout() {
          if (!fbmReadoutEl) return;
          var sum = 0, a = 0.5;
          for (var i = 0; i < fbmState.octaves; i++) { sum += a; a *= fbmState.gain; }
          fbmReadoutEl.innerHTML =
            '<span class="kv"><span class="k">octaves</span><span class="v">' + fbmState.octaves + '</span></span>' +
            '<span class="kv"><span class="k">lacunarity</span><span class="v">' + T.fmt(fbmState.lacunarity, 2) + '</span></span>' +
            '<span class="kv"><span class="k">gain</span><span class="v">' + T.fmt(fbmState.gain, 2) + '</span></span>' +
            '<span class="kv"><span class="k">base freq</span><span class="v">' + T.fmt(fbmState.freq, 1) + '</span></span>' +
            '<span class="kv"><span class="k">Σ a<sub>i</sub></span><span class="v">' + T.fmt(sum, 4) + '</span></span>' +
            '<span class="kv"><span class="k">归一化</span><span class="v">÷ ' + T.fmt(sum, 4) + '</span></span>' +
            '<span class="kv"><span class="k">min / max</span><span class="v">' + T.fmt(fbmStats.min, 3) + ' / ' + T.fmt(fbmStats.max, 3) + '</span></span>' +
            '<span class="kv"><span class="k">domain warp</span><span class="v ' + (fbmState.warp ? 'good' : '') + '">' + (fbmState.warp ? '开' : '关') + '</span></span>' +
            '<span class="kv"><span class="k">自动风动</span><span class="v ' + (fbmState.auto ? 'good' : '') + '">' + (fbmState.auto ? '开' : '关') + '</span></span>';
        }

        var fbmView = T.canvas2d(fbmCanvas, function (ctx, w, h, time) {
          if (w < 10 || h < 10) return;
          var offset = fbmState.auto ? time * 0.35 : 0;
          var oct = fbmState.octaves;
          var lac = fbmState.lacunarity;
          var gain = fbmState.gain;
          var freq = fbmState.freq;
          var warp = fbmState.warp;

          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);
          var compact = w < 560;
          var pad = 12;
          var topH = compact ? h * 0.50 : h * 0.46;
          var cols = compact ? Math.min(3, oct) : oct;
          var rows = Math.ceil(oct / cols);
          var gap = 8;
          var cellW = (w - pad * 2 - gap * (cols - 1)) / cols;
          var cellH = (topH - pad - gap * (rows - 1)) / rows;
          var tileSize = Math.max(20, Math.min(cellW, cellH - 24));

          // Octave tiles.
          for (var i = 0; i < oct; i++) {
            var col = i % cols, row = Math.floor(i / cols);
            var tx = pad + col * (cellW + gap);
            var ty = pad + row * (cellH + gap);
            var f = freq * Math.pow(lac, i);
            var amp = 0.5 * Math.pow(gain, i);
            var data = fbmImg.data;
            for (var y = 0; y < FBM_TILE; y++) {
              for (var x = 0; x < FBM_TILE; x++) {
                var u = (x + 0.5) / FBM_TILE;
                var v = (y + 0.5) / FBM_TILE;
                var n = ch18Vnoise(u * f + offset, v * f + offset * 0.6);
                var val = Math.round(T.clamp(n, 0, 1) * 255);
                var o = (y * FBM_TILE + x) * 4;
                data[o] = val; data[o + 1] = val; data[o + 2] = val; data[o + 3] = 255;
              }
            }
            fbmOffCtx.putImageData(fbmImg, 0, 0);
            ctx.imageSmoothingEnabled = true;
            ctx.drawImage(fbmOff, tx, ty, tileSize, tileSize);
            ctx.strokeStyle = 'rgba(76,201,240,0.25)';
            ctx.strokeRect(tx + 0.5, ty + 0.5, tileSize - 1, tileSize - 1);
            ctx.fillStyle = '#93a4c3';
            ctx.font = '9px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.fillText('oct ' + (i + 1) + ' · f=' + T.fmt(f, 1), tx, ty + tileSize + 12);
            ctx.fillText('a=' + T.fmt(amp, 3), tx, ty + tileSize + 22);
          }

          // Final fBm image.
          var finalSize = Math.max(48, Math.min(compact ? w * 0.42 : w * 0.28, h - topH - pad * 2 - 18));
          var fx = pad;
          var fy = topH + pad;
          var minV = 1, maxV = 0;
          var fdata = fbmFinalImg.data;
          for (var fy2 = 0; fy2 < 64; fy2++) {
            for (var fx2 = 0; fx2 < 64; fx2++) {
              var fu = (fx2 + 0.5) / 64;
              var fv = (fy2 + 0.5) / 64;
              var val2 = fbmSample(fu, fv, oct, lac, gain, freq, warp, offset);
              if (val2 < minV) minV = val2;
              if (val2 > maxV) maxV = val2;
              var g = Math.round(T.clamp(val2, 0, 1) * 255);
              var fo = (fy2 * 64 + fx2) * 4;
              fdata[fo] = g; fdata[fo + 1] = g; fdata[fo + 2] = g; fdata[fo + 3] = 255;
            }
          }
          fbmStats.min = minV; fbmStats.max = maxV;
          fbmFinalCtx.putImageData(fbmFinalImg, 0, 0);
          ctx.drawImage(fbmFinalOff, fx, fy, finalSize, finalSize);
          ctx.strokeStyle = 'rgba(255,183,3,0.45)';
          ctx.strokeRect(fx + 0.5, fy + 0.5, finalSize - 1, finalSize - 1);
          ctx.fillStyle = '#ffb703';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.fillText('fBm 总和（归一化）', fx, fy + finalSize + 14);

          // 1D profile: each octave + sum.
          var gx = fx + finalSize + pad;
          var gw = Math.max(40, w - gx - pad);
          var gh = Math.max(40, h - fy - pad - 18);
          ctx.fillStyle = 'rgba(10,16,32,0.85)';
          ctx.fillRect(gx, fy, gw, gh);
          ctx.strokeStyle = 'rgba(76,201,240,0.25)';
          ctx.strokeRect(gx + 0.5, fy + 0.5, gw - 1, gh - 1);
          ctx.fillStyle = '#93a4c3';
          ctx.font = '9px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.fillText('1D 剖面：每层曲线 + 总和', gx + 8, fy + 14);
          var colors = ['#4cc9f0', '#7c5cff', '#3ddc97', '#ffb703', '#f472b6', '#ff6b6b'];
          var samples = 64;
          for (var oi = 0; oi < oct; oi++) {
            var of = freq * Math.pow(lac, oi);
            var oa = 0.5 * Math.pow(gain, oi);
            ctx.strokeStyle = colors[oi % colors.length];
            ctx.globalAlpha = 0.55;
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (var si = 0; si < samples; si++) {
              var su = si / (samples - 1);
              var sv = ch18Vnoise(su * of + offset, 0.5 * of + offset * 0.6);
              var px = gx + 8 + su * (gw - 16);
              var py = fy + 24 + (1 - sv) * (gh - 36);
              if (si === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
          ctx.strokeStyle = '#e8eefb';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          for (var sj = 0; sj < samples; sj++) {
            var tu = sj / (samples - 1);
            var tv = fbmSample(tu, 0.5, oct, lac, gain, freq, warp, offset);
            var qx = gx + 8 + tu * (gw - 16);
            var qy = fy + 24 + (1 - tv) * (gh - 36);
            if (sj === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
          }
          ctx.stroke();

          if (fbmStatusEl) fbmStatusEl.textContent = fbmState.auto ? '风动偏移中' : '静态';
          if (fbmView && Math.floor(time * 10) % 4 === 0) updateFbmReadout();
        }, { animate: true });

        var fbmControls = T.controls(fbmControlsEl, [
          {
            type: 'slider', name: 'octaves', label: '八度数 octaves', min: 1, max: 6, step: 1, value: fbmState.octaves,
            format: function (v) { return String(v); },
            onInput: function (v) { fbmState.octaves = v; updateFbmReadout(); },
          },
          {
            type: 'slider', name: 'lacunarity', label: '频率倍增 lacunarity', min: 1.5, max: 3, step: 0.05, value: fbmState.lacunarity,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { fbmState.lacunarity = v; updateFbmReadout(); },
          },
          {
            type: 'slider', name: 'gain', label: '振幅衰减 gain', min: 0.25, max: 0.75, step: 0.01, value: fbmState.gain,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { fbmState.gain = v; updateFbmReadout(); },
          },
          {
            type: 'slider', name: 'freq', label: '基础频率', min: 1, max: 6, step: 0.5, value: fbmState.freq,
            format: function (v) { return T.fmt(v, 1); },
            onInput: function (v) { fbmState.freq = v; updateFbmReadout(); },
          },
          {
            type: 'toggle', name: 'warp', label: '域扭曲 domain warp', value: fbmState.warp,
            onInput: function (v) { fbmState.warp = v; updateFbmReadout(); },
          },
          {
            type: 'toggle', name: 'auto', label: '自动风动偏移', value: fbmState.auto,
            onInput: function (v) { fbmState.auto = v; updateFbmReadout(); },
          },
        ]);
        updateFbmReadout();
      }

      // ---------------------------------------------------------------------
      // Demo 6: bake MRT step-through (Canvas2D)
      // ---------------------------------------------------------------------
      var bakeCanvas = root.querySelector('#ch18-bake-canvas');
      var bakeControlsEl = root.querySelector('#ch18-bake-controls');
      var bakeReadoutEl = root.querySelector('#ch18-bake-readout');
      var bakeStatusEl = root.querySelector('#ch18-bake-status');
      if (bakeCanvas && bakeControlsEl) {
        var bakeState = { step: 0, auto: true, lastAdvance: 0 };
        var BK = 64;
        var bakeData = {
          albedo: new Float32Array(BK * BK * 3),
          height: new Float32Array(BK * BK),
          ao: new Float32Array(BK * BK),
          rough: new Float32Array(BK * BK),
          metal: new Float32Array(BK * BK),
          normal: new Float32Array(BK * BK * 3),
          lit: new Float32Array(BK * BK * 3),
          o0: new Uint8Array(BK * BK * 4),
          o1: new Uint8Array(BK * BK * 4),
          o2: new Uint8Array(BK * BK * 4),
        };
        var bakeOff = document.createElement('canvas');
        bakeOff.width = BK;
        bakeOff.height = BK;
        var bakeOffCtx = bakeOff.getContext('2d');
        var bakeImg = bakeOffCtx.createImageData(BK, BK);

        function buildBakeData() {
          var x, y, idx;
          for (y = 0; y < BK; y++) {
            var v = (y + 0.5) / BK;
            for (x = 0; x < BK; x++) {
              var u = (x + 0.5) / BK;
              var big = ch18Fbm(u * 4, v * 4, 4, 2, 0.5);
              var mid = ch18Fbm(u * 16 + 3.1, v * 16 + 7.7, 3, 2, 0.5);
              var fine = ch18Fbm(u * 64 + 11.3, v * 64 + 5.9, 2, 2, 0.5);
              var pore = ch18Smoothstep(0.62, 0.78, ch18Fbm(u * 96 + 21, v * 96 + 13, 2, 2, 0.5));
              var base = 0.42 + (big - 0.5) * 0.22 + (mid - 0.5) * 0.12;
              base *= 0.9 + 0.2 * fine;
              base *= 1 - pore * 0.45;
              idx = y * BK + x;
              bakeData.albedo[idx * 3] = base * 1.02;
              bakeData.albedo[idx * 3 + 1] = base;
              bakeData.albedo[idx * 3 + 2] = base * 0.96;
              var h = T.clamp(0.5 + (big - 0.5) * 0.35 + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.15 - pore * 0.35, 0, 1);
              bakeData.height[idx] = h;
              bakeData.rough[idx] = T.clamp(0.75 + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.1 + pore * 0.1, 0.05, 1);
              bakeData.metal[idx] = T.clamp((big - 0.5) * 0.08, 0, 1);
              bakeData.ao[idx] = T.clamp(1 - pore * 0.5 - (1 - big) * 0.15, 0, 1);
              // MRT attachments: o0 sqrt-encoded albedo, o1 ORM, o2 16-bit height split.
              bakeData.o0[idx * 4] = Math.round(Math.sqrt(T.clamp(bakeData.albedo[idx * 3], 0, 1)) * 255);
              bakeData.o0[idx * 4 + 1] = Math.round(Math.sqrt(T.clamp(bakeData.albedo[idx * 3 + 1], 0, 1)) * 255);
              bakeData.o0[idx * 4 + 2] = Math.round(Math.sqrt(T.clamp(bakeData.albedo[idx * 3 + 2], 0, 1)) * 255);
              bakeData.o0[idx * 4 + 3] = 255;
              bakeData.o1[idx * 4] = Math.round(bakeData.ao[idx] * 255);
              bakeData.o1[idx * 4 + 1] = Math.round(bakeData.rough[idx] * 255);
              bakeData.o1[idx * 4 + 2] = Math.round(bakeData.metal[idx] * 255);
              bakeData.o1[idx * 4 + 3] = 255;
              var hh = h * 255;
              var fl = Math.floor(hh);
              bakeData.o2[idx * 4] = Math.round((fl / 255) * 255);
              bakeData.o2[idx * 4 + 1] = Math.round((hh - fl) * 255);
              bakeData.o2[idx * 4 + 2] = 0;
              bakeData.o2[idx * 4 + 3] = 255;
            }
          }
          var bump = 6.0;
          for (y = 0; y < BK; y++) {
            for (x = 0; x < BK; x++) {
              var xl = (x - 1 + BK) % BK, xr = (x + 1) % BK;
              var yu = (y - 1 + BK) % BK, yd = (y + 1) % BK;
              var gx = (bakeData.height[y * BK + xr] - bakeData.height[y * BK + xl]) * 0.5 * bump;
              var gy = (bakeData.height[yu * BK + x] - bakeData.height[yd * BK + x]) * 0.5 * bump;
              var nx = -gx, ny = -gy, nz = 1;
              var len = Math.hypot(nx, ny, nz) || 1;
              idx = y * BK + x;
              bakeData.normal[idx * 3] = nx / len;
              bakeData.normal[idx * 3 + 1] = ny / len;
              bakeData.normal[idx * 3 + 2] = nz / len;
            }
          }
          var ang = T.deg(35);
          var lx = Math.cos(ang) * 0.7, ly = Math.sin(ang) * 0.7, lz = 0.7;
          var ll = Math.hypot(lx, ly, lz) || 1;
          lx /= ll; ly /= ll; lz /= ll;
          var hx = lx, hy = ly, hz = lz + 1;
          var hl = Math.hypot(hx, hy, hz) || 1;
          hx /= hl; hy /= hl; hz /= hl;
          for (y = 0; y < BK; y++) {
            for (x = 0; x < BK; x++) {
              idx = y * BK + x;
              var ar = bakeData.albedo[idx * 3], ag = bakeData.albedo[idx * 3 + 1], ab = bakeData.albedo[idx * 3 + 2];
              var rough = bakeData.rough[idx], metal = bakeData.metal[idx];
              var nx2 = bakeData.normal[idx * 3], ny2 = bakeData.normal[idx * 3 + 1], nz2 = bakeData.normal[idx * 3 + 2];
              var ndl = Math.max(nx2 * lx + ny2 * ly + nz2 * lz, 0);
              var ndv = Math.max(nz2, 1e-4);
              var ndh = Math.max(nx2 * hx + ny2 * hy + nz2 * hz, 0);
              var vdh = Math.max(hz, 0);
              var f0r = 0.04 + (ar - 0.04) * metal;
              var f0g = 0.04 + (ag - 0.04) * metal;
              var f0b = 0.04 + (ab - 0.04) * metal;
              var dr = ar * (1 - metal), dg = ag * (1 - metal), db = ab * (1 - metal);
              var fres = Math.pow(1 - vdh, 5);
              var fr = f0r + (1 - f0r) * fres;
              var fg = f0g + (1 - f0g) * fres;
              var fb = f0b + (1 - f0b) * fres;
              var alpha = rough * rough;
              var a2 = alpha * alpha;
              var denom = ndh * ndh * (a2 - 1) + 1;
              var D = a2 / (Math.PI * denom * denom);
              var k = (rough + 1) * (rough + 1) / 8;
              var G = (ndl / (ndl * (1 - k) + k)) * (ndv / (ndv * (1 - k) + k));
              var specScale = D * G / (4 * ndv * ndl + 1e-4);
              var sunI = 3.0;
              bakeData.lit[idx * 3] = (dr / Math.PI + fr * specScale) * 1.0 * sunI * ndl + ar * 0.08;
              bakeData.lit[idx * 3 + 1] = (dg / Math.PI + fg * specScale) * 0.72 * sunI * ndl + ag * 0.08;
              bakeData.lit[idx * 3 + 2] = (db / Math.PI + fb * specScale) * 0.42 * sunI * ndl + ab * 0.08;
            }
          }
        }
        buildBakeData();

        var BAKE_STEPS = [
          { name: 'surf(uv)', desc: '运行程序化材质函数，得到 albedo / height / AO / roughness / metallic。' },
          { name: 'MRT 三附件', desc: '一次绘制写三张纹理：o0 = sqrt(albedo)，o1 = ORM，o2 = 16 位高度（高/低字节）。' },
          { name: 'readPixels', desc: '把三个附件从 GPU 帧缓冲读回 CPU 的 Uint8Array。' },
          { name: 'normalFromHeight', desc: '对高度图做有限差分求梯度，归一化后编码成切线空间法线。' },
          { name: 'SurfaceSet', desc: '把 albedo / orm / normal 和 tile / size / key 打包，按 set 名缓存。' },
          { name: 'Surface 着色器', desc: '运行时采样三张纹理，解码后计算 PBR 直接光 + 环境光 + ACES。' },
        ];

        function bakeTile(ctx, x, y, size, kind) {
          var data = bakeImg.data;
          for (var py = 0; py < BK; py++) {
            for (var px = 0; px < BK; px++) {
              var idx = py * BK + px;
              var r, g, b;
              if (kind === 'albedo') {
                r = Math.pow(T.clamp(bakeData.albedo[idx * 3], 0, 1), 1 / 2.2);
                g = Math.pow(T.clamp(bakeData.albedo[idx * 3 + 1], 0, 1), 1 / 2.2);
                b = Math.pow(T.clamp(bakeData.albedo[idx * 3 + 2], 0, 1), 1 / 2.2);
              } else if (kind === 'height') {
                r = g = b = bakeData.height[idx];
              } else if (kind === 'o0') {
                r = bakeData.o0[idx * 4] / 255; g = bakeData.o0[idx * 4 + 1] / 255; b = bakeData.o0[idx * 4 + 2] / 255;
              } else if (kind === 'o1') {
                r = bakeData.o1[idx * 4] / 255; g = bakeData.o1[idx * 4 + 1] / 255; b = bakeData.o1[idx * 4 + 2] / 255;
              } else if (kind === 'o2') {
                r = bakeData.o2[idx * 4] / 255; g = bakeData.o2[idx * 4 + 1] / 255; b = 0;
              } else if (kind === 'normal') {
                r = bakeData.normal[idx * 3] * 0.5 + 0.5;
                g = bakeData.normal[idx * 3 + 1] * 0.5 + 0.5;
                b = bakeData.normal[idx * 3 + 2] * 0.5 + 0.5;
              } else {
                r = Math.pow(ch18Aces(bakeData.lit[idx * 3]), 1 / 2.2);
                g = Math.pow(ch18Aces(bakeData.lit[idx * 3 + 1]), 1 / 2.2);
                b = Math.pow(ch18Aces(bakeData.lit[idx * 3 + 2]), 1 / 2.2);
              }
              var o = idx * 4;
              data[o] = Math.round(T.clamp(r, 0, 1) * 255);
              data[o + 1] = Math.round(T.clamp(g, 0, 1) * 255);
              data[o + 2] = Math.round(T.clamp(b, 0, 1) * 255);
              data[o + 3] = 255;
            }
          }
          bakeOffCtx.putImageData(bakeImg, 0, 0);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(bakeOff, x, y, size, size);
          ctx.strokeStyle = 'rgba(76,201,240,0.25)';
          ctx.strokeRect(x + 0.5, y + 0.5, size - 1, size - 1);
        }

        var BAKE_SHORT = ['surf', 'MRT', 'readPx', 'normal', 'Set', 'PBR'];

        function updateBakeReadout() {
          if (!bakeReadoutEl) return;
          var s = BAKE_STEPS[bakeState.step];
          bakeReadoutEl.innerHTML =
            '<span class="kv"><span class="k">步骤</span><span class="v">' + (bakeState.step + 1) + ' / 6 · ' + s.name + '</span></span>' +
            '<span class="kv"><span class="k">说明</span><span class="v">' + s.desc + '</span></span>' +
            '<span class="kv"><span class="k">纹理尺寸</span><span class="v">' + BK + ' × ' + BK + ' · RGBA8</span></span>' +
            '<span class="kv"><span class="k">附件字节</span><span class="v">' + (BK * BK * 4) + ' × 3 = ' + (BK * BK * 12) + ' B</span></span>' +
            '<span class="kv"><span class="k">缓存 key</span><span class="v">concrete</span></span>' +
            '<span class="kv"><span class="k">法线范围</span><span class="v">[-1, 1] → 编码 [0, 255]</span></span>' +
            '<span class="kv"><span class="k">自动播放</span><span class="v ' + (bakeState.auto ? 'good' : '') + '">' + (bakeState.auto ? '开' : '关') + '</span></span>';
          if (bakeStatusEl) bakeStatusEl.textContent = '步骤 ' + (bakeState.step + 1) + ' / 6 · ' + s.name + (bakeState.auto ? ' · 自动' : ' · 手动');
        }

        var bakeView = T.canvas2d(bakeCanvas, function (ctx, w, h, time) {
          if (w < 10 || h < 10) return;
          if (bakeState.auto && time - bakeState.lastAdvance > 1.4) {
            bakeState.lastAdvance = time;
            bakeState.step = (bakeState.step + 1) % 6;
            if (bakeControls) bakeControls.set('step', bakeState.step);
            updateBakeReadout();
          }
          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);
          var pad = 12;
          var compact = w < 560;
          var pipeH = compact ? 54 : 44;
          var boxW = (w - pad * 2 - 5 * 6) / 6;
          for (var i = 0; i < 6; i++) {
            var bx = pad + i * (boxW + 6);
            var active = i === bakeState.step;
            ctx.fillStyle = active ? 'rgba(76,201,240,0.22)' : 'rgba(147,164,195,0.06)';
            ctx.fillRect(bx, pad, boxW, pipeH);
            ctx.strokeStyle = active ? '#4cc9f0' : 'rgba(147,164,195,0.25)';
            ctx.lineWidth = active ? 1.6 : 1;
            ctx.strokeRect(bx + 0.5, pad + 0.5, boxW - 1, pipeH - 1);
            ctx.fillStyle = active ? '#e8eefb' : '#93a4c3';
            ctx.font = (compact ? 8 : 9) + 'px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.fillText((i + 1) + '. ' + (compact ? BAKE_SHORT[i] : BAKE_STEPS[i].name), bx + boxW / 2, pad + pipeH / 2 + 3);
          }
          var contentY = pad + pipeH + 14;
          var contentH = h - contentY - pad;
          var step = bakeState.step;
          var gap = 12;
          var tileCount = (step === 1 || step === 4) ? 3 : (step === 5 ? 1 : 2);
          var tileSize = Math.max(40, Math.min((w - pad * 2 - gap * (tileCount - 1)) / tileCount, contentH - (compact ? 90 : 26)));
          var startX = pad;
          var startY = contentY + 8;

          if (step === 0) {
            bakeTile(ctx, startX, startY, tileSize, 'albedo');
            bakeTile(ctx, startX + tileSize + gap, startY, tileSize, 'height');
            ctx.fillStyle = '#93a4c3';
            ctx.font = '10px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.fillText('albedo（线性）', startX, startY + tileSize + 14);
            ctx.fillText('height', startX + tileSize + gap, startY + tileSize + 14);
            ctx.fillStyle = '#cfe0fb';
            if (compact) {
              ctx.fillText('surf(uv) 输出：', startX, startY + tileSize + 34);
              ctx.fillText('albedo / height / AO / roughness / metallic', startX, startY + tileSize + 47);
            } else {
              ctx.fillText('surf(uv) 输出：albedo / height / AO / roughness / metallic', startX, startY + tileSize + 34);
            }
          } else if (step === 1) {
            bakeTile(ctx, startX, startY, tileSize, 'o0');
            bakeTile(ctx, startX + tileSize + gap, startY, tileSize, 'o1');
            bakeTile(ctx, startX + (tileSize + gap) * 2, startY, tileSize, 'o2');
            ctx.fillStyle = '#93a4c3';
            ctx.font = '10px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.fillText(compact ? 'o0 = sqrt' : 'o0 = sqrt(albedo)', startX, startY + tileSize + 14);
            ctx.fillText(compact ? 'o1 = ORM' : 'o1 = ORM (R/G/B)', startX + tileSize + gap, startY + tileSize + 14);
            ctx.fillText(compact ? 'o2 = 高/低字节' : 'o2 = height 高/低字节', startX + (tileSize + gap) * 2, startY + tileSize + 14);
          } else if (step === 2) {
            ctx.fillStyle = 'rgba(10,16,32,0.85)';
            ctx.fillRect(startX, startY, w - pad * 2, Math.min(contentH - 10, 150));
            ctx.strokeStyle = 'rgba(76,201,240,0.25)';
            ctx.strokeRect(startX + 0.5, startY + 0.5, w - pad * 2 - 1, Math.min(contentH - 10, 150) - 1);
            ctx.fillStyle = '#93a4c3';
            ctx.font = (compact ? 9 : 10) + 'px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.fillText('readPixels 读回（前 4 个像素的字节）', startX + 10, startY + 18);
            var sampleIdx = [0, 1, 2, 3];
            var col2 = startX + (compact ? 108 : 250);
            var col3 = startX + (compact ? 194 : 430);
            var rowFont = (compact ? 8 : 10) + 'px ui-monospace, Menlo, monospace';
            for (var si = 0; si < sampleIdx.length; si++) {
              var idx = sampleIdx[si];
              var y0 = startY + 38 + si * 22;
              ctx.font = rowFont;
              ctx.fillStyle = '#4cc9f0';
              ctx.fillText('px ' + idx, startX + 10, y0);
              ctx.fillStyle = '#cfe0fb';
              ctx.fillText('o0 [' + bakeData.o0[idx * 4] + ',' + bakeData.o0[idx * 4 + 1] + ',' + bakeData.o0[idx * 4 + 2] + ',' + bakeData.o0[idx * 4 + 3] + ']', startX + (compact ? 24 : 70), y0);
              ctx.fillText('o1 [' + bakeData.o1[idx * 4] + ',' + bakeData.o1[idx * 4 + 1] + ',' + bakeData.o1[idx * 4 + 2] + ',' + bakeData.o1[idx * 4 + 3] + ']', col2, y0);
              ctx.fillText('o2 [' + bakeData.o2[idx * 4] + ',' + bakeData.o2[idx * 4 + 1] + ',' + bakeData.o2[idx * 4 + 2] + ',' + bakeData.o2[idx * 4 + 3] + ']', col3, y0);
            }
          } else if (step === 3) {
            bakeTile(ctx, startX, startY, tileSize, 'height');
            bakeTile(ctx, startX + tileSize + gap, startY, tileSize, 'normal');
            ctx.fillStyle = '#93a4c3';
            ctx.font = '10px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.fillText('height（输入）', startX, startY + tileSize + 14);
            ctx.fillText('normal（有限差分输出）', startX + tileSize + gap, startY + tileSize + 14);
            ctx.fillStyle = '#cfe0fb';
            if (compact) {
              ctx.fillText('gx = (h(x+1) − h(x−1)) / 2', startX, startY + tileSize + 34);
              ctx.fillText('gy = (h(y+1) − h(y−1)) / 2', startX, startY + tileSize + 47);
              ctx.fillText('n = normalize(−gx·sx, −gy·sy, 1)', startX, startY + tileSize + 60);
              ctx.fillText('编码 0.5·n + 0.5', startX, startY + tileSize + 73);
            } else {
              ctx.fillText('gx = (h(x+1) − h(x−1)) / 2，gy = (h(y+1) − h(y−1)) / 2', startX, startY + tileSize + 34);
              ctx.fillText('n = normalize(−gx·sx, −gy·sy, 1)，编码 0.5·n + 0.5', startX, startY + tileSize + 50);
            }
          } else if (step === 4) {
            bakeTile(ctx, startX, startY, tileSize, 'albedo');
            bakeTile(ctx, startX + tileSize + gap, startY, tileSize, 'o1');
            bakeTile(ctx, startX + (tileSize + gap) * 2, startY, tileSize, 'normal');
            ctx.fillStyle = '#93a4c3';
            ctx.font = '10px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.fillText('albedo', startX, startY + tileSize + 14);
            ctx.fillText('orm', startX + tileSize + gap, startY + tileSize + 14);
            ctx.fillText('normal', startX + (tileSize + gap) * 2, startY + tileSize + 14);
            ctx.fillStyle = '#cfe0fb';
            if (compact) {
              ctx.fillText('SurfaceSet: key="concrete"', startX, startY + tileSize + 34);
              ctx.fillText('tile=[2,2] size=' + BK + ' → cache.set()', startX, startY + tileSize + 47);
            } else {
              ctx.fillText('SurfaceSet { key: "concrete", tile: [2, 2], size: ' + BK + ' } → cache.set("concrete", set)', startX, startY + tileSize + 34);
            }
          } else {
            bakeTile(ctx, startX, startY, tileSize, 'lit');
            ctx.fillStyle = '#93a4c3';
            ctx.font = '10px ui-monospace, Menlo, monospace';
            ctx.textAlign = 'left';
            ctx.fillText('Lit PBR（GGX + Schlick + ACES）', startX, startY + tileSize + 14);
            ctx.fillStyle = '#cfe0fb';
            if (compact) {
              ctx.fillText('采样 albedo/orm/normal → 解码', startX, startY + tileSize + 34);
              ctx.fillText('湿润 → TBN → PBR → ACES', startX, startY + tileSize + 47);
            } else {
              ctx.fillText('采样 albedo/orm/normal → 解码 → 湿润 → TBN → PBR → ACES', startX, startY + tileSize + 34);
            }
          }
        }, { animate: true });

        var bakeControls = T.controls(bakeControlsEl, [
          {
            type: 'slider', name: 'step', label: '烘焙步骤', min: 0, max: 5, step: 1, value: bakeState.step,
            format: function (v) { return (v + 1) + ' / 6 · ' + BAKE_STEPS[v].name; },
            onInput: function (v) { bakeState.step = v; updateBakeReadout(); },
          },
          {
            type: 'toggle', name: 'auto', label: '自动播放', value: bakeState.auto,
            onInput: function (v) { bakeState.auto = v; updateBakeReadout(); },
          },
          {
            type: 'button', name: 'prev', label: '上一步',
            onClick: function () {
              bakeState.step = (bakeState.step + 5) % 6;
              bakeControls.set('step', bakeState.step);
              updateBakeReadout();
            },
          },
          {
            type: 'button', name: 'next', label: '下一步',
            onClick: function () {
              bakeState.step = (bakeState.step + 1) % 6;
              bakeControls.set('step', bakeState.step);
              updateBakeReadout();
            },
          },
        ]);
        updateBakeReadout();
      }

      // ---------------------------------------------------------------------
      // Demo 7: material channel compositing animation (Canvas2D)
      // ---------------------------------------------------------------------
      var compCanvas = root.querySelector('#ch18-composite-canvas');
      var compControlsEl = root.querySelector('#ch18-composite-controls');
      var compReadoutEl = root.querySelector('#ch18-composite-readout');
      var compStatusEl = root.querySelector('#ch18-composite-status');
      if (compCanvas && compControlsEl) {
        var compState = { layer: 0, wipe: 0.5, auto: true, wetness: 0.35, metallic: 0.0 };
        var CK = 64;
        var compData = {
          albedo: new Float32Array(CK * CK * 3),
          height: new Float32Array(CK * CK),
          ao: new Float32Array(CK * CK),
          rough: new Float32Array(CK * CK),
          metal: new Float32Array(CK * CK),
          normal: new Float32Array(CK * CK * 3),
          lit: new Float32Array(CK * CK * 3),
        };
        var compOff = document.createElement('canvas');
        compOff.width = CK;
        compOff.height = CK;
        var compOffCtx = compOff.getContext('2d');
        var compImg = compOffCtx.createImageData(CK, CK);
        var compLitOff = document.createElement('canvas');
        compLitOff.width = CK;
        compLitOff.height = CK;
        var compLitCtx = compLitOff.getContext('2d');
        var compLitImg = compLitCtx.createImageData(CK, CK);

        function buildCompData() {
          var x, y, idx;
          for (y = 0; y < CK; y++) {
            var v = (y + 0.5) / CK;
            for (x = 0; x < CK; x++) {
              var u = (x + 0.5) / CK;
              var big = ch18Fbm(u * 4, v * 4, 4, 2, 0.5);
              var mid = ch18Fbm(u * 16 + 3.1, v * 16 + 7.7, 3, 2, 0.5);
              var fine = ch18Fbm(u * 64 + 11.3, v * 64 + 5.9, 2, 2, 0.5);
              var pore = ch18Smoothstep(0.62, 0.78, ch18Fbm(u * 96 + 21, v * 96 + 13, 2, 2, 0.5));
              var base = 0.42 + (big - 0.5) * 0.22 + (mid - 0.5) * 0.12;
              base *= 0.9 + 0.2 * fine;
              base *= 1 - pore * 0.45;
              idx = y * CK + x;
              compData.albedo[idx * 3] = base * 1.02;
              compData.albedo[idx * 3 + 1] = base;
              compData.albedo[idx * 3 + 2] = base * 0.96;
              compData.height[idx] = T.clamp(0.5 + (big - 0.5) * 0.35 + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.15 - pore * 0.35, 0, 1);
              compData.rough[idx] = T.clamp(0.75 + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.1 + pore * 0.1, 0.05, 1);
              compData.metal[idx] = T.clamp(compState.metallic + (big - 0.5) * 0.08, 0, 1);
              compData.ao[idx] = T.clamp(1 - pore * 0.5 - (1 - big) * 0.15, 0, 1);
            }
          }
          var bump = 6.0;
          for (y = 0; y < CK; y++) {
            for (x = 0; x < CK; x++) {
              var xl = (x - 1 + CK) % CK, xr = (x + 1) % CK;
              var yu = (y - 1 + CK) % CK, yd = (y + 1) % CK;
              var gx = (compData.height[y * CK + xr] - compData.height[y * CK + xl]) * 0.5 * bump;
              var gy = (compData.height[yu * CK + x] - compData.height[yd * CK + x]) * 0.5 * bump;
              var nx = -gx, ny = -gy, nz = 1;
              var len = Math.hypot(nx, ny, nz) || 1;
              idx = y * CK + x;
              compData.normal[idx * 3] = nx / len;
              compData.normal[idx * 3 + 1] = ny / len;
              compData.normal[idx * 3 + 2] = nz / len;
            }
          }
          var ang = T.deg(35);
          var lx = Math.cos(ang) * 0.7, ly = Math.sin(ang) * 0.7, lz = 0.7;
          var ll = Math.hypot(lx, ly, lz) || 1;
          lx /= ll; ly /= ll; lz /= ll;
          var hx = lx, hy = ly, hz = lz + 1;
          var hl = Math.hypot(hx, hy, hz) || 1;
          hx /= hl; hy /= hl; hz /= hl;
          var wetK = compState.wetness;
          for (y = 0; y < CK; y++) {
            for (x = 0; x < CK; x++) {
              idx = y * CK + x;
              var ar = compData.albedo[idx * 3], ag = compData.albedo[idx * 3 + 1], ab = compData.albedo[idx * 3 + 2];
              var rough = compData.rough[idx], metal = compData.metal[idx];
              var nx2 = compData.normal[idx * 3], ny2 = compData.normal[idx * 3 + 1], nz2 = compData.normal[idx * 3 + 2];
              ar *= 1 - 0.25 * wetK; ag *= 1 - 0.25 * wetK; ab *= 1 - 0.25 * wetK;
              rough = rough + (rough * 0.35 - rough) * wetK;
              var ns = 1 - 0.45 * wetK;
              nx2 *= ns; ny2 *= ns;
              var nl = Math.hypot(nx2, ny2, nz2) || 1;
              nx2 /= nl; ny2 /= nl; nz2 /= nl;
              var ndl = Math.max(nx2 * lx + ny2 * ly + nz2 * lz, 0);
              var ndv = Math.max(nz2, 1e-4);
              var ndh = Math.max(nx2 * hx + ny2 * hy + nz2 * hz, 0);
              var vdh = Math.max(hz, 0);
              var f0r = 0.04 + (ar - 0.04) * metal;
              var f0g = 0.04 + (ag - 0.04) * metal;
              var f0b = 0.04 + (ab - 0.04) * metal;
              var dr = ar * (1 - metal), dg = ag * (1 - metal), db = ab * (1 - metal);
              var fres = Math.pow(1 - vdh, 5);
              var fr = f0r + (1 - f0r) * fres;
              var fg = f0g + (1 - f0g) * fres;
              var fb = f0b + (1 - f0b) * fres;
              var alpha = rough * rough;
              var a2 = alpha * alpha;
              var denom = ndh * ndh * (a2 - 1) + 1;
              var D = a2 / (Math.PI * denom * denom);
              var k = (rough + 1) * (rough + 1) / 8;
              var G = (ndl / (ndl * (1 - k) + k)) * (ndv / (ndv * (1 - k) + k));
              var specScale = D * G / (4 * ndv * ndl + 1e-4);
              var sunI = 3.0;
              compData.lit[idx * 3] = (dr / Math.PI + fr * specScale) * 1.0 * sunI * ndl + ar * 0.08;
              compData.lit[idx * 3 + 1] = (dg / Math.PI + fg * specScale) * 0.72 * sunI * ndl + ag * 0.08;
              compData.lit[idx * 3 + 2] = (db / Math.PI + fb * specScale) * 0.42 * sunI * ndl + ab * 0.08;
            }
          }
        }
        buildCompData();

        var COMP_LAYERS = ['Base Color', 'ORM (R/G/B)', 'Normal', 'Height', 'Lit PBR'];

        function compFill(kind, img) {
          var data = img.data;
          for (var py = 0; py < CK; py++) {
            for (var px = 0; px < CK; px++) {
              var idx = py * CK + px;
              var r, g, b;
              if (kind === 0) {
                r = Math.pow(T.clamp(compData.albedo[idx * 3], 0, 1), 1 / 2.2);
                g = Math.pow(T.clamp(compData.albedo[idx * 3 + 1], 0, 1), 1 / 2.2);
                b = Math.pow(T.clamp(compData.albedo[idx * 3 + 2], 0, 1), 1 / 2.2);
              } else if (kind === 1) {
                r = compData.ao[idx]; g = compData.rough[idx]; b = compData.metal[idx];
              } else if (kind === 2) {
                r = compData.normal[idx * 3] * 0.5 + 0.5;
                g = compData.normal[idx * 3 + 1] * 0.5 + 0.5;
                b = compData.normal[idx * 3 + 2] * 0.5 + 0.5;
              } else if (kind === 3) {
                r = g = b = compData.height[idx];
              } else {
                r = Math.pow(ch18Aces(compData.lit[idx * 3]), 1 / 2.2);
                g = Math.pow(ch18Aces(compData.lit[idx * 3 + 1]), 1 / 2.2);
                b = Math.pow(ch18Aces(compData.lit[idx * 3 + 2]), 1 / 2.2);
              }
              var o = idx * 4;
              data[o] = Math.round(T.clamp(r, 0, 1) * 255);
              data[o + 1] = Math.round(T.clamp(g, 0, 1) * 255);
              data[o + 2] = Math.round(T.clamp(b, 0, 1) * 255);
              data[o + 3] = 255;
            }
          }
        }

        function updateCompReadout() {
          if (!compReadoutEl) return;
          var effRough = 0.75 + (0.75 * 0.35 - 0.75) * compState.wetness;
          var f0 = 0.04 + (0.42 - 0.04) * compState.metallic;
          compReadoutEl.innerHTML =
            '<span class="kv"><span class="k">当前层</span><span class="v">' + COMP_LAYERS[compState.layer] + '</span></span>' +
            '<span class="kv"><span class="k">扫描线 wipe</span><span class="v">' + T.fmt(compState.wipe * 100, 0) + '%</span></span>' +
            '<span class="kv"><span class="k">wetness</span><span class="v">' + T.fmt(compState.wetness, 2) + '</span></span>' +
            '<span class="kv"><span class="k">metallic</span><span class="v">' + T.fmt(compState.metallic, 2) + '</span></span>' +
            '<span class="kv"><span class="k">F0</span><span class="v">' + T.fmt(f0, 3) + '</span></span>' +
            '<span class="kv"><span class="k">有效粗糙度</span><span class="v">' + T.fmt(effRough, 2) + '</span></span>' +
            '<span class="kv"><span class="k">法线强度</span><span class="v">' + T.fmt(1 - 0.45 * compState.wetness, 2) + '</span></span>' +
            '<span class="kv"><span class="k">自动扫描</span><span class="v ' + (compState.auto ? 'good' : '') + '">' + (compState.auto ? '开' : '关') + '</span></span>';
        }

        var compView = T.canvas2d(compCanvas, function (ctx, w, h, time) {
          if (w < 10 || h < 10) return;
          if (compState.auto) {
            compState.wipe = (Math.sin(time * 0.9) + 1) / 2;
            if (compControls) compControls.set('wipe', compState.wipe);
          }
          compFill(compState.layer, compImg);
          compOffCtx.putImageData(compImg, 0, 0);
          compFill(4, compLitImg);
          compLitCtx.putImageData(compLitImg, 0, 0);

          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);
          var pad = 12;
          var size = Math.max(40, Math.min(w - pad * 2, h - pad * 2 - 34));
          var ox = (w - size) / 2;
          var oy = pad + 18;
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(compOff, ox, oy, size, size);
          var wipeX = ox + size * compState.wipe;
          ctx.save();
          ctx.beginPath();
          ctx.rect(wipeX, oy, ox + size - wipeX, size);
          ctx.clip();
          ctx.drawImage(compLitOff, ox, oy, size, size);
          ctx.restore();
          ctx.strokeStyle = 'rgba(76,201,240,0.25)';
          ctx.strokeRect(ox + 0.5, oy + 0.5, size - 1, size - 1);
          ctx.strokeStyle = '#ffb703';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(wipeX, oy);
          ctx.lineTo(wipeX, oy + size);
          ctx.stroke();
          ctx.fillStyle = '#ffb703';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.fillText('wipe ' + T.fmt(compState.wipe * 100, 0) + '%', wipeX, oy - 6);
          ctx.textAlign = 'left';
          ctx.fillStyle = '#93a4c3';
          ctx.fillText('左：' + COMP_LAYERS[compState.layer], ox, oy + size + 16);
          ctx.textAlign = 'right';
          ctx.fillStyle = '#3ddc97';
          ctx.fillText('右：Lit PBR', ox + size, oy + size + 16);
          if (compStatusEl) compStatusEl.textContent = compState.auto ? '自动扫描中' : '手动控制';
          if (compView && Math.floor(time * 10) % 4 === 0) updateCompReadout();
        }, { animate: true });

        var compControls = T.controls(compControlsEl, [
          {
            type: 'select', name: 'layer', label: '左侧显示层', value: String(compState.layer),
            options: COMP_LAYERS.map(function (name, i) { return { value: String(i), label: name }; }),
            onInput: function (v) { compState.layer = parseInt(v, 10) || 0; updateCompReadout(); },
          },
          {
            type: 'slider', name: 'wipe', label: '扫描线 wipe', min: 0, max: 1, step: 0.01, value: compState.wipe,
            format: function (v) { return T.fmt(v * 100, 0) + '%'; },
            onInput: function (v) { compState.wipe = v; updateCompReadout(); },
          },
          {
            type: 'toggle', name: 'auto', label: '自动扫描', value: compState.auto,
            onInput: function (v) { compState.auto = v; updateCompReadout(); },
          },
          {
            type: 'slider', name: 'wetness', label: '湿润 wetness', min: 0, max: 1, step: 0.01, value: compState.wetness,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { compState.wetness = v; buildCompData(); updateCompReadout(); },
          },
          {
            type: 'slider', name: 'metallic', label: '金属度 metallic', min: 0, max: 1, step: 0.01, value: compState.metallic,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { compState.metallic = v; buildCompData(); updateCompReadout(); },
          },
        ]);
        updateCompReadout();
      }
    },
  });
})();
