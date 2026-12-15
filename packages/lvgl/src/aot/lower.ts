/**
 * The LVGL lowering: factory calls → LVGL calls, ready for FireflyTS.
 *
 * This is the only pass Rasen adds to the single-artifact pipeline, and it is
 * deliberately thin. Everything that is not LVGL-specific already exists:
 *
 * | Job | Owner |
 * |---|---|
 * | JSX → factory calls | `@rasenjs/compiler`'s `eliminateJsx` |
 * | what can change | `@rasenjs/compiler`'s `erase` + the reactive adapter |
 * | the binding API | `./runtime` — TypeScript, linked by FireflyTS |
 * | `class` → style record | `@rasenjs/tw`'s `resolveClasses` |
 * | style record → LVGL props | `@rasenjs/tw/lvgl`'s `toLvglProps` |
 * | style table → `.rodata` | `./style` (this package) |
 * | TS → RISC-V | FireflyTS |
 *
 * What is left, and what this file does:
 *
 * - **A component becomes a builder function.** `App(root)` builds the tree
 *   under `root`. Nesting is a call, so a component used twice is two calls —
 *   no instantiation, no identity, no lifecycle.
 * - **`ref()` becomes a C-side handle.** `signal(0)` returns a
 *   handle to a 12-byte struct; reads and writes become
 *   `rasen_signal_get`/`rasen_signal_set`.
 * - **`run(App)` becomes `main`.** FireflyTS needs an exported `main` taking no
 *   parameters.
 *
 * The output is ordinary TypeScript that imports `./runtime`. Nothing here emits
 * C: the binding API is a real module, and FireflyTS links it like any other
 * relative import. The one exception is the style table, which has to be C
 * because a `const lv_style_t` is a compile-time initialiser in LVGL's data
 * model — see `./style`.
 *
 * Hoisting is a switch (`LowerOptions.hoist`). Off is the reference path: every
 * non-constant binding becomes a closure plus `bindText`. On replaces a
 * single-cell binding with `bindInt`. Both produce working TypeScript, so the
 * difference is performance rather than semantics.
 *
 * **Tags are components.** `div`, `label`, `bar` are not special syntax: they
 * are factories `@rasenjs/lvgl` exports, auto-imported by the build tool the
 * same way a user's `Card` is. The only thing this pass needs to know is which
 * factory name maps to which LVGL create function, and that mapping is data
 * (`CREATE_FN`), not a syntax rule.
 */
import type * as BabelTypes from '@babel/types'
import { parse } from '@babel/parser'
import generateModule from '@babel/generator'
import {
  collectCellDeps,
  eliminateJsx,
  normaliseExpression,
  staticString,
  templateFormat,
} from '@rasenjs/compiler'
import { signalsEraseAdapter } from '@rasenjs/reactive-signals'
import { emitStyleTablesC, StyleRegistry } from './style'

// @babel/generator is CJS with an ESM default.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const generate: any = (generateModule as any).default || generateModule

export interface LowerDiagnostic {
  severity: 'error' | 'warning'
  message: string
  line?: number
  column?: number
}

export interface LowerResult {
  /** TypeScript with JSX lowered, or null when errors were reported. */
  code: string | null
  diagnostics: LowerDiagnostic[]
  /** Components found, in source order. */
  components: string[]
  /** Widgets emitted across all components. */
  widgetCount: number
  /**
   * The generated C translation unit holding the static style tables.
   *
   * Null when the module has no styled elements. This file is compiled by the
   * C toolchain alongside the FireflyTS output; the two meet at
   * `rasen_style_table(int)`.
   */
  stylesC: string | null
}

export interface LowerOptions {
  filename?: string
  /**
   * Emit the cheap binding forms.
   *
   * Defaults to true. Turning it off produces a slower but identical program:
   * every non-constant binding becomes a closure plus `bindText`, and constants
   * still become `setText` because a literal needs no binding at all. This is
   * what makes hoisting safe to turn on — the un-hoisted path is the reference
   * implementation, not a separate code base.
   */
  hoist?: boolean
}

/**
 * Factory name → the LVGL create function it lowers to.
 *
 * This is the one piece of LVGL knowledge the lowering needs. It is a table
 * rather than a syntax rule because the tags are ordinary components: the
 * compiler has already turned `<label>` into `label({...})`, and all this does
 * is pick the C function that builds the same widget.
 */
const CREATE_FN: Record<string, string> = {
  div: 'lv_obj_create',
  label: 'lv_label_create',
  text: 'lv_label_create',
  button: 'lv_button_create',
  bar: 'lv_bar_create',
  lvSwitch: 'lv_switch_create',
  slider: 'lv_slider_create',
  arc: 'lv_arc_create',
  spinner: 'lv_spinner_create',
}

/** Factories whose children are a text run rather than a list of elements. */
const TEXT_FACTORIES = new Set(['label', 'text'])

/**
 * Elements whose children are **not** LVGL widgets.
 *
 * A `<canvas>` is one LVGL widget with one pixel buffer; everything inside it is
 * drawn by `@rasenjs/canvas-2d`, which knows nothing about LVGL. So the subtree
 * is passed through verbatim to the host component, which mounts it under a
 * canvas render root. Lowering those children to `lv_obj_create` would be
 * wrong twice over: the widgets would not be drawn, and they would join the
 * focus ring.
 */
const PASSTHROUGH = new Set(['canvas'])

/**
 * The components a `<canvas>` subtree can use.
 *
 * The subtree is passed through verbatim, so its factory calls stay in the
 * output and have to resolve there. An author writes `<rect>` with no import —
 * the same contract the LVGL tags have — so the compiler emits one module per
 * component, exactly as a hand-written import would.
 */
const CANVAS_COMPONENTS = new Set([
  'arc',
  'arrow',
  'circle',
  'ellipse',
  'group',
  'image',
  'line',
  'path',
  'polygon',
  'quad',
  'rect',
  'sheet',
  'ring',
  'sprite',
  'star',
  'text',
  'wedge',
])

/**
 * Package subpaths that name a module the build stages beside the output.
 *
 * The app writes `@rasenjs/lvgl/host`, which is what a reader expects and what
 * the editor can resolve; the generated file links against the copy the build
 * puts next to it.
 */
const STAGED_MODULES: Record<string, string> = {
  '@rasenjs/lvgl/host': './canvas-host',
}

/**
 * The `<canvas>` host component.
 *
 * The staged path, not `@rasenjs/lvgl`: the generated file is linked against
 * the copies the build puts beside it, and importing the package would pull the
 * whole runtime host onto the device. The file is copied from this package, so
 * it is still the lvgl module's canvas — a path the build controls, not a
 * dependency the app declares.
 */
const CANVAS_HOST_MODULE = './canvas-host'

/**
 * Components that exist only on the device.
 *
 * `<sheet>` is one: it blits a generated sprite sheet through a seven-argument
 * C call, because the AOT dispatch cannot carry the nine arguments `drawImage`'s
 * crop-and-place overload needs. It lives in this package rather than in
 * canvas-2d precisely because no browser can honour it.
 */
const DEVICE_COMPONENTS: Record<string, string> = {}

/** Where one canvas component lives. */
function canvasComponentModule(name: string): string {
  const device = DEVICE_COMPONENTS[name]
  if (device !== undefined) return device
  return `@rasenjs/canvas-2d/src/components/${name}`
}

/** Note the canvas components a passed-through subtree calls. */
function collectCanvasImports(ctx: Ctx, node: BabelTypes.Node): void {
  const names = new Set<string>()
  collectCallees(node, names)
  for (const n of names) {
    if (CANVAS_COMPONENTS.has(n) || DEVICE_COMPONENTS[n] !== undefined) ctx.canvasImports.add(n)
  }
}

/**
 * Widgets the user can act on, and therefore has to be able to reach by focus.
 *
 * The board has no touchscreen, so this set is what makes the UI usable at all:
 * a button that is not in the ring can never be pressed. A label or a bar is
 * absent on purpose — there is nothing to do to them.
 */
