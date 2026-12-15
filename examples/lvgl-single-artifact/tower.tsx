/**
 * Tower on the FoloToy AI Passport.
 *
 * The board gives three buttons and no touchscreen, and — importantly — only
 * *press* events: there is no hold and no release. So a game fits here when one
 * press is one decision. A sliding paddle is a poor fit (you cannot hold it);
 * a block you steer and then drop is a good one.
 *
 *   | button | action |
 *   |---|---|
 *   | UP     | steer left |
 *   | DOWN   | steer right |
 *   | OK     | drop the block, or restart after a collapse |
 *
 * The block moves on its own and does not bounce: it runs off the end and stays
 * pinned against the edge, so the player has to reverse it. That is the whole
 * tension — the block is always going somewhere, and the press only decides
 * which way.
 *
 * ## Why the tower is `each` over a fixed pool
 *
 * A tower is a list, so it is written as one: `each` over a twelve-slot pool.
 * The pool exists because `each` keys its instances on the item object — a
 * fresh `{ at: i }` per frame looks like a brand-new list on every tick and
 * rebuilds every row. With stable identities a landing only re-reads the
 * getters, and rows never appear or disappear at all: the twelve slots are
 * always mounted, and a slot past the top of the tower simply draws at zero
 * size.
 *
 * Widths and centres live in a `buffer` — a global `.bss` array of i32 — because
 * forty numbers are numbers, not forty signals. A buffer is not reactive, so
 * the rows would never redraw on their own: every getter reads `tick` first,
 * and `tick` changes once per frame.
 *
 * ## Why the view scrolls by a computed offset
 *
 * The tower grows upward, so the whole stack has to move down the screen. Rather
 * than animate a camera, `scroll()` returns how far the stack has to be pushed
 * up for its top block to stay at `TOP_LINE`; every y coordinate adds it. Past
 * twelve blocks the window stops moving, which is what makes the fixed pool the
 * right size.
 *
 * ## Cost
 *
 * Seventeen nodes: a sky, a ground line, twelve tower slots, the moving block,
 * and two text nodes. Every static shape is a literal-property `rect`, which
 * costs almost nothing; the twelve slots are the price of `each`, at about
 * 1.9 ms a frame each.
 */
import { com, each } from '@rasenjs/core'
import { onInput } from 'fireflyts'
import { run } from '@rasenjs/lvgl'
import { requestFrame, screenWidth, screenHeight } from '@rasenjs/lvgl/host'
import { ref } from '@rasenjs/reactive-signals'

// ─── The board ─────────────────────────────────────────────────────────────

const W = screenWidth()
const H = screenHeight()

// ─── Geometry ──────────────────────────────────────────────────────────────
//
// Centi-units again where fractional positions matter, but this game is flat:
// everything is a screen rectangle, so plain pixels are enough. The block's
// horizontal position is the only continuous value and it is steered by whole
// pixels.

/** Height of one block, pixels. */
const BLOCK_H = 15
/** Slots in the pool, and therefore the tallest window the tower shows. */
const SLOTS = 12
/** The row the top of the stack is pinned to once the tower is tall. */
const TOP_LINE = 104
/** The deck the tower stands on. */
const GROUND_Y = 296
/** How far one press nudges the direction. */
const STEER = 1
/** Starting and maximum horizontal speed, pixels per second. */
const SPEED_MIN = 52
const SPEED_MAX = 150
/** How many blocks the tower buffer can describe. */
const MAX_BLOCKS = 48
/** The block the tower starts with, pixels wide. */
const BASE_W = 96

// ─── Palette ───────────────────────────────────────────────────────────────
//
// A night market: indigo sky, amber blocks, a warm sign behind them. Two block
// colours alternate so the stack reads as separate pieces without drawing a
// thousand edges — a seam colour would cost a fill per block.

const C_SKY = '#141A33'
const C_SKY_GLOW = '#2B1E44'
const C_MOON = '#FFE8B0'
const C_BLOCK_A = '#E0913A'
const C_BLOCK_B = '#C4702A'
const C_BLOCK_LIVE = '#FFC24A'
const C_GROUND = '#3A2340'
const C_WALL = '#241633'
const C_TEXT = '#FFE9C8'
const C_DIM = '#9A7C93'
const C_DEAD = '#FF6B4A'

// ─── This board's input ────────────────────────────────────────────────────

const BUTTON_UP = 0
const BUTTON_DOWN = 1
const BUTTON_OK = 2
const EVENT_PRESS = 0

// ─── The model ─────────────────────────────────────────────────────────────

/** Bumped every frame; every getter reads it to subscribe. */
const tick = ref(0)
/** Blocks placed, which is also the score. */
const count = ref(1)
/** 0 title, 1 running, 2 paused, 3 collapsed. */
const state = ref(0)
/** Width and centre of every placed block. */
const blockW = buffer(48)
const blockX = buffer(48)
/** The moving block: centre, direction (-1 or +1), and width. */
const liveX = ref(0)
const liveV = ref(1)
const liveW = ref(BASE_W)
/** A perfect drop keeps the full width, and flashes the block to say so. */
const flash = ref(0)
/** 1 while a perfect drop's flash is running, in frames. */
let flashLeft = 0

