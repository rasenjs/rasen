# The single-artifact pipeline

> One `.tsx` in, one `.S` out. No second compiler, no C ABI between two
> artifacts, no tier split.

## 1. Why this replaced the two-tier design

The first design split a Rasen application into two artifacts:

```
app.tsx  →  Rasen AOT compiler  →  app.c   ─┐
logic.ts →  FireflyTS           →  logic.S ─┴→  firmware
```

The split was **positional**: `build.sh` named one file for each compiler. It
had three problems, all of which showed up in practice.

**It was not a decision the compiler made.** Searching the AOT compiler for
`tier` finds two comments and no code. The real decision was two lines in a
shell script.

**It silently dropped code.** A file containing both a component and a logic
function compiled with exit code 0 and the logic function simply vanished:

```tsx
function crc16(data: number, len: number): number {
  let crc = 0xFFFF
  for (let i = 0; i < len; i++) { crc = crc ^ (data + i) }
  return crc & 0xFFFF
}
const App = () => <label>hi</label>
run(App)
```

```
wrote logic2.c (1 widgets, 0 signals)     ← exit 0, crc16 gone
```

**It could not be called.** The same function, called from the component,
failed with `dynamic text may only interpolate numbers and signals` — an error
that says nothing about the function being in the wrong file.

The split was also unnecessary. FireflyTS already compiles TypeScript to
RISC-V with modules, loops, closures, and tree shaking. What it cannot do is
JSX, because JSX is not TypeScript. So the only thing Rasen needs to contribute
is the JSX lowering.

## 2. The pipeline

```
app.tsx
   │
   │  rasen-lower          ← Rasen's whole contribution
   ▼
app.lowered.ts   app.lowered.styles.c
   │                    │
   │  FireflyTS         │  gcc
   ▼                    ▼
app.S              app_styles.o
   │                    │
   └────────┬───────────┘
            │  ld
            ▼
        firmware
```

Two files come out of the lowering, but they are not two tiers: they are one
program split by *language*, not by *responsibility*. The TypeScript half is
the code; the C half is the data. Neither can be written in the other's
language, and neither knows what the other contains.

## 3. What the lowering does

### 3.1 A component becomes a builder function

```tsx
const App = () => (
  <div class="flex p-4">
    <label>Count: {count.value}</label>
  </div>
)
```

```ts
export function App(root: number): void {
  const w0 = lv_obj_create(root)
  rasen_apply_style(w0, 0)
  const w1 = lv_label_create(w0)
  rasen_bind_label_int(w1, count, "Count: %d")
}
```

There is no props object, no render function, and no diff. A component is a
function that builds its subtree under a parent handle, and nesting is a call.
A component used twice is two calls — no instantiation, no identity, no
lifecycle.

### 3.2 `ref()` becomes a C-side handle

`ref(0)` is a build-time marker. The lowering turns it into
`rasen_signal_new(0)`, which returns a handle to a 12-byte C struct. Every read
becomes `rasen_signal_get(count)` and every write
`rasen_signal_set(count, …)`.

The `@rasenjs/reactive-signals` import is dropped once nothing uses it: the
package has no business on the device, and leaving the import in makes
FireflyTS try to resolve it and fail.

### 3.3 Text runs become bindings

Three shapes, in increasing cost:

| Source | Emitted | Cost |
|---|---|---|
| `<label>Hi</label>` | `lv_label_set_text(w, "Hi")` | none |
| `<label>Count: {n.value}</label>` | `rasen_bind_label_int(w, n, "Count: %d")` | 1 observer |
| `<label>CRC16: {crc16(n.value, 4)}</label>` | ``const r = () => lv_label_set_text(w, `CRC16: ${crc16(rasen_signal_get(n), 4)}`)`` + `rasen_observe(n, r)` | 1 observer + 1 closure |

The third form is what makes a Tier 2 call work without the compiler having to
understand it: the expression stays as written, and the C side calls the
closure once to seed the frame and again on every change.

`eliminateJsx` emits a text run as an array of parts — `["CRC16: ", crc16(…)]`.
An array of mixed strings and numbers has no meaning on a bare-metal target, so
the lowering restores the template literal it came from. FireflyTS compiles a
template literal with holes natively (`numStr` + `strCat`), which is why no
format string, `replace`, or per-shape C helper is involved.

### 3.3.1 Closures are handles, not function pointers

A FireflyTS closure carries its captured environment, so the runtime hands out
a boxed handle and dispatches through `ff$callA`. That has two consequences the
lowering has to handle:

- **The C side cannot call it directly.** `rasen_observe(sig, fn)` and
  `rasen_on_click_closure(obj, fn)` take the handle, keep it in a static slot,
  and call back through a C trampoline.
- **The collector cannot see the static slot.** Each handle is therefore also
  assigned to a module-level `export let __rasen_root_N: any`, which FireflyTS
  emits into `ff$gcRoots`. Without that, a collection between mount and the
  first change would free a closure the C side still holds.

### 3.4 `run(App)` becomes `main`

FireflyTS requires an exported `main` taking no parameters, and rejects a bare
top-level call. So `run(App)` becomes:

```ts
export function main(): void {
  App(rasen_screen())
}
```

`rasen_screen()` is a C-side accessor for the display's screen object. The
generated `main` asks for it rather than receiving it, because FireflyTS's
`main` cannot take arguments.

### 3.5 Externs are declared automatically

A `.tsx` that only uses JSX never mentions `lv_obj_create`. The lowering
collects every function the output calls and injects a `declare function` for
each one it recognises, skipping any the source already declared.

## 4. Static style hoisting

### 4.1 The problem

The naive lowering emits one setter call per style property:

```ts
rasen_style_pad(w, 0, 16)
rasen_style_pad(w, 1, 16)
rasen_style_pad(w, 2, 16)
rasen_style_pad(w, 3, 16)
```

Measured on RV32IMC, a six-property class costs **184 bytes of `.text` per
widget**, and the same instructions repeat for every widget sharing the class.

### 4.2 The fix

LVGL 9 has `LV_STYLE_CONST_INIT`, which builds a `const lv_style_t` whose
property array lives in `.rodata`:

```c
static const lv_style_const_prop_t props_0[] = {
    { LV_STYLE_PAD_TOP, { .num = 16 } },
    { LV_STYLE_PAD_BOTTOM, { .num = 16 } },
    { LV_STYLE_LAYOUT, { .num = LV_LAYOUT_FLEX } },
    { LV_STYLE_FLEX_FLOW, { .num = LV_FLEX_FLOW_COLUMN } },
    LV_STYLE_CONST_PROPS_END,
};
LV_STYLE_CONST_INIT(s_0, props_0);
```

