/**
 * The level — the original's `createLevel(context)` from
 * `src/world/level/level.js`.
 *
 * Builds the shed, yard, gate and quay into merged per-material geometry and
 * returns the gameplay data (objectives, spawns, zones, cover points, …) plus
 * the collision boxes the physics/player modules consume.
 */

import { ref, type SignalRef } from '@rasenjs/reactive-signals'
import {
  LevelBuilder,
  type CollisionBox,
  type DecalPlacement,
  type LevelPart,
  type PlacedProp,
} from './builder.ts'
import { buildShed, SHED, type ShedLight, type Skylight } from './buildings.ts'
import { cableRun, point3, placeGate, placeQuay, placeYard, relayPedestal, HALF_PI, type Point3 } from './placement.ts'
import { buildFan, type PropPart } from './fixtures.ts'

/** Named rectangular gameplay/collision zone in XZ. */
export interface Zone {
  name: string
  min: [number, number]
  max: [number, number]
}

/** Enemy spawn point with zone and ground/air type. */
export interface EnemySpawn {
  pos: Point3
  zone: string
  type: 'ground' | 'air'
}

/** A relay objective and the placed prop that represents it. */
export interface Objective {
  id: string
  label: string
  zone: string
  pos: Point3
  object: PlacedProp
}

/** Camera position/look-at pair for the intro cinematic. */
export interface CinematicShot {
  pos: [number, number, number]
  look: [number, number, number]
}

/** Load-time statistics for the level. */
export interface LevelStats {
  labelsAtlased: number
  containers: number
  props: number
  tris: number
  meshes: number
}

/** Fully built level data consumed by rendering, physics and gameplay. */
export interface LevelData {
  /** Merged geometry per material, ready for `<Surface>`. */
  parts: LevelPart[]
  /** Decal and label quads in world space, ready for `<Decal>`. */
  decals: DecalPlacement[]
  /** The rotating exhaust fan (local geometry around `fan.x/y/z`). */
  fan: { x: number; y: number; z: number; parts: PropPart[]; angle: SignalRef<number> }
  /** Collision AABBs in world space. */
  collisionBoxes: CollisionBox[]
  playerStart: { pos: Point3; yaw: number }
  objectives: Objective[]
  extraction: { pos: Point3; radius: number }
  enemySpawns: EnemySpawn[]
  zones: Zone[]
  interiorBoxes: Array<{ min: Point3; max: Point3 }>
  cinematicPath: CinematicShot[]
  coverPoints: Point3[]
  skylights: Skylight[]
  shedLights: ShedLight[]
  vantage: { stairsFoot: Point3; roof: Point3 }
  stats: LevelStats
  placed: PlacedProp[]
  groundSurfaceAt: (x: number, z: number) => 'metal' | 'concrete'
  update: (dt: number) => void
}

const ZONES: Zone[] = [
  { name: 'gate', min: [-40, -30], max: [-24, 30] },
  { name: 'yard', min: [-24, -10], max: [16, 30] },
  { name: 'shed', min: [-24, -30], max: [16, -10] },
  { name: 'quay', min: [16, -30], max: [40, 30] },
]

const CINEMATIC_PATH: CinematicShot[] = [
  { pos: [-34, 1.6, 6.2], look: [-12, 2.6, 6.6] },
  { pos: [-20, 1.3, 5.6], look: [0, 2.2, 7] },
  { pos: [-6.2, 2.1, 7.9], look: [2, 1.6, 7.6] },
  { pos: [-6.6, 2.5, 0.4], look: [-4, 2.6, -12] },
  { pos: [-4.4, 1.9, -8.6], look: [-2.4, 2.8, -19.5] },
  { pos: [-3.2, 2.2, -15], look: [-2, 2.2, -20.5] },
  { pos: [4.2, 2.6, -19.6], look: [12, 3.2, -19.5] },
  { pos: [15, 2, -19.5], look: [24, 3.5, -6] },
  { pos: [20.2, 1.7, -9], look: [23, 1.6, 0] },
  { pos: [25.9, 1.8, 1.5], look: [27.5, 1.2, 12] },
  { pos: [27.3, 1.8, 12], look: [29.6, 0.4, 20] },
  { pos: [28.4, 1.9, 17.2], look: [31.5, -0.8, 21] },
]

