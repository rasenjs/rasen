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
 *   | OK     | start, pause/resume, or restart after a loss |
 *
 * ## Why the body is `each` over a buffer
 *
 * The body is a list, so it is written as one: `each` over the live prefix of a
 * sixteen-slot pool. The pool exists because `each` keys its instances on the
 * item object — a fresh `{ at: i }` per frame would look like a brand-new list
 * on every tick and rebuild all sixteen rows. With stable identities a move
 * only re-reads each row's getters, and only a length change adds or removes a
 * row.
 *
 * The positions themselves live in a `buffer` — a global `.bss` array of i32 —
 * because sixteen positions are sixteen numbers, not sixteen signals. A buffer
 * is not reactive, so the rows would never redraw on their own: `tick` is the
 * one signal that changes on every move, and each row's getter reads it before
 * reading the buffer. The read is what subscribes the binding, and the buffer
 * read is what makes the value current. That is why the getters start with a
 * bare `tick.value`.
 *
 * ## Why the clock is a tick, not a frame
 *
 * The panel runs at ~20 fps and the snake moves every 180 ms, so a frame is not
 * a move. `advance` accumulates elapsed time and steps the simulation on a
 * fixed interval, which keeps the speed independent of the render rate — the
 * same reason `flappy.tsx` runs its physics on a fixed step.
 */
import { com, each } from '@rasenjs/core'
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
/** Height of the score bar; the board starts below it. */
const HEADER_H = 32
const BOARD_Y = HEADER_H
const MAX_LEN = 16

// ─── Palette ───────────────────────────────────────────────────────────────
//
// One place for the colours, so the scene below reads as shapes rather than as
// hex literals. The board is a deep navy, the snake a lime ramp that dims
// toward the tail, and the food a warm red that stands out against both.

const C_HEADER = '#111C33'
const C_RULE = '#1E3A5F'
const C_BOARD = '#0E1730'
const C_BOARD_EDGE = '#1E3A5F'
const C_TEXT = '#E2E8F0'
const C_TEXT_DIM = '#94A3B8'
const C_HEAD = '#BEF264'
const C_BODY_1 = '#A3E635'
const C_BODY_2 = '#84CC16'
const C_BODY_3 = '#65A30D'
const C_BODY_4 = '#4D7C0F'
const C_EYE = '#0B1026'
const C_FOOD = '#F87171'
const C_PAUSE = '#FBBF24'
const C_OVER = '#F87171'
const C_PANEL = '#060A18'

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
/** 1 while the game is paused. OK toggles it once the game is running. */
const paused = ref(0)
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

/**
 * Row identities for `each`.
 *
 * The pool is created once and never replaced. `each` keys its instances on the
 * item object, so handing it a fresh `{ at: i }` every frame would make the
 * diff see a brand-new list on every tick and rebuild all sixteen rows. With a
 * stable pool a move only re-reads each row's getters; the diff matches the
 * same objects and reuses the instances.
 */
interface Segment {
  at: number
}

/**
 * The list `each` renders: the live prefix of a sixteen-slot pool.
 *
 * The pool is created once, inside a factory, and captured by the returned
 * getter. It cannot be a module-level array — this target only allows scalar
 * globals — and it cannot be a local in the component body either, because the
 * lowering hoists those back out to module level. A closure is the one place
 * an array can live.
 */
function makeLiveSegments(): () => Segment[] {
  const pool: Segment[] = []
  for (let i = 0; i < 16; i++) pool.push({ at: i })
  return () => {
    tick.value
    const out: Segment[] = []
    for (let i = 0; i < len.value; i++) out.push(pool[i])
    return out
  }
}

const liveSegments = makeLiveSegments()

function foodX(): number {
  return (food.value % COLS) * CELL
}

function foodY(): number {
  return (food.value / COLS) * CELL + BOARD_Y
}

function scoreText(): string {
  return `SCORE ${score.value}`
}

/**
 * The body colour for a segment.
 *
 * A ramp rather than a per-row opacity: the device applies alpha through a
 * separate call, and four flat colours read the same at this size while
 * costing nothing. The head is brightest so the direction is obvious.
 */
function segFill(i: number): string {
  if (i === 0) return C_HEAD
  if (i < 4) return C_BODY_1
  if (i < 8) return C_BODY_2
  if (i < 12) return C_BODY_3
  return C_BODY_4
}

