/**
 * `<Level>` — renders the built level: per-material merged parts, the
 * rotating shed exhaust fan and the level's decal batch.
 *
 * Shared by the game scene and the `?show=level` showcase. The optional
 * `filter` limits which level parts are drawn (the showcase's `?mat=`/`?hide=`
 * material filter), and `decals` can be turned off for `?nodecals`.
 */

import { com, each, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { Surface } from '../materials/index.ts'
import { DecalBatch } from '../materials/decal-surface.tsx'
import type { LevelPart } from './builder.ts'
import type { LevelData } from './level.ts'

/** Props for `<Level>`. */
export interface LevelViewProps {
  /** Built level data to render. */
  level: LevelData
  /** Optional predicate selecting which level parts to draw. */
  filter?: (part: LevelPart) => boolean
  /** Whether to draw the level's decal batch (default `true`). */
  decals?: boolean
}

/** Reactive view of the level geometry, exhaust fan and decals. */
export const Level = com((props: LevelViewProps): Mountable<GfxNode> => {
  const level = props.level
  const filter = props.filter
  const parts = filter ? level.parts.filter(filter) : level.parts
  const decals = props.decals !== false
  const fan = level.fan
  const fanX = fan.x
  const fanY = fan.y
  const fanZ = fan.z
  const levelDecals = level.decals

  return (
    <>
      {each(parts, (part) => {
        const material = part.material
        const geometry = part.geometry
        return <Surface material={material} geometry={geometry} />
      })}
      <group x={fanX} y={fanY} z={fanZ} rotationX={() => fan.angle.value}>
        {each(fan.parts, (part) => {
          const material = part.material
          const geometry = part.geometry
          return <Surface material={material} geometry={geometry} />
        })}
      </group>
      {decals && <DecalBatch placements={levelDecals} />}
    </>
  )
})
