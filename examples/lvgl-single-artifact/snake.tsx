/**
 * Snake on the FoloToy AI Passport.
 *
 * The board has three buttons and no touchscreen, which rules out anything that
 * needs a pointer or a held direction. Snake is the classic answer: the input
 * is discrete (turn left, turn right) and the game advances on its own clock,
 * so a button press is a decision rather than a held state.
 *
 *   | button | action |
 *   |---|---|
 *   | UP     | turn counter-clockwise |
 *   | DOWN   | turn clockwise |
 *   | OK     | start, or restart after a loss |
 *
 * ## Why the body is a buffer
 *
 * The scene tree is built once, so the snake cannot be a list that grows. It is
 * a fixed pool of 16 segments, and the body lives in a `buffer` — a global
 * `.bss` array of i32 — because 16 positions are 16 numbers, not 16 signals.
 *
 * A buffer is not reactive, so the segments would never redraw. `tick` is the
 * one signal that changes on every move, and each segment's getter reads it
 * before reading the buffer: the read is what subscribes the binding, and the
 * buffer read is what makes the value current. That is the whole trick, and it
 * is why the getters start with a bare `tick.value`.
 *
 * ## Why the clock is a tick, not a frame
 *
 * The panel runs at ~20 fps and the snake moves every 180 ms, so a frame is not
 * a move. `advance` accumulates elapsed time and steps the simulation on a
 * fixed interval, which keeps the speed independent of the render rate — the
 * same reason `flappy.tsx` runs its physics on a fixed step.
 */
import { com } from '@rasenjs/core'
import { onInput } from 'fireflyts'
import { run } from '@rasenjs/lvgl'
import { requestFrame, screenWidth, screenHeight } from '@rasenjs/lvgl/host'
import { ref } from '@rasenjs/reactive-signals'

// ─── The board ─────────────────────────────────────────────────────────────

const W = screenWidth()
const H = screenHeight()

const CELL = 16
const COLS = 15
const ROWS = 18
const BOARD_Y = 32
const MAX_LEN = 16

// ─── This board's input ───────────────────────────────────────────────────
//
// The framework carries `(code, event)` and nothing else: which buttons a board
// has is the board's business. These are the FoloToy AI Passport's, matching
// `bsp_btn_t` and `bsp_btn_ev_t` in its BSP.

const BUTTON_UP = 0
const BUTTON_DOWN = 1
const BUTTON_OK = 2
/** The press, not the release: a game reacts on the way down. */
const EVENT_PRESS = 0

// ─── The model ─────────────────────────────────────────────────────────────
//
// State and simulation live at module scope, not inside the component, because
// the board's entry point is a module symbol: `onInput` is resolved by the C
// driver through a weak reference, and a function declared inside `com` never
// reaches the linker under its own name.

const score = ref(0)
const started = ref(0)
const over = ref(0)
/** Current heading: 0 up, 1 right, 2 down, 3 left. */
const dir = ref(1)
/** The heading the next step will take; a turn is queued, not applied. */
const nextDir = ref(1)
const len = ref(3)
/** Packed cell of the food: `y * COLS + x`. */
const food = ref(0)
/** Milliseconds per move; drops as the score climbs. */
const stepMs = ref(180)
/** Unconsumed time, milliseconds. */
const accMs = ref(0)
const lastMs = ref(0)
/** Bumped on every move. The only signal the segments subscribe to. */
const tick = ref(0)
/** xorshift state, so the food does not land in the same place twice. */
const seed = ref(20261211)

/** The body, head first: `body[i]` is a packed cell. */
// The size has to be a literal: `buffer(n)` allocates at compile time.
const body = buffer(16)

function dirDx(d: number): number {
  if (d === 0) return 0
  if (d === 1) return 1
  if (d === 2) return 0
  return -1
}

function dirDy(d: number): number {
  if (d === 0) return -1
  if (d === 1) return 0
  if (d === 2) return 1
  return 0
}