One `lv_obj_add_style(w, &s_0, 0)` applies all of them. The same six properties
cost **12 bytes of `.text` per widget** plus one shared 160-byte table.

| | 10 widgets × 6 properties |
|---|---|
| Per-property calls | 1840 bytes `.text` |
| Static table | 280 bytes (10 × 12 + 160 shared) |

**85% smaller**, and the table is read-only: no RAM, no initialization code.

### 4.3 Why the table lives in C

FireflyTS cannot take the address of a static array. `take_ptr(TABLE)` compiles
to `lw t1, 0(t1)`, which loads `TABLE[0]` rather than the array's address:

```asm
la   t2, ff$m0$S0
lw   t2, 0(t2)      # TABLE[0], not &TABLE[0]
```

So the TS side cannot hand a table to C. It hands an **index**, and C resolves
it:

```ts
rasen_apply_style(w0, 0)
```

```c
void rasen_apply_style(lv_obj_t *obj, int styleId) {
    lv_obj_add_style(obj, rasen_style_table(styleId), 0);
}
```

### 4.4 One table per element, not per class

LVGL styles are additive: a later `add_style` overrides only the properties it
sets. So `class="flex p-4"` as two tables would need two calls and would leave
the first table's properties in place. Merging the classes into one table is
semantically identical and costs one call.

Identical class strings share one table, keyed on the raw string. `"flex p-4"`
and `"p-4 flex"` produce two tables — normalizing would need a canonical
ordering, and the duplicate is cheaper than getting the semantics wrong.

### 4.5 Fonts are guarded

A font symbol only exists when the build enabled it, so the property is
guarded:

```c
#if LV_FONT_MONTSERRAT_20
    { LV_STYLE_TEXT_FONT, { .ptr = &lv_font_montserrat_20 } },
#endif
```

A missing font leaves the property out entirely rather than pointing at an
undefined symbol — the label then renders in LVGL's default font, which is what
the runtime `font_for_size()` fallback does.

## 5. What FireflyTS needed

`declare function` did not work in normal source: `tsparse.ts` returned `[]`
for a `TSDeclareFunction`, so a Tier 2 function could not call any host API.
The change:

| File | Change |
|---|---|
| `src/frontend/ast.ts` | `func` statement gains `extern?: boolean` |
| `src/frontend/tsparse.ts` | `TSDeclareFunction` in normal source produces an extern function |
| `src/ir/ir.ts` | `IRFunction` gains `extern?: boolean` |
| `src/ir/lower.ts` | propagates the flag |
| `src/frontend/linker.ts` | extern functions are not mangled — the symbol name is the source name |
| `src/backend/*/codegen.ts` | extern functions emit no definition, only calls |

Verified: `declare function lv_obj_create(parent: number): number` produces
`call lv_obj_create` with no local definition, and links against a C object
that provides it.

### 5.1 The ESP32-C3 runtime was missing two pieces

Both surfaced only when a template literal with a hole reached the linker:

| Missing | Why it mattered | Fix |
|---|---|---|
| `runtime/esp8266/str.c` not in the C3 build | `numStr` / `strCat` are what a template literal compiles to, so `` `Count: ${n}` `` failed to link | added to `scripts/build-flash-c3.sh` with `-DFF_STR_HEAP=1` |
| no libc at all (`-nostdlib`) | `str.c` calls `strlen`; `heap.c` calls `memcpy` / `memset` / `strcmp` | new `runtime/esp32c3/libc.c` with exactly those primitives |

`str.c` lives under `runtime/esp8266/` for historical reasons but is
target-independent; the C3 track simply never linked it because nothing had
needed string building before.

### 5.2 The device runs under ESP-IDF, not bare metal

The first attempt drove the panel from a bare-metal program with a hand-written
SPI driver. The panel stayed black through every variation — correct register
offsets, the vendor init table, backlight on — because the ST7789P3 needs the
board's own bring-up: `bsp_display_init()` configures SPI2 through the GPIO
exchange matrix, runs the vendor init table, and sets up the LEDC backlight.
Reimplementing that is not a matter of copying a few registers.

The working configuration is an ESP-IDF component that keeps the BSP and adds
only the UI:

```
app.tsx ──rasen-lower──▶ app.ts ──FireflyTS──▶ app.S
                                              app_styles.c
                                              rasen_aot.c
                                              aot_main.c   ← bsp_display_init()
                                              ff_port.c    ← heap + stack hooks
```

`aot_main.c` calls `bsp_display_init()` / `bsp_lvgl_init()`, takes the LVGL
lock, and calls the generated `rasen_main()`.

### 5.3 Three FireflyTS issues this exposed

All three are in how FireflyTS compiles a function-local of an arrow function:

| Symptom | Cause | Fix in the lowering |
|---|---|---|
| `rasen_bind_label_int` received a pointer-shaped garbage value | a `const` local is boxed into a closure cell and read back through a stack slot that collides with the next call's argument slots | signals and widget handles are emitted as module-level `export let`, which FireflyTS reads directly |
| `ff$dynBoxI32` spun forever | `export let x: any` takes the dynamic boxing path | declare them `number` |
| `lv_obj_invalidate` spun until the task watchdog fired | `lv_label_set_text_fmt` goes through LVGL's own printf, which does not terminate in this configuration | format `%d` by hand and call `lv_label_set_text` |

The heap also needed a port: `runtime/gc/heap.c` takes its bounds from linker
symbols (`_heap_start` / `_heap_end`) that ESP-IDF does not define, so the first
allocation wrote to address 0. `ff_port.c` supplies the range through
`ff_heap_lo()` / `ff_heap_hi()` instead, and `patch-heap.py` rewrites the two
references on the way into the build.

### 5.4 Signals are handles, and they live in a static pool

`rasen_signal_new` returns a handle, and the generated code stores it in a
module-level `number` global. Two consequences that are easy to get wrong:

- **`&count` is the address of the handle, not of the signal.** C code that
  wants to write a signal has to convert the handle back to a pointer
  (`(rasen_signal_t *)(intptr_t)count`). Passing `&count` writes through a
  pointer to the handle variable and silently does nothing.
- **A heap-allocated signal is invisible to the collector.** FireflyTS only
  emits `ref`-typed globals into `ff$gcRoots`, and a `number` global is not
  one, so a signal allocated with `ff$new` is freed on the first collection and
  the observer list dangles. Signals therefore come from a static pool sized by
  `RASEN_AOT_MAX_OBSERVERS`; the count is known at build time and a few dozen
  bytes of `.bss` is cheaper than a root table.

