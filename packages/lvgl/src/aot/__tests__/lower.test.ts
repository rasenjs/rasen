import { describe, it, expect } from 'vitest'
import { lowerToTs } from '../lower'

/** Lower and assert success, returning the generated TypeScript. */
function lowerOk(source: string): string {
  const result = lowerToTs(source)
  const errors = result.diagnostics.filter((d) => d.severity === 'error')
  expect(errors, JSON.stringify(errors, null, 2)).toEqual([])
  expect(result.code).not.toBeNull()
  return result.code!
}

/** Lower and assert that at least one error mentions `fragment`. */
function lowerFails(source: string, fragment: string): void {
  const result = lowerToTs(source)
  expect(result.code).toBeNull()
  const messages = result.diagnostics
    .filter((d) => d.severity === 'error')
    .map((d) => d.message)
    .join('\n')
  expect(messages).toContain(fragment)
}

describe('lowerToTs — component shape', () => {
  it('turns a component into a builder taking the parent handle', () => {
    const code = lowerOk(`
      const App = () => <div class="p-4" />
      run(App)
    `)
    expect(code).toContain('export function App(root: number): any')
    expect(code).toContain('lv_obj_create(root)')
  })

  it('nests children under their parent', () => {
    const code = lowerOk(`
      const App = () => <div><label>Hi</label></div>
      run(App)
    `)
    expect(code).toContain('w0 = lv_obj_create(root)')
    expect(code).toContain('w1 = lv_label_create(w0)')
  })

  it('unwraps a com() component', () => {
    const code = lowerOk(`
      const App = com(() => <div><label>Hi</label></div>)
      run(App)
    `)
    expect(code).toContain('export function App(root: number): any')
    expect(code).not.toContain('com(')
  })

  it('replaces the declaration instead of leaving the original behind', () => {
    const code = lowerOk(`
      const App = () => <div />
      run(App)
    `)
    // `const export function` is the failure mode when the VariableDeclaration
    // wrapper is not replaced along with its declarator.
    expect(code).not.toContain('const export')
    expect(code.match(/function App/g)).toHaveLength(1)
  })
})

describe('lowerToTs — signals', () => {
  it('turns ref() into a C-side signal handle', () => {
    const code = lowerOk(`
      const App = () => {
        const count = ref(0)
        return <label>{count.value}</label>
      }
      run(App)
    `)
    expect(code).toContain('count = signal(0)')
  })

  it('binds a bare signal with the cheap integer binding', () => {
    const code = lowerOk(`
      const App = () => {
        const count = ref(0)
        return <label>Count: {count.value}</label>
      }
      run(App)
    `)
    expect(code).toContain('bindInt(w0, count, "Count: %d")')
  })

  it('rewrites a signal write in a handler', () => {
    const code = lowerOk(`
      const App = () => {
        const count = ref(0)
        return <button onClick={() => count.value++}><label>+</label></button>
      }
      run(App)
    `)
    expect(code).toContain(
      'set(count, get(count) + 1)'
    )
  })

  it('keeps the handler a function', () => {
    const code = lowerOk(`
      const App = () => {
        const count = ref(0)
        return <button onClick={() => count.value++}><label>+</label></button>
      }
      run(App)
    `)
    // Replacing the arrow itself would produce a call where a function is
    // expected — `rasen_on_click_closure(w, rasen_signal_set(...))`. The
    // handler is bound to a name so it can also be kept alive as a GC root.
    expect(code).toContain('const handler_')
    expect(code).toContain('bindClick(w0, handler_')
  })

  it('rebuilds a text run as a template literal', () => {
    const code = lowerOk(`
      declare function crc16(v: number, n: number): number
      const App = () => {
        const count = ref(0)
        return <label>CRC16: {crc16(count.value, 4)}</label>
      }
      run(App)
    `)
    // `eliminateJsx` emits `["CRC16: ", crc16(...)]`. An array of mixed
    // strings and numbers has no meaning on a bare-metal target, so the
    // lowering restores the template literal FireflyTS compiles natively.
    expect(code).toContain('`CRC16: ${crc16(get(count), 4)}`')
    expect(code).not.toContain('replace(')
    expect(code).not.toContain('String(')
  })

  it('binds a general expression through rasen_observe', () => {
    const code = lowerOk(`
      declare function crc16(v: number, n: number): number
      const App = () => {
        const count = ref(0)
        return <label>CRC16: {crc16(count.value, 4)}</label>
      }
      run(App)
    `)
    // One observer per signal the expression reads, and the closure is kept
    // alive so the collector cannot free a handle the C side still holds.
    expect(code).toContain('bindText(w0, render_')
    // The closure is a module-level binding, not a function-local: FireflyTS
    // boxes a local into a cell and passes the cell where the handle is
    // expected, so the C side would call a data address.
    expect(code).toMatch(/export let render_\d+: any = 0/)
  })

  it('registers one observer per signal in a multi-signal expression', () => {
    const code = lowerOk(`
      const App = () => {
        const a = ref(1)
        const b = ref(2)
        return <label>{a.value + b.value}</label>
      }
      run(App)
    `)
    expect(code).toContain('bindText(w0, render_')
    expect(code).toContain('bindText(w0, render_')
  })

  it('drops the reactive-signals import once nothing uses it', () => {
    const code = lowerOk(`
      import { ref } from '@rasenjs/reactive-signals'
      const App = () => {
        const count = ref(0)
        return <label>{count.value}</label>
      }
      run(App)
    `)
    expect(code).not.toContain('@rasenjs/reactive-signals')
  })
})

