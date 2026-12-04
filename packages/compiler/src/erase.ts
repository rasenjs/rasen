/**
 * @file erase.ts
 * @brief Erasure as an AST → AST rewrite, producing ordinary TypeScript.
 *
 * The pass has one job: replace a reactivity library's syntax with the calls the
 * host's runtime expects. Nothing here emits C, and nothing here builds a plan
 * object — the output is a Babel AST that is already valid TypeScript, so the
 * next stage (FireflyTS, or a bundler, or a test) needs no special knowledge.
 *
 * That shape has a useful consequence: **hoisting becomes optional**. Since the
 * erased output is just code that calls `bindText(w, () => …)`, a host can run
 * the app un-hoisted and it works; hoisting is a later pass that rewrites those
 * calls into cheaper ones. The DOM already works this way — `bindText` is the
 * runtime form, `template()` is the hoisted form.
 *
 * The pass is deliberately name-agnostic: as long as the adapter implements the
 * three recognition rules plus the three rewrites, `@rasenjs/reactive-signals`,
 * `@rasenjs/reactive-vue` and a callable-ref library all work.
 *
 * @see EraseAdapter in `@rasenjs/core`
 */

import type * as BabelTypes from '@babel/types'
import type { CellDecl, EraseAdapter, EraseOptions } from '@rasenjs/core'

// ============================================================================
// Recognition helpers (exported for adapters and for tests)
// ============================================================================

/**
 * Every cell an expression reads, in first-seen order.
 *
 * Structural, not evaluational: `flag ? a.value : b.value` reports all three,
 * because which branch runs is only known at runtime.
 */
export function collectCellDeps(
  node: BabelTypes.Node,
  adapter: EraseAdapter
): string[] {
  const out: string[] = []
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) {
      for (const item of n) walk(item)
      return
    }
    const cell = adapter.read(n as BabelTypes.Node)
    if (cell) {
      if (!out.includes(cell)) out.push(cell)
      return
    }
    for (const key of Object.keys(n as Record<string, unknown>)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue
      walk((n as Record<string, unknown>)[key])
    }
  }
  walk(node)
  return out
}

/** Every cell an expression writes, in first-seen order. */
export function collectCellWrites(
  node: BabelTypes.Node,
  adapter: EraseAdapter
): string[] {
  const out: string[] = []
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object') return
    if (Array.isArray(n)) {
      for (const item of n) walk(item)
      return
    }
    const write = adapter.write(n as BabelTypes.Node)
    if (write) {
      if (!out.includes(write.cell)) out.push(write.cell)
      walk(write.value)
      return
    }
    for (const key of Object.keys(n as Record<string, unknown>)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue
      walk((n as Record<string, unknown>)[key])
    }
  }
  walk(node)
  return out
}

/** The literal text of a node, or null when it is not a constant string. */
export function staticString(node: BabelTypes.Node): string | null {
  if (node.type === 'StringLiteral') return node.value
  if (node.type === 'NumericLiteral') return String(node.value)
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis.map((q) => q.value.cooked ?? '').join('')
  }
  return null
}

/**
 * Split a template literal into a printf-style format and its holes.
 *
 * `` `Count: ${n.value}` `` becomes `{ fmt: 'Count: %d', args: [n.value] }`.
 */
export function templateFormat(node: BabelTypes.TemplateLiteral): {
  fmt: string
  args: BabelTypes.Expression[]
} {
  let fmt = ''
  const args: BabelTypes.Expression[] = []
  for (let i = 0; i < node.quasis.length; i++) {
    fmt += node.quasis[i].value.cooked ?? ''
    const e = node.expressions[i]
    if (!e) continue
    fmt += '%d'
    args.push(e as BabelTypes.Expression)
  }
  return { fmt, args }
}

/**
 * Rebuild a template literal from a text run's parts.
 *
 * `eliminateJsx` emits a text run as an array because that is what a DOM text
 * node accepts. The rebuilder is the inverse, and it is the form every host
 * wants: `["Count: ", n.value]` → `` `Count: ${n.value}` ``.
 */
export function buildTemplateLiteral(parts: BabelTypes.Expression[]): BabelTypes.Node {
  const quasis: BabelTypes.TemplateElement[] = []
  const expressions: BabelTypes.Expression[] = []
  let current = ''
  for (const part of parts) {
    const lit = staticString(part)
    if (lit !== null) {
      current += lit
      continue
    }
    quasis.push(templateElement(current))
    current = ''
    expressions.push(part)
  }
  quasis.push(templateElement(current))
  quasis[quasis.length - 1].tail = true
  return { type: 'TemplateLiteral', quasis, expressions } as BabelTypes.Node
}

function templateElement(text: string): BabelTypes.TemplateElement {
  return {
    type: 'TemplateElement',
    value: { raw: text, cooked: text },
    tail: false,
  } as BabelTypes.TemplateElement
}

// ============================================================================
// Helper inlining
// ============================================================================

