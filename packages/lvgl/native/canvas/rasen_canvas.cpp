/**
 * @file rasen_canvas.cpp
 * @brief Canvas 2D surface: LovyanGFX rasterizes, LVGL displays.
 *
 * See rasen_canvas.h for why the two libraries are combined this way. This
 * file is the mechanism: one RGB565 buffer, one LovyanGFX sprite pointed at it,
 * one `lv_canvas` pointed at it, and an affine stack that LovyanGFX does not
 * have.
 */

#include "rasen_canvas.h"

#include "esp_log.h"
#include "lvgl.h"
#include "lgfx/v1/LGFX_Sprite.hpp"

#include <math.h>
#include <stdlib.h>
#include <string.h>

extern "C" void gcStepIdle(void);

namespace {

/** Depth of the transform/clip stack. Canvas 2D has no limit; 16 is plenty. */
constexpr int kStackDepth = 16;

/** Points a flattened path can hold. A frame of a game uses far fewer. */
constexpr int kPathCapacity = 512;

/**
 * A 2D affine matrix, row-major: [a c e; b d f; 0 0 1].
 *
 * Same layout as `CanvasRenderingContext2D.setTransform(a, b, c, d, e, f)`, so
 * the TypeScript side passes its arguments straight through.
 */
struct Matrix {
    float a = 1, b = 0, c = 0, d = 1, e = 0, f = 0;

    /** `this * m` — the new transform applies in the current user space. */
    Matrix mul(const Matrix &m) const {
        Matrix r;
        r.a = a * m.a + c * m.b;
        r.b = b * m.a + d * m.b;
        r.c = a * m.c + c * m.d;
        r.d = b * m.c + d * m.d;
        r.e = a * m.e + c * m.f + e;
        r.f = b * m.e + d * m.f + f;
        return r;
    }

    void apply(float x, float y, float *ox, float *oy) const {
        *ox = a * x + c * y + e;
        *oy = b * x + d * y + f;
    }
};

struct State {
    Matrix m;
    float alpha = 1.0f;
    uint32_t fill = 0xFFFFFF;
    uint32_t stroke = 0xFFFFFF;
    float line_width = 1.0f;
    int32_t font_size = 16;
    int32_t text_align = 0;    // 0 left, 1 center, 2 right
    int32_t text_baseline = 0; // 0 top, 1 middle, 2 bottom
};

struct Point {
    float x, y;
};

/**
 * Scratch for a flattened path.
 *
 * Static, not on the stack: 512 points is 4 KB, and the LVGL task's stack is
 * smaller than that. Drawing happens under the LVGL lock, so one buffer is
 * enough — there is no concurrent draw.
 */
Point g_scratch[kPathCapacity];

} // namespace

struct rasen_canvas_t {
    int32_t w = 0;
    int32_t h = 0;
    uint8_t *buffer = nullptr;
    lv_obj_t *widget = nullptr;
    lgfx::LGFX_Sprite *gfx = nullptr;

    State state;
    State stack[kStackDepth];
    int stack_top = 0;

    Point path[kPathCapacity];
    int path_len = 0;
    bool path_closed = false;
};

