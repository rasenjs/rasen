/**
 * 花开富贵 — a 3D Sokoban garden, recreated with Rasen.
 *
 * The original is a three.js scene: an orthographic camera over a brick-walled
 * garden, flagstone floor, terracotta/ivory pots that bloom into peonies, a
 * skinned gardener and a particle burst on every bloom. This port keeps the
 * same simulation and rebuilds the scene as Rasen JSX — merged `<mesh>` boards,
 * a CPU-skinned `<mesh>` gardener, and a reactive HTML overlay.
 */

import { com, setImageAdapter, type Mountable } from '@rasenjs/core'
import { domImageAdapter, mount } from '@rasenjs/dom'
import { rafSchedule, runFrames } from '@rasenjs/animation'
import { ref, useReactiveRuntime } from '@rasenjs/reactive-signals'
import { computeCameraMatrix, getRenderContext, hasRenderContext, type CameraConfig } from '@rasenjs/gfx'
import { Mat4x4f, vec3f } from '@rasenjs/math'
import { loadModels, type Models } from './models'
import { buildFloor, buildWalls } from './board'
import { buildEnvironment, type EnvMesh } from './env'
import { buildPotGeos, Pot, Mark } from './pots'
import { createGardenerRig } from './rig'
import { createParticles } from './particles'
import { createActor, cellPos, type View, type Dir } from './actor'
import { Scene, buildYard, type SceneRefs } from './scene'
import { Ui, type Guide, type PanelState } from './ui'
import { CLASSIC_LEVELS, STORY_LEVELS } from './levels'
import * as G from './game'
import { GameAudio } from './audio'
import './style.css'

useReactiveRuntime()

// --- level list -------------------------------------------------------------

const LEVELS: G.Level[] = [
  ...STORY_LEVELS.map((s) => G.parseLevel(s.id, s.title, s.chapter, s.source, s.level, s.solution)),
  ...CLASSIC_LEVELS.map((src, i) =>
    G.parseLevel(
      `c${i + 1}`,
      `经典 · 第 ${i + 1} 关`,
      Math.floor((4 * i) / CLASSIC_LEVELS.length),
      null,
      src
    )
  ),
]
const LEVEL_MAP = new Map(LEVELS.map((l) => [l.id, l]))

// --- camera -----------------------------------------------------------------

const DEG = Math.PI / 180

function computeCamera(level: G.Level, zoom: boolean, B: number, H: number): CameraConfig {
  const narrow = B < 760 || H < 525
  const portrait = B / H < 0.95
  const dock = document.querySelector('#dock')?.getBoundingClientRect()
  const ve = Math.max(0, H - (dock?.top ?? H)) + 8
  const tools = document.querySelector('.tools')?.getBoundingClientRect()
  const qe = portrait ? (tools?.bottom ?? 0) + 7 : B / H < 1.32 ? Math.min(H * 0.24, 122) : 9
  const D = (zoom ? 62 : narrow ? 57 : level.pots.length >= 8 ? 55 : 50.5) * DEG
  const Ds = Math.max(level.cols, 8.5) / 9
  const Le = Math.max(1, level.rows / 6)
  const edge = 6.95 * Ds
  const front = 3.99 * Le
  const back = 6.63 * Le
  const pe = level.rows / 2
  const Xe = zoom
    ? (pe + 0.26) * Math.sin(D) + 0.65
    : Math.max(
        (3.96 + 3 * (Le - 1)) * Math.sin(D) + 2.66 * Math.cos(D),
        (5.22 + 3 * (Le - 1)) * Math.sin(D) + 3.14 * Math.cos(D)
      )
  const le = zoom ? (pe + 0.26) * Math.sin(D) + 0.1 : front * Math.sin(D) + 0.23
  const Ae = zoom ? level.cols + 0.49 : portrait ? level.cols + 1.05 : Le * 2 + 1.3
  const et = Math.max(H * 0.57, H - qe - ve)
  let Z = Math.max(0.01, Math.min(B / Ae, et / (Xe + le)))
  if (!zoom && !portrait && B / H > 1.43) Z = Math.min(B / (level.cols + 2), Z * 0.992)
  const it = zoom && (portrait || Z < 43)
  if (it) Z = Math.max(Z, Math.min(B / 6.45, et / 4.8, Math.max(55, B / 10.2)))
  const C = B / (2 * Z)
  const E = H / (2 * Z)
  const k = (qe + H - ve) / 2
  const Y = (Xe - le) * 0.5 + (k - H / 2) / Z
  void edge
  void back
  return {
    type: 'orthographic',
    x: 0,
    y: 45 * Math.sin(D),
    z: 45 * Math.cos(D),
    target: { x: 0, y: 0, z: 0 },
    left: -C,
    right: C,
    top: E + Y,
    bottom: -E + Y,
    near: 0.2,
    far: 145,
  }
}