describe('lowerToTs — styles', () => {
  it('hoists a class into one table lookup', () => {
    const code = lowerOk(`
      const App = () => <div class="flex p-4" />
      run(App)
    `)
    expect(code).toContain('applyStyleId(w0, 0)')
    // The per-property setters are gone: the table holds them.
    expect(code).not.toContain('rasen_style_pad')
  })

  it('shares one table between identical classes', () => {
    const result = lowerToTs(`
      const App = () => <div class="p-4"><label class="p-4">a</label></div>
      run(App)
    `)
    expect(result.code).toContain('applyStyleId(w0, 0)')
    expect(result.code).toContain('applyStyleId(w1, 0)')
    expect(result.stylesC!.match(/LV_STYLE_CONST_INIT/g)).toHaveLength(1)
  })

  it('emits a const style table in the C file', () => {
    const result = lowerToTs(`
      const App = () => <div class="p-4" />
      run(App)
    `)
    expect(result.stylesC).toContain('#include "lvgl.h"')
    expect(result.stylesC).toContain('LV_STYLE_CONST_INIT(s_0, props_0)')
    expect(result.stylesC).toContain('LV_STYLE_PAD_TOP, { .num = 16 }')
    expect(result.stylesC).toContain('const lv_style_t *rasen_style_table(int id)')
  })

  it('guards a font property so a disabled font is not referenced', () => {
    const result = lowerToTs(`
      const App = () => <label class="text-xl">a</label>
      run(App)
    `)
    expect(result.stylesC).toContain('#if LV_FONT_MONTSERRAT_20')
    expect(result.stylesC).toContain('&lv_font_montserrat_20')
  })

  it('emits no C file when nothing is styled', () => {
    const result = lowerToTs(`
      const App = () => <div />
      run(App)
    `)
    expect(result.stylesC).toBeNull()
  })

  it('warns when a class resolves to nothing', () => {
    const result = lowerToTs(`const App = () => <div class="not-a-real-class" />\nrun(App)`)
    const warnings = result.diagnostics.filter((d) => d.severity === 'warning')
    expect(warnings.map((w) => w.message).join('\n')).toContain('produced no LVGL properties')
  })
})

describe('lowerToTs — entry point', () => {
  it('turns run(App) into an exported main', () => {
    const code = lowerOk(`
      const App = () => <div />
      run(App)
    `)
    expect(code).toContain('export function main(): void')
    expect(code).toContain('App(rasen_screen())')
    expect(code).not.toContain('run(App)')
  })

  it('declares the externs the output calls', () => {
    const code = lowerOk(`
      const App = () => <div><label>Hi</label></div>
      run(App)
    `)
    expect(code).toContain('declare function rasen_screen(): number;')
    expect(code).toContain('declare function lv_obj_create(parent: number): number;')
    expect(code).toContain('import { setText')
  })

  it('does not duplicate a declaration the source already wrote', () => {
    const code = lowerOk(`
      declare function lv_obj_create(parent: number): number
      const App = () => <div />
      run(App)
    `)
    expect(code.match(/declare function lv_obj_create/g)).toHaveLength(1)
  })
})

describe('lowerToTs — diagnostics', () => {
  it('rejects an unknown tag', () => {
    lowerFails(`const App = () => <blink />\nrun(App)`, 'unknown tag')
  })

  it('rejects text inside a non-text element', () => {
    lowerFails(
      `const App = () => <div>bare text</div>\nrun(App)`,
      'expected an element factory call'
    )
  })
})

