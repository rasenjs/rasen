/**
 * Chapter 23 — Saltline in practice: particle pools, effects and procedural audio.
 *
 * Standards first: particle integration, pool/ring-buffer indexing, atlas UVs,
 * blending, ADSR envelopes, biquad filters, modal synthesis, convolution reverb
 * and the WebAudio node graph. Then Saltline's implementation choices.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var TAU = Math.PI * 2;

  // ---------------------------------------------------------------------------
  // SVG helpers
  // ---------------------------------------------------------------------------

  function svgBox(x, y, w, h, fill, stroke, rx) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' +
      (rx === undefined ? 8 : rx) + '" fill="' + fill + '" stroke="' + stroke + '"/>';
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
    return '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 +
      '" stroke="' + color + '" stroke-width="1.5" marker-end="url(#' + marker + ')"/>';
  }

  function svgMarker(id, color) {
    return '<marker id="' + id + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">' +
      '<path d="M 0 0 L 10 5 L 0 10 z" fill="' + color + '"/></marker>';
  }

  function codeNote(text) {
    return '<div class="prose"><p><strong>看懂这段代码：</strong>' + text + '</p></div>';
  }

  // ---------------------------------------------------------------------------
  // Diagram 1 — particle pipeline
  // ---------------------------------------------------------------------------

  function particlePipelineSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 760 250" width="100%" role="img" aria-label="粒子池到 GPU 的数据流">');
    out.push('<defs>' + svgMarker('ch23-arrow', '#4cc9f0') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');

    out.push(svgBox(10, 30, 140, 104, 'rgba(76,201,240,0.10)', '#4cc9f0'));
    out.push(svgText(80, 52, 'ParticlePool', '#e8eefb', 12, 'middle', 700));
    out.push(svgText(80, 70, 'SoA 类型化数组', '#93a4c3', 10, 'middle'));
    out.push(svgText(80, 86, 'px py pz · vx vy vz', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(80, 102, 'age life sizeStart/End · grav', '#93a4c3', 8, 'middle'));
    out.push(svgText(80, 118, 'free[] · order[]', '#ffb703', 9.5, 'middle'));

    out.push(svgBox(170, 30, 140, 104, 'rgba(124,92,255,0.12)', '#7c5cff'));
    out.push(svgText(240, 52, 'update(dt)', '#e8eefb', 12, 'middle', 700));
    out.push(svgText(240, 70, '积分 · 阻力 · 重力', '#93a4c3', 10, 'middle'));
    out.push(svgText(240, 86, '湍流 · 地面碰撞', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(240, 102, '按相机距离²排序', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(240, 118, '过期 → 归还空闲栈', '#93a4c3', 9.5, 'middle'));

    out.push(svgBox(330, 30, 140, 104, 'rgba(255,183,3,0.10)', '#ffb703'));
    out.push(svgText(400, 52, 'ParticleBatch', '#e8eefb', 12, 'middle', 700));
    out.push(svgText(400, 70, '6 顶点 / 粒子', '#93a4c3', 10, 'middle'));
    out.push(svgText(400, 86, 'stride = 16 floats', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(400, 102, 'begin() → push() → end()', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(400, 118, '扁平三角形列表', '#93a4c3', 9.5, 'middle'));

    out.push(svgBox(490, 30, 100, 104, 'rgba(61,220,151,0.10)', '#3ddc97'));
    out.push(svgText(540, 52, 'SignalRef', '#e8eefb', 12, 'middle', 700));
    out.push(svgText(540, 70, 'Float32Array', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(540, 86, '每帧替换', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(540, 102, 'subarray()', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(540, 118, '触发重绘', '#3ddc97', 9.5, 'middle'));

    out.push(svgBox(610, 30, 140, 104, 'rgba(244,114,182,0.10)', '#f472b6'));
    out.push(svgText(680, 52, 'EffectsMaterial', '#e8eefb', 12, 'middle', 700));
    out.push(svgText(680, 70, 'drawMaterial()', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(680, 86, 'lit：alpha 混合', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(680, 102, 'add：additive 混合', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(680, 118, '→ GPU', '#f472b6', 9.5, 'middle'));

    out.push(svgArrow(152, 82, 168, 82, '#4cc9f0', 'ch23-arrow'));
    out.push(svgArrow(312, 82, 328, 82, '#4cc9f0', 'ch23-arrow'));
    out.push(svgArrow(472, 82, 488, 82, '#4cc9f0', 'ch23-arrow'));
    out.push(svgArrow(592, 82, 608, 82, '#4cc9f0', 'ch23-arrow'));

    out.push(svgBox(10, 168, 360, 62, 'rgba(10,16,32,0.6)', '#2a3f6b', 8));
    out.push(svgText(24, 190, '空闲栈（ParticlePool）', '#ffb703', 11, 'start', 700));
    out.push(svgText(24, 208, 'emit: u = free[--freeTop]', '#c3d0e6', 10, 'start'));
    out.push(svgText(24, 222, 'expire: free[freeTop++] = idx', '#c3d0e6', 10, 'start'));

    out.push(svgBox(390, 168, 360, 62, 'rgba(10,16,32,0.6)', '#2a3f6b', 8));
    out.push(svgText(404, 190, '排序与压缩（order[]）', '#4cc9f0', 11, 'start', 700));
    out.push(svgText(404, 208, 'key = |p − cam|²，插入排序降序', '#c3d0e6', 10, 'start'));
    out.push(svgText(404, 222, 'alpha 混合必须从远到近；additive 可乱序', '#c3d0e6', 10, 'start'));

    out.push('</g></svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------------------
  // Diagram 2 — free list vs ring buffer
  // ---------------------------------------------------------------------------

  function ringBufferSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 760 230" width="100%" role="img" aria-label="空闲栈与环形缓冲对比">');
    out.push('<defs>' + svgMarker('ch23-arrow2', '#ffb703') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');

    out.push(svgText(20, 24, '① 空闲栈（free list）：不覆盖存活粒子，满了就丢弃', '#e8eefb', 12, 'start', 700));
    var i;
    for (i = 0; i < 8; i++) {
      var x = 30 + i * 62;
      var live = i < 5;
      out.push(svgBox(x, 44, 52, 34, live ? 'rgba(76,201,240,0.18)' : 'rgba(30,47,82,0.5)', live ? '#4cc9f0' : '#2a3f6b', 6));
      out.push(svgText(x + 26, 65, live ? 'live' : 'free', live ? '#bfe9ff' : '#6b7c9c', 10, 'middle'));
    }
    out.push(svgText(30, 100, 'freeTop = 3 → free[0..2] = 5, 6, 7（空闲槽位）；emit 弹出栈顶，expire 压回栈顶', '#93a4c3', 10, 'start'));
    out.push(svgText(30, 118, 'emit: if (freeTop === 0) return -1;  u = free[--freeTop]', '#ffb703', 10, 'start'));
    out.push(svgText(30, 134, 'expire: free[freeTop++] = idx', '#ffb703', 10, 'start'));

    out.push(svgText(20, 168, '② 环形缓冲（ring buffer）：永不失败，覆盖最旧槽位', '#e8eefb', 12, 'start', 700));
    for (i = 0; i < 8; i++) {
      var x2 = 30 + i * 62;
      var isNext = i === 3;
      out.push(svgBox(x2, 184, 52, 34, isNext ? 'rgba(255,183,3,0.22)' : 'rgba(76,201,240,0.14)', isNext ? '#ffb703' : '#4cc9f0', 6));
      out.push(svgText(x2 + 26, 205, isNext ? 'next' : '#' + i, isNext ? '#ffb703' : '#bfe9ff', 10, 'middle'));
    }
    out.push(svgText(560, 205, 'next = (next + 1) mod N', '#ffb703', 10, 'start'));
    out.push(svgText(560, 222, 'idx = (next + k) mod N', '#93a4c3', 10, 'start'));

    out.push('</g></svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------------------
  // Diagram 3 — atlas flipbook
  // ---------------------------------------------------------------------------

  function atlasSvg() {
    var frames = ['glow', 'spark', 'muzzle A', 'muzzle B', 'ring', 'fire', 'dot', 'cone'];
    var out = [];
    out.push('<svg viewBox="0 0 760 210" width="100%" role="img" aria-label="4×2 粒子图集与 UV 计算">');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');
    out.push(svgText(20, 24, 'add 图集：4 列 × 2 行，8 帧程序化生成', '#e8eefb', 12, 'start', 700));
    for (var f = 0; f < 8; f++) {
      var col = f % 4;
      var row = Math.floor(f / 4);
      var x = 24 + col * 68;
      var y = 40 + row * 68;
      out.push(svgBox(x, y, 60, 60, f === 0 ? 'rgba(76,201,240,0.18)' : 'rgba(124,92,255,0.10)', f === 0 ? '#4cc9f0' : '#7c5cff', 6));
      out.push(svgText(x + 30, y + 28, String(f), '#ffb703', 14, 'middle', 700));
      out.push(svgText(x + 30, y + 46, frames[f], '#93a4c3', 8.5, 'middle'));
    }
    out.push(svgText(320, 58, '帧号 f → 子矩形', '#e8eefb', 11, 'start', 700));
    out.push(svgText(320, 78, 'col = f mod 4', '#c3d0e6', 10, 'start'));
    out.push(svgText(320, 94, 'row = floor(f / 4)', '#c3d0e6', 10, 'start'));
    out.push(svgText(320, 110, 'uv = (col + c.x + 0.5, row + c.y + 0.5) / (4, 2)', '#4cc9f0', 10, 'start'));
    out.push(svgText(320, 134, 'lit 图集：4×2 烟/火，RG = 法线，B = 厚度，A = 密度', '#93a4c3', 9.5, 'start'));
    out.push(svgText(320, 150, 'decal 图集：4×2 弹孔/焦痕/烟灰/玻璃，map + orm + nrm', '#93a4c3', 9.5, 'start'));
    out.push(svgText(320, 166, '所有图集在启动时用噪声/距离场生成，无外部图片', '#93a4c3', 9.5, 'start'));
    out.push(svgText(320, 188, 'c ∈ [0,1]² 是四边形局部坐标，+0.5 把采样点放到像素中心', '#6b7c9c', 9.5, 'start'));
    out.push('</g></svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------------------
  // Diagram 4 — ADSR envelope
  // ---------------------------------------------------------------------------

  function adsrSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 760 230" width="100%" role="img" aria-label="ADSR 包络">');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');
    out.push(svgText(20, 22, 'ADSR 包络：Attack → Decay → Sustain → Release', '#e8eefb', 12, 'start', 700));
    // axes
    out.push('<line x1="40" y1="190" x2="730" y2="190" stroke="#2a3f6b" stroke-width="1.5"/>');
    out.push('<line x1="40" y1="190" x2="40" y2="40" stroke="#2a3f6b" stroke-width="1.5"/>');
    out.push(svgText(730, 208, 't', '#93a4c3', 10, 'end'));
    out.push(svgText(30, 46, 'amp', '#93a4c3', 10, 'end'));
    // envelope path
    out.push('<path d="M40,190 L150,50 L290,105 L500,105 L700,190" fill="none" stroke="#4cc9f0" stroke-width="2.5"/>');
    out.push('<path d="M40,190 L150,50 L290,105 L500,105 L700,190 L700,190 L40,190 Z" fill="rgba(76,201,240,0.10)"/>');
    // markers
    out.push('<line x1="150" y1="50" x2="150" y2="190" stroke="#4cc9f0" stroke-opacity="0.35" stroke-dasharray="4 3"/>');
    out.push('<line x1="290" y1="105" x2="290" y2="190" stroke="#4cc9f0" stroke-opacity="0.35" stroke-dasharray="4 3"/>');
    out.push('<line x1="500" y1="105" x2="500" y2="190" stroke="#4cc9f0" stroke-opacity="0.35" stroke-dasharray="4 3"/>');
    out.push(svgText(95, 160, 'A', '#ffb703', 14, 'middle', 700));
    out.push(svgText(220, 130, 'D', '#ffb703', 14, 'middle', 700));
    out.push(svgText(395, 130, 'S', '#ffb703', 14, 'middle', 700));
    out.push(svgText(600, 160, 'R', '#ffb703', 14, 'middle', 700));
    out.push(svgText(95, 176, 'attack', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(220, 148, 'decay', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(395, 148, 'sustain', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(600, 176, 'release', '#93a4c3', 9.5, 'middle'));
    out.push(svgText(40, 222, 'Saltline 常用指数衰减：env(t) = (1 − e^(−t/attack)) · e^(−t/tau)', '#c3d0e6', 10, 'start'));
    out.push('</g></svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------------------
  // Diagram 5 — WebAudio graph
  // ---------------------------------------------------------------------------

  function audioGraphSvg() {
    var out = [];
    out.push('<svg viewBox="0 0 760 320" width="100%" role="img" aria-label="Saltline WebAudio 节点图">');
    out.push('<defs>' + svgMarker('ch23-arrow3', '#4cc9f0') + svgMarker('ch23-arrow3b', '#7c5cff') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');

    out.push(svgBox(10, 14, 130, 38, 'rgba(76,201,240,0.10)', '#4cc9f0'));
    out.push(svgText(75, 30, 'voices / loops', '#e8eefb', 10.5, 'middle', 700));
    out.push(svgText(75, 44, '声部池 + 循环', '#93a4c3', 9, 'middle'));

    var buses = [
      ['world', 10, '1.0'], ['near', 96, '0.95'], ['amb', 182, '0.55'], ['dry', 268, '1.0'], ['music', 354, '0.62']
    ];
    for (var i = 0; i < buses.length; i++) {
      out.push(svgBox(buses[i][1], 78, 76, 32, 'rgba(124,92,255,0.12)', '#7c5cff', 6));
      out.push(svgText(buses[i][1] + 38, 92, buses[i][0], '#e8eefb', 10, 'middle', 700));
      out.push(svgText(buses[i][1] + 38, 104, 'gain ' + buses[i][2], '#93a4c3', 8.5, 'middle'));
    }
    out.push(svgBox(354, 124, 76, 28, 'rgba(255,183,3,0.10)', '#ffb703', 6));
    out.push(svgText(392, 142, 'musicDuck', '#ffb703', 9.5, 'middle'));

    out.push(svgBox(10, 176, 96, 34, 'rgba(76,201,240,0.10)', '#4cc9f0', 6));
    out.push(svgText(58, 191, 'lowpass', '#e8eefb', 10, 'middle', 700));
    out.push(svgText(58, 203, '20000·0.03^d', '#93a4c3', 8.5, 'middle'));
    out.push(svgBox(126, 176, 80, 34, 'rgba(76,201,240,0.10)', '#4cc9f0', 6));
    out.push(svgText(166, 191, 'pauseGain', '#e8eefb', 9.5, 'middle', 700));
    out.push(svgText(166, 203, '暂停淡出', '#93a4c3', 8.5, 'middle'));
    out.push(svgBox(226, 176, 70, 34, 'rgba(61,220,151,0.10)', '#3ddc97', 6));
    out.push(svgText(261, 191, 'master', '#e8eefb', 10, 'middle', 700));
    out.push(svgText(261, 203, 'gain 1.0', '#93a4c3', 8.5, 'middle'));
    out.push(svgBox(316, 176, 90, 34, 'rgba(61,220,151,0.10)', '#3ddc97', 6));
    out.push(svgText(361, 191, 'compressor', '#e8eefb', 9.5, 'middle', 700));
    out.push(svgText(361, 203, '−10 dB · 6:1', '#93a4c3', 8.5, 'middle'));
    out.push(svgBox(426, 176, 70, 34, 'rgba(61,220,151,0.10)', '#3ddc97', 6));
    out.push(svgText(461, 191, 'compGain', '#e8eefb', 9.5, 'middle', 700));
    out.push(svgText(461, 203, '0.45', '#93a4c3', 8.5, 'middle'));
    out.push(svgBox(516, 176, 70, 34, 'rgba(61,220,151,0.10)', '#3ddc97', 6));
    out.push(svgText(551, 191, 'shaper', '#e8eefb', 10, 'middle', 700));
    out.push(svgText(551, 203, '软限幅', '#93a4c3', 8.5, 'middle'));
    out.push(svgBox(606, 176, 70, 34, 'rgba(61,220,151,0.10)', '#3ddc97', 6));
    out.push(svgText(641, 191, 'volume', '#e8eefb', 10, 'middle', 700));
    out.push(svgText(641, 203, '0.9', '#93a4c3', 8.5, 'middle'));
    out.push(svgBox(606, 236, 70, 34, 'rgba(244,114,182,0.10)', '#f472b6', 6));
    out.push(svgText(641, 251, 'destination', '#e8eefb', 9, 'middle', 700));
    out.push(svgText(641, 263, '扬声器', '#93a4c3', 8.5, 'middle'));

    out.push(svgBox(150, 250, 80, 30, 'rgba(124,92,255,0.12)', '#7c5cff', 6));
    out.push(svgText(190, 269, 'reverbSend', '#e8eefb', 9.5, 'middle'));
    out.push(svgBox(250, 240, 80, 26, 'rgba(124,92,255,0.12)', '#7c5cff', 6));
    out.push(svgText(290, 257, 'reverbDry', '#e8eefb', 9, 'middle'));
    out.push(svgBox(250, 276, 80, 26, 'rgba(124,92,255,0.12)', '#7c5cff', 6));
    out.push(svgText(290, 293, 'reverbInterior', '#e8eefb', 8.5, 'middle'));
    out.push(svgBox(350, 240, 100, 26, 'rgba(255,183,3,0.10)', '#ffb703', 6));
    out.push(svgText(400, 257, 'convolverOutdoor', '#e8eefb', 8.5, 'middle'));
    out.push(svgBox(350, 276, 100, 26, 'rgba(255,183,3,0.10)', '#ffb703', 6));
    out.push(svgText(400, 293, 'convolverShed', '#e8eefb', 8.5, 'middle'));
    out.push(svgBox(470, 240, 80, 26, 'rgba(124,92,255,0.12)', '#7c5cff', 6));
    out.push(svgText(510, 257, 'outGain 0.75', '#e8eefb', 8.5, 'middle'));
    out.push(svgBox(470, 276, 80, 26, 'rgba(124,92,255,0.12)', '#7c5cff', 6));
    out.push(svgText(510, 293, 'shedGain 0.95', '#e8eefb', 8.5, 'middle'));

    // main flow arrows
    out.push(svgArrow(75, 52, 48, 76, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(75, 52, 134, 76, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(75, 52, 220, 76, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(75, 52, 306, 76, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(75, 52, 392, 76, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(48, 110, 48, 174, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(134, 110, 100, 174, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(220, 110, 80, 174, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(306, 110, 250, 174, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(392, 110, 392, 122, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(392, 152, 280, 174, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(106, 193, 124, 193, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(206, 193, 224, 193, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(296, 193, 314, 193, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(406, 193, 424, 193, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(496, 193, 514, 193, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(586, 193, 604, 193, '#4cc9f0', 'ch23-arrow3'));
    out.push(svgArrow(641, 210, 641, 234, '#4cc9f0', 'ch23-arrow3'));

    // reverb arrows
    out.push('<polyline points="10,94 4,94 4,265 148,265" fill="none" stroke="#7c5cff" stroke-width="1.5" marker-end="url(#ch23-arrow3b)"/>');
    out.push('<polyline points="134,110 116,110 116,258 148,258" fill="none" stroke="#7c5cff" stroke-width="1.5" marker-end="url(#ch23-arrow3b)"/>');
    out.push('<polyline points="420,110 420,116 310,116 310,289 348,289" fill="none" stroke="#7c5cff" stroke-width="1.5" marker-end="url(#ch23-arrow3b)"/>');
    out.push(svgArrow(230, 265, 248, 253, '#7c5cff', 'ch23-arrow3b'));
    out.push(svgArrow(230, 265, 248, 289, '#7c5cff', 'ch23-arrow3b'));
    out.push(svgArrow(330, 253, 348, 253, '#7c5cff', 'ch23-arrow3b'));
    out.push(svgArrow(330, 289, 348, 289, '#7c5cff', 'ch23-arrow3b'));
    out.push(svgArrow(450, 253, 468, 253, '#7c5cff', 'ch23-arrow3b'));
    out.push(svgArrow(450, 289, 468, 289, '#7c5cff', 'ch23-arrow3b'));
    out.push('<polyline points="550,253 570,253 570,160 58,160 58,174" fill="none" stroke="#7c5cff" stroke-width="1.5" marker-end="url(#ch23-arrow3b)"/>');
    out.push('<polyline points="550,289 570,289 570,160 58,160 58,174" fill="none" stroke="#7c5cff" stroke-width="1.5" marker-end="url(#ch23-arrow3b)"/>');

    out.push(svgText(10, 316, 'world→send 0.9 · near→send 0.32 · music→shed 0.2', '#93a4c3', 9, 'start'));
    out.push('</g></svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------------------
  // Shader tabs — additive particle fragment shader
  // ---------------------------------------------------------------------------

  var ADD_FRAGMENT_GLSL300 = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vCol;
in vec3 vOff;
in vec3 vToCam;
in vec3 vInfo;
in float vSoftD;
in vec3 vT;
in vec3 vB;
uniform sampler2D uTex;
uniform float uExposure;
uniform float uTonemap;
out vec4 fragColor;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  float t = texture(uTex, vUv).r;
  float k = t * vCol.a;
  if (k < 0.002) discard;
  vec3 col = vCol.rgb * k;
  if (uTonemap > 0.5) {
    col = aces(col * uExposure);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(col, 1.0);
}`;

  var ADD_FRAGMENT_WGSL = `struct Uniforms {
  exposure: f32,
  tonemap: f32,
};

@group(0) @binding(0) var uTex: texture_2d<f32>;
@group(0) @binding(1) var uSamp: sampler;
@group(0) @binding(2) var<uniform> u: Uniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) col: vec4<f32>,
};

fn aces(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let t = textureSample(uTex, uSamp, in.uv).r;
  let k = t * in.col.a;
  if (k < 0.002) {
    discard;
  }
  var col = in.col.rgb * k;
  if (u.tonemap > 0.5) {
    col = aces(col * u.exposure);
    col = pow(max(col, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  }
  return vec4<f32>(col, 1.0);
}`;

  var ADD_FRAGMENT_GLSL100 = `precision highp float;
varying vec2 vUv;
varying vec4 vCol;
uniform sampler2D uTex;
uniform float uExposure;
uniform float uTonemap;

vec3 aces(vec3 x) {
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  float t = texture2D(uTex, vUv).r;
  float k = t * vCol.a;
  if (k < 0.002) discard;
  vec3 col = vCol.rgb * k;
  if (uTonemap > 0.5) {
    col = aces(col * uExposure);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Real source excerpts (Saltline)
  // ---------------------------------------------------------------------------

  var POOL_FIELDS_SRC = `export class ParticlePool {
  readonly cap: number
  readonly sorted: boolean
  n = 0
  freeTop: number

  // SoA: one typed array per field, indexed by particle slot
  readonly px: Float32Array
  readonly py: Float32Array
  readonly pz: Float32Array
  readonly vx: Float32Array
  readonly vy: Float32Array
  readonly vz: Float32Array
  readonly age: Float32Array
  readonly life: Float32Array
  readonly sizeStart: Float32Array
  readonly sizeEnd: Float32Array
  readonly sizePower: Float32Array
  // ... rot rotVel r g b a drag grav wind turb seed fadeIn fadeOut stretch shade key groundY ...
  readonly order: Uint16Array
  readonly free: Uint16Array

  constructor(cap: number, sorted: boolean) {
    this.cap = cap
    this.sorted = sorted
    this.freeTop = cap
    const f = (): Float32Array => new Float32Array(cap)
    // ... call f() once per Float32Array field; Uint8Array for frame/mode/flags/ramp ...
    this.order = new Uint16Array(cap)
    this.free = new Uint16Array(cap)
    for (let i = 0; i < cap; i++) this.free[i] = cap - 1 - i
  }`;

  var POOL_EMIT_SRC = `  emit(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
  ): number {
    if (this.freeTop === 0) return -1        // pool full: caller drops the spawn
    const u = this.free[--this.freeTop]      // pop a free slot from the stack
    this.order[this.n++] = u
    this.px[u] = px
    this.py[u] = py
    this.pz[u] = pz
    this.vx[u] = vx
    this.vy[u] = vy
    this.vz[u] = vz
    this.age[u] = -1                         // -1 = not yet started
    this.life[u] = life
    this.sizeStart[u] = sizeStart
    this.sizeEnd[u] = sizeEnd
    this.sizePower[u] = 2
    // ... defaults for rot, colour, drag, grav, wind, turb, seed, flags ...
    this.fadeIn[u] = 0
    this.fadeOut[u] = 0.5
    this.frame[u] = 0
    return u
  }`;

  var POOL_UPDATE_SRC = `  update(
    dt: number,
    batch: ParticleBatch,
    camX: number,
    camY: number,
    camZ: number,
    windX: number,
    windY: number,
    windZ: number,
    time: number,
  ): void {
    const { px, py, pz, vx, vy, vz, age, life, order, flags } = this
    let b = 0
    const m = this.n
    for (let i = 0; i < m; i++) {
      const idx = order[i]
      if (age[idx] < 0) age[idx] = 0
      else {
        age[idx] += dt
        if (age[idx] >= life[idx]) { this.free[this.freeTop++] = idx; continue }
        const dragK = 1 - Math.exp(-this.drag[idx] * dt)
        const windK = this.wind[idx]
        vx[idx] += (windX * windK - vx[idx]) * dragK
        vy[idx] += (windY * windK - vy[idx]) * dragK
        vz[idx] += (windZ * windK - vz[idx]) * dragK
        vy[idx] -= this.grav[idx] * dt
        const turb = this.turb[idx]
        if (turb > 0) {
          const seed = this.seed[idx]
          vx[idx] += Math.sin(py[idx] * 2.3 + seed + time * 1.7) * turb * dt
          vz[idx] += Math.cos(px[idx] * 1.9 + seed * 1.3 + time * 1.3) * turb * dt
          vy[idx] += Math.sin(pz[idx] * 2.1 + seed * 0.7 + time * 2.1) * turb * 0.4 * dt
        }
        px[idx] += vx[idx] * dt
        py[idx] += vy[idx] * dt
        pz[idx] += vz[idx] * dt
        this.rot[idx] += this.rotVel[idx] * dt
        // ... FLAG_KILL / FLAG_BOUNCE / FLAG_STOP floor handling ...
      }
      if (this.sorted) {
        const dx = px[idx] - camX, dy = py[idx] - camY, dz = pz[idx] - camZ
        this.key[idx] = dx * dx + dy * dy + dz * dz
      }
      order[b++] = idx
    }
    this.n = b
    if (this.sorted && b > 1) {
      // insertion sort: far to near (key descending)
      const key = this.key
      for (let i = 1; i < b; i++) {
        const idx = order[i], k = key[idx]
        let j = i - 1
        while (j >= 0 && key[order[j]] < k) { order[j + 1] = order[j]; j-- }
        order[j + 1] = idx
      }
    }
    // ... size from sizeStart/sizeEnd/sizePower, fadeIn/fadeOut, ramp colour, then batch.push(...) ...
  }`;

  var BATCH_PUSH_SRC = `export class ParticleBatch {
  readonly cap: number
  readonly data: Float32Array
  n = 0

  constructor(cap: number) {
    this.cap = cap
    this.data = new Float32Array(cap * 6 * PARTICLE_STRIDE)
  }

  begin(): void { this.n = 0 }

  push(
    px: number,
    py: number,
    pz: number,
    size: number,
    ax: number,
    ay: number,
    az: number,
    roll: number,
    r: number,
    g: number,
    b: number,
    a: number,
    frame: number,
    mode: number,
    age: number,
    shade: number,
  ): boolean {
    if (this.n >= this.cap) return false
    const base = this.n * 6 * PARTICLE_STRIDE
    const d = this.data
    for (let v = 0; v < 6; v++) {
      const o = base + v * PARTICLE_STRIDE
      d[o] = px; d[o + 1] = py; d[o + 2] = pz; d[o + 3] = size
      d[o + 4] = ax; d[o + 5] = ay; d[o + 6] = az; d[o + 7] = roll
      d[o + 8] = r; d[o + 9] = g; d[o + 10] = b; d[o + 11] = a
      d[o + 12] = frame; d[o + 13] = mode; d[o + 14] = age; d[o + 15] = shade
    }
    this.n++
    return true
  }

  end(): Float32Array {
    return this.data.subarray(0, this.n * 6 * PARTICLE_STRIDE)
  }
}`;

  var LIT_FRAGMENT_SRC = `export const LIT_FRAGMENT = \`#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vCol;
in vec3 vOff;
in vec3 vToCam;
in vec3 vInfo;
in float vSoftD;
in vec3 vT;
in vec3 vB;
uniform sampler2D uTex;
uniform vec3 uSun;
uniform vec3 uSunDir;
uniform vec3 uAmbLo;
uniform vec3 uAmbHi;
uniform float uExposure;
uniform float uTonemap;
out vec4 fragColor;
\${ACES_GLSL}
void main() {
  vec4 t = texture(uTex, vUv);
  float er = vInfo.y * 0.45;
  float a = smoothstep(er, er + (vInfo.z > 1.5 ? 0.38 : 0.6), t.a) * vCol.a;
  a *= smoothstep(0.2, 0.9, -vInfo.x);
  if (a < 0.004) discard;
  vec3 V = normalize(vToCam);
  vec3 q = vOff * 2.0;
  float r2 = min(dot(q, q), 1.0);
  vec3 Ns = q + V * (sqrt(1.0 - r2) * 0.9 + 0.05);
  vec2 tn = t.rg * 2.0 - 1.0;
  vec3 Nb = vT * tn.x + vB * tn.y + V * sqrt(max(1.0 - dot(tn, tn), 0.0));
  vec3 N = normalize(Ns * 0.55 + Nb);
  float wrap = clamp((dot(N, uSunDir) + 0.45) / 1.45, 0.0, 1.0);
  float back = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 5.0);
  float thin = 1.0 - t.b * smoothstep(0.0, 0.5, a);
  float hot = step(1.5, vInfo.z);
  float shade = vInfo.z - 2.0 * hot;
  vec3 sun = uSun * (wrap * wrap * 0.85 + back * (0.15 + 1.3 * thin)) * shade;
  vec3 amb = mix(uAmbLo, uAmbHi, N.y * 0.5 + 0.5) * (1.0 - 0.35 * t.b);
  vec3 col = vCol.rgb * (amb + sun);
  if (hot > 0.5) {
    float lump = clamp(dot(tn, vec2(0.6, 0.8)) * 0.6 + 0.5, 0.0, 1.0);
    float core = t.b * t.b * smoothstep(0.15, 0.9, t.a);
    vec3 fire = vCol.rgb * (0.10 + 1.7 * core) * (0.45 + 1.1 * lump);
    col = vec3(0.045, 0.042, 0.04) * (amb + sun) + fire;
  }
  if (uTonemap > 0.5) {
    col = aces(col * uExposure);
    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  }
  fragColor = vec4(col, a);
}\``;

  var DEBRIS_ADD_SRC = `  add(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    sx: number,
    sy: number,
    sz: number,
    r: number,
    g: number,
    b: number,
    life: number,
    floor: number,
  ): void {
    const v = this.next
    this.next = (v + 1) % this.cap          // ring buffer: overwrite oldest
    this.px[v] = px
    this.py[v] = py
    this.pz[v] = pz
    this.vx[v] = vx
    this.vy[v] = vy
    this.vz[v] = vz
    const gx = Math.random() - 0.5
    const gy = Math.random() - 0.5
    const gz = Math.random() - 0.5
    const len = Math.hypot(gx, gy, gz) || 1
    this.ax[v] = gx / len
    this.ay[v] = gy / len
    this.az[v] = gz / len
    this.ang[v] = Math.random() * 6.28
    this.spin[v] = (Math.random() - 0.5) * 50
    this.sx[v] = sx
    this.sy[v] = sy
    this.sz[v] = sz
    this.age[v] = 0
    this.life[v] = life
    this.floor[v] = floor
    this.cr[v] = r
    this.cg[v] = g
    this.cb[v] = b
    this.state[v] = 1
  }`;

  var DEBRIS_UPDATE_SRC = `  update(dt: number, batch: SimpleLitBatch): void {
    const state = this.state
    let live = 0
    const pos = DEBRIS_MESH.positions
    const nor = DEBRIS_MESH.normals
    const count = pos.length / 3
    for (let i = 0; i < this.cap; i++) {
      const st = state[i]
      if (!st) continue
      this.age[i] += dt
      const remaining = this.life[i] - this.age[i]
      if (remaining <= 0) { state[i] = 0; continue }
      live++
      if (st === 1) {
        this.vy[i] -= 9.81 * dt
        this.px[i] += this.vx[i] * dt
        this.py[i] += this.vy[i] * dt
        this.pz[i] += this.vz[i] * dt
        this.ang[i] += this.spin[i] * dt
        const floor = this.floor[i] + Math.min(this.sx[i], this.sy[i], this.sz[i]) * 0.5
        if (this.py[i] < floor && this.vy[i] < 0) {
          this.py[i] = floor
          if (this.vy[i] > -1.2) { state[i] = 2; this.vx[i] = this.vy[i] = this.vz[i] = 0 }
          else {
            this.vy[i] = -this.vy[i] * 0.32
            this.vx[i] *= 0.55
            this.vz[i] *= 0.55
            this.spin[i] *= 0.5
          }
        }
      }
      const scale = remaining < 0.5 ? remaining / 0.5 : 1
      // ... Rodrigues rotation matrix from axis (ax, ay, az) and angle ang ...
      // ... transform DEBRIS_MESH vertices by R * scale + position, pushVertex ...
    }
    this.live = live
  }`;

  var DECAL_ADD_SRC = `  add(
    point: { x: number; y: number; z: number },
    normal: { x: number; y: number; z: number },
    type: string,
    size?: number,
    color = 1,
    alpha = 1,
  ): void {
    const frames = this.uvs[type] || this.uvs.bullet_concrete
    const rect = frames[(Math.random() * frames.length) | 0]
    const halfSize = (size || DECAL_SIZES[type] || 0.25) * (0.85 + Math.random() * 0.3) * 0.5
    const slot = this.next
    this.next = (slot + 1) % this.cap
    if (this.count < this.cap) this.count++
    // ... build an orthonormal tangent basis (tx, ty, tz) around the surface normal ...
    const bx = ny * tz - nz * ty
    const by = nz * tx - nx * tz
    const bz = nx * ty - ny * tx
    const angle = type === 'bullet_wood' ? (Math.random() - 0.5) * 0.3 : Math.random() * 6.283
    // ... rotate tangent/bitangent by angle, write 4 corners into positions / normals / uvs / colors ...
    if (this.count >= this.cap) {
      for (let i = 0; i < 14; i++) {
        const idx = (this.next + i) % this.cap
        const fade = (this.baseA[idx] * (i + 1)) / 15
        const o = idx * 16
        colors[o + 3] = fade
        colors[o + 7] = fade
        colors[o + 11] = fade
        colors[o + 15] = fade
      }
    }
    this.dirty = true
  }`;

  var EFFECTS_FIELDS_SRC = `export class Effects {
  readonly litPool = new ParticlePool(LIT_CAP, true)
  readonly addPool = new ParticlePool(ADD_POOL_CAP, false)
  readonly tracerPool = new TracerPool(TRACER_CAP)
  readonly debrisPool = new DebrisPool(DEBRIS_CAP)
  readonly shellPool: ShellPool
  readonly decalPool: DecalPool

  readonly litBatch = new ParticleBatch(LIT_CAP)
  readonly addBatch = new ParticleBatch(ADD_CAP)
  readonly debrisBatch = new SimpleLitBatch(DEBRIS_CAP * 96)
  readonly shellBatch = new SimpleLitBatch(SHELL_CAP * 288)

  readonly litAtlas = createLitAtlas(128)
  readonly addAtlas = createAddAtlas(128)
  readonly decalAtlas = createDecalAtlas(256)

  readonly litGeometry: SignalRef<Float32Array> = ref<Float32Array>(EMPTY)
  readonly addGeometry: SignalRef<Float32Array> = ref<Float32Array>(EMPTY)
  readonly debrisGeometry: SignalRef<Float32Array> = ref<Float32Array>(EMPTY)
  readonly shellGeometry: SignalRef<Float32Array> = ref<Float32Array>(EMPTY)
  readonly decalGeometry: SignalRef<Float32Array> = ref<Float32Array>(EMPTY)`;

  var EFFECTS_UPDATE_SRC = `  update(dt: number, cameraPos?: Vec3): void {
    if (dt < 0) dt = 0
    if (cameraPos) {
      this.cameraPos.x = cameraPos.x
      this.cameraPos.y = cameraPos.y
      this.cameraPos.z = cameraPos.z
    }
    this.time += dt
    this.updateEmitters(dt)
    const cam = this.cameraPos
    const wind = this.wind
    this.litBatch.begin()
    this.litPool.update(
      dt, this.litBatch, cam.x, cam.y, cam.z,
      wind.x, wind.y, wind.z, this.time,
    )
    this.litGeometry.value = this.litBatch.end()
    this.addBatch.begin()
    this.addPool.update(
      dt, this.addBatch, cam.x, cam.y, cam.z,
      wind.x, wind.y, wind.z, this.time,
    )
    this.tracerPool.update(dt, this.addBatch, FRAME_CONE, FRAME_GLOW)
    this.addGeometry.value = this.addBatch.end()
    this.debrisBatch.begin()
    this.debrisPool.update(dt, this.debrisBatch)
    this.debrisGeometry.value = this.debrisBatch.end()
    this.shellBatch.begin()
    // ... raycast callback, shellPool.update (emits 'shell:bounce'), shellGeometry ...
    this.decalGeometry.value = this.decalPool.buildGeometry()
  }`;

  var EFFECTS_MATERIAL_SRC = `export const EffectsMaterial = com((props: EffectsMaterialProps): Mountable<GfxNode> => {
  let handle: MaterialHandle | null = null
  let compiled = false

  return element({
    getBounds: () => null,
    draw: (node: GfxNode) => {
      const vertices = unref(props.vertices)
      const visible = unref(props.visible) ?? true
      if (!visible || !vertices || vertices.length === 0) return

      if (!compiled) {
        compiled = true
        handle = node.createMaterial({
          vertex: props.vertex,
          fragment: props.fragment,
          wgsl: props.wgsl,
          attributes: props.attributes,
          uniforms: props.uniforms,
          samplers: props.samplers,
          blend: props.blend,
          transparent: unref(props.transparent) ?? false,
          depthWrite: unref(props.depthWrite) ?? true,
          depthTest: unref(props.depthTest) ?? true,
          cull: props.cull,
        })
      }
      if (!handle) return

      const textureOptions = unref(props.textureOptions) ?? []
      const textures = (unref(props.textures) ?? []).map((source, index) =>
        source ? node.createTexture(source, textureOptions[index]) : null,
      )

      node.drawMaterial({
        material: handle,
        vertices,
        uniforms: unref(props.values),
        textures,
      })
    },
    deps: () => [
      unref(props.vertices),
      unref(props.visible),
      unref(props.values),
      unref(props.textures),
      unref(props.textureOptions),
    ],
  })
})`;

  var BIQUAD_SRC = `export function biquadCoeffs(
  type: FilterType,
  freq: number,
  q: number,
  sr: number
): [number, number, number, number, number] {
  const w0 = (TAU * Math.max(10, Math.min(freq, sr * 0.47))) / sr
  const cos = Math.cos(w0)
  const sin = Math.sin(w0)
  const alpha = sin / (2 * q)
  let b0: number
  let b1: number
  let b2: number
  const a0 = 1 + alpha
  const a1 = -2 * cos
  const a2 = 1 - alpha
  if (type === 'lp') {
    b0 = (1 - cos) / 2
    b1 = 1 - cos
    b2 = b0
  } else if (type === 'hp') {
    b0 = (1 + cos) / 2
    b1 = -(1 + cos)
    b2 = b0
  } else {
    b0 = alpha
    b1 = 0
    b2 = -alpha
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}

/** In-place biquad filter — the original's \`tn\`. */
export function biquadInPlace(
  buf: Float32Array,
  type: FilterType,
  freq: number,
  q: number,
  sr: number
): Float32Array {
  const [b0, b1, b2, a1, a2] = biquadCoeffs(type, freq, q, sr)
  let z1 = 0
  let z2 = 0
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i]
    const y = b0 * x + z1
    z1 = b1 * x - a1 * y + z2
    z2 = b2 * x - a2 * y
    buf[i] = y
  }
  return buf
}`;

  var DECAY_ENV_SRC = `/** Attack/decay envelope — the original's \`co\`. */
