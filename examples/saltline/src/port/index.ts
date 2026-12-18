/**
 * The port — the game's business domain.
 *
 * The container terminal where the run happens: the built level (shed, yard,
 * gate, quay), the props that furnish it, the wet apron and the sea, and the
 * backdrop skyline beyond the quay.
 *
 * Public API:
 *   getLevel()          → the shared built level
 *   LevelBuilder        → the placement API the builders write into
 *   buildProp           → a prop's merged geometry, colliders and decals
 *   buildFan            → the shed's rotating exhaust fan
 */

export {
  createLevel,
  getLevel,
  getLevelCollisionBoxes,
  type CinematicShot,
  type EnemySpawn,
  type LevelData,
  type LevelStats,
  type Objective,
  type Zone,
} from './level.ts'
export {
  LevelBuilder,
  type BoxOptions,
  type CollisionBox,
  type CylOptions,
  type DecalPlacement,
  type IBeamOptions,
  type LevelPart,
  type MaterialKey,
  type PlaceExtra,
  type PlacedProp,
} from './builder.ts'
export { buildShed, SHED, type ShedInfo, type ShedLight, type Skylight } from './buildings.ts'
export {
  cableRun,
  HALF_PI,
  placeGate,
  placeQuay,
  placeYard,
  point3,
  relayPedestal,
  type Point3,
} from './placement.ts'
export { buildFan } from './fixtures.ts'
export { buildProp, PROP_SIZES } from './props/index.ts'
export type {
  PropCollider,
  PropDecal,
  PropLamp,
  PropMaterial,
  PropOptions,
  PropPart,
  PropResult,
} from './props/index.ts'