namespace {

/**
 * Pack 0xRRGGBB into the surface's 8-bit luminance.
 *
 * The surface is L8 because a full RGB565 frame is 150 KB and the largest
 * contiguous block on this board is 112 KB. Luminance keeps the whole frame in
 * one buffer, which is what makes a single-buffer canvas possible at all.
 */
inline uint8_t luma(uint32_t rgb) {
    const uint32_t r = (rgb >> 16) & 0xFF;
    const uint32_t g = (rgb >> 8) & 0xFF;
    const uint32_t b = rgb & 0xFF;
    // Rec. 601 luma, integer arithmetic.
    return (uint8_t)((r * 77 + g * 150 + b * 29) >> 8);
}

/**
 * Blend `src` over `dst` at `alpha`.
 *
 * LovyanGFX has no per-primitive alpha, so a translucent fill is done here.
 * Only the shapes that need it pay for it; an opaque fill goes straight to the
 * sprite's own fast path.
 */
inline uint8_t blend(uint8_t dst, uint8_t src, uint8_t alpha) {
    if (alpha == 255) return src;
    if (alpha == 0) return dst;
    return (uint8_t)((src * alpha + dst * (255 - alpha)) / 255);
}

/** Write one pixel through the alpha blend, clipped to the surface. */
inline void put_pixel(rasen_canvas_t *c, int32_t x, int32_t y, uint8_t color, uint8_t alpha) {
    if (x < 0 || y < 0 || x >= c->w || y >= c->h) return;
    uint8_t *p = &c->buffer[y * c->w + x];
    *p = blend(*p, color, alpha);
}

/**
 * Fill a convex polygon by scanline.
 *
 * The path flattener produces convex pieces (a circle becomes a fan of
 * triangles, a rect is one quad), so a scanline fill is enough and avoids
 * pulling in a full polygon rasterizer.
 */
void fill_polygon(rasen_canvas_t *c, const Point *pts, int n, uint8_t color, uint8_t alpha) {
    if (n < 3) return;
    float min_y = pts[0].y, max_y = pts[0].y;
    for (int i = 1; i < n; i++) {
        if (pts[i].y < min_y) min_y = pts[i].y;
        if (pts[i].y > max_y) max_y = pts[i].y;
    }
    int32_t y0 = (int32_t)floorf(min_y);
    int32_t y1 = (int32_t)ceilf(max_y);
    if (y0 < 0) y0 = 0;
    if (y1 > c->h - 1) y1 = c->h - 1;

    for (int32_t y = y0; y <= y1; y++) {
        const float sy = (float)y + 0.5f;
        float xs[kPathCapacity];
        int nx = 0;
        for (int i = 0; i < n && nx < kPathCapacity; i++) {
            const Point &p = pts[i];
            const Point &q = pts[(i + 1) % n];
            if ((p.y <= sy && q.y > sy) || (q.y <= sy && p.y > sy)) {
                const float t = (sy - p.y) / (q.y - p.y);
                xs[nx++] = p.x + t * (q.x - p.x);
            }
        }
        // Insertion sort: a scanline crosses a handful of edges.
        for (int i = 1; i < nx; i++) {
            const float v = xs[i];
            int j = i - 1;
            while (j >= 0 && xs[j] > v) {
                xs[j + 1] = xs[j];
                j--;
            }
            xs[j + 1] = v;
        }
        for (int i = 0; i + 1 < nx; i += 2) {
            int32_t xa = (int32_t)ceilf(xs[i] - 0.5f);
            int32_t xb = (int32_t)floorf(xs[i + 1] - 0.5f);
            if (xa < 0) xa = 0;
            if (xb > c->w - 1) xb = c->w - 1;
            for (int32_t x = xa; x <= xb; x++) {
                put_pixel(c, x, y, color, alpha);
            }
        }
    }
}

/** Draw a line with the current width, as a quad so width is honoured. */
void stroke_segment(rasen_canvas_t *c, float x0, float y0, float x1, float y1,
                    uint8_t color, uint8_t alpha, float width) {
    const float dx = x1 - x0;
    const float dy = y1 - y0;
    const float len = sqrtf(dx * dx + dy * dy);
    if (len < 0.0001f) {
        put_pixel(c, (int32_t)x0, (int32_t)y0, color, alpha);
        return;
    }
    const float hw = width * 0.5f;
    const float nx = -dy / len * hw;
    const float ny = dx / len * hw;
    Point quad[4] = {
        {x0 + nx, y0 + ny},
        {x1 + nx, y1 + ny},
        {x1 - nx, y1 - ny},
        {x0 - nx, y0 - ny},
    };
    fill_polygon(c, quad, 4, color, alpha);
}

/** Flatten a quadratic Bézier into line segments. */
void flatten_quad(rasen_canvas_t *c, float x0, float y0, float cx, float cy, float x1, float y1) {
    // Fixed subdivision: the curves in a UI are small, and a fixed count keeps
    // the cost predictable on a 160 MHz core.
    constexpr int kSteps = 12;
    float px = x0, py = y0;
    for (int i = 1; i <= kSteps; i++) {
        const float t = (float)i / kSteps;
        const float mt = 1.0f - t;
        const float x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
        const float y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
        if (c->path_len < kPathCapacity) c->path[c->path_len++] = {x, y};
        px = x;
        py = y;
    }
    (void)px;
    (void)py;
}

/** Flatten a cubic Bézier into line segments. */
void flatten_cubic(rasen_canvas_t *c, float x0, float y0, float c1x, float c1y,
                   float c2x, float c2y, float x1, float y1) {
    constexpr int kSteps = 16;
    for (int i = 1; i <= kSteps; i++) {
        const float t = (float)i / kSteps;
        const float mt = 1.0f - t;
        const float x = mt * mt * mt * x0 + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * x1;
        const float y = mt * mt * mt * y0 + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * y1;
        if (c->path_len < kPathCapacity) c->path[c->path_len++] = {x, y};
    }
}

/** Transform the recorded path into device space. */
int flatten_path(rasen_canvas_t *c, Point *out) {
    const int n = c->path_len < kPathCapacity ? c->path_len : kPathCapacity;
    for (int i = 0; i < n; i++) {
        c->state.m.apply(c->path[i].x, c->path[i].y, &out[i].x, &out[i].y);
    }
    return n;
}

/**
 * The built-in font closest to `px`, without exceeding it.
 *
 * LovyanGFX's built-in fonts are fixed sizes (Font0 is 6x8, Font2 is 8x16), so
 * a requested size is rounded down: text that overflows its box is worse than
 * text that is a little small.
 */
const lgfx::IFont *font_for(int32_t px) {
    if (px >= 16) return &lgfx::fonts::Font2;
    return &lgfx::fonts::Font0;
}

/** Map the Canvas 2D text alignment onto LovyanGFX's datum. */
lgfx::textdatum_t datum_for(int32_t align, int32_t baseline) {
    // LovyanGFX datums are named by where the anchor sits inside the text box.
    if (baseline == 1) { // middle
        if (align == 1) return lgfx::middle_center;
        if (align == 2) return lgfx::middle_right;
        return lgfx::middle_left;
    }
    if (baseline == 2) { // bottom
        if (align == 1) return lgfx::bottom_center;
        if (align == 2) return lgfx::bottom_right;
        return lgfx::bottom_left;
    }
    if (align == 1) return lgfx::top_center;
    if (align == 2) return lgfx::top_right;
    return lgfx::top_left;
}

} // namespace