describe('lowerToTs — hoisting is optional', () => {
  const source = `
    const App = com(() => {
      const count = ref(0)
      return (
        <div>
          <label>Hi</label>
          <label>Count: {count.value}</label>
        </div>
      )
    })
    run(App)
  `

  it('emits the cheap form when hoisting is on', () => {
    const code = lowerToTs(source, { hoist: true }).code!
    expect(code).toContain('bindInt(w2, count, "Count: %d")')
    // A constant needs no binding at all in either mode.
    expect(code).toContain('setText(w1, "Hi")')
  })

  it('emits the reference form when hoisting is off', () => {
    const code = lowerToTs(source, { hoist: false }).code!
    // The same binding, as a closure plus an observer list.
    expect(code).toContain('bindText(w2, render_')
    expect(code).toContain('`Count: ${get(count)}`')
    expect(code).not.toContain('bindInt')
  })

  it('defaults to hoisting on', () => {
    expect(lowerToTs(source).code).toContain('bindInt')
  })

  it('produces the same widget tree either way', () => {
    // Hoisting is a performance decision, not a semantic one: the widgets and
    // their order must not depend on it.
    const on = lowerToTs(source, { hoist: true }).code!
    const off = lowerToTs(source, { hoist: false }).code!
    const widgets = (code: string): string[] =>
      code.split('\n').filter((l) => /^ {2}w\d+ = lv_\w+_create/.test(l))
    expect(widgets(on)).toEqual(widgets(off))
  })
})

describe('lowerToTs — style hoisting is optional', () => {
  const source = `
    const App = () => <div class="p-4"><label class="text-xl">a</label></div>
    run(App)
  `

  it('passes a table index when hoisting is on', () => {
    const code = lowerToTs(source, { hoist: true }).code!
    expect(code).toContain('applyStyleId(w0, 0)')
    expect(code).toContain('applyStyleId(w1, 1)')
  })

  it('passes the class string when hoisting is off', () => {
    // The runtime resolves it and applies the properties one by one. Slower and
    // larger, but the same program — and it needs no compile-time initialiser.
    const code = lowerToTs(source, { hoist: false }).code!
    expect(code).toContain('applyStyleName(w0, "p-4")')
    expect(code).toContain('applyStyleName(w1, "text-xl")')
  })

  it('emits both forms in the C file', () => {
    // The hoisted table and the name→ops table come from the same records, so a
    // build can switch between them without regenerating anything.
    const c = lowerToTs(source, { hoist: true }).stylesC!
    expect(c).toContain('LV_STYLE_CONST_INIT(s_0, props_0)')
    expect(c).toContain('static const rasen_style_op_t named_ops_0[]')
    expect(c).toContain('int rasen_style_apply_named(lv_obj_t *obj, const char *class_name)')
  })

  it('emits no C file when nothing is styled', () => {
    const result = lowerToTs('const App = () => <div />\nrun(App)', { hoist: false })
    expect(result.stylesC).toBeNull()
  })
})

describe('lowerToTs — focus navigation', () => {
  it('adds interactive widgets to the focus ring', () => {
    // The board has no touchscreen, so a button that is not in the ring can
    // never be pressed.
    const code = lowerOk(`
      const App = () => (
        <div>
          <button onClick={() => {}}><label>a</label></button>
          <slider value={0} />
        </div>
      )
      run(App)
    `)
    expect(code).toContain('focusAdd(w1)')
    expect(code).toContain('focusAdd(w4)')
  })

  it('leaves non-interactive widgets out of the ring', () => {
    const code = lowerOk(`
      const App = () => (
        <div>
          <label>a</label>
          <bar value={0} />
        </div>
      )
      run(App)
    `)
    expect(code).not.toContain('focusAdd')
  })

  it('emits focus in tree order', () => {
    const code = lowerOk(`
      const App = () => (
        <div>
          <button onClick={() => {}}><label>a</label></button>
          <button onClick={() => {}}><label>b</label></button>
        </div>
      )
      run(App)
    `)
    const order = [...code.matchAll(/focusAdd\(w(\d+)\)/g)].map((m) => Number(m[1]))
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })
})