const FOCUSABLE = new Set(['button', 'slider', 'lvSwitch', 'arc'])

/** The binding function suffix for a value-carrying widget. */
/**
 * Range widget → the runtime functions that bind and write its value.
 *
 * The names are the runtime API's, not the C symbols': the generated TypeScript
 * imports `bindBarValue` and FireflyTS resolves it through `rasen_lvgl.ts`, so
 * the C function name never appears in the output.
 */
const RANGE_BINDING: Record<string, { bind: string; set: string }> = {
  bar: { bind: 'bindBarValue', set: 'setBarValue' },
  slider: { bind: 'bindSliderValue', set: 'setSliderValue' },
  arc: { bind: 'bindArcValue', set: 'setArcValue' },
}

interface Ctx {
  diagnostics: LowerDiagnostic[]
  /**
   * Local single-expression helpers declared in the component being lowered.
   *
   * `const checksum = () => crc16(count.value, 4)` is a pure function of a
   * signal, so it can be substituted at the call site instead of forcing the
   * author to hoist it. A block-bodied helper is not foldable and is left
   * alone, so a call to it reports the construct rather than silently
   * producing nothing.
   */
  helpers: Map<string, BabelTypes.Node>
  /**
   * Canvas component factories the output calls.
   *
   * The `<canvas>` subtree is passed through verbatim, so `rect({...})` stays
   * in the output and has to resolve there. Collected here, imported once at
   * the end.
   */
  canvasImports: Set<string>
  /** Whether any component mounted a `<canvas>`. */
  canvasHost: boolean
  nextId: number
  widgetCount: number
  /** Emitted statements for the component being lowered. */
  lines: string[]
  /** Signal names declared in the component being lowered. */
  signalNames: Set<string>
  /** The host's static style hoist, shared across components. */
  styles: StyleRegistry
  /**
   * Whether to emit the cheap binding forms.
   *
   * Off is the reference path: every non-constant binding becomes a closure plus
   * `bindText`. On replaces a single-cell binding with `bindInt` and a constant
   * with `setText`. Both produce working TypeScript, so this is a performance
   * switch rather than a semantic one.
   */
  hoist: boolean
  /** The source file name, used in the generated C header comment. */
  filename: string
  /**
   * Closure handles that must stay reachable from a GC root.
   *
   * The C side stores a closure handle in a static slot, which the collector
   * cannot see. Each handle is therefore also assigned to a module-level `let` in
   * the generated module, and FireflyTS emits `ff$gcRoots` to mark those.
   */
  gcRoots: string[]
  /** Widget handles, declared at module scope for the same reason as signals. */
  widgets: string[]
  /**
   * The variable each element node was lowered to.
   *
   * The hoister is handed a node and has to know what the lowering pass called
   * it, so the mapping has to survive the walk. Keyed on the node itself, which
   * is stable because `emitElement` sees the same object the erasure phase did.
   */
  widgetOfNode: Map<BabelTypes.Node, string>
  /** The class string on each element node, so the hoister can hoist it. */
  classOfNode: Map<BabelTypes.Node, string>
  /** Closure handles, likewise. */
  closures: string[]
  /**
   * Widget handles whose type is not a plain number.
   *
   * A passthrough host component returns whatever it created, and FireflyTS
   * types the application as `ref`. Declaring the slot `any` accepts both.
   */
  anyWidgets: Set<string>
  /**
   * Visibility bindings, emitted after the whole tree exists.
   *
   * `bindHidden` hides a page, and a widget on a hidden page must not join the
   * focus ring. Emitting the binding where the element is written would hide
   * the page before its children exist, so the children would join the ring
   * anyway. Deferring to the end of the component body means every widget is
   * created first and the ring is pruned once.
   */
  visibility: string[]
}

/**
 * Report a construct that is suspicious but not fatal.
 *
 * A class that resolves to nothing is the main case: the element still builds,
 * it just has no styling, and the author needs to know why.
 */
function warn(ctx: Ctx, node: BabelTypes.Node | null, message: string): void {
  ctx.diagnostics.push({
    severity: 'warning',
    message,
    line: node?.loc?.start.line,
    column: node?.loc?.start.column,
  })
}

function error(ctx: Ctx, node: BabelTypes.Node | null, message: string): void {
  ctx.diagnostics.push({
    severity: 'error',
    message,
    line: node?.loc?.start.line,
    column: node?.loc?.start.column,
  })
}


/**
 * `count.value` → the signal handle name, or null.
 *
 * The spelling comes from the reactive library's adapter, not from here. A bare
 * `count` is also accepted because after lowering a signal *is* a plain handle,
 * so the host's own generated code reads it directly.
 */
function signalName(ctx: Ctx, node: BabelTypes.Node): string | null {
  const cell = signalsEraseAdapter.read(node)
  if (cell) return ctx.signalNames.has(cell) ? cell : null
  if (node.type === 'Identifier' && ctx.signalNames.has(node.name)) return node.name
  return null
}

/** Parse a single expression from source text. */
function parseExpr(code: string): BabelTypes.Node {
  const stmt = parse(`(${code})`, { sourceType: 'module', plugins: ['typescript'] })
    .program.body[0]
  if (stmt.type !== 'ExpressionStatement') {
    throw new Error(`internal: expected an expression, got ${stmt.type}`)
  }
  return stmt.expression as unknown as BabelTypes.Node
}

/**
 * Print an expression with signal access rewritten to the C-side calls.
 *
 * After lowering, a `ref()` is a plain number handle, so `count.value` is not a
 * property access any more — it is `get(count)`. The same goes for
 * writes: `count.value++` becomes
 * `set(count, get(count) + 1)`.
 *
 * The root node is never replaced, only its children: a handler is an arrow
 * function, and substituting the arrow with a call expression would put a value
 * where a function is expected.
 */
function printExpr(ctx: Ctx, node: BabelTypes.Node): string {
  const clone = JSON.parse(JSON.stringify(node)) as BabelTypes.Node
  rewriteChildren(ctx, clone)
  return generate(clone).code
}

/** Rewrite signal reads and writes in the children of `node`, in place. */
function rewriteChildren(ctx: Ctx, node: BabelTypes.Node): void {
  const isSignalValue = (n: BabelTypes.Node): string | null => {
    if (
      n.type === 'MemberExpression' &&
      !n.computed &&
      n.object.type === 'Identifier' &&
      ctx.signalNames.has(n.object.name) &&
      n.property.type === 'Identifier' &&
      n.property.name === 'value'
    ) {
      return n.object.name
    }
    return null
  }

  const walk = (n: BabelTypes.Node | null | undefined): void => {
    if (!n) return
    for (const key of Object.keys(n) as (keyof typeof n)[]) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'type') continue
      const value = (n as unknown as Record<string, unknown>)[key as string]
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const item = value[i]
          if (!item || typeof item !== 'object' || !('type' in item)) continue
          const child = item as BabelTypes.Node
          const replaced = rewriteNode(child, isSignalValue)
          if (replaced) value[i] = replaced
          else walk(child)
        }
      } else if (value && typeof value === 'object' && 'type' in value) {
        const child = value as BabelTypes.Node
        const replaced = rewriteNode(child, isSignalValue)
        if (replaced) (n as unknown as Record<string, unknown>)[key as string] = replaced
        else walk(child)
      }
    }
  }
  walk(node)
}

/** Rewrite one node if it is a signal read or write; return the replacement. */
function rewriteNode(
  n: BabelTypes.Node,
  isSignalValue: (n: BabelTypes.Node) => string | null
): BabelTypes.Node | null {
  if (n.type === 'UpdateExpression') {
    const sig = isSignalValue(n.argument)
    if (sig) {
      const delta = n.operator === '++' ? 1 : -1
      return parseExpr(`set(${sig}, get(${sig}) + ${delta})`)
    }
  }
  if (n.type === 'AssignmentExpression') {
    const sig = isSignalValue(n.left)
    if (sig) {
      // The right-hand side is rewritten before it is printed: `page.value + 1`
      // contains a read of the same signal, and printing it raw would leave a
      // `.value` access on a plain number handle.
      const right = rewriteDeep(n.right, isSignalValue)
      const op = n.operator === '=' ? '' : n.operator.slice(0, -1)
      const value = op ? `get(${sig}) ${op} (${right})` : right
      return parseExpr(`set(${sig}, ${value})`)
    }
  }
  const sig = isSignalValue(n)
  if (sig) return parseExpr(`get(${sig})`)
  return null
}

