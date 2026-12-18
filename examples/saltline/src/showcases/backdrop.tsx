/**
 * `?show=backdrop` — the original's `showcaseBackdrop()`.
 *
 * Builds the backdrop once (lazily, so importing the registry does not build
 * it when another showcase is active), renders it through `<Backdrop>`,
 * and returns the original's camera/target per `?bshow=` part plus the
 * per-frame update hook.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import type { ShowcaseModule } from './types'
import { createBackdrop, type BackdropState, type BackdropPart } from '../port/backdrop.ts'
import { Backdrop } from '../port/Backdrop.tsx'

const PARTS: BackdropPart[] = ['crane', 'ship', 'boat', 'sky']

function readOnly(): BackdropPart | null {
  const params = new URLSearchParams(location.search)
  const bshow = params.get('bshow')
  return bshow && (PARTS as string[]).includes(bshow) ? (bshow as BackdropPart) : null
}

let cached: BackdropState | null = null

function getBackdrop(): BackdropState {
  if (!cached) {
    cached = createBackdrop({ only: readOnly(), showcase: true })
    console.log('[backdrop] ' + JSON.stringify(cached.stats))
  }
  return cached
}

const BackdropScene = com((): Mountable<GfxNode> => {
  const backdrop = getBackdrop()
  return <Backdrop backdrop={backdrop} />
})

const VIEWS: Record<
  BackdropPart,
  { cam: [number, number, number]; target: [number, number, number] }
> = {
  crane: { cam: [0, 1.7, 27], target: [33, 13, 0] },
  ship: { cam: [24, 1.7, -2], target: [38, 9, -24] },
  boat: { cam: [19.5, 1.7, 11.5], target: [24, 0.9, 15] },
  sky: { cam: [-32, 1.7, 6], target: [30, 9, 0] },
}

/** Showcase registration for `?show=backdrop`. */
export const backdropShowcase: ShowcaseModule = {
  Scene: BackdropScene,
  view: () => {
    const backdrop = getBackdrop()
    const only = backdrop.only
    const view = (only && VIEWS[only]) || VIEWS.crane
    return {
      cam: view.cam,
      target: view.target,
      update: (dt: number) => backdrop.update(dt),
    }
  },
}
