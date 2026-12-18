/**
 * Chapter 17 — Saltline overview: architecture, frame loop, quality presets,
 * dynamic resolution, URL params and showcase isolation.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;

  // ---------------------------------------------------------------------------
  // Data
  // ---------------------------------------------------------------------------

  var QUALITY_ROWS = [
    { name: 'test', scale: 1, msaa: 0, shadow: 1024, tex: 256, volSteps: 10, ao: true, planar: 0.5, bloom: true, motionBlur: false, rain: 0.4, budget: '23e5（回退）' },
    { name: 'low', scale: 0.7, msaa: 0, shadow: 2048, tex: 512, volSteps: 12, ao: false, planar: 0, bloom: true, motionBlur: false, rain: 0.5, budget: '1.0e6' },
    { name: 'medium', scale: 0.85, msaa: 2, shadow: 2048, tex: 1024, volSteps: 16, ao: true, planar: 0.5, bloom: true, motionBlur: false, rain: 0.8, budget: '1.5e6' },
    { name: 'high', scale: 1, msaa: 4, shadow: 4096, tex: 1024, volSteps: 24, ao: true, planar: 0.5, bloom: true, motionBlur: true, rain: 1, budget: '2.3e6' },
    { name: 'ultra', scale: 1, msaa: 4, shadow: 4096, tex: 2048, volSteps: 40, ao: true, planar: 1, bloom: true, motionBlur: true, rain: 1, budget: '3.7e6' },
  ];

  var PIXEL_BUDGET = { low: 1e6, medium: 15e5, high: 23e5, ultra: 37e5 };

  var URL_PARAM_ROWS = [
    ['?q=test|low|medium|high|ultra', '显式画质预设，优先于自动检测', 'state.ts:33 · tools/quality.ts:118'],
    ['?shot', '测试模式：画质 test、关闭动态分辨率、后处理 fast 曝光、阴影每帧更新', 'state.ts:33,53 · post/component.tsx:37'],
    ['?show=<name>', '隔离展示一个子系统（mats/level/backdrop/ground/fx/weapon/enemies/props/render/audio）', 'state.ts:40 · showcases/registry.ts:21'],
    ['?bench / #bench', '基准模式：强制 noaudio + autostart', 'state.ts:27'],
    ['?autostart', '跳过标题画面直接开始', 'runtime.ts:471'],
    ['?seed=<n>', '主 RNG 种子（默认 4207）', 'state.ts:36'],
    ['?eseed=<n>', '敌人 RNG 种子（默认 9001）', 'runtime.ts:275'],
    ['?cam=x,y,z,tx,ty,tz', '相机位置与注视点覆盖', 'state.ts:96'],
    ['?fov=<deg>', '垂直 FOV 覆盖', 'state.ts:108'],
    ['?exposure=<n>', '曝光覆盖', 'state.ts:109'],
    ['?noaudio', '静音', 'state.ts:29 · runtime.ts:105'],
    ['?noweapon', '隐藏武器视图模型', 'runtime.ts:478'],
    ['?post=0', '关闭后处理链（保留平面反射与阴影）', 'state.ts:51 · post/component.tsx:58'],
    ['?ao=0 · ?vol=0 · ?bloom=0', '关闭 AO / 体积光 / Bloom', 'post/index.ts:151-153'],
    ['?mb=1', '强制运动模糊', 'post/index.ts:154'],
    ['?dynres=0', '关闭动态分辨率', 'state.ts:53'],
    ['?tex=<n>', '覆盖烘焙纹理分辨率', 'state.ts:35'],
    ['?wet=<n>', '覆盖场景湿度（mats showcase）', 'showcases/mats.tsx:167'],
    ['?dt=<n>', '固定模拟步长（秒）', 'runtime.ts:503'],
    ['?noground · ?gmat=<name>', 'showcase 地面开关 / 材质', 'state.ts:115 · App.tsx:81'],
    ['?only=<list>', 'mats showcase 只显示指定材质', 'showcases/mats.tsx:48'],
    ['?debugshadow=1', '阴影调试', 'post/index.ts:245'],
    ['?renderer=webgl2|webgpu|auto', '选择渲染后端（WebGPU 不可用时回退 WebGL2；持久化到 localStorage）', 'tools/renderer-mode.ts:36 · main.tsx:72'],
  ];

  var SHOWCASE_CARDS = [
    { name: 'mats', desc: '材质目录：每个材质的竖板、地面、球体（三平面投影）与贴花墙。' },
    { name: 'level', desc: '关卡几何：堆场、仓库、码头、碰撞体与目标点。' },
    { name: 'backdrop', desc: '远景：天空、海面、起重机、船只与灯光。' },
    { name: 'ground', desc: '地面：沥青、水洼、反射与湿度。' },
    { name: 'fx', desc: '特效：粒子池、曳光、枪口焰、烟尘、爆炸。' },
    { name: 'weapon', desc: '武器视图模型：步枪、手部、材质与动画。' },
    { name: 'enemies', desc: '敌人：Gull 与 Hound 的模型、骨架与状态机。' },
    { name: 'props', desc: '道具：集装箱、托盘、栏杆、灯柱等。' },
    { name: 'render', desc: '渲染器：14 个 PBR 球、倒角材质盒、木托盘、自发光体与后处理链。' },
    { name: 'audio', desc: '音频测试台：合成音效与音乐。' },
  ];

  // ---------------------------------------------------------------------------
  // Real excerpts from examples/saltline/src (kept verbatim)
  // ---------------------------------------------------------------------------

  var CODE_MAIN_HEARTBEAT = [
    "function startHeartbeat(): void {",
    "  runFrames(rafSchedule(), (dtMs) => {",
    "    const now = performance.now()",
    "    const frameMs = lastFrameNow ? now - lastFrameNow : 0",
    "    lastFrameNow = now",
    "    dynRes.update(frameMs)",
    "    applyResolution()",
    "    const dt = Math.min(dtMs / 1000, 0.05)",
    "    time.value += dt",
    "    if (showcaseView) showcaseView.update?.(dt)",
    "    else gameUpdate(dt)",
    "    surfaceEnv.exposure = exposure.value",
    "    window.__frames++",
    "    if (window.__frames === 2) window.__ready = true",
    "  })",
    "}",
  ].join('\n');

  var CODE_APP_SCENE = [
    "    <canvas",
    "      id=\"view\"",
    "      width={() => viewW.value}",
    "      height={() => viewH.value}",
    "      camera={() => cameraConfig()}",
    "      contextType={backend.contextType === 'webgpu' ? 'webgpu' : 'webgl2'}",
    "      webgpuDevice={backend.webgpuDevice ?? undefined}",
    "      contextOptions={{ antialias: false, alpha: false, depth: true, stencil: false }}",
  ].join('\n');

  var CODE_RENDERER_MODE = [
    "export function requestedBackend(): RendererBackend | 'auto' {",
    "  const fromUrl = paramValue()",
    "  if (fromUrl === 'webgpu' || fromUrl === 'gpu') return 'webgpu'",
    "  if (fromUrl === 'webgl2' || fromUrl === 'webgl') return 'webgl2'",
    "  if (fromUrl === 'auto') return 'auto'",
    "  const stored = storedValue()",
    "  if (stored === 'webgpu') return 'webgpu'",
    "  return 'webgl2'",
    "}",
  ].join('\n');

  var CODE_APPLY_RES = [
    "export function applyResolution(): void {",
    "  if (!canvasEl) canvasEl = document.querySelector('#game canvas') as HTMLCanvasElement | null",
    "  if (!canvasEl) return",
    "  const dpr = Math.min(window.devicePixelRatio || 1, 2)",
    "  const cssW = viewW.value",
    "  const cssH = viewH.value",
    "  let scale = (quality.scale || 1) * dynRes.scale",
    "  if (postEnabled) {",
    "    const budget = PIXEL_BUDGET[quality.name] ?? 23e5",
    "    const pixels = cssW * dpr * cssH * dpr * scale * scale",
    "    if (pixels > budget) scale *= Math.sqrt(budget / pixels)",
    "  }",
    "  const w = Math.max(16, Math.round(cssW * dpr * scale))",
    "  const h = Math.max(16, Math.round(cssH * dpr * scale))",
    "  if (canvasEl.width !== w || canvasEl.height !== h) {",
    "    canvasEl.width = w",
    "    canvasEl.height = h",
    "  }",
    "}",
  ].join('\n');

  var CODE_RUNTIME_UPDATE = [
    "function update(dt: number): void {",
    "  const step = params.dt ? +params.dt : dt",
    "  time.dt = step",
    "  time.t += step",
    "  time.real = performance.now() / 1000",
    "  time.frame++",
    "  frameTick.value++",
    "  guard('input', input.update, step)",
    "  let active = false",
    "  try {",
    "    active =",
    "      game.update(step) !== false &&",
    "      game.state !== 'title' &&",
    "      game.state !== 'paused'",
    "  } catch (error) {",
    "    if (!updateErrors.game) {",
    "      updateErrors.game = 1",
    "      console.error(",
    "        `[loop] game.update threw: ${(error as Error)?.stack || String(error)}`",
    "      )",
    "    }",
    "  }",
    "  if (active) {",
    "    guard('player', player.update, step)",
    "    guard('weapon', weapon.update, step)",
    "    guard('enemies', enemies.update, step)",
    "  }",
    "  const interior = level.interiorBoxes && level.interiorBoxes[0]",
    "  if (interior) {",
    "    const p = camera.eye",
    "    const inside =",
    "      p.x > interior.min.x &&",
    "      p.x < interior.max.x &&",
    "      p.z > interior.min.z &&",
    "      p.z < interior.max.z &&",
    "      p.y < interior.max.y",
    "    weaponWetness +=",
    "      ((inside ? 0.3 : 1) - weaponWetness) *",
    "      Math.min(1, step * (inside ? 0.25 : 0.6))",
    "    guard('wetness', weapon.setWetness, weaponWetness)",
    "  }",
    "  if (game.state !== 'paused') {",
    "    guard('fx', fxUpdate, step, camera.eye)",
    "    guard('ground', ground.update, step)",
    "    guard('level', level.update, step)",
    "    guard('backdrop', backdrop.update, step)",
    "  }",
    "  guard('audio', audio.update, step)",
    "  guard('hud', hud.update, step)",
    "  if (params.noweapon) weapon.setVisible(false)",
    "  guard('input-end', input.endFrame)",
    "  averageFrameSeconds = averageFrameSeconds",
    "    ? averageFrameSeconds * 0.95 + step * 0.05",
    "    : step",
    "  if (g.camera && typeof g.camera === 'object') {",
    "    const scene = g.scene as { fovOverride?: { value?: number | null } } | undefined",
    "    ;(g.camera as Record<string, unknown>).fov =",
    "      scene?.fovOverride?.value ?? camera.fov",
    "  }",
    "}",
  ].join('\n');

  var CODE_FLOW_UPDATE = [
    "function update(dt: number): boolean {",
    "  stateTimer += dt",
    "  switch (flow.state) {",
    "    case 'title':",
    "      updateTitle(dt)",
    "      return false",
    "    case 'intro':",
    "      post.fade = 1 - smoothstep(0.25, Math.min(introSeconds, 2.6), stateTimer)",
    "      if (!introCardShown && stateTimer > 0.5) {",
    "        introCardShown = true",
    "        menus.locationCard(true)",
    "      }",
    "      if (!introRadioShown && stateTimer > 1.3) {",
    "        introRadioShown = true",
    "        hud.radio(RADIO_LINES.intro, 4.2)",
    "      }",
    "      if (stateTimer > introSeconds - 0.6 && !hud.isShown()) {",
    "        hud.show(true)",
    "        hud.setObjective(objectiveText())",
    "      }",
    "      if (stateTimer >= introSeconds) {",
    "        menus.locationCard(false)",
    "        post.fade = 0",
    "        beginPlaying()",
    "      }",
    "      return true",
    "    case 'playing': {",
    "      run.time += dt",
    "      post.fade = damp(post.fade || 0, 0, 6, dt)",
    "      if (pauseGuard > 0) pauseGuard -= dt",
    "      if (input.pressed('pause')) {",
    "        pauseGame()",
    "        return false",
    "      }",
    "      updateObjectives(dt)",
    "      if (flow.state !== 'playing') return true",
    "      updateWaves(dt)",
  ].join('\n');

  var CODE_EVENTS = [
    "export function createEventBus(): EventBus {",
    "  const handlers = new Map<string, Array<(payload: unknown) => void>>()",
    "  return {",
    "    on(event, handler) {",
    "      if (!handlers.has(event)) handlers.set(event, [])",
    "      handlers.get(event)!.push(handler)",
    "      return () => this.off(event, handler)",
    "    },",
    "    off(event, handler) {",
    "      const list = handlers.get(event)",
    "      if (!list) return",
    "      const index = list.indexOf(handler)",
    "      if (index >= 0) list.splice(index, 1)",
    "    },",
    "    emit(event, payload) {",
    "      const list = handlers.get(event)",
    "      if (!list) return",
    "      for (const handler of list) {",
    "        try {",
    "          handler(payload)",
    "        } catch (error) {",
    "          console.error(`[events] handler for \"${event}\" threw`, error)",
    "        }",
    "      }",
    "    },",
    "  }",
    "}",
  ].join('\n');

  var CODE_CAMERA_CONFIG = [
    "function cameraConfig(): CameraConfig {",
    "  // Track the frame tick so the canvas camera subscription re-runs each frame.",
    "  void frameTick.value",
    "  const gg = (typeof window !== 'undefined' ? window.__G : undefined) as",
    "    | Record<string, unknown>",
    "    | undefined",
    "  const scene = gg?.scene as",
    "    | { fovOverride?: { value?: number | null } }",
    "    | undefined",
    "  const fovOverride = scene?.fovOverride?.value ?? null",
    "  return cameraConfigFromState(camera, fovOverride)",
    "}",
  ].join('\n');

  var CODE_DAMP = [
    "export const damp = (current: number, target: number, lambda: number, dt: number): number =>",
    "  target + (current - target) * Math.exp(-lambda * dt)",
  ].join('\n');

  var CODE_RANDOM = [
    "export function createRandom(seed = 1337): Random {",
    "  let state = seed >>> 0",
    "  const next = (() => {",
    "    state |= 0",
    "    state = (state + 1831565813) | 0",
    "    // Mulberry32 mixing step: xor-shift with multiplicative constants.",
    "    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)",
    "    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed",
    "    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296",
    "  }) as Random",
    "  next.range = (min, max) => min + (max - min) * next()",
    "  next.int = (min, max) => Math.floor(min + (max - min + 1) * next())",
    "  next.pick = (items) => items[Math.floor(next() * items.length)]",
    "  next.sign = () => (next() < 0.5 ? -1 : 1)",
    "  next.fork = () => createRandom(Math.floor(next() * 4294967296))",
    "  return next",
    "}",
  ].join('\n');

  var CODE_QUALITY_UPDATE = [
    "      if (avg > 21.5 && x > 0.6) {",
    "        x = avg > 45 ? 0.6 : Math.max(0.6, x - (avg > 30 ? 0.2 : 0.1))",
    "        state.upDelay = Math.min(60, state.upDelay * 2)",
    "        state.upWait = state.upDelay",
    "      } else if (avg < 17.4 && x < 1 && state.upWait <= 0) {",
    "        x = Math.min(1, x + 0.1)",
    "        state.upWait = 2",
    "      } else if (avg < 17.4 && x >= 1) {",
    "        state.upDelay = 4",
    "      }",
    "      x = Math.round(x * 10) / 10",
    "      if (x <= 0.6 && avg > 26) {",
    "        state.floorHits++",
    "        const next = ({ ultra: 'high', high: 'medium', medium: 'low' } as Record<string, string>)[",
    "          options.getQualityName()",
    "        ]",
    "        if (state.floorHits >= 2 && next && QUALITY_PRESETS[next]) {",
    "          state.floorHits = 0",
    "          state.scale = 0.8",
    "          state.settle = 2",
    "          state.upDelay = 4",
    "          console.log(",
    "            `[render] frame time ${avg.toFixed(0)} ms at minimum scale: dropping quality to ${next}`",
    "          )",
    "          options.onQualityDrop(next)",
    "          return true",
    "        }",
    "      } else {",
    "        state.floorHits = 0",
    "      }",
  ].join('\n');

  var CODE_CONFIG_HIGH_ULTRA = [
    "  high: {",
    "    name: 'high',",
    "    scale: 1,",
    "    msaa: 4,",
    "    shadow: 4096,",
    "    tex: 1024,",
    "    volSteps: 24,",
    "    ao: true,",
    "    planar: 0.5,",
    "    bloom: true,",
    "    motionBlur: true,",
    "    rain: 1,",
    "  },",
    "  ultra: {",
    "    name: 'ultra',",
    "    scale: 1,",
    "    msaa: 4,",
    "    shadow: 4096,",
    "    tex: 2048,",
    "    volSteps: 40,",
    "    ao: true,",
    "    planar: 1,",
    "    bloom: true,",
    "    motionBlur: true,",
    "    rain: 1,",
    "  },",
  ].join('\n');

  var CODE_REGISTRY = [
    "export const SHOWCASES: Record<string, ShowcaseModule> = {",
    "  mats: matsShowcase,",
    "  level: levelShowcase,",
    "  backdrop: backdropShowcase,",
    "  ground: groundShowcase,",
    "  fx: fxShowcase,",
    "  weapon: weaponShowcase,",
    "  enemies: enemiesShowcase,",
    "  props: propsShowcase,",
    "  render: renderShowcase,",
    "  audio: audioShowcase,",
    "}",
    "",
    "/** The showcase named by `?show=`, or null when the game scene is running. */",
    "export function getShowcase(name: string | undefined): ShowcaseModule | null {",
    "  if (!name) return null",
    "  const module = SHOWCASES[name]",
    "  if (!module) console.warn(`[showcase] unknown module \"${name}\" — expected one of ${Object.keys(SHOWCASES).join(', ')}`)",
    "  return module ?? null",
    "}",
  ].join('\n');

  var CODE_GAMESCENE_WRAPPER = [
    "export const GameScene = com((): Mountable<GfxNode> => {",
    "  const view = GameSceneView()",
    "  return (node: GfxNode, hooks) => {",
    "    const unmount = view(node, hooks)",
    "    let unmountUi: (() => void) | undefined",
    "    if (typeof document !== 'undefined') {",
    "      const uiHost = document.getElementById('ui')",
    "      if (uiHost) {",
    "        uiHost.style.zIndex = '10'",
    "        unmountUi = mount(GameUI(), uiHost)",
    "      }",
    "    }",
    "    return () => {",
    "      unmountUi?.()",
    "      unmount?.()",
    "    }",
    "  }",
    "})",
  ].join('\n');

  var CODE_RUNTIME_BUILD = [
    "  const level = getLevel()",
    "  const backdrop = createBackdrop({ showcase: false })",
    "  const ground = createGroundState()",
    "  const physics = createPhysics({",
    "    groundSurfaceAt: (x, z) => level.groundSurfaceAt(x, z),",
    "  })",
  ].join('\n');

  var CODE_SHOWCASE_TYPES = [
    "export interface ShowcaseView {",
    "  /** Camera position, in world metres. */",
    "  cam: readonly [number, number, number]",
    "  /** Look-at target, in world metres. */",
    "  target: readonly [number, number, number]",
    "  /** Vertical field of view in degrees (defaults to the player FOV). */",
    "  fov?: number",
    "  /** Per-frame update, dt in seconds. */",
    "  update?: (dt: number) => void",
    "}",
    "",
    "export interface ShowcaseModule {",
    "  /** Scene subtree drawn inside the shared canvas. */",
    "  Scene: () => Mountable<GfxNode>",
    "  /** Camera and per-frame hook; called once per frame. */",
    "  view: () => ShowcaseView",
    "}",
  ].join('\n');

  var CODE_MAIN_SHOWCASE = [
    "      {showcase ? (",
    "        <>",
    "          {params.noground || !showcaseGroundPlane ? null : <Surface material={params.gmat || \"concrete\"} geometry={SHOWCASE_GROUND} castShadow={false} />}",
    "          {showcase.Scene()}",
    "        </>",
    "      ) : (",
    "        <GameScene />",
    "      )}",
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Architecture map data
  // ---------------------------------------------------------------------------

  var ARCH_NODES = [
    {
      id: 'main',
      title: 'main.tsx',
      sub: '引导 · 后端选择 · 心跳',
      file: 'examples/saltline/src/main.tsx',
      lines: '51-66 · 72-100',
      body: '<strong>职责：</strong>薄引导层。解析 <code>?renderer=</code>（<code>tools/renderer-mode.ts</code>）：请求 WebGPU 时异步 <code>acquireWebGpuDevice()</code> 并把设备写入 <code>state.ts</code> 导出的 <code>backend</code>，不可用或默认则回退 WebGL2；随后 <code>mount(App(), container)</code> 挂载根组件、启动 <code>runFrames(rafSchedule(), ...)</code> 心跳、隐藏启动画面并监听 <code>resize</code> 更新 <code>viewW/viewH</code>。URL 参数、画质、RNG、事件总线与响应式状态已抽到 <code>state.ts</code>。',
      code: CODE_MAIN_HEARTBEAT,
    },
    {
      id: 'app',
      title: 'App.tsx · state.ts',
      sub: '根 Scene · 共享状态 · 渲染后端',
      file: 'examples/saltline/src/App.tsx · examples/saltline/src/state.ts',
      lines: 'App.tsx:35-97 · state.ts:24-64,119-157',
      body: '<strong>职责：</strong><code>App.tsx</code> 的 <code>Scene</code> 拥有响应式 <code>&lt;canvas id="view"&gt;</code>：<code>camera</code>、<code>width/height</code>、<code>contextType</code>（<code>webgl2</code> / <code>webgpu</code>，设备来自 <code>backend.webgpuDevice</code>）、renderOptions、带 <code>wgsl</code> 孪生模块的天空 <code>&lt;material&gt;</code>、<code>&lt;Post /&gt;</code>，以及 <code>showcase</code> / <code>&lt;GameScene /&gt;</code> 分支（含 <code>SHOWCASE_GROUND</code> 地面）。<code>state.ts</code> 解析 URL 参数、选择画质与烘焙分辨率、创建 <code>rng</code> / <code>events</code> / <code>showcase</code>、管理 <code>viewW/viewH/time</code> 等 refs、<code>dynRes</code> + <code>applyResolution()</code>、相机覆盖（<code>cameraOverride</code> &gt; <code>showcaseView</code> &gt; <code>gameCameraConfig()</code>）以及 <code>window.__G</code> / <code>__setShot</code> 调试钩子。',
      code: CODE_APP_SCENE,
    },
    {
      id: 'scene',
      title: 'scene.tsx',
      sub: 'gfx 场景树 + DOM UI',
      file: 'examples/saltline/src/scene.tsx',
      lines: '94-111',
      body: '<strong>职责：</strong><code>GameSceneView</code> 把关卡部件、风机/设施、贴花、远景、地面、特效、敌人列表（<code>listRef</code>）、子弹、继电器灯和武器视图模型组织成 gfx 场景树；<code>GameUI</code> 把 <code>Hud</code> / <code>Menus</code> / <code>TouchControls</code> 挂到 <code>#ui</code>。包装器负责挂载和返回清理函数，并导出 <code>gameUpdate(dt)</code> / <code>gameCameraConfig()</code> / <code>getGame</code>。',
      code: CODE_GAMESCENE_WRAPPER,
    },
    {
      id: 'runtime',
      title: 'runtime.ts',
      sub: 'getGame() 单例 · update(dt)',
      file: 'examples/saltline/src/runtime.ts',
      lines: '502-528',
      body: '<strong>职责：</strong><code>getGame()</code> 懒加载单例；<code>createGameRuntime()</code> 按顺序构建 level、backdrop、ground、physics、input、camera、player、fx、enemies/combat、weapon、audio、hud、game flow，并暴露 <code>GameRuntime</code> 接口（含 <code>cameraTick</code>、<code>render</code>、<code>stats()</code>）；<code>update(dt)</code> 驱动每帧模拟并用 <code>guard()</code> 隔离各子系统；<code>cameraConfig()</code> 读取 <code>frameTick</code> 让相机响应式更新。',
      code: CODE_RUNTIME_UPDATE,
    },
    {
      id: 'flow',
      title: 'flow.ts',
      sub: '游戏状态机 · 波次 · 目标',
      file: 'examples/saltline/src/flow.ts',
      lines: '974-1010',
      body: '<strong>职责：</strong><code>createGameFlow()</code> 返回状态机 <code>title / intro / playing / paused / dead / complete</code>；<code>start({ skipIntro, quick })</code> / <code>pause()</code> / <code>resume()</code>；<code>update(dt)</code> 按状态分发；<code>relayStates</code> 是响应式 ref；还负责波次、目标、撤离点、菜单、<code>DIFFICULTY_TUNING</code>（Standard / Hard / Brutal）与 Mission / Holdout 模式。',
      code: CODE_FLOW_UPDATE,
    },
    {
      id: 'refs',
      title: 'reactive refs',
      sub: '模拟写入 → JSX 读取',
      file: 'examples/saltline/src/state.ts · flow.ts · runtime.ts',
      lines: 'state.ts:93-115,119-147 · runtime.ts:563-574',
      body: '<strong>职责：</strong><code>ref()</code> 来自 <code>@rasenjs/reactive-signals</code>。<code>state.ts</code> 导出 <code>viewW/viewH/time</code>、<code>playerPos/Yaw/Pitch</code>、<code>cameraOverride</code>、<code>fovOverride</code>、<code>exposure</code>；<code>flow.ts</code> 的 <code>relayStates</code>、<code>enemies/system.ts</code> 的 <code>listRef</code>、子弹的 <code>view</code> 字段、HUD（<code>ui/hud.ts</code>）的 <code>visible/objective/heading/...</code> 也是 ref。模拟写入 ref，JSX 读取 ref，gfx 订阅后重绘。',
      code: CODE_CAMERA_CONFIG,
    },
    {
      id: 'events',
      title: 'tools/events.ts',
      sub: '极简发布 / 订阅',
      file: 'examples/saltline/src/tools/events.ts',
      lines: '11-38',
      body: '<strong>职责：</strong>解耦“发生了什么”和“谁关心”。<code>on</code> 返回取消订阅函数；<code>emit</code> 对每个 handler 做 try/catch。事件例子：<code>game:state</code>、<code>enemy:spawn/hit/killed/telegraph/fire/melee/step/alert</code>、<code>quality:auto</code>、<code>input:lock</code>。',
      code: CODE_EVENTS,
    },
    {
      id: 'renderer',
      title: 'tools/renderer-mode.ts',
      sub: 'WebGPU / WebGL2 后端选择',
      file: 'examples/saltline/src/tools/renderer-mode.ts',
      lines: '36-44 · 76-95',
      body: '<strong>职责：</strong>解析 <code>?renderer=webgl2|webgpu|auto</code>（也读取 <code>localStorage</code> 的 <code>saltline:renderer</code>），<code>acquireWebGpuDevice()</code> 请求适配器/设备，<code>activeBackend()</code> / <code>setActiveBackend()</code> 记录运行时选择；<code>switchBackend()</code> 持久化并通过 <code>?renderer=</code> 重载页面（因为设备请求是异步的，须在同步挂载 canvas 前完成）。<code>webgpu.d.ts</code> 引入 <code>@webgpu/types</code>。',
      code: CODE_RENDERER_MODE,
    },
    {
      id: 'quality',
      title: 'tools/quality.ts',
      sub: '动态分辨率 · 画质选择',
      file: 'examples/saltline/src/tools/quality.ts',
      lines: '77-106',
      body: '<strong>职责：</strong><code>PIXEL_BUDGET</code>、<code>createDynamicResolution()</code>、<code>chooseQuality()</code>。21.5ms / 17.4ms 阈值、0.6 下限、<code>floorHits</code> 触发降档；<code>chooseQuality</code> 按显式参数 → 移动端 → WebGL 渲染器探测的顺序选择预设。',
      code: CODE_QUALITY_UPDATE,
    },
    {
      id: 'config',
      title: 'config.ts',
      sub: '画质预设 · 世界常量',
      file: 'examples/saltline/src/config.ts',
      lines: '103-128',
      body: '<strong>职责：</strong><code>QUALITY_PRESETS</code>（test / low / medium / high / ultra）、<code>WORLD_BOUNDS</code>、<code>SUN_LIGHT</code>、<code>SKY_COLORS</code>、<code>PLAYER_DIMENSIONS</code>。每个预设是一组渲染参数的打包。',
      code: CODE_CONFIG_HIGH_ULTRA,
    },
    {
      id: 'showcase',
      title: 'showcases/',
      sub: '?show= 隔离测试模式',
      file: 'examples/saltline/src/showcases/registry.ts · types.ts',
      lines: '21-44 · 14-30',
      body: '<strong>职责：</strong><code>?show=&lt;name&gt;</code> 映射到模块；模块提供 <code>Scene()</code> 和 <code>view()</code>（cam / target / fov / update）。<code>App.tsx</code> 用条件分支替换 <code>&lt;GameScene /&gt;</code>，并决定是否铺设 80×80 的 <code>SHOWCASE_GROUND</code>（<code>ground</code> showcase 自带地面；<code>?noground</code> 可关闭）。注册表显式列出每个模块，因为 Rasen 编译器在编译期解析组件标签。',
      code: CODE_REGISTRY,
    },
    {
      id: 'subsystems',
      title: '子系统',
      sub: 'port · rifle · enemies · effects · post · audio · materials · ui …',
      file: 'examples/saltline/src/runtime.ts',
      lines: '127-173',
      body: '<strong>职责：</strong>世界（<code>port/</code>：level / ground / backdrop / physics / skyline）、武器（<code>rifle/</code>）、敌人（<code>enemies/</code>：Gull / Hound / manager / system）、特效（<code>effects/</code>）、后处理（<code>post/</code>：HDR / AO / 体积光 / Bloom / 运动模糊 / 调色 / FXAA）、音频（<code>audio/</code> 合成）、UI（<code>ui/</code>：HUD / menus / touch）、材质（<code>materials/</code>：catalog / bake / surface shader / decals）、输入与战斗（<code>player/</code>）、工具（<code>tools/</code>：events / random / math / quality / geometry / renderer-mode）、天空（<code>sky.ts</code>）。',
      code: CODE_RUNTIME_BUILD,
    },
  ];

  // ---------------------------------------------------------------------------
  // SVG helpers
  // ---------------------------------------------------------------------------

  var SVG_FONT = "ui-monospace, Menlo, 'PingFang SC', 'Microsoft YaHei', monospace";

  function svgText(x, y, text, opts) {
    opts = opts || {};
    var attrs = 'x="' + x + '" y="' + y + '" fill="' + (opts.fill || '#e8eefb') + '" font-size="' + (opts.size || 11) + '"';
    if (opts.anchor) attrs += ' text-anchor="' + opts.anchor + '"';
    if (opts.weight) attrs += ' font-weight="' + opts.weight + '"';
    if (opts.rotate) attrs += ' transform="rotate(' + opts.rotate + ' ' + x + ' ' + y + ')"';
    attrs += ' font-family="' + SVG_FONT + '"';
    return '<text ' + attrs + '>' + T.escapeHtml(text) + '</text>';
  }

  function svgBox(x, y, w, h, title, lines, color, fill, opts) {
    opts = opts || {};
    var out = '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + (opts.rx || 10) + '" fill="' + (fill || 'rgba(76,201,240,0.08)') + '" stroke="' + (color || '#4cc9f0') + '" stroke-opacity="' + (opts.opacity || 0.55) + '"' + (opts.dash ? ' stroke-dasharray="' + opts.dash + '"' : '') + '/>';
    if (title) {
      var ty = lines && lines.length ? y + 20 : y + h / 2 + 4;
      out += svgText(x + w / 2, ty, title, { anchor: 'middle', size: opts.titleSize || 12, weight: 600, fill: opts.titleFill || '#e8eefb' });
    }
    if (lines) {
      for (var i = 0; i < lines.length; i++) {
        out += svgText(x + w / 2, y + 36 + i * 13, lines[i], { anchor: 'middle', size: opts.subSize || 9.5, fill: opts.subFill || '#93a4c3' });
      }
    }
    return out;
  }

  function svgDefs(prefix) {
    var colors = { cyan: '#4cc9f0', purple: '#7c5cff', amber: '#ffb703', green: '#3ddc97', red: '#ff6b6b', pink: '#f472b6' };
    var out = '<defs>';
    Object.keys(colors).forEach(function (k) {
      out += '<marker id="' + prefix + '-' + k + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="' + colors[k] + '"/></marker>';
    });
    out += '</defs>';
    return out;
  }

  function svgArrow(x1, y1, x2, y2, colorKey, prefix, opts) {
    opts = opts || {};
    var colors = { cyan: '#4cc9f0', purple: '#7c5cff', amber: '#ffb703', green: '#3ddc97', red: '#ff6b6b', pink: '#f472b6' };
    var color = colors[colorKey] || colors.cyan;
    return '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="' + color + '" stroke-width="' + (opts.width || 1.5) + '"' + (opts.dash ? ' stroke-dasharray="' + opts.dash + '"' : '') + ' marker-end="url(#' + prefix + '-' + colorKey + ')"' + (opts.both ? ' marker-start="url(#' + prefix + '-' + colorKey + ')"' : '') + '/>';
  }

  function svgPolyline(points, colorKey, prefix, opts) {
    opts = opts || {};
    var colors = { cyan: '#4cc9f0', purple: '#7c5cff', amber: '#ffb703', green: '#3ddc97', red: '#ff6b6b', pink: '#f472b6' };
    var color = colors[colorKey] || colors.cyan;
    return '<polyline points="' + points + '" fill="none" stroke="' + color + '" stroke-width="' + (opts.width || 1.5) + '"' + (opts.dash ? ' stroke-dasharray="' + opts.dash + '"' : '') + ' marker-end="url(#' + prefix + '-' + colorKey + ')"' + (opts.both ? ' marker-start="url(#' + prefix + '-' + colorKey + ')"' : '') + '/>';
  }

  // ---------------------------------------------------------------------------
  // SVG 1 — architecture map
  // ---------------------------------------------------------------------------

  function buildArchSvg() {
    var p = 'sl-arch';
    var s = '<svg viewBox="0 0 640 592" width="100%" role="img" aria-label="Saltline 架构地图">' + svgDefs(p);

    // main.tsx
    s += '<rect x="12" y="12" width="420" height="92" rx="12" fill="rgba(76,201,240,0.08)" stroke="#4cc9f0" stroke-opacity="0.6"/>';
    s += svgText(24, 34, 'main.tsx — 后端引导 + 心跳', { size: 13, weight: 700 });
    s += svgBox(24, 46, 126, 52, 'state.ts + 画质', ['?q= ?show= ?shot', 'chooseQuality() · rng'], '#4cc9f0', 'rgba(76,201,240,0.06)', { titleSize: 10.5, subSize: 8.8 });
    s += svgBox(158, 46, 126, 52, '状态 + 动态分辨率', ['refs · events · dynRes', 'applyResolution()'], '#4cc9f0', 'rgba(76,201,240,0.06)', { titleSize: 10.5, subSize: 8.4 });
    s += svgBox(292, 46, 128, 52, 'renderer-mode + 挂载', ['?renderer= → WebGPU/WebGL2', 'mount(App())'], '#4cc9f0', 'rgba(76,201,240,0.06)', { titleSize: 10.5, subSize: 8.3 });

    // App.tsx + scene.tsx
    s += '<rect x="12" y="132" width="420" height="96" rx="12" fill="rgba(124,92,255,0.08)" stroke="#7c5cff" stroke-opacity="0.6"/>';
    s += svgText(24, 154, 'App.tsx + scene.tsx — 根 Scene + 场景树 / UI', { size: 13, weight: 700 });
    s += svgBox(24, 164, 194, 54, 'App.tsx <Scene>', ['<canvas> + 天空 wgsl + <Post />', 'showcase 分支 / <GameScene />'], '#7c5cff', 'rgba(124,92,255,0.06)', { titleSize: 10.5, subSize: 8.5 });
    s += svgBox(226, 164, 194, 54, 'GameSceneView · GameUI → #ui', ['level · port · fx · enemies', 'Hud · Menus · TouchControls'], '#7c5cff', 'rgba(124,92,255,0.06)', { titleSize: 10.5, subSize: 8.5 });

    // runtime.ts
    s += '<rect x="12" y="244" width="420" height="96" rx="12" fill="rgba(255,183,3,0.08)" stroke="#ffb703" stroke-opacity="0.6"/>';
    s += svgText(24, 266, 'runtime.ts — getGame() 单例', { size: 13, weight: 700 });
    s += svgBox(24, 276, 194, 52, 'createGameRuntime()', ['world · physics · player · fx', 'enemies · weapon · audio · hud · flow'], '#ffb703', 'rgba(255,183,3,0.06)', { titleSize: 10.5, subSize: 8.5 });
    s += svgBox(226, 276, 194, 52, 'update(dt) / cameraConfig()', ['guard() 包裹每个子系统', 'frameTick.value++ 驱动相机'], '#ffb703', 'rgba(255,183,3,0.06)', { titleSize: 10.5, subSize: 8.5 });

    // subsystems
    s += '<rect x="12" y="368" width="420" height="84" rx="12" fill="rgba(61,220,151,0.08)" stroke="#3ddc97" stroke-opacity="0.6"/>';
    s += svgText(24, 390, '子系统（src/ 目录）', { size: 13, weight: 700 });
    s += svgBox(24, 396, 126, 52, '世界', ['port/ · physics', 'sky.ts'], '#3ddc97', 'rgba(61,220,151,0.06)', { titleSize: 10.5, subSize: 8.2 });
    s += svgBox(158, 396, 126, 52, '战斗', ['player/ · rifle/', 'enemies/'], '#3ddc97', 'rgba(61,220,151,0.06)', { titleSize: 10.5, subSize: 8.2 });
    s += svgBox(292, 396, 128, 52, '表现', ['effects/ · post/ · audio/', 'ui/ · materials/ · tools/'], '#3ddc97', 'rgba(61,220,151,0.06)', { titleSize: 10.5, subSize: 8.2 });

    // right column
    s += svgBox(456, 132, 172, 84, 'tools/events.ts', ['on / off / emit', 'game:state · enemy:*', 'quality:auto · input:lock'], '#ffb703', 'rgba(255,183,3,0.06)', { titleSize: 11, subSize: 8.5 });
    s += svgBox(456, 244, 172, 96, 'reactive-signals refs', ['模拟写入 → JSX 读取', 'state.ts refs · relayStates', 'enemies.listRef · HUD refs'], '#f472b6', 'rgba(244,114,182,0.06)', { titleSize: 11, subSize: 8.5 });
    s += svgBox(456, 368, 172, 84, 'gfx <canvas>', ['App.tsx <Scene> 的 JSX 树', '订阅 ref → 重绘'], '#7c5cff', 'rgba(124,92,255,0.06)', { titleSize: 11, subSize: 8.5 });
    s += svgBox(456, 480, 172, 84, 'WebGL2 / WebGPU GPU', ['场景 → HDR 后处理', '→ 屏幕'], '#3ddc97', 'rgba(61,220,151,0.06)', { titleSize: 11, subSize: 8.5 });

    // key files
    s += '<rect x="12" y="480" width="420" height="96" rx="12" fill="rgba(147,164,195,0.05)" stroke="#2a3f6b" stroke-opacity="0.8"/>';
    s += svgText(24, 502, '关键文件', { size: 12, weight: 700, fill: '#cfe0fb' });
    var files = [
      ['main.tsx — 引导 / 心跳', 'flow.ts — 状态机 / 波次', 'tools/events.ts — 事件总线'],
      ['App.tsx · scene.tsx — 根 Scene', 'tools/quality.ts — 动态分辨率', 'tools/random.ts — 种子 PRNG'],
      ['runtime.ts — 运行时', 'config.ts — 预设 / 常量', 'showcases/ — 隔离模式'],
    ];
    for (var c = 0; c < 3; c++) {
      for (var r = 0; r < 3; r++) {
        s += svgText(24 + c * 136, 522 + r * 15, files[c][r], { size: 8.5, fill: '#93a4c3' });
      }
    }

    // arrows
    s += svgArrow(222, 104, 222, 128, 'cyan', p);
    s += svgArrow(222, 228, 222, 240, 'cyan', p);
    s += svgArrow(222, 340, 222, 364, 'cyan', p);
    s += svgPolyline('12,80 4,80 4,292 12,292', 'cyan', p, { dash: '5 4' });
    s += svgText(16, 120, '心跳：gameUpdate(dt)', { size: 8.5, fill: '#4cc9f0' });
    s += svgArrow(432, 292, 452, 292, 'pink', p);
    s += svgArrow(432, 260, 456, 200, 'amber', p, { dash: '4 3', both: true });
    s += svgPolyline('432,190 444,190 444,410 456,410', 'purple', p, { dash: '5 4' });
    s += svgArrow(542, 340, 542, 364, 'pink', p);
    s += svgArrow(542, 452, 542, 476, 'green', p);

    s += '</svg>';
    return s;
  }

  // ---------------------------------------------------------------------------
  // SVG 2 — frame loop timeline
  // ---------------------------------------------------------------------------

  function buildLoopSvg() {
    var p = 'sl-loop';
    var s = '<svg viewBox="0 0 640 392" width="100%" role="img" aria-label="Saltline 帧循环时间线">' + svgDefs(p);

    // Row 1
    s += svgBox(14, 14, 142, 72, 'rAF 触发', ['rafSchedule()'], '#4cc9f0', 'rgba(76,201,240,0.08)', { titleSize: 11.5, subSize: 9 });
    s += svgBox(168, 14, 142, 72, 'runFrames 回调', ['dtMs = 帧间隔'], '#4cc9f0', 'rgba(76,201,240,0.08)', { titleSize: 11.5, subSize: 9 });
    s += svgBox(322, 14, 142, 72, 'frameMs', ['now - lastFrameNow'], '#4cc9f0', 'rgba(76,201,240,0.08)', { titleSize: 11.5, subSize: 9 });
    s += svgBox(476, 14, 142, 72, 'dynRes.update', ['动态分辨率'], '#4cc9f0', 'rgba(76,201,240,0.08)', { titleSize: 11.5, subSize: 9 });
    s += svgArrow(156, 50, 168, 50, 'cyan', p);
    s += svgArrow(310, 50, 322, 50, 'cyan', p);
    s += svgArrow(464, 50, 476, 50, 'cyan', p);

    // Row 2
    s += svgBox(14, 112, 142, 72, 'applyResolution()', ['canvas.width/height'], '#ffb703', 'rgba(255,183,3,0.08)', { titleSize: 11.5, subSize: 9 });
    s += svgBox(168, 112, 142, 72, 'dt 钳制', ['min(dtMs/1000, 0.05)', '上限 50ms'], '#ffb703', 'rgba(255,183,3,0.08)', { titleSize: 11.5, subSize: 9 });
    s += svgBox(322, 112, 142, 72, 'time.value += dt', ['响应式时间'], '#ffb703', 'rgba(255,183,3,0.08)', { titleSize: 11.5, subSize: 9 });
    s += svgBox(476, 112, 142, 72, 'gameUpdate(dt)', ['或 showcaseView.update'], '#ffb703', 'rgba(255,183,3,0.08)', { titleSize: 11.5, subSize: 9 });
    s += svgArrow(156, 148, 168, 148, 'amber', p);
    s += svgArrow(310, 148, 322, 148, 'amber', p);
    s += svgArrow(464, 148, 476, 148, 'amber', p);
    s += svgPolyline('547,86 547,100 85,100 85,112', 'amber', p, { dash: '5 4' });

    // Row 3 — runtime.update detail
    s += '<rect x="14" y="208" width="612" height="104" rx="12" fill="rgba(124,92,255,0.06)" stroke="#7c5cff" stroke-opacity="0.5"/>';
    s += svgText(26, 230, 'runtime.update(dt) — 每帧模拟顺序', { size: 12, weight: 700 });
    var steps = [
      ['input.update', ['输入采样']],
      ['game.update', ['状态机 / 波次']],
      ['player · weapon', ['enemies（active）']],
      ['fx · ground', ['level · backdrop']],
      ['audio · hud', ['总是更新']],
      ['input.endFrame', ['帧末清理']],
    ];
    for (var i = 0; i < steps.length; i++) {
      var sx = 26 + i * 98;
      s += svgBox(sx, 242, 90, 56, steps[i][0], steps[i][1], '#7c5cff', 'rgba(124,92,255,0.08)', { titleSize: 9.5, subSize: 8.5 });
      if (i < steps.length - 1) s += svgArrow(sx + 90, 270, sx + 98, 270, 'purple', p);
    }

    // Row 4 — refs → gfx → screen
    s += svgBox(14, 332, 190, 48, 'refs 更新', ['time · relayStates · HUD'], '#f472b6', 'rgba(244,114,182,0.08)', { titleSize: 11, subSize: 8.5 });
    s += svgBox(225, 332, 190, 48, 'gfx 订阅重绘', ['JSX 读取 ref'], '#7c5cff', 'rgba(124,92,255,0.08)', { titleSize: 11, subSize: 8.5 });
    s += svgBox(436, 332, 190, 48, '浏览器合成', ['显示到屏幕'], '#3ddc97', 'rgba(61,220,151,0.08)', { titleSize: 11, subSize: 8.5 });
    s += svgArrow(204, 356, 225, 356, 'pink', p);
    s += svgArrow(415, 356, 436, 356, 'purple', p);
    s += svgArrow(320, 312, 320, 332, 'purple', p);

    s += '</svg>';
    return s;
  }

  // ---------------------------------------------------------------------------
  // SVG 3 — dynamic resolution thresholds
  // ---------------------------------------------------------------------------

  function buildDynSvg() {
    var p = 'sl-dyn';
    var s = '<svg viewBox="0 0 640 392" width="100%" role="img" aria-label="动态分辨率阈值与降档状态机">' + svgDefs(p);

    s += svgText(16, 24, '动态分辨率决策（createDynamicResolution）', { size: 13, weight: 700 });

    // Zones
    s += '<rect x="40" y="64" width="195" height="48" rx="6" fill="rgba(61,220,151,0.14)" stroke="#3ddc97" stroke-opacity="0.6"/>';
    s += '<rect x="235" y="64" width="46" height="48" rx="4" fill="rgba(255,183,3,0.16)" stroke="#ffb703" stroke-opacity="0.7"/>';
    s += '<rect x="281" y="64" width="319" height="48" rx="6" fill="rgba(255,107,107,0.12)" stroke="#ff6b6b" stroke-opacity="0.55"/>';
    s += svgText(137, 84, 'avg < 17.4ms', { anchor: 'middle', size: 11, fill: '#3ddc97', weight: 600 });
    s += svgText(137, 100, '升档 +0.1', { anchor: 'middle', size: 9.5, fill: '#93a4c3' });
    s += svgText(258, 84, '17.4–21.5', { anchor: 'middle', size: 8, fill: '#ffb703', weight: 600 });
    s += svgText(258, 100, '滞回', { anchor: 'middle', size: 9, fill: '#93a4c3' });
    s += svgText(440, 84, 'avg > 21.5ms', { anchor: 'middle', size: 11, fill: '#ff6b6b', weight: 600 });
    s += svgText(440, 100, '降档', { anchor: 'middle', size: 9.5, fill: '#93a4c3' });

    // Axis
    s += '<line x1="40" y1="112" x2="600" y2="112" stroke="#93a4c3" stroke-opacity="0.5" stroke-width="1.5"/>';
    var ticks = [[40, '0'], [235, '17.4'], [281, '21.5'], [331, '26'], [376, '30'], [544, '45'], [600, '50']];
    for (var i = 0; i < ticks.length; i++) {
      s += '<line x1="' + ticks[i][0] + '" y1="112" x2="' + ticks[i][0] + '" y2="118" stroke="#93a4c3" stroke-opacity="0.6"/>';
      s += svgText(ticks[i][0], 130, ticks[i][1], { anchor: 'middle', size: 8.5, fill: '#93a4c3' });
    }
    s += svgText(320, 146, '平均帧时间 avg（ms）', { anchor: 'middle', size: 9.5, fill: '#6b7c9c' });

    // Rule cards
    s += svgBox(14, 158, 196, 84, '降档（avg > 21.5）', ['avg > 45 → scale = 0.6', 'avg > 30 → scale -= 0.2', '否则 scale -= 0.1', 'upDelay = min(60, upDelay × 2)'], '#ff6b6b', 'rgba(255,107,107,0.06)', { titleSize: 10.5, subSize: 8.5 });
    s += svgBox(222, 158, 196, 84, '滞回带（17.4–21.5）', ['保持 scale 不变', '避免在 60fps 附近抖动', '60Hz = 16.67ms', '17.4ms ≈ 57.5fps · 21.5ms ≈ 46.5fps'], '#ffb703', 'rgba(255,183,3,0.06)', { titleSize: 10.5, subSize: 8.5 });
    s += svgBox(430, 158, 196, 84, '升档（avg < 17.4）', ['需 upWait ≤ 0', 'scale += 0.1（上限 1.0）', 'upWait = 2s', 'scale = 1 时 upDelay = 4'], '#3ddc97', 'rgba(61,220,151,0.06)', { titleSize: 10.5, subSize: 8.5 });

    // Floor / quality drop chain
    s += '<rect x="14" y="252" width="612" height="124" rx="12" fill="rgba(124,92,255,0.06)" stroke="#7c5cff" stroke-opacity="0.5"/>';
    s += svgText(26, 274, '触底与画质降档', { size: 12, weight: 700 });
    s += svgBox(26, 288, 132, 72, '采样窗口', ['settle 3.5s（初始）', 'n ≥ 45 或 acc ≥ 900ms', 'avg = acc / n'], '#7c5cff', 'rgba(124,92,255,0.08)', { titleSize: 10.5, subSize: 8.2 });
    s += svgBox(170, 288, 132, 72, 'scale ≤ 0.6', ['且 avg > 26', 'floorHits++'], '#ff6b6b', 'rgba(255,107,107,0.08)', { titleSize: 10.5, subSize: 8.2 });
    s += svgBox(314, 288, 132, 72, 'floorHits ≥ 2', ['且有下一档预设', 'ultra→high→medium→low'], '#ffb703', 'rgba(255,183,3,0.08)', { titleSize: 10.5, subSize: 8.2 });
    s += svgBox(458, 288, 156, 72, '画质降档', ['scale = 0.8', 'settle = 2s', 'upDelay = 4'], '#3ddc97', 'rgba(61,220,151,0.08)', { titleSize: 10.5, subSize: 8.2 });
    s += svgArrow(158, 324, 170, 324, 'purple', p);
    s += svgArrow(302, 324, 314, 324, 'purple', p);
    s += svgArrow(446, 324, 458, 324, 'purple', p);
    s += svgText(320, 372, '每次 scale 变化后 settle = 1s；dtMs > 1500 的帧（切后台）直接忽略。', { anchor: 'middle', size: 8.5, fill: '#93a4c3' });

    s += '</svg>';
    return s;
  }

  // ---------------------------------------------------------------------------
  // HTML builders
  // ---------------------------------------------------------------------------

  function qualityTableHtml() {
    var rows = QUALITY_ROWS.map(function (p) {
      return (
        '<tr data-preset="' + p.name + '">' +
        '<td><code>' + p.name + '</code></td>' +
        '<td class="num">' + T.fmt(p.scale, 2) + '</td>' +
        '<td class="num">' + p.msaa + '</td>' +
        '<td class="num">' + p.shadow + '</td>' +
        '<td class="num">' + p.tex + '</td>' +
        '<td class="num">' + p.volSteps + '</td>' +
        '<td class="num">' + (p.ao ? '✓' : '—') + '</td>' +
        '<td class="num">' + T.fmt(p.planar, 1) + '</td>' +
        '<td class="num">' + (p.bloom ? '✓' : '—') + '</td>' +
        '<td class="num">' + (p.motionBlur ? '✓' : '—') + '</td>' +
        '<td class="num">' + T.fmt(p.rain, 1) + '</td>' +
        '<td class="num">' + p.budget + '</td>' +
        '</tr>'
      );
    }).join('');
    return (
      '<div class="sl-table-wrap"><table class="sl-table" id="sl-q-table">' +
      '<thead><tr><th>预设</th><th>scale</th><th>msaa</th><th>shadow</th><th>tex</th><th>volSteps</th><th>ao</th><th>planar</th><th>bloom</th><th>motionBlur</th><th>rain</th><th>PIXEL_BUDGET</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>'
    );
  }

  function urlParamsTableHtml() {
    var rows = URL_PARAM_ROWS.map(function (r) {
      return '<tr><td><code>' + T.escapeHtml(r[0]) + '</code></td><td>' + T.escapeHtml(r[1]) + '</td><td class="num">' + T.escapeHtml(r[2]) + '</td></tr>';
    }).join('');
    return (
      '<div class="sl-table-wrap"><table class="sl-table" id="sl-url-table">' +
      '<thead><tr><th>参数</th><th>作用</th><th>源码位置</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div>'
    );
  }

  function showcaseCardsHtml() {
    return '<div class="grid-2">' + SHOWCASE_CARDS.map(function (c) {
      return '<div class="card"><div class="card-tag">?show=' + c.name + '</div><h4>' + c.name + '</h4><p>' + c.desc + '</p></div>';
    }).join('') + '</div>';
  }

  // ---------------------------------------------------------------------------
  // Demo initializers
  // ---------------------------------------------------------------------------

  function initArchMap(root) {
    var mapEl = root.querySelector('#sl-arch-map');
    var detailEl = root.querySelector('#sl-arch-detail');
    if (!mapEl || !detailEl) return;
    var activeId = ARCH_NODES[0].id;

    function renderDetail(id) {
      var node = null;
      for (var i = 0; i < ARCH_NODES.length; i++) {
        if (ARCH_NODES[i].id === id) node = ARCH_NODES[i];
      }
      if (!node) return;
      detailEl.innerHTML =
        '<h4>' + T.escapeHtml(node.title) + ' <span class="pill">' + T.escapeHtml(node.sub) + '</span></h4>' +
        '<p>' + node.body + '</p>' +
        '<div class="src-ref">' + T.escapeHtml(node.file) + '</div>' +
        T.code(node.code, { file: node.file, lines: node.lines, title: '节选' });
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
      var btn = e.target.closest ? e.target.closest('.arch-node') : null;
      if (!btn) return;
      activeId = btn.getAttribute('data-node');
      renderMap();
      renderDetail(activeId);
    });
    renderMap();
    renderDetail(activeId);
  }

  function initDtDemo(root) {
    var canvas = root.querySelector('#sl-dt-canvas');
    var controlsEl = root.querySelector('#sl-dt-controls');
    var readoutEl = root.querySelector('#sl-dt-readout');
    var capEl = root.querySelector('#sl-dt-cap');
    if (!canvas || !controlsEl) return;

    var state = {
      rawMs: 16.7,
      clamp: true,
      hitch: 0,
      history: [],
      simTime: 0,
      wallTime: 0,
      frames: 0,
    };
    var MAX_HISTORY = 120;
    var Y_MAX = 200;

    function reset() {
      state.history.length = 0;
      state.simTime = 0;
      state.wallTime = 0;
      state.frames = 0;
      state.hitch = 0;
    }

    function updateReadout() {
      if (!readoutEl) return;
      var last = state.history.length ? state.history[state.history.length - 1] : { raw: 0, dt: 0 };
      var ratio = state.wallTime > 0 ? state.simTime / state.wallTime : 1;
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">原始帧间隔</span><span class="v">' + T.fmt(last.raw, 1) + ' ms</span></span>' +
        '<span class="kv"><span class="k">实际 dt</span><span class="v ' + (last.dt > 50.01 ? 'bad' : 'good') + '">' + T.fmt(last.dt, 1) + ' ms</span></span>' +
        '<span class="kv"><span class="k">模拟时间</span><span class="v">' + T.fmt(state.simTime, 2) + ' s</span></span>' +
        '<span class="kv"><span class="k">真实时间</span><span class="v">' + T.fmt(state.wallTime, 2) + ' s</span></span>' +
        '<span class="kv"><span class="k">模拟 / 真实</span><span class="v ' + (ratio < 0.98 ? 'warn' : 'good') + '">' + T.fmt(ratio, 2) + '</span></span>' +
        '<span class="kv"><span class="k">帧数</span><span class="v">' + state.frames + '</span></span>';
    }

    T.canvas2d(canvas, function (ctx, w, h) {
      if (w < 10 || h < 10) return;
      // One simulated frame per animation frame.
      var raw = state.rawMs + (state.hitch > 0 ? state.hitch : 0);
      state.hitch = 0;
      var dtMs = state.clamp ? Math.min(raw, 50) : raw;
      state.simTime += dtMs / 1000;
      state.wallTime += raw / 1000;
      state.frames++;
      state.history.push({ raw: raw, dt: dtMs });
      if (state.history.length > MAX_HISTORY) state.history.shift();

      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var padL = 44, padR = 12, padT = 26, padB = 26;
      var plotW = Math.max(10, w - padL - padR);
      var plotH = Math.max(10, h - padT - padB);
      var baseY = padT + plotH;

      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      for (var g = 0; g <= Y_MAX; g += 50) {
        var gy = baseY - (g / Y_MAX) * plotH;
        ctx.strokeStyle = 'rgba(147,164,195,0.12)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, gy + 0.5);
        ctx.lineTo(padL + plotW, gy + 0.5);
        ctx.stroke();
        ctx.fillStyle = '#6b7c9c';
        ctx.fillText(String(g), padL - 6, gy);
      }

      // 50ms cap line.
      var capY = baseY - (50 / Y_MAX) * plotH;
      ctx.strokeStyle = 'rgba(255,183,3,0.75)';
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(padL, capY);
      ctx.lineTo(padL + plotW, capY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffb703';
      ctx.fillText('50ms 上限', padL + 6, capY - 8);

      // Legend.
      ctx.fillStyle = '#ff6b6b';
      ctx.fillRect(padL, 8, 10, 8);
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('原始帧间隔', padL + 14, 12);
      ctx.fillStyle = '#4cc9f0';
      ctx.fillRect(padL + 92, 8, 10, 8);
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('实际 dt', padL + 106, 12);

      // Bars.
      var n = state.history.length;
      var slot = plotW / MAX_HISTORY;
      var barW = Math.max(1, slot - 1);
      for (var i = 0; i < n; i++) {
        var item = state.history[i];
        var x = padL + i * slot;
        var rawH = Math.min(1, item.raw / Y_MAX) * plotH;
        var dtH = Math.min(1, item.dt / Y_MAX) * plotH;
        ctx.fillStyle = 'rgba(255,107,107,0.55)';
        ctx.fillRect(x, baseY - rawH, barW, rawH);
        ctx.fillStyle = 'rgba(76,201,240,0.9)';
        ctx.fillRect(x, baseY - dtH, barW, dtH);
        if (item.raw > Y_MAX) {
          ctx.fillStyle = '#ff6b6b';
          ctx.beginPath();
          ctx.moveTo(x + barW / 2, padT - 2);
          ctx.lineTo(x + barW / 2 - 3, padT + 5);
          ctx.lineTo(x + barW / 2 + 3, padT + 5);
          ctx.closePath();
          ctx.fill();
        }
      }

      var last = state.history[n - 1];
      if (last && last.raw > Y_MAX) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ff6b6b';
        ctx.fillText(T.fmt(last.raw, 0) + 'ms → 钳制到 ' + T.fmt(last.dt, 0) + 'ms', padL + plotW, padT + 12);
      }

      ctx.textAlign = 'center';
      ctx.fillStyle = '#6b7c9c';
      ctx.fillText('最近 ' + MAX_HISTORY + ' 帧', padL + plotW / 2, h - 8);

      if (capEl) capEl.textContent = state.clamp ? 'clamp = 0.05s' : 'clamp = off';
      if (state.frames % 3 === 0) updateReadout();
    }, { animate: true });

    T.controls(controlsEl, [
      {
        type: 'slider', name: 'rawMs', label: '原始帧间隔', min: 8, max: 120, step: 0.5, value: state.rawMs,
        format: function (v) { return T.fmt(v, 1) + ' ms'; },
        onInput: function (v) { state.rawMs = v; },
      },
      {
        type: 'toggle', name: 'clamp', label: '启用 50ms 钳制', value: state.clamp,
        onInput: function (v) { state.clamp = v; },
      },
      {
        type: 'button', name: 'hitch', label: '注入 1500ms 卡顿',
        onClick: function () { state.hitch = 1500; },
      },
      {
        type: 'button', name: 'reset', label: '重置',
        onClick: function () { reset(); },
      },
    ]);
    updateReadout();
  }

  function initDynResDemo(root) {
    var canvas = root.querySelector('#sl-dyn-canvas');
    var controlsEl = root.querySelector('#sl-dyn-controls');
    var readoutEl = root.querySelector('#sl-dyn-readout');
    if (!canvas || !controlsEl) return;

    var MAX_HISTORY = 240;
    var Y_MAX = 70;
    var state = {
      baseMs: 28,
      quality: 'high',
      enabled: true,
      scale: 1,
      acc: 0,
      n: 0,
      settle: 3.5,
      upWait: 4,
      upDelay: 4,
      floorHits: 0,
      history: [],
      simTime: 0,
      frames: 0,
      drops: 0,
      lastAvg: 0,
      lastEvent: '等待采样窗口…',
      hitch: 0,
    };
    var controls = null;

    function reset() {
      state.baseMs = 28;
      state.quality = 'high';
      state.enabled = true;
      state.scale = 1;
      state.acc = 0;
      state.n = 0;
      state.settle = 3.5;
      state.upWait = 4;
      state.upDelay = 4;
      state.floorHits = 0;
      state.history.length = 0;
      state.simTime = 0;
      state.frames = 0;
      state.drops = 0;
      state.lastAvg = 0;
      state.hitch = 0;
      if (controls) {
        controls.set('baseMs', state.baseMs);
        controls.set('quality', state.quality);
        controls.set('enabled', state.enabled);
      }
      state.lastEvent = '等待采样窗口…';
    }

    // Mirror of createDynamicResolution().update() in src/tools/quality.ts.
    function dynUpdate(dtMs) {
      if (!state.enabled || dtMs > 1500) return false;
      state.settle -= dtMs / 1000;
      state.upWait -= dtMs / 1000;
      if (state.settle > 0) {
        state.acc = 0;
        state.n = 0;
        return false;
      }
      state.acc += dtMs;
      state.n++;
      if (state.n < 45 && state.acc < 900) return false;
      var avg = state.acc / state.n;
      state.acc = 0;
      state.n = 0;
      state.lastAvg = avg;
      var x = state.scale;
      if (avg > 21.5 && x > 0.6) {
        x = avg > 45 ? 0.6 : Math.max(0.6, x - (avg > 30 ? 0.2 : 0.1));
        state.upDelay = Math.min(60, state.upDelay * 2);
        state.upWait = state.upDelay;
        state.lastEvent = 'avg ' + T.fmt(avg, 1) + 'ms > 21.5 → 降 scale';
      } else if (avg < 17.4 && x < 1 && state.upWait <= 0) {
        x = Math.min(1, x + 0.1);
        state.upWait = 2;
        state.lastEvent = 'avg ' + T.fmt(avg, 1) + 'ms < 17.4 → 升 scale';
      } else if (avg < 17.4 && x >= 1) {
        state.upDelay = 4;
      }
      x = Math.round(x * 10) / 10;
      if (x <= 0.6 && avg > 26) {
        state.floorHits++;
        var next = ({ ultra: 'high', high: 'medium', medium: 'low' })[state.quality];
        if (state.floorHits >= 2 && next) {
          state.floorHits = 0;
          state.scale = 0.8;
          state.settle = 2;
          state.upDelay = 4;
          state.drops++;
          state.quality = next;
          state.baseMs = Math.max(8, state.baseMs * 0.72);
          state.lastEvent = '连续 2 次触底 → 画质降到 ' + next;
          if (controls) {
            controls.set('baseMs', state.baseMs);
            controls.set('quality', next);
          }
          return true;
        }
      } else {
        state.floorHits = 0;
      }
      if (x !== state.scale) {
        state.scale = x;
        state.settle = 1;
        return true;
      }
      return false;
    }

    function updateReadout() {
      if (!readoutEl) return;
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">scale</span><span class="v ' + (state.scale < 1 ? 'warn' : 'good') + '">' + T.fmt(state.scale, 1) + '</span></span>' +
        '<span class="kv"><span class="k">avg</span><span class="v">' + T.fmt(state.lastAvg, 1) + ' ms</span></span>' +
        '<span class="kv"><span class="k">settle</span><span class="v">' + T.fmt(Math.max(0, state.settle), 2) + ' s</span></span>' +
        '<span class="kv"><span class="k">upWait</span><span class="v">' + T.fmt(Math.max(0, state.upWait), 2) + ' s</span></span>' +
        '<span class="kv"><span class="k">upDelay</span><span class="v">' + T.fmt(state.upDelay, 1) + ' s</span></span>' +
        '<span class="kv"><span class="k">floorHits</span><span class="v">' + state.floorHits + '</span></span>' +
        '<span class="kv"><span class="k">画质</span><span class="v">' + state.quality + '</span></span>' +
        '<span class="kv"><span class="k">降档次数</span><span class="v">' + state.drops + '</span></span>' +
        '<span class="kv"><span class="k">帧数</span><span class="v">' + state.frames + '</span></span>' +
        '<span class="kv"><span class="k">事件</span><span class="v">' + T.escapeHtml(state.lastEvent) + '</span></span>';
    }

    T.canvas2d(canvas, function (ctx, w, h) {
      if (w < 10 || h < 10) return;
      var raw = state.baseMs + (state.hitch > 0 ? state.hitch : 0);
      state.hitch = 0;
      state.simTime += raw / 1000;
      state.frames++;
      var dropped = dynUpdate(raw);
      state.history.push({ frameMs: raw, scale: state.scale, avg: state.lastAvg, drop: dropped });
      if (state.history.length > MAX_HISTORY) state.history.shift();

      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var padL = 44, padR = 44, padT = 26, padB = 26;
      var plotW = Math.max(10, w - padL - padR);
      var plotH = Math.max(10, h - padT - padB);
      var baseY = padT + plotH;
      var scaleTop = padT + plotH * 0.66;

      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      for (var g = 0; g <= Y_MAX; g += 10) {
        var gy = baseY - (g / Y_MAX) * plotH;
        ctx.strokeStyle = 'rgba(147,164,195,0.10)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, gy + 0.5);
        ctx.lineTo(padL + plotW, gy + 0.5);
        ctx.stroke();
        ctx.fillStyle = '#6b7c9c';
        ctx.fillText(String(g), padL - 6, gy);
      }

      // Scale band background.
      ctx.fillStyle = 'rgba(76,201,240,0.04)';
      ctx.fillRect(padL, scaleTop, plotW, baseY - scaleTop);

      function hline(ms, color, label, dash, below) {
        var y = baseY - (ms / Y_MAX) * plotH;
        ctx.strokeStyle = color;
        ctx.setLineDash(dash || []);
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.textAlign = 'left';
        ctx.fillStyle = color;
        ctx.fillText(label, padL + 4, below ? y + 10 : y - 7);
      }
      hline(17.4, 'rgba(61,220,151,0.75)', '17.4 升档', [4, 3], true);
      hline(21.5, 'rgba(255,183,3,0.8)', '21.5 降档', [4, 3]);
      hline(26, 'rgba(255,107,107,0.55)', '26 触底', [2, 3]);
      hline(45, 'rgba(255,107,107,0.8)', '45 直接 0.6', [6, 3]);

      function scaleY(v) {
        return baseY - ((v - 0.6) / 0.4) * (baseY - scaleTop);
      }

      // Right axis (scale 0.6..1.0).
      ctx.textAlign = 'left';
      ctx.fillStyle = '#4cc9f0';
      ctx.fillText('0.6', padL + plotW + 6, baseY);
      ctx.fillText('0.8', padL + plotW + 6, scaleY(0.8));
      ctx.fillText('1.0', padL + plotW + 6, scaleTop);

      // Frame time line.
      var n = state.history.length;
      var slot = plotW / MAX_HISTORY;
      ctx.lineWidth = 1.5;
      for (var i = 1; i < n; i++) {
        var a = state.history[i - 1];
        var b = state.history[i];
        var x1 = padL + (i - 1) * slot;
        var x2 = padL + i * slot;
        var y1 = baseY - (Math.min(a.frameMs, Y_MAX) / Y_MAX) * plotH;
        var y2 = baseY - (Math.min(b.frameMs, Y_MAX) / Y_MAX) * plotH;
        ctx.strokeStyle = b.frameMs > 21.5 ? '#ff6b6b' : (b.frameMs < 17.4 ? '#3ddc97' : '#ffb703');
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }

      // Scale step line.
      ctx.strokeStyle = '#4cc9f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (var j = 0; j < n; j++) {
        var item = state.history[j];
        var sx = padL + j * slot;
        var sy = scaleY(item.scale);
        if (j === 0) {
          ctx.moveTo(sx, sy);
        } else {
          var prev = state.history[j - 1];
          ctx.lineTo(sx, scaleY(prev.scale));
          ctx.lineTo(sx, sy);
        }
      }
      ctx.stroke();

      // Quality drop markers.
      for (var k = 0; k < n; k++) {
        if (state.history[k].drop) {
          var dx = padL + k * slot;
          ctx.strokeStyle = 'rgba(124,92,255,0.8)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(dx, padT);
          ctx.lineTo(dx, baseY);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#c9b8ff';
          ctx.textAlign = 'left';
          ctx.fillText('降档', dx + 3, padT + 10);
        }
      }

      // Legend.
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ff6b6b';
      ctx.fillRect(padL, 8, 10, 8);
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('帧时间 ms', padL + 14, 12);
      ctx.fillStyle = '#4cc9f0';
      ctx.fillRect(padL + 86, 8, 10, 8);
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('scale', padL + 100, 12);

      if (state.frames % 3 === 0) updateReadout();
    }, { animate: true });

    controls = T.controls(controlsEl, [
      {
        type: 'slider', name: 'baseMs', label: '基础帧时间', min: 8, max: 60, step: 0.5, value: state.baseMs,
        format: function (v) { return T.fmt(v, 1) + ' ms'; },
        onInput: function (v) { state.baseMs = v; },
      },
      {
        type: 'select', name: 'quality', label: '画质预设', value: state.quality,
        options: [
          { value: 'ultra', label: 'ultra' },
          { value: 'high', label: 'high' },
          { value: 'medium', label: 'medium' },
          { value: 'low', label: 'low' },
        ],
        onInput: function (v) { state.quality = v; state.floorHits = 0; state.lastEvent = '手动切换画质到 ' + v; },
      },
      {
        type: 'toggle', name: 'enabled', label: '启用动态分辨率', value: state.enabled,
        onInput: function (v) { state.enabled = v; state.lastEvent = v ? '已启用' : '已关闭（scale 保持不变）'; },
      },
      {
        type: 'button', name: 'hitch200', label: '注入 200ms 卡顿',
        onClick: function () { state.hitch = 200; },
      },
      {
        type: 'button', name: 'hitch2000', label: '切后台 2s（忽略）',
        onClick: function () { state.hitch = 2000; },
      },
      {
        type: 'button', name: 'reset', label: '重置',
        onClick: function () { reset(); },
      },
    ]);
    updateReadout();
  }

  function initQualityDemo(root) {
    var canvas = root.querySelector('#sl-q-canvas');
    var controlsEl = root.querySelector('#sl-q-controls');
    var readoutEl = root.querySelector('#sl-q-readout');
    var capEl = root.querySelector('#sl-q-cap');
    if (!canvas || !controlsEl) return;

    var state = { preset: 'high', cssW: 1440, cssH: 900, dpr: 2 };
    var presetMap = {};
    QUALITY_ROWS.forEach(function (p) { presetMap[p.name] = p; });

    function compute() {
      var p = presetMap[state.preset];
      var dpr = state.dpr;
      var fullW = state.cssW * dpr;
      var fullH = state.cssH * dpr;
      var baseScale = p.scale;
      var pixels = fullW * fullH * baseScale * baseScale;
      var budget = PIXEL_BUDGET[p.name] || 23e5;
      var finalScale = baseScale;
      var clamped = false;
      if (pixels > budget) {
        finalScale = baseScale * Math.sqrt(budget / pixels);
        clamped = true;
      }
      var bw = Math.max(16, Math.round(fullW * finalScale));
      var bh = Math.max(16, Math.round(fullH * finalScale));
      return {
        p: p, dpr: dpr, fullW: fullW, fullH: fullH, baseScale: baseScale,
        pixels: pixels, budget: budget, finalScale: finalScale, clamped: clamped,
        bw: bw, bh: bh, effPixels: bw * bh,
      };
    }

    function updateReadout() {
      if (!readoutEl) return;
      var r = compute();
      var upscale = r.bw > 0 ? 1 / r.finalScale : 1;
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">预设</span><span class="v">' + r.p.name + '</span></span>' +
        '<span class="kv"><span class="k">scale</span><span class="v">' + T.fmt(r.p.scale, 2) + '</span></span>' +
        '<span class="kv"><span class="k">预算</span><span class="v">' + T.fmt(r.budget / 1e6, 2) + ' M px</span></span>' +
        '<span class="kv"><span class="k">钳制前像素</span><span class="v">' + T.fmt(r.pixels / 1e6, 2) + ' M</span></span>' +
        '<span class="kv"><span class="k">最终 scale</span><span class="v ' + (r.clamped ? 'warn' : 'good') + '">' + T.fmt(r.finalScale, 3) + '</span></span>' +
        '<span class="kv"><span class="k">渲染缓冲</span><span class="v">' + r.bw + ' × ' + r.bh + '</span></span>' +
        '<span class="kv"><span class="k">有效像素</span><span class="v">' + T.fmt(r.effPixels / 1e6, 2) + ' M</span></span>' +
        '<span class="kv"><span class="k">CSS 上采样</span><span class="v">' + T.fmt(upscale, 2) + '×</span></span>' +
        '<span class="kv"><span class="k">msaa</span><span class="v">' + r.p.msaa + '</span></span>' +
        '<span class="kv"><span class="k">shadow</span><span class="v">' + r.p.shadow + '</span></span>' +
        '<span class="kv"><span class="k">tex</span><span class="v">' + r.p.tex + '</span></span>' +
        '<span class="kv"><span class="k">volSteps</span><span class="v">' + r.p.volSteps + '</span></span>' +
        '<span class="kv"><span class="k">ao / planar</span><span class="v">' + (r.p.ao ? 'on' : 'off') + ' / ' + T.fmt(r.p.planar, 1) + '</span></span>' +
        '<span class="kv"><span class="k">bloom / mb</span><span class="v">' + (r.p.bloom ? 'on' : 'off') + ' / ' + (r.p.motionBlur ? 'on' : 'off') + '</span></span>' +
        '<span class="kv"><span class="k">rain</span><span class="v">' + T.fmt(r.p.rain, 1) + '</span></span>';
    }

    function highlightRow() {
      var rows = root.querySelectorAll('#sl-q-table tr[data-preset]');
      for (var i = 0; i < rows.length; i++) {
        rows[i].classList.toggle('active', rows[i].getAttribute('data-preset') === state.preset);
      }
    }

    var view = T.canvas2d(canvas, function (ctx, w, h) {
      if (w < 10 || h < 10) return;
      var r = compute();
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var pad = 14;
      var leftW = Math.max(120, w * 0.62);
      var rightX = pad + leftW + 12;
      var rightW = Math.max(60, w - rightX - pad);
      var top = pad + 18;
      var bottom = h - pad - 22;
      var areaH = Math.max(40, bottom - top);

      var aspect = state.cssW / state.cssH;
      var fitW = leftW - 16;
      var fitH = areaH - 16;
      var rectW = fitW;
      var rectH = rectW / aspect;
      if (rectH > fitH) {
        rectH = fitH;
        rectW = rectH * aspect;
      }
      var ox = pad + 8 + (fitW - rectW) / 2;
      var oy = top + 8 + (fitH - rectH) / 2;

      // Outer = CSS * dpr (full resolution).
      ctx.fillStyle = 'rgba(147,164,195,0.06)';
      ctx.fillRect(ox, oy, rectW, rectH);
      ctx.strokeStyle = 'rgba(147,164,195,0.45)';
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1;
      ctx.strokeRect(ox + 0.5, oy + 0.5, rectW - 1, rectH - 1);
      ctx.setLineDash([]);

      // Inner = actual backing store.
      var innerW = rectW * (r.bw / r.fullW);
      var innerH = rectH * (r.bh / r.fullH);
      var ix = ox + (rectW - innerW) / 2;
      var iy = oy + (rectH - innerH) / 2;
      ctx.fillStyle = 'rgba(76,201,240,0.16)';
      ctx.fillRect(ix, iy, innerW, innerH);
      ctx.strokeStyle = '#4cc9f0';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(ix + 0.5, iy + 0.5, innerW - 1, innerH - 1);

      // Pixel grid hint inside the inner rect.
      ctx.strokeStyle = 'rgba(76,201,240,0.18)';
      ctx.lineWidth = 1;
      var step = Math.max(8, innerW / 16);
      for (var gx = ix + step; gx < ix + innerW; gx += step) {
        ctx.beginPath();
        ctx.moveTo(gx, iy);
        ctx.lineTo(gx, iy + innerH);
        ctx.stroke();
      }
      for (var gy = iy + step; gy < iy + innerH; gy += step) {
        ctx.beginPath();
        ctx.moveTo(ix, gy);
        ctx.lineTo(ix + innerW, gy);
        ctx.stroke();
      }

      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('CSS × dpr: ' + r.fullW + ' × ' + r.fullH, pad, 12);
      ctx.fillStyle = '#4cc9f0';
      ctx.fillText('缓冲: ' + r.bw + ' × ' + r.bh, pad, h - 10);

      // Right panel: budget bar.
      ctx.fillStyle = 'rgba(76,201,240,0.05)';
      ctx.fillRect(rightX, top, rightW, areaH);
      ctx.strokeStyle = 'rgba(76,201,240,0.22)';
      ctx.strokeRect(rightX + 0.5, top + 0.5, rightW - 1, areaH - 1);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('像素预算', rightX + rightW / 2, top + 14);

      var barW = Math.max(14, rightW * 0.34);
      var barX = rightX + (rightW - barW) / 2;
      var barTop = top + 30;
      var barH = Math.max(30, areaH - 62);
      var barBottom = barTop + barH;
      ctx.fillStyle = 'rgba(147,164,195,0.12)';
      ctx.fillRect(barX, barTop, barW, barH);

      var ratio = r.effPixels / r.budget;
      var fillH = Math.min(1, ratio) * barH;
      ctx.fillStyle = r.clamped ? '#ffb703' : '#3ddc97';
      ctx.fillRect(barX, barBottom - fillH, barW, fillH);

      ctx.strokeStyle = '#ff6b6b';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(barX - 6, barTop);
      ctx.lineTo(barX + barW + 6, barTop);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ff6b6b';
      ctx.textAlign = 'left';
      ctx.fillText('100%', barX + barW + 8, barTop);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#e8eefb';
      ctx.fillText(T.fmt(r.effPixels / 1e6, 2) + 'M', rightX + rightW / 2, barBottom + 14);
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('预算 ' + T.fmt(r.budget / 1e6, 2) + 'M', rightX + rightW / 2, barBottom + 28);

      if (capEl) {
        capEl.textContent = r.clamped
          ? '预算钳制 ×' + T.fmt(r.finalScale / r.baseScale, 2)
          : '未触发预算钳制';
      }
    }, { animate: false });

    T.controls(controlsEl, [
      {
        type: 'select', name: 'preset', label: '画质预设', value: state.preset,
        options: QUALITY_ROWS.map(function (p) { return { value: p.name, label: p.name }; }),
        onInput: function (v) { state.preset = v; highlightRow(); view.redraw(); updateReadout(); },
      },
      {
        type: 'slider', name: 'cssW', label: '视口宽度', min: 640, max: 2560, step: 10, value: state.cssW,
        format: function (v) { return v + ' px'; },
        onInput: function (v) { state.cssW = v; view.redraw(); updateReadout(); },
      },
      {
        type: 'slider', name: 'cssH', label: '视口高度', min: 360, max: 1440, step: 10, value: state.cssH,
        format: function (v) { return v + ' px'; },
        onInput: function (v) { state.cssH = v; view.redraw(); updateReadout(); },
      },
      {
        type: 'slider', name: 'dpr', label: '设备像素比 dpr', min: 1, max: 2, step: 0.5, value: state.dpr,
        format: function (v) { return T.fmt(v, 1); },
        onInput: function (v) { state.dpr = v; view.redraw(); updateReadout(); },
      },
    ]);
    highlightRow();
    updateReadout();
  }

  function initUrlDemo(root) {
    var queryEl = root.querySelector('#sl-url-query');
    var detailEl = root.querySelector('#sl-url-detail');
    var controlsEl = root.querySelector('#sl-url-controls');
    var readoutEl = root.querySelector('#sl-url-readout');
    if (!queryEl || !controlsEl) return;

    var state = {
      q: '', show: '', shot: false, bench: false, autostart: false, seed: '4207',
      cam: false, fov: 74, exposure: 1, noaudio: false, noweapon: false,
      post0: false, dynres0: false, ao0: false, vol0: false, bloom0: false, mb1: false,
      renderer: '',
    };

    var PARAM_DESC = {
      q: '显式画质预设，优先于自动检测',
      show: '隔离 showcase 模式，替换 GameScene',
      shot: '测试模式：画质 test、关闭动态分辨率、fast 曝光',
      bench: '基准模式：强制 noaudio + autostart',
      autostart: '跳过标题画面直接开始',
      seed: '主 RNG 种子（默认 4207）',
      cam: '相机位置/注视点覆盖',
      fov: '垂直 FOV 覆盖（度）',
      exposure: '曝光覆盖',
      noaudio: '静音',
      noweapon: '隐藏武器视图模型',
      post: 'post=0 关闭后处理链（保留平面反射与阴影）',
      dynres: 'dynres=0 关闭动态分辨率',
      ao: 'ao=0 关闭 AO',
      vol: 'vol=0 关闭体积光',
      bloom: 'bloom=0 关闭 Bloom',
      mb: 'mb=1 强制运动模糊',
      renderer: '渲染后端（webgpu 不可用时回退 WebGL2；持久化到 localStorage）',
    };

    function activeParams() {
      var list = [];
      if (state.q) list.push(['q', state.q]);
      if (state.show) list.push(['show', state.show]);
      if (state.shot) list.push(['shot', '']);
      if (state.bench) list.push(['bench', '']);
      if (state.autostart) list.push(['autostart', '']);
      if (state.seed !== '4207') list.push(['seed', state.seed]);
      if (state.cam) list.push(['cam', '-32,2,6,0,1,0']);
      if (state.fov !== 74) list.push(['fov', String(state.fov)]);
      if (state.exposure !== 1) list.push(['exposure', T.fmt(state.exposure, 2)]);
      if (state.noaudio) list.push(['noaudio', '']);
      if (state.noweapon) list.push(['noweapon', '']);
      if (state.post0) list.push(['post', '0']);
      if (state.dynres0) list.push(['dynres', '0']);
      if (state.ao0) list.push(['ao', '0']);
      if (state.vol0) list.push(['vol', '0']);
      if (state.bloom0) list.push(['bloom', '0']);
      if (state.mb1) list.push(['mb', '1']);
      if (state.renderer) list.push(['renderer', state.renderer]);
      return list;
    }

    function buildQuery() {
      var list = activeParams();
      if (!list.length) return '';
      return '?' + list.map(function (p) {
        return p[1] === '' ? p[0] : p[0] + '=' + p[1];
      }).join('&');
    }

    function update() {
      var list = activeParams();
      var query = buildQuery();
      queryEl.innerHTML = query
        ? '<span class="sl-q-empty">location.search = </span>' + T.escapeHtml(query)
        : '<span class="sl-q-empty">（无参数 — 默认游戏：自动画质、动态分辨率开启、GameScene）</span>';

      if (detailEl) {
        if (!list.length) {
          detailEl.innerHTML = '<h4>当前没有激活任何参数</h4><p>默认路径：<code>chooseQuality(\'\')</code> 自动检测画质；动态分辨率开启；渲染 <code>GameScene</code>；显示标题画面。</p>';
        } else {
          detailEl.innerHTML = '<h4>激活的参数</h4><div class="sl-param-list">' + list.map(function (p) {
            var key = p[0];
            var desc = PARAM_DESC[key] || '';
            return '<div class="sl-param-item"><code>?' + T.escapeHtml(key) + (p[1] !== '' ? '=' + T.escapeHtml(p[1]) : '') + '</code><span>' + T.escapeHtml(desc) + '</span></div>';
          }).join('') + '</div>';
        }
      }

      var qualityText;
      if (state.q) qualityText = state.q;
      else if (state.shot) qualityText = 'test（?shot 默认）';
      else qualityText = '自动检测（移动端 low / 弱 GPU medium / 其他 high）';

      var dynReasons = [];
      if (state.shot) dynReasons.push('?shot');
      if (state.show) dynReasons.push('?show');
      if (state.dynres0) dynReasons.push('?dynres=0');
      if (state.post0) dynReasons.push('?post=0');
      var dynText = dynReasons.length ? '关闭（' + dynReasons.join(' / ') + '）' : '开启';

      var postText = state.post0 ? '关闭（保留平面反射与阴影）' : '开启';
      var postOverrides = [];
      if (state.ao0) postOverrides.push('AO off');
      if (state.vol0) postOverrides.push('vol off');
      if (state.bloom0) postOverrides.push('bloom off');
      if (state.mb1) postOverrides.push('motion blur on');
      if (postOverrides.length) postText += ' · ' + postOverrides.join(' · ');

      var sceneText = state.show ? 'showcase: ' + state.show : 'GameScene';
      var backendText = state.renderer === 'webgpu'
        ? 'WebGPU（不可用回退 WebGL2）'
        : state.renderer === 'auto'
          ? '自动（WebGPU → WebGL2）'
          : state.renderer === 'webgl2'
            ? 'WebGL2'
            : 'WebGL2（默认）';
      var startText = (state.bench || state.shot || state.autostart) ? '跳过标题（autostart）' : '标题画面';
      var audioText = (state.bench || state.noaudio) ? '静音' : '开启';
      var camText = state.cam ? '覆盖 cam=-32,2,6,0,1,0' : '游戏相机';
      if (state.fov !== 74) camText += ' · fov=' + state.fov;
      if (state.exposure !== 1) camText += ' · exposure=' + T.fmt(state.exposure, 2);

      if (readoutEl) {
        readoutEl.innerHTML =
          '<span class="kv"><span class="k">画质</span><span class="v">' + T.escapeHtml(qualityText) + '</span></span>' +
          '<span class="kv"><span class="k">动态分辨率</span><span class="v ' + (dynReasons.length ? 'warn' : 'good') + '">' + T.escapeHtml(dynText) + '</span></span>' +
          '<span class="kv"><span class="k">后处理</span><span class="v">' + T.escapeHtml(postText) + '</span></span>' +
          '<span class="kv"><span class="k">场景</span><span class="v">' + T.escapeHtml(sceneText) + '</span></span>' +
          '<span class="kv"><span class="k">后端</span><span class="v">' + T.escapeHtml(backendText) + '</span></span>' +
          '<span class="kv"><span class="k">启动</span><span class="v">' + T.escapeHtml(startText) + '</span></span>' +
          '<span class="kv"><span class="k">音频</span><span class="v">' + T.escapeHtml(audioText) + '</span></span>' +
          '<span class="kv"><span class="k">相机</span><span class="v">' + T.escapeHtml(camText) + '</span></span>' +
          '<span class="kv"><span class="k">种子</span><span class="v">' + T.escapeHtml(state.seed) + '</span></span>';
      }
    }

    T.controls(controlsEl, [
      {
        type: 'select', name: 'q', label: '?q= 画质', value: state.q,
        options: [
          { value: '', label: '自动' },
          { value: 'test', label: 'test' },
          { value: 'low', label: 'low' },
          { value: 'medium', label: 'medium' },
          { value: 'high', label: 'high' },
          { value: 'ultra', label: 'ultra' },
        ],
        onInput: function (v) { state.q = v; update(); },
      },
      {
        type: 'select', name: 'show', label: '?show= 隔离模式', value: state.show,
        options: [
          { value: '', label: '无（GameScene）' },
          { value: 'mats', label: 'mats' },
          { value: 'level', label: 'level' },
          { value: 'backdrop', label: 'backdrop' },
          { value: 'ground', label: 'ground' },
          { value: 'fx', label: 'fx' },
          { value: 'weapon', label: 'weapon' },
          { value: 'enemies', label: 'enemies' },
          { value: 'props', label: 'props' },
          { value: 'render', label: 'render' },
          { value: 'audio', label: 'audio' },
        ],
        onInput: function (v) { state.show = v; update(); },
      },
      {
        type: 'toggle', name: 'shot', label: '?shot 测试模式', value: state.shot,
        onInput: function (v) { state.shot = v; update(); },
      },
      {
        type: 'toggle', name: 'bench', label: '?bench 基准模式', value: state.bench,
        onInput: function (v) { state.bench = v; update(); },
      },
      {
        type: 'toggle', name: 'autostart', label: '?autostart 跳过标题', value: state.autostart,
        onInput: function (v) { state.autostart = v; update(); },
      },
      {
        type: 'select', name: 'seed', label: '?seed= 种子', value: state.seed,
        options: [
          { value: '4207', label: '4207（默认）' },
          { value: '1337', label: '1337' },
          { value: '9001', label: '9001' },
          { value: '1234', label: '1234' },
        ],
        onInput: function (v) { state.seed = v; update(); },
      },
      {
        type: 'toggle', name: 'cam', label: '?cam= 相机覆盖', value: state.cam,
        onInput: function (v) { state.cam = v; update(); },
      },
      {
        type: 'slider', name: 'fov', label: '?fov= 视野', min: 50, max: 110, step: 1, value: state.fov,
        format: function (v) { return v + '°'; },
        onInput: function (v) { state.fov = v; update(); },
      },
      {
        type: 'slider', name: 'exposure', label: '?exposure= 曝光', min: 0.5, max: 2, step: 0.05, value: state.exposure,
        format: function (v) { return T.fmt(v, 2); },
        onInput: function (v) { state.exposure = v; update(); },
      },
      {
        type: 'toggle', name: 'noaudio', label: '?noaudio 静音', value: state.noaudio,
        onInput: function (v) { state.noaudio = v; update(); },
      },
      {
        type: 'toggle', name: 'noweapon', label: '?noweapon 隐藏武器', value: state.noweapon,
        onInput: function (v) { state.noweapon = v; update(); },
      },
      {
        type: 'toggle', name: 'post0', label: '?post=0 关闭后处理', value: state.post0,
        onInput: function (v) { state.post0 = v; update(); },
      },
      {
        type: 'toggle', name: 'dynres0', label: '?dynres=0 关闭动态分辨率', value: state.dynres0,
        onInput: function (v) { state.dynres0 = v; update(); },
      },
      {
        type: 'toggle', name: 'ao0', label: '?ao=0 关闭 AO', value: state.ao0,
        onInput: function (v) { state.ao0 = v; update(); },
      },
      {
        type: 'toggle', name: 'vol0', label: '?vol=0 关闭体积光', value: state.vol0,
        onInput: function (v) { state.vol0 = v; update(); },
      },
      {
        type: 'toggle', name: 'bloom0', label: '?bloom=0 关闭 Bloom', value: state.bloom0,
        onInput: function (v) { state.bloom0 = v; update(); },
      },
      {
        type: 'toggle', name: 'mb1', label: '?mb=1 强制运动模糊', value: state.mb1,
        onInput: function (v) { state.mb1 = v; update(); },
      },
      {
        type: 'select', name: 'renderer', label: '?renderer= 渲染后端', value: state.renderer,
        options: [
          { value: '', label: '默认（WebGL2）' },
          { value: 'auto', label: 'auto' },
          { value: 'webgl2', label: 'webgl2' },
          { value: 'webgpu', label: 'webgpu' },
        ],
        onInput: function (v) { state.renderer = v; update(); },
      },
    ]);
    update();
  }

  // ---------------------------------------------------------------------------
  // Demo: frame loop step-through (Canvas2D)
  // ---------------------------------------------------------------------------
  function initLoopDemo(root) {
    var canvas = root.querySelector('#sl-loop-canvas');
    var controlsEl = root.querySelector('#sl-loop-controls');
    var readoutEl = root.querySelector('#sl-loop-readout');
    var statusEl = root.querySelector('#sl-loop-status');
    if (!canvas || !controlsEl) return;

    var LOOP_STEPS = [
      { name: 'rAF 触发', desc: '浏览器每帧调用 rafSchedule() 的回调。' },
      { name: 'frameMs', desc: 'frameMs = now - lastFrameNow，得到这一帧实际花了多久。' },
      { name: 'dynRes.update', desc: '把 frameMs 交给动态分辨率控制器，决定 scale 升/降/保持。' },
      { name: 'applyResolution', desc: '按 quality.scale × dynRes.scale 和像素预算算出 canvas.width/height。' },
      { name: 'dt 钳制', desc: 'dt = min(dtMs / 1000, 0.05)，防止卡顿后一帧推进太远。' },
      { name: 'time.value += dt', desc: '推进响应式时间，订阅它的视图会收到通知。' },
      { name: 'gameUpdate(dt)', desc: '调用 runtime.update(dt) 或 showcaseView.update(dt) 推进模拟。' },
      { name: 'refs 更新', desc: '模拟写入 time / relayStates / HUD 等 ref。' },
      { name: 'gfx 重绘', desc: 'JSX 读取 ref，gfx 订阅后重新提交绘制。' },
      { name: '浏览器合成', desc: '浏览器把 canvas 合成到屏幕，等待下一次 rAF。' },
    ];
    var LOOP_SHORT = ['rAF', 'frameMs', 'dynRes', 'applyRes', 'dt 钳制', 'time+=dt', 'gameUpd', 'refs', 'gfx 重绘', '合成'];
    var state = {
      step: 0,
      auto: true,
      rawMs: 16.7,
      clamp: true,
      lastAdvance: 0,
      frames: 0,
      redraws: 0,
      simTime: 0,
    };

    function loopValues() {
      var dtMs = state.clamp ? Math.min(state.rawMs, 50) : state.rawMs;
      var scale = state.rawMs > 21.5 ? 0.8 : 1.0;
      var w = Math.round(1440 * scale);
      var h = Math.round(900 * scale);
      return { dtMs: dtMs, dt: dtMs / 1000, scale: scale, w: w, h: h };
    }

    function updateReadout() {
      if (!readoutEl) return;
      var s = LOOP_STEPS[state.step];
      var v = loopValues();
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">步骤</span><span class="v">' + (state.step + 1) + ' / 10 · ' + s.name + '</span></span>' +
        '<span class="kv"><span class="k">说明</span><span class="v">' + s.desc + '</span></span>' +
        '<span class="kv"><span class="k">frameMs</span><span class="v">' + T.fmt(state.rawMs, 1) + ' ms</span></span>' +
        '<span class="kv"><span class="k">dt</span><span class="v ' + (state.rawMs > 50 && state.clamp ? 'warn' : 'good') + '">' + T.fmt(v.dtMs, 1) + ' ms → ' + T.fmt(v.dt, 3) + ' s</span></span>' +
        '<span class="kv"><span class="k">scale</span><span class="v">' + T.fmt(v.scale, 1) + '</span></span>' +
        '<span class="kv"><span class="k">canvas</span><span class="v">' + v.w + ' × ' + v.h + '</span></span>' +
        '<span class="kv"><span class="k">模拟时间</span><span class="v">' + T.fmt(state.simTime, 2) + ' s</span></span>' +
        '<span class="kv"><span class="k">重绘次数</span><span class="v">' + state.redraws + '</span></span>' +
        '<span class="kv"><span class="k">自动播放</span><span class="v ' + (state.auto ? 'good' : '') + '">' + (state.auto ? '开' : '关') + '</span></span>';
      if (statusEl) statusEl.textContent = '步骤 ' + (state.step + 1) + ' / 10 · ' + s.name + (state.auto ? ' · 自动' : ' · 手动');
    }

    var view = T.canvas2d(canvas, function (ctx, w, h, time) {
      if (w < 10 || h < 10) return;
      if (state.auto && time - state.lastAdvance > 1.2) {
        state.lastAdvance = time;
        state.step = (state.step + 1) % 10;
        if (state.step === 0) {
          state.frames++;
          state.redraws++;
          state.simTime += loopValues().dt;
        }
        if (controls) controls.set('step', state.step);
        updateReadout();
      }
      var v = loopValues();
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);
      var pad = 12;
      var compact = w < 560;
      var cols = 5;
      var gap = 6;
      var boxW = (w - pad * 2 - gap * (cols - 1)) / cols;
      var boxH = compact ? 42 : 46;
      for (var i = 0; i < 10; i++) {
        var col = i % cols, row = Math.floor(i / cols);
        var bx = pad + col * (boxW + gap);
        var by = pad + row * (boxH + gap);
        var active = i === state.step;
        ctx.fillStyle = active ? 'rgba(76,201,240,0.22)' : 'rgba(147,164,195,0.06)';
        ctx.fillRect(bx, by, boxW, boxH);
        ctx.strokeStyle = active ? '#4cc9f0' : 'rgba(147,164,195,0.25)';
        ctx.lineWidth = active ? 1.6 : 1;
        ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);
        ctx.fillStyle = active ? '#e8eefb' : '#93a4c3';
        ctx.font = (compact ? 8 : 9) + 'px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText((i + 1) + '. ' + (compact ? LOOP_SHORT[i] : LOOP_STEPS[i].name), bx + boxW / 2, by + boxH / 2 + 3);
      }
      var panelY = pad + 2 * (boxH + gap) + 8;
      var panelH = h - panelY - pad;
      ctx.fillStyle = 'rgba(10,16,32,0.85)';
      ctx.fillRect(pad, panelY, w - pad * 2, panelH);
      ctx.strokeStyle = 'rgba(76,201,240,0.25)';
      ctx.strokeRect(pad + 0.5, panelY + 0.5, w - pad * 2 - 1, panelH - 1);
      ctx.textAlign = 'left';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      var lines = [
        ['frameMs', T.fmt(state.rawMs, 1) + ' ms'],
        ['dt（钳制后）', T.fmt(v.dtMs, 1) + ' ms = ' + T.fmt(v.dt, 3) + ' s'],
        ['dynRes.scale', T.fmt(v.scale, 1)],
        ['canvas.width × height', v.w + ' × ' + v.h],
        ['time.value', T.fmt(state.simTime, 2) + ' s'],
        ['redraws', String(state.redraws)],
      ];
      var lineH = Math.max(16, Math.min(24, (panelH - 16) / lines.length));
      for (var li = 0; li < lines.length; li++) {
        var ly = panelY + 20 + li * lineH;
        ctx.fillStyle = '#4cc9f0';
        ctx.fillText(lines[li][0], pad + 12, ly);
        ctx.fillStyle = '#cfe0fb';
        ctx.fillText(lines[li][1], pad + Math.min(190, w * 0.42), ly);
      }
      if (view && Math.floor(time * 10) % 4 === 0) updateReadout();
    }, { animate: true });

    var controls = T.controls(controlsEl, [
      {
        type: 'slider', name: 'step', label: '帧循环步骤', min: 0, max: 9, step: 1, value: state.step,
        format: function (v) { return (v + 1) + ' / 10 · ' + LOOP_STEPS[v].name; },
        onInput: function (v) { state.step = v; updateReadout(); },
      },
      {
        type: 'toggle', name: 'auto', label: '自动播放', value: state.auto,
        onInput: function (v) { state.auto = v; updateReadout(); },
      },
      {
        type: 'slider', name: 'rawMs', label: '原始帧间隔', min: 8, max: 120, step: 0.5, value: state.rawMs,
        format: function (v) { return T.fmt(v, 1) + ' ms'; },
        onInput: function (v) { state.rawMs = v; updateReadout(); },
      },
      {
        type: 'toggle', name: 'clamp', label: '启用 50ms 钳制', value: state.clamp,
        onInput: function (v) { state.clamp = v; updateReadout(); },
      },
      {
        type: 'button', name: 'prev', label: '上一步',
        onClick: function () {
          state.step = (state.step + 9) % 10;
          controls.set('step', state.step);
          updateReadout();
        },
      },
      {
        type: 'button', name: 'next', label: '下一步',
        onClick: function () {
          state.step = (state.step + 1) % 10;
          controls.set('step', state.step);
          updateReadout();
        },
      },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo: reactive ref propagation (Canvas2D)
  // ---------------------------------------------------------------------------
  function initRefDemo(root) {
    var canvas = root.querySelector('#sl-ref-canvas');
    var controlsEl = root.querySelector('#sl-ref-controls');
    var readoutEl = root.querySelector('#sl-ref-readout');
    var statusEl = root.querySelector('#sl-ref-status');
    if (!canvas || !controlsEl) return;

    var REFS = {
      time: { label: 'time', subscribers: ['相机', 'gfx 场景', 'HUD'], output: 'time.value += dt' },
      playerPos: { label: 'playerPos', subscribers: ['相机', 'gfx 场景', '音频'], output: 'cameraConfig()' },
      relayStates: { label: 'relayStates', subscribers: ['HUD', '音频', 'gfx 场景'], output: '继电器灯' },
      hudObjective: { label: 'hudObjective', subscribers: ['HUD'], output: '目标文本' },
    };
    var state = {
      refName: 'time',
      value: 0,
      auto: true,
      pulse: 0,
      active: false,
      redraws: 0,
      lastPulse: 0,
      lastUpdate: 0,
    };

    function formatValue() {
      if (state.refName === 'time') return T.fmt(state.value / 10, 1) + ' s';
      if (state.refName === 'playerPos') return '[' + T.fmt(state.value / 10, 1) + ', 1.7, ' + T.fmt(-state.value / 20, 1) + ']';
      if (state.refName === 'relayStates') return '[' + (state.value > 33 ? '✓' : '·') + ', ' + (state.value > 66 ? '✓' : '·') + ', ' + (state.value > 90 ? '✓' : '·') + ']';
      return '切断上行链路 ' + Math.round(state.value) + '%';
    }

    function trigger() {
      state.value = (state.value + 17) % 101;
      state.pulse = 0;
      state.active = true;
      state.redraws++;
      state.lastUpdate = performance.now();
      if (controls) controls.set('value', state.value);
      updateReadout();
    }

    function updateReadout() {
      if (!readoutEl) return;
      var ref = REFS[state.refName];
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">ref</span><span class="v">' + ref.label + '</span></span>' +
        '<span class="kv"><span class="k">当前值</span><span class="v">' + T.escapeHtml(formatValue()) + '</span></span>' +
        '<span class="kv"><span class="k">订阅者</span><span class="v">' + ref.subscribers.join(' · ') + '</span></span>' +
        '<span class="kv"><span class="k">输出</span><span class="v">' + ref.output + '</span></span>' +
        '<span class="kv"><span class="k">重绘次数</span><span class="v">' + state.redraws + '</span></span>' +
        '<span class="kv"><span class="k">传播进度</span><span class="v">' + T.fmt(state.pulse, 2) + '</span></span>' +
        '<span class="kv"><span class="k">自动触发</span><span class="v ' + (state.auto ? 'good' : '') + '">' + (state.auto ? '开' : '关') + '</span></span>';
      if (statusEl) statusEl.textContent = (state.active ? '传播中…' : '等待更新') + (state.auto ? ' · 自动' : ' · 手动');
    }

    var view = T.canvas2d(canvas, function (ctx, w, h, time, dt) {
      if (w < 10 || h < 10) return;
      if (state.auto && time - state.lastPulse > 1.6) {
        state.lastPulse = time;
        trigger();
      }
      if (state.active) {
        state.pulse += dt * 1.6;
        if (state.pulse >= 1) {
          state.pulse = 1;
          state.active = false;
        }
      }
      var ref = REFS[state.refName];
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);
      var pad = 12;
      var compact = w < 560;
      var colW = compact ? (w - pad * 2 - 16) / 3 : (w - pad * 2 - 32) / 3;
      var top = pad + 18;
      var boxH = Math.max(54, Math.min(84, h * 0.24));
      var xs = [pad, pad + colW + (compact ? 8 : 16), pad + (colW + (compact ? 8 : 16)) * 2];

      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('① 模拟写入', xs[0], pad + 8);
      ctx.fillText('② 订阅者', xs[1], pad + 8);
      ctx.fillText('③ 输出', xs[2], pad + 8);

      // Left: ref box.
      ctx.fillStyle = 'rgba(244,114,182,0.12)';
      ctx.fillRect(xs[0], top, colW, boxH);
      ctx.strokeStyle = '#f472b6';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(xs[0] + 0.5, top + 0.5, colW - 1, boxH - 1);
      ctx.fillStyle = '#e8eefb';
      ctx.font = (compact ? '600 10px' : '600 11px') + ' ui-monospace, Menlo, monospace';
      ctx.fillText(ref.label, xs[0] + 10, top + 20);
      ctx.fillStyle = '#cfe0fb';
      ctx.font = (compact ? '8px' : '10px') + ' ui-monospace, Menlo, monospace';
      ctx.fillText(formatValue(), xs[0] + 10, top + 40);
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('ref()', xs[0] + 10, top + boxH - 10);

      // Middle: subscribers.
      var subH = Math.max(20, (boxH - 8) / ref.subscribers.length);
      for (var i = 0; i < ref.subscribers.length; i++) {
        var sy = top + i * subH;
        var lit = state.active && state.pulse > 0.15 + i * 0.12;
        ctx.fillStyle = lit ? 'rgba(76,201,240,0.22)' : 'rgba(147,164,195,0.06)';
        ctx.fillRect(xs[1], sy, colW, subH - 4);
        ctx.strokeStyle = lit ? '#4cc9f0' : 'rgba(147,164,195,0.25)';
        ctx.lineWidth = 1;
        ctx.strokeRect(xs[1] + 0.5, sy + 0.5, colW - 1, subH - 5);
        ctx.fillStyle = lit ? '#e8eefb' : '#93a4c3';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.fillText(ref.subscribers[i], xs[1] + 8, sy + subH / 2 + 1);
      }

      // Right: output box.
      ctx.fillStyle = state.active && state.pulse > 0.55 ? 'rgba(61,220,151,0.18)' : 'rgba(61,220,151,0.06)';
      ctx.fillRect(xs[2], top, colW, boxH);
      ctx.strokeStyle = state.active && state.pulse > 0.55 ? '#3ddc97' : 'rgba(61,220,151,0.35)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(xs[2] + 0.5, top + 0.5, colW - 1, boxH - 1);
      ctx.fillStyle = '#e8eefb';
      ctx.font = (compact ? '600 8px' : '600 11px') + ' ui-monospace, Menlo, monospace';
      ctx.fillText(ref.output, xs[2] + 10, top + 22);
      ctx.fillStyle = '#93a4c3';
      ctx.font = (compact ? '8px' : '10px') + ' ui-monospace, Menlo, monospace';
      ctx.fillText('redraws: ' + state.redraws, xs[2] + 10, top + 42);
      ctx.fillText('frameTick: ' + state.redraws, xs[2] + 10, top + 58);

      // Arrows + moving pulse dot.
      function arrow(x1, y1, x2, y2, color) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - 6, y2 - 4);
        ctx.lineTo(x2 - 6, y2 + 4);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      }
      var midY = top + boxH / 2;
      arrow(xs[0] + colW, midY, xs[1] - 2, midY, 'rgba(244,114,182,0.7)');
      arrow(xs[1] + colW, midY, xs[2] - 2, midY, 'rgba(76,201,240,0.7)');
      if (state.active) {
        var p = state.pulse;
        var dotX = p < 0.5
          ? xs[0] + colW + (xs[1] - xs[0] - colW) * (p / 0.5)
          : xs[1] + colW + (xs[2] - xs[1] - colW) * ((p - 0.5) / 0.5);
        ctx.fillStyle = '#ffb703';
        ctx.beginPath();
        ctx.arc(dotX, midY, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Bottom explanation.
      var noteY = top + boxH + 26;
      ctx.fillStyle = '#93a4c3';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      if (compact) {
        ctx.fillText('模拟只写 ref；订阅它的视图自动重新求值并重绘。', pad, noteY);
        ctx.fillText('cameraConfig() 里的 void frameTick.value', pad, noteY + 14);
        ctx.fillText('让相机每帧重新求值的技巧。', pad, noteY + 28);
      } else {
        ctx.fillText('模拟只写 ref；订阅它的视图自动重新求值并重绘。', pad, noteY);
        ctx.fillText('cameraConfig() 里的 void frameTick.value 就是让相机每帧重新求值的技巧。', pad, noteY + 16);
      }
      if (view && Math.floor(time * 10) % 4 === 0) updateReadout();
    }, { animate: true });

    var controls = T.controls(controlsEl, [
      {
        type: 'select', name: 'refName', label: '选择 ref', value: state.refName,
        options: [
          { value: 'time', label: 'time（时间）' },
          { value: 'playerPos', label: 'playerPos（玩家位置）' },
          { value: 'relayStates', label: 'relayStates（继电器）' },
          { value: 'hudObjective', label: 'hudObjective（HUD 目标）' },
        ],
        onInput: function (v) {
          state.refName = v;
          state.value = 0;
          state.pulse = 0;
          state.active = false;
          if (controls) controls.set('value', 0);
          updateReadout();
        },
      },
      {
        type: 'slider', name: 'value', label: '写入值', min: 0, max: 100, step: 1, value: state.value,
        format: function (v) { return String(v); },
        onInput: function (v) { state.value = v; updateReadout(); },
      },
      {
        type: 'toggle', name: 'auto', label: '自动触发更新', value: state.auto,
        onInput: function (v) { state.auto = v; updateReadout(); },
      },
      {
        type: 'button', name: 'trigger', label: '触发更新',
        onClick: function () { trigger(); },
      },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo: showcase isolation (Canvas2D)
  // ---------------------------------------------------------------------------
  function initShowcaseDemo(root) {
    var canvas = root.querySelector('#sl-show-canvas');
    var controlsEl = root.querySelector('#sl-show-controls');
    var readoutEl = root.querySelector('#sl-show-readout');
    var statusEl = root.querySelector('#sl-show-status');
    if (!canvas || !controlsEl) return;

    var state = { selected: 'mats', ground: true, post: true };
    var SHOWCASE_INFO = {
      mats: { scene: '材质竖板 / 地面 / 球体（三平面）+ 贴花墙', camera: '展示相机（环绕材质）', update: '无' },
      level: { scene: '堆场 / 仓库 / 码头几何 + 碰撞体', camera: '俯视关卡相机', update: '有（level.update）' },
      backdrop: { scene: '天空 + 海面 + 起重机 + 船只', camera: '远景相机', update: '有（backdrop.update）' },
      ground: { scene: '沥青 + 水洼 + 反射 + 湿度（自带地面）', camera: '贴地相机', update: '有（ground.update）' },
      fx: { scene: '粒子池 + 曳光 + 枪口焰 + 烟雾 + 爆炸', camera: '特效相机', update: '有（粒子推进）' },
      weapon: { scene: '步枪 + 手部 + 材质 + 动画', camera: '第一人称相机', update: '有（武器动画）' },
      enemies: { scene: 'Gull / Hound 模型 + 骨架 + 状态机', camera: '敌人展示相机', update: '有（AI 状态机）' },
      props: { scene: '集装箱 / 托盘 / 栏杆 / 灯柱', camera: '道具相机', update: '无' },
      render: { scene: '14 个 PBR 球 + 倒角材质盒 + 木托盘 + 自发光 + 后处理', camera: '渲染测试相机', update: '有（后处理调色参数）' },
      audio: { scene: '音频测试台（无 3D 场景）', camera: '默认相机', update: '有（音频引擎）' },
    };

    function updateReadout() {
      if (!readoutEl) return;
      var info = SHOWCASE_INFO[state.selected];
      var groundText = state.selected === 'ground'
        ? '自带地面（不使用 SHOWCASE_GROUND）'
        : (state.ground ? '显示' : '?noground');
      readoutEl.innerHTML =
        '<span class="kv"><span class="k">?show=</span><span class="v">' + state.selected + '</span></span>' +
        '<span class="kv"><span class="k">Scene()</span><span class="v">' + info.scene + '</span></span>' +
        '<span class="kv"><span class="k">view() 相机</span><span class="v">' + info.camera + '</span></span>' +
        '<span class="kv"><span class="k">update(dt)</span><span class="v">' + info.update + '</span></span>' +
        '<span class="kv"><span class="k">动态分辨率</span><span class="v warn">关闭（showcase 默认）</span></span>' +
        '<span class="kv"><span class="k">地面</span><span class="v">' + groundText + '</span></span>' +
        '<span class="kv"><span class="k">后处理</span><span class="v">' + (state.post ? '开启' : '?post=0') + '</span></span>' +
        '<span class="kv"><span class="k">URL</span><span class="v">?show=' + state.selected + (state.ground ? '' : '&noground') + (state.post ? '' : '&post=0') + '</span></span>';
      if (statusEl) statusEl.textContent = state.selected;
    }

    var view = T.canvas2d(canvas, function (ctx, w, h, time) {
      if (w < 10 || h < 10) return;
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);
      var pad = 12;
      var compact = w < 560;
      var gridW = compact ? w - pad * 2 : (w - pad * 3) * 0.58;
      var gridH = compact ? h * 0.42 : h - pad * 2;
      var cols = compact ? 2 : 2;
      var rows = 5;
      var gap = 6;
      var boxW = (gridW - gap * (cols - 1)) / cols;
      var boxH = (gridH - gap * (rows - 1)) / rows;
      for (var i = 0; i < SHOWCASE_CARDS.length; i++) {
        var card = SHOWCASE_CARDS[i];
        var col = i % cols, row = Math.floor(i / cols);
        var bx = pad + col * (boxW + gap);
        var by = pad + row * (boxH + gap);
        var active = card.name === state.selected;
        var pulse = active ? 0.5 + 0.5 * Math.sin(time * 3) : 0;
        ctx.fillStyle = active ? 'rgba(76,201,240,' + (0.14 + pulse * 0.12) + ')' : 'rgba(147,164,195,0.04)';
        ctx.fillRect(bx, by, boxW, boxH);
        ctx.strokeStyle = active ? '#4cc9f0' : 'rgba(147,164,195,0.2)';
        ctx.lineWidth = active ? 1.6 : 1;
        ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);
        ctx.fillStyle = active ? '#e8eefb' : '#6b7c9c';
        ctx.font = (compact ? 9 : 10) + 'px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(card.name, bx + 8, by + boxH / 2 + 3);
      }

      var sideX = compact ? pad : pad + gridW + pad;
      var sideY = compact ? pad + gridH + pad : pad;
      var sideW = compact ? w - pad * 2 : w - sideX - pad;
      var sideH = compact ? h - sideY - pad : h - pad * 2;
      ctx.fillStyle = 'rgba(10,16,32,0.85)';
      ctx.fillRect(sideX, sideY, sideW, sideH);
      ctx.strokeStyle = 'rgba(76,201,240,0.25)';
      ctx.strokeRect(sideX + 0.5, sideY + 0.5, sideW - 1, sideH - 1);
      var info = SHOWCASE_INFO[state.selected];
      ctx.textAlign = 'left';
      ctx.fillStyle = '#4cc9f0';
      ctx.font = '600 11px ui-monospace, Menlo, monospace';
      ctx.fillText('?show=' + state.selected, sideX + 10, sideY + 20);
      ctx.fillStyle = '#cfe0fb';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      var lines = [
        'Scene(): ' + info.scene,
        'view(): ' + info.camera,
        'update(dt): ' + info.update,
        'dynRes: 关闭（showcase 默认）',
        'ground: ' + (state.selected === 'ground' ? '自带地面' : (state.ground ? 'SHOWCASE_GROUND 显示' : '?noground')),
        'post: ' + (state.post ? '开启' : '?post=0'),
      ];
      var lineStep = compact ? 15 : 18;
      for (var li = 0; li < lines.length; li++) {
        ctx.fillStyle = li === 0 ? '#e8eefb' : '#93a4c3';
        ctx.fillText(lines[li], sideX + 10, sideY + (compact ? 36 : 42) + li * lineStep);
      }
      ctx.fillStyle = '#6b7c9c';
      ctx.fillText('共享 canvas：只画选中的子系统', sideX + 10, sideY + sideH - 10);
      if (view && Math.floor(time * 10) % 4 === 0) updateReadout();
    }, { animate: true });

    var controls = T.controls(controlsEl, [
      {
        type: 'select', name: 'selected', label: '?show= 模块', value: state.selected,
        options: SHOWCASE_CARDS.map(function (c) { return { value: c.name, label: c.name }; }),
        onInput: function (v) { state.selected = v; updateReadout(); },
      },
      {
        type: 'toggle', name: 'ground', label: '显示 SHOWCASE_GROUND 地面', value: state.ground,
        onInput: function (v) { state.ground = v; updateReadout(); },
      },
      {
        type: 'toggle', name: 'post', label: '启用后处理', value: state.post,
        onInput: function (v) { state.post = v; updateReadout(); },
      },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Chapter registration
  // ---------------------------------------------------------------------------

  T.registerChapter({
    id: 'saltline-overview',
    num: '17',
    group: 'Saltline 实战',
    title: 'Saltline 全景：一个程序化港口 FPS 的架构',
    subtitle: '从 three.js 原版移植到 Rasen：入口、根 Scene / 共享状态、场景树、运行时、帧循环、画质分级、动态分辨率、渲染后端（WebGL2 / WebGPU）与 URL 测试模式。',

    render: function () {
      var html = [];

      // Chapter-specific responsive tweaks (global rules live in styles.css).
      html.push(
        '<style>' +
        '#ch-saltline-overview .sl-table-wrap { overflow-x: auto; margin: 14px 0; border: 1px solid var(--border); border-radius: 11px; }' +
        '#ch-saltline-overview table.sl-table { width: 100%; border-collapse: collapse; font-size: 12.5px; min-width: 560px; }' +
        '#ch-saltline-overview table.sl-table th, #ch-saltline-overview table.sl-table td { padding: 7px 10px; text-align: left; border-bottom: 1px solid var(--border); white-space: nowrap; }' +
        '#ch-saltline-overview table.sl-table th { color: var(--accent); font-weight: 600; background: rgba(19,32,60,0.55); }' +
        '#ch-saltline-overview table.sl-table tr:last-child td { border-bottom: none; }' +
        '#ch-saltline-overview table.sl-table tr.active td { background: rgba(76,201,240,0.10); color: #eaf7ff; }' +
        '#ch-saltline-overview table.sl-table td.num { font-family: var(--mono); color: #cfe0fb; }' +
        '#ch-saltline-overview #sl-url-table td:nth-child(2) { white-space: normal; min-width: 240px; }' +
        '#ch-saltline-overview .sl-query { font-family: var(--mono); font-size: 12.5px; color: #bfe9ff; background: rgba(76,201,240,0.08); border: 1px solid rgba(76,201,240,0.22); border-radius: 9px; padding: 10px 12px; margin-bottom: 10px; overflow-wrap: anywhere; word-break: break-word; line-height: 1.6; }' +
        '#ch-saltline-overview .sl-query .sl-q-empty { color: var(--dim); }' +
        '#ch-saltline-overview .sl-param-list { display: flex; flex-direction: column; gap: 6px; }' +
        '#ch-saltline-overview .sl-param-item { display: flex; gap: 8px; align-items: baseline; font-size: 12.5px; color: #c3d0e6; }' +
        '#ch-saltline-overview .sl-param-item code { flex: none; }' +
        '#ch-saltline-overview .sl-param-item span { color: var(--muted); }' +
        '@media (max-width: 640px) {' +
        '  #ch-saltline-overview table.sl-table { font-size: 11px; min-width: 520px; }' +
        '  #ch-saltline-overview table.sl-table th, #ch-saltline-overview table.sl-table td { padding: 6px 8px; }' +
        '  #ch-saltline-overview .sl-query { font-size: 11.5px; padding: 8px 10px; }' +
        '  #ch-saltline-overview .sl-param-item { flex-direction: column; gap: 2px; }' +
        '  #ch-saltline-overview .diagram { padding: 8px; }' +
        '}' +
        '</style>'
      );

      // ---- Intro ----
      html.push(
        '<div class="prose">' +
        '<p><strong>Saltline</strong> 是 Rasen 仓库里的一个完整示例：一个程序化生成的港口第一人称射击游戏（FPS）。它的原版用 three.js 写成；移植版保留同一套模拟逻辑（关卡、玩家、武器、敌人、任务流程、后处理），但把场景重建为 Rasen JSX：一个 <code>&lt;canvas&gt;</code>、响应式相机（响应式：数据变化会自动通知依赖它的视图）、<code>&lt;material&gt;</code> 天空、<code>&lt;Surface&gt;</code> 几何体。</p>' +
        '<p>它没有外部美术资源：几何体由代码生成（<code>tools/geometry.ts</code> 的 <code>boxGeometry</code> / <code>beveledBoxGeometry</code> / <code>planeGeometry</code>），材质纹理在启动时<strong>烘焙</strong>（bake：提前把程序化纹理算好存成图片，运行时直接采样，像提前做菜冷藏），天空用 256×256 噪声纹理 + 片元着色器生成（<code>sky.ts</code>），音效也是合成的（<code>audio/synthesis.ts</code>）。天空、表面和贴花着色器都同时提供 GLSL ES 3.00 与 WGSL（WebGPU）两份实现，通过 <code>?renderer=</code> 选择后端。</p>' +
        '<p>技术栈：<code>@rasenjs/gfx</code>（WebGL2 与 WebGPU 渲染器 + 后处理管线；WebGL2 是浏览器里的 3D 图形 API，WebGPU 是更新的 GPU API，使用 WGSL 着色语言，类型见 <code>webgpu.d.ts</code>）、<code>@rasenjs/reactive-signals</code>（<code>ref</code> 响应式状态：一个会自动通知订阅者的变量）、<code>@rasenjs/dom</code>（<code>mount</code>）、<code>@rasenjs/animation</code>（<code>rafSchedule</code> / <code>runFrames</code>）、<code>@rasenjs/core</code>（<code>com</code> / <code>each</code>）。</p>' +
        '<p>玩法一句话：潜入港口，切断三个上行链路继电器（堆场、仓库、码头），对付空中的 Gull 和地面的 Hound，最后跑到码头南端的船。支持 Mission / Holdout 两种模式和 Standard / Hard / Brutal 三档难度。</p>' +
        '</div>'
      );

      // ---- Section 1: architecture ----
      html.push(
        '<div class="prose">' +
        '<h3>一、架构地图：入口、场景树、运行时、子系统</h3>' +
        '<p><strong>通用做法：</strong>游戏通常分层：入口/引导层（解析配置、创建全局服务、启动循环）、场景/视图层（把状态映射成可渲染对象）、运行时/模拟层（每帧推进世界）、子系统（世界、物理、战斗、AI、特效、音频、UI）、状态层（响应式数据或事件总线）。关键原则是<strong>模拟不依赖渲染</strong>：模拟只写状态，渲染只读状态。</p>' +
        '<p><strong>Saltline 的做法：</strong><code>main.tsx</code>（后端引导/心跳）→ <code>App.tsx</code> + <code>state.ts</code>（根 <code>&lt;Scene&gt;</code> / 共享状态）→ <code>scene.tsx</code>（gfx 场景树 + DOM UI 覆盖层）→ <code>runtime.ts</code>（<code>getGame()</code> 单例，按顺序构建所有子系统并提供 <code>update(dt)</code> / <code>cameraConfig()</code>）→ 子系统。<code>flow.ts</code> 是游戏状态机；<code>tools/quality.ts</code> / <code>config.ts</code> 管画质；<code>tools/events.ts</code> 是事件总线；<code>showcases/registry.ts</code> 是隔离测试模式；<code>tools/renderer-mode.ts</code> 选择 WebGL2 / WebGPU 后端。场景树用 <strong>JSX</strong>（用类似 HTML 的标签描述场景结构）写成。</p>' +
        '</div>' +

        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">src/main.tsx</div><h4>引导、后端与心跳</h4><p><code>?renderer=</code> 经 <code>tools/renderer-mode.ts</code> 选择 WebGL2/WebGPU（WebGPU 设备异步获取，不可用回退 WebGL2），<code>mount(App())</code>，<code>runFrames(rafSchedule(), ...)</code> 心跳，<code>resize</code> 更新视口 ref。</p></div>' +
        '<div class="card"><div class="card-tag">src/App.tsx · src/state.ts</div><h4>根 Scene 与共享状态</h4><p><code>App.tsx</code> 的 <code>&lt;Scene&gt;</code> 拥有响应式 <code>&lt;canvas&gt;</code>（<code>contextType</code> / <code>webgpuDevice</code>、相机、天空 <code>wgsl</code>、<code>&lt;Post /&gt;</code>、showcase 分支）；<code>state.ts</code> 解析 URL 参数、画质、RNG、事件、refs、<code>applyResolution()</code>、相机覆盖与调试钩子。</p></div>' +
        '<div class="card"><div class="card-tag">src/scene.tsx</div><h4>场景树 + UI 覆盖层</h4><p><code>GameSceneView</code> 组织 gfx 场景树；<code>GameUI</code> 把 <code>Hud</code>、<code>Menus</code>、<code>TouchControls</code> 挂到 <code>#ui</code>；包装器负责挂载与清理；导出 <code>gameUpdate</code> / <code>gameCameraConfig</code>。</p></div>' +
        '<div class="card"><div class="card-tag">src/runtime.ts</div><h4>运行时单例</h4><p><code>getGame()</code> 懒加载；<code>createGameRuntime()</code> 构建所有子系统；<code>update(dt)</code> 驱动每帧模拟；<code>cameraConfig()</code> 提供相机。</p></div>' +
        '<div class="card"><div class="card-tag">src/flow.ts</div><h4>游戏状态机</h4><p><code>title / intro / playing / paused / dead / complete</code>；波次、目标、继电器状态、撤离、菜单、难度；支持 Mission / Holdout 模式与 Standard / Hard / Brutal 难度。</p></div>' +
        '<div class="card"><div class="card-tag">src/tools/quality.ts · src/config.ts</div><h4>画质与动态分辨率</h4><p><code>QUALITY_PRESETS</code>、<code>PIXEL_BUDGET</code>、<code>createDynamicResolution()</code>、<code>chooseQuality()</code>。</p></div>' +
        '<div class="card"><div class="card-tag">src/tools/events.ts · random.ts · math.ts</div><h4>基础设施</h4><p>事件总线、mulberry32 种子 PRNG、<code>clamp / lerp / smoothstep / damp</code>。</p></div>' +
        '<div class="card"><div class="card-tag">src/tools/renderer-mode.ts</div><h4>渲染后端选择</h4><p><code>?renderer=webgl2|webgpu|auto</code>（持久化到 <code>localStorage</code>），<code>acquireWebGpuDevice()</code>、<code>activeBackend()</code>、<code>switchBackend()</code> 重载切换；WebGPU 不可用时记录并回退 WebGL2。</p></div>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>架构地图：点击节点查看职责与源码</h3><span class="demo-hint">main → App/state → scene → runtime → 子系统</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<div class="arch-map" id="sl-arch-map"></div>' +
        '<div class="arch-detail" id="sl-arch-detail"></div>' +
        '</div>' +
        '</div>' +
        '</div>' +

        '<div class="diagram">' + buildArchSvg() + '<div class="diagram-caption">Saltline 架构：入口/引导 → 根 Scene（state.ts 共享状态）→ 场景树 → 运行时 → 子系统；右侧是响应式状态、事件总线与 gfx 渲染（WebGL2 / WebGPU）</div></div>' +

        '<div class="prose">' +
        '<p><code>main.tsx</code> 的引导先根据 <code>?renderer=</code> 决定 WebGL2 或 WebGPU（WebGPU 异步获取设备，失败回退 WebGL2），再把 <code>App()</code> 挂到 <code>#app</code> 并启动心跳；心跳只做三件事：算帧间隔、更新动态分辨率与画布尺寸、推进模拟。真正的每帧逻辑在 <code>runtime.update(dt)</code> 里：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是上一帧到这一帧的时间 <code>dt</code>（秒）；步骤是①用 <code>?dt=</code> 或传入的 <code>dt</code> 作为步长，②更新 <code>time</code> 记账和 <code>frameTick</code>，③采样输入，④调用 <code>game.update(step)</code> 状态机，⑤只有游戏处于进行中（<code>active</code>）才更新玩家/武器/敌人，⑥用 <code>guard()</code> 包住每个子系统防止一个错误拖垮整帧；输出是推进后的世界状态和响应式 ref。</p>' +
        '</div>' +
        T.code(CODE_RUNTIME_UPDATE, { file: 'examples/saltline/src/runtime.ts', lines: '502-561', title: '每帧模拟入口' }) +

        '<div class="prose">' +
        '<p><code>runtime.update(dt)</code> 的顺序值得记住：</p>' +
        '<ol>' +
        '<li><code>const step = params.dt ? +params.dt : dt</code>：<code>?dt=</code> 可以强制固定步长（测试/录制用）。</li>' +
        '<li><code>time</code> 记账：<code>time.dt</code>、<code>time.t</code>、<code>time.real</code>、<code>time.frame</code>；<code>frameTick.value++</code>。</li>' +
        '<li><code>guard(\'input\', input.update, step)</code>：输入采样。</li>' +
        '<li><code>game.update(step)</code> 状态机；只有返回 true 且状态不是 <code>title</code> / <code>paused</code> 时 <code>active = true</code>。</li>' +
        '<li><code>active</code> 时更新 <code>player</code> / <code>weapon</code> / <code>enemies</code>。</li>' +
        '<li>室内湿度 <code>weaponWetness</code> 用指数趋近：<code>weaponWetness += (target - weaponWetness) * min(1, step * rate)</code>。</li>' +
        '<li>非 <code>paused</code> 时更新 <code>fx</code> / <code>ground</code> / <code>level</code> / <code>backdrop</code>。</li>' +
        '<li>总是更新 <code>audio</code> / <code>hud</code>；最后 <code>input.endFrame</code>。</li>' +
        '<li>EMA 帧时间（Exponential Moving Average，指数移动平均）：<code>averageFrameSeconds = averageFrameSeconds * 0.95 + step * 0.05</code>。</li>' +
        '<li>同步 <code>window.__G.camera.fov</code>，供调试钩子读取。</li>' +
        '</ol>' +
        '<p><code>guard(name, fn, ...args)</code> 把每个子系统包在 try/catch 里：第一次抛错时记录日志，之后不再刷屏；一个系统出错不会让整帧崩掉。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<h4>响应式 refs：模拟写，视图读</h4>' +
        '<p><strong>通用做法：</strong>游戏状态可以用可变对象 + 手动同步 UI，也可以用响应式信号（signal / ref）让 UI 自动订阅。响应式的好处是“模拟写状态，视图自动更新”，不需要每帧手动 <code>setText</code> / <code>setTransform</code>；代价是要注意订阅粒度和每帧写入的开销。</p>' +
        '<p><strong>Saltline 的做法：</strong>用 <code>@rasenjs/reactive-signals</code> 的 <code>ref</code>。<code>state.ts</code> 里 <code>viewW</code>、<code>viewH</code>、<code>time</code>、<code>playerPos</code>、<code>playerYaw</code>、<code>playerPitch</code>、<code>cameraOverride</code>、<code>fovOverride</code>、<code>exposure</code> 都是 ref；<code>flow.ts</code> 的 <code>relayStates</code>、<code>enemies/system.ts</code> 的 <code>listRef</code>、子弹的 <code>view</code> 字段、<strong>HUD</strong>（Heads-Up Display，屏幕叠加信息，<code>ui/hud.ts</code>）的 <code>visible / objective / heading / ...</code> 也是 ref。<code>GameSceneView</code> 的 JSX 属性直接读这些 ref，gfx 的响应式系统订阅后重绘。</p>' +
        '<p><code>runtime.cameraConfig()</code> 里 <code>void frameTick.value</code> 是一个关键技巧：相机配置本身是普通对象，但每帧 <code>frameTick.value++</code> 让读取它的响应式 getter（读取属性时自动执行的函数）重新求值，于是 <code>&lt;canvas camera={() =&gt; cameraConfig()}&gt;</code> 每帧拿到新相机。<code>state.ts</code> 的 <code>cameraConfig()</code> 在其外层处理优先级：<code>cameraOverride</code>（<code>?cam=</code>）&gt; <code>showcaseView</code> &gt; <code>gameCameraConfig()</code>，并叠加 <code>fovOverride</code>。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是全局 <code>camera</code> 状态和 <code>frameTick</code>；步骤是①读一下 <code>frameTick.value</code> 建立响应式依赖，②从 <code>window.__G</code> 取可选的 FOV 覆盖值，③调用 <code>cameraConfigFromState</code> 组装相机参数；输出是每帧重新求值的相机配置对象。</p>' +
        '</div>' +
        T.code(CODE_CAMERA_CONFIG, { file: 'examples/saltline/src/runtime.ts', lines: '563-574', title: 'frameTick 驱动相机' }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>响应式 ref 更新传播：模拟写 → 订阅者 → 重绘</h3><span class="demo-hint">Canvas2D · 选择 ref 并触发更新</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="sl-ref-canvas" class="tall"></canvas><div class="stage-caption"><span>左：模拟写入 ref；中：订阅者；右：gfx / DOM 输出</span><span id="sl-ref-status">等待更新</span></div></div>' +
        '<div class="controls" id="sl-ref-controls"></div>' +
        '</div>' +
        '<div class="readout" id="sl-ref-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个动画把“模拟写 ref，视图自动更新”画成一条传播链：左边是模拟写入的 ref（<code>time</code> / <code>playerPos</code> / <code>relayStates</code> / HUD 目标文本），中间是订阅它的消费者（相机、HUD、gfx 场景、音频），右边是最终输出。点击“触发更新”或打开自动播放，看一个值变化如何沿箭头传播并触发重绘；切换 ref 看不同订阅者被唤醒。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<p><code>scene.tsx</code> 的注释提醒：JSX 编译器会把成员表达式包成 getter，所以先把 <code>game.level</code>、<code>game.fx</code> 等绑定到 <code>const</code> 再传给子组件，避免每次读取都走 getter 或丢失响应式。</p>' +
        '<h4>事件总线：解耦“发生了什么”和“谁关心”</h4>' +
        '<p><strong>通用做法：</strong>事件总线（pub/sub）用于解耦生产者与消费者。生产者 <code>emit</code>，消费者 <code>on</code>；<code>on</code> 通常返回取消订阅函数，防止泄漏。</p>' +
        '<p><strong>Saltline 的做法：</strong><code>tools/events.ts</code> 的 <code>createEventBus()</code> 只有 <code>on / off / emit</code>，<code>emit</code> 对每个 handler 做 try/catch。事件例子：<code>game:state</code>（状态切换，音频订阅）、<code>enemy:spawn/hit/killed/telegraph/fire/melee/step/alert</code>（敌人 hooks 发出，HUD/音频/特效订阅）、<code>quality:auto</code>（动态分辨率降档）、<code>input:lock</code>（指针锁定变化，flow 用来暂停）。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是事件名和回调；步骤是①<code>on</code> 把回调存进 <code>Map</code> 并返回取消订阅函数，②<code>off</code> 从数组里删掉回调，③<code>emit</code> 遍历该事件的所有回调并逐个 try/catch；输出是解耦的消息通知。</p>' +
        '</div>' +
        T.code(CODE_EVENTS, { file: 'examples/saltline/src/tools/events.ts', lines: '11-38', title: '极简事件总线' }) +

        '<div class="prose">' +
        '<h4>种子随机与帧率无关的平滑</h4>' +
        '<p><code>tools/random.ts</code> 是 <strong>mulberry32</strong> 种子 <strong>PRNG</strong>（Pseudo-Random Number Generator，伪随机数生成器：用确定性算法生成看起来随机的数列）：<code>?seed=</code> 默认 4207，敌人用 <code>?eseed=</code> 默认 9001；<code>fork()</code> 派生独立流（从主随机数流分出一条互不干扰的流）。种子化让测试/截图可复现。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是种子 <code>seed</code>；步骤是①把种子转成 32 位整数状态，②每次调用 <code>next()</code> 用加法和乘法混合状态（<code>Math.imul</code> 做 32 位乘法），③把结果映射到 0..1；输出是可复现的随机数序列。</p>' +
        '</div>' +
        T.code(CODE_RANDOM, { file: 'examples/saltline/src/tools/random.ts', lines: '26-42', title: 'mulberry32' }) +
        '<div class="prose">' +
        '<p><code>tools/math.ts</code> 提供 <code>clamp</code>、<code>lerp</code>、<code>saturate</code>、<code>smoothstep</code>、<code>damp</code>。重点是 <code>damp</code>：</p>' +
        '<div class="formula">damp(x, target, &lambda;, dt) = target + (x &minus; target) &middot; e<sup>&minus;&lambda;&middot;dt</sup></div>' +
        '<p>这是<strong>帧率无关的指数平滑</strong>：每经过 <code>dt</code> 秒，剩余误差乘以 <code>e<sup>&minus;&lambda;&middot;dt</sup></code>。等价于 <code>lerp(x, target, 1 &minus; e<sup>&minus;&lambda;&middot;dt</sup>)</code>。<code>&lambda;</code> 越大收敛越快；<code>dt</code> 越大衰减越多，所以不同帧率下收敛速度一致。Saltline 用它做 <code>post.fade</code>、<code>post.saturation</code> 等过渡。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是当前值、目标值、收敛速度 <code>lambda</code> 和时间步长 <code>dt</code>；步骤是算剩余误差 <code>current - target</code>，乘上 <code>exp(-lambda * dt)</code> 衰减，再加回目标值；输出是向目标靠近了一步的新值。</p>' +
        '</div>' +
        T.code(CODE_DAMP, { file: 'examples/saltline/src/tools/math.ts', lines: '35-36', title: 'damp' })
      );

      // ---- Section 2: frame loop ----
      html.push(
        '<div class="prose">' +
        '<h3>二、帧循环：从 rAF 到像素</h3>' +
        '<p><strong>通用做法：</strong>游戏循环每帧做三件事：采样输入 → 推进模拟 → 渲染。<strong>rAF</strong>（requestAnimationFrame，浏览器每帧回调一次的函数）驱动循环；<strong>dt</strong>（delta time，两帧之间的时间间隔）决定这一帧推进多少。时间步长有两种常见策略：</p>' +
        '<ul>' +
        '<li><strong>可变步长（variable dt）：</strong><code>dt = now - last</code>，每帧不同；简单、跟显示刷新率同步；但帧率波动会影响物理稳定性，需要钳制上限。</li>' +
        '<li><strong>固定步长（fixed dt）：</strong>用累加器 <code>acc += dt; while (acc &gt;= h) { step(h); acc -= h; }</code>，<code>h</code> 通常 1/60s；物理确定、可复现；渲染可以用插值平滑。缺点是实现复杂、低帧率时可能一帧跑多次模拟（螺旋死亡），需要限制最大步数。</li>' +
        '</ul>' +
        '<div class="formula">' +
        '可变步长：dt = min( &Delta;t<sub>ms</sub> / 1000, dt<sub>max</sub> )<br>' +
        '固定步长：acc += dt; &nbsp; while (acc &ge; h) { step(h); acc &minus;= h; }' +
        '</div>' +
        '<p><strong>Saltline 的选择：</strong>可变步长 + 50ms 钳制：<code>dt = Math.min(dtMs / 1000, 0.05)</code>。为什么是 0.05s？切后台、断点、<strong>GC</strong>（Garbage Collection，垃圾回收）卡顿可能产生几百毫秒甚至几秒的帧间隔；如果不钳制，一帧会把玩家/子弹推进很远，可能穿过碰撞体（tunneling）。钳制到 50ms 相当于最低 20fps 的模拟步长，超过部分直接丢弃（游戏时间变慢，但不会穿模）。</p>' +
        '<p><code>runFrames(rafSchedule(), ...)</code> 来自 <code>@rasenjs/animation</code>，它负责帧源和 <code>dt</code> 记账（包括隐藏标签页的钳制），心跳回调只负责推进模拟。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是 rAF 给出的帧间隔 <code>dtMs</code>；步骤是①算 <code>frameMs</code> 并更新动态分辨率，②<code>applyResolution()</code> 调整画布尺寸，③把 <code>dtMs</code> 转成秒并钳制到 0.05，④累加 <code>time.value</code>，⑤调用 <code>gameUpdate(dt)</code> 或 <code>showcaseView.update(dt)</code>，⑥同步曝光并记录帧数；输出是推进后的模拟状态和下一帧的渲染数据。</p>' +
        '</div>' +
        T.code(CODE_MAIN_HEARTBEAT, { file: 'examples/saltline/src/main.tsx', lines: '51-66', title: '心跳' }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>帧间隔与 dt 钳制：为什么 dt 要封顶 50ms</h3><span class="demo-hint">variable dt · clamp 0.05s</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="sl-dt-canvas"></canvas><div class="stage-caption"><span>每根柱子 = 一帧：原始帧间隔 vs 实际 dt</span><span id="sl-dt-cap"></span></div></div>' +
        '<div class="controls" id="sl-dt-controls"></div>' +
        '</div>' +
        '<div class="readout" id="sl-dt-readout"></div>' +
        '</div>' +

        '<div class="diagram">' + buildLoopSvg() + '<div class="diagram-caption">一帧的时间线：rAF → 动态分辨率 → 画布尺寸 → dt 钳制 → 模拟 → refs → gfx 重绘 → 合成</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">分步</span><h3>帧循环分步：从 rAF 到屏幕的 10 个步骤</h3><span class="demo-hint">Canvas2D · 可单步 / 自动播放</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="sl-loop-canvas" class="tall"></canvas><div class="stage-caption"><span>当前步骤高亮；下方显示本帧数据流</span><span id="sl-loop-status">步骤 1 / 10</span></div></div>' +
        '<div class="controls" id="sl-loop-controls"></div>' +
        '</div>' +
        '<div class="readout" id="sl-loop-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个演示把一帧拆成 10 步：rAF 触发 → 算 <code>frameMs</code> → <code>dynRes.update</code> → <code>applyResolution</code> → <code>dt</code> 钳制 → <code>time.value += dt</code> → <code>gameUpdate</code> → refs 更新 → gfx 重绘 → 浏览器合成。用滑块或“上一步/下一步”单步观察，也可以打开自动播放；拖动“原始帧间隔”看 50ms 钳制如何影响 <code>dt</code>。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<p>注意 <code>runtime.update(dt)</code> 里的 <code>guard()</code> 和 <code>active</code> 门控：标题画面、暂停、死亡、完成时，玩家/武器/敌人不会更新；但音频、HUD、输入帧末清理仍然运行。这样状态机可以安全地切换，而不会让某个子系统停在半帧状态。</p>' +
        '</div>'
      );

      // ---- Section 3: quality & dynamic resolution ----
      html.push(
        '<div class="prose">' +
        '<h3>三、画质分级与动态分辨率</h3>' +
        '<p><strong>通用做法：</strong>画质预设把一组渲染参数打包（分辨率缩放、<strong>MSAA</strong>（Multisample Anti-Aliasing，多重采样抗锯齿）、阴影贴图尺寸、纹理分辨率、体积光步数、<strong>AO</strong>（Ambient Occlusion，环境光遮蔽）、<strong>Bloom</strong>（泛光：亮部向外扩散的光晕）、运动模糊（快速移动物体的拖影）、雨量等）。动态分辨率（dynamic resolution / adaptive resolution）在运行时根据帧时间调整渲染分辨率缩放，目标是在保持帧率的同时尽量保留画质。常见策略：</p>' +
        '<ul>' +
        '<li>帧时间高于上限 → 降低渲染分辨率；</li>' +
        '<li>帧时间低于下限 → 逐步恢复；</li>' +
        '<li>用滞回带（hysteresis）避免在阈值附近来回抖动；</li>' +
        '<li>降档有冷却/延迟，防止频繁升降；</li>' +
        '<li>分辨率降到下限仍不达标 → 降低画质预设（quality drop）。</li>' +
        '</ul>' +
        '<p><strong>为什么分辨率缩放是最便宜的杠杆：</strong>像素数随缩放平方变化。<code>s = 0.7</code> 时像素数只有 <code>0.49</code>，片元着色器、后处理、体积光、AO 的填充率开销都按像素数缩放；几何/顶点开销基本不变。所以对填充率瓶颈（港口场景的后处理链很重）最有效。</p>' +
        '<div class="formula">' +
        'P = W<sub>css</sub> &middot; H<sub>css</sub> &middot; dpr<sup>2</sup> &middot; s<sup>2</sup><br>' +
        '若 P &gt; B：&nbsp; s&prime; = s &middot; &radic;(B / P)<br>' +
        'w = max(16, round(W<sub>css</sub> &middot; dpr &middot; s&prime;))<br>' +
        'h = max(16, round(H<sub>css</sub> &middot; dpr &middot; s&prime;))' +
        '</div>' +
        '<p>解释：<code>W<sub>css</sub> &times; H<sub>css</sub></code> 是 CSS 逻辑尺寸，<code>dpr</code>（devicePixelRatio，设备像素比：一个 CSS 像素对应多少物理像素）是设备像素比（Saltline 钳制到 2），<code>s</code> 是画质缩放 &times; 动态缩放。像素数按 <code>s<sup>2</sup></code> 增长。预算钳制：要让 <code>P&prime; = P &middot; (s&prime;/s)<sup>2</sup> = B</code>，所以 <code>s&prime;/s = &radic;(B/P)</code>。CSS 尺寸不变，浏览器把较小的 <strong>backing store</strong>（canvas 实际像素缓冲区）放大到视口（双线性上采样：用周围像素插值放大），所以画面变糊但帧率上升。</p>' +
        '<p>例子：1440&times;900、dpr=2、high（scale=1，预算 2.3e6）：<code>P = 2880&times;1800 = 5.184e6</code>，<code>s&prime; = &radic;(2.3/5.184) &asymp; 0.666</code>，backing store &asymp; 1918&times;1199 &asymp; 2.30M 像素。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<h4>Saltline 的预设：config.ts</h4>' +
        '<p><code>QUALITY_PRESETS</code> 有五个预设：<code>test</code>（截图/测试用）、<code>low</code>、<code>medium</code>、<code>high</code>、<code>ultra</code>。每个预设是一组渲染参数的打包：<code>scale</code> 分辨率缩放、<code>msaa</code> 抗锯齿采样数、<code>shadow</code> 阴影贴图尺寸、<code>tex</code> 烘焙纹理分辨率、<code>volSteps</code> 体积光步进次数、<code>ao</code> 环境光遮蔽、<code>planar</code> 平面反射强度、<code>bloom</code> 泛光、<code>motionBlur</code> 运动模糊、<code>rain</code> 雨量。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是预设名；步骤是①把每个渲染参数写进一个对象，②<code>high</code> 和 <code>ultra</code> 只在纹理分辨率、体积光步数、平面反射上拉开差距；输出是 <code>QUALITY_PRESETS</code> 里的一项，供 <code>applyResolution</code> 和 <code>&lt;Post&gt;</code> 读取。</p>' +
        '</div>' +
        qualityTableHtml() +
        T.code(CODE_CONFIG_HIGH_ULTRA, { file: 'examples/saltline/src/config.ts', lines: '103-128', title: 'high / ultra 预设' }) +

        '<div class="prose">' +
        '<p><code>PIXEL_BUDGET</code>（像素预算：后处理渲染目标允许的最大像素数）是后处理渲染目标的像素预算：<code>low: 1e6</code>、<code>medium: 1.5e6</code>、<code>high: 2.3e6</code>、<code>ultra: 3.7e6</code>；<code>test</code> 没有条目，<code>applyResolution()</code> 用 <code>?? 23e5</code> 回退。</p>' +
        '<p><code>chooseQuality(name)</code> 的选择顺序：</p>' +
        '<ol>' +
        '<li>显式 <code>?q=</code> 且存在 → 直接返回该预设。</li>' +
        '<li>移动端 UA 或 <code>maxTouchPoints &gt; 1 &amp;&amp; min(screen.width, screen.height) &lt; 900</code> → <code>low</code>。</li>' +
        '<li>创建临时 WebGL 上下文，读 <code>WEBGL_debug_renderer_info</code> 的 <code>UNMASKED_RENDERER_WEBGL</code>；匹配 <code>SwiftShader|llvmpipe|Software|Mali|Adreno|PowerVR</code> 或 Intel 非 Arc → <code>medium</code>；否则 <code>high</code>。</li>' +
        '<li>用完调用 <code>WEBGL_lose_context</code> 释放临时上下文（浏览器 WebGL 上下文数量有限）。</li>' +
        '<li><code>?shot</code> 默认用 <code>test</code>。</li>' +
        '</ol>' +
        '</div>' +

        '<div class="prose">' +
        '<h4>动态分辨率控制器：createDynamicResolution</h4>' +
        '<p>状态：<code>scale = 1</code>、<code>enabled</code>、<code>acc = 0</code>、<code>n = 0</code>、<code>settle = 3.5</code>、<code>upWait = 4</code>、<code>upDelay = 4</code>、<code>floorHits = 0</code>。</p>' +
        '<p><code>update(dtMs)</code> 的流程：</p>' +
        '<ol>' +
        '<li>如果 disabled 或 <code>dtMs &gt; 1500</code>（切后台/长卡顿）→ 忽略。</li>' +
        '<li><code>settle -= dtMs/1000</code>、<code>upWait -= dtMs/1000</code>；<code>settle &gt; 0</code> 时清空采样窗口并返回。</li>' +
        '<li>累加 <code>acc += dtMs; n++</code>；直到 <code>n &ge; 45</code> 或 <code>acc &ge; 900ms</code> 才计算 <code>avg = acc / n</code>，然后清空窗口。</li>' +
        '<li>决策：</li>' +
        '</ol>' +
        '<div class="formula">' +
        'avg &gt; 21.5 &amp;&amp; scale &gt; 0.6：<br>' +
        '&nbsp;&nbsp;scale = avg &gt; 45 ? 0.6 : max(0.6, scale &minus; (avg &gt; 30 ? 0.2 : 0.1))<br>' +
        '&nbsp;&nbsp;upDelay = min(60, upDelay &times; 2); &nbsp; upWait = upDelay<br>' +
        'avg &lt; 17.4 &amp;&amp; scale &lt; 1 &amp;&amp; upWait &le; 0：<br>' +
        '&nbsp;&nbsp;scale = min(1, scale + 0.1); &nbsp; upWait = 2<br>' +
        'avg &lt; 17.4 &amp;&amp; scale &ge; 1：&nbsp; upDelay = 4<br>' +
        'scale = round(scale &times; 10) / 10' +
        '</div>' +
        '<p>阈值为什么是 17.4 / 21.5：60Hz 一帧 16.67ms；17.4ms 略高于 60Hz 预算（约 57.5fps），21.5ms 约 46.5fps。两者之间是<strong>滞回带</strong>，避免在 60fps 附近反复升降。<code>avg &gt; 26</code> 是触底降档的额外门槛（约 38.5fps），确保不是短暂抖动。</p>' +
        '<p><code>upDelay</code> 指数退避：每次降档翻倍（上限 60s），升档后 <code>upWait = 2s</code>；满分辨率稳定后重置为 4s。这样在持续高负载时不会频繁尝试升档。</p>' +
        '<p>触底与画质降档：如果 <code>scale &le; 0.6</code> 且 <code>avg &gt; 26</code>，<code>floorHits++</code>；连续 2 次触底且有下一档预设时，<code>floorHits = 0</code>、<code>scale = 0.8</code>、<code>settle = 2</code>、<code>upDelay = 4</code>，调用 <code>onQualityDrop(next)</code>。降档链是 <code>ultra → high → medium → low</code>。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是采样窗口算出的平均帧时间 <code>avg</code> 和当前 <code>scale</code>；步骤是①<code>avg &gt; 21.5</code> 时按严重程度降 0.1/0.2/0.6 并指数退避 <code>upDelay</code>，②<code>avg &lt; 17.4</code> 且冷却结束时升 0.1，③<code>scale</code> 取整到 0.1，④<code>scale ≤ 0.6</code> 且 <code>avg &gt; 26</code> 时累计 <code>floorHits</code>，连续 2 次就降画质预设；输出是新的 <code>scale</code> 和是否触发降档。</p>' +
        '</div>' +
        T.code(CODE_QUALITY_UPDATE, { file: 'examples/saltline/src/tools/quality.ts', lines: '77-106', title: '阈值与降档' }) +

        '<div class="diagram">' + buildDynSvg() + '<div class="diagram-caption">动态分辨率：17.4 / 21.5ms 滞回带、0.6 下限、连续 2 次触底触发画质降档</div></div>' +

        '<div class="prose">' +
        '<h4>state.ts 的接线</h4>' +
        '<ul>' +
        '<li><code>postEnabled = params.post !== \'0\'</code>。</li>' +
        '<li><code>dynRes = createDynamicResolution({ enabled: !(params.shot || params.show || params.dynres === \'0\') &amp;&amp; postEnabled, getQualityName: () =&gt; quality.name, onQualityDrop: ... })</code>（在 <code>state.ts</code> 中创建）。</li>' +
        '<li><code>onQualityDrop(next)</code>：<code>Object.assign(quality, QUALITY_PRESETS[next])</code>；调用 <code>globalThis.__saltlineRender?.setQuality?.(preset)</code>（由 <code>&lt;Post&gt;</code> 注册的 <code>renderHook</code>，更新阴影贴图尺寸、阴影更新频率、后处理管线、地面质量）；<code>events.emit(\'quality:auto\', { name: next })</code>。</li>' +
        '<li><code>applyResolution()</code>（<code>state.ts</code>）：<code>dpr = min(devicePixelRatio, 2)</code>；<code>scale = (quality.scale || 1) * dynRes.scale</code>；如果 <code>postEnabled</code>，按预算钳制；<code>w = max(16, round(cssW * dpr * scale))</code>，<code>h</code> 同理；只在尺寸变化时写 <code>canvas.width/height</code>。</li>' +
        '<li>心跳每帧：<code>frameMs = now - lastFrameNow</code>；<code>dynRes.update(frameMs)</code>；<code>applyResolution()</code>。</li>' +
        '<li><code>&lt;Post&gt;</code>（<code>post/component.tsx</code>）：先 <code>installGroundReflection(renderer)</code> 安装平面反射 pre-pass；<code>renderer.enableShadows(computeSunShadowMatrix())</code>；<code>setShadowMapSize(quality.shadow)</code>；<code>setShadowUpdateEveryFrame(quality.name === \'ultra\' || !!params.shot)</code>；<code>createSaltlinePost({ fast })</code>；<code>renderer.setPost(pipeline)</code> 并把 <code>surfaceEnv.tonemap = 0</code>（曝光/色调映射/sRGB 交给后处理链）；<code>fast</code> 在 <code>?shot</code> / <code>?show</code> 下为真；<code>?post=0</code> 时只保留平面反射和阴影，不装后处理管线。</li>' +
        '</ul>' +
        '<p><strong>看懂这段代码：</strong>输入是 CSS 视口尺寸、<code>dpr</code>、画质预设和动态分辨率 <code>scale</code>；步骤是①取 <code>dpr = min(devicePixelRatio, 2)</code>，②算基础缩放 <code>quality.scale * dynRes.scale</code>，③如果后处理开启且像素数超过 <code>PIXEL_BUDGET</code>，用 <code>sqrt(budget / pixels)</code> 再缩小，④算出画布宽高并只在变化时写入 <code>canvas.width/height</code>；输出是实际渲染缓冲尺寸。</p>' +
        '</div>' +
        T.code(CODE_APPLY_RES, { file: 'examples/saltline/src/state.ts', lines: '73-91', title: 'applyResolution' }) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>动态分辨率模拟器：帧时间 → scale → 画质降档</h3><span class="demo-hint">21.5ms / 17.4ms · 0.6 下限 · floorHits</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="sl-dyn-canvas"></canvas><div class="stage-caption"><span>红线 = 帧时间；青线 = scale；紫虚线 = 画质降档</span><span>镜像自 tools/quality.ts</span></div></div>' +
        '<div class="controls" id="sl-dyn-controls"></div>' +
        '</div>' +
        '<div class="readout" id="sl-dyn-readout"></div>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>画质预设与像素预算：分辨率到底降了多少</h3><span class="demo-hint">PIXEL_BUDGET · scale · dpr</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="sl-q-canvas"></canvas><div class="stage-caption"><span>外框 = CSS 视口 × dpr；内框 = 实际渲染缓冲</span><span id="sl-q-cap"></span></div></div>' +
        '<div class="controls" id="sl-q-controls"></div>' +
        '</div>' +
        '<div class="readout" id="sl-q-readout"></div>' +
        '</div>'
      );

      // ---- Section 4: URL params & showcase ----
      html.push(
        '<div class="prose">' +
        '<h3>四、URL 参数与 Showcase 隔离</h3>' +
        '<p><strong>通用做法：</strong>把调试/测试开关做成 URL 参数，而不是改代码：画质预设、固定种子、相机覆盖、关闭某个后处理 pass、隔离某个子系统、基准模式。好处是可复现（同一个 URL 得到同一个场景）、可分享、可自动化截图/性能测试。Showcase / test mode 是“一次只渲染一个子系统”的隔离场景，用来定位问题：材质、关卡、天空、地面、特效、武器、敌人、道具、渲染器、音频。</p>' +
        '<p><strong>Saltline 的做法：</strong><code>state.ts</code> 用 <code>Object.fromEntries(new URLSearchParams(location.search))</code>（<code>URLSearchParams</code> 是浏览器内置的查询字符串解析器）解析参数；<code>?show=</code> 通过 <code>showcases/registry.ts</code> 映射到模块；<code>?bench</code> 或 <code>#bench</code> 强制 <code>noaudio</code> + <code>autostart</code>；<code>?shot</code> 默认画质 <code>test</code> 并关闭动态分辨率；<code>?renderer=webgl2|webgpu|auto</code> 经 <code>tools/renderer-mode.ts</code> 选择渲染后端（<code>main.tsx</code> 在挂载前获取 WebGPU 设备，不可用则回退 WebGL2）。表中的 <strong>RNG</strong> 是 Random Number Generator（随机数生成器）。</p>' +
        '</div>' +
        urlParamsTableHtml() +

        '<div class="prose">' +
        '<p>几个容易忽略的交互：</p>' +
        '<ul>' +
        '<li><code>?bench</code> 或 <code>#bench</code> 强制 <code>noaudio=1</code> 和 <code>autostart=1</code>。</li>' +
        '<li><code>?shot</code> 默认画质 <code>test</code>，关闭动态分辨率，后处理 <code>fast</code> 曝光，阴影每帧更新。</li>' +
        '<li><code>?show=</code> 关闭动态分辨率，在 <code>App.tsx</code> 的 <code>&lt;Scene&gt;</code> 里用 showcase 替换 <code>&lt;GameScene /&gt;</code>，相机用 <code>showcaseView</code>；<code>ground</code> showcase 自带地面，其余 showcase 默认铺 80×80 <code>SHOWCASE_GROUND</code>。</li>' +
        '<li><code>?post=0</code> 关闭后处理链，同时动态分辨率也关闭（<code>postEnabled</code> 为 false）。</li>' +
        '<li><code>?q=</code> 显式预设优先于自动检测；<code>?tex=</code> 覆盖预设的纹理分辨率。</li>' +
        '<li><code>?renderer=webgpu</code> / <code>auto</code> 选择 WebGPU（<code>webgpu.d.ts</code> 引入 <code>@webgpu/types</code>）；后端选择会写入 <code>localStorage</code> 的 <code>saltline:renderer</code>，切换时通过 URL 参数重载。</li>' +
        '<li><code>?dt=</code> 固定模拟步长（秒），用于确定性测试；<code>?seed=</code> / <code>?eseed=</code> 分别控制主 RNG 和敌人 RNG。</li>' +
        '<li><code>?cam=</code> / <code>?fov=</code> / <code>?exposure=</code> 覆盖相机/视野（<strong>FOV</strong>，Field of View，视野角）/曝光；<code>?noground</code> / <code>?gmat=</code> 控制 showcase 地面；<code>?only=</code> 控制 mats showcase 显示哪些材质；<code>?wet=</code> 覆盖湿度；<code>?debugshadow=1</code> 阴影调试。</li>' +
        '</ul>' +
        '<h4>Showcase 隔离：一个子系统，一个相机</h4>' +
        '<p><code>showcases/types.ts</code> 定义契约：每个模块提供 <code>Scene()</code>（画在共享 canvas 里的 JSX 子树）和 <code>view()</code>（相机位置、注视点、可选 FOV、可选每帧 <code>update(dt)</code>）。</p>' +
        '<p><strong>看懂这段代码：</strong><code>ShowcaseView</code> 是相机和每帧钩子的形状（<code>cam</code> 位置、<code>target</code> 注视点、可选 <code>fov</code> 和 <code>update</code>）；<code>ShowcaseModule</code> 是模块的形状（<code>Scene()</code> 返回场景子树，<code>view()</code> 返回相机配置）；输出是每个 showcase 必须实现的接口。</p>' +
        '</div>' +
        T.code(CODE_SHOWCASE_TYPES, { file: 'examples/saltline/src/showcases/types.ts', lines: '14-30', title: 'Showcase 契约' }) +

        '<div class="prose">' +
        '<p><code>registry.ts</code> 显式列出 10 个 showcase：<code>mats</code>、<code>level</code>、<code>backdrop</code>、<code>ground</code>、<code>fx</code>、<code>weapon</code>、<code>enemies</code>、<code>props</code>、<code>render</code>、<code>audio</code>。为什么显式而不是动态标签：Rasen 编译器在编译期解析组件标签，所以注册表必须列出每个模块。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是 <code>?show=</code> 的名字；步骤是①在 <code>SHOWCASES</code> 表里查模块，②找不到就打印警告并返回 <code>null</code>；输出是 <code>ShowcaseModule</code> 或 <code>null</code>（<code>null</code> 时走正常 <code>GameScene</code>）。</p>' +
        '</div>' +
        T.code(CODE_REGISTRY, { file: 'examples/saltline/src/showcases/registry.ts', lines: '21-44', title: 'Showcase 注册表' }) +

        '<div class="prose">' +
        '<p><code>state.ts</code> 里选择 showcase，<code>App.tsx</code> 里分支：</p>' +
        '<p><strong>看懂这段代码：</strong>输入是 URL 参数 <code>params.show</code>；步骤是①<code>getShowcase</code> 查表得到模块，②调用 <code>view()</code> 拿到相机/更新钩子，③在 <code>App.tsx</code> 的 JSX 里根据 <code>showcase</code> 是否存在选择渲染 <code>showcase.Scene()</code> 还是 <code>&lt;GameScene /&gt;</code>，并按 <code>params.noground</code> / <code>showcaseGroundPlane</code> 决定是否铺设 80×80 地面；输出是隔离模式下的场景树。</p>' +
        '</div>' +
        T.code(
          "export const showcase = getShowcase(params.show)\nexport const showcaseView = showcase ? showcase.view() : null",
          { file: 'examples/saltline/src/state.ts', lines: '40-41', title: '选择 showcase' }
        ) +
        T.code(CODE_MAIN_SHOWCASE, { file: 'examples/saltline/src/App.tsx', lines: '79-86', title: 'Scene 分支' }) +

        '<div class="prose">' +
        '<p>心跳里：<code>if (showcaseView) showcaseView.update?.(dt) else gameUpdate(dt)</code>。相机优先级：<code>cameraOverride</code>（<code>?cam=</code>）&gt; <code>showcaseView</code> &gt; <code>gameCameraConfig()</code>；<code>?fov=</code> 覆盖 FOV。动态分辨率：<code>enabled: !(params.shot || params.show || params.dynres === \'0\') &amp;&amp; postEnabled</code>，所以 showcase 模式默认关闭动态分辨率，保证截图/对比稳定。</p>' +
        '</div>' +
        showcaseCardsHtml() +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>Showcase 隔离：一次只渲染一个子系统</h3><span class="demo-hint">Canvas2D · 选择 ?show= 模块</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="sl-show-canvas" class="tall"></canvas><div class="stage-caption"><span>选中模块高亮，其余变暗；右侧显示相机与动态分辨率状态</span><span id="sl-show-status">mats</span></div></div>' +
        '<div class="controls" id="sl-show-controls"></div>' +
        '</div>' +
        '<div class="readout" id="sl-show-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个演示把 <code>?show=</code> 的隔离效果画出来：10 个子系统里只有选中的那个被渲染，其余变暗；右侧显示它的 <code>Scene()</code> 子树、<code>view()</code> 相机和动态分辨率状态（showcase 默认关闭动态分辨率，保证截图稳定）。切换模块或开关地面/后处理，观察隔离范围如何变化。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>URL 参数构造器：不改代码切换测试模式</h3><span class="demo-hint">?q= · ?show= · ?shot · ?dynres=0 …</span></div>' +
        '<div class="demo-body stack">' +
        '<div class="stage">' +
        '<div class="sl-query" id="sl-url-query"></div>' +
        '<div class="arch-detail" id="sl-url-detail"></div>' +
        '</div>' +
        '<div class="controls" id="sl-url-controls"></div>' +
        '</div>' +
        '<div class="readout" id="sl-url-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>术语速查表</h3>' +
        '<p>第一次读到这里如果还有卡住的词，可以回来查这张表。</p>' +
        '</div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">rAF</div><h4>requestAnimationFrame</h4><p>浏览器提供的每帧回调，通常和显示器刷新率同步（60Hz ≈ 16.67ms 一帧）。</p></div>' +
        '<div class="card"><div class="card-tag">dt</div><h4>delta time</h4><p>两帧之间的时间间隔（秒）。可变步长直接用 dt；固定步长用累加器拆成固定小步。</p></div>' +
        '<div class="card"><div class="card-tag">Clamp</div><h4>钳制</h4><p>把数值限制在上下限之间。Saltline 把 dt 钳制到 0.05s，防止卡顿后一帧推进太远穿模。</p></div>' +
        '<div class="card"><div class="card-tag">Tunneling</div><h4>穿模</h4><p>一帧位移太大，物体直接穿过碰撞体。钳制 dt 是最简单的防穿模手段。</p></div>' +
        '<div class="card"><div class="card-tag">MSAA</div><h4>多重采样抗锯齿</h4><p>每个像素取多个采样点，减少几何边缘的锯齿。预设里 0/2/4 表示采样数。</p></div>' +
        '<div class="card"><div class="card-tag">AO</div><h4>环境光遮蔽</h4><p>Ambient Occlusion：缝隙和凹处接收到的环境光更少，用来增强接触阴影。</p></div>' +
        '<div class="card"><div class="card-tag">Bloom</div><h4>泛光</h4><p>让高亮区域向外扩散出光晕，模拟相机镜头的光晕效果。</p></div>' +
        '<div class="card"><div class="card-tag">DPR</div><h4>设备像素比</h4><p>devicePixelRatio：一个 CSS 像素对应多少物理像素。高分屏通常是 2，Saltline 钳制到 2。</p></div>' +
        '<div class="card"><div class="card-tag">Pixel Budget</div><h4>像素预算</h4><p>后处理渲染目标允许的最大像素数。超过预算就按 <code>s′ = s·√(B/P)</code> 缩小分辨率。</p></div>' +
        '<div class="card"><div class="card-tag">Dynamic Resolution</div><h4>动态分辨率</h4><p>根据平均帧时间自动升降渲染分辨率缩放，目标是在帧率和画质之间找平衡。</p></div>' +
        '<div class="card"><div class="card-tag">Hysteresis</div><h4>滞回带</h4><p>升档和降档用不同阈值（17.4ms / 21.5ms），中间区域保持不变，避免在阈值附近来回抖动。</p></div>' +
        '<div class="card"><div class="card-tag">EMA</div><h4>指数移动平均</h4><p>Exponential Moving Average：<code>avg = avg·0.95 + sample·0.05</code>，让帧时间曲线更平滑。</p></div>' +
        '<div class="card"><div class="card-tag">PRNG</div><h4>伪随机数生成器</h4><p>用确定性算法生成看起来随机的数列。mulberry32 是其中一种快速实现，种子相同结果就相同。</p></div>' +
        '<div class="card"><div class="card-tag">Ref / Signal</div><h4>响应式引用</h4><p>一个会自动通知订阅者的变量。模拟写 ref，JSX 读 ref，gfx 订阅后自动重绘。</p></div>' +
        '<div class="card"><div class="card-tag">Event Bus</div><h4>事件总线</h4><p>发布/订阅模式：生产者 emit，消费者 on，用来解耦“发生了什么”和“谁关心”。</p></div>' +
        '<div class="card"><div class="card-tag">Showcase</div><h4>隔离测试模式</h4><p><code>?show=</code> 只渲染一个子系统（材质/关卡/特效…），配独立相机，方便定位问题和截图对比。</p></div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>Saltline 是 three.js 原版的 Rasen 移植：模拟逻辑不变，场景重建为 gfx JSX；几何、纹理、天空、音效全部程序化，天空/表面/贴花着色器都有 GLSL 与 WGSL 孪生实现。</li>' +
        '<li>架构主线：<code>main.tsx</code>（引导/后端/心跳）→ <code>App.tsx</code> + <code>state.ts</code>（根 <code>&lt;Scene&gt;</code> / 共享状态）→ <code>scene.tsx</code>（场景树/UI）→ <code>runtime.ts</code>（单例/update）→ 子系统；<code>flow.ts</code> 管状态机。</li>' +
        '<li>帧循环用可变步长 + 50ms 钳制；<code>runFrames(rafSchedule())</code> 负责帧源与 dt 记账；<code>guard()</code> 隔离子系统错误。</li>' +
        '<li>模拟写响应式 ref，JSX 读 ref；<code>frameTick.value++</code> 让相机 prop 每帧重新求值；事件总线解耦系统。</li>' +
        '<li>画质预设打包 scale / msaa / shadow / tex / volSteps / ao / planar / bloom / motionBlur / rain；像素预算按 <code>s&prime; = s&middot;&radic;(B/P)</code> 钳制。</li>' +
        '<li>动态分辨率：21.5ms 降档、17.4ms 升档、滞回带、0.6 下限、连续 2 次触底降画质；<code>upDelay</code> 指数退避。</li>' +
        '<li>URL 参数是测试/调试接口；<code>?show=</code> 隔离单个子系统，<code>?shot</code> / <code>?bench</code> / <code>?seed=</code> 保证可复现；<code>?renderer=webgl2|webgpu|auto</code> 切换渲染后端。</li>' +
        '</ul></div>'
      );

      return html.join('');
    },

    init: function (root) {
      initArchMap(root);
      initDtDemo(root);
      initDynResDemo(root);
      initQualityDemo(root);
      initUrlDemo(root);
      initLoopDemo(root);
      initRefDemo(root);
      initShowcaseDemo(root);
    },
  });
})();
