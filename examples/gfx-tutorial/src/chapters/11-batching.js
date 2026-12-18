/**
 * Chapter 06 — Batching: why ten thousand rectangles can still hit 60fps.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  var MAX_SHAPES = 3000;

  // Palette shared by the WebGL scene and the packed-buffer strip.
  var PALETTE = [
    [0.30, 0.79, 0.94], // cyan
    [0.49, 0.36, 1.00], // violet
    [1.00, 0.72, 0.01], // amber
    [0.24, 0.86, 0.59], // green
    [0.96, 0.45, 0.71], // pink
  ];

  // Unit quad: two triangles, 6 vertices, local space [-0.5, 0.5].
  var UNIT_QUAD = new Float32Array([
    -0.5, -0.5, 0.5, -0.5, 0.5, 0.5,
    -0.5, -0.5, 0.5, 0.5, -0.5, 0.5,
  ]);

  // Unbatched path: one draw call per shape, transform via uniforms.
  var UNBATCHED_VS = [
    'attribute vec2 a_pos;',
    'uniform mat4 u_proj;',
    'uniform vec2 u_offset;',
    'uniform vec2 u_scale;',
    'void main() {',
    '  gl_Position = u_proj * vec4(a_pos * u_scale + u_offset, 0.0, 1.0);',
    '}',
  ].join('\n');

  var UNBATCHED_FS = [
    'precision mediump float;',
    'uniform vec3 u_color;',
    'void main() {',
    '  gl_FragColor = vec4(u_color, 1.0);',
    '}',
  ].join('\n');

  // Batched path: positions are already in world space, colors are per-vertex.
  var BATCHED_VS = [
    'attribute vec2 a_pos;',
    'attribute vec3 a_color;',
    'uniform mat4 u_proj;',
    'varying vec3 v_color;',
    'void main() {',
    '  gl_Position = u_proj * vec4(a_pos, 0.0, 1.0);',
    '  v_color = a_color;',
    '}',
  ].join('\n');

  var BATCHED_FS = [
    'precision mediump float;',
    'varying vec3 v_color;',
    'void main() {',
    '  gl_FragColor = vec4(v_color, 1.0);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Three-backend versions (WebGPU / WebGL2 / WebGL1) of the demo shaders.
  // The live demo keeps using the GLSL ES 1.00 sources above.
  // ---------------------------------------------------------------------------

  var BATCHED_WGSL = `struct Frame { projection: mat4x4<f32> };
@group(0) @binding(0) var<uniform> frame: Frame;

struct VSIn {
  @location(0) position: vec2<f32>,
  @location(1) color: vec3<f32>,
};
struct VSOut {
  @builtin(position) clipPos: vec4<f32>,
  @location(0) color: vec3<f32>,
};

@vertex
fn vs_main(in: VSIn) -> VSOut {
  var out: VSOut;
  out.clipPos = frame.projection * vec4<f32>(in.position, 0.0, 1.0);
  out.color = in.color;
  return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  return vec4<f32>(in.color, 1.0);
}`;

  var BATCHED_GLSL3 = `#version 300 es
// Vertex shader
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec3 a_color;
uniform mat4 u_proj;
out vec3 v_color;
void main() {
  gl_Position = u_proj * vec4(a_pos, 0.0, 1.0);
  v_color = a_color;
}

// ---- fragment shader (separate shader object) ----
#version 300 es
precision mediump float;
in vec3 v_color;
out vec4 fragColor;
void main() {
  fragColor = vec4(v_color, 1.0);
}`;

  var BATCHED_GLSL1 = '// Vertex shader\n' + BATCHED_VS + '\n\n// ---- fragment shader (separate shader object) ----\n' + BATCHED_FS;

  var UNBATCHED_WGSL = `struct Frame { projection: mat4x4<f32> };
struct Shape { offset: vec2<f32>, scale: vec2<f32>, color: vec4<f32> };
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> shape: Shape;

struct VSOut { @builtin(position) clipPos: vec4<f32> };

@vertex
fn vs_main(@location(0) a_pos: vec2<f32>) -> VSOut {
  var out: VSOut;
  let world = a_pos * shape.scale + shape.offset;
  out.clipPos = frame.projection * vec4<f32>(world, 0.0, 1.0);
  return out;
}

@fragment
fn fs_main() -> @location(0) vec4<f32> {
  return vec4<f32>(shape.color.rgb, 1.0);
}`;

  var UNBATCHED_GLSL3 = `#version 300 es
// Vertex shader
layout(location = 0) in vec2 a_pos;
uniform mat4 u_proj;
uniform vec2 u_offset;
uniform vec2 u_scale;
void main() {
  gl_Position = u_proj * vec4(a_pos * u_scale + u_offset, 0.0, 1.0);
}

// ---- fragment shader (separate shader object) ----
#version 300 es
precision mediump float;
uniform vec3 u_color;
out vec4 fragColor;
void main() {
  fragColor = vec4(u_color, 1.0);
}`;

  var UNBATCHED_GLSL1 = '// Vertex shader\n' + UNBATCHED_VS + '\n\n// ---- fragment shader (separate shader object) ----\n' + UNBATCHED_FS;

  // Grouping-key explorer data: 6 shapes submitted in order.
  var KEY_SHAPES = [
    { name: '形状 1', color: '#4cc9f0', blend: 'normal', texture: 'none', depthWrite: true, fog: true, cutoff: 0 },
    { name: '形状 2', color: '#7c5cff', blend: 'normal', texture: 'none', depthWrite: true, fog: true, cutoff: 0 },
    { name: '形状 3', color: '#ffb703', blend: 'additive', texture: 'none', depthWrite: true, fog: true, cutoff: 0 },
    { name: '形状 4', color: '#3ddc97', blend: 'additive', texture: 'none', depthWrite: true, fog: true, cutoff: 0 },
    { name: '形状 5', color: '#f472b6', blend: 'additive', texture: 'A', depthWrite: true, fog: true, cutoff: 0 },
    { name: '形状 6', color: '#ff6b6b', blend: 'additive', texture: 'A', depthWrite: true, fog: true, cutoff: 0 },
  ];

  var GROUP_COLORS = ['#4cc9f0', '#7c5cff', '#ffb703', '#3ddc97', '#f472b6', '#ff6b6b'];

  function hex4(n) {
    var s = n.toString(16).toUpperCase();
    while (s.length < 4) s = '0' + s;
    return '0x' + s;
  }

  function hexAlpha(hex, alpha) {
    var c = T.color.parse(hex);
    return 'rgba(' + Math.round(c.r * 255) + ',' + Math.round(c.g * 255) + ',' + Math.round(c.b * 255) + ',' + alpha + ')';
  }

  function keyOfShape(s) {
    var blend = s.blend === 'additive' ? 1 : s.blend === 'multiply' ? 2 : s.blend === 'screen' ? 3 : 0;
    var tex = s.texture !== 'none' ? 4 : 0;
    var depth = s.depthWrite === false ? 32 : 0;
    var fog = s.fog === false ? 65536 : 0;
    var cutoff = s.cutoff > 0 ? Math.min(255, Math.round(s.cutoff * 255)) << 8 : 0;
    return blend | tex | depth | fog | cutoff;
  }

  // Mirrors flushMerged: contiguous runs of the same key, then chunks of at
  // most 4 distinct textures per draw (WebGL2 sampler array limit).
  function computeGroups(shapes) {
    var groups = [];
    var i = 0;
    while (i < shapes.length) {
      var key = keyOfShape(shapes[i]);
      var textures = [];
      var start = i;
      while (i < shapes.length && keyOfShape(shapes[i]) === key) {
        var t = shapes[i].texture;
        if (t !== 'none' && textures.indexOf(t) < 0) {
          if (textures.length >= 4) break;
          textures.push(t);
        }
        i++;
      }
      groups.push({ start: start, end: i, key: key, textures: textures });
    }
    return groups;
  }

  // 32-bit bitfield diagram for mergedGroupKey (bits 0-25 used, 26-31 unused).
  function bitfieldSvg() {
    var fields = [
      { from: 0, to: 1, color: '#4cc9f0' },
      { from: 2, to: 2, color: '#7c5cff' },
      { from: 3, to: 3, color: '#7c5cff' },
      { from: 4, to: 4, color: '#7c5cff' },
      { from: 5, to: 5, color: '#ffb703' },
      { from: 6, to: 6, color: '#7c5cff' },
      { from: 7, to: 7, color: '#7c5cff' },
      { from: 8, to: 15, color: '#3ddc97' },
      { from: 16, to: 16, color: '#ffb703' },
      { from: 17, to: 24, color: '#f472b6' },
      { from: 25, to: 25, color: '#ff6b6b' },
      { from: 26, to: 31, color: '#8fa3c4' },
    ];
    function colorOf(bit) {
      for (var i = 0; i < fields.length; i++) {
        if (bit >= fields[i].from && bit <= fields[i].to) return fields[i].color;
      }
      return '#8fa3c4';
    }
    var cells = '';
    for (var bit = 0; bit < 32; bit++) {
      var row = bit < 16 ? 0 : 1;
      var col = bit % 16;
      var x = 14 + col * 46;
      var y = 44 + row * 68;
      var c = colorOf(bit);
      cells += '<rect x="' + x + '" y="' + y + '" width="44" height="34" rx="5" fill="' + hexAlpha(c, 0.16) + '" stroke="' + c + '"/>' +
        '<text x="' + (x + 22) + '" y="' + (y + 21) + '" text-anchor="middle" fill="' + c + '" font-size="10" font-family="monospace">' + bit + '</text>';
    }
    var labels =
      '<text x="60" y="34" text-anchor="middle" fill="#4cc9f0" font-size="9">blend</text>' +
      '<text x="565" y="34" text-anchor="middle" fill="#3ddc97" font-size="9">alphaCutoff (8-15)</text>' +
      '<text x="243" y="102" text-anchor="middle" fill="#f472b6" font-size="9">speckle (17-24)</text>';
    var items = [
      ['#4cc9f0', 'blend 0-1'],
      ['#7c5cff', 'texture 2'],
      ['#7c5cff', 'premultiplied 3'],
      ['#7c5cff', 'skipTonemap 4'],
      ['#ffb703', 'depthWrite 5'],
      ['#7c5cff', 'normals 6'],
      ['#7c5cff', 'sealed 7'],
      ['#3ddc97', 'alphaCutoff 8-15'],
      ['#ffb703', 'fog 16'],
      ['#f472b6', 'speckle 17-24'],
      ['#ff6b6b', 'packedColor 25'],
    ];
    var legend = '';
    for (var i = 0; i < items.length; i++) {
      var lx = 14 + (i % 5) * 162;
      var ly = 190 + Math.floor(i / 5) * 24;
      legend += '<rect x="' + lx + '" y="' + (ly - 8) + '" width="10" height="10" rx="2" fill="' + items[i][0] + '"/>' +
        '<text x="' + (lx + 16) + '" y="' + ly + '" fill="#c9d7ee" font-size="9.5" font-family="monospace">' + items[i][1] + '</text>';
    }
    return '<svg viewBox="0 0 820 270" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="mergedGroupKey 位域">' +
      cells + labels + legend +
      '<text x="14" y="262" fill="#8fa3c4" font-size="9.5">32 位整数：低 26 位被 gfx 使用，高 6 位保留；两个形状的 key 相同才能进同一次 draw call</text>' +
      '</svg>';
  }

  T.registerChapter({
    id: 'batching',
    num: '11',
    group: '渲染',
    title: '批处理：为什么一万个矩形还能 60fps',
    subtitle: 'GPU 不怕三角形多，怕的是 draw call 多。批处理把很多形状的顶点在 CPU 上变换到世界坐标，拼成一个大缓冲，一次画完；gfx 用 mergedGroupKey 等机制实现。',

    render: function () {
      return (
        '<style>' +
        '#ch-batching .shader-note code { overflow-wrap: anywhere; word-break: break-word; }' +
        '@media (max-width: 640px) {' +
        '  #ch-batching #ch06-key-table table { font-size: 12px !important; }' +
        '  #ch-batching #ch06-key-table th, #ch-batching #ch06-key-table td { padding: 6px 6px !important; }' +
        '  #ch-batching #ch06-key-groups .ch06-group { padding: 7px 8px !important; gap: 8px !important; }' +
        '}' +
        '</style>' +
        '<div class="prose">' +
        '<p>GPU（图形处理器）画一个三角形很快，但<strong>发起一次 draw call（绘制调用：CPU 向 GPU 提交一次绘制命令）</strong> 不便宜：CPU（中央处理器）要校验状态、切换 program（着色器程序）/ 纹理 / 混合模式、把命令写进驱动队列。可以把它想成“点菜”：每点一次，厨房都要重新确认菜单。这是所有现代图形 API（OpenGL、WebGL、WebGPU、Vulkan、Metal、D3D）共有的开销。如果场景里有 10,000 个矩形，每个矩形单独一次 <code>drawArrays</code>（按顺序画顶点），CPU 光提交命令就可能花掉十几毫秒——GPU 反而在等 CPU。</p>' +
        '<p><strong>批处理（batching）</strong>是通用的 GPU 优化技术：把多个形状的顶点在 CPU 上变换到世界坐标，按“位置 / 颜色 / UV”等属性打包进一个或几个大顶点缓冲，一次上传、一次 draw call 画完。顶点着色器收到的位置已经是世界坐标，只需要再乘 view 和 projection。gfx 的实现是：在 CPU 上把每个形状的局部顶点乘上它的模型矩阵，然后把所有形状的位置、颜色、UV 依次塞进几个大数组；一次上传 VBO（Vertex Buffer Object，顶点缓冲对象），一次 draw call 画完。</p>' +
        '</div>' +
        '<div class="callout"><div class="callout-title">术语解释：先认识这几个词</div>' +
        '<p><strong>draw call（绘制调用）</strong>：CPU 对 GPU 说“用这套状态画这一批顶点”的一次命令。批处理就是把很多道菜合成一次下单，减少点菜次数。</p>' +
        '<p><strong>VBO（Vertex Buffer Object，顶点缓冲对象）</strong>：GPU 显存里存顶点数据的大数组；<strong>VAO（Vertex Array Object，顶点数组对象）</strong>：记住“怎么从 VBO 取数据”的配置。</p>' +
        '<p><strong>uniform</strong>：一次 draw call 里所有顶点共享的只读参数（比如颜色、变换矩阵）；<strong>stride（步长）/ offset（偏移）</strong>：GPU 每隔多少字节读下一个顶点、从第几个字节开始读。</p>' +
        '<p><strong>NDC（Normalized Device Coordinates，标准化设备坐标）</strong>：顶点着色器输出裁剪坐标后，除以 w 得到的坐标；WebGL 的 x/y/z 在 [-1, 1]，WebGPU 的 z 在 [0, 1]。</p>' +
        '</div>' +

        '<div class="diagram">' +
        '<svg viewBox="0 0 820 190" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="逐个绘制与批处理对比">' +
        '<defs><marker id="ch06-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#8fa3c4"/></marker></defs>' +
        '<rect x="8" y="18" width="120" height="54" rx="10" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b"/>' +
        '<text x="68" y="40" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">N 个形状</text>' +
        '<text x="68" y="57" text-anchor="middle" fill="#8fa3c4" font-size="10">各自独立</text>' +
        '<line x1="132" y1="45" x2="166" y2="45" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch06-arrow)"/>' +
        '<rect x="170" y="18" width="150" height="54" rx="10" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b"/>' +
        '<text x="245" y="40" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">N 次 uniform 设置</text>' +
        '<text x="245" y="57" text-anchor="middle" fill="#8fa3c4" font-size="9" font-family="monospace">u_offset / u_scale / u_color</text>' +
        '<line x1="324" y1="45" x2="358" y2="45" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch06-arrow)"/>' +
        '<rect x="362" y="18" width="150" height="54" rx="10" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b"/>' +
        '<text x="437" y="40" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">N 次 draw call</text>' +
        '<text x="437" y="57" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="monospace">drawArrays × N</text>' +
        '<line x1="516" y1="45" x2="550" y2="45" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch06-arrow)"/>' +
        '<rect x="554" y="18" width="120" height="54" rx="10" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b"/>' +
        '<text x="614" y="40" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">GPU</text>' +
        '<text x="614" y="57" text-anchor="middle" fill="#8fa3c4" font-size="10">大量空闲（等 CPU）</text>' +
        '<text x="690" y="45" fill="#ff6b6b" font-size="11.5">CPU 提交成为瓶颈</text>' +

        '<rect x="8" y="112" width="120" height="54" rx="10" fill="rgba(61,220,151,0.08)" stroke="#3ddc97"/>' +
        '<text x="68" y="134" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">N 个形状</text>' +
        '<text x="68" y="151" text-anchor="middle" fill="#8fa3c4" font-size="10">局部顶点 + 模型矩阵</text>' +
        '<line x1="132" y1="139" x2="166" y2="139" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch06-arrow)"/>' +
        '<rect x="170" y="112" width="150" height="54" rx="10" fill="rgba(61,220,151,0.08)" stroke="#3ddc97"/>' +
        '<text x="245" y="134" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">CPU 变换 + 打包</text>' +
        '<text x="245" y="151" text-anchor="middle" fill="#8fa3c4" font-size="10">世界坐标 / 颜色 / UV</text>' +
        '<line x1="324" y1="139" x2="358" y2="139" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch06-arrow)"/>' +
        '<rect x="362" y="112" width="150" height="54" rx="10" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0"/>' +
        '<text x="437" y="134" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">1 个大 VBO</text>' +
        '<text x="437" y="151" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="monospace">一次 bufferSubData</text>' +
        '<line x1="516" y1="139" x2="550" y2="139" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch06-arrow)"/>' +
        '<rect x="554" y="112" width="120" height="54" rx="10" fill="rgba(61,220,151,0.08)" stroke="#3ddc97"/>' +
        '<text x="614" y="134" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="600">1 次 draw call</text>' +
        '<text x="614" y="151" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="monospace">drawArrays × 1</text>' +
        '<text x="690" y="139" fill="#3ddc97" font-size="11.5">GPU 一次画完</text>' +
        '</svg>' +
        '<div class="diagram-caption">逐个绘制：N 次状态设置 + N 次 draw call；批处理：CPU 变换打包 → 1 次上传 → 1 次 draw call</div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>把时间轴摊开看更直观：逐个绘制时，CPU 每提交一个形状就要设置一次 uniform、发一次 draw call，GPU 在两次 draw 之间大量空闲；批处理把 N 个形状的变换和打包合并成一次 CPU 工作，GPU 只收到一次 draw call，可以连续把整批三角形画完。</p>' +
        '</div>' +
        '<div class="diagram">' +
        '<svg viewBox="0 0 820 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="draw call 时间线对比">' +
        '<text x="14" y="20" fill="#ff6b6b" font-size="12" font-weight="600">逐个绘制 · N 次 draw call</text>' +
        '<text x="14" y="54" fill="#8fa3c4" font-size="10">CPU</text>' +
        '<text x="14" y="90" fill="#8fa3c4" font-size="10">GPU</text>' +
        '<rect x="70" y="40" width="72" height="24" rx="5" fill="rgba(255,107,107,0.16)" stroke="#ff6b6b"/>' +
        '<text x="106" y="56" text-anchor="middle" fill="#ffb3b3" font-size="8.5" font-family="monospace">uniform+draw</text>' +
        '<rect x="150" y="40" width="72" height="24" rx="5" fill="rgba(255,107,107,0.16)" stroke="#ff6b6b"/>' +
        '<text x="186" y="56" text-anchor="middle" fill="#ffb3b3" font-size="8.5" font-family="monospace">uniform+draw</text>' +
        '<rect x="230" y="40" width="72" height="24" rx="5" fill="rgba(255,107,107,0.16)" stroke="#ff6b6b"/>' +
        '<text x="266" y="56" text-anchor="middle" fill="#ffb3b3" font-size="8.5" font-family="monospace">uniform+draw</text>' +
        '<rect x="310" y="40" width="72" height="24" rx="5" fill="rgba(255,107,107,0.16)" stroke="#ff6b6b"/>' +
        '<text x="346" y="56" text-anchor="middle" fill="#ffb3b3" font-size="8.5" font-family="monospace">uniform+draw</text>' +
        '<rect x="390" y="40" width="72" height="24" rx="5" fill="rgba(255,107,107,0.16)" stroke="#ff6b6b"/>' +
        '<text x="426" y="56" text-anchor="middle" fill="#ffb3b3" font-size="8.5" font-family="monospace">uniform+draw</text>' +
        '<rect x="470" y="40" width="72" height="24" rx="5" fill="rgba(255,107,107,0.16)" stroke="#ff6b6b"/>' +
        '<text x="506" y="56" text-anchor="middle" fill="#ffb3b3" font-size="8.5" font-family="monospace">uniform+draw</text>' +
        '<rect x="550" y="40" width="72" height="24" rx="5" fill="rgba(255,107,107,0.16)" stroke="#ff6b6b"/>' +
        '<text x="586" y="56" text-anchor="middle" fill="#ffb3b3" font-size="8.5" font-family="monospace">uniform+draw</text>' +
        '<rect x="630" y="40" width="72" height="24" rx="5" fill="rgba(255,107,107,0.16)" stroke="#ff6b6b"/>' +
        '<text x="666" y="56" text-anchor="middle" fill="#ffb3b3" font-size="8.5" font-family="monospace">uniform+draw</text>' +
        '<rect x="110" y="76" width="36" height="24" rx="5" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b"/>' +
        '<rect x="190" y="76" width="36" height="24" rx="5" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b"/>' +
        '<rect x="270" y="76" width="36" height="24" rx="5" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b"/>' +
        '<rect x="350" y="76" width="36" height="24" rx="5" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b"/>' +
        '<rect x="430" y="76" width="36" height="24" rx="5" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b"/>' +
        '<rect x="510" y="76" width="36" height="24" rx="5" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b"/>' +
        '<rect x="590" y="76" width="36" height="24" rx="5" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b"/>' +
        '<rect x="670" y="76" width="36" height="24" rx="5" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b"/>' +
        '<text x="410" y="120" text-anchor="middle" fill="#ff6b6b" font-size="10">CPU 提交成为瓶颈，GPU 在两次 draw 之间大量空闲</text>' +
        '<text x="14" y="152" fill="#3ddc97" font-size="12" font-weight="600">批处理 · 1 次 draw call</text>' +
        '<text x="14" y="186" fill="#8fa3c4" font-size="10">CPU</text>' +
        '<text x="14" y="222" fill="#8fa3c4" font-size="10">GPU</text>' +
        '<rect x="70" y="172" width="300" height="24" rx="5" fill="rgba(61,220,151,0.14)" stroke="#3ddc97"/>' +
        '<text x="220" y="188" text-anchor="middle" fill="#b8f5dc" font-size="9.5" font-family="monospace">CPU 变换 + 打包（N 个形状）</text>' +
        '<rect x="378" y="172" width="90" height="24" rx="5" fill="rgba(76,201,240,0.14)" stroke="#4cc9f0"/>' +
        '<text x="423" y="188" text-anchor="middle" fill="#b8e9ff" font-size="9.5" font-family="monospace">上传 VBO</text>' +
        '<rect x="476" y="208" width="288" height="24" rx="5" fill="rgba(61,220,151,0.10)" stroke="#3ddc97"/>' +
        '<text x="620" y="224" text-anchor="middle" fill="#b8f5dc" font-size="9.5" font-family="monospace">1 次 draw call 画完</text>' +
        '<text x="70" y="246" fill="#3ddc97" font-size="10">GPU 一次画完，CPU 只提交一次</text>' +
        '</svg>' +
        '<div class="diagram-caption">时间轴：逐个绘制是 N 段“设置 uniform + draw”的 CPU 提交；批处理把 CPU 工作合并成一次变换打包 + 一次上传，GPU 只收到一次 draw call</div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>不是所有形状都能合并：状态与分组键</h3>' +
        '<p>一次 draw call 里，所有形状共享同一个 program 和同一组 uniform（一次绘制共享的只读参数）/ 绑定状态。所以只要两个形状在某个“每次 draw 只能设一次”的状态上不同（混合模式、纹理绑定、深度写入、雾效开关、alpha cutoff（透明度裁剪阈值：低于阈值的片元直接丢弃）等），它们就不能合并。通用做法是按这些状态给形状分组；gfx 的实现是把这些状态压进一个整数位域 <code>mergedGroupKey</code>（分组键：把多个状态编码成一个整数，key 相同才能合并）：</p>' +
        '<ul>' +
        '<li><strong>blendMode</strong>（bit 0-1）：标准混合方程由源/目标因子决定（Porter-Duff、additive、multiply、screen 等）；gfx 用 bit 0-1 编码 normal / additive / multiply / screen，并在 <code>drawGroup</code> 里用 <code>blendFuncSeparate</code> 设置因子。</li>' +
        '<li><strong>texture</strong>（bit 2）：纹理绑定是 draw 状态；gfx 用 bit 2 记录有没有纹理，WebGL2 一次 draw 最多合并 4 张不同纹理（<code>u_tex[4]</code> + <code>v_texIdx</code>，gfx 的实现选择），超过就拆。</li>' +
        '<li><strong>premultiplied</strong>（bit 3，预乘 alpha）、<strong>skipTonemap</strong>（bit 4，跳过色调映射）：影响混合因子 / 片元着色器分支；gfx 用 bit 3/4。</li>' +
        '<li><strong>depthWrite === false</strong>（bit 5）：深度写入是 GL 状态；gfx 用 bit 5。</li>' +
        '<li><strong>normals</strong>（bit 6）：有没有法线，决定是否开启光照；gfx 用 bit 6。</li>' +
        '<li><strong>sealed</strong>（bit 7）：是不是 gfx 快车道封存的网格；gfx 用 bit 7。</li>' +
        '<li><strong>alphaCutoff</strong>（bit 8-15）：片元着色器的 uniform；gfx 量化成字节放在 bit 8-15。</li>' +
        '<li><strong>fog === false</strong>（bit 16）：雾效开关也是 uniform；gfx 用 bit 16。</li>' +
        '<li><strong>speckleStrength</strong>（bit 17-24）：gfx 的 speckle 强度 uniform；gfx 量化成字节放在 bit 17-24。</li>' +
        '</ul>' +
        '<p>gfx 的 <code>flushMerged</code> 按<strong>连续同键</strong>切分：只有相邻且 key 相同的形状才会进同一个 draw call。这样既保留了提交顺序（画家算法：先画远的、再画近的，用覆盖顺序表现前后），又让同状态的形状自然合并。这是 gfx 的分组策略；其他引擎可能用排序、状态缓存或显式批次来达到同样目的。</p>' +
        '</div>' +
        '<div class="diagram">' +
        bitfieldSvg() +
        '<div class="diagram-caption">mergedGroupKey 的 32 位位域：低 26 位按字段划分（bit 25 = packedColor），两个形状的 key 相同才能合并进同一次 draw call</div>' +
        '</div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">maxBatchSize = 100000</div><h4>中途 flush</h4><p>gfx 的实现：遍历场景时，待处理顶点数一旦达到 10 万就立刻 flush 一次。大网格不会把暂存数组撑爆，也避免索引超过 Uint32 的安全范围。</p></div>' +
        '<div class="card"><div class="card-tag">staticContent</div><h4>静态内容缓存</h4><p>gfx 的实现：所有 item 都声明 <code>staticContent: true</code> 时，<code>transformGroup</code> 用签名（源数组身份 + 变换矩阵 + 颜色 / 纹理 / 标志位）查缓存，命中就跳过整趟 CPU 变换；WebGL2 还会按签名把静态批次常驻在 GPU 上（最多 64 组，淘汰最旧的一组），连上传都省掉。WebGL1 冻结路径仍逐组上传。</p></div>' +
        '<div class="card"><div class="card-tag">beginMesh / endMesh</div><h4>封存快车道</h4><p>gfx 的实现：骨骼、粒子这类高频生产者可以直接往共享暂存数组里写世界坐标，再 <code>endMesh</code> 封存成一段索引网格；WebGL2 省掉中间缓冲和逐顶点再拷贝，按索引绘制。<br>WebGL1 回退：<code>endMesh</code> 会把这段数据转成一个普通 legacy item（多一次拷贝）。GL 的 <code>drawSealedRun</code> 会显式重置每个 run 依赖的 uniform（<code>skipTonemap</code> / <code>speckle</code> / <code>useLighting = 0</code> / <code>useFog</code> / <code>alphaCutoff = 0</code>），多纹理 sealed run 也按纹理拆开。</p></div>' +
        '<div class="card"><div class="card-tag">InstancedRenderer</div><h4>实例化（instancing，进阶）</h4><p>通用进阶方案：几何相同、只有平移 / 旋转 / 缩放 / 颜色不同的物体，可以用实例化（WebGL2 的 <code>drawArraysInstanced</code> / WebGPU 的 instanced draw）：一份几何 + 每实例属性，一次 draw 画完。gfx 提供 <code>InstancedRenderer</code>。</p></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：500 个形状，1 次还是 500 次 draw call？</h3>' +
        '<p>下面两条路径都是真的 WebGL 绘制：<strong>逐个绘制</strong>用同一个单位四边形，每个形状设置一次 <code>u_offset</code> / <code>u_scale</code> / <code>u_color</code> 再 draw 一次；<strong>批处理</strong>在 CPU 上把 6 个顶点变换到世界坐标、连同颜色打包进一个交错缓冲，一次上传、一次 draw。拖动形状数量，切换模式，观察 draw call、帧时间、FPS 和 CPU 提交耗时。画布下方的色带是打包后的顶点缓冲示意：批处理是一整条连续缓冲，逐个绘制是 N 个独立缓冲。</p>' +
        '<p>演示里的正交投影把世界原点放在画布中心、y 向上；这是演示的选择（也是 gfx 2D 相机的实现方式），不是 2D 的通用约定——Canvas 2D / DOM 用左上角原点、y 向下。</p>' +
        '<p>注意：在无头 / 软件渲染（SwiftShader）环境里，帧时间数字会有噪声，但 draw call 和顶点数是确定的。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>批处理对比：N 次 draw call vs 1 次 draw call</h3><span class="demo-hint">WebGL · 真实两条渲染路径</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch06-batch-canvas"></canvas>' +
        '<canvas id="ch06-batch-strip" style="display:block;width:100%;height:46px;border-radius:8px;background:#060a14;border:1px solid var(--border);margin-top:10px"></canvas>' +
        '<div class="stage-caption"><span id="ch06-batch-caption">打包后的顶点缓冲（每个格子 = 一个形状的 6 个顶点）</span><span id="ch06-batch-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch06-batch-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch06-batch-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>批处理着色器：位置 + 颜色</h3>' +
        '<p>刚才的演示有两条路径：<strong>批处理</strong>把每个形状的 6 个顶点在 CPU 上变换到世界坐标，连同颜色写进一个交错缓冲（<code>[x, y, r, g, b]</code>，stride 20 字节），顶点着色器只做一次投影；<strong>逐个绘制</strong>则用 uniform 传 <code>u_offset</code> / <code>u_scale</code> / <code>u_color</code>，每个形状一次 draw。下面给出这两对 shader 在 WebGPU / WebGL2 / WebGL1 三个后端的写法（GLSL：OpenGL 着色语言；WGSL：WebGPU 着色语言）。注意 NDC（Normalized Device Coordinates，标准化设备坐标）z 范围：WebGL / OpenGL 是 [-1, 1]，WebGPU 是 [0, 1]；本演示的投影矩阵按 WebGL 约定构造，WebGPU 后端需要按 [0, 1] 适配。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是顶点属性 <code>a_pos</code> / <code>a_color</code> 和投影矩阵 <code>u_proj</code>；步骤是顶点着色器把位置乘投影矩阵、把颜色传给片元着色器；输出是每个片元的颜色。</p>' +
        '</div>' +
        T.shaderTabs({
          title: '批处理路径：位置 + 颜色（三后端对照）',
          webgpu: BATCHED_WGSL,
          webgl2: BATCHED_GLSL3,
          webgl1: BATCHED_GLSL1,
          note:
            '<strong>实时演示用的是 WebGL1 版本（GLSL ES 1.00）</strong>，在 WebGL2 / WebGL1 上都能运行；批处理路径把世界坐标和颜色写进一个交错顶点缓冲（<code>[x, y, r, g, b]</code>，stride 20 字节），一次 draw call 画完。<br>' +
            '<strong>WebGPU：</strong>view/projection 放在 uniform buffer（<code>@group(0) @binding(0)</code>），位置和颜色是顶点缓冲里的两个 <code>@location</code> 属性，顶点着色器用 <code>@builtin(position)</code> 输出裁剪坐标，片元着色器用 <code>@location(0)</code> 输出颜色；顶点缓冲布局需要显式声明 stride 和 offset（与这里的 20 字节交错布局对应）。<br>' +
            '<strong>WebGL2：</strong>用 <code>#version 300 es</code>、<code>layout(location = ...) in</code>、<code>out vec3 v_color</code> 和 <code>out vec4 fragColor</code>；也可以像 gfx 一样把 <code>u_proj</code> 放进 <code>Frame</code> UBO（Uniform Buffer Object，统一缓冲对象）。<br>' +
            '<strong>WebGL1 回退：</strong>完全可用——只需要一个 <code>mat4</code> uniform 和两个顶点属性，没有动态采样器数组索引 / UBO / flat varying 等 WebGL2 特性。gfx 的 WebGL1 冻结分组路径一次 draw 只能绑定一张纹理（按 <code>mergedGroupKey</code> + 纹理拆分），但本演示没有纹理，所以不受影响。<br>' +
            '<strong>NDC z：</strong>WebGL / OpenGL 的 NDC z 是 [-1, 1]，WebGPU 是 [0, 1]；本演示输出 <code>z = 0</code>，在两种约定下都可见。gfx 的 WebGPU 主相机复用共享的 <code>computeCameraMatrix</code>（GL 约定），辅助投影在 <code>renderMaterialDrawsTo</code> 里通过 <code>toWebGpuClipProjection</code> 重映射到 [0, 1]。',
        }) +
        T.shaderTabs({
          title: '逐个绘制路径：uniform 变换 + 纯色（三后端对照）',
          webgpu: UNBATCHED_WGSL,
          webgl2: UNBATCHED_GLSL3,
          webgl1: UNBATCHED_GLSL1,
          note:
            '<strong>逐个绘制路径</strong>每个形状设置一次 <code>u_offset</code> / <code>u_scale</code> / <code>u_color</code> 再 draw 一次，所以 N 个形状就是 N 次 draw call。三个后端的语义一致：WebGL1 用 <code>attribute</code>/<code>gl_FragColor</code>，WebGL2 用 <code>in</code>/<code>out vec4 fragColor</code>，WebGPU 用 <code>@vertex</code>/<code>@fragment</code> 和 uniform buffer（每个形状更新一次 uniform buffer，或用 dynamic offset）。实时演示用的是 WebGL1 版本（GLSL ES 1.00），在 WebGL2 / WebGL1 上都能运行。',
        }) +

        '<div class="prose">' +
        '<h3>动手：顶点缓冲是怎么“打包”的？</h3>' +
        '<p>批处理把每个顶点的位置和颜色交错写进同一个缓冲：<code>[x, y, r, g, b]</code>，每个顶点 5 个 float = 20 字节。GPU 用 <code>vertexAttribPointer</code> 的 <code>stride</code>（步长）和 <code>offset</code>（偏移）从这条缓冲里取出 <code>a_pos</code> 和 <code>a_color</code>。拖动顶点索引，切换“交错 / 分离”，看 GPU 每次读哪些字节。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>顶点缓冲打包：stride 与 offset</h3><span class="demo-hint">Canvas2D · 交错 vs 分离</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch06-pack-canvas"></canvas>' +
        '<div class="stage-caption"><span>每个格子 = 一个 float（4 字节）；高亮的是选中顶点的属性</span><span id="ch06-pack-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch06-pack-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch06-pack-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：分组键探索器</h3>' +
        '<p>6 个形状按顺序提交。改变任意一行的混合模式、纹理、depthWrite、fog 或 alphaCutoff，看 gfx 的 <code>mergedGroupKey</code> 十六进制值怎么变、哪些相邻形状还能合并成同一次 draw call。注意：<strong>只有连续同键</strong>才会合并；纹理 A 和纹理 B 的 key 相同（都只置位 bit 2），在 gfx 的 WebGL2 / WebGPU 合并路径上最多 4 张不同纹理可以共享一次 draw（<code>MAX_TEXTURES_PER_DRAW = 4</code>）；sealed 快车道每段只绑定一张纹理，所以纹理变化会拆开 run。gfx 的 WebGL1 冻结路径按 <code>(mergedGroupKey, 纹理)</code> 拆分，一次 draw 只绑定一张纹理。混合模式对应标准混合方程：<code>C_out = C_src * F_src + C_dst * F_dst</code>（Porter-Duff（一种标准的 alpha 混合模型）用 alpha 因子；normal 用 SRC_ALPHA/ONE_MINUS_SRC_ALPHA；additive 非预乘用 SRC_ALPHA/ONE、预乘用 ONE/ONE；multiply 用 DST_COLOR/ONE_MINUS_SRC_ALPHA；screen 用 ONE/ONE_MINUS_SRC_COLOR）；gfx 的 <code>drawGroup</code> / <code>drawSealedRun</code> 用 <code>blendFuncSeparate</code> 实现这些模式（非预乘时 additive 的源因子是 SRC_ALPHA，预乘时是 ONE），具体因子见 <code>packages/gfx/src/renderer/gl/index.ts</code>。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>分组键探索器：哪些形状能合并成一次 draw call？</h3><span class="demo-hint">mergedGroupKey · 连续同键才合并</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<div id="ch06-key-table"></div>' +
        '<div id="ch06-key-groups" style="margin-top:12px"></div>' +
        '<div id="ch06-key-bits" style="margin-top:12px"></div>' +
        '</div>' +
        '</div>' +
        '<div class="readout" id="ch06-key-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：合并动画——形状是怎么被分组的？</h3>' +
        '<p>下面用 Canvas2D 把“分组”画成动画：每个小方块是一个形状，颜色代表它的分组键（混合模式 / 纹理等状态）。选择“连续同键合并”或“按 key 排序后合并”，看形状滑进同一个 draw call 的框里，draw call 数随之下降。注意：排序会改变提交顺序，可能破坏画家算法（先画远的、再画近的），所以 gfx 的 <code>flushMerged</code> 只合并<strong>连续同键</strong>的形状。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>批处理合并动画：N 次 draw call → K 次</h3><span class="demo-hint">Canvas2D · 分组键与合并</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch06-merge-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>每个方块 = 一个形状；同色 = 同分组键；外框 = 一次 draw call</span><span id="ch06-merge-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch06-merge-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch06-merge-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>源码对照</h3>' +
        '<p>gfx 的实现：<code>addShape</code>（以及带命名选项的 <code>addShapeWith</code>）并不立刻画，而是把几何、颜色、变换和标志位暂存成一个 <code>BatchItem</code>（对象从池里复用，避免 GC（垃圾回收）抖动），并累加待处理顶点数；达到 <code>maxBatchSize</code> 就中途 flush（把暂存的形状真正提交绘制）。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是顶点数组、颜色、变换矩阵等；步骤是从对象池取一个 <code>BatchItem</code>、填字段、推进 <code>batchItems</code> 并累加顶点数；输出是暂存了一个待绘制的形状，顶点数达到上限时触发 <code>flush()</code>。</p>' +
        '</div>' +
        T.code(
          "const item = this.itemPool.pop() ?? ({} as BatchItem)\n" +
          "item.vertices = vertices\n" +
          "item.color = color\n" +
          "item.transform = transformMatrix\n" +
          "item.uv = uv\n" +
          "item.texture = texture\n" +
          "// ... vertexColors, depthWrite, normals, layer, skipTonemap, premultiplied,\n" +
          "// ... blendMode, indices, translationOnly, packedColor, alphaCutoff, fog,\n" +
          "// ... castShadow, speckleStrength ...\n" +
          "item.staticContent = staticContent === true\n" +
          "// ... shadow caster record (pooled, see shadow pass) ...\n" +
          "this.batchItems.push(item)\n" +
          "this._pendingVertexCount += vertices.length / 3\n\n" +
          "if (this._pendingVertexCount >= this.maxBatchSize) {\n" +
          "  this.flush()\n" +
          "}",
          { file: 'packages/gfx/src/renderer/base.ts', lines: '1295-1383', title: 'addShapeInternal：暂存一个 BatchItem' }
        ) +

        '<div class="prose">' +
        '<p>gfx 的实现：分组键是一个纯函数，把每个会影响 draw 状态的字段映射到位域。注意 <code>alphaCutoff</code> 和 <code>speckleStrength</code>（噪点/斑点强度）被量化成字节塞进高位，因为它们是片元着色器的 uniform，两个不同的值不能共享一次 draw；bit 25 还区分 packed（RGBA8）颜色与 float 颜色，两者顶点属性格式和上传路径不同。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是一个 <code>BatchItem</code>；步骤是把混合模式、纹理、premultiplied、skipTonemap、深度写入、法线、sealed、雾效、alphaCutoff、speckle、packedColor 等状态分别左移 / 按位或进一个整数；输出是 <code>mergedGroupKey</code>——key 相同的形状才能进同一次 draw call。</p>' +
        '</div>' +
        T.code(
          "export function mergedGroupKey(it: BatchItem): number {\n" +
          "  const blend = it.blendMode === 'additive' ? 1 : it.blendMode === 'multiply' ? 2 : it.blendMode === 'screen' ? 3 : 0\n" +
          "  return blend\n" +
          "    | (it.texture ? 4 : 0)\n" +
          "    | (it.premultiplied === true ? 8 : 0)\n" +
          "    | (it.skipTonemap === true ? 16 : 0)\n" +
          "    | (it.depthWrite === false ? 32 : 0)\n" +
          "    | (it.normals && it.normals.length > 0 ? 64 : 0)\n" +
          "    | (it.sealed ? 128 : 0)\n" +
          "    // Fog is a shader uniform, so a fogged and an unfogged item cannot share\n" +
          "    // a draw. Bit 16: bits 8..15 are the alpha cutoff byte.\n" +
          "    | (it.fog === false ? 65536 : 0)\n" +
          "    // The cutoff is a shader UNIFORM, so items that disagree cannot share a\n" +
          "    // draw. Eight bits above the flags: two different cutoffs must not merge.\n" +
          "    | (cutoffByteOf(it) << 8)\n" +
          "    // The speckle strength is a shader UNIFORM too — quantized to a byte\n" +
          "    // above the fog bit so two strengths never merge into one draw.\n" +
          "    | (speckleByteOf(it) << 17)\n" +
          "    // Packed (RGBA8) and float colour items use different attribute formats\n" +
          "    // and upload paths; a mixed group would upload one stream for both.\n" +
          "    | (it.packedColor !== undefined ? (1 << 25) : 0)\n" +
          "}",
          { file: 'packages/gfx/src/renderer/base.ts', lines: '584-605', title: 'mergedGroupKey' }
        ) +

        '<div class="prose">' +
        '<p>gfx 的实现：<code>transformGroup</code> 是 CPU 变换的入口。如果组里所有 item 都声明了 <code>staticContent</code>（静态内容：每帧不变的形状），它会先查静态缓存：签名（源数组身份、变换矩阵、颜色、纹理、标志位等）没变就直接复用上次的顶点流，跳过整趟变换。注意：legacy 组共享 GPU 缓冲的低地址范围，所以这里只跳过 CPU 变换、上传仍会执行；常驻 GPU 的静态批次由 WebGL2 的 <code>drawGroup</code> 通过 <code>staticBatch()</code> 单独管理（上限 64 组）。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是一组 <code>BatchItem</code>；步骤是先检查是否全部 <code>staticContent</code> 且缓存命中，命中就直接返回缓存的顶点流，否则调用 <code>buildGroupStreams</code> 做 CPU 变换并写回缓存；输出是可直接上传 GPU 的顶点流。</p>' +
        '</div>' +
        T.code(
          "protected transformGroup(items: BatchItem[], textures: (TextureHandle | null)[], indexedCapable: boolean): GroupStreams {\n" +
          "  // Static-content groups (every item opted in via staticContent): the\n" +
          "  // transformed output depends only on the source arrays' identities, the\n" +
          "  // transform values and the grouping flags. If the group signature is\n" +
          "  // unchanged since the last build, reuse the cached streams and skip the\n" +
          "  // whole transform pass. Uploads are NOT skipped here (legacy groups\n" +
          "  // share the GPU buffers' low range, so a skip would be clobbered by the\n" +
          "  // next group — see drawSealedRun's clean-stream mechanism for the\n" +
          "  // persistent-range version of that idea).\n" +
          "  if (items.length > 0 && items.every((it) => it.staticContent === true)) {\n" +
          "    const cached = this.lookupStaticStreams(items, textures, indexedCapable)\n" +
          "    if (cached) {\n" +
          "      this.lastGroupWasStatic = true\n" +
          "      return cached\n" +
          "    }\n" +
          "  }\n" +
          "  this.lastGroupWasStatic = false\n" +
          "  const streams = this.buildGroupStreams(items, textures, indexedCapable)\n" +
          "  if (items.length > 0 && items.every((it) => it.staticContent === true)) {\n" +
          "    this.storeStaticStreams(items, textures, indexedCapable, streams)\n" +
          "  }\n" +
          "  return streams\n" +
          "}",
          { file: 'packages/gfx/src/renderer/base.ts', lines: '1986-2008', title: 'transformGroup：静态内容缓存' }
        ) +

        '<div class="prose">' +
        '<p>gfx 的实现：最后是 <code>drawGroup</code>。带静态缓存的组若已有常驻 GPU 的静态批次（WebGL2），直接绑定它的 VAO 绘制、完全不上传；否则 WebGL2 走 VAO（Vertex Array Object，顶点数组对象）+ <code>bufferSubData</code>（只更新缓冲的一部分）快路径，把变换好的顶点流上传到容量已分配好的缓冲区，然后一次 <code>drawElements</code>（按索引画顶点）或 <code>drawArrays</code>（按顺序画顶点）画完整个组。WebGL1（冻结路径）仍逐组 <code>bufferData</code> + 设置 attribute pointer。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是变换好的顶点流；步骤是静态组尝试常驻批次，否则绑定 VAO、确保缓冲容量、用 <code>bufferSubData</code> 上传位置 / 颜色 / 法线 / UV，最后按是否有索引选择 <code>drawElements</code> 或 <code>drawArrays</code>；输出是一次 draw call 画完整个组。</p>' +
        '</div>' +
        T.code(
          "// Static groups with a resident GPU copy: bind VAO and draw, no upload.\n" +
          "const resident = s.staticKey ? this.staticBatch(s.staticKey, s) : null\n" +
          "if (resident) {\n" +
          "  this.gl2!.bindVertexArray(resident.vao)\n" +
          "  // ... drawElements / drawArrays from resident buffers\n" +
          "} else if (this.isWebGL2) {\n" +
          "  // WebGL2 fast path: attrib pointers live in a per-combination VAO\n" +
          "  // (configured once), buffers are allocated once at capacity and filled\n" +
          "  // per group with bufferSubData — no per-group reallocation or pointer\n" +
          "  // setup.\n" +
          "  const vao = this.getVao(hasNormals, hasTexture, allPackedColor, textures.length <= 1)\n" +
          "  this.gl2!.bindVertexArray(vao)\n" +
          "  this.ensureBufferCapacity(totalVertices)\n" +
          "  // ... position / color / normal / uv bufferSubData ...\n" +
          "  if (allIndexed) {\n" +
          "    // Uint32 indices: a merged group can hold ~100k unique vertices (the\n" +
          "    // maxBatchSize flush cap), past the Uint16 index range. Unsigned-int\n" +
          "    // element buffers are WebGL2 core.\n" +
          "    gl.drawElements(gl.TRIANGLES, totalIndices, gl.UNSIGNED_INT, 0)\n" +
          "  } else {\n" +
          "    gl.drawArrays(gl.TRIANGLES, 0, totalVertices)\n" +
          "  }\n" +
          "} else {\n" +
          "  // WebGL1 frozen legacy path: bufferData + attribute pointers per group\n" +
          "}",
          { file: 'packages/gfx/src/renderer/gl/index.ts', lines: '2026-2257', title: 'drawGroup：上传 + 一次 draw' }
        ) +

        '<div class="prose"><h3>术语速查</h3></div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">draw call</div><h4>绘制调用</h4><p>CPU 向 GPU 提交一次绘制命令。命令越少，CPU 越不容易成为瓶颈。</p></div>' +
        '<div class="card"><div class="card-tag">batching</div><h4>批处理</h4><p>把多个形状的顶点在 CPU 上变换、打包进大缓冲，一次上传、一次 draw call 画完。</p></div>' +
        '<div class="card"><div class="card-tag">VBO / VAO</div><h4>顶点缓冲 / 顶点数组对象</h4><p>VBO 存顶点数据；VAO 记住“怎么从 VBO 取属性”（stride、offset、启用哪些属性）。</p></div>' +
        '<div class="card"><div class="card-tag">stride / offset</div><h4>步长 / 偏移</h4><p>GPU 每隔多少字节读下一个顶点（stride），从第几个字节开始读某个属性（offset）。</p></div>' +
        '<div class="card"><div class="card-tag">mergedGroupKey</div><h4>分组键</h4><p>把混合模式、纹理、深度写入、雾效等状态编码成一个整数；key 相同才能合并进同一次 draw。</p></div>' +
        '<div class="card"><div class="card-tag">flush</div><h4>提交 / 刷新</h4><p>把暂存的形状真正上传并绘制。达到 <code>maxBatchSize</code> 或状态变化时会触发。</p></div>' +
        '<div class="card"><div class="card-tag">instancing</div><h4>实例化</h4><p>一份几何 + 每实例属性，一次 draw 画多个相同几何的物体（位置 / 颜色不同）。</p></div>' +
        '<div class="card"><div class="card-tag">NDC</div><h4>标准化设备坐标</h4><p>裁剪坐标除以 w 后的坐标；WebGL 的 z 在 [-1, 1]，WebGPU 的 z 在 [0, 1]。</p></div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>draw call 有 CPU 开销；批处理是通用 GPU 技术：把多个形状的顶点在 CPU 上变换到世界坐标，打包进大顶点缓冲，一次上传、一次 draw。</li>' +
        '<li>状态变化（混合模式、纹理绑定、深度写入、雾效、alpha cutoff 等）会阻止合并；gfx 用 <code>mergedGroupKey</code> 位域和 <code>flushMerged</code> 连续同键分组来实现。</li>' +
        '<li>gfx 的实现细节：<code>maxBatchSize = 100000</code> 中途 flush；<code>staticContent</code> 缓存变换结果（WebGL2 还可按签名常驻 GPU，最多 64 组）；<code>beginMesh</code>/<code>endMesh</code> 是直接写暂存数组的快车道（WebGL1 回退成 legacy item）；<code>InstancedRenderer</code> 是共享几何的进阶方案。</li>' +
        '<li>WebGL1 走旧的冻结分组路径（按 <code>mergedGroupKey</code> + 单张纹理拆分），WebGL2 与 WebGPU 才启用 <code>mergedGrouping</code>（最多 4 张纹理 / draw）；这是 gfx 的策略，不是 WebGL 标准规定。</li>' +
        '<li>标准 NDC z：WebGL / OpenGL 是 [-1, 1]，WebGPU 是 [0, 1]；演示的正交投影按 WebGL 约定构造，WebGPU 后端需适配（辅助投影由 <code>toWebGpuClipProjection</code> 重映射）。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // ---------------------------------------------------------------------
      // Demo A: N draw calls vs 1 draw call
      // ---------------------------------------------------------------------
      var batchCanvas = root.querySelector('#ch06-batch-canvas');
      var stripCanvas = root.querySelector('#ch06-batch-strip');
      var batchControlsEl = root.querySelector('#ch06-batch-controls');
      var batchReadout = root.querySelector('#ch06-batch-readout');
      var batchInfo = root.querySelector('#ch06-batch-info');

      var shapeCount = 500;
      var batched = true;
      var layoutN = -1;
      var layoutAspect = -1;

      var shapeX = new Float32Array(MAX_SHAPES);
      var shapeY = new Float32Array(MAX_SHAPES);
      var shapeSize = new Float32Array(MAX_SHAPES);
      var shapeR = new Float32Array(MAX_SHAPES);
      var shapeG = new Float32Array(MAX_SHAPES);
      var shapeB = new Float32Array(MAX_SHAPES);
      var shapePhase = new Float32Array(MAX_SHAPES);
      var motionAmp = 0.12;

      // Interleaved [x, y, r, g, b] per vertex, 6 vertices per shape.
      var batchData = new Float32Array(MAX_SHAPES * 6 * 5);

      var lastFrameNow = 0;
      var emaFrame = 16.7;
      var emaCpu = 0;
      var frameCounter = 0;
      var strip = null;

      function layoutShapes(n, aspect) {
        var halfH = 2.25;
        var halfW = halfH * aspect;
        var cols = Math.max(1, Math.ceil(Math.sqrt(n * aspect)));
        var rows = Math.max(1, Math.ceil(n / cols));
        var cellW = (halfW * 2) / cols;
        var cellH = (halfH * 2) / rows;
        var size = Math.min(cellW, cellH) * 0.62;
        motionAmp = Math.min(0.12, size * 0.5);
        for (var i = 0; i < n; i++) {
          var col = i % cols;
          var row = Math.floor(i / cols);
          shapeX[i] = -halfW + (col + 0.5) * cellW;
          shapeY[i] = halfH - (row + 0.5) * cellH;
          shapeSize[i] = size;
          var c = PALETTE[i % PALETTE.length];
          shapeR[i] = c[0];
          shapeG[i] = c[1];
          shapeB[i] = c[2];
          shapePhase[i] = i * 0.37;
        }
      }

      function renderBatchReadout() {
        var n = shapeCount;
        var fps = emaFrame > 0 ? 1000 / emaFrame : 0;
        var drawCalls = batched ? 1 : n;
        var verts = n * 6;
        var bytes = batched ? n * 6 * 5 * 4 : 6 * 2 * 4;
        var bufText = batched ? T.fmt(bytes / 1024, 1) + ' KB' : bytes + ' B';
        batchReadout.innerHTML =
          '<span class="kv"><span class="k">模式</span><span class="v ' + (batched ? 'good' : 'warn') + '">' + (batched ? '批处理' : '逐个绘制') + '</span></span>' +
          '<span class="kv"><span class="k">draw call</span><span class="v ' + (batched ? 'good' : 'bad') + '">' + drawCalls + '</span></span>' +
          '<span class="kv"><span class="k">顶点数</span><span class="v">' + verts + '</span></span>' +
          '<span class="kv"><span class="k">帧时间</span><span class="v">' + T.fmt(emaFrame, 2) + ' ms</span></span>' +
          '<span class="kv"><span class="k">FPS</span><span class="v">' + T.fmt(fps, 0) + '</span></span>' +
          '<span class="kv"><span class="k">CPU 提交</span><span class="v">' + T.fmt(emaCpu, 2) + ' ms</span></span>' +
          '<span class="kv"><span class="k">缓冲</span><span class="v">' + bufText + '</span></span>';
        batchInfo.textContent = (batched ? '1 次 draw call' : n + ' 次 draw call') + ' · ' + verts + ' 顶点';
      }

      layoutShapes(shapeCount, 16 / 9);
      layoutN = shapeCount;
      layoutAspect = 16 / 9;

      var batchDemo = T.gl.create(batchCanvas, {
        vertex: BATCHED_VS,
        fragment: BATCHED_FS,
        clear: [0.024, 0.035, 0.07, 1],
        onFrame: function (gl, d, time) {
          var now = performance.now();
          if (lastFrameNow > 0) {
            var delta = now - lastFrameNow;
            if (delta > 0 && delta < 500) emaFrame = emaFrame * 0.9 + delta * 0.1;
          }
          lastFrameNow = now;

          var n = shapeCount;
          var aspect = d.width / Math.max(1, d.height);
          if (n !== layoutN || Math.abs(aspect - layoutAspect) > 0.001) {
            layoutShapes(n, aspect);
            layoutN = n;
            layoutAspect = aspect;
            if (strip) strip.redraw();
          }

          var halfH = 2.25;
          var halfW = halfH * aspect;
          var proj = M4.ortho(-halfW, halfW, -halfH, halfH, -1, 1);

          var cpuStart = performance.now();
          if (batched) {
            // CPU transform + pack: 6 vertices per shape, interleaved [x, y, r, g, b].
            var o = 0;
            for (var i = 0; i < n; i++) {
              var phase = shapePhase[i];
              var x = shapeX[i] + Math.sin(time * 1.4 + phase) * motionAmp;
              var y = shapeY[i] + Math.cos(time * 1.1 + phase * 1.7) * motionAmp;
              var s = shapeSize[i];
              var r = shapeR[i];
              var g = shapeG[i];
              var b = shapeB[i];
              for (var k = 0; k < 6; k++) {
                batchData[o++] = x + UNIT_QUAD[k * 2] * s;
                batchData[o++] = y + UNIT_QUAD[k * 2 + 1] * s;
                batchData[o++] = r;
                batchData[o++] = g;
                batchData[o++] = b;
              }
            }
            gl.useProgram(batchedProg);
            gl.uniformMatrix4fv(batProjLoc, false, proj);
            gl.bindBuffer(gl.ARRAY_BUFFER, batchBuf);
            gl.bufferSubData(gl.ARRAY_BUFFER, 0, batchData.subarray(0, n * 30));
            disableAllAttribs(gl);
            gl.enableVertexAttribArray(batPosLoc);
            gl.vertexAttribPointer(batPosLoc, 2, gl.FLOAT, false, 20, 0);
            gl.enableVertexAttribArray(batColLoc);
            gl.vertexAttribPointer(batColLoc, 3, gl.FLOAT, false, 20, 8);
            gl.drawArrays(gl.TRIANGLES, 0, n * 6);
          } else {
            gl.useProgram(unbatchedProg);
            gl.uniformMatrix4fv(unbProjLoc, false, proj);
            gl.bindBuffer(gl.ARRAY_BUFFER, unitQuadBuf);
            disableAllAttribs(gl);
            gl.enableVertexAttribArray(unbPosLoc);
            gl.vertexAttribPointer(unbPosLoc, 2, gl.FLOAT, false, 0, 0);
            for (var j = 0; j < n; j++) {
              var ph = shapePhase[j];
              var ux = shapeX[j] + Math.sin(time * 1.4 + ph) * motionAmp;
              var uy = shapeY[j] + Math.cos(time * 1.1 + ph * 1.7) * motionAmp;
              gl.uniform2f(unbOffsetLoc, ux, uy);
              gl.uniform2f(unbScaleLoc, shapeSize[j], shapeSize[j]);
              gl.uniform3f(unbColorLoc, shapeR[j], shapeG[j], shapeB[j]);
              gl.drawArrays(gl.TRIANGLES, 0, 6);
            }
          }
          var cpuMs = performance.now() - cpuStart;
          emaCpu = emaCpu * 0.9 + cpuMs * 0.1;

          frameCounter++;
          if (frameCounter % 10 === 0) renderBatchReadout();
        },
      });
      if (!batchDemo) return;

      var gl = batchDemo.gl;
      var batchedProg = batchDemo.program;
      var compiled = T.gl.compile(gl, UNBATCHED_VS, UNBATCHED_FS);
      if (compiled.error) {
        batchReadout.innerHTML = '<span class="kv"><span class="k">错误</span><span class="v bad">' + T.escapeHtml(compiled.error) + '</span></span>';
        return;
      }
      var unbatchedProg = compiled.program;

      var batPosLoc = gl.getAttribLocation(batchedProg, 'a_pos');
      var batColLoc = gl.getAttribLocation(batchedProg, 'a_color');
      var batProjLoc = gl.getUniformLocation(batchedProg, 'u_proj');
      var unbPosLoc = gl.getAttribLocation(unbatchedProg, 'a_pos');
      var unbProjLoc = gl.getUniformLocation(unbatchedProg, 'u_proj');
      var unbOffsetLoc = gl.getUniformLocation(unbatchedProg, 'u_offset');
      var unbScaleLoc = gl.getUniformLocation(unbatchedProg, 'u_scale');
      var unbColorLoc = gl.getUniformLocation(unbatchedProg, 'u_color');

      var unitQuadBuf = T.glBuffer(gl, UNIT_QUAD, gl.ARRAY_BUFFER);
      var batchBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, batchBuf);
      gl.bufferData(gl.ARRAY_BUFFER, batchData.byteLength, gl.DYNAMIC_DRAW);

      function disableAllAttribs(g) {
        if (unbPosLoc >= 0) g.disableVertexAttribArray(unbPosLoc);
        if (batPosLoc >= 0) g.disableVertexAttribArray(batPosLoc);
        if (batColLoc >= 0) g.disableVertexAttribArray(batColLoc);
      }

      strip = T.canvas2d(stripCanvas, function (ctx, w, h) {
        ctx.clearRect(0, 0, w, h);
        var n = shapeCount;
        var bins = Math.min(n, Math.max(1, Math.floor(w / 5)));
        var pad = 4;
        var stripH = h - 18;
        var cellW = (w - pad * 2) / bins;
        var gap = batched ? 0 : Math.min(2, cellW * 0.25);
        for (var b = 0; b < bins; b++) {
          var idx = Math.floor((b + 0.5) * n / bins);
          if (idx >= n) idx = n - 1;
          var r = Math.round(shapeR[idx] * 255);
          var g = Math.round(shapeG[idx] * 255);
          var bl = Math.round(shapeB[idx] * 255);
          var x = pad + b * cellW;
          var cw = Math.max(1, cellW - gap);
          ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + bl + ')';
          if (batched) {
            ctx.fillRect(x, pad, cw + 0.5, stripH - pad);
          } else {
            T.roundRect(ctx, x, pad, cw, stripH - pad, Math.min(2, cw / 2));
            ctx.fill();
          }
        }
        ctx.lineWidth = 1;
        ctx.strokeStyle = batched ? '#4cc9f0' : 'rgba(124,92,255,0.8)';
        T.roundRect(ctx, pad - 1, pad - 1, w - pad * 2 + 2, stripH - pad + 2, 4);
        ctx.stroke();
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = batched ? '#4cc9f0' : '#b9a8ff';
        var label = batched
          ? '1 个 VBO · ' + n + ' 个形状连续打包 · 1 次 draw call'
          : n + ' 次 draw call · 复用 1 个单位四边形';
        ctx.fillText(label, pad, h - 8);
      }, { animate: false });

      T.controls(batchControlsEl, [
        {
          type: 'slider', name: 'count', label: '形状数量 N', min: 1, max: MAX_SHAPES, step: 1, value: 500,
          format: function (v) { return v + ' 个'; },
          onInput: function (v) {
            shapeCount = Math.round(v);
            if (strip) strip.redraw();
            renderBatchReadout();
          },
        },
        {
          type: 'toggle', name: 'batched', label: '批处理（关闭 = 逐个绘制）', value: true,
          onInput: function (v) {
            batched = v;
            if (strip) strip.redraw();
            renderBatchReadout();
          },
        },
      ]);
      renderBatchReadout();

      // ---------------------------------------------------------------------
      // Demo A2: vertex buffer packing (Canvas2D)
      // ---------------------------------------------------------------------
      var packCanvas = root.querySelector('#ch06-pack-canvas');
      var packControlsEl = root.querySelector('#ch06-pack-controls');
      var packReadout = root.querySelector('#ch06-pack-readout');
      var packInfo = root.querySelector('#ch06-pack-info');
      var packVertex = 0;
      var packInterleaved = true;
      var packView = null;

      function renderPackReadout() {
        var stride = packInterleaved ? 20 : 8;
        var colorStride = packInterleaved ? 20 : 12;
        var colOffset = packInterleaved ? 8 : 0;
        packReadout.innerHTML =
          '<span class="kv"><span class="k">布局</span><span class="v ' + (packInterleaved ? 'good' : 'warn') + '">' + (packInterleaved ? '交错 interleaved' : '分离 separate') + '</span></span>' +
          '<span class="kv"><span class="k">a_pos stride / offset</span><span class="v">' + stride + ' B / 0 B</span></span>' +
          '<span class="kv"><span class="k">a_color stride / offset</span><span class="v">' + colorStride + ' B / ' + colOffset + ' B</span></span>' +
          '<span class="kv"><span class="k">选中顶点</span><span class="v">#' + packVertex + '</span></span>';
        packInfo.textContent = packInterleaved ? 'stride 20 B · a_pos @0 · a_color @8' : 'a_pos stride 8 B · a_color stride 12 B';
      }

      packView = T.canvas2d(packCanvas, function (ctx, w, h) {
        ctx.clearRect(0, 0, w, h);
        var pad = 14;
        var labelW = 74;
        var x0 = pad + labelW;
        var availW = w - x0 - pad;
        var cellH = 36;
        var gap = 2;
        var posColor = 'rgba(76,201,240,0.9)';
        var colColor = 'rgba(255,183,3,0.9)';
        var dimPos = 'rgba(76,201,240,0.28)';
        var dimCol = 'rgba(255,183,3,0.28)';
        var textColor = '#06101f';
        var labelColor = '#8fa3c4';
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textBaseline = 'middle';

        if (packInterleaved) {
          var n = 4;
          var cells = n * 5;
          var cw = (availW - gap * (cells - 1)) / cells;
          var y = 90;
          ctx.fillStyle = labelColor;
          ctx.fillText('交错缓冲', pad, y + cellH / 2);
          for (var i = 0; i < cells; i++) {
            var v = Math.floor(i / 5);
            var k = i % 5;
            var isPos = k < 2;
            var selected = v === packVertex;
            var x = x0 + i * (cw + gap);
            ctx.fillStyle = selected ? (isPos ? posColor : colColor) : (isPos ? dimPos : dimCol);
            T.roundRect(ctx, x, y, cw, cellH, 4);
            ctx.fill();
            if (selected) {
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.5;
              T.roundRect(ctx, x, y, cw, cellH, 4);
              ctx.stroke();
            }
            ctx.fillStyle = selected ? textColor : '#c9d7ee';
            ctx.textAlign = 'center';
            ctx.fillText(isPos ? (k === 0 ? 'x' : 'y') : (k === 2 ? 'r' : k === 3 ? 'g' : 'b'), x + cw / 2, y + cellH / 2);
            ctx.textAlign = 'left';
          }
          for (var v2 = 0; v2 < n; v2++) {
            var bx = x0 + v2 * 5 * (cw + gap);
            var bw = 5 * cw + 4 * gap;
            ctx.strokeStyle = v2 === packVertex ? '#ffffff' : 'rgba(143,163,196,0.4)';
            ctx.lineWidth = v2 === packVertex ? 1.5 : 1;
            ctx.beginPath();
            ctx.moveTo(bx, y + cellH + 6);
            ctx.lineTo(bx, y + cellH + 12);
            ctx.lineTo(bx + bw, y + cellH + 12);
            ctx.lineTo(bx + bw, y + cellH + 6);
            ctx.stroke();
            ctx.fillStyle = v2 === packVertex ? '#ffffff' : labelColor;
            ctx.textAlign = 'center';
            ctx.fillText('v' + v2, bx + bw / 2, y + cellH + 24);
            ctx.textAlign = 'left';
          }
          var sx = x0 + packVertex * 5 * (cw + gap);
          var sw = 5 * cw + 4 * gap;
          ctx.fillStyle = '#dbe8ff';
          ctx.textAlign = 'center';
          ctx.fillText('stride = 20 B', sx + sw / 2, y - 14);
          ctx.textAlign = 'left';
          ctx.fillStyle = labelColor;
          ctx.fillText('字节偏移', pad, y + cellH + 44);
          for (var k4 = 0; k4 < 5; k4++) {
            var cx4 = x0 + (packVertex * 5 + k4) * (cw + gap) + cw / 2;
            ctx.fillStyle = '#8fa3c4';
            ctx.textAlign = 'center';
            ctx.fillText(String(k4 * 4), cx4, y + cellH + 44);
            ctx.textAlign = 'left';
          }
          ctx.fillStyle = '#4cc9f0';
          ctx.fillText('a_pos: offset 0, 2 floats', x0, h - 28);
          ctx.fillStyle = '#ffb703';
          ctx.fillText('a_color: offset 8, 3 floats', x0 + availW * 0.5, h - 28);
        } else {
          var n2 = 4;
          var posCells = n2 * 2;
          var colCells = n2 * 3;
          var cw2 = (availW - gap * (posCells - 1)) / posCells;
          var cw3 = (availW - gap * (colCells - 1)) / colCells;
          var y1 = 80;
          var y2 = 170;
          ctx.fillStyle = labelColor;
          ctx.fillText('positions', pad, y1 + cellH / 2);
          ctx.fillText('colors', pad, y2 + cellH / 2);
          for (var i2 = 0; i2 < posCells; i2++) {
            var v3 = Math.floor(i2 / 2);
            var k2 = i2 % 2;
            var sel2 = v3 === packVertex;
            var x2 = x0 + i2 * (cw2 + gap);
            ctx.fillStyle = sel2 ? posColor : dimPos;
            T.roundRect(ctx, x2, y1, cw2, cellH, 4);
            ctx.fill();
            if (sel2) {
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.5;
              T.roundRect(ctx, x2, y1, cw2, cellH, 4);
              ctx.stroke();
            }
            ctx.fillStyle = sel2 ? textColor : '#c9d7ee';
            ctx.textAlign = 'center';
            ctx.fillText(k2 === 0 ? 'x' : 'y', x2 + cw2 / 2, y1 + cellH / 2);
            ctx.textAlign = 'left';
          }
          for (var i3 = 0; i3 < colCells; i3++) {
            var v4 = Math.floor(i3 / 3);
            var k3 = i3 % 3;
            var sel3 = v4 === packVertex;
            var x3 = x0 + i3 * (cw3 + gap);
            ctx.fillStyle = sel3 ? colColor : dimCol;
            T.roundRect(ctx, x3, y2, cw3, cellH, 4);
            ctx.fill();
            if (sel3) {
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.5;
              T.roundRect(ctx, x3, y2, cw3, cellH, 4);
              ctx.stroke();
            }
            ctx.fillStyle = sel3 ? textColor : '#c9d7ee';
            ctx.textAlign = 'center';
            ctx.fillText(k3 === 0 ? 'r' : k3 === 1 ? 'g' : 'b', x3 + cw3 / 2, y2 + cellH / 2);
            ctx.textAlign = 'left';
          }
          ctx.fillStyle = '#dbe8ff';
          ctx.textAlign = 'center';
          ctx.fillText('a_pos stride = 8 B', x0 + availW / 2, y1 - 14);
          ctx.fillText('a_color stride = 12 B', x0 + availW / 2, y2 - 14);
          ctx.textAlign = 'left';
          ctx.fillStyle = '#4cc9f0';
          ctx.fillText('a_pos: offset 0, 2 floats', x0, h - 28);
          ctx.fillStyle = '#ffb703';
          ctx.fillText('a_color: offset 0, 3 floats', x0 + availW * 0.5, h - 28);
        }
        renderPackReadout();
      }, { animate: false });

      T.controls(packControlsEl, [
        {
          type: 'slider', name: 'vertex', label: '顶点索引', min: 0, max: 3, step: 1, value: 0,
          format: function (v) { return '#' + Math.round(v); },
          onInput: function (v) { packVertex = Math.round(v); if (packView) packView.redraw(); },
        },
        {
          type: 'toggle', name: 'interleaved', label: '交错 interleaved', value: true,
          onInput: function (v) { packInterleaved = v; if (packView) packView.redraw(); },
        },
      ]);
      if (packView) packView.redraw();

      // ---------------------------------------------------------------------
      // Demo B: grouping-key explorer
      // ---------------------------------------------------------------------
      var keyTableEl = root.querySelector('#ch06-key-table');
      var keyGroupsEl = root.querySelector('#ch06-key-groups');
      var keyBitsEl = root.querySelector('#ch06-key-bits');
      var keyReadout = root.querySelector('#ch06-key-readout');

      function blendSelect(i, val) {
        var opts = [['normal', 'normal'], ['additive', 'additive'], ['multiply', 'multiply'], ['screen', 'screen']];
        return '<select data-idx="' + i + '" data-field="blend" style="background:#0b1222;color:#c9d7ee;border:1px solid var(--border);border-radius:6px;padding:3px 6px;font-size:12px">' +
          opts.map(function (o) {
            return '<option value="' + o[0] + '"' + (o[0] === val ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') +
          '</select>';
      }

      function textureSelect(i, val) {
        var opts = [['none', '无'], ['A', '纹理 A'], ['B', '纹理 B']];
        return '<select data-idx="' + i + '" data-field="texture" style="background:#0b1222;color:#c9d7ee;border:1px solid var(--border);border-radius:6px;padding:3px 6px;font-size:12px">' +
          opts.map(function (o) {
            return '<option value="' + o[0] + '"' + (o[0] === val ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') +
          '</select>';
      }

      function cutoffSelect(i, val) {
        var opts = [['0', '0（关闭）'], ['0.5', '0.5']];
        return '<select data-idx="' + i + '" data-field="cutoff" style="background:#0b1222;color:#c9d7ee;border:1px solid var(--border);border-radius:6px;padding:3px 6px;font-size:12px">' +
          opts.map(function (o) {
            return '<option value="' + o[0] + '"' + (parseFloat(o[0]) === val ? ' selected' : '') + '>' + o[1] + '</option>';
          }).join('') +
          '</select>';
      }

      function checkbox(i, field, checked) {
        return '<label style="display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;cursor:pointer">' +
          '<input type="checkbox" data-idx="' + i + '" data-field="' + field + '"' + (checked ? ' checked' : '') + ' style="accent-color:var(--accent);width:18px;height:18px;cursor:pointer">' +
          '</label>';
      }

      function renderKeyTable() {
        var rows = KEY_SHAPES.map(function (s, i) {
          return (
            '<tr data-row="' + i + '" style="border-top:1px solid var(--border)">' +
            '<td style="padding:7px 8px;white-space:nowrap"><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:' + s.color + ';margin-right:6px"></span>' + s.name + '</td>' +
            '<td style="padding:7px 8px">' + blendSelect(i, s.blend) + '</td>' +
            '<td style="padding:7px 8px">' + textureSelect(i, s.texture) + '</td>' +
            '<td style="padding:7px 8px;text-align:center">' + checkbox(i, 'depthWrite', s.depthWrite) + '</td>' +
            '<td style="padding:7px 8px;text-align:center">' + checkbox(i, 'fog', s.fog) + '</td>' +
            '<td style="padding:7px 8px">' + cutoffSelect(i, s.cutoff) + '</td>' +
            '<td style="padding:7px 8px;font-family:var(--mono);color:var(--accent)" data-key-cell="' + i + '"></td>' +
            '<td style="padding:7px 8px" data-group-cell="' + i + '"></td>' +
            '</tr>'
          );
        }).join('');
        keyTableEl.innerHTML =
          '<div style="overflow-x:auto;-webkit-overflow-scrolling:touch">' +
          '<table style="width:100%;border-collapse:collapse;font-size:12.5px;color:#c9d7ee">' +
          '<thead><tr style="color:var(--dim);text-align:left">' +
          '<th style="padding:6px 8px;font-weight:500">形状</th>' +
          '<th style="padding:6px 8px;font-weight:500">混合模式</th>' +
          '<th style="padding:6px 8px;font-weight:500">纹理</th>' +
          '<th style="padding:6px 8px;font-weight:500">depthWrite</th>' +
          '<th style="padding:6px 8px;font-weight:500">fog</th>' +
          '<th style="padding:6px 8px;font-weight:500">alphaCutoff</th>' +
          '<th style="padding:6px 8px;font-weight:500">mergedGroupKey</th>' +
          '<th style="padding:6px 8px;font-weight:500">分组</th>' +
          '</tr></thead><tbody>' + rows + '</tbody></table></div>';
      }

      function bitLayoutHtml() {
        var segs = [
          { bits: '0-1', label: 'blend', color: '#4cc9f0' },
          { bits: '2', label: 'texture', color: '#7c5cff' },
          { bits: '3', label: 'premultiplied', color: '#7c5cff' },
          { bits: '4', label: 'skipTonemap', color: '#7c5cff' },
          { bits: '5', label: 'depthWrite=false', color: '#ffb703' },
          { bits: '6', label: 'normals', color: '#7c5cff' },
          { bits: '7', label: 'sealed', color: '#7c5cff' },
          { bits: '8-15', label: 'alphaCutoff', color: '#3ddc97' },
          { bits: '16', label: 'fog=false', color: '#ffb703' },
          { bits: '17-24', label: 'speckle', color: '#f472b6' },
          { bits: '25', label: 'packedColor', color: '#ff6b6b' },
        ];
        return '<div style="font-size:11.5px;color:var(--dim);margin-bottom:6px">mergedGroupKey 位布局（32 位整数，每个标志位对应一个 shader uniform 或 GL 状态）</div>' +
          '<div style="display:flex;flex-wrap:wrap;gap:5px">' +
          segs.map(function (s) {
            return '<div style="padding:4px 7px;border-radius:6px;border:1px solid ' + hexAlpha(s.color, 0.35) + ';background:' + hexAlpha(s.color, 0.08) + ';font-family:var(--mono);font-size:10.5px;color:#c9d7ee">' +
              '<span style="color:' + s.color + '">bit ' + s.bits + '</span> · ' + s.label + '</div>';
          }).join('') +
          '</div>';
      }

      function refreshKeyExplorer() {
        var groups = computeGroups(KEY_SHAPES);
        var groupOf = [];
        groups.forEach(function (g, gi) {
          for (var i = g.start; i < g.end; i++) groupOf[i] = gi;
        });

        KEY_SHAPES.forEach(function (s, i) {
          var key = keyOfShape(s);
          var keyCell = keyTableEl.querySelector('[data-key-cell="' + i + '"]');
          if (keyCell) keyCell.textContent = hex4(key);
          var groupCell = keyTableEl.querySelector('[data-group-cell="' + i + '"]');
          if (groupCell) {
            var gi = groupOf[i];
            var col = GROUP_COLORS[gi % GROUP_COLORS.length];
            groupCell.innerHTML = '<span class="pill" style="background:' + hexAlpha(col, 0.16) + ';border-color:' + hexAlpha(col, 0.5) + ';color:' + col + '">Draw #' + (gi + 1) + '</span>';
          }
        });

        var groupsHtml = groups.map(function (g, gi) {
          var col = GROUP_COLORS[gi % GROUP_COLORS.length];
          var items = '';
          for (var i = g.start; i < g.end; i++) {
            var s = KEY_SHAPES[i];
            items += '<div style="display:flex;flex-direction:column;align-items:center;gap:4px;min-width:44px">' +
              '<div style="width:34px;height:34px;border-radius:8px;background:' + s.color + ';box-shadow:0 0 0 1px rgba(255,255,255,0.12) inset"></div>' +
              '<span style="font-size:10.5px;color:var(--dim)">' + s.name.replace('形状 ', '#') + '</span>' +
              '</div>';
          }
          var texNote = g.textures.length > 1 ? ' · ' + g.textures.length + ' 张纹理' : '';
          return '<div class="ch06-group" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 10px;border:1px solid ' + hexAlpha(col, 0.55) + ';border-radius:10px;background:' + hexAlpha(col, 0.07) + '">' +
            '<div style="font-family:var(--mono);font-size:11px;color:' + col + ';white-space:nowrap">Draw #' + (gi + 1) + '<br><span style="color:var(--dim)">' + (g.end - g.start) + ' 个形状' + texNote + '</span></div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' + items + '</div>' +
            '</div>';
        }).join('');
        keyGroupsEl.innerHTML = '<div style="font-size:11.5px;color:var(--dim);margin-bottom:6px">连续同键的形状合并成一次 draw call（顺序不能乱，否则会破坏画家算法）</div>' +
          '<div style="display:flex;gap:10px;flex-wrap:wrap">' + groupsHtml + '</div>';

        var breakdown = KEY_SHAPES.map(function (s) {
          var key = keyOfShape(s);
          var chips = [];
          if (s.blend !== 'normal') chips.push('blend=' + s.blend + ' (bit 0-1)');
          if (s.texture !== 'none') chips.push('texture (bit 2)');
          if (s.depthWrite === false) chips.push('depthWrite=false (bit 5)');
          if (s.cutoff > 0) chips.push('cutoff=' + Math.round(s.cutoff * 255) + ' (bit 8-15)');
          if (s.fog === false) chips.push('fog=false (bit 16)');
          var chipHtml = chips.length
            ? chips.map(function (c) { return '<span class="pill" style="margin-right:4px">' + c + '</span>'; }).join('')
            : '<span style="color:var(--dim)">key = 0（所有标志位都是默认值）</span>';
          return '<div style="display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;padding:3px 0">' +
            '<span style="font-family:var(--mono);font-size:11.5px;color:var(--accent);min-width:64px">' + hex4(key) + '</span>' +
            '<span style="font-size:11.5px;color:var(--dim);min-width:48px">' + s.name.replace('形状 ', '#') + '</span>' +
            chipHtml + '</div>';
        }).join('');
        keyBitsEl.innerHTML = bitLayoutHtml() + '<div style="margin-top:10px">' + breakdown + '</div>';

        var merged = KEY_SHAPES.length - groups.length;
        keyReadout.innerHTML =
          '<span class="kv"><span class="k">draw calls</span><span class="v ' + (groups.length <= 2 ? 'good' : groups.length <= 4 ? 'warn' : 'bad') + '">' + groups.length + ' / ' + KEY_SHAPES.length + '</span></span>' +
          '<span class="kv"><span class="k">分组数</span><span class="v">' + groups.length + '</span></span>' +
          '<span class="kv"><span class="k">合并掉的 draw call</span><span class="v good">' + merged + '</span></span>' +
          '<span class="kv"><span class="k">WebGL2 多纹理上限</span><span class="v">4 张 / draw</span></span>';
      }

      keyTableEl.addEventListener('change', function (e) {
        var el = e.target;
        if (!el || !el.getAttribute) return;
        var idx = parseInt(el.getAttribute('data-idx'), 10);
        var field = el.getAttribute('data-field');
        if (isNaN(idx) || !field) return;
        var s = KEY_SHAPES[idx];
        if (field === 'blend' || field === 'texture') s[field] = el.value;
        else if (field === 'cutoff') s.cutoff = parseFloat(el.value);
        else if (field === 'depthWrite' || field === 'fog') s[field] = el.checked;
        refreshKeyExplorer();
      });

      renderKeyTable();
      refreshKeyExplorer();

      // ---------------------------------------------------------------------
      // Demo C: batch merge animation (Canvas2D)
      // ---------------------------------------------------------------------
      var mergeCanvas = root.querySelector('#ch06-merge-canvas');
      var mergeControlsEl = root.querySelector('#ch06-merge-controls');
      var mergeReadout = root.querySelector('#ch06-merge-readout');
      var mergeInfo = root.querySelector('#ch06-merge-info');
      var mergeCount = 12;
      var mergeStrategy = 'contiguous';
      var mergeAuto = true;
      var mergeSpeed = 1;
      var mergeProgress = 0;
      var mergeHold = 0;
      var mergeControls = null;

      var MERGE_KEYS = [0, 0, 1, 0, 2, 1, 1, 3, 0, 2, 2, 1, 3, 0, 1, 2];
      var MERGE_COLORS = ['#4cc9f0', '#7c5cff', '#ffb703', '#3ddc97'];

      function mergeShapes() {
        var arr = [];
        for (var i = 0; i < mergeCount; i++) {
          var key = MERGE_KEYS[i % MERGE_KEYS.length];
          arr.push({ index: i, key: key, color: MERGE_COLORS[key] });
        }
        return arr;
      }

      function mergeGroups(shapes, strategy) {
        if (strategy === 'none') {
          return shapes.map(function (s, i) { return { indices: [i], key: s.key }; });
        }
        var order = shapes.map(function (s, i) { return i; });
        if (strategy === 'sorted') {
          order.sort(function (a, b) {
            return shapes[a].key - shapes[b].key || a - b;
          });
        }
        var groups = [];
        var cur = null;
        for (var k = 0; k < order.length; k++) {
          var idx = order[k];
          var key = shapes[idx].key;
          if (!cur || cur.key !== key) {
            cur = { indices: [], key: key };
            groups.push(cur);
          }
          cur.indices.push(idx);
        }
        return groups;
      }

      function mergeLayout(shapes, groups, w, h, merged) {
        var pad = 18;
        var n = shapes.length;
        var gCount = groups.length;
        var gap = 4;
        var groupGap = merged && gCount > 1 && mergeStrategy !== 'none' ? 12 : 0;
        var avail = Math.max(40, w - pad * 2);
        var size = (avail - (n - 1) * gap - (gCount - 1) * groupGap) / n;
        if (size < 8) {
          gap = 2;
          groupGap = merged && gCount > 1 && mergeStrategy !== 'none' ? 6 : 0;
          size = (avail - (n - 1) * gap - (gCount - 1) * groupGap) / n;
        }
        size = Math.max(4, Math.min(34, size));
        var total = n * size + (n - 1) * gap + (gCount - 1) * groupGap;
        var x = (w - total) / 2;
        var y = h / 2 - size / 2;
        var pos = {};
        var boxes = [];
        for (var g = 0; g < groups.length; g++) {
          var grp = groups[g];
          var bx = x;
          for (var j = 0; j < grp.indices.length; j++) {
            var idx = grp.indices[j];
            pos[idx] = { x: x, y: y, size: size };
            x += size + gap;
          }
          var bw = x - gap - bx;
          boxes.push({ x: bx, y: y, w: bw, h: size, count: grp.indices.length, key: grp.key, group: g });
          x += groupGap;
        }
        return { pos: pos, boxes: boxes, size: size };
      }

      function renderMergeReadout() {
        var shapes = mergeShapes();
        var groups = mergeGroups(shapes, mergeStrategy);
        var before = shapes.length;
        var after = groups.length;
        var saved = before - after;
        var pct = before > 0 ? Math.round((saved / before) * 100) : 0;
        mergeReadout.innerHTML =
          '<span class="kv"><span class="k">形状数</span><span class="v">' + before + '</span></span>' +
          '<span class="kv"><span class="k">策略</span><span class="v ' + (mergeStrategy === 'none' ? 'warn' : 'good') + '">' + (mergeStrategy === 'none' ? '逐个绘制' : mergeStrategy === 'sorted' ? '排序后合并' : '连续同键合并') + '</span></span>' +
          '<span class="kv"><span class="k">原始 draw call</span><span class="v">' + before + '</span></span>' +
          '<span class="kv"><span class="k">合并后 draw call</span><span class="v ' + (after <= 2 ? 'good' : after <= 5 ? 'warn' : 'bad') + '">' + after + '</span></span>' +
          '<span class="kv"><span class="k">减少</span><span class="v good">' + saved + '（' + pct + '%）</span></span>' +
          '<span class="kv"><span class="k">分组数</span><span class="v">' + groups.length + '</span></span>';
        mergeInfo.textContent = after + ' 次 draw call · ' + before + ' 个形状';
      }

      function drawMerge(ctx, w, h, time, dt) {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var shapes = mergeShapes();
        var targetGroups = mergeGroups(shapes, mergeStrategy);
        var startGroups = shapes.map(function (s, i) { return { indices: [i], key: s.key }; });
        var startLayout = mergeLayout(shapes, startGroups, w, h, false);
        var targetLayout = mergeLayout(shapes, targetGroups, w, h, true);

        if (mergeAuto) {
          if (mergeProgress < 1) {
            mergeProgress = Math.min(1, mergeProgress + dt * mergeSpeed * 0.7);
          } else {
            mergeHold += dt;
            if (mergeHold > 1.4) {
              mergeProgress = 0;
              mergeHold = 0;
            }
          }
        }
        var t = mergeAuto ? mergeProgress : 1;
        var ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

        if (mergeStrategy !== 'none') {
          ctx.save();
          ctx.globalAlpha = 0.2 + 0.8 * ease;
          for (var b = 0; b < targetLayout.boxes.length; b++) {
            var box = targetLayout.boxes[b];
            var col = MERGE_COLORS[box.key % MERGE_COLORS.length];
            var multi = box.count > 1;
            ctx.strokeStyle = multi ? col : 'rgba(143,163,196,0.35)';
            ctx.lineWidth = multi ? 1.6 : 1;
            ctx.setLineDash(multi ? [] : [3, 3]);
            T.roundRect(ctx, box.x - 4, box.y - 4, box.w + 8, box.h + 8, 6);
            ctx.stroke();
            if (multi) {
              ctx.fillStyle = col;
              ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText('Draw #' + (box.group + 1) + ' · ' + box.count + ' 个', box.x + box.w / 2, box.y - 8);
            }
          }
          ctx.restore();
        }

        for (var i = 0; i < shapes.length; i++) {
          var s = shapes[i];
          var p0 = startLayout.pos[i];
          var p1 = targetLayout.pos[i];
          var x = T.lerp(p0.x, p1.x, ease);
          var y = T.lerp(p0.y, p1.y, ease);
          var sz = T.lerp(p0.size, p1.size, ease);
          ctx.fillStyle = s.color;
          T.roundRect(ctx, x, y, sz, sz, Math.min(5, sz * 0.25));
          ctx.fill();
          ctx.strokeStyle = 'rgba(6,10,20,0.6)';
          ctx.lineWidth = 1;
          ctx.stroke();
          if (sz >= 14) {
            ctx.fillStyle = '#06101f';
            ctx.font = '600 ' + Math.min(11, sz * 0.5) + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(s.index + 1), x + sz / 2, y + sz / 2);
          }
        }

        var drawCalls = targetGroups.length;
        ctx.fillStyle = '#dbe8ff';
        ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('draw calls: ' + drawCalls + ' / ' + shapes.length, 14, 12);
        ctx.fillStyle = '#8fa3c4';
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        var stratLabel = mergeStrategy === 'none' ? '逐个绘制（不合并）' : mergeStrategy === 'sorted' ? '按 key 排序后合并' : '连续同键合并';
        ctx.fillText(stratLabel + ' · 进度 ' + Math.round(ease * 100) + '%', 14, 30);
      }

      T.canvas2d(mergeCanvas, drawMerge, { animate: true });

      mergeControls = T.controls(mergeControlsEl, [
        {
          type: 'select', name: 'strategy', label: '分组策略', value: mergeStrategy,
          options: [
            { value: 'none', label: '逐个绘制（不合并）' },
            { value: 'contiguous', label: '连续同键合并（gfx 的做法）' },
            { value: 'sorted', label: '按 key 排序后合并（会改顺序）' },
          ],
          onInput: function (v) {
            mergeStrategy = v;
            mergeProgress = 0;
            mergeHold = 0;
            renderMergeReadout();
          },
        },
        {
          type: 'slider', name: 'count', label: '形状数量', min: 6, max: 16, step: 1, value: mergeCount,
          format: function (v) { return v + ' 个'; },
          onInput: function (v) {
            mergeCount = Math.round(v);
            mergeProgress = 0;
            mergeHold = 0;
            renderMergeReadout();
          },
        },
        {
          type: 'toggle', name: 'auto', label: '自动循环播放', value: mergeAuto,
          onInput: function (v) {
            mergeAuto = v;
            if (v) { mergeProgress = 0; mergeHold = 0; }
          },
        },
        {
          type: 'slider', name: 'speed', label: '动画速度', min: 0.5, max: 2, step: 0.1, value: mergeSpeed,
          format: function (v) { return T.fmt(v, 1) + '×'; },
          onInput: function (v) { mergeSpeed = v; },
        },
        {
          type: 'button', name: 'replay', label: '重播动画',
          onClick: function () {
            mergeProgress = 0;
            mergeHold = 0;
            if (!mergeAuto) {
              mergeAuto = true;
              if (mergeControls) mergeControls.set('auto', true);
            }
          },
        },
      ]);
      renderMergeReadout();
    },
  });
})();
