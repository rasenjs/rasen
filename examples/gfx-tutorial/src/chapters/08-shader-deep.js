/**
 * Chapter 08 — Shader deep dive: GLSL data flow and fragment math.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;

  // ---------------------------------------------------------------------------
  // Shared fullscreen-quad vertex shader (GLSL ES 1.00)
  // ---------------------------------------------------------------------------
  var QUAD_VS = [
    'attribute vec2 a_position;',
    'varying vec2 v_uv;',
    'void main() {',
    '  v_uv = a_position * 0.5 + 0.5;',
    '  gl_Position = vec4(a_position, 0.0, 1.0);',
    '}',
  ].join('\n');

  var QUAD_VERTS = new Float32Array([
    -1, -1, 1, -1, -1, 1,
    -1, 1, 1, -1, 1, 1,
  ]);

  // ---------------------------------------------------------------------------
  // SVG teaching diagrams
  // ---------------------------------------------------------------------------
  function svgBox(x, y, w, h, fill, stroke, rx) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + (rx === undefined ? 8 : rx) + '" fill="' + fill + '" stroke="' + stroke + '"/>';
  }

  function svgText(x, y, text, fill, size, anchor, weight) {
    return '<text x="' + x + '" y="' + y + '"' +
      (anchor ? ' text-anchor="' + anchor + '"' : '') +
      ' fill="' + (fill || '#e8eefb') + '"' +
      (size ? ' font-size="' + size + '"' : '') +
      (weight ? ' font-weight="' + weight + '"' : '') +
      '>' + text + '</text>';
  }

  function svgArrow(x1, y1, x2, y2, color, marker) {
    return '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="' + color + '" stroke-width="1.6" marker-end="url(#' + marker + ')"/>';
  }

  function svgMarker(id, color) {
    return '<marker id="' + id + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="' + color + '"/></marker>';
  }

  function swizzleSvg() {
    var comps = [
      { x: 'x', r: 'r', s: 's', color: '#4cc9f0' },
      { x: 'y', r: 'g', s: 't', color: '#7c5cff' },
      { x: 'z', r: 'b', s: 'p', color: '#ffb703' },
      { x: 'w', r: 'a', s: 'q', color: '#3ddc97' },
    ];
    var out = [];
    out.push('<svg viewBox="0 0 860 250" width="860" height="250" style="min-width:640px" role="img" aria-label="GLSL swizzle table">');
    out.push('<defs>' + svgMarker('ch08-sw-arrow', '#93a4c3') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="12">');
    out.push(svgText(40, 24, 'vec4 的四个分量 · 三套等价命名', '#93a4c3', 11));
    for (var i = 0; i < 4; i++) {
      var cx = 40 + i * 100;
      out.push(svgBox(cx, 36, 88, 58, '#13203c', comps[i].color));
      out.push(svgText(cx + 44, 62, comps[i].x, comps[i].color, 20, 'middle', 700));
      out.push(svgText(cx + 44, 82, comps[i].r + ' · ' + comps[i].s, '#93a4c3', 11, 'middle'));
    }
    var examples = [
      { code: 'v.xy', comps: [0, 1], x: 40, y: 130 },
      { code: 'v.rgb', comps: [0, 1, 2], x: 450, y: 130 },
      { code: 'v.zyx', comps: [2, 1, 0], x: 40, y: 190 },
      { code: 'v.xxx', comps: [0, 0, 0], x: 450, y: 190 },
    ];
    for (var e = 0; e < examples.length; e++) {
      var ex = examples[e];
      out.push(svgText(ex.x, ex.y + 20, ex.code, '#e8eefb', 13, 'start', 700));
      out.push(svgArrow(ex.x + 62, ex.y + 15, ex.x + 86, ex.y + 15, '#93a4c3', 'ch08-sw-arrow'));
      for (var k = 0; k < ex.comps.length; k++) {
        var c = comps[ex.comps[k]];
        var bx = ex.x + 96 + k * 40;
        out.push(svgBox(bx, ex.y, 32, 30, '#13203c', c.color, 6));
        out.push(svgText(bx + 16, ex.y + 20, c.x, c.color, 14, 'middle', 700));
      }
    }
    out.push(svgText(40, 238, 'WGSL 支持 .xyzw 和 .rgba，没有 .stpq；swizzle 可以任意组合、重复、重排。', '#6b7c9c', 10.5));
    out.push('</g></svg>');
    return out.join('');
  }

  function functionShapesSvg() {
    var panels = [
      { title: 'mix(0.2, 0.8, x)', fn: function (x) { return 0.2 + 0.6 * x; } },
      { title: 'smoothstep(0.2, 0.8, x)', fn: function (x) { var t = Math.max(0, Math.min(1, (x - 0.2) / 0.6)); return t * t * (3 - 2 * t); } },
      { title: 'step(0.5, x)', fn: function (x) { return x < 0.5 ? 0 : 1; } },
      { title: 'fract(3x)', fn: function (x) { return x * 3 - Math.floor(x * 3); } },
    ];
    var out = [];
    out.push('<svg viewBox="0 0 860 220" width="860" height="220" style="min-width:640px" role="img" aria-label="GLSL function shapes">');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="11">');
    for (var i = 0; i < panels.length; i++) {
      var px = 20 + i * 210;
      var py = 34;
      var pw = 190;
      var ph = 140;
      out.push(svgText(px + pw / 2, 22, panels[i].title, '#e8eefb', 12, 'middle', 700));
      out.push(svgBox(px, py, pw, ph, '#0a1020', '#2a3f6b'));
      out.push('<line x1="' + (px + pw / 2) + '" y1="' + py + '" x2="' + (px + pw / 2) + '" y2="' + (py + ph) + '" stroke="#1b2a4a" stroke-width="1"/>');
      out.push('<line x1="' + px + '" y1="' + (py + ph / 2) + '" x2="' + (px + pw) + '" y2="' + (py + ph / 2) + '" stroke="#1b2a4a" stroke-width="1"/>');
      var pts = [];
      var N = 80;
      var prevY = null;
      var prevSy = null;
      for (var s = 0; s <= N; s++) {
        var x = s / N;
        var y = panels[i].fn(x);
        var sx = px + 10 + x * (pw - 20);
        var sy = py + ph - 10 - y * (ph - 20);
        if (s === 0) {
          pts.push('M' + sx.toFixed(1) + ' ' + sy.toFixed(1));
        } else if (prevY !== null && Math.abs(y - prevY) > 0.5) {
          pts.push('L' + sx.toFixed(1) + ' ' + prevSy.toFixed(1));
          pts.push('L' + sx.toFixed(1) + ' ' + sy.toFixed(1));
        } else {
          pts.push('L' + sx.toFixed(1) + ' ' + sy.toFixed(1));
        }
        prevY = y;
        prevSy = sy;
      }
      out.push('<path d="' + pts.join(' ') + '" fill="none" stroke="#4cc9f0" stroke-width="2"/>');
      out.push(svgText(px + 6, py + ph - 4, '0', '#6b7c9c', 9));
      out.push(svgText(px + pw - 6, py + ph - 4, '1', '#6b7c9c', 9, 'end'));
      out.push(svgText(px + 6, py + 12, '1', '#6b7c9c', 9));
    }
    out.push('</g></svg>');
    return out.join('');
  }

  function varyingInterpSvg() {
    var A = [20, 200], B = [240, 200], C = [130, 20];
    var area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    function weights(P) {
      var lA = ((B[0] - P[0]) * (C[1] - P[1]) - (B[1] - P[1]) * (C[0] - P[0])) / area;
      var lB = ((C[0] - P[0]) * (A[1] - P[1]) - (C[1] - P[1]) * (A[0] - P[0])) / area;
      return [lA, lB, 1 - lA - lB];
    }
    function colorAt(P) {
      var w = weights(P);
      var r = Math.round(Math.max(0, Math.min(1, w[0])) * 255);
      var g = Math.round(Math.max(0, Math.min(1, w[1])) * 255);
      var b = Math.round(Math.max(0, Math.min(1, w[2])) * 255);
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    }
    var out = [];
    out.push('<svg viewBox="0 0 860 300" width="860" height="300" style="min-width:640px" role="img" aria-label="Varying interpolation">');
    out.push('<defs><clipPath id="ch08-var-clip"><polygon points="' + A[0] + ',' + A[1] + ' ' + B[0] + ',' + B[1] + ' ' + C[0] + ',' + C[1] + '"/></clipPath>' + svgMarker('ch08-var-arrow', '#4cc9f0') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="11">');
    out.push(svgText(150, 22, '顶点颜色（每顶点一份）', '#e8eefb', 12, 'middle', 700));
    out.push('<g transform="translate(20,20)" clip-path="url(#ch08-var-clip)">');
    for (var gy = 0; gy < 12; gy++) {
      for (var gx = 0; gx < 14; gx++) {
        var cx = gx * 20 + 10;
        var cy = gy * 20 + 10;
        out.push('<rect x="' + (gx * 20) + '" y="' + (gy * 20) + '" width="20" height="20" fill="' + colorAt([cx, cy]) + '"/>');
      }
    }
    out.push('</g>');
    out.push('<g transform="translate(20,20)">');
    out.push('<polygon points="' + A[0] + ',' + A[1] + ' ' + B[0] + ',' + B[1] + ' ' + C[0] + ',' + C[1] + '" fill="none" stroke="#e8eefb" stroke-width="1.5"/>');
    out.push('</g>');
    var verts = [
      { p: [A[0] + 20, A[1] + 20], c: '#ff6b6b', l: 'A (1,0,0)', dx: 0, dy: 22, anchor: 'middle' },
      { p: [B[0] + 20, B[1] + 20], c: '#3ddc97', l: 'B (0,1,0)', dx: 0, dy: 22, anchor: 'middle' },
      { p: [C[0] + 20, C[1] + 20], c: '#4cc9f0', l: 'C (0,0,1)', dx: 10, dy: 4, anchor: 'start' },
    ];
    for (var v = 0; v < verts.length; v++) {
      out.push('<circle cx="' + verts[v].p[0] + '" cy="' + verts[v].p[1] + '" r="5" fill="' + verts[v].c + '" stroke="#fff" stroke-width="1.5"/>');
      out.push(svgText(verts[v].p[0] + verts[v].dx, verts[v].p[1] + verts[v].dy, verts[v].l, verts[v].c, 10.5, verts[v].anchor));
    }
    out.push(svgArrow(310, 140, 390, 140, '#4cc9f0', 'ch08-var-arrow'));
    out.push(svgText(350, 128, '光栅化', '#93a4c3', 10, 'middle'));
    out.push(svgText(350, 158, '+ 插值', '#93a4c3', 10, 'middle'));
    var ox = 420, oy = 20;
    out.push(svgText(ox + 140, 22, '片元颜色（每像素一份）', '#e8eefb', 12, 'middle', 700));
    for (var py = 0; py < 12; py++) {
      for (var px = 0; px < 14; px++) {
        var lx = px * 20 + 10;
        var ly = py * 20 + 10;
        var w = weights([lx, ly]);
        var inside = w[0] >= 0 && w[1] >= 0 && w[2] >= 0;
        var fill = inside ? colorAt([lx, ly]) : '#0a1020';
        out.push('<rect x="' + (ox + px * 20) + '" y="' + (oy + py * 20) + '" width="20" height="20" fill="' + fill + '" stroke="#1b2a4a" stroke-width="0.6"/>');
        out.push('<circle cx="' + (ox + lx) + '" cy="' + (oy + ly) + '" r="1.6" fill="' + (inside ? '#ffffff' : '#3a4a6a') + '"/>');
      }
    }
    out.push('<polygon points="' + (ox + A[0]) + ',' + (oy + A[1]) + ' ' + (ox + B[0]) + ',' + (oy + B[1]) + ' ' + (ox + C[0]) + ',' + (oy + C[1]) + '" fill="none" stroke="#e8eefb" stroke-width="1.5"/>');
    out.push(svgText(430, 286, '顶点颜色为红/绿/蓝时，插值颜色就是 (λA, λB, λC)；片元着色器拿到的 v_color 已经是插值后的值。', '#93a4c3', 10.5, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function coordSpacesSvg() {
    var spaces = [
      { name: 'Local', sub: '模型空间', note: ['建模坐标'] },
      { name: 'World', sub: '世界空间', note: ['场景中的位置'] },
      { name: 'View', sub: '观察空间', note: ['相机在原点', '看向 -z'] },
      { name: 'Clip', sub: '裁剪空间', note: ['-w ≤ x,y,z ≤ w'] },
      { name: 'NDC', sub: '归一化', note: ['x,y ∈ [-1,1]', 'z: GL [-1,1]', 'GPU [0,1]'] },
      { name: 'Screen', sub: '屏幕像素', note: ['像素坐标', 'GL 左下 / GPU 左上'] },
    ];
    var ops = ['× M', '× V', '× P', '÷ w', 'viewport'];
    var out = [];
    out.push('<svg viewBox="0 0 860 320" width="860" height="320" style="min-width:640px" role="img" aria-label="Coordinate spaces">');
    out.push('<defs>' + svgMarker('ch08-cs-arrow', '#4cc9f0') + svgMarker('ch08-cs-arrow2', '#7c5cff') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="11">');
    for (var i = 0; i < spaces.length; i++) {
      var x = 25 + i * 140;
      out.push(svgBox(x, 50, 110, 54, '#13203c', i === 3 ? '#ffb703' : i === 4 ? '#7c5cff' : '#2a3f6b'));
      out.push(svgText(x + 55, 72, spaces[i].name, '#e8eefb', 12.5, 'middle', 700));
      out.push(svgText(x + 55, 90, spaces[i].sub, '#93a4c3', 10, 'middle'));
      for (var n = 0; n < spaces[i].note.length; n++) {
        out.push(svgText(x + 55, 124 + n * 14, spaces[i].note[n], '#93a4c3', 9.5, 'middle'));
      }
      if (i < spaces.length - 1) {
        out.push(svgArrow(x + 112, 77, x + 138, 77, '#4cc9f0', 'ch08-cs-arrow'));
        out.push(svgText(x + 125, 40, ops[i], '#ffb703', 10, 'middle'));
      }
    }
    out.push(svgText(60, 190, 'WebGL / OpenGL · 原点左下', '#4cc9f0', 11, 'start', 700));
    out.push(svgBox(80, 205, 140, 80, '#0a1020', '#2a3f6b', 6));
    out.push('<circle cx="80" cy="285" r="4" fill="#4cc9f0"/>');
    out.push(svgArrow(80, 285, 130, 285, '#4cc9f0', 'ch08-cs-arrow'));
    out.push(svgArrow(80, 285, 80, 235, '#4cc9f0', 'ch08-cs-arrow'));
    out.push(svgText(86, 300, 'gl_FragCoord (0,0)', '#93a4c3', 9.5, 'start'));
    out.push(svgText(230, 300, 'x →', '#4cc9f0', 9.5, 'start'));
    out.push(svgText(60, 220, 'y ↑', '#4cc9f0', 9.5, 'start'));
    out.push(svgText(500, 190, 'WebGPU / Canvas 2D / DOM · 原点左上', '#7c5cff', 11, 'start', 700));
    out.push(svgBox(520, 205, 140, 80, '#0a1020', '#2a3f6b', 6));
    out.push('<circle cx="520" cy="205" r="4" fill="#7c5cff"/>');
    out.push(svgArrow(520, 205, 570, 205, '#7c5cff', 'ch08-cs-arrow2'));
    out.push(svgArrow(520, 205, 520, 255, '#7c5cff', 'ch08-cs-arrow2'));
    out.push(svgText(526, 300, '@builtin(position) (0,0)', '#93a4c3', 9.5, 'start'));
    out.push(svgText(670, 300, 'x →', '#7c5cff', 9.5, 'start'));
    out.push(svgText(500, 220, 'y ↓', '#7c5cff', 9.5, 'start'));
    out.push(svgText(430, 250, '同一张图，y 方向相反', '#6b7c9c', 10, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function backendCompareSvg() {
    var cols = [
      { x: 120, title: 'WebGPU · WGSL', color: '#7c5cff' },
      { x: 360, title: 'WebGL2 · GLSL ES 3.00', color: '#4cc9f0' },
      { x: 600, title: 'WebGL1 · GLSL ES 1.00', color: '#ffb703' },
    ];
    var rows = [
      { label: '着色器', cells: ['一个模块 @vertex / @fragment', '两个着色器 in / out', '两个着色器 attribute / varying'] },
      { label: 'Uniform', cells: ['@group(0) @binding(0) buffer', '全局 uniform（或 UBO）', '全局 uniform'] },
      { label: '纹理', cells: ['texture_2d + sampler 分开', 'sampler2D + texture()', 'sampler2D + texture2D()'] },
      { label: 'NDC z', cells: ['[0, 1]', '[-1, 1]', '[-1, 1]'] },
      { label: '原点', cells: ['纹理/片元：左上', '纹理/片元：左下', '纹理/片元：左下'] },
      { label: '插值', cells: ['@interpolate(perspective/linear/flat)', 'smooth / flat', '无（全部透视校正）'] },
    ];
    var out = [];
    out.push('<svg viewBox="0 0 860 330" width="860" height="330" style="min-width:640px" role="img" aria-label="Backend comparison">');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    for (var c = 0; c < cols.length; c++) {
      out.push(svgBox(cols[c].x, 16, 230, 34, '#13203c', cols[c].color));
      out.push(svgText(cols[c].x + 115, 38, cols[c].title, cols[c].color, 11.5, 'middle', 700));
    }
    for (var r = 0; r < rows.length; r++) {
      var y = 58 + r * 42;
      out.push(svgText(20, y + 23, rows[r].label, '#93a4c3', 10.5, 'start', 700));
      for (var c2 = 0; c2 < cols.length; c2++) {
        out.push(svgBox(cols[c2].x, y, 230, 36, '#0a1020', '#1b2a4a', 6));
        var cell = rows[r].cells[c2];
        var size = cell.length > 32 ? 9 : 10;
        out.push(svgText(cols[c2].x + 115, y + 22, cell, '#cfe0fb', size, 'middle'));
      }
    }
    out.push(svgText(430, 322, 'WebGPU 的绑定组 / 采样器 / NDC z 与 WebGL 不同，写跨后端着色器时要特别注意。', '#6b7c9c', 10, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function debugColorsSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 240" width="860" height="240" style="min-width:640px" role="img" aria-label="Shader debugging colors">');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    var panels = [
      { x: 30, title: '正常输出', code: 'mix(violet, cyan, value)' },
      { x: 310, title: '灰度调试：vec3(value)', code: 'gl_FragColor = vec4(vec3(value), 1.0);' },
      { x: 590, title: '通道调试：vec4(v_uv, 0, 1)', code: 'gl_FragColor = vec4(v_uv, 0.0, 1.0);' },
    ];
    for (var p = 0; p < panels.length; p++) {
      var px = panels[p].x;
      out.push(svgText(px + 120, 24, panels[p].title, '#e8eefb', 11.5, 'middle', 700));
      for (var j = 0; j < 8; j++) {
        for (var i = 0; i < 12; i++) {
          var u = (i + 0.5) / 12;
          var v = 1 - (j + 0.5) / 8;
          var dist = Math.sqrt((u - 0.5) * (u - 0.5) + (v - 0.5) * (v - 0.5)) * 2;
          var value = Math.max(0, Math.min(1, 1 - dist));
          var r, g, b;
          if (p === 0) {
            r = Math.round(124 + (76 - 124) * value);
            g = Math.round(92 + (201 - 92) * value);
            b = Math.round(255 + (240 - 255) * value);
          } else if (p === 1) {
            r = g = b = Math.round(value * 255);
          } else {
            r = Math.round(u * 255);
            g = Math.round(v * 255);
            b = 0;
          }
          out.push('<rect x="' + (px + i * 20) + '" y="' + (40 + j * 20) + '" width="20" height="20" fill="rgb(' + r + ',' + g + ',' + b + ')"/>');
        }
      }
      out.push('<rect x="' + px + '" y="40" width="240" height="160" fill="none" stroke="#2a3f6b"/>');
      out.push(svgText(px + 120, 222, panels[p].code, '#93a4c3', 9.5, 'middle'));
    }
    out.push('</g></svg>');
    return out.join('');
  }

  function lightingPipelineSvg() {
    var stages = [
      { title: 'base color', sub: '纹理 × 顶点色', color: '#2a3f6b' },
      { title: 'diffuse', sub: 'max(dot(N,L),0)', color: '#ffb703' },
      { title: 'hemisphere', sub: 'mix(ground, ambient)', color: '#ffb703' },
      { title: 'fog', sub: '1 - exp(-d²·depth²)', color: '#ffb703' },
      { title: 'ACES', sub: '先于 clamp 的 HDR 曲线', color: '#7c5cff' },
      { title: '输出传递', sub: 'sRGB 分段 / 1/1.15 gamma', color: '#4cc9f0' },
    ];
    var out = [];
    out.push('<svg viewBox="0 0 860 220" width="860" height="220" style="min-width:640px" role="img" aria-label="Lighting and tonemap pipeline">');
    out.push('<defs>' + svgMarker('ch08-lp-arrow', '#4cc9f0') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    out.push('<line x1="20" y1="36" x2="560" y2="36" stroke="#ffb703" stroke-width="1.2"/>');
    out.push(svgText(290, 28, '线性空间（光照计算）', '#ffb703', 10.5, 'middle', 700));
    out.push('<line x1="580" y1="36" x2="840" y2="36" stroke="#4cc9f0" stroke-width="1.2"/>');
    out.push(svgText(710, 28, '显示空间（编码）', '#4cc9f0', 10.5, 'middle', 700));
    for (var i = 0; i < stages.length; i++) {
      var x = 20 + i * 140;
      out.push(svgBox(x, 60, 120, 64, '#13203c', stages[i].color));
      out.push(svgText(x + 60, 84, stages[i].title, '#e8eefb', 11.5, 'middle', 700));
      out.push(svgText(x + 60, 104, stages[i].sub, '#93a4c3', 9, 'middle'));
      if (i < stages.length - 1) {
        out.push(svgArrow(x + 122, 92, x + 138, 92, '#4cc9f0', 'ch08-lp-arrow'));
      }
    }
    out.push(svgText(430, 160, '在线性空间做光照，最后做 tonemap 和输出传递函数；gfx 默认 colorSpace: \'linear\' 用 ACES + 1/1.15 gamma lift，', '#93a4c3', 10, 'middle'));
    out.push(svgText(430, 178, 'colorSpace: \'srgb\' 用标准 sRGB 分段曲线；u_useTonemap = 2 时跳过本阶段，输出线性 HDR 交给后处理。', '#93a4c3', 10, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function pbrVectorsSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 280" width="860" height="280" style="min-width:640px" role="img" aria-label="Cook-Torrance BRDF vectors">');
    out.push('<defs>' + svgMarker('ch08-pbr-arrow', '#4cc9f0') + svgMarker('ch08-pbr-arrow2', '#ffb703') + svgMarker('ch08-pbr-arrow3', '#3ddc97') + svgMarker('ch08-pbr-arrow4', '#7c5cff') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    out.push(svgText(220, 24, '表面一点的四个方向', '#e8eefb', 12, 'middle', 700));
    out.push('<rect x="40" y="200" width="360" height="40" fill="rgba(76,201,240,0.06)" stroke="#2a3f6b"/>');
    out.push('<line x1="40" y1="200" x2="400" y2="200" stroke="#93a4c3" stroke-width="1.5"/>');
    out.push(svgArrow(220, 200, 220, 80, '#4cc9f0', 'ch08-pbr-arrow'));
    out.push(svgArrow(220, 200, 289, 102, '#ffb703', 'ch08-pbr-arrow2'));
    out.push(svgArrow(220, 200, 122, 131, '#3ddc97', 'ch08-pbr-arrow3'));
    out.push(svgArrow(220, 200, 199, 82, '#7c5cff', 'ch08-pbr-arrow4'));
    out.push('<circle cx="220" cy="200" r="4" fill="#e8eefb"/>');
    out.push(svgText(232, 86, 'N', '#4cc9f0', 12, 'start', 700));
    out.push(svgText(296, 104, 'L', '#ffb703', 12, 'start', 700));
    out.push(svgText(108, 136, 'V', '#3ddc97', 12, 'end', 700));
    out.push(svgText(186, 78, 'H', '#7c5cff', 12, 'end', 700));
    out.push(svgText(220, 230, 'P', '#e8eefb', 11, 'middle', 700));
    out.push(svgText(220, 262, 'H = normalize(V + L)', '#7c5cff', 10.5, 'middle'));
    var cards = [
      { title: 'D · GGX 法线分布', sub: '微表面法线对齐 H 的比例', color: '#ffb703' },
      { title: 'G · Smith 几何项', sub: '微表面互相遮挡的比例', color: '#3ddc97' },
      { title: 'F · Schlick 菲涅尔', sub: 'F0 + (1 - F0)(1 - V·H)^5', color: '#4cc9f0' },
    ];
    for (var i = 0; i < cards.length; i++) {
      var y = 40 + i * 72;
      out.push(svgBox(460, y, 370, 60, '#13203c', cards[i].color));
      out.push(svgText(480, y + 26, cards[i].title, cards[i].color, 11.5, 'start', 700));
      out.push(svgText(480, y + 46, cards[i].sub, '#93a4c3', 10, 'start'));
    }
    out.push(svgText(645, 268, 'specular = D * G * F / (4 * N·V * N·L)', '#cfe0fb', 10.5, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function compileFlowSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 180" width="860" height="180" style="min-width:640px" role="img" aria-label="Shader compile flow">');
    out.push('<defs>' + svgMarker('ch08-cf-arrow', '#4cc9f0') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    var rows = [
      { y: 30, src: 'vertexSource', shader: 'vertexShader' },
      { y: 110, src: 'fragmentSource', shader: 'fragmentShader' },
    ];
    for (var i = 0; i < rows.length; i++) {
      var y = rows[i].y;
      out.push(svgBox(20, y, 110, 40, '#13203c', '#2a3f6b', 6));
      out.push(svgText(75, y + 25, rows[i].src, '#e8eefb', 10, 'middle'));
      out.push(svgArrow(132, y + 20, 158, y + 20, '#4cc9f0', 'ch08-cf-arrow'));
      out.push(svgBox(160, y, 150, 40, '#13203c', '#4cc9f0', 6));
      out.push(svgText(235, y + 25, 'compileShader', '#e8eefb', 10, 'middle'));
      out.push(svgArrow(312, y + 20, 338, y + 20, '#4cc9f0', 'ch08-cf-arrow'));
      out.push(svgBox(340, y, 110, 40, '#13203c', '#2a3f6b', 6));
      out.push(svgText(395, y + 25, rows[i].shader, '#e8eefb', 10, 'middle'));
      out.push(svgText(235, y + 56, '失败 → 返回 false', '#ff6b6b', 9.5, 'middle'));
    }
    out.push(svgArrow(452, 50, 478, 82, '#4cc9f0', 'ch08-cf-arrow'));
    out.push(svgArrow(452, 130, 478, 98, '#4cc9f0', 'ch08-cf-arrow'));
    out.push(svgBox(480, 70, 110, 50, '#13203c', '#7c5cff', 6));
    out.push(svgText(535, 100, 'linkProgram', '#e8eefb', 10, 'middle'));
    out.push(svgArrow(592, 95, 618, 95, '#4cc9f0', 'ch08-cf-arrow'));
    out.push(svgBox(620, 70, 110, 50, '#13203c', '#ffb703', 6));
    out.push(svgText(675, 100, 'LINK_STATUS', '#e8eefb', 10, 'middle'));
    out.push(svgText(675, 136, '失败 → 打印日志', '#ff6b6b', 9.5, 'middle'));
    out.push(svgArrow(732, 95, 758, 95, '#4cc9f0', 'ch08-cf-arrow'));
    out.push(svgBox(760, 70, 80, 50, '#13203c', '#3ddc97', 6));
    out.push(svgText(800, 100, 'program', '#e8eefb', 10, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function blendModesSvg() {
    var src = [76, 201, 240];
    var dst = [255, 183, 3];
    function rgb(c) { return 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')'; }
    var modes = [
      { name: 'source-over', formula: 'S = α, D = 1 - α', overlap: [src[0] * 0.75 + dst[0] * 0.25, src[1] * 0.75 + dst[1] * 0.25, src[2] * 0.75 + dst[2] * 0.25], alpha: 0.75 },
      { name: 'additive', formula: 'S = α, D = 1', overlap: [Math.min(255, src[0] + dst[0]), Math.min(255, src[1] + dst[1]), Math.min(255, src[2] + dst[2])], alpha: 1 },
      { name: 'multiply', formula: 'S = C_dst, D = 1 - α', overlap: [src[0] * dst[0] / 255, src[1] * dst[1] / 255, src[2] * dst[2] / 255], alpha: 1 },
      { name: 'screen', formula: 'S = 1, D = 1 - C_src', overlap: [255 - (255 - src[0]) * (255 - dst[0]) / 255, 255 - (255 - src[1]) * (255 - dst[1]) / 255, 255 - (255 - src[2]) * (255 - dst[2]) / 255], alpha: 1 },
    ];
    var out = [];
    out.push('<svg viewBox="0 0 860 200" width="860" height="200" style="min-width:640px" role="img" aria-label="Blend modes">');
    out.push('<defs>');
    for (var d = 0; d < modes.length; d++) {
      var dcx = 20 + d * 215 + 95 - 18;
      out.push('<clipPath id="ch08-blend-clip-' + d + '"><circle cx="' + dcx + '" cy="90" r="42"/></clipPath>');
    }
    out.push('</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    for (var i = 0; i < modes.length; i++) {
      var cx = 20 + i * 215 + 95;
      var cy = 90;
      out.push(svgBox(20 + i * 215, 20, 190, 140, '#0a1020', '#1b2a4a', 8));
      out.push('<circle cx="' + (cx - 18) + '" cy="' + cy + '" r="42" fill="' + rgb(dst) + '"/>');
      out.push('<circle cx="' + (cx + 18) + '" cy="' + cy + '" r="42" fill="' + rgb(src) + '" opacity="' + modes[i].alpha + '"/>');
      out.push('<circle cx="' + (cx + 18) + '" cy="' + cy + '" r="42" fill="' + rgb(modes[i].overlap) + '" clip-path="url(#ch08-blend-clip-' + i + ')"/>');
      out.push(svgText(cx, 180, modes[i].name, '#e8eefb', 11, 'middle', 700));
      out.push(svgText(cx, 194, modes[i].formula, '#93a4c3', 9, 'middle'));
    }
    out.push('</g></svg>');
    return out.join('');
  }

  function postPipelineSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 220" width="860" height="220" style="min-width:640px" role="img" aria-label="Post-processing pipeline">');
    out.push('<defs>' + svgMarker('ch08-post-arrow', '#4cc9f0') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    var boxes = [
      { x: 20, w: 110, title: 'Scene', sub: '材质 + 批处理', color: '#2a3f6b' },
      { x: 160, w: 170, title: 'HDR target', sub: 'rgba16f + sceneDepth', color: '#7c5cff' },
      { x: 360, w: 170, title: 'PostPipeline', sub: 'render(ctx, frame)', color: '#ffb703' },
      { x: 560, w: 120, title: 'drawPass', sub: '全屏 pass', color: '#4cc9f0' },
      { x: 710, w: 130, title: 'Canvas', sub: '最终图像', color: '#3ddc97' },
    ];
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      out.push(svgBox(b.x, 60, b.w, 60, '#13203c', b.color));
      out.push(svgText(b.x + b.w / 2, 84, b.title, '#e8eefb', 11.5, 'middle', 700));
      out.push(svgText(b.x + b.w / 2, 104, b.sub, '#93a4c3', 9, 'middle'));
      if (i < boxes.length - 1) {
        out.push(svgArrow(b.x + b.w + 2, 90, boxes[i + 1].x - 2, 90, '#4cc9f0', 'ch08-post-arrow'));
      }
    }
    out.push(svgText(245, 142, 'sceneColor + sceneDepth', '#7c5cff', 9.5, 'middle'));
    out.push(svgText(445, 158, 'ctx.drawPass({ fragment, wgsl?, uniforms, textures })', '#ffb703', 9.5, 'middle'));
    out.push(svgText(430, 178, 'post 开启时 u_useTonemap = 2、u_srgbOut = 0：场景保持线性，由 pipeline 负责 tonemap / 输出编码。', '#93a4c3', 10, 'middle'));
    out.push(svgText(430, 198, '回退 copy：ACES + pow(c, 1/2.2)（近似 sRGB；标准 sRGB 是分段曲线）。', '#6b7c9c', 10, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }


  // ---------------------------------------------------------------------------
  // Playground lessons
  // ---------------------------------------------------------------------------
  var LESSONS = [
    {
      id: 'uv',
      title: '1 · 颜色与 UV',
      desc: 'v_uv 是 0..1 的纹理坐标。fract(x) 取小数部分，把连续坐标变成 0..1 的锯齿波；step(0.5, x) 把它切成 0/1 条纹；mix(a, b, t) 按 t 混合两种颜色。u_scale 控制条纹密度，u_time 让条纹滚动。',
      source: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        'uniform float u_time;',
        'uniform float u_scale;',
        'uniform vec3 u_color;',
        '',
        'void main() {',
        '  // v_uv is 0..1 across the quad; scale it to repeat stripes',
        '  vec2 uv = v_uv * u_scale;',
        '  // fract() repeats every integer: sawtooth 0..1',
        '  float stripes = step(0.5, fract(uv.y + u_time * 0.25));',
        '  // mix() blends two colors by a factor t',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, v_uv.x);',
        '  col = mix(col, col * 0.35, stripes);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      controls: [
        { name: 'scale', label: '条纹密度 (u_scale)', min: 1, max: 16, step: 1, value: 6 },
        { name: 'speed', label: '时间速度 (u_time)', min: 0, max: 2, step: 0.05, value: 0.6 },
        { name: 'color', label: '主色 (u_color)', type: 'color', value: '#4cc9f0' },
      ],
    },
    {
      id: 'sdf',
      title: '2 · SDF 圆角矩形',
      desc: 'SDF（有符号距离场）返回点到形状边界的距离：内部为负，外部为正。smoothstep(-aa, aa, d) 在边界附近约一个像素的宽度内平滑过渡，这就是不依赖 MSAA 的抗锯齿。圆角矩形用 abs(p) 折叠到第一象限，再减去圆角半径。',
      source: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        'uniform vec2 u_resolution;',
        'uniform float u_scale;',
        'uniform vec3 u_color;',
        '',
        '// Signed distance to a rounded box (half-size b, corner radius r)',
        'float sdRoundBox(vec2 p, vec2 b, float r) {',
        '  vec2 q = abs(p) - b + r;',
        '  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;',
        '}',
        '',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * 2.0;',
        '  float d = sdRoundBox(p, vec2(0.55, 0.35) * u_scale, 0.12);',
        '  // Anti-aliased edge: smoothstep over roughly one pixel',
        '  float aa = 0.01;',
        '  float mask = 1.0 - smoothstep(-aa, aa, d);',
        '  vec3 bg = vec3(0.05, 0.08, 0.16);',
        '  vec3 col = mix(bg, u_color, mask);',
        '  // Visualize the distance field as a glow outside the shape',
        '  col += u_color * 0.18 * exp(-abs(d) * 8.0);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      controls: [
        { name: 'scale', label: '形状大小 (u_scale)', min: 0.4, max: 1.6, step: 0.02, value: 1 },
        { name: 'speed', label: '时间速度 (u_time)', min: 0, max: 2, step: 0.05, value: 1 },
        { name: 'color', label: '主色 (u_color)', type: 'color', value: '#7c5cff' },
      ],
    },
    {
      id: 'polar',
      title: '3 · 极坐标与万花筒',
      desc: '极坐标把 (x, y) 变成 (r, θ)：r = length(p)，θ = atan(p.y, p.x)。mod(θ, sector) 把角度折叠成 N 个扇形，abs(θ - sector/2) 再镜像一次，就得到万花筒。fract(r * k) 生成同心圆环。',
      source: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        'uniform vec2 u_resolution;',
        'uniform float u_time;',
        'uniform float u_scale;',
        'uniform vec3 u_color;',
        '',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * 2.0;',
        '  // Polar coordinates: radius and angle',
        '  float r = length(p);',
        '  float a = atan(p.y, p.x);',
        '  // Kaleidoscope: fold the angle into N wedges',
        '  float wedges = max(floor(u_scale), 1.0);',
        '  float sector = 6.2831853 / wedges;',
        '  a = mod(a + u_time * 0.3, sector);',
        '  a = abs(a - sector * 0.5);',
        '  // Rebuild a point from the folded polar coordinates',
        '  vec2 q = vec2(cos(a), sin(a)) * r;',
        '  // Repeat rings with fract()',
        '  float rings = abs(fract(r * 4.0 - u_time * 0.5) - 0.5);',
        '  float mask = 1.0 - smoothstep(0.02, 0.08, rings);',
        '  float glow = 1.0 - smoothstep(0.0, 0.5, length(q - vec2(0.35, 0.0)));',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, mask * (1.0 - smoothstep(0.2, 1.2, r)));',
        '  col += u_color * 0.25 * glow;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      controls: [
        { name: 'scale', label: '扇形数 (u_scale)', min: 2, max: 12, step: 1, value: 6 },
        { name: 'speed', label: '时间速度 (u_time)', min: 0, max: 2, step: 0.05, value: 1 },
        { name: 'color', label: '主色 (u_color)', type: 'color', value: '#f472b6' },
      ],
    },
    {
      id: 'noise',
      title: '4 · 噪声与 fbm',
      desc: '噪声的本质是“可重复的随机”：hash(p) 把坐标变成伪随机数，noise(p) 在四个整数格点之间做双线性插值（用 f*f*(3-2f) 平滑），fbm 把多个频率翻倍、振幅减半的噪声叠加起来，得到自然的云雾纹理。',
      source: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        'uniform vec2 u_resolution;',
        'uniform float u_time;',
        'uniform float u_scale;',
        'uniform vec3 u_color;',
        '',
        '// Deterministic hash: 2D point -> pseudo-random 0..1',
        'float hash(vec2 p) {',
        '  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);',
        '}',
        '',
        '// Value noise: bilinear blend of four corner hashes',
        'float noise(vec2 p) {',
        '  vec2 i = floor(p);',
        '  vec2 f = fract(p);',
        '  vec2 u = f * f * (3.0 - 2.0 * f);',
        '  float a = hash(i);',
        '  float b = hash(i + vec2(1.0, 0.0));',
        '  float c = hash(i + vec2(0.0, 1.0));',
        '  float d = hash(i + vec2(1.0, 1.0));',
        '  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);',
        '}',
        '',
        '// Fractal Brownian motion: sum octaves of noise',
        'float fbm(vec2 p) {',
        '  float sum = 0.0;',
        '  float amp = 0.5;',
        '  for (int i = 0; i < 5; i++) {',
        '    sum += amp * noise(p);',
        '    p *= 2.0;',
        '    amp *= 0.5;',
        '  }',
        '  return sum;',
        '}',
        '',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * u_scale;',
        '  p += vec2(u_time * 0.15, 0.0);',
        '  float n = fbm(p);',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, n);',
        '  col += vec3(0.15, 0.05, 0.25) * smoothstep(0.55, 0.85, n);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      controls: [
        { name: 'scale', label: '噪声尺度 (u_scale)', min: 1, max: 8, step: 0.1, value: 3 },
        { name: 'speed', label: '时间速度 (u_time)', min: 0, max: 2, step: 0.05, value: 1 },
        { name: 'color', label: '主色 (u_color)', type: 'color', value: '#3ddc97' },
      ],
    },
    {
      id: 'light',
      title: '5 · 2D 光照',
      desc: 'SDF 的梯度就是表面法线：在 p 附近取两个偏移采样，差分得到 (∂d/∂x, ∂d/∂y)，归一化后就是 N。dot(N, L) 是 Lambert 漫反射，pow(dot(N, H), 32) 是 Blinn-Phong 高光，H 是光线与视线方向的半程向量。',
      source: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        'uniform vec2 u_resolution;',
        'uniform float u_time;',
        'uniform float u_scale;',
        'uniform vec3 u_color;',
        '',
        'float sdCircle(vec2 p, float r) {',
        '  return length(p) - r;',
        '}',
        '',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * 2.0;',
        '  float r = 0.55 * u_scale;',
        '  float d = sdCircle(p, r);',
        '  float mask = 1.0 - smoothstep(-0.01, 0.01, d);',
        '',
        '  // SDF gradient = surface normal (points away from the shape)',
        '  vec2 e = vec2(0.002, 0.0);',
        '  vec2 g = vec2(',
        '    sdCircle(p + e.xy, r) - sdCircle(p - e.xy, r),',
        '    sdCircle(p + e.yx, r) - sdCircle(p - e.yx, r)',
        '  );',
        '  vec2 n = g / max(length(g), 1e-5);',
        '',
        '  // Light direction rotates slowly around the shape',
        '  vec2 l = normalize(vec2(cos(u_time), sin(u_time)));',
        '  float diff = max(dot(n, l), 0.0);',
        '  // Blinn-Phong specular: half vector between light and view (0, 1)',
        '  vec2 h = normalize(l + vec2(0.0, 1.0) + vec2(1e-5, 0.0));',
        '  float spec = pow(max(dot(n, h), 0.0), 32.0);',
        '',
        '  vec3 base = u_color * (0.15 + 0.85 * diff);',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), base + vec3(spec), mask);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      controls: [
        { name: 'scale', label: '半径 (u_scale)', min: 0.4, max: 1.2, step: 0.02, value: 0.8 },
        { name: 'speed', label: '时间速度 (u_time)', min: 0, max: 2, step: 0.05, value: 1 },
        { name: 'color', label: '主色 (u_color)', type: 'color', value: '#ffb703' },
      ],
    },
    {
      id: 'post',
      title: '6 · 后处理',
      desc: '后处理不改变几何，只对已经渲染好的图像做二次加工：色差（chromatic aberration）把 R/B 通道沿径向错开采样；扫描线用 sin 调制亮度；暗角（vignette）按到中心的距离压暗边缘。',
      source: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        'uniform vec2 u_resolution;',
        'uniform float u_time;',
        'uniform float u_scale;',
        'uniform vec3 u_color;',
        '',
        '// A simple procedural scene to post-process',
        'vec3 scene(vec2 uv) {',
        '  vec2 p = uv - 0.5;',
        '  float d = length(p);',
        '  float ring = 1.0 - smoothstep(0.0, 0.02, abs(d - 0.28));',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, ring);',
        '  col += u_color * 0.4 * (1.0 - smoothstep(0.0, 0.35, d));',
        '  return col;',
        '}',
        '',
        'void main() {',
        '  vec2 uv = v_uv;',
        '  // Chromatic aberration: sample R and B at slightly offset UVs',
        '  float ca = 0.004 * u_scale;',
        '  vec2 dir = uv - 0.5;',
        '  float r = scene(uv + dir * ca).r;',
        '  float g = scene(uv).g;',
        '  float b = scene(uv - dir * ca).b;',
        '  vec3 col = vec3(r, g, b);',
        '',
        '  // Scanlines: darken every other row',
        '  float scan = 0.85 + 0.15 * sin(uv.y * u_resolution.y * 1.2 + u_time * 4.0);',
        '  col *= scan;',
        '',
        '  // Vignette: darken toward the corners',
        '  float vig = 1.0 - smoothstep(0.25, 0.85, length(uv - 0.5));',
        '  col *= vig;',
        '',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      controls: [
        { name: 'scale', label: '色差强度 (u_scale)', min: 0, max: 3, step: 0.1, value: 1 },
        { name: 'speed', label: '时间速度 (u_time)', min: 0, max: 2, step: 0.05, value: 1 },
        { name: 'color', label: '主色 (u_color)', type: 'color', value: '#4cc9f0' },
      ],
    },
  ];

  // ---------------------------------------------------------------------------
  // Function visualizer definitions
  // ---------------------------------------------------------------------------
  var FUNCS = [
    {
      id: 'mix',
      label: 'mix(a, b, t)',
      formula: 'a * (1 - t) + b * t',
      desc: '线性插值：t=0 取 a，t=1 取 b。',
      params: [
        { name: 'u_p1', label: 'a', min: 0, max: 1, step: 0.01, value: 0.1 },
        { name: 'u_p2', label: 'b', min: 0, max: 1, step: 0.01, value: 0.9 },
      ],
      expr: 'mix(u_p1, u_p2, clamp(length(v_uv - 0.5) * 2.0, 0.0, 1.0))',
      graph: function (x, p) { return p.u_p1 + (p.u_p2 - p.u_p1) * x; },
    },
    {
      id: 'smoothstep',
      label: 'smoothstep(e0, e1, x)',
      formula: 't = clamp((x - e0) / (e1 - e0), 0, 1); t * t * (3 - 2 * t)',
      desc: '在 e0 到 e1 之间做 S 形平滑过渡。',
      params: [
        { name: 'u_p1', label: 'e0', min: 0, max: 0.9, step: 0.01, value: 0.25 },
        { name: 'u_p2', label: 'e1', min: 0.1, max: 1, step: 0.01, value: 0.75 },
      ],
      expr: 'smoothstep(u_p1, max(u_p2, u_p1 + 0.01), clamp(length(v_uv - 0.5) * 2.0, 0.0, 1.0))',
      graph: function (x, p) {
        var e0 = p.u_p1;
        var e1 = Math.max(p.u_p2, e0 + 0.01);
        var t = T.clamp((x - e0) / (e1 - e0), 0, 1);
        return t * t * (3 - 2 * t);
      },
    },
    {
      id: 'step',
      label: 'step(edge, x)',
      formula: 'x < edge ? 0 : 1',
      desc: '硬阶跃：x 小于 edge 返回 0，否则返回 1。',
      params: [
        { name: 'u_p1', label: 'edge', min: 0, max: 1, step: 0.01, value: 0.5 },
      ],
      expr: 'step(u_p1, clamp(length(v_uv - 0.5) * 2.0, 0.0, 1.0))',
      graph: function (x, p) { return x < p.u_p1 ? 0 : 1; },
    },
    {
      id: 'fract',
      label: 'fract(x)',
      formula: 'x - floor(x)',
      desc: '取小数部分，结果在 [0, 1)。',
      params: [
        { name: 'u_p1', label: '频率', min: 1, max: 10, step: 1, value: 4 },
      ],
      expr: 'fract(clamp(length(v_uv - 0.5) * 2.0, 0.0, 1.0) * u_p1)',
      graph: function (x, p) {
        var v = x * p.u_p1;
        return v - Math.floor(v);
      },
    },
    {
      id: 'sin',
      label: 'sin(x)',
      formula: '0.5 + 0.5 * sin(x * freq * 2π + phase)',
      desc: '正弦波：频率控制疏密，相位控制左右平移。',
      params: [
        { name: 'u_p1', label: '频率', min: 0.5, max: 6, step: 0.1, value: 2 },
        { name: 'u_p2', label: '相位', min: 0, max: 6.283, step: 0.05, value: 0 },
      ],
      expr: '0.5 + 0.5 * sin(clamp(length(v_uv - 0.5) * 2.0, 0.0, 1.0) * u_p1 * 6.2831853 + u_p2)',
      graph: function (x, p) { return 0.5 + 0.5 * Math.sin(x * p.u_p1 * Math.PI * 2 + p.u_p2); },
    },
    {
      id: 'pow',
      label: 'pow(x, p)',
      formula: 'x^p',
      desc: '幂函数：p > 1 时曲线向下凹，p < 1 时向上凸。',
      params: [
        { name: 'u_p1', label: '指数 p', min: 0.2, max: 5, step: 0.05, value: 2 },
      ],
      expr: 'pow(clamp(length(v_uv - 0.5) * 2.0, 0.0, 1.0), u_p1)',
      graph: function (x, p) { return Math.pow(x, p.u_p1); },
    },
    {
      id: 'length',
      label: 'length(v)',
      formula: 'sqrt(v.x² + v.y²)',
      desc: '向量长度：到原点的欧氏距离。',
      params: [
        { name: 'u_p1', label: '缩放', min: 0.5, max: 3, step: 0.05, value: 1 },
      ],
      expr: 'clamp(length(v_uv - 0.5) * 2.0 * u_p1, 0.0, 1.0)',
      graph: function (x, p) { return T.clamp(Math.abs(x - 0.5) * 2 * p.u_p1, 0, 1); },
    },
    {
      id: 'dot',
      label: 'dot(a, b)',
      formula: 'a.x * b.x + a.y * b.y',
      desc: '点积：衡量两个方向的夹角，光照的核心。',
      params: [
        { name: 'u_p1', label: '角度', min: 0, max: 360, step: 1, value: 45 },
      ],
      expr: 'clamp(0.5 + 0.5 * dot((v_uv - 0.5) * 2.0, vec2(cos(radians(u_p1)), sin(radians(u_p1)))), 0.0, 1.0)',
      graph: function (x, p) {
        var a = T.deg(p.u_p1);
        return T.clamp(0.5 + 0.5 * ((x * 2 - 1) * Math.cos(a)), 0, 1);
      },
    },
  ];

  // ---------------------------------------------------------------------------
  // 1D graph helper (Canvas2D)
  // ---------------------------------------------------------------------------
  function drawGraph(ctx, w, h, fn, params) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#060a14';
    ctx.fillRect(0, 0, w, h);

    var padL = 36, padR = 16, padT = 16, padB = 26;
    var gw = Math.max(1, w - padL - padR);
    var gh = Math.max(1, h - padT - padB);

    ctx.strokeStyle = 'rgba(76, 201, 240, 0.12)';
    ctx.lineWidth = 1;
    for (var i = 0; i <= 4; i++) {
      var gx = padL + (gw * i) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, padT);
      ctx.lineTo(gx, padT + gh);
      ctx.stroke();
      var gy = padT + (gh * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(padL + gw, gy);
      ctx.stroke();
    }

    ctx.fillStyle = '#6b7c9c';
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('1', padL - 6, padT);
    ctx.fillText('0', padL - 6, padT + gh);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('0', padL, padT + gh + 6);
    ctx.fillText('1', padL + gw, padT + gh + 6);
    ctx.fillText('x', padL + gw / 2, padT + gh + 6);

    var N = 200;
    var pts = [];
    for (var k = 0; k <= N; k++) {
      var x = k / N;
      var y = T.clamp(fn(x, params), 0, 1);
      pts.push([padL + x * gw, padT + (1 - y) * gh]);
    }

    ctx.beginPath();
    ctx.moveTo(pts[0][0], padT + gh);
    for (var a = 0; a < pts.length; a++) ctx.lineTo(pts[a][0], pts[a][1]);
    ctx.lineTo(pts[pts.length - 1][0], padT + gh);
    ctx.closePath();
    ctx.fillStyle = 'rgba(76, 201, 240, 0.12)';
    ctx.fill();

    ctx.beginPath();
    for (var b = 0; b < pts.length; b++) {
      if (b === 0) ctx.moveTo(pts[b][0], pts[b][1]);
      else ctx.lineTo(pts[b][0], pts[b][1]);
    }
    ctx.strokeStyle = '#4cc9f0';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  // ---------------------------------------------------------------------------
  // Three-backend shader references (WGSL / GLSL ES 3.00 / GLSL ES 1.00)
  // ---------------------------------------------------------------------------
  var QUAD_VS_WGSL = [
    'struct VOut {',
    '  @builtin(position) pos: vec4<f32>,',
    '  @location(0) uv: vec2<f32>,',
    '};',
    '',
    '@vertex',
    'fn vs_main(@location(0) p: vec2<f32>) -> VOut {',
    '  var o: VOut;',
    '  o.pos = vec4<f32>(p, 0.0, 1.0);',
    '  o.uv = p * 0.5 + vec2<f32>(0.5);',
    '  return o;',
    '}',
  ].join('\n');

  var QUAD_VS_GL2 = [
    '#version 300 es',
    'layout(location = 0) in vec2 a_position;',
    'out vec2 v_uv;',
    'void main() {',
    '  v_uv = a_position * 0.5 + 0.5;',
    '  gl_Position = vec4(a_position, 0.0, 1.0);',
    '}',
  ].join('\n');

  var QUAD_VS_GL1 = [
    'attribute vec2 a_position;',
    'varying vec2 v_uv;',
    'void main() {',
    '  v_uv = a_position * 0.5 + 0.5;',
    '  gl_Position = vec4(a_position, 0.0, 1.0);',
    '}',
  ].join('\n');

  var LIVE_NOTE = '<strong>实时演示：</strong>使用 GLSL ES 1.00（WebGL1 / WebGL2 通用）。WebGL2 版本只是换成 <code>#version 300 es</code> + <code>in/out</code> + <code>fragColor</code>；WGSL 版本把 uniform 打包进 <code>@group(0) @binding(0)</code> 的 uniform buffer。';

  var LESSON_SHADERS = [
    {
      title: 'Lesson 1 · 颜色与 UV',
      what: '输入 <code>v_uv</code>（0..1 的纹理坐标）和 <code>u_time</code> / <code>u_scale</code> / <code>u_color</code>；步骤：把 UV 乘密度 → <code>fract</code> 取小数得到重复条纹 → <code>step</code> 切成 0/1 → <code>mix</code> 混合底色和主色；输出 <code>gl_FragColor</code>。',
      wgsl: [
        'struct Uniforms {',
        '  resolution: vec2<f32>,',
        '  time: f32,',
        '  scale: f32,',
        '  color: vec4<f32>,',
        '};',
        '@group(0) @binding(0) var<uniform> u: Uniforms;',
        '',
        '@fragment',
        'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
        '  let uv = in.uv * u.scale;',
        '  let stripes = step(0.5, fract(uv.y + u.time * 0.25));',
        '  var col = mix(vec3<f32>(0.05, 0.08, 0.16), u.color.rgb, in.uv.x);',
        '  col = mix(col, col * 0.35, stripes);',
        '  return vec4<f32>(col, 1.0);',
        '}',
      ].join('\n'),
      gl2: [
        '#version 300 es',
        'precision mediump float;',
        'in vec2 v_uv;',
        'uniform float u_time;',
        'uniform float u_scale;',
        'uniform vec3 u_color;',
        'out vec4 fragColor;',
        'void main() {',
        '  vec2 uv = v_uv * u_scale;',
        '  float stripes = step(0.5, fract(uv.y + u_time * 0.25));',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, v_uv.x);',
        '  col = mix(col, col * 0.35, stripes);',
        '  fragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      gl1: LESSONS[0].source,
      note: LIVE_NOTE,
    },
    {
      title: 'Lesson 2 · SDF 圆角矩形',
      what: '输入 UV 和分辨率；步骤：把 UV 变成以中心为原点的坐标 → <code>sdRoundBox</code> 算到圆角矩形边界的距离 <code>d</code>（SDF，Signed Distance Field，有符号距离场：内部为负、外部为正）→ <code>smoothstep</code> 在边界附近做抗锯齿遮罩 → <code>mix</code> 背景和主色，再加一点距离辉光；输出颜色。',
      wgsl: [
        '// ... uniform buffer: resolution, time, scale, color',
        '@group(0) @binding(0) var<uniform> u: Uniforms;',
        'fn sdRoundBox(p: vec2<f32>, b: vec2<f32>, r: f32) -> f32 {',
        '  let q = abs(p) - b + vec2<f32>(r);',
        '  return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - r;',
        '}',
        '@fragment',
        'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
        '  let aspect = u.resolution.x / u.resolution.y;',
        '  let p = (in.uv - vec2<f32>(0.5)) * vec2<f32>(aspect, 1.0) * 2.0;',
        '  let d = sdRoundBox(p, vec2<f32>(0.55, 0.35) * u.scale, 0.12);',
        '  let mask = 1.0 - smoothstep(-0.01, 0.01, d);',
        '  var col = mix(vec3<f32>(0.05, 0.08, 0.16), u.color.rgb, mask);',
        '  col += u.color.rgb * 0.18 * exp(-abs(d) * 8.0);',
        '  return vec4<f32>(col, 1.0);',
        '}',
      ].join('\n'),
      gl2: [
        '#version 300 es',
        'precision mediump float;',
        'in vec2 v_uv;',
        '// ... uniforms: u_resolution, u_scale, u_color',
        'out vec4 fragColor;',
        'float sdRoundBox(vec2 p, vec2 b, float r) {',
        '  vec2 q = abs(p) - b + r;',
        '  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;',
        '}',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * 2.0;',
        '  float d = sdRoundBox(p, vec2(0.55, 0.35) * u_scale, 0.12);',
        '  float mask = 1.0 - smoothstep(-0.01, 0.01, d);',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, mask);',
        '  col += u_color * 0.18 * exp(-abs(d) * 8.0);',
        '  fragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      gl1: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        '// ... uniforms: u_resolution, u_scale, u_color',
        'float sdRoundBox(vec2 p, vec2 b, float r) {',
        '  vec2 q = abs(p) - b + r;',
        '  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;',
        '}',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * 2.0;',
        '  float d = sdRoundBox(p, vec2(0.55, 0.35) * u_scale, 0.12);',
        '  float mask = 1.0 - smoothstep(-0.01, 0.01, d);',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, mask);',
        '  col += u_color * 0.18 * exp(-abs(d) * 8.0);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      note: LIVE_NOTE + ' WGSL 的 <code>max(q, vec2&lt;f32&gt;(0.0))</code> 需要显式向量；其余数学与 GLSL 一致。',
    },
    {
      title: 'Lesson 3 · 极坐标与万花筒',
      what: '输入 UV；步骤：转成极坐标 <code>(r, θ)</code>（<code>r = length(p)</code>，<code>θ = atan(p.y, p.x)</code>）→ 把角度折叠成 N 个扇形并镜像 → 用 <code>fract</code> 生成同心圆环 → 用遮罩和辉光上色；输出颜色。',
      wgsl: [
        '// ... uniform buffer: resolution, time, scale, color',
        '@group(0) @binding(0) var<uniform> u: Uniforms;',
        '@fragment',
        'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
        '  let aspect = u.resolution.x / u.resolution.y;',
        '  let p = (in.uv - vec2<f32>(0.5)) * vec2<f32>(aspect, 1.0) * 2.0;',
        '  let r = length(p);',
        '  var a = atan2(p.y, p.x);',
        '  let sector = 6.2831853 / max(floor(u.scale), 1.0);',
        '  a = a + u.time * 0.3;',
        '  a = a - sector * floor(a / sector);',
        '  a = abs(a - sector * 0.5);',
        '  let q = vec2<f32>(cos(a), sin(a)) * r;',
        '  let rings = abs(fract(r * 4.0 - u.time * 0.5) - 0.5);',
        '  let mask = 1.0 - smoothstep(0.02, 0.08, rings);',
        '  let glow = 1.0 - smoothstep(0.0, 0.5, length(q - vec2<f32>(0.35, 0.0)));',
        '  var col = mix(vec3<f32>(0.05, 0.08, 0.16), u.color.rgb, mask * (1.0 - smoothstep(0.2, 1.2, r)));',
        '  col += u.color.rgb * 0.25 * glow;',
        '  return vec4<f32>(col, 1.0);',
        '}',
      ].join('\n'),
      gl2: [
        '#version 300 es',
        'precision mediump float;',
        'in vec2 v_uv;',
        '// ... uniforms: u_resolution, u_time, u_scale, u_color',
        'out vec4 fragColor;',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * 2.0;',
        '  float r = length(p);',
        '  float a = atan(p.y, p.x);',
        '  float sector = 6.2831853 / max(floor(u_scale), 1.0);',
        '  a = mod(a + u_time * 0.3, sector);',
        '  a = abs(a - sector * 0.5);',
        '  vec2 q = vec2(cos(a), sin(a)) * r;',
        '  float rings = abs(fract(r * 4.0 - u_time * 0.5) - 0.5);',
        '  float mask = 1.0 - smoothstep(0.02, 0.08, rings);',
        '  float glow = 1.0 - smoothstep(0.0, 0.5, length(q - vec2(0.35, 0.0)));',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, mask * (1.0 - smoothstep(0.2, 1.2, r)));',
        '  col += u_color * 0.25 * glow;',
        '  fragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      gl1: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        '// ... uniforms: u_resolution, u_time, u_scale, u_color',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * 2.0;',
        '  float r = length(p);',
        '  float a = atan(p.y, p.x);',
        '  float sector = 6.2831853 / max(floor(u_scale), 1.0);',
        '  a = mod(a + u_time * 0.3, sector);',
        '  a = abs(a - sector * 0.5);',
        '  vec2 q = vec2(cos(a), sin(a)) * r;',
        '  float rings = abs(fract(r * 4.0 - u_time * 0.5) - 0.5);',
        '  float mask = 1.0 - smoothstep(0.02, 0.08, rings);',
        '  float glow = 1.0 - smoothstep(0.0, 0.5, length(q - vec2(0.35, 0.0)));',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, mask * (1.0 - smoothstep(0.2, 1.2, r)));',
        '  col += u_color * 0.25 * glow;',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      note: LIVE_NOTE + ' WGSL 没有 <code>mod</code>，用 <code>x - y * floor(x / y)</code> 代替；<code>atan(y, x)</code> 在 WGSL 里叫 <code>atan2(y, x)</code>；GLSL 与 WGSL 的 <code>smoothstep</code> 都要求 low &lt; high（否则结果未定义/不确定），所以把反向写法改成了 <code>1.0 - smoothstep(lo, hi, x)</code>。',
    },
    {
      title: 'Lesson 4 · 噪声与 fbm',
      what: '输入 UV 和尺度；步骤：<code>hash</code> 把坐标变成伪随机数 → <code>noise</code> 在四个整数格点之间做双线性插值（用 <code>f*f*(3-2f)</code> 平滑）→ <code>fbm</code>（Fractal Brownian Motion，分形布朗运动）叠加 5 层频率翻倍、振幅减半的噪声 → <code>mix</code> 底色和主色；输出颜色。',
      wgsl: [
        '// ... uniform buffer: resolution, time, scale, color',
        '@group(0) @binding(0) var<uniform> u: Uniforms;',
        'fn hash(p: vec2<f32>) -> f32 {',
        '  return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453);',
        '}',
        'fn noise(p: vec2<f32>) -> f32 {',
        '  let i = floor(p);',
        '  let f = fract(p);',
        '  let u = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(hash(i), hash(i + vec2<f32>(1.0, 0.0)), u.x),',
        '             mix(hash(i + vec2<f32>(0.0, 1.0)), hash(i + vec2<f32>(1.0, 1.0)), u.x), u.y);',
        '}',
        'fn fbm(p0: vec2<f32>) -> f32 {',
        '  var p = p0;',
        '  var sum = 0.0;',
        '  var amp = 0.5;',
        '  for (var i = 0; i < 5; i++) {',
        '    sum += amp * noise(p);',
        '    p *= 2.0;',
        '    amp *= 0.5;',
        '  }',
        '  return sum;',
        '}',
        '@fragment',
        'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
        '  let aspect = u.resolution.x / u.resolution.y;',
        '  var p = (in.uv - vec2<f32>(0.5)) * vec2<f32>(aspect, 1.0) * u.scale;',
        '  p += vec2<f32>(u.time * 0.15, 0.0);',
        '  let n = fbm(p);',
        '  var col = mix(vec3<f32>(0.05, 0.08, 0.16), u.color.rgb, n);',
        '  col += vec3<f32>(0.15, 0.05, 0.25) * smoothstep(0.55, 0.85, n);',
        '  return vec4<f32>(col, 1.0);',
        '}',
      ].join('\n'),
      gl2: [
        '#version 300 es',
        'precision mediump float;',
        'in vec2 v_uv;',
        '// ... uniforms: u_resolution, u_time, u_scale, u_color',
        'out vec4 fragColor;',
        'float hash(vec2 p) {',
        '  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);',
        '}',
        'float noise(vec2 p) {',
        '  vec2 i = floor(p);',
        '  vec2 f = fract(p);',
        '  vec2 u = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),',
        '             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);',
        '}',
        'float fbm(vec2 p) {',
        '  float sum = 0.0;',
        '  float amp = 0.5;',
        '  for (int i = 0; i < 5; i++) {',
        '    sum += amp * noise(p);',
        '    p *= 2.0;',
        '    amp *= 0.5;',
        '  }',
        '  return sum;',
        '}',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * u_scale;',
        '  p += vec2(u_time * 0.15, 0.0);',
        '  float n = fbm(p);',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, n);',
        '  col += vec3(0.15, 0.05, 0.25) * smoothstep(0.55, 0.85, n);',
        '  fragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      gl1: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        '// ... uniforms: u_resolution, u_time, u_scale, u_color',
        'float hash(vec2 p) {',
        '  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);',
        '}',
        'float noise(vec2 p) {',
        '  vec2 i = floor(p);',
        '  vec2 f = fract(p);',
        '  vec2 u = f * f * (3.0 - 2.0 * f);',
        '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),',
        '             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);',
        '}',
        'float fbm(vec2 p) {',
        '  float sum = 0.0;',
        '  float amp = 0.5;',
        '  for (int i = 0; i < 5; i++) {',
        '    sum += amp * noise(p);',
        '    p *= 2.0;',
        '    amp *= 0.5;',
        '  }',
        '  return sum;',
        '}',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * u_scale;',
        '  p += vec2(u_time * 0.15, 0.0);',
        '  float n = fbm(p);',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, n);',
        '  col += vec3(0.15, 0.05, 0.25) * smoothstep(0.55, 0.85, n);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      note: LIVE_NOTE + ' WGSL 的循环写成 <code>for (var i = 0; i &lt; 5; i++)</code>，循环变量必须用 <code>var</code> 声明；其余与 GLSL 一致。',
    },
    {
      title: 'Lesson 5 · 2D 光照',
      what: '输入 UV；步骤：<code>sdCircle</code> 算圆的距离 → 用差分求 SDF 梯度得到法线 <code>n</code> → <code>dot(n, l)</code> 算 Lambert 漫反射 → Blinn-Phong 高光（半程向量 <code>h</code>）→ <code>mix</code> 背景和光照结果；输出颜色。',
      wgsl: [
        '// ... uniform buffer: resolution, time, scale, color',
        '@group(0) @binding(0) var<uniform> u: Uniforms;',
        'fn sdCircle(p: vec2<f32>, r: f32) -> f32 { return length(p) - r; }',
        '@fragment',
        'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
        '  let aspect = u.resolution.x / u.resolution.y;',
        '  let p = (in.uv - vec2<f32>(0.5)) * vec2<f32>(aspect, 1.0) * 2.0;',
        '  let r = 0.55 * u.scale;',
        '  let d = sdCircle(p, r);',
        '  let mask = 1.0 - smoothstep(-0.01, 0.01, d);',
        '  let e = vec2<f32>(0.002, 0.0);',
        '  let g = vec2<f32>(',
        '    sdCircle(p + e.xy, r) - sdCircle(p - e.xy, r),',
        '    sdCircle(p + e.yx, r) - sdCircle(p - e.yx, r)',
        '  );',
        '  let n = g / max(length(g), 1e-5);',
        '  let l = normalize(vec2<f32>(cos(u.time), sin(u.time)));',
        '  let diff = max(dot(n, l), 0.0);',
        '  let h = normalize(l + vec2<f32>(0.0, 1.0) + vec2<f32>(1e-5, 0.0));',
        '  let spec = pow(max(dot(n, h), 0.0), 32.0);',
        '  let base = u.color.rgb * (0.15 + 0.85 * diff);',
        '  let col = mix(vec3<f32>(0.05, 0.08, 0.16), base + vec3<f32>(spec), mask);',
        '  return vec4<f32>(col, 1.0);',
        '}',
      ].join('\n'),
      gl2: [
        '#version 300 es',
        'precision mediump float;',
        'in vec2 v_uv;',
        '// ... uniforms: u_resolution, u_time, u_scale, u_color',
        'out vec4 fragColor;',
        'float sdCircle(vec2 p, float r) { return length(p) - r; }',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * 2.0;',
        '  float r = 0.55 * u_scale;',
        '  float d = sdCircle(p, r);',
        '  float mask = 1.0 - smoothstep(-0.01, 0.01, d);',
        '  vec2 e = vec2(0.002, 0.0);',
        '  vec2 g = vec2(sdCircle(p + e.xy, r) - sdCircle(p - e.xy, r),',
        '                sdCircle(p + e.yx, r) - sdCircle(p - e.yx, r));',
        '  vec2 n = g / max(length(g), 1e-5);',
        '  vec2 l = normalize(vec2(cos(u_time), sin(u_time)));',
        '  float diff = max(dot(n, l), 0.0);',
        '  vec2 h = normalize(l + vec2(0.0, 1.0) + vec2(1e-5, 0.0));',
        '  float spec = pow(max(dot(n, h), 0.0), 32.0);',
        '  vec3 base = u_color * (0.15 + 0.85 * diff);',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), base + vec3(spec), mask);',
        '  fragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      gl1: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        '// ... uniforms: u_resolution, u_time, u_scale, u_color',
        'float sdCircle(vec2 p, float r) { return length(p) - r; }',
        'void main() {',
        '  float aspect = u_resolution.x / u_resolution.y;',
        '  vec2 p = (v_uv - 0.5) * vec2(aspect, 1.0) * 2.0;',
        '  float r = 0.55 * u_scale;',
        '  float d = sdCircle(p, r);',
        '  float mask = 1.0 - smoothstep(-0.01, 0.01, d);',
        '  vec2 e = vec2(0.002, 0.0);',
        '  vec2 g = vec2(sdCircle(p + e.xy, r) - sdCircle(p - e.xy, r),',
        '                sdCircle(p + e.yx, r) - sdCircle(p - e.yx, r));',
        '  vec2 n = g / max(length(g), 1e-5);',
        '  vec2 l = normalize(vec2(cos(u_time), sin(u_time)));',
        '  float diff = max(dot(n, l), 0.0);',
        '  vec2 h = normalize(l + vec2(0.0, 1.0) + vec2(1e-5, 0.0));',
        '  float spec = pow(max(dot(n, h), 0.0), 32.0);',
        '  vec3 base = u_color * (0.15 + 0.85 * diff);',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), base + vec3(spec), mask);',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      note: LIVE_NOTE + ' WGSL 的 <code>pow</code> 同样要求底数 ≥ 0；<code>normalize</code>、<code>dot</code>、<code>max</code> 与 GLSL 同名。',
    },
    {
      title: 'Lesson 6 · 后处理',
      what: '输入 UV；步骤：<code>scene()</code> 画一个圆环场景 → 对 R/B 通道沿径向偏移采样做色差（chromatic aberration）→ 乘扫描线 → 乘暗角（vignette）；输出颜色。后处理（post-processing）就是“对已经画好的图像再做一次加工”。',
      wgsl: [
        '// ... uniform buffer: resolution, time, scale, color',
        '@group(0) @binding(0) var<uniform> u: Uniforms;',
        'fn scene(uv: vec2<f32>) -> vec3<f32> {',
        '  let d = length(uv - vec2<f32>(0.5));',
        '  let ring = 1.0 - smoothstep(0.0, 0.02, abs(d - 0.28));',
        '  var col = mix(vec3<f32>(0.05, 0.08, 0.16), u.color.rgb, ring);',
        '  col += u.color.rgb * 0.4 * (1.0 - smoothstep(0.0, 0.35, d));',
        '  return col;',
        '}',
        '@fragment',
        'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
        '  let uv = in.uv;',
        '  let ca = 0.004 * u.scale;',
        '  let dir = uv - vec2<f32>(0.5);',
        '  var col = vec3<f32>(scene(uv + dir * ca).r, scene(uv).g, scene(uv - dir * ca).b);',
        '  col *= 0.85 + 0.15 * sin(uv.y * u.resolution.y * 1.2 + u.time * 4.0);',
        '  col *= 1.0 - smoothstep(0.25, 0.85, length(uv - vec2<f32>(0.5)));',
        '  return vec4<f32>(col, 1.0);',
        '}',
      ].join('\n'),
      gl2: [
        '#version 300 es',
        'precision mediump float;',
        'in vec2 v_uv;',
        '// ... uniforms: u_resolution, u_time, u_scale, u_color',
        'out vec4 fragColor;',
        'vec3 scene(vec2 uv) {',
        '  float d = length(uv - 0.5);',
        '  float ring = 1.0 - smoothstep(0.0, 0.02, abs(d - 0.28));',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, ring);',
        '  col += u_color * 0.4 * (1.0 - smoothstep(0.0, 0.35, d));',
        '  return col;',
        '}',
        'void main() {',
        '  vec2 uv = v_uv;',
        '  float ca = 0.004 * u_scale;',
        '  vec2 dir = uv - 0.5;',
        '  vec3 col = vec3(scene(uv + dir * ca).r, scene(uv).g, scene(uv - dir * ca).b);',
        '  col *= 0.85 + 0.15 * sin(uv.y * u_resolution.y * 1.2 + u_time * 4.0);',
        '  col *= 1.0 - smoothstep(0.25, 0.85, length(uv - 0.5));',
        '  fragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      gl1: [
        'precision mediump float;',
        'varying vec2 v_uv;',
        '// ... uniforms: u_resolution, u_time, u_scale, u_color',
        'vec3 scene(vec2 uv) {',
        '  float d = length(uv - 0.5);',
        '  float ring = 1.0 - smoothstep(0.0, 0.02, abs(d - 0.28));',
        '  vec3 col = mix(vec3(0.05, 0.08, 0.16), u_color, ring);',
        '  col += u_color * 0.4 * (1.0 - smoothstep(0.0, 0.35, d));',
        '  return col;',
        '}',
        'void main() {',
        '  vec2 uv = v_uv;',
        '  float ca = 0.004 * u_scale;',
        '  vec2 dir = uv - 0.5;',
        '  vec3 col = vec3(scene(uv + dir * ca).r, scene(uv).g, scene(uv - dir * ca).b);',
        '  col *= 0.85 + 0.15 * sin(uv.y * u_resolution.y * 1.2 + u_time * 4.0);',
        '  col *= 1.0 - smoothstep(0.25, 0.85, length(uv - 0.5));',
        '  gl_FragColor = vec4(col, 1.0);',
        '}',
      ].join('\n'),
      note: LIVE_NOTE + ' GLSL 与 WGSL 的 <code>smoothstep</code> 都要求 low &lt; high（否则结果未定义/不确定），所以把反向的 <code>smoothstep(hi, lo, x)</code> 写成 <code>1.0 - smoothstep(lo, hi, x)</code>；WebGPU 的片元坐标原点在左上角，本课只用 <code>in.uv</code>，不受影响。',
    },
  ];

  function lessonTabs(lesson) {
    return T.shaderTabs({
      title: lesson.title,
      webgpu: QUAD_VS_WGSL + '\n\n' + lesson.wgsl,
      webgl2: '// --- vertex shader ---\n' + QUAD_VS_GL2 + '\n\n// --- fragment shader ---\n' + lesson.gl2,
      webgl1: '// --- vertex shader ---\n' + QUAD_VS_GL1 + '\n\n// --- fragment shader ---\n' + lesson.gl1,
      note: lesson.note,
    });
  }

  var FN_TABS_WGSL = [
    'struct Uniforms {',
    '  params: vec4<f32>,',
    '};',
    '@group(0) @binding(0) var<uniform> u: Uniforms;',
    '',
    'struct VOut {',
    '  @builtin(position) pos: vec4<f32>,',
    '  @location(0) uv: vec2<f32>,',
    '};',
    '',
    '@vertex',
    'fn vs_main(@location(0) p: vec2<f32>) -> VOut {',
    '  var o: VOut;',
    '  o.pos = vec4<f32>(p, 0.0, 1.0);',
    '  o.uv = p * 0.5 + vec2<f32>(0.5);',
    '  return o;',
    '}',
    '',
    '@fragment',
    'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
    '  // mix(a, b, t) applied to the distance from the center',
    '  let t = clamp(length(in.uv - vec2<f32>(0.5)) * 2.0, 0.0, 1.0);',
    '  let v = mix(u.params.x, u.params.y, t);',
    '  let col = mix(vec3<f32>(0.04, 0.06, 0.12), vec3<f32>(0.30, 0.79, 0.94), clamp(v, 0.0, 1.0));',
    '  return vec4<f32>(col, 1.0);',
    '}',
  ].join('\n');

  var FN_TABS_GL2 = [
    '// --- vertex shader ---',
    QUAD_VS_GL2,
    '',
    '// --- fragment shader ---',
    '#version 300 es',
    'precision mediump float;',
    'in vec2 v_uv;',
    'uniform float u_p1;',
    'uniform float u_p2;',
    'out vec4 fragColor;',
    'void main() {',
    '  float t = clamp(length(v_uv - 0.5) * 2.0, 0.0, 1.0);',
    '  float v = mix(u_p1, u_p2, t);',
    '  vec3 col = mix(vec3(0.04, 0.06, 0.12), vec3(0.30, 0.79, 0.94), clamp(v, 0.0, 1.0));',
    '  fragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  var FN_TABS_GL1 = [
    '// --- vertex shader ---',
    QUAD_VS_GL1,
    '',
    '// --- fragment shader ---',
    'precision mediump float;',
    'varying vec2 v_uv;',
    'uniform float u_p1;',
    'uniform float u_p2;',
    'void main() {',
    '  float t = clamp(length(v_uv - 0.5) * 2.0, 0.0, 1.0);',
    '  float v = mix(u_p1, u_p2, t);',
    '  vec3 col = mix(vec3(0.04, 0.06, 0.12), vec3(0.30, 0.79, 0.94), clamp(v, 0.0, 1.0));',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Chapter registration
  // ---------------------------------------------------------------------------
  T.registerChapter({
    id: 'shader-deep',
    num: '08',
    group: '渲染',
    title: 'Shader 深入：GLSL 数据流与片元数学',
    subtitle: '着色器不是“配置”，而是一段每个顶点 / 每个像素都会跑一遍的小程序。掌握它的类型、数据流和常用数学，你就能写出任意效果。',

    render: function () {
      var html = [];

      // Chapter-specific responsive tweaks (global rules live in styles.css).
      html.push(
        '<style>' +
        '@media (max-width: 640px) {' +
        '  #ch08-play-code { min-height: 180px !important; }' +
        '  #ch08-fn-formula { font-size: 11.5px !important; }' +
        '}' +
        '</style>'
      );

      // ---- Section 1: GLSL essentials ----
      html.push(
        '<div class="prose">' +
        '<h3>一、GLSL 速成：写给程序员的着色器语言</h3>' +
        '<p><strong>GLSL</strong>（OpenGL Shading Language，OpenGL 着色语言）是写 WebGL 着色器的语言；<strong>WGSL</strong>（WebGPU Shading Language）是 WebGPU 的着色器语言。着色器（shader）不是“配置”，而是两段真正运行在 <strong>GPU</strong>（Graphics Processing Unit，显卡处理器）上的小程序：<strong>顶点着色器</strong>（vertex shader）对每个顶点执行一次，<strong>片元着色器</strong>（fragment shader）对每个片元（fragment，可以理解为“候选像素”）执行一次。GLSL 的语法像 C，但它把向量和矩阵做成了语言的一等公民——因为图形计算几乎全是 <code>vec3</code>、<code>vec4</code> 和 <code>mat4</code>。</p>' +
        '<p>本章以 <strong>Khronos 的 GLSL ES 规范</strong>（GLSL ES = GLSL for Embedded Systems，面向 Web / 移动端的 GLSL 子集；WebGL 1.0 用 GLSL ES 1.00，WebGL 2.0 用 GLSL ES 3.00）和 <strong>WebGPU 的 WGSL 规范</strong>为准。实时编辑器运行的是 GLSL ES 1.00；后面的“三种写法”标签页会给出同一效果的 WGSL / GLSL ES 3.00 / GLSL ES 1.00 版本。</p>' +
        '<div class="callout tip"><div class="callout-title">术语解释：先认识这几个词</div>' +
        '<p><strong>attribute（顶点属性）</strong>：每个顶点各自一份的数据，比如位置、颜色、UV，来自顶点缓冲（VBO，Vertex Buffer Object）。<strong>uniform（统一变量）</strong>：一次绘制调用里所有顶点和片元都相同的常量，比如时间、相机矩阵、灯光颜色。<strong>varying（传递变量）</strong>：顶点着色器写给片元着色器的值，光栅化时会在三角形内部做<strong>插值</strong>（interpolation，按距离权重混合三个顶点的值）。<strong>光栅化</strong>（rasterization）是把三角形变成一个个片元的过程；<strong>帧缓冲</strong>（framebuffer）是最终存放像素颜色的内存区域；<strong>NDC</strong>（Normalized Device Coordinates，归一化设备坐标）是裁剪后 x、y 都在 [-1, 1] 的坐标；<strong>精度限定符</strong>（precision）告诉 GPU 用多少位浮点来算，位数越少越快但越容易有误差。</p></div>' +
        '<h4>类型与构造</h4>' +
        '<div class="grid-3">' +
        '<div class="card"><div class="card-tag">标量</div><h4>float · int · bool</h4><p>没有 double。整数字面量不能隐式转 float：写 <code>1.0</code> 而不是 <code>1</code>。</p></div>' +
        '<div class="card"><div class="card-tag">向量</div><h4>vec2 · vec3 · vec4</h4><p>固定长度浮点向量。构造：<code>vec3(1.0, 0.5, 0.0)</code>、<code>vec3(0.5)</code>（广播）、<code>vec4(v.xyz, 1.0)</code>。</p></div>' +
        '<div class="card"><div class="card-tag">矩阵</div><h4>mat2 · mat3 · mat4</h4><p>列主序。矩阵乘向量：<code>M * v</code>；向量乘矩阵：<code>v * M</code>（转置效果）。</p></div>' +
        '<div class="card"><div class="card-tag">纹理</div><h4>sampler2D</h4><p>GLSL ES 1.00 用 <code>texture2D(sampler, uv)</code>，ES 3.00 用 <code>texture(sampler, uv)</code>。WGSL 把纹理和采样器分开：<code>texture_2d&lt;f32&gt;</code> + <code>sampler</code>，用 <code>textureSample</code> / <code>textureSampleLevel</code> / <code>textureSampleGrad</code> 采样。</p></div>' +
        '<div class="card"><div class="card-tag">分量访问</div><h4>swizzle</h4><p>GLSL 有三套等价写法：<code>.x/.y/.z/.w</code>、<code>.r/.g/.b/.a</code>、<code>.s/.t/.p/.q</code>；可任意组合：<code>v.xy</code>、<code>v.rgb</code>、<code>v.zyx</code>、<code>v.xxx</code>。WGSL 支持 <code>.xyzw</code> 和 <code>.rgba</code>，没有 <code>.stpq</code>。</p></div>' +
        '<div class="card"><div class="card-tag">运算符</div><h4>逐分量运算</h4><p><code>a * b</code> 是逐分量相乘，不是点积！点积用 <code>dot(a, b)</code>，叉积用 <code>cross(a, b)</code>。</p></div>' +
        '</div>' +
        '<div class="diagram">' + swizzleSvg() + '<div class="diagram-caption">swizzle：同一个 vec4 的三套分量命名，以及任意组合 / 重排 / 广播</div></div>' +
        '<h4>最常用的数学函数</h4>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">混合</div><h4>mix(a, b, t)</h4><p>线性插值：<code>a*(1-t) + b*t</code>。t=0 取 a，t=1 取 b。颜色混合、渐变、淡入淡出都靠它。</p></div>' +
        '<div class="card"><div class="card-tag">钳制</div><h4>clamp(x, lo, hi)</h4><p>把 x 限制在 [lo, hi]。防止颜色溢出、避免 <code>pow</code> 收到负数。</p></div>' +
        '<div class="card"><div class="card-tag">平滑阶跃</div><h4>smoothstep(e0, e1, x)</h4><p>在 e0 到 e1 之间做 S 形平滑过渡：两端导数为 0，中间加速再减速。规范要求 <code>e0 &lt; e1</code>，否则结果未定义（WGSL 同样要求 low &lt; high）。</p></div>' +
        '<div class="card"><div class="card-tag">硬阶跃</div><h4>step(edge, x)</h4><p>x &lt; edge 返回 0，否则返回 1。硬边、阈值、二值化。</p></div>' +
        '<div class="card"><div class="card-tag">小数部分</div><h4>fract(x)</h4><p><code>x - floor(x)</code>，结果在 [0, 1)。重复条纹、平铺、锯齿波。</p></div>' +
        '<div class="card"><div class="card-tag">取模</div><h4>mod(x, y)</h4><p><code>x - y * floor(x / y)</code>。与 C 的 <code>%</code> 不同，负数也能得到非负结果（y &gt; 0 时）。WGSL 没有 <code>mod</code> 内建函数，浮点用 <code>x - y * floor(x / y)</code>，整数用 <code>%</code>。</p></div>' +
        '<div class="card"><div class="card-tag">几何</div><h4>length · distance · dot · cross · normalize</h4><p>向量长度、两点距离、点积、叉积、单位化。光照、SDF、法线都离不开。</p></div>' +
        '<div class="card"><div class="card-tag">反射 / 折射</div><h4>reflect · refract</h4><p><code>reflect(I, N) = I - 2*dot(N, I)*N</code>；<code>refract(I, N, eta)</code> 按斯涅尔定律折射。</p></div>' +
        '<div class="card"><div class="card-tag">幂与指数</div><h4>pow · exp · log</h4><p><code>pow(x, y)</code> 要求 x ≥ 0（否则未定义）；<code>exp(x)</code> 常用于高斯衰减。</p></div>' +
        '<div class="card"><div class="card-tag">三角</div><h4>sin · cos · atan</h4><p><code>atan(y, x)</code> 返回极角（-π..π），是极坐标的关键；<code>radians()</code> / <code>degrees()</code> 做角度转换。WGSL 里双参数版本叫 <code>atan2(y, x)</code>。</p></div>' +
        '</div>' +
        '<div class="formula">' +
        '<span class="hl">mix</span>(a, b, t) = a * (1 - t) + b * t<br>' +
        '<span class="hl">smoothstep</span>(e0, e1, x): t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)<br>' +
        '<span class="hl">step</span>(edge, x) = x &lt; edge ? 0 : 1<br>' +
        '<span class="hl">fract</span>(x) = x - floor(x)<br>' +
        '<span class="hl">mod</span>(x, y) = x - y * floor(x / y)' +
        '</div>' +
        '<div class="diagram">' + functionShapesSvg() + '<div class="diagram-caption">四个最常用的数学函数：mix 线性、smoothstep S 形、step 硬阶跃、fract 锯齿</div></div>' +
        '<h4>控制流、精度与插值限定符</h4>' +
        '<ul>' +
        '<li><strong>分支</strong>：<code>if / else</code>、<code>for</code>、<code>while</code>、<code>break / continue</code> 都支持；片元着色器里还可以用 <code>discard</code> 丢弃当前片元（WGSL 里是 <code>discard;</code> 语句）。GLSL ES 1.00 对 <code>for</code> 循环有额外限制（循环边界必须是常量表达式，见 GLSL ES 1.00 规范附录 A）；ES 3.00 放宽了这些限制。</li>' +
        '<li><strong>精度限定符（GLSL ES）</strong>：<code>lowp</code> / <code>mediump</code> / <code>highp</code>，可以理解为“用多少位小数来存这个数”：<code>lowp</code> 约 8–10 位、<code>mediump</code> 至少 16 位、<code>highp</code> 至少 32 位。片元着色器没有默认浮点精度，必须在开头写 <code>precision mediump float;</code>；顶点着色器默认 <code>highp</code>。ES 1.00 的片元着色器里 <code>highp</code> 是可选的（需检查 <code>GL_FRAGMENT_PRECISION_HIGH</code>）。WGSL 没有精度限定符，<code>f32</code> 固定是 32 位浮点。</li>' +
        '<li><strong>插值限定符</strong>：GLSL ES 1.00 没有插值限定符（所有 varying 都是透视校正的）；GLSL ES 3.00 有 <code>smooth</code>（默认）和 <code>flat</code>；WGSL 有 <code>@interpolate(perspective)</code>（默认）、<code>@interpolate(linear)</code>（屏幕空间线性）和 <code>@interpolate(flat)</code>。整数类型的 varying 必须用 <code>flat</code>，因为整数不能插值。</li>' +
        '<li><strong>选择代替分支</strong>：简单的二选一用 <code>mix(a, b, step(edge, x))</code> 或 <code>mix(a, b, smoothstep(...))</code>，比 <code>if</code> 更短，也更容易被 GPU 并行执行。</li>' +
        '</ul>' +
        '<div class="callout"><div class="callout-title">标准与 gfx</div><p>以上都是 GLSL ES / WGSL 规范的内容。gfx 的默认着色器（<code>packages/gfx/src/renderer/gl/shader.ts</code>）使用 GLSL ES 1.00（WebGL1）和 GLSL ES 3.00（WebGL2）两套源码；WebGPU 后端使用 WGSL（<code>packages/gfx/src/renderer/gpu/shaders.ts</code>）。</p></div>' +
        '</div>'
      );

      // ---- Demo F: precision / quantization ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>精度与量化：为什么 lowp 会出现色带</h3><span class="demo-hint">Canvas2D · 拖动位宽</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch08-precision-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>上：连续渐变 · 下：量化后的渐变</span><span id="ch08-precision-caption">—</span></div>' +
        '</div>' +
        '<div class="controls" id="ch08-precision-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch08-precision-readout"></div>' +
        '</div>'
      );

      // ---- Section 2: data flow + SVG ----
      html.push(
        '<div class="prose">' +
        '<h3>二、数据流：从顶点到像素</h3>' +
        '<p>把 GPU 想象成一条流水线。你提供给它的只有三样东西：<strong>顶点缓冲（attributes）</strong>、<strong>uniform 常量</strong>、<strong>两段着色器代码</strong>。数据沿着下面的路径流动：</p>' +
        '</div>' +
        '<div class="diagram">' +
        '<svg viewBox="0 0 860 300" width="860" height="300" style="min-width:640px" role="img" aria-label="GLSL data flow">' +
        '<defs>' +
        '<marker id="ch08-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#4cc9f0"/></marker>' +
        '<marker id="ch08-arrow2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#7c5cff"/></marker>' +
        '</defs>' +
        '<g font-family="ui-monospace, Menlo, monospace" font-size="12">' +
        '<rect x="16" y="40" width="130" height="56" rx="9" fill="#13203c" stroke="#2a3f6b"/>' +
        '<text x="81" y="63" text-anchor="middle" fill="#e8eefb" font-weight="700">Attributes</text>' +
        '<text x="81" y="81" text-anchor="middle" fill="#93a4c3" font-size="10.5">VBO · 每顶点</text>' +
        '<rect x="186" y="40" width="140" height="56" rx="9" fill="#13203c" stroke="#4cc9f0"/>' +
        '<text x="256" y="63" text-anchor="middle" fill="#e8eefb" font-weight="700">Vertex Shader</text>' +
        '<text x="256" y="81" text-anchor="middle" fill="#93a4c3" font-size="10.5">每顶点跑一次</text>' +
        '<rect x="366" y="40" width="140" height="56" rx="9" fill="#13203c" stroke="#2a3f6b"/>' +
        '<text x="436" y="63" text-anchor="middle" fill="#e8eefb" font-weight="700">Rasterizer</text>' +
        '<text x="436" y="81" text-anchor="middle" fill="#93a4c3" font-size="10.5">三角形 → 片元</text>' +
        '<rect x="546" y="40" width="140" height="56" rx="9" fill="#13203c" stroke="#7c5cff"/>' +
        '<text x="616" y="63" text-anchor="middle" fill="#e8eefb" font-weight="700">Fragment Shader</text>' +
        '<text x="616" y="81" text-anchor="middle" fill="#93a4c3" font-size="10.5">每片元跑一次</text>' +
        '<rect x="726" y="40" width="118" height="56" rx="9" fill="#13203c" stroke="#2a3f6b"/>' +
        '<text x="785" y="63" text-anchor="middle" fill="#e8eefb" font-weight="700">Framebuffer</text>' +
        '<text x="785" y="81" text-anchor="middle" fill="#93a4c3" font-size="10.5">像素颜色</text>' +
        '<line x1="146" y1="68" x2="182" y2="68" stroke="#4cc9f0" stroke-width="1.6" marker-end="url(#ch08-arrow)"/>' +
        '<line x1="326" y1="68" x2="362" y2="68" stroke="#4cc9f0" stroke-width="1.6" marker-end="url(#ch08-arrow)"/>' +
        '<line x1="506" y1="68" x2="542" y2="68" stroke="#4cc9f0" stroke-width="1.6" marker-end="url(#ch08-arrow)"/>' +
        '<line x1="686" y1="68" x2="722" y2="68" stroke="#4cc9f0" stroke-width="1.6" marker-end="url(#ch08-arrow)"/>' +
        '<text x="344" y="30" text-anchor="middle" fill="#ffb703" font-size="10.5">gl_Position</text>' +
        '<text x="524" y="30" text-anchor="middle" fill="#ffb703" font-size="10.5">varyings（插值后）</text>' +
        '<rect x="186" y="180" width="200" height="52" rx="9" fill="#13203c" stroke="#7c5cff"/>' +
        '<text x="286" y="202" text-anchor="middle" fill="#e8eefb" font-weight="700">Uniforms</text>' +
        '<text x="286" y="219" text-anchor="middle" fill="#93a4c3" font-size="10.5">一次 draw call 内相同</text>' +
        '<line x1="286" y1="180" x2="256" y2="100" stroke="#7c5cff" stroke-width="1.4" stroke-dasharray="4 3" marker-end="url(#ch08-arrow2)"/>' +
        '<line x1="386" y1="190" x2="580" y2="100" stroke="#7c5cff" stroke-width="1.4" stroke-dasharray="4 3" marker-end="url(#ch08-arrow2)"/>' +
        '<rect x="546" y="180" width="200" height="52" rx="9" fill="#13203c" stroke="#2a3f6b"/>' +
        '<text x="646" y="202" text-anchor="middle" fill="#e8eefb" font-weight="700">Built-ins</text>' +
        '<text x="646" y="219" text-anchor="middle" fill="#93a4c3" font-size="10.5">gl_FragCoord · gl_FrontFacing</text>' +
        '<line x1="646" y1="180" x2="646" y2="100" stroke="#4cc9f0" stroke-width="1.4" stroke-dasharray="4 3" marker-end="url(#ch08-arrow)"/>' +
        '<text x="430" y="270" text-anchor="middle" fill="#6b7c9c" font-size="11">顶点着色器必须写 gl_Position；片元着色器写 gl_FragColor（ES 1.00）</text>' +
        '</g>' +
        '</svg>' +
        '<div class="diagram-caption">GLSL 数据流：attributes 进顶点着色器，varyings 经光栅化插值后进片元着色器</div>' +
        '</div>' +
        '<div class="prose">' +
        '<ul>' +
        '<li><strong>Attributes（顶点属性）</strong>：每个顶点一份，来自 VBO（Vertex Buffer Object，顶点缓冲对象）。可以想成“每个学生自己的档案”：<code>a_position</code>、<code>a_color</code>、<code>a_texCoord</code>。GLSL ES 1.00 用 <code>attribute</code> 声明，ES 3.00 用 <code>in</code>，WGSL 用 <code>@location(n)</code>。</li>' +
        '<li><strong>Uniforms（统一变量）</strong>：一次 draw call（绘制调用）内所有顶点和片元看到的值都一样，比如变换矩阵、时间、光照方向、颜色。可以想成“老师写在黑板上的通知，全班看到同一份”。WebGL 用 <code>gl.uniform*</code> 设置单个 uniform；WebGPU 把 uniform 打包进 uniform buffer，用 <code>@group(g) @binding(b)</code> 绑定，并遵守 WGSL 的 uniform 地址空间布局规则（例如结构体大小按 16 字节对齐）。</li>' +
        '<li><strong>Varyings（传递变量）</strong>：顶点着色器的输出、片元着色器的输入。顶点着色器给每个顶点写一个值，光栅化阶段在三角形内部<strong>插值</strong>（interpolation，按重心权重混合三个顶点的值），片元着色器拿到的是插值后的结果。这就是为什么三个顶点给红、绿、蓝，三角形内部会平滑渐变。GLSL ES 1.00 用 <code>varying</code>，ES 3.00 用 <code>out</code> / <code>in</code>，WGSL 用 <code>@location(n)</code>。</li>' +
        '<li><strong>gl_Position</strong>：GLSL 顶点着色器必须写入的内建输出，类型是 <code>vec4</code>，表示裁剪空间坐标。WGSL 的顶点着色器返回一个结构体，其中 <code>@builtin(position)</code> 字段承担同样的角色。GPU 用它来组装三角形、裁剪、投影到屏幕。</li>' +
        '<li><strong>gl_FragCoord</strong>：GLSL 片元着色器的内建输入，<code>vec4</code>，<code>.xy</code> 是当前片元的窗口坐标，<code>.z</code> 是深度。WebGL 的窗口坐标原点在<strong>左下角</strong>（y 向上）；WGSL 用 <code>@builtin(position)</code> 读取片元位置，WebGPU 的帧缓冲坐标原点在<strong>左上角</strong>（y 向下）。</li>' +
        '<li><strong>gl_FrontFacing</strong>：GLSL 的布尔内建输入，告诉你当前片元属于正面还是背面（由三角形绕序决定）。WGSL 对应 <code>@builtin(front_facing)</code>。</li>' +
        '<li><strong>flat</strong>：关闭插值，直接取三角形某个顶点的值。GLSL ES 3.00 用 <code>flat</code>，WGSL 用 <code>@interpolate(flat)</code>；GLSL ES 1.00 没有插值限定符。整数类型的 varying 必须用 <code>flat</code>，因为整数不能插值。gfx 的 ES3 着色器里 <code>flat out int v_texIdx</code> 就是纹理索引（gfx 的实现）。</li>' +
        '<li><strong>逐片元操作</strong>：片元着色器输出颜色之后，还有深度测试、模板测试和混合（blending）等操作，通过后才写入帧缓冲。标准混合方程是 <code>C_out = C_src * S + C_dst * D</code>；Porter-Duff source-over 对应 <code>S = α_src</code>、<code>D = 1 - α_src</code>。gfx 的 <code>applyMaterialBlend</code>（<code>packages/gfx/src/renderer/gl/index.ts:1627-1648</code>）和批量路径（同文件 <code>2038-2066</code>）用 <code>blendFuncSeparate</code> 把 <code>additive</code> / <code>multiply</code> / <code>screen</code> 映射到 GL 的 blend factor（预乘 alpha 时源 RGB 因子换成 <code>ONE</code>）；WebGPU 批量路径的 <code>BLEND</code> 表（<code>packages/gfx/src/renderer/gpu/index.ts:108-115</code>）用 WebGPU 的因子名表达同一套映射。材质 pass 的 <code>normal</code> 混合只在 <code>transparent: true</code> 时开启，这是 gfx 的一种实现。</li>' +
        '</ul>' +
        '<p>把 varying 插值具体化：三个顶点分别给红、绿、蓝，光栅化后每个像素中心拿到的是三个顶点颜色的加权平均。下面左图是顶点颜色，右图是光栅化后的片元颜色——每个像素的颜色就是它的重心坐标 <code>(λA, λB, λC)</code>。</p>' +
        '<div class="diagram">' + varyingInterpSvg() + '<div class="diagram-caption">varying 插值：顶点颜色 → 光栅化 → 每个片元拿到插值后的颜色</div></div>' +
        '<div class="callout tip"><div class="callout-title">一句话记住</div><p>顶点着色器决定“三角形在哪”，光栅化决定“哪些像素被覆盖、varying 怎么插值”，片元着色器决定“这个像素是什么颜色”。</p></div>' +
        '</div>'
      );

      // ---- Demo C: data-flow animation ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>数据流：一个顶点如何变成像素</h3><span class="demo-hint">Canvas2D · 可单步</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch08-flow-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>Attributes → Vertex Shader → Rasterizer → Fragment Shader → Framebuffer</span><span id="ch08-flow-caption">—</span></div>' +
        '</div>' +
        '<div class="controls" id="ch08-flow-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch08-flow-readout"></div>' +
        '</div>'
      );

      // ---- Demo D: varying interpolation animation ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>varying 插值：探针在三角形里移动</h3><span class="demo-hint">Canvas2D · 拖动探针位置</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch08-vary-canvas"></canvas>' +
        '<div class="stage-caption"><span>三个顶点给红 / 绿 / 蓝，片元拿到加权平均</span><span id="ch08-vary-caption">—</span></div>' +
        '</div>' +
        '<div class="controls" id="ch08-vary-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch08-vary-readout"></div>' +
        '</div>'
      );

      // ---- Demo E: uniform vs attribute ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>attribute vs uniform：谁在变，谁不变</h3><span class="demo-hint">WebGL · 切换数据来源</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch08-attr-canvas"></canvas>' +
        '<div class="stage-caption"><span>三个三角形 · 顶点颜色来自 attribute，整体颜色来自 uniform</span><span id="ch08-attr-caption">—</span></div>' +
        '</div>' +
        '<div class="controls" id="ch08-attr-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch08-attr-readout"></div>' +
        '</div>'
      );

      // ---- Section 3: coordinate spaces ----
      html.push(
        '<div class="prose">' +
        '<h3>三、着色器里的坐标空间</h3>' +
        '<p>写着色器时最容易糊涂的是“我现在在哪个坐标系”。标准图形管线里的空间链是：<strong>local → world → view → clip → NDC → screen</strong>。每乘一个矩阵，就换一个空间。</p>' +
        '<ul>' +
        '<li><strong>Local（模型空间）</strong>：建模时顶点的原始坐标。</li>' +
        '<li><strong>World（世界空间）</strong>：乘模型矩阵 <code>M</code> 后，物体摆进场景里的位置。gfx 的实现：批处理渲染器在 CPU 上就把顶点变换到了世界空间，所以 <code>DEFAULT_VERTEX_SHADER</code> 里的 <code>a_position</code> 已经是世界坐标（见 <code>packages/gfx/src/renderer/gl/shader.ts</code> 的注释）。</li>' +
        '<li><strong>View（观察空间）</strong>：乘视图矩阵 <code>V</code> 后，相机在原点、看向 -z。gfx 的实现：用 <code>v_fogDepth = -viewPos.z</code> 取视空间深度做雾效。</li>' +
        '<li><strong>Clip（裁剪空间）</strong>：乘投影矩阵 <code>P</code> 后得到 <code>gl_Position</code>，是齐次坐标 <code>(x, y, z, w)</code>。GPU 会裁剪掉 <code>-w ≤ x,y,z ≤ w</code> 之外的部分。</li>' +
        '<li><strong>NDC（归一化设备坐标）</strong>：除以 <code>w</code>：<code>ndc = clip.xyz / clip.w</code>。x、y 在 [-1, 1]。z 的范围取决于后端：<strong>OpenGL / WebGL 是 [-1, 1]</strong>，<strong>WebGPU 是 [0, 1]</strong>。之后视口变换把 NDC 映射到窗口坐标，深度范围在 WebGL 和 WebGPU 里都是 [0, 1]。</li>' +
        '<li><strong>Screen（屏幕空间）</strong>：视口变换把 NDC 映射到像素。WebGL 的窗口坐标原点在<strong>左下角</strong>，y 向上：<code>screenX = (ndc.x * 0.5 + 0.5) * width</code>，<code>screenY = (ndc.y * 0.5 + 0.5) * height</code>。WebGPU 的帧缓冲坐标原点在<strong>左上角</strong>，y 向下；Canvas 2D 和 DOM 也使用左上角原点、y 向下。</li>' +
        '</ul>' +
        '<div class="diagram">' + coordSpacesSvg() + '<div class="diagram-caption">坐标空间链：local → world → view → clip → NDC → screen，以及 WebGL / WebGPU 的原点差异</div></div>' +
        '<div class="formula">' +
        'clip = P * V * M * vec4(localPos, 1.0)<br>' +
        'ndc  = clip.xyz / clip.w<br>' +
        'WebGL:  ndc.z ∈ [-1, 1] → depth = ndc.z * 0.5 + 0.5<br>' +
        'WebGPU: ndc.z ∈ [0, 1]  → depth = ndc.z<br>' +
        'WebGL screen.xy = (ndc.xy * 0.5 + 0.5) * resolution&nbsp;&nbsp;// 原点左下，y 向上<br>' +
        'WebGPU fragPos.xy = (ndc.xy * vec2(0.5, -0.5) + 0.5) * resolution&nbsp;&nbsp;// 原点左上，y 向下' +
        '</div>' +
        '<div class="callout"><div class="callout-title">gfx 的 2D 相机是 gfx 的选择</div><p>标准里并没有规定 2D 世界坐标的原点在哪：Canvas 2D 和 DOM 用左上角原点、y 向下，而 OpenGL 传统用左下角、y 向上。gfx 的 <code>computeCameraMatrix</code>（<code>packages/gfx/src/camera.ts</code>）选择把世界原点放在画布中心、y 向上，用正交投影覆盖 <code>[x ± W/2zoom] × [y ± H/2zoom]</code>。这是 gfx 的实现约定，不是通用的 2D 标准。</p></div>' +
        '<p>在片元着色器里，你有两种常用的 0..1 坐标：</p>' +
        '<ul>' +
        '<li><strong>varying UV</strong>：UV 是纹理坐标（u 横向、v 纵向，通常都在 0..1）。顶点着色器里写 <code>v_uv = a_position * 0.5 + 0.5</code>，光栅化插值后，片元拿到的是 0..1 的 UV。它和你的四边形绑定，适合做纹理采样（texture sampling：用 UV 去纹理图里取颜色，采样器 sampler 决定怎么取）。</li>' +
        '<li><strong>gl_FragCoord.xy / u_resolution</strong>：直接用窗口坐标除以分辨率，得到 0..1 的屏幕坐标。它和视口绑定，适合做全屏后处理。WebGL 的 <code>gl_FragCoord.y</code> 从底部往上数；如果你想要“图片坐标”（y 向下），用 <code>1.0 - gl_FragCoord.y / u_resolution.y</code>。WebGPU 的 <code>@builtin(position).y</code> 本来就是从上往下数。</li>' +
        '</ul>' +
        '<div class="callout"><div class="callout-title">纹理坐标原点：WebGL vs WebGPU</div><p>标准约定：<strong>WebGL / OpenGL 的纹理坐标 (0, 0) 在左下角</strong>（v 向上），<strong>WebGPU 的纹理坐标 (0, 0) 在左上角</strong>（v 向下）；而 DOM 图片的原点在左上角。WebGL 的 <code>texImage2D</code> 默认不翻转 Y（<code>UNPACK_FLIP_Y_WEBGL</code> 默认 false），所以图片的第一行（顶部）会被放到 v=0；WebGPU 的 <code>copyExternalImageToTexture</code> 也按左上角拷贝，v=0 同样是图片顶部。gfx 的实现：GL 上传（<code>packages/gfx/src/utils.ts</code> 的 <code>createTexture</code>）没有设置 <code>UNPACK_FLIP_Y_WEBGL</code>，因此 v=0 对应图片顶部；<code>components/3d/primitives/billboard.ts</code> 的 <code>QUAD_UV</code> 把世界坐标的顶部映射到 v=0 来匹配这个约定。写跨后端着色器时，要么统一 UV 约定，要么在采样前翻转 v。</p></div>' +
        '<p>做圆形或旋转时别忘了宽高比：<code>vec2 p = (v_uv - 0.5) * vec2(u_resolution.x / u_resolution.y, 1.0);</code>，否则圆会被拉成椭圆。</p>' +
        '</div>'
      );

      // ---- Demo G: texture sampling ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>纹理采样：UV 落在两个纹素之间会怎样</h3><span class="demo-hint">Canvas2D · nearest vs linear</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch08-tex-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：8×8 纹理与采样点 · 右：2×2 邻域放大</span><span id="ch08-tex-caption">—</span></div>' +
        '</div>' +
        '<div class="controls" id="ch08-tex-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch08-tex-readout"></div>' +
        '</div>'
      );

      // ---- Demo A: shader playground ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>Shader 游乐场：改代码，立刻看到结果</h3><span class="demo-hint">GLSL ES 1.00 · 实时编译</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch08-play-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>全屏四边形 · 片元着色器逐像素执行</span><span id="ch08-play-caption">—</span></div>' +
        '</div>' +
        '<div class="controls" id="ch08-play-controls"></div>' +
        '</div>' +
        '<div style="padding:14px 16px;border-top:1px solid var(--border);">' +
        '<div class="btn-row" id="ch08-play-lessons" style="margin-bottom:10px;"></div>' +
        '<p id="ch08-play-desc" style="margin:0 0 10px;font-size:13px;color:#c3d0e6;line-height:1.7;"></p>' +
        '<textarea id="ch08-play-code" spellcheck="false" style="width:100%;min-height:220px;background:#080d1a;color:#c9d7ee;border:1px solid var(--border-2);border-radius:10px;padding:12px 14px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12.5px;line-height:1.6;resize:vertical;outline:none;tab-size:2;"></textarea>' +
        '<div class="btn-row" style="margin-top:10px;">' +
        '<button type="button" class="btn" id="ch08-play-apply">应用 (Ctrl/⌘ + Enter)</button>' +
        '<button type="button" class="btn" id="ch08-play-reset">恢复本课源码</button>' +
        '</div>' +
        '</div>' +
        '<div class="readout" id="ch08-play-readout"></div>' +
        '</div>'
      );

      // ---- Three-backend shader references for the 6 lessons ----
      html.push(
        '<div class="prose">' +
        '<h3>四、同一效果的三种写法：WGSL / GLSL ES 3.00 / GLSL ES 1.00</h3>' +
        '<p>上面的实时编辑器运行的是 <strong>GLSL ES 1.00</strong>（WebGL1 / WebGL2 都能编译）。下面把 6 节课的着色器分别写成三种后端：<strong>WebGPU（WGSL）</strong>、<strong>WebGL2（GLSL ES 3.00）</strong>、<strong>WebGL1（GLSL ES 1.00）</strong>。它们做的是同一件事，差别主要在语法和少量内建函数上。</p>' +
        '<div class="callout tip"><div class="callout-title">怎么读这三列</div><p>WGSL 把顶点和片元写在同一个模块里，用 <code>@vertex</code> / <code>@fragment</code> 区分；GLSL 的顶点和片元是两个独立的着色器，这里用注释分隔。WGSL 的 uniform 必须放进 <code>@group(0) @binding(0)</code> 的 uniform buffer，并遵守 WGSL 的 uniform 地址空间布局规则（结构体大小按 16 字节对齐）；WebGL 的 uniform 是全局的，直接 <code>uniform float u_time;</code> 即可。WGSL 的纹理和采样器是分开的绑定（<code>texture_2d&lt;f32&gt;</code> + <code>sampler</code>），用 <code>textureSample</code>（要求统一控制流）、<code>textureSampleLevel</code>（显式 LOD）或 <code>textureSampleGrad</code>（显式导数）采样；GLSL ES 1.00 用 <code>texture2D</code>，ES 3.00 用 <code>texture</code>。gfx 的 WebGPU 默认批量着色器（<code>packages/gfx/src/renderer/gpu/shaders.ts</code>）把所有帧 / 逐 draw uniform 合并成一个按 16 字节对齐的 <code>Uniforms</code> 块（304 字节），4 个纹理槽各有独立的 <code>texture_2d</code>（binding 1..4）和采样器（binding 5、8..11）；因为纹理索引分支不满足统一控制流，它先在统一控制流里取一次 <code>dpdx</code>/<code>dpdy</code>，再在分支中用 <code>textureSampleGrad</code> 选槽位。不可过滤的 <code>r32float</code> 阴影贴图用 <code>textureLoad</code> 做 3×3 PCF，speckle 在统一控制流里用 <code>textureSample</code>。阴影贴图的 WebGPU 约定是：阴影 pass 顶点着色器翻转 clip y 并把 z 写成 <code>p.z * 0.5 + p.w * 0.5</code>，接收端仍用 <code>ndc * 0.5 + 0.5</code>，所以与 GLSL 的 UV / 深度一致。</p></div>' +
        '<div class="callout"><div class="callout-title">后端差异与 gfx 策略</div><p><strong>NDC z：</strong>WebGL / OpenGL 是 [-1, 1]，WebGPU 是 [0, 1]；<strong>纹理原点：</strong>WebGL 纹理 (0, 0) 在左下角，WebGPU 在左上角；<strong>片元坐标原点：</strong>WebGL 的 <code>gl_FragCoord</code> 在左下角，WebGPU 的 <code>@builtin(position)</code> 在左上角。这些是 API 规范差异，不是 gfx 特有的。gfx 的策略是优先 WebGL2（VAO、UBO、sampler array 等），WebGL1 路径已冻结（见 <code>packages/gfx/src/renderer/gl/index.ts</code> 顶部注释），每次 draw 仍只绑定 1 张纹理 + 普通 uniform，但分组键使用 <code>mergedGroupKey</code>，状态标志会切分 draw；这是 gfx 的工程选择，不是 WebGL 标准的规定。</p></div>' +
        '<div class="diagram">' + backendCompareSvg() + '<div class="diagram-caption">同一效果的三种写法：后端差异一览（实时演示使用 GLSL ES 1.00）</div></div>' +
        '</div>' +
        LESSON_SHADERS.map(function (lesson) {
          return '<div class="prose"><p><strong>看懂这段代码：</strong>' + lesson.what + '</p></div>' + lessonTabs(lesson);
        }).join('')
      );

      // ---- Demo B: function visualizer ----
      html.push(
        '<div class="prose">' +
        '<h3>五、把数学函数画出来</h3>' +
        '<p>着色器里的数学函数不是抽象的符号：它们都是把输入映射到输出的曲线。下面选一个函数，左边是它在 <code>x ∈ [0, 1]</code> 上的一维图像，右边是把它作用在“到中心的距离”上得到的二维图案。拖动参数，观察曲线形状和图案边缘如何一起变化。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>GLSL 函数可视化：1D 图像 + 2D 图案</h3><span class="demo-hint">Canvas2D + WebGL</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch08-fn-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>2D 图案：把函数作用在到中心的距离上</span><span>WebGL</span></div>' +
        '<canvas id="ch08-fn-graph" class="short" style="margin-top:12px;"></canvas>' +
        '<div class="stage-caption"><span>1D 图像：x ∈ [0, 1] 时的函数值</span><span>Canvas2D</span></div>' +
        '</div>' +
        '<div class="controls" id="ch08-fn-controls"></div>' +
        '</div>' +
        '<div id="ch08-fn-formula" style="padding:10px 16px;border-top:1px solid var(--border);background:rgba(10,16,32,0.55);font-family:var(--mono);font-size:12.5px;color:#cfe0fb;overflow-wrap:anywhere;"></div>' +
        '<div class="readout" id="ch08-fn-readout"></div>' +
        '</div>'
      );

      // ---- Three-backend shader reference for the function visualizer ----
      html.push(
        '<div class="prose">' +
        '<p>实时演示用 GLSL ES 1.00 动态拼接 <code>float v = &lt;expr&gt;;</code>，下面以 <code>mix</code> 为例给出三种后端的等价写法；其他函数只需替换 <code>v</code> 的那一行表达式。</p>' +
        '</div>' +
        T.shaderTabs({
          title: 'GLSL 函数可视化 · 以 mix 为例',
          webgpu: FN_TABS_WGSL,
          webgl2: FN_TABS_GL2,
          webgl1: FN_TABS_GL1,
          note: '<strong>实时演示：</strong>使用 GLSL ES 1.00。WGSL 版本把两个参数放进 <code>vec4&lt;f32&gt;</code>（满足 WGSL uniform 地址空间的 16 字节对齐），用 <code>u.params.x</code> / <code>u.params.y</code> 读取；WebGL2 版本只是把 <code>varying</code> 换成 <code>in</code>、<code>gl_FragColor</code> 换成 <code>fragColor</code>。',
        })
      );

      // ---- Section 5: debugging tips ----
      html.push(
        '<div class="prose">' +
        '<h3>六、调试着色器的实用技巧</h3>' +
        '<ul>' +
        '<li><strong>把中间值直接输出成颜色</strong>：怀疑某个变量时，GLSL ES 1.00 写 <code>gl_FragColor = vec4(vec3(value), 1.0);</code>（ES 3.00 写 <code>fragColor = ...</code>，WGSL 从片元入口 <code>return vec4&lt;f32&gt;(vec3&lt;f32&gt;(value), 1.0);</code>）。灰度图能立刻告诉你值的范围和分布；也可以把两个分量映射到 R/G 通道。</li>' +
        '<li><strong>认真读编译错误</strong>：WebGL 的错误信息通常带行号，例如 <code>ERROR: 0:12: \'foo\' : undeclared identifier</code>。常见原因：<code>int</code> 和 <code>float</code> 混用（写 <code>1.0</code> 不是 <code>1</code>）、忘记 <code>precision mediump float;</code>、变量未声明、函数参数类型不匹配。WGSL 的编译错误通过 WebGPU 的 <code>getCompilationInfo()</code> 返回，同样带行号和列号。</li>' +
        '<li><strong>注意精度</strong>：GLSL ES 的 <code>mediump</code> 在某些移动 GPU 上只有 16 位浮点，大坐标或高频率的 <code>sin</code> 会出现条纹和抖动；位置、深度、噪声哈希用 <code>highp</code>。WGSL 没有精度限定符，<code>f32</code> 固定 32 位。</li>' +
        '<li><strong>少用依赖 uniform 的 if</strong>：简单的二选一用 <code>mix</code> / <code>step</code> / <code>smoothstep</code> 表达；复杂分支在现代 GPU 上通常没问题，但保持着色器短小、无动态循环总是更安全。</li>' +
        '<li><strong>小心定义域</strong>：<code>pow(x, y)</code> 的 x 必须 ≥ 0；<code>normalize(0)</code> 是未定义的；<code>smoothstep(e0, e1, x)</code> 要求 <code>e0 &lt; e1</code>（GLSL 与 WGSL 都是如此）。用 <code>clamp</code> 和 <code>max</code> 把输入保护起来。</li>' +
        '<li><strong>用 <code>mix</code> 做插值</strong>：颜色混合、淡入淡出、遮罩合成，优先想 <code>mix(a, b, t)</code>，而不是手写 <code>a + (b - a) * t</code>。</li>' +
        '</ul>' +
        '<div class="diagram">' + debugColorsSvg() + '<div class="diagram-caption">把中间值输出成颜色：灰度看范围，RGB 通道看两个分量</div></div>' +
        '</div>'
      );

      // ---- Section 6: real gfx shaders ----
      html.push(
        '<div class="prose">' +
        '<h3>七、回到 gfx：真实着色器长什么样</h3>' +
        '<p>标准图形管线里，片元着色器负责计算每个片元的颜色：常见做法是 Lambert 漫反射 + 半球环境光 + 雾效，最后做<strong>色调映射</strong>（tone mapping：把 HDR 的高动态范围颜色压回 0..1 的显示范围）和<strong>输出传递函数</strong>（output transfer function：把线性颜色编码成显示器能正确显示的 sRGB 颜色）。gfx 的默认片元着色器（<code>packages/gfx/src/renderer/gl/shader.ts</code> 的 <code>DEFAULT_FRAGMENT_SHADER</code>）就是这套流程的一个实现：varying 插值、<code>normalize</code> + <code>dot</code> 光照、<code>mix</code> 半球环境光、<code>exp</code> 雾效、ACES tonemap，以及输出传递函数。</p>' +
        '<div class="diagram">' + lightingPipelineSvg() + '<div class="diagram-caption">DEFAULT_FRAGMENT_SHADER 的光照与输出流程：线性空间计算 → ACES（先于 clamp）→ 输出传递函数</div></div>' +
        '<p><strong>看懂这段代码：</strong>输入是插值后的法线 <code>v_normal</code>、光照方向 <code>u_lightDir</code> 和当前颜色 <code>color</code>；步骤：先算 Lambert 漫反射 <code>diff</code> → 用 <code>mix</code> 按法线朝上/朝下混合天空色和地面色得到半球环境光 → 乘上太阳光和阴影 → 按 <code>u_useTonemap</code> 做 ACES（作用于未 clamp 的非负颜色，再 clamp）和输出传递（<code>u_srgbOut</code> 为真时走标准分段 sRGB，否则 1/1.15 gamma；<code>u_useTonemap == 2</code> 表示线性 HDR，直接交给后处理）；输出是最终像素颜色。雾（<code>u_useFog</code>）默认在 tonemap 前混合，<code>u_fogPost</code> 时在输出传递之后混合。</p>' +
        '</div>' +
        T.code(
          "  if (u_useLighting) {\n" +
          "    vec3 n = normalize(v_normal);\n" +
          "    vec3 l = normalize(u_lightDir);\n" +
          "    float diff = max(dot(n, l), 0.0);\n" +
          "    // Hemisphere ambient: the sky colour on upward faces, the ground bounce on\n" +
          "    // downward ones. With ground == ambient and sun == 0.8 this is exactly the\n" +
          "    // old flat ambient + 0.8 * diff, so existing scenes are unchanged.\n" +
          "    vec3 hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y);\n" +
          "    color *= hemi + u_sun * diff * shadowFactor;\n" +
          "  }\n" +
          "  // ...\n" +
          "  if (u_useTonemap == 2) {\n" +
          "    // Linear HDR target: post-processing owns the output transfer.\n" +
          "  } else if (!u_skipTonemap) {\n" +
          "    color = max(color, 0.0);\n" +
          "    if (u_useTonemap == 1) {\n" +
          "      color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);\n" +
          "    }\n" +
          "    color = clamp(color, 0.0, 1.0);\n" +
          "    if (u_srgbOut) {\n" +
          "      color = mix(\n" +
          "        color * 12.92,\n" +
          "        1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,\n" +
          "        step(vec3(0.0031308), color)\n" +
          "      );\n" +
          "    } else {\n" +
          "      color = pow(color, vec3(1.0 / 1.15));\n" +
          "    }\n" +
          "  } else {\n" +
          "    color = clamp(color, 0.0, 1.0);\n" +
          "  }\n",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '299-307, 320-345', title: 'DEFAULT_FRAGMENT_SHADER · 光照与 tonemap' }
        ) +
        '<div class="prose">' +
        '<p><strong>标准色彩科学：</strong>渲染通常在<strong>线性空间</strong>做光照计算，最后再编码到显示器的 sRGB 空间。标准 sRGB 传递函数是分段曲线：<code>x ≤ 0.0031308</code> 时 <code>12.92 * x</code>，否则 <code>1.055 * x^(1/2.4) - 0.055</code>。ACES filmic tonemap 是行业常用的色调映射曲线（这里用的是 Narkowicz 2015 的近似式），应先作用于未裁剪的 HDR 颜色再 clamp 到 <code>[0, 1]</code>。<strong>gfx 的实现：</strong>默认 <code>colorSpace: \'linear\'</code> 时使用 ACES + <code>1/1.15</code> 的 gamma lift；设置 <code>colorSpace: \'srgb\'</code> 时走标准 sRGB 分段曲线，并要求宿主传入线性颜色（见 <code>packages/gfx/src/renderer/gl/index.ts</code> 的 <code>colorSpace</code> 选项和 <code>shader.ts</code> 的 <code>u_srgbOut</code> 分支）。<code>u_useTonemap</code> 是 0（不做曲线）/ 1（ACES）/ 2（线性 HDR，post 接管输出传递）三态；<code>toneMapping: \'none\'</code> 对应 0。</p>' +
        '<p><strong>标准 PBR：</strong>PBR（Physically Based Rendering，基于物理的渲染）用 BRDF（Bidirectional Reflectance Distribution Function，双向反射分布函数）描述“光打到表面后往哪个方向反射多少”。Cook-Torrance 微表面 BRDF 把反射拆成漫反射和镜面反射：<code>f = diffuse + D * G * F / (4 * NdotV * NdotL)</code>，其中 <code>D</code> 是 GGX / Trowbridge-Reitz 法线分布（微表面法线对齐半程向量的比例），<code>G</code> 是 Smith 几何项（微表面互相遮挡的比例，常用 Schlick-GGX 近似；直接光用 <code>k = (r + 1)^2 / 8</code>），<code>F</code> 是 Schlick 菲涅尔项（视角越斜反射越强）；金属度工作流用 <code>F0 = mix(0.04, baseColor, metallic)</code>，漫反射用能量守恒的 <code>kD = (1 - F) * (1 - metallic)</code>，让金属失去漫反射。<strong>gfx 的实现：</strong><code>PBR_FRAGMENT_SHADER</code>（<code>packages/gfx/src/materials/pbr.ts</code>）就是这套标准 BRDF 的 GLSL ES 3.00 实现，输出经过 <code>sceneOutput()</code>（雾 / tonemap / 输出传递）；<code>PBR_FRAGMENT_SHADER_LINEAR</code> 则保留线性 HDR 供后处理接管，同文件还提供 WGSL 版本（<code>PBR_WGSL</code>）。</p>' +
        '<div class="diagram">' + pbrVectorsSvg() + '<div class="diagram-caption">Cook-Torrance BRDF：N / L / V / H 向量与 D / G / F 三项</div></div>' +
        '<p><strong>看懂这段代码：</strong>输入是法线 <code>N</code>、视线 <code>V</code>、光线 <code>L</code>、粗糙度 <code>u_roughness</code>、金属度 <code>u_metallic</code> 和基础色 <code>u_baseColor</code>；步骤：背面法线翻转（双面着色）→ 算半程向量 <code>H</code>（带除零保护）和四个点积 → 把粗糙度平方成 <code>alpha</code> → 用 <code>mix(0.04, baseColor, metallic)</code> 得到 <code>F0</code> → 分别算 GGX 法线分布 <code>D</code>、Smith 几何项 <code>G</code>（<code>k = (roughness + 1)^2 / 8</code>）、Schlick 菲涅尔 <code>F</code> → 组合镜面反射项与能量守恒漫反射项 <code>kD = (1 - F)(1 - metallic)</code> → 加环境光近似；输出经 <code>sceneOutput(color, v_fogDepth)</code> 的最终颜色。</p>' +
        '</div>' +
        T.code(
          "void main() {\n" +
          "  vec3 N = normalize(v_normal);\n" +
          "  vec3 V = normalize(u_cameraPos - v_worldPos);\n" +
          "  // Two-sided shading: thin geometry (a plane, a leaf, a cape) must not go\n" +
          "  // black when its back face is visible.\n" +
          "  if (dot(N, V) < 0.0) N = -N;\n" +
          "\n" +
          "  vec3 L = normalize(u_lightDir);\n" +
          "  // Guard V + L against the V = -L degenerate case (normalize(0) is NaN).\n" +
          "  vec3 hv = V + L;\n" +
          "  vec3 H = hv / max(length(hv), 1e-5);\n" +
          "\n" +
          "  float NdotL = max(dot(N, L), 0.0);\n" +
          "  float NdotV = max(dot(N, V), 1e-4);\n" +
          "  float NdotH = max(dot(N, H), 0.0);\n" +
          "  float VdotH = max(dot(V, H), 0.0);\n" +
          "\n" +
          "  // Perceptual roughness to the alpha the BRDF wants.\n" +
          "  float metallic = clamp(u_metallic, 0.0, 1.0);\n" +
          "  float roughness = clamp(u_roughness, 0.0, 1.0);\n" +
          "  float alpha = max(roughness * roughness, 1e-3);\n" +
          "  vec3 F0 = mix(vec3(0.04), u_baseColor, metallic);\n" +
          "  // Direct-light Smith-Schlick k (three.js / glTF direct form).\n" +
          "  float k = (roughness + 1.0) * (roughness + 1.0) / 8.0;\n" +
          "\n" +
          "  float D = distributionGGX(NdotH, alpha);\n" +
          "  float G = geometrySmith(NdotV, NdotL, k);\n" +
          "  vec3 F = fresnelSchlick(VdotH, F0);\n" +
          "  vec3 specular = (D * G) * F / max(4.0 * NdotV * NdotL, 1e-4);\n" +
          "\n" +
          "  // Energy-conserving diffuse: kD = (1 - F) * (1 - metallic).\n" +
          "  vec3 kD = (vec3(1.0) - F) * (1.0 - metallic);\n" +
          "  vec3 diffuse = kD * u_baseColor / PI;\n" +
          "\n" +
          "  vec3 radiance = u_lightColor * NdotL;\n" +
          "  vec3 color = (diffuse + specular) * radiance;\n" +
          "  // ... ambient stand-in, then sceneOutput() for the output-managed variant\n" +
          "  fragColor = vec4(sceneOutput(color, v_fogDepth), 1.0);\n",
          { file: 'packages/gfx/src/materials/pbr.ts', lines: '164-209', title: 'PBR_FRAGMENT_SHADER · Cook-Torrance BRDF' }
        ) +
        '<div class="prose">' +
        '<p><strong>标准混合：</strong>片元着色器输出之后，混合阶段按 <code>C_out = C_src * S + C_dst * D</code> 合成颜色。常见的模式有 Porter-Duff source-over（<code>S = α_src</code>、<code>D = 1 - α_src</code>）、additive（<code>S = α_src</code>、<code>D = 1</code>）、multiply（<code>S = C_dst</code>、<code>D = 1 - α_src</code>）和 screen（<code>S = 1</code>、<code>D = 1 - C_src</code>）。<strong>gfx 的实现：</strong><code>applyMaterialBlend</code>（<code>packages/gfx/src/renderer/gl/index.ts:1627-1648</code>）和批量路径的 <code>blendFuncSeparate</code>（同文件 <code>2038-2066</code>）把 <code>additive</code> / <code>multiply</code> / <code>screen</code> 映射到 GL 的 blend factor（<code>screen</code> 为 <code>ONE, ONE_MINUS_SRC_COLOR</code>；预乘 alpha 时源 RGB 因子换成 <code>ONE</code>）；WebGPU 批量路径的 <code>BLEND</code> 表（<code>packages/gfx/src/renderer/gpu/index.ts:108-115</code>）用 <code>one</code> / <code>one-minus-src</code> 表达同样的因子。材质 pass 按 draw 切换 <code>GL_BLEND</code>：<code>blend: \'normal\'</code> 只在 <code>transparent: true</code> 时开启混合，非 normal 模式总是开启（<code>packages/gfx/src/renderer/base.ts:100-114</code>）。这是 gfx 的一种实现。</p>' +
        '<div class="diagram">' + blendModesSvg() + '<div class="diagram-caption">标准混合模式：source-over / additive / multiply / screen（青色源、琥珀色目标）</div></div>' +
        '<p>这些着色器由 <code>ShaderProgram.compile()</code> 编译和链接。它先分别编译顶点/片元着色器，检查 <code>COMPILE_STATUS</code>，再 <code>linkProgram</code> 并检查 <code>LINK_STATUS</code>；任何一步失败都会把 GL 的错误日志打到控制台、清理已创建的对象并返回 <code>false</code>，上一次成功的 program 保持不变。</p>' +
        '<div class="diagram">' + compileFlowSvg() + '<div class="diagram-caption">ShaderProgram.compile()：编译 → 链接 → 检查状态</div></div>' +
        '<p><strong>看懂这段代码：</strong>输入是两段字符串（顶点着色器源码和片元着色器源码）；步骤：分别调用 <code>compileShader</code> 编译 → 创建 program → 把两个 shader attach 上去 → <code>linkProgram</code> 链接 → 检查 <code>LINK_STATUS</code>，失败就打印日志并返回 <code>false</code>；输出是一个可以直接 <code>useProgram</code> 的着色器程序（或失败状态）。</p>' +
        '</div>' +
        T.code(
          "  compile(vertexSource: string, fragmentSource: string): boolean {\n" +
          "    const gl = this.gl\n" +
          "\n" +
          "    const vertexShader = this.compileShader(gl.VERTEX_SHADER, vertexSource)\n" +
          "    if (!vertexShader) return false\n" +
          "\n" +
          "    const fragmentShader = this.compileShader(gl.FRAGMENT_SHADER, fragmentSource)\n" +
          "    if (!fragmentShader) return false\n" +
          "\n" +
          "    const program = gl.createProgram()\n" +
          "    if (!program) return false\n" +
          "\n" +
          "    gl.attachShader(program, vertexShader)\n" +
          "    gl.attachShader(program, fragmentShader)\n" +
          "    gl.linkProgram(program)\n" +
          "\n" +
          "    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {\n" +
          "      console.error('Shader program link error:', gl.getProgramInfoLog(program))\n" +
          "      return false\n" +
          "    }\n",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '17-46（节选）', title: 'ShaderProgram.compile · 编译与链接' }
        )
      );

      // ---- Section 8: gfx post-processing pipeline (new) ----
      html.push(
        '<div class="prose">' +
        '<h3>八、gfx 的后处理管线</h3>' +
        '<p>gfx 现在提供了一条<strong>可选的后处理管线</strong>（<code>RenderContextOptions.post</code> 或 <code>WebGLRenderer.setPost()</code> / <code>WebGPURenderer.setPost()</code>；契约类型在 <code>packages/gfx/src/renderer/post-types.ts</code>）。后处理（post-processing）就是“先把场景画到一张离屏图片上，再对这张图片做二次加工”。场景先渲染到一个离屏 <strong>HDR</strong>（High Dynamic Range，高动态范围，颜色值可以超过 1）target（GL 有浮点渲染目标时用 <code>rgba16f</code>，否则退回 <code>rgba8</code>；WebGPU 固定 <code>rgba16f</code>），并附带一张深度纹理 <code>sceneDepth</code>；然后调用你提供的 <code>PostPipeline.render(ctx, frame)</code>，通过 <code>ctx.drawPass(options)</code> 执行全屏 <strong>pass</strong>（一次全屏绘制），最后输出到画布。GL 路径需要 <strong>WebGL2</strong>（WebGL1 会警告并忽略 post，见 <code>gl/index.ts:605-608</code>）；WebGPU 路径由 <code>gpu/post.ts</code> 的 <code>GpuPostRuntime</code> / <code>GpuPostContext</code> 实现同一套 <code>PostContext</code> / <code>PostPipeline</code> 契约。</p>' +
        '<p><strong>标准与 gfx 的差异：</strong>GL 后处理 pass 的片元着色器必须是 GLSL ES 3.00（<code>options.fragment</code>，声明 <code>in vec2 vUv; out vec4 fragColor;</code>）；WebGPU 路径必须同时提供 <code>options.wgsl</code>，模块按 <code>@vertex fn vs(@builtin(vertex_index))</code> / <code>@fragment fn fs(...)</code> 编写，binding 0 是 uniform buffer，之后每个 texture 按 <code>textures</code> 声明顺序紧跟它的 sampler（<code>post-types.ts:58-80</code>）。post 开启时，场景目标写入线性 HDR：GL 批量 / 材质路径设置 <code>u_useTonemap = 2</code>（跳过 tonemap 与输出传递）且 <code>u_srgbOut = 0</code>（<code>gl/index.ts:1377-1379, 2266-2278</code>），WebGPU 材质路径同样传 <code>useTonemap = 2</code> / <code>srgbOut = 0</code>（<code>gpu/index.ts:1806-1807</code>），由 pipeline 负责 tonemap 和输出编码；回退用的 copy pass 用 ACES + <code>pow(c, 1/2.2)</code> 近似 sRGB（标准 sRGB 是分段曲线，见上文）。<code>frame</code> 提供 <code>width</code>、<code>height</code>、<code>viewMatrix</code>、<code>projectionMatrix</code>、<code>cameraPosition</code>、<code>near</code>、<code>far</code>、<code>time</code>、<code>dt</code>、<code>shadowMap</code>、<code>shadowMatrix</code>（<code>post-types.ts:82-101</code>），方便写景深、体积雾、屏幕空间阴影等效果。WebGPU 的 <code>ctx.readPixel()</code> 是异步的：返回最近一次 resolve 的结果（滞后一帧），首次 resolve 前返回 <code>null</code>。</p>' +
        '<div class="diagram">' + postPipelineSvg() + '<div class="diagram-caption">gfx 后处理管线：场景 → 离屏 HDR target（颜色 + 深度）→ PostPipeline → 全屏 pass → 画布</div></div>' +
        '<p><strong>看懂这段代码：</strong>输入是一张离屏渲染好的 HDR 颜色纹理 <code>tSrc</code> 和全屏 UV <code>vUv</code>；步骤：用 <code>texture(tSrc, vUv)</code> 采样颜色并取非负 → 用 ACES 曲线把高动态范围压回 0..1 → 用 <code>pow(c, 1/2.2)</code> 做近似 sRGB 编码；输出是最终显示在画布上的颜色。WebGPU 侧的回退 copy 用等价的 WGSL（<code>COPY_SHADER</code>，<code>gpu/post.ts:582-609</code>）。</p>' +
        '</div>' +
        T.code(
          "const COPY_FRAGMENT = `#version 300 es\n" +
          "precision highp float;\n" +
          "in vec2 vUv;\n" +
          "out vec4 fragColor;\n" +
          "uniform sampler2D tSrc;\n" +
          "vec3 aces(vec3 x) {\n" +
          "  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;\n" +
          "  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);\n" +
          "}\n" +
          "void main() {\n" +
          "  vec3 c = max(texture(tSrc, vUv).rgb, vec3(0.0));\n" +
          "  c = aces(c);\n" +
          "  c = pow(c, vec3(1.0 / 2.2));\n" +
          "  fragColor = vec4(c, 1.0);\n" +
          "}\n" +
          "`\n",
          { file: 'packages/gfx/src/renderer/gl/post.ts', lines: '55-70', title: 'PostRuntime · 回退 copy pass（ACES + gamma）' }
        ) +
        '<div class="prose">' +
        '<p><strong>gfx 的实现：</strong><code>PostRuntime</code> 在 <code>beginFrame()</code> 里绑定 <code>sceneColor</code> 的 framebuffer 并清屏（<code>gl/index.ts:1715-1722</code>），在 <code>endFrame()</code> 里关闭深度测试 / 深度写入 / 混合 / 剔除，再调用 <code>post.render(frame)</code>（<code>gl/index.ts:1650-1704</code>）；WebGPU 侧由 <code>GpuPostRuntime</code> 在 <code>setPost()</code> 中安装（<code>gpu/index.ts:2357-2382</code>），并且 <code>GpuPostContext.drawPass()</code> 缺少 <code>wgsl</code> 会直接抛错（<code>gpu/post.ts:756-761</code>）。如果 pipeline 抛错，渲染器会回退到直接渲染，并用 copy pass 把场景拷贝到画布（GL：<code>gl/post.ts:523-536</code>；WebGPU：<code>gpu/post.ts:1188-1252</code>）。没有安装 post 时，渲染器走原来的直接渲染路径，行为不变。</p>' +
        '</div>'
      );

      // ---- Glossary ----
      html.push(
        '<div class="prose">' +
        '<h3>术语表：本章出现的名词</h3>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">GLSL</div><h4>OpenGL Shading Language</h4><p>写 WebGL 着色器的语言；WebGL1 用 GLSL ES 1.00，WebGL2 用 GLSL ES 3.00。</p></div>' +
        '<div class="card"><div class="card-tag">WGSL</div><h4>WebGPU Shading Language</h4><p>WebGPU 的着色器语言，顶点和片元写在同一个模块里，用 <code>@vertex</code> / <code>@fragment</code> 区分。</p></div>' +
        '<div class="card"><div class="card-tag">Shader</div><h4>着色器</h4><p>跑在 GPU 上的小程序：顶点着色器每个顶点跑一次，片元着色器每个片元跑一次。</p></div>' +
        '<div class="card"><div class="card-tag">Attribute</div><h4>顶点属性</h4><p>每个顶点各自一份的数据（位置、颜色、UV），来自 VBO。</p></div>' +
        '<div class="card"><div class="card-tag">Uniform</div><h4>统一变量</h4><p>一次 draw call 内所有顶点和片元都相同的值，比如时间、矩阵、灯光。</p></div>' +
        '<div class="card"><div class="card-tag">Varying</div><h4>传递变量</h4><p>顶点着色器写给片元着色器的值，光栅化时在三角形内部插值。</p></div>' +
        '<div class="card"><div class="card-tag">Interpolation</div><h4>插值</h4><p>按重心权重混合三个顶点的值，让三角形内部平滑过渡。</p></div>' +
        '<div class="card"><div class="card-tag">Rasterizer</div><h4>光栅化器</h4><p>把三角形变成一个个片元（候选像素）的硬件阶段。</p></div>' +
        '<div class="card"><div class="card-tag">NDC</div><h4>归一化设备坐标</h4><p>裁剪后 x、y 在 [-1, 1] 的坐标；WebGL 的 z 是 [-1, 1]，WebGPU 是 [0, 1]。</p></div>' +
        '<div class="card"><div class="card-tag">Framebuffer</div><h4>帧缓冲</h4><p>最终存放像素颜色的内存区域，屏幕显示的就是它。</p></div>' +
        '<div class="card"><div class="card-tag">Precision</div><h4>精度限定符</h4><p><code>lowp</code> / <code>mediump</code> / <code>highp</code>：用多少位浮点来算，位数越少越快但越容易有误差。</p></div>' +
        '<div class="card"><div class="card-tag">Swizzle</div><h4>分量重排</h4><p>用 <code>.xyzw</code> / <code>.rgba</code> / <code>.stpq</code> 任意组合、重排、广播向量分量。</p></div>' +
        '<div class="card"><div class="card-tag">SDF</div><h4>Signed Distance Field</h4><p>有符号距离场：返回点到形状边界的距离，内部为负、外部为正。</p></div>' +
        '<div class="card"><div class="card-tag">FBM</div><h4>Fractal Brownian Motion</h4><p>分形布朗运动：把多层频率翻倍、振幅减半的噪声叠加起来，得到自然纹理。</p></div>' +
        '<div class="card"><div class="card-tag">PBR / BRDF</div><h4>基于物理的渲染</h4><p>PBR 用 BRDF（双向反射分布函数）描述光如何被表面反射；Cook-Torrance 是常用模型。</p></div>' +
        '<div class="card"><div class="card-tag">HDR / Tonemap</div><h4>高动态范围 / 色调映射</h4><p>HDR 允许颜色超过 1；tonemap 把高动态范围压回 0..1 显示范围。</p></div>' +
        '</div>' +
        '</div>'
      );

      // ---- Summary ----
      html.push(
        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>GLSL ES 1.00 / 3.00 和 WGSL 都是每个顶点 / 每个片元跑一遍的小程序；类型以向量和矩阵为主，<code>mix</code> / <code>smoothstep</code> / <code>step</code> / <code>fract</code> 是最常用的数学工具。</li>' +
        '<li>数据流：attributes → vertex shader → <code>gl_Position</code>（WGSL 的 <code>@builtin(position)</code>）+ varyings → 光栅化插值 → fragment shader → 逐片元操作（深度 / 混合）→ 帧缓冲；uniforms 在一次 draw call 内对所有顶点和片元相同。</li>' +
        '<li>坐标空间：local → world → view → clip → NDC → screen；WebGL 的 NDC z 是 [-1, 1]、<code>gl_FragCoord</code> 原点在左下角，WebGPU 的 NDC z 是 [0, 1]、<code>@builtin(position)</code> 原点在左上角；纹理原点 WebGL 在左下、WebGPU 在左上。</li>' +
        '<li>调试：把中间值直接输出成颜色；认真看编译错误的行号；注意精度和 <code>pow</code> 的定义域。</li>' +
        '<li>gfx 的默认着色器是这套标准流程的一个实现：顶点变换、varying 插值、半球光照、雾、ACES tonemap（先于 clamp）与输出传递；PBR 材质使用标准的 Cook-Torrance GGX / Smith / Schlick BRDF；后处理管线（GL 需 WebGL2、WebGPU 由 <code>GpuPostRuntime</code> 实现同一契约，可选）把场景渲染到带深度纹理的 HDR target，再执行 GLSL ES 3.00 / WGSL 全屏 pass。</li>' +
        '</ul></div>'
      );

      return html.join('');
    },

    init: function (root) {
      // =======================================================================
      // Demo A: shader playground
      // =======================================================================
      var canvas = root.querySelector('#ch08-play-canvas');
      var controlsEl = root.querySelector('#ch08-play-controls');
      var lessonsEl = root.querySelector('#ch08-play-lessons');
      var descEl = root.querySelector('#ch08-play-desc');
      var codeEl = root.querySelector('#ch08-play-code');
      var readoutEl = root.querySelector('#ch08-play-readout');
      var captionEl = root.querySelector('#ch08-play-caption');
      var applyBtn = root.querySelector('#ch08-play-apply');
      var resetBtn = root.querySelector('#ch08-play-reset');

      var currentLesson = LESSONS[0];
      var state = {};
      var compileOk = true;
      var errorText = '';
      var resText = '—';
      var timeText = 0;
      var quadBuf = null;
      var debounceTimer = null;
      T.onCleanup(root, function () { if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; } });

      function resetState(lesson) {
        state = {};
        lesson.controls.forEach(function (c) { state[c.name] = c.value; });
      }

      function updateReadout() {
        var html =
          '<span class="kv"><span class="k">状态</span><span class="v ' + (compileOk ? 'good' : 'bad') + '">' + (compileOk ? '编译成功' : '编译失败') + '</span></span>' +
          '<span class="kv"><span class="k">分辨率</span><span class="v">' + T.escapeHtml(resText) + '</span></span>' +
          '<span class="kv"><span class="k">时间 (u_time)</span><span class="v">' + T.fmt(timeText, 2) + 's</span></span>';
        if (!compileOk) {
          html += '<span class="kv" style="flex-basis:100%"><span class="k">错误</span><span class="v bad" style="white-space:pre-wrap;overflow-wrap:anywhere">' + T.escapeHtml(errorText) + '</span></span>';
        }
        readoutEl.innerHTML = html;
      }

      resetState(currentLesson);

      var demo = T.gl.create(canvas, {
        vertex: QUAD_VS,
        fragment: currentLesson.source,
        clear: [0.02, 0.03, 0.06, 1],
        onError: function (msg) {
          compileOk = !msg;
          errorText = msg || '';
          updateReadout();
        },
        onFrame: function (gl, d) {
          if (!d.program) return;
          d.use();
          if (!quadBuf) quadBuf = T.glBuffer(gl, QUAD_VERTS, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
          var loc = d.attrib('a_position');
          if (loc >= 0) {
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
          }
          var c = T.color.parse(state.color || '#4cc9f0');
          var speed = state.speed === undefined ? 1 : state.speed;
          var shaderTime = Math.max(0, d.time) * speed;
          d.uniform('u_time', shaderTime);
          d.uniform('u_resolution', [gl.drawingBufferWidth, gl.drawingBufferHeight]);
          d.uniform('u_scale', state.scale === undefined ? 1 : state.scale);
          d.uniform('u_color', [c.r, c.g, c.b]);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
          if (d.frame === 1 || d.frame % 20 === 0) {
            resText = gl.drawingBufferWidth + ' × ' + gl.drawingBufferHeight;
            timeText = shaderTime;
            updateReadout();
          }
        },
      });

      if (!demo) {
        readoutEl.innerHTML = '<span class="kv"><span class="k">状态</span><span class="v bad">WebGL 不可用</span></span>';
        return;
      }

      function buildControls(lesson) {
        var specs = lesson.controls.map(function (c) {
          if (c.type === 'color') {
            return {
              type: 'color', name: c.name, label: c.label, value: c.value,
              onInput: function (hex) { state[c.name] = hex; },
            };
          }
          return {
            type: 'slider', name: c.name, label: c.label, min: c.min, max: c.max, step: c.step, value: c.value,
            format: function (v) { return c.step < 1 ? T.fmt(v, 2) : String(v); },
            onInput: function (v) { state[c.name] = v; },
          };
        });
        T.controls(controlsEl, specs);
      }

      function renderLessonButtons() {
        lessonsEl.innerHTML = LESSONS.map(function (l) {
          return '<button type="button" class="btn' + (l.id === currentLesson.id ? ' active' : '') + '" data-lesson="' + l.id + '">' + T.escapeHtml(l.title) + '</button>';
        }).join('');
      }

      function applyShader(source) {
        demo.setProgram(QUAD_VS, source);
      }

      function selectLesson(lesson) {
        if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
        currentLesson = lesson;
        resetState(lesson);
        codeEl.value = lesson.source;
        descEl.innerHTML = lesson.desc;
        captionEl.textContent = lesson.title;
        buildControls(lesson);
        renderLessonButtons();
        applyShader(lesson.source);
      }

      codeEl.value = currentLesson.source;
      descEl.innerHTML = currentLesson.desc;
      captionEl.textContent = currentLesson.title;
      buildControls(currentLesson);
      renderLessonButtons();
      updateReadout();

      lessonsEl.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-lesson]');
        if (!btn) return;
        var id = btn.getAttribute('data-lesson');
        var lesson = LESSONS.filter(function (l) { return l.id === id; })[0];
        if (lesson) selectLesson(lesson);
      });

      codeEl.addEventListener('input', function () {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(function () {
          debounceTimer = null;
          applyShader(codeEl.value);
        }, 300);
      });

      codeEl.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
          applyShader(codeEl.value);
        }
      });

      applyBtn.addEventListener('click', function () {
        if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
        applyShader(codeEl.value);
      });

      resetBtn.addEventListener('click', function () {
        if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
        codeEl.value = currentLesson.source;
        applyShader(currentLesson.source);
      });

      // =======================================================================
      // Demo B: GLSL function visualizer
      // =======================================================================
      var fnCanvas = root.querySelector('#ch08-fn-canvas');
      var graphCanvas = root.querySelector('#ch08-fn-graph');
      var fnControlsEl = root.querySelector('#ch08-fn-controls');
      var fnReadoutEl = root.querySelector('#ch08-fn-readout');
      var fnFormulaEl = root.querySelector('#ch08-fn-formula');

      var currentFn = FUNCS[0];
      var fnParams = {};
      var fnQuadBuf = null;
      var fnCtl = null;
      var fnClampBusy = false;

      function resetFnParams(fn) {
        fnParams = {};
        fn.params.forEach(function (p) { fnParams[p.name] = p.value; });
      }

      function buildFnShader(fn) {
        return [
          'precision mediump float;',
          'varying vec2 v_uv;',
          'uniform float u_p1;',
          'uniform float u_p2;',
          'void main() {',
          '  float v = ' + fn.expr + ';',
          '  vec3 col = mix(vec3(0.04, 0.06, 0.12), vec3(0.30, 0.79, 0.94), clamp(v, 0.0, 1.0));',
          '  gl_FragColor = vec4(col, 1.0);',
          '}',
        ].join('\n');
      }

      resetFnParams(currentFn);

      var fnDemo = T.gl.create(fnCanvas, {
        vertex: QUAD_VS,
        fragment: buildFnShader(currentFn),
        animate: false,
        clear: [0.02, 0.03, 0.06, 1],
        onFrame: function (gl, d) {
          if (!d.program) return;
          d.use();
          if (!fnQuadBuf) fnQuadBuf = T.glBuffer(gl, QUAD_VERTS, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, fnQuadBuf);
          var loc = d.attrib('a_position');
          if (loc >= 0) {
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
          }
          d.uniform('u_p1', fnParams.u_p1 === undefined ? 0 : fnParams.u_p1);
          d.uniform('u_p2', fnParams.u_p2 === undefined ? 0 : fnParams.u_p2);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        },
      });

      var graph2d = T.canvas2d(graphCanvas, function (ctx, w, h) {
        drawGraph(ctx, w, h, currentFn.graph, fnParams);
      }, { animate: false });

      function updateFnUI() {
        fnFormulaEl.innerHTML = '<span class="hl">' + T.escapeHtml(currentFn.label) + '</span> = ' + T.escapeHtml(currentFn.formula);
        var paramText = currentFn.params.map(function (p) {
          return p.label + ' = ' + T.fmt(fnParams[p.name], 2);
        }).join(' · ');
        fnReadoutEl.innerHTML =
          '<span class="kv"><span class="k">函数</span><span class="v">' + T.escapeHtml(currentFn.label) + '</span></span>' +
          '<span class="kv"><span class="k">参数</span><span class="v">' + T.escapeHtml(paramText) + '</span></span>' +
          '<span class="kv"><span class="k">说明</span><span class="v" style="color:#c3d0e6">' + T.escapeHtml(currentFn.desc) + '</span></span>';
      }

      function buildFnControls() {
        var specs = [{
          type: 'select', name: 'fn', label: '函数', value: currentFn.id,
          options: FUNCS.map(function (f) { return { value: f.id, label: f.label }; }),
          onInput: function (id) {
            var fn = FUNCS.filter(function (f) { return f.id === id; })[0];
            if (!fn) return;
            currentFn = fn;
            resetFnParams(fn);
            if (fnDemo) fnDemo.setProgram(QUAD_VS, buildFnShader(fn));
            buildFnControls();
            updateFnUI();
            graph2d.redraw();
          },
        }];
        currentFn.params.forEach(function (p) {
          specs.push({
            type: 'slider', name: p.name, label: p.label, min: p.min, max: p.max, step: p.step, value: fnParams[p.name],
            format: function (v) { return p.step < 1 ? T.fmt(v, 2) : String(v); },
            onInput: function (v) {
              if (fnClampBusy) return;
              fnClampBusy = true;
              try {
                fnParams[p.name] = v;
                if (currentFn.id === 'smoothstep') {
                  if (p.name === 'u_p1' && fnParams.u_p2 < v + 0.01) {
                    fnParams.u_p2 = Math.min(1, v + 0.01);
                    if (fnCtl) fnCtl.set('u_p2', fnParams.u_p2);
                  } else if (p.name === 'u_p2' && v < fnParams.u_p1 + 0.01) {
                    fnParams.u_p2 = Math.min(1, fnParams.u_p1 + 0.01);
                    if (fnCtl) fnCtl.set('u_p2', fnParams.u_p2);
                  }
                }
                if (fnDemo) fnDemo.invalidate();
                graph2d.redraw();
                updateFnUI();
              } finally {
                fnClampBusy = false;
              }
            },
          });
        });
        fnCtl = T.controls(fnControlsEl, specs);
      }

      buildFnControls();
      updateFnUI();

      // =======================================================================
      // Demo C: data-flow animation (Canvas2D)
      // =======================================================================
      var flowCanvas = root.querySelector('#ch08-flow-canvas');
      var flowControlsEl = root.querySelector('#ch08-flow-controls');
      var flowReadoutEl = root.querySelector('#ch08-flow-readout');
      var flowCaptionEl = root.querySelector('#ch08-flow-caption');

      var flowStages = [
        { name: 'Attributes', sub: 'VBO · 每顶点', color: '#4cc9f0', data: 'a_position = (0.5, 0.5) · a_color = (1, 0, 0)' },
        { name: 'Vertex Shader', sub: '每顶点跑一次', color: '#7c5cff', data: 'gl_Position = (0.5, 0.5, 0, 1) · v_color = (1, 0, 0)' },
        { name: 'Rasterizer', sub: '三角形 → 片元', color: '#ffb703', data: '重心坐标 λ = (0.25, 0.50, 0.25)' },
        { name: 'Fragment Shader', sub: '每片元跑一次', color: '#3ddc97', data: 'v_color = (0.25, 0.50, 0.25) → 颜色' },
        { name: 'Framebuffer', sub: '像素颜色', color: '#f472b6', data: 'pixel = rgb(64, 128, 64)' },
      ];
      var flowPlaying = true;
      var flowSpeed = 1;
      var flowTime = 0;
      var flowLastReadout = '';

      function updateFlowReadout(stageIdx, local) {
        var st = flowStages[stageIdx];
        var key = stageIdx + ':' + Math.round(local * 20);
        if (key === flowLastReadout) return;
        flowLastReadout = key;
        flowCaptionEl.textContent = st.name;
        flowReadoutEl.innerHTML =
          '<span class="kv"><span class="k">当前阶段</span><span class="v" style="color:' + st.color + '">' + st.name + '</span></span>' +
          '<span class="kv"><span class="k">数据</span><span class="v" style="color:#c3d0e6">' + T.escapeHtml(st.data) + '</span></span>' +
          '<span class="kv"><span class="k">进度</span><span class="v">' + T.fmt(local * 100, 0) + '%</span></span>';
      }

      T.canvas2d(flowCanvas, function (ctx, w, h, time, dt) {
        if (flowPlaying) flowTime += dt * flowSpeed;
        var stageDur = 1.2;
        var total = flowStages.length * stageDur;
        var t = ((flowTime % total) + total) % total;
        var idx = Math.floor(t / stageDur);
        var local = (t - idx * stageDur) / stageDur;
        updateFlowReadout(idx, local);

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var pad = 14;
        var gap = 8;
        var boxW = Math.max(40, (w - pad * 2 - gap * (flowStages.length - 1)) / flowStages.length);
        var boxH = 64;
        var y = 34;
        var centers = [];
        for (var i = 0; i < flowStages.length; i++) {
          var x = pad + i * (boxW + gap);
          var cx = x + boxW / 2;
          centers.push([cx, y + boxH / 2]);
          var active = i === idx;
          ctx.save();
          ctx.globalAlpha = active ? 1 : 0.55;
          T.roundRect(ctx, x, y, boxW, boxH, 8);
          ctx.fillStyle = active ? 'rgba(19,32,60,0.95)' : '#0d1528';
          ctx.fill();
          ctx.strokeStyle = active ? flowStages[i].color : '#2a3f6b';
          ctx.lineWidth = active ? 2 : 1;
          ctx.stroke();
          ctx.fillStyle = active ? '#e8eefb' : '#93a4c3';
          var nameSmall = boxW < 70;
          ctx.font = 'bold ' + (nameSmall ? 7.5 : 10.5) + 'px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          var nameParts = nameSmall ? flowStages[i].name.split(' ') : [flowStages[i].name];
          if (nameParts.length > 1) {
            ctx.fillText(nameParts[0], cx, y + 20);
            ctx.fillText(nameParts[1], cx, y + 31);
          } else {
            ctx.fillText(nameParts[0], cx, y + 24);
          }
          ctx.fillStyle = '#6b7c9c';
          ctx.font = (nameSmall ? 7.5 : 9) + 'px ui-monospace, Menlo, monospace';
          ctx.fillText(flowStages[i].sub, cx, y + 47);
          ctx.restore();
          if (i < flowStages.length - 1) {
            T.arrow(ctx, x + boxW + 1, y + boxH / 2, x + boxW + gap - 1, y + boxH / 2, '#4cc9f0', 1.2);
          }
        }
        var px = centers[idx][0];
        var py = centers[idx][1] + 46;
        var nextX = idx < flowStages.length - 1 ? centers[idx + 1][0] : centers[idx][0];
        var packetX = px + (nextX - px) * local;
        ctx.beginPath();
        ctx.arc(packetX, py, 5, 0, Math.PI * 2);
        ctx.fillStyle = flowStages[idx].color;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        var cardY = 122;
        T.roundRect(ctx, pad, cardY, w - pad * 2, Math.max(40, h - cardY - 12), 8);
        ctx.fillStyle = 'rgba(10,16,32,0.85)';
        ctx.fill();
        ctx.strokeStyle = '#1b2a4a';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = flowStages[idx].color;
        ctx.font = 'bold 10px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(flowStages[idx].name + ' 输出', pad + 10, cardY + 8);
        ctx.fillStyle = '#cfe0fb';
        ctx.font = (w < 480 ? 8.5 : 10) + 'px ui-monospace, Menlo, monospace';
        ctx.fillText(flowStages[idx].data, pad + 10, cardY + 24);
      }, { animate: true });

      var flowCtl = T.controls(flowControlsEl, [
        {
          type: 'toggle', name: 'play', label: '播放', value: true,
          onInput: function (v) { flowPlaying = v; },
        },
        {
          type: 'slider', name: 'speed', label: '速度', min: 0.2, max: 3, step: 0.1, value: 1,
          format: function (v) { return T.fmt(v, 1) + '×'; },
          onInput: function (v) { flowSpeed = v; },
        },
        {
          type: 'button', name: 'step', label: '单步 → 下一阶段',
          onClick: function () {
            flowPlaying = false;
            flowCtl.set('play', false);
            var stageDur = 1.2;
            var total = flowStages.length * stageDur;
            var t = ((flowTime % total) + total) % total;
            var idx = Math.floor(t / stageDur);
            flowTime = ((idx + 1) % flowStages.length) * stageDur;
            flowLastReadout = '';
          },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () { flowTime = 0; flowLastReadout = ''; },
        },
      ]);

      // =======================================================================
      // Demo D: varying interpolation animation (Canvas2D)
      // =======================================================================
      var varyCanvas = root.querySelector('#ch08-vary-canvas');
      var varyControlsEl = root.querySelector('#ch08-vary-controls');
      var varyReadoutEl = root.querySelector('#ch08-vary-readout');
      var varyCaptionEl = root.querySelector('#ch08-vary-caption');

      var varyAuto = true;
      var varySpeed = 1;
      var varyT = 0.25;
      var varyMode = 'color';
      var varyShowWeights = true;
      var varyLastReadout = '';

      function varyBary(A, B, C, P) {
        var area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
        if (Math.abs(area) < 1e-6) return [0, 0, 0];
        var lA = ((B[0] - P[0]) * (C[1] - P[1]) - (B[1] - P[1]) * (C[0] - P[0])) / area;
        var lB = ((C[0] - P[0]) * (A[1] - P[1]) - (C[1] - P[1]) * (A[0] - P[0])) / area;
        return [lA, lB, 1 - lA - lB];
      }

      function varyWeights(t) {
        var a = 0.5 + 0.35 * Math.sin(t * 2.1);
        var b = 0.5 + 0.35 * Math.sin(t * 2.1 + 2.094);
        var c = 0.5 + 0.35 * Math.sin(t * 2.1 + 4.188);
        var s = a + b + c;
        return [a / s, b / s, c / s];
      }

      function drawVaryHandle(ctx, p, color, label) {
        ctx.beginPath();
        ctx.arc(p[0], p[1], 7, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#e8eefb';
        ctx.font = 'bold 11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(label, p[0], p[1] - 12);
      }

      T.canvas2d(varyCanvas, function (ctx, w, h, time, dt) {
        if (varyAuto) varyT = (varyT + dt * 0.18 * varySpeed) % 1;
        var A = [w * 0.18, h * 0.82];
        var B = [w * 0.82, h * 0.82];
        var C = [w * 0.5, h * 0.14];
        var l = varyWeights(varyT * Math.PI * 2);
        var P = [l[0] * A[0] + l[1] * B[0] + l[2] * C[0], l[0] * A[1] + l[1] * B[1] + l[2] * C[1]];
        var r = T.clamp(l[0], 0, 1);
        var g = T.clamp(l[1], 0, 1);
        var b = T.clamp(l[2], 0, 1);
        var hex = T.color.toHex({ r: r, g: g, b: b });
        var scalar = l[1] * 0.5 + l[2] * 1.0;

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C[0], C[1]); ctx.closePath();
        ctx.clip();
        var cell = 14;
        for (var y = 0; y < h; y += cell) {
          for (var x = 0; x < w; x += cell) {
            var ww = varyBary(A, B, C, [x + cell / 2, y + cell / 2]);
            if (varyMode === 'color') {
              ctx.fillStyle = 'rgb(' + Math.round(T.clamp(ww[0], 0, 1) * 255) + ',' + Math.round(T.clamp(ww[1], 0, 1) * 255) + ',' + Math.round(T.clamp(ww[2], 0, 1) * 255) + ')';
            } else {
              var sv = T.clamp(ww[1] * 0.5 + ww[2], 0, 1);
              var q = Math.round(sv * 255);
              ctx.fillStyle = 'rgb(' + q + ',' + q + ',' + q + ')';
            }
            ctx.fillRect(x, y, cell + 1, cell + 1);
          }
        }
        ctx.restore();

        ctx.beginPath();
        ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C[0], C[1]); ctx.closePath();
        ctx.strokeStyle = 'rgba(232,238,251,0.8)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        drawVaryHandle(ctx, A, '#ff6b6b', 'A (1,0,0)');
        drawVaryHandle(ctx, B, '#3ddc97', 'B (0,1,0)');
        drawVaryHandle(ctx, C, '#4cc9f0', 'C (0,0,1)');

        if (varyShowWeights) {
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(232,238,251,0.35)';
          ctx.lineWidth = 1;
          [A, B, C].forEach(function (V) {
            ctx.beginPath(); ctx.moveTo(P[0], P[1]); ctx.lineTo(V[0], V[1]); ctx.stroke();
          });
          ctx.restore();
        }
        ctx.beginPath();
        ctx.arc(P[0], P[1], 9, 0, Math.PI * 2);
        ctx.fillStyle = varyMode === 'color' ? hex : 'rgb(' + Math.round(scalar * 255) + ',' + Math.round(scalar * 255) + ',' + Math.round(scalar * 255) + ')';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('P', P[0], P[1] - 14);

        var key = l.map(function (v) { return v.toFixed(3); }).join(',') + varyMode;
        if (key !== varyLastReadout) {
          varyLastReadout = key;
          varyCaptionEl.textContent = varyMode === 'color' ? '插值颜色' : '插值标量';
          varyReadoutEl.innerHTML =
            '<span class="kv"><span class="k">λA</span><span class="v" style="color:#ff6b6b">' + T.fmt(l[0], 3) + '</span></span>' +
            '<span class="kv"><span class="k">λB</span><span class="v" style="color:#3ddc97">' + T.fmt(l[1], 3) + '</span></span>' +
            '<span class="kv"><span class="k">λC</span><span class="v" style="color:#4cc9f0">' + T.fmt(l[2], 3) + '</span></span>' +
            '<span class="kv"><span class="k">插值颜色</span><span class="v" style="color:' + hex + '"><span class="swatch" style="background:' + hex + ';margin-right:4px;"></span>' + hex + '</span></span>' +
            '<span class="kv"><span class="k">插值标量</span><span class="v">' + T.fmt(scalar, 3) + '</span></span>';
        }
      }, { animate: true });

      var varyCtl = T.controls(varyControlsEl, [
        {
          type: 'toggle', name: 'auto', label: '自动移动探针', value: true,
          onInput: function (v) { varyAuto = v; },
        },
        {
          type: 'slider', name: 'speed', label: '速度', min: 0.2, max: 3, step: 0.1, value: 1,
          format: function (v) { return T.fmt(v, 1) + '×'; },
          onInput: function (v) { varySpeed = v; },
        },
        {
          type: 'slider', name: 't', label: '探针位置 t', min: 0, max: 1, step: 0.01, value: 0.25,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { varyT = v; varyAuto = false; varyCtl.set('auto', false); },
        },
        {
          type: 'select', name: 'mode', label: '插值内容', value: 'color',
          options: [
            { value: 'color', label: '颜色 (RGB)' },
            { value: 'scalar', label: '标量 (灰度)' },
          ],
          onInput: function (v) { varyMode = v; varyLastReadout = ''; },
        },
        {
          type: 'toggle', name: 'weights', label: '显示权重连线', value: true,
          onInput: function (v) { varyShowWeights = v; },
        },
      ]);

      // =======================================================================
      // Demo E: uniform vs attribute (WebGL)
      // =======================================================================
      var attrCanvas = root.querySelector('#ch08-attr-canvas');
      var attrControlsEl = root.querySelector('#ch08-attr-controls');
      var attrReadoutEl = root.querySelector('#ch08-attr-readout');
      var attrCaptionEl = root.querySelector('#ch08-attr-caption');

      var ATTR_VS = [
        'attribute vec2 a_position;',
        'attribute vec3 a_color;',
        'varying vec3 v_color;',
        'uniform float u_useAttr;',
        'uniform vec3 u_uniformColor;',
        'void main() {',
        '  gl_Position = vec4(a_position, 0.0, 1.0);',
        '  v_color = mix(u_uniformColor, a_color, u_useAttr);',
        '}',
      ].join('\n');
      var ATTR_FS = [
        'precision mediump float;',
        'varying vec3 v_color;',
        'void main() { gl_FragColor = vec4(v_color, 1.0); }',
      ].join('\n');
      var ATTR_VERTS = new Float32Array([
        -0.95, -0.55, 1, 0, 0,
        -0.35, -0.55, 0, 1, 0,
        -0.65, 0.55, 0, 0, 1,
        -0.30, -0.55, 1, 1, 0,
        0.30, -0.55, 0, 1, 1,
        0.00, 0.55, 1, 0, 1,
        0.35, -0.55, 1, 1, 1,
        0.95, -0.55, 1, 0.5, 0,
        0.65, 0.55, 0.6, 0.2, 1,
      ]);
      var attrUseAttr = true;
      var attrUniformHex = '#4cc9f0';
      var attrAnimate = false;
      var attrBuf = null;
      var attrLastReadout = '';

      function attrUniformRgb(time) {
        if (!attrAnimate) return T.color.parse(attrUniformHex);
        var h = (time * 0.15) % 1;
        var i = Math.floor(h * 6);
        var f = h * 6 - i;
        var q = 1 - f;
        var t = f;
        var r = 0, g = 0, b = 0;
        switch (i % 6) {
          case 0: r = 1; g = t; b = 0; break;
          case 1: r = q; g = 1; b = 0; break;
          case 2: r = 0; g = 1; b = t; break;
          case 3: r = 0; g = q; b = 1; break;
          case 4: r = t; g = 0; b = 1; break;
          default: r = 1; g = 0; b = q; break;
        }
        return { r: r, g: g, b: b };
      }

      function updateAttrReadout(rgb) {
        var hex = T.color.toHex(rgb);
        var key = (attrUseAttr ? 'a' : 'u') + hex + attrAnimate;
        if (key === attrLastReadout) return;
        attrLastReadout = key;
        attrCaptionEl.textContent = attrUseAttr ? 'attribute 颜色（每顶点不同）' : 'uniform 颜色（所有顶点相同）';
        attrReadoutEl.innerHTML =
          '<span class="kv"><span class="k">模式</span><span class="v ' + (attrUseAttr ? 'good' : 'warn') + '">' + (attrUseAttr ? 'attribute（每顶点）' : 'uniform（全局）') + '</span></span>' +
          '<span class="kv"><span class="k">uniform 颜色</span><span class="v" style="color:' + hex + '"><span class="swatch" style="background:' + hex + ';margin-right:4px;"></span>' + hex + '</span></span>' +
          '<span class="kv"><span class="k">attribute 示例</span><span class="v" style="color:#c3d0e6">顶点 A=(1,0,0) · B=(0,1,0) · C=(0,0,1)</span></span>';
      }

      var attrDemo = T.gl.create(attrCanvas, {
        vertex: ATTR_VS,
        fragment: ATTR_FS,
        clear: [0.02, 0.03, 0.06, 1],
        onFrame: function (gl, d) {
          if (!d.program) return;
          d.use();
          if (!attrBuf) attrBuf = T.glBuffer(gl, ATTR_VERTS, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, attrBuf);
          var posLoc = d.attrib('a_position');
          var colLoc = d.attrib('a_color');
          if (posLoc >= 0) {
            gl.enableVertexAttribArray(posLoc);
            gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 5 * 4, 0);
          }
          if (colLoc >= 0) {
            gl.enableVertexAttribArray(colLoc);
            gl.vertexAttribPointer(colLoc, 3, gl.FLOAT, false, 5 * 4, 2 * 4);
          }
          var rgb = attrUniformRgb(d.time);
          d.uniform('u_useAttr', attrUseAttr ? 1 : 0);
          d.uniform('u_uniformColor', [rgb.r, rgb.g, rgb.b]);
          gl.drawArrays(gl.TRIANGLES, 0, 9);
          updateAttrReadout(rgb);
        },
      });

      if (attrDemo) {
        T.controls(attrControlsEl, [
          {
            type: 'toggle', name: 'useAttr', label: '使用 attribute 颜色', value: true,
            onInput: function (v) { attrUseAttr = v; attrLastReadout = ''; },
          },
          {
            type: 'color', name: 'uniformColor', label: 'uniform 颜色', value: '#4cc9f0',
            onInput: function (hex) { attrUniformHex = hex; attrLastReadout = ''; },
          },
          {
            type: 'toggle', name: 'animate', label: 'uniform 随时间变化', value: false,
            onInput: function (v) { attrAnimate = v; attrLastReadout = ''; },
          },
        ]);
        updateAttrReadout(T.color.parse(attrUniformHex));
      } else {
        attrReadoutEl.innerHTML = '<span class="kv"><span class="k">状态</span><span class="v bad">WebGL 不可用</span></span>';
      }

      // =======================================================================
      // Demo F: precision / quantization (Canvas2D)
      // =======================================================================
      var precCanvas = root.querySelector('#ch08-precision-canvas');
      var precControlsEl = root.querySelector('#ch08-precision-controls');
      var precReadoutEl = root.querySelector('#ch08-precision-readout');
      var precCaptionEl = root.querySelector('#ch08-precision-caption');

      var precBits = 8;
      var precShowError = true;
      var precSampleX = 0.37;
      var precLastReadout = '';

      function precQuantize(v, bits) {
        var levels = Math.pow(2, bits) - 1;
        return Math.round(T.clamp(v, 0, 1) * levels) / levels;
      }

      var prec2d = T.canvas2d(precCanvas, function (ctx, w, h) {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var pad = 16;
        var barW = Math.max(40, w - pad * 2);
        var barH = 34;
        var y1 = 30;
        var y2 = y1 + barH + 26;
        var levels = Math.pow(2, precBits) - 1;

        var g1 = ctx.createLinearGradient(pad, 0, pad + barW, 0);
        g1.addColorStop(0, '#000000');
        g1.addColorStop(1, '#ffffff');
        ctx.fillStyle = g1;
        ctx.fillRect(pad, y1, barW, barH);
        ctx.strokeStyle = '#2a3f6b';
        ctx.lineWidth = 1;
        ctx.strokeRect(pad, y1, barW, barH);

        var bands = Math.min(barW, Math.max(1, Math.round(levels)));
        var bandW = barW / bands;
        for (var i = 0; i < bands; i++) {
          var v = precQuantize((i + 0.5) / bands, precBits);
          var q = Math.round(v * 255);
          ctx.fillStyle = 'rgb(' + q + ',' + q + ',' + q + ')';
          ctx.fillRect(pad + i * bandW, y2, Math.ceil(bandW) + 0.5, barH);
        }
        ctx.strokeStyle = '#2a3f6b';
        ctx.strokeRect(pad, y2, barW, barH);

        ctx.fillStyle = '#93a4c3';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('连续渐变（理想）', pad, y1 - 6);
        ctx.fillText('量化后（' + precBits + ' bit · ' + (levels + 1) + ' 级）', pad, y2 - 6);

        var sx = pad + T.clamp(precSampleX, 0, 1) * barW;
        ctx.strokeStyle = '#ffb703';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, y1 - 4);
        ctx.lineTo(sx, y2 + barH + 4);
        ctx.stroke();

        if (precShowError) {
          var ey = y2 + barH + 22;
          var eh = Math.max(20, h - ey - 12);
          ctx.fillStyle = 'rgba(10,16,32,0.8)';
          ctx.fillRect(pad, ey, barW, eh);
          ctx.strokeStyle = '#1b2a4a';
          ctx.strokeRect(pad, ey, barW, eh);
          ctx.beginPath();
          var N = 160;
          for (var k = 0; k <= N; k++) {
            var x = k / N;
            var err = precQuantize(x, precBits) - x;
            var px = pad + x * barW;
            var py = ey + eh / 2 - err * eh * 0.9;
            if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.fillStyle = '#6b7c9c';
          ctx.font = '9px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText('量化误差（量化值 - 真实值）', pad + 6, ey + 4);
        }

        var step = 1 / levels;
        var maxErr = step / 2;
        var sampleQ = precQuantize(precSampleX, precBits);
        var key = precBits + ':' + precShowError + ':' + precSampleX.toFixed(3);
        if (key !== precLastReadout) {
          precLastReadout = key;
          var pname = precBits <= 10 ? 'lowp' : precBits <= 16 ? 'mediump' : 'highp';
          precCaptionEl.textContent = precBits + ' bit · ' + pname;
          precReadoutEl.innerHTML =
            '<span class="kv"><span class="k">位宽</span><span class="v">' + precBits + ' bit</span></span>' +
            '<span class="kv"><span class="k">量化级数</span><span class="v">' + (levels + 1) + '</span></span>' +
            '<span class="kv"><span class="k">步长</span><span class="v">' + step.toFixed(5) + '</span></span>' +
            '<span class="kv"><span class="k">最大误差</span><span class="v">' + maxErr.toFixed(5) + '</span></span>' +
            '<span class="kv"><span class="k">采样 x</span><span class="v">' + T.fmt(precSampleX, 3) + ' → ' + T.fmt(sampleQ, 3) + '</span></span>' +
            '<span class="kv"><span class="k">对应精度</span><span class="v">' + pname + '</span></span>';
        }
      }, { animate: false });

      T.controls(precControlsEl, [
        {
          type: 'slider', name: 'bits', label: '位宽 (bits)', min: 4, max: 24, step: 1, value: 8,
          format: function (v) { return v + ' bit'; },
          onInput: function (v) { precBits = v; prec2d.redraw(); },
        },
        {
          type: 'slider', name: 'sample', label: '采样位置 x', min: 0, max: 1, step: 0.01, value: 0.37,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { precSampleX = v; prec2d.redraw(); },
        },
        {
          type: 'toggle', name: 'error', label: '显示误差曲线', value: true,
          onInput: function (v) { precShowError = v; prec2d.redraw(); },
        },
      ]);

      // =======================================================================
      // Demo G: texture sampling (Canvas2D)
      // =======================================================================
      var texCanvas = root.querySelector('#ch08-tex-canvas');
      var texControlsEl = root.querySelector('#ch08-tex-controls');
      var texReadoutEl = root.querySelector('#ch08-tex-readout');
      var texCaptionEl = root.querySelector('#ch08-tex-caption');

      var texFilter = 'linear';
      var texU = 0.37;
      var texV = 0.62;
      var texAuto = true;
      var texLastReadout = '';

      function texelColor(ix, iy) {
        ix = T.clamp(ix, 0, 7);
        iy = T.clamp(iy, 0, 7);
        return {
          r: ix / 7,
          g: iy / 7,
          b: ((ix + iy) % 2 === 0) ? 0.75 : 0.25,
        };
      }

      function sampleTexture(u, v, filter) {
        var x = T.clamp(u, 0, 1) * 8 - 0.5;
        var y = T.clamp(v, 0, 1) * 8 - 0.5;
        if (filter === 'nearest') {
          var ix = T.clamp(Math.floor(x + 0.5), 0, 7);
          var iy = T.clamp(Math.floor(y + 0.5), 0, 7);
          return { color: texelColor(ix, iy), ix: ix, iy: iy, weights: null };
        }
        var x0 = Math.floor(x), y0 = Math.floor(y);
        var fx = x - x0, fy = y - y0;
        var c00 = texelColor(x0, y0), c10 = texelColor(x0 + 1, y0);
        var c01 = texelColor(x0, y0 + 1), c11 = texelColor(x0 + 1, y0 + 1);
        var w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        return {
          color: {
            r: c00.r * w00 + c10.r * w10 + c01.r * w01 + c11.r * w11,
            g: c00.g * w00 + c10.g * w10 + c01.g * w01 + c11.g * w11,
            b: c00.b * w00 + c10.b * w10 + c01.b * w01 + c11.b * w11,
          },
          ix: x0, iy: y0, weights: [w00, w10, w01, w11],
        };
      }

      T.canvas2d(texCanvas, function (ctx, w, h, time, dt) {
        if (texAuto) {
          texU = 0.5 + 0.42 * Math.sin(time * 0.7);
          texV = 0.5 + 0.42 * Math.cos(time * 0.9);
        }
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var pad = 16;
        var size = Math.min(w * 0.42, h - 88);
        size = Math.max(80, size);
        var tx = pad, ty = 34;
        var cell = size / 8;
        for (var iy = 0; iy < 8; iy++) {
          for (var ix = 0; ix < 8; ix++) {
            var c = texelColor(ix, iy);
            ctx.fillStyle = 'rgb(' + Math.round(c.r * 255) + ',' + Math.round(c.g * 255) + ',' + Math.round(c.b * 255) + ')';
            ctx.fillRect(tx + ix * cell, ty + (7 - iy) * cell, cell + 0.5, cell + 0.5);
          }
        }
        ctx.strokeStyle = '#2a3f6b';
        ctx.lineWidth = 1;
        ctx.strokeRect(tx, ty, size, size);
        ctx.fillStyle = '#93a4c3';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('8×8 纹理（v=0 在底部）', tx, ty - 6);

        var sx = tx + T.clamp(texU, 0, 1) * size;
        var sy = ty + (1 - T.clamp(texV, 0, 1)) * size;
        ctx.strokeStyle = '#ffb703';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx - 8, sy); ctx.lineTo(sx + 8, sy);
        ctx.moveTo(sx, sy - 8); ctx.lineTo(sx, sy + 8);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sx, sy, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#ffb703';
        ctx.fill();

        var zx = tx + size + 28;
        var zy = ty;
        var zsize = Math.min(w - zx - pad, size);
        zsize = Math.max(60, zsize);
        var zcell = zsize / 2;
        var res = sampleTexture(texU, texV, texFilter);
        var baseX = res.ix, baseY = res.iy;
        for (var j = 0; j < 2; j++) {
          for (var i = 0; i < 2; i++) {
            var cc = texelColor(baseX + i, baseY + j);
            ctx.fillStyle = 'rgb(' + Math.round(cc.r * 255) + ',' + Math.round(cc.g * 255) + ',' + Math.round(cc.b * 255) + ')';
            ctx.fillRect(zx + i * zcell, zy + (1 - j) * zcell, zcell + 0.5, zcell + 0.5);
            ctx.strokeStyle = '#1b2a4a';
            ctx.strokeRect(zx + i * zcell, zy + (1 - j) * zcell, zcell, zcell);
          }
        }
        ctx.strokeStyle = '#2a3f6b';
        ctx.strokeRect(zx, zy, zsize, zsize);
        ctx.fillStyle = '#93a4c3';
        ctx.fillText('2×2 邻域放大', zx, zy - 6);

        var localX = (T.clamp(texU, 0, 1) * 8 - 0.5) - baseX;
        var localY = (T.clamp(texV, 0, 1) * 8 - 0.5) - baseY;
        var zsx = zx + (T.clamp(localX, 0, 1) + 0.5) * zcell;
        var zsy = zy + (1.5 - T.clamp(localY, 0, 1)) * zcell;
        ctx.beginPath();
        ctx.arc(zsx, zsy, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#060a14';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        var hex = T.color.toHex(res.color);
        var swY = ty + size + 18;
        ctx.fillStyle = hex;
        ctx.fillRect(tx, swY, 44, 24);
        ctx.strokeStyle = '#2a3f6b';
        ctx.strokeRect(tx, swY, 44, 24);
        ctx.fillStyle = '#cfe0fb';
        ctx.font = '11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('采样结果 ' + hex, tx + 54, swY + 12);

        var key = texFilter + ':' + texU.toFixed(3) + ':' + texV.toFixed(3);
        if (key !== texLastReadout) {
          texLastReadout = key;
          texCaptionEl.textContent = texFilter === 'nearest' ? 'nearest（最近邻）' : 'linear（双线性）';
          var wText = res.weights
            ? res.weights.map(function (v) { return T.fmt(v, 2); }).join(' / ')
            : '—';
          texReadoutEl.innerHTML =
            '<span class="kv"><span class="k">过滤方式</span><span class="v">' + (texFilter === 'nearest' ? 'nearest' : 'linear') + '</span></span>' +
            '<span class="kv"><span class="k">UV</span><span class="v">(' + T.fmt(texU, 3) + ', ' + T.fmt(texV, 3) + ')</span></span>' +
            '<span class="kv"><span class="k">纹素坐标</span><span class="v">(' + res.ix + ', ' + res.iy + ')</span></span>' +
            '<span class="kv"><span class="k">采样颜色</span><span class="v" style="color:' + hex + '"><span class="swatch" style="background:' + hex + ';margin-right:4px;"></span>' + hex + '</span></span>' +
            '<span class="kv"><span class="k">权重</span><span class="v">' + wText + '</span></span>';
        }
      }, { animate: true });

      var texCtl = T.controls(texControlsEl, [
        {
          type: 'select', name: 'filter', label: '过滤方式', value: 'linear',
          options: [
            { value: 'nearest', label: 'nearest（最近邻）' },
            { value: 'linear', label: 'linear（双线性）' },
          ],
          onInput: function (v) { texFilter = v; texLastReadout = ''; },
        },
        {
          type: 'slider', name: 'u', label: 'U', min: 0, max: 1, step: 0.01, value: 0.37,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { texU = v; texAuto = false; texCtl.set('auto', false); texLastReadout = ''; },
        },
        {
          type: 'slider', name: 'v', label: 'V', min: 0, max: 1, step: 0.01, value: 0.62,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { texV = v; texAuto = false; texCtl.set('auto', false); texLastReadout = ''; },
        },
        {
          type: 'toggle', name: 'auto', label: '自动移动采样点', value: true,
          onInput: function (v) { texAuto = v; },
        },
      ]);
    },
  });
})();
