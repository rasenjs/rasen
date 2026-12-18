/**
 * `?show=ground` — the ground subsystem showcase.
 *
 * Mirrors the original's `showcaseGround`: the ported ground (apron, sea, quay
 * skirt, rain) plus the painted containers, drums, poles and emissive markers
 * that sit on the apron. Camera and target match the original.
 */

import { com, type Mountable } from '@rasenjs/core'
import type { GfxNode } from '@rasenjs/gfx'
import type { ShowcaseModule } from './types'
import { Surface } from '../materials/index.ts'
import { boxGeometry, cylinderGeometry } from '../tools/geometry.ts'
import { getEmissive } from '../materials/index.ts'
import { Ground } from '../port/Ground.tsx'
import { createGroundState } from '../port/ground-state.ts'

const groundState = createGroundState()

const BOX_6 = boxGeometry(6.06, 2.59, 2.44)
const BOX_12 = boxGeometry(12.19, 2.59, 2.44)
const BOX_1_1 = boxGeometry(1.1, 1.1, 1.1)
const BOX_1_2 = boxGeometry(1.2, 1.2, 1.2)
const CYL_0_29 = cylinderGeometry(0.29, 0.29, 0.88, 20)
const CYL_0_06 = cylinderGeometry(0.06, 0.06, 5, 10)
const POLE = boxGeometry(0.08, 1.6, 0.08)
const BAR = boxGeometry(2.4, 0.08, 0.06)
const LAMP = boxGeometry(0.3, 0.12, 0.3)
const POST = boxGeometry(0.06, 1.2, 0.06)

const EMISSIVE_RED = getEmissive(16726556, 6)
const EMISSIVE_BLUE = getEmissive(3524863, 5)
const EMISSIVE_YELLOW = getEmissive(16773328, 6)
const EMISSIVE_ORANGE = getEmissive(16760944, 12)
const EMISSIVE_GREEN = getEmissive(5832570, 5)

const ROT_0_4 = 0.4
const ROT_0_3 = 0.3

const Scene = com((): Mountable<GfxNode> => (
  <group>
    <Ground state={groundState} />
    <Surface material="paint_red" geometry={BOX_6} x={3} y={1.295} z={-0.2} />
    <Surface material="paint_blue" geometry={BOX_6} x={9.4} y={1.295} z={-0.2} />
    <Surface material="paint_teal" geometry={BOX_6} x={9.4} y={3.885} z={-0.2} />
    <Surface material="paint_yellow" geometry={BOX_12} x={3} y={1.295} z={11.2} />
    <Surface material="paint_white" geometry={BOX_6} x={12.4} y={1.295} z={11.2} />
    <Surface
      material="paint_orange"
      geometry={BOX_1_1}
      x={5.6}
      y={0.55}
      z={4.7}
      rotationY={ROT_0_4}
    />
    <Surface material="plastic_blue" geometry={CYL_0_29} x={3.9} y={0.44} z={6.3} />
    <Surface material="steel_rust" geometry={CYL_0_29} x={4.6} y={0.44} z={6.6} />
    <Surface material="steel_galv" geometry={CYL_0_06} x={12.5} y={2.5} z={6.2} />
    <Surface material={EMISSIVE_RED} geometry={POLE} x={6.6} y={0.82} z={2.6} />
    <Surface material={EMISSIVE_BLUE} geometry={POLE} x={2.2} y={0.82} z={3.2} />
    <Surface material={EMISSIVE_YELLOW} geometry={BAR} x={9.4} y={2.2} z={1.06} />
    <Surface material={EMISSIVE_ORANGE} geometry={LAMP} x={12.5} y={5} z={6.2} />
    <Surface material={EMISSIVE_GREEN} geometry={POST} x={23} y={0.62} z={8.2} />
    <Surface
      material="steel_dark"
      geometry={BOX_1_2}
      x={22.4}
      y={0.6}
      z={9.6}
      rotationY={ROT_0_3}
    />
  </group>
))

/** Showcase registration for `?show=ground`. */
export const groundShowcase: ShowcaseModule = {
  Scene,
  view: () => ({
    cam: [-9, 1.65, 5.6],
    target: [14, 0.4, 5],
    update: (dt: number) => groundState.update(dt),
  }),
}
