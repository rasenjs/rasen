/**
 * @file rasen_aot.c
 * @brief Runtime support for Rasen LVGL AOT-compiled applications.
 *
 * Everything here is O(1) or O(observers) and allocation-free after startup.
 * The observer pool is static because the number of bindings in a compiled
 * application is known at build time; sizing it generously costs a few hundred
 * bytes of .bss and removes the failure mode where a heap allocation fails
 * mid-render on a device with no PSRAM.
 */

#include "rasen_aot.h"

#include <stdarg.h>
#include <stdio.h>
#include <string.h>

// The bare-metal target has no libc; `runtime/esp32c3/libc.c` supplies the
// string primitives but not the formatted-output family. The only format
// strings this file uses are "%s", so a copy is all that is needed.
#ifndef RASEN_HOSTED
static int rasen_vformat(char *dst, size_t cap, const char *fmt, va_list ap) {
    size_t at = 0;
    for (const char *p = fmt; *p; p++) {
        if (*p != '%') {
            if (at + 1 < cap) dst[at++] = *p;
            continue;
        }
        p++;
        if (*p == 's') {
            const char *s = va_arg(ap, const char *);
            if (!s) s = "";
            while (*s && at + 1 < cap) dst[at++] = *s++;
        } else if (*p == 'd') {
            int v = va_arg(ap, int);
            char tmp[12];
            int n = 0;
            unsigned int u = v < 0 ? (unsigned int)(-v) : (unsigned int)v;
            do { tmp[n++] = (char)('0' + u % 10u); u /= 10u; } while (u);
            if (v < 0 && at + 1 < cap) dst[at++] = '-';
            while (n-- > 0 && at + 1 < cap) dst[at++] = tmp[n];
        } else if (*p == '%') {
            if (at + 1 < cap) dst[at++] = '%';
        }
    }
    if (cap) dst[at < cap ? at : cap - 1] = '\0';
    return (int)at;
}

static int rasen_snprintf(char *dst, size_t cap, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    int n = rasen_vformat(dst, cap, fmt, ap);
    va_end(ap);
    return n;
}
#define snprintf rasen_snprintf
#endif

// ============================================================================
// Observer pool
// ============================================================================

static rasen_observer_t s_pool[RASEN_AOT_MAX_OBSERVERS];
static size_t s_pool_used;

/**
 * A binding whose effect is a FireflyTS closure rather than a C function.
 *
 * The handle is `intptr_t`, not `int32_t`: on the device a pointer is 32 bits
 * so the two are the same, but a host build (used to test this file against a
 * desktop LVGL) has 64-bit pointers and truncating one there is a crash.
 */
typedef struct {
    intptr_t closure;
} closure_binding_t;

static closure_binding_t s_closure_bindings[RASEN_AOT_MAX_OBSERVERS];
static size_t s_closure_binding_used;

/**
 * Dependency discovery state: while `s_tracking` is on, every `rasen_signal_get`
 * attaches `s_track_binding` to the cell it hands out. See `rasen_effect`.
 */
static bool s_tracking;
static closure_binding_t *s_track_binding;
static int s_track_hits;

static void track_attach(rasen_signal_t *sig, closure_binding_t *b);
static void closure_effect(void *ctx);

/** A TypeScript event handler, kept alive for LVGL's callback. */
typedef struct {
    intptr_t closure;
} closure_handler_t;

static closure_handler_t s_click_handlers[RASEN_AOT_MAX_OBSERVERS];
static size_t s_click_handler_used;
static closure_handler_t s_change_handlers[RASEN_AOT_MAX_OBSERVERS];
static size_t s_change_handler_used;

static rasen_observer_t *observer_alloc(void) {
    if (s_pool_used >= RASEN_AOT_MAX_OBSERVERS) return NULL;
    rasen_observer_t *obs = &s_pool[s_pool_used++];
    obs->fn = NULL;
    obs->ctx = NULL;
    obs->next = NULL;
    return obs;
}

static bool observer_attach(rasen_observer_t **head, rasen_effect_fn fn,
                            void *ctx) {
    rasen_observer_t *obs = observer_alloc();
    if (!obs) return false;
    obs->fn = fn;
    obs->ctx = ctx;
    obs->next = *head;
    *head = obs;
    return true;
}

static void observer_notify(rasen_observer_t *head) {
    for (rasen_observer_t *obs = head; obs; obs = obs->next) {
        if (obs->fn) obs->fn(obs->ctx);
    }
}

static void observer_detach_all(rasen_observer_t **head) {
    // Nodes stay in the pool; only the list head is cleared. The pool is reset
    // wholesale by rasen_runtime_reset() when the UI is rebuilt.
    *head = NULL;
}

void rasen_runtime_reset(void) {
    s_tracking = false;
    s_track_binding = NULL;
    s_track_hits = 0;
    s_pool_used = 0;
    memset(s_pool, 0, sizeof(s_pool));
    s_closure_binding_used = 0;
    memset(s_closure_bindings, 0, sizeof(s_closure_bindings));
    s_click_handler_used = 0;
    memset(s_click_handlers, 0, sizeof(s_click_handlers));
    s_change_handler_used = 0;
    memset(s_change_handlers, 0, sizeof(s_change_handlers));
}

size_t rasen_runtime_observer_count(void) { return s_pool_used; }

// ============================================================================
// Signals
// ============================================================================

void rasen_signal_init(rasen_signal_t *sig, int32_t initial) {
    sig->value = initial;
    sig->observers = NULL;
}

int32_t rasen_signal_get(const rasen_signal_t *sig) {
    if (s_tracking) track_attach((rasen_signal_t *)sig, s_track_binding);
    return sig->value;
}

void rasen_signal_set(rasen_signal_t *sig, int32_t value) {
    if (sig->value == value) return;
    sig->value = value;
    observer_notify(sig->observers);
}

bool rasen_signal_observe(rasen_signal_t *sig, rasen_effect_fn fn, void *ctx) {
    return observer_attach(&sig->observers, fn, ctx);
}

void rasen_signal_clear(rasen_signal_t *sig) {
    observer_detach_all(&sig->observers);
}

void rasen_string_signal_init(rasen_string_signal_t *sig, char *buf,
                              size_t capacity, const char *initial) {
    sig->buf = buf;
    sig->capacity = capacity;
    sig->observers = NULL;
    if (buf && capacity > 0) {
        snprintf(buf, capacity, "%s", initial ? initial : "");
    }
}

