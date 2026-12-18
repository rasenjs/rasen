/**
 * The `level` showcase — the original's `showcaseLevel(context)` from
 * `src/world/level/level.js`.
 *
 * Draws the whole ported level (shed, yard, gate, quay) from the gate-side
 * camera and spins the shed's exhaust fan.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import type { ShowcaseModule } from './types'
import { getLevel, type LevelPart } from '../port/index.ts'
import { Level } from '../port/Level.tsx'

const LevelScene = com((): Mountable<GfxNode> => {
  const level = getLevel()
  const q = new URLSearchParams(location.search)
  const only = q.get('mat')
  const hide = q.get('hide')
  const filter = (p: LevelPart): boolean => {
    const name = typeof p.material === 'string' ? p.material : (p.material as any).name ?? ''
    if (only && !only.split(',').some((m) => name.startsWith(m))) return false
    if (hide && hide.split(',').some((m) => name.startsWith(m))) return false
    return true
  }
  const decals = !q.get('nodecals')
  return (
    <group>
      <Level level={level} filter={filter} decals={decals} />
    </group>
  )
})

/** Showcase registration for `?show=level`. */
export const levelShowcase: ShowcaseModule = {
  Scene: LevelScene,
  view: () => {
    const level = getLevel()
    return {
      cam: [-32, 1.7, 6],
      target: [0, 2.4, 6.4],
      update: (dt) => level.update(dt),
    }
  },
}
