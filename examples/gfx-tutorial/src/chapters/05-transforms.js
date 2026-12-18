/**
 * Chapter 03 — Transform stack and scene tree: how groups nest.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  var COLORS = {
    parent: '#4cc9f0',
    child: '#7c5cff',
    rect: '#ffb703',
    worldX: 'rgba(255,107,107,0.35)',
    worldY: 'rgba(61,220,151,0.35)',
    grid: 'rgba(76,201,240,0.06)',
  };

  var IDENTITY = {
    tx: 0,
    ty: 0,
    rotationZ: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    matrix: M4.identity(),
  };

  /**
   * Mirrors TransformStack.push() from packages/gfx/src/transform-stack.ts:
   * decomposed compatibility fields (plus inherited opacity) and the
   * composed world matrix (parent.matrix × localMatrix(T·Rz·S)).
   */
  function pushState(parent, t) {
    var tx = t.tx || 0;
    var ty = t.ty || 0;
    var rz = t.rotationZ || 0;
    var sx = t.scaleX === undefined ? 1 : t.scaleX;
    var sy = t.scaleY === undefined ? 1 : t.scaleY;
    var op = t.opacity === undefined ? 1 : t.opacity;

    var cos = Math.cos(parent.rotationZ);
    var sin = Math.sin(parent.rotationZ);
    var rotatedX = tx * cos - ty * sin;
    var rotatedY = tx * sin + ty * cos;

    var local = M4.multiply(
      M4.translate(tx, ty, 0),
      M4.multiply(M4.rotateZ(rz), M4.scale(sx, sy, 1))
    );

    return {
      tx: parent.tx + rotatedX * parent.scaleX,
      ty: parent.ty + rotatedY * parent.scaleY,
      rotationZ: parent.rotationZ + rz,
      scaleX: parent.scaleX * sx,
      scaleY: parent.scaleY * sy,
      opacity: parent.opacity * op,
      matrix: M4.multiply(parent.matrix, local),
    };
  }

  var PUSH_EXCERPT = [
    'const parent = this.current',
    '',
    'const cos = Math.cos(parent.rotationZ)',
    'const sin = Math.sin(parent.rotationZ)',
    'const rotatedX = tx * cos - ty * sin',
    'const rotatedY = tx * sin + ty * cos',
    '',
    'this.current = {',
    '  tx: parent.tx + rotatedX * parent.scaleX,',
    '  ty: parent.ty + rotatedY * parent.scaleY,',
    '  tz: parent.tz + tz * parent.scaleZ,',
    '  rotation: parent.rotationZ + rotationZ,  // Alias for rotationZ',
    '  rotationX: parent.rotationX + rotationX,',
    '  rotationY: parent.rotationY + rotationY,',
    '  rotationZ: parent.rotationZ + rotationZ,',
    '  scaleX: parent.scaleX * scaleX,',
    '  scaleY: parent.scaleY * scaleY,',
    '  scaleZ: parent.scaleZ * scaleZ,',
    '  opacity: parent.opacity * opacity,',
    '  matrix: parent.matrix.multiply(',
    '    localMatrix({ tx, ty, tz, rotationX, rotationY, rotationZ, scaleX, scaleY, scaleZ }),',
    '  ),',
    '}',
  ].join('\n');

  var COMPOSE_EXCERPT = [
    'export function composeLocal2D(',
    '  transform: TransformState,',
    '  tx: number,',
    '  ty: number,',
    '  tz: number,',
    '  rotationZ: number,',
    '  scaleX: number,',
    '  scaleY: number,',
    '): Mat4x4f {',
    '  return transform.matrix.multiply(',
    '    localMatrix({ tx, ty, tz, rotationZ, scaleX, scaleY }),',
    '  )',
    '}',
  ].join('\n');

  var GROUP_EXCERPT = [
    'draw: (drawChildren) => {',
    '  const visible = (unref(props.visible) as boolean) ?? true',
    '  const opacity = (unref(props.opacity) as number) ?? 1',
    '  if (!visible || opacity <= 0) return',
    '',
    '  parentNode.pushTransform({',
    '    tx: (unref(props.x) as number) ?? 0,',
    '    ty: (unref(props.y) as number) ?? 0,',
    '    // ...',
    '    rotationZ:',
    '      (unref(props.rotationZ) as number) ??',
    '      (unref(props.rotation) as number) ??',
    '      0,',
    '    scaleX: (unref(props.scaleX) as number) ?? 1,',
    '    scaleY: (unref(props.scaleY) as number) ?? 1,',
    '    opacity',
    '  })',
    '',
    '  drawChildren()',
    '',
    '  parentNode.popTransform()',
    '},',
  ].join('\n');

  var NODE_EXCERPT = [
    'draw() {',
    '  // Container semantics: drawSelf decides WHERE the subtree renders',
    '  // (between its own transform push/pop). Leaves simply ignore it.',
    '  drawSelf(() => {',
    '    for (let i = 0; i < children.length; i++) {',
    '      const c = children[i]',
    '      // 结构标记只提供位置，不画任何东西：跳过它，连 draw() 调用都不发。',
    '      if (!markerNodes.has(c)) c.draw()',
    '    }',
    '  })',
    '},',
  ].join('\n');

  var SCENE_TREE_SVG =
    '<div class="diagram" id="ch05-scene-tree-diagram">' +
    '<svg viewBox="0 0 680 330" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="场景树与前序遍历的 push/pop 顺序">' +
    '<defs>' +
    '<marker id="ch05-m-dim" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#6b7c9c"/></marker>' +
    '</defs>' +
    '<line x1="250" y1="54" x2="250" y2="86" stroke="#6b7c9c" stroke-width="1.4" marker-end="url(#ch05-m-dim)"/>' +
    '<line x1="250" y1="124" x2="250" y2="156" stroke="#6b7c9c" stroke-width="1.4" marker-end="url(#ch05-m-dim)"/>' +
    '<line x1="250" y1="194" x2="250" y2="226" stroke="#6b7c9c" stroke-width="1.4" marker-end="url(#ch05-m-dim)"/>' +
    '<rect x="180" y="20" width="140" height="34" rx="8" fill="rgba(76,201,240,0.08)" stroke="#2a3f6b" stroke-width="1.2"/>' +
    '<text x="250" y="41" fill="#93a4c3" font-size="12" font-family="monospace" text-anchor="middle">root（渲染根）</text>' +
    '<rect x="180" y="90" width="140" height="34" rx="8" fill="rgba(76,201,240,0.12)" stroke="#4cc9f0" stroke-width="1.4"/>' +
    '<text x="250" y="111" fill="#4cc9f0" font-size="12" font-family="monospace" text-anchor="middle">group(parent)</text>' +
    '<rect x="180" y="160" width="140" height="34" rx="8" fill="rgba(124,92,255,0.12)" stroke="#7c5cff" stroke-width="1.4"/>' +
    '<text x="250" y="181" fill="#7c5cff" font-size="12" font-family="monospace" text-anchor="middle">group(child)</text>' +
    '<rect x="180" y="230" width="140" height="34" rx="8" fill="rgba(255,183,3,0.12)" stroke="#ffb703" stroke-width="1.4"/>' +
    '<text x="250" y="251" fill="#ffb703" font-size="12" font-family="monospace" text-anchor="middle">rect（叶子）</text>' +
    '<text x="262" y="76" fill="#6b7c9c" font-size="10" font-family="monospace">children[0]</text>' +
    '<text x="262" y="146" fill="#6b7c9c" font-size="10" font-family="monospace">children[0]</text>' +
    '<text x="262" y="216" fill="#6b7c9c" font-size="10" font-family="monospace">children[0]</text>' +
    '<text x="20" y="106" fill="#4cc9f0" font-size="11" font-family="monospace">① pushTransform(parent)</text>' +
    '<text x="20" y="176" fill="#7c5cff" font-size="11" font-family="monospace">② pushTransform(child)</text>' +
    '<text x="20" y="246" fill="#ffb703" font-size="11" font-family="monospace">③ rect.draw()</text>' +
    '<text x="20" y="282" fill="#93a4c3" font-size="10" font-family="monospace">   getCurrentTransform() → composeLocal2D() → addShape()</text>' +
    '<text x="330" y="176" fill="#7c5cff" font-size="11" font-family="monospace">④ popTransform()</text>' +
    '<text x="330" y="106" fill="#4cc9f0" font-size="11" font-family="monospace">⑤ popTransform()</text>' +
    '<rect x="450" y="20" width="220" height="290" rx="10" fill="rgba(10,16,32,0.6)" stroke="#1e2f52" stroke-width="1"/>' +
    '<text x="560" y="42" fill="#93a4c3" font-size="11" font-family="monospace" text-anchor="middle">变换栈（栈顶在右）</text>' +
    '<text x="462" y="62" fill="#93a4c3" font-size="10" font-family="monospace">初始</text>' +
    '<rect x="462" y="68" width="196" height="26" rx="6" fill="rgba(10,16,32,0.8)" stroke="#1e2f52" stroke-width="1"/>' +
    '<text x="560" y="85" fill="#6b7c9c" font-size="11" font-family="monospace" text-anchor="middle">[]</text>' +
    '<text x="462" y="104" fill="#4cc9f0" font-size="10" font-family="monospace">push(parent)</text>' +
    '<rect x="462" y="110" width="196" height="26" rx="6" fill="rgba(10,16,32,0.8)" stroke="#1e2f52" stroke-width="1"/>' +
    '<rect x="472" y="114" width="84" height="18" rx="4" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-width="1"/>' +
    '<text x="514" y="127" fill="#4cc9f0" font-size="11" font-family="monospace" text-anchor="middle">parent</text>' +
    '<text x="462" y="146" fill="#7c5cff" font-size="10" font-family="monospace">push(child)</text>' +
    '<rect x="462" y="152" width="196" height="26" rx="6" fill="rgba(10,16,32,0.8)" stroke="#1e2f52" stroke-width="1"/>' +
    '<rect x="472" y="156" width="84" height="18" rx="4" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-width="1"/>' +
    '<text x="514" y="169" fill="#4cc9f0" font-size="11" font-family="monospace" text-anchor="middle">parent</text>' +
    '<rect x="562" y="156" width="84" height="18" rx="4" fill="rgba(124,92,255,0.18)" stroke="#7c5cff" stroke-width="1"/>' +
    '<text x="604" y="169" fill="#7c5cff" font-size="11" font-family="monospace" text-anchor="middle">child</text>' +
    '<text x="462" y="188" fill="#7c5cff" font-size="10" font-family="monospace">pop(child)</text>' +
    '<rect x="462" y="194" width="196" height="26" rx="6" fill="rgba(10,16,32,0.8)" stroke="#1e2f52" stroke-width="1"/>' +
    '<rect x="472" y="198" width="84" height="18" rx="4" fill="rgba(76,201,240,0.18)" stroke="#4cc9f0" stroke-width="1"/>' +
    '<text x="514" y="211" fill="#4cc9f0" font-size="11" font-family="monospace" text-anchor="middle">parent</text>' +
    '<text x="462" y="230" fill="#4cc9f0" font-size="10" font-family="monospace">pop(parent)</text>' +
    '<rect x="462" y="236" width="196" height="26" rx="6" fill="rgba(10,16,32,0.8)" stroke="#1e2f52" stroke-width="1"/>' +
    '<text x="560" y="253" fill="#6b7c9c" font-size="11" font-family="monospace" text-anchor="middle">[]</text>' +
    '<text x="560" y="292" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">push 压入父状态 · pop 恢复</text>' +
    '</svg>' +
    '<div class="diagram-caption">前序遍历：进入 group 时 push，画完子树 pop；叶子 rect 读取栈顶快照后提交几何</div>' +
    '</div>';

  var TRS_SVG =
    '<div class="diagram" id="ch05-trs-diagram">' +
    '<svg viewBox="0 0 680 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="T·R·S 变换合成：缩放、旋转、平移">' +
    '<defs>' +
    '<marker id="ch05-trs-dim" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#6b7c9c"/></marker>' +
    '</defs>' +
    '<line x1="30" y1="120" x2="150" y2="120" stroke="#1e2f52" stroke-width="1"/>' +
    '<line x1="90" y1="60" x2="90" y2="180" stroke="#1e2f52" stroke-width="1"/>' +
    '<text x="154" y="124" fill="#6b7c9c" font-size="10" font-family="monospace">x</text>' +
    '<text x="90" y="54" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">y</text>' +
    '<polygon points="90,129 126,129 126,136.2 144,120 126,103.8 126,111 90,111" fill="rgba(76,201,240,0.25)" stroke="#4cc9f0" stroke-width="1.6"/>' +
    '<circle cx="90" cy="120" r="3" fill="#4cc9f0"/>' +
    '<text x="90" y="205" fill="#93a4c3" font-size="11" font-family="monospace" text-anchor="middle">① 原始形状</text>' +
    '<text x="90" y="222" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">local</text>' +
    '<line x1="160" y1="120" x2="180" y2="120" stroke="#6b7c9c" stroke-width="1.4" marker-end="url(#ch05-trs-dim)"/>' +
    '<line x1="190" y1="120" x2="310" y2="120" stroke="#1e2f52" stroke-width="1"/>' +
    '<line x1="250" y1="60" x2="250" y2="180" stroke="#1e2f52" stroke-width="1"/>' +
    '<text x="314" y="124" fill="#6b7c9c" font-size="10" font-family="monospace">x</text>' +
    '<text x="250" y="54" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">y</text>' +
    '<polygon points="250,126.3 296.8,126.3 296.8,131.3 320.2,120 296.8,108.7 296.8,113.7 250,113.7" fill="rgba(124,92,255,0.25)" stroke="#7c5cff" stroke-width="1.6"/>' +
    '<circle cx="250" cy="120" r="3" fill="#7c5cff"/>' +
    '<text x="250" y="205" fill="#93a4c3" font-size="11" font-family="monospace" text-anchor="middle">② S：缩放</text>' +
    '<text x="250" y="222" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">scaleX 1.3 · scaleY 0.7</text>' +
    '<line x1="320" y1="120" x2="340" y2="120" stroke="#6b7c9c" stroke-width="1.4" marker-end="url(#ch05-trs-dim)"/>' +
    '<line x1="350" y1="120" x2="470" y2="120" stroke="#1e2f52" stroke-width="1"/>' +
    '<line x1="410" y1="60" x2="410" y2="180" stroke="#1e2f52" stroke-width="1"/>' +
    '<text x="474" y="124" fill="#6b7c9c" font-size="10" font-family="monospace">x</text>' +
    '<text x="410" y="54" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">y</text>' +
    '<polygon points="413.15,125.46 453.68,102.05 456.2,106.42 470.8,84.9 444.86,86.78 447.38,91.15 406.85,114.54" fill="rgba(255,183,3,0.25)" stroke="#ffb703" stroke-width="1.6"/>' +
    '<circle cx="410" cy="120" r="3" fill="#ffb703"/>' +
    '<text x="410" y="205" fill="#93a4c3" font-size="11" font-family="monospace" text-anchor="middle">③ R·S：旋转</text>' +
    '<text x="410" y="222" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">rotate 30°</text>' +
    '<line x1="480" y1="120" x2="500" y2="120" stroke="#6b7c9c" stroke-width="1.4" marker-end="url(#ch05-trs-dim)"/>' +
    '<line x1="510" y1="120" x2="630" y2="120" stroke="#1e2f52" stroke-width="1"/>' +
    '<line x1="570" y1="60" x2="570" y2="180" stroke="#1e2f52" stroke-width="1"/>' +
    '<text x="634" y="124" fill="#6b7c9c" font-size="10" font-family="monospace">x</text>' +
    '<text x="570" y="54" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">y</text>' +
    '<polygon points="593.15,110.46 633.68,87.05 636.2,91.42 650.8,69.9 624.86,71.78 627.38,76.15 586.85,99.54" fill="rgba(61,220,151,0.25)" stroke="#3ddc97" stroke-width="1.6"/>' +
    '<circle cx="570" cy="120" r="3" fill="#3ddc97"/>' +
    '<text x="570" y="205" fill="#93a4c3" font-size="11" font-family="monospace" text-anchor="middle">④ T·R·S：平移</text>' +
    '<text x="570" y="222" fill="#6b7c9c" font-size="10" font-family="monospace" text-anchor="middle">translate (20, 15)</text>' +
    '</svg>' +
    '<div class="diagram-caption">标准顺序：先缩放 S，再旋转 R，最后平移 T；列向量约定下 M = T · R · S，右侧先作用</div>' +
    '</div>';

  T.registerChapter({
    id: 'transforms',
    num: '05',
    group: '基础',
    title: '变换栈与场景树：group 是怎么套娃的',
    subtitle: '层级变换的标准做法是父矩阵乘子矩阵；gfx 用 group 在绘制前 push 变换、画完子节点再 pop 来实现。',

    render: function () {
      return (
        '<style>' +
        '#ch-transforms .ctl-top { flex-wrap: wrap; }' +
        '@media (max-width: 640px) {' +
        '  #ch-transforms .ctl-top { row-gap: 2px; }' +
        '  #ch05-scene-tree-diagram svg, #ch05-trs-diagram svg { min-width: 560px; }' +
        '}' +
        '</style>' +
        '<div class="prose">' +
        '<h3>场景树：层级变换与前序遍历</h3>' +
        '<p><strong>标准概念：</strong>场景图（scene graph）用树来组织层级变换：每个节点有父节点和子节点，子节点的世界变换等于父节点世界变换乘以子节点局部变换。绘制时通常按深度优先、<strong>前序遍历</strong>（pre-order）访问节点，这样父节点的状态（变换、透明度等）在访问子节点时已经生效。OpenGL 固定管线时代用 <code>glPushMatrix</code> / <code>glPopMatrix</code> 维护矩阵栈；现代引擎（Three.js、Unity、Godot 等）也使用类似的层级变换或每节点世界矩阵。</p>' +
        '<p><strong>gfx 的实现是：</strong>每个组件挂载时创建一个 <code>GfxNode</code>，挂到父节点下：<code>parent</code> 指向上级，<code>children</code> 按挂载顺序保存子节点；顶层组件的父节点是渲染根（root）。渲染器每帧从根开始调用 <code>draw()</code>，节点调用组件提供的 <code>drawSelf(callback)</code>，其中 <code>callback</code> 遍历 <code>children</code> 递归调用 <code>c.draw()</code>；容器在 callback 前后压栈 / 弹栈，叶子忽略 callback。</p>' +
        '<p>gfx 的 <code>group</code> 把容器语义实现为：<code>pushTransform(自身 props)</code> → <code>drawChildren()</code> → <code>popTransform()</code>。父 group 的变换只在绘制子树期间生效；子树画完立刻弹出，不会污染后面的兄弟节点。</p>' +
        '<p>叶子组件（<code>rect</code>、<code>circle</code>…）不调用 <code>drawChildren</code>。它们在 <code>draw</code> 里先 <code>node.getCurrentTransform()</code> 拿到当前栈顶快照，再用 <code>composeLocal2D(transform, x, y, z, rotation, scaleX, scaleY)</code> 把局部矩阵 <code>T(x,y,z)·Rz(rotation)·S(scaleX,scaleY)</code> 乘到 <code>transform.matrix</code> 上，最后 <code>node.addShape(batchKey, vertices, color, world)</code> 提交几何。3D 组件（<code>box</code> / <code>mesh</code>）走同样的 <code>transform.matrix.multiply(localMatrix(...))</code> 路径；3D 材质组件用 <code>node.getCurrentMatrix()</code> 直接读取当前世界矩阵，避免快照分配。</p>' +
        '<p><code>group.ts</code> 的文档注释里给了坦克的例子：车身 <code>rect</code> 和炮塔 <code>group</code> 都放在坦克 <code>group</code> 里。旋转坦克 group，车身和炮塔一起转；再旋转炮塔 group，炮塔在坦克旋转的基础上叠加自己的角度。</p>' +
        '</div>' +

        SCENE_TREE_SVG +

        '<div class="prose">' +
        '<h3>层级变换的合成：标准数学与 gfx 的 TransformStack</h3>' +
        '<p><strong>标准数学：</strong>在列向量约定（OpenGL / GLSL 默认）下，点 <code>p</code> 的变换写作 <code>p\' = M · p</code>，矩阵按<strong>列主序</strong>存储。层级变换的组合就是矩阵乘法：<code>M_world = M_parent · M_local</code>。局部矩阵通常按 <code>T · R · S</code> 组合（先缩放、再旋转、最后平移）；欧拉角的组合顺序取决于约定，gfx 采用 <code>T · Rx · Ry · Rz · S</code>。</p>' +
        '<p><strong>gfx 的实现是：</strong><code>TransformStack</code> 维护一个 <code>current</code> 状态和一个保存旧状态的 <code>stack</code> 数组。<code>push(t)</code> 先把当前状态压栈，再计算新状态：</p>' +
        '</div>' +

        '<div class="formula">' +
        '标准（列向量、列主序）：p\' = M · p，M_world = M_parent · M_local<br>' +
        'gfx 的局部矩阵：local = <span class="hl">T(tx,ty,tz)</span> · Rx · Ry · <span class="hl">Rz</span> · <span class="hl2">S(sx,sy,sz)</span><br>' +
        'world = parent.world · local<br><br>' +
        '<span style="color:#5c6f91">gfx 的分解字段：</span><br>' +
        'tx\' = parent.tx + (tx·cosθ − ty·sinθ) · parent.scaleX<br>' +
        'ty\' = parent.ty + (tx·sinθ + ty·cosθ) · parent.scaleY<br>' +
        'rotationZ\' = parent.rotationZ + rotationZ<br>' +
        'scaleX\' = parent.scaleX · scaleX<br>' +
        'opacity\' = parent.opacity · opacity<br>' +
        '<span style="color:#5c6f91">θ = parent.rotationZ</span>' +
        '</div>' +

        TRS_SVG +

        '<div class="prose">' +
        '<p>在 gfx 的分解字段里，子节点的平移先被父级的 <code>rotationZ</code> 旋转，再乘父级的 <code>scale</code>，最后加到父级平移上。所以父 group 旋转时，子 group 会绕着父原点<strong>公转</strong>；父 group 缩放时，子 group 的位置和大小一起缩放。2D 中绕 Z 轴的旋转可以相加（<code>R(α)·R(β) = R(α+β)</code>），缩放相乘，透明度相乘；这些字段现在主要保留兼容语义和 <code>opacity</code> 继承。</p>' +
        '<p>矩阵则是通用的乘法：<code>parent.matrix * localMatrix</code>，其中 <code>localMatrix</code> 按 <code>T · Rx · Ry · Rz · S</code> 的顺序组合。矩阵按列主序存储（OpenGL / WebGL 约定），界面里按行主序显示方便阅读。</p>' +
        '<h4>为什么同时保留分解字段和矩阵？</h4>' +
        '<ul>' +
        '<li><strong>分解字段用于兼容与标量继承</strong>：<code>tx / ty / rotationZ / scaleX / scaleY</code> 仍随 <code>push</code> 更新（<code>rotation</code> 是 <code>rotationZ</code> 的别名），2D 组件继续读取 <code>transform.opacity</code> 做透明度继承；但它们不再用来重建几何变换。</li>' +
        '<li><strong>矩阵是所有组件共用的精确表示</strong>：2D 组件调用 <code>composeLocal2D(transform, ...)</code> 计算 <code>transform.matrix × localMatrix(T·Rz·S)</code> 并把结果矩阵交给 <code>addShape</code>；3D 组件提交 <code>transform.matrix × localMatrix(T·Rx·Ry·Rz·S)</code>。父级绕 X/Y 旋转、非均匀缩放叠加旋转产生的<strong>剪切（shear）</strong>，分解字段无法精确表示，矩阵可以。</li>' +
        '<li>因此“父级非均匀缩放 + 子级旋转”也能正确合成（旧版用分解字段重建会算错）。矩阵路径也有无分配的读取方式：<code>TransformStack.currentMatrix()</code> / <code>node.getCurrentMatrix()</code> 直接返回当前世界矩阵，不创建 <code>snapshot()</code> 对象；<code>material.ts</code> 用它读取父矩阵。</li>' +
        '</ul>' +
        '<p><code>pop()</code> 从栈里弹出上一个状态并恢复 <code>current</code>。因为绘制是前序遍历，push / pop 严格嵌套，栈永远成对。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>嵌套 group：父级旋转，子级公转</h3><span class="demo-hint">Canvas2D · push / pop</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<canvas id="ch03-tree-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>拖动滑块改变父 / 子 group；点击“播放遍历”看 push / pop 顺序</span><span>gfx 2D 相机：世界原点在画布中心、y 向上</span></div>' +
        '<div class="legend">' +
        '<span class="legend-item"><span class="swatch" style="background:#4cc9f0"></span>父 group 坐标轴</span>' +
        '<span class="legend-item"><span class="swatch" style="background:#7c5cff"></span>子 group 坐标轴</span>' +
        '<span class="legend-item"><span class="swatch" style="background:#ffb703"></span>叶子 rect</span>' +
        '</div>' +
        '</div>' +
        '<div class="controls" id="ch03-tree-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch03-tree-readout"></div>' +
        '<div class="readout" id="ch03-tree-matrix"></div>' +
        '</div>' +

        '<div class="callout tip"><div class="callout-title">关于 2D 坐标约定</div>' +
        '<p>本演示沿用 gfx 的 2D 相机约定：世界原点在画布中心、y 轴向上（由正交投影实现）。这不是 2D 的通用约定——Canvas 2D、DOM、CSS 都使用左上角原点、y 轴向下。标准 WebGL 本身只定义裁剪空间；屏幕坐标由投影矩阵和视口决定。</p></div>' +

        '<div class="prose">' +
        '<h3>透明度继承：标准模型与 gfx 的实现</h3>' +
        '<p><strong>标准概念：</strong>层级透明度通常按乘法继承，但有两种常见模型：一种是<strong>逐图元 alpha 相乘</strong>（每个子图形的 alpha 乘以祖先的 opacity，重叠的子图形会各自混合）；另一种是<strong>组透明度</strong>（CSS / SVG 的 <code>opacity</code> 先把整组渲染到离屏缓冲，再整体合成，组内重叠部分不会互相透出）。</p>' +
        '<p><strong>gfx 的实现是：</strong><code>TransformStack.push</code> 里有一行 <code>opacity: parent.opacity * opacity</code>，组件再把 <code>transform.opacity</code> 乘进自己的颜色 alpha（例如 <code>rect.ts</code> 的 <code>color.a *= opacity * transform.opacity</code>）。也就是逐图元 alpha 相乘模型。下面的演示里，父图形只受父 group 影响，子图形的有效 alpha 是两级 opacity 的乘积。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>透明度继承：父 × 子</h3><span class="demo-hint">Canvas2D · opacity</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch03-opacity-canvas"></canvas>' +
        '<div class="stage-caption"><span>棋盘格背景让 alpha 可见；重叠区域颜色混合</span><span>alpha = parent × child</span></div>' +
        '</div>' +
        '<div class="controls" id="ch03-opacity-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch03-opacity-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>源码对照：gfx 的实现</h3>' +
        '<p>gfx 的 <code>TransformStack.push</code> 核心合成部分如下（省略了前面的默认值解构，例如 <code>const tx = transform.tx ?? 0</code>）：</p>' +
        '</div>' +
        T.code(PUSH_EXCERPT, { file: 'packages/gfx/src/transform-stack.ts', lines: '165-187', title: 'TransformStack.push' }) +

        '<div class="prose">' +
        '<p>2D 组件不再用分解字段重建变换，而是调用 <code>composeLocal2D</code> 把局部矩阵乘到父级世界矩阵上：</p>' +
        '</div>' +
        T.code(COMPOSE_EXCERPT, { file: 'packages/gfx/src/transform-stack.ts', lines: '118-130', title: 'composeLocal2D' }) +

        '<div class="prose">' +
        '<p>gfx 的 <code>group</code> 组件把容器语义实现为三步：push → drawChildren → pop。</p>' +
        '</div>' +
        T.code(GROUP_EXCERPT, { file: 'packages/gfx/src/components/2d/group.ts', lines: '83-108', title: 'group draw' }) +

        '<div class="prose">' +
        '<p>gfx 的 <code>GfxNode.draw()</code> 负责前序遍历：把 <code>drawChildren</code> 回调交给 <code>drawSelf</code>，由容器决定在 push / pop 之间调用它。</p>' +
        '</div>' +
        T.code(NODE_EXCERPT, { file: 'packages/gfx/src/node.ts', lines: '322-332', title: 'GfxNode.draw' }) +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>标准层级变换：<code>M_world = M_parent · M_local</code>（列向量、列主序）；场景图通常按前序遍历绘制，父状态在访问子节点时生效。</li>' +
        '<li>gfx 的 <code>group</code> 用 <code>pushTransform → drawChildren → popTransform</code> 实现容器语义，变换只在子树绘制期间生效。</li>' +
        '<li>gfx 的 <code>TransformStack.push</code> 同时维护分解字段和矩阵：分解字段保留兼容语义（<code>opacity</code> 仍用于透明度继承），矩阵是所有几何变换的来源；2D 组件用 <code>composeLocal2D</code> 计算 <code>transform.matrix × localMatrix(T·Rz·S)</code>，3D 组件用 <code>transform.matrix × localMatrix(T·Rx·Ry·Rz·S)</code>，并可通过 <code>getCurrentMatrix()</code> 无分配读取。</li>' +
        '<li>非均匀缩放叠加旋转会产生剪切，必须用矩阵合成（2D 与 3D 组件都已走矩阵路径）；透明度继承在 gfx 中是逐图元 alpha 相乘，不同于 CSS / SVG 的组透明度。</li>' +
        '<li>gfx 的 2D 相机把世界原点放在画布中心、y 向上；这是 gfx 的选择，不是 2D 的通用约定（Canvas 2D / DOM 是左上角原点、y 向下）。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // ---------------------------------------------------------------------
      // Demo A: nested groups + traversal animation
      // ---------------------------------------------------------------------
      var canvas = root.querySelector('#ch03-tree-canvas');
      var controlsEl = root.querySelector('#ch03-tree-controls');
      var readoutEl = root.querySelector('#ch03-tree-readout');
      var matrixEl = root.querySelector('#ch03-tree-matrix');

      var RECT_W = 90;
      var RECT_H = 56;
      var RECT_X = -RECT_W / 2;
      var RECT_Y = -RECT_H / 2;

      var parentT = { x: 0, y: 0, rotation: 0, scale: 1 };
      var childT = { x: 110, y: 0, rotation: 0, scale: 1 };

      var STEPS = [
        { node: 'root', action: 'root.draw()', stack: ['identity'], note: '前序遍历开始：root 没有变换，直接递归 children' },
        { node: 'parent', action: 'pushTransform(parent)', stack: ['identity', 'parent'], note: '压入父 group：平移、旋转、缩放、透明度' },
        { node: 'child', action: 'pushTransform(child)', stack: ['identity', 'parent', 'child'], note: '压入子 group：在父变换基础上继续合成' },
        { node: 'rect', action: 'rect.draw() → addShape()', stack: ['identity', 'parent', 'child'], note: '叶子读取 getCurrentTransform() → composeLocal2D()，提交矩形' },
        { node: 'child', action: 'popTransform()', stack: ['identity', 'parent'], note: '子 group 画完，弹出自己的变换' },
        { node: 'parent', action: 'popTransform()', stack: ['identity'], note: '父 group 画完，弹出自己的变换' },
      ];

      var animStep = -1;
      var timer = null;
      T.onCleanup(root, function () { if (timer) { clearInterval(timer); timer = null; } });
      var currentStates = null;
      var view = null;
      var controls = null;

      function computeStates() {
        var parentState = pushState(IDENTITY, {
          tx: parentT.x,
          ty: parentT.y,
          rotationZ: T.deg(parentT.rotation),
          scaleX: parentT.scale,
          scaleY: parentT.scale,
          opacity: 1,
        });
        var childState = pushState(parentState, {
          tx: childT.x,
          ty: childT.y,
          rotationZ: T.deg(childT.rotation),
          scaleX: childT.scale,
          scaleY: childT.scale,
          opacity: 1,
        });
        var leafState = pushState(childState, {
          tx: RECT_X,
          ty: RECT_Y,
          rotationZ: 0,
          scaleX: 1,
          scaleY: 1,
          opacity: 1,
        });
        return { parent: parentState, child: childState, leaf: leafState };
      }

      function stopAnim() {
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
      }

      function update() {
        currentStates = computeStates();
        var step = animStep >= 0 ? STEPS[animStep] : null;
        var stack = step ? step.stack : ['identity', 'parent', 'child'];
        var action = step ? step.action : '静态（完整合成）';
        var note = step ? step.note : '叶子在两层 group 内绘制，使用完整的世界变换';

        readoutEl.innerHTML =
          '<span class="kv"><span class="k">当前步骤</span><span class="v warn">' + T.escapeHtml(action) + '</span></span>' +
          '<span class="kv"><span class="k">栈</span><span class="v">' + T.escapeHtml(stack.join(' → ')) + '</span></span>' +
          '<span class="kv"><span class="k">栈深度</span><span class="v">' + (stack.length - 1) + '</span></span>' +
          '<span class="kv"><span class="k">说明</span><span class="v">' + T.escapeHtml(note) + '</span></span>';

        matrixEl.innerHTML =
          '<span class="kv"><span class="k">叶子世界矩阵</span></span>' +
          T.matrixHtml(currentStates.leaf.matrix) +
          '<span class="kv"><span class="k">分解字段</span><span class="v">tx=' + T.fmt(currentStates.leaf.tx, 1) +
          ' ty=' + T.fmt(currentStates.leaf.ty, 1) +
          ' rot=' + T.fmt(T.rad(currentStates.leaf.rotationZ), 1) + '°' +
          ' scale=' + T.fmt(currentStates.leaf.scaleX, 2) + '×' +
          ' opacity=' + T.fmt(currentStates.leaf.opacity, 2) + '</span></span>';

        if (view) view.redraw();
      }

      function drawStackPanel(ctx, h, stack, action) {
        var x = 12;
        var y = 12;
        var font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.save();
        ctx.font = font;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';

        var boxH = 22;
        var gap = 6;
        var widths = stack.map(function (name) {
          return Math.max(54, ctx.measureText(name).width + 16);
        });
        var totalW = widths.reduce(function (a, b) { return a + b; }, 0) + gap * (stack.length - 1);
        var panelW = Math.max(totalW + 20, 150);
        var panelH = 46;

        T.roundRect(ctx, x, y, panelW, panelH, 8);
        ctx.fillStyle = 'rgba(10,16,32,0.86)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(76,201,240,0.25)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#5c6f91';
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('TransformStack', x + 10, y + 13);

        var bx = x + 10;
        var by = y + 24;
        for (var i = 0; i < stack.length; i++) {
          var name = stack[i];
          var bw = widths[i];
          var isTop = i === stack.length - 1;
          var color = name === 'parent' ? COLORS.parent : name === 'child' ? COLORS.child : '#5c6f91';
          T.roundRect(ctx, bx, by, bw, boxH, 5);
          ctx.fillStyle = isTop ? 'rgba(76,201,240,0.18)' : 'rgba(19,32,60,0.6)';
          ctx.fill();
          ctx.strokeStyle = isTop ? color : 'rgba(92,111,145,0.5)';
          ctx.lineWidth = isTop ? 1.5 : 1;
          ctx.stroke();
          ctx.fillStyle = isTop ? '#eaf7ff' : '#8fa3c4';
          ctx.font = font;
          ctx.textAlign = 'center';
          ctx.fillText(name, bx + bw / 2, by + boxH / 2 + 0.5);
          bx += bw + gap;
        }

        ctx.textAlign = 'left';
        ctx.font = font;
        ctx.fillStyle = '#ffb703';
        ctx.fillText(action, 14, h - 16);
        ctx.restore();
      }

      function drawTree(ctx, w, h) {
        var states = currentStates || computeStates();
        // Zoom out on narrow canvases so the whole hierarchy stays visible.
        var zoom = Math.min(1, w / 380, h / 280);
        var cam = M4.camera2D(0, 0, zoom, w, h);
        var step = animStep >= 0 ? STEPS[animStep] : null;
        var active = step ? step.node : 'rect';
        var stack = step ? step.stack : ['identity', 'parent', 'child'];

        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        // Grid
        ctx.strokeStyle = COLORS.grid;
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
        T.arrow(ctx, wo[0], wo[1], wx[0], wx[1], COLORS.worldX, 1);
        T.arrow(ctx, wo[0], wo[1], wy[0], wy[1], COLORS.worldY, 1);

        function drawAxes(state, color, label, len) {
          var o = M4.worldToScreen(cam, state.tx, state.ty, w, h);
          var cos = Math.cos(state.rotationZ);
          var sin = Math.sin(state.rotationZ);
          var lx = len * state.scaleX;
          var ly = len * state.scaleY;
          var ex = M4.worldToScreen(cam, state.tx + cos * lx, state.ty + sin * lx, w, h);
          var ey = M4.worldToScreen(cam, state.tx - sin * ly, state.ty + cos * ly, w, h);
          T.arrow(ctx, o[0], o[1], ex[0], ex[1], color, 2);
          T.arrow(ctx, o[0], o[1], ey[0], ey[1], color, 2);
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(o[0], o[1], 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(label, o[0] + 8, o[1] - 8);
          return o;
        }

        var parentOrigin = drawAxes(states.parent, COLORS.parent, 'parent', 55);
        var childOrigin = drawAxes(states.child, COLORS.child, 'child', 55);

        // Hierarchy link
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(124,92,255,0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(parentOrigin[0], parentOrigin[1]);
        ctx.lineTo(childOrigin[0], childOrigin[1]);
        ctx.stroke();
        ctx.restore();

        // Leaf rect: geometry (0,0)-(w,h) transformed by the leaf world matrix
        var corners = [[0, 0], [RECT_W, 0], [RECT_W, RECT_H], [0, RECT_H]].map(function (p) {
          var q = M4.transformPoint(states.leaf.matrix, p[0], p[1], 0);
          return M4.worldToScreen(cam, q[0], q[1], w, h);
        });
        ctx.save();
        if (active === 'rect') {
          ctx.shadowColor = COLORS.rect;
          ctx.shadowBlur = 18;
        }
        ctx.beginPath();
        ctx.moveTo(corners[0][0], corners[0][1]);
        for (var ci = 1; ci < corners.length; ci++) ctx.lineTo(corners[ci][0], corners[ci][1]);
        ctx.closePath();
        ctx.fillStyle = 'rgba(255,183,3,0.20)';
        ctx.fill();
        ctx.strokeStyle = COLORS.rect;
        ctx.lineWidth = active === 'rect' ? 2.5 : 1.8;
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = COLORS.rect;
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('rect ' + RECT_W + '×' + RECT_H, corners[0][0] + 6, corners[0][1] + 6);

        function ringAt(pt, color) {
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.shadowColor = color;
          ctx.shadowBlur = 14;
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], 14, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        if (active === 'root') ringAt(wo, '#ffb703');
        else if (active === 'parent') ringAt(parentOrigin, COLORS.parent);
        else if (active === 'child') ringAt(childOrigin, COLORS.child);

        drawStackPanel(ctx, h, stack, step ? step.action : '静态：完整合成');
      }

      function onChange() {
        stopAnim();
        animStep = -1;
        update();
      }

      function play() {
        stopAnim();
        animStep = 0;
        update();
        timer = setInterval(function () {
          animStep++;
          if (animStep >= STEPS.length) {
            stopAnim();
            animStep = -1;
            update();
            return;
          }
          update();
        }, 850);
      }

      function reset() {
        stopAnim();
        animStep = -1;
        parentT = { x: 0, y: 0, rotation: 0, scale: 1 };
        childT = { x: 110, y: 0, rotation: 0, scale: 1 };
        if (controls) {
          controls.set('px', 0);
          controls.set('py', 0);
          controls.set('prot', 0);
          controls.set('pscale', 1);
          controls.set('cx', 110);
          controls.set('cy', 0);
          controls.set('crot', 0);
          controls.set('cscale', 1);
        }
        update();
      }

      view = T.canvas2d(canvas, drawTree, { animate: false });

      controls = T.controls(controlsEl, [
        {
          type: 'slider', name: 'px', label: '父 group x', min: -120, max: 120, step: 1, value: parentT.x,
          format: function (v) { return v + 'px'; },
          onInput: function (v) { parentT.x = v; onChange(); },
        },
        {
          type: 'slider', name: 'py', label: '父 group y', min: -100, max: 100, step: 1, value: parentT.y,
          format: function (v) { return v + 'px'; },
          onInput: function (v) { parentT.y = v; onChange(); },
        },
        {
          type: 'slider', name: 'prot', label: '父 group 旋转', min: -180, max: 180, step: 1, value: parentT.rotation,
          format: function (v) { return v + '°'; },
          onInput: function (v) { parentT.rotation = v; onChange(); },
        },
        {
          type: 'slider', name: 'pscale', label: '父 group 缩放', min: 0.4, max: 1.8, step: 0.05, value: parentT.scale,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { parentT.scale = v; onChange(); },
        },
        {
          type: 'slider', name: 'cx', label: '子 group x', min: -120, max: 120, step: 1, value: childT.x,
          format: function (v) { return v + 'px'; },
          onInput: function (v) { childT.x = v; onChange(); },
        },
        {
          type: 'slider', name: 'cy', label: '子 group y', min: -100, max: 100, step: 1, value: childT.y,
          format: function (v) { return v + 'px'; },
          onInput: function (v) { childT.y = v; onChange(); },
        },
        {
          type: 'slider', name: 'crot', label: '子 group 旋转', min: -180, max: 180, step: 1, value: childT.rotation,
          format: function (v) { return v + '°'; },
          onInput: function (v) { childT.rotation = v; onChange(); },
        },
        {
          type: 'slider', name: 'cscale', label: '子 group 缩放', min: 0.4, max: 1.8, step: 0.05, value: childT.scale,
          format: function (v) { return T.fmt(v, 2) + '×'; },
          onInput: function (v) { childT.scale = v; onChange(); },
        },
        { type: 'button', name: 'play', label: '▶ 播放遍历', onClick: play },
        { type: 'button', name: 'reset', label: '重置', onClick: reset },
      ]);

      update();

      // ---------------------------------------------------------------------
      // Demo B: opacity inheritance
      // ---------------------------------------------------------------------
      var opCanvas = root.querySelector('#ch03-opacity-canvas');
      var opControlsEl = root.querySelector('#ch03-opacity-controls');
      var opReadoutEl = root.querySelector('#ch03-opacity-readout');
      var opParent = 0.8;
      var opChild = 0.6;
      var opView = null;

      function drawOpacity(ctx, w, h) {
        var zoom = Math.min(1, w / 300, h / 200);
        var cam = M4.camera2D(0, 0, zoom, w, h);
        ctx.clearRect(0, 0, w, h);

        // Checkerboard so alpha is visible
        var cell = 16;
        for (var y = 0; y < h; y += cell) {
          for (var x = 0; x < w; x += cell) {
            var even = ((x / cell) + (y / cell)) % 2 === 0;
            ctx.fillStyle = even ? '#0a1122' : '#0e172c';
            ctx.fillRect(x, y, cell, cell);
          }
        }

        function drawRectWorld(x, y, rw, rh, color, alpha) {
          var p0 = M4.worldToScreen(cam, x, y, w, h);
          var p1 = M4.worldToScreen(cam, x + rw, y + rh, w, h);
          var sx = Math.min(p0[0], p1[0]);
          var sy = Math.min(p0[1], p1[1]);
          var sw = Math.abs(p1[0] - p0[0]);
          var sh = Math.abs(p1[1] - p0[1]);
          ctx.fillStyle = T.color.css(color, alpha);
          ctx.fillRect(sx, sy, sw, sh);
          ctx.strokeStyle = 'rgba(255,255,255,0.18)';
          ctx.lineWidth = 1;
          ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);
        }

        var cyan = T.color.parse('#4cc9f0');
        var amber = T.color.parse('#ffb703');

        // Parent-level rect: alpha = parent opacity
        drawRectWorld(-120, -60, 150, 120, cyan, opParent);
        // Child group at (20, 10): alpha = parent * child
        drawRectWorld(20 - 75, 10 - 60, 150, 120, amber, opParent * opChild);

        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#4cc9f0';
        ctx.fillText('parent rect  α = ' + T.fmt(opParent, 2), 14, 14);
        ctx.fillStyle = '#ffb703';
        ctx.fillText(
          'child rect  α = ' + T.fmt(opParent, 2) + ' × ' + T.fmt(opChild, 2) + ' = ' + T.fmt(opParent * opChild, 2),
          14, 32
        );
      }

      function updateOpacityReadout() {
        opReadoutEl.innerHTML =
          '<span class="kv"><span class="k">父 group opacity</span><span class="v">' + T.fmt(opParent, 2) + '</span></span>' +
          '<span class="kv"><span class="k">子 group opacity</span><span class="v">' + T.fmt(opChild, 2) + '</span></span>' +
          '<span class="kv"><span class="k">父图形 alpha</span><span class="v">' + T.fmt(opParent, 2) + '</span></span>' +
          '<span class="kv"><span class="k">子图形有效 alpha</span><span class="v good">' + T.fmt(opParent * opChild, 2) + '</span></span>' +
          '<span class="kv"><span class="k">公式</span><span class="v">parent.opacity × child.opacity</span></span>';
      }

      opView = T.canvas2d(opCanvas, drawOpacity, { animate: false });

      T.controls(opControlsEl, [
        {
          type: 'slider', name: 'pop', label: '父 group opacity', min: 0, max: 1, step: 0.01, value: opParent,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) {
            opParent = v;
            updateOpacityReadout();
            if (opView) opView.redraw();
          },
        },
        {
          type: 'slider', name: 'cop', label: '子 group opacity', min: 0, max: 1, step: 0.01, value: opChild,
          format: function (v) { return T.fmt(v, 2); },
          onInput: function (v) {
            opChild = v;
            updateOpacityReadout();
            if (opView) opView.redraw();
          },
        },
      ]);

      updateOpacityReadout();
    },
  });
})();
