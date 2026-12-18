/**
 * Chapter 08 — Color, blending, depth, alpha cutoff and output curves.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;

  var QUAD_VS = [
    'attribute vec2 a_pos;',
    'varying vec2 v_uv;',
    'void main() {',
    '  v_uv = a_pos * 0.5 + 0.5;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}',
  ].join('\n');

  var BLEND_FS = [
    'precision mediump float;',
    'varying vec2 v_uv;',
    'uniform float u_kind;',
    'uniform vec4 u_color;',
    'uniform vec2 u_center;',
    'uniform float u_radius;',
    'uniform float u_aspect;',
    'void main() {',
    '  if (u_kind < 0.5) {',
    '    vec3 a = vec3(0.03, 0.05, 0.10);',
    '    vec3 b = vec3(0.14, 0.09, 0.28);',
    '    vec3 c = mix(a, b, v_uv.x * 0.55 + v_uv.y * 0.45);',
    '    vec2 g = abs(fract(v_uv * vec2(16.0, 10.0)) - 0.5);',
    '    float line = smoothstep(0.48, 0.5, max(g.x, g.y));',
    '    c += vec3(0.04, 0.06, 0.10) * line;',
    '    gl_FragColor = vec4(c, 1.0);',
    '  } else {',
    '    vec2 d = (v_uv - u_center) * vec2(u_aspect, 1.0) / u_radius;',
    '    float r = length(d);',
    '    if (r > 1.0) discard;',
    '    float edge = 1.0 - smoothstep(0.97, 1.0, r);',
    '    gl_FragColor = vec4(u_color.rgb, u_color.a * edge);',
    '  }',
    '}',
  ].join('\n');

  var CUTOFF_FS = [
    'precision mediump float;',
    'varying vec2 v_uv;',
    'uniform float u_kind;',
    'uniform float u_cutoff;',
    'uniform float u_useCutoff;',
    'uniform float u_aspect;',
    'void main() {',
    '  if (u_kind < 0.5) {',
    '    vec2 cell = floor(v_uv * vec2(20.0, 12.0));',
    '    float chk = mod(cell.x + cell.y, 2.0);',
    '    vec3 c = mix(vec3(0.06, 0.09, 0.16), vec3(0.12, 0.17, 0.28), chk);',
    '    gl_FragColor = vec4(c, 1.0);',
    '  } else {',
    '    vec2 p = (v_uv - vec2(0.5)) * vec2(u_aspect, 1.0);',
    '    float r = length(p) / 0.32;',
    '    float alpha = 1.0 - smoothstep(0.15, 1.0, r);',
    '    float cut = (u_useCutoff > 0.5 && u_cutoff > 0.0) ? 1.0 : 0.0;',
    '    if (cut > 0.5 && alpha < u_cutoff) discard;',
    '    vec3 col = mix(vec3(0.30, 0.79, 0.94), vec3(0.49, 0.36, 1.0), clamp(r, 0.0, 1.0));',
    '    float outA = cut > 0.5 ? 1.0 : alpha;',
    '    gl_FragColor = vec4(col, outA);',
    '  }',
    '}',
  ].join('\n');

  var BLEND_INFO = {
    normal: {
      rgb: 'SRC_ALPHA, ONE_MINUS_SRC_ALPHA',
      alpha: 'ONE, ONE_MINUS_SRC_ALPHA',
      eq: 'C = Cs·As + Cd·(1 − As)',
    },
    additive: {
      rgb: 'SRC_ALPHA, ONE',
      alpha: 'ONE, ONE',
      eq: 'C = Cs·As + Cd',
    },
    multiply: {
      rgb: 'DST_COLOR, ONE_MINUS_SRC_ALPHA',
      alpha: 'ONE, ONE_MINUS_SRC_ALPHA',
      eq: 'C = Cs·Cd + Cd·(1 − As)',
    },
    screen: {
      rgb: 'ONE, ONE_MINUS_SRC_COLOR',
      alpha: 'ONE, ONE_MINUS_SRC_COLOR',
      eq: 'C = Cs + Cd·(1 − Cs)',
    },
  };

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function aces(c) {
    c = Math.max(0, c);
    return clamp01((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14));
  }

  function gamma115(c) {
    return Math.pow(clamp01(c), 1 / 1.15);
  }

  function srgbCurve(c) {
    c = clamp01(c);
    return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }

  function rgbCss(rgb) {
    return 'rgb(' +
      Math.round(clamp01(rgb[0]) * 255) + ',' +
      Math.round(clamp01(rgb[1]) * 255) + ',' +
      Math.round(clamp01(rgb[2]) * 255) + ')';
  }

  function rgbHex(rgb) {
    return T.color.toHex({ r: clamp01(rgb[0]), g: clamp01(rgb[1]), b: clamp01(rgb[2]), a: 1 });
  }

  // ---------------------------------------------------------------------------
  // SVG diagrams
  // ---------------------------------------------------------------------------

  var BLEND_EQUATION_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 210" width="640" height="210" role="img" aria-label="标准混合方程示意图">' +
    '<defs>' +
    '<marker id="ch13-arr-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch13-arr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '<marker id="ch13-arr-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c5cff"/></marker>' +
    '</defs>' +
    '<rect x="24" y="34" width="112" height="46" rx="9" fill="rgba(76,201,240,0.16)" stroke="#4cc9f0"/>' +
    '<text x="80" y="62" fill="#4cc9f0" font-size="13" text-anchor="middle" font-family="ui-monospace, monospace">源 Cs</text>' +
    '<rect x="24" y="122" width="112" height="46" rx="9" fill="rgba(255,183,3,0.16)" stroke="#ffb703"/>' +
    '<text x="80" y="150" fill="#ffb703" font-size="13" text-anchor="middle" font-family="ui-monospace, monospace">目标 Cd</text>' +
    '<rect x="184" y="34" width="84" height="46" rx="9" fill="rgba(76,201,240,0.08)" stroke="#2a3f6b"/>' +
    '<text x="226" y="62" fill="#c9d7ee" font-size="13" text-anchor="middle" font-family="ui-monospace, monospace">× Fs</text>' +
    '<rect x="184" y="122" width="84" height="46" rx="9" fill="rgba(255,183,3,0.08)" stroke="#2a3f6b"/>' +
    '<text x="226" y="150" fill="#c9d7ee" font-size="13" text-anchor="middle" font-family="ui-monospace, monospace">× Fd</text>' +
    '<line x1="136" y1="57" x2="180" y2="57" stroke="#4cc9f0" stroke-width="1.6" marker-end="url(#ch13-arr-cyan)"/>' +
    '<line x1="136" y1="145" x2="180" y2="145" stroke="#ffb703" stroke-width="1.6" marker-end="url(#ch13-arr-amber)"/>' +
    '<circle cx="330" cy="101" r="20" fill="rgba(124,92,255,0.16)" stroke="#7c5cff" stroke-width="1.6"/>' +
    '<text x="330" y="107" fill="#c9d7ee" font-size="18" text-anchor="middle" font-family="ui-monospace, monospace">+</text>' +
    '<line x1="268" y1="57" x2="312" y2="88" stroke="#4cc9f0" stroke-width="1.6" marker-end="url(#ch13-arr-cyan)"/>' +
    '<line x1="268" y1="145" x2="312" y2="114" stroke="#ffb703" stroke-width="1.6" marker-end="url(#ch13-arr-amber)"/>' +
    '<rect x="392" y="76" width="224" height="50" rx="9" fill="rgba(124,92,255,0.16)" stroke="#7c5cff"/>' +
    '<text x="504" y="106" fill="#e8eefb" font-size="13" text-anchor="middle" font-family="ui-monospace, monospace">C_out = Cs·Fs + Cd·Fd</text>' +
    '<line x1="350" y1="101" x2="388" y2="101" stroke="#7c5cff" stroke-width="1.6" marker-end="url(#ch13-arr-violet)"/>' +
    '<text x="320" y="190" fill="#8fa3c7" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">逐通道计算：R、G、B（以及 A）分别套用同一方程</text>' +
    '</svg>' +
    '<div class="diagram-caption">标准混合方程：源颜色乘源因子，目标颜色乘目标因子，再相加。normal / additive / multiply / screen 只是 Fs、Fd 的取值不同。</div>' +
    '</div>';

  var ALPHA_CUTOFF_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 200" width="640" height="200" role="img" aria-label="Alpha Cutoff 阈值示意图">' +
    '<defs>' +
    '<linearGradient id="ch13-alpha-grad" x1="0" y1="0" x2="1" y2="0">' +
    '<stop offset="0%" stop-color="#4cc9f0" stop-opacity="1"/>' +
    '<stop offset="100%" stop-color="#4cc9f0" stop-opacity="0"/>' +
    '</linearGradient>' +
    '</defs>' +
    '<text x="60" y="30" fill="#c9d7ee" font-size="11" font-family="ui-monospace, monospace">alpha 1</text>' +
    '<text x="580" y="30" fill="#c9d7ee" font-size="11" text-anchor="end" font-family="ui-monospace, monospace">alpha 0</text>' +
    '<rect x="60" y="38" width="520" height="30" rx="6" fill="#0a1020" stroke="#1e2f52"/>' +
    '<rect x="60" y="38" width="520" height="30" rx="6" fill="url(#ch13-alpha-grad)"/>' +
    '<line x1="320" y1="34" x2="320" y2="184" stroke="#ffb703" stroke-width="1.6" stroke-dasharray="5 4"/>' +
    '<text x="326" y="92" fill="#ffb703" font-size="10.5" font-family="ui-monospace, monospace">cutoff = 0.5</text>' +
    '<text x="60" y="100" fill="#c9d7ee" font-size="11" font-family="ui-monospace, monospace">discard（硬边）</text>' +
    '<rect x="60" y="108" width="260" height="30" rx="6" fill="#4cc9f0"/>' +
    '<rect x="320" y="108" width="260" height="30" rx="6" fill="rgba(10,16,32,0.8)" stroke="#1e2f52" stroke-dasharray="4 3"/>' +
    '<text x="190" y="128" fill="#06101f" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">保留，写深度</text>' +
    '<text x="450" y="128" fill="#8fa3c7" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">discard，不写深度</text>' +
    '<text x="60" y="158" fill="#c9d7ee" font-size="11" font-family="ui-monospace, monospace">blend（软边）</text>' +
    '<rect x="60" y="166" width="520" height="26" rx="6" fill="#0a1020" stroke="#1e2f52"/>' +
    '<rect x="60" y="166" width="520" height="26" rx="6" fill="url(#ch13-alpha-grad)"/>' +
    '<text x="320" y="184" fill="#06101f" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">alpha 参与混合</text>' +
    '</svg>' +
    '<div class="diagram-caption">alpha cutoff 把连续透明度变成二值：alpha &lt; cutoff 的片元直接 discard（不写颜色也不写深度），其余按不透明处理；blend 则保留连续 alpha 参与混合。</div>' +
    '</div>';

  var COLOR_PIPELINE_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 640 180" width="640" height="180" role="img" aria-label="线性颜色到屏幕输出的管线示意图">' +
    '<defs>' +
    '<marker id="ch13-pipe-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker>' +
    '<marker id="ch13-pipe-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '<marker id="ch13-pipe-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#7c5cff"/></marker>' +
    '<marker id="ch13-pipe-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3ddc97"/></marker>' +
    '</defs>' +
    '<text x="74" y="34" fill="#8fa3c7" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">场景线性 HDR</text>' +
    '<text x="539" y="34" fill="#8fa3c7" font-size="10.5" text-anchor="middle" font-family="ui-monospace, monospace">屏幕像素（sRGB 编码）</text>' +
    '<rect x="18" y="46" width="112" height="54" rx="9" fill="rgba(76,201,240,0.14)" stroke="#4cc9f0"/>' +
    '<text x="74" y="78" fill="#4cc9f0" font-size="12" text-anchor="middle" font-family="ui-monospace, monospace">线性颜色</text>' +
    '<rect x="160" y="46" width="112" height="54" rx="9" fill="rgba(255,183,3,0.14)" stroke="#ffb703"/>' +
    '<text x="216" y="78" fill="#ffb703" font-size="12" text-anchor="middle" font-family="ui-monospace, monospace">曝光 / 亮度</text>' +
    '<rect x="302" y="46" width="124" height="54" rx="9" fill="rgba(124,92,255,0.14)" stroke="#7c5cff"/>' +
    '<text x="364" y="78" fill="#c9b8ff" font-size="12" text-anchor="middle" font-family="ui-monospace, monospace">ACES 色调映射</text>' +
    '<rect x="456" y="46" width="166" height="54" rx="9" fill="rgba(61,220,151,0.14)" stroke="#3ddc97"/>' +
    '<text x="539" y="70" fill="#3ddc97" font-size="12" text-anchor="middle" font-family="ui-monospace, monospace">输出传输</text>' +
    '<text x="539" y="88" fill="#b9c9e6" font-size="10" text-anchor="middle" font-family="ui-monospace, monospace">sRGB 分段 / 1/1.15 gamma</text>' +
    '<line x1="130" y1="73" x2="156" y2="73" stroke="#4cc9f0" stroke-width="1.6" marker-end="url(#ch13-pipe-cyan)"/>' +
    '<line x1="272" y1="73" x2="298" y2="73" stroke="#ffb703" stroke-width="1.6" marker-end="url(#ch13-pipe-amber)"/>' +
    '<line x1="426" y1="73" x2="452" y2="73" stroke="#7c5cff" stroke-width="1.6" marker-end="url(#ch13-pipe-violet)"/>' +
    '<text x="320" y="132" fill="#c9d7ee" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">标准 sRGB：c ≤ 0.0031308 ? 12.92·c : 1.055·c^(1/2.4) − 0.055</text>' +
    '<text x="320" y="154" fill="#ffb703" font-size="11" text-anchor="middle" font-family="ui-monospace, monospace">gfx 默认：ACES 后 pow(c, 1/1.15)（非标准 sRGB）</text>' +
    '</svg>' +
    '<div class="diagram-caption">标准线性光管线：线性颜色 → 曝光 → ACES 色调映射 → sRGB 分段传输。gfx 默认在 ACES 后使用 1/1.15 gamma 提升；设置 colorSpace: \'srgb\' 时才走标准 sRGB 曲线。启用 post 后处理时，场景先写入离屏 HDR 目标，由后处理管线负责输出传输。</div>' +
    '</div>';

  T.registerChapter({
    id: 'color',
    num: '13',
    group: '渲染',
    title: '颜色、混合与深度：像素最后怎么合成',
    subtitle: '颜色是 0..1 的浮点；半透明像素按标准混合方程叠加；深度测试决定谁挡住谁；输出前还有色调映射与 sRGB 曲线。',

    render: function () {
      return (
        '<div class="prose">' +
        '<h3>颜色与混合：标准模型</h3>' +
        '<p>在 GPU 里，颜色通常表示为每个通道 0..1 的浮点数（<strong>RGBA</strong>：红 Red、绿 Green、蓝 Blue、透明度 Alpha）。CSS 的 <code>#rgb</code> / <code>#rgba</code> / <code>#rrggbb</code> / <code>#rrggbbaa</code>、<code>rgb()</code>、<code>rgba()</code> 是 8 位 <strong>sRGB</strong> 编码值（也支持现代空格语法、<code>/</code> alpha 与百分比），需要换算成 0..1 并 clamp 到 0..1；<code>a</code> 表示不透明度（0 透明，1 不透明）。<strong>直通 alpha（straight alpha）</strong>的 RGB 不预先乘 alpha；<strong>预乘 alpha（premultiplied alpha）</strong>的 RGB 已经乘过 alpha，混合时源因子应使用 <code>ONE</code> 而不是 <code>SRC_ALPHA</code>，避免乘两次。</p>' +
        '<div class="callout tip"><div class="callout-title">术语解释：颜色与混合里的几个词</div>' +
        '<p><strong>源（source）</strong>：正在画的新像素；<strong>目标（destination）</strong>：画布/帧缓冲里已经有的像素。<strong>混合因子（blend factor）</strong>：给源和目标分配的权重，比如 <code>SRC_ALPHA</code> 表示“乘上源的透明度”。</p>' +
        '<p><strong>直通 alpha</strong>：颜色和透明度分开存，RGB 是“本来有多亮”，alpha 是“有多不透明”。<strong>预乘 alpha</strong>：RGB 已经乘过 alpha，相当于“已经按透明度调暗了”，所以混合时不能再乘一次。</p>' +
        '<p><strong>sRGB</strong>：显示器常用的非线性颜色编码，让暗部细节更均匀；<strong>线性空间（linear space）</strong>：光强真实相加的空间，光照和混合应该在这里做。<strong>gamma</strong>：用幂函数调整亮度，例如 <code>pow(c, 1/1.15)</code>。</p>' +
        '<p><strong>色调映射（tone mapping）</strong>：把可能超过 1 的高动态范围（HDR）颜色压回 0..1，同时尽量保留高光和饱和度；<strong>ACES</strong> 是电影工业常用的一条色调映射曲线。</p>' +
        '<p><strong>Alpha Cutoff</strong>：不混合，直接把 alpha 低于阈值的片元丢弃（<code>discard</code>），适合树叶、像素画这种“要么全透明、要么全不透明”的贴图。</p></div>' +
        '<p>标准混合方程是逐通道的：<code>C_out = C_src · F_src + C_dst · F_dst</code>。常见的 Porter-Duff / 合成模式对应不同因子（Porter-Duff 是经典的 alpha 合成模型，normal 就是 source-over：源覆盖在目标上）：</p>' +
        '<div class="formula">' +
        '混合方程：<span class="hl">C_out = C_src · F_src + C_dst · F_dst</span><br>' +
        'normal（source-over）: SRC_ALPHA, ONE_MINUS_SRC_ALPHA<br>' +
        'additive            : SRC_ALPHA, ONE（预乘 alpha 时源因子改为 ONE）<br>' +
        'multiply            : DST_COLOR, ONE_MINUS_SRC_ALPHA<br>' +
        'screen              : ONE, ONE_MINUS_SRC_COLOR' +
        '</div>' +
        '<p>混合是逐通道进行的：源颜色乘以源因子，目标颜色（帧缓冲里已有的颜色）乘以目标因子，两者相加。下面这个演示用真实的 <code>gl.blendFuncSeparate</code> 画两个重叠的圆，切换模式观察结果。</p>' +
        '<p><strong>gfx 的实现是……</strong>gfx 用 <code>parseColor()</code> 把 CSS 颜色解析成 <code>{ r, g, b, a }</code>（0..1）：支持 <code>#rgb</code> / <code>#rgba</code> / <code>#rrggbb</code> / <code>#rrggbbaa</code>（三位 / 四位缩写会展开成重复位），以及 <code>rgb()</code> / <code>rgba()</code> 的逗号旧语法和空格 + <code>/</code> 新语法（支持百分比）；所有通道最后都会 clamp 到 0..1。非法输入返回不透明白色的<b>新拷贝</b>。解析结果放在一个按「输入色彩空间 + trim 后字符串」为键的 <code>Map</code> 缓存里（最多 100 条），无论命中与否都返回新拷贝，调用方修改返回值不会污染缓存。默认 <code>inputColorSpace: \'linear\'</code> 原样返回 CSS 的 sRGB 通道值；传 <code>\'srgb\'</code>（或 <code>{ linear: true }</code>）时会经 <code>srgbToLinearChannel</code> 解码到线性光，对应渲染器的 <code>colorSpace: \'srgb\'</code>。gfx 默认使用直通 alpha（<code>createTexture</code> 关闭 <code>UNPACK_PREMULTIPLY_ALPHA</code>，渲染项默认 <code>premultiplied: false</code>），并在 <code>drawGroup</code> / <code>drawSealedRun</code> 里用 <code>blendFuncSeparate</code> 实现上面的因子映射（见下文源码）。</p>' +
        '</div>' +
        BLEND_EQUATION_DIAGRAM +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>混合模式：两个半透明圆如何叠加</h3><span class="demo-hint">gl.blendFuncSeparate</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch08-blend-canvas"></canvas>' +
        '<div class="stage-caption"><span>背景渐变 + 两个重叠的圆</span><span id="ch08-blend-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch08-blend-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch08-blend-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>深度、Alpha Cutoff 与输出曲线</h3>' +
        '<p>混合解决的是“半透明像素怎么叠”，深度测试解决的是“谁挡住谁”。深度缓冲为每个像素保存一个深度值；开启深度测试后，片元只有通过比较（OpenGL 默认 <code>LESS</code>，也可设为 <code>LEQUAL</code>）才会写入颜色和深度。半透明物体通常关闭深度写入（<code>depthWrite: false</code>），否则它会挡住后面本来应该透出来的东西。</p>' +
        '<p><strong>Alpha Cutoff</strong> 是另一种思路：不混合，而是直接丢弃 alpha 低于阈值的片元（<code>discard</code>）。被丢弃的片元不会写入颜色，也不会写入深度，所以像素画或树叶这类“要么完全透明、要么完全不透明”的贴图可以正常参与深度测试。</p>' +
        '<p><strong>颜色空间：</strong>光照和混合通常在<strong>线性空间</strong>里进行，而显示器按 <strong>sRGB</strong> 曲线解释亮度。标准的 sRGB 传输函数是分段曲线：低值段近似线性（<code>c · 12.92</code>），高值段是 <code>1.055 · c^(1/2.4) − 0.055</code>。ACES 是电影工业常用的色调映射曲线，用来把高动态范围颜色压回 0..1 并保持饱和度。</p>' +
        '<p><strong>gfx 的实现是……</strong>gfx 的默认片元着色器在非负的未 clamp HDR 颜色上做 ACES 色调映射，再 clamp 到 0..1 并做 <code>1/1.15</code> 的 gamma 提升——这是 gfx 的默认风格选择，不是标准 sRGB 传输曲线；如果设置 <code>colorSpace: \'srgb\'</code>，则改用标准 sRGB 分段曲线，此时宿主需要传入线性颜色（见 <code>srgbToLinear</code>）。启用后处理时着色器走 <code>u_useTonemap == 2</code> 的线性 HDR 分支，把色调映射与输出传输交给后处理管线，避免做两次。</p>' +
        '</div>' +
        ALPHA_CUTOFF_DIAGRAM +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>Alpha Cutoff：discard 与混合的区别</h3><span class="demo-hint">if (alpha &lt; u_cutoff) discard;</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch08-cutoff-canvas"></canvas>' +
        '<div class="stage-caption"><span>棋盘格背景 + 软边圆</span><span id="ch08-cutoff-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch08-cutoff-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch08-cutoff-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>Alpha Cutoff 着色器的三种写法</h3>' +
        '<p>上面的实时演示使用的是 <strong>GLSL ES 1.00</strong>（WebGL1 / WebGL2 通用）。核心只有一句 <code>if (alpha &lt; u_cutoff) discard;</code>：低于阈值的片元被直接丢弃，不写颜色也不写深度。WGSL 里同样用 <code>discard;</code>，但混合状态不在着色器里，而在创建渲染管线时写进 <code>blend</code> 描述符。</p>' +
        '</div>' +
        T.shaderTabs({
          title: 'Alpha Cutoff：软边圆 + discard',
          file: 'examples/gfx-tutorial/src/chapters/13-color-blend.js',
          webgpu: [
            'struct CutoffUniforms {',
            '  kind: f32,',
            '  cutoff: f32,',
            '  useCutoff: f32,',
            '  aspect: f32,',
            '};',
            '',
            '@group(0) @binding(0) var<uniform> u: CutoffUniforms;',
            '',
            'struct VertexOutput {',
            '  @builtin(position) clipPos: vec4<f32>,',
            '  @location(0) uv: vec2<f32>,',
            '};',
            '',
            '@vertex',
            'fn vs_main(@location(0) pos: vec2<f32>) -> VertexOutput {',
            '  var output: VertexOutput;',
            '  output.clipPos = vec4<f32>(pos, 0.0, 1.0);',
            '  output.uv = pos * 0.5 + 0.5;',
            '  return output;',
            '}',
            '',
            '@fragment',
            'fn fs_main(input: VertexOutput) -> @location(0) vec4<f32> {',
            '  let uv = input.uv;',
            '  if (u.kind < 0.5) {',
            '    let cell = floor(uv * vec2<f32>(20.0, 12.0));',
            '    let chk = (cell.x + cell.y) % 2.0;',
            '    let c = mix(vec3<f32>(0.06, 0.09, 0.16), vec3<f32>(0.12, 0.17, 0.28), chk);',
            '    return vec4<f32>(c, 1.0);',
            '  }',
            '  let p = (uv - vec2<f32>(0.5)) * vec2<f32>(u.aspect, 1.0);',
            '  let r = length(p) / 0.32;',
            '  let alpha = 1.0 - smoothstep(0.15, 1.0, r);',
            '  let cut = select(0.0, 1.0, u.useCutoff > 0.5 && u.cutoff > 0.0);',
            '  if (cut > 0.5 && alpha < u.cutoff) {',
            '    discard;',
            '  }',
            '  let col = mix(vec3<f32>(0.30, 0.79, 0.94), vec3<f32>(0.49, 0.36, 1.0), clamp(r, 0.0, 1.0));',
            '  let outA = select(alpha, 1.0, cut > 0.5);',
            '  return vec4<f32>(col, outA);',
            '}',
          ].join('\n'),
          webgl2: [
            '#version 300 es',
            '// ---- vertex shader ----',
            'layout(location = 0) in vec2 a_pos;',
            'out vec2 v_uv;',
            'void main() {',
            '  v_uv = a_pos * 0.5 + 0.5;',
            '  gl_Position = vec4(a_pos, 0.0, 1.0);',
            '}',
            '',
            '#version 300 es',
            '// ---- fragment shader ----',
            'precision mediump float;',
            'in vec2 v_uv;',
            'uniform float u_kind;',
            'uniform float u_cutoff;',
            'uniform float u_useCutoff;',
            'uniform float u_aspect;',
            'out vec4 fragColor;',
            'void main() {',
            '  if (u_kind < 0.5) {',
            '    vec2 cell = floor(v_uv * vec2(20.0, 12.0));',
            '    float chk = mod(cell.x + cell.y, 2.0);',
            '    vec3 c = mix(vec3(0.06, 0.09, 0.16), vec3(0.12, 0.17, 0.28), chk);',
            '    fragColor = vec4(c, 1.0);',
            '  } else {',
            '    vec2 p = (v_uv - vec2(0.5)) * vec2(u_aspect, 1.0);',
            '    float r = length(p) / 0.32;',
            '    float alpha = 1.0 - smoothstep(0.15, 1.0, r);',
            '    float cut = (u_useCutoff > 0.5 && u_cutoff > 0.0) ? 1.0 : 0.0;',
            '    if (cut > 0.5 && alpha < u_cutoff) discard;',
            '    vec3 col = mix(vec3(0.30, 0.79, 0.94), vec3(0.49, 0.36, 1.0), clamp(r, 0.0, 1.0));',
            '    float outA = cut > 0.5 ? 1.0 : alpha;',
            '    fragColor = vec4(col, outA);',
            '  }',
            '}',
          ].join('\n'),
          webgl1: [
            '// ---- vertex shader ----',
            'attribute vec2 a_pos;',
            'varying vec2 v_uv;',
            'void main() {',
            '  v_uv = a_pos * 0.5 + 0.5;',
            '  gl_Position = vec4(a_pos, 0.0, 1.0);',
            '}',
            '',
            '// ---- fragment shader ----',
            'precision mediump float;',
            'varying vec2 v_uv;',
            'uniform float u_kind;',
            'uniform float u_cutoff;',
            'uniform float u_useCutoff;',
            'uniform float u_aspect;',
            'void main() {',
            '  if (u_kind < 0.5) {',
            '    vec2 cell = floor(v_uv * vec2(20.0, 12.0));',
            '    float chk = mod(cell.x + cell.y, 2.0);',
            '    vec3 c = mix(vec3(0.06, 0.09, 0.16), vec3(0.12, 0.17, 0.28), chk);',
            '    gl_FragColor = vec4(c, 1.0);',
            '  } else {',
            '    vec2 p = (v_uv - vec2(0.5)) * vec2(u_aspect, 1.0);',
            '    float r = length(p) / 0.32;',
            '    float alpha = 1.0 - smoothstep(0.15, 1.0, r);',
            '    float cut = (u_useCutoff > 0.5 && u_cutoff > 0.0) ? 1.0 : 0.0;',
            '    if (cut > 0.5 && alpha < u_cutoff) discard;',
            '    vec3 col = mix(vec3(0.30, 0.79, 0.94), vec3(0.49, 0.36, 1.0), clamp(r, 0.0, 1.0));',
            '    float outA = cut > 0.5 ? 1.0 : alpha;',
            '    gl_FragColor = vec4(col, outA);',
            '  }',
            '}',
          ].join('\n'),
          note: '<strong>混合状态的位置：</strong>标准混合方程由源/目标因子决定。WebGL 用全局状态 <code>gl.enable(gl.BLEND)</code> + <code>gl.blendFuncSeparate(...)</code> 设置因子；WebGPU 没有全局混合开关，混合因子写在创建渲染管线时的 <code>fragment.targets[0].blend</code> 描述符里（例如 normal：<code>color.srcFactor = "src-alpha"</code>、<code>color.dstFactor = "one-minus-src-alpha"</code>，alpha 通道单独给 <code>srcFactor = "one"</code>、<code>dstFactor = "one-minus-src-alpha"</code>）。gfx 的批量路径（<code>drawGroup</code> / <code>drawSealedRun</code>）用 <code>blendFuncSeparate</code> 实现同一组因子；材质路径另有 <code>applyMaterialBlend</code>。WebGPU 后端用同一张 <code>BLEND</code> 因子表，<code>pipeline()</code> 在预乘 alpha 时把 <code>src-alpha</code> 换成 <code>one</code>（只影响 normal / additive），screen 用 <code>one</code> / <code>one-minus-src</code>（WebGPU 没有 GL 的 <code>one-minus-src-color</code> 拼写）。<br><strong>discard：</strong>WGSL 同样支持 <code>discard;</code>，被丢弃的片元不写颜色也不写深度，语义与 GLSL 一致。<br><strong>绑定与 uniform：</strong>WebGL 的 uniform 是全局名字，WebGPU 通过 <code>@group(0) @binding(0)</code> 绑定 uniform 块；本示例不采样纹理，因此不涉及 WebGL 纹理原点在左下角、WebGPU 在左上角的差异（采样图片时通常需要翻转 V 或调整 UV）。<br><strong>WebGL1 回退：</strong>GLSL ES 1.00 版本就是上面实时演示使用的着色器，在 WebGL1 和 WebGL2 上都能运行；WebGL2 版本只是升级到 <code>#version 300 es</code>、<code>in/out</code> 和 <code>fragColor</code>，功能完全等价。',
        }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>色调映射与输出曲线：同一个输入值，四种显示结果</h3><span class="demo-hint">ACES · gamma 1/1.15 · sRGB</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch08-tonemap-canvas" class="short"></canvas>' +
        '<div class="stage-caption"><span>从左到右：原始输入 · ACES · ACES + 1/1.15（gfx 默认）· ACES + sRGB（标准）</span><span id="ch08-tonemap-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch08-tonemap-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch08-tonemap-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>颜色管线：从线性场景颜色到屏幕像素</h3>' +
        '<p>把上面的阶段串起来：场景着色器输出线性颜色，经过曝光/亮度调整，再由 ACES 色调映射压缩高光，最后通过输出传输函数编码成显示器能正确解释的像素值。标准管线使用 sRGB 分段曲线；gfx 默认使用 <code>1/1.15</code> gamma 提升，只有设置 <code>colorSpace: \'srgb\'</code> 时才切换到标准 sRGB 曲线。</p>' +
        '<p><strong>gfx 的新增后处理管线：</strong>gfx 还提供可选的 <code>post</code> 后处理管线（<code>RenderContextOptions.post</code> / <code>setPost</code>，GL 与 WebGPU 各有 <code>renderer/gl/post.ts</code> / <code>renderer/gpu/post.ts</code>）。启用后场景先渲染到离屏 HDR 目标（GL 侧默认 <code>rgba16f</code>，16 位浮点纹理，能存超过 1 的亮度；GPU 侧同样用 <code>rgba16f</code> 场景目标），由后处理管线负责最终的色调映射与输出传输。此时 GL 的批量路径把 <code>u_useTonemap</code> 设为 2（线性 HDR，着色器不做事调映射与输出编码）并关闭 <code>u_srgbOut</code>（<code>gl/index.ts:2262-2279</code>），材质路径同样 <code>useTonemap = 2</code>、<code>srgbOut = 0</code>（<code>gl/index.ts:1377-1379</code>），避免重复做 ACES 与 gamma / sRGB 编码。WebGPU 的材质 / 辅助目标渲染也会传 <code>useTonemap: 2, srgbOut: 0</code>（<code>gpu/index.ts:1806-1807</code>）。</p>' +
        '</div>' +
        COLOR_PIPELINE_DIAGRAM +

        '<div class="prose">' +
        '<h3>动画：sRGB 曲线长什么样</h3>' +
        '<p>横轴是线性输入 0..1，纵轴是经过曲线后的输出。拖动滑块或让标记自动扫描，比较标准 sRGB、gfx 默认的 1/1.15 gamma、ACES 和 ACES+sRGB 四条曲线。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>输出曲线：输入值沿曲线走一遍</h3><span class="demo-hint">sRGB · gamma 1/1.15 · ACES</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch13-srgb-anim-canvas"></canvas>' +
        '<div class="stage-caption"><span>横轴：线性输入 · 纵轴：输出值</span><span id="ch13-srgb-anim-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch13-srgb-anim-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch13-srgb-anim-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>为什么用 blendFuncSeparate</h3>' +
        '<p>在标准混合模型里，RGB 和 alpha 通道可以使用不同的因子。<code>gl.blendFunc(src, dst)</code> 对 RGB 和 alpha 使用同一组因子；<code>gl.blendFuncSeparate(srcRGB, dstRGB, srcAlpha, dstAlpha)</code> 则允许分别设置。对直通 alpha 的 source-over 合成，RGB 需要乘 <code>SRC_ALPHA</code>（<code>Cs·As</code>），alpha 通道本身应该直接加上 <code>As</code>，而不是再乘一次 <code>As</code>（否则会得到 <code>As²</code>）。</p>' +
        '<p><strong>gfx 的实现是……</strong>gfx 在 <code>drawGroup</code> 里用 <code>blendFuncSeparate</code> 做映射：normal 模式下 RGB 用 <code>SRC_ALPHA / ONE_MINUS_SRC_ALPHA</code>，alpha 用 <code>ONE / ONE_MINUS_SRC_ALPHA</code>；预乘 alpha 时把 <code>srcRGB</code> 从 <code>SRC_ALPHA</code> 换成 <code>ONE</code>，alpha 因子不变。在缺少 <code>blendFuncSeparate</code> 的极简 GL 环境里退化为 <code>blendFunc</code>。</p>' +
        '<p><strong>材质路径：</strong>gfx 的 <code>MaterialOptions</code> 还提供 <code>transparent</code> 与 <code>premultiplied</code> 开关：<code>blend: \'normal\'</code> 时只有 <code>transparent: true</code> 才开启混合，非 normal 模式始终开启混合；<code>premultiplied: true</code> 时源 RGB 因子从 <code>SRC_ALPHA</code> 换成 <code>ONE</code>（<code>base.ts:105-114</code>）。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>动画：直通 alpha vs 预乘 alpha</h3>' +
        '<p>左边用直通 alpha（RGB 不预乘，混合时乘 <code>SRC_ALPHA</code>），右边用预乘 alpha（RGB 已经乘过 alpha，混合时乘 <code>ONE</code>）。两块色块在背景上移动，观察边缘和叠加结果是否一致。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>预乘 alpha：同一个半透明色块，两种存法</h3><span class="demo-hint">SRC_ALPHA vs ONE</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch13-premult-anim-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：直通 alpha · 右：预乘 alpha</span><span id="ch13-premult-anim-info"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch13-premult-anim-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch13-premult-anim-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>源码：颜色解析、混合状态与输出曲线</h3>' +
        '<p><strong>看懂这段代码：</strong>输入是 CSS 颜色字符串和可选色彩空间；先按 <code>inputColorSpace + trim 后的输入</code> 查缓存并返回拷贝，再按 <code>#hex</code> / <code>rgba?()</code> 分支解析（内部会把通道 clamp 到 0..1），非法输入回退到不透明白色的拷贝；若输入空间是 <code>srgb</code> 再做 sRGB → 线性解码，最后写入缓存（最多 100 条，存的是拷贝）并返回新的 <code>{ r, g, b, a }</code>。</p>' +
        '</div>' +
        T.code(
          "export function parseColor(\n" +
          "  colorStr: string,\n" +
          "  spaceOrOptions: InputColorSpace | ParseColorOptions = 'linear',\n" +
          "): Color {\n" +
          "  const inputColorSpace: InputColorSpace =\n" +
          "    typeof spaceOrOptions === 'string'\n" +
          "      ? spaceOrOptions\n" +
          "      : spaceOrOptions.linear === true\n" +
          "        ? 'srgb'\n" +
          "        : spaceOrOptions.inputColorSpace ?? 'linear'\n" +
          "  const input = colorStr.trim()\n" +
          "  const cacheKey = `${inputColorSpace}\\u0000${input}`\n" +
          "  const cached = colorCache.get(cacheKey)\n" +
          "  if (cached) return copyColor(cached)\n\n" +
          "  let color: Color\n" +
          "  if (input.startsWith('#')) {\n" +
          "    color = parseHexColor(input.slice(1)) ?? copyColor(INVALID_COLOR)\n" +
          "  } else if (/^rgba?\\(/i.test(input)) {\n" +
          "    color = parseRgbFunction(input) ?? copyColor(INVALID_COLOR)\n" +
          "  } else {\n" +
          "    color = copyColor(INVALID_COLOR)\n" +
          "  }\n\n" +
          "  if (inputColorSpace === 'srgb') color = linearizeColor(color)\n\n" +
          "  if (colorCache.size < 100) {\n" +
          "    colorCache.set(cacheKey, copyColor(color))\n" +
          "  }\n" +
          "  return color\n" +
          "}",
          { file: 'packages/gfx/src/utils.ts', lines: '209-239', title: 'parseColor：CSS 颜色 → 0..1 RGBA' }
        ) +
        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是这一批绘制项的 <code>blendMode</code> 和是否预乘 alpha；先决定 RGB 源因子（预乘用 <code>ONE</code>，否则 <code>SRC_ALPHA</code>），再按模式选目标因子，最后调用 <code>blendFuncSeparate</code> 设置到 GL 状态（极简 GL 环境缺少 <code>blendFuncSeparate</code> 时退化为 <code>blendFunc</code>）。输出是下一次 draw call 使用的混合状态。注意 screen 的源因子是 <code>ONE</code>，multiply / screen 的源因子不随预乘标志变化。</p>' +
        '</div>' +
        T.code(
          "const blendMode = items[0]?.blendMode ?? 'normal'\n" +
          "const pma = items.some((it) => it.premultiplied === true)\n" +
          "const srcRgb = pma ? gl.ONE : gl.SRC_ALPHA\n" +
          "// blendFuncSeparate is core in both WebGL1 and WebGL2, but minimal GL\n" +
          "// mocks may omit it and degrade to plain blendFunc when absent.\n" +
          "const blendSep = (gl as { blendFuncSeparate?: (...) => void }).blendFuncSeparate\n" +
          "const blend = (srcRgb: number, dstRgb: number, srcA: number, dstA: number): void => {\n" +
          "  if (blendSep) blendSep.call(gl, srcRgb, dstRgb, srcA, dstA)\n" +
          "  else gl.blendFunc(srcRgb, dstRgb)\n" +
          "}\n" +
          "switch (blendMode) {\n" +
          "  case 'additive':\n" +
          "    blend(srcRgb, gl.ONE, gl.ONE, gl.ONE)\n" +
          "    break\n" +
          "  case 'multiply':\n" +
          "    blend(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)\n" +
          "    break\n" +
          "  case 'screen':\n" +
          "    blend(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_COLOR)\n" +
          "    break\n" +
          "  default:\n" +
          "    blend(srcRgb, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)\n" +
          "}",
          { file: 'packages/gfx/src/renderer/gl/index.ts', lines: '2042-2066', title: 'drawGroup 里的混合模式切换' }
        ) +
        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是纹理颜色、顶点颜色和 <code>u_alphaCutoff</code>；先算出最终 alpha，如果 cutoff &gt; 0 且 alpha 低于阈值就 <code>discard</code>，否则继续输出颜色。输出是“保留”或“丢弃”的片元。</p>' +
        '</div>' +
        T.code(
          "uniform float u_alphaCutoff;\n\n" +
          "void main() {\n" +
          "  vec4 base = u_useTexture ? texture2D(u_texture, v_texCoord) : vec4(1.0, 1.0, 1.0, 1.0);\n" +
          "  vec3 color = base.rgb * v_color.rgb;\n" +
          "  float alpha = base.a * v_color.a;\n" +
          "  if (u_alphaCutoff > 0.0 && alpha < u_alphaCutoff) discard;",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '253-259', title: 'alpha cutoff：低于阈值直接丢弃' }
        ) +
        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是线性颜色；先把负值截到 0（<code>max(color, 0.0)</code>），在未 clamp 的 HDR 值上做 ACES 色调映射，再 clamp 到 0..1，最后按 <code>u_srgbOut</code> 选择标准 sRGB 分段曲线或 gfx 默认的 1/1.15 gamma，输出屏幕像素颜色。<code>u_useTonemap == 2</code> 表示线性 HDR 目标（后处理接管输出传输），此时颜色原样输出；<code>u_skipTonemap</code> 在另一分支只做 clamp。</p>' +
        '</div>' +
        T.code(
          "  if (u_useTonemap == 2) {\n" +
          "    // Linear HDR target: post-processing owns the output transfer.\n" +
          "  } else if (!u_skipTonemap) {\n" +
          "    color = max(color, 0.0);\n" +
          "    if (u_useTonemap == 1) {\n" +
          "      // ACES 色调映射\n" +
          "      color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);\n" +
          "    }\n" +
          "    color = clamp(color, 0.0, 1.0);\n" +
          "    if (u_srgbOut) {\n" +
          "      // 标准 sRGB 分段曲线\n" +
          "      color = mix(\n" +
          "        color * 12.92,\n" +
          "        1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,\n" +
          "        step(vec3(0.0031308), color)\n" +
          "      );\n" +
          "    } else {\n" +
          "      // gfx 默认：1/1.15 gamma 提升\n" +
          "      color = pow(color, vec3(1.0 / 1.15));\n" +
          "    }\n" +
          "  } else {\n" +
          "    color = clamp(color, 0.0, 1.0);\n" +
          "  }",
          { file: 'packages/gfx/src/renderer/gl/shader.ts', lines: '324-343', title: 'ACES 色调映射与输出曲线' }
        ) +

        '<div class="prose">' +
        '<h3>术语速查</h3>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">alpha</div><h4>直通 vs 预乘</h4><p>直通：RGB 和 alpha 分开存，混合时 RGB 乘 <code>SRC_ALPHA</code>。预乘：RGB 已乘过 alpha，混合时乘 <code>ONE</code>，避免乘两次。</p></div>' +
        '<div class="card"><div class="card-tag">blend</div><h4>混合方程</h4><p><code>C_out = C_src·F_src + C_dst·F_dst</code>。源是新像素，目标是画布已有像素，因子决定各自权重。</p></div>' +
        '<div class="card"><div class="card-tag">cutoff</div><h4>Alpha Cutoff</h4><p>alpha 低于阈值就 <code>discard</code>，不写颜色也不写深度；适合树叶、像素画等硬边透明。</p></div>' +
        '<div class="card"><div class="card-tag">sRGB</div><h4>sRGB 与线性空间</h4><p>sRGB 是显示器的非线性编码；光照和混合应在线性空间做，输出前再编码回 sRGB。</p></div>' +
        '<div class="card"><div class="card-tag">ACES</div><h4>色调映射</h4><p>把 HDR 高光压回 0..1 的曲线，电影工业常用；gfx 默认在 ACES 后再做 1/1.15 gamma。</p></div>' +
        '<div class="card"><div class="card-tag">depth</div><h4>深度写入</h4><p>半透明物体通常关闭深度写入，避免挡住后面本应透出来的东西；不透明物体正常写深度。</p></div>' +
        '</div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>颜色在 GPU 里是 0..1 的 RGBA 浮点；CSS 颜色是 8 位 sRGB 编码值，需要换算到 0..1 并 clamp。gfx 的 <code>parseColor()</code> 支持 <code>#rgb</code> / <code>#rgba</code> / <code>#rrggbb</code> / <code>#rrggbbaa</code>、逗号与空格格式的 <code>rgb()</code> / <code>rgba()</code>（含百分比），按输入色彩空间分别缓存并总是返回新拷贝；<code>colorSpace: \'srgb\'</code> 时可经 <code>srgbToLinear</code> 解码。</li>' +
        '<li>标准混合方程是 <code>C_out = C_src · F_src + C_dst · F_dst</code>；normal / additive / multiply / screen 只是因子不同（screen 用 <code>ONE / ONE_MINUS_SRC_COLOR</code>，additive 预乘时源因子改为 <code>ONE</code>）。</li>' +
        '<li>直通 alpha 的 source-over 用 <code>SRC_ALPHA</code> 作为 RGB 源因子，预乘 alpha 用 <code>ONE</code>；alpha 通道用 <code>blendFuncSeparate</code> 单独设置因子，避免 <code>As²</code>。gfx 的 <code>drawGroup</code> / <code>drawSealedRun</code> 与 WebGPU <code>pipeline()</code> 按这个映射实现。</li>' +
        '<li>深度测试决定遮挡关系；半透明物体通常关闭深度写入，而 alpha cutoff 用 <code>discard</code> 让透明区域不写深度。</li>' +
        '<li>标准 sRGB 输出是分段曲线；gfx 默认在未 clamp 的 HDR 值上做 ACES 色调映射，再 clamp 并做 <code>1/1.15</code> gamma 提升；设置 <code>colorSpace: \'srgb\'</code> 时改用标准 sRGB 曲线；启用 <code>post</code> 时着色器输出线性 HDR（<code>u_useTonemap == 2</code>），把输出传输交给后处理。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // ---------------------------------------------------------------------
      // Demo A: blend modes (WebGL)
      // ---------------------------------------------------------------------
      var blendCanvas = root.querySelector('#ch08-blend-canvas');
      var blendInfo = root.querySelector('#ch08-blend-info');
      var blendReadout = root.querySelector('#ch08-blend-readout');
      var blendControlsEl = root.querySelector('#ch08-blend-controls');

      var blendState = { mode: 'normal', alphaA: 0.75, alphaB: 0.75 };
      var colorA = T.color.parse('#4cc9f0');
      var colorB = T.color.parse('#ffb703');
      var blendBuffer = null;

      function applyBlend(gl, mode) {
        var srcRgb = gl.SRC_ALPHA;
        var dstRgb = gl.ONE_MINUS_SRC_ALPHA;
        var srcA = gl.ONE;
        var dstA = gl.ONE_MINUS_SRC_ALPHA;
        if (mode === 'additive') {
          dstRgb = gl.ONE;
          dstA = gl.ONE;
        } else if (mode === 'multiply') {
          srcRgb = gl.DST_COLOR;
        } else if (mode === 'screen') {
          srcRgb = gl.ONE;
          dstRgb = gl.ONE_MINUS_SRC_COLOR;
          dstA = gl.ONE_MINUS_SRC_COLOR;
        }
        if (gl.blendFuncSeparate) {
          gl.blendFuncSeparate(srcRgb, dstRgb, srcA, dstA);
        } else {
          gl.blendFunc(srcRgb, dstRgb);
        }
      }

      function updateBlendReadout() {
        var info = BLEND_INFO[blendState.mode];
        blendReadout.innerHTML =
          '<span class="kv"><span class="k">模式</span><span class="v">' + blendState.mode + '</span></span>' +
          '<span class="kv"><span class="k">RGB 因子</span><span class="v">' + info.rgb + '</span></span>' +
          '<span class="kv"><span class="k">Alpha 因子</span><span class="v">' + info.alpha + '</span></span>' +
          '<span class="kv"><span class="k">方程</span><span class="v">' + info.eq + '</span></span>' +
          '<span class="kv"><span class="k">alpha A / B</span><span class="v">' +
          T.fmt(blendState.alphaA, 2) + ' / ' + T.fmt(blendState.alphaB, 2) + '</span></span>';
      }

      var blendDemo = T.gl.create(blendCanvas, {
        vertex: QUAD_VS,
        fragment: BLEND_FS,
        clear: [0.024, 0.035, 0.07, 1],
        onFrame: function (gl, d) {
          if (!blendBuffer) {
            blendBuffer = T.glBuffer(gl, new Float32Array([
              -1, -1, 1, -1, -1, 1,
              -1, 1, 1, -1, 1, 1,
            ]), gl.ARRAY_BUFFER, gl.STATIC_DRAW);
          }
          d.use();
          gl.bindBuffer(gl.ARRAY_BUFFER, blendBuffer);
          var loc = d.attrib('a_pos');
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

          d.uniform('u_aspect', (d.width || 1) / Math.max(1, d.height || 1));

          // Background: no blending.
          gl.disable(gl.BLEND);
          d.uniform('u_kind', 0);
          d.uniform('u_color', [0, 0, 0, 1]);
          d.uniform('u_center', [0, 0]);
          d.uniform('u_radius', 1);
          gl.drawArrays(gl.TRIANGLES, 0, 6);

          // Two overlapping circles with the selected blend mode.
          gl.enable(gl.BLEND);
          applyBlend(gl, blendState.mode);
          d.uniform('u_kind', 1);
          d.uniform('u_radius', 0.30);

          d.uniform('u_center', [0.40, 0.5]);
          d.uniform('u_color', [colorA.r, colorA.g, colorA.b, blendState.alphaA]);
          gl.drawArrays(gl.TRIANGLES, 0, 6);

          d.uniform('u_center', [0.60, 0.5]);
          d.uniform('u_color', [colorB.r, colorB.g, colorB.b, blendState.alphaB]);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        },
        onError: function (msg) {
          if (msg) blendInfo.textContent = msg;
        },
      });

      if (blendDemo) {
        T.controls(blendControlsEl, [
          {
            type: 'select', name: 'mode', label: '混合模式', value: blendState.mode,
            options: [
              { value: 'normal', label: 'normal（正常）' },
              { value: 'additive', label: 'additive（叠加）' },
              { value: 'multiply', label: 'multiply（正片叠底）' },
              { value: 'screen', label: 'screen（滤色）' },
            ],
            onInput: function (v) { blendState.mode = v; updateBlendReadout(); },
          },
          {
            type: 'slider', name: 'alphaA', label: '圆 A alpha（青）', min: 0, max: 1, step: 0.01, value: blendState.alphaA,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { blendState.alphaA = v; updateBlendReadout(); },
          },
          {
            type: 'slider', name: 'alphaB', label: '圆 B alpha（琥珀）', min: 0, max: 1, step: 0.01, value: blendState.alphaB,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { blendState.alphaB = v; updateBlendReadout(); },
          },
        ]);
        blendInfo.textContent = (blendDemo.isWebGL2 ? 'WebGL2' : 'WebGL1') + ' · 背景不混合，圆形开启混合';
        updateBlendReadout();
      }

      // ---------------------------------------------------------------------
      // Demo B: alpha cutoff (WebGL)
      // ---------------------------------------------------------------------
      var cutoffCanvas = root.querySelector('#ch08-cutoff-canvas');
      var cutoffInfo = root.querySelector('#ch08-cutoff-info');
      var cutoffReadout = root.querySelector('#ch08-cutoff-readout');
      var cutoffControlsEl = root.querySelector('#ch08-cutoff-controls');

      var cutoffState = { cutoff: 0.5, useCutoff: true };
      var cutoffBuffer = null;

      function updateCutoffReadout() {
        var effectiveDiscard = cutoffState.useCutoff && cutoffState.cutoff > 0;
        cutoffReadout.innerHTML =
          '<span class="kv"><span class="k">模式</span><span class="v ' + (effectiveDiscard ? 'warn' : 'good') + '">' +
          (effectiveDiscard ? 'discard（硬边）' : 'blend（软边）') + '</span></span>' +
          '<span class="kv"><span class="k">cutoff</span><span class="v">' + T.fmt(cutoffState.cutoff, 2) + '</span></span>' +
          '<span class="kv"><span class="k">片元规则</span><span class="v">' +
          (cutoffState.useCutoff && cutoffState.cutoff > 0
            ? 'alpha < cutoff → discard；其余 alpha = 1'
            : cutoffState.useCutoff
              ? 'cutoff = 0：测试关闭，alpha 原样输出'
              : 'alpha 原样输出，SRC_ALPHA / ONE_MINUS_SRC_ALPHA 混合') +
          '</span></span>';
      }

      var cutoffDemo = T.gl.create(cutoffCanvas, {
        vertex: QUAD_VS,
        fragment: CUTOFF_FS,
        clear: [0.024, 0.035, 0.07, 1],
        onFrame: function (gl, d) {
          if (!cutoffBuffer) {
            cutoffBuffer = T.glBuffer(gl, new Float32Array([
              -1, -1, 1, -1, -1, 1,
              -1, 1, 1, -1, 1, 1,
            ]), gl.ARRAY_BUFFER, gl.STATIC_DRAW);
          }
          d.use();
          gl.bindBuffer(gl.ARRAY_BUFFER, cutoffBuffer);
          var loc = d.attrib('a_pos');
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

          d.uniform('u_aspect', (d.width || 1) / Math.max(1, d.height || 1));

          // Checkerboard background.
          gl.disable(gl.BLEND);
          d.uniform('u_kind', 0);
          gl.drawArrays(gl.TRIANGLES, 0, 6);

          d.uniform('u_kind', 1);
          d.uniform('u_cutoff', cutoffState.cutoff);
          d.uniform('u_useCutoff', cutoffState.useCutoff ? 1 : 0);

          if (cutoffState.useCutoff && cutoffState.cutoff > 0) {
            gl.disable(gl.BLEND);
          } else {
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          }
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        },
        onError: function (msg) {
          if (msg) cutoffInfo.textContent = msg;
        },
      });

      if (cutoffDemo) {
        T.controls(cutoffControlsEl, [
          {
            type: 'slider', name: 'cutoff', label: 'alpha cutoff', min: 0, max: 1, step: 0.01, value: cutoffState.cutoff,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { cutoffState.cutoff = v; updateCutoffReadout(); },
          },
          {
            type: 'toggle', name: 'useCutoff', label: 'discard 模式（关闭 = 混合）', value: cutoffState.useCutoff,
            onInput: function (v) { cutoffState.useCutoff = v; updateCutoffReadout(); },
          },
        ]);
        cutoffInfo.textContent = (cutoffDemo.isWebGL2 ? 'WebGL2' : 'WebGL1') + ' · 软边圆 alpha 从中心 1 渐变到边缘 0';
        updateCutoffReadout();
      }

      // ---------------------------------------------------------------------
      // Demo C: tonemap / sRGB comparison (Canvas2D)
      // ---------------------------------------------------------------------
      var tmCanvas = root.querySelector('#ch08-tonemap-canvas');
      var tmInfo = root.querySelector('#ch08-tonemap-info');
      var tmReadout = root.querySelector('#ch08-tonemap-readout');
      var tmControlsEl = root.querySelector('#ch08-tonemap-controls');

      var tmState = { color: '#4cc9f0', brightness: 1.0 };
      var tm2d = null;

      function tmStages() {
        var base = T.color.parse(tmState.color);
        var b = tmState.brightness;
        var input = [base.r * b, base.g * b, base.b * b];
        return {
          input: input,
          stages: [
            {
              name: '原始输入',
              sub: 'clamp(input)',
              rgb: [clamp01(input[0]), clamp01(input[1]), clamp01(input[2])],
            },
            {
              name: 'ACES',
              sub: '仅色调映射',
              rgb: [aces(input[0]), aces(input[1]), aces(input[2])],
            },
            {
              name: 'ACES + 1/1.15',
              sub: 'gfx 默认输出',
              rgb: [gamma115(aces(input[0])), gamma115(aces(input[1])), gamma115(aces(input[2]))],
            },
            {
              name: 'ACES + sRGB',
              sub: "colorSpace: 'srgb'",
              rgb: [srgbCurve(aces(input[0])), srgbCurve(aces(input[1])), srgbCurve(aces(input[2]))],
            },
          ],
        };
      }

      function drawTonemap(ctx, w, h) {
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var data = tmStages();
        var stages = data.stages;
        var pad = w < 420 ? 8 : 14;
        var gap = w < 420 ? 6 : 10;
        var sw = (w - pad * 2 - gap * 3) / 4;
        var top = 34;
        var sh = Math.max(40, h - top - 44);
        var compact = sw < 96;
        var names = compact
          ? ['输入', 'ACES', 'ACES+1/1.15', 'ACES+sRGB']
          : ['原始输入', 'ACES', 'ACES + 1/1.15', 'ACES + sRGB'];
        var labelSize = Math.max(9, Math.min(12, sw / 7.5));
        var hexSize = Math.max(9, Math.min(11, sw / 8));

        for (var i = 0; i < stages.length; i++) {
          var x = pad + i * (sw + gap);
          ctx.fillStyle = rgbCss(stages[i].rgb);
          T.roundRect(ctx, x, top, sw, sh, 8);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.12)';
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.fillStyle = '#c9d7ee';
          ctx.font = '600 ' + labelSize.toFixed(1) + 'px ui-monospace, Menlo, monospace';
          ctx.fillText(names[i], x + sw / 2, 18);

          ctx.fillStyle = '#6b7c9c';
          ctx.font = hexSize.toFixed(1) + 'px ui-monospace, Menlo, monospace';
          ctx.fillText(rgbHex(stages[i].rgb), x + sw / 2, h - 14);
        }
      }

      function updateTmReadout() {
        var data = tmStages();
        var stages = data.stages;
        tmReadout.innerHTML =
          '<span class="kv"><span class="k">输入（×亮度）</span><span class="v">' + T.fmtVec(data.input, 2) + '</span></span>' +
          '<span class="kv"><span class="k">原始输入</span><span class="v">' + rgbHex(stages[0].rgb) + '</span></span>' +
          '<span class="kv"><span class="k">ACES</span><span class="v">' + rgbHex(stages[1].rgb) + '</span></span>' +
          '<span class="kv"><span class="k">ACES + 1/1.15</span><span class="v">' + rgbHex(stages[2].rgb) + '</span></span>' +
          '<span class="kv"><span class="k">ACES + sRGB</span><span class="v">' + rgbHex(stages[3].rgb) + '</span></span>';
      }

      tm2d = T.canvas2d(tmCanvas, drawTonemap, { animate: false });
      T.controls(tmControlsEl, [
        {
          type: 'color', name: 'color', label: '基础颜色', value: tmState.color,
          onInput: function (v) { tmState.color = v; tm2d.redraw(); updateTmReadout(); },
        },
        {
          type: 'slider', name: 'brightness', label: '亮度倍数', min: 0.2, max: 2, step: 0.05, value: tmState.brightness,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { tmState.brightness = v; tm2d.redraw(); updateTmReadout(); },
        },
      ]);
      tmInfo.textContent = '输入值按 gfx 的方式直接乘亮度，再分别经过不同曲线';
      updateTmReadout();

      // ---------------------------------------------------------------------
      // Demo D: sRGB / gamma / ACES curve animation (Canvas2D)
      // ---------------------------------------------------------------------
      var srgbCanvas = root.querySelector('#ch13-srgb-anim-canvas');
      var srgbInfo = root.querySelector('#ch13-srgb-anim-info');
      var srgbReadout = root.querySelector('#ch13-srgb-anim-readout');
      var srgbControlsEl = root.querySelector('#ch13-srgb-anim-controls');

      var srgbState = { curve: 'srgb', input: 0.5, speed: 0.35, auto: true };
      var srgb2d = null;
      var srgbControls = null;
      var srgbSyncing = false;
      var srgbLastReadout = 0;

      var CURVES = [
        { key: 'srgb', name: 'sRGB 分段', color: '#4cc9f0', fn: srgbCurve },
        { key: 'gamma', name: 'gamma 1/1.15', color: '#ffb703', fn: gamma115 },
        { key: 'aces', name: 'ACES', color: '#7c5cff', fn: aces },
        { key: 'aces_srgb', name: 'ACES + sRGB', color: '#3ddc97', fn: function (x) { return srgbCurve(aces(x)); } },
      ];

      function curveByKey(key) {
        for (var i = 0; i < CURVES.length; i++) {
          if (CURVES[i].key === key) return CURVES[i];
        }
        return CURVES[0];
      }

      function drawSrgbCurves(ctx, w, h, time, dt) {
        if (srgbState.auto) {
          srgbState.input += dt * srgbState.speed;
          if (srgbState.input > 1) srgbState.input -= 1;
          if (srgbControls && time - srgbLastReadout > 0.08) {
            srgbSyncing = true;
            srgbControls.set('input', srgbState.input);
            srgbSyncing = false;
          }
        }
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var padL = 42, padR = 16, padT = 22, padB = 34;
        var x0 = padL, y0 = padT;
        var pw = Math.max(10, w - padL - padR);
        var ph = Math.max(10, h - padT - padB);
        function px(v) { return x0 + v * pw; }
        function py(v) { return y0 + (1 - v) * ph; }

        // Grid.
        ctx.strokeStyle = 'rgba(76,201,240,0.12)';
        ctx.lineWidth = 1;
        for (var g = 0; g <= 4; g++) {
          var t = g / 4;
          ctx.beginPath();
          ctx.moveTo(px(t), y0);
          ctx.lineTo(px(t), y0 + ph);
          ctx.moveTo(x0, py(t));
          ctx.lineTo(x0 + pw, py(t));
          ctx.stroke();
        }
        ctx.strokeStyle = '#2a3f6b';
        ctx.strokeRect(x0, y0, pw, ph);

        // Axis labels.
        ctx.fillStyle = '#8fa3c4';
        ctx.font = '10px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('线性输入', x0 + pw / 2, h - 8);
        ctx.save();
        ctx.translate(12, y0 + ph / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText('输出', 0, 0);
        ctx.restore();
        ctx.textAlign = 'left';
        ctx.fillText('0', x0 - 12, y0 + ph + 4);
        ctx.fillText('1', x0 - 12, y0 + 4);

        // Curves.
        for (var c = 0; c < CURVES.length; c++) {
          var curve = CURVES[c];
          var active = curve.key === srgbState.curve;
          ctx.strokeStyle = curve.color;
          ctx.lineWidth = active ? 2.6 : 1.2;
          ctx.globalAlpha = active ? 1 : 0.55;
          ctx.beginPath();
          for (var s = 0; s <= 100; s++) {
            var xv = s / 100;
            var yv = curve.fn(xv);
            if (s === 0) ctx.moveTo(px(xv), py(yv));
            else ctx.lineTo(px(xv), py(yv));
          }
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        // Marker on the selected curve.
        var sel = curveByKey(srgbState.curve);
        var inV = clamp01(srgbState.input);
        var outV = sel.fn(inV);
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(px(inV), y0 + ph);
        ctx.lineTo(px(inV), py(outV));
        ctx.lineTo(x0, py(outV));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = sel.color;
        ctx.beginPath();
        ctx.arc(px(inV), py(outV), 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#060a14';
        ctx.lineWidth = 2;
        ctx.stroke();

        // Legend.
        var lx = x0 + 8;
        var ly = y0 + 14;
        ctx.font = '10px ui-monospace, monospace';
        for (var l = 0; l < CURVES.length; l++) {
          ctx.fillStyle = CURVES[l].color;
          ctx.fillRect(lx, ly - 7, 8, 8);
          ctx.fillStyle = CURVES[l].key === srgbState.curve ? '#dbe8ff' : '#8fa3c4';
          ctx.fillText(CURVES[l].name, lx + 12, ly);
          ly += 14;
        }

        if (time - srgbLastReadout > 0.08) {
          srgbLastReadout = time;
          updateSrgbReadout();
        }
      }

      function updateSrgbReadout() {
        var sel = curveByKey(srgbState.curve);
        var inV = clamp01(srgbState.input);
        var outV = sel.fn(inV);
        var hex = T.color.toHex({ r: outV, g: outV, b: outV, a: 1 });
        srgbReadout.innerHTML =
          '<span class="kv"><span class="k">曲线</span><span class="v">' + sel.name + '</span></span>' +
          '<span class="kv"><span class="k">输入</span><span class="v">' + T.fmt(inV, 3) + '</span></span>' +
          '<span class="kv"><span class="k">输出</span><span class="v">' + T.fmt(outV, 3) + '</span></span>' +
          '<span class="kv"><span class="k">灰度</span><span class="v">' + hex + '</span></span>' +
          '<span class="kv"><span class="k">公式</span><span class="v">' +
          (sel.key === 'srgb'
            ? 'c ≤ 0.0031308 ? 12.92c : 1.055c^(1/2.4) − 0.055'
            : sel.key === 'gamma'
              ? 'pow(c, 1/1.15)'
              : sel.key === 'aces'
                ? 'c(2.51c+0.03)/(c(2.43c+0.59)+0.14)'
                : 'sRGB(ACES(c))') +
          '</span></span>';
      }

      srgb2d = T.canvas2d(srgbCanvas, drawSrgbCurves, { animate: true });
      srgbControls = T.controls(srgbControlsEl, [
        {
          type: 'select', name: 'curve', label: '曲线',
          options: [
            { value: 'srgb', label: 'sRGB 分段（标准）' },
            { value: 'gamma', label: 'gamma 1/1.15（gfx 默认）' },
            { value: 'aces', label: 'ACES 色调映射' },
            { value: 'aces_srgb', label: 'ACES + sRGB' },
          ],
          value: srgbState.curve,
          onInput: function (v) { srgbState.curve = v; updateSrgbReadout(); },
        },
        {
          type: 'slider', name: 'input', label: '输入值', min: 0, max: 1, step: 0.01, value: srgbState.input,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) {
            srgbState.input = v;
            if (!srgbSyncing && srgbState.auto) {
              srgbState.auto = false;
              srgbControls.set('auto', false);
            }
            updateSrgbReadout();
          },
        },
        {
          type: 'slider', name: 'speed', label: '扫描速度', min: 0, max: 1, step: 0.05, value: srgbState.speed,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { srgbState.speed = v; },
        },
        {
          type: 'toggle', name: 'auto', label: '自动扫描', value: srgbState.auto,
          onInput: function (v) { srgbState.auto = v; },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () {
            srgbState.curve = 'srgb';
            srgbState.input = 0.5;
            srgbState.speed = 0.35;
            srgbState.auto = true;
            srgbSyncing = true;
            srgbControls.set('curve', srgbState.curve);
            srgbControls.set('input', srgbState.input);
            srgbControls.set('speed', srgbState.speed);
            srgbControls.set('auto', srgbState.auto);
            srgbSyncing = false;
            updateSrgbReadout();
          },
        },
      ]);
      srgbInfo.textContent = '四条曲线：sRGB · gamma 1/1.15 · ACES · ACES+sRGB';
      updateSrgbReadout();

      // ---------------------------------------------------------------------
      // Demo E: straight vs premultiplied alpha animation (Canvas2D)
      // ---------------------------------------------------------------------
      var pmaCanvas = root.querySelector('#ch13-premult-anim-canvas');
      var pmaInfo = root.querySelector('#ch13-premult-anim-info');
      var pmaReadout = root.querySelector('#ch13-premult-anim-readout');
      var pmaControlsEl = root.querySelector('#ch13-premult-anim-controls');

      var pmaState = { color: '#4cc9f0', alpha: 0.6, speed: 0.8, error: false };
      var pma2d = null;
      var pmaLastReadout = 0;

      function pmaBgAt(t) {
        var a = [0.04, 0.06, 0.12];
        var b = [0.16, 0.22, 0.38];
        var r = T.lerp(a[0], b[0], t);
        var g = T.lerp(a[1], b[1], t);
        var bl = T.lerp(a[2], b[2], t);
        if (t > 0.45 && t < 0.55) {
          r += 0.18; g += 0.18; bl += 0.18;
        }
        return [clamp01(r), clamp01(g), clamp01(bl)];
      }

      function pmaBlend(src, bg, alpha, premultiplied, error) {
        var sr = premultiplied ? src[0] * alpha : src[0];
        var sg = premultiplied ? src[1] * alpha : src[1];
        var sb = premultiplied ? src[2] * alpha : src[2];
        var factor = premultiplied ? (error ? alpha : 1) : alpha;
        return [
          clamp01(sr * factor + bg[0] * (1 - alpha)),
          clamp01(sg * factor + bg[1] * (1 - alpha)),
          clamp01(sb * factor + bg[2] * (1 - alpha)),
        ];
      }

      function drawPremult(ctx, w, h, time, dt) {
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var halfW = w / 2;
        var src = T.color.parse(pmaState.color);
        var srcRgb = [src.r, src.g, src.b];
        var alpha = pmaState.alpha;
        var size = Math.min(halfW, h) * 0.42;
        var travel = Math.max(0, halfW * 0.22);
        var cx = halfW / 2 + Math.sin(time * pmaState.speed) * travel;
        var cy = h * 0.54;
        var sqX = cx - size / 2;
        var sqY = cy - size / 2;

        for (var side = 0; side < 2; side++) {
          var ox = side * halfW;
          var premultiplied = side === 1;
          // Background columns.
          for (var x = 0; x < halfW; x += 2) {
            var bg = pmaBgAt(x / halfW);
            ctx.fillStyle = rgbCss(bg);
            ctx.fillRect(ox + x, 0, 2, h);
          }
          // Moving square, blended per column so the math is exact.
          for (var sx = 0; sx < size; sx += 2) {
            var gx = sqX + sx;
            if (gx < 0 || gx >= halfW) continue;
            var bgc = pmaBgAt(gx / halfW);
            var res = pmaBlend(srcRgb, bgc, alpha, premultiplied, pmaState.error);
            ctx.fillStyle = rgbCss(res);
            ctx.fillRect(ox + gx, sqY, 2, size);
          }
          // Square outline.
          ctx.strokeStyle = 'rgba(255,255,255,0.35)';
          ctx.lineWidth = 1;
          ctx.strokeRect(ox + sqX + 0.5, sqY + 0.5, size - 1, size - 1);

          // Labels.
          ctx.fillStyle = '#dbe8ff';
          ctx.font = '11px ui-monospace, monospace';
          ctx.fillText(premultiplied ? '预乘 alpha（ONE）' : '直通 alpha（SRC_ALPHA）', ox + 10, 18);
          ctx.fillStyle = '#8fa3c4';
          ctx.font = '10px ui-monospace, monospace';
          ctx.fillText(premultiplied ? 'RGB 已乘 alpha' : 'RGB 不预乘', ox + 10, 32);
        }

        // Divider.
        ctx.strokeStyle = '#2a3f6b';
        ctx.beginPath();
        ctx.moveTo(halfW, 0);
        ctx.lineTo(halfW, h);
        ctx.stroke();

        if (time - pmaLastReadout > 0.1) {
          pmaLastReadout = time;
          updatePmaReadout();
        }
      }

      function updatePmaReadout() {
        var src = T.color.parse(pmaState.color);
        var srcRgb = [src.r, src.g, src.b];
        var alpha = pmaState.alpha;
        var bg = pmaBgAt(0.5);
        var left = pmaBlend(srcRgb, bg, alpha, false, false);
        var right = pmaBlend(srcRgb, bg, alpha, true, pmaState.error);
        var diff = Math.abs(left[0] - right[0]) + Math.abs(left[1] - right[1]) + Math.abs(left[2] - right[2]);
        pmaReadout.innerHTML =
          '<span class="kv"><span class="k">alpha</span><span class="v">' + T.fmt(alpha, 2) + '</span></span>' +
          '<span class="kv"><span class="k">直通 RGB</span><span class="v">' + T.fmtVec(srcRgb, 2) + '</span></span>' +
          '<span class="kv"><span class="k">预乘 RGB</span><span class="v">' + T.fmtVec([srcRgb[0] * alpha, srcRgb[1] * alpha, srcRgb[2] * alpha], 2) + '</span></span>' +
          '<span class="kv"><span class="k">左结果</span><span class="v">' + rgbHex(left) + '</span></span>' +
          '<span class="kv"><span class="k">右结果</span><span class="v ' + (diff < 0.01 ? 'good' : 'bad') + '">' + rgbHex(right) + '</span></span>' +
          '<span class="kv"><span class="k">差异</span><span class="v ' + (diff < 0.01 ? 'good' : 'bad') + '">' + T.fmt(diff, 3) + '</span></span>';
      }

      pma2d = T.canvas2d(pmaCanvas, drawPremult, { animate: true });
      var pmaControls = T.controls(pmaControlsEl, [
        {
          type: 'color', name: 'color', label: '色块颜色', value: pmaState.color,
          onInput: function (v) { pmaState.color = v; updatePmaReadout(); },
        },
        {
          type: 'slider', name: 'alpha', label: 'alpha', min: 0, max: 1, step: 0.01, value: pmaState.alpha,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) { pmaState.alpha = v; updatePmaReadout(); },
        },
        {
          type: 'slider', name: 'speed', label: '移动速度', min: 0, max: 2, step: 0.05, value: pmaState.speed,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { pmaState.speed = v; },
        },
        {
          type: 'toggle', name: 'error', label: '错误：预乘后再乘 SRC_ALPHA', value: pmaState.error,
          onInput: function (v) { pmaState.error = v; updatePmaReadout(); },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () {
            pmaState.color = '#4cc9f0';
            pmaState.alpha = 0.6;
            pmaState.speed = 0.8;
            pmaState.error = false;
            pmaControls.set('color', pmaState.color);
            pmaControls.set('alpha', pmaState.alpha);
            pmaControls.set('speed', pmaState.speed);
            pmaControls.set('error', pmaState.error);
            updatePmaReadout();
          },
        },
      ]);
      pmaInfo.textContent = '正确做法下左右结果应一致；打开“错误”开关看预乘被乘两次的后果';
      updatePmaReadout();
    },
  });
})();
