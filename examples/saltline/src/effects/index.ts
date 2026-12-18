/**
 * Effects subsystem — public entry point.
 *
 * Exposes the effects system (`createEffects` / `Effects`), the `<Effects>`
 * component that draws its pools, and the spawn API used by the game:
 * `spawnImpact`, `spawnMuzzleFlash`, `spawnTracer`, `spawnSparks`,
 * `spawnSmoke`, `spawnDust`, `spawnExplosion`, `spawnShell`, `spawnSplash`,
 * `spawnDebris`, `spawnDecal`, `addEmitter`, `footstep`, `land`, `update`,
 * `clear` and `stats`.
 */

export {
  Effects,
  createEffects,
  type ColorInput,
  type DebrisOptions,
  type DustOptions,
  type EffectsOptions,
  type EffectsStats,
  type Emitter,
  type EmitterKind,
  type EmitterOptions,
  type ImpactPayload,
  type MuzzleFlashOptions,
  type RaycastHit,
  type SmokeOptions,
  type TracerOptions,
  type Vec3,
} from './system.ts'
export { EffectsMaterial, EffectsView, type EffectsMaterialProps, type EffectsViewProps } from './EffectsView'
export {
  createAddAtlas,
  createLitAtlas,
  createNoise,
  smoothstep,
  ParticleBatch,
  ParticlePool,
  TracerPool,
  FRAME_GLOW,
  FRAME_SPARK,
  FRAME_MUZZLE_A,
  FRAME_MUZZLE_B,
  FRAME_RING,
  FRAME_FIRE,
  FRAME_DOT,
  FRAME_CONE,
  FLAG_BOUNCE,
  FLAG_KILL,
  FLAG_STOP,
} from './particles.ts'
export {
  createDecalAtlas,
  DecalPool,
  DebrisPool,
  ShellPool,
  SimpleLitBatch,
  DECAL_FRAMES,
  DECAL_SIZES,
  type DecalAtlas,
  type ShellRaycastHit,
} from './pools.ts'
