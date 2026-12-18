/**
 * `<RelayLights>` — the relay indicator lamp object component.
 *
 * Each relay objective carries a small emissive lamp above its pedestal that
 * shows the relay state: live (green), cutting (amber) or cut (dark red).
 */

import { com, each, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import { boxGeometry } from '../tools/geometry.ts'
import { getEmissive, Surface } from '../materials/index.ts'
import type { GameRuntime } from '../runtime.ts'

const RELAY_LIGHT_GEOMETRY = boxGeometry(0.12, 0.06, 0.02)
const RELAY_LIVE = getEmissive(0x33ff66, 3)
const RELAY_CUTTING = getEmissive(0xffb347, 8)
const RELAY_CUT = getEmissive(0x441a10, 1)

function relayVisible(game: GameRuntime, id: string, state: string): boolean {
  const current = game.game.relayStates.value[id] || 'live'
  return current === state
}

/** Props for `<RelayLights>`. */
export interface RelayLightsProps {
  /** Game runtime providing the level objectives and relay state. */
  game: GameRuntime
}

/** Reactive relay state lamps for every relay objective in the level. */
export const RelayLights = com((props: RelayLightsProps): Mountable<GfxNode> => {
  const game = props.game
  const objectives = game.level.objectives
  return (
    <group>
      {each(objectives, (objective) => {
        const yaw = objective.object.yaw
        const x = objective.object.x + Math.sin(yaw) * 0.325
        const y = objective.object.y + 1.5
        const z = objective.object.z + Math.cos(yaw) * 0.325
        const id = objective.id
        return (
          <group x={x} y={y} z={z} rotationY={yaw}>
            <group visible={relayVisible(game, id, 'live')}>
              <Surface
                material={RELAY_LIVE}
                geometry={RELAY_LIGHT_GEOMETRY}
                castShadow={false}
              />
            </group>
            <group visible={relayVisible(game, id, 'cutting')}>
              <Surface
                material={RELAY_CUTTING}
                geometry={RELAY_LIGHT_GEOMETRY}
                castShadow={false}
              />
            </group>
            <group visible={relayVisible(game, id, 'cut')}>
              <Surface
                material={RELAY_CUT}
                geometry={RELAY_LIGHT_GEOMETRY}
                castShadow={false}
              />
            </group>
          </group>
        )
      })}
    </group>
  )
})