describe('lowerToTs — paged visibility', () => {
  it('binds a page to a cell comparison', () => {
    // A paged UI shows one page at a time. `show` is the hoisted form: the
    // comparison runs on the C side, so switching pages allocates nothing.
    const code = lowerOk(`
      const App = com(() => {
        const page = ref(0)
        return (
          <div>
            <div show={page.value === 0}><label>a</label></div>
            <div show={page.value === 1}><label>b</label></div>
          </div>
        )
      })
      run(App)
    `)
    expect(code).toContain('bindHidden(w1, page, 0)')
    expect(code).toContain('bindHidden(w3, page, 1)')
  })

  it('rejects a show that is not a cell comparison', () => {
    // Anything else would need a closure per page, which is the cost the
    // hoisted form exists to avoid.
    lowerFails(
      `
      const App = com(() => {
        const page = ref(0)
        return <div show={page.value > 0}><label>a</label></div>
      })
      run(App)
    `,
      'show must be'
    )
  })
})

describe('lowerToTs — compound assignment', () => {
  it('rewrites a read inside the right-hand side', () => {
    // `page.value = (page.value + 1) % 3` contains a read of the same signal.
    // Printing the right-hand side raw would leave `.value` on a plain handle.
    const code = lowerOk(`
      const App = com(() => {
        const page = ref(0)
        return <button onClick={() => (page.value = (page.value + 1) % 3)}><label>a</label></button>
      })
      run(App)
    `)
    expect(code).toContain('set(page, (get(page) + 1) % 3)')
    expect(code).not.toContain('page.value')
  })
})

describe('lowerToTs — local declarations', () => {
  it('hoists a function declared inside the component', () => {
    // The component body is replaced by the emitted builder, so a local
    // `function` would vanish and a reference to it would reach FireflyTS as an
    // undefined identifier.
    const code = lowerOk(`
      const App = com(() => {
        const n = ref(0)
        function bump(): any { n.value = n.value + 1 }
        return <button onClick={() => bump()}><label>a</label></button>
      })
      run(App)
    `)
    expect(code).toContain('function bump(): any {')
    expect(code).toContain('set(n, get(n) + 1)')
  })

  it('hoists a helper declared inside the component', () => {
    const code = lowerOk(`
      const App = com(() => {
        const n = ref(0)
        const twice = (): number => n.value * 2
        return <label>{twice()}</label>
      })
      run(App)
    `)
    expect(code).toContain('const twice = (): number => get(n) * 2')
  })

  it('leaves ref() bindings to the signal table', () => {
    const code = lowerOk(`
      const App = com(() => {
        const n = ref(0)
        return <label>{n.value}</label>
      })
      run(App)
    `)
    expect(code).toContain('export let n: number = 0')
    expect(code).not.toContain('const n = ref(0)')
  })

  it('rewrites a bare signal read as the whole right-hand side', () => {
    // `a.value = b.value` has no operator to hang the rewrite on, so the
    // right-hand side is the signal read itself.
    const code = lowerOk(`
      const App = com(() => {
        const a = ref(0)
        const b = ref(0)
        function copy(): any { a.value = b.value }
        return <label>{a.value}</label>
      })
      run(App)
    `)
    expect(code).toContain('set(a, get(b))')
    expect(code).not.toContain('b.value')
  })
})

describe('lowerToTs — the canvas surface', () => {
  it('imports the canvas host and the components the scene calls', () => {
    // The subtree is passed through, so `rect({...})` stays in the output and
    // has to resolve there. The author writes `<rect>` with no import, the same
    // contract the LVGL tags have.
    const code = lowerOk(`
      const App = com(() => {
        const x = ref(0)
        return <div><canvas width={240} height={320}>
          <rect x={() => x.value} y={0} width={10} height={10} fill="#fff" />
          <circle x={0} y={0} radius={4} fill="#000" />
        </canvas></div>
      })
      run(App)
    `)
    expect(code).toContain("import { canvas } from './canvas-host';")
    expect(code).toContain("import { rect } from '@rasenjs/canvas-2d/src/components/rect';")
    expect(code).toContain("import { circle } from '@rasenjs/canvas-2d/src/components/circle';")
  })

  it('reaches a component nested inside a group', () => {
    const code = lowerOk(`
      const App = com(() => {
        return <div><canvas width={240} height={320}>
          <group><circle x={0} y={0} radius={4} fill="#000" /></group>
        </canvas></div>
      })
      run(App)
    `)
    expect(code).toContain("import { group } from '@rasenjs/canvas-2d/src/components/group';")
    expect(code).toContain("import { circle } from '@rasenjs/canvas-2d/src/components/circle';")
  })

  it('keeps a hand-written import instead of repeating it', () => {
    const code = lowerOk(`
      import { rect } from '@rasenjs/canvas-2d/src/components/rect'
      const App = com(() => {
        return <div><canvas width={240} height={320}>
          <rect x={0} y={0} width={10} height={10} fill="#fff" />
        </canvas></div>
      })
      run(App)
    `)
    expect(code.match(/import \{ rect \}/g)?.length).toBe(1)
  })

  it('imports nothing when the scene has no canvas', () => {
    const code = lowerOk(`
      const App = com(() => <div><label>a</label></div>)
      run(App)
    `)
    expect(code).not.toContain('canvas-host')
  })
})