/**
 * Rewrite every signal access inside an expression and print it.
 *
 * `rewriteNode` only replaces the node it is given, so a nested read — the
 * `page.value` in `page.value + 1` — needs a full walk. This is that walk, and
 * it is what makes a compound assignment work.
 */
function rewriteDeep(
  node: BabelTypes.Node,
  isSignalValue: (n: BabelTypes.Node) => string | null
): string {
  // The root is tested too: `x.value` as a whole right-hand side is a signal
  // read, and `walk` only ever visits children.
  const root = rewriteNode(node, isSignalValue)
  if (root) return generate(root).code
  const clone = JSON.parse(JSON.stringify(node)) as BabelTypes.Node
  const walk = (n: BabelTypes.Node): void => {
    for (const key of Object.keys(n) as (keyof typeof n)[]) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'type') continue
      const value = (n as unknown as Record<string, unknown>)[key as string]
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const item = value[i]
          if (!item || typeof item !== 'object' || !('type' in item)) continue
          const child = item as BabelTypes.Node
          const replaced = rewriteNode(child, isSignalValue)
          if (replaced) value[i] = replaced
          else walk(child)
        }
      } else if (value && typeof value === 'object' && 'type' in value) {
        const child = value as BabelTypes.Node
        const replaced = rewriteNode(child, isSignalValue)
        if (replaced) (n as unknown as Record<string, unknown>)[key as string] = replaced
        else walk(child)
      }
    }
  }
  walk(clone)
  return generate(clone).code
}

/**
 * Emit the binding for a label's text.
 *
 * Two paths, and the un-hoisted one is the reference:
 *
 * - **Un-hoisted**: a closure plus `bindText`, which observers every cell the
 *   expression reads. Costs a heap allocation the collector traces.
 * - **Hoisted** (`ctx.hoist`): a constant becomes `setText`, and a single cell
 *   with a format becomes `bindInt` — one observer, no closure.
 *
 * Both emit ordinary TypeScript calling the runtime API, so the difference is a
 * performance decision rather than a semantic one. Turning hoisting off gives a
 * slower but identical program, which is what makes it safe to add.
 */
function emitTextBinding(
  ctx: Ctx,
  element: BabelTypes.Node,
  value: BabelTypes.Node
): void {
  const varName = ctx.widgetOfNode.get(element)
  if (!varName) {
    error(ctx, element, 'text binding on a node that is not a widget')
    return
  }
  const expr = normaliseExpression(value, ctx.helpers)

  const constant = staticString(expr)
  if (constant !== null) {
    ctx.lines.push(`  setText(${varName}, ${JSON.stringify(constant)})`)
    return
  }

  if (ctx.hoist) {
    const format = singleCellFormat(expr, ctx)
    if (format) {
      ctx.lines.push(
        `  bindInt(${varName}, ${format.cell}, ${JSON.stringify(format.fmt)})`
      )
      return
    }
  }

  // The general case: a closure that produces the text. FireflyTS compiles a
  // template literal with holes natively, so the closure is written as the
  // template literal it is — no format string, no per-shape C helper.
  const render = `render_${ctx.nextId++}`
  ctx.closures.push(render)
  ctx.lines.push(`  ${render} = () => setText(${varName}, ${printExpr(ctx, expr)})`)
  // Root the handle after it holds the closure: assigning the slot first would
  // root the previous value and leave the new closure unmarked.
  keepAlive(ctx, render)
  // Everything the closure reads goes in the observer list, so `bindText` can
  // re-run it on any of them.
  const deps = collectCellDeps(expr, signalsEraseAdapter).filter((n) =>
    ctx.signalNames.has(n)
  )
  const args = [varName, render, ...deps].join(', ')
  ctx.lines.push(`  bindText(${args})`)
}

/**
 * A format when the expression is a template literal whose only hole *is* a cell.
 *
 * `` `Count: ${n.value}` `` qualifies. `` `CRC: ${crc16(n.value)}` `` does not:
 * formatting it as `%d` would print the cell instead of the checksum.
 */
function singleCellFormat(
  expr: BabelTypes.Node,
  ctx: Ctx
): { cell: string; fmt: string } | null {
  if (expr.type !== 'TemplateLiteral' || expr.expressions.length !== 1) return null
  const hole = expr.expressions[0] as BabelTypes.Node
  const cell = memberOfValue(hole)
  if (!cell || !ctx.signalNames.has(cell)) return null
  return { cell, fmt: templateFormat(expr).fmt }
}

/** `x.value` → `x`, or null. */
function memberOfValue(node: BabelTypes.Node): string | null {
  if (node.type !== 'MemberExpression') return null
  if (node.computed) return null
  if (node.property.type !== 'Identifier' || node.property.name !== 'value') return null
  if (node.object.type !== 'Identifier') return null
  return node.object.name
}

/**
 * Emit a style for one element, when it has a class and a widget.
 *
 * Style hoisting is the LVGL host's own static optimisation: the properties are
 * resolved at build time and grouped into a shared table, so ten labels with the
 * same class share one `const lv_style_t`. The un-hoisted fallback (per-property
 * calls) is not emitted yet, so the table is always produced — but nothing
 * downstream depends on it being a table, only on `applyStyle(widget, id)`.
 */
function emitStyleFor(ctx: Ctx, element: BabelTypes.Node): void {
  const varName = ctx.widgetOfNode.get(element)
  const classString = ctx.classOfNode.get(element)
  if (!varName || classString === undefined) return

  if (!ctx.hoist) {
    // The reference path: the class string goes to the runtime, which resolves
    // it and applies the properties one by one. Slower and larger, but the same
    // program — and it needs no C file at all.
    ctx.lines.push(`  applyStyleName(${varName}, ${JSON.stringify(classString)})`)
    return
  }

  const id = ctx.styles.register(classString, element, {
    warn: (node, message) => warn(ctx, node, message),
  })
  if (id === null) return
  ctx.lines.push(`  applyStyleId(${varName}, ${id})`)
}

/**
 * Keep a closure handle reachable from a GC root.
 *
 * The C side stores the handle in a static slot, which the collector cannot
 * scan. Assigning it to a module-level `let` puts it in `ff$gcRoots`,
 * which FireflyTS emits for exactly this purpose. Returns the slot name so the
 * caller can assign to it.
 */
function keepAlive(ctx: Ctx, expr: string): string {
  const slot = `__rasen_root_${ctx.gcRoots.length}`
  ctx.gcRoots.push(slot)
  ctx.lines.push(`  ${slot} = ${expr}`)
  return slot
}

/**
 * Emit one factory call and its subtree, returning the variable holding it.
 *
 * The input is already in factory-call form: `eliminateJsx` ran first and
 * turned `<div class="p-4"><label>Hi</label></div>` into
 * `div({ class: 'p-4', children: [label({ children: 'Hi' })] })`. So this reads
 * a `CallExpression` whose callee is a factory name and whose single argument
 * is a props object.
 */
/**
 * Emit a host component whose children are not widgets.
 *
 * The call is kept as written — `canvas({ width, height, children: [...] })` —
 * and the result is the widget handle the component returns. The children are
 * printed as source, not lowered: they are `@rasenjs/canvas-2d` components, and
 * the canvas host mounts them under its own render root.
 *
 * The handle is a module-level `let` for the same reason every other widget is:
 * FireflyTS boxes a function-local into a closure cell and reads it back through
 * a stack slot that collides with the next call's arguments.
 */
