/**
 * The AOT entry point.
 *
 * `index.ts` re-exports the whole framework with `export *`, which the AOT
 * linker does not support — it needs named imports. This file names the two
 * things a device-side canvas host actually uses, so a package that imports
 * `@rasenjs/core` from an AOT build resolves to a module the linker can read.
 */
export { rafSchedule } from './frame'
export {
  getReactiveRuntime,
  hasReactiveRuntime,
  setReactiveRuntime
} from './reactive'

// The structural components. A device scene is built once, so a list that
// changes has to be `each` — the alternative is a hand-written pool of nodes
// with an opacity per slot, which is what `each` exists to replace.
export { com } from './com'
export { each } from './components/each'

// Types a device-side canvas host reads. `@rasenjs/canvas-2d` imports
// `PropValue` from this package, and the AOT linker resolves a named import
// against this file rather than the `export *` barrel — so a type that is only
// re-exported from `index.ts` is invisible to an AOT build.
export type { PropValue, Ref, Getter } from './types'
export type { ReactiveRuntime } from './reactive'
