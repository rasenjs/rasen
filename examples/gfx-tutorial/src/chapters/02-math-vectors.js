/**
 * Chapter 02 — Math I: vectors, dot product and cross product.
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

  function vlen(v) { return Math.hypot(v.x, v.y); }
  function vnorm(v) {
    var l = vlen(v);
    return l > 1e-9 ? { x: v.x / l, y: v.y / l } : { x: 0, y: 0 };
  }
  function vdot(a, b) { return a.x * b.x + a.y * b.y; }
  function vcross(a, b) { return a.x * b.y - a.y * b.x; }

  function drawGrid(ctx, ox, oy, scale, x0, x1, y0, y1) {
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = C.grid;
    ctx.beginPath();
    for (var x = Math.ceil(x0); x <= Math.floor(x1); x++) {
      var sx = ox + x * scale;
      ctx.moveTo(sx, oy - y1 * scale);
      ctx.lineTo(sx, oy - y0 * scale);
    }
    for (var y = Math.ceil(y0); y <= Math.floor(y1); y++) {
      var sy = oy - y * scale;
      ctx.moveTo(ox + x0 * scale, sy);
      ctx.lineTo(ox + x1 * scale, sy);
    }
    ctx.stroke();
    ctx.strokeStyle = C.axis;
    ctx.beginPath();
    ctx.moveTo(ox + x0 * scale, oy);
    ctx.lineTo(ox + x1 * scale, oy);
    ctx.moveTo(ox, oy - y0 * scale);
    ctx.lineTo(ox, oy - y1 * scale);
    ctx.stroke();
    ctx.restore();
  }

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

  function drawArcArrow(ctx, cx, cy, r, a0, a1, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1, a1 < a0);
    ctx.stroke();
    var dir = a1 < a0 ? -1 : 1;
    var tx = -Math.sin(a1) * dir;
    var ty = Math.cos(a1) * dir;
    var px = cx + Math.cos(a1) * r;
    var py = cy + Math.sin(a1) * r;
    var nx = -ty, ny = tx;
    ctx.beginPath();
    ctx.moveTo(px + tx * 7, py + ty * 7);
    ctx.lineTo(px + nx * 4, py + ny * 4);
    ctx.lineTo(px - nx * 4, py - ny * 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  var VECTOR_SVG =
    '<div class="diagram" id="ch02-vector-diagram">' +
    '<svg viewBox="0 0 680 260" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="向量加法与单位圆">' +
    '<defs>' +
    '<marker id="ch02-m-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch02-m-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c5cff"/></marker>' +
    '<marker id="ch02-m-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '<marker id="ch02-m-axis" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#6b7c9c"/></marker>' +
    '</defs>' +
    '<line x1="70" y1="200" x2="330" y2="200" stroke="#6b7c9c" stroke-width="1.2" marker-end="url(#ch02-m-axis)"/>' +
    '<line x1="70" y1="200" x2="70" y2="30" stroke="#6b7c9c" stroke-width="1.2" marker-end="url(#ch02-m-axis)"/>' +
    '<text x="338" y="204" fill="#93a4c3" font-size="12" font-family="monospace">x</text>' +
    '<text x="70" y="20" fill="#93a4c3" font-size="12" font-family="monospace" text-anchor="middle">y</text>' +
    '<line x1="200" y1="145" x2="265" y2="50" stroke="#ffb703" stroke-width="1.2" stroke-dasharray="5 4" opacity="0.55"/>' +
    '<line x1="135" y1="105" x2="265" y2="50" stroke="#ffb703" stroke-width="1.2" stroke-dasharray="5 4" opacity="0.55"/>' +
    '<line x1="70" y1="200" x2="200" y2="145" stroke="#4cc9f0" stroke-width="2.2" marker-end="url(#ch02-m-cyan)"/>' +
    '<line x1="70" y1="200" x2="135" y2="105" stroke="#7c5cff" stroke-width="2.2" marker-end="url(#ch02-m-violet)"/>' +
    '<line x1="70" y1="200" x2="265" y2="50" stroke="#ffb703" stroke-width="2.2" marker-end="url(#ch02-m-amber)"/>' +
    '<text x="150" y="184" fill="#4cc9f0" font-size="13" font-family="monospace" font-weight="700">a</text>' +
    '<text x="86" y="162" fill="#7c5cff" font-size="13" font-family="monospace" font-weight="700">b</text>' +
    '<text x="246" y="38" fill="#ffb703" font-size="13" font-family="monospace" font-weight="700">a + b</text>' +
    '<text x="200" y="245" fill="#93a4c3" font-size="12" font-family="monospace" text-anchor="middle">a + b：三角形法则</text>' +
    '<circle cx="520" cy="130" r="70" fill="none" stroke="#2a3f6b" stroke-width="1.2" stroke-dasharray="4 4"/>' +
    '<line x1="430" y1="130" x2="610" y2="130" stroke="#1e2f52" stroke-width="1"/>' +
    '<line x1="520" y1="40" x2="520" y2="220" stroke="#1e2f52" stroke-width="1"/>' +
    '<line x1="520" y1="130" x2="583.4" y2="100.4" stroke="#4cc9f0" stroke-width="2" marker-end="url(#ch02-m-cyan)"/>' +
    '<line x1="520" y1="130" x2="490.4" y2="66.6" stroke="#7c5cff" stroke-width="2" marker-end="url(#ch02-m-violet)"/>' +
    '<line x1="520" y1="130" x2="456.6" y2="159.6" stroke="#4cc9f0" stroke-width="2" marker-end="url(#ch02-m-cyan)"/>' +
    '<line x1="520" y1="130" x2="549.6" y2="193.4" stroke="#7c5cff" stroke-width="2" marker-end="url(#ch02-m-violet)"/>' +
    '<line x1="520" y1="130" x2="580.2" y2="44" stroke="#ffb703" stroke-width="2.2" marker-end="url(#ch02-m-amber)"/>' +
    '<circle cx="560.2" cy="72.7" r="4" fill="#4cc9f0"/>' +
    '<text x="590" y="38" fill="#ffb703" font-size="13" font-family="monospace" font-weight="700">v</text>' +
    '<text x="570" y="86" fill="#4cc9f0" font-size="11" font-family="monospace">v/|v|</text>' +
    '<text x="520" y="245" fill="#93a4c3" font-size="12" font-family="monospace" text-anchor="middle">单位圆：长度为 1 的向量</text>' +
    '</svg>' +
    '<div class="diagram-caption">左：向量加法首尾相接；右：归一化把任意向量压到单位圆上</div>' +
    '</div>';

  function svgGridLines(ox, oy, scale, nx, ny) {
    var s = '<g stroke="rgba(76,201,240,0.10)" stroke-width="1">';
    for (var i = 0; i <= nx; i++) {
      s += '<line x1="' + (ox + i * scale) + '" y1="' + (oy - ny * scale) + '" x2="' + (ox + i * scale) + '" y2="' + oy + '"/>';
    }
    for (var j = 0; j <= ny; j++) {
      s += '<line x1="' + ox + '" y1="' + (oy - j * scale) + '" x2="' + (ox + nx * scale) + '" y2="' + (oy - j * scale) + '"/>';
    }
    return s + '</g>';
  }

  var BASIS_SVG =
    '<div class="diagram" id="ch02-basis-diagram">' +
    '<svg viewBox="0 0 680 280" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="基向量与线性组合">' +
    '<defs>' +
    '<marker id="ch02-bm-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch02-bm-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c5cff"/></marker>' +
    '<marker id="ch02-bm-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '<marker id="ch02-bm-axis" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#6b7c9c"/></marker>' +
    '</defs>' +
    svgGridLines(90, 220, 40, 6, 4) +
    '<line x1="90" y1="220" x2="342" y2="220" stroke="#6b7c9c" stroke-width="1.2" marker-end="url(#ch02-bm-axis)"/>' +
    '<line x1="90" y1="220" x2="90" y2="48" stroke="#6b7c9c" stroke-width="1.2" marker-end="url(#ch02-bm-axis)"/>' +
    '<text x="348" y="224" fill="#93a4c3" font-size="12" font-family="monospace">x</text>' +
    '<text x="90" y="38" fill="#93a4c3" font-size="12" font-family="monospace" text-anchor="middle">y</text>' +
    '<line x1="90" y1="220" x2="210" y2="220" stroke="#ffb703" stroke-width="1.4" stroke-dasharray="5 4" opacity="0.6"/>' +
    '<line x1="210" y1="220" x2="210" y2="140" stroke="#ffb703" stroke-width="1.4" stroke-dasharray="5 4" opacity="0.6"/>' +
    '<line x1="90" y1="220" x2="130" y2="220" stroke="#4cc9f0" stroke-width="2.4" marker-end="url(#ch02-bm-cyan)"/>' +
    '<line x1="90" y1="220" x2="90" y2="180" stroke="#7c5cff" stroke-width="2.4" marker-end="url(#ch02-bm-violet)"/>' +
    '<line x1="90" y1="220" x2="210" y2="140" stroke="#ffb703" stroke-width="2.4" marker-end="url(#ch02-bm-amber)"/>' +
    '<text x="112" y="238" fill="#4cc9f0" font-size="12" font-family="monospace" font-weight="700" text-anchor="middle">i</text>' +
    '<text x="76" y="200" fill="#7c5cff" font-size="12" font-family="monospace" font-weight="700" text-anchor="middle">j</text>' +
    '<text x="150" y="238" fill="#ffb703" font-size="11" font-family="monospace" text-anchor="middle">3·i</text>' +
    '<text x="222" y="182" fill="#ffb703" font-size="11" font-family="monospace">2·j</text>' +
    '<text x="218" y="128" fill="#ffb703" font-size="12" font-family="monospace" font-weight="700">v = 3i + 2j</text>' +
    '<text x="380" y="58" fill="#93a4c3" font-size="12" font-family="monospace">线性组合</text>' +
    '<text x="380" y="96" fill="#c3d0e6" font-size="13" font-family="monospace">v = x·i + y·j</text>' +
    '<text x="380" y="128" fill="#c3d0e6" font-size="13" font-family="monospace">  = <tspan fill="#4cc9f0">3·(1,0)</tspan> + <tspan fill="#7c5cff">2·(0,1)</tspan></text>' +
    '<text x="380" y="160" fill="#c3d0e6" font-size="13" font-family="monospace">  = (3,0) + (0,2)</text>' +
    '<text x="380" y="192" fill="#ffb703" font-size="13" font-family="monospace" font-weight="700">  = (3,2)</text>' +
    '<text x="380" y="232" fill="#6b7c9c" font-size="11" font-family="monospace">x 沿 i 走几步，y 沿 j 走几步</text>' +
    '</svg>' +
    '<div class="diagram-caption">基向量 i、j 与向量 v = 3i + 2j：坐标就是沿基向量走的步数</div>' +
    '</div>';

  var DOT_SVG =
    '<div class="diagram" id="ch02-dot-diagram">' +
    '<svg viewBox="0 0 680 280" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="点积的投影与夹角">' +
    '<defs>' +
    '<marker id="ch02-dm-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch02-dm-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c5cff"/></marker>' +
    '</defs>' +
    '<line x1="80" y1="210" x2="360" y2="210" stroke="#7c5cff" stroke-width="2.4" marker-end="url(#ch02-dm-violet)"/>' +
    '<line x1="80" y1="210" x2="240" y2="90" stroke="#4cc9f0" stroke-width="2.4" marker-end="url(#ch02-dm-cyan)"/>' +
    '<line x1="240" y1="90" x2="240" y2="210" stroke="#ffb703" stroke-width="1.4" stroke-dasharray="5 4" opacity="0.8"/>' +
    '<path d="M 228 210 L 228 198 L 240 198" fill="none" stroke="#ffb703" stroke-width="1.4"/>' +
    '<path d="M 140 210 A 60 60 0 0 0 128 174" fill="none" stroke="#ffb703" stroke-width="1.6"/>' +
    '<text x="150" y="190" fill="#ffb703" font-size="13" font-family="monospace" font-weight="700">θ</text>' +
    '<line x1="80" y1="232" x2="240" y2="232" stroke="#ffb703" stroke-width="3"/>' +
    '<line x1="80" y1="226" x2="80" y2="238" stroke="#ffb703" stroke-width="1.6"/>' +
    '<line x1="240" y1="226" x2="240" y2="238" stroke="#ffb703" stroke-width="1.6"/>' +
    '<text x="160" y="252" fill="#ffb703" font-size="11" font-family="monospace" text-anchor="middle">|a| cos θ</text>' +
    '<text x="250" y="80" fill="#4cc9f0" font-size="13" font-family="monospace" font-weight="700">a</text>' +
    '<text x="350" y="198" fill="#7c5cff" font-size="13" font-family="monospace" font-weight="700">b</text>' +
    '<text x="80" y="42" fill="#c3d0e6" font-size="12" font-family="monospace">a · b = |a| |b| cos θ</text>' +
    '<text x="400" y="70" fill="#c3d0e6" font-size="12" font-family="monospace">a · b = ax·bx + ay·by + az·bz</text>' +
    '<text x="400" y="100" fill="#c3d0e6" font-size="12" font-family="monospace">      = |a| |b| cos θ</text>' +
    '<text x="400" y="140" fill="#c3d0e6" font-size="12" font-family="monospace">proj_b(a) = (a·b / |b|²) · b</text>' +
    '<text x="400" y="170" fill="#c3d0e6" font-size="12" font-family="monospace">|proj| = |a| cos θ = (a·b) / |b|</text>' +
    '<text x="400" y="212" fill="#3ddc97" font-size="12" font-family="monospace">a·b &gt; 0  →  θ &lt; 90°</text>' +
    '<text x="400" y="234" fill="#ffb703" font-size="12" font-family="monospace">a·b = 0  →  θ = 90°</text>' +
    '<text x="400" y="256" fill="#ff6b6b" font-size="12" font-family="monospace">a·b &lt; 0  →  θ &gt; 90°</text>' +
    '</svg>' +
    '<div class="diagram-caption">点积 = 投影长度 × |b|：把 a 投影到 b 上，再乘以 b 的长度</div>' +
    '</div>';

  T.registerChapter({
    id: 'math-vectors',
    num: '02',
    group: '基础',
    title: '数学基础 I：向量、点积与叉积',
    subtitle: '图形学里 80% 的数学只用到三样东西：向量加减、点积、叉积。把它们变成直觉，后面的矩阵和光照就都通了。',

    render: function () {
      return (
        '<style>' +
        '@media (max-width: 640px) {' +
        '  #ch02-vector-diagram svg, #ch02-basis-diagram svg, #ch02-dot-diagram svg { min-width: 560px; }' +
        '}' +
        '</style>' +
        '<div class="prose">' +
        '<h3>1. 向量：方向 + 长度，而不是一个点</h3>' +
        '<p>在图形学里，我们每天都在和两种东西打交道：<strong>点（point）</strong>和<strong>向量（vector）</strong>。点表示“在哪里”，向量表示“朝哪个方向、走多远”。在 gfx 里，顶点的位置是点，法线、光照方向、相机朝向都是向量。它们看起来都是三个数字 <code>(x, y, z)</code>，但语义完全不同：点可以被平移，向量不应该被平移——平移一个方向没有意义。</p>' +
        '<p>向量有两个属性：<strong>方向</strong>和<strong>长度</strong>。长度（也叫模）用勾股定理计算：</p>' +
        '<div class="formula">|v| = √(x² + y² + z²)</div>' +
        '<p>把向量除以自己的长度，就得到长度为 1 的<strong>单位向量</strong>，它只保留方向：<code>v̂ = v / |v|</code>。这个过程叫<strong>归一化（normalize）</strong>。</p>' +
        '<p>坐标系由一组基向量定义：x 轴 <code>(1,0,0)</code>、y 轴 <code>(0,1,0)</code>、z 轴 <code>(0,0,1)</code>。任何向量都可以写成基向量的线性组合：<code>v = x·e_x + y·e_y + z·e_z</code>。所以 <code>(3, 2)</code> 的意思是“沿 x 走 3 步，沿 y 走 2 步”。</p>' +
        BASIS_SVG +
        '<p><strong>坐标约定</strong>：3D 图形学有右手系和左手系两种约定。OpenGL / WebGL 的视图空间采用<strong>右手系</strong>（x 向右、y 向上、相机看向 −z）；WebGPU 只规定 NDC（x, y ∈ [-1, 1]、z ∈ [0, 1]），视图空间手性由应用选择，常见做法同样是右手系、相机看向 −z；Direct3D 传统上使用左手系。本章的 2D 图示采用数学惯例：x 向右、y 向上。注意 Canvas 2D / DOM 的屏幕坐标是左上角原点、y 向下；gfx 的 2D 相机把世界原点放在画布中心并翻转 y——这是 gfx 的实现选择，不是 2D 的通用约定（详见第 03 章）。</p>' +
        '<p><strong>加法</strong>：<code>a + b</code> 把两个位移叠加起来。几何上就是三角形法则——把 b 的起点接到 a 的终点，从 a 的起点指向 b 的终点就是 a + b。<strong>减法</strong>：<code>a - b</code> 是从 b 指向 a 的向量，也就是“从 b 走到 a 的位移”。代码里 <code>eye.subtract(target)</code> 得到的就是从目标指向相机的方向。<strong>数乘</strong>：<code>s·v</code> 把长度缩放 s 倍，s 为负时方向反转。</p>' +
        VECTOR_SVG +
        '<p>标准向量运算就是上面这些公式；<code>@rasenjs/math</code> 的 <code>Vec3f</code> 是 gfx 对它们的实现：<code>add</code>、<code>subtract</code>、<code>scale</code>、<code>length</code>、<code>normalize</code> 都只是几行算术，没有任何魔法。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>2. 点积：投影与夹角</h3>' +
        '<p>点积（dot product）回答一个问题：<strong>两个向量有多“同向”？</strong></p>' +
        '<div class="formula">' +
        'a · b = ax·bx + ay·by + az·bz<br>' +
        '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;= <span class="hl">|a| |b| cos θ</span>' +
        '</div>' +
        '<p>其中 θ 是 a 和 b 之间的夹角。这个等式把“坐标运算”和“几何意义”连了起来：左边只需要乘法和加法，右边告诉你结果只取决于两个向量的长度和夹角。</p>' +
        '<p><strong>投影</strong>：把 a 垂直投影到 b 所在的直线上，投影长度是 <code>|a| cos θ = (a·b) / |b|</code>，投影向量是 <code>(a·b / |b|²) · b</code>。点积的符号直接告诉你夹角：</p>' +
        '<ul>' +
        '<li><code>a·b &gt; 0</code>：夹角小于 90°，大致同向；</li>' +
        '<li><code>a·b = 0</code>：互相垂直（正交）；</li>' +
        '<li><code>a·b &lt; 0</code>：夹角大于 90°，大致反向。</li>' +
        '</ul>' +
        DOT_SVG +
        '<p>如果 a 和 b 都是单位向量，<code>|a| = |b| = 1</code>，点积就退化成 <code>cos θ</code>，取值范围 <code>[-1, 1]</code>。这就是为什么光照公式里总是先 <code>normalize</code>：<code>N·L</code> 直接就是“法线与光线方向夹角的余弦”，1 表示正对光源，0 表示掠射，负数表示背光。</p>' +
        '<p><strong>标准用法</strong>：Lambert 漫反射的 BRDF 是 <code>albedo/π · max(N·L, 0)</code>；在标准的 Cook-Torrance PBR 分解里，<code>N·L</code>、<code>N·V</code>、<code>N·H</code>、<code>V·H</code> 都是点积，分别驱动漫反射、几何遮蔽项（Smith）和菲涅尔项（Schlick）。背面剔除通常用屏幕空间绕序或 <code>dot(N, V)</code> 判断朝向；Fresnel 边缘光用 <code>N·V</code> 或 <code>V·H</code>。</p>' +
        '<p><strong>gfx 的实现</strong>：默认片元着色器用简化的 Lambert 项 <code>max(dot(n, l), 0.0)</code> 乘以太阳颜色和阴影因子（<code>packages/gfx/src/renderer/gl/shader.ts</code>）；PBR 材质（<code>packages/gfx/src/materials/pbr.ts</code>）则实现标准的 Cook-Torrance 分解：GGX/Trowbridge-Reitz 法线分布 D、Smith-Schlick 几何项 G、Schlick 菲涅尔 F。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>点积：投影、夹角与 cos θ</h3><span class="demo-hint">拖动 a / b 的端点</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch02-dot-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>拖动箭头端点改变向量（图示：x 向右、y 向上）</span><span>底部色条：cos θ ∈ [-1, 1]</span></div>' +
        '</div>' +
        '<div class="controls" id="ch02-dot-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch02-dot-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>3. 叉积：垂直向量与面积</h3>' +
        '<p>点积的结果是一个标量；叉积（cross product）的结果是一个<strong>向量</strong>。在 3D 中：</p>' +
        '<div class="formula">' +
        'a × b = ( ay·bz − az·by,<br>' +
        '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;az·bx − ax·bz,<br>' +
        '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;ax·by − ay·bx )' +
        '</div>' +
        '<p>这个向量同时垂直于 a 和 b，方向由<strong>右手定则</strong>决定：右手四指从 a 弯向 b，拇指指向 a×b。它的长度等于 a 和 b 张成的平行四边形的面积：</p>' +
        '<div class="formula">|a × b| = <span class="hl">|a| |b| sin θ</span></div>' +
        '<p><strong>手性约定</strong>：上面的叉积公式是<strong>右手系</strong>下的标准定义。OpenGL / WebGL 的视图空间是右手系（相机看向 −z）；WebGPU 的 NDC z 范围是 [0, 1]，视图空间手性由应用选择（常见仍是右手系）；Direct3D 传统上是左手系。在左手系里，几何上的右手定则不再适用，或者需要把叉积顺序反过来（<code>b × a</code>）。</p>' +
        '<p>在 2D 中，a 和 b 都在 xy 平面上，叉积只有 z 分量：</p>' +
        '<div class="formula">a × b = (0, 0, <span class="hl2">ax·by − ay·bx</span>)</div>' +
        '<p>这个标量 <code>ax·by − ay·bx</code> 的符号表示 b 在 a 的哪一侧：在 y 向上的数学坐标系里，正数表示 b 在 a 的逆时针方向（左侧），负数表示顺时针方向（右侧），绝对值是平行四边形面积。三角形绕序（winding order）、背面剔除、点在边的哪一侧，用的都是这个符号。</p>' +
        '<p><strong>注意屏幕坐标</strong>：Canvas 2D / DOM 的屏幕坐标是 y 向下，同一个公式的符号在视觉上会反过来（正数看起来是顺时针）。所以判断绕序时必须先明确坐标系的手性和 y 轴方向；gfx 的 2D 世界坐标是 y 向上（gfx 的实现选择），因此它的 2D 叉积符号与数学惯例一致。</p>' +
        '<p><strong>标准用法</strong>：两条边向量叉积得到面法线；<code>lookAt</code> 用 <code>up × z</code> 得到相机右轴，再用 <code>z × x</code> 得到上轴（右手系 OpenGL 约定）。<strong>gfx 的实现</strong>：<code>Mat4x4f.lookAt</code> 正是这个标准右手系构造；2D 叉积用于绕序和左右判断。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>叉积：平行四边形面积与右手定则</h3><span class="demo-hint">拖动 a / b 的端点</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch02-cross-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>左：2D 平面与平行四边形（y 向上）</span><span>右：等轴测视图，a×b 垂直于平面</span></div>' +
        '</div>' +
        '<div class="controls" id="ch02-cross-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch02-cross-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>4. 归一化与零向量</h3>' +
        '<p>光照公式 <code>max(dot(N, L), 0.0)</code> 只有在 N 和 L 都是单位向量时才等于 <code>max(cos θ, 0)</code>。如果法线没有归一化，点积会被 <code>|N|</code> 放大，模型缩放后亮度就会跟着变；如果光线方向没有归一化，亮度会随光源距离变化。所以片元着色器里几乎总能看到：</p>' +
        '<div class="formula">' +
        'vec3 n = normalize(v_normal);<br>' +
        'vec3 l = normalize(u_lightDir);<br>' +
        'float diff = max(dot(n, l), 0.0);' +
        '</div>' +
        '<p><code>max(..., 0.0)</code> 把背光面（点积为负）钳到 0，避免出现“负光照”。</p>' +
        '<p><strong>零向量</strong>是归一化的陷阱：<code>normalize(0)</code> 在数学上是 <code>0/0</code>，没有定义。GLSL ES 规范也明确说明：<code>normalize(x)</code> 在 <code>x</code> 长度为零时结果未定义（undefined），实际驱动可能产生 NaN，进而污染整个像素。稳妥的写法是加一个极小值：<code>v / max(length(v), 1e-6)</code>，或者在数据源头保证法线非零。<strong>gfx 的实现</strong>：<code>Vec3f.normalize()</code> 在长度为 0 时防御性地返回 <code>(0,0,0)</code>。</p>' +
        '<p>上面的着色器片段是 GLSL ES 1.00（WebGL1）写法；GLSL ES 3.00（WebGL2）用 <code>in</code>/<code>out</code> 和 <code>texture()</code>，WGSL（WebGPU）用 <code>@location</code> 和 <code>textureSample</code>，但点积、归一化和 <code>max(..., 0)</code> 的数学完全相同。</p>' +
        '<div class="callout warn"><div class="callout-title">注意</div><p>不要对零向量调用 <code>normalize</code>；比较长度时用 <code>lengthSquared()</code> 可以省掉一次 <code>sqrt</code>。</p></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>5. 源码里的向量运算</h3>' +
        '<p>标准公式就是上面这些；下面是 <strong>gfx 的实现</strong>：<code>Vec3f</code> 的 <code>subtract</code>、<code>dot</code>、<code>cross</code>、<code>normalize</code> 是公式的直接翻译，注意 <code>normalize</code> 对零向量的保护：</p>' +
        '</div>' +
        T.code(
          [
            '  subtract(v: Vec3f): Vec3f {',
            '    return new Vec3f(this.x - v.x, this.y - v.y, this.z - v.z)',
            '  }',
            '',
            '  // ...',
            '',
            '  dot(v: Vec3f): number {',
            '    return this.x * v.x + this.y * v.y + this.z * v.z',
            '  }',
            '',
            '  cross(v: Vec3f): Vec3f {',
            '    return new Vec3f(',
            '      this.y * v.z - this.z * v.y,',
            '      this.z * v.x - this.x * v.z,',
            '      this.x * v.y - this.y * v.x',
            '    )',
            '  }',
            '',
            '  // ...',
            '',
            '  normalize(): Vec3f {',
            '    const len = this.length()',
            '    if (len === 0) {',
            '      return new Vec3f(0, 0, 0)',
            '    }',
            '    return this.scale(1 / len)',
            '  }',
          ].join('\n'),
          { file: 'packages/math/src/vec3.ts', lines: '38-40, 54-56, 58-64, 74-80', title: 'Vec3f 的向量运算' }
        ) +
        '<div class="prose">' +
        '<p>标准 Lambert 漫反射在片元着色器里就是“先归一化，再用 <code>max</code> 钳掉背光面”。下面是 <strong>gfx 默认片元着色器</strong>（GLSL ES 1.00）的实现：</p>' +
        '</div>' +
        T.code(
          [
            '  if (u_useLighting) {',
            '    vec3 n = normalize(v_normal);',
            '    vec3 l = normalize(u_lightDir);',
            '    float diff = max(dot(n, l), 0.0);',
            '    // ...',
            '    vec3 hemi = mix(u_ground, u_ambient, 0.5 + 0.5 * n.y);',
            '    color *= hemi + u_sun * diff * shadowFactor;',
            '  }',
          ].join('\n'),
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '299-308', title: '片元着色器中的 N·L' }
        ) +
        '<div class="prose">' +
        '<p>标准的右手系 <code>lookAt</code> 视图矩阵（OpenGL 约定，相机看向 −z）是叉积和点积的经典组合：<code>zAxis = normalize(eye − target)</code> 是相机背后的方向，<code>up × zAxis</code> 得到右方向 <code>xAxis</code>，<code>zAxis × xAxis</code> 得到上方向 <code>yAxis</code>；最后用点积把相机位置平移到原点。<strong>gfx 的实现</strong>（<code>Mat4x4f.lookAt</code>）与这个标准一致：</p>' +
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
          { file: 'packages/math/src/mat4x4.ts', lines: '324-335', title: 'lookAt：用叉积构建相机基' }
        ) +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>向量 = 方向 + 长度；点 = 位置。归一化只保留方向，把长度变成 1。</li>' +
        '<li>点积 = 投影 = <code>|a||b|cos θ</code>；单位向量时就是 <code>cos θ</code>，符号表示同向、垂直或反向。</li>' +
        '<li>叉积 = 垂直于 a、b 的向量，长度 = 平行四边形面积；2D 叉积的符号判断左右与绕序。</li>' +
        '<li>叉积公式和 <code>lookAt</code> 基于右手系（OpenGL / WebGL 视图空间；WebGPU 常见做法也是右手系）；左手系（如传统 Direct3D）需要翻转符号。</li>' +
        '<li>光照 <code>N·L</code> 依赖单位向量；零向量归一化在 GLSL 中未定义，背光面用 <code>max(..., 0)</code> 钳到 0。</li>' +
        '<li>gfx 的 <code>lookAt</code> 实现标准右手系视图矩阵；gfx 的 2D 相机（中心原点、y 向上）是 gfx 的选择，不是通用 2D 约定。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      initDotDemo(root);
      initCrossDemo(root);
    },
  });

  // -------------------------------------------------------------------------
  // Demo A — dot product
  // -------------------------------------------------------------------------

  function initDotDemo(root) {
    var canvas = root.querySelector('#ch02-dot-canvas');
    var readout = root.querySelector('#ch02-dot-readout');
    var controlsEl = root.querySelector('#ch02-dot-controls');
    if (!canvas) return;

    var state = {
      a: { x: 3, y: 1.5 },
      b: { x: 1.5, y: 3 },
      normalize: false,
      showProj: true,
      drag: null,
    };

    var view = { ox: 0, oy: 0, scale: 40, plotH: 340, maxX: 7, maxY: 4 };

    function layout(w, h) {
      var plotH = h - 56;
      var ox = w / 2;
      var oy = plotH / 2;
      var scale = Math.min(w / 13, plotH / 9);
      view.ox = ox;
      view.oy = oy;
      view.scale = scale;
      view.plotH = plotH;
      view.maxX = (w / 2) / scale - 0.3;
      view.maxY = (plotH / 2) / scale - 0.3;
    }
    function toScreen(p) { return [view.ox + p.x * view.scale, view.oy - p.y * view.scale]; }
    function toWorld(sx, sy) { return { x: (sx - view.ox) / view.scale, y: (view.oy - sy) / view.scale }; }
    function clampVec(v) {
      return {
        x: T.clamp(v.x, -view.maxX, view.maxX),
        y: T.clamp(v.y, -view.maxY, view.maxY),
      };
    }

    function draw(ctx, w, h) {
      layout(w, h);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, w, h);

      drawGrid(ctx, view.ox, view.oy, view.scale, -view.maxX - 1, view.maxX + 1, -view.maxY - 1, view.maxY + 1);

      var ea = state.normalize ? vnorm(state.a) : state.a;
      var eb = state.normalize ? vnorm(state.b) : state.b;
      var la = vlen(ea), lb = vlen(eb);
      var dot = vdot(ea, eb);
      var cos = (la > 1e-9 && lb > 1e-9) ? T.clamp(dot / (la * lb), -1, 1) : 0;
      var theta = Math.acos(cos) * 180 / Math.PI;

      var oS = toScreen({ x: 0, y: 0 });
      var aS = toScreen(ea);
      var bS = toScreen(eb);

      if (state.showProj && lb > 1e-6) {
        var t = dot / (lb * lb);
        var foot = { x: eb.x * t, y: eb.y * t };
        var fS = toScreen(foot);

        T.arrow(ctx, oS[0], oS[1], fS[0], fS[1], 'rgba(255,183,3,0.9)', 2);

        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = 'rgba(255,183,3,0.75)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(aS[0], aS[1]);
        ctx.lineTo(fS[0], fS[1]);
        ctx.stroke();
        ctx.restore();

        var dx = fS[0] - aS[0], dy = fS[1] - aS[1];
        if (Math.hypot(dx, dy) > 12) {
          var ux = fS[0] - oS[0], uy = fS[1] - oS[1];
          var ul = Math.hypot(ux, uy) || 1;
          ux /= ul;
          uy /= ul;
          var nx = -uy, ny = ux;
          if (nx * (aS[0] - fS[0]) + ny * (aS[1] - fS[1]) < 0) { nx = -nx; ny = -ny; }
          var s = 10;
          ctx.save();
          ctx.strokeStyle = 'rgba(255,183,3,0.9)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(fS[0] + ux * s, fS[1] + uy * s);
          ctx.lineTo(fS[0] + ux * s + nx * s, fS[1] + uy * s + ny * s);
          ctx.lineTo(fS[0] + nx * s, fS[1] + ny * s);
          ctx.stroke();
          ctx.restore();
        }
        var midX = (aS[0] + fS[0]) / 2, midY = (aS[1] + fS[1]) / 2;
        drawLabel(ctx, 'proj', midX + 8, midY - 6, C.amber, 'left');
      }

      if (la > 1e-6 && lb > 1e-6) {
        var angA = Math.atan2(-ea.y, ea.x);
        var angB = Math.atan2(-eb.y, eb.x);
        var delta = angB - angA;
        while (delta > Math.PI) delta -= Math.PI * 2;
        while (delta < -Math.PI) delta += Math.PI * 2;
        drawArcArrow(ctx, oS[0], oS[1], 34, angA, angA + delta, C.amber);
        var mid = angA + delta / 2;
        drawLabel(ctx, T.fmt(theta, 1) + '°', oS[0] + Math.cos(mid) * 54, oS[1] + Math.sin(mid) * 54, C.amber, 'center');
      }

      T.arrow(ctx, oS[0], oS[1], bS[0], bS[1], C.violet, 2.5);
      T.arrow(ctx, oS[0], oS[1], aS[0], aS[1], C.cyan, 2.5);
      drawTip(ctx, bS[0], bS[1], C.violet);
      drawTip(ctx, aS[0], aS[1], C.cyan);
      drawLabel(ctx, 'a', aS[0] + 12, aS[1] - 10, C.cyan, 'left');
      drawLabel(ctx, 'b', bS[0] + 12, bS[1] - 10, C.violet, 'left');

      // cos(theta) bar from -1 to +1
      var barX = 46, barW = w - 92, barY = h - 32, barH = 10;
      var grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      grad.addColorStop(0, 'rgba(255,107,107,0.85)');
      grad.addColorStop(0.5, 'rgba(30,47,82,0.95)');
      grad.addColorStop(1, 'rgba(61,220,151,0.85)');
      T.roundRect(ctx, barX, barY, barW, barH, 5);
      ctx.fillStyle = grad;
      ctx.fill();

      var mx = barX + (cos * 0.5 + 0.5) * barW;
      ctx.save();
      ctx.strokeStyle = '#eaf7ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(mx, barY - 7);
      ctx.lineTo(mx, barY + barH + 7);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(mx, barY + barH / 2, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#eaf7ff';
      ctx.fill();
      ctx.restore();

      drawLabel(ctx, '-1', barX, barY - 10, C.red, 'left');
      drawLabel(ctx, '0', barX + barW / 2, barY - 10, C.dim, 'center');
      drawLabel(ctx, '+1', barX + barW, barY - 10, C.green, 'right');
      drawLabel(ctx, 'cos θ = ' + T.fmt(cos, 3), barX + barW / 2, barY + barH + 12, C.text, 'center');
    }

    function updateReadout() {
      var ea = state.normalize ? vnorm(state.a) : state.a;
      var eb = state.normalize ? vnorm(state.b) : state.b;
      var la = vlen(ea), lb = vlen(eb);
      var dot = vdot(ea, eb);
      var cos = (la > 1e-9 && lb > 1e-9) ? T.clamp(dot / (la * lb), -1, 1) : 0;
      var theta = Math.acos(cos) * 180 / Math.PI;
      var proj = lb > 1e-9 ? dot / lb : 0;
      var signCls = cos > 0.001 ? 'good' : (cos < -0.001 ? 'bad' : 'warn');
      readout.innerHTML =
        '<span class="kv"><span class="k">a</span><span class="v">(' + T.fmt(ea.x, 2) + ', ' + T.fmt(ea.y, 2) + ')</span></span>' +
        '<span class="kv"><span class="k">b</span><span class="v">(' + T.fmt(eb.x, 2) + ', ' + T.fmt(eb.y, 2) + ')</span></span>' +
        '<span class="kv"><span class="k">|a|</span><span class="v">' + T.fmt(la, 3) + '</span></span>' +
        '<span class="kv"><span class="k">|b|</span><span class="v">' + T.fmt(lb, 3) + '</span></span>' +
        '<span class="kv"><span class="k">a·b</span><span class="v">' + T.fmt(dot, 3) + '</span></span>' +
        '<span class="kv"><span class="k">cos θ</span><span class="v ' + signCls + '">' + T.fmt(cos, 3) + '</span></span>' +
        '<span class="kv"><span class="k">θ</span><span class="v">' + T.fmt(theta, 1) + '°</span></span>' +
        '<span class="kv"><span class="k">a 在 b 上的投影</span><span class="v">' + T.fmt(proj, 3) + '</span></span>';
    }

    var c2d = T.canvas2d(canvas, function (ctx, w, h) {
      draw(ctx, w, h);
    }, { animate: false });

    function pointerPos(e) {
      var rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }
    function pickVector(sx, sy) {
      var ea = state.normalize ? vnorm(state.a) : state.a;
      var eb = state.normalize ? vnorm(state.b) : state.b;
      var aS = toScreen(ea), bS = toScreen(eb);
      var da = Math.hypot(sx - aS[0], sy - aS[1]);
      var db = Math.hypot(sx - bS[0], sy - bS[1]);
      return da <= db ? 'a' : 'b';
    }

    canvas.addEventListener('pointerdown', function (e) {
      layout(c2d.width, c2d.height);
      var p = pointerPos(e);
      state.drag = pickVector(p.x, p.y);
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!state.drag) return;
      layout(c2d.width, c2d.height);
      var p = pointerPos(e);
      var wpt = clampVec(toWorld(p.x, p.y));
      if (state.normalize) wpt = vnorm(wpt);
      state[state.drag] = wpt;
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

    var dotCtl = T.controls(controlsEl, [
      {
        type: 'toggle', name: 'normalize', label: '归一化 (a·b = cos θ)', value: false,
        onInput: function (v) { state.normalize = v; updateReadout(); c2d.redraw(); },
      },
      {
        type: 'toggle', name: 'proj', label: '显示投影', value: true,
        onInput: function (v) { state.showProj = v; c2d.redraw(); },
      },
      {
        type: 'button', name: 'reset', label: '重置',
        onClick: function () {
          state.a = { x: 3, y: 1.5 };
          state.b = { x: 1.5, y: 3 };
          state.normalize = false;
          state.showProj = true;
          dotCtl.set('normalize', false);
          dotCtl.set('proj', true);
          updateReadout();
          c2d.redraw();
        },
      },
    ]);

    updateReadout();
  }

  // -------------------------------------------------------------------------
  // Demo B — cross product
  // -------------------------------------------------------------------------

  function initCrossDemo(root) {
    var canvas = root.querySelector('#ch02-cross-canvas');
    var readout = root.querySelector('#ch02-cross-readout');
    var controlsEl = root.querySelector('#ch02-cross-controls');
    if (!canvas) return;

    var state = {
      a: { x: 3, y: 1 },
      b: { x: 1, y: 2.5 },
      showPara: true,
      drag: null,
    };

    var view = { splitX: 0, ox: 0, oy: 0, scale: 40, maxX: 5, maxY: 4, isoX: 0, isoY: 0, isoS: 26 };

    function layout(w, h) {
      var splitX = Math.round(w * 0.58);
      var ox = splitX / 2;
      var oy = h / 2;
      var scale = Math.min(splitX / 12, h / 9);
      view.splitX = splitX;
      view.ox = ox;
      view.oy = oy;
      view.scale = scale;
      view.maxX = (splitX / 2) / scale - 0.3;
      view.maxY = (h / 2) / scale - 0.3;
      view.isoX = splitX + (w - splitX) / 2;
      view.isoY = h / 2 + 24;
      view.isoS = Math.min((w - splitX) / 10, h / 14);
    }
    function toScreen(p) { return [view.ox + p.x * view.scale, view.oy - p.y * view.scale]; }
    function toWorld(sx, sy) { return { x: (sx - view.ox) / view.scale, y: (view.oy - sy) / view.scale }; }
    function clampVec(v) {
      return {
        x: T.clamp(v.x, -view.maxX, view.maxX),
        y: T.clamp(v.y, -view.maxY, view.maxY),
      };
    }
    function iso(x, y, z) {
      return [
        view.isoX + (x - y) * 0.866 * view.isoS,
        view.isoY + ((x + y) * 0.5 - z) * view.isoS,
      ];
    }

    function draw(ctx, w, h) {
      layout(w, h);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.strokeStyle = 'rgba(42,63,107,0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(view.splitX, 12);
      ctx.lineTo(view.splitX, h - 12);
      ctx.stroke();
      ctx.restore();

      // ---- left: 2D plane ----
      drawGrid(ctx, view.ox, view.oy, view.scale, -view.maxX - 1, view.maxX + 1, -view.maxY - 1, view.maxY + 1);

      var a = state.a, b = state.b;
      var cross = vcross(a, b);
      var area = Math.abs(cross);
      var la = vlen(a), lb = vlen(b);

      var oS = toScreen({ x: 0, y: 0 });
      var aS = toScreen(a), bS = toScreen(b);
      var sum = { x: a.x + b.x, y: a.y + b.y };
      var sumS = toScreen(sum);

      if (state.showPara) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(oS[0], oS[1]);
        ctx.lineTo(aS[0], aS[1]);
        ctx.lineTo(sumS[0], sumS[1]);
        ctx.lineTo(bS[0], bS[1]);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,183,3,0.14)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,183,3,0.75)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.restore();
      }

      if (la > 1e-6 && lb > 1e-6) {
        var angA = Math.atan2(-a.y, a.x);
        var angB = Math.atan2(-b.y, b.x);
        var delta = angB - angA;
        while (delta > Math.PI) delta -= Math.PI * 2;
        while (delta < -Math.PI) delta += Math.PI * 2;
        drawArcArrow(ctx, oS[0], oS[1], 32, angA, angA + delta, cross >= 0 ? C.green : C.red);
      }

      T.arrow(ctx, oS[0], oS[1], bS[0], bS[1], C.violet, 2.5);
      T.arrow(ctx, oS[0], oS[1], aS[0], aS[1], C.cyan, 2.5);
      drawTip(ctx, bS[0], bS[1], C.violet);
      drawTip(ctx, aS[0], aS[1], C.cyan);
      drawLabel(ctx, 'a', aS[0] + 12, aS[1] - 10, C.cyan, 'left');
      drawLabel(ctx, 'b', bS[0] + 12, bS[1] - 10, C.violet, 'left');

      var cx = (oS[0] + sumS[0]) / 2, cy = (oS[1] + sumS[1]) / 2;
      drawLabel(ctx, '面积 = ' + T.fmt(area, 2), cx, cy, C.amber, 'center');

      drawLabel(ctx, 'a×b = ' + (cross >= 0 ? '+' : '') + T.fmt(cross, 2), 14, 20, cross >= 0 ? C.green : C.red, 'left');
      drawLabel(ctx, cross >= 0 ? '逆时针 (b 在 a 左侧)' : '顺时针 (b 在 a 右侧)', 14, 38, cross >= 0 ? C.green : C.red, 'left');

      // ---- right: isometric 3D ----
      ctx.save();
      ctx.strokeStyle = 'rgba(76,201,240,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (var i = -2.5; i <= 2.5; i += 0.5) {
        var p1 = iso(i, -2.5, 0), p2 = iso(i, 2.5, 0);
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        var p3 = iso(-2.5, i, 0), p4 = iso(2.5, i, 0);
        ctx.moveTo(p3[0], p3[1]);
        ctx.lineTo(p4[0], p4[1]);
      }
      ctx.stroke();
      ctx.restore();

      var oI = iso(0, 0, 0);
      var xI = iso(3.2, 0, 0), yI = iso(0, 3.2, 0), zI = iso(0, 0, 3.2);
      T.arrow(ctx, oI[0], oI[1], xI[0], xI[1], 'rgba(255,107,107,0.7)', 1.5);
      T.arrow(ctx, oI[0], oI[1], yI[0], yI[1], 'rgba(61,220,151,0.7)', 1.5);
      T.arrow(ctx, oI[0], oI[1], zI[0], zI[1], 'rgba(76,201,240,0.7)', 1.5);
      drawLabel(ctx, 'x', xI[0] + 6, xI[1] + 4, 'rgba(255,107,107,0.9)', 'left');
      drawLabel(ctx, 'y', yI[0] - 6, yI[1] + 4, 'rgba(61,220,151,0.9)', 'right');
      drawLabel(ctx, 'z', zI[0], zI[1] - 8, 'rgba(76,201,240,0.9)', 'center');

      var aI = iso(a.x, a.y, 0), bI = iso(b.x, b.y, 0), sumI = iso(sum.x, sum.y, 0);
      if (state.showPara) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(oI[0], oI[1]);
        ctx.lineTo(aI[0], aI[1]);
        ctx.lineTo(sumI[0], sumI[1]);
        ctx.lineTo(bI[0], bI[1]);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,183,3,0.14)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,183,3,0.6)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }
      T.arrow(ctx, oI[0], oI[1], aI[0], aI[1], C.cyan, 2);
      T.arrow(ctx, oI[0], oI[1], bI[0], bI[1], C.violet, 2);

      var zLen = T.clamp(cross * 0.35, -3.2, 3.2);
      var cI = iso(0, 0, zLen);
      var crossColor = cross >= 0 ? C.green : C.red;
      if (Math.abs(zLen) > 0.05) {
        T.arrow(ctx, oI[0], oI[1], cI[0], cI[1], crossColor, 2.5);
        drawLabel(ctx, 'a×b', cI[0] + 8, cI[1] + (zLen >= 0 ? -8 : 12), crossColor, 'left');
      }

      var r1 = iso(0.35, 0, 0), r2 = iso(0.35, 0, 0.35), r3 = iso(0, 0, 0.35);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,183,3,0.8)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(r1[0], r1[1]);
      ctx.lineTo(r2[0], r2[1]);
      ctx.lineTo(r3[0], r3[1]);
      ctx.stroke();
      ctx.restore();

      drawLabel(ctx, '右手定则：四指 a → b，拇指 = a×b', w / 2, h - 16, C.dim, 'center');
    }

    function updateReadout() {
      var a = state.a, b = state.b;
      var cross = vcross(a, b);
      var area = Math.abs(cross);
      var la = vlen(a), lb = vlen(b);
      var dot = vdot(a, b);
      var angle = Math.atan2(cross, dot) * 180 / Math.PI;
      var sinT = (la > 1e-9 && lb > 1e-9) ? cross / (la * lb) : 0;
      readout.innerHTML =
        '<span class="kv"><span class="k">a</span><span class="v">(' + T.fmt(a.x, 2) + ', ' + T.fmt(a.y, 2) + ')</span></span>' +
        '<span class="kv"><span class="k">b</span><span class="v">(' + T.fmt(b.x, 2) + ', ' + T.fmt(b.y, 2) + ')</span></span>' +
        '<span class="kv"><span class="k">a×b (z)</span><span class="v ' + (cross >= 0 ? 'good' : 'bad') + '">' + (cross >= 0 ? '+' : '') + T.fmt(cross, 3) + '</span></span>' +
        '<span class="kv"><span class="k">|a×b| = 面积</span><span class="v">' + T.fmt(area, 3) + '</span></span>' +
        '<span class="kv"><span class="k">sin θ</span><span class="v">' + T.fmt(sinT, 3) + '</span></span>' +
        '<span class="kv"><span class="k">a → b 有向角</span><span class="v">' + T.fmt(angle, 1) + '°</span></span>';
    }

    var c2d = T.canvas2d(canvas, function (ctx, w, h) {
      draw(ctx, w, h);
    }, { animate: false });

    function pointerPos(e) {
      var rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }
    function pickVector(sx, sy) {
      var aS = toScreen(state.a), bS = toScreen(state.b);
      var da = Math.hypot(sx - aS[0], sy - aS[1]);
      var db = Math.hypot(sx - bS[0], sy - bS[1]);
      return da <= db ? 'a' : 'b';
    }

    canvas.addEventListener('pointerdown', function (e) {
      layout(c2d.width, c2d.height);
      var p = pointerPos(e);
      if (p.x >= view.splitX) return;
      state.drag = pickVector(p.x, p.y);
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!state.drag) return;
      layout(c2d.width, c2d.height);
      var p = pointerPos(e);
      state[state.drag] = clampVec(toWorld(p.x, p.y));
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

    var crossCtl = T.controls(controlsEl, [
      {
        type: 'toggle', name: 'para', label: '显示平行四边形', value: true,
        onInput: function (v) { state.showPara = v; c2d.redraw(); },
      },
      {
        type: 'button', name: 'swap', label: '交换 a ↔ b',
        onClick: function () {
          var tmp = state.a;
          state.a = state.b;
          state.b = tmp;
          updateReadout();
          c2d.redraw();
        },
      },
      {
        type: 'button', name: 'reset', label: '重置',
        onClick: function () {
          state.a = { x: 3, y: 1 };
          state.b = { x: 1, y: 2.5 };
          state.showPara = true;
          crossCtl.set('para', true);
          updateReadout();
          c2d.redraw();
        },
      },
    ]);

    updateReadout();
  }
})();
