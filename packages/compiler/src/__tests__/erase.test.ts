import { describe, expect, it } from 'vitest'
import { parse } from '@babel/parser'
import generate from '@babel/generator'
import type * as BabelTypes from '@babel/types'
import {
  buildTemplateLiteral,
  collectCellDeps,
  collectCellWrites,
  erase,
  inlineHelpers,
  normaliseExpression,
  staticString,
  templateFormat,
} from '../erase'
import { signalsEraseAdapter, signalsEraseLvglAdapter } from '@rasenjs/reactive-signals'
import type { EraseAdapter } from '@rasenjs/core'

function program(code: string): BabelTypes.Node {
  // `@babel/parser` bundles its own copy of `@babel/types`, so the node types
  // are structurally identical but nominally distinct. The cast is the price of
  // that, and it is confined to the test.
  return parse(code, { sourceType: 'module', plugins: ['typescript'] })
    .program as unknown as BabelTypes.Node
}

function expr(code: string): BabelTypes.Expression {
  const stmt = parse(`(${code})`, { sourceType: 'module', plugins: ['typescript'] })
    .program.body[0]
  if (stmt.type !== 'ExpressionStatement') throw new Error('not an expression')
  return stmt.expression as unknown as BabelTypes.Expression
}

/** Erase a module and print it back. */
function eraseToCode(code: string, adapter: EraseAdapter): string {
  const result = erase(program(code), { adapter })
  return generate(result.ast as unknown as Parameters<typeof generate>[0]).code
}

describe('collectCellDeps', () => {
  it('finds one dependency', () => {
    expect(collectCellDeps(expr('count.value + 1'), signalsEraseAdapter)).toEqual(['count'])
  })

  it('finds several in first-seen order', () => {
    expect(collectCellDeps(expr('a.value + b.value * a.value'), signalsEraseAdapter)).toEqual([
      'a',
      'b',
    ])
  })

  it('subscribes to both branches of a conditional', () => {
    // Conservative on purpose: which branch runs is only known at runtime.
    expect(collectCellDeps(expr('flag.value ? a.value : b.value'), signalsEraseAdapter)).toEqual([
      'flag',
      'a',
      'b',
    ])
  })

  it('returns nothing for a constant', () => {
    expect(collectCellDeps(expr('1 + 2'), signalsEraseAdapter)).toEqual([])
  })
})

describe('collectCellWrites', () => {
  it('finds an assignment', () => {
    expect(collectCellWrites(expr('count.value = 5'), signalsEraseAdapter)).toEqual(['count'])
  })

  it('finds an increment', () => {
    expect(collectCellWrites(expr('count.value++'), signalsEraseAdapter)).toEqual(['count'])
  })
})

describe('staticString', () => {
  it('reads a string literal', () => {
    expect(staticString(expr("'hi'"))).toBe('hi')
  })

  it('rejects a template with holes', () => {
    expect(staticString(expr('`hi ${x}`'))).toBeNull()
  })
})

describe('templateFormat', () => {
  it('splits text and holes', () => {
    const node = expr('`Count: ${n.value}`') as BabelTypes.TemplateLiteral
    expect(templateFormat(node).fmt).toBe('Count: %d')
  })
})

describe('buildTemplateLiteral', () => {
  it('folds literal parts into the text', () => {
    const node = buildTemplateLiteral([expr("'Count: '"), expr('n.value')])
    const tl = node as BabelTypes.TemplateLiteral
    expect(tl.expressions).toHaveLength(1)
    expect(tl.quasis[0].value.cooked).toBe('Count: ')
  })
})

describe('inlineHelpers', () => {
  const helpers = new Map<string, BabelTypes.Node>([
    ['checksum', expr('() => crc16(count.value, 4)')],
  ])

  it('substitutes a zero-arg helper call', () => {
    const out = inlineHelpers(expr('checksum() + 1'), helpers)
    expect(collectCellDeps(out, signalsEraseAdapter)).toEqual(['count'])
  })

  it('binds parameters positionally', () => {
    const withParam = new Map<string, BabelTypes.Node>([['double', expr('(x) => x + x')]])
    const out = inlineHelpers(expr('double(n.value)'), withParam)
    expect(collectCellDeps(out, signalsEraseAdapter)).toEqual(['n'])
  })

  it('leaves a call with the wrong arity alone', () => {
    expect(collectCellDeps(inlineHelpers(expr('checksum(1)'), helpers), signalsEraseAdapter)).toEqual(
      []
    )
  })
})

describe('normaliseExpression', () => {
  it('unwraps a single-part text run', () => {
    expect(staticString(normaliseExpression(expr("['Hello']")))).toBe('Hello')
  })

  it('rebuilds a multi-part text run as a template', () => {
    expect(normaliseExpression(expr("['Count: ', n.value]")).type).toBe('TemplateLiteral')
  })
})

describe('erase — DOM flavour', () => {
  it('leaves a read as a property access', () => {
    // The DOM runtime understands `.value`, so there is nothing to erase.
    expect(eraseToCode('const x = count.value', signalsEraseAdapter)).toContain('count.value')
  })

  it('leaves a declaration as ref()', () => {
    expect(eraseToCode('const n = ref(0)', signalsEraseAdapter)).toContain('ref(0)')
  })

  it('leaves a write as an assignment', () => {
    expect(eraseToCode('count.value = 5', signalsEraseAdapter)).toContain('count.value = 5')
  })
})

