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
#include "assets.h"

#include "esp_log.h"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "esp_lcd_panel_ops.h"
#include "esp_lcd_panel_io.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"

#include "lvgl.h"
#include "lgfx/v1/LGFX_Sprite.hpp"

#include <math.h>
#include <stdlib.h>
#include <string.h>

extern "C" void gcStepIdle(void);

// The board BSP exposes the panel and its IO so a non-LVGL renderer can push
// pixels itself. Declared here rather than including the BSP header: the canvas
// component must build without it.
extern "C" esp_lcd_panel_handle_t bsp_display_panel(void);
extern "C" esp_lcd_panel_io_handle_t bsp_display_io(void);

static bool panel_tx_done_cb(esp_lcd_panel_io_handle_t io, esp_lcd_panel_io_event_data_t *edata,
                             void *user_ctx);




// ============================================================================
// Trigonometry
// ============================================================================
//
// This board has no FPU (ESP32-C3 is RV32IMC), so every `sinf`/`cosf` is a
// software routine costing ~70 us. An `arc` flattens into up to 49 vertices and
// needs both functions per vertex, which measured 7 ms per circle and made the
// bird's three arcs the single largest cost in the frame (13.9 ms of 28.5 ms).
//
// A quarter-wave table is enough: the surface is 320 px, so 256 entries per
// quadrant quantizes to well under a tenth of a pixel, and the symmetry of the
// circle supplies the other three quadrants exactly.

/** sin(i * pi / 512) for i in 0..256, i.e. one quarter turn. */
static float s_sin_q[257];
static bool s_trig_ready;

static void trig_init(void) {
    if (s_trig_ready) return;
    // Computed once at boot with the accurate library routine, so the table's
    // error is whatever `sinf` has, not whatever the interpolation adds.
    for (int i = 0; i <= 256; i++) {
        s_sin_q[i] = sinf((float)i * (float)M_PI / 512.0f);
    }
    s_trig_ready = true;
}

/**
 * Sine and cosine of an angle in radians.
 *
 * Linear interpolation between table entries over a 512-steps-per-turn grid:
 * the worst-case error is about 1.2e-5, three orders of magnitude below one
 * subpixel of a 320 px surface.
 */
static void sincosf_fast(float radians, float *out_sin, float *out_cos) {
    // Steps of pi/512, so a full turn is 1024 steps.
    const float steps = radians * (512.0f / (float)M_PI);
    int32_t i = (int32_t)steps;
    float frac = steps - (float)i;
    if (i < 0) {
        // Negative angles: shift into the table's 0..1023 range.
        const int32_t turns = (-i + 1023) / 1024;
        i += turns * 1024;
        frac = steps - (float)i;
    }
    i &= 1023;
    const int32_t quad = i >> 8;   // 0..3
    const int32_t idx = i & 255;   // 0..255 within the quadrant

    // Within a quadrant the sine sweeps 0 -> 1 forward or backward; the cosine
    // is the sine a quarter turn ahead.
    float sn;
    float cs;
    const float f = frac;
    switch (quad) {
        case 0:
            sn = s_sin_q[idx] + (s_sin_q[idx + 1] - s_sin_q[idx]) * f;
            cs = s_sin_q[256 - idx] + (s_sin_q[255 - idx] - s_sin_q[256 - idx]) * f;
            break;
        case 1:
            sn = s_sin_q[256 - idx] + (s_sin_q[255 - idx] - s_sin_q[256 - idx]) * f;
            cs = -s_sin_q[idx] - (s_sin_q[idx + 1] - s_sin_q[idx]) * f;
            break;
        case 2:
            sn = -s_sin_q[idx] - (s_sin_q[idx + 1] - s_sin_q[idx]) * f;
            cs = -s_sin_q[256 - idx] - (s_sin_q[255 - idx] - s_sin_q[256 - idx]) * f;
            break;
        default:
            sn = -s_sin_q[256 - idx] - (s_sin_q[255 - idx] - s_sin_q[256 - idx]) * f;
            cs = s_sin_q[idx] + (s_sin_q[idx + 1] - s_sin_q[idx]) * f;
            break;
    }
    *out_sin = sn;
    *out_cos = cs;
}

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
    /** `fill`/`stroke` in RGB565, kept in step by the setters. */
    uint16_t fill565 = 0xFFFF;
    uint16_t stroke565 = 0xFFFF;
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

/**
 * Upper bound on bands. The allocation halves until it fits, so the count is
 * `h / band_h`; 8 covers a surface down to 40 rows per band, and the array is
 * pointers, not pixels.
 *
 * At namespace scope, not inside the anonymous namespace below: the struct
 * needs it for its arrays, and the struct is outside that namespace.
 */
constexpr int kMaxBands = 8;

/**
 * `LGFX_Sprite` with the font metrics exposed.
 *
 * Canvas's `textBaseline: 'alphabetic'` anchors the *baseline* — the line the
 * letters sit on — while LovyanGFX's `bottom_*` datum anchors the bottom of the
 * box, which is one descent lower. Drawing alphabetic text with `bottom_*` and
 * no offset put it a descent too high, which read as "the text is not aligned
 * with the bar".
 *
 * `_font_metrics` is protected, so the difference has to come from a subclass;
 * this is the only reason the sprite is not a plain `LGFX_Sprite`.
 */
class TextSprite : public lgfx::LGFX_Sprite {
public:
    using lgfx::LGFX_Sprite::LGFX_Sprite;

    /** Rows between the glyph baseline and the bottom of the text box. */
    int32_t fontDescent() const {
        const int32_t d = (int32_t)(_font_metrics.height - _font_metrics.baseline);
        return d > 0 ? d : 0;
    }
};

