/**
 * Ember Trail — an endless three-lane runner, recreated with Rasen.
 *
 * The original is a three.js scene: a procedurally generated bridge, a
 * low-poly courier, sliding crates that spit fireballs, and a warm fogged
 * sunset. This port keeps the same simulation and rebuilds the scene as Rasen
 * JSX — `<group>` hierarchies for the courier and the crates, baked `<mesh>`
 * chunks for the bridge, and one `<mesh>` per ember.
 */

import { com, type Mountable } from '@rasenjs/core'
import { mount, when } from '@rasenjs/dom'
import { rafSchedule, runFrames } from '@rasenjs/animation'
import { computed, ref } from '@rasenjs/reactive-signals'
import { useReactiveRuntime } from '@rasenjs/reactive-signals'
import { each, getRenderContext, hasRenderContext, type CameraConfig } from '@rasenjs/gfx'
import { Mat4x4f, vec3f } from '@rasenjs/math'
import { linear, unitBox, unitDisc, unitFlake, unitRock } from './geometry'
import { createFlameTexture, createGlowTexture, createWoodTexture } from './textures'
import { FlameOverlay } from './flame'
import { createSkyTexture } from './sky'
import { EmberAudio } from './audio'
import * as G from './game'
import { LANTERN_ROWS, lanternWorld, path, yaw } from './track'
import { Player, playerX, playerZ, updatePlayer } from './player'
import './style.css'

useReactiveRuntime()

// --- view state ------------------------------------------------------------

const viewW = ref(window.innerWidth)
const viewH = ref(window.innerHeight)
const camX = ref(0)
const camY = ref(4.55)
const camZ = ref(6.35)
const targetX = ref(0)
const targetY = ref(1.53)
const targetZ = ref(-6)
const hitFlash = ref(0)
/** Decaying 0..1 impulse that shakes the camera on impact. */
const shake = ref(0)
/** Wall clock for the burn overlay — it keeps running after the run ends. */
const burnTime = ref(0)
const audible = ref(false)

const audio = new EmberAudio((on) => {
  audible.value = on
})

/**
 * Reactive TEXT must be a ref, not a getter.
 *
 * A function child is a component — the DOM host calls it once with the host
 * element and keeps whatever it returns. Only a ref child gets a `bindText`
 * subscription, so `{() => String(score.value)}` renders once and then freezes.
 * `computed` is both a ref and a callable, so it takes the reactive path.
 */
const scoreText = computed(() => String(G.score.value))
const reasonText = computed(() => G.deathReason.value)
const pausedText = computed(() => (G.paused.value ? 'PAUSED' : ''))

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt))
}

function updateCamera(): void {
  const sv = G.s.value
  const xv = G.x.value
  const aspect = viewW.value / viewH.value
  const back = aspect < 1 ? 7.3 : 6.35
  camX.value = path(sv - back) + xv * 0.46
  camY.value = 4.55
  camZ.value = -sv + back
  targetX.value = path(sv + 6) + xv * 0.39
  targetY.value = 1.53
  targetZ.value = -sv - 6
}

// --- scene pieces ----------------------------------------------------------

const FIRE_FILL = [linear(0xff3912), linear(0xff9b08), linear(0xfff5ad)]
const EMBER_FILL = [linear(0xffb12c), linear(0xff4e17), linear(0xffec8a)]

// Crate palette (sRGB hex → linear, see `linear`).
const CRATE_INK = linear(0x251a32)
const CRATE_RED = linear(0xe23c1e)
const CRATE_CHEVRON = linear(0xffe794)
const CRATE_GOLD = linear(0xffa52e)
const CRATE_LID = linear(0xc72c17)
const SHADOW_FILL = linear(0x230d2a)
const EMBER_COUNT = 260

/** The fireball's three nested cores: [z, radius, depth, colour index]. */
const FIRE_CORE: Array<[number, number, number, number]> = [
  [0, 0.49, 0.49, 0],
  [0.21, 0.42, 0.36, 1],
  [0.39, 0.3, 0.23, 2],
]

