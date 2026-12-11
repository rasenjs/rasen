# AOT Compilation for Rasen on Embedded Targets

> Status: spike verified — compiler, runtime, and generated C all build.
> Scope: how Rasen source becomes firmware, and where the boundary between
> compile-time and runtime actually sits.

---

## 1. The question this answers

Rasen's LVGL target used to ship a JavaScript engine (QuickJS) to the device and
interpret the component tree at runtime. That worked, but it cost:

| Cost | QuickJS path | AOT path (measured) |
| --- | --- | --- |
| Flash for the engine | ~250–400 KB | **0** |
| Heap for the JS context | 256 KB reserved | **0** |
| Per-element work | `strtok` + `strcmp` chain over the class string | none — styles are a static table |
| Startup | parse + evaluate the bundle | straight-line C |
| Failure mode | runtime exception, blank screen | build error |

Measured on the real example app (`examples/lvgl-single-artifact/app.tsx`,
26 widgets, 3 signals) built for ESP32-C3 with ESP-IDF 5.5.3:

| Artifact | text | data | bss |
| --- | --- | --- | --- |
| `app_gen.c` — the whole UI | 3,251 B | 0 | 24 B |
| `rasen_aot.c` — signals, observers, styles | 4,016 B | 0 | 7,460 B |

The entire UI layer is **7.3 KB of code and 7.5 KB of RAM**. The 604 KB firmware
image is almost entirely LVGL itself plus the ESP-IDF Wi-Fi/BLE stacks, which
the QuickJS path needed too.

The AOT path removes the engine entirely. What it cannot remove is the part of
a program that genuinely depends on runtime values, and the whole design is
about drawing that line in exactly one place.

## 2. What is actually compile-time

A Rasen component is a call tree of plain functions:

```tsx
const App = () => (
  <div class="flex flex-col size-full bg-[#1a1a2e]">
    <label>Hello</label>
  </div>
)
```

(The factory-call spelling, `div({ class: '…', children: [label({ children: 'Hello' })] })`,
is the same tree and compiles to the same C — see §5.2.)

Nothing about the *shape* of that tree depends on a runtime value. The element
types, the nesting, the class strings, and the static text are all known when
the compiler runs. So the tree is walked at build time and emitted as
straight-line C:

```c
static const rasen_style_op_t s0[] = {
    { RASEN_STYLE_PAD, RASEN_PAD_ROW, 0, 0, 0, 0, 0, 0, 16, 0 },
    { RASEN_STYLE_BG_COLOR, 0, 0, 0, 0, 0, 0, 0, 0, 0x1a1a2e },
    { RASEN_STYLE_WIDTH, 0, 1, 0, 0, 0, 0, 0, 100, 0 },
    { RASEN_STYLE_FLEX, 0, 0, 0, LV_FLEX_FLOW_COLUMN, LV_FLEX_ALIGN_START, LV_FLEX_ALIGN_CENTER, 0, 0, 0 },
};

void rasen_app_create(lv_obj_t *screen) {
    rasen_runtime_reset();
    lv_obj_t *w1 = rasen_container(screen, s0, 4);
    rasen_label(w1, "Hello", NULL, 0);
}
```

The class string never reaches the device. Neither does a parser.

## 3. What is genuinely runtime — and only this

Exactly three things survive compilation, and each maps to one primitive:

| Source | Why it cannot be static | Emitted C |
| --- | --- | --- |
| `const count = ref(0)` | the value changes | `static rasen_signal_t sig_count;` |
| `<label>Count: {count.value}</label>` | the text changes | `rasen_bind_label_int(w, &sig_count, "Count: %d")` |
| `onClick: () => count.value++` | the action happens later | a `static void` handler + `rasen_on_click` |

That is the entire runtime: a signal cell, an observer list, and a style table
applier. `native/aot/rasen_aot.c` is ~600 lines and allocates nothing after
startup — the observer pool is a static array sized at build time.

### 3.1 A component is a binding tree, not a render function

This distinction is the one that decides whether the design is Rasen or React,
and it is worth stating separately because it is easy to get wrong in a way that
still *looks* correct.

A render function is called again whenever state changes; its output is diffed
against the previous output and the difference is applied. A binding tree is
built **once**, and each reactive prop holds a subscription that writes that one
property when its source changes. Nothing is diffed, nothing is rebuilt, and the
component body never runs a second time.

The runtime entry (`packages/lvgl/src/index.ts`) is the binding tree:

```ts
export const label = (props) => (host) => {
  const descriptor = { type: 'label', class: '', text: '' }
  const stops = [
    bindOptional(host, descriptor, 'class', props.class),
    bindProp(host, descriptor, 'text', props.children, (v) => String(v)),
  ]
  host.appendChild(descriptor)
  return runStops(stops)
}
```

