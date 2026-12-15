/**
 * @file runtime.ts
 * @brief The LVGL binding API, written in TypeScript.
 *
 * This file is the answer to "how is LVGL's binding API not just DOM's with a
 * different implementation". It is ordinary TypeScript: `bindText` takes a
 * widget and a getter, exactly like `@rasenjs/dom`'s. What differs is the body —
 * instead of `runtime.subscribe`, it registers a C observer and lets the
 * callback write the label.
 *
 * The C functions are reached through `declare function`, which is FireflyTS's
 * FFI. So the split is:
 *
 *   - **This file**: policy. Which signal to observe, when to write, what to
 *     format. TypeScript, testable, readable.
 *   - **`rasen_aot.c`**: mechanism. A static observer pool, a linked list, a
 *     synchronous notify. C, because it has to run with no allocator.
 *
 * Nothing in this file knows about FireflyTS, and nothing in the C file knows
 * about the compiler.
 *
 * ## Why the binding API is the same shape as the DOM's
 *
 * Static hoisting is optional everywhere. Without hoisting, a binding is
 * `bindText(w, () => expr)` and it works — the observer re-runs the getter. With
 * hoisting, the compiler rewrites that call into something cheaper
 * (`bindInt(w, n, 'Count: %d')`, or `setText(w, 'Hello')` for a constant). Both
 * forms are just calls, so the hoisting pass is a pure AST→AST rewrite and the
 * un-hoisted form stays as the reference implementation.
 *
 * @example
 * ```ts
 * // Un-hoisted: works, costs one observer and a closure per binding.
 * bindText(label, () => checksum(count.value))
 *
 * // Hoisted: same result, one observer and no closure.
 * bindInt(label, count, 'CRC16: %d')
 * ```
 */

import { getReactiveRuntime, setReactiveRuntime } from '@rasenjs/core'
import type { ReactiveRuntime } from '@rasenjs/core'

// ─── FFI to the C mechanism ─────────────────────────────────────────────────
//
// `fn: any` rather than `fn: number` on purpose: a closure is a `ref`, and
// declaring the parameter as `number` makes FireflyTS insert `ff$dynToI32`,
// which turns a heap pointer into an integer the C side then tries to call.

declare function rasen_signal_new(initial: number): number
declare function rasen_signal_get(sig: number): number
declare function rasen_signal_set(sig: number, value: number): void
declare function rasen_observe(sig: number, fn: any): bool
declare function rasen_effect(fn: any): bool
declare function rasen_bind_label_int(obj: number, sig: number, fmt: string): void
declare function rasen_bind_bar_value(obj: number, sig: number): void
declare function rasen_bind_slider_value(obj: number, sig: number): void
declare function rasen_bind_arc_value(obj: number, sig: number): void
declare function lv_label_set_text(obj: number, text: string): void
declare function rasen_set_bar_value(obj: number, value: number): void
declare function rasen_set_slider_value(obj: number, value: number): void
declare function rasen_set_arc_value(obj: number, value: number): void
declare function rasen_on_click_closure(obj: number, handler: any): void
declare function rasen_on_change_closure(obj: number, handler: any): void
declare function rasen_apply_style(obj: number, styleId: number): void
declare function rasen_style_apply_named(obj: number, className: string): number
declare function rasen_focus_add(obj: number): void
declare function rasen_bind_hidden(obj: number, sig: number, equals: number): void

// ─── Cells ─────────────────────────────────────────────────────────────────
//
// A cell is a handle, not an object. FireflyTS has no way to give a number a
// method, and the C side stores the value in a static pool, so the ergonomic
// form is a free function. The compiler's erasure pass rewrites `n.value` into
// `get(n)` for exactly this reason.

/** Create a cell with an initial value. */
export function signal(initial: number): number {
  // A cell is the one thing a dynamic list cannot exist without, so creating
  // one is also the moment to make sure core is talking to this runtime.
  installDeviceRuntime()
  return rasen_signal_new(initial)
}

/** Read a cell. */
export function get(sig: number): number {
  return rasen_signal_get(sig)
}

/** Write a cell. */
export function set(sig: number, value: number): void {
  rasen_signal_set(sig, value)
}

/**
 * Run `fn` whenever a cell changes.
 *
 * Exported because a host may want to observe without binding — a logging
 * effect, or a derived value the compiler could not see. `bindText` uses it
 * internally, so the common case never calls it directly.
 */
export function observe(sig: number, fn: () => void): void {
  rasen_observe(sig, fn)
}

