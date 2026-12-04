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
 * `fillRect`/`arc`/`fillText` calls a browser canvas takes. Declarative
 * children are mounted once and capture their props at mount time, so they
 * cannot animate; a hook that draws is the only way to move something every
 * frame. Nothing is allocated per frame.
 */
import { com } from '@rasenjs/core'
import { run } from '@rasenjs/lvgl'
import { canvas } from './canvas-host'
import { fillRect, arc, fillText } from './canvas'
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
const GRAVITY = 35 // 0.35 px per frame squared
const FLAP = -420 // -4.2 px per frame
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
 * constants above read as per-frame values.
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
function tick(ctx: DeviceContext2D): any {
  const now = uptime_ms()
  // Clamp: a long pause (a slow frame, a debugger) must not teleport the bird
  // through a pipe.
  let dt = lastMs === 0 ? 100 : ((now - lastMs) * 100) / 17
  if (dt > 300) dt = 300
  if (dt < 20) dt = 20
  lastMs = now
  step(dt)
  draw(ctx)
}

/**
 * Paint the current state.
 *
 * The surface is L8 — one byte per pixel, 256 levels of grey — because a
 * 240x320 RGB565 frame is 150 KB and the C3 has no PSRAM. Colour therefore
 * survives only as brightness, so the palette is chosen for **contrast**, not
 * for hue: every element sits at least 40 levels from its neighbours. The
 * original colours put the bird and the ground at the same luma (210), which
 * is why the bird was invisible.
 *
 *   sky 58 · pipe 106 · ground 160 · bird 219 · eye 0 · score 255
 */
function draw(ctx: DeviceContext2D): any {
  const y = birdY / 100
  const px = pipeX / 100

  // Sky.
  ctx.fillStyle = '#2C3E50'
  fillRect(ctx, 0, 0, W, H)

  // Pipes: the gap is `gapY`..`gapY + PIPE_GAP`.
  ctx.fillStyle = '#5D6D7E'
  fillRect(ctx, px, 0, PIPE_W, gapY)
  fillRect(ctx, px, gapY + PIPE_GAP, PIPE_W, H - GROUND_H - gapY - PIPE_GAP)
  // A darker lip on the gap edge so the opening reads as a pipe mouth rather
  // than a plain rectangle.
  ctx.fillStyle = '#3E4C5A'
  fillRect(ctx, px - 3, gapY - 8, PIPE_W + 6, 8)
  fillRect(ctx, px - 3, gapY + PIPE_GAP, PIPE_W + 6, 8)

  // Ground.
  ctx.fillStyle = '#A0A0A0'
  fillRect(ctx, 0, H - GROUND_H, W, GROUND_H)
  ctx.fillStyle = '#7A7A7A'
  fillRect(ctx, 0, H - GROUND_H, W, 4)

  // Bird: body, wing, beak, eye. At 11 px a bare circle reads as a dot, so the
  // silhouette carries the shape.
  ctx.fillStyle = '#FFE066'
  ctx.beginPath()
  arc(ctx, BIRD_X, y, BIRD_R, 6283)
  ctx.fill()
  // Wing: a smaller circle offset back and down, in a darker tone.
  ctx.fillStyle = '#D9A93B'
  ctx.beginPath()
  arc(ctx, BIRD_X - 4, y + 2, 6, 6283)
  ctx.fill()
  // Beak: a triangle pointing forward.
  ctx.fillStyle = '#E07A2F'
  ctx.beginPath()
  ctx.moveTo(BIRD_X + BIRD_R - 2, y - 2)
  ctx.lineTo(BIRD_X + BIRD_R + 7, y + 1)
  ctx.lineTo(BIRD_X + BIRD_R - 2, y + 4)
  ctx.closePath()
  ctx.fill()
  // Eye.
  ctx.fillStyle = '#000000'
  ctx.beginPath()
  arc(ctx, BIRD_X + 4, y - 4, 3, 6283)
  ctx.fill()

  // Score.
  ctx.fillStyle = '#FFFFFF'
  ctx.font = '24px sans-serif'
  ctx.textAlign = 'center'
  fillText(ctx, `${score}`, W / 2, 40)

  // The board has no touchscreen and no on-screen affordance, so the start
  // condition has to be written down. Without this the first frame is a bird
  // hanging motionless in the sky and nothing tells the player that a button
  // exists.
  if (started === 0 && alive === 1) {
    ctx.fillStyle = '#000000'
    fillRect(ctx, 0, 150, W, 44)
    ctx.fillStyle = '#FFFFFF'
    ctx.textAlign = 'center'
    ctx.font = '16px sans-serif'
    fillText(ctx, 'PRESS UP', W / 2, 158)
    ctx.font = '14px sans-serif'
    fillText(ctx, 'TO FLAP', W / 2, 178)
  }

  if (alive === 0) {
    ctx.fillStyle = '#000000'
    fillRect(ctx, 0, 130, W, 44)
    ctx.fillStyle = '#FFFFFF'
    ctx.textAlign = 'center'
    ctx.font = '16px sans-serif'
    fillText(ctx, 'GAME OVER', W / 2, 138)
    ctx.font = '14px sans-serif'
    fillText(ctx, 'PRESS UP', W / 2, 158)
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