### 5.5 Closure parameters must be `any`

A closure is a `ref`. Declaring the parameter `number` makes FireflyTS convert
the handle with `ff$dynToI32`, which turns a heap pointer into an integer; the
C side then calls a data address and the chip faults with `Instruction access
fault`. Every function that receives a closure — `rasen_observe`,
`rasen_on_click_closure`, `rasen_on_change_closure` — declares that parameter
`any`, which passes the `ref` through unchanged.

The closure itself must also be a module-level binding, not a function-local:
a local is boxed into a cell, and FireflyTS passes the *cell* where the handle
is expected.

### 5.6 The C3 console is USB Serial/JTAG

The board has no UART bridge: `/dev/cu.usbmodem*` is the chip's **USB
Serial/JTAG** peripheral, not a USB-UART adapter. That matters because GPIO20/21
are UART0's RXD/TXD *and* the panel's DC/backlight, so a program that drives the
display has already taken the UART pins — and UART0 would not reach the host
anyway.

The peripheral needs no pin muxing and no PHY bring-up: it is hard-wired to the
USB PHY and the ROM leaves it configured. Writing `ep1` and setting `wr_done`
is the whole protocol:

```c
while (!(EP1_CONF & (1u << 1))) { }   // serial_in_ep_data_free
EP1 = byte;
EP1_CONF = 1u << 0;                   // wr_done
```

**The wait must be bounded.** `serial_in_ep_data_free` only returns to 1 once
the host has read the previous packet. With no host attached — a bare board, or
a terminal that has not opened the port yet — it stays 0 forever, so an
unbounded spin hangs the program on its first `print`. ESP-IDF's panic handler
caps the same wait at 50 ms and drops the byte; `runtime/esp32c3/gpio.c` does
the same, which turns "no console" into "no output" instead of "no boot".

### 5.3 What FireflyTS did *not* need

Template literals with holes, closures capturing locals, closures passed to a
`declare function`, and `export let` as a GC root all already worked. The
earlier `"CRC16: %d".replace(/%d/g, () => String(…))` workaround was
unnecessary — the lowering now emits the template literal directly.

### 5.7 Erasure is a TS→TS rewrite, and hoisting is optional

The pipeline never writes C for reactivity. Erasure rewrites a module into
ordinary TypeScript, and the binding API it targets is a real TypeScript module
(`packages/lvgl/src/aot/runtime.ts`) that FireflyTS links like any other import.

```
app.tsx ──eliminateJsx──▶ factory tree
        ──erase(adapter)──▶ app.ts        ← ordinary TypeScript
        ──FireflyTS──────▶ app.S          ← C handling lives here
```

That shape has a consequence worth stating plainly: **static hoisting is
optional**. The un-hoisted output is the reference implementation, and it works.

| | un-hoisted (`--no-hoist`) | hoisted (default) |
|---|---|---|
| constant | `setText(w, "Hi")` | `setText(w, "Hi")` |
| one cell + format | `render = () => setText(w, \`Count: ${get(n)}\`)`<br>`bindText(w, render, n)` | `bindInt(w, n, "Count: %d")` |
| several cells | `render = () => …`<br>`bindText(w, render, a, b)` | same |

Both produce the same widget tree and the same behaviour. The hoisted form is
smaller (0x8ea50 vs 0x8ebf0 on the reference app) because it avoids a closure the
collector has to trace. That is a performance decision, not a semantic one, which
is what makes it safe to add — and it is the same relationship the DOM already
has between `bindText` and `template()`.

### The binding API is the same shape on both hosts

`@rasenjs/dom` exposes `bindText(node, getter)`. `@rasenjs/lvgl` exposes
`bindText(widget, render, ...cells)`. The call site is the same; only the body
differs, because one has a runtime and the other has a C observer pool.

```ts
// packages/lvgl/src/aot/runtime.ts — policy, in TypeScript
export function bindText(widget: number, render: () => string, ...cells: number[]): void {
  setText(widget, render())
  for (let i = 0; i < cells.length; i++) rasen_observe(cells[i], render)
}
```

The C side (`rasen_aot.c`) is mechanism only: a static observer pool, a linked
list, a synchronous notify. Nothing in the TypeScript knows about FireflyTS, and
nothing in the C knows about the compiler.

### The adapter is concrete, not abstract

An `EraseAdapter` has six methods: three recognition rules (`read`, `write`,
`declare`) and three rewrites (`toRead`, `toWrite`, `toDeclare`). There is no
plan object and no phase boundary to get wrong — the pass turns one expression
into another expression.

The two flavours of the same library show why the rewrite has to be the host's:

| adapter | `x.value` becomes | because |
|---|---|---|
| `signalsEraseAdapter` (DOM) | `x.value` | the runtime object *is* the ref |
| `signalsEraseLvglAdapter` | `get(x)` | a cell is a C-side handle, not an object |

The DOM flavour is nearly the identity, which is the honest answer: a host with a
runtime needs very little erasure. The LVGL flavour is the one that does real
work.

### A format is only safe when the hole *is* the cell

`` `Count: ${n.value}` `` and `` `CRC: ${crc16(n.value)}` `` both read exactly one
cell, but only the first can be formatted as `%d`. Formatting the second would
print the cell instead of the checksum, so the hoisted path requires the hole to
be the read itself.

### Dependency collection is conservative on purpose

`collectCellDeps` walks the AST structurally, so `flag ? a.value : b.value`
subscribes to all three. That is the right choice for a build-time analysis: the
alternative is to miss a dependency and never update. A runtime tracker can be
precise because it observes which branch actually ran; a compiler cannot.

### Adding a reactive library

Implement `EraseAdapter` and export it. Nothing in the compiler or in any host
changes. A callable-ref library reads `count()` instead of `count.value`; a
TC39-signals library reads `count.get()`. The test suite covers this with a
second adapter that shares no spelling with the first.

### Style hoisting is post-processing, and it is optional too

A style class is not a reactive fact — it is a property of the tree — so it does
not go through erasure. It goes through two stages, and only the second is C:

| stage | input | output | language |
|---|---|---|---|
| **resolve** | `"p-4"` | `[{ prop: 'LV_STYLE_PAD_TOP', value: '16', kind: 'num' }, …]` | TypeScript |
| **emit C** | those records | `const lv_style_t` in `.rodata` | C |

Stage 1 is host-independent data. Stage 2 is post-processing, and it is the one
place Rasen writes C — because a `const lv_style_t` is a compile-time
initialiser in LVGL's own data model, so there is no TypeScript that could
express it. This is the same shape `@rasenjs/react-native` uses for `tw`: resolve
the vocabulary at build time, emit the target-specific form separately.

