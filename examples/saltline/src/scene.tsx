/**
 * GameScene — the complete playable Saltline game.
 *
 * `<GameScene>` renders the 3D world (level, backdrop, ground, effects,
 * enemies, bolts, relay lights, weapon view model) inside the shared
 * `<canvas>` and mounts the DOM UI overlay (`<GameUI>`) into `#ui`.
 *
 * `main.tsx` wiring:
 *   - replace the placeholder scene branch with `<GameScene />`
 *   - use `gameCameraConfig()` for the canvas camera when no showcase/override
 *   - call `gameUpdate(dt)` from the heartbeat
 */

import { com, each, type Mountable } from '@rasenjs/core'
import { mount } from '@rasenjs/dom'
import type { CameraConfig, GfxNode } from '@rasenjs/gfx'
import { Surface } from './materials/index.ts'
import { getEmissive } from './materials/index.ts'
import { boxGeometry } from './tools/geometry.ts'
import { Backdrop } from './port/Backdrop.tsx'
import { Ground } from './port/Ground.tsx'
import { EffectsView } from './effects/index.ts'
import { Gull, Hound } from './enemies/index.ts'
import { Level } from './port/Level.tsx'
import { RelayLights } from './port/RelayLights.tsx'
import { Hud } from './ui/Hud.tsx'
import { Menus } from './ui/Menus.tsx'
import { TouchControls } from './ui/TouchControls.tsx'
import { RifleView } from './rifle/RifleView.tsx'
import { getGame } from './runtime.ts'

const BOLT_GEOMETRY = boxGeometry(0.03, 0.03, 1)
const BOLT_MATERIAL = getEmissive(0xff6a2a, 14)

const GameSceneView = com((): Mountable<GfxNode> => {
  const game = getGame()
  const level = game.level
  // Bind to const identifiers: the JSX compiler wraps member expressions in
  // getters, and child components read their props directly.
  const backdrop = game.backdrop
  const ground = game.ground
  const fx = game.fx
  const weapon = game.weapon
  const camera = game.camera
  const cameraTick = game.cameraTick
  return (
    <group>
      <Level level={level} />
      <Backdrop backdrop={backdrop} />
      <Ground state={ground} />
      <EffectsView effects={fx} />
      {each(game.enemies.listRef, (enemy) =>
        enemy.kind === 'gull' ? (
          <Gull state={enemy} />
        ) : (
          <Hound state={enemy} />
        )
      )}
      {each(game.enemies.bolts, (bolt) => (
        <group
          visible={bolt.view.visible}
          x={bolt.view.x}
          y={bolt.view.y}
          z={bolt.view.z}
          rotationX={bolt.view.rotationX}
          rotationY={bolt.view.rotationY}
          scaleZ={bolt.view.scaleZ}
        >
          <Surface material={BOLT_MATERIAL} geometry={BOLT_GEOMETRY} castShadow={false} />
        </group>
      ))}
      <RelayLights game={game} />
      <RifleView rig={weapon} camera={camera} tick={cameraTick} />
    </group>
  )
})

/** DOM overlay layer (HUD, menus, touch controls) for the game scene. */
export const GameUI = com((): Mountable<HTMLElement> => {
  const game = getGame()
  const hud = game.hud
  const menus = game.menus
  const input = game.input
  return (
    <>
      <Hud hud={hud} />
      <Menus menus={menus} />
      <TouchControls input={input} />
    </>
  )
})

/** Root reactive scene graph of the game world. */
export const GameScene = com((): Mountable<GfxNode> => {
  const view = GameSceneView()
  return (node: GfxNode, hooks) => {
    const unmount = view(node, hooks)
    let unmountUi: (() => void) | undefined
    if (typeof document !== 'undefined') {
      const uiHost = document.getElementById('ui')
      if (uiHost) {
        uiHost.style.zIndex = '10'
        unmountUi = mount(GameUI(), uiHost)
      }
    }
    return () => {
      unmountUi?.()
      unmount?.()
    }
  }
})

/** Advance the game simulation by `dt` seconds. */
export function gameUpdate(dt: number): void {
  getGame().update(dt)
}

/** Current camera configuration including any shot override. */
export function gameCameraConfig(): CameraConfig {
  return getGame().cameraConfig()
}

export { getGame }
