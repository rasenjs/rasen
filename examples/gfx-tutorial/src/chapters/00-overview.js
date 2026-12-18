/**
 * Chapter 00 — Overview: what @rasenjs/gfx is and how one frame flows.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  var ARCH_NODES = [
    {
      id: 'component',
      title: '组件',
      sub: 'rect / circle / group',
      file: 'packages/gfx/src/components/2d/*.ts',
      body: '组件是纯函数：接收 props（可以是响应式 ref），返回一个 Mountable<GfxNode>。它不直接碰 WebGL，只负责把 props 变成几何、颜色和变换，然后调用 node.addShape()。',
      code: "export const rect: Component3D<RectProps> = (props) => {\n  return element({\n    draw: (node) => {\n      const color = parseColor(fill)\n      const transform = node.getCurrentTransform()\n      color.a *= opacity * transform.opacity\n      const world = composeLocal2D(transform, x, y, z, rotation, scaleX, scaleY)\n      node.addShape(`rect-${width}-${height}`, geometry, color, world)\n    },\n    getBounds: () => bounds,\n    deps: () => [unref(props.x), unref(props.y), ...]\n  })\n}",
    },
    {
      id: 'element',
      title: 'element()',
      sub: 'components/element.ts',
      file: 'packages/gfx/src/components/element.ts',
      body: '所有图元共用的薄适配层。挂载时调用 createNode() 在场景树里创建自己的节点，把 draw / bounds / deps 交给节点；节点的 draw 回调收到的就是它自己的节点。',
      code: "export const element = com((props: ElementProps): Mountable<GfxNode> => {\n  return (parentNode: GfxNode) => {\n    const node = createNode(parentNode, {\n      draw: () => props.draw(node),\n      bounds: props.getBounds,\n      deps: props.deps,\n    })\n    return () => node.remove()\n  }\n})",
    },
    {
      id: 'node',
      title: 'GfxNode 场景树',
      sub: 'node.ts',
      file: 'packages/gfx/src/node.ts',
      body: '场景树节点（WebGL 与 WebGPU 共用）。parent / children 组成树；节点把 addShape / addShapeWith / markDirty / 材质与纹理调用转发给所属 Renderer。deps 变化时订阅回调会调用 renderer.markDirty()；draw() 通过 drawSelf 让容器组件决定子树在哪里绘制。',
      code: "const node: GfxNode = {\n  parent, children, renderer,\n  addShape: (batchKey, vertices, color, transform, ...rest) => {\n    void batchKey\n    renderer.addShape(vertices, color, toMatrix(transform), ...rest)\n  },\n  getCurrentMatrix: () => renderer.getCurrentMatrix(),\n  pushTransform: (t) => renderer.pushTransform(t),\n  popTransform: () => renderer.popTransform(),\n  markDirty: () => renderer.markDirty(),\n  draw() {\n    drawSelf(() => {\n      for (const c of children) if (!markerNodes.has(c)) c.draw()\n    })\n  },\n}",
    },
    {
      id: 'renderer',
      title: 'Renderer 基类',
      sub: 'renderer/base.ts',
      file: 'packages/gfx/src/renderer/base.ts',
      body: '与图形 API 无关的核心：批处理暂存（addShape / flush）、分组键（mergedGroupKey）、CPU 端世界变换、变换栈、材质 pass 与 pre-pass 调度、阴影投射物收集、帧循环（markDirty → draw）。',
      code: "draw() {\n  if (!this.needsFullRedraw) return\n  this.dispatchShaderPassQueue(...)\n  this.beginFrame()\n  this.shadowCasters.length = 0\n  for (const root of this.children) root.draw()\n  this.drawWorld()\n  this.drawOverlay()\n  if (this.prePass && materialDraws?.length) this.prePass(...)\n  if (materialDraws?.length) this.drawMaterialPass(materialDraws)\n  this.drawShaderPassQueue(...)\n  this.endFrame()\n}",
    },
    {
      id: 'gl',
      title: 'WebGLRenderer',
      sub: 'renderer/gl/index.ts',
      file: 'packages/gfx/src/renderer/gl/index.ts',
      body: '真正执行 GL 调用的后端：编译着色器、创建 VAO/VBO、把属性流写入缓冲、设置 uniform、调用 drawElements / drawArrays，并负责阴影 pass、材质 pass、overlay 与后处理。WebGPU 后端（renderer/gpu/index.ts）实现同一套基类接口（批处理、材质、阴影、pre-pass、后处理和 mipmap）。',
      code: "if (resident) {\n  this.gl2.bindVertexArray(resident.vao)\n  gl.drawElements(gl.TRIANGLES, resident.totalIndices, gl.UNSIGNED_INT, 0)\n} else if (allIndexed) {\n  gl.drawElements(gl.TRIANGLES, totalIndices, gl.UNSIGNED_INT, 0)\n} else {\n  gl.drawArrays(gl.TRIANGLES, 0, totalVertices)\n}",
    },
    {
      id: 'gpu',
      title: 'GPU',
      sub: 'WebGL2 / WebGPU',
      file: '—',
      body: '顶点着色器把世界坐标投影到裁剪空间，光栅化把三角形变成片元，片元着色器决定每个像素的颜色，最后经过混合 / 深度测试写入帧缓冲。',
      code: "// vertex shader\ngl_Position = u_projection * u_view * vec4(a_position, 1.0);\n\n// fragment shader\ngl_FragColor = v_color * texture2D(u_texture, v_texCoord);",
    },
  ];

  var LOOP_STEPS = [
    { name: 'deps 变化', desc: '响应式依赖（ref / signal）被读取后发生变化' },
    { name: 'markDirty()', desc: '节点订阅回调把渲染器标脏，needsFullRedraw = true' },
    { name: 'scheduleDraw()', desc: '通过 rAF 调度一次绘制（连续模式则每帧都画）' },
    { name: 'draw()', desc: 'beginFrame → 绑定主目标（有 post 时是离屏场景目标）并清屏' },
    { name: '前序遍历', desc: 'root.draw() 递归子树；group 在中间 push / pop 变换' },
    { name: 'drawWorld()', desc: '先跑阴影 pass，再 flush 批处理：CPU 变换 → 上传缓冲 → drawElements' },
    { name: '材质 / pre-pass', desc: 'drawOverlay 之后跑辅助视图 pre-pass，再执行材质 pass 与自定义 shader pass' },
    { name: 'endFrame()', desc: 'GL 跑后处理链并输出到画布；WebGPU 结束 pass 并 submit' },
  ];

  var HELLO_VS = [
    'attribute vec3 a_position;',
    'attribute vec4 a_color;',
    'uniform mat4 u_proj;',
    'varying vec4 v_color;',
    'void main() {',
    '  gl_Position = u_proj * vec4(a_position, 1.0);',
    '  v_color = a_color;',
    '}',
  ].join('\n');

  var HELLO_FS = [
    'precision mediump float;',
    'varying vec4 v_color;',
    'void main() {',
    '  gl_FragColor = v_color;',
    '}',
  ].join('\n');

  T.registerChapter({
    id: 'overview',
    num: '00',
    group: '全景',
    title: '全景：gfx 是怎么跑起来的',
    subtitle: '先建立一张地图：组件、场景树、渲染器、GPU 各自负责什么，一帧又是怎么走完的。',

    render: function () {
      return (
        '<div class="prose">' +
        '<p><code>@rasenjs/gfx</code> 是 Rasen 的 GPU 渲染包：它提供和 <code>@rasenjs/canvas-2d</code> 几乎一样的组件 API（<code>rect</code>、<code>circle</code>、<code>group</code>…），但底层不是 Canvas 2D，而是 <strong>WebGL2（优先）/ WebGL1</strong>，并提供同一套组件 API 的 <strong>WebGPU</strong> 后端（批处理、材质、阴影、后处理与 mipmap）。</p>' +
        '<p>理解这个包，关键是记住一条主线：<strong>组件只描述“画什么”，节点负责“挂在哪”，渲染器负责“怎么画到 GPU 上”</strong>。下面这张图可以点击任意节点查看它的职责和对应源码。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>架构地图：点击节点查看职责</h3><span class="demo-hint">6 个角色 · 一条数据流</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<div class="arch-map" id="arch-map"></div>' +
        '<div class="arch-detail" id="arch-detail"></div>' +
        '</div>' +
        '</div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>一帧的生命周期</h3>' +
        '<p>gfx 默认是<strong>事件驱动</strong>的：只有响应式依赖变化（或结构变化）时才会标脏并调度重绘，而不是每帧无脑重画。点击“播放一帧”看它依次经过哪些步骤。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>帧循环：从依赖变化到像素</h3><span class="demo-hint">Renderer.draw()</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<div class="loop-track" id="loop-track"></div>' +
        '<div class="readout" id="loop-readout"><span class="kv"><span class="k">当前步骤</span><span class="v" id="loop-current">—</span></span></div>' +
        '</div>' +
        '<div class="controls" id="loop-controls"></div>' +
        '</div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>先跑一个最小例子</h3>' +
        '<p>下面这个画布没有用 gfx 的组件，而是直接用 WebGL 画了一个矩形和一个圆——它做的事情和 gfx 内部完全一样：<strong>在 CPU 上把顶点变换到世界坐标，用正交投影矩阵映射到裁剪空间，一次 draw call 画完</strong>。拖动滑块旋转矩形，观察它围绕自己的中心旋转。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>Hello gfx：一个矩形 + 一个圆</h3><span class="demo-hint">WebGL2 · 1 draw call</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="hello-canvas"></canvas><div class="stage-caption"><span>世界原点在画布中心，x 向右、y 向上</span><span id="hello-info"></span></div></div>' +
        '<div class="controls" id="hello-controls"></div>' +
        '</div>' +
        '<div class="readout" id="hello-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>用 gfx 的组件 API 写同样的场景，只需要声明式地描述形状：</p>' +
        '</div>' +
        T.code(
          "import { canvas, mount } from '@rasenjs/dom'\n" +
          "import { rect, circle } from '@rasenjs/gfx'\n" +
          "import { ref } from '@vue/reactivity'\n\n" +
          "const rotation = ref(0)\n\n" +
          "const App = () => canvas({\n" +
          "  width: 480, height: 320, contextType: 'webgl',\n" +
          "  children: [\n" +
          "    rect({ x: -120, y: -40, width: 120, height: 80, fill: '#4cc9f0', rotation }),\n" +
          "    circle({ x: 80, y: 20, radius: 46, fill: '#7c5cff' }),\n" +
          "  ],\n" +
          "})\n\n" +
          "mount(App(), document.getElementById('app'))",
          { file: 'examples/gfx/src/shapes.ts', title: '组件写法（示意）' }
        ) +

        '<div class="prose">' +
        '<h3>源码地图：接下来会反复遇到的文件</h3>' +
        '</div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">components/</div><h4>2d/rect.ts · circle.ts · group.ts</h4><p>把 props 变成顶点数组、颜色和变换；group 负责层级变换。</p></div>' +
        '<div class="card"><div class="card-tag">components/element.ts</div><h4>element()</h4><p>组件与场景树之间的薄适配层：创建节点、绑定 deps。</p></div>' +
        '<div class="card"><div class="card-tag">node.ts</div><h4>GfxNode</h4><p>场景树节点；把绘制提交和状态查询转发给 Renderer。</p></div>' +
        '<div class="card"><div class="card-tag">renderer/base.ts</div><h4>Renderer</h4><p>批处理、分组、变换栈、材质 pass、pre-pass 与帧循环——与图形 API 无关的核心。</p></div>' +
        '<div class="card"><div class="card-tag">renderer/gl/</div><h4>WebGLRenderer · shader.ts · post.ts</h4><p>GL 调用、着色器、后处理、阴影、实例化；后处理要求 WebGL2。</p></div>' +
        '<div class="card"><div class="card-tag">renderer/gpu/</div><h4>WebGPURenderer · shaders.ts · post.ts</h4><p>WebGPU 后端：WGSL、批处理、材质与阴影、mipmap（resources.ts）、后处理（post.ts），复用同一套 Renderer 基类。</p></div>' +
        '<div class="card"><div class="card-tag">renderer/post-types.ts</div><h4>PostPipeline / PostContext</h4><p>GL 与 WebGPU 共用的后处理契约：离屏 target、pass、纹理和 readPixel。</p></div>' +
        '<div class="card"><div class="card-tag">materials/</div><h4>pbr.ts · scene.ts</h4><p>Cook-Torrance PBR 着色器，以及自定义材质可复用的场景光照 / 阴影 / 输出片段。</p></div>' +
        '<div class="card"><div class="card-tag">camera.ts</div><h4>computeCameraMatrix</h4><p>2D 正交相机与 3D lookAt 相机的投影 / 视图矩阵。</p></div>' +
        '<div class="card"><div class="card-tag">transform-stack.ts</div><h4>TransformStack</h4><p>group 嵌套时的变换合成（push / pop）。</p></div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>组件 → element → GfxNode → Renderer → WebGLRenderer → GPU，是一条单向数据流。</li>' +
        '<li>组件不碰 GL；它只提交几何、颜色、变换，剩下的交给渲染器。</li>' +
        '<li>默认事件驱动：deps 变化 → markDirty → rAF → draw()。</li>' +
        '<li>一帧的固定顺序：beginFrame → 前序遍历 → drawWorld（阴影 + 批处理）→ overlay → pre-pass / 材质 pass / shader pass → endFrame（后处理 / 提交）。</li>' +
        '<li>2D 世界坐标原点在画布中心，x 向右、y 向上（由正交投影决定）。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // ---- architecture map ----
      var mapEl = root.querySelector('#arch-map');
      var detailEl = root.querySelector('#arch-detail');
      var activeId = ARCH_NODES[0].id;

      function renderDetail(id) {
        var node = ARCH_NODES.filter(function (n) { return n.id === id; })[0];
        if (!node) return;
        detailEl.innerHTML =
          '<h4>' + T.escapeHtml(node.title) + ' <span class="pill">' + T.escapeHtml(node.sub) + '</span></h4>' +
          '<p>' + T.escapeHtml(node.body) + '</p>' +
          '<div class="src-ref">' + T.escapeHtml(node.file) + '</div>' +
          T.code(node.code, { file: node.file, title: '节选' });
      }

      function renderMap() {
        mapEl.innerHTML = ARCH_NODES.map(function (n, i) {
          var arrow = i < ARCH_NODES.length - 1 ? '<div class="arch-arrow">→</div>' : '';
          return (
            '<button type="button" class="arch-node' + (n.id === activeId ? ' active' : '') + '" data-node="' + n.id + '">' +
            '<div class="an-title">' + T.escapeHtml(n.title) + '</div>' +
            '<div class="an-sub">' + T.escapeHtml(n.sub) + '</div>' +
            '</button>' + arrow
          );
        }).join('');
      }

      mapEl.addEventListener('click', function (e) {
        var btn = e.target.closest('.arch-node');
        if (!btn) return;
        activeId = btn.getAttribute('data-node');
        renderMap();
        renderDetail(activeId);
      });
      renderMap();
      renderDetail(activeId);

      // ---- frame loop animation ----
      var trackEl = root.querySelector('#loop-track');
      var currentEl = root.querySelector('#loop-current');
      var controlsEl = root.querySelector('#loop-controls');
      var stepIndex = -1;
      var timer = null;
      T.onCleanup(root, function () { if (timer) { clearInterval(timer); timer = null; } });

      trackEl.innerHTML = LOOP_STEPS.map(function (s, i) {
        return '<div class="loop-step" data-step="' + i + '"><span class="ls-name">' + T.escapeHtml(s.name) + '</span>' + T.escapeHtml(s.desc) + '</div>';
      }).join('');

      function setStep(i) {
        stepIndex = i;
        var steps = trackEl.querySelectorAll('.loop-step');
        for (var k = 0; k < steps.length; k++) steps[k].classList.toggle('on', k === i);
        currentEl.textContent = i >= 0 ? LOOP_STEPS[i].name + ' — ' + LOOP_STEPS[i].desc : '—';
      }

      function stop() {
        if (timer) { clearInterval(timer); timer = null; }
      }

      function play() {
        stop();
        setStep(0);
        var i = 0;
        timer = setInterval(function () {
          i++;
          if (i >= LOOP_STEPS.length) {
            stop();
            setStep(LOOP_STEPS.length - 1);
            return;
          }
          setStep(i);
        }, 900);
      }

      T.controls(controlsEl, [
        { type: 'button', name: 'play', label: '▶ 播放一帧', onClick: play },
        { type: 'button', name: 'reset', label: '重置', onClick: function () { stop(); setStep(-1); } },
      ]);

      // ---- hello gfx demo ----
      var canvas = root.querySelector('#hello-canvas');
      var infoEl = root.querySelector('#hello-info');
      var readoutEl = root.querySelector('#hello-readout');
      var rotation = 0;

      var demo = T.gl.create(canvas, {
        vertex: HELLO_VS,
        fragment: HELLO_FS,
        clear: [0.024, 0.035, 0.07, 1],
        onResize: function (gl, d) {
          // nothing: projection is rebuilt per frame from d.width/height
        },
        onFrame: function (gl, d) {
          var w = d.width, h = d.height;
          var proj = M4.camera2D(0, 0, 1, w, h);

          // Build one interleaved buffer: [x, y, z, r, g, b, a] per vertex.
          var verts = [];
          function pushTri(ax, ay, bx, by, cx, cy, col) {
            verts.push(ax, ay, 0, col[0], col[1], col[2], col[3]);
            verts.push(bx, by, 0, col[0], col[1], col[2], col[3]);
            verts.push(cx, cy, 0, col[0], col[1], col[2], col[3]);
          }

          // Rect: local geometry (0,0)-(120,80), transformed on the CPU by
          // T(center) * R(rotation) * T(-w/2, -h/2) — the same idea as gfx.
          var rw = 120, rh = 80;
          var model = M4.multiply(
            M4.translate(-120, -40, 0),
            M4.multiply(M4.rotateZ(rotation), M4.translate(-rw / 2, -rh / 2, 0))
          );
          var corners = [[0, 0], [rw, 0], [rw, rh], [0, rh]].map(function (p) {
            var q = M4.transformPoint(model, p[0], p[1], 0);
            return [q[0], q[1]];
          });
          var c1 = [0.30, 0.79, 0.94, 1];
          pushTri(corners[0][0], corners[0][1], corners[1][0], corners[1][1], corners[2][0], corners[2][1], c1);
          pushTri(corners[0][0], corners[0][1], corners[2][0], corners[2][1], corners[3][0], corners[3][1], c1);

          // Circle: triangle fan around (80, 20), radius 46, 32 segments.
          var cx = 80, cy = 20, radius = 46, segs = 32;
          var c2 = [0.49, 0.36, 1.0, 1];
          for (var i = 0; i < segs; i++) {
            var a1 = (i / segs) * Math.PI * 2;
            var a2 = ((i + 1) / segs) * Math.PI * 2;
            pushTri(
              cx, cy,
              cx + Math.cos(a1) * radius, cy + Math.sin(a1) * radius,
              cx + Math.cos(a2) * radius, cy + Math.sin(a2) * radius,
              c2
            );
          }

          var data = new Float32Array(verts);
          var buf = d._buf;
          if (!buf) {
            buf = d._buf = gl.createBuffer();
            d._vao = gl.createVertexArray ? gl.createVertexArray() : null;
          }
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

          var posLoc = d.attrib('a_position');
          var colLoc = d.attrib('a_color');
          var stride = 7 * 4;
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, stride, 0);
          gl.enableVertexAttribArray(colLoc);
          gl.vertexAttribPointer(colLoc, 4, gl.FLOAT, false, stride, 3 * 4);

          d.use();
          d.uniform('u_proj', proj);
          gl.drawArrays(gl.TRIANGLES, 0, data.length / 7);

          infoEl.textContent = '顶点 ' + (data.length / 7) + ' · draw call 1';
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">顶点数</span><span class="v">' + (data.length / 7) + '</span></span>' +
            '<span class="kv"><span class="k">draw call</span><span class="v good">1</span></span>' +
            '<span class="kv"><span class="k">投影</span><span class="v">ortho(±' + T.fmt(w / 2, 0) + ', ±' + T.fmt(h / 2, 0) + ')</span></span>' +
            '<span class="kv"><span class="k">矩形旋转</span><span class="v">' + T.fmt(T.rad(rotation), 0) + '°</span></span>';
        },
      });

      if (demo) {
        T.controls(root.querySelector('#hello-controls'), [
          {
            type: 'slider', name: 'rot', label: '矩形旋转', min: 0, max: 360, step: 1, value: 0,
            format: function (v) { return v + '°'; },
            onInput: function (v) { rotation = T.deg(v); },
          },
        ]);
      }
    },
  });
})();