const SPARKS = Array.from({ length: 10 }, (_, j) => j)
const EMBERS = Array.from({ length: EMBER_COUNT }, (_, i) => i)
/** Flame tongues trailing the fireball, nearest first. */
const TRAIL = Array.from({ length: 4 }, (_, k) => k)
const LANTERN_SIDES = [-1, 1]

// Glow sprites are computed once at module load — no image assets.
const WOOD = createWoodTexture()

/**
 * The wood map TILES (the deck is 3.7 tiles wide) and is viewed at a grazing
 * angle, so it needs REPEAT + trilinear mipmaps. The renderer's defaults are
 * CLAMP_TO_EDGE + NEAREST — right for pixel-art atlases, wrong here: clamping
 * stretched one tile across the whole bridge.
 */
const WOOD_TEXTURE = {
  wrapS: 0x2901, // REPEAT
  wrapT: 0x2901,
  minFilter: 0x2703, // LINEAR_MIPMAP_LINEAR
  magFilter: 0x2601, // LINEAR
} as const
const GLOW_FIRE = createGlowTexture(255, 186, 108)
const GLOW_LANTERN = createGlowTexture(255, 214, 140)
const FLAME = createFlameTexture()

const svgUri = (svg: string): string => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
const LOGO = svgUri(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 54 46"><circle cx="29" cy="21" r="19" fill="#f53e26"/><path fill="#fff" d="M0 40 17 19l4 4L30 9l24 31-21-15 4 8-9-7-12 13 3-10Z"/></svg>',
)
const SOUND_ON = svgUri(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h4l5-4v14l-5-4H3Z"/><path d="M16 8Q20 12 16 16M19 5Q25 12 19 19"/></svg>',
)
const SOUND_OFF = svgUri(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h4l5-4v14l-5-4H3Z"/><path d="m16 10 5 5m0-5-5 5"/></svg>',
)

/** One crate: a dark box with a red face, a chevron and gold corner posts. */
function Crate(props: { hazard: G.Hazard }) {
  const h = props.hazard
  return (
    <group x={h.crateX} y={0} z={h.crateZ} rotationY={h.crateYaw}>
      <mesh geometry={unitBox} fill={CRATE_INK} y={0.56} scaleX={1.83} scaleY={1.12} scaleZ={0.81} />
      <mesh geometry={unitBox} fill={CRATE_RED} y={0.57} z={0.42} scaleX={1.67} scaleY={0.84} scaleZ={0.06} />
      <mesh geometry={unitBox} fill={CRATE_CHEVRON} unlit x={-0.29} y={0.58} z={0.47} scaleX={0.74} scaleY={0.175} scaleZ={0.04} rotationZ={0.66} />
      <mesh geometry={unitBox} fill={CRATE_CHEVRON} unlit x={0.29} y={0.58} z={0.47} scaleX={0.74} scaleY={0.175} scaleZ={0.04} rotationZ={-0.66} />
      <mesh geometry={unitBox} fill={CRATE_GOLD} x={-0.81} y={0.6} scaleX={0.09} scaleY={1.19} scaleZ={0.89} />
      <mesh geometry={unitBox} fill={CRATE_GOLD} x={0.81} y={0.6} scaleX={0.09} scaleY={1.19} scaleZ={0.89} />
      <mesh geometry={unitBox} fill={CRATE_LID} y={1.14} scaleX={1.95} scaleY={0.09} scaleZ={0.92} />
    </group>
  )
}

/**
 * The fireball a crate spits: three nested cores plus ten orbiting sparks.
 *
 * The original keeps the ball in track coordinates so it stays in lane on the
 * bends; the group carries that transform and every child is a plain `<mesh>`.
 */