/** A number in `[0, n)`. xorshift32, because the device has no `Math.random`. */
function rnd(n: number): number {
  seed.value = seed.value ^ (seed.value << 13)
  seed.value = seed.value ^ (seed.value >>> 17)
  seed.value = seed.value ^ (seed.value << 5)
  const v = seed.value & 0x7fffffff
  return v % n
}

// ── Derived values ──────────────────────────────────────────────────────

function segX(i: number): number {
  tick.value
  return (body[i] % COLS) * CELL
}

function segY(i: number): number {
  tick.value
  return (body[i] / COLS) * CELL + BOARD_Y
}

function segOn(i: number): number {
  return i < len.value ? 1 : 0
}

function foodX(): number {
  return (food.value % COLS) * CELL
}

function foodY(): number {
  return (food.value / COLS) * CELL + BOARD_Y
}

function scoreText(): string {
  return `SCORE ${score.value}`
}

function showStart(): number {
  return started.value === 0 && over.value === 0 ? 1 : 0
}

function showOver(): number {
  return over.value === 1 ? 1 : 0
}

// ── Simulation ──────────────────────────────────────────────────────────

function onBody(cell: number): number {
  for (let i = 0; i < len.value; i++) {
    if (body[i] === cell) return 1
  }
  return 0
}

function placeFood(): void {
  for (let k = 0; k < 200; k++) {
    const c = rnd(COLS * ROWS)
    if (onBody(c) === 0) {
      food.value = c
      return
    }
  }
  food.value = 0
}

function reset(): void {
  score.value = 0
  over.value = 0
  started.value = 0
  dir.value = 1
  nextDir.value = 1
  len.value = 3
  stepMs.value = 180
  accMs.value = 0
  // Head in the middle, tail behind it, heading right.
  body[0] = 9 * COLS + 7
  body[1] = 9 * COLS + 6
  body[2] = 9 * COLS + 5
  tick.value = tick.value + 1
  placeFood()
}

/** One move. */
function step(): void {
  if (over.value !== 0) return
  if (started.value === 0) return

  dir.value = nextDir.value
  const head = body[0]
  const nx = (head % COLS) + dirDx(dir.value)
  const ny = (head / COLS) + dirDy(dir.value)

  if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) {
    over.value = 1
    return
  }
  const nc = ny * COLS + nx
  // The tail moves away this step, so the last segment is not an obstacle.
  for (let i = 0; i < len.value - 1; i++) {
    if (body[i] === nc) {
      over.value = 1
      return
    }
  }

  for (let i = len.value - 1; i > 0; i--) {
    body[i] = body[i - 1]
  }
  body[0] = nc

  if (nc === food.value) {
    if (len.value < MAX_LEN) len.value = len.value + 1
    score.value = score.value + 1
    if (stepMs.value > 80) stepMs.value = stepMs.value - 6
    placeFood()
  }
  tick.value = tick.value + 1
}

/** Queue a turn. A reversal would run the head into the neck, so it is dropped. */
function turn(d: number): void {
  const nd = (nextDir.value + d + 4) % 4
  if (nd === (dir.value + 2) % 4) return
  nextDir.value = nd
}

/**
 * Advance the simulation by the time that has passed.
 *
 * The panel runs at ~20 fps and a move is 180 ms, so a frame is not a move.
 * Accumulating the remainder keeps the average rate exact, and the cap stops a
 * long stall from replaying a burst of moves.
 */
