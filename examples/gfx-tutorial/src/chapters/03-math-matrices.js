/**
 * Chapter 03 — Math II: matrices, homogeneous coordinates and transforms.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;

  var C = {
    bg: '#060a14',
    grid: 'rgba(76, 201, 240, 0.07)',
    axis: 'rgba(147, 164, 195, 0.4)',
    cyan: '#4cc9f0',
    violet: '#7c5cff',
    amber: '#ffb703',
    green: '#3ddc97',
    red: '#ff6b6b',
    pink: '#f472b6',
    text: '#c3d0e6',
    dim: '#6b7c9c',
  };

  function drawLabel(ctx, text, x, y, color, align) {
    ctx.save();
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = color;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function drawTip(ctx, x, y, color) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = C.bg;
    ctx.stroke();
    ctx.restore();
  }

  function matrix2Html(rows) {
    var html = '<div class="matrix" style="grid-template-columns:repeat(2,auto)">';
    for (var r = 0; r < 2; r++) {
      for (var c = 0; c < 2; c++) {
        html += '<span>' + T.fmt(rows[r][c], 2) + '</span>';
      }
    }
    html += '</div>';
    return html;
  }

  function matrix3Html(rows) {
    var html = '<div class="matrix" style="grid-template-columns:repeat(3,auto)">';
    for (var r = 0; r < 3; r++) {
      for (var c = 0; c < 3; c++) {
        html += '<span>' + T.fmt(rows[r][c], 2) + '</span>';
      }
    }
    html += '</div>';
    return html;
  }

  var COMPOSE_SVG =
    '<div class="diagram" id="ch03-compose-diagram">' +
    '<svg viewBox="0 0 680 260" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="矩阵乘法即复合变换">' +
    '<defs>' +
    '<marker id="ch03-cm-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch03-cm-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c5cff"/></marker>' +
    '<marker id="ch03-cm-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '<marker id="ch03-cm-axis" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#6b7c9c"/></marker>' +
    '</defs>' +
    '<line x1="70" y1="180" x2="170" y2="180" stroke="#6b7c9c" stroke-width="1.2" marker-end="url(#ch03-cm-axis)"/>' +
    '<line x1="70" y1="180" x2="70" y2="80" stroke="#6b7c9c" stroke-width="1.2" marker-end="url(#ch03-cm-axis)"/>' +
    '<line x1="70" y1="180" x2="120" y2="130" stroke="#4cc9f0" stroke-width="2.4" marker-end="url(#ch03-cm-cyan)"/>' +
    '<text x="126" y="122" fill="#4cc9f0" font-size="13" font-family="monospace" font-weight="700">v</text>' +
    '<text x="70" y="208" fill="#93a4c3" font-size="11" font-family="monospace">原始空间</text>' +
    '<line x1="185" y1="140" x2="235" y2="140" stroke="#93a4c3" stroke-width="1.6" marker-end="url(#ch03-cm-axis)"/>' +
    '<text x="210" y="126" fill="#c3d0e6" font-size="12" font-family="monospace" text-anchor="middle">× B</text>' +
    '<line x1="270" y1="180" x2="370" y2="180" stroke="#6b7c9c" stroke-width="1.2" marker-end="url(#ch03-cm-axis)"/>' +
    '<line x1="270" y1="180" x2="270" y2="80" stroke="#6b7c9c" stroke-width="1.2" marker-end="url(#ch03-cm-axis)"/>' +
    '<line x1="270" y1="180" x2="330" y2="140" stroke="#7c5cff" stroke-width="2.4" marker-end="url(#ch03-cm-violet)"/>' +
    '<text x="336" y="132" fill="#7c5cff" font-size="13" font-family="monospace" font-weight="700">B·v</text>' +
    '<text x="270" y="208" fill="#93a4c3" font-size="11" font-family="monospace">先做 B</text>' +
    '<line x1="385" y1="140" x2="435" y2="140" stroke="#93a4c3" stroke-width="1.6" marker-end="url(#ch03-cm-axis)"/>' +
    '<text x="410" y="126" fill="#c3d0e6" font-size="12" font-family="monospace" text-anchor="middle">× A</text>' +
    '<line x1="470" y1="180" x2="570" y2="180" stroke="#6b7c9c" stroke-width="1.2" marker-end="url(#ch03-cm-axis)"/>' +
    '<line x1="470" y1="180" x2="470" y2="80" stroke="#6b7c9c" stroke-width="1.2" marker-end="url(#ch03-cm-axis)"/>' +
    '<line x1="470" y1="180" x2="540" y2="110" stroke="#ffb703" stroke-width="2.4" marker-end="url(#ch03-cm-amber)"/>' +
    '<text x="546" y="102" fill="#ffb703" font-size="13" font-family="monospace" font-weight="700">A(B·v)</text>' +
    '<text x="470" y="208" fill="#93a4c3" font-size="11" font-family="monospace">再做 A</text>' +
    '<text x="340" y="236" fill="#c3d0e6" font-size="13" font-family="monospace" text-anchor="middle">A·B·v = A(B·v)</text>' +
    '<text x="340" y="254" fill="#6b7c9c" font-size="11" font-family="monospace" text-anchor="middle">先做 B，再做 A —— 顺序不能交换：A·B ≠ B·A</text>' +
    '</svg>' +
    '<div class="diagram-caption">矩阵乘法 = 复合变换：v 先被 B 变换，再被 A 变换，等价于一次乘上 A·B</div>' +
    '</div>';

  var HOMO_SVG =
    '<div class="diagram" id="ch03-homo-diagram">' +
    '<svg viewBox="0 0 680 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="齐次坐标与平移列">' +
    '<rect x="140" y="50" width="50" height="120" fill="rgba(255,183,3,0.14)" stroke="#ffb703" stroke-width="1.2"/>' +
    '<g stroke="#2a3f6b" stroke-width="1">' +
    '<line x1="40" y1="50" x2="190" y2="50"/><line x1="40" y1="90" x2="190" y2="90"/><line x1="40" y1="130" x2="190" y2="130"/><line x1="40" y1="170" x2="190" y2="170"/>' +
    '<line x1="40" y1="50" x2="40" y2="170"/><line x1="90" y1="50" x2="90" y2="170"/><line x1="140" y1="50" x2="140" y2="170"/><line x1="190" y1="50" x2="190" y2="170"/>' +
    '</g>' +
    '<path d="M 34 46 L 26 46 L 26 174 L 34 174" fill="none" stroke="#93a4c3" stroke-width="1.6"/>' +
    '<path d="M 196 46 L 204 46 L 204 174 L 196 174" fill="none" stroke="#93a4c3" stroke-width="1.6"/>' +
    '<g fill="#c3d0e6" font-size="13" font-family="monospace" text-anchor="middle">' +
    '<text x="65" y="75">1</text><text x="115" y="75">0</text><text x="165" y="75" fill="#ffb703" font-weight="700">tx</text>' +
    '<text x="65" y="115">0</text><text x="115" y="115">1</text><text x="165" y="115" fill="#ffb703" font-weight="700">ty</text>' +
    '<text x="65" y="155">0</text><text x="115" y="155">0</text><text x="165" y="155" fill="#ffb703" font-weight="700">1</text>' +
    '</g>' +
    '<text x="215" y="115" fill="#93a4c3" font-size="16" font-family="monospace" text-anchor="middle">×</text>' +
    '<rect x="230" y="130" width="50" height="40" fill="rgba(76,201,240,0.14)" stroke="#4cc9f0" stroke-width="1.2"/>' +
    '<g stroke="#2a3f6b" stroke-width="1">' +
    '<line x1="230" y1="50" x2="280" y2="50"/><line x1="230" y1="90" x2="280" y2="90"/><line x1="230" y1="130" x2="280" y2="130"/><line x1="230" y1="170" x2="280" y2="170"/>' +
    '<line x1="230" y1="50" x2="230" y2="170"/><line x1="280" y1="50" x2="280" y2="170"/>' +
    '</g>' +
    '<path d="M 224 46 L 216 46 L 216 174 L 224 174" fill="none" stroke="#93a4c3" stroke-width="1.6"/>' +
    '<path d="M 286 46 L 294 46 L 294 174 L 286 174" fill="none" stroke="#93a4c3" stroke-width="1.6"/>' +
    '<g fill="#c3d0e6" font-size="13" font-family="monospace" text-anchor="middle">' +
    '<text x="255" y="75">x</text><text x="255" y="115">y</text><text x="255" y="155" fill="#4cc9f0" font-weight="700">1</text>' +
    '</g>' +
    '<text x="310" y="115" fill="#93a4c3" font-size="16" font-family="monospace" text-anchor="middle">=</text>' +
    '<rect x="325" y="50" width="50" height="80" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-width="1.2"/>' +
    '<g stroke="#2a3f6b" stroke-width="1">' +
    '<line x1="325" y1="50" x2="375" y2="50"/><line x1="325" y1="90" x2="375" y2="90"/><line x1="325" y1="130" x2="375" y2="130"/><line x1="325" y1="170" x2="375" y2="170"/>' +
    '<line x1="325" y1="50" x2="325" y2="170"/><line x1="375" y1="50" x2="375" y2="170"/>' +
    '</g>' +
    '<path d="M 319 46 L 311 46 L 311 174 L 319 174" fill="none" stroke="#93a4c3" stroke-width="1.6"/>' +
    '<path d="M 381 46 L 389 46 L 389 174 L 381 174" fill="none" stroke="#93a4c3" stroke-width="1.6"/>' +
    '<g fill="#c3d0e6" font-size="11" font-family="monospace" text-anchor="middle">' +
    '<text x="350" y="75" fill="#ffb703">x+tx</text><text x="350" y="115" fill="#ffb703">y+ty</text><text x="350" y="155">1</text>' +
    '</g>' +
    '<text x="410" y="70" fill="#ffb703" font-size="12" font-family="monospace" font-weight="700">平移放在最后一列</text>' +
    '<text x="410" y="92" fill="#6b7c9c" font-size="11" font-family="monospace">（3×3 的第 3 列 / 4×4 的第 4 列）</text>' +
    '<text x="410" y="130" fill="#4cc9f0" font-size="12" font-family="monospace">点 w = 1 → 平移生效</text>' +
    '<text x="410" y="152" fill="#7c5cff" font-size="12" font-family="monospace">方向 w = 0 → 平移无效</text>' +
    '<text x="410" y="190" fill="#6b7c9c" font-size="11" font-family="monospace">透视投影时 w ≠ 1，</text>' +
    '<text x="410" y="210" fill="#6b7c9c" font-size="11" font-family="monospace">除以 w 得到 NDC</text>' +
    '</svg>' +
    '<div class="diagram-caption">齐次坐标：把平移放进最后一列，点 (x, y, 1) 乘完就变成 (x+tx, y+ty, 1)</div>' +
    '</div>';

  var PERSP_SVG =
    '<div class="diagram" id="ch03-persp-diagram">' +
    '<svg viewBox="0 0 680 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="透视除法：裁剪空间到 NDC 到屏幕">' +
    '<defs>' +
    '<marker id="ch03-pm-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#93a4c3"/></marker>' +
    '</defs>' +
    '<rect x="30" y="50" width="180" height="80" rx="8" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
    '<text x="120" y="72" fill="#93a4c3" font-size="12" font-family="monospace" text-anchor="middle">裁剪空间 clip</text>' +
    '<text x="120" y="98" fill="#c3d0e6" font-size="12" font-family="monospace" text-anchor="middle">(x_c, y_c, z_c, w_c)</text>' +
    '<text x="120" y="118" fill="#ffb703" font-size="11" font-family="monospace" text-anchor="middle">w_c = −z_eye</text>' +
    '<line x1="215" y1="90" x2="255" y2="90" stroke="#93a4c3" stroke-width="1.6" marker-end="url(#ch03-pm-arrow)"/>' +
    '<text x="235" y="78" fill="#c3d0e6" font-size="12" font-family="monospace" text-anchor="middle">÷ w</text>' +
    '<rect x="260" y="50" width="180" height="80" rx="8" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
    '<text x="350" y="72" fill="#93a4c3" font-size="12" font-family="monospace" text-anchor="middle">NDC</text>' +
    '<text x="350" y="98" fill="#c3d0e6" font-size="12" font-family="monospace" text-anchor="middle">(x_c/w, y_c/w, z_c/w)</text>' +
    '<text x="350" y="118" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">GL z∈[-1,1] · WebGPU z∈[0,1]</text>' +
    '<line x1="445" y1="90" x2="485" y2="90" stroke="#93a4c3" stroke-width="1.6" marker-end="url(#ch03-pm-arrow)"/>' +
    '<text x="465" y="78" fill="#c3d0e6" font-size="11" font-family="monospace" text-anchor="middle">× 0.5 + 0.5</text>' +
    '<rect x="490" y="50" width="160" height="80" rx="8" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
    '<text x="570" y="72" fill="#93a4c3" font-size="12" font-family="monospace" text-anchor="middle">屏幕像素</text>' +
    '<text x="570" y="98" fill="#c3d0e6" font-size="12" font-family="monospace" text-anchor="middle">(sx, sy)</text>' +
    '<text x="570" y="118" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">sx = (x_ndc+1)/2 · W</text>' +
    '<rect x="30" y="155" width="620" height="72" rx="8" fill="rgba(10,16,32,0.6)" stroke="#2a3f6b"/>' +
    '<text x="48" y="182" fill="#c3d0e6" font-size="12" font-family="monospace">点 (1, 1, −5)，fov 60°，aspect 16/9</text>' +
    '<text x="48" y="208" fill="#4cc9f0" font-size="11" font-family="monospace">clip (0.974, 1.732, 4.23, 5)  →  NDC (0.195, 0.346, 0.846)  →  像素 (382, 118)</text>' +
    '</svg>' +
    '<div class="diagram-caption">透视除法：裁剪空间坐标除以 w 得到 NDC，再映射到屏幕像素</div>' +
    '</div>';

  T.registerChapter({
    id: 'math-matrices',
    num: '03',
    group: '基础',
    title: '数学基础 II：矩阵、齐次坐标与变换',
    subtitle: '矩阵不是“数字表格”，而是“空间的变换函数”。理解列向量、矩阵乘法和齐次坐标，你就能自己推导出 T·R·S 和投影矩阵。',

    render: function () {
      return (
        '<style>' +
        '@media (max-width: 640px) {' +
        '  #ch03-compose-diagram svg, #ch03-homo-diagram svg, #ch03-persp-diagram svg { min-width: 560px; }' +
        '}' +
        '</style>' +
        '<div class="prose">' +
        '<h3>1. 矩阵是线性变换</h3>' +
        '<p>矩阵不是“数字表格”，而是<strong>空间的变换函数</strong>。一个 2×2 矩阵 M 把平面上的每个向量 v 映射成另一个向量 Mv。理解它的关键只有一句话：<strong>矩阵的列，就是基向量（basis vector：坐标轴上的单位向量）被映射后的位置</strong>。</p>' +
        '<div class="formula">' +
        'M = [ a  c ]&nbsp;&nbsp;&nbsp;&nbsp;M [ x ] = [ a·x + c·y ] = x [ a ] + y [ c ]<br>' +
        '&nbsp;&nbsp;&nbsp;&nbsp;[ b  d ]&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[ y ]&nbsp;&nbsp;&nbsp;[ b·x + d·y ]&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[ b ]&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[ d ]' +
        '</div>' +
        '<p>第一列 <code>(a, b)</code> 是 <code>e₁ = (1,0)</code> 的去向，第二列 <code>(c, d)</code> 是 <code>e₂ = (0,1)</code> 的去向。因为变换是线性的，整个平面都被这两列“带着走”：任意向量 <code>x·e₁ + y·e₂</code> 变成 <code>x·col₁ + y·col₂</code>。</p>' +
        '<p><strong>行列式（determinant）</strong> <code>det = ad − bc</code> 是单位正方形被变换后的<strong>有向面积</strong>：绝对值是面积缩放倍数，符号表示定向是否翻转（镜像）。<code>det = 0</code> 意味着平面被压扁到一条线，矩阵不可逆。<strong>gfx 的实现</strong>：<code>Mat3x3f.invert()</code> / <code>Mat4x4f.invert()</code> 在矩阵奇异或数值上接近奇异时返回 <code>null</code>，不会静默返回单位矩阵；判定使用相对阈值（行列式与行范数乘积的 <code>8 × Number.EPSILON</code> 比较，并检查最小/最大行范数），所以均匀缩放得很小但良态的矩阵仍然可逆。</p>' +
        '<p><strong>存储约定</strong>：矩阵的数学定义与存储顺序无关。OpenGL / GLSL / WebGL 和 WebGPU / WGSL 默认使用<strong>列主序（column-major）</strong>存储 <code>mat4</code>；DirectX / HLSL 传统上默认行主序（row-major）。gfx 的 <code>Mat4x4f</code> 采用列主序，与 OpenGL / WebGL / WGSL 一致。</p>' +
        '</div>' +
        '<div class="callout"><div class="callout-title">术语解释：矩阵数学的常用词</div>' +
        '<p><strong>向量（vector）</strong>：有方向和大小的量，这里通常写成 <code>(x, y)</code> 或 <code>(x, y, z)</code>；<strong>基向量（basis vector）</strong>：坐标轴上的单位向量 <code>e₁=(1,0)</code>、<code>e₂=(0,1)</code>，任何向量都能写成它们的组合。</p>' +
        '<p><strong>线性变换（linear transformation）</strong>：保持原点不动、把直线映射成直线的变换（旋转、缩放、剪切）；<strong>仿射变换（affine transformation）</strong>：线性变换再加平移。</p>' +
        '<p><strong>齐次坐标（homogeneous coordinates）</strong>：给点/向量多加一个 <code>w</code> 分量（点 w=1，方向 w=0），这样平移也能写成矩阵乘法；<strong>透视除法（perspective divide）</strong>：把 <code>(x, y, z)</code> 除以 <code>w</code>，得到 <strong>NDC（Normalized Device Coordinates，标准化设备坐标）</strong>。</p>' +
        '<p><strong>列主序（column-major）</strong>：矩阵按列连续存储，<code>m[col * 4 + row]</code>；OpenGL / WebGL / WGSL 默认用它，DirectX / HLSL 传统上用行主序（row-major）。</p>' +
        '<p><strong>行列式（determinant）</strong>：变换后单位正方形面积的有向缩放倍数；<strong>正交矩阵（orthogonal matrix）</strong>：列向量两两垂直且长度为 1 的矩阵，旋转矩阵就是正交矩阵，求逆只需转置。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>2×2 矩阵：拖动基向量，看整个平面怎么变</h3><span class="demo-hint">拖动 e1′ / e2′ 的端点</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch03-matrix-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>青色网格沿 e1′，紫色网格沿 e2′（图示：y 向上）</span><span>琥珀色：单位正方形 → 平行四边形</span></div>' +
        '</div>' +
        '<div class="controls" id="ch03-matrix-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch03-matrix-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>2. 矩阵乘法 = 复合变换</h3>' +
        '<p>矩阵乘法就是<strong>复合变换</strong>：<code>(A·B)v = A(Bv)</code>。先做 B，再做 A。注意顺序：矩阵乘法不满足交换律，<code>A·B ≠ B·A</code>。这是线性代数的标准性质，与具体 API 无关。</p>' +
        COMPOSE_SVG +
        '<p><strong>列主序存储</strong>：OpenGL / GLSL / WebGL 和 WebGPU / WGSL 默认用列主序（column-major）存矩阵，即 <code>m[col * 4 + row]</code>；DirectX / HLSL 传统上默认行主序（row-major）。采用列向量约定时，平移 <code>(tx, ty, tz)</code> 放在最后一列，也就是 <code>m[12]</code>、<code>m[13]</code>、<code>m[14]</code>（行向量约定则放在最后一行）。<strong>gfx 的实现</strong>：<code>@rasenjs/math</code> 的 <code>Mat4x4f</code> 采用列主序，<code>get(row, col)</code> 返回 <code>this.source[col * 4 + row]</code>。</p>' +
        '<p><strong>gfx 的局部矩阵顺序</strong>：gfx 的 <code>localMatrix</code> 按 <code>T · Rx · Ry · Rz · S</code> 组合——从右往左读，先缩放，再旋转，最后平移。这是 gfx 的实现选择；欧拉角的组合顺序本身是约定（见第 4 节），不同引擎可能采用不同的顺序。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>复合顺序：T·R·S 与 R·T·S 的区别</h3><span class="demo-hint">切换顺序，观察物体原点</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch03-compose-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>虚线：原始形状；实线：变换后的形状</span><span>琥珀色：平移向量与物体原点</span></div>' +
        '</div>' +
        '<div class="controls" id="ch03-compose-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch03-compose-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动手：矩阵乘法逐步动画——一行乘一列</h3>' +
        '<p>矩阵乘法看起来像一堆数字，其实规则只有一条：<strong>结果矩阵第 i 行第 j 列 = A 的第 i 行 · B 的第 j 列</strong>（对应元素相乘再相加）。下面用动画一步一步高亮 A 的行和 B 的列，看每个结果元素怎么算出来。切换预设看旋转、缩放、剪切怎么复合。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>矩阵乘法逐步动画：A·B 的每个元素怎么来</h3><span class="demo-hint">Canvas2D · 行 × 列</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch03-mul-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>高亮：A 的第 i 行（青）与 B 的第 j 列（紫）；结果 C 的对应格子（琥珀）</span><span id="ch03-mul-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch03-mul-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch03-mul-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>3. 齐次坐标：为什么是 4×4</h3>' +
        '<p>为什么 3D 要用 4×4 矩阵？因为 3×3 矩阵只能表示<strong>线性变换</strong>（旋转、缩放、剪切），它们都保持原点不动。而平移是<strong>仿射变换（affine transformation：线性变换 + 平移）</strong>：它不固定原点。</p>' +
        '<p><strong>齐次坐标（homogeneous coordinates）</strong>的技巧是加一个第 4 个分量 <code>w</code>：点写成 <code>(x, y, z, 1)</code>，方向写成 <code>(x, y, z, 0)</code>。平移放在最后一列。这样平移也变成了矩阵乘法。以 2D 为例，把点 <code>(1, 1)</code> 平移 <code>(3, 2)</code>：</p>' +
        '<div class="formula">' +
        '[ 1 0 3 ] [ 1 ]   [ 4 ]<br>' +
        '[ 0 1 2 ] [ 1 ] = [ 3 ]&nbsp;&nbsp;→ 点 (4, 3)<br>' +
        '[ 0 0 1 ] [ 1 ]   [ 1 ]' +
        '</div>' +
        '<p>方向 <code>(1, 1, 0)</code> 乘同一个矩阵得到 <code>(1, 1, 0)</code>：平移对方向没有影响。这就是为什么法线、光线方向用 <code>w = 0</code>，而顶点位置用 <code>w = 1</code>。</p>' +
        HOMO_SVG +
        '<p><strong>透视除法（perspective divide）</strong>：投影之后，把 <code>(x, y, z)</code> 除以 <code>w</code>。透视矩阵让 <code>w = −z_eye</code>，所以离相机越远（<code>−z</code> 越大），<code>w</code> 越大，<code>x/w</code> 和 <code>y/w</code> 越小——物体自然向中心收缩。这就是透视的数学本质。</p>' +
        '<p><strong>裁剪空间与 NDC</strong>：投影矩阵输出的是<strong>裁剪空间（clip space）</strong>坐标，除以 <code>w</code> 后得到 <strong>NDC（Normalized Device Coordinates，标准化设备坐标）</strong>。标准并不统一：OpenGL / WebGL 的 NDC 是 <code>x, y, z ∈ [-1, 1]</code>；WebGPU 的 NDC 是 <code>x, y ∈ [-1, 1]</code>、<code>z ∈ [0, 1]</code>；Direct3D 的 NDC 也是 <code>z ∈ [0, 1]</code>（且传统上使用左手系）。<strong>gfx 的实现</strong>：GL 后端沿用 OpenGL 的 <code>[-1, 1]</code>；WebGPU 后端的主相机路径复用同一套 <code>computeCameraMatrix</code> 投影矩阵，辅助通道（如平面反射预通道 <code>renderMaterialDrawsTo</code>）则通过 <code>toWebGpuClipProjection</code>（<code>packages/gfx/src/renderer/gpu/index.ts</code>）把裁剪空间 z 重映射到 WebGPU 的 <code>[0, 1]</code>（<code>z′ = 0.5·z + 0.5·w</code>）。</p>' +
        '<div class="callout"><div class="callout-title">纹理坐标原点</div><p>标准约定也不同：WebGL / OpenGL 的纹理坐标 <code>(0, 0)</code> 在<strong>左下角</strong>；WebGPU 的纹理坐标 <code>(0, 0)</code> 在<strong>左上角</strong>；而 HTML 图片 / Canvas 的像素原点在左上角。gfx 的 GL 路径上传图片时不翻转 Y，而是在 UV 上补偿（例如 billboard 用 <code>v = 0</code> 对应世界顶部，见 <code>packages/gfx/src/components/3d/primitives/billboard.ts</code>）；WebGPU 的左上角原点与图片一致，不需要额外翻转。</p></div>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>齐次坐标：3×3 矩阵、w 与透视除法</h3><span class="demo-hint">打开“透视行”观察 ÷ w</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch03-homo-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>琥珀：原始点；紫：M·p（未除 w）；青：除以 w 后的结果</span><span>除以 w 就是沿原点射线缩放</span></div>' +
        '</div>' +
        '<div class="controls" id="ch03-homo-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch03-homo-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>4. 旋转矩阵</h3>' +
        '<p>2D 旋转矩阵可以从基向量直接推导：<code>e₁ = (1,0)</code> 旋转 θ 后变成 <code>(cos θ, sin θ)</code>，<code>e₂ = (0,1)</code> 变成 <code>(−sin θ, cos θ)</code>。把这两列拼起来：</p>' +
        '<div class="formula">' +
        'R(θ) = [ cos θ  −sin θ ]<br>' +
        '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[ sin θ   cos θ ]' +
        '</div>' +
        '<p>3D 中分别绕 X、Y、Z 轴旋转。下面的矩阵是<strong>右手系（right-handed coordinate system：x 向右、y 向上、z 指向观察者）</strong>下的标准形式：正角度表示从轴的正方向看向原点时逆时针旋转（右手定则）。OpenGL / WebGL 的视图空间是右手系；WebGPU 只规定 NDC，视图空间手性由应用选择（常见仍是右手系）；左手系（如传统 Direct3D）的旋转矩阵符号会相反。gfx 的 <code>Mat4x4f.rotateX/Y/Z</code> 与这里的右手系标准一致；gfx 的 3D 相机同样采用右手系：<code>+X</code> 向右、<code>+Y</code> 向上、<code>+Z</code> 指向观察者（相机看向 <code>−Z</code>）：</p>' +
        '<div class="formula">' +
        'Rx(θ) = [ 1   0      0    ]&nbsp;&nbsp;&nbsp;Ry(θ) = [  cos θ  0  sin θ ]&nbsp;&nbsp;&nbsp;Rz(θ) = [ cos θ  −sin θ  0 ]<br>' +
        '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[ 0  cos θ  −sin θ ]&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[   0    1    0   ]&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[ sin θ   cos θ  0 ]<br>' +
        '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[ 0  sin θ   cos θ ]&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[ −sin θ  0  cos θ ]&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[   0      0     1 ]' +
        '</div>' +
        '<p>旋转矩阵是<strong>正交矩阵（orthogonal matrix）</strong>：列向量都是单位向量且两两垂直。因此 <code>R⁻¹ = Rᵀ</code>（转置 transpose），<code>det(R) = 1</code>。求逆只需要转置，非常便宜；它也保持长度和夹角不变。</p>' +
        '<p><strong>欧拉角（Euler angles）</strong>：用三个角度表示 3D 旋转时，组合顺序是一个约定（内旋/外旋、yaw-pitch-roll 等）。<strong>gfx 的选择</strong>：<code>localMatrix</code> 按 <code>T · Rx · Ry · Rz · S</code> 组合，顺序不同结果不同。欧拉角有一个著名问题叫<strong>万向节死锁（gimbal lock）</strong>：当某个旋转角让两个轴重合时，会丢失一个自由度。需要平滑插值或避免死锁时，可以用<strong>四元数（quaternion）</strong>（<code>packages/math/src/quat.ts</code>）。gfx 的 <code>Quatf.fromEuler(x, y, z)</code> 与 <code>toEuler()</code> 同样采用 <code>Rx · Ry · Rz</code> 顺序（非万向节死锁时互为精确逆运算）；<code>Quatf.fromMat4(m)</code> 用 Shepperd 方法从纯旋转矩阵恢复四元数（<code>q</code> 与 <code>−q</code> 表示同一个旋转）。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>5. 投影矩阵</h3>' +
        '<p>投影矩阵把相机看到的 3D 空间映射到<strong>裁剪空间（clip space）</strong>，再经透视除法得到 <strong>NDC（Normalized Device Coordinates，标准化设备坐标）</strong>，之后 GPU（图形处理器）把 NDC 映射到屏幕。NDC 的范围是 API 约定：OpenGL / WebGL 是 <code>x, y, z ∈ [-1, 1]</code>；WebGPU 是 <code>x, y ∈ [-1, 1]</code>、<code>z ∈ [0, 1]</code>；Direct3D 是 <code>z ∈ [0, 1]</code>。下面先给出 OpenGL / WebGL 的标准形式，再说明 gfx 的实现。</p>' +
        '<p><strong>正交投影（orthographic projection）</strong> <code>ortho(l, r, b, t, n, f)</code>：把一个长方体映射到 NDC，<code>w</code> 保持 1，没有近大远小。OpenGL 约定下（<code>z_eye = −n</code> 映射到 <code>−1</code>，<code>z_eye = −f</code> 映射到 <code>+1</code>）：</p>' +
        '<div class="formula">' +
        'x_ndc = &nbsp;2/(r−l) · x − (r+l)/(r−l)<br>' +
        'y_ndc = &nbsp;2/(t−b) · y − (t+b)/(t−b)<br>' +
        'z_ndc = −2/(f−n) · z − (f+n)/(f−n)' +
        '</div>' +
        '<p><strong>透视投影（perspective projection）</strong> <code>perspective(fov, aspect, near, far)</code>：把<strong>视锥（frustum：相机能看到的四棱台范围）</strong>映射到 NDC。令 <code>f = 1 / tan(fov/2)</code>：</p>' +
        '<div class="formula">' +
        'clip.x = (f / aspect) · x<br>' +
        'clip.y = f · y<br>' +
        'clip.z = ((far+near)/(near−far)) · z + 2·far·near/(near−far)<br>' +
        'clip.w = <span class="hl">−z</span>' +
        '</div>' +
        '<p>除以 <code>w</code> 之后：<code>x_ndc = (f/aspect)·x / (−z)</code>，<code>y_ndc = f·y / (−z)</code>。<code>z</code> 越负（越远），分母越大，结果越靠近 0。</p>' +
        '<p><strong>API 差异</strong>：上面的透视矩阵是 OpenGL / WebGL 的右手系形式（相机看向 <code>−z</code>，<code>w = −z</code>，NDC z ∈ <code>[-1, 1]</code>）。WebGPU 的 NDC z 是 <code>[0, 1]</code>，需要把 z 重映射（例如 <code>z_ndc_webgpu = (z_ndc_gl + 1) / 2</code>，或在投影矩阵里直接使用 <code>[0, 1]</code> 的 z 行）；Direct3D 传统上使用左手系（<code>w = z</code>）和 <code>[0, 1]</code> 的 z。<strong>gfx 的实现</strong>：<code>Mat4x4f.perspective</code> 和 <code>ortho</code> 采用 OpenGL / WebGL 形式；GL 后端直接使用；WebGPU 后端的主相机路径复用同一投影矩阵，辅助通道（平面反射预通道）通过 <code>toWebGpuClipProjection</code> 做 <code>z′ = 0.5·z + 0.5·w</code> 的重映射以适配 <code>[0, 1]</code>。</p>' +
        '<p><strong>数值例子</strong>：<code>fov = 60°</code>，<code>aspect = 16/9</code>，点 <code>(1, 1, −5)</code>。则 <code>f = 1/tan 30° = 1.732</code>，<code>clip = (0.974, 1.732, 4.23, 5)</code>，<code>NDC = (0.195, 0.346, 0.846)</code>。在 640×360 的屏幕上，像素坐标是 <code>(382.4, 117.6)</code>。在 WebGPU 的 <code>[0, 1]</code> NDC 中，同一个点的 z 会重映射为 <code>(0.846 + 1) / 2 = 0.923</code>。</p>' +
        PERSP_SVG +
        '<div class="callout"><div class="callout-title">gfx 的 2D 相机是 gfx 的选择</div><p>Canvas 2D 和 DOM 的屏幕坐标是<strong>左上角原点、y 向下</strong>。gfx 的 2D 相机（<code>computeCameraMatrix</code>，<code>packages/gfx/src/camera.ts</code>）则把世界原点放在画布中心、y 向上，用 <code>ortho(x ± W/(2·zoom), y ± H/(2·zoom), −1000, 1000)</code> 实现。这是 gfx 的实现选择，不是 2D 的通用约定；写 2D 数学时一定要先确认坐标系的原点和 y 轴方向。</p></div>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>透视投影：从 3D 点到屏幕像素</h3><span class="demo-hint">拖动滑块改变点与 fov</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch03-proj-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>左：俯视图（x 与深度），视锥与点 P</span><span>右：NDC 屏幕（640×360）</span></div>' +
        '</div>' +
        '<div class="controls" id="ch03-proj-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch03-proj-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>6. 源码里的矩阵运算</h3>' +
        '<p>标准矩阵乘法与列主序存储就是上面这些；下面是 <strong>gfx 的实现</strong>：<code>Mat4x4f.multiply</code> 和 <code>multiplyVec4</code> 直接体现了列主序——<code>result[j * 4 + i]</code> 是第 j 列第 i 行，<code>multiplyVec4</code> 用 <code>m[0]</code>、<code>m[4]</code>、<code>m[8]</code>、<code>m[12]</code> 取第一行，它们正好是每一列的第 0 个元素。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是两个 4×4 矩阵 A、B（列主序 <code>Float32Array</code>）；步骤是双重循环 i、j，把 A 的第 i 行和 B 的第 j 列对应元素相乘再相加，写到 <code>result[j * 4 + i]</code>；输出是新的 <code>Mat4x4f</code>。<code>multiplyVec4</code> 同理，用 <code>m[0], m[4], m[8], m[12]</code> 取第一行。</p>' +
        '</div>' +
        T.code(
          [
            '  multiply(m: Mat4x4f): Mat4x4f {',
            '    const a = this.source',
            '    const b = m.source',
            '    const result = new Float32Array(16)',
            '    for (let i = 0; i < 4; i++) {',
            '      for (let j = 0; j < 4; j++) {',
            '        // 第 j 列第 i 行 = A 的第 i 行 · B 的第 j 列',
            '        result[j * 4 + i] =',
            '          a[0 * 4 + i] * b[j * 4 + 0] +',
            '          a[1 * 4 + i] * b[j * 4 + 1] +',
            '          a[2 * 4 + i] * b[j * 4 + 2] +',
            '          a[3 * 4 + i] * b[j * 4 + 3]',
            '      }',
            '    }',
            '    return new Mat4x4f(result)',
            '  }',
            '  multiplyVec4(v: Vec4f): Vec4f {',
            '    const m = this.source',
            '    // 列主序：m[0], m[4], m[8], m[12] 是第一行',
            '    return new Vec4f(',
            '      m[0] * v.x + m[4] * v.y + m[8] * v.z + m[12] * v.w,',
            '      // ... 其余 3 行同理',
            '    )',
            '  }',
          ].join('\n'),
          { file: 'packages/math/src/mat4x4.ts', lines: '30-56', title: '列主序的矩阵乘法与向量乘法' }
        ) +
        '<div class="prose">' +
        '<p>标准透视 / 正交投影公式的逐项翻译（OpenGL / WebGL 形式）。注意透视矩阵第三列底部的 <code>-1</code>：它让 <code>clip.w = −z</code>，这是透视除法的来源；WebGPU 的 <code>[0, 1]</code> NDC 需要不同的 z 行。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是 <code>fov / aspect / near / far</code>（或 <code>left / right / bottom / top / near / far</code>）；步骤是把视锥的边界换算成矩阵系数，透视矩阵第三列底部的 <code>-1</code> 让 <code>clip.w = −z</code>；输出是 4×4 投影矩阵。</p>' +
        '</div>' +
        T.code(
          [
            '  static perspective(fov: number, aspect: number, near: number, far: number): Mat4x4f {',
            '    const f = 1.0 / Math.tan(fov / 2)',
            '    const nf = 1 / (near - far)',
            '    return new Mat4x4f([',
            '      f / aspect, 0, 0, 0,',
            '      0, f, 0, 0,',
            '      0, 0, (far + near) * nf, -1,',
            '      0, 0, 2 * far * near * nf, 0',
            '    ])',
            '  }',
            '',
            '  // ... ortho 同理：把 [left,right]×[bottom,top]×[near,far] 映射到 NDC',
            '  static ortho(left: number, right: number, bottom: number, top: number, near: number, far: number): Mat4x4f {',
            '    return new Mat4x4f([',
            '      2 / (right - left), 0, 0, 0,',
            '      0, 2 / (top - bottom), 0, 0,',
            '      0, 0, -2 / (far - near), 0,',
            '      -(right + left) / (right - left),',
            '      -(top + bottom) / (top - bottom),',
            '      -(far + near) / (far - near), 1',
            '    ])',
            '  }',
          ].join('\n'),
          { file: 'packages/math/src/mat4x4.ts', lines: '280-290, 308-322', title: 'perspective 与 ortho' }
        ) +
        '<div class="prose">' +
        '<p>标准右手系 <code>lookAt</code> 视图矩阵（OpenGL 约定）把相机放到 <code>eye</code> 并看向 <code>target</code>：前三列是相机的右、上、后三个轴，最后一列用点积把相机位置平移到原点。gfx 的实现与标准一致：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是相机位置 <code>eye</code>、看向的 <code>target</code>、上方向 <code>up</code>；步骤是用减法 / 叉积（cross product）/ 归一化（normalize）算出相机的右、上、后三个轴，再用点积（dot product）把相机位置平移到原点；输出是视图矩阵。</p>' +
        '</div>' +
        T.code(
          [
            '  static lookAt(eye: Vec3f, target: Vec3f, up: Vec3f): Mat4x4f {',
            '    const zAxis = eye.subtract(target).normalize()',
            '    const xAxis = up.cross(zAxis).normalize()',
            '    const yAxis = zAxis.cross(xAxis)',
            '',
            '    return new Mat4x4f([',
            '      xAxis.x, yAxis.x, zAxis.x, 0,',
            '      xAxis.y, yAxis.y, zAxis.y, 0,',
            '      xAxis.z, yAxis.z, zAxis.z, 0,',
            '      -xAxis.dot(eye), -yAxis.dot(eye), -zAxis.dot(eye), 1',
            '    ])',
            '  }',
          ].join('\n'),
          { file: 'packages/math/src/mat4x4.ts', lines: '324-335', title: 'lookAt：视图矩阵' }
        ) +
        '<div class="prose">' +
        '<p><strong>gfx 的实现</strong>：<code>localMatrix</code> 把 gfx 选择的 <code>T · Rx · Ry · Rz · S</code> 顺序展开成闭式——先算出旋转矩阵 <code>R = Rx · Ry · Rz</code>，再按列乘上缩放，最后把平移放进最后一列（<code>tx, ty, tz, 1</code>）。这个顺序是 gfx 的约定，不是欧拉角的标准顺序。另外，<code>TransformStack.currentMatrix()</code>（以及 <code>Renderer.getCurrentMatrix()</code>）直接返回当前组合好的世界矩阵，不分配快照对象，适合每帧读取变换的场景；2D 组件则通过 <code>composeLocal2D</code> 把局部 <code>T·Rz·S</code> 乘到父级世界矩阵上（<code>M_parent · localMatrix(...)</code>），而不是用分解字段重建，避免非均匀父缩放加子旋转时丢掉剪切。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是平移 <code>tx/ty/tz</code>、旋转 <code>rotationX/Y/Z</code>、缩放 <code>scaleX/Y/Z</code>；步骤是先算 <code>R = Rx·Ry·Rz</code> 的 9 个元素，再按列乘上缩放，最后把平移放进最后一列；输出是列主序的 4×4 局部矩阵（从右往左执行：先缩放、再旋转、最后平移）。</p>' +
        '</div>' +
        T.code(
          [
            'export function localMatrix(transform: {',
            '  tx?: number; ty?: number; tz?: number',
            '  rotationX?: number; rotationY?: number; rotationZ?: number',
            '  scaleX?: number; scaleY?: number; scaleZ?: number',
            '}): Mat4x4f {',
            '  // ... 取出 tx/ty/tz、rotationX/Y/Z、scaleX/Y/Z',
            '  // R = Rx · Ry · Rz（行主序的 9 个元素）',
            '  const r00 = cb * cc',
            '  const r01 = -cb * sc',
            '  const r02 = sb',
            '  // ... r10..r22 同理',
            '  // 列主序存储：每列乘上对应缩放，再把平移放进最后一列',
            '  return new Mat4x4f([',
            '    r00 * sx, r10 * sx, r20 * sx, 0,',
            '    r01 * sy, r11 * sy, r21 * sy, 0,',
            '    r02 * sz, r12 * sz, r22 * sz, 0,',
            '    tx, ty, tz, 1,',
            '  ])',
            '}',
          ].join('\n'),
          { file: 'packages/gfx/src/transform-stack.ts', lines: '56-108', title: 'localMatrix：T · Rx · Ry · Rz · S' }
        ) +

        '<div class="callout"><div class="callout-title">标准约定 vs gfx 实现（速查）</div>' +
        '<ul>' +
        '<li><strong>NDC z</strong>：OpenGL / WebGL 是 <code>[-1, 1]</code>；WebGPU 是 <code>[0, 1]</code>。<code>Mat4x4f.perspective/ortho</code> 是 OpenGL 形式：GL 后端直接使用；WebGPU 主相机路径也复用该矩阵，辅助通道用 <code>toWebGpuClipProjection</code> 把裁剪空间 z 重映射到 <code>[0, 1]</code>。</li>' +
        '<li><strong>纹理原点</strong>：WebGL 纹理 <code>(0, 0)</code> 在左下角；WebGPU 在左上角；图片在左上角。gfx 的 GL 路径不翻转图片、在 UV 上补偿；WebGPU 与图片一致。</li>' +
        '<li><strong>2D 相机</strong>：Canvas 2D / DOM 是左上角原点、y 向下；gfx 的 2D 相机是中心原点、y 向上（gfx 的选择）。</li>' +
        '<li><strong>颜色输出</strong>：标准 sRGB（标准红绿蓝色彩空间）传输函数是分段曲线（<code>c ≤ 0.0031308</code> 时 <code>12.92·c</code>，否则 <code>1.055·c^(1/2.4) − 0.055</code>），ACES（一种电影工业常用的色调映射）是常用的电影色调映射。gfx 默认在 ACES 近似后做 <code>1/1.15</code> 的 gamma 提升；设置 <code>colorSpace: \'srgb\'</code> 后才使用标准 sRGB 曲线（并要求宿主传入线性颜色）。</li>' +
        '<li><strong>混合</strong>：标准混合方程是 <code>out = src·S + dst·D</code>（Porter-Duff（一种标准的 alpha 混合模型）source-over、additive、multiply、screen 等）。gfx 用 <code>blendFuncSeparate</code> 映射这些模式（normal: <code>src-alpha / one-minus-src-alpha</code>；additive: <code>src-alpha / one</code>；multiply: <code>dst / one-minus-src-alpha</code>；screen: <code>one / one-minus-src</code>），WebGPU 后端用等价的 <code>GPUBlendState</code>。材质通道里 <code>normal</code> 模式只在材质标记 <code>transparent</code> 时启用混合，非 normal 模式总是启用。</li>' +
        '<li><strong>WebGL 版本</strong>：WebGL 1.0 与 WebGL 2.0 都是标准；gfx 把 WebGL1 路径标记为 frozen、优先使用 WebGL2，这是 gfx 的工程策略，不是 WebGL 规范的要求。</li>' +
        '<li><strong>着色器与绑定</strong>：GLSL ES 1.00（OpenGL 着色语言）用 <code>attribute</code>/<code>varying</code>/<code>gl_FragColor</code> 和独立 uniform；GLSL ES 3.00 用 <code>in</code>/<code>out</code>、<code>texture()</code>，可用 UBO（Uniform Buffer Object，统一缓冲对象；<code>std140</code> 是它的内存布局规则）；WGSL（WebGPU 着色语言）用 <code>@location</code>/<code>@builtin</code>、<code>textureSample</code>，资源通过 bind group 与 sampler 对象绑定。数学相同，绑定模型不同。</li>' +
        '</ul></div>' +

        '<div class="prose"><h3>术语速查</h3></div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">basis vector</div><h4>基向量</h4><p>坐标轴上的单位向量 <code>e₁=(1,0)</code>、<code>e₂=(0,1)</code>；矩阵的列就是它们变换后的位置。</p></div>' +
        '<div class="card"><div class="card-tag">linear / affine</div><h4>线性变换 / 仿射变换</h4><p>线性变换保持原点不动（旋转、缩放、剪切）；仿射变换 = 线性变换 + 平移。</p></div>' +
        '<div class="card"><div class="card-tag">homogeneous</div><h4>齐次坐标</h4><p>多加一个 <code>w</code> 分量（点 w=1，方向 w=0），把平移也变成矩阵乘法。</p></div>' +
        '<div class="card"><div class="card-tag">clip / NDC</div><h4>裁剪空间 / 标准化设备坐标</h4><p>投影矩阵输出裁剪空间；除以 w 得到 NDC，再映射到屏幕像素。</p></div>' +
        '<div class="card"><div class="card-tag">perspective divide</div><h4>透视除法</h4><p>把 <code>(x, y, z)</code> 除以 <code>w</code>；透视矩阵让 <code>w = −z</code>，远处物体自然变小。</p></div>' +
        '<div class="card"><div class="card-tag">column-major</div><h4>列主序 / 行主序</h4><p>列主序按列连续存储 <code>m[col*4+row]</code>（OpenGL / WebGL / WGSL 默认）；行主序按行存（DirectX / HLSL 传统）。</p></div>' +
        '<div class="card"><div class="card-tag">determinant</div><h4>行列式 / 正交矩阵</h4><p>行列式是面积缩放倍数；正交矩阵的列两两垂直且长度为 1，旋转矩阵求逆只需转置。</p></div>' +
        '<div class="card"><div class="card-tag">Euler / quaternion</div><h4>欧拉角 / 四元数</h4><p>欧拉角用三个角度表示旋转，顺序是约定，可能遇到万向节死锁；四元数适合平滑插值。</p></div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>矩阵的列 = 基向量被映射后的位置；<code>Mv</code> 是列向量的线性组合。</li>' +
        '<li>矩阵乘法 = 复合变换，顺序不能交换；gfx 的 <code>localMatrix</code> 选择 <code>T·Rx·Ry·Rz·S</code>（从右往左执行），这是 gfx 的约定。</li>' +
        '<li>列主序（OpenGL / GLSL / WebGL / WGSL 默认）：<code>m[col * 4 + row]</code>；平移在最后一列 <code>m[12..14]</code>。</li>' +
        '<li>齐次坐标用 <code>w</code> 区分点（1）与方向（0）；透视除法 <code>(x/w, y/w, z/w)</code> 让远处的物体变小。</li>' +
        '<li>旋转矩阵正交，<code>R⁻¹ = Rᵀ</code>；投影矩阵把视锥映射到 NDC——OpenGL / WebGL 是 <code>[-1, 1]³</code>，WebGPU 是 <code>[-1, 1]² × [0, 1]</code>。</li>' +
        '<li>gfx 的 2D 相机（中心原点、y 向上）是 gfx 的选择；Canvas 2D / DOM 是左上角原点、y 向下。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      initMatrixDemo(root);
      initComposeDemo(root);
      initMultiplyDemo(root);
      initHomogeneousDemo(root);
      initProjectionDemo(root);
    },
  });

  // -------------------------------------------------------------------------
  // Demo A — 2x2 matrix as a linear transformation
  // -------------------------------------------------------------------------

  function initMatrixDemo(root) {
    var canvas = root.querySelector('#ch03-matrix-canvas');
    var readout = root.querySelector('#ch03-matrix-readout');
    var controlsEl = root.querySelector('#ch03-matrix-controls');
    if (!canvas) return;

    var state = { a: 1, b: 0, c: 0, d: 1, drag: null };
    var view = { ox: 0, oy: 0, scale: 40 };
    var ctl = null;

    function layout(w, h) {
      view.ox = w / 2;
      view.oy = h / 2;
      view.scale = Math.min(w / 12, h / 10);
    }
    function toScreen(x, y) { return [view.ox + x * view.scale, view.oy - y * view.scale]; }
    function toWorld(sx, sy) { return { x: (sx - view.ox) / view.scale, y: (view.oy - sy) / view.scale }; }
    function apply(x, y) { return { x: state.a * x + state.c * y, y: state.b * x + state.d * y }; }

    function draw(ctx, w, h) {
      layout(w, h);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, w, h);

      // original grid
      ctx.save();
      ctx.strokeStyle = 'rgba(147,164,195,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (var k = -6; k <= 6; k++) {
        var p1 = toScreen(k, -6), p2 = toScreen(k, 6);
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        var p3 = toScreen(-6, k), p4 = toScreen(6, k);
        ctx.moveTo(p3[0], p3[1]);
        ctx.lineTo(p4[0], p4[1]);
      }
      ctx.stroke();
      ctx.restore();

      // transformed grid
      ctx.save();
      ctx.lineWidth = 1;
      for (var k2 = -6; k2 <= 6; k2++) {
        var q1 = apply(k2, -6), q2 = apply(k2, 6);
        var s1 = toScreen(q1.x, q1.y), s2 = toScreen(q2.x, q2.y);
        ctx.strokeStyle = 'rgba(124,92,255,0.22)';
        ctx.beginPath();
        ctx.moveTo(s1[0], s1[1]);
        ctx.lineTo(s2[0], s2[1]);
        ctx.stroke();

        var q3 = apply(-6, k2), q4 = apply(6, k2);
        var s3 = toScreen(q3.x, q3.y), s4 = toScreen(q4.x, q4.y);
        ctx.strokeStyle = 'rgba(76,201,240,0.22)';
        ctx.beginPath();
        ctx.moveTo(s3[0], s3[1]);
        ctx.lineTo(s4[0], s4[1]);
        ctx.stroke();
      }
      ctx.restore();

      // original unit square
      var o0 = toScreen(0, 0), o1 = toScreen(1, 0), o2 = toScreen(1, 1), o3 = toScreen(0, 1);
      ctx.save();
      ctx.strokeStyle = 'rgba(147,164,195,0.35)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(o0[0], o0[1]);
      ctx.lineTo(o1[0], o1[1]);
      ctx.lineTo(o2[0], o2[1]);
      ctx.lineTo(o3[0], o3[1]);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();

      // transformed unit square
      var c1 = apply(1, 0), c2 = apply(1, 1), c3 = apply(0, 1);
      var t0 = toScreen(0, 0), t1 = toScreen(c1.x, c1.y), t2 = toScreen(c2.x, c2.y), t3 = toScreen(c3.x, c3.y);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(t0[0], t0[1]);
      ctx.lineTo(t1[0], t1[1]);
      ctx.lineTo(t2[0], t2[1]);
      ctx.lineTo(t3[0], t3[1]);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,183,3,0.16)';
      ctx.fill();
      ctx.strokeStyle = C.amber;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.restore();

      // basis vectors
      var e1 = toScreen(state.a, state.b), e2 = toScreen(state.c, state.d);
      T.arrow(ctx, t0[0], t0[1], e1[0], e1[1], C.cyan, 2.5);
      T.arrow(ctx, t0[0], t0[1], e2[0], e2[1], C.violet, 2.5);
      drawTip(ctx, e1[0], e1[1], C.cyan);
      drawTip(ctx, e2[0], e2[1], C.violet);
      drawLabel(ctx, "e1'", e1[0] + 10, e1[1] - 10, C.cyan, 'left');
      drawLabel(ctx, "e2'", e2[0] + 10, e2[1] - 10, C.violet, 'left');

      var det = state.a * state.d - state.b * state.c;
      drawLabel(ctx, 'det = ' + T.fmt(det, 2), 14, 20, det >= 0 ? C.green : C.red, 'left');
      drawLabel(ctx, '面积缩放 = |det| = ' + T.fmt(Math.abs(det), 2), 14, 38, C.amber, 'left');
    }

    function updateReadout() {
      var det = state.a * state.d - state.b * state.c;
      var rows = [[state.a, state.c], [state.b, state.d]];
      var orient = det > 0.001 ? '保持定向' : (det < -0.001 ? '翻转定向（镜像）' : '压扁（不可逆）');
      var orientCls = det > 0.001 ? 'good' : (det < -0.001 ? 'warn' : 'bad');
      readout.innerHTML =
        '<span class="kv"><span class="k">M =</span></span>' + matrix2Html(rows) +
        '<span class="kv"><span class="k">det</span><span class="v ' + orientCls + '">' + T.fmt(det, 3) + '</span></span>' +
        '<span class="kv"><span class="k">面积缩放</span><span class="v">' + T.fmt(Math.abs(det), 3) + '</span></span>' +
        '<span class="kv"><span class="k">定向</span><span class="v ' + orientCls + '">' + orient + '</span></span>' +
        '<span class="kv"><span class="k">e1 →</span><span class="v">(' + T.fmt(state.a, 2) + ', ' + T.fmt(state.b, 2) + ')</span></span>' +
        '<span class="kv"><span class="k">e2 →</span><span class="v">(' + T.fmt(state.c, 2) + ', ' + T.fmt(state.d, 2) + ')</span></span>';
    }

    var c2d = T.canvas2d(canvas, function (ctx, w, h) {
      draw(ctx, w, h);
    }, { animate: false });

    function setMatrix(a, b, c, d) {
      state.a = a;
      state.b = b;
      state.c = c;
      state.d = d;
      if (ctl) {
        ctl.set('a', a);
        ctl.set('b', b);
        ctl.set('c', c);
        ctl.set('d', d);
      }
      updateReadout();
      c2d.redraw();
    }

    ctl = T.controls(controlsEl, [
      {
        type: 'select', name: 'preset', label: '预设', value: 'identity',
        options: [
          { value: 'identity', label: '单位矩阵' },
          { value: 'rotate45', label: '旋转 45°' },
          { value: 'scale', label: '缩放 (1.5, 0.5)' },
          { value: 'shear', label: '剪切' },
          { value: 'mirror', label: '镜像 (x → −x)' },
          { value: 'custom', label: '自定义' },
        ],
        onInput: function (v) {
          if (v === 'identity') setMatrix(1, 0, 0, 1);
          else if (v === 'rotate45') { var c = Math.SQRT1_2; setMatrix(c, c, -c, c); }
          else if (v === 'scale') setMatrix(1.5, 0, 0, 0.5);
          else if (v === 'shear') setMatrix(1, 0, 1, 1);
          else if (v === 'mirror') setMatrix(-1, 0, 0, 1);
          if (ctl) ctl.set('preset', v);
        },
      },
      {
        type: 'slider', name: 'a', label: 'a（e1 的 x）', min: -2, max: 2, step: 0.001, value: 1,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.a = v; if (ctl) ctl.set('preset', 'custom'); updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'b', label: 'b（e1 的 y）', min: -2, max: 2, step: 0.001, value: 0,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.b = v; if (ctl) ctl.set('preset', 'custom'); updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'c', label: 'c（e2 的 x）', min: -2, max: 2, step: 0.001, value: 0,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.c = v; if (ctl) ctl.set('preset', 'custom'); updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'd', label: 'd（e2 的 y）', min: -2, max: 2, step: 0.001, value: 1,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.d = v; if (ctl) ctl.set('preset', 'custom'); updateReadout(); c2d.redraw(); },
      },
    ]);

    function pointerPos(e) {
      var rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }
    function pick(sx, sy) {
      var e1 = toScreen(state.a, state.b), e2 = toScreen(state.c, state.d);
      var d1 = Math.hypot(sx - e1[0], sy - e1[1]);
      var d2 = Math.hypot(sx - e2[0], sy - e2[1]);
      return d1 <= d2 ? 'e1' : 'e2';
    }

    canvas.addEventListener('pointerdown', function (e) {
      layout(c2d.width, c2d.height);
      var p = pointerPos(e);
      state.drag = pick(p.x, p.y);
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!state.drag) return;
      layout(c2d.width, c2d.height);
      var p = pointerPos(e);
      var wpt = toWorld(p.x, p.y);
      var x = T.clamp(wpt.x, -2, 2);
      var y = T.clamp(wpt.y, -2, 2);
      if (state.drag === 'e1') {
        state.a = x;
        state.b = y;
        if (ctl) { ctl.set('a', x); ctl.set('b', y); ctl.set('preset', 'custom'); }
      } else {
        state.c = x;
        state.d = y;
        if (ctl) { ctl.set('c', x); ctl.set('d', y); ctl.set('preset', 'custom'); }
      }
      updateReadout();
      c2d.redraw();
    });
    function endDrag(e) {
      if (!state.drag) return;
      state.drag = null;
      if (canvas.releasePointerCapture) {
        try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      }
    }
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    updateReadout();
  }

  // -------------------------------------------------------------------------
  // Demo B — composition order
  // -------------------------------------------------------------------------

  function initComposeDemo(root) {
    var canvas = root.querySelector('#ch03-compose-canvas');
    var readout = root.querySelector('#ch03-compose-readout');
    var controlsEl = root.querySelector('#ch03-compose-controls');
    if (!canvas) return;

    var M4 = T.math.M4;
    var state = { rot: 45, tx: 2, ty: 1, scale: 1, order: 'TRS' };
    var view = { ox: 0, oy: 0, scale: 40 };
    var SHAPE = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.1], [0, 0.6], [-0.5, 0.1]];

    function layout(w, h) {
      view.ox = w / 2;
      view.oy = h / 2;
      view.scale = Math.min(w / 12, h / 10);
    }
    function toScreen(x, y) { return [view.ox + x * view.scale, view.oy - y * view.scale]; }

    function buildMatrix() {
      var R = M4.rotateZ(T.deg(state.rot));
      var Tt = M4.translate(state.tx, state.ty, 0);
      var S = M4.scale(state.scale, state.scale, 1);
      if (state.order === 'TRS') {
        return M4.multiply(Tt, M4.multiply(R, S));
      }
      return M4.multiply(R, M4.multiply(Tt, S));
    }

    function draw(ctx, w, h) {
      layout(w, h);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, w, h);

      // grid and axes
      ctx.save();
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (var k = -6; k <= 6; k++) {
        var p1 = toScreen(k, -6), p2 = toScreen(k, 6);
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        var p3 = toScreen(-6, k), p4 = toScreen(6, k);
        ctx.moveTo(p3[0], p3[1]);
        ctx.lineTo(p4[0], p4[1]);
      }
      ctx.stroke();
      ctx.strokeStyle = C.axis;
      var ax1 = toScreen(-6, 0), ax2 = toScreen(6, 0), ay1 = toScreen(0, -6), ay2 = toScreen(0, 6);
      ctx.beginPath();
      ctx.moveTo(ax1[0], ax1[1]);
      ctx.lineTo(ax2[0], ax2[1]);
      ctx.moveTo(ay1[0], ay1[1]);
      ctx.lineTo(ay2[0], ay2[1]);
      ctx.stroke();
      ctx.restore();

      var M = buildMatrix();

      // original shape
      ctx.save();
      ctx.strokeStyle = 'rgba(147,164,195,0.35)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (var i = 0; i < SHAPE.length; i++) {
        var s = toScreen(SHAPE[i][0], SHAPE[i][1]);
        if (i === 0) ctx.moveTo(s[0], s[1]); else ctx.lineTo(s[0], s[1]);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.restore();

      // transformed shape
      ctx.save();
      ctx.beginPath();
      for (var j = 0; j < SHAPE.length; j++) {
        var q = M4.transformPoint(M, SHAPE[j][0], SHAPE[j][1], 0);
        var sp = toScreen(q[0], q[1]);
        if (j === 0) ctx.moveTo(sp[0], sp[1]); else ctx.lineTo(sp[0], sp[1]);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(76,201,240,0.18)';
      ctx.fill();
      ctx.strokeStyle = C.cyan;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      // translation vector
      var oS = toScreen(0, 0);
      var tS = toScreen(state.tx, state.ty);
      if (Math.hypot(state.tx, state.ty) > 0.01) {
        ctx.save();
        ctx.setLineDash([5, 4]);
        T.arrow(ctx, oS[0], oS[1], tS[0], tS[1], 'rgba(255,183,3,0.85)', 1.8);
        ctx.restore();
        drawLabel(ctx, 'T', tS[0] + 8, tS[1] - 8, C.amber, 'left');
      }

      // object origin
      var origin = M4.transformPoint(M, 0, 0, 0);
      var oS2 = toScreen(origin[0], origin[1]);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,183,3,0.5)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(oS[0], oS[1]);
      ctx.lineTo(oS2[0], oS2[1]);
      ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.arc(oS2[0], oS2[1], 5, 0, Math.PI * 2);
      ctx.fillStyle = C.amber;
      ctx.fill();
      ctx.strokeStyle = C.bg;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      if (state.order === 'RTS') {
        ctx.save();
        ctx.beginPath();
        ctx.arc(tS[0], tS[1], 5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,183,3,0.7)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }

      drawLabel(ctx, state.order === 'TRS' ? 'M = T · R · S' : 'M = R · T · S', 14, 20, C.cyan, 'left');
      drawLabel(ctx, state.order === 'TRS' ? '先缩放 → 再旋转 → 最后平移' : '先缩放 → 再平移 → 最后绕原点旋转', 14, 38, C.dim, 'left');
    }

    function updateReadout() {
      var M = buildMatrix();
      var origin = M4.transformPoint(M, 0, 0, 0);
      readout.innerHTML =
        '<span class="kv"><span class="k">M =</span></span>' + T.matrixHtml(M, [12, 13, 14]) +
        '<span class="kv"><span class="k">物体原点</span><span class="v">(' + T.fmt(origin[0], 2) + ', ' + T.fmt(origin[1], 2) + ')</span></span>' +
        '<span class="kv"><span class="k">平移</span><span class="v">(' + T.fmt(state.tx, 2) + ', ' + T.fmt(state.ty, 2) + ')</span></span>' +
        '<span class="kv"><span class="k">旋转</span><span class="v">' + T.fmt(state.rot, 0) + '°</span></span>' +
        '<span class="kv"><span class="k">缩放</span><span class="v">' + T.fmt(state.scale, 2) + '</span></span>';
    }

    var c2d = T.canvas2d(canvas, function (ctx, w, h) {
      draw(ctx, w, h);
    }, { animate: false });

    var composeCtl = T.controls(controlsEl, [
      {
        type: 'select', name: 'order', label: '乘法顺序', value: 'TRS',
        options: [
          { value: 'TRS', label: 'T · R · S（先缩放，再旋转，最后平移）' },
          { value: 'RTS', label: 'R · T · S（先缩放，再平移，最后绕原点旋转）' },
        ],
        onInput: function (v) { state.order = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'rot', label: '旋转', min: 0, max: 360, step: 1, value: 45,
        format: function (v) { return v + '°'; },
        onInput: function (v) { state.rot = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'tx', label: '平移 tx', min: -3, max: 3, step: 0.1, value: 2,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.tx = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'ty', label: '平移 ty', min: -3, max: 3, step: 0.1, value: 1,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.ty = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'scale', label: '缩放', min: 0.3, max: 2, step: 0.05, value: 1,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.scale = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'button', name: 'reset', label: '重置',
        onClick: function () {
          state.rot = 45;
          state.tx = 2;
          state.ty = 1;
          state.scale = 1;
          state.order = 'TRS';
          composeCtl.set('order', 'TRS');
          composeCtl.set('rot', 45);
          composeCtl.set('tx', 2);
          composeCtl.set('ty', 1);
          composeCtl.set('scale', 1);
          updateReadout();
          c2d.redraw();
        },
      },
    ]);

    updateReadout();
  }

  // -------------------------------------------------------------------------
  // Demo C — homogeneous coordinates and perspective divide
  // -------------------------------------------------------------------------

  function initHomogeneousDemo(root) {
    var canvas = root.querySelector('#ch03-homo-canvas');
    var readout = root.querySelector('#ch03-homo-readout');
    var controlsEl = root.querySelector('#ch03-homo-controls');
    if (!canvas) return;

    var state = { tx: 1, ty: 0.5, rot: 30, px: 1, py: 1, perspective: false };
    var view = { ox: 0, oy: 0, scale: 50 };

    function layout(w, h) {
      view.ox = w / 2;
      view.oy = h / 2;
      view.scale = Math.min(w / 12, h / 10);
    }
    function toScreen(x, y) { return [view.ox + x * view.scale, view.oy - y * view.scale]; }

    function compute() {
      var c = Math.cos(T.deg(state.rot)), s = Math.sin(T.deg(state.rot));
      var p = state.perspective ? 0.25 : 0;
      var q = state.perspective ? 0.15 : 0;
      var x1 = c * state.px - s * state.py + state.tx;
      var y1 = s * state.px + c * state.py + state.ty;
      var w = p * state.px + q * state.py + 1;
      return {
        c: c, s: s, p: p, q: q,
        x1: x1, y1: y1, w: w,
        dx: x1 / w, dy: y1 / w,
        rows: [
          [c, -s, state.tx],
          [s, c, state.ty],
          [p, q, 1],
        ],
      };
    }

    function draw(ctx, w, h) {
      layout(w, h);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, w, h);

      // grid and axes
      ctx.save();
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (var k = -6; k <= 6; k++) {
        var p1 = toScreen(k, -6), p2 = toScreen(k, 6);
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        var p3 = toScreen(-6, k), p4 = toScreen(6, k);
        ctx.moveTo(p3[0], p3[1]);
        ctx.lineTo(p4[0], p4[1]);
      }
      ctx.stroke();
      ctx.strokeStyle = C.axis;
      var ax1 = toScreen(-6, 0), ax2 = toScreen(6, 0), ay1 = toScreen(0, -6), ay2 = toScreen(0, 6);
      ctx.beginPath();
      ctx.moveTo(ax1[0], ax1[1]);
      ctx.lineTo(ax2[0], ax2[1]);
      ctx.moveTo(ay1[0], ay1[1]);
      ctx.lineTo(ay2[0], ay2[1]);
      ctx.stroke();
      ctx.restore();

      var r = compute();
      var oS = toScreen(0, 0);
      var rawS = toScreen(r.x1, r.y1);
      var divS = toScreen(r.dx, r.dy);

      // ray from origin through the raw point to the divided point
      ctx.save();
      ctx.strokeStyle = 'rgba(255,183,3,0.35)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(oS[0], oS[1]);
      ctx.lineTo(divS[0], divS[1]);
      ctx.stroke();
      ctx.restore();

      function drawSquare(cx, cy, size, fill, stroke, dash) {
        var corners = [
          [cx - size, cy - size], [cx + size, cy - size],
          [cx + size, cy + size], [cx - size, cy + size],
        ];
        ctx.save();
        ctx.beginPath();
        for (var i = 0; i < 4; i++) {
          var x = corners[i][0], y = corners[i][1];
          var tx = r.c * x - r.s * y + state.tx;
          var ty = r.s * x + r.c * y + state.ty;
          var tw = r.p * x + r.q * y + 1;
          var sp = toScreen(tx / tw, ty / tw);
          if (i === 0) ctx.moveTo(sp[0], sp[1]); else ctx.lineTo(sp[0], sp[1]);
        }
        ctx.closePath();
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1.5;
          if (dash) ctx.setLineDash(dash);
          ctx.stroke();
        }
        ctx.restore();
      }

      // original point and square (untransformed)
      ctx.save();
      ctx.beginPath();
      var origCorners = [
        [state.px - 0.25, state.py - 0.25], [state.px + 0.25, state.py - 0.25],
        [state.px + 0.25, state.py + 0.25], [state.px - 0.25, state.py + 0.25],
      ];
      for (var oi = 0; oi < 4; oi++) {
        var osp = toScreen(origCorners[oi][0], origCorners[oi][1]);
        if (oi === 0) ctx.moveTo(osp[0], osp[1]); else ctx.lineTo(osp[0], osp[1]);
      }
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255,183,3,0.6)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.restore();
      var pS = toScreen(state.px, state.py);
      ctx.save();
      ctx.beginPath();
      ctx.arc(pS[0], pS[1], 5, 0, Math.PI * 2);
      ctx.fillStyle = C.amber;
      ctx.fill();
      ctx.strokeStyle = C.bg;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      drawLabel(ctx, 'p', pS[0] + 10, pS[1] - 10, C.amber, 'left');

      // raw transformed point and square (before dividing by w)
      if (Math.abs(r.w - 1) > 1e-4) {
        ctx.save();
        ctx.beginPath();
        var corners = [
          [state.px - 0.25, state.py - 0.25], [state.px + 0.25, state.py - 0.25],
          [state.px + 0.25, state.py + 0.25], [state.px - 0.25, state.py + 0.25],
        ];
        for (var i = 0; i < 4; i++) {
          var x = corners[i][0], y = corners[i][1];
          var tx = r.c * x - r.s * y + state.tx;
          var ty = r.s * x + r.c * y + state.ty;
          var sp = toScreen(tx, ty);
          if (i === 0) ctx.moveTo(sp[0], sp[1]); else ctx.lineTo(sp[0], sp[1]);
        }
        ctx.closePath();
        ctx.strokeStyle = 'rgba(124,92,255,0.7)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.beginPath();
        ctx.arc(rawS[0], rawS[1], 5, 0, Math.PI * 2);
        ctx.strokeStyle = C.violet;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
        drawLabel(ctx, 'M·p (未除 w)', rawS[0] + 10, rawS[1] + 12, C.violet, 'left');
      }

      // divided point and square
      drawSquare(state.px, state.py, 0.25, 'rgba(76,201,240,0.16)', C.cyan, null);
      ctx.save();
      ctx.beginPath();
      ctx.arc(divS[0], divS[1], 6, 0, Math.PI * 2);
      ctx.fillStyle = C.cyan;
      ctx.fill();
      ctx.strokeStyle = C.bg;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      drawLabel(ctx, '÷ w', divS[0] + 10, divS[1] - 10, C.cyan, 'left');

      drawLabel(ctx, 'w = ' + T.fmt(r.w, 3), 14, 20, Math.abs(r.w - 1) > 1e-4 ? C.violet : C.dim, 'left');
      drawLabel(ctx, '结果 (' + T.fmt(r.dx, 2) + ', ' + T.fmt(r.dy, 2) + ')', 14, 38, C.cyan, 'left');
    }

    function updateReadout() {
      var r = compute();
      readout.innerHTML =
        '<span class="kv"><span class="k">M =</span></span>' + matrix3Html(r.rows) +
        '<span class="kv"><span class="k">p =</span><span class="v">(' + T.fmt(state.px, 2) + ', ' + T.fmt(state.py, 2) + ', 1)</span></span>' +
        '<span class="kv"><span class="k">M·p =</span><span class="v">(' + T.fmt(r.x1, 3) + ', ' + T.fmt(r.y1, 3) + ', ' + T.fmt(r.w, 3) + ')</span></span>' +
        '<span class="kv"><span class="k">÷ w =</span><span class="v good">(' + T.fmt(r.dx, 3) + ', ' + T.fmt(r.dy, 3) + ')</span></span>';
    }

    var c2d = T.canvas2d(canvas, function (ctx, w, h) {
      draw(ctx, w, h);
    }, { animate: false });

    T.controls(controlsEl, [
      {
        type: 'slider', name: 'tx', label: '平移 tx', min: -2, max: 2, step: 0.1, value: 1,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.tx = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'ty', label: '平移 ty', min: -2, max: 2, step: 0.1, value: 0.5,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.ty = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'rot', label: '旋转', min: 0, max: 360, step: 1, value: 30,
        format: function (v) { return v + '°'; },
        onInput: function (v) { state.rot = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'px', label: '点 x', min: -2, max: 2, step: 0.1, value: 1,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.px = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'py', label: '点 y', min: -2, max: 2, step: 0.1, value: 1,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.py = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'toggle', name: 'persp', label: '透视行 (w ≠ 1)', value: false,
        onInput: function (v) { state.perspective = v; updateReadout(); c2d.redraw(); },
      },
    ]);

    updateReadout();
  }

  // -------------------------------------------------------------------------
  // Demo D — perspective projection
  // -------------------------------------------------------------------------

  function initProjectionDemo(root) {
    var canvas = root.querySelector('#ch03-proj-canvas');
    var readout = root.querySelector('#ch03-proj-readout');
    var controlsEl = root.querySelector('#ch03-proj-controls');
    if (!canvas) return;

    var state = { x: 1, y: 1, z: -5, fov: 60 };
    var NEAR = 0.5;
    var FAR = 20;
    var ASPECT = 16 / 9;

    function compute() {
      var fovRad = T.deg(state.fov);
      var f = 1 / Math.tan(fovRad / 2);
      var nf = 1 / (NEAR - FAR);
      var clipX = (f / ASPECT) * state.x;
      var clipY = f * state.y;
      var clipZ = (FAR + NEAR) * nf * state.z + 2 * FAR * NEAR * nf;
      var clipW = -state.z;
      var ndcX = clipX / clipW;
      var ndcY = clipY / clipW;
      var ndcZ = clipZ / clipW;
      var screenX = (ndcX * 0.5 + 0.5) * 640;
      var screenY = (1 - (ndcY * 0.5 + 0.5)) * 360;
      var inside = clipW > 0 && Math.abs(ndcX) <= 1 && Math.abs(ndcY) <= 1 && ndcZ >= -1 && ndcZ <= 1;
      return {
        f: f, clipX: clipX, clipY: clipY, clipZ: clipZ, clipW: clipW,
        ndcX: ndcX, ndcY: ndcY, ndcZ: ndcZ,
        screenX: screenX, screenY: screenY, inside: inside,
      };
    }

    function draw(ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, w, h);

      var r = compute();
      var panelW = Math.round(w * 0.6);

      ctx.save();
      ctx.strokeStyle = 'rgba(42,63,107,0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(panelW, 12);
      ctx.lineTo(panelW, h - 12);
      ctx.stroke();
      ctx.restore();

      // ---- left: top-down view (x, depth) ----
      var maxDepth = 10.5;
      var camX = panelW / 2;
      var camY = h - 36;
      var depthScale = (h - 76) / maxDepth;
      var maxHalf = maxDepth * Math.tan(T.deg(90) / 2) * ASPECT;
      var xScale = Math.min(depthScale, (panelW / 2 - 22) / maxHalf);

      function top(x, d) { return [camX + x * xScale, camY - d * depthScale]; }

      var cam = top(0, 0);
      var halfAtMax = maxDepth * Math.tan(T.deg(state.fov) / 2) * ASPECT;
      var fl = top(-halfAtMax, maxDepth), fr = top(halfAtMax, maxDepth);

      // optical axis
      ctx.save();
      ctx.strokeStyle = 'rgba(147,164,195,0.2)';
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cam[0], cam[1]);
      ctx.lineTo(cam[0], cam[1] - maxDepth * depthScale);
      ctx.stroke();
      ctx.restore();

      // frustum edges
      ctx.save();
      ctx.strokeStyle = 'rgba(76,201,240,0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cam[0], cam[1]);
      ctx.lineTo(fl[0], fl[1]);
      ctx.moveTo(cam[0], cam[1]);
      ctx.lineTo(fr[0], fr[1]);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(76,201,240,0.35)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(fl[0], fl[1]);
      ctx.lineTo(fr[0], fr[1]);
      ctx.stroke();
      ctx.restore();

      // near plane
      var halfNear = NEAR * Math.tan(T.deg(state.fov) / 2) * ASPECT;
      var nl = top(-halfNear, NEAR), nr = top(halfNear, NEAR);
      ctx.save();
      ctx.strokeStyle = C.amber;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(nl[0], nl[1]);
      ctx.lineTo(nr[0], nr[1]);
      ctx.stroke();
      ctx.restore();
      drawLabel(ctx, 'near', nr[0] + 6, nr[1], C.amber, 'left');
      var farRight = fr[0] > panelW - 40;
      drawLabel(ctx, 'far', fr[0] + (farRight ? -6 : 6), fr[1], 'rgba(76,201,240,0.7)', farRight ? 'right' : 'left');

      // camera
      ctx.save();
      ctx.beginPath();
      ctx.arc(cam[0], cam[1], 5, 0, Math.PI * 2);
      ctx.fillStyle = C.cyan;
      ctx.fill();
      ctx.restore();
      drawLabel(ctx, '相机', cam[0], cam[1] + 16, C.cyan, 'center');

      // point P and ray from camera
      var d = -state.z;
      var pS = top(state.x, d);
      ctx.save();
      ctx.strokeStyle = 'rgba(124,92,255,0.8)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cam[0], cam[1]);
      ctx.lineTo(pS[0], pS[1]);
      ctx.stroke();
      ctx.restore();

      // frustum width at depth d
      var halfAtD = d * Math.tan(T.deg(state.fov) / 2) * ASPECT;
      var wl = top(-halfAtD, d), wr = top(halfAtD, d);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,183,3,0.4)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(wl[0], wl[1]);
      ctx.lineTo(wr[0], wr[1]);
      ctx.stroke();
      ctx.restore();

      // intersection with near plane
      var xNear = state.x * NEAR / d;
      var nS = top(xNear, NEAR);
      ctx.save();
      ctx.beginPath();
      ctx.arc(nS[0], nS[1], 4, 0, Math.PI * 2);
      ctx.fillStyle = C.cyan;
      ctx.fill();
      ctx.restore();

      // point P
      ctx.save();
      ctx.beginPath();
      ctx.arc(pS[0], pS[1], 6, 0, Math.PI * 2);
      ctx.fillStyle = C.red;
      ctx.fill();
      ctx.strokeStyle = C.bg;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      drawLabel(ctx, 'P', pS[0] + 10, pS[1] - 8, C.red, 'left');
      drawLabel(ctx, '俯视图 (x, 深度)', panelW / 2, 18, C.dim, 'center');

      // ---- right: NDC screen ----
      var panelX = panelW + 10;
      var panelW2 = w - panelW - 20;
      var rectW = Math.min(panelW2 - 16, (h - 90) * ASPECT);
      var rectH = rectW / ASPECT;
      var rectX = panelX + (panelW2 - rectW) / 2;
      var rectY = (h - rectH) / 2 + 6;

      ctx.save();
      ctx.fillStyle = 'rgba(10,16,32,0.8)';
      ctx.strokeStyle = 'rgba(76,201,240,0.5)';
      ctx.lineWidth = 1.5;
      ctx.fillRect(rectX, rectY, rectW, rectH);
      ctx.strokeRect(rectX, rectY, rectW, rectH);
      ctx.strokeStyle = 'rgba(76,201,240,0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rectX + rectW / 2, rectY);
      ctx.lineTo(rectX + rectW / 2, rectY + rectH);
      ctx.moveTo(rectX, rectY + rectH / 2);
      ctx.lineTo(rectX + rectW, rectY + rectH / 2);
      ctx.stroke();
      ctx.restore();

      var sx = rectX + (r.ndcX * 0.5 + 0.5) * rectW;
      var sy = rectY + (1 - (r.ndcY * 0.5 + 0.5)) * rectH;
      var clampedX = T.clamp(sx, rectX - 14, rectX + rectW + 14);
      var clampedY = T.clamp(sy, rectY - 14, rectY + rectH + 14);
      var col = r.inside ? C.green : C.red;
      ctx.save();
      ctx.beginPath();
      ctx.arc(clampedX, clampedY, 6, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = C.bg;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      drawLabel(ctx, 'NDC (' + T.fmt(r.ndcX, 2) + ', ' + T.fmt(r.ndcY, 2) + ')', panelX + panelW2 / 2, rectY + rectH + 22, col, 'center');
      drawLabel(ctx, r.inside ? '在视锥内' : '超出视锥', panelX + panelW2 / 2, rectY + rectH + 40, col, 'center');
      drawLabel(ctx, '屏幕 (640×360)', panelX + panelW2 / 2, 18, C.dim, 'center');
    }

    function updateReadout() {
      var r = compute();
      readout.innerHTML =
        '<span class="kv"><span class="k">eye</span><span class="v">(' + T.fmt(state.x, 2) + ', ' + T.fmt(state.y, 2) + ', ' + T.fmt(state.z, 2) + ')</span></span>' +
        '<span class="kv"><span class="k">clip</span><span class="v">(' + T.fmt(r.clipX, 3) + ', ' + T.fmt(r.clipY, 3) + ', ' + T.fmt(r.clipZ, 3) + ', ' + T.fmt(r.clipW, 3) + ')</span></span>' +
        '<span class="kv"><span class="k">NDC</span><span class="v">(' + T.fmt(r.ndcX, 3) + ', ' + T.fmt(r.ndcY, 3) + ', ' + T.fmt(r.ndcZ, 3) + ')</span></span>' +
        '<span class="kv"><span class="k">屏幕 px</span><span class="v">(' + T.fmt(r.screenX, 1) + ', ' + T.fmt(r.screenY, 1) + ')</span></span>' +
        '<span class="kv"><span class="k">状态</span><span class="v ' + (r.inside ? 'good' : 'bad') + '">' + (r.inside ? '在视锥内' : '超出视锥') + '</span></span>';
    }

    var c2d = T.canvas2d(canvas, function (ctx, w, h) {
      draw(ctx, w, h);
    }, { animate: false });

    T.controls(controlsEl, [
      {
        type: 'slider', name: 'x', label: 'x', min: -6, max: 6, step: 0.1, value: 1,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.x = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'y', label: 'y', min: -4, max: 4, step: 0.1, value: 1,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.y = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'z', label: 'z（相机前方为负）', min: -10, max: -1, step: 0.1, value: -5,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.z = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'slider', name: 'fov', label: 'fov', min: 30, max: 90, step: 1, value: 60,
        format: function (v) { return v + '°'; },
        onInput: function (v) { state.fov = v; updateReadout(); c2d.redraw(); },
      },
    ]);

    updateReadout();
  }

  // -------------------------------------------------------------------------
  // Demo C — matrix multiplication step-through
  // -------------------------------------------------------------------------

  function initMultiplyDemo(root) {
    var canvas = root.querySelector('#ch03-mul-canvas');
    var readout = root.querySelector('#ch03-mul-readout');
    var controlsEl = root.querySelector('#ch03-mul-controls');
    var infoEl = root.querySelector('#ch03-mul-info');
    if (!canvas) return;

    var c45 = Math.SQRT1_2;
    var c30 = Math.cos(Math.PI / 6);
    var s30 = Math.sin(Math.PI / 6);
    var PRESETS = {
      rotScale: { label: '旋转 45° × 缩放 (1.5, 0.5)', A: [[c45, -c45], [c45, c45]], B: [[1.5, 0], [0, 0.5]] },
      scaleRot: { label: '缩放 (1.5, 0.5) × 旋转 45°', A: [[1.5, 0], [0, 0.5]], B: [[c45, -c45], [c45, c45]] },
      shearRot: { label: '剪切 × 旋转 30°', A: [[1, 1], [0, 1]], B: [[c30, -s30], [s30, c30]] },
      identity: { label: '单位矩阵 × 旋转 45°', A: [[1, 0], [0, 1]], B: [[c45, -c45], [c45, c45]] },
    };
    var state = { preset: 'rotScale', auto: true, speed: 1, step: 0, progress: 0, hold: 0 };
    var ctl = null;
    var lastStepKey = '';

    function getPreset() { return PRESETS[state.preset]; }

    function multiply2(A, B) {
      return [
        [A[0][0] * B[0][0] + A[0][1] * B[1][0], A[0][0] * B[0][1] + A[0][1] * B[1][1]],
        [A[1][0] * B[0][0] + A[1][1] * B[1][0], A[1][0] * B[0][1] + A[1][1] * B[1][1]],
      ];
    }

    function stepIJ(step) {
      return { i: Math.floor(step / 2), j: step % 2 };
    }

    function updateReadout() {
      var preset = getPreset();
      var A = preset.A;
      var B = preset.B;
      var Cmat = multiply2(A, B);
      var ij = stepIJ(state.step);
      var i = ij.i;
      var j = ij.j;
      readout.innerHTML =
        '<span class="kv"><span class="k">预设</span><span class="v">' + preset.label + '</span></span>' +
        '<span class="kv"><span class="k">当前元素</span><span class="v">C[' + i + '][' + j + ']</span></span>' +
        '<span class="kv"><span class="k">公式</span><span class="v">a' + i + '0·b0' + j + ' + a' + i + '1·b1' + j + '</span></span>' +
        '<span class="kv"><span class="k">计算</span><span class="v good">' + T.fmt(A[i][0], 2) + '×' + T.fmt(B[0][j], 2) + ' + ' + T.fmt(A[i][1], 2) + '×' + T.fmt(B[1][j], 2) + ' = ' + T.fmt(Cmat[i][j], 2) + '</span></span>' +
        '<span class="kv"><span class="k">结果 C</span></span>' + matrix2Html(Cmat);
      if (infoEl) infoEl.textContent = 'C[' + i + '][' + j + '] = ' + T.fmt(Cmat[i][j], 2);
    }

    function draw(ctx, w, h, time, dt) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, w, h);

      var preset = getPreset();
      var A = preset.A;
      var B = preset.B;
      var Cmat = multiply2(A, B);

      if (state.auto) {
        if (state.progress < 1) {
          state.progress = Math.min(1, state.progress + dt * state.speed * 0.9);
        } else if (state.step < 3) {
          state.step++;
          state.progress = 0;
        } else {
          state.hold += dt;
          if (state.hold > 1.6) {
            state.step = 0;
            state.progress = 0;
            state.hold = 0;
          }
        }
      }

      var ij = stepIJ(state.step);
      var i = ij.i;
      var j = ij.j;
      var stepKey = state.preset + ':' + state.step;
      if (stepKey !== lastStepKey) {
        lastStepKey = stepKey;
        updateReadout();
      }

      var pad = 12;
      var signW = 22;
      var matrixGap = 26;
      var cell = Math.max(20, Math.min(52, (w - pad * 2 - (signW + matrixGap) * 2) / 6));
      var mw = cell * 2;
      var gap = signW + matrixGap;
      var totalW = mw * 3 + gap * 2;
      var x0 = (w - totalW) / 2;
      var y0 = h / 2 - cell + 8;
      var ax = x0;
      var bx = ax + mw + gap;
      var cx = bx + mw + gap;

      function drawMatrix(x, y, M, label, highlightRow, highlightCol, highlightCell) {
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = '#8fa3c4';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(label, x + mw / 2, y - 8);
        for (var r = 0; r < 2; r++) {
          for (var c = 0; c < 2; c++) {
            var px = x + c * cell;
            var py = y + r * cell;
            var fill = 'rgba(10,16,32,0.6)';
            var stroke = '#2a3f6b';
            if (highlightRow === r) { fill = 'rgba(76,201,240,0.18)'; stroke = '#4cc9f0'; }
            if (highlightCol === c) { fill = 'rgba(124,92,255,0.18)'; stroke = '#7c5cff'; }
            if (highlightCell && highlightCell[0] === r && highlightCell[1] === c) { fill = 'rgba(255,183,3,0.22)'; stroke = '#ffb703'; }
            ctx.fillStyle = fill;
            ctx.fillRect(px, py, cell, cell);
            ctx.strokeStyle = stroke;
            ctx.lineWidth = 1;
            ctx.strokeRect(px + 0.5, py + 0.5, cell - 1, cell - 1);
            ctx.fillStyle = '#dbe8ff';
            ctx.font = '600 ' + Math.max(10, Math.min(14, cell * 0.32)) + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(T.fmt(M[r][c], 2), px + cell / 2, py + cell / 2);
          }
        }
      }

      drawMatrix(ax, y0, A, 'A', i, null, null);
      drawMatrix(bx, y0, B, 'B', null, j, null);
      drawMatrix(cx, y0, Cmat, 'C = A · B', null, null, [i, j]);

      ctx.fillStyle = '#93a4c3';
      ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('×', ax + mw + gap / 2, y0 + cell);
      ctx.fillText('=', bx + mw + gap / 2, y0 + cell);

      var p = state.auto ? state.progress : 1;
      var term1 = T.fmt(A[i][0], 2) + ' × ' + T.fmt(B[0][j], 2);
      var term2 = T.fmt(A[i][1], 2) + ' × ' + T.fmt(B[1][j], 2);
      var shown = 'C[' + i + '][' + j + '] = ';
      if (p > 0.15) shown += term1;
      if (p > 0.45) shown += ' + ' + term2;
      if (p > 0.75) shown += ' = ' + T.fmt(Cmat[i][j], 2);
      ctx.fillStyle = '#dbe8ff';
      ctx.font = '600 ' + (w < 340 ? 10 : 12) + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(shown, w / 2, y0 + cell * 2 + 34, w - 20);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#dbe8ff';
      ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(preset.label, 14, 12);
      ctx.fillStyle = '#8fa3c4';
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText('步骤 ' + (state.step + 1) + ' / 4 · 计算 C[' + i + '][' + j + ']', 14, 30);
    }

    var c2d = T.canvas2d(canvas, draw, { animate: true });

    ctl = T.controls(controlsEl, [
      {
        type: 'select', name: 'preset', label: '预设（A · B）', value: state.preset,
        options: [
          { value: 'rotScale', label: '旋转 45° × 缩放 (1.5, 0.5)' },
          { value: 'scaleRot', label: '缩放 (1.5, 0.5) × 旋转 45°' },
          { value: 'shearRot', label: '剪切 × 旋转 30°' },
          { value: 'identity', label: '单位矩阵 × 旋转 45°' },
        ],
        onInput: function (v) {
          state.preset = v;
          state.step = 0;
          state.progress = 0;
          state.hold = 0;
          lastStepKey = '';
          updateReadout();
        },
      },
      {
        type: 'toggle', name: 'auto', label: '自动播放', value: state.auto,
        onInput: function (v) {
          state.auto = v;
          if (v) { state.progress = 0; state.hold = 0; }
        },
      },
      {
        type: 'slider', name: 'speed', label: '动画速度', min: 0.5, max: 2, step: 0.1, value: state.speed,
        format: function (v) { return T.fmt(v, 1) + '×'; },
        onInput: function (v) { state.speed = v; },
      },
      {
        type: 'button', name: 'next', label: '下一步',
        onClick: function () {
          if (state.auto) {
            state.auto = false;
            if (ctl) ctl.set('auto', false);
          }
          state.step = (state.step + 1) % 4;
          state.progress = 0;
          state.hold = 0;
          lastStepKey = '';
          updateReadout();
        },
      },
      {
        type: 'button', name: 'replay', label: '重播',
        onClick: function () {
          state.step = 0;
          state.progress = 0;
          state.hold = 0;
          lastStepKey = '';
          if (!state.auto) {
            state.auto = true;
            if (ctl) ctl.set('auto', true);
          }
          updateReadout();
        },
      },
    ]);

    updateReadout();
  }
})();
