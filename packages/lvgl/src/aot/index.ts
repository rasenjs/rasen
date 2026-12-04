/**
 * AOT entry point for `@rasenjs/lvgl`.
 *
 * Kept separate from the runtime entry (`src/index.ts`) so a project that only
 * needs the compiler does not pull in the component factories, and so the
 * compiler can be used from a build script without a DOM or a reactive runtime.
 *
 * The pipeline is one pass: `lowerToTs` turns a `.tsx` module into plain
 * TypeScript plus a C file of static style tables. FireflyTS compiles the
 * TypeScript; the C toolchain compiles the tables. See
 * `docs/LVGL-SINGLE-ARTIFACT.md`.
 */

export {
  lowerToTs,
  type LowerResult,
  type LowerDiagnostic,
  type LowerOptions,
} from './lower'

export { StyleRegistry } from './style'