// ─── Reactive runtime ──────────────────────────────────────────────────────
//
// Core's default runtime is the in-process one: a callable ref, a dependency
// map, a tracking effect. None of that exists here — a device cell is a handle
// into a C pool, and `get` is a plain integer load. So `each` (and anything
// else that subscribes) needs an adapter whose `subscribe` speaks to the C
// observer list.
//
// The mechanism is the same trick the compiler uses implicitly everywhere else,
// made explicit: read the getter once with `rasen_effect`, and every cell it
// touches is turned into a dependency. The difference is that the reads are
// discovered at run time rather than proven at compile time, which is exactly
// what a closure-valued source needs.

/**
 * GC roots for subscription bodies.
 *
 * The observer pool lives in C static storage, which the collector never scans,
 * and a closure is a heap object. Without a root the first collection frees the
 * body and the next notification jumps into freed memory — or, worse, into
 * whatever reused it, which reads as "the list stopped updating". An array is
 * the container the collector traces element by element; a linked list of
 * object literals is not.
 */
let effectRoots: unknown[] = []

/**
 * A `ReactiveRuntime` over the device's signal pool.
 *
 * `subscribe` is the part that differs, and `isRef`/`unref` are answered
 * without the builtin's symbol-keyed probe (see the note in the object below).
 * `effectScope` and `ref` stay with the builtin: they are host-side
 * bookkeeping with no device counterpart.
 */
export function createDeviceRuntime(): ReactiveRuntime {
  const base = getReactiveRuntime()
  return {
    subscribe<T>(
      getter: () => T,
      callback: (value: T, oldValue: T) => void
    ): () => void {
      let seeded = false
      let stopped = false
      let oldValue: T
      const run = () => {
        if (stopped) return
        const value = getter()
        // The seeding read is what registers the dependencies; it is also the
        // baseline, so it must not fire the callback — `each` has already
        // rendered the first list before it subscribes.
        if (!seeded) {
          seeded = true
          oldValue = value
          return
        }
        if (value === oldValue) return
        const prev = oldValue
        oldValue = value
        callback(value, prev)
      }
      effectRoots.push(run)
      if (!rasen_effect(run)) {
        stopped = true
      }
      // Detaching from C is not supported: the pool has no remove, and a
      // cleared signal takes every observer with it. A stopped body is a no-op,
      // which is the observable part of the contract.
      //
      // The root, however, must go. `effectRoots` is a GC root array, so an
      // entry that is never removed keeps the body — and through it the getter,
      // the props it closes over and the row they belong to — alive for the
      // life of the program. A list rebuilt on every change subscribes once per
      // row, so that is a few hundred bytes per row per update: the device ran
      // out of its 64 KB heap after ~20 toggles with nothing else growing.
      return () => {
        stopped = true
        const at = effectRoots.indexOf(run)
        if (at >= 0) effectRoots.splice(at, 1)
      }
    },
    effectScope: () => base.effectScope(),
    ref: (value) => base.ref(value),
    // `isRef` / `unref` / `setValue` are answered here rather than delegated:
    // the builtin identifies a ref by `REF_MARKER in value`, and on this backend
    // a symbol key compiles to a dictionary probe whose key is a heap object,
    // not a C string. `'value' in x` on a closure then hashes the closure's own
    // bytes and dereferences the result — a load fault on the first unsubscribe
    // path. The device has no callable refs to recognise anyway: a cell is an
    // integer handle and the lowering erases `.value` before this code runs, so
    // every value reaching here is a plain value or a getter.
    isRef: () => false,
    unref: (value) => (typeof value === 'function' ? value() : value),
    setValue: (target, value) => {
      rasen_signal_set(target as unknown as number, value as unknown as number)
    }
  }
}

/** Install the device runtime once. Idempotent: every `signal()` calls it. */
let deviceRuntimeInstalled = false

export function installDeviceRuntime(): void {
  if (deviceRuntimeInstalled) return
  deviceRuntimeInstalled = true
  setReactiveRuntime(createDeviceRuntime())
}

// ─── Bindings ──────────────────────────────────────────────────────────────
//
// The DOM's bindText takes `() => unknown` and writes `textContent`. This one
// takes `() => string` and calls `lv_label_set_text`. The call site is
// identical, which is what lets the same compiler output drive both hosts.

/**
 * Bind a widget's text to a getter.
 *
 * The getter is re-run on every change of the cells it reads. The compiler
 * records those cells when it can see them; a getter whose dependencies it
 * cannot prove gets no observation, so the caller must pass a
 * `bindTextOn` form instead.
 */