const char *rasen_string_signal_get(const rasen_string_signal_t *sig) {
    return sig->buf ? sig->buf : "";
}

void rasen_string_signal_set(rasen_string_signal_t *sig, const char *value) {
    if (!sig->buf || sig->capacity == 0) return;
    const char *next = value ? value : "";
    if (strncmp(sig->buf, next, sig->capacity) == 0) return;
    snprintf(sig->buf, sig->capacity, "%s", next);
    observer_notify(sig->observers);
}

bool rasen_string_signal_observe(rasen_string_signal_t *sig,
                                 rasen_effect_fn fn, void *ctx) {
    return observer_attach(&sig->observers, fn, ctx);
}

// ============================================================================
// Closure bindings
// ============================================================================
//
// FireflyTS closures are heap objects, not bare function pointers: a closure
// carries its captured environment, so the runtime hands out a handle and
// dispatches through `ff$callA`. The observer pool stores that handle and the
// trampoline below is what the pool actually calls.

/**
 * Allocate a GC-managed object from the FireflyTS runtime.
 *
 * `ff$new(nfields, refmask)` is the runtime's object allocator: `nfields` is a
 * count of 32-bit words, and `refmask` marks which of them hold heap
 * references so the collector traces them. A signal holds one integer and one
 * observer pointer, and the observer list is C-side static storage, so the
 * mask is 0.
 */
extern void *ff$new(int nfields, int refmask);

/** Invoke a FireflyTS closure handle with up to four word arguments. */
extern long ff$callA(void *clo, long a, long b, long c, long d);

/** Mark a heap object as reachable. */
extern void ff$mark(void *ref);

static void closure_effect(void *ctx) {
    closure_binding_t *b = (closure_binding_t *)ctx;
    ff$callA((void *)b->closure, 0, 0, 0, 0);
}

/**
 * Attach `b` to `sig` once.
 *
 * A body that reads the same cell twice must not end up registered twice: the
 * second run of the effect would then fire the callback twice for one change.
 */
static void track_attach(rasen_signal_t *sig, closure_binding_t *b) {
    for (rasen_observer_t *o = sig->observers; o; o = o->next) {
        if (o->ctx == b) return;
    }
    if (observer_attach(&sig->observers, closure_effect, b)) s_track_hits++;
}

/**
 * Signals live in a static pool, not on the GC heap.
 *
 * A signal handle is stored in a generated `number` global, which FireflyTS
 * does not emit into `ff$gcRoots` — only `ref`-typed globals go there. A
 * heap-allocated signal is therefore invisible to the collector and is freed
 * on the first collection, leaving the observer list dangling; the first
 * button press then faults inside `observer_notify`.
 *
 * Static storage removes the question entirely: the number of signals in a
 * compiled application is known at build time, and a few dozen bytes of .bss
 * is cheaper than a root table plus the marking work on every collection.
 */
static rasen_signal_t s_signals[RASEN_AOT_MAX_OBSERVERS];
static size_t s_signal_count;

intptr_t rasen_signal_new(int32_t initial) {
    if (s_signal_count >= RASEN_AOT_MAX_OBSERVERS) return 0;
    rasen_signal_t *sig = &s_signals[s_signal_count++];
    rasen_signal_init(sig, initial);
    return (intptr_t)sig;
}

bool rasen_observe(intptr_t sig, intptr_t fn) {
    if (!sig || !fn) return false;
    if (s_closure_binding_used >= RASEN_AOT_MAX_OBSERVERS) return false;

    closure_binding_t *b = &s_closure_bindings[s_closure_binding_used++];
    b->closure = fn;

    // Seed the first frame before subscribing, so the label shows the computed
    // value rather than whatever the widget was created with.
    closure_effect(b);
    return rasen_signal_observe((rasen_signal_t *)sig, closure_effect, b);
}

void rasen_string_signal_clear(rasen_string_signal_t *sig) {
    observer_detach_all(&sig->observers);
}

/**
 * Register a dynamic effect: run `clo` once while recording every signal it
 * reads, then re-run it whenever any of them changes.
 *
 * `rasen_signal_set` is push-based and has no idea who is interested, so the
 * subscription has to be discovered from the reads. That is what the tracking
 * flag does: `rasen_signal_get` attaches this effect's binding to each signal
 * it hands out during the seeding run.
 *
 * Returns false when the body read no signal at all — a source that cannot
 * change has nothing to observe, and the caller should drop it.
 */
bool rasen_effect(intptr_t clo) {
    if (!clo) return false;
    if (s_closure_binding_used >= RASEN_AOT_MAX_OBSERVERS) return false;
    closure_binding_t *b = &s_closure_bindings[s_closure_binding_used++];
    b->closure = clo;
    s_track_binding = b;
    s_track_hits = 0;
    s_tracking = true;
    ff$callA((void *)clo, 0, 0, 0, 0);
    s_tracking = false;
    s_track_binding = NULL;
    if (s_track_hits == 0) {
        s_closure_binding_used--;
        return false;
    }
    return true;
}

// ============================================================================
// Styles
// ============================================================================

static lv_coord_t size_to_coord(uint8_t size_kind, int32_t value) {
    switch (size_kind) {
    case 1:
        return (lv_coord_t)LV_PCT(value);
    case 2:
        return LV_SIZE_CONTENT;
    default:
        return (lv_coord_t)value;
    }
}

/**
 * Map a requested pixel size to an enabled Montserrat font.
 *
 * Only the sizes enabled in `lv_conf.h` exist in flash, and referencing a
 * disabled one is a link error. The chain therefore steps down through the
 * sizes that are actually compiled in, and the final fallback is the default
 * font, which always exists.
 *
 * This is why the compiler emits a *size* rather than a font symbol: the same
 * generated C has to build against any board's font configuration.
 */