/**
 * Substitute calls to local single-expression helpers with their bodies.
 *
 * `checksum()` where `checksum = () => crc16(count.value, 4)` becomes
 * `crc16(count.value, 4)`.
 *
 * This matters before erasure, not after: once `count.value` is `get(count)` the
 * adapter still recognises it, but a host that wants to know the dependency set
 * of a text run needs the real expression and not a call it cannot see into.
 *
 * Only arrow functions with an expression body are inlined — a block body may
 * have side effects or early returns, and folding it would change behaviour.
 * Parameters are bound positionally; a call whose arity does not match is left
 * alone rather than bound wrongly.
 *
 * A helper may be given either as the arrow function or as its body expression,
 * because both spellings are natural at the call site.
 */
export function inlineHelpers(
  node: BabelTypes.Node,
  helpers: ReadonlyMap<string, BabelTypes.Node> | undefined
): BabelTypes.Node {
  if (!helpers || helpers.size === 0) return node
  let current = node
  // A fixed point rather than one pass: `fmt(doubled())` needs two rounds, and
  // a self-referential helper would otherwise loop forever.
  for (let round = 0; round < 8; round++) {
    const next = inlineOnce(current, helpers)
    if (next === current) return current
    current = next
  }
  return current
}

/**
 * The expression body of a helper, or null when it is not foldable.
 *
 * A block body is foldable when it is a straight line of `const` declarations
 * followed by one `return`: that is a pure function of its inputs, and
 * substituting it is the same as calling it. Anything else — a loop, an early
 * return, a side effect — is left alone, because folding it would change
 * behaviour.
 *
 * This matters for the common shape:
 *
 * ```ts
 * const batteryPct = () => {
 *   const soc = battery.value
 *   return (soc + (voltage.value - 3300) / 9) / 2
 * }
 * ```
 *
 * Without folding, the analysis sees an opaque call and records no dependency,
 * so the binding never updates. With it, the two reads are visible.
 */
function helperBody(helper: BabelTypes.Node): BabelTypes.Node | null {
  if (helper.type !== 'ArrowFunctionExpression' && helper.type !== 'FunctionExpression') {
    return helper
  }
  if (helper.body.type !== 'BlockStatement') return helper.body as BabelTypes.Node
  return foldBlock(helper.body)
}

/**
 * Fold `{ const a = …; const b = …; return expr }` into `expr`.
 *
 * Each `const` is substituted into the return expression, in declaration order,
 * so a later binding can refer to an earlier one. Returns null when the block
 * has anything else in it.
 */
function foldBlock(block: BabelTypes.BlockStatement): BabelTypes.Node | null {
  const bindings = new Map<string, BabelTypes.Node>()
  let result: BabelTypes.Node | null = null

  for (const stmt of block.body) {
    if (stmt.type === 'VariableDeclaration' && stmt.kind === 'const') {
      for (const d of stmt.declarations) {
        if (d.id.type !== 'Identifier' || !d.init) return null
        // Substitute earlier bindings so `const b = a + 1` sees the real `a`.
        bindings.set(d.id.name, substitute(d.init as BabelTypes.Node, bindings))
      }
      continue
    }
    if (stmt.type === 'ReturnStatement' && stmt.argument) {
      result = substitute(stmt.argument as BabelTypes.Node, bindings)
      continue
    }
    // Anything else — a loop, an if, an expression statement — is not foldable.
    return null
  }
  return result
}

function inlineOnce(
  node: BabelTypes.Node,
  helpers: ReadonlyMap<string, BabelTypes.Node>
): BabelTypes.Node {
  if (node.type === 'CallExpression' && node.callee.type === 'Identifier') {
    const helper = helpers.get(node.callee.name)
    if (helper) {
      const body = helperBody(helper)
      const params =
        helper.type === 'ArrowFunctionExpression' || helper.type === 'FunctionExpression'
          ? helper.params
          : []
      if (body && params.length === node.arguments.length) {
        const bindings = new Map<string, BabelTypes.Node>()
        params.forEach((p, i) => {
          if (p.type === 'Identifier') {
            bindings.set(p.name, node.arguments[i] as BabelTypes.Node)
          }
        })
        return substitute(body, bindings)
      }
    }
  }
  return mapChildren(node, (child) => inlineOnce(child, helpers))
}

function substitute(
  node: BabelTypes.Node,
  bindings: Map<string, BabelTypes.Node>
): BabelTypes.Node {
  if (node.type === 'Identifier') return bindings.get(node.name) ?? node
  return mapChildren(node, (child) =>
    child.type === 'Identifier' && bindings.has(child.name)
      ? (bindings.get(child.name) as BabelTypes.Node)
      : substitute(child, bindings)
  )
}

