/**
 * Ember Trail on the FoloToy AI Passport — a pseudo-3D port.
 *
 * The browser version (`examples/ember-trail`) is a three.js scene: a
 * procedurally generated bridge, a low-poly courier walking away from the
 * camera, crates that slide into your lane and spit fireballs, and a warm
 * fogged sunset over purple mountains. This port keeps the *simulation* — three
 * lanes, crates that slide as they close in, fireballs, a score that climbs as
 * you clear them — and rebuilds the scene the way a software renderer would: a
 * projected deck and scaled billboards.
 *
 *   | button | action |
 *   |---|---|
 *   | UP     | move left |
 *   | DOWN   | move right |
 *   | OK     | start, pause/resume, or restart after a crash |
 *
 * ## The projection
 *
 * One pinhole camera at height `CAM_Y` looking down the track. A point `d`
 * units ahead lands at `HORIZON + CAM_Y * FOCAL / d`, and its lateral offset
 * scales by `FOCAL / d`. Everything below is that formula; there is no matrix
 * and no depth buffer, because a billboard that is always facing the camera
 * needs neither.
 *
 * ## Why the deck is a quad and not a stack of strips
 *
 * A deck seen in perspective is a **trapezoid**: its edges converge on the
 * vanishing point. Four horizontal rectangles of decreasing width are not a
 * trapezoid, they are a staircase — the edges step inward in 40 px jumps and the
 * eye reads a stack of boxes, which is what the first version of this scene did.
 *
 * So every perspective surface here is a four-point polygon:
 *
 *   - `<quad>` is a canvas-2d component taking eight scalar coordinates.
 *   - Scalars matter on this backend. `polygon` takes a `points` array, an array
 *     needs a closure factory to live on the heap here, and a prop that crosses
 *     the AOT boundary as an array can degrade to a dictionary — which is how
 *     `each` crashed once. Eight numbers have no such failure mode.
 *
 * ## Why the node count is the budget
 *
 * Every node in the tree costs about 1.5 ms a frame whether or not it draws
 * anything — the traversal and the property reads dominate, not the pixels. A
 * `fillRect` is nearly free, a path fill is a few milliseconds, and thirty nodes
 * exhaust the heap outright. Twenty-six is the ceiling, so each shape below is
 * earning its place.
 *
 * ## Why the crates and fireballs are fixed slots
 *
 * `each` keys its instances on the item object, so a list that gains and loses
 * entries rebuilds rows — and a getter that allocates a fresh array every frame
 * runs the heap out in seconds. The crates live in a ring instead: one that
 * falls behind is respawned far ahead, the slots never change, and only the
 * row getters re-read.
 */
import { com } from '@rasenjs/core'
import { onInput } from 'fireflyts'
import { run } from '@rasenjs/lvgl'
import { requestFrame, screenWidth, screenHeight } from '@rasenjs/lvgl/host'
import { ref } from '@rasenjs/reactive-signals'

// ─── The board ─────────────────────────────────────────────────────────────

const W = screenWidth()
const H = screenHeight()

// ─── Projection ────────────────────────────────────────────────────────────
//
// Everything is in **centi-units**: one world unit is 100. The AOT subset maps
// `number` to i32, so a fractional world would truncate — and at the near edge
// one world unit is about one screen pixel, which is too coarse to hide.
// Scaling by 100 keeps the whole projection in integers and still resolves
// sub-pixel motion.

/** The sky meets the deck here. */
const HORIZON = 92
const FOCAL = 168
/** Camera height, centi-units. */
const CAM_Y = 175
/** Half the deck's width, centi-units. */
const ROAD_HALF = 78
/** Lane spacing, centi-units; the lanes sit at -LANE_W, 0, +LANE_W. */
const LANE_W = 44
/** Crates in the ring. */
const CRATES = 2
/** How far ahead the courier stands, centi-units. */
const PLAYER_D = 150
/** Crate dimensions, centi-units. */
const CRATE_W = 44
const CRATE_H = 44
const CRATE_DEPTH = 60
/** Rail height above the deck, centi-units. */
const RAIL_H = 30
/** The nearest distance anything may be drawn at. Closer than this the
    projection divides by something small enough to leave the screen. */