describe('erase — LVGL flavour', () => {
  it('turns a read into get()', () => {
    expect(eraseToCode('const x = count.value', signalsEraseLvglAdapter)).toContain('get(count)')
  })

  it('turns a declaration into signal()', () => {
    expect(eraseToCode('const n = ref(0)', signalsEraseLvglAdapter)).toContain('signal(0)')
  })

  it('turns a write into set()', () => {
    expect(eraseToCode('count.value = 5', signalsEraseLvglAdapter)).toContain('set(count, 5)')
  })

  it('turns an increment into a read and a write', () => {
    const code = eraseToCode('count.value++', signalsEraseLvglAdapter)
    expect(code).toContain('set(count,')
    expect(code).toContain('get(count)')
  })

  it('rewrites inside a nested expression', () => {
    const code = eraseToCode('const x = crc16(count.value, 4)', signalsEraseLvglAdapter)
    expect(code).toContain('crc16(get(count), 4)')
  })

  it('rewrites inside an arrow function body', () => {
    const code = eraseToCode('const f = () => count.value + 1', signalsEraseLvglAdapter)
    expect(code).toContain('get(count)')
  })

  it('reports the cells it found', () => {
    const result = erase(program('const n = ref(0); const m = ref(1)'), {
      adapter: signalsEraseLvglAdapter,
    })
    expect(result.cells.map((c) => c.name)).toEqual(['n', 'm'])
  })

  it('evaluates a computed body once at declaration', () => {
    const code = eraseToCode('const t = computed(() => a.value + b.value)', signalsEraseLvglAdapter)
    expect(code).toContain('signal(')
    expect(code).toContain('get(a)')
    expect(code).toContain('get(b)')
  })
})

describe('the two flavours share one recognition rule', () => {
  it('agrees on what a read is', () => {
    // The shape is a property of the library; only the rewrite differs by host.
    const node = expr('count.value')
    expect(signalsEraseAdapter.read(node)).toBe('count')
    expect(signalsEraseLvglAdapter.read(node)).toBe('count')
  })

  it('disagrees on what to emit', () => {
    const print = (n: BabelTypes.Node): string =>
      generate(n as unknown as Parameters<typeof generate>[0]).code
    expect(print(signalsEraseAdapter.toRead('count'))).toBe('count.value')
    expect(print(signalsEraseLvglAdapter.toRead('count'))).toBe('get(count)')
  })
})

describe('adapter contract', () => {
  it('lets a different library spell reads differently', () => {
    // A callable-ref library: `count()` reads.
    const callable: EraseAdapter = {
      name: 'callable',
      read(node) {
        if (node.type !== 'CallExpression') return null
        if (node.callee.type !== 'Identifier') return null
        if (node.arguments.length !== 0) return null
        return node.callee.name
      },
      write: () => null,
      declare: () => null,
      toRead: (cell) => expr(`${cell}()`),
      toWrite: (cell, value) =>
        expr(`${cell}(${generate(value as unknown as Parameters<typeof generate>[0]).code})`),
      toDeclare: (initial) => initial,
    }
    expect(collectCellDeps(expr('count() + other()'), callable)).toEqual(['count', 'other'])
    // The same expression means nothing to the signals adapter.
    expect(collectCellDeps(expr('count() + other()'), signalsEraseAdapter)).toEqual([])
  })
})

describe('inlineHelpers — block bodies', () => {
  it('folds const declarations followed by a return', () => {
    // The common shape: a helper that names an intermediate value. Without
    // folding, the analysis sees an opaque call and records no dependency, so
    // the binding never updates.
    const helpers = new Map<string, BabelTypes.Node>([
      [
        'gauge',
        expr(`() => {
          const soc = battery.value
          const fromMv = (voltage.value - 3300) / 9
          return (soc + fromMv) / 2
        }`),
      ],
    ])
    const out = inlineHelpers(expr('gauge()'), helpers)
    expect(collectCellDeps(out, signalsEraseAdapter)).toEqual(['battery', 'voltage'])
  })

  it('substitutes an earlier binding into a later one', () => {
    const helpers = new Map<string, BabelTypes.Node>([
      ['f', expr('() => { const a = n.value; const b = a + 1; return b }')],
    ])
    const out = inlineHelpers(expr('f()'), helpers)
    expect(collectCellDeps(out, signalsEraseAdapter)).toEqual(['n'])
  })

  it('leaves a block with a loop alone', () => {
    // A loop may run zero times or have side effects; folding it would change
    // behaviour, so the call survives and the dependency is invisible.
    const helpers = new Map<string, BabelTypes.Node>([
      ['f', expr('() => { for (let i = 0; i < 3; i++) {} return n.value }')],
    ])
    const out = inlineHelpers(expr('f()'), helpers)
    expect(collectCellDeps(out, signalsEraseAdapter)).toEqual([])
  })

  it('leaves a block with an early return alone', () => {
    const helpers = new Map<string, BabelTypes.Node>([
      ['f', expr('() => { if (n.value) return 1; return 2 }')],
    ])
    const out = inlineHelpers(expr('f()'), helpers)
    expect(collectCellDeps(out, signalsEraseAdapter)).toEqual([])
  })
})
