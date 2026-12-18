/**
 * Showcase modules — the original's `?show=<name>` test modes.
 *
 * Each module in `src/app/showcases.js` of the original builds one subsystem in
 * isolation (materials, level, backdrop, ground, effects, weapon, enemies,
 * props, renderer) and returns a camera plus an optional per-frame update. The
 * Rasen port keeps the same contract: `Scene` is the JSX subtree drawn inside
 * the shared canvas, `view()` returns the camera and the update hook.
 */

import type { Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'

export interface ShowcaseView {
  /** Camera position, in world metres. */
  cam: readonly [number, number, number]
  /** Look-at target, in world metres. */
  target: readonly [number, number, number]
  /** Vertical field of view in degrees (defaults to the player FOV). */
  fov?: number
  /** Per-frame update, dt in seconds. */
  update?: (dt: number) => void
}

export interface ShowcaseModule {
  /** Scene subtree drawn inside the shared canvas. */
  Scene: () => Mountable<GfxNode>
  /** Camera and per-frame hook; called once per frame. */
  view: () => ShowcaseView
}