struct rasen_canvas_t {
    /** Logical surface: what the app draws against. */
    int32_t w = 0;
    int32_t h = 0;
    /**
     * Physical buffer: one band of the logical surface, `w` wide.
     *
     * A full-frame RGB565 surface is 153,600 B and no heap region on this board
     * can serve that (Retention RAM tops out at 114,688 B; the main region is
     * 122 KB allocated at boot and never merges with it). A band is `w` x
     * `band_h` x 2, which does fit, and it is also what LVGL borrows to refresh
     * the panel — so the frame is drawn once per band and flushed after each.
     *
     * The cost is drawing the whole scene once per band. At this size that is
     * cheaper than an L8 canvas: LVGL converting 76,800 grey pixels to RGB565
     * on every refresh measured 49.7 ms, against a whole frame budget of 16 ms.
     */
    int32_t band_h = 0;
    /** Logical y of band row 0 (0 for the first band, `band_h` for the second). */
    int32_t band_y = 0;
    /**
     * One widget per band, each pinned to its own strip.
     *
     * A single widget moved between strips was the obvious design and it is
     * wrong: LVGL repaints the area a widget vacates with the screen background
     * (white here), so every frame painted a white seam at the band boundary
     * and the two halves visibly flickered as the widget jumped. Fixed widgets
     * never vacate anything, so only the strip that changed is repainted.
     */
    lv_obj_t *widgets[kMaxBands] = {};
    int32_t widget_count = 0;
    /** The widget `rasen_canvas_widget` reports: the first band's. */
    lv_obj_t *widget = nullptr;
    TextSprite *gfx = nullptr;
    /**
     * The panel, for pushing a band straight to it.
     *
     * Going through an `lv_canvas` widget cannot work with a shared buffer:
     * LVGL's own refresh timer can run after the band loop and repaint a strip
     * from pixels that belong to the other band, which showed up as a coloured
     * bar flickering across the text at the boundary. Pushing the band here is
     * synchronous and has no such window.
     */
    esp_lcd_panel_handle_t panel = nullptr;
    /**
     * Two buffers, alternating per band.
     *
     * One buffer forces the flush to wait out the whole SPI transfer before the
     * next band can draw, which measured 9.4 ms of idle CPU per band. With two,
     * band `i` draws into one buffer while band `i - 1` is still on the wire, so
     * the transfer overlaps the drawing.
     *
     * The alternation is a running counter, not `band_index & 1`. With an odd
     * band count the two agree inside a frame but not across one: the last band
     * of frame N and the first band of frame N+1 both landed on buffer 0, and
     * only the 1 ms timer period separated them. The transfer of the last band
     * was still reading that buffer while the next frame drew the sky into it
     * and byte-swapped it in place, so the bottom strip showed torn rows in
     * whatever colour the half-written bytes happened to be — a blue and black
     * band flickering at the foot of the screen. A counter keeps every reuse two
     * bands apart, which is ~14 ms of drawing against a ~5 ms transfer.
     *
     * Two full bands would be 153,600 B and the largest block is 114,688 B, so
     * the band height is halved to 80 rows: four bands, two buffers of 38,400 B.
     */
    uint8_t *buffers[2] = {};
    /** Bands drawn since creation; selects the buffer. See `buffers`. */
    int32_t band_seq = 0;
    /** The buffer the band being drawn writes into. */
    int32_t cur_buf = 0;
    /** The buffer `rasen_canvas_buffer` reports: the first one. */
    uint8_t *buffer = nullptr;

    State state;
    State stack[kStackDepth];
    int stack_top = 0;

    Point path[kPathCapacity];
    int path_len = 0;
    bool path_closed = false;

    /**
     * Logical y at the top of band `i`, and its height.
     *
     * Both derive from `band_h`, which is the *allocated* height and never
     * changes. The last band can be shorter; keeping the allocation height
     * fixed is what makes `band_top` stable across calls to
     * `rasen_canvas_band`, which used to shrink `band_h` and then compute the
     * next band's origin from the shrunken value.
     */
    int32_t band_top(int32_t i) const { return i * band_h; }
    int32_t band_height(int32_t i) const {
        const int32_t rest = h - band_top(i);
        return rest < band_h ? rest : band_h;
    }
    int32_t band_count() const { return (h + band_h - 1) / band_h; }

    /**
     * The buffer of the band currently being drawn.
     *
     * Every primitive writes through this rather than `buffer`, which is only
     * band 0's: with one buffer per band, writing to a fixed pointer would put
     * every band's pixels in the first strip.
     */
    /**
     * The buffer the band being drawn writes into.
     *
     * Alternating per band is what lets the previous band's transfer overlap
     * this one's drawing; `cur_buf` is set by `rasen_canvas_band`.
     */
    uint8_t *cur() const { return buffers[cur_buf] ? buffers[cur_buf] : buffer; }
};

namespace {

/**
 * Declared here because the band widgets register it during `create`, which is
 * textually earlier in the file than the definition below.
 */
static void canvas_cover_check_cb(lv_event_t *e);

/** One destination pixel. RGB565, matching the panel, so a flush is a memcpy. */
using px_t = uint16_t;

/**
 * Pack 0xRRGGBB into RGB565.
 *
 * The surface is RGB565 rather than 8-bit luminance because the panel is
 * RGB565: an L8 canvas makes LVGL convert all 76,800 pixels on every refresh
 * (measured 49.7 ms of a 71 ms frame), and it is also what forced every colour
 * onto the grey axis.
 *
 * A full-frame RGB565 buffer is 153,600 B, which no single heap region on this
 * board can serve — Retention RAM tops out at 114,688 B and the main region is
 * already 122 KB allocated at boot and never merges with it. `rasen_canvas_create`
 * therefore keeps the canvas at the top of the screen and a second band-slot
 * below it, so the surface never has to be one contiguous 150 KB.
 */
inline px_t rgb565(uint32_t rgb) {
    const uint32_t r = (rgb >> 16) & 0xFF;
    const uint32_t g = (rgb >> 8) & 0xFF;
    const uint32_t b = rgb & 0xFF;
    return (px_t)(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3));
}

/**
 * The same colour with its two bytes exchanged.
 *
 * `rasen_canvas_flush` byte-swaps every band before handing it to the panel,
 * which means the buffer has to hold *logical* RGB565 values — a native
 * `uint16_t`, which `fill_polygon` writes directly. LovyanGFX does not agree:
 * the sprite is declared `rgb565_2Byte`, so every glyph it renders is already
 * swapped, and the flush swaps it a second time. Shapes were never affected
 * because none of them go through LovyanGFX.
 *
 * The declared depth cannot be corrected either: `setBuffer` takes the depth as
 * a `uint8_t`, and `rgb565_nonswapped` is `16 | 0x0100`, so the flag truncates
 * away and the sprite stays on the swapped format. Pre-swapping the colour at
 * this one call site is therefore the fix, and it is the narrow one: the value
 * the panel ends up with is exactly `rgb565(color)`.
 *
 * The symptom that found this: text in a colour that is not swap-symmetric. A
 * cream `#FFE9C8` label arrived blue-violet, while the white labels before it
 * had looked perfectly fine.
 */