const D_NEAR = (CAM_Y * FOCAL) / (H - HORIZON)
/** How far the deck reaches, centi-units. */
const D_FAR = 2600
/** The torii gate's distance, centi-units. */
const TORII_D = 520
/** Gate height above the deck, centi-units. */
const TORII_H = 320
/** Where the gate's uprights stand, centi-units from the centre line. */
const TORII_W = ROAD_HALF + 30
/** Cross-planks on the deck. */
const RUNGS = 2
const RUNG_GAP = 420
/** A plank's thickness along the road, centi-units. */
const RUNG_T = 40

// ─── Palette ───────────────────────────────────────────────────────────────
//
// The reference is a sunset on a lacquered bridge: a warm orange deck with
// bright rails, deep purple mountains behind, a yellow sun low on the left and
// an orange torii standing over the road. Flat colours, because the original is
// a low-poly scene with vertex colours, not a textured one.

const C_SKY_B = '#5E2148'
const C_SKY_C = '#A8402A'
const C_SUN = '#FFD24A'
const C_MOUNT = '#3A1F42'
/** The valley either side of the bridge: without it the deck floats in black. */
const C_GROUND = '#231029'
const C_DECK = '#8A4522'
const C_PLANK = '#BE7038'
const C_RAIL = '#E4732F'
const C_TORII = '#D2501F'
const C_TORII_HI = '#F0793A'
const C_CRATE = '#8E2F16'
const C_CRATE_TOP = '#E89A32'
const C_BALL = '#FFCC66'
const C_COURIER = '#2B2B44'
const C_PACK = '#191A28'
const C_SASH = '#E0602C'
const C_TEXT = '#FFE9C8'
const C_DIM = '#C79A72'
const C_DEAD = '#FF6B4A'

// ─── This board's input ────────────────────────────────────────────────────

const BUTTON_UP = 0
const BUTTON_DOWN = 1
const BUTTON_OK = 2
const EVENT_PRESS = 0

// ─── The model ─────────────────────────────────────────────────────────────

/** Distance travelled, centi-units. */
const s = ref(0)
/** Target lane: 0 left, 1 centre, 2 right. */
const lane = ref(1)
/** Smoothed lateral position, centi-units. */
const x = ref(0)
/** Centi-units per second. Climbs with the score. */
const speed = ref(520)
const score = ref(0)
const started = ref(0)
const paused = ref(0)
const dead = ref(0)
/** Bumped every frame; the getters read it to subscribe. */
const tick = ref(0)
const seed = ref(20261212)

/** Crate ring. `dist` is how far ahead, centi-units; negative is behind. */
const crateDist = buffer(2)
const crateLane = buffer(2)
const crateFrom = buffer(2)
/** Current lateral offset, centi-units, recomputed each frame. */
const crateOff = buffer(2)
/** Fireball distance ahead, centi-units; 0 means none in flight. */
const crateBall = buffer(2)
/** The line the fireball was fired on. Captured at launch: a fireball that kept
 *  reading the crate's live offset would follow the crate and could not be
 *  dodged by changing lane. */
const crateBallOff = buffer(2)
/** 1 once the crate has been counted for the score. */
const crateScored = buffer(2)

/** A number in `[0, n)`. xorshift32, because the device has no `Math.random`. */
function rnd(n: number): number {
  seed.value = seed.value ^ (seed.value << 13)
  seed.value = seed.value ^ (seed.value >>> 17)
  seed.value = seed.value ^ (seed.value << 5)
  const v = seed.value & 0x7fffffff
  return v % n
}

/** Screen y of a point `d` centi-units ahead. */
function projY(d: number): number {
  return HORIZON + (CAM_Y * FOCAL) / d
}

/** Screen x of a lateral offset `wx` (centi-units) at `d` centi-units ahead. */
function projX(wx: number, d: number): number {
  return W / 2 + (wx * FOCAL) / d
}

/** Screen size of a world-space length `len` (centi-units) at `d` ahead. */
function projSize(len: number, d: number): number {
  return (len * FOCAL) / d
}

/** The deck edge's screen x on `side` (-1 / +1) at `d` ahead. */
function edgeX(side: number, d: number): number {
  return projX(side * ROAD_HALF, d)
}

