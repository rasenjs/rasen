/**
 * @file rasen_aot.h
 * @brief Runtime support for Rasen LVGL AOT-compiled applications.
 *
 * The AOT compiler turns a Rasen component tree into C that calls LVGL
 * directly. What remains at runtime is only what genuinely cannot be decided
 * at build time:
 *
 *   - signal storage and change notification (reactive state)
 *   - effect registration and teardown (bindings)
 *   - style application from a static table (the table itself is compile-time)
 *
 * There is no parser, no interpreter, and no dynamic dispatch on element type:
 * every widget is created by a direct `lv_*_create` call in generated code.
 */

#ifndef RASEN_AOT_H
#define RASEN_AOT_H

#include "lvgl.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// ============================================================================
// Scalar helpers
// ============================================================================

/**
 * Clamp helpers used by generated event handlers.
 *
 * `Math.max` / `Math.min` in a handler compile to these rather than to a call
 * into a JS runtime. Macros, not functions, so the compiler folds them into the
 * surrounding expression and no call frame is created on a 160 MHz core.
 */
#define RASEN_MAX(a, b) ((a) > (b) ? (a) : (b))
#define RASEN_MIN(a, b) ((a) < (b) ? (a) : (b))
#define RASEN_CLAMP(v, lo, hi) RASEN_MIN(RASEN_MAX((v), (lo)), (hi))

// ============================================================================
// Signals
// ============================================================================

/**
 * A reactive integer cell.
 *
 * `number` is the only scalar type the AOT subset supports for reactive state.
 * Booleans are stored as 0/1 and strings are handled by the string signal
 * below, because LVGL text needs a stable buffer rather than a value copy.
 */
typedef struct rasen_signal {
    int32_t value;
    struct rasen_observer *observers;
} rasen_signal_t;

/** A reactive string cell with a fixed-capacity buffer. */
typedef struct rasen_string_signal {
    char *buf;
    size_t capacity;
    struct rasen_observer *observers;
} rasen_string_signal_t;

/** Called when a signal changes. `ctx` is the value passed to `rasen_effect`. */
typedef void (*rasen_effect_fn)(void *ctx);

typedef struct rasen_observer {
    rasen_effect_fn fn;
    void *ctx;
    struct rasen_observer *next;
} rasen_observer_t;

/** Initialize a signal to `initial`. */
void rasen_signal_init(rasen_signal_t *sig, int32_t initial);

/** Read the current value. */
int32_t rasen_signal_get(const rasen_signal_t *sig);

/**
 * Write a value and notify observers when it actually changed.
 *
 * Writing the same value is a no-op: LVGL invalidations are expensive on a
 * 240×320 panel with a single 40-line draw buffer, so redundant redraws are
 * suppressed at the source rather than at the widget.
 */
void rasen_signal_set(rasen_signal_t *sig, int32_t value);

/** Initialize a string signal backed by caller-owned storage. */
void rasen_string_signal_init(rasen_string_signal_t *sig, char *buf,
                              size_t capacity, const char *initial);

/** Read the current string. Never returns NULL. */
const char *rasen_string_signal_get(const rasen_string_signal_t *sig);

/** Write a string and notify observers when the contents changed. */
void rasen_string_signal_set(rasen_string_signal_t *sig, const char *value);

/**
 * Size of the static observer pool.
 *
 * Every binding costs one slot per signal it reads, so a component with many
 * bindings can exhaust it. The generated translation unit emits a
 * `_Static_assert` against this value, which turns an overflow into a build
 * error instead of a binding that silently never fires.
 *
 * Override with `-DRASEN_AOT_MAX_OBSERVERS=N` when a larger UI needs more.
 */
#ifndef RASEN_AOT_MAX_OBSERVERS
#define RASEN_AOT_MAX_OBSERVERS 64
#endif

/**
 * Register `fn` to run whenever `sig` changes.
 *
 * The observer is allocated from a fixed pool sized by
 * `RASEN_AOT_MAX_OBSERVERS`; registration returns false when the pool is
 * exhausted so a runaway binding fails loudly instead of silently dropping
 * updates.
 */