function shadowMatrix(level: G.Level): Mat4x4f {
  const Ds = Math.max(level.cols, 8.5) / 9
  const Le = Math.max(1, level.rows / 6)
  const Xe = Math.max(6.95 * Ds, 6.63 * Le, 3.99 * Le) * 1.49
  const s = Math.max(1, level.cols / 10)
  const eye = vec3f(8 * s, 14 * s, 7.5 * s)
  const view = Mat4x4f.lookAt(eye, vec3f(0, 0, 0), vec3f(0, 1, 0))
  const proj = Mat4x4f.ortho(-Xe, Xe, -Xe, Xe, 0.35, Xe * 5)
  return proj.multiply(view)
}

// --- outer world ------------------------------------------------------------

const envCache = new Map<string, EnvMesh[]>()

/** The grass / stream / trees around the yard — cached per board size + season. */
function envFor(level: G.Level): EnvMesh[] {
  const D = Math.max(level.cols, 8.5) / 9
  const Le = Math.max(1, level.rows / 6)
  const key = `${D.toFixed(3)}|${Le.toFixed(3)}|${level.chapter}`
  let env = envCache.get(key)
  if (!env) {
    env = buildEnvironment(6.95 * D, 3.99 * Le, 6.63 * Le, level.chapter)
    envCache.set(key, env)
  }
  return env
}

// --- app --------------------------------------------------------------------

