/**
 * @file rasen_canvas.h
 * @brief A Canvas 2D surface backed by LovyanGFX, displayed by LVGL.
 *
 * The board has no GPU and no framebuffer of its own: LVGL owns the panel and
 * flushes partial areas. So a canvas cannot be a second display — it has to be
 * a buffer LVGL knows how to blit, which is exactly what `lv_canvas` is.
 *
 * The split is:
 *
 *   - **LovyanGFX** rasterizes. It has the fast primitives (filled rect, circle,
 *     triangle, line, text) and it is C++, which is where the drawing code
 *     belongs.
 *   - **LVGL** displays. `lv_canvas` wraps the same buffer as a widget, so the
 *     canvas participates in layout, focus and invalidation like any other
 *     widget.
 *
 * Both sides point at one RGB565 buffer, so a draw is visible after
 * `lv_obj_invalidate` — no copy.
 *
 * ## Why the transform stack lives here
 *
 * LovyanGFX has no `save`/`restore`/`translate`: it is a device library, not a
 * Canvas 2D implementation. The Canvas 2D API the components are written
 * against needs a full affine stack, so this file owns one and applies it to
 * every primitive. That keeps the TypeScript side a thin translation of the
 * DOM API instead of a re-implementation of transforms.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** Opaque surface handle. */
typedef struct rasen_canvas_t rasen_canvas_t;

/**
 * Create a canvas of `w` x `h` CSS pixels.
 *
 * The buffer is allocated once, at creation, and never resized: on a device
 * with no PSRAM a resize is a reallocation that can fail mid-frame, and the
 * screen size is fixed anyway.
 *
 * @return the surface, or NULL when the buffer cannot be allocated.
 */
rasen_canvas_t *rasen_canvas_create(int32_t w, int32_t h);

/** The LVGL widget that displays this surface. Owned by the surface. */
void *rasen_canvas_widget(rasen_canvas_t *c);

/** Move the surface's widget under `parent`. */
void rasen_canvas_reparent(void *widget, void *parent);
void rasen_canvas_reparent_all(rasen_canvas_t *c, void *parent);

/**
 * How many strips the surface is split into, and which one to draw next.
 *
 * A full-frame RGB565 buffer is 153,600 B and no heap region on this board can
 * serve a block that large, so the surface allocates one band and redraws the
 * scene per band. Both functions are here (rather than hidden inside the flush)
 * because the redraw has to happen between them: select, draw the whole scene,
 * select the next.
 */
int32_t rasen_canvas_band_count(rasen_canvas_t *c);
void rasen_canvas_band(rasen_canvas_t *c, int32_t index);

/**
 * Run `cb` on the next LVGL timer tick.
 *
 * The frame source for `RenderContext`: drawing has to happen on the LVGL task,
 * under the lock, so the buffer is never written while it is being blitted.
 */
void rasen_canvas_schedule(void *cb);

/**
 * Milliseconds since boot, monotonic.
 *
 * The frame clock the host hands a `requestFrame` callback. It lives here
 * rather than in the application because the thing that scheduled the frame is
 * the only one that knows when it happened — and because every app would
 * otherwise invent its own binding to `esp_timer_get_time`.
 */
int32_t rasen_canvas_now_ms(void);

/** Number of `fill` calls since the previous call. Resets on read. */
int32_t rasen_canvas_fill_calls(void);

/** The display's width and height in pixels, as LVGL sees it. */
int32_t rasen_canvas_screen_width(void);
int32_t rasen_canvas_screen_height(void);

/** Destroy the surface and its widget. */
void rasen_canvas_destroy(rasen_canvas_t *c);

/** The raw pixel buffer, for diagnostics. Do not write through it. */
const uint8_t *rasen_canvas_buffer(rasen_canvas_t *c);

/** Mark the whole surface dirty so LVGL re-blits it. */
void rasen_canvas_flush(rasen_canvas_t *c);

/** Microseconds since boot. `now_ms` is the game clock; this is for probes. */
int32_t rasen_canvas_now_us(void);

/** Non-transparent pixels in a canvas rectangle. Read-back for probes. */
int32_t rasen_canvas_probe_rect(rasen_canvas_t *c, int32_t x, int32_t y, int32_t w, int32_t h);

/**
 * Blit one frame of a sprite sheet.
 *
 * `asset` indexes the generated table (`assets/generated/assets.h`); `frame`
 * counts along a single-row strip. Seven arguments because the AOT calling
 * convention allows eight.
 */
void rasen_canvas_draw_frame(rasen_canvas_t *c, int32_t asset, int32_t frame,
                             int32_t dx, int32_t dy, int32_t dw, int32_t dh);