bool rasen_signal_observe(rasen_signal_t *sig, rasen_effect_fn fn, void *ctx);
bool rasen_string_signal_observe(rasen_string_signal_t *sig,
                                 rasen_effect_fn fn, void *ctx);

/** Release every observer registered against `sig`. */
void rasen_signal_clear(rasen_signal_t *sig);
void rasen_string_signal_clear(rasen_string_signal_t *sig);

/**
 * Allocate a signal on the GC heap and return its handle.
 *
 * Generated code never names a `rasen_signal_t` directly: FireflyTS has no way
 * to take the address of a C object, so the signal is created here and the
 * handle is what the TypeScript side passes around. The allocation is a single
 * `ff$alloc` and the signal is reachable from the closure that captures it, so
 * the collector keeps it alive for as long as a binding needs it.
 */
intptr_t rasen_signal_new(int32_t initial);

/**
 * Register a FireflyTS closure to run whenever `sig` changes.
 *
 * This is the general binding primitive. `fn` is a closure *handle* — a boxed
 * object the FireflyTS runtime allocated with `ff$cloNew` — not a bare C
 * function pointer, so it is invoked through `ff$callA` rather than called
 * directly. The handle is stored in the observer pool, which means the
 * generated code must also keep it reachable from a GC root; the lowering
 * emits an `export let` slot per binding for exactly that reason.
 *
 * The closure runs once immediately so the first frame is correct, then again
 * on every change. Registering the same closure against several signals is how
 * a multi-signal expression re-evaluates when any dependency changes.
 *
 * @param sig Signal handle from `rasen_signal_new`.
 * @param fn  Closure handle taking no arguments.
 * @return false when the observer pool is exhausted.
 */
bool rasen_observe(intptr_t sig, intptr_t fn);

// ============================================================================
// Styles
// ============================================================================

/** Style operation kinds, mirroring the compiler's `StyleOp` union. */
typedef enum {
    RASEN_STYLE_FLEX = 0,
    RASEN_STYLE_WIDTH,
    RASEN_STYLE_HEIGHT,
    RASEN_STYLE_PAD,
    RASEN_STYLE_BG_COLOR,
    RASEN_STYLE_BG_OPA,
    RASEN_STYLE_BORDER_WIDTH,
    RASEN_STYLE_BORDER_COLOR,
    RASEN_STYLE_RADIUS,
    RASEN_STYLE_TEXT_COLOR,
    RASEN_STYLE_FONT,
    RASEN_STYLE_TEXT_ALIGN,
} rasen_style_kind_t;

/** Padding sides, matching `PadSide` in the compiler. */
typedef enum {
    RASEN_PAD_TOP = 0,
    RASEN_PAD_BOTTOM,
    RASEN_PAD_LEFT,
    RASEN_PAD_RIGHT,
    RASEN_PAD_ROW,
    RASEN_PAD_COLUMN,
} rasen_pad_side_t;

/**
 * One resolved style operation.
 *
 * A single flat struct keeps the generated table a plain array of constants:
 * no relocations, no per-element allocation, and it lands in `.rodata`.
 */
typedef struct {
    uint8_t kind;
    uint8_t pad_side;   /**< RASEN_PAD_* when kind == RASEN_STYLE_PAD */
    uint8_t size_kind;  /**< 0 = px, 1 = percent, 2 = content */
    uint8_t align;      /**< LV_FLEX_ALIGN_* or LV_TEXT_ALIGN_* */
    uint8_t flow;       /**< LV_FLEX_FLOW_* */
    uint8_t justify;    /**< LV_FLEX_ALIGN_* */
    uint8_t items;      /**< LV_FLEX_ALIGN_* */
    uint8_t reserved;
    int32_t value;      /**< px, percent, radius, font size, opacity */
    uint32_t color;     /**< 0xRRGGBB */
} rasen_style_op_t;

/** Apply a static style table to `obj`. */
void rasen_style_apply(lv_obj_t *obj, const rasen_style_op_t *ops, size_t count);

