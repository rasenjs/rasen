/**
 * Chapter 09 — Rasterization math: barycentric coordinates, interpolation and depth.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  // ---------------------------------------------------------------------------
  // Barycentric helpers
  // ---------------------------------------------------------------------------
  function bary(A, B, C, P) {
    var area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    if (Math.abs(area) < 1e-6) return [0, 0, 0];
    var lA = ((B[0] - P[0]) * (C[1] - P[1]) - (B[1] - P[1]) * (C[0] - P[0])) / area;
    var lB = ((C[0] - P[0]) * (A[1] - P[1]) - (C[1] - P[1]) * (A[0] - P[0])) / area;
    var lC = 1 - lA - lB;
    return [lA, lB, lC];
  }

  function fillTri(ctx, p1, p2, p3, color) {
    ctx.beginPath();
    ctx.moveTo(p1[0], p1[1]);
    ctx.lineTo(p2[0], p2[1]);
    ctx.lineTo(p3[0], p3[1]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawHandle(ctx, p, color, label) {
    ctx.beginPath();
    ctx.arc(p[0], p[1], 8, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.fillStyle = '#e8eefb';
    ctx.font = 'bold 12px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(label, p[0], p[1] - 12);
  }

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

  function rasterSvg() {
    var A = [44, 164], B = [232, 140], C = [128, 32];
    var area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    function weights(P) {
      var lA = ((B[0] - P[0]) * (C[1] - P[1]) - (B[1] - P[1]) * (C[0] - P[0])) / area;
      var lB = ((C[0] - P[0]) * (A[1] - P[1]) - (C[1] - P[1]) * (A[0] - P[0])) / area;
      return [lA, lB, 1 - lA - lB];
    }
    var out = [];
    out.push('<svg viewBox="0 0 860 300" width="860" height="300" style="min-width:640px" role="img" aria-label="Rasterization">');
    out.push('<defs>' + svgMarker('ch09-ras-arrow', '#4cc9f0') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    out.push(svgText(30, 22, '像素中心代入边函数', '#e8eefb', 12, 'start', 700));
    out.push(svgText(470, 22, '覆盖的像素 → 片元', '#e8eefb', 12, 'start', 700));
    var ox = 30, oy = 40;
    for (var j = 0; j < 10; j++) {
      for (var i = 0; i < 14; i++) {
        var cx = i * 20 + 10;
        var cy = j * 20 + 10;
        var w = weights([cx, cy]);
        var inside = w[0] >= 0 && w[1] >= 0 && w[2] >= 0;
        out.push('<rect x="' + (ox + i * 20) + '" y="' + (oy + j * 20) + '" width="20" height="20" fill="' + (inside ? 'rgba(76,201,240,0.28)' : '#0a1020') + '" stroke="#1b2a4a" stroke-width="0.6"/>');
        out.push('<circle cx="' + (ox + cx) + '" cy="' + (oy + cy) + '" r="2" fill="' + (inside ? '#3ddc97' : '#3a4a6a') + '"/>');
      }
    }
    out.push('<polygon points="' + (ox + A[0]) + ',' + (oy + A[1]) + ' ' + (ox + B[0]) + ',' + (oy + B[1]) + ' ' + (ox + C[0]) + ',' + (oy + C[1]) + '" fill="none" stroke="#4cc9f0" stroke-width="1.8"/>');
    var rx = 470, ry = 40;
    for (var j2 = 0; j2 < 10; j2++) {
      for (var i2 = 0; i2 < 14; i2++) {
        var cx2 = i2 * 20 + 10;
        var cy2 = j2 * 20 + 10;
        var w2 = weights([cx2, cy2]);
        var inside2 = w2[0] >= 0 && w2[1] >= 0 && w2[2] >= 0;
        out.push('<rect x="' + (rx + i2 * 20) + '" y="' + (ry + j2 * 20) + '" width="20" height="20" fill="' + (inside2 ? '#4cc9f0' : '#0a1020') + '" stroke="#1b2a4a" stroke-width="0.6"/>');
      }
    }
    out.push('<polygon points="' + (rx + A[0]) + ',' + (ry + A[1]) + ' ' + (rx + B[0]) + ',' + (ry + B[1]) + ' ' + (rx + C[0]) + ',' + (ry + C[1]) + '" fill="none" stroke="#e8eefb" stroke-width="1.8"/>');
    out.push(svgArrow(330, 140, 450, 140, '#4cc9f0', 'ch09-ras-arrow'));
    out.push(svgText(390, 128, '边函数 E ≥ 0', '#93a4c3', 10, 'middle'));
    out.push(svgText(390, 158, '生成片元', '#93a4c3', 10, 'middle'));
    out.push('<circle cx="40" cy="270" r="3" fill="#3ddc97"/>');
    out.push(svgText(50, 274, '像素中心在三角形内', '#93a4c3', 10, 'start'));
    out.push('<circle cx="220" cy="270" r="3" fill="#3a4a6a"/>');
    out.push(svgText(230, 274, '在外部 → 跳过', '#93a4c3', 10, 'start'));
    out.push(svgText(430, 290, '共享边由 top-left 规则只归属一个三角形，避免重复着色。', '#6b7c9c', 10, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function perspDiagramSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 340" width="860" height="340" style="min-width:640px" role="img" aria-label="Perspective-correct interpolation">');
    out.push('<defs>' + svgMarker('ch09-persp-arrow', '#4cc9f0') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    out.push(svgText(430, 20, '3D 空间：M 是 A、B 的中点', '#e8eefb', 12, 'middle', 700));
    out.push('<polygon points="60,150 800,150 660,70 200,70" fill="rgba(76,201,240,0.05)" stroke="#2a3f6b"/>');
    out.push('<line x1="120" y1="140" x2="740" y2="80" stroke="#4cc9f0" stroke-width="2"/>');
    out.push('<circle cx="120" cy="140" r="5" fill="#ffb703"/>');
    out.push('<circle cx="740" cy="80" r="5" fill="#3ddc97"/>');
    out.push('<circle cx="430" cy="110" r="5" fill="#7c5cff"/>');
    out.push(svgText(120, 160, 'A (w=1)', '#ffb703', 10.5, 'middle'));
    out.push(svgText(740, 100, 'B (w=3)', '#3ddc97', 10.5, 'middle'));
    out.push(svgText(430, 100, 'M (w=2)', '#7c5cff', 10.5, 'middle'));
    out.push(svgText(430, 190, '屏幕空间：屏幕中点 ≠ 3D 中点的投影', '#e8eefb', 12, 'middle', 700));
    out.push('<line x1="100" y1="210" x2="760" y2="210" stroke="#93a4c3" stroke-width="1.5"/>');
    out.push('<circle cx="100" cy="210" r="4" fill="#ffb703"/>');
    out.push('<circle cx="760" cy="210" r="4" fill="#3ddc97"/>');
    out.push('<circle cx="430" cy="210" r="4" fill="#ffb703"/>');
    out.push('<circle cx="595" cy="210" r="4" fill="#3ddc97"/>');
    out.push(svgText(100, 228, "A'", '#ffb703', 10.5, 'middle'));
    out.push(svgText(760, 228, "B'", '#3ddc97', 10.5, 'middle'));
    out.push(svgText(430, 246, '屏幕中点（仿射）', '#ffb703', 10, 'middle'));
    out.push(svgText(595, 246, '正确的投影中点（透视校正）', '#3ddc97', 10, 'middle'));
    var x0 = 100, x1 = 760, w = x1 - x0;
    out.push(svgText(40, 278, '仿射', '#ffb703', 10, 'start', 700));
    out.push(svgText(40, 303, '透视校正', '#3ddc97', 10, 'start', 700));
    for (var k = 0; k < 8; k++) {
      var a0 = x0 + (k / 8) * w;
      var a1 = x0 + ((k + 1) / 8) * w;
      out.push('<rect x="' + a0 + '" y="266" width="' + (a1 - a0) + '" height="18" fill="' + (k % 2 === 0 ? '#4cc9f0' : '#13203c') + '"/>');
      var s0 = 3 * k / (8 + 2 * k);
      var s1 = 3 * (k + 1) / (8 + 2 * (k + 1));
      var p0 = x0 + s0 * w;
      var p1 = x0 + s1 * w;
      out.push('<rect x="' + p0 + '" y="291" width="' + (p1 - p0) + '" height="18" fill="' + (k % 2 === 0 ? '#4cc9f0' : '#13203c') + '"/>');
    }
    out.push('<rect x="' + x0 + '" y="266" width="' + w + '" height="18" fill="none" stroke="#2a3f6b"/>');
    out.push('<rect x="' + x0 + '" y="291" width="' + w + '" height="18" fill="none" stroke="#2a3f6b"/>');
    out.push(svgText(430, 330, '透视校正的格子向远处（右）压缩；仿射在屏幕空间等分，纹理就会“游泳”。', '#6b7c9c', 10, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function depthDiagramSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 330" width="860" height="330" style="min-width:640px" role="img" aria-label="Depth buffer and precision">');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    out.push(svgText(230, 22, '深度缓冲：每个像素保存最近深度', '#e8eefb', 12, 'middle', 700));
    var quads = [
      { depth: 0.2, color: '#ffb703', c0: 0, c1: 2, r0: 0, r1: 1 },
      { depth: 0.5, color: '#f472b6', c0: 1, c1: 3, r0: 1, r1: 2 },
      { depth: 0.8, color: '#4cc9f0', c0: 2, c1: 4, r0: 0, r1: 3 },
    ];
    function nearest(col, row) {
      var best = null;
      for (var q = 0; q < quads.length; q++) {
        var qd = quads[q];
        if (col >= qd.c0 && col <= qd.c1 && row >= qd.r0 && row <= qd.r1) {
          if (!best || qd.depth < best.depth) best = qd;
        }
      }
      return best;
    }
    var gx1 = 40, gy = 70, cell = 32;
    var gx2 = 240;
    for (var row = 0; row < 4; row++) {
      for (var col = 0; col < 5; col++) {
        var n = nearest(col, row);
        var fill1 = n ? n.color : '#0a1020';
        out.push('<rect x="' + (gx1 + col * cell) + '" y="' + (gy + row * cell) + '" width="' + cell + '" height="' + cell + '" fill="' + fill1 + '" stroke="#1b2a4a" stroke-width="0.8"/>');
        var fill2 = n ? 'rgb(' + Math.round(n.depth * 255) + ',' + Math.round(n.depth * 255) + ',' + Math.round(n.depth * 255) + ')' : '#0a1020';
        out.push('<rect x="' + (gx2 + col * cell) + '" y="' + (gy + row * cell) + '" width="' + cell + '" height="' + cell + '" fill="' + fill2 + '" stroke="#1b2a4a" stroke-width="0.8"/>');
        if (n) {
          out.push(svgText(gx2 + col * cell + cell / 2, gy + row * cell + cell / 2 + 4, n.depth.toFixed(1), n.depth > 0.5 ? '#0a1020' : '#e8eefb', 9, 'middle'));
        }
      }
    }
    out.push(svgText(gx1 + 80, 215, '颜色缓冲（最近者胜）', '#93a4c3', 10, 'middle'));
    out.push(svgText(gx2 + 80, 215, '深度缓冲（最小值）', '#93a4c3', 10, 'middle'));
    out.push('<rect x="40" y="235" width="12" height="12" fill="#ffb703"/>');
    out.push(svgText(58, 246, '近 0.2', '#93a4c3', 10, 'start'));
    out.push('<rect x="120" y="235" width="12" height="12" fill="#f472b6"/>');
    out.push(svgText(138, 246, '中 0.5', '#93a4c3', 10, 'start'));
    out.push('<rect x="200" y="235" width="12" height="12" fill="#4cc9f0"/>');
    out.push(svgText(218, 246, '远 0.8', '#93a4c3', 10, 'start'));
    out.push(svgText(230, 275, '无论绘制顺序如何，深度缓冲保留最小值。', '#6b7c9c', 10, 'middle'));
    out.push(svgText(650, 22, '深度精度：near 越小，远处越挤', '#e8eefb', 12, 'middle', 700));
    var px0 = 500, px1 = 820, py0 = 70, py1 = 230;
    out.push('<rect x="' + px0 + '" y="' + py0 + '" width="' + (px1 - px0) + '" height="' + (py1 - py0) + '" fill="#0a1020" stroke="#2a3f6b"/>');
    for (var g = 0; g <= 2; g++) {
      var gy2 = py1 - (g / 2) * (py1 - py0);
      out.push('<line x1="' + px0 + '" y1="' + gy2 + '" x2="' + px1 + '" y2="' + gy2 + '" stroke="#1b2a4a" stroke-width="1"/>');
      out.push(svgText(px0 - 6, gy2 + 3, (g / 2).toFixed(1), '#6b7c9c', 9, 'end'));
    }
    var ticks = [0.1, 1, 10, 100];
    for (var t = 0; t < ticks.length; t++) {
      var tx = px0 + (Math.log10(ticks[t]) + 1) / 3 * (px1 - px0);
      out.push('<line x1="' + tx + '" y1="' + py0 + '" x2="' + tx + '" y2="' + py1 + '" stroke="#1b2a4a" stroke-width="1"/>');
      out.push(svgText(tx, py1 + 14, String(ticks[t]), '#6b7c9c', 9, 'middle'));
    }
    out.push(svgText((px0 + px1) / 2, py1 + 22, '距离 d（对数轴）', '#93a4c3', 9.5, 'middle'));
    function curve(near, far, color) {
      var pts = [];
      var steps = 80;
      for (var s = 0; s <= steps; s++) {
        var d = near * Math.pow(far / near, s / steps);
        var depth = far / (far - near) * (1 - near / d);
        var x = px0 + (Math.log10(d) + 1) / 3 * (px1 - px0);
        var y = py1 - depth * (py1 - py0);
        pts.push((s === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1));
      }
      return '<path d="' + pts.join(' ') + '" fill="none" stroke="' + color + '" stroke-width="2"/>';
    }
    out.push(curve(0.1, 100, '#ff6b6b'));
    out.push(curve(1, 100, '#3ddc97'));
    out.push('<line x1="500" y1="272" x2="520" y2="272" stroke="#ff6b6b" stroke-width="2"/>');
    out.push(svgText(526, 276, 'near=0.1, far=100', '#93a4c3', 9.5, 'start'));
    out.push('<line x1="660" y1="272" x2="680" y2="272" stroke="#3ddc97" stroke-width="2"/>');
    out.push(svgText(686, 276, 'near=1.0, far=100', '#93a4c3', 9.5, 'start'));
    out.push(svgText(650, 300, 'near=0.1 时，d=1 的深度已经 ≈ 0.90；near=1.0 时 d=1 的深度 = 0。', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(650, 318, '深度与 1/z 成正比：大部分精度集中在近平面附近。', '#6b7c9c', 9.5, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function aaDiagramSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 240" width="860" height="240" style="min-width:640px" role="img" aria-label="Anti-aliasing comparison">');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    var panels = [
      { x: 50, title: '无抗锯齿（二值覆盖）', mode: 'binary' },
      { x: 330, title: 'MSAA 4×（4 个采样点）', mode: 'msaa' },
      { x: 610, title: 'SDF + smoothstep（覆盖率）', mode: 'sdf' },
    ];
    var samples = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
    for (var p = 0; p < panels.length; p++) {
      var gx = panels[p].x, gy = 50;
      out.push(svgText(gx + 80, 30, panels[p].title, '#e8eefb', 11, 'middle', 700));
      for (var j = 0; j < 8; j++) {
        for (var i = 0; i < 8; i++) {
          var coverage;
          if (panels[p].mode === 'binary') {
            coverage = (i + 0.5) + (j + 0.5) < 8 ? 1 : 0;
          } else if (panels[p].mode === 'msaa') {
            var count = 0;
            for (var s = 0; s < samples.length; s++) {
              if (i + samples[s][0] + j + samples[s][1] < 8) count++;
            }
            coverage = count / 4;
          } else {
            var d = ((i + 0.5) + (j + 0.5) - 8) / Math.SQRT2;
            coverage = Math.max(0, Math.min(1, 0.5 - d));
          }
          var r = Math.round(10 + (76 - 10) * coverage);
          var g = Math.round(16 + (201 - 16) * coverage);
          var b = Math.round(32 + (240 - 32) * coverage);
          out.push('<rect x="' + (gx + i * 20) + '" y="' + (gy + j * 20) + '" width="20" height="20" fill="rgb(' + r + ',' + g + ',' + b + ')"/>');
        }
      }
      out.push('<rect x="' + gx + '" y="' + gy + '" width="160" height="160" fill="none" stroke="#2a3f6b"/>');
      out.push('<line x1="' + gx + '" y1="' + (gy + 160) + '" x2="' + (gx + 160) + '" y2="' + gy + '" stroke="#ffb703" stroke-width="1.5"/>');
    }
    out.push('</g></svg>');
    return out.join('');
  }

  function vertexPipelineSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 220" width="860" height="220" style="min-width:640px" role="img" aria-label="Vertex transform pipeline">');
    out.push('<defs>' + svgMarker('ch09-vp-arrow', '#4cc9f0') + svgMarker('ch09-vp-arrow2', '#7c5cff') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    out.push(svgBox(20, 80, 120, 54, '#13203c', '#2a3f6b'));
    out.push(svgText(80, 102, 'a_position', '#e8eefb', 11, 'middle', 700));
    out.push(svgText(80, 120, '世界坐标', '#93a4c3', 9.5, 'middle'));
    out.push(svgBox(300, 80, 120, 54, '#13203c', '#4cc9f0'));
    out.push(svgText(360, 102, 'viewPos', '#e8eefb', 11, 'middle', 700));
    out.push(svgText(360, 120, '观察空间', '#93a4c3', 9.5, 'middle'));
    out.push(svgBox(590, 80, 140, 54, '#13203c', '#ffb703'));
    out.push(svgText(660, 102, 'gl_Position', '#e8eefb', 11, 'middle', 700));
    out.push(svgText(660, 120, '裁剪空间', '#93a4c3', 9.5, 'middle'));
    out.push(svgBox(170, 16, 100, 36, '#13203c', '#7c5cff', 6));
    out.push(svgText(220, 39, 'u_view', '#e8eefb', 10.5, 'middle', 700));
    out.push(svgBox(450, 16, 110, 36, '#13203c', '#7c5cff', 6));
    out.push(svgText(505, 39, 'u_projection', '#e8eefb', 10.5, 'middle', 700));
    out.push(svgArrow(142, 107, 298, 107, '#4cc9f0', 'ch09-vp-arrow'));
    out.push(svgText(220, 100, '× u_view', '#ffb703', 10, 'middle'));
    out.push(svgArrow(422, 107, 588, 107, '#4cc9f0', 'ch09-vp-arrow'));
    out.push(svgText(505, 100, '× u_projection', '#ffb703', 10, 'middle'));
    out.push('<line x1="220" y1="52" x2="220" y2="78" stroke="#7c5cff" stroke-width="1.4" stroke-dasharray="4 3" marker-end="url(#ch09-vp-arrow2)"/>');
    out.push('<line x1="505" y1="52" x2="505" y2="78" stroke="#7c5cff" stroke-width="1.4" stroke-dasharray="4 3" marker-end="url(#ch09-vp-arrow2)"/>');
    out.push(svgText(430, 152, 'varyings → 光栅化插值 → 片元着色器', '#93a4c3', 10, 'middle'));
    var varyings = [
      { name: 'v_color', expr: '= a_color' },
      { name: 'v_texCoord', expr: '= a_texCoord' },
      { name: 'v_normal', expr: '= a_normal' },
      { name: 'v_worldPos', expr: '= a_position' },
      { name: 'v_fogDepth', expr: '= -viewPos.z' },
    ];
    for (var i = 0; i < varyings.length; i++) {
      var x = 20 + i * 160;
      out.push(svgBox(x, 164, 150, 40, '#13203c', '#2a3f6b', 6));
      out.push(svgText(x + 75, 182, varyings[i].name, '#e8eefb', 10, 'middle', 700));
      out.push(svgText(x + 75, 197, varyings[i].expr, '#93a4c3', 9, 'middle'));
    }
    out.push('</g></svg>');
    return out.join('');
  }

  function depthTestFlowSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 220" width="860" height="220" style="min-width:640px" role="img" aria-label="Depth test flow">');
    out.push('<defs>' + svgMarker('ch09-dt-arrow', '#4cc9f0') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" font-size="10">');
    out.push(svgBox(20, 16, 820, 40, '#13203c', '#7c5cff', 6));
    out.push(svgText(430, 41, 'activateDepth(): DEPTH_TEST on · depthFunc LEQUAL · depthMask(true) · CULL_FACE off', '#e8eefb', 11, 'middle', 700));
    out.push(svgText(430, 78, '深度缓冲当前值 = 0.5', '#93a4c3', 10, 'middle'));
    var rows = [
      { y: 92, frag: '新片元 depth = 0.3', cmp: '0.3 &lt; 0.5', result: '通过 → 写入颜色 + 深度 0.3', color: '#3ddc97' },
      { y: 152, frag: '新片元 depth = 0.7', cmp: '0.7 &lt; 0.5', result: '失败 → 丢弃（不写颜色 / 深度）', color: '#ff6b6b' },
    ];
    for (var i = 0; i < rows.length; i++) {
      var y = rows[i].y;
      out.push(svgBox(20, y, 180, 44, '#13203c', '#2a3f6b', 6));
      out.push(svgText(110, y + 27, rows[i].frag, '#e8eefb', 10, 'middle'));
      out.push(svgArrow(202, y + 22, 238, y + 22, '#4cc9f0', 'ch09-dt-arrow'));
      out.push(svgBox(240, y, 180, 44, '#13203c', '#ffb703', 6));
      out.push(svgText(330, y + 27, rows[i].cmp, '#e8eefb', 10, 'middle'));
      out.push(svgArrow(422, y + 22, 458, y + 22, '#4cc9f0', 'ch09-dt-arrow'));
      out.push(svgBox(460, y, 380, 44, '#13203c', rows[i].color, 6));
      out.push(svgText(650, y + 27, rows[i].result, rows[i].color, 10.5, 'middle', 700));
    }
    out.push(svgText(430, 212, '深度测试通过才写入颜色；depthMask 为 true 时同时更新深度值。', '#6b7c9c', 10, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }


  // ---------------------------------------------------------------------------
  // Demo B shaders: perspective-correct vs affine UV
  // ---------------------------------------------------------------------------
  var PERSP_VS = [
    'attribute vec3 a_position;',
    'attribute vec2 a_uv;',
    'uniform mat4 u_mvp;',
    'varying vec2 v_uv;',
    'void main() {',
    '  gl_Position = u_mvp * vec4(a_position, 1.0);',
    '  v_uv = a_uv;',
    '}',
  ].join('\n');

  var PERSP_FS = [
    'precision mediump float;',
    'varying vec2 v_uv;',
    'uniform vec2 u_s0;',
    'uniform vec2 u_s1;',
    'uniform vec2 u_s2;',
    'uniform vec2 u_uv0;',
    'uniform vec2 u_uv1;',
    'uniform vec2 u_uv2;',
    'uniform float u_affine;',
    'uniform float u_checks;',
    '',
    '// Screen-space barycentric UV (no perspective correction)',
    'vec2 affineUV(vec2 p) {',
    '  vec2 e0 = u_s1 - u_s0;',
    '  vec2 e1 = u_s2 - u_s0;',
    '  vec2 ep = p - u_s0;',
    '  float denom = e0.x * e1.y - e0.y * e1.x;',
    '  float b1 = (ep.x * e1.y - ep.y * e1.x) / denom;',
    '  float b2 = (e0.x * ep.y - e0.y * ep.x) / denom;',
    '  float b0 = 1.0 - b1 - b2;',
    '  return b0 * u_uv0 + b1 * u_uv1 + b2 * u_uv2;',
    '}',
    '',
    'void main() {',
    '  vec2 uv = mix(v_uv, affineUV(gl_FragCoord.xy), u_affine);',
    '  vec2 c = floor(uv * u_checks);',
    '  float check = mod(c.x + c.y, 2.0);',
    '  vec3 col = mix(vec3(0.05, 0.08, 0.16), vec3(0.30, 0.79, 0.94), check);',
    '  vec2 f = fract(uv * u_checks);',
    '  float line = step(0.92, max(f.x, f.y));',
    '  col = mix(col, vec3(1.0), line * 0.45);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  var PERSP_VERTS = new Float32Array([
    // triangle 0: v0, v1, v2
    -1, -1, 0, 0, 0,
    1, -1, 0, 1, 0,
    1, 1, 0, 1, 1,
    // triangle 1: v0, v2, v3
    -1, -1, 0, 0, 0,
    1, 1, 0, 1, 1,
    -1, 1, 0, 0, 1,
  ]);

  var PERSP_CORNERS = [
    [-1, -1, 0, 0, 0],
    [1, -1, 0, 1, 0],
    [1, 1, 0, 1, 1],
    [-1, 1, 0, 0, 1],
  ];
  var PERSP_TRIS = [[0, 1, 2], [0, 2, 3]];

  // ---------------------------------------------------------------------------
  // Demo C shaders: depth buffer
  // ---------------------------------------------------------------------------
  var DEPTH_VS = [
    'attribute vec3 a_position;',
    'attribute vec3 a_color;',
    'attribute vec2 a_uv;',
    'varying vec3 v_color;',
    'varying vec2 v_uv;',
    'varying float v_depth;',
    'void main() {',
    '  gl_Position = vec4(a_position, 1.0);',
    '  v_color = a_color;',
    '  v_uv = a_uv;',
    '  v_depth = a_position.z * 0.5 + 0.5;',
    '}',
  ].join('\n');

  var DEPTH_FS = [
    'precision mediump float;',
    'varying vec3 v_color;',
    'varying vec2 v_uv;',
    'varying float v_depth;',
    'uniform float u_showDepth;',
    'void main() {',
    '  vec3 col = mix(v_color, vec3(v_depth), u_showDepth);',
    '  float edge = max(abs(v_uv.x - 0.5), abs(v_uv.y - 0.5)) * 2.0;',
    '  float border = smoothstep(0.92, 0.96, edge);',
    '  col = mix(col, vec3(1.0), border * 0.55);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  function pushQuad(arr, cx, cy, half, z, r, g, b) {
    var x0 = cx - half, x1 = cx + half, y0 = cy - half, y1 = cy + half;
    var corners = [
      [x0, y0, 0, 0], [x1, y0, 1, 0], [x1, y1, 1, 1],
      [x0, y0, 0, 0], [x1, y1, 1, 1], [x0, y1, 0, 1],
    ];
    corners.forEach(function (c) {
      arr.push(c[0], c[1], z, r, g, b, c[2], c[3]);
    });
  }

  // Draw order: near (amber, z=-0.6), far (cyan, z=0.6), middle (pink, z=0).
  var DEPTH_VERTS = (function () {
    var arr = [];
    pushQuad(arr, -0.32, 0.08, 0.48, -0.6, 1.0, 0.718, 0.012);
    pushQuad(arr, 0.32, 0.08, 0.48, 0.6, 0.298, 0.788, 0.941);
    pushQuad(arr, 0.0, -0.08, 0.48, 0.0, 0.957, 0.447, 0.714);
    return new Float32Array(arr);
  })();

  // ---------------------------------------------------------------------------
  // Three-backend shader references (WGSL / GLSL ES 3.00 / GLSL ES 1.00)
  // ---------------------------------------------------------------------------
  var PERSP_TABS_WGSL = [
    '// ... uniform buffer: mvp, s0/s1/s2, uv0/uv1/uv2, resolution, affine, checks',
    '@group(0) @binding(0) var<uniform> u: Uniforms;',
    'struct VOut {',
    '  @builtin(position) pos: vec4<f32>,',
    '  @location(0) uv: vec2<f32>,',
    '};',
    '@vertex',
    'fn vs_main(@location(0) position: vec3<f32>, @location(1) uv: vec2<f32>) -> VOut {',
    '  var o: VOut;',
    '  o.pos = u.mvp * vec4<f32>(position, 1.0);',
    '  o.uv = uv;',
    '  return o;',
    '}',
    'fn affineUV(p: vec2<f32>) -> vec2<f32> {',
    '  let e0 = u.s1 - u.s0;',
    '  let e1 = u.s2 - u.s0;',
    '  let ep = p - u.s0;',
    '  let denom = e0.x * e1.y - e0.y * e1.x;',
    '  let b1 = (ep.x * e1.y - ep.y * e1.x) / denom;',
    '  let b2 = (e0.x * ep.y - e0.y * ep.x) / denom;',
    '  return (1.0 - b1 - b2) * u.uv0 + b1 * u.uv1 + b2 * u.uv2;',
    '}',
    '@fragment',
    'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
    '  // WebGPU framebuffer origin is top-left; flip y to match bottom-left u_s values.',
    '  let p = vec2<f32>(in.pos.x, u.resolution.y - in.pos.y);',
    '  let uv = mix(in.uv, affineUV(p), u.affine);',
    '  let c = floor(uv * u.checks);',
    '  let check = (c.x + c.y) - 2.0 * floor((c.x + c.y) / 2.0);',
    '  var col = mix(vec3<f32>(0.05, 0.08, 0.16), vec3<f32>(0.30, 0.79, 0.94), check);',
    '  let f = fract(uv * u.checks);',
    '  col = mix(col, vec3<f32>(1.0), step(0.92, max(f.x, f.y)) * 0.45);',
    '  return vec4<f32>(col, 1.0);',
    '}',
  ].join('\n');

  var PERSP_TABS_GL2 = [
    '// --- vertex shader ---',
    '#version 300 es',
    'layout(location = 0) in vec3 a_position;',
    'layout(location = 1) in vec2 a_uv;',
    'uniform mat4 u_mvp;',
    'out vec2 v_uv;',
    'void main() {',
    '  gl_Position = u_mvp * vec4(a_position, 1.0);',
    '  v_uv = a_uv;',
    '}',
    '// --- fragment shader ---',
    '#version 300 es',
    'precision mediump float;',
    'in vec2 v_uv;',
    '// ... uniforms: u_s0..u_s2, u_uv0..u_uv2, u_affine, u_checks',
    'out vec4 fragColor;',
    'vec2 affineUV(vec2 p) {',
    '  vec2 e0 = u_s1 - u_s0;',
    '  vec2 e1 = u_s2 - u_s0;',
    '  vec2 ep = p - u_s0;',
    '  float denom = e0.x * e1.y - e0.y * e1.x;',
    '  float b1 = (ep.x * e1.y - ep.y * e1.x) / denom;',
    '  float b2 = (e0.x * ep.y - e0.y * ep.x) / denom;',
    '  return (1.0 - b1 - b2) * u_uv0 + b1 * u_uv1 + b2 * u_uv2;',
    '}',
    'void main() {',
    '  vec2 uv = mix(v_uv, affineUV(gl_FragCoord.xy), u_affine);',
    '  vec2 c = floor(uv * u_checks);',
    '  float check = mod(c.x + c.y, 2.0);',
    '  vec3 col = mix(vec3(0.05, 0.08, 0.16), vec3(0.30, 0.79, 0.94), check);',
    '  vec2 f = fract(uv * u_checks);',
    '  col = mix(col, vec3(1.0), step(0.92, max(f.x, f.y)) * 0.45);',
    '  fragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  var PERSP_TABS_GL1 = [
    '// --- vertex shader ---',
    'attribute vec3 a_position;',
    'attribute vec2 a_uv;',
    'uniform mat4 u_mvp;',
    'varying vec2 v_uv;',
    'void main() {',
    '  gl_Position = u_mvp * vec4(a_position, 1.0);',
    '  v_uv = a_uv;',
    '}',
    '// --- fragment shader ---',
    'precision mediump float;',
    'varying vec2 v_uv;',
    '// ... uniforms: u_s0..u_s2, u_uv0..u_uv2, u_affine, u_checks',
    'vec2 affineUV(vec2 p) {',
    '  vec2 e0 = u_s1 - u_s0;',
    '  vec2 e1 = u_s2 - u_s0;',
    '  vec2 ep = p - u_s0;',
    '  float denom = e0.x * e1.y - e0.y * e1.x;',
    '  float b1 = (ep.x * e1.y - ep.y * e1.x) / denom;',
    '  float b2 = (e0.x * ep.y - e0.y * ep.x) / denom;',
    '  return (1.0 - b1 - b2) * u_uv0 + b1 * u_uv1 + b2 * u_uv2;',
    '}',
    'void main() {',
    '  vec2 uv = mix(v_uv, affineUV(gl_FragCoord.xy), u_affine);',
    '  vec2 c = floor(uv * u_checks);',
    '  float check = mod(c.x + c.y, 2.0);',
    '  vec3 col = mix(vec3(0.05, 0.08, 0.16), vec3(0.30, 0.79, 0.94), check);',
    '  vec2 f = fract(uv * u_checks);',
    '  col = mix(col, vec3(1.0), step(0.92, max(f.x, f.y)) * 0.45);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  var DEPTH_TABS_WGSL = [
    '// ... uniform buffer: showDepth (padded to 16 bytes)',
    '@group(0) @binding(0) var<uniform> u: Uniforms;',
    'struct VOut {',
    '  @builtin(position) pos: vec4<f32>,',
    '  @location(0) color: vec3<f32>,',
    '  @location(1) uv: vec2<f32>,',
    '  @location(2) depth: f32,',
    '};',
    '@vertex',
    'fn vs_main(@location(0) position: vec3<f32>, @location(1) color: vec3<f32>,',
    '           @location(2) uv: vec2<f32>) -> VOut {',
    '  var o: VOut;',
    '  o.pos = vec4<f32>(position, 1.0);',
    '  o.color = color;',
    '  o.uv = uv;',
    '  // WebGPU clip-space z is already in [0, 1] (same as depth), unlike WebGL\'s [-1, 1].',
    '  o.depth = position.z;',
    '  return o;',
    '}',
    '@fragment',
    'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
    '  var col = mix(in.color, vec3<f32>(in.depth), u.showDepth);',
    '  let edge = max(abs(in.uv.x - 0.5), abs(in.uv.y - 0.5)) * 2.0;',
    '  col = mix(col, vec3<f32>(1.0), smoothstep(0.92, 0.96, edge) * 0.55);',
    '  return vec4<f32>(col, 1.0);',
    '}',
  ].join('\n');

  var DEPTH_TABS_GL2 = [
    '// --- vertex shader ---',
    '#version 300 es',
    'layout(location = 0) in vec3 a_position;',
    'layout(location = 1) in vec3 a_color;',
    'layout(location = 2) in vec2 a_uv;',
    'out vec3 v_color;',
    'out vec2 v_uv;',
    'out float v_depth;',
    'void main() {',
    '  gl_Position = vec4(a_position, 1.0);',
    '  v_color = a_color;',
    '  v_uv = a_uv;',
    '  v_depth = a_position.z * 0.5 + 0.5;',
    '}',
    '// --- fragment shader ---',
    '#version 300 es',
    'precision mediump float;',
    'in vec3 v_color;',
    'in vec2 v_uv;',
    'in float v_depth;',
    'uniform float u_showDepth;',
    'out vec4 fragColor;',
    'void main() {',
    '  vec3 col = mix(v_color, vec3(v_depth), u_showDepth);',
    '  float edge = max(abs(v_uv.x - 0.5), abs(v_uv.y - 0.5)) * 2.0;',
    '  col = mix(col, vec3(1.0), smoothstep(0.92, 0.96, edge) * 0.55);',
    '  fragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  var DEPTH_TABS_GL1 = [
    '// --- vertex shader ---',
    'attribute vec3 a_position;',
    'attribute vec3 a_color;',
    'attribute vec2 a_uv;',
    'varying vec3 v_color;',
    'varying vec2 v_uv;',
    'varying float v_depth;',
    'void main() {',
    '  gl_Position = vec4(a_position, 1.0);',
    '  v_color = a_color;',
    '  v_uv = a_uv;',
    '  v_depth = a_position.z * 0.5 + 0.5;',
    '}',
    '// --- fragment shader ---',
    'precision mediump float;',
    'varying vec3 v_color;',
    'varying vec2 v_uv;',
    'varying float v_depth;',
    'uniform float u_showDepth;',
    'void main() {',
    '  vec3 col = mix(v_color, vec3(v_depth), u_showDepth);',
    '  float edge = max(abs(v_uv.x - 0.5), abs(v_uv.y - 0.5)) * 2.0;',
    '  col = mix(col, vec3(1.0), smoothstep(0.92, 0.96, edge) * 0.55);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Chapter registration
  // ---------------------------------------------------------------------------
  T.registerChapter({
    id: 'raster-math',
    num: '09',
    group: '渲染',
    title: '光栅化数学：重心坐标、插值与深度',
    subtitle: '三角形是怎么变成像素的？为什么颜色会平滑过渡？为什么远处的纹理不会“扭曲”？答案都在重心坐标和透视除法里。',

    render: function () {
      var html = [];

      // ---- Section 1: rasterization & barycentric ----
      html.push(
        '<div class="prose">' +
        '<h3>一、光栅化：三角形怎么变成像素</h3>' +
        '<p>顶点着色器跑完后，GPU 手里只有三个屏幕坐标（以及每个顶点的颜色、UV、法线等属性）。接下来的<strong>光栅化</strong>（rasterization：把三角形变成一个个像素/片元的过程）要回答两个问题：<strong>哪些像素被这个三角形覆盖？</strong>以及<strong>每个像素上的属性值是多少？</strong></p>' +
        '<p>GPU 不会对每个像素做复杂的几何求交。它用<strong>边函数</strong>（edge function）：三角形每条边把平面分成两侧，三个边函数都 ≥ 0 的点就在三角形内部。对每个像素，取它的<strong>像素中心</strong>（pixel center）代入三个边函数；如果都在内侧，这个像素就生成一个<strong>片元</strong>（fragment，可以理解为“候选像素”），交给片元着色器。共享边上的像素中心由 <strong>top-left 规则</strong>（左上规则：一条边上的像素只归属它上方或左方的那个三角形）只归属一个三角形，避免同一条边被两个三角形重复着色。</p>' +
        '<div class="callout tip"><div class="callout-title">术语解释：先认识这几个词</div>' +
        '<p><strong>varying（传递变量）</strong>：顶点着色器写给片元着色器的值，光栅化时会在三角形内部做<strong>插值</strong>（interpolation，按权重混合三个顶点的值）。<strong>重心坐标</strong>（barycentric coordinates）：三个权重 λA、λB、λC，表示点 P 离三个顶点各有多近，满足 λA + λB + λC = 1。<strong>透视校正</strong>（perspective-correct）：3D 透视投影后，屏幕上的线性插值不等于 3D 空间里的线性插值，GPU 用 <code>attr/w</code> 和 <code>1/w</code> 修正；不做修正的叫<strong>仿射</strong>（affine，屏幕空间线性）。<strong>深度缓冲</strong>（depth buffer / z-buffer）：每个像素保存一个“目前最近深度”的数组；<strong>深度测试</strong>（depth test）决定新片元能不能写进去。<strong>绕序</strong>（winding）：三角形三个顶点是顺时针还是逆时针排列，用来判断正面/背面；<strong>剔除</strong>（culling）就是直接跳过背面（或正面）不画。</p></div>' +
        '<div class="formula">' +
        'E_AB(P) = (B.x - A.x)(P.y - A.y) - (B.y - A.y)(P.x - A.x)<br>' +
        '// E_AB(P) 是三角形 ABP 的有向面积的两倍；CCW 三角形内部 E ≥ 0' +
        '</div>' +
        '<div class="diagram">' + rasterSvg() + '<div class="diagram-caption">光栅化：像素中心代入边函数，全部 ≥ 0 的像素生成片元</div></div>' +
        '<p>把三个边函数除以三角形总面积，就得到<strong>重心坐标（barycentric coordinates）</strong> λA、λB、λC。它们满足 λA + λB + λC = 1，并且：</p>' +
        '<div class="formula">' +
        'λA = area(PBC) / area(ABC)<br>' +
        'λB = area(PCA) / area(ABC)<br>' +
        'λC = area(PAB) / area(ABC)<br>' +
        'P = <span class="hl">λA * A + λB * B + λC * C</span>' +
        '</div>' +
        '<p>重心坐标的几何意义非常直观：λA 是“P 离 A 有多近”的权重——P 在 A 点时 λA = 1，在 BC 边上时 λA = 0。三个子三角形 PBC、PCA、PAB 的面积比例，正好就是三个权重。</p>' +
        '<p>更重要的是，<strong>任何顶点属性都可以用同样的权重插值</strong>：</p>' +
        '<div class="formula">' +
        'attr(P) = <span class="hl">λA * attrA + λB * attrB + λC * attrC</span>' +
        '</div>' +
        '<p>颜色、UV、法线、深度……全都走这一个公式。这就是为什么三个顶点分别给红、绿、蓝，三角形内部会平滑渐变；也是为什么纹理坐标在三角形内是线性的。GPU 在光栅化阶段自动完成这件事，片元着色器里读到的 <code>v_color</code>、<code>v_texCoord</code> 已经是插值后的值。</p>' +
        '<p><strong>标准插值限定符：</strong>GLSL ES 1.00 没有插值限定符（所有 varying 都是透视校正的）；GLSL ES 3.00 有 <code>smooth</code>（默认）和 <code>flat</code>；WGSL 有 <code>@interpolate(perspective)</code>（默认）、<code>@interpolate(linear)</code>（屏幕空间线性）和 <code>@interpolate(flat)</code>。gfx 的 ES3 着色器里 <code>flat out int v_texIdx</code> 就是 gfx 的实现（纹理索引是整数，不能插值）。</p>' +
        '<div class="callout"><div class="callout-title">注意</div><p>重心坐标插值的是“屏幕空间”的值。对于 3D 透视投影，屏幕空间的线性插值并不等于 3D 空间的线性插值——这正是下一节“透视校正”要解决的问题。</p></div>' +
        '</div>'
      );

      // ---- Demo D: edge-function animation ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>边函数扫描：探针穿过三角形时发生了什么</h3><span class="demo-hint">Canvas2D · 可单步</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-edge-canvas"></canvas>' +
        '<div class="stage-caption"><span>三个边函数都 ≥ 0 时，像素中心在三角形内</span><span id="ch09-edge-caption">—</span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-edge-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-edge-readout"></div>' +
        '</div>'
      );

      // ---- Demo A: barycentric explorer ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>重心坐标探索器：拖动顶点和探针</h3><span class="demo-hint">Canvas2D · 拖动 A / B / C / P</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-bary-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>三个子三角形的面积比例 = 重心坐标 λ</span><span>拖动顶点或探针</span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-bary-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-bary-readout"></div>' +
        '</div>'
      );

      // ---- Section 2: perspective-correct interpolation ----
      html.push(
        '<div class="prose">' +
        '<h3>二、透视校正插值：为什么纹理不会“扭曲”</h3>' +
        '<p>先看一个反例。假设你有一个贴了棋盘格的地面，向远处延伸。近处的格子看起来大，远处的格子看起来小——这是透视。如果你在<strong>屏幕空间</strong>里对 UV 做线性插值（也就是直接用重心坐标混合三个顶点的 UV），会发生什么？</p>' +
        '<p>屏幕上的中点并不对应 3D 空间里的中点。因为透视除法 <code>clip.xyz / clip.w</code> 是非线性的：越远的顶点，<code>w</code> 越大（<code>w</code> 可以理解为“这个顶点离相机有多远”的缩放因子），它在屏幕上被“压缩”得越厉害。屏幕空间线性插值会忽略这种压缩，导致纹理在三角形内部被错误地拉伸、弯曲——这就是所谓的 <strong>affine texture warping</strong>（仿射纹理扭曲，affine = 屏幕空间线性插值），在早期 3D 游戏里很常见。</p>' +
        '<p>GPU 的解决办法很巧妙：它不在屏幕空间直接插值属性 <code>attr</code>，而是插值 <code>attr / w</code> 和 <code>1 / w</code>，最后再相除：</p>' +
        '<div class="formula">' +
        '屏幕空间线性（仿射）：attr_affine = Σ λi * attri<br>' +
        '透视校正：attr = <span class="hl">(Σ λi * attri / wi) / (Σ λi / wi)</span>' +
        '</div>' +
        '<p>其中 λi 是屏幕空间的重心坐标，wi 是顶点在裁剪空间的 <code>w</code>（透视投影下等于视空间深度的相反数）。这个公式的直觉是：<strong>1/w 在屏幕空间是线性的</strong>，所以 GPU 可以线性插值 1/w 和 attr/w，再做一次除法还原出正确的 attr。深度 <code>z/w</code> 本身在屏幕空间就是线性的，所以深度不需要透视校正。</p>' +
        '<div class="diagram">' + perspDiagramSvg() + '<div class="diagram-caption">透视校正：3D 中点 M 的投影不等于屏幕中点；仿射等分 vs 透视校正压缩</div></div>' +
        '<p>在 GLSL ES 里，varying 默认就是透视校正的（<code>smooth</code>），你什么都不用做。GLSL ES 3.00 可以用 <code>flat</code> 关闭插值，但没有 <code>noperspective</code>（那是桌面 GLSL 的限定符）；WGSL 用 <code>@interpolate(flat)</code> 关闭插值，用 <code>@interpolate(linear)</code> 得到屏幕空间线性插值。gfx 的 ES3 着色器里 <code>flat out int v_texIdx</code> 就是 gfx 的实现：纹理索引是整数，不能插值，必须取某个顶点的值。</p>' +
        '</div>'
      );

      // ---- Demo E: perspective-correct interpolation animation ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>透视校正：屏幕中点不等于 3D 中点</h3><span class="demo-hint">Canvas2D · 拖动 wB 和 λ</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-persp2d-canvas"></canvas>' +
        '<div class="stage-caption"><span>上：3D 线段与 w · 下：屏幕空间插值对比</span><span id="ch09-persp2d-caption">—</span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-persp2d-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-persp2d-readout"></div>' +
        '</div>'
      );

      // ---- Demo B: perspective vs affine ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>透视校正 vs 仿射：棋盘格会“游泳”吗？</h3><span class="demo-hint">WebGL · 切换插值方式</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-persp-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>旋转的四边形 · 棋盘格由 UV 生成</span><span id="ch09-persp-caption">透视校正</span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-persp-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-persp-readout"></div>' +
        '</div>'
      );

      // ---- Three-backend shader reference for perspective vs affine ----
      html.push(
        '<div class="prose">' +
        '<p>同一效果的三种后端写法（实时演示使用 GLSL ES 1.00）。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是顶点位置 <code>a_position</code>、UV <code>a_uv</code> 和 MVP 矩阵；顶点着色器把位置乘 MVP 写入 <code>gl_Position</code>，把 UV 传给 varying；片元着色器用 <code>mix(v_uv, affineUV(gl_FragCoord.xy), u_affine)</code> 在“透视校正的 varying”和“屏幕空间重心坐标算出的仿射 UV”之间切换，再用棋盘格公式上色；输出是棋盘格颜色。</p>' +
        '</div>' +
        T.shaderTabs({
          title: '透视校正 vs 仿射 · 三种后端写法',
          webgpu: PERSP_TABS_WGSL,
          webgl2: PERSP_TABS_GL2,
          webgl1: PERSP_TABS_GL1,
          note: '<strong>实时演示：</strong>使用 GLSL ES 1.00。GLSL ES 1.00 没有插值限定符（所有 varying 都是透视校正的）；GLSL ES 3.00 有 <code>flat</code>，但没有 <code>noperspective</code>（那是桌面 GLSL 的限定符）；WGSL 有 <code>@interpolate(flat)</code> 和 <code>@interpolate(linear)</code>（屏幕空间线性）。本演示的仿射模式不依赖限定符，而是用 <code>gl_FragCoord</code> + 屏幕空间重心坐标手动计算，所以 WebGL1 也能运行。如果确实需要关闭插值（例如整数纹理索引），WebGL1 的回退办法是把值作为 uniform 传入，或为每个图元单独 draw call；WebGL2 可以用 <code>flat</code>，WebGPU 可以用 <code>@interpolate(flat)</code>。<br><strong>WebGPU 差异：</strong><code>@builtin(position)</code> 的原点在左上角（WebGL 的 <code>gl_FragCoord</code> 在左下角），WGSL 版本用 <code>resolution.y - pos.y</code> 翻转 y；另外 WebGPU 的 NDC z 范围是 [0, 1]，WebGL 是 [-1, 1]，投影矩阵不能直接照搬（本演示只关心 xy 和 w）。',
        })
      );

      // ---- Section 3: depth buffer ----
      html.push(
        '<div class="prose">' +
        '<h3>三、深度缓冲：谁在前面</h3>' +
        '<p>当多个三角形覆盖同一个像素时，GPU 需要决定谁最终可见。最直接的办法是“画家算法”：先画远的，再画近的。但三角形互相穿插时，没有全局的远近顺序。于是 GPU 用<strong>深度缓冲</strong>（depth buffer，也叫 <strong>z-buffer</strong>）：为每个像素保存一个深度值，记录“目前离相机最近的片元有多远”。</p>' +
        '<p>每个片元在写入颜色之前，先做<strong>深度测试</strong>（depth test）：把它的深度和缓冲里已有的值比较（通常是 <code>LESS</code> 或 <code>LEQUAL</code>）。通过测试才写入颜色，并且（如果 <code>depthMask</code> 为 true，即允许写深度）更新深度值；没通过就直接丢弃。这样无论三角形以什么顺序绘制，最终留下的都是离相机最近的那个。</p>' +
        '<div class="formula">' +
        'ndc.z = (f + n) / (f - n) + (2fn / (f - n)) / z_view<br>' +
        'OpenGL / WebGL: ndc.z ∈ [-1, 1] → depth = ndc.z * 0.5 + 0.5<br>' +
        'WebGPU:        ndc.z ∈ [0, 1]  → depth = ndc.z' +
        '</div>' +
        '<p><strong>标准约定：</strong>OpenGL / WebGL 的 NDC z 范围是 [-1, 1]，视口变换把它映射到深度范围 [0, 1]；WebGPU 的裁剪空间 z 和深度范围都是 [0, 1]。<strong>gfx 的实现：</strong>GL 后端使用 OpenGL 约定（[-1, 1]），WebGPU 后端通过 <code>toWebGpuClipProjection()</code>（<code>packages/gfx/src/renderer/gpu/index.ts:416</code>）把宿主用 OpenGL 约定构造的投影矩阵重映射到 WebGPU 的 [0, 1] 裁剪空间。</p>' +
        '<p>注意深度和视空间深度 <code>z_view</code>（view space，观察空间：相机在原点、看向 -z 时的坐标）是<strong>倒数关系</strong>，不是线性的。这意味着深度缓冲的精度分布很不均匀：大部分精度集中在靠近近平面（near）的地方，远处的物体只分到很少的精度。如果 <code>near</code> 设得太小（比如 0.01）而 <code>far</code> 很大（比如 1000），远处的两个表面可能得到相同的量化深度，渲染时就会闪烁——这就是 <strong>z-fighting</strong>（深度冲突：两个表面深度太接近，GPU 分不清谁在前）。</p>' +
        '<div class="diagram">' + depthDiagramSvg() + '<div class="diagram-caption">左：颜色缓冲按深度保留最近者；右：深度精度曲线（near 越小，远处越挤）</div></div>' +
        '<ul>' +
        '<li><strong>near / far 的选择</strong>：在能覆盖场景的前提下，让 <code>near</code> 尽量大、<code>far</code> 尽量小，减小 <code>far / near</code> 的比值。</li>' +
        '<li><strong>深度测试与写入</strong>：WebGL 用 <code>gl.enable(gl.DEPTH_TEST)</code> 开启测试，<code>gl.depthFunc(gl.LESS)</code> 或 <code>gl.LEQUAL</code> 设置比较函数，<code>gl.depthMask(true/false)</code> 控制是否写深度。WebGPU 在 render pipeline 的 <code>depthStencil</code> 里配置（<code>depthCompare</code>、<code>depthWriteEnabled</code>）。半透明物体通常关闭深度写入，并按从远到近的顺序绘制。</li>' +
        '<li><strong>discard 与深度</strong>：片元着色器里的 <code>discard</code> 会丢弃片元，连深度也不会写入。gfx 的 <code>u_alphaCutoff</code> 就是利用这一点：像素画的透明区域直接丢弃，不写深度，这样后面的物体不会被“透明洞”挡住（gfx 的实现）。</li>' +
        '</ul>' +
        '<p><strong>gfx 的实现：</strong><code>WebGLRenderer.activateDepth()</code>（<code>packages/gfx/src/renderer/gl/index.ts:711-717</code>）打开 <code>DEPTH_TEST</code>、把比较函数设为 <code>LEQUAL</code>、重置 <code>depthMask(true)</code>；批处理路径在这里关闭 <code>CULL_FACE</code>（注释说明 <code>lookAt</code> 视图矩阵会翻转绕序，所以不默认剔除背面）。材质 pass 则按每个 draw 的 <code>depthTest</code> / <code>depthWrite</code> / <code>cull</code>（<code>\'back\'</code> 或 <code>\'none\'</code>）单独切换 GL 状态（<code>gl/index.ts:1418-1436</code>）。</p>' +
        '</div>'
      );

      // ---- Demo F: depth-buffer visualization ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>深度缓冲可视化：逐个绘制，看谁留下</h3><span class="demo-hint">Canvas2D · 可切换绘制顺序</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-zbuf-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：颜色缓冲 · 右：深度缓冲（越亮越远）</span><span id="ch09-zbuf-caption">—</span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-zbuf-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-zbuf-readout"></div>' +
        '</div>'
      );

      // ---- Demo G: winding / culling animation ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>绕序与剔除：顺时针还是逆时针</h3><span class="demo-hint">Canvas2D · 切换绕序和剔除模式</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-wind-canvas"></canvas>' +
        '<div class="stage-caption"><span>NDC 坐标（y 向上）· 默认逆时针为正面</span><span id="ch09-wind-caption">—</span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-wind-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-wind-readout"></div>' +
        '</div>'
      );

      // ---- Demo C: depth buffer ----
      html.push(
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>深度缓冲：开关深度测试，看谁赢</h3><span class="demo-hint">WebGL · depth: true</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch09-depth-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>绘制顺序固定：近(琥珀) → 远(青) → 中(粉)</span><span id="ch09-depth-caption">深度测试开启</span></div>' +
        '</div>' +
        '<div class="controls" id="ch09-depth-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch09-depth-readout"></div>' +
        '</div>'
      );

      // ---- Three-backend shader reference for the depth demo ----
      html.push(
        '<div class="prose">' +
        '<p>深度演示的三种后端写法（实时演示使用 GLSL ES 1.00）。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是顶点位置、颜色、UV；顶点着色器把位置直接写入 <code>gl_Position</code>，把颜色/UV 传给 varying，并把 <code>a_position.z</code> 映射成 0..1 的深度 <code>v_depth</code>；片元着色器用 <code>u_showDepth</code> 在“颜色”和“深度灰度”之间切换，并给四边形画一圈白色边框；输出是颜色或深度可视化。</p>' +
        '</div>' +
        T.shaderTabs({
          title: '深度缓冲演示 · 三种后端写法',
          webgpu: DEPTH_TABS_WGSL,
          webgl2: DEPTH_TABS_GL2,
          webgl1: DEPTH_TABS_GL1,
          note: '<strong>实时演示：</strong>使用 GLSL ES 1.00。GLSL ES 1.00 没有插值限定符，但本演示的 varying 都是浮点，不需要 <code>flat</code>；WebGL1 和 WebGL2 的深度测试状态相同（<code>gl.enable(gl.DEPTH_TEST)</code> + <code>gl.depthFunc(gl.LESS)</code>）。<br><strong>WebGPU 差异：</strong>WebGPU 的裁剪空间 z 和深度范围都是 [0, 1]，而 WebGL 的 NDC z 是 [-1, 1]、深度范围是 [0, 1]；WGSL 版本直接用 <code>position.z</code> 作为深度，宿主需要把三个四边形的 z 改成 0.2 / 0.8 / 0.5（或重新映射）。WebGPU 的深度测试在 render pipeline 的 <code>depthStencil</code> 里配置（<code>depthCompare: \'less\'</code>、<code>depthWriteEnabled: true</code>），不是 <code>gl.enable(gl.DEPTH_TEST)</code>。gfx 的 GL 后端使用 OpenGL 的 [-1, 1] 约定，WebGPU 后端用 <code>toWebGpuClipProjection()</code> 把投影矩阵重映射到 [0, 1] 约定。',
        })
      );

      // ---- Section 4: anti-aliasing ----
      html.push(
        '<div class="prose">' +
        '<h3>四、抗锯齿：为什么边缘是锯齿状的</h3>' +
        '<p>光栅化的覆盖判断是二值的：像素中心在三角形内就整个像素着色，不在就完全不着色。一条斜边经过像素网格时，就会产生阶梯状的锯齿（aliasing，走样）。<strong>抗锯齿</strong>（anti-aliasing，AA）就是让边缘看起来平滑。</p>' +
        '<p>解决思路是计算<strong>覆盖率</strong>（coverage）：一个像素被形状覆盖了多少比例，就用这个比例去混合颜色。</p>' +
        '<ul>' +
        '<li><strong>MSAA（Multisample Anti-Aliasing，多重采样抗锯齿）</strong>：每个像素取多个覆盖采样点（比如 4 个），光栅化时分别判断是否被三角形覆盖，最后在 resolve 时把颜色平均。它只平滑几何边缘，不会平滑着色器内部画出来的边缘（比如用 <code>step</code> 画的圆）。</li>' +
        '<li><strong>SDF + smoothstep</strong>：SDF（Signed Distance Field，有符号距离场）在着色器里计算点到形状边界的距离 <code>d</code>，用 <code>1.0 - smoothstep(-aa, aa, d)</code> 在边界附近约一个像素的宽度内平滑过渡。它不依赖 MSAA，能平滑任意形状，但需要你为每个形状写出距离函数。</li>' +
        '</ul>' +
        '<div class="diagram">' + aaDiagramSvg() + '<div class="diagram-caption">同一条斜边：二值覆盖（锯齿）、MSAA 4×、SDF + smoothstep</div></div>' +
        '<div class="formula">' +
        'coverage ≈ clamp(0.5 - d / pixelSize, 0, 1)&nbsp;&nbsp;&nbsp;&nbsp;// 用 SDF 近似覆盖率' +
        '</div>' +
        '<p>在 WebGL 里，创建上下文时设置 <code>antialias: true</code> 就会请求浏览器的 MSAA；WebGPU 在 render pipeline 的 <code>multisample.count</code> 里设置采样数（并使用多重采样的 render target）。本教程的 <code>T.gl.create</code> 默认开启 <code>antialias: true</code>（这是教程辅助函数的选择，不是 WebGL 标准要求）。而 SDF 抗锯齿完全在片元着色器里完成，两者可以同时使用。</p>' +
        '</div>'
      );

      // ---- Section 5: code excerpts ----
      html.push(
        '<div class="prose">' +
        '<h3>五、回到 gfx：顶点变换、插值与深度</h3>' +
        '<p><strong>标准流程：</strong>顶点着色器把世界坐标乘上视图和投影矩阵，写入裁剪空间位置（GLSL 的 <code>gl_Position</code>，WGSL 的 <code>@builtin(position)</code>），同时把颜色、UV、法线等属性写进 varying；光栅化阶段对这些 varying 做透视校正插值；片元着色器输出颜色；逐片元操作（深度测试、混合）决定是否写入帧缓冲。<strong>gfx 的实现：</strong>默认顶点着色器（<code>packages/gfx/src/renderer/gl/shader.ts</code> 的 <code>DEFAULT_VERTEX_SHADER</code>）就是这套流程的 GLSL ES 1.00 版本。</p>' +
        '<div class="diagram">' + vertexPipelineSvg() + '<div class="diagram-caption">DEFAULT_VERTEX_SHADER：世界坐标 → 观察空间 → 裁剪空间，同时写出 varyings</div></div>' +
        '<p><strong>看懂这段代码：</strong>输入是每个顶点的世界坐标 <code>a_position</code>、颜色、UV、法线，以及全局的 <code>u_view</code> / <code>u_projection</code> 矩阵；步骤：先乘视图矩阵得到观察空间坐标 <code>viewPos</code> → 再乘投影矩阵写入 <code>gl_Position</code>（裁剪空间）→ 把颜色、UV、法线原样传给 varying → 用 <code>-viewPos.z</code> 记录雾效深度；输出是裁剪空间位置和一组插值前的 varying。</p>' +
        '</div>' +
        T.code(
          "// ... attributes: a_position, a_color, a_texCoord, a_normal\n" +
          "// ... uniforms: u_view, u_projection\n" +
          "// ... varyings: v_color, v_texCoord, v_normal, v_worldPos, v_fogDepth\n" +
          "void main() {\n" +
          "  vec4 viewPos = u_view * vec4(a_position, 1.0);\n" +
          "  gl_Position = u_projection * viewPos;\n" +
          "  v_color = a_color;\n" +
          "  v_texCoord = a_texCoord;\n" +
          "  v_normal = a_normal;\n" +
          "  // a_position is in WORLD space (batch pre-transforms on CPU)\n" +
          "  v_worldPos = a_position;\n" +
          "  // FogExp2 uses view-space depth, exactly like three.js.\n" +
          "  v_fogDepth = -viewPos.z;\n" +
          "}\n",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '165-191', title: 'DEFAULT_VERTEX_SHADER · gl_Position 与 varyings' }
        ) +
        '<div class="prose"><p><strong>看懂这段代码：</strong>输入是插值后的 <code>v_color</code>、<code>v_texCoord</code> 和纹理；步骤：用 <code>texture2D</code> 采样纹理（没纹理时用白色）→ 乘上顶点颜色得到 <code>color</code> 和 <code>alpha</code> → 如果透明度低于 <code>u_alphaCutoff</code> 就 <code>discard</code> 丢弃片元；输出是颜色和透明度。下面的 <code>discard</code> 是像素画常用的 alpha 裁剪：透明度低于阈值的片元直接丢弃，不写颜色也不写深度（gfx 的实现）。</p></div>' +
        T.code(
          "void main() {\n" +
          "  vec4 base = u_useTexture ? texture2D(u_texture, v_texCoord) : vec4(1.0, 1.0, 1.0, 1.0);\n" +
          "  vec3 color = base.rgb * v_color.rgb;\n" +
          "  float alpha = base.a * v_color.a;\n" +
          "  if (u_alphaCutoff > 0.0 && alpha < u_alphaCutoff) discard;\n",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '255-259', title: 'DEFAULT_FRAGMENT_SHADER · varying 插值与 discard' }
        ) +
        '<div class="prose"><p><strong>gfx 的实现：</strong>深度状态由渲染器统一管理：<code>activateDepth()</code> 打开深度测试、设置比较函数并复位深度写入；材质 pass 再根据每个 draw 的 <code>depthTest</code> / <code>depthWrite</code> / <code>cull</code> 单独开关（见 <code>packages/gfx/src/renderer/gl/index.ts:711-717, 1418-1436</code>）。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是当前 draw 的 <code>depthTest</code> / <code>depthWrite</code> / <code>cull</code> 状态；步骤：<code>activateDepth()</code> 先统一打开 <code>DEPTH_TEST</code>、把比较函数设为 <code>LEQUAL</code>、打开深度写入 <code>depthMask(true)</code>、关闭背面剔除 → 然后每个 draw 只在状态变化时才调用 <code>gl.enable/disable</code> 和 <code>gl.depthMask</code>（避免重复设置 GL 状态）；输出是当前帧的深度测试/写入状态。</p>' +
        '<div class="diagram">' + depthTestFlowSvg() + '<div class="diagram-caption">深度测试：比较新片元深度与缓冲值，通过才写入颜色和深度</div></div>' +
        '</div>' +
        T.code(
          "  private activateDepth(): void {\n" +
          "    const gl = this.gl\n" +
          "    gl.enable(gl.DEPTH_TEST)\n" +
          "    gl.depthFunc(gl.LEQUAL)\n" +
          "    gl.depthMask(true)\n" +
          "    gl.disable(gl.CULL_FACE)\n" +
          "  }\n" +
          "  // ...\n" +
          "      const needsCull = record.cull === 'back'\n" +
          "      if (needsCull !== cullEnabled) {\n" +
          "        if (needsCull) gl.enable(gl.CULL_FACE)\n" +
          "        else gl.disable(gl.CULL_FACE)\n" +
          "        cullEnabled = needsCull\n" +
          "      }\n" +
          "      // ...\n" +
          "      if (record.depthTest !== depthTestState) {\n" +
          "        if (record.depthTest) gl.enable(gl.DEPTH_TEST)\n" +
          "        else gl.disable(gl.DEPTH_TEST)\n" +
          "        depthTestState = record.depthTest\n" +
          "      }\n" +
          "      if (record.depthWrite !== depthMaskState) {\n" +
          "        gl.depthMask(record.depthWrite)\n" +
          "        depthMaskState = record.depthWrite\n" +
          "      }\n",
          { file: 'packages/gfx/src/renderer/gl/index.ts', lines: '711-717, 1418-1436', title: 'WebGLRenderer · 深度测试状态' }
        ) +
        '<div class="prose"><p><strong>后处理与深度：</strong>gfx 的可选后处理管线（<code>packages/gfx/src/renderer/gl/post.ts</code>）把场景渲染到一个带深度纹理的离屏 HDR target；<code>PostContext.sceneDepth</code> 就是这张深度纹理，后处理 pass 可以采样它做深度雾、景深等效果。执行全屏后处理 pass 前，<code>endFrame()</code> 会关闭 <code>DEPTH_TEST</code>、<code>depthMask(false)</code> 和 <code>CULL_FACE</code>（<code>gl/index.ts:1656-1661</code>），因为全屏 pass 不需要深度测试。</p></div>'
      );

      // ---- Glossary ----
      html.push(
        '<div class="prose">' +
        '<h3>术语表：本章出现的名词</h3>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">Rasterization</div><h4>光栅化</h4><p>把三角形变成一个个片元（候选像素）的过程。</p></div>' +
        '<div class="card"><div class="card-tag">Edge Function</div><h4>边函数</h4><p>判断点 P 在三角形某条边的哪一侧；三个边函数都 ≥ 0 就在三角形内。</p></div>' +
        '<div class="card"><div class="card-tag">Fragment</div><h4>片元</h4><p>光栅化生成的“候选像素”，交给片元着色器决定最终颜色。</p></div>' +
        '<div class="card"><div class="card-tag">Top-left Rule</div><h4>左上规则</h4><p>共享边上的像素只归属上方或左方的三角形，避免重复着色。</p></div>' +
        '<div class="card"><div class="card-tag">Barycentric</div><h4>重心坐标</h4><p>三个权重 λA、λB、λC，表示点 P 离三个顶点各有多近，和为 1。</p></div>' +
        '<div class="card"><div class="card-tag">Varying</div><h4>传递变量</h4><p>顶点着色器写给片元着色器的值，光栅化时在三角形内部插值。</p></div>' +
        '<div class="card"><div class="card-tag">Perspective-correct</div><h4>透视校正</h4><p>用 <code>attr/w</code> 和 <code>1/w</code> 插值再相除，修正 3D 透视带来的非线性。</p></div>' +
        '<div class="card"><div class="card-tag">Affine</div><h4>仿射（屏幕空间线性）</h4><p>直接在屏幕空间线性插值，不做透视校正，纹理容易“游泳”。</p></div>' +
        '<div class="card"><div class="card-tag">Depth Buffer</div><h4>深度缓冲 / z-buffer</h4><p>每个像素保存一个“目前最近深度”的数组。</p></div>' +
        '<div class="card"><div class="card-tag">Depth Test</div><h4>深度测试</h4><p>比较新片元深度和缓冲值，通过才写入颜色和深度。</p></div>' +
        '<div class="card"><div class="card-tag">Z-fighting</div><h4>深度冲突</h4><p>两个表面深度太接近，量化后相同，渲染时闪烁。</p></div>' +
        '<div class="card"><div class="card-tag">MSAA</div><h4>多重采样抗锯齿</h4><p>每个像素取多个覆盖采样点，最后平均颜色，平滑几何边缘。</p></div>' +
        '<div class="card"><div class="card-tag">SDF</div><h4>有符号距离场</h4><p>返回点到形状边界的距离，内部为负、外部为正，可用来做抗锯齿。</p></div>' +
        '<div class="card"><div class="card-tag">Winding</div><h4>绕序</h4><p>三角形三个顶点是顺时针还是逆时针排列，用来判断正面/背面。</p></div>' +
        '<div class="card"><div class="card-tag">Culling</div><h4>剔除</h4><p>直接跳过背面（或正面）不画，节省 GPU 工作。</p></div>' +
        '<div class="card"><div class="card-tag">NDC</div><h4>归一化设备坐标</h4><p>裁剪后 x、y 在 [-1, 1] 的坐标；WebGL 的 z 是 [-1, 1]，WebGPU 是 [0, 1]。</p></div>' +
        '</div>' +
        '</div>'
      );

      // ---- Summary ----
      html.push(
        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>光栅化用边函数判断像素中心是否在三角形内（共享边由 top-left 规则归属）；重心坐标 λ 是三个子三角形的面积比例，满足 λA + λB + λC = 1。</li>' +
        '<li>任何顶点属性都可以用重心坐标插值：<code>attr(P) = λA*attrA + λB*attrB + λC*attrC</code>。</li>' +
        '<li>透视投影下屏幕空间线性插值是错的；GPU 插值 <code>attr/w</code> 和 <code>1/w</code> 再相除，得到透视校正的结果。GLSL ES 3.00 用 <code>flat</code> 关闭插值，WGSL 用 <code>@interpolate(flat)</code> / <code>@interpolate(linear)</code>。</li>' +
        '<li>深度缓冲保存每个像素最近的深度；深度与视空间 z 成倒数关系，near/far 比值决定精度，比值过大导致 z-fighting。OpenGL / WebGL 的 NDC z 是 [-1, 1]，WebGPU 是 [0, 1]。</li>' +
        '<li>抗锯齿的本质是覆盖率：MSAA 用多个采样点，SDF 用 smoothstep 在着色器里平滑边缘。gfx 的 GL 后端使用 OpenGL 约定，WebGPU 后端按 WebGPU 约定适配；可选后处理管线把场景渲染到带 <code>sceneDepth</code> 的 HDR target，全屏 pass 前关闭深度测试。</li>' +
        '</ul></div>'
      );

      return html.join('');
    },

    init: function (root) {
      // =======================================================================
      // Demo A: barycentric explorer (Canvas2D)
      // =======================================================================
      var baryCanvas = root.querySelector('#ch09-bary-canvas');
      var baryControlsEl = root.querySelector('#ch09-bary-controls');
      var baryReadoutEl = root.querySelector('#ch09-bary-readout');

      var COL_A = { r: 0.298, g: 0.788, b: 0.941 };
      var COL_B = { r: 0.486, g: 0.361, b: 1.0 };
      var COL_C = { r: 1.0, g: 0.718, b: 0.012 };

      var state = { A: null, B: null, C: null, P: null };
      var showSub = true;
      var drag = null;

      function resetPositions() {
        var w = c2d.width || 600;
        var h = c2d.height || 400;
        state.A = [w * 0.22, h * 0.78];
        state.B = [w * 0.78, h * 0.78];
        state.C = [w * 0.5, h * 0.18];
        state.P = [w * 0.5, h * 0.55];
      }

      function alphaFor(l) {
        return (0.08 + 0.32 * Math.min(1, Math.abs(l))).toFixed(3);
      }

      function drawBary(ctx, w, h) {
        if (!state.A) resetPositions();
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var A = state.A, B = state.B, C = state.C, P = state.P;
        var area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
        var degenerate = Math.abs(area) < 1e-6;
        var l = bary(A, B, C, P);
        var lA = l[0], lB = l[1], lC = l[2];
        var inside = !degenerate && lA >= 0 && lB >= 0 && lC >= 0;

        if (showSub) {
          fillTri(ctx, P, B, C, 'rgba(76,201,240,' + alphaFor(lA) + ')');
          fillTri(ctx, P, C, A, 'rgba(124,92,255,' + alphaFor(lB) + ')');
          fillTri(ctx, P, A, B, 'rgba(255,183,3,' + alphaFor(lC) + ')');
        }

        ctx.beginPath();
        ctx.moveTo(A[0], A[1]);
        ctx.lineTo(B[0], B[1]);
        ctx.lineTo(C[0], C[1]);
        ctx.closePath();
        ctx.strokeStyle = inside ? 'rgba(147,164,195,0.9)' : 'rgba(255,107,107,0.9)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(232,238,251,0.25)';
        ctx.lineWidth = 1;
        [A, B, C].forEach(function (V) {
          ctx.beginPath();
          ctx.moveTo(P[0], P[1]);
          ctx.lineTo(V[0], V[1]);
          ctx.stroke();
        });
        ctx.restore();

        drawHandle(ctx, A, '#4cc9f0', 'A');
        drawHandle(ctx, B, '#7c5cff', 'B');
        drawHandle(ctx, C, '#ffb703', 'C');

        var r = T.clamp(lA * COL_A.r + lB * COL_B.r + lC * COL_C.r, 0, 1);
        var g = T.clamp(lA * COL_A.g + lB * COL_B.g + lC * COL_C.g, 0, 1);
        var b = T.clamp(lA * COL_A.b + lB * COL_B.b + lC * COL_C.b, 0, 1);
        var hex = T.color.toHex({ r: r, g: g, b: b });

        ctx.beginPath();
        ctx.arc(P[0], P[1], 10, 0, Math.PI * 2);
        ctx.fillStyle = hex;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('P', P[0], P[1] - 20);

        var scalar = lA * 0.0 + lB * 0.5 + lC * 1.0;
        baryReadoutEl.innerHTML =
          '<span class="kv"><span class="k">λA</span><span class="v" style="color:#4cc9f0">' + T.fmt(lA, 3) + '</span></span>' +
          '<span class="kv"><span class="k">λB</span><span class="v" style="color:#7c5cff">' + T.fmt(lB, 3) + '</span></span>' +
          '<span class="kv"><span class="k">λC</span><span class="v" style="color:#ffb703">' + T.fmt(lC, 3) + '</span></span>' +
          '<span class="kv"><span class="k">位置</span><span class="v ' + (degenerate ? 'warn' : inside ? 'good' : 'bad') + '">' + (degenerate ? '退化三角形' : inside ? '三角形内' : '三角形外') + '</span></span>' +
          '<span class="kv"><span class="k">插值颜色</span><span class="v" style="color:' + hex + '"><span class="swatch" style="background:' + hex + ';margin-right:4px;"></span>' + hex + '</span></span>' +
          '<span class="kv"><span class="k">插值标量</span><span class="v">' + T.fmt(scalar, 3) + '</span></span>';
      }

      var c2d = T.canvas2d(baryCanvas, drawBary, { animate: false });

      function pointerPos(e) {
        var rect = baryCanvas.getBoundingClientRect();
        return [e.clientX - rect.left, e.clientY - rect.top];
      }

      baryCanvas.addEventListener('pointerdown', function (e) {
        if (!state.A) return;
        var p = pointerPos(e);
        var best = null;
        var bestD = 24;
        ['A', 'B', 'C', 'P'].forEach(function (k) {
          var q = state[k];
          var d = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (d < bestD) { bestD = d; best = k; }
        });
        if (best) {
          drag = best;
          try { baryCanvas.setPointerCapture(e.pointerId); } catch (err) {}
          e.preventDefault();
        }
      });

      baryCanvas.addEventListener('pointermove', function (e) {
        if (!drag) return;
        var p = pointerPos(e);
        state[drag] = [
          T.clamp(p[0], 8, c2d.width - 8),
          T.clamp(p[1], 8, c2d.height - 8),
        ];
        c2d.redraw();
      });

      function endDrag(e) {
        if (!drag) return;
        drag = null;
        try { baryCanvas.releasePointerCapture(e.pointerId); } catch (err) {}
      }
      baryCanvas.addEventListener('pointerup', endDrag);
      baryCanvas.addEventListener('pointercancel', endDrag);

      T.controls(baryControlsEl, [
        {
          type: 'toggle', name: 'sub', label: '显示子三角形', value: true,
          onInput: function (v) { showSub = v; c2d.redraw(); },
        },
        {
          type: 'button', name: 'reset', label: '重置位置',
          onClick: function () { resetPositions(); c2d.redraw(); },
        },
      ]);

      // =======================================================================
      // Demo B: perspective-correct vs affine (WebGL)
      // =======================================================================
      var perspCanvas = root.querySelector('#ch09-persp-canvas');
      var perspControlsEl = root.querySelector('#ch09-persp-controls');
      var perspReadoutEl = root.querySelector('#ch09-persp-readout');
      var perspCaptionEl = root.querySelector('#ch09-persp-caption');

      var perspective = true;
      var angle = 55;
      var checks = 8;
      var perspBuf = null;

      function updatePerspReadout() {
        var proj = M4.perspective(T.deg(50), 1, 0.1, 100);
        var view = M4.lookAt([0, 0, 3], [0, 0, 0], [0, 1, 0]);
        var model = M4.rotateY(T.deg(angle));
        var mvp = M4.multiply(proj, M4.multiply(view, model));
        var ws = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(function (p) {
          return M4.transformPoint(mvp, p[0], p[1], 0)[3];
        });
        var wMin = Math.min.apply(null, ws);
        var wMax = Math.max.apply(null, ws);
        perspCaptionEl.textContent = perspective ? '透视校正' : '仿射（屏幕空间线性）';
        perspReadoutEl.innerHTML =
          '<span class="kv"><span class="k">模式</span><span class="v ' + (perspective ? 'good' : 'warn') + '">' + (perspective ? '透视校正 (varying)' : '仿射 (屏幕空间线性)') + '</span></span>' +
          '<span class="kv"><span class="k">旋转</span><span class="v">' + T.fmt(angle, 0) + '°</span></span>' +
          '<span class="kv"><span class="k">棋盘格</span><span class="v">' + T.fmt(checks, 0) + ' × ' + T.fmt(checks, 0) + '</span></span>' +
          '<span class="kv"><span class="k">w 范围</span><span class="v">' + T.fmt(wMin, 2) + ' .. ' + T.fmt(wMax, 2) + '</span></span>';
      }

      var perspDemo = T.gl.create(perspCanvas, {
        vertex: PERSP_VS,
        fragment: PERSP_FS,
        clear: [0.02, 0.03, 0.06, 1],
        onFrame: function (gl, d) {
          if (!d.program) return;
          var aspect = d.width / Math.max(1, d.height);
          var proj = M4.perspective(T.deg(50), aspect, 0.1, 100);
          var view = M4.lookAt([0, 0, 3], [0, 0, 0], [0, 1, 0]);
          var model = M4.rotateY(T.deg(angle));
          var mvp = M4.multiply(proj, M4.multiply(view, model));

          d.use();
          d.uniform('u_mvp', mvp);
          d.uniform('u_affine', perspective ? 0 : 1);
          d.uniform('u_checks', checks);

          if (!perspBuf) perspBuf = T.glBuffer(gl, PERSP_VERTS, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, perspBuf);
          var posLoc = d.attrib('a_position');
          var uvLoc = d.attrib('a_uv');
          if (posLoc >= 0) {
            gl.enableVertexAttribArray(posLoc);
            gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 5 * 4, 0);
          }
          if (uvLoc >= 0) {
            gl.enableVertexAttribArray(uvLoc);
            gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 5 * 4, 3 * 4);
          }

          var bw = gl.drawingBufferWidth;
          var bh = gl.drawingBufferHeight;
          for (var t = 0; t < 2; t++) {
            var tri = PERSP_TRIS[t];
            for (var k = 0; k < 3; k++) {
              var v = PERSP_CORNERS[tri[k]];
              var clip = M4.transformPoint(mvp, v[0], v[1], v[2]);
              var ndcX = clip[0] / clip[3];
              var ndcY = clip[1] / clip[3];
              var sx = (ndcX * 0.5 + 0.5) * bw;
              var sy = (ndcY * 0.5 + 0.5) * bh;
              d.uniform('u_s' + k, [sx, sy]);
              d.uniform('u_uv' + k, [v[3], v[4]]);
            }
            gl.drawArrays(gl.TRIANGLES, t * 3, 3);
          }
        },
      });

      if (perspDemo) {
        T.controls(perspControlsEl, [
          {
            type: 'toggle', name: 'persp', label: '透视校正 (varying)', value: true,
            onInput: function (v) { perspective = v; updatePerspReadout(); },
          },
          {
            type: 'slider', name: 'angle', label: '旋转角度', min: 0, max: 75, step: 1, value: 55,
            format: function (v) { return v + '°'; },
            onInput: function (v) { angle = v; updatePerspReadout(); },
          },
          {
            type: 'slider', name: 'checks', label: '棋盘格数', min: 2, max: 16, step: 1, value: 8,
            onInput: function (v) { checks = v; updatePerspReadout(); },
          },
        ]);
        updatePerspReadout();
      } else {
        perspReadoutEl.innerHTML = '<span class="kv"><span class="k">状态</span><span class="v bad">WebGL 不可用</span></span>';
      }

      // =======================================================================
      // Demo C: depth buffer (WebGL)
      // =======================================================================
      var depthCanvas = root.querySelector('#ch09-depth-canvas');
      var depthControlsEl = root.querySelector('#ch09-depth-controls');
      var depthReadoutEl = root.querySelector('#ch09-depth-readout');
      var depthCaptionEl = root.querySelector('#ch09-depth-caption');

      var depthOn = true;
      var showDepth = false;
      var depthBuf = null;

      function updateDepthReadout() {
        depthCaptionEl.textContent = depthOn ? '深度测试开启' : '深度测试关闭';
        depthReadoutEl.innerHTML =
          '<span class="kv"><span class="k">深度测试</span><span class="v ' + (depthOn ? 'good' : 'warn') + '">' + (depthOn ? '开启 (LESS)' : '关闭') + '</span></span>' +
          '<span class="kv"><span class="k">绘制顺序</span><span class="v">近(0.20) → 远(0.80) → 中(0.50)</span></span>' +
          '<span class="kv"><span class="k">显示模式</span><span class="v">' + (showDepth ? '深度灰度' : '颜色') + '</span></span>';
      }

      var depthDemo = T.gl.create(depthCanvas, {
        vertex: DEPTH_VS,
        fragment: DEPTH_FS,
        depth: true,
        clear: [0.02, 0.03, 0.06, 1],
        onFrame: function (gl, d) {
          if (!d.program) return;
          d.use();
          if (!depthBuf) depthBuf = T.glBuffer(gl, DEPTH_VERTS, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf);
          var posLoc = d.attrib('a_position');
          var colLoc = d.attrib('a_color');
          var uvLoc = d.attrib('a_uv');
          var stride = 8 * 4;
          if (posLoc >= 0) {
            gl.enableVertexAttribArray(posLoc);
            gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, stride, 0);
          }
          if (colLoc >= 0) {
            gl.enableVertexAttribArray(colLoc);
            gl.vertexAttribPointer(colLoc, 3, gl.FLOAT, false, stride, 3 * 4);
          }
          if (uvLoc >= 0) {
            gl.enableVertexAttribArray(uvLoc);
            gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, stride, 6 * 4);
          }
          d.uniform('u_showDepth', showDepth ? 1 : 0);
          if (depthOn) {
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LESS);
            gl.depthMask(true);
          } else {
            gl.disable(gl.DEPTH_TEST);
          }
          gl.drawArrays(gl.TRIANGLES, 0, 18);
        },
      });

      if (depthDemo) {
        T.controls(depthControlsEl, [
          {
            type: 'toggle', name: 'depth', label: '深度测试 (DEPTH_TEST)', value: true,
            onInput: function (v) { depthOn = v; updateDepthReadout(); },
          },
          {
            type: 'toggle', name: 'showDepth', label: '显示深度 (灰度)', value: false,
            onInput: function (v) { showDepth = v; updateDepthReadout(); },
          },
        ]);
        updateDepthReadout();
      } else {
        depthReadoutEl.innerHTML = '<span class="kv"><span class="k">状态</span><span class="v bad">WebGL 不可用</span></span>';
      }

      // =======================================================================
      // Demo D: edge-function animation (Canvas2D)
      // =======================================================================
      var edgeCanvas = root.querySelector('#ch09-edge-canvas');
      var edgeControlsEl = root.querySelector('#ch09-edge-controls');
      var edgeReadoutEl = root.querySelector('#ch09-edge-readout');
      var edgeCaptionEl = root.querySelector('#ch09-edge-caption');

      var edgePlaying = true;
      var edgeSpeed = 1;
      var edgeT = 0.2;
      var edgeShowGrid = true;
      var edgeLastReadout = '';

      function edgeFn(A, B, P) {
        return (B[0] - A[0]) * (P[1] - A[1]) - (B[1] - A[1]) * (P[0] - A[0]);
      }

      T.canvas2d(edgeCanvas, function (ctx, w, h, time, dt) {
        if (edgePlaying) edgeT = (edgeT + dt * 0.22 * edgeSpeed) % 1;
        var A = [w * 0.18, h * 0.82];
        var B = [w * 0.82, h * 0.82];
        var C = [w * 0.5, h * 0.14];
        var area = edgeFn(A, B, C);
        var sign = area < 0 ? -1 : 1;
        var P = [w * (0.06 + 0.88 * edgeT), h * 0.56];
        var eAB = edgeFn(A, B, P);
        var eBC = edgeFn(B, C, P);
        var eCA = edgeFn(C, A, P);
        var inside = sign * eAB >= 0 && sign * eBC >= 0 && sign * eCA >= 0;
        var l = bary(A, B, C, P);

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        if (edgeShowGrid) {
          var step = 20;
          for (var gy = step / 2; gy < h; gy += step) {
            for (var gx = step / 2; gx < w; gx += step) {
              var q = [gx, gy];
              var qAB = edgeFn(A, B, q);
              var qBC = edgeFn(B, C, q);
              var qCA = edgeFn(C, A, q);
              var qIn = sign * qAB >= 0 && sign * qBC >= 0 && sign * qCA >= 0;
              ctx.beginPath();
              ctx.arc(gx, gy, qIn ? 2.2 : 1.4, 0, Math.PI * 2);
              ctx.fillStyle = qIn ? 'rgba(61,220,151,0.75)' : 'rgba(58,74,106,0.7)';
              ctx.fill();
            }
          }
        }

        ctx.beginPath();
        ctx.moveTo(A[0], A[1]); ctx.lineTo(B[0], B[1]); ctx.lineTo(C[0], C[1]); ctx.closePath();
        ctx.fillStyle = inside ? 'rgba(76,201,240,0.10)' : 'rgba(255,107,107,0.06)';
        ctx.fill();
        ctx.strokeStyle = inside ? '#4cc9f0' : '#ff6b6b';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.fillStyle = '#93a4c3';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('E_AB = ' + T.fmt(eAB, 0), (A[0] + B[0]) / 2, A[1] + 16);
        ctx.fillText('E_BC = ' + T.fmt(eBC, 0), (B[0] + C[0]) / 2 + 34, (B[1] + C[1]) / 2);
        ctx.fillText('E_CA = ' + T.fmt(eCA, 0), (C[0] + A[0]) / 2 - 34, (C[1] + A[1]) / 2);

        ctx.beginPath();
        ctx.arc(P[0], P[1], 8, 0, Math.PI * 2);
        ctx.fillStyle = inside ? '#3ddc97' : '#ff6b6b';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('P', P[0], P[1] - 12);

        var key = edgeT.toFixed(3) + ':' + edgeShowGrid;
        if (key !== edgeLastReadout) {
          edgeLastReadout = key;
          edgeCaptionEl.textContent = inside ? '在三角形内 → 生成片元' : '在三角形外 → 跳过';
          edgeReadoutEl.innerHTML =
            '<span class="kv"><span class="k">E_AB</span><span class="v ' + (sign * eAB >= 0 ? 'good' : 'bad') + '">' + T.fmt(eAB, 1) + '</span></span>' +
            '<span class="kv"><span class="k">E_BC</span><span class="v ' + (sign * eBC >= 0 ? 'good' : 'bad') + '">' + T.fmt(eBC, 1) + '</span></span>' +
            '<span class="kv"><span class="k">E_CA</span><span class="v ' + (sign * eCA >= 0 ? 'good' : 'bad') + '">' + T.fmt(eCA, 1) + '</span></span>' +
            '<span class="kv"><span class="k">位置</span><span class="v ' + (inside ? 'good' : 'bad') + '">' + (inside ? '三角形内' : '三角形外') + '</span></span>' +
            '<span class="kv"><span class="k">λ</span><span class="v">(' + T.fmt(l[0], 2) + ', ' + T.fmt(l[1], 2) + ', ' + T.fmt(l[2], 2) + ')</span></span>';
        }
      }, { animate: true });

      var edgeCtl = T.controls(edgeControlsEl, [
        {
          type: 'toggle', name: 'play', label: '自动扫描', value: true,
          onInput: function (v) { edgePlaying = v; },
        },
        {
          type: 'slider', name: 'speed', label: '速度', min: 0.2, max: 3, step: 0.1, value: 1,
          format: function (v) { return T.fmt(v, 1) + '×'; },
          onInput: function (v) { edgeSpeed = v; },
        },
        {
          type: 'slider', name: 't', label: '扫描位置', min: 0, max: 1, step: 0.01, value: 0.2,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { edgeT = v; edgePlaying = false; edgeCtl.set('play', false); },
        },
        {
          type: 'toggle', name: 'grid', label: '显示像素中心', value: true,
          onInput: function (v) { edgeShowGrid = v; },
        },
      ]);

      // =======================================================================
      // Demo E: perspective-correct interpolation animation (Canvas2D)
      // =======================================================================
      var p2Canvas = root.querySelector('#ch09-persp2d-canvas');
      var p2ControlsEl = root.querySelector('#ch09-persp2d-controls');
      var p2ReadoutEl = root.querySelector('#ch09-persp2d-readout');
      var p2CaptionEl = root.querySelector('#ch09-persp2d-caption');

      var p2Auto = true;
      var p2Speed = 1;
      var p2Lambda = 0.5;
      var p2WB = 3;
      var p2LastReadout = '';

      T.canvas2d(p2Canvas, function (ctx, w, h, time, dt) {
        if (p2Auto) p2Lambda = (p2Lambda + dt * 0.25 * p2Speed) % 1;
        var wA = 1;
        var wB = p2WB;
        var lam = T.clamp(p2Lambda, 0, 1);
        var t3d = (lam / wB) / ((1 - lam) / wA + lam / wB);
        var wAt = (1 - t3d) * wA + t3d * wB;
        var affine = lam;
        var persp = ((1 - lam) * 0 / wA + lam * 1 / wB) / ((1 - lam) / wA + lam / wB);

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var pad = 24;
        var x0 = pad + 20;
        var x1 = w - pad - 20;
        var yTop = 70;
        var yBot = h - 110;

        ctx.fillStyle = '#93a4c3';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('3D 空间：A (w=' + wA + ') → B (w=' + wB + ')', pad, 24);
        ctx.strokeStyle = '#2a3f6b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x0, yTop); ctx.lineTo(x1, yTop);
        ctx.stroke();
        var tx = x0 + t3d * (x1 - x0);
        ctx.beginPath();
        ctx.arc(x0, yTop, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffb703'; ctx.fill();
        ctx.beginPath();
        ctx.arc(x1, yTop, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#3ddc97'; ctx.fill();
        ctx.beginPath();
        ctx.arc(tx, yTop, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#7c5cff'; ctx.fill();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = '#ffb703';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('A', x0, yTop + 10);
        ctx.fillStyle = '#3ddc97';
        ctx.fillText('B', x1, yTop + 10);
        ctx.fillStyle = '#7c5cff';
        ctx.fillText('t = ' + T.fmt(t3d, 2) + ' · w = ' + T.fmt(wAt, 2), tx, yTop + 10);

        ctx.fillStyle = '#93a4c3';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('屏幕空间：按 λ 线性插值', pad, yBot - 34);
        ctx.strokeStyle = '#2a3f6b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x0, yBot); ctx.lineTo(x1, yBot);
        ctx.stroke();
        var sx = x0 + lam * (x1 - x0);
        ctx.beginPath();
        ctx.arc(x0, yBot, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffb703'; ctx.fill();
        ctx.beginPath();
        ctx.arc(x1, yBot, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#3ddc97'; ctx.fill();
        ctx.beginPath();
        ctx.arc(sx, yBot, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('λ = ' + T.fmt(lam, 2), sx, yBot + 10);

        var barX = pad + 20;
        var barW = w - pad * 2 - 40;
        var barH = 18;
        var by1 = yBot + 42;
        var by2 = by1 + 34;
        ctx.fillStyle = '#93a4c3';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('仿射（屏幕线性）', barX, by1 - 4);
        ctx.fillStyle = 'rgb(' + Math.round(affine * 255) + ',' + Math.round(affine * 255) + ',' + Math.round(affine * 255) + ')';
        ctx.fillRect(barX, by1, barW, barH);
        ctx.strokeStyle = '#2a3f6b'; ctx.lineWidth = 1; ctx.strokeRect(barX, by1, barW, barH);
        ctx.fillStyle = '#93a4c3';
        ctx.fillText('透视校正（attr/w ÷ 1/w）', barX, by2 - 4);
        ctx.fillStyle = 'rgb(' + Math.round(persp * 255) + ',' + Math.round(persp * 255) + ',' + Math.round(persp * 255) + ')';
        ctx.fillRect(barX, by2, barW, barH);
        ctx.strokeRect(barX, by2, barW, barH);

        var key = lam.toFixed(3) + ':' + p2WB;
        if (key !== p2LastReadout) {
          p2LastReadout = key;
          p2CaptionEl.textContent = 'wB = ' + p2WB;
          p2ReadoutEl.innerHTML =
            '<span class="kv"><span class="k">屏幕 λ</span><span class="v">' + T.fmt(lam, 3) + '</span></span>' +
            '<span class="kv"><span class="k">3D 参数 t</span><span class="v">' + T.fmt(t3d, 3) + '</span></span>' +
            '<span class="kv"><span class="k">wA / wB</span><span class="v">' + wA + ' / ' + wB + '</span></span>' +
            '<span class="kv"><span class="k">仿射值</span><span class="v warn">' + T.fmt(affine, 3) + '</span></span>' +
            '<span class="kv"><span class="k">透视校正值</span><span class="v good">' + T.fmt(persp, 3) + '</span></span>' +
            '<span class="kv"><span class="k">差值</span><span class="v">' + T.fmt(Math.abs(affine - persp), 3) + '</span></span>';
        }
      }, { animate: true });

      var p2Ctl = T.controls(p2ControlsEl, [
        {
          type: 'toggle', name: 'auto', label: '自动移动 λ', value: true,
          onInput: function (v) { p2Auto = v; },
        },
        {
          type: 'slider', name: 'lambda', label: '屏幕 λ', min: 0, max: 1, step: 0.01, value: 0.5,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { p2Lambda = v; p2Auto = false; p2Ctl.set('auto', false); },
        },
        {
          type: 'slider', name: 'wb', label: 'B 的 w', min: 1, max: 5, step: 0.1, value: 3,
          format: function (v) { return T.fmt(v, 1); },
          onInput: function (v) { p2WB = v; },
        },
        {
          type: 'slider', name: 'speed', label: '速度', min: 0.2, max: 3, step: 0.1, value: 1,
          format: function (v) { return T.fmt(v, 1) + '×'; },
          onInput: function (v) { p2Speed = v; },
        },
      ]);

      // =======================================================================
      // Demo F: depth-buffer visualization (Canvas2D)
      // =======================================================================
      var zbCanvas = root.querySelector('#ch09-zbuf-canvas');
      var zbControlsEl = root.querySelector('#ch09-zbuf-controls');
      var zbReadoutEl = root.querySelector('#ch09-zbuf-readout');
      var zbCaptionEl = root.querySelector('#ch09-zbuf-caption');

      var zbQuads = [
        { name: '近 (0.2)', depth: 0.2, color: [255, 183, 3], c0: 0, c1: 4, r0: 0, r1: 2 },
        { name: '中 (0.5)', depth: 0.5, color: [244, 114, 182], c0: 2, c1: 6, r0: 1, r1: 3 },
        { name: '远 (0.8)', depth: 0.8, color: [76, 201, 240], c0: 4, c1: 7, r0: 0, r1: 4 },
      ];
      var zbOrders = {
        near: [0, 1, 2],
        far: [2, 1, 0],
        mid: [0, 2, 1],
      };
      var zbOrderKey = 'near';
      var zbDepthTest = true;
      var zbAuto = true;
      var zbStep = 0;
      var zbTimer = 0;
      var zbLastReadout = '';

      function zbReset() {
        zbStep = 0;
        zbTimer = 0;
        zbLastReadout = '';
      }

      T.canvas2d(zbCanvas, function (ctx, w, h, time, dt) {
        var order = zbOrders[zbOrderKey];
        if (zbAuto) {
          zbTimer += dt;
          if (zbTimer > 1.1) {
            zbTimer = 0;
            zbStep = (zbStep + 1) % (order.length + 1);
            zbLastReadout = '';
          }
        }
        var cols = 8, rows = 5;
        var colorBuf = [];
        var depthBuf = [];
        for (var i = 0; i < cols * rows; i++) {
          colorBuf.push([10, 16, 32]);
          depthBuf.push(1);
        }
        var drawn = Math.min(zbStep, order.length);
        for (var s = 0; s < drawn; s++) {
          var q = zbQuads[order[s]];
          for (var r = q.r0; r <= q.r1; r++) {
            for (var c = q.c0; c <= q.c1; c++) {
              var idx = r * cols + c;
              if (!zbDepthTest || q.depth < depthBuf[idx]) {
                colorBuf[idx] = q.color;
                depthBuf[idx] = q.depth;
              }
            }
          }
        }

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var pad = 16;
        var gap = 18;
        var gridW = Math.max(60, (w - pad * 2 - gap) / 2);
        var cell = Math.min(gridW / cols, (h - 70) / rows);
        var gx1 = pad;
        var gx2 = pad + gridW + gap;
        var gy = 34;

        ctx.fillStyle = '#93a4c3';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('颜色缓冲', gx1, gy - 6);
        ctx.fillText('深度缓冲', gx2, gy - 6);

        for (var rr = 0; rr < rows; rr++) {
          for (var cc = 0; cc < cols; cc++) {
            var id = rr * cols + cc;
            var col = colorBuf[id];
            ctx.fillStyle = 'rgb(' + col[0] + ',' + col[1] + ',' + col[2] + ')';
            ctx.fillRect(gx1 + cc * cell, gy + rr * cell, cell + 0.5, cell + 0.5);
            ctx.strokeStyle = '#1b2a4a';
            ctx.lineWidth = 0.6;
            ctx.strokeRect(gx1 + cc * cell, gy + rr * cell, cell, cell);

            var dv = depthBuf[id];
            var g = Math.round(dv * 255);
            ctx.fillStyle = 'rgb(' + g + ',' + g + ',' + g + ')';
            ctx.fillRect(gx2 + cc * cell, gy + rr * cell, cell + 0.5, cell + 0.5);
            ctx.strokeStyle = '#1b2a4a';
            ctx.strokeRect(gx2 + cc * cell, gy + rr * cell, cell, cell);
            if (dv < 1) {
              ctx.fillStyle = dv > 0.5 ? '#0a1020' : '#e8eefb';
              ctx.font = '8px ui-monospace, Menlo, monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(dv.toFixed(1), gx2 + cc * cell + cell / 2, gy + rr * cell + cell / 2);
            }
          }
        }

        if (zbStep < order.length) {
          var cur = zbQuads[order[zbStep]];
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2;
          ctx.strokeRect(gx1 + cur.c0 * cell, gy + cur.r0 * cell, (cur.c1 - cur.c0 + 1) * cell, (cur.r1 - cur.r0 + 1) * cell);
        }

        var sampleIdx = 2 * cols + 3;
        var sampleCol = colorBuf[sampleIdx];
        var sampleHex = T.color.toHex({ r: sampleCol[0] / 255, g: sampleCol[1] / 255, b: sampleCol[2] / 255 });
        var key = zbOrderKey + ':' + zbDepthTest + ':' + zbStep;
        if (key !== zbLastReadout) {
          zbLastReadout = key;
          var curName = zbStep < order.length ? zbQuads[order[zbStep]].name : '完成';
          zbCaptionEl.textContent = '第 ' + Math.min(zbStep, order.length) + ' / ' + order.length + ' 步';
          zbReadoutEl.innerHTML =
            '<span class="kv"><span class="k">绘制顺序</span><span class="v">' + order.map(function (i) { return zbQuads[i].name; }).join(' → ') + '</span></span>' +
            '<span class="kv"><span class="k">当前</span><span class="v">' + curName + '</span></span>' +
            '<span class="kv"><span class="k">深度测试</span><span class="v ' + (zbDepthTest ? 'good' : 'warn') + '">' + (zbDepthTest ? '开启' : '关闭') + '</span></span>' +
            '<span class="kv"><span class="k">采样像素</span><span class="v" style="color:' + sampleHex + '"><span class="swatch" style="background:' + sampleHex + ';margin-right:4px;"></span>' + sampleHex + ' · depth ' + T.fmt(depthBuf[sampleIdx], 2) + '</span></span>';
        }
      }, { animate: true });

      var zbCtl = T.controls(zbControlsEl, [
        {
          type: 'select', name: 'order', label: '绘制顺序', value: 'near',
          options: [
            { value: 'near', label: '近 → 中 → 远' },
            { value: 'far', label: '远 → 中 → 近' },
            { value: 'mid', label: '近 → 远 → 中' },
          ],
          onInput: function (v) { zbOrderKey = v; zbReset(); },
        },
        {
          type: 'toggle', name: 'depth', label: '深度测试', value: true,
          onInput: function (v) { zbDepthTest = v; zbReset(); },
        },
        {
          type: 'toggle', name: 'auto', label: '自动播放', value: true,
          onInput: function (v) { zbAuto = v; },
        },
        {
          type: 'button', name: 'next', label: '下一步',
          onClick: function () {
            zbAuto = false;
            zbCtl.set('auto', false);
            var order = zbOrders[zbOrderKey];
            zbStep = (zbStep + 1) % (order.length + 1);
            zbLastReadout = '';
          },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () { zbReset(); },
        },
      ]);

      // =======================================================================
      // Demo G: winding / culling animation (Canvas2D)
      // =======================================================================
      var windCanvas = root.querySelector('#ch09-wind-canvas');
      var windControlsEl = root.querySelector('#ch09-wind-controls');
      var windReadoutEl = root.querySelector('#ch09-wind-readout');
      var windCaptionEl = root.querySelector('#ch09-wind-caption');

      var windCCW = true;
      var windCull = 'none';
      var windAuto = true;
      var windAngle = 0;
      var windLastReadout = '';

      T.canvas2d(windCanvas, function (ctx, w, h, time, dt) {
        if (windAuto) windAngle = (windAngle + dt * 0.6) % (Math.PI * 2);
        var cx = w / 2, cy = h / 2;
        var scale = Math.min(w, h) * 0.32;
        var base = [
          [-0.8, -0.6],
          [0.8, -0.6],
          [0.0, 0.8],
        ];
        if (!windCCW) base = [base[0], base[2], base[1]];
        var cosA = Math.cos(windAngle), sinA = Math.sin(windAngle);
        var pts = base.map(function (p) {
          var x = p[0] * cosA - p[1] * sinA;
          var y = p[0] * sinA + p[1] * cosA;
          return [cx + x * scale, cy - y * scale];
        });
        var area = (pts[1][0] - pts[0][0]) * (pts[2][1] - pts[0][1]) - (pts[1][1] - pts[0][1]) * (pts[2][0] - pts[0][0]);
        var ndcArea = -area;
        var isCCW = ndcArea > 0;
        var isFront = isCCW;
        var culled = (windCull === 'back' && !isFront) || (windCull === 'front' && isFront);

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = '#1b2a4a';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - scale * 1.4, cy); ctx.lineTo(cx + scale * 1.4, cy);
        ctx.moveTo(cx, cy - scale * 1.4); ctx.lineTo(cx, cy + scale * 1.4);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        ctx.lineTo(pts[1][0], pts[1][1]);
        ctx.lineTo(pts[2][0], pts[2][1]);
        ctx.closePath();
        if (culled) {
          ctx.fillStyle = 'rgba(255,107,107,0.08)';
          ctx.fill();
          ctx.setLineDash([6, 5]);
          ctx.strokeStyle = '#ff6b6b';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.fillStyle = isFront ? 'rgba(61,220,151,0.22)' : 'rgba(255,183,3,0.22)';
          ctx.fill();
          ctx.strokeStyle = isFront ? '#3ddc97' : '#ffb703';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        for (var i = 0; i < 3; i++) {
          var a = pts[i], b = pts[(i + 1) % 3];
          var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
          var dx = b[0] - a[0], dy = b[1] - a[1];
          var len = Math.hypot(dx, dy) || 1;
          T.arrow(ctx, mx - dx / len * 12, my - dy / len * 12, mx + dx / len * 12, my + dy / len * 12, culled ? '#ff6b6b' : '#e8eefb', 1.5);
        }

        var labels = windCCW ? ['A', 'B', 'C'] : ['A', 'C', 'B'];
        ctx.font = 'bold 12px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (var k = 0; k < 3; k++) {
          ctx.beginPath();
          ctx.arc(pts[k][0], pts[k][1], 6, 0, Math.PI * 2);
          ctx.fillStyle = '#4cc9f0';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.fillStyle = '#e8eefb';
          ctx.fillText(labels[k], pts[k][0], pts[k][1] - 16);
        }

        ctx.fillStyle = culled ? '#ff6b6b' : isFront ? '#3ddc97' : '#ffb703';
        ctx.font = 'bold 12px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(culled ? '被剔除（不绘制）' : (isFront ? '正面（front face）' : '背面（back face）'), cx, 14);

        var key = windCCW + ':' + windCull + ':' + Math.round(windAngle * 20);
        if (key !== windLastReadout) {
          windLastReadout = key;
          windCaptionEl.textContent = (isCCW ? '逆时针 (CCW)' : '顺时针 (CW)') + ' · ' + (isFront ? '正面' : '背面');
          windReadoutEl.innerHTML =
            '<span class="kv"><span class="k">绕序</span><span class="v">' + (isCCW ? '逆时针 (CCW)' : '顺时针 (CW)') + '</span></span>' +
            '<span class="kv"><span class="k">有向面积</span><span class="v">' + T.fmt(ndcArea, 0) + '</span></span>' +
            '<span class="kv"><span class="k">面朝向</span><span class="v ' + (isFront ? 'good' : 'warn') + '">' + (isFront ? '正面' : '背面') + '</span></span>' +
            '<span class="kv"><span class="k">剔除模式</span><span class="v">' + windCull + '</span></span>' +
            '<span class="kv"><span class="k">结果</span><span class="v ' + (culled ? 'bad' : 'good') + '">' + (culled ? '被剔除' : '绘制') + '</span></span>';
        }
      }, { animate: true });

      var windCtl = T.controls(windControlsEl, [
        {
          type: 'select', name: 'winding', label: '顶点绕序', value: 'ccw',
          options: [
            { value: 'ccw', label: 'A → B → C（逆时针）' },
            { value: 'cw', label: 'A → C → B（顺时针）' },
          ],
          onInput: function (v) { windCCW = v === 'ccw'; windLastReadout = ''; },
        },
        {
          type: 'select', name: 'cull', label: '剔除模式', value: 'none',
          options: [
            { value: 'none', label: '不剔除 (none)' },
            { value: 'back', label: '剔除背面 (back)' },
            { value: 'front', label: '剔除正面 (front)' },
          ],
          onInput: function (v) { windCull = v; windLastReadout = ''; },
        },
        {
          type: 'toggle', name: 'auto', label: '自动旋转', value: true,
          onInput: function (v) { windAuto = v; },
        },
        {
          type: 'slider', name: 'angle', label: '旋转角度', min: 0, max: 360, step: 1, value: 0,
          format: function (v) { return v + '°'; },
          onInput: function (v) { windAngle = T.deg(v); windAuto = false; windCtl.set('auto', false); },
        },
      ]);
    },
  });
})();
