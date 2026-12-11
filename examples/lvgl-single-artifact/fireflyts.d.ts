/**
 * The `fireflyts` module, for the editor.
 *
 * FireflyTS owns the platform's entry points — `CALLBACKS` in
 * `src/platforms/builtins.ts` is the registry, and the compiler checks the
 * handler's signature against it. It ships no declaration file, so an app that
 * imports from it has nothing for `tsc` to resolve.
 *
 * This is that shim. It is a mirror of the registry, not a source of truth:
 * keep it in step with `CALLBACKS`, and delete it once FireflyTS emits its own.
 *
 * The call is not a runtime registration. The handler *is* the entry point, and
 * the compiler emits it as the symbol the board's driver resolves.
 */
declare module 'fireflyts' {
  /** Board input. `code` and `event` mean whatever the board's BSP says. */
  export function onInput(handler: (code: number, event: number) => void): void
}