/** The top of the rail wall on screen at `d`: the deck row, less its height. */
function railTopY(d: number): number {
  return projY(d) - projSize(RAIL_H, d)
}

/** The gate's upright width and beam thickness on screen. */
function gatePostW(): number {
  const w = projSize(18, TORII_D)
  return w < 4 ? 4 : w
}

function gateBeamH(): number {
  const h = projSize(28, TORII_D)
  return h < 2 ? 2 : h
}

// ─── Static geometry ───────────────────────────────────────────────────────
//
// The deck, the rails, the gate and the ridge never move: the camera translates
// but the road's shape is fixed. Their screen coordinates are therefore
// constants, evaluated once here, and passed to JSX as plain numbers — which is
// the cheapest thing a prop can be on this target, because a literal is read
// once at mount rather than once per band.

const DECK_NL = edgeX(-1, D_NEAR)
const DECK_NR = edgeX(1, D_NEAR)
const DECK_FL = edgeX(-1, D_FAR)
const DECK_FR = edgeX(1, D_FAR)
const DECK_FY = projY(D_FAR)
const RAIL_NY = railTopY(D_NEAR)
const RAIL_FY = railTopY(D_FAR)

// The torii stands at a fixed distance, so all six of its numbers are constants.
const GATE_LX = projX(-TORII_W, TORII_D) - gatePostW() / 2
const GATE_RX = projX(TORII_W, TORII_D) - gatePostW() / 2
const GATE_W = gatePostW()
const GATE_H = projY(TORII_D) - (projY(TORII_D) - projSize(TORII_H, TORII_D))
const GATE_TOPY = projY(TORII_D) - projSize(TORII_H, TORII_D)
const GATE_BEAM_X = projX(-(TORII_W + 34), TORII_D)
const GATE_BEAM_W = projSize((TORII_W + 34) * 2, TORII_D)
const GATE_BEAM_H = gateBeamH()

// The sun does not move either.
const SUN_X = 52
const SUN_Y = 36
const SUN_R = 28
const RIDGE_PEAK_X = 98
const RIDGE_PEAK_Y = HORIZON - 46
const RIDGE_RIGHT_Y = HORIZON - 4

// ─── Dynamic geometry, cached once per frame ───────────────────────────────
//
// A canvas is drawn once per band — three times a frame — and every node's every
// prop is re-read on each of those passes. Computing the projection inside a
// getter therefore multiplied its cost by three for no benefit: the camera only
// moves once per frame. `refresh()` fills these, and the getters below hand back
// a cached number.

const rungRX = buffer(2)
const rungRY = buffer(2)
const rungRW = buffer(2)
const rungRH = buffer(2)
const rungNearY = buffer(2)
const rungFarY = buffer(2)
const rungNearL = buffer(2)
const rungNearR = buffer(2)
const rungFarL = buffer(2)
const rungFarR = buffer(2)

const crateFL = buffer(2)
const crateFR = buffer(2)
const crateFT = buffer(2)
const crateFY = buffer(2)
const crateFW = buffer(2)
const crateFH = buffer(2)
const crateLBL = buffer(2)
const crateLBR = buffer(2)
const crateLY = buffer(2)

const ballCX = buffer(2)
const ballCY = buffer(2)
const ballCR = buffer(2)

/** The courier's numbers for this frame. */
let pX = 0
let pY = 0
let pS = 0
let pBob = 0

/** Distance ahead of rung `i`, wrapped into `(0, RUNGS * RUNG_GAP)`. */
function rungD(i: number): number {
  const span = RUNGS * RUNG_GAP
  let d = (i * RUNG_GAP - (s.value % span) + span) % span
  if (d < D_NEAR + 60) d = d + span
  return d
}

function rungNearYG(i: number): number {
  tick.value
  return rungNearY[i]
}

function rungFarYG(i: number): number {
  tick.value
  return rungFarY[i]
}

function rungXG(i: number): number {
  tick.value
  return rungRX[i]
}

function rungYG(i: number): number {
  tick.value
  return rungRY[i]
}

function rungWG(i: number): number {
  tick.value
  return rungRW[i]
}

