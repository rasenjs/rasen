/**
 * Audio subsystem — procedural WebAudio synthesis, sound library, music and
 * the engine. Port of the original Saltline `src/audio/`.
 */

export {
  createAudio,
  createSilentAudio,
  renderSound,
  type AudioContextLike,
  type AudioDebug,
  type AudioEnemy,
  type AudioEngine,
  type AudioPos,
  type AudioVec3,
  type LoopHandle,
  type LoopOptions,
  type PlayOptions,
  type RenderedSound,
  type SelfTestOptions,
  type SelfTestResult,
} from './audio.ts'

export {
  IMPACT_SURFACES,
  MUSIC_LAYERS,
  PRELOAD_ORDER,
  RETRY_SOUNDS,
  SOUNDS,
  SOUND_ALIASES,
  STEP_SURFACES,
  isGenerator,
  type BusName,
  type SoundDef,
} from './library.ts'

export { MUSIC_TIMING } from './music.ts'

export * from './synthesis.ts'