**Both forms are emitted from the same records**, so hoisting is a call-site
decision rather than a build-system one:

```ts
applyStyle(w, 0)      // hoisted: one lookup, zero RAM, 85% smaller
applyStyle(w, 'p-4')  // un-hoisted: resolved at runtime, no initialiser needed
```

The C file carries both:

```c
/* hoisted */
static const lv_style_const_prop_t props_0[] = {
    { LV_STYLE_PAD_TOP, { .num = 16 } },
    LV_STYLE_CONST_PROPS_END,
};
LV_STYLE_CONST_INIT(s_0, props_0);

/* un-hoisted */
static const rasen_style_op_t named_ops_0[] = {
    { .kind = RASEN_STYLE_PAD, .pad_side = RASEN_PAD_TOP, .value = 16 },
};
```

`rasen_style_apply_named(obj, "p-4")` walks the second table and applies the
properties one by one. It is slower and larger, but it works — which is what
makes hoisting optional rather than mandatory.

### Hoisting only covers what it can

`toStyleOp` returns null for a property the flat `rasen_style_op_t` struct has no
field for. That is the honest answer rather than a silent drop: the hoisted form
still carries it, and the runtime-resolved path simply does not apply it. This is
the "hoist what can be hoisted" rule — the parts that cannot still work, they
just work less well.

### 5.8 There is no touchscreen, so focus is the input model

The board has three ADC-ladder buttons and no touch panel. That makes focus
navigation a requirement rather than a nicety: a button that is not in the focus
ring can never be pressed.

The lowering emits `focusAdd(w)` for every interactive widget in tree order —
`button`, `slider`, `lvSwitch`, `arc` — and nothing for a label or a bar, because
there is nothing to do to them. LVGL's own group machinery owns the ring and the
wrap; the button bridge only maps the three physical keys onto it:

| button | action |
|---|---|
| UP | `rasen_focus_prev()` |
| DOWN | `rasen_focus_next()` |
| OK | `rasen_focus_activate()` |

Activation sends `LV_EVENT_CLICKED` to the focused widget, which is the same
event a touchscreen tap produces — so a handler written for touch works here
unchanged. That is what keeps the input model out of the component: the `.tsx`
says `onClick`, and whether the click came from a finger or a button is the
host's business.

### 5.9 Two lowering bugs this example exposed

**A block-bodied helper was not folded.** `const batteryPct = () => { const soc =
battery.value; return (soc + …) / 2 }` is a pure function of two signals, but
`inlineHelpers` only folded expression bodies, so the analysis saw an opaque call
and recorded no dependency — the binding never updated. `foldBlock` now handles
`const …; const …; return expr`, substituting each binding into the next. A loop
or an early return still disqualifies the block, because folding those would
change behaviour.

**A compound assignment lost its nested read.** `page.value = (page.value + 1) % 3`
rewrote the left side but printed the right side raw, leaving `.value` on a plain
number handle. `rewriteDeep` now walks the right-hand side before printing it.

### 5.10 The bugs the canvas found

The canvas is the first code in this project that passes strings, objects, and
callbacks across the AOT boundary at once, and it exposed five FireflyTS bugs
that the widget-only examples never reached.

**A `str` field was not treated as a reference.** The object-literal refmask, the
`new` refmask, and the field-store barrier all tested `ft === "ref"`. A `str`
field is also a heap pointer, so `fillStyle` / `strokeStyle` / `font` /
`textAlign` / `textBaseline` were left out of the mask and the collector freed
strings that were still reachable. All three sites now test
`ft === "ref" || ft === "str"`; the mask went from `-509` to `-49` (`0x3FCF`).

**`ff$dispatch` dropped the fourth argument.** `ff$call(clo, a, b, c, d)`
forwards six arguments, but `ff$dispatch` declared `nParams: 5` and `emitRun`
passed only `ldParam(1..4)`. `fillRect(x, y, w, h)` therefore lost `h`. Fixed to
`nParams: 6` and `ldParam(1..5)`.

**An interface-typed return demoted the object to dictionary form.** A field
read compiled to `ff$dictGetStr` while the object literal was a fixed-layout
`ff$new`, so the read landed on the dict's key array — `textAlign` came back as
the bytes of `"left"` interpreted as a pointer. The culprit was `taintClassOf`
at the `return` statement: it demoted the class whenever the return type was
`ref`, even when the annotation named a concrete interface. `sema.ts` now tracks
`curRetRefClass` (saved and restored in closure, function, and class-method
scopes) and only taints when the return type is `any`, or `ref` with no concrete
class.

**A `null` child crashed the mount.** `{alive === 0 ? <text/> : null}` puts
`FF_NULL` (`0x7ffffffd`) into the children array, and the host called `mount` on
it unconditionally, jumping into `ff$call` with a garbage closure. The host now
skips `null` / `undefined` children.

**A callback was assumed to be a C function pointer.** `rasen_canvas_schedule`
took `void (*cb)(void)` and called it directly, but FireflyTS boxes a function
used as a value into a closure object whose first word is a magic number. The
call jumped to `0x3fc96d98` in the data segment. The C side now holds `void *`
and dispatches through `ff$call`.

**A method-shorthand literal was lowered to a dictionary under a static
annotation.** This is the one that took the longest, and it is the root cause of
the whole `0x00040030` family. `tsparse` lowers every object literal containing
a method shorthand to `dictlit`, because a shorthand method's `this` needs a
dynamically bound receiver. But when the annotation names a known interface the
layout is static, and the literal stayed a dict while the variable carried a
`refClass`. `o.m` then emitted `ldFld` with a layout index and read the dict's
header word — `0x4000002B` — and the call jumped into it. `sema.ts` now has
`staticLayoutOf`, which restores a static-key `dictlit` to an `objlit` and moves
its shorthand methods to the closure-field track (`ff$call` carries no receiver,
so `this` is captured). Both the `let` path and the assignment path use it.

Three smaller bugs fell out of the same investigation:

- **Nested object literals were not seeded.** `ctx: { width, height }` inside an
  annotated literal stayed a dict, so `o.ctx.width` read the dict header.
  `validateObjlit` now recurses when the field annotation names a known
  interface.
- **Interface method-slot arguments were not seeded.** `rc.addRoot(root)` passed
  a literal that fell to the dict track. The `vfsig` path now calls
  `seedArgObjlit` with the field's `fn` annotation.
