/**
 * 花开富贵 — Sokoban rules, deadlock detection and the hint solver.
 *
 * Pure logic, no rendering: the scene and the UI both read from here.
 *
 * Tile legend: `#` wall, `-` floor, `.` goal, `*` goal + pot, `$` pot,
 * `@` player, `_` empty.
 */

export const DIRS = 'URDL' as const
export type Dir = (typeof DIRS)[number]

export interface Level {
  id: string
  title: string
  chapter: number
  source: number | null
  cols: number
  rows: number
  walls: number[]
  floor: number[]
  goals: number[]
  pots: number[]
  player: number
  solution?: string
}

export interface State {
  player: number
  pots: number[]
  steps: number
  pushes: number
  dir: Dir
  won: boolean
}

/** Parse a `/`-joined level string into a Level. */
export function parseLevel(
  id: string,
  title: string,
  chapter: number,
  source: number | null,
  src: string,
  solution?: string
): Level {
  const rows = src.split('/')
  const cols = rows[0].length
  const level: Level = {
    id,
    title,
    chapter,
    source,
    cols,
    rows: rows.length,
    walls: [],
    floor: [],
    goals: [],
    pots: [],
    player: -1,
    solution,
  }
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]
    if (row.length !== cols) throw new Error(`Uneven row in ${id}`)
    for (let c = 0; c < cols; c++) {
      const ch = row[c]
      if (ch === '_') continue
      const cell = r * cols + c
      if (ch === '#') {
        level.walls.push(cell)
        continue
      }
      if (!'-.*$@'.includes(ch)) throw new Error(`Unknown tile in ${id}`)
      level.floor.push(cell)
      if (ch === '.' || ch === '*') level.goals.push(cell)
      if (ch === '$' || ch === '*') level.pots.push(cell)
      if (ch === '@') {
        if (level.player >= 0) throw new Error(`Multiple players in ${id}`)
        level.player = cell
      }
    }
  }
  if (level.player < 0 || !level.pots.length || level.pots.length !== level.goals.length) {
    throw new Error(`Bad starting positions in ${id}`)
  }
  return level
}

/** Initial state for a level. */
export function initialState(level: Level): State {
  return {
    player: level.player,
    pots: [...level.pots],
    steps: 0,
    pushes: 0,
    dir: level.id === 's1' ? 'R' : 'D',
    won: level.pots.every((p) => level.goals.includes(p)),
  }
}

/** Neighbour graph: `next[cell][dir]` is the adjacent walkable cell or -1. */
export interface Graph {
  size: number
  cols: number
  walkable: Uint8Array
  target: Uint8Array
  next: Int16Array
  viable?: Uint8Array
  distances?: Int16Array[]
}

const graphCache = new WeakMap<Level, Graph>()

export function graphOf(level: Level): Graph {
  const cached = graphCache.get(level)
  if (cached) return cached
  const { cols, rows, floor, goals } = level
  const size = cols * rows
  const walkable = new Uint8Array(size)
  const target = new Uint8Array(size)
  for (const c of floor) walkable[c] = 1
  for (const c of goals) target[c] = 1
  const next = new Int16Array(size * 4).fill(-1)
  const delta = [-cols, 1, cols, -1]
  for (const c of floor) {
    for (let d = 0; d < 4; d++) {
      if ((d === 1 && c % cols === cols - 1) || (d === 3 && c % cols === 0)) continue
      const n = c + delta[d]
      if (walkable[n]) next[c * 4 + d] = n
    }
  }
  const g: Graph = { size, cols, walkable, target, next }
  graphCache.set(level, g)
  return g
}

/** The cell one step from `cell` in `dir`, or -1 when off the board. */
export function cellInDir(level: Level, cell: number, dir: string): number {
  const d = DIRS.indexOf(dir as Dir)
  if (d < 0) return -1
  const col = cell % level.cols
  const row = Math.floor(cell / level.cols)
  const nc = col + (d === 1 ? 1 : d === 3 ? -1 : 0)
  const nr = row + (d === 2 ? 1 : d === 0 ? -1 : 0)
  if (nc < 0 || nr < 0 || nc >= level.cols || nr >= level.rows) return -1
  return nr * level.cols + nc
}