function Fireball(props: { hazard: G.Hazard }) {
  const h = props.hazard

  const sparkAngle = (j: number) => j * 2.4 + G.time.value * 4
  const sparkT = (j: number) => (G.time.value * 2 + j * 0.1) % 1
  const sparkRadius = (j: number) => (h.launched ? 0.48 * (1 - sparkT(j)) : 0.63)

  // The halo breathes so the ball reads as burning rather than as a solid.
  const halo = () => 2.45 + 0.32 * Math.sin(G.time.value * 17) + 0.12 * Math.sin(G.time.value * 41)

  return (
    <group
      x={h.ballX}
      y={h.ballY}
      z={h.ballZ}
      rotationY={h.ballRotY}
      scaleX={h.ballScale}
      scaleY={h.ballScale}
      scaleZ={h.ballScale}
      visible={h.ballVisible}
    >
      {/* Light: an additive halo that always faces the camera. */}
      <billboard
        texture={GLOW_FIRE}
        mode="full"
        blendMode="additive"
        width={halo}
        height={halo}
        opacity={0.85}
      />

      {/*
        The flame body: three tongues stacked around the core, each taller than
        it is wide and slightly offset, so the ball reads as burning rather
        than as a lit polygon. They only appear once the ball is in flight.
      */}
      {TRAIL.map((k) => (
        <billboard
          texture={FLAME}
          mode="full"
          blendMode="additive"
          z={0.12 - k * 0.16}
          width={() => (h.launched ? 1.5 - k * 0.3 : 0)}
          height={() => (h.launched ? 2.1 - k * 0.42 : 0)}
          opacity={() => 0.42 - k * 0.08}
        />
      ))}

      {/* Core: three churning shells, each spinning at its own rate. */}
      {FIRE_CORE.map(([z, r, d, ci]) => (
        <mesh
          geometry={unitRock}
          fill={FIRE_FILL[ci]}
          unlit
          castShadow={false}
          z={z}
          rotationX={() => G.time.value * (1.4 + ci * 0.9)}
          rotationZ={() => G.time.value * (2.1 + ci * 1.3)}
          scaleX={r}
          scaleY={r}
          scaleZ={d}
        />
      ))}

      {SPARKS.map((j) => (
        <mesh
          geometry={unitRock}
          fill={FIRE_FILL[j % 3]}
          unlit
          castShadow={false}
          x={() => sparkRadius(j) * Math.sin(sparkAngle(j))}
          y={() => sparkRadius(j) * Math.cos(sparkAngle(j)) + 0.22 * sparkT(j)}
          z={() => (h.launched ? -0.2 - sparkT(j) * 1.55 : 0)}
          scaleX={0.09}
          scaleY={0.09}
          scaleZ={() => (h.launched ? 0.38 * (1 - sparkT(j)) : 0.11)}
        />
      ))}
    </group>
  )
}

/**
 * The warm bloom around every lantern on the bridge.
 *
 * The lanterns themselves are baked into the chunk mesh (one draw for the whole
 * chunk), so their light is a separate additive sprite that follows the chunk
 * slot's index — recycling a chunk moves its glows with it.
 */
function LanternGlows() {
  return (
    <>
      {G.chunkSlots.map((slot) =>
        LANTERN_ROWS.map((row) =>
          LANTERN_SIDES.map((k) => (
            <billboard
              texture={GLOW_LANTERN}
              mode="full"
              blendMode="additive"
              x={() => lanternWorld(slot.n.value, row, k).x}
              y={() => lanternWorld(slot.n.value, row, k).y}
              z={() => lanternWorld(slot.n.value, row, k).z}
              width={1.75}
              height={1.75}
              opacity={0.36}
            />
          )),
        ),
      )}
    </>
  )
}

/** Drifting embers: 260 unlit flakes that wrap around the runner. */
function Embers() {
  const flakeZ = (i: number, sv: number) => ((i * 3.757 + sv) % 42) - 36

  return (
    <>
      {EMBERS.map((i) => (
        <mesh
          geometry={unitFlake}
          fill={EMBER_FILL[i % 3]}
          unlit
          castShadow={false}
          x={() => {
            const sv = G.s.value
            return path(sv - flakeZ(i, sv)) + Math.sin(i * 71) * 10 + Math.sin(G.time.value + i)
          }}
          y={() => 12 - ((i * 1.7 + G.time.value * 1.5) % 13)}
          z={() => flakeZ(i, G.s.value) - G.s.value}
          rotationX={() => i + G.time.value * 3}
          rotationY={i}
          rotationZ={() => G.time.value + i}
          scaleX={0.062}
          scaleY={0.016}
          scaleZ={0.115}
        />
      ))}
    </>
  )
}