const COVER_POINTS: Array<[number, number, number]> = [
  [-33.9, 0, 3.8],
  [-27.3, 0, 2.3],
  [-19.2, 0, 4.7],
  [-17.4, 0, 4.9],
  [-12.5, 0, 7.2],
  [-9.3, 0, 6.4],
  [-6.3, 0, 7.3],
  [-2.9, 0, 6.1],
  [-2.9, 0, 4.5],
  [5.6, 0, 5.8],
  [5.6, 0, 4.2],
  [-2.2, 0, 10.4],
  [5, 0, 8.9],
  [-4.8, 0, 10.6],
  [7.5, 0, 7.7],
  [9.2, 0, 4.4],
  [-1, 0, 13.6],
  [-13.5, 0, -1.5],
  [-9.6, 0, -0.7],
  [7.8, 0, -1.5],
  [-4.2, 0, -2.2],
  [-0.9, 0, -6.7],
  [-6.7, 0, -7],
  [1.2, 0, -8.9],
  [-8.1, 0, 15.4],
  [0.6, 0, 16.9],
  [4.2, 0, 15.7],
  [-16, 0, 15.6],
  [12, 0, 17.2],
  [2.9, 0, -17],
  [4.2, 0, -15.3],
  [6.9, 0, -20.6],
  [-7.6, 0, -17.4],
  [-8.3, 0, -14.3],
  [9.6, 0, -21.9],
  [-13.2, 0, -14.4],
  [-11.6, 0, -18.6],
  [0, 0, -25.8],
  [-12.4, 0, -25.8],
  [21.4, 0, -4.7],
  [25.3, 0, 3.9],
  [25.7, 0, -4.4],
  [20.2, 0, -15.4],
  [26.4, 0, -15.4],
  [20.6, 0, 14.4],
  [26.8, 0, 14.4],
  [20.6, 0, 21.2],
  [27.4, 0, 22.4],
  [19.6, 0, -21.4],
  [27, 0, -16.2],
  [25.6, 0, 6],
  [13.5, 2.59, 12.4],
  [4.4, 2.59, 12.4],
  [12.9, 0, 8.8],
  [11.6, 0, 4.9],
]

const ENEMY_SPAWNS: Array<[number, number, number, string, 'ground' | 'air']> = [
  [-19, 0, -1.4, 'yard', 'ground'],
  [3.5, 0, -1.6, 'yard', 'ground'],
  [14.2, 0, 16.4, 'yard', 'ground'],
  [-3.2, 0, 16.6, 'yard', 'ground'],
  [-16, 0, 26, 'yard', 'ground'],
  [6, 0, 26, 'yard', 'ground'],
  [4.2, 0, -5.12, 'yard', 'ground'],
  [-7.8, 0, 21.4, 'yard', 'ground'],
  [-11.3, 0, 12.5, 'yard', 'ground'],
  [17.5, 0, 22.2, 'yard', 'ground'],
  [10, 11, 23.5, 'yard', 'air'],
  [2, 11, 21.5, 'yard', 'air'],
  [13, 9, 11, 'yard', 'air'],
  [-4, 12.5, -4.5, 'yard', 'air'],
  [9, 10, 1.5, 'yard', 'air'],
  [-10, 12, 24.5, 'yard', 'air'],
  [-12.4, 0, -24.8, 'shed', 'ground'],
  [9.6, 0, -25.3, 'shed', 'ground'],
  [-13.4, 0, -19.6, 'shed', 'ground'],
  [4.6, 0, -13.8, 'shed', 'ground'],
  [-21, 0, -27.2, 'shed', 'ground'],
  [-18.6, 0, -22, 'shed', 'ground'],
  [13.6, 0, -24, 'shed', 'ground'],
  [-26.6, 0, -15, 'shed', 'ground'],
  [-8, 5.4, -20.5, 'shed', 'air'],
  [5, 5.2, -18, 'shed', 'air'],
  [-20, 10.5, -20, 'shed', 'air'],
  [14.5, 10, -22, 'shed', 'air'],
  [-2, 12.5, -8.5, 'shed', 'air'],
  [27.7, 0, -24.2, 'quay', 'ground'],
  [18.3, 0, -25.4, 'quay', 'ground'],
  [27.2, 0, -12.6, 'quay', 'ground'],
  [20.2, 0, 14, 'quay', 'ground'],
  [23.4, 0, 23.2, 'quay', 'ground'],
  [18, 0, 24.4, 'quay', 'ground'],
  [27.4, 0, 11.6, 'quay', 'ground'],
  [36, 9, 4, 'quay', 'air'],
  [38, 11, -6, 'quay', 'air'],
  [35, 8.5, 16, 'quay', 'air'],
  [24, 12.5, 10.5, 'quay', 'air'],
  [33.5, 10, 24.5, 'quay', 'air'],
  [22, 13, -14, 'quay', 'air'],
]