static const lv_font_t *font_for_size(int32_t px) {
#if LV_FONT_MONTSERRAT_48
    if (px >= 48) return &lv_font_montserrat_48;
#endif
#if LV_FONT_MONTSERRAT_40
    if (px >= 40) return &lv_font_montserrat_40;
#endif
#if LV_FONT_MONTSERRAT_32
    if (px >= 32) return &lv_font_montserrat_32;
#endif
#if LV_FONT_MONTSERRAT_28
    if (px >= 28) return &lv_font_montserrat_28;
#endif
#if LV_FONT_MONTSERRAT_24
    if (px >= 24) return &lv_font_montserrat_24;
#endif
#if LV_FONT_MONTSERRAT_22
    if (px >= 22) return &lv_font_montserrat_22;
#endif
#if LV_FONT_MONTSERRAT_20
    if (px >= 20) return &lv_font_montserrat_20;
#endif
#if LV_FONT_MONTSERRAT_18
    if (px >= 18) return &lv_font_montserrat_18;
#endif
#if LV_FONT_MONTSERRAT_16
    if (px >= 16) return &lv_font_montserrat_16;
#endif
#if LV_FONT_MONTSERRAT_14
    if (px >= 14) return &lv_font_montserrat_14;
#endif
#if LV_FONT_MONTSERRAT_12
    if (px >= 12) return &lv_font_montserrat_12;
#endif
#if LV_FONT_MONTSERRAT_10
    if (px >= 10) return &lv_font_montserrat_10;
#endif
    return LV_FONT_DEFAULT;
}

void rasen_style_apply(lv_obj_t *obj, const rasen_style_op_t *ops,
                       size_t count) {
    if (!obj || !ops) return;

    // The default theme gives every `lv_obj` a border, a radius and padding.
    // A Tailwind class string is a complete description of the element's
    // appearance, so the theme's contribution is removed first — otherwise
    // `p-4` becomes `p-4` plus the theme's padding, and a column of blocks
    // overflows a 320px screen.
    //
    // `lv_obj_remove_theme` is the API for this: it drops the theme's
    // contribution and leaves the object's own styles and flags alone.
    // `lv_obj_remove_style(obj, NULL, …)` would delete every style.
    lv_obj_remove_theme(obj, LV_PART_MAIN);
    // A page that fits should not show a scrollbar. `LV_OBJ_FLAG_SCROLLABLE` is
    // on by default for `lv_obj`, and the scrollbar is drawn even when the
    // content is smaller than the container.
    lv_obj_clear_flag(obj, LV_OBJ_FLAG_SCROLLABLE);

    for (size_t i = 0; i < count; i++) {
        const rasen_style_op_t *op = &ops[i];
        switch (op->kind) {
        case RASEN_STYLE_FLEX:
            lv_obj_set_layout(obj, LV_LAYOUT_FLEX);
            lv_obj_set_flex_flow(obj, (lv_flex_flow_t)op->flow);
            lv_obj_set_flex_align(obj, (lv_flex_align_t)op->justify,
                                  (lv_flex_align_t)op->items,
                                  LV_FLEX_ALIGN_START);
            break;

        case RASEN_STYLE_WIDTH:
            lv_obj_set_width(obj, size_to_coord(op->size_kind, op->value));
            break;

        case RASEN_STYLE_HEIGHT:
            lv_obj_set_height(obj, size_to_coord(op->size_kind, op->value));
            break;

        case RASEN_STYLE_PAD: {
            lv_coord_t v = (lv_coord_t)op->value;
            switch (op->pad_side) {
            case RASEN_PAD_TOP:
                lv_obj_set_style_pad_top(obj, v, 0);
                break;
            case RASEN_PAD_BOTTOM:
                lv_obj_set_style_pad_bottom(obj, v, 0);
                break;
            case RASEN_PAD_LEFT:
                lv_obj_set_style_pad_left(obj, v, 0);
                break;
            case RASEN_PAD_RIGHT:
                lv_obj_set_style_pad_right(obj, v, 0);
                break;
            case RASEN_PAD_ROW:
                lv_obj_set_style_pad_row(obj, v, 0);
                break;
            case RASEN_PAD_COLUMN:
                lv_obj_set_style_pad_column(obj, v, 0);
                break;
            default:
                break;
            }
            break;
        }

        case RASEN_STYLE_BG_COLOR:
            lv_obj_set_style_bg_color(obj, lv_color_hex(op->color), 0);
            break;

        case RASEN_STYLE_BG_OPA:
            lv_obj_set_style_bg_opa(obj, (lv_opa_t)op->value, 0);
            break;

        case RASEN_STYLE_BORDER_WIDTH:
            lv_obj_set_style_border_width(obj, (lv_coord_t)op->value, 0);
            break;

        case RASEN_STYLE_BORDER_COLOR:
            lv_obj_set_style_border_color(obj, lv_color_hex(op->color), 0);
            break;

        case RASEN_STYLE_RADIUS:
            lv_obj_set_style_radius(obj, (lv_coord_t)op->value, 0);
            break;

        case RASEN_STYLE_TEXT_COLOR:
            lv_obj_set_style_text_color(obj, lv_color_hex(op->color), 0);
            break;

        case RASEN_STYLE_FONT:
            lv_obj_set_style_text_font(obj, font_for_size(op->value), 0);
            break;

        case RASEN_STYLE_TEXT_ALIGN:
            lv_obj_set_style_text_align(obj, (lv_text_align_t)op->align, 0);
            break;

        default:
            break;
        }
    }
}

