/**
 * Wires every prop builder into the registry in the original override order.
 *
 * Imported for side effects by `buildProp`; registers basic, detailed,
 * character and cargo props, binding each builder to the shared `propContext`.
 * Ported from the original's `src/world/props/register.js`.
 */

import { registerProp } from './registry.ts'
import { propContext } from './context.ts'
import {
  buildBasicContainer,
  buildBollardPost,
  buildCatwalk,
  buildFencePanel,
  buildFloodlightStand,
  buildGateArm,
  buildGuardBooth,
  buildJerseyBarrier,
  buildLightMast,
  buildMetalStairs,
  buildMooringBollard,
  buildReeferUnit,
  buildRelayNode,
  buildShelfRack,
  buildSignPost,
} from './basic-builders.ts'
import { registerDetailedProps } from './detailed-builders.ts'
import { registerCharacterProps } from './character-builders.ts'
import { registerCargoProps } from './cargo-builders.ts'
import type { PropOptions, PropResult } from './types'

/** Builder signature receiving the explicit builder context and options. */
type ContextBuilder = (ctx: typeof propContext, opts: PropOptions) => PropResult

/** Bind the shared `propContext` to a context-taking builder. */
const bind = (builder: ContextBuilder) => (opts: PropOptions): PropResult =>
  builder(propContext, opts)

for (const name of ['container20', 'container40', 'container40hc']) {
  registerProp(name, bind((ctx, opts) => buildBasicContainer(ctx, name, opts)))
}

registerProp('jersey_barrier', bind(buildJerseyBarrier))
registerProp('light_mast', bind(buildLightMast))
registerProp('fence_panel', bind(buildFencePanel))
registerProp('guard_booth', bind(buildGuardBooth))
registerProp('gate_arm', bind(buildGateArm))
registerProp('bollard_mooring', bind(buildMooringBollard))
registerProp('bollard_post', bind(buildBollardPost))
registerProp('sign_post', bind(buildSignPost))
registerProp('floodlight_stand', bind(buildFloodlightStand))
registerProp('stairs_metal', bind(buildMetalStairs))
registerProp('catwalk', bind(buildCatwalk))
registerProp('shelf_rack', bind(buildShelfRack))
registerProp('reefer_unit', bind(buildReeferUnit))
registerProp('relay_node', bind(buildRelayNode))

/** Registration callback passed to the detailed/character/cargo register functions. */
type RegisterFn = (name: string, builder: ContextBuilder) => void

registerDetailedProps(((name: string, builder: ContextBuilder) =>
  registerProp(name, bind(builder))) as RegisterFn)
registerCharacterProps(((name: string, builder: ContextBuilder) =>
  registerProp(name, bind(builder))) as RegisterFn)
registerCargoProps(((name: string, builder: ContextBuilder) =>
  registerProp(name, bind(builder))) as RegisterFn)
