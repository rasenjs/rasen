/**
 * @file aot_main.c
 * @brief ESP-IDF entry point for the Rasen single-artifact demo.
 *
 * The display, SPI bus, and LVGL port all come from the board's BSP
 * (`bsp_display_init` / `bsp_lvgl_init`). That code is the vendor's, it is
 * what the stock firmware runs, and it is the only thing on this board that is
 * known to light the panel — a hand-written bare-metal SPI driver does not,
 * because the ST7789P3 needs the vendor init table plus a correctly configured
 * SPI peripheral, and getting either subtly wrong leaves the panel black with
 * no error.
 *
 * What Rasen contributes is the UI itself: `main()` is the FireflyTS
 * entry point that builds the widget tree and starts the LVGL loop.
 */

#include "bsp_display.h"
#include "bsp_pins.h"
#include "esp_log.h"
#include "esp_task_wdt.h"
#include "lvgl.h"

static const char *TAG = "rasen";

/**
 * FireflyTS entry point, generated from app.tsx.
 *
 * Named `main` because FireflyTS moves a module-level non-constant initialiser
 * into a function of that name and requires it to exist. The C entry point is
 * `app_main`, so there is no collision.
 */
void main(void);

/** Starts the ADC-ladder button bridge (rasen_buttons.c). */
void rasen_buttons_start(void);

/** Number of widgets in the focus ring. Diagnostics only. */
int rasen_focus_count(void);

/** Index of the currently focused widget, or -1. Diagnostics only. */
int rasen_focus_current(void);

/** Focus the first widget in the ring, if nothing is focused yet. */
void rasen_focus_first(void);

void app_main(void) {
    ESP_LOGI(TAG, "starting");

    if (bsp_display_init() != ESP_OK) {
        ESP_LOGE(TAG, "display init failed (MOSI=%d SCLK=%d CS=%d DC=%d BL=%d)",
                 BSP_LCD_MOSI, BSP_LCD_SCLK, BSP_LCD_CS, BSP_LCD_DC, BSP_LCD_BL);
        return;
    }
    if (!bsp_lvgl_init()) {
        ESP_LOGE(TAG, "LVGL init failed");
        return;
    }
    // The idle task does not need to be watched on a board whose whole job is
    // this UI.
    //
    // A scene that animates every frame keeps the LVGL task wanting the CPU:
    // measured 46 ms a frame with 0.12 ms between them, so the port's own sleep
    // is being bypassed and the IDLE task never runs. The task watchdog then
    // reboots the chip every five seconds. That is not a hang — the UI is
    // drawing the whole time — it is the watchdog reading "no idle" as "stuck".
    //
    // `idle_core_mask = 0` unsubscribes the idle task and leaves every explicit
    // `esp_task_wdt_add` subscription intact, so a real hang in a task that
    // opted in is still caught. The snake — which only redraws when something
    // moves — never tripped this, which is why it only appeared with a scene
    // that animates continuously.
    {
        static esp_task_wdt_config_t wdt_cfg = {
            .timeout_ms = 5000,
            .idle_core_mask = 0,
            .trigger_panic = false,
        };
        esp_err_t werr = esp_task_wdt_reconfigure(&wdt_cfg);
        if (werr != ESP_OK) {
            ESP_LOGW(TAG, "watchdog reconfigure failed (%d); idle task stays watched", (int)werr);
        }
    }

    bsp_display_backlight(100);

    // The BSP runs LVGL in its own task. Every LVGL call from another task has
    // to hold the lock, or the two race inside `lv_obj_invalidate` and the
    // main task spins there until the watchdog fires.
    if (!bsp_lvgl_lock(1000)) {
        ESP_LOGE(TAG, "LVGL lock timeout");
        return;
    }
    ESP_LOGI(TAG, "building UI");
    main();
    // Walk the tree so the log proves every widget exists, not just the root.
    lv_obj_t *root = lv_obj_get_child(lv_screen_active(), 0);
    ESP_LOGI(TAG, "UI built: screen has %u child, root has %u",
             (unsigned)lv_obj_get_child_count(lv_screen_active()),
             root ? (unsigned)lv_obj_get_child_count(root) : 0);
    if (root) {
        // Flex layout is deferred: without this the coordinates below are the
        // pre-layout ones, and a container that has not been laid out yet
        // reports 0x0. That is a measurement artefact, not a layout bug.
        lv_obj_update_layout(root);
        for (uint32_t i = 0; i < lv_obj_get_child_count(root); i++) {
            lv_obj_t *c = lv_obj_get_child(root, i);
            lv_area_t a;
            lv_obj_get_coords(c, &a);
            if (lv_obj_check_type(c, &lv_label_class)) {
                ESP_LOGI(TAG, "  [%u] label \"%s\" %dx%d at (%d,%d)", (unsigned)i,
                         lv_label_get_text(c), (int)lv_area_get_width(&a),
                         (int)lv_area_get_height(&a), (int)a.x1, (int)a.y1);
            } else if (lv_obj_check_type(c, &lv_bar_class)) {
                ESP_LOGI(TAG, "  [%u] bar value=%d %dx%d at (%d,%d)", (unsigned)i,
                         (int)lv_bar_get_value(c), (int)lv_area_get_width(&a),
                         (int)lv_area_get_height(&a), (int)a.x1, (int)a.y1);
            } else if (lv_obj_check_type(c, &lv_button_class)) {
                ESP_LOGI(TAG, "  [%u] button %dx%d at (%d,%d)", (unsigned)i,
                         (int)lv_area_get_width(&a), (int)lv_area_get_height(&a),
                         (int)a.x1, (int)a.y1);
            } else {
                ESP_LOGI(TAG, "  [%u] obj %dx%d at (%d,%d) children=%u%s", (unsigned)i,
                         (int)lv_area_get_width(&a), (int)lv_area_get_height(&a),
                         (int)a.x1, (int)a.y1,
                         (unsigned)lv_obj_get_child_count(c),
                         lv_obj_has_flag(c, LV_OBJ_FLAG_SCROLLABLE) ? " SCROLLABLE" : "");
            }
        }
    }
    // The focus ring must contain only widgets the user can see: a hidden page
    // that stays in the ring makes the first key press move focus onto an
    // invisible widget, which reads as "the buttons do nothing".
    // LVGL only auto-focuses the very first object to join a group, and that
    // object may be on a page that is already hidden — so the ring can end up
    // with widgets but no focus, and the first key press would only move focus
    // from nothing.
    rasen_focus_first();
    ESP_LOGI(TAG, "focus ring has %d widget(s), starting at %d",
             rasen_focus_count(), rasen_focus_current());
    bsp_lvgl_unlock();

    rasen_buttons_start();
}