/** Apply one move. Returns the next state, or null when the move is illegal. */
export function move(level: Level, state: State, dir: string): State | null {
  if (state.won || dir.length !== 1) return null
  const d = DIRS.indexOf(dir)
  if (d < 0) return null
  const g = graphOf(level)
  const to = g.next[state.player * 4 + d]
  if (to < 0) return null
  const potIdx = state.pots.indexOf(to)
  const next: State = {
    ...state,
    player: to,
    dir: dir as Dir,
    pots: [...state.pots],
    steps: state.steps + 1,
  }
  if (potIdx >= 0) {
    const beyond = g.next[to * 4 + d]
    if (beyond < 0 || state.pots.includes(beyond)) return null
    next.pots[potIdx] = beyond
    next.pushes++
    next.won = next.pots.every((p) => g.target[p] === 1)
  }
  return next
}

/** Replay a solution string from the start, returning every state (for undo). */
export function replay(level: Level, solution: string): State[] {
  const states = [initialState(level)]
  if (typeof solution !== 'string') return states
  for (const ch of solution) {
    const next = move(level, states[states.length - 1], ch)
    if (!next || next.won) break
    states.push(next)
  }
  return states
}

// --- deadlock detection -----------------------------------------------------

/** Goal distances (BFS backwards from each goal) + viable cells. */
export function goalDistances(level: Level): Graph {
  const g = graphOf(level)
  if (g.distances) return g
  const { size, next } = g
  const queue = new Int16Array(size)
  g.viable = new Uint8Array(size)
  g.distances = level.goals.map((goal) => {
    const dist = new Int16Array(size).fill(-1)
    dist[goal] = 0
    queue[0] = goal
    let head = 0
    let tail = 1
    while (head < tail) {
      const c = queue[head++]
      g.viable![c] = 1
      for (let d = 0; d < 4; d++) {
        const n = next[c * 4 + d]
        if (n < 0 || dist[n] !== -1 || next[n * 4 + d] < 0) continue
        dist[n] = dist[c] + 1
        queue[tail++] = n
      }
    }
    return dist
  })
  return g
}

/** Corner / edge deadlock for a single pot. */
function isCornerDeadlock(g: Graph, pots: Uint8Array, cell: number): boolean {
  const { cols, target, walkable } = g
  for (const side of [-1, 1]) {
    const atEdge = side < 0 ? cell % cols === 0 : cell % cols === cols - 1
    const horiz = atEdge ? -1 : cell + side
    if (!(walkable[horiz] && !pots[horiz])) {
      for (const vert of [-cols, cols]) {
        const v = cell + vert
        const diag = atEdge ? -1 : horiz + vert
        if (walkable[v] && !pots[v]) continue
        if (walkable[diag] && !pots[diag]) continue
        if (
          !target[cell] ||
          (pots[horiz] && !target[horiz]) ||
          (pots[v] && !target[v]) ||
          (pots[diag] && !target[diag])
        ) {
          return true
        }
      }
    }
  }
  return false
}

/** BFS from the player over free cells; returns the min reachable cell. */
function reachableFrom(
  g: Graph,
  pots: Uint8Array,
  player: number,
  queue: Int16Array,
  dist: Int8Array
): number {
  dist.fill(-1)
  dist[player] = 4
  queue[0] = player
  let head = 0
  let tail = 1
  let min = player
  while (head < tail) {
    const c = queue[head++]
    if (c < min) min = c
    for (let d = 0; d < 4; d++) {
      const n = g.next[c * 4 + d]
      if (n < 0 || pots[n] || dist[n] >= 0) continue
      dist[n] = d
      queue[tail++] = n
    }
  }
  return min
}