function emitPassthrough(
  ctx: Ctx,
  node: BabelTypes.Node,
  tag: string,
  parentVar: string
): string | null {
  if (node.type !== 'CallExpression' || node.arguments.length === 0) {
    error(ctx, node, `<${tag}> takes a props object`)
    return null
  }
  const props = node.arguments[0]
  if (props.type !== 'ObjectExpression') {
    error(ctx, node, `<${tag}> takes a props object`)
    return null
  }

  const varName = `w${ctx.nextId++}`
  ctx.widgetCount++
  ctx.widgets.push(varName)
  ctx.widgetOfNode.set(node, varName)
  ctx.anyWidgets.add(varName)

  // The component is called with the parent handle appended, so it can mount
  // its widget into the right container. `printExpr` keeps the children as
  // source: they are scene components, not widgets.
  //
  // `children` is passed as a second argument rather than a props field: a
  // props field of array type is checked element-by-element against `ref`, and
  // a component application is typed `any`. A positional argument has no such
  // check.
  //
  // `canvas` gets its props as *positional* arguments rather than an object.
  // An interface the compiler has not registered falls to the dictionary track
  // at the object literal while the host still reads fixed offsets, and the
  // two disagreed by one slot — the key hook was initialised from the word
  // after the props object.
  if (tag === 'canvas') {
    ctx.canvasHost = true
    const byKey: Record<string, string> = {}
    let childrenArg = ''
    for (const p of props.properties) {
      if (p.type !== 'ObjectProperty') continue
      const key =
        p.key.type === 'Identifier'
          ? p.key.name
          : p.key.type === 'StringLiteral'
            ? p.key.value
            : null
      if (key === 'children') {
        collectCanvasImports(ctx, p.value)
        childrenArg = printExpr(ctx, p.value)
        continue
      }
      if (key) byKey[key] = printExpr(ctx, p.value)
    }
    const children = childrenArg === '' ? '[]' : childrenArg
    // Positional, not a props object: an interface the compiler has not
    // registered falls to the dictionary track at the object literal while the
    // host reads fixed offsets, and the two disagree by one slot.
    //
    // No input props. The board has buttons, not a pointer, so input is a
    // global subscription (`onButton`) rather than something every canvas
    // restates.
    ctx.lines.push(
      `  ${varName} = ${tag}(${byKey['width'] ?? '0'}, ${byKey['height'] ?? '0'}, ` +
        `${children})(${parentVar})`
    )
    return varName
  }
  const args: string[] = []
  let childrenArg = ''
  for (const p of props.properties) {
    if (p.type !== 'ObjectProperty') continue
    const key =
      p.key.type === 'Identifier'
        ? p.key.name
        : p.key.type === 'StringLiteral'
          ? p.key.value
          : null
    if (!key) continue
    if (key === 'children') {
      childrenArg = printExpr(ctx, p.value)
      continue
    }
    args.push(`${key}: ${printExpr(ctx, p.value)}`)
  }

  const children = childrenArg === '' ? '[]' : childrenArg
  ctx.lines.push(`  ${varName} = ${tag}({ ${args.join(', ')} }, ${children})(${parentVar})`)
  return varName
}

function emitElement(
  ctx: Ctx,
  node: BabelTypes.Node,
  parentVar: string
): string | null {
  if (node.type !== 'CallExpression') {
    error(ctx, node, 'expected an element factory call')
    return null
  }
  if (node.callee.type !== 'Identifier') {
    error(ctx, node, 'only plain factory names are supported')
    return null
  }
  const tag = node.callee.name

  // A passthrough element is a host component, not a widget: it is called with
  // its children untouched, and it returns the widget it created. The subtree
  // is a scene tree the host owns, so nothing here may lower it.
  if (PASSTHROUGH.has(tag)) {
    return emitPassthrough(ctx, node, tag, parentVar)
  }

  const create = CREATE_FN[tag]
  if (!create) {
    error(ctx, node, `unknown tag <${tag}>`)
    return null
  }

  const props = node.arguments[0]
  if (!props || props.type !== 'ObjectExpression') {
    error(ctx, node, `${tag}() takes a props object`)
    return null
  }

  const varName = `w${ctx.nextId++}`
  ctx.widgetCount++
  // Module-level, not `const`: FireflyTS boxes a function-local into a closure
  // cell and reads it back through a stack slot that collides with the next
  // call's argument slots, so the handle arrives as garbage.
  ctx.widgets.push(varName)
  ctx.widgetOfNode.set(node, varName)
  ctx.lines.push(`  ${varName} = ${create}(${parentVar})`)
  // Focus order is tree order, which is the order the user expects to tab
  // through. Emitted at creation so it cannot drift from the widget list.
  if (FOCUSABLE.has(tag)) ctx.lines.push(`  focusAdd(${varName})`)

  const prop = (name: string): BabelTypes.ObjectProperty | null => {
    for (const p of props.properties) {
      if (p.type !== 'ObjectProperty') continue
      if (p.key.type === 'Identifier' && p.key.name === name) return p
      if (p.key.type === 'StringLiteral' && p.key.value === name) return p
    }
    return null
  }

  // ── styles ───────────────────────────────────────────────────────────
  const classProp = prop('class') ?? prop('className')
  if (classProp) {
    const cls = staticString(classProp.value)
    if (cls === null) {
      error(ctx, classProp, 'class must be a string literal')
    } else {
      // Recorded, not emitted: the style is the host's static hoist, so the
      // hoister walks the tree and emits it. Emitting here as well would apply
      // the same table twice.
      ctx.classOfNode.set(node, cls)
    }
  }

  // ── text children ────────────────────────────────────────────────────
  if (TEXT_FACTORIES.has(tag)) {
    const childrenProp = prop('children')
    if (childrenProp) emitTextBinding(ctx, node, childrenProp.value)
    // The style is independent of the text, so it is emitted either way.
    emitStyleFor(ctx, node)
    return varName
  }

  // A non-text element still needs its style hoisted, and it has no binding.
  emitStyleFor(ctx, node)

  // ── value for range widgets ──────────────────────────────────────────
  const valueProp = prop('value')
  const range = RANGE_BINDING[tag]
  if (valueProp && range) {
    const sig = signalName(ctx, valueProp.value)
    if (sig) {
      ctx.lines.push(`  ${range.bind}(${varName}, ${sig})`)
    } else {
      ctx.lines.push(`  ${range.set}(${varName}, ${printExpr(ctx, valueProp.value)})`)
    }
  }

  // ── visibility ───────────────────────────────────────────────────────
  // `show={page === 0}` is how a paged UI works on a screen too small to
  // scroll: every page is built once and the inactive ones are hidden, which
  // takes them out of layout. Only the `cell === constant` shape is hoisted;
  // anything else would need a closure per page.
  const showProp = prop('show')
  if (showProp) {
    const cond = showProp.value
    if (
      cond.type === 'BinaryExpression' &&
      (cond.operator === '===' || cond.operator === '==') &&
      cond.left.type === 'MemberExpression' &&
      cond.right.type === 'NumericLiteral'
    ) {
      const cell = memberOfValue(cond.left)
      if (cell && ctx.signalNames.has(cell)) {
        ctx.visibility.push(`  bindHidden(${varName}, ${cell}, ${cond.right.value})`)
      } else {
        error(ctx, showProp, 'show must compare a cell with a number')
      }
    } else {
      error(ctx, showProp, 'show must be `cell === number`')
    }
  }

  // ── events ───────────────────────────────────────────────────────────
  // A handler is a closure, so it goes through the closure entry point: the C
  // side keeps the handle and dispatches through `ff$callA`.
  const clickProp = prop('onClick')
  if (clickProp) {
    const handler = `handler_${ctx.nextId++}`
    ctx.lines.push(`  const ${handler} = ${printExpr(ctx, clickProp.value)}`)
    keepAlive(ctx, handler)
    ctx.lines.push(`  bindClick(${varName}, ${handler})`)
  }
  const changeProp = prop('onChange')
  if (changeProp) {
    const handler = `handler_${ctx.nextId++}`
    ctx.lines.push(`  const ${handler} = ${printExpr(ctx, changeProp.value)}`)
    keepAlive(ctx, handler)
    ctx.lines.push(`  bindChange(${varName}, ${handler})`)
  }

  // ── element children ─────────────────────────────────────────────────
  const childrenProp = prop('children')
  if (childrenProp) {
    const value = childrenProp.value
    if (value.type === 'ArrayExpression') {
      for (const child of value.elements) {
        if (!child) continue
        emitElement(ctx, child, varName)
      }
    } else if (value.type === 'CallExpression') {
      emitElement(ctx, value, varName)
    } else {
      error(
        ctx,
        value,
        `${tag}() children must be element calls — wrap text in label({ children: … })`
      )
    }
  }

  return varName
}