/** Rebuild `node` with `fn` applied to each child node. */
export function mapChildren(
  node: BabelTypes.Node,
  fn: (child: BabelTypes.Node) => BabelTypes.Node
): BabelTypes.Node {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(node as unknown as Record<string, unknown>)) {
    const value = (node as unknown as Record<string, unknown>)[key]
    if (key === 'loc' || key === 'start' || key === 'end') {
      out[key] = value
      continue
    }
    if (Array.isArray(value)) {
      out[key] = value.map((item) =>
        item && typeof item === 'object' && 'type' in item
          ? fn(item as BabelTypes.Node)
          : item
      )
      continue
    }
    if (value && typeof value === 'object' && 'type' in value) {
      out[key] = fn(value as BabelTypes.Node)
      continue
    }
    out[key] = value
  }
  return out as unknown as BabelTypes.Node
}

// ============================================================================
// Normalisation
// ============================================================================

/**
 * The expression a host should be handed, in its most useful form.
 *
 * `eliminateJsx` emits a text run as an array of parts, and a host that
 * re-evaluates the expression wants a single expression. This does the fold and
 * the helper inlining together, because a host doing one without the other is
 * almost always a mistake.
 */
export function normaliseExpression(
  node: BabelTypes.Node,
  helpers?: ReadonlyMap<string, BabelTypes.Node>
): BabelTypes.Node {
  const value = inlineHelpers(node, helpers)
  if (value.type !== 'ArrayExpression') return value
  const parts = value.elements.filter((e): e is BabelTypes.Expression => e !== null)
  if (parts.length === 1) return normaliseExpression(parts[0], helpers)
  return buildTemplateLiteral(
    parts.map((p) => inlineHelpers(p, helpers)) as BabelTypes.Expression[]
  )
}

// ============================================================================
// The pass
// ============================================================================

/** Result of erasing one module. */
export interface EraseResult {
  /** The rewritten program, still valid TypeScript. */
  ast: BabelTypes.Node
  /** Cells found, in declaration order. */
  cells: CellDecl[]
}

/**
 * Rewrite every reactive read, write and declaration in a program.
 *
 * The output is ordinary TypeScript. For the DOM it is nearly unchanged (`ref`
 * and `.value` survive, because the runtime understands them); for LVGL it is
 * `newSignal`/`get`/`set` calls, which the LVGL runtime implements and FireflyTS
 * compiles like any other function call.
 *
 * That is the whole point of producing TS rather than C: the erasure result is
 * testable in Node, readable, and identical for every host except for the six
 * rewriting rules.
 */
export function erase(program: BabelTypes.Node, options: EraseOptions): EraseResult {
  const cells: CellDecl[] = []
  const seen = new Set<string>()

  const visit = (node: BabelTypes.Node): BabelTypes.Node => {
    // A declaration is rewritten at its declarator, so the `const` statement
    // itself is untouched and the host still gets a normal binding.
    const decl = options.adapter.declare(node)
    if (decl) {
      if (!seen.has(decl.name)) {
        seen.add(decl.name)
        cells.push(decl)
      }
      // A derived cell has no storage of its own, so the factory receives the
      // body evaluated once: `signal((() => a + b)())`. A host that can keep a
      // computed lazy will want to override this, which is why the adapter owns
      // `toDeclare` rather than the pass.
      const initial = decl.derived
        ? (iife(visit(inlineHelpers(decl.derived, options.helpers))) as BabelTypes.Node)
        : decl.initial
          ? visit(decl.initial)
          : (numericLiteral(0) as BabelTypes.Node)
      return {
        ...(node as BabelTypes.VariableDeclarator),
        init: options.adapter.toDeclare(initial),
      } as BabelTypes.Node
    }

    const write = options.adapter.write(node)
    if (write) {
      return options.adapter.toWrite(write.cell, visit(write.value))
    }

    const read = options.adapter.read(node)
    if (read) {
      return options.adapter.toRead(read)
    }

    return mapChildren(node, visit)
  }

  return { ast: visit(program), cells }
}

/** Build `(() => body)()`, so a derived body is evaluated exactly once. */
export function iife(body: BabelTypes.Node): BabelTypes.CallExpression {
  return {
    type: 'CallExpression',
    callee: {
      type: 'ArrowFunctionExpression',
      params: [],
      body,
      async: false,
      generator: false,
      expression: true,
    },
    arguments: [],
  } as BabelTypes.CallExpression
}

/** Build a numeric literal node. */
export function numericLiteral(value: number): BabelTypes.NumericLiteral {
  return { type: 'NumericLiteral', value } as BabelTypes.NumericLiteral
}

/** Build `callee(...args)`. */
export function call(
  callee: string,
  ...args: BabelTypes.Node[]
): BabelTypes.CallExpression {
  return {
    type: 'CallExpression',
    callee: { type: 'Identifier', name: callee },
    arguments: args,
  } as BabelTypes.CallExpression
}

/** Build `name`. */
export function id(name: string): BabelTypes.Identifier {
  return { type: 'Identifier', name } as BabelTypes.Identifier
}

/** Build `object.property`. */
export function member(object: BabelTypes.Node, property: string): BabelTypes.MemberExpression {
  return {
    type: 'MemberExpression',
    object,
    property: id(property),
    computed: false,
  } as BabelTypes.MemberExpression
}