/**
 * Apply a style by class string, resolving it at runtime.
 *
 * The un-hoisted path. The generated `*.styles.c` provides a table of
 * `{ name, ops, count }` entries, and this looks the name up and applies the
 * properties one by one. Slower and larger than a `const lv_style_t`, but it
 * needs no compile-time initialiser — which is what makes style hoisting
 * optional rather than mandatory.
 *
 * Returns 0 when the class is unknown, so a typo is a no-op rather than a crash.
 */
int rasen_style_apply_named(lv_obj_t *obj, const char *class_name);

/**
 * Fill an `lv_style_t` from a static style table.
 *
 * Used by conditional styling: two tables become two `lv_style_t` objects, and
 * switching swaps which one is attached. LVGL styles are additive, so a
 * conditional class cannot be expressed by applying a second table on top of
 * the first — the old properties would survive.
 */
void rasen_style_fill(lv_style_t *style, const rasen_style_op_t *ops,
                      size_t count);

/**
 * Resolve a hoisted style table by index.
 *
 * Implemented by the generated `*.styles.c` translation unit, not by this one.
 * The table is a `const lv_style_t` in `.rodata`, so this costs a lookup and
 * nothing else — no allocation, no initialization, no RAM.
 *
 * The index exists because the TypeScript side cannot pass a pointer: FireflyTS
 * has no address-of for static arrays, so `take_ptr(TABLE)` would load
 * `TABLE[0]` rather than the array's address. Passing an index keeps the table
 * on the C side where it can be a real pointer.
 */
const lv_style_t *rasen_style_table(int id);

/**
 * Apply a hoisted style table to `obj`.
 *
 * This is the single call the generated TypeScript makes per styled element.
 * It replaces one setter call per style property: a six-property class costs
 * 12 bytes of `.text` here instead of 184, and the table itself is shared by
 * every element with the same class.
 */
void rasen_apply_style(lv_obj_t *obj, int styleId);

// ============================================================================
// Widget helpers
// ============================================================================

/**
 * Create a container and apply its style table.
 *
 * Generated code calls this instead of `lv_obj_create` + `rasen_style_apply`
 * so the common case stays one call site.
 */
lv_obj_t *rasen_container(lv_obj_t *parent, const rasen_style_op_t *ops,
                          size_t count);

/** Create a label with text and styles. */
lv_obj_t *rasen_label(lv_obj_t *parent, const char *text,
                      const rasen_style_op_t *ops, size_t count);

/** Create a button with styles. */
lv_obj_t *rasen_button(lv_obj_t *parent, const rasen_style_op_t *ops,
                       size_t count);

/** Create a progress bar with a range and initial value. */
lv_obj_t *rasen_bar(lv_obj_t *parent, int32_t min, int32_t max, int32_t value,
                    const rasen_style_op_t *ops, size_t count);

/** Create a switch with styles. */
lv_obj_t *rasen_switch(lv_obj_t *parent, bool checked,
                       const rasen_style_op_t *ops, size_t count);

/** Create a slider with a range and initial value. */
lv_obj_t *rasen_slider(lv_obj_t *parent, int32_t min, int32_t max,
                       int32_t value, const rasen_style_op_t *ops, size_t count);

/** Create an arc with a range and initial value. */
lv_obj_t *rasen_arc(lv_obj_t *parent, int32_t min, int32_t max, int32_t value,
                    const rasen_style_op_t *ops, size_t count);

/** Create a spinner with styles. */
lv_obj_t *rasen_spinner(lv_obj_t *parent, const rasen_style_op_t *ops,
                        size_t count);

// ============================================================================
// Bindings
// ============================================================================

/**
 * Bind a label's text to a string signal.
 *
 * The binding runs once immediately so the label shows the current value
 * before the first frame, then again on every change.
 */
void rasen_bind_label_text(lv_obj_t *label, rasen_string_signal_t *sig);

/** Bind a label's text to an integer signal, formatted with `fmt`. */
void rasen_bind_label_int(lv_obj_t *label, rasen_signal_t *sig, const char *fmt);

/** Bind a bar's value to an integer signal. */
void rasen_bind_bar_value(lv_obj_t *bar, rasen_signal_t *sig);