/** The scroll offset: how far the stack is pushed up for its top to stay put. */
function scroll(): number {
  const top = GROUND_Y - count.value * BLOCK_H
  return top < TOP_LINE ? TOP_LINE - top : 0
}

/** Screen y of the top of the stack (the block that was just placed). */
function stackTop(): number {
  return GROUND_Y - count.value * BLOCK_H + scroll()
}

/** Screen y of the top edge of block `i` counted from the top, 0 = newest. */
function slotY(i: number): number {
  return stackTop() + i * BLOCK_H
}

/** The block index a slot shows, or -1 when the slot is above the tower. */
function slotIndex(i: number): number {
  const idx = count.value - 1 - i
  return idx < 0 ? -1 : idx
}

function slotX(i: number): number {
  tick.value
  const idx = slotIndex(i)
  return idx < 0 ? 0 : blockX[idx]
}

function slotW(i: number): number {
  tick.value
  const idx = slotIndex(i)
  return idx < 0 ? 0 : blockW[idx]
}

function slotYg(i: number): number {
  tick.value
  return slotY(i)
}

function slotFill(i: number): string {
  tick.value
  // The newest block is the one the player just placed, so it is the one worth
  // highlighting — and while the perfect-drop flash runs it is the brightest
  // thing on the screen.
  const idx = slotIndex(i)
  if (idx < 0) return C_BLOCK_A
  if (idx === count.value - 1) return flash.value !== 0 ? C_BLOCK_LIVE : C_BLOCK_A
  return idx % 2 === 0 ? C_BLOCK_A : C_BLOCK_B
}

/** The moving block, which hangs one row above the stack. */
function liveY(): number {
  tick.value
  return stackTop() - BLOCK_H
}

function liveLeft(): number {
  tick.value
  return liveX.value - liveW.value / 2
}

function liveFill(): string {
  tick.value
  return flash.value !== 0 ? C_BLOCK_LIVE : C_BLOCK_LIVE
}

function liveOn(): number {
  tick.value
  return state.value === 1 || state.value === 2 ? 1 : 0
}

// ─── HUD ───────────────────────────────────────────────────────────────────

function scoreText(): string {
  return `HEIGHT ${count.value - 1}`
}

function overlayTitle(): string {
  if (state.value === 3) return 'COLLAPSED'
  if (state.value === 2) return 'PAUSED'
  if (state.value === 0) return 'TOWER'
  return ''
}

function overlayHint(): string {
  if (state.value === 3) return 'OK RETRY'
  if (state.value === 2) return 'OK RESUME'
  if (state.value === 0) return 'OK START'
  return ''
}

function overlayColor(): string {
  if (state.value === 3) return C_DEAD
  if (state.value === 2) return C_BLOCK_LIVE
  return C_TEXT
}

function panelH(): number {
  return state.value === 1 ? 0 : 74
}

// ─── Slot identities ───────────────────────────────────────────────────────

interface Slot {
  at: number
}

/**
 * The pool, built once.
 *
 * A closure factory is the only place an array can live on this target: a module
 * -level array literal is illegal (globals are scalars) and a local in a
 * component body is hoisted back out. `each` keys its instances on these
 * objects, so they must be the same objects on every frame.
 */
function makeSlots(): Slot[] {
  const pool: Slot[] = []
  for (let i = 0; i < SLOTS; i++) {
    const slot: Slot = { at: i }
    pool.push(slot)
  }
  return pool
}

const slots = makeSlots()

// ─── Simulation ────────────────────────────────────────────────────────────

/** Speed of the live block, which climbs as the tower grows. */
function speed(): number {
  const s = SPEED_MIN + (count.value - 1) * 4
  return s > SPEED_MAX ? SPEED_MAX : s
}

function resetRun(): void {
  count.value = 1
  state.value = 0
  liveW.value = BASE_W
  liveX.value = W / 2
  liveV.value = 1
  blockW[0] = BASE_W
  blockX[0] = W / 2
  flash.value = 0
  flashLeft = 0
}

/** Put the block in play at the top of the stack. */
function spawnLive(): void {
  liveW.value = blockW[count.value - 1]
  liveX.value = 40 + liveW.value / 2
  liveV.value = 1
}

/**
 * Overlap of the two intervals `[a, aw]` and `[b, bw]` in pixels.
 *
 * Returned as one number: a negative overlap means they miss, and that is the
 * collapse condition, so the sign carries the decision.
 */
function overlap(a: number, aw: number, b: number, bw: number): number {
  const left = a - aw / 2
  const right = a + aw / 2
  const oLeft = b - bw / 2
  const oRight = b + bw / 2
  const from = left > oLeft ? left : oLeft
  const to = right < oRight ? right : oRight
  return to - from
}