- **A function's return annotation did not carry its class.** `getRenderContext(ctx):
  RenderContext` lost the class, so `rc.requestRedraw()` compiled to
  `ff$dictGetStr` + `ff$callM` instead of `ldFld` + `ff$call`. `retRefClass` is
  now set from the annotation — except for `any`, which is the "no class
  information" annotation and would otherwise make the promise shims
  (`p.then` / `p.catch`) think they had a static layout.

**`declare` is a reserved word to the transpiler.** `sema.ts` had a local helper
named `declare`, and Bun's TypeScript transpiler deletes `declare(...)` calls as
type declarations. `declareLetsForInfer` therefore never registered `let`
bindings, and any `let` inside an object-literal method body was invisible
("未定义的标识符 'sum'"). Renamed to `declareVar`; five previously-failing tests
pass. Never name a runtime function `declare`, `type`, `interface`, `namespace`,
`module`, `abstract`, `readonly`, `keyof`, `infer`, `is`, `asserts`, `satisfies`,
or `unique` in a `.ts` file.

**Identity-only builtins demoted a class.** `roots.indexOf(node)` passes a class
instance to a `ref` parameter with no `refClass`, and `taintClassOf` demoted the
whole class to dict allocation — even though `indexOf` only compares the
reference and never stores it. `ff$arrIndexOf` / `ff$arrLastIndexOf` /
`ff$arrIncludes` are now exempt.

### 5.11 A diagnostic that lied

`ESP_LOGI("rasen_canvas", "fill_rect %.0f,%.0f %.0fx%.0f", x, y, w, h)` printed
`0x1`, `nan`, `3fcb60b4`, `2147483645`. `%.0f` demands a `double`; `int32_t` was
passed, and varargs undefined behaviour invented the rest. Several turns went
into chasing those values before the format string was audited — the parameters
had been correct the whole time. The log now uses `%d` with `(int)` casts.

## 6. Canvas: LovyanGFX nested inside LVGL

LVGL owns the panel, so a canvas cannot take the SPI bus. The nesting is the
other way round: LVGL holds an `lv_canvas` object, and LovyanGFX draws into that
object's pixel buffer through an `LGFX_Sprite` that wraps it.

```
ST7789P3 panel
  └── LVGL display (flush callback owns SPI)
        └── lv_canvas  (240x320, RGB565, banded)
              └── LGFX_Sprite  (wraps the band buffer)
                    └── LovyanGFX draw calls
```

`LGFX_Sprite::setBuffer` takes the buffer LVGL allocated, so there is one
allocation and no copy. After drawing, `lv_obj_invalidate` asks LVGL to blit the
buffer to the panel — drawing and blitting stay separate because LVGL must not
be written to from inside a draw callback.

**RGB565, in bands.** A full 240x320 RGB565 buffer is 153,600 B and the largest
contiguous heap block on this board is 114,688 B, so one allocation cannot hold
a frame. The surface therefore holds one band at a time and the scene is drawn
once per band; two bands of 240x160 fit comfortably. Banding is invisible to the
app, which still draws against the full 240x320 area — see *Colour, banding, and
the heap ceiling* below for the measurements and the design.

An earlier revision used L8 to fit a whole frame. That was both grey and slow:
LVGL has no I8 blend path, so it converted 76,800 grey pixels to RGB565 on every
refresh, and that conversion alone was 49.7 ms of the frame.

### The canvas API

`<canvas>` is a real component in `packages/lvgl/src/aot/canvas-host.ts`, and the
context in `canvas.ts` mirrors the DOM `CanvasRenderingContext2D`:

| DOM | here |
|---|---|
| `fillRect`, `clearRect`, `strokeRect` | same |
| `beginPath`, `moveTo`, `lineTo`, `arc`, `rect`, `closePath` | same |
| `fill`, `stroke` | same |
| `fillText`, `measureText` | same |
| `save`, `restore`, `translate`, `scale`, `rotate`, `transform` | same |
| `fillStyle`, `strokeStyle`, `lineWidth`, `globalAlpha`, `font`, `textAlign`, `textBaseline` | same |

There is no frame prop. The canvas owns its own clock and redraws when the
scene is dirty, exactly as the DOM one does — a prop that reads a signal is
re-evaluated on every draw, so the tree animates without anyone asking it to.

An animation asks for a frame the way a browser one asks for
`requestAnimationFrame`:

```tsx
import { requestFrame } from '@rasenjs/lvgl/host'

function loop(now: number): void {
  advance(now)       // write the signals
  requestFrame(loop) // re-arm
}
requestFrame(loop)
```

The callback is given the clock, like the browser's: `requestAnimationFrame`
passes a timestamp because the thing that scheduled the frame is the only one
that knows when it happened. An app that has to declare its own
`declare function uptime_ms()` is an app restating a host fact — and on a
FireflyTS target it is also a duplicate, since `millis()` is already a builtin.
The host reads the panel clock once per frame and hands it over.

The callback runs once per frame, before anything is drawn, so a signal it
writes is on screen in the same frame. It is deliberately *not* a scene node: a
node is visited once per band, and a simulation stepped three times per frame
runs at three times its intended rate.

The surface size comes from the host for the same reason:

```tsx
import { screenWidth, screenHeight } from '@rasenjs/lvgl/host'

const W = screenWidth()  // 240 on this board, whatever it is on the next
const H = screenHeight()
```

`240x320` is a property of the panel being driven, not of the app; a scene that
restates it is a scene that breaks on the next board.

Input is not on the canvas at all, and the framework does not name the board's
inputs either.

A canvas is a drawing surface; it does not know what a button is. Putting
`onClick` on it would mean synthesising a pointer the board does not have, and
every canvas would restate the device's capabilities. But naming the buttons in
the framework is the same mistake one level up: a three-button ADC ladder, a
touchscreen and a rotary encoder are all "input", and which one a board has is
the board's business.

So the channel carries the platform's own `(code, event)` pair and the app
decides what it means. The subscription is not a Rasen API at all: FireflyTS's
`CALLBACKS` registry already owns the weak-symbol contract a C driver uses to
reach a TypeScript function, so `onInput` is declared there and the app
registers a handler:

```ts
import { onInput } from 'fireflyts'

// This board's vocabulary, matching `bsp_btn_t` in its BSP.
const BUTTON_UP = 0
const BUTTON_OK = 2
const EVENT_PRESS = 0