/** Write a range widget's value once. The un-bound counterpart of the above. */
void rasen_set_bar_value(lv_obj_t *bar, int32_t value);
void rasen_set_slider_value(lv_obj_t *slider, int32_t value);
void rasen_set_arc_value(lv_obj_t *arc, int32_t value);

/** Bind a switch's checked state to an integer signal (0/1). */
void rasen_bind_switch_checked(lv_obj_t *sw, rasen_signal_t *sig);

/**
 * Show `obj` only while `sig` equals `equals`.
 *
 * A paged UI shows one page at a time; `LV_OBJ_FLAG_HIDDEN` takes the widget out
 * of layout, so the hidden pages do not stack.
 */
void rasen_bind_hidden(lv_obj_t *obj, rasen_signal_t *sig, int32_t equals);

/** Bind a slider's value to an integer signal. */
void rasen_bind_slider_value(lv_obj_t *slider, rasen_signal_t *sig);

/** Bind an arc's value to an integer signal. */
void rasen_bind_arc_value(lv_obj_t *arc, rasen_signal_t *sig);

/**
 * Bind a label's text to a ternary over a signal.
 *
 * `() => on.value ? 'ON' : 'OFF'` is the idiomatic way to show state, and it
 * needs no format string: the two branches are baked in at build time and the
 * binding picks one.
 */
void rasen_bind_label_ternary(lv_obj_t *label, rasen_signal_t *sig,
                              const char *when_true, const char *when_false);

/**
 * Bind a widget's style to a signal-selected pair of style tables.
 *
 * `class: () => on.value ? 'bg-green-500' : 'bg-gray-500'` compiles to two
 * static tables; the binding attaches one and detaches the other on change.
 */
void rasen_bind_style_switch(lv_obj_t *obj, rasen_signal_t *sig,
                             const rasen_style_op_t *when_true,
                             size_t true_count,
                             const rasen_style_op_t *when_false,
                             size_t false_count);

/**
 * Bind a label to an arbitrary compiled expression.
 *
 * The fixed-shape bindings above (`rasen_bind_label_int` and friends) cover
 * the common cases, but real components put logic inline:
 *
 * ```ts
 * const doubled = () => count.value * 2
 * label({ children: () => `Doubled: ${doubled()}` })
 * ```
 *
 * The AOT compiler inlines `doubled()` at build time, so what reaches C is a
 * plain arithmetic expression over signals. Rather than growing one binding
 * per expression shape, the compiler emits a small effect function and hands
 * it here:
 *
 * ```c
 * static void effect_7(void *ctx) {
 *     lv_label_set_text_fmt((lv_obj_t *)ctx, "Doubled: %d",
 *                           (int)(rasen_signal_get(&sig_count) * 2));
 * }
 * ```
 *
 * `deps` lists every signal the expression reads. The effect runs once
 * immediately (so the first frame is correct) and again whenever any
 * dependency changes. Registering the same effect against several signals is
 * what makes multi-signal expressions work without a dependency graph.
 *
 * @param label  Target label.
 * @param fn     Effect to run; receives `ctx` unchanged.
 * @param ctx    Forwarded to `fn`; generated code passes the label itself.
 * @param deps   Signals the effect reads. May be NULL when `dep_count` is 0.
 * @param dep_count Number of entries in `deps`.
 * @return false when the observer pool is exhausted.
 */
bool rasen_bind_label_expr(lv_obj_t *label, rasen_effect_fn fn, void *ctx,
                           rasen_signal_t *const *deps, size_t dep_count);

// ============================================================================
// Events
// ============================================================================

/** Attach a click handler. `ctx` is forwarded to `fn`. */
void rasen_on_click(lv_obj_t *obj, lv_event_cb_t fn, void *ctx);

/** Attach a value-changed handler. `ctx` is forwarded to `fn`. */
void rasen_on_change(lv_obj_t *obj, lv_event_cb_t fn, void *ctx);

/**
 * Attach a click handler written in TypeScript.
 *
 * `fn` is a FireflyTS closure handle, not a C function pointer, so it cannot go
 * to `lv_obj_add_event_cb` directly. The handle is kept in a static slot and a
 * C trampoline dispatches through `ff$callA`.
 */
void rasen_on_click_closure(lv_obj_t *obj, intptr_t fn);