/** Hungarian assignment: min total goal distance for the pots. */
function assignment(g: Graph, pots: number[]): number {
  const n = pots.length
  const u = new Int32Array(n + 1)
  const v = new Int32Array(n + 1)
  const p = new Int16Array(n + 1)
  const way = new Int16Array(n + 1)
  const minv = new Int32Array(n + 1)
  const used = new Uint8Array(n + 1)
  const INF = 1 << 28
  for (let i = 1; i <= n; i++) {
    p[0] = i
    let j0 = 0
    minv.fill(INF)
    used.fill(0)
    do {
      used[j0] = 1
      const i0 = p[j0]
      const pot = pots[i0 - 1]
      let delta = INF
      let j1 = 0
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue
        const d = g.distances![j - 1][pot]
        if (d >= 0 && d - u[i0] - v[j] < minv[j]) {
          minv[j] = d - u[i0] - v[j]
          way[j] = j0
        }
        if (minv[j] < delta) {
          delta = minv[j]
          j1 = j
        }
      }
      if (delta === INF) return Infinity
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta
          v[j] -= delta
        } else if (minv[j] !== INF) {
          minv[j] -= delta
        }
      }
      j0 = j1
    } while (p[j0])
    do {
      const j1 = way[j0]
      p[j0] = p[j1]
      j0 = j1
    } while (j0)
  }
  return -v[0]
}

/** Is the position deadlocked (no pot can ever reach a goal)? */
export function isDeadlocked(level: Level, state: State): boolean {
  if (state.won) return false
  const g = goalDistances(level)
  const pots = new Uint8Array(g.size)
  for (const p of state.pots) pots[p] = 1
  if (state.pots.some((p) => !g.viable![p] || isCornerDeadlock(g, pots, p))) return true
  if (assignment(g, state.pots) === Infinity) return true
  const dist = new Int8Array(g.size)
  reachableFrom(g, pots, state.player, new Int16Array(g.size), dist)
  for (const pot of state.pots) {
    for (let d = 0; d < 4; d++) {
      const n = g.next[pot * 4 + d]
      if (g.viable![n] && !pots[n] && dist[g.next[pot * 4 + (d ^ 2)]] >= 0) return false
    }
  }
  return true
}

// --- path finding (tap-to-move) ---------------------------------------------

/** BFS from the player over free cells: cell → direction string. */
export function reachablePaths(level: Level, state: State): Map<number, string> {
  const g = graphOf(level)
  const paths = new Map<number, string>([[state.player, '']])
  const blocked = new Set(state.pots)
  const queue: number[] = [state.player]
  for (let head = 0; head < queue.length; head++) {
    const c = queue[head]
    const path = paths.get(c)!
    for (const d of DIRS) {
      const n = g.next[c * 4 + DIRS.indexOf(d)]
      if (n < 0 || blocked.has(n) || paths.has(n)) continue
      paths.set(n, path + d)
      queue.push(n)
    }
  }
  return paths
}

/** Direction to push the pot at `cell` from the player's reachable set. */
export function pushDirection(
  level: Level,
  state: State,
  paths: Map<number, string>,
  cell: number
): string | null {
  if (paths.has(cell)) return paths.get(cell)!
  if (!state.pots.includes(cell)) return null
  let best: string | null = null
  for (const d of DIRS) {
    const behind = graphOf(level).next[cell * 4 + DIRS.indexOf(d)]
    if (state.player === behind) return ({ R: 'L', L: 'R', D: 'U', U: 'D' } as Record<string, string>)[d]
    const path = paths.get(behind)
    if (path !== undefined && (best === null || path.length < best.length)) best = path
  }
  return best
}

// --- hint solver (A* with Hungarian heuristic) ------------------------------

interface Node {
  player: number
  pots: number[]
  route: string
  pushes: number
  priority: number
}

function heapPush(heap: Node[], node: Node): void {
  let i = heap.length
  while (i > 0) {
    const parent = (i - 1) >> 1
    if (heap[parent].priority <= node.priority) break
    heap[i] = heap[parent]
    i = parent
  }
  heap[i] = node
}

function heapPop(heap: Node[]): Node {
  const top = heap[0]
  const last = heap.pop()!
  if (heap.length > 0) {
    let i = 0
    for (;;) {
      let child = 2 * i + 1
      if (child >= heap.length) break
      if (child + 1 < heap.length && heap[child + 1].priority < heap[child].priority) child++
      if (last.priority <= heap[child].priority) break
      heap[i] = heap[child]
      i = child
    }
    heap[i] = last
  }
  return top
}

/** Follow the level's recorded solution from the current state, if it matches. */
function solutionFrom(level: Level, state: State): string | null {
  if (!level.solution) return null
  let cur = initialState(level)
  for (let i = 0; i < level.solution.length; i++) {
    if (cur.player === state.player && cur.pots.every((p) => state.pots.includes(p))) {
      return level.solution.slice(i)
    }
    const next = move(level, cur, level.solution[i])
    if (!next) break
    cur = next
  }
  return null
}

