/**
 * Flappy Bird on the FoloToy AI Passport.
 *
 * The board is 240x320 portrait with three ADC-ladder buttons and no
 * touchscreen, so the game is played with UP (flap) and OK (restart). The whole
 * scene is drawn through `@rasenjs/canvas-2d`, which knows nothing about LVGL:
 * it calls `CanvasRenderingContext2D` methods, and on this host those are
 * `rasen_canvas.cpp` calls into LovyanGFX.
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
 * ## What is drawn
 *
 * The frame hook paints the current state imperatively — the same
 * `ctx.fillRect`/`ctx.arc`/`ctx.fillText` calls a browser canvas takes. Declarative
 * children are mounted once and capture their props at mount time, so they
 * cannot animate; a hook that draws is the only way to move something every
 * frame. Nothing is allocated per frame.
 */
import { com } from '@rasenjs/core'
import { run } from '@rasenjs/lvgl'
import { canvas, currentBand } from './canvas-host'
import { DeviceContext2D } from './canvas'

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
 * Advance the simulation and draw one frame.
 *
 * The canvas calls this once per frame with its context. Drawing is imperative
 * — the same calls a browser canvas takes — because a declarative child
 * captures its props when it mounts, so it cannot animate.
 *
 * Module-level, not a local of the component: FireflyTS cannot reference a
 * component-local function from a closure, and `onFrame` is a closure.
 */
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

function tick(ctx: DeviceContext2D): any {
  advance()
  draw(ctx)
}

/**
 * Paint the current state.
 *
 * The surface is RGB565, so colour is real. A full-frame buffer of that format
 * is 153,600 B, which no single heap region on this board can serve, so the
 * host splits the surface into bands and runs this function once per band —
 * invisible from here, `ctx` still addresses the whole 240x320 area.
 *
 * The palette is the ordinary one: an evening sky, green pipes, a yellow bird.
 * It used to be a set of near-equal greys chosen for contrast when the surface
 * could only express brightness, and those values are still fine to keep, but
 * hue now costs nothing.
 */
function draw(ctx: DeviceContext2D): any {
  const y = birdY / 100
  const px = pipeX / 100

  // Sky.
  ctx.fillStyle = '#4EC0CA'
  ctx.fillRect(0, 0, W, H)

  // Pipes: the gap is `gapY`..`gapY + PIPE_GAP`.
  ctx.fillStyle = '#73BF2E'
  ctx.fillRect(px, 0, PIPE_W, gapY)
  ctx.fillRect(px, gapY + PIPE_GAP, PIPE_W, H - GROUND_H - gapY - PIPE_GAP)
  // A darker lip on the gap edge so the opening reads as a pipe mouth rather
  // than a plain rectangle.
  ctx.fillStyle = '#558022'
  ctx.fillRect(px - 3, gapY - 8, PIPE_W + 6, 8)
  ctx.fillRect(px - 3, gapY + PIPE_GAP, PIPE_W + 6, 8)

  // Ground.
  ctx.fillStyle = '#DED895'
  ctx.fillRect(0, H - GROUND_H, W, GROUND_H)
  ctx.fillStyle = '#C9C46F'
  ctx.fillRect(0, H - GROUND_H, W, 4)

  // Bird: body, wing, beak, eye. At 11 px a bare circle reads as a dot, so the
  // silhouette carries the shape.
  ctx.fillStyle = '#FFD93B'
  ctx.beginPath()
  ctx.arc(BIRD_X, y, BIRD_R, 0, Math.PI * 2)
  ctx.fill()
  // Wing: a smaller circle offset back and down, in a darker tone.
  ctx.fillStyle = '#F0A500'
  ctx.beginPath()
  ctx.arc(BIRD_X - 4, y + 2, 6, 0, Math.PI * 2)
  ctx.fill()
  // Beak: a triangle pointing forward.
  ctx.fillStyle = '#FF6B35'
  ctx.beginPath()
  ctx.moveTo(BIRD_X + BIRD_R - 2, y - 2)
  ctx.lineTo(BIRD_X + BIRD_R + 7, y + 1)
  ctx.lineTo(BIRD_X + BIRD_R - 2, y + 4)
  ctx.closePath()
  ctx.fill()
  // Eye.
  ctx.fillStyle = '#000000'
  ctx.beginPath()
  ctx.arc(BIRD_X + 4, y - 4, 3, 0, Math.PI * 2)
  ctx.fill()

  // Score.
  ctx.fillStyle = '#FFFFFF'
  ctx.font = '24px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(`${score}`, W / 2, 40)

  // The board has no touchscreen and no on-screen affordance, so the start
  // condition has to be written down. Without this the first frame is a bird
  // hanging motionless in the sky and nothing tells the player that a button
  // exists.
  if (started === 0 && alive === 1) {
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 150, W, 44)
    ctx.fillStyle = '#FFFFFF'
    ctx.textAlign = 'center'
    ctx.font = '16px sans-serif'
    ctx.fillText('PRESS UP', W / 2, 158)
    ctx.font = '14px sans-serif'
    ctx.fillText('TO FLAP', W / 2, 178)
  }

  if (alive === 0) {
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 130, W, 44)
    ctx.fillStyle = '#FFFFFF'
    ctx.textAlign = 'center'
    ctx.font = '16px sans-serif'
    ctx.fillText('GAME OVER', W / 2, 138)
    ctx.font = '14px sans-serif'
    ctx.fillText('PRESS UP', W / 2, 158)
  }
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

// ─── The scene ─────────────────────────────────────────────────────────────

const App = com(() => {
  return (
    <div class="flex flex-col w-full h-full bg-gray-800">
      <canvas width={W} height={H} onFrame={tick} onKey={onKey} />
    </div>
  )
})

run(App)