/** Build the whole level. */
/**
 * Build the whole level — original `createLevel(context)`.
 *
 * @param seed - RNG seed for container/prop placement
 */
export function createLevel(seed = 4207): LevelData {
  const b = new LevelBuilder(seed)
  placeYard(b)
  placeGate(b)
  const shed = buildShed(b)
  const quay = placeQuay(b)

  const relayA = b.place('relay_node', 1.5, 7.5, 0.35, { seed: 1 }, 0)
  const relayB = b.place('relay_node', shed.relayPos.x, shed.relayPos.z, HALF_PI * 0.9, { seed: 2 }, SHED.FLOOR)
  const relayC = b.place('relay_node', quay.relayPos.x, quay.relayPos.z, -0.2, { seed: 3 }, 0)

  cableRun(
    b,
    [
      [-2, -27.5, 1.2],
      [-2, -27.55, 0.08],
      [-1.4, -25.6],
      [-2.4, -23],
      [-1.9, -20.3],
    ],
    0.03,
    b.interiorMaterialName('rubber'),
    SHED.FLOOR + 0.028
  )
  relayPedestal(b, 20.4, -7.3, 0.2)
  cableRun(b, [
    [20.5, -7],
    [21.4, -4.9],
    [22.4, -2.6],
    [22.9, -0.7],
  ], 0.03)

  const parts = b.parts()
  const fanParts = buildFan()
  const fanAngle = ref(0)

  let tris = 0
  for (const part of parts) {
    const geo = part.geometry
    tris += (geo.indices ? geo.indices.length : geo.vertices.length / 3) / 3
  }

  const objectives: Objective[] = [
    { id: 'relay_a', label: 'Relay A — Yard', zone: 'yard', pos: point3(1.5, 0, 7.5), object: relayA },
    { id: 'relay_b', label: 'Relay B — Shed', zone: 'shed', pos: point3(shed.relayPos.x, SHED.FLOOR, shed.relayPos.z), object: relayB },
    { id: 'relay_c', label: 'Relay C — Quay', zone: 'quay', pos: point3(quay.relayPos.x, 0, quay.relayPos.z), object: relayC },
  ]

  const enemySpawns: EnemySpawn[] = ENEMY_SPAWNS.map(([x, y, z, zone, type]) => ({
    pos: point3(x, y, z),
    zone,
    type,
  }))

  const coverPoints: Point3[] = COVER_POINTS.map(([x, y, z]) => point3(x, y, z))

  const labelTextures = new Set(
    b.decals.filter((d) => d.texture.name === 'label').map((d) => d.texture)
  )

  const stats: LevelStats = {
    labelsAtlased: labelTextures.size,
    containers: b.placed.filter((p) => p.name.startsWith('container')).length,
    props: b.placed.length,
    tris: Math.round(tris),
    meshes: parts.length + 1 + b.decals.length,
  }

  return {
    parts,
    decals: b.decals,
    fan: { x: shed.fan.x, y: shed.fan.y, z: shed.fan.z, parts: fanParts, angle: fanAngle },
    collisionBoxes: b.collisionBoxes,
    playerStart: { pos: point3(-32, 0, 6), yaw: -HALF_PI },
    objectives,
    extraction: { pos: quay.extraction, radius: 2.5 },
    enemySpawns,
    zones: ZONES,
    interiorBoxes: [
      {
        min: point3(SHED.X0, 0, SHED.Z0),
        max: point3(SHED.X1, SHED.RIDGE, SHED.Z1),
      },
    ],
    cinematicPath: CINEMATIC_PATH,
    coverPoints,
    skylights: shed.skylights,
    shedLights: shed.lights,
    vantage: {
      stairsFoot: point3(-2.2, 0, 12.4),
      roof: point3(13.5, 2.59, 12.4),
    },
    stats,
    placed: b.placed,
    groundSurfaceAt: (x: number, z: number) => (b.isMetal(x, z) ? 'metal' : 'concrete'),
    update: (dt: number) => {
      fanAngle.value += dt * 1.7
      for (const updater of b.updaters) updater(dt)
    },
  }
}

let cached: LevelData | null = null

/** Lazily-built shared level instance. */
export function getLevel(): LevelData {
  if (!cached) cached = createLevel()
  return cached
}

/**
 * The level's collision AABBs in world space — plain data for the physics and
 * player modules. Each box carries its surface type and optional flags
 * (`noNav`, `playerOnly`, `bulletOnly`).
 */
export function getLevelCollisionBoxes(): CollisionBox[] {
  return getLevel().collisionBoxes
}
