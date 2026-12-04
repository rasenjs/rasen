/**
 * @file erase.ts
 * @brief Erasure rules for TC39 signals, in two flavours.
 *
 * The shape is the same for both: `x.value` reads, `x.value = v` writes,
 * `const x = ref(v)` declares. What differs is the rewrite, because the two
 * hosts have different runtimes:
 *
 * | adapter | `x.value` becomes | because |
 * |---|---|---|
 * | `signalsEraseAdapter` (DOM) | `x.value` | the runtime object *is* the ref |
 * | `signalsEraseLvglAdapter` | `get(x)` | a cell is a C-side handle, not an object |
 *
 * The DOM flavour is nearly the identity, which is the honest answer: the DOM
 * has a runtime, so most erasure is unnecessary. The LVGL flavour is the one
 * that does real work, and it is the one that shows why the adapter has to be
 * supplied by the host rather than guessed by the compiler.
 *
 * @see EraseAdapter in `@rasenjs/core`
 */

import type * as BabelTypes from '@babel/types'
import type { CellDecl, EraseAdapter } from '@rasenjs/core'

/** The property a signal is read and written through. */
const VALUE = 'value'

/** `x.value` → `x`, or null when the node is not that shape. */
function memberCell(node: BabelTypes.Node): string | null {
  if (node.type !== 'MemberExpression') return null
  if (node.computed) return null
  if (node.property.type !== 'Identifier' || node.property.name !== VALUE) return null
  if (node.object.type !== 'Identifier') return null
  return node.object.name
}

/** The arrow function passed to `computed(...)`, or null. */
function computedBody(node: BabelTypes.Node): BabelTypes.Node | null {
  if (node.type !== 'CallExpression') return null
  if (node.callee.type !== 'Identifier' || node.callee.name !== 'computed') return null
  const arg = node.arguments[0]
  if (!arg) return null
  if (arg.type !== 'ArrowFunctionExpression' && arg.type !== 'FunctionExpression') return null
  return arg.body.type === 'BlockStatement' ? null : (arg.body as BabelTypes.Node)
}

/** The three recognition rules both flavours share. */
function recognition() {
  return {
    read(node: BabelTypes.Node): string | null {
      return memberCell(node)
    },

    write(node: BabelTypes.Node): { cell: string; value: BabelTypes.Node } | null {
      if (node.type === 'AssignmentExpression') {
        const cell = memberCell(node.left)
        if (cell) return { cell, value: node.right }
        return null
      }
      if (node.type === 'UpdateExpression') {
        const cell = memberCell(node.argument)
        if (!cell) return null
        // `x.value++` is `x.value = x.value + 1`; reporting the increment as a
        // value keeps the host's write form to one shape rather than three.
        const read = node.argument as BabelTypes.Node
        const one = { type: 'NumericLiteral', value: 1 } as BabelTypes.Node
        const value =
          node.operator === '++'
            ? ({
                type: 'BinaryExpression',
                operator: '+',
                left: read,
                right: one,
              } as BabelTypes.Node)
            : ({
                type: 'BinaryExpression',
                operator: '-',
                left: read,
                right: one,
              } as BabelTypes.Node)
        return { cell, value }
      }
      return null
    },

    declare(node: BabelTypes.Node): CellDecl | null {
      if (node.type !== 'VariableDeclarator') return null
      if (node.id.type !== 'Identifier') return null
      if (!node.init) return null

      const body = computedBody(node.init)
      if (body) {
        return { name: node.id.name, derived: body }
      }

      if (node.init.type !== 'CallExpression') return null
      if (node.init.callee.type !== 'Identifier' || node.init.callee.name !== 'ref') return null
      const initial = node.init.arguments[0]
      return initial
        ? { name: node.id.name, initial: initial as BabelTypes.Node }
        : { name: node.id.name }
    },
  }
}

/* ─── node builders (kept local so the package has no compiler dependency) ── */

function id(name: string): BabelTypes.Identifier {
  return { type: 'Identifier', name } as BabelTypes.Identifier
}

function call(callee: string, ...args: BabelTypes.Node[]): BabelTypes.CallExpression {
  return {
    type: 'CallExpression',
    callee: id(callee),
    arguments: args,
  } as BabelTypes.CallExpression
}

function valueOf(cell: string): BabelTypes.MemberExpression {
  return {
    type: 'MemberExpression',
    object: id(cell),
    property: id(VALUE),
    computed: false,
  } as BabelTypes.MemberExpression
}

/**
 * DOM flavour: every rewrite is the identity, or close to it.
 *
 * `signalsEraseAdapter` is the useful default because the DOM runtime
 * understands `ref()` and `.value` directly — there is nothing to erase, only
 * binding hoisting to apply later. A host that has a runtime should look like
 * this adapter; a host without one needs the LVGL flavour.
 */
export const signalsEraseAdapter: EraseAdapter = {
  name: 'reactive-signals',
  ...recognition(),

  toRead(cell) {
    return valueOf(cell)
  },

  toWrite(cell, value) {
    return {
      type: 'AssignmentExpression',
      operator: '=',
      left: valueOf(cell),
      right: value,
    } as BabelTypes.AssignmentExpression
  },

  toDeclare(initial) {
    return call('ref', initial)
  },
}

/**
 * LVGL flavour: a cell is a handle, so `.value` becomes a function call.
 *
 * This is what the adapter exists for. The compiler cannot know that
 * `count.value` has to become `get(count)`; only the host knows that its
 * reactive values are `int32_t` handles in a C-side pool rather than objects.
 */
export const signalsEraseLvglAdapter: EraseAdapter = {
  name: 'reactive-signals/lvgl',
  ...recognition(),

  toRead(cell) {
    return call('get', id(cell))
  },

  toWrite(cell, value) {
    return call('set', id(cell), value)
  },

  toDeclare(initial) {
    return call('signal', initial)
  },
}