/** The element call a component returns, or null when it is not a component. */
function componentBody(
  fn: BabelTypes.Node,
  localNames: Set<string> = new Set()
): BabelTypes.Node | null {
  // `com(() => …)` only adds an effect scope, which the AOT runtime already
  // owns, so it unwraps to its argument.
  if (
    fn.type === 'CallExpression' &&
    fn.callee.type === 'Identifier' &&
    fn.callee.name === 'com' &&
    fn.arguments.length > 0
  ) {
    return componentBody(fn.arguments[0] as BabelTypes.Node, localNames)
  }
  let ret: BabelTypes.Node | null = null
  if (fn.type === 'ArrowFunctionExpression') {
    if (fn.body.type === 'BlockStatement') {
      const r = fn.body.body.find((s) => s.type === 'ReturnStatement')
      ret = r && r.type === 'ReturnStatement' ? (r.argument ?? null) : null
    } else {
      ret = fn.body
    }
  } else if (fn.type === 'FunctionDeclaration' || fn.type === 'FunctionExpression') {
    const r = fn.body.body.find((s) => s.type === 'ReturnStatement')
    ret = r && r.type === 'ReturnStatement' ? (r.argument ?? null) : null
  }
  if (ret === null) return null
  // A component returns a *scene*, not a value. Without this check every
  // top-level helper that happened to return a call — `rungX(i) { return
  // projX(…) }` — was registered as a component, and the lowering then tried
  // to emit `projX` as an element factory: "unknown tag <projX>".
  if (ret.type === 'JSXElement' || ret.type === 'JSXFragment') return ret
  if (ret.type === 'CallExpression' && ret.callee.type === 'Identifier') {
    const name = ret.callee.name
    if (CREATE_FN[name] !== undefined || PASSTHROUGH.has(name)) return ret
    // An unknown factory — `<blink />` compiles to `blink({})` — is still a
    // component: reporting it is the point. A call to a function this module
    // defines is a helper returning a value, and treating it as a component
    // made the lowering try to emit its callee as an element factory.
    if (!localNames.has(name)) return ret
  }
  return null
}

/** `const count = ref(0)` declarations inside a component. */
function collectRefs(fn: BabelTypes.Node): { name: string; initial: number }[] {
  const out: { name: string; initial: number }[] = []
  if (
    fn.type === 'CallExpression' &&
    fn.callee.type === 'Identifier' &&
    fn.callee.name === 'com' &&
    fn.arguments.length > 0
  ) {
    return collectRefs(fn.arguments[0] as BabelTypes.Node)
  }
  const body =
    fn.type === 'ArrowFunctionExpression' || fn.type === 'FunctionExpression'
      ? fn.body
      : fn.type === 'FunctionDeclaration'
        ? fn.body
        : null
  if (!body || body.type !== 'BlockStatement') return out
  for (const stmt of body.body) {
    if (stmt.type !== 'VariableDeclaration') continue
    for (const d of stmt.declarations) {
      if (d.id.type !== 'Identifier' || !d.init) continue
      if (d.init.type !== 'CallExpression') continue
      if (d.init.callee.type !== 'Identifier' || d.init.callee.name !== 'ref') continue
      const arg = d.init.arguments[0]
      const initial = arg && arg.type === 'NumericLiteral' ? arg.value : 0
      out.push({ name: d.id.name, initial })
    }
  }
  return out
}

/**
 * Single-expression helpers declared inside a component.
 *
 * `const checksum = () => crc16(count.value, 4)` is a pure function of a
 * signal, so it can be substituted at the call site. A block-bodied helper is
 * not foldable and is left out, so a call to it reports the construct instead
 * of silently producing nothing.
 */
function collectHelpers(fn: BabelTypes.Node): Map<string, BabelTypes.Node> {
  const out = new Map<string, BabelTypes.Node>()
  if (
    fn.type === 'CallExpression' &&
    fn.callee.type === 'Identifier' &&
    fn.callee.name === 'com' &&
    fn.arguments.length > 0
  ) {
    return collectHelpers(fn.arguments[0] as BabelTypes.Node)
  }
  const body =
    fn.type === 'ArrowFunctionExpression' || fn.type === 'FunctionExpression'
      ? fn.body
      : fn.type === 'FunctionDeclaration'
        ? fn.body
        : null
  if (!body || body.type !== 'BlockStatement') return out
  for (const stmt of body.body) {
    if (stmt.type !== 'VariableDeclaration') continue
    for (const d of stmt.declarations) {
      if (d.id.type !== 'Identifier' || !d.init) continue
      if (d.init.type !== 'ArrowFunctionExpression') continue
      // A block body is kept: `inlineHelpers` folds the foldable ones
      // (`const a = …; return expr`) and leaves the rest alone, so filtering
      // here would hide a helper the analysis could have seen through.
      out.set(d.id.name, d.init)
    }
  }
  return out
}

/** The statements of a component's body, unwrapping `com(() => …)`. */
function componentStatements(fn: BabelTypes.Node): BabelTypes.Statement[] {
  if (
    fn.type === 'CallExpression' &&
    fn.callee.type === 'Identifier' &&
    fn.callee.name === 'com' &&
    fn.arguments.length > 0
  ) {
    return componentStatements(fn.arguments[0] as BabelTypes.Node)
  }
  const body =
    fn.type === 'ArrowFunctionExpression' || fn.type === 'FunctionExpression'
      ? fn.body
      : fn.type === 'FunctionDeclaration'
        ? fn.body
        : null
  if (!body || body.type !== 'BlockStatement') return []
  return body.body as BabelTypes.Statement[]
}

/**
 * Drop comments from a cloned node.
 *
 * Babel attaches a leading comment to the statement *and* to its first child,
 * so generating a clone prints it twice. The hoisted copy is a translation of
 * the original, not a second copy of its documentation.
 */
function stripComments(n: BabelTypes.Node): void {
  const walk = (node: BabelTypes.Node): void => {
    const rec = node as unknown as Record<string, unknown>
    delete rec.leadingComments
    delete rec.trailingComments
    delete rec.innerComments
    for (const key of Object.keys(rec)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'type') continue
      const value = rec[key]
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item && typeof item === 'object' && 'type' in item) walk(item as BabelTypes.Node)
        }
      } else if (value && typeof value === 'object' && 'type' in value) {
        walk(value as BabelTypes.Node)
      }
    }
  }
  walk(n)
}

/** Is this declarator a `ref(...)` binding, which becomes a signal? */
function isRefDeclarator(d: BabelTypes.VariableDeclarator): boolean {
  if (d.id.type !== 'Identifier' || !d.init) return false
  if (d.init.type !== 'CallExpression') return false
  return d.init.callee.type === 'Identifier' && d.init.callee.name === 'ref'
}

/**
 * Hoist a component's local declarations to module level.
 *
 * Only `ref()` bindings stay behind: they become signals, which the builder
 * assigns. Everything else — helper functions, constants, the frame and key
 * callbacks — is emitted as a module-level declaration with its signal reads
 * rewritten, because the component body itself is discarded.
 */