/** The soft blob under the courier. */
function Shadow() {
  return (
    <mesh
      geometry={unitDisc}
      fill={SHADOW_FILL}
      opacity={0.46}
      depthWrite={false}
      x={playerX}
      y={0.045}
      z={playerZ}
      scaleX={0.56}
      scaleY={1}
      scaleZ={0.69}
    />
  )
}

/**
 * The five baked bridge chunks.
 *
 * Each chunk is two draws: the wood (deck, rails, torii) with the procedural
 * grain multiplied by its vertex colours, and the flat detail (lantern paper,
 * rocks, maples, petals) which must not pick the grain up.
 */
function Chunks() {
  return (
    <>
      {G.chunkSlots.map((slot) => (
        <>
          <mesh
            geometry={slot.wood}
            texture={WOOD}
            textureOptions={WOOD_TEXTURE}
            vertexColors={() => slot.wood.value.vertexColors}
          />
          <mesh geometry={slot.detail} vertexColors={() => slot.detail.value.vertexColors} />
        </>
      ))}
    </>
  )
}

/** The distant mountain ring — unlit, unfogged, pinned to the camera. */
function Mountains() {
  return (
    <mesh
      geometry={G.mountains}
      vertexColors={G.mountains.vertexColors}
      unlit
      fog={false}
      x={camX}
      y={camY}
      z={camZ}
    />
  )
}

// --- app -------------------------------------------------------------------

const App = com((): Mountable<HTMLElement> => {
  const sky = createSkyTexture()

  const camera = (): CameraConfig => {
    const aspect = viewW.value / viewH.value
    return {
      type: 'perspective',
      x: camX.value,
      y: camY.value,
      z: camZ.value,
      target: { x: targetX.value, y: targetY.value, z: targetZ.value },
      fov: ((aspect < 1 ? 72 : 58) * Math.PI) / 180,
      near: 0.08,
      far: 220,
    }
  }

  const skyPosition = () => ({ x: camX.value, y: camY.value, z: camZ.value })

  return (
    <div className="ember-root">
      <canvas
        className="ember-canvas"
        width={viewW}
        height={viewH}
        contextType="webgl2"
        camera={camera}
        contextOptions={{ preserveDrawingBuffer: true, antialias: true }}
        style={() => {
          const k = shake.value
          if (k <= 0) return { transform: 'none' }
          // Quadratic falloff: a hard jolt that settles quickly.
          const amp = k * k * 16
          const t = G.time.value * 95
          return {
            transform: `translate(${Math.sin(t) * amp}px, ${Math.cos(t * 1.37) * amp}px) scale(1.04)`,
          }
        }}
        renderOptions={{
          clearColor: '#ffb175',
          continuousRender: true,
          colorSpace: 'srgb',
          fog: { color: linear(0xffb183), density: 0.026, afterTonemap: true },
          // HemisphereLight(0xfff1ef, 0xffa5bd, 1.74) + DirectionalLight(0xffe0a5, 2.1)
          // from the original, converted to linear and divided by PI.
          lighting: {
            ambient: [0.86, 0.79, 0.77],
            ground: [0.62, 0.38, 0.42],
            sun: 0.9,
            direction: [-0.485, 0.727, -0.485],
          },
        }}
      >
        <skybox texture={sky} radius={160} position={skyPosition} />
        <Chunks />
        <LanternGlows />
        <Mountains />
        {each(G.hazards, (h) => (
          <Crate hazard={h} />
        ))}
        {each(G.hazards, (h) => (
          <Fireball hazard={h} />
        ))}
        <Player />
        <Embers />
        <Shadow />
      </canvas>

      <header class="ember-header">
        <div class="ember-title">
          <span class="ember-logo" style={{ backgroundImage: LOGO }} />
          <span>EMBER TRAIL</span>
        </div>
        {/*
          The credit is one link: logo and text are a single anchor, so the
          whole badge is clickable (the header itself is pointer-events: none,
          the anchor opts back in).
        */}
        <a class="ember-by" href="https://rasenjs.com" target="_blank" rel="noreferrer">
          <span class="ember-by-label">by</span>
          <img class="ember-by-logo" src="./rasen-logo.svg" alt="" width="18" height="18" />
          <span class="ember-by-name">Rasen.js</span>
        </a>
      </header>

      <output class="ember-score">
        <span class="ember-score-label">得分</span>
        <span>{scoreText}</span>
      </output>

      <button
        class={() => (G.paused.value ? 'ember-icon ember-pause play' : 'ember-icon ember-pause')}
        aria-label="Pause"
        onClick={togglePause}
      />

      <button
        class={() => (audible.value ? 'ember-icon ember-sound audible' : 'ember-icon ember-sound')}
        aria-label="Sound"
        onClick={toggleSound}
      >
        <span
          class="ember-sound-icon"
          style={() => ({ backgroundImage: audible.value ? SOUND_ON : SOUND_OFF })}
        />
      </button>

      <footer class="ember-footer">
        <kbd>←</kbd>
        <kbd>→</kbd>
        <b>左右换道</b>
      </footer>

      <div class="ember-msg">{pausedText}</div>
      <div class="ember-hit" style={() => ({ opacity: hitFlash.value })} />


      {when({
        condition: () => G.dead.value,
        then: () => (
          <div class="ember-end">
            <strong>GAME OVER</strong>
            <div class="ember-result">
              本局得分 <span class="ember-total">{scoreText}</span>
            </div>
            <span class="ember-reason">{reasonText}</span>
            <button class="ember-retry" onClick={retry}>
              ↻　再跑一次
            </button>
            <span>按空格键或点击按钮重新开始</span>
          </div>
        ),
      })}
    </div>
  )
})