export const decayEnv =
  (tau: number, attack = 0) =>
  (t: number): number =>
    attack > 0
      ? (1 - Math.exp(-t / attack)) * Math.exp(-t / tau)
      : Math.exp(-t / tau)`;

  var MODAL_SRC = `/** Sum of exponentially decaying sine partials — the original's \`dn\`. */
export function modal(
  sr: number,
  seconds: number,
  partials: Partial[],
  rng?: Rng
): Float32Array {
  const buf = alloc(sr, seconds)
  for (const [freq, decay, amp] of partials) {
    if (freq > sr * 0.46) continue
    const w = (TAU * freq) / sr
    const phase = rng ? rng() * TAU : 0
    const damp = Math.exp(-1 / (decay * sr))
    let a = amp
    for (let i = 0; i < buf.length; i++) {
      buf[i] += Math.sin(w * i + phase) * a
      a *= damp
      if (a < 1e-5) break
    }
  }
  const attack = Math.min(buf.length, Math.round(4e-4 * sr))
  for (let i = 0; i < attack; i++) buf[i] *= i / attack
  return buf
}`;

  var RIFLE_SHOT_SRC = `export function rifleShot(sr: number, rng: Rng, variant: number): Float32Array {
  const pitch = [1, 0.955, 1.045, 0.985][variant & 3]
  const bright = [1, 1.12, 0.9, 1.05][variant & 3]
  const out = alloc(sr, 0.32)
  mixAt(out, filteredNoise(sr, rng, 0.012, 0.0011, { hp: 2600 * bright }), 0, 2.6, sr)
  mixAt(out, filteredNoise(sr, rng, 0.02, 0.003, { hp: 1200, lp: 8000 }), 2e-4, 1.2, sr)
  mixAt(out, sineSweep(sr, 0.11, 160 * pitch, 45 * pitch, 0.024, 0.03, 0.003), 0, 0.62, sr)
  mixAt(out, filteredNoise(sr, rng, 0.22, 0.03, {
    hp: 300 * pitch,
    lp: 2500 * pitch * bright,
    att: 0.0012,
  }), 0, 1.5, sr)
  mixAt(out, filteredNoise(sr, rng, 0.09, 0.016, { bp: 760 * pitch, q: 2.2, att: 0.001 }), 0, 0.9, sr)
  mixAt(out, filteredNoise(sr, rng, 0.16, 0.04, { hp: 4800 }), 0.001, 0.34, sr)
  const mech = 0.035 + (variant - 1.5) * 0.0015
  mixAt(out, modal(sr, 0.05, [
    [2150 * pitch, 0.007, 1],
    [3420 * pitch, 0.006, 0.7],
    [5230, 0.004, 0.5],
    [880 * pitch, 0.012, 0.5],
  ], rng), mech, 0.26, sr)
  mixAt(out, filteredNoise(sr, rng, 0.012, 0.002, { bp: 3100, q: 1.2 }), mech, 0.3, sr)
  mixAt(out, modal(sr, 0.05, [
    [1780 * pitch, 0.008, 1],
    [2890 * pitch, 0.006, 0.6],
    [640 * pitch, 0.02, 0.5],
  ], rng), mech + 0.027, 0.17, sr)
  mixAt(out, filteredNoise(sr, rng, 0.01, 0.002, { bp: 2400, q: 1.2 }), mech + 0.027, 0.16, sr)
  mixAt(out, modal(sr, 0.2, [
    [712 * pitch, 0.05, 1],
    [1466 * pitch, 0.03, 0.4],
  ], rng), mech + 0.03, 0.035, sr)
  return saturate(scale(out, 0.46), 1.5)
}`;

  var SOUND_DEF_SRC = `/** Synthesis and playback metadata for one sound. */
export interface SoundDef {
  gen: SynthFn
  /** Number of pre-rendered variants. */
  variants: number
  /** Default sample rate. */
  sr: number
  /** Peak normalization target. */
  peak: number
  bus?: BusName
  /** Maximum simultaneous voices of this sound. */
  max?: number
  /** Voice-stealing priority. */
  pri?: number
  /** Render synchronously at boot. */
  boot?: boolean
  /** Panner reference distance. */
  ref?: number
  /** Panner rolloff factor. */
  roll?: number
  loop?: boolean
  music?: boolean
  impulse?: boolean
}

const SR_44K = 44100
const SR_32K = 32000
const SR_22K = 22050

/** Complete sound catalog keyed by sound name. */
export const SOUNDS: Record<string, SoundDef> = {
  rifle_shot: {
    gen: rifleShot,
    variants: 4,
    sr: SR_44K,
    peak: 0.97,
    bus: 'near',
    max: 5,
    pri: 9,
    boot: true,
  },
  // ... ~57 more sounds: impacts, steps, enemies, ambience, music, IRs ...
}`;

  var AUDIO_MAIN_SRC = `  const master = gain(1)
  const compressor = ctx.createDynamicsCompressor()
  const compGain = gain(0.45)
  const shaper = ctx.createWaveShaper()
  const volume = gain(0.9)
  compressor.threshold.value = -10
  compressor.knee.value = 6
  compressor.ratio.value = 6
  compressor.attack.value = 0.002
  compressor.release.value = 0.14
  {
    const curve = new Float32Array(2049)
    for (let i = 0; i < 2049; i++) {
      const x = ((i / 2048) * 2 - 1) * 2
      const a = Math.abs(x)
      curve[i] =
        Math.sign(x) * (a <= 0.6 ? a : 0.6 + 0.4 * Math.tanh((a - 0.6) / 0.4))
    }
    shaper.curve = curve
    try {
      shaper.oversample = '2x'
    } catch {}
  }
  master.connect(compressor)
  compressor.connect(compGain)
  compGain.connect(shaper)
  shaper.connect(volume)
  volume.connect(ctx.destination)

  const lowpass = ctx.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.frequency.value = 20000
  lowpass.Q.value = 0.5
  const pauseGain = gain(1)
  lowpass.connect(pauseGain)
  pauseGain.connect(master)

  const buses: Record<BusName, GainNode> = {
    world: gain(1),
    near: gain(0.95),
    amb: gain(0.55),
    dry: gain(1),
    music: gain(0.62),
  }
  buses.world.connect(lowpass)
  buses.near.connect(lowpass)
  buses.amb.connect(lowpass)
  buses.dry.connect(master)
  const musicDuck = gain(1)
  buses.music.connect(musicDuck)
  musicDuck.connect(master)`;

  var AUDIO_REVERB_SRC = `  const reverbSend = gain(1)
  const reverbDry = gain(1)
  const reverbInterior = gain(0)
  const convolverOutdoor = ctx.createConvolver()
  const convolverShed = ctx.createConvolver()
  const reverbOutGain = gain(0.75)
  const reverbShedGain = gain(0.95)
  const worldSend = gain(0.9)
  const nearSend = gain(0.32)
  const musicSend = gain(0.2)
  buses.world.connect(worldSend)
  worldSend.connect(reverbSend)
  buses.near.connect(nearSend)
  nearSend.connect(reverbSend)
  reverbSend.connect(reverbDry)
  reverbSend.connect(reverbInterior)
  reverbDry.connect(convolverOutdoor)
  reverbInterior.connect(convolverShed)
  convolverOutdoor.connect(reverbOutGain)
  convolverShed.connect(reverbShedGain)
  reverbOutGain.connect(lowpass)
  reverbShedGain.connect(lowpass)
  buses.music.connect(musicSend)
  musicSend.connect(convolverShed)
  getBuffer('ir_outdoor', 0, (buffer) => {
    convolverOutdoor.buffer = buffer
  })
  getBuffer('ir_shed', 0, (buffer) => {
    convolverShed.buffer = buffer
  })`;

  var PANNER_SRC = `  function createPanner(hrtf: boolean): PannerNode {
    const panner = ctx.createPanner()
    panner.panningModel = hrtf ? 'HRTF' : 'equalpower'
    panner.distanceModel = 'inverse'
    panner.refDistance = 3
    panner.rolloffFactor = 0.6
    panner.maxDistance = 400
    panner.coneInnerAngle = 360
    return panner
  }`;

  var SELECT_VOICE_SRC = `  function selectVoice(
    pool: Voice[],
    name: string,
    def: SoundDef,
    now: number
  ): Voice | null {
    let free: Voice | null = null
    let sameCount = 0
    let oldestSame: Voice | null = null
    let lowest: Voice | null = null
    for (let i = 0; i < pool.length; i++) {
      const voice = pool[i]
      if (voice.endTime <= now) {
        if (!free) free = voice
        continue
      }
      if (voice.name === name) {
        sameCount++
        if (!oldestSame || voice.startTime < oldestSame.startTime) oldestSame = voice
      }
      if (
        !lowest ||
        voice.priority < lowest.priority ||
        (voice.priority === lowest.priority && voice.startTime < lowest.startTime)
      )
        lowest = voice
    }
    if (sameCount >= (def.max || 4)) return oldestSame   // same-name cap
    if (free) return free                                // reuse a finished voice
    return lowest && lowest.priority <= (def.pri || 0) ? lowest : null  // steal or drop
  }`;

  var AUDIO_UPDATE_SRC = `  function update(dt: number): void {
    dt = Math.min(Math.max(+dt || 0, 0), 0.25)
    const camera = context.camera
    const listener = ctx.listener
    if (camera && camera.matrixWorld) {
      const m = camera.matrixWorld.elements
      listenerPos.x = m[12]; listenerPos.y = m[13]; listenerPos.z = m[14]
      // ... copy position / forward / up to the AudioListener ...
    }
    const boxes = context.level?.interiorBoxes
    if (Array.isArray(boxes) && boxes.length) {
      let inside = 0
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i]
        if (box && box.min && box.max &&
            listenerPos.x > box.min.x && listenerPos.x < box.max.x &&
            listenerPos.y > box.min.y - 0.5 && listenerPos.y < box.max.y &&
            listenerPos.z > box.min.z && listenerPos.z < box.max.z) { inside = 1; break }
      }
      interiorTarget = inside
    }
    const damp = (rate: number): number => 1 - Math.exp(-dt * rate)
    interior += (interiorTarget - interior) * damp(3)
    reverbDry.gain.value = 1 - 0.9 * interior
    reverbInterior.gain.value = interior
    if (!isRunning()) return
    startMusic()
    // ... rifle tail trigger, ambience levels, wind, enemy tracking ...
    deafness += ((gameState === 'dead' ? 0.85 : 0) - deafness) * damp(gameState === 'dead' ? 3 : 0.9)
    lowpass.frequency.value = 20000 * Math.pow(0.03, clamp(deafness, 0, 1))
    volume.gain.value = volumeLevel
    // ... music layer gains follow musicTargets(musicIntensity); activeLoops fade ...
  }`;

  var MUSIC_TARGETS_SRC = `  function musicTargets(intensity: number): number[] {
    if (gameState === 'title') return [0.85, 0, 0, 0, 0.9]
    if (gameState === 'intro') return [0.8, 0, 0, 0, 0.6]
    if (gameState === 'dead') return [0.75, 0, 0, 0, 0]
    if (gameState === 'complete') return [0.6, 0, 0, 0, 0.7]
    return [
      0.6 + 0.3 * intensity,
      smoothstep(0.05, 0.5, intensity) * 0.85,
      smoothstep(0.4, 0.8, intensity) * 0.95,
      smoothstep(0.62, 1, intensity) * 0.8,
      0,
    ]
  }`;

  var MUSIC_TIMING_SRC = `export const MUSIC_TIMING = {
  bpm: 100,
  bar: 2.4,
  loopBars: 8,
  sr: 32000,
}