// ============================================================================
// Lifecycle
// ============================================================================

rasen_canvas_t *rasen_canvas_create(int32_t w, int32_t h) {
    if (w <= 0 || h <= 0) return NULL;
    rasen_canvas_t *c = (rasen_canvas_t *)calloc(1, sizeof(rasen_canvas_t));
    if (!c) {
        ESP_LOGE("rasen_canvas", "surface alloc failed");
        return NULL;
    }
    c->w = w;
    c->h = h;
    // `calloc` zeroes the struct, which bypasses the default member
    // initialisers on `State` — `alpha` would be 0 and every fill would blend
    // to nothing. Assign the defaults explicitly.
    c->state = State();
    // One allocation for the pixels: LVGL and LovyanGFX both point at it, so
    // there is no copy between drawing and display.
    c->buffer = (uint8_t *)calloc((size_t)w * (size_t)h, sizeof(uint8_t));
    if (!c->buffer) {
        ESP_LOGE("rasen_canvas", "buffer alloc failed (%d x %d)", (int)w, (int)h);
        free(c);
        return NULL;
    }

    c->gfx = new lgfx::LGFX_Sprite();
    if (!c->gfx) {
        ESP_LOGE("rasen_canvas", "sprite alloc failed");
        free(c->buffer);
        free(c);
        return NULL;
    }
    // `setBuffer` takes the depth explicitly: passing 0 keeps whatever
    // `setColorDepth` set, but the sprite's own `deleteSprite` inside
    // `setBuffer` resets the conversion, so the depth has to be given here.
    c->gfx->setBuffer(c->buffer, w, h, (uint8_t)lgfx::grayscale_8bit);
    c->gfx->setTextWrap(false);

    c->widget = lv_canvas_create(lv_screen_active());
    if (!c->widget) {
        ESP_LOGE("rasen_canvas", "lv_canvas_create failed");
        delete c->gfx;
        free(c->buffer);
        free(c);
        return NULL;
    }
    lv_canvas_set_buffer(c->widget, c->buffer, w, h, LV_COLOR_FORMAT_L8);
    // `lv_canvas_set_buffer` sets the image source but leaves the widget's own
    // size at `LV_SIZE_CONTENT`, which resolves to 0x0 for a canvas: the
    // widget then clips every pixel it draws, and the panel shows a fragment
    // of the frame at the wrong place. The widget must be the size of its
    // buffer.
    lv_obj_set_size(c->widget, w, h);
    // A canvas is a fixed-size surface, not a layout participant. Under a flex
    // parent LVGL recomputes a child's size from the flex rules, and a child
    // with no grow factor collapses to 0x0 — the widget then clips every pixel
    // it draws. Opting out of layout keeps the buffer's own geometry.
    lv_obj_add_flag(c->widget, LV_OBJ_FLAG_IGNORE_LAYOUT);
    ESP_LOGI("rasen_canvas", "buffer=%p sprite=%p w=%d h=%d depth=%d",
             (void *)c->buffer, c->gfx->getBuffer(), (int)w, (int)h,
             (int)c->gfx->getColorDepth());
    lv_obj_remove_flag(c->widget, LV_OBJ_FLAG_SCROLLABLE);
    return c;
}

