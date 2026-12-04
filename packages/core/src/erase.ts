/**
 * @file erase.ts
 * @brief Compile-time contract for erasing a reactivity library's syntax.
 *
 * The DOM needs this contract and LVGL needs it for the same reason: a compiler
 * cannot tell `count.value` from `obj.value`. Only the reactivity library knows
 * which property accesses are reactive reads. So the library supplies the
 * recognition rules, and the host supplies the *rewrite* — the names it wants
 * the code to use at runtime.
 *
 * The rewrite is deliberately concrete: no fact objects, no plan, no phases. An
 * adapter turns one expression into another expression. That is all a compiler
 * needs, and it keeps the output readable — you can read the generated TS and
 * see `get(count)` rather than inferring it from a data structure.
 *
 * @example
 * ```ts
 * // LVGL: a ref becomes a C-side handle, so `.value` becomes a call.
 * const lvgl: EraseAdapter = {
 *   name: 'lvgl',
 *   read: (n) => (isValueOf(n, 'count') ? 'count' : null),
 *   write: (n) => ...,
 *   declare: (n) => ...,
 *   toRead: (cell) => call('rasen_signal_get', id(cell)),
 *   toWrite: (cell, value) => call('rasen_signal_set', id(cell), value),
 *   toDeclare: (initial) => call('rasen_signal_new', initial),
 * }
 *
 * // DOM: a ref stays a ref at runtime, so every rewrite is the identity.
 * const identity: EraseAdapter = { ... , toRead: (cell) => member(id(cell), 'value') }
 * ```
 */

import type * as BabelTypes from '@babel/types'

/** A reactive source declared in a component. */
export interface CellDecl {
  /** The identifier the source is bound to. */
  name: string
  /**
   * The value passed to the factory: `ref(0)` → `0`.
   *
   * Absent when the declaration is a computed, which has no initial value of
   * its own.
   */
  initial?: BabelTypes.Node
  /**
   * The body of a computed, when the declaration is one.
   *
   * Kept separate from `initial` because a host may materialise a computed
   * differently — as a derived signal, or by inlining the body at each use.
   */
  derived?: BabelTypes.Node
}

/**
 * How one reactivity library spells read, write and declare, and what to
 * rewrite them into.
 *
 * The three `to*` methods are where the host's runtime naming lives. Keeping
 * them here rather than in a separate "backend" means one object describes
 * everything about erasing one library for one target, and there is no phase
 * boundary to get wrong.
 */
export interface EraseAdapter {
  /** Identifies the adapter in diagnostics. */
  readonly name: string

  /**
   * Recognise a read of a reactive cell.
   *
   * Returns the cell's name when `node` reads it, null otherwise.
   *
   * @example
   * // `count.value` → `count`
   * read: (node) =>
   *   node.type === 'MemberExpression' && !node.computed &&
   *   node.property.type === 'Identifier' && node.property.name === 'value' &&
   *   node.object.type === 'Identifier'
   *     ? node.object.name
   *     : null
   */
  read(node: BabelTypes.Node): string | null

  /**
   * Recognise a write to a reactive cell.
   *
   * Returns the cell and the value being assigned, or null. `count.value++`
   * reports the increment expression as the value, so the host sees one write
   * form rather than three.
   */
  write(node: BabelTypes.Node): { cell: string; value: BabelTypes.Node } | null

  /**
   * Recognise a cell declaration.
   *
   * Returns the name and the factory argument, or null.
   *
   * @example
   * // `const n = ref(0)` → `{ name: 'n', initial: 0 }`
   * // `const t = computed(() => a.value + 1)` → `{ name: 't', derived: … }`
   */
  declare(node: BabelTypes.Node): CellDecl | null

  /**
   * Rewrite a read into the host's runtime form.
   *
   * LVGL: `get(count)`. DOM: `count.value` (unchanged). A host that has no
   * runtime form returns the cell identifier and the read stays direct.
   */
  toRead(cell: string): BabelTypes.Node

  /**
   * Rewrite a write into the host's runtime form.
   *
   * LVGL: `set(count, x)`. DOM: `count.value = x`.
   */
  toWrite(cell: string, value: BabelTypes.Node): BabelTypes.Node

  /**
   * Rewrite a declaration's initialiser into the host's factory call.
   *
   * LVGL: `newSignal(0)`. DOM: `ref(0)` (unchanged).
   */
  toDeclare(initial: BabelTypes.Node): BabelTypes.Node
}

/**
 * Options for the erasure pass.
 *
 * `helpers` is the only non-obvious one: inlining a local single-expression
 * helper before analysis is what lets `` `CRC: ${checksum()}` `` be seen as
 * reading `count`, instead of an opaque call the adapter cannot classify.
 */
export interface EraseOptions {
  adapter: EraseAdapter
  helpers?: ReadonlyMap<string, BabelTypes.Node>
}