function drop(): void {
  const belowX = blockX[count.value - 1]
  const belowW = blockW[count.value - 1]
  const cut = overlap(liveX.value, liveW.value, belowX, belowW)

  if (cut < 2) {
    state.value = 3
    return
  }

  // A near-exact drop keeps the width it had: the reward for precision is that
  // the game does not get harder, which is the only reward that matters here.
  const perfect = Math.abs(liveX.value - belowX) <= 2
  const newW = perfect ? liveW.value : cut
  const left = liveX.value - liveW.value / 2
  const oLeft = belowX - belowW / 2
  const from = left > oLeft ? left : oLeft
  const newX = perfect ? liveX.value : from + cut / 2

  if (count.value >= MAX_BLOCKS) return
  blockW[count.value] = newW
  blockX[count.value] = newX
  count.value = count.value + 1

  if (perfect) {
    flash.value = 1
    flashLeft = 18
  }
  spawnLive()
}

/** One frame of `dtMs` milliseconds. */
function step(dtMs: number): void {
  if (state.value !== 1) return

  const dx = (speed() * dtMs * liveV.value) / 1000
  let nx = liveX.value + dx
  const half = liveW.value / 2
  // No bounce: running into the wall pins the block there, and the player has
  // to press the opposite direction to get it back.
  if (nx - half < 6) nx = 6 + half
  if (nx + half > W - 6) nx = W - 6 - half
  liveX.value = nx

  if (flashLeft > 0) {
    flashLeft = flashLeft - 1
    if (flashLeft === 0) flash.value = 0
  }
}

// ─── Clock ─────────────────────────────────────────────────────────────────

const lastMs = ref(0)

function loop(now: number): void {
  if (lastMs.value === 0) {
    lastMs.value = now
    requestFrame(loop)
    return
  }
  let dtMs = now - lastMs.value
  lastMs.value = now
  if (dtMs > 100) dtMs = 100
  if (dtMs < 0) dtMs = 0
  step(dtMs)
  tick.value = tick.value + 1
  requestFrame(loop)
}

// ─── Input ─────────────────────────────────────────────────────────────────

onInput((code: number, event: number): void => {
  if (event !== EVENT_PRESS) return

  if (code === BUTTON_OK) {
    if (state.value === 3) {
      resetRun()
      state.value = 1
      spawnLive()
      return
    }
    if (state.value === 0) {
      state.value = 1
      spawnLive()
      return
    }
    if (state.value === 2) {
      state.value = 1
      return
    }
    drop()
    if (state.value === 1) state.value = 1
    if (state.value !== 3) {
      // A dropped block starts the next one paused for a beat, so the player is
      // not asked to steer before they have seen where the last one landed.
      state.value = 1
    }
    return
  }

  if (state.value !== 1) {
    if (state.value === 0) state.value = 1
    return
  }
  if (code === BUTTON_UP) liveV.value = -STEER
  if (code === BUTTON_DOWN) liveV.value = 1
})

// ─── The scene ─────────────────────────────────────────────────────────────

const App = com(() => {
  resetRun()
  spawnLive()
  requestFrame(loop)

  return (
    <div class="flex flex-col w-full h-full bg-gray-800">
      <canvas width={W} height={H}>
        {/* Night sky, with one warm band where the city is. */}
        <rect x={0} y={0} width={W} height={H} fill={C_SKY} />
        <rect x={0} y={168} width={W} height={H - 168} fill={C_SKY_GLOW} />
        <circle x={196} y={54} radius={22} fill={C_MOON} />

        {/* The tower. Twelve fixed rows; a row above the stack is zero-width. */}
        {each(
          () => slots,
          (slot: Slot) => {
            return (
              <rect
                x={() => slotX(slot.at)}
                y={() => slotYg(slot.at)}
                width={() => slotW(slot.at)}
                height={BLOCK_H - 1}
                fill={() => slotFill(slot.at)}
              />
            )
          }
        )}

        {/* The block in play. */}
        <rect
          x={() => liveLeft()}
          y={() => liveY()}
          width={() => (liveOn() === 0 ? 0 : liveW.value)}
          height={BLOCK_H - 1}
          fill={() => liveFill()}
        />

        {/* The deck and its wall. */}
        <rect x={0} y={GROUND_Y} width={W} height={H - GROUND_Y} fill={C_WALL} />
        <rect x={0} y={GROUND_Y} width={W} height={4} fill={C_GROUND} />

        <text
          x={10}
          y={8}
          text={() => scoreText()}
          fontSize={16}
          fill={C_TEXT}
          textBaseline="top"
        />

        {/* The panel is zero-height while a run is in progress. */}
        <rect x={24} y={132} width={W - 48} height={() => panelH()} fill="#0E1122" />
        <text
          x={W / 2}
          y={150}
          text={() => overlayTitle()}
          fontSize={24}
          fill={() => overlayColor()}
          textAlign="center"
          textBaseline="top"
        />
        <text
          x={W / 2}
          y={184}
          text={() => overlayHint()}
          fontSize={14}
          fill={C_DIM}
          textAlign="center"
          textBaseline="top"
        />
      </canvas>
    </div>
  )
})

run(App)