// --- controls --------------------------------------------------------------

function move(dx: number): void {
  if (G.paused.value || G.dead.value) return
  if (dx) G.lane.value = Math.max(-1, Math.min(1, G.lane.value + dx))
}

function togglePause(): void {
  if (G.dead.value) return
  G.paused.value = !G.paused.value
  audio.music(!G.paused.value)
}

function toggleSound(): void {
  audio.toggle()
}

function die(reason: string): void {
  G.deathReason.value = reason
  G.dead.value = true
  audio.music(false)
  audio.effect('crash')
  hitFlash.value = 1
  shake.value = 1
}

function retry(): void {
  if (!G.dead.value) return
  G.resetWorld()
  G.resetRun()
  hitFlash.value = 0
  shake.value = 0
  audio.music(true, true)
}

// --- boot ------------------------------------------------------------------

const container = document.getElementById('app')!
mount(App(), container)

// --- shadows ---------------------------------------------------------------

/**
 * A directional shadow map that follows the runner.
 *
 * The bridge is endless, so a fixed ortho box would only ever cover the first
 * few metres. The light matrix is rebuilt around the courier every frame
 * instead — the same trick the racing example uses, with the eye moved along
 * the sun direction rather than pinned to the origin.
 */
// The burn overlay is a plain 2D canvas: it is screen-space DOM, not part of
// the 3D scene, so it is created here rather than as a Rasen component.
const flameCanvas = document.createElement('canvas')
flameCanvas.className = 'ember-flame'
container.appendChild(flameCanvas)
const flame = new FlameOverlay(flameCanvas)

const SUN_DIR: [number, number, number] = [-0.485, 0.727, -0.485]
/** Resolved on the first frame — the canvas mounts only once the device has. */
let shadowRenderer: { enableShadows(matrix: Mat4x4f | null): void } | null = null

