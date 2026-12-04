/**
 * JSX → factory-call lowering for the AOT backend.
 *
 * The runtime LVGL binding and the DOM binding both consume JSX through
 * `@rasenjs/compiler`'s pipeline (structural → hoisting → attribute getters →
 * elimination). The AOT backend cannot reuse that pipeline: elimination emits
 * `[…].flat(Infinity).filter(…)` for dynamic children, which the AOT subset
 * cannot fold, and the attribute-getter pass wraps every complex prop in
 * `() => expr`, which would hide a bare signal from the value bindings.
 *
 * So this pass lowers JSX directly to the shape the emitter already
 * understands:
 *
 * ```tsx
 * <label>Count: {count.value}</label>
 * // → label({ children: `Count: ${count.value}` })
 *
 * <div class="flex p-4" onClick={() => count.value++}>
 *   <label>{count}</label>
 * </div>
 * // → div({ class: 'flex p-4', onClick: () => count.value++, children: [
 * //     label({ children: `${count}` })
 * //   ] })
 * ```
 *
 * Two rules make the result bindable:
 *
 * - **Text runs become template literals.** A label's children are a text run
 *   with holes, which is exactly a template literal. The emitter already folds
 *   `` `Count: ${count.value}` `` into one `rasen_bind_label_int` call, so
 *   interpolation needs no new machinery — and `{count}` and `{count.value}`
 *   both resolve through `signalRef`.
 * - **Attribute expressions stay bare.** No `() => expr` wrapping: `value={level}`
 *   must reach the emitter as the signal itself, or the value binding cannot
 *   see it. Handlers are already arrows in the source.
 *
 * Tag names are emitted as bare identifiers. Which module a tag comes from is
 * the host's auto-import configuration, not the compiler's business — the
 * emitter resolves `div`/`label`/… by name, so no import is required.
 */
import type * as BabelTypes from '@babel/types'
import traverseModule from '@babel/traverse'

// @babel/traverse is CJS with an ESM default — same interop the other Rasen
// compiler passes do.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const traverse: any = (traverseModule as any).default || traverseModule

/** Report a lowering problem against the node that caused it. */
export type JsxReport = (node: BabelTypes.Node | null, message: string) => void

/** Factories whose children are a text run rather than a list of elements. */
const TEXT_FACTORIES = new Set(['label', 'text'])

/**
 * JSX text semantics, identical to `normalizeJsxText` in
 * `@rasenjs/compiler`'s core: only whitespace that *contains a line break* is
 * removed (at the edges) or collapsed (in the middle). A plain space next to an
 * expression is significant — `is {x}` must not become `is{x}`.
 */
function normalizeText(raw: string): string | null {
  if (!/\S/.test(raw)) return null // whitespace-only between tags → dropped
  return raw
    .replace(/^[ \t]*\r?\n[ \t]*/, '')
    .replace(/[ \t]*\r?\n[ \t]*$/, '')
    .replace(/\s*\r?\n\s*/g, ' ')
}

type Part =
  | { kind: 'text'; value: string }
  | { kind: 'expr'; node: BabelTypes.Expression }
  | { kind: 'element'; node: BabelTypes.Expression }

function ident(name: string): BabelTypes.Identifier {
  return { type: 'Identifier', name }
}

function str(value: string): BabelTypes.StringLiteral {
  return { type: 'StringLiteral', value }
}

function prop(key: string, value: BabelTypes.Expression): BabelTypes.ObjectProperty {
  return { type: 'ObjectProperty', key: ident(key), value, computed: false, shorthand: false }
}