void *rasen_canvas_widget(rasen_canvas_t *c) {
    return c ? c->widget : NULL;
}

void rasen_canvas_reparent(void *widget, void *parent) {
    if (!widget || !parent) return;
    lv_obj_set_parent((lv_obj_t *)widget, (lv_obj_t *)parent);
}

namespace {
/**
 * The pending frame callback, if any.
 *
 * Held as the AOT closure object, not as a C function pointer: the compiler
 * boxes a function used as a value into a closure (`ff$cloNew`), so what
 * `rasen_canvas_schedule` receives is a heap object whose first word is a magic
 * number. Calling it directly jumped into the data segment.
 */
void *s_frame_cb = nullptr;

/** `ff$call` from the AOT runtime: dispatch a closure by its object. */
extern "C" long ff$call(void *clo, long a, long b, long c, long d);

void frame_timer_cb(lv_timer_t *t) {
    lv_timer_delete(t);
    void *cb = s_frame_cb;
    s_frame_cb = nullptr;
    if (cb) ff$call(cb, 0, 0, 0, 0);
    // The AOT runtime's collector is driven from `delayMs`, which ESP-IDF does
    // not route through the runtime (FreeRTOS owns the delay). Without a tick
    // the heap only ever collects on allocation failure, and a 60 Hz frame loop
    // allocates faster than that. One incremental step per frame keeps the
    // collector ahead of the loop.
    gcStepIdle();
}
} // namespace

/** Declared in rasen_aot.c: adds a widget to the focus ring. */
extern "C" void rasen_focus_add(lv_obj_t *obj);
extern "C" void rasen_focus_set_key_sink(lv_obj_t *obj);

