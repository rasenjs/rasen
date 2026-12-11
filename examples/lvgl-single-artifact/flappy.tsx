/**
 * Flappy Bird on the FoloToy AI Passport.
 *
 * The board is 240x320 portrait with three ADC-ladder buttons and no
 * touchscreen, so the game is played with UP (flap) and OK (restart).
 *
 * ## The scene is reactive
 *
 * Game state is `ref()`, the same way the paged UI in `app.tsx` holds its
 * sensors, and every animated prop reads `.value`:
 *
 * ```tsx
 * height={() => gapY.value}
 * ```
 *
 * That is the whole bridge between the simulation and the picture. Each
 * component declares the props it reads (`deps`), the canvas subscribes to
 * them, and a write to a `ref` marks the scene dirty. Nothing re-runs the
 * component function: the tree is built once at mount, and a ref write reaches
 * the shapes through the binding, not through a re-render.
 *
 * A plain number instead of a getter would be captured once, at mount, and the
 * bird would never move — the getter is what makes the read lazy, and reading
 * `.value` inside it is what makes it tracked.
 *
 * ## The frame loop
 *
 * The canvas owns its own clock and redraws when the scene is dirty, so there
 * is no frame prop to pass it. The game asks for a frame with `requestFrame` —
 * the device's `requestAnimationFrame`, argument and all: the callback is given
 * the current time, so the app never needs a clock of its own. It re-arms from
 * inside the callback, advances the simulation and writes the refs; drawing
 * belongs to the tree.
 *
 * ## Input
 *
 * The board has three buttons and no touchscreen, and the framework does not
 * pretend otherwise: there is no pointer to synthesise and no `onClick` to
 * write. `onInput` is the platform callback — FireflyTS's `CALLBACKS` registry
 * emits the weak symbol the board's driver probes — and it carries the board's
 * own `(code, event)` pair.
 *
 * The registration is a module-level statement, and so is the state it writes:
 * the platform resolves the entry point by symbol, and a function declared
 * inside `com` never reaches the linker under its own name.
 */
import { com } from '@rasenjs/core'
import { onInput } from 'fireflyts'
import { run } from '@rasenjs/lvgl'
import { requestFrame, screenWidth, screenHeight } from '@rasenjs/lvgl/host'
import { ref } from '@rasenjs/reactive-signals'
// `<canvas>`, `<rect>`, `<circle>`, `<polygon>` and `<text>` need no import:
// they are the host's intrinsic tags, and the compiler emits the imports its
// own output needs.

// ─── Constants ─────────────────────────────────────────────────────────────
//
// Fixed point, scaled by 100. FireflyTS refuses an implicit f64 -> i32
// conversion, and the canvas API takes i32 coordinates, so the simulation runs
// in integers rather than converting at every draw call. A hundredth of a pixel
// is finer than the panel can show, and the draw path stays free of soft float.

// The panel's size, not the game's opinion of it: `screenWidth()` reads the
// display the host is driving, so the same scene runs on any board.
const W = screenWidth()
const H = screenHeight()
const GROUND_H = 40
// Tuned for forgiveness, not for realism.
//
// A flap rises ~24 px and stays airborne ~517 ms, and the bird takes 283 ms to
// fall out of the gap from its centre. The earlier 35/-420 pair rose the same
// 23 px but only stayed up 383 ms and gave 217 ms of slack, which is what made
// a missed beat feel punishing: the two constants set the *arc*, and lowering
// both together keeps the height while stretching the time.
const GRAVITY = 20 // 0.20 px per frame squared
const FLAP = -320 // -3.2 px per frame
const PIPE_W = 44
const PIPE_GAP = 78
const PIPE_SPEED = 160 // 1.6 px per frame
const BIRD_X = 64
const BIRD_R = 11

// ─── This board's input ───────────────────────────────────────────────────
//
// The framework carries `(code, event)` and nothing else: which buttons a board
// has is the board's business. These are the FoloToy AI Passport's, matching
// `bsp_btn_t` and `bsp_btn_ev_t` in its BSP.

const BUTTON_UP = 0
const BUTTON_OK = 2
/** The press, not the release: a game reacts on the way down. */
const EVENT_PRESS = 0

// ─── The model ─────────────────────────────────────────────────────────────
//
// State and simulation live at module scope, not inside the component, because
// the board's entry point is a module symbol: `onInput` is resolved by the C
// driver through a weak reference, and a function declared inside `com` never
// reaches the linker under its own name. The component below only renders it.

// ── Reactive state ──────────────────────────────────────────────────────
//
// `ref` rather than plain numbers: every prop below reads `.value`, and the
// canvas subscribes to those reads, so the scene follows the state without
// anyone redrawing it by hand.
const birdY = ref(160 * 100) // hundredths of a pixel
const birdV = ref(0)
const pipeX = ref(W * 100)
const gapY = ref(140) // px
const score = ref(0)
const best = ref(0)
const alive = ref(1)
const started = ref(0)
/** Unconsumed simulation time, milliseconds. */
const accMs = ref(0)
const lastMs = ref(0)