function templateElement(value: string): BabelTypes.TemplateElement {
  return {
    type: 'TemplateElement',
    value: {
      // `raw` is never re-parsed by this backend, but keep it well-formed so a
      // future codegen pass cannot emit a broken literal.
      raw: value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${'),
      cooked: value,
    },
    tail: false,
  }
}

/**
 * `{() => count.value}` inside a text run means "this value", not "this
 * function" — unwrap the arrow so the interpolation reads the signal.
 */
function unwrapArrow(node: BabelTypes.Expression): BabelTypes.Expression {
  if (node.type === 'ArrowFunctionExpression' && node.body.type !== 'BlockStatement') {
    return node.body
  }
  return node
}

/** Flatten a JSX child list into text / expression / element parts. */
function collectParts(
  children: readonly BabelTypes.Node[],
  report: JsxReport
): Part[] {
  const out: Part[] = []
  for (const child of children) {
    switch (child.type) {
      case 'JSXText': {
        const text = normalizeText(child.value)
        if (text !== null) out.push({ kind: 'text', value: text })
        break
      }
      case 'JSXExpressionContainer': {
        const expr = child.expression
        if (expr.type === 'JSXEmptyExpression') break
        out.push({ kind: 'expr', node: expr })
        break
      }
      case 'JSXFragment':
        // `<>a {b}</>` is a transparent group: splice its children in place.
        out.push(...collectParts(child.children, report))
        break
      case 'ArrayExpression':
        // A nested fragment, already lowered to an array by its own exit
        // visitor. Splice its parts in place so the group stays transparent.
        for (const element of child.elements) {
          if (!element) continue
          if (element.type === 'StringLiteral') {
            out.push({ kind: 'text', value: element.value })
          } else if (element.type === 'CallExpression') {
            out.push({ kind: 'element', node: element })
          } else if (element.type !== 'SpreadElement') {
            out.push({ kind: 'expr', node: element })
          } else {
            report(element, 'spread children are not supported')
          }
        }
        break
      case 'JSXElement':
        // Defensive: children are lowered bottom-up, so this only fires if a
        // caller hands us an unvisited subtree.
        out.push({ kind: 'element', node: lowerElement(child, report) })
        break
      case 'CallExpression':
        // An already-lowered child element, replaced in place by its own exit
        // visitor. A JSX child list cannot contain a bare call any other way.
        out.push({ kind: 'element', node: child })
        break
      case 'JSXSpreadChild':
        report(child, 'spread children are not supported')
        break
      default:
        report(child, `unsupported JSX child (${child.type})`)
    }
  }
  return out
}

/** Build the `children` value for a text run: a string or a template literal. */
function buildTextRun(parts: Part[]): BabelTypes.Expression {
  // Merge adjacent text so `a{' '}b` does not produce three quasis.
  const merged: Part[] = []
  for (const part of parts) {
    const last = merged[merged.length - 1]
    if (part.kind === 'text' && last && last.kind === 'text') {
      merged[merged.length - 1] = { kind: 'text', value: last.value + part.value }
    } else {
      merged.push(part)
    }
  }

  if (merged.every((p) => p.kind === 'text')) {
    return str(merged.map((p) => (p as { kind: 'text'; value: string }).value).join(''))
  }

  // A lone expression with no surrounding text is the expression itself, not a
  // one-hole template. `{count.value}` must reach the emitter as the signal so
  // the value binding can see it, and `{cond ? 'a' : 'b'}` must reach it as a
  // ternary — wrapping either in a template literal hides the shape.
  if (merged.length === 1 && merged[0].kind !== 'text') {
    return unwrapArrow(merged[0].node)
  }

  const quasis: BabelTypes.TemplateElement[] = []
  const expressions: BabelTypes.Expression[] = []
  let current = ''
  for (const part of merged) {
    if (part.kind === 'text') {
      current += part.value
      continue
    }
    quasis.push(templateElement(current))
    current = ''
    expressions.push(unwrapArrow(part.node))
  }
  quasis.push(templateElement(current))
  quasis[quasis.length - 1].tail = true
  return { type: 'TemplateLiteral', quasis, expressions }
}

function buildChildren(
  parts: Part[],
  factory: string,
  report: JsxReport,
  node: BabelTypes.Node
): BabelTypes.Expression | null {
  if (parts.length === 0) return null

  const elements: BabelTypes.Expression[] = []
  const texts: Part[] = []
  for (const part of parts) {
    if (part.kind === 'element') elements.push(part.node)
    else texts.push(part)
  }

  if (elements.length > 0 && texts.length > 0) {
    report(node, 'children cannot mix text and elements')
    return null
  }

  if (texts.length > 0) {
    if (!TEXT_FACTORIES.has(factory)) {
      report(
        node,
        `only label() and text() can contain text children; ${factory}() takes elements`
      )
      return null
    }
    return buildTextRun(texts)
  }

  if (elements.length === 1) return elements[0]
  return { type: 'ArrayExpression', elements }
}

function tagName(
  name: BabelTypes.JSXOpeningElement['name'],
  report: JsxReport,
  node: BabelTypes.Node
): string | null {
  if (name.type === 'JSXIdentifier') return name.name
  report(node, 'member-expression tags (Foo.Bar) are not supported by the AOT backend')
  return null
}

/** Lower one `<tag …>…</tag>` into `tag({ … })`. */
function lowerElement(
  node: BabelTypes.JSXElement,
  report: JsxReport
): BabelTypes.Expression {
  const name = tagName(node.openingElement.name, report, node)
  const props: BabelTypes.ObjectExpression['properties'] = []

  for (const attr of node.openingElement.attributes) {
    if (attr.type === 'JSXSpreadAttribute') {
      props.push({ type: 'SpreadElement', argument: attr.argument })
      continue
    }
    if (attr.name.type !== 'JSXIdentifier') {
      report(attr, 'namespaced JSX attributes are not supported')
      continue
    }
    // `className` is `class` to every Rasen host — the rename `jsx()` used to
    // apply, kept here so the same source compiles for DOM and LVGL.
    const key = attr.name.name === 'className' ? 'class' : attr.name.name

    let value: BabelTypes.Expression
    if (!attr.value) {
      value = { type: 'BooleanLiteral', value: true }
    } else if (attr.value.type === 'StringLiteral') {
      value = str(attr.value.value)
    } else if (attr.value.type === 'JSXExpressionContainer') {
      const expr = attr.value.expression
      if (expr.type === 'JSXEmptyExpression') continue
      value = expr
    } else {
      report(attr, 'JSX attribute values must be a string or an {expression}')
      continue
    }
    props.push(prop(key, value))
  }

  const children = buildChildren(
    collectParts(node.children, report),
    name ?? '',
    report,
    node
  )
  if (children) props.push(prop('children', children))

  const call: BabelTypes.CallExpression = {
    type: 'CallExpression',
    callee: ident(name ?? '__invalid_tag__'),
    arguments: [{ type: 'ObjectExpression', properties: props }],
    optional: false,
  }
  if (node.loc) call.loc = node.loc
  return call
}

/**
 * Rewrite every JSX element in `ast` into a factory call, in place.
 *
 * Runs bottom-up (`exit`), so a child is already a call when its parent builds
 * the children array — no second pass, and nested JSX embeds as an ordinary
 * expression.
 *
 * A fragment lowers to an array of its children. Inside a parent that is just
 * the children list; at the root it means "several children of the screen",
 * which the emitter handles by mounting each one.
 */
export function lowerJsx(ast: BabelTypes.File, report: JsxReport): void {
  traverse(ast, {
    JSXElement: {
      exit(path: { node: BabelTypes.Node; replaceWith(node: BabelTypes.Node): void }) {
        path.replaceWith(lowerElement(path.node as BabelTypes.JSXElement, report))
      },
    },
    JSXFragment: {
      exit(path: { node: BabelTypes.Node; replaceWith(node: BabelTypes.Node): void }) {
        const fragment = path.node as BabelTypes.JSXFragment
        const parts = collectParts(fragment.children, report)
        const elements: BabelTypes.Expression[] = []
        for (const part of parts) {
          if (part.kind === 'element') elements.push(part.node)
          else if (part.kind === 'expr') elements.push(unwrapArrow(part.node))
          else report(fragment, 'a fragment cannot contain bare text')
        }
        path.replaceWith({ type: 'ArrayExpression', elements })
      },
    },
  })
}