`bindProp` is the whole update model:

```ts
function bindProp(host, descriptor, prop, source, transform) {
  const read = () => toValue(source)
  const apply = (value) => host.update(descriptor, prop, transform ? transform(value) : value)
  apply(read())                                   // seed the first frame
  return getReactiveRuntime().subscribe(read, apply)
}
```

Three consequences follow, and all three are load-bearing:

1. **`PropValue` needs no classification.** A plain value, a ref, and a getter
   all go through `toValue`. The runtime's `subscribe` contract makes the static
   case free — a source that collects no dependencies yields a no-op stop, and an
   unchanged value never fires the callback. So `children: 'Hello'` costs one
   write and zero subscriptions, without the component layer checking.
2. **`host.update` is the only native bridge.** It writes one property of one
   already-created object. The AOT runtime implements the same contract in C
   (`rasen_bind_label_int`, `rasen_bind_bar_value`, …), so the component layer is
   identical on both paths — the difference is only who implements `update`.
3. **`run()` mounts once.** It does not re-render, and `__rerender()` is kept
   only as an ABI stub that returns the existing root. The native loop used to
   call it on every event, which unmounted and rebuilt the whole tree; bindings
   make that both unnecessary and harmful, because a rebuild throws away the
   native objects the bindings point at.

The AOT path was already binding-based — `rasen_bind_label_expr` runs its effect
once and then registers one observer per dependency. The runtime path was not,
and that was the defect: it snapshotted every prop with `toValue` at mount and
then rebuilt the tree on change. Both paths now share one model.

### 3.2 `com()` is the reactive boundary

`com()` wraps a component to give it an effect scope: every subscription created
during setup and mount is collected and stopped on unmount. It is the reactive
boundary, and the AOT compiler unwraps it in two places:

- `resolveComponentBody` — to find the element call the component returns
- `collectHelpers` — to find the local helper arrows declared in the body

The second one was missing, and the failure was instructive: a helper declared
inside `com()` was invisible to the inliner, so

```tsx
import { com } from '@rasenjs/core'
import { ref } from '@rasenjs/reactive-signals'

const App = com(() => {
  const count = ref(0)
  const doubled = () => count.value * 2
  return <label>D: {doubled()}</label>
})
```

failed with `dynamic text may only interpolate numbers and signals` — a message
that names the wrong construct, because the real problem was that `doubled` had
never been recorded. Both unwraps now handle `com()`, and the case is covered by
a test.

## 4. Why not Perry, scriptc, or FireflyTS

All three are real TS→native compilers, and all three were evaluated. The
reason none of them is the right *primary* path here is the same in each case,
and it is not about maturity:

| Tool | What it does | Why it does not fit this target |
| --- | --- | --- |
| **Perry** | TS → LLVM → native binary, links `libperry_runtime.a` | The runtime assumes a hosted OS: it brings its own allocator, event loop, and stdlib. On a 400 KB-SRAM ESP32-C3 with no PSRAM, that runtime is the whole budget. It also has no ESP32-C3 target. |
| **scriptc** | TS → LLVM → native binary or WASI | Same shape: the runtime pack is a hosted C runtime. Targets are macOS/Linux/Windows/WASI/iOS/Android — no bare-metal, no ESP32. |
| **FireflyTS** | TS subset → own IR → Xtensa/RISC-V/ARM/AVR assembly | Closest in spirit, and it *does* target ESP32-C3. But it is a general-purpose language compiler: it has no notion of LVGL widgets, no style system, and no reactive bindings. Using it would mean rebuilding the entire Rasen layer on top of its IR. |

The distinction that matters:

> Perry and scriptc compile **a program that runs on an OS**.
> FireflyTS compiles **a program that runs on bare metal**.
> Rasen needs to compile **a UI tree into widget calls**.

The third thing is not a language-compilation problem. It is a partial
evaluation problem: the tree is data, and the compiler's job is to fold that
data into calls. A general TS compiler would still need a Rasen-specific pass
to do it — and that pass is the entire value here.

### 4.1 Where the general compilers *do* fit

This is the part that must not be hand-waved, because a real application is not
only Rasen components. It has `Math`, string formatting, date logic, a state
machine, maybe a protocol parser — ordinary TypeScript, and possibly ordinary
JavaScript from npm.

The design keeps that door open with a **two-tier model**:

```
┌──────────────────────────────────────────────────────────────┐
│ Tier 1 — UI tree (this compiler)                             │
│   div/label/button/... → direct LVGL calls                   │
│   class strings        → static style tables                 │
│   signals + bindings   → observer pool                       │
├──────────────────────────────────────────────────────────────┤
│ Tier 2 — logic (FireflyTS, or hand-written C)                │
│   pure functions, state machines, protocol parsing           │
│   no LVGL, no allocation, no OS                              │
└──────────────────────────────────────────────────────────────┘
```

Tier 2 is where FireflyTS is the natural fit: it already emits RISC-V for the
ESP32-C3, and its IR is target-independent. A function like

```ts
function crc16(data: number, len: number): number { ... }
```

has no UI in it, and FireflyTS compiles it to a few hundred bytes of machine
code with no runtime. The two tiers meet at a C ABI.

That boundary is deliberate. It means:

- **The UI compiler stays small.** It only has to understand element calls,
  class strings, signals, and handler assignments. Every rejection is a
  diagnostic, not a silent miscompile.
- **The logic compiler stays general.** It never needs to know what a widget is.
- **Either can be replaced.** If FireflyTS grows an LVGL platform pack, Tier 1
  can shrink. If a project has no complex logic, Tier 2 is empty and the
  firmware is just the UI.

#### 4.1.1 FireflyTS as Tier 2 — measured

Verified against `2234839/FireflyTS` with the ESP-IDF 5.5.3 RISC-V toolchain:

| Claim | Result |
| --- | --- |
| Emits RV32IMC for `--target=esp32c3` | **yes** — valid `.S`, correct frame/ABI |
| Output assembles with `riscv32-esp-elf-gcc` | **yes** |
| Pure logic has no runtime dependency | **yes** — a CRC16 emits exactly one `call`, to itself |
| Object size for a CRC16 | **202 B** text, 0 data, 4 B bss |
| Links against C across the ABI | **yes** — 214 B ELF, symbol resolved |

So the Tier 2 half of the model is not speculative; it works today.

#### 4.1.2 What FireflyTS needed for that role — and what was added

Three gaps were identified up front. All three are now closed in the local
FireflyTS checkout (`~/Projects/FireflyTS`), because Tier 2 cannot be evaluated
without them:

1. **`runtime/esp32c3/` did not exist.** `src/targets/esp32c3.ts` declared
   `linkerScript: "runtime/esp32c3/esp32c3.ld"` and
   `startup: "runtime/esp32c3/start.S"`, but neither file was in the tree, and
   there was no `build-flash.sh` path for C3. **Added:** `start.S` (RISC-V
   `_start`, clear MIE, set `sp`, clear `.bss`, call `__platform_init` then
   `main`), `esp32c3.ld` (SRAM at `0x3FC80000`, 384 KiB, `_heap_start` /
   `_heap_end` / `_stack_top`), `gc_port.c` (`ff_gc_stack_range()` from `sp`),
   `platform.c` (SYSTIMER timebase at 40 MHz XTAL), `gpio.c` (C3 GPIO/IO_MUX,
   UART0, `print`), `spi.c` (software bit-bang SPI), plus
   `scripts/build-flash-c3.sh` with `--backup` / `--restore`.
   The target also needed `core: "rv32imc_zicsr_zifencei"` — `csrr`/`csrci` are
   optional extensions in the RV32I base, and GCC 14 rejects them without the
   explicit declaration. ESP-IDF's own `toolchain-esp32c3.cmake` uses the same
   string.
2. **No export directive.** Functions were mangled `ff$m0$<name>`, so the C side
   had to declare `extern int ff$m0$crc16(int, int)`. **Added:** `export
   function` now emits `.global <name>` and keeps the name unmangled. Three
   places had to agree — `mangle()` in `src/frontend/linker.ts`, the export
   table, and the rename map — and the first attempt had the export table and
   the rename map disagreeing, which produced a symbol that existed under one
   name and was called under another.
3. **No `--lib` mode.** A Tier 2 product is an object file called *by* C; it has
   no entry point. Without a flag, `sema` rejects the module with "程序必须定义
   main 函数", and `treeShake` deletes every function because there is no `main`
   to root the reachability walk. **Added:** `--lib` skips the `main` check and
   makes exported functions tree-shake roots.

Still open, and deliberately not fixed here:

- **No `--emit=obj`.** The build script shells out to `gcc -c` for the `.S`.
  Minor, but it means the toolchain is a hard dependency of the build step.
- **`linux-x86_64` backend emits ELF syntax** (`.section .text`,
  `.type x, @function`) that macOS `as` rejects. Pre-existing, unrelated to
  Tier 2, and not on the C3 path.