// ── Derived values ──────────────────────────────────────────────────────
//
// Plain functions, as in `app.tsx`: the lowering turns a call inside a prop
// into a binding, and a function that reads signals is re-evaluated when one
// of them changes. `computed` would work too and would cache; these are
// cheap arithmetic and are read once per draw.

const birdYpx = (): number => birdY.value / 100
const pipeXpx = (): number => pipeX.value / 100
/** Bottom pipe's top edge: where the gap ends. */
const gapBottom = (): number => gapY.value + PIPE_GAP
/** Height of the lower pipe, clamped at zero so it never draws inverted. */
const lowerPipeH = (): number => {
  const h = H - GROUND_H - gapY.value - PIPE_GAP
  return h > 0 ? h : 0
}
const scoreText = (): string => `${score.value}`
/** Whether the start prompt is on screen. */
const showStart = (): number => (started.value === 0 && alive.value === 1 ? 1 : 0)
/** Whether the game-over banner is on screen. */
const showOver = (): number => (alive.value === 0 ? 1 : 0)

// ── Simulation ──────────────────────────────────────────────────────────

/** Reset to the start of a run. */
function reset(): void {
  birdY.value = 16000
  birdV.value = 0
  pipeX.value = W * 100
  gapY.value = 140
  score.value = 0
  alive.value = 1
  started.value = 0
}

/**
 * One physics step.
 *
 * `dt` is in hundredths of a 60 Hz frame, so `dt = 100` is one frame and the
 * constants above read as per-frame values. `advance` always passes 100: the
 * simulation runs on a fixed 60 Hz step and the renderer's frame rate only
 * decides how many steps happen per frame. Scaling the step by the frame
 * interval instead made the game unplayable — at 25 fps a single step moved
 * the bird 2.35x as far, so a flap was spent before the next frame was drawn.
 */
function step(dt: number): void {
  if (alive.value === 0) return
  if (started.value === 0) return

  birdV.value = birdV.value + (GRAVITY * dt) / 100
  birdY.value = birdY.value + (birdV.value * dt) / 100

  pipeX.value = pipeX.value - (PIPE_SPEED * dt) / 100
  if (pipeX.value < -PIPE_W * 100) {
    pipeX.value = W * 100
    // A new gap, kept away from the edges so the bird can always reach it.
    gapY.value = 60 + ((score.value * 37) % 120)
    score.value = score.value + 1
    if (score.value > best.value) best.value = score.value
  }

  const y = birdY.value / 100

  // Ground and ceiling.
  if (y > H - GROUND_H - BIRD_R) {
    birdY.value = (H - GROUND_H - BIRD_R) * 100
    alive.value = 0
  }
  if (y < BIRD_R) {
    birdY.value = BIRD_R * 100
    birdV.value = 0
  }

  // Pipe collision: the bird is a circle, the pipe two rectangles.
  const px = pipeX.value / 100
  if (BIRD_X + BIRD_R > px && BIRD_X - BIRD_R < px + PIPE_W) {
    if (y - BIRD_R < gapY.value || y + BIRD_R > gapY.value + PIPE_GAP) {
      alive.value = 0
    }
  }
}

/**
 * Physics for one frame.
 *
 * The host draws the scene three times, once into each band, but calls this
 * hook once. Banding is the host's own detail; a scene that had to know
 * about it would be writing the host's implementation into its simulation.
 */
function advance(now: number): void {
  // Fixed 60 Hz simulation, decoupled from the render rate.
  //
  // The panel runs at 16-25 fps, so a frame is 40-60 ms and the simulation
  // owes it two or three 16.67 ms steps. Accumulating the remainder rather
  // than rounding keeps the average rate exact, and the cap stops a long
  // stall (a debugger, a slow allocation) from replaying hundreds of steps.
  if (lastMs.value === 0) {
    lastMs.value = now
    return
  }
  let elapsed = now - lastMs.value
  lastMs.value = now
  if (elapsed > 250) elapsed = 250
  accMs.value = accMs.value + elapsed
  let steps = 0
  while (accMs.value >= 17 && steps < 8) {
    accMs.value = accMs.value - 17
    step(100)
    steps = steps + 1
  }
}

/**
 * The frame loop.
 *
 * `requestFrame` is the device's `requestAnimationFrame`: the canvas owns the
 * clock, so the game asks for a frame, is given the time, and re-arms from
 * inside the callback.
 */
function loop(now: number): void {
  advance(now)
  requestFrame(loop)
}

