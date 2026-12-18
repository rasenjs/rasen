/**
 * Chapter 15 — Reactivity & the render loop: when does gfx actually redraw?
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;

  // ---------------------------------------------------------------------------
  // A tiny reactive system that mirrors the runtime contract:
  // subscribe(getter, onChange) tracks reads made while getter() runs.
  // ---------------------------------------------------------------------------

  var activeEffect = null;

  function createSignal(initial) {
    var value = initial;
    var subs = new Set();
    function read() {
      if (activeEffect) subs.add(activeEffect);
      return value;
    }
    function write(v) {
      if (Object.is(v, value)) return false;
      value = v;
      Array.from(subs).forEach(function (fn) { fn(); });
      return true;
    }
    return { read: read, write: write };
  }

  function subscribe(getter, onChange) {
    var prev;
    var stopped = false;
    var effect = function () {
      if (stopped) return;
      var v = getter();
      if (!Object.is(v, prev)) {
        var old = prev;
        prev = v;
        onChange(v, old);
      }
    };
    activeEffect = effect;
    prev = getter();
    activeEffect = null;
    return function () { stopped = true; };
  }

  // ---------------------------------------------------------------------------
  // Shaders for Demo B (GLSL ES 1.00)
  // ---------------------------------------------------------------------------

  var GL_VS = [
    'attribute vec2 a_pos;',
    'uniform mat4 u_proj;',
    'uniform mat4 u_model;',
    'void main() {',
    '  gl_Position = u_proj * u_model * vec4(a_pos, 0.0, 1.0);',
    '}',
  ].join('\n');

  var GL_FS = [
    'precision mediump float;',
    'uniform vec4 u_color;',
    'void main() {',
    '  gl_FragColor = u_color;',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Three-backend shader references for T.shaderTabs
  // ---------------------------------------------------------------------------

  var GL_WGSL = `struct Uniforms {
  proj: mat4x4<f32>,
  model: mat4x4<f32>,
  color: vec4<f32>,
};

@group(0) @binding(0) var<uniform> u: Uniforms;

@vertex
fn vs_main(@location(0) a_pos: vec2<f32>) -> @builtin(position) vec4<f32> {
  return u.proj * u.model * vec4<f32>(a_pos, 0.0, 1.0);
}

@fragment
fn fs_main() -> @location(0) vec4<f32> {
  return u.color;
}`;

  var GL_GLSL3 = `#version 300 es
layout(location = 0) in vec2 a_pos;
uniform mat4 u_proj;
uniform mat4 u_model;
void main() {
  gl_Position = u_proj * u_model * vec4(a_pos, 0.0, 1.0);
}

// --- fragment shader ---
#version 300 es
precision mediump float;
uniform vec4 u_color;
out vec4 fragColor;
void main() {
  fragColor = u_color;
}`;

  var GL_GLSL1 = '// --- vertex shader ---\n' + GL_VS + '\n\n// --- fragment shader ---\n' + GL_FS;

  var UNIT_QUAD = new Float32Array([
    -0.5, -0.5,
    0.5, -0.5,
    0.5, 0.5,
    -0.5, -0.5,
    0.5, 0.5,
    -0.5, 0.5,
  ]);

  // ---------------------------------------------------------------------------
  // Source excerpts
  // ---------------------------------------------------------------------------

  var EX_ELEMENT = [
    "export const element = com(",
    "  (props: ElementProps): Mountable<GfxNode> => {",
    "    return (parentNode: GfxNode) => {",
    "      const node = createNode(parentNode, {",
    "        draw: () => props.draw(node),",
    "        bounds: props.getBounds,",
    "        deps: props.deps",
    "      })",
    "      return () => {",
    "        node.remove()",
    "      }",
    "    }",
    "  }",
    ")",
  ].join('\n');

  var EX_NODE_SUBSCRIBE = [
    "// deps → markDirty (v1 always redraws the full frame)",
    "let stop: (() => void) | undefined",
    "if (opts?.deps) {",
    "  stop = getReactiveRuntime().subscribe(opts.deps, () => renderer.markDirty())",
    "}",
  ].join('\n');

  var EX_MARK_DIRTY = [
    "markDirty() {",
    "  this.needsFullRedraw = true",
    "  this.scheduleDraw()",
    "}",
    "",
    "private scheduleDraw() {",
    "  if (this.options.continuousRender) return",
    "  if (this.cancelScheduled !== null) return",
    "  const cancel = this.scheduleFrame(() => {",
    "    this.cancelScheduled = null",
    "    this.draw()",
    "  })",
    "  this.cancelScheduled = () => {",
    "    cancel()",
    "    this.cancelScheduled = null",
    "  }",
    "}",
    "",
    "requestRedraw() {",
    "  if (this.cancelScheduled !== null) {",
    "    this.cancelScheduled()",
    "    this.cancelScheduled = null",
    "  }",
    "  this.needsFullRedraw = true",
    "  if (this.options.continuousRender) return",
    "  this.draw()",
    "}",
    "",
    "protected redrawNow() {",
    "  if (this.cancelScheduled !== null) {",
    "    this.cancelScheduled()",
    "    this.cancelScheduled = null",
    "  }",
    "  this.needsFullRedraw = true",
    "  this.draw()",
    "}",
  ].join('\n');

  var EX_DRAW = [
    "draw() {",
    "  if (!this.needsFullRedraw) return",
    "  this.needsFullRedraw = false",
    "  // compute dispatches run first (WebGPU submits in order)",
    "  // ... dispatchShaderPassQueue(dispatches)",
    "  this.beginFrame()",
    "  this.shadowCasters.length = 0",
    "  this.shadowCasterPoolIndex = 0",
    "  // Pre-order traversal of the scene-tree roots.",
    "  for (const root of this.children) root.draw()",
    "  this.drawWorld()",
    "  this.drawOverlay()",
    "  // ... pre-pass (try/catch), then material pass (draws cleared)",
    "  // ... then shader pass queue (draws cleared)",
    "  this.endFrame()",
    "}",
  ].join('\n');

  var EX_CONTINUOUS = [
    "if (this.options.continuousRender) {",
    "  const loop = () => {",
    "    this.needsFullRedraw = true",
    "    this.draw()",
    "    this.cancelContinuous = this.scheduleFrame(loop)",
    "  }",
    "  this.cancelContinuous = this.scheduleFrame(loop)",
    "}",
  ].join('\n');

  var EX_STATIC_BRANCH = [
    "/**",
    " * True when neither this node nor any ancestor was given a reactive prop.",
    " *",
    " * A static branch renders the same thing every frame, so the batch layer may",
    " * cache its transformed streams instead of rebuilding them. `<group>` and the",
    " * primitives derive it from their own props — a component never has to state",
    " * it by hand.",
    " */",
    "staticBranch: boolean",
  ].join('\n');

  var EX_GROUP_STATIC = [
    "// A group with a reactive prop moves, so nothing under it can be cached.",
    "// Derived, not declared: the node inherits its parent's flag and clears it",
    "// for the whole subtree when any of its own props is reactive.",
    "const staticChildren =",
    "  groupNode.staticBranch &&",
    "  ![",
    "    props.x, props.y, props.z,",
    "    props.rotation, props.rotationX, props.rotationY, props.rotationZ,",
    "    props.scaleX, props.scaleY, props.scaleZ,",
    "    props.visible, props.opacity,",
    "  ].some(isReactiveValue)",
    "groupNode.staticBranch = staticChildren",
  ].join('\n');

  // ---------------------------------------------------------------------------
  // SVG diagrams
  // ---------------------------------------------------------------------------

  var TIMELINE_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 820 280" width="820" height="280" role="img" aria-label="响应式重绘时间线：signal 变化到 draw 的合并调度">' +
    '<defs>' +
    '<marker id="ch15-tl-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#8fa3c4"/></marker>' +
    '<marker id="ch15-tl-arrow-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#3ddc97"/></marker>' +
    '</defs>' +
    '<line x1="505" y1="20" x2="505" y2="230" stroke="#3a4a6b" stroke-width="1.5" stroke-dasharray="6 5"/>' +
    '<text x="260" y="230" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">当前帧</text>' +
    '<text x="660" y="230" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">下一帧</text>' +
    '<rect x="20" y="40" width="130" height="54" rx="10" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0"/>' +
    '<text x="85" y="62" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">signal.write</text>' +
    '<text x="85" y="80" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">deps 变化</text>' +
    '<line x1="150" y1="67" x2="176" y2="67" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch15-tl-arrow)"/>' +
    '<rect x="180" y="40" width="130" height="54" rx="10" fill="rgba(255,183,3,0.08)" stroke="#ffb703"/>' +
    '<text x="245" y="62" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">markDirty()</text>' +
    '<text x="245" y="80" text-anchor="middle" fill="#8fa3c4" font-size="9.5" font-family="ui-monospace, monospace">needsFullRedraw = true</text>' +
    '<line x1="310" y1="67" x2="336" y2="67" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch15-tl-arrow)"/>' +
    '<rect x="340" y="40" width="150" height="54" rx="10" fill="rgba(124,92,255,0.08)" stroke="#7c5cff"/>' +
    '<text x="415" y="62" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">scheduleDraw()</text>' +
    '<text x="415" y="80" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">排队 rAF</text>' +
    '<line x1="490" y1="67" x2="516" y2="67" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch15-tl-arrow)"/>' +
    '<rect x="520" y="40" width="150" height="54" rx="10" fill="rgba(61,220,151,0.08)" stroke="#3ddc97"/>' +
    '<text x="595" y="62" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">rAF 回调 → draw()</text>' +
    '<text x="595" y="80" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">清标志 + 渲染</text>' +
    '<rect x="180" y="140" width="130" height="54" rx="10" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0"/>' +
    '<text x="245" y="162" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">同一帧再次变化</text>' +
    '<text x="245" y="180" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">signal.write</text>' +
    '<line x1="310" y1="167" x2="336" y2="167" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch15-tl-arrow)"/>' +
    '<rect x="340" y="140" width="150" height="54" rx="10" fill="rgba(255,183,3,0.08)" stroke="#ffb703"/>' +
    '<text x="415" y="162" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">markDirty()</text>' +
    '<text x="415" y="180" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">scheduleDraw() 合并</text>' +
    '<line x1="490" y1="167" x2="560" y2="100" stroke="#3ddc97" stroke-width="1.5" stroke-dasharray="5 4" marker-end="url(#ch15-tl-arrow-green)"/>' +
    '<text x="545" y="150" text-anchor="middle" fill="#3ddc97" font-size="10" font-family="ui-monospace, monospace">不排新 rAF</text>' +
    '<line x1="20" y1="250" x2="800" y2="250" stroke="#3a4a6b" stroke-width="1.5"/>' +
    '<line x1="20" y1="244" x2="20" y2="256" stroke="#3a4a6b" stroke-width="1.5"/>' +
    '<line x1="505" y1="244" x2="505" y2="256" stroke="#3a4a6b" stroke-width="1.5"/>' +
    '<line x1="800" y1="244" x2="800" y2="256" stroke="#3a4a6b" stroke-width="1.5"/>' +
    '<text x="790" y="270" text-anchor="end" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">时间 →</text>' +
    '</svg>' +
    '<div class="diagram-caption">同一帧内的多次 signal 变化只会排一次 rAF：第一次 markDirty 排队，后续 markDirty 看到已有排队的 rAF 就合并；下一帧的 rAF 回调执行一次 draw()。</div>' +
    '</div>';

  var CONTINUOUS_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 820 260" width="820" height="260" role="img" aria-label="事件驱动与连续渲染的时间线对比">' +
    '<text x="20" y="28" fill="#3ddc97" font-size="12" font-weight="700" font-family="ui-monospace, monospace">事件驱动：只在脏时画</text>' +
    '<line x1="20" y1="70" x2="800" y2="70" stroke="#3a4a6b" stroke-width="1.5"/>' +
    '<g stroke="#3a4a6b" stroke-width="1">' +
    '<line x1="40" y1="64" x2="40" y2="76"/><line x1="85" y1="64" x2="85" y2="76"/><line x1="130" y1="64" x2="130" y2="76"/><line x1="175" y1="64" x2="175" y2="76"/><line x1="220" y1="64" x2="220" y2="76"/><line x1="265" y1="64" x2="265" y2="76"/><line x1="310" y1="64" x2="310" y2="76"/><line x1="355" y1="64" x2="355" y2="76"/><line x1="400" y1="64" x2="400" y2="76"/><line x1="445" y1="64" x2="445" y2="76"/><line x1="490" y1="64" x2="490" y2="76"/><line x1="535" y1="64" x2="535" y2="76"/><line x1="580" y1="64" x2="580" y2="76"/><line x1="625" y1="64" x2="625" y2="76"/><line x1="670" y1="64" x2="670" y2="76"/><line x1="715" y1="64" x2="715" y2="76"/><line x1="760" y1="64" x2="760" y2="76"/>' +
    '</g>' +
    '<rect x="120" y="48" width="20" height="22" rx="3" fill="#3ddc97"/>' +
    '<rect x="345" y="48" width="20" height="22" rx="3" fill="#3ddc97"/>' +
    '<rect x="570" y="48" width="20" height="22" rx="3" fill="#3ddc97"/>' +
    '<text x="130" y="42" text-anchor="middle" fill="#3ddc97" font-size="10" font-family="ui-monospace, monospace">draw</text>' +
    '<text x="355" y="42" text-anchor="middle" fill="#3ddc97" font-size="10" font-family="ui-monospace, monospace">draw</text>' +
    '<text x="580" y="42" text-anchor="middle" fill="#3ddc97" font-size="10" font-family="ui-monospace, monospace">draw</text>' +
    '<text x="250" y="92" text-anchor="middle" fill="#5c6f91" font-size="10" font-family="ui-monospace, monospace">空闲：不画</text>' +
    '<text x="475" y="92" text-anchor="middle" fill="#5c6f91" font-size="10" font-family="ui-monospace, monospace">空闲：不画</text>' +
    '<text x="700" y="92" text-anchor="middle" fill="#5c6f91" font-size="10" font-family="ui-monospace, monospace">空闲：不画</text>' +
    '<text x="20" y="148" fill="#ffb703" font-size="12" font-weight="700" font-family="ui-monospace, monospace">连续渲染：每帧都画</text>' +
    '<line x1="20" y1="190" x2="800" y2="190" stroke="#3a4a6b" stroke-width="1.5"/>' +
    '<g stroke="#3a4a6b" stroke-width="1">' +
    '<line x1="40" y1="184" x2="40" y2="196"/><line x1="85" y1="184" x2="85" y2="196"/><line x1="130" y1="184" x2="130" y2="196"/><line x1="175" y1="184" x2="175" y2="196"/><line x1="220" y1="184" x2="220" y2="196"/><line x1="265" y1="184" x2="265" y2="196"/><line x1="310" y1="184" x2="310" y2="196"/><line x1="355" y1="184" x2="355" y2="196"/><line x1="400" y1="184" x2="400" y2="196"/><line x1="445" y1="184" x2="445" y2="196"/><line x1="490" y1="184" x2="490" y2="196"/><line x1="535" y1="184" x2="535" y2="196"/><line x1="580" y1="184" x2="580" y2="196"/><line x1="625" y1="184" x2="625" y2="196"/><line x1="670" y1="184" x2="670" y2="196"/><line x1="715" y1="184" x2="715" y2="196"/><line x1="760" y1="184" x2="760" y2="196"/>' +
    '</g>' +
    '<g fill="#ffb703">' +
    '<rect x="30" y="168" width="20" height="22" rx="3"/><rect x="75" y="168" width="20" height="22" rx="3"/><rect x="120" y="168" width="20" height="22" rx="3"/><rect x="165" y="168" width="20" height="22" rx="3"/><rect x="210" y="168" width="20" height="22" rx="3"/><rect x="255" y="168" width="20" height="22" rx="3"/><rect x="300" y="168" width="20" height="22" rx="3"/><rect x="345" y="168" width="20" height="22" rx="3"/><rect x="390" y="168" width="20" height="22" rx="3"/><rect x="435" y="168" width="20" height="22" rx="3"/><rect x="480" y="168" width="20" height="22" rx="3"/><rect x="525" y="168" width="20" height="22" rx="3"/><rect x="570" y="168" width="20" height="22" rx="3"/><rect x="615" y="168" width="20" height="22" rx="3"/><rect x="660" y="168" width="20" height="22" rx="3"/><rect x="705" y="168" width="20" height="22" rx="3"/><rect x="750" y="168" width="20" height="22" rx="3"/>' +
    '</g>' +
    '<text x="400" y="218" text-anchor="middle" fill="#8fa3c4" font-size="11" font-family="ui-monospace, monospace">每个 rAF 帧都执行 draw()，即使没有任何变化</text>' +
    '<text x="790" y="245" text-anchor="end" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">rAF 帧 →</text>' +
    '</svg>' +
    '<div class="diagram-caption">事件驱动只在信号变化后的下一帧画一次，空闲帧不占用 GPU；连续渲染每个 rAF 帧都执行 draw()，适合动画，但静态界面会浪费 GPU。</div>' +
    '</div>';

  var DEPS_DIAGRAM =
    '<div class="diagram">' +
    '<svg viewBox="0 0 820 240" width="820" height="240" role="img" aria-label="依赖追踪：读取时收集，写入时触发">' +
    '<defs>' +
    '<marker id="ch15-deps-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#8fa3c4"/></marker>' +
    '<marker id="ch15-deps-arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ffb703"/></marker>' +
    '</defs>' +
    '<text x="20" y="28" fill="#4cc9f0" font-size="12" font-weight="700" font-family="ui-monospace, monospace">读取：收集依赖</text>' +
    '<rect x="20" y="40" width="140" height="54" rx="10" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0"/>' +
    '<text x="90" y="62" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">deps() 执行</text>' +
    '<text x="90" y="80" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">getter 读取 props</text>' +
    '<line x1="160" y1="67" x2="176" y2="67" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch15-deps-arrow)"/>' +
    '<rect x="180" y="40" width="140" height="54" rx="10" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0"/>' +
    '<text x="250" y="62" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">读取 ref.value</text>' +
    '<text x="250" y="80" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">unref 触发 getter</text>' +
    '<line x1="320" y1="67" x2="336" y2="67" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch15-deps-arrow)"/>' +
    '<rect x="340" y="40" width="220" height="54" rx="10" fill="rgba(124,92,255,0.08)" stroke="#7c5cff"/>' +
    '<text x="450" y="62" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">activeEffect 加入依赖集合</text>' +
    '<text x="450" y="80" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">ref 记住这个 effect</text>' +
    '<line x1="560" y1="67" x2="576" y2="67" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch15-deps-arrow)"/>' +
    '<rect x="580" y="40" width="200" height="54" rx="10" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0"/>' +
    '<text x="680" y="62" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">返回 unref 后的值数组</text>' +
    '<text x="680" y="80" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">deps() 的返回值</text>' +
    '<text x="20" y="128" fill="#ffb703" font-size="12" font-weight="700" font-family="ui-monospace, monospace">写入：触发 effect</text>' +
    '<rect x="20" y="140" width="140" height="54" rx="10" fill="rgba(255,183,3,0.08)" stroke="#ffb703"/>' +
    '<text x="90" y="162" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">ref.value = 新值</text>' +
    '<text x="90" y="180" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">signal.write</text>' +
    '<line x1="160" y1="167" x2="176" y2="167" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch15-deps-arrow)"/>' +
    '<rect x="180" y="140" width="140" height="54" rx="10" fill="rgba(255,183,3,0.08)" stroke="#ffb703"/>' +
    '<text x="250" y="162" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">触发依赖集合</text>' +
    '<text x="250" y="180" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">执行 effect</text>' +
    '<line x1="320" y1="167" x2="336" y2="167" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch15-deps-arrow)"/>' +
    '<rect x="340" y="140" width="220" height="54" rx="10" fill="rgba(255,183,3,0.08)" stroke="#ffb703"/>' +
    '<text x="450" y="162" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">重新执行 getter</text>' +
    '<text x="450" y="180" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">比较新旧值</text>' +
    '<line x1="560" y1="167" x2="576" y2="167" stroke="#8fa3c4" stroke-width="1.5" marker-end="url(#ch15-deps-arrow)"/>' +
    '<rect x="580" y="140" width="200" height="54" rx="10" fill="rgba(61,220,151,0.08)" stroke="#3ddc97"/>' +
    '<text x="680" y="162" text-anchor="middle" fill="#dbe8ff" font-size="12" font-weight="700" font-family="ui-monospace, monospace">值变了 → markDirty()</text>' +
    '<text x="680" y="180" text-anchor="middle" fill="#8fa3c4" font-size="10" font-family="ui-monospace, monospace">排 rAF 重画</text>' +
    '<line x1="450" y1="94" x2="250" y2="140" stroke="#ffb703" stroke-width="1.5" stroke-dasharray="5 4" marker-end="url(#ch15-deps-arrow-amber)"/>' +
    '<text x="350" y="132" text-anchor="middle" fill="#ffb703" font-size="10" font-family="ui-monospace, monospace">依赖集合</text>' +
    '</svg>' +
    '<div class="diagram-caption">读取时收集依赖：getter 里读取 ref.value，当前 effect 被记入 ref 的依赖集合；写入时触发集合里的 effect，重新执行 getter，值变化才调用回调（markDirty）。</div>' +
    '</div>';

  // ---------------------------------------------------------------------------
  // Chapter
  // ---------------------------------------------------------------------------

  T.registerChapter({
    id: 'reactivity',
    num: '15',
    group: '运行时',
    title: '响应式与渲染循环：什么时候才重画',
    subtitle: 'gfx 默认不是每帧都画。响应式依赖变化 → markDirty → rAF 调度 → draw()。理解这条链路，才能写出不卡也不浪费的界面。',

    render: function () {
      return (
        '<style>' +
        '.ch10-log { padding: 10px 16px; border-top: 1px solid var(--border); background: rgba(7,11,22,0.55); font-family: var(--mono); font-size: 11.5px; line-height: 1.65; max-height: 190px; overflow-y: auto; color: #a9bcdc; }' +
        '.ch10-log-short { max-height: 150px; }' +
        '@media (max-width: 640px) {' +
        '  .ch10-log { padding: 8px 12px; font-size: 10.5px; max-height: 150px; }' +
        '  .ch10-log-short { max-height: 120px; }' +
        '}' +
        '</style>' +
        '<div class="prose">' +
        '<h3>通用模式：脏标记 + rAF 调度</h3>' +
        '<p>在响应式 UI 和实时渲染里，状态变化通常<strong>不会立刻重画</strong>。通用做法是：依赖追踪系统发现状态变化后，把视图标记为“脏”（dirty）；调度器把同一帧内的多次变化<strong>合并</strong>成一次重绘，并把它排到下一个动画帧（<code>requestAnimationFrame</code>，rAF）；绘制函数只在脏的时候执行（<strong>事件驱动</strong>），或者每帧都执行（<strong>连续渲染</strong>）。这样既不会在一次交互里重复画很多遍，也不会在空闲时浪费 GPU。</p>' +
        '<p>不同框架的 API 名字不同（React 的调度、Vue 的 effect、Solid 的 signal、游戏引擎的 dirty flag），但核心都是“变化 → 标脏 → 合并调度 → 按需绘制”。</p>' +
        '<h4>gfx 的实现：deps → markDirty → scheduleDraw → draw()</h4>' +
        '<p>gfx 默认<strong>不是每帧都画</strong>。组件是纯函数，props 可以是响应式 ref（Vue 的 <code>ref</code>、TC39 Signal 等）。<code>element()</code> 把 <code>deps</code> 交给 <code>createNode</code>；<code>createNode</code> 在挂载时订阅它：</p>' +
        '</div>' +

        T.code(EX_ELEMENT, {
          file: 'packages/gfx/src/components/element.ts',
          lines: '35-59',
          title: 'element()：把 deps 交给 createNode',
        }) +

        T.code(EX_NODE_SUBSCRIBE, {
          file: 'packages/gfx/src/node.ts',
          lines: '354-358',
          title: 'createNode：deps 变化 → renderer.markDirty()',
        }) +

        '<div class="prose">' +
        '<p>gfx 把这条通用链路压缩成一行：</p>' +
        '<div class="formula">deps 变化 → <span class="hl">markDirty()</span> → <span class="hl2">scheduleDraw()</span> → rAF → <span class="hl">draw()</span></div>' +
        TIMELINE_DIAGRAM +
        '<ul>' +
        '<li><code>markDirty()</code>：把 <code>needsFullRedraw</code> 设为 <code>true</code>，然后调用 <code>scheduleDraw()</code>。</li>' +
        '<li><code>scheduleDraw()</code>：连续渲染模式下直接返回；如果已经有一个排队的 rAF（<code>cancelScheduled !== null</code>）也返回——同一帧内多次 <code>markDirty</code> 会<strong>合并</strong>成一次绘制；否则用 <code>scheduleFrame</code>（默认 rAF）排一次回调，回调里调用 <code>draw()</code>。</li>' +
        '<li><code>draw()</code>：如果 <code>!needsFullRedraw</code> 直接返回；否则清掉标志，先执行 shader 计算分发队列（若有），再 <code>beginFrame()</code> → 遍历根节点 <code>root.draw()</code> → <code>drawWorld()</code>（flush 批处理）→ <code>drawOverlay()</code> → 可选的 pre-pass（带 try/catch）→ material pass → shader pass 队列 → <code>endFrame()</code>。gfx 的 v1 一律全量重绘，没有局部重绘。</li>' +
        '</ul>' +
        '<p>结构变化也走 <code>markDirty()</code>：<code>attachNode</code> 把新节点 push 到父节点后调用 <code>renderer.markDirty()</code>；<code>remove()</code> 摘除节点后也调用；<code>addRoot</code> / <code>removeRoot</code> 同理。所以“加一个节点”和“改一个响应式值”最终汇合到同一条重绘路径。</p>' +
        '</div>' +

        T.code(EX_MARK_DIRTY, {
          file: 'packages/gfx/src/renderer/base.ts',
          lines: '822-871',
          title: 'markDirty / scheduleDraw / requestRedraw / redrawNow',
        }) +

        T.code(EX_DRAW, {
          file: 'packages/gfx/src/renderer/base.ts',
          lines: '874-916 (trimmed)',
          title: 'draw()：一帧的骨架',
        }) +

        '<div class="prose">' +
        '<h4>同步重绘：宿主驱动的立即刷新</h4>' +
        '<p><strong>通用做法：</strong>当宿主环境发生变化（例如画布尺寸改变、外部状态被强制更新）时，通常需要一个<strong>同步</strong>重绘入口，立即按新状态画一帧，而不是等下一次 rAF。gfx 的实现是 <code>requestRedraw()</code>：它先取消已排队的 rAF，再设 <code>needsFullRedraw = true</code>；在按需模式下立刻 <code>draw()</code>，在连续渲染模式下则直接返回，交给已经在运行的 rAF 循环绘制——避免同一帧画两次（游戏里 <code>setCamera</code> 每帧都会调用它）。真正需要“无视连续模式、立刻画”的 resize 路径使用受保护的 <code>redrawNow()</code>（例如 <code>setLogicalSize</code> 改变绘图缓冲尺寸后）。</p>' +
        '<h4>连续渲染：每帧都画</h4>' +
        '<p><strong>通用做法：</strong>游戏、动画这类每帧都在变的场景使用连续渲染循环（rAF / 引擎主循环），每帧都执行一次绘制；静态 UI 则用事件驱动，空闲时不占用 GPU。gfx 的实现是 <code>continuousRender</code>：构造时启动一个 rAF 循环，每帧设 <code>needsFullRedraw = true</code> 并 <code>draw()</code>，然后排下一帧；此时 <code>scheduleDraw()</code> 变成 no-op。</p>' +
        '</div>' +

        CONTINUOUS_DIAGRAM +

        T.code(EX_CONTINUOUS, {
          file: 'packages/gfx/src/renderer/base.ts',
          lines: '809-816',
          title: 'continuousRender：构造时启动的帧循环',
        }) +

        '<div class="prose">' +
        '<h3>依赖追踪：读取即订阅</h3>' +
        '<p><strong>通用原理：</strong>现代响应式系统（Vue 的 <code>ReactiveEffect</code>、Solid 的 signal、TC39 Signals 等）都基于“<strong>读取时收集依赖</strong>”：在一个追踪作用域里读取响应式值时，系统把当前 effect 记录到该值的依赖集合；写入时触发这些 effect 重新执行。gfx 通过 <code>ReactiveRuntime.subscribe(getter, callback)</code> 适配不同的响应式库。</p>' +
        '<h4>gfx 的 deps 契约：为什么返回数组，为什么要 unref</h4>' +
        '<p>gfx 的 <code>deps: () =&gt; unknown[]</code> 是一个 getter。<code>subscribe</code> 把它放进一个追踪 effect 里执行：Vue 适配器用 <code>new ReactiveEffect(getter)</code>，内置运行时用 <code>activeEffect = tracker</code>，Signals 适配器用 <code>Signal.Computed</code>。追踪的关键是<strong>读取</strong>：Vue 的 <code>ref.value</code> 在 getter 里被读取时，会把当前 active effect 加进这个 ref 的依赖集合；写入时触发 scheduler，重新执行 getter，并用 <code>Object.is</code> 比较新旧值，不同才调用回调。</p>' +
        '<p>所以 <code>deps()</code> 里必须调用 <code>unref(props.x)</code>（或直接读 <code>.value</code> / 调用 callable ref）。<code>unref</code> 会真正读取 ref 的值，从而完成依赖收集。如果只把 ref 对象放进数组而不 unref，就没有发生读取，依赖收集不到，回调永远不会触发。</p>' +
        DEPS_DIAGRAM +
        '<p>为什么返回数组？因为 <code>subscribe</code> 只接受一个 getter，而一个组件通常有多个响应式 prop。返回数组让一个 getter 在一次执行里读取所有 prop，追踪 effect 会把它们全部收集起来。运行时并不逐项比较数组；它只关心 getter 有没有被触发。数组每次都是新对象，<code>Object.is</code> 必然为 false，所以任一依赖变化都会触发回调——这正是 <code>markDirty</code> 想要的。</p>' +
        '<div class="callout tip"><div class="callout-title">静态源零订阅</div>' +
        '<p>Vue 适配器和内置运行时在 getter 第一次执行没有收集到任何依赖（所有 prop 都是普通值）时，直接返回一个空函数，不保留订阅——这就是 gfx 的“静态零开销”契约：静态表达式自动退化为一次性写入，不需要预先区分静态与动态。</p></div>' +
        '<p><code>isReactiveValue</code> 判断一个 prop 是不是函数（JSX 编译器生成的 getter）或 ref。<code>group.ts</code> 用它推导 <code>staticBranch</code>：如果 group 自己的任何 prop 是响应式的，就把整棵子树的 <code>staticBranch</code> 清掉，因为子树会跟着动，不能缓存。</p>' +
        '</div>' +

        T.code(EX_STATIC_BRANCH, {
          file: 'packages/gfx/src/node.ts',
          lines: '146-154',
          title: 'staticBranch：静态分支可以缓存',
        }) +

        T.code(EX_GROUP_STATIC, {
          file: 'packages/gfx/src/components/2d/group.ts',
          lines: '125-136',
          title: 'group 推导 staticBranch',
        }) +

        '<div class="prose">' +
        '<h3>静态缓存：gfx 的 staticBranch 与 staticContent</h3>' +
        '<p><strong>通用思路：</strong>如果一棵子树的内容和变换都不随响应式状态变化，就可以缓存它已经算好的顶点流或绘制命令，重画时直接复用，跳过 CPU 变换和上传。这是保留模式 UI 和场景图里常见的优化。</p>' +
        '<p><strong>gfx 的实现：</strong><code>staticBranch</code> 是节点上的布尔值：节点自身和所有祖先都没有响应式 prop 时为 true。静态分支每帧渲染结果相同，消费者可以据此缓存变换后的顶点流：3D <code>mesh</code> / <code>&lt;material&gt;</code> 把祖先的 <code>staticBranch</code> 与自身的静态变换合起来，决定提交的 <code>staticContent</code>（2D 图元目前不推导 <code>staticBranch</code>，<code>group.ts</code> 会为子树清掉它）。<code>staticContent</code> 是 <code>ShapeOptions</code> / <code>MaterialDraw</code> 上的显式选项，表示几何和变换固定，后端可以缓存流。<code>transformGroup</code> 在所有 item 都是 <code>staticContent</code> 时，用签名（源数组身份、变换值、颜色、分组标志、纹理身份等）查缓存，命中就跳过整个 CPU 变换阶段。</p>' +
        '<p>两者的区别：<code>staticBranch</code> 是<strong>推导</strong>出来的，组件不需要手写；<code>staticContent</code> 是<strong>声明</strong>的，需要组件或调用方明确开启。这套机制和响应式链路是互补的：响应式决定“什么时候重画”，静态缓存决定“重画时哪些工作可以跳过”。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>事件驱动状态机：从信号变化到 draw()</h3><span class="demo-hint">模拟 gfx 的 markDirty / scheduleDraw / draw</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch10-state-canvas"></canvas>' +
        '<div class="stage-caption"><span>画布只在 draw() 时更新</span><span id="ch10-state-caption"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch10-state-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch10-state-readout"></div>' +
        '<div id="ch10-state-log" class="ch10-log"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个状态机模拟的是 gfx 的实现；通用模式是一样的：脏标记 + rAF 合并 + 按需绘制。试试这几步：先点“修改响应式值”，日志会依次出现 <code>signal.write</code> → <code>deps 变化</code> → <code>markDirty()</code> → <code>scheduleDraw()</code> → <code>rAF 回调 → draw()</code>；再点“修改非响应式值”，画布不会变，因为普通变量没有订阅者；最后点“请求重绘”，在事件驱动模式下 <code>requestRedraw()</code> 会同步调用 <code>draw()</code>，画布立刻更新，在连续渲染模式下它只标脏并交给帧循环。打开“切换连续渲染”后，<code>draw 次数</code>会每帧增长，此时 <code>scheduleDraw()</code> 不再排队。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<p>Demo B 的 WebGL 着色器非常简单：顶点着色器用 <code>u_proj * u_model</code> 变换位置，片元着色器直接输出 <code>u_color</code>。下面给出三个后端的等价写法——实时演示使用的是 <strong>WebGL1 · GLSL ES 1.00</strong> 版本（同一份源码在 WebGL2 上下文里也能运行）。</p>' +
        '<p><strong>标准 vs gfx：</strong>WebGL / OpenGL 的 NDC z 范围是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>；投影矩阵需要按后端调整 z 映射。gfx 的 GL 后端使用 <code>[-1, 1]</code> 的共享 <code>computeCameraMatrix</code> 投影，WebGPU 后端在阴影 Pass 与材质前置 Pass 中把 z 显式重映射到 <code>[0, 1]</code>（主相机投影仍由共享函数生成）。Demo B 使用 gfx 风格的 2D 相机（世界原点在画布中心、y 向上，<code>M4.camera2D</code>）；这是 gfx 的 <code>computeCameraMatrix</code> 选择，不是通用 2D 约定——Canvas 2D 和 DOM 使用左上角原点、y 向下。</p>' +
        '</div>' +

        T.shaderTabs({
          title: 'Demo B 着色器（位置 + 纯色）',
          file: 'examples/gfx-tutorial/src/chapters/15-reactivity.js',
          webgpu: GL_WGSL,
          webgl2: GL_GLSL3,
          webgl1: GL_GLSL1,
          note: '<strong>实时演示：</strong>使用 WebGL1 · GLSL ES 1.00 版本（同一份源码在 WebGL2 上下文里也能运行）。<br>' +
            '<strong>WebGPU：</strong>uniform 打包进一个 <code>Uniforms</code> 结构体，通过 <code>@group(0) @binding(0)</code> 绑定；顶点入口用 <code>@builtin(position)</code> 返回裁剪空间坐标，片元入口用 <code>@location(0)</code> 返回颜色。每次 draw 改 <code>u_model</code>/<code>u_color</code> 时，WebGPU 需要写 uniform buffer（或用 dynamic offset）。WebGPU 的 NDC z 范围是 <code>[0, 1]</code>，WebGL / OpenGL 是 <code>[-1, 1]</code>，投影矩阵需要按后端调整。WebGL2 / WebGL1 使用独立的 <code>uniform</code> 变量。<br>' +
            '<strong>WebGL2：</strong>用 <code>layout(location = 0)</code> 指定属性位置，片元用 <code>out vec4 fragColor</code>。<br>' +
            '<strong>WebGL1：</strong>用 <code>attribute</code> 和 <code>gl_FragColor</code>；没有 <code>layout(location)</code>，属性位置由链接器分配。',
        }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>事件驱动 vs 连续渲染：WebGL 形状</h3><span class="demo-hint">WebGL · animate: false</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage">' +
        '<canvas id="ch10-gl-canvas"></canvas>' +
        '<div class="stage-caption"><span>形状大小由假信号驱动；旋转由时间驱动</span><span id="ch10-gl-caption"></span></div>' +
        '</div>' +
        '<div class="controls" id="ch10-gl-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch10-gl-readout"></div>' +
        '<div id="ch10-gl-log" class="ch10-log ch10-log-short"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个演示用 <code>T.gl.create(..., { animate: false })</code>：只有调用 <code>demo.invalidate()</code> 时才会画一帧。关闭“自动更新”后拖动滑块，信号值变了但画布仍是旧值——因为订阅回调没有调用 <code>markDirty()</code>；点一下 <code>markDirty()</code> 才会排 rAF 并重画。打开“连续渲染”后，<code>GL 帧</code>和 <code>draw() 次数</code>每帧增长，旋转也变得平滑——这就是连续渲染的代价与收益。这里的 <code>markDirty</code> / <code>invalidate</code> 是 gfx 风格的实现；通用模式仍然是“脏标记 + rAF 合并 + 按需绘制”。</p>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>通用模式：状态变化 → 标脏 → 合并调度（rAF）→ 按需绘制；事件驱动只在脏时画，连续渲染每帧都画。</li>' +
        '<li>gfx 的实现：deps 变化 → <code>markDirty()</code> → <code>scheduleDraw()</code>（rAF，合并同帧多次调用）→ <code>draw()</code>。</li>' +
        '<li>gfx 的 <code>deps()</code> 返回 unref 后的值数组：<code>unref</code> 触发读取以收集依赖，数组让一个 getter 读取多个 prop。</li>' +
        '<li>gfx 的结构变化（add / remove）也 <code>markDirty()</code>；<code>requestRedraw()</code> 在按需模式下同步绘制，在连续模式下只标脏并交给帧循环；resize 路径用 <code>redrawNow()</code> 立即绘制；<code>continuousRender</code> 每帧强制重画。</li>' +
        '<li>gfx 的 <code>staticBranch</code> / <code>staticContent</code> 是静态缓存优化；响应式 prop 会清掉 <code>staticBranch</code>。</li>' +
        '<li>NDC z：WebGL / OpenGL 是 <code>[-1, 1]</code>，WebGPU 是 <code>[0, 1]</code>；gfx 的 GL 后端用共享的 <code>[-1, 1]</code> 投影，WebGPU 的阴影/前置 Pass 显式重映射 z；gfx 的 2D 相机把世界原点放在画布中心、y 向上，这是 gfx 的选择。</li>' +
        '</ul></div>'
      );
    },

    init: function (root) {
      // =====================================================================
      // Demo A — event-driven state machine (Canvas2D)
      // =====================================================================
      var stateCanvas = root.querySelector('#ch10-state-canvas');
      var stateControlsEl = root.querySelector('#ch10-state-controls');
      var stateReadoutEl = root.querySelector('#ch10-state-readout');
      var stateLogEl = root.querySelector('#ch10-state-log');
      var stateCaptionEl = root.querySelector('#ch10-state-caption');

      var reactiveSignal = createSignal(3);
      var nonReactive = 0;
      var continuous = false;
      var continuousRaf = 0;
      T.onCleanup(root, function () { if (continuousRaf) { cancelAnimationFrame(continuousRaf); continuousRaf = 0; } });
      var continuousFrames = 0;
      var drawCount = 0;
      var rafCount = 0;
      var t0 = performance.now();
      var lastDrawn = { reactive: reactiveSignal.read(), nonReactive: nonReactive };

      function log(msg, color) {
        var t = performance.now() - t0;
        var line = document.createElement('div');
        line.innerHTML =
          '<span style="color:#5c6f91">+' + t.toFixed(0) + 'ms</span> ' +
          '<span style="color:' + (color || '#a9bcdc') + '">' + T.escapeHtml(msg) + '</span>';
        stateLogEl.appendChild(line);
        while (stateLogEl.children.length > 60) stateLogEl.removeChild(stateLogEl.firstChild);
        stateLogEl.scrollTop = stateLogEl.scrollHeight;
      }

      function drawStateCanvas(ctx, w, h, rv, nv) {
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = '#060a14';
        ctx.fillRect(0, 0, w, h);

        var pad = 48;
        var axisY = h * 0.70;
        var x0 = pad;
        var x1 = w - pad;

        ctx.strokeStyle = 'rgba(76,201,240,0.25)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x0, axisY);
        ctx.lineTo(x1, axisY);
        ctx.stroke();

        ctx.fillStyle = '#5c6f91';
        ctx.font = '10px monospace';
        ctx.textAlign = 'center';
        for (var i = 0; i <= 10; i++) {
          var tx = T.lerp(x0, x1, i / 10);
          ctx.strokeStyle = 'rgba(76,201,240,0.25)';
          ctx.beginPath();
          ctx.moveTo(tx, axisY - 4);
          ctx.lineTo(tx, axisY + 4);
          ctx.stroke();
          ctx.fillText(String(i), tx, axisY + 18);
        }
        ctx.textAlign = 'left';

        var palette = ['#4cc9f0', '#7c5cff', '#ffb703', '#3ddc97', '#ff6b6b', '#f472b6'];
        var color = palette[nv % palette.length];
        var sx = T.lerp(x0, x1, T.clamp(rv, 0, 10) / 10);
        var sy = h * 0.45;

        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = 18;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(sx, sy, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.fillStyle = '#e6f2ff';
        ctx.font = '12px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('reactive = ' + rv, sx, sy - 38);
        ctx.textAlign = 'left';

        ctx.fillStyle = '#8fa3c4';
        ctx.font = '11px monospace';
        ctx.fillText('上次 draw() 使用: reactive=' + rv + ', nonReactive=' + nv, 14, 22);
        ctx.fillStyle = color;
        ctx.fillText('颜色 = palette[nonReactive % 6]', 14, 40);
      }

      var state2d = T.canvas2d(stateCanvas, function (ctx, w, h) {
        drawStateCanvas(ctx, w, h, lastDrawn.reactive, lastDrawn.nonReactive);
      }, { animate: false });

      function updateStateReadout() {
        var currentReactive = reactiveSignal.read();
        var stale = (lastDrawn.reactive !== currentReactive) || (lastDrawn.nonReactive !== nonReactive);
        stateReadoutEl.innerHTML =
          '<span class="kv"><span class="k">响应式值</span><span class="v">' + currentReactive + '</span></span>' +
          '<span class="kv"><span class="k">非响应式值</span><span class="v">' + nonReactive + '</span></span>' +
          '<span class="kv"><span class="k">上次 draw()</span><span class="v">reactive=' + lastDrawn.reactive + ', nonReactive=' + lastDrawn.nonReactive + '</span></span>' +
          '<span class="kv"><span class="k">needsFullRedraw</span><span class="v ' + (renderer.needsFullRedraw ? 'warn' : 'good') + '">' + (renderer.needsFullRedraw ? 'true' : 'false') + '</span></span>' +
          '<span class="kv"><span class="k">rAF 排队</span><span class="v ' + (renderer.cancelScheduled !== null ? 'warn' : '') + '">' + (renderer.cancelScheduled !== null ? 'pending' : '—') + '</span></span>' +
          '<span class="kv"><span class="k">draw 次数</span><span class="v">' + drawCount + '</span></span>' +
          '<span class="kv"><span class="k">rAF 帧</span><span class="v">' + rafCount + '</span></span>' +
          '<span class="kv"><span class="k">模式</span><span class="v ' + (continuous ? 'warn' : 'good') + '">' + (continuous ? '连续渲染' : '事件驱动') + '</span></span>' +
          '<span class="kv"><span class="k">画布</span><span class="v ' + (stale ? 'warn' : 'good') + '">' + (stale ? '已过期（等待重绘）' : '与当前值一致') + '</span></span>';
        stateCaptionEl.textContent = 'draw #' + drawCount + ' · ' + (continuous ? '连续帧 ' + continuousFrames : '事件驱动');
      }

      var renderer = {
        needsFullRedraw: true,
        cancelScheduled: null,

        markDirty: function () {
          log('markDirty()', '#ffb703');
          this.needsFullRedraw = true;
          this.scheduleDraw();
          updateStateReadout();
        },

        scheduleDraw: function () {
          if (continuous) {
            log('scheduleDraw(): 连续模式，跳过排队', '#5c6f91');
            return;
          }
          if (this.cancelScheduled !== null) {
            log('scheduleDraw(): 已有排队的 rAF，合并', '#5c6f91');
            return;
          }
          log('scheduleDraw(): 排队 rAF', '#7c5cff');
          var self = this;
          var id = requestAnimationFrame(function () {
            self.cancelScheduled = null;
            rafCount++;
            log('rAF 回调 → draw()', '#7c5cff');
            self.draw();
          });
          this.cancelScheduled = function () {
            cancelAnimationFrame(id);
            self.cancelScheduled = null;
          };
        },

        requestRedraw: function () {
          log('requestRedraw(): 取消排队 + 标脏', '#4cc9f0');
          if (this.cancelScheduled !== null) {
            this.cancelScheduled();
            this.cancelScheduled = null;
          }
          this.needsFullRedraw = true;
          if (continuous) {
            log('连续模式：交给帧循环', '#5c6f91');
            updateStateReadout();
            return;
          }
          this.draw();
        },

        draw: function (quiet) {
          if (!this.needsFullRedraw) {
            if (!quiet) log('draw(): 跳过（needsFullRedraw = false）', '#5c6f91');
            return;
          }
          this.needsFullRedraw = false;
          drawCount++;
          lastDrawn.reactive = reactiveSignal.read();
          lastDrawn.nonReactive = nonReactive;
          if (!quiet) log('draw() #' + drawCount + ' → 画布更新', '#3ddc97');
          state2d.redraw();
          updateStateReadout();
        },
      };

      function startContinuous() {
        continuous = true;
        continuousFrames = 0;
        log('连续渲染开启：每帧 draw()', '#ffb703');
        var loop = function () {
          if (!continuous) return;
          continuousFrames++;
          renderer.needsFullRedraw = true;
          renderer.draw(true);
          continuousRaf = requestAnimationFrame(loop);
        };
        continuousRaf = requestAnimationFrame(loop);
      }

      function stopContinuous() {
        continuous = false;
        if (continuousRaf) cancelAnimationFrame(continuousRaf);
        continuousRaf = 0;
        log('连续渲染关闭：回到事件驱动', '#ffb703');
        updateStateReadout();
      }

      // deps() returns an array of unref'd values; any tracked read triggers
      // the subscription callback, which marks the renderer dirty.
      subscribe(function () {
        return [reactiveSignal.read()];
      }, function () {
        log('deps 变化 → 订阅回调', '#4cc9f0');
        renderer.markDirty();
      });

      var stateControls = T.controls(stateControlsEl, [
        {
          type: 'button', name: 'reactive', label: '修改响应式值',
          onClick: function () {
            var next = (reactiveSignal.read() + 1) % 11;
            log('signal.write(' + next + ')', '#4cc9f0');
            reactiveSignal.write(next);
          },
        },
        {
          type: 'button', name: 'plain', label: '修改非响应式值',
          onClick: function () {
            nonReactive = (nonReactive + 1) % 6;
            log('nonReactive = ' + nonReactive + '（普通变量，没有订阅者）', '#5c6f91');
            updateStateReadout();
          },
        },
        {
          type: 'button', name: 'redraw', label: '请求重绘',
          onClick: function () {
            renderer.requestRedraw();
          },
        },
        {
          type: 'button', name: 'continuous', label: '切换连续渲染',
          onClick: function () {
            if (continuous) stopContinuous(); else startContinuous();
            stateControls.set('continuous', continuous);
            updateStateReadout();
          },
        },
      ]);

      log('初始化：needsFullRedraw = true', '#5c6f91');
      renderer.draw();

      // =====================================================================
      // Demo B — event-driven vs continuous (WebGL, animate: false)
      // =====================================================================
      var glCanvas = root.querySelector('#ch10-gl-canvas');
      var glControlsEl = root.querySelector('#ch10-gl-controls');
      var glReadoutEl = root.querySelector('#ch10-gl-readout');
      var glLogEl = root.querySelector('#ch10-gl-log');
      var glCaptionEl = root.querySelector('#ch10-gl-caption');

      var glSignal = createSignal(5);
      var autoUpdate = true;
      var glContinuous = false;
      var glContinuousRaf = 0;
      T.onCleanup(root, function () { if (glContinuousRaf) { cancelAnimationFrame(glContinuousRaf); glContinuousRaf = 0; } });
      var glNeedsFullRedraw = true;
      var glCancelScheduled = null;
      var glDrawCount = 0;
      var glRafCount = 0;
      var glSnapshot = glSignal.read();
      var glLastDrawn = glSnapshot;
      var glT0 = performance.now();

      function glLog(msg, color) {
        var t = performance.now() - glT0;
        var line = document.createElement('div');
        line.innerHTML =
          '<span style="color:#5c6f91">+' + t.toFixed(0) + 'ms</span> ' +
          '<span style="color:' + (color || '#a9bcdc') + '">' + T.escapeHtml(msg) + '</span>';
        glLogEl.appendChild(line);
        while (glLogEl.children.length > 30) glLogEl.removeChild(glLogEl.firstChild);
        glLogEl.scrollTop = glLogEl.scrollHeight;
      }

      function updateGlReadout() {
        var current = glSignal.read();
        var stale = current !== glLastDrawn;
        glReadoutEl.innerHTML =
          '<span class="kv"><span class="k">信号值</span><span class="v">' + current + '</span></span>' +
          '<span class="kv"><span class="k">上次绘制</span><span class="v ' + (stale ? 'warn' : 'good') + '">' + glLastDrawn + '</span></span>' +
          '<span class="kv"><span class="k">draw() 次数</span><span class="v">' + glDrawCount + '</span></span>' +
          '<span class="kv"><span class="k">GL 帧</span><span class="v">' + (glDemo ? glDemo.frame : 0) + '</span></span>' +
          '<span class="kv"><span class="k">needsFullRedraw</span><span class="v ' + (glNeedsFullRedraw ? 'warn' : 'good') + '">' + (glNeedsFullRedraw ? 'true' : 'false') + '</span></span>' +
          '<span class="kv"><span class="k">模式</span><span class="v ' + (glContinuous ? 'warn' : 'good') + '">' + (glContinuous ? '连续渲染' : '事件驱动') + '</span></span>' +
          '<span class="kv"><span class="k">自动更新</span><span class="v ' + (autoUpdate ? 'good' : 'warn') + '">' + (autoUpdate ? '开' : '关') + '</span></span>' +
          '<span class="kv"><span class="k">画布</span><span class="v ' + (stale ? 'warn' : 'good') + '">' + (stale ? '仍是旧值' : '已同步') + '</span></span>';
        glCaptionEl.textContent = 'GL 帧 ' + (glDemo ? glDemo.frame : 0) + ' · ' + (glContinuous ? '连续渲染' : '事件驱动');
      }

      var glDemo = T.gl.create(glCanvas, {
        vertex: GL_VS,
        fragment: GL_FS,
        animate: false,
        clear: [0.024, 0.035, 0.07, 1],
        onFrame: function (gl, d) {
          if (!d._buf) {
            d._buf = T.glBuffer(gl, UNIT_QUAD, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
          }
          gl.bindBuffer(gl.ARRAY_BUFFER, d._buf);
          var posLoc = d.attrib('a_pos');
          gl.enableVertexAttribArray(posLoc);
          gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

          d.use();
          // Fit the shape + meter (about 222 world units tall) on small canvases.
          var zoom = Math.min(1, d.height / 280);
          d.uniform('u_proj', M4.camera2D(0, 0, zoom, d.width, d.height));

          var v = glSnapshot;
          glLastDrawn = v;
          var size = 70 + v * 8;
          var angle = d.time * 0.8;

          var m1 = M4.multiply(M4.translate(0, 30, 0), M4.multiply(M4.rotateZ(angle), M4.scale(size, size, 1)));
          d.uniform('u_model', m1);
          d.uniform('u_color', new Float32Array([0.30, 0.79, 0.94, 1]));
          gl.drawArrays(gl.TRIANGLES, 0, 6);

          var m2 = M4.multiply(M4.translate(0, 30, 0), M4.multiply(M4.rotateZ(-angle * 1.5), M4.scale(size * 0.55, size * 0.55, 1)));
          d.uniform('u_model', m2);
          d.uniform('u_color', new Float32Array([0.49, 0.36, 1.0, 1]));
          gl.drawArrays(gl.TRIANGLES, 0, 6);

          var m3 = M4.multiply(M4.translate(0, -110, 0), M4.scale(260, 14, 1));
          d.uniform('u_model', m3);
          d.uniform('u_color', new Float32Array([0.10, 0.16, 0.30, 1]));
          gl.drawArrays(gl.TRIANGLES, 0, 6);

          var fillW = 260 * T.clamp(v, 0, 10) / 10;
          var m4 = M4.multiply(M4.translate(-130 + fillW / 2, -110, 0), M4.scale(Math.max(fillW, 0.001), 14, 1));
          d.uniform('u_model', m4);
          d.uniform('u_color', new Float32Array([1.0, 0.72, 0.01, 1]));
          gl.drawArrays(gl.TRIANGLES, 0, 6);

          updateGlReadout();
        },
      });

      if (!glDemo) return;

      var glRenderer = {
        markDirty: function () {
          glLog('markDirty()', '#ffb703');
          glNeedsFullRedraw = true;
          this.scheduleDraw();
          updateGlReadout();
        },

        scheduleDraw: function () {
          if (glContinuous) {
            glLog('scheduleDraw(): 连续模式，跳过排队', '#5c6f91');
            return;
          }
          if (glCancelScheduled !== null) {
            glLog('scheduleDraw(): 已有排队的 rAF，合并', '#5c6f91');
            return;
          }
          glLog('scheduleDraw(): 排队 rAF', '#7c5cff');
          var id = requestAnimationFrame(function () {
            glCancelScheduled = null;
            glRafCount++;
            glLog('rAF 回调 → draw()', '#7c5cff');
            glRenderer.draw();
          });
          glCancelScheduled = function () {
            cancelAnimationFrame(id);
            glCancelScheduled = null;
          };
        },

        draw: function (quiet) {
          if (!glNeedsFullRedraw) {
            if (!quiet) glLog('draw(): 跳过（不脏）', '#5c6f91');
            return;
          }
          glNeedsFullRedraw = false;
          glDrawCount++;
          glSnapshot = glSignal.read();
          if (!quiet) glLog('draw() #' + glDrawCount + ' → demo.invalidate()', '#3ddc97');
          glDemo.invalidate();
          updateGlReadout();
        },
      };

      function startGlContinuous() {
        glContinuous = true;
        glLog('连续渲染开启：每帧 draw()', '#ffb703');
        var loop = function () {
          if (!glContinuous) return;
          glNeedsFullRedraw = true;
          glRenderer.draw(true);
          glContinuousRaf = requestAnimationFrame(loop);
        };
        glContinuousRaf = requestAnimationFrame(loop);
      }

      function stopGlContinuous() {
        glContinuous = false;
        if (glContinuousRaf) cancelAnimationFrame(glContinuousRaf);
        glContinuousRaf = 0;
        glLog('连续渲染关闭：回到事件驱动', '#ffb703');
        updateGlReadout();
      }

      subscribe(function () {
        return [glSignal.read()];
      }, function () {
        if (autoUpdate) {
          glLog('deps 变化 → markDirty()', '#4cc9f0');
          glRenderer.markDirty();
        } else {
          glLog('deps 变化，但自动更新关闭 → 不 markDirty', '#5c6f91');
        }
      });

      T.controls(glControlsEl, [
        {
          type: 'slider', name: 'signal', label: '信号值', min: 0, max: 10, step: 1, value: 5,
          format: function (v) { return String(v); },
          onInput: function (v) {
            var n = Math.round(v);
            glLog('signal.write(' + n + ')', '#4cc9f0');
            glSignal.write(n);
            updateGlReadout();
          },
        },
        {
          type: 'toggle', name: 'auto', label: '自动更新（deps → markDirty）', value: true,
          onInput: function (v) {
            autoUpdate = v;
            glLog('自动更新: ' + (v ? '开' : '关'), '#ffb703');
            if (v) glRenderer.markDirty();
            updateGlReadout();
          },
        },
        {
          type: 'toggle', name: 'continuous', label: '连续渲染（每帧 draw）', value: false,
          onInput: function (v) {
            if (v) startGlContinuous(); else stopGlContinuous();
            updateGlReadout();
          },
        },
        {
          type: 'button', name: 'markDirty', label: 'markDirty()',
          onClick: function () {
            glLog('手动 markDirty()', '#ffb703');
            glRenderer.markDirty();
          },
        },
      ]);

      glLog('初始化：needsFullRedraw = true', '#5c6f91');
      glRenderer.draw();
    },
  });
})();