describe('lowerToTs — the canvas surface API', () => {
  it('passes the canvas its size and its scene, and nothing else', () => {
    // No input props: the board has buttons, not a pointer, so input is a
    // global subscription rather than something every canvas restates.
    const code = lowerOk(`
      const App = com(() => {
        return <div><canvas width={240} height={320}>
          <rect x={0} y={0} width={10} height={10} fill="#fff" />
        </canvas></div>
      })
      run(App)
    `)
    expect(code).toContain('canvas(240, 320, [')
  })

  it('points a host subpath at the staged module', () => {
    // The app writes `@rasenjs/lvgl/host`, which the editor can resolve; the
    // generated file links against the copy the build stages beside it.
    const code = lowerOk(`
      import { requestFrame } from '@rasenjs/lvgl/host'
      const App = com(() => {
        function loop(): void { requestFrame(loop) }
        requestFrame(loop)
        return <div><canvas width={240} height={320} /></div>
      })
      run(App)
    `)
    expect(code).toContain("import { requestFrame } from './canvas-host';")
    expect(code).not.toContain('@rasenjs/lvgl/host')
  })

  it('imports requestFrame when the app asks for a frame', () => {
    const code = lowerOk(`
      const App = com(() => {
        function loop(): void { requestFrame(loop) }
        requestFrame(loop)
        return <div><canvas width={240} height={320} /></div>
      })
      run(App)
    `)
    expect(code).toContain("import { requestFrame } from './canvas-host';")
  })

  it('declares and creates a module-level signal', () => {
    // The platform resolves an entry point by symbol, so it has to live at
    // module scope — and the state it writes has to be there with it.
    const code = lowerOk(`
      const n = ref(0)
      export function onInput(c: number, e: number): void { n.value = n.value + 1 }
      const App = com(() => <div><label>hi</label></div>)
      run(App)
    `)
    expect(code).toContain('export let n: number = 0')
    expect(code).toContain('n = signal(0)')
    expect(code).toContain('set(n, get(n) + 1)')
  })

  it('rewrites a signal read in a module-level helper', () => {
    const code = lowerOk(`
      const n = ref(0)
      const half = (): number => n.value / 2
      const App = com(() => <div><label>hi</label></div>)
      run(App)
    `)
    expect(code).toContain('const half = (): number => get(n) / 2')
  })

  it('reads a module-level signal from a prop', () => {
    // The scene reads `n.value` the same way wherever `n` was declared.
    const code = lowerOk(`
      const n = ref(0)
      const App = com(() => <div><label>{() => n.value}</label></div>)
      run(App)
    `)
    expect(code).toContain('get(n)')
    expect(code).not.toContain('n.value')
  })

  it('leaves a platform entry registration for the device compiler', () => {
    // `onInput(handler)` is FireflyTS's: it turns the call into the symbol the
    // board's driver resolves. The lowering must not touch it, and must not
    // drop the import that names it.
    const code = lowerOk(`
      import { onInput } from 'fireflyts'
      const n = ref(0)
      onInput(function (c: number, e: number): void { n.value = n.value + 1 })
      const App = com(() => <div><label>hi</label></div>)
      run(App)
    `)
    expect(code).toContain("import { onInput } from 'fireflyts'")
    expect(code).toContain('onInput(function (c: number, e: number): void {')
    // The handler is module-level, so its signal reads are rewritten like any
    // other module-level code.
    expect(code).toContain('set(n, get(n) + 1)')
  })

  it('emits a component body statement into the builder', () => {
    // The body is replaced by the emitted builder, so a bare call — starting a
    // frame loop, registering a listener — would vanish.
    const code = lowerOk(`
      const App = com(() => {
        const n = ref(0)
        requestFrame(loop)
        function loop(): void { n.value = n.value + 1 }
        return <div><label>a</label></div>
      })
      run(App)
    `)
    expect(code).toContain('requestFrame(loop);')
  })
})
