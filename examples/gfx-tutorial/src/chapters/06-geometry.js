/**
 * Chapter 04 — Geometry and primitives: a rectangle is two triangles.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  // ---------------------------------------------------------------------------
  // Geometry generators mirroring packages/gfx/src/components/2d/*.ts
  // ---------------------------------------------------------------------------

  function createRectGeometry(x, y, z, width, height) {
    return new Float32Array([
      x, y, z,
      x + width, y, z,
      x, y + height, z,
      x + width, y, z,
      x + width, y + height, z,
      x, y + height, z,
    ]);
  }

  function createCircleGeometry(x, y, z, radius, segments) {
    var vertexCount = segments * 3 * 3;
    var vertices = new Float32Array(vertexCount);
    var offset = 0;
    for (var i = 0; i < segments; i++) {
      var angle1 = (i / segments) * Math.PI * 2;
      var angle2 = ((i + 1) / segments) * Math.PI * 2;
      vertices[offset++] = x;
      vertices[offset++] = y;
      vertices[offset++] = z;
      vertices[offset++] = x + Math.cos(angle1) * radius;
      vertices[offset++] = y + Math.sin(angle1) * radius;
      vertices[offset++] = z;
      vertices[offset++] = x + Math.cos(angle2) * radius;
      vertices[offset++] = y + Math.sin(angle2) * radius;
      vertices[offset++] = z;
    }
    return vertices;
  }

  function createArcGeometry(x, y, z, radius, startAngle, endAngle, segments) {
    var angleRange = endAngle - startAngle;
    var segmentAngle = angleRange / segments;
    var vertexCount = segments * 3 * 3;
    var vertices = new Float32Array(vertexCount);
    var offset = 0;
    for (var i = 0; i < segments; i++) {
      var angle1 = startAngle + segmentAngle * i;
      var angle2 = startAngle + segmentAngle * (i + 1);
      vertices[offset++] = x;
      vertices[offset++] = y;
      vertices[offset++] = z;
      vertices[offset++] = x + Math.cos(angle1) * radius;
      vertices[offset++] = y + Math.sin(angle1) * radius;
      vertices[offset++] = z;
      vertices[offset++] = x + Math.cos(angle2) * radius;
      vertices[offset++] = y + Math.sin(angle2) * radius;
      vertices[offset++] = z;
    }
    return vertices;
  }

  function createRingGeometry(x, y, z, innerRadius, outerRadius, segments) {
    var vertexCount = segments * 6 * 3;
    var vertices = new Float32Array(vertexCount);
    var offset = 0;
    for (var i = 0; i < segments; i++) {
      var angle1 = (i / segments) * Math.PI * 2;
      var angle2 = ((i + 1) / segments) * Math.PI * 2;
      var inner1X = x + Math.cos(angle1) * innerRadius;
      var inner1Y = y + Math.sin(angle1) * innerRadius;
      var outer1X = x + Math.cos(angle1) * outerRadius;
      var outer1Y = y + Math.sin(angle1) * outerRadius;
      var inner2X = x + Math.cos(angle2) * innerRadius;
      var inner2Y = y + Math.sin(angle2) * innerRadius;
      var outer2X = x + Math.cos(angle2) * outerRadius;
      var outer2Y = y + Math.sin(angle2) * outerRadius;

      vertices[offset++] = inner1X;
      vertices[offset++] = inner1Y;
      vertices[offset++] = z;
      vertices[offset++] = outer1X;
      vertices[offset++] = outer1Y;
      vertices[offset++] = z;
      vertices[offset++] = inner2X;
      vertices[offset++] = inner2Y;
      vertices[offset++] = z;

      vertices[offset++] = outer1X;
      vertices[offset++] = outer1Y;
      vertices[offset++] = z;
      vertices[offset++] = outer2X;
      vertices[offset++] = outer2Y;
      vertices[offset++] = z;
      vertices[offset++] = inner2X;
      vertices[offset++] = inner2Y;
      vertices[offset++] = z;
    }
    return vertices;
  }

  function createStarGeometry(x, y, z, numPoints, innerRadius, outerRadius) {
    var vertexCount = numPoints * 2 * 3 * 3;
    var vertices = new Float32Array(vertexCount);
    var offset = 0;
    var angleStep = Math.PI / numPoints;
    for (var i = 0; i < numPoints * 2; i++) {
      var angle1 = i * angleStep - Math.PI / 2;
      var angle2 = (i + 1) * angleStep - Math.PI / 2;
      var radius1 = i % 2 === 0 ? outerRadius : innerRadius;
      var radius2 = (i + 1) % 2 === 0 ? outerRadius : innerRadius;
      vertices[offset++] = x;
      vertices[offset++] = y;
      vertices[offset++] = z;
      vertices[offset++] = x + Math.cos(angle1) * radius1;
      vertices[offset++] = y + Math.sin(angle1) * radius1;
      vertices[offset++] = z;
      vertices[offset++] = x + Math.cos(angle2) * radius2;
      vertices[offset++] = y + Math.sin(angle2) * radius2;
      vertices[offset++] = z;
    }
    return vertices;
  }

  function createPolygonGeometry(points, z) {
    if (points.length < 3) return new Float32Array(0);
    var vertices = [];
    for (var i = 0; i < points.length; i++) {
      var p1 = points[i];
      var p2 = points[(i + 1) % points.length];
      vertices.push(0, 0, z);
      vertices.push(p1.x, p1.y, z);
      vertices.push(p2.x, p2.y, z);
    }
    return new Float32Array(vertices);
  }

  var SHAPE_RADIUS = 110;

  function buildGeometry(shape, segments) {
    if (shape === 'rect') {
      var w = 200;
      var h = 130;
      return createRectGeometry(-w / 2, -h / 2, 0, w, h);
    }
    if (shape === 'circle') {
      return createCircleGeometry(0, 0, 0, SHAPE_RADIUS, segments);
    }
    if (shape === 'arc') {
      return createArcGeometry(0, 0, 0, SHAPE_RADIUS, 0, Math.PI * 1.5, segments);
    }
    if (shape === 'ring') {
      return createRingGeometry(0, 0, 0, SHAPE_RADIUS * 0.55, SHAPE_RADIUS, segments);
    }
    if (shape === 'star') {
      return createStarGeometry(0, 0, 0, 5, SHAPE_RADIUS * 0.45, SHAPE_RADIUS);
    }
    if (shape === 'polygon') {
      var pts = [];
      var sides = 6;
      for (var i = 0; i < sides; i++) {
        var a = (i * 2 * Math.PI) / sides - Math.PI / 2;
        pts.push({ x: SHAPE_RADIUS * Math.cos(a), y: SHAPE_RADIUS * Math.sin(a) });
      }
      return createPolygonGeometry(pts, 0);
    }
    return new Float32Array(0);
  }

  /**
   * Label unique vertex positions with their first array index. When the
   * vertex list is small, also label the second occurrence of duplicated
   * positions (non-indexed triangle lists repeat shared vertices).
   */
  function collectLabels(vertices) {
    var count = vertices.length / 3;
    var counts = {};
    var keys = [];
    var i, key;
    for (i = 0; i < count; i++) {
      key = Math.round(vertices[i * 3] * 10) + ',' + Math.round(vertices[i * 3 + 1] * 10);
      keys.push(key);
      counts[key] = (counts[key] || 0) + 1;
    }
    var labelAll = count <= 36;
    var seen = {};
    var labels = [];
    for (i = 0; i < count; i++) {
      key = keys[i];
      var n = seen[key] || 0;
      seen[key] = n + 1;
      if (n === 0) {
        labels.push({ index: i, x: vertices[i * 3], y: vertices[i * 3 + 1], offset: 0 });
      } else if (labelAll && n === 1 && counts[key] === 2) {
        labels.push({ index: i, x: vertices[i * 3], y: vertices[i * 3 + 1], offset: 1 });
      }
    }
    return labels;
  }

  var RECT_EXCERPT = [
    'function createRectGeometry(',
    '  x: number,',
    '  y: number,',
    '  z: number,',
    '  width: number,',
    '  height: number',
    '): Float32Array {',
    '  return new Float32Array([',
    '    x, y, z,',
    '    x + width, y, z,',
    '    x, y + height, z,',
    '    x + width, y, z,',
    '    x + width, y + height, z,',
    '    x, y + height, z',
    '  ])',
    '}',
  ].join('\n');

  var CIRCLE_EXCERPT = [
    'function createCircleGeometry(',
    '  x: number, y: number, z: number,',
    '  radius: number, segments: number = 32',
    '): Float32Array {',
    '  const vertexCount = segments * 3 * 3',
    '  const vertices = new Float32Array(vertexCount)',
    '  let offset = 0',
    '  for (let i = 0; i < segments; i++) {',
    '    const angle1 = (i / segments) * Math.PI * 2',
    '    const angle2 = ((i + 1) / segments) * Math.PI * 2',
    '    // 圆心 (x, y, z)',
    '    vertices[offset++] = x',
    '    vertices[offset++] = y',
    '    vertices[offset++] = z',
    '    // 圆周点 1：angle1',
    '    vertices[offset++] = x + Math.cos(angle1) * radius',
    '    vertices[offset++] = y + Math.sin(angle1) * radius',
    '    vertices[offset++] = z',
    '    // ... 圆周点 2：angle2（同样的 3 行）',
    '  }',
    '  return vertices',
    '}',
  ].join('\n');

  var CACHE_EXCERPT = [
    'if (fill) {',
    '  if (!cachedGeometry || ',
    '      cachedWidth !== width ||',
    '      cachedHeight !== height) {',
    '    cachedGeometry = createRectGeometry(0, 0, 0, width, height)',
    '    cachedWidth = width',
    '    cachedHeight = height',
    '  }',
  ].join('\n');

  var FAN_VS = [
    'attribute vec2 a_position;',
    'uniform mat4 u_proj;',
    'void main() {',
    '  gl_Position = u_proj * vec4(a_position, 0.0, 1.0);',
    '}',
  ].join('\n');

  var FAN_FS = [
    'precision mediump float;',
    'uniform vec4 u_color;',
    'void main() {',
    '  gl_FragColor = u_color;',
    '}',
  ].join('\n');

  var FAN_WGSL = [
    'struct Uniforms {',
    '  proj: mat4x4<f32>,',
    '  color: vec4<f32>,',
    '};',
    '@group(0) @binding(0) var<uniform> u: Uniforms;',
    '',
    'struct VertexOut {',
    '  @builtin(position) position: vec4<f32>,',
    '};',
    '',
    '@vertex',
    'fn vs_main(@location(0) position: vec2<f32>) -> VertexOut {',
    '  var result: VertexOut;',
    '  result.position = u.proj * vec4<f32>(position, 0.0, 1.0);',
    '  return result;',
    '}',
    '',
    '@fragment',
    'fn fs_main() -> @location(0) vec4<f32> {',
    '  return u.color;',
    '}',
  ].join('\n');

  var FAN_GLSL300 = [
    '#version 300 es',
    '// ===== vertex shader =====',
    'layout(location = 0) in vec2 a_position;',
    'uniform mat4 u_proj;',
    'void main() {',
    '  gl_Position = u_proj * vec4(a_position, 0.0, 1.0);',
    '}',
    '',
    '#version 300 es',
    '// ===== fragment shader =====',
    'precision mediump float;',
    'uniform vec4 u_color;',
    'out vec4 fragColor;',
    'void main() {',
    '  fragColor = u_color;',
    '}',
  ].join('\n');

  var FAN_GLSL100 = [
    '// ===== vertex shader =====',
    'attribute vec2 a_position;',
    'uniform mat4 u_proj;',
    'void main() {',
    '  gl_Position = u_proj * vec4(a_position, 0.0, 1.0);',
    '}',
    '',
    '// ===== fragment shader =====',
    'precision mediump float;',
    'uniform vec4 u_color;',
    'void main() {',
    '  gl_FragColor = u_color;',
    '}',
  ].join('\n');

  var WINDING_SVG =
    '<div class="diagram" id="ch06-winding-diagram">' +
    '<svg viewBox="0 0 680 260" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="绕序：CCW 正面与 CW 背面">' +
    '<defs>' +
    '<marker id="ch06-m-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3ddc97"/></marker>' +
    '<marker id="ch06-m-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ff6b6b"/></marker>' +
    '</defs>' +
    '<line x1="340" y1="20" x2="340" y2="240" stroke="#1e2f52" stroke-width="1"/>' +
    '<text x="180" y="30" fill="#3ddc97" font-size="12" font-family="monospace" text-anchor="middle">CCW：正面（front face）</text>' +
    '<text x="180" y="48" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">gl.frontFace(gl.CCW)（默认）</text>' +
    '<polygon points="120,170 240,170 180,70" fill="rgba(61,220,151,0.18)" stroke="#3ddc97" stroke-width="2"/>' +
    '<line x1="130" y1="170" x2="230" y2="170" stroke="#3ddc97" stroke-width="1.4" marker-end="url(#ch06-m-green)"/>' +
    '<line x1="235" y1="162" x2="185" y2="80" stroke="#3ddc97" stroke-width="1.4" marker-end="url(#ch06-m-green)"/>' +
    '<line x1="175" y1="80" x2="125" y2="162" stroke="#3ddc97" stroke-width="1.4" marker-end="url(#ch06-m-green)"/>' +
    '<circle cx="120" cy="170" r="4" fill="#3ddc97"/>' +
    '<circle cx="240" cy="170" r="4" fill="#3ddc97"/>' +
    '<circle cx="180" cy="70" r="4" fill="#3ddc97"/>' +
    '<text x="108" y="186" fill="#3ddc97" font-size="11" font-family="monospace">v0</text>' +
    '<text x="246" y="186" fill="#3ddc97" font-size="11" font-family="monospace">v1</text>' +
    '<text x="180" y="62" fill="#3ddc97" font-size="11" font-family="monospace" text-anchor="middle">v2</text>' +
    '<circle cx="180" cy="215" r="10" fill="none" stroke="#3ddc97" stroke-width="1.4"/>' +
    '<circle cx="180" cy="215" r="3" fill="#3ddc97"/>' +
    '<text x="198" y="219" fill="#93a4c3" font-size="10" font-family="monospace">法线指向观察者（+Z）</text>' +
    '<text x="500" y="30" fill="#ff6b6b" font-size="12" font-family="monospace" text-anchor="middle">CW：背面（back face）</text>' +
    '<text x="500" y="48" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">gl.cullFace(gl.BACK) 时被剔除</text>' +
    '<polygon points="440,170 500,70 560,170" fill="rgba(255,107,107,0.18)" stroke="#ff6b6b" stroke-width="2"/>' +
    '<line x1="448" y1="162" x2="492" y2="82" stroke="#ff6b6b" stroke-width="1.4" marker-end="url(#ch06-m-red)"/>' +
    '<line x1="508" y1="82" x2="552" y2="162" stroke="#ff6b6b" stroke-width="1.4" marker-end="url(#ch06-m-red)"/>' +
    '<line x1="550" y1="170" x2="450" y2="170" stroke="#ff6b6b" stroke-width="1.4" marker-end="url(#ch06-m-red)"/>' +
    '<circle cx="440" cy="170" r="4" fill="#ff6b6b"/>' +
    '<circle cx="500" cy="70" r="4" fill="#ff6b6b"/>' +
    '<circle cx="560" cy="170" r="4" fill="#ff6b6b"/>' +
    '<text x="428" y="186" fill="#ff6b6b" font-size="11" font-family="monospace">v0</text>' +
    '<text x="500" y="62" fill="#ff6b6b" font-size="11" font-family="monospace" text-anchor="middle">v1</text>' +
    '<text x="566" y="186" fill="#ff6b6b" font-size="11" font-family="monospace">v2</text>' +
    '<circle cx="500" cy="215" r="10" fill="none" stroke="#ff6b6b" stroke-width="1.4"/>' +
    '<line x1="493" y1="208" x2="507" y2="222" stroke="#ff6b6b" stroke-width="1.4"/>' +
    '<line x1="507" y1="208" x2="493" y2="222" stroke="#ff6b6b" stroke-width="1.4"/>' +
    '<text x="518" y="219" fill="#93a4c3" font-size="10" font-family="monospace">法线背离观察者（−Z）</text>' +
    '</svg>' +
    '<div class="diagram-caption">OpenGL / WebGL 默认 CCW 为正面；gl.CULL_FACE 默认关闭，开启后 CW 面被剔除。绕序在投影后的窗口 / NDC 坐标里判断</div>' +
    '</div>';

  var TRIANGULATION_SVG =
    '<div class="diagram" id="ch06-triangulation-diagram">' +
    '<svg viewBox="0 0 680 280" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="三角剖分：rect、circle、ring、star 的三角形拆法">' +
    '<text x="90" y="30" fill="#4cc9f0" font-size="12" font-family="monospace" text-anchor="middle">rect · 2 个三角形</text>' +
    '<text x="90" y="48" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">6 个顶点（v1=v3, v2=v5）</text>' +
    '<polygon points="40,170 140,170 40,90" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.6"/>' +
    '<polygon points="140,170 140,90 40,90" fill="rgba(124,92,255,0.22)" stroke="#7c5cff" stroke-width="1.6"/>' +
    '<circle cx="40" cy="170" r="3.5" fill="#4cc9f0"/>' +
    '<circle cx="140" cy="170" r="3.5" fill="#4cc9f0"/>' +
    '<circle cx="40" cy="90" r="3.5" fill="#4cc9f0"/>' +
    '<circle cx="140" cy="90" r="3.5" fill="#4cc9f0"/>' +
    '<text x="48" y="162" fill="#93a4c3" font-size="10" font-family="monospace">v0</text>' +
    '<text x="132" y="162" fill="#93a4c3" font-size="10" font-family="monospace" text-anchor="end">v1=v3</text>' +
    '<text x="48" y="104" fill="#93a4c3" font-size="10" font-family="monospace">v2=v5</text>' +
    '<text x="132" y="104" fill="#93a4c3" font-size="10" font-family="monospace" text-anchor="end">v4</text>' +
    '<text x="78" y="148" fill="#4cc9f0" font-size="10" font-family="monospace">T1</text>' +
    '<text x="112" y="118" fill="#7c5cff" font-size="10" font-family="monospace">T2</text>' +
    '<text x="250" y="30" fill="#4cc9f0" font-size="12" font-family="monospace" text-anchor="middle">circle · 三角扇</text>' +
    '<text x="250" y="48" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">segments 个三角形</text>' +
    '<polygon points="250,130 305,130 288.9,91.1" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<polygon points="250,130 288.9,91.1 250,75" fill="rgba(124,92,255,0.22)" stroke="#7c5cff" stroke-width="1.2"/>' +
    '<polygon points="250,130 250,75 211.1,91.1" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<polygon points="250,130 211.1,91.1 195,130" fill="rgba(124,92,255,0.22)" stroke="#7c5cff" stroke-width="1.2"/>' +
    '<polygon points="250,130 195,130 211.1,168.9" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<polygon points="250,130 211.1,168.9 250,185" fill="rgba(124,92,255,0.22)" stroke="#7c5cff" stroke-width="1.2"/>' +
    '<polygon points="250,130 250,185 288.9,168.9" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<polygon points="250,130 288.9,168.9 305,130" fill="rgba(124,92,255,0.22)" stroke="#7c5cff" stroke-width="1.2"/>' +
    '<circle cx="250" cy="130" r="3.5" fill="#ffb703"/>' +
    '<text x="250" y="148" fill="#ffb703" font-size="9" font-family="monospace" text-anchor="middle">圆心</text>' +
    '<text x="410" y="30" fill="#4cc9f0" font-size="12" font-family="monospace" text-anchor="middle">ring · 每段 2 个三角形</text>' +
    '<text x="410" y="48" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">segments×2 个三角形</text>' +
    '<path d="M 355,130 A 55,55 0 1,0 465,130 A 55,55 0 1,0 355,130 Z M 382,130 A 28,28 0 1,0 438,130 A 28,28 0 1,0 382,130 Z" fill="rgba(76,201,240,0.06)" fill-rule="evenodd" stroke="#2a3f6b" stroke-width="1.2"/>' +
    '<line x1="438" y1="130" x2="465" y2="130" stroke="#2a3f6b" stroke-width="1"/>' +
    '<line x1="429.8" y1="110.2" x2="448.9" y2="91.1" stroke="#2a3f6b" stroke-width="1"/>' +
    '<line x1="410" y1="102" x2="410" y2="75" stroke="#2a3f6b" stroke-width="1"/>' +
    '<line x1="390.2" y1="110.2" x2="371.1" y2="91.1" stroke="#2a3f6b" stroke-width="1"/>' +
    '<line x1="382" y1="130" x2="355" y2="130" stroke="#2a3f6b" stroke-width="1"/>' +
    '<line x1="390.2" y1="149.8" x2="371.1" y2="168.9" stroke="#2a3f6b" stroke-width="1"/>' +
    '<line x1="410" y1="158" x2="410" y2="185" stroke="#2a3f6b" stroke-width="1"/>' +
    '<line x1="429.8" y1="149.8" x2="448.9" y2="168.9" stroke="#2a3f6b" stroke-width="1"/>' +
    '<polygon points="438,130 465,130 429.8,110.2" fill="rgba(76,201,240,0.3)" stroke="#4cc9f0" stroke-width="1.4"/>' +
    '<polygon points="465,130 448.9,91.1 429.8,110.2" fill="rgba(124,92,255,0.3)" stroke="#7c5cff" stroke-width="1.4"/>' +
    '<text x="444" y="124" fill="#4cc9f0" font-size="9" font-family="monospace">T1</text>' +
    '<text x="452" y="106" fill="#7c5cff" font-size="9" font-family="monospace">T2</text>' +
    '<text x="570" y="30" fill="#4cc9f0" font-size="12" font-family="monospace" text-anchor="middle">star · 中心扇</text>' +
    '<text x="570" y="48" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">numPoints×2 个三角形</text>' +
    '<polygon points="570,130 570,75 584.1,110.6" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<polygon points="570,130 584.1,110.6 622.3,113.0" fill="rgba(124,92,255,0.22)" stroke="#7c5cff" stroke-width="1.2"/>' +
    '<polygon points="570,130 622.3,113.0 592.8,137.4" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<polygon points="570,130 592.8,137.4 602.3,174.5" fill="rgba(124,92,255,0.22)" stroke="#7c5cff" stroke-width="1.2"/>' +
    '<polygon points="570,130 602.3,174.5 570,154" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<polygon points="570,130 570,154 537.7,174.5" fill="rgba(124,92,255,0.22)" stroke="#7c5cff" stroke-width="1.2"/>' +
    '<polygon points="570,130 537.7,174.5 547.2,137.4" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<polygon points="570,130 547.2,137.4 517.7,113.0" fill="rgba(124,92,255,0.22)" stroke="#7c5cff" stroke-width="1.2"/>' +
    '<polygon points="570,130 517.7,113.0 555.9,110.6" fill="rgba(76,201,240,0.22)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<polygon points="570,130 555.9,110.6 570,75" fill="rgba(124,92,255,0.22)" stroke="#7c5cff" stroke-width="1.2"/>' +
    '<circle cx="570" cy="130" r="3.5" fill="#ffb703"/>' +
    '</svg>' +
    '<div class="diagram-caption">gfx 把所有三角扇展开成独立的三角形列表（非索引）：每个三角形 3 个顶点，相邻三角形重复存储公共顶点</div>' +
    '</div>';

  var FILL_STROKE_SVG =
    '<div class="diagram" id="ch06-fill-stroke-diagram">' +
    '<svg viewBox="0 0 680 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="填充与描边：三角形填充、细长三角形描边、gl.LINES 线宽限制">' +
    '<text x="110" y="30" fill="#4cc9f0" font-size="12" font-family="monospace" text-anchor="middle">fill：直接画三角形</text>' +
    '<polygon points="70,140 150,140 110,60" fill="rgba(76,201,240,0.25)" stroke="#4cc9f0" stroke-width="1.6"/>' +
    '<text x="110" y="170" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">rect / circle / star …</text>' +
    '<text x="340" y="30" fill="#ffb703" font-size="12" font-family="monospace" text-anchor="middle">stroke：生成细长三角形</text>' +
    '<rect x="290" y="70" width="100" height="12" fill="rgba(255,183,3,0.25)" stroke="#ffb703" stroke-width="1.2"/>' +
    '<rect x="290" y="118" width="100" height="12" fill="rgba(255,183,3,0.25)" stroke="#ffb703" stroke-width="1.2"/>' +
    '<rect x="290" y="70" width="12" height="60" fill="rgba(255,183,3,0.25)" stroke="#ffb703" stroke-width="1.2"/>' +
    '<rect x="378" y="70" width="12" height="60" fill="rgba(255,183,3,0.25)" stroke="#ffb703" stroke-width="1.2"/>' +
    '<text x="340" y="170" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">gfx 的 line / arrow 用填充三角形模拟粗线</text>' +
    '<text x="570" y="30" fill="#ff6b6b" font-size="12" font-family="monospace" text-anchor="middle">gl.LINES：线宽受限</text>' +
    '<line x1="520" y1="100" x2="620" y2="100" stroke="#ff6b6b" stroke-width="1"/>' +
    '<line x1="520" y1="80" x2="620" y2="80" stroke="#ff6b6b" stroke-width="6" opacity="0.25"/>' +
    '<line x1="560" y1="72" x2="580" y2="88" stroke="#ff6b6b" stroke-width="1.6"/>' +
    '<line x1="580" y1="72" x2="560" y2="88" stroke="#ff6b6b" stroke-width="1.6"/>' +
    '<text x="570" y="170" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">gl.lineWidth 多数平台限制为 1px</text>' +
    '</svg>' +
    '<div class="diagram-caption">标准 GPU API 没有描边图元：填充画三角形；描边由应用生成细长三角形（或 gl.LINES，但线宽受限）</div>' +
    '</div>';

  T.registerChapter({
    id: 'geometry',
    num: '06',
    group: '基础',
    title: '几何与图元：矩形其实是两个三角形',
    subtitle: '标准图形管线只栅格化三角形；gfx 的 rect、circle、arc、star 在 CPU 上生成顶点数组，再交给 GPU。',

    render: function () {
      return (
        '<style>' +
        '#ch-geometry .ctl-top { flex-wrap: wrap; }' +
        '#ch-geometry .ctl-toggle { flex-direction: row; }' +
        '@media (max-width: 640px) {' +
        '  #ch-geometry .ctl-toggle { min-height: 34px; }' +
        '  #ch06-winding-diagram svg, #ch06-triangulation-diagram svg, #ch06-fill-stroke-diagram svg { min-width: 560px; }' +
        '}' +
        '</style>' +
        '<div class="prose">' +
        '<h3>GPU 只认识三角形</h3>' +
        '<p><strong>标准图形管线：</strong>GPU（图形处理器）的<strong>图元（primitive：GPU 能直接画的基本形状）</strong>只有点、线、三角形（WebGL / OpenGL 的 <code>gl.POINTS</code>、<code>gl.LINES</code>、<code>gl.TRIANGLES</code> 等；WebGPU 对应 <code>point-list</code>、<code>line-list</code>、<code>triangle-list</code>）。最常用的是三角形列表：每 3 个<strong>顶点（vertex：空间中的一个点）</strong>组成一个三角形。绘制方式有两种：<strong>非索引</strong>（直接按顺序取顶点）和<strong>索引</strong>（顶点数组 + 索引缓冲，用编号复用共享顶点）。</p>' +
        '<p><strong>gfx 的实现是：</strong>2D 组件在 CPU（中央处理器）上把形状展开成<strong>非索引</strong>的三角形列表：一个 <code>Float32Array</code>（32 位浮点数组），每 3 个 float 是一个顶点 <code>(x, y, z)</code>，每 9 个 float 是一个三角形。没有共享顶点索引，所以相邻三角形会重复存储公共顶点。</p>' +
        '<p><strong>绕序（winding order）与正面：</strong>OpenGL / WebGL 默认 <code>gl.frontFace(gl.CCW)</code>，即从观察者看逆时针（CCW，counter-clockwise）为正面；<strong>面剔除（face culling：把背对相机的三角形丢掉）</strong>默认是关闭的（<code>gl.CULL_FACE</code> 默认 disabled），需要显式 <code>gl.enable(gl.CULL_FACE)</code> 才会剔除背面。绕序是在投影后的窗口 / NDC（Normalized Device Coordinates，标准化设备坐标）里判断的；如果投影翻转了 y 轴，屏幕上的绕序也会翻转。比如在 y 向上的坐标系里，rect 的第一个三角形 <code>(x,y) → (x+w,y) → (x,y+h)</code> 叉积为正，是 CCW。</p>' +
        '<p><strong>gfx 的实现是：</strong>多数三角扇图元（<code>rect</code>、<code>circle</code>、<code>ellipse</code>、正角度的 <code>arc</code> / <code>wedge</code>、<code>innerRadius &lt; outerRadius</code> 的 <code>ring</code>、<code>star</code>、正多边形 <code>polygon</code>）在 y-up 局部坐标中按 CCW 生成；但 2D 图元绕序并不统一：<code>line</code> / <code>arrow</code> 的粗线三角形是 CW，负角度 <code>arc</code> / <code>wedge</code>、<code>innerRadius &gt; outerRadius</code> 的 <code>ring</code>、负宽高的 <code>rect</code> 以及按 CW 顺序给出的 <code>polygon</code> 自定义点也会翻转。3D 的 <code>box</code> / <code>voxel</code> 六个面（含 ±Y 顶 / 底面）都按从外侧看 CCW 生成。gfx 的批处理路径默认关闭面剔除（<code>gl.disable(gl.CULL_FACE)</code>，与 GL 默认一致）；只有材质 pass 在显式设置 <code>cull: &#x27;back&#x27;</code> 时才逐 draw 启用 <code>GL_CULL_FACE</code>（WebGPU 对应 <code>cullMode: &quot;back&quot;</code>、<code>frontFace: &quot;ccw&quot;</code>），绘制后恢复关闭。注意标准 <code>lookAt</code> 是刚体变换（旋转行列式 +1），不会镜像绕序——默认不剔除是因为 GL 默认关闭且 2D 绕序不统一，而不是视图矩阵翻转了正面。</p>' +
        '</div>' +
        '<div class="callout"><div class="callout-title">术语解释：几何里的几个基本词</div>' +
        '<p><strong>图元（primitive）</strong>：GPU 能直接画的基本形状，只有点、线、三角形。可以想成乐高积木只有三种基础块，任何形状都要用它们拼。</p>' +
        '<p><strong>顶点（vertex）</strong>：空间里的一个点，通常带位置、颜色、UV（纹理坐标）等属性；<strong>索引（index）</strong>：顶点的编号，用索引缓冲可以复用同一个顶点，不用重复存。</p>' +
        '<p><strong>三角剖分（tessellation / triangulation）</strong>：把圆、多边形等复杂形状拆成三角形；<strong>三角扇（triangle fan）</strong>：所有三角形共享一个中心点，像折扇一样展开。</p>' +
        '<p><strong>绕序（winding order）</strong>：三角形三个顶点在屏幕上的排列方向（CCW 逆时针 / CW 顺时针），用来判断正面还是背面；<strong>面剔除（face culling）</strong>：把背面三角形直接丢掉，省得画。</p>' +
        '<p><strong>光栅化（rasterization）</strong>：把三角形变成一个个像素候选（<strong>片元 fragment</strong>）；<strong>NDC（Normalized Device Coordinates，标准化设备坐标）</strong>：裁剪空间除以 w 后的坐标，x/y 在 [-1, 1]。</p>' +
        '</div>' +

        WINDING_SVG +

        '<div class="prose">' +
        '<p><strong>填充 vs 描边：</strong>标准 GPU API 没有“描边”图元。填充就是画三角形；描边通常由应用自己生成细长三角形（或使用 <code>gl.LINES</code>，但线宽受实现限制，很多平台只支持 1px；WebGPU 的 line primitive 固定 1px，粗线必须用三角形）。</p>' +
        '<p><strong>gfx 的实现是：</strong><code>line</code> 组件把线段变成厚度为 <code>lineWidth</code> 的矩形（2 个三角形），<code>arrow</code> 也用填充三角形模拟粗线，零长度线段返回空几何避免除零产生 NaN。当前 <code>rect / circle / ellipse / arc / ring / star / polygon / wedge</code> 的 <code>draw</code> 只处理 <code>fill</code>，<code>stroke</code> / <code>lineWidth</code> 只出现在 props、deps（以及部分组件的 bounds 计算）里，并没有生成独立的描边几何。</p>' +
        '</div>' +

        FILL_STROKE_SVG +

        '<div class="formula">' +
        '标准：矩形 = 2 个三角形（6 个顶点）<br>' +
        'rect(0, 0, 100, 60) → 6 个顶点 → 2 个三角形<br>' +
        'v0 (0, 0) &nbsp;&nbsp;&nbsp; v1 (100, 0) &nbsp;&nbsp; v2 (0, 60) &nbsp;&nbsp;&nbsp; ← 三角形 1<br>' +
        'v3 (100, 0) &nbsp; v4 (100, 60) &nbsp; v5 (0, 60) &nbsp;&nbsp;&nbsp; ← 三角形 2<br>' +
        '<span style="color:#5c6f91">v1 与 v3 重合，v2 与 v5 重合：非索引列表重复存储公共顶点</span>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>每种图元怎么拆三角形</h3>' +
        '<p><strong>标准做法：</strong>圆、弧、圆环、星形和任意多边形在 GPU 里都不是原生图元，需要在 CPU 上做<strong>三角剖分（tessellation / triangulation：把复杂形状拆成三角形）</strong>。常见策略是三角扇（triangle fan）或三角带（triangle strip：相邻三角形共享一条边）；三角扇适合凸多边形或关于中心星形的形状，一般凹多边形需要耳切（ear clipping：一种把凹多边形拆成三角形的算法）等算法。</p>' +
        '<p><strong>gfx 的实现是：</strong>所有 2D 图元都在局部原点 <code>(0,0)</code> 生成顶点，组件的 <code>x / y / rotation / scale</code> 通过变换提交，不烘进顶点；三角扇被展开成独立的三角形列表。下面是各组件在 <code>packages/gfx/src/components/2d/</code> 里的实际拆法。</p>' +
        '</div>' +

        TRIANGULATION_SVG +

        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">rect.ts</div><h4>rect · 2 个三角形 / 6 个顶点</h4><p><code>createRectGeometry</code> 直接返回 6 个顶点：<code>(x,y) (x+w,y) (x,y+h)</code> 和 <code>(x+w,y) (x+w,y+h) (x,y+h)</code>。</p></div>' +
        '<div class="card"><div class="card-tag">circle.ts</div><h4>circle · segments 个三角形 / segments×3 个顶点</h4><p>每个分段是 <code>(圆心, angle1, angle2)</code>，把三角扇展开成独立三角形；默认 <code>segments = 32</code>。</p></div>' +
        '<div class="card"><div class="card-tag">arc.ts</div><h4>arc · segments 个三角形 / segments×3 个顶点</h4><p>和 circle 一样是三角扇，只是角度从 <code>startAngle</code> 到 <code>endAngle</code>。它是填充的扇形（pie slice），不是描边弧线。</p></div>' +
        '<div class="card"><div class="card-tag">ring.ts</div><h4>ring · segments×2 个三角形 / segments×6 个顶点</h4><p>每段两个三角形拼成内外半径之间的四边形：<code>(inner1, outer1, inner2)</code> 和 <code>(outer1, outer2, inner2)</code>。</p></div>' +
        '<div class="card"><div class="card-tag">star.ts</div><h4>star · numPoints×2 个三角形 / numPoints×6 个顶点</h4><p>圆周上交替取外半径 / 内半径的点，每对相邻点与圆心组成一个三角形。</p></div>' +
        '<div class="card"><div class="card-tag">polygon.ts</div><h4>polygon · n 个三角形 / 3n 个顶点</h4><p>每条边与圆心组成一个三角形；支持 <code>sides + radius</code> 的正多边形或自定义 <code>points</code>（按质心归一化）。每次 <code>draw</code> 都从当前 <code>points</code> 重新计算质心，避免点整体平移后仍用旧质心；自定义点的绕序沿用输入顺序。扇形拆分假设多边形是凸的或关于质心星形；一般凹多边形需要耳切等三角剖分算法。</p></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>gfx 的 <code>wedge</code> 组件和 <code>arc</code> 类似，但用 <code>angle</code>，实际分段数是 <code>max(1, round(segments * angle / 2π))</code>；几何从角度 0 开始，<code>rotation</code> 只由 <code>composeLocal2D</code> 的变换施加一次（双重旋转问题已修正）。</p>' +
        '<h4>gfx 的几何缓存</h4>' +
        '<p>gfx 的每个组件在闭包里缓存几何：<code>rect</code> 用 <code>cachedGeometry / cachedWidth / cachedHeight</code>，<code>circle</code> 用 <code>cachedGeometry / cachedRadius / cachedSegments</code>。只有尺寸或分段数变化时才重新生成 <code>Float32Array</code>，否则复用同一块数组——避免每帧都分配新顶点。注意 <code>polygon</code> 自定义点的质心不缓存，每次 <code>draw</code> 都从当前 <code>points</code> 重新计算。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>几何检查器：每个形状都是三角形</h3><span class="demo-hint">Canvas2D · 顶点 / 三角形</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch04-geo-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>半透明填充 + 边线 + 顶点编号；重复顶点只标一次或小偏移</span><span>gfx 2D 相机：原点在画布中心、y 向上</span></div>' +
        '</div>' +
        '<div class="controls" id="ch04-geo-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch04-geo-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>从顶点到像素：分段数决定圆有多圆</h3>' +
        '<p><strong>标准图形管线：</strong>顶点着色器把顶点从局部空间变换到裁剪空间（clip space），经过透视除法得到 NDC；<strong>光栅化器（rasterizer）</strong>把三角形变成<strong>片元（fragment：候选像素）</strong>，片元着色器决定每个像素的颜色。GPU 不知道“圆”是什么，它只负责把三角形光栅化成像素。</p>' +
        '<p><strong>gfx 的实现是：</strong>组件调用 <code>node.addShape(batchKey, vertices, color, world)</code>（<code>batchKey</code> 是调试标签，<code>world</code> 是 <code>composeLocal2D</code> 算出的世界矩阵）；渲染器在 CPU 上把顶点变换到世界坐标、批处理、上传 VBO（Vertex Buffer Object，顶点缓冲对象），最后用 <code>gl.drawArrays / gl.drawElements(gl.TRIANGLES, ...)</code> 绘制。2D 路径使用正交投影（orthographic projection：没有近大远小），顶点着色器再应用投影矩阵。</p>' +
        '<p>分段数决定多边形逼近的精度。最大误差（<strong>弓高 sagitta</strong>：圆弧到弦的最大距离）约为 <code>R · (1 − cos(π/n))</code>：<code>n = 8</code> 时约 7.6% R，<code>n = 32</code> 时约 0.48% R，<code>n = 128</code> 时约 0.03% R。下面的 WebGL 演示可以拖动 segments 看这个误差怎么缩小。</p>' +
        '<p>演示沿用 gfx 的 2D 相机约定：世界原点在画布中心、y 轴向上（由正交投影实现）。标准 WebGL 本身只定义裁剪空间；屏幕坐标由投影矩阵和视口决定，Canvas 2D / DOM 则使用左上角原点、y 轴向下。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>WebGL：三角形扇逼近圆</h3><span class="demo-hint">WebGL · TRIANGLE_FAN</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch04-fan-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>参考圆（256 段）vs 当前分段；线框显示从圆心发出的辐条</span><span>gfx 2D 相机 · gl.TRIANGLE_FAN + gl.LINES</span></div>' +
        '</div>' +
        '<div class="controls" id="ch04-fan-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch04-fan-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：三角剖分动画——顶点怎么拼成三角形？</h3>' +
        '<p>下面把“三角剖分”拆成一步一步的动画：先摆出圆周上的顶点，再从圆心向相邻两个顶点连线，逐个生成三角形。拖动分段数看三角形数量怎么变，切换形状看圆环和星形怎么拆。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>三角剖分动画：从顶点到三角形</h3><span class="demo-hint">Canvas2D · 逐三角形生成</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch06-tess-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>黄色点 = 顶点；每出现一个三角形，就多 3 个顶点（非索引列表）</span><span id="ch06-tess-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch06-tess-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch06-tess-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>同一对着色器的三种写法</h3>' +
        '<p><strong>标准：</strong>WebGL1 使用 GLSL ES 1.00，WebGL2 使用 GLSL ES 3.00（也兼容 GLSL ES 1.00），WebGPU 使用 WGSL（GLSL：OpenGL 着色语言；WGSL：WebGPU 着色语言）。三者语法不同，但顶点 / 片元阶段的概念一致：顶点着色器输出裁剪空间（clip space）坐标，片元着色器输出颜色。</p>' +
        '<p><strong>gfx 的策略是</strong>优先 WebGL2、WebGL1 冻结；这是 gfx 的工程策略，不是 WebGL 标准规定。上面的实时演示用的是 GLSL ES 1.00 着色器（<code>FAN_VS</code> / <code>FAN_FS</code>），同一份代码在 WebGL2 和 WebGL1 上都能编译。下面给出同一对顶点 + 片元着色器的三种写法：WebGPU WGSL、WebGL2 GLSL ES 3.00、WebGL1 GLSL ES 1.00。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是顶点位置 <code>a_position</code> 和投影矩阵 <code>u_proj</code>；步骤是顶点着色器把位置投影到裁剪空间，片元着色器输出 <code>u_color</code>；输出是三角形覆盖的每个像素颜色。</p>' +
        '</div>' +
        T.shaderTabs({
          title: '三角形扇演示着色器：顶点 + 片元',
          file: 'examples/gfx-tutorial/src/chapters/06-geometry.js',
          webgpu: FAN_WGSL,
          webgl2: FAN_GLSL300,
          webgl1: FAN_GLSL100,
          note:
            '<strong>实时演示使用 GLSL ES 1.00</strong>（<code>FAN_VS</code> / <code>FAN_FS</code>），同一份着色器可在 WebGL2 和 WebGL1 上运行。三个版本功能等价：顶点着色器用 <code>u_proj</code> 把局部坐标投影到裁剪空间，片元着色器输出 <code>u_color</code>。<br>' +
            '<strong>NDC z 范围：</strong>WebGL / OpenGL 是 [-1, 1]，WebGPU 是 [0, 1]（clip space z 分别为 [-w, w] 与 [0, w]）。本示例只画 z=0 的 2D 平面且不用深度；正交投影下 z=0 落在 WebGL NDC 0、WebGPU NDC 0.5，所以同一个投影矩阵两边都适用。3D 投影交给 WebGPU 时需要 z-remap（gfx 的 WebGPU 辅助投影路径用 <code>toWebGpuClipProjection</code> 做这步适配）。<br>' +
            '<strong>纹理坐标原点：</strong>标准 OpenGL / WebGL 纹理坐标 (0,0) 在左下角，WebGPU 在左上角；图像文件 / DOM 图像以左上角为原点。WebGL 用 <code>texImage2D</code> 上传 DOM 图像时，gfx 的纹理上传路径会临时设 <code>UNPACK_FLIP_Y(false)</code> 并恢复，把图像顶行放到 v=0；gfx 的 <code>voxel.ts</code> / <code>billboard.ts</code> 注释明确按“v=0 对应图像顶部”编写 UV。WebGPU 的 <code>copyExternalImageToTexture</code> 同样是左上角原点，所以 gfx 的 UV 约定在两边一致；如果按 OpenGL 的左下角原点写 UV，就需要翻转 V。接入纹理时还需要额外的 sampler。<br>' +
            '<strong>WebGPU：</strong>WGSL 用 <code>@group(0) @binding(n)</code> 显式绑定；gfx 的 <code>gpu/shaders.ts</code> 把所有帧 uniform 收进一个 <code>Uniforms</code> 结构体（binding 0），纹理和采样器各自占独立 binding，需要 bind group layout / pipeline layout。入口是 <code>@vertex</code> / <code>@fragment</code>；本示例为简短也用了一个 <code>Uniforms</code> 结构体。<br>' +
            '<strong>WebGL2：</strong>GLSL ES 3.00 用 <code>in</code> 和 <code>layout(location=0)</code> 取代 <code>attribute</code>，用自定义 <code>out vec4 fragColor</code> 取代 <code>gl_FragColor</code>；每个阶段都需要自己的 <code>#version 300 es</code>。gfx 的 WebGL2 默认顶点着色器还把 view / projection 放进 <code>layout(std140) uniform Frame</code> UBO；本示例为简洁仍用独立 uniform。<br>' +
            '<strong>gfx 策略：</strong>优先 WebGL2、WebGL1 冻结；这是 gfx 的工程策略，不是 WebGL 标准规定。',
        }) +

        '<div class="prose">' +
        '<h3>源码对照：gfx 的实现</h3>' +
        '<p>gfx 的矩形几何生成：6 个顶点，两个三角形，没有任何索引。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是矩形左上角 <code>(x, y, z)</code> 和宽高；步骤是直接列出两个三角形的 6 个顶点（第一个三角形用左上、右上、左下，第二个用右上、右下、左下）；输出是一个长度 18 的 <code>Float32Array</code>（6 个顶点 × 3 个坐标）。</p>' +
        '</div>' +
        T.code(RECT_EXCERPT, { file: 'packages/gfx/src/components/2d/rect.ts', lines: '16-31', title: 'createRectGeometry' }) +

        '<div class="prose">' +
        '<p>gfx 的圆几何生成：循环 <code>segments</code> 次，每次写入“圆心 + 两个相邻圆周点”三个顶点，所以顶点数是 <code>segments × 3</code>。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是圆心 <code>(x, y, z)</code>、半径和分段数；步骤是循环 <code>segments</code> 次，每次算出相邻两个角度 <code>angle1 / angle2</code>，把圆心和圆周上的两个点依次写进数组；输出是 <code>segments × 3</code> 个顶点的 <code>Float32Array</code>（三角扇展开成独立三角形）。</p>' +
        '</div>' +
        T.code(CIRCLE_EXCERPT, { file: 'packages/gfx/src/components/2d/circle.ts', lines: '16-43', title: 'createCircleGeometry' }) +

        '<div class="prose">' +
        '<p>gfx 组件闭包里的几何缓存：参数没变就直接复用 <code>cachedGeometry</code>。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是当前宽高；步骤是检查缓存是否存在、宽高是否变化，只有变了才重新调用 <code>createRectGeometry</code> 并更新缓存；输出是复用的顶点数组，避免每帧重新分配内存。</p>' +
        '</div>' +
        T.code(CACHE_EXCERPT, { file: 'packages/gfx/src/components/2d/rect.ts', lines: '103-110', title: 'cachedGeometry' }) +

        '<div class="prose"><h3>术语速查</h3></div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">primitive</div><h4>图元</h4><p>GPU 能直接画的基本形状：点、线、三角形。复杂形状都要拆成三角形。</p></div>' +
        '<div class="card"><div class="card-tag">vertex / index</div><h4>顶点 / 索引</h4><p>顶点是空间中的点；索引是顶点编号，用索引缓冲可以复用共享顶点，减少重复数据。</p></div>' +
        '<div class="card"><div class="card-tag">tessellation</div><h4>三角剖分</h4><p>把圆、多边形等形状拆成三角形；三角扇是共享中心点的拆法，像折扇一样展开。</p></div>' +
        '<div class="card"><div class="card-tag">winding order</div><h4>绕序</h4><p>三角形三个顶点在屏幕上的排列方向（CCW 逆时针 / CW 顺时针），用来判断正面和背面。</p></div>' +
        '<div class="card"><div class="card-tag">face culling</div><h4>面剔除</h4><p>把背对相机的三角形直接丢掉，省得光栅化；默认关闭，需要显式开启。</p></div>' +
        '<div class="card"><div class="card-tag">rasterization</div><h4>光栅化</h4><p>把三角形变成像素候选（片元），再由片元着色器决定每个像素的颜色。</p></div>' +
        '<div class="card"><div class="card-tag">NDC</div><h4>标准化设备坐标</h4><p>裁剪空间坐标除以 w 后的坐标；WebGL 的 x/y/z 在 [-1, 1]，WebGPU 的 z 在 [0, 1]。</p></div>' +
        '<div class="card"><div class="card-tag">sagitta</div><h4>弓高</h4><p>圆弧到弦的最大距离，用来衡量多边形逼近圆的误差；分段越多，弓高越小。</p></div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>标准图形管线只栅格化点 / 线 / 三角形；gfx 的 2D 组件在 CPU 上生成非索引三角形列表（<code>Float32Array</code>，每 9 个 float 一个三角形）。</li>' +
        '<li>OpenGL / WebGL 默认 CCW 为正面、面剔除默认关闭；gfx 批处理路径默认不剔除（<code>gl.disable(gl.CULL_FACE)</code>），只有材质设置 <code>cull: &#x27;back&#x27;</code> 时才逐 draw 启用 <code>GL_CULL_FACE</code>（WebGPU <code>cullMode: &quot;back&quot;</code>、<code>frontFace: &quot;ccw&quot;</code>）。绕序在投影后的窗口 / NDC 坐标里判断；gfx 的 2D 绕序不统一（<code>line / arrow</code> 为 CW），3D 的 <code>box / voxel</code> 六面已统一为外侧 CCW。</li>' +
        '<li>标准 GPU API 没有描边图元；gfx 当前 2D 组件只提交 <code>fill</code> 几何，<code>line / arrow</code> 用填充三角形模拟粗线。</li>' +
        '<li>gfx 的图元拆法：<code>rect</code> = 2 个三角形；<code>circle / arc</code> = segments 个三角形；<code>ring</code> = segments×2 个；<code>star</code> = numPoints×2 个；<code>polygon</code> = n 个。三角扇适合凸 / 星形多边形，一般凹多边形需要耳切等算法。</li>' +
        '<li>几何缓存在组件闭包里（<code>cachedGeometry</code> + 参数）；分段数越高，多边形越接近圆。gfx 的 2D 相机把世界原点放在画布中心、y 向上，这是 gfx 的选择，不是 2D 的通用约定。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // ---------------------------------------------------------------------
      // Demo A: geometry inspector (Canvas2D)
      // ---------------------------------------------------------------------
      var geoCanvas = root.querySelector('#ch04-geo-canvas');
      var geoControlsEl = root.querySelector('#ch04-geo-controls');
      var geoReadoutEl = root.querySelector('#ch04-geo-readout');

      var shape = 'rect';
      var segments = 12;
      var wireframe = false;
      var showLabels = true;
      var geoView = null;
      var geoControls = null;
      var segInput = null;
      var segRow = null;
      var segLabel = null;

      function updateGeoReadout(vertices, vertexCount, triangleCount) {
        var first = [];
        var n = Math.min(4, vertexCount);
        for (var i = 0; i < n; i++) {
          first.push(
            'v' + i + '=(' +
            T.fmt(vertices[i * 3], 1) + ', ' +
            T.fmt(vertices[i * 3 + 1], 1) + ', ' +
            T.fmt(vertices[i * 3 + 2], 1) + ')'
          );
        }
        var raw = T.fmtVec(vertices.subarray(0, Math.min(12, vertices.length)), 1);
        var area = 0;
        if (vertexCount >= 3) {
          var ax = vertices[0], ay = vertices[1];
          var bx = vertices[3], by = vertices[4];
          var cx = vertices[6], cy = vertices[7];
          area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        }
        var winding = area > 0 ? 'CCW（逆时针）' : area < 0 ? 'CW（顺时针）' : '退化';

        geoReadoutEl.innerHTML =
          '<span class="kv"><span class="k">形状</span><span class="v">' + T.escapeHtml(shape) + '</span></span>' +
          '<span class="kv"><span class="k">顶点数</span><span class="v">' + vertexCount + '</span></span>' +
          '<span class="kv"><span class="k">三角形数</span><span class="v good">' + triangleCount + '</span></span>' +
          '<span class="kv"><span class="k">Float32Array 长度</span><span class="v">' + vertices.length + '</span></span>' +
          '<span class="kv"><span class="k">首三角形绕序（y-up）</span><span class="v">' + winding + '</span></span>' +
          '<span class="kv"><span class="k">前 4 个顶点</span><span class="v">' + T.escapeHtml(first.join('  ')) + '</span></span>' +
          '<span class="kv"><span class="k">前 12 个 float</span><span class="v">' + T.escapeHtml(raw) + '</span></span>';
      }

      function drawGeometry(ctx, w, h) {
        // Zoom out on narrow canvases so the shape and vertex labels stay visible.
        var zoom = Math.min(1, w / 300, h / 300);
        var cam = M4.camera2D(0, 0, zoom, w, h);
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        // Grid
        ctx.strokeStyle = 'rgba(76,201,240,0.06)';
        ctx.lineWidth = 1;
        var gridStep = 50;
        var halfW = w / (2 * zoom);
        var halfH = h / (2 * zoom);
        var gx, gy, p1, p2;
        for (gx = -Math.floor(halfW / gridStep) * gridStep; gx <= halfW; gx += gridStep) {
          p1 = M4.worldToScreen(cam, gx, -halfH, w, h);
          p2 = M4.worldToScreen(cam, gx, halfH, w, h);
          ctx.beginPath();
          ctx.moveTo(p1[0], p1[1]);
          ctx.lineTo(p2[0], p2[1]);
          ctx.stroke();
        }
        for (gy = -Math.floor(halfH / gridStep) * gridStep; gy <= halfH; gy += gridStep) {
          p1 = M4.worldToScreen(cam, -halfW, gy, w, h);
          p2 = M4.worldToScreen(cam, halfW, gy, w, h);
          ctx.beginPath();
          ctx.moveTo(p1[0], p1[1]);
          ctx.lineTo(p2[0], p2[1]);
          ctx.stroke();
        }

        // World axes
        var wo = M4.worldToScreen(cam, 0, 0, w, h);
        var wx = M4.worldToScreen(cam, halfW, 0, w, h);
        var wy = M4.worldToScreen(cam, 0, halfH, w, h);
        T.arrow(ctx, wo[0], wo[1], wx[0], wx[1], 'rgba(255,107,107,0.35)', 1);
        T.arrow(ctx, wo[0], wo[1], wy[0], wy[1], 'rgba(61,220,151,0.35)', 1);

        var vertices = buildGeometry(shape, segments);
        var vertexCount = vertices.length / 3;
        var triangleCount = vertexCount / 3;

        // Triangles: translucent fill + edges
        for (var t = 0; t < triangleCount; t++) {
          var base = t * 9;
          var pts = [];
          for (var k = 0; k < 3; k++) {
            var vx = vertices[base + k * 3];
            var vy = vertices[base + k * 3 + 1];
            pts.push(M4.worldToScreen(cam, vx, vy, w, h));
          }
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          ctx.lineTo(pts[1][0], pts[1][1]);
          ctx.lineTo(pts[2][0], pts[2][1]);
          ctx.closePath();
          if (!wireframe) {
            ctx.fillStyle = t % 2 === 0 ? 'rgba(76,201,240,0.16)' : 'rgba(124,92,255,0.16)';
            ctx.fill();
          }
          ctx.strokeStyle = wireframe ? '#4cc9f0' : 'rgba(76,201,240,0.55)';
          ctx.lineWidth = wireframe ? 1.5 : 1;
          ctx.stroke();
        }

        // Unique vertex dots
        var seen = {};
        var unique = [];
        for (var vi = 0; vi < vertexCount; vi++) {
          var ux = vertices[vi * 3];
          var uy = vertices[vi * 3 + 1];
          var key = Math.round(ux * 10) + ',' + Math.round(uy * 10);
          if (!seen[key]) {
            seen[key] = true;
            unique.push({ x: ux, y: uy });
          }
        }
        for (var ui = 0; ui < unique.length; ui++) {
          var sp = M4.worldToScreen(cam, unique[ui].x, unique[ui].y, w, h);
          ctx.beginPath();
          ctx.arc(sp[0], sp[1], 3.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffb703';
          ctx.fill();
          ctx.strokeStyle = '#060a14';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        // Vertex index labels
        if (showLabels) {
          var labels = collectLabels(vertices);
          ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          var center = M4.worldToScreen(cam, 0, 0, w, h);
          for (var li = 0; li < labels.length; li++) {
            var lb = labels[li];
            var lp = M4.worldToScreen(cam, lb.x, lb.y, w, h);
            var dx = lp[0] - center[0];
            var dy = lp[1] - center[1];
            var len = Math.hypot(dx, dy);
            var ox, oy;
            if (len < 1) {
              ox = 12;
              oy = -12;
            } else {
              ox = (dx / len) * 15;
              oy = (dy / len) * 15;
            }
            if (lb.offset) {
              if (len < 1) {
                ox += 14;
              } else {
                ox += (-dy / len) * 11;
                oy += (dx / len) * 11;
              }
            }
            var tx = lp[0] + ox;
            var ty = lp[1] + oy;
            var text = String(lb.index);
            var tw = ctx.measureText(text).width;
            ctx.fillStyle = 'rgba(6,10,20,0.82)';
            ctx.fillRect(tx - tw / 2 - 3, ty - 7, tw + 6, 14);
            ctx.fillStyle = '#ffb703';
            ctx.fillText(text, tx, ty);
          }
        }

        updateGeoReadout(vertices, vertexCount, triangleCount);
      }

      function syncSegmentsControl() {
        var uses = shape === 'circle' || shape === 'arc' || shape === 'ring';
        if (segInput) segInput.disabled = !uses;
        if (segRow) segRow.style.opacity = uses ? '1' : '0.4';
        if (segLabel) segLabel.textContent = uses ? 'segments（圆 / 弧 / 环）' : 'segments（不适用）';
      }

      function redrawGeometry() {
        if (geoView) geoView.redraw();
      }

      geoView = T.canvas2d(geoCanvas, drawGeometry, { animate: false });

      geoControls = T.controls(geoControlsEl, [
        {
          type: 'select', name: 'shape', label: '形状', value: shape,
          options: [
            { value: 'rect', label: 'rect（2 个三角形）' },
            { value: 'circle', label: 'circle（三角扇）' },
            { value: 'arc', label: 'arc（扇形）' },
            { value: 'ring', label: 'ring（圆环）' },
            { value: 'star', label: 'star（五角星）' },
            { value: 'polygon', label: 'polygon（六边形）' },
          ],
          onInput: function (v) {
            shape = v;
            syncSegmentsControl();
            redrawGeometry();
          },
        },
        {
          type: 'slider', name: 'segments', label: 'segments（圆 / 弧 / 环）', min: 3, max: 64, step: 1, value: segments,
          format: function (v) { return String(v); },
          onInput: function (v) {
            segments = v;
            redrawGeometry();
          },
        },
        {
          type: 'toggle', name: 'wireframe', label: '线框模式（不填充）', value: wireframe,
          onInput: function (v) {
            wireframe = v;
            redrawGeometry();
          },
        },
        {
          type: 'toggle', name: 'labels', label: '顶点编号', value: showLabels,
          onInput: function (v) {
            showLabels = v;
            redrawGeometry();
          },
        },
      ]);

      segInput = geoControlsEl.querySelector('input[type="range"]');
      segRow = segInput ? segInput.closest('.ctl-row') : null;
      segLabel = segRow ? segRow.querySelector('.ctl-label') : null;
      syncSegmentsControl();

      // ---------------------------------------------------------------------
      // Demo B: WebGL triangle fan circle approximation
      // ---------------------------------------------------------------------
      var fanCanvas = root.querySelector('#ch04-fan-canvas');
      var fanControlsEl = root.querySelector('#ch04-fan-controls');
      var fanReadoutEl = root.querySelector('#ch04-fan-readout');

      var fanSegments = 24;
      var fanWireframe = false;
      var fanBuf = null;

      var fanDemo = T.gl.create(fanCanvas, {
        vertex: FAN_VS,
        fragment: FAN_FS,
        animate: false,
        clear: [0.024, 0.035, 0.07, 1],
        onError: function (msg) {
          if (msg) {
            fanReadoutEl.innerHTML =
              '<span class="kv"><span class="k">WebGL 错误</span><span class="v bad">' + T.escapeHtml(msg) + '</span></span>';
          }
        },
        onFrame: function (gl, demo) {
          var w = demo.width;
          var h = demo.height;
          var proj = M4.camera2D(0, 0, 1, w, h);
          var radius = Math.min(w, h) * 0.32;
          var n = fanSegments;

          demo.use();
          demo.uniform('u_proj', proj);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

          if (!fanBuf) fanBuf = gl.createBuffer();
          var loc = demo.attrib('a_position');

          function drawData(data, mode, count, color) {
            gl.bindBuffer(gl.ARRAY_BUFFER, fanBuf);
            gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            demo.uniform('u_color', color);
            gl.drawArrays(mode, 0, count);
          }

          // Reference circle (256 segments)
          var refSegs = 256;
          var ref = new Float32Array(refSegs * 2);
          for (var i = 0; i < refSegs; i++) {
            var a = (i / refSegs) * Math.PI * 2;
            ref[i * 2] = Math.cos(a) * radius;
            ref[i * 2 + 1] = Math.sin(a) * radius;
          }
          drawData(ref, gl.LINE_LOOP, refSegs, [1, 1, 1, 0.14]);

          // Triangle fan: center + rim + closing rim point
          var fan = new Float32Array((n + 2) * 2);
          fan[0] = 0;
          fan[1] = 0;
          for (var j = 0; j < n; j++) {
            var ang = (j / n) * Math.PI * 2;
            fan[(j + 1) * 2] = Math.cos(ang) * radius;
            fan[(j + 1) * 2 + 1] = Math.sin(ang) * radius;
          }
          fan[(n + 1) * 2] = fan[2];
          fan[(n + 1) * 2 + 1] = fan[3];
          drawData(fan, gl.TRIANGLE_FAN, n + 2, [0.30, 0.79, 0.94, 0.28]);

          // Rim outline
          var rim = new Float32Array(n * 2);
          for (var k = 0; k < n; k++) {
            var a2 = (k / n) * Math.PI * 2;
            rim[k * 2] = Math.cos(a2) * radius;
            rim[k * 2 + 1] = Math.sin(a2) * radius;
          }
          drawData(rim, gl.LINE_LOOP, n, [0.30, 0.79, 0.94, 0.95]);

          // Wireframe spokes
          if (fanWireframe) {
            var spokes = new Float32Array(n * 4);
            for (var s = 0; s < n; s++) {
              var a3 = (s / n) * Math.PI * 2;
              spokes[s * 4] = 0;
              spokes[s * 4 + 1] = 0;
              spokes[s * 4 + 2] = Math.cos(a3) * radius;
              spokes[s * 4 + 3] = Math.sin(a3) * radius;
            }
            drawData(spokes, gl.LINES, n * 2, [1.0, 0.72, 0.01, 0.9]);
          }

          var sagitta = radius * (1 - Math.cos(Math.PI / n));
          var drawCalls = fanWireframe ? 4 : 3;
          fanReadoutEl.innerHTML =
            '<span class="kv"><span class="k">segments</span><span class="v">' + n + '</span></span>' +
            '<span class="kv"><span class="k">三角形数</span><span class="v good">' + n + '</span></span>' +
            '<span class="kv"><span class="k">每段圆心角</span><span class="v">' + T.fmt(360 / n, 1) + '°</span></span>' +
            '<span class="kv"><span class="k">最大误差（弓高）</span><span class="v warn">' + T.fmt(sagitta, 2) + 'px</span></span>' +
            '<span class="kv"><span class="k">draw calls</span><span class="v">' + drawCalls + '</span></span>';
        },
      });

      if (fanDemo) {
        T.controls(fanControlsEl, [
          {
            type: 'slider', name: 'segments', label: 'segments', min: 8, max: 128, step: 1, value: fanSegments,
            format: function (v) { return String(v); },
            onInput: function (v) {
              fanSegments = v;
              fanDemo.invalidate();
            },
          },
          {
            type: 'toggle', name: 'wireframe', label: '线框（辐条）', value: fanWireframe,
            onInput: function (v) {
              fanWireframe = v;
              fanDemo.invalidate();
            },
          },
        ]);
      }

      // ---------------------------------------------------------------------
      // Demo C: tessellation animation (Canvas2D)
      // ---------------------------------------------------------------------
      var tessCanvas = root.querySelector('#ch06-tess-canvas');
      var tessControlsEl = root.querySelector('#ch06-tess-controls');
      var tessReadout = root.querySelector('#ch06-tess-readout');
      var tessInfo = root.querySelector('#ch06-tess-info');
      var tessShape = 'circle';
      var tessSegments = 12;
      var tessAuto = true;
      var tessSpeed = 1;
      var tessProgress = 0;
      var tessHold = 0;
      var tessControls = null;
      var lastTessRevealed = -1;

      function tessGeometry(shape, segments) {
        if (shape === 'ring') {
          return createRingGeometry(0, 0, 0, SHAPE_RADIUS * 0.55, SHAPE_RADIUS, segments);
        }
        if (shape === 'star') {
          return createStarGeometry(0, 0, 0, Math.max(3, segments), SHAPE_RADIUS * 0.45, SHAPE_RADIUS);
        }
        return createCircleGeometry(0, 0, 0, SHAPE_RADIUS, segments);
      }

      function renderTessReadout(revealed) {
        var verts = tessGeometry(tessShape, tessSegments);
        var triCount = verts.length / 9;
        var vertexCount = verts.length / 3;
        var sagitta = tessShape === 'circle' ? SHAPE_RADIUS * (1 - Math.cos(Math.PI / tessSegments)) : null;
        tessReadout.innerHTML =
          '<span class="kv"><span class="k">形状</span><span class="v">' + tessShape + '</span></span>' +
          '<span class="kv"><span class="k">三角形数</span><span class="v good">' + triCount + '</span></span>' +
          '<span class="kv"><span class="k">顶点数（非索引）</span><span class="v">' + vertexCount + '</span></span>' +
          '<span class="kv"><span class="k">已生成三角形</span><span class="v">' + Math.min(triCount, revealed) + ' / ' + triCount + '</span></span>' +
          '<span class="kv"><span class="k">每三角形顶点</span><span class="v">3</span></span>' +
          '<span class="kv"><span class="k">最大误差（弓高）</span><span class="v warn">' + (sagitta === null ? '—' : T.fmt(sagitta, 2) + ' 单位') + '</span></span>';
        tessInfo.textContent = triCount + ' 个三角形 · ' + vertexCount + ' 个顶点';
      }

      function drawTess(ctx, w, h, time, dt) {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var verts = tessGeometry(tessShape, tessSegments);
        var triCount = verts.length / 9;
        if (tessAuto) {
          if (tessProgress < triCount) {
            tessProgress = Math.min(triCount, tessProgress + dt * tessSpeed * 5);
          } else {
            tessHold += dt;
            if (tessHold > 1.2) {
              tessProgress = 0;
              tessHold = 0;
            }
          }
        }
        var shownProgress = tessAuto ? tessProgress : triCount;
        var revealed = Math.floor(shownProgress);
        var frac = shownProgress - revealed;
        if (revealed !== lastTessRevealed) {
          lastTessRevealed = revealed;
          renderTessReadout(revealed);
        }

        var zoom = Math.min(1, w / 300, h / 300);
        var cam = M4.camera2D(0, 0, zoom, w, h);

        ctx.strokeStyle = 'rgba(76,201,240,0.06)';
        ctx.lineWidth = 1;
        var gridStep = 50;
        var halfW = w / (2 * zoom);
        var halfH = h / (2 * zoom);
        for (var gx = -Math.floor(halfW / gridStep) * gridStep; gx <= halfW; gx += gridStep) {
          var p1 = M4.worldToScreen(cam, gx, -halfH, w, h);
          var p2 = M4.worldToScreen(cam, gx, halfH, w, h);
          ctx.beginPath();
          ctx.moveTo(p1[0], p1[1]);
          ctx.lineTo(p2[0], p2[1]);
          ctx.stroke();
        }
        for (var gy = -Math.floor(halfH / gridStep) * gridStep; gy <= halfH; gy += gridStep) {
          var p3 = M4.worldToScreen(cam, -halfW, gy, w, h);
          var p4 = M4.worldToScreen(cam, halfW, gy, w, h);
          ctx.beginPath();
          ctx.moveTo(p3[0], p3[1]);
          ctx.lineTo(p4[0], p4[1]);
          ctx.stroke();
        }

        var seen = {};
        for (var vi = 0; vi < verts.length / 3; vi++) {
          var vx = verts[vi * 3];
          var vy = verts[vi * 3 + 1];
          var key = Math.round(vx * 10) + ',' + Math.round(vy * 10);
          if (seen[key]) continue;
          seen[key] = true;
          var sp = M4.worldToScreen(cam, vx, vy, w, h);
          ctx.beginPath();
          ctx.arc(sp[0], sp[1], 2.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255,183,3,0.35)';
          ctx.fill();
        }

        for (var t = 0; t < triCount; t++) {
          var alpha = t < revealed ? 1 : (t === revealed ? frac : 0);
          if (alpha <= 0) break;
          var base = t * 9;
          var pts = [];
          for (var k = 0; k < 3; k++) {
            pts.push(M4.worldToScreen(cam, verts[base + k * 3], verts[base + k * 3 + 1], w, h));
          }
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          ctx.lineTo(pts[1][0], pts[1][1]);
          ctx.lineTo(pts[2][0], pts[2][1]);
          ctx.closePath();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = t % 2 === 0 ? 'rgba(76,201,240,0.22)' : 'rgba(124,92,255,0.22)';
          ctx.fill();
          ctx.strokeStyle = t === revealed ? '#ffb703' : (t % 2 === 0 ? '#4cc9f0' : '#7c5cff');
          ctx.lineWidth = t === revealed ? 2 : 1.2;
          ctx.stroke();
          ctx.globalAlpha = 1;
          if (t === revealed) {
            for (var k2 = 0; k2 < 3; k2++) {
              ctx.beginPath();
              ctx.arc(pts[k2][0], pts[k2][1], 4, 0, Math.PI * 2);
              ctx.fillStyle = '#ffb703';
              ctx.fill();
              ctx.strokeStyle = '#060a14';
              ctx.lineWidth = 1;
              ctx.stroke();
            }
          }
        }

        ctx.fillStyle = '#dbe8ff';
        ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('三角形 ' + Math.min(triCount, revealed) + ' / ' + triCount, 14, 12);
        ctx.fillStyle = '#8fa3c4';
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('每个三角形 3 个顶点 · 公共顶点重复存储', 14, 30);
      }

      T.canvas2d(tessCanvas, drawTess, { animate: true });

      tessControls = T.controls(tessControlsEl, [
        {
          type: 'select', name: 'shape', label: '形状', value: tessShape,
          options: [
            { value: 'circle', label: 'circle（三角扇）' },
            { value: 'ring', label: 'ring（每段 2 个三角形）' },
            { value: 'star', label: 'star（中心扇）' },
          ],
          onInput: function (v) {
            tessShape = v;
            tessProgress = 0;
            tessHold = 0;
            lastTessRevealed = -1;
            renderTessReadout(0);
          },
        },
        {
          type: 'slider', name: 'segments', label: 'segments（圆 / 环）或点数（星）', min: 3, max: 24, step: 1, value: tessSegments,
          format: function (v) { return String(v); },
          onInput: function (v) {
            tessSegments = Math.round(v);
            tessProgress = 0;
            tessHold = 0;
            lastTessRevealed = -1;
            renderTessReadout(0);
          },
        },
        {
          type: 'toggle', name: 'auto', label: '自动循环播放', value: tessAuto,
          onInput: function (v) {
            tessAuto = v;
            if (v) { tessProgress = 0; tessHold = 0; lastTessRevealed = -1; }
          },
        },
        {
          type: 'slider', name: 'speed', label: '动画速度', min: 0.5, max: 2, step: 0.1, value: tessSpeed,
          format: function (v) { return T.fmt(v, 1) + '×'; },
          onInput: function (v) { tessSpeed = v; },
        },
        {
          type: 'button', name: 'replay', label: '重播动画',
          onClick: function () {
            tessProgress = 0;
            tessHold = 0;
            lastTessRevealed = -1;
            if (!tessAuto) {
              tessAuto = true;
              if (tessControls) tessControls.set('auto', true);
            }
          },
        },
      ]);
      renderTessReadout(0);
    },
  });
})();