const App = com((props: { models: Models }): Mountable<HTMLElement> => {
  const models = props.models
  const potGeos = buildPotGeos(models)
  const rig = createGardenerRig(models.gardener)
  const particles = createParticles()
  const audio = new GameAudio()

  const progress = G.loadProgress()
  const level = ref<G.Level>(LEVEL_MAP.get(progress.current) ?? LEVELS[0])
  const state = ref<G.State>(G.initialState(level.value))
  const best = ref(progress.best)
  const traces = ref(progress.traces)
  const sound = ref(progress.sound)
  const reduced = ref(progress.reduced)
  const route = ref(false)
  const zoom = ref(false)
  const panel = ref<PanelState | null>(null)
  const status = ref('')
  const busy = ref(false)
  const fortune = ref(false)
  const arrow = ref<{ dir: string; x: number; y: number } | null>(null)

  const view: View = {
    actor: { x: 0, y: 0.005, z: 0, rotationY: 0, pose: {} },
    pots: [],
    marks: [],
  }

  let pots: Pot[] = []
  let marks: Mark[] = []
  let undoStack: G.State[] = []
  let statusTimer: ReturnType<typeof setTimeout> | null = null
  let fortuneTimer: ReturnType<typeof setTimeout> | null = null
  let shadowRenderer: { enableShadows(matrix: Mat4x4f | null): void } | null = null
  const viewW = ref(window.innerWidth)
  const viewH = ref(window.innerHeight)

  const scene = ref<SceneRefs>({
    view,
    pots,
    marks,
    rig,
    particles,
    level: level.value,
    floorGeo: { vertices: new Float32Array(0) },
    wallGeo: { vertices: new Float32Array(0) },
    yard: [],
    env: [],
    camera: computeCamera(level.value, false, viewW.value, viewH.value),
  })

  const setStatus = (text: string, ms = 2200): void => {
    status.value = text
    if (statusTimer) clearTimeout(statusTimer)
    if (text) statusTimer = setTimeout(() => (status.value = ''), ms)
  }

  const guide = (): Guide | null => {
    const lv = level.value
    const st = state.value
    if (st.won || busy.value) return null
    if (G.isDeadlocked(lv, st)) return { text: '花盆被卡住了，撤销几步试试' }
    if (lv.id === 's1' && st.steps === 0) return { text: '向右走两步 ', bold: '→ →', tail: '　把花盆搬到花印上' }
    if (lv.id === 's1' && st.steps === 1 && st.pushes) return { text: '再往右一步 ', bold: '→', tail: '　让牡丹开花' }
    if (lv.id === 's2' && !st.steps) return { text: '点地砖绕到花盆后面，换个方向搬' }
    if (lv.id === 's5' && !st.steps) return { text: '已经开花的盆也可以移动' }
    return null
  }

  const refreshCamera = (): void => {
    viewW.value = window.innerWidth
    viewH.value = window.innerHeight
    scene.value.camera = computeCamera(level.value, zoom.value, viewW.value, viewH.value)
  }

  const resolveRenderer = (): void => {
    if (shadowRenderer) return
    for (const el of document.querySelectorAll('canvas')) {
      const gl = el.getContext('webgl2')
      if (gl && hasRenderContext(gl)) {
        shadowRenderer = getRenderContext(gl)
        return
      }
    }
  }

  const actor = createActor(view, {
    onStep: () => audio.play('step'),
    onLift: () => audio.play('lift'),
    onDrop: () => audio.play('drop'),
    onBloom: () => {
      audio.play('bloom')
      if (!reduced.value) {
        fortune.value = true
        if (fortuneTimer) clearTimeout(fortuneTimer)
        fortuneTimer = setTimeout(() => (fortune.value = false), 1150)
      }
    },
    onBump: () => audio.play('bump'),
    onFinished: () => {
      if (state.value.won) return
      setStatus('')
    },
    onComplete: () => {
      const lvl = level.value
      const st = state.value
      G.recordBest(progress, lvl.id, st)
      best.value = { ...progress.best }
      traces.value = { ...progress.traces }
      G.saveProgress(progress)
      audio.play('win')
      panel.value = { view: 'win', win: { level: lvl, state: st } }
    },
    onBurst: (x, y, z) => particles.burst(x, y, z),
    onPotBloom: (i, amount) => pots[i]?.bloom(amount),
    onMarkBloom: (i, amount) => marks[i]?.bloom(amount),
    onContinueCarry: (dir) => {
      if ((queue[0] ?? heldDir()) !== dir) return false
      const next = G.move(level.value, state.value, dir)
      if (!next || next.pushes === state.value.pushes) return false
      if (queue[0] === dir) queue.shift()
      undoStack.push(state.value)
      state.value = next
      actor.start(next, true)
      return true
    },
  })

  const loadLevel = (id: string, keep = false): void => {
    const lvl = LEVEL_MAP.get(id)
    if (!lvl) return
    level.value = lvl
    const st = G.initialState(lvl)
    state.value = st
    undoStack = []
    progress.current = id
    G.saveProgress(progress)

    const floorGeo = buildFloor(lvl, models.flagstones)
    const wallGeo = buildWalls(lvl)
    const yard = buildYard(models, lvl)
    const env = envFor(lvl)
    pots = lvl.pots.map((_, i) => new Pot(i % 3 === 1 ? potGeos.ivory : potGeos.terracotta))
    marks = lvl.goals.map((cell) => {
      const m = new Mark(models.target, models.seal)
      const [x, z] = cellPos(lvl, cell)
      m.x = x
      m.z = z - (lvl.walls.includes(cell + lvl.cols) ? 0.035 : 0)
      return m
    })
    view.pots = pots.map((p) => p.view)
    view.marks = marks.map(() => ({ amount: 0 }))
    actor.reset(lvl, st, view.pots)
    particles.clear()
    arrow.value = null
    fortune.value = false
    if (!keep) panel.value = null

    scene.value = {
      view,
      pots,
      marks,
      rig,
      particles,
      level: lvl,
      floorGeo,
      wallGeo,
      yard,
      env,
      camera: computeCamera(lvl, zoom.value, viewW.value, viewH.value),
    }
    resolveRenderer()
    shadowRenderer?.enableShadows(shadowMatrix(lvl))
  }

  /** Held direction (keyboard or D-pad) — auto-repeats after 303ms. */
  let held: { dir: Dir; start: number; push: boolean } | null = null
  /** Directions queued while the actor is busy (max 3). */
  let queue: Dir[] = []

  const heldDir = (): Dir | null =>
    held && performance.now() - held.start > 303 ? held.dir : null

  const doMove = (dir: Dir, continuous = false, auto = false): boolean => {
    if (state.value.won || panel.value) return false
    const next = G.move(level.value, state.value, dir)
    if (!next) {
      if (!auto) {
        actor.bump()
        const target = G.cellInDir(level.value, state.value.player, dir)
        setStatus(
          state.value.pots.includes(target) ? '花盆前面要留一块空地砖' : '红砖墙挡路，换个方向试试',
          1450
        )
      }
      held = null
      return false
    }
    setStatus('')
    undoStack.push(state.value)
    state.value = next
    actor.start(next, continuous)
    return true
  }

  const tryMove = (dir: Dir, isHeld = false): void => {
    if (panel.value || state.value.won) return
    if (isHeld) {
      held = {
        dir,
        start: performance.now(),
        push: state.value.pots.includes(G.cellInDir(level.value, state.value.player, dir)),
      }
    }
    if (actor.busy) {
      if (queue.length < 3) queue.push(dir)
      return
    }
    doMove(dir)
  }

  const undo = (): void => {
    if (actor.busy || !undoStack.length) return
    const prev = undoStack.pop()!
    state.value = prev
    audio.play('undo')
    actor.reset(level.value, prev, view.pots)
  }

  const hint = (): void => {
    if (actor.busy || state.value.won) return
    if (G.isDeadlocked(level.value, state.value)) {
      setStatus('已经没有通路，先撤销再找方向吧')
      return
    }
    setStatus('正在找下一步…')
    const solution = G.solve(level.value, state.value, { maxMs: 1050, maxNodes: 31000, weight: 2 })
    if (!solution) {
      setStatus('暂时没找到路线，试试先把墙角的路留出来。', 3500)
      return
    }
    const dir = solution[0] as Dir
    const next = G.move(level.value, state.value, dir)
    if (!next) return
    const [x, z] = cellPos(level.value, next.player)
    arrow.value = { dir, x, y: z }
    const names: Record<string, string> = { L: '左', R: '右', D: '下', U: '上' }
    setStatus(`向${names[dir]}${state.value.pots.includes(next.player) ? '搬一盆花' : '走一格'}  ${dir}`, 4000)
  }

  const onAction = (action: string, id?: string): void => {
    audio.unlock()
    if (action !== 'sound' && action !== 'undo') audio.play('tap')
    switch (action) {
      case 'close':
        if (state.value.won && !actor.busy) {
          panel.value = { view: 'win', win: { level: level.value, state: state.value } }
        } else {
          panel.value = null
        }
        break
      case 'levels':
        panel.value = { view: 'levels', tab: level.value.id[0] as 's' | 'c' }
        break
      case 'classic-list':
        panel.value = { view: 'levels', tab: 'c' }
        break
      case 'story-list':
        panel.value = { view: 'levels', tab: 's' }
        break
      case 'load':
        if (id) loadLevel(id)
        break
      case 'next': {
        const n = Number(level.value.id.slice(1)) + 1
        loadLevel(`${level.value.id[0]}${n}`)
        break
      }
      case 'again':
        loadLevel(level.value.id)
        break
      case 'undo':
        undo()
        break
      case 'restart':
        panel.value = { view: 'restart' }
        break
      case 'help':
        panel.value = { view: 'help' }
        break
      case 'album':
        panel.value = { view: 'album' }
        break
      case 'photo':
        panel.value = { view: 'photo', photo: Number(id) }
        break
      case 'ending':
        panel.value = { view: 'photo', photo: 4 }
        break
      case 'hint':
        hint()
        break
      case 'sound':
        sound.value = !sound.value
        progress.sound = sound.value
        audio.setEnabled(sound.value)
        G.saveProgress(progress)
        break
      case 'route':
        route.value = !route.value
        setStatus(route.value ? '带绿点的石板都能走到，点一下就能走过去' : '已收起路线', 1900)
        break
      case 'zoom':
        zoom.value = !zoom.value
        refreshCamera()
        break
    }
  }

  const onDirDown = (dir: Dir): void => {
    audio.unlock()
    tryMove(dir, true)
  }

  const onDirUp = (): void => {
    held = null
  }

  const onReduced = (v: boolean): void => {
    reduced.value = v
    progress.reduced = v
    actor.setReduced(v)
    G.saveProgress(progress)
  }

  // --- input ---------------------------------------------------------------

  const KEY_DIR: Record<string, Dir> = {
    ArrowUp: 'U', KeyW: 'U',
    ArrowRight: 'R', KeyD: 'R',
    ArrowDown: 'D', KeyS: 'D',
    ArrowLeft: 'L', KeyA: 'L',
  }

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.altKey || e.ctrlKey) return
    audio.unlock()
    if (panel.value) {
      if (e.code === 'Escape' && panel.value.view !== 'win') {
        e.preventDefault()
        onAction('close')
      }
      return
    }
    const dir = KEY_DIR[e.code]
    const action: string | undefined = {
      KeyZ: 'undo', KeyR: 'restart', KeyH: 'hint', KeyP: 'route', KeyF: 'zoom', Escape: 'help', KeyM: 'sound',
    }[e.code]
    if (!dir && !action) return
    e.preventDefault()
    if (e.repeat) return
    if (dir) tryMove(dir, true)
    else if (action) onAction(action)
  })

  window.addEventListener('keyup', (e) => {
    const dir = KEY_DIR[e.code]
    if (dir && held?.dir === dir) held = null
  })

  window.addEventListener('resize', () => {
    refreshCamera()
  })

  // --- game loop -----------------------------------------------------------

  let last = performance.now()
  runFrames(rafSchedule(), (dtMs) => {
    const dt = Math.min(0.125, dtMs / 1000)
    if (panel.value) return
    actor.tick(dt)
    busy.value = actor.busy
    rig.pose(view.actor.pose)
    particles.update(dt)
    // Queued direction, then held-direction auto-repeat (after 303ms).
    if (!actor.busy && !state.value.won) {
      if (queue.length) {
        const dir = queue.shift()!
        doMove(dir)
      } else {
        const dir = heldDir()
        if (dir) {
          if (!held?.push && state.value.pots.includes(G.cellInDir(level.value, state.value.player, dir))) {
            held = null
          } else {
            doMove(dir, false, true)
          }
        }
      }
    }
    last = performance.now()
  })
  void last

  // --- pointer input on the canvas -----------------------------------------

  const pick = (clientX: number, clientY: number): number => {
    const canvas = document.getElementById('garden')
    if (!canvas) return -1
    const rect = canvas.getBoundingClientRect()
    const lvl = level.value
    const cam = scene.value.camera as Extract<CameraConfig, { type: 'orthographic' }>
    const { projection, view: viewM } = computeMatrices(cam, rect.width, rect.height)
    const inv = projection.multiply(viewM).invert()
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2
    const near = inv.transformPoint(vec3f(nx, ny, -1))
    const far = inv.transformPoint(vec3f(nx, ny, 1))
    const dx = far.x - near.x, dy = far.y - near.y, dz = far.z - near.z
    if (Math.abs(dy) < 1e-6) return -1
    const t = -near.y / dy
    const wx = near.x + dx * t
    const wz = near.z + dz * t
    const col = Math.floor(wx + lvl.cols / 2)
    const row = Math.floor(wz + lvl.rows / 2)
    if (col < 0 || row < 0 || col >= lvl.cols || row >= lvl.rows) return -1
    return row * lvl.cols + col
  }

  let swipe: [number, number] | null = null

  const bindCanvas = (): void => {
    const canvas = document.getElementById('garden')
    if (!canvas) return
    canvas.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary || e.button !== 0) return
      swipe = [e.clientX, e.clientY]
      canvas.setPointerCapture(e.pointerId)
    })
    canvas.addEventListener('pointerup', (e) => {
      if (!swipe || !e.isPrimary) return
      const dx = e.clientX - swipe[0]
      const dy = e.clientY - swipe[1]
      swipe = null
      if (Math.max(Math.abs(dx), Math.abs(dy)) > 20) {
        tryMove(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : dy > 0 ? 'D' : 'U')
      } else {
        const cell = pick(e.clientX, e.clientY)
        if (cell >= 0) tapCell(cell)
      }
    })
    canvas.addEventListener('pointercancel', () => (swipe = null))
  }

  const tapCell = (cell: number): void => {
    if (actor.busy || state.value.won || panel.value) return
    const lvl = level.value
    const st = state.value
    const paths = G.reachablePaths(lvl, st)
    const path = paths.get(cell)
    if (path === undefined) {
      if (lvl.walls.includes(cell)) setStatus('红砖是墙，请点浅色地砖', 1350)
      else if (lvl.floor.includes(cell)) setStatus('这条路暂时被花盆挡住了', 1400)
      else setStatus('点地砖走过去，点身旁的花盆向前搬')
      return
    }
    if (!path) {
      setStatus('点地砖走过去，点身旁的花盆向前搬')
      return
    }
    for (const ch of path) {
      const next = G.move(lvl, state.value, ch)
      if (!next) break
      undoStack.push(state.value)
      state.value = next
      actor.start(next, true)
    }
  }

  // Bind after the canvas mounts.
  queueMicrotask(() => {
    bindCanvas()
    loadLevel(level.value.id, true)
    audio.setEnabled(sound.value)
    actor.setReduced(reduced.value)
  })

  return (
    <main id="game" aria-label="花开富贵 3D 推箱子">
      <Scene scene={() => scene.value} width={() => viewW.value} height={() => viewH.value} />
      <Ui
        level={() => level.value}
        state={() => state.value}
        best={() => best.value}
        traces={() => traces.value}
        sound={() => sound.value}
        reduced={() => reduced.value}
        route={() => route.value}
        zoom={() => zoom.value}
        panel={() => panel.value}
        status={() => status.value}
        guide={() => guide()}
        fortune={() => fortune.value}
        arrow={() => arrow.value}
        onAction={onAction}
        onDir={(d) => tryMove(d)}
        onDirDown={onDirDown}
        onDirUp={onDirUp}
        onReduced={onReduced}
      />
    </main>
  )
})