interface Chord {
  root: number
  tones: number[]
  base: number
}

const CHORDS: Chord[] = [
  { root: 38, tones: [0, 3, 7, 12, 10], base: 50 },
  { root: 34, tones: [0, 4, 7, 12, 11], base: 46 },
  { root: 31, tones: [0, 3, 7, 12, 10], base: 43 },
  { root: 33, tones: [0, 5, 7, 12, 10], base: 45 },
]

/** Detuned saw drone voice — the original's \`Jb\`. */
function droneVoice(
  sr: number,
  freq: number,
  attackTime: number,
  attackTau: number,
  releaseTime: number,
  detune: number,
  rng: Rng
): Float32Array {
  const len = Math.round((attackTime + releaseTime) * sr)
  const out = new Float32Array(len)
  const phases = [rng(), rng(), rng()]
  const ratios = [1 - detune, 1, 1 + detune * 1.1]
  for (let i = 0; i < len; i++) {
    const t = i / sr
    let sum = 0
    for (let v = 0; v < 3; v++) {
      phases[v] += (freq * ratios[v]) / sr
      phases[v] -= Math.floor(phases[v])
      sum += 2 * phases[v] - 1          // saw wave
    }
    // ... attack / release envelope ...
    out[i] = sum * env * 0.33
  }
  return fadeEdges(out, sr, 0, 0.1)
}`;

  var IR_SRC = `export function irOutdoor(sr: number, rng: Rng): Float32Array[] {
  const make = (seed: number, variant: number): Float32Array => {
    const r = createRng(seed)
    const out = alloc(sr, 1.4)
    const taps: Array<[number, number]> = [
      [0.062, 0.55],
      [0.089, 0.42],
      [0.118, 0.36],
      [0.151, 0.26],
      [0.178, 0.2],
      [0.243, 0.1],
    ]
    for (const [t, gain] of taps)
      mixAt(
        out,
        filteredNoise(sr, r, 0.01, 0.0018, { hp: 700, lp: 5500 }),
        t * (variant ? 1.07 : 0.96) + randRange(r, 0, 0.006),
        gain * randRange(r, 0.6, 1.15),
        sr
      )
    const tail = noise(sr, 1.3, r)
    biquadInPlace(tail, 'hp', 300, 0.7, sr)
    filterSweep(tail, 'lp', expSweep(6000, 900, 0.6), 0.7, sr)
    mixAt(out, applyEnvelope(tail, sr, decayEnv(0.27, 0.04)), 0.04, 0.045, sr)
    return out
  }
  return [make(Math.floor(rng() * 1e9), 0), make(Math.floor(rng() * 1e9), 1)]
}