function rungHG(i: number): number {
  tick.value
  return rungRH[i]
}

function rungNearLG(i: number): number {
  tick.value
  return rungNearL[i]
}

function rungNearRG(i: number): number {
  tick.value
  return rungNearR[i]
}

function rungFarLG(i: number): number {
  tick.value
  return rungFarL[i]
}

function rungFarRG(i: number): number {
  tick.value
  return rungFarR[i]
}

/** 0 when the crate is out of range, so nothing of it draws. */
function crateOn(i: number): number {
  return crateDist[i] > 150 && crateDist[i] < 2400 ? 1 : 0
}

function crateFLG(i: number): number {
  tick.value
  return crateFL[i]
}

function crateFRG(i: number): number {
  tick.value
  return crateFR[i]
}

function crateFTG(i: number): number {
  tick.value
  return crateFT[i]
}

function crateFHY(i: number): number {
  tick.value
  return crateFH[i]
}

function crateFWG(i: number): number {
  tick.value
  return crateFW[i]
}

function crateFYG(i: number): number {
  tick.value
  return crateFY[i]
}

function crateLBLG(i: number): number {
  tick.value
  return crateLBL[i]
}

function crateLBRG(i: number): number {
  tick.value
  return crateLBR[i]
}

function crateLYG(i: number): number {
  tick.value
  return crateLY[i]
}

function ballOn(i: number): number {
  return crateBall[i] > 130 && crateBall[i] < 2400 ? 1 : 0
}

function ballXG(i: number): number {
  tick.value
  return ballCX[i]
}

function ballYG(i: number): number {
  tick.value
  return ballCY[i]
}

function ballRG(i: number): number {
  tick.value
  return ballCR[i]
}

function pXG(): number {
  tick.value
  return pX
}

function pYG(): number {
  tick.value
  return pY
}

/** The body's four corners: shoulders wider than hips, so it reads as a figure. */
function body0X(): number {
  tick.value
  return pX - (pS * 34) / 100
}

function body1X(): number {
  tick.value
  return pX + (pS * 34) / 100
}

function body3X(): number {
  tick.value
  return pX - (pS * 24) / 100
}

function body2X(): number {
  tick.value
  return pX + (pS * 24) / 100
}

function bodyTopY(): number {
  tick.value
  return pY - pS + pBob
}

function packXG(): number {
  tick.value
  return pX - (pS * 30) / 100
}

function packYG(): number {
  tick.value
  return pY - (pS * 130) / 100 + pBob
}

function packWG(): number {
  tick.value
  return (pS * 60) / 100
}

function packHG(): number {
  tick.value
  return (pS * 74) / 100
}

function sashYG(): number {
  tick.value
  return pY - (pS * 58) / 100 + pBob
}

function sashHG(): number {
  tick.value
  const h = (pS * 13) / 100
  return h < 2 ? 2 : h
}

function headXG(): number {
  tick.value
  return pX - (pS * 16) / 100
}

function headYG(): number {
  tick.value
  return pY - (pS * 152) / 100 + pBob
}

function headWG(): number {
  tick.value
  return (pS * 32) / 100
}

function headHG(): number {
  tick.value
  return (pS * 32) / 100
}