function computeMatrices(cam: Extract<CameraConfig, { type: 'orthographic' }>, w: number, h: number) {
  return computeCameraMatrix(cam, w, h)
}

// --- bootstrap --------------------------------------------------------------

const container = document.getElementById('app') ?? document.body

// Models are loaded before `<canvas>` mounts, so register the browser image
// decoder up front — otherwise embedded GLB textures decode to nothing.
setImageAdapter(domImageAdapter)

loadModels((loaded, total) => {
  const bar = document.getElementById('loadBar')
  if (bar) bar.style.width = `${4 + (loaded / total) * 91}%`
  const text = document.getElementById('loadText')
  if (text && loaded / total > 0.65) text.textContent = '花婶来啦…'
})
  .then((models) => {
    mount(App({ models }), container)
    const bar = document.getElementById('loadBar')
    if (bar) bar.style.width = '100%'
    const loading = document.getElementById('loading')
    if (loading) {
      loading.style.opacity = '0'
      loading.style.pointerEvents = 'none'
      setTimeout(() => (loading.hidden = true), 395)
    }
  })
  .catch((err) => {
    console.error(err)
    const text = document.getElementById('loadText')
    if (text) text.textContent = '小院暂时没有打开。请使用支持 WebGL 2 的浏览器，并检查资源是否加载完整。'
  })