function resolveRenderer(): void {
  if (shadowRenderer) return
  // The scene canvas, not the first <canvas> in the container: the burn
  // overlay is a 2D canvas appended before the scene mounts, so a bare
  // `querySelector('canvas')` picked that one and `getContext('webgl2')`
  // returned null — which silently left shadows disabled.
  // Scan for the canvas that actually owns a GL renderer: the burn overlay is
  // a 2D canvas in the same container, and a class selector is one more thing
  // that can silently stop matching.
  for (const el of container.querySelectorAll('canvas')) {
    const gl = el.getContext('webgl2')
    if (gl && hasRenderContext(gl)) {
      shadowRenderer = getRenderContext(gl)
      return
    }
  }
}

// Resolved once the scene is mounted — the canvas element exists from then on.
resolveRenderer()

function updateShadow(): void {
  resolveRenderer()
  if (!shadowRenderer) return
  const px = playerX.value
  const pz = playerZ.value
  const eye = vec3f(px + SUN_DIR[0] * 60, SUN_DIR[1] * 60 + 2, pz + SUN_DIR[2] * 60)
  const view = Mat4x4f.lookAt(eye, vec3f(px, 2, pz), vec3f(0, 1, 0))
  const proj = Mat4x4f.ortho(-26, 26, -26, 26, 1, 160)
  shadowRenderer.enableShadows(proj.multiply(view))
}

window.addEventListener('resize', () => {
  viewW.value = window.innerWidth
  viewH.value = window.innerHeight
})

window.addEventListener('keydown', (e) => {
  if (e.repeat) return
  audio.unlock()
  if (G.dead.value) {
    if (['Space', 'Enter', 'KeyR'].includes(e.code)) {
      e.preventDefault()
      retry()
    }
    return
  }
  if (e.code === 'Space') e.preventDefault()
  if (['KeyP', 'Escape'].includes(e.code)) togglePause()
  if (['ArrowLeft', 'KeyA'].includes(e.code)) move(-1)
  if (['ArrowRight', 'KeyD'].includes(e.code)) move(1)
})

let swipeStart: [number, number] | null = null
container.addEventListener('pointerdown', (e) => {
  audio.unlock()
  swipeStart = [e.clientX, e.clientY]
})
container.addEventListener('pointerup', (e) => {
  if (!swipeStart) return
  const dx = e.clientX - swipeStart[0]
  const dy = e.clientY - swipeStart[1]
  if (Math.abs(dx) > Math.max(22, Math.abs(dy))) move(Math.sign(dx))
  swipeStart = null
})

G.resetWorld()

/**
 * The heartbeat. `runFrames` owns the frame source and the `dt` bookkeeping
 * (including the "tab was hidden" clamp), so the loop below only advances the
 * simulation — every visual is a reactive read of the refs it writes.
 */
runFrames(rafSchedule(), (dtMs) => {
  const dt = Math.min(0.06, dtMs / 1000)

  // The burn keeps animating while the run is over, so it is driven before the
  // simulation's early-out.
  burnTime.value += dt
  flame.draw(burnTime.value, G.dead.value ? Math.min(1, hitFlash.value * 2.1) : 0)

  if (G.paused.value || G.dead.value) return

  G.time.value += dt
  const prior = G.phase.value
  const speed = 9.3 + Math.min(G.score.value, 30) * 0.08
  const ds = dt * speed * Math.cos(yaw(G.s.value))
  G.s.value += ds
  G.phase.value += dt * speed * 1.77

  G.recycleChunks()
  G.pruneHazards()
  G.x.value = damp(G.x.value, G.lane.value * 2, 14, dt)
  if (Math.floor(G.phase.value / Math.PI) !== Math.floor(prior / Math.PI)) audio.effect('step')

  G.slideCrates()
  const fire = G.updateFire(dt, ds)
  if (fire.fired) audio.effect('fire')
  if (fire.hit) {
    die('火球击中')
    return
  }
  if (G.hitsCrate()) {
    die('撞上箱子')
    return
  }

  const gained = G.countClearedCrates()
  if (gained) G.score.value += gained

  updatePlayer()
  updateCamera()
  updateShadow()

  if (hitFlash.value > 0) hitFlash.value = Math.max(0, hitFlash.value - dt * 1.6)
  if (shake.value > 0) shake.value = Math.max(0, shake.value - dt * 2.4)
})
