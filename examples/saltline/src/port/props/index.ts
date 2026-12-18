/**
 * Props module — the ported Saltline prop system.
 *
 * Public API:
 *   buildProp(name, opts)  → { parts, colliders, size, ... }
 *   createProps()          → { names(), has(name), build(name, opts) }
 *   PROP_SIZES             → footprint / default material table
 */

export { buildProp, createProps, hasProp, propNames, PROP_SIZES } from './props.ts'
export { PROP_BUILDERS, registerProp } from './registry.ts'
export { propContext } from './context.ts'
export type {
  PropCollider,
  PropDecal,
  PropLamp,
  PropMaterial,
  PropOptions,
  PropPart,
  PropResult,
} from './types.ts'
