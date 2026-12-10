/**
 * Flappy Bird on the FoloToy AI Passport.
 *
 * The board is 240x320 portrait with three ADC-ladder buttons and no
 * touchscreen, so the game is played with UP (flap) and OK (restart).
 *
 * ## The scene is declarative
 *
 * Every shape is a component — `<rect>` for the sky, ground and pipes,
 * `<circle>` for the bird, `<text>` for the score. Their props are **getters**
 * (`y={() => birdY / 100}`) rather than numbers, and `unref` re-evaluates a
 * getter on each `draw`, so the tree animates without being rebuilt.
 *
 * A number would have been captured once, at mount, and the bird would never
 * move. Reading the module-level state inside the getter is the point: the
 * getter is the bridge between the simulation and the scene.
 *
 * ## Why the game state is plain numbers
 *
 * FireflyTS compiles this file to RISC-V. A `ref()` would be a heap object the
 * collector has to trace, and a closure over one would be boxed into a cell that
 * the AOT runtime reads back through a stack slot — the failure mode that cost
 * hours on the paged UI. So the state is module-level `let` numbers, and the
 * frame loop is a function that mutates them.
 *
 * ## Why the frame loop is a timer, not a requestAnimationFrame
 *
 * There is no rAF on the device. `rasen_canvas_schedule` runs the callback on
 * the next LVGL timer tick, which is the same 60 Hz the display refreshes at.
 * The loop re-arms itself, so the game runs at the panel's rate.
 *
 * ## What the frame hook does
 *
 * Only physics. It advances the simulation and nothing else — drawing belongs to
 * the scene tree, which the host redraws once per frame. The hook used to be
 * the whole renderer; keeping it to `advance()` is what makes the declarative
 * tree the single source of what is on screen.
 */
import { com } from '@rasenjs/core'
import { run } from '@rasenjs/lvgl'
import { canvas, currentBand } from './canvas-host'
import { rect } from '@rasenjs/canvas-2d/src/components/rect'
import { circle } from '@rasenjs/canvas-2d/src/components/circle'
import { polygon } from '@rasenjs/canvas-2d/src/components/polygon'
import { text } from '@rasenjs/canvas-2d/src/components/text'

// ─── Host functions ────────────────────────────────────────────────────────

/** Milliseconds since boot, for the frame clock. */
declare function uptime_ms(): number

// ─── Constants ─────────────────────────────────────────────────────────────
//
// Fixed point, scaled by 100. FireflyTS refuses an implicit f64 -> i32
// conversion, and the canvas API takes i32 coordinates, so the simulation runs
// in integers rather than converting at every draw call. A hundredth of a pixel
// is finer than the panel can show, and the draw path stays free of soft float.

const W = 240
const H = 320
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

// ─── Game state ────────────────────────────────────────────────────────────
//
// Module-level, not `const` inside the component: FireflyTS boxes a
// function-local into a closure cell, and the AOT runtime reads it back through
// a stack slot that collides with the next call's arguments.

/** Bird centre, pixels x100. */
export let birdY = 16000
/** Bird velocity, pixels per frame x100. */
export let birdV = 0
/** Pipe left edge, pixels x100. */
export let pipeX = 24000
/** Gap top, pixels. */
export let gapY = 140
export let score = 0
export let best = 0
export let alive = 1
export let started = 0
export let lastMs = 0
/** Unconsumed simulation time, milliseconds. */
export let accMs = 0

/** Reset to the start of a run. */
function reset(): any {
  birdY = 16000
  birdV = 0
  pipeX = W * 100
  gapY = 140
  score = 0
  alive = 1
  started = 0
}

/**
 * One physics step.
 *
 * `dt` is in hundredths of a 60 Hz frame, so `dt = 100` is one frame and the
 * constants above read as per-frame values. `advance` always passes 100: the
 * simulation runs on a fixed 60 Hz step and the renderer's frame rate only
 * decides how many steps happen per frame. Scaling the step by the frame
 * interval instead made the game unplayable — at 25 fps a single step moved the
 * bird 2.35x as far, so a flap was spent before the next frame was drawn.
 */