function advance(now: number): void {
  if (lastMs.value === 0) {
    lastMs.value = now
    return
  }
  let elapsed = now - lastMs.value
  lastMs.value = now
  if (elapsed > 250) elapsed = 250
  accMs.value = accMs.value + elapsed
  let steps = 0
  while (accMs.value >= stepMs.value && steps < 4) {
    accMs.value = accMs.value - stepMs.value
    step()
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

// Input is the board's, not the canvas's, and not the framework's either.
// `onInput` comes from the platform: the import says where the name comes from,
// and the call says the platform is what calls it.
onInput((code: number, event: number): void => {
  if (event !== EVENT_PRESS) return
  if (code === BUTTON_OK) {
    if (over.value !== 0) reset()
    started.value = 1
    return
  }
  if (started.value === 0) started.value = 1
  if (code === BUTTON_UP) turn(-1)
  if (code === BUTTON_DOWN) turn(1)
})

// ─── The scene ─────────────────────────────────────────────────────────────

const App = com(() => {
  // Lay out the opening position. The body lives in a `buffer`, which is
  // zero-initialised, so without this the snake starts as three segments
  // stacked on cell 0.
  reset()

  // Start the loop at mount. A bare call in the component body is emitted into
  // the builder, so it runs once, when the canvas exists.
  requestFrame(loop)

  return (
    <div class="flex flex-col w-full h-full bg-gray-800">
      <canvas width={W} height={H}>
        {/* Field. */}
        <rect x={0} y={0} width={W} height={H} fill="#0B1026" />

        {/* Food. */}
        <rect
          x={() => foodX()}
          y={() => foodY()}
          width={CELL - 2}
          height={CELL - 2}
          fill="#FF5252"
        />

        {/* Body: a fixed pool, hidden past the current length. */}
        <rect
          x={() => segX(0)}
          y={() => segY(0)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(0)}
        />
        <rect
          x={() => segX(1)}
          y={() => segY(1)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(1)}
        />
        <rect
          x={() => segX(2)}
          y={() => segY(2)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(2)}
        />
        <rect
          x={() => segX(3)}
          y={() => segY(3)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(3)}
        />
        <rect
          x={() => segX(4)}
          y={() => segY(4)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(4)}
        />
        <rect
          x={() => segX(5)}
          y={() => segY(5)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(5)}
        />
        <rect
          x={() => segX(6)}
          y={() => segY(6)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(6)}
        />
        <rect
          x={() => segX(7)}
          y={() => segY(7)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(7)}
        />
        <rect
          x={() => segX(8)}
          y={() => segY(8)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(8)}
        />
        <rect
          x={() => segX(9)}
          y={() => segY(9)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(9)}
        />
        <rect
          x={() => segX(10)}
          y={() => segY(10)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(10)}
        />
        <rect
          x={() => segX(11)}
          y={() => segY(11)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(11)}
        />
        <rect
          x={() => segX(12)}
          y={() => segY(12)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(12)}
        />
        <rect
          x={() => segX(13)}
          y={() => segY(13)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(13)}
        />
        <rect
          x={() => segX(14)}
          y={() => segY(14)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(14)}
        />
        <rect
          x={() => segX(15)}
          y={() => segY(15)}
          width={CELL - 1}
          height={CELL - 1}
          fill="#7CFC00"
          opacity={() => segOn(15)}
        />

        {/* Score. */}
        <text
          x={8}
          y={8}
          text={() => scoreText()}
          fontSize={16}
          fill="#FFFFFF"
          textBaseline="top"
        />

        {/* The board has no touchscreen and no on-screen affordance, so the
            start condition has to be written down. */}
        <text
          x={W / 2}
          y={140}
          text="PRESS OK"
          fontSize={16}
          fill="#FFFFFF"
          textAlign="center"
          textBaseline="top"
          opacity={() => showStart()}
        />
        <text
          x={W / 2}
          y={162}
          text="UP/DOWN TURN"
          fontSize={12}
          fill="#9E9E9E"
          textAlign="center"
          textBaseline="top"
          opacity={() => showStart()}
        />

        {/* Game over. */}
        <text
          x={W / 2}
          y={140}
          text="GAME OVER"
          fontSize={16}
          fill="#FF5252"
          textAlign="center"
          textBaseline="top"
          opacity={() => showOver()}
        />
        <text
          x={W / 2}
          y={162}
          text="PRESS OK"
          fontSize={12}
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