function hoistLocals(ctx: Ctx, fn: BabelTypes.Node): string {
  const out: string[] = []
  for (const stmt of componentStatements(fn)) {
    if (stmt.type === 'FunctionDeclaration' && stmt.id) {
      const clone = JSON.parse(JSON.stringify(stmt)) as BabelTypes.Node
      stripComments(clone)
      rewriteChildren(ctx, clone)
      out.push(generate(clone).code)
      continue
    }
    if (stmt.type !== 'VariableDeclaration') continue
    const clone = JSON.parse(JSON.stringify(stmt)) as BabelTypes.VariableDeclaration
    clone.declarations = clone.declarations.filter((d) => !isRefDeclarator(d))
    if (clone.declarations.length === 0) continue
    stripComments(clone)
    rewriteChildren(ctx, clone)
    out.push(generate(clone).code)
  }
  return out.join('\n')
}

/** Does this top-level statement declare `name`? */
function declaresName(stmt: BabelTypes.Statement, name: string): boolean {
  if (stmt.type === 'ExportNamedDeclaration') {
    return stmt.declaration ? declaresName(stmt.declaration, name) : false
  }
  if (stmt.type === 'FunctionDeclaration') return stmt.id?.name === name
  if (stmt.type === 'VariableDeclaration') {
    return stmt.declarations.some(
      (d) => d.id.type === 'Identifier' && d.id.name === name
    )
  }
  return false
}

/** Is `name` referenced anywhere in the module? */
function identifierUsed(ast: BabelTypes.File, name: string): boolean {
  let used = false
  const walk = (n: unknown): void => {
    if (used || !n || typeof n !== 'object') return
    if (Array.isArray(n)) {
      for (const item of n) walk(item)
      return
    }
    const node = n as Record<string, unknown>
    if (node.type === 'Identifier' && node.name === name) {
      used = true
      return
    }
    // A property name is not a reference to a binding: `sc.run(...)` must not
    // keep `import { run }` alive, or the device build resolves a package that
    // has no business there. Computed access (`sc[name]`) is a real reference.
    const isMember = node.type === 'MemberExpression'
    // A type member's key is not a value reference either: `interface Runner {
    // run: () => void }` must not keep `import { run }` alive.
    const isProp =
      node.type === 'ObjectProperty' ||
      node.type === 'ObjectMethod' ||
      node.type === 'ClassProperty' ||
      node.type === 'ClassMethod' ||
      node.type === 'TSPropertySignature' ||
      node.type === 'TSMethodSignature'
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue
      if (key === 'property' && isMember && node.computed !== true) continue
      if (key === 'key' && isProp && node.computed !== true) continue
      walk(node[key])
    }
  }
  // Skip import declarations: the specifier itself is an Identifier, and
  // counting it would make every import look used.
  for (const stmt of ast.program.body) {
    if (stmt.type === 'ImportDeclaration') continue
    walk(stmt)
  }
  return used
}

/** Every function name called in `node`, collected structurally. */
function collectCallees(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) collectCallees(item, out)
    return
  }
  const n = node as Record<string, unknown>
  if (n.type === 'CallExpression') {
    const callee = n.callee as Record<string, unknown> | undefined
    if (callee && callee.type === 'Identifier' && typeof callee.name === 'string') {
      out.add(callee.name)
    }
  }
  for (const key of Object.keys(n)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue
    collectCallees(n[key], out)
  }
}

/**
 * Declarations for the C functions the lowering emits.
 *
 * These mirror `native/aot/lvgl.d.ts`, which is the file a hand-written `.tsx`
 * imports. The lowering cannot rely on that import — a JSX-only source never
 * mentions `lv_obj_create` — so it injects the declarations it needs.
 */
/**
 * LVGL and Rasen C functions the output calls directly.
 *
 * These stay `declare function` because they are the FFI surface: the binding
 * API lives in `./runtime`, but widget creation and the signal mechanism are
 * plain C calls. FireflyTS turns each declaration into an external symbol
 * reference, which is what "the C handling lives in Firefly" means — Rasen never
 * writes C for these.
 */
const EXTERN_SIGNATURES: Record<string, string> = {
  rasen_screen: 'declare function rasen_screen(): number;',
  lv_obj_create: 'declare function lv_obj_create(parent: number): number;',
  lv_label_create: 'declare function lv_label_create(parent: number): number;',
  lv_button_create: 'declare function lv_button_create(parent: number): number;',
  lv_bar_create: 'declare function lv_bar_create(parent: number): number;',
  lv_switch_create: 'declare function lv_switch_create(parent: number): number;',
  lv_slider_create: 'declare function lv_slider_create(parent: number): number;',
  lv_arc_create: 'declare function lv_arc_create(parent: number): number;',
  lv_spinner_create:
    'declare function lv_spinner_create(parent: number, time: number, arc: number): number;',
}

/**
 * Names the output imports from `./runtime`.
 *
 * This is the binding API, and it is the same shape the DOM exposes: `bindText`,
 * `onClick`, `applyStyle`. Keeping it in a real TypeScript module rather than
 * inlining `declare function` means the policy (when to observe, how to format)
 * is readable and testable, and only the mechanism is C.
 */
const RUNTIME_NAMES = new Set([
  'signal',
  'get',
  'set',
  'bindText',
  'bindInt',
  'setText',
  'bindBarValue',
  'bindSliderValue',
  'bindArcValue',
  'setBarValue',
  'setSliderValue',
  'setArcValue',
  'bindClick',
  'bindChange',
  'bindHidden',
  'applyStyleId',
  'focusAdd',
  'applyStyleName',
])

/** The module the runtime is imported from, relative to the generated file. */
const RUNTIME_SPECIFIER = './rasen_lvgl'

/**
 * Lower a `.tsx` module to plain TypeScript.
 *
 * The output keeps every non-JSX statement as-is: imports, `declare function`,
 * logic functions, `ref()` calls. Only the component bodies change.
 */