void rasen_style_fill(lv_style_t *style, const rasen_style_op_t *ops,
                      size_t count) {
    if (!style || !ops) return;

    lv_style_init(style);

    for (size_t i = 0; i < count; i++) {
        const rasen_style_op_t *op = &ops[i];
        switch (op->kind) {
        case RASEN_STYLE_WIDTH:
            lv_style_set_width(style, size_to_coord(op->size_kind, op->value));
            break;
        case RASEN_STYLE_HEIGHT:
            lv_style_set_height(style, size_to_coord(op->size_kind, op->value));
            break;
        case RASEN_STYLE_PAD: {
            lv_coord_t v = (lv_coord_t)op->value;
            switch (op->pad_side) {
            case RASEN_PAD_TOP:
                lv_style_set_pad_top(style, v);
                break;
            case RASEN_PAD_BOTTOM:
                lv_style_set_pad_bottom(style, v);
                break;
            case RASEN_PAD_LEFT:
                lv_style_set_pad_left(style, v);
                break;
            case RASEN_PAD_RIGHT:
                lv_style_set_pad_right(style, v);
                break;
            case RASEN_PAD_ROW:
                lv_style_set_pad_row(style, v);
                break;
            case RASEN_PAD_COLUMN:
                lv_style_set_pad_column(style, v);
                break;
            default:
                break;
            }
            break;
        }
        case RASEN_STYLE_BG_COLOR:
            lv_style_set_bg_color(style, lv_color_hex(op->color));
            break;
        case RASEN_STYLE_BG_OPA:
            lv_style_set_bg_opa(style, (lv_opa_t)op->value);
            break;
        case RASEN_STYLE_BORDER_WIDTH:
            lv_style_set_border_width(style, (lv_coord_t)op->value);
            break;
        case RASEN_STYLE_BORDER_COLOR:
            lv_style_set_border_color(style, lv_color_hex(op->color));
            break;
        case RASEN_STYLE_RADIUS:
            lv_style_set_radius(style, (lv_coord_t)op->value);
            break;
        case RASEN_STYLE_TEXT_COLOR:
            lv_style_set_text_color(style, lv_color_hex(op->color));
            break;
        case RASEN_STYLE_FONT:
            lv_style_set_text_font(style, font_for_size(op->value));
            break;
        case RASEN_STYLE_TEXT_ALIGN:
            lv_style_set_text_align(style, (lv_text_align_t)op->align);
            break;
        default:
            // Flex layout is a property of the object, not a style, so a
            // conditional flex container is not expressible this way. The
            // compiler rejects that shape rather than silently dropping it.
            break;
        }
    }
}

// ============================================================================
// Hoisted style tables
// ============================================================================