/** Attach a value-changed handler written in TypeScript. */
void rasen_on_change_closure(lv_obj_t *obj, intptr_t fn);

/**
 * Read a widget's current value as an integer.
 *
 * `onChange: (v) => sig.value = v` needs the widget's new value, and LVGL's
 * event payload type differs per widget (slider, switch, arc, dropdown). Reading
 * the widget itself is the one form that works for all of them, so generated
 * handlers call this instead of casting `lv_event_get_param`.
 */
int32_t rasen_widget_value(lv_obj_t *obj);

// ============================================================================
// Focus navigation
// ============================================================================
//
// The board has no touchscreen, so every interactive widget has to be reachable
// by focus and the three physical buttons have to move it. The generated code
// calls `rasen_focus_add` for each interactive widget in tree order; the button
// bridge calls the rest.

/** Make a widget focusable and add it to the ring. */
void rasen_focus_add(lv_obj_t *obj);
/** Move focus to the next widget in the ring. */
void rasen_focus_next(void);
/** Move focus to the previous widget in the ring. */
void rasen_focus_prev(void);
/** Send `LV_EVENT_CLICKED` to the focused widget. */
void rasen_focus_activate(void);

/**
 * Take raw key input away from the focus ring.
 *
 * A canvas is a single focus target that wants the arrow keys for itself: a
 * game moves a bird with UP, it does not tab to the next widget. Registering a
 * key sink makes the button bridge deliver `LV_KEY_*` codes to `obj` instead of
 * walking the ring. Passing `NULL` gives the ring back.
 */
/**
 * Install the app's input handler.
 *
 * The handler is called with the platform's own `(code, event)` pair for every
 * input event. While one is installed the buttons belong to the app: the focus
 * ring does not also navigate, because a game wants UP to flap, not to tab.
 */
void rasen_input_set_handler(void *handler);

/** Whether the app subscribed to input. */
bool rasen_input_has_handler(void);

/** Deliver one input event to the app's handler. */
void rasen_input_dispatch(int32_t code, int32_t event);

void rasen_focus_set_key_sink(lv_obj_t *obj);

/**
 * Deliver a key to the sink, if one is registered.
 *
 * Returns true when the key was consumed, so the caller knows not to fall back
 * to focus navigation.
 */
bool rasen_focus_key_sink(lv_obj_t *obj, uint32_t key);

/**
 * Whether `obj` is the registered key sink, without dispatching anything.
 *
 * The button bridge needs this to tell "the game wants this event" from "the
 * focus ring wants it" before deciding which one to act on. Asking through
 * `rasen_focus_key_sink` would deliver a key as a side effect.
 */
bool rasen_focus_is_key_sink(lv_obj_t *obj);

/** The widget that currently holds focus, or NULL. */
lv_obj_t *rasen_focus_focused(void);

/**
 * Index of `obj` in the focus ring, or -1 if it is not in the ring.
 *
 * Diagnostics only: the board has no console, so the serial log is the only
 * way to tell whether focus actually moved.
 */
int rasen_focus_index(lv_obj_t *obj);

/** Index of the currently focused widget, or -1. Diagnostics only. */
int rasen_focus_current(void);

/** Number of widgets in the focus ring. Diagnostics only. */
int rasen_focus_count(void);

/**
 * Focus the first widget in the ring.
 *
 * Call once after the tree is built. Removing a hidden page's widgets makes
 * LVGL refocus to the previous object, so the ring may already hold focus — on
 * the wrong widget — by the time the tree exists.
 */
void rasen_focus_first(void);
/** Step the focused widget's value. */
void rasen_focus_step(int32_t delta);

// ============================================================================
// Lifecycle
// ============================================================================

/**
 * Reset the observer pool.
 *
 * Called before rebuilding the UI so a screen teardown cannot leave observers
 * pointing at deleted widgets. The pool is static, so this is O(1).
 */
void rasen_runtime_reset(void);

/** Number of observers currently registered. Useful for diagnostics. */
size_t rasen_runtime_observer_count(void);

#ifdef __cplusplus
}
#endif

#endif // RASEN_AOT_H
