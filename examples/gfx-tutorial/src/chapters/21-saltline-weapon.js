/**
 * Chapter 21 — Saltline weapon & first-person view model.
 *
 * Standards-first walkthrough of the PAC-9 view model in examples/saltline:
 * camera-space rendering and FOV separation, procedural rifle geometry,
 * spring-damper recoil, layered procedural animation, the rig state machine,
 * hands, markings, reflex lens and muzzle flash.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  // ---------------------------------------------------------------------------
  // Small math helpers (mirroring examples/saltline/src/tools/math.ts and src/rifle/rig.ts)
  // ---------------------------------------------------------------------------

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function saturate(v) { return clamp(v, 0, 1); }
  function damp(cur, target, lambda, dt) { return target + (cur - target) * Math.exp(-lambda * dt); }
  function smoother(i) {
    i = saturate(i);
    return i * i * i * (i * (6 * i - 15) + 10);
  }
  function makeSpring(k, c) { return { x: 0, v: 0, k: k, c: c }; }
  function stepSpring(s, target, dt) {
    var n = dt > 0.012 ? Math.ceil(dt / 0.008) : 1;
    var h = dt / n;
    for (var i = 0; i < n; i++) {
      s.v += ((target - s.x) * s.k - s.v * s.c) * h;
      s.x += s.v * h;
    }
    return s.x;
  }
  function springResponse(zeta, t) {
    var w0 = 1;
    if (zeta < 0.999) {
      var wd = w0 * Math.sqrt(1 - zeta * zeta);
      return Math.exp(-zeta * w0 * t) * Math.sin(wd * t) / wd;
    }
    if (zeta <= 1.001) return t * Math.exp(-w0 * t);
    var s = Math.sqrt(zeta * zeta - 1);
    return (Math.exp(-(zeta - s) * w0 * t) - Math.exp(-(zeta + s) * w0 * t)) / (2 * w0 * s);
  }

  // ---------------------------------------------------------------------------
  // SVG diagrams
  // ---------------------------------------------------------------------------

  function buildFovSvg() {
    var s = Math.tan((74 * Math.PI) / 360) / Math.tan((54 * Math.PI) / 360);
    var eyeX = 42, eyeY = 128, screenX = 188, dx = screenX - eyeX;
    var worldHalf = Math.tan((74 * Math.PI) / 360) * dx;
    var viewHalf = Math.tan((54 * Math.PI) / 360) * dx;
    return (
      '<svg viewBox="0 0 600 240" width="100%" role="img" aria-label="视图模型 FOV 分离示意">' +
      '<defs>' +
      '<marker id="ch21-fov-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/>' +
      '</marker>' +
      '</defs>' +
      '<g font-family="ui-monospace, Menlo, monospace">' +
      '<text x="16" y="22" fill="#e8eefb" font-size="13">相机空间：两个 FOV</text>' +
      '<circle cx="' + eyeX + '" cy="' + eyeY + '" r="7" fill="rgba(76,201,240,0.25)" stroke="#4cc9f0" stroke-width="1.5"/>' +
      '<text x="' + eyeX + '" y="' + (eyeY + 24) + '" fill="#93a4c3" font-size="11" text-anchor="middle">eye</text>' +
      '<line x1="' + eyeX + '" y1="' + eyeY + '" x2="' + screenX + '" y2="' + (eyeY - worldHalf).toFixed(1) + '" stroke="#4cc9f0" stroke-width="1.5" stroke-opacity="0.8"/>' +
      '<line x1="' + eyeX + '" y1="' + eyeY + '" x2="' + screenX + '" y2="' + (eyeY + worldHalf).toFixed(1) + '" stroke="#4cc9f0" stroke-width="1.5" stroke-opacity="0.8"/>' +
      '<line x1="' + eyeX + '" y1="' + eyeY + '" x2="' + screenX + '" y2="' + (eyeY - viewHalf).toFixed(1) + '" stroke="#ffb703" stroke-width="1.5" stroke-dasharray="5 4"/>' +
      '<line x1="' + eyeX + '" y1="' + eyeY + '" x2="' + screenX + '" y2="' + (eyeY + viewHalf).toFixed(1) + '" stroke="#ffb703" stroke-width="1.5" stroke-dasharray="5 4"/>' +
      '<line x1="' + screenX + '" y1="14" x2="' + screenX + '" y2="236" stroke="#2a3f6b" stroke-width="2"/>' +
      '<text x="' + screenX + '" y="12" fill="#93a4c3" font-size="11" text-anchor="middle">屏幕平面</text>' +
      '<rect x="104" y="112" width="58" height="32" rx="5" fill="rgba(124,92,255,0.18)" stroke="#7c5cff" stroke-width="1.5"/>' +
      '<text x="133" y="132" fill="#c9b8ff" font-size="11" text-anchor="middle">武器</text>' +
      '<text x="198" y="46" fill="#4cc9f0" font-size="12">世界 FOV 74°</text>' +
      '<text x="198" y="90" fill="#ffb703" font-size="12">视图 FOV 54°</text>' +
      '<rect x="318" y="30" width="126" height="180" rx="8" fill="rgba(10,16,32,0.6)" stroke="#1e2f52"/>' +
      '<text x="381" y="50" fill="#e8eefb" font-size="12" text-anchor="middle">世界相机投影</text>' +
      '<rect x="352" y="112" width="58" height="32" rx="5" fill="rgba(124,92,255,0.18)" stroke="#7c5cff" stroke-width="1.5"/>' +
      '<text x="381" y="132" fill="#c9b8ff" font-size="11" text-anchor="middle">武器</text>' +
      '<rect x="462" y="30" width="126" height="180" rx="8" fill="rgba(10,16,32,0.6)" stroke="#1e2f52"/>' +
      '<text x="525" y="50" fill="#e8eefb" font-size="12" text-anchor="middle">视图相机投影</text>' +
      '<rect x="480" y="96" width="90" height="50" rx="7" fill="rgba(124,92,255,0.18)" stroke="#7c5cff" stroke-width="1.5"/>' +
      '<text x="525" y="126" fill="#c9b8ff" font-size="12" text-anchor="middle">武器 ×' + s.toFixed(2) + '</text>' +
      '<line x1="446" y1="120" x2="458" y2="120" stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch21-fov-arrow)"/>' +
      '<text x="318" y="232" fill="#93a4c3" font-size="11.5">s = tan(74°/2) / tan(54°/2) ≈ ' + s.toFixed(3) + '</text>' +
      '</g>' +
      '</svg>'
    );
  }

  function buildRifleSvg() {
    var scale = 300;
    var cx = 280;
    var cy = 140;
    function X(z) { return cx + (-z) * scale; }
    function Y(y) { return cy - y * scale; }
    function pts(list, ex, ey) {
      return list.map(function (p) {
        return (X(p[0]) + ex).toFixed(1) + ',' + (Y(p[1]) + ey).toFixed(1);
      }).join(' ');
    }
    function rect(z0, z1, y0, y1, ex, ey, fill, stroke, rx) {
      var x = X(z1) + ex;
      var y = Y(y1) + ey;
      var w = X(z0) - X(z1);
      var h = Y(y0) - Y(y1);
      return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) +
        '" height="' + h.toFixed(1) + '" rx="' + (rx || 2) + '" fill="' + fill +
        '" stroke="' + stroke + '" stroke-width="1.2"/>';
    }
    function label(text, tx, ty, px, py, anchor) {
      return (
        '<line x1="' + tx + '" y1="' + ty + '" x2="' + px.toFixed(1) + '" y2="' + py.toFixed(1) +
        '" stroke="#2a3f6b" stroke-width="1" stroke-dasharray="3 3"/>' +
        '<text x="' + tx + '" y="' + ty + '" fill="#93a4c3" font-size="12.5" text-anchor="' + anchor + '">' + text + '</text>'
      );
    }

    var magPts = [];
    var i, Xv, D;
    for (i = 0; i <= 12; i++) {
      Xv = -0.004 + (0.212 + 0.004) * i / 12;
      D = 1.5 * Math.pow(Math.max(0, Xv - 0.07), 2);
      magPts.push([-0.0665 - D + 0.0298, -0.02 - Xv]);
    }
    for (i = 12; i >= 0; i--) {
      Xv = -0.004 + (0.212 + 0.004) * i / 12;
      D = 1.5 * Math.pow(Math.max(0, Xv - 0.07), 2);
      magPts.push([-0.0665 - D - 0.0298, -0.02 - Xv]);
    }

    var stockPts = [
      [0.146, 0.024], [0.3, 0.024], [0.331, 0.014], [0.334, -0.086],
      [0.318, -0.101], [0.29, -0.096], [0.232, -0.04], [0.146, -0.024],
    ];
    var gripPts = [
      [-0.033, -0.056], [-0.033, -0.093], [-0.024, -0.1005],
      [0.031, -0.1005], [0.041, -0.09], [0.041, -0.06],
    ];

    var svg = [];
    svg.push('<svg viewBox="0 0 560 280" width="100%" role="img" aria-label="PAC-9 程序化部件爆炸视图">');
    svg.push('<g font-family="ui-monospace, Menlo, monospace">');
    // Stock
    svg.push('<polygon points="' + pts(stockPts, -14, 16) + '" fill="rgba(30,47,82,0.85)" stroke="#7c5cff" stroke-width="1.2"/>');
    // Receiver
    svg.push(rect(-0.1, 0.1, -0.02, 0.034, 0, 0, 'rgba(58,74,102,0.9)', '#93a4c3', 3));
    // Trigger guard
    svg.push('<path d="M ' + (X(-0.02)).toFixed(1) + ' ' + (Y(-0.02)).toFixed(1) +
      ' Q ' + (X(0.005)).toFixed(1) + ' ' + (Y(-0.075)).toFixed(1) + ' ' + (X(0.03)).toFixed(1) + ' ' + (Y(-0.02)).toFixed(1) +
      '" fill="none" stroke="#93a4c3" stroke-width="1.5"/>');
    // Rail
    svg.push(rect(-0.397, 0.096, 0.0398, 0.0435, 0, -26, 'rgba(42,63,107,0.9)', '#4cc9f0', 1));
    for (i = 0; i < 20; i++) {
      var rz = -0.39 + i * 0.024;
      svg.push('<line x1="' + (X(rz)).toFixed(1) + '" y1="' + (Y(0.0435) - 26).toFixed(1) +
        '" x2="' + (X(rz)).toFixed(1) + '" y2="' + (Y(0.0398) - 26).toFixed(1) +
        '" stroke="#4cc9f0" stroke-width="1" stroke-opacity="0.6"/>');
    }
    // Sight base + housing
    svg.push(rect(0.001, 0.041, 0.0435, 0.0527, 0, -48, 'rgba(42,63,107,0.9)', '#4cc9f0', 2));
    svg.push(rect(-0.034, -0.008, 0.0525, 0.0842, 0, -48, 'rgba(42,63,107,0.9)', '#4cc9f0', 3));
    // Lens
    svg.push('<rect x="' + (X(-0.0285) - 4).toFixed(1) + '" y="' + (Y(0.081) - 64).toFixed(1) +
      '" width="8" height="' + ((0.081 - 0.057) * scale).toFixed(1) +
      '" rx="2" fill="rgba(255,107,107,0.55)" stroke="#ff6b6b" stroke-width="1"/>');
    // Bolt
    svg.push(rect(-0.06, 0.058, -0.0124, 0.0124, 0, -14, 'rgba(90,107,138,0.95)', '#e8eefb', 3));
    svg.push('<circle cx="' + (X(-0.078)).toFixed(1) + '" cy="' + (Y(0.007) - 14).toFixed(1) +
      '" r="4" fill="#e8eefb" stroke="#93a4c3" stroke-width="1"/>');
    // Handguard
    svg.push(rect(-0.398, -0.101, -0.021, 0.021, 0, 24, 'rgba(42,63,107,0.9)', '#4cc9f0', 5));
    for (i = 0; i < 6; i++) {
      var hz = -0.37 + i * 0.045;
      svg.push('<rect x="' + (X(hz) - 5).toFixed(1) + '" y="' + (Y(0.008) + 24).toFixed(1) +
        '" width="10" height="' + (0.016 * scale).toFixed(1) + '" rx="3" fill="rgba(10,16,32,0.55)"/>');
    }
    // Barrel
    svg.push(rect(-0.461, -0.095, -0.0115, 0.0115, 0, 40, 'rgba(90,107,138,0.95)', '#93a4c3', 2));
    // Muzzle brake
    svg.push(rect(-0.5305, -0.459, -0.0116, 0.0116, 0, 54, 'rgba(58,74,102,0.95)', '#93a4c3', 2));
    for (i = 0; i < 3; i++) {
      var mz = -0.515 + i * 0.018;
      svg.push('<line x1="' + (X(mz)).toFixed(1) + '" y1="' + (Y(0.0116) + 54).toFixed(1) +
        '" x2="' + (X(mz)).toFixed(1) + '" y2="' + (Y(-0.0116) + 54).toFixed(1) +
        '" stroke="#0a1020" stroke-width="2"/>');
    }
    // Grip
    svg.push('<polygon points="' + pts(gripPts, 0, 30) + '" fill="rgba(30,47,82,0.9)" stroke="#7c5cff" stroke-width="1.2"/>');
    // Magazine
    svg.push('<polygon points="' + pts(magPts, 0, 42) + '" fill="rgba(107,90,58,0.85)" stroke="#ffb703" stroke-width="1.2"/>');
    // Hands
    svg.push('<ellipse cx="' + (X(0.073) + 8).toFixed(1) + '" cy="' + (Y(-0.1) + 58).toFixed(1) +
      '" rx="14" ry="10" fill="rgba(138,106,74,0.55)" stroke="#ffb703" stroke-width="1.2"/>');
    svg.push('<ellipse cx="' + (X(-0.255)).toFixed(1) + '" cy="' + (Y(0) + 64).toFixed(1) +
      '" rx="14" ry="10" fill="rgba(138,106,74,0.55)" stroke="#ffb703" stroke-width="1.2"/>');
    // Labels
    svg.push(label('枪托', 100, 185, X(0.24) - 14, Y(-0.04) + 16, 'end'));
    svg.push(label('机匣', 240, 90, X(0), Y(0.007), 'end'));
    svg.push(label('导轨', 350, 60, X(-0.15), Y(0.0416) - 26, 'start'));
    svg.push(label('瞄具', 400, 40, X(-0.02), Y(0.068) - 48, 'start'));
    svg.push(label('镜片', 480, 60, X(-0.0285), Y(0.069) - 64, 'start'));
    svg.push(label('护木', 420, 170, X(-0.25), Y(0) + 24, 'start'));
    svg.push(label('枪管', 480, 195, X(-0.28), Y(0) + 40, 'start'));
    svg.push(label('制退器', 520, 225, X(-0.495), Y(0) + 54, 'start'));
    svg.push(label('弹匣', 330, 262, X(-0.08), Y(-0.12) + 42, 'start'));
    svg.push(label('握把', 200, 240, X(0.004), Y(-0.078) + 30, 'end'));
    svg.push(label('枪机', 180, 115, X(0), Y(0.01) - 14, 'end'));
    svg.push(label('双手', 120, 230, X(0.073) + 8, Y(-0.1) + 58, 'end'));
    // Axis hint
    svg.push('<text x="16" y="268" fill="#6b7c9c" font-size="11">前向 -Z → 右 · +Y ↑ · 单位：米</text>');
    svg.push('</g></svg>');
    return svg.join('');
  }

  function buildSpringSvg() {
    var colors = ['#ff6b6b', '#4cc9f0', '#3ddc97', '#ffb703'];
    var zetas = [0.3, 0.65, 1.0, 1.5];
    var gx = 330, gy = 40, gw = 250, gh = 160;
    var tMax = 1.5, yMax = 0.8;
    function px(t) { return gx + (t / tMax) * gw; }
    function py(v) { return gy + gh - (v / yMax) * gh; }
    var paths = zetas.map(function (z, idx) {
      var d = '';
      for (var i = 0; i <= 120; i++) {
        var t = (i / 120) * tMax;
        var v = springResponse(z, t);
        d += (i === 0 ? 'M ' : ' L ') + px(t).toFixed(1) + ' ' + py(v).toFixed(1);
      }
      return '<path d="' + d + '" fill="none" stroke="' + colors[idx] + '" stroke-width="1.8"/>';
    }).join('');
    var legend = zetas.map(function (z, idx) {
      return '<line x1="' + (gx + 8 + idx * 62) + '" y1="' + (gy - 12) + '" x2="' + (gx + 24 + idx * 62) +
        '" y2="' + (gy - 12) + '" stroke="' + colors[idx] + '" stroke-width="2"/>' +
        '<text x="' + (gx + 28 + idx * 62) + '" y="' + (gy - 8) + '" fill="#93a4c3" font-size="11">ζ=' + z + '</text>';
    }).join('');
    return (
      '<svg viewBox="0 0 600 240" width="100%" role="img" aria-label="弹簧-阻尼模型与单位冲量响应">' +
      '<g font-family="ui-monospace, Menlo, monospace">' +
      '<text x="16" y="22" fill="#e8eefb" font-size="13">质量-弹簧-阻尼（m = 1）</text>' +
      // wall
      '<line x1="30" y1="42" x2="30" y2="132" stroke="#93a4c3" stroke-width="3"/>' +
      // spring zigzag
      '<polyline points="30,70 42,70 48,58 58,82 68,58 78,82 88,58 98,82 108,58 118,82 128,70 150,70" fill="none" stroke="#4cc9f0" stroke-width="1.8"/>' +
      // damper
      '<line x1="30" y1="108" x2="60" y2="108" stroke="#ffb703" stroke-width="1.8"/>' +
      '<rect x="60" y="98" width="34" height="20" rx="3" fill="none" stroke="#ffb703" stroke-width="1.8"/>' +
      '<line x1="94" y1="108" x2="150" y2="108" stroke="#ffb703" stroke-width="1.8"/>' +
      '<line x1="150" y1="98" x2="150" y2="118" stroke="#ffb703" stroke-width="2"/>' +
      // mass
      '<rect x="150" y="52" width="52" height="76" rx="6" fill="rgba(124,92,255,0.18)" stroke="#7c5cff" stroke-width="1.8"/>' +
      '<text x="176" y="96" fill="#c9b8ff" font-size="12" text-anchor="middle">m</text>' +
      // target line
      '<line x1="150" y1="40" x2="150" y2="136" stroke="#3ddc97" stroke-width="1" stroke-dasharray="4 4"/>' +
      '<text x="150" y="150" fill="#3ddc97" font-size="11" text-anchor="middle">target 0</text>' +
      // displacement arrow
      '<line x1="202" y1="90" x2="238" y2="90" stroke="#4cc9f0" stroke-width="1.5"/>' +
      '<text x="244" y="94" fill="#4cc9f0" font-size="12">x</text>' +
      '<text x="84" y="52" fill="#4cc9f0" font-size="12">k</text>' +
      '<text x="84" y="132" fill="#ffb703" font-size="12">c</text>' +
      // graph
      '<rect x="' + gx + '" y="' + gy + '" width="' + gw + '" height="' + gh + '" fill="rgba(10,16,32,0.5)" stroke="#1e2f52"/>' +
      '<line x1="' + gx + '" y1="' + (gy + gh) + '" x2="' + (gx + gw) + '" y2="' + (gy + gh) + '" stroke="#93a4c3" stroke-width="1"/>' +
      '<line x1="' + gx + '" y1="' + gy + '" x2="' + gx + '" y2="' + (gy + gh) + '" stroke="#93a4c3" stroke-width="1"/>' +
      '<line x1="' + gx + '" y1="' + py(0) + '" x2="' + (gx + gw) + '" y2="' + py(0) + '" stroke="#2a3f6b" stroke-width="1" stroke-dasharray="3 3"/>' +
      paths +
      legend +
      '<text x="' + (gx + gw / 2) + '" y="' + (gy + gh + 18) + '" fill="#93a4c3" font-size="11" text-anchor="middle">t (s)</text>' +
      '<text x="' + (gx - 8) + '" y="' + (gy + 10) + '" fill="#93a4c3" font-size="11" text-anchor="end">x(t)</text>' +
      '<text x="' + (gx + gw) + '" y="' + (gy + gh + 18) + '" fill="#6b7c9c" font-size="11" text-anchor="end">1.5s</text>' +
      '</g></svg>'
    );
  }

  function buildLayersSvg() {
    var col1 = [
      ['基础姿态', 'HIP_POSE/ADS_POSE · lerp'],
      ['冲刺', 'SPRINT_POSE · sprintT'],
      ['换弹 / 拉栓', 'RELOAD_POSE · reloadW / rackW'],
      ['行走摆动', 'sin(bobPhase)·sin(2·bobPhase)'],
      ['视角惯性', 'swayYaw / swayPitch 弹簧'],
    ];
    var col2 = [
      ['后坐力', 'kickZ/Pitch/Yaw/Roll 弹簧'],
      ['跳跃 / 落地', 'jumpYaw/jumpPitch 弹簧'],
      ['待机呼吸', 'sin(t · ω) · idleScale'],
      ['检视', 'inspectTilt/Turn/Lift'],
    ];
    function box(x, y, w, title, sub) {
      return (
        '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="34" rx="7" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/>' +
        '<text x="' + (x + 10) + '" y="' + (y + 14) + '" fill="#e8eefb" font-size="12">' + title + '</text>' +
        '<text x="' + (x + 10) + '" y="' + (y + 27) + '" fill="#93a4c3" font-size="10">' + sub + '</text>'
      );
    }
    var out = [];
    out.push('<svg viewBox="0 0 600 260" width="100%" role="img" aria-label="程序化动画层叠加">');
    out.push('<defs><marker id="ch21-layer-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker></defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');
    out.push('<text x="16" y="18" fill="#e8eefb" font-size="13">程序化动画层：每层输出偏移，最后相加</text>');
    col1.forEach(function (b, i) { out.push(box(16, 30 + i * 44, 180, b[0], b[1])); });
    col2.forEach(function (b, i) { out.push(box(212, 30 + i * 44, 180, b[0], b[1])); });
    // sum node
    out.push('<circle cx="440" cy="130" r="24" fill="rgba(76,201,240,0.12)" stroke="#4cc9f0" stroke-width="1.8"/>');
    out.push('<text x="440" y="137" fill="#4cc9f0" font-size="22" text-anchor="middle">+</text>');
    // arrows to sum: the first column routes below the second column
    out.push('<path d="M 106,240 L 106,250 L 440,250 L 440,158" fill="none" stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch21-layer-arrow)"/>');
    out.push('<line x1="392" y1="130" x2="412" y2="130" stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch21-layer-arrow)"/>');
    // root box
    out.push('<rect x="474" y="98" width="112" height="64" rx="8" fill="rgba(124,92,255,0.14)" stroke="#7c5cff" stroke-width="1.5"/>');
    out.push('<text x="530" y="120" fill="#e8eefb" font-size="12" text-anchor="middle">root</text>');
    out.push('<text x="530" y="136" fill="#c9b8ff" font-size="10.5" text-anchor="middle">{x,y,z,</text>');
    out.push('<text x="530" y="150" fill="#c9b8ff" font-size="10.5" text-anchor="middle">rx,ry,rz}</text>');
    out.push('<line x1="464" y1="130" x2="470" y2="130" stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch21-layer-arrow)"/>');
    out.push('</g></svg>');
    return out.join('');
  }

  function buildStateSvg() {
    function state(x, y, w, label, color) {
      return (
        '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="42" rx="10" fill="rgba(19,32,60,0.9)" stroke="' + color + '" stroke-width="1.5"/>' +
        '<text x="' + (x + w / 2) + '" y="' + (y + 26) + '" fill="#e8eefb" font-size="12" text-anchor="middle">' + label + '</text>'
      );
    }
    return (
      '<svg viewBox="0 0 600 270" width="100%" role="img" aria-label="武器 Rig 状态机">' +
      '<defs>' +
      '<marker id="ch21-state-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
      '<marker id="ch21-state-arrow-w" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
      '<marker id="ch21-state-arrow-p" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c5cff"/></marker>' +
      '</defs>' +
      '<g font-family="ui-monospace, Menlo, monospace">' +
      '<text x="16" y="20" fill="#e8eefb" font-size="13">rig.state：优先级 reloading &gt; inspect &gt; sprinting &gt; firing &gt; idle</text>' +
      state(30, 96, 90, 'idle', '#3ddc97') +
      state(180, 30, 100, 'firing', '#ff6b6b') +
      state(180, 160, 110, 'sprinting', '#4cc9f0') +
      state(360, 96, 110, 'reloading', '#ffb703') +
      state(360, 180, 100, 'inspect', '#7c5cff') +
      // idle <-> firing
      '<line x1="120" y1="108" x2="176" y2="58" stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch21-state-arrow)"/>' +
      '<text x="114" y="80" fill="#93a4c3" font-size="10.5" text-anchor="end">fire &amp;&amp; canFire</text>' +
      '<line x1="176" y1="66" x2="120" y2="116" stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch21-state-arrow)"/>' +
      '<text x="180" y="100" fill="#93a4c3" font-size="10.5">t - lastShot ≥ 0.14</text>' +
      // idle <-> sprinting
      '<line x1="120" y1="126" x2="176" y2="176" stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch21-state-arrow)"/>' +
      '<text x="114" y="172" fill="#93a4c3" font-size="10.5" text-anchor="end">sprintT &gt; 0.5</text>' +
      '<line x1="176" y1="186" x2="120" y2="136" stroke="#4cc9f0" stroke-width="1.5" marker-end="url(#ch21-state-arrow)"/>' +
      '<text x="178" y="202" fill="#93a4c3" font-size="10.5" text-anchor="end">sprintT ≤ 0.5</text>' +
      // idle <-> reloading
      '<line x1="120" y1="118" x2="356" y2="118" stroke="#ffb703" stroke-width="1.5" marker-end="url(#ch21-state-arrow-w)"/>' +
      '<text x="210" y="112" fill="#ffb703" font-size="10.5">reloadNow()</text>' +
      '<line x1="356" y1="132" x2="120" y2="132" stroke="#ffb703" stroke-width="1.5" marker-end="url(#ch21-state-arrow-w)"/>' +
      '<text x="210" y="146" fill="#ffb703" font-size="10.5">t ≥ T (2.1 / 2.72)</text>' +
      // idle <-> inspect (routed below the sprinting box)
      '<path d="M 75,138 L 75,232 L 390,232 L 390,226" fill="none" stroke="#7c5cff" stroke-width="1.5" marker-end="url(#ch21-state-arrow-p)"/>' +
      '<text x="250" y="226" fill="#c9b8ff" font-size="10.5" text-anchor="middle">idleT &gt; 24s</text>' +
      '<path d="M 430,222 L 430,246 L 20,246 L 20,130 L 26,130" fill="none" stroke="#7c5cff" stroke-width="1.5" stroke-dasharray="4 3" marker-end="url(#ch21-state-arrow-p)"/>' +
      '<text x="250" y="262" fill="#c9b8ff" font-size="10.5" text-anchor="middle">inspect t &gt; 3.5s</text>' +
      '</g></svg>'
    );
  }

  function buildRenderStackSvg() {
    var layers = [
      ['不透明部件', 'ano / gun / poly / plain / bolt / mag / round + hands', 'depth test + write · cull back · blend off', '#4cc9f0'],
      ['贴花 markings', '1024×512 canvas atlas · 23 个 DECALS 四边形', 'blend normal · depthWrite false · cull none · alpha discard', '#3ddc97'],
      ['反射镜片 lens', '窗口多边形三角化 · 程序化准星 + 菲涅尔反射', 'blend normal · depthWrite false · cull none', '#ff6b6b'],
      ['枪口焰 flash', '5 种四边形类型：星芒 / 喷流 / 侧喷 / 核心 / 余热', 'blend additive · depthWrite false · cull none', '#ffb703'],
    ];
    var out = [];
    out.push('<svg viewBox="0 0 600 240" width="100%" role="img" aria-label="武器渲染栈与枪口焰四边形类型">');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');
    out.push('<text x="16" y="20" fill="#e8eefb" font-size="13">武器渲染顺序（同一 Pass，按材质状态）</text>');
    layers.forEach(function (l, i) {
      var y = 32 + i * 50;
      out.push('<rect x="16" y="' + y + '" width="340" height="44" rx="7" fill="rgba(19,32,60,0.85)" stroke="' + l[3] + '" stroke-width="1.2"/>');
      out.push('<text x="26" y="' + (y + 15) + '" fill="#e8eefb" font-size="12">' + l[0] + '</text>');
      out.push('<text x="26" y="' + (y + 28) + '" fill="#93a4c3" font-size="10">' + l[1] + '</text>');
      out.push('<text x="26" y="' + (y + 40) + '" fill="' + l[3] + '" font-size="8.5">' + l[2] + '</text>');
      if (i < layers.length - 1) {
        out.push('<line x1="186" y1="' + (y + 44) + '" x2="186" y2="' + (y + 49) + '" stroke="#4cc9f0" stroke-width="1.2"/>');
      }
    });
    // Flash quad types on the right
    out.push('<text x="380" y="20" fill="#e8eefb" font-size="12">枪口焰 5 种四边形</text>');
    var types = [
      ['0 星芒', '#ffb703'], ['1 喷流', '#ff6b6b'], ['2 侧喷', '#4cc9f0'],
      ['3 核心', '#e8eefb'], ['4 余热', '#ff8a3d'],
    ];
    types.forEach(function (t, i) {
      var col = i % 2;
      var row = Math.floor(i / 2);
      var x = 380 + col * 100;
      var y = 34 + row * 62;
      out.push('<rect x="' + x + '" y="' + y + '" width="88" height="50" rx="7" fill="rgba(10,16,32,0.6)" stroke="#1e2f52"/>');
      out.push('<text x="' + (x + 44) + '" y="' + (y + 42) + '" fill="' + t[1] + '" font-size="11" text-anchor="middle">' + t[0] + '</text>');
      if (i === 0) {
        out.push('<path d="M ' + (x + 44) + ' ' + (y + 8) + ' L ' + (x + 50) + ' ' + (y + 20) + ' L ' + (x + 62) + ' ' + (y + 14) +
          ' L ' + (x + 52) + ' ' + (y + 24) + ' L ' + (x + 60) + ' ' + (y + 32) + ' L ' + (x + 44) + ' ' + (y + 26) +
          ' L ' + (x + 28) + ' ' + (y + 32) + ' L ' + (x + 36) + ' ' + (y + 24) + ' L ' + (x + 26) + ' ' + (y + 14) +
          ' L ' + (x + 38) + ' ' + (y + 20) + ' Z" fill="rgba(255,183,3,0.55)"/>');
      } else if (i === 1) {
        out.push('<path d="M ' + (x + 44) + ' ' + (y + 8) + ' L ' + (x + 52) + ' ' + (y + 30) + ' L ' + (x + 44) + ' ' + (y + 26) +
          ' L ' + (x + 36) + ' ' + (y + 30) + ' Z" fill="rgba(255,107,107,0.55)"/>');
      } else if (i === 2) {
        out.push('<path d="M ' + (x + 20) + ' ' + (y + 20) + ' L ' + (x + 44) + ' ' + (y + 16) + ' L ' + (x + 68) + ' ' + (y + 20) +
          ' L ' + (x + 44) + ' ' + (y + 24) + ' Z" fill="rgba(76,201,240,0.55)"/>');
      } else if (i === 3) {
        out.push('<circle cx="' + (x + 44) + '" cy="' + (y + 20) + '" r="10" fill="rgba(232,238,251,0.55)"/>');
      } else {
        out.push('<circle cx="' + (x + 44) + '" cy="' + (y + 20) + '" r="14" fill="rgba(255,138,61,0.35)"/>');
      }
    });
    out.push('</g></svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------------------
  // Shader sources for the muzzle flash (three backends)
  // ---------------------------------------------------------------------------

  // Real excerpt from examples/saltline/src/rifle/accessories.ts (FLASH_FRAGMENT).
  var FLASH_FRAG_GLSL3 = [
    '#version 300 es',
    'precision highp float;',
    'in vec2 vUv;',
    'in float vType;',
    'uniform float uSeed;',
    'uniform float uInt;',
    'uniform float uHeat;',
    'uniform float uJet;',
    'uniform float u_exposure;',
    'out vec4 fragColor;',
    'float h1(float n) { return fract(sin(n * 127.1 + uSeed * 311.7) * 43758.5453); }',
    'vec3 aces(vec3 x) {',
    '  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;',
    '  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);',
    '}',
    'void main() {',
    '  vec2 p = vUv * 2.0 - 1.0;',
    '  float r = length(p), a = atan(p.y, p.x);',
    '  float I = 0.0;',
    '  vec3 tintc = vec3(1.0, 0.50, 0.16);',
    '  if (vType < 0.5) {',
    '    float n1 = 3.0 + floor(h1(1.0) * 3.0), n2 = 5.0 + floor(h1(2.0) * 4.0);',
    '    float pet = pow(abs(cos(a * n1 * 0.5 + h1(3.0) * 6.283)), 5.0) * (0.55 + 0.45 * h1(4.0));',
    '    pet += pow(abs(cos(a * n2 * 0.5 + h1(5.0) * 6.283)), 14.0) * 0.55;',
    '    float reach = 0.35 + 0.65 * pet;',
    '    I = (0.25 + pet) * smoothstep(reach, reach * 0.15, r) * (0.75 + 0.25 * sin(r * 26.0 + h1(6.0) * 20.0));',
    '  } else if (vType < 1.5) {',
    '    float y = vUv.y, x = p.x * (1.0 + 0.5 * sin(y * 17.0 + h1(7.0) * 30.0) * y);',
    '    float wdt = mix(0.20, 0.75, smoothstep(0.0, 0.35, y)) * (1.0 - y * 0.75);',
    '    I = exp(-x * x / (wdt * wdt * 0.35)) * pow(1.0 - y, 1.4) * (0.7 + 0.3 * sin(y * 31.0 + h1(8.0) * 9.0)) * 0.9;',
    '  } else if (vType < 2.5) {',
    '    float u = abs(p.x), len = 0.55 + 0.45 * h1(9.0 + step(0.0, p.x));',
    '    float wv = p.y * (1.0 + u * 3.0) + 0.12 * sin(u * 14.0 + h1(10.0) * 20.0) * u;',
    '    I = exp(-wv * wv * 22.0) * smoothstep(len, 0.06, u) * smoothstep(0.02, 0.10, u) * 0.85 * uJet;',
    '  } else if (vType < 3.5) {',
    '    I = exp(-r * r * 5.0) * 2.4 * smoothstep(1.0, 0.6, r);',
    '    tintc = vec3(1.0, 0.82, 0.58);',
    '  } else {',
    '    vec3 col = vec3(1.0, 0.28, 0.06) * exp(-r * r * 4.0) * smoothstep(1.0, 0.5, r) * uHeat;',
    '    fragColor = vec4(col, 1.0);',
    '    return;',
    '  }',
    '  vec3 col = mix(tintc, vec3(1.0, 0.90, 0.70), clamp(I * I * 0.7, 0.0, 1.0)) * I * uInt;',
    '  fragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  var FLASH_FRAG_WGSL = [
    '// sceneWgsl(...) declares the custom slots inside MaterialUniforms and appends',
    '// the scene built-ins (u_viewProj, u_model, ...):',
    'struct MaterialUniforms {',
    '  uSeed: vec4<f32>,',
    '  uInt: vec4<f32>,',
    '  uHeat: vec4<f32>,',
    '  uJet: vec4<f32>,',
    '  u_exposure: vec4<f32>,',
    '  // ... scene built-ins injected by sceneWgsl()',
    '};',
    '@group(0) @binding(0) var<uniform> u: MaterialUniforms;',
    '',
    'struct FlashIn {',
    '  @location(0) a_position: vec3<f32>,',
    '  @location(1) a_uv: vec2<f32>,',
    '  @location(2) a_color: f32,',
    '};',
    '',
    'struct FlashOut {',
    '  @builtin(position) position: vec4<f32>,',
    '  @location(0) vUv: vec2<f32>,',
    '  @location(1) vType: f32,',
    '};',
    '',
    '@vertex fn vertexMain(input: FlashIn) -> FlashOut {',
    '  var out: FlashOut;',
    '  out.vUv = input.a_uv;',
    '  out.vType = input.a_color;',
    '  out.position = u.u_viewProj * u.u_model * vec4<f32>(input.a_position, 1.0);',
    '  return out;',
    '}',
    '',
    'struct FlashFsIn {',
    '  @location(0) vUv: vec2<f32>,',
    '  @location(1) vType: f32,',
    '};',
    '',
    'fn h1(n: f32) -> f32 {',
    '  return fract(sin(n * 127.1 + u.uSeed.x * 311.7) * 43758.5453);',
    '}',
    '',
    '// GLSL smoothstep is undefined when edge0 >= edge1; the original uses',
    '// reversed edges (reach > reach * 0.15), so use an explicit helper.',
    'fn sstep(a: f32, b: f32, x: f32) -> f32 {',
    '  let t = clamp((x - a) / (b - a), 0.0, 1.0);',
    '  return t * t * (3.0 - 2.0 * t);',
    '}',
    '',
    '@fragment fn fragmentMain(input: FlashFsIn) -> @location(0) vec4<f32> {',
    '  let p = input.vUv * 2.0 - vec2<f32>(1.0, 1.0);',
    '  let r = length(p);',
    '  let a = atan2(p.y, p.x);',
    '  var I = 0.0;',
    '  var tintc = vec3<f32>(1.0, 0.50, 0.16);',
    '  if (input.vType < 0.5) {',
    '    let n1 = 3.0 + floor(h1(1.0) * 3.0);',
    '    let n2 = 5.0 + floor(h1(2.0) * 4.0);',
    '    var pet = pow(abs(cos(a * n1 * 0.5 + h1(3.0) * 6.283)), 5.0) * (0.55 + 0.45 * h1(4.0));',
    '    pet = pet + pow(abs(cos(a * n2 * 0.5 + h1(5.0) * 6.283)), 14.0) * 0.55;',
    '    let reach = 0.35 + 0.65 * pet;',
    '    I = (0.25 + pet)',
    '      * sstep(reach, reach * 0.15, r)',
    '      * (0.75 + 0.25 * sin(r * 26.0 + h1(6.0) * 20.0));',
    '  } else if (input.vType < 1.5) {',
    '    let y = input.vUv.y;',
    '    let x = p.x * (1.0 + 0.5 * sin(y * 17.0 + h1(7.0) * 30.0) * y);',
    '    let wdt = mix(0.20, 0.75, smoothstep(0.0, 0.35, y)) * (1.0 - y * 0.75);',
    '    I = exp(-x * x / (wdt * wdt * 0.35))',
    '      * pow(1.0 - y, 1.4)',
    '      * (0.7 + 0.3 * sin(y * 31.0 + h1(8.0) * 9.0))',
    '      * 0.9;',
    '  } else if (input.vType < 2.5) {',
    '    let uu = abs(p.x);',
    '    let len = 0.55 + 0.45 * h1(9.0 + step(0.0, p.x));',
    '    let wv = p.y * (1.0 + uu * 3.0) + 0.12 * sin(uu * 14.0 + h1(10.0) * 20.0) * uu;',
    '    I = exp(-wv * wv * 22.0)',
    '      * sstep(len, 0.06, uu)',
    '      * sstep(0.02, 0.10, uu)',
    '      * 0.85',
    '      * u.uJet.x;',
    '  } else if (input.vType < 3.5) {',
    '    I = exp(-r * r * 5.0) * 2.4 * sstep(1.0, 0.6, r);',
    '    tintc = vec3<f32>(1.0, 0.82, 0.58);',
    '  } else {',
    '    let col = vec3<f32>(1.0, 0.28, 0.06)',
    '      * exp(-r * r * 4.0)',
    '      * sstep(1.0, 0.5, r)',
    '      * u.uHeat.x;',
    '    return vec4<f32>(col, 1.0);',
    '  }',
    '  let col = mix(tintc, vec3<f32>(1.0, 0.90, 0.70), clamp(I * I * 0.7, 0.0, 1.0)) * I * u.uInt.x;',
    '  return vec4<f32>(col, 1.0);',
    '}',
  ].join('\n');

  var FLASH_FRAG_GLSL1 = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'varying vec2 vUv;',
    'varying float vType;',
    'uniform float uSeed;',
    'uniform float uInt;',
    'uniform float uHeat;',
    'uniform float uJet;',
    'uniform float u_exposure;',
    'float h1(float n) { return fract(sin(n * 127.1 + uSeed * 311.7) * 43758.5453); }',
    'float sstep(float a, float b, float x) {',
    '  float t = clamp((x - a) / (b - a), 0.0, 1.0);',
    '  return t * t * (3.0 - 2.0 * t);',
    '}',
    'void main() {',
    '  vec2 p = vUv * 2.0 - 1.0;',
    '  float r = length(p), a = atan(p.y, p.x);',
    '  float I = 0.0;',
    '  vec3 tintc = vec3(1.0, 0.50, 0.16);',
    '  if (vType < 0.5) {',
    '    float n1 = 3.0 + floor(h1(1.0) * 3.0), n2 = 5.0 + floor(h1(2.0) * 4.0);',
    '    float pet = pow(abs(cos(a * n1 * 0.5 + h1(3.0) * 6.283)), 5.0) * (0.55 + 0.45 * h1(4.0));',
    '    pet += pow(abs(cos(a * n2 * 0.5 + h1(5.0) * 6.283)), 14.0) * 0.55;',
    '    float reach = 0.35 + 0.65 * pet;',
    '    I = (0.25 + pet) * sstep(reach, reach * 0.15, r) * (0.75 + 0.25 * sin(r * 26.0 + h1(6.0) * 20.0));',
    '  } else if (vType < 1.5) {',
    '    float y = vUv.y, x = p.x * (1.0 + 0.5 * sin(y * 17.0 + h1(7.0) * 30.0) * y);',
    '    float wdt = mix(0.20, 0.75, smoothstep(0.0, 0.35, y)) * (1.0 - y * 0.75);',
    '    I = exp(-x * x / (wdt * wdt * 0.35)) * pow(1.0 - y, 1.4) * (0.7 + 0.3 * sin(y * 31.0 + h1(8.0) * 9.0)) * 0.9;',
    '  } else if (vType < 2.5) {',
    '    float u = abs(p.x), len = 0.55 + 0.45 * h1(9.0 + step(0.0, p.x));',
    '    float wv = p.y * (1.0 + u * 3.0) + 0.12 * sin(u * 14.0 + h1(10.0) * 20.0) * u;',
    '    I = exp(-wv * wv * 22.0) * sstep(len, 0.06, u) * sstep(0.02, 0.10, u) * 0.85 * uJet;',
    '  } else if (vType < 3.5) {',
    '    I = exp(-r * r * 5.0) * 2.4 * sstep(1.0, 0.6, r);',
    '    tintc = vec3(1.0, 0.82, 0.58);',
    '  } else {',
    '    vec3 col = vec3(1.0, 0.28, 0.06) * exp(-r * r * 4.0) * sstep(1.0, 0.5, r) * uHeat;',
    '    gl_FragColor = vec4(col, 1.0);',
    '    return;',
    '  }',
    '  vec3 col = mix(tintc, vec3(1.0, 0.90, 0.70), clamp(I * I * 0.7, 0.0, 1.0)) * I * uInt;',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  var FLASH_VS_DEMO = [
    'attribute vec2 a_position;',
    'uniform float uType;',
    'varying vec2 vUv;',
    'varying float vType;',
    'void main() {',
    '  vUv = a_position * 0.5 + 0.5;',
    '  vType = uType;',
    '  gl_Position = vec4(a_position, 0.0, 1.0);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Chapter registration
  // ---------------------------------------------------------------------------

  T.registerChapter({
    id: 'saltline-weapon',
    num: '21',
    group: 'Saltline 实战',
    title: '武器与第一人称视图模型',
    subtitle: 'Saltline 的 PAC-9 不是模型文件，而是代码：程序化几何、弹簧后坐力、分层动画、状态机、手部与特效着色器。先讲行业标准与数学，再看 Saltline 的实现选择。',

    render: function () {
      var html = [];

      html.push(
        '<style>' +
        '@media (max-width: 640px) {' +
        '  #ch-saltline-weapon .diagram { padding: 8px; }' +
        '  #ch-saltline-weapon .formula { font-size: 11px; line-height: 1.7; }' +
        '}' +
        '</style>'
      );

      // ---- Intro ----
      html.push(
        '<div class="prose">' +
        '<p>Saltline 是一个用 Rasen（<code>@rasenjs/gfx</code> + <code>@rasenjs/reactive-signals</code> + <code>@rasenjs/dom</code>）写的程序化港口 FPS。它的武器系统没有导入任何 <code>.glb</code> / <code>.fbx</code>：<strong>枪的几何、手、贴花、镜片、枪口焰、动画和状态机全部由 TypeScript 代码生成</strong>。</p>' +
        '<p>本章按“<strong>行业标准概念与数学 → Saltline 的实现选择</strong>”的顺序展开。Saltline 只是这些技术的一种实现，不是规则本身；读完后你应当能把同样的思路迁移到任何引擎或渲染器。</p>' +
        '<div class="callout tip"><div class="callout-title">先认识几个词</div>' +
        '<p><strong>视图模型（view model）</strong>：第一人称游戏里“贴在镜头前”的枪和手，它跟着相机走，但通常单独控制大小和动画。<strong>FOV（Field of View，视场角）</strong>：镜头能看到的横向角度，越大越广、越小越“望远”。<strong>ADS（Aim Down Sights，开镜瞄准）</strong>：把枪抬到眼前、通过瞄具瞄准的状态；不开镜射击叫<strong>腰射（hip fire）</strong>。<strong>弹簧-阻尼（spring-damper）</strong>：像弹簧一样被拉回原位、又像减震器一样逐渐停下的运动模型，用来做后坐力和晃动。<strong>状态机（FSM）</strong>：把“现在在做什么”拆成几个互斥状态（待机、开火、换弹……），由条件触发切换。</p></div>' +
        '</div>' +
        '<div class="grid-3">' +
        '<div class="card"><div class="card-tag">src/rifle/pac9.ts</div><h4>PAC-9 程序化几何</h4><p><code>PAC9_SPEC</code> 尺寸表 + <code>buildPac9Parts()</code>：挤出、车削、倒角盒、管扫掠，按 7 个材质桶合并。</p></div>' +
        '<div class="card"><div class="card-tag">src/rifle/geometry.ts</div><h4>几何原语</h4><p><code>extrudeX/Z</code>、<code>latheGeometry</code>、<code>beveledBox</code>、<code>tubeGeometry</code>、<code>roundedCylinder</code>、<code>mergeGeos</code>、<code>applyWorldUV</code>。</p></div>' +
        '<div class="card"><div class="card-tag">src/rifle/rig.ts</div><h4>Rig 状态机与动画</h4><p>弹簧-阻尼、姿态层、ADS、冲刺、换弹关键帧、拉栓、扳机手指、枪口焰、后坐力与散布。</p></div>' +
        '<div class="card"><div class="card-tag">src/rifle/hands.ts</div><h4>程序化手套</h4><p><code>RingLoft</code> 环形放样、手指关节姿态、拇指、手掌、袖口；HDR 顶点色乘到反照率。</p></div>' +
        '<div class="card"><div class="card-tag">src/rifle/accessories.ts</div><h4>贴花 / 镜片 / 枪口焰</h4><p>Canvas 贴花图集、反射镜片片元着色器、5 种四边形类型的程序化枪口焰。</p></div>' +
        '<div class="card"><div class="card-tag">src/rifle/RifleView.tsx</div><h4>相机空间视图模型</h4><p>把武器挂在相机上，用 <code>tan(fov/2)/tan(viewFov/2)</code> 缩放 X/Y，模拟第二台窄 FOV 相机。</p></div>' +
        '</div>'
      );

      // ---- Section 1: view model & FOV ----
      html.push(
        '<div class="prose">' +
        '<h3>一、第一人称视图模型：相机空间与 FOV 分离</h3>' +
        '<p><strong>行业标准：</strong>第一人称游戏通常把武器当作<strong>视图模型（view model）</strong>单独处理：它挂在相机上、随相机一起移动，但用一套独立的渲染规则。常见做法有三种：</p>' +
        '<ul>' +
        '<li><strong>独立 FOV（Field of View，视场角）：</strong>世界用较宽的 FOV（如 74°），武器用较窄的 FOV（如 54°）。窄 FOV 让武器在屏幕边缘的透视畸变更小，看起来更“稳”。</li>' +
        '<li><strong>独立深度：</strong>很多引擎会清空深度缓冲或使用单独的深度范围再画武器，避免枪管插进墙里被裁掉。Saltline 没有做独立深度 Pass，而是把武器放在相机空间的近处、与场景共用深度缓冲；这是它的简化选择。</li>' +
        '<li><strong>独立光照 / 后处理：</strong>有些引擎让武器不受雾、景深或运动模糊影响，或使用单独的环境光。Saltline 让武器复用同一套表面材质与环境光，但贴花、镜片、枪焰使用自己的材质状态。</li>' +
        '</ul>' +
        '<p><strong>数学：</strong>相机看向 <code>-Z</code>，透视投影把相机空间点 <code>(x, y, z)</code> 映射到 NDC（Normalized Device Coordinates，归一化设备坐标：屏幕范围 [-1, 1]）：</p>' +
        '<div class="formula">' +
        '<span class="hl">透视投影</span>：x<sub>ndc</sub> = x / (-z &middot; tan(fov/2) &middot; aspect)，&nbsp; y<sub>ndc</sub> = y / (-z &middot; tan(fov/2))<br>' +
        '屏幕上的表观大小 &prop; 1 / tan(fov/2)：FOV 越窄，同样大小的物体在屏幕上越大。<br>' +
        '<span class="hl">FOV 分离</span>：想让世界相机（fov<sub>w</sub>）里的武器看起来像视图相机（fov<sub>v</sub>）拍的，只需在相机空间缩放 x、y：<br>' +
        's = tan(fov<sub>w</sub>/2) / tan(fov<sub>v</sub>/2)，&nbsp; x&prime; = s &middot; x，&nbsp; y&prime; = s &middot; y，&nbsp; z&prime; = z<br>' +
        '推导：x&prime; / (-z &middot; tan(fov<sub>w</sub>/2)) = x / (-z &middot; tan(fov<sub>v</sub>/2)) &rArr; x&prime; = x &middot; tan(fov<sub>w</sub>/2) / tan(fov<sub>v</sub>/2)<br>' +
        'Saltline：fov<sub>w</sub> = 74°，fov<sub>v</sub> = 54° &rArr; s = tan(37°) / tan(27°) &asymp; 0.7536 / 0.5095 &asymp; <span class="hl2">1.479</span>' +
        '</div>' +
        '<p><strong>Saltline 的实现：</strong><code>src/config.ts</code> 的 <code>PLAYER_DIMENSIONS</code> 定义 <code>fov: 74</code>、<code>viewFov: 54</code>。在 <code>src/rifle/RifleView.tsx</code> 里，<code>RifleView</code> 把武器组挂在相机位置与朝向上，并在最内层加一个只缩放 X/Y 的组：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是相机 FOV 和视图 FOV；第一步算出缩放比 <code>scale</code>；第二步把武器放进“相机位置 → 相机朝向 → 只缩放 X/Y”的嵌套组里。输出就是：世界相机用 74° 投影，但武器看起来像被 54° 相机拍到的一样大。</p>' +
        T.code(
          [
            'const scale = computed(() => {',
            '  void tick.value',
            '  return (',
            '    Math.tan((camera.fov * Math.PI) / 360) /',
            '    Math.tan((PLAYER_DIMENSIONS.viewFov * Math.PI) / 360)',
            '  )',
            '})',
            '// ... visible / camX / camY / camZ / camYaw / camPitch / camRoll',
            'return (',
            '  <group visible={visible} x={camX} y={camY} z={camZ} rotationY={camYaw}>',
            '    <group rotationX={camPitch}>',
            '      <group rotationZ={camRoll}>',
            '        <group scaleX={scale} scaleY={scale} scaleZ={1}>',
            '          <Rifle rig={rig} />',
            '        </group>',
            '      </group>',
            '    </group>',
            '  </group>',
            ')',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/RifleView.tsx', lines: '63-81 (trimmed)' }
        ) +
        '<p>注意相机四元数（quaternion，用 4 个数表示 3D 旋转，避免万向节死锁）是 <code>YXZ</code>（先 yaw、再 pitch、再 roll），而 gfx 的 <code>&lt;group&gt;</code> 按 <code>Rx&middot;Ry&middot;Rz</code> 组合，所以代码用三层嵌套组得到 <code>Ry&middot;Rx&middot;Rz</code>。缩放放在最内层，保证它作用在相机空间（<code>T&middot;R&middot;S</code>），而不是武器局部空间。</p>' +
        '<p>同一个缩放因子也用在 <code>src/rifle/rig.ts</code> 的 <code>toWorld()</code> 里：把枪口、抛壳口等武器局部坐标转成世界坐标时，先缩放 x/y，再乘相机四元数并加相机位置。这样枪口焰、曳光弹、弹壳的起点与屏幕上看到的枪口一致。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是武器局部坐标 <code>local</code>；先按武器根变换旋转、平移，再乘 FOV 缩放比，最后乘相机旋转并加上相机位置。输出是“屏幕上枪口所在的世界坐标”。</p>' +
        T.code(
          [
            'function toWorld(local: [number, number, number], out: Vec3): Vec3 {',
            '  const transform = root.value',
            '  const quat = new Quat().setFromEuler(transform.rx, transform.ry, transform.rz, \'YXZ\')',
            '  out.set(local[0], local[1], local[2]).applyQuaternion(quat).add(new Vec3(transform.x, transform.y, transform.z))',
            '  const cam = ctx.camera',
            '  if (cam && ctx.viewCamera) {',
            '    const fovScale =',
            '      Math.tan((cam.fov * Math.PI) / 360) / Math.tan((ctx.viewCamera.fov * Math.PI) / 360)',
            '    out.x *= fovScale',
            '    out.y *= fovScale',
            '    out.applyQuaternion(cam.quaternion).add(cam.position)',
            '  }',
            '  return out',
            '}',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '696-709' }
        ) +
        '</div>' +
        '<div class="diagram">' + buildFovSvg() +
        '<div class="diagram-caption">视图模型 FOV 分离：世界相机 74° 与视图相机 54°；在相机空间缩放 x/y 即可用世界相机复现视图相机的投影</div></div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>FOV 分离：缩放 x/y 模拟第二相机</h3><span class="demo-hint">Canvas2D · 世界网格 + 相机空间武器</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch21-fov-canvas"></canvas>' +
        '<div class="stage-caption"><span>世界网格用世界 FOV 投影；武器在相机空间按 s 缩放</span><span id="ch21-fov-caption">—</span></div></div>' +
        '<div class="controls" id="ch21-fov-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch21-fov-readout"></div>' +
        '</div>'
      );

      // ---- Section 2: procedural rifle geometry ----
      html.push(
        '<div class="prose">' +
        '<h3>二、程序化步枪几何：挤出、车削、倒角与合并</h3>' +
        '<p><strong>行业标准：</strong>程序化建模（procedural modeling）用少量参数化原语拼出复杂物体，常见原语有：</p>' +
        '<ul>' +
        '<li><strong>挤出（extrude）：</strong>把一个 2D 轮廓沿某个轴拉出厚度，适合机匣、护木、导轨、弹匣、枪托等有棱角的部件。</li>' +
        '<li><strong>车削 / 旋转体（lathe / revolve）：</strong>把一条 <code>(半径, 轴向)</code> 轮廓绕轴旋转，适合枪管、消焰器、枪机、旋钮等回转体。</li>' +
        '<li><strong>倒角盒（beveled box）：</strong>带倒角的盒子，倒角能在高光下形成一条亮边，避免“纸片感”。</li>' +
        '<li><strong>管扫掠（tube sweep）：</strong>沿 Catmull-Rom 样条扫掠圆截面，适合扳机护圈、线缆、弯曲的导气管。</li>' +
        '</ul>' +
        '<p>建模完成后，通常按<strong>材质</strong>把几何合并成少数几个网格，减少 draw call（一次绘制调用，CPU 通知 GPU 画一批三角形）。武器局部空间一般约定：<strong>前方 -Z、上方 +Y、右方 +X</strong>，单位是米。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>src/rifle/pac9.ts</code> 先用 <code>PAC9_SPEC</code> 集中定义关键尺寸，再在 <code>buildPac9Parts()</code> 里把每个部件推进 7 个材质桶：</p>' +
        '<p><strong>看懂这段代码：</strong>这是一张“尺寸表”。每个字段都是武器局部空间里的一个坐标或长度（米），后面的建模函数只读这张表，所以改一个数字就能整体调整枪的比例。</p>' +
        T.code(
          [
            'export const PAC9_SPEC = {',
            '  name: \'PAC-9 Longshore\',',
            '  muzzle: [0, 0, -0.531] as [number, number, number],',
            '  eject: [0.023, 0.004, -0.028] as [number, number, number],',
            '  sightY: 0.069,',
            '  lensF: 0.0285,',
            '  window: [',
            '    [-0.016, 0.057], [0.016, 0.057], [0.016, 0.0772],',
            '    [0.0122, 0.081], [-0.0122, 0.081], [-0.016, 0.0772],',
            '  ] as [number, number][],',
            '  magPos: [0, -0.02, -0.0665] as [number, number, number],',
            '  boltTravel: 0.062,',
            '  railTop: 0.0435,',
            '  grip: [0, -0.1, 0.073] as [number, number, number],',
            '  handguard: [0, 0, -0.255] as [number, number, number],',
            '  handguardR: 0.021,',
            '  handlePos: [-0.026, 0.007, -0.078] as [number, number, number],',
            '  squeeze: 0.86,',
            '}',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/pac9.ts', lines: '25-47 (trimmed)' }
        ) +
        T.code(
          [
            'export function buildPac9Parts(): Pac9Parts {',
            '  const anoParts: Geo[] = [] // anodized',
            '  const gunParts: Geo[] = [] // gunmetal / phosphate',
            '  const polyParts: Geo[] = [] // polymer',
            '  const boltParts: Geo[] = [] // bolt',
            '  const magParts: Geo[] = [] // magazine',
            '  const roundParts: Geo[] = [] // rounds',
            '  const plainParts: Geo[] = [] // matte / plain',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/pac9.ts', lines: '67-75' }
        ) +
        '<p>几个有代表性的部件：</p>' +
        '<ul>' +
        '<li><strong>护木：</strong>8 块挤出的弧形面板绕枪管轴旋转 <code>F &middot; &pi;/4</code>，每块面板上再用 <code>capsuleOutline</code> 挖出散热槽。</li>' +
        '<li><strong>导轨：</strong>49 个 <code>extrudeZ</code> 齿沿 Z 轴排列，形成皮卡汀尼导轨的轮廓。</li>' +
        '<li><strong>枪管 / 制退器：</strong><code>latheGeometry</code> 用一条 <code>(半径, 轴向)</code> 轮廓旋转 20 段；制退器上再叠 3 个环形槽。</li>' +
        '<li><strong>弹匣：</strong>用 <code>D(X) = 1.5 &middot; max(0, X - 0.07)&sup2;</code> 生成弯曲轮廓，<code>C(X) = 3 &middot; max(0, X - 0.07)</code> 给出每块肋条的倾斜角 <code>atan(C(X))</code>。</li>' +
        '<li><strong>握把收窄：</strong>最后一遍 <code>squeeze</code> 把所有 <code>z &gt; -0.1002</code> 且 <code>y &lt; 0.0341</code> 的顶点 x 乘以 0.86，让握把更窄。</li>' +
        '</ul>' +
        '<p><strong>看懂这段代码：</strong>输入是 8 块护木面板的编号 <code>F</code>；循环里先用 <code>capsuleOutline</code> 生成散热槽轮廓，再 <code>extrudeX</code> 挤出成几何体，最后把顶点绕枪管轴旋转 <code>F &middot; &pi;/4</code>。输出是围成一圈的 8 块护木。</p>' +
        T.code(
          [
            'for (let F = 0; F < 8; F++) {',
            '  const X: [number, number][][] = []',
            '  // ... build vent-slot outlines with capsuleOutline(...)',
            '  const panelGeo = extrudeX(E, b - A, b, 9e-4, X, colAno, bumpAno)',
            '  // rotateZ around the weapon axis',
            '  const cos = Math.cos((F * Math.PI) / 4)',
            '  const sin = Math.sin((F * Math.PI) / 4)',
            '  const v = panelGeo.vertices',
            '  for (let i = 0; i < v.length; i += 3) {',
            '    const px = v[i]',
            '    const py = v[i + 1]',
            '    v[i] = px * cos - py * sin',
            '    v[i + 1] = px * sin + py * cos',
            '  }',
            '  // ... rotate the panel normals by the same angle',
            '  anoParts.push(panelGeo)',
            '}',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/pac9.ts', lines: '301-342 (trimmed)' }
        ) +
        '<p><strong>看懂这段代码：</strong><code>latheGeometry</code> 接收一条 <code>(半径, 轴向)</code> 轮廓和分段数，把轮廓绕轴旋转一圈生成回转体（枪管、制退器、枪机都用它）。</p>' +
        T.code(
          [
            'export function latheGeometry(',
            '  profile: [number, number][],',
            '  segments: number,',
            '  color: readonly [number, number, number] = [1, 1, 1],',
            '  bump = 0,',
            '  offsetX = 0,',
            '  offsetY = 0,',
            '  colorFn: ((radius: number, axial: number, base: readonly [number, number, number]) => readonly [number, number, number]) | null = null',
            '): Geo {',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/geometry.ts', lines: '819-827' }
        ) +
        '<p><code>applyWorldUV</code> 按法线的主轴把世界坐标投影成 UV（纹理坐标），这样三平面材质（按法线主轴投影 UV，避免接缝）在不同部件上都能连续平铺。最后 <code>mergeGeos</code> 把每个桶合并成一个 <code>Geo</code>；<code>rig.info.meshes = 13</code> 对应 7 个枪支部件 + 2 只手 + 扳机手指 + 贴花 + 镜片 + 枪口焰。</p>' +
        '</div>' +
        '<div class="diagram">' + buildRifleSvg() +
        '<div class="diagram-caption">PAC-9 爆炸视图：枪托、机匣、导轨、瞄具、镜片、护木、枪管、制退器、弹匣、握把、枪机与双手；坐标来自 PAC9_SPEC</div></div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">拆解</span><h3>PAC-9 程序化部件：爆炸视图</h3><span class="demo-hint">Canvas2D · 7 个材质桶 · 13 个网格</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch21-rifle-canvas"></canvas>' +
        '<div class="stage-caption"><span>侧视示意：前向 -Z 向右，+Y 向上</span><span id="ch21-rifle-caption">—</span></div></div>' +
        '<div class="controls" id="ch21-rifle-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch21-rifle-readout"></div>' +
        '</div>'
      );

      // ---- Section 3: spring-damper recoil ----
      html.push(
        '<div class="prose">' +
        '<h3>三、弹簧-阻尼与后坐力：从微分方程到 8ms 子步长</h3>' +
        '<p><strong>行业标准：</strong>后坐力、镜头晃动、武器摆动这类“被打一下然后回到原位”的运动，最常用的模型是<strong>弹簧-阻尼系统</strong>。设位移为 <code>x</code>、目标为 <code>T</code>、质量为 <code>m</code>、刚度为 <code>k</code>、阻尼为 <code>c</code>：</p>' +
        '<div class="formula">' +
        '<span class="hl">运动方程</span>：m &middot; x&Prime; + c &middot; x&prime; + k &middot; (x &minus; T) = 0<br>' +
        '令 y = x &minus; T，则 y&Prime; = &minus;(k/m) &middot; y &minus; (c/m) &middot; y&prime;<br>' +
        '<span class="hl">自然频率</span>：&omega;<sub>0</sub> = &radic;(k/m)，&nbsp; <span class="hl">阻尼比</span>：&zeta; = c / (2 &middot; &radic;(k &middot; m))<br>' +
        '欠阻尼 &zeta; &lt; 1：y(t) = e<sup>&minus;&zeta;&omega;<sub>0</sub>t</sup> &middot; (A cos(&omega;<sub>d</sub>t) + B sin(&omega;<sub>d</sub>t))，&nbsp; &omega;<sub>d</sub> = &omega;<sub>0</sub>&radic;(1 &minus; &zeta;&sup2;)<br>' +
        '临界阻尼 &zeta; = 1：最快回到目标且不振荡；过阻尼 &zeta; &gt; 1：更慢、无振荡。<br>' +
        '<span class="hl">半隐式欧拉</span>（semi-implicit Euler：先用当前加速度更新速度，再用新速度更新位置；每步 h）：v &larr; v + ((T &minus; x) &middot; k &minus; v &middot; c) &middot; h；&nbsp; x &larr; x + v &middot; h<br>' +
        '<span class="hl">冲量</span>：开火瞬间给速度一个增量 v &larr; v + J，之后弹簧自然回零。<br>' +
        '<span class="hl">子步长</span>（substep）：把一帧拆成几个更小的时间片分别积分，避免帧率低时数值“炸掉”。' +
        '</div>' +
        '<p><strong>Saltline 的实现：</strong><code>src/rifle/rig.ts</code> 的 <code>Spring</code> 没有显式质量，等价于 <code>m = 1</code>，所以 <code>&omega;<sub>0</sub> = &radic;k</code>、<code>&zeta; = c / (2&radic;k)</code>。积分函数 <code>stepSpring()</code> 把每帧拆成不超过 8ms 的子步，避免大 <code>dt</code> 时显式积分发散：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是弹簧状态 <code>spring</code>、目标值 <code>target</code> 和帧时间 <code>dt</code>；先决定要拆成几个子步 <code>steps</code>，每个子步里先更新速度 <code>v</code>、再更新位置 <code>x</code>。输出是新的位移 <code>x</code>。</p>' +
        T.code(
          [
            'interface Spring { x: number; v: number; k: number; c: number }',
            'const createSpring = (k: number, c: number): Spring => ({ x: 0, v: 0, k, c })',
            '',
            'function stepSpring(spring: Spring, target: number, dt: number): number {',
            '  const steps = dt > 0.012 ? Math.ceil(dt / 0.008) : 1',
            '  const step = dt / steps',
            '  for (let i = 0; i < steps; i++) {',
            '    spring.v += ((target - spring.x) * spring.k - spring.v * spring.c) * step',
            '    spring.x += spring.v * step',
            '  }',
            '  return spring.x',
            '}',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '199-223 (trimmed)' }
        ) +
        '<p>Rig 里一共 9 个弹簧，全部是欠阻尼（&zeta; 约 0.55–0.72），所以开火后会有一次轻微过冲再稳定：</p>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">kickZ(520, 30) · kickPitch(380, 26)</div><h4>后坐力平移 / 俯仰</h4><p>&zeta; = 30/(2&radic;520) &asymp; 0.658；&zeta; = 26/(2&radic;380) &asymp; 0.667。开火时 <code>anim.kickZ.v += 1.5 &middot; lerp(1, 0.6, anim.adsEased)</code>，<code>anim.kickPitch.v += 1.5 &middot; recoilScale</code>。</p></div>' +
        '<div class="card"><div class="card-tag">kickYaw(300, 22) · kickRoll(300, 20)</div><h4>随机偏航 / 滚转</h4><p>&zeta; &asymp; 0.635 / 0.577。开火时给随机冲量 <code>(rng() - 0.5) &middot; 1 &middot; recoilScale</code> 与 <code>(rng() - 0.5) &middot; 1.8 &middot; recoilScale</code>，让每发后坐力略有不同。</p></div>' +
        '<div class="card"><div class="card-tag">swayYaw(110, 15) · swayPitch(110, 15)</div><h4>视角惯性</h4><p>&zeta; &asymp; 0.715。鼠标/右摇杆的 <code>look.dx/dy</code> 作为速度冲量输入，弹簧让武器“慢半拍”地跟随视角。</p></div>' +
        '<div class="card"><div class="card-tag">jumpYaw(140, 13) · jumpPitch(140, 13) · bump(600, 30)</div><h4>跳跃 / 落地 / 换弹碰撞</h4><p>&zeta; &asymp; 0.549 / 0.612。起跳、落地、弹匣插入、拉栓都会给 <code>anim.bump</code> 或 <code>jumpYaw/jumpPitch</code> 一个冲量。</p></div>' +
        '</div>' +
        T.code(
          [
            'const recoilScale = lerp(1, 0.55, anim.adsEased) * (player.crouching ? 0.85 : 1)',
            'const burstCount = anim.burst',
            'const recoilPenalty = burstCount <= 9 ? 1 : 0.38',
            'const recoilYaw =',
            '  (burstCount < 4',
            '    ? (rng() - 0.5) * 0.0022',
            '    : Math.sin(burstCount * 0.57 + anim.recPhase) * 0.0042 + (rng() - 0.5) * 0.002) * recoilScale',
            'player.addRecoil?.(0.0068 * recoilPenalty * recoilScale * (0.85 + rng() * 0.3), recoilYaw)',
            'player.addShake?.(0.12 * recoilScale)',
            'anim.kickZ.v += 1.5 * lerp(1, 0.6, anim.adsEased)',
            'anim.kickPitch.v += 1.5 * recoilScale',
            'anim.kickYaw.v += (rng() - 0.5) * 1 * recoilScale',
            'anim.kickRoll.v += (rng() - 0.5) * 1.8 * recoilScale',
            'anim.bloom = Math.min(1, anim.bloom + 0.17)',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '755-768 (trimmed)' }
        ) +
        '<p>除了武器自身的弹簧，开火还会调用 <code>player.addRecoil(pitch, yaw)</code> 推动相机：前 9 发 <code>recoilPenalty = 1</code>，之后降到 0.38；前 4 发偏航随机，之后用 <code>sin(burstCount &middot; 0.57 + recPhase)</code> 形成可学习的弹道。散布目标值也随 ADS、移动速度、连发 bloom（连续开火时散布逐渐扩大）变化：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是当前连发数 <code>burst</code>、ADS 程度和随机数；先算每发的后坐力倍率 <code>bt</code> 和连发衰减 <code>pn</code>，再给相机和 4 个弹簧各加一个冲量，最后把散布 <code>bloom</code> 往上推一点。输出是“这一发打出去后，镜头和枪身会怎么抖”。</p>' +
        T.code(
          [
            'const speedT = saturate(speed / 6)',
            'const spreadTarget =',
            '  lerp(0.0125, 0.0012, anim.adsEased) +',
            '  speedT * lerp(0.013, 0.004, anim.adsEased) +',
            '  anim.bloom * lerp(0.0065, 0.0022, anim.adsEased) +',
            '  (player.onGround === false ? 0.022 : 0) -',
            '  (player.crouching ? 0.002 * (1 - anim.adsEased) : 0)',
            'anim.spreadS = damp(anim.spreadS, spreadTarget, 18, dt)',
            'rig.spread = anim.spreadS',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '999-1008 (trimmed)' }
        ) +
        '</div>' +
        '<div class="diagram">' + buildSpringSvg() +
        '<div class="diagram-caption">左：质量-弹簧-阻尼模型（m = 1）；右：单位冲量下不同阻尼比 &zeta; 的响应 x(t)</div></div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">数学</span><h3>弹簧-阻尼：后坐力冲量与响应曲线</h3><span class="demo-hint">Canvas2D · 半隐式欧拉 · 子步长 8ms</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch21-spring-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>上：质量-弹簧-阻尼模型；下：x(t) 响应</span><span id="ch21-spring-caption">—</span></div></div>' +
        '<div class="controls" id="ch21-spring-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch21-spring-readout"></div>' +
        '</div>'
      );

      // ---- Section 4: procedural animation layers ----
      html.push(
        '<div class="prose">' +
        '<h3>四、程序化动画层：基础姿态 + 叠加偏移</h3>' +
        '<p><strong>行业标准：</strong>现代 FPS 的武器动画很少是单一动画片段，而是<strong>分层叠加（layered additive animation）</strong>：</p>' +
        '<ol>' +
        '<li><strong>基础姿态：</strong>腰射（hip fire，不开镜射击）与瞄准（ADS，Aim Down Sights，开镜瞄准）两套姿态，按 <code>adsEased</code> 插值。</li>' +
        '<li><strong>状态姿态：</strong>冲刺、换弹、检视等关键帧姿态，按各自的权重叠加。</li>' +
        '<li><strong>程序化偏移：</strong>行走摆动（bob）、视角惯性（sway）、后坐力（recoil）、跳跃/落地、待机呼吸。它们不是关键帧，而是由正弦波、弹簧和阻尼实时计算。</li>' +
        '<li><strong>求和：</strong>所有层输出位置/旋转偏移，最后相加得到根变换 <code>root {x, y, z, rx, ry, rz}</code>。</li>' +
        '</ol>' +
        '<p><strong>数学：</strong>Saltline 用五次平滑阶跃 <code>smootherstep(i) = i&sup3;(i(6i &minus; 15) + 10)</code>（quintic smootherstep）做姿态过渡：它在 <code>i = 0</code> 和 <code>i = 1</code> 处一阶、二阶导数都为 0，所以起止非常平滑。指数阻尼 <code>damp(cur, target, &lambda;, dt) = target + (cur &minus; target) &middot; e<sup>&minus;&lambda;dt</sup></code> 用于 ADS、冲刺、摆动幅度、手指等连续量。</p>' +
        '<div class="formula">' +
        '<span class="hl">五次平滑</span>：smootherstep(i) = i&sup3; &middot; (i &middot; (6i &minus; 15) + 10)，&nbsp; i &isin; [0, 1]<br>' +
        '<span class="hl">指数阻尼</span>：damp(cur, target, &lambda;, dt) = target + (cur &minus; target) &middot; e<sup>&minus;&lambda;dt</sup><br>' +
        '<span class="hl">ADS</span>：adsLin &larr; clamp(adsLin &plusmn; dt / 0.18, 0, 1)，&nbsp; adsEased = smootherstep(adsLin)<br>' +
        '<span class="hl">行走摆动</span>：bobPhase += dt &middot; (5.2 + 1.55 &middot; speed)，&nbsp; bobWeight = bobAmt &middot; lerp(1, 0.12, adsEased) &middot; (1 + 1.4 &middot; sprintT)<br>' +
        '水平：bobX = sin(bobPhase) &middot; 0.006 &middot; bobWeight；&nbsp; 垂直：bobY = (sin(2&middot;bobPhase) &middot; 0.0042 &minus; (0.5 + 0.5cos(2&middot;bobPhase + 0.6))<sup>4</sup> &middot; 0.0048) &middot; bobWeight<br>' +
        '<span class="hl">枪口焰</span>：flashInt = 9.5 &middot; &radic;(flashT / flashDur)，&nbsp; flashDur = 0.036 + rng() &middot; 0.02' +
        '</div>' +
        '<p><strong>Saltline 的实现：</strong>四套基础姿态定义在 <code>rig.ts</code> 顶部：</p>' +
        T.code(
          [
            'const HIP_POSE = { p: [0.118, -0.122, -0.275], r: [0.034, 0.085, -0.03] }',
            'const ADS_POSE = { p: [0, -PAC9_SPEC.sightY, -0.135], r: [0, 0, 0] }',
            'const SPRINT_POSE = { p: [-0.035, 0.004, 0.03], r: [-0.04, 0.62, 0.26] }',
            'const RELOAD_POSE = { p: [-0.03, 0.1, -0.02], r: [0.46, 0.22, -0.8] }',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '179-186' }
        ) +
        '<p><code>HIP_POSE</code> 是腰射，<code>ADS_POSE</code> 是 ADS（注意 y 用 <code>-sightY</code>，让瞄具正好落在屏幕中心），<code>SPRINT_POSE</code> 是冲刺，<code>RELOAD_POSE</code> 是换弹。每帧的 <code>update(dt)</code> 先更新 ADS、冲刺、换弹、摆动、惯性、后坐力、跳跃、呼吸等层，再把它们相加：</p>' +
        T.code(
          [
            'const ads = !!input.ads && !anim.reload && anim.sprintT < 0.35',
            'anim.adsLin = clamp(anim.adsLin + (ads ? dt : -dt) / 0.18, 0, 1)',
            'anim.adsEased = smootherstep(anim.adsLin)',
            'rig.ads = anim.adsEased',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '995-998' }
        ) +
        '<p><strong>看懂这段代码：</strong>输入是移动速度 <code>speed</code>、是否着地、ADS 程度和冲刺程度；先更新摆动幅度 <code>bobAmt</code> 和相位 <code>bobPhase</code>，再用正弦算出水平摆动 <code>bobX</code> 和垂直下沉 <code>bobY</code>。输出是叠加到枪身上的两个小偏移。</p>' +
        T.code(
          [
            'anim.bobAmt = damp(anim.bobAmt, onGround ? saturate(speed / 3.6) : 0, 8, dt)',
            'anim.bobPhase += dt * (speed > 0.3 && onGround ? 5.2 + speed * 1.55 : 0)',
            'const bobPhase = anim.bobPhase',
            'const bobWeight = anim.bobAmt * lerp(1, 0.12, anim.adsEased) * (1 + anim.sprintT * 1.4)',
            'const bobX = Math.sin(bobPhase) * 0.006 * bobWeight',
            'const bobY =',
            '  (Math.sin(2 * bobPhase) * 0.0042 -',
            '    Math.pow(0.5 + 0.5 * Math.cos(2 * bobPhase + 0.6), 4) * 0.0048) *',
            '  bobWeight',
            '// ... sway springs: input.look.dx/dy -> swayYaw.v / swayPitch.v, then stepSpring(swayYaw, 0, dt)',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '1080-1097 (trimmed)' }
        ) +
        '<p>注意垂直摆动用了 <code>sin(2&middot;bobPhase)</code>（一个步态周期有两次落脚），再减去一个四次方项 <code>(0.5 + 0.5cos(2&middot;bobPhase + 0.6))<sup>4</sup> &middot; 0.0048</code>，在落脚瞬间形成一个更尖锐的下沉。ADS 时摆动幅度降到 12%，冲刺时放大 1.4 倍；视角惯性在 ADS 时降到 40%。</p>' +
        '<p>换弹用关键帧数组 <code>normalKeys</code> / <code>emptyKeys</code> 描述支撑手的位置与四元数，<code>sampleKeyframes()</code> 在相邻关键帧之间用 <code>smootherstep()</code> 插值位置、用 <code>slerp</code>（球面线性插值，专门用来平滑插值旋转）插值旋转。空仓换弹比战术换弹多出拉栓阶段（1.96s–2.36s 的关键帧），总时长 2.72s；战术换弹 2.1s。</p>' +
        T.code(
          [
            'const reloadIn = smootherstep(reloadTime / 0.3)',
            'const reloadOut = 1 - smootherstep((reloadTime - (reload.duration - 0.46)) / 0.4)',
            'anim.reloadW = Math.min(reloadIn, reloadOut)',
            'anim.rackW = reload.empty ? smootherstep((reloadTime - 1.62) / 0.3) * reloadOut : 0',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '933-936' }
        ) +
        '<p>最后，所有层在 <code>root.value</code> 处相加。下面是位置 x 与旋转 rx 的表达式（其余分量同理）：</p>' +
        '<p><strong>看懂这段代码：</strong>每一行都是“基础姿态 + 状态姿态 + 程序化偏移”的和。比如 <code>posX</code> 是位置 x：腰射/ADS 插值 + 冲刺偏移 + 换弹偏移 + 行走摆动 + 呼吸 + 视角惯性 + 移动/检视；<code>rotX</code> 是俯仰旋转，同理。输出是最终写进 <code>root.value</code> 的 6 个分量。</p>' +
        T.code(
          [
            'const posX =',
            '  lerp(HIP_POSE.p[0], ADS_POSE.p[0], adsWeight) +',
            '  SPRINT_POSE.p[0] * sprintWeight +',
            '  RELOAD_POSE.p[0] * reloadWeight +',
            '  bobX +',
            '  Math.sin(time * 0.85 + 1) * 0.0012 * idleScale -',
            '  anim.swayYaw.x * 0.06 -',
            '  moveX * 0.004 * hipWeight -',
            '  0.035 * inspectLift',
            'const rotX =',
            '  HIP_POSE.r[0] * hipWeight +',
            '  SPRINT_POSE.r[0] * sprintWeight +',
            '  RELOAD_POSE.r[0] * reloadWeight -',
            '  0.16 * rackWeight +',
            '  Math.sin(time * 1.7 + 0.8) * 0.0035 * idleScale +',
            '  Math.sin(2 * bobPhase + 0.5) * 0.008 * bobWeight +',
            '  anim.swayPitch.x +',
            '  anim.jumpPitch.x +',
            '  anim.kickPitch.x +',
            '  anim.bump.x * 1.5 +',
            '  0.3 * inspectLift',
            '// ... y / z / ry / rz follow the same pattern',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '1124-1160 (trimmed)' }
        ) +
        '</div>' +
        '<div class="diagram">' + buildLayersSvg() +
        '<div class="diagram-caption">程序化动画层：基础姿态、状态姿态、摆动、惯性、后坐力、跳跃、呼吸、检视分别输出偏移，最后相加成 root 变换</div></div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>视图模型 Rig：姿态层、弹簧与状态机</h3><span class="demo-hint">Canvas2D · 拖拽画面晃动视角</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch21-rig-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>相机空间透视投影 · 世界 FOV 74° + 缩放 1.479</span><span id="ch21-rig-caption">—</span></div></div>' +
        '<div class="controls" id="ch21-rig-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch21-rig-readout"></div>' +
        '</div>' +
        '<div class="prose">' +
        '<p><strong>动画演示：ADS 过渡。</strong>下面把腰射姿态到 ADS 姿态的过渡单独拿出来看：<code>adsLin</code> 以固定速度从 0 走到 1，<code>adsEased</code> 再经过平滑曲线映射。切换“线性 / smoothstep / smootherstep”可以直观看到为什么 Saltline 选五次平滑——它在起点和终点都没有“突然起步/突然刹车”的感觉。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>ADS 过渡：腰射 → 开镜的平滑曲线</h3><span class="demo-hint">Canvas2D · 实时插值</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch21-ads-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>武器从右下腰射位置移到屏幕中心；左上为曲线对比</span><span id="ch21-ads-caption">—</span></div></div>' +
        '<div class="controls" id="ch21-ads-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch21-ads-readout"></div>' +
        '</div>'
      );

      // ---- Section 5: state machine ----
      html.push(
        '<div class="prose">' +
        '<h3>五、状态机与输入：开火、换弹、冲刺、检视</h3>' +
        '<p><strong>行业标准：</strong>武器逻辑通常是一个<strong>有限状态机（FSM）</strong>：状态决定当前能做什么、播放哪段动画、接受哪些输入；转换由条件（按键、计时器、弹药量）触发。开火还要处理射速冷却、连发后坐力模式、散布 bloom、空仓干响、自动换弹和检视。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>rig.state</code> 每帧按优先级赋值：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是“是否在换弹 / 是否在检视 / 冲刺程度 / 距上次开火多久”；按从上到下的优先级判断，第一个满足条件的状态就是输出。所以换弹永远盖过开火，冲刺盖过开火。</p>' +
        T.code(
          [
            'rig.state = anim.reload',
            '  ? \'reloading\'',
            '  : anim.inspect >= 0',
            '    ? \'inspect\'',
            '    : anim.sprintT > 0.5',
            '      ? \'sprinting\'',
            '      : anim.t - anim.lastShot < 0.14',
            '        ? \'firing\'',
            '        : \'idle\'',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '1037-1045' }
        ) +
        '<p>换弹入口 <code>reloadNow()</code> 检查三个条件：没有正在换弹、弹匣未满、有备弹。空仓换弹用更长的 <code>RELOAD_EMPTY_TIME = 2.72s</code>，战术换弹用 <code>RELOAD_TIME = 2.1s</code>：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是当前弹药和备弹；先做三个“能不能换”的检查，再根据弹匣是否为空选择时长，最后发出 <code>weapon:reload</code> 事件。输出是“换弹是否成功开始”。</p>' +
        T.code(
          [
            'function reloadNow(): boolean {',
            '  if (anim.reload || rig.ammo >= rig.magSize || rig.reserve <= 0) return false',
            '  const empty = rig.ammo <= 0',
            '  anim.reload = { t: 0, duration: empty ? RELOAD_EMPTY_TIME : RELOAD_TIME, empty, phases: {} }',
            '  anim.autoReload = -1',
            '  ctx.events?.emit(\'weapon:reload\', { phase: \'start\', empty })',
            '  return true',
            '}',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '711-718' }
        ) +
        '<p>换弹过程中按时间触发事件：<code>magout</code>（0.47s，弹匣弹出，<code>anim.bump.v -= 0.25</code>）、<code>fresh</code>（0.86s，新弹匣出现）、<code>magin</code>（1.345s，弹匣插入，<code>anim.bump.v += 0.55</code>，按缺口补弹）、<code>tap</code>（1.5s，拍一下弹匣，<code>anim.bump.v += 0.4</code>）、<code>bolt</code>（仅空仓，2.19s，拉栓释放，<code>anim.boltLocked = false</code>，<code>anim.bump.v += 0.3</code>，<code>anim.kickZ.v -= 0.5</code>）、<code>done</code>（<code>reloadTime &ge; duration</code>）。</p>' +
        '<p>开火循环用 <code>anim.cooldown</code> 控制射速：<code>FIRE_RPM = 720</code> rpm（每分钟发数），所以每发间隔 <code>60 / 720 &asymp; 0.0833s</code>。一帧内最多补发 3 发，避免卡顿后一次性倾泻：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是“是否按住开火键”和当前冷却；如果弹匣有弹，就在冷却归零时循环开火（最多 3 发）并累加冷却；如果弹匣空了，就触发一次干响并预约 0.32s 后自动换弹。输出是这一帧实际打出的子弹和状态变化。</p>' +
        T.code(
          [
            'const canFire = !anim.reload && anim.sprintT < 0.45',
            'if (fire && canFire) {',
            '  if (rig.ammo > 0) {',
            '    let shots = 0',
            '    while (anim.cooldown <= 0 && rig.ammo > 0 && shots < 3) {',
            '      fireShot()',
            '      anim.cooldown += 60 / FIRE_RPM',
            '      shots++',
            '    }',
            '  } else if (!anim.dryDone) {',
            '    anim.dryDone = true',
            '    ctx.events?.emit(\'weapon:dry\', {})',
            '    anim.bump.v -= 0.08',
            '    if (rig.reserve > 0) anim.autoReload = 0.32',
            '  }',
            '}',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '953-969' }
        ) +
        '<p>其他细节：连发超过 0.24s 没有开火就重置 <code>anim.burst</code> 并随机化 <code>anim.recPhase</code>；空仓干响后 0.32s 自动换弹；连续 24s 完全静止（不开火、不 ADS、不换弹、速度 &le; 0.2、无视角输入、未冲刺）会触发 3.5s 的检视动画。枪机拉柄用 72ms 的正弦脉冲 <code>sin(&pi; &middot; boltT / 0.072)</code> 往复；空仓时枪机停在后方（<code>boltEase = Math.max(boltEase, 0.86)</code>），直到换弹拉栓才释放。</p>' +
        '</div>' +
        '<div class="diagram">' + buildStateSvg() +
        '<div class="diagram-caption">Rig 状态机：reloading / inspect / sprinting / firing / idle 的优先级与转换条件</div></div>'
      );

      // ---- Section 6: hands, effects, materials ----
      html.push(
        '<div class="prose">' +
        '<h3>六、手部、贴花、反射镜片与枪口焰</h3>' +
        '<h4>程序化手套与扳机手指</h4>' +
        '<p><strong>行业标准：</strong>程序化手通常由手掌、手指、拇指、袖口组成；手指用一串关节角度描述姿态，网格沿骨骼放样（loft）成环。扳机手指可以在“放松”和“扣扳机”两套姿态之间做顶点插值（morph target），比骨骼蒙皮更简单。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>src/rifle/hands.ts</code> 的 <code>RingLoft</code> 把每一圈顶点推进数组，<code>build()</code> 生成四边形索引并计算法线，再对 <code>weldLastRing()</code> 标记的环做法线平均（焊接）。<code>buildHand()</code> 接收 <code>fingers</code>、<code>indexPoses</code>、<code>thumb</code>、<code>forearm</code>、<code>sleeve</code> 等参数；<code>rig.ts</code> 用 <code>toHandDirection()</code> 把武器空间方向转到手部局部空间，左手再镜像 x。扳机手指的形变在 <code>rig.ts</code> 的 <code>morphFinger()</code> 里完成：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是“放松”网格 <code>a</code>、“扣扳机”网格 <code>b</code> 和混合系数 <code>t</code>（0 到 1）；对每个顶点做线性插值 <code>a + (b - a) &middot; t</code>，法线同理。输出是一个新的手指网格，<code>t = 0</code> 完全放松、<code>t = 1</code> 完全扣下。</p>' +
        T.code(
          [
            'function morphFinger(from: Geo, to: Geo, t: number): Geo {',
            '  const av = from.vertices',
            '  const bv = to.vertices',
            '  const an = from.normals',
            '  const bn = to.normals',
            '  const vertices = new Float32Array(av.length)',
            '  const normals = an && bn ? new Float32Array(an.length) : undefined',
            '  for (let i = 0; i < av.length; i++) {',
            '    vertices[i] = av[i] + (bv[i] - av[i]) * t',
            '  }',
            '  if (normals && an && bn) {',
            '    for (let i = 0; i < an.length; i++) {',
            '      normals[i] = an[i] + (bn[i] - an[i]) * t',
            '    }',
            '  }',
            '  return { vertices, normals, uv: from.uv }',
            '}',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/rig.ts', lines: '315-336' }
        ) +
        '<p>每帧 <code>anim.finger = damp(anim.finger, (fire &amp;&amp; canFire) || debug.flash ? 1 : 0, 30, dt)</code>，只有变化达到 0.004 才重新生成几何，避免每帧分配新数组。手部使用 HDR（High Dynamic Range，高动态范围：颜色分量可以超过 1）顶点色（棕褐色手套、蓝色袖子、橙色条纹），在 <code>src/rifle/Rifle.tsx</code> 的 <code>RifleSurface</code> 里通过额外的 <code>a_color</code> 属性乘到反照率上。</p>' +
        '</div>' +
        '<div class="prose">' +
        '<p><strong>动画演示：扳机手指。</strong>下面把 <code>morphFinger</code> 的混合过程画成侧视示意图：手指三个关节从“放松”角度插值到“扣下”角度，扳机也跟着转动。点“开火”或打开“自动连发”，观察 <code>finger</code> 如何用指数阻尼追向目标。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>扳机手指：顶点插值（morph）与关节角度</h3><span class="demo-hint">Canvas2D · 实时阻尼</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch21-hand-canvas"></canvas>' +
        '<div class="stage-caption"><span>放松姿态 ↔ 扣扳机姿态按 finger 插值</span><span id="ch21-hand-caption">—</span></div></div>' +
        '<div class="controls" id="ch21-hand-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch21-hand-readout"></div>' +
        '</div>' +
        '<div class="prose">' +
        '<h4>贴花（markings）</h4>' +
        '<p><strong>行业标准：</strong>枪身文字、编号、警示语通常用贴花（decal）：在模型表面稍微偏移一点的位置画一个带透明通道的四边形，采样一张图集（atlas），用 alpha discard 裁掉透明像素，再按法线做简单光照。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>src/rifle/accessories.ts</code> 的 <code>createMarkingsCanvas()</code> 在 1024×512 的 Canvas 2D 上绘制 <code>PAC-9</code>、<code>LONGSHORE ARMS WORKS · SALTLINE</code>、<code>CAL 5.8×40</code>、<code>B4-07</code>、警示语与瞄具刻度等文字，再用 <code>destination-out</code>（Canvas 合成模式：只擦除已有像素）配合带种子的 PRNG 随机擦出 2600 个磨损点。<code>DECALS</code> 表列出 23 个四边形的贴图区域、位置、尺寸、朝向（L/R/T）和旋转；<code>buildMarkingsGeometry()</code> 把它们展开成带 UV 的三角形。片元着色器 <code>MARKINGS_FRAGMENT</code> 采样 <code>tMap</code>，<code>if (tex.a &lt; 0.02) discard;</code>（alpha 低于阈值就丢弃像素），再用 <code>u_ambient + u_sunColor * u_sunIntensity * ndl / &pi;</code> 做 Lambert 光照（按法线与光线夹角计算漫反射），并对背面翻转法线。材质状态是 <code>blend="normal"</code>、<code>depthWrite={false}</code>、<code>cull="none"</code>。</p>' +
        '<h4>反射镜片（reflex lens）</h4>' +
        '<p><strong>行业标准：</strong>反射式瞄具的镜片是一块半透明玻璃：中心有一个发光的红点/准星，玻璃本身有菲涅尔反射（Fresnel：视线越斜，反射越强）和环境反射。准星通常直接在片元着色器里用屏幕空间/视图空间坐标程序化绘制，并用 <code>fwidth</code>（屏幕空间导数：相邻像素间某个值的变化量，用来做抗锯齿）做抗锯齿。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>buildLensGeometry()</code> 把 <code>PAC9_SPEC.window</code> 的六边形窗口三角化，UV 归一化到 [0,1]。<code>LENS_FRAGMENT</code> 把视图空间方向 <code>d</code> 投影到镜片平面：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是每个像素的视线方向；先把它投影到镜片平面得到 <code>a</code>，再算到中心的距离 <code>r</code>；用 <code>fwidth(r)</code> 作为抗锯齿宽度，分别画出中心红点 <code>dotI</code>、外圈 <code>ring</code> 和十字刻度 <code>tick</code>。输出是红色准星颜色 <code>retCol</code>。</p>' +
        T.code(
          [
            'vec3 d = normalize(vView), fw = normalize(vFwd);',
            'float k = max(dot(d, fw), 1e-3);',
            'vec2 a = vec2(dot(d, normalize(vRight)), dot(d, normalize(vUp))) / k;',
            'float r = length(a), px = max(fwidth(r), 1e-5);',
            'float dotR = max(0.0011, px * 0.9), ringW = max(0.00045, px * 0.6);',
            'float dotI = 1.0 - smoothstep(dotR - px, dotR + px, r);',
            'float ring = 1.0 - smoothstep(ringW - px * 0.5, ringW + px, abs(r - 0.0128));',
            'float ang = atan(a.y, a.x);',
            'float tick = (1.0 - smoothstep(0.0, px * 1.2 + 0.0004, min(abs(a.x), abs(a.y)))) * step(0.0128, r) * (1.0 - smoothstep(0.0165, 0.0175, r));',
            'float ret = clamp(dotI + ring * 0.8 + tick * 0.8, 0.0, 1.0);',
            'ret += 0.05 * exp(-r * r / 0.00002);',
            'vec3 retCol = vec3(1.0, 0.11, 0.045) * ret * uBright;',
          ].join('\n'),
          { file: 'examples/saltline/src/rifle/accessories.ts', lines: '476-487' }
        ) +
        '<p>这里 <code>a</code> 是透视校正后的镜片平面坐标（除以 <code>dot(d, fw)</code>），<code>r = length(a)</code> 是到准星中心的距离；<code>px = fwidth(r)</code> 给出一个像素对应的 <code>r</code> 变化量，用它作为 <code>smoothstep</code> 的过渡宽度，准星边缘就不会锯齿。玻璃反射部分用 <code>fres = pow(1 - |dot(wv, n)|, 3)</code> 做菲涅尔，<code>reflect(wv, n)</code> 反射天空渐变与太阳高光；最后 <code>fragColor = vec4(col / max(alpha, 1e-3), alpha)</code>，在普通混合下让颜色贡献与 alpha 解耦，alpha 只控制遮挡。</p>' +
        '<h4>枪口焰（muzzle flash）</h4>' +
        '<p><strong>行业标准：</strong>枪口焰通常用几张交叉的公告板（billboard：始终朝向相机的四边形）或固定四边形，配合加法混合（additive blending：把颜色相加，越叠越亮）、关闭深度写入、关闭背面剔除，在极短时间内（30–60ms）用噪声/三角函数程序化生成星芒、喷流和核心，再叠加一个持续更久的余热光晕。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>buildFlashGeometry()</code> 生成 5 种四边形类型：</p>' +
        '<ul>' +
        '<li><strong>type 0 星芒：</strong>两张交叉的四边形（0.26×0.26 与 0.182×0.182，z = -0.03 与 -0.09），片元用 <code>pow(abs(cos(a &middot; n1 &middot; 0.5 + phase)), 5)</code> 生成花瓣。</li>' +
        '<li><strong>type 1 轴向喷流：</strong>两张沿 -Z 的 0.13×0.34 四边形，用高斯截面 <code>exp(-x&sup2; / (wdt&sup2; &middot; 0.35))</code> 和 <code>pow(1 - y, 1.4)</code> 衰减。</li>' +
        '<li><strong>type 2 侧向喷流：</strong>两张 0.34×0.10 四边形，用 <code>exp(-wv&sup2; &middot; 22)</code> 和 <code>uJet</code> 控制长度与强度。</li>' +
        '<li><strong>type 3 核心：</strong>0.10×0.10 四边形，<code>exp(-r&sup2; &middot; 5) &middot; 2.4</code> 的亮核。</li>' +
        '<li><strong>type 4 余热：</strong>0.06×0.06 四边形，<code>vec3(1, 0.28, 0.06) &middot; exp(-r&sup2; &middot; 4) &middot; uHeat</code>，在枪管发热时持续发光。</li>' +
        '</ul>' +
        '<p>每次开火随机 <code>uSeed</code>、<code>uJet</code>（0.6–1.2）、<code>rotZ</code>（&plusmn;0.2）和缩放；<code>uInt</code> 按 <code>9.5 &middot; &radic;(flashT / flashDur)</code> 衰减，<code>uHeat</code> 由 <code>saturate((heat - 0.45) / 0.8) &middot; 2.2</code> 得到。材质状态是 <code>blend="additive"</code>、<code>depthWrite={false}</code>、<code>cull="none"</code>。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是开火后经过的时间 <code>flashT</code> 和本次闪光总时长 <code>flashDur</code>；<code>flashT / flashDur</code> 从 1 衰减到 0，开平方后乘 9.5 得到亮度 <code>uInt</code>。所以闪光一开始最亮，然后快速变暗，大约 36–56ms 后消失；余热 <code>uHeat</code> 则慢慢衰减。</p>' +
        '<h4>材质：1×1 中性贴图 + 顶点色</h4>' +
        '<p><code>src/rifle/Rifle.tsx</code> 用 <code>flatSpec()</code> 为阳极氧化、磷化、聚合物、哑光等材质创建 1×1 中性贴图集，只靠 <code>tint</code>、<code>roughness</code>、<code>metalness</code> 区分；<code>WEAPON_KINDS</code> 把材质名映射到雨滴补丁类型（0 阳极氧化、1 磷化、2 聚合物、-1 无）。<code>RifleSurface</code> 在共享表面着色器上追加 <code>a_color</code> 顶点色乘法与程序化雨滴/粗糙度/法线扰动，并用三平面材质复用世界表面细节。</p>' +
        '</div>' +
        '<div class="diagram">' + buildRenderStackSvg() +
        '<div class="diagram-caption">武器渲染栈：不透明部件 → 贴花 → 镜片 → 枪口焰；右侧是枪口焰的 5 种四边形类型</div></div>' +
        T.shaderTabs({
          title: '枪口焰片元着色器 · 三种后端写法',
          file: 'examples/saltline/src/rifle/accessories.ts',
          webgpu: FLASH_FRAG_WGSL,
          webgl2: FLASH_FRAG_GLSL3,
          webgl1: FLASH_FRAG_GLSL1,
          note: '<strong>Saltline 使用 GLSL ES 3.00（WebGL2）</strong>：<code>#version 300 es</code>、<code>in/out</code>、<code>fragColor</code>。WGSL 版本由 <code>sceneWgsl()</code> 生成 <code>MaterialUniforms</code> 与 <code>u</code> uniform 块：自定义 uniform 按 <code>vec4&lt;f32&gt;</code> 槽位声明（<code>u.uSeed.x</code>、<code>u.uInt.x</code> …），场景内建（<code>u.u_viewProj</code>、<code>u.u_model</code> 等）自动追加；顶点属性 <code>a_color</code> 传入 <code>vType</code>，片元入口通过 <code>FlashFsIn</code> 接收 <code>@location(0) vUv</code> 与 <code>@location(1) vType</code>，并用 <code>atan2(y, x)</code> 代替 GLSL 的 <code>atan(y, x)</code>。注意原着色器里有 <code>smoothstep(reach, reach * 0.15, r)</code> 这种 <code>edge0 &gt; edge1</code> 的反向调用：GLSL ES 规范规定此时结果未定义，WGSL 也要求 <code>low &lt; high</code>，所以 WGSL 与 WebGL1 版本改用显式的 <code>sstep(a, b, x)</code> 保留“反向斜坡”的意图。WebGL1 版本用 <code>varying</code>、<code>gl_FragColor</code>、<code>atan(y, x)</code>，并用 <code>GL_FRAGMENT_PRECISION_HIGH</code> 保护 <code>highp</code>。原着色器声明了 <code>u_exposure</code> 但未使用，这是为了保持材质 pass 的 uniform 契约。',
        }) +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">Shader</span><h3>程序化枪口焰：5 种四边形类型</h3><span class="demo-hint">WebGL · GLSL ES 1.00 · 实时</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch21-flash-canvas"></canvas>' +
        '<div class="stage-caption"><span>片元着色器逐像素生成星芒 / 喷流 / 侧喷 / 核心 / 余热</span><span id="ch21-flash-caption">—</span></div></div>' +
        '<div class="controls" id="ch21-flash-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch21-flash-readout"></div>' +
        '</div>' +
        '<div class="prose">' +
        '<p><strong>动画演示：枪口焰时间线。</strong>下面把一次开火后的 36–56ms 拉长来看：上方是枪口焰的亮度，中间是 5 种四边形类型的活跃时间，下方是 <code>uInt = 9.5 &middot; &radic;(t / dur)</code> 的曲线。点“开火”或打开“自动连发”，观察闪光、余热和连发节奏。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>枪口焰时间线：闪光衰减与余热</h3><span class="demo-hint">Canvas2D · 720 rpm 连发</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch21-flash-timeline-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>上：枪口焰；中：5 种四边形活跃窗口；下：uInt(t) 曲线</span><span id="ch21-flash-timeline-caption">—</span></div></div>' +
        '<div class="controls" id="ch21-flash-timeline-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch21-flash-timeline-readout"></div>' +
        '</div>'
      );

      // ---- Glossary ----
      html.push(
        '<div class="prose"><h3>术语表</h3><p>读到这里如果还有卡住的词，可以回来查这张表。</p></div>' +
        '<div class="grid-2">' +
        [
          { t: '视图模型（view model）', d: '第一人称游戏里贴在镜头前的枪和手；跟着相机走，但通常单独控制 FOV、深度和动画。' },
          { t: 'FOV（Field of View）', d: '视场角，镜头能看到的横向角度。世界用 74°，武器用 54°，窄 FOV 让武器透视更稳。' },
          { t: 'NDC（Normalized Device Coordinates）', d: '归一化设备坐标，屏幕范围 [-1, 1]；透视投影把相机空间点映射到这里。' },
          { t: 'ADS / 腰射（hip fire）', d: 'ADS = Aim Down Sights，开镜瞄准；腰射是不开镜、枪放在腰侧射击。' },
          { t: '弹簧-阻尼（spring-damper）', d: '像弹簧一样被拉回目标、又像减震器一样逐渐停下的模型；用刚度 k、阻尼 c 描述。' },
          { t: '阻尼比 ζ / 自然频率 ω₀', d: 'ζ = c / (2√(km)) 决定会不会过冲：ζ<1 欠阻尼会回弹，ζ=1 临界阻尼最快停下，ζ>1 过阻尼更慢。' },
          { t: '半隐式欧拉 / 子步长', d: '先用加速度更新速度、再用新速度更新位置的积分方法；子步长是把一帧拆成几个 8ms 小步，避免数值发散。' },
          { t: '状态机（FSM）', d: 'Finite State Machine，把行为拆成互斥状态（idle / firing / reloading…），由条件触发切换。' },
          { t: '贴花（decal）', d: '贴在模型表面的透明四边形，用来画文字、编号、警示语；用 alpha discard 裁掉透明像素。' },
          { t: '菲涅尔（Fresnel）', d: '视线越斜、反射越强的物理现象；镜片用它反射天空。' },
          { t: 'fwidth', d: '屏幕空间导数，表示相邻像素间某个值的变化量；用它做 smoothstep 宽度可以让边缘不锯齿。' },
          { t: '加法混合（additive blending）', d: '把新颜色加到背景上，越叠越亮；枪口焰、探照灯常用，并关闭深度写入。' },
          { t: '车削 / 挤出 / 倒角', d: '程序化建模原语：车削把轮廓绕轴旋转成回转体；挤出把 2D 轮廓拉出厚度；倒角盒是带斜边的盒子。' },
          { t: '四元数 / slerp', d: '四元数用 4 个数表示 3D 旋转；slerp 是球面线性插值，用来平滑插值两个旋转。' },
          { t: 'HDR', d: 'High Dynamic Range，高动态范围；颜色分量可以超过 1，后期再映射回屏幕范围。' },
        ].map(function (g) {
          return '<div class="card"><h4>' + g.t + '</h4><p>' + g.d + '</p></div>';
        }).join('') +
        '</div>'
      );

      // ---- Summary ----
      html.push(
        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>视图模型挂在相机上；Saltline 用 <code>s = tan(fov/2) / tan(viewFov/2)</code> 缩放相机空间的 x/y（z 不变），用世界相机复现 54° 视图相机的投影，世界 FOV 保持 74°。</li>' +
        '<li>PAC-9 由 <code>extrudeX/Z</code>、<code>latheGeometry</code>、<code>beveledBox</code>、<code>tubeGeometry</code> 等程序化原语拼成，按 7 个材质桶合并；<code>applyWorldUV</code> 按法线主轴生成世界 UV。</li>' +
        '<li>后坐力是弹簧-阻尼系统：<code>m x&Prime; + c x&prime; + k(x - T) = 0</code>，<code>&omega;<sub>0</sub> = &radic;(k/m)</code>，<code>&zeta; = c/(2&radic;(km))</code>；Saltline 用 <code>m = 1</code>、8ms 子步长的半隐式欧拉，开火时给速度冲量。</li>' +
        '<li>动画是分层叠加：基础姿态（hip/ADS）+ 冲刺/换弹关键帧 + 行走摆动（<code>sin(Zo)</code> / <code>sin(2Zo)</code>）+ 视角惯性 + 后坐力 + 跳跃/落地 + 呼吸 + 检视，最后相加成 <code>root</code>。</li>' +
        '<li>状态机优先级：<code>reloading &gt; inspect &gt; sprinting &gt; firing &gt; idle</code>；射速 720 rpm（0.0833s/发），前 9 发后坐力更强，空仓换弹 2.72s、战术换弹 2.1s。</li>' +
        '<li>贴花用 Canvas 图集 + alpha discard；镜片用视图空间坐标 + <code>fwidth</code> 抗锯齿画准星，菲涅尔反射天空；枪口焰用 5 种四边形 + 加法混合 + 程序化噪声。</li>' +
        '</ul></div>'
      );

      return html.join('');
    },

    init: function (root) {
      // ---- Demo 1: FOV separation ----
      (function () {
        var canvas = root.querySelector('#ch21-fov-canvas');
        var controlsEl = root.querySelector('#ch21-fov-controls');
        var readoutEl = root.querySelector('#ch21-fov-readout');
        var captionEl = root.querySelector('#ch21-fov-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { worldFov: 74, viewFov: 54, weaponZ: 0.275, separate: true };
        var frameCount = 0;

        function updateReadout() {
          var fovW = (state.worldFov * Math.PI) / 180;
          var fovV = (state.viewFov * Math.PI) / 180;
          var s = Math.tan(fovW / 2) / Math.tan(fovV / 2);
          var z = state.weaponZ;
          var hNo = 0.2 / (z * Math.tan(fovW / 2));
          var hSep = hNo * (state.separate ? s : 1);
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">世界 FOV</span><span class="v">' + T.fmt(state.worldFov, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">视图 FOV</span><span class="v">' + T.fmt(state.viewFov, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">缩放 s</span><span class="v good">' + T.fmt(s, 3) + '</span></span>' +
            '<span class="kv"><span class="k">武器表观高度</span><span class="v">' + T.fmt(hSep, 3) + ' NDC</span></span>' +
            '<span class="kv"><span class="k">相对不缩放</span><span class="v">×' + T.fmt(state.separate ? s : 1, 2) + '</span></span>';
          if (captionEl) captionEl.textContent = 's = ' + T.fmt(s, 3) + (state.separate ? ' · 已缩放' : ' · 未缩放');
        }

        function project(x, y, z, fov, w, h) {
          var f = 1 / Math.tan(fov / 2);
          var aspect = w / h;
          if (z > -0.01) z = -0.01;
          var ndcX = (x * f) / (aspect * (-z));
          var ndcY = (y * f) / (-z);
          return [w / 2 + ndcX * w / 2, h / 2 - ndcY * h / 2];
        }

        function draw(ctx, w, h) {
          var fovW = (state.worldFov * Math.PI) / 180;
          var fovV = (state.viewFov * Math.PI) / 180;
          var s = Math.tan(fovW / 2) / Math.tan(fovV / 2);
          var g = ctx.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, '#0a1224');
          g.addColorStop(0.55, '#101c36');
          g.addColorStop(1, '#060a14');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = 'rgba(76,201,240,0.25)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, h / 2);
          ctx.lineTo(w, h / 2);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(76,201,240,0.18)';
          var i, p1, p2;
          for (i = -8; i <= 8; i++) {
            p1 = project(i, -1.68, -1.2, fovW, w, h);
            p2 = project(i, -1.68, -14, fovW, w, h);
            ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
          }
          for (i = 1; i <= 14; i++) {
            p1 = project(-8, -1.68, -i, fovW, w, h);
            p2 = project(8, -1.68, -i, fovW, w, h);
            ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
          }
          var root = [0.118, -0.122, -state.weaponZ];
          var segs = [
            { a: [0, 0, 0.12], b: [0, 0, 0.30], c: '#7c5cff', w: 0.035 },
            { a: [0, 0.01, -0.10], b: [0, 0.01, 0.10], c: '#93a4c3', w: 0.045 },
            { a: [0, 0.01, -0.25], b: [0, 0.01, -0.40], c: '#4cc9f0', w: 0.04 },
            { a: [0, 0, -0.40], b: [0, 0, -0.53], c: '#e8eefb', w: 0.018 },
            { a: [0, -0.02, -0.0665], b: [0, -0.20, -0.0665], c: '#ffb703', w: 0.03 },
            { a: [0, -0.02, 0.073], b: [0, -0.10, 0.073], c: '#7c5cff', w: 0.03 },
            { a: [0, 0.0435, 0.02], b: [0, 0.085, 0.02], c: '#3ddc97', w: 0.03 },
          ];
          ctx.lineCap = 'round';
          segs.forEach(function (seg) {
            var ax = seg.a[0] + root[0], ay = seg.a[1] + root[1], az = seg.a[2] + root[2];
            var bx = seg.b[0] + root[0], by = seg.b[1] + root[1], bz = seg.b[2] + root[2];
            if (state.separate) { ax *= s; ay *= s; bx *= s; by *= s; }
            var pa = project(ax, ay, az, fovW, w, h);
            var pb = project(bx, by, bz, fovW, w, h);
            var width = Math.max(2, (seg.w * w) / (Math.abs(az) * Math.tan(fovW / 2) * 2));
            ctx.strokeStyle = seg.c;
            ctx.lineWidth = width;
            ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
          });
          var ix = 12, iy = 12, iw = 150, ih = 86;
          ctx.fillStyle = 'rgba(7,11,22,0.78)';
          ctx.strokeStyle = 'rgba(42,63,107,0.9)';
          ctx.lineWidth = 1;
          T.roundRect(ctx, ix, iy, iw, ih, 8);
          ctx.fill(); ctx.stroke();
          var ox = ix + 18, oy = iy + ih / 2;
          var len = 100;
          var maxTan = Math.max(Math.tan(fovW / 2), Math.tan(fovV / 2));
          var yScale = (ih / 2 - 6) / (maxTan * len);
          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(ox, oy); ctx.lineTo(ox + len, oy - Math.tan(fovW / 2) * len * yScale);
          ctx.moveTo(ox, oy); ctx.lineTo(ox + len, oy + Math.tan(fovW / 2) * len * yScale);
          ctx.stroke();
          ctx.strokeStyle = '#ffb703';
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(ox, oy); ctx.lineTo(ox + len, oy - Math.tan(fovV / 2) * len * yScale);
          ctx.moveTo(ox, oy); ctx.lineTo(ox + len, oy + Math.tan(fovV / 2) * len * yScale);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#4cc9f0';
          ctx.font = '10px ui-monospace, monospace';
          ctx.fillText('世界 ' + state.worldFov + '°', ix + 8, iy + 14);
          ctx.fillStyle = '#ffb703';
          ctx.fillText('视图 ' + state.viewFov + '°', ix + 8, iy + 28);
          ctx.fillStyle = '#e8eefb';
          ctx.font = '12px ui-monospace, monospace';
          ctx.textAlign = 'right';
          ctx.fillText('s = ' + T.fmt(s, 3) + (state.separate ? '  (x/y 已缩放)' : '  (未缩放)'), w - 12, h - 12);
          ctx.textAlign = 'left';
          frameCount++;
          if (frameCount % 10 === 0) updateReadout();
        }

        T.canvas2d(canvas, draw, { animate: true });
        var controls = T.controls(controlsEl, [
          { type: 'slider', name: 'worldFov', label: '世界 FOV (°)', min: 40, max: 110, step: 1, value: state.worldFov, format: function (v) { return T.fmt(v, 0) + '°'; }, onInput: function (v) { state.worldFov = v; updateReadout(); } },
          { type: 'slider', name: 'viewFov', label: '视图 FOV (°)', min: 30, max: 90, step: 1, value: state.viewFov, format: function (v) { return T.fmt(v, 0) + '°'; }, onInput: function (v) { state.viewFov = v; updateReadout(); } },
          { type: 'slider', name: 'weaponZ', label: '武器距离 |z| (m)', min: 0.2, max: 0.8, step: 0.01, value: state.weaponZ, format: function (v) { return T.fmt(v, 2) + ' m'; }, onInput: function (v) { state.weaponZ = v; updateReadout(); } },
          { type: 'toggle', name: 'separate', label: '分离视图 FOV（缩放 x/y）', value: state.separate, onInput: function (v) { state.separate = v; updateReadout(); } },
          { type: 'button', name: 'reset', label: '恢复 Saltline 值 (74° / 54°)', onClick: function () { state.worldFov = 74; state.viewFov = 54; state.weaponZ = 0.275; state.separate = true; controls.set('worldFov', 74); controls.set('viewFov', 54); controls.set('weaponZ', 0.275); controls.set('separate', true); updateReadout(); } },
        ]);
        updateReadout();
      })();

      // ---- Demo 2: exploded rifle ----
      (function () {
        var canvas = root.querySelector('#ch21-rifle-canvas');
        var controlsEl = root.querySelector('#ch21-rifle-controls');
        var readoutEl = root.querySelector('#ch21-rifle-readout');
        var captionEl = root.querySelector('#ch21-rifle-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { explode: 0, part: 'all', labels: true };
        var PARTS = [
          { id: 'stock', name: '枪托', mat: 'polymer', spec: 'z 0.146 → 0.334 · y -0.101 → 0.024', ex: [-0.04, -0.04] },
          { id: 'receiver', name: '机匣', mat: 'anodized / phosphate', spec: 'z -0.10 → 0.10 · y -0.02 → 0.034', ex: [0, 0] },
          { id: 'rail', name: '导轨', mat: 'anodized', spec: 'z -0.397 → 0.096 · y 0.0398 → 0.0435', ex: [0, 0.06] },
          { id: 'sight', name: '反射瞄具', mat: 'anodized', spec: 'sightY 0.069 · window 6 边形', ex: [0, 0.12] },
          { id: 'lens', name: '镜片', mat: 'lens shader', spec: 'lensF 0.0285 · 窗口缩放 1.01', ex: [0, 0.17] },
          { id: 'bolt', name: '枪机', mat: 'phosphate', spec: 'boltTravel 0.062 · handlePos [-0.026, 0.007, -0.078]', ex: [0, 0.03] },
          { id: 'handguard', name: '护木', mat: 'anodized', spec: 'z -0.398 → -0.101 · r 0.021', ex: [0, -0.06] },
          { id: 'barrel', name: '枪管', mat: 'phosphate', spec: 'z -0.461 → -0.095 · r 0.009–0.0115', ex: [0, -0.10] },
          { id: 'muzzle', name: '制退器', mat: 'phosphate', spec: 'muzzle [0, 0, -0.531]', ex: [0, -0.14] },
          { id: 'grip', name: '握把', mat: 'polymer', spec: 'z -0.033 → 0.041 · squeeze 0.86', ex: [0, -0.08] },
          { id: 'magazine', name: '弹匣', mat: 'polymerTan', spec: 'magPos [0, -0.02, -0.0665] · D(X)=1.5·max(0,X-0.07)²', ex: [0, -0.12] },
          { id: 'hands', name: '双手', mat: 'glove_fabric', spec: 'trigger [0, -0.1, 0.073] · support [0, 0, -0.255]', ex: [0, -0.16] },
        ];
        var partById = {};
        PARTS.forEach(function (p) { partById[p.id] = p; });

        function updateReadout() {
          var p = partById[state.part];
          if (p) {
            readoutEl.innerHTML =
              '<span class="kv"><span class="k">部件</span><span class="v good">' + p.name + '</span></span>' +
              '<span class="kv"><span class="k">材质</span><span class="v">' + p.mat + '</span></span>' +
              '<span class="kv"><span class="k">尺寸</span><span class="v">' + p.spec + '</span></span>' +
              '<span class="kv"><span class="k">爆炸</span><span class="v">' + T.fmt(state.explode * 100, 0) + '%</span></span>';
            if (captionEl) captionEl.textContent = p.name + ' · ' + p.mat;
          } else {
            readoutEl.innerHTML =
              '<span class="kv"><span class="k">部件</span><span class="v good">全部</span></span>' +
              '<span class="kv"><span class="k">材质桶</span><span class="v">7 个（ano / gun / poly / plain / bolt / mag / round）</span></span>' +
              '<span class="kv"><span class="k">网格</span><span class="v">13 个</span></span>' +
              '<span class="kv"><span class="k">枪口</span><span class="v">z = -0.531</span></span>' +
              '<span class="kv"><span class="k">枪机行程</span><span class="v">0.062 m</span></span>' +
              '<span class="kv"><span class="k">爆炸</span><span class="v">' + T.fmt(state.explode * 100, 0) + '%</span></span>';
            if (captionEl) captionEl.textContent = '全部部件 · 7 个材质桶';
          }
        }

        function draw(ctx, w, h) {
          var scale = Math.min(w / 1.0, h / 0.62);
          var cx = w / 2;
          var cy = h * 0.5;
          function X(z) { return cx + (-z) * scale; }
          function Y(y) { return cy - y * scale; }
          function rect(z0, z1, y0, y1, ox, oy, fill, stroke, rx) {
            var x = X(z1) + ox;
            var y = Y(y1) + oy;
            var rw = X(z0) - X(z1);
            var rh = Y(y0) - Y(y1);
            ctx.fillStyle = fill;
            ctx.strokeStyle = stroke;
            ctx.lineWidth = 1.2;
            T.roundRect(ctx, x, y, rw, rh, rx || 2);
            ctx.fill(); ctx.stroke();
          }
          function poly(points, ox, oy, fill, stroke) {
            ctx.beginPath();
            points.forEach(function (p, idx) {
              var px = X(p[0]) + ox;
              var py = Y(p[1]) + oy;
              if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            });
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.strokeStyle = stroke;
            ctx.lineWidth = 1.2;
            ctx.fill(); ctx.stroke();
          }
          function offsetOf(id) {
            var p = partById[id];
            return [p.ex[0] * state.explode * scale, -p.ex[1] * state.explode * scale];
          }
          function beginPart(id) {
            var dim = state.part !== 'all' && state.part !== id;
            ctx.globalAlpha = dim ? 0.22 : 1;
            if (state.part === id) {
              ctx.shadowColor = '#4cc9f0';
              ctx.shadowBlur = 14;
            } else {
              ctx.shadowBlur = 0;
            }
          }
          function endPart() {
            ctx.shadowBlur = 0;
            ctx.globalAlpha = 1;
          }

          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);
          // subtle grid
          ctx.strokeStyle = 'rgba(42,63,107,0.35)';
          ctx.lineWidth = 1;
          for (var gx = 0; gx < w; gx += 40) {
            ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
          }
          for (var gy = 0; gy < h; gy += 40) {
            ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
          }

          var o, i, z, y;
          // stock
          beginPart('stock'); o = offsetOf('stock');
          poly([[0.146, 0.024], [0.3, 0.024], [0.331, 0.014], [0.334, -0.086], [0.318, -0.101], [0.29, -0.096], [0.232, -0.04], [0.146, -0.024]], o[0], o[1], 'rgba(30,47,82,0.9)', '#7c5cff');
          endPart();
          // receiver
          beginPart('receiver'); o = offsetOf('receiver');
          rect(-0.1, 0.1, -0.02, 0.034, o[0], o[1], 'rgba(58,74,102,0.92)', '#93a4c3', 3);
          ctx.strokeStyle = '#93a4c3';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(X(-0.02) + o[0], Y(-0.02) + o[1]);
          ctx.quadraticCurveTo(X(0.005) + o[0], Y(-0.075) + o[1], X(0.03) + o[0], Y(-0.02) + o[1]);
          ctx.stroke();
          endPart();
          // rail
          beginPart('rail'); o = offsetOf('rail');
          rect(-0.397, 0.096, 0.0398, 0.0435, o[0], o[1], 'rgba(42,63,107,0.92)', '#4cc9f0', 1);
          ctx.strokeStyle = 'rgba(76,201,240,0.6)';
          ctx.lineWidth = 1;
          for (i = 0; i < 20; i++) {
            z = -0.39 + i * 0.024;
            ctx.beginPath();
            ctx.moveTo(X(z) + o[0], Y(0.0435) + o[1]);
            ctx.lineTo(X(z) + o[0], Y(0.0398) + o[1]);
            ctx.stroke();
          }
          endPart();
          // sight
          beginPart('sight'); o = offsetOf('sight');
          rect(0.001, 0.041, 0.0435, 0.0527, o[0], o[1], 'rgba(42,63,107,0.92)', '#4cc9f0', 2);
          rect(-0.034, -0.008, 0.0525, 0.0842, o[0], o[1], 'rgba(42,63,107,0.92)', '#4cc9f0', 3);
          endPart();
          // lens
          beginPart('lens'); o = offsetOf('lens');
          rect(-0.032, -0.025, 0.057, 0.081, o[0], o[1], 'rgba(255,107,107,0.55)', '#ff6b6b', 2);
          endPart();
          // bolt
          beginPart('bolt'); o = offsetOf('bolt');
          rect(-0.06, 0.058, -0.0124, 0.0124, o[0], o[1], 'rgba(90,107,138,0.95)', '#e8eefb', 3);
          ctx.fillStyle = '#e8eefb';
          ctx.beginPath();
          ctx.arc(X(-0.078) + o[0], Y(0.007) + o[1], 4, 0, Math.PI * 2);
          ctx.fill();
          endPart();
          // handguard
          beginPart('handguard'); o = offsetOf('handguard');
          rect(-0.398, -0.101, -0.021, 0.021, o[0], o[1], 'rgba(42,63,107,0.92)', '#4cc9f0', 5);
          ctx.fillStyle = 'rgba(10,16,32,0.55)';
          for (i = 0; i < 6; i++) {
            z = -0.37 + i * 0.045;
            T.roundRect(ctx, X(z) - 5 + o[0], Y(0.008) + o[1], 10, 0.016 * scale, 3);
            ctx.fill();
          }
          endPart();
          // barrel
          beginPart('barrel'); o = offsetOf('barrel');
          rect(-0.461, -0.095, -0.0115, 0.0115, o[0], o[1], 'rgba(90,107,138,0.95)', '#93a4c3', 2);
          endPart();
          // muzzle
          beginPart('muzzle'); o = offsetOf('muzzle');
          rect(-0.5305, -0.459, -0.0116, 0.0116, o[0], o[1], 'rgba(58,74,102,0.95)', '#93a4c3', 2);
          ctx.strokeStyle = '#0a1020';
          ctx.lineWidth = 2;
          for (i = 0; i < 3; i++) {
            z = -0.515 + i * 0.018;
            ctx.beginPath();
            ctx.moveTo(X(z) + o[0], Y(0.0116) + o[1]);
            ctx.lineTo(X(z) + o[0], Y(-0.0116) + o[1]);
            ctx.stroke();
          }
          endPart();
          // grip
          beginPart('grip'); o = offsetOf('grip');
          poly([[-0.033, -0.056], [-0.033, -0.093], [-0.024, -0.1005], [0.031, -0.1005], [0.041, -0.09], [0.041, -0.06]], o[0], o[1], 'rgba(30,47,82,0.9)', '#7c5cff');
          endPart();
          // magazine
          beginPart('magazine'); o = offsetOf('magazine');
          var magPts = [];
          for (i = 0; i <= 12; i++) {
            var Xv = -0.004 + (0.212 + 0.004) * i / 12;
            var D = 1.5 * Math.pow(Math.max(0, Xv - 0.07), 2);
            magPts.push([-0.0665 - D + 0.0298, -0.02 - Xv]);
          }
          for (i = 12; i >= 0; i--) {
            var Xv2 = -0.004 + (0.212 + 0.004) * i / 12;
            var D2 = 1.5 * Math.pow(Math.max(0, Xv2 - 0.07), 2);
            magPts.push([-0.0665 - D2 - 0.0298, -0.02 - Xv2]);
          }
          poly(magPts, o[0], o[1], 'rgba(107,90,58,0.88)', '#ffb703');
          endPart();
          // hands
          beginPart('hands'); o = offsetOf('hands');
          ctx.fillStyle = 'rgba(138,106,74,0.6)';
          ctx.strokeStyle = '#ffb703';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.ellipse(X(0.073) + o[0], Y(-0.1) + o[1], 14, 10, 0, 0, Math.PI * 2);
          ctx.fill(); ctx.stroke();
          ctx.beginPath();
          ctx.ellipse(X(-0.255) + o[0], Y(0) + o[1], 14, 10, 0, 0, Math.PI * 2);
          ctx.fill(); ctx.stroke();
          endPart();

          // labels
          if (state.labels) {
            ctx.font = '10px ui-monospace, monospace';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#93a4c3';
            PARTS.forEach(function (p) {
              var po = offsetOf(p.id);
              var lx, ly;
              if (p.id === 'stock') { lx = X(0.24) + po[0]; ly = Y(-0.04) + po[1] + 20; }
              else if (p.id === 'receiver') { lx = X(0) + po[0]; ly = Y(0.034) + po[1] - 8; }
              else if (p.id === 'rail') { lx = X(-0.15) + po[0]; ly = Y(0.0435) + po[1] - 8; }
              else if (p.id === 'sight') { lx = X(-0.02) + po[0]; ly = Y(0.0842) + po[1] - 8; }
              else if (p.id === 'lens') { lx = X(-0.0285) + po[0] + 40; ly = Y(0.069) + po[1] - 16; }
              else if (p.id === 'bolt') { lx = X(0) + po[0] - 34; ly = Y(0.01) + po[1] + 4; }
              else if (p.id === 'handguard') { lx = X(-0.22) + po[0]; ly = Y(-0.021) + po[1] + 30; }
              else if (p.id === 'barrel') { lx = X(-0.33) + po[0]; ly = Y(-0.0115) + po[1] + 46; }
              else if (p.id === 'muzzle') { lx = X(-0.495) + po[0]; ly = Y(-0.0116) + po[1] + 30; }
              else if (p.id === 'grip') { lx = X(0.004) + po[0]; ly = Y(-0.1005) + po[1] + 16; }
              else if (p.id === 'magazine') { lx = X(-0.08) + po[0]; ly = Y(-0.212) + po[1] + 16; }
              else { lx = X(0.073) + po[0]; ly = Y(-0.1) + po[1] + 22; }
              lx = clamp(lx, 24, w - 24);
              ly = clamp(ly, 12, h - 6);
              ctx.fillText(p.name, lx, ly);
            });
          }
          // axis hint
          ctx.textAlign = 'left';
          ctx.fillStyle = '#6b7c9c';
          ctx.font = '10px ui-monospace, monospace';
          ctx.fillText('前向 -Z → 右 · +Y ↑ · 单位：米', 12, h - 12);
        }

        var view = T.canvas2d(canvas, draw, { animate: false });
        var controls = T.controls(controlsEl, [
          { type: 'slider', name: 'explode', label: '爆炸程度', min: 0, max: 1, step: 0.01, value: state.explode, format: function (v) { return T.fmt(v * 100, 0) + '%'; }, onInput: function (v) { state.explode = v; updateReadout(); view.redraw(); } },
          { type: 'select', name: 'part', label: '高亮部件', value: state.part, options: [{ value: 'all', label: '全部' }].concat(PARTS.map(function (p) { return { value: p.id, label: p.name }; })), onInput: function (v) { state.part = v; updateReadout(); view.redraw(); } },
          { type: 'toggle', name: 'labels', label: '显示标注', value: state.labels, onInput: function (v) { state.labels = v; view.redraw(); } },
        ]);
        updateReadout();
      })();

      // ---- Demo 3: spring-damper graph ----
      (function () {
        var canvas = root.querySelector('#ch21-spring-canvas');
        var controlsEl = root.querySelector('#ch21-spring-controls');
        var readoutEl = root.querySelector('#ch21-spring-readout');
        var captionEl = root.querySelector('#ch21-spring-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { k: 520, c: 30, impulse: 1.5, auto: false };
        var sim = { x: 0, v: 0, t: 0, hist: [], autoTimer: 0 };
        var frameCount = 0;

        function fire() { sim.v += state.impulse; }
        function reset() { sim.x = 0; sim.v = 0; sim.t = 0; sim.hist = []; sim.autoTimer = 0; }

        function updateReadout() {
          var w0 = Math.sqrt(state.k);
          var zeta = state.c / (2 * Math.sqrt(state.k));
          var type = zeta < 0.999 ? '欠阻尼' : zeta <= 1.001 ? '临界阻尼' : '过阻尼';
          var peak = 0;
          for (var i = 0; i < sim.hist.length; i++) peak = Math.max(peak, Math.abs(sim.hist[i].x));
          var settle = zeta < 0.999 ? (zeta < 0.001 ? Infinity : 4 / (zeta * w0)) : 4 / w0;
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">ω₀ = √k</span><span class="v">' + T.fmt(w0, 2) + ' rad/s</span></span>' +
            '<span class="kv"><span class="k">ζ = c/(2√k)</span><span class="v ' + (zeta < 0.999 ? 'warn' : 'good') + '">' + T.fmt(zeta, 3) + ' · ' + type + '</span></span>' +
            '<span class="kv"><span class="k">峰值 |x|</span><span class="v">' + T.fmt(peak, 4) + '</span></span>' +
            '<span class="kv"><span class="k">当前 x</span><span class="v">' + T.fmt(sim.x, 4) + '</span></span>' +
            '<span class="kv"><span class="k">当前 v</span><span class="v">' + T.fmt(sim.v, 3) + '</span></span>' +
            '<span class="kv"><span class="k">2% 稳定时间 ≈</span><span class="v">' + (isFinite(settle) ? T.fmt(settle, 2) + ' s' : '∞（不衰减）') + '</span></span>';
          if (captionEl) captionEl.textContent = 'ζ = ' + T.fmt(zeta, 3) + ' · ' + type;
        }

        function draw(ctx, w, h, time, dt) {
          if (state.auto) {
            sim.autoTimer += dt;
            if (sim.autoTimer >= 1.2) { sim.autoTimer = 0; fire(); }
          }
          var n = dt > 0.012 ? Math.ceil(dt / 0.008) : 1;
          var step = dt / n;
          for (var i = 0; i < n; i++) {
            sim.v += ((0 - sim.x) * state.k - sim.v * state.c) * step;
            sim.x += sim.v * step;
          }
          sim.t += dt;
          sim.hist.push({ t: sim.t, x: sim.x });
          while (sim.hist.length > 0 && sim.hist[0].t < sim.t - 1.5) sim.hist.shift();

          ctx.fillStyle = '#060a14';
          ctx.fillRect(0, 0, w, h);
          var topH = h * 0.42;
          var wallX = 30, massX = 150, massW = 52, massY = topH * 0.28, massH = topH * 0.44;
          var offset = clamp(sim.x * 1200, -70, 70);
          ctx.strokeStyle = '#93a4c3';
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(wallX, massY - 10); ctx.lineTo(wallX, massY + massH + 10); ctx.stroke();
          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          var sx0 = wallX, sx1 = massX + offset, sy = massY + massH * 0.3;
          ctx.moveTo(sx0, sy);
          var coils = 8;
          for (var c = 1; c <= coils; c++) {
            var xx = sx0 + (sx1 - sx0) * (c / coils);
            var yy = sy + (c % 2 === 0 ? -10 : 10);
            ctx.lineTo(xx, yy);
          }
          ctx.lineTo(sx1, sy);
          ctx.stroke();
          ctx.strokeStyle = '#ffb703';
          ctx.beginPath();
          var dy = massY + massH * 0.72;
          ctx.moveTo(wallX, dy); ctx.lineTo(wallX + 30, dy);
          ctx.stroke();
          ctx.strokeRect(wallX + 30, dy - 10, 34, 20);
          ctx.beginPath(); ctx.moveTo(wallX + 64, dy); ctx.lineTo(sx1, dy); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(sx1, dy - 10); ctx.lineTo(sx1, dy + 10); ctx.stroke();
          ctx.fillStyle = 'rgba(124,92,255,0.18)';
          ctx.strokeStyle = '#7c5cff';
          ctx.lineWidth = 1.8;
          T.roundRect(ctx, massX + offset, massY, massW, massH, 6);
          ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#c9b8ff';
          ctx.font = '12px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText('m', massX + offset + massW / 2, massY + massH / 2 + 4);
          ctx.strokeStyle = '#3ddc97';
          ctx.setLineDash([4, 4]);
          ctx.beginPath(); ctx.moveTo(massX, massY - 8); ctx.lineTo(massX, massY + massH + 8); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#4cc9f0'; ctx.textAlign = 'left';
          ctx.fillText('k = ' + state.k, wallX + 8, massY - 4);
          ctx.fillStyle = '#ffb703';
          ctx.fillText('c = ' + state.c, wallX + 8, dy + 24);
          ctx.fillStyle = '#93a4c3';
          ctx.fillText('x = ' + T.fmt(sim.x, 4), wallX + 8, massY + massH + 18);

          var gx = 40, gy = topH + 20, gw = w - 80, gh = h - gy - 34;
          ctx.fillStyle = 'rgba(10,16,32,0.5)';
          ctx.strokeStyle = '#1e2f52';
          ctx.lineWidth = 1;
          ctx.fillRect(gx, gy, gw, gh);
          ctx.strokeRect(gx, gy, gw, gh);
          var maxAbs = 0.02;
          for (var j = 0; j < sim.hist.length; j++) maxAbs = Math.max(maxAbs, Math.abs(sim.hist[j].x));
          var yMax = maxAbs * 1.25;
          var t0 = Math.max(0, sim.t - 1.5);
          var t1 = Math.max(1.5, sim.t);
          function gxOf(t) { return gx + ((t - t0) / (t1 - t0)) * gw; }
          function gyOf(v) { return gy + gh / 2 - (v / yMax) * (gh / 2); }
          ctx.strokeStyle = '#2a3f6b';
          ctx.beginPath(); ctx.moveTo(gx, gyOf(0)); ctx.lineTo(gx + gw, gyOf(0)); ctx.stroke();
          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (var k = 0; k < sim.hist.length; k++) {
            var pt = sim.hist[k];
            var px = gxOf(pt.t), py = gyOf(pt.x);
            if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.stroke();
          if (sim.hist.length > 0) {
            var last = sim.hist[sim.hist.length - 1];
            ctx.fillStyle = '#ffb703';
            ctx.beginPath(); ctx.arc(gxOf(last.t), gyOf(last.x), 4, 0, Math.PI * 2); ctx.fill();
          }
          ctx.fillStyle = '#93a4c3';
          ctx.font = '10px ui-monospace, monospace';
          ctx.textAlign = 'left';
          ctx.fillText('x(t)', gx + 6, gy + 14);
          ctx.textAlign = 'right';
          ctx.fillText('t (s)', gx + gw, gy + gh + 16);
          ctx.fillText('±' + T.fmt(yMax, 3), gx + gw, gy + 14);
          frameCount++;
          if (frameCount % 5 === 0) updateReadout();
        }

        T.canvas2d(canvas, draw, { animate: true });
        T.controls(controlsEl, [
          { type: 'slider', name: 'k', label: '刚度 k', min: 50, max: 800, step: 10, value: state.k, format: function (v) { return T.fmt(v, 0); }, onInput: function (v) { state.k = v; updateReadout(); } },
          { type: 'slider', name: 'c', label: '阻尼 c', min: 0, max: 80, step: 1, value: state.c, format: function (v) { return T.fmt(v, 0); }, onInput: function (v) { state.c = v; updateReadout(); } },
          { type: 'slider', name: 'impulse', label: '冲量 J (Δv)', min: 0.5, max: 4, step: 0.1, value: state.impulse, format: function (v) { return T.fmt(v, 1); }, onInput: function (v) { state.impulse = v; } },
          { type: 'toggle', name: 'auto', label: '自动连发（每 1.2s）', value: state.auto, onInput: function (v) { state.auto = v; } },
          { type: 'button', name: 'fire', label: '施加冲量', onClick: function () { fire(); } },
          { type: 'button', name: 'reset', label: '重置', onClick: function () { reset(); updateReadout(); } },
        ]);
        updateReadout();
      })();

      // ---- Demo 4: rig animation ----
      (function () {
        var canvas = root.querySelector('#ch21-rig-canvas');
        var controlsEl = root.querySelector('#ch21-rig-controls');
        var readoutEl = root.querySelector('#ch21-rig-readout');
        var captionEl = root.querySelector('#ch21-rig-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { speed: 0, recoil: 1, ads: false, sprint: false, autoFire: false, autoSway: true };
        var rig = {
          t: 0, cooldown: 0, ammo: 30, magSize: 30, reserve: 120,
          adsLin: 0, adsE: 0, sprintT: 0, reload: null, reloadW: 0, rackW: 0, reloadNn: 0,
          bobPhase: 0, bobAmt: 0, finger: 0, boltT: 9, boltLocked: false,
          flashT: 0, flashDur: 0.05, heat: 0, lastShot: -9, burst: 0,
          kZ: makeSpring(520, 30), kP: makeSpring(380, 26), kY: makeSpring(300, 22), kR: makeSpring(300, 20),
          swY: makeSpring(110, 15), swP: makeSpring(110, 15), jY: makeSpring(140, 13), jP: makeSpring(140, 13), bump: makeSpring(600, 30),
          dragX: 0, dragY: 0, dragging: false,
          state: 'idle', flashSeed: 0, flashJet: 1, flashRotZ: 0, flashScale: [1, 1, 1],
          boltZ: 0, flashInt: 0, flashHeat: 0,
          root: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 },
        };
        var frameCount = 0;
        var FOV_W = (74 * Math.PI) / 180;
        var FOV_V = (54 * Math.PI) / 180;
        var SCALE = Math.tan(FOV_W / 2) / Math.tan(FOV_V / 2);

        function fireShot() {
          if (rig.reload) return;
          if (rig.ammo <= 0) { rig.bump.v -= 0.08; return; }
          rig.ammo--;
          rig.burst++;
          rig.lastShot = rig.t;
          rig.heat = Math.min(1.3, rig.heat + 0.05);
          rig.cooldown = 60 / 720;
          var bt = lerp(1, 0.55, rig.adsE);
          rig.kZ.v += 1.5 * lerp(1, 0.6, rig.adsE) * state.recoil;
          rig.kP.v += 1.5 * bt * state.recoil;
          rig.kY.v += (Math.random() - 0.5) * 1 * bt * state.recoil;
          rig.kR.v += (Math.random() - 0.5) * 1.8 * bt * state.recoil;
          rig.flashT = rig.flashDur = 0.036 + Math.random() * 0.02;
          rig.flashSeed = Math.random() * 100;
          rig.flashJet = 0.6 + Math.random() * 0.6;
          rig.flashRotZ = (Math.random() - 0.5) * 0.4;
          var Rs = (0.8 + Math.random() * 0.5) * lerp(1, 0.62, rig.adsE);
          rig.flashScale = [Rs, Rs, Rs * (0.8 + Math.random() * 0.5)];
          rig.boltT = 0;
          if (rig.ammo <= 0) rig.boltLocked = true;
        }

        function startReload(empty) {
          if (rig.reload) return;
          if (!empty && rig.ammo >= rig.magSize) return;
          if (rig.reserve <= 0) return;
          if (empty) { rig.ammo = 0; rig.boltLocked = true; }
          rig.reload = { t: 0, T: empty ? 2.72 : 2.1, empty: empty, f: {} };
          rig.reloadW = 0;
          rig.rackW = 0;
          rig.reloadNn = 0;
        }

        function resetRig() {
          rig.t = 0; rig.cooldown = 0; rig.ammo = 30; rig.reserve = 120;
          rig.adsLin = 0; rig.adsE = 0; rig.sprintT = 0; rig.reload = null;
          rig.reloadW = 0; rig.rackW = 0; rig.reloadNn = 0;
          rig.bobPhase = 0; rig.bobAmt = 0; rig.finger = 0; rig.boltT = 9; rig.boltLocked = false;
          rig.flashT = 0; rig.heat = 0; rig.lastShot = -9; rig.burst = 0;
          ['kZ', 'kP', 'kY', 'kR', 'swY', 'swP', 'jY', 'jP', 'bump'].forEach(function (key) {
            rig[key].x = 0; rig[key].v = 0;
          });
          rig.dragX = 0; rig.dragY = 0; rig.dragging = false;
          rig.state = 'idle';
        }

        function updateRig(dt) {
          rig.t += dt;
          var sprinting = state.sprint && !state.ads && !rig.reload && !state.autoFire;
          rig.sprintT = damp(rig.sprintT, sprinting ? 1 : 0, 9, dt);
          var adsOn = state.ads && !rig.reload && rig.sprintT < 0.35;
          rig.adsLin = clamp(rig.adsLin + (adsOn ? dt : -dt) / 0.18, 0, 1);
          rig.adsE = smoother(rig.adsLin);
          if (rig.reload) {
            var r = rig.reload;
            r.t += dt;
            var Pt = r.t;
            if (Pt >= 0.47 && !r.f.magout) { r.f.magout = 1; rig.bump.v -= 0.25; }
            if (Pt >= 1.345 && !r.f.magin) {
              r.f.magin = 1;
              rig.bump.v += 0.55;
              rig.ammo = rig.magSize;
              if (!r.empty) rig.boltLocked = false;
            }
            if (Pt >= 1.5 && !r.f.tap) { r.f.tap = 1; rig.bump.v += 0.4; }
            var nn = 0;
            if (r.empty) {
              if (Pt >= 2.02) {
                nn = Pt < 2.14 ? smoother((Pt - 2.02) / 0.12) : Pt < 2.19 ? 1 : Math.max(0, 1 - (Pt - 2.19) / 0.035);
              }
              if (Pt >= 2.19 && !r.f.bolt) {
                r.f.bolt = 1;
                rig.boltLocked = false;
                rig.bump.v += 0.3;
                rig.kZ.v -= 0.5;
              }
            }
            var ss = smoother(Pt / 0.3);
            var Hs = 1 - smoother((Pt - (r.T - 0.46)) / 0.4);
            rig.reloadW = Math.min(ss, Hs);
            rig.rackW = r.empty ? smoother((Pt - 1.62) / 0.3) * Hs : 0;
            rig.reloadNn = nn;
            if (Pt >= r.T) {
              rig.reload = null;
              rig.reloadW = 0;
              rig.rackW = 0;
              rig.reloadNn = 0;
              rig.ammo = rig.magSize;
              rig.boltLocked = false;
            }
          }
          rig.cooldown -= dt;
          if (state.autoFire && !rig.reload && rig.sprintT < 0.45 && rig.cooldown <= 0) {
            if (rig.ammo > 0) fireShot();
            else { rig.bump.v -= 0.08; rig.cooldown = 0.32; }
          }
          if (rig.t - rig.lastShot > 0.24) rig.burst = 0;
          rig.heat = Math.max(0, rig.heat - dt * 0.2);
          var speed = state.speed;
          rig.bobAmt = damp(rig.bobAmt, saturate(speed / 3.6), 8, dt);
          rig.bobPhase += dt * (speed > 0.3 ? 5.2 + speed * 1.55 : 0);
          var lx = rig.dragging ? rig.dragX : (state.autoSway ? Math.sin(rig.t * 1.3) * 0.12 : 0);
          var ly = rig.dragging ? rig.dragY : (state.autoSway ? Math.cos(rig.t * 0.9) * 0.08 : 0);
          if (rig.dragging) {
            rig.dragX = damp(rig.dragX, 0, 12, dt);
            rig.dragY = damp(rig.dragY, 0, 12, dt);
          }
          var pe = lerp(1, 0.4, rig.adsE);
          rig.swY.v += clamp(lx, -0.2, 0.2) * 3.2 * pe;
          rig.swP.v += clamp(ly, -0.2, 0.2) * 2.6 * pe;
          stepSpring(rig.swY, 0, dt);
          stepSpring(rig.swP, 0, dt);
          rig.swY.x = clamp(rig.swY.x, -0.09, 0.09);
          rig.swP.x = clamp(rig.swP.x, -0.07, 0.07);
          stepSpring(rig.kZ, 0, dt);
          stepSpring(rig.kP, 0, dt);
          stepSpring(rig.kY, 0, dt);
          stepSpring(rig.kR, 0, dt);
          stepSpring(rig.bump, 0, dt);
          stepSpring(rig.jY, 0, dt);
          stepSpring(rig.jP, 0, dt);
          rig.finger = damp(rig.finger, (state.autoFire || rig.t - rig.lastShot < 0.08) ? 1 : 0, 30, dt);
          rig.boltT += dt;
          var ya = 0.072;
          var ba = rig.boltT < ya ? Math.sin((Math.PI * rig.boltT) / ya) : 0;
          if (rig.boltLocked && rig.boltT > ya * 0.5) ba = Math.max(ba, 0.86);
          rig.boltZ = 0.062 * Math.max(ba * 0.95, rig.reloadNn);
          rig.flashT -= dt;
          rig.flashInt = rig.flashT > 0 ? 9.5 * Math.sqrt(Math.max(0, rig.flashT / rig.flashDur)) : 0;
          rig.flashHeat = saturate((rig.heat - 0.45) / 0.8) * 2.2;
          rig.state = rig.reload ? 'reloading' : rig.sprintT > 0.5 ? 'sprinting' : rig.t - rig.lastShot < 0.14 ? 'firing' : 'idle';
          var Zo = rig.bobPhase;
          var yr = rig.bobAmt * lerp(1, 0.12, rig.adsE) * (1 + rig.sprintT * 1.4);
          var lu = Math.sin(Zo) * 0.006 * yr;
          var de = (Math.sin(2 * Zo) * 0.0042 - Math.pow(0.5 + 0.5 * Math.cos(2 * Zo + 0.6), 4) * 0.0048) * yr;
          var te = lerp(1, 0.3, rig.adsE);
          var he = rig.t;
          var Le = 1 - rig.adsE;
          var ke = rig.adsE;
          var Ue = rig.sprintT;
          var ct = rig.reloadW;
          var De = rig.rackW;
          var eu = { p: [0.118, -0.122, -0.275], r: [0.034, 0.085, -0.03] };
          var qv = { p: [0, -0.069, -0.135], r: [0, 0, 0] };
          var tu = { p: [-0.035, 0.004, 0.03], r: [-0.04, 0.62, 0.26] };
          var nu = { p: [-0.03, 0.1, -0.02], r: [0.46, 0.22, -0.8] };
          rig.root.x = lerp(eu.p[0], qv.p[0], ke) + tu.p[0] * Ue + nu.p[0] * ct + lu + Math.sin(he * 0.85 + 1) * 0.0012 * te - rig.swY.x * 0.06;
          rig.root.y = lerp(eu.p[1], qv.p[1], ke) + tu.p[1] * Ue + nu.p[1] * ct + de + Math.sin(he * 1.7) * 0.0016 * te + rig.swP.x * 0.05 + rig.jY.x + rig.bump.x * 0.6;
          rig.root.z = lerp(eu.p[2], qv.p[2], ke) + tu.p[2] * Ue + nu.p[2] * ct + rig.kZ.x * 0.55;
          rig.root.rx = eu.r[0] * Le + tu.r[0] * Ue + nu.r[0] * ct - 0.16 * De + Math.sin(he * 1.7 + 0.8) * 0.0035 * te + Math.sin(2 * Zo + 0.5) * 0.008 * yr + rig.swP.x + rig.jP.x + rig.kP.x + rig.bump.x * 1.5;
          rig.root.ry = eu.r[1] * Le + tu.r[1] * Ue + nu.r[1] * ct + Math.sin(he * 0.6) * 0.002 * te + Math.sin(Zo) * 0.01 * yr + rig.swY.x + rig.kY.x;
          rig.root.rz = eu.r[2] * Le + tu.r[2] * Ue + nu.r[2] * ct + 0.62 * De + Math.sin(Zo) * 0.014 * yr + rig.swY.x * 0.7 + rig.kR.x + Math.sin(he * 0.5) * 0.004 * te;
        }

        function projectPoint(p, w, h) {
          var f = 1 / Math.tan(FOV_W / 2);
          var aspect = w / h;
          var z = p[2];
          if (z > -0.01) z = -0.01;
          var ndcX = (p[0] * f) / (aspect * (-z));
          var ndcY = (p[1] * f) / (-z);
          return [w / 2 + ndcX * w / 2, h / 2 - ndcY * h / 2, -z];
        }

        function transformPoint(x, y, z, m) {
          var p = M4.transformPoint(m, x, y, z);
          p[0] += rig.root.x; p[1] += rig.root.y; p[2] += rig.root.z;
          p[0] *= SCALE; p[1] *= SCALE;
          return p;
        }

        function updateReadout() {
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">状态</span><span class="v good">' + rig.state + '</span></span>' +
            '<span class="kv"><span class="k">ADS</span><span class="v">' + T.fmt(rig.adsE, 2) + '</span></span>' +
            '<span class="kv"><span class="k">冲刺</span><span class="v">' + T.fmt(rig.sprintT, 2) + '</span></span>' +
            '<span class="kv"><span class="k">换弹</span><span class="v">' + T.fmt(rig.reloadW, 2) + '</span></span>' +
            '<span class="kv"><span class="k">拉栓</span><span class="v">' + T.fmt(rig.rackW, 2) + '</span></span>' +
            '<span class="kv"><span class="k">枪机 z</span><span class="v">' + T.fmt(rig.boltZ, 3) + '</span></span>' +
            '<span class="kv"><span class="k">枪口焰</span><span class="v">' + T.fmt(rig.flashInt, 1) + '</span></span>' +
            '<span class="kv"><span class="k">弹药</span><span class="v">' + rig.ammo + ' / ' + rig.magSize + '</span></span>' +
            '<span class="kv"><span class="k">root.x / y / z</span><span class="v">' + T.fmt(rig.root.x, 3) + ' / ' + T.fmt(rig.root.y, 3) + ' / ' + T.fmt(rig.root.z, 3) + '</span></span>' +
            '<span class="kv"><span class="k">root.rx / ry / rz</span><span class="v">' + T.fmt(rig.root.rx, 3) + ' / ' + T.fmt(rig.root.ry, 3) + ' / ' + T.fmt(rig.root.rz, 3) + '</span></span>';
          if (captionEl) captionEl.textContent = 'state = ' + rig.state + ' · ADS ' + T.fmt(rig.adsE, 2);
        }

        function draw(ctx, w, h, time, dt) {
          updateRig(dt);
          var g = ctx.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, '#0a1224');
          g.addColorStop(0.55, '#101c36');
          g.addColorStop(1, '#060a14');
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = 'rgba(76,201,240,0.18)';
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
          var i, p1, p2;
          for (i = -6; i <= 6; i++) {
            p1 = projectPoint([i, -1.68, -1.2], w, h);
            p2 = projectPoint([i, -1.68, -12], w, h);
            ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
          }
          for (i = 1; i <= 12; i++) {
            p1 = projectPoint([-6, -1.68, -i], w, h);
            p2 = projectPoint([6, -1.68, -i], w, h);
            ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(232,238,251,0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(w / 2 - 8, h / 2); ctx.lineTo(w / 2 + 8, h / 2);
          ctx.moveTo(w / 2, h / 2 - 8); ctx.lineTo(w / 2, h / 2 + 8);
          ctx.stroke();
          var m = M4.multiply(M4.multiply(M4.rotateY(rig.root.ry), M4.rotateX(rig.root.rx)), M4.rotateZ(rig.root.rz));
          var magDrop = 0;
          if (rig.reload) {
            var rt = rig.reload.t;
            magDrop = smoother((rt - 0.47) / 0.25) * (1 - smoother((rt - 1.1) / 0.25));
          }
          var segs = [
            { a: [0, 0, 0.12], b: [0, 0, 0.30], c: '#7c5cff', w: 0.035 },
            { a: [0, 0.01, -0.10], b: [0, 0.01, 0.10], c: '#93a4c3', w: 0.045 },
            { a: [0, 0.01, -0.25], b: [0, 0.01, -0.40], c: '#4cc9f0', w: 0.04 },
            { a: [0, 0, -0.40], b: [0, 0, -0.53], c: '#e8eefb', w: 0.018 },
            { a: [0, -0.02 - 0.25 * magDrop, -0.0665], b: [0, -0.20 - 0.25 * magDrop, -0.0665], c: '#ffb703', w: 0.03 },
            { a: [0, -0.02, 0.073], b: [0, -0.10, 0.073], c: '#7c5cff', w: 0.03 },
            { a: [0, 0.0435, 0.02], b: [0, 0.085, 0.02], c: '#3ddc97', w: 0.03 },
            { a: [0, 0.01, -0.058 + rig.boltZ], b: [0, 0.01, 0.06 + rig.boltZ], c: '#e8eefb', w: 0.02 },
            { a: [0, -0.1, 0.073], b: [0, -0.1, 0.073], c: '#ffb703', w: 0.05, dot: true },
            { a: [0, -0.12 * rig.reloadW, -0.255 + 0.04 * rig.reloadW], b: [0, -0.12 * rig.reloadW, -0.255 + 0.04 * rig.reloadW], c: '#ffb703', w: 0.05, dot: true },
          ];
          var drawList = segs.map(function (seg) {
            var pa = transformPoint(seg.a[0], seg.a[1], seg.a[2], m);
            var pb = transformPoint(seg.b[0], seg.b[1], seg.b[2], m);
            var sa = projectPoint(pa, w, h);
            var sb = projectPoint(pb, w, h);
            return { seg: seg, sa: sa, sb: sb, depth: (sa[2] + sb[2]) / 2 };
          });
          drawList.sort(function (a, b) { return b.depth - a.depth; });
          ctx.lineCap = 'round';
          drawList.forEach(function (item) {
            var seg = item.seg;
            var sa = item.sa, sb = item.sb;
            var width = Math.max(2, (seg.w * w) / (item.depth * Math.tan(FOV_W / 2) * 2));
            if (seg.dot) {
              ctx.fillStyle = seg.c;
              ctx.beginPath(); ctx.arc(sa[0], sa[1], Math.max(3, width * 0.5), 0, Math.PI * 2); ctx.fill();
            } else {
              ctx.strokeStyle = seg.c;
              ctx.lineWidth = width;
              ctx.beginPath(); ctx.moveTo(sa[0], sa[1]); ctx.lineTo(sb[0], sb[1]); ctx.stroke();
            }
          });
          var lensP = transformPoint(0, 0.069, -0.0285, m);
          var lensS = projectPoint(lensP, w, h);
          ctx.fillStyle = 'rgba(255,107,107,0.95)';
          ctx.beginPath(); ctx.arc(lensS[0], lensS[1], 3, 0, Math.PI * 2); ctx.fill();
          var muzzleP = transformPoint(0, 0, -0.531, m);
          var muzzleS = projectPoint(muzzleP, w, h);
          if (rig.flashInt > 0.01) {
            var rad = Math.max(8, (0.12 * w) / (muzzleS[2] * Math.tan(FOV_W / 2) * 2) * (0.6 + rig.flashInt * 0.12));
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            var grad = ctx.createRadialGradient(muzzleS[0], muzzleS[1], 0, muzzleS[0], muzzleS[1], rad);
            grad.addColorStop(0, 'rgba(255,240,200,0.95)');
            grad.addColorStop(0.35, 'rgba(255,170,60,0.75)');
            grad.addColorStop(1, 'rgba(255,80,20,0)');
            ctx.fillStyle = grad;
            ctx.beginPath(); ctx.arc(muzzleS[0], muzzleS[1], rad, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = 'rgba(255,200,120,0.85)';
            ctx.lineWidth = 2;
            for (var r = 0; r < 8; r++) {
              var ang = rig.flashRotZ + r * Math.PI / 4;
              var len = rad * (r % 2 === 0 ? 1.25 : 0.75);
              ctx.beginPath();
              ctx.moveTo(muzzleS[0], muzzleS[1]);
              ctx.lineTo(muzzleS[0] + Math.cos(ang) * len, muzzleS[1] + Math.sin(ang) * len);
              ctx.stroke();
            }
            ctx.restore();
          }
          if (rig.flashHeat > 0.02) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            var hg = ctx.createRadialGradient(muzzleS[0], muzzleS[1], 0, muzzleS[0], muzzleS[1], 18);
            hg.addColorStop(0, 'rgba(255,90,20,' + T.fmt(Math.min(0.8, rig.flashHeat * 0.35), 2) + ')');
            hg.addColorStop(1, 'rgba(255,90,20,0)');
            ctx.fillStyle = hg;
            ctx.beginPath(); ctx.arc(muzzleS[0], muzzleS[1], 18, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
          }
          ctx.fillStyle = '#e8eefb';
          ctx.font = '12px ui-monospace, monospace';
          ctx.textAlign = 'left';
          ctx.fillText('state: ' + rig.state, 12, 22);
          ctx.fillText('ADS: ' + T.fmt(rig.adsE, 2) + '  ammo: ' + rig.ammo + '/' + rig.magSize, 12, 40);
          ctx.fillText('boltZ: ' + T.fmt(rig.boltZ, 3) + '  flash: ' + T.fmt(rig.flashInt, 1), 12, 58);
          if (rig.reload) {
            ctx.fillText('reload: ' + T.fmt(rig.reload.t, 2) + ' / ' + T.fmt(rig.reload.T, 2) + (rig.reload.empty ? ' (empty)' : ''), 12, 76);
          }
          var states = ['idle', 'firing', 'sprinting', 'reloading'];
          ctx.textAlign = 'right';
          states.forEach(function (st, idx) {
            ctx.fillStyle = rig.state === st ? '#4cc9f0' : '#6b7c9c';
            ctx.fillText(st, w - 12, 22 + idx * 16);
          });
          frameCount++;
          if (frameCount % 5 === 0) updateReadout();
        }

        var dragging = false, lastX = 0, lastY = 0;
        function onDown(e) {
          dragging = true;
          rig.dragging = true;
          lastX = e.clientX; lastY = e.clientY;
          if (canvas.setPointerCapture) {
            try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
          }
        }
        function onMove(e) {
          if (!dragging) return;
          var dx = (e.clientX - lastX) / 160;
          var dy = (e.clientY - lastY) / 160;
          lastX = e.clientX; lastY = e.clientY;
          rig.dragX = clamp(rig.dragX + dx, -0.2, 0.2);
          rig.dragY = clamp(rig.dragY + dy, -0.2, 0.2);
        }
        function onUp() {
          dragging = false;
          rig.dragging = false;
        }
        canvas.addEventListener('pointerdown', onDown);
        canvas.addEventListener('pointermove', onMove);
        canvas.addEventListener('pointerup', onUp);
        canvas.addEventListener('pointercancel', onUp);
        canvas.addEventListener('pointerleave', onUp);
        T.onCleanup(root, function () {
          canvas.removeEventListener('pointerdown', onDown);
          canvas.removeEventListener('pointermove', onMove);
          canvas.removeEventListener('pointerup', onUp);
          canvas.removeEventListener('pointercancel', onUp);
          canvas.removeEventListener('pointerleave', onUp);
        });

        T.canvas2d(canvas, draw, { animate: true });
        T.controls(controlsEl, [
          { type: 'slider', name: 'speed', label: '移动速度 (m/s)', min: 0, max: 6, step: 0.1, value: state.speed, format: function (v) { return T.fmt(v, 1); }, onInput: function (v) { state.speed = v; } },
          { type: 'slider', name: 'recoil', label: '后坐力倍率', min: 0, max: 2, step: 0.05, value: state.recoil, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.recoil = v; } },
          { type: 'toggle', name: 'ads', label: 'ADS 瞄准', value: state.ads, onInput: function (v) { state.ads = v; } },
          { type: 'toggle', name: 'sprint', label: '冲刺', value: state.sprint, onInput: function (v) { state.sprint = v; } },
          { type: 'toggle', name: 'autoFire', label: '自动开火', value: state.autoFire, onInput: function (v) { state.autoFire = v; } },
          { type: 'toggle', name: 'autoSway', label: '自动视角晃动', value: state.autoSway, onInput: function (v) { state.autoSway = v; } },
          { type: 'button', name: 'fire', label: '开火', onClick: function () { fireShot(); } },
          { type: 'button', name: 'reload', label: '换弹', onClick: function () { startReload(false); } },
          { type: 'button', name: 'emptyReload', label: '空仓换弹', onClick: function () { startReload(true); } },
          { type: 'button', name: 'reset', label: '重置', onClick: function () { resetRig(); updateReadout(); } },
        ]);
        updateReadout();
      })();

      // ---- Demo 5: muzzle flash shader ----
      (function () {
        var canvas = root.querySelector('#ch21-flash-canvas');
        var controlsEl = root.querySelector('#ch21-flash-controls');
        var readoutEl = root.querySelector('#ch21-flash-readout');
        var captionEl = root.querySelector('#ch21-flash-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { type: '0', seed: 3.7, intensity: 9.5, heat: 0, jet: 1 };
        var quadBuf = null;
        var frameCount = 0;
        var statusText = '初始化中…';
        var errorText = '';

        function updateReadout() {
          var typeNames = ['0 星芒', '1 轴向喷流', '2 侧向喷流', '3 核心', '4 余热'];
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">类型</span><span class="v">' + typeNames[parseInt(state.type, 10)] + '</span></span>' +
            '<span class="kv"><span class="k">uSeed</span><span class="v">' + T.fmt(state.seed, 2) + '</span></span>' +
            '<span class="kv"><span class="k">uInt</span><span class="v">' + T.fmt(state.intensity, 2) + '</span></span>' +
            '<span class="kv"><span class="k">uHeat</span><span class="v">' + T.fmt(state.heat, 2) + '</span></span>' +
            '<span class="kv"><span class="k">uJet</span><span class="v">' + T.fmt(state.jet, 2) + '</span></span>' +
            '<span class="kv"><span class="k">状态</span><span class="v ' + (errorText ? 'bad' : 'good') + '">' + T.escapeHtml(errorText || statusText) + '</span></span>';
          if (captionEl) captionEl.textContent = errorText ? '着色器错误' : statusText;
        }

        var demo = T.gl.create(canvas, {
          vertex: FLASH_VS_DEMO,
          fragment: FLASH_FRAG_GLSL1,
          clear: [0.02, 0.03, 0.06, 1],
          onError: function (msg) {
            errorText = msg || '';
            if (!msg) statusText = '运行中 · GLSL ES 1.00';
            updateReadout();
          },
          onResize: function (gl) {
            statusText = '运行中 · ' + gl.drawingBufferWidth + '×' + gl.drawingBufferHeight;
            updateReadout();
          },
          onFrame: function (gl, d) {
            if (!d.program) return;
            d.use();
            if (!quadBuf) {
              quadBuf = T.glBuffer(gl, new Float32Array([
                -1, -1, 1, -1, 1, 1,
                -1, -1, 1, 1, -1, 1,
              ]), gl.ARRAY_BUFFER, gl.STATIC_DRAW);
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
            var loc = d.attrib('a_position');
            if (loc >= 0) {
              gl.enableVertexAttribArray(loc);
              gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            }
            d.uniform('uType', parseFloat(state.type));
            d.uniform('uSeed', state.seed);
            d.uniform('uInt', state.intensity);
            d.uniform('uHeat', state.heat);
            d.uniform('uJet', state.jet);
            d.uniform('u_exposure', 1.0);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE);
            gl.drawArrays(gl.TRIANGLES, 0, 6);
            gl.disable(gl.BLEND);
            frameCount++;
            if (frameCount % 10 === 0) updateReadout();
          },
        });
        if (!demo) {
          readoutEl.innerHTML = '<span class="kv"><span class="k">状态</span><span class="v bad">WebGL 不可用</span></span>';
          return;
        }
        var controls = T.controls(controlsEl, [
          { type: 'select', name: 'type', label: '四边形类型', value: state.type, options: [
            { value: '0', label: '0 星芒（star petals）' },
            { value: '1', label: '1 轴向喷流（jet）' },
            { value: '2', label: '2 侧向喷流（side jets）' },
            { value: '3', label: '3 核心（core）' },
            { value: '4', label: '4 余热（heat glow）' },
          ], onInput: function (v) {
            state.type = v;
            if (v === '4' && state.heat === 0) { state.heat = 1.0; controls.set('heat', 1.0); }
            updateReadout();
          } },
          { type: 'slider', name: 'seed', label: '随机种子 uSeed', min: 0, max: 100, step: 0.1, value: state.seed, format: function (v) { return T.fmt(v, 1); }, onInput: function (v) { state.seed = v; updateReadout(); } },
          { type: 'slider', name: 'intensity', label: '强度 uInt', min: 0, max: 12, step: 0.1, value: state.intensity, format: function (v) { return T.fmt(v, 1); }, onInput: function (v) { state.intensity = v; updateReadout(); } },
          { type: 'slider', name: 'heat', label: '余热 uHeat', min: 0, max: 2.5, step: 0.05, value: state.heat, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.heat = v; updateReadout(); } },
          { type: 'slider', name: 'jet', label: '侧喷 uJet', min: 0, max: 1.5, step: 0.05, value: state.jet, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.jet = v; updateReadout(); } },
          { type: 'button', name: 'random', label: '随机种子', onClick: function () { state.seed = Math.random() * 100; controls.set('seed', state.seed); updateReadout(); } },
        ]);
        updateReadout();
      })();

      // ---- Demo 6: ADS transition animation ----
      (function () {
        var canvas = root.querySelector('#ch21-ads-canvas');
        var controlsEl = root.querySelector('#ch21-ads-controls');
        var readoutEl = root.querySelector('#ch21-ads-readout');
        var captionEl = root.querySelector('#ch21-ads-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { ads: false, duration: 0.18, curve: 'smoother', auto: false };
        var sim = { lin: 0, e: 0, autoT: 0, frame: 0 };
        var FOV_W = (74 * Math.PI) / 180;
        var SCALE = Math.tan(FOV_W / 2) / Math.tan((54 * Math.PI) / 180 / 2);
        var HIP = { p: [0.118, -0.122, -0.275], r: [0.034, 0.085, -0.03] };
        var ADS = { p: [0, -0.069, -0.135], r: [0, 0, 0] };
        function curveFn(name, t) {
          t = saturate(t);
          if (name === 'linear') return t;
          if (name === 'smooth') return t * t * (3 - 2 * t);
          return smoother(t);
        }
        function updateReadout() {
          var e = sim.e;
          var x = lerp(HIP.p[0], ADS.p[0], e);
          var y = lerp(HIP.p[1], ADS.p[1], e);
          var z = lerp(HIP.p[2], ADS.p[2], e);
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">adsLin</span><span class="v">' + T.fmt(sim.lin, 3) + '</span></span>' +
            '<span class="kv"><span class="k">adsEased</span><span class="v good">' + T.fmt(e, 3) + '</span></span>' +
            '<span class="kv"><span class="k">曲线</span><span class="v">' + state.curve + '</span></span>' +
            '<span class="kv"><span class="k">过渡时长</span><span class="v">' + T.fmt(state.duration, 2) + ' s</span></span>' +
            '<span class="kv"><span class="k">root x / y / z</span><span class="v">' + T.fmt(x, 3) + ' / ' + T.fmt(y, 3) + ' / ' + T.fmt(z, 3) + '</span></span>' +
            '<span class="kv"><span class="k">root rx / ry / rz</span><span class="v">' + T.fmt(lerp(HIP.r[0], ADS.r[0], e), 3) + ' / ' + T.fmt(lerp(HIP.r[1], ADS.r[1], e), 3) + ' / ' + T.fmt(lerp(HIP.r[2], ADS.r[2], e), 3) + '</span></span>';
          if (captionEl) captionEl.textContent = 'adsEased = ' + T.fmt(e, 2) + ' · ' + (state.ads ? 'ADS' : '腰射');
        }
        function project(p, w, h) {
          var f = 1 / Math.tan(FOV_W / 2);
          var aspect = w / h;
          var z = p[2] > -0.01 ? -0.01 : p[2];
          var ndcX = (p[0] * f) / (aspect * -z);
          var ndcY = (p[1] * f) / -z;
          return [w / 2 + ndcX * w / 2, h / 2 - ndcY * h / 2, -z];
        }
        function draw(ctx, w, h, time, dt) {
          if (state.auto) {
            sim.autoT += dt;
            if (sim.autoT > 1.1) {
              sim.autoT = 0;
              state.ads = !state.ads;
              if (controls) controls.set('ads', state.ads);
            }
          }
          var target = state.ads ? 1 : 0;
          var step = dt / Math.max(0.04, state.duration);
          sim.lin = clamp(sim.lin + (target > sim.lin ? step : -step), 0, 1);
          sim.e = curveFn(state.curve, sim.lin);
          var e = sim.e;
          var g = ctx.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, '#0a1224'); g.addColorStop(0.55, '#101c36'); g.addColorStop(1, '#060a14');
          ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = 'rgba(76,201,240,0.16)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
          for (var i = -6; i <= 6; i++) {
            var p1 = project([i, -1.68, -1.2], w, h);
            var p2 = project([i, -1.68, -12], w, h);
            ctx.beginPath(); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.stroke();
          }
          for (var j = 1; j <= 12; j++) {
            var q1 = project([-6, -1.68, -j], w, h);
            var q2 = project([6, -1.68, -j], w, h);
            ctx.beginPath(); ctx.moveTo(q1[0], q1[1]); ctx.lineTo(q2[0], q2[1]); ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(232,238,251,0.4)'; ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(w / 2 - 9, h / 2); ctx.lineTo(w / 2 + 9, h / 2);
          ctx.moveTo(w / 2, h / 2 - 9); ctx.lineTo(w / 2, h / 2 + 9);
          ctx.stroke();
          var rx = lerp(HIP.r[0], ADS.r[0], e);
          var ry = lerp(HIP.r[1], ADS.r[1], e);
          var rz = lerp(HIP.r[2], ADS.r[2], e);
          var root = [lerp(HIP.p[0], ADS.p[0], e), lerp(HIP.p[1], ADS.p[1], e), lerp(HIP.p[2], ADS.p[2], e)];
          var m = M4.multiply(M4.multiply(M4.rotateY(ry), M4.rotateX(rx)), M4.rotateZ(rz));
          var segs = [
            { a: [0, 0, 0.12], b: [0, 0, 0.30], c: '#7c5cff', w: 0.035 },
            { a: [0, 0.01, -0.10], b: [0, 0.01, 0.10], c: '#93a4c3', w: 0.045 },
            { a: [0, 0.01, -0.25], b: [0, 0.01, -0.40], c: '#4cc9f0', w: 0.04 },
            { a: [0, 0, -0.40], b: [0, 0, -0.53], c: '#e8eefb', w: 0.018 },
            { a: [0, -0.02, -0.0665], b: [0, -0.20, -0.0665], c: '#ffb703', w: 0.03 },
            { a: [0, -0.02, 0.073], b: [0, -0.10, 0.073], c: '#7c5cff', w: 0.03 },
            { a: [0, 0.0435, 0.02], b: [0, 0.085, 0.02], c: '#3ddc97', w: 0.03 },
          ];
          ctx.lineCap = 'round';
          segs.forEach(function (seg) {
            var pa = M4.transformPoint(m, seg.a[0], seg.a[1], seg.a[2]);
            var pb = M4.transformPoint(m, seg.b[0], seg.b[1], seg.b[2]);
            pa[0] = (pa[0] + root[0]) * SCALE; pa[1] = (pa[1] + root[1]) * SCALE; pa[2] += root[2];
            pb[0] = (pb[0] + root[0]) * SCALE; pb[1] = (pb[1] + root[1]) * SCALE; pb[2] += root[2];
            var sa = project(pa, w, h), sb = project(pb, w, h);
            var width = Math.max(2, (seg.w * w) / (sa[2] * Math.tan(FOV_W / 2) * 2));
            ctx.strokeStyle = seg.c; ctx.lineWidth = width;
            ctx.beginPath(); ctx.moveTo(sa[0], sa[1]); ctx.lineTo(sb[0], sb[1]); ctx.stroke();
          });
          var sp = M4.transformPoint(m, 0, 0.069, -0.0285);
          sp[0] = (sp[0] + root[0]) * SCALE; sp[1] = (sp[1] + root[1]) * SCALE; sp[2] += root[2];
          var ss = project(sp, w, h);
          ctx.fillStyle = 'rgba(255,107,107,0.95)';
          ctx.beginPath(); ctx.arc(ss[0], ss[1], 3, 0, Math.PI * 2); ctx.fill();
          var gx = 12, gy = 12, gw = Math.min(190, w - 24), gh = 92;
          ctx.fillStyle = 'rgba(7,11,22,0.82)'; ctx.strokeStyle = 'rgba(42,63,107,0.9)'; ctx.lineWidth = 1;
          T.roundRect(ctx, gx, gy, gw, gh, 8); ctx.fill(); ctx.stroke();
          var px0 = gx + 12, py0 = gy + gh - 14, pw = gw - 24, ph = gh - 30;
          ctx.strokeStyle = 'rgba(147,164,195,0.3)';
          ctx.beginPath(); ctx.moveTo(px0, py0); ctx.lineTo(px0 + pw, py0); ctx.moveTo(px0, py0); ctx.lineTo(px0, py0 - ph); ctx.stroke();
          var curves = [
            { name: 'linear', color: '#6b7c9c' },
            { name: 'smooth', color: '#ffb703' },
            { name: 'smoother', color: '#4cc9f0' },
          ];
          curves.forEach(function (c) {
            ctx.strokeStyle = c.color; ctx.lineWidth = c.name === state.curve ? 2.2 : 1.2;
            ctx.beginPath();
            for (var k = 0; k <= 40; k++) {
              var t = k / 40;
              var v = curveFn(c.name, t);
              var x = px0 + t * pw, y = py0 - v * ph;
              if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
            ctx.stroke();
          });
          ctx.fillStyle = '#ffb703';
          ctx.beginPath(); ctx.arc(px0 + sim.lin * pw, py0 - e * ph, 4, 0, Math.PI * 2); ctx.fill();
          ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
          ctx.fillStyle = '#93a4c3'; ctx.fillText('adsEased vs adsLin', gx + 10, gy + 14);
          ctx.fillStyle = '#e8eefb'; ctx.textAlign = 'right';
          ctx.fillText('adsEased ' + T.fmt(e, 2), w - 12, h - 12);
          ctx.textAlign = 'left';
          sim.frame++;
          if (sim.frame % 5 === 0) updateReadout();
        }
        T.canvas2d(canvas, draw, { animate: true });
        var controls = T.controls(controlsEl, [
          { type: 'toggle', name: 'ads', label: 'ADS 瞄准', value: state.ads, onInput: function (v) { state.ads = v; updateReadout(); } },
          { type: 'slider', name: 'duration', label: '过渡时长 (s)', min: 0.06, max: 0.5, step: 0.01, value: state.duration, format: function (v) { return T.fmt(v, 2) + ' s'; }, onInput: function (v) { state.duration = v; updateReadout(); } },
          { type: 'select', name: 'curve', label: '平滑曲线', value: state.curve, options: [
            { value: 'linear', label: '线性（会突然起步/刹车）' },
            { value: 'smooth', label: 'smoothstep 3t²-2t³' },
            { value: 'smoother', label: 'smootherstep 五次（Saltline）' },
          ], onInput: function (v) { state.curve = v; updateReadout(); } },
          { type: 'toggle', name: 'auto', label: '自动来回切换', value: state.auto, onInput: function (v) { state.auto = v; } },
          { type: 'button', name: 'reset', label: '重置', onClick: function () { sim.lin = 0; sim.e = 0; state.ads = false; controls.set('ads', false); updateReadout(); } },
        ]);
        updateReadout();
      })();

      // ---- Demo 7: trigger finger morph animation ----
      (function () {
        var canvas = root.querySelector('#ch21-hand-canvas');
        var controlsEl = root.querySelector('#ch21-hand-controls');
        var readoutEl = root.querySelector('#ch21-hand-readout');
        var captionEl = root.querySelector('#ch21-hand-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { auto: false, lambda: 30, firePulse: 0, showAngles: true };
        var sim = { finger: 0, fireT: 0, hist: [], frame: 0 };
        var RELAXED = [0.15, 0.35, 0.25];
        var PULLED = [0.55, 0.95, 0.65];
        function updateReadout() {
          var f = sim.finger;
          var a0 = lerp(RELAXED[0], PULLED[0], f);
          var a1 = lerp(RELAXED[1], PULLED[1], f);
          var a2 = lerp(RELAXED[2], PULLED[2], f);
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">finger (morph t)</span><span class="v good">' + T.fmt(f, 3) + '</span></span>' +
            '<span class="kv"><span class="k">MCP 关节</span><span class="v">' + T.fmt(T.rad(a0), 1) + '°</span></span>' +
            '<span class="kv"><span class="k">PIP 关节</span><span class="v">' + T.fmt(T.rad(a1), 1) + '°</span></span>' +
            '<span class="kv"><span class="k">DIP 关节</span><span class="v">' + T.fmt(T.rad(a2), 1) + '°</span></span>' +
            '<span class="kv"><span class="k">阻尼 λ</span><span class="v">' + T.fmt(state.lambda, 0) + '</span></span>' +
            '<span class="kv"><span class="k">扳机角度</span><span class="v">' + T.fmt(T.rad(0.15 + f * 0.45), 1) + '°</span></span>';
          if (captionEl) captionEl.textContent = 'finger = ' + T.fmt(f, 2) + (f > 0.5 ? ' · 扣下' : ' · 放松');
        }
        function draw(ctx, w, h, time, dt) {
          if (state.auto) {
            sim.fireT += dt;
            if (sim.fireT > 0.12) { sim.fireT = 0; state.firePulse = 1; }
          }
          state.firePulse = Math.max(0, state.firePulse - dt * 8);
          var target = (state.auto || state.firePulse > 0.2) ? 1 : 0;
          sim.finger = damp(sim.finger, target, state.lambda, dt);
          sim.hist.push(sim.finger);
          if (sim.hist.length > 120) sim.hist.shift();
          ctx.fillStyle = '#060a14'; ctx.fillRect(0, 0, w, h);
          var cx = w * 0.42, cy = h * 0.56;
          var sc = Math.min(w, h) * 0.42;
          var f = sim.finger;
          var a0 = lerp(RELAXED[0], PULLED[0], f);
          var a1 = lerp(RELAXED[1], PULLED[1], f);
          var a2 = lerp(RELAXED[2], PULLED[2], f);
          ctx.fillStyle = 'rgba(138,106,74,0.35)';
          ctx.strokeStyle = '#ffb703'; ctx.lineWidth = 2;
          T.roundRect(ctx, cx - sc * 0.55, cy - sc * 0.15, sc * 0.7, sc * 0.55, 12);
          ctx.fill(); ctx.stroke();
          ctx.strokeStyle = '#93a4c3'; ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(cx + sc * 0.15, cy + sc * 0.4);
          ctx.quadraticCurveTo(cx + sc * 0.55, cy + sc * 0.55, cx + sc * 0.62, cy + sc * 0.1);
          ctx.stroke();
          var trigA = 0.15 + f * 0.45;
          var tx = cx + sc * 0.42, ty = cy + sc * 0.05;
          ctx.strokeStyle = '#4cc9f0'; ctx.lineWidth = 4; ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx + Math.sin(trigA) * sc * 0.28, ty + Math.cos(trigA) * sc * 0.28);
          ctx.stroke();
          var baseX = cx + sc * 0.05, baseY = cy - sc * 0.05;
          var segLens = [sc * 0.26, sc * 0.2, sc * 0.16];
          var ang = -0.15 - a0;
          var px = baseX, py = baseY;
          var pts = [[px, py]];
          for (var i = 0; i < 3; i++) {
            if (i === 1) ang += a1;
            if (i === 2) ang += a2;
            px += Math.cos(ang) * segLens[i];
            py += Math.sin(ang) * segLens[i];
            pts.push([px, py]);
          }
          ctx.strokeStyle = '#3ddc97'; ctx.lineWidth = 7;
          for (var k = 0; k < 3; k++) {
            ctx.beginPath(); ctx.moveTo(pts[k][0], pts[k][1]); ctx.lineTo(pts[k + 1][0], pts[k + 1][1]); ctx.stroke();
          }
          pts.forEach(function (p, idx) {
            ctx.fillStyle = idx === 0 ? '#4cc9f0' : '#ffb703';
            ctx.beginPath(); ctx.arc(p[0], p[1], idx === 0 ? 6 : 5, 0, Math.PI * 2); ctx.fill();
          });
          if (state.showAngles) {
            ctx.font = '10px ui-monospace, monospace'; ctx.fillStyle = '#93a4c3'; ctx.textAlign = 'left';
            ctx.fillText('DIP ' + T.fmt(T.rad(a2), 0) + '°', pts[2][0] + 12, pts[3][1] - 10);
            ctx.textAlign = 'center';
            ctx.fillText('PIP ' + T.fmt(T.rad(a1), 0) + '°', pts[1][0], pts[1][1] - 14);
            ctx.fillText('MCP ' + T.fmt(T.rad(a0), 0) + '°', pts[0][0] - 4, pts[0][1] + 24);
            ctx.textAlign = 'left';
          }
          var gx = 12, gy = 12, gw = Math.min(200, w - 24), gh = 64;
          ctx.fillStyle = 'rgba(7,11,22,0.82)'; ctx.strokeStyle = 'rgba(42,63,107,0.9)'; ctx.lineWidth = 1;
          T.roundRect(ctx, gx, gy, gw, gh, 8); ctx.fill(); ctx.stroke();
          ctx.strokeStyle = '#4cc9f0'; ctx.lineWidth = 1.8;
          ctx.beginPath();
          for (var hi = 0; hi < sim.hist.length; hi++) {
            var hx = gx + 8 + (gw - 16) * (hi / Math.max(1, sim.hist.length - 1));
            var hy = gy + gh - 8 - sim.hist[hi] * (gh - 22);
            if (hi === 0) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy);
          }
          ctx.stroke();
          ctx.fillStyle = '#93a4c3'; ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
          ctx.fillText('finger(t)', gx + 8, gy + 13);
          ctx.fillStyle = '#e8eefb'; ctx.textAlign = 'right';
          ctx.fillText('t = ' + T.fmt(f, 2), w - 12, h - 12);
          ctx.textAlign = 'left';
          sim.frame++;
          if (sim.frame % 5 === 0) updateReadout();
        }
        T.canvas2d(canvas, draw, { animate: true });
        var controls = T.controls(controlsEl, [
          { type: 'button', name: 'fire', label: '开火（扣一下）', onClick: function () { state.firePulse = 1; } },
          { type: 'toggle', name: 'auto', label: '自动连发', value: state.auto, onInput: function (v) { state.auto = v; } },
          { type: 'slider', name: 'lambda', label: '阻尼 λ', min: 5, max: 60, step: 1, value: state.lambda, format: function (v) { return T.fmt(v, 0); }, onInput: function (v) { state.lambda = v; updateReadout(); } },
          { type: 'toggle', name: 'showAngles', label: '显示关节角度', value: state.showAngles, onInput: function (v) { state.showAngles = v; } },
          { type: 'button', name: 'reset', label: '重置', onClick: function () { sim.finger = 0; sim.hist.length = 0; state.firePulse = 0; updateReadout(); } },
        ]);
        updateReadout();
      })();

      // ---- Demo 8: muzzle flash timeline ----
      (function () {
        var canvas = root.querySelector('#ch21-flash-timeline-canvas');
        var controlsEl = root.querySelector('#ch21-flash-timeline-controls');
        var readoutEl = root.querySelector('#ch21-flash-timeline-readout');
        var captionEl = root.querySelector('#ch21-flash-timeline-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { auto: false, durScale: 1, heatDecay: 0.2, shots: 0 };
        var sim = { flashT: 0, flashDur: 0.05, heat: 0, cooldown: 0, flashSeed: 0, flashJet: 1, flashRotZ: 0, frame: 0 };
        function fire() {
          sim.flashDur = (0.036 + Math.random() * 0.02) * state.durScale;
          sim.flashT = sim.flashDur;
          sim.heat = Math.min(1.3, sim.heat + 0.05);
          sim.flashSeed = Math.random() * 100;
          sim.flashJet = 0.6 + Math.random() * 0.6;
          sim.flashRotZ = (Math.random() - 0.5) * 0.4;
          state.shots++;
        }
        function updateReadout() {
          var inten = sim.flashT > 0 ? 9.5 * Math.sqrt(Math.max(0, sim.flashT / sim.flashDur)) : 0;
          var uHeat = saturate((sim.heat - 0.45) / 0.8) * 2.2;
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">flashT</span><span class="v">' + T.fmt(Math.max(0, sim.flashT), 4) + ' s</span></span>' +
            '<span class="kv"><span class="k">flashDur</span><span class="v">' + T.fmt(sim.flashDur, 4) + ' s</span></span>' +
            '<span class="kv"><span class="k">uInt</span><span class="v good">' + T.fmt(inten, 2) + '</span></span>' +
            '<span class="kv"><span class="k">heat</span><span class="v">' + T.fmt(sim.heat, 3) + '</span></span>' +
            '<span class="kv"><span class="k">uHeat</span><span class="v">' + T.fmt(uHeat, 2) + '</span></span>' +
            '<span class="kv"><span class="k">已开火</span><span class="v">' + state.shots + ' 发</span></span>';
          if (captionEl) captionEl.textContent = 'uInt = ' + T.fmt(inten, 1) + ' · heat = ' + T.fmt(sim.heat, 2);
        }
        function draw(ctx, w, h, time, dt) {
          sim.cooldown -= dt;
          if (state.auto && sim.cooldown <= 0) { fire(); sim.cooldown = 60 / 720; }
          sim.flashT -= dt;
          sim.heat = Math.max(0, sim.heat - dt * state.heatDecay);
          var inten = sim.flashT > 0 ? 9.5 * Math.sqrt(Math.max(0, sim.flashT / sim.flashDur)) : 0;
          var uHeat = saturate((sim.heat - 0.45) / 0.8) * 2.2;
          ctx.fillStyle = '#060a14'; ctx.fillRect(0, 0, w, h);
          var topH = h * 0.42;
          var mx = w * 0.5, my = topH * 0.55;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          if (inten > 0.01) {
            var rad = Math.min(w, topH) * 0.28 * (0.5 + inten * 0.08);
            var grad = ctx.createRadialGradient(mx, my, 0, mx, my, rad);
            grad.addColorStop(0, 'rgba(255,240,200,0.95)');
            grad.addColorStop(0.35, 'rgba(255,170,60,0.75)');
            grad.addColorStop(1, 'rgba(255,80,20,0)');
            ctx.fillStyle = grad;
            ctx.beginPath(); ctx.arc(mx, my, rad, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = 'rgba(255,200,120,0.85)'; ctx.lineWidth = 2;
            for (var r = 0; r < 8; r++) {
              var ang = sim.flashRotZ + r * Math.PI / 4;
              var len = rad * (r % 2 === 0 ? 1.25 : 0.75);
              ctx.beginPath(); ctx.moveTo(mx, my);
              ctx.lineTo(mx + Math.cos(ang) * len, my + Math.sin(ang) * len); ctx.stroke();
            }
          }
          if (uHeat > 0.02) {
            var hg = ctx.createRadialGradient(mx, my, 0, mx, my, 26);
            hg.addColorStop(0, 'rgba(255,90,20,' + T.fmt(Math.min(0.8, uHeat * 0.35), 2) + ')');
            hg.addColorStop(1, 'rgba(255,90,20,0)');
            ctx.fillStyle = hg;
            ctx.beginPath(); ctx.arc(mx, my, 26, 0, Math.PI * 2); ctx.fill();
          }
          ctx.restore();
          ctx.fillStyle = '#93a4c3'; ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
          ctx.fillText('枪口焰（亮度 ∝ uInt）', 12, 18);
          var midY = topH + 14, midH = Math.min(80, Math.max(48, h * 0.2));
          var types = ['0 星芒', '1 轴向喷流', '2 侧向喷流', '3 核心', '4 余热'];
          var rowH = midH / 5;
          for (var ti = 0; ti < 5; ti++) {
            var y = midY + ti * rowH;
            ctx.fillStyle = 'rgba(10,16,32,0.7)';
            ctx.fillRect(12, y, w - 24, rowH - 3);
            var active = ti < 4 ? (sim.flashT > 0) : (uHeat > 0.02);
            ctx.fillStyle = active ? (ti === 4 ? 'rgba(255,90,20,0.55)' : 'rgba(255,183,3,0.55)') : 'rgba(42,63,107,0.35)';
            var frac = ti < 4 ? (sim.flashT > 0 ? clamp(sim.flashT / sim.flashDur, 0, 1) : 0) : clamp(uHeat / 2.2, 0, 1);
            ctx.fillRect(12, y, (w - 24) * frac, rowH - 3);
            ctx.fillStyle = active ? '#e8eefb' : '#6b7c9c';
            ctx.font = (rowH < 13 ? 8 : 10) + 'px ui-monospace, monospace';
            ctx.fillText(types[ti], 18, y + rowH - (rowH < 13 ? 2.5 : 4));
          }
          var gx = 40, gy = midY + midH + 18, gw = w - 80, gh = h - gy - 30;
          ctx.fillStyle = 'rgba(10,16,32,0.5)'; ctx.strokeStyle = '#1e2f52'; ctx.lineWidth = 1;
          ctx.fillRect(gx, gy, gw, gh); ctx.strokeRect(gx, gy, gw, gh);
          var maxT = Math.max(0.06, sim.flashDur);
          ctx.strokeStyle = '#4cc9f0'; ctx.lineWidth = 2;
          ctx.beginPath();
          for (var k = 0; k <= 60; k++) {
            var t = (k / 60) * maxT;
            var v = t <= sim.flashDur ? 9.5 * Math.sqrt(1 - t / sim.flashDur) : 0;
            var px = gx + (t / maxT) * gw;
            var py = gy + gh - (v / 9.5) * (gh - 8);
            if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.stroke();
          if (sim.flashT > 0) {
            var ct = sim.flashDur - sim.flashT;
            var cx = gx + (ct / maxT) * gw;
            var cy = gy + gh - (inten / 9.5) * (gh - 8);
            ctx.fillStyle = '#ffb703';
            ctx.beginPath(); ctx.arc(cx, cy, 4, 0, Math.PI * 2); ctx.fill();
          }
          ctx.fillStyle = '#93a4c3'; ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'right';
          ctx.fillText('uInt(t) = 9.5·√(1 - t/dur)', gx + gw - 6, gy + 14);
          ctx.textAlign = 'right';
          ctx.fillText('t (s)', gx + gw, gy + gh + 14);
          ctx.textAlign = 'left';
          sim.frame++;
          if (sim.frame % 5 === 0) updateReadout();
        }
        T.canvas2d(canvas, draw, { animate: true });
        var controls = T.controls(controlsEl, [
          { type: 'button', name: 'fire', label: '开火', onClick: function () { fire(); updateReadout(); } },
          { type: 'toggle', name: 'auto', label: '自动连发（720 rpm）', value: state.auto, onInput: function (v) { state.auto = v; } },
          { type: 'slider', name: 'durScale', label: '闪光时长倍率', min: 0.5, max: 2.5, step: 0.1, value: state.durScale, format: function (v) { return '×' + T.fmt(v, 1); }, onInput: function (v) { state.durScale = v; } },
          { type: 'slider', name: 'heatDecay', label: '余热衰减', min: 0.05, max: 1, step: 0.05, value: state.heatDecay, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.heatDecay = v; } },
          { type: 'button', name: 'reset', label: '重置', onClick: function () { sim.flashT = 0; sim.heat = 0; sim.cooldown = 0; state.shots = 0; updateReadout(); } },
        ]);
        updateReadout();
      })();
    },
  });
})();