inline px_t swap565(px_t v) {
    return (px_t)((v >> 8) | (v << 8));
}

/** Blend `src` over `dst` at `alpha`, per channel. */
inline px_t blend(px_t dst, px_t src, uint8_t alpha) {
    if (alpha >= 255) return src;
    if (alpha == 0) return dst;
    const uint32_t dr = (dst >> 11) & 0x1F, dg = (dst >> 5) & 0x3F, db = dst & 0x1F;
    const uint32_t sr = (src >> 11) & 0x1F, sg = (src >> 5) & 0x3F, sb = src & 0x1F;
    const uint32_t r = (sr * alpha + dr * (255 - alpha)) / 255;
    const uint32_t g = (sg * alpha + dg * (255 - alpha)) / 255;
    const uint32_t b = (sb * alpha + db * (255 - alpha)) / 255;
    return (px_t)((r << 11) | (g << 5) | b);
}

/**
 * Write one pixel through the alpha blend, clipped to the surface.
 *
 * `y` is logical; only rows inside the band being drawn land anywhere. That
 * one subtraction is the whole of the banding: every rasteriser above this
 * point keeps working in logical coordinates and never learns the buffer is a
 * slice.
 */
inline void put_pixel(rasen_canvas_t *c, int32_t x, int32_t y, px_t color, uint8_t alpha) {
    if (x < 0 || y < 0 || x >= c->w || y >= c->h) return;
    const int32_t by = y - c->band_y;
    if (by < 0 || by >= c->band_h) return;
    px_t *p = &((px_t *)c->cur())[(size_t)by * (size_t)c->w + x];
    *p = blend(*p, color, alpha);
}

/**
 * Fill a convex polygon by scanline.
 *
 * The path flattener produces convex pieces (a circle becomes a fan of
 * triangles, a rect is one quad), so a scanline fill is enough and avoids
 * pulling in a full polygon rasterizer.
 */
void fill_polygon(rasen_canvas_t *c, const Point *pts, int n, px_t color, uint8_t alpha) {
    if (n < 3) return;
    const uint32_t _pt0 = (uint32_t)esp_timer_get_time();
    float min_y = pts[0].y, max_y = pts[0].y;
    for (int i = 1; i < n; i++) {
        if (pts[i].y < min_y) min_y = pts[i].y;
        if (pts[i].y > max_y) max_y = pts[i].y;
    }
    // Reject before touching a scanline: with two bands, roughly half the
    // shapes miss the band being drawn, and every one of those would otherwise
    // pay for the edge walk below.
    if (max_y < (float)c->band_y || min_y > (float)(c->band_y + c->band_h)) return;
    int32_t y0 = (int32_t)floorf(min_y);
    int32_t y1 = (int32_t)ceilf(max_y);
    // Only the band being drawn is worth scanning, and that is also what keeps
    // a two-band frame from costing two full rasters.
    if (y0 < c->band_y) y0 = c->band_y;
    const int32_t band_end = c->band_y + c->band_h - 1;
    if (y1 > band_end) y1 = band_end;
    if (y1 > c->h - 1) y1 = c->h - 1;
    if (y0 > y1) return;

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
            if (xa > xb) continue;
            px_t *row = (px_t *)c->cur() + (size_t)(y - c->band_y) * (size_t)c->w;
            // An opaque run needs no per-pixel blend, and a 16-bit value cannot
            // go through memset. Wide runs are splatted a word at a time: a
            // circle's middle scanlines are 20+ pixels, so this is the common
            // case and it halves the stores.
            if (alpha >= 255) {
                const int32_t run = xb - xa + 1;
                if (run >= 8) {
                    const uint32_t pat = ((uint32_t)color << 16) | color;
                    uint32_t *w32 = (uint32_t *)(row + xa);
                    const int32_t words = run >> 1;
                    for (int32_t i = 0; i < words; i++) w32[i] = pat;
                    if (run & 1) row[xb] = color;
                } else {
                    for (int32_t x = xa; x <= xb; x++) row[x] = color;
                }
                continue;
            }
            for (int32_t x = xa; x <= xb; x++) {
                row[x] = blend(row[x], color, alpha);
            }
        }
    }
}

/** Draw a line with the current width, as a quad so width is honoured. */
void stroke_segment(rasen_canvas_t *c, float x0, float y0, float x1, float y1,
                    px_t color, uint8_t alpha, float width) {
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
    // Each threshold is the face's own height, not its width. `AsciiFont24x48`
    // is 24 wide and 48 tall, so gating it on 24 drew a `fontSize={24}` string
    // at twice the size asked for — the score rendered as a 48px "0" that
    // overflowed the top of the screen. A request is rounded down to the
    // largest face that fits: text that overflows its box is worse than text
    // that is a little small.
    if (px >= 48) return &lgfx::fonts::AsciiFont24x48;
    if (px >= 16) return &lgfx::fonts::Font2;
    return &lgfx::fonts::Font0;
}

/**
 * The `textBaseline` values, as the TypeScript side encodes them.
 *
 * Kept in step with `baselineCode` in `aot/canvas.ts`. `alphabetic` needs its
 * own value rather than sharing `bottom`: the two anchor the box one descent
 * apart, and `fill_text` has to tell them apart to place the string where a
 * browser canvas would.
 */
constexpr int32_t kBaselineTop = 0;
constexpr int32_t kBaselineMiddle = 1;
constexpr int32_t kBaselineBottom = 2;
constexpr int32_t kBaselineAlphabetic = 3;

