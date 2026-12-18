/**
 * Collision and navigation — the original's `src/world/physics.js`.
 *
 * AABB boxes, a capsule mover (3 wall-resolve iterations, sub-stepped by
 * radius), a slab raycast with surface/tag metadata, and a 0.5 m navigation
 * grid with A* + string-pull smoothing for enemy pursuit.
 *
 * This is plain simulation data, not rendering: the modules above it keep the
 * boxes in reactive state and draw from the same list.
 */

import { WORLD_BOUNDS } from '../config.ts'

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface PhysicsBox {
  min: Vec3
  max: Vec3
  surface: string
  tag: string
  noNav: boolean
  bulletOnly: boolean
  playerOnly: boolean
}

export interface PhysicsBoxOptions {
  surface?: string
  tag?: string
  noNav?: boolean
  bulletOnly?: boolean
  playerOnly?: boolean
}

export interface RayHit {
  dist: number
  point: Vec3
  normal: Vec3
  surface: string
  box: PhysicsBox | null
}

export interface MoveResult {
  onGround: boolean
  hitWall: boolean
  hitCeil: boolean
  surface: string
}

export interface Physics {
  boxes: PhysicsBox[]
  addBox(min: Vec3, max: Vec3, options?: PhysicsBoxOptions): PhysicsBox
  removeBox(box: PhysicsBox): void
  build(): void
  raycast(origin: Vec3, dir: Vec3, maxDist?: number): RayHit | null
  lineOfSight(from: Vec3, to: Vec3): boolean
  groundHeight(x: number, z: number, maxY?: number): number
  moveCapsule(
    pos: Vec3,
    vel: Vec3,
    dt: number,
    radius?: number,
    height?: number,
    stepUp?: boolean
  ): MoveResult
  nav: Nav
}

export interface Nav {
  cell: number
  isWalkable(x: number, z: number): boolean
  findPath(from: Vec3, to: Vec3): Vec3[] | null
  randomPoint(center: Vec3, radius: number): Vec3
  clearLine(from: Vec3, to: Vec3): boolean
  grid(): { blocked: Uint8Array; w: number; h: number; minX: number; minZ: number; cell: number }
}

/** Step height the capsule mover climbs without being blocked. */
const STEP_HEIGHT = 0.42
const NAV_CELL = 0.5
const NAV_MIN_X = -40
const NAV_MAX_X = 31
const NAV_MIN_Z = -32
const NAV_MAX_Z = 30
const NAV_W = Math.round((NAV_MAX_X - NAV_MIN_X) / NAV_CELL)
const NAV_H = Math.round((NAV_MAX_Z - NAV_MIN_Z) / NAV_CELL)
/** Clearance kept around a box when it marks the nav grid blocked. */
const NAV_PAD = 0.5