/**
 * Find a route (direction string) from the current state to a win.
 * Returns null when no route is found within the budget.
 */
export function solve(
  level: Level,
  state: State = initialState(level),
  opts: { maxMs?: number; maxNodes?: number; weight?: number } = {}
): string | null {
  const { maxMs = 1050, maxNodes = 31000, weight = 2 } = opts
  if (state.won) return ''
  if (!(maxMs > 0 && maxNodes > 0) || isDeadlocked(level, state)) return null
  const known = solutionFrom(level, state)
  if (known) return known

  const deadline = performance.now() + maxMs
  const g = goalDistances(level)
  const pots = new Uint8Array(g.size)
  const queue = new Int16Array(g.size)
  const dist = new Int8Array(g.size)
  const seen = new Set<string>()
  const assignCache = new Map<string, number>()
  const heap: Node[] = [
    {
      player: state.player,
      pots: [...state.pots].sort((a, b) => a - b),
      route: '',
      pushes: 0,
      priority: 0,
    },
  ]

  while (heap.length && seen.size < maxNodes && performance.now() < deadline) {
    const node = heapPop(heap)
    pots.fill(0)
    for (const p of node.pots) pots[p] = 1
    const minCell = reachableFrom(g, pots, node.player, queue, dist)
    const key = String.fromCharCode(minCell, ...node.pots)
    if (seen.has(key)) continue
    seen.add(key)

    for (let i = 0; i < node.pots.length; i++) {
      const pot = node.pots[i]
      for (let d = 0; d < 4; d++) {
        const to = g.next[pot * 4 + d]
        const behind = g.next[pot * 4 + (d ^ 2)]
        if (!g.viable![to] || pots[to] || behind < 0 || dist[behind] < 0) continue
        pots[pot] = 0
        pots[to] = 1
        const dead = isCornerDeadlock(g, pots, to)
        pots[pot] = 1
        pots[to] = 0
        if (dead) continue
        const nextPots = [...node.pots]
        nextPots[i] = to
        nextPots.sort((a, b) => a - b)
        const potKey = String.fromCharCode(...nextPots)
        if (!assignCache.has(potKey)) assignCache.set(potKey, assignment(g, nextPots))
        const h = assignCache.get(potKey)!
        if (h === Infinity) continue
        let route = DIRS[d]
        for (let c = behind; c !== node.player; c = g.next[c * 4 + (dist[c] ^ 2)]) {
          route = DIRS[dist[c]] + route
        }
        const full = node.route + route
        if (!h) return full
        const pushes = node.pushes + 1
        heapPush(heap, {
          player: pot,
          pots: nextPots,
          route: full,
          pushes,
          priority: pushes + weight * h + 0.035 * full.length,
        })
        if (heap.length >= 3 * maxNodes) return null
      }
    }
  }
  return null
}

// --- progress persistence ---------------------------------------------------

export interface Progress {
  current: string
  traces: Record<string, string>
  best: Record<string, { steps: number; pushes: number }>
  sound: boolean
  reduced: boolean
}

const STORAGE_KEY = 'huakai:progress:1'

export function loadProgress(): Progress {
  let raw: unknown
  try {
    raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
  } catch {
    raw = null
  }
  const obj = (raw ?? {}) as Record<string, unknown>
  const record = (key: string): Record<string, never> =>
    obj[key] && typeof obj[key] === 'object' && !Array.isArray(obj[key])
      ? (obj[key] as Record<string, never>)
      : {}
  return {
    current: typeof obj.current === 'string' ? obj.current : 's1',
    traces: record('traces'),
    best: record('best'),
    sound: obj.sound !== false,
    reduced:
      typeof obj.reduced === 'boolean'
        ? obj.reduced
        : !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  }
}

export function saveProgress(p: Progress): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p))
    return true
  } catch {
    return false
  }
}

export function recordBest(p: Progress, id: string, state: State): void {
  const prev = p.best[id]
  if (
    !prev ||
    state.steps < prev.steps ||
    (state.steps === prev.steps && state.pushes < prev.pushes)
  ) {
    p.best[id] = { steps: state.steps, pushes: state.pushes }
  }
  delete p.traces[id]
}