/** Map the Canvas 2D text alignment onto LovyanGFX's datum. */
lgfx::textdatum_t datum_for(int32_t align, int32_t baseline) {
    // LovyanGFX datums are named by where the anchor sits inside the text box.
    // `alphabetic` is anchored like the box bottom here and then shifted by the
    // descent in `fill_text`, so it uses the same datum.
    if (baseline == kBaselineAlphabetic) baseline = kBaselineBottom;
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

/**
 * The app's input callback, if it defined one.
 *
 * Same weak-symbol convention `rasen_buttons.c` uses: the compiler emits the
 * symbol unmangled for any `on*` function the app defines. Its presence means
 * the app owns the buttons, so the focus ring — and the band widgets that exist
 * to serve it — are unnecessary.
 */
extern "C" void onInput(int32_t code, int32_t event) __attribute__((weak));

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
    // Two buffers, each one band tall: LovyanGFX draws into one while the other
    // is on the wire. See `buffers` on the struct for why two and why the band
    // height is halved.
    //
    // Start at the whole surface and halve until both fit. The band count grows
    // as the height shrinks, so the loop also stops when it would exceed
    // `kMaxBands`.
    // Three bands is the measured optimum: two would need 2 x 76,800 B and the
    // largest block is 114,688 B, so the loop falls back to four. Three bands
    // of 107 rows fit two buffers in 102,720 B and draw the scene three times
    // instead of four.
    c->band_h = (h + 2) / 3;
    for (;;) {
        const int32_t bands = (h + c->band_h - 1) / c->band_h;
        if (bands <= kMaxBands) {
            const size_t bytes = (size_t)w * (size_t)c->band_h * sizeof(px_t);
            c->buffers[0] = (uint8_t *)calloc(1, bytes);
            c->buffers[1] = c->buffers[0] ? (uint8_t *)calloc(1, bytes) : nullptr;
            if (c->buffers[0] && c->buffers[1]) break;
            free(c->buffers[0]);
            free(c->buffers[1]);
            c->buffers[0] = c->buffers[1] = nullptr;
        }
        if (c->band_h <= 1) {
            ESP_LOGE("rasen_canvas", "buffer alloc failed (%d x %d, %d bands)",
                     (int)w, (int)h, (int)bands);
            free(c);
            return NULL;
        }
        c->band_h /= 2;
    }
    c->buffer = c->buffers[0];

    // The panel, for pushing bands directly. A canvas that cannot reach it
    // still draws; it just never reaches the screen.
    c->panel = bsp_display_panel();

    trig_init();
    c->gfx = new TextSprite();
    if (!c->gfx) {
        ESP_LOGE("rasen_canvas", "sprite alloc failed");
        free(c->buffers[0]);
        free(c->buffers[1]);
        free(c);
        return NULL;
    }
    // `setBuffer` takes the depth explicitly: passing 0 keeps whatever
    // `setColorDepth` set, but the sprite's own `deleteSprite` inside
    // `setBuffer` resets the conversion, so the depth has to be given here.
    // `rgb565_nonswapped`, not `rgb565_2Byte`.
    //
    // The two names are both 16 bits and differ only in byte order, and the
    // difference is invisible until something is written by LovyanGFX instead
    // of by our own rasteriser. The buffer holds *logical* RGB565 values (a
    // native `uint16_t`), and `rasen_canvas_flush` byte-swaps the whole band
    // before handing it to the panel. That is the panel's order, so the buffer
    // must not be in it: `rgb565_2Byte` declares the buffer as already swapped,
    // LovyanGFX therefore pre-swaps every glyph it writes, and the flush then
    // swapped it a second time. Shapes were unaffected because they go through
    // `fill_polygon`. The visible bug was text in a colour that is not
    // swap-symmetric — a cream `#FFE9C8` label arrived blue-violet — which is
    // also why this went unnoticed for so long: the labels written so far were
    // white, and white survives a byte swap.
    c->gfx->setBuffer(c->buffers[0], w, c->band_h, (uint8_t)lgfx::rgb565_nonswapped);
    c->gfx->setTextWrap(false);

    // One plain object per band, covering that strip.
    //
    // Deliberately *not* an `lv_canvas`: a canvas owns a buffer and LVGL
    // refreshes it from its own timer, which is exactly the race that painted
    // one band's pixels into the other's strip. These objects exist only to
    // take focus and to give the host something to reparent; the pixels reach
    // the panel through `rasen_canvas_flush`.
    // A game owns its own input, so the band widgets have nothing to do.
    //
    // They exist to take focus: with no `onInput` the buttons walk a focus ring
    // and activate widgets, which is how a paged UI works with three keys and no
    // touchscreen. An app that defines `onInput` bypasses that path entirely,
    // and LVGL then refreshes three full-screen objects every handler pass for
    // nothing — snake went from 22.2 to 27.0 fps once they were skipped.
    const bool wants_focus_ring = onInput == nullptr;
    const int32_t bands = c->band_count();
    for (int32_t i = 0; wants_focus_ring && i < bands && i < kMaxBands; i++) {
        lv_obj_t *wgt = lv_obj_create(lv_screen_active());
        if (!wgt) {
            ESP_LOGE("rasen_canvas", "lv_obj_create failed (band %d)", (int)i);
            for (int32_t j = 0; j < c->widget_count; j++) lv_obj_delete(c->widgets[j]);
            delete c->gfx;
            free(c->buffers[0]);
            free(c->buffers[1]);
            free(c);
            return NULL;
        }
        lv_obj_set_size(wgt, w, c->band_height(i));
        lv_obj_set_pos(wgt, 0, c->band_top(i));
        // A fixed-size surface, not a layout participant. Under a flex parent
        // LVGL recomputes a child's size from the flex rules, and a child with
        // no grow factor collapses to 0x0.
        lv_obj_add_flag(wgt, LV_OBJ_FLAG_IGNORE_LAYOUT);
        lv_obj_remove_flag(wgt, LV_OBJ_FLAG_SCROLLABLE);
        // Transparent and borderless: nothing here is ever painted by LVGL, so
        // any style it applies would only cost a redraw.
        lv_obj_set_style_bg_opa(wgt, LV_OPA_TRANSP, 0);
        lv_obj_set_style_border_width(wgt, 0, 0);
        // Declare the band opaque so a refresh does not erase it first. See
        // `canvas_cover_check_cb`: without this a key press flushes the screen
        // black for a frame.
        lv_obj_add_event_cb(wgt, canvas_cover_check_cb, LV_EVENT_COVER_CHECK, NULL);
        c->widgets[i] = wgt;
        c->widget_count = i + 1;
    }
    c->widget = c->widgets[0];
    ESP_LOGI("rasen_canvas", "buffer=%p sprite=%p w=%d h=%d depth=%d bands=%d",
             (void *)c->buffer, c->gfx->getBuffer(), (int)w, (int)h,
             (int)c->gfx->getColorDepth(), (int)bands);
    return c;
}