// ─── State ─────────────────────────────────────────────────────────────────

void rasen_canvas_save(rasen_canvas_t *c);
void rasen_canvas_restore(rasen_canvas_t *c);
void rasen_canvas_reset_transform(rasen_canvas_t *c);
void rasen_canvas_translate(rasen_canvas_t *c, int32_t x, int32_t y);
void rasen_canvas_scale(rasen_canvas_t *c, int32_t sx, int32_t sy);
void rasen_canvas_rotate(rasen_canvas_t *c, int32_t radians);
void rasen_canvas_transform(rasen_canvas_t *c, int32_t a, int32_t b, int32_t cc, int32_t d, int32_t e, int32_t f);
void rasen_canvas_set_transform(rasen_canvas_t *c, int32_t a, int32_t b, int32_t cc, int32_t d, int32_t e, int32_t f);

void rasen_canvas_set_alpha(rasen_canvas_t *c, int32_t alpha);
void rasen_canvas_set_fill(rasen_canvas_t *c, uint32_t rgb);
void rasen_canvas_set_stroke(rasen_canvas_t *c, uint32_t rgb);
void rasen_canvas_set_line_width(rasen_canvas_t *c, int32_t w);
void rasen_canvas_set_font_size(rasen_canvas_t *c, int32_t px);
void rasen_canvas_set_text_align(rasen_canvas_t *c, int32_t align);
void rasen_canvas_set_text_baseline(rasen_canvas_t *c, int32_t baseline);

// ─── Paths ─────────────────────────────────────────────────────────────────
//
// A path is recorded in user space and flattened at stroke/fill time, because
// the transform can change between `moveTo` and `stroke` — the same rule the
// DOM follows.

void rasen_canvas_begin_path(rasen_canvas_t *c);
void rasen_canvas_close_path(rasen_canvas_t *c);
void rasen_canvas_move_to(rasen_canvas_t *c, int32_t x, int32_t y);
void rasen_canvas_line_to(rasen_canvas_t *c, int32_t x, int32_t y);
void rasen_canvas_quadratic_to(rasen_canvas_t *c, int32_t cx, int32_t cy, int32_t x, int32_t y);
void rasen_canvas_bezier_to(rasen_canvas_t *c, int32_t c1x, int32_t c1y, int32_t c2x, int32_t c2y, int32_t x, int32_t y);
void rasen_canvas_arc(rasen_canvas_t *c, int32_t x, int32_t y, int32_t r, int32_t a0, int32_t a1, bool ccw);
void rasen_canvas_rect(rasen_canvas_t *c, int32_t x, int32_t y, int32_t w, int32_t h);

/**
 * `arcTo` for the right-angle case.
 *
 * The DOM's `arcTo` is a tangent arc between two arbitrary lines. A rounded
 * rectangle only ever needs the right-angle case, so that is what this
 * implements: the arc is a quarter circle of radius `r` centred at the corner
 * `(x1, y1)`, starting from the current point and ending toward `(x2, y2)`.
 */
void rasen_canvas_arc_to(rasen_canvas_t *c, int32_t x1, int32_t y1, int32_t x2, int32_t y2, int32_t r);
void rasen_canvas_fill(rasen_canvas_t *c);
void rasen_canvas_stroke(rasen_canvas_t *c);

// ─── Immediate shapes ──────────────────────────────────────────────────────

void rasen_canvas_clear(rasen_canvas_t *c);
void rasen_canvas_fill_rect(rasen_canvas_t *c, int32_t x, int32_t y, int32_t w, int32_t h);
void rasen_canvas_stroke_rect(rasen_canvas_t *c, int32_t x, int32_t y, int32_t w, int32_t h);
void rasen_canvas_fill_circle(rasen_canvas_t *c, int32_t x, int32_t y, int32_t r);
void rasen_canvas_stroke_circle(rasen_canvas_t *c, int32_t x, int32_t y, int32_t r);
void rasen_canvas_fill_text(rasen_canvas_t *c, const char *text, int32_t x, int32_t y);
void rasen_canvas_measure_text(rasen_canvas_t *c, const char *text, int32_t *w, int32_t *h);

/**
 * Measure text, packed into one integer: width in the high 16 bits, height in
 * the low 16.
 *
 * FireflyTS has no out-parameters, so a two-value result has to come back as
 * one number. Both dimensions fit in 16 bits on a 240x320 screen.
 */
int32_t rasen_canvas_measure_text_packed(rasen_canvas_t *c, const char *text);

#ifdef __cplusplus
}
#endif
