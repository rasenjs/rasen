/**
 * Chapter 02 — Coordinate spaces and matrices: world, clip, NDC and screen.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  // ---- real gfx source excerpts ----
  var CAMERA_EXCERPT = [
    'export function computeCameraMatrix(',
    '  config: CameraConfig | undefined,',
    '  canvasWidth: number,',
    '  canvasHeight: number',
    '): { projection: Mat4x4f; view: Mat4x4f } {',
    '  const type = cameraType(config)',
    '',
    '  if (type === \'2d\') {',
    '    const x = config?.x ?? 0',
    '    const y = config?.y ?? 0',
    '    const zoom = config?.zoom ?? 1',
    '',
    '    const halfW = canvasWidth / (2 * zoom)',
    '    const halfH = canvasHeight / (2 * zoom)',
    '    const projection = Mat4x4f.ortho(',
    '      x - halfW, x + halfW,',
    '      y - halfH, y + halfH,',
    '      -1000, 1000',
    '    )',
    '    const view = Mat4x4f.identity()',
    '    return { projection, view }',
    '  }',
    '  // ...',
  ].join('\n');

  var LOCAL_MATRIX_EXCERPT = [
    'export function localMatrix(transform: {',
    '  tx?: number',
    '  ty?: number',
    '  tz?: number',
    '  rotationX?: number',
    '  rotationY?: number',
    '  rotationZ?: number',
    '  scaleX?: number',
    '  scaleY?: number',
    '  scaleZ?: number',
    '}): Mat4x4f {',
    '  // ...',
    '  // T · Rx · Ry · Rz · S, evaluated in closed form.',
    '  // ...',
    '  // Column-major storage: scale the columns, then drop the translation in.',
    '  return new Mat4x4f([',
    '    r00 * sx, r10 * sx, r20 * sx, 0,',
    '    r01 * sy, r11 * sy, r21 * sy, 0,',
    '    r02 * sz, r12 * sz, r22 * sz, 0,',
    '    tx, ty, tz, 1,',
    '  ])',
    '}',
  ].join('\n');

  var ORTHO_EXCERPT = [
    'static ortho(',
    '  left: number,',
    '  right: number,',
    '  bottom: number,',
    '  top: number,',
    '  near: number,',
    '  far: number',
    '): Mat4x4f {',
    '  return new Mat4x4f([',
    '    2 / (right - left), 0, 0, 0,',
    '    0, 2 / (top - bottom), 0, 0,',
    '    0, 0, -2 / (far - near), 0,',
    '    -(right + left) / (right - left), -(top + bottom) / (top - bottom), -(far + near) / (far - near), 1',
    '  ])',
    '}',
  ].join('\n');

  // ---- shared Canvas2D helpers ----
  function drawGridLines(ctx, xLines, yLines, toScreen, opts) {
    ctx.save();
    ctx.lineWidth = 1;
    for (var i = 0; i < xLines.length; i++) {
      var x = xLines[i];
      var p1 = toScreen(x, opts.yMin);
      var p2 = toScreen(x, opts.yMax);
      ctx.strokeStyle = x === 0 ? opts.axisColor : opts.gridColor;
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.stroke();
    }
    for (var j = 0; j < yLines.length; j++) {
      var y = yLines[j];
      var q1 = toScreen(opts.xMin, y);
      var q2 = toScreen(opts.xMax, y);
      ctx.strokeStyle = y === 0 ? opts.axisColor : opts.gridColor;
      ctx.beginPath();
      ctx.moveTo(q1[0], q1[1]);
      ctx.lineTo(q2[0], q2[1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawBadge(ctx, text) {
    ctx.save();
    ctx.font = '600 12px ui-monospace, Menlo, monospace';
    var tw = ctx.measureText(text).width;
    T.roundRect(ctx, 12, 12, tw + 20, 26, 8);
    ctx.fillStyle = 'rgba(10,16,32,0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(76,201,240,0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#4cc9f0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 22, 25);
    ctx.restore();
  }

  function drawMarker(ctx, p, color, label) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = '#060a14';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p[0], p[1], 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e8eefb';
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(label, p[0] + 8, p[1] - 6);
    ctx.restore();
  }

  function drawShape(ctx, pts, toScreen, color, width, dashed) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.beginPath();
    var p0 = toScreen(pts[0]);
    ctx.moveTo(p0[0], p0[1]);
    for (var i = 1; i < pts.length; i++) {
      var pi = toScreen(pts[i]);
      ctx.lineTo(pi[0], pi[1]);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  // ---- world rect for the transform-order demo ----
  var WORLD2 = { left: -200, right: 200, bottom: -120, top: 120 };
  var SHAPE = [[0, 0], [80, 0], [80, 50], [0, 50]];

  T.registerChapter({
    id: 'coords',
    num: '04',
    group: '基础',
    title: '坐标系与矩阵：世界、裁剪、NDC 与屏幕',
    subtitle: '为什么一个 (x, y) 最后会出现在屏幕的某个像素上？答案是一串 4×4 矩阵乘法。',

    render: function () {
      return (
        '<style>' +
        '@media (max-width: 640px) {' +
        '  #ch02-spaces-diagram svg, #ch02-ortho-diagram svg, #ch02-matrix-layout-diagram svg { min-width: 760px; }' +
        '}' +
        '</style>' +
        '<div class="prose">' +
        '<h3>一个点要经过哪些空间？</h3>' +
        '<p>你在代码里写下的 <code>(x, y)</code> 通常只是<strong>局部坐标</strong>。要让它出现在屏幕的某个像素上，GPU 会依次把它送进几个坐标系：</p>' +
        '<ol>' +
        '<li><strong>局部空间（local）</strong>：物体自己的坐标，例如一个矩形从 <code>(0, 0)</code> 到 <code>(w, h)</code>。乘上模型矩阵（平移 · 旋转 · 缩放）后进入世界空间。</li>' +
        '<li><strong>世界空间（world）</strong>：场景里所有物体共用的坐标系。乘上视图矩阵（相机）后进入视图空间；2D 相机的视图矩阵是单位矩阵。</li>' +
        '<li><strong>裁剪空间（clip）</strong>：乘上投影矩阵后得到的位置，也就是顶点着色器写入 <code>gl_Position</code> 的值。GPU 会在这里做裁剪：<code>x, y ∈ [-w, w]</code> 之外的部分被切掉（z 的裁剪范围随 API：OpenGL 为 <code>[-w, w]</code>，WebGPU 为 <code>[0, w]</code>）。</li>' +
        '<li><strong>NDC（归一化设备坐标）</strong>：把裁剪坐标的 <code>x, y, z</code> 都除以 <code>w</code>（透视除法），得到 <code>x, y ∈ [-1, 1]</code>。z 的范围取决于 API：WebGL/OpenGL 是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>。正交投影的 <code>w</code> 恒为 1，所以裁剪空间和 NDC 只差一个 z 映射。</li>' +
        '<li><strong>屏幕空间（screen）</strong>：视口变换把 NDC 映射到像素坐标。注意 y 要翻转：NDC 的 y 向上，屏幕的 y 向下。</li>' +
        '</ol>' +
        '<div class="diagram" id="ch02-spaces-diagram">' +
        '<svg viewBox="0 0 940 200" width="940" height="200" role="img" aria-label="坐标空间与矩阵示意图">' +
        '<defs><marker id="ch02-spaces-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#ffb703"/></marker></defs>' +
        '<g font-family="ui-monospace, Menlo, monospace" font-size="11">' +
        '<rect x="10" y="70" width="120" height="64" rx="9" fill="rgba(19,32,60,0.85)" stroke="#4cc9f0"/>' +
        '<text x="70" y="98" text-anchor="middle" fill="#cfe0fb">局部</text>' +
        '<text x="70" y="116" text-anchor="middle" fill="#93a4c3" font-size="10">local</text>' +
        '<rect x="170" y="70" width="120" height="64" rx="9" fill="rgba(19,32,60,0.85)" stroke="#7c5cff"/>' +
        '<text x="230" y="98" text-anchor="middle" fill="#cfe0fb">世界</text>' +
        '<text x="230" y="116" text-anchor="middle" fill="#93a4c3" font-size="10">world</text>' +
        '<rect x="330" y="70" width="120" height="64" rx="9" fill="rgba(19,32,60,0.85)" stroke="#ffb703"/>' +
        '<text x="390" y="98" text-anchor="middle" fill="#cfe0fb">视图</text>' +
        '<text x="390" y="116" text-anchor="middle" fill="#93a4c3" font-size="10">view</text>' +
        '<rect x="490" y="70" width="120" height="64" rx="9" fill="rgba(19,32,60,0.85)" stroke="#f472b6"/>' +
        '<text x="550" y="98" text-anchor="middle" fill="#cfe0fb">裁剪</text>' +
        '<text x="550" y="116" text-anchor="middle" fill="#93a4c3" font-size="10">clip</text>' +
        '<rect x="650" y="70" width="120" height="64" rx="9" fill="rgba(19,32,60,0.85)" stroke="#3ddc97"/>' +
        '<text x="710" y="98" text-anchor="middle" fill="#cfe0fb">NDC</text>' +
        '<text x="710" y="116" text-anchor="middle" fill="#93a4c3" font-size="10">[-1, 1]</text>' +
        '<rect x="810" y="70" width="120" height="64" rx="9" fill="rgba(19,32,60,0.85)" stroke="#4cc9f0"/>' +
        '<text x="870" y="98" text-anchor="middle" fill="#cfe0fb">屏幕</text>' +
        '<text x="870" y="116" text-anchor="middle" fill="#93a4c3" font-size="10">pixels</text>' +
        '<g stroke="#ffb703" stroke-width="1.5" marker-end="url(#ch02-spaces-arrow)">' +
        '<line x1="130" y1="102" x2="168" y2="102"/>' +
        '<line x1="290" y1="102" x2="328" y2="102"/>' +
        '<line x1="450" y1="102" x2="488" y2="102"/>' +
        '<line x1="610" y1="102" x2="648" y2="102"/>' +
        '<line x1="770" y1="102" x2="808" y2="102"/>' +
        '</g>' +
        '<g fill="#ffb703" font-size="9" text-anchor="middle">' +
        '<text x="149" y="52">模型</text><text x="149" y="64">T·R·S</text>' +
        '<text x="309" y="52">视图</text><text x="309" y="64">相机</text>' +
        '<text x="469" y="52">投影</text><text x="469" y="64">ortho</text>' +
        '<text x="629" y="58">÷ w</text>' +
        '<text x="789" y="52">视口</text><text x="789" y="64">y 翻转</text>' +
        '</g>' +
        '<text x="470" y="170" text-anchor="middle" fill="#93a4c3" font-size="11">p_clip = P · V · M · p_local</text>' +
        '<text x="470" y="188" text-anchor="middle" fill="#6b7c9c" font-size="9">列向量约定：右边的矩阵先作用</text>' +
        '</g>' +
        '</svg>' +
        '<div class="diagram-caption">图 2-1 · 坐标空间链：局部 → 世界 → 视图 → 裁剪 → NDC → 屏幕</div>' +
        '</div>' +
        '<div class="formula">' +
        'x<sub>screen</sub> = (x<sub>ndc</sub> · 0.5 + 0.5) · W<br>' +
        'y<sub>screen</sub> = (1 - (y<sub>ndc</sub> · 0.5 + 0.5)) · H' +
        '</div>' +
        '<p>矩阵在 WebGL/OpenGL 和 WGSL 中默认按<strong>列主序</strong>存储（DirectX/HLSL 等常用行主序，本文以列主序为准）：前 4 个浮点数是第 0 列，接着是第 1、2、3 列。平移量放在最后一列，也就是 <code>m[12]</code>、<code>m[13]</code>、<code>m[14]</code>（<code>m[15]</code> 是 1）。用行主序的方式看，它出现在前三行的最后一列。本章的矩阵面板会高亮这两个平移项。</p>' +
        '<div class="diagram" id="ch02-matrix-layout-diagram">' +
        '<svg viewBox="0 0 900 180" width="900" height="180" role="img" aria-label="列主序矩阵内存布局示意图">' +
        '<g font-family="ui-monospace, Menlo, monospace" font-size="10">' +
        '<text x="126" y="38" text-anchor="middle" fill="#93a4c3">列 0</text>' +
        '<text x="318" y="38" text-anchor="middle" fill="#93a4c3">列 1</text>' +
        '<text x="510" y="38" text-anchor="middle" fill="#93a4c3">列 2</text>' +
        '<text x="702" y="38" text-anchor="middle" fill="#93a4c3">列 3</text>' +
        '<rect x="30" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="54" y="78" text-anchor="middle" fill="#cfe0fb">m[0]</text>' +
        '<rect x="78" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="102" y="78" text-anchor="middle" fill="#cfe0fb">m[1]</text>' +
        '<rect x="126" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="150" y="78" text-anchor="middle" fill="#cfe0fb">m[2]</text>' +
        '<rect x="174" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="198" y="78" text-anchor="middle" fill="#cfe0fb">m[3]</text>' +
        '<rect x="222" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="246" y="78" text-anchor="middle" fill="#cfe0fb">m[4]</text>' +
        '<rect x="270" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="294" y="78" text-anchor="middle" fill="#cfe0fb">m[5]</text>' +
        '<rect x="318" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="342" y="78" text-anchor="middle" fill="#cfe0fb">m[6]</text>' +
        '<rect x="366" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="390" y="78" text-anchor="middle" fill="#cfe0fb">m[7]</text>' +
        '<rect x="414" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="438" y="78" text-anchor="middle" fill="#cfe0fb">m[8]</text>' +
        '<rect x="462" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="486" y="78" text-anchor="middle" fill="#cfe0fb">m[9]</text>' +
        '<rect x="510" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="534" y="78" text-anchor="middle" fill="#cfe0fb">m[10]</text>' +
        '<rect x="558" y="50" width="48" height="48" fill="rgba(19,32,60,0.85)" stroke="#2a3f6b"/><text x="582" y="78" text-anchor="middle" fill="#cfe0fb">m[11]</text>' +
        '<rect x="606" y="50" width="48" height="48" fill="rgba(255,183,3,0.18)" stroke="#ffb703"/><text x="630" y="78" text-anchor="middle" fill="#ffb703">m[12]</text>' +
        '<rect x="654" y="50" width="48" height="48" fill="rgba(255,183,3,0.18)" stroke="#ffb703"/><text x="678" y="78" text-anchor="middle" fill="#ffb703">m[13]</text>' +
        '<rect x="702" y="50" width="48" height="48" fill="rgba(255,183,3,0.18)" stroke="#ffb703"/><text x="726" y="78" text-anchor="middle" fill="#ffb703">m[14]</text>' +
        '<rect x="750" y="50" width="48" height="48" fill="rgba(61,220,151,0.15)" stroke="#3ddc97"/><text x="774" y="78" text-anchor="middle" fill="#3ddc97">m[15]</text>' +
        '<text x="630" y="118" text-anchor="middle" fill="#ffb703" font-size="9">平移 x</text>' +
        '<text x="678" y="118" text-anchor="middle" fill="#ffb703" font-size="9">平移 y</text>' +
        '<text x="726" y="118" text-anchor="middle" fill="#ffb703" font-size="9">平移 z</text>' +
        '<text x="774" y="118" text-anchor="middle" fill="#3ddc97" font-size="9">1</text>' +
        '<text x="450" y="150" text-anchor="middle" fill="#93a4c3" font-size="10">内存顺序：列 0 的 4 个浮点数 → 列 1 → 列 2 → 列 3；平移量在最后一列 m[12..14]。</text>' +
        '</g>' +
        '</svg>' +
        '<div class="diagram-caption">图 2-2 · 列主序存储：16 个浮点数按列排列，平移量位于 m[12..14]</div>' +
        '</div>' +
        '<p>gfx 的 GL 后端使用 WebGL/OpenGL 的 NDC z <code>[-1, 1]</code> 约定；WebGPU 后端的主相机路径同样复用 <code>computeCameraMatrix</code> 的 OpenGL 风格投影矩阵，辅助通道（如平面反射预通道 <code>renderMaterialDrawsTo</code>）则通过 <code>toWebGpuClipProjection</code>（<code>packages/gfx/src/renderer/gpu/index.ts</code>）把裁剪空间 z 重映射到 WebGPU 的 <code>[0, 1]</code>（<code>z′ = 0.5·z + 0.5·w</code>）。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>gfx 的 2D 相机实现：原点在中心，y 向上</h3>' +
        '<p>先说明标准：2D 坐标系没有唯一的“标准原点”。Canvas 2D、DOM、CSS 和大多数 UI 坐标系都以<strong>左上角</strong>为原点、y 向下；OpenGL 的 NDC 则是 y 向上。gfx 的实现选择了<strong>中心原点 + y 向上</strong>，这样 2D 和 3D 可以共用同一套世界坐标约定（3D 中 y 向上）。这是 gfx 的设计选择，不是 2D 的通用规则。</p>' +
        '<p>具体来说，gfx 的 2D 相机由 <code>computeCameraMatrix</code> 计算：<code>halfW = W / (2 * zoom)</code>、<code>halfH = H / (2 * zoom)</code>，然后调用 <code>ortho(x - halfW, x + halfW, y - halfH, y + halfH, -1000, 1000)</code>。这意味着：</p>' +
        '<ul>' +
        '<li><code>(x, y)</code> 是<strong>屏幕中心对应的世界坐标</strong>（平移量），默认是 <code>(0, 0)</code>。</li>' +
        '<li>世界原点 <code>(0, 0)</code> 在画布中心；x 向右，<strong>y 向上</strong>。</li>' +
        '<li>可见世界矩形是 <code>[x ± W/(2·zoom)] × [y ± H/(2·zoom)]</code>。zoom 越大，看到的范围越小，物体越大。</li>' +
        '</ul>' +
        '<div class="callout warn">' +
        '<div class="callout-title">注意：examples/gfx 里的旧示例按 Canvas 2D 的左上角原点写</div>' +
        '<p><code>examples/gfx</code> 里不少旧示例（例如在 300×200 画布上写 <code>rect({ x: 50, y: 50, width: 200, height: 100 })</code>）是按 Canvas 2D 的“左上角原点、y 向下”写的，和 gfx 当前的相机实现不一致，属于过时示例。读源码时以 <code>packages/gfx/src/camera.ts</code> 为准。</p>' +
        '</div>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>坐标空间可视化：世界 → NDC → 屏幕像素</h3><span class="demo-hint">Canvas2D · 拖动点 P</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch02-coords-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>拖动点 P · gfx 2D 相机约定：中心原点、y 向上 · 演示视口宽 100 单位</span><span id="ch02-coords-caption"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch02-coords-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch02-coords-readout"></div>' +
        '<div class="readout" id="ch02-coords-matrix-wrap">' +
        '<span class="kv"><span class="k">正交投影矩阵（列主序，高亮 m[12], m[13] 平移项）</span></span>' +
        '<div id="ch02-coords-matrix"></div>' +
        '</div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>矩阵乘法与变换顺序</h3>' +
        '<p>4×4 矩阵作用在列向量上：<code>p&#39; = M · p</code>。多个变换复合时，<strong>右边的矩阵先作用</strong>。在列向量约定下，标准做法是把模型矩阵写成 <code>M = T · R · S</code>：先缩放、再旋转、最后平移；而 <code>S · R · T</code> 表示先平移、再旋转、最后缩放。矩阵乘法不满足交换律，这两种顺序通常会得到完全不同的结果。不同引擎可能采用行向量约定或不同的旋转顺序，使用前要确认约定。</p>' +
        '<div class="formula">' +
        'p\' = <span class="hl">T</span> · <span class="hl2">R</span> · <span class="hl">S</span> · p &nbsp;&nbsp;（先缩放，再旋转，最后平移）<br>' +
        'p\' = <span class="hl">S</span> · <span class="hl2">R</span> · <span class="hl">T</span> · p &nbsp;&nbsp;（先平移，再旋转，最后缩放）' +
        '</div>' +
        '<p>为什么顺序重要？如果先平移再旋转，平移量本身也会被旋转；如果先旋转再平移，平移量是在世界空间里直接加上的，不受旋转影响。gfx 的实现是 <code>localMatrix</code>，固定使用 <code>T · Rx · Ry · Rz · S</code>（2D 只用到 <code>rotationZ</code>，即 <code>T · Rz · S</code>）。下面的演示可以切换两种顺序，观察同一个局部矩形如何落到不同的位置。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>变换顺序：T·R·S 与 S·R·T 的区别</h3><span class="demo-hint">Canvas2D · 矩阵乘法不可交换</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch02-order-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>虚线：局部形状 · 实线：变换后的形状</span><span id="ch02-order-caption"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch02-order-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch02-order-readout"></div>' +
        '<div class="readout" id="ch02-order-matrix-wrap">' +
        '<span class="kv"><span class="k">结果矩阵（列主序，高亮 m[12], m[13] 平移项）</span></span>' +
        '<div id="ch02-order-matrix"></div>' +
        '</div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>源码对照：相机矩阵、局部矩阵与 ortho</h3>' +
        '<p>先看 2D 相机分支。gfx 的实现是 <code>computeCameraMatrix</code> 的 2D 分支：它把可见世界矩形直接交给 <code>Mat4x4f.ortho</code>，视图矩阵保持单位矩阵：</p>' +
        '</div>' +
        T.code(CAMERA_EXCERPT, { file: 'packages/gfx/src/camera.ts', lines: '129-150', title: 'computeCameraMatrix · 2D 分支' }) +
        '<div class="prose">' +
        '<p><code>Mat4x4f.ortho</code> 是标准的 OpenGL 正交投影矩阵形式，把 <code>[left, right] × [bottom, top] × [near, far]</code> 线性映射到 NDC 的 <code>[-1, 1]³</code>（WebGL/OpenGL 约定；WebGPU 的 z 范围是 <code>[0, 1]</code>，需要不同的投影矩阵）。gfx 的 WebGPU 后端主相机路径直接复用这个 OpenGL 风格矩阵，辅助通道用 <code>toWebGpuClipProjection</code> 把 z 重映射到 <code>[0, 1]</code>。矩阵里的两个平移项 <code>-(r+l)/(r-l)</code> 和 <code>-(t+b)/(t-b)</code> 正是用来把矩形中心移到原点的：</p>' +
        '</div>' +
        '<div class="formula">' +
        'x<sub>ndc</sub> = <span class="hl">2 / (r - l)</span> · x<sub>world</sub> <span class="hl2">- (r + l) / (r - l)</span><br>' +
        'y<sub>ndc</sub> = <span class="hl">2 / (t - b)</span> · y<sub>world</sub> <span class="hl2">- (t + b) / (t - b)</span><br>' +
        'z<sub>ndc</sub> = <span class="hl">-2 / (f - n)</span> · z<sub>world</sub> <span class="hl2">- (f + n) / (f - n)</span>' +
        '</div>' +
        '<div class="diagram" id="ch02-ortho-diagram">' +
        '<svg viewBox="0 0 900 260" width="900" height="260" role="img" aria-label="正交投影：世界矩形映射到 NDC 和屏幕像素">' +
        '<defs><marker id="ch02-ortho-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="#ffb703"/></marker></defs>' +
        '<g font-family="ui-monospace, Menlo, monospace" font-size="11">' +
        '<text x="150" y="42" text-anchor="middle" fill="#cfe0fb">① 世界矩形 [l, r] × [b, t]</text>' +
        '<rect x="40" y="60" width="220" height="150" rx="8" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
        '<line x1="40" y1="135" x2="260" y2="135" stroke="rgba(147,164,195,0.35)"/>' +
        '<line x1="150" y1="60" x2="150" y2="210" stroke="rgba(147,164,195,0.35)"/>' +
        '<line x1="194" y1="105" x2="194" y2="135" stroke="rgba(76,201,240,0.5)" stroke-dasharray="3 3"/>' +
        '<line x1="150" y1="105" x2="194" y2="105" stroke="rgba(76,201,240,0.5)" stroke-dasharray="3 3"/>' +
        '<circle cx="194" cy="105" r="4" fill="#4cc9f0"/>' +
        '<text x="194" y="122" text-anchor="middle" fill="#e8eefb" font-size="10">P (20, 15)</text>' +
        '<text x="235" y="150" fill="#6b7c9c" font-size="9">x →</text>' +
        '<text x="155" y="72" fill="#6b7c9c" font-size="9">y ↑</text>' +
        '<text x="40" y="225" fill="#6b7c9c" font-size="9">l</text>' +
        '<text x="260" y="225" fill="#6b7c9c" font-size="9">r</text>' +
        '<text x="20" y="210" fill="#6b7c9c" font-size="9">b</text>' +
        '<text x="20" y="60" fill="#6b7c9c" font-size="9">t</text>' +
        '<text x="415" y="42" text-anchor="middle" fill="#cfe0fb">② NDC [-1, 1]²</text>' +
        '<rect x="340" y="60" width="150" height="150" rx="8" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
        '<line x1="340" y1="135" x2="490" y2="135" stroke="rgba(147,164,195,0.35)"/>' +
        '<line x1="415" y1="60" x2="415" y2="210" stroke="rgba(147,164,195,0.35)"/>' +
        '<line x1="445" y1="105" x2="445" y2="135" stroke="rgba(124,92,255,0.5)" stroke-dasharray="3 3"/>' +
        '<line x1="415" y1="105" x2="445" y2="105" stroke="rgba(124,92,255,0.5)" stroke-dasharray="3 3"/>' +
        '<circle cx="445" cy="105" r="4" fill="#7c5cff"/>' +
        '<text x="445" y="122" text-anchor="middle" fill="#e8eefb" font-size="10">P&#39; (0.40, 0.40)</text>' +
        '<text x="470" y="150" fill="#6b7c9c" font-size="9">x →</text>' +
        '<text x="420" y="72" fill="#6b7c9c" font-size="9">y ↑</text>' +
        '<text x="340" y="225" fill="#6b7c9c" font-size="9">-1</text>' +
        '<text x="490" y="225" fill="#6b7c9c" font-size="9">1</text>' +
        '<text x="495" y="65" fill="#6b7c9c" font-size="9">1</text>' +
        '<text x="495" y="210" fill="#6b7c9c" font-size="9">-1</text>' +
        '<text x="690" y="42" text-anchor="middle" fill="#cfe0fb">③ 屏幕像素 [0, W] × [0, H]</text>' +
        '<rect x="580" y="60" width="220" height="150" rx="8" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
        '<line x1="580" y1="60" x2="800" y2="60" stroke="rgba(147,164,195,0.35)"/>' +
        '<line x1="580" y1="60" x2="580" y2="210" stroke="rgba(147,164,195,0.35)"/>' +
        '<line x1="734" y1="60" x2="734" y2="105" stroke="rgba(61,220,151,0.5)" stroke-dasharray="3 3"/>' +
        '<line x1="580" y1="105" x2="734" y2="105" stroke="rgba(61,220,151,0.5)" stroke-dasharray="3 3"/>' +
        '<circle cx="734" cy="105" r="4" fill="#3ddc97"/>' +
        '<text x="734" y="122" text-anchor="middle" fill="#e8eefb" font-size="10">P&#39;&#39; (560, 180)</text>' +
        '<text x="780" y="80" fill="#6b7c9c" font-size="9">x →</text>' +
        '<text x="590" y="150" fill="#6b7c9c" font-size="9">y ↓</text>' +
        '<text x="580" y="225" fill="#6b7c9c" font-size="9">0</text>' +
        '<text x="800" y="225" fill="#6b7c9c" font-size="9">W</text>' +
        '<text x="565" y="210" fill="#6b7c9c" font-size="9">H</text>' +
        '<g stroke="#ffb703" stroke-width="1.5" marker-end="url(#ch02-ortho-arrow)">' +
        '<line x1="260" y1="135" x2="338" y2="135"/>' +
        '<line x1="490" y1="135" x2="578" y2="135"/>' +
        '</g>' +
        '<text x="300" y="125" text-anchor="middle" fill="#ffb703" font-size="10">ortho</text>' +
        '<text x="535" y="125" text-anchor="middle" fill="#ffb703" font-size="10">viewport</text>' +
        '<text x="450" y="245" text-anchor="middle" fill="#93a4c3" font-size="10">正交投影：x_ndc = 2/(r-l)·x - (r+l)/(r-l)，y 同理；视口变换再翻转 y。</text>' +
        '</g>' +
        '</svg>' +
        '<div class="diagram-caption">图 2-3 · 正交投影：世界矩形 [-50, 50] × [-37.5, 37.5] → NDC → 屏幕像素 800×600（示例点 P (20, 15)）</div>' +
        '</div>' +
        T.code(ORTHO_EXCERPT, { file: 'packages/math/src/mat4x4.ts', lines: '308-322', title: 'Mat4x4f.ortho' }) +
        '<div class="prose">' +
        '<p>最后是 <code>localMatrix</code>。gfx 的实现把 <code>T · Rx · Ry · Rz · S</code> 展开成闭式公式，直接按列主序填进 16 个浮点数；最后四个数 <code>tx, ty, tz, 1</code> 就是平移列（<code>m[12..15]</code>）：</p>' +
        '</div>' +
        T.code(LOCAL_MATRIX_EXCERPT, { file: 'packages/gfx/src/transform-stack.ts', lines: '56-108', title: 'localMatrix' }) +
        '<div class="prose">' +
        '<p><code>TransformStack</code> 还提供 <code>currentMatrix()</code>（<code>packages/gfx/src/transform-stack.ts</code>），直接返回当前组合矩阵而不分配快照对象；<code>GfxNode.getCurrentMatrix()</code> 也暴露了同一能力。2D 组件通过 <code>composeLocal2D</code> 把局部 <code>T·Rz·S</code> 乘到当前世界矩阵上（<code>M_parent · localMatrix(...)</code>），与 3D 组件的矩阵组合路径一致。</p>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>坐标空间链：局部 → 世界 → 视图 → 裁剪 → NDC → 屏幕；裁剪空间范围是 <code>x, y ∈ [-w, w]</code>（z：OpenGL/WebGL 为 <code>[-w, w]</code>，WebGPU 为 <code>[0, w]</code>），透视除法后得到 NDC <code>x, y ∈ [-1, 1]</code>（z 范围：WebGL/OpenGL 为 <code>[-1, 1]</code>，WebGPU 为 <code>[0, 1]</code>），视口变换会翻转 y。</li>' +
        '<li>WebGL/OpenGL 和 WGSL 默认列主序存储，平移量在 <code>m[12]</code>、<code>m[13]</code>、<code>m[14]</code>；DirectX/HLSL 等常用行主序。</li>' +
        '<li>2D 坐标系没有唯一标准：Canvas 2D / DOM 用左上角原点、y 向下。gfx 的实现选择中心原点、x 向右、y 向上，可见世界矩形是 <code>[cx ± W/(2·zoom)] × [cy ± H/(2·zoom)]</code>；旧示例按左上角原点写，已过时。</li>' +
        '<li>变换顺序 <code>T · R · S</code> 表示先缩放、再旋转、最后平移；矩阵乘法不可交换，顺序不同结果不同。</li>' +
        '<li>gfx 的 <code>localMatrix</code> 使用 <code>T · Rx · Ry · Rz · S</code>；<code>Mat4x4f.ortho</code> 是标准 OpenGL 正交投影矩阵，把可见矩形映射到 NDC。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // =====================================================================
      // Demo A — coordinate-space visualizer
      // =====================================================================
      var canvas = root.querySelector('#ch02-coords-canvas');
      var controlsEl = root.querySelector('#ch02-coords-controls');
      var readoutEl = root.querySelector('#ch02-coords-readout');
      var matrixEl = root.querySelector('#ch02-coords-matrix');
      var captionEl = root.querySelector('#ch02-coords-caption');

      var cam = { x: 0, y: 0, zoom: 1 };
      var point = { x: 20, y: 15 };
      var dragging = false;

      // The demo uses a 100-unit-wide logical viewport so the ortho matrix
      // entries stay readable at two decimal places. The mapping to the real
      // canvas is still done by worldToScreen / screenToWorld.
      function logicalSize(w, h) {
        return [100, 100 * h / w];
      }

      function drawNdcInset(ctx, w, h, proj) {
        var size = Math.min(120, Math.max(90, w * 0.22));
        var ix = w - size - 14;
        var iy = 14;

        ctx.save();
        T.roundRect(ctx, ix - 8, iy - 8, size + 16, size + 30, 10);
        ctx.fillStyle = 'rgba(10,16,32,0.88)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(124,92,255,0.5)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.strokeStyle = 'rgba(124,92,255,0.9)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(ix, iy, size, size);

        ctx.strokeStyle = 'rgba(124,92,255,0.25)';
        ctx.lineWidth = 1;
        for (var k = -0.5; k <= 0.5; k += 0.5) {
          var gx = ix + (k * 0.5 + 0.5) * size;
          var gy = iy + (1 - (k * 0.5 + 0.5)) * size;
          ctx.beginPath();
          ctx.moveTo(gx, iy);
          ctx.lineTo(gx, iy + size);
          ctx.moveTo(ix, gy);
          ctx.lineTo(ix + size, gy);
          ctx.stroke();
        }

        ctx.strokeStyle = 'rgba(147,164,195,0.5)';
        ctx.beginPath();
        ctx.moveTo(ix + size / 2, iy);
        ctx.lineTo(ix + size / 2, iy + size);
        ctx.moveTo(ix, iy + size / 2);
        ctx.lineTo(ix + size, iy + size / 2);
        ctx.stroke();

        var p = M4.transformPoint(proj, point.x, point.y, 0);
        var nx = p[0] / p[3];
        var ny = p[1] / p[3];
        var px = ix + (nx * 0.5 + 0.5) * size;
        var py = iy + (1 - (ny * 0.5 + 0.5)) * size;
        var inside = nx >= -1 && nx <= 1 && ny >= -1 && ny <= 1;
        ctx.fillStyle = inside ? '#4cc9f0' : '#ff6b6b';
        ctx.beginPath();
        ctx.arc(T.clamp(px, ix, ix + size), T.clamp(py, iy, iy + size), 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#c9b8ff';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('NDC [-1, 1]²', ix, iy + size + 6);
        ctx.restore();
      }

      function drawCoords(ctx, w, h) {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var lw = logicalSize(w, h)[0];
        var lh = logicalSize(w, h)[1];
        var proj = M4.camera2D(cam.x, cam.y, cam.zoom, lw, lh);
        var halfW = lw / (2 * cam.zoom);
        var halfH = lh / (2 * cam.zoom);
        var left = cam.x - halfW, right = cam.x + halfW;
        var bottom = cam.y - halfH, top = cam.y + halfH;

        var pxPerUnit = (w / lw) * cam.zoom;
        var step = 10;
        while (step * pxPerUnit < 28) step *= 2;
        while (step * pxPerUnit > 120) step /= 2;
        var xLines = [], yLines = [];
        var x0 = Math.ceil(left / step) * step;
        for (var x = x0; x <= right; x += step) xLines.push(x);
        var y0 = Math.ceil(bottom / step) * step;
        for (var y = y0; y <= top; y += step) yLines.push(y);

        var toScreen = function (wx, wy) { return M4.worldToScreen(proj, wx, wy, w, h); };
        drawGridLines(ctx, xLines, yLines, toScreen, {
          xMin: left, xMax: right, yMin: bottom, yMax: top,
          axisColor: 'rgba(147,164,195,0.6)',
          gridColor: 'rgba(42,63,107,0.5)',
        });

        ctx.save();
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.fillStyle = 'rgba(107,124,156,0.95)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        for (var i = 0; i < xLines.length; i++) {
          var p = toScreen(xLines[i], bottom);
          if (p[0] > 20 && p[0] < w - 20) ctx.fillText(String(xLines[i]), p[0], h - 4);
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (var j = 0; j < yLines.length; j++) {
          var q = toScreen(left, yLines[j]);
          if (q[1] > 50 && q[1] < h - 20) ctx.fillText(String(yLines[j]), 4, q[1]);
        }
        ctx.restore();

        // Visible world rect border (the canvas itself).
        ctx.save();
        ctx.strokeStyle = 'rgba(255,183,3,0.75)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(2, 2, w - 4, h - 4);
        ctx.restore();

        ctx.save();
        ctx.font = '10px ui-monospace, Menlo, monospace';
        var label = '可见世界矩形';
        var tw = ctx.measureText(label).width;
        var lx = (w - tw) / 2;
        // Keep the caption at the bottom so it never collides with the
        // top-left badge on narrow phone canvases.
        var ly = h - 44;
        ctx.fillStyle = 'rgba(6,10,20,0.82)';
        ctx.fillRect(lx - 6, ly, tw + 12, 18);
        ctx.fillStyle = 'rgba(255,183,3,0.95)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(label, lx, ly + 4);
        ctx.restore();

        // World origin.
        var o = toScreen(0, 0);
        if (o[0] >= 0 && o[0] <= w && o[1] >= 0 && o[1] <= h) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255,183,3,0.8)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(o[0], o[1], 4, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = 'rgba(255,183,3,0.9)';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText('(0, 0)', o[0] + 7, o[1] + 5);
          ctx.restore();
        }

        // Point P.
        var sp = M4.worldToScreen(proj, point.x, point.y, w, h);
        var inside = sp[0] >= 0 && sp[0] <= w && sp[1] >= 0 && sp[1] <= h;
        if (inside) {
          ctx.save();
          ctx.strokeStyle = 'rgba(76,201,240,0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(sp[0], 0);
          ctx.lineTo(sp[0], h);
          ctx.moveTo(0, sp[1]);
          ctx.lineTo(w, sp[1]);
          ctx.stroke();
          ctx.restore();
        }
        var dx = T.clamp(sp[0], 8, w - 8);
        var dy = T.clamp(sp[1], 8, h - 8);
        ctx.save();
        ctx.fillStyle = inside ? '#4cc9f0' : '#ff6b6b';
        ctx.strokeStyle = '#060a14';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(dx, dy, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#e8eefb';
        ctx.font = '11px ui-monospace, Menlo, monospace';
        var labelRight = dx > w - 110;
        var labelTop = dy < 40;
        // Keep the label clear of the NDC inset in the top-right corner.
        var insetSize = Math.min(120, Math.max(90, w * 0.22));
        var insetLeft = w - insetSize - 22;
        var insetBottom = 14 + insetSize + 30;
        if (dx > insetLeft - 70 && dy < insetBottom) {
          labelRight = true;
          labelTop = false;
        }
        ctx.textAlign = labelRight ? 'right' : 'left';
        ctx.textBaseline = labelTop ? 'top' : 'bottom';
        ctx.fillText('P (' + T.fmt(point.x, 0) + ', ' + T.fmt(point.y, 0) + ')', dx + (labelRight ? -10 : 10), dy + (labelTop ? 10 : -8));
        ctx.restore();

        drawNdcInset(ctx, w, h, proj);
        drawBadge(ctx, '世界 → NDC → 屏幕像素');
      }

      var c2d = T.canvas2d(canvas, drawCoords, { animate: false });

      function updateCoordsReadout() {
        var w = c2d.width, h = c2d.height;
        var lw = logicalSize(w, h)[0];
        var lh = logicalSize(w, h)[1];
        var proj = M4.camera2D(cam.x, cam.y, cam.zoom, lw, lh);
        var p = M4.transformPoint(proj, point.x, point.y, 0);
        var nx = p[0] / p[3];
        var ny = p[1] / p[3];
        var sp = M4.worldToScreen(proj, point.x, point.y, w, h);
        var halfW = lw / (2 * cam.zoom);
        var halfH = lh / (2 * cam.zoom);
        var left = cam.x - halfW, right = cam.x + halfW;
        var bottom = cam.y - halfH, top = cam.y + halfH;
        readoutEl.innerHTML =
          '<span class="kv"><span class="k">世界坐标</span><span class="v">(' + T.fmt(point.x, 1) + ', ' + T.fmt(point.y, 1) + ')</span></span>' +
          '<span class="kv"><span class="k">NDC</span><span class="v">(' + T.fmt(nx, 3) + ', ' + T.fmt(ny, 3) + ')</span></span>' +
          '<span class="kv"><span class="k">屏幕像素</span><span class="v">(' + T.fmt(sp[0], 1) + ', ' + T.fmt(sp[1], 1) + ')</span></span>' +
          '<span class="kv"><span class="k">相机</span><span class="v">(' + T.fmt(cam.x, 0) + ', ' + T.fmt(cam.y, 0) + ') · ' + T.fmt(cam.zoom, 2) + '×</span></span>' +
          '<span class="kv"><span class="k">可见世界矩形</span><span class="v">[' + T.fmt(left, 0) + ', ' + T.fmt(right, 0) + '] × [' + T.fmt(bottom, 0) + ', ' + T.fmt(top, 0) + ']</span></span>';
        matrixEl.innerHTML = T.matrixHtml(proj, [12, 13]);
        captionEl.textContent = 'zoom ' + T.fmt(cam.zoom, 2) + '×';
      }

      var controls = T.controls(controlsEl, [
        {
          type: 'slider', name: 'cx', label: '相机 x', min: -50, max: 50, step: 1, value: 0,
          format: function (v) { return T.fmt(v, 0); },
          onInput: function (v) { cam.x = v; c2d.redraw(); updateCoordsReadout(); },
        },
        {
          type: 'slider', name: 'cy', label: '相机 y', min: -40, max: 40, step: 1, value: 0,
          format: function (v) { return T.fmt(v, 0); },
          onInput: function (v) { cam.y = v; c2d.redraw(); updateCoordsReadout(); },
        },
        {
          type: 'slider', name: 'zoom', label: '缩放 zoom', min: 0.25, max: 3, step: 0.05, value: 1,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { cam.zoom = v; c2d.redraw(); updateCoordsReadout(); },
        },
        {
          type: 'button', name: 'reset', label: '重置相机与点', onClick: function () {
            controls.set('cx', 0);
            controls.set('cy', 0);
            controls.set('zoom', 1);
            point.x = 20;
            point.y = 15;
            c2d.redraw();
            updateCoordsReadout();
          },
        },
      ]);

      function coordsPointerPos(e) {
        var rect = canvas.getBoundingClientRect();
        return [e.clientX - rect.left, e.clientY - rect.top];
      }

      canvas.addEventListener('pointerdown', function (e) {
        var pos = coordsPointerPos(e);
        var w = c2d.width, h = c2d.height;
        var ls = logicalSize(w, h);
        var proj = M4.camera2D(cam.x, cam.y, cam.zoom, ls[0], ls[1]);
        var sp = M4.worldToScreen(proj, point.x, point.y, w, h);
        var hx = T.clamp(sp[0], 8, w - 8);
        var hy = T.clamp(sp[1], 8, h - 8);
        if (Math.hypot(hx - pos[0], hy - pos[1]) < 24) {
          dragging = true;
          canvas.setPointerCapture(e.pointerId);
          canvas.style.cursor = 'grabbing';
          e.preventDefault();
        }
      });

      canvas.addEventListener('pointermove', function (e) {
        var pos = coordsPointerPos(e);
        var w = c2d.width, h = c2d.height;
        var ls = logicalSize(w, h);
        var proj = M4.camera2D(cam.x, cam.y, cam.zoom, ls[0], ls[1]);
        if (dragging) {
          var world = M4.screenToWorld(proj, pos[0], pos[1], w, h);
          point.x = world[0];
          point.y = world[1];
          c2d.redraw();
          updateCoordsReadout();
        } else {
          var sp = M4.worldToScreen(proj, point.x, point.y, w, h);
          var hx = T.clamp(sp[0], 8, w - 8);
          var hy = T.clamp(sp[1], 8, h - 8);
          canvas.style.cursor = Math.hypot(hx - pos[0], hy - pos[1]) < 24 ? 'grab' : 'default';
        }
      });

      function coordsEndDrag(e) {
        if (dragging) {
          dragging = false;
          canvas.style.cursor = 'grab';
          if (canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
          }
        }
      }
      canvas.addEventListener('pointerup', coordsEndDrag);
      canvas.addEventListener('pointercancel', coordsEndDrag);

      updateCoordsReadout();

      // =====================================================================
      // Demo B — transform order T·R·S vs S·R·T
      // =====================================================================
      var orderCanvas = root.querySelector('#ch02-order-canvas');
      var orderControlsEl = root.querySelector('#ch02-order-controls');
      var orderReadoutEl = root.querySelector('#ch02-order-readout');
      var orderMatrixEl = root.querySelector('#ch02-order-matrix');
      var orderCaptionEl = root.querySelector('#ch02-order-caption');

      var xf = { tx: 60, ty: 40, rot: 30, sx: 1.2, sy: 0.8, trs: true };

      function orderMatrix() {
        var Tm = M4.translate(xf.tx, xf.ty, 0);
        var Rm = M4.rotateZ(T.deg(xf.rot));
        var Sm = M4.scale(xf.sx, xf.sy, 1);
        if (xf.trs) {
          return M4.multiply(Tm, M4.multiply(Rm, Sm));
        }
        return M4.multiply(Sm, M4.multiply(Rm, Tm));
      }

      function orderView(w, h) {
        var worldW = WORLD2.right - WORLD2.left;
        var worldH = WORLD2.top - WORLD2.bottom;
        var aspect = w / h;
        var halfW, halfH;
        if (aspect >= worldW / worldH) {
          halfH = worldH / 2;
          halfW = halfH * aspect;
        } else {
          halfW = worldW / 2;
          halfH = halfW / aspect;
        }
        var cx = (WORLD2.left + WORLD2.right) / 2;
        var cy = (WORLD2.bottom + WORLD2.top) / 2;
        var left = cx - halfW, right = cx + halfW;
        var bottom = cy - halfH, top = cy + halfH;
        return {
          proj: M4.ortho(left, right, bottom, top, -1000, 1000),
          left: left, right: right, bottom: bottom, top: top,
        };
      }

      function drawOrder(ctx, w, h) {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var view = orderView(w, h);
        var xLines = [], yLines = [];
        var xStart = Math.ceil(view.left / 40) * 40;
        for (var x = xStart; x <= view.right; x += 40) xLines.push(x);
        var yStart = Math.ceil(view.bottom / 40) * 40;
        for (var y = yStart; y <= view.top; y += 40) yLines.push(y);
        var toScreen = function (wx, wy) { return M4.worldToScreen(view.proj, wx, wy, w, h); };
        drawGridLines(ctx, xLines, yLines, toScreen, {
          xMin: view.left, xMax: view.right, yMin: view.bottom, yMax: view.top,
          axisColor: 'rgba(147,164,195,0.55)',
          gridColor: 'rgba(42,63,107,0.5)',
        });

        var o = toScreen(0, 0);
        ctx.save();
        ctx.strokeStyle = 'rgba(255,183,3,0.8)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(o[0], o[1], 4, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        // Local shape (dashed, faint).
        drawShape(ctx, SHAPE, function (p) { return toScreen(p[0], p[1]); }, 'rgba(147,164,195,0.45)', 1.5, true);

        // Transformed shape.
        var M = orderMatrix();
        var transformed = SHAPE.map(function (p) {
          var q = M4.transformPoint(M, p[0], p[1], 0);
          return [q[0], q[1]];
        });

        ctx.save();
        ctx.beginPath();
        var s0 = toScreen(transformed[0][0], transformed[0][1]);
        ctx.moveTo(s0[0], s0[1]);
        for (var i = 1; i < transformed.length; i++) {
          var si = toScreen(transformed[i][0], transformed[i][1]);
          ctx.lineTo(si[0], si[1]);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(76,201,240,0.12)';
        ctx.fill();
        ctx.restore();

        drawShape(ctx, transformed, function (p) { return toScreen(p[0], p[1]); }, '#4cc9f0', 2.5, false);

        var tOrigin = M4.transformPoint(M, 0, 0, 0);
        var tCorner = M4.transformPoint(M, 80, 50, 0);
        drawMarker(ctx, toScreen(0, 0), 'rgba(255,183,3,0.5)', 'O');
        drawMarker(ctx, toScreen(80, 50), 'rgba(244,114,182,0.5)', 'C');
        drawMarker(ctx, toScreen(tOrigin[0], tOrigin[1]), '#ffb703', 'O\'');
        drawMarker(ctx, toScreen(tCorner[0], tCorner[1]), '#f472b6', 'C\'');

        drawBadge(ctx, xf.trs ? 'T · R · S（先缩放，再旋转，最后平移）' : 'S · R · T（先平移，再旋转，最后缩放）');
      }

      var orderC2d = T.canvas2d(orderCanvas, drawOrder, { animate: false });

      function updateOrderReadout() {
        var M = orderMatrix();
        var tOrigin = M4.transformPoint(M, 0, 0, 0);
        var tCorner = M4.transformPoint(M, 80, 50, 0);
        orderReadoutEl.innerHTML =
          '<span class="kv"><span class="k">顺序</span><span class="v ' + (xf.trs ? 'good' : 'warn') + '">' + (xf.trs ? 'T · R · S' : 'S · R · T') + '</span></span>' +
          '<span class="kv"><span class="k">局部原点 (0,0) →</span><span class="v">(' + T.fmt(tOrigin[0], 1) + ', ' + T.fmt(tOrigin[1], 1) + ')</span></span>' +
          '<span class="kv"><span class="k">局部角点 (80,50) →</span><span class="v">(' + T.fmt(tCorner[0], 1) + ', ' + T.fmt(tCorner[1], 1) + ')</span></span>' +
          '<span class="kv"><span class="k">平移</span><span class="v">(' + T.fmt(xf.tx, 0) + ', ' + T.fmt(xf.ty, 0) + ')</span></span>' +
          '<span class="kv"><span class="k">旋转 / 缩放</span><span class="v">' + T.fmt(xf.rot, 0) + '° · ' + T.fmt(xf.sx, 2) + ' × ' + T.fmt(xf.sy, 2) + '</span></span>';
        orderMatrixEl.innerHTML = T.matrixHtml(M, [12, 13]);
        orderCaptionEl.textContent = xf.trs ? 'T · R · S' : 'S · R · T';
      }

      var orderControls = T.controls(orderControlsEl, [
        {
          type: 'slider', name: 'tx', label: '平移 tx', min: -150, max: 150, step: 1, value: 60,
          format: function (v) { return T.fmt(v, 0); },
          onInput: function (v) { xf.tx = v; orderC2d.redraw(); updateOrderReadout(); },
        },
        {
          type: 'slider', name: 'ty', label: '平移 ty', min: -100, max: 100, step: 1, value: 40,
          format: function (v) { return T.fmt(v, 0); },
          onInput: function (v) { xf.ty = v; orderC2d.redraw(); updateOrderReadout(); },
        },
        {
          type: 'slider', name: 'rot', label: '旋转', min: -180, max: 180, step: 1, value: 30,
          format: function (v) { return T.fmt(v, 0) + '°'; },
          onInput: function (v) { xf.rot = v; orderC2d.redraw(); updateOrderReadout(); },
        },
        {
          type: 'slider', name: 'sx', label: '缩放 scaleX', min: 0.25, max: 2, step: 0.05, value: 1.2,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { xf.sx = v; orderC2d.redraw(); updateOrderReadout(); },
        },
        {
          type: 'slider', name: 'sy', label: '缩放 scaleY', min: 0.25, max: 2, step: 0.05, value: 0.8,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { xf.sy = v; orderC2d.redraw(); updateOrderReadout(); },
        },
        {
          type: 'toggle', name: 'order', label: '顺序：T·R·S（关 = S·R·T）', value: true,
          onInput: function (v) { xf.trs = v; orderC2d.redraw(); updateOrderReadout(); },
        },
        {
          type: 'button', name: 'reset', label: '重置', onClick: function () {
            orderControls.set('tx', 60);
            orderControls.set('ty', 40);
            orderControls.set('rot', 30);
            orderControls.set('sx', 1.2);
            orderControls.set('sy', 0.8);
            orderControls.set('order', true);
          },
        },
      ]);

      updateOrderReadout();
    },
  });
})();