void *rasen_canvas_widget(rasen_canvas_t *c) {
    if (!c) return NULL;
    // A scene with no focus-ring widgets still has to look like a widget to the
    // host: `canvas()` bails out and mounts nothing when this is null.
    return c->widget ? c->widget : (void *)1;
}

/**
 * Point the surface at band `i`.
 *
 * Only the drawing origin moves. The widgets are created once, one per strip,
 * and never move or resize: mutating them per frame made LVGL repaint the
 * vacated area with the screen background, which showed up as a white seam at
 * the band boundary and as flicker.
 */
void rasen_canvas_band(rasen_canvas_t *c, int32_t i) {
    if (!c || i < 0 || i >= c->band_count()) return;
    c->band_y = c->band_top(i);
    // A running counter, not `i & 1`: with an odd band count the last band of
    // one frame and the first of the next would share a buffer, and the next
    // frame would draw into it while the previous transfer was still reading
    // it. See `buffers`.
    c->cur_buf = c->band_seq & 1;
    c->band_seq++;
    // Retarget the sprite at this band's buffer. The stride is the allocation
    // height, which never changes.
    if (c->gfx && c->buffers[c->cur_buf]) {
        c->gfx->setBuffer(c->buffers[c->cur_buf], c->w, c->band_h, (uint8_t)lgfx::rgb565_nonswapped);
    }
}

int32_t rasen_canvas_band_count(rasen_canvas_t *c) {
    return c ? c->band_count() : 0;
}

void rasen_canvas_reparent(void *widget, void *parent) {
    if (!widget || !parent) return;
    lv_obj_set_parent((lv_obj_t *)widget, (lv_obj_t *)parent);
}

/**
 * Move every band's widget under `parent`.
 *
 * `rasen_canvas_reparent` takes one widget because that is what the host has a
 * handle for, but the surface is several widgets now: moving only the first
 * would leave the other strips on the active screen, outside the container.
 */