onInput((code: number, event: number): void => {
  if (event !== EVENT_PRESS) return
  if (code === BUTTON_UP || code === BUTTON_OK) flap()
})
```

The import is what makes the name non-magic: it says where `onInput` comes
from, and the call says the platform is what calls it. A bare
`function onInput(...)` works too, but reads as an ordinary module-local
function; exporting it is worse, because `export` means "for another module to
import", which is a different thing.

The call is not a runtime registration. The handler *is* the entry point, so
FireflyTS rewrites the call into the function declaration the driver resolves —
no closure, no slot, no GC root. An arrow or function literal becomes the entry
point directly; a named function is forwarded to, which costs one call per event
and keeps the handler reusable. Registering anywhere but at module scope is an
error, because a call inside a function body would never become a symbol.

The driver probes `extern void onInput(int32_t, int32_t) __attribute__((weak))`
and forwards the event only when the symbol resolved, so an app that does not
register costs nothing and the focus ring keeps the buttons — which is what
makes a paged UI usable with three buttons and no touchscreen. A game wants UP
to flap, not to tab to the next widget.

The codes are the board's, declared by the app, because a three-button ADC
ladder, a touchscreen and a rotary encoder are all "input", and which one a
board has is the board's business — not the canvas's, and not the framework's.

### Why the handler's state is at module scope

A component's body is replaced by the builder the lowering emits, so whatever a
component declares is local to that builder. An entry point cannot be: the
driver calls `onInput` by name, from outside any component. So `ref()` means at
module level exactly what it means inside `com` — `export let x: number` in the
output, one `signal()` created in `main`, and every `.value` rewritten to
`get`/`set`. The component is left with nothing but the tree.

### A press is one event, and it is the press

The BSP reports `BSP_BTN_PRESS` on the way down and `BSP_BTN_CLICK` on the way up,
and the two are not interchangeable:

- **`CLICK` only fires if the button comes back up inside `BSP_BTN_SHORT_PRESS_MS`
  (180 ms).** Hold it longer and the BSP reports `LONG` instead — no `CLICK` at
  all. Forwarding only `CLICK` made UP feel dead: a quick tap worked, anything
  held did nothing.
- **A game wants `PRESS`.** It is the low-latency edge, and it is the one the
  player expects to act on.
- **Focus navigation wants `CLICK`.** Acting on `PRESS` would move the ring on
  the way down and again on the way up.

So the bridge dispatches exactly one of them, chosen by whether the focused
widget is a key sink:

```c
const bool sink = rasen_focus_is_key_sink(rasen_focus_focused());
if (sink) {
    if (is_press) (void)rasen_focus_key_sink(rasen_focus_focused(), key);
} else {
    /* focus_prev / focus_next / focus_activate */
}
```

`rasen_focus_is_key_sink` exists because `rasen_focus_key_sink` dispatches the
key as a side effect. Asking "is this a sink?" through the dispatching call sent
the key twice per physical press — once for `PRESS`, once for `CLICK` — and every
tap flapped twice, which read as the bird jumping on its own.

### Do not touch the ADC from a button callback

`bsp_button_read_mv()` looks harmless and is not. It shares the one ADC oneshot
handle with the button driver's polling, and calling it from inside the button
callback — which runs on the shared `esp_timer` task — corrupts the sample the
driver is about to decode. The symptom was a phantom `PRESS` every ~400 ms with
`mv=5` (the released state is ~2733 mV), which the `{0, 150}` window decoded as
UP. The bird flapped on its own with nobody touching the board.

The same trap applies to any diagnostic that reads hardware from a callback: log
the event, not a fresh measurement of the thing that produced it.

### The frame clock

Two things want the next frame. An animation registered with `requestFrame`
wants every frame until it stops re-arming. The reactive path is the other case:
a scene that marked itself dirty sets a pending frame, and that stops on its own
once the scene settles.

Gating the re-arm on the pending frame alone is a trap. `RenderContext.requestRedraw`
draws synchronously and never marks the scene dirty, so the first tick consumed
the pending frame that `addRoot` had set, the second found nothing, and the loop
stopped — the game froze on its opening frame with no error anywhere.

The timer's period is 1 ms, and it must not be 0. A period of 0 makes
`lv_timer_handler` return 0, so the BSP's LVGL task never delays: it spins, the
idle task never runs, and two things break silently. The task watchdog fires
every 5 s, and the button driver's initialisation — which runs from a task that
never gets scheduled — never completes, so `rasen_btn: ready` is missing and the
buttons are dead. The frame rate looks *better* while this is happening (25.6 fps
against 21.2) because the CPU is saturated. One millisecond costs ~3 ms of idle
per frame and keeps the system healthy.

### The frame callback runs once per frame, not once per band

The band loop calls the scene traversal once per band, so **every node in the
tree is visited three times per frame**. A callback that ran with the traversal
therefore stepped its simulation three times at three times the intended rate —
a flap was spent before the pixels reached the panel, and the button looked dead.

It used to be a scene node, and every author had to write
`if (currentBand() !== 0) return` to stop it. Banding is the host's own
implementation detail — the app draws against `width` x `height` and never sees
a band — so the callback is now called from `frameTick` itself, once, before the
band loop starts.

The consequence is that it cannot paint: painting belongs to the declarative
tree, which is the one thing drawn for every band.

### Simulate on a fixed step, not on the frame interval

The panel runs at ~28 fps, so a frame is ~36 ms. Scaling the physics step by that
interval makes the game's behaviour depend on the render rate, and at 28 fps a
single step moved the bird 2.1x as far as the 60 Hz design intended.

Accumulate real time and run whole 16.67 ms steps instead:

```tsx
let elapsed = now - lastMs
lastMs = now
if (elapsed > 250) elapsed = 250   // a stall must not replay hundreds of steps
accMs = accMs + elapsed
while (accMs >= 17 && steps < 8) {
  accMs = accMs - 17
  step(100)                        // dt is always one 60 Hz frame
  steps = steps + 1
}
```

The remainder is carried, so the average rate stays exact, and the step cap bounds
the work after a stall. Measured: an autopilot survives at 20, 28, 30 and 60 fps
with identical constants, where the frame-scaled version died within a second at
every rate.

### Text alignment

`fillText` reads `textAlign` from the context, and the C side maps it onto a
LovyanGFX text datum. A centred call passes `x = width / 2`, so leaving
`textAlign` at its `left` default draws the string off the right edge: the
prompt is painted, the pixels are outside the surface, and the screen shows an
empty box. Set `textAlign` before every centred `fillText`.

### The canvas host imports `@rasenjs/canvas-2d`

It used to keep a local reimplementation (`canvas-2d.ts`) because three
constructor/field syntax rules were outside the AOT subset. Those are fixed, and
the copy is gone: `canvas-host.ts` imports `createRoot`/`createNode` from
`@rasenjs/canvas-2d/src/node`, `getRenderContext` from
`@rasenjs/canvas-2d/src/render-context`, and the types from
`@rasenjs/canvas-2d/src/types-core`.

The imports use deep `src/` paths rather than the package entry point. The entry
re-exports `./components`, `./utils` and `./types`, which pull in
`@rasenjs/assets` and the spine renderer — a much larger surface than the scene
tree the device uses. FireflyTS resolves whatever is imported, so importing
three files directly keeps the artifact to what it actually runs.

The host supplies the two things the package asks of a host: a `Context2D`
implementation (`canvas.ts`) and a frame scheduler (`scheduleFrame`). Everything
above that — node traversal, `draw(ctx, drawChildren)`, dirty propagation — is
the shared package, so a component written against it compiles unchanged.

### Colour, banding, and the heap ceiling

The surface is RGB565. It has to be: LVGL 9.6's software blend has no I8 case,
so a palette-indexed canvas cannot be blended at all, and the earlier L8 surface
was not merely limited to grey — it made LVGL convert 76,800 L8 pixels to RGB565
on every refresh, which measured 49.7 ms of the frame.

A full 240x320 RGB565 frame is 153,600 B, and no single heap region on this
board can serve that block:

```
heap_caps_print_heap_info (at canvas creation):
  3FCC0000 len 116496  free 115624  largest 114688   <- Retention RAM
  3FC97DC0 len 164416  free  40736  allocated 122036 <- main RAM (BLE/WiFi)
  total    free 174272 largest 114688