export function createPhysics(options: { groundSurfaceAt?: (x: number, z: number) => string } = {}): Physics {
  const boxes: PhysicsBox[] = []
  let navDirty = true
  let navBlocked = new Uint8Array(NAV_W * NAV_H)
  const tmpDir: Vec3 = { x: 0, y: 0, z: 0 }

  function addBox(min: Vec3, max: Vec3, boxOptions: PhysicsBoxOptions = {}): PhysicsBox {
    const box: PhysicsBox = {
      min: { x: Math.min(min.x, max.x), y: Math.min(min.y, max.y), z: Math.min(min.z, max.z) },
      max: { x: Math.max(min.x, max.x), y: Math.max(min.y, max.y), z: Math.max(min.z, max.z) },
      surface: boxOptions.surface || 'concrete',
      tag: boxOptions.tag || '',
      noNav: !!boxOptions.noNav,
      bulletOnly: !!boxOptions.bulletOnly,
      playerOnly: !!boxOptions.playerOnly,
    }
    boxes.push(box)
    navDirty = true
    return box
  }

  function removeBox(box: PhysicsBox): void {
    const index = boxes.indexOf(box)
    if (index >= 0) {
      boxes.splice(index, 1)
      navDirty = true
    }
  }

  function raycast(origin: Vec3, dir: Vec3, maxDist = 500): RayHit | null {
    let best = maxDist
    let hitBox: PhysicsBox | null = null
    let axis = -1
    let sign = 0
    let groundKind = 0

    const ox = origin.x
    const oy = origin.y
    const oz = origin.z
    const dx = dir.x
    const dy = dir.y
    const dz = dir.z

    if (dy < -1e-6) {
      const t = (WORLD_BOUNDS.groundY - oy) / dy
      if (t > 0 && t < best) {
        if (ox + dx * t <= WORLD_BOUNDS.quayX) {
          best = t
          groundKind = 1
        } else {
          const seaT = (WORLD_BOUNDS.seaY - oy) / dy
          if (seaT > 0 && seaT < best) {
            best = seaT
            groundKind = 2
          }
        }
      }
    }

    const invX = dx === 0 ? Infinity : 1 / dx
    const invY = dy === 0 ? Infinity : 1 / dy
    const invZ = dz === 0 ? Infinity : 1 / dz

    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]
      if (box.playerOnly) continue
      let tMin = 0
      let tMax = best
      let hitAxis = -1
      let hitSign = 0

      if (dx !== 0) {
        let t1 = (box.min.x - ox) * invX
        let t2 = (box.max.x - ox) * invX
        let s = -1
        if (t1 > t2) {
          const swap = t1
          t1 = t2
          t2 = swap
          s = 1
        }
        if (t1 > tMin) {
          tMin = t1
          hitAxis = 0
          hitSign = s
        }
        if (t2 < tMax) tMax = t2
        if (tMin > tMax) continue
      } else if (ox < box.min.x || ox > box.max.x) continue

      if (dy !== 0) {
        let t1 = (box.min.y - oy) * invY
        let t2 = (box.max.y - oy) * invY
        let s = -1
        if (t1 > t2) {
          const swap = t1
          t1 = t2
          t2 = swap
          s = 1
        }
        if (t1 > tMin) {
          tMin = t1
          hitAxis = 1
          hitSign = s
        }
        if (t2 < tMax) tMax = t2
        if (tMin > tMax) continue
      } else if (oy < box.min.y || oy > box.max.y) continue

      if (dz !== 0) {
        let t1 = (box.min.z - oz) * invZ
        let t2 = (box.max.z - oz) * invZ
        let s = -1
        if (t1 > t2) {
          const swap = t1
          t1 = t2
          t2 = swap
          s = 1
        }
        if (t1 > tMin) {
          tMin = t1
          hitAxis = 2
          hitSign = s
        }
        if (t2 < tMax) tMax = t2
        if (tMin > tMax) continue
      } else if (oz < box.min.z || oz > box.max.z) continue

      if (hitAxis < 0) continue
      best = tMin
      hitBox = box
      axis = hitAxis
      sign = hitSign
      groundKind = 0
    }

    if (!hitBox && !groundKind) return null
    const point = { x: ox + dx * best, y: oy + dy * best, z: oz + dz * best }
    if (groundKind) {
      return {
        dist: best,
        point,
        normal: { x: 0, y: 1, z: 0 },
        surface:
          groundKind === 2
            ? 'water'
            : options.groundSurfaceAt
              ? options.groundSurfaceAt(point.x, point.z)
              : 'concrete',
        box: null,
      }
    }
    const normal = { x: 0, y: 0, z: 0 }
    if (axis === 0) normal.x = sign
    else if (axis === 1) normal.y = sign
    else normal.z = sign
    return { dist: best, point, normal, surface: hitBox!.surface, box: hitBox }
  }

  function lineOfSight(from: Vec3, to: Vec3): boolean {
    tmpDir.x = to.x - from.x
    tmpDir.y = to.y - from.y
    tmpDir.z = to.z - from.z
    const len = Math.hypot(tmpDir.x, tmpDir.y, tmpDir.z)
    if (len < 1e-4) return true
    tmpDir.x /= len
    tmpDir.y /= len
    tmpDir.z /= len
    return !raycast(from, tmpDir, len - 0.05)
  }

  function groundHeight(x: number, z: number, maxY = 50): number {
    let height = x <= WORLD_BOUNDS.quayX ? WORLD_BOUNDS.groundY : WORLD_BOUNDS.seaY
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]
      if (box.bulletOnly) continue
      if (
        x >= box.min.x &&
        x <= box.max.x &&
        z >= box.min.z &&
        z <= box.max.z &&
        box.max.y <= maxY &&
        box.max.y > height
      ) {
        height = box.max.y
      }
    }
    return height
  }

  function moveCapsule(
    pos: Vec3,
    vel: Vec3,
    dt: number,
    radius = 0.32,
    height = 1.8,
    stepUp = true
  ): MoveResult {
    const result: MoveResult = { onGround: false, hitWall: false, hitCeil: false, surface: 'concrete' }
    const step = stepUp ? STEP_HEIGHT : 0.08
    const moveX = vel.x * dt
    const moveZ = vel.z * dt
    const steps = Math.max(1, Math.ceil(Math.hypot(moveX, moveZ) / (radius * 0.6)))
    const startY = pos.y

    for (let s = 0; s < steps; s++) {
      pos.x += moveX / steps
      pos.z += moveZ / steps
      for (let iter = 0; iter < 3; iter++) {
        let hit = false
        for (let i = 0; i < boxes.length; i++) {
          const box = boxes[i]
          if (box.bulletOnly) continue
          if (box.max.y <= pos.y + step) continue
          if (box.min.y >= pos.y + height) continue
          const nearX = Math.max(box.min.x, Math.min(box.max.x, pos.x))
          const nearZ = Math.max(box.min.z, Math.min(box.max.z, pos.z))
          let ox = pos.x - nearX
          let oz = pos.z - nearZ
          const d2 = ox * ox + oz * oz
          if (d2 >= radius * radius) continue
          if (d2 > 1e-10) {
            const d = Math.sqrt(d2)
            const push = radius - d
            ox /= d
            oz /= d
            pos.x += ox * push
            pos.z += oz * push
            const into = vel.x * ox + vel.z * oz
            if (into < 0) {
              vel.x -= ox * into
              vel.z -= oz * into
            }
          } else {
            const dxMin = pos.x - box.min.x
            const dxMax = box.max.x - pos.x
            const dzMin = pos.z - box.min.z
            const dzMax = box.max.z - pos.z
            const least = Math.min(dxMin, dxMax, dzMin, dzMax)
            if (least === dxMin) {
              pos.x = box.min.x - radius
              if (vel.x > 0) vel.x = 0
            } else if (least === dxMax) {
              pos.x = box.max.x + radius
              if (vel.x < 0) vel.x = 0
            } else if (least === dzMin) {
              pos.z = box.min.z - radius
              if (vel.z > 0) vel.z = 0
            } else {
              pos.z = box.max.z + radius
              if (vel.z < 0) vel.z = 0
            }
          }
          hit = true
          result.hitWall = true
        }
        if (!hit) break
      }
    }

    const nextY = pos.y + vel.y * dt
    const foot = radius * 0.7
    let floor = pos.x <= WORLD_BOUNDS.quayX + foot ? WORLD_BOUNDS.groundY : -50
    let floorSurface: string | null = null
    let ceiling = Infinity
    const probe = startY + step + 1e-4
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]
      if (box.bulletOnly) continue
      if (pos.x + foot < box.min.x || pos.x - foot > box.max.x) continue
      if (pos.z + foot < box.min.z || pos.z - foot > box.max.z) continue
      if (box.max.y <= probe && box.max.y > floor) {
        floor = box.max.y
        floorSurface = box.surface
      }
      if (box.min.y >= startY + height - 0.05 && box.min.y < ceiling) ceiling = box.min.y
    }

    if (vel.y > 0 && nextY + height > ceiling) {
      pos.y = ceiling - height
      vel.y = 0
      result.hitCeil = true
    } else if (nextY <= floor) {
      pos.y = floor
      if (vel.y < 0) vel.y = 0
      result.onGround = true
    } else if (stepUp && vel.y <= 0 && nextY - floor < STEP_HEIGHT) {
      pos.y = floor
      vel.y = 0
      result.onGround = true
    } else {
      pos.y = nextY
    }

    if (result.onGround) {
      result.surface =
        floorSurface ||
        (options.groundSurfaceAt ? options.groundSurfaceAt(pos.x, pos.z) : 'concrete')
    }
    return result
  }

  // --- nav grid -------------------------------------------------------------

  const cameFrom = new Int32Array(NAV_W * NAV_H)
  const gScore = new Float32Array(NAV_W * NAV_H)
  const openHeap: number[] = []
  const openF: number[] = []
  let heapGen = 0
  const seenGen = new Uint32Array(NAV_W * NAV_H)
  const closedGen = new Uint32Array(NAV_W * NAV_H)

  function rebuildNav(): void {
    navBlocked = new Uint8Array(NAV_W * NAV_H)
    navDirty = false
    for (const box of boxes) {
      if (box.noNav || box.bulletOnly || box.max.y < STEP_HEIGHT + 0.05 || box.min.y > 1.5) continue
      const x0 = Math.max(0, Math.floor((box.min.x - NAV_PAD - NAV_MIN_X) / NAV_CELL))
      const x1 = Math.min(NAV_W - 1, Math.floor((box.max.x + NAV_PAD - NAV_MIN_X) / NAV_CELL))
      const z0 = Math.max(0, Math.floor((box.min.z - NAV_PAD - NAV_MIN_Z) / NAV_CELL))
      const z1 = Math.min(NAV_H - 1, Math.floor((box.max.z + NAV_PAD - NAV_MIN_Z) / NAV_CELL))
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) navBlocked[z * NAV_W + x] = 1
      }
    }
    for (let z = 0; z < NAV_H; z++) {
      for (let x = 0; x < NAV_W; x++) {
        if (
          NAV_MIN_X + (x + 0.5) * NAV_CELL > WORLD_BOUNDS.quayX - NAV_PAD ||
          x === 0 ||
          z === 0 ||
          x === NAV_W - 1 ||
          z === NAV_H - 1
        ) {
          navBlocked[z * NAV_W + x] = 1
        }
      }
    }
  }

  function ensureNav(): void {
    if (navDirty) rebuildNav()
  }

  function cellIndex(x: number, z: number): number {
    const cx = Math.floor((x - NAV_MIN_X) / NAV_CELL)
    const cz = Math.floor((z - NAV_MIN_Z) / NAV_CELL)
    if (cx < 0 || cz < 0 || cx >= NAV_W || cz >= NAV_H) return -1
    return cz * NAV_W + cx
  }

  function cellCenter(index: number): Vec3 {
    return {
      x: NAV_MIN_X + ((index % NAV_W) + 0.5) * NAV_CELL,
      y: 0,
      z: NAV_MIN_Z + (Math.floor(index / NAV_W) + 0.5) * NAV_CELL,
    }
  }

  function nearestOpen(x: number, z: number): number {
    let cx = Math.floor((x - NAV_MIN_X) / NAV_CELL)
    let cz = Math.floor((z - NAV_MIN_Z) / NAV_CELL)
    cx = Math.max(0, Math.min(NAV_W - 1, cx))
    cz = Math.max(0, Math.min(NAV_H - 1, cz))
    if (!navBlocked[cz * NAV_W + cx]) return cz * NAV_W + cx
    for (let ring = 1; ring <= 12; ring++) {
      let best = -1
      let bestD = Infinity
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue
          const nx = cx + dx
          const nz = cz + dz
          if (nx < 0 || nz < 0 || nx >= NAV_W || nz >= NAV_H) continue
          if (navBlocked[nz * NAV_W + nx]) continue
          const d = dx * dx + dz * dz
          if (d < bestD) {
            bestD = d
            best = nz * NAV_W + nx
          }
        }
      }
      if (best >= 0) return best
    }
    return -1
  }

  function clearCells(from: number, to: number): boolean {
    let x0 = from % NAV_W
    let z0 = Math.floor(from / NAV_W)
    const x1 = to % NAV_W
    const z1 = Math.floor(to / NAV_W)
    const dx = Math.abs(x1 - x0)
    const dz = Math.abs(z1 - z0)
    const sx = x0 < x1 ? 1 : -1
    const sz = z0 < z1 ? 1 : -1
    let err = dx - dz
    for (let i = 0; i < 600; i++) {
      if (navBlocked[z0 * NAV_W + x0]) return false
      if (x0 === x1 && z0 === z1) return true
      const e2 = 2 * err
      if (e2 > -dz && e2 < dx) {
        if (navBlocked[z0 * NAV_W + x0 + sx] || navBlocked[(z0 + sz) * NAV_W + x0]) return false
        err += dx - dz
        x0 += sx
        z0 += sz
      } else if (e2 > -dz) {
        err -= dz
        x0 += sx
      } else {
        err += dx
        z0 += sz
      }
    }
    return false
  }

  function heapPush(node: number, f: number): void {
    let i = openHeap.length
    openHeap.push(node)
    openF.push(f)
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (openF[parent] <= f) break
      openHeap[i] = openHeap[parent]
      openF[i] = openF[parent]
      i = parent
    }
    openHeap[i] = node
    openF[i] = f
  }

  function heapPop(): number {
    const top = openHeap[0]
    const lastNode = openHeap.pop()!
    const lastF = openF.pop()!
    const size = openHeap.length
    if (size) {
      let i = 0
      for (;;) {
        let child = 2 * i + 1
        if (child >= size) break
        if (child + 1 < size && openF[child + 1] < openF[child]) child++
        if (openF[child] >= lastF) break
        openHeap[i] = openHeap[child]
        openF[i] = openF[child]
        i = child
      }
      openHeap[i] = lastNode
      openF[i] = lastF
    }
    return top
  }

  function aStar(start: number, goal: number): number[] | null {
    heapGen++
    openHeap.length = 0
    openF.length = 0
    const gx = goal % NAV_W
    const gz = Math.floor(goal / NAV_W)
    const heuristic = (node: number): number => {
      const dx = Math.abs((node % NAV_W) - gx)
      const dz = Math.abs(Math.floor(node / NAV_W) - gz)
      return dx + dz + (1.4142 - 2) * Math.min(dx, dz)
    }
    gScore[start] = 0
    seenGen[start] = heapGen
    cameFrom[start] = -1
    heapPush(start, heuristic(start))
    let expanded = 0
    while (openHeap.length) {
      const node = heapPop()
      if (node === goal) break
      if (closedGen[node] === heapGen) continue
      closedGen[node] = heapGen
      if (++expanded > 9000) return null
      const nx = node % NAV_W
      const nz = Math.floor(node / NAV_W)
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue
          const x = nx + dx
          const z = nz + dz
          if (x < 0 || z < 0 || x >= NAV_W || z >= NAV_H) continue
          const next = z * NAV_W + x
          if (navBlocked[next] || closedGen[next] === heapGen) continue
          if (dx && dz && (navBlocked[nz * NAV_W + x] || navBlocked[z * NAV_W + nx])) continue
          const cost = gScore[node] + (dx && dz ? 1.4142 : 1)
          if (seenGen[next] !== heapGen || cost < gScore[next]) {
            gScore[next] = cost
            seenGen[next] = heapGen
            cameFrom[next] = node
            heapPush(next, cost + heuristic(next))
          }
        }
      }
    }
    if (seenGen[goal] !== heapGen) return null
    const path: number[] = []
    for (let node = goal; node !== -1; node = cameFrom[node]) path.push(node)
    path.reverse()
    return path
  }

  const nav: Nav = {
    cell: NAV_CELL,
    isWalkable(x, z) {
      ensureNav()
      const cell = cellIndex(x, z)
      return cell >= 0 && !navBlocked[cell]
    },
    findPath(from, to) {
      ensureNav()
      const start = nearestOpen(from.x, from.z)
      const goal = nearestOpen(to.x, to.z)
      if (start < 0 || goal < 0) return null
      if (start === goal) return [{ x: to.x, y: 0, z: to.z }]
      const cells = aStar(start, goal)
      if (!cells) return null
      const path: Vec3[] = []
      let i = 0
      while (i < cells.length - 1) {
        let next = i + 1
        for (let j = cells.length - 1; j > i + 1; j--) {
          if (clearCells(cells[i], cells[j])) {
            next = j
            break
          }
        }
        path.push(cellCenter(cells[next]))
        i = next
      }
      if (cellIndex(to.x, to.z) === goal && path.length) {
        path[path.length - 1] = { x: to.x, y: 0, z: to.z }
      }
      return path
    },
    randomPoint(center, radius) {
      ensureNav()
      for (let i = 0; i < 24; i++) {
        const angle = Math.random() * 6.2832
        const r = Math.sqrt(Math.random()) * radius
        const x = center.x + Math.cos(angle) * r
        const z = center.z + Math.sin(angle) * r
        const cell = cellIndex(x, z)
        if (cell >= 0 && !navBlocked[cell]) return { x, y: 0, z }
      }
      const cell = nearestOpen(center.x, center.z)
      return cell >= 0 ? cellCenter(cell) : { x: center.x, y: 0, z: center.z }
    },
    clearLine(from, to) {
      ensureNav()
      const a = cellIndex(from.x, from.z)
      const b = cellIndex(to.x, to.z)
      return a >= 0 && b >= 0 && clearCells(a, b)
    },
    grid() {
      ensureNav()
      return { blocked: navBlocked, w: NAV_W, h: NAV_H, minX: NAV_MIN_X, minZ: NAV_MIN_Z, cell: NAV_CELL }
    },
  }

  return {
    boxes,
    addBox,
    removeBox,
    build: rebuildNav,
    raycast,
    lineOfSight,
    groundHeight,
    moveCapsule,
    nav,
  }
}
