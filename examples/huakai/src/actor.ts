/**
 * Actor controller — the gardener's move/push animation state machine.
 *
 * Port of the original `W0` controller and `$0` push curve: a move is a
 * timeline of pick (0.343s) → chain (0.913s) → drop (1.084s) → done (1.337s),
 * with the player and the carried pot following the same curve. The controller
 * writes into a plain `View` object that the scene reads every frame.
 */

import type { Level, State } from './game'
import type { RigPose } from './rig'

export type Dir = 'U' | 'R' | 'D' | 'L'

export const DIRS: Dir[] = ['U', 'R', 'D', 'L']
export const DIR_VEC: Record<Dir, [number, number]> = {
  R: [1, 0],
  D: [0, 1],
  L: [-1, 0],
  U: [0, -1],
}
export const FACING: Record<Dir, number> = {
  U: Math.PI,
  D: 0,
  R: Math.PI / 2,
  L: -Math.PI / 2,
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
const smooth = (v: number, a: number, b: number): number => {
  const t = clamp01((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const angleDelta = (a: number, b: number): number => Math.atan2(Math.sin(b - a), Math.cos(b - a))

/** World position of a cell: the board is centred on the origin. */
export function cellPos(level: Level, cell: number): [number, number] {
  return [cell % level.cols - (level.cols - 1) / 2, Math.floor(cell / level.cols) - (level.rows - 1) / 2]
}

export interface PushCurve {
  player: number
  pot: number
  phase: number
  potY: number
  potZ: number
  walk: number
  hold: number
  bend: number
  reach: number
  done: boolean
}

/** The push timeline: player/pot offsets, walk cycle, hold/bend/reach weights. */
export function pushCurve(t: number, continuous = false): PushCurve {
  const a = continuous ? 1 : smooth(t, 0, 0.188)
  const b = continuous ? 1 : smooth(t, 0.118, 0.343)
  const c = continuous ? 1 : smooth(t, 0.343, 0.52)
  const r = smooth(t, 0.49, 0.913)
  const d = smooth(t, 0.913, 1.084)
  const e = smooth(t, 1.084, 1.223)
  const f = smooth(t, 1.138, 1.337)
  const hold = b * (1 - e)
  const bend = c * (1 - d)
  const reach = b * (1 - c) + d * (1 - e)
  const pot = 1 + r
  const player = r + 0.51 * a * (1 - f) + 0.02 * bend
  const phase = (a + 2 * r + f) * Math.PI * 2
  const walk = Math.max(Math.sin(Math.PI * a), Math.sin(Math.PI * r), Math.sin(Math.PI * f))
  const potY = 0.013 + bend * (0.217 + 0.011 * Math.sin(phase * 2) * walk)
  return { player, pot, phase, potY, potZ: pot - player, walk, hold, bend, reach, done: t >= 1.337 }
}

export interface ActorView {
  x: number
  y: number
  z: number
  rotationY: number
  pose: RigPose
}

export interface PotView {
  x: number
  y: number
  z: number
  amount: number
  dest: number
  cell: number
  burst: boolean
}

export interface MarkView {
  amount: number
}

export interface View {
  actor: ActorView
  pots: PotView[]
  marks: MarkView[]
}

export interface ActorCallbacks {
  onStep(): void
  onLift(): void
  onDrop(): void
  onBloom(x: number, z: number): void
  onBump(): void
  onFinished(): void
  onComplete(): void
  onBurst(x: number, y: number, z: number): void
  /** Called when a pot's bloom amount changes (0..1). */
  onPotBloom(index: number, amount: number): void
  /** Called when a goal mark's bloom amount changes (0..1). */
  onMarkBloom(index: number, amount: number): void
  /** Called at the chain point: return true to keep carrying in `dir`. */
  onContinueCarry(dir: Dir): boolean
}

interface Move {
  dir: Dir
  index: number
  x: number
  z: number
  dx: number
  dz: number
  start: number
  delta: number
  t: number
  swivel: number
  continuous: boolean
  picked: boolean
  dropped: boolean
  chain: boolean
}

export interface ActorController {
  reset(level: Level, state: State, potViews: PotView[]): void
  start(state: State, continuous?: boolean): void
  tick(dt: number): void
  setReduced(reduced: boolean): void
  bump(): void
  readonly busy: boolean
  readonly active: boolean
}

export function createActor(view: View, cb: ActorCallbacks): ActorController {
  let level: Level
  let state: State
  let move: Move | null = null
  let facing = 0
  let time = 0
  let winAt: number | null = null
  let reduced = false
  let pots: PotView[] = []
  let bumpAt = -2

  const idle = (): void => {
    const [x, z] = cellPos(level, state.player)
    const since = winAt !== null ? time - winAt : -1
    const cheer = smooth(since, 0.12, 0.49) * (1 - smooth(since, 1.28, 1.65))
    const bump = Math.max(0, 1 - (time - bumpAt) / 0.24)
    view.actor.x = x + Math.sin(24 * bump) * bump * 0.04
    view.actor.y = 0.005
    view.actor.z = z
    view.actor.rotationY = facing + angleDelta(facing, 0.18) * smooth(since, 0.03, 0.4)
    view.actor.pose = { time, cheer: reduced ? 0 : cheer }
  }

  const reset = (lvl: Level, st: State, potViews: PotView[]): void => {
    level = lvl
    state = st
    move = null
    winAt = null
    bumpAt = -2
    facing = FACING[st.dir as Dir] ?? 0
    if (!st.steps) facing = lvl.id === 's1' ? 0.93 : 0.32
    const goals = new Set(lvl.goals)
    pots = potViews
    for (let i = 0; i < pots.length; i++) {
      const p = pots[i]
      const cell = st.pots[i]
      const [x, z] = cellPos(lvl, cell)
      const amount = goals.has(cell) ? 1 : 0
      p.x = x
      p.y = 0.013
      p.z = z
      p.amount = amount
      p.dest = amount
      p.cell = cell
      p.burst = false
      cb.onPotBloom(i, amount)
    }
    view.pots = pots
    view.marks = lvl.goals.map((cell, i) => {
      const amount = st.pots.includes(cell) ? 1 : 0
      cb.onMarkBloom(i, amount)
      return { amount }
    })
    idle()
  }

  const start = (st: State, continuous = false): void => {
    const dir = st.dir as Dir
    const index = state.pots.indexOf(st.player)
    const [x, z] = cellPos(level, state.player)
    const [dx, dz] = DIR_VEC[dir]
    const delta = angleDelta(facing, FACING[dir])
    const swivel = continuous ? 0 : Math.abs(delta) * 0.043
    move = {
      dir, index, x, z, dx, dz,
      start: facing,
      delta,
      t: continuous ? 0.49 : -swivel,
      swivel,
      continuous,
      picked: continuous,
      dropped: false,
      chain: false,
    }
    state = st
    if (index < 0) cb.onStep()
  }

  const pick = (m: Move): void => {
    const p = pots[m.index]
    if (p.dest === 1) {
      const mi = level.goals.indexOf(p.cell)
      view.marks[mi].amount = 0
      cb.onMarkBloom(mi, 0)
      p.dest = 0
      p.burst = false
    }
    m.picked = true
    cb.onLift()
  }

  const drop = (m: Move): void => {
    m.dropped = true
    const cell = state.pots[m.index]
    const p = pots[m.index]
    p.cell = cell
    p.dest = level.goals.includes(cell) ? 1 : 0
    p.burst = !!p.dest
    cb.onDrop()
    if (state.won) winAt = time
  }

  const tick = (dt: number): void => {
    time += dt
    const m = move
    if (m) {
      m.t += dt * (reduced ? 4.5 : m.index >= 0 ? 1.2 : 1)
      const t = m.t
      view.actor.rotationY = m.start + m.delta * (m.swivel > 0 ? smooth(t, -m.swivel, 0) : 1)
      const curve: PushCurve | { player: number; phase: number; walk: number; done: boolean } =
        m.index >= 0
          ? pushCurve(t, m.continuous)
          : {
              player: smooth(t, 0, 0.24),
              phase: smooth(t, 0, 0.24) * 4 * Math.PI,
              walk: Math.sin(Math.PI * clamp01(t / 0.24)),
              done: t >= 0.24,
            }
      view.actor.x = m.x + m.dx * curve.player
      view.actor.y = 0.005
      view.actor.z = m.z + m.dz * curve.player
      view.actor.pose = { time, ...curve }
      if (m.index >= 0) {
        const p = pots[m.index]
        p.x = m.x + m.dx * (curve as PushCurve).pot
        p.y = (curve as PushCurve).potY
        p.z = m.z + m.dz * (curve as PushCurve).pot
        if (!m.picked && t >= 0.343) pick(m)
        if (!m.chain && t >= 0.913) {
          m.chain = true
          if (!state.won && !level.goals.includes(state.pots[m.index]) && cb.onContinueCarry(m.dir)) {
            return
          }
        }
        if (!m.dropped && t >= 1.084) drop(m)
      }
      if (curve.done) {
        facing = FACING[m.dir]
        move = null
        idle()
        cb.onFinished()
      }
    } else {
      idle()
    }

    for (let i = 0; i < pots.length; i++) {
      const p = pots[i]
      if (p.amount === p.dest) continue
      const rate = dt / (p.dest === 1 ? 0.795 : 0.205) * (reduced ? 4 : 1)
      p.amount = clamp01(p.amount + rate * (p.dest ? 1 : -1))
      cb.onPotBloom(i, p.amount)
      if (p.dest) {
        const mi = level.goals.indexOf(p.cell)
        view.marks[mi].amount = p.amount
        cb.onMarkBloom(mi, p.amount)
      }
      if (p.burst && p.amount >= 0.47) {
        p.burst = false
        const [x, z] = cellPos(level, p.cell)
        cb.onBloom(x, z)
        if (!reduced) cb.onBurst(x, 0.76, z)
      }
    }

    if (winAt !== null && state.won && time - winAt > (reduced ? 0.48 : 1.68)) {
      winAt = null
      cb.onComplete()
    }
  }

  return {
    reset,
    start,
    tick,
    setReduced(r: boolean) {
      reduced = r
    },
    bump() {
      bumpAt = time
      cb.onBump()
    },
    get busy() {
      return !!move || winAt !== null
    },
    get active() {
      return !!move || winAt !== null || pots.some((p) => p.amount !== p.dest)
    },
  }
}