export function bindText(widget: number, render: () => string, ...cells: number[]): void {
  // The first call writes the current value; the rest are change-driven.
  lv_label_set_text(widget, render())
  for (let i = 0; i < cells.length; i++) {
    rasen_observe(cells[i], render)
  }
}

/**
 * Bind a widget's text to one cell, formatted on the C side.
 *
 * This is the hoisted form: one observer, no closure, no string building. It is
 * the single biggest win for a label driven by a counter.
 */
export function bindInt(widget: number, sig: number, format: string): void {
  rasen_bind_label_int(widget, sig, format)
}

/** Write a widget's text once. The hoisted form of a constant binding. */
export function setText(widget: number, text: string): void {
  lv_label_set_text(widget, text)
}

/** Bind a bar's value to a cell. */
export function bindBarValue(widget: number, sig: number): void {
  rasen_bind_bar_value(widget, sig)
}

/** Bind a slider's value to a cell. */
export function bindSliderValue(widget: number, sig: number): void {
  rasen_bind_slider_value(widget, sig)
}

/** Bind an arc's value to a cell. */
export function bindArcValue(widget: number, sig: number): void {
  rasen_bind_arc_value(widget, sig)
}

/** Write a bar's value once. */
export function setBarValue(widget: number, value: number): void {
  rasen_set_bar_value(widget, value)
}

/** Write a slider's value once. */
export function setSliderValue(widget: number, value: number): void {
  rasen_set_slider_value(widget, value)
}

/** Write an arc's value once. */
export function setArcValue(widget: number, value: number): void {
  rasen_set_arc_value(widget, value)
}

/**
 * Show a widget only while a cell equals a value.
 *
 * This is how a paged UI works on a screen too small to scroll: every page is
 * built once, and `LV_OBJ_FLAG_HIDDEN` takes the inactive ones out of layout.
 * The comparison runs on the C side, so switching pages allocates nothing.
 *
 * @example
 * ```ts
 * bindHidden(statusPage, page, 0)
 * bindHidden(sensorsPage, page, 1)
 * ```
 */
export function bindHidden(widget: number, sig: number, equals: number): void {
  rasen_bind_hidden(widget, sig, equals)
}

/** Attach a click handler. */
export function bindClick(widget: number, handler: () => void): void {
  rasen_on_click_closure(widget, handler)
}

/** Attach a change handler. */
export function bindChange(widget: number, handler: () => void): void {
  rasen_on_change_closure(widget, handler)
}

/**
 * Apply a style.
 *
 * Two forms, and the caller picks by what it passes:
 *
 *   - `applyStyle(w, 0)` — a hoisted table index. One lookup, zero RAM, the
 *     properties are already a `const lv_style_t` in `.rodata`.
 *   - `applyStyle(w, 'p-4')` — a class string, resolved at runtime. Slower and
 *     larger, but it needs no compile-time initialiser, which is what makes
 *     style hoisting optional.
 *
 * The overload is the whole point: the same call site works either way, so
 * turning hoisting off is a compiler flag rather than a source change.
 */
export function applyStyle(widget: number, style: number | string): void {
  // Two entry points rather than a `typeof` branch: FireflyTS compiles a union
  // parameter to a tagged value, and the tag check is not reliable enough to
  // dispatch on. The compiler knows which form it emitted, so it calls the
  // right one directly.
  if (typeof style === 'number') {
    rasen_apply_style(widget, style)
  } else {
    rasen_style_apply_named(widget, style)
  }
}

/** Apply a hoisted style table by index. */
export function applyStyleId(widget: number, styleId: number): void {
  rasen_apply_style(widget, styleId)
}

/** Apply a style by class string, resolved at runtime. */
export function applyStyleName(widget: number, className: string): void {
  rasen_style_apply_named(widget, className)
}

// ─── Focus ─────────────────────────────────────────────────────────────────
//
// The board has no touchscreen: three ADC-ladder buttons are the only input, so
// every interactive widget has to be reachable by focus. The generated code
// calls `focusAdd` for each one in tree order, which is the order the user
// expects to tab through.

/**
 * Make a widget focusable and add it to the ring.
 *
 * Called for buttons, sliders and switches — anything the user can act on. A
 * label or a bar is not focusable: there is nothing to do to it.
 */
export function focusAdd(widget: number): void {
  rasen_focus_add(widget)
}
