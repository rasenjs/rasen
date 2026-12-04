/**
 * The LVGL surface FireflyTS compiles against.
 *
 * Every function here is a `declare function`: a symbol the C side provides and
 * the TS side only names. FireflyTS emits a `call` and leaves the symbol for
 * the linker, which is exactly the contract this file describes.
 *
 * **Why declarations and not a real module.** FireflyTS resolves imports
 * through its linker, and a `.ts` module would be compiled into the artifact —
 * a stub body would win the symbol and the real LVGL implementation would be
 * discarded. `declare function` has no body, so nothing is emitted and the
 * linker resolves the name against `liblvgl.a`.
 *
 * **Why scalars.** FireflyTS has no struct ABI. A style op passed as an object
 * or an array would be allocated on the GC heap, and the style layer exists
 * precisely so that styling costs nothing at runtime. So every style setter
 * takes plain numbers.
 *
 * **Why handles are `number`.** An `lv_obj_t *` is a pointer. FireflyTS's
 * `number` is a 32-bit word, which on RV32 is exactly a pointer. Passing it
 * through as a number keeps the whole tree in the TS type system without
 * needing an opaque-handle type the compiler does not have.
 */

/**
 * The screen object the app builds into.
 *
 * The C side owns the display and creates the screen; the generated `main`
 * asks for it rather than receiving it as an argument, because FireflyTS
 * requires `main` to take no parameters.
 */
export declare function rasen_screen(): number

// ── object creation ────────────────────────────────────────────────────
// Each returns the new object's handle. The parent is the handle the object
// is created under; the screen handle comes from the C side.

export declare function lv_obj_create(parent: number): number
export declare function lv_label_create(parent: number): number
export declare function lv_button_create(parent: number): number
export declare function lv_bar_create(parent: number): number
export declare function lv_switch_create(parent: number): number
export declare function lv_slider_create(parent: number): number
export declare function lv_arc_create(parent: number): number
export declare function lv_spinner_create(parent: number, time: number, arc_length: number): number

// ── text ───────────────────────────────────────────────────────────────

export declare function lv_label_set_text(obj: number, text: string): void
export declare function lv_label_set_text_fmt(obj: number, fmt: string, value: number): void

// ── value widgets ──────────────────────────────────────────────────────

export declare function lv_bar_set_range(obj: number, min: number, max: number): void
export declare function lv_bar_set_value(obj: number, value: number, anim: number): void
export declare function lv_slider_set_range(obj: number, min: number, max: number): void
export declare function lv_slider_set_value(obj: number, value: number, anim: number): void
export declare function lv_arc_set_range(obj: number, min: number, max: number): void
export declare function lv_arc_set_value(obj: number, value: number): void
export declare function lv_obj_add_state(obj: number, state: number): void
export declare function lv_obj_remove_state(obj: number, state: number): void

// ── layout ─────────────────────────────────────────────────────────────

export declare function lv_obj_set_flex_flow(obj: number, flow: number): void
export declare function lv_obj_set_flex_align(
  obj: number,
  main: number,
  cross: number,
  track: number
): void
export declare function lv_obj_set_width(obj: number, value: number): void
export declare function lv_obj_set_height(obj: number, value: number): void
export declare function lv_obj_set_style_pad_top(obj: number, value: number, sel: number): void
export declare function lv_obj_set_style_pad_bottom(obj: number, value: number, sel: number): void
export declare function lv_obj_set_style_pad_left(obj: number, value: number, sel: number): void
export declare function lv_obj_set_style_pad_right(obj: number, value: number, sel: number): void
export declare function lv_obj_set_style_pad_row(obj: number, value: number, sel: number): void
export declare function lv_obj_set_style_pad_column(obj: number, value: number, sel: number): void

// ── appearance ─────────────────────────────────────────────────────────

export declare function lv_obj_set_style_bg_color(obj: number, color: number, sel: number): void
export declare function lv_obj_set_style_bg_opa(obj: number, opa: number, sel: number): void
export declare function lv_obj_set_style_border_width(obj: number, value: number, sel: number): void
export declare function lv_obj_set_style_border_color(obj: number, color: number, sel: number): void
export declare function lv_obj_set_style_radius(obj: number, value: number, sel: number): void
export declare function lv_obj_set_style_text_color(obj: number, color: number, sel: number): void
export declare function lv_obj_set_style_text_align(obj: number, align: number, sel: number): void
export declare function lv_obj_set_style_text_font(obj: number, font: number, sel: number): void

// ── events ─────────────────────────────────────────────────────────────
// The handler is a FireflyTS closure handle. The C side stores it and calls it
// back through `ff$callA`, because a FireflyTS closure is a heap object, not a
// bare function pointer.

export declare function rasen_on_click(obj: number, handler: number): void
export declare function rasen_on_change(obj: number, handler: number): void

// ── signals ────────────────────────────────────────────────────────────
// A signal is a C-side struct. The TS side only ever holds its handle, so the
// reactive machinery stays in C where it costs 12 bytes and no allocation.

export declare function rasen_signal_new(initial: number): number
export declare function rasen_signal_get(sig: number): number
export declare function rasen_signal_set(sig: number, value: number): void

// ── bindings ───────────────────────────────────────────────────────────
// A binding is one observer. `rasen_bind_label_int` seeds the first frame and
// registers one observer; there is no re-render and no diff.

export declare function rasen_bind_label_int(obj: number, sig: number, fmt: string): void
export declare function rasen_bind_label_expr(obj: number, fn: number, fmt: string): void
export declare function rasen_bind_bar_value(obj: number, sig: number): void
export declare function rasen_bind_slider_value(obj: number, sig: number): void
export declare function rasen_bind_arc_value(obj: number, sig: number): void
export declare function rasen_bind_switch_checked(obj: number, sig: number): void

// ── one-shot setters ───────────────────────────────────────────────────

export declare function rasen_set_bar_value(obj: number, value: number): void
export declare function rasen_set_slider_value(obj: number, value: number): void
export declare function rasen_set_arc_value(obj: number, value: number): void
export declare function rasen_set_switch_checked(obj: number, value: number): void

// ── styles ─────────────────────────────────────────────────────────────
// Scalars, not an ops array: an array literal allocates on the GC heap, and a
// static table would need a C symbol the TS side cannot name.

export declare function rasen_apply_style(obj: number, styleId: number): void
export declare function rasen_style_flex(obj: number, flow: number, main: number, cross: number): void
export declare function rasen_style_width(obj: number, value: number): void
export declare function rasen_style_height(obj: number, value: number): void
export declare function rasen_style_pad(obj: number, side: number, value: number): void
export declare function rasen_style_bg_color(obj: number, color: number): void
export declare function rasen_style_bg_opa(obj: number, opa: number): void
export declare function rasen_style_border_width(obj: number, value: number): void
export declare function rasen_style_border_color(obj: number, color: number): void
export declare function rasen_style_radius(obj: number, value: number): void
export declare function rasen_style_text_color(obj: number, color: number): void
export declare function rasen_style_font(obj: number, size: number): void
export declare function rasen_style_text_align(obj: number, align: number): void