/** \`ir_shed\` — the original's \`eC\`. */
export function irShed(sr: number, rng: Rng): Float32Array[] {
  const make = (seed: number, variant: number): Float32Array => {
    const r = createRng(seed)
    const out = alloc(sr, 2.2)
    const early = noise(sr, 2.18, r)
    filterSweep(early, 'lp', expSweep(5200, 650, 0.5), 0.7, sr)
    mixAt(out, applyEnvelope(early, sr, decayEnv(0.33, 0.006)), 0.012, 0.3, sr)
    const low = noise(sr, 2.1, r)
    biquadInPlace(low, 'lp', 260, 0.7, sr)
    mixAt(out, applyEnvelope(low, sr, decayEnv(0.4, 0.01)), 0.012, 0.5, sr)
    // ... 5 early reflection taps at 18 / 31 / 47 / 93 / 139 ms ...
    return out
  }
  return [make(Math.floor(rng() * 1e9), 0), make(Math.floor(rng() * 1e9), 1)]
}`;

  // ---------------------------------------------------------------------------
  // DSP helpers for the interactive audio demo (mirror Saltline's synthesis.ts)
  // ---------------------------------------------------------------------------

  function createRng(seed) {
    var state = seed >>> 0;
    return function () {
      state |= 0;
      state = (state + 1831565813) | 0;
      var t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function alloc(sr, seconds) {
    return new Float32Array(Math.max(1, Math.round(sr * seconds)));
  }

  function noise(sr, seconds, rng) {
    var out = alloc(sr, seconds);
    for (var i = 0; i < out.length; i++) out[i] = rng() * 2 - 1;
    return out;
  }

  function biquadCoeffs(type, freq, q, sr) {
    var w0 = (TAU * Math.max(10, Math.min(freq, sr * 0.47))) / sr;
    var cos = Math.cos(w0);
    var sin = Math.sin(w0);
    var alpha = sin / (2 * q);
    var b0, b1, b2;
    var a0 = 1 + alpha;
    var a1 = -2 * cos;
    var a2 = 1 - alpha;
    if (type === 'lp') {
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = b0;
    } else if (type === 'hp') {
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = b0;
    } else {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
    }
    return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  }

  function biquadInPlace(buf, type, freq, q, sr) {
    var c = biquadCoeffs(type, freq, q, sr);
    var b0 = c[0], b1 = c[1], b2 = c[2], a1 = c[3], a2 = c[4];
    var z1 = 0, z2 = 0;
    for (var i = 0; i < buf.length; i++) {
      var x = buf[i];
      var y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      buf[i] = y;
    }
    return buf;
  }

  function filterSweep(buf, type, freqFn, q, sr) {
    var len = buf.length;
    var z1 = 0, z2 = 0;
    var coeffs = null;
    for (var i = 0; i < len; i++) {
      if ((i & 31) === 0) {
        var t = i / len;
        coeffs = biquadCoeffs(type, typeof freqFn === 'function' ? freqFn(t) : freqFn, q, sr);
      }
      var x = buf[i];
      var y = coeffs[0] * x + z1;
      z1 = coeffs[1] * x - coeffs[3] * y + z2;
      z2 = coeffs[2] * x - coeffs[4] * y;
      buf[i] = y;
    }
    return buf;
  }

  function decayEnv(tau, attack) {
    return function (t) {
      return attack > 0
        ? (1 - Math.exp(-t / attack)) * Math.exp(-t / tau)
        : Math.exp(-t / tau);
    };
  }

  function applyEnvelope(buf, sr, env) {
    for (var i = 0; i < buf.length; i++) buf[i] *= env(i / sr);
    return buf;
  }

  function peak(buf) {
    var max = 0;
    for (var i = 0; i < buf.length; i++) {
      var v = Math.abs(buf[i]);
      if (v > max) max = v;
    }
    return max;
  }

  function scale(buf, gain) {
    for (var i = 0; i < buf.length; i++) buf[i] *= gain;
    return buf;
  }

  function saturate(buf, drive) {
    var norm = 1 / Math.tanh(drive);
    for (var i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i] * drive) * norm;
    return buf;
  }

  function mixAt(dst, src, offsetSec, gain, sr) {
    var offset = Math.round(offsetSec * sr);
    var end = Math.min(src.length, dst.length - offset);
    for (var i = Math.max(0, -offset); i < end; i++) dst[offset + i] += src[i] * gain;
    return dst;
  }

  function filteredNoise(sr, rng, seconds, decay, opts) {
    opts = opts || {};
    var buf = noise(sr, seconds, rng);
    if (opts.hp) biquadInPlace(buf, 'hp', opts.hp, 0.707, sr);
    if (opts.lp) biquadInPlace(buf, 'lp', opts.lp, 0.707, sr);
    if (opts.bp) biquadInPlace(buf, 'bp', opts.bp, opts.q || 1, sr);
    applyEnvelope(buf, sr, decayEnv(decay, opts.att || 0));
    var p = peak(buf);
    return p > 0 ? scale(buf, 1 / p) : buf;
  }

  function sineSweep(sr, seconds, f0, f1, sweepTau, decayTau, attack) {
    var buf = alloc(sr, seconds);
    var phase = 0;
    for (var i = 0; i < buf.length; i++) {
      var t = i / sr;
      phase += (TAU * (f1 + (f0 - f1) * Math.exp(-t / sweepTau))) / sr;
      buf[i] = Math.sin(phase) * Math.exp(-t / decayTau) * (1 - Math.exp(-t / (attack || 6e-4)));
    }
    return buf;
  }

  function modal(sr, seconds, partials, rng) {
    var buf = alloc(sr, seconds);
    for (var p = 0; p < partials.length; p++) {
      var freq = partials[p][0], decay = partials[p][1], amp = partials[p][2];
      if (freq > sr * 0.46) continue;
      var w = (TAU * freq) / sr;
      var phase = rng ? rng() * TAU : 0;
      var damp = Math.exp(-1 / (decay * sr));
      var a = amp;
      for (var i = 0; i < buf.length; i++) {
        buf[i] += Math.sin(w * i + phase) * a;
        a *= damp;
        if (a < 1e-5) break;
      }
    }
    var attack = Math.min(buf.length, Math.round(4e-4 * sr));
    for (var k = 0; k < attack; k++) buf[k] *= k / attack;
    return buf;
  }

  function crossfadeLoop(buf, loopLen, equalPower) {
    var overlap = buf.length - loopLen;
    var out = new Float32Array(loopLen);
    out.set(buf.subarray(0, loopLen));
    for (var i = 0; i < overlap; i++) {
      var t = (i + 0.5) / overlap;
      var a = equalPower ? Math.sin((t * Math.PI) / 2) : t;
      var b = equalPower ? Math.cos((t * Math.PI) / 2) : 1 - t;
      out[i] = buf[i] * a + buf[loopLen + i] * b;
    }
    return out;
  }

  function renderRifle(sr, rng, pitch, decay, cutoff, drive) {
    var out = alloc(sr, 0.32);
    var d = decay;
    mixAt(out, filteredNoise(sr, rng, 0.012, 0.0011 * d, { hp: 2600 }), 0, 2.6, sr);
    mixAt(out, filteredNoise(sr, rng, 0.02, 0.003 * d, { hp: 1200, lp: 8000 }), 2e-4, 1.2, sr);
    mixAt(out, sineSweep(sr, 0.11, 160 * pitch, 45 * pitch, 0.024, 0.03 * d, 0.003), 0, 0.62, sr);
    mixAt(out, filteredNoise(sr, rng, 0.22, 0.03 * d, { hp: 300 * pitch, lp: 2500 * pitch, att: 0.0012 }), 0, 1.5, sr);
    mixAt(out, filteredNoise(sr, rng, 0.09, 0.016 * d, { bp: 760 * pitch, q: 2.2, att: 0.001 }), 0, 0.9, sr);
    mixAt(out, filteredNoise(sr, rng, 0.16, 0.04 * d, { hp: 4800 }), 0.001, 0.34, sr);
    var mech = 0.035;
    mixAt(out, modal(sr, 0.05, [
      [2150 * pitch, 0.007, 1],
      [3420 * pitch, 0.006, 0.7],
      [5230, 0.004, 0.5],
      [880 * pitch, 0.012, 0.5],
    ], rng), mech, 0.26, sr);
    mixAt(out, filteredNoise(sr, rng, 0.012, 0.002, { bp: 3100, q: 1.2 }), mech, 0.3, sr);
    mixAt(out, modal(sr, 0.05, [
      [1780 * pitch, 0.008, 1],
      [2890 * pitch, 0.006, 0.6],
      [640 * pitch, 0.02, 0.5],
    ], rng), mech + 0.027, 0.17, sr);
    mixAt(out, filteredNoise(sr, rng, 0.01, 0.002, { bp: 2400, q: 1.2 }), mech + 0.027, 0.16, sr);
    biquadInPlace(out, 'lp', cutoff, 0.7, sr);
    return saturate(scale(out, 0.46), drive);
  }

  function renderExplosion(sr, rng, pitch, decay, cutoff, drive) {
    var out = alloc(sr, 2.2);
    var d = decay;
    mixAt(out, filteredNoise(sr, rng, 0.03, 0.006 * d, { hp: 1500 }), 0, 1.8, sr);
    mixAt(out, sineSweep(sr, 1.6, 96 * pitch, 27, 0.16, 0.36 * d, 0.001), 0, 0.85, sr);
    var blast = noise(sr, 1.6, rng);
    filterSweep(blast, 'lp', function (t) {
      return 2800 * Math.pow(260 / 2800, Math.pow(t, 0.5));
    }, 0.7, sr);
    mixAt(out, applyEnvelope(blast, sr, decayEnv(0.26 * d, 0.002)), 0, 3.2, sr);
    var rumble = noise(sr, 2.0, rng);
    biquadInPlace(rumble, 'lp', 120, 0.7, sr);
    mixAt(out, applyEnvelope(rumble, sr, decayEnv(0.7 * d, 0.03)), 0, 2.2, sr);
    mixAt(out, filteredNoise(sr, rng, 0.5, 0.09 * d, { bp: 520 * pitch, q: 1.2 }), 0, 1.3, sr);
    for (var i = 0; i < 5; i++) {
      var freq = 900 + rng() * 2700;
      mixAt(out, modal(sr, 0.2, [
        [freq, 0.02 + rng() * 0.04, 1],
        [freq * 1.61, 0.02, 0.5],
      ], rng), 0.4 + rng() * 1.2, 0.03 + rng() * 0.06, sr);
    }
    biquadInPlace(out, 'lp', cutoff, 0.7, sr);
    return saturate(scale(out, 0.36), drive);
  }

  function renderWind(sr, rng, pitch, decay, cutoff, drive) {
    var seconds = 2;
    var buf = noise(sr, seconds + 0.4, rng);
    filterSweep(buf, 'bp', function (t) {
      var a = t * seconds;
      return (380 + 190 * Math.sin((TAU * a) / 2) + 90 * Math.sin((TAU * a) / 0.667 + 1)) * pitch;
    }, 1.3, sr);
    var loop = crossfadeLoop(buf, Math.round(sr * seconds), true);
    biquadInPlace(loop, 'lp', cutoff, 0.7, sr);
    return saturate(scale(loop, 0.5), drive);
  }

  function fft(re, im) {
    var n = re.length;
    var j = 0;
    for (var i = 1; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        var tr = re[i]; re[i] = re[j]; re[j] = tr;
        var ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var ang = -TAU / len;
      var wr = Math.cos(ang), wi = Math.sin(ang);
      for (var i2 = 0; i2 < n; i2 += len) {
        var cr = 1, ci = 0;
        for (var k = 0; k < len / 2; k++) {
          var ur = re[i2 + k], ui = im[i2 + k];
          var vr = re[i2 + k + len / 2] * cr - im[i2 + k + len / 2] * ci;
          var vi = re[i2 + k + len / 2] * ci + im[i2 + k + len / 2] * cr;
          re[i2 + k] = ur + vr;
          im[i2 + k] = ui + vi;
          re[i2 + k + len / 2] = ur - vr;
          im[i2 + k + len / 2] = ui - vi;
          var ncr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = ncr;
        }
      }
    }
  }

  function computeSpectrum(buf, sr, bars) {
    var N = 1024;
    var start = 0;
    var best = 0;
    for (var i = 0; i + N <= buf.length; i += 256) {
      var e = 0;
      for (var j = 0; j < N; j += 8) e += buf[i + j] * buf[i + j];
      if (e > best) { best = e; start = i; }
    }
    if (buf.length < N) start = 0;
    var re = new Float32Array(N);
    var im = new Float32Array(N);
    for (var k = 0; k < N && start + k < buf.length; k++) {
      var w = 0.5 - 0.5 * Math.cos((TAU * k) / (N - 1));
      re[k] = buf[start + k] * w;
    }
    fft(re, im);
    var out = new Float32Array(bars);
    var nyq = sr / 2;
    for (var b = 0; b < bars; b++) {
      var f0 = 40 * Math.pow(12000 / 40, b / bars);
      var f1 = 40 * Math.pow(12000 / 40, (b + 1) / bars);
      var i0 = Math.max(1, Math.floor((f0 / nyq) * (N / 2)));
      var i1 = Math.max(i0 + 1, Math.floor((f1 / nyq) * (N / 2)));
      var m = 0;
      for (var q = i0; q < i1 && q < N / 2; q++) {
        var mag = Math.sqrt(re[q] * re[q] + im[q] * im[q]);
        if (mag > m) m = mag;
      }
      var db = 20 * Math.log10(m / (N / 2) + 1e-9);
      out[b] = Math.max(0, Math.min(1, (db + 60) / 60));
    }
    return out;
  }

  function makeIR(ctx, seconds) {
    var sr = ctx.sampleRate;
    var len = Math.round(sr * seconds);
    var buf = ctx.createBuffer(1, len, sr);
    var data = buf.getChannelData(0);
    var rng = createRng(4242);
    var taps = [[0.062, 0.55], [0.089, 0.42], [0.118, 0.36], [0.151, 0.26], [0.178, 0.2], [0.243, 0.1]];
    for (var t = 0; t < taps.length; t++) {
      var start = Math.round(taps[t][0] * sr);
      var g = taps[t][1];
      var tapLen = Math.round(0.01 * sr);
      for (var i = 0; i < tapLen && start + i < len; i++) {
        data[start + i] += (rng() * 2 - 1) * g * Math.exp(-i / (0.0018 * sr));
      }
    }
    for (var k = 0; k < len; k++) {
      var time = k / sr;
      if (time > 0.04) data[k] += (rng() * 2 - 1) * 0.045 * Math.exp(-time / 0.27);
    }
    return buf;
  }

  function smoothstep(e0, e1, x) {
    var t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  // ---------------------------------------------------------------------------
  // Demo 1 — particle pool visualization
  // ---------------------------------------------------------------------------

  function initPoolDemo(root) {
    var canvas = root.querySelector('#ch23-pool-canvas');
    var controlsEl = root.querySelector('#ch23-pool-controls');
    var readoutEl = root.querySelector('#ch23-pool-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var CAP = 96;
    var COLS = 12;
    var ROWS = 8;
    var px = new Float32Array(CAP);
    var py = new Float32Array(CAP);
    var vx = new Float32Array(CAP);
    var vy = new Float32Array(CAP);
    var age = new Float32Array(CAP);
    var life = new Float32Array(CAP);
    var alive = new Uint8Array(CAP);
    var flash = new Float32Array(CAP);
    var free = new Uint16Array(CAP);
    var freeTop = CAP;
    var next = 0;
    var live = 0;
    var emitted = 0;
    var dropped = 0;
    var overwritten = 0;
    var peakLive = 0;
    var reused = 0;
    var acc = 0;
    var pendingBurst = 0;
    var readoutTimer = 0;
    var state = { rate: 40, life: 1.4, gravity: 6, drag: 1.2, mode: 'freelist' };

    function resetPool() {
      alive.fill(0);
      flash.fill(0);
      freeTop = CAP;
      for (var i = 0; i < CAP; i++) free[i] = CAP - 1 - i;
      next = 0;
      live = 0;
      emitted = 0;
      dropped = 0;
      overwritten = 0;
      peakLive = 0;
      reused = 0;
      acc = 0;
      pendingBurst = 0;
    }
    resetPool();

    function emitOne(w, h) {
      var slot;
      if (state.mode === 'ring') {
        slot = next;
        next = (next + 1) % CAP;
        if (alive[slot]) overwritten++;
        if (emitted >= CAP) reused++;
      } else {
        if (freeTop === 0) { dropped++; return; }
        slot = free[--freeTop];
        if (emitted >= CAP) reused++;
      }
      var cx = w * 0.31;
      var cy = h - 26;
      var ang = -Math.PI / 2 + (Math.random() - 0.5) * 1.1;
      var speed = 90 + Math.random() * 130;
      px[slot] = cx + (Math.random() - 0.5) * 16;
      py[slot] = cy;
      vx[slot] = Math.cos(ang) * speed;
      vy[slot] = Math.sin(ang) * speed;
      age[slot] = 0;
      life[slot] = state.life * (0.7 + Math.random() * 0.6);
      alive[slot] = 1;
      flash[slot] = 1;
      emitted++;
    }

    function step(dt, w, h) {
      var simW = w * 0.62;
      var floorY = h - 14;
      acc += state.rate * dt;
      while (acc >= 1) { acc -= 1; emitOne(w, h); }
      while (pendingBurst > 0) { pendingBurst--; emitOne(w, h); }
      var dragK = 1 - Math.exp(-state.drag * dt);
      var count = 0;
      for (var i = 0; i < CAP; i++) {
        if (flash[i] > 0) flash[i] = Math.max(0, flash[i] - dt * 3);
        if (!alive[i]) continue;
        age[i] += dt;
        if (age[i] >= life[i]) {
          alive[i] = 0;
          if (state.mode === 'freelist') free[freeTop++] = i;
          continue;
        }
        vx[i] += (0 - vx[i]) * dragK;
        vy[i] += (0 - vy[i]) * dragK;
        vy[i] += state.gravity * 50 * dt;
        px[i] += vx[i] * dt;
        py[i] += vy[i] * dt;
        if (py[i] > floorY) {
          py[i] = floorY;
          vy[i] = -vy[i] * 0.35;
          vx[i] *= 0.7;
        }
        if (px[i] < 4) { px[i] = 4; vx[i] = Math.abs(vx[i]) * 0.5; }
        if (px[i] > simW - 4) { px[i] = simW - 4; vx[i] = -Math.abs(vx[i]) * 0.5; }
        count++;
      }
      live = count;
      if (live > peakLive) peakLive = live;
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">策略</span><span class="v">' + (state.mode === 'ring' ? '环形覆盖' : '空闲栈') + '</span></span>' +
        '<span class="kv"><span class="k">存活</span><span class="v good">' + live + ' / ' + CAP + '</span></span>' +
        '<span class="kv"><span class="k">空闲</span><span class="v">' + (CAP - live) + '</span></span>' +
        '<span class="kv"><span class="k">已发射</span><span class="v">' + emitted + '</span></span>' +
        '<span class="kv"><span class="k">丢弃</span><span class="v ' + (dropped ? 'bad' : '') + '">' + dropped + '</span></span>' +
        '<span class="kv"><span class="k">覆盖</span><span class="v ' + (overwritten ? 'warn' : '') + '">' + overwritten + '</span></span>' +
        '<span class="kv"><span class="k">复用</span><span class="v">' + reused + '</span></span>' +
        '<span class="kv"><span class="k">峰值</span><span class="v">' + peakLive + '</span></span>';
    }

    T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      step(dt, w, h);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var simW = w * 0.62;
      ctx.strokeStyle = 'rgba(76,201,240,0.18)';
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, simW - 1, h - 1);
      ctx.strokeStyle = 'rgba(76,201,240,0.25)';
      ctx.beginPath();
      ctx.moveTo(0, h - 14);
      ctx.lineTo(simW, h - 14);
      ctx.stroke();

      for (var i = 0; i < CAP; i++) {
        if (!alive[i]) continue;
        var t = age[i] / life[i];
        var a = t < 0.1 ? t / 0.1 : (t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1);
        var r = 2 + 3 * (1 - t);
        var cr = Math.round(76 + (255 - 76) * t);
        var cg = Math.round(201 + (183 - 201) * t);
        var cb = Math.round(240 + (3 - 240) * t);
        ctx.fillStyle = 'rgba(' + cr + ',' + cg + ',' + cb + ',' + (0.25 + 0.75 * a) + ')';
        ctx.beginPath();
        ctx.arc(px[i], py[i], r, 0, Math.PI * 2);
        ctx.fill();
      }

      var gx = simW + 14;
      var gw = w - gx - 10;
      var gh = h - 56;
      var cellW = gw / COLS;
      var cellH = gh / ROWS;
      for (var s = 0; s < CAP; s++) {
        var col = s % COLS;
        var row = Math.floor(s / COLS);
        var x = gx + col * cellW;
        var y = 26 + row * cellH;
        var pad = 1.5;
        if (alive[s]) {
          var tt = age[s] / life[s];
          var rr = Math.round(76 + (255 - 76) * tt);
          var gg = Math.round(201 + (183 - 201) * tt);
          var bb = Math.round(240 + (3 - 240) * tt);
          ctx.fillStyle = 'rgba(' + rr + ',' + gg + ',' + bb + ',0.85)';
        } else {
          ctx.fillStyle = 'rgba(30,47,82,0.55)';
        }
        ctx.fillRect(x + pad, y + pad, cellW - pad * 2, cellH - pad * 2);
        if (flash[s] > 0) {
          ctx.strokeStyle = 'rgba(255,183,3,' + flash[s] + ')';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x + pad, y + pad, cellW - pad * 2, cellH - pad * 2);
        }
      }

      ctx.fillStyle = '#93a4c3';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillText('模拟区', 8, 16);
      ctx.fillText('粒子池 ' + CAP + ' 槽位 · ' + (state.mode === 'ring' ? '环形覆盖' : '空闲栈'), gx, 16);

      var barY = h - 22;
      ctx.fillStyle = 'rgba(30,47,82,0.8)';
      ctx.fillRect(gx, barY, gw, 8);
      ctx.fillStyle = '#4cc9f0';
      ctx.fillRect(gx, barY, gw * (live / CAP), 8);
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('占用 ' + live + '/' + CAP, gx, barY - 4);

      readoutTimer += dt;
      if (readoutTimer > 0.12) {
        readoutTimer = 0;
        updateReadout();
      }
    }, { animate: true });

    T.controls(controlsEl, [
      {
        type: 'slider', name: 'rate', label: '发射速率', min: 0, max: 120, step: 1, value: 40,
        format: function (v) { return v + ' /s'; },
        onInput: function (v) { state.rate = v; },
      },
      {
        type: 'slider', name: 'life', label: '寿命', min: 0.3, max: 3, step: 0.05, value: 1.4,
        format: function (v) { return T.fmt(v, 2) + ' s'; },
        onInput: function (v) { state.life = v; },
      },
      {
        type: 'slider', name: 'gravity', label: '重力', min: 0, max: 12, step: 0.1, value: 6,
        format: function (v) { return T.fmt(v, 1) + ' m/s²'; },
        onInput: function (v) { state.gravity = v; },
      },
      {
        type: 'slider', name: 'drag', label: '阻力', min: 0, max: 4, step: 0.05, value: 1.2,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.drag = v; },
      },
      {
        type: 'select', name: 'mode', label: '池策略', value: 'freelist',
        options: [
          { value: 'freelist', label: '空闲栈（ParticlePool）' },
          { value: 'ring', label: '环形覆盖（DebrisPool）' },
        ],
        onInput: function (v) { state.mode = v; resetPool(); },
      },
      { type: 'button', name: 'burst', label: '爆发 +40', onClick: function () { pendingBurst += 40; } },
      { type: 'button', name: 'clear', label: '清空', onClick: function () { resetPool(); } },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 2 — procedural audio synthesis + waveform / spectrum
  // ---------------------------------------------------------------------------

  function initSynthDemo(root) {
    var canvas = root.querySelector('#ch23-synth-canvas');
    var controlsEl = root.querySelector('#ch23-synth-controls');
    var readoutEl = root.querySelector('#ch23-synth-readout');
    var statusEl = root.querySelector('#ch23-synth-status');
    if (!canvas || !controlsEl || !readoutEl) return;

    var audioCtx = null;
    var source = null;
    var analyser = null;
    var gainNode = null;
    var convolver = null;
    var wetGain = null;
    var playing = false;
    var rendered = null;
    var renderedInfo = { sr: 44100, peak: 0, rms: 0, duration: 0 };
    var state = { sound: 'rifle', pitch: 1, decay: 1, cutoff: 8000, drive: 1.5, reverb: false };

    function setStatus(text) {
      if (statusEl) statusEl.textContent = text;
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">声音</span><span class="v">' + state.sound + '</span></span>' +
        '<span class="kv"><span class="k">采样率</span><span class="v">' + renderedInfo.sr + ' Hz</span></span>' +
        '<span class="kv"><span class="k">时长</span><span class="v">' + T.fmt(renderedInfo.duration, 2) + ' s</span></span>' +
        '<span class="kv"><span class="k">峰值</span><span class="v">' + T.fmt(renderedInfo.peak, 2) + '</span></span>' +
        '<span class="kv"><span class="k">RMS</span><span class="v">' + T.fmt(renderedInfo.rms, 3) + '</span></span>' +
        '<span class="kv"><span class="k">低通</span><span class="v">' + Math.round(state.cutoff) + ' Hz</span></span>' +
        '<span class="kv"><span class="k">驱动</span><span class="v">' + T.fmt(state.drive, 2) + '</span></span>' +
        '<span class="kv"><span class="k">状态</span><span class="v ' + (playing ? 'good' : 'warn') + '">' + (playing ? '播放中' : '待机') + '</span></span>';
    }

    function renderCurrent() {
      var sr = 44100;
      var rng = createRng(12345);
      var buf;
      if (state.sound === 'rifle') buf = renderRifle(sr, rng, state.pitch, state.decay, state.cutoff, state.drive);
      else if (state.sound === 'explosion') buf = renderExplosion(sr, rng, state.pitch, state.decay, state.cutoff, state.drive);
      else buf = renderWind(sr, rng, state.pitch, state.decay, state.cutoff, state.drive);
      var p = peak(buf);
      if (p > 0) scale(buf, 0.9 / p);
      rendered = buf;
      var sum = 0;
      var pk = 0;
      for (var i = 0; i < buf.length; i++) {
        var v = buf[i];
        sum += v * v;
        if (Math.abs(v) > pk) pk = Math.abs(v);
      }
      renderedInfo = {
        sr: sr,
        peak: pk,
        rms: Math.sqrt(sum / buf.length),
        duration: buf.length / sr,
      };
      updateReadout();
    }

    function stopSource() {
      if (source) {
        try { source.onended = null; source.stop(); } catch (e) { /* ignore */ }
        try { source.disconnect(); } catch (e) { /* ignore */ }
        source = null;
      }
      playing = false;
    }

    function ensureContext() {
      if (audioCtx) return audioCtx;
      var Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.75;
      gainNode = audioCtx.createGain();
      gainNode.gain.value = 0.8;
      gainNode.connect(analyser);
      analyser.connect(audioCtx.destination);
      convolver = audioCtx.createConvolver();
      convolver.buffer = makeIR(audioCtx, 1.4);
      wetGain = audioCtx.createGain();
      wetGain.gain.value = 0.35;
      convolver.connect(wetGain);
      wetGain.connect(audioCtx.destination);
      return audioCtx;
    }

    function play() {
      var ctx = ensureContext();
      if (!ctx) {
        setStatus('当前浏览器不支持 WebAudio');
        return;
      }
      if (ctx.state === 'suspended') {
        try { ctx.resume(); } catch (e) { /* ignore */ }
      }
      stopSource();
      if (!rendered) renderCurrent();
      var buffer = ctx.createBuffer(1, rendered.length, renderedInfo.sr);
      buffer.getChannelData(0).set(rendered);
      var src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = state.sound === 'wind';
      src.connect(gainNode);
      if (state.reverb) src.connect(convolver);
      src.onended = function () {
        if (source === src) {
          playing = false;
          source = null;
          updateReadout();
        }
      };
      src.start();
      source = src;
      playing = true;
      setStatus('播放中 · ' + state.sound);
      updateReadout();
    }

    function stop() {
      stopSource();
      setStatus('已停止');
      updateReadout();
    }

    function rerenderAndMaybeReplay() {
      renderCurrent();
      if (playing) play();
    }

    T.controls(controlsEl, [
      {
        type: 'select', name: 'sound', label: '声音', value: 'rifle',
        options: [
          { value: 'rifle', label: '步枪射击 rifle_shot' },
          { value: 'explosion', label: '爆炸 explosion' },
          { value: 'wind', label: '环境风 wind（循环）' },
        ],
        onInput: function (v) { state.sound = v; rerenderAndMaybeReplay(); },
      },
      {
        type: 'slider', name: 'pitch', label: '音高', min: 0.6, max: 1.6, step: 0.01, value: 1,
        format: function (v) { return T.fmt(v, 2) + '×'; },
        onInput: function (v) { state.pitch = v; rerenderAndMaybeReplay(); },
      },
      {
        type: 'slider', name: 'decay', label: '衰减', min: 0.4, max: 2, step: 0.05, value: 1,
        format: function (v) { return T.fmt(v, 2) + '×'; },
        onInput: function (v) { state.decay = v; rerenderAndMaybeReplay(); },
      },
      {
        type: 'slider', name: 'cutoff', label: '低通截止', min: 300, max: 12000, step: 50, value: 8000,
        format: function (v) { return Math.round(v) + ' Hz'; },
        onInput: function (v) { state.cutoff = v; rerenderAndMaybeReplay(); },
      },
      {
        type: 'slider', name: 'drive', label: '饱和驱动', min: 1, max: 4, step: 0.05, value: 1.5,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.drive = v; rerenderAndMaybeReplay(); },
      },
      {
        type: 'toggle', name: 'reverb', label: '卷积混响', value: false,
        onInput: function (v) {
          state.reverb = v;
          if (source && convolver) {
            try {
              if (v) source.connect(convolver);
              else source.disconnect(convolver);
            } catch (e) { /* ignore */ }
          }
        },
      },
      { type: 'button', name: 'play', label: '▶ 播放', onClick: function () { play(); } },
      { type: 'button', name: 'stop', label: '■ 停止', onClick: function () { stop(); } },
    ]);

    renderCurrent();
    setStatus('点击“播放”启用音频（浏览器要求用户手势）');

    T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var midY = h * 0.28;
      var waveH = h * 0.5;
      ctx.strokeStyle = 'rgba(76,201,240,0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(w, midY);
      ctx.stroke();

      ctx.strokeStyle = '#4cc9f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (playing && analyser) {
        var arr = new Uint8Array(analyser.fftSize);
        analyser.getByteTimeDomainData(arr);
        for (var i = 0; i < arr.length; i++) {
          var x = (i / (arr.length - 1)) * w;
          var y = midY + ((arr[i] - 128) / 128) * (waveH * 0.45);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      } else if (rendered) {
        var n = rendered.length;
        for (var px = 0; px < w; px++) {
          var idx = Math.min(n - 1, Math.floor((px * n) / w));
          var y2 = midY - rendered[idx] * (waveH * 0.45);
          if (px === 0) ctx.moveTo(px, y2);
          else ctx.lineTo(px, y2);
        }
      }
      ctx.stroke();

      var specTop = h * 0.58;
      var specH = h - specTop - 18;
      ctx.fillStyle = 'rgba(124,92,255,0.08)';
      ctx.fillRect(0, specTop, w, specH);

      var bars = 64;
      var mags = null;
      if (playing && analyser) {
        var freq = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(freq);
        mags = new Float32Array(bars);
        var maxBin = freq.length;
        var srForBins = audioCtx ? audioCtx.sampleRate : renderedInfo.sr;
        for (var b = 0; b < bars; b++) {
          var f0 = 40 * Math.pow(12000 / 40, b / bars);
          var f1 = 40 * Math.pow(12000 / 40, (b + 1) / bars);
          var i0 = Math.floor((f0 / (srForBins / 2)) * maxBin);
          var i1 = Math.max(i0 + 1, Math.floor((f1 / (srForBins / 2)) * maxBin));
          var m = 0;
          for (var k = i0; k < i1 && k < maxBin; k++) if (freq[k] > m) m = freq[k];
          mags[b] = m / 255;
        }
      } else if (rendered) {
        mags = computeSpectrum(rendered, renderedInfo.sr, bars);
      }
      if (mags) {
        var bw = w / bars;
        for (var b2 = 0; b2 < bars; b2++) {
          var bh = Math.max(1, mags[b2] * specH);
          var hue = 190 + (b2 / bars) * 80;
          ctx.fillStyle = 'hsla(' + hue + ',85%,62%,0.85)';
          ctx.fillRect(b2 * bw + 0.5, specTop + specH - bh, Math.max(1, bw - 1), bh);
        }
      }

      ctx.fillStyle = '#93a4c3';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillText('波形（时域）', 8, 16);
      ctx.fillText('频谱（频域 · 40 Hz – 12 kHz 对数轴）', 8, specTop - 6);
    }, { animate: true });

    T.onCleanup(root, function () {
      stopSource();
      if (audioCtx) {
        try { audioCtx.close(); } catch (e) { /* ignore */ }
        audioCtx = null;
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Demo 3 — interactive WebAudio graph
  // ---------------------------------------------------------------------------

  function initGraphDemo(root) {
    var canvas = root.querySelector('#ch23-graph-canvas');
    var controlsEl = root.querySelector('#ch23-graph-controls');
    var readoutEl = root.querySelector('#ch23-graph-readout');
    var detailEl = root.querySelector('#ch23-graph-detail');
    if (!canvas || !controlsEl || !readoutEl || !detailEl) return;

    var LW = 760;
    var LH = 360;
    var NODES = [
      { id: 'voices', label: 'voices', sub: 'world 22 · near 12 · dry 8 · music 3', x: 10, y: 10, w: 130, h: 36,
        desc: '一次性音效的声部池。每个声部 = GainNode + 可选 PannerNode；selectVoice 先找空闲声部，再按同名上限和优先级抢占。',
        formula: 'pool: world 22 / near 12 / dry 8 / music 3' },
      { id: 'loops', label: 'loops', sub: 'ambience · music · enemy', x: 160, y: 10, w: 130, h: 36,
        desc: '循环声部（雨、风、海、音乐层、敌人旋翼/伺服）。每个循环有独立 GainNode 和可选 PannerNode，增益/音高每帧平滑逼近目标。',
        formula: 'g += (target − g) · (1 − e^(−rate·dt))' },
      { id: 'world', label: 'world', sub: 'gain 1.0', x: 10, y: 76, w: 76, h: 32,
        desc: '世界总线：带位置的一次性音效（枪声、爆炸、弹壳、敌人开火）。进入 lowpass 和混响发送。',
        formula: 'bus gain = 1.0 · send = 0.9' },
      { id: 'near', label: 'near', sub: 'gain 0.95', x: 96, y: 76, w: 76, h: 32,
        desc: '近场总线：玩家自己的武器、换弹、脚步等非空间化音效。',
        formula: 'bus gain = 0.95 · send = 0.32' },
      { id: 'amb', label: 'amb', sub: 'gain 0.55', x: 182, y: 76, w: 76, h: 32,
        desc: '环境总线：雨、风、海等循环环境声。',
        formula: 'bus gain = 0.55' },
      { id: 'dry', label: 'dry', sub: 'gain 1.0', x: 268, y: 76, w: 76, h: 32,
        desc: '干声总线：不经过 lowpass 和混响的 UI 音效与枪声尾音。',
        formula: 'bus gain = 1.0' },
      { id: 'music', label: 'music', sub: 'gain 0.62', x: 354, y: 76, w: 76, h: 32,
        desc: '音乐总线：5 个音乐层和提示音。经过 musicDuck 后进入 master，同时发送 0.2 到 shed 卷积混响。',
        formula: 'bus gain = 0.62 · send = 0.2' },
      { id: 'musicDuck', label: 'musicDuck', sub: '暂停 ×0.45', x: 354, y: 124, w: 76, h: 28,
        desc: '音乐闪避增益：暂停时压到 0.45，其余时间平滑回到 1。',
        formula: 'gain = duck · (paused ? 0.45 : 1)' },
      { id: 'lowpass', label: 'lowpass', sub: '20000 Hz', x: 10, y: 176, w: 96, h: 34,
        desc: '全局低通滤波器：死亡/耳鸣时截止频率按 deafness 指数下降，模拟听觉被压暗。',
        formula: 'f_c = 20000 · 0.03^deafness' },
      { id: 'pauseGain', label: 'pauseGain', sub: '暂停淡出', x: 126, y: 176, w: 80, h: 34,
        desc: '暂停增益：暂停时平滑降到 0，恢复时平滑回到 1。',
        formula: 'g += (target − g) · (1 − e^(−12·dt))' },
      { id: 'master', label: 'master', sub: 'gain 1.0', x: 226, y: 176, w: 70, h: 34,
        desc: '主总线汇合点：lowpass/pauseGain、dry 总线和 musicDuck 都在这里汇合，然后进入压缩器。',
        formula: 'sum = lowpass + dry + musicDuck' },
      { id: 'compressor', label: 'compressor', sub: '−10 dB · 6:1', x: 316, y: 176, w: 90, h: 34,
        desc: 'DynamicsCompressorNode：阈值 −10 dB、拐点 6 dB、比率 6:1、attack 2 ms、release 140 ms，压住枪声和爆炸的峰值。',
        formula: 'threshold −10 dB · knee 6 · ratio 6 · attack 0.002 s · release 0.14 s' },
      { id: 'compGain', label: 'compGain', sub: '0.45', x: 426, y: 176, w: 70, h: 34,
        desc: '压缩后的补偿增益，把整体电平拉回合适范围。',
        formula: 'gain = 0.45' },
      { id: 'shaper', label: 'shaper', sub: '软限幅', x: 516, y: 176, w: 70, h: 34,
        desc: 'WaveShaperNode 软限幅：|x| ≤ 0.6 线性，超过 0.6 用 tanh 平滑压到 1，2× 过采样。',
        formula: 'y = sign(x) · (|x| ≤ 0.6 ? |x| : 0.6 + 0.4·tanh((|x|−0.6)/0.4))' },
      { id: 'volume', label: 'volume', sub: '0.9', x: 606, y: 176, w: 70, h: 34,
        desc: '用户音量增益，最终输出到 AudioContext.destination。',
        formula: 'gain = volumeLevel (0..1)' },
      { id: 'destination', label: 'destination', sub: '扬声器', x: 606, y: 236, w: 70, h: 34,
        desc: 'AudioContext.destination：最终输出节点。',
        formula: '→ speakers' },
      { id: 'reverbSend', label: 'reverbSend', sub: 'gain 1.0', x: 150, y: 270, w: 80, h: 30,
        desc: '混响发送汇合点：world 0.9、near 0.32 的发送在这里相加，再分到室外和棚内两条卷积路径。',
        formula: 'send = 0.9·world + 0.32·near' },
      { id: 'reverbDry', label: 'reverbDry', sub: '1 − 0.9·interior', x: 250, y: 260, w: 80, h: 28,
        desc: '室外混响路径增益：在室内时衰减到 0.1，室外时为 1。',
        formula: 'g = 1 − 0.9 · interior' },
      { id: 'reverbInterior', label: 'reverbInterior', sub: 'interior', x: 250, y: 296, w: 80, h: 28,
        desc: '棚内混响路径增益：进入室内时从 0 平滑升到 1。',
        formula: 'g = interior' },
      { id: 'convolverOutdoor', label: 'convolverOutdoor', sub: 'ir_outdoor 1.4 s', x: 350, y: 260, w: 100, h: 28,
        desc: '室外卷积混响：1.4 s 脉冲响应，6 个早期反射抽头 + 衰减滤波噪声尾。',
        formula: 'y[n] = Σ x[n−k] · h_outdoor[k]' },
      { id: 'convolverShed', label: 'convolverShed', sub: 'ir_shed 2.2 s', x: 350, y: 296, w: 100, h: 28,
        desc: '棚内卷积混响：2.2 s 脉冲响应，更密的早期反射和更长的低频尾。',
        formula: 'y[n] = Σ x[n−k] · h_shed[k]' },
      { id: 'reverbOutGain', label: 'reverbOutGain', sub: '0.75', x: 470, y: 260, w: 80, h: 28,
        desc: '室外混响返回增益 0.75，回到 lowpass。',
        formula: 'gain = 0.75' },
      { id: 'reverbShedGain', label: 'reverbShedGain', sub: '0.95', x: 470, y: 296, w: 80, h: 28,
        desc: '棚内混响返回增益 0.95，回到 lowpass。',
        formula: 'gain = 0.95' },
    ];
    var EDGES = [
      ['voices', 'world'], ['voices', 'near'], ['voices', 'dry'], ['voices', 'music'],
      ['loops', 'amb'], ['loops', 'music'],
      ['world', 'lowpass'], ['near', 'lowpass'], ['amb', 'lowpass'],
      ['dry', 'master'], ['music', 'musicDuck'], ['musicDuck', 'master'],
      ['lowpass', 'pauseGain'], ['pauseGain', 'master'],
      ['master', 'compressor'], ['compressor', 'compGain'], ['compGain', 'shaper'],
      ['shaper', 'volume'], ['volume', 'destination'],
      ['world', 'reverbSend', '0.9'], ['near', 'reverbSend', '0.32'],
      ['reverbSend', 'reverbDry'], ['reverbSend', 'reverbInterior'],
      ['reverbDry', 'convolverOutdoor'], ['reverbInterior', 'convolverShed'],
      ['convolverOutdoor', 'reverbOutGain'], ['convolverShed', 'reverbShedGain'],
      ['reverbOutGain', 'lowpass'], ['reverbShedGain', 'lowpass'],
      ['music', 'convolverShed', '0.2'],
    ];
    var nodeById = {};
    for (var ni = 0; ni < NODES.length; ni++) nodeById[NODES[ni].id] = NODES[ni];

    var state = { interior: 0, deafness: 0, volume: 0.9, intensity: 0.5 };
    var selected = 'master';
    var lastScale = 1;
    var lastTx = 0;
    var lastTy = 0;

    function musicTargets(intensity) {
      return [
        0.6 + 0.3 * intensity,
        smoothstep(0.05, 0.5, intensity) * 0.85,
        smoothstep(0.4, 0.8, intensity) * 0.95,
        smoothstep(0.62, 1, intensity) * 0.8,
        0,
      ];
    }

    function updateDetail() {
      var node = nodeById[selected];
      if (!node) return;
      detailEl.innerHTML =
        '<h4>' + T.escapeHtml(node.label) + ' · ' + T.escapeHtml(node.sub) + '</h4>' +
        '<p>' + T.escapeHtml(node.desc) + '</p>' +
        '<div class="formula">' + T.escapeHtml(node.formula) + '</div>';
    }

    function updateReadout() {
      var targets = musicTargets(state.intensity);
      var fc = 20000 * Math.pow(0.03, state.deafness);
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">reverbDry</span><span class="v">' + T.fmt(1 - 0.9 * state.interior, 2) + '</span></span>' +
        '<span class="kv"><span class="k">reverbInterior</span><span class="v">' + T.fmt(state.interior, 2) + '</span></span>' +
        '<span class="kv"><span class="k">lowpass</span><span class="v">' + Math.round(fc) + ' Hz</span></span>' +
        '<span class="kv"><span class="k">volume</span><span class="v">' + T.fmt(state.volume, 2) + '</span></span>' +
        '<span class="kv"><span class="k">drone</span><span class="v">' + T.fmt(targets[0], 2) + '</span></span>' +
        '<span class="kv"><span class="k">ost</span><span class="v">' + T.fmt(targets[1], 2) + '</span></span>' +
        '<span class="kv"><span class="k">perc</span><span class="v">' + T.fmt(targets[2], 2) + '</span></span>' +
        '<span class="kv"><span class="k">brass</span><span class="v">' + T.fmt(targets[3], 2) + '</span></span>' +
        '<span class="kv"><span class="k">motif</span><span class="v">' + T.fmt(targets[4], 2) + '</span></span>';
    }

    var view = T.canvas2d(canvas, function (ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);
      var scale = Math.min(w / LW, h / LH);
      var tx = (w - LW * scale) / 2;
      var ty = (h - LH * scale) / 2;
      lastScale = scale;
      lastTx = tx;
      lastTy = ty;
      ctx.save();
      ctx.translate(tx, ty);
      ctx.scale(scale, scale);

      // edges
      for (var e = 0; e < EDGES.length; e++) {
        var a = nodeById[EDGES[e][0]];
        var b = nodeById[EDGES[e][1]];
        if (!a || !b) continue;
        var ax = a.x + a.w / 2;
        var ay = a.y + a.h / 2;
        var bx = b.x + b.w / 2;
        var by = b.y + b.h / 2;
        var isReverb = EDGES[e][0].indexOf('reverb') >= 0 || EDGES[e][1].indexOf('reverb') >= 0 ||
          EDGES[e][0] === 'convolverOutdoor' || EDGES[e][0] === 'convolverShed' ||
          EDGES[e][1] === 'convolverShed';
        ctx.strokeStyle = isReverb ? 'rgba(124,92,255,0.45)' : 'rgba(76,201,240,0.35)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        if (EDGES[e][2]) {
          ctx.fillStyle = '#ffb703';
          ctx.font = '9px ui-monospace, Menlo, monospace';
          ctx.fillText(EDGES[e][2], (ax + bx) / 2 + 3, (ay + by) / 2 - 3);
        }
      }

      // nodes
      for (var i = 0; i < NODES.length; i++) {
        var n = NODES[i];
        var sel = n.id === selected;
        ctx.save();
        if (sel) {
          ctx.shadowColor = 'rgba(76,201,240,0.8)';
          ctx.shadowBlur = 12;
        }
        T.roundRect(ctx, n.x, n.y, n.w, n.h, 6);
        ctx.fillStyle = sel ? 'rgba(76,201,240,0.22)' : 'rgba(19,32,60,0.92)';
        ctx.fill();
        ctx.strokeStyle = sel ? '#4cc9f0' : '#2a3f6b';
        ctx.lineWidth = sel ? 1.8 : 1;
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = sel ? '#eaf7ff' : '#dbe8ff';
        ctx.font = 'bold 9px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(n.label, n.x + n.w / 2, n.y + 14);
        ctx.fillStyle = '#93a4c3';
        ctx.font = '7.5px ui-monospace, Menlo, monospace';
        ctx.fillText(n.sub, n.x + n.w / 2, n.y + 25);
        ctx.textAlign = 'start';
      }
      ctx.restore();
    }, { animate: false });

    function onClick(e) {
      var rect = canvas.getBoundingClientRect();
      var x = e.clientX - rect.left;
      var y = e.clientY - rect.top;
      var lx = (x - lastTx) / lastScale;
      var ly = (y - lastTy) / lastScale;
      for (var i = 0; i < NODES.length; i++) {
        var n = NODES[i];
        if (lx >= n.x && lx <= n.x + n.w && ly >= n.y && ly <= n.y + n.h) {
          selected = n.id;
          updateDetail();
          view.redraw();
          return;
        }
      }
    }
    canvas.addEventListener('click', onClick);
    T.onCleanup(root, function () { canvas.removeEventListener('click', onClick); });

    T.controls(controlsEl, [
      {
        type: 'slider', name: 'interior', label: '室内程度 interior', min: 0, max: 1, step: 0.01, value: 0,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.interior = v; updateReadout(); view.redraw(); },
      },
      {
        type: 'slider', name: 'deafness', label: '耳鸣 deafness', min: 0, max: 1, step: 0.01, value: 0,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.deafness = v; updateReadout(); view.redraw(); },
      },
      {
        type: 'slider', name: 'volume', label: '音量 volume', min: 0, max: 1, step: 0.01, value: 0.9,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.volume = v; updateReadout(); view.redraw(); },
      },
      {
        type: 'slider', name: 'intensity', label: '战斗强度 intensity', min: 0, max: 1, step: 0.01, value: 0.5,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.intensity = v; updateReadout(); view.redraw(); },
      },
    ]);
    updateDetail();
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 4 — atlas flipbook animation
  // ---------------------------------------------------------------------------

  function initAtlasDemo(root) {
    var canvas = root.querySelector('#ch23-atlas-canvas');
    var controlsEl = root.querySelector('#ch23-atlas-controls');
    var readoutEl = root.querySelector('#ch23-atlas-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var FRAMES = ['glow', 'spark', 'muzzle A', 'muzzle B', 'ring', 'fire', 'dot', 'cone'];
    var COLS = 4;
    var ROWS = 2;
    var state = { fps: 12, life: 1.2, mode: 'loop', uv: true, additive: false };
    var t = 0;
    var readoutTimer = 0;

    function frameAt(time) {
      var raw = Math.floor(time * state.fps);
      if (state.mode === 'once') return Math.min(FRAMES.length - 1, raw);
      if (state.mode === 'pingpong') {
        var period = FRAMES.length * 2 - 2;
        var m = raw % period;
        return m < FRAMES.length ? m : period - m;
      }
      return raw % FRAMES.length;
    }

    function drawFrame(ctx, f, cx, cy, size, alpha) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.globalAlpha = alpha;
      var r = size * 0.5;
      if (f === 0) {
        var g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        g.addColorStop(0, 'rgba(255,255,255,0.95)');
        g.addColorStop(0.35, 'rgba(76,201,240,0.75)');
        g.addColorStop(1, 'rgba(76,201,240,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
      } else if (f === 1) {
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = Math.max(1, size * 0.06);
        for (var i = 0; i < 8; i++) {
          var a = (i / 8) * TAU;
          var len = i % 2 ? r * 0.55 : r;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * r * 0.12, Math.sin(a) * r * 0.12);
          ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
          ctx.stroke();
        }
      } else if (f === 2 || f === 3) {
        ctx.rotate(f === 3 ? Math.PI / 4 : 0);
        ctx.fillStyle = f === 2 ? 'rgba(255,183,3,0.9)' : 'rgba(255,120,60,0.9)';
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.55, r * 0.7);
        ctx.lineTo(0, r * 0.35);
        ctx.lineTo(-r * 0.55, r * 0.7);
        ctx.closePath(); ctx.fill();
      } else if (f === 4) {
        ctx.strokeStyle = 'rgba(76,201,240,0.9)';
        ctx.lineWidth = Math.max(1.5, size * 0.09);
        ctx.beginPath(); ctx.arc(0, 0, r * 0.78, 0, TAU); ctx.stroke();
      } else if (f === 5) {
        var g2 = ctx.createRadialGradient(0, r * 0.2, 0, 0, 0, r);
        g2.addColorStop(0, 'rgba(255,240,180,0.95)');
        g2.addColorStop(0.45, 'rgba(255,140,40,0.8)');
        g2.addColorStop(1, 'rgba(180,40,20,0)');
        ctx.fillStyle = g2;
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.quadraticCurveTo(r * 0.9, r * 0.1, r * 0.45, r * 0.8);
        ctx.quadraticCurveTo(0, r * 0.45, -r * 0.45, r * 0.8);
        ctx.quadraticCurveTo(-r * 0.9, r * 0.1, 0, -r);
        ctx.fill();
      } else if (f === 6) {
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.beginPath(); ctx.arc(0, 0, r * 0.28, 0, TAU); ctx.fill();
      } else {
        ctx.fillStyle = 'rgba(124,92,255,0.85)';
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.7, r * 0.75);
        ctx.lineTo(-r * 0.7, r * 0.75);
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    function updateReadout(f, age) {
      var col = f % COLS;
      var row = Math.floor(f / COLS);
      var u0 = col / COLS, v0 = row / ROWS;
      var u1 = (col + 1) / COLS, v1 = (row + 1) / ROWS;
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">帧号 f</span><span class="v good">' + f + ' · ' + FRAMES[f] + '</span></span>' +
        '<span class="kv"><span class="k">col / row</span><span class="v">' + col + ' / ' + row + '</span></span>' +
        '<span class="kv"><span class="k">UV 子矩形</span><span class="v">[' + T.fmt(u0, 2) + ',' + T.fmt(v0, 2) + ']–[' + T.fmt(u1, 2) + ',' + T.fmt(v1, 2) + ']</span></span>' +
        '<span class="kv"><span class="k">年龄 t</span><span class="v">' + T.fmt(age, 2) + ' s</span></span>' +
        '<span class="kv"><span class="k">帧率</span><span class="v">' + state.fps + ' fps</span></span>' +
        '<span class="kv"><span class="k">混合</span><span class="v">' + (state.additive ? 'additive' : 'alpha') + '</span></span>';
    }

    T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      t += dt;
      var age = state.mode === 'once' ? Math.min(t, state.life) : t % state.life;
      var f = frameAt(age);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var pad = 12;
      var atlasSize = Math.min(w * 0.46, h - 34);
      var cell = atlasSize / COLS;
      var ax = pad;
      var ay = 26;
      ctx.fillStyle = '#93a4c3';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillText('4×2 图集（帧号 → 子矩形）', ax, 16);

      for (var i = 0; i < FRAMES.length; i++) {
        var col = i % COLS;
        var row = Math.floor(i / COLS);
        var x = ax + col * cell;
        var y = ay + row * cell;
        ctx.fillStyle = i === f ? 'rgba(76,201,240,0.16)' : 'rgba(19,32,60,0.75)';
        ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
        ctx.strokeStyle = i === f ? '#4cc9f0' : '#2a3f6b';
        ctx.lineWidth = i === f ? 2 : 1;
        ctx.strokeRect(x + 1, y + 1, cell - 2, cell - 2);
        drawFrame(ctx, i, x + cell / 2, y + cell / 2, cell * 0.62, i === f ? 1 : 0.55);
        ctx.fillStyle = i === f ? '#eaf7ff' : '#6b7c9c';
        ctx.font = '9px ui-monospace, Menlo, monospace';
        ctx.fillText(String(i), x + 5, y + 12);
      }

      if (state.uv) {
        var ux = ax + (f % COLS) * cell;
        var uy = ay + Math.floor(f / COLS) * cell;
        ctx.strokeStyle = '#ffb703';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(ux + 3, uy + 3, cell - 6, cell - 6);
        ctx.setLineDash([]);
      }

      var px = ax + atlasSize + Math.max(24, (w - ax - atlasSize) * 0.5);
      var py = h * 0.5;
      var psize = Math.min(w * 0.28, h * 0.55);
      ctx.fillStyle = '#93a4c3';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillText('粒子播放翻页动画', ax + atlasSize + 12, 16);

      var lifeT = age / state.life;
      var alpha = lifeT < 0.1 ? lifeT / 0.1 : (lifeT > 0.75 ? 1 - (lifeT - 0.75) / 0.25 : 1);
      if (state.additive) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        drawFrame(ctx, f, px, py, psize, alpha);
        drawFrame(ctx, f, px, py, psize * 0.7, alpha * 0.6);
        ctx.restore();
      } else {
        drawFrame(ctx, f, px, py, psize, alpha);
      }
      ctx.strokeStyle = 'rgba(76,201,240,0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(px - psize / 2, py - psize / 2, psize, psize);
      ctx.fillStyle = '#eaf7ff';
      ctx.font = 'bold 12px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('f = ' + f + '  (' + FRAMES[f] + ')', px, py + psize / 2 + 18);
      ctx.textAlign = 'start';

      readoutTimer += dt;
      if (readoutTimer > 0.1) {
        readoutTimer = 0;
        updateReadout(f, age);
      }
    }, { animate: true });

    T.controls(controlsEl, [
      {
        type: 'slider', name: 'fps', label: '翻页帧率', min: 1, max: 30, step: 1, value: 12,
        format: function (v) { return v + ' fps'; },
        onInput: function (v) { state.fps = v; },
      },
      {
        type: 'slider', name: 'life', label: '粒子寿命', min: 0.3, max: 3, step: 0.05, value: 1.2,
        format: function (v) { return T.fmt(v, 2) + ' s'; },
        onInput: function (v) { state.life = v; },
      },
      {
        type: 'select', name: 'mode', label: '播放方式', value: 'loop',
        options: [
          { value: 'loop', label: '循环 loop' },
          { value: 'once', label: '播完停在最后一帧' },
          { value: 'pingpong', label: '往返 ping-pong' },
        ],
        onInput: function (v) { state.mode = v; t = 0; },
      },
      {
        type: 'toggle', name: 'uv', label: '显示 UV 子矩形', value: true,
        onInput: function (v) { state.uv = v; },
      },
      {
        type: 'toggle', name: 'additive', label: '加性混合 additive', value: false,
        onInput: function (v) { state.additive = v; },
      },
      { type: 'button', name: 'restart', label: '重新播放', onClick: function () { t = 0; } },
    ]);
    updateReadout(0, 0);
  }

  // ---------------------------------------------------------------------------
  // Demo 5 — voice pool and priority preemption
  // ---------------------------------------------------------------------------

  function initVoiceDemo(root) {
    var canvas = root.querySelector('#ch23-voice-canvas');
    var controlsEl = root.querySelector('#ch23-voice-controls');
    var readoutEl = root.querySelector('#ch23-voice-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var POOL = 8;
    var DEFS = {
      rifle: { label: 'rifle_shot', max: 5, pri: 9, life: 0.45, color: '#4cc9f0' },
      explosion: { label: 'explosion', max: 2, pri: 8, life: 0.95, color: '#ffb703' },
      enemy: { label: 'enemy_fire', max: 3, pri: 5, life: 0.6, color: '#7c5cff' },
      step: { label: 'footstep', max: 4, pri: 2, life: 0.3, color: '#3ddc97' },
    };
    var pool = [];
    var now = 0;
    var acc = 0;
    var pending = 0;
    var state = { sound: 'rifle', rate: 6, auto: true };
    var stats = { spawned: 0, preempted: 0, dropped: 0, reused: 0 };
    var lastDecision = '—';
    var flash = new Float32Array(POOL);
    var readoutTimer = 0;

    function reset() {
      pool = [];
      for (var i = 0; i < POOL; i++) pool.push({ name: '', pri: 0, start: -1, end: -1, def: null });
      now = 0; acc = 0; pending = 0;
      stats = { spawned: 0, preempted: 0, dropped: 0, reused: 0 };
      lastDecision = '—';
      flash.fill(0);
    }
    reset();

    function selectVoice(name, def) {
      var free = null;
      var sameCount = 0;
      var oldestSame = null;
      var lowest = null;
      for (var i = 0; i < pool.length; i++) {
        var v = pool[i];
        if (v.end <= now) {
          if (!free) free = v;
          continue;
        }
        if (v.name === name) {
          sameCount++;
          if (!oldestSame || v.start < oldestSame.start) oldestSame = v;
        }
        if (!lowest || v.pri < lowest.pri || (v.pri === lowest.pri && v.start < lowest.start)) lowest = v;
      }
      if (sameCount >= def.max) return { voice: oldestSame, reason: '同名上限 → 抢占最旧' };
      if (free) return { voice: free, reason: '空闲声部' };
      if (lowest && lowest.pri <= def.pri) return { voice: lowest, reason: '池满 → 抢占低优先级' };
      return { voice: null, reason: '池满且优先级不够 → 丢弃' };
    }

    function spawn(name) {
      var def = DEFS[name];
      var res = selectVoice(name, def);
      if (!res.voice) {
        stats.dropped++;
        lastDecision = def.label + '：' + res.reason;
        return;
      }
      var v = res.voice;
      var wasLive = v.end > now;
      if (wasLive) stats.preempted++;
      else if (v.start >= 0) stats.reused++;
      v.name = name;
      v.pri = def.pri;
      v.start = now;
      v.end = now + def.life;
      v.def = def;
      stats.spawned++;
      var idx = pool.indexOf(v);
      if (idx >= 0) flash[idx] = 1;
      lastDecision = def.label + '：' + res.reason;
    }

    function updateReadout() {
      var active = 0;
      for (var i = 0; i < pool.length; i++) if (pool[i].end > now) active++;
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">活跃声部</span><span class="v good">' + active + ' / ' + POOL + '</span></span>' +
        '<span class="kv"><span class="k">已发射</span><span class="v">' + stats.spawned + '</span></span>' +
        '<span class="kv"><span class="k">抢占</span><span class="v ' + (stats.preempted ? 'warn' : '') + '">' + stats.preempted + '</span></span>' +
        '<span class="kv"><span class="k">丢弃</span><span class="v ' + (stats.dropped ? 'bad' : '') + '">' + stats.dropped + '</span></span>' +
        '<span class="kv"><span class="k">复用</span><span class="v">' + stats.reused + '</span></span>' +
        '<span class="kv"><span class="k">最近决策</span><span class="v">' + T.escapeHtml(lastDecision) + '</span></span>';
    }

    T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      now += dt;
      if (state.auto) {
        acc += state.rate * dt;
        while (acc >= 1) { acc -= 1; spawn(state.sound); }
      }
      while (pending > 0) { pending--; spawn(state.sound); }
      for (var i = 0; i < POOL; i++) if (flash[i] > 0) flash[i] = Math.max(0, flash[i] - dt * 3);

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var pad = 12;
      var rowH = Math.min(34, (h - 44) / POOL);
      var barX = pad + 96;
      var barW = Math.max(40, w - barX - pad - 54);
      ctx.fillStyle = '#93a4c3';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillText('声部池（' + POOL + ' 槽位）· 条长 = 剩余时间', pad, 16);

      for (var s = 0; s < POOL; s++) {
        var v = pool[s];
        var y = 26 + s * rowH;
        var live = v.end > now;
        ctx.fillStyle = live ? 'rgba(19,32,60,0.9)' : 'rgba(10,16,32,0.6)';
        ctx.fillRect(pad, y, w - pad * 2, rowH - 4);
        ctx.strokeStyle = flash[s] > 0 ? 'rgba(255,183,3,' + flash[s] + ')' : '#2a3f6b';
        ctx.lineWidth = flash[s] > 0 ? 1.5 : 1;
        ctx.strokeRect(pad + 0.5, y + 0.5, w - pad * 2 - 1, rowH - 5);
        ctx.fillStyle = '#6b7c9c';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.fillText('#' + s, pad + 6, y + rowH / 2 + 2);
        if (live && v.def) {
          var remain = Math.max(0, v.end - now);
          var frac = remain / v.def.life;
          ctx.fillStyle = v.def.color;
          ctx.globalAlpha = 0.75;
          ctx.fillRect(barX, y + 5, barW * frac, rowH - 14);
          ctx.globalAlpha = 1;
          ctx.fillStyle = '#eaf7ff';
          ctx.fillText(v.def.label, barX + 6, y + rowH / 2 + 2);
          ctx.fillStyle = '#93a4c3';
          ctx.fillText('pri ' + v.pri, barX + barW + 8, y + rowH / 2 + 2);
        } else {
          ctx.fillStyle = '#3a4a68';
          ctx.fillText('free', barX + 6, y + rowH / 2 + 2);
        }
      }

      ctx.fillStyle = '#93a4c3';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText('最近：' + lastDecision, pad, h - 8);

      readoutTimer += dt;
      if (readoutTimer > 0.1) {
        readoutTimer = 0;
        updateReadout();
      }
    }, { animate: true });

    T.controls(controlsEl, [
      {
        type: 'select', name: 'sound', label: '发射的声音', value: 'rifle',
        options: [
          { value: 'rifle', label: 'rifle_shot（max 5 · pri 9）' },
          { value: 'explosion', label: 'explosion（max 2 · pri 8）' },
          { value: 'enemy', label: 'enemy_fire（max 3 · pri 5）' },
          { value: 'step', label: 'footstep（max 4 · pri 2）' },
        ],
        onInput: function (v) { state.sound = v; },
      },
      {
        type: 'slider', name: 'rate', label: '自动发射速率', min: 0, max: 20, step: 1, value: 6,
        format: function (v) { return v + ' /s'; },
        onInput: function (v) { state.rate = v; },
      },
      {
        type: 'toggle', name: 'auto', label: '自动发射', value: true,
        onInput: function (v) { state.auto = v; },
      },
      { type: 'button', name: 'one', label: '发射一次', onClick: function () { pending += 1; } },
      { type: 'button', name: 'burst', label: '爆发 ×8', onClick: function () { pending += 8; } },
      { type: 'button', name: 'reset', label: '重置', onClick: function () { reset(); } },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 6 — music layer crossfade
  // ---------------------------------------------------------------------------

  function initMusicDemo(root) {
    var canvas = root.querySelector('#ch23-music-canvas');
    var controlsEl = root.querySelector('#ch23-music-controls');
    var readoutEl = root.querySelector('#ch23-music-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var LAYERS = [
      { key: 'drone', label: 'drone', color: '#4cc9f0', freq: 55 },
      { key: 'ost', label: 'ostinato', color: '#7c5cff', freq: 110 },
      { key: 'perc', label: 'percussion', color: '#ffb703', freq: 220 },
      { key: 'brass', label: 'brass', color: '#f472b6', freq: 330 },
      { key: 'motif', label: 'motif', color: '#3ddc97', freq: 440 },
    ];
    var state = { intensity: 0.5, rate: 3, gameState: 'playing', auto: false };
    var gains = [0, 0, 0, 0, 0];
    var targets = [0, 0, 0, 0, 0];
    var sweepDir = 1;
    var readoutTimer = 0;

    function smoothstep(e0, e1, x) {
      var t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
      return t * t * (3 - 2 * t);
    }

    function musicTargets(intensity) {
      if (state.gameState === 'title') return [0.85, 0, 0, 0, 0.9];
      if (state.gameState === 'intro') return [0.8, 0, 0, 0, 0.6];
      if (state.gameState === 'dead') return [0.75, 0, 0, 0, 0];
      if (state.gameState === 'complete') return [0.6, 0, 0, 0, 0.7];
      return [
        0.6 + 0.3 * intensity,
        smoothstep(0.05, 0.5, intensity) * 0.85,
        smoothstep(0.4, 0.8, intensity) * 0.95,
        smoothstep(0.62, 1, intensity) * 0.8,
        0,
      ];
    }

    function updateReadout() {
      var html = '<span class="kv"><span class="k">状态</span><span class="v">' + state.gameState + '</span></span>' +
        '<span class="kv"><span class="k">intensity</span><span class="v">' + T.fmt(state.intensity, 2) + '</span></span>';
      for (var i = 0; i < LAYERS.length; i++) {
        html += '<span class="kv"><span class="k">' + LAYERS[i].label + '</span><span class="v">' +
          T.fmt(gains[i], 2) + ' → ' + T.fmt(targets[i], 2) + '</span></span>';
      }
      readoutEl.innerHTML = html;
    }

    T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      if (state.auto) {
        state.intensity += sweepDir * dt * 0.35;
        if (state.intensity >= 1) { state.intensity = 1; sweepDir = -1; }
        if (state.intensity <= 0) { state.intensity = 0; sweepDir = 1; }
      }
      targets = musicTargets(state.intensity);
      var k = 1 - Math.exp(-state.rate * dt);
      for (var i = 0; i < LAYERS.length; i++) gains[i] += (targets[i] - gains[i]) * k;

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var pad = 12;
      var top = 26;
      var barH = Math.min(30, (h * 0.58 - top) / LAYERS.length);
      var labelW = 78;
      var barW = Math.max(40, w - pad * 2 - labelW - 46);
      ctx.fillStyle = '#93a4c3';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillText('5 个音乐层：实心 = 当前增益，虚线 = 目标增益', pad, 16);

      for (var l = 0; l < LAYERS.length; l++) {
        var y = top + l * barH;
        var layer = LAYERS[l];
        ctx.fillStyle = '#c3d0e6';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.fillText(layer.label, pad, y + barH * 0.62);
        ctx.fillStyle = 'rgba(30,47,82,0.7)';
        ctx.fillRect(pad + labelW, y + 4, barW, barH - 10);
        ctx.fillStyle = layer.color;
        ctx.globalAlpha = 0.8;
        ctx.fillRect(pad + labelW, y + 4, barW * Math.max(0, Math.min(1, gains[l])), barH - 10);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#eaf7ff';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        var tx = pad + labelW + barW * Math.max(0, Math.min(1, targets[l]));
        ctx.beginPath();
        ctx.moveTo(tx, y + 2);
        ctx.lineTo(tx, y + barH - 4);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#93a4c3';
        ctx.fillText(T.fmt(gains[l], 2), pad + labelW + barW + 6, y + barH * 0.62);
      }

      var waveTop = h * 0.64;
      var waveH = h - waveTop - 18;
      ctx.fillStyle = 'rgba(124,92,255,0.08)';
      ctx.fillRect(pad, waveTop, w - pad * 2, waveH);
      ctx.strokeStyle = '#4cc9f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      var mid = waveTop + waveH / 2;
      for (var x = 0; x < w - pad * 2; x++) {
        var tt = time + x * 0.01;
        var s = 0;
        for (var j = 0; j < LAYERS.length; j++) {
          s += Math.sin(tt * LAYERS[j].freq * 0.12) * gains[j];
        }
        var yy = mid - (s / 2.5) * (waveH * 0.42);
        if (x === 0) ctx.moveTo(pad + x, yy);
        else ctx.lineTo(pad + x, yy);
      }
      ctx.stroke();
      ctx.fillStyle = '#93a4c3';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText('混合波形（各层增益加权）', pad, waveTop - 4);

      readoutTimer += dt;
      if (readoutTimer > 0.1) {
        readoutTimer = 0;
        updateReadout();
      }
    }, { animate: true });

    T.controls(controlsEl, [
      {
        type: 'slider', name: 'intensity', label: '战斗强度 intensity', min: 0, max: 1, step: 0.01, value: 0.5,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.intensity = v; },
      },
      {
        type: 'slider', name: 'rate', label: '平滑速率', min: 0.5, max: 10, step: 0.1, value: 3,
        format: function (v) { return T.fmt(v, 1) + ' /s'; },
        onInput: function (v) { state.rate = v; },
      },
      {
        type: 'select', name: 'gameState', label: '游戏状态', value: 'playing',
        options: [
          { value: 'playing', label: 'playing（按强度混合）' },
          { value: 'title', label: 'title' },
          { value: 'intro', label: 'intro' },
          { value: 'dead', label: 'dead' },
          { value: 'complete', label: 'complete' },
        ],
        onInput: function (v) { state.gameState = v; },
      },
      {
        type: 'toggle', name: 'auto', label: '自动扫强度', value: false,
        onInput: function (v) { state.auto = v; },
      },
      { type: 'button', name: 'reset', label: '重置增益', onClick: function () { gains = [0, 0, 0, 0, 0]; } },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 7 — reverb impulse response convolution
  // ---------------------------------------------------------------------------

  function initReverbDemo(root) {
    var canvas = root.querySelector('#ch23-reverb-canvas');
    var controlsEl = root.querySelector('#ch23-reverb-controls');
    var readoutEl = root.querySelector('#ch23-reverb-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var SR = 3000;
    var state = { ir: 'outdoor', wet: 0.45, decay: 1, playhead: true };
    var ir = null;
    var input = null;
    var output = null;
    var info = { seconds: 0, samples: 0, taps: 0, peak: 0 };
    var playT = 0;
    var readoutTimer = 0;

    function buildIR(kind, decay) {
      var rng = createRng(kind === 'outdoor' ? 4242 : 7777);
      var seconds = kind === 'outdoor' ? 1.4 : 2.2;
      var out = alloc(SR, seconds);
      var taps;
      if (kind === 'outdoor') {
        taps = [[0.062, 0.55], [0.089, 0.42], [0.118, 0.36], [0.151, 0.26], [0.178, 0.2], [0.243, 0.1]];
        for (var i = 0; i < taps.length; i++) {
          mixAt(out, filteredNoise(SR, rng, 0.01, 0.0018 * decay, { hp: 700, lp: 5500 }), taps[i][0], taps[i][1], SR);
        }
        var tail = noise(SR, 1.3, rng);
        biquadInPlace(tail, 'hp', 300, 0.7, SR);
        filterSweep(tail, 'lp', function (t) { return 6000 * Math.pow(900 / 6000, t); }, 0.7, SR);
        mixAt(out, applyEnvelope(tail, SR, decayEnv(0.27 * decay, 0.04)), 0.04, 0.045, SR);
      } else {
        taps = [[0.018, 0.7], [0.031, 0.55], [0.047, 0.45], [0.093, 0.3], [0.139, 0.2]];
        var early = noise(SR, 2.18, rng);
        filterSweep(early, 'lp', function (t) { return 5200 * Math.pow(650 / 5200, t); }, 0.7, SR);
        mixAt(out, applyEnvelope(early, SR, decayEnv(0.33 * decay, 0.006)), 0.012, 0.3, SR);
        var low = noise(SR, 2.1, rng);
        biquadInPlace(low, 'lp', 260, 0.7, SR);
        mixAt(out, applyEnvelope(low, SR, decayEnv(0.4 * decay, 0.01)), 0.012, 0.5, SR);
        for (var j = 0; j < taps.length; j++) {
          mixAt(out, filteredNoise(SR, rng, 0.008, 0.0015, { lp: 4500 }), taps[j][0], taps[j][1], SR);
        }
      }
      var p = peak(out);
      if (p > 0) scale(out, 1 / p);
      return { data: out, taps: taps, seconds: seconds };
    }

    function buildInput() {
      var rng = createRng(99);
      var buf = alloc(SR, 0.06);
      for (var i = 0; i < buf.length; i++) {
        var t = i / SR;
        buf[i] = (rng() * 2 - 1) * Math.exp(-t / 0.008) * (1 - Math.exp(-t / 0.0005));
      }
      var p = peak(buf);
      if (p > 0) scale(buf, 1 / p);
      return buf;
    }

    function convolve(x, h) {
      var out = new Float32Array(x.length + h.length - 1);
      for (var i = 0; i < x.length; i++) {
        var xi = x[i];
        if (xi === 0) continue;
        for (var k = 0; k < h.length; k++) out[i + k] += xi * h[k];
      }
      return out;
    }

    function rebuild() {
      var built = buildIR(state.ir, state.decay);
      ir = built.data;
      input = buildInput();
      var wet = convolve(input, ir);
      var len = Math.max(input.length, wet.length);
      output = new Float32Array(len);
      var dry = 1 - state.wet * 0.6;
      for (var i = 0; i < len; i++) {
        var d = i < input.length ? input[i] * dry : 0;
        var w = i < wet.length ? wet[i] * state.wet : 0;
        output[i] = d + w;
      }
      var p = peak(output);
      info = { seconds: built.seconds, samples: ir.length, taps: built.taps.length, peak: p };
      playT = 0;
    }

    function updateReadout() {
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">IR</span><span class="v">' + state.ir + ' · ' + T.fmt(info.seconds, 1) + ' s</span></span>' +
        '<span class="kv"><span class="k">IR 样本</span><span class="v">' + info.samples + '</span></span>' +
        '<span class="kv"><span class="k">早期抽头</span><span class="v">' + info.taps + '</span></span>' +
        '<span class="kv"><span class="k">wet</span><span class="v">' + T.fmt(state.wet, 2) + '</span></span>' +
        '<span class="kv"><span class="k">输出峰值</span><span class="v">' + T.fmt(info.peak, 2) + '</span></span>' +
        '<span class="kv"><span class="k">播放头</span><span class="v">' + T.fmt(playT, 2) + ' s</span></span>';
    }

    function drawWave(ctx, data, x, y, w, h, color, fill) {
      ctx.fillStyle = fill || 'rgba(19,32,60,0.55)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(76,201,240,0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y + h / 2);
      ctx.lineTo(x + w, y + h / 2);
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      var n = data.length;
      var step = Math.max(1, Math.floor(n / Math.max(1, w)));
      for (var px = 0; px < w; px++) {
        var i0 = Math.floor((px / w) * n);
        var i1 = Math.min(n, i0 + step);
        var mn = 1, mx = -1;
        for (var i = i0; i < i1; i++) {
          var v = data[i];
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
        if (mn > mx) { mn = 0; mx = 0; }
        var y0 = y + h / 2 - mx * (h * 0.45);
        var y1 = y + h / 2 - mn * (h * 0.45);
        ctx.moveTo(x + px + 0.5, y0);
        ctx.lineTo(x + px + 0.5, y1);
      }
      ctx.stroke();
    }

    rebuild();

    T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      if (state.playhead) {
        playT += dt;
        var dur = output.length / SR;
        if (playT > dur) playT = 0;
      }
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var pad = 12;
      var innerW = w - pad * 2;
      var irH = Math.max(40, h * 0.26);
      var inH = Math.max(28, h * 0.14);
      var outH = Math.max(50, h - irH - inH - 74);
      var y = 22;

      ctx.fillStyle = '#93a4c3';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillText('脉冲响应 IR（' + state.ir + ' · ' + T.fmt(info.seconds, 1) + ' s）', pad, y - 6);
      drawWave(ctx, ir, pad, y, innerW, irH, '#7c5cff', 'rgba(124,92,255,0.08)');
      var taps = state.ir === 'outdoor'
        ? [0.062, 0.089, 0.118, 0.151, 0.178, 0.243]
        : [0.018, 0.031, 0.047, 0.093, 0.139];
      ctx.strokeStyle = 'rgba(255,183,3,0.55)';
      ctx.lineWidth = 1;
      for (var t = 0; t < taps.length; t++) {
        var tx = pad + (taps[t] / info.seconds) * innerW;
        ctx.beginPath();
        ctx.moveTo(tx, y);
        ctx.lineTo(tx, y + irH);
        ctx.stroke();
      }
      y += irH + 18;

      ctx.fillStyle = '#93a4c3';
      ctx.fillText('输入信号 x[n]（短促噪声脉冲）', pad, y - 6);
      drawWave(ctx, input, pad, y, innerW, inH, '#4cc9f0', 'rgba(76,201,240,0.08)');
      y += inH + 18;

      ctx.fillStyle = '#93a4c3';
      ctx.fillText('卷积输出 y[n] = Σ x[n−k]·h[k]（干声 + 混响）', pad, y - 6);
      drawWave(ctx, output, pad, y, innerW, outH, '#3ddc97', 'rgba(61,220,151,0.08)');
      if (state.playhead) {
        var px = pad + (playT / (output.length / SR)) * innerW;
        ctx.strokeStyle = '#ffb703';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(px, y);
        ctx.lineTo(px, y + outH);
        ctx.stroke();
      }

      readoutTimer += dt;
      if (readoutTimer > 0.1) {
        readoutTimer = 0;
        updateReadout();
      }
    }, { animate: true });

    T.controls(controlsEl, [
      {
        type: 'select', name: 'ir', label: '脉冲响应 IR', value: 'outdoor',
        options: [
          { value: 'outdoor', label: 'ir_outdoor（1.4 s · 6 抽头）' },
          { value: 'shed', label: 'ir_shed（2.2 s · 5 抽头）' },
        ],
        onInput: function (v) { state.ir = v; rebuild(); },
      },
      {
        type: 'slider', name: 'wet', label: '混响湿度 wet', min: 0, max: 1, step: 0.01, value: 0.45,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.wet = v; rebuild(); },
      },
      {
        type: 'slider', name: 'decay', label: '衰减倍率 decay', min: 0.5, max: 2, step: 0.05, value: 1,
        format: function (v) { return T.fmt(v, 2) + '×'; },
        onInput: function (v) { state.decay = v; rebuild(); },
      },
      {
        type: 'toggle', name: 'playhead', label: '显示播放头', value: true,
        onInput: function (v) { state.playhead = v; },
      },
      { type: 'button', name: 'trigger', label: '重新触发', onClick: function () { playT = 0; } },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 8 — ADSR envelope and biquad frequency response
  // ---------------------------------------------------------------------------

  function initFilterDemo(root) {
    var canvas = root.querySelector('#ch23-filter-canvas');
    var controlsEl = root.querySelector('#ch23-filter-controls');
    var readoutEl = root.querySelector('#ch23-filter-readout');
    if (!canvas || !controlsEl || !readoutEl) return;

    var state = { type: 'lp', cutoff: 1200, q: 1.2, attack: 0.08, decay: 0.25, sustain: 0.55, release: 0.4 };
    var envT = 0;
    var readoutTimer = 0;

    function envValue(t) {
      var a = state.attack, d = state.decay, s = state.sustain, r = state.release;
      if (t < a) return t / a;
      if (t < a + d) return 1 - (1 - s) * ((t - a) / d);
      if (t < a + d + 0.5) return s;
      var rt = t - (a + d + 0.5);
      if (rt < r) return s * (1 - rt / r);
      return 0;
    }

    function envDuration() {
      return state.attack + state.decay + 0.5 + state.release;
    }

    function magnitudeDb(type, freq, cutoff, q, sr) {
      var c = biquadCoeffs(type, cutoff, q, sr);
      var b0 = c[0], b1 = c[1], b2 = c[2], a1 = c[3], a2 = c[4];
      var w = (TAU * freq) / sr;
      var cw = Math.cos(w), sw = Math.sin(w);
      var c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
      var nr = b0 + b1 * cw + b2 * c2;
      var ni = -(b1 * sw + b2 * s2);
      var dr = 1 + a1 * cw + a2 * c2;
      var di = -(a1 * sw + a2 * s2);
      var mag = Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di + 1e-12));
      return 20 * Math.log10(mag + 1e-9);
    }

    function updateReadout() {
      var peakDb = -999;
      for (var i = 0; i < 120; i++) {
        var f = 20 * Math.pow(1000, i / 119);
        var db = magnitudeDb(state.type, f, state.cutoff, state.q, 44100);
        if (db > peakDb) peakDb = db;
      }
      var phase = envT < state.attack ? 'Attack' :
        envT < state.attack + state.decay ? 'Decay' :
        envT < state.attack + state.decay + 0.5 ? 'Sustain' :
        envT < envDuration() ? 'Release' : 'Idle';
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">滤波类型</span><span class="v">' + state.type + '</span></span>' +
        '<span class="kv"><span class="k">截止频率</span><span class="v">' + Math.round(state.cutoff) + ' Hz</span></span>' +
        '<span class="kv"><span class="k">Q</span><span class="v">' + T.fmt(state.q, 2) + '</span></span>' +
        '<span class="kv"><span class="k">峰值增益</span><span class="v">' + T.fmt(peakDb, 1) + ' dB</span></span>' +
        '<span class="kv"><span class="k">包络阶段</span><span class="v good">' + phase + '</span></span>' +
        '<span class="kv"><span class="k">当前幅度</span><span class="v">' + T.fmt(envValue(envT), 2) + '</span></span>';
    }

    T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      envT += dt;
      if (envT > envDuration() + 0.3) envT = 0;

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var pad = 12;
      var gap = 16;
      var panelW = (w - pad * 2 - gap) / 2;
      var top = 26;
      var panelH = h - top - 18;

      var lx = pad;
      ctx.fillStyle = '#93a4c3';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillText('ADSR 包络', lx, 16);
      ctx.fillStyle = 'rgba(19,32,60,0.55)';
      ctx.fillRect(lx, top, panelW, panelH);
      ctx.strokeStyle = '#2a3f6b';
      ctx.lineWidth = 1;
      ctx.strokeRect(lx + 0.5, top + 0.5, panelW - 1, panelH - 1);

      var dur = envDuration();
      var gx = lx + 8;
      var gy = top + 8;
      var gw = panelW - 16;
      var gh = panelH - 16;
      ctx.strokeStyle = '#4cc9f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (var i = 0; i <= 120; i++) {
        var tt = (i / 120) * dur;
        var v = envValue(tt);
        var x = gx + (tt / dur) * gw;
        var y = gy + gh - v * gh;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      var curV = envValue(envT);
      var cx = gx + (envT / dur) * gw;
      var cy = gy + gh - curV * gh;
      ctx.fillStyle = '#ffb703';
      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,183,3,0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, gy);
      ctx.lineTo(cx, gy + gh);
      ctx.stroke();

      var rx = pad + panelW + gap;
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('幅频响应（20 Hz–20 kHz）', rx, 16);
      ctx.fillStyle = 'rgba(19,32,60,0.55)';
      ctx.fillRect(rx, top, panelW, panelH);
      ctx.strokeStyle = '#2a3f6b';
      ctx.strokeRect(rx + 0.5, top + 0.5, panelW - 1, panelH - 1);

      var fx = rx + 8;
      var fy = top + 8;
      var fw = panelW - 16;
      var fh = panelH - 16;
      var dbMin = -48, dbMax = 24;
      ctx.strokeStyle = 'rgba(42,63,107,0.7)';
      ctx.lineWidth = 1;
      for (var d = -40; d <= 20; d += 20) {
        var yy = fy + fh - ((d - dbMin) / (dbMax - dbMin)) * fh;
        ctx.beginPath();
        ctx.moveTo(fx, yy);
        ctx.lineTo(fx + fw, yy);
        ctx.stroke();
      }
      ctx.strokeStyle = '#4cc9f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (var k = 0; k <= 160; k++) {
        var f = 20 * Math.pow(1000, k / 160);
        var db = magnitudeDb(state.type, f, state.cutoff, state.q, 44100);
        var px = fx + (k / 160) * fw;
        var py = fy + fh - ((Math.max(dbMin, Math.min(dbMax, db)) - dbMin) / (dbMax - dbMin)) * fh;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      var cutX = fx + (Math.log(state.cutoff / 20) / Math.log(1000)) * fw;
      ctx.strokeStyle = 'rgba(255,183,3,0.7)';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(cutX, fy);
      ctx.lineTo(cutX, fy + fh);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffb703';
      ctx.font = '9px ui-monospace, Menlo, monospace';
      ctx.fillText(Math.round(state.cutoff) + ' Hz', Math.min(cutX + 4, fx + fw - 46), fy + 12);

      readoutTimer += dt;
      if (readoutTimer > 0.1) {
        readoutTimer = 0;
        updateReadout();
      }
    }, { animate: true });

    T.controls(controlsEl, [
      {
        type: 'select', name: 'type', label: '滤波类型', value: 'lp',
        options: [
          { value: 'lp', label: '低通 lowpass' },
          { value: 'hp', label: '高通 highpass' },
          { value: 'bp', label: '带通 bandpass' },
        ],
        onInput: function (v) { state.type = v; },
      },
      {
        type: 'slider', name: 'cutoff', label: '截止频率', min: 50, max: 12000, step: 10, value: 1200,
        format: function (v) { return Math.round(v) + ' Hz'; },
        onInput: function (v) { state.cutoff = v; },
      },
      {
        type: 'slider', name: 'q', label: 'Q 值', min: 0.3, max: 8, step: 0.1, value: 1.2,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.q = v; },
      },
      {
        type: 'slider', name: 'attack', label: 'Attack', min: 0.01, max: 0.5, step: 0.01, value: 0.08,
        format: function (v) { return T.fmt(v, 2) + ' s'; },
        onInput: function (v) { state.attack = v; },
      },
      {
        type: 'slider', name: 'decay', label: 'Decay', min: 0.02, max: 0.8, step: 0.01, value: 0.25,
        format: function (v) { return T.fmt(v, 2) + ' s'; },
        onInput: function (v) { state.decay = v; },
      },
      {
        type: 'slider', name: 'sustain', label: 'Sustain', min: 0, max: 1, step: 0.01, value: 0.55,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.sustain = v; },
      },
      {
        type: 'slider', name: 'release', label: 'Release', min: 0.02, max: 1, step: 0.01, value: 0.4,
        format: function (v) { return T.fmt(v, 2) + ' s'; },
        onInput: function (v) { state.release = v; },
      },
      { type: 'button', name: 'trigger', label: '重新触发', onClick: function () { envT = 0; } },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Chapter registration
  // ---------------------------------------------------------------------------

  T.registerChapter({
    id: 'saltline-fx-audio',
    num: '23',
    group: 'Saltline 实战',
    title: '粒子、特效与音频合成',
    subtitle: 'Saltline 没有美术和音频资源：粒子、贴花、枪声、环境声、音乐和混响脉冲响应全部由代码生成。本章先讲通用原理和数学，再拆 Saltline 的实现。',

    render: function () {
      return (
        '<style>' +
        '#ch-saltline-fx-audio .diagram svg { width: 100%; height: auto; }' +
        '#ch-saltline-fx-audio .graph-detail { margin-top: 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 9px; background: rgba(10,16,32,0.6); font-size: 13px; color: #c3d0e6; }' +
        '#ch-saltline-fx-audio .graph-detail h4 { margin: 0 0 4px; color: var(--accent); font-size: 13.5px; }' +
        '#ch-saltline-fx-audio .graph-detail p { margin: 0; }' +
        '#ch-saltline-fx-audio .graph-detail .formula { margin: 8px 0 0; font-size: 11.5px; }' +
        '@media (max-width: 640px) {' +
        '  #ch-saltline-fx-audio .diagram svg { min-width: 0; }' +
        '  #ch-saltline-fx-audio .graph-detail { font-size: 12px; }' +
        '}' +
        '</style>' +

        '<div class="prose">' +
        '<p>Saltline 是一个用 Rasen（<code>gfx</code> + <code>reactive-signals</code> + <code>dom</code>）重写的程序化港口 FPS（First-Person Shooter，第一人称射击）。它几乎没有外部资源：粒子图集、贴花、枪声、环境声、音乐和混响脉冲响应都在启动时用代码生成。本章拆开两个最容易被忽略、却最影响手感的子系统：<strong>特效</strong>（粒子池、碎片/弹壳/贴花池、特效系统）和<strong>音频</strong>（程序化合成、WebAudio 节点图、声音库、音乐）。</p>' +
        '<p>阅读顺序和前面章节一致：<strong>先讲行业标准的概念和数学</strong>（粒子积分、池与环形缓冲、图集 UV、混合、ADSR、双二阶滤波、模态合成、卷积混响、WebAudio 节点图），<strong>再看 Saltline 的实现选择</strong>。Saltline 只是这些标准的一种实现，不是规则本身。</p>' +
        '<p>本章会出现不少缩写和术语，第一次出现时都会用括号展开并解释；文末还有一张<strong>术语速查表</strong>。遇到看不懂的名词可以先跳到那里。</p>' +
        '</div>' +

        '<div class="callout tip"><div class="callout-title">术语解释：先认识几个高频词</div>' +
        '<p><strong>SoA（Structure of Arrays，结构数组）</strong>：把每个字段单独存成一个数组（所有粒子的 x 放一起、y 放一起），而不是每个粒子一个对象。类比：把一叠表格按“列”拆开，批量读写更快。<br>' +
        '<strong>空闲栈（free list）</strong>：记录哪些槽位空着；要新粒子就从栈顶拿一个，粒子过期就还回去。类比：图书馆的还书车。<br>' +
        '<strong>环形缓冲（ring buffer）</strong>：固定大小的数组，写指针走到末尾就绕回开头，新数据覆盖最旧的数据。类比：循环使用的录音带。<br>' +
        '<strong>图集（atlas）</strong>：把很多张小图拼成一张大图，用帧号算出子矩形坐标（UV）来取图。类比：把贴纸印在同一张纸上。<br>' +
        '<strong>ADSR</strong>：Attack（起音）、Decay（衰减）、Sustain（保持）、Release（释放），描述一个声音从响起到消失的振幅形状。<br>' +
        '<strong>双二阶滤波（biquad）</strong>：只用两个“记忆单元”的二阶滤波器，能做出低通/高通/带通，计算很省。<br>' +
        '<strong>卷积混响（convolution reverb）</strong>：把声音和房间的“脉冲响应（IR，Impulse Response）”做卷积，模拟声音在房间里的反射。类比：把干声和房间的“回声指纹”逐点相乘再相加。<br>' +
        '<strong>WebAudio 节点图（node graph）</strong>：浏览器音频 API 把音源、增益、滤波、混响等做成节点，用连线组成一张图，声音沿连线流动。</p></div>' +

        '<div class="grid-3">' +
        '<div class="card"><div class="card-tag">effects/particles.ts</div><h4>粒子池与批次</h4><p>固定容量、SoA 类型化数组、空闲栈、每帧扁平三角形列表（6 顶点/粒子，stride 16）。</p><div class="src-ref">ParticlePool · ParticleBatch · TracerPool</div></div>' +
        '<div class="card"><div class="card-tag">effects/pools.ts</div><h4>碎片 / 弹壳 / 贴花</h4><p>环形缓冲池：碎片 256、弹壳 60、贴花 160；程序化 4×2 贴花图集（map + orm + nrm）。</p><div class="src-ref">DebrisPool · ShellPool · DecalPool</div></div>' +
        '<div class="card"><div class="card-tag">effects/system.ts</div><h4>特效系统</h4><p>6 个池 + 4 个批次 + 3 张图集；spawn API、24 个发射器槽位、5 次 draw call。</p><div class="src-ref">Effects · EffectsView · EffectsMaterial</div></div>' +
        '<div class="card"><div class="card-tag">audio/synthesis.ts</div><h4>程序化合成</h4><p>振荡器、噪声、包络、RBJ 双二阶滤波、模态合成、tanh 饱和、卷积混响 IR。</p><div class="src-ref">biquadCoeffs · modal · rifleShot</div></div>' +
        '<div class="card"><div class="card-tag">audio/audio.ts</div><h4>WebAudio 节点图</h4><p>5 条总线、2 条卷积混响路径、4 个声部池、压缩/限幅主链、HRTF 定位。</p><div class="src-ref">createAudio · createEngine · selectVoice · update</div></div>' +
        '<div class="card"><div class="card-tag">audio/music.ts</div><h4>音乐与 IR</h4><p>100 BPM、4 个和弦、5 个循环层；室外 1.4 s / 棚内 2.2 s 程序化脉冲响应。</p><div class="src-ref">musicDrone · musicOst · irOutdoor · irShed</div></div>' +
        '</div>' +

        // ---------------------------------------------------------------------
        // Section 1 — particle simulation
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>1. 粒子模拟：从状态到像素</h3>' +
        '<p><strong>通用做法：</strong>粒子系统（particle system）里每个粒子是一组状态：位置 <code>p</code>、速度 <code>v</code>、年龄 <code>age</code>、寿命 <code>life</code>、尺寸 <code>s</code>、颜色 <code>c</code>、透明度 <code>a</code>。每帧用数值积分推进状态，再按归一化年龄 <code>t = age / life</code> 计算尺寸、透明度和颜色，最后把每个粒子展开成一个面向相机的四边形（billboard，公告板）提交给 GPU。</p>' +
        '<p>最常用的是<strong>半隐式欧拉</strong>（semi-implicit Euler）：先用加速度更新速度，再用新速度更新位置。它比显式欧拉稳定，计算量又和显式欧拉一样。阻力用<strong>指数逼近</strong>而不是 <code>v *= 0.99</code>，这样结果与帧率无关：无论 <code>dt</code> 是 1/30 还是 1/144，粒子都会以相同的时间常数趋近风速。</p>' +
        '</div>' +
        '<div class="formula">' +
        '<span class="hl">半隐式欧拉</span>：<br>' +
        '&nbsp;&nbsp;v ← v + a · &Delta;t<br>' +
        '&nbsp;&nbsp;p ← p + v · &Delta;t<br><br>' +
        '<span class="hl">阻力 + 风</span>（指数逼近，帧率无关）：<br>' +
        '&nbsp;&nbsp;k = 1 &minus; e<sup>&minus;drag · &Delta;t</sup><br>' +
        '&nbsp;&nbsp;v ← v + (v<sub>wind</sub> · windK &minus; v) · k<br>' +
        '&nbsp;&nbsp;v<sub>y</sub> ← v<sub>y</sub> &minus; g · &Delta;t<br><br>' +
        '<span class="hl">湍流</span>（正弦扰动，seed 让每个粒子相位不同）：<br>' +
        '&nbsp;&nbsp;v<sub>x</sub> += sin(p<sub>y</sub> · 2.3 + seed + t · 1.7) · turb · &Delta;t<br>' +
        '&nbsp;&nbsp;v<sub>z</sub> += cos(p<sub>x</sub> · 1.9 + seed · 1.3 + t · 1.3) · turb · &Delta;t' +
        '</div>' +
        '<div class="prose">' +
        '<p>外观由归一化年龄 <code>t</code> 驱动。尺寸曲线用 <code>w = 1 &minus; (1 &minus; t)<sup>sizePower</sup></code> 在起始尺寸 <code>sizeStart</code> 和结束尺寸 <code>sizeEnd</code> 之间插值；<code>sizePower</code> 越大，尺寸越晚才长到目标值。透明度有淡入段和淡出段，淡出用 smoothstep <code>q&sup2;(3 &minus; 2q)</code> 让边缘更柔和。颜色可以用色带（ramp）随年龄变化，例如火焰从白黄逐渐变红变暗。</p>' +
        '</div>' +
        '<div class="formula">' +
        't = age / life<br>' +
        'w = 1 &minus; (1 &minus; t)<sup>sizePower</sup><br>' +
        'size = sizeStart + (sizeEnd &minus; sizeStart) · w<br><br>' +
        '<span class="hl">淡入</span>：t &lt; fadeIn 时 &nbsp; &alpha; *= t / fadeIn<br>' +
        '<span class="hl">淡出</span>：t &gt; fadeOut 时 &nbsp; q = 1 &minus; (t &minus; fadeOut) / (1 &minus; fadeOut)，&alpha; *= q&sup2;(3 &minus; 2q)<br><br>' +
        '<span class="hl">火焰色带</span>（ramp 1）：<br>' +
        '&nbsp;&nbsp;r *= (1 &minus; t)<sup>0.5</sup> &nbsp;&nbsp; g *= (1 &minus; t)<sup>1.4</sup> &nbsp;&nbsp; b *= (1 &minus; t)<sup>3</sup>' +
        '</div>' +
        '<div class="prose">' +
        '<p><strong>排序：</strong>alpha 混合是有顺序的（<code>C = C<sub>src</sub>·&alpha; + C<sub>dst</sub>·(1 &minus; &alpha;)</code>），所以半透明粒子必须从远到近画。加性混合（additive）满足交换律，不需要排序。Saltline 的 lit 粒子池开启排序，按到相机的距离平方降序排列；因为相邻帧顺序变化很小，用插入排序就足够快。add 粒子池不排序。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>ParticlePool</code>（<code>src/effects/particles.ts</code>）把每个字段存成独立的类型化数组（大多是 <code>Float32Array</code>，枚举字段用 <code>Uint8Array</code>；SoA，Structure of Arrays，结构数组：所有粒子的同一个字段连续存放，方便批量读写），容量固定：lit 池 1400、add 池 3040、tracer 池 48。粒子槽位用<strong>空闲栈</strong>回收：<code>emit()</code> 从 <code>free[--freeTop]</code> 取槽位，过期时 <code>free[freeTop++] = idx</code> 归还；栈空时返回 <code>-1</code>，调用方丢弃这次发射。每帧 <code>update()</code> 把存活粒子写进 <code>ParticleBatch</code>：每个粒子展开成 6 个顶点（两个三角形），每个顶点 16 个 float（<code>PARTICLE_STRIDE = 16</code>，stride 即步长，表示相邻顶点在数组里相隔 16 个 float），所以一个粒子占 96 个 float。批次写完后 <code>end()</code> 返回 <code>subarray()</code>，赋给响应式 <code>SignalRef&lt;Float32Array&gt;</code>（一个可被订阅的引用，值一变就通知视图重绘），触发 <code>&lt;EffectsView&gt;</code> 重绘。</p>' +
        '</div>' +

        '<div class="diagram">' + particlePipelineSvg() +
        '<div class="diagram-caption">粒子数据流：SoA 池 → update（积分/排序）→ 扁平三角形批次 → 响应式 SignalRef → EffectsMaterial → GPU</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>粒子池：空闲栈 vs 环形覆盖</h3><span class="demo-hint">Canvas2D · 96 槽位</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch23-pool-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：粒子模拟</span><span>右：池槽位（亮 = 存活，黄框 = 刚写入）</span></div></div>' +
        '<div class="controls" id="ch23-pool-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch23-pool-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>把发射速率拉高、寿命拉长，观察两种策略的差别：<strong>空闲栈</strong>在池满后开始“丢弃”，存活数停在 96；<strong>环形覆盖</strong>永不失败，但会覆盖最旧的存活粒子，“覆盖”计数上升。这正是 <code>ParticlePool</code> 和 <code>DebrisPool</code> 的不同取舍。</p>' +
        '</div>' +

        '<div class="formula">' +
        '<span class="hl">空闲栈（free list）</span>：<br>' +
        '&nbsp;&nbsp;emit: &nbsp; if freeTop == 0 → 丢弃；u = free[--freeTop]<br>' +
        '&nbsp;&nbsp;expire: free[freeTop++] = idx<br><br>' +
        '<span class="hl">环形缓冲（ring buffer）</span>：<br>' +
        '&nbsp;&nbsp;emit: &nbsp; u = next；next = (next + 1) mod N &nbsp;&nbsp;// 覆盖最旧槽位<br>' +
        '&nbsp;&nbsp;第 k 个槽位：idx = (next + k) mod N' +
        '</div>' +

        '<div class="diagram">' + ringBufferSvg() +
        '<div class="diagram-caption">空闲栈不覆盖存活粒子、满了丢弃；环形缓冲永不失败、覆盖最旧槽位</div></div>' +

        codeNote('输入是容量 <code>cap</code> 和是否排序；步骤是给每个字段分配一个 <code>Float32Array</code>，并用 <code>free[]</code> 初始化空闲栈；输出是一个固定容量、运行时不再分配内存的粒子池。') +
        T.code(POOL_FIELDS_SRC, { file: 'examples/saltline/src/effects/particles.ts', lines: '397-478 (trimmed)', title: 'ParticlePool：SoA 字段与空闲栈初始化' }) +
        codeNote('输入是位置、速度、寿命和起止尺寸；步骤是从空闲栈弹出一个槽位、写入字段、把 <code>age</code> 设为 <code>-1</code>（下一帧才开始计时）；输出是槽位下标，池满时返回 <code>-1</code>。') +
        T.code(POOL_EMIT_SRC, { file: 'examples/saltline/src/effects/particles.ts', lines: '486-533 (trimmed)', title: 'ParticlePool.emit()' }) +
        codeNote('输入是 <code>dt</code>、相机位置、风和全局时间；步骤是遍历存活粒子做积分与过期回收、按到相机距离平方算排序键、用插入排序从远到近排列；输出是写满的 <code>ParticleBatch</code> 和更新后的存活数 <code>n</code>。') +
        T.code(POOL_UPDATE_SRC, { file: 'examples/saltline/src/effects/particles.ts', lines: '535-687 (trimmed)', title: 'ParticlePool.update()：积分、回收、排序' }) +
        codeNote('输入是一个粒子的 16 个属性；步骤是把同一个粒子的 6 个顶点（两个三角形）依次写进扁平 <code>Float32Array</code>，每个顶点占 16 个 float；输出是 <code>end()</code> 返回的 <code>subarray</code>，可直接上传 GPU。') +
        T.code(BATCH_PUSH_SRC, { file: 'examples/saltline/src/effects/particles.ts', lines: '323-390', title: 'ParticleBatch：6 顶点/粒子，stride 16' }) +

        '<div class="prose">' +
        '<h4>图集与混合</h4>' +
        '<p><strong>通用做法：</strong>图集（atlas）把多帧小图打包进一张纹理，粒子用帧号选择子矩形，减少纹理切换。UV 是纹理坐标（u 横向、v 纵向，通常取 0–1），子矩形 UV 就是“这张小图在大图里的位置”。Saltline 的三张图集都是启动时程序化生成的：<code>lit</code> 4×2（烟/火，RG 存法线、B 存厚度、A 存密度）、<code>add</code> 4×2（辉光、火花、枪口 A/B、环、火、点、锥）、<code>decal</code> 4×2（弹孔、焦痕、烟灰、玻璃，带 map/orm/nrm 三张图；ORM 的 G 通道存粗糙度、B 通道存金属度，nrm 是法线贴图）。</p>' +
        '<p><strong>混合：</strong>lit 粒子用 alpha 混合（<code>transparent: true</code>、<code>depthWrite: false</code>、<code>depthTest: true</code>），add 粒子用 <code>blend="additive"</code>。两者都在片元着色器里做 ACES 色调映射（Academy Color Encoding System，电影行业常用的高光压缩曲线）和 gamma 2.2 编码（把线性光转成显示器能正确显示的亮度，<code>uTonemap &gt; 0.5</code> 时）。</p>' +
        '</div>' +
        '<div class="formula">' +
        '<span class="hl">图集 UV</span>：<br>' +
        '&nbsp;&nbsp;col = f mod cols &nbsp;&nbsp; row = floor(f / cols)<br>' +
        '&nbsp;&nbsp;uv = (col + c.x + 0.5, row + c.y + 0.5) / (cols, rows)<br><br>' +
        '<span class="hl">Alpha 混合</span>（lit）：C = C<sub>src</sub> · &alpha; + C<sub>dst</sub> · (1 &minus; &alpha;)<br>' +
        '<span class="hl">加性混合</span>（add）：C = C<sub>src</sub> · &alpha; + C<sub>dst</sub>' +
        '</div>' +

        '<div class="diagram">' + atlasSvg() +
        '<div class="diagram-caption">4×2 图集：帧号 f → (col, row) → 子矩形 UV；所有像素由噪声/距离场生成</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>图集翻页动画：帧号 → UV 子矩形</h3><span class="demo-hint">Canvas2D · 4×2 图集</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch23-atlas-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：图集与当前帧高亮</span><span>右：粒子按寿命播放翻页动画</span></div></div>' +
        '<div class="controls" id="ch23-atlas-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch23-atlas-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>拖动“翻页帧率”和“粒子寿命”，观察帧号 <code>f</code> 如何随年龄增长，以及 <code>col = f mod 4</code>、<code>row = floor(f / 4)</code> 怎样把帧号变成图集里的子矩形。打开“加性混合”可以看到同一帧在 additive 下叠加变亮的效果。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<p>粒子顶点着色器（<code>PARTICLE_VERTEX</code>）用 <code>gl_VertexID % 6</code> 生成四边形的 6 个角，支持三种模式：<code>mode 0</code> 面向相机的 billboard；<code>mode 1</code> 沿速度方向拉伸的条纹（火花、曳光）；<code>mode 2</code> 贴合表面的环（爆炸冲击环）。下面把加性粒子的片元着色器写成三个后端版本。</p>' +
        '</div>' +

        T.shaderTabs({
          title: '加性粒子片元着色器（ADD_FRAGMENT）',
          file: 'examples/saltline/src/effects/particles.ts',
          webgpu: ADD_FRAGMENT_WGSL,
          webgl2: ADD_FRAGMENT_GLSL300,
          webgl1: ADD_FRAGMENT_GLSL100,
          note: '<strong>Saltline 实现：</strong>使用 GLSL ES 3.00（WebGL2），源码在 <code>particles.ts</code> 的 <code>ADD_FRAGMENT</code>（1038-1063 行），<code>${ACES_GLSL}</code> 展开为上面的 <code>aces()</code> 函数。<br>' +
            '<strong>WebGL1 回退：</strong>这个片元着色器本身完全可以用 GLSL ES 1.00 表达（<code>texture()</code> → <code>texture2D()</code>、<code>in</code> → <code>varying</code>、<code>out</code> → <code>gl_FragColor</code>）。但完整的粒子顶点着色器用了 <code>gl_VertexID</code>（WebGL2 才有）来生成四边形角点；WebGL1 回退需要把角点索引放进顶点属性，或用 <code>ANGLE_instanced_arrays</code> 扩展做实例化。<br>' +
            '<strong>WebGPU 差异：</strong>纹理和采样器分开绑定（源文件通过 <code>sceneWgsl()</code> 生成的 uniform 绑定占第 0 组，纹理在 <code>@binding(1)</code>、采样器在 <code>@binding(2)</code>）；uniform 必须放进 16 字节对齐的 uniform buffer（这里每个 uniform 占 vec4）；<code>textureSample</code> 要求统一控制流，所以先采样再 <code>discard</code>；加性混合是管线状态（<code>srcFactor: \'one\', dstFactor: \'one\'</code>，或 <code>\'src-alpha\', \'one\'</code>），不是着色器里的操作；WebGPU 的 NDC（Normalized Device Coordinates，归一化设备坐标）z 是 [0,1]，纹理原点在左上角。',
        }) +

        codeNote('输入是图集采样 <code>t</code>、顶点颜色、法线/切线基和太阳方向；步骤是先算 alpha 并丢弃透明像素，再用球面法线 + 切线空间法线混合出受光法线，叠加太阳/环境光和火焰自发光，最后做 ACES 色调映射与 gamma 编码；输出是片元颜色。') +
        T.code(LIT_FRAGMENT_SRC, { file: 'examples/saltline/src/effects/particles.ts', lines: '984-1035', title: 'LIT_FRAGMENT：受光粒子的法线、太阳与火焰核心' }) +

        // ---------------------------------------------------------------------
        // Section 2 — debris / shell / decal pools
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>2. 碎片、弹壳与贴花：环形缓冲池</h3>' +
        '<p><strong>通用做法：</strong>碎片、弹壳、贴花（decal，贴在表面上的弹孔/焦痕等小图案）这类“数量多、单个不重要、新的比旧的重要”的对象，通常用<strong>环形缓冲</strong>（ring buffer）管理：固定容量 <code>N</code>，每次发射写到 <code>next</code> 并让 <code>next = (next + 1) mod N</code>；写满后自然覆盖最旧的槽位，永不分配、永不失败。代价是旧对象会被突然替换，所以通常配合淡出或“最旧几个槽位渐隐”来掩盖。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>DebrisPool</code>（容量 256）和 <code>ShellPool</code>（容量 60）用环形缓冲；<code>DecalPool</code>（容量 160）也是环形缓冲，写满时把最旧的 14 个贴花透明度按 <code>(i + 1) / 15</code> 渐隐。碎片用轴角 + Rodrigues 旋转矩阵（给定旋转轴和角度直接算出 3×3 旋转矩阵），弹壳用四元数积分（用 4 个数表示旋转，避免万向节死锁），贴花用表面法线构造切线基（tangent basis：以法线为 z 轴，在表面切平面上找两个互相垂直的 x/y 轴）并写入 4 个顶点。</p>' +
        '</div>' +
        '<div class="formula">' +
        '<span class="hl">Rodrigues 旋转</span>（单位轴 a，角 &theta;，c = cos&theta;，s = sin&theta;，t = 1 &minus; c）：<br>' +
        '&nbsp;&nbsp;R = I + s·[a]<sub>&times;</sub> + t·[a]<sub>&times;</sub>&sup2;<br>' +
        '&nbsp;&nbsp;R<sub>00</sub> = t·a<sub>x</sub>&sup2; + c &nbsp;&nbsp; R<sub>01</sub> = t·a<sub>x</sub>a<sub>y</sub> &minus; s·a<sub>z</sub> &nbsp;&nbsp; R<sub>02</sub> = t·a<sub>x</sub>a<sub>z</sub> + s·a<sub>y</sub><br>' +
        '&nbsp;&nbsp;（其余分量同理；碎片每帧用 R 变换网格顶点和法线）<br><br>' +
        '<span class="hl">四元数积分</span>（角速度 &omega;）：<br>' +
        '&nbsp;&nbsp;q&#775; = &frac12; · (0, &omega;) &otimes; q<br>' +
        '&nbsp;&nbsp;q ← normalize(q + &frac12;·&Delta;t·(0, &omega;) &otimes; q)<br><br>' +
        '<span class="hl">贴花最旧淡出</span>（环形缓冲满时，i = 0..13）：<br>' +
        '&nbsp;&nbsp;a<sub>i</sub> = baseA · (i + 1) / 15' +
        '</div>' +

        codeNote('输入是碎片的位置、速度、尺寸、颜色、寿命和地面高度；步骤是把写指针 <code>next</code> 往后挪一格（绕回开头就覆盖最旧碎片），写入状态并随机生成一个旋转轴；输出是槽位里的一份新碎片数据。') +
        T.code(DEBRIS_ADD_SRC, { file: 'examples/saltline/src/effects/pools.ts', lines: '960-1004', title: 'DebrisPool.add()：环形缓冲写入' }) +
        codeNote('输入是 <code>dt</code> 和批次；步骤是遍历所有槽位，对存活碎片做重力积分、地面反弹/静止判定、按剩余寿命缩放，再用 Rodrigues 矩阵旋转网格顶点；输出是写进批次的三角形和存活数 <code>live</code>。') +
        T.code(DEBRIS_UPDATE_SRC, { file: 'examples/saltline/src/effects/pools.ts', lines: '1006-1091 (trimmed)', title: 'DebrisPool.update()：重力、反弹、Rodrigues 旋转' }) +
        codeNote('输入是命中点、表面法线、贴花类型和大小；步骤是随机挑一帧图集、在环形缓冲里占一个槽位、围绕法线构造切线基并写入 4 个角；如果池已满，就把最旧的 14 个贴花透明度按 <code>(i+1)/15</code> 渐隐；输出是更新后的顶点缓冲。') +
        T.code(DECAL_ADD_SRC, { file: 'examples/saltline/src/effects/pools.ts', lines: '1640-1753 (trimmed)', title: 'DecalPool.add()：切线基、四角写入、最旧渐隐' }) +

        // ---------------------------------------------------------------------
        // Section 3 — effects system
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>3. 特效系统：池、批次与响应式几何</h3>' +
        '<p><strong>Saltline 的实现：</strong><code>Effects</code>（<code>src/effects/system.ts</code>）把 6 个池（lit / add / tracer 粒子池，碎片、弹壳、贴花池）、4 个批次、3 张图集和 5 个响应式几何信号组合在一起。容量常量：<code>LIT_CAP = 1400</code>、<code>ADD_CAP = 3200</code>、<code>ADD_POOL_CAP = 3040</code>、<code>TRACER_CAP = 48</code>、<code>DEBRIS_CAP = 256</code>、<code>SHELL_CAP = 60</code>、<code>DECAL_CAP = 160</code>、<code>EMITTER_SLOTS = 24</code>。对外暴露 <code>sparks</code>、<code>smoke</code>、<code>dust</code>、<code>debris</code>、<code>splash</code>、<code>impact</code>、<code>tracer</code>、<code>muzzleFlash</code>、<code>shell</code>、<code>explosion</code>、<code>decal</code>、<code>addEmitter</code>、<code>footstep</code>、<code>land</code> 等生成接口（spawn API；发射器 emitter 是持续产生粒子的“水龙头”，例如烟囱、火焰点）。</p>' +
        '<p>每帧 <code>update(dt, cameraPos)</code> 依次更新发射器、lit 池、add 池、tracer 池、碎片池、弹壳池和贴花池，把结果写进 5 个 <code>SignalRef&lt;Float32Array&gt;</code>。<code>&lt;EffectsView&gt;</code>（<code>src/effects/EffectsView.tsx</code>）用 5 个 <code>&lt;EffectsMaterial&gt;</code> 分别绘制贴花、碎片、弹壳、lit 粒子和 add 粒子，所以 <code>stats().drawCalls</code> 恒为 5（draw call 是一次“让 GPU 画一批东西”的调用，越少越省 CPU）。因为 gfx 的共享 <code>&lt;material&gt;</code> 组件只接受 4 个内置属性数组，Saltline 在本地写了一个 <code>EffectsMaterial</code>，直接接收预交错的顶点缓冲和任意属性名，并支持 WGSL 与纹理选项。</p>' +
        '</div>' +

        T.code(EFFECTS_FIELDS_SRC, { file: 'examples/saltline/src/effects/system.ts', lines: '307-328', title: 'Effects：池、批次、图集与响应式几何' }) +
        codeNote('输入是 <code>dt</code> 和相机位置；步骤是更新发射器，然后对每个池依次 <code>begin()</code> → <code>update()</code> → <code>end()</code>，把返回的顶点数组赋给对应的 <code>SignalRef</code>；输出是 5 份新的顶点缓冲，视图层据此重绘。') +
        T.code(EFFECTS_UPDATE_SRC, { file: 'examples/saltline/src/effects/system.ts', lines: '2138-2192 (trimmed)', title: 'Effects.update()：每帧重建 5 个顶点缓冲' }) +
        codeNote('输入是响应式的顶点数组、材质参数和纹理；步骤是第一次绘制时创建材质，之后每次绘制把当前顶点数组和 uniform 交给 <code>drawMaterial</code>；输出是一次带混合状态的 GPU 绘制。') +
        T.code(EFFECTS_MATERIAL_SRC, { file: 'examples/saltline/src/effects/EffectsView.tsx', lines: '77-126', title: 'EffectsMaterial：预交错顶点缓冲 + 任意属性名' }) +

        // ---------------------------------------------------------------------
        // Section 4 — procedural audio synthesis
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>4. 程序化音频合成：从采样到声音</h3>' +
        '<p><strong>通用做法：</strong>数字音频把声音存成按固定采样率 <code>sr</code> 采样的浮点数组，第 <code>i</code> 个样本对应时间 <code>t = i / sr</code>。合成就是直接计算这些样本：振荡器用相位累加生成周期波形；噪声用伪随机数生成；包络（ADSR 或指数衰减）乘在振幅上；滤波器改变频谱；模态合成（modal synthesis，把多个衰减正弦叠加，模拟金属/木头的共振）把多个衰减正弦叠加；饱和用 <code>tanh</code> 做软削波（把超过一定幅度的波形平滑压扁，产生“暖”的失真）；卷积混响把信号和脉冲响应（IR，Impulse Response，房间对一声脉冲的回声记录）做卷积。</p>' +
        '<p>采样定理要求频率低于奈奎斯特频率 <code>sr / 2</code>（奈奎斯特频率是采样率的一半，超过它的频率会“混叠”成错误的低音）；Saltline 的 <code>modal()</code> 直接跳过 <code>freq &gt; sr · 0.46</code> 的分音，避免混叠。</p>' +
        '</div>' +
        '<div class="formula">' +
        '<span class="hl">采样</span>：t = i / sr，长度 N = round(sr · seconds)<br>' +
        '<span class="hl">奈奎斯特</span>：f &lt; sr / 2（Saltline 跳过 f &gt; sr · 0.46 的分音）<br><br>' +
        '<span class="hl">振荡器</span>（相位累加）：<br>' +
        '&nbsp;&nbsp;phase += f / sr；phase &minus;= floor(phase)<br>' +
        '&nbsp;&nbsp;sine = sin(2&pi; · phase) &nbsp;&nbsp; saw = 2 · phase &minus; 1 &nbsp;&nbsp; square = phase &lt; 0.5 ? 1 : &minus;1<br><br>' +
        '<span class="hl">MIDI → Hz</span>：f = 440 · 2<sup>(n &minus; 69) / 12</sup><br><br>' +
        '<span class="hl">指数衰减包络</span>：env(t) = (1 &minus; e<sup>&minus;t / attack</sup>) · e<sup>&minus;t / tau</sup>' +
        '</div>' +

        '<div class="diagram">' + adsrSvg() +
        '<div class="diagram-caption">ADSR 包络：Attack 上升、Decay 衰减到 Sustain 电平、Release 归零；Saltline 大量使用更简单的指数衰减</div></div>' +

        '<div class="prose">' +
        '<p><strong>双二阶滤波器（biquad）：</strong>二阶 IIR 滤波器（IIR = Infinite Impulse Response，无限脉冲响应：输出会反馈回输入，所以一次脉冲会留下逐渐衰减的尾巴），传递函数是 <code>H(z) = (b0 + b1 z⁻¹ + b2 z⁻²) / (1 + a1 z⁻¹ + a2 z⁻²)</code>。Saltline 用 RBJ Audio EQ Cookbook（Robert Bristow-Johnson 整理的经典音频 EQ 公式集）的系数公式，支持低通（lp）、高通（hp）、带通（bp）。实现用直接 II 型转置（direct form II transposed，一种只用两个状态变量就能实现二阶滤波的写法），只需要两个状态变量 <code>z1</code>、<code>z2</code>。时变滤波 <code>filterSweep()</code> 每 32 个样本重算一次系数，用来做爆炸的“从亮到暗”扫频。</p>' +
        '</div>' +
        '<div class="formula">' +
        'H(z) = (b<sub>0</sub> + b<sub>1</sub>z<sup>&minus;1</sup> + b<sub>2</sub>z<sup>&minus;2</sup>) / (1 + a<sub>1</sub>z<sup>&minus;1</sup> + a<sub>2</sub>z<sup>&minus;2</sup>)<br>' +
        'w<sub>0</sub> = 2&pi;f / sr &nbsp;&nbsp; &alpha; = sin(w<sub>0</sub>) / (2Q)<br>' +
        'LP: b<sub>0</sub> = (1 &minus; cos w<sub>0</sub>)/2, b<sub>1</sub> = 1 &minus; cos w<sub>0</sub>, b<sub>2</sub> = b<sub>0</sub><br>' +
        'HP: b<sub>0</sub> = (1 + cos w<sub>0</sub>)/2, b<sub>1</sub> = &minus;(1 + cos w<sub>0</sub>), b<sub>2</sub> = b<sub>0</sub><br>' +
        'BP: b<sub>0</sub> = &alpha;, b<sub>1</sub> = 0, b<sub>2</sub> = &minus;&alpha;<br>' +
        'a<sub>0</sub> = 1 + &alpha;, a<sub>1</sub> = &minus;2 cos w<sub>0</sub>, a<sub>2</sub> = 1 &minus; &alpha;<br><br>' +
        '<span class="hl">直接 II 型转置</span>：<br>' +
        '&nbsp;&nbsp;y = b<sub>0</sub>·x + z<sub>1</sub><br>' +
        '&nbsp;&nbsp;z<sub>1</sub> = b<sub>1</sub>·x &minus; a<sub>1</sub>·y + z<sub>2</sub><br>' +
        '&nbsp;&nbsp;z<sub>2</sub> = b<sub>2</sub>·x &minus; a<sub>2</sub>·y' +
        '</div>' +
        '<div class="formula">' +
        '<span class="hl">模态合成</span>（衰减正弦分音之和）：<br>' +
        '&nbsp;&nbsp;x(t) = &Sigma;<sub>k</sub> a<sub>k</sub> · sin(2&pi;f<sub>k</sub>t + &phi;<sub>k</sub>) · e<sup>&minus;t / &tau;<sub>k</sub></sup><br><br>' +
        '<span class="hl">tanh 饱和</span>：y = tanh(drive · x) / tanh(drive)<br><br>' +
        '<span class="hl">卷积混响</span>：y[n] = &Sigma;<sub>k</sub> x[n &minus; k] · h[k]<br><br>' +
        '<span class="hl">等功率循环交叉淡化</span>（crossfade：把循环末尾和开头重叠部分用 sin/cos 权重混合，避免接缝处音量突变）：<br>' +
        '&nbsp;&nbsp;out[i] = buf[i] · sin(&pi;/2 · t) + buf[loopLen + i] · cos(&pi;/2 · t)' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>ADSR 包络与双二阶滤波响应</h3><span class="demo-hint">Canvas2D · 实时曲线</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch23-filter-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：ADSR 包络与播放头</span><span>右：幅频响应曲线（对数频率轴）</span></div></div>' +
        '<div class="controls" id="ch23-filter-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch23-filter-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>左边拖动 Attack / Decay / Sustain / Release，看包络形状和播放头如何变化；右边切换低通/高通/带通，拖动截止频率和 Q 值，看曲线在截止频率附近如何隆起或滚降。Q 越大，截止频率附近的共振峰越高。</p>' +
        '</div>' +

        codeNote('输入是滤波类型、截止频率、Q 值和采样率；步骤是先用 RBJ 公式算出 5 个系数 <code>b0 b1 b2 a1 a2</code>，再对每个样本做直接 II 型转置的“读入 x → 算 y → 更新 z1/z2”；输出是原地滤波后的样本数组。') +
        T.code(BIQUAD_SRC, { file: 'examples/saltline/src/audio/synthesis.ts', lines: '85-137', title: 'RBJ 双二阶系数与直接 II 型转置' }) +
        T.code(DECAY_ENV_SRC, { file: 'examples/saltline/src/audio/synthesis.ts', lines: '193-199', title: 'decayEnv：指数衰减包络' }) +
        T.code(MODAL_SRC, { file: 'examples/saltline/src/audio/synthesis.ts', lines: '344-367', title: 'modal：衰减正弦分音叠加' }) +
        codeNote('输入是采样率、随机数、变体和音高/亮度参数；步骤是把 4 类声音叠在一起：极短的高通噪声（枪口爆裂）、160→45 Hz 的正弦扫频（枪身）、几段滤波噪声（尾音）、两组模态分音（机械咔哒声）；输出是经过 tanh 饱和和峰值缩放的 0.32 s 单声道样本。') +
        T.code(RIFLE_SHOT_SRC, { file: 'examples/saltline/src/audio/synthesis.ts', lines: '456-529', title: 'rifleShot：噪声瞬态 + 正弦扫频 + 模态机械声 + 饱和' }) +

        '<div class="prose">' +
        '<p><strong>Saltline 的合成架构：</strong>每个声音是一个 <code>SynthFn(sr, rng, variant)</code>，返回 <code>Float32Array</code>（单声道）或 <code>Float32Array[]</code>（立体声/IR）。耗时长的生成器写成 <code>function*</code>，在分块之间 <code>yield</code>，引擎的 <code>pumpQueue()</code> 每帧最多花 6 ms 渲染，剩下的用 <code>setTimeout(pumpQueue, 12)</code> 继续，避免卡住主线程。每个声音在 <code>library.ts</code> 的 <code>SOUNDS</code> 里声明变体数 <code>variants</code>、采样率 <code>sr</code>、峰值归一化目标 <code>peak</code>、总线 <code>bus</code>、同名最大声部数 <code>max</code>、抢占优先级 <code>pri</code>、是否启动时同步渲染 <code>boot</code>、定位参数 <code>ref</code>/<code>roll</code>，以及 <code>loop</code>/<code>music</code>/<code>impulse</code> 标记。渲染完成后统一做边缘淡入淡出和峰值归一化。</p>' +
        '</div>' +

        codeNote('输入是声音名和它的生成函数；步骤是声明变体数、采样率、峰值、总线、同名上限、抢占优先级等元数据；输出是 <code>SOUNDS</code> 表里的一条记录，引擎据此预渲染并缓存样本。') +
        T.code(SOUND_DEF_SRC, { file: 'examples/saltline/src/audio/library.ts', lines: '75-115 (trimmed)', title: 'SoundDef 与 rifle_shot 条目' }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>程序化合成：波形与频谱</h3><span class="demo-hint">WebAudio · Canvas2D</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch23-synth-canvas"></canvas>' +
        '<div class="stage-caption"><span>上：时域波形</span><span id="ch23-synth-status">初始化中…</span></div></div>' +
        '<div class="controls" id="ch23-synth-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch23-synth-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>演示用和 <code>synthesis.ts</code> 相同的原语（噪声、双二阶滤波、指数包络、正弦扫频、模态分音、tanh 饱和）在浏览器里实时渲染三种声音：步枪射击、爆炸和环境风。拖动音高、衰减、低通截止和饱和驱动，波形和频谱会立即更新；点击“播放”后才会创建 <code>AudioContext</code>（浏览器要求用户手势），播放时波形和频谱来自 <code>AnalyserNode</code>（WebAudio 的分析节点，可实时读取波形和频谱数据）。打开“卷积混响”会把信号同时送进一个程序化生成的 1.4 s 脉冲响应。</p>' +
        '</div>' +

        // ---------------------------------------------------------------------
        // Section 5 — WebAudio graph
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>5. WebAudio 节点图与引擎</h3>' +
        '<p><strong>通用做法：</strong>WebAudio（浏览器内置的音频 API）是一个节点图（node graph）：源节点（<code>AudioBufferSourceNode</code>、振荡器）→ 处理节点（<code>GainNode</code> 增益、<code>BiquadFilterNode</code> 双二阶滤波、<code>ConvolverNode</code> 卷积混响、<code>DynamicsCompressorNode</code> 动态压缩、<code>WaveShaperNode</code> 波形整形/软限幅、<code>PannerNode</code> 空间定位）→ 输出节点（<code>AudioContext.destination</code>）。参数用 <code>AudioParam</code> 调度（<code>setValueAtTime</code>、<code>linearRampToValueAtTime</code>、<code>setTargetAtTime</code>），时间基准是 <code>ctx.currentTime</code>。浏览器有自动播放策略：<code>AudioContext</code> 通常要在用户手势（点击/按键）里 <code>resume()</code> 才能出声。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>createAudio(context)</code>（<code>src/audio/audio.ts</code>）创建 <code>AudioContext</code> 并调用内部 <code>createEngine()</code> 搭了一张固定图（无 WebAudio 时退回 <code>createSilentAudio()</code>）：</p>' +
        '<ul>' +
        '<li><strong>主链：</strong><code>master → compressor → compGain(0.45) → shaper → volume(0.9) → destination</code>。压缩器阈值 −10 dB、拐点 6 dB、比率 6:1、attack 2 ms、release 140 ms；<code>WaveShaperNode</code> 用 2049 点曲线做软限幅（|x| ≤ 0.6 线性，超过 0.6 用 tanh 压到 1），2× 过采样。</li>' +
        '<li><strong>总线（bus）：</strong>把同类声音先汇到一条“公共通道”再统一调音量/加效果，就像调音台的推子。Saltline 有 5 条：<code>world(1.0)</code>、<code>near(0.95)</code>、<code>amb(0.55)</code>、<code>dry(1.0)</code>、<code>music(0.62)</code>。world/near/amb 先经过全局 <code>lowpass</code>（20000 Hz，Q 0.5）和 <code>pauseGain</code> 再进 master；dry 直接进 master；music 经过 <code>musicDuck</code> 再进 master。</li>' +
        '<li><strong>混响：</strong>world 发送 0.9、near 发送 0.32、music 发送 0.2。前两者汇入 <code>reverbSend</code>，再分到 <code>reverbDry</code>（室外，增益 <code>1 &minus; 0.9·interior</code>）和 <code>reverbInterior</code>（棚内，增益 <code>interior</code>），分别进入 <code>convolverOutdoor</code>（<code>ir_outdoor</code>，返回 0.75）和 <code>convolverShed</code>（<code>ir_shed</code>，返回 0.95），最后回到 lowpass。music 的发送直接进 <code>convolverShed</code>。</li>' +
        '<li><strong>声部池（voice pool）：</strong>world 22 个（带 Panner）、near 12 个、dry 8 个、music 3 个。每个声部是一个 <code>GainNode</code>（+ 可选 <code>PannerNode</code>），播放时复用空闲声部；同名声部超过 <code>def.max</code> 时抢占最旧的，否则抢占优先级最低的（voice stealing / preemption，声部抢占：池满时把正在响的某个声部“抢”过来给新声音用）。</li>' +
        '<li><strong>定位：</strong><code>PannerNode</code> 用 <code>inverse</code> 距离模型（距离越远音量按反比衰减），<code>refDistance = 3</code>、<code>rolloffFactor = 0.6</code>、<code>maxDistance = 400</code>；手动循环和敌人追踪用 HRTF（Head-Related Transfer Function，头相关传递函数，模拟双耳听到的方位感），普通一次性音效用 equalpower（等功率声像，只按左右声道音量分配，更省 CPU）。监听者位置/朝向每帧从相机 <code>matrixWorld</code> 复制。</li>' +
        '<li><strong>室内/耳鸣：</strong>每帧检测监听者是否在 <code>interiorBoxes</code> 内，<code>interior</code> 用 <code>1 &minus; e<sup>&minus;3&Delta;t</sup></code> 平滑逼近目标；死亡时 <code>deafness</code> 升到 0.85，全局低通截止频率按 <code>20000 · 0.03<sup>deafness</sup></code> 下降。</li>' +
        '</ul>' +
        '</div>' +
        '<div class="formula">' +
        '<span class="hl">逆距离衰减</span>（inverse distance model）：<br>' +
        '&nbsp;&nbsp;d &le; ref：gain = 1<br>' +
        '&nbsp;&nbsp;d &gt; ref：gain = ref / (ref + rolloff · (d &minus; ref))<br><br>' +
        '<span class="hl">帧率无关平滑</span>：x += (target &minus; x) · (1 &minus; e<sup>&minus;rate · &Delta;t</sup>)<br><br>' +
        '<span class="hl">死亡/耳鸣低通</span>：f<sub>c</sub> = 20000 · 0.03<sup>deafness</sup>' +
        '</div>' +

        '<div class="diagram">' + audioGraphSvg() +
        '<div class="diagram-caption">Saltline 的 WebAudio 图：5 条总线 → lowpass/pauseGain → master → 压缩/限幅 → 扬声器；两条卷积混响路径回到 lowpass</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>WebAudio 节点图：点击节点查看作用</h3><span class="demo-hint">Canvas2D · 可调 interior / deafness / volume / intensity</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch23-graph-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>点击任意节点查看说明与公式</span><span>拖动滑块观察增益变化</span></div>' +
        '<div class="graph-detail" id="ch23-graph-detail"></div></div>' +
        '<div class="controls" id="ch23-graph-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch23-graph-readout"></div>' +
        '</div>' +

        codeNote('输入是 <code>ctx</code> 和增益工具函数；步骤是先连主链（master → 压缩 → 补偿增益 → 软限幅 → 音量 → 扬声器），再建全局低通/暂停增益和 5 条总线；输出是一张可用的 WebAudio 节点图。') +
        T.code(AUDIO_MAIN_SRC, { file: 'examples/saltline/src/audio/audio.ts', lines: '535-585', title: '主链与总线：压缩、软限幅、lowpass、5 条 bus' }) +
        codeNote('输入是已经建好的总线节点；步骤是把 world/near 的发送汇到 <code>reverbSend</code>，按室内/室外分成两条卷积路径，再把返回信号接回 lowpass；输出是两条可切换的卷积混响路径。') +
        T.code(AUDIO_REVERB_SRC, { file: 'examples/saltline/src/audio/audio.ts', lines: '587-616', title: '混响发送：两条卷积路径与 IR 绑定' }) +
        T.code(PANNER_SRC, { file: 'examples/saltline/src/audio/audio.ts', lines: '628-637', title: 'createPanner：HRTF / equalpower + inverse 距离模型' }) +
        codeNote('输入是声部池、声音名、声音定义和当前时间；步骤是遍历池子找空闲声部、统计同名数量、记录最旧同名和最低优先级声部；输出是选中的声部（或 <code>null</code> 表示丢弃）。') +
        T.code(SELECT_VOICE_SRC, { file: 'examples/saltline/src/audio/audio.ts', lines: '704-734', title: 'selectVoice：空闲声部、同名上限、优先级抢占' }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>声部池与优先级抢占</h3><span class="demo-hint">Canvas2D · 8 槽位</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch23-voice-canvas"></canvas>' +
        '<div class="stage-caption"><span>每个槽位 = 一个正在播放的声部</span><span>黄框 = 刚被写入/抢占</span></div></div>' +
        '<div class="controls" id="ch23-voice-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch23-voice-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>把“自动发射速率”拉高，或连续点“爆发 ×8”，观察 <code>selectVoice</code> 的决策顺序：先找空闲声部；同名超过 <code>max</code> 就抢占最旧的那个；池满时只有优先级不低于当前最低声部的新声音才能抢占，否则直接丢弃。切换成 <code>footstep</code>（pri 2）再爆发，会看到大量“丢弃”。</p>' +
        '</div>' +

        codeNote('输入是每帧的 <code>dt</code>；步骤是同步监听者位置、检测是否进入室内、平滑 <code>interior</code> 并更新两条混响增益，再按死亡状态平滑 <code>deafness</code> 并压低全局低通；输出是下一帧的混响混合和低通截止频率。') +
        T.code(AUDIO_UPDATE_SRC, { file: 'examples/saltline/src/audio/audio.ts', lines: '1576-1684 (trimmed)', title: 'update()：监听者、室内检测、混响混合、耳鸣低通' }) +
        T.code(MUSIC_TARGETS_SRC, { file: 'examples/saltline/src/audio/audio.ts', lines: '957-969', title: 'musicTargets：按战斗强度混合 5 个音乐层' }) +

        // ---------------------------------------------------------------------
        // Section 6 — music & IR
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>6. 程序化音乐与卷积混响 IR</h3>' +
        '<p><strong>通用做法：</strong>卷积混响把干声和房间的脉冲响应（impulse response，IR）做卷积：<code>y[n] = &Sigma; x[n &minus; k] · h[k]</code>。IR 可以录真实房间，也可以程序化生成：早期反射（early reflections，声音第一次从墙壁弹回来的几个清晰回声）用几个延迟抽头（taps，在特定延迟时间放一小段衰减噪声），晚期混响用指数衰减的滤波噪声。WebAudio 的 <code>ConvolverNode</code> 内部用 FFT（Fast Fourier Transform，快速傅里叶变换）做快速卷积。</p>' +
        '<p><strong>Saltline 的实现：</strong>音乐是 5 个循环层（drone 持续低音、ostinato 固定音型、percussion 打击乐、brass 铜管、motif 主题动机），速度 100 BPM（Beats Per Minute，每分钟节拍数），一小节 2.4 s，8 小节循环 19.2 s，采样率 32 kHz。和声是 4 个和弦（MIDI 根音 38、34、31、33；MIDI 是数字乐器音高编号，69 = A4 = 440 Hz），每 4.8 s 换一次。游戏进行时各层目标增益由战斗强度 <code>intensity</code> 通过 smoothstep（平滑阶跃：在 e0 到 e1 之间从 0 平滑过渡到 1）决定：drone 始终在，ostinato 在低强度淡入，percussion 在中强度淡入，brass 在高强度淡入，motif 只在标题/完成时出现。两个 IR：<code>ir_outdoor</code> 1.4 s（6 个早期抽头 + 衰减噪声尾），<code>ir_shed</code> 2.2 s（更密的早期噪声 + 低频尾 + 5 个抽头）。</p>' +
        '</div>' +
        '<div class="formula">' +
        '<span class="hl">音乐层目标增益</span>（intensity &isin; [0,1]）：<br>' +
        '&nbsp;&nbsp;drone = 0.6 + 0.3 · intensity<br>' +
        '&nbsp;&nbsp;ost &nbsp;&nbsp;= smoothstep(0.05, 0.5, intensity) · 0.85<br>' +
        '&nbsp;&nbsp;perc &nbsp;= smoothstep(0.4, 0.8, intensity) · 0.95<br>' +
        '&nbsp;&nbsp;brass = smoothstep(0.62, 1, intensity) · 0.8<br>' +
        '&nbsp;&nbsp;motif = 0（游戏中）<br><br>' +
        '<span class="hl">smoothstep</span>：t = clamp((x &minus; e<sub>0</sub>) / (e<sub>1</sub> &minus; e<sub>0</sub>), 0, 1)，返回 t&sup2;(3 &minus; 2t)' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>音乐层交叉淡化：强度 → 5 层增益</h3><span class="demo-hint">Canvas2D · 实时平滑</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch23-music-canvas"></canvas>' +
        '<div class="stage-caption"><span>实心条 = 当前增益，虚线 = 目标增益</span><span>底部 = 各层加权混合波形</span></div></div>' +
        '<div class="controls" id="ch23-music-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch23-music-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>拖动“战斗强度”或打开“自动扫强度”，看 5 个音乐层怎样按 <code>musicTargets</code> 的 smoothstep 曲线依次淡入；拖动“平滑速率”可以对比“瞬间切换”和“慢慢淡入”的听感差别。切换游戏状态（title / dead / complete）会看到 motif 层单独出现。</p>' +
        '</div>' +

        codeNote('输入是采样率、随机数、音高和包络时间；步骤是用 3 个略微失谐的锯齿波相位累加器叠加，再乘上 attack/release 包络；输出是一段可循环的 drone 样本。') +
        T.code(MUSIC_TIMING_SRC, { file: 'examples/saltline/src/audio/music.ts', lines: '36-86', title: 'MUSIC_TIMING、CHORDS 与失谐锯齿 drone 声部' }) +
        codeNote('输入是采样率和随机数；步骤是先在时间轴上放几个早期反射抽头，再叠加一段指数衰减的滤波噪声作为晚期混响尾；输出是 1.4 s（室外）或 2.2 s（棚内）的脉冲响应数组。') +
        T.code(IR_SRC, { file: 'examples/saltline/src/audio/music.ts', lines: '429-493', title: 'irOutdoor / irShed：程序化脉冲响应' }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>卷积混响：脉冲响应 × 输入信号</h3><span class="demo-hint">Canvas2D · 实时卷积</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch23-reverb-canvas"></canvas>' +
        '<div class="stage-caption"><span>上：IR 波形与早期抽头</span><span>中：输入脉冲</span><span>下：卷积输出与播放头</span></div></div>' +
        '<div class="controls" id="ch23-reverb-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch23-reverb-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>切换 <code>ir_outdoor</code> / <code>ir_shed</code>，观察 IR 的早期抽头和噪声尾怎样不同；拖动“混响湿度 wet”看干声和卷积结果的比例；拖动“衰减倍率 decay”看尾巴变长或变短。播放头扫过输出波形时，可以想象每个输入样本都在和整段 IR 做“延迟 + 相乘 + 累加”。</p>' +
        '</div>' +

        '<div class="callout tip"><div class="callout-title">读源码的顺序</div>' +
        '<p>特效：先看 <code>effects/particles.ts</code> 的 <code>ParticlePool</code> 和 <code>ParticleBatch</code>，再看 <code>effects/pools.ts</code> 的环形缓冲池，最后看 <code>effects/system.ts</code> 的 <code>Effects.update()</code> 和 <code>effects/EffectsView.tsx</code> 的 <code>EffectsView</code>。音频：先看 <code>audio/synthesis.ts</code> 的滤波/包络/模态原语，再看 <code>audio/library.ts</code> 的 <code>SoundDef</code>，然后看 <code>audio/audio.ts</code> 的节点图和 <code>update()</code>，最后看 <code>audio/music.ts</code> 的音乐层与 IR。</p></div>' +

        '<div class="prose"><h3>术语速查表</h3>' +
        '<p>下面把本章出现的缩写和术语集中解释一遍，方便回头查。</p></div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">SoA</div><h4>Structure of Arrays（结构数组）</h4><p>每个字段单独存成一个数组，所有粒子的 x 连续、y 连续……适合批量读写和 GPU 上传。对比 AoS（Array of Structures，每个粒子一个对象）。</p></div>' +
        '<div class="card"><div class="card-tag">free list / ring buffer</div><h4>空闲栈 / 环形缓冲</h4><p>空闲栈记录空槽位，满了就丢弃；环形缓冲用写指针绕圈，满了覆盖最旧数据。前者适合粒子池，后者适合碎片/弹壳/贴花。</p></div>' +
        '<div class="card"><div class="card-tag">atlas / UV</div><h4>图集 / 纹理坐标</h4><p>图集把多张小图拼成一张大图；UV 是 0–1 的纹理坐标，用帧号算出子矩形就能取到对应小图。</p></div>' +
        '<div class="card"><div class="card-tag">billboard</div><h4>公告板</h4><p>始终面向相机的四边形，用来把 2D 粒子/贴图看起来像 3D 物体。</p></div>' +
        '<div class="card"><div class="card-tag">ADSR</div><h4>Attack / Decay / Sustain / Release</h4><p>声音振幅的四个阶段：起音上升、衰减到保持电平、保持、释放归零。</p></div>' +
        '<div class="card"><div class="card-tag">biquad / IIR</div><h4>双二阶滤波 / 无限脉冲响应</h4><p>二阶滤波器，用两个状态变量实现低通/高通/带通；IIR 指输出会反馈回输入，脉冲响应会拖尾。</p></div>' +
        '<div class="card"><div class="card-tag">RBJ</div><h4>RBJ Audio EQ Cookbook</h4><p>Robert Bristow-Johnson 整理的经典音频 EQ 系数公式，Saltline 的 <code>biquadCoeffs</code> 直接采用。</p></div>' +
        '<div class="card"><div class="card-tag">modal synthesis</div><h4>模态合成</h4><p>把多个不同频率、不同衰减速度的正弦波叠加，模拟金属、木头等物体的共振声。</p></div>' +
        '<div class="card"><div class="card-tag">IR / convolution</div><h4>脉冲响应 / 卷积混响</h4><p>IR 是房间对一声脉冲的回声记录；卷积把干声和 IR 逐点相乘再累加，得到混响。</p></div>' +
        '<div class="card"><div class="card-tag">WebAudio / node graph</div><h4>WebAudio 节点图</h4><p>浏览器音频 API：音源、增益、滤波、混响等节点用连线组成图，声音沿连线流动。</p></div>' +
        '<div class="card"><div class="card-tag">bus / voice pool</div><h4>总线 / 声部池</h4><p>总线是同类声音的公共通道；声部池是固定数量的播放槽位，池满时按同名上限和优先级抢占。</p></div>' +
        '<div class="card"><div class="card-tag">HRTF / equalpower</div><h4>空间定位模型</h4><p>HRTF 用头相关传递函数模拟双耳方位感，更真实但更贵；equalpower 只按左右声道分配音量，更省 CPU。</p></div>' +
        '<div class="card"><div class="card-tag">FFT</div><h4>Fast Fourier Transform（快速傅里叶变换）</h4><p>把时域波形快速转成频域频谱的算法；<code>ConvolverNode</code> 用它加速卷积，本章的频谱演示也用它。</p></div>' +
        '<div class="card"><div class="card-tag">BPM / MIDI</div><h4>每分钟节拍数 / 数字乐器音高</h4><p>BPM 描述音乐速度；MIDI 音高编号 69 对应 A4 = 440 Hz，每差 12 个半音频率翻倍。</p></div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>粒子 = 状态 + 半隐式欧拉积分 + 按年龄计算外观；阻力用 <code>1 &minus; e<sup>&minus;drag·&Delta;t</sup></code> 做到帧率无关；alpha 混合需要从远到近排序，additive 不需要。</li>' +
        '<li>固定容量池避免运行时分配：空闲栈（不覆盖、满了丢弃）适合 <code>ParticlePool</code>；环形缓冲（覆盖最旧、永不失败）适合碎片/弹壳/贴花。</li>' +
        '<li>Saltline 的粒子池是 SoA 类型化数组，每帧写进扁平三角形列表（6 顶点/粒子，stride 16），通过响应式 <code>SignalRef</code> 交给 <code>EffectsMaterial</code>；6 个池共 5 次 draw call。</li>' +
        '<li>图集把多帧打包进一张纹理，UV 由帧号算出；三张图集（lit/add/decal）全部程序化生成。</li>' +
        '<li>程序化音频 = 采样 + 振荡器/噪声 + 包络 + 双二阶滤波 + 模态合成 + 饱和 + 卷积混响；Saltline 用 <code>function*</code> 分帧渲染，按 <code>SoundDef</code> 归一化并缓存变体。</li>' +
        '<li>WebAudio 图：5 条总线 → lowpass/pauseGain → master → 压缩/软限幅 → 扬声器；world/near/music 有混响发送，室内/室外用两条卷积路径按 <code>interior</code> 混合。</li>' +
        '<li>声部池按空闲 → 同名上限 → 优先级抢占选择声部；<code>PannerNode</code> 用 inverse 距离模型，敌人追踪用 HRTF 循环。</li>' +
        '<li>音乐是 5 个循环层按战斗强度用 smoothstep 混合；混响 IR 由早期抽头 + 衰减噪声尾程序化生成。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      initPoolDemo(root);
      initSynthDemo(root);
      initGraphDemo(root);
      initAtlasDemo(root);
      initVoiceDemo(root);
      initMusicDemo(root);
      initReverbDemo(root);
      initFilterDemo(root);
    },
  });
})();