One real bug surfaced while wiring the screen layer: `spiFill` had its
parameters in the order `(color, count)` in both C runtimes but `(count, color)`
in the TS declaration, the VM host interface, and the interpreter. Two of the
four examples called it one way and two the other, so half of them were drawing
garbage. The C side was changed to `(count, color)` — matching the TS
declaration, which is the contract users read — and the two examples that had
adapted to the C order were corrected. Verified by running the VM with a
`St7789Screen` host: `spiFill(240*240, 0xf800)` now lands `0xf800` in the
framebuffer.

#### 4.1.3 Why LVGL bindings do *not* belong in FireflyTS

This is the tempting shortcut, and it is the wrong one. FireflyTS's platform
layer is a registry of **flat C functions with scalar parameters**:

```ts
{ name: "spiCmd",  feature: "screen", params: ["i32"], ret: "void" },
{ name: "spiFill", feature: "screen", params: ["i32", "i32"], ret: "void" },
```

That is the right level for a *driver* — a byte stream to a panel controller.
LVGL is a different shape:

| LVGL needs | FireflyTS has |
| --- | --- |
| `lv_obj_t *` handles passed around and stored | `ref`, but GC-managed with a fixed header layout — an LVGL pointer cannot be one |
| per-widget event callbacks with context | weak-symbol globals (`onTimer`), one per event kind |
| `lv_style_t` objects with ~100 properties | no struct/object type in the builtin registry |
| widget class hierarchy | no inheritance in the type system |

Adding all of that means reimplementing the LVGL C API inside FireflyTS's type
system — a large, permanent burden on a compiler whose value is being general.
The `screen` feature is correctly scoped as a driver, and should stay that way.

The split that works is the one above: **FireflyTS compiles the logic, the AOT
compiler compiles the UI, and they meet at C.**

### 4.2 What about JavaScript from npm?

This is the honest limit, and it should be stated plainly rather than designed
around:

- **TypeScript that compiles to the supported subset** → Tier 2, no engine.
- **JavaScript that does not** (dynamic property access, `eval`, prototype
  mutation, most of npm) → not supported. The engine was removed rather than
  kept as an opt-in.

Keeping QuickJS as a second runtime was considered and rejected. It is not a
cost question — the engine is ~250-400 KB of flash and 256 KB of heap, which
this chip can technically spare for a UI-only firmware. The problem is that two
runtimes means two execution models for the same source: a `children` getter is
re-evaluated by the interpreter on every render and is a binding under AOT, an
`onClick` is a table entry in one and a static function in the other. Every one
of those differences is a bug that only appears when you switch, which is the
opposite of what a development runtime is for.

The development loop is instead the same compiler targeting the host: build for
`linux-x86_64`, link LVGL against SDL2, and run natively. Same compiler, same
semantics, no subset gap — the thing an interpreter cannot give you.

## 5. The supported subset, and why it is narrow

The compiler accepts:

- element factories: `div`, `label`, `text`, `button`, `bar`, `switch`
  (`lvSwitch`), `slider`, `arc`, `spinner`
- **JSX**, lowered to those factories before anything else runs (see §5.2)
- **module-scope components** (`<Card />`), expanded to the tree they return
  (see §5.3)
- `class`: a string literal, or a ternary over a signal whose branches are
  literals
- `children`: a literal, an array of element calls, a template literal over
  signals, `literal + signal`, a ternary over a signal, or **any arithmetic
  expression over signals** (see §5.1)
- `onClick` / `onChange`: a zero-or-one-argument arrow whose body assigns to
  signals (`=`, `++`, `--`, `+=`, `-=`, `Math.max`/`Math.min`, and a ternary
  over signals)
- `ref(n)` from `@rasenjs/reactive-signals`, at module scope or in the
  component body (`signal()` is **not** a Rasen API and is rejected by name)
- **local helper arrows declared in the component body**, inlined at build time
  (see §5.1)
- **`com(() => ...)` around the component**, unwrapped to its body (see §3.2)

Everything else is a **build error with a message naming the construct**. This
is the single most important property of the design: a compiler that silently
emits nothing produces a blank screen and a debugging session; a compiler that
refuses produces a line number.

Examples of deliberate rejections:

```
error: class must be a static string or a ternary over a signal
error: click handler may only assign to signals (sig.value = expr, ++, --, +=, -=)
error: unknown class "bogus"
error: dynamic text must be a template literal, arithmetic over signals, or a ternary
error: unknown prop "text" on label() — supported: class, children, onClick, …
error: button() children must be element calls — wrap text in label({ children: … })
error: only label() and text() can contain text children; div() takes elements
error: children cannot mix text and elements
```

### 5.1 Logic written inside the component

The two-tier split is not a split by *location*. Real components keep small
derivations next to the state they derive from:

```tsx
import { ref } from '@rasenjs/reactive-signals'

const Counter = () => {
  const count = ref(0)
  const doubled = () => count.value * 2
  const fmt = (n: number) => `Count: ${n}`
  return (
    <div>
      <label>{fmt(count.value)}</label>
      <label>Doubled: {doubled()}</label>
    </div>
  )
}
```

Requiring the author to hoist `doubled` and `fmt` to module scope would be a
pointless tax. They are pure functions of signals, so the compiler **inlines
them at build time**:

```c
static void effect_4(void *ctx) {
    lv_label_set_text_fmt((lv_obj_t *)ctx, "Doubled: %d",
                          (int)((rasen_signal_get(&sig_count) * 2)));
}
static rasen_signal_t *deps_5[] = { &sig_count };
...
rasen_bind_label_expr(w3, effect_4, w3, deps_5, 1);
```

The rule is **capability-based, not position-based**:

| Construct | Decision | Why |
| --- | --- | --- |
| single-expression arrow over signals | inline | pure, bounded, no allocation |
| block-bodied arrow | reject | may contain statements, loops, allocation |
| call to an unknown function | reject | would need the JS runtime back |
| `items.length` where `items` is heap-allocated | reject | Tier 1 has no heap |

A block-bodied helper is *not* silently skipped — a call to it fails with a
diagnostic naming the construct, so the author knows to extract it into a pure
function rather than wonder why the label is empty.

The general binding (`rasen_bind_label_expr`) takes an effect function plus an
explicit dependency list. One observer is registered per dependency, so an
expression over two signals re-runs when either changes. This replaces the
fixed-shape bindings for anything they cannot express, without growing one
binding per expression shape.

### 5.2 JSX

JSX is the spelling the rest of Rasen already uses, and it removes the two
pieces of boilerplate the factory-call form needs: the explicit `() => …` thunk
around a dynamic text run, and the `children: [...]` array.

```tsx
import { com } from '@rasenjs/core'
import { ref } from '@rasenjs/reactive-signals'
import { run } from '@rasenjs/lvgl'

const App = com(() => {
  const count = ref(0)
  const level = ref(0)
  const doubled = () => count.value * 2
  return (
    <div class="flex flex-col p-4 gap-2">
      <label>Count: {count.value}</label>
      <label>Doubled: {doubled()}</label>
      <bar class="w-full" value={level} min={0} max={100} />
      <button class="bg-blue-500 p-2" onClick={() => count.value++}>
        <label>+</label>
      </button>
    </div>
  )
})

run(App)
```

The lowering (`packages/lvgl/src/aot/jsx.ts`) runs as **pass 0**, before signal
collection, so every later pass sees one shape: a call tree of `div({...})` /
`label({...})`. Two rules make the result bindable:

- **A text run becomes a template literal.** `<label>Count: {count.value}</label>`
  lowers to ``label({ children: `Count: ${count.value}` })``, which the emitter
  already folds into one `rasen_bind_label_int` call. A lone expression with no
  surrounding text stays the expression itself — `{count}` must reach the value
  binding as a signal, and `{cond ? 'a' : 'b'}` must reach it as a ternary.
- **Attribute expressions stay bare.** No `() => expr` wrapping: `value={level}`
  must arrive as the signal, or the bar's value binding cannot see it. This is
  the one place the AOT lowering deliberately differs from
  `@rasenjs/compiler`'s attribute-getter pass, which wraps complex props for the
  runtime renderers.

Text semantics match `normalizeJsxText` in `@rasenjs/compiler`: only whitespace
that contains a line break is trimmed or collapsed, so `is {x}` keeps its space.
`className` is `class`, as in every other Rasen host.

The generated C for the example above is byte-identical to the factory-call
form — JSX is a spelling, not a second code path:

```c
lv_obj_t *w4 = rasen_label(w1, "", NULL, 0);
rasen_bind_label_int(w4, &sig_count, "Count: %d");
lv_obj_t *w12 = rasen_bar(w1, 0, 100, 0, s11, 1);
rasen_bind_bar_value(w12, &sig_level);
```

**Tags are not imported; functions are.** This is the same contract the DOM
host uses, and it is worth being precise about because it is easy to get wrong:

| Name | Where it comes from | Imported? |
| --- | --- | --- |
| `div`, `label`, `bar`, `button`, … | the host's tag list, `LVGL_TAGS` | no — auto-import |
| `Fragment` (`<>…</>`) | the same list | no — auto-import |
| `com` | `@rasenjs/core` | **yes** |
| `ref` | `@rasenjs/reactive-signals` | **yes** |
| `run` | `@rasenjs/lvgl` | **yes** |

`LVGL_TAGS` is the LVGL host shipping its own names as pure data, exactly as
`DOM_TAGS` does for the DOM host. The app lists it in `unplugin-auto-import`:

