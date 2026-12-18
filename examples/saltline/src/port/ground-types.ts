/**
 * Shared types for the ground subsystem.
 */

import type { SignalRef } from '@rasenjs/reactive-signals'
import type { BitmapSource, MaterialGeometry, RawPixelSource } from '@rasenjs/gfx'
import type { MeshGeometry } from '../tools/geometry.ts'
import type { QualityPreset } from '../config.ts'

export interface GroundState {
  /** Ground time (apron ripples, sea waves). */
  time: SignalRef<number>
  /** Rain time (rain streaks, splashes). */
  rainTime: SignalRef<number>
  /** Smoothed rain level, 0..1. */
  rainLevel: SignalRef<number>
  /** Target rain level, 0..1. */
  rainTarget: SignalRef<number>
  /** Whether planar-style reflections are enabled. */
  reflections: SignalRef<boolean>
  setRain(level: number): void
  setReflections(on: boolean): void
  update(dt: number): void
  puddleDepth(x: number, z: number): number
  isPuddle(x: number, z: number): boolean
  wetnessAt(x: number, z: number): number
  seaHeight(x: number, z: number): number
}

export interface GroundAssets {
  quality: QualityPreset
  maskSize: number
  maskBytes: Uint8Array
  maskTexture: RawPixelSource
  detailTexture: RawPixelSource
  detailNTexture: RawPixelSource
  /** Shared tiling noise texture sampled by the apron and sea shaders. */
  noiseTexture: BitmapSource
  marksSize: number
  marksCanvas: HTMLCanvasElement
  apronGeometry: MeshGeometry
  seaGeometry: MeshGeometry
  skirtGeometry: MeshGeometry
  rainGeometry: MaterialGeometry
  splashGeometry: MaterialGeometry
}