/** Flap, or restart when dead. */
function flap(): void {
  // One press does both: a dead bird is reset *and* launched. Resetting alone
  // left the player on the start screen needing a second press, which reads
  // as "the button stopped working".
  if (alive.value === 0) reset()
  started.value = 1
  birdV.value = FLAP
}

// Input is the board's, not the canvas's, and not the framework's either.
// `onInput` comes from the platform: the import says where the name comes from,
// and the call says the platform is what calls it. The codes are this board's
// own — the FoloToy AI Passport's three-button ADC ladder.
onInput(function (code: number, event: number): void {
  if (event !== EVENT_PRESS) return
  if (code === BUTTON_UP || code === BUTTON_OK) flap()
})

// ─── The scene ─────────────────────────────────────────────────────────────

const App = com(() => {
  // Start the loop at mount. A bare call in the component body is emitted into
  // the builder, so it runs once, when the canvas exists.
  requestFrame(loop)

  return (
    <div class="flex flex-col w-full h-full bg-gray-800">
      <canvas width={W} height={H}>
        {/* Sky. */}
        <rect x={0} y={0} width={W} height={H} fill="#4EC0CA" />

        {/* Pipes: the gap is `gapY.value`..`gapY.value + PIPE_GAP`. */}
        <rect x={() => pipeXpx()} y={0} width={PIPE_W} height={() => gapY.value} fill="#73BF2E" />
        <rect
          x={() => pipeXpx()}
          y={() => gapBottom()}
          width={PIPE_W}
          height={() => lowerPipeH()}
          fill="#73BF2E"
        />
        {/* A darker lip on the gap edge so the opening reads as a pipe mouth
            rather than a plain rectangle. */}
        <rect
          x={() => pipeXpx() - 3}
          y={() => gapY.value - 8}
          width={PIPE_W + 6}
          height={8}
          fill="#558022"
        />
        <rect
          x={() => pipeXpx() - 3}
          y={() => gapBottom()}
          width={PIPE_W + 6}
          height={8}
          fill="#558022"
        />

        {/* Ground. */}
        <rect x={0} y={H - GROUND_H} width={W} height={GROUND_H} fill="#DED895" />
        <rect x={0} y={H - GROUND_H} width={W} height={4} fill="#C9C46F" />

        {/* Bird: body, wing, beak, eye. At 11 px a bare circle reads as a dot,
            so the silhouette carries the shape. */}
        <circle x={BIRD_X} y={() => birdYpx()} radius={BIRD_R} fill="#FFD93B" />
        {/* Wing: a smaller circle offset back and down, in a darker tone. */}
        <circle x={BIRD_X - 4} y={() => birdYpx() + 2} radius={6} fill="#F0A500" />
        {/* Beak: a triangle pointing forward. The points are relative to the
            bird's centre, and the whole shape is shifted into place — a `points`
            array cannot hold a getter per element. */}
        <polygon
          points={[BIRD_R - 2, -2, BIRD_R + 7, 1, BIRD_R - 2, 4]}
          closed={true}
          fill="#FF6B35"
          translateX={BIRD_X}
          translateY={() => birdYpx()}
        />
        {/* Eye. */}
        <circle x={BIRD_X + 4} y={() => birdYpx() - 4} radius={3} fill="#000000" />

        {/* Score. */}
        <text
          x={W / 2}
          y={40}
          text={() => scoreText()}
          fontSize={24}
          fill="#FFFFFF"
          textAlign="center"
        />

        {/* The board has no touchscreen and no on-screen affordance, so the
            start condition has to be written down. Without this the first frame
            is a bird hanging motionless in the sky and nothing tells the player
            that a button exists.

            The prompt is hidden by opacity rather than by conditionally
            rendering it: the scene tree is built once, so there is no branch
            that would add or remove a node later. */}
        <rect x={0} y={150} width={W} height={44} fill="#000000" opacity={() => showStart()} />
        <text
          x={W / 2}
          y={158}
          text="PRESS UP"
          fontSize={16}
          fill="#FFFFFF"
          textAlign="center"
          textBaseline="top"
          opacity={() => showStart()}
        />
        <text
          x={W / 2}
          y={178}
          text="TO FLAP"
          fontSize={14}
          fill="#FFFFFF"
          textAlign="center"
          textBaseline="top"
          opacity={() => showStart()}
        />

        {/* Game over. */}
        <rect x={0} y={130} width={W} height={44} fill="#000000" opacity={() => showOver()} />
        <text
          x={W / 2}
          y={138}
          text="GAME OVER"
          fontSize={16}
          fill="#FFFFFF"
          textAlign="center"
          textBaseline="top"
          opacity={() => showOver()}
        />
        <text
          x={W / 2}
          y={158}
          text="PRESS UP"
          fontSize={14}
          fill="#FFFFFF"
          textAlign="center"
          textBaseline="top"
          opacity={() => showOver()}
        />
      </canvas>
    </div>
  )
})

run(App)