/**
 * Eye position, `side` = +1 / -1 for the two sides of the head.
 *
 * The eyes sit at the front of the head, offset along the heading and then
 * perpendicular to it, so they lead the snake instead of trailing it. Both
 * getters read `tick` first — that read is what subscribes them.
 */
function eyeX(side: number): number {
  tick.value
  const fx = dirDx(dir.value)
  const fy = dirDy(dir.value)
  return segX(0) + CELL / 2 + fx * 3 - fy * side * 3
}

function eyeY(side: number): number {
  tick.value
  const fx = dirDx(dir.value)
  const fy = dirDy(dir.value)
  return segY(0) + CELL / 2 + fy * 3 + fx * side * 3
}

/** 1 while a message is on screen, so the board dims behind it. */
function scrimOn(): number {
  if (over.value !== 0) return 1
  if (paused.value !== 0) return 1
  if (started.value === 0) return 1
  return 0
}

function showStart(): number {
  return started.value === 0 && over.value === 0 ? 1 : 0
}

function showOver(): number {
  return over.value === 1 ? 1 : 0
}

function showPaused(): number {
  return paused.value !== 0 && over.value === 0 ? 1 : 0
}

/**
 * The overlay's two lines.
 *
 * One text node whose content changes, rather than one node per state. Every
 * node in the tree is drawn every frame whether or not it is visible, and a
 * text node is the most expensive shape on this surface — nine of them cost
 * about 9 ms a frame, which is a third of the budget.
 */
function overlayTitle(): string {
  if (over.value !== 0) return 'GAME OVER'
  if (paused.value !== 0) return 'PAUSED'
  if (started.value === 0) return 'SNAKE'
  return ''
}

function overlayHint(): string {
  if (over.value !== 0) return 'OK RESTART'
  if (paused.value !== 0) return 'OK RESUME'
  if (started.value === 0) return 'PRESS OK'
  return ''
}

function overlayColor(): string {
  if (over.value !== 0) return C_OVER
  if (paused.value !== 0) return C_PAUSE
  return C_HEAD
}


// ── Simulation ──────────────────────────────────────────────────────────

function onBody(cell: number): number {
  for (let i = 0; i < len.value; i++) {
    if (body[i] === cell) return 1
  }
  return 0
}

/**
 * Put the food somewhere the player can actually reach.
 *
 * The interior only, never the border ring. A pellet in a corner forces the
 * snake to thread two walls to reach it, which is where most losses come from
 * and is not the interesting part of the game — and a pellet on the edge is
 * also the one place the disc is clipped by the frame.
 */
function placeFood(): void {
  const innerCols = COLS - 2
  const innerRows = ROWS - 2
  for (let k = 0; k < 200; k++) {
    const cx = 1 + rnd(innerCols)
    const cy = 1 + rnd(innerRows)
    const c = cy * COLS + cx
    if (onBody(c) === 0) {
      food.value = c
      return
    }
  }
  // Every interior cell is occupied: the board is full, which only happens at
  // the length cap. Park it in the middle rather than in a corner.
  food.value = (ROWS / 2) * COLS + COLS / 2
}

function reset(): void {
  score.value = 0
  over.value = 0
  started.value = 0
  paused.value = 0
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
  if (paused.value !== 0) return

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

  // The tail's old cell, kept for the growth case below. The shift overwrites
  // it, and a segment that grows has to appear *there* — at the tail — not at
  // whatever the new slot happened to hold. It held 0, which is the top-left
  // cell, so the snake grew a block in the corner.
  const oldTail = body[len.value - 1]
  for (let i = len.value - 1; i > 0; i--) {
    body[i] = body[i - 1]
  }
  body[0] = nc

  if (nc === food.value) {
    if (len.value < MAX_LEN) {
      body[len.value] = oldTail
      len.value = len.value + 1
    }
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
  // Paused: the clock still advances, so resuming does not replay the pause as
  // a burst of moves. Only the accumulator is left alone.
  if (paused.value !== 0) return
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
    // One button, three jobs, in the order a player expects them: clear the
    // game-over screen, start a game that has not begun, otherwise pause.
    if (over.value !== 0) {
      reset()
      return
    }
    if (started.value === 0) {
      started.value = 1
      return
    }
    paused.value = paused.value === 0 ? 1 : 0
    return
  }
  // A turn while paused would be applied on resume, which is not what the
  // player asked for — the press was meant to steer, and the game is stopped.
  if (paused.value !== 0) return
  if (started.value === 0) started.value = 1
  if (code === BUTTON_UP) turn(-1)
  if (code === BUTTON_DOWN) turn(1)
})