```ts
// vite.config.ts
AutoImport({
  include: [/\.tsx$/],
  imports: [{ '@rasenjs/lvgl': [...LVGL_TAGS] }],
})
```

The AOT compiler resolves a tag by name, so it needs no import statement to
compile — but the *editor* and `tsc` do, which is what the auto-import config
provides. An explicit import still works, including an alias
(`import { switch as lvSwitch }`).

`com`, `ref`, and `run` are functions, not tags, so they are ordinary imports:

```tsx
import { com } from '@rasenjs/core'
import { ref } from '@rasenjs/reactive-signals'
import { run } from '@rasenjs/lvgl'
```

For the editor and `tsc` to accept the tags, point `jsxImportSource` at the
host — `@rasenjs/lvgl` ships a types-only `jsx-runtime` entry, the same way
`@rasenjs/dom` does:

```json
{ "compilerOptions": { "jsx": "react-jsx", "jsxImportSource": "@rasenjs/lvgl" } }
```

One detail of that entry is worth knowing, because it is a JSX calling
convention rather than a Rasen rule: **two or more children arrive as an
array**. `<label>Count: {n.value}</label>` is `['Count: ', n.value]` — a text
run with a hole, which is exactly what the lowering turns into a template
literal. The `children` type therefore accepts the array arm as well as the
single value; without it the multi-child form is a type error while the
single-child form is not.

`signal()` is **not** a Rasen API. The compiler rejects it by name rather than
accepting it, because a file that compiled here would fail everywhere else:

```
error: signal() is not a Rasen API — use ref() from @rasenjs/reactive-signals
```

**Fragments are transparent.** `<>…</>` lowers to an array of its children, so
a nested fragment splices into its parent's children list and a root fragment
mounts each child on the screen:

```tsx
const App = () => (
  <>
    <label>a</label>
    <label>b</label>
  </>
)
```

```c
lv_obj_t *w0 = rasen_label(screen, "a", NULL, 0);
lv_obj_t *w1 = rasen_label(screen, "b", NULL, 0);
```

### 5.3 Components

`<Card />` is a component, not a widget, so it is expanded to the element tree
it returns at build time. Both declaration forms work:

```tsx
const Card = () => <div class="p-2"><label>card</label></div>
function Footer() { return <label>footer</label> }
```

The distinction between a component and a pure helper is decided by **what the
call resolves to**, not by where it is declared. `const Card = () => <div/>` and
`const checksum = () => crc16(x)` have the same shape — a function returning a
call — so pass 1 records both as candidates and `resolveComponents` keeps only
the ones whose call is an element factory or another component. The rest move to
the inliner, which is why `{checksum()}` still folds into the binding.

Resolution is iterative, so components may nest (`Page → Card → Label`).
Props are rejected: the AOT backend has no runtime component instantiation, so
`<Card title="x" />` is a build error rather than a silently dropped prop.

**Components may live in other files.** The compiler has no filesystem of its
own, so `compileToC` takes an optional `resolve(specifier, fromFile)` loader;
the CLI supplies one that tries `.tsx`, `.ts`, and `index.*` in bundler order.

```tsx
// app.tsx
import { Card } from './card'
const App = () => <div><Card /></div>
```

```tsx
// card.tsx
export const Card = () => <div class="p-2"><label>card</label></div>
```

Imports are expanded **eagerly**, not merged by name: a module's imported
components are substituted into its own tree before it is handed to the
importer. Merging by name would be simpler and wrong — two modules may both
define `Card`, and the emitter resolves a callee by name alone, so the second
would silently win. Expansion repeats until nothing changes, which is what makes
`Page → Card → Label` work across files; a cycle stops after 8 rounds.

## 6. Verification

The spike is verified at four levels, and each level is a separate claim:

| Level | What it proves | Result |
| --- | --- | --- |
| Compiler | the tree is folded correctly | **84 compiler tests pass** |
| Binding model | mount once, update in place | **8 tests pass** |
| C | the emitted code is valid C against real LVGL | **`clang -fsyntax-only` clean** against LVGL 9.5.0 |
| Host execution | the UI builds and reacts | **verified** — see below |
| Firmware | it builds for the board | **`idf.py build` succeeds**, 604 KB image |
| C3 runtime | the emitted C links for ESP32-C3 | **`riscv32-esp-elf-gcc` clean**, 2244 B text |
| Two-tier firmware | both tiers link into one image | **`idf.py build` succeeds**, 591 KB |
| On-device | it runs on the board | **flashed and driven via buttons**, CRC matches reference |
| Tier 2 execution | the compiled logic is correct | **25/25 cases match C reference on QEMU** |