export function lowerToTs(source: string, options: LowerOptions = {}): LowerResult {
  const filename = options.filename ?? 'app.tsx'
  const ctx: Ctx = {
    diagnostics: [],
    nextId: 0,
    widgetCount: 0,
    lines: [],
    signalNames: new Set(),
    widgetOfNode: new Map(),
    classOfNode: new Map(),
    styles: new StyleRegistry(),
    hoist: options.hoist ?? true,
    filename: '',
    helpers: new Map(),
    canvasImports: new Set(),
    canvasHost: false,
    gcRoots: [],
    widgets: [],
    closures: [],
    visibility: [],
    anyWidgets: new Set(),
  }

  // ── Pass 0: JSX → factory calls ──────────────────────────────────────
  // `@rasenjs/compiler` owns this. `staticChildren` drops the
  // `[…].flat(Infinity).filter(…)` wrapper: an AOT backend has already
  // resolved every child's shape, and `flat`/`filter` are array methods a
  // bare-metal target has no runtime for.
  const eliminated = eliminateJsx(source, filename, { staticChildren: true })
  if (eliminated === null) {
    return {
      code: null,
      diagnostics: [{ severity: 'error', message: 'no JSX found — nothing to lower' }],
      components: [],
      widgetCount: 0,
      stylesC: null,
    }
  }

  let ast: BabelTypes.File
  try {
    ast = parse(eliminated, {
      sourceType: 'module',
      plugins: ['typescript', 'jsx'],
      errorRecovery: false,
    })
  } catch (e) {
    return {
      code: null,
      diagnostics: [{ severity: 'error', message: `parse error: ${(e as Error).message}` }],
      components: [],
      widgetCount: 0,
      stylesC: null,
    }
  }

  // ── Pass 1: find components ──────────────────────────────────────────
  const components: string[] = []
  const componentFns = new Map<string, BabelTypes.Node>()
  /** Every name this module declares, so a helper is not mistaken for a tag. */
  const localNames = new Set<string>()
  for (const stmt of ast.program.body) {
    const decl =
      stmt.type === 'ExportNamedDeclaration' && stmt.declaration ? stmt.declaration : stmt
    if (decl.type === 'FunctionDeclaration' && decl.id) localNames.add(decl.id.name)
    if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations) {
        if (d.id.type === 'Identifier') localNames.add(d.id.name)
      }
    }
  }
  for (const stmt of ast.program.body) {
    const decl =
      stmt.type === 'ExportNamedDeclaration' && stmt.declaration ? stmt.declaration : stmt
    if (decl.type === 'FunctionDeclaration' && decl.id) {
      if (componentBody(decl, localNames)) componentFns.set(decl.id.name, decl)
      continue
    }
    if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations) {
        if (d.id.type !== 'Identifier' || !d.init) continue
        if (componentBody(d.init, localNames)) componentFns.set(d.id.name, d.init)
      }
    }
  }

  // ── Pass 1b: module-level state ──────────────────────────────────────
  //
  // A component's body is replaced by its builder, so the only place a symbol
  // the platform resolves can live is module scope: `onInput` is reached by the
  // board's driver through a weak reference, and a function declared inside
  // `com` is not that symbol. Its state has to be there with it, so `ref()` at
  // module level means what it means inside a component.
  const moduleSignals: { name: string; initial: number }[] = []
  {
    const kept: BabelTypes.Statement[] = []
    for (const stmt of ast.program.body) {
      const decl =
        stmt.type === 'ExportNamedDeclaration' && stmt.declaration ? stmt.declaration : stmt
      if (decl.type !== 'VariableDeclaration') {
        kept.push(stmt)
        continue
      }
      const live: BabelTypes.VariableDeclarator[] = []
      for (const d of decl.declarations) {
        if (!isRefDeclarator(d) || d.id.type !== 'Identifier') {
          live.push(d)
          continue
        }
        const arg = (d.init as BabelTypes.CallExpression).arguments[0]
        moduleSignals.push({
          name: d.id.name,
          initial: arg && arg.type === 'NumericLiteral' ? arg.value : 0,
        })
      }
      decl.declarations = live
      // An `export const x = ref(0)` loses its whole declaration; `export {}` is
      // a syntax error, so the statement goes rather than being left empty.
      if (live.length > 0) kept.push(stmt)
    }
    ast.program.body = kept

    if (moduleSignals.length > 0) {
      ctx.signalNames = new Set(moduleSignals.map((s) => s.name))
      // Pass 1 keys on "has a body", which a plain function matches too; only a
      // component whose root is a factory call is replaced by pass 2.
      const componentNames = [...componentFns.entries()]
        .filter(([, fn]) => componentBody(fn)?.type === 'CallExpression')
        .map(([n]) => n)
      for (const stmt of ast.program.body) {
        if (stmt.type === 'ImportDeclaration') continue
        // A component declaration is rewritten by pass 2, with its own signals
        // in scope; walking it here would look for the wrong names.
        if (componentNames.some((n) => declaresName(stmt, n))) continue
        rewriteChildren(ctx, stmt)
      }
    }
  }

  // ── Pass 2: rewrite each component into a builder function ───────────
  for (const [name, fn] of componentFns) {
    const body = componentBody(fn)
    if (!body || body.type !== 'CallExpression') continue
    const factory = body.callee
    if (factory.type !== 'Identifier') continue
    if (!CREATE_FN[factory.name]) {
      // A component whose root is not a known tag is a mistake, not a
      // component to skip: leaving it alone would emit `blink({})` for
      // FireflyTS to reject with "undefined function 'blink'", which says
      // nothing about the tag being wrong.
      error(ctx, body, `unknown tag <${factory.name}>`)
      continue
    }

    components.push(name)
    ctx.lines = []
    ctx.nextId = 0
    ctx.gcRoots = []
    ctx.widgets = []
    ctx.widgetOfNode = new Map()
    ctx.classOfNode = new Map()
    ctx.closures = []
    ctx.visibility = []

    // A module-level signal is a signal to the props as well: the scene reads
    // `gapY.value` the same way whether `gapY` was declared above the component
    // or inside it. Only the declaration and the create call differ — the module
    // ones are already declared and are created once, in `main`.
    const ownSignals = collectRefs(fn)
    const signals = [...moduleSignals, ...ownSignals]
    ctx.signalNames = new Set(signals.map((s) => s.name))
    ctx.helpers = collectHelpers(fn)
    // Signals are module-level, not function-local.
    //
    // FireflyTS boxes every local of an arrow function into a closure cell and
    // reads it back through a stack slot. That slot collides with the argument
    // slots of the call that consumes the value, so `bindInt(w,
    // count, fmt)` receives whatever the previous call left behind — a
    // pointer-shaped value that faults on first write. A module-level binding
    // is a plain global and is read directly.
    for (const s of ownSignals) {
      ctx.lines.push(`  ${s.name} = signal(${s.initial})`)
    }

    const rootVar = emitElement(ctx, body, 'root')
    if (!rootVar) continue
    // Statements the component body runs at mount.
    //
    // The body is replaced by the emitted builder, so a bare call — starting a
    // frame loop, registering a listener — would vanish. They are emitted after
    // the tree is built, so a callback they register sees a mounted canvas.
    for (const stmt of componentStatements(fn)) {
      if (stmt.type !== 'ExpressionStatement') continue
      const clone = JSON.parse(JSON.stringify(stmt)) as BabelTypes.Node
      stripComments(clone)
      rewriteChildren(ctx, clone)
      ctx.lines.push(`  ${generate(clone).code}`)
    }
    // Visibility last: every widget exists by now, so hiding a page prunes the
    // focus ring once instead of racing the widgets that are still being built.
    ctx.lines.push(...ctx.visibility)

    // Closure handles live in C static slots, which the collector cannot scan.
    // A module-level binding per handle puts them in `ff$gcRoots`, which
    // FireflyTS emits for exactly this purpose.
    //
    // Deliberately not `export`: an exported global keeps its source name as a
    // C symbol, so a signal called `len` collides with `len` in the runtime's
    // `str.c` and the firmware fails to link. `ff$gcRoots` covers every global
    // of a reference type whether it is exported or not, so the export bought
    // nothing and cost the whole namespace.
    // Signals are `number`: an `any` binding goes through FireflyTS's dynamic
    // boxing, which spins in `ff$dynBoxI32` on this target.
    //
    // A signal handle points at a GC-managed object, so it must be reachable
    // from a root or the collector frees it and the observer list dangles —
    // the first button press then faults inside `observer_notify`. FireflyTS
    // only emits `number` globals into `ff$gcRoots` when they are `ref`-typed,
    // which `number` is not, so the runtime keeps its own root table and
    // `rasen_signal_new` registers each handle there.
    const signalDecls = ownSignals.map((s) => `let ${s.name}: number = 0`).join('\n')
    const widgetDecls = ctx.widgets
      .map((w) => `let ${w}: ${ctx.anyWidgets.has(w) ? 'any' : 'number'} = 0`)
      .join('\n')
    // `any`: a closure is a `ref`, and a `number` binding rejects the
    // assignment. The handle is only ever assigned and passed to C, never used
    // in arithmetic, so the dynamic boxing path is not reached.
    const closureDecls = ctx.closures.map((c) => `let ${c}: any = 0`).join('\n')
    const roots = ctx.gcRoots.map((slot) => `let ${slot}: any = 0`).join('\n')
    // Local declarations are hoisted to module level.
    //
    // The component body is replaced by the emitted builder, so anything
    // declared inside it other than a `ref()` would vanish — `onFrame={tick}`
    // then reaches FireflyTS as an undefined identifier. Signals are already
    // module-level globals, so a hoisted function reads them through the same
    // `get()` the JSX does.
    const hoisted = hoistLocals(ctx, fn)
    // Joined rather than interpolated: hoisted code can contain backticks (a
    // template literal in a helper), which would end the template.
    const source = [
      signalDecls,
      widgetDecls,
      closureDecls,
      roots,
      hoisted,
      `export function ${name}(root: number): any {\n${ctx.lines.join('\n')}\n}`,
    ].join('\n')
    const replacement = parse(source, {
      sourceType: 'module',
      plugins: ['typescript'],
    }).program.body

    const idx = ast.program.body.findIndex((stmt) => declaresName(stmt, name))
    if (idx >= 0) {
      ast.program.body.splice(idx, 1, ...(replacement as BabelTypes.Statement[]))
    }
  }

  // Module signals are declared once, above the code that reads them. A
  // component declares its own inside its builder, which runs at mount; these
  // are read by entry points that exist before the first frame, so they are
  // hoisted to the top of the module instead.
  if (moduleSignals.length > 0) {
    const decls = moduleSignals.map((s) => `let ${s.name}: number = 0`).join('\n')
    const nodes = parse(decls, { sourceType: 'module', plugins: ['typescript'] })
      .program.body as BabelTypes.Statement[]
    const at = ast.program.body.reduce(
      (acc, stmt, i) => (stmt.type === 'ImportDeclaration' ? i + 1 : acc),
      0
    )
    ast.program.body.splice(at, 0, ...nodes)
  }

  // ── Pass 3: `run(App)` → exported `main` ─────────────────────────────
  // FireflyTS requires an exported `main` taking no parameters, and rejects a
  // bare top-level call. The C side owns the screen, so `main` asks for it.
  ast.program.body = ast.program.body.map((stmt) => {
    if (stmt.type !== 'ExpressionStatement') return stmt
    const e = stmt.expression
    if (e.type !== 'CallExpression') return stmt
    if (e.callee.type !== 'Identifier' || e.callee.name !== 'run') return stmt
    const arg = e.arguments[0]
    if (!arg || arg.type !== 'Identifier') return stmt
    // A module signal is a C-side handle: the slot is declared above, and the
    // cell is created here, before anything can write it.
    const inits = moduleSignals.map((s) => `${s.name} = signal(${s.initial});`).join(' ')
    const body = inits === '' ? `${arg.name}(rasen_screen())` : `${inits} ${arg.name}(rasen_screen())`
    return parse(`export function main(): void { ${body} }`, {
      sourceType: 'module',
      plugins: ['typescript'],
    }).program.body[0] as BabelTypes.Statement
  })

  // ── Pass 4: declare the externs the output calls ─────────────────────
  const declared = new Set<string>()
  for (const stmt of ast.program.body) {
    if (stmt.type === 'TSDeclareFunction' && stmt.id) declared.add(stmt.id.name)
    if (stmt.type === 'FunctionDeclaration' && stmt.id) declared.add(stmt.id.name)
  }
  const needed = new Set<string>()
  for (const stmt of ast.program.body) {
    if (stmt.type === 'ImportDeclaration') continue
    collectCallees(stmt, needed)
  }
  // Split what is called into two groups: the binding API, which is imported
  // from the runtime module, and the C mechanism, which is declared as FFI.
  const used = [...needed].filter((n) => !declared.has(n))
  const runtimeUsed = used.filter((n) => RUNTIME_NAMES.has(n))
  const externUsed = used.filter((n) => EXTERN_SIGNATURES[n])

  const inserted: BabelTypes.Statement[] = []
  if (runtimeUsed.length > 0) {
    inserted.push(
      parse(
        `import { ${runtimeUsed.join(', ')} } from '${RUNTIME_SPECIFIER}';`,
        { sourceType: 'module', plugins: ['typescript'] }
      ).program.body[0] as BabelTypes.Statement
    )
  }
  for (const n of externUsed) {
    inserted.push(
      parse(EXTERN_SIGNATURES[n], {
        sourceType: 'module',
        plugins: ['typescript'],
      }).program.body[0] as BabelTypes.Statement
    )
  }
  if (inserted.length > 0) {
    let at = 0
    for (let i = 0; i < ast.program.body.length; i++) {
      if (ast.program.body[i].type === 'ImportDeclaration') at = i + 1
    }
    ast.program.body.splice(at, 0, ...inserted)
  }

  // ── Pass 4b: point the host surface at the staged module ─────────────
  // The app writes `import { requestFrame } from '@rasenjs/lvgl/host'`, which
  // is what a reader expects and what the editor can resolve. The generated
  // file links against the copies the build stages beside it, so the specifier
  // moves to `./canvas-host`.
  ast.program.body = ast.program.body.map((stmt) => {
    if (stmt.type !== 'ImportDeclaration') return stmt
    const staged = STAGED_MODULES[stmt.source.value]
    if (staged === undefined) return stmt
    const names = stmt.specifiers
      .map((sp) => {
        if (sp.type !== 'ImportSpecifier') return sp.local.name
        const imported = sp.imported.type === 'Identifier' ? sp.imported.name : sp.imported.value
        return imported === sp.local.name ? imported : `${imported} as ${sp.local.name}`
      })
      .join(', ')
    return parse(`import { ${names} } from '${staged}';`, {
      sourceType: 'module',
      plugins: ['typescript'],
    }).program.body[0] as BabelTypes.Statement
  })

  // ── Pass 4c: import the canvas surface the output calls ──────────────
  // The `<canvas>` subtree is passed through, so its factory calls stay in the
  // output and need a binding. The author writes `<rect>` with no import, so
  // the imports are emitted here — and skipped when the module already binds
  // the name, which keeps a hand-written import working untouched.
  const canvasDecls: BabelTypes.Statement[] = []
  if (ctx.canvasHost || ctx.canvasImports.size > 0) {
    const bound = new Set<string>()
    for (const stmt of ast.program.body) {
      if (stmt.type === 'ImportDeclaration') {
        for (const sp of stmt.specifiers) bound.add(sp.local.name)
      } else if (stmt.type === 'VariableDeclaration') {
        for (const d of stmt.declarations) {
          if (d.id.type === 'Identifier') bound.add(d.id.name)
        }
      } else if (stmt.type === 'FunctionDeclaration' && stmt.id) {
        bound.add(stmt.id.name)
      }
    }
    const wanted: string[] = []
    if (ctx.canvasHost && !bound.has('canvas')) {
      wanted.push(`import { canvas } from '${CANVAS_HOST_MODULE}';`)
    }
    // The frame clock is the host's, so an animation asks it for a frame rather
    // than arming a timer of its own.
    if (identifierUsed(ast, 'requestFrame') && !bound.has('requestFrame')) {
      wanted.push(`import { requestFrame } from '${CANVAS_HOST_MODULE}';`)
    }
    for (const name of ctx.canvasImports) {
      if (bound.has(name)) continue
      wanted.push(`import { ${name} } from '${canvasComponentModule(name)}';`)
    }
    for (const src of wanted) {
      canvasDecls.push(
        parse(src, {
          sourceType: 'module',
          plugins: ['typescript'],
        }).program.body[0] as BabelTypes.Statement
      )
    }
  }
  if (canvasDecls.length > 0) {
    let at = 0
    for (let i = 0; i < ast.program.body.length; i++) {
      if (ast.program.body[i].type === 'ImportDeclaration') at = i + 1
    }
    ast.program.body.splice(at, 0, ...canvasDecls)
  }

  // ── Pass 5: drop imports the lowering made unnecessary ───────────────
  // `ref()` and `run()` are build-time markers: signals become C-side handles
  // and `run(App)` becomes `main`, so those imports have nothing left to refer
  // to. Leaving them in would make FireflyTS try to resolve
  // `@rasenjs/reactive-signals` and `@rasenjs/lvgl` — packages that have no
  // business on the device — and fail.
  //
  // An import is kept when any of its bindings is still referenced, so a
  // module that also exports something the component uses survives.
  ast.program.body = ast.program.body.filter((stmt) => {
    if (stmt.type !== 'ImportDeclaration') return true
    const names = stmt.specifiers
      .filter((sp) => sp.type === 'ImportSpecifier')
      .map((sp) => sp.local.name)
    if (names.length === 0) return true
    return names.some((n) => identifierUsed(ast, n))
  })

  const code = generate(ast, { retainLines: false, jsescOption: { minimal: true } }).code
  const failed = ctx.diagnostics.some((d) => d.severity === 'error')
  return {
    code: failed ? null : code,
    diagnostics: ctx.diagnostics,
    components,
    widgetCount: ctx.widgetCount,
    stylesC: failed ? null : emitStyleTablesC(ctx.styles.all(), filename),
  }
}