/** Fill the per-frame cache. Called once, after the simulation steps. */
function refresh(): void {
  pBob = Math.round(Math.sin(s.value * 0.026) * 2)
  pX = projX(x.value, PLAYER_D)
  pY = projY(PLAYER_D)
  pS = projSize(54, PLAYER_D)

  for (let i = 0; i < RUNGS; i++) {
    const d = rungD(i)
    rungNearY[i] = projY(d)
    rungFarY[i] = projY(d + RUNG_T)
    rungNearL[i] = edgeX(-1, d)
    rungNearR[i] = edgeX(1, d)
    rungFarL[i] = edgeX(-1, d + RUNG_T)
    rungFarR[i] = edgeX(1, d + RUNG_T)
    rungRX[i] = edgeX(-1, d)
    rungRY[i] = projY(d + RUNG_T)
    rungRW[i] = edgeX(1, d) - edgeX(-1, d)
    const h = projY(d) - projY(d + RUNG_T)
    rungRH[i] = h < 2 ? 2 : h
  }

  for (let i = 0; i < CRATES; i++) {
    if (crateOn(i) === 0) {
      crateFL[i] = 0
      crateFR[i] = 0
      crateFT[i] = 0
      crateFY[i] = 0
      crateFW[i] = 0
      crateFH[i] = 0
      crateLBL[i] = 0
      crateLBR[i] = 0
      crateLY[i] = 0
    } else {
      const d = crateDist[i]
      const cx = projX(crateOff[i], d)
      const half = projSize(CRATE_W, d) / 2
      const h = projSize(CRATE_H, d)
      const db = d + CRATE_DEPTH
      crateFL[i] = cx - half
      crateFR[i] = cx + half
      crateFY[i] = projY(d)
      crateFT[i] = projY(d) - h
      crateFW[i] = projSize(CRATE_W, d)
      crateFH[i] = h
      crateLBL[i] = projX(crateOff[i], db) - projSize(CRATE_W, db) / 2
      crateLBR[i] = projX(crateOff[i], db) + projSize(CRATE_W, db) / 2
      crateLY[i] = projY(db) - projSize(CRATE_H, db)
    }

    if (ballOn(i) === 0) {
      ballCX[i] = 0
      ballCY[i] = 0
      ballCR[i] = 0
    } else {
      const b = crateBall[i]
      const r = projSize(22, b)
      ballCR[i] = r < 2 ? 2 : r
      ballCX[i] = projX(crateBallOff[i], b) - ballCR[i]
      ballCY[i] = projY(b) - projSize(46, b) - ballCR[i]
    }
  }
}

// ─── HUD ───────────────────────────────────────────────────────────────────

function scoreText(): string {
  return `SCORE ${score.value}`
}

function overlayTitle(): string {
  if (dead.value !== 0) return 'CRASHED'
  if (paused.value !== 0) return 'PAUSED'
  if (started.value === 0) return 'EMBER TRAIL'
  return ''
}

function overlayHint(): string {
  if (dead.value !== 0) return 'OK RESTART'
  if (paused.value !== 0) return 'OK RESUME'
  if (started.value === 0) return 'OK START'
  return ''
}

function overlayColor(): string {
  if (dead.value !== 0) return C_DEAD
  if (paused.value !== 0) return C_CRATE_TOP
  return C_TEXT
}

// ─── Simulation ────────────────────────────────────────────────────────────

/** The lane the previous crate was assigned, so the next one can differ. */
let lastLane = 1

function spawnCrate(i: number, at: number): void {
  crateDist[i] = at
  // A repeat of the last lane means the player who just dodged has to dodge the
  // same way again with no gap; alternating gives the dodge room to land.
  const pick = rnd(3)
  let chosen = pick === lastLane ? (pick + 1) % 3 : pick
  // The player starts in the centre lane with no time to react, so the first
  // crate of a run must not be there.
  if (crateDist[i] > 1000 && chosen === 1) chosen = 0
  crateLane[i] = chosen
  lastLane = chosen
  // Slide in from a neighbouring lane, the way the browser version's crates do.
  crateFrom[i] = (crateLane[i] + (rnd(2) === 0 ? 1 : 2)) % 3
  crateOff[i] = (crateFrom[i] - 1) * LANE_W
  crateBall[i] = 0
  crateBallOff[i] = crateOff[i]
  crateScored[i] = 0
}

function resetRun(): void {
  s.value = 0
  lane.value = 1
  x.value = 0
  speed.value = 520
  score.value = 0
  started.value = 0
  paused.value = 0
  dead.value = 0
  for (let i = 0; i < CRATES; i++) spawnCrate(i, 1100 + i * 900)
  tick.value = tick.value + 1
}