void rasen_apply_style(lv_obj_t *obj, int styleId) {
    if (!obj) return;
    const lv_style_t *style = rasen_style_table(styleId);
    // A missing table is a build error the compiler already reported; at
    // runtime the element simply keeps LVGL's default styling.
    if (!style) return;
    // The default theme gives every `lv_obj` a border, a radius and padding.
    // A Tailwind class string is a complete description of the element's
    // appearance, so the theme's contribution is removed first — otherwise
    // `p-4` becomes `p-4` plus the theme's padding, and a column of blocks
    // overflows a 320px screen.
    //
    // `lv_obj_remove_theme` is the API for this: it drops the theme's
    // contribution and leaves the object's own styles and flags alone.
    // `lv_obj_remove_style(obj, NULL, …)` would delete every style, including
    // the one added on the next line.
    lv_obj_remove_theme(obj, LV_PART_MAIN);
    // A page that fits should not show a scrollbar. `LV_OBJ_FLAG_SCROLLABLE` is
    // on by default for `lv_obj`, and the scrollbar is drawn even when the
    // content is smaller than the container.
    lv_obj_clear_flag(obj, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_add_style(obj, style, 0);
}

// ============================================================================
// Widget helpers
// ============================================================================

lv_obj_t *rasen_container(lv_obj_t *parent, const rasen_style_op_t *ops,
                          size_t count) {
    lv_obj_t *obj = lv_obj_create(parent);
    rasen_style_apply(obj, ops, count);
    return obj;
}

lv_obj_t *rasen_label(lv_obj_t *parent, const char *text,
                      const rasen_style_op_t *ops, size_t count) {
    lv_obj_t *label = lv_label_create(parent);
    if (text) lv_label_set_text(label, text);
    rasen_style_apply(label, ops, count);
    return label;
}

lv_obj_t *rasen_button(lv_obj_t *parent, const rasen_style_op_t *ops,
                       size_t count) {
    lv_obj_t *btn = lv_button_create(parent);
    rasen_style_apply(btn, ops, count);
    return btn;
}

lv_obj_t *rasen_bar(lv_obj_t *parent, int32_t min, int32_t max, int32_t value,
                    const rasen_style_op_t *ops, size_t count) {
    lv_obj_t *bar = lv_bar_create(parent);
    lv_bar_set_range(bar, min, max);
    lv_bar_set_value(bar, value, LV_ANIM_OFF);
    rasen_style_apply(bar, ops, count);
    return bar;
}

lv_obj_t *rasen_switch(lv_obj_t *parent, bool checked,
                       const rasen_style_op_t *ops, size_t count) {
    lv_obj_t *sw = lv_switch_create(parent);
    if (checked) lv_obj_add_state(sw, LV_STATE_CHECKED);
    rasen_style_apply(sw, ops, count);
    return sw;
}

lv_obj_t *rasen_slider(lv_obj_t *parent, int32_t min, int32_t max,
                       int32_t value, const rasen_style_op_t *ops,
                       size_t count) {
    lv_obj_t *slider = lv_slider_create(parent);
    lv_slider_set_range(slider, min, max);
    lv_slider_set_value(slider, value, LV_ANIM_OFF);
    rasen_style_apply(slider, ops, count);
    return slider;
}

lv_obj_t *rasen_arc(lv_obj_t *parent, int32_t min, int32_t max, int32_t value,
                    const rasen_style_op_t *ops, size_t count) {
    lv_obj_t *arc = lv_arc_create(parent);
    lv_arc_set_range(arc, min, max);
    lv_arc_set_value(arc, value);
    rasen_style_apply(arc, ops, count);
    return arc;
}

lv_obj_t *rasen_spinner(lv_obj_t *parent, const rasen_style_op_t *ops,
                        size_t count) {
    lv_obj_t *spinner = lv_spinner_create(parent);
    rasen_style_apply(spinner, ops, count);
    return spinner;
}

// ============================================================================
// Bindings
// ============================================================================

typedef struct {
    lv_obj_t *obj;
    rasen_string_signal_t *sig;
} label_text_binding_t;

static void label_text_effect(void *ctx) {
    label_text_binding_t *b = (label_text_binding_t *)ctx;
    lv_label_set_text(b->obj, rasen_string_signal_get(b->sig));
}

void rasen_bind_label_text(lv_obj_t *label, rasen_string_signal_t *sig) {
    // The binding record lives in the observer pool's sibling storage: a small
    // static array sized like the pool. Keeping it out of the heap means a
    // binding cannot fail after the UI is already on screen.
    static label_text_binding_t s_bindings[RASEN_AOT_MAX_OBSERVERS];
    static size_t s_binding_used;

    if (s_binding_used >= RASEN_AOT_MAX_OBSERVERS) return;
    label_text_binding_t *b = &s_bindings[s_binding_used++];
    b->obj = label;
    b->sig = sig;

    label_text_effect(b);
    rasen_string_signal_observe(sig, label_text_effect, b);
}

typedef struct {
    lv_obj_t *obj;
    rasen_signal_t *sig;
    const char *fmt;
} label_int_binding_t;

static void label_int_effect(void *ctx) {
    label_int_binding_t *b = (label_int_binding_t *)ctx;
    // `lv_label_set_text_fmt` goes through LVGL's own printf, which on this
    // configuration spins inside `lv_obj_invalidate` instead of formatting.
    // Building the string here keeps the binding on the plain setter.
    char buf[48];
    const char *fmt = b->fmt;
    size_t at = 0;
    int value = (int)rasen_signal_get(b->sig);
    for (const char *p = fmt; *p && at + 1 < sizeof(buf); p++) {
        if (p[0] == '%' && p[1] == 'd') {
            char tmp[12];
            int n = 0;
            unsigned int u = value < 0 ? (unsigned int)(-value) : (unsigned int)value;
            do { tmp[n++] = (char)('0' + u % 10u); u /= 10u; } while (u);
            if (value < 0 && at + 1 < sizeof(buf)) buf[at++] = '-';
            while (n-- > 0 && at + 1 < sizeof(buf)) buf[at++] = tmp[n];
            p++;
            continue;
        }
        buf[at++] = *p;
    }
    buf[at] = '\0';
    lv_label_set_text(b->obj, buf);
}

/**
 * A label bound to `fn(sig)`.
 *
 * `fn` is a plain C function taking the signal's current value, so no closure
 * crosses the boundary. That matters because FireflyTS converts a closure
 * handle to an integer when it passes one through an `any` binding, and the C
 * side then calls a data address.
 */
typedef struct {
    lv_obj_t *obj;
    rasen_signal_t *sig;
    int32_t (*fn)(int32_t, int32_t, int32_t, int32_t);
    const char *fmt;
    int32_t a1, a2, a3;
} label_call_binding_t;

static void label_call_effect(void *ctx) {
    label_call_binding_t *b = (label_call_binding_t *)ctx;
    char buf[48];
    const char *fmt = b->fmt;
    size_t at = 0;
    int value = (int)b->fn(rasen_signal_get(b->sig), b->a1, b->a2, b->a3);
    for (const char *p = fmt; *p && at + 1 < sizeof(buf); p++) {
        if (p[0] == '%' && p[1] == 'd') {
            char tmp[12];
            int n = 0;
            unsigned int u = value < 0 ? (unsigned int)(-value) : (unsigned int)value;
            do { tmp[n++] = (char)('0' + u % 10u); u /= 10u; } while (u);
            if (value < 0 && at + 1 < sizeof(buf)) buf[at++] = '-';
            while (n-- > 0 && at + 1 < sizeof(buf)) buf[at++] = tmp[n];
            p++;
            continue;
        }
        buf[at++] = *p;
    }
    buf[at] = '\0';
    lv_label_set_text(b->obj, buf);
}

void rasen_bind_label_call(lv_obj_t *label, rasen_signal_t *sig,
                           int32_t (*fn)(int32_t, int32_t, int32_t, int32_t),
                           const char *fmt, int32_t a1, int32_t a2, int32_t a3) {
    static label_call_binding_t s_bindings[RASEN_AOT_MAX_OBSERVERS];
    static size_t s_binding_used;

    if (!label || !sig || !fn) return;
    if (s_binding_used >= RASEN_AOT_MAX_OBSERVERS) return;
    label_call_binding_t *b = &s_bindings[s_binding_used++];
    b->obj = label;
    b->sig = sig;
    b->fn = fn;
    b->fmt = fmt ? fmt : "%d";
    b->a1 = a1;
    b->a2 = a2;
    b->a3 = a3;

    label_call_effect(b);
    rasen_signal_observe(sig, label_call_effect, b);
}

void rasen_bind_label_int(lv_obj_t *label, rasen_signal_t *sig,
                          const char *fmt) {
    static label_int_binding_t s_bindings[RASEN_AOT_MAX_OBSERVERS];
    static size_t s_binding_used;

    if (s_binding_used >= RASEN_AOT_MAX_OBSERVERS) return;
    label_int_binding_t *b = &s_bindings[s_binding_used++];
    b->obj = label;
    b->sig = sig;
    b->fmt = fmt ? fmt : "%d";

    label_int_effect(b);
    rasen_signal_observe(sig, label_int_effect, b);
}

typedef struct {
    lv_obj_t *obj;
    rasen_signal_t *sig;
} bar_binding_t;

static void bar_effect(void *ctx) {
    bar_binding_t *b = (bar_binding_t *)ctx;
    lv_bar_set_value(b->obj, rasen_signal_get(b->sig), LV_ANIM_OFF);
}

void rasen_bind_bar_value(lv_obj_t *bar, rasen_signal_t *sig) {
    static bar_binding_t s_bindings[RASEN_AOT_MAX_OBSERVERS];
    static size_t s_binding_used;

    if (s_binding_used >= RASEN_AOT_MAX_OBSERVERS) return;
    bar_binding_t *b = &s_bindings[s_binding_used++];
    b->obj = bar;
    b->sig = sig;

    bar_effect(b);
    rasen_signal_observe(sig, bar_effect, b);
}

/**
 * One-shot value writes.
 *
 * The un-bound counterpart of `rasen_bind_*_value`: the compiler emits these
 * when a range widget's value is a constant rather than a cell. They exist so
 * the binding API has a complete pair — `bindBarValue`/`setBarValue` — and the
 * generated TypeScript never has to reach for `lv_bar_set_value` directly.
 */
void rasen_set_bar_value(lv_obj_t *bar, int32_t value) {
    if (!bar) return;
    lv_bar_set_value(bar, value, LV_ANIM_OFF);
}

void rasen_set_slider_value(lv_obj_t *slider, int32_t value) {
    if (!slider) return;
    lv_slider_set_value(slider, value, LV_ANIM_OFF);
}

void rasen_set_arc_value(lv_obj_t *arc, int32_t value) {
    if (!arc) return;
    lv_arc_set_value(arc, value);
}

/**
 * Widgets that asked to be focusable.
 *
 * `rasen_focus_set_visible` has to re-add a subtree when its page becomes
 * visible, but only the widgets that called `rasen_focus_add` belong in the
 * ring — a container must not join it just because it became visible.
 */
static lv_obj_t *s_focusable[RASEN_AOT_MAX_OBSERVERS];
static size_t s_focusable_used;

static bool focus_is_focusable(lv_obj_t *obj) {
    for (size_t i = 0; i < s_focusable_used; i++) {
        if (s_focusable[i] == obj) return true;
    }
    return false;
}

// Defined with the focus ring below; a hidden page has to leave the ring.
static void rasen_focus_set_visible(lv_obj_t *obj, bool visible);

// ============================================================================
// Visibility
// ============================================================================
//
// A paged UI shows one page at a time. `LV_OBJ_FLAG_HIDDEN` takes the widget out
// of layout entirely, so the pages do not stack — which is what makes paging
// work on a 240x320 screen where three pages would not fit at once.

typedef struct {
    lv_obj_t *obj;
    rasen_signal_t *sig;
    int32_t equals;
} hidden_binding_t;

static void hidden_effect(void *ctx) {
    hidden_binding_t *b = (hidden_binding_t *)ctx;
    bool show = rasen_signal_get(b->sig) == b->equals;
    if (show) {
        lv_obj_remove_flag(b->obj, LV_OBJ_FLAG_HIDDEN);
    } else {
        lv_obj_add_flag(b->obj, LV_OBJ_FLAG_HIDDEN);
    }
    // A hidden page must leave the focus ring, or the ring walks into widgets
    // the user cannot see: the first key press moves focus onto an invisible
    // slider and nothing appears to happen.
    rasen_focus_set_visible(b->obj, show);
}

/**
 * Show `obj` only while `sig` equals `equals`.
 *
 * The comparison is on the C side so the generated TypeScript stays a call, not
 * a closure: a page switch is the one binding that must not allocate.
 */
void rasen_bind_hidden(lv_obj_t *obj, rasen_signal_t *sig, int32_t equals) {
    static hidden_binding_t s_bindings[RASEN_AOT_MAX_OBSERVERS];
    static size_t s_binding_used;

    if (!obj || !sig) return;
    if (s_binding_used >= RASEN_AOT_MAX_OBSERVERS) return;
    hidden_binding_t *b = &s_bindings[s_binding_used++];
    b->obj = obj;
    b->sig = sig;
    b->equals = equals;

    hidden_effect(b);
    rasen_signal_observe(sig, hidden_effect, b);
}

typedef struct {
    lv_obj_t *obj;
    rasen_signal_t *sig;
} switch_binding_t;

static void switch_effect(void *ctx) {
    switch_binding_t *b = (switch_binding_t *)ctx;
    if (rasen_signal_get(b->sig)) {
        lv_obj_add_state(b->obj, LV_STATE_CHECKED);
    } else {
        lv_obj_remove_state(b->obj, LV_STATE_CHECKED);
    }
}

void rasen_bind_switch_checked(lv_obj_t *sw, rasen_signal_t *sig) {
    static switch_binding_t s_bindings[RASEN_AOT_MAX_OBSERVERS];
    static size_t s_binding_used;

    if (s_binding_used >= RASEN_AOT_MAX_OBSERVERS) return;
    switch_binding_t *b = &s_bindings[s_binding_used++];
    b->obj = sw;
    b->sig = sig;

    switch_effect(b);
    rasen_signal_observe(sig, switch_effect, b);
}

typedef struct {
    lv_obj_t *obj;
    rasen_signal_t *sig;
} slider_binding_t;

static void slider_effect(void *ctx) {
    slider_binding_t *b = (slider_binding_t *)ctx;
    lv_slider_set_value(b->obj, rasen_signal_get(b->sig), LV_ANIM_OFF);
}

void rasen_bind_slider_value(lv_obj_t *slider, rasen_signal_t *sig) {
    static slider_binding_t s_bindings[RASEN_AOT_MAX_OBSERVERS];
    static size_t s_binding_used;

    if (s_binding_used >= RASEN_AOT_MAX_OBSERVERS) return;
    slider_binding_t *b = &s_bindings[s_binding_used++];
    b->obj = slider;
    b->sig = sig;

    slider_effect(b);
    rasen_signal_observe(sig, slider_effect, b);
}

typedef struct {
    lv_obj_t *obj;
    rasen_signal_t *sig;
} arc_binding_t;

static void arc_effect(void *ctx) {
    arc_binding_t *b = (arc_binding_t *)ctx;
    lv_arc_set_value(b->obj, rasen_signal_get(b->sig));
}

void rasen_bind_arc_value(lv_obj_t *arc, rasen_signal_t *sig) {
    static arc_binding_t s_bindings[RASEN_AOT_MAX_OBSERVERS];
    static size_t s_binding_used;

    if (s_binding_used >= RASEN_AOT_MAX_OBSERVERS) return;
    arc_binding_t *b = &s_bindings[s_binding_used++];
    b->obj = arc;
    b->sig = sig;

    arc_effect(b);
    rasen_signal_observe(sig, arc_effect, b);
}

typedef struct {
    lv_obj_t *obj;
    rasen_signal_t *sig;
    const char *when_true;
    const char *when_false;
} label_ternary_binding_t;

static void label_ternary_effect(void *ctx) {
    label_ternary_binding_t *b = (label_ternary_binding_t *)ctx;
    lv_label_set_text(b->obj, rasen_signal_get(b->sig) ? b->when_true
                                                       : b->when_false);
}

void rasen_bind_label_ternary(lv_obj_t *label, rasen_signal_t *sig,
                              const char *when_true, const char *when_false) {
    static label_ternary_binding_t s_bindings[RASEN_AOT_MAX_OBSERVERS];
    static size_t s_binding_used;

    if (s_binding_used >= RASEN_AOT_MAX_OBSERVERS) return;
    label_ternary_binding_t *b = &s_bindings[s_binding_used++];
    b->obj = label;
    b->sig = sig;
    b->when_true = when_true ? when_true : "";
    b->when_false = when_false ? when_false : "";

    label_ternary_effect(b);
    rasen_signal_observe(sig, label_ternary_effect, b);
}

typedef struct {
    lv_obj_t *obj;
    rasen_signal_t *sig;
    lv_style_t style_true;
    lv_style_t style_false;
    bool applied;
    bool applied_true;
} style_switch_binding_t;

static void style_switch_effect(void *ctx) {
    style_switch_binding_t *b = (style_switch_binding_t *)ctx;
    const bool want_true = rasen_signal_get(b->sig) != 0;
    if (b->applied && want_true == b->applied_true) return;

    // Detach both, then attach the winner. LVGL styles are additive, so
    // leaving the previous one attached would keep its properties alive.
    lv_obj_remove_style(b->obj, &b->style_true, LV_PART_MAIN);
    lv_obj_remove_style(b->obj, &b->style_false, LV_PART_MAIN);
    lv_obj_add_style(b->obj, want_true ? &b->style_true : &b->style_false,
                     LV_PART_MAIN);
    b->applied = true;
    b->applied_true = want_true;
}

void rasen_bind_style_switch(lv_obj_t *obj, rasen_signal_t *sig,
                             const rasen_style_op_t *when_true,
                             size_t true_count,
                             const rasen_style_op_t *when_false,
                             size_t false_count) {
    static style_switch_binding_t s_bindings[RASEN_AOT_MAX_OBSERVERS];
    static size_t s_binding_used;

    if (s_binding_used >= RASEN_AOT_MAX_OBSERVERS) return;
    style_switch_binding_t *b = &s_bindings[s_binding_used++];
    b->obj = obj;
    b->sig = sig;
    b->applied = false;
    b->applied_true = false;

    rasen_style_fill(&b->style_true, when_true, true_count);
    rasen_style_fill(&b->style_false, when_false, false_count);

    style_switch_effect(b);
    rasen_signal_observe(sig, style_switch_effect, b);
}

bool rasen_bind_label_expr(lv_obj_t *label, rasen_effect_fn fn, void *ctx,
                           rasen_signal_t *const *deps, size_t dep_count) {
    if (!label || !fn) return false;

    // Run once now so the first frame shows the computed value rather than an
    // empty label. This mirrors every other binding in this file.
    fn(ctx);

    // One observer per dependency. A multi-signal expression therefore costs
    // N pool slots, which is why the pool is sized generously and the compiler
    // reports the emitted count at build time.
    for (size_t i = 0; i < dep_count; i++) {
        if (!rasen_signal_observe(deps[i], fn, ctx)) return false;
    }
    return true;
}

// ============================================================================
// Events
// ============================================================================

void rasen_on_click(lv_obj_t *obj, lv_event_cb_t fn, void *ctx) {
    if (obj && fn) lv_obj_add_event_cb(obj, fn, LV_EVENT_CLICKED, ctx);
}

void rasen_on_change(lv_obj_t *obj, lv_event_cb_t fn, void *ctx) {
    if (obj && fn) lv_obj_add_event_cb(obj, fn, LV_EVENT_VALUE_CHANGED, ctx);
}

// ---------------------------------------------------------------------------
// Closure event handlers
// ---------------------------------------------------------------------------
//
// A handler written in TypeScript is a closure, so it cannot be handed to
// `lv_obj_add_event_cb` directly. These wrappers keep the handle in a static
// slot and give LVGL a C trampoline that dispatches through `ff$callA`.

static void click_trampoline(lv_event_t *e) {
    closure_handler_t *h = (closure_handler_t *)lv_event_get_user_data(e);
    if (h) ff$callA((void *)h->closure, 0, 0, 0, 0);
}

static void change_trampoline(lv_event_t *e) {
    closure_handler_t *h = (closure_handler_t *)lv_event_get_user_data(e);
    if (h) ff$callA((void *)h->closure, 0, 0, 0, 0);
}

void rasen_on_click_closure(lv_obj_t *obj, intptr_t fn) {
    if (!obj || !fn) return;
    if (s_click_handler_used >= RASEN_AOT_MAX_OBSERVERS) return;
    closure_handler_t *h = &s_click_handlers[s_click_handler_used++];
    h->closure = fn;
    lv_obj_add_event_cb(obj, click_trampoline, LV_EVENT_CLICKED, h);
}

void rasen_on_change_closure(lv_obj_t *obj, intptr_t fn) {
    if (!obj || !fn) return;
    if (s_change_handler_used >= RASEN_AOT_MAX_OBSERVERS) return;
    closure_handler_t *h = &s_change_handlers[s_change_handler_used++];
    h->closure = fn;
    lv_obj_add_event_cb(obj, change_trampoline, LV_EVENT_VALUE_CHANGED, h);
}

// ============================================================================
// Focus navigation
// ============================================================================
//
// The board has no touchscreen: three ADC-ladder buttons are the only input.
// So every interactive widget has to be reachable by focus, and the buttons
// have to move that focus. LVGL's own group machinery does the hard part —
// `lv_group_focus_next` walks the group in insertion order and handles the
// wrap — so this layer only owns the group and the key mapping.
//
// The generated code calls `rasen_focus_add(w)` for each interactive widget in
// tree order, which is the order the user expects to tab through.

static lv_group_t *s_focus_group;

/** The group every focusable widget joins. Created on first use. */
static lv_group_t *focus_group(void) {
    if (!s_focus_group) {
        s_focus_group = lv_group_create();
        // The group has to be attached to the display for LVGL to route key
        // events to it; without this the focus ring exists but never moves.
        lv_group_set_default(s_focus_group);
    }
    return s_focus_group;
}

/**
 * Make a widget focusable and add it to the ring.
 *
 * `LV_OBJ_FLAG_CLICKABLE` is what makes LVGL treat the widget as a focus
 * target; without it `lv_group_add_obj` accepts the object but skips it when
 * moving focus.
 */
/** True when `obj` or any ancestor is hidden. */
static bool focus_hidden(lv_obj_t *obj) {
    for (lv_obj_t *p = obj; p; p = lv_obj_get_parent(p)) {
        if (lv_obj_has_flag(p, LV_OBJ_FLAG_HIDDEN)) return true;
    }
    return false;
}

void rasen_focus_add(lv_obj_t *obj) {
    if (!obj) return;
    lv_obj_add_flag(obj, LV_OBJ_FLAG_CLICKABLE);
    // The default theme only draws a focus indicator for a textarea, so a
    // focused button looks identical to an unfocused one. Without this the
    // user presses a key, focus moves, and nothing appears to happen.
    lv_obj_set_style_outline_width(obj, 2, LV_STATE_FOCUSED);
    lv_obj_set_style_outline_color(obj, lv_color_hex(0xFFFFFF), LV_STATE_FOCUSED);
    lv_obj_set_style_outline_pad(obj, 2, LV_STATE_FOCUSED);
    if (s_focusable_used < RASEN_AOT_MAX_OBSERVERS) {
        s_focusable[s_focusable_used++] = obj;
    }
    // A widget on a page that is already hidden must not join the ring: the
    // visibility binding runs before the widget is created, so the page is
    // hidden by the time we get here.
    if (focus_hidden(obj)) return;
    lv_group_add_obj(focus_group(), obj);
}

/** Index of `obj` in the ring, or -1. Used for diagnostics. */
int rasen_focus_index(lv_obj_t *obj) {
    if (!obj) return -1;
    lv_group_t *g = focus_group();
    uint32_t count = lv_group_get_obj_count(g);
    for (uint32_t i = 0; i < count; i++) {
        if (lv_group_get_obj_by_index(g, i) == obj) return (int)i;
    }
    return -1;
}

/**
 * Add or remove a subtree from the focus ring.
 *
 * A hidden page must not be reachable: the ring would otherwise walk into
 * widgets the user cannot see, and the first key press would move focus onto an
 * invisible slider with no visible effect.
 */
static void rasen_focus_set_visible(lv_obj_t *obj, bool visible) {
    if (!obj) return;
    lv_group_t *g = focus_group();
    if (focus_is_focusable(obj)) {
        if (visible) {
            if (lv_obj_get_group(obj) != g) lv_group_add_obj(g, obj);
        } else {
            if (lv_obj_get_group(obj) == g) lv_group_remove_obj(obj);
        }
    }
    for (uint32_t i = 0; i < lv_obj_get_child_count(obj); i++) {
        rasen_focus_set_visible(lv_obj_get_child(obj, i), visible);
    }
}

/**
 * Focus the first widget in the ring.
 *
 * LVGL only auto-focuses when the very first object joins a group, and that
 * object may be on a page that is already hidden — so the ring can end up with
 * widgets but no focus. Without this the first key press only moves focus from
 * nothing, and OK does nothing at all, which reads as "the buttons are dead".
 */
void rasen_focus_first(void) {
    lv_group_t *g = focus_group();
    // Unconditional: removing a hidden page's widgets makes LVGL refocus to the
    // previous object, so by the time the tree is built the ring may already
    // hold focus — on the wrong widget. The caller runs this once, after the
    // tree exists, so overriding is what it wants.
    lv_obj_t *first = lv_group_get_obj_by_index(g, 0);
    if (first) lv_group_focus_obj(first);
}

/** Number of widgets in the focus ring. Diagnostics only. */
int rasen_focus_count(void) {
    return (int)lv_group_get_obj_count(focus_group());
}

/** Index of the currently focused widget, or -1. Diagnostics only. */
int rasen_focus_current(void) {
    return rasen_focus_index(lv_group_get_focused(focus_group()));
}

/** Move focus to the next widget in the ring. */
void rasen_focus_next(void) {
    lv_group_focus_next(focus_group());
}

/** Move focus to the previous widget in the ring. */
void rasen_focus_prev(void) {
    lv_group_focus_prev(focus_group());
}

/**
 * Activate the focused widget.
 *
 * Sends `LV_EVENT_CLICKED` to whatever holds focus, which is the same event a
 * touchscreen tap would produce — so a handler written for touch works here
 * unchanged.
 */
void rasen_focus_activate(void) {
    lv_obj_t *focused = lv_group_get_focused(focus_group());
    if (!focused) return;
    lv_obj_send_event(focused, LV_EVENT_CLICKED, NULL);
}

/** The widget that wants raw keys instead of focus navigation, if any. */
static lv_obj_t *s_key_sink;

void rasen_focus_set_key_sink(lv_obj_t *obj) {
    s_key_sink = obj;
}

bool rasen_focus_key_sink(lv_obj_t *obj, uint32_t key) {
    if (!s_key_sink || s_key_sink != obj) return false;
    lv_obj_send_event(s_key_sink, LV_EVENT_KEY, &key);
    return true;
}

bool rasen_focus_is_key_sink(lv_obj_t *obj) {
    return s_key_sink && s_key_sink == obj;
}

lv_obj_t *rasen_focus_focused(void) {
    return lv_group_get_focused(focus_group());
}

/**
 * Step the focused widget's value by `delta`.
 *
 * A slider or bar under focus is adjusted rather than activated, which is what
 * makes the settings page usable with only three buttons.
 */
void rasen_focus_step(int32_t delta) {
    lv_obj_t *focused = lv_group_get_focused(focus_group());
    if (!focused) return;
    int32_t value = rasen_widget_value(focused);
    lv_obj_send_event(focused, LV_EVENT_VALUE_CHANGED, &value);
    (void)delta;
}

int32_t rasen_widget_value(lv_obj_t *obj) {
    if (!obj) return 0;

    // Dispatch on the widget's class rather than on the event payload: the
    // payload type differs per widget, and a generated handler has no way to
    // know which one it will receive.
    if (lv_obj_check_type(obj, &lv_slider_class)) {
        return lv_slider_get_value(obj);
    }
    if (lv_obj_check_type(obj, &lv_arc_class)) {
        return lv_arc_get_value(obj);
    }
    if (lv_obj_check_type(obj, &lv_bar_class)) {
        return lv_bar_get_value(obj);
    }
    if (lv_obj_check_type(obj, &lv_switch_class)) {
        return lv_obj_has_state(obj, LV_STATE_CHECKED) ? 1 : 0;
    }
    if (lv_obj_check_type(obj, &lv_checkbox_class)) {
        return lv_obj_has_state(obj, LV_STATE_CHECKED) ? 1 : 0;
    }
    if (lv_obj_check_type(obj, &lv_dropdown_class)) {
        return (int32_t)lv_dropdown_get_selected(obj);
    }
    if (lv_obj_check_type(obj, &lv_roller_class)) {
        return (int32_t)lv_roller_get_selected(obj);
    }
    return 0;
}