function step(dt: number): any {
  if (alive === 0) return
  if (started === 0) return

  birdV = birdV + (GRAVITY * dt) / 100
  birdY = birdY + (birdV * dt) / 100

  pipeX = pipeX - (PIPE_SPEED * dt) / 100
  if (pipeX < -PIPE_W * 100) {
    pipeX = W * 100
    // A new gap, kept away from the edges so the bird can always reach it.
    gapY = 60 + ((score * 37) % 120)
    score = score + 1
    if (score > best) best = score
  }

  const y = birdY / 100

  // Ground and ceiling.
  if (y > H - GROUND_H - BIRD_R) {
    birdY = (H - GROUND_H - BIRD_R) * 100
    alive = 0
  }
  if (y < BIRD_R) {
    birdY = BIRD_R * 100
    birdV = 0
  }

  // Pipe collision: the bird is a circle, the pipe two rectangles.
  const px = pipeX / 100
  if (BIRD_X + BIRD_R > px && BIRD_X - BIRD_R < px + PIPE_W) {
    if (y - BIRD_R < gapY || y + BIRD_R > gapY + PIPE_GAP) {
      alive = 0
    }
  }
}

/**
 * Physics for one frame.
 *
 * `tick` runs once per band, so without this guard the step ran three times per
 * frame at three times the intended rate — a flap was integrated away before
 * the pixels reached the panel, which looked like the button doing nothing.
 */
function advance(): any {
  if (currentBand() !== 0) return
  const now = uptime_ms()
  // Fixed 60 Hz simulation, decoupled from the render rate.
  //
  // The panel runs at 25 fps, so a frame is ~40 ms and the simulation owes it
  // two or three 16.67 ms steps. Accumulating the remainder rather than
  // rounding keeps the average rate exact, and the cap stops a long stall (a
  // debugger, a slow allocation) from replaying hundreds of steps at once.
  if (lastMs === 0) {
    lastMs = now
    return
  }
  let elapsed = now - lastMs
  lastMs = now
  if (elapsed > 250) elapsed = 250
  accMs = accMs + elapsed
  let steps = 0
  while (accMs >= 17 && steps < 8) {
    accMs = accMs - 17
    step(100)
    steps = steps + 1
  }
}

function tick(ctx: any): any {
  advance()
}

/** Flap, or restart when dead. */
function flap(): any {
  // One press does both: a dead bird is reset *and* launched. Resetting alone
  // left the player on the start screen needing a second press, which reads as
  // "the button stopped working".
  if (alive === 0) reset()
  started = 1
  birdV = FLAP
}

/**
 * Key handling.
 *
 * The board has three buttons on one ADC ladder and no touchscreen, so the
 * canvas takes focus as a whole and these are the LVGL key codes the focus ring
 * would otherwise walk with. UP and OK both flap — on a one-button game a
 * second way to press the same thing costs nothing and removes a mode where the
 * player has to remember which key does what.
 */
const KEY_UP = 17
const KEY_DOWN = 18
const KEY_ENTER = 10

function onKey(key: number): any {
  if (key === KEY_UP || key === KEY_ENTER) {
    flap()
    return
  }
  // DOWN restarts a finished run without waiting for the game-over screen to be
  // dismissed; it does nothing while the bird is alive.
  if (key === KEY_DOWN && alive === 0) reset()
}

// ─── Derived values ────────────────────────────────────────────────────────
//
// Getters are re-evaluated per draw, so they may do arithmetic. They are
// functions rather than inline expressions because several shapes need the same
// value — the wing and the eye both hang off the bird's centre.

function birdYpx(): number {
  return birdY / 100
}
function pipeXpx(): number {
  return pipeX / 100
}
/** Bottom pipe's top edge: where the gap ends. */
function gapBottom(): number {
  return gapY + PIPE_GAP
}
/** Height of the lower pipe, clamped at zero so it never draws inverted. */
function lowerPipeH(): number {
  const h = H - GROUND_H - gapY - PIPE_GAP
  return h > 0 ? h : 0
}
function scoreText(): string {
  return `${score}`
}
/** Whether the start prompt is on screen. */
function showStart(): number {
  if (started === 0 && alive === 1) return 1
  return 0
}
/** Whether the game-over banner is on screen. */
function showOver(): number {
  if (alive === 0) return 1
  return 0
}

// ─── The scene ─────────────────────────────────────────────────────────────

const App = com(() => {
  return (
    <div class="flex flex-col w-full h-full bg-gray-800">
      <canvas width={W} height={H} onFrame={tick} onKey={onKey}>
        {/* Sky. */}
        <rect x={0} y={0} width={W} height={H} fill="#4EC0CA" />

        {/* Pipes: the gap is `gapY`..`gapY + PIPE_GAP`. */}
        <rect x={() => pipeXpx()} y={0} width={PIPE_W} height={() => gapY} fill="#73BF2E" />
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
          y={() => gapY - 8}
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