/** One simulation step of `dtMs` milliseconds. */
function step(dtMs: number): void {
  if (dead.value !== 0) return
  if (started.value === 0) return
  if (paused.value !== 0) return

  const ds = (speed.value * dtMs) / 1000
  s.value = s.value + ds

  // The courier eases toward its lane rather than snapping. A third of the
  // remaining distance per frame settles in about three frames, which reads as
  // a dodge rather than a teleport.
  const target = (lane.value - 1) * LANE_W
  const diff = target - x.value
  let stepX = diff / 3
  if (stepX === 0 && diff !== 0) stepX = diff > 0 ? 1 : -1
  x.value = x.value + stepX

  for (let i = 0; i < CRATES; i++) {
    crateDist[i] = crateDist[i] - ds
    const d = crateDist[i]

    // Slide from the entry lane to the final one over the last few units.
    const fromC = (crateFrom[i] - 1) * LANE_W
    const toC = (crateLane[i] - 1) * LANE_W
    let t = ((1400 - d) * 100) / 700
    if (t < 0) t = 0
    if (t > 100) t = 100
    crateOff[i] = fromC + ((toC - fromC) * t) / 100

    // Fire once, when the crate is close enough to matter.
    if (crateBall[i] === 0 && d < 680 && d > 380) {
      crateBall[i] = d
      crateBallOff[i] = crateOff[i]
    }
    if (crateBall[i] > 0) {
      crateBall[i] = crateBall[i] - (ds * 16) / 10
      if (crateBall[i] < -200) crateBall[i] = 0
    }

    // Score a crate once it is behind the courier.
    if (crateScored[i] === 0 && d < 80) {
      crateScored[i] = 1
      score.value = score.value + 1
      if (speed.value < 1300) speed.value = speed.value + 12
    }

    if (d < -300) spawnCrate(i, 1900 + rnd(900))

    // Collision: the crate body, then its fireball.
    if (d > 108 && d < 178 && Math.abs(crateOff[i] - x.value) < 34) {
      dead.value = 1
      return
    }
    const b = crateBall[i]
    if (b > 112 && b < 172 && Math.abs(crateBallOff[i] - x.value) < 30) {
      dead.value = 1
      return
    }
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
  // A long stall must not teleport the runner through a crate.
  if (dtMs > 100) dtMs = 100
  if (dtMs < 0) dtMs = 0
  step(dtMs)
  // Fill the per-frame cache before the tick: the getters hand back these
  // numbers, and they are read once per node per band.
  refresh()
  // One tick per frame: every getter subscribes to it, so the whole scene
  // re-reads once, on the frame the simulation just advanced.
  tick.value = tick.value + 1
  requestFrame(loop)
}

// ─── Input ─────────────────────────────────────────────────────────────────

onInput((code: number, event: number): void => {
  if (event !== EVENT_PRESS) return
  if (code === BUTTON_OK) {
    if (dead.value !== 0) {
      // A restart is a restart, not a return to the title screen: the press was
      // meant to put the player back on the road, and a second prompt made the
      // button feel unresponsive.
      resetRun()
      started.value = 1
      return
    }
    if (started.value === 0) {
      started.value = 1
      return
    }
    paused.value = paused.value === 0 ? 1 : 0
    return
  }
  if (paused.value !== 0 || dead.value !== 0) return
  if (started.value === 0) started.value = 1
  if (code === BUTTON_UP && lane.value > 0) lane.value = lane.value - 1
  if (code === BUTTON_DOWN && lane.value < 2) lane.value = lane.value + 1
})

// ─── The scene ─────────────────────────────────────────────────────────────

const App = com(() => {
  resetRun()
  refresh()
  requestFrame(loop)

  return (
    <div class="flex flex-col w-full h-full bg-gray-800">
      <canvas width={W} height={H}>
        {/* The sunset. The bands warm toward the horizon, which is what the
            reference's fog does to everything in the distance. */}
        <rect x={0} y={0} width={W} height={HORIZON - 28} fill={C_SKY_B} />
        <rect x={0} y={HORIZON - 28} width={W} height={DECK_FY - HORIZON + 30} fill={C_SKY_C} />
        {/* The valley either side of the bridge. Without it the deck floats in
            whatever the frame was cleared to, which read as a black hole. */}
        <rect x={0} y={HORIZON} width={W} height={H - HORIZON} fill={C_GROUND} />
        <circle x={SUN_X} y={SUN_Y} radius={SUN_R} fill={C_SUN} />

        {/* The far ridge: a silhouette, which is all that reads at this
            distance, and the shape the deck vanishes into. */}
        <quad
          x0={0}
          y0={HORIZON}
          x1={RIDGE_PEAK_X}
          y1={RIDGE_PEAK_Y}
          x2={W}
          y2={RIDGE_RIGHT_Y}
          x3={W}
          y3={HORIZON}
          fill={C_MOUNT}
        />

        {/* The deck: one trapezoid, its edges converging on the vanishing
            point. */}
        <quad
          x0={DECK_NL}
          y0={H}
          x1={DECK_NR}
          y1={H}
          x2={DECK_FR}
          y2={DECK_FY}
          x3={DECK_FL}
          y3={DECK_FY}
          fill={C_DECK}
        />

        {/* Cross-planks. Each is a trapezoid band, so the seams converge too —
            evenly spaced rectangles would read as a ladder, not a bridge. */}
        <rect
          x={() => rungXG(0)}
          y={() => rungYG(0)}
          width={() => rungWG(0)}
          height={() => rungHG(0)}
          fill={C_PLANK}
        />        <rect
          x={() => rungXG(1)}
          y={() => rungYG(1)}
          width={() => rungWG(1)}
          height={() => rungHG(1)}
          fill={C_PLANK}
        />
        {/* The rails: a wall standing on each deck edge, thickening toward the
            camera. This is the shape that makes the road read as a bridge. */}
        <quad
          x0={DECK_NL}
          y0={RAIL_NY}
          x1={DECK_FL}
          y1={RAIL_FY}
          x2={DECK_FL}
          y2={DECK_FY}
          x3={DECK_NL}
          y3={H}
          fill={C_RAIL}
        />
        <quad
          x0={DECK_NR}
          y0={RAIL_NY}
          x1={DECK_FR}
          y1={RAIL_FY}
          x2={DECK_FR}
          y2={DECK_FY}
          x3={DECK_NR}
          y3={H}
          fill={C_RAIL}
        />

        {/* The torii, standing over the road: two uprights and a beam that
            overhangs them. */}
        <rect x={GATE_LX} y={GATE_TOPY} width={GATE_W} height={GATE_H} fill={C_TORII} />
        <rect x={GATE_RX} y={GATE_TOPY} width={GATE_W} height={GATE_H} fill={C_TORII} />
        <rect
          x={GATE_BEAM_X}
          y={GATE_TOPY}
          width={GATE_BEAM_W}
          height={GATE_BEAM_H}
          fill={C_TORII_HI}
        />

        {/* Crates: a front face, and a lid receding away from it. */}
        <rect
          x={() => crateFLG(0)}
          y={() => crateFTG(0)}
          width={() => crateFWG(0)}
          height={() => crateFHY(0)}
          fill={C_CRATE}
        />
        <rect
          x={() => crateFLG(1)}
          y={() => crateFTG(1)}
          width={() => crateFWG(1)}
          height={() => crateFHY(1)}
          fill={C_CRATE}
        />

        {/* Fireballs. A circle, because a square fireball reads as a block
            sliding down the road. */}
        <circle x={() => ballXG(0)} y={() => ballYG(0)} radius={() => ballRG(0)} fill={C_BALL} />

        {/* The courier, from behind: body, pack, sash, head. */}
        <quad
          x0={() => body0X()}
          y0={() => bodyTopY()}
          x1={() => body1X()}
          y1={() => bodyTopY()}
          x2={() => body2X()}
          y2={() => pYG()}
          x3={() => body3X()}
          y3={() => pYG()}
          fill={C_COURIER}
        />
        <rect
          x={() => packXG()}
          y={() => packYG()}
          width={() => packWG()}
          height={() => packHG()}
          fill={C_PACK}
        />
        <rect
          x={() => packXG()}
          y={() => sashYG()}
          width={() => packWG()}
          height={() => sashHG()}
          fill={C_SASH}
        />

        {/* HUD. */}
        <text
          x={10}
          y={8}
          text={() => scoreText()}
          fontSize={16}
          fill={C_TEXT}
          textBaseline="top"
        />

        {/* Message panel. Zero height while the game is running. */}
        <text
          x={W / 2}
          y={136}
          text={() => overlayTitle()}
          fontSize={26}
          fill={() => overlayColor()}
          textAlign="center"
          textBaseline="top"
        />
      </canvas>
    </div>
  )
})

run(App)
