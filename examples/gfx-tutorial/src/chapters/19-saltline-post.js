/**
 * Chapter 19 — Saltline post-processing pipeline: HDR targets, bloom, SSAO,
 * volumetric light, motion blur, auto exposure, ACES/AgX tonemapping, FXAA
 * and PCSS shadows.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  function codeBlock(lines, opts) {
    return T.code(lines.join('\n'), opts);
  }

  function explainBox(input, steps, output) {
    return '<div class="callout tip"><div class="callout-title">看懂这段代码</div>' +
      '<p><strong>输入：</strong>' + input + '</p>' +
      '<p><strong>步骤：</strong>' + steps + '</p>' +
      '<p><strong>输出：</strong>' + output + '</p></div>';
  }

  function demoBlock(id, tag, title, hint, caption, height) {
    var base = id.replace(/-demo$/, '');
    return '<div class="demo" id="' + id + '">' +
      '<div class="demo-head"><span class="demo-tag">' + tag + '</span><h3>' + title + '</h3><span class="demo-hint">' + hint + '</span></div>' +
      '<div class="demo-body">' +
      '<div class="stage">' +
      '<canvas id="' + base + '-canvas" style="width:100%;height:' + height + 'px;display:block"></canvas>' +
      '<div class="stage-caption"><span>' + caption + '</span><span>Canvas2D</span></div>' +
      '</div>' +
      '<div class="controls" id="' + base + '-controls"></div>' +
      '</div>' +
      '<div class="readout" id="' + base + '-readout"></div>' +
      '</div>';
  }

  function svgBox(x, y, w, h, fill, stroke, rx) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + (rx === undefined ? 9 : rx) + '" fill="' + fill + '" stroke="' + stroke + '"/>';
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

  // ---------------------------------------------------------------------------
  // SVG teaching diagrams
  // ---------------------------------------------------------------------------

  function pipelineSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 330" width="100%" style="max-width:860px" role="img" aria-label="Saltline 后处理管线">');
    out.push('<defs>' + svgMarker('ch19-pipe-arrow', '#4cc9f0') + svgMarker('ch19-pipe-arrow2', '#7c5cff') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" text-anchor="middle">');

    var row1 = [
      { t: 'Scene HDR', s: 'rgba16f · 全分辨率', c: '#4cc9f0' },
      { t: 'depthHalf', s: 'r16f · 1/2', c: '#4cc9f0' },
      { t: 'AO', s: 'rgba8 · 1/2', c: '#ffb703' },
      { t: 'Blur AO H/V', s: '7-tap · 深度感知', c: '#ffb703' },
      { t: 'Vol', s: 'rgba16f · 1/2', c: '#ffb703' },
      { t: 'Blur Vol H/V', s: '7-tap · 深度感知', c: '#ffb703' },
    ];
    var row2 = [
      { t: 'Composite', s: '场景 + AO + Vol', c: '#3ddc97' },
      { t: 'Motion', s: 'rgba16f · 全分辨率', c: '#7c5cff' },
      { t: 'Bloom', s: '6 级 down/up + streak', c: '#7c5cff' },
      { t: 'Adapt', s: '1×1 · 自动曝光', c: '#7c5cff' },
      { t: 'Grade', s: 'ACES/AgX → ldr rgba8', c: '#3ddc97' },
      { t: 'Final', s: 'FXAA + 锐化 + 颗粒 → 屏幕', c: '#3ddc97' },
    ];

    function drawRow(boxes, y) {
      for (var i = 0; i < boxes.length; i++) {
        var x = 29 + i * 136;
        var b = boxes[i];
        out.push(svgBox(x, y, 122, 58, 'rgba(16,26,48,0.85)', b.c, 9));
        out.push(svgText(x + 61, y + 24, b.t, '#e8eefb', 12, 'middle', 700));
        out.push(svgText(x + 61, y + 42, b.s, '#93a4c3', 9.5, 'middle'));
        if (i < boxes.length - 1) {
          out.push(svgArrow(x + 124, y + 29, x + 134, y + 29, '#4cc9f0', 'ch19-pipe-arrow'));
        }
      }
    }

    drawRow(row1, 44);
    drawRow(row2, 196);

    // Connector from the end of row 1 to the start of row 2.
    out.push('<polyline points="770,102 770,150 90,150 90,192" fill="none" stroke="#7c5cff" stroke-width="1.6" stroke-dasharray="5 4" marker-end="url(#ch19-pipe-arrow2)"/>');
    out.push(svgText(430, 142, '半分辨率 AO / Vol 与场景颜色在 Composite 合并', '#c9b8ff', 10.5, 'middle'));

    out.push(svgText(430, 286, '?post=0 跳过整条链（保留阴影与平面反射）；?ao=0 / ?vol=0 / ?bloom=0 / ?mb=1 单独开关对应 Pass', '#93a4c3', 10.5, 'middle'));
    out.push(svgText(430, 308, '所有 Pass 都是全屏三角形：渲染器提供 vUv，片元着色器写 fragColor', '#6b7c9c', 10, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function bloomPyramidSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 300" width="100%" style="max-width:860px" role="img" aria-label="Bloom 降采样与升采样金字塔">');
    out.push('<defs>' + svgMarker('ch19-bloom-arrow', '#4cc9f0') + svgMarker('ch19-bloom-arrow2', '#7c5cff') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace" text-anchor="middle">');

    out.push(svgBox(20, 40, 110, 50, 'rgba(76,201,240,0.10)', '#4cc9f0'));
    out.push(svgText(75, 62, 'Scene', '#e8eefb', 12, 'middle', 700));
    out.push(svgText(75, 78, '全分辨率', '#93a4c3', 9.5, 'middle'));

    var labels = ['1/2', '1/4', '1/8', '1/16', '1/32', '1/64'];
    for (var i = 0; i < 6; i++) {
      var x = 160 + i * 112;
      out.push(svgBox(x, 40, 100, 50, 'rgba(124,92,255,0.12)', '#7c5cff'));
      out.push(svgText(x + 50, 62, 'down[' + i + ']', '#e8eefb', 11.5, 'middle', 700));
      out.push(svgText(x + 50, 78, labels[i], '#93a4c3', 9.5, 'middle'));
      if (i === 0) {
        out.push(svgArrow(132, 65, 158, 65, '#4cc9f0', 'ch19-bloom-arrow'));
      } else {
        out.push(svgArrow(x - 10, 65, x - 2, 65, '#4cc9f0', 'ch19-bloom-arrow'));
      }
    }

    // Up chain: up[0] .. up[4] sit under down[0] .. down[4], but the
    // upsample flows from the smallest level (up[4]) down to up[0].
    for (var j = 0; j < 5; j++) {
      var ux = 160 + j * 112;
      out.push(svgBox(ux, 170, 100, 50, 'rgba(61,220,151,0.10)', '#3ddc97'));
      out.push(svgText(ux + 50, 192, 'up[' + j + ']', '#e8eefb', 11.5, 'middle', 700));
      out.push(svgText(ux + 50, 208, 'tent 3×3', '#93a4c3', 9.5, 'middle'));
      // tHigh input from the matching down level.
      out.push('<line x1="' + (ux + 50) + '" y1="92" x2="' + (ux + 50) + '" y2="166" stroke="#3ddc97" stroke-width="1.2" stroke-dasharray="4 4" marker-end="url(#ch19-bloom-arrow)"/>');
      if (j < 4) {
        out.push(svgArrow(ux + 110, 195, ux + 102, 195, '#7c5cff', 'ch19-bloom-arrow2'));
      }
    }
    // down[5] -> up[4]
    out.push('<polyline points="770,92 770,130 658,130 658,166" fill="none" stroke="#7c5cff" stroke-width="1.6" marker-end="url(#ch19-bloom-arrow2)"/>');
    out.push(svgText(714, 124, 'tent upsample', '#c9b8ff', 9.5, 'middle'));

    // Streak branch from down[2]: route through the gap between up[3] and up[4].
    out.push('<polyline points="434,92 434,150 602,150 602,226" fill="none" stroke="#ffb703" stroke-width="1.6" marker-end="url(#ch19-bloom-arrow)"/>');
    out.push(svgBox(562, 228, 110, 44, 'rgba(255,183,3,0.10)', '#ffb703'));
    out.push(svgText(617, 248, 'streak-a', '#e8eefb', 11, 'middle', 700));
    out.push(svgText(617, 263, '阈值 2.2 · 15-tap', '#93a4c3', 9, 'middle'));
    out.push(svgArrow(674, 250, 696, 250, '#ffb703', 'ch19-bloom-arrow'));
    out.push(svgBox(698, 228, 110, 44, 'rgba(255,183,3,0.10)', '#ffb703'));
    out.push(svgText(753, 248, 'streak-b', '#e8eefb', 11, 'middle', 700));
    out.push(svgText(753, 263, '水平拉长', '#93a4c3', 9, 'middle'));

    out.push(svgText(430, 290, 'down 用 13-tap 降采样（首级带 Karis 平均）；up 用 3×3 tent 升采样并与同级 down 混合（uMix = 0.62）', '#93a4c3', 10, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function ssaoSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 280" width="100%" style="max-width:860px" role="img" aria-label="SSAO 半球采样与深度重建">');
    out.push('<defs>' + svgMarker('ch19-ao-arrow', '#4cc9f0') + svgMarker('ch19-ao-arrow2', '#ffb703') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');

    // Left: hemisphere around P.
    out.push(svgText(220, 24, '① 视空间半球采样', '#e8eefb', 12, 'middle', 700));
    out.push('<line x1="40" y1="210" x2="400" y2="210" stroke="#4cc9f0" stroke-width="2"/>');
    out.push('<path d="M 120 210 A 100 70 0 0 1 320 210" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0" stroke-width="1.4" stroke-dasharray="5 4"/>');
    out.push('<circle cx="220" cy="210" r="5" fill="#ffb703"/>');
    out.push(svgText(220, 232, 'P', '#ffb703', 12, 'middle', 700));
    out.push(svgArrow(220, 210, 220, 112, '#3ddc97', 'ch19-ao-arrow'));
    out.push(svgText(232, 126, 'N（由深度差分重建）', '#3ddc97', 10));
    out.push(svgArrow(220, 210, 300, 150, '#ffb703', 'ch19-ao-arrow2'));
    out.push(svgText(306, 146, 'R', '#ffb703', 11));
    var dots = [[170, 170], [200, 150], [250, 160], [280, 185], [150, 195], [240, 190], [190, 185], [265, 175]];
    for (var i = 0; i < dots.length; i++) {
      out.push('<circle cx="' + dots[i][0] + '" cy="' + dots[i][1] + '" r="3.2" fill="#7c5cff"/>');
    }
    out.push(svgText(220, 262, '样本点落在 P 的半球内；被遮挡的样本贡献遮蔽', '#93a4c3', 10, 'middle'));

    // Right: depth buffer and spiral taps.
    out.push(svgText(640, 24, '② 屏幕空间深度 → 视空间位置', '#e8eefb', 12, 'middle', 700));
    out.push(svgBox(470, 44, 340, 170, 'rgba(10,16,32,0.7)', '#2a3f6b'));
    // Depth profile: far background then a near object.
    out.push('<polyline points="486,150 560,150 560,96 650,96 650,150 700,150 700,120 790,120" fill="none" stroke="#4cc9f0" stroke-width="1.6"/>');
    out.push(svgText(500, 66, 'tDepthHalf（1/2 分辨率）', '#93a4c3', 9.5));
    // Spiral taps around a pixel.
    var cx = 610, cy = 120;
    out.push('<circle cx="' + cx + '" cy="' + cy + '" r="4" fill="#ffb703"/>');
    for (var k = 0; k < 12; k++) {
      var a = (k + 0.5) / 12 * Math.PI * 2 * 3;
      var r = Math.sqrt((k + 0.5) / 12) * 34;
      out.push('<circle cx="' + (cx + Math.cos(a) * r).toFixed(1) + '" cy="' + (cy + Math.sin(a) * r).toFixed(1) + '" r="2.2" fill="#7c5cff"/>');
    }
    out.push(svgText(640, 238, 'z = near·far / (far − d·(far − near))', '#cfe0fb', 10.5, 'middle'));
    out.push(svgText(640, 258, 'P = ((uv·2−1)·tanHalf·z, −z)', '#cfe0fb', 10.5, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function volumetricSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 280" width="100%" style="max-width:860px" role="img" aria-label="体积光 raymarching 示意">');
    out.push('<defs>' + svgMarker('ch19-vol-arrow', '#ffb703') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');

    // Sun.
    out.push('<circle cx="730" cy="44" r="18" fill="rgba(255,183,3,0.25)" stroke="#ffb703" stroke-width="1.5"/>');
    out.push(svgText(730, 80, 'Sun（阴影贴图可见性 V）', '#ffb703', 10, 'middle'));
    // Occluder wall with a slit.
    out.push(svgBox(430, 70, 16, 70, 'rgba(147,164,195,0.25)', '#93a4c3', 2));
    out.push(svgBox(430, 160, 16, 90, 'rgba(147,164,195,0.25)', '#93a4c3', 2));
    out.push(svgText(438, 152, 'slit', '#93a4c3', 9, 'middle'));
    // Light shaft through the slit.
    out.push('<polygon points="446,140 446,160 250,250 120,250" fill="rgba(255,183,3,0.10)"/>');
    // Camera and ray.
    out.push('<circle cx="50" cy="190" r="6" fill="#4cc9f0"/>');
    out.push(svgText(50, 214, 'Camera', '#4cc9f0', 10, 'middle'));
    out.push('<line x1="50" y1="190" x2="760" y2="120" stroke="#4cc9f0" stroke-width="1.6"/>');
    // Samples with increasing spacing.
    var ts = [0.08, 0.18, 0.30, 0.44, 0.60, 0.78, 0.96];
    for (var i = 0; i < ts.length; i++) {
      var f = ts[i];
      var t = f * (0.35 + 0.65 * f);
      var x = 50 + (760 - 50) * t;
      var y = 190 + (120 - 190) * t;
      out.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3.4" fill="#ffb703"/>');
    }
    out.push(svgText(400, 108, 't₁ = maxD · f · (0.35 + 0.65 f)  → 近处更密', '#ffb703', 10, 'middle'));

    // Transmittance curve.
    out.push('<line x1="50" y1="262" x2="760" y2="262" stroke="#2a3f6b" stroke-width="1"/>');
    var pts = [];
    for (var s = 0; s <= 40; s++) {
      var u = s / 40;
      var tx = 50 + u * 710;
      var ty = 262 - Math.exp(-2.6 * u) * 46;
      pts.push((s === 0 ? 'M' : 'L') + tx.toFixed(1) + ' ' + ty.toFixed(1));
    }
    out.push('<path d="' + pts.join(' ') + '" fill="none" stroke="#3ddc97" stroke-width="1.6"/>');
    out.push(svgText(180, 246, 'T(t) = exp(−∫ σ ds)', '#3ddc97', 10));
    out.push(svgText(560, 246, 'L = ∫ T(t)·σ_s·p(θ)·L_sun·V(t) dt', '#cfe0fb', 10.5, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  function pcssSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 860 280" width="100%" style="max-width:860px" role="img" aria-label="PCSS 软阴影原理">');
    out.push('<defs>' + svgMarker('ch19-pcss-arrow', '#ffb703') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');

    // Area light, occluder, receiver.
    var L1 = [380, 40], L2 = [440, 40];
    var O1 = [360, 110], O2 = [460, 110];
    var RY = 230;
    function extend(L, O) {
      var t = (RY - L[1]) / (O[1] - L[1]);
      return [L[0] + (O[0] - L[0]) * t, RY];
    }
    var pOutL = extend(L2, O1);   // penumbra outer left
    var pUmL = extend(L1, O1);    // umbra left
    var pUmR = extend(L2, O2);    // umbra right
    var pOutR = extend(L1, O2);   // penumbra outer right

    // Umbra / penumbra bands on the receiver.
    out.push('<rect x="' + pOutL[0].toFixed(1) + '" y="222" width="' + (pUmL[0] - pOutL[0]).toFixed(1) + '" height="16" fill="rgba(255,183,3,0.18)"/>');
    out.push('<rect x="' + pUmL[0].toFixed(1) + '" y="222" width="' + (pUmR[0] - pUmL[0]).toFixed(1) + '" height="16" fill="rgba(6,10,20,0.85)"/>');
    out.push('<rect x="' + pUmR[0].toFixed(1) + '" y="222" width="' + (pOutR[0] - pUmR[0]).toFixed(1) + '" height="16" fill="rgba(255,183,3,0.18)"/>');

    // Receiver plane.
    out.push('<line x1="40" y1="' + RY + '" x2="820" y2="' + RY + '" stroke="#4cc9f0" stroke-width="2"/>');
    out.push(svgText(60, 250, '接收面', '#4cc9f0', 10));

    // Four boundary rays: same-side edges define the umbra, cross rays the penumbra.
    out.push('<line x1="' + L1[0] + '" y1="' + L1[1] + '" x2="' + pUmL[0].toFixed(1) + '" y2="' + RY + '" stroke="#ffb703" stroke-width="1.3" stroke-opacity="0.75"/>');
    out.push('<line x1="' + L2[0] + '" y1="' + L2[1] + '" x2="' + pUmR[0].toFixed(1) + '" y2="' + RY + '" stroke="#ffb703" stroke-width="1.3" stroke-opacity="0.75"/>');
    out.push('<line x1="' + L2[0] + '" y1="' + L2[1] + '" x2="' + pOutL[0].toFixed(1) + '" y2="' + RY + '" stroke="#ffb703" stroke-width="1.2" stroke-opacity="0.5" stroke-dasharray="4 3"/>');
    out.push('<line x1="' + L1[0] + '" y1="' + L1[1] + '" x2="' + pOutR[0].toFixed(1) + '" y2="' + RY + '" stroke="#ffb703" stroke-width="1.2" stroke-opacity="0.5" stroke-dasharray="4 3"/>');

    // Area light.
    out.push('<line x1="' + L1[0] + '" y1="' + L1[1] + '" x2="' + L2[0] + '" y2="' + L2[1] + '" stroke="#ffb703" stroke-width="5" stroke-linecap="round"/>');
    out.push(svgText(410, 28, '面光源（太阳角直径）', '#ffb703', 10, 'middle'));

    // Occluder on top of the rays.
    out.push(svgBox(360, 110, 100, 20, 'rgba(147,164,195,0.25)', '#93a4c3', 3));
    out.push(svgText(410, 100, '遮挡物', '#93a4c3', 10, 'middle'));

    // Distance d_r - d_b.
    out.push('<line x1="410" y1="132" x2="410" y2="228" stroke="#3ddc97" stroke-width="1.2" stroke-dasharray="4 3"/>');
    out.push(svgText(418, 180, 'd_r − d_b', '#3ddc97', 10));

    // Band labels.
    out.push(svgText(410, 264, '本影 umbra', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(((pOutL[0] + pUmL[0]) / 2), 264, '半影 penumbra', '#ffb703', 9.5, 'middle'));
    out.push(svgText(((pUmR[0] + pOutR[0]) / 2), 264, '半影 penumbra', '#ffb703', 9.5, 'middle'));

    // Formulas.
    out.push(svgText(710, 120, 'w = clamp((d_r − d_b)·k, w_min, w_max)', '#cfe0fb', 10, 'middle'));
    out.push(svgText(710, 142, 'blocker search → penumbra → Vogel disk PCF', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(710, 164, 'bias 太小 → acne；太大 → peter-panning', '#93a4c3', 9.5, 'middle'));
    out.push('</g></svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------------------
  // Shared fullscreen-quad vertex shaders for the three-backend tabs
  // ---------------------------------------------------------------------------

  var QUAD_VS_GL2 = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 a_position;',
    'out vec2 vUv;',
    'void main() {',
    '  vUv = a_position * 0.5 + 0.5;',
    '  gl_Position = vec4(a_position, 0.0, 1.0);',
    '}',
  ].join('\n');

  var QUAD_VS_GL1 = [
    'attribute vec2 a_position;',
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = a_position * 0.5 + 0.5;',
    '  gl_Position = vec4(a_position, 0.0, 1.0);',
    '}',
  ].join('\n');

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

  // ---------------------------------------------------------------------------
  // Shader tabs — Bloom 13-tap downsample (Karis average on the first level)
  // ---------------------------------------------------------------------------

  var BLOOM_TABS = {
    title: 'Bloom 降采样：13-tap + 首级 Karis 平均',
    file: 'src/post/shaders.ts · DOWN_FRAGMENT',
    webgl2: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (DOWN_FRAGMENT, GLSL ES 3.00)',
      '#version 300 es',
      'precision highp float;',
      'in vec2 vUv; out vec4 fragColor;',
      'uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;',
      'float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }',
      'vec3 s(vec2 o) { return min(max(texture(tSrc, vUv + o * uTexel).rgb, vec3(0.0)), vec3(400.0)); }',
      'float kw(vec3 c) { return 1.0 / (1.0 + luma(c) * 0.08); }',
      'void main() {',
      '  // 13-tap: 4 corners (2,2), 4 edges (2,0), 4 inner (1,1), center',
      '  vec3 a = s(vec2(-2.0, 2.0)), b = s(vec2(0.0, 2.0)), c = s(vec2(2.0, 2.0));',
      '  vec3 d = s(vec2(-2.0, 0.0)), e = s(vec2(0.0, 0.0)), f = s(vec2(2.0, 0.0));',
      '  vec3 g = s(vec2(-2.0, -2.0)), h = s(vec2(0.0, -2.0)), i = s(vec2(2.0, -2.0));',
      '  vec3 j = s(vec2(-1.0, 1.0)), k = s(vec2(1.0, 1.0)), l = s(vec2(-1.0, -1.0)), m = s(vec2(1.0, -1.0));',
      '  vec3 col;',
      '  if (uFirst > 0.5) {',
      '    // Karis average on the first downsample: tames fireflies',
      '    vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;',
      '    float w0 = kw(g0) * 0.125, w1 = kw(g1) * 0.125, w2 = kw(g2) * 0.125, w3 = kw(g3) * 0.125, w4 = kw(g4) * 0.5;',
      '    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);',
      '  } else {',
      '    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;',
      '  }',
      '  fragColor = vec4(col, 1.0);',
      '}',
    ].join('\n'),
    webgpu: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (WGSL equivalent)',
      '// ... struct BloomU { texel, first } + bindings tSrc, sSrc, u',
      'fn luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }',
      'fn s(o: vec2<f32>, uv: vec2<f32>) -> vec3<f32> {',
      '  return clamp(textureSampleLevel(tSrc, sSrc, uv + o * u.texel, 0.0).rgb, vec3<f32>(0.0), vec3<f32>(400.0));',
      '}',
      'fn kw(c: vec3<f32>) -> f32 { return 1.0 / (1.0 + luma(c) * 0.08); }',
      '@fragment',
      'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
      '  let a = s(vec2<f32>(-2.0, 2.0), in.uv); let b = s(vec2<f32>(0.0, 2.0), in.uv); let c = s(vec2<f32>(2.0, 2.0), in.uv);',
      '  let d = s(vec2<f32>(-2.0, 0.0), in.uv); let e = s(vec2<f32>(0.0, 0.0), in.uv); let f = s(vec2<f32>(2.0, 0.0), in.uv);',
      '  let g = s(vec2<f32>(-2.0, -2.0), in.uv); let h = s(vec2<f32>(0.0, -2.0), in.uv); let i = s(vec2<f32>(2.0, -2.0), in.uv);',
      '  let j = s(vec2<f32>(-1.0, 1.0), in.uv); let k = s(vec2<f32>(1.0, 1.0), in.uv); let l = s(vec2<f32>(-1.0, -1.0), in.uv); let m = s(vec2<f32>(1.0, -1.0), in.uv);',
      '  var col: vec3<f32>;',
      '  if (u.first > 0.5) {',
      '    let g0 = (a + b + d + e) * 0.25; let g1 = (b + c + e + f) * 0.25; let g2 = (d + e + g + h) * 0.25; let g3 = (e + f + h + i) * 0.25; let g4 = (j + k + l + m) * 0.25;',
      '    let w0 = kw(g0) * 0.125; let w1 = kw(g1) * 0.125; let w2 = kw(g2) * 0.125; let w3 = kw(g3) * 0.125; let w4 = kw(g4) * 0.5;',
      '    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);',
      '  } else {',
      '    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;',
      '  }',
      '  return vec4<f32>(col, 1.0);',
      '}',
    ].join('\n'),
    webgl1: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (GLSL ES 1.00 fallback)',
      'precision highp float;',
      'varying vec2 vUv;',
      'uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;',
      'float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }',
      'vec3 s(vec2 o) { return min(max(texture2D(tSrc, vUv + o * uTexel).rgb, vec3(0.0)), vec3(400.0)); }',
      'float kw(vec3 c) { return 1.0 / (1.0 + luma(c) * 0.08); }',
      'void main() {',
      '  vec3 a = s(vec2(-2.0, 2.0)), b = s(vec2(0.0, 2.0)), c = s(vec2(2.0, 2.0));',
      '  vec3 d = s(vec2(-2.0, 0.0)), e = s(vec2(0.0, 0.0)), f = s(vec2(2.0, 0.0));',
      '  vec3 g = s(vec2(-2.0, -2.0)), h = s(vec2(0.0, -2.0)), i = s(vec2(2.0, -2.0));',
      '  vec3 j = s(vec2(-1.0, 1.0)), k = s(vec2(1.0, 1.0)), l = s(vec2(-1.0, -1.0)), m = s(vec2(1.0, -1.0));',
      '  vec3 col;',
      '  if (uFirst > 0.5) {',
      '    vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;',
      '    float w0 = kw(g0) * 0.125, w1 = kw(g1) * 0.125, w2 = kw(g2) * 0.125, w3 = kw(g3) * 0.125, w4 = kw(g4) * 0.5;',
      '    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);',
      '  } else {',
      '    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;',
      '  }',
      '  gl_FragColor = vec4(col, 1.0);',
      '}',
    ].join('\n'),
    note: '<strong>WebGL1 说明：</strong>这个 Pass 本身只用 <code>texture2D</code> 和 <code>gl_FragColor</code>，GLSL ES 1.00 可以完整表达。真正的限制在<strong>渲染目标</strong>：Bloom 需要 HDR 浮点纹理（<code>RGBA16F</code>），WebGL1 必须依赖 <code>OES_texture_half_float</code> + <code>EXT_color_buffer_half_float</code>（或 <code>WEBGL_color_buffer_float</code>）；没有这些扩展时只能退回 <code>RGBA8</code>，高光在进入 Bloom 前就被截断到 1.0，阈值提取会失效。WGSL 版本用 <code>textureSampleLevel</code> 避免非一致控制流下的采样限制。',
  };

  // ---------------------------------------------------------------------------
  // Shader tabs — SSAO
  // ---------------------------------------------------------------------------

  var SSAO_TABS = {
    title: 'SSAO：深度重建 + 螺旋半球采样',
    file: 'src/post/shaders.ts · AO_FRAGMENT',
    webgl2: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (AO_FRAGMENT, GLSL ES 3.00)',
      '#version 300 es',
      'precision highp float;',
      'in vec2 vUv; out vec4 fragColor;',
      '#define AO_TAPS 12',
      'uniform sampler2D tDepthHalf; uniform vec2 uTanHalf, uTexel; uniform float uRadius, uIntensity, uAspect;',
      'float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }',
      'vec3 vpos(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uTanHalf * z, -z); }',
      'void main() {',
      '  float z0 = texture(tDepthHalf, vUv).r;',
      '  if (z0 < 0.05 || z0 > 140.0) { fragColor = vec4(1.0); return; }',
      '  vec3 P = vpos(vUv, z0);',
      '  // ... sample 4 neighbors, reconstruct normal n = normalize(cross(dx, dy))',
      '  float R = uRadius * (0.6 + 0.4 * clamp(z0 / 12.0, 0.0, 1.0));',
      '  float rUv = clamp(R / (2.0 * z0 * uTanHalf.y), 3.0 * uTexel.y, 0.14);',
      '  float R2 = R * R;',
      '  float rot = ign(gl_FragCoord.xy) * 6.2831853;',
      '  float sum = 0.0;',
      '  for (int i = 0; i < AO_TAPS; i++) {',
      '    float a = (float(i) + 0.5) / float(AO_TAPS);',
      '    float th = a * 6.2831853 * 3.0 + rot;',
      '    vec2 o = vec2(cos(th), sin(th)) * a * rUv; o.x /= uAspect;',
      '    vec2 uv2 = vUv + o;',
      '    float z2 = texture(tDepthHalf, uv2).r;',
      '    vec3 v = vpos(uv2, z2) - P;',
      '    float vv = dot(v, v), vn = dot(v, n);',
      '    float f = max(R2 - vv, 0.0);',
      '    sum += f * f * f * max((vn - (0.015 + 0.004 * z0)) / (vv + 0.004), 0.0);',
      '  }',
      '  float ao = max(0.0, 1.0 - uIntensity * sum * 5.0 / (R2 * R2 * R2 * float(AO_TAPS)));',
      '  ao = mix(ao, 1.0, smoothstep(70.0, 140.0, z0));',
      '  fragColor = vec4(ao, ao, ao, 1.0);',
      '}',
    ].join('\n'),
    webgpu: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (WGSL equivalent)',
      '// ... struct AoU + bindings tDepthHalf, sDepth, u; const AO_TAPS = 12',
      'fn ign(p: vec2<f32>) -> f32 { return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715)))); }',
      'fn vpos(uv: vec2<f32>, z: f32) -> vec3<f32> { return vec3<f32>((uv * 2.0 - 1.0) * u.tanHalf * z, -z); }',
      '@fragment',
      'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
      '  let z0 = textureSampleLevel(tDepthHalf, sDepth, in.uv, 0.0).r;',
      '  if (z0 < 0.05 || z0 > 140.0) { return vec4<f32>(1.0); }',
      '  let P = vpos(in.uv, z0);',
      '  // ... sample 4 neighbors, reconstruct normal n = normalize(cross(dx, dy))',
      '  let R = u.radius * (0.6 + 0.4 * clamp(z0 / 12.0, 0.0, 1.0));',
      '  let rUv = clamp(R / (2.0 * z0 * u.tanHalf.y), 3.0 * u.texel.y, 0.14);',
      '  let R2 = R * R;',
      '  let rot = ign(in.pos.xy) * 6.2831853;',
      '  var sum = 0.0;',
      '  for (var i: i32 = 0; i < AO_TAPS; i = i + 1) {',
      '    let a = (f32(i) + 0.5) / f32(AO_TAPS);',
      '    let th = a * 6.2831853 * 3.0 + rot;',
      '    var o = vec2<f32>(cos(th), sin(th)) * a * rUv;',
      '    o.x = o.x / u.aspect;',
      '    let uv2 = in.uv + o;',
      '    let z2 = textureSampleLevel(tDepthHalf, sDepth, uv2, 0.0).r;',
      '    let v = vpos(uv2, z2) - P;',
      '    let vv = dot(v, v);',
      '    let vn = dot(v, n);',
      '    let f = max(R2 - vv, 0.0);',
      '    sum = sum + f * f * f * max((vn - (0.015 + 0.004 * z0)) / (vv + 0.004), 0.0);',
      '  }',
      '  var ao = max(0.0, 1.0 - u.intensity * sum * 5.0 / (R2 * R2 * R2 * f32(AO_TAPS)));',
      '  ao = mix(ao, 1.0, smoothstep(70.0, 140.0, z0));',
      '  return vec4<f32>(ao, ao, ao, 1.0);',
      '}',
    ].join('\n'),
    webgl1: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (GLSL ES 1.00 fallback)',
      'precision highp float;',
      'varying vec2 vUv;',
      '#define AO_TAPS 12',
      'uniform sampler2D tDepthHalf; uniform vec2 uTanHalf, uTexel; uniform float uRadius, uIntensity, uAspect;',
      'float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }',
      'vec3 vpos(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uTanHalf * z, -z); }',
      'void main() {',
      '  float z0 = texture2D(tDepthHalf, vUv).r;',
      '  if (z0 < 0.05 || z0 > 140.0) { gl_FragColor = vec4(1.0); return; }',
      '  vec3 P = vpos(vUv, z0);',
      '  // ... sample 4 neighbors, reconstruct normal n = normalize(cross(dx, dy))',
      '  float R = uRadius * (0.6 + 0.4 * clamp(z0 / 12.0, 0.0, 1.0));',
      '  float rUv = clamp(R / (2.0 * z0 * uTanHalf.y), 3.0 * uTexel.y, 0.14);',
      '  float R2 = R * R;',
      '  float rot = ign(gl_FragCoord.xy) * 6.2831853;',
      '  float sum = 0.0;',
      '  for (int i = 0; i < AO_TAPS; i++) {',
      '    float a = (float(i) + 0.5) / float(AO_TAPS);',
      '    float th = a * 6.2831853 * 3.0 + rot;',
      '    vec2 o = vec2(cos(th), sin(th)) * a * rUv; o.x /= uAspect;',
      '    vec2 uv2 = vUv + o;',
      '    float z2 = texture2D(tDepthHalf, uv2).r;',
      '    vec3 v = vpos(uv2, z2) - P;',
      '    float vv = dot(v, v), vn = dot(v, n);',
      '    float f = max(R2 - vv, 0.0);',
      '    sum += f * f * f * max((vn - (0.015 + 0.004 * z0)) / (vv + 0.004), 0.0);',
      '  }',
      '  float ao = max(0.0, 1.0 - uIntensity * sum * 5.0 / (R2 * R2 * R2 * float(AO_TAPS)));',
      '  ao = mix(ao, 1.0, smoothstep(70.0, 140.0, z0));',
      '  gl_FragColor = vec4(ao, ao, ao, 1.0);',
      '}',
    ].join('\n'),
    note: '<strong>WebGL1 说明：</strong>SSAO 需要读取深度纹理。WebGL1 必须启用 <code>WEBGL_depth_texture</code> 扩展（或把深度打包进 RGBA8 纹理再手动解码）；半分辨率 <code>r16f</code> 目标还需要 <code>OES_texture_half_float</code>。本 Pass 不使用 <code>texelFetch</code> 或导数，所以 GLSL ES 1.00 版本可以工作；循环次数用 <code>#define AO_TAPS</code> 固定（ES 1.00 要求循环边界为常量）。WGSL 版本用 <code>textureSampleLevel</code> 采样 <code>r16float</code> 深度目标。',
  };

  // ---------------------------------------------------------------------------
  // Shader tabs — Volumetric light raymarch
  // ---------------------------------------------------------------------------

  var VOL_TABS = {
    title: '体积光：Raymarching + Henyey-Greenstein 相位',
    file: 'src/post/shaders.ts · VOL_FRAGMENT',
    webgl2: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (VOL_FRAGMENT, GLSL ES 3.00)',
      '#version 300 es',
      'precision highp float;',
      'in vec2 vUv; out vec4 fragColor;',
      '#define VOL_STEPS 10',
      '// ... uniforms: tDepthHalf, tShadow, uShadowMatrix, uCamWorld, uCamPos, uSunRad, uAmb, uTanHalf, uMaxDist, uSigma, uBoxMin/uBoxMax ...',
      'float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }',
      'float shape(float h) { return 0.30 + 0.70 * exp(-max(h, 0.0) / 5.5); }',
      'float hg(float mu, float g) { float g2 = g * g; return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5)); }',
      'float sunVis(vec3 p) {',
      '  vec4 sp = uShadowMatrix * vec4(p, 1.0);',
      '  vec3 uvz = sp.xyz / sp.w * 0.5 + 0.5;',
      '  if (any(lessThan(uvz, vec3(0.0))) || any(greaterThan(uvz, vec3(1.0)))) return 1.0;',
      '  return step(uvz.z - 0.0006, texture(tShadow, uvz.xy).r);',
      '}',
      'void main() {',
      '  float z = texture(tDepthHalf, vUv).r;',
      '  if (z < 0.05) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }',
      '  vec3 vd = vec3((vUv * 2.0 - 1.0) * uTanHalf, -1.0);',
      '  vec3 rd = normalize(mat3(uCamWorld) * vd);',
      '  float dist = z * length(vd);',
      '  float maxD = min(dist, z > uFarZ * 0.97 ? uMaxDist * 0.55 : uMaxDist);',
      '  float mu = dot(rd, uSunDir);',
      '  float ph = min(hg(mu, 0.78) * 0.55 + hg(mu, 0.25) * 0.45, 1.15);',
      '  float j = ign(gl_FragCoord.xy);',
      '  vec3 acc = vec3(0.0); float T = 1.0; float tPrev = 0.0;',
      '  for (int i = 0; i < VOL_STEPS; i++) {',
      '    float f = (float(i) + 1.0) / float(VOL_STEPS);',
      '    float t1 = maxD * f * (0.35 + 0.65 * f);',
      '    float ds = t1 - tPrev;',
      '    vec3 p = uCamPos + rd * (tPrev + ds * j);',
      '    float sh = uHasShadow > 0.5 ? sunVis(p) : 1.0;',
      '    vec3 bq = step(uBoxMin, p) * step(p, uBoxMax); float inb = bq.x * bq.y * bq.z;',
      '    float ext = uSigma * shape(p.y) * (1.0 + uBoxDust * inb);',
      '    float Ti = exp(-ext * ds);',
      '    float nearW = mix(2.3, 0.55, smoothstep(4.0, 85.0, tPrev + ds * j));',
      '    vec3 src = uSunRad * (ph * sh * mix(nearW, 1.6, inb)) + uAmb * (0.40 + 0.60 * sh) * mix(1.0, 0.22, inb);',
      '    acc += T * src * (1.0 - Ti);',
      '    T *= Ti; tPrev = t1;',
      '  }',
      '  // ... analytic far-haze continuation for dist > uMaxDist (horizonColor)',
      '  fragColor = vec4(acc, T);',
      '}',
    ].join('\n'),
    webgpu: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (WGSL equivalent)',
      '// ... struct VolU + bindings tDepthHalf, tShadow, sDepth, sShadow, u; const VOL_STEPS = 10',
      'fn ign(p: vec2<f32>) -> f32 { return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715)))); }',
      'fn shape(h: f32) -> f32 { return 0.30 + 0.70 * exp(-max(h, 0.0) / 5.5); }',
      'fn hg(mu: f32, g: f32) -> f32 {',
      '  let g2 = g * g;',
      '  return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5));',
      '}',
      'fn sunVis(p: vec3<f32>) -> f32 {',
      '  let sp = u.shadowMatrix * vec4<f32>(p, 1.0);',
      '  let ndc = sp.xyz / sp.w;',
      '  let uvz = ndc * 0.5 + vec3<f32>(0.5);',
      '  if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z > 1.0 || uvz.z < 0.0) { return 1.0; }',
      '  let d = textureSampleLevel(tShadow, sShadow, uvz.xy, 0.0).r;',
      '  return step(uvz.z - 0.0006, d);',
      '}',
      '@fragment',
      'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
      '  let z = textureSampleLevel(tDepthHalf, sDepth, in.uv, 0.0).r;',
      '  if (z < 0.05) { return vec4<f32>(0.0, 0.0, 0.0, 1.0); }',
      '  let vd = vec3<f32>((in.uv * 2.0 - 1.0) * u.tanHalf, -1.0);',
      '  let camRot = mat3x3<f32>(u.camWorld[0].xyz, u.camWorld[1].xyz, u.camWorld[2].xyz);',
      '  let rd = normalize(camRot * vd);',
      '  let dist = z * length(vd);',
      '  let maxD = min(dist, select(u.maxDist, u.maxDist * 0.55, z > u.farZ * 0.97));',
      '  let mu = dot(rd, u.sunDir.xyz);',
      '  let ph = min(hg(mu, 0.78) * 0.55 + hg(mu, 0.25) * 0.45, 1.15);',
      '  let j = ign(in.pos.xy);',
      '  var acc = vec3<f32>(0.0); var T = 1.0; var tPrev = 0.0;',
      '  for (var i: i32 = 0; i < VOL_STEPS; i = i + 1) {',
      '    let f = (f32(i) + 1.0) / f32(VOL_STEPS);',
      '    let t1 = maxD * f * (0.35 + 0.65 * f);',
      '    let ds = t1 - tPrev;',
      '    let p = u.camPos.xyz + rd * (tPrev + ds * j);',
      '    let sh = select(1.0, sunVis(p), u.hasShadow > 0.5);',
      '    let bq = step(u.boxMin.xyz, p) * step(p, u.boxMax.xyz);',
      '    let inb = bq.x * bq.y * bq.z;',
      '    let ext = u.sigma * shape(p.y) * (1.0 + u.boxDust * inb);',
      '    let Ti = exp(-ext * ds);',
      '    let nearW = mix(2.3, 0.55, smoothstep(4.0, 85.0, tPrev + ds * j));',
      '    let src = u.sunRad.xyz * (ph * sh * mix(nearW, 1.6, inb)) + u.amb.xyz * (0.40 + 0.60 * sh) * mix(1.0, 0.22, inb);',
      '    acc = acc + T * src * (1.0 - Ti);',
      '    T = T * Ti; tPrev = t1;',
      '  }',
      '  // ... analytic far-haze continuation for dist > u.maxDist (horizonColor)',
      '  return vec4<f32>(acc, T);',
      '}',
    ].join('\n'),
    webgl1: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (GLSL ES 1.00 fallback)',
      'precision highp float;',
      'varying vec2 vUv;',
      '#define VOL_STEPS 10',
      '// ... uniforms: tDepthHalf, tShadow, uShadowMatrix, uCamWorld, uCamPos, uSunRad, uAmb, uTanHalf, uMaxDist, uSigma, uBoxMin/uBoxMax ...',
      'float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }',
      'float shape(float h) { return 0.30 + 0.70 * exp(-max(h, 0.0) / 5.5); }',
      'float hg(float mu, float g) { float g2 = g * g; return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5)); }',
      'float sunVis(vec3 p) {',
      '  vec4 sp = uShadowMatrix * vec4(p, 1.0);',
      '  vec3 uvz = sp.xyz / sp.w * 0.5 + 0.5;',
      '  if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z > 1.0 || uvz.z < 0.0) return 1.0;',
      '  return step(uvz.z - 0.0006, texture2D(tShadow, uvz.xy).r);',
      '}',
      'void main() {',
      '  float z = texture2D(tDepthHalf, vUv).r;',
      '  if (z < 0.05) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }',
      '  vec3 vd = vec3((vUv * 2.0 - 1.0) * uTanHalf, -1.0);',
      '  vec3 rd = normalize(mat3(uCamWorld) * vd);',
      '  float dist = z * length(vd);',
      '  float maxD = min(dist, z > uFarZ * 0.97 ? uMaxDist * 0.55 : uMaxDist);',
      '  float mu = dot(rd, uSunDir);',
      '  float ph = min(hg(mu, 0.78) * 0.55 + hg(mu, 0.25) * 0.45, 1.15);',
      '  float j = ign(gl_FragCoord.xy);',
      '  vec3 acc = vec3(0.0); float T = 1.0; float tPrev = 0.0;',
      '  for (int i = 0; i < VOL_STEPS; i++) {',
      '    float f = (float(i) + 1.0) / float(VOL_STEPS);',
      '    float t1 = maxD * f * (0.35 + 0.65 * f);',
      '    float ds = t1 - tPrev;',
      '    vec3 p = uCamPos + rd * (tPrev + ds * j);',
      '    float sh = uHasShadow > 0.5 ? sunVis(p) : 1.0;',
      '    vec3 bq = step(uBoxMin, p) * step(p, uBoxMax); float inb = bq.x * bq.y * bq.z;',
      '    float ext = uSigma * shape(p.y) * (1.0 + uBoxDust * inb);',
      '    float Ti = exp(-ext * ds);',
      '    float nearW = mix(2.3, 0.55, smoothstep(4.0, 85.0, tPrev + ds * j));',
      '    vec3 src = uSunRad * (ph * sh * mix(nearW, 1.6, inb)) + uAmb * (0.40 + 0.60 * sh) * mix(1.0, 0.22, inb);',
      '    acc += T * src * (1.0 - Ti);',
      '    T *= Ti; tPrev = t1;',
      '  }',
      '  // ... analytic far-haze continuation for dist > uMaxDist (horizonColor)',
      '  gl_FragColor = vec4(acc, T);',
      '}',
    ].join('\n'),
    note: '<strong>WebGL1 说明：</strong>体积光需要深度纹理（<code>WEBGL_depth_texture</code>）和阴影贴图深度纹理，以及 HDR 浮点目标（<code>OES_texture_half_float</code> + <code>EXT_color_buffer_half_float</code>）。没有浮点目标时 <code>acc</code> 会被截断到 1.0，光束会失去 HDR 层次；没有深度纹理时可以把深度打包进 RGBA8 再解码。循环次数用 <code>#define VOL_STEPS</code> 固定。WGSL 版本把阴影贴图声明为普通 <code>texture_2d&lt;f32&gt;</code> + sampler（与 WebGPU 材质绑定一致），并用 <code>textureSampleLevel</code> 避免在循环/分支内采样的统一性限制。',
  };

  // ---------------------------------------------------------------------------
  // Shader tabs — ACES tonemap
  // ---------------------------------------------------------------------------

  var ACES_TABS = {
    title: '色调映射：ACES（Hill 拟合）+ sRGB 输出',
    file: 'src/post/shaders.ts · GRADE_FRAGMENT',
    webgl2: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (slAces + toSRGB, GLSL ES 3.00)',
      '#version 300 es',
      'precision highp float;',
      'in vec2 vUv; out vec4 fragColor;',
      'uniform sampler2D tScene; uniform float uExposure;',
      'vec3 slRRTODT(vec3 v) {',
      '  vec3 a = v * (v + 0.0245786) - 0.000090537;',
      '  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;',
      '  return a / b;',
      '}',
      'vec3 slAces(vec3 c) {',
      '  const mat3 inM = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));',
      '  const mat3 outM = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));',
      '  return clamp(outM * slRRTODT(inM * (c * 1.3)), 0.0, 1.0);',
      '}',
      'vec3 toSRGB(vec3 c) {',
      '  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));',
      '}',
      'void main() {',
      '  vec3 c = texture(tScene, vUv).rgb * uExposure;',
      '  fragColor = vec4(toSRGB(slAces(c)), 1.0);',
      '}',
    ].join('\n'),
    webgpu: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (WGSL equivalent)',
      '// ... struct ToneU + bindings tScene, sScene, u',
      'fn rrtodt(v: vec3<f32>) -> vec3<f32> {',
      '  let a = v * (v + vec3<f32>(0.0245786)) - vec3<f32>(0.000090537);',
      '  let b = v * (vec3<f32>(0.983729) * v + vec3<f32>(0.4329510)) + vec3<f32>(0.238081);',
      '  return a / b;',
      '}',
      'fn aces(c: vec3<f32>) -> vec3<f32> {',
      '  let inM = mat3x3<f32>(',
      '    vec3<f32>(0.59719, 0.07600, 0.02840),',
      '    vec3<f32>(0.35458, 0.90834, 0.13383),',
      '    vec3<f32>(0.04823, 0.01566, 0.83777));',
      '  let outM = mat3x3<f32>(',
      '    vec3<f32>(1.60475, -0.10208, -0.00327),',
      '    vec3<f32>(-0.53108, 1.10813, -0.07276),',
      '    vec3<f32>(-0.07367, -0.00605, 1.07602));',
      '  return clamp(outM * rrtodt(inM * (c * 1.3)), vec3<f32>(0.0), vec3<f32>(1.0));',
      '}',
      'fn toSRGB(c: vec3<f32>) -> vec3<f32> {',
      '  return mix(c * 12.92, 1.055 * pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.4)) - 0.055, step(vec3<f32>(0.0031308), c));',
      '}',
      '@fragment',
      'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
      '  let c = textureSampleLevel(tScene, sScene, in.uv, 0.0).rgb * u.exposure;',
      '  return vec4<f32>(toSRGB(aces(c)), 1.0);',
      '}',
    ].join('\n'),
    webgl1: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (GLSL ES 1.00 fallback)',
      'precision highp float;',
      'varying vec2 vUv;',
      'uniform sampler2D tScene; uniform float uExposure;',
      'vec3 slRRTODT(vec3 v) {',
      '  vec3 a = v * (v + 0.0245786) - 0.000090537;',
      '  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;',
      '  return a / b;',
      '}',
      'vec3 slAces(vec3 c) {',
      '  mat3 inM = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));',
      '  mat3 outM = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));',
      '  return clamp(outM * slRRTODT(inM * (c * 1.3)), 0.0, 1.0);',
      '}',
      'vec3 toSRGB(vec3 c) {',
      '  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));',
      '}',
      'void main() {',
      '  vec3 c = texture2D(tScene, vUv).rgb * uExposure;',
      '  gl_FragColor = vec4(toSRGB(slAces(c)), 1.0);',
      '}',
    ].join('\n'),
    note: '<strong>WebGL1 说明：</strong>色调映射只用到 <code>mat3</code>、<code>pow</code>、<code>mix</code>、<code>step</code> 和 <code>texture2D</code>，GLSL ES 1.00 可以完整表达（<code>const mat3</code> 在 ES 1.00 中不支持，所以 WebGL1 版本去掉了 <code>const</code>）。注意输入必须是线性 HDR 颜色；如果场景 Pass 已经做过 tonemap 或 sRGB 编码，这里再做一次就会双重映射。Saltline 在 <code>component.tsx</code> 里把 <code>surfaceEnv.tonemap</code> 设为 0，正是为了让场景输出保持线性 HDR。',
  };

  // ---------------------------------------------------------------------------
  // Shader tabs — FXAA + sharpen + grain
  // ---------------------------------------------------------------------------

  var FXAA_TABS = {
    title: '最终 Pass：FXAA + 锐化 + 胶片颗粒 + 抖动',
    file: 'src/post/shaders.ts · FINAL_FRAGMENT',
    webgl2: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (FINAL_FRAGMENT, GLSL ES 3.00)',
      '#version 300 es',
      'precision highp float;',
      'in vec2 vUv; out vec4 fragColor;',
      'uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uTime, uGrain, uSharpen, uFxaa;',
      'float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }',
      'void main() {',
      '  vec4 M = texture(tSrc, vUv);',
      '  vec3 col = M.rgb;',
      '  vec4 NW = texture(tSrc, vUv + vec2(-1.0, -1.0) * uTexel), NE = texture(tSrc, vUv + vec2(1.0, -1.0) * uTexel);',
      '  vec4 SW = texture(tSrc, vUv + vec2(-1.0, 1.0) * uTexel), SE = texture(tSrc, vUv + vec2(1.0, 1.0) * uTexel);',
      '  float lMin = min(M.a, min(min(NW.a, NE.a), min(SW.a, SE.a)));',
      '  float lMax = max(M.a, max(max(NW.a, NE.a), max(SW.a, SE.a)));',
      '  float contrast = lMax - lMin;',
      '  if (uFxaa > 0.5 && contrast > max(0.0312, lMax * 0.10)) {',
      '    vec2 dir = vec2(-((NW.a + NE.a) - (SW.a + SE.a)), (NW.a + SW.a) - (NE.a + SE.a));',
      '    float dirReduce = max((NW.a + NE.a + SW.a + SE.a) * 0.03125, 0.0078125);',
      '    float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);',
      '    dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * uTexel;',
      '    vec4 A = 0.5 * (texture(tSrc, vUv + dir * (1.0 / 3.0 - 0.5)) + texture(tSrc, vUv + dir * (2.0 / 3.0 - 0.5)));',
      '    vec4 B = A * 0.5 + 0.25 * (texture(tSrc, vUv - dir * 0.5) + texture(tSrc, vUv + dir * 0.5));',
      '    col = (B.a < lMin || B.a > lMax) ? A.rgb : B.rgb;',
      '  }',
      '  // ... unsharp mask, luminance-weighted film grain, dither',
      '  fragColor = vec4(col, 1.0);',
      '}',
    ].join('\n'),
    webgpu: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (WGSL equivalent)',
      '// ... struct FinalU + bindings tSrc, sSrc, u',
      'fn hash12(p: vec2<f32>) -> f32 {',
      '  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);',
      '  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));',
      '  return fract((p3.x + p3.y) * p3.z);',
      '}',
      '@fragment',
      'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
      '  let M = textureSampleLevel(tSrc, sSrc, in.uv, 0.0);',
      '  var col = M.rgb;',
      '  let NW = textureSampleLevel(tSrc, sSrc, in.uv + vec2<f32>(-1.0, -1.0) * u.texel, 0.0);',
      '  let NE = textureSampleLevel(tSrc, sSrc, in.uv + vec2<f32>(1.0, -1.0) * u.texel, 0.0);',
      '  let SW = textureSampleLevel(tSrc, sSrc, in.uv + vec2<f32>(-1.0, 1.0) * u.texel, 0.0);',
      '  let SE = textureSampleLevel(tSrc, sSrc, in.uv + vec2<f32>(1.0, 1.0) * u.texel, 0.0);',
      '  let lMin = min(M.a, min(min(NW.a, NE.a), min(SW.a, SE.a)));',
      '  let lMax = max(M.a, max(max(NW.a, NE.a), max(SW.a, SE.a)));',
      '  let contrast = lMax - lMin;',
      '  if (u.fxaa > 0.5 && contrast > max(0.0312, lMax * 0.10)) {',
      '    var dir = vec2<f32>(-((NW.a + NE.a) - (SW.a + SE.a)), (NW.a + SW.a) - (NE.a + SE.a));',
      '    let dirReduce = max((NW.a + NE.a + SW.a + SE.a) * 0.03125, 0.0078125);',
      '    let rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);',
      '    dir = clamp(dir * rcp, vec2<f32>(-8.0), vec2<f32>(8.0)) * u.texel;',
      '    let A = 0.5 * (textureSampleLevel(tSrc, sSrc, in.uv + dir * (1.0 / 3.0 - 0.5), 0.0) + textureSampleLevel(tSrc, sSrc, in.uv + dir * (2.0 / 3.0 - 0.5), 0.0));',
      '    let B = A * 0.5 + 0.25 * (textureSampleLevel(tSrc, sSrc, in.uv - dir * 0.5, 0.0) + textureSampleLevel(tSrc, sSrc, in.uv + dir * 0.5, 0.0));',
      '    col = select(B.rgb, A.rgb, B.a < lMin || B.a > lMax);',
      '  }',
      '  // ... unsharp mask, luminance-weighted film grain, dither',
      '  return vec4<f32>(col, 1.0);',
      '}',
    ].join('\n'),
    webgl1: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (GLSL ES 1.00 fallback)',
      'precision highp float;',
      'varying vec2 vUv;',
      'uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uTime, uGrain, uSharpen, uFxaa;',
      'float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }',
      'void main() {',
      '  vec4 M = texture2D(tSrc, vUv);',
      '  vec3 col = M.rgb;',
      '  vec4 NW = texture2D(tSrc, vUv + vec2(-1.0, -1.0) * uTexel), NE = texture2D(tSrc, vUv + vec2(1.0, -1.0) * uTexel);',
      '  vec4 SW = texture2D(tSrc, vUv + vec2(-1.0, 1.0) * uTexel), SE = texture2D(tSrc, vUv + vec2(1.0, 1.0) * uTexel);',
      '  float lMin = min(M.a, min(min(NW.a, NE.a), min(SW.a, SE.a)));',
      '  float lMax = max(M.a, max(max(NW.a, NE.a), max(SW.a, SE.a)));',
      '  float contrast = lMax - lMin;',
      '  if (uFxaa > 0.5 && contrast > max(0.0312, lMax * 0.10)) {',
      '    vec2 dir = vec2(-((NW.a + NE.a) - (SW.a + SE.a)), (NW.a + SW.a) - (NE.a + SE.a));',
      '    float dirReduce = max((NW.a + NE.a + SW.a + SE.a) * 0.03125, 0.0078125);',
      '    float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);',
      '    dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * uTexel;',
      '    vec4 A = 0.5 * (texture2D(tSrc, vUv + dir * (1.0 / 3.0 - 0.5)) + texture2D(tSrc, vUv + dir * (2.0 / 3.0 - 0.5)));',
      '    vec4 B = A * 0.5 + 0.25 * (texture2D(tSrc, vUv - dir * 0.5) + texture2D(tSrc, vUv + dir * 0.5));',
      '    col = (B.a < lMin || B.a > lMax) ? A.rgb : B.rgb;',
      '  }',
      '  // ... unsharp mask, luminance-weighted film grain, dither',
      '  gl_FragColor = vec4(col, 1.0);',
      '}',
    ].join('\n'),
    note: '<strong>WebGL1 说明：</strong>FXAA 只需要 <code>texture2D</code> 和 <code>gl_FragColor</code>，GLSL ES 1.00 可以完整表达。关键约定是<strong>亮度存在 alpha 通道</strong>：Saltline 的 Grade Pass 把 <code>dot(col, vec3(0.299, 0.587, 0.114))</code> 写进 <code>fragColor.a</code>，Final Pass 直接读 <code>.a</code> 做边缘检测，省掉一次亮度计算。WebGL1 的 RGBA8 目标同样支持 alpha 通道，所以这个技巧在 WebGL1 也成立。',
  };

  // ---------------------------------------------------------------------------
  // Shader tabs — Motion blur
  // ---------------------------------------------------------------------------

  var MOTION_TABS = {
    title: '运动模糊：上一帧视图投影重投影',
    file: 'src/post/shaders.ts · MOTION_FRAGMENT',
    webgl2: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (MOTION_FRAGMENT, GLSL ES 3.00)',
      '#version 300 es',
      'precision highp float;',
      'in vec2 vUv; out vec4 fragColor;',
      'uniform sampler2D tColor, tDepth; uniform mat4 uInvViewProj, uPrevViewProj; uniform float uShutter; uniform vec2 uRes;',
      'float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }',
      'void main() {',
      '  vec4 c0 = texture(tColor, vUv);',
      '  float d = texture(tDepth, vUv).r;',
      '  if (d < 0.05) { fragColor = c0; return; }',
      '  vec4 wp = uInvViewProj * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); wp /= wp.w;',
      '  vec4 pc = uPrevViewProj * wp;',
      '  vec2 puv = pc.xy / max(pc.w, 1e-4) * 0.5 + 0.5;',
      '  vec2 vel = (vUv - puv) * uShutter;',
      '  float len = length(vel);',
      '  if (pc.w <= 0.0 || len * uRes.y < 0.75) { fragColor = c0; return; }',
      '  vel *= min(1.0, 0.018 / len);',
      '  float j = ign(gl_FragCoord.xy) - 0.5;',
      '  vec3 acc = c0.rgb; float ws = 1.0;',
      '  for (int i = 0; i < 9; i++) {',
      '    vec2 uv = vUv + vel * ((float(i) + 0.5 + j) / 9.0 - 0.5);',
      '    float w = texture(tDepth, uv).r < 0.05 ? 0.0 : 1.0;',
      '    acc += texture(tColor, uv).rgb * w; ws += w;',
      '  }',
      '  fragColor = vec4(acc / ws, 1.0);',
      '}',
    ].join('\n'),
    webgpu: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (WGSL equivalent)',
      '// ... struct MotionU + bindings tColor, tDepth, sColor, sDepth, u',
      'fn ign(p: vec2<f32>) -> f32 { return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715)))); }',
      '@fragment',
      'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
      '  let c0 = textureSampleLevel(tColor, sColor, in.uv, 0.0);',
      '  let d = textureSampleLevel(tDepth, sDepth, in.uv, 0.0).r;',
      '  if (d < 0.05) { return c0; }',
      '  var wp = u.invViewProj * vec4<f32>(in.uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);',
      '  wp = wp / wp.w;',
      '  let pc = u.prevViewProj * wp;',
      '  let puv = pc.xy / max(pc.w, 1e-4) * 0.5 + vec2<f32>(0.5);',
      '  var vel = (in.uv - puv) * u.shutter;',
      '  let len = length(vel);',
      '  if (pc.w <= 0.0 || len * u.res.y < 0.75) { return c0; }',
      '  vel = vel * min(1.0, 0.018 / len);',
      '  let j = ign(in.pos.xy) - 0.5;',
      '  var acc = c0.rgb; var ws = 1.0;',
      '  for (var i: i32 = 0; i < 9; i = i + 1) {',
      '    let uv = in.uv + vel * ((f32(i) + 0.5 + j) / 9.0 - 0.5);',
      '    let w = select(0.0, 1.0, textureSampleLevel(tDepth, sDepth, uv, 0.0).r >= 0.05);',
      '    acc = acc + textureSampleLevel(tColor, sColor, uv, 0.0).rgb * w;',
      '    ws = ws + w;',
      '  }',
      '  return vec4<f32>(acc / ws, 1.0);',
      '}',
    ].join('\n'),
    webgl1: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (GLSL ES 1.00 fallback)',
      'precision highp float;',
      'varying vec2 vUv;',
      'uniform sampler2D tColor, tDepth; uniform mat4 uInvViewProj, uPrevViewProj; uniform float uShutter; uniform vec2 uRes;',
      'float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }',
      'void main() {',
      '  vec4 c0 = texture2D(tColor, vUv);',
      '  float d = texture2D(tDepth, vUv).r;',
      '  if (d < 0.05) { gl_FragColor = c0; return; }',
      '  vec4 wp = uInvViewProj * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); wp /= wp.w;',
      '  vec4 pc = uPrevViewProj * wp;',
      '  vec2 puv = pc.xy / max(pc.w, 1e-4) * 0.5 + 0.5;',
      '  vec2 vel = (vUv - puv) * uShutter;',
      '  float len = length(vel);',
      '  if (pc.w <= 0.0 || len * uRes.y < 0.75) { gl_FragColor = c0; return; }',
      '  vel *= min(1.0, 0.018 / len);',
      '  float j = ign(gl_FragCoord.xy) - 0.5;',
      '  vec3 acc = c0.rgb; float ws = 1.0;',
      '  for (int i = 0; i < 9; i++) {',
      '    vec2 uv = vUv + vel * ((float(i) + 0.5 + j) / 9.0 - 0.5);',
      '    float w = texture2D(tDepth, uv).r < 0.05 ? 0.0 : 1.0;',
      '    acc += texture2D(tColor, uv).rgb * w; ws += w;',
      '  }',
      '  gl_FragColor = vec4(acc / ws, 1.0);',
      '}',
    ].join('\n'),
    note: '<strong>WebGL1 说明：</strong>运动模糊需要深度纹理（<code>WEBGL_depth_texture</code>）和 HDR 颜色目标（<code>OES_texture_half_float</code> + <code>EXT_color_buffer_half_float</code>）。没有深度纹理时可以把深度打包进 RGBA8；没有浮点目标时颜色会被截断到 1.0，但重投影和深度测试逻辑仍然成立。WGSL 版本用 <code>textureSampleLevel</code> 采样颜色和深度，避免在提前返回的分支里触发统一性限制。',
  };

  // ---------------------------------------------------------------------------
  // Shader tabs — Auto exposure
  // ---------------------------------------------------------------------------

  var ADAPT_TABS = {
    title: '自动曝光：对数平均亮度 + 时间平滑',
    file: 'src/post/shaders.ts · ADAPT_FRAGMENT',
    webgl2: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (ADAPT_FRAGMENT, GLSL ES 3.00)',
      '#version 300 es',
      'precision highp float;',
      'in vec2 vUv; out vec4 fragColor;',
      'uniform sampler2D tPrev, tLum, tDepth; uniform vec2 uSunUv; uniform float uSunOn, uRate, uVisRate, uAspect;',
      'float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }',
      'void main() {',
      '  float ls = 0.0, ws = 0.0;',
      '  for (int y = 0; y < 5; y++) for (int x = 0; x < 7; x++) {',
      '    vec2 uv = (vec2(float(x), float(y)) + 0.5) / vec2(7.0, 5.0);',
      '    vec2 c = uv - 0.5;',
      '    float w = 1.0 - 0.75 * smoothstep(0.1, 0.55, length(c));',
      '    float l = luma(texture(tLum, uv).rgb);',
      '    ls += log(max(l, 1e-4)) * w; ws += w;',
      '  }',
      '  float avg = clamp(exp(ls / ws), 0.002, 40.0);',
      '  float vis = 0.0;',
      '  for (int i = 0; i < 12; i++) {',
      '    float r = sqrt((float(i) + 0.5) / 12.0) * 0.011; float th = float(i) * 2.39996323;',
      '    vec2 uv = uSunUv + vec2(cos(th) / uAspect, sin(th)) * r;',
      '    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) vis += 1.0;',
      '    else vis += step(0.99999, texture(tDepth, uv).r);',
      '  }',
      '  vis = vis / 12.0 * uSunOn;',
      '  vec4 prev = texture(tPrev, vec2(0.5));',
      '  float a = mix(prev.r, avg, uRate);',
      '  if (!(a > 0.0) || a > 1e4) a = avg;',
      '  float v = mix(prev.g, vis, uVisRate);',
      '  if (!(v >= 0.0)) v = vis;',
      '  fragColor = vec4(a, v, 0.0, 1.0);',
      '}',
    ].join('\n'),
    webgpu: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (WGSL equivalent)',
      '// ... struct AdaptU + bindings tPrev, tLum, tDepth, sPrev, sLum, sDepth, u',
      'fn luma(c: vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }',
      '@fragment',
      'fn fs_main(in: VOut) -> @location(0) vec4<f32> {',
      '  var ls = 0.0; var ws = 0.0;',
      '  for (var y: i32 = 0; y < 5; y = y + 1) {',
      '    for (var x: i32 = 0; x < 7; x = x + 1) {',
      '      let uv = (vec2<f32>(f32(x), f32(y)) + vec2<f32>(0.5)) / vec2<f32>(7.0, 5.0);',
      '      let c = uv - vec2<f32>(0.5);',
      '      let w = 1.0 - 0.75 * smoothstep(0.1, 0.55, length(c));',
      '      let l = luma(textureSampleLevel(tLum, sLum, uv, 0.0).rgb);',
      '      ls = ls + log(max(l, 1e-4)) * w; ws = ws + w;',
      '    }',
      '  }',
      '  let avg = clamp(exp(ls / ws), 0.002, 40.0);',
      '  var vis = 0.0;',
      '  for (var i: i32 = 0; i < 12; i = i + 1) {',
      '    let r = sqrt((f32(i) + 0.5) / 12.0) * 0.011;',
      '    let th = f32(i) * 2.39996323;',
      '    let uv = u.sunUv + vec2<f32>(cos(th) / u.aspect, sin(th)) * r;',
      '    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { vis = vis + 1.0; }',
      '    else { vis = vis + step(0.99999, textureSampleLevel(tDepth, sDepth, uv, 0.0).r); }',
      '  }',
      '  vis = vis / 12.0 * u.sunOn;',
      '  let prev = textureSampleLevel(tPrev, sPrev, vec2<f32>(0.5), 0.0);',
      '  var a = mix(prev.r, avg, u.rate);',
      '  if (!(a > 0.0) || a > 1e4) { a = avg; }',
      '  var v = mix(prev.g, vis, u.visRate);',
      '  if (!(v >= 0.0)) { v = vis; }',
      '  return vec4<f32>(a, v, 0.0, 1.0);',
      '}',
    ].join('\n'),
    webgl1: [
      '// ... (fullscreen quad vertex shader omitted)',
      '// fragment shader (GLSL ES 1.00 fallback)',
      'precision highp float;',
      'varying vec2 vUv;',
      'uniform sampler2D tPrev, tLum, tDepth; uniform vec2 uSunUv; uniform float uSunOn, uRate, uVisRate, uAspect;',
      'float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }',
      'void main() {',
      '  float ls = 0.0, ws = 0.0;',
      '  for (int y = 0; y < 5; y++) for (int x = 0; x < 7; x++) {',
      '    vec2 uv = (vec2(float(x), float(y)) + 0.5) / vec2(7.0, 5.0);',
      '    vec2 c = uv - 0.5;',
      '    float w = 1.0 - 0.75 * smoothstep(0.1, 0.55, length(c));',
      '    float l = luma(texture2D(tLum, uv).rgb);',
      '    ls += log(max(l, 1e-4)) * w; ws += w;',
      '  }',
      '  float avg = clamp(exp(ls / ws), 0.002, 40.0);',
      '  float vis = 0.0;',
      '  for (int i = 0; i < 12; i++) {',
      '    float r = sqrt((float(i) + 0.5) / 12.0) * 0.011; float th = float(i) * 2.39996323;',
      '    vec2 uv = uSunUv + vec2(cos(th) / uAspect, sin(th)) * r;',
      '    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) vis += 1.0;',
      '    else vis += step(0.99999, texture2D(tDepth, uv).r);',
      '  }',
      '  vis = vis / 12.0 * uSunOn;',
      '  vec4 prev = texture2D(tPrev, vec2(0.5));',
      '  float a = mix(prev.r, avg, uRate);',
      '  if (!(a > 0.0) || a > 1e4) a = avg;',
      '  float v = mix(prev.g, vis, uVisRate);',
      '  if (!(v >= 0.0)) v = vis;',
      '  gl_FragColor = vec4(a, v, 0.0, 1.0);',
      '}',
    ].join('\n'),
    note: '<strong>WebGL1 说明：</strong>自动曝光需要 1×1 的浮点乒乓目标（<code>OES_texture_half_float</code> + <code>EXT_color_buffer_half_float</code>）来保存亮度历史；太阳可见性还需要深度纹理（<code>WEBGL_depth_texture</code>）。没有浮点目标时可以把亮度存进 RGBA8 并手动缩放，但动态范围会受限；没有深度纹理时可以把太阳可见性固定为 1。WGSL 版本用 <code>textureSampleLevel</code> 采样 1×1 历史目标。',
  };

  // ---------------------------------------------------------------------------
  // Shader tabs — PCSS shadows
  // ---------------------------------------------------------------------------

  var PCSS_TABS = {
    title: 'PCSS 软阴影：Blocker Search + Vogel Disk PCF',
    file: 'src/post/shadows.ts · SCENE_SHADOW_PCSS_GLSL',
    webgl2: [
      '// GLSL ES 3.00 snippet injected into the scene fragment shader',
      '// (SHADOW_TAPS is 16 on desktop, 10 on low/mobile)',
      '#define SHADOW_TAPS 16',
      '// ... uniforms: u_shadowMap, u_shadowMatrix, u_useShadow, u_shadowMapSize',
      '// ... constants: SL_FRUSTUM, SL_DEPTH, SL_SHADOW_BIAS, SL_SHADOW_RADIUS',
      'vec2 slVogel(int i, int n, float phi) {',
      '  float r = sqrt((float(i) + 0.5) / float(n));',
      '  float th = float(i) * 2.39996323 + phi;',
      '  return r * vec2(cos(th), sin(th));',
      '}',
      'float sceneShadow(vec3 worldPos) {',
      '  if (!u_useShadow) return 1.0;',
      '  vec4 sp = u_shadowMatrix * vec4(worldPos, 1.0);',
      '  vec3 sc = sp.xyz / sp.w * 0.5 + 0.5;',
      '  // ... frustum check + receiver-plane depth bias (dFdx/dFdy) -> zr, dz',
      '  vec2 texel = 1.0 / u_shadowMapSize;',
      '  float phi = slIGN(gl_FragCoord.xy) * 6.2831853;',
      '  // --- blocker search: 8 Vogel disk samples ---',
      '  vec2 searchR = (0.55 * SL_SHADOW_RADIUS) / SL_FRUSTUM;',
      '  float blk = 0.0, nb = 0.0;',
      '  for (int i = 0; i < 8; i++) {',
      '    vec2 o = slVogel(i, 8, phi) * searchR;',
      '    float d = texture(u_shadowMap, sc.xy + o).r;',
      '    float z = zr + dot(o, dz);',
      '    if (d < z) { blk += d; nb += 1.0; }',
      '  }',
      '  if (nb < 0.5) return 1.0;',
      '  float avg = blk / nb;',
      '  // --- penumbra: grows with blocker distance ---',
      '  float distM = max(zr - avg, 0.0) * SL_DEPTH;',
      '  float penM = clamp(distM * 0.022 * SL_SHADOW_RADIUS, 0.012 * SL_SHADOW_RADIUS, 0.60 * SL_SHADOW_RADIUS);',
      '  vec2 filtR = max(vec2(penM) / SL_FRUSTUM, texel * 1.25);',
      '  // --- PCF: 16 Vogel disk samples ---',
      '  float lit = 0.0;',
      '  for (int i = 0; i < SHADOW_TAPS; i++) {',
      '    vec2 o = slVogel(i, SHADOW_TAPS, phi + 1.7) * filtR;',
      '    float d = texture(u_shadowMap, sc.xy + o).r;',
      '    lit += step(zr + dot(o, dz), d);',
      '  }',
      '  vec2 e = min(sc.xy, 1.0 - sc.xy);',
      '  lit = mix(1.0, lit, smoothstep(0.0, 0.02, min(e.x, e.y)));',
      '  return lit / float(SHADOW_TAPS);',
      '}',
    ].join('\n'),
    webgpu: [
      '// WGSL equivalent (function snippet for the scene fragment shader)',
      '// ... struct ShadowU + bindings tShadow, sShadow, u; const SHADOW_TAPS = 16',
      'fn slVogel(i: i32, n: i32, phi: f32) -> vec2<f32> {',
      '  let r = sqrt((f32(i) + 0.5) / f32(n));',
      '  let th = f32(i) * 2.39996323 + phi;',
      '  return r * vec2<f32>(cos(th), sin(th));',
      '}',
      'fn sceneShadow(worldPos: vec3<f32>, fragCoord: vec2<f32>) -> f32 {',
      '  if (u.useShadow < 0.5) { return 1.0; }',
      '  let sp = u.shadowMatrix * vec4<f32>(worldPos, 1.0);',
      '  let sc = sp.xyz / sp.w * 0.5 + vec3<f32>(0.5);',
      '  // ... frustum check + receiver-plane depth bias (dpdx/dpdy) -> zr, dz',
      '  let texel = 1.0 / u.shadowMapSize;',
      '  let phi = slIGN(fragCoord) * 6.2831853;',
      '  let searchR = (0.55 * u.radius) / u.frustum;',
      '  var blk = 0.0; var nb = 0.0;',
      '  for (var i: i32 = 0; i < 8; i = i + 1) {',
      '    let o = slVogel(i, 8, phi) * searchR;',
      '    let d = textureSampleLevel(tShadow, sShadow, sc.xy + o, 0.0).r;',
      '    let z = zr + dot(o, dz);',
      '    if (d < z) { blk = blk + d; nb = nb + 1.0; }',
      '  }',
      '  if (nb < 0.5) { return 1.0; }',
      '  let avg = blk / nb;',
      '  let distM = max(zr - avg, 0.0) * u.depth;',
      '  let penM = clamp(distM * 0.022 * u.radius, 0.012 * u.radius, 0.60 * u.radius);',
      '  let filtR = max(vec2<f32>(penM) / u.frustum, texel * 1.25);',
      '  var lit = 0.0;',
      '  for (var i: i32 = 0; i < SHADOW_TAPS; i = i + 1) {',
      '    let o = slVogel(i, SHADOW_TAPS, phi + 1.7) * filtR;',
      '    let d = textureSampleLevel(tShadow, sShadow, sc.xy + o, 0.0).r;',
      '    lit = lit + step(zr + dot(o, dz), d);',
      '  }',
      '  let e = min(sc.xy, 1.0 - sc.xy);',
      '  lit = mix(1.0, lit, smoothstep(0.0, 0.02, min(e.x, e.y)));',
      '  return lit / f32(SHADOW_TAPS);',
      '}',
    ].join('\n'),
    webgl1: [
      '// GLSL ES 1.00 fallback snippet (requires OES_standard_derivatives + WEBGL_depth_texture)',
      '#extension GL_OES_standard_derivatives : enable',
      'precision highp float;',
      '#define SHADOW_TAPS 16',
      '// ... uniforms: u_shadowMap, u_shadowMatrix, u_useShadow, u_shadowMapSize',
      '// ... constants: SL_FRUSTUM, SL_DEPTH, SL_SHADOW_BIAS, SL_SHADOW_RADIUS',
      'vec2 slVogel(int i, int n, float phi) {',
      '  float r = sqrt((float(i) + 0.5) / float(n));',
      '  float th = float(i) * 2.39996323 + phi;',
      '  return r * vec2(cos(th), sin(th));',
      '}',
      'float sceneShadow(vec3 worldPos) {',
      '  if (!u_useShadow) return 1.0;',
      '  vec4 sp = u_shadowMatrix * vec4(worldPos, 1.0);',
      '  vec3 sc = sp.xyz / sp.w * 0.5 + 0.5;',
      '  // ... frustum check + receiver-plane depth bias (dFdx/dFdy) -> zr, dz',
      '  vec2 texel = 1.0 / u_shadowMapSize;',
      '  float phi = slIGN(gl_FragCoord.xy) * 6.2831853;',
      '  vec2 searchR = (0.55 * SL_SHADOW_RADIUS) / SL_FRUSTUM;',
      '  float blk = 0.0, nb = 0.0;',
      '  for (int i = 0; i < 8; i++) {',
      '    vec2 o = slVogel(i, 8, phi) * searchR;',
      '    float d = texture2D(u_shadowMap, sc.xy + o).r;',
      '    float z = zr + dot(o, dz);',
      '    if (d < z) { blk += d; nb += 1.0; }',
      '  }',
      '  if (nb < 0.5) return 1.0;',
      '  float avg = blk / nb;',
      '  float distM = max(zr - avg, 0.0) * SL_DEPTH;',
      '  float penM = clamp(distM * 0.022 * SL_SHADOW_RADIUS, 0.012 * SL_SHADOW_RADIUS, 0.60 * SL_SHADOW_RADIUS);',
      '  vec2 filtR = max(vec2(penM) / SL_FRUSTUM, texel * 1.25);',
      '  float lit = 0.0;',
      '  for (int i = 0; i < SHADOW_TAPS; i++) {',
      '    vec2 o = slVogel(i, SHADOW_TAPS, phi + 1.7) * filtR;',
      '    float d = texture2D(u_shadowMap, sc.xy + o).r;',
      '    lit += step(zr + dot(o, dz), d);',
      '  }',
      '  vec2 e = min(sc.xy, 1.0 - sc.xy);',
      '  lit = mix(1.0, lit, smoothstep(0.0, 0.02, min(e.x, e.y)));',
      '  return lit / float(SHADOW_TAPS);',
      '}',
    ].join('\n'),
    note: '<strong>WebGL1 说明：</strong>PCSS 依赖三样 WebGL1 默认没有的能力：<code>dFdx/dFdy</code>（需要 <code>OES_standard_derivatives</code>）、深度纹理（<code>WEBGL_depth_texture</code>）和常量循环边界（用 <code>#define SHADOW_TAPS</code> 固定）。三者都可用时上面的 ES 1.00 版本可以工作；缺少导数扩展时，可以退回固定 bias + 3×3 PCF（不做 receiver plane bias 和 blocker search），缺少深度纹理时则把深度打包进 RGBA8 再解码。WGSL 用 <code>dpdx/dpdy</code> 对应 <code>dFdx/dFdy</code>，阴影贴图用 <code>texture_2d&lt;f32&gt;</code> + sampler 采样，片元坐标显式传进 <code>sceneShadow</code>。',
  };

  // ---------------------------------------------------------------------------
  // Demo 1 — Post-processing pass inspector (Canvas2D)
  // ---------------------------------------------------------------------------

  function initPassDemo(root) {
    var canvas = root.querySelector('#ch19-pass-canvas');
    var controlsEl = root.querySelector('#ch19-pass-controls');
    var readoutEl = root.querySelector('#ch19-pass-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var W = 240, H = 135;
    var hw = W >> 1, hh = H >> 1;
    var off = document.createElement('canvas');
    off.width = W; off.height = H;
    var offCtx = off.getContext('2d');
    var img = offCtx.createImageData(W, H);
    var hdr = new Float32Array(W * H * 3);
    var depth = new Float32Array(W * H);
    var aoMap = new Float32Array(W * H);
    var bright = new Float32Array(hw * hh * 3);
    var blurA = new Float32Array(hw * hh * 3);
    var blurB = new Float32Array(hw * hh * 3);

    var state = {
      ao: true, bloom: true, vignette: true, srgb: true,
      tonemap: 'aces', exposure: 1.0, threshold: 1.5, bloomStrength: 0.6, aoStrength: 0.7,
    };
    var stats = { maxLum: 0, bloomEnergy: 0, avgOut: 0 };

    function buildScene() {
      var sunX = 0.72, sunY = 0.30, sunR = 0.055;
      var horizon = 0.62;
      var pillars = [
        { x0: 0.16, x1: 0.22, top: 0.26, depth: 2.2 },
        { x0: 0.40, x1: 0.46, top: 0.34, depth: 2.8 },
        { x0: 0.56, x1: 0.62, top: 0.22, depth: 2.0 },
      ];
      var lamps = [
        { x: 0.19, y: 0.30, c: [0.4, 1.8, 2.6] },
        { x: 0.43, y: 0.38, c: [3.2, 1.9, 0.7] },
        { x: 0.59, y: 0.26, c: [2.8, 0.8, 0.4] },
      ];
      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          var u = (x + 0.5) / W, v = (y + 0.5) / H;
          var i = (y * W + x) * 3;
          var di = y * W + x;
          var r, g, b, d;
          if (v < horizon) {
            var t = v / horizon;
            r = 0.05 + 0.55 * Math.pow(t, 2.2);
            g = 0.08 + 0.30 * Math.pow(t, 2.0);
            b = 0.16 + 0.12 * Math.pow(t, 1.5);
            d = 1000;
            var dx = (u - sunX) * (W / H), dy = v - sunY;
            var dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < sunR) {
              r = 14.0; g = 9.5; b = 4.2;
            } else {
              var glow = Math.exp(-dist * 14.0) * 2.2;
              r += glow * 1.0; g += glow * 0.62; b += glow * 0.28;
            }
          } else {
            var gy = (v - horizon) / (1 - horizon);
            r = 0.035 + 0.02 * gy;
            g = 0.045 + 0.025 * gy;
            b = 0.065 + 0.035 * gy;
            d = 6.0 + gy * 30.0;
          }
          for (var p = 0; p < pillars.length; p++) {
            var pl = pillars[p];
            if (u >= pl.x0 && u <= pl.x1 && v >= pl.top && v <= horizon) {
              var side = (u - pl.x0) / (pl.x1 - pl.x0);
              var lit = 0.25 + 0.75 * side;
              r = 0.06 + 0.10 * lit;
              g = 0.075 + 0.12 * lit;
              b = 0.10 + 0.16 * lit;
              d = pl.depth;
            }
          }
          for (var l = 0; l < lamps.length; l++) {
            var lp = lamps[l];
            var ldx = (u - lp.x) * (W / H), ldy = v - lp.y;
            var ld = Math.sqrt(ldx * ldx + ldy * ldy);
            if (ld < 0.012) {
              r = lp.c[0]; g = lp.c[1]; b = lp.c[2];
              d = 1.5;
            } else if (ld < 0.05) {
              var fall = Math.exp(-ld * 90.0) * 0.8;
              r += lp.c[0] * fall; g += lp.c[1] * fall; b += lp.c[2] * fall;
            }
          }
          hdr[i] = r; hdr[i + 1] = g; hdr[i + 2] = b;
          depth[di] = d;
        }
      }
    }

    function computeAO() {
      var taps = 8;
      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          var di = y * W + x;
          var z0 = depth[di];
          if (z0 > 500) { aoMap[di] = 1; continue; }
          var occ = 0;
          for (var k = 0; k < taps; k++) {
            var a = (k + 0.5) / taps * Math.PI * 2 * 3;
            var rad = Math.sqrt((k + 0.5) / taps) * 7.0;
            var sx = Math.round(x + Math.cos(a) * rad);
            var sy = Math.round(y + Math.sin(a) * rad);
            if (sx < 0 || sx >= W || sy < 0 || sy >= H) continue;
            var z1 = depth[sy * W + sx];
            if (z1 < z0 - 0.35) {
              occ += Math.min(1, (z0 - z1) / 4.0) * (1 - rad / 9.0);
            }
          }
          aoMap[di] = Math.max(0, 1 - occ * 0.55);
        }
      }
      var tmp = new Float32Array(W * H);
      for (var yy = 0; yy < H; yy++) {
        for (var xx = 0; xx < W; xx++) {
          var s = 0, n = 0;
          for (var ox = -1; ox <= 1; ox++) {
            var px = xx + ox;
            if (px < 0 || px >= W) continue;
            s += aoMap[yy * W + px]; n++;
          }
          tmp[yy * W + xx] = s / n;
        }
      }
      for (var y2 = 0; y2 < H; y2++) {
        for (var x2 = 0; x2 < W; x2++) {
          var s2 = 0, n2 = 0;
          for (var oy = -1; oy <= 1; oy++) {
            var py = y2 + oy;
            if (py < 0 || py >= H) continue;
            s2 += tmp[py * W + x2]; n2++;
          }
          aoMap[y2 * W + x2] = s2 / n2;
        }
      }
    }

    function computeBloom(threshold) {
      for (var y = 0; y < hh; y++) {
        for (var x = 0; x < hw; x++) {
          var r = 0, g = 0, b = 0;
          for (var oy = 0; oy < 2; oy++) {
            for (var ox = 0; ox < 2; ox++) {
              var sx = x * 2 + ox, sy = y * 2 + oy;
              var i = (sy * W + sx) * 3;
              var cr = hdr[i], cg = hdr[i + 1], cb = hdr[i + 2];
              var lum = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
              if (lum > threshold) {
                var k = (lum - threshold) / lum;
                r += cr * k; g += cg * k; b += cb * k;
              }
            }
          }
          var bi = (y * hw + x) * 3;
          bright[bi] = r * 0.25; bright[bi + 1] = g * 0.25; bright[bi + 2] = b * 0.25;
        }
      }
      var kernel = [];
      var sigma = 2.2, sum = 0;
      for (var t = -4; t <= 4; t++) {
        var w = Math.exp(-(t * t) / (2 * sigma * sigma));
        kernel.push(w); sum += w;
      }
      for (var k2 = 0; k2 < kernel.length; k2++) kernel[k2] /= sum;
      for (var y2 = 0; y2 < hh; y2++) {
        for (var x2 = 0; x2 < hw; x2++) {
          var ar = 0, ag = 0, ab = 0;
          for (var kx = -4; kx <= 4; kx++) {
            var px = Math.min(hw - 1, Math.max(0, x2 + kx));
            var bi2 = (y2 * hw + px) * 3;
            var kw = kernel[kx + 4];
            ar += bright[bi2] * kw; ag += bright[bi2 + 1] * kw; ab += bright[bi2 + 2] * kw;
          }
          var ai = (y2 * hw + x2) * 3;
          blurA[ai] = ar; blurA[ai + 1] = ag; blurA[ai + 2] = ab;
        }
      }
      for (var y3 = 0; y3 < hh; y3++) {
        for (var x3 = 0; x3 < hw; x3++) {
          var br = 0, bg = 0, bb = 0;
          for (var ky = -4; ky <= 4; ky++) {
            var py = Math.min(hh - 1, Math.max(0, y3 + ky));
            var bi3 = (py * hw + x3) * 3;
            var kw2 = kernel[ky + 4];
            br += blurA[bi3] * kw2; bg += blurA[bi3 + 1] * kw2; bb += blurA[bi3 + 2] * kw2;
          }
          var bi4 = (y3 * hw + x3) * 3;
          blurB[bi4] = br; blurB[bi4 + 1] = bg; blurB[bi4 + 2] = bb;
        }
      }
    }

    function aces(c) {
      var inM = [
        [0.59719, 0.35458, 0.04823],
        [0.07600, 0.90834, 0.01566],
        [0.02840, 0.13383, 0.83777],
      ];
      var outM = [
        [1.60475, -0.53108, -0.07367],
        [-0.10208, 1.10813, -0.00605],
        [-0.00327, -0.07276, 1.07602],
      ];
      var v = [c[0] * 1.3, c[1] * 1.3, c[2] * 1.3];
      var m = [0, 0, 0];
      for (var r = 0; r < 3; r++) m[r] = inM[r][0] * v[0] + inM[r][1] * v[1] + inM[r][2] * v[2];
      for (var i = 0; i < 3; i++) {
        var x = m[i];
        var a = x * (x + 0.0245786) - 0.000090537;
        var b = x * (0.983729 * x + 0.4329510) + 0.238081;
        m[i] = a / b;
      }
      var o = [0, 0, 0];
      for (var r2 = 0; r2 < 3; r2++) o[r2] = outM[r2][0] * m[0] + outM[r2][1] * m[1] + outM[r2][2] * m[2];
      return [Math.min(1, Math.max(0, o[0])), Math.min(1, Math.max(0, o[1])), Math.min(1, Math.max(0, o[2]))];
    }

    function srgb(c) {
      return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(c, 0), 1 / 2.4) - 0.055;
    }

    function render() {
      computeBloom(state.threshold);
      var data = img.data;
      var maxLum = 0, bloomEnergy = 0, avgOut = 0;
      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          var di = y * W + x;
          var i = di * 3;
          var r = hdr[i], g = hdr[i + 1], b = hdr[i + 2];
          var lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          if (lum > maxLum) maxLum = lum;
          if (state.ao) {
            var a = 1 - (1 - aoMap[di]) * state.aoStrength;
            r *= a; g *= a; b *= a;
          }
          if (state.bloom) {
            var fx = (x + 0.5) * 0.5 - 0.5, fy = (y + 0.5) * 0.5 - 0.5;
            var x0 = Math.floor(fx), y0 = Math.floor(fy);
            var tx = fx - x0, ty = fy - y0;
            var x1 = Math.min(hw - 1, Math.max(0, x0 + 1));
            var y1 = Math.min(hh - 1, Math.max(0, y0 + 1));
            x0 = Math.min(hw - 1, Math.max(0, x0)); y0 = Math.min(hh - 1, Math.max(0, y0));
            var i00 = (y0 * hw + x0) * 3, i10 = (y0 * hw + x1) * 3;
            var i01 = (y1 * hw + x0) * 3, i11 = (y1 * hw + x1) * 3;
            var br = (blurB[i00] * (1 - tx) + blurB[i10] * tx) * (1 - ty) + (blurB[i01] * (1 - tx) + blurB[i11] * tx) * ty;
            var bg = (blurB[i00 + 1] * (1 - tx) + blurB[i10 + 1] * tx) * (1 - ty) + (blurB[i01 + 1] * (1 - tx) + blurB[i11 + 1] * tx) * ty;
            var bb = (blurB[i00 + 2] * (1 - tx) + blurB[i10 + 2] * tx) * (1 - ty) + (blurB[i01 + 2] * (1 - tx) + blurB[i11 + 2] * tx) * ty;
            r += br * state.bloomStrength; g += bg * state.bloomStrength; b += bb * state.bloomStrength;
            bloomEnergy += br + bg + bb;
          }
          r *= state.exposure; g *= state.exposure; b *= state.exposure;
          if (state.tonemap === 'aces') {
            var ac = aces([r, g, b]); r = ac[0]; g = ac[1]; b = ac[2];
          } else if (state.tonemap === 'reinhard') {
            r = r / (1 + r); g = g / (1 + g); b = b / (1 + b);
          } else {
            r = Math.min(1, r); g = Math.min(1, g); b = Math.min(1, b);
          }
          if (state.vignette) {
            var vx = (x + 0.5) / W - 0.5, vy = (y + 0.5) / H - 0.5;
            var r2 = (vx * vx + vy * vy) / 0.5;
            var vig = 1 - 0.45 * Math.min(1, Math.max(0, (r2 - 0.15) / 0.85));
            r *= vig; g *= vig; b *= vig;
          }
          if (state.srgb) { r = srgb(r); g = srgb(g); b = srgb(b); }
          var o = di * 4;
          data[o] = Math.round(Math.min(1, Math.max(0, r)) * 255);
          data[o + 1] = Math.round(Math.min(1, Math.max(0, g)) * 255);
          data[o + 2] = Math.round(Math.min(1, Math.max(0, b)) * 255);
          data[o + 3] = 255;
          avgOut += 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
      }
      offCtx.putImageData(img, 0, 0);
      stats.maxLum = maxLum;
      stats.bloomEnergy = bloomEnergy / (W * H);
      stats.avgOut = avgOut / (W * H);
      updateReadout();
    }

    function updateReadout() {
      var passes = 1 + (state.ao ? 1 : 0) + (state.bloom ? 1 : 0) + (state.tonemap !== 'linear' ? 1 : 0) + (state.vignette ? 1 : 0) + (state.srgb ? 1 : 0);
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">HDR 最大亮度</span><span class="v">' + T.fmt(stats.maxLum, 2) + '</span></span>' +
        '<span class="kv"><span class="k">Bloom 能量</span><span class="v">' + T.fmt(stats.bloomEnergy, 3) + '</span></span>' +
        '<span class="kv"><span class="k">输出平均亮度</span><span class="v">' + T.fmt(stats.avgOut, 3) + '</span></span>' +
        '<span class="kv"><span class="k">激活 Pass</span><span class="v good">' + passes + '</span></span>' +
        '<span class="kv"><span class="k">Tonemap</span><span class="v">' + state.tonemap + '</span></span>';
    }

    buildScene();
    computeAO();

    var view = T.canvas2d(canvas, function (ctx, w, h) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, 0, 0, w, h);
      var labels = ['HDR', 'AO', 'Bloom', 'Tonemap', 'sRGB', 'Vignette'];
      var active = [true, state.ao, state.bloom, state.tonemap !== 'linear', state.srgb, state.vignette];
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.textBaseline = 'middle';
      var x = 10;
      for (var i = 0; i < labels.length; i++) {
        var tw = ctx.measureText(labels[i]).width + 12;
        ctx.fillStyle = active[i] ? 'rgba(76,201,240,0.22)' : 'rgba(10,16,32,0.55)';
        ctx.fillRect(x, 8, tw, 18);
        ctx.fillStyle = active[i] ? '#eaf7ff' : '#5c6f91';
        ctx.fillText(labels[i], x + 6, 18);
        x += tw + 4;
      }
    }, { animate: false });

    T.controls(controlsEl, [
      { type: 'toggle', name: 'ao', label: 'SSAO', value: state.ao, onInput: function (v) { state.ao = v; render(); view.redraw(); } },
      { type: 'toggle', name: 'bloom', label: 'Bloom', value: state.bloom, onInput: function (v) { state.bloom = v; render(); view.redraw(); } },
      { type: 'toggle', name: 'vignette', label: 'Vignette', value: state.vignette, onInput: function (v) { state.vignette = v; render(); view.redraw(); } },
      { type: 'toggle', name: 'srgb', label: 'sRGB 编码', value: state.srgb, onInput: function (v) { state.srgb = v; render(); view.redraw(); } },
      { type: 'select', name: 'tonemap', label: 'Tonemap', value: state.tonemap, options: [
        { value: 'linear', label: 'Linear clamp' },
        { value: 'reinhard', label: 'Reinhard' },
        { value: 'aces', label: 'ACES (Hill)' },
      ], onInput: function (v) { state.tonemap = v; render(); view.redraw(); } },
      { type: 'slider', name: 'exposure', label: '曝光', min: 0.2, max: 3, step: 0.05, value: state.exposure, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.exposure = v; render(); view.redraw(); } },
      { type: 'slider', name: 'threshold', label: 'Bloom 阈值', min: 0.5, max: 6, step: 0.1, value: state.threshold, format: function (v) { return T.fmt(v, 1); }, onInput: function (v) { state.threshold = v; render(); view.redraw(); } },
      { type: 'slider', name: 'bloomStrength', label: 'Bloom 强度', min: 0, max: 1.5, step: 0.05, value: state.bloomStrength, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.bloomStrength = v; render(); view.redraw(); } },
      { type: 'slider', name: 'aoStrength', label: 'AO 强度', min: 0, max: 1, step: 0.05, value: state.aoStrength, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.aoStrength = v; render(); view.redraw(); } },
    ]);

    render();
    view.redraw();
  }

  // ---------------------------------------------------------------------------
  // Demo 2 — Volumetric light raymarch (Canvas2D)
  // ---------------------------------------------------------------------------

  function initVolDemo(root) {
    var canvas = root.querySelector('#ch19-vol-canvas');
    var controlsEl = root.querySelector('#ch19-vol-controls');
    var readoutEl = root.querySelector('#ch19-vol-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var state = { steps: 12, sigma: 0.006, g: 0.55, maxDist: 140, angle: 8, jitter: true, showSamples: true };
    var stats = { T: 1, acc: 0, mu: 0, ph: 0, maxD: 0 };

    var GROUND = 45;
    var SUN = { x: 150, y: -70 };
    var WALLS = [
      { x0: 70, x1: 74, y0: -60, y1: -25 },
      { x0: 70, x1: 74, y0: -15, y1: 5 },
      { x0: 70, x1: 74, y0: 15, y1: 60 },
      { x0: 105, x1: 108, y0: -60, y1: -10 },
      { x0: 105, x1: 108, y0: 0, y1: 60 },
    ];

    function segRect(x0, y0, x1, y1, r) {
      var dx = x1 - x0, dy = y1 - y0;
      var tmin = 0, tmax = 1;
      var p = [-dx, dx, -dy, dy];
      var q = [x0 - r.x0, r.x1 - x0, y0 - r.y0, r.y1 - y0];
      for (var i = 0; i < 4; i++) {
        if (Math.abs(p[i]) < 1e-9) {
          if (q[i] < 0) return false;
        } else {
          var t = q[i] / p[i];
          if (p[i] < 0) { if (t > tmax) return false; if (t > tmin) tmin = t; }
          else { if (t < tmin) return false; if (t < tmax) tmax = t; }
        }
      }
      return tmax >= tmin;
    }

    function lit(px, py) {
      for (var i = 0; i < WALLS.length; i++) {
        if (segRect(px, py, SUN.x, SUN.y, WALLS[i])) return 0;
      }
      return 1;
    }

    function shape(h) { return 0.30 + 0.70 * Math.exp(-Math.max(h, 0) / 5.5); }
    function hg(mu, g) {
      var g2 = g * g;
      return (1 - g2) / (12.566371 * Math.pow(Math.max(1 + g2 - 2 * g * mu, 1e-4), 1.5));
    }
    function smoothstep(a, b, x) {
      var t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    }

    function computeRay() {
      var ang = state.angle * Math.PI / 180;
      var rd = { x: Math.cos(ang), y: Math.sin(ang) };
      var sl = Math.sqrt(SUN.x * SUN.x + SUN.y * SUN.y);
      var sunDir = { x: SUN.x / sl, y: SUN.y / sl };
      var mu = rd.x * sunDir.x + rd.y * sunDir.y;
      var ph = Math.min(hg(mu, state.g) * 0.55 + hg(mu, 0.25) * 0.45, 1.15);
      var maxD = state.maxDist;
      if (rd.y > 1e-4) {
        var tg = GROUND / rd.y;
        if (tg > 0) maxD = Math.min(maxD, tg);
      }
      var steps = Math.max(2, Math.round(state.steps));
      var acc = 0, T = 1, tPrev = 0;
      var samples = [];
      for (var i = 0; i < steps; i++) {
        var f = (i + 1) / steps;
        var t1 = maxD * f * (0.35 + 0.65 * f);
        var ds = t1 - tPrev;
        var jj = state.jitter ? ((i * 0.61803398875) % 1) : 0.5;
        var t = tPrev + ds * jj;
        var px = rd.x * t, py = rd.y * t;
        var sh = lit(px, py);
        var ext = state.sigma * shape(GROUND - py);
        var Ti = Math.exp(-ext * ds);
        var nearW = 2.3 + (0.55 - 2.3) * smoothstep(4, 85, t);
        var src = ph * sh * nearW + 0.12 * (0.4 + 0.6 * sh);
        var contrib = T * src * (1 - Ti);
        acc += contrib;
        T *= Ti;
        samples.push({ t: t, x: px, y: py, contrib: contrib, T: T, sh: sh });
        tPrev = t1;
      }
      stats.T = T; stats.acc = acc; stats.mu = mu; stats.ph = ph; stats.maxD = maxD;
      return { rd: rd, samples: samples, maxD: maxD };
    }

    function draw(ctx, w, h) {
      var ray = computeRay();
      var scale = w / 200;
      var camX = 0.08 * w, camY = 0.55 * h;
      function sx(wx) { return camX + wx * scale; }
      function sy(wy) { return camY + wy * scale; }

      var bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#0a1224');
      bg.addColorStop(1, '#060a14');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Coarse 2D light field: shafts through the slits.
      var gw = 96, gh = 54;
      var cellW = w / gw, cellH = h / gh;
      for (var gy = 0; gy < gh; gy++) {
        for (var gx = 0; gx < gw; gx++) {
          var wx = ((gx + 0.5) * cellW - camX) / scale;
          var wy = ((gy + 0.5) * cellH - camY) / scale;
          if (wy > GROUND) continue;
          if (!lit(wx, wy)) continue;
          var dens = shape(GROUND - wy);
          var distSun = Math.sqrt((wx - SUN.x) * (wx - SUN.x) + (wy - SUN.y) * (wy - SUN.y));
          var glow = dens * (0.35 + 0.65 * Math.exp(-distSun / 90));
          ctx.fillStyle = 'rgba(255,183,3,' + (glow * 0.16).toFixed(3) + ')';
          ctx.fillRect(gx * cellW, gy * cellH, cellW + 0.5, cellH + 0.5);
        }
      }

      ctx.strokeStyle = 'rgba(76,201,240,0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, sy(GROUND));
      ctx.lineTo(w, sy(GROUND));
      ctx.stroke();

      for (var i = 0; i < WALLS.length; i++) {
        var r = WALLS[i];
        ctx.fillStyle = 'rgba(147,164,195,0.22)';
        ctx.strokeStyle = 'rgba(147,164,195,0.55)';
        ctx.lineWidth = 1;
        var rx = sx(r.x0), ry = sy(r.y0), rw = (r.x1 - r.x0) * scale, rh = (r.y1 - r.y0) * scale;
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeRect(rx, ry, rw, rh);
      }

      var sunPx = sx(SUN.x), sunPy = sy(SUN.y);
      var sg = ctx.createRadialGradient(sunPx, sunPy, 0, sunPx, sunPy, 46);
      sg.addColorStop(0, 'rgba(255,220,140,0.95)');
      sg.addColorStop(0.25, 'rgba(255,183,3,0.55)');
      sg.addColorStop(1, 'rgba(255,183,3,0)');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(sunPx, sunPy, 46, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#4cc9f0';
      ctx.beginPath();
      ctx.arc(camX, camY, 5, 0, Math.PI * 2);
      ctx.fill();

      var endX = sx(ray.rd.x * ray.maxD), endY = sy(ray.rd.y * ray.maxD);
      ctx.strokeStyle = 'rgba(76,201,240,0.75)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(camX, camY);
      ctx.lineTo(endX, endY);
      ctx.stroke();

      if (state.showSamples) {
        for (var s = 0; s < ray.samples.length; s++) {
          var sm = ray.samples[s];
          var px = sx(sm.x), py = sy(sm.y);
          var a = Math.min(1, 0.25 + sm.contrib * 6);
          ctx.fillStyle = sm.sh > 0.5 ? 'rgba(255,183,3,' + a.toFixed(3) + ')' : 'rgba(124,92,255,' + a.toFixed(3) + ')';
          ctx.beginPath();
          ctx.arc(px, py, 2.2 + Math.min(4, sm.contrib * 18), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Transmittance graph.
      var gx0 = 14, gy0 = h - 58, gw2 = Math.min(220, w * 0.42), gh2 = 42;
      ctx.fillStyle = 'rgba(6,10,20,0.72)';
      ctx.fillRect(gx0, gy0, gw2, gh2);
      ctx.strokeStyle = 'rgba(147,164,195,0.25)';
      ctx.strokeRect(gx0, gy0, gw2, gh2);
      ctx.strokeStyle = '#3ddc97';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(gx0 + 4, gy0 + gh2 - 4);
      for (var k = 0; k < ray.samples.length; k++) {
        var sm2 = ray.samples[k];
        var tx = gx0 + (sm2.t / Math.max(ray.maxD, 1e-3)) * (gw2 - 8) + 4;
        var ty = gy0 + gh2 - 4 - sm2.T * (gh2 - 10);
        ctx.lineTo(tx, ty);
      }
      ctx.stroke();
      ctx.fillStyle = '#93a4c3';
      ctx.font = '9px ui-monospace, Menlo, monospace';
      ctx.fillText('T(t)', gx0 + 4, gy0 + 11);

      ctx.fillStyle = '#93a4c3';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText('steps = ' + Math.round(state.steps) + ' · σ = ' + T.fmt(state.sigma, 4) + ' · g = ' + T.fmt(state.g, 2), 12, 18);
      ctx.fillStyle = '#cfe0fb';
      ctx.fillText('T = ' + T.fmt(stats.T, 3) + ' · L = ' + T.fmt(stats.acc, 3), 12, 34);
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">步数</span><span class="v">' + Math.round(state.steps) + '</span></span>' +
        '<span class="kv"><span class="k">透射率 T</span><span class="v">' + T.fmt(stats.T, 3) + '</span></span>' +
        '<span class="kv"><span class="k">累积散射 L</span><span class="v">' + T.fmt(stats.acc, 3) + '</span></span>' +
        '<span class="kv"><span class="k">相位 p(μ,g)</span><span class="v">' + T.fmt(stats.ph, 3) + '</span></span>' +
        '<span class="kv"><span class="k">μ = dot(rd, sunDir)</span><span class="v">' + T.fmt(stats.mu, 3) + '</span></span>' +
        '<span class="kv"><span class="k">maxD</span><span class="v">' + T.fmt(stats.maxD, 1) + '</span></span>';
    }

    var view = T.canvas2d(canvas, function (ctx, w, h) {
      draw(ctx, w, h);
      updateReadout();
    }, { animate: false });

    T.controls(controlsEl, [
      { type: 'slider', name: 'steps', label: '步数 VOL_STEPS', min: 4, max: 32, step: 1, value: state.steps, format: function (v) { return String(Math.round(v)); }, onInput: function (v) { state.steps = v; view.redraw(); } },
      { type: 'slider', name: 'sigma', label: '消光系数 σ', min: 0.001, max: 0.02, step: 0.0005, value: state.sigma, format: function (v) { return T.fmt(v, 4); }, onInput: function (v) { state.sigma = v; view.redraw(); } },
      { type: 'slider', name: 'g', label: '相位各向异性 g', min: 0, max: 0.9, step: 0.05, value: state.g, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.g = v; view.redraw(); } },
      { type: 'slider', name: 'maxDist', label: '最大距离 maxD', min: 40, max: 170, step: 5, value: state.maxDist, format: function (v) { return String(Math.round(v)); }, onInput: function (v) { state.maxDist = v; view.redraw(); } },
      { type: 'slider', name: 'angle', label: '射线角度 (°)', min: -20, max: 20, step: 1, value: state.angle, format: function (v) { return String(Math.round(v)); }, onInput: function (v) { state.angle = v; view.redraw(); } },
      { type: 'toggle', name: 'jitter', label: '抖动采样', value: state.jitter, onInput: function (v) { state.jitter = v; view.redraw(); } },
      { type: 'toggle', name: 'showSamples', label: '显示采样点', value: state.showSamples, onInput: function (v) { state.showSamples = v; view.redraw(); } },
    ]);

    view.redraw();
  }

  // ---------------------------------------------------------------------------
  // Demo 3 — Shadow PCF / PCSS (Canvas2D)
  // ---------------------------------------------------------------------------

  function initShadowDemo(root) {
    var canvas = root.querySelector('#ch19-shadow-canvas');
    var controlsEl = root.querySelector('#ch19-shadow-controls');
    var readoutEl = root.querySelector('#ch19-shadow-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var state = { pcss: true, bias: 0.004, filter: 0.05, lightSize: 0.05, probe: 0.44, showRays: true };
    var stats = { lit: 1, penumbra: 0, acne: 0, blocker: 0 };

    var SM_N = 256;
    var smDepth = new Float32Array(SM_N);

    function geom(w, h) {
      return {
        lx: 0.12 * w, ly: 0.10 * h,
        groundY: 0.80 * h,
        occ: { x0: 0.30 * w, x1: 0.42 * w, y0: 0.42 * h, y1: 0.50 * h },
        rLight: state.lightSize * w,
      };
    }

    function segRect(x0, y0, x1, y1, r) {
      var dx = x1 - x0, dy = y1 - y0;
      var tmin = 0, tmax = 1;
      var p = [-dx, dx, -dy, dy];
      var q = [x0 - r.x0, r.x1 - x0, y0 - r.y0, r.y1 - y0];
      for (var i = 0; i < 4; i++) {
        if (Math.abs(p[i]) < 1e-9) {
          if (q[i] < 0) return -1;
        } else {
          var t = q[i] / p[i];
          if (p[i] < 0) { if (t > tmax) return -1; if (t > tmin) tmin = t; }
          else { if (t < tmin) return -1; if (t < tmax) tmax = t; }
        }
      }
      return tmax >= tmin ? tmin : -1;
    }

    function buildShadowMap(w, h) {
      var g = geom(w, h);
      var maxDist = Math.sqrt((w - g.lx) * (w - g.lx) + (g.groundY - g.ly) * (g.groundY - g.ly));
      for (var i = 0; i < SM_N; i++) {
        var x = (i + 0.5) / SM_N * w;
        var dx = x - g.lx, dy = g.groundY - g.ly;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var t = segRect(g.lx, g.ly, x, g.groundY, g.occ);
        var d = t >= 0 ? t * dist : dist;
        var norm = d / maxDist;
        smDepth[i] = Math.floor(norm * 255) / 255;
      }
      return maxDist;
    }

    function sampleSM(texel) {
      var i = Math.min(SM_N - 1, Math.max(0, Math.round(texel)));
      return smDepth[i];
    }

    function vogel(i, n, phi) {
      var r = Math.sqrt((i + 0.5) / n);
      var th = i * 2.39996323 + phi;
      return [r * Math.cos(th), r * Math.sin(th)];
    }

    function shadowAt(x, w, h, g, maxDist) {
      var dx = x - g.lx, dy = g.groundY - g.ly;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var recv = dist / maxDist;
      var texel = x / w * SM_N;
      var bias = state.bias;
      var phi = (x * 0.61803398875) % 1 * Math.PI * 2;
      // Receiver-plane depth slope: d(recv)/d(texel), the 1D analogue of Saltline's dz.
      var slope = (x - g.lx) / (Math.max(dist, 1e-3) * maxDist) * (w / SM_N);
      var radiusTexels;
      var blocker = 0;
      if (state.pcss) {
        var searchR = 14;
        var blk = 0, nb = 0;
        for (var i = 0; i < 8; i++) {
          var o = vogel(i, 8, phi);
          var d = sampleSM(texel + o[0] * searchR);
          if (d < recv + slope * o[0] * searchR - bias) { blk += d; nb++; }
        }
        if (nb === 0) return { lit: 1, penumbra: 0, blocker: 0 };
        var avg = blk / nb;
        blocker = (recv - avg) * maxDist;
        // Penumbra width = (d_receiver - d_blocker) * lightSize / d_blocker.
        var penPx = (recv - avg) * maxDist * (g.rLight / Math.max(avg * maxDist, 1));
        radiusTexels = Math.max(1, Math.min(40, penPx / w * SM_N));
      } else {
        radiusTexels = Math.max(1, state.filter * SM_N);
      }
      var taps = 16;
      var lit = 0;
      for (var k = 0; k < taps; k++) {
        var o2 = vogel(k, taps, phi + 1.7);
        var d2 = sampleSM(texel + o2[0] * radiusTexels);
        if (d2 + bias >= recv + slope * o2[0] * radiusTexels) lit++;
      }
      return { lit: lit / taps, penumbra: radiusTexels / SM_N * w, blocker: blocker };
    }

    function trueShadowAt(x, w, h, g) {
      var taps = 16;
      var lit = 0;
      for (var i = 0; i < taps; i++) {
        var o = vogel(i, taps, 0.7);
        var lx = g.lx + o[0] * g.rLight;
        var ly = g.ly + o[1] * g.rLight;
        if (segRect(x, g.groundY, lx, ly, g.occ) < 0) lit++;
      }
      return lit / taps;
    }

    function draw(ctx, w, h) {
      var g = geom(w, h);
      var maxDist = buildShadowMap(w, h);

      var bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#0a1224');
      bg.addColorStop(1, '#060a14');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      var lg = ctx.createRadialGradient(g.lx, g.ly, 0, g.lx, g.ly, Math.max(8, g.rLight * 1.6));
      lg.addColorStop(0, 'rgba(255,220,140,0.95)');
      lg.addColorStop(0.4, 'rgba(255,183,3,0.45)');
      lg.addColorStop(1, 'rgba(255,183,3,0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(g.lx, g.ly, Math.max(8, g.rLight * 1.6), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,183,3,0.8)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(g.lx, g.ly, Math.max(2, g.rLight), 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(147,164,195,0.25)';
      ctx.strokeStyle = 'rgba(147,164,195,0.7)';
      ctx.lineWidth = 1;
      ctx.fillRect(g.occ.x0, g.occ.y0, g.occ.x1 - g.occ.x0, g.occ.y1 - g.occ.y0);
      ctx.strokeRect(g.occ.x0, g.occ.y0, g.occ.x1 - g.occ.x0, g.occ.y1 - g.occ.y0);

      var stripH = 18;
      var yTrue = g.groundY - stripH - 4;
      var yCalc = g.groundY + 4;
      var trueArr = new Float32Array(w);
      for (var tx = 0; tx < w; tx++) trueArr[tx] = trueShadowAt(tx, w, h, g);
      var acneCount = 0, litCount = 0;
      for (var x = 0; x < w; x++) {
        var t = trueArr[x];
        var c = shadowAt(x, w, h, g, maxDist).lit;
        var farFromEdge = x >= 30 && x < w - 30 && trueArr[x - 30] > 0.99 && trueArr[x + 30] > 0.99;
        if (farFromEdge) {
          litCount++;
          if (c < 0.95) acneCount++;
        }
        var tr = Math.round(40 + 200 * t), tg = Math.round(30 + 150 * t), tb = Math.round(20 + 60 * t);
        ctx.fillStyle = 'rgb(' + tr + ',' + tg + ',' + tb + ')';
        ctx.fillRect(x, yTrue, 1, stripH);
        var cr = Math.round(40 + 200 * c), cg = Math.round(30 + 150 * c), cb = Math.round(20 + 60 * c);
        ctx.fillStyle = 'rgb(' + cr + ',' + cg + ',' + cb + ')';
        ctx.fillRect(x, yCalc, 1, stripH);
      }
      stats.acne = litCount > 0 ? acneCount / litCount : 0;

      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('真实面光源（参考）', 10, yTrue - 4);
      ctx.fillText(state.pcss ? 'PCSS（blocker search + 可变半径 PCF）' : 'PCF（固定半径）', 10, yCalc + stripH + 12);

      var probeX = state.probe * w;
      var probeRes = shadowAt(probeX, w, h, g, maxDist);
      stats.lit = probeRes.lit;
      stats.penumbra = probeRes.penumbra;
      stats.blocker = probeRes.blocker;
      if (state.showRays) {
        var taps = 16;
        for (var i = 0; i < taps; i++) {
          var o = vogel(i, taps, 0.7);
          var lx = g.lx + o[0] * g.rLight;
          var ly = g.ly + o[1] * g.rLight;
          var blocked = segRect(probeX, g.groundY, lx, ly, g.occ) >= 0;
          ctx.strokeStyle = blocked ? 'rgba(255,107,107,0.35)' : 'rgba(61,220,151,0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(probeX, g.groundY);
          ctx.lineTo(lx, ly);
          ctx.stroke();
        }
      }
      ctx.fillStyle = '#4cc9f0';
      ctx.beginPath();
      ctx.arc(probeX, g.groundY, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#cfe0fb';
      ctx.fillText('probe lit = ' + T.fmt(probeRes.lit, 2), Math.min(w - 120, probeX + 8), g.groundY - 8);
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">模式</span><span class="v">' + (state.pcss ? 'PCSS' : 'PCF') + '</span></span>' +
        '<span class="kv"><span class="k">probe 受光</span><span class="v">' + T.fmt(stats.lit, 2) + '</span></span>' +
        '<span class="kv"><span class="k">半影宽度</span><span class="v">' + T.fmt(stats.penumbra, 1) + ' px</span></span>' +
        '<span class="kv"><span class="k">blocker 距离</span><span class="v">' + T.fmt(stats.blocker, 1) + ' px</span></span>' +
        '<span class="kv"><span class="k">acne 比例</span><span class="v ' + (stats.acne > 0.02 ? 'warn' : 'good') + '">' + T.fmt(stats.acne * 100, 1) + '%</span></span>' +
        '<span class="kv"><span class="k">bias</span><span class="v">' + T.fmt(state.bias, 3) + '</span></span>';
    }

    var view = T.canvas2d(canvas, function (ctx, w, h) {
      draw(ctx, w, h);
      updateReadout();
    }, { animate: false });

    T.controls(controlsEl, [
      { type: 'toggle', name: 'pcss', label: 'PCSS（可变半径）', value: state.pcss, onInput: function (v) { state.pcss = v; view.redraw(); } },
      { type: 'slider', name: 'bias', label: '深度 bias', min: 0, max: 0.12, step: 0.002, value: state.bias, format: function (v) { return T.fmt(v, 3); }, onInput: function (v) { state.bias = v; view.redraw(); } },
      { type: 'slider', name: 'filter', label: 'PCF 半径', min: 0.01, max: 0.12, step: 0.005, value: state.filter, format: function (v) { return T.fmt(v, 3); }, onInput: function (v) { state.filter = v; view.redraw(); } },
      { type: 'slider', name: 'lightSize', label: '光源半径', min: 0, max: 0.12, step: 0.005, value: state.lightSize, format: function (v) { return T.fmt(v, 3); }, onInput: function (v) { state.lightSize = v; view.redraw(); } },
      { type: 'slider', name: 'probe', label: '探针位置 x', min: 0.1, max: 0.9, step: 0.01, value: state.probe, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.probe = v; view.redraw(); } },
      { type: 'toggle', name: 'showRays', label: '显示采样光线', value: state.showRays, onInput: function (v) { state.showRays = v; view.redraw(); } },
    ]);

    view.redraw();
  }

  // ---------------------------------------------------------------------------
  // Demo 4 — Tonemap curve comparison (Canvas2D)
  // ---------------------------------------------------------------------------

  function initTonemapDemo(root) {
    var canvas = root.querySelector('#ch19-tonemap-canvas');
    var controlsEl = root.querySelector('#ch19-tonemap-controls');
    var readoutEl = root.querySelector('#ch19-tonemap-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var state = { exposure: 1.0, input: 2.0, srgb: true, agx: true };
    var stats = { lin: 0, rein: 0, aces: 0, mix: 0 };

    function rrtodt(x) {
      var a = x * (x + 0.0245786) - 0.000090537;
      var b = x * (0.983729 * x + 0.4329510) + 0.238081;
      return a / b;
    }
    function acesGray(x) {
      var inM = [
        [0.59719, 0.35458, 0.04823],
        [0.07600, 0.90834, 0.01566],
        [0.02840, 0.13383, 0.83777],
      ];
      var outM = [
        [1.60475, -0.53108, -0.07367],
        [-0.10208, 1.10813, -0.00605],
        [-0.00327, -0.07276, 1.07602],
      ];
      var v = x * 1.3;
      var m = [0, 0, 0];
      for (var r = 0; r < 3; r++) m[r] = (inM[r][0] + inM[r][1] + inM[r][2]) * v;
      for (var i = 0; i < 3; i++) m[i] = rrtodt(m[i]);
      var o = [0, 0, 0];
      for (var r2 = 0; r2 < 3; r2++) o[r2] = outM[r2][0] * m[0] + outM[r2][1] * m[1] + outM[r2][2] * m[2];
      var lum = 0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2];
      return Math.min(1, Math.max(0, lum));
    }
    function agxLinear(x) {
      var inset = [
        [0.856627153315983, 0.0951212405381588, 0.0482516061458583],
        [0.137318972929847, 0.761241990602591, 0.101439036467562],
        [0.11189821299995, 0.0767994186031903, 0.811302368396859],
      ];
      var outset = [
        [1.1271005818144368, -0.11060664309660323, -0.016493938717834573],
        [-0.1413297634984383, 1.157823702216272, -0.016493938717834257],
        [-0.14132976349843826, -0.11060664309660294, 1.2519364065950405],
      ];
      var srgbTo2020 = [
        [0.6274, 0.3293, 0.0433],
        [0.0691, 0.9195, 0.0113],
        [0.0164, 0.0880, 0.8956],
      ];
      var rec2020ToSrgb = [
        [1.6605, -0.5876, -0.0728],
        [-0.1246, 1.1329, -0.0083],
        [-0.0182, -0.1006, 1.1187],
      ];
      var t = [0, 0, 0];
      for (var r = 0; r < 3; r++) t[r] = (srgbTo2020[r][0] + srgbTo2020[r][1] + srgbTo2020[r][2]) * x;
      var m = [0, 0, 0];
      for (var r2 = 0; r2 < 3; r2++) m[r2] = inset[r2][0] * t[0] + inset[r2][1] * t[1] + inset[r2][2] * t[2];
      var minEv = -12.47393, maxEv = 4.026069;
      for (var i = 0; i < 3; i++) {
        var v = Math.min(1, Math.max(0, (Math.log2(Math.max(m[i], 1e-10)) - minEv) / (maxEv - minEv)));
        var x2 = v * v, x4 = x2 * x2;
        m[i] = 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + 0.4298 * x2 + 0.1191 * v - 0.00232;
      }
      var l = 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
      for (var j = 0; j < 3; j++) {
        m[j] = Math.pow(Math.max(m[j], 0), 1.18);
        m[j] = l + (m[j] - l) * 1.22;
      }
      var o = [0, 0, 0];
      for (var r3 = 0; r3 < 3; r3++) o[r3] = outset[r3][0] * m[0] + outset[r3][1] * m[1] + outset[r3][2] * m[2];
      var s = [0, 0, 0];
      for (var r4 = 0; r4 < 3; r4++) s[r4] = rec2020ToSrgb[r4][0] * o[0] + rec2020ToSrgb[r4][1] * o[1] + rec2020ToSrgb[r4][2] * o[2];
      var lum = 0.2126 * Math.min(1, Math.max(0, s[0])) + 0.7152 * Math.min(1, Math.max(0, s[1])) + 0.0722 * Math.min(1, Math.max(0, s[2]));
      return Math.min(1, Math.max(0, lum));
    }
    function srgb(c) {
      return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(c, 0), 1 / 2.4) - 0.055;
    }
    function curve(kind, x) {
      var v = x * state.exposure;
      var out;
      if (kind === 'linear') out = Math.min(1, v);
      else if (kind === 'reinhard') out = v / (1 + v);
      else if (kind === 'aces') out = acesGray(v);
      else out = state.agx ? (acesGray(v) * 0.75 + agxLinear(v) * 0.25) : acesGray(v);
      return state.srgb ? srgb(out) : out;
    }

    var CURVES = [
      { key: 'linear', color: '#93a4c3', label: 'Linear clamp' },
      { key: 'reinhard', color: '#4cc9f0', label: 'Reinhard' },
      { key: 'aces', color: '#ffb703', label: 'ACES (Hill)' },
      { key: 'mix', color: '#3ddc97', label: 'ACES/AgX mix' },
    ];

    function draw(ctx, w, h) {
      var padL = 46, padR = 16, padT = 26, padB = 34;
      var pw = Math.max(10, w - padL - padR), ph = Math.max(10, h - padT - padB);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = 'rgba(147,164,195,0.14)';
      ctx.lineWidth = 1;
      ctx.font = '9px ui-monospace, Menlo, monospace';
      ctx.fillStyle = '#6b7c9c';
      for (var i = 0; i <= 4; i++) {
        var gy = padT + ph * (i / 4);
        ctx.beginPath();
        ctx.moveTo(padL, gy);
        ctx.lineTo(padL + pw, gy);
        ctx.stroke();
        ctx.fillText(T.fmt(1 - i / 4, 2), 8, gy + 3);
      }
      for (var j = 0; j <= 4; j++) {
        var gx = padL + pw * (j / 4);
        ctx.beginPath();
        ctx.moveTo(gx, padT);
        ctx.lineTo(gx, padT + ph);
        ctx.stroke();
        ctx.fillText(String(j * 2), gx - 4, padT + ph + 14);
      }
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('输入亮度 L（线性 HDR）', padL + pw / 2 - 60, h - 6);
      ctx.save();
      ctx.translate(12, padT + ph / 2 + 30);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText('输出', 0, 0);
      ctx.restore();

      for (var c = 0; c < CURVES.length; c++) {
        var cv = CURVES[c];
        ctx.strokeStyle = cv.color;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        for (var s = 0; s <= 160; s++) {
          var x = s / 160 * 8;
          var y = curve(cv.key, x);
          var px = padL + (x / 8) * pw;
          var py = padT + ph - y * ph;
          if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // Marker at the selected input.
      var mx = padL + (state.input / 8) * pw;
      ctx.strokeStyle = 'rgba(232,238,251,0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(mx, padT);
      ctx.lineTo(mx, padT + ph);
      ctx.stroke();
      ctx.setLineDash([]);
      stats.lin = curve('linear', state.input);
      stats.rein = curve('reinhard', state.input);
      stats.aces = curve('aces', state.input);
      stats.mix = curve('mix', state.input);
      var vals = [stats.lin, stats.rein, stats.aces, stats.mix];
      for (var d = 0; d < CURVES.length; d++) {
        var dy = padT + ph - vals[d] * ph;
        ctx.fillStyle = CURVES[d].color;
        ctx.beginPath();
        ctx.arc(mx, dy, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Legend.
      var lx = padL;
      for (var k = 0; k < CURVES.length; k++) {
        ctx.fillStyle = CURVES[k].color;
        ctx.fillRect(lx, 10, 10, 3);
        ctx.fillStyle = '#cfe0fb';
        ctx.fillText(CURVES[k].label, lx + 14, 14);
        lx += ctx.measureText(CURVES[k].label).width + 30;
      }
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">输入 L</span><span class="v">' + T.fmt(state.input, 2) + '</span></span>' +
        '<span class="kv"><span class="k">曝光后</span><span class="v">' + T.fmt(state.input * state.exposure, 2) + '</span></span>' +
        '<span class="kv"><span class="k">Linear</span><span class="v">' + T.fmt(stats.lin, 3) + '</span></span>' +
        '<span class="kv"><span class="k">Reinhard</span><span class="v">' + T.fmt(stats.rein, 3) + '</span></span>' +
        '<span class="kv"><span class="k">ACES</span><span class="v">' + T.fmt(stats.aces, 3) + '</span></span>' +
        '<span class="kv"><span class="k">ACES/AgX mix</span><span class="v">' + T.fmt(stats.mix, 3) + '</span></span>';
    }

    var view = T.canvas2d(canvas, function (ctx, w, h) {
      draw(ctx, w, h);
      updateReadout();
    }, { animate: false });

    T.controls(controlsEl, [
      { type: 'slider', name: 'exposure', label: '曝光', min: 0.1, max: 4, step: 0.05, value: state.exposure, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.exposure = v; view.redraw(); } },
      { type: 'slider', name: 'input', label: '输入亮度 L', min: 0, max: 8, step: 0.1, value: state.input, format: function (v) { return T.fmt(v, 1); }, onInput: function (v) { state.input = v; view.redraw(); } },
      { type: 'toggle', name: 'srgb', label: 'sRGB 编码', value: state.srgb, onInput: function (v) { state.srgb = v; view.redraw(); } },
      { type: 'toggle', name: 'agx', label: 'AgX 混合 (25%)', value: state.agx, onInput: function (v) { state.agx = v; view.redraw(); } },
    ]);

    view.redraw();
  }

  // ---------------------------------------------------------------------------
  // Demo 5 — Bloom down/up pyramid step-through (Canvas2D)
  // ---------------------------------------------------------------------------

  function initBloomDemo(root) {
    var canvas = root.querySelector('#ch19-bloom-canvas');
    var controlsEl = root.querySelector('#ch19-bloom-controls');
    var readoutEl = root.querySelector('#ch19-bloom-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var W = 160, H = 90;
    var state = { playing: true, step: 0, mix: 0.62, strength: 0.6, exposure: 1.0, karis: true };
    var stats = { label: '', res: '', energy: 0, steps: 0 };
    var scene = new Float32Array(W * H * 3);
    var steps = [];
    var ctl = null;
    var acc = 0;

    function buildScene() {
      var sunX = 0.72, sunY = 0.30, sunR = 0.055, horizon = 0.62;
      var pillars = [
        { x0: 0.16, x1: 0.22, top: 0.26 },
        { x0: 0.40, x1: 0.46, top: 0.34 },
        { x0: 0.56, x1: 0.62, top: 0.22 },
      ];
      var lamps = [
        { x: 0.19, y: 0.30, c: [0.4, 1.8, 2.6] },
        { x: 0.43, y: 0.38, c: [3.2, 1.9, 0.7] },
        { x: 0.59, y: 0.26, c: [2.8, 0.8, 0.4] },
      ];
      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          var u = (x + 0.5) / W, v = (y + 0.5) / H;
          var i = (y * W + x) * 3;
          var r, g, b;
          if (v < horizon) {
            var t = v / horizon;
            r = 0.05 + 0.55 * Math.pow(t, 2.2);
            g = 0.08 + 0.30 * Math.pow(t, 2.0);
            b = 0.16 + 0.12 * Math.pow(t, 1.5);
            var dx = (u - sunX) * (W / H), dy = v - sunY;
            var dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < sunR) { r = 14.0; g = 9.5; b = 4.2; }
            else {
              var glow = Math.exp(-dist * 14.0) * 2.2;
              r += glow; g += glow * 0.62; b += glow * 0.28;
            }
          } else {
            var gy = (v - horizon) / (1 - horizon);
            r = 0.035 + 0.02 * gy; g = 0.045 + 0.025 * gy; b = 0.065 + 0.035 * gy;
          }
          for (var p = 0; p < pillars.length; p++) {
            var pl = pillars[p];
            if (u >= pl.x0 && u <= pl.x1 && v >= pl.top && v <= horizon) {
              var side = (u - pl.x0) / (pl.x1 - pl.x0);
              var lit = 0.25 + 0.75 * side;
              r = 0.06 + 0.10 * lit; g = 0.075 + 0.12 * lit; b = 0.10 + 0.16 * lit;
            }
          }
          for (var l = 0; l < lamps.length; l++) {
            var lp = lamps[l];
            var ldx = (u - lp.x) * (W / H), ldy = v - lp.y;
            var ld = Math.sqrt(ldx * ldx + ldy * ldy);
            if (ld < 0.012) { r = lp.c[0]; g = lp.c[1]; b = lp.c[2]; }
            else if (ld < 0.05) {
              var fall = Math.exp(-ld * 90.0) * 0.8;
              r += lp.c[0] * fall; g += lp.c[1] * fall; b += lp.c[2] * fall;
            }
          }
          scene[i] = r; scene[i + 1] = g; scene[i + 2] = b;
        }
      }
    }

    function luma(r, g, b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }

    function downsample(src, sw, sh, dw, dh, karis) {
      var out = new Float32Array(dw * dh * 3);
      for (var y = 0; y < dh; y++) {
        for (var x = 0; x < dw; x++) {
          var r = 0, g = 0, b = 0, ws = 0;
          for (var oy = 0; oy < 2; oy++) {
            for (var ox = 0; ox < 2; ox++) {
              var sx = Math.min(sw - 1, x * 2 + ox);
              var sy = Math.min(sh - 1, y * 2 + oy);
              var i = (sy * sw + sx) * 3;
              var cr = src[i], cg = src[i + 1], cb = src[i + 2];
              var w = karis ? 1 / (1 + 0.08 * luma(cr, cg, cb)) : 1;
              r += cr * w; g += cg * w; b += cb * w; ws += w;
            }
          }
          var o = (y * dw + x) * 3;
          out[o] = r / ws; out[o + 1] = g / ws; out[o + 2] = b / ws;
        }
      }
      return out;
    }

    function upsampleTent(src, sw, sh, dw, dh) {
      var out = new Float32Array(dw * dh * 3);
      for (var y = 0; y < dh; y++) {
        for (var x = 0; x < dw; x++) {
          var cx = (x + 0.5) * sw / dw - 0.5;
          var cy = (y + 0.5) * sh / dh - 0.5;
          var ix = Math.round(cx), iy = Math.round(cy);
          var r = 0, g = 0, b = 0, ws = 0;
          for (var dy = -1; dy <= 1; dy++) {
            for (var dx = -1; dx <= 1; dx++) {
              var w = (dx === 0 ? 2 : 1) * (dy === 0 ? 2 : 1);
              var sx = Math.min(sw - 1, Math.max(0, ix + dx));
              var sy = Math.min(sh - 1, Math.max(0, iy + dy));
              var i = (sy * sw + sx) * 3;
              r += src[i] * w; g += src[i + 1] * w; b += src[i + 2] * w; ws += w;
            }
          }
          var o = (y * dw + x) * 3;
          out[o] = r / ws; out[o + 1] = g / ws; out[o + 2] = b / ws;
        }
      }
      return out;
    }

    function mixLevels(high, low, mix) {
      var out = new Float32Array(high.length);
      for (var i = 0; i < high.length; i++) out[i] = high[i] * (1 - mix) + low[i] * mix;
      return out;
    }

    function sampleBilinear(src, sw, sh, u, v) {
      var x = Math.min(sw - 1, Math.max(0, u * sw - 0.5));
      var y = Math.min(sh - 1, Math.max(0, v * sh - 0.5));
      var x0 = Math.floor(x), y0 = Math.floor(y);
      var x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      var tx = x - x0, ty = y - y0;
      var i00 = (y0 * sw + x0) * 3, i10 = (y0 * sw + x1) * 3;
      var i01 = (y1 * sw + x0) * 3, i11 = (y1 * sw + x1) * 3;
      var out = [0, 0, 0];
      for (var c = 0; c < 3; c++) {
        var a = src[i00 + c] * (1 - tx) + src[i10 + c] * tx;
        var b = src[i01 + c] * (1 - tx) + src[i11 + c] * tx;
        out[c] = a * (1 - ty) + b * ty;
      }
      return out;
    }

    function toCanvas(data, w, h, exposure) {
      var c = document.createElement('canvas');
      c.width = w; c.height = h;
      var ctx = c.getContext('2d');
      var img = ctx.createImageData(w, h);
      var d = img.data;
      for (var i = 0; i < w * h; i++) {
        var r = data[i * 3] * exposure, g = data[i * 3 + 1] * exposure, b = data[i * 3 + 2] * exposure;
        var tr = 1 - Math.exp(-r), tg = 1 - Math.exp(-g), tb = 1 - Math.exp(-b);
        d[i * 4] = Math.round(Math.pow(Math.min(1, Math.max(0, tr)), 1 / 2.2) * 255);
        d[i * 4 + 1] = Math.round(Math.pow(Math.min(1, Math.max(0, tg)), 1 / 2.2) * 255);
        d[i * 4 + 2] = Math.round(Math.pow(Math.min(1, Math.max(0, tb)), 1 / 2.2) * 255);
        d[i * 4 + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      return c;
    }

    function rebuild() {
      var down = [];
      var dw = W, dh = H;
      var prev = scene;
      for (var i = 0; i < 6; i++) {
        var nw = Math.max(1, Math.floor(dw / 2));
        var nh = Math.max(1, Math.floor(dh / 2));
        var data = downsample(prev, dw, dh, nw, nh, i === 0 && state.karis);
        down.push({ data: data, w: nw, h: nh });
        prev = data; dw = nw; dh = nh;
      }
      var up = new Array(5);
      var low = down[5];
      for (var j = 4; j >= 0; j--) {
        var hi = down[j];
        var tent = upsampleTent(low.data, low.w, low.h, hi.w, hi.h);
        var mixed = mixLevels(hi.data, tent, state.mix);
        up[j] = { data: mixed, w: hi.w, h: hi.h };
        low = up[j];
      }
      var finalData = new Float32Array(W * H * 3);
      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          var u = (x + 0.5) / W, v = (y + 0.5) / H;
          var bl = sampleBilinear(up[0].data, up[0].w, up[0].h, u, v);
          var si = (y * W + x) * 3;
          finalData[si] = scene[si] + bl[0] * state.strength;
          finalData[si + 1] = scene[si + 1] + bl[1] * state.strength;
          finalData[si + 2] = scene[si + 2] + bl[2] * state.strength;
        }
      }
      steps = [];
      steps.push({ label: 'Scene HDR', res: W + '×' + H, data: scene, w: W, h: H, kind: 'scene' });
      for (var k = 0; k < 6; k++) {
        steps.push({ label: 'down[' + k + ']', res: down[k].w + '×' + down[k].h, data: down[k].data, w: down[k].w, h: down[k].h, kind: 'down', idx: k });
      }
      for (var m = 4; m >= 0; m--) {
        steps.push({ label: 'up[' + m + ']', res: up[m].w + '×' + up[m].h, data: up[m].data, w: up[m].w, h: up[m].h, kind: 'up', idx: m });
      }
      steps.push({ label: 'Composite', res: W + '×' + H, data: finalData, w: W, h: H, kind: 'final' });
      for (var s = 0; s < steps.length; s++) {
        steps[s].canvas = toCanvas(steps[s].data, steps[s].w, steps[s].h, state.exposure);
      }
      if (state.step >= steps.length) state.step = steps.length - 1;
    }

    function levelEnergy(data) {
      var sum = 0;
      for (var i = 0; i < data.length; i += 3) sum += luma(data[i], data[i + 1], data[i + 2]);
      return sum / (data.length / 3);
    }

    function draw(ctx, w, h, time, dt) {
      if (state.playing) {
        acc += dt * 1.1;
        if (acc >= 1) {
          acc = 0;
          state.step = (state.step + 1) % steps.length;
          if (ctl && ctl.values.step !== state.step) ctl.set('step', state.step);
        }
      }
      var st = steps[state.step];
      stats.label = st.label; stats.res = st.res; stats.energy = levelEnergy(st.data); stats.steps = steps.length;

      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var compact = w < 520;
      var vx = 12, vy = 30;
      var vw = compact ? w - 24 : Math.min(300, w * 0.46);
      var vh = compact ? 110 : Math.min(170, h - 70);
      ctx.fillStyle = 'rgba(10,16,32,0.85)';
      ctx.fillRect(vx, vy, vw, vh);
      ctx.strokeStyle = 'rgba(76,201,240,0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(vx, vy, vw, vh);
      ctx.imageSmoothingEnabled = st.kind !== 'down';
      var scale = Math.min(vw / st.w, vh / st.h);
      var dw = st.w * scale, dh = st.h * scale;
      ctx.drawImage(st.canvas, vx + (vw - dw) / 2, vy + (vh - dh) / 2, dw, dh);
      ctx.imageSmoothingEnabled = true;

      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('步骤 ' + (state.step + 1) + '/' + steps.length + ' · ' + st.label + ' · ' + st.res, 12, 18);

      var px = compact ? 12 : vx + vw + 16;
      var py = compact ? vy + vh + 14 : 30;
      var pw = compact ? w - 24 : w - px - 12;
      var boxW = Math.max(30, Math.min(52, (pw - 5 * 6) / 6));
      var boxH = Math.max(22, Math.min(34, boxW * 0.62));
      var gap = 6;
      var downSteps = [];
      var upSteps = [];
      for (var i = 0; i < steps.length; i++) {
        if (steps[i].kind === 'down') downSteps.push(i);
        if (steps[i].kind === 'up') upSteps.push(i);
      }
      function drawRow(list, y, label) {
        ctx.fillStyle = '#6b7c9c';
        ctx.font = '9px ui-monospace, Menlo, monospace';
        ctx.fillText(label, px, y - 4);
        for (var k = 0; k < list.length; k++) {
          var idx = list[k];
          var bx = px + k * (boxW + gap);
          var active = idx === state.step;
          ctx.fillStyle = active ? 'rgba(76,201,240,0.22)' : 'rgba(16,26,48,0.85)';
          ctx.fillRect(bx, y, boxW, boxH);
          ctx.strokeStyle = active ? '#4cc9f0' : 'rgba(147,164,195,0.35)';
          ctx.lineWidth = active ? 1.6 : 1;
          ctx.strokeRect(bx, y, boxW, boxH);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(steps[idx].canvas, bx + 2, y + 2, boxW - 4, boxH - 4);
          ctx.imageSmoothingEnabled = true;
          ctx.fillStyle = active ? '#eaf7ff' : '#93a4c3';
          ctx.font = '8px ui-monospace, Menlo, monospace';
          ctx.fillText(steps[idx].label, bx + 2, y + boxH + 10);
        }
      }
      drawRow(downSteps, py + 12, '降采样 down[0..5]（每级 1/2）');
      drawRow(upSteps, py + 12 + boxH + 26, '升采样 up[4..0]（3×3 tent + mix）');

      ctx.fillStyle = '#cfe0fb';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText('平均亮度 ' + T.fmt(stats.energy, 2) + ' · mix ' + T.fmt(state.mix, 2) + ' · Karis ' + (state.karis ? '开' : '关'), 12, h - 8);
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">当前步骤</span><span class="v">' + stats.label + '</span></span>' +
        '<span class="kv"><span class="k">分辨率</span><span class="v">' + stats.res + '</span></span>' +
        '<span class="kv"><span class="k">平均亮度</span><span class="v">' + T.fmt(stats.energy, 2) + '</span></span>' +
        '<span class="kv"><span class="k">up 混合 uMix</span><span class="v">' + T.fmt(state.mix, 2) + '</span></span>' +
        '<span class="kv"><span class="k">Karis 平均</span><span class="v ' + (state.karis ? 'good' : 'warn') + '">' + (state.karis ? '开' : '关') + '</span></span>' +
        '<span class="kv"><span class="k">总步数</span><span class="v">' + stats.steps + '</span></span>';
    }

    buildScene();
    rebuild();

    var view = T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      draw(ctx, w, h, time, dt);
      updateReadout();
    }, { animate: true });

    ctl = T.controls(controlsEl, [
      { type: 'toggle', name: 'playing', label: '自动播放', value: state.playing, onInput: function (v) { state.playing = v; } },
      { type: 'slider', name: 'step', label: '步骤', min: 0, max: steps.length - 1, step: 1, value: state.step, format: function (v) { return String(Math.round(v)); }, onInput: function (v) { state.step = Math.round(v); acc = 0; } },
      { type: 'slider', name: 'mix', label: 'up 混合 uMix', min: 0, max: 1, step: 0.02, value: state.mix, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.mix = v; rebuild(); } },
      { type: 'slider', name: 'strength', label: 'Bloom 强度', min: 0, max: 1.5, step: 0.05, value: state.strength, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.strength = v; rebuild(); } },
      { type: 'slider', name: 'exposure', label: '显示曝光', min: 0.2, max: 3, step: 0.05, value: state.exposure, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.exposure = v; rebuild(); } },
      { type: 'toggle', name: 'karis', label: '首级 Karis 平均', value: state.karis, onInput: function (v) { state.karis = v; rebuild(); } },
    ]);

    view.redraw();
  }

  // ---------------------------------------------------------------------------
  // Demo 6 — SSAO hemisphere sampling (Canvas2D)
  // ---------------------------------------------------------------------------

  function initSsaoDemo(root) {
    var canvas = root.querySelector('#ch19-ssao-canvas');
    var controlsEl = root.querySelector('#ch19-ssao-controls');
    var readoutEl = root.querySelector('#ch19-ssao-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var state = { taps: 12, radius: 1.0, intensity: 1.0, probeX: 0.55, rotate: true, showSamples: true };
    var stats = { ao: 1, occ: 0, taps: 12, dist: 0 };
    var rot = 0;

    function draw(ctx, w, h, time, dt) {
      if (state.rotate) rot += dt * 0.7;
      var compact = w < 520;
      var groundY = h * 0.78;
      var worldW = 10, worldH = 6;
      var scale = Math.min(w / worldW, (groundY - 20) / worldH);
      var ox = (w - worldW * scale) / 2;
      function sx(x) { return ox + x * scale; }
      function sy(y) { return groundY - y * scale; }

      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = 'rgba(76,201,240,0.10)';
      ctx.fillRect(0, groundY, w, h - groundY);
      ctx.strokeStyle = 'rgba(76,201,240,0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, groundY); ctx.lineTo(w, groundY); ctx.stroke();

      var wallX = 7.0, wallH = 4.2;
      ctx.fillStyle = 'rgba(147,164,195,0.22)';
      ctx.strokeStyle = 'rgba(147,164,195,0.65)';
      ctx.lineWidth = 1;
      ctx.fillRect(sx(wallX), sy(wallH), (worldW - wallX) * scale, wallH * scale);
      ctx.strokeRect(sx(wallX), sy(wallH), (worldW - wallX) * scale, wallH * scale);

      var px = state.probeX * worldW;
      var R = state.radius;
      var taps = Math.max(1, Math.round(state.taps));
      var sum = 0, occ = 0;
      var samples = [];
      for (var i = 0; i < taps; i++) {
        var a = (i + 0.5) / taps;
        var r = Math.sqrt(a) * R;
        var th = ((a * Math.PI + rot) % Math.PI + Math.PI) % Math.PI;
        var vx = Math.cos(th) * r, vy = Math.sin(th) * r;
        var qx = px + vx, qy = vy;
        var occluded = qx >= wallX && qy <= wallH;
        var vv = vx * vx + vy * vy;
        var f = Math.max(R * R - vv, 0);
        var contrib = occluded ? f * f * f * Math.max((vy - 0.02) / (vv + 0.004), 0) : 0;
        sum += contrib;
        if (occluded) occ++;
        samples.push({ x: qx, y: qy, occluded: occluded });
      }
      var ao = Math.max(0, 1 - state.intensity * sum * 5 / (Math.pow(R, 6) * taps));
      stats.ao = ao; stats.occ = occ; stats.taps = taps; stats.dist = wallX - px;

      ctx.strokeStyle = 'rgba(124,92,255,0.55)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.arc(sx(px), sy(0), R * scale, Math.PI, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = '#3ddc97';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sx(px), sy(0));
      ctx.lineTo(sx(px), sy(R * 0.75));
      ctx.stroke();
      ctx.fillStyle = '#3ddc97';
      ctx.beginPath();
      ctx.moveTo(sx(px), sy(R * 0.85));
      ctx.lineTo(sx(px) - 4, sy(R * 0.72));
      ctx.lineTo(sx(px) + 4, sy(R * 0.72));
      ctx.closePath(); ctx.fill();
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText('N', sx(px) + 6, sy(R * 0.8));

      if (state.showSamples) {
        for (var s = 0; s < samples.length; s++) {
          var sm = samples[s];
          ctx.strokeStyle = sm.occluded ? 'rgba(255,107,107,0.45)' : 'rgba(61,220,151,0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(sx(px), sy(0));
          ctx.lineTo(sx(sm.x), sy(sm.y));
          ctx.stroke();
          ctx.fillStyle = sm.occluded ? '#ff6b6b' : '#3ddc97';
          ctx.beginPath();
          ctx.arc(sx(sm.x), sy(sm.y), 2.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.fillStyle = '#4cc9f0';
      ctx.beginPath();
      ctx.arc(sx(px), sy(0), 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#cfe0fb';
      ctx.fillText('P', sx(px) + 7, sy(0) - 6);

      var mx = compact ? 12 : w - 150;
      var my = compact ? 12 : 30;
      var mw = compact ? Math.min(140, w - 24) : 138;
      ctx.fillStyle = 'rgba(10,16,32,0.85)';
      ctx.fillRect(mx, my, mw, 46);
      ctx.strokeStyle = 'rgba(147,164,195,0.35)';
      ctx.strokeRect(mx, my, mw, 46);
      ctx.fillStyle = '#93a4c3';
      ctx.font = '9px ui-monospace, Menlo, monospace';
      ctx.fillText('AO = ' + T.fmt(ao, 3), mx + 8, my + 14);
      ctx.fillStyle = 'rgba(147,164,195,0.25)';
      ctx.fillRect(mx + 8, my + 22, mw - 16, 10);
      ctx.fillStyle = ao > 0.7 ? '#3ddc97' : (ao > 0.4 ? '#ffb703' : '#ff6b6b');
      ctx.fillRect(mx + 8, my + 22, (mw - 16) * ao, 10);
      ctx.fillStyle = '#cfe0fb';
      ctx.fillText('遮挡样本 ' + occ + '/' + taps, mx + 8, my + 42);

      ctx.fillStyle = '#93a4c3';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText('R = ' + T.fmt(R, 2) + ' · taps = ' + taps + ' · 距墙 ' + T.fmt(Math.max(0, wallX - px), 2), 12, h - 8);
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">AO</span><span class="v ' + (stats.ao > 0.7 ? 'good' : (stats.ao > 0.4 ? 'warn' : 'bad')) + '">' + T.fmt(stats.ao, 3) + '</span></span>' +
        '<span class="kv"><span class="k">遮挡样本</span><span class="v">' + stats.occ + ' / ' + stats.taps + '</span></span>' +
        '<span class="kv"><span class="k">采样半径 R</span><span class="v">' + T.fmt(state.radius, 2) + '</span></span>' +
        '<span class="kv"><span class="k">强度</span><span class="v">' + T.fmt(state.intensity, 2) + '</span></span>' +
        '<span class="kv"><span class="k">探针距墙</span><span class="v">' + T.fmt(Math.max(0, stats.dist), 2) + '</span></span>' +
        '<span class="kv"><span class="k">采样核旋转</span><span class="v">' + (state.rotate ? '开' : '关') + '</span></span>';
    }

    var view = T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      draw(ctx, w, h, time, dt);
      updateReadout();
    }, { animate: true });

    T.controls(controlsEl, [
      { type: 'slider', name: 'taps', label: '采样数 AO_TAPS', min: 4, max: 24, step: 1, value: state.taps, format: function (v) { return String(Math.round(v)); }, onInput: function (v) { state.taps = v; } },
      { type: 'slider', name: 'radius', label: '半球半径 R', min: 0.4, max: 1.6, step: 0.05, value: state.radius, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.radius = v; } },
      { type: 'slider', name: 'intensity', label: 'AO 强度', min: 0, max: 2, step: 0.05, value: state.intensity, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.intensity = v; } },
      { type: 'slider', name: 'probeX', label: '探针位置 x', min: 0.1, max: 0.9, step: 0.01, value: state.probeX, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.probeX = v; } },
      { type: 'toggle', name: 'rotate', label: '旋转采样核', value: state.rotate, onInput: function (v) { state.rotate = v; } },
      { type: 'toggle', name: 'showSamples', label: '显示采样点', value: state.showSamples, onInput: function (v) { state.showSamples = v; } },
    ]);

    view.redraw();
  }

  // ---------------------------------------------------------------------------
  // Demo 7 — Motion blur velocity buffer (Canvas2D)
  // ---------------------------------------------------------------------------

  function initMotionDemo(root) {
    var canvas = root.querySelector('#ch19-motion-canvas');
    var controlsEl = root.querySelector('#ch19-motion-controls');
    var readoutEl = root.querySelector('#ch19-motion-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var state = { shutter: 0.8, speed: 1.0, samples: 9, depthTest: true, playing: true, showSamples: true };
    var stats = { vel: 0, samples: 9, kept: 0 };
    var t = 0;

    function draw(ctx, w, h, time, dt) {
      if (state.playing) t += dt;
      var phase = t * 1.1 * state.speed;
      var cx = 0.5 + 0.30 * Math.sin(phase);
      var cy = 0.62 + 0.10 * Math.sin(phase * 1.7);
      var velX = Math.cos(phase) * 70 * state.speed * state.shutter;
      var velY = Math.cos(phase * 1.7) * 30 * state.speed * state.shutter;
      var velLen = Math.sqrt(velX * velX + velY * velY);
      var N = Math.max(1, Math.round(state.samples));
      stats.vel = velLen; stats.samples = N;

      var panelH = (h - 30) / 2;
      var topY = 22, botY = 22 + panelH + 8;
      var horizonTop = topY + panelH * 0.52;
      var horizonBot = botY + panelH * 0.52;

      function drawScene(y0, ph, horizon, blurred) {
        var sky = ctx.createLinearGradient(0, y0, 0, y0 + ph);
        sky.addColorStop(0, '#0a1224');
        sky.addColorStop(1, '#16233f');
        ctx.fillStyle = sky;
        ctx.fillRect(0, y0, w, ph);
        ctx.fillStyle = 'rgba(76,201,240,0.10)';
        ctx.fillRect(0, horizon, w, y0 + ph - horizon);
        ctx.strokeStyle = 'rgba(76,201,240,0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(0, horizon); ctx.lineTo(w, horizon); ctx.stroke();
        var ox = cx * w, oy = y0 + cy * ph;
        var vx = velX, vy = velY * (ph / h);
        if (!blurred) {
          ctx.strokeStyle = 'rgba(255,183,3,0.45)';
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.arc(ox - vx, oy - vy, 9, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(ox, oy);
          ctx.lineTo(ox - vx, oy - vy);
          ctx.stroke();
          ctx.fillStyle = '#4cc9f0';
          ctx.beginPath();
          ctx.arc(ox - vx, oy - vy, 2.5, 0, Math.PI * 2);
          ctx.fill();
          if (state.showSamples) {
            for (var i = 0; i < N; i++) {
              var f = (i + 0.5) / N - 0.5;
              ctx.fillStyle = 'rgba(124,92,255,0.85)';
              ctx.beginPath();
              ctx.arc(ox + vx * f, oy + vy * f, 2, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          var g = ctx.createRadialGradient(ox, oy, 0, ox, oy, 16);
          g.addColorStop(0, 'rgba(255,240,200,1)');
          g.addColorStop(0.4, 'rgba(255,183,3,0.85)');
          g.addColorStop(1, 'rgba(255,183,3,0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(ox, oy, 16, 0, Math.PI * 2); ctx.fill();
        } else {
          var kept = 0;
          for (var k = 0; k < N; k++) {
            var f2 = (k + 0.5) / N - 0.5;
            var bx = ox + vx * f2, by = oy + vy * f2;
            if (state.depthTest && by < horizon) continue;
            kept++;
            var a = 1 / N;
            var a0 = Math.min(1, a * 1.6);
            var a1 = Math.min(1, a * 1.1);
            var g2 = ctx.createRadialGradient(bx, by, 0, bx, by, 14);
            g2.addColorStop(0, 'rgba(255,240,200,' + a0.toFixed(3) + ')');
            g2.addColorStop(0.5, 'rgba(255,183,3,' + a1.toFixed(3) + ')');
            g2.addColorStop(1, 'rgba(255,183,3,0)');
            ctx.fillStyle = g2;
            ctx.beginPath(); ctx.arc(bx, by, 14, 0, Math.PI * 2); ctx.fill();
          }
          stats.kept = kept;
        }
      }

      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);
      drawScene(topY, panelH, horizonTop, false);
      drawScene(botY, panelH, horizonBot, true);

      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('当前帧 + 速度向量（箭头）', 10, 14);
      ctx.fillText('运动模糊结果（沿速度采样 ' + N + ' 次）', 10, botY - 4);
      ctx.fillStyle = '#cfe0fb';
      ctx.fillText('|vel| = ' + T.fmt(velLen, 1) + ' px · shutter = ' + T.fmt(state.shutter, 2) + ' · 深度测试 ' + (state.depthTest ? '开' : '关'), 10, h - 6);
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">速度 |vel|</span><span class="v">' + T.fmt(stats.vel, 1) + ' px</span></span>' +
        '<span class="kv"><span class="k">采样数</span><span class="v">' + stats.samples + '</span></span>' +
        '<span class="kv"><span class="k">快门 shutter</span><span class="v">' + T.fmt(state.shutter, 2) + '</span></span>' +
        '<span class="kv"><span class="k">物体速度</span><span class="v">' + T.fmt(state.speed, 2) + '</span></span>' +
        '<span class="kv"><span class="k">深度测试</span><span class="v ' + (state.depthTest ? 'good' : 'warn') + '">' + (state.depthTest ? '开' : '关') + '</span></span>' +
        '<span class="kv"><span class="k">保留样本</span><span class="v">' + stats.kept + ' / ' + stats.samples + '</span></span>';
    }

    var view = T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      draw(ctx, w, h, time, dt);
      updateReadout();
    }, { animate: true });

    T.controls(controlsEl, [
      { type: 'toggle', name: 'playing', label: '播放动画', value: state.playing, onInput: function (v) { state.playing = v; } },
      { type: 'slider', name: 'shutter', label: '快门 shutter', min: 0, max: 1.5, step: 0.05, value: state.shutter, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.shutter = v; } },
      { type: 'slider', name: 'speed', label: '物体速度', min: 0.2, max: 2, step: 0.05, value: state.speed, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.speed = v; } },
      { type: 'slider', name: 'samples', label: '采样数', min: 1, max: 16, step: 1, value: state.samples, format: function (v) { return String(Math.round(v)); }, onInput: function (v) { state.samples = v; } },
      { type: 'toggle', name: 'depthTest', label: '深度测试（跳过天空）', value: state.depthTest, onInput: function (v) { state.depthTest = v; } },
      { type: 'toggle', name: 'showSamples', label: '显示采样点', value: state.showSamples, onInput: function (v) { state.showSamples = v; } },
    ]);

    view.redraw();
  }

  // ---------------------------------------------------------------------------
  // Demo 8 — Auto exposure adaptation (Canvas2D)
  // ---------------------------------------------------------------------------

  function initExposureDemo(root) {
    var canvas = root.querySelector('#ch19-exposure-canvas');
    var controlsEl = root.querySelector('#ch19-exposure-controls');
    var readoutEl = root.querySelector('#ch19-exposure-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var SCENES = [
      { value: 'dark', label: '暗室内 (0.03)', lum: 0.03 },
      { value: 'dusk', label: '黄昏 (0.30)', lum: 0.30 },
      { value: 'bright', label: '明亮室外 (2.50)', lum: 2.50 },
    ];
    var state = { auto: true, playing: true, scene: 'dark', tau: 0.8, key: 0.18, minE: 0.1, maxE: 4.0 };
    var stats = { target: 0.03, adapted: 0.03, exposure: 1, targetExp: 1 };
    var history = [{ t: 0, target: 0.03, adapted: 0.03 }];
    var t = 0;
    var sampleAcc = 0;

    function sceneLum() {
      for (var i = 0; i < SCENES.length; i++) if (SCENES[i].value === state.scene) return SCENES[i].lum;
      return 0.3;
    }
    function exposureFor(lum) {
      if (!state.auto) return 1;
      var e = Math.pow(state.key / Math.max(lum, 1e-4), 0.85);
      return Math.min(state.maxE, Math.max(state.minE, e));
    }
    function srgb(c) { return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(Math.max(c, 0), 1 / 2.4) - 0.055; }

    function draw(ctx, w, h, time, dt) {
      var target = sceneLum();
      if (state.playing) {
        t += dt;
        var rate = 1 - Math.exp(-dt / Math.max(0.05, state.tau));
        stats.adapted += (target - stats.adapted) * rate;
        sampleAcc += dt;
        if (sampleAcc >= 0.05) {
          sampleAcc = 0;
          history.push({ t: t, target: target, adapted: stats.adapted });
          if (history.length > 240) history.shift();
        }
      }
      stats.target = target;
      stats.targetExp = exposureFor(target);
      stats.exposure = exposureFor(stats.adapted);

      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var compact = w < 520;
      var topH = compact ? 96 : 110;
      var sw = compact ? (w - 36) / 2 : Math.min(150, (w - 60) / 2);
      var sx0 = 12, sy0 = 26;
      function drawSwatch(x, y, sw2, sh, exposure, label) {
        ctx.fillStyle = 'rgba(10,16,32,0.85)';
        ctx.fillRect(x, y, sw2, sh);
        ctx.strokeStyle = 'rgba(147,164,195,0.35)';
        ctx.strokeRect(x, y, sw2, sh);
        var c = target * exposure;
        var v = 1 - Math.exp(-c);
        var r = Math.round(srgb(Math.min(1, v)) * 255);
        var g = Math.round(srgb(Math.min(1, v * 0.85)) * 255);
        var b = Math.round(srgb(Math.min(1, v * 0.65)) * 255);
        ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
        ctx.fillRect(x + 6, y + 18, sw2 - 12, sh - 24);
        ctx.fillStyle = '#93a4c3';
        ctx.font = '9px ui-monospace, Menlo, monospace';
        ctx.fillText(label, x + 6, y + 12);
      }
      drawSwatch(sx0, sy0, sw, topH - 34, 1, '固定曝光 1.0');
      drawSwatch(sx0 + sw + 12, sy0, sw, topH - 34, stats.exposure, '自动曝光 ' + T.fmt(stats.exposure, 2));

      var gx = compact ? 12 : sx0 + sw * 2 + 24;
      var gy = compact ? sy0 + topH + 4 : 26;
      var gw = compact ? w - 24 : w - gx - 12;
      var gh = compact ? Math.max(80, h - gy - 34) : Math.min(150, h - 60);
      ctx.fillStyle = 'rgba(10,16,32,0.85)';
      ctx.fillRect(gx, gy, gw, gh);
      ctx.strokeStyle = 'rgba(147,164,195,0.35)';
      ctx.strokeRect(gx, gy, gw, gh);
      ctx.font = '9px ui-monospace, Menlo, monospace';
      ctx.fillStyle = '#6b7c9c';
      var minLog = -2, maxLog = 1;
      for (var k = 0; k <= 3; k++) {
        var val = Math.pow(10, minLog + (maxLog - minLog) * k / 3);
        var yy = gy + gh - 8 - (k / 3) * (gh - 16);
        ctx.strokeStyle = 'rgba(147,164,195,0.12)';
        ctx.beginPath(); ctx.moveTo(gx + 28, yy); ctx.lineTo(gx + gw - 6, yy); ctx.stroke();
        ctx.fillText(val >= 1 ? String(val) : T.fmt(val, 2), gx + 4, yy + 3);
      }
      var tMax = Math.max(6, t);
      var tMin = Math.max(0, tMax - 10);
      function mapX(tt) { return gx + 28 + (tt - tMin) / Math.max(0.001, tMax - tMin) * (gw - 34); }
      function mapY(l) {
        var lg = Math.log(Math.max(l, 1e-4)) / Math.LN10;
        var f = (lg - minLog) / (maxLog - minLog);
        return gy + gh - 8 - Math.min(1, Math.max(0, f)) * (gh - 16);
      }
      ctx.strokeStyle = 'rgba(255,183,3,0.75)';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (var i = 0; i < history.length; i++) {
        var hx = mapX(history[i].t), hy = mapY(history[i].target);
        if (i === 0) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = '#3ddc97';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (var j = 0; j < history.length; j++) {
        var ax = mapX(history[j].t), ay = mapY(history[j].adapted);
        if (j === 0) ctx.moveTo(ax, ay); else ctx.lineTo(ax, ay);
      }
      ctx.stroke();
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('对数亮度（黄虚线=目标 L_avg，绿线=适应值 a）', gx + 30, gy + 12);

      ctx.fillStyle = '#cfe0fb';
      ctx.fillText('L_avg = ' + T.fmt(stats.target, 3) + ' · a = ' + T.fmt(stats.adapted, 3) + ' · exposure = ' + T.fmt(stats.exposure, 2), 12, h - 8);
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">场景亮度 L_avg</span><span class="v">' + T.fmt(stats.target, 3) + '</span></span>' +
        '<span class="kv"><span class="k">适应亮度 a</span><span class="v">' + T.fmt(stats.adapted, 3) + '</span></span>' +
        '<span class="kv"><span class="k">当前曝光</span><span class="v">' + T.fmt(stats.exposure, 2) + '</span></span>' +
        '<span class="kv"><span class="k">目标曝光</span><span class="v">' + T.fmt(stats.targetExp, 2) + '</span></span>' +
        '<span class="kv"><span class="k">时间常数 τ</span><span class="v">' + T.fmt(state.tau, 2) + ' s</span></span>' +
        '<span class="kv"><span class="k">自动曝光</span><span class="v ' + (state.auto ? 'good' : 'warn') + '">' + (state.auto ? '开' : '关') + '</span></span>';
    }

    var view = T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      draw(ctx, w, h, time, dt);
      updateReadout();
    }, { animate: true });

    T.controls(controlsEl, [
      { type: 'toggle', name: 'auto', label: '自动曝光', value: state.auto, onInput: function (v) { state.auto = v; } },
      { type: 'toggle', name: 'playing', label: '播放适应动画', value: state.playing, onInput: function (v) { state.playing = v; } },
      { type: 'select', name: 'scene', label: '场景亮度', value: state.scene, options: SCENES.map(function (s) { return { value: s.value, label: s.label }; }), onInput: function (v) { state.scene = v; } },
      { type: 'slider', name: 'tau', label: '适应时间常数 τ', min: 0.1, max: 3, step: 0.05, value: state.tau, format: function (v) { return T.fmt(v, 2) + ' s'; }, onInput: function (v) { state.tau = v; } },
      { type: 'slider', name: 'key', label: '曝光键值 key', min: 0.05, max: 0.5, step: 0.01, value: state.key, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.key = v; } },
    ]);

    view.redraw();
  }

  // ---------------------------------------------------------------------------
  // Demo 9 — FXAA edge detection (Canvas2D)
  // ---------------------------------------------------------------------------

  function initFxaaDemo(root) {
    var canvas = root.querySelector('#ch19-fxaa-canvas');
    var controlsEl = root.querySelector('#ch19-fxaa-controls');
    var readoutEl = root.querySelector('#ch19-fxaa-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var GW = 16, GH = 12;
    var state = { fxaa: true, playing: true, slope: 0.8, threshold: 0.1, probe: 0.5 };
    var stats = { contrast: 0, lMin: 0, lMax: 0, dirX: 0, dirY: 0, blended: 0, edge: false };
    var t = 0;

    function gridLum(x, y) {
      var v = x + y * state.slope;
      return v > 10.5 ? 1 : 0;
    }
    function sampleGrid(x, y) {
      var ix = Math.floor(x), iy = Math.floor(y);
      var fx = x - ix, fy = y - iy;
      var x0 = Math.min(GW - 1, Math.max(0, ix)), x1 = Math.min(GW - 1, Math.max(0, ix + 1));
      var y0 = Math.min(GH - 1, Math.max(0, iy)), y1 = Math.min(GH - 1, Math.max(0, iy + 1));
      var a = gridLum(x0, y0) * (1 - fx) + gridLum(x1, y0) * fx;
      var b = gridLum(x0, y1) * (1 - fx) + gridLum(x1, y1) * fx;
      return a * (1 - fy) + b * fy;
    }
    function fxaaAt(x, y) {
      var M = gridLum(x, y);
      var NW = gridLum(x - 1, y - 1), NE = gridLum(x + 1, y - 1);
      var SW = gridLum(x - 1, y + 1), SE = gridLum(x + 1, y + 1);
      var lMin = Math.min(M, NW, NE, SW, SE);
      var lMax = Math.max(M, NW, NE, SW, SE);
      var contrast = lMax - lMin;
      var th = Math.max(0.0312, lMax * 0.10) * (state.threshold / 0.1);
      if (contrast <= th) return { value: M, contrast: contrast, lMin: lMin, lMax: lMax, dirX: 0, dirY: 0, edge: false };
      var dirX = -((NW + NE) - (SW + SE));
      var dirY = (NW + SW) - (NE + SE);
      var dirReduce = Math.max((NW + NE + SW + SE) * 0.03125, 0.0078125);
      var rcp = 1 / (Math.min(Math.abs(dirX), Math.abs(dirY)) + dirReduce);
      dirX = Math.min(8, Math.max(-8, dirX * rcp));
      dirY = Math.min(8, Math.max(-8, dirY * rcp));
      var A = 0.5 * (sampleGrid(x + dirX * (1 / 3 - 0.5), y + dirY * (1 / 3 - 0.5)) + sampleGrid(x + dirX * (2 / 3 - 0.5), y + dirY * (2 / 3 - 0.5)));
      var B = A * 0.5 + 0.25 * (sampleGrid(x - dirX * 0.5, y - dirY * 0.5) + sampleGrid(x + dirX * 0.5, y + dirY * 0.5));
      var value = (B < lMin || B > lMax) ? A : B;
      return { value: value, contrast: contrast, lMin: lMin, lMax: lMax, dirX: dirX, dirY: dirY, edge: true };
    }
    function lumColor(v) {
      var r = Math.round(10 + v * 245);
      var g = Math.round(18 + v * 190);
      var b = Math.round(36 + v * 120);
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    }

    function draw(ctx, w, h, time, dt) {
      if (state.playing) t += dt;
      var probeX = Math.floor((0.5 + 0.45 * Math.sin(t * 0.9)) * (GW - 1));
      var probeY = Math.floor((0.5 + 0.45 * Math.cos(t * 0.7)) * (GH - 1));
      if (!state.playing) {
        probeX = Math.floor(state.probe * (GW - 1));
        probeY = Math.floor((1 - state.probe) * (GH - 1));
      }
      var res = fxaaAt(probeX, probeY);
      stats.contrast = res.contrast; stats.lMin = res.lMin; stats.lMax = res.lMax;
      stats.dirX = res.dirX; stats.dirY = res.dirY; stats.blended = res.value; stats.edge = res.edge;

      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var compact = w < 520;
      var pad = 12;
      var panelW = compact ? w - 24 : (w - 36) / 2;
      var panelH = compact ? Math.min(150, (h - 70) / 2) : Math.min(190, h - 60);
      var p1x = pad, p1y = 26;
      var p2x = compact ? pad : pad + panelW + 12;
      var p2y = compact ? p1y + panelH + 26 : 26;
      var cell = Math.min(panelW / GW, panelH / GH);
      var gw = cell * GW, gh = cell * GH;

      function drawGrid(x0, y0, useFxaa) {
        for (var y = 0; y < GH; y++) {
          for (var x = 0; x < GW; x++) {
            var v = useFxaa ? fxaaAt(x, y).value : gridLum(x, y);
            ctx.fillStyle = lumColor(v);
            ctx.fillRect(x0 + x * cell, y0 + y * cell, cell + 0.5, cell + 0.5);
          }
        }
        ctx.strokeStyle = 'rgba(147,164,195,0.18)';
        ctx.lineWidth = 1;
        for (var gx = 0; gx <= GW; gx++) {
          ctx.beginPath(); ctx.moveTo(x0 + gx * cell, y0); ctx.lineTo(x0 + gx * cell, y0 + gh); ctx.stroke();
        }
        for (var gy = 0; gy <= GH; gy++) {
          ctx.beginPath(); ctx.moveTo(x0, y0 + gy * cell); ctx.lineTo(x0 + gw, y0 + gy * cell); ctx.stroke();
        }
        ctx.strokeStyle = '#4cc9f0';
        ctx.lineWidth = 2;
        ctx.strokeRect(x0 + probeX * cell, y0 + probeY * cell, cell, cell);
        if (res.edge) {
          var cx = x0 + (probeX + 0.5) * cell, cy = y0 + (probeY + 0.5) * cell;
          var len = Math.min(cell * 2.2, 26);
          var dl = Math.sqrt(res.dirX * res.dirX + res.dirY * res.dirY) || 1;
          ctx.strokeStyle = '#ffb703';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + res.dirX / dl * len, cy + res.dirY / dl * len);
          ctx.stroke();
        }
      }

      drawGrid(p1x, p1y, false);
      drawGrid(p2x, p2y, state.fxaa);

      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('原始锯齿边缘（像素网格）', p1x, 16);
      ctx.fillText(state.fxaa ? 'FXAA 后（沿边缘方向混合）' : 'FXAA 关闭', p2x, compact ? p2y - 8 : 16);
      ctx.fillStyle = '#cfe0fb';
      ctx.fillText('contrast = ' + T.fmt(res.contrast, 2) + ' · lMin/lMax = ' + T.fmt(res.lMin, 2) + '/' + T.fmt(res.lMax, 2) + ' · 方向 (' + T.fmt(res.dirX, 1) + ', ' + T.fmt(res.dirY, 1) + ')', 12, h - 8);
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">检测到边缘</span><span class="v ' + (stats.edge ? 'good' : 'warn') + '">' + (stats.edge ? '是' : '否') + '</span></span>' +
        '<span class="kv"><span class="k">对比度 contrast</span><span class="v">' + T.fmt(stats.contrast, 2) + '</span></span>' +
        '<span class="kv"><span class="k">lMin / lMax</span><span class="v">' + T.fmt(stats.lMin, 2) + ' / ' + T.fmt(stats.lMax, 2) + '</span></span>' +
        '<span class="kv"><span class="k">边缘方向</span><span class="v">(' + T.fmt(stats.dirX, 1) + ', ' + T.fmt(stats.dirY, 1) + ')</span></span>' +
        '<span class="kv"><span class="k">混合后亮度</span><span class="v">' + T.fmt(stats.blended, 2) + '</span></span>' +
        '<span class="kv"><span class="k">FXAA</span><span class="v ' + (state.fxaa ? 'good' : 'warn') + '">' + (state.fxaa ? '开' : '关') + '</span></span>';
    }

    var view = T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      draw(ctx, w, h, time, dt);
      updateReadout();
    }, { animate: true });

    T.controls(controlsEl, [
      { type: 'toggle', name: 'fxaa', label: 'FXAA 开关', value: state.fxaa, onInput: function (v) { state.fxaa = v; } },
      { type: 'toggle', name: 'playing', label: '探针自动移动', value: state.playing, onInput: function (v) { state.playing = v; } },
      { type: 'slider', name: 'slope', label: '边缘斜率', min: 0.3, max: 1.5, step: 0.05, value: state.slope, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.slope = v; } },
      { type: 'slider', name: 'threshold', label: '边缘阈值', min: 0.02, max: 0.3, step: 0.01, value: state.threshold, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.threshold = v; } },
      { type: 'slider', name: 'probe', label: '探针位置（暂停时）', min: 0, max: 1, step: 0.01, value: state.probe, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.probe = v; } },
    ]);

    view.redraw();
  }

  // ---------------------------------------------------------------------------
  // Demo 10 — PCSS blocker search step-through (Canvas2D)
  // ---------------------------------------------------------------------------

  function initPcssDemo(root) {
    var canvas = root.querySelector('#ch19-pcss-canvas');
    var controlsEl = root.querySelector('#ch19-pcss-controls');
    var readoutEl = root.querySelector('#ch19-pcss-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var state = { playing: true, step: 0, lightSize: 0.05, blockerX: 0.38, probe: 0.55, showSamples: true };
    var stats = { step: 0, blockers: 0, avg: 0, distM: 0, penumbra: 0, lit: 1 };
    var t = 0;
    var SM_N = 256;
    var smDepth = new Float32Array(SM_N);

    function segRect(x0, y0, x1, y1, r) {
      var dx = x1 - x0, dy = y1 - y0;
      var tmin = 0, tmax = 1;
      var p = [-dx, dx, -dy, dy];
      var q = [x0 - r.x0, r.x1 - x0, y0 - r.y0, r.y1 - y0];
      for (var i = 0; i < 4; i++) {
        if (Math.abs(p[i]) < 1e-9) {
          if (q[i] < 0) return -1;
        } else {
          var tt = q[i] / p[i];
          if (p[i] < 0) { if (tt > tmax) return -1; if (tt > tmin) tmin = tt; }
          else { if (tt < tmin) return -1; if (tt < tmax) tmax = tt; }
        }
      }
      return tmax >= tmin ? tmin : -1;
    }
    function vogel(i, n, phi) {
      var r = Math.sqrt((i + 0.5) / n);
      var th = i * 2.39996323 + phi;
      return [r * Math.cos(th), r * Math.sin(th)];
    }
    function geom(w, h) {
      return {
        lx: 0.12 * w, ly: 0.12 * h,
        groundY: 0.82 * h,
        occ: { x0: state.blockerX * w, x1: state.blockerX * w + 0.06 * w, y0: 0.30 * h, y1: 0.55 * h },
        rLight: state.lightSize * w,
      };
    }
    function buildShadowMap(w, h) {
      var g = geom(w, h);
      var maxDist = Math.sqrt((w - g.lx) * (w - g.lx) + (g.groundY - g.ly) * (g.groundY - g.ly));
      for (var i = 0; i < SM_N; i++) {
        var x = (i + 0.5) / SM_N * w;
        var dx = x - g.lx, dy = g.groundY - g.ly;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var tt = segRect(g.lx, g.ly, x, g.groundY, g.occ);
        var d = tt >= 0 ? tt * dist : dist;
        smDepth[i] = d / maxDist;
      }
      return maxDist;
    }
    function sampleSM(texel) {
      var i = Math.min(SM_N - 1, Math.max(0, Math.round(texel)));
      return smDepth[i];
    }
    function compute(w, h, g, maxDist) {
      var px = state.probe * w;
      var dx = px - g.lx, dy = g.groundY - g.ly;
      var dist = Math.sqrt(dx * dx + dy * dy);
      var recv = dist / maxDist;
      var texel = px / w * SM_N;
      var bias = 0.004;
      var phi = 0.7;
      var searchR = 14;
      var blk = 0, nb = 0;
      var searchSamples = [];
      for (var i = 0; i < 8; i++) {
        var o = vogel(i, 8, phi);
        var d = sampleSM(texel + o[0] * searchR);
        var isBlocker = d < recv - bias;
        if (isBlocker) { blk += d; nb++; }
        searchSamples.push({ x: o[0], y: o[1], blocker: isBlocker });
      }
      var avg = nb > 0 ? blk / nb : recv;
      var distM = Math.max(0, (recv - avg) * maxDist);
      // Penumbra width = (d_receiver - d_blocker) * lightSize / d_blocker.
      var penPx = distM * (g.rLight / Math.max(avg * maxDist, 1));
      var penTexels = Math.max(1, Math.min(40, penPx / w * SM_N));
      var pcfSamples = [];
      var lit = 0;
      var taps = 16;
      for (var k = 0; k < taps; k++) {
        var o2 = vogel(k, taps, phi + 1.7);
        var d2 = sampleSM(texel + o2[0] * penTexels);
        var isLit = d2 + bias >= recv;
        if (isLit) lit++;
        pcfSamples.push({ x: o2[0], y: o2[1], lit: isLit });
      }
      return {
        px: px, recv: recv, texel: texel, nb: nb, avg: avg, distM: distM,
        penTexels: penTexels, penPx: penPx, lit: lit / taps,
        searchSamples: searchSamples, pcfSamples: pcfSamples, searchR: searchR,
      };
    }

    function draw(ctx, w, h, time, dt) {
      if (state.playing) t += dt;
      var step = Math.floor(t / 2) % 3;
      var phase = (t % 2) / 2;
      if (!state.playing) {
        step = Math.round(state.step);
        phase = 1;
      }
      stats.step = step;
      var g = geom(w, h);
      var maxDist = buildShadowMap(w, h);
      var res = compute(w, h, g, maxDist);
      stats.blockers = res.nb; stats.avg = res.avg; stats.distM = res.distM;
      stats.penumbra = res.penPx; stats.lit = res.lit;

      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var stripH = 16;
      var stripY = g.groundY + 6;
      for (var x = 0; x < w; x++) {
        var dx = x - g.lx, dy = g.groundY - g.ly;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var recv = dist / maxDist;
        var texel = x / w * SM_N;
        var lit = 0;
        var taps = 16;
        for (var k = 0; k < taps; k++) {
          var o = vogel(k, taps, 0.7);
          var d = sampleSM(texel + o[0] * res.penTexels);
          if (d + 0.004 >= recv) lit++;
        }
        var v = lit / taps;
        var r = Math.round(30 + 200 * v), gg = Math.round(24 + 150 * v), b = Math.round(18 + 60 * v);
        ctx.fillStyle = 'rgb(' + r + ',' + gg + ',' + b + ')';
        ctx.fillRect(x, stripY, 1, stripH);
      }
      ctx.strokeStyle = 'rgba(147,164,195,0.35)';
      ctx.strokeRect(0, stripY, w, stripH);

      var lg = ctx.createRadialGradient(g.lx, g.ly, 0, g.lx, g.ly, Math.max(10, g.rLight * 1.8));
      lg.addColorStop(0, 'rgba(255,220,140,0.95)');
      lg.addColorStop(0.4, 'rgba(255,183,3,0.45)');
      lg.addColorStop(1, 'rgba(255,183,3,0)');
      ctx.fillStyle = lg;
      ctx.beginPath(); ctx.arc(g.lx, g.ly, Math.max(10, g.rLight * 1.8), 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,183,3,0.8)';
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(g.lx, g.ly, Math.max(2, g.rLight), 0, Math.PI * 2); ctx.stroke();

      ctx.fillStyle = 'rgba(147,164,195,0.25)';
      ctx.strokeStyle = 'rgba(147,164,195,0.7)';
      ctx.lineWidth = 1;
      ctx.fillRect(g.occ.x0, g.occ.y0, g.occ.x1 - g.occ.x0, g.occ.y1 - g.occ.y0);
      ctx.strokeRect(g.occ.x0, g.occ.y0, g.occ.x1 - g.occ.x0, g.occ.y1 - g.occ.y0);

      ctx.strokeStyle = 'rgba(76,201,240,0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, g.groundY); ctx.lineTo(w, g.groundY); ctx.stroke();

      var probeX = res.px;
      ctx.fillStyle = '#4cc9f0';
      ctx.beginPath(); ctx.arc(probeX, g.groundY, 4.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#cfe0fb';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText('P', probeX + 7, g.groundY - 6);

      if (step >= 1) {
        ctx.strokeStyle = 'rgba(255,183,3,0.35)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(g.lx, g.ly);
        ctx.lineTo(g.occ.x0 + (g.occ.x0 - g.lx) * 2.2, g.occ.y0 + (g.occ.y0 - g.ly) * 2.2);
        ctx.moveTo(g.lx, g.ly);
        ctx.lineTo(g.occ.x1 + (g.occ.x1 - g.lx) * 2.2, g.occ.y1 + (g.occ.y1 - g.ly) * 2.2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      var insetR = Math.min(64, w * 0.16);
      var ix = w - insetR - 18;
      var iy = 18 + insetR;
      ctx.fillStyle = 'rgba(10,16,32,0.85)';
      ctx.beginPath(); ctx.arc(ix, iy, insetR + 6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(147,164,195,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(ix, iy, insetR + 6, 0, Math.PI * 2); ctx.stroke();
      var scale = insetR / 40;
      if (step === 0) {
        ctx.strokeStyle = 'rgba(76,201,240,0.45)';
        ctx.beginPath(); ctx.arc(ix, iy, res.searchR * scale, 0, Math.PI * 2); ctx.stroke();
      }
      if (step >= 1) {
        ctx.strokeStyle = 'rgba(255,183,3,0.55)';
        ctx.beginPath(); ctx.arc(ix, iy, res.penTexels * scale, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.fillStyle = '#4cc9f0';
      ctx.beginPath(); ctx.arc(ix, iy, 3, 0, Math.PI * 2); ctx.fill();
      if (state.showSamples) {
        if (step === 0) {
          var nShow = Math.ceil(phase * 8);
          for (var s = 0; s < nShow; s++) {
            var ss = res.searchSamples[s];
            ctx.fillStyle = ss.blocker ? '#ff6b6b' : '#3ddc97';
            ctx.beginPath();
            ctx.arc(ix + ss.x * res.searchR * scale, iy + ss.y * res.searchR * scale, 2.6, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (step === 2) {
          var nShow2 = Math.ceil(phase * 16);
          for (var s2 = 0; s2 < nShow2; s2++) {
            var ps = res.pcfSamples[s2];
            ctx.fillStyle = ps.lit ? '#3ddc97' : '#ff6b6b';
            ctx.beginPath();
            ctx.arc(ix + ps.x * res.penTexels * scale, iy + ps.y * res.penTexels * scale, 2.4, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      var labels = ['① Blocker Search（8 个 Vogel 盘样本）', '② Penumbra（半影宽度）', '③ PCF（16 个 Vogel 盘样本）'];
      ctx.fillStyle = '#93a4c3';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText(labels[step], 12, 18);
      ctx.fillStyle = '#cfe0fb';
      ctx.fillText('blocker ' + res.nb + '/8 · distM ' + T.fmt(res.distM, 1) + ' · 半影 ' + T.fmt(res.penPx, 1) + ' px · lit ' + T.fmt(res.lit, 2), 12, h - 8);
    }

    function updateReadout() {
      var names = ['Blocker Search', 'Penumbra', 'PCF'];
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">当前步骤</span><span class="v">' + names[stats.step] + '</span></span>' +
        '<span class="kv"><span class="k">blocker 样本</span><span class="v">' + stats.blockers + ' / 8</span></span>' +
        '<span class="kv"><span class="k">平均 blocker 深度</span><span class="v">' + T.fmt(stats.avg, 3) + '</span></span>' +
        '<span class="kv"><span class="k">遮挡距离 distM</span><span class="v">' + T.fmt(stats.distM, 1) + '</span></span>' +
        '<span class="kv"><span class="k">半影宽度</span><span class="v">' + T.fmt(stats.penumbra, 1) + ' px</span></span>' +
        '<span class="kv"><span class="k">PCF 受光比例</span><span class="v">' + T.fmt(stats.lit, 2) + '</span></span>';
    }

    var view = T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      draw(ctx, w, h, time, dt);
      updateReadout();
    }, { animate: true });

    T.controls(controlsEl, [
      { type: 'toggle', name: 'playing', label: '自动播放步骤', value: state.playing, onInput: function (v) { state.playing = v; } },
      { type: 'slider', name: 'step', label: '步骤（暂停时）', min: 0, max: 2, step: 1, value: state.step, format: function (v) { return String(Math.round(v)); }, onInput: function (v) { state.step = Math.round(v); t = state.step * 2; } },
      { type: 'slider', name: 'lightSize', label: '光源半径', min: 0.01, max: 0.12, step: 0.005, value: state.lightSize, format: function (v) { return T.fmt(v, 3); }, onInput: function (v) { state.lightSize = v; } },
      { type: 'slider', name: 'blockerX', label: '遮挡物位置', min: 0.25, max: 0.55, step: 0.01, value: state.blockerX, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.blockerX = v; } },
      { type: 'slider', name: 'probe', label: '接收点位置', min: 0.3, max: 0.9, step: 0.01, value: state.probe, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.probe = v; } },
      { type: 'toggle', name: 'showSamples', label: '显示采样点', value: state.showSamples, onInput: function (v) { state.showSamples = v; } },
    ]);

    view.redraw();
  }

  // ---------------------------------------------------------------------------
  // Chapter registration
  // ---------------------------------------------------------------------------

  T.registerChapter({
    id: 'saltline-post',
    num: '19',
    group: 'Saltline 实战',
    title: '后处理管线：HDR、Bloom、SSAO、体积光与色调映射',
    subtitle: 'Saltline 把场景渲染到 HDR 目标，再用一串全屏 Pass 完成 AO、体积光、Bloom、自动曝光、ACES/AgX、FXAA 与 PCSS 阴影。本章先讲行业标准做法与数学，再对照 Saltline 的实现选择。',

    render: function () {
      var html = [];

      html.push(
        '<style>' +
        '@media (max-width: 640px) {' +
        '  #ch-saltline-post .demo-body { grid-template-columns: 1fr; }' +
        '  #ch-saltline-post .demo-body .controls { border-left: none; border-top: 1px solid var(--border); flex-direction: row; flex-wrap: wrap; align-items: flex-end; gap: 12px 16px; }' +
        '  #ch-saltline-post .demo-body .ctl-row { flex: 1 1 140px; }' +
        '  #ch-saltline-post .stage canvas { height: 240px; }' +
        '  #ch-saltline-post .formula { font-size: 11.5px; }' +
        '  #ch-saltline-post .diagram { padding: 8px; }' +
        '}' +
        '</style>'
      );

      html.push(
        '<div class="callout tip">' +
        '<div class="callout-title">术语解释（先看这一盒）</div>' +
        '<p><strong>HDR（High Dynamic Range，高动态范围）</strong>：颜色值可以超过 1，像真实世界的光一样同时保留很亮和很暗的细节；普通 8 位屏幕只能显示 [0, 1]。</p>' +
        '<p><strong>Pass（全屏通道）</strong>：一次全屏绘制，片元着色器对每个像素做同一件事，像流水线上的一道工序。</p>' +
        '<p><strong>Tonemap（色调映射）</strong>：把 HDR 线性颜色压到 [0, 1] 的过程，像相机把场景亮度“压缩”进照片。</p>' +
        '<p><strong>Bloom（泛光）</strong>：强光在镜头/眼睛里溢出的光晕；做法是提取亮部、模糊、再加回原图。</p>' +
        '<p><strong>SSAO（Screen-Space Ambient Occlusion，屏幕空间环境光遮蔽）</strong>：只用屏幕上的深度图估计“角落有多暗”，像给物体接触处画上柔和的阴影。</p>' +
        '<p><strong>PCSS（Percentage-Closer Soft Shadows，百分比渐近软阴影）</strong>：先找遮挡物离接收面多远，再决定阴影边缘有多软；离得越远，半影越宽。</p>' +
        '<p><strong>FXAA（Fast Approximate Anti-Aliasing，快速近似抗锯齿）</strong>：在最终画面上找亮度突变边缘，沿边缘方向混合像素，让锯齿变柔和。</p>' +
        '<p><strong>ACES（Academy Color Encoding System，学院色彩编码系统）</strong>：电影工业的色调映射标准；<strong>AgX</strong> 是另一种高光滚降更柔和的映射，Saltline 把两者混合使用。</p>' +
        '</div>'
      );

      // =====================================================================
      // Section 1 — Pipeline overview
      // =====================================================================
      html.push(
        '<div class="prose">' +
        '<h3>一、后处理管线总览：HDR 目标与 Pass 顺序</h3>' +
        '<p><strong>行业标准：</strong>现代实时渲染通常先把场景渲染到一张<strong>离屏 HDR 颜色目标</strong>（HDR = High Dynamic Range，高动态范围；离屏目标 = 画到纹理而不是屏幕，也叫 FBO / Framebuffer Object；常见格式 <code>RGBA16F</code>，即每通道 16 位浮点），同时保留深度纹理。光照、材质、天空都在<strong>线性光空间</strong>计算，颜色值可以大于 1（太阳、火焰、高光）。然后依次执行若干<strong>全屏 Pass</strong>（Pass = 一次全屏绘制，像流水线上的一道工序），最后才做<strong>色调映射</strong>（tonemap，把 HDR 压到 [0, 1]）和 <strong>sRGB 输出编码</strong>（显示器使用的非线性颜色编码，给显示器）。</p>' +
        '<p>为什么不能直接画到屏幕？因为屏幕是 8 位、非线性、[0, 1] 的。如果场景阶段就截断到 1.0，Bloom（泛光）就没有“亮部”可提取，曝光也无法把暗部提亮；如果在线性空间直接输出，画面会整体偏暗。HDR 目标把“物理上正确的线性光”与“显示器的编码”解耦。</p>' +
        '<div class="formula">' +
        '  <span class="hl">亮度（luminance）</span>：Y = 0.2126 · R + 0.7152 · G + 0.0722 · B &nbsp;&nbsp;（Rec.709 / sRGB 权重）<br>' +
        '  <span class="hl">sRGB 输出传递函数</span>：<br>' +
        '  C<sub>sRGB</sub> = 12.92 · C &nbsp;&nbsp;(C ≤ 0.0031308)<br>' +
        '  C<sub>sRGB</sub> = 1.055 · C<sup>1/2.4</sup> − 0.055 &nbsp;&nbsp;(C &gt; 0.0031308)' +
        '</div>' +
        '<div class="diagram">' + pipelineSvg() + '<div class="diagram-caption">Saltline 的 Pass 顺序：半分辨率辅助通道（depthHalf / AO / Vol）→ Composite → Motion → Bloom → Adapt → Grade → Final</div></div>' +
        '<p><strong>Saltline 的实现：</strong>管线在 <code>src/post/index.ts</code> 的 <code>createSaltlinePost()</code> 里创建一组 <code>PostTarget</code>，然后每帧按固定顺序调用 <code>ctx.drawPass()</code>。场景颜色是 <code>rgba16f</code>，深度半分辨率是 <code>r16f</code>，AO 是 <code>rgba8</code>，体积光是 <code>rgba16f</code>，Bloom 有 6 级 <code>down</code> 和 5 级 <code>up</code>，自动曝光是两张 1×1 的 <code>rgba16f</code> 乒乓目标，镜头脏污是 512×288 的 <code>rgba8</code>。</p>' +
        '</div>'
      );

      html.push(explainBox(
        '一组离屏渲染目标（纹理），每个 Pass 把结果写进其中一张。',
        '按用途创建：场景 HDR、运动模糊、LDR 输出、半分辨率深度、AO 乒乓、体积光乒乓、Bloom 的 6 级 down / 5 级 up、streak 乒乓、1×1 自动曝光乒乓、镜头脏污。',
        '后续每个 Pass 只需绑定对应的输入/输出目标，不用临时分配显存。'
      ));

      html.push(codeBlock([
        '    targets = {',
        "      scene: ctx.createTarget({ format: 'rgba16f', filter: 'linear' }),",
        "      motion: ctx.createTarget({ format: 'rgba16f', filter: 'linear' }),",
        "      ldr: ctx.createTarget({ format: 'rgba8', filter: 'linear' }),",
        "      depthHalf: ctx.createTarget({ format: 'r16f', filter: 'nearest' }),",
        "      aoA: ctx.createTarget({ format: 'rgba8', filter: 'nearest' }),",
        "      aoB: ctx.createTarget({ format: 'rgba8', filter: 'nearest' }),",
        "      volA: ctx.createTarget({ format: 'rgba16f', filter: 'nearest' }),",
        "      volB: ctx.createTarget({ format: 'rgba16f', filter: 'nearest' }),",
        "      down: Array.from({ length: BLOOM_LEVELS }, () => ctx.createTarget({ format: 'rgba16f', filter: 'linear' })),",
        "      up: Array.from({ length: BLOOM_LEVELS - 1 }, () => ctx.createTarget({ format: 'rgba16f', filter: 'linear' })),",
        "      streakA: ctx.createTarget({ format: 'rgba16f', filter: 'linear' }),",
        "      streakB: ctx.createTarget({ format: 'rgba16f', filter: 'linear' }),",
        '      adapt: [',
        "        ctx.createTarget({ format: 'rgba16f', filter: 'nearest', width: 1, height: 1 }),",
        "        ctx.createTarget({ format: 'rgba16f', filter: 'nearest', width: 1, height: 1 }),",
        '      ],',
        "      dirt: ctx.createTarget({ format: 'rgba8', filter: 'linear', width: 512, height: 288 }),",
        '    }',
      ], { file: 'src/post/index.ts', lines: '399-417', title: 'PostTarget 列表' }));

      html.push(
        '<div class="prose">' +
        '<p>质量开关集中在 <code>readQuality()</code>：URL 参数 <code>?ao=0</code>、<code>?vol=0</code>、<code>?bloom=0</code>、<code>?mb=1</code> 会覆盖默认值；<code>?post=0</code> 则完全跳过整条后处理链，回到前向渲染回退路径（阴影和平面反射仍然保留）。<code>?debugshadow=1</code> 会把阴影贴图直接可视化。</p>' +
        '</div>'
      );

      html.push(explainBox(
        'URL 查询参数（如 <code>?ao=0</code>）和全局质量预设 <code>__G.quality</code>。',
        '先读预设，再用 URL 参数覆盖：<code>ao</code>、<code>volSteps</code>、<code>bloom</code>、<code>motionBlur</code> 各自独立开关。',
        '一个 <code>PostQuality</code> 对象，告诉管线哪些 Pass 要跑、跑多少步。'
      ));

      html.push(codeBlock([
        'function readQuality(): PostQuality {',
        '  const globals = (globalThis as { __G?: { quality?: Partial<PostQuality> } }).__G',
        '  const preset = globals?.quality ?? {}',
        '  const search =',
        "    typeof location !== 'undefined'",
        '      ? new URLSearchParams(location.search)',
        '      : new URLSearchParams()',
        '  return {',
        "    name: preset.name ?? 'high',",
        "    ao: search.get('ao') === '0' ? false : (preset.ao ?? true),",
        "    volSteps: search.get('vol') === '0' ? 0 : (preset.volSteps ?? 10),",
        "    bloom: search.get('bloom') === '0' ? false : (preset.bloom ?? true),",
        "    motionBlur: search.get('mb') === '1' ? true : (preset.motionBlur ?? false),",
        '  }',
        '}',
      ], { file: 'src/post/index.ts', lines: '142-156', title: 'URL 开关与质量预设' }));

      html.push(
        '<div class="prose">' +
        '<p>后处理链是 <strong>opt-in</strong> 的：<code>component.tsx</code> 在挂载时调用 <code>renderer.setPost(pipeline)</code>，并把 <code>surfaceEnv.tonemap</code> 设为 0，让场景着色器输出线性 HDR，把曝光、色调映射和 sRGB 编码全部交给后处理链。这样天空和表面才能在同一线性空间里一致地参与 Bloom 和曝光。组件在创建管线之前还会调用 <code>installGroundReflection(renderer)</code> 安装地面反射预通道并启用阴影，并通过 <code>__saltlineRender.setQuality()</code> 在质量菜单切换时同步阴影贴图、后处理与地面质量。</p>' +
        '</div>'
      );

      html.push(explainBox(
        '渲染器、后处理管线、场景着色器的 <code>surfaceEnv</code>。',
        '如果 <code>?post=0</code> 就清理并返回；否则创建管线、挂到渲染器，并把 <code>surfaceEnv.tonemap</code> 设为 0，让场景只输出线性 HDR。',
        '场景颜色保持线性 HDR，曝光 / 色调映射 / sRGB 全部由后处理链统一负责。'
      ));

      html.push(codeBlock([
        "    // `?post=0` keeps the original's forward-rendering fallback.",
        "    if (search.get('post') === '0') {",
        '      return () => {',
        '        disposeReflection()',
        '        renderer.enableShadows(null)',
        '        if ((globalThis as { __saltlineRender?: RenderHook }).__saltlineRender === renderHook) {',
        '          delete (globalThis as { __saltlineRender?: RenderHook }).__saltlineRender',
        '        }',
        '      }',
        '    }',
        '    pipeline = createSaltlinePost({ fast: fastMode })',
        '    renderer.setPost(pipeline)',
        '    ;(globalThis as { __saltlinePost?: unknown }).__saltlinePost = pipeline',
        '    // The post chain owns exposure, tone mapping and the sRGB transfer; the',
        '    // surface shader must emit linear HDR so the sky and surfaces agree.',
        '    const previousTonemap = surfaceEnv.tonemap',
        '    surfaceEnv.tonemap = 0',
      ], { file: 'src/post/component.tsx', lines: '57-73', title: '?post=0 回退与线性 HDR 约定' }));

      html.push(
        '<div class="callout tip">' +
        '<div class="callout-title">调试开关速查</div>' +
        '<p><code>?post=0</code> 关闭整条后处理链；<code>?ao=0</code> 关闭 SSAO；<code>?vol=0</code> 关闭体积光（<code>volSteps = 0</code>）；<code>?bloom=0</code> 关闭 Bloom 与 streak；<code>?mb=1</code> 开启运动模糊（默认关闭）；<code>?debugshadow=1</code> 输出阴影贴图调试视图。质量预设还会影响 <code>aoTaps</code>（test/low 8、high 12、ultra 16）、<code>volSteps</code>（最低 6）和阴影采样数（low 10、其余 16）。</p>' +
        '</div>'
      );

      // =====================================================================
      // Section 2 — Bloom
      // =====================================================================
      html.push(
        '<div class="prose">' +
        '<h3>二、Bloom：亮部提取、可分离高斯模糊与金字塔</h3>' +
        '<p><strong>行业标准：</strong>Bloom（泛光）模拟镜头/眼睛在强光周围产生的光晕。典型流程是：① <strong>亮部提取</strong>（bright-pass）：用亮度阈值只保留超过阈值的像素；② <strong>模糊</strong>：对亮部做高斯模糊；③ <strong>合成</strong>：把模糊结果加回原图。直接对全分辨率做二维高斯模糊代价很高，所以工业界普遍使用<strong>可分离卷积</strong>（先水平一维、再垂直一维，把 O(n²) 降到 O(2n)）和<strong>降采样金字塔</strong>（每级缩小一半，用多级模糊近似大半径光晕）。</p>' +
        '<div class="formula">' +
        '  <span class="hl">高斯核</span>：G(x) = exp(−x² / (2σ²)) / Σ<sub>k</sub> exp(−k² / (2σ²))<br>' +
        '  <span class="hl">可分离性</span>：G<sub>2D</sub>(x, y) = G(x) · G(y) &nbsp;&nbsp;→ 二维卷积 O(n²) 降为两次一维 O(2n)<br>' +
        '  <span class="hl">亮部提取</span>：L = 0.2126R + 0.7152G + 0.0722B，&nbsp; B = max(L − threshold, 0) / L · C<br>' +
        '  <span class="hl">Karis 平均</span>：w(C) = 1 / (1 + 0.08 · luma(C)) &nbsp;&nbsp;（压低极亮像素的权重，抑制萤火虫）' +
        '</div>' +
        '<div class="diagram">' + bloomPyramidSvg() + '<div class="diagram-caption">Bloom 金字塔：6 级 13-tap 降采样 + 3×3 tent 升采样，外加从 down[2] 分出的水平 streak 分支</div></div>' +
        '<p><strong>Saltline 的实现：</strong>它没有单独的“阈值亮部提取”Pass。降采样链直接从 HDR 场景开始，第一级用 <strong>13-tap 降采样 + 部分 Karis 平均</strong>（<code>uFirst = 1</code>；Karis 平均 = 按亮度给像素降权，避免极亮的“萤火虫”像素把模糊结果弄脏），后续 5 级用普通 13-tap 权重；升采样用 <strong>3×3 tent</strong>（帐篷形权重，中心 4、边 2、角 1）并与同级降采样结果按 <code>uMix = 0.62</code> 混合。最后在 Grade Pass 里用 <code>mix(col, bloom, 0.065)</code> 以很小的权重混入，再叠加镜头脏污（<code>dirt = 0.1</code>）和水平拉丝（<code>streak = 0.03</code>，streak = 沿水平方向拉长的光晕）。只有 streak 分支在 <code>STREAK_FRAGMENT</code> 里用 <code>uThreshold = 2.2</code> 做阈值提取。换句话说，Saltline 用 Karis 平均和极低的混合权重代替了显式阈值——这是实现选择，不是 Bloom 的唯一定义。</p>' +
        '</div>'
      );

      html.push(explainBox(
        'HDR 场景纹理 <code>tSrc</code>、texel 大小 <code>uTexel</code>、是否首级 <code>uFirst</code>。',
        '<strong>DOWN：</strong>取 13 个邻域样本（4 角 + 4 边 + 4 内圈 + 中心），首级用 Karis 加权平均，其余用固定权重；<strong>UP：</strong>对低一级做 3×3 tent 升采样，再和同级 down 按 <code>uMix</code> 混合。',
        '下一级降采样纹理 / 上一级升采样纹理，供金字塔下一道工序使用。'
      ));

      html.push(codeBlock([
        'export const DOWN_FRAGMENT = `${HEADER}${COMMON_GLSL}',
        'uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;',
        'vec3 s(vec2 o){ return min(max(texture(tSrc, vUv + o * uTexel).rgb, vec3(0.0)), vec3(400.0)); }',
        'float kw(vec3 c){ return 1.0 / (1.0 + luma(c) * 0.08); }',
        'void main(){',
        '  vec3 a = s(vec2(-2.0, 2.0)), b = s(vec2(0.0, 2.0)), c = s(vec2(2.0, 2.0));',
        '  vec3 d = s(vec2(-2.0, 0.0)), e = s(vec2(0.0, 0.0)), f = s(vec2(2.0, 0.0));',
        '  vec3 g = s(vec2(-2.0, -2.0)), h = s(vec2(0.0, -2.0)), i = s(vec2(2.0, -2.0));',
        '  vec3 j = s(vec2(-1.0, 1.0)), k = s(vec2(1.0, 1.0)), l = s(vec2(-1.0, -1.0)), m = s(vec2(1.0, -1.0));',
        '  vec3 col;',
        '  if (uFirst > 0.5) {',
        '    // partial Karis average on the first downsample: tames fireflies without killing the sun',
        '    vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;',
        '    float w0 = kw(g0) * 0.125, w1 = kw(g1) * 0.125, w2 = kw(g2) * 0.125, w3 = kw(g3) * 0.125, w4 = kw(g4) * 0.5;',
        '    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);',
        '  } else {',
        '    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;',
        '  }',
        '  fragColor = vec4(col, 1.0);',
        '}',
        '`',
        '',
        '/** 3x3 tent bloom upsample, mixed with the matching downsample level. */',
        'export const UP_FRAGMENT = `${HEADER}${COMMON_GLSL}',
        'uniform sampler2D tLow, tHigh; uniform vec2 uTexel; uniform float uMix;',
        'void main(){',
        '  vec2 o = uTexel;',
        '  vec3 t = texture(tLow, vUv).rgb * 4.0;',
        '  t += (texture(tLow, vUv + vec2(o.x, 0.0)).rgb + texture(tLow, vUv - vec2(o.x, 0.0)).rgb + texture(tLow, vUv + vec2(0.0, o.y)).rgb + texture(tLow, vUv - vec2(0.0, o.y)).rgb) * 2.0;',
        '  t += texture(tLow, vUv + o).rgb + texture(tLow, vUv - o).rgb + texture(tLow, vUv + vec2(o.x, -o.y)).rgb + texture(tLow, vUv + vec2(-o.x, o.y)).rgb;',
        '  t *= 1.0 / 16.0;',
        '  fragColor = vec4(mix(texture(tHigh, vUv).rgb, t, uMix), 1.0);',
        '}',
        '`',
      ], { file: 'src/post/shaders.ts', lines: '245-279', title: 'DOWN_FRAGMENT / UP_FRAGMENT' }));

      html.push(T.shaderTabs(BLOOM_TABS));

      html.push(
        '<div class="demo" id="ch19-pass-demo">' +
        '<div class="demo-head"><span class="demo-tag">DEMO 1</span><h3>后处理 Pass 检查器</h3><span class="demo-hint">Canvas2D · 实时</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch19-pass-canvas" style="width:100%;height:260px;display:block"></canvas>' +
        '<div class="stage-caption"><span>HDR 场景 → AO → Bloom → Tonemap → sRGB → Vignette</span><span>Canvas2D</span></div>' +
        '</div>' +
        '<div class="controls" id="ch19-pass-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch19-pass-readout"></div>' +
        '</div>'
      );

      html.push(
        '<div class="prose">' +
        '<p>上面的演示用 Canvas2D 模拟了一条简化管线：场景先写入浮点 HDR 缓冲（太阳亮度 14，灯 2–3），AO 用深度缓冲做螺旋采样，Bloom 用阈值亮部提取 + 半分辨率可分离高斯模糊，最后做曝光、色调映射、sRGB 和暗角。试着关掉 <strong>Tonemap</strong> 或切换 <strong>Linear clamp</strong>，观察高光如何被截断；把 <strong>Bloom 阈值</strong> 调高，只有太阳和灯会发光。</p>' +
        '</div>'
      );

      html.push(demoBlock(
        'ch19-bloom-demo', 'DEMO 2', 'Bloom 金字塔逐级动画', 'Canvas2D · 动画',
        'Scene → down[0..5]（每级 1/2）→ up[4..0]（3×3 tent + mix）→ Composite', 300
      ));

      html.push(
        '<div class="prose">' +
        '<p>这个动画把 Bloom 金字塔拆成 13 步：先看场景如何一级级缩小（down[0..5]），再看它如何从最小一级逐级放大并和同级 down 混合（up[4..0]），最后合成回场景。拖动 <strong>步骤</strong> 或暂停后逐步观察；关掉 <strong>首级 Karis 平均</strong>，太阳附近的极亮像素会在小图上留下刺眼的“萤火虫”噪点；调 <strong>uMix</strong> 看升采样结果和同级 down 的混合比例。</p>' +
        '</div>'
      );

      // =====================================================================
      // Section 3 — SSAO
      // =====================================================================
      html.push(
        '<div class="prose">' +
        '<h3>三、SSAO：从深度重建位置、半球采样与双边模糊</h3>' +
        '<p><strong>行业标准：</strong>SSAO（Screen-Space Ambient Occlusion，屏幕空间环境光遮蔽）用屏幕空间的深度缓冲近似环境光遮蔽。对每个像素，从深度重建视空间位置 <code>P</code> 和法线 <code>N</code>，在 <code>P</code> 的半球内取若干样本点（半球采样 = 只朝表面外侧上半球取点，像在墙角伸手试探周围有没有遮挡），把样本投影回屏幕并比较深度：如果样本比实际表面更靠近相机，说明它被遮挡，贡献遮蔽。为了减少采样数，通常用<strong>螺旋/半球核</strong>加<strong>噪声旋转</strong>，再做一次<strong>深度感知模糊</strong>（bilateral blur，双边模糊：模糊时同时考虑深度/颜色差异，只混合相近的像素，保留边缘）去掉噪点。</p>' +
        '<div class="formula">' +
        '  <span class="hl">深度线性化</span>：z = near · far / (far − d · (far − near))<br>' +
        '  <span class="hl">视空间位置</span>：P = ((uv · 2 − 1) · tanHalf · z, −z)<br>' +
        '  <span class="hl">法线</span>：n = normalize(cross(dx, dy))，dx/dy 由相邻像素的 P 差分得到<br>' +
        '  <span class="hl">遮蔽累加</span>：f = max(R² − |v|², 0)，&nbsp; sum += f³ · max((v·n − bias) / (|v|² + 0.004), 0)<br>' +
        '  AO = max(0, 1 − intensity · sum · 5 / (R⁶ · N))' +
        '</div>' +
        '<div class="diagram">' + ssaoSvg() + '<div class="diagram-caption">左：视空间半球采样；右：半分辨率深度缓冲、螺旋采样与视空间位置重建</div></div>' +
        '<p><strong>Saltline 的实现：</strong>先跑一个 <code>depthhalf</code> Pass，把全分辨率深度线性化到半分辨率 <code>r16f</code> 目标（用 <code>texelFetch</code> 精确取 2×2 中的左上像素，避免在掠射地面产生条带）。<code>AO_FRAGMENT</code> 用 4 个相邻深度差分重建法线，采样数由 <code>AO_TAPS</code> 决定（test/low 8、high 12、ultra 16），采样半径随深度从 0.6R 增长到 R，旋转角来自 interleaved gradient noise（IGN，交错梯度噪声：一种便宜的空间噪声，用来旋转采样核，避免规则条纹）。AO 结果先做水平、垂直两次 7-tap 深度感知模糊（<code>BLUR_TOL = 0.04</code>），再在 Composite Pass 里用<strong>联合双边上采样</strong>（joint bilateral upsample：把半分辨率结果放大时，用全分辨率深度做引导，避免边缘糊掉）与全分辨率深度对齐。最后，遮蔽只作用于环境光：<code>lit = smoothstep(0.16, 0.85, luma(col) * slExposure())</code>，被太阳直射的像素会淡出 AO，避免亮面出现脏边。</p>' +
        '</div>'
      );

      html.push(explainBox(
        '半分辨率线性深度 <code>tDepthHalf</code>、屏幕 UV、采样半径/强度、texel 大小。',
        '① 从深度重建视空间位置 <code>P</code>；② 用左右/上下相邻深度差分求法线 <code>N</code>；③ 在半球内按螺旋取 <code>AO_TAPS</code> 个样本，投影回屏幕比较深度；④ 累加遮蔽并归一化。',
        '一个 0..1 的 AO 值（1 = 完全受光，0 = 完全遮蔽），写入半分辨率 AO 目标。'
      ));

      html.push(codeBlock([
        'export const AO_FRAGMENT = `${HEADER}${COMMON_GLSL}',
        'uniform sampler2D tDepthHalf; uniform vec2 uTanHalf, uTexel; uniform float uRadius, uIntensity, uAspect;',
        'vec3 vpos(vec2 uv, float z){ return vec3((uv * 2.0 - 1.0) * uTanHalf * z, -z); }',
        'void main(){',
        '  float z0 = texture(tDepthHalf, vUv).r;',
        '  if (z0 < 0.05 || z0 > 140.0) { fragColor = vec4(1.0); return; }',
        '  vec3 P = vpos(vUv, z0);',
        '  vec2 ox = vec2(uTexel.x, 0.0), oy = vec2(0.0, uTexel.y);',
        '  float zl = texture(tDepthHalf, vUv - ox).r, zr = texture(tDepthHalf, vUv + ox).r;',
        '  float zd = texture(tDepthHalf, vUv - oy).r, zu = texture(tDepthHalf, vUv + oy).r;',
        '  vec3 dx = abs(zl - z0) < abs(zr - z0) ? P - vpos(vUv - ox, zl) : vpos(vUv + ox, zr) - P;',
        '  vec3 dy = abs(zd - z0) < abs(zu - z0) ? P - vpos(vUv - oy, zd) : vpos(vUv + oy, zu) - P;',
        '  vec3 n = normalize(cross(dx, dy));',
        '  float R = uRadius * (0.6 + 0.4 * clamp(z0 / 12.0, 0.0, 1.0));',
        '  float rUv = clamp(R / (2.0 * z0 * uTanHalf.y), 3.0 * uTexel.y, 0.14);',
        '  float R2 = R * R;',
        '  float rot = ign(gl_FragCoord.xy) * 6.2831853;',
        '  float sum = 0.0;',
        '  for (int i = 0; i < AO_TAPS; i++) {',
        '    float a = (float(i) + 0.5) / float(AO_TAPS);',
        '    float th = a * 6.2831853 * 3.0 + rot;',
        '    vec2 o = vec2(cos(th), sin(th)) * a * rUv; o.x /= uAspect;',
        '    vec2 uv2 = vUv + o;',
        '    float z2 = texture(tDepthHalf, uv2).r;',
        '    vec3 v = vpos(uv2, z2) - P;',
        '    float vv = dot(v, v), vn = dot(v, n);',
        '    float f = max(R2 - vv, 0.0);',
        '    sum += f * f * f * max((vn - (0.015 + 0.004 * z0)) / (vv + 0.004), 0.0);',
        '  }',
        '  float ao = max(0.0, 1.0 - uIntensity * sum * 5.0 / (R2 * R2 * R2 * float(AO_TAPS)));',
        '  ao = mix(ao, 1.0, smoothstep(70.0, 140.0, z0));',
        '  fragColor = vec4(ao, ao, ao, 1.0);',
        '}',
        '`',
      ], { file: 'src/post/shaders.ts', lines: '64-98', title: 'AO_FRAGMENT' }));

      html.push(T.shaderTabs(SSAO_TABS));

      html.push(demoBlock(
        'ch19-ssao-demo', 'DEMO 3', 'SSAO 半球采样交互', 'Canvas2D · 动画',
        '侧视图：地面点 P、法线 N、半球采样点；红色 = 被墙遮挡，绿色 = 未遮挡', 280
      ));

      html.push(
        '<div class="prose">' +
        '<p>拖动 <strong>探针位置</strong> 让 P 靠近或远离墙：越靠近墙，落在墙里的红色样本越多，AO 越暗。调 <strong>采样数</strong> 看样本密度对噪点的影响；调 <strong>半球半径 R</strong> 看遮蔽范围；打开 <strong>旋转采样核</strong> 模拟 IGN 噪声旋转，避免规则条纹。这个 2D 侧视图是真实 3D 半球采样的简化版，但“样本被遮挡 → 累加遮蔽 → AO 变暗”的逻辑完全一致。</p>' +
        '</div>'
      );

      // =====================================================================
      // Section 4 — Volumetric light
      // =====================================================================
      html.push(
        '<div class="prose">' +
        '<h3>四、体积光：Raymarching、透射率与相位函数</h3>' +
        '<p><strong>行业标准：</strong>体积光（volumetric light scattering）把空气当作参与介质：光在传播时被介质吸收/散射（消光系数 σ），同时太阳光被介质散射进相机（内散射）。沿视线做<strong>光线步进</strong>（raymarching：沿视线一小步一小步采样，像在雾里用手电筒一段段照过去），每一步用<strong>透射率</strong> <code>T</code>（transmittance：光穿过介质后还剩多少，T=1 完全透明，T=0 完全被挡住）衰减，累加该步的内散射贡献。散射的方向性用 <strong>Henyey-Greenstein 相位函数</strong>（phase function：描述光被介质散射后更偏向哪个方向）描述：<code>g</code> 越接近 1，光越集中在前向（逆光看太阳时出现明显光晕）。阴影贴图提供可见性 <code>V(t)</code>，让光束被遮挡物切出形状。</p>' +
        '<div class="formula">' +
        '  <span class="hl">透射率</span>：T(t) = exp(−∫<sub>0</sub><sup>t</sup> σ(s) ds)<br>' +
        '  <span class="hl">内散射积分</span>：L = ∫<sub>0</sub><sup>D</sup> T(t) · σ<sub>s</sub>(t) · p(θ) · L<sub>sun</sub> · V(t) dt<br>' +
        '  <span class="hl">HG 相位函数</span>：p(μ, g) = (1 − g²) / (4π · (1 + g² − 2gμ)<sup>3/2</sup>)，&nbsp; μ = dot(rd, sunDir)<br>' +
        '  <span class="hl">非均匀步长</span>：t<sub>i</sub> = maxD · f · (0.35 + 0.65 f)，&nbsp; f = (i + 1) / N &nbsp;&nbsp;（近处更密）<br>' +
        '  <span class="hl">单步更新</span>：T<sub>i</sub> = exp(−ext · ds)，&nbsp; acc += T · src · (1 − T<sub>i</sub>)，&nbsp; T *= T<sub>i</sub>' +
        '</div>' +
        '<div class="diagram">' + volumetricSvg() + '<div class="diagram-caption">沿视线步进：采样点近密远疏，透射率 T(t) 指数衰减，阴影贴图决定每个采样点是否被太阳照亮</div></div>' +
        '<p><strong>Saltline 的实现：</strong><code>VOL_FRAGMENT</code> 在半分辨率运行；<code>VOL_STEPS</code> 在 <code>readQuality()</code> 里的回退值是 10，质量预设按档位给 10–40，创建管线时下限钳到 6。它用<strong>双瓣相位</strong>：<code>hg(mu, 0.78) * 0.55 + hg(mu, 0.25) * 0.45</code>，紧前向瓣负责朝太阳的金色光晕，宽瓣让侧向光束也可见。步长按 <code>t1 = maxD * f * (0.35 + 0.65 * f)</code> 分布，并用 IGN（交错梯度噪声）抖动采样起点；每个采样点用阴影贴图做 <code>sunVis()</code> 可见性测试。着色器里还预留了“棚屋”室内尘埃盒：<code>uBoxMin/uBoxMax</code> 内用 <code>uBoxDust</code> 增加尘埃密度并降低环境光，但当前 <code>post/index.ts</code> 把 <code>uBoxDust</code> 初始化为 0、盒范围是 ±1e6 的空区间（<code>TUNE.volInteriorDust = 6</code> 暂未接线），所以这个分支实际处于关闭状态。超过 <code>uMaxDist</code> 的远处几何用解析的指数雾延续到地平线颜色。结果写入 <code>vec4(acc, T)</code>，经 7-tap 深度感知模糊（<code>BLUR_TOL = 0.30</code>）后，在 Composite 里用 <code>col = col * vol.a + vol.rgb</code> 合成。</p>' +
        '</div>'
      );

      html.push(explainBox(
        '半分辨率深度、阴影贴图、相机位置/朝向、太阳方向与颜色、消光系数 σ、步数 <code>VOL_STEPS</code>。',
        '① 从深度重建视线方向 <code>rd</code> 和最大距离；② 用双瓣 HG 相位算散射方向性；③ 沿视线按“近密远疏”的步长循环：查阴影贴图得到可见性，算消光 <code>ext</code> 和透射率 <code>Ti</code>，累加 <code>T · src · (1 − Ti)</code>，再更新 <code>T *= Ti</code>；④ 远处用解析雾延续。',
        '<code>vec4(acc, T)</code>：RGB 是累积散射光，A 是剩余透射率，供 Composite 合成。'
      ));

      html.push(codeBlock([
        'export const VOL_FRAGMENT = `${HEADER}${COMMON_GLSL}',
        '// ... uniforms: tDepthHalf, tShadow, uShadowMatrix, uCamWorld, uCamPos, uSunRad, uAmb, uTanHalf, uMaxDist, uSigma, uBoxMin/uBoxMax ...',
        'float shape(float h){ return 0.30 + 0.70 * exp(-max(h, 0.0) / 5.5); }',
        'float hg(float mu, float g){ float g2 = g * g; return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5)); }',
        'float sunVis(vec3 p){',
        '  vec4 sp = uShadowMatrix * vec4(p, 1.0);',
        '  vec3 ndc = sp.xyz / sp.w;',
        '  vec3 uvz = ndc * 0.5 + 0.5;',
        '  if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z > 1.0 || uvz.z < 0.0) return 1.0;',
        '  float d = texture(tShadow, uvz.xy).r;',
        '  return step(uvz.z - 0.0006, d);',
        '}',
        'void main(){',
        '  float z = texture(tDepthHalf, vUv).r;',
        '  if (z < 0.05) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }',
        '  vec3 vd = vec3((vUv * 2.0 - 1.0) * uTanHalf, -1.0);',
        '  vec3 rd = normalize(mat3(uCamWorld) * vd);',
        '  float dist = z * length(vd);',
        '  float maxD = min(dist, z > uFarZ * 0.97 ? uMaxDist * 0.55 : uMaxDist);',
        '  float mu = dot(rd, uSunDir);',
        '  // two-lobe phase: tight forward lobe + broad lobe',
        '  float ph = min(hg(mu, 0.78) * 0.55 + hg(mu, 0.25) * 0.45, 1.15);',
        '  float j = ign(gl_FragCoord.xy);',
        '  vec3 acc = vec3(0.0); float T = 1.0; float tPrev = 0.0;',
        '  for (int i = 0; i < VOL_STEPS; i++) {',
        '    float f = (float(i) + 1.0) / float(VOL_STEPS);',
        '    float t1 = maxD * f * (0.35 + 0.65 * f);              // denser sampling near the eye',
        '    float ds = t1 - tPrev;',
        '    vec3 p = uCamPos + rd * (tPrev + ds * j);',
        '    float sh = uHasShadow > 0.5 ? sunVis(p) : 1.0;',
        '    vec3 bq = step(uBoxMin, p) * step(p, uBoxMax); float inb = bq.x * bq.y * bq.z;',
        '    float ext = uSigma * shape(p.y) * (1.0 + uBoxDust * inb);',
        '    float Ti = exp(-ext * ds);',
        '    float nearW = mix(2.3, 0.55, smoothstep(4.0, 85.0, tPrev + ds * j));',
        '    vec3 src = uSunRad * (ph * sh * mix(nearW, 1.6, inb)) + uAmb * (0.40 + 0.60 * sh) * mix(1.0, 0.22, inb);',
        '    acc += T * src * (1.0 - Ti);',
        '    T *= Ti; tPrev = t1;',
        '  }',
        '  // ... analytic far-haze continuation for dist > uMaxDist (horizonColor)',
        '  fragColor = vec4(acc, T);',
        '}',
        '`',
      ], { file: 'src/post/shaders.ts', lines: '101-163', title: 'VOL_FRAGMENT（节选）' }));

      html.push(T.shaderTabs(VOL_TABS));

      html.push(
        '<div class="demo" id="ch19-vol-demo">' +
        '<div class="demo-head"><span class="demo-tag">DEMO 4</span><h3>体积光 Raymarching</h3><span class="demo-hint">Canvas2D · 实时</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch19-vol-canvas" style="width:100%;height:280px;display:block"></canvas>' +
        '<div class="stage-caption"><span>侧视图：相机 → 射线 → 采样点；黄色 = 被太阳照亮，紫色 = 被遮挡</span><span>Canvas2D</span></div>' +
        '</div>' +
        '<div class="controls" id="ch19-vol-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch19-vol-readout"></div>' +
        '</div>'
      );

      html.push(
        '<div class="prose">' +
        '<p>拖动 <strong>步数</strong> 观察采样点密度对光束质量的影响；调高 <strong>消光系数 σ</strong> 会让透射率 <code>T</code> 更快衰减、远处更暗；调高 <strong>g</strong> 会让朝太阳方向的相位峰值更尖锐。左下角的小图是透射率 <code>T(t)</code> 随距离的衰减曲线。</p>' +
        '</div>'
      );

      // =====================================================================
      // Section 5 — Motion blur & auto exposure
      // =====================================================================
      html.push(
        '<div class="prose">' +
        '<h3>五、运动模糊与自动曝光</h3>' +
        '<p><strong>运动模糊（行业标准）：</strong>用上一帧的视图投影矩阵把当前像素的世界位置重投影回上一帧屏幕，得到速度向量 <code>vel = (uv − uv_prev) · shutter</code>（velocity buffer = 速度缓冲：记录每个像素这一帧相对上一帧移动了多少；shutter = 快门：控制曝光时间长短的比例），然后沿速度方向做多次采样平均。关键是<strong>深度测试</strong>：只混合同一深度层的像素，否则前景会拖到背景上。Saltline 的 <code>MOTION_FRAGMENT</code> 用 9 个采样点，速度长度小于 0.75 像素时直接跳过，并把速度限制在 0.018 以内；<code>uShutter = min(0.5, 1/190 / dt)</code> 把快门时间换算成帧间比例。运动模糊默认关闭；<code>?mb=1</code> 可强制开启，<code>high</code>/<code>ultra</code> 质量预设也默认开启。</p>' +
        '<div class="formula">' +
        '  <span class="hl">重投影</span>：uv<sub>prev</sub> = project(prevViewProj · worldPos)<br>' +
        '  <span class="hl">速度</span>：vel = (uv − uv<sub>prev</sub>) · shutter<br>' +
        '  <span class="hl">沿速度模糊</span>：C<sub>out</sub> = (1/N) Σ<sub>i</sub> C(uv + vel · ((i + 0.5 + j)/N − 0.5)) · w<sub>depth</sub>' +
        '</div>' +
        '<p><strong>自动曝光（行业标准）：</strong>人眼和相机都会适应亮度。实时渲染常用<strong>对数平均亮度</strong>（log-average luminance：用几何平均估计场景亮度，避免极亮像素主导）作为场景亮度估计，再用 <code>key / L_avg</code> 计算曝光倍率，并限制在 <code>[minE, maxE]</code> 之间。为了避免曝光突变，用时间常数 <code>τ</code> 做指数平滑：<code>a_t = mix(a_{t−1}, L_avg, 1 − exp(−Δt/τ))</code>。Saltline 用两张 1×1 的 <code>rgba16f</code> 目标<strong>乒乓</strong>（ping-pong：两张目标轮流读写，保存上一帧状态）保存 <code>(亮度, 太阳可见性)</code>，在 <code>ADAPT_FRAGMENT</code> 里用 7×5 的中心加权网格做测光，并用 12 个 <strong>Vogel 盘</strong>（Vogel disk：一种均匀分布的螺旋采样点，用很少的样本覆盖圆盘）采样点估计太阳是否被遮挡（用于镜头光晕）。</p>' +
        '<div class="formula">' +
        '  <span class="hl">对数平均</span>：L<sub>avg</sub> = exp( (1/N) Σ ln(max(L<sub>i</sub>, 10<sup>−4</sup>)) )<br>' +
        '  <span class="hl">曝光</span>：exposure = clamp( (key / L<sub>avg</sub>)<sup>0.85</sup>, minE, maxE )<br>' +
        '  <span class="hl">时间平滑</span>：a<sub>t</sub> = mix(a<sub>t−1</sub>, L<sub>avg</sub>, 1 − exp(−Δt / τ))<br>' +
        '  <span class="hl">最终曝光</span>：slExposure() = uExposure · mix(1, clamp((key / a)<sup>0.85</sup>, minE, maxE), uAuto)' +
        '</div>' +
        '</div>'
      );

      html.push(explainBox(
        '当前颜色 <code>tColor</code>、深度 <code>tDepth</code>、当前/上一帧的视图投影逆矩阵、快门 <code>uShutter</code>。',
        '① 用深度重建世界位置 <code>wp</code>；② 用上一帧视图投影重投影得到 <code>puv</code>，算速度 <code>vel = (uv − puv) · shutter</code>；③ 速度太小就跳过；④ 沿速度取 9 个样本，跳过天空（深度 &lt; 0.05），求平均。',
        '沿运动方向被拉长/模糊后的颜色。'
      ));

      html.push(codeBlock([
        'export const MOTION_FRAGMENT = `${HEADER}${COMMON_GLSL}',
        'uniform sampler2D tColor, tDepth; uniform mat4 uInvViewProj, uPrevViewProj; uniform float uShutter; uniform vec2 uRes;',
        'void main(){',
        '  vec4 c0 = texture(tColor, vUv);',
        '  float d = texture(tDepth, vUv).r;',
        '  if (d < 0.05) { fragColor = c0; return; }',
        '  vec4 wp = uInvViewProj * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); wp /= wp.w;',
        '  vec4 pc = uPrevViewProj * wp;',
        '  vec2 puv = pc.xy / max(pc.w, 1e-4) * 0.5 + 0.5;',
        '  vec2 vel = (vUv - puv) * uShutter;',
        '  float len = length(vel);',
        '  if (pc.w <= 0.0 || len * uRes.y < 0.75) { fragColor = c0; return; }',
        '  vel *= min(1.0, 0.018 / len);',
        '  float j = ign(gl_FragCoord.xy) - 0.5;',
        '  vec3 acc = c0.rgb; float ws = 1.0;',
        '  for (int i = 0; i < 9; i++) {',
        '    vec2 uv = vUv + vel * ((float(i) + 0.5 + j) / 9.0 - 0.5);',
        '    float w = texture(tDepth, uv).r < 0.05 ? 0.0 : 1.0;',
        '    acc += texture(tColor, uv).rgb * w; ws += w;',
        '  }',
        '  fragColor = vec4(acc / ws, 1.0);',
        '}',
        '`',
      ], { file: 'src/post/shaders.ts', lines: '220-242', title: 'MOTION_FRAGMENT' }));

      html.push(T.shaderTabs(MOTION_TABS));

      html.push(demoBlock(
        'ch19-motion-demo', 'DEMO 5', '运动模糊与速度缓冲动画', 'Canvas2D · 动画',
        '上：当前帧 + 速度向量（箭头）与采样点；下：沿速度采样 9 次后的模糊结果', 280
      ));

      html.push(
        '<div class="prose">' +
        '<p>上图的箭头就是速度向量 <code>vel</code>：物体移动越快、<strong>快门 shutter</strong> 越大，箭头越长，模糊越明显。下图把 9 个采样点沿箭头排开并叠加；打开 <strong>深度测试</strong> 时，落在天空（深度 0）的样本会被跳过，避免前景拖到天空上；关掉它就能看到“拖影”越过地平线。调 <strong>采样数</strong> 看少量样本如何产生重影。</p>' +
        '</div>'
      );

      html.push(explainBox(
        '上一帧的 1×1 亮度历史 <code>tPrev</code>、当前帧亮度图 <code>tLum</code>、深度图、太阳屏幕位置。',
        '① 用 7×5 中心加权网格求对数平均亮度 <code>avg</code>；② 用 12 个 Vogel 盘样本估计太阳可见性；③ 用 <code>uRate</code> 把 <code>avg</code> 和上一帧历史做指数平滑；④ 写入 <code>(a, vis)</code>。',
        '新的 1×1 历史纹理：R = 适应亮度 <code>a</code>，G = 太阳可见性，供下一帧和 Grade 使用。'
      ));

      html.push(codeBlock([
        'export const ADAPT_FRAGMENT = `${HEADER}${COMMON_GLSL}',
        'uniform sampler2D tPrev, tLum, tDepth; uniform vec2 uSunUv; uniform float uSunOn, uRate, uVisRate, uAspect;',
        'void main(){',
        '  float ls = 0.0, ws = 0.0;',
        '  for (int y = 0; y < 5; y++) for (int x = 0; x < 7; x++) {',
        '    vec2 uv = (vec2(float(x), float(y)) + 0.5) / vec2(7.0, 5.0);',
        '    vec2 c = uv - 0.5;',
        '    float w = 1.0 - 0.75 * smoothstep(0.1, 0.55, length(c));       // centre-weighted metering',
        '    float l = luma(texture(tLum, uv).rgb);',
        '    ls += log(max(l, 1e-4)) * w; ws += w;',
        '  }',
        '  float avg = clamp(exp(ls / ws), 0.002, 40.0);',
        '  float vis = 0.0;',
        '  for (int i = 0; i < 12; i++) {',
        '    float r = sqrt((float(i) + 0.5) / 12.0) * 0.011; float th = float(i) * 2.39996323;',
        '    vec2 uv = uSunUv + vec2(cos(th) / uAspect, sin(th)) * r;',
        '    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) vis += 1.0;',
        '    else vis += step(0.99999, texture(tDepth, uv).r);',
        '  }',
        '  vis = vis / 12.0 * uSunOn;',
        '  vec4 prev = texture(tPrev, vec2(0.5));',
        '  float a = mix(prev.r, avg, uRate);',
        '  if (!(a > 0.0) || a > 1e4) a = avg;                                 // NaN / first-frame guard',
        '  float v = mix(prev.g, vis, uVisRate);',
        '  if (!(v >= 0.0)) v = vis;',
        '  fragColor = vec4(a, v, 0.0, 1.0);',
        '}',
        '`',
      ], { file: 'src/post/shaders.ts', lines: '299-326', title: 'ADAPT_FRAGMENT' }));

      html.push(T.shaderTabs(ADAPT_TABS));

      html.push(demoBlock(
        'ch19-exposure-demo', 'DEMO 6', '自动曝光适应动画', 'Canvas2D · 动画',
        '左：固定曝光 vs 自动曝光预览；右：对数亮度历史（黄虚线=目标，绿线=适应值 a）', 280
      ));

      html.push(
        '<div class="prose">' +
        '<p>切换 <strong>场景亮度</strong>（暗室内 / 黄昏 / 明亮室外），观察绿色适应曲线 <code>a</code> 如何按时间常数 <code>τ</code> 慢慢追上黄色目标线：<code>τ</code> 越大，眼睛/相机适应越慢。关掉 <strong>自动曝光</strong>，固定曝光 1.0 在暗场景会一片黑、在亮场景会过曝；打开后曝光倍率自动把画面拉回可读范围。调 <strong>曝光键值 key</strong> 可以整体提亮或压暗目标。</p>' +
        '</div>'
      );

      html.push(codeBlock([
        '    const adaptFast = frameCount < 2 || fast',
        '    const rate = adaptFast ? (frameCount < 2 ? 1 : 0.6) : 1 - Math.exp(-frame.dt / TUNE.adaptTau)',
        '    const visRate = adaptFast ? 1 : 1 - Math.exp(-frame.dt / 0.12)',
      ], { file: 'src/post/index.ts', lines: '769-771', title: '曝光适应速率（fast 模式 vs 时间常数）' }));

      // =====================================================================
      // Section 6 — Tonemapping
      // =====================================================================
      html.push(
        '<div class="prose">' +
        '<h3>六、色调映射：ACES、AgX 与 sRGB</h3>' +
        '<p><strong>行业标准：</strong>色调映射（tonemap）把 HDR 线性颜色压到 [0, 1] 显示范围，同时尽量保留高光层次和对比度。最简单的 <strong>Reinhard</strong> 是 <code>L / (1 + L)</code>；电影工业常用的 <strong>ACES</strong>（Academy Color Encoding System，学院色彩编码系统）用一组输入/输出矩阵把颜色转到 ACES 色域，经过 RRT+ODT（参考渲染变换 + 输出显示变换）的有理函数拟合（Hill 拟合），再转回 sRGB；<strong>AgX</strong> 则用 log2 编码 + 对比度多项式 + inset/outset 矩阵，高光滚降更柔和。最后必须做 <strong>sRGB 输出编码</strong>（显示器使用的非线性颜色编码），否则画面会偏暗。</p>' +
        '<div class="formula">' +
        '  <span class="hl">Reinhard</span>：L<sub>out</sub> = L / (1 + L)<br>' +
        '  <span class="hl">ACES（Hill 拟合）</span>：<br>' +
        '  v = inM · (C · 1.3)<br>' +
        '  RRTODT(v) = (v(v + 0.0245786) − 0.000090537) / (v(0.983729v + 0.4329510) + 0.238081)<br>' +
        '  C<sub>out</sub> = clamp(outM · RRTODT(v), 0, 1)<br>' +
        '  <span class="hl">sRGB</span>：C<sub>sRGB</sub> = mix(12.92C, 1.055C<sup>1/2.4</sup> − 0.055, step(0.0031308, C))' +
        '</div>' +
        '<p><strong>Saltline 的实现：</strong><code>GRADE_FRAGMENT</code> 先做径向色差（<code>uCA = 0.0013</code>）、Bloom 混合、镜头脏污、streak、太阳光晕/鬼影，再乘曝光。色调映射用 <code>mix(slAces(col), slAgx(col), uAgxMix)</code>，<code>uAgxMix = 0.25</code>：以 ACES 为主，混入 25% 的 AgX 让高光更柔和地滚向白色。之后是显示线性空间的调色：青绿阴影/暖色高光分离色调、S 曲线、抬黑、饱和度、暗角（<code>0.3</code>）、受伤红边、淡出，最后 <code>toSRGB()</code>。注意 <code>slAgx</code> 内部已经包含一次 <code>pow(2.2)</code>，这是 Saltline 的实现细节；下面的曲线演示为了公平比较，把 AgX 归一化到显示线性空间后再统一做 sRGB 编码。</p>' +
        '</div>'
      );

      html.push(explainBox(
        '线性 HDR 颜色 <code>c</code>（已经乘过曝光）。',
        '① 乘 1.3 后用 <code>inM</code> 转到 ACES 色域；② 用 <code>slRRTODT</code> 有理函数做高光压缩；③ 用 <code>outM</code> 转回 sRGB 色域并 clamp 到 [0,1]；④ <code>toSRGB</code> 做显示器传递函数。',
        '可以直接显示在 8 位屏幕上的 [0,1] 颜色。'
      ));

      html.push(codeBlock([
        'vec3 slRRTODT(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }',
        'vec3 slAces(vec3 c){',
        '  const mat3 inM = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));',
        '  const mat3 outM = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));',
        '  return clamp(outM * slRRTODT(inM * (c * 1.3)), 0.0, 1.0);',
        '}',
        'vec3 toSRGB(vec3 c){ return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }',
      ], { file: 'src/post/shaders.ts', lines: '379-384', title: 'slAces / toSRGB' }));

      html.push(T.shaderTabs(ACES_TABS));

      html.push(
        '<div class="demo" id="ch19-tonemap-demo">' +
        '<div class="demo-head"><span class="demo-tag">DEMO 7</span><h3>色调映射曲线对比</h3><span class="demo-hint">Canvas2D · 实时</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch19-tonemap-canvas" style="width:100%;height:260px;display:block"></canvas>' +
        '<div class="stage-caption"><span>横轴：输入线性亮度 L ∈ [0, 8]；纵轴：输出</span><span>Canvas2D</span></div>' +
        '</div>' +
        '<div class="controls" id="ch19-tonemap-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch19-tonemap-readout"></div>' +
        '</div>'
      );

      html.push(
        '<div class="prose">' +
        '<p>拖动 <strong>输入亮度 L</strong> 看四条曲线在同一输入下的输出差异：Linear clamp 在 1.0 处硬截断；Reinhard 平滑但高光偏灰；ACES 对比更强、亮部更有“烧灼感”；ACES/AgX 混合的高光滚降更柔和。切换 <strong>sRGB 编码</strong> 可以直观看到为什么线性输出必须做传递函数。</p>' +
        '</div>'
      );

      // =====================================================================
      // Section 7 — FXAA & final pass
      // =====================================================================
      html.push(
        '<div class="prose">' +
        '<h3>七、FXAA 与最终 Pass</h3>' +
        '<p><strong>行业标准：</strong>FXAA（Fast Approximate Anti-Aliasing，快速近似抗锯齿）是一种后处理抗锯齿：用亮度差检测边缘，估计边缘方向，然后沿垂直方向做几次采样并混合，从而在不增加几何采样的情况下柔化锯齿。它通常和锐化（unsharp mask，反锐化掩模：用原图减去模糊图来增强边缘）、胶片颗粒、抖动（dither：加一点点噪声，打散 8 位颜色渐变里的色带）一起放在最终 Pass。Saltline 的 <code>GRADE_FRAGMENT</code> 把亮度写进 <code>fragColor.a</code>，<code>FINAL_FRAGMENT</code> 直接读 alpha 做 FXAA，省掉一次亮度计算。</p>' +
        '<div class="formula">' +
        '  <span class="hl">边缘检测</span>：contrast = lMax − lMin，&nbsp; 阈值 = max(0.0312, lMax · 0.10)<br>' +
        '  <span class="hl">方向</span>：dir = (−((NW+NE) − (SW+SE)), (NW+SW) − (NE+SE))<br>' +
        '  <span class="hl">混合</span>：A = 0.5·(C(uv + dir/6) + C(uv + dir/3))，&nbsp; B = 0.5A + 0.25·(C(uv − dir/2) + C(uv + dir/2))<br>' +
        '  <span class="hl">选择</span>：B.a 超出 [lMin, lMax] 时取 A，否则取 B' +
        '</div>' +
        '<p><strong>Saltline 的实现：</strong>FXAA 之后是轻量 unsharp mask（在强边缘处自动减弱，避免和 FXAA 打架）、按亮度加权的动态胶片颗粒（<code>uGrain = 0.02</code>），以及 <code>±1/255</code> 的抖动来消除天空渐变的色带（banding）。最终 Pass 直接输出到屏幕（<code>target: null</code>）。</p>' +
        '</div>'
      );

      html.push(explainBox(
        '最终 LDR 颜色 <code>tSrc</code>（alpha 通道存了亮度）、texel 大小、时间、颗粒/锐化/FXAA 开关。',
        '① 取中心 + 四角 5 个像素的亮度，算 <code>lMin/lMax/contrast</code>；② 对比度超过阈值时，用四角亮度差估计边缘方向 <code>dir</code>；③ 沿 <code>dir</code> 取 A/B 两组样本并选择；④ 叠加锐化、胶片颗粒和抖动。',
        '最终输出到屏幕的 [0,1] 颜色。'
      ));

      html.push(codeBlock([
        'export const FINAL_FRAGMENT = `${HEADER}${COMMON_GLSL}',
        'uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uTime, uGrain, uSharpen, uFxaa;',
        'void main(){',
        '  vec4 M = texture(tSrc, vUv);',
        '  vec3 col = M.rgb;',
        '  vec4 NW = texture(tSrc, vUv + vec2(-1.0, -1.0) * uTexel), NE = texture(tSrc, vUv + vec2(1.0, -1.0) * uTexel);',
        '  vec4 SW = texture(tSrc, vUv + vec2(-1.0, 1.0) * uTexel), SE = texture(tSrc, vUv + vec2(1.0, 1.0) * uTexel);',
        '  float lMin = min(M.a, min(min(NW.a, NE.a), min(SW.a, SE.a)));',
        '  float lMax = max(M.a, max(max(NW.a, NE.a), max(SW.a, SE.a)));',
        '  float contrast = lMax - lMin;',
        '  if (uFxaa > 0.5 && contrast > max(0.0312, lMax * 0.10)) {',
        '    vec2 dir = vec2(-((NW.a + NE.a) - (SW.a + SE.a)), (NW.a + SW.a) - (NE.a + SE.a));',
        '    float dirReduce = max((NW.a + NE.a + SW.a + SE.a) * 0.03125, 0.0078125);',
        '    float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);',
        '    dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * uTexel;',
        '    vec4 A = 0.5 * (texture(tSrc, vUv + dir * (1.0 / 3.0 - 0.5)) + texture(tSrc, vUv + dir * (2.0 / 3.0 - 0.5)));',
        '    vec4 B = A * 0.5 + 0.25 * (texture(tSrc, vUv - dir * 0.5) + texture(tSrc, vUv + dir * 0.5));',
        '    col = (B.a < lMin || B.a > lMax) ? A.rgb : B.rgb;',
        '  }',
        '  // light unsharp mask, backed off on strong edges (those belong to FXAA)',
        '  vec3 blur = (NW.rgb + NE.rgb + SW.rgb + SE.rgb) * 0.25;',
        '  col += (M.rgb - blur) * uSharpen * (1.0 - smoothstep(0.04, 0.22, contrast));',
        '  // animated, luminance-weighted film grain',
        '  vec2 seed = gl_FragCoord.xy + fract(uTime * vec2(7.31, 3.17)) * vec2(311.7, 173.3);',
        '  float g = hash12(seed) + hash12(seed + 57.3) - 1.0;',
        '  float l = dot(col, vec3(0.299, 0.587, 0.114));',
        '  col += g * uGrain * mix(1.0, 0.30, smoothstep(0.25, 0.9, l)) * (0.35 + 0.65 * smoothstep(0.0, 0.08, l));',
        '  // dither against banding in the sky gradients',
        '  col += (hash12(gl_FragCoord.xy * 1.37 + 11.0) + hash12(gl_FragCoord.xy * 0.71 + 3.0) - 1.0) / 255.0;',
        '  fragColor = vec4(col, 1.0);',
        '}',
        '`',
      ], { file: 'src/post/shaders.ts', lines: '461-492', title: 'FINAL_FRAGMENT' }));

      html.push(T.shaderTabs(FXAA_TABS));

      html.push(demoBlock(
        'ch19-fxaa-demo', 'DEMO 8', 'FXAA 边缘检测动画', 'Canvas2D · 动画',
        '左：原始锯齿边缘（像素网格）；右：FXAA 后；蓝框 = 探针像素，黄箭头 = 估计的边缘方向', 280
      ));

      html.push(
        '<div class="prose">' +
        '<p>探针像素在网格上自动移动，蓝框标出当前像素，黄箭头是 FXAA 估计的边缘方向。左图是原始阶梯状锯齿，右图是沿边缘方向混合后的结果；关掉 <strong>FXAA 开关</strong> 对比两图。调 <strong>边缘斜率</strong> 改变锯齿形状，调 <strong>边缘阈值</strong> 看哪些像素会被判定为“需要混合”。</p>' +
        '</div>'
      );

      // =====================================================================
      // Section 8 — PCSS shadows
      // =====================================================================
      html.push(
        '<div class="prose">' +
        '<h3>八、PCSS 软阴影：Blocker Search 与可变半径 PCF</h3>' +
        '<p><strong>行业标准：</strong>阴影贴图从光源视角渲染一张深度图，主 Pass 把世界坐标变换到光源裁剪空间，比较当前深度与深度图。硬阴影只做一次比较，边缘锯齿明显；<strong>PCF</strong>（Percentage-Closer Filtering，百分比渐近过滤：在阴影贴图邻域取多个样本求平均，得到固定宽度的软阴影）在邻域取 N 个样本做平均，得到固定宽度的软边；<strong>PCSS</strong>（Percentage-Closer Soft Shadows，百分比渐近软阴影）先做 <strong>blocker search</strong>（遮挡物搜索：在阴影贴图邻域找遮挡物并求平均深度），再根据“接收面到遮挡物的距离”动态决定 PCF 半径：离遮挡物越远，半影（penumbra，阴影边缘的模糊过渡区）越宽，本影（umbra，完全被挡住的区域）越窄。这符合真实面光源的几何关系。</p>' +
        '<div class="formula">' +
        '  <span class="hl">PCF</span>：shadow = (1/N) Σ<sub>i</sub> step(z<sub>receiver</sub> + bias, z<sub>map</sub>(uv + o<sub>i</sub>))<br>' +
        '  <span class="hl">PCSS 半影</span>：d<sub>b</sub> = avg(blocker depths)，&nbsp; w = clamp((d<sub>r</sub> − d<sub>b</sub>) · k, w<sub>min</sub>, w<sub>max</sub>)<br>' +
        '  <span class="hl">Vogel 盘</span>：r<sub>i</sub> = √((i + 0.5)/N)，&nbsp; θ<sub>i</sub> = i · 2.39996323 + φ<br>' +
        '  <span class="hl">接收面深度偏移</span>：z<sub>r</sub> = z + bias − (|dz<sub>x</sub>|·texel<sub>x</sub> + |dz<sub>y</sub>|·texel<sub>y</sub>) · 0.35' +
        '</div>' +
        '<div class="diagram">' + pcssSvg() + '<div class="diagram-caption">面光源 → 遮挡物 → 接收面：本影与半影；PCSS 用 blocker 距离估计半影宽度，再用 Vogel 盘做可变半径 PCF</div></div>' +
        '<p><strong>Saltline 的实现：</strong><code>shadows.ts</code> 先根据场景包围盒拟合一个正交光源视锥（<code>SUN_SHADOW_FRUSTUM</code>），返回光源视图投影矩阵给 <code>renderer.enableShadows()</code>。着色器片段 <code>SCENE_SHADOW_PCSS_GLSL</code> 用 <code>dFdx/dFdy</code> 计算接收面在阴影贴图 UV 空间的深度梯度 <code>dz</code>，做<strong>接收面深度偏移</strong>（receiver plane depth bias：按接收面倾斜程度自动调整深度比较，减少 shadow acne），再加 <code>SL_SHADOW_BIAS = -0.00012</code> 和法线偏移 <code>0.02</code>。Blocker search 用 8 个 Vogel 盘样本，并把每个样本的深度比较沿接收面斜率修正为 <code>zr + dot(o, dz)</code>；半影半径 <code>penM = clamp(distM * 0.022 * radius, 0.012, 0.60)</code>；最后用 16 个（low/移动端 10 个）Vogel 盘样本做 PCF（同样用 <code>zr + dot(o, dz)</code> 比较），并在贴图边缘 0.02 宽度内淡出到受光，避免视锥边界露出硬边。</p>' +
        '</div>'
      );

      html.push(explainBox(
        '世界坐标 <code>worldPos</code>、阴影贴图、光源视图投影矩阵、贴图尺寸。',
        '① 把世界坐标投影到阴影贴图 UV 空间，做视锥裁剪和接收面深度偏移得到 <code>zr</code>；② <strong>blocker search</strong>：用 8 个 Vogel 盘样本找比 <code>zr</code> 更近的遮挡物，求平均深度 <code>avg</code>；③ 用 <code>zr − avg</code> 算遮挡距离和半影半径；④ <strong>PCF</strong>：用 16 个 Vogel 盘样本在可变半径内比较深度，求受光比例。',
        '0..1 的阴影可见性（1 = 完全受光，0 = 完全在阴影里）。'
      ));

      html.push(codeBlock([
        'export const SCENE_SHADOW_PCSS_GLSL = `',
        '// ... uniforms: u_shadowMap, u_shadowMatrix, u_useShadow, u_shadowMapSize',
        '// ... constants: SL_FRUSTUM, SL_DEPTH, SL_SHADOW_BIAS, SL_SHADOW_RADIUS',
        'vec2 slVogel(int i, int n, float phi) {',
        '  float r = sqrt((float(i) + 0.5) / float(n));',
        '  float th = float(i) * 2.39996323 + phi;',
        '  return r * vec2(cos(th), sin(th));',
        '}',
        'float sceneShadow(vec3 worldPos) {',
        '  if (!u_useShadow) return 1.0;',
        '  vec4 sp = u_shadowMatrix * vec4(worldPos, 1.0);',
        '  vec3 sc = sp.xyz / sp.w * 0.5 + 0.5;',
        '  // ... frustum check + receiver-plane depth bias (dFdx/dFdy) -> zr, dz',
        '  vec2 texel = 1.0 / u_shadowMapSize;',
        '  float phi = slIGN(gl_FragCoord.xy) * 6.2831853;',
        '  // --- blocker search: 8 Vogel disk samples ---',
        '  vec2 searchR = (0.55 * SL_SHADOW_RADIUS) / SL_FRUSTUM;',
        '  float blk = 0.0, nb = 0.0;',
        '  for (int i = 0; i < 8; i++) {',
        '    vec2 o = slVogel(i, 8, phi) * searchR;',
        '    float d = texture(u_shadowMap, sc.xy + o).r;',
        '    float z = zr + dot(o, dz);',
        '    if (d < z) { blk += d; nb += 1.0; }',
        '  }',
        '  if (nb < 0.5) return 1.0;',
        '  float avg = blk / nb;',
        '  // --- penumbra: grows with blocker distance ---',
        '  float distM = max(zr - avg, 0.0) * SL_DEPTH;',
        '  float penM = clamp(distM * 0.022 * SL_SHADOW_RADIUS, 0.012 * SL_SHADOW_RADIUS, 0.60 * SL_SHADOW_RADIUS);',
        '  vec2 filtR = max(vec2(penM) / SL_FRUSTUM, texel * 1.25);',
        '  // --- PCF: 16 Vogel disk samples ---',
        '  float lit = 0.0;',
        '  for (int i = 0; i < ${SHADOW_TAPS}; i++) {',
        '    vec2 o = slVogel(i, ${SHADOW_TAPS}, phi + 1.7) * filtR;',
        '    float d = texture(u_shadowMap, sc.xy + o).r;',
        '    lit += step(zr + dot(o, dz), d);',
        '  }',
        '  lit /= ${SHADOW_TAPS}.0;',
        '  // fade to lit at the very edge of the map so the frustum border never shows',
        '  vec2 e = min(sc.xy, 1.0 - sc.xy);',
        '  lit = mix(1.0, lit, smoothstep(0.0, 0.02, min(e.x, e.y)));',
        '  return lit;',
        '}',
        'float sceneShadowN(vec3 worldPos, vec3 normal) {',
        '  return sceneShadow(worldPos + normalize(normal) * 0.02);',
        '}',
        '`',
      ], { file: 'src/post/shadows.ts', lines: '139-206', title: 'SCENE_SHADOW_PCSS_GLSL（节选）' }));

      html.push(T.shaderTabs(PCSS_TABS));

      html.push(demoBlock(
        'ch19-pcss-demo', 'DEMO 9', 'PCSS Blocker Search 分步动画', 'Canvas2D · 动画',
        '侧视图：面光源 → 遮挡物 → 接收面 P；右上圆盘：8 个 blocker 样本 / 16 个 PCF 样本', 280
      ));

      html.push(
        '<div class="prose">' +
        '<p>动画按三步循环：① <strong>Blocker Search</strong> 用 8 个 Vogel 盘样本找遮挡物（红色 = 命中遮挡物，绿色 = 没命中）；② <strong>Penumbra</strong> 用遮挡物平均深度算半影宽度；③ <strong>PCF</strong> 用 16 个样本在可变半径内求受光比例。拖动 <strong>光源半径</strong> 看半影如何变宽；拖动 <strong>遮挡物位置</strong> 和 <strong>接收点位置</strong> 看遮挡距离 <code>distM</code> 如何改变阴影软硬。</p>' +
        '</div>'
      );

      html.push(
        '<div class="demo" id="ch19-shadow-demo">' +
        '<div class="demo-head"><span class="demo-tag">DEMO 10</span><h3>阴影 PCF / PCSS 与 Bias</h3><span class="demo-hint">Canvas2D · 实时</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch19-shadow-canvas" style="width:100%;height:280px;display:block"></canvas>' +
        '<div class="stage-caption"><span>上条：真实面光源参考；下条：PCF/PCSS 结果</span><span>Canvas2D</span></div>' +
        '</div>' +
        '<div class="controls" id="ch19-shadow-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch19-shadow-readout"></div>' +
        '</div>'
      );

      html.push(
        '<div class="prose">' +
        '<p>这个演示把阴影贴图简化成一维深度数组（256 个 texel，量化到 8 位）。把 <strong>bias</strong> 调到 0.002 以下，受光地面会出现随机黑点（shadow acne）；把 bias 调大，阴影会收缩（peter-panning）。切换 <strong>PCSS</strong> 并拖动 <strong>光源半径</strong>，观察半影宽度如何随遮挡物距离变化；<strong>PCF 半径</strong> 只在关闭 PCSS 时生效。</p>' +
        '</div>'
      );

      // =====================================================================
      // Section 9 — Quality & summary
      // =====================================================================
      html.push(
        '<div class="prose">' +
        '<h3>九、质量分级与调试开关</h3>' +
        '<p>Saltline 把后处理质量拆成几个独立维度，方便在菜单和动态分辨率下降时逐项降级：</p>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">AO</div><h4>AO_TAPS：8 / 12 / 16</h4><p>test/low 用 8，high/medium 用 12，ultra 用 16；low 预设默认关闭 AO，<code>?ao=0</code> 也会完全跳过 AO 与模糊 Pass。</p></div>' +
        '<div class="card"><div class="card-tag">Volumetric</div><h4>VOL_STEPS：10–40，最低 6</h4><p><code>readQuality()</code> 回退 10，质量预设给 10–40，创建管线时下限钳到 6；<code>?vol=0</code> 把 <code>volSteps</code> 设为 0 并跳过体积光与模糊 Pass。</p></div>' +
        '<div class="card"><div class="card-tag">Bloom</div><h4>6 级金字塔 + streak</h4><p><code>?bloom=0</code> 跳过 down/up 与 streak；Grade 里的 <code>uBloom/uDirt/uStreak</code> 同时置 0。</p></div>' +
        '<div class="card"><div class="card-tag">Motion blur</div><h4>默认关闭</h4><p>需要 <code>?mb=1</code> 或质量预设开启；开启后每帧多一个全分辨率 Pass。</p></div>' +
        '<div class="card"><div class="card-tag">Shadows</div><h4>PCSS：10 / 16 taps</h4><p>low/移动端 10，其余 16；ultra 或 shot 模式每帧更新阴影贴图，否则按需更新。</p></div>' +
        '<div class="card"><div class="card-tag">Fallback</div><h4>?post=0</h4><p>跳过整条后处理链，回到前向渲染；阴影和平面反射仍然保留。</p></div>' +
        '</div>' +
        '<div class="summary">' +
        '<h4>本章要点</h4>' +
        '<ul>' +
        '<li><strong>HDR 目标</strong>把线性光与显示编码解耦；场景输出线性 HDR，后处理链负责曝光、tonemap 和 sRGB。</li>' +
        '<li><strong>Bloom</strong> = 降采样金字塔 + 可分离/多级模糊 + 合成；Saltline 用 13-tap + Karis 平均 + 3×3 tent，不设显式阈值，靠低权重混合。</li>' +
        '<li><strong>SSAO</strong> 从深度重建视空间位置与法线，在半球内采样；半分辨率计算 + 深度感知模糊 + 联合双边上采样。</li>' +
        '<li><strong>体积光</strong>沿视线步进，累加 <code>T · src · (1 − T_i)</code>；HG 相位函数控制前向散射，阴影贴图切出光束。</li>' +
        '<li><strong>自动曝光</strong>用对数平均亮度 + 时间平滑；<strong>运动模糊</strong>用上一帧视图投影重投影并做深度测试。</li>' +
        '<li><strong>ACES/AgX</strong> 把 HDR 压到 [0, 1]，最后必须做 sRGB 编码；<strong>FXAA</strong> 用亮度边缘检测做后处理抗锯齿。</li>' +
        '<li><strong>PCSS</strong> = blocker search + 可变半径 Vogel 盘 PCF；bias 太小会 acne，太大则 peter-panning。</li>' +
        '</ul>' +
        '</div>' +
        '<h4>术语速查表</h4>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">HDR</div><h4>High Dynamic Range</h4><p>高动态范围：颜色值可以超过 1，保留太阳/火焰等极亮细节；普通 8 位屏幕只能显示 [0,1]。</p></div>' +
        '<div class="card"><div class="card-tag">Tonemap</div><h4>色调映射</h4><p>把 HDR 线性颜色压到 [0,1] 的过程，像相机把场景亮度“压缩”进照片；ACES / AgX 是两种常用曲线。</p></div>' +
        '<div class="card"><div class="card-tag">Bloom</div><h4>泛光</h4><p>强光在镜头/眼睛里溢出的光晕；做法是提取亮部、模糊、再加回原图。</p></div>' +
        '<div class="card"><div class="card-tag">Karis</div><h4>Karis 平均</h4><p>按亮度给像素降权，避免极亮的“萤火虫”像素把模糊结果弄脏。</p></div>' +
        '<div class="card"><div class="card-tag">SSAO</div><h4>屏幕空间环境光遮蔽</h4><p>只用屏幕深度图估计“角落有多暗”，像给物体接触处画上柔和阴影。</p></div>' +
        '<div class="card"><div class="card-tag">Bilateral</div><h4>双边模糊 / 联合双边上采样</h4><p>模糊或放大时同时考虑深度/颜色差异，只混合相近像素，保留边缘。</p></div>' +
        '<div class="card"><div class="card-tag">Raymarch</div><h4>光线步进</h4><p>沿视线一小步一小步采样，累加介质散射；透射率 T 表示光穿过介质后还剩多少。</p></div>' +
        '<div class="card"><div class="card-tag">Phase</div><h4>相位函数（HG）</h4><p>描述光被介质散射后更偏向哪个方向；g 越接近 1，前向光晕越尖锐。</p></div>' +
        '<div class="card"><div class="card-tag">Velocity</div><h4>速度缓冲</h4><p>记录每个像素这一帧相对上一帧移动了多少，用来沿速度方向做运动模糊。</p></div>' +
        '<div class="card"><div class="card-tag">Exposure</div><h4>自动曝光</h4><p>用对数平均亮度估计场景明暗，再用时间常数 τ 平滑适应，避免画面忽明忽暗。</p></div>' +
        '<div class="card"><div class="card-tag">FXAA</div><h4>快速近似抗锯齿</h4><p>在最终画面上找亮度突变边缘，沿边缘方向混合像素，让锯齿变柔和。</p></div>' +
        '<div class="card"><div class="card-tag">PCSS</div><h4>百分比渐近软阴影</h4><p>先做 blocker search 找遮挡物距离，再用可变半径 Vogel 盘 PCF 得到近硬远软的阴影。</p></div>' +
        '<div class="card"><div class="card-tag">Vogel</div><h4>Vogel 盘 / IGN</h4><p>Vogel 盘是一种均匀螺旋采样点；IGN 是便宜的空间噪声，用来旋转采样核避免条纹。</p></div>' +
        '<div class="card"><div class="card-tag">Bias</div><h4>Shadow acne / peter-panning</h4><p>bias 太小会出现黑点（acne），太大阴影会脱离物体（peter-panning）；接收面深度偏移可自动缓解。</p></div>' +
        '</div>' +
        '</div>'
      );

      return html.join('');
    },

    init: function (root) {
      initPassDemo(root);
      initBloomDemo(root);
      initSsaoDemo(root);
      initVolDemo(root);
      initMotionDemo(root);
      initExposureDemo(root);
      initTonemapDemo(root);
      initFxaaDemo(root);
      initPcssDemo(root);
      initShadowDemo(root);
    },
  });
})();