// ─── The scene ─────────────────────────────────────────────────────────────

const App = com(() => {
  // The row identities `each` keys on, then the opening position. The body lives in a `buffer`, which is zero-initialised,
  // so without `reset` the snake starts as three segments stacked on cell 0.
  reset()

  // Start the loop at mount. A bare call in the component body is emitted into
  // the builder, so it runs once, when the canvas exists.
  requestFrame(loop)

  return (
    <div class="flex flex-col w-full h-full bg-gray-800">
      <canvas width={W} height={H}>
        {/* Score bar. The header and the field tile the screen exactly, so
            there is no page background underneath them: a third full-screen
            fill is pure waste on a surface that is already the bottleneck. */}
        <rect x={0} y={0} width={W} height={HEADER_H} fill={C_HEADER} />
        <rect x={0} y={HEADER_H - 1} width={W} height={1} fill={C_RULE} />
        <text
          x={10}
          y={9}
          text={() => scoreText()}
          fontSize={16}
          fill={C_TEXT}
          textBaseline="top"
        />
        <text
          x={W - 10}
          y={11}
          text={() => (showPaused() !== 0 ? 'PAUSED' : '')}
          fontSize={12}
          fill={C_PAUSE}
          textAlign="right"
          textBaseline="top"
        />

        {/* Field. The frame is four thin rectangles rather than a stroked
            rect: `strokeRect` runs the polygon rasteriser, which measured
            14 ms a frame on this surface, while a `fillRect` is a row-wise
            integer store. */}
        <rect x={0} y={HEADER_H} width={W} height={H - HEADER_H} fill={C_BOARD} />
        <rect x={0} y={HEADER_H} width={W} height={2} fill={C_BOARD_EDGE} />
        <rect x={0} y={H - 2} width={W} height={2} fill={C_BOARD_EDGE} />
        <rect x={0} y={HEADER_H} width={2} height={H - HEADER_H} fill={C_BOARD_EDGE} />
        <rect x={W - 2} y={HEADER_H} width={2} height={H - HEADER_H} fill={C_BOARD_EDGE} />

        {/* Food. A disc, because a square reads as another body segment. The
            highlight is gone: a second circle is another path fill, and at
            this size the flat disc already reads as an object. */}
        <circle
          x={() => foodX() + CELL / 2}
          y={() => foodY() + CELL / 2}
          radius={6}
          fill={C_FOOD}
        />

        {/* Body. `each` over a stable pool: the row identities are created
            once, so a move only re-reads each row's getter — the diff sees the
            same objects and reuses the instances. Only a length change adds or
            removes a row. */}
        {each(
          () => liveSegments(),
          (seg: Segment) => (
            <rect
              x={() => segX(seg.at) + 1}
              y={() => segY(seg.at) + 1}
              width={CELL - 2}
              height={CELL - 2}
              fill={segFill(seg.at)}
            />
          )
        )}

        {/* Eyes. Two small squares rather than circles: a `fillRect` is a
            row-wise integer store, a circle is a scanline path fill, and at
            3 px the difference is invisible. They lead the snake because they
            are placed from the heading. */}
        <rect
          x={() => eyeX(1) - 1}
          y={() => eyeY(1) - 1}
          width={3}
          height={3}
          fill={C_EYE}
        />
        <rect
          x={() => eyeX(-1) - 1}
          y={() => eyeY(-1) - 1}
          width={3}
          height={3}
          fill={C_EYE}
        />

        {/* Messages. The scrim dims the field so the text is readable over a
            snake that happens to be underneath it. */}
        {/* A panel behind the message, not a full-board scrim: a 240x288
            translucent fill is 69 120 blended pixels and measured 7 ms a
            frame, while this 180x84 panel is a tenth of that and reads as a
            dialog rather than a dimmed screen. */}
        <rect
          x={30}
          y={118}
          width={180}
          height={() => scrimOn() * 84}
          fill={C_PANEL}
        />
        <text
          x={W / 2}
          y={136}
          text={() => overlayTitle()}
          fontSize={24}
          fill={() => overlayColor()}
          textAlign="center"
          textBaseline="top"
        />
        <text
          x={W / 2}
          y={172}
          text={() => overlayHint()}
          fontSize={14}
          fill={C_TEXT_DIM}
          textAlign="center"
          textBaseline="top"
        />
      </canvas>
    </div>
  )
})

run(App)
