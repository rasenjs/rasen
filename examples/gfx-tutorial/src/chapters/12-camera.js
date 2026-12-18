/**
 * Chapter 07 — Camera & projection: 2D pan/zoom and 3D perspective.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;
  var V3 = T.math.V3;

  var CAMERA_VS = [
    'attribute vec3 a_position;',
    'attribute vec3 a_normal;',
    'attribute vec3 a_color;',
    'uniform mat4 u_view;',
    'uniform mat4 u_proj;',
    'varying vec3 v_normal;',
    'varying vec3 v_color;',
    'void main() {',
    '  v_normal = a_normal;',
    '  v_color = a_color;',
    '  gl_Position = u_proj * u_view * vec4(a_position, 1.0);',
    '}',
  ].join('\n');

  var CAMERA_FS = [
    'precision mediump float;',
    'varying vec3 v_normal;',
    'varying vec3 v_color;',
    'uniform vec3 u_lightDir;',
    'void main() {',
    '  vec3 n = normalize(v_normal);',
    '  float diff = max(dot(n, normalize(u_lightDir)), 0.0);',
    '  vec3 c = v_color * (0.35 + 0.75 * diff);',
    '  gl_FragColor = vec4(c, 1.0);',
    '}',
  ].join('\n');

  // Build a static world-space scene: 5 cubes + a ground grid.
  // Interleaved layout: position(3) + normal(3) + color(3).
  function buildScene() {
    var verts = [];

    function pushVertex(p, n, c) {
      verts.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2]);
    }

    function pushQuad(p0, p1, p2, p3, n, c) {
      pushVertex(p0, n, c);
      pushVertex(p1, n, c);
      pushVertex(p2, n, c);
      pushVertex(p0, n, c);
      pushVertex(p2, n, c);
      pushVertex(p3, n, c);
    }

    // Each face: outward normal n, tangent u, bitangent v with u x v = n.
    var faces = [
      { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
      { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
      { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
      { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
      { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
      { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
    ];

    function addCube(cx, cy, cz, half, color) {
      for (var f = 0; f < faces.length; f++) {
        var face = faces[f];
        var n = face.n, u = face.u, v = face.v;
        var corner = function (su, sv) {
          return [
            cx + (n[0] + u[0] * su + v[0] * sv) * half,
            cy + (n[1] + u[1] * su + v[1] * sv) * half,
            cz + (n[2] + u[2] * su + v[2] * sv) * half,
          ];
        };
        pushQuad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1), n, color);
      }
    }

    // Draw order matters when depth testing is off: the back cube is drawn
    // last, so it visibly overwrites the center cube it sits behind.
    var cubes = [
      { x: 1.4, z: 2.0, color: [0.96, 0.45, 0.71] },
      { x: 0, z: 0, color: [0.30, 0.79, 0.94] },
      { x: -2.2, z: 0.8, color: [0.49, 0.36, 1.0] },
      { x: 2.2, z: -0.6, color: [1.0, 0.72, 0.01] },
      { x: -0.6, z: -1.0, color: [0.24, 0.86, 0.59] },
    ];
    for (var i = 0; i < cubes.length; i++) {
      addCube(cubes[i].x, 0.5, cubes[i].z, 0.5, cubes[i].color);
    }
    var cubeVertexCount = verts.length / 9;

    // Ground grid on y = 0, with colored x / z axes.
    var gridColor = [0.16, 0.26, 0.48];
    var axisX = [0.85, 0.30, 0.30];
    var axisZ = [0.30, 0.50, 0.90];
    var up = [0, 1, 0];
    var extent = 6;
    for (var g = -extent; g <= extent; g++) {
      var colZ = g === 0 ? axisZ : gridColor;
      pushVertex([g, 0, -extent], up, colZ);
      pushVertex([g, 0, extent], up, colZ);
      var colX = g === 0 ? axisX : gridColor;
      pushVertex([-extent, 0, g], up, colX);
      pushVertex([extent, 0, g], up, colX);
    }
    var gridVertexCount = verts.length / 9 - cubeVertexCount;

    return {
      data: new Float32Array(verts),
      cubeVertexCount: cubeVertexCount,
      gridVertexCount: gridVertexCount,
    };
  }

  var SHAPES_2D = [
    { type: 'circle', x: -260, y: 120, r: 70, color: '#4cc9f0' },
    { type: 'rect', x: 120, y: 160, w: 140, h: 90, color: '#7c5cff' },
    { type: 'circle', x: 300, y: -80, r: 55, color: '#ffb703' },
    { type: 'rect', x: -180, y: -160, w: 120, h: 120, color: '#3ddc97' },
    { type: 'circle', x: 40, y: -40, r: 40, color: '#f472b6' },
    { type: 'rect', x: -420, y: -60, w: 90, h: 160, color: '#ff6b6b' },
    { type: 'circle', x: 460, y: 180, r: 48, color: '#4cc9f0' },
  ];

  // ---------------------------------------------------------------------------
  // SVG diagrams
  // ---------------------------------------------------------------------------

  var VIEW_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 240" width="640" height="240" role="img" aria-label="世界空间到视图空间的变换示意图">' +
    '<defs>' +
    '<marker id="ch12-arr-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch12-arr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '<marker id="ch12-arr-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3ddc97"/></marker>' +
    '<marker id="ch12-arr-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c5cff"/></marker>' +
    '<marker id="ch12-arr-pink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#f472b6"/></marker>' +
    '<marker id="ch12-arr-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ff6b6b"/></marker>' +
    '</defs>' +
    '<rect x="14" y="14" width="300" height="212" rx="10" fill="rgba(76,201,240,0.04)" stroke="#1e2f52"/>' +
    '<rect x="326" y="14" width="300" height="212" rx="10" fill="rgba(124,92,255,0.05)" stroke="#1e2f52"/>' +
    '<text x="28" y="36" fill="#c9d7ee" font-size="12" font-weight="700" font-family="ui-monospace, monospace">世界空间 world space</text>' +
    '<text x="340" y="36" fill="#c9d7ee" font-size="12" font-weight="700" font-family="ui-monospace, monospace">视图空间 view space</text>' +
    '<line x1="150" y1="170" x2="238" y2="170" stroke="#ff6b6b" stroke-width="1.6" marker-end="url(#ch12-arr-red)"/>' +
    '<line x1="150" y1="170" x2="150" y2="88" stroke="#3ddc97" stroke-width="1.6" marker-end="url(#ch12-arr-green)"/>' +
    '<line x1="150" y1="170" x2="92" y2="202" stroke="#7c5cff" stroke-width="1.6" marker-end="url(#ch12-arr-violet)"/>' +
    '<text x="244" y="174" fill="#ff6b6b" font-size="11" font-family="ui-monospace, monospace">+X</text>' +
    '<text x="150" y="80" fill="#3ddc97" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">+Y</text>' +
    '<text x="82" y="214" fill="#7c5cff" font-size="11" font-family="ui-monospace, monospace">+Z</text>' +
    '<circle cx="58" cy="104" r="4.5" fill="#4cc9f0"/>' +
    '<text x="46" y="96" fill="#4cc9f0" font-size="11" font-family="ui-monospace, monospace">eye</text>' +
    '<line x1="58" y1="104" x2="58" y2="58" stroke="#3ddc97" stroke-width="1.6" marker-end="url(#ch12-arr-green)"/>' +
    '<text x="66" y="62" fill="#3ddc97" font-size="11" font-family="ui-monospace, monospace">up</text>' +
    '<line x1="58" y1="104" x2="196" y2="154" stroke="#4cc9f0" stroke-width="1.6" stroke-dasharray="5 4" marker-end="url(#ch12-arr-cyan)"/>' +
    '<circle cx="200" cy="156" r="4.5" fill="#ffb703"/>' +
    '<text x="208" y="188" fill="#ffb703" font-size="11" font-family="ui-monospace, monospace">target</text>' +
    '<circle cx="252" cy="112" r="4.5" fill="#f472b6"/>' +
    '<text x="260" y="108" fill="#f472b6" font-size="11" font-family="ui-monospace, monospace">P</text>' +
    '<circle cx="372" cy="150" r="4.5" fill="#4cc9f0"/>' +
    '<text x="360" y="168" fill="#4cc9f0" font-size="11" font-family="ui-monospace, monospace">eye = 原点</text>' +
    '<line x1="372" y1="150" x2="462" y2="150" stroke="#ff6b6b" stroke-width="1.6" marker-end="url(#ch12-arr-red)"/>' +
    '<line x1="372" y1="150" x2="372" y2="72" stroke="#3ddc97" stroke-width="1.6" marker-end="url(#ch12-arr-green)"/>' +
    '<line x1="372" y1="150" x2="470" y2="196" stroke="#4cc9f0" stroke-width="1.6" marker-end="url(#ch12-arr-cyan)"/>' +
    '<text x="468" y="146" fill="#ff6b6b" font-size="11" font-family="ui-monospace, monospace">+X</text>' +
    '<text x="372" y="64" fill="#3ddc97" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">+Y</text>' +
    '<text x="478" y="208" fill="#4cc9f0" font-size="11" font-family="ui-monospace, monospace">-Z（前方）</text>' +
    '<circle cx="540" cy="112" r="4.5" fill="#f472b6"/>' +
    '<text x="540" y="134" fill="#f472b6" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">P\' = view · P</text>' +
    '<text x="340" y="222" fill="#8fa3c7" font-size="10.5" font-family="ui-monospace, monospace">view = lookAt(eye, target, up)</text>' +
    '</svg>' +
    '<div class="diagram-caption">视图矩阵把世界坐标变换到以相机为原点、+X 向右、+Y 向上、看向 -Z 的右手视图空间；投影矩阵再把视图空间变换到裁剪空间。</div>' +
    '</div>';

  var FRUSTUM_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 360" width="640" height="360" role="img" aria-label="透视投影与正交投影的俯视和侧视对比">' +
    '<defs>' +
    '<marker id="ch12-fr-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch12-fr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '<marker id="ch12-fr-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c5cff"/></marker>' +
    '</defs>' +
    '<rect x="14" y="14" width="300" height="156" rx="10" fill="rgba(76,201,240,0.04)" stroke="#1e2f52"/>' +
    '<rect x="326" y="14" width="300" height="156" rx="10" fill="rgba(61,220,151,0.04)" stroke="#1e2f52"/>' +
    '<rect x="14" y="184" width="300" height="162" rx="10" fill="rgba(76,201,240,0.04)" stroke="#1e2f52"/>' +
    '<rect x="326" y="184" width="300" height="162" rx="10" fill="rgba(61,220,151,0.04)" stroke="#1e2f52"/>' +
    '<text x="26" y="34" fill="#c9d7ee" font-size="11.5" font-weight="700" font-family="ui-monospace, monospace">透视 · 俯视 top-down</text>' +
    '<text x="338" y="34" fill="#c9d7ee" font-size="11.5" font-weight="700" font-family="ui-monospace, monospace">正交 · 俯视 top-down</text>' +
    '<text x="26" y="204" fill="#c9d7ee" font-size="11.5" font-weight="700" font-family="ui-monospace, monospace">透视 · 侧视 side view</text>' +
    '<text x="338" y="204" fill="#c9d7ee" font-size="11.5" font-weight="700" font-family="ui-monospace, monospace">正交 · 侧视 side view</text>' +
    '<polygon points="118,84 286,48 286,152 118,116" fill="rgba(76,201,240,0.12)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<line x1="44" y1="100" x2="286" y2="48" stroke="#4cc9f0" stroke-width="1.2" stroke-dasharray="4 3"/>' +
    '<line x1="44" y1="100" x2="286" y2="152" stroke="#4cc9f0" stroke-width="1.2" stroke-dasharray="4 3"/>' +
    '<line x1="118" y1="84" x2="118" y2="116" stroke="#ffb703" stroke-width="2.2"/>' +
    '<line x1="286" y1="48" x2="286" y2="152" stroke="#7c5cff" stroke-width="2.2"/>' +
    '<rect x="150" y="88" width="10" height="24" fill="#f472b6"/>' +
    '<rect x="250" y="94" width="10" height="12" fill="#4cc9f0"/>' +
    '<text x="165" y="162" fill="#8fa3c7" font-size="10" text-anchor="middle" font-family="ui-monospace, monospace">同高物体：近宽远窄</text>' +
    '<path d="M 92.9 89.5 A 50 50 0 0 1 92.9 110.5" fill="none" stroke="#ffb703" stroke-width="1.3" stroke-dasharray="3 3"/>' +
    '<circle cx="44" cy="100" r="4.5" fill="#4cc9f0"/>' +
    '<text x="30" y="118" fill="#4cc9f0" font-size="10.5" font-family="ui-monospace, monospace">eye</text>' +
    '<text x="118" y="134" fill="#ffb703" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">near</text>' +
    '<text x="286" y="166" fill="#7c5cff" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">far</text>' +
    '<text x="96" y="104" fill="#ffb703" font-size="10.5" font-family="ui-monospace, monospace">FOV</text>' +
    '<rect x="430" y="82" width="160" height="36" fill="rgba(61,220,151,0.12)" stroke="#3ddc97" stroke-width="1.2"/>' +
    '<line x1="350" y1="82" x2="600" y2="82" stroke="#3ddc97" stroke-width="1.2" stroke-dasharray="4 3"/>' +
    '<line x1="350" y1="118" x2="600" y2="118" stroke="#3ddc97" stroke-width="1.2" stroke-dasharray="4 3"/>' +
    '<line x1="430" y1="70" x2="430" y2="130" stroke="#ffb703" stroke-width="2.2"/>' +
    '<line x1="590" y1="70" x2="590" y2="130" stroke="#7c5cff" stroke-width="2.2"/>' +
    '<rect x="466" y="88" width="10" height="24" fill="#f472b6"/>' +
    '<rect x="546" y="88" width="10" height="24" fill="#4cc9f0"/>' +
    '<text x="350" y="66" fill="#3ddc97" font-size="10.5" font-family="ui-monospace, monospace">平行光线</text>' +
    '<text x="430" y="146" fill="#ffb703" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">near</text>' +
    '<text x="590" y="146" fill="#7c5cff" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">far</text>' +
    '<text x="510" y="162" fill="#8fa3c7" font-size="10" text-anchor="middle" font-family="ui-monospace, monospace">同高物体：宽度不变</text>' +
    '<polygon points="118,255 286,220 286,320 118,285" fill="rgba(76,201,240,0.12)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<line x1="44" y1="270" x2="286" y2="220" stroke="#4cc9f0" stroke-width="1.2" stroke-dasharray="4 3"/>' +
    '<line x1="44" y1="270" x2="286" y2="320" stroke="#4cc9f0" stroke-width="1.2" stroke-dasharray="4 3"/>' +
    '<line x1="118" y1="255" x2="118" y2="285" stroke="#ffb703" stroke-width="2.2"/>' +
    '<line x1="286" y1="220" x2="286" y2="320" stroke="#7c5cff" stroke-width="2.2"/>' +
    '<circle cx="44" cy="270" r="4.5" fill="#4cc9f0"/>' +
    '<rect x="150" y="256" width="10" height="28" fill="#f472b6"/>' +
    '<rect x="250" y="263" width="10" height="14" fill="#4cc9f0"/>' +
    '<text x="30" y="288" fill="#4cc9f0" font-size="10.5" font-family="ui-monospace, monospace">eye</text>' +
    '<text x="118" y="304" fill="#ffb703" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">near</text>' +
    '<text x="286" y="336" fill="#7c5cff" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">far</text>' +
    '<text x="96" y="274" fill="#ffb703" font-size="10.5" font-family="ui-monospace, monospace">FOV</text>' +
    '<text x="180" y="340" fill="#8fa3c7" font-size="10" text-anchor="middle" font-family="ui-monospace, monospace">同高物体：近大远小</text>' +
    '<rect x="430" y="252" width="160" height="36" fill="rgba(61,220,151,0.12)" stroke="#3ddc97" stroke-width="1.2"/>' +
    '<line x1="350" y1="252" x2="600" y2="252" stroke="#3ddc97" stroke-width="1.2" stroke-dasharray="4 3"/>' +
    '<line x1="350" y1="288" x2="600" y2="288" stroke="#3ddc97" stroke-width="1.2" stroke-dasharray="4 3"/>' +
    '<line x1="430" y1="240" x2="430" y2="300" stroke="#ffb703" stroke-width="2.2"/>' +
    '<line x1="590" y1="240" x2="590" y2="300" stroke="#7c5cff" stroke-width="2.2"/>' +
    '<rect x="466" y="256" width="10" height="28" fill="#f472b6"/>' +
    '<rect x="546" y="256" width="10" height="28" fill="#4cc9f0"/>' +
    '<text x="430" y="316" fill="#ffb703" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">near</text>' +
    '<text x="590" y="316" fill="#7c5cff" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">far</text>' +
    '<text x="510" y="336" fill="#8fa3c7" font-size="10" text-anchor="middle" font-family="ui-monospace, monospace">同高物体：远近一样大</text>' +
    '</svg>' +
    '<div class="diagram-caption">透视：光线从 eye 出发，FOV 决定视锥开口，near/far 截出可见深度范围；同高物体近大远小。正交：光线平行，near/far 之间是长方体；同高物体远近一样大。</div>' +
    '</div>';

  var NDC_Z_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 150" width="640" height="150" role="img" aria-label="WebGL 与 WebGPU 的 NDC z 范围对比">' +
    '<defs>' +
    '<linearGradient id="ch12-ndc-gl" x1="0" y1="0" x2="1" y2="0">' +
    '<stop offset="0%" stop-color="#ffb703"/><stop offset="50%" stop-color="#4cc9f0"/><stop offset="100%" stop-color="#7c5cff"/>' +
    '</linearGradient>' +
    '<linearGradient id="ch12-ndc-gpu" x1="0" y1="0" x2="1" y2="0">' +
    '<stop offset="0%" stop-color="#ffb703"/><stop offset="50%" stop-color="#4cc9f0"/><stop offset="100%" stop-color="#7c5cff"/>' +
    '</linearGradient>' +
    '</defs>' +
    '<text x="20" y="42" fill="#c9d7ee" font-size="11.5" font-family="ui-monospace, monospace">OpenGL / WebGL</text>' +
    '<rect x="150" y="26" width="420" height="24" rx="6" fill="url(#ch12-ndc-gl)" stroke="#2a3f6b"/>' +
    '<text x="150" y="66" fill="#ffb703" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">-1（near）</text>' +
    '<text x="360" y="66" fill="#4cc9f0" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">0</text>' +
    '<text x="570" y="66" fill="#7c5cff" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">+1（far）</text>' +
    '<text x="20" y="112" fill="#c9d7ee" font-size="11.5" font-family="ui-monospace, monospace">WebGPU</text>' +
    '<rect x="150" y="96" width="420" height="24" rx="6" fill="url(#ch12-ndc-gpu)" stroke="#2a3f6b"/>' +
    '<text x="150" y="136" fill="#ffb703" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">0（near）</text>' +
    '<text x="360" y="136" fill="#4cc9f0" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">0.5</text>' +
    '<text x="570" y="136" fill="#7c5cff" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">1（far）</text>' +
    '</svg>' +
    '<div class="diagram-caption">同一个 near/far 深度范围，在 WebGL 中映射到 NDC z ∈ [-1, 1]，在 WebGPU 中映射到 [0, 1]；投影矩阵必须按后端约定生成或重映射。</div>' +
    '</div>';

  T.registerChapter({
    id: 'camera',
    num: '12',
    group: '渲染',
    title: '相机与投影：2D 平移缩放与 3D 透视',
    subtitle: '标准相机由视图矩阵与投影矩阵描述；gfx 把它做成画布上的配置，决定世界里的哪块区域、以什么投影方式落到屏幕上。',

    render: function () {
      return (
        '<div class="prose">' +
        '<h3>标准相机模型：视图矩阵与投影矩阵</h3>' +
        '<p>在实时图形学（OpenGL / WebGL / WebGPU）里，相机通常由两个矩阵描述：<strong>视图矩阵（view matrix）</strong>把世界坐标变换到视图空间，<strong>投影矩阵（projection matrix）</strong>再把视图空间变换到裁剪空间。视图空间通常采用<strong>右手坐标系</strong>：相机位于原点，看向 <code>-Z</code>，<code>+X</code> 向右，<code>+Y</code> 向上。<code>lookAt(eye, target, up)</code> 根据相机位置（eye）、观察目标（target）和上方向（up）构造视图矩阵。</p>' +
        '<div class="callout tip"><div class="callout-title">术语解释：相机里的几个词</div>' +
        '<p><strong>视图矩阵（view）</strong>：把整个世界“搬到相机眼前”，让相机变成原点、看向 -Z。可以想成相机不动，反过来移动整个场景。</p>' +
        '<p><strong>投影矩阵（projection）</strong>：把相机看到的 3D 空间“压”到屏幕能显示的 2D 范围。透视投影像人眼/相机镜头（近大远小），正交投影像工程制图（远近一样大）。</p>' +
        '<p><strong>FOV（Field of View，视场角）</strong>：镜头张开的夹角，越大看到的范围越广、边缘变形越明显。<strong>aspect（宽高比）</strong>：画布宽 ÷ 高，用来防止画面被拉扁。</p>' +
        '<p><strong>视锥体（frustum）</strong>：相机能看到的空间范围，透视时是一个四棱台，正交时是一个长方体；<code>near</code> / <code>far</code> 是它的前后两个切面。</p>' +
        '<p><strong>裁剪空间（clip space）</strong>：顶点着色器输出的 4D 坐标空间；<strong>NDC（Normalized Device Coordinates，标准化设备坐标）</strong>：GPU 用 <code>xyz / w</code>（透视除法）把裁剪空间压到标准化范围后的坐标（x、y 在 <code>[-1, 1]</code>，z 的范围因后端而异），再映射到屏幕像素。</p>' +
        '<p><strong>深度测试（depth test）</strong>：每个像素记录一个“离相机多近”的值（深度缓冲 / z-buffer），新片元只有更近才覆盖旧像素，用来决定谁挡住谁。<strong>背面剔除（culling）</strong>：背对相机的三角形直接不画，省性能。</p></div>' +
        '<p>投影有两种基本形式：<strong>透视投影（perspective）</strong>（<code>fov</code>、<code>aspect</code>、<code>near</code>、<code>far</code>）让远处的物体变小，<strong>正交投影（orthographic）</strong>（<code>left/right/bottom/top/near/far</code>）保持平行线平行、物体大小不随距离变化。两者都用 <code>near</code> / <code>far</code> 定义可见深度范围，超出范围的片元会被裁剪。</p>' +
        '<p>投影后的坐标处于<strong>裁剪空间（clip space）</strong>，GPU 做透视除法（<code>xyz / w</code>）得到 <strong>NDC</strong>。这里有一个重要的后端差异：<strong>OpenGL / WebGL 的 NDC z 范围是 <code>[-1, 1]</code></strong>，而 <strong>WebGPU（以及 D3D / Metal）是 <code>[0, 1]</code></strong>。深度测试把片元深度与深度缓冲比较（OpenGL 默认 <code>LESS</code>，也可以设为 <code>LEQUAL</code>），决定谁挡住谁；3D 场景通常开启深度测试，2D 场景通常关闭。</p>' +
        '<p><strong>gfx 的实现是……</strong>gfx 把相机做成画布上的一个扁平配置 <code>CameraConfig</code>，而不是场景树里的组件。2D 模式下 <code>x / y</code> 表示落在屏幕正中心的世界坐标，<code>zoom</code> 是缩放倍数，可见世界矩形是 <code>[x ± W/(2·zoom)] × [y ± H/(2·zoom)]</code>，再用正交投影映射到 NDC；它等价于 Canvas2D 的 <code>translate(W/2,H/2) ∘ scale(Z,-Z) ∘ translate(-x,-y)</code>。注意：<strong>“世界原点在画布中心、y 轴向上”是 gfx 的选择，不是 2D 的通用约定</strong>——Canvas 2D 和 DOM 都使用左上角原点、y 轴向下。3D 使用右手系（+X 向右、+Y 向上、+Z 指向屏幕外、朝向观察者，相机沿 -Z 看），给出 <code>target</code> 就切换到 <code>lookAt</code> 视图，再给出 <code>fov</code> 是透视投影，不给 <code>fov</code> 则是正交投影（可用 <code>left/right/top/bottom</code> 显式给出包围盒，否则按 eye 到 target 的距离推导）：</p>' +
        '<div class="formula">' +
        'fov 存在      → <span class="hl">perspective</span>（透视）<br>' +
        'target 存在   → <span class="hl">orthographic</span>（正交）<br>' +
        '两者都没有    → <span class="hl2">2d</span>（gfx 的 2D 正交相机）' +
        '</div>' +
        '<p>gfx 的 GL 后端直接使用 WebGL 的 <code>[-1, 1]</code> NDC z 约定；WebGPU 后端的主相机仍复用同一套 <code>computeCameraMatrix</code> 投影矩阵，但辅助投影（<code>renderMaterialDrawsTo</code>，例如平面反射预通道）现在会通过 <code>toWebGpuClipProjection</code> 把 z 从 <code>[-1, 1]</code> 重映射到 <code>[0, 1]</code>（<code>gpu/index.ts:408-424</code>）。gfx 在 <code>setCamera()</code> 里用引用计数的 <code>setCameraDepth()</code> 对 lookAt 相机自动开启深度测试（<code>DEPTH_TEST</code>）：进入 3D 时 <code>depthCount++</code>，切回 2D 时 <code>depthCount--</code>，计数归零才真正关闭深度测试，因此不会覆盖其他调用方持有的 <code>enableDepth()</code>。</p>' +
        '<p>下图展示了 view 矩阵如何把世界空间变换到视图空间。</p>' +
        '</div>' +
        VIEW_DIAGRAM +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>3D 轨道相机：拖拽旋转 · 滚轮缩放</h3><span class="demo-hint">lookAt + perspective / ortho</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch07-camera-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>拖拽旋转视角 · 滚轮缩放距离</span><span id="ch07-camera-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch07-camera-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch07-camera-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>同一套立方体着色器的三种写法</h3>' +
        '<p>上面的实时演示使用的是 <strong>GLSL ES 1.00</strong>（WebGL1 与 WebGL2 都能运行）。同一套“顶点变换 + Lambert 光照”（Lambert 光照 = 漫反射光照：颜色 × max(dot(法线, 光线方向), 0)）逻辑在三个后端里写法不同：WebGL2 用 <code>#version 300 es</code>、<code>in/out</code> 和 <code>layout(location)</code>；WebGPU 用 WGSL 的 <code>@vertex</code> / <code>@fragment</code> 入口、<code>@location</code> 和显式绑定组。切换标签查看三种版本。</p>' +
        '</div>' +
        T.shaderTabs({
          title: '3D 立方体：顶点变换 + Lambert 光照',
          file: 'examples/gfx-tutorial/src/chapters/12-camera.js',
          webgpu: [
            'struct Uniforms {',
            '  view: mat4x4<f32>,',
            '  proj: mat4x4<f32>,',
            '  lightDir: vec3<f32>,',
            '  pad: f32,',
            '};',
            '',
            '@group(0) @binding(0) var<uniform> u: Uniforms;',
            '',
            'struct VertexInput {',
            '  @location(0) position: vec3<f32>,',
            '  @location(1) normal: vec3<f32>,',
            '  @location(2) color: vec3<f32>,',
            '};',
            '',
            'struct VertexOutput {',
            '  @builtin(position) clipPos: vec4<f32>,',
            '  @location(0) normal: vec3<f32>,',
            '  @location(1) color: vec3<f32>,',
            '};',
            '',
            '@vertex',
            'fn vs_main(input: VertexInput) -> VertexOutput {',
            '  var output: VertexOutput;',
            '  output.clipPos = u.proj * u.view * vec4<f32>(input.position, 1.0);',
            '  output.normal = input.normal;',
            '  output.color = input.color;',
            '  return output;',
            '}',
            '',
            '@fragment',
            'fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {',
            '  let n = normalize(input.normal);',
            '  let diff = max(dot(n, normalize(u.lightDir)), 0.0);',
            '  let c = input.color * (0.35 + 0.75 * diff);',
            '  return vec4<f32>(c, 1.0);',
            '}',
          ].join('\n'),
          webgl2: [
            '#version 300 es',
            '// ---- vertex shader ----',
            'layout(location = 0) in vec3 a_position;',
            'layout(location = 1) in vec3 a_normal;',
            'layout(location = 2) in vec3 a_color;',
            'uniform mat4 u_view;',
            'uniform mat4 u_proj;',
            'out vec3 v_normal;',
            'out vec3 v_color;',
            'void main() {',
            '  v_normal = a_normal;',
            '  v_color = a_color;',
            '  gl_Position = u_proj * u_view * vec4(a_position, 1.0);',
            '}',
            '',
            '#version 300 es',
            '// ---- fragment shader ----',
            'precision mediump float;',
            'in vec3 v_normal;',
            'in vec3 v_color;',
            'uniform vec3 u_lightDir;',
            'out vec4 fragColor;',
            'void main() {',
            '  vec3 n = normalize(v_normal);',
            '  float diff = max(dot(n, normalize(u_lightDir)), 0.0);',
            '  vec3 c = v_color * (0.35 + 0.75 * diff);',
            '  fragColor = vec4(c, 1.0);',
            '}',
          ].join('\n'),
          webgl1: [
            '// ---- vertex shader ----',
            'attribute vec3 a_position;',
            'attribute vec3 a_normal;',
            'attribute vec3 a_color;',
            'uniform mat4 u_view;',
            'uniform mat4 u_proj;',
            'varying vec3 v_normal;',
            'varying vec3 v_color;',
            'void main() {',
            '  v_normal = a_normal;',
            '  v_color = a_color;',
            '  gl_Position = u_proj * u_view * vec4(a_position, 1.0);',
            '}',
            '',
            '// ---- fragment shader ----',
            'precision mediump float;',
            'varying vec3 v_normal;',
            'varying vec3 v_color;',
            'uniform vec3 u_lightDir;',
            'void main() {',
            '  vec3 n = normalize(v_normal);',
            '  float diff = max(dot(n, normalize(u_lightDir)), 0.0);',
            '  vec3 c = v_color * (0.35 + 0.75 * diff);',
            '  gl_FragColor = vec4(c, 1.0);',
            '}',
          ].join('\n'),
          note: '<strong>绑定与 uniform：</strong>WebGL 的 uniform 是全局名字（<code>u_view</code>、<code>u_proj</code>、<code>u_lightDir</code>），WebGPU 则通过 <code>@group(0) @binding(0)</code> 显式绑定一个 uniform 块；WGSL 的 uniform 地址空间要求 16 字节对齐，所以 <code>vec3&lt;f32&gt;</code> 后面补了一个 <code>pad: f32</code>。<br><strong>NDC z 差异：</strong>WebGL 的 NDC z 范围是 <code>[-1, 1]</code>，而 WebGPU 是 <code>[0, 1]</code>（与 D3D / Metal 一致）。因此 WebGPU 版本不能直接照搬 WebGL 的 <code>perspective()</code> / <code>ortho()</code> 矩阵，需要把 near/far 映射到 0..1，并把深度清除值设为 1.0；gfx 的 GL 后端使用 WebGL 约定，WebGPU 主相机复用同一投影矩阵，辅助投影由 <code>toWebGpuClipProjection</code> 做 z 重映射。<br><strong>WebGL1 回退：</strong>GLSL ES 1.00 版本就是上面实时演示使用的着色器，在 WebGL1 和 WebGL2 上都能运行；WebGL2 版本只是升级到 <code>#version 300 es</code> 与 <code>in/out</code>，功能完全等价。',
        }) +

        '<div class="prose">' +
        '<h3>从世界坐标到屏幕：裁剪空间、NDC 与透视除法</h3>' +
        '<p>顶点着色器最后写入 <code>gl_Position</code> 的是一个四维向量，处于<strong>裁剪空间（clip space）</strong>。GPU 在光栅化之前会做一步<strong>透视除法</strong>：把 <code>x / w</code>、<code>y / w</code>、<code>z / w</code> 得到 <strong>NDC</strong>（标准化设备坐标），其中 x、y 落在 <code>[-1, 1]</code>；z 的范围取决于后端：OpenGL / WebGL 是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>。随后视口变换把 NDC 映射到画布像素。</p>' +
        '<div class="formula">' +
        'clip = P · V · M · vec4(worldPos, 1)<br>' +
        'ndc  = clip.xyz / <span class="hl">clip.w</span><br>' +
        'screen.x = (ndc.x · 0.5 + 0.5) · width<br>' +
        'screen.y = (1 − (ndc.y · 0.5 + 0.5)) · height' +
        '</div>' +
        '<p><strong>透视投影</strong>的关键在矩阵的最后一行：它把视图空间的 <code>-z</code> 写进 <code>w</code>。于是离相机越远（<code>-z</code> 越大），<code>w</code> 越大，除完之后 x、y 越小——这就是“近大远小”。<strong>正交投影</strong>的 <code>w</code> 恒为 1，透视除法什么也不改变，所以平行线保持平行、物体大小不随距离变化。</p>' +
        '<p><code>near</code> 和 <code>far</code> 决定视图空间里哪一段深度被映射到 NDC 的 z 范围（WebGL 为 <code>[-1, 1]</code>，WebGPU 为 <code>[0, 1]</code>）。深度测试会比较片元的 z 与深度缓冲里已有的值（OpenGL 默认 <code>LESS</code>，gfx 使用 <code>LEQUAL</code>），决定谁挡住谁。关掉深度测试后，后画的三角形会直接覆盖先画的——不管它实际上离相机更远还是更近。</p>' +
        '<p>下面的示意图对比了 WebGL / WebGPU 的 NDC z 区间，以及透视与正交投影的视锥。</p>' +
        '</div>' +
        NDC_Z_DIAGRAM +
        FRUSTUM_DIAGRAM +

        '<div class="prose">' +
        '<h3>2D 相机：gfx 的约定</h3>' +
        '<p>标准 2D 画布（Canvas 2D、DOM、SVG）通常以左上角为原点、y 轴向下；而 gfx 的 2D 相机选择把世界原点放在画布中心、y 轴向上，<code>x / y</code> 是屏幕中心对应的世界点，<code>zoom</code> 缩放可见世界矩形。下面的演示使用 <code>M4.camera2D()</code> 和 <code>worldToScreen()</code> 复现 gfx 的这套约定。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>2D 相机：平移与缩放</h3><span class="demo-hint">ortho + camera2D</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch07-camera2d-canvas"></canvas>' +
        '<div class="stage-caption"><span>拖拽画布平移 · 滑块控制相机</span><span id="ch07-camera2d-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch07-camera2d-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch07-camera2d-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动画：相机绕场景旋转时，视锥扫过哪里</h3>' +
        '<p>下面的俯视图把相机、视锥和场景画在同一张图上。拖动滑块改变 FOV、距离和环绕速度，观察视锥如何覆盖场景，以及同一个测试点 P 在屏幕上的位置如何变化。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>轨道相机与视锥：俯视动画</h3><span class="demo-hint">lookAt · frustum · NDC</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch12-orbit-anim-canvas"></canvas>' +
        '<div class="stage-caption"><span>俯视图：相机绕目标旋转，扇形/矩形是视锥</span><span id="ch12-orbit-anim-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch12-orbit-anim-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch12-orbit-anim-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>交互：一个点从世界坐标走到屏幕像素</h3>' +
        '<p>视图矩阵、投影矩阵、透视除法、视口变换经常被写成一长串公式。下面把同一个点 P 的变换拆成 5 步，自动播放或手动拖动滑块，看它在每一步的坐标。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>视图矩阵分步演示：世界 → 视图 → 裁剪 → NDC → 屏幕</h3><span class="demo-hint">P → view·P → proj·view·P → /w → 像素</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch12-view-steps-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：俯视世界；右：5 个阶段的坐标</span><span id="ch12-view-steps-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch12-view-steps-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch12-view-steps-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>源码：相机配置如何变成矩阵</h3>' +
        '<p>在 gfx 的实现里，<code>cameraType()</code> 只根据 <code>fov</code> 和 <code>target</code> 是否存在来分类；<code>isLookAtCamera()</code> 则判断是否需要 3D 的 lookAt 视图。2D 分支把可见世界矩形直接交给 <code>ortho()</code>，3D 分支先算 <code>lookAt</code> 视图矩阵，再按类型选择透视或正交投影。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是相机配置 <code>config</code>；先看有没有 <code>fov</code>（有 → 透视），再看有没有 <code>target</code>（有 → 正交），都没有 → 2D；输出是一个字符串类型。<code>isLookAtCamera</code> 只是判断“是不是 3D 相机”。</p>' +
        '</div>' +
        T.code(
          "export function cameraType(c: CameraConfig | undefined): CameraType {\n" +
          "  if (!c) return '2d'\n" +
          "  if (c.fov != null) return 'perspective'\n" +
          "  if (c.target != null) return 'orthographic'\n" +
          "  return '2d'\n" +
          "}\n\n" +
          "// 3D 相机（透视或正交）才需要 lookAt 视图\n" +
          "export function isLookAtCamera(c: CameraConfig | undefined): boolean {\n" +
          "  return cameraType(c) !== '2d'\n" +
          "}",
          { file: 'packages/gfx/src/camera.ts', lines: '103-113', title: '相机类型判断' }
        ) +
        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是相机配置和画布宽高；2D 分支把可见世界矩形 <code>[x ± W/(2·zoom)] × [y ± H/(2·zoom)]</code> 交给 <code>ortho()</code>，视图矩阵用单位矩阵；3D 分支先用 <code>lookAt(eye, target, up)</code> 得到视图矩阵，再按类型选 <code>perspective()</code> 或 <code>ortho()</code>。输出是 <code>{ projection, view }</code> 两个矩阵。</p>' +
        '</div>' +
        T.code(
          "export function computeCameraMatrix(\n" +
          "  config: CameraConfig | undefined, canvasWidth: number, canvasHeight: number\n" +
          "): { projection: Mat4x4f; view: Mat4x4f } {\n" +
          "  const type = cameraType(config)\n\n" +
          "  if (type === '2d') {\n" +
          "    const x = config?.x ?? 0, y = config?.y ?? 0, zoom = config?.zoom ?? 1\n" +
          "    const halfW = canvasWidth / (2 * zoom)\n" +
          "    const halfH = canvasHeight / (2 * zoom)\n" +
          "    const projection = Mat4x4f.ortho(\n" +
          "      x - halfW, x + halfW, y - halfH, y + halfH, -1000, 1000\n" +
          "    )\n" +
          "    return { projection, view: Mat4x4f.identity() }\n" +
          "  }\n\n" +
          "  // 3D：先构造 lookAt 视图矩阵\n" +
          "  // ... eye / target / up 的计算\n" +
          "  const view = Mat4x4f.lookAt(eye, target, up)\n" +
          "  if (type === 'perspective') {\n" +
          "    return { projection: Mat4x4f.perspective(c.fov!, aspect, near, far), view }\n" +
          "  }\n" +
          "  // ... orthographic 分支：显式 left/right/top/bottom（除以 zoom），\n" +
          "  // ... 或按 eye 到 target 的距离取包围盒\n" +
          "}",
          { file: 'packages/gfx/src/camera.ts', lines: '129-184', title: 'computeCameraMatrix' }
        ) +
        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是新的相机配置；先算出 <code>projection</code> / <code>view</code> 两个矩阵并传给渲染器，再通过引用计数的 <code>setCameraDepth()</code> 同步深度测试状态（3D → 开启并 <code>depthCount++</code>，2D → 关闭并 <code>depthCount--</code>，只有计数归零才真正 <code>disable(DEPTH_TEST)</code>），最后请求重绘。输出是更新后的相机状态。</p>' +
        '</div>' +
        T.code(
          "  setCamera(config: CameraConfig) {\n" +
          "    this.lastCamera = config\n" +
          "    this.camera = config\n" +
          "    const w = this.logicalWidth ?? this.gl.canvas.width\n" +
          "    const h = this.logicalHeight ?? this.gl.canvas.height\n" +
          "    const { projection, view } = computeCameraMatrix(config, w, h)\n" +
          "    this.setProjectionMatrix(projection)\n" +
          "    this.setViewMatrix(view)\n" +
          "    // Depth test for 3D (lookAt) cameras — through the same ref-counted\n" +
          "    // accounting as enableDepth()/disableDepth().\n" +
          "    this.setCameraDepth(isLookAtCamera(config))\n" +
          "    this.requestRedraw()\n" +
          "  }",
          { file: 'packages/gfx/src/renderer/gl/index.ts', lines: '2495-2507', title: 'setCamera：矩阵与深度测试' }
        ) +
        '<div class="prose">' +
        '<p><strong>多相机 / overlay 相机：</strong><code>setOverlayCamera(layer, view, proj)</code> 会为叠加层（例如第一人称武器）单独配置相机并渲染到透明 FBO。GL 后端在 <code>renderOverlayPass()</code> 里先保存主相机的 <code>view / projection</code>，切到 overlay 相机 <code>flush(layer)</code>，并在 <code>finally</code> 中恢复主相机矩阵；合成后也会按 <code>depthCount / materialDepthCount</code> 恢复深度测试状态（<code>gl/index.ts:955-988</code>）。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>术语速查</h3>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">view</div><h4>视图矩阵</h4><p>把世界坐标搬到相机眼前：相机在原点、看向 -Z。由 <code>lookAt(eye, target, up)</code> 构造。</p></div>' +
        '<div class="card"><div class="card-tag">projection</div><h4>投影矩阵</h4><p>把视图空间压到裁剪空间。透视有近大远小，正交没有；两者都用 near / far 截出可见深度。</p></div>' +
        '<div class="card"><div class="card-tag">FOV</div><h4>视场角</h4><p>Field of View，镜头张开的夹角。越大视野越广，边缘透视变形越强。</p></div>' +
        '<div class="card"><div class="card-tag">frustum</div><h4>视锥体</h4><p>相机能看到的空间范围。透视时是四棱台，正交时是长方体；超出范围的片元被裁剪。</p></div>' +
        '<div class="card"><div class="card-tag">clip / NDC</div><h4>裁剪空间与 NDC</h4><p>顶点着色器输出 4D 裁剪坐标；除以 w（透视除法）得到 NDC，再映射到屏幕像素。</p></div>' +
        '<div class="card"><div class="card-tag">depth</div><h4>深度测试</h4><p>用深度缓冲记录每个像素离相机多近，近的挡住远的。3D 场景通常开启，2D 通常关闭。</p></div>' +
        '</div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>标准相机由视图矩阵（世界 → 视图空间，通常右手系、看向 -Z）和投影矩阵（透视或正交）组成；<code>lookAt</code> 构造视图矩阵。</li>' +
        '<li>顶点着色器输出裁剪空间坐标，GPU 除以 <code>w</code> 得到 NDC，再映射到屏幕像素；透视矩阵把 <code>-z</code> 写进 <code>w</code>，产生近大远小。</li>' +
        '<li>NDC z 范围因后端而异：OpenGL / WebGL 是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>；<code>near / far</code> 定义深度范围，3D 场景通常开启深度测试（gfx 用 <code>LEQUAL</code>）。</li>' +
        '<li>gfx 把相机做成画布配置：2D 用 <code>x / y / zoom</code> 描述可见世界矩形，3D 用 <code>target</code> 切换 lookAt、用 <code>fov</code> 切换透视；3D 世界为右手系，+Z 指向屏幕外（朝向观察者）。</li>' +
        '<li>gfx 的 2D 相机把世界原点放在画布中心、y 向上（<code>ortho(x ± W/2zoom, y ± H/2zoom)</code>），等价于 Canvas2D 的 <code>translate(W/2,H/2) ∘ scale(Z,-Z) ∘ translate(-x,-y)</code>；这是 gfx 的约定，不同于 Canvas 2D / DOM 的左上角原点、y 向下。</li>' +
        '<li>gfx 的深度测试由 <code>depthCount</code> 引用计数管理：<code>setCamera()</code> 只通过 <code>setCameraDepth()</code> 增减计数，不会覆盖其他调用方的 <code>enableDepth()</code>；overlay 相机在主 pass 前后保存 / 恢复主相机矩阵。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // ---------------------------------------------------------------------
      // Demo A: 3D orbit camera (WebGL)
      // ---------------------------------------------------------------------
      var canvas = root.querySelector('#ch07-camera-canvas');
      var infoEl = root.querySelector('#ch07-camera-info');
      var readoutEl = root.querySelector('#ch07-camera-readout');
      var controlsEl = root.querySelector('#ch07-camera-controls');

      var state = {
        yaw: 0.7,
        pitch: 0.55,
        dist: 9,
        fov: 55,
        perspective: true,
        depth: true,
      };
      var target = [0, 0.6, 0];
      var scene = buildScene();
      var buffer = null;
      var demo = null;

      function eyePos() {
        var cp = Math.cos(state.pitch);
        return [
          target[0] + state.dist * cp * Math.sin(state.yaw),
          target[1] + state.dist * Math.sin(state.pitch),
          target[2] + state.dist * cp * Math.cos(state.yaw),
        ];
      }

      function currentMatrices(w, h) {
        var eye = eyePos();
        var view = M4.lookAt(eye, target, [0, 1, 0]);
        var aspect = w / Math.max(1, h);
        var proj;
        if (state.perspective) {
          proj = M4.perspective(T.deg(state.fov), aspect, 0.1, 100);
        } else {
          var halfH = state.dist / 2;
          var halfW = halfH * aspect;
          proj = M4.ortho(-halfW, halfW, -halfH, halfH, 0.1, 100);
        }
        return { eye: eye, view: view, proj: proj };
      }

      function updateReadout(d) {
        d = d || demo;
        if (!d) return;
        var w = d.width || 1;
        var h = d.height || 1;
        var m = currentMatrices(w, h);
        var hotProj = state.perspective ? [11, 14] : [15];
        readoutEl.innerHTML =
          '<span class="kv"><span class="k">相机位置</span><span class="v">' + T.fmtVec(m.eye, 2) + '</span></span>' +
          '<span class="kv"><span class="k">投影</span><span class="v">' +
          (state.perspective
            ? 'perspective(fov=' + T.fmt(state.fov, 0) + '°)'
            : 'ortho(±' + T.fmt(state.dist / 2, 2) + ')') +
          '</span></span>' +
          '<span class="kv"><span class="k">深度测试</span><span class="v ' + (state.depth ? 'good' : 'bad') + '">' +
          (state.depth ? '开启' : '关闭') + '</span></span>' +
          '<span class="kv"><span class="k">yaw / pitch / dist</span><span class="v">' +
          T.fmt(state.yaw, 2) + ' / ' + T.fmt(state.pitch, 2) + ' / ' + T.fmt(state.dist, 2) +
          '</span></span>' +
          '<div style="display:flex;gap:18px;flex-wrap:wrap;width:100%;margin-top:4px">' +
          '<div><div style="color:var(--dim);margin-bottom:4px">view（lookAt）</div>' + T.matrixHtml(m.view) + '</div>' +
          '<div><div style="color:var(--dim);margin-bottom:4px">projection</div>' + T.matrixHtml(m.proj, hotProj) + '</div>' +
          '</div>';
      }

      demo = T.gl.create(canvas, {
        vertex: CAMERA_VS,
        fragment: CAMERA_FS,
        depth: true,
        clear: [0.024, 0.035, 0.07, 1],
        onResize: function (gl, d) {
          updateReadout(d);
        },
        onFrame: function (gl, d) {
          if (!buffer) {
            buffer = T.glBuffer(gl, scene.data, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
          }
          var w = d.width || 1;
          var h = d.height || 1;
          var m = currentMatrices(w, h);

          d.use();
          d.uniform('u_view', m.view);
          d.uniform('u_proj', m.proj);
          d.uniform('u_lightDir', V3.normalize([0.6, 1.0, 0.4]));

          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          var stride = 9 * 4;
          var posLoc = d.attrib('a_position');
          var nrmLoc = d.attrib('a_normal');
          var colLoc = d.attrib('a_color');
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, stride, 0);
          gl.enableVertexAttribArray(nrmLoc);
          gl.vertexAttribPointer(nrmLoc, 3, gl.FLOAT, false, stride, 3 * 4);
          gl.enableVertexAttribArray(colLoc);
          gl.vertexAttribPointer(colLoc, 3, gl.FLOAT, false, stride, 6 * 4);

          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
          if (state.depth) {
            gl.enable(gl.DEPTH_TEST);
            gl.depthFunc(gl.LEQUAL);
            gl.depthMask(true);
          } else {
            gl.disable(gl.DEPTH_TEST);
          }

          // Grid first, then cubes. With depth off, later cubes overwrite
          // earlier ones regardless of their actual distance.
          gl.drawArrays(gl.LINES, scene.cubeVertexCount, scene.gridVertexCount);
          gl.drawArrays(gl.TRIANGLES, 0, scene.cubeVertexCount);
        },
        onError: function (msg) {
          if (msg) infoEl.textContent = msg;
        },
      });

      if (demo) {
        var dragging = false;
        var lastX = 0;
        var lastY = 0;

        canvas.addEventListener('pointerdown', function (e) {
          dragging = true;
          lastX = e.clientX;
          lastY = e.clientY;
          if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
          e.preventDefault();
        });
        canvas.addEventListener('pointermove', function (e) {
          if (!dragging) return;
          var dx = e.clientX - lastX;
          var dy = e.clientY - lastY;
          lastX = e.clientX;
          lastY = e.clientY;
          state.yaw -= dx * 0.008;
          state.pitch = T.clamp(state.pitch + dy * 0.008, 0.08, 1.45);
          updateReadout();
        });
        var endDrag = function (e) {
          dragging = false;
          if (canvas.releasePointerCapture && e && e.pointerId !== undefined) {
            try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
          }
        };
        canvas.addEventListener('pointerup', endDrag);
        canvas.addEventListener('pointercancel', endDrag);
        canvas.addEventListener('wheel', function (e) {
          e.preventDefault();
          state.dist = T.clamp(state.dist * Math.exp(e.deltaY * 0.001), 3.5, 22);
          updateReadout();
        }, { passive: false });

        var camControls = T.controls(controlsEl, [
          {
            type: 'slider', name: 'fov', label: 'FOV（透视）', min: 20, max: 100, step: 1, value: state.fov,
            format: function (v) { return v + '°'; },
            onInput: function (v) { state.fov = v; updateReadout(); },
          },
          {
            type: 'toggle', name: 'perspective', label: '透视投影（关闭 = 正交）', value: state.perspective,
            onInput: function (v) { state.perspective = v; updateReadout(); },
          },
          {
            type: 'toggle', name: 'depth', label: '深度测试', value: state.depth,
            onInput: function (v) { state.depth = v; updateReadout(); },
          },
          {
            type: 'button', name: 'reset', label: '重置视角',
            onClick: function () {
              state.yaw = 0.7;
              state.pitch = 0.55;
              state.dist = 9;
              state.fov = 55;
              state.perspective = true;
              state.depth = true;
              camControls.set('fov', state.fov);
              camControls.set('perspective', state.perspective);
              camControls.set('depth', state.depth);
              updateReadout();
            },
          },
        ]);

        infoEl.textContent = (demo.isWebGL2 ? 'WebGL2' : 'WebGL1') + ' · 5 个立方体 + 地面网格';
        updateReadout(demo);
      }

      // ---------------------------------------------------------------------
      // Demo B: 2D camera pan / zoom (Canvas2D)
      // ---------------------------------------------------------------------
      var canvas2d = root.querySelector('#ch07-camera2d-canvas');
      var info2d = root.querySelector('#ch07-camera2d-info');
      var readout2d = root.querySelector('#ch07-camera2d-readout');
      var controls2dEl = root.querySelector('#ch07-camera2d-controls');

      var cam = { x: 0, y: 0, zoom: 1 };
      var c2d = null;
      var controls2d = null;

      function draw2d(ctx, w, h) {
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var proj = M4.camera2D(cam.x, cam.y, cam.zoom, w, h);
        var halfW = w / (2 * cam.zoom);
        var halfH = h / (2 * cam.zoom);
        var step = 100;

        var gx0 = Math.floor((cam.x - halfW) / step) * step;
        var gx1 = cam.x + halfW;
        var gy0 = Math.floor((cam.y - halfH) / step) * step;
        var gy1 = cam.y + halfH;

        ctx.lineWidth = 1;
        for (var gx = gx0; gx <= gx1; gx += step) {
          var a = M4.worldToScreen(proj, gx, cam.y - halfH, w, h);
          var b = M4.worldToScreen(proj, gx, cam.y + halfH, w, h);
          ctx.strokeStyle = gx === 0 ? 'rgba(76,201,240,0.55)' : 'rgba(76,201,240,0.12)';
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
          ctx.stroke();
        }
        for (var gy = gy0; gy <= gy1; gy += step) {
          var c = M4.worldToScreen(proj, cam.x - halfW, gy, w, h);
          var d = M4.worldToScreen(proj, cam.x + halfW, gy, w, h);
          ctx.strokeStyle = gy === 0 ? 'rgba(124,92,255,0.55)' : 'rgba(76,201,240,0.12)';
          ctx.beginPath();
          ctx.moveTo(c[0], c[1]);
          ctx.lineTo(d[0], d[1]);
          ctx.stroke();
        }

        for (var i = 0; i < SHAPES_2D.length; i++) {
          var s = SHAPES_2D[i];
          var p = M4.worldToScreen(proj, s.x, s.y, w, h);
          ctx.fillStyle = s.color;
          if (s.type === 'circle') {
            ctx.beginPath();
            ctx.arc(p[0], p[1], s.r * cam.zoom, 0, Math.PI * 2);
            ctx.fill();
          } else {
            var tl = M4.worldToScreen(proj, s.x - s.w / 2, s.y + s.h / 2, w, h);
            ctx.fillRect(tl[0], tl[1], s.w * cam.zoom, s.h * cam.zoom);
          }
        }

        // Camera center marker (always at the screen center).
        var center = M4.worldToScreen(proj, cam.x, cam.y, w, h);
        ctx.strokeStyle = '#ffb703';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(center[0] - 8, center[1]);
        ctx.lineTo(center[0] + 8, center[1]);
        ctx.moveTo(center[0], center[1] - 8);
        ctx.lineTo(center[0], center[1] + 8);
        ctx.stroke();
      }

      function updateReadout2d() {
        if (!c2d) return;
        var w = c2d.width || 1;
        var h = c2d.height || 1;
        var proj = M4.camera2D(cam.x, cam.y, cam.zoom, w, h);
        var halfW = w / (2 * cam.zoom);
        var halfH = h / (2 * cam.zoom);
        readout2d.innerHTML =
          '<span class="kv"><span class="k">相机中心</span><span class="v">(' + T.fmt(cam.x, 0) + ', ' + T.fmt(cam.y, 0) + ')</span></span>' +
          '<span class="kv"><span class="k">zoom</span><span class="v">' + T.fmt(cam.zoom, 2) + '</span></span>' +
          '<span class="kv"><span class="k">可见世界矩形</span><span class="v">x [' +
          T.fmt(cam.x - halfW, 0) + ', ' + T.fmt(cam.x + halfW, 0) + '] · y [' +
          T.fmt(cam.y - halfH, 0) + ', ' + T.fmt(cam.y + halfH, 0) + ']</span></span>' +
          '<div style="display:flex;gap:18px;flex-wrap:wrap;width:100%;margin-top:4px">' +
          '<div><div style="color:var(--dim);margin-bottom:4px">projection（ortho）</div>' +
          T.matrixHtml(proj, [0, 5, 12, 13]) + '</div>' +
          '</div>';
      }

      c2d = T.canvas2d(canvas2d, draw2d, { animate: false });
      controls2d = T.controls(controls2dEl, [
        {
          type: 'slider', name: 'x', label: '相机 x', min: -500, max: 500, step: 10, value: cam.x,
          format: function (v) { return T.fmt(v, 0); },
          onInput: function (v) { cam.x = v; c2d.redraw(); updateReadout2d(); },
        },
        {
          type: 'slider', name: 'y', label: '相机 y', min: -300, max: 300, step: 10, value: cam.y,
          format: function (v) { return T.fmt(v, 0); },
          onInput: function (v) { cam.y = v; c2d.redraw(); updateReadout2d(); },
        },
        {
          type: 'slider', name: 'zoom', label: 'zoom', min: 0.25, max: 3, step: 0.05, value: cam.zoom,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { cam.zoom = v; c2d.redraw(); updateReadout2d(); },
        },
      ]);

      var panning = false;
      var panX = 0;
      var panY = 0;
      canvas2d.addEventListener('pointerdown', function (e) {
        panning = true;
        panX = e.clientX;
        panY = e.clientY;
        if (canvas2d.setPointerCapture) canvas2d.setPointerCapture(e.pointerId);
        e.preventDefault();
      });
      canvas2d.addEventListener('pointermove', function (e) {
        if (!panning) return;
        var dx = e.clientX - panX;
        var dy = e.clientY - panY;
        panX = e.clientX;
        panY = e.clientY;
        cam.x = T.clamp(cam.x - dx / cam.zoom, -500, 500);
        cam.y = T.clamp(cam.y + dy / cam.zoom, -300, 300);
        controls2d.set('x', cam.x);
        controls2d.set('y', cam.y);
      });
      var endPan = function (e) {
        panning = false;
        if (canvas2d.releasePointerCapture && e && e.pointerId !== undefined) {
          try { canvas2d.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        }
      };
      canvas2d.addEventListener('pointerup', endPan);
      canvas2d.addEventListener('pointercancel', endPan);

      info2d.textContent = 'gfx 2D 相机：世界原点在画布中心，y 向上 · 网格 100 单位';
      updateReadout2d();

      // ---------------------------------------------------------------------
      // Demo C: orbit camera + frustum animation (Canvas2D)
      // ---------------------------------------------------------------------
      var orbitCanvas = root.querySelector('#ch12-orbit-anim-canvas');
      var orbitInfo = root.querySelector('#ch12-orbit-anim-info');
      var orbitReadout = root.querySelector('#ch12-orbit-anim-readout');
      var orbitControlsEl = root.querySelector('#ch12-orbit-anim-controls');

      var orbitState = { yaw: 0.7, fov: 55, dist: 9, perspective: true, speed: 0.6 };
      var orbit2d = null;
      var orbitLastReadout = 0;

      var ORBIT_CUBES = [
        { x: 1.4, z: 2.0, c: '#f472b6' },
        { x: 0, z: 0, c: '#4cc9f0' },
        { x: -2.2, z: 0.8, c: '#7c5cff' },
        { x: 2.2, z: -0.6, c: '#ffb703' },
        { x: -0.6, z: -1.0, c: '#3ddc97' },
      ];
      var ORBIT_POINT = [2.5, 0.5, -1.5];

      function orbitEye() {
        var cp = Math.cos(0.55);
        return [
          orbitState.dist * cp * Math.sin(orbitState.yaw),
          0.6 + orbitState.dist * Math.sin(0.55),
          orbitState.dist * cp * Math.cos(orbitState.yaw),
        ];
      }

      function orbitMatrices() {
        var eye = orbitEye();
        var target = [0, 0.6, 0];
        var view = M4.lookAt(eye, target, [0, 1, 0]);
        var aspect = 16 / 9;
        var proj = orbitState.perspective
          ? M4.perspective(T.deg(orbitState.fov), aspect, 0.1, 100)
          : M4.ortho(
              -(orbitState.dist / 2) * aspect, (orbitState.dist / 2) * aspect,
              -orbitState.dist / 2, orbitState.dist / 2, 0.1, 100
            );
        return { eye: eye, target: target, view: view, proj: proj };
      }

      function orbitProject(m, p) {
        var vp = M4.multiply(m.proj, m.view);
        var clip = M4.transformPoint(vp, p[0], p[1], p[2]);
        var w = clip[3] || 1e-6;
        return { clip: clip, ndc: [clip[0] / w, clip[1] / w, clip[2] / w], w: w };
      }

      function drawOrbit(ctx, w, h, time, dt) {
        orbitState.yaw += dt * orbitState.speed;
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var m = orbitMatrices();
        var extent = orbitState.dist + 4;
        var scale = Math.min(w, h) / (2 * extent);
        var cx = w * 0.5;
        var cy = h * 0.5;
        function sx(x) { return cx + x * scale; }
        function sy(z) { return cy + z * scale; }

        // Ground grid.
        ctx.strokeStyle = 'rgba(76,201,240,0.10)';
        ctx.lineWidth = 1;
        for (var g = -Math.ceil(extent); g <= Math.ceil(extent); g += 2) {
          ctx.beginPath();
          ctx.moveTo(sx(g), sy(-extent));
          ctx.lineTo(sx(g), sy(extent));
          ctx.moveTo(sx(-extent), sy(g));
          ctx.lineTo(sx(extent), sy(g));
          ctx.stroke();
        }

        // Cubes as dots.
        for (var i = 0; i < ORBIT_CUBES.length; i++) {
          var c = ORBIT_CUBES[i];
          ctx.fillStyle = c.c;
          ctx.beginPath();
          ctx.arc(sx(c.x), sy(c.z), 5, 0, Math.PI * 2);
          ctx.fill();
        }

        // Target.
        ctx.strokeStyle = '#ffb703';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx(0) - 7, sy(0));
        ctx.lineTo(sx(0) + 7, sy(0));
        ctx.moveTo(sx(0), sy(0) - 7);
        ctx.lineTo(sx(0), sy(0) + 7);
        ctx.stroke();

        // Frustum wedge from eye toward target.
        var ex = m.eye[0], ez = m.eye[2];
        var dx = m.target[0] - ex, dz = m.target[2] - ez;
        var dl = Math.hypot(dx, dz) || 1;
        var ux = dx / dl, uz = dz / dl;
        var px = -uz, pz = ux;
        var len = orbitState.dist * 1.7;
        var exs = sx(ex), ezs = sy(ez);
        ctx.strokeStyle = 'rgba(76,201,240,0.75)';
        ctx.fillStyle = 'rgba(76,201,240,0.10)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (orbitState.perspective) {
          var half = Math.atan(Math.tan(T.deg(orbitState.fov) / 2) * (16 / 9));
          var ca = Math.cos(half), sa = Math.sin(half);
          var lx = ux * ca - uz * sa, lz = uz * ca + ux * sa;
          var rx = ux * ca + uz * sa, rz = uz * ca - ux * sa;
          ctx.moveTo(exs, ezs);
          ctx.lineTo(sx(ex + lx * len), sy(ez + lz * len));
          ctx.lineTo(sx(ex + rx * len), sy(ez + rz * len));
        } else {
          var halfW = (orbitState.dist / 2) * (16 / 9);
          ctx.moveTo(sx(ex + px * halfW), sy(ez + pz * halfW));
          ctx.lineTo(sx(ex + ux * len + px * halfW), sy(ez + uz * len + pz * halfW));
          ctx.lineTo(sx(ex + ux * len - px * halfW), sy(ez + uz * len - pz * halfW));
          ctx.lineTo(sx(ex - px * halfW), sy(ez - pz * halfW));
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Test point P and line from eye.
        var p = ORBIT_POINT;
        ctx.strokeStyle = 'rgba(244,114,182,0.55)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(exs, ezs);
        ctx.lineTo(sx(p[0]), sy(p[2]));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#f472b6';
        ctx.beginPath();
        ctx.arc(sx(p[0]), sy(p[2]), 5, 0, Math.PI * 2);
        ctx.fill();

        // Eye marker.
        ctx.fillStyle = '#4cc9f0';
        ctx.beginPath();
        ctx.arc(exs, ezs, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#c9d7ee';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText('eye', exs + 9, ezs - 6);
        ctx.fillText('target', sx(0) - 54, sy(0) - 10);
        ctx.fillStyle = '#f472b6';
        ctx.fillText('P', sx(p[0]) + 8, sy(p[2]) - 6);

        // Mini screen preview (top-right).
        var sw = Math.min(150, w * 0.34);
        var sh = sw * 9 / 16;
        var ox = w - sw - 12;
        var oy = 12;
        ctx.fillStyle = 'rgba(10,16,32,0.85)';
        ctx.strokeStyle = '#2a3f6b';
        ctx.lineWidth = 1;
        T.roundRect(ctx, ox, oy, sw, sh, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#8fa3c4';
        ctx.font = '10px ui-monospace, monospace';
        ctx.fillText('屏幕预览', ox + 6, oy + 13);
        var pr = orbitProject(m, p);
        var inView = pr.w > 0 && Math.abs(pr.ndc[0]) <= 1 && Math.abs(pr.ndc[1]) <= 1;
        if (inView) {
          var dotX = ox + (pr.ndc[0] * 0.5 + 0.5) * sw;
          var dotY = oy + (1 - (pr.ndc[1] * 0.5 + 0.5)) * sh;
          ctx.fillStyle = '#f472b6';
          ctx.beginPath();
          ctx.arc(dotX, dotY, 4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = '#ff6b6b';
          ctx.fillText('P 在视锥外', ox + 6, oy + sh - 8);
        }

        if (time - orbitLastReadout > 0.1) {
          orbitLastReadout = time;
          updateOrbitReadout();
        }
      }

      function updateOrbitReadout() {
        if (!orbit2d) return;
        var m = orbitMatrices();
        var pr = orbitProject(m, ORBIT_POINT);
        var inView = pr.w > 0 && Math.abs(pr.ndc[0]) <= 1 && Math.abs(pr.ndc[1]) <= 1;
        orbitReadout.innerHTML =
          '<span class="kv"><span class="k">相机位置</span><span class="v">' + T.fmtVec(m.eye, 2) + '</span></span>' +
          '<span class="kv"><span class="k">yaw</span><span class="v">' + T.fmt(orbitState.yaw, 2) + ' rad</span></span>' +
          '<span class="kv"><span class="k">投影</span><span class="v">' +
          (orbitState.perspective
            ? 'perspective(fov=' + T.fmt(orbitState.fov, 0) + '°)'
            : 'ortho(±' + T.fmt(orbitState.dist / 2, 2) + ')') +
          '</span></span>' +
          '<span class="kv"><span class="k">P 的 NDC</span><span class="v">(' +
          T.fmt(pr.ndc[0], 2) + ', ' + T.fmt(pr.ndc[1], 2) + ')</span></span>' +
          '<span class="kv"><span class="k">P 状态</span><span class="v ' + (inView ? 'good' : 'bad') + '">' +
          (inView ? '在屏幕内' : '在视锥外') + '</span></span>';
      }

      orbit2d = T.canvas2d(orbitCanvas, drawOrbit, { animate: true });
      var orbitControls = T.controls(orbitControlsEl, [
        {
          type: 'slider', name: 'speed', label: '环绕速度', min: 0, max: 2, step: 0.05, value: orbitState.speed,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { orbitState.speed = v; },
        },
        {
          type: 'slider', name: 'fov', label: 'FOV（透视）', min: 20, max: 100, step: 1, value: orbitState.fov,
          format: function (v) { return v + '°'; },
          onInput: function (v) { orbitState.fov = v; updateOrbitReadout(); },
        },
        {
          type: 'slider', name: 'dist', label: '相机距离', min: 4, max: 16, step: 0.5, value: orbitState.dist,
          format: function (v) { return T.fmt(v, 1); },
          onInput: function (v) { orbitState.dist = v; updateOrbitReadout(); },
        },
        {
          type: 'toggle', name: 'perspective', label: '透视投影（关闭 = 正交）', value: orbitState.perspective,
          onInput: function (v) { orbitState.perspective = v; updateOrbitReadout(); },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () {
            orbitState.yaw = 0.7;
            orbitState.fov = 55;
            orbitState.dist = 9;
            orbitState.perspective = true;
            orbitState.speed = 0.6;
            orbitControls.set('speed', orbitState.speed);
            orbitControls.set('fov', orbitState.fov);
            orbitControls.set('dist', orbitState.dist);
            orbitControls.set('perspective', orbitState.perspective);
            updateOrbitReadout();
          },
        },
      ]);
      orbitInfo.textContent = '俯视 xz 平面 · 视锥（透视扇形 / 正交矩形） · 右上角 = 屏幕预览';
      updateOrbitReadout();

      // ---------------------------------------------------------------------
      // Demo D: view-matrix step-through (Canvas2D)
      // ---------------------------------------------------------------------
      var stepsCanvas = root.querySelector('#ch12-view-steps-canvas');
      var stepsInfo = root.querySelector('#ch12-view-steps-info');
      var stepsReadout = root.querySelector('#ch12-view-steps-readout');
      var stepsControlsEl = root.querySelector('#ch12-view-steps-controls');

      var stepsState = { yaw: 0.7, dist: 9, px: 2.5, pz: -1.5, auto: true, step: 0 };
      var steps2d = null;
      var stepsTimer = 0;
      var stepsControls = null;
      var stepsSyncing = false;

      function stepsCamera() {
        var cp = Math.cos(0.55);
        var eye = [
          stepsState.dist * cp * Math.sin(stepsState.yaw),
          0.6 + stepsState.dist * Math.sin(0.55),
          stepsState.dist * cp * Math.cos(stepsState.yaw),
        ];
        var target = [0, 0.6, 0];
        var view = M4.lookAt(eye, target, [0, 1, 0]);
        var proj = M4.perspective(T.deg(55), 16 / 9, 0.1, 100);
        return { eye: eye, target: target, view: view, proj: proj };
      }

      function stepsData() {
        var cam = stepsCamera();
        var world = [stepsState.px, 0.5, stepsState.pz];
        var viewP = M4.transformPoint(cam.view, world[0], world[1], world[2]);
        var clip = M4.transformPoint(cam.proj, viewP[0], viewP[1], viewP[2]);
        var w = clip[3] || 1e-6;
        var ndc = [clip[0] / w, clip[1] / w, clip[2] / w];
        var screen = [(ndc[0] * 0.5 + 0.5) * 640, (1 - (ndc[1] * 0.5 + 0.5)) * 360];
        return { cam: cam, world: world, viewP: viewP, clip: clip, w: w, ndc: ndc, screen: screen };
      }

      function drawSteps(ctx, w, h, time, dt) {
        if (stepsState.auto) {
          stepsTimer += dt;
          if (stepsTimer > 1.2) {
            stepsTimer = 0;
            var next = (stepsState.step + 1) % 5;
            if (stepsControls) {
              stepsSyncing = true;
              stepsControls.set('step', next);
              stepsSyncing = false;
            } else {
              stepsState.step = next;
            }
          }
        }
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var d = stepsData();
        var leftW = w * 0.5;
        var extent = stepsState.dist + 4;
        var scale = Math.min(leftW, h) / (2 * extent);
        var cx = leftW * 0.5;
        var cy = h * 0.5;
        function sx(x) { return cx + x * scale; }
        function sy(z) { return cy + z * scale; }

        // Left: top-down world.
        ctx.strokeStyle = 'rgba(76,201,240,0.10)';
        ctx.lineWidth = 1;
        for (var g = -Math.ceil(extent); g <= Math.ceil(extent); g += 2) {
          ctx.beginPath();
          ctx.moveTo(sx(g), sy(-extent));
          ctx.lineTo(sx(g), sy(extent));
          ctx.moveTo(sx(-extent), sy(g));
          ctx.lineTo(sx(extent), sy(g));
          ctx.stroke();
        }
        ctx.strokeStyle = '#ffb703';
        ctx.beginPath();
        ctx.moveTo(sx(0) - 6, sy(0));
        ctx.lineTo(sx(0) + 6, sy(0));
        ctx.moveTo(sx(0), sy(0) - 6);
        ctx.lineTo(sx(0), sy(0) + 6);
        ctx.stroke();

        var ex = d.cam.eye[0], ez = d.cam.eye[2];
        ctx.strokeStyle = 'rgba(76,201,240,0.55)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(sx(ex), sy(ez));
        ctx.lineTo(sx(0), sy(0));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#4cc9f0';
        ctx.beginPath();
        ctx.arc(sx(ex), sy(ez), 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#c9d7ee';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText('eye', sx(ex) + 9, sy(ez) - 6);

        ctx.strokeStyle = 'rgba(244,114,182,0.55)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(sx(ex), sy(ez));
        ctx.lineTo(sx(stepsState.px), sy(stepsState.pz));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#f472b6';
        ctx.beginPath();
        ctx.arc(sx(stepsState.px), sy(stepsState.pz), 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText('P', sx(stepsState.px) + 8, sy(stepsState.pz) - 6);

        // Right: 5 stage cards.
        var rx = leftW + 10;
        var rw = w - rx - 10;
        var stages = [
          { name: '① 世界坐标 P', val: '(' + T.fmt(d.world[0], 2) + ', ' + T.fmt(d.world[1], 2) + ', ' + T.fmt(d.world[2], 2) + ')' },
          { name: '② 视图空间 view·P', val: '(' + T.fmt(d.viewP[0], 2) + ', ' + T.fmt(d.viewP[1], 2) + ', ' + T.fmt(d.viewP[2], 2) + ')' },
          { name: '③ 裁剪空间 proj·view·P', val: '(' + T.fmt(d.clip[0], 2) + ', ' + T.fmt(d.clip[1], 2) + ', ' + T.fmt(d.clip[2], 2) + ', w=' + T.fmt(d.w, 2) + ')' },
          { name: '④ NDC = clip / w', val: '(' + T.fmt(d.ndc[0], 2) + ', ' + T.fmt(d.ndc[1], 2) + ', ' + T.fmt(d.ndc[2], 2) + ')' },
          { name: '⑤ 屏幕像素（640×360）', val: '(' + T.fmt(d.screen[0], 0) + ', ' + T.fmt(d.screen[1], 0) + ')' },
        ];
        var cardH = Math.max(28, (h - 20) / 5 - 6);
        var small = w < 420;
        for (var i = 0; i < stages.length; i++) {
          var y = 10 + i * (cardH + 6);
          var active = i === stepsState.step;
          ctx.fillStyle = active ? 'rgba(76,201,240,0.16)' : 'rgba(16,26,48,0.7)';
          ctx.strokeStyle = active ? '#4cc9f0' : '#1e2f52';
          ctx.lineWidth = active ? 1.5 : 1;
          T.roundRect(ctx, rx, y, rw, cardH, 6);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = active ? '#dbe8ff' : '#8fa3c4';
          ctx.font = (small ? 9 : 10) + 'px ui-monospace, monospace';
          ctx.fillText(stages[i].name, rx + 8, y + 13);
          ctx.fillStyle = active ? '#4cc9f0' : '#c9d7ee';
          ctx.font = (small ? 9 : 11) + 'px ui-monospace, monospace';
          ctx.fillText(stages[i].val, rx + 8, y + cardH - 6);
        }
      }

      function updateStepsReadout() {
        var d = stepsData();
        var inView = d.w > 0 && Math.abs(d.ndc[0]) <= 1 && Math.abs(d.ndc[1]) <= 1;
        stepsReadout.innerHTML =
          '<span class="kv"><span class="k">相机位置</span><span class="v">' + T.fmtVec(d.cam.eye, 2) + '</span></span>' +
          '<span class="kv"><span class="k">当前步骤</span><span class="v">' + (stepsState.step + 1) + ' / 5</span></span>' +
          '<span class="kv"><span class="k">clip.w</span><span class="v">' + T.fmt(d.w, 2) + '</span></span>' +
          '<span class="kv"><span class="k">NDC</span><span class="v">(' + T.fmt(d.ndc[0], 2) + ', ' + T.fmt(d.ndc[1], 2) + ')</span></span>' +
          '<span class="kv"><span class="k">屏幕像素</span><span class="v">(' + T.fmt(d.screen[0], 0) + ', ' + T.fmt(d.screen[1], 0) + ')</span></span>' +
          '<span class="kv"><span class="k">可见性</span><span class="v ' + (inView ? 'good' : 'bad') + '">' +
          (inView ? '在屏幕内' : '在视锥外') + '</span></span>';
      }

      steps2d = T.canvas2d(stepsCanvas, drawSteps, { animate: true });
      stepsControls = T.controls(stepsControlsEl, [
        {
          type: 'slider', name: 'step', label: '步骤', min: 0, max: 4, step: 1, value: stepsState.step,
          format: function (v) { return '第 ' + (v + 1) + ' 步'; },
          onInput: function (v) {
            stepsState.step = v;
            stepsTimer = 0;
            if (!stepsSyncing && stepsState.auto) {
              stepsState.auto = false;
              stepsControls.set('auto', false);
            }
            updateStepsReadout();
          },
        },
        {
          type: 'slider', name: 'yaw', label: '相机 yaw', min: 0, max: 6.28, step: 0.05, value: stepsState.yaw,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { stepsState.yaw = v; updateStepsReadout(); },
        },
        {
          type: 'slider', name: 'dist', label: '相机距离', min: 4, max: 16, step: 0.5, value: stepsState.dist,
          format: function (v) { return T.fmt(v, 1); },
          onInput: function (v) { stepsState.dist = v; updateStepsReadout(); },
        },
        {
          type: 'slider', name: 'px', label: '点 P 的 x', min: -4, max: 4, step: 0.1, value: stepsState.px,
          format: function (v) { return T.fmt(v, 1); },
          onInput: function (v) { stepsState.px = v; updateStepsReadout(); },
        },
        {
          type: 'slider', name: 'pz', label: '点 P 的 z', min: -4, max: 4, step: 0.1, value: stepsState.pz,
          format: function (v) { return T.fmt(v, 1); },
          onInput: function (v) { stepsState.pz = v; updateStepsReadout(); },
        },
        {
          type: 'toggle', name: 'auto', label: '自动播放', value: stepsState.auto,
          onInput: function (v) { stepsState.auto = v; stepsTimer = 0; },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () {
            stepsState.yaw = 0.7;
            stepsState.dist = 9;
            stepsState.px = 2.5;
            stepsState.pz = -1.5;
            stepsState.step = 0;
            stepsState.auto = true;
            stepsTimer = 0;
            stepsSyncing = true;
            stepsControls.set('step', stepsState.step);
            stepsControls.set('yaw', stepsState.yaw);
            stepsControls.set('dist', stepsState.dist);
            stepsControls.set('px', stepsState.px);
            stepsControls.set('pz', stepsState.pz);
            stepsControls.set('auto', stepsState.auto);
            stepsSyncing = false;
            updateStepsReadout();
          },
        },
      ]);
      stepsInfo.textContent = '拖动滑块改变相机和点 P · 自动播放每 1.2 秒走一步';
      updateStepsReadout();
    },
  });
})();