namespace {
/** The AOT key callback, if the canvas declared `onKey`. */
void *s_key_cb = nullptr;

/**
 * LVGL key event -> AOT callback.
 *
 * The canvas takes focus as one widget, so the focus ring's navigation keys
 * arrive here instead of moving to a neighbour. `LV_KEY_UP`/`LV_KEY_ENTER` are
 * passed through as their LVGL codes; the game decides what they mean.
 */
void canvas_key_event_cb(lv_event_t *e) {
    void *cb = s_key_cb;
    if (!cb) return;
    const uint32_t key = lv_event_get_key(e);
    ff$call(cb, (long)key, 0, 0, 0);
}
} // namespace

void rasen_canvas_on_key(void *widget, void *handler) {
    if (!widget) return;
    s_key_cb = handler;
    // `lv_canvas` is not clickable by default, and an object that is not
    // clickable cannot take focus, so it would never receive a key event.
    lv_obj_add_flag((lv_obj_t *)widget, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_add_event_cb((lv_obj_t *)widget, canvas_key_event_cb, LV_EVENT_KEY, NULL);
    rasen_focus_add((lv_obj_t *)widget);
    // Take the arrow keys away from the focus ring: a game wants UP to flap,
    // not to tab to the next widget.
    rasen_focus_set_key_sink((lv_obj_t *)widget);
}

void rasen_canvas_schedule(void *cb) {
    if (!cb) return;
    // One pending frame at a time: a second request before the first runs would
    // draw twice for one change.
    if (s_frame_cb) return;
    s_frame_cb = cb;
    lv_timer_create(frame_timer_cb, 16, NULL);
}

void rasen_canvas_destroy(rasen_canvas_t *c) {
    if (!c) return;
    if (c->widget) lv_obj_delete(c->widget);
    delete c->gfx;
    free(c->buffer);
    free(c);
}

const uint8_t *rasen_canvas_buffer(rasen_canvas_t *c) {
    return c ? c->buffer : NULL;
}

void rasen_canvas_flush(rasen_canvas_t *c) {
    if (!c || !c->widget) return;
    lv_obj_invalidate(c->widget);
}

// ============================================================================
// State
// ============================================================================

void rasen_canvas_save(rasen_canvas_t *c) {
    if (!c) return;
    if (c->stack_top < kStackDepth) c->stack[c->stack_top++] = c->state;
}

void rasen_canvas_restore(rasen_canvas_t *c) {
    if (!c) return;
    if (c->stack_top > 0) c->state = c->stack[--c->stack_top];
}

void rasen_canvas_reset_transform(rasen_canvas_t *c) {
    if (!c) return;
    c->state.m = Matrix();
}

void rasen_canvas_translate(rasen_canvas_t *c, int32_t x, int32_t y) {
    if (!c) return;
    Matrix t;
    t.e = x;
    t.f = y;
    c->state.m = c->state.m.mul(t);
}

void rasen_canvas_scale(rasen_canvas_t *c, int32_t sx, int32_t sy) {
    if (!c) return;
    Matrix t;
    t.a = sx;
    t.d = sy;
    c->state.m = c->state.m.mul(t);
}

void rasen_canvas_rotate(rasen_canvas_t *c, int32_t radians) {
    if (!c) return;
    const float cs = cosf(radians);
    const float sn = sinf(radians);
    Matrix t;
    t.a = cs;
    t.b = sn;
    t.c = -sn;
    t.d = cs;
    c->state.m = c->state.m.mul(t);
}

void rasen_canvas_transform(rasen_canvas_t *c, int32_t a, int32_t b, int32_t cc, int32_t d, int32_t e, int32_t f) {
    if (!c) return;
    Matrix t;
    t.a = a;
    t.b = b;
    t.c = cc;
    t.d = d;
    t.e = e;
    t.f = f;
    c->state.m = c->state.m.mul(t);
}

void rasen_canvas_set_transform(rasen_canvas_t *c, int32_t a, int32_t b, int32_t cc, int32_t d, int32_t e, int32_t f) {
    if (!c) return;
    c->state.m.a = a;
    c->state.m.b = b;
    c->state.m.c = cc;
    c->state.m.d = d;
    c->state.m.e = e;
    c->state.m.f = f;
}

void rasen_canvas_set_alpha(rasen_canvas_t *c, int32_t alpha_milli) {
    if (!c) return;
    // Milli-units: the AOT caller passes i32, so 0..1 would quantise to 0 or 1.
    if (alpha_milli < 0) alpha_milli = 0;
    if (alpha_milli > 1000) alpha_milli = 1000;
    c->state.alpha = (float)alpha_milli / 1000.0f;
}

void rasen_canvas_set_fill(rasen_canvas_t *c, uint32_t rgb) {
    if (c) c->state.fill = rgb & 0xFFFFFF;
}

void rasen_canvas_set_stroke(rasen_canvas_t *c, uint32_t rgb) {
    if (c) c->state.stroke = rgb & 0xFFFFFF;
}

void rasen_canvas_set_line_width(rasen_canvas_t *c, int32_t w) {
    if (!c) return;
    c->state.line_width = w > 0 ? w : 1.0f;
}

void rasen_canvas_set_font_size(rasen_canvas_t *c, int32_t px) {
    if (!c) return;
    c->state.font_size = px > 0 ? px : 16;
}

void rasen_canvas_set_text_align(rasen_canvas_t *c, int32_t align) {
    if (c) c->state.text_align = align;
}

void rasen_canvas_set_text_baseline(rasen_canvas_t *c, int32_t baseline) {
    if (c) c->state.text_baseline = baseline;
}

// ============================================================================
// Paths
// ============================================================================

void rasen_canvas_begin_path(rasen_canvas_t *c) {
    if (!c) return;
    c->path_len = 0;
    c->path_closed = false;
}

void rasen_canvas_close_path(rasen_canvas_t *c) {
    if (!c) return;
    c->path_closed = true;
}

void rasen_canvas_move_to(rasen_canvas_t *c, int32_t x, int32_t y) {
    if (!c) return;
    if (c->path_len < kPathCapacity) c->path[c->path_len++] = {(float)x, (float)y};
}

void rasen_canvas_line_to(rasen_canvas_t *c, int32_t x, int32_t y) {
    if (!c) return;
    if (c->path_len < kPathCapacity) c->path[c->path_len++] = {(float)x, (float)y};
}

void rasen_canvas_quadratic_to(rasen_canvas_t *c, int32_t cx, int32_t cy, int32_t x, int32_t y) {
    if (!c) return;
    if (c->path_len == 0) return;
    const Point last = c->path[c->path_len - 1];
    flatten_quad(c, last.x, last.y, (float)cx, (float)cy, (float)x, (float)y);
}

void rasen_canvas_bezier_to(rasen_canvas_t *c, int32_t c1x, int32_t c1y, int32_t c2x, int32_t c2y, int32_t x, int32_t y) {
    if (!c) return;
    if (c->path_len == 0) return;
    const Point last = c->path[c->path_len - 1];
    flatten_cubic(c, last.x, last.y, (float)c1x, (float)c1y, (float)c2x, (float)c2y, (float)x, (float)y);
}

void rasen_canvas_arc(rasen_canvas_t *c, int32_t x, int32_t y, int32_t r, int32_t a0m, int32_t a1m, bool ccw) {
    if (!c) return;
    // Angles arrive in milliradians: the AOT caller passes i32, and a float
    // parameter would land in the FP argument registers instead of a0-a7.
    const float a0 = (float)a0m / 1000.0f;
    const float a1 = (float)a1m / 1000.0f;
    // Canvas 2D measures angles clockwise from +X with Y down, which is the
    // same convention as `cos`/`sin` here because Y already points down.
    float sweep = a1 - a0;
    if (!ccw && sweep < 0) sweep += 2.0f * (float)M_PI;
    if (ccw && sweep > 0) sweep -= 2.0f * (float)M_PI;
    const float steps_f = fabsf(sweep) / (2.0f * (float)M_PI) * 48.0f;
    int steps = (int)steps_f;
    if (steps < 4) steps = 4;
    for (int i = 0; i <= steps; i++) {
        const float t = a0 + sweep * ((float)i / steps);
        const float px = (float)x + cosf(t) * (float)r;
        const float py = (float)y + sinf(t) * (float)r;
        if (c->path_len < kPathCapacity) c->path[c->path_len++] = {px, py};
    }
}

void rasen_canvas_rect(rasen_canvas_t *c, int32_t x, int32_t y, int32_t w, int32_t h) {
    if (!c) return;
    rasen_canvas_move_to(c, x, y);
    rasen_canvas_line_to(c, x + w, y);
    rasen_canvas_line_to(c, x + w, y + h);
    rasen_canvas_line_to(c, x, y + h);
    c->path_closed = true;
}

void rasen_canvas_arc_to(rasen_canvas_t *c, int32_t x1, int32_t y1, int32_t x2, int32_t y2, int32_t r) {
    if (!c || c->path_len == 0) return;
    // The corner is `(x1, y1)`; the arc runs from the current point to the
    // point on the line toward `(x2, y2)`. For a right angle the two tangent
    // points are `r` away from the corner along each leg.
    const Point from = c->path[c->path_len - 1];
    const float d1x = from.x - (float)x1, d1y = from.y - (float)y1;
    const float d2x = (float)x2 - (float)x1, d2y = (float)y2 - (float)y1;
    const float l1 = sqrtf(d1x * d1x + d1y * d1y);
    const float l2 = sqrtf(d2x * d2x + d2y * d2y);
    if (l1 < 0.0001f || l2 < 0.0001f) {
        rasen_canvas_line_to(c, x1, y1);
        return;
    }
    // Unit vectors from the corner toward each leg.
    const float u1x = d1x / l1, u1y = d1y / l1;
    const float u2x = d2x / l2, u2y = d2y / l2;
    // Tangent points, `r` from the corner.
    const float t1x = (float)x1 + u1x * (float)r, t1y = (float)y1 + u1y * (float)r;
    const float t2x = (float)x1 + u2x * (float)r, t2y = (float)y1 + u2y * (float)r;
    // The arc centre is the corner offset by both unit vectors scaled by r.
    const float cx = (float)x1 + (u1x + u2x) * (float)r;
    const float cy = (float)y1 + (u1y + u2y) * (float)r;
    const float a0 = atan2f(t1y - cy, t1x - cx);
    const float a1 = atan2f(t2y - cy, t2x - cx);
    rasen_canvas_line_to(c, t1x, t1y);
    rasen_canvas_arc(c, (int32_t)cx, (int32_t)cy, r, (int32_t)(a0 * 1000.0f), (int32_t)(a1 * 1000.0f), false);
}

void rasen_canvas_fill(rasen_canvas_t *c) {
    if (!c || c->path_len < 3) return;
    const int n = flatten_path(c, g_scratch);
    fill_polygon(c, g_scratch, n, luma(c->state.fill), (uint8_t)(c->state.alpha * 255));
}

void rasen_canvas_stroke(rasen_canvas_t *c) {
    if (!c || c->path_len < 2) return;
    const int n = flatten_path(c, g_scratch);
    const uint8_t color = luma(c->state.stroke);
    const uint8_t alpha = (uint8_t)(c->state.alpha * 255);
    for (int i = 0; i + 1 < n; i++) {
        stroke_segment(c, g_scratch[i].x, g_scratch[i].y,
                       g_scratch[i + 1].x, g_scratch[i + 1].y,
                       color, alpha, c->state.line_width);
    }
    if (c->path_closed && n > 2) {
        stroke_segment(c, g_scratch[n - 1].x, g_scratch[n - 1].y,
                       g_scratch[0].x, g_scratch[0].y,
                       color, alpha, c->state.line_width);
    }
}

// ============================================================================
// Immediate shapes
// ============================================================================

void rasen_canvas_clear(rasen_canvas_t *c) {
    if (!c) return;
    memset(c->buffer, 0, (size_t)c->w * (size_t)c->h * sizeof(uint8_t));
}

void rasen_canvas_fill_rect(rasen_canvas_t *c, int32_t x, int32_t y, int32_t w, int32_t h) {
    if (!c) return;
    Point dev[4];
    c->state.m.apply(x, y, &dev[0].x, &dev[0].y);
    c->state.m.apply(x + w, y, &dev[1].x, &dev[1].y);
    c->state.m.apply(x + w, y + h, &dev[2].x, &dev[2].y);
    c->state.m.apply(x, y + h, &dev[3].x, &dev[3].y);
    fill_polygon(c, dev, 4, luma(c->state.fill), (uint8_t)(c->state.alpha * 255));
}

void rasen_canvas_stroke_rect(rasen_canvas_t *c, int32_t x, int32_t y, int32_t w, int32_t h) {
    if (!c) return;
    rasen_canvas_begin_path(c);
    rasen_canvas_rect(c, x, y, w, h);
    rasen_canvas_stroke(c);
}

void rasen_canvas_fill_circle(rasen_canvas_t *c, int32_t x, int32_t y, int32_t r) {
    if (!c) return;
    // A fan of 24 triangles reads as a circle at these sizes and costs far less
    // than a per-pixel distance test.
    constexpr int kSegments = 24;
    Point dev[kSegments];
    for (int i = 0; i < kSegments; i++) {
        const float t = (float)i / kSegments * 2.0f * (float)M_PI;
        c->state.m.apply(x + cosf(t) * r, y + sinf(t) * r, &dev[i].x, &dev[i].y);
    }
    fill_polygon(c, dev, kSegments, luma(c->state.fill), (uint8_t)(c->state.alpha * 255));
}

void rasen_canvas_stroke_circle(rasen_canvas_t *c, int32_t x, int32_t y, int32_t r) {
    if (!c) return;
    rasen_canvas_begin_path(c);
    rasen_canvas_arc(c, x, y, r, 0, 6283, false);
    rasen_canvas_stroke(c);
}

void rasen_canvas_fill_text(rasen_canvas_t *c, const char *text, int32_t x, int32_t y) {
    if (!c || !text || !c->gfx) return;
    float dx, dy;
    c->state.m.apply(x, y, &dx, &dy);
    c->gfx->setTextDatum(datum_for(c->state.text_align, c->state.text_baseline));
    c->gfx->setTextColor(luma(c->state.fill));
    c->gfx->setFont(font_for(c->state.font_size));
    // Probe: `draw_string` centres by subtracting half of `text_width`, so a
    // width of 0 leaves the string starting at x and running off the edge.
    c->gfx->drawString(text, (int32_t)dx, (int32_t)dy);
}

int32_t rasen_canvas_measure_text_packed(rasen_canvas_t *c, const char *text) {
    int32_t w = 0, h = 0;
    rasen_canvas_measure_text(c, text, &w, &h);
    return (w << 16) | (h & 0xFFFF);
}

void rasen_canvas_measure_text(rasen_canvas_t *c, const char *text, int32_t *w, int32_t *h) {
    if (!c || !c->gfx) {
        if (w) *w = 0;
        if (h) *h = 0;
        return;
    }
    c->gfx->setFont(font_for(c->state.font_size));
    if (w) *w = (int32_t)c->gfx->textWidth(text ? text : "");
    if (h) *h = (int32_t)c->gfx->fontHeight();
}
