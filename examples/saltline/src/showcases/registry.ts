/**
 * Showcase registry — maps `?show=<name>` to its module.
 *
 * The scene switch is a plain conditional rather than a dynamic tag: the Rasen
 * compiler resolves component tags at compile time, so the registry lists every
 * showcase explicitly.
 */

import type { ShowcaseModule, ShowcaseView } from './types'
import { matsShowcase } from './mats.tsx'
import { levelShowcase } from './level.tsx'
import { backdropShowcase } from './backdrop.tsx'
import { groundShowcase } from './ground.tsx'
import { fxShowcase } from './fx.tsx'
import { weaponShowcase } from './weapon.tsx'
import { enemiesShowcase } from './enemies.tsx'
import { propsShowcase } from './props.tsx'
import { renderShowcase } from './render.tsx'
import { audioShowcase } from './audio.tsx'

/** Registry of showcase modules keyed by `?show=` name. */
export const SHOWCASES: Record<string, ShowcaseModule> = {
  mats: matsShowcase,
  level: levelShowcase,
  backdrop: backdropShowcase,
  ground: groundShowcase,
  fx: fxShowcase,
  weapon: weaponShowcase,
  enemies: enemiesShowcase,
  props: propsShowcase,
  render: renderShowcase,
  audio: audioShowcase,
}

/** The showcase named by `?show=`, or null when the game scene is running. */
export function getShowcase(name: string | undefined): ShowcaseModule | null {
  if (!name) return null
  const module = SHOWCASES[name]
  if (!module) console.warn(`[showcase] unknown module "${name}" — expected one of ${Object.keys(SHOWCASES).join(', ')}`)
  return module ?? null
}

/** Re-exported showcase module types. */
export type { ShowcaseModule, ShowcaseView }