```

The two regions never merge, and 116 KB already fails at the first line of
`app_main` because BLE and WiFi allocate before the app runs. Making the
FireflyTS heap a `malloc` instead of a `.bss` array did not change `largest`
either. So the canvas allocates one band and runs the scene once per band:

- `rasen_canvas_create` tries `band_h = h`, then halves until `calloc` succeeds
  — two bands of 240x160 (76,800 B) on this board.
- `rasen_canvas_band(c, i)` sets the logical origin; every primitive clamps to
  the band, so the app still sees one 240x320 surface.
- `canvasBandCount`/`selectCanvasBand` in `canvas.ts` expose that to
  `frameTick`, which loops bands and invalidates after each one.

Banding is not something the Canvas 2D API provides, and it should not be: the
API describes *what* to paint and never *how pixels reach the panel*. `flappy.tsx`
is identical to a browser version; the whole mechanism lives in the host. Note
also that LVGL already renders in bands (`BSP_LVGL_DRAW_BUFFER_LINES`) — the
original defect was registering the canvas as one full-surface image, which
forced a full-frame allocation LVGL had not asked for.

### Why the bands bypass LVGL

The bands share one buffer, so a band's pixels must reach the panel before the
next band overwrites them. Routing that through an `lv_canvas` widget does not
work, and the failure is intermittent rather than obvious:

- `lv_obj_invalidate` only marks dirty. LVGL's own display refresh timer runs
  from the same `lv_timer_handler`, and if it fires after the band loop it
  repaints a strip from pixels that now belong to the other band. The symptom
  was a coloured bar flickering across the text at the boundary — sometimes
  present, sometimes not, depending on timer order.
- Refreshing synchronously with `lv_refr_now` inside the frame timer is a
  re-entrant call into the refresh path from a timer callback. It measured
  52-86 ms per frame and still raced.
- Per-band buffers would remove the sharing, but the total is a full frame
  (153,600 B) and the largest contiguous block is 114,688 B. Measured: 8 bands
  of 19,200 B only got 6 allocated.

So `rasen_canvas_flush` calls `esp_lcd_panel_draw_bitmap` directly. The BSP
exposes the panel for exactly this (`bsp_display_panel()`, "想直接
esp_lcd_panel_draw_bitmap 画,或接 LVGL 以外的 GUI 时用"). The band widgets are
plain `lv_obj`s now — transparent, borderless, never painted by LVGL — and exist
only to take focus and give the host something to reparent.

The transfer is asynchronous, so the flush yields for one tick before the next
band reuses the buffer. Taking over the panel IO's completion callback to wait
on a semaphore instead deadlocks the BSP's LVGL port, which owns that callback
for its own flush.

### Two buffers, three bands

One buffer forces the flush to wait out the whole SPI transfer before the next
band can draw: 9.4 ms of idle CPU per band, measured. Two buffers let band `i`
draw while band `i - 1` is still on the wire, and the flush itself then costs
0.27 ms — it only queues the transfer.

Two full bands would be 153,600 B against a 114,688 B largest block, so the
band height is chosen to fit two buffers:

| Bands | Buffer each | Two buffers | Result |
|---|---|---|---|
| 2 | 76,800 B | 153,600 B | allocation fails, falls back to 4 |
| 3 | 51,360 B | 102,720 B | **fits** |
| 4 | 38,400 B | 76,800 B | fits, but draws the scene 4 times |

Three is the measured optimum: 22.2 fps at four bands, 27.7 at three. The
allocation loop starts at `h / 3` and halves if that does not fit, so the count
is discovered rather than assumed.

### The buffer alternates on a counter, not on the band index

With an odd band count, `band_index & 1` agrees with a running counter inside a
frame and disagrees across one: the last band of frame N and the first band of
frame N+1 both land on buffer 0. Only the 1 ms timer period separated them, and
the transfer of the last band takes ~5.1 ms (51,360 B at 80 MHz), so the next
frame drew the sky into that buffer and byte-swapped it in place while the SPI
DMA was still reading it. The bottom strip showed torn rows in whatever colour
the half-written bytes happened to be — a blue and black band flickering at the
foot of the screen.

A running counter keeps every reuse two bands apart, which is ~14 ms of drawing
against a ~5 ms transfer. Measured with a probe that flags a buffer being
redrawn within 6 ms of its flush:

| Rule | Races per 60 frames | Shortest reuse gap |
|---|---|---|
| `band_index & 1` | 60 | 632 µs |
| running counter | 0 | never under 6 ms |

The margin is the drawing time, so it shrinks if the scene gets cheaper. If a
band ever draws in under ~5 ms, the reuse distance stops covering the transfer
and the flush has to wait for the panel instead.

### Arc segment count

`arc` used a fixed 48 segments per turn. At the bird's 11 px radius that is a
vertex every 1.4 px, and the scanline fill then walked 49 edges per row for a
shape 22 px tall — 6.9 ms per frame for three circles. Deriving the count from
arc length (one vertex per 4 px, clamped to 6..48) took it to 1.9 ms and the
frame from 22.2 to 27.7 fps.

### Frame budget

Measured on the FoloToy AI Passport (240x320, RGB565, 3 bands, two buffers):

```
fps=27.7  draw=18.4ms  gap=17.3ms
```

`gap` is the SPI wire time: 153,600 B at 80 MHz is 15.4 ms, and 80 MHz is the
ESP32-C3 ceiling. `draw` is the scene painted three times, about 6 ms each.

The path here was 18.2 fps (L8, greyscale) -> 25.9 (RGB565, one buffer,
synchronous flush) -> 16.7 (direct push, 10 ms wait per band) -> 27.7 (two
buffers, three bands, adaptive arcs).

`gap` is LVGL's blit plus SPI. The panel runs at 80 MHz (the ESP32-C3 ceiling),
so 153,600 B is ~15.4 ms of wire time and the rest is window commands. Raising
`BSP_LVGL_DRAW_BUFFER_LINES` from 40 to 60 cut `flush` count enough to move
`gap` from 25.8 to 19.6 ms; 80 lines was slightly worse (20.9 ms) because each
transfer gets longer and coarser. Double buffering at 20x2 lines measured
*worse* (15.8 fps): twice the flushes more than cancelled the overlap.

### No FPU: the trigonometry table

The ESP32-C3 is RV32IMC — no floating-point unit, so every `sinf`/`cosf` is a
software routine costing roughly 70 us. An `arc` flattens to up to 49 vertices
and needs both functions per vertex, which measured **7 ms per circle**: the
bird's three arcs were 13.9 ms of a 28.5 ms frame, by far the largest single
cost. Replacing them with a 257-entry quarter-wave table plus linear
interpolation (`sincosf_fast`) took `arc` to 4.7 ms and the frame from 18.2 to
22.0 fps. The table's worst-case error is about 1.2e-5, three orders of
magnitude below one subpixel of a 320 px surface.

Anything hot on this target has to avoid libm. `sqrtf` in `stroke_segment` and
`atan2f` in `arc_to` are still software calls, but neither is on the game's
path; a future app that strokes or rounds corners will want the same treatment.
### The sprite that draws nothing

`LGFX_Sprite::setBuffer` sizes the sprite but never tells the panel how wide a
pixel is. `_write_bits` stays 0, so every `writeFillRectPreclipped` falls
through its `bits >= 8` branch and drops the pixels — while the sprite still
reports a sane colour, a correct clip rect, a correct font advance and a
correct text width. Nothing in the API says "I am not drawing".

The failure is easy to misread because shapes drawn straight into the buffer
are unaffected: `fillRect` and `arc` write `c->buffer` themselves, so the sky,
the pipes and the bird all appear. Only text goes through LovyanGFX, so the
symptom is "the box is there but the words are missing".

`idf/patch-lovyangfx.py` applies the one-line fix (`setColorDepth` after
`setBuffer`) and `build-idf.sh` runs it on every build, because the component is
a managed dependency and a clean checkout would otherwise reintroduce the bug.

### Fixed point

FireflyTS refuses both implicit `f64 -> i32` and `i32 -> f64` conversions, and
the canvas API takes `i32` coordinates. A game therefore runs its simulation in
integers scaled by 100 — a hundredth of a pixel is finer than the panel can
show, and the draw path stays free of soft float. `flappy.tsx` is the reference:
`GRAVITY = 35` is 0.35 px per frame squared, `FLAP = -420` is -4.2 px per frame.

### The C ABI

Every `rasen_canvas_*` export takes `int32_t`, not `float`. The AOT caller passes
integers in `a0-a7`; a `float` parameter would be read from `fa0-fa7` and arrive
as garbage. Angles cross the boundary in **milliradians** and alpha in
**milli-units**, so the conversion happens once on each side.

A callback is a **closure object**, not a C function pointer. `rasen_canvas_schedule`
and `rasen_canvas_on_key` therefore hold `void *` and dispatch through
`ff$call`, which is the runtime's own entry point.

## 7. Verification

| Check | Result |
|---|---|
| Rasen unit tests | 696 pass (whole repo) |
| Lint | clean for `lower.ts` and `tw/lvgl.ts` |
| Typecheck | clean |
| Generated `styles.c` against real LVGL 9.5.0 | compiles, tables land in `__const` |
| FireflyTS on the lowered TS | `✓ 汇编已写入 out.S（函数 24，全局 4，字符串 5）` |
| `ff$gcRoots` marks every closure handle | 3 `ff$mark` calls for 3 closures |
| C3 build script | only LVGL / rasen symbols unresolved — FireflyTS side complete |
| FireflyTS regression | 79 pass / 1 fail (`exc-linux break/continue 穿 finally` — pre-existing) |
| Device, hoisted | 1 reset (the flash), 0 panics, 6 widgets, buttons drive signals |
| Device, `--no-hoist` | same tree, same behaviour, styles resolved by name at runtime |
| Erasure tests | 33 pass (`packages/compiler/src/__tests__/erase.test.ts`) |
| Lowering tests | 45 pass (`packages/lvgl/src/aot/__tests__/`) |
| Canvas on device | 240x320 RGB565 in 2 bands, 25.9 fps, 35 s soak: 0 panics, 0 OOM |
| Canvas pixels | `sky=58 ground=160 body=219 wing=170 eye=0` — the palette as designed |
| Input | `onInput` receives the board's own codes; UP or OK starts the run |
| Canvas frame loop | re-arms while a `requestFrame` callback is registered; the game animates without a key press |
| Canvas text | `fillText` honours `textAlign`; the start and game-over prompts are centred and legible |
| Canvas glyphs | `lit=22/23/13` pixels in the buffer after the LovyanGFX `setBuffer` fix |

## 8. Usage

```bash
# 1. Lower JSX to plain TypeScript plus the style tables
node packages/lvgl/bin/rasen-lower.cjs app.tsx

# 2. Compile the TypeScript to RISC-V
bun FireflyTS/src/cli/fireflyc.ts app.lowered.ts \
    --target=esp32c3 --lib --emit=asm -o app

# 3. Compile the style tables
gcc -c app.lowered.styles.c -o app_styles.o

# 4. Link with LVGL and the runtime
```

## 9. What is still missing

- **Conditional styling.** `hover:` / `pressed:` need a second table plus a
  selector argument. The table format supports it; the lowering does not emit
  it yet.
- **Dynamic children.** `{items.map(…)}` and `{cond && <div/>}` need a runtime
  that can produce a variable number of children. The lowering rejects them
  with a diagnostic rather than silently dropping them.
- **`&` in FireflyTS.** Adding address-of for static arrays would let the TS
  side pass tables directly, removing the index indirection. Not needed for
  correctness, only for tidiness.