void rasen_canvas_reparent_all(rasen_canvas_t *c, void *parent) {
    if (!c || !parent) return;
    for (int32_t i = 0; i < c->widget_count; i++) {
        if (c->widgets[i]) lv_obj_set_parent(c->widgets[i], (lv_obj_t *)parent);
    }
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

/** The persistent frame timer, created on the first request. */
static lv_timer_t *s_frame_timer = nullptr;

/** `ff$call` from the AOT runtime: dispatch a closure by its object. */
extern "C" long ff$call(void *clo, long a, long b, long c, long d);

/** Which logical rows the flush calls in this frame covered. */
static uint32_t s_flushes = 0;

static uint32_t s_flush_us;

static uint32_t s_flush_n;


/** Set by `rasen_canvas_schedule`, cleared here. */
static volatile int s_frame_pending = 0;

void frame_timer_cb(lv_timer_t *t) {
    // The timer is persistent: a frame is owed only when something asked for
    // one. Deleting and recreating it per frame would put `lv_timer_create` on
    // the input path, which cannot run without the LVGL lock — and the lock is
    // exactly what the button task was timing out on.
    (void)t;
    if (!s_frame_pending) return;
    s_frame_pending = 0;
    void *cb = s_frame_cb;
    s_frame_cb = nullptr;
    // Frame cost, sampled: drawing is the only thing in here worth measuring,
    // and a log line per frame would dominate it.
    static uint32_t s_frames = 0;
    static uint32_t s_draw_us = 0;
    static uint32_t s_gap_us = 0;
    static uint32_t s_window_start = 0;
    // Gap since the previous callback returned = LVGL's refresh plus the timer
    // wait. Splitting it from the draw cost is what tells "the game is slow"
    // apart from "getting pixels to the panel is slow".
    static uint32_t s_prev_end = 0;
    const uint32_t t0 = (uint32_t)esp_timer_get_time();
    const uint32_t gap = s_prev_end ? (t0 - s_prev_end) : 0;
    s_prev_end = t0;
    if (cb) ff$call(cb, 0, 0, 0, 0);
    s_draw_us += (uint32_t)esp_timer_get_time() - t0;
    s_gap_us += gap;
    s_prev_end = (uint32_t)esp_timer_get_time();
    if (++s_frames >= 60) {
        const uint32_t now = (uint32_t)esp_timer_get_time();
        const uint32_t elapsed = now - s_window_start;
        ESP_LOGI("rasen_canvas", "fps=%.1f draw=%.2fms gap=%.2fms bands=%u",
                 elapsed ? (s_frames * 1000000.0f / (float)elapsed) : 0.0f,
                 (float)s_draw_us / (float)s_frames / 1000.0f,
                 (float)s_gap_us / (float)s_frames / 1000.0f,
                 (unsigned)(s_flushes / s_frames));
        s_flushes = 0;
        s_gap_us = 0;
        s_frames = 0;
        s_draw_us = 0;
        s_window_start = now;
    }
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
/**
 * Tell LVGL this band's widget covers its own area opaquely.
 *
 * The widget has no background of its own — `LV_OPA_TRANSP`, because LVGL never
 * paints these pixels; `rasen_canvas_flush` pushes them straight to the panel.
 * The default handler reads that transparency as `NOT_COVER`, so every LVGL
 * refresh erased the strip with the screen background before compositing, and
 * the frame loop then redrew over it. Pressing a button invalidates the focused
 * widget, which turned that erase into a whole-screen black flash between the
 * press and the next frame — the visible symptom was "the screen goes black
 * every time I press".
 *
 * Answering `COVER` is the literal truth for this surface: every pixel of the
 * band is written by the flush, before and after any LVGL pass. Declaring it
 * lets the refresh stop erasing underneath us.
 */
static void canvas_cover_check_cb(lv_event_t *e) {
    // `lv_cover_check_info_t` lives in an internal header, so this goes through
    // the public setter rather than touching the struct.
    lv_event_set_cover_res(e, LV_COVER_RES_COVER);
}

} // namespace


int32_t rasen_canvas_screen_width(void) {
    lv_display_t *d = lv_display_get_default();
    return d ? (int32_t)lv_display_get_horizontal_resolution(d) : 0;
}

int32_t rasen_canvas_screen_height(void) {
    lv_display_t *d = lv_display_get_default();
    return d ? (int32_t)lv_display_get_vertical_resolution(d) : 0;
}

// Number of `fill` calls since the last read. A frame's fill count is the
// cheapest proof of how many shapes the scene actually emitted, which is what
// `each` has to get right.
static int32_t g_fill_calls = 0;

int32_t rasen_canvas_fill_calls(void) {
    const int32_t n = g_fill_calls;
    g_fill_calls = 0;
    return n;
}

/**
 * Blit one frame of a sprite sheet, nearest-neighbour.
 *
 * `asset` indexes the generated table and `frame` counts along the strip, so
 * seven arguments. That is not a detail of taste: the AOT calling convention
 * passes at most eight, and a crop-and-place API needs ten. The sheets this
 * project uses are all single-row strips, so a frame index is the whole of the
 * source rect — if a future sheet is a grid, this grows a `columns` argument and
 * the frame is decomposed here rather than at every call site.
 *
 * Nearest-neighbour rather than bilinear: the sprites are pixel art and the
 * destinations are 1:1, 2:1 or 3:1, where repeating a source column is not just
 * cheaper, it is the correct look. The step is 16.16 fixed point, so a 33 px
 * frame scaled to 50 px still lands on every source column at least once.
 *
 * Alpha is a colour key: a zero source pixel is skipped. One compare per pixel,
 * no second buffer, and the converter fails the build if an opaque pixel is
 * zero.
 */
void rasen_canvas_draw_frame(rasen_canvas_t *c, int32_t asset, int32_t frame,
                             int32_t dx, int32_t dy, int32_t dw, int32_t dh) {
    if (!c || asset < 0 || asset >= rasen_asset_count) return;
    const rasen_asset_t &a = rasen_assets[asset];
    if (frame < 0 || frame >= a.frames) return;
    const int32_t sw = a.fw;
    const int32_t sh = a.fh;
    if (dw <= 0 || dh <= 0) return;

    int32_t top = dy;
    int32_t bot = dy + dh;
    if (bot <= c->band_y || top >= c->band_y + c->band_h) return;
    if (top < c->band_y) top = c->band_y;
    if (bot > c->band_y + c->band_h) bot = c->band_y + c->band_h;
    if (bot > c->h) bot = c->h;

    int32_t left = dx;
    int32_t right = dx + dw;
    if (left < 0) left = 0;
    if (right > c->w) right = c->w;
    if (left >= right || top >= bot) return;

    const uint32_t stepX = ((uint32_t)sw << 16) / (uint32_t)dw;
    const uint32_t stepY = ((uint32_t)sh << 16) / (uint32_t)dh;
    const int32_t sheet_w = a.frames * a.fw;
    const int32_t sx = frame * a.fw;
    const uint32_t fx0 = (uint32_t)(left - dx) * stepX;

    for (int32_t y = top; y < bot; y++) {
        const uint32_t fy = (uint32_t)(y - dy) * stepY;
        const int32_t row = (int32_t)(fy >> 16);
        if (row < 0 || row >= sh) continue;
        const uint16_t *src = a.px + (size_t)row * (size_t)sheet_w + sx;
        px_t *dst = (px_t *)c->cur() + (size_t)(y - c->band_y) * (size_t)c->w;
        uint32_t fx = fx0;
        for (int32_t x = left; x < right; x++) {
            const int32_t col = (int32_t)(fx >> 16);
            fx += stepX;
            if (col >= sw) break;
            const uint16_t v = src[col];
            if (v == 0) continue;
            dst[x] = v;
        }
    }
}

int32_t rasen_canvas_now_ms(void) {
    return (int32_t)(esp_timer_get_time() / 1000);
}

/**
 * Microseconds since boot.
 *
 * `now_ms` is what a game clock wants; this is what a probe wants, because a
 * blit is tens of microseconds and a millisecond resolution would report zero
 * for every one of them.
 */
int32_t rasen_canvas_now_us(void) {
    return (int32_t)esp_timer_get_time();
}

/**
 * Count the non-transparent pixels in a rectangle of the band being drawn.
 *
 * A read-back for probes: after compositing a sprite, counting the non-zero
 * pixels inside its destination rect is the cheapest way to prove from the
 * serial console that pixels actually landed — with no camera pointed at the
 * panel.
 */
int32_t rasen_canvas_probe_rect(rasen_canvas_t *c, int32_t x, int32_t y, int32_t w, int32_t h) {
    if (!c || w <= 0 || h <= 0) return 0;
    int32_t n = 0;
    for (int32_t row = 0; row < h; row++) {
        const int32_t sy = y + row;
        if (sy < c->band_y || sy >= c->band_y + c->band_h) continue;
        const px_t *src = (const px_t *)c->cur() + (size_t)(sy - c->band_y) * (size_t)c->w;
        for (int32_t col = 0; col < w; col++) {
            const int32_t sx = x + col;
            if (sx < 0 || sx >= c->w) continue;
            if (src[sx] != 0) n++;
        }
    }
    return n;
}

void rasen_canvas_schedule(void *cb) {
    if (!cb) return;
    // One pending frame at a time: a second request before the first runs would
    // draw twice for one change.
    if (s_frame_cb) return;
    s_frame_cb = cb;
    s_frame_pending = 1;
    if (s_frame_timer) return;
    // One millisecond, not 16.
    //
    // The period is the delay before the *next* frame is due, and it is added
    // to whatever the frame itself costs. A 40 ms scene therefore ran at 56 ms
    // (18 fps) instead of 40 ms (25 fps): the cap only makes sense when drawing
    // is cheaper than the cap.
    //
    // Not zero, though. Zero makes `lv_timer_handler` return 0, so the LVGL
    // task stops delaying altogether — it redraws back to back, the idle task
    // never runs, and the task watchdog fires every five seconds. One
    // millisecond is enough for the port's own task to yield: it costs 1/40 of
    // the frame and keeps the system healthy.
    // Created once, on the first request. Every later request only sets the
    // pending flag, so the input path never touches LVGL.
    s_frame_timer = lv_timer_create(frame_timer_cb, 1, NULL);
}

void rasen_canvas_destroy(rasen_canvas_t *c) {
    if (!c) return;
    for (int32_t i = 0; i < c->widget_count; i++) {
        if (c->widgets[i]) lv_obj_delete(c->widgets[i]);
    }
    delete c->gfx;
    free(c->buffers[0]);
    free(c->buffers[1]);
    free(c);
}

const uint8_t *rasen_canvas_buffer(rasen_canvas_t *c) {
    return c ? c->buffer : NULL;
}

static volatile uint32_t s_tx_done_count;


static bool panel_tx_done_cb(esp_lcd_panel_io_handle_t io, esp_lcd_panel_io_event_data_t *edata,
                             void *user_ctx) {
    (void)io;
    (void)edata;
    s_tx_done_count++;
    SemaphoreHandle_t sem = (SemaphoreHandle_t)user_ctx;
    BaseType_t hp = pdFALSE;
    if (sem) xSemaphoreGiveFromISR(sem, &hp);
    return hp == pdTRUE;
}

void rasen_canvas_flush(rasen_canvas_t *c) {
    if (!c || !c->panel) return;
    const int32_t band = c->band_h ? c->band_y / c->band_h : 0;
    const int32_t y0 = c->band_y;
    const int32_t y1 = c->band_y + c->band_height(band);
    if (y1 <= y0) return;
    // Straight to the panel, not through an `lv_canvas`.
    //
    // A canvas widget would be refreshed by LVGL's own timer, which can run
    // after this loop and repaint a strip from the other band's pixels — the
    // coloured bar that flickered across the text. Pushing here is synchronous:
    // the transfer is complete before the next band overwrites the buffer.
    // The panel takes big-endian RGB565; the buffer is little-endian. The BSP's
    // LVGL port does this with `swap_bytes = true`, which only applies to
    // LVGL's own flush — pushing the buffer ourselves has to swap it here.
    // Swapping in place is safe: the next band redraws every pixel.
    {
        uint16_t *px = (uint16_t *)c->cur();
        const size_t n = (size_t)c->w * (size_t)(y1 - y0);
        // Two pixels per iteration: swap each half-word of a 32-bit load and
        // store it back. The byte-at-a-time form cost 6.4 ms per frame here,
        // which is a third of everything the panel link is given. `n` is even
        // (the width is) and the buffer is heap-allocated, so the 32-bit view is
        // aligned.
        uint32_t *w32 = (uint32_t *)px;
        const size_t n32 = n >> 1;
        for (size_t i = 0; i < n32; i++) {
            const uint32_t v = w32[i];
            w32[i] = ((v & 0x00FF00FFu) << 8) | ((v >> 8) & 0x00FF00FFu);
        }
        if (n & 1) {
            const size_t i = n - 1;
            px[i] = (uint16_t)((px[i] >> 8) | (px[i] << 8));
        }
    }
    esp_lcd_panel_draw_bitmap(c->panel, 0, y0, c->w, y1, c->cur());
    // `draw_bitmap` queues the transfer and returns; the buffer cannot be
    // reused until it lands. The BSP's LVGL port owns the completion callback,
    // so wait on the panel's own idle state instead of a private semaphore.
    // `draw_bitmap` queues the transfer and returns. The buffer cannot be
    // reused until it lands, and the completion callback belongs to the BSP's
    // LVGL port — taking it over deadlocks that port's own flush. Waiting on
    // the queue draining is enough: the SPI driver runs the transfer from its
    // own task, so a short yield lets it finish.
    // No wait: the next band draws into the other buffer, so this transfer
    // overlaps it. The buffer is only reused two bands later, by which point
    // the SPI driver has long finished with it.
    s_flushes++;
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
    float cs;
    float sn;
    sincosf_fast(radians, &sn, &cs);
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
    if (!c) return;
    const uint32_t now = (uint32_t)esp_timer_get_time();
    c->state.fill = rgb & 0xFFFFFF;
    // Pack once, here, rather than per pixel: the rasterisers take RGB565 and
    // converting inside `put_pixel` would repeat the shift for every pixel of
    // every shape.
    c->state.fill565 = rgb565(c->state.fill);
}

void rasen_canvas_set_stroke(rasen_canvas_t *c, uint32_t rgb) {
    if (!c) return;
    c->state.stroke = rgb & 0xFFFFFF;
    c->state.stroke565 = rgb565(c->state.stroke);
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
    // Segment count from arc length, not a fixed 48 per turn.
    //
    // A fixed count is wrong at both ends: the bird's 11 px circles were
    // flattened into 49 vertices each, which is a vertex every 1.4 px, and the
    // scanline fill then walked 49 edges per row for a shape 22 px tall. One
    // vertex per 4 px of arc is smooth at this size and cuts the work by two
    // thirds. The floor keeps a tiny arc from degenerating into a triangle.
    const float arc_len = fabsf(sweep) * (float)r;
    int steps = (int)(arc_len / 4.0f);
    if (steps < 6) steps = 6;
    if (steps > 48) steps = 48;
    for (int i = 0; i <= steps; i++) {
        const float t = a0 + sweep * ((float)i / steps);
        float sn;
        float cs;
        sincosf_fast(t, &sn, &cs);
        const float px = (float)x + cs * (float)r;
        const float py = (float)y + sn * (float)r;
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
    g_fill_calls++;
    if (!c || c->path_len < 3) return;
    const int n = flatten_path(c, g_scratch);
    fill_polygon(c, g_scratch, n, c->state.fill565, (uint8_t)(c->state.alpha * 255));
}

void rasen_canvas_stroke(rasen_canvas_t *c) {
    if (!c || c->path_len < 2) return;
    const int n = flatten_path(c, g_scratch);
    const px_t color = c->state.stroke565;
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
    // Timed because it is called twice per frame and writes 76,800 B each time.
    memset(c->cur(), 0, (size_t)c->w * (size_t)c->band_h * sizeof(px_t));
}

void rasen_canvas_fill_rect(rasen_canvas_t *c, int32_t x, int32_t y, int32_t w, int32_t h) {
    g_fill_calls++;
    if (!c) return;
    // Axis-aligned and fully opaque is by far the common case — a background,
    // a pipe, the ground — and it needs none of the polygon machinery. The
    // general path evaluates a scanline in floating point and calls
    // `put_pixel` (with its alpha blend) once per pixel, which for a full
    // 240x320 clear is 76 800 iterations of float math and a branch. A wide
    // opaque run is a 32-bit pattern store per two pixels, then one `memcpy`
    // per row.
    const Matrix &m = c->state.m;
    const bool axis_aligned = m.b == 0.0f && m.c == 0.0f && m.a == 1.0f && m.d == 1.0f;

    // A translated-only, axis-aligned rectangle — the shape every `rect`
    // produces — can be filled a row at a time in integer coordinates whether
    // or not it is opaque. Only the opaque case used to take a fast path, so a
    // rectangle with any `opacity` fell through to the scanline rasteriser
    // below: it walks all four edges in floating point and runs an insertion
    // sort for *every scanline*, then blends per pixel.
    //
    // That is not a small difference. Measured on a full-screen scene with the
    // prompt shapes at `opacity={() => visible()}`, the opaque rectangles
    // averaged 250 us per band and the translucent ones 1 150 us — four and a
    // half times as much, for the same pixels. The whole frame was 96 ms, of
    // which 27.6 ms was this path. Removing the `opacity` bindings entirely
    // brought the frame to 69 ms, which is how the split was found.
    //
    // Blending still happens per pixel when the shape is transparent; what
    // goes away is the edge walk, the division, the sort and the clipping
    // arithmetic, none of which a rectangle needs.
    if (axis_aligned) {
        int32_t x0 = (int32_t)(x + m.e);
        int32_t y0 = (int32_t)(y + m.f);
        int32_t x1 = x0 + w;
        int32_t y1 = y0 + h;
        if (w <= 0 || h <= 0) return;
        // The band is the clip, not the surface: a pipe that spans both bands is
        // one logical rect and two physical runs.
        const int32_t band_end = c->band_y + c->band_h;
        if (y0 < c->band_y) y0 = c->band_y;
        if (y1 > band_end) y1 = band_end;
        if (y1 > c->h) y1 = c->h;
        if (x0 < 0) x0 = 0;
        if (x1 > c->w) x1 = c->w;
        if (x1 <= x0 || y1 <= y0) return;
        const px_t color = c->state.fill565;
        const int32_t run = x1 - x0;
        px_t *first = (px_t *)c->cur() + (size_t)(y0 - c->band_y) * (size_t)c->w + x0;
        const uint8_t a8 = (uint8_t)(c->state.alpha * 255.0f);
        if (a8 >= 255) {
            // A 16-bit pattern cannot go through `memset`, and a short run does not
            // pay for a helper call: a game rect is usually wider than it is tall,
            // so fill the first row and copy it down.
            if (run >= 8) {
                // Wide runs: build the 16-bit pattern in a word and splat it, which
                // halves the stores a per-pixel loop would issue. memcpy for the
                // rows below is the same trick across rows.
                const uint32_t pat = ((uint32_t)color << 16) | color;
                uint32_t *w32 = (uint32_t *)first;
                const int32_t words = run >> 1;
                for (int32_t i = 0; i < words; i++) w32[i] = pat;
                if (run & 1) first[run - 1] = color;
            } else {
                for (int32_t i = 0; i < run; i++) first[i] = color;
            }
            for (int32_t row = 1; row < y1 - y0; row++) {
                memcpy(first + (size_t)row * (size_t)c->w, first, (size_t)run * sizeof(px_t));
            }
            return;
        }
        // Translucent: blend each pixel, but still walk the rectangle row by row
        // instead of rasterising it as an arbitrary polygon.
        for (int32_t row = 0; row < y1 - y0; row++) {
            px_t *dst = first + (size_t)row * (size_t)c->w;
            for (int32_t i = 0; i < run; i++) dst[i] = blend(dst[i], color, a8);
        }
        return;
    }
    Point dev[4];
    c->state.m.apply(x, y, &dev[0].x, &dev[0].y);
    c->state.m.apply(x + w, y, &dev[1].x, &dev[1].y);
    c->state.m.apply(x + w, y + h, &dev[2].x, &dev[2].y);
    c->state.m.apply(x, y + h, &dev[3].x, &dev[3].y);
    fill_polygon(c, dev, 4, c->state.fill565, (uint8_t)(c->state.alpha * 255));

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
        float sn;
        float cs;
        sincosf_fast(t, &sn, &cs);
        c->state.m.apply(x + cs * r, y + sn * r, &dev[i].x, &dev[i].y);
    }
    fill_polygon(c, dev, kSegments, c->state.fill565, (uint8_t)(c->state.alpha * 255));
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
    c->gfx->setFont(font_for(c->state.font_size));
    const int32_t fh = (int32_t)c->gfx->fontHeight();

    // Where the anchor sits inside the box depends on the baseline, and the
    // band test has to use the box, not the anchor. It used to assume the
    // anchor was the top for every baseline, so a bottom-anchored string was
    // tested one full height away from where it actually draws — a string
    // wholly inside the band could be rejected, or one outside it drawn.
    //
    // `alphabetic` gets its own case: the anchor is the glyph baseline, so the
    // box bottom is `descent` below it (`descent` is zero on a bitmap face).
    const int32_t baseline = c->state.text_baseline;
    int32_t anchorY = (int32_t)dy;
    int32_t boxTop;
    if (baseline == kBaselineMiddle) {
        boxTop = anchorY - fh / 2;
    } else if (baseline == kBaselineAlphabetic) {
        anchorY += c->gfx->fontDescent();
        boxTop = anchorY - fh;
    } else if (baseline == kBaselineBottom) {
        boxTop = anchorY - fh;
    } else {
        boxTop = anchorY; // kBaselineTop
    }

    // Reject only when the whole glyph box misses the band. A string that
    // straddles the boundary must be drawn by *both* passes: each one clips to
    // its own rows, and together they reconstruct the full string. Rejecting a
    // straddling string in one pass leaves a gap where the other pass's half
    // does not reach, which showed up as a coloured seam through the text.
    const int32_t bottom = boxTop + fh;
    if (bottom <= c->band_y || boxTop >= c->band_y + c->band_h) return;
    // A string at zero opacity is invisible, and LovyanGFX's font renderer has
    // no per-draw alpha — a glyph is either written or not. Bailing out is the
    // only way to honour `globalAlpha` here. Partial alpha still draws opaque;
    // honouring it would mean rendering the glyphs to a scratch surface and
    // blending, which nothing on this screen needs.
    if (c->state.alpha <= 0.0f) return;

    c->gfx->setTextDatum(datum_for(c->state.text_align, c->state.text_baseline));
    c->gfx->setTextColor(swap565(c->state.fill565));
    // The sprite is the band, so the origin moves with it. A negative y is
    // correct here: LovyanGFX clips the rows above the band.
    c->gfx->drawString(text, (int32_t)dx, anchorY - c->band_y);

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