### 6.1 Host execution

The generated C was linked against a real LVGL 9.5.0 build and driven through
its event path:

```
observers: 6
counter label found: yes
counter text before: '0'
plus button found: yes
counter text after click: '1'
counter text after 2 clicks: '2'
bar value: 50
switch checked: 0
LED label after switch on: 'ON'
```

That is the whole reactive loop working: a click handler mutates a signal, the
observer fires, and the label text changes. The bar tracks its signal, and the
switch drives a ternary-bound label.

Inline logic (§5.1) was verified the same way, with a component that keeps its
derivations local:

```tsx
const doubled = () => count.value * 2
<label>Doubled: {doubled()}</label>
```

```
observers: 2
count label: 'Count: 0'
doubled label: 'Doubled: 0'
after 1 click  count='Count: 1' doubled='Doubled: 2'
after 2 clicks count='Count: 2' doubled='Doubled: 4'
```

The helper is gone from the generated C — it was folded into
`rasen_signal_get(&sig_count) * 2` — and the binding still re-runs on change
because the dependency list was collected *after* inlining.

### 6.2 Firmware

`idf.py build` for ESP32-C3 with ESP-IDF 5.5.3:

```
Flash Code   430,240 B
Flash Data   101,148 B
DRAM          83,386 B  (25.95% of 321,296 B)
Total image  603,950 B
```

The compiler tests cover the cases that actually broke during development —
`const App = () => ...` resolution, `com()` unwrapping, `lvSwitch` aliasing,
conditional classes, handler parameter binding, font availability — because
those are the shapes real code uses.

### 6.3 Two-tier firmware

`examples/lvgl-aot-ai-passport/` is a complete firmware where both tiers are
linked into one image. The boundary is a `declare function` on the Tier 1 side
and an `export function` on the Tier 2 side:

```tsx
// app.tsx (Tier 1)
declare function sensor_crc16(data: number, len: number): number
<label>CRC16: {sensor_crc16(count.value, 4)}</label>
```

```ts
// logic.ts (Tier 2)
export function sensor_crc16(data: number, len: number): number { ... }
```

The compiler emits a prototype and a plain C call; `export` keeps the symbol
unmangled so the linker resolves it across translation units:

```c
extern int32_t sensor_crc16(int32_t, int32_t);
...
lv_label_set_text_fmt((lv_obj_t *)ctx, "CRC16: %d",
                      (int)(sensor_crc16(rasen_signal_get(&sig_count), 4)));
```

`idf.py build` result:

```
Flash Code   420,642 B
Flash Data    97,296 B
DRAM          79,918 B  (24.87% of 321,296 B)
Total image  591,120 B
```

All three symbols are present in the ELF:

```
42007612 T rasen_app_create
42007cca T sensor_crc16
42007d54 T sensor_scale
```

**Tier 2 correctness was verified by execution, not by inspection.** The
FireflyTS-compiled `logic.S` was linked into a bare-metal RV32 program and run
under QEMU `virt`, comparing every result against a C reference:

```
=== Tier 2 (FireflyTS) vs C reference ===
crc16: got=65535 want=65535  OK
... 20 CRC16 input pairs ...
crc16(0x31,4): got=12474 want=12474  OK
scale(0,100): got=0 want=0  OK
scale(50,100): got=50 want=50  OK
scale(150,100): got=100 want=100  OK
scale(-5,100): got=0 want=0  OK
ALL PASS
```

25/25 cases match, including the `raw <= 0` and `raw >= max` clamps.

The same generated `app_gen.c` was then linked against real LVGL 9.5.0 on the
host and driven through its event path, with the Tier 2 functions provided by a
C reference. The CRC values it displays match the QEMU run exactly, which
cross-checks the whole chain — Tier 1 folding, the C ABI, and Tier 2 arithmetic:

```
observers: 4
  'Rasen AOT'
  'Count: 0'
  'CRC16: 34064'      ← crc16(0, 4), same as QEMU
  'Scaled: 0'
  [bar 0]
--- after 2x '+' and 1x 'Lvl' ---
  'Count: 2'
  'CRC16: 24371'      ← crc16(2, 4), same as QEMU
  'Scaled: 10'
  [bar 10]
```

### 6.4 On-device

Flashed to a FoloToy AI Passport (ESP32-C3 rev v1.1, 8 MB XMC flash, 40 MHz
crystal, MAC `20:25:65:02:53:a4`). The original 8 MB firmware was backed up
first (`backups/ai-passport-20261202-174617-8MB.bin`).

Boot log:

```
I (143) rasen_aot: Rasen AOT demo starting
I (144) bsp_i2c: I2C 就绪 SDA=GPIO10 SCL=GPIO7
I (275) bsp_disp: 显示就绪 240x320
I (306) bsp_lvgl: LVGL 就绪，全局圆角=30，外部填充=黑色
I (367) rasen_aot: UI created, observers=4
I (368) rasen_aot:   [label] "Rasen AOT"
I (368) rasen_aot:   [label] "Count: 0"
I (368) rasen_aot:   [label] "CRC16: 34064"
I (368) rasen_aot:   [label] "Scaled: 0"
I (368) rasen_aot:   [bar] value=0
I (369) rasen_aot: buttons ready: UP/DOWN/OK
```

The entry point is `app.tsx` — JSX, no imports. The boot log above is the
self-test the firmware runs before the button task starts: it drives the signals
from outside the component tree and dumps the tree again, which proves the
bindings are live without needing a human to press anything.

```
I (362) rasen_aot: self-test: count=2 level=30
I (364) rasen_aot:   [label] "Count: 2"
I (364) rasen_aot:   [label] "CRC16: 24371"
I (364) rasen_aot:   [label] "Scaled: 30"
I (364) rasen_aot:   [bar] value=30
```

Pressing the physical buttons drives the signals, the observers fire, and the
labels re-render. The CRC16 shown is computed by the FireflyTS-compiled Tier 2
code on the device:

```
I (9320)  button 1 clicked -> count=3 level=0
I (9321)    [label] "Count: 3"
I (9321)    [label] "CRC16: 62402"
I (14685) button 0 clicked -> count=4 level=0
I (14686)   [label] "Count: 4"
I (14686)   [label] "CRC16: 30547"
I (15530) button 0 clicked -> count=5 level=0
I (15531)   [label] "Count: 5"
I (15531)   [label] "CRC16: 8163"
```

Every value matches an independent Python reference:

| count | device | reference |
| --- | --- | --- |
| 0 | 34064 | 34064 |
| 3 | 62402 | 62402 |
| 4 | 30547 | 30547 |
| 5 | 8163 | 8163 |
| 6 | 43894 | 43894 |
| 7 | 50438 | 50438 |

This is the whole chain running on real silicon: Tier 1 folded the tree to C,
the C ABI carried the call, Tier 2 computed the CRC in RISC-V, and the observer
pushed the result back into the label.

## 7. What is not yet verified

Stated explicitly, because "it compiles" is not "it runs on the board":

- **On-device execution.** Verified — see §6.4. The firmware was flashed to a
  FoloToy AI Passport (ESP32-C3 rev v1.1, 8 MB flash) and the UI was driven
  through the physical buttons.
- **Memory under load.** The observer pool is sized at 64 and the generated
  translation unit now carries a `_Static_assert` against the emitted count, so
  an overflow is a build error rather than a binding that never fires. What is
  not measured is the *runtime* cost of a large UI (LVGL invalidation, draw
  time) on the 240×320 panel.
- **Fonts.** `font_for_size` steps down through the sizes enabled in
  `lv_conf.h`. The AI Passport enables only Montserrat 14 and 20, so `text-2xl`
  renders at 20 px. Chinese text needs a CJK font, which the current
  `sdkconfig` does not enable.

## 8. Files

| Path | Role |
| --- | --- |
| `packages/lvgl/src/aot/style.ts` | Tailwind → style ops, compile-time |
| `packages/lvgl/src/aot/compile.ts` | component tree → C |
| `packages/lvgl/src/aot/jsx.ts` | JSX → factory calls (pass 0) |
| `packages/lvgl/src/aot/index.ts` | public AOT entry (`@rasenjs/lvgl/aot`) |
| `packages/lvgl/native/aot/rasen_aot.h` | runtime interface |
| `packages/lvgl/native/aot/rasen_aot.c` | signals, observers, style application |
| `packages/lvgl/bin/rasen-aot.cjs` | CLI: `rasen-aot build|check <entry.tsx>` |
| `packages/lvgl/src/aot/__tests__/` | 119 compiler + style tests |
| `packages/lvgl/src/__tests__/binding.test.ts` | 8 binding-model tests |
| `examples/lvgl-aot-ai-passport/` | complete two-tier firmware + build script |

## 9. Using it

```bash
# Report diagnostics without writing anything (CI gate)
rasen-aot check src/main.tsx

# Emit C
rasen-aot build src/main.tsx -o firmware/main/app_gen.c
```

The generated file exposes one function:

```c
void rasen_app_create(lv_obj_t *screen);
```

Call it once after LVGL is up. The firmware side is ~60 lines: BSP init, LVGL
init, keypad indev, and this call. There is no engine to start and no bundle to
load.